import { Router, Response, NextFunction } from 'express';
import { AuthRequest, validateTelegramAuth } from '../middleware/auth';
import { supabase } from '../services/supabase';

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
    res.status(403).json({ error: 'Admin access only' });
    return;
  }
  next();
};

const VALID_PLATFORMS = ['facebook', 'tiktok', 'telegram', 'youtube', 'instagram', 'other'] as const;

function getPeriodCutoffIso(period?: string): string | null {
  const p = (period || 'all').toLowerCase();
  const now = new Date();
  const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
  if (p === 'today') {
    const eat = new Date(now.getTime() + EAT_OFFSET_MS);
    const startUtc = new Date(Date.UTC(eat.getUTCFullYear(), eat.getUTCMonth(), eat.getUTCDate(), 0, 0, 0, 0) - EAT_OFFSET_MS);
    return startUtc.toISOString();
  }
  if (p === '7d') {
    return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  }
  if (p === '30d') {
    return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  }
  return null;
}

// ── GET /api/admin/social-media/campaigns ─────────────────────────────────────
router.get('/campaigns', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const period = String(req.query.period || 'all');
    const cutoffIso = getPeriodCutoffIso(period);
    const botUsername = process.env.BOT_USERNAME || process.env.VITE_BOT_USERNAME || 'hdasebingo_bot';

    const { data: campaigns, error: campErr } = await supabase
      .from('social_media_campaigns')
      .select('*')
      .order('code', { ascending: true });

    if (campErr) {
      if (campErr.message?.includes('does not exist') || campErr.code === '42P01') {
        res.json({
          migration_required: true,
          bot_username: botUsername,
          campaigns: [],
          summary: {
            total_campaigns: 0,
            total_clicks: 0,
            total_started: 0,
            total_deposited_users: 0,
            total_deposit_count: 0,
            total_deposit_amount: 0,
            total_played_users: 0,
            total_wagered: 0,
          },
        });
        return;
      }
      res.status(500).json({ error: campErr.message });
      return;
    }

    const list = campaigns || [];

    // Fetch all users attributed to any social campaign
    let attributedUsers: any[] = [];
    const { data: uRows, error: uErr } = await supabase
      .from('users')
      .select('id, telegram_id, first_name, username, social_campaign_code, total_games, total_wagered, created_at')
      .not('social_campaign_code', 'is', null);

    if (!uErr && uRows) {
      attributedUsers = uRows;
    } else if (uErr && uErr.message?.includes('total_wagered')) {
      const fb = await supabase
        .from('users')
        .select('id, telegram_id, first_name, username, social_campaign_code, total_games, created_at')
        .not('social_campaign_code', 'is', null);
      attributedUsers = fb.data || [];
    }

    // Fetch approved deposits for attributed users
    const allTgIds = attributedUsers.map(u => u.telegram_id).filter(Boolean);
    const depositsByTg: Record<string, Array<{ amount: number; created_at: string }>> = {};

    if (allTgIds.length > 0) {
      // Chunk in groups of 500 to avoid PostgREST IN list URL limits
      for (let i = 0; i < allTgIds.length; i += 500) {
        const chunk = allTgIds.slice(i, i + 500);
        let depQuery = supabase
          .from('deposits')
          .select('telegram_id, amount, created_at')
          .in('telegram_id', chunk)
          .eq('status', 'approved');
        if (cutoffIso) {
          depQuery = depQuery.gte('created_at', cutoffIso);
        }
        const { data: deps } = await depQuery;
        for (const d of deps || []) {
          if (!depositsByTg[d.telegram_id]) depositsByTg[d.telegram_id] = [];
          depositsByTg[d.telegram_id].push({
            amount: Number(d.amount || 0),
            created_at: d.created_at,
          });
        }
      }
    }

    const summary = {
      total_campaigns: list.length,
      total_clicks: 0,
      total_started: 0,
      total_deposited_users: 0,
      total_deposit_count: 0,
      total_deposit_amount: 0,
      total_played_users: 0,
      total_wagered: 0,
    };

    const enriched = list.map((c: any) => {
      const campUsersAll = attributedUsers.filter(u => Number(u.social_campaign_code) === Number(c.code));
      const campUsersPeriod = cutoffIso
        ? campUsersAll.filter(u => u.created_at && u.created_at >= cutoffIso)
        : campUsersAll;

      let depositedUsers = 0;
      let depositCount = 0;
      let totalDepositAmount = 0;
      let playedUsers = 0;
      let depositedAndPlayedUsers = 0;
      let totalGamesPlayed = 0;
      let totalWagered = 0;

      for (const u of campUsersAll) {
        const userDeps = depositsByTg[u.telegram_id] || [];
        const hasDeposited = userDeps.length > 0;
        const gamesCount = Number(u.total_games || 0);
        const wageredAmt = Number(u.total_wagered || 0);
        const hasPlayed = gamesCount > 0 || wageredAmt > 0;

        if (hasDeposited) {
          depositedUsers += 1;
          depositCount += userDeps.length;
          totalDepositAmount += userDeps.reduce((s, d) => s + d.amount, 0);
        }
        if (hasPlayed) {
          playedUsers += 1;
          totalGamesPlayed += gamesCount;
          totalWagered += wageredAmt;
        }
        if (hasDeposited && hasPlayed) {
          depositedAndPlayedUsers += 1;
        }
      }

      const startedUsers = campUsersPeriod.length;
      const allTimeStarted = campUsersAll.length;
      const clicksCount = Math.max(Number(c.clicks_count || 0), allTimeStarted);
      const conversionRate = allTimeStarted > 0 ? Math.round((depositedUsers / allTimeStarted) * 100) : 0;

      summary.total_clicks += clicksCount;
      summary.total_started += startedUsers;
      summary.total_deposited_users += depositedUsers;
      summary.total_deposit_count += depositCount;
      summary.total_deposit_amount += totalDepositAmount;
      summary.total_played_users += playedUsers;
      summary.total_wagered += totalWagered;

      return {
        ...c,
        code: Number(c.code),
        clicks_count: clicksCount,
        bot_link: `https://t.me/${botUsername}?start=${c.code}`,
        short_tag: `=${c.code}`,
        started_users: startedUsers,
        all_time_started: allTimeStarted,
        deposited_users: depositedUsers,
        deposit_count: depositCount,
        total_deposit_amount: Number(totalDepositAmount.toFixed(2)),
        played_users: playedUsers,
        deposited_and_played_users: depositedAndPlayedUsers,
        total_games_played: totalGamesPlayed,
        total_wagered: Number(totalWagered.toFixed(2)),
        conversion_rate: conversionRate,
      };
    });

    summary.total_deposit_amount = Number(summary.total_deposit_amount.toFixed(2));
    summary.total_wagered = Number(summary.total_wagered.toFixed(2));

    res.json({
      bot_username: botUsername,
      period,
      campaigns: enriched,
      summary,
    });
  } catch (err: any) {
    console.error('GET /admin/social-media/campaigns error:', err);
    res.status(500).json({ error: err.message || 'Server error' });
  }
});

