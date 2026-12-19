import { supabase } from './supabase';
import { fetchAllPaginatedRows } from './financialAuditService';

export const HDASE_OFFICIAL_ROOM_ID = 'd7c9114a-e112-426f-8f9b-13c00050279c';
export const DEFAULT_INVITER_RATE_PCT = 10;
export const INVITER_WAGER_PLAYTHROUGH_RATIO = 0.85; // 85% of deposit must be played in cartelas

export interface InviterCommissionTerms {
  ratePercent: number;
  commissionAmount: number;
  requiredWager: number;
}

export interface WagerAllocatableRow {
  id: string;
  required_wager: number;
  wagered_amount: number;
}

export interface WagerAllocationStep<T extends WagerAllocatableRow> {
  row: T;
  nextWagered: number;
  unlocked: boolean;
}

/**
 * Pure helper computing commission reward & 85% playthrough threshold for an inviter deposit.
 */
export function calculateInviterCommissionTerms(
  depositAmount: number,
  ratePct?: number | null
): InviterCommissionTerms {
  const safeAmount = Math.max(0, Number(depositAmount) || 0);
  const rawRate = ratePct === undefined || ratePct === null || isNaN(Number(ratePct))
    ? DEFAULT_INVITER_RATE_PCT
    : Number(ratePct);
  const ratePercent = Math.max(0, Math.min(100, rawRate));
  const commissionAmount = Number(((safeAmount * ratePercent) / 100).toFixed(2));
  const requiredWager = Number((safeAmount * INVITER_WAGER_PLAYTHROUGH_RATIO).toFixed(2));

  return { ratePercent, commissionAmount, requiredWager };
}

/**
 * Pure FIFO allocator applying newly wagered cartela ETB against oldest pending inviter commissions.
 */
export function allocateWagerFifo<T extends WagerAllocatableRow>(
  pendingRows: T[],
  wagerAmount: number
): Array<WagerAllocationStep<T>> {
  let remaining = Math.max(0, Number(wagerAmount) || 0);
  const steps: Array<WagerAllocationStep<T>> = [];

  for (const row of pendingRows) {
    if (remaining <= 0) break;
    const req = Math.max(0, Number(row.required_wager) || 0);
    const cur = Math.max(0, Number(row.wagered_amount) || 0);
    const needed = Math.max(0, Number((req - cur).toFixed(2)));

    if (needed === 0) {
      steps.push({ row, nextWagered: req, unlocked: true });
      continue;
    }

    const applied = Math.min(remaining, needed);
    const nextWagered = Number((cur + applied).toFixed(2));
    remaining = Number((remaining - applied).toFixed(2));
    const unlocked = nextWagered >= req;

    steps.push({
      row,
      nextWagered: unlocked ? req : nextWagered,
      unlocked,
    });
  }

  return steps;
}

async function sendTelegramSafe(chatId: string, text: string): Promise<void> {
  const botToken = process.env.BOT_TOKEN;
  if (!botToken || !chatId || chatId.startsWith('sys_') || chatId.startsWith('10000000')) return;
  try {
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'Markdown' }),
    });
  } catch (err) {
    console.error('Telegram notification error (inviter):', err);
  }
}

/**
 * Resolves a depositor's inviter user.
 * When inviter has role === 'inviter', records a pending commission requiring 85% cartela playthrough
 * before releasing 10% (or custom rate) to the inviter's main_balance.
 * Returns { handledByInviterRole: true } so callers skip legacy 1st-deposit bonus_balance rewards.
 */
