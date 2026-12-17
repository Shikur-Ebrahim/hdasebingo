import { Router, Response, NextFunction } from 'express';
import { AuthRequest, validateTelegramAuth } from '../middleware/auth';
import { supabase } from '../services/supabase';
import {
  DEFAULT_INVITER_RATE_PCT,
  buildInviterDetailsAnalytics,
  resolvePeriodCutoffIso,
} from '../services/inviterService';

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

async function fetchInviterUserByTelegramId(telegramId: string) {
  let { data: inviter, error } = await supabase
    .from('users')
    .select('id, telegram_id, username, first_name, role, status, main_balance, bonus_balance, inviter_commission_rate, withdrawal_locked, password_hash, created_at')
    .eq('telegram_id', telegramId)
    .maybeSingle();

  if (
    error &&
    (error.message?.includes('inviter_commission_rate') ||
      error.message?.includes('withdrawal_locked') ||
      error.message?.includes('password_hash'))
  ) {
    const fb = await supabase
      .from('users')
      .select('id, telegram_id, username, first_name, role, status, main_balance, bonus_balance, created_at')
      .eq('telegram_id', telegramId)
      .maybeSingle();
    inviter = fb.data
      ? {
          ...fb.data,
          inviter_commission_rate: DEFAULT_INVITER_RATE_PCT,
          withdrawal_locked: false,
          password_hash: null,
        }
      : null;
  }
  return inviter;
}