// ── GET /api/admin/social-media/campaigns/:code/users ─────────────────────────
router.get('/campaigns/:code/users', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const codeNum = parseInt(req.params.code, 10);
    if (!codeNum || codeNum < 1) {
      res.status(400).json({ error: 'Invalid campaign code' });
      return;
    }

    let { data: usersRaw, error: uErr } = await supabase
      .from('users')
      .select('id, telegram_id, first_name, username, main_balance, total_games, total_wins, total_wagered, created_at')
      .eq('social_campaign_code', codeNum)
      .order('created_at', { ascending: false })
      .limit(300);

    if (uErr && uErr.message?.includes('total_wagered')) {
      const fb = await supabase
        .from('users')
        .select('id, telegram_id, first_name, username, main_balance, total_games, total_wins, created_at')
        .eq('social_campaign_code', codeNum)
        .order('created_at', { ascending: false })
        .limit(300);
      usersRaw = fb.data as any;
      uErr = fb.error;
    }

    if (uErr) {
      res.status(500).json({ error: uErr.message });
      return;
    }

    const users = usersRaw || [];
    const tgIds = users.map(u => u.telegram_id).filter(Boolean);
    const depMap: Record<string, { amount: number; count: number; last_at: string | null }> = {};

    if (tgIds.length > 0) {
      const { data: deps } = await supabase
        .from('deposits')
        .select('telegram_id, amount, created_at')
        .in('telegram_id', tgIds)
        .eq('status', 'approved')
        .order('created_at', { ascending: false });

      for (const d of deps || []) {
        if (!depMap[d.telegram_id]) {
          depMap[d.telegram_id] = { amount: 0, count: 0, last_at: d.created_at };
        }
        depMap[d.telegram_id].amount += Number(d.amount || 0);
        depMap[d.telegram_id].count += 1;
      }
    }

    const enriched = users.map((u: any) => ({
      ...u,
      deposit_amount: Number((depMap[u.telegram_id]?.amount || 0).toFixed(2)),
      deposit_count: depMap[u.telegram_id]?.count || 0,
      last_deposit_at: depMap[u.telegram_id]?.last_at || null,
      total_games: Number(u.total_games || 0),
      total_wagered: Number(u.total_wagered || 0),
      main_balance: Number(u.main_balance || 0),
    }));

    res.json({ code: codeNum, users: enriched });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Server error' });
  }
});

