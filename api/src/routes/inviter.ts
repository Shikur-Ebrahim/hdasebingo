import { Router } from 'express';
import { AuthRequest, validateTelegramAuth } from '../middleware/auth';
import { supabase } from '../services/supabase';
import { DEFAULT_INVITER_RATE_PCT, HDASE_OFFICIAL_ROOM_ID } from '../services/inviterService';

const router = Router();

/**
 * GET /api/inviter/dashboard
 * Dedicated dashboard analytics, per-deposit commissions (85% playthrough progress),
 * invited players list, official HDASE referral links, and recent withdrawals.
 */
router.get('/dashboard', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();

    let { data: inviter, error: userErr } = await supabase
      .from('users')
      .select('id, telegram_id, username, first_name, role, main_balance, bonus_balance, inviter_commission_rate, withdrawal_locked, password_hash, created_at')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (userErr && (userErr.message?.includes('inviter_commission_rate') || userErr.message?.includes('withdrawal_locked') || userErr.message?.includes('password_hash'))) {
      const fb = await supabase
        .from('users')
        .select('id, telegram_id, username, first_name, role, main_balance, bonus_balance, created_at')
        .eq('telegram_id', telegramId)
        .maybeSingle();
      inviter = fb.data ? { ...fb.data, inviter_commission_rate: DEFAULT_INVITER_RATE_PCT, withdrawal_locked: false, password_hash: null } : null;
    }

    if (!inviter) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    if (inviter.role !== 'inviter' && inviter.role !== 'admin') {
      res.status(403).json({ error: 'Inviter access only' });
      return;
    }

    const commissionRate = Number((inviter as any).inviter_commission_rate ?? DEFAULT_INVITER_RATE_PCT);

    // 1. Fetch all users invited by this inviter (by UUID or telegram_id)
    const { data: invitedUsersRaw } = await supabase
      .from('users')
      .select('id, telegram_id, first_name, username, created_at')
      .or(`inviter_id.eq.${inviter.id},inviter_id.eq.${telegramId}`)
      .order('created_at', { ascending: false });

    const invitedUsers = invitedUsersRaw || [];
    const invitedMap = new Map<string, any>();
    for (const u of invitedUsers) {
      invitedMap.set(u.telegram_id, u);
    }

    // 2. Fetch commission records (gracefully empty if migration hasn't run yet)
    let commissions: any[] = [];
    const { data: commRows, error: commErr } = await supabase
      .from('inviter_commissions')
      .select('*')
      .or(`inviter_id.eq.${inviter.id},inviter_telegram_id.eq.${telegramId}`)
      .order('created_at', { ascending: false })
      .limit(500);

    if (!commErr && commRows) {
      commissions = commRows;
    }

    // 3. Also query approved deposits count/totals for invited users (so legacy or pre-migration deposits also show in user deposit totals)
    const invitedTgIds = invitedUsers.map(u => u.telegram_id).filter(Boolean);
    const userDepositTotals: Record<string, { total_deposited: number; deposit_count: number }> = {};
    if (invitedTgIds.length > 0) {
      const { data: depRows } = await supabase
        .from('deposits')
        .select('telegram_id, amount')
        .in('telegram_id', invitedTgIds)
        .eq('status', 'approved');

      for (const d of depRows || []) {
        if (!userDepositTotals[d.telegram_id]) {
          userDepositTotals[d.telegram_id] = { total_deposited: 0, deposit_count: 0 };
        }
        userDepositTotals[d.telegram_id].total_deposited += Number(d.amount || 0);
        userDepositTotals[d.telegram_id].deposit_count += 1;
      }
    }

    // 4. Recent withdrawals for this inviter
    const { data: recentWithdrawals } = await supabase
      .from('withdrawals')
      .select('id, amount, net_amount, fee_amount, status, account_name, account_number, created_at, withdrawal_methods(type)')
      .eq('telegram_id', telegramId)
      .order('created_at', { ascending: false })
      .limit(20);

    // 5. Enrich commissions with invited user info + aggregate stats
    let totalTrackedDepositAmount = 0;
    let totalReleasedCommission = 0;
    let totalPendingCommission = 0;
    let releasedCount = 0;
    let pendingCount = 0;

    const perUserCommStats: Record<string, {
      unlocked_commission: number;
      pending_commission: number;
      total_wagered: number;
      required_wager: number;
      commission_deposits: number;
    }> = {};

    const enrichedCommissions = commissions.map((c: any) => {
      const depAmt = Number(c.deposit_amount || 0);
      const commAmt = Number(c.commission_amount || 0);
      const reqWager = Number(c.required_wager || 0);
      const wagered = Number(c.wagered_amount || 0);
      const tg = c.invited_telegram_id;
      const uInfo = invitedMap.get(tg);

      if (c.status !== 'cancelled') {
        totalTrackedDepositAmount += depAmt;
      }
      if (c.status === 'released') {
        totalReleasedCommission += commAmt;
        releasedCount += 1;
      } else if (c.status === 'pending') {
        totalPendingCommission += commAmt;
        pendingCount += 1;
      }

      if (!perUserCommStats[tg]) {
        perUserCommStats[tg] = {
          unlocked_commission: 0,
          pending_commission: 0,
          total_wagered: 0,
          required_wager: 0,
          commission_deposits: 0,
        };
      }
      perUserCommStats[tg].commission_deposits += 1;
      perUserCommStats[tg].total_wagered += wagered;
      perUserCommStats[tg].required_wager += reqWager;
      if (c.status === 'released') perUserCommStats[tg].unlocked_commission += commAmt;
      if (c.status === 'pending') perUserCommStats[tg].pending_commission += commAmt;

      const progressPct = reqWager > 0 ? Math.min(100, Math.round((wagered / reqWager) * 100)) : 100;

      return {
        id: c.id,
        deposit_id: c.deposit_id,
        invited_telegram_id: tg,
        invited_first_name: uInfo?.first_name || `User ${tg}`,
        invited_username: uInfo?.username || null,
        deposit_amount: depAmt,
        commission_rate: Number(c.commission_rate ?? commissionRate),
        commission_amount: commAmt,
        required_wager: reqWager,
        wagered_amount: wagered,
        progress_percent: progressPct,
        remaining_wager: Math.max(0, Number((reqWager - wagered).toFixed(2))),
        status: c.status,
        created_at: c.created_at,
        released_at: c.released_at,
      };
    });

    const totalAllInviteeDeposits = Object.values(userDepositTotals).reduce(
      (sum, s) => sum + s.total_deposited,
      0
    );

    const enrichedInvitedUsers = invitedUsers.map((u: any) => {
      const dStat = userDepositTotals[u.telegram_id] || { total_deposited: 0, deposit_count: 0 };
      const cStat = perUserCommStats[u.telegram_id] || {
        unlocked_commission: 0,
        pending_commission: 0,
        total_wagered: 0,
        required_wager: 0,
        commission_deposits: 0,
      };

      return {
        id: u.id,
        telegram_id: u.telegram_id,
        first_name: u.first_name || 'Player',
        username: u.username || null,
        joined_at: u.created_at,
        total_deposited: Number(dStat.total_deposited.toFixed(2)),
        deposit_count: dStat.deposit_count,
        unlocked_commission: Number(cStat.unlocked_commission.toFixed(2)),
        pending_commission: Number(cStat.pending_commission.toFixed(2)),
        total_wagered: Number(cStat.total_wagered.toFixed(2)),
        required_wager: Number(cStat.required_wager.toFixed(2)),
      };
    });

    const botUsername = process.env.BOT_USERNAME || process.env.VITE_BOT_USERNAME || 'hdasebingo_bot';

    res.json({
      inviter: {
        id: inviter.id,
        telegram_id: inviter.telegram_id,
        first_name: inviter.first_name,
        username: inviter.username,
        main_balance: Number(inviter.main_balance || 0),
        bonus_balance: Number(inviter.bonus_balance || 0),
        commission_rate: commissionRate,
        withdrawal_locked: Boolean((inviter as any).withdrawal_locked),
        has_password: Boolean((inviter as any).password_hash),
        official_room_id: HDASE_OFFICIAL_ROOM_ID,
        bot_invite_link: `https://t.me/${botUsername}?start=ref_${inviter.telegram_id}_room_${HDASE_OFFICIAL_ROOM_ID}`,
      },
      stats: {
        total_invited: invitedUsers.length,
        deposited_invited_count: invitedUsers.filter(u => (userDepositTotals[u.telegram_id]?.deposit_count || 0) > 0).length,
        total_invitee_deposits: Number(Math.max(totalAllInviteeDeposits, totalTrackedDepositAmount).toFixed(2)),
        total_released_commission: Number(totalReleasedCommission.toFixed(2)),
        total_pending_commission: Number(totalPendingCommission.toFixed(2)),
        released_count: releasedCount,
        pending_count: pendingCount,
      },
      commissions: enrichedCommissions,
      invited_users: enrichedInvitedUsers,
      recent_withdrawals: recentWithdrawals || [],
    });
  } catch (err: any) {
    console.error('Error loading inviter dashboard:', err);
    res.status(500).json({ error: err.message || 'Failed to load inviter dashboard' });
  }
});

export default router;