export async function trackInviterDepositPending(params: {
  depositId: string;
  depositAmount: number;
  depositor: {
    id: string;
    telegram_id: string;
    inviter_id?: string | null;
    first_name?: string | null;
    username?: string | null;
  };
}): Promise<{ handledByInviterRole: boolean; commissionId?: string }> {
  const { depositId, depositAmount, depositor } = params;
  if (!depositor?.inviter_id || !depositId || depositAmount <= 0) {
    return { handledByInviterRole: false };
  }

  try {
    const invRef = String(depositor.inviter_id).trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(invRef);

    let invQuery = supabase
      .from('users')
      .select('id, telegram_id, role, first_name, inviter_commission_rate')
      .eq(isUuid ? 'id' : 'telegram_id', invRef);

    let { data: inviter, error: invErr } = await invQuery.maybeSingle();

    if (invErr && invErr.message?.includes('inviter_commission_rate')) {
      const fb = await supabase
        .from('users')
        .select('id, telegram_id, role, first_name')
        .eq(isUuid ? 'id' : 'telegram_id', invRef)
        .maybeSingle();
      inviter = fb.data ? { ...fb.data, inviter_commission_rate: DEFAULT_INVITER_RATE_PCT } : null;
    }

    if (!inviter || inviter.role !== 'inviter') {
      return { handledByInviterRole: false };
    }

    // Prevent self-referral commission
    if (inviter.id === depositor.id || inviter.telegram_id === depositor.telegram_id) {
      return { handledByInviterRole: true };
    }

    const terms = calculateInviterCommissionTerms(depositAmount, (inviter as any).inviter_commission_rate);
    if (terms.commissionAmount <= 0) {
      return { handledByInviterRole: true };
    }

    const { data: inserted, error: insErr } = await supabase
      .from('inviter_commissions')
      .insert({
        inviter_id: inviter.id,
        inviter_telegram_id: String(inviter.telegram_id),
        invited_user_id: depositor.id,
        invited_telegram_id: String(depositor.telegram_id),
        deposit_id: depositId,
        deposit_amount: Number(depositAmount.toFixed(2)),
        commission_rate: terms.ratePercent,
        commission_amount: terms.commissionAmount,
        required_wager: terms.requiredWager,
        wagered_amount: 0,
        status: 'pending',
      })
      .select('id')
      .maybeSingle();

    if (insErr) {
      // Unique violation on deposit_id = already recorded cleanly
      if (insErr.code === '23505') {
        return { handledByInviterRole: true };
      }
      console.error('Failed to insert inviter_commissions row:', insErr.message);
      return { handledByInviterRole: true };
    }

    const invitedDisplay = depositor.first_name || depositor.username || `ID ${depositor.telegram_id}`;
    await sendTelegramSafe(
      String(inviter.telegram_id),
      `📥 *New Referral Deposit Tracked!*\n\n` +
      `👤 Player: *${invitedDisplay.replace(/[*_`[\]]/g, '')}*\n` +
      `💵 Deposit: *${depositAmount.toLocaleString('en-US')} ETB*\n` +
      `🎁 Commission (${terms.ratePercent}%): *${terms.commissionAmount.toLocaleString('en-US')} ETB* _(Pending Playthrough)_\n\n` +
      `🎮 Unlocks into your *Main Balance* automatically once they buy *${terms.requiredWager.toLocaleString('en-US')} ETB* (85%) in cartelas.`
    );

    return { handledByInviterRole: true, commissionId: inserted?.id };
  } catch (err) {
    console.error('trackInviterDepositPending error:', err);
    return { handledByInviterRole: false };
  }
}

/**
 * Credits an invited player's completed real cartela wager against their pending inviter commissions (FIFO).
 * Unlocks commission into inviter's main_balance atomically once 85% playthrough is met.
 */
export async function recordInviterWager(invitedTelegramId: string, wagerAmount: number): Promise<void> {
  if (!invitedTelegramId || wagerAmount <= 0) return;
  if (invitedTelegramId.startsWith('sys_') || invitedTelegramId.startsWith('10000000')) return;

  try {
    const { data: pendingRows, error } = await supabase
      .from('inviter_commissions')
      .select('*')
      .eq('invited_telegram_id', String(invitedTelegramId))
      .eq('status', 'pending')
      .order('created_at', { ascending: true });

    if (error || !pendingRows || pendingRows.length === 0) {
      return;
    }

    const steps = allocateWagerFifo(pendingRows, wagerAmount);

    for (const step of steps) {
      const row = step.row as any;
      if (!step.unlocked) {
        await supabase
          .from('inviter_commissions')
          .update({ wagered_amount: step.nextWagered })
          .eq('id', row.id)
          .eq('status', 'pending');
        continue;
      }

      // Atomic conditional transition: pending -> released (guarantees no double payout)
      const { data: claimed, error: claimErr } = await supabase
        .from('inviter_commissions')
        .update({
          wagered_amount: step.nextWagered,
          status: 'released',
          released_at: new Date().toISOString(),
        })
        .eq('id', row.id)
        .eq('status', 'pending')
        .select('*')
        .maybeSingle();

      if (claimErr || !claimed) continue;

      const commAmount = Number(claimed.commission_amount || 0);
      if (commAmount <= 0) continue;

      const { data: invUser } = await supabase
        .from('users')
        .select('id, telegram_id, main_balance, first_name')
        .eq('id', claimed.inviter_id)
        .maybeSingle();

      if (!invUser) continue;

      const nextMain = Number((Number(invUser.main_balance || 0) + commAmount).toFixed(2));
      await supabase
        .from('users')
        .update({ main_balance: nextMain })
        .eq('id', invUser.id);

      const { data: invitedUser } = await supabase
        .from('users')
        .select('first_name, username')
        .eq('telegram_id', String(invitedTelegramId))
        .maybeSingle();

      const invitedLabel = invitedUser?.first_name || invitedUser?.username || `ID ${invitedTelegramId}`;

      await sendTelegramSafe(
        String(invUser.telegram_id),
        `💰 *Inviter Commission Unlocked!*\n\n` +
        `👤 Player: *${invitedLabel.replace(/[*_`[\]]/g, '')}*\n` +
        `🎯 Playthrough Completed: *${Number(claimed.required_wager).toLocaleString('en-US')} ETB* (85% of ${Number(claimed.deposit_amount).toLocaleString('en-US')} ETB deposit)\n` +
        `✅ Commission Added: *+${commAmount.toLocaleString('en-US')} ETB* (${claimed.commission_rate}%)\n\n` +
        `💵 Added directly to your *Main Balance* (Withdrawable)!`
      );
    }
  } catch (err) {
    console.error('recordInviterWager error:', err);
  }
}