// ── POST /api/admin/social-media/campaigns ────────────────────────────────────
router.post('/campaigns', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { name, platform = 'facebook', promoter_name = '' } = req.body || {};
    const cleanName = String(name || '').trim();
    if (!cleanName) {
      res.status(400).json({ error: 'Campaign / Promoter name is required' });
      return;
    }

    const safePlatform = VALID_PLATFORMS.includes(platform) ? platform : 'other';

    // Determine next sequential code (1, 2, 3, ...)
    const { data: latestRow } = await supabase
      .from('social_media_campaigns')
      .select('code')
      .order('code', { ascending: false })
      .limit(1)
      .maybeSingle();

    const nextCode = latestRow?.code ? Number(latestRow.code) + 1 : 1;
    const botUsername = process.env.BOT_USERNAME || process.env.VITE_BOT_USERNAME || 'hdasebingo_bot';

    const { data: created, error: insErr } = await supabase
      .from('social_media_campaigns')
      .insert({
        code: nextCode,
        name: cleanName,
        platform: safePlatform,
        promoter_name: String(promoter_name || '').trim() || null,
        created_by: req.telegramUser!.id.toString(),
      })
      .select()
      .single();

    if (insErr) {
      res.status(500).json({ error: insErr.message });
      return;
    }

    res.json({
      success: true,
      campaign: {
        ...created,
        bot_link: `https://t.me/${botUsername}?start=${created.code}`,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to create campaign' });
  }
});

// ── PUT /api/admin/social-media/campaigns/:id ─────────────────────────────────
router.put('/campaigns/:id', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { name, platform, promoter_name, is_active } = req.body || {};
    const updates: any = { updated_at: new Date().toISOString() };

    if (name !== undefined) {
      const cleanName = String(name).trim();
      if (!cleanName) {
        res.status(400).json({ error: 'Name cannot be empty' });
        return;
      }
      updates.name = cleanName;
    }
    if (platform !== undefined) {
      updates.platform = VALID_PLATFORMS.includes(platform) ? platform : 'other';
    }
    if (promoter_name !== undefined) {
      updates.promoter_name = String(promoter_name || '').trim() || null;
    }
    if (is_active !== undefined) {
      updates.is_active = Boolean(is_active);
    }

    const { data: updated, error } = await supabase
      .from('social_media_campaigns')
      .update(updates)
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json({ success: true, campaign: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── DELETE /api/admin/social-media/campaigns/:id ──────────────────────────────
router.delete('/campaigns/:id', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { error } = await supabase
      .from('social_media_campaigns')
      .delete()
      .eq('id', req.params.id);

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
