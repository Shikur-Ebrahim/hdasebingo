import { Router, Response, NextFunction } from 'express';
import { AuthRequest, validateTelegramAuth } from '../middleware/auth';
import { supabase } from '../services/supabase';
import { targetedWinnerService, getZeroWinDepositorsAnalysis } from '../services/targetedWinnerService';

const router = Router();
router.use(validateTelegramAuth);

const requireAdmin = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const telegramId = req.telegramUser!.id.toString();
  const { data } = await supabase
    .from('users')
    .select('role')
    .eq('telegram_id', telegramId)
    .maybeSingle();

  if (!data || data.role !== 'admin') {
    res.status(403).json({ error: 'Access denied: Admins only' });
    return;
  }
  next();
};

router.use(requireAdmin);

// ── GET /api/admin/targeted-winners ──────────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'all';
    const [{ rules, stats }, roomsRes, systemWindow] = await Promise.all([
      targetedWinnerService.listRulesAdmin(statusFilter),
      supabase
        .from('rooms')
        .select('id, room_name, stakes, status, is_pinned')
        .eq('status', 'active')
        .order('is_pinned', { ascending: false }),
      targetedWinnerService.getSystemWinWindowStatus(),
    ]);

    res.json({
      rules,
      stats,
      rooms: roomsRes.data || [],
      systemWindow,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load targeted winner rules' });
  }
});

// ── GET /api/admin/targeted-winners/system-window ────────────────────────────
router.get('/system-window', async (_req, res) => {
  try {
    const systemWindow = await targetedWinnerService.getSystemWinWindowStatus();
    res.json({ systemWindow });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load system win schedule' });
  }
});

// ── PUT /api/admin/targeted-winners/system-window ────────────────────────────
router.put('/system-window', async (req: AuthRequest, res) => {
  try {
    const { enabled, start_hour, end_hour, stakes, stake_windows } = req.body || {};
    const updatedBy = req.telegramUser?.id ? String(req.telegramUser.id) : null;
    const systemWindow = await targetedWinnerService.updateSystemWinWindow(
      {
        ...(enabled !== undefined ? { enabled: Boolean(enabled) } : {}),
        ...(start_hour !== undefined ? { start_hour: Number(start_hour) } : {}),
        ...(end_hour !== undefined ? { end_hour: Number(end_hour) } : {}),
        ...(stakes !== undefined ? { stakes: Array.isArray(stakes) ? stakes.map(Number) : [] } : {}),
        ...(stake_windows !== undefined && typeof stake_windows === 'object' ? { stake_windows } : {}),
      },
      updatedBy
    );
    res.json({ success: true, systemWindow });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to update system win schedule' });
  }
});

// ── GET /api/admin/targeted-winners/zero-win-depositors ─────────────────────
router.get('/zero-win-depositors', async (req, res) => {
  try {
    const rawThreshold = req.query.threshold ?? req.query.min_deposit;
    const threshold =
      rawThreshold !== undefined && rawThreshold !== '' && !isNaN(Number(rawThreshold))
        ? Number(rawThreshold)
        : 500;
    const op = req.query.op === 'lte' ? 'lte' : 'gte';
    const winFilter = req.query.win_filter === 'all' ? 'all' : 'zero';
    const wdOp = req.query.wd_op === 'lte' ? 'lte' : req.query.wd_op === 'gte' ? 'gte' : 'all';
    const rawWdThreshold = req.query.wd_threshold;
    const wdThreshold =
      rawWdThreshold !== undefined && rawWdThreshold !== '' && !isNaN(Number(rawWdThreshold))
        ? Math.max(0, Number(rawWdThreshold))
        : 300;
    const search = typeof req.query.q === 'string' ? req.query.q : '';
    const limit = Math.max(1, Math.min(100, parseInt(String(req.query.limit || '10'), 10) || 10));
    const offset = Math.max(0, parseInt(String(req.query.offset || '0'), 10) || 0);

    const result = await getZeroWinDepositorsAnalysis({
      threshold,
      op,
      winFilter,
      wdThreshold,
      wdOp,
      search,
      limit,
      offset,
    });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to analyze zero-win depositors' });
  }
});

// ── GET /api/admin/targeted-winners/search-users?q=... ───────────────────────
router.get('/search-users', async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.json({ users: [] });
      return;
    }

    const cleanQ = q.replace(/^@/, '');
    const { data, error } = await supabase
      .from('users')
      .select('id, telegram_id, first_name, username, role, main_balance, bonus_balance')
      .or(`telegram_id.ilike.%${cleanQ}%,username.ilike.%${cleanQ}%,first_name.ilike.%${cleanQ}%`)
      .order('created_at', { ascending: false })
      .limit(15);

    if (error) throw error;
    res.json({ users: data || [] });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'User search failed' });
  }
});

// ── POST /api/admin/targeted-winners ─────────────────────────────────────────
router.post('/', async (req: AuthRequest, res) => {
  try {
    const {
      telegram_id,
      room_id,
      stake,
      target_wins,
      duration_hours,
      gap_games,
      pattern_preference,
      note,
    } = req.body || {};

    const cleanTid = String(telegram_id || '').trim();
    if (!cleanTid) {
      res.status(400).json({ error: 'Telegram ID is required' });
      return;
    }

    const safeStake = Number(stake);
    if (!Number.isFinite(safeStake) || safeStake <= 0) {
      res.status(400).json({ error: 'Please select a valid stake amount' });
      return;
    }

    // Confirm user exists (allow setting even if lookup returns partial, or warn if missing)
    const { data: userRow } = await supabase
      .from('users')
      .select('id, telegram_id, first_name, username, main_balance, bonus_balance')
      .eq('telegram_id', cleanTid)
      .maybeSingle();

    if (!userRow) {
      res.status(404).json({ error: `No registered player found with Telegram ID "${cleanTid}"` });
      return;
    }

    const safeTargetWins = Math.max(1, Math.floor(Number(target_wins || 1)));
    const safeDuration = Math.max(0.25, Number(duration_hours || 24));
    const safeGap = Math.max(
      0,
      Math.floor(Number(gap_games !== undefined && gap_games !== null && gap_games !== '' ? gap_games : safeTargetWins > 1 ? 10 : 0))
    );

    const rule = await targetedWinnerService.createRule({
      telegram_id: cleanTid,
      room_id: room_id || null,
      stake: safeStake,
      target_wins: safeTargetWins,
      duration_hours: safeDuration,
      gap_games: safeGap,
      pattern_preference: pattern_preference || 'random',
      note: note || null,
      created_by: req.telegramUser?.id ? String(req.telegramUser.id) : null,
    });

    res.status(201).json({
      success: true,
      rule: {
        ...rule,
        user: {
          first_name: userRow.first_name,
          username: userRow.username,
          main_balance: userRow.main_balance,
          bonus_balance: userRow.bonus_balance,
        },
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to create targeted winner rule' });
  }
});

// ── PUT /api/admin/targeted-winners/:id/cancel ───────────────────────────────
router.put('/:id/cancel', async (req, res) => {
  try {
    const updated = await targetedWinnerService.cancelRule(String(req.params.id));
    if (!updated) {
      res.status(404).json({ error: 'Rule not found' });
      return;
    }
    res.json({ success: true, rule: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to cancel rule' });
  }
});

// ── DELETE /api/admin/targeted-winners/:id ───────────────────────────────────
router.delete('/:id', async (req, res) => {
  try {
    await targetedWinnerService.deleteRule(String(req.params.id));
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to delete rule' });
  }
});

export default router;