/**
 * Aggregates real cartelas per player from a finished (non-rematch, non-refunded) bingo game
 * and applies each player's cartela buy total toward any pending inviter playthrough commissions.
 */
export async function recordInviterWagersForFinishedGame(
  realPlayers: Array<{ telegram_id: string; is_system?: boolean }>,
  stake: number
): Promise<void> {
  const stakeAmt = Number(stake || 0);
  if (stakeAmt <= 0 || !realPlayers || realPlayers.length === 0) return;

  const totalsByUser: Record<string, number> = {};
  for (const p of realPlayers) {
    if (p.is_system || !p.telegram_id) continue;
    totalsByUser[p.telegram_id] = (totalsByUser[p.telegram_id] || 0) + stakeAmt;
  }

  const entries = Object.entries(totalsByUser);
  if (entries.length === 0) return;

  await Promise.allSettled(
    entries.map(async ([tgId, amt]) => {
      await Promise.allSettled([
        recordInviterWager(tgId, amt),
        (async () => {
          try {
            const { data: uRow, error: uErr } = await supabase
              .from('users')
              .select('id, total_games, total_wagered')
              .eq('telegram_id', tgId)
              .maybeSingle();
            if (!uErr && uRow) {
              await supabase
                .from('users')
                .update({
                  total_games: Number(uRow.total_games || 0) + 1,
                  total_wagered: Number((Number(uRow.total_wagered || 0) + amt).toFixed(2)),
                })
                .eq('id', uRow.id);
            } else if (uErr && uErr.message?.includes('total_wagered')) {
              const { data: fbRow } = await supabase
                .from('users')
                .select('id, total_games')
                .eq('telegram_id', tgId)
                .maybeSingle();
              if (fbRow) {
                await supabase
                  .from('users')
                  .update({ total_games: Number(fbRow.total_games || 0) + 1 })
                  .eq('id', fbRow.id);
              }
            }
          } catch {}
        })(),
      ]);
    })
  );
}