// ── GET /api/admin/inviters?period=all|today|7d|30d ──────────────────────────
router.get('/', async (req: AuthRequest, res) => {
  try {
    const period = typeof req.query.period === 'string' ? req.query.period : 'all';
    const cutoffIso = resolvePeriodCutoffIso(period);

    // 1. Fetch all users with role = 'inviter'
    let { data: invitersRaw, error: invErr } = await supabase
      .from('users')
      .select('id, telegram_id, username, first_name, role, status, main_balance, bonus_balance, inviter_commission_rate, withdrawal_locked, created_at')
      .eq('role', 'inviter')
      .order('created_at', { ascending: false });

    if (invErr && (invErr.message?.includes('inviter_commission_rate') || invErr.message?.includes('withdrawal_locked'))) {
      const fb = await supabase
        .from('users')
        .select('id, telegram_id, username, first_name, role, status, main_balance, bonus_balance, created_at')
        .eq('role', 'inviter')
        .order('created_at', { ascending: false });
      invitersRaw = (fb.data || []).map((u: any) => ({
        ...u,
        inviter_commission_rate: DEFAULT_INVITER_RATE_PCT,
        withdrawal_locked: false,
      }));
    }

    const inviters = invitersRaw || [];
    if (inviters.length === 0) {
      res.json({
        period,
        summary: {
          total_inviters: 0,
          total_invited: 0,
          total_depositors: 0,
          total_invitee_deposits: 0,
          total_unlocked_commission: 0,
          total_pending_commission: 0,
        },
        inviters: [],
      });
      return;
    }

    const inviterRefSet = new Set<string>();
    const refToInviterTg = new Map<string, string>();
    for (const inv of inviters) {
      inviterRefSet.add(String(inv.id));
      inviterRefSet.add(String(inv.telegram_id));
      refToInviterTg.set(String(inv.id), String(inv.telegram_id));
      refToInviterTg.set(String(inv.telegram_id), String(inv.telegram_id));
    }

    // 2. Fetch all users referred by any of these inviters
    const allRefs = Array.from(inviterRefSet);
    const { data: invitedUsersRaw } = await supabase
      .from('users')
      .select('id, telegram_id, inviter_id, created_at')
      .in('inviter_id', allRefs);

    const allInvitedUsers = invitedUsersRaw || [];
    const invitedByInviter = new Map<string, Set<string>>();
    const periodInvitedByInviter = new Map<string, number>();

    for (const u of allInvitedUsers) {
      const invTg = refToInviterTg.get(String(u.inviter_id));
      if (!invTg) continue;
      if (!invitedByInviter.has(invTg)) invitedByInviter.set(invTg, new Set());
      invitedByInviter.get(invTg)!.add(String(u.telegram_id));
      if (!cutoffIso || (u.created_at && u.created_at >= cutoffIso)) {
        periodInvitedByInviter.set(invTg, (periodInvitedByInviter.get(invTg) || 0) + 1);
      }
    }

    // 3. Fetch inviter_commissions across all inviters
    const inviterIds = inviters.map((i: any) => i.id);
    let commQuery = supabase
      .from('inviter_commissions')
      .select('inviter_id, inviter_telegram_id, invited_telegram_id, deposit_amount, commission_amount, status, created_at')
      .in('inviter_id', inviterIds);
    if (cutoffIso) {
      commQuery = commQuery.gte('created_at', cutoffIso);
    }
    const { data: commRows, error: commErr } = await commQuery;
    const commissions = !commErr && commRows ? commRows : [];

    // 4. Fetch approved deposits for all invited users to ensure pre-commission or total deposits are included
    const allInvitedTgIds = Array.from(
      new Set(allInvitedUsers.map((u: any) => String(u.telegram_id)).filter(Boolean))
    );
    const depByUserTg = new Map<string, { total: number; count: number }>();
    if (allInvitedTgIds.length > 0) {
      // Chunk in batches of 500 to avoid oversized IN clauses
      for (let i = 0; i < allInvitedTgIds.length; i += 500) {
        const chunk = allInvitedTgIds.slice(i, i + 500);
        let depQuery = supabase
          .from('deposits')
          .select('telegram_id, amount, created_at')
          .in('telegram_id', chunk)
          .eq('status', 'approved');
        if (cutoffIso) {
          depQuery = depQuery.gte('created_at', cutoffIso);
        }
        const { data: depRows } = await depQuery;
        for (const d of depRows || []) {
          const k = String(d.telegram_id);
          const cur = depByUserTg.get(k) || { total: 0, count: 0 };
          cur.total += Number(d.amount || 0);
          cur.count += 1;
          depByUserTg.set(k, cur);
        }
      }
    }

    // Group commissions by inviter_telegram_id
    const commStatsByInviter = new Map<
      string,
      { trackedDeposit: number; unlocked: number; pending: number; unlockedCount: number; pendingCount: number }
    >();
    for (const c of commissions) {
      const invTg = String(c.inviter_telegram_id || refToInviterTg.get(String(c.inviter_id)) || '');
      if (!invTg) continue;
      const cur = commStatsByInviter.get(invTg) || {
        trackedDeposit: 0,
        unlocked: 0,
        pending: 0,
        unlockedCount: 0,
        pendingCount: 0,
      };
      if (c.status !== 'cancelled') {
        cur.trackedDeposit += Number(c.deposit_amount || 0);
      }
      if (c.status === 'released') {
        cur.unlocked += Number(c.commission_amount || 0);
        cur.unlockedCount += 1;
      } else if (c.status === 'pending') {
        cur.pending += Number(c.commission_amount || 0);
        cur.pendingCount += 1;
      }
      commStatsByInviter.set(invTg, cur);
    }

    let sumInvited = 0;
    let sumDepositors = 0;
    let sumDeposits = 0;
    let sumUnlocked = 0;
    let sumPending = 0;

    const list = inviters.map((inv: any) => {
      const tg = String(inv.telegram_id);
      const invitedSet = invitedByInviter.get(tg) || new Set<string>();
      const totalInvitedPeriod = periodInvitedByInviter.get(tg) || 0;

      let inviteeDeposits = 0;
      let depositorsCount = 0;
      for (const uTg of invitedSet) {
        const d = depByUserTg.get(uTg);
        if (d && d.count > 0) {
          depositorsCount += 1;
          inviteeDeposits += d.total;
        }
      }

      const cStat = commStatsByInviter.get(tg) || {
        trackedDeposit: 0,
        unlocked: 0,
        pending: 0,
        unlockedCount: 0,
        pendingCount: 0,
      };
      const finalDeposits = Number(Math.max(inviteeDeposits, cStat.trackedDeposit).toFixed(2));
      const unlocked = Number(cStat.unlocked.toFixed(2));
      const pending = Number(cStat.pending.toFixed(2));

      sumInvited += totalInvitedPeriod;
      sumDepositors += depositorsCount;
      sumDeposits += finalDeposits;
      sumUnlocked += unlocked;
      sumPending += pending;

      return {
        id: inv.id,
        telegram_id: tg,
        first_name: inv.first_name || 'Inviter',
        username: inv.username || null,
        status: inv.status || 'active',
        main_balance: Number(inv.main_balance || 0),
        commission_rate: Number(inv.inviter_commission_rate ?? DEFAULT_INVITER_RATE_PCT),
        withdrawal_locked: Boolean(inv.withdrawal_locked),
        created_at: inv.created_at,
        total_invited: totalInvitedPeriod,
        all_time_invited: invitedSet.size,
        deposited_invited_count: depositorsCount,
        total_invitee_deposits: finalDeposits,
        total_released_commission: unlocked,
        total_pending_commission: pending,
        released_count: cStat.unlockedCount,
        pending_count: cStat.pendingCount,
      };
    });

    // Sort top performing inviters first (by total deposits, then invited count)
    list.sort((a: any, b: any) => {
      if (b.total_invitee_deposits !== a.total_invitee_deposits) {
        return b.total_invitee_deposits - a.total_invitee_deposits;
      }
      return b.total_invited - a.total_invited;
    });

    res.json({
      period,
      summary: {
        total_inviters: list.length,
        total_invited: sumInvited,
        total_depositors: sumDepositors,
        total_invitee_deposits: Number(sumDeposits.toFixed(2)),
        total_unlocked_commission: Number(sumUnlocked.toFixed(2)),
        total_pending_commission: Number(sumPending.toFixed(2)),
      },
      inviters: list,
    });
  } catch (err: any) {
    console.error('Error loading admin inviters list:', err);
    res.status(500).json({ error: err.message || 'Failed to load inviters' });
  }
});

