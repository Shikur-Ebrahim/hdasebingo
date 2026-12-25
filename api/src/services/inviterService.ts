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

// Per-user / per-inviter async mutexes to eliminate lost updates during parallel game finishes
const wagerUserLocks = new Map<string, Promise<void>>();
async function withInvitedWagerLock<T>(telegramId: string, fn: () => Promise<T>): Promise<T> {
  const key = String(telegramId);
  const prev = wagerUserLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  wagerUserLocks.set(key, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (wagerUserLocks.get(key) === chained) {
      wagerUserLocks.delete(key);
    }
  }
}

const inviterCreditLocks = new Map<string, Promise<void>>();
async function withInviterCreditLock<T>(inviterKey: string, fn: () => Promise<T>): Promise<T> {
  const key = String(inviterKey);
  const prev = inviterCreditLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  inviterCreditLocks.set(key, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (inviterCreditLocks.get(key) === chained) {
      inviterCreditLocks.delete(key);
    }
  }
}

/**
 * Atomically credits an unlocked commission amount to an inviter's main_balance.
 * Tries SQL RPC `increment_user_balance` first, with serialized CAS retry fallback.
 */
async function creditInviterMainBalance(inviterId: string, inviterTelegramId: string, amount: number): Promise<boolean> {
  const safeAmt = Number(Number(amount || 0).toFixed(2));
  if (safeAmt <= 0) return true;

  return withInviterCreditLock(inviterId || inviterTelegramId, async () => {
    try {
      const { error: rpcErr } = await supabase.rpc('increment_user_balance', {
        p_telegram_id: String(inviterTelegramId),
        p_amount: safeAmt,
      });
      if (!rpcErr) return true;
    } catch {}

    // CAS fallback retry loop (5 attempts)
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data: u } = await supabase
        .from('users')
        .select('id, main_balance')
        .eq('id', inviterId)
        .maybeSingle();
      if (!u) return false;
      const curBal = Number(u.main_balance || 0);
      const nextBal = Number((curBal + safeAmt).toFixed(2));
      const { data: upd, error: updErr } = await supabase
        .from('users')
        .update({ main_balance: nextBal })
        .eq('id', u.id)
        .eq('main_balance', u.main_balance)
        .select('id')
        .maybeSingle();
      if (!updErr && upd) return true;
    }
    return false;
  });
}

export function getInviterSinceSettingKey(telegramId: string): string {
  return `inviter_since_${String(telegramId).trim()}`;
}