/**
 * Resolve cutoff ISO timestamp in EAT (UTC+3) for Admin Inviters time filtering.
 */
export function resolvePeriodCutoffIso(period?: string): string | null {
  if (!period || period === 'all') return null;
  const nowMs = Date.now();
  const eatOffsetMs = 3 * 60 * 60 * 1000;
  const eatNow = new Date(nowMs + eatOffsetMs);
  eatNow.setUTCHours(0, 0, 0, 0);
  const startOfTodayUtcMs = eatNow.getTime() - eatOffsetMs;

  if (period === 'today') return new Date(startOfTodayUtcMs).toISOString();
  if (period === '7d') return new Date(startOfTodayUtcMs - 6 * 86400000).toISOString();
  if (period === '30d') return new Date(startOfTodayUtcMs - 29 * 86400000).toISOString();
  return null;
}

/**
 * Fetch an inviter's full analytics (invited players, deposits, 85%-playthrough commissions, recent withdrawals).
 * Reused by both `/api/inviter/dashboard` and `/api/admin/inviters/:telegramId`.
 */
export async function buildInviterDetailsAnalytics(
  inviter: any,
  periodCutoffIso: string | null = null,
  options?: {
    commLimit?: number;
    commOffset?: number;
    invLimit?: number;
    invOffset?: number;
    wdLimit?: number;
    wdOffset?: number;
  }
) {
  const telegramId = String(inviter.telegram_id);
  const commissionRate = Number((inviter as any).inviter_commission_rate ?? DEFAULT_INVITER_RATE_PCT);

  // 1. Fetch all invited users safely across >1,000 rows
  const allInvitedUsers = await fetchAllPaginatedRows<any>(async (fromIdx, toIdx) =>
    supabase
      .from('users')
      .select('id, telegram_id, first_name, username, created_at')
      .or(`inviter_id.eq.${inviter.id},inviter_id.eq.${telegramId}`)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(fromIdx, toIdx)
  );

  const invitedMap = new Map<string, any>();
  for (const u of allInvitedUsers) {
    invitedMap.set(u.telegram_id, u);
  }

  const invitedUsers = periodCutoffIso
    ? allInvitedUsers.filter((u: any) => u.created_at >= periodCutoffIso)
    : allInvitedUsers;

  // 2. Fetch commission records safely across >1,000 rows
  const commissions: any[] = await fetchAllPaginatedRows<any>(async (fromIdx, toIdx) => {
    let q = supabase
      .from('inviter_commissions')
      .select('*')
      .or(`inviter_id.eq.${inviter.id},inviter_telegram_id.eq.${telegramId}`)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(fromIdx, toIdx);
    if (periodCutoffIso) {
      q = q.gte('created_at', periodCutoffIso);
    }
    return q;
  }).catch(() => []);

  // 3. Approved deposits across all invited users (batched in chunks of 500 + paginated >1,000)
  const invitedTgIds = allInvitedUsers.map((u: any) => u.telegram_id).filter(Boolean);
  const userDepositTotals: Record<string, { total_deposited: number; deposit_count: number }> = {};
  if (invitedTgIds.length > 0) {
    for (let i = 0; i < invitedTgIds.length; i += 500) {
      const chunk = invitedTgIds.slice(i, i + 500);
      const depRows = await fetchAllPaginatedRows<any>(async (fromIdx, toIdx) => {
        let q = supabase
          .from('deposits')
          .select('id, telegram_id, amount, created_at')
          .in('telegram_id', chunk)
          .eq('status', 'approved')
          .order('id', { ascending: true })
          .range(fromIdx, toIdx);
        if (periodCutoffIso) {
          q = q.gte('created_at', periodCutoffIso);
        }
        return q;
      });

      for (const d of depRows) {
        if (!userDepositTotals[d.telegram_id]) {
          userDepositTotals[d.telegram_id] = { total_deposited: 0, deposit_count: 0 };
        }
        userDepositTotals[d.telegram_id].total_deposited += Number(d.amount || 0);
        userDepositTotals[d.telegram_id].deposit_count += 1;
      }
    }
  }

  // 4. Withdrawals for this inviter (total count + paginated slice)
  const wdLimit = Math.max(1, Math.min(100, options?.wdLimit ?? 10));
  const wdOffset = Math.max(0, options?.wdOffset ?? 0);
  let withQuery = supabase
    .from('withdrawals')
    .select('id, amount, net_amount, fee_amount, status, account_name, account_number, created_at, withdrawal_methods(type)', { count: 'exact' })
    .eq('telegram_id', telegramId)
    .order('created_at', { ascending: false })
    .range(wdOffset, wdOffset + wdLimit - 1);
  if (periodCutoffIso) {
    withQuery = withQuery.gte('created_at', periodCutoffIso);
  }
  const { data: recentWithdrawals, count: totalWithdrawalsCount } = await withQuery;

  // 5. Enrich commissions & aggregate stats
  let totalTrackedDepositAmount = 0;
  let totalReleasedCommission = 0;
  let totalPendingCommission = 0;
  let releasedCount = 0;
  let pendingCount = 0;

  const perUserCommStats: Record<
    string,
    {
      unlocked_commission: number;
      pending_commission: number;
      total_wagered: number;
      required_wager: number;
      commission_deposits: number;
    }
  > = {};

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

  const commLimit = Math.max(1, Math.min(100, options?.commLimit ?? 10));
  const commOffset = Math.max(0, options?.commOffset ?? 0);
  const invLimit = Math.max(1, Math.min(100, options?.invLimit ?? 10));
  const invOffset = Math.max(0, options?.invOffset ?? 0);

  const pagedCommissions = enrichedCommissions.slice(commOffset, commOffset + commLimit);
  const pagedInvitedUsers = enrichedInvitedUsers.slice(invOffset, invOffset + invLimit);
  const wdList = recentWithdrawals || [];
  const wdTotal = Number(totalWithdrawalsCount ?? wdList.length);

  return {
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
      created_at: inviter.created_at,
      official_room_id: HDASE_OFFICIAL_ROOM_ID,
      bot_invite_link: `https://t.me/${botUsername}?start=${inviter.telegram_id}`,
    },
    stats: {
      total_invited: invitedUsers.length,
      deposited_invited_count: allInvitedUsers.filter(
        (u: any) => (userDepositTotals[u.telegram_id]?.deposit_count || 0) > 0
      ).length,
      total_invitee_deposits: Number(Math.max(totalAllInviteeDeposits, totalTrackedDepositAmount).toFixed(2)),
      total_released_commission: Number(totalReleasedCommission.toFixed(2)),
      total_pending_commission: Number(totalPendingCommission.toFixed(2)),
      released_count: releasedCount,
      pending_count: pendingCount,
    },
    counts: {
      commissions_total: enrichedCommissions.length,
      invited_total: enrichedInvitedUsers.length,
      withdrawals_total: wdTotal,
    },
    pagination: {
      commissions_has_more: commOffset + pagedCommissions.length < enrichedCommissions.length,
      invited_has_more: invOffset + pagedInvitedUsers.length < enrichedInvitedUsers.length,
      withdrawals_has_more: wdOffset + wdList.length < wdTotal,
    },
    commissions: pagedCommissions,
    invited_users: pagedInvitedUsers,
    recent_withdrawals: wdList,
  };
}

