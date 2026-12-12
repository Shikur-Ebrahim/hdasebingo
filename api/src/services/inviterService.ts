import { supabase } from './supabase';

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