export async function recordInviterActivationTimestamp(telegramId: string, iso?: string): Promise<void> {
  try {
    const key = getInviterSinceSettingKey(telegramId);
    const { data: existing } = await supabase.from('settings').select('value').eq('key', key).maybeSingle();
    if (existing?.value) return;
    await supabase.from('settings').upsert({
      key,
      value: iso || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
  } catch {}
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

  await withInvitedWagerLock(invitedTelegramId, async () => {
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

        const invTgId = String(claimed.inviter_telegram_id || '').trim();
        let resolvedInvTg = invTgId;
        if (!resolvedInvTg) {
          const { data: invRow } = await supabase
            .from('users')
            .select('telegram_id')
            .eq('id', claimed.inviter_id)
            .maybeSingle();
          resolvedInvTg = String(invRow?.telegram_id || '');
        }
        if (!resolvedInvTg) continue;

        await creditInviterMainBalance(String(claimed.inviter_id), resolvedInvTg, commAmount);

        const { data: invitedUser } = await supabase
          .from('users')
          .select('first_name, username')
          .eq('telegram_id', String(invitedTelegramId))
          .maybeSingle();

        const invitedLabel = invitedUser?.first_name || invitedUser?.username || `ID ${invitedTelegramId}`;

        await sendTelegramSafe(
          resolvedInvTg,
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
  });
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

export interface SyncMissingCommissionsResult {
  syncedCount: number;
  syncedAmount: number;
  unlockedCount: number;
  unlockedAmount: number;
}

/**
 * Reconciles approved deposits for an inviter's referred users that are missing rows in `inviter_commissions`,
 * and applies any unallocated player wager history FIFO so earned rewards unlock cleanly.
 */
export async function syncMissingInviterCommissionsForInviter(
  inviter: any,
  options?: { includeAllHistorical?: boolean }
): Promise<SyncMissingCommissionsResult> {
  const result: SyncMissingCommissionsResult = {
    syncedCount: 0,
    syncedAmount: 0,
    unlockedCount: 0,
    unlockedAmount: 0,
  };
  if (!inviter || inviter.role !== 'inviter') return result;

  const telegramId = String(inviter.telegram_id);
  const commissionRate = Math.max(
    0,
    Math.min(100, Number((inviter as any).inviter_commission_rate ?? DEFAULT_INVITER_RATE_PCT))
  );

  // 1. Load all invited users (with total_wagered if column exists)
  let allInvitedUsers: any[] = [];
  try {
    allInvitedUsers = await fetchAllPaginatedRows<any>(async (fromIdx, toIdx) =>
      supabase
        .from('users')
        .select('id, telegram_id, first_name, username, total_wagered, created_at')
        .or(`inviter_id.eq.${inviter.id},inviter_id.eq.${telegramId}`)
        .order('id', { ascending: true })
        .range(fromIdx, toIdx)
    );
  } catch (err: any) {
    if (err?.message?.includes('total_wagered')) {
      allInvitedUsers = await fetchAllPaginatedRows<any>(async (fromIdx, toIdx) =>
        supabase
          .from('users')
          .select('id, telegram_id, first_name, username, created_at')
          .or(`inviter_id.eq.${inviter.id},inviter_id.eq.${telegramId}`)
          .order('id', { ascending: true })
          .range(fromIdx, toIdx)
      );
    } else {
      throw err;
    }
  }

  if (allInvitedUsers.length === 0) return result;
  const userByTg = new Map<string, any>();
  for (const u of allInvitedUsers) {
    if (u.telegram_id) userByTg.set(String(u.telegram_id), u);
  }

  // 2. Load existing inviter_commissions across all time
  const existingCommissions = await fetchAllPaginatedRows<any>(async (fromIdx, toIdx) =>
    supabase
      .from('inviter_commissions')
      .select('id, deposit_id, invited_telegram_id, wagered_amount, commission_amount, status, created_at')
      .or(`inviter_id.eq.${inviter.id},inviter_telegram_id.eq.${telegramId}`)
      .order('id', { ascending: true })
      .range(fromIdx, toIdx)
  ).catch(() => []);

  const trackedDepositIds = new Set<string>(
    existingCommissions.map((c: any) => String(c.deposit_id || '')).filter(Boolean)
  );
  const trackedWagerByUser = new Map<string, number>();
  let earliestCommIso: string | null = null;
  for (const c of existingCommissions) {
    const tg = String(c.invited_telegram_id || '');
    if (tg) {
      trackedWagerByUser.set(tg, (trackedWagerByUser.get(tg) || 0) + Number(c.wagered_amount || 0));
    }
    if (c.created_at && (!earliestCommIso || c.created_at < earliestCommIso)) {
      earliestCommIso = c.created_at;
    }
  }

  let effectiveStartIso: string | null = null;
  if (!options?.includeAllHistorical) {
    const { data: sinceSetting } = await supabase
      .from('settings')
      .select('value')
      .eq('key', getInviterSinceSettingKey(telegramId))
      .maybeSingle()
      .then((r) => r, () => ({ data: null }));
    const sinceVal = sinceSetting?.value ? String(sinceSetting.value) : null;
    if (sinceVal && earliestCommIso) {
      effectiveStartIso = sinceVal < earliestCommIso ? sinceVal : earliestCommIso;
    } else {
      effectiveStartIso = sinceVal || earliestCommIso;
    }
    // Without an activation timestamp or prior commission, skip retroactive backfill unless admin explicitly syncs
    if (!effectiveStartIso) return result;
  }

  // 3. Load approved deposits for all invited users and find untracked ones
  const invitedTgIds = Array.from(userByTg.keys());
  const missingDeposits: any[] = [];
  for (let i = 0; i < invitedTgIds.length; i += 500) {
    const chunk = invitedTgIds.slice(i, i + 500);
    const depRows = await fetchAllPaginatedRows<any>(async (fromIdx, toIdx) => {
      let q = supabase
        .from('deposits')
        .select('id, telegram_id, amount, created_at')
        .in('telegram_id', chunk)
        .eq('status', 'approved')
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(fromIdx, toIdx);
      if (effectiveStartIso) {
        q = q.gte('created_at', effectiveStartIso);
      }
      return q;
    });
    for (const d of depRows) {
      if (!trackedDepositIds.has(String(d.id)) && Number(d.amount || 0) > 0) {
        missingDeposits.push(d);
      }
    }
  }

  if (missingDeposits.length === 0) return result;

  const affectedTgIds = new Set<string>();
  for (const d of missingDeposits) {
    const u = userByTg.get(String(d.telegram_id));
    if (!u || u.id === inviter.id || String(u.telegram_id) === telegramId) continue;

    const depAmt = Number(d.amount || 0);
    const terms = calculateInviterCommissionTerms(depAmt, commissionRate);
    if (terms.commissionAmount <= 0) continue;

    const { error: insErr } = await supabase.from('inviter_commissions').insert({
      inviter_id: inviter.id,
      inviter_telegram_id: telegramId,
      invited_user_id: u.id,
      invited_telegram_id: String(u.telegram_id),
      deposit_id: d.id,
      deposit_amount: Number(depAmt.toFixed(2)),
      commission_rate: terms.ratePercent,
      commission_amount: terms.commissionAmount,
      required_wager: terms.requiredWager,
      wagered_amount: 0,
      status: 'pending',
      created_at: d.created_at || new Date().toISOString(),
    });

    if (!insErr) {
      result.syncedCount += 1;
      result.syncedAmount = Number((result.syncedAmount + depAmt).toFixed(2));
      affectedTgIds.add(String(u.telegram_id));
    }
  }

  // 4. Apply any unallocated historical wager (users.total_wagered - existing tracked wager) FIFO
  for (const tgId of affectedTgIds) {
    const u = userByTg.get(tgId);
    const totalWagered = Number(u?.total_wagered || 0);
    const alreadyAllocated = trackedWagerByUser.get(tgId) || 0;
    const unallocatedWager = Number((totalWagered - alreadyAllocated).toFixed(2));
    if (unallocatedWager > 0) {
      const { data: beforeReleased } = await supabase
        .from('inviter_commissions')
        .select('id')
        .eq('invited_telegram_id', tgId)
        .eq('status', 'released');
      const beforeSet = new Set((beforeReleased || []).map((r: any) => r.id));

      await recordInviterWager(tgId, unallocatedWager);

      const { data: afterReleased } = await supabase
        .from('inviter_commissions')
        .select('id, commission_amount')
        .eq('invited_telegram_id', tgId)
        .eq('status', 'released');
      for (const r of afterReleased || []) {
        if (!beforeSet.has(r.id)) {
          result.unlockedCount += 1;
          result.unlockedAmount = Number((result.unlockedAmount + Number(r.commission_amount || 0)).toFixed(2));
        }
      }
    }
  }

  return result;
}

/**
 * Fetch an inviter's full analytics (invited players, deposits, 85%-playthrough commissions,
 * per-user grouped rewards, and recent withdrawals).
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
    groupLimit?: number;
    groupOffset?: number;
  }
) {
  // Auto-reconcile any post-activation deposits that may have missed commission tracking
  try {
    await syncMissingInviterCommissionsForInviter(inviter, { includeAllHistorical: false });
  } catch (syncErr) {
    console.warn('[InviterService] Auto-sync warning:', syncErr);
  }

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

  // Also fetch all-time tracked deposit IDs so we can accurately flag any untracked deposits
  const allTimeCommDepositIds = new Set<string>();
  if (periodCutoffIso) {
    const allTimeIdsRows = await fetchAllPaginatedRows<any>(async (fromIdx, toIdx) =>
      supabase
        .from('inviter_commissions')
        .select('deposit_id')
        .or(`inviter_id.eq.${inviter.id},inviter_telegram_id.eq.${telegramId}`)
        .order('id', { ascending: true })
        .range(fromIdx, toIdx)
    ).catch(() => []);
    for (const r of allTimeIdsRows) {
      if (r.deposit_id) allTimeCommDepositIds.add(String(r.deposit_id));
    }
  } else {
    for (const c of commissions) {
      if (c.deposit_id) allTimeCommDepositIds.add(String(c.deposit_id));
    }
  }

  // 3. Approved deposits across all invited users (batched in chunks of 500 + paginated >1,000)
  const invitedTgIds = allInvitedUsers.map((u: any) => u.telegram_id).filter(Boolean);
  const userDepositTotals: Record<string, { total_deposited: number; deposit_count: number }> = {};
  const untrackedDepositsSummary = { count: 0, amount: 0 };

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
        const amt = Number(d.amount || 0);
        if (!userDepositTotals[d.telegram_id]) {
          userDepositTotals[d.telegram_id] = { total_deposited: 0, deposit_count: 0 };
        }
        userDepositTotals[d.telegram_id].total_deposited += amt;
        userDepositTotals[d.telegram_id].deposit_count += 1;
        if (!allTimeCommDepositIds.has(String(d.id)) && amt > 0) {
          untrackedDepositsSummary.count += 1;
          untrackedDepositsSummary.amount = Number((untrackedDepositsSummary.amount + amt).toFixed(2));
        }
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

  // 5. Enrich commissions, aggregate stats, and group multiple deposits by the SAME invited user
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

  const groupedByUserMap = new Map<
    string,
    {
      id: string;
      invited_user_id: string;
      invited_telegram_id: string;
      invited_first_name: string;
      invited_username: string | null;
      deposit_count: number;
      total_deposited: number;
      total_commission: number;
      unlocked_commission: number;
      pending_commission: number;
      unlocked_count: number;
      pending_count: number;
      total_wagered: number;
      required_wager: number;
      remaining_wager: number;
      progress_percent: number;
      status: 'pending' | 'released';
      latest_activity_at: string;
      latest_released_at: string | null;
      active_deposit: {
        id: string;
        deposit_amount: number;
        commission_amount: number;
        required_wager: number;
        wagered_amount: number;
        remaining_wager: number;
        progress_percent: number;
        created_at: string;
      } | null;
      deposits: any[];
    }
  >();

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
    const remainingWager = Math.max(0, Number((reqWager - wagered).toFixed(2)));

    const item = {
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
      remaining_wager: remainingWager,
      status: c.status,
      created_at: c.created_at,
      released_at: c.released_at,
    };

    if (c.status !== 'cancelled') {
      let grp = groupedByUserMap.get(tg);
      if (!grp) {
        grp = {
          id: tg,
          invited_user_id: String(c.invited_user_id || uInfo?.id || tg),
          invited_telegram_id: tg,
          invited_first_name: item.invited_first_name,
          invited_username: item.invited_username,
          deposit_count: 0,
          total_deposited: 0,
          total_commission: 0,
          unlocked_commission: 0,
          pending_commission: 0,
          unlocked_count: 0,
          pending_count: 0,
          total_wagered: 0,
          required_wager: 0,
          remaining_wager: 0,
          progress_percent: 100,
          status: 'released',
          latest_activity_at: item.created_at,
          latest_released_at: item.released_at || null,
          active_deposit: null,
          deposits: [],
        };
        groupedByUserMap.set(tg, grp);
      }
      grp.deposit_count += 1;
      grp.total_deposited = Number((grp.total_deposited + depAmt).toFixed(2));
      grp.total_commission = Number((grp.total_commission + commAmt).toFixed(2));
      grp.total_wagered = Number((grp.total_wagered + wagered).toFixed(2));
      grp.required_wager = Number((grp.required_wager + reqWager).toFixed(2));
      if (c.status === 'released') {
        grp.unlocked_commission = Number((grp.unlocked_commission + commAmt).toFixed(2));
        grp.unlocked_count += 1;
        if (item.released_at && (!grp.latest_released_at || item.released_at > grp.latest_released_at)) {
          grp.latest_released_at = item.released_at;
        }
      } else if (c.status === 'pending') {
        grp.pending_commission = Number((grp.pending_commission + commAmt).toFixed(2));
        grp.pending_count += 1;
        grp.status = 'pending';
        // Oldest pending deposit in FIFO order becomes active_deposit
        if (!grp.active_deposit || item.created_at < grp.active_deposit.created_at) {
          grp.active_deposit = {
            id: item.id,
            deposit_amount: item.deposit_amount,
            commission_amount: item.commission_amount,
            required_wager: item.required_wager,
            wagered_amount: item.wagered_amount,
            remaining_wager: item.remaining_wager,
            progress_percent: item.progress_percent,
            created_at: item.created_at,
          };
        }
      }
      if (item.created_at > grp.latest_activity_at) {
        grp.latest_activity_at = item.created_at;
      }
      grp.deposits.push(item);
    }

    return item;
  });

  const groupedRewards = Array.from(groupedByUserMap.values())
    .map((grp) => {
      const rem = Math.max(0, Number((grp.required_wager - grp.total_wagered).toFixed(2)));
      const pct = grp.required_wager > 0 ? Math.min(100, Math.round((grp.total_wagered / grp.required_wager) * 100)) : 100;
      return {
        ...grp,
        remaining_wager: rem,
        progress_percent: pct,
      };
    })
    .sort((a, b) => (b.latest_activity_at || '').localeCompare(a.latest_activity_at || ''));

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
  const groupLimit = Math.max(1, Math.min(100, options?.groupLimit ?? 15));
  const groupOffset = Math.max(0, options?.groupOffset ?? 0);

  const pagedCommissions = enrichedCommissions.slice(commOffset, commOffset + commLimit);
  const pagedGroupedRewards = groupedRewards.slice(groupOffset, groupOffset + groupLimit);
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
      total_tracked_deposits: Number(totalTrackedDepositAmount.toFixed(2)),
      total_released_commission: Number(totalReleasedCommission.toFixed(2)),
      total_pending_commission: Number(totalPendingCommission.toFixed(2)),
      released_count: releasedCount,
      pending_count: pendingCount,
      untracked_deposits_count: untrackedDepositsSummary.count,
      untracked_deposits_amount: untrackedDepositsSummary.amount,
    },
    counts: {
      commissions_total: enrichedCommissions.length,
      grouped_rewards_total: groupedRewards.length,
      invited_total: enrichedInvitedUsers.length,
      withdrawals_total: wdTotal,
    },
    pagination: {
      commissions_has_more: commOffset + pagedCommissions.length < enrichedCommissions.length,
      grouped_rewards_has_more: groupOffset + pagedGroupedRewards.length < groupedRewards.length,
      invited_has_more: invOffset + pagedInvitedUsers.length < enrichedInvitedUsers.length,
      withdrawals_has_more: wdOffset + wdList.length < wdTotal,
    },
    grouped_rewards: pagedGroupedRewards,
    commissions: pagedCommissions,
    invited_users: pagedInvitedUsers,
    recent_withdrawals: wdList,
  };
}