// ── GET /api/admin/inviters/:telegramId?period=all|today|7d|30d ──────────────
router.get('/:telegramId', async (req: AuthRequest, res) => {
  try {
    const targetTid = String(req.params.telegramId).trim();
    const period = typeof req.query.period === 'string' ? req.query.period : 'all';
    const cutoffIso = resolvePeriodCutoffIso(period);

    const inviter = await fetchInviterUserByTelegramId(targetTid);
    if (!inviter) {
      res.status(404).json({ error: 'Inviter user not found' });
      return;
    }

    const details = await buildInviterDetailsAnalytics(inviter, cutoffIso);
    res.json({ period, ...details });
  } catch (err: any) {
    console.error('Error loading inviter detail:', err);
    res.status(500).json({ error: err.message || 'Failed to load inviter details' });
  }
});

// ── PUT /api/admin/inviters/:telegramId — Update rate or withdrawal lock ─────
router.put('/:telegramId', async (req: AuthRequest, res) => {
  try {
    const targetTid = String(req.params.telegramId).trim();
    const { commission_rate, withdrawal_locked } = req.body || {};

    const inviter = await fetchInviterUserByTelegramId(targetTid);
    if (!inviter) {
      res.status(404).json({ error: 'Inviter user not found' });
      return;
    }

    const updates: Record<string, any> = {};
    if (commission_rate !== undefined && commission_rate !== null) {
      const rate = Number(commission_rate);
      if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
        res.status(400).json({ error: 'Commission rate must be between 0 and 100%' });
        return;
      }
      updates.inviter_commission_rate = Number(rate.toFixed(2));
    }
    if (withdrawal_locked !== undefined) {
      updates.withdrawal_locked = Boolean(withdrawal_locked);
    }

    if (Object.keys(updates).length === 0) {
      res.status(400).json({ error: 'No fields to update' });
      return;
    }

    const { error } = await supabase
      .from('users')
      .update(updates)
      .eq('id', inviter.id);

    if (error) {
      res.status(500).json({ error: error.message || 'Update failed' });
      return;
    }

    res.json({ success: true, updates });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to update inviter settings' });
  }
});

export default router;
