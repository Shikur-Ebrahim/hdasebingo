import { Context } from 'grammy';
import { supabase } from '../services/supabase';
import {
  deleteBotNotificationMessages,
  getBotDepositWorkersFallbackMap,
  getBotMethodWorkersFallbackMap,
  getEligibleDepositWorkersDetailsFromBot,
  notifyWorkersDepositFromBot,
  removeBotNotificationButtons,
  saveBotDepositWorkerFallback,
} from '../services/botNotifications';

// In-memory lock to prevent concurrent / double-click execution on the same deposit or withdrawal
const processingLocks = new Set<string>();

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function safeAnswerCallback(
  ctx: Context,
  options?: Parameters<Context['answerCallbackQuery']>[0]
): Promise<void> {
  try {
    await ctx.answerCallbackQuery(options);
  } catch (err) {
    console.warn('answerCallbackQuery warning:', (err as any)?.message || err);
  }
}

async function clearInlineButtons(ctx: Context): Promise<void> {
  try {
    await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
  } catch (_) {}
}

/**
 * Authorize caller as worker or admin (checks permission flag if permissions column exists)
 */
async function authorizeWorker(
  callerId: string,
  requiredPerm: 'deposits' | 'withdrawals'
): Promise<{
  authorized: boolean;
  reason?: string;
  worker?: { id: string; telegram_id: string; role: string; username?: string; first_name?: string };
}> {
  let { data: worker, error } = await supabase
    .from('users')
    .select('id, telegram_id, role, username, first_name, permissions')
    .eq('telegram_id', callerId)
    .maybeSingle();

  if (error && error.message?.includes('permissions')) {
    const fb = await supabase
      .from('users')
      .select('id, telegram_id, role, username, first_name')
      .eq('telegram_id', callerId)
      .maybeSingle();
    worker = fb.data ? { ...fb.data, permissions: {} } : null;
  }

  if (!worker || (worker.role !== 'worker' && worker.role !== 'admin')) {
    return {
      authorized: false,
      reason: '⚠️ Unauthorized: Only workers and admins can perform this action.',
    };
  }

  if (worker.role === 'worker' && worker.permissions && worker.permissions[requiredPerm] === false) {
    return {
      authorized: false,
      reason: `⚠️ Unauthorized: You do not have permission for ${requiredPerm}.`,
    };
  }

  return { authorized: true, worker };
}

/**
 * Handle worker/admin deposit approval or rejection directly from Telegram
 */
export async function handleDepositAction(ctx: Context, action: 'approve' | 'reject', depositId: string) {
  const lockKey = `deposit:${depositId}`;
  if (processingLocks.has(lockKey)) {
    await safeAnswerCallback(ctx, {
      text: '⏳ Already processing this deposit, please wait...',
    });
    return;
  }

  processingLocks.add(lockKey);
  try {
    const callerId = String(ctx.from?.id || '');

    // 1. Check if caller is authorized (worker or admin)
    const auth = await authorizeWorker(callerId, 'deposits');
    if (!auth.authorized || !auth.worker) {
      await safeAnswerCallback(ctx, {
        text: auth.reason || '⚠️ Unauthorized.',
        show_alert: true,
      });
      return;
    }
    const worker = auth.worker;

    // 2. Fetch deposit record
    const { data: deposit, error: depErr } = await supabase
      .from('deposits')
      .select('*')
      .eq('id', depositId)
      .maybeSingle();

    if (depErr || !deposit) {
      await safeAnswerCallback(ctx, { text: '❌ Deposit not found.', show_alert: true });
      return;
    }

    // Verify per-worker assignment if caller is a worker (checks DB column, fallback map & deposit_methods)
    const [depFbMap, methodFbMap] = await Promise.all([
      getBotDepositWorkersFallbackMap(),
      getBotMethodWorkersFallbackMap(),
    ]);
    let effectiveAssignedId: string | null = (deposit as any).assigned_worker_id || depFbMap[depositId]?.assigned_worker_id || null;
    let effectiveAssignedName: string | null = (deposit as any).assigned_worker_name || depFbMap[depositId]?.assigned_worker_name || null;
    if (!effectiveAssignedId && deposit.method_id) {
      effectiveAssignedId = methodFbMap[deposit.method_id]?.worker_telegram_id || null;
      effectiveAssignedName = methodFbMap[deposit.method_id]?.worker_name || null;
      if (!effectiveAssignedId) {
        const { data: dm } = await supabase.from('deposit_methods').select('worker_telegram_id, worker_name').eq('id', deposit.method_id).maybeSingle();
        effectiveAssignedId = (dm as any)?.worker_telegram_id || null;
        effectiveAssignedName = (dm as any)?.worker_name || null;
      }
    }

    if (
      worker.role === 'worker' &&
      effectiveAssignedId &&
      String(effectiveAssignedId) !== callerId
    ) {
      await safeAnswerCallback(ctx, {
        text: `⚠️ This deposit is assigned to ${effectiveAssignedName || 'another worker'}.`,
        show_alert: true,
      });
      return;
    }

    // 3. Prevent duplicate action
    if (deposit.status === 'approved') {
      await safeAnswerCallback(ctx, { text: '⚠️ This deposit is already approved.', show_alert: true });
      await clearInlineButtons(ctx);
      return;
    }

    if (deposit.status === 'rejected') {
      await safeAnswerCallback(ctx, { text: '⚠️ This deposit was already rejected.', show_alert: true });
      await clearInlineButtons(ctx);
      return;
    }

    const workerName = worker.username ? `@${worker.username}` : (worker.first_name || 'Worker');
    const nowEAT = new Date().toLocaleTimeString('en-US', {
      timeZone: 'Africa/Addis_Ababa',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });

    // ── REJECT ACTION ────────────────────────────────────────────────────────
    if (action === 'reject') {
      // Atomic conditional update so only one worker/request can reject
      const rejectPayload: any = {
        status: 'rejected',
        verified_by_worker_id: callerId,
        verified_by_worker_name: workerName,
        updated_at: new Date().toISOString(),
      };
      let { data: claimedReject, error: updErr } = await supabase
        .from('deposits')
        .update(rejectPayload)
        .eq('id', depositId)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();

      if (updErr && updErr.message?.includes('verified_by_worker')) {
        delete rejectPayload.verified_by_worker_id;
        delete rejectPayload.verified_by_worker_name;
        const retry = await supabase
          .from('deposits')
          .update(rejectPayload)
          .eq('id', depositId)
          .eq('status', 'pending')
          .select('id')
          .maybeSingle();
        claimedReject = retry.data;
        updErr = retry.error;
      }

      if (updErr) {
        await safeAnswerCallback(ctx, { text: '❌ Error: ' + updErr.message, show_alert: true });
        return;
      }

      if (!claimedReject) {
        await safeAnswerCallback(ctx, { text: '⚠️ This deposit was already processed.', show_alert: true });
        await clearInlineButtons(ctx);
        return;
      }

      // Immediately confirm to worker & delete/clear worker message
      await safeAnswerCallback(ctx, { text: '❌ Deposit rejected and removed.' });
      try {
        await ctx.deleteMessage();
      } catch (_) {
        await clearInlineButtons(ctx);
      }

      // Notify user & clean up other workers' messages
      await Promise.allSettled([
        (async () => {
          try {
            const rejMsg = `❌ *Deposit Rejected*\n\n` +
              `Your deposit request of *${Number(deposit.amount).toLocaleString('en-US')} ETB* could not be verified and has been rejected.\n\n` +
              `If you believe this is an error, please contact our support team with your receipt.`;
            await ctx.api.sendMessage(deposit.telegram_id, rejMsg, { parse_mode: 'Markdown' });
          } catch (e) {
            console.error('Failed to notify user on deposit rejection:', e);
          }
        })(),
        deleteBotNotificationMessages('deposit', depositId, ctx.from?.id),
      ]);
      return;
    }

    // ── APPROVE ACTION ───────────────────────────────────────────────────────
    const targetTelegramId = String(deposit.telegram_id).trim();

    // Verify depositor exists before claiming
    const { data: depRecord, error: userFetchErr } = await supabase
      .from('users')
      .select('id, telegram_id, main_balance, bonus_balance, inviter_id, username, first_name')
      .eq('telegram_id', targetTelegramId)
      .maybeSingle();

    if (userFetchErr || !depRecord) {
      await safeAnswerCallback(ctx, {
        text: `❌ Depositor user (ID: ${targetTelegramId}) not found in users table.`,
        show_alert: true,
      });
      return;
    }

    // Check prior approved deposits (excluding this deposit)
    const { count: approvedCount } = await supabase
      .from('deposits')
      .select('*', { count: 'exact', head: true })
      .eq('telegram_id', targetTelegramId)
      .eq('status', 'approved')
      .neq('id', depositId);

    const isFirstDeposit = (approvedCount || 0) === 0;
    const isSecondDeposit = approvedCount === 1;

    const depAmount = Number(deposit.amount || 0);
    if (isNaN(depAmount) || depAmount <= 0) {
      await safeAnswerCallback(ctx, { text: '❌ Invalid deposit amount.', show_alert: true });
      return;
    }

    let depositorBonus = 0;
    let inviterBonus = 0;
    let inviterId: string | null = null;
    let bonusReason = '';

    // 1. First & Second Deposit Bonus
    if (isFirstDeposit || isSecondDeposit) {
      const { data: allSettings } = await supabase.from('settings').select('key, value');
      const getSetting = (key: string, def: string) => allSettings?.find(s => s.key === key)?.value ?? def;

      const firstDepositPct = parseFloat(getSetting('first_deposit_bonus_pct', '7')) / 100;
      const secondDepositPct = parseFloat(getSetting('second_deposit_bonus_pct', '3')) / 100;
      const invitationPct = parseFloat(getSetting('invitation_reward_pct', '10')) / 100;

      if (isFirstDeposit) {
        depositorBonus = Number((depAmount * firstDepositPct).toFixed(2));
        bonusReason = 'First Deposit';
        if (depRecord.inviter_id) {
          inviterId = depRecord.inviter_id;
          inviterBonus = Number((depAmount * invitationPct).toFixed(2));
        }
      } else if (isSecondDeposit && secondDepositPct > 0) {
        depositorBonus = Number((depAmount * secondDepositPct).toFixed(2));
        bonusReason = 'Second Deposit';
      }
    }

    // 2. Weekend Bonus
    let weekendBonus = 0;
    try {
      const { data: wkSettings } = await supabase
        .from('settings')
        .select('key, value')
        .in('key', ['weekend_bonus_enabled', 'weekend_bonus_days', 'weekend_bonus_pct']);
      const getWk = (key: string, def: string) => wkSettings?.find(s => s.key === key)?.value ?? def;

      if (getWk('weekend_bonus_enabled', 'false') === 'true') {
        const wkPct = parseFloat(getWk('weekend_bonus_pct', '10')) / 100;
        let wkDays: number[] = [0, 6];
        try { wkDays = JSON.parse(getWk('weekend_bonus_days', '[0,6]')); } catch (_) {}

        const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
        const depositTime = new Date(deposit.created_at).getTime();
        const eatDate = new Date(depositTime + EAT_OFFSET_MS);
        const dayOfWeek = eatDate.getUTCDay();

        if (wkDays.includes(dayOfWeek) && wkPct > 0) {
          const year = eatDate.getUTCFullYear();
          const month = eatDate.getUTCMonth();
          const day = eatDate.getUTCDate();
          const startOfDayUTC = new Date(Date.UTC(year, month, day, 0, 0, 0, 0) - EAT_OFFSET_MS);
          const endOfDayUTC = new Date(startOfDayUTC.getTime() + 24 * 60 * 60 * 1000 - 1);

          const { count: priorDepositsOnDay } = await supabase
            .from('deposits')
            .select('*', { count: 'exact', head: true })
            .eq('telegram_id', targetTelegramId)
            .eq('status', 'approved')
            .neq('id', depositId)
            .gte('created_at', startOfDayUTC.toISOString())
            .lte('created_at', endOfDayUTC.toISOString());

          if ((priorDepositsOnDay || 0) === 0) {
            weekendBonus = Number((depAmount * wkPct).toFixed(2));
          }
        }
      }
    } catch (err) {
      console.error('Weekend bonus calculation error in bot:', err);
    }

    // 3. ATOMIC CLAIM: Mark deposit as 'approved' ONLY if still 'pending'
    const approvePayload: any = {
      status: 'approved',
      verified_by_worker_id: callerId,
      verified_by_worker_name: workerName,
      updated_at: new Date().toISOString(),
    };
    let { data: claimedDep, error: claimErr } = await supabase
      .from('deposits')
      .update(approvePayload)
      .eq('id', depositId)
      .eq('status', 'pending')
      .select('id, status')
      .maybeSingle();

    if (claimErr && claimErr.message?.includes('verified_by_worker')) {
      delete approvePayload.verified_by_worker_id;
      delete approvePayload.verified_by_worker_name;
      const retry = await supabase
        .from('deposits')
        .update(approvePayload)
        .eq('id', depositId)
        .eq('status', 'pending')
        .select('id, status')
        .maybeSingle();
      claimedDep = retry.data;
      claimErr = retry.error;
    }

    if (claimErr) {
      await safeAnswerCallback(ctx, {
        text: '❌ Database error approving deposit: ' + claimErr.message,
        show_alert: true,
      });
      return;
    }

    if (!claimedDep) {
      const { data: latestDep } = await supabase
        .from('deposits')
        .select('status')
        .eq('id', depositId)
        .maybeSingle();
      await safeAnswerCallback(ctx, {
        text: `⚠️ This deposit was already ${latestDep?.status || 'processed'}.`,
        show_alert: true,
      });
      await clearInlineButtons(ctx);
      return;
    }

    // 4. Re-fetch latest user balance right before crediting (avoids stale balance overwrite) & verify update
    const { data: freshUser, error: freshErr } = await supabase
      .from('users')
      .select('id, main_balance, bonus_balance')
      .eq('id', depRecord.id)
      .single();

    if (freshErr || !freshUser) {
      await supabase
        .from('deposits')
        .update({ status: 'pending', updated_at: new Date().toISOString() })
        .eq('id', depositId)
        .eq('status', 'approved');
      await safeAnswerCallback(ctx, {
        text: '❌ Failed to read user balance. Please try again.',
        show_alert: true,
      });
      return;
    }

    const currentMain = Number(freshUser.main_balance || 0);
    const currentBonus = Number(freshUser.bonus_balance || 0);
    const newMainBalance = Number((currentMain + depAmount).toFixed(2));
    const totalBonusAdded = Number((depositorBonus + weekendBonus).toFixed(2));
    const newBonusBalance = Number((currentBonus + totalBonusAdded).toFixed(2));

    const { data: updatedUser, error: balErr } = await supabase
      .from('users')
      .update({
        main_balance: newMainBalance,
        bonus_balance: newBonusBalance,
      })
      .eq('id', freshUser.id)
      .select('id, main_balance, bonus_balance')
      .single();

    if (balErr || !updatedUser) {
      // CRITICAL ROLLBACK: revert deposit status back to pending so miniapp/worker never show approved without balance
      await supabase
        .from('deposits')
        .update({ status: 'pending', updated_at: new Date().toISOString() })
        .eq('id', depositId)
        .eq('status', 'approved');
      await safeAnswerCallback(ctx, {
        text: '❌ Failed to credit user balance: ' + (balErr?.message || 'Update error'),
        show_alert: true,
      });
      return;
    }

    // 5. Immediately answer callback query & update worker message so buttons disappear on 1st click
    await safeAnswerCallback(ctx, { text: '✅ Deposit approved and balance credited!' });

    const htmlBadge = `\n\n✅ <b>APPROVED</b> by ${escapeHtml(workerName)} at ${escapeHtml(nowEAT)} (EAT)`;
    const plainBadge = `\n\n✅ APPROVED by ${workerName} at ${nowEAT} (EAT)`;
    await updateWorkerMessage(ctx, htmlBadge, plainBadge);

    // 6. Run inviter bonus, user notification, and other-worker notification updates
    await Promise.allSettled([
      (async () => {
        if (!depRecord.inviter_id) return;
        try {
          const invRef = String(depRecord.inviter_id).trim();
          const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(invRef);

          let { data: invRecord, error: invErr } = await (isUuid
            ? supabase.from('users').select('id, telegram_id, role, bonus_balance, inviter_commission_rate').eq('id', invRef).maybeSingle()
            : supabase.from('users').select('id, telegram_id, role, bonus_balance, inviter_commission_rate').eq('telegram_id', invRef).maybeSingle()
          );

          if (invErr && invErr.message?.includes('inviter_commission_rate')) {
            const fb = await (isUuid
              ? supabase.from('users').select('id, telegram_id, role, bonus_balance').eq('id', invRef).maybeSingle()
              : supabase.from('users').select('id, telegram_id, role, bonus_balance').eq('telegram_id', invRef).maybeSingle()
            );
            invRecord = fb.data ? { ...fb.data, inviter_commission_rate: 10 } : null;
          }

          if (!invRecord) return;

          if (invRecord.role === 'inviter') {
            if (invRecord.id === depRecord.id || invRecord.telegram_id === targetTelegramId) return;
            const ratePct = Math.max(0, Math.min(100, Number((invRecord as any).inviter_commission_rate ?? 10)));
            const commAmt = Number(((depAmount * ratePct) / 100).toFixed(2));
            const reqWager = Number((depAmount * 0.85).toFixed(2));
            if (commAmt <= 0) return;

            const { error: insErr } = await supabase
              .from('inviter_commissions')
              .insert({
                inviter_id: invRecord.id,
                inviter_telegram_id: String(invRecord.telegram_id),
                invited_user_id: depRecord.id,
                invited_telegram_id: targetTelegramId,
                deposit_id: depositId,
                deposit_amount: Number(depAmount.toFixed(2)),
                commission_rate: ratePct,
                commission_amount: commAmt,
                required_wager: reqWager,
                wagered_amount: 0,
                status: 'pending',
              });

            if (insErr && insErr.code !== '23505') {
              console.error('❌ [Bot Worker] Failed to insert inviter_commissions row:', insErr.message, {
                depositId,
                inviterId: invRecord.id,
                targetTelegramId,
              });
            }

            if (!insErr && invRecord.telegram_id) {
              const invitedLabel = depRecord.first_name || depRecord.username || `ID ${targetTelegramId}`;
              await ctx.api.sendMessage(
                invRecord.telegram_id,
                `📥 *New Referral Deposit Tracked!*\n\n👤 Player: *${String(invitedLabel).replace(/[*_`[\]]/g, '')}*\n💵 Deposit: *${depAmount.toLocaleString('en-US')} ETB*\n🎁 Commission (${ratePct}%): *${commAmt.toLocaleString('en-US')} ETB* _(Pending Playthrough)_\n\n🎮 Unlocks into your *Main Balance* automatically once they buy *${reqWager.toLocaleString('en-US')} ETB* (85%) in cartelas.`,
                { parse_mode: 'Markdown' }
              ).catch(() => {});
            }
          } else if (inviterId && inviterBonus > 0) {
            await supabase
              .from('users')
              .update({
                bonus_balance: Number((Number(invRecord.bonus_balance || 0) + inviterBonus).toFixed(2)),
              })
              .eq('id', invRecord.id);

            if (invRecord.telegram_id) {
              await ctx.api.sendMessage(
                invRecord.telegram_id,
                `🎉 *Referral Bonus Received!*\n\nYour invited friend made their first deposit! You have received *${Number(inviterBonus).toLocaleString('en-US')} ETB* in your bonus balance. Keep inviting friends for more rewards! 🎁`,
                { parse_mode: 'Markdown' }
              ).catch(() => {});
            }
          }
        } catch (invErr) {
          console.error('Failed to handle inviter reward in bot:', invErr);
        }
      })(),
      (async () => {
        try {
          let msgText = `✅ *Deposit Approved!*\n\n` +
            `💰 Amount: *${depAmount.toLocaleString('en-US')} ETB* has been added to your balance.`;
          if (depositorBonus > 0) {
            msgText += `\n\n🎁 *${bonusReason} Bonus!* You received an extra *${Number(depositorBonus).toLocaleString('en-US')} ETB* in your bonus balance!`;
          }
          if (weekendBonus > 0) {
            msgText += `\n\n🎉 *Weekend Bonus!* You also received *${Number(weekendBonus).toLocaleString('en-US')} ETB* weekend bonus in your bonus balance!`;
          }
          msgText += `\n\n🎮 Open the Mini App to start playing!`;

          await ctx.api.sendMessage(targetTelegramId, msgText, { parse_mode: 'Markdown' });
        } catch (err) {
          console.error('Failed to notify depositor on Telegram:', err);
        }
      })(),
      removeBotNotificationButtons('deposit', depositId, htmlBadge, ctx.from?.id),
    ]);
  } catch (err: any) {
    console.error('Unexpected error in handleDepositAction:', err);
    await safeAnswerCallback(ctx, {
      text: '❌ Error processing deposit: ' + (err?.message || 'Unexpected error'),
      show_alert: true,
    });
  } finally {
    processingLocks.delete(lockKey);
  }
}

/**
 * Handle worker/admin withdrawal approval or rejection directly from Telegram
 */
export async function handleWithdrawalAction(ctx: Context, action: 'approve' | 'reject', withdrawalId: string) {
  const lockKey = `withdraw:${withdrawalId}`;
  if (processingLocks.has(lockKey)) {
    await safeAnswerCallback(ctx, {
      text: '⏳ Already processing this withdrawal, please wait...',
    });
    return;
  }

  processingLocks.add(lockKey);
  try {
    const callerId = String(ctx.from?.id || '');

    // 1. Check if caller is authorized
    const auth = await authorizeWorker(callerId, 'withdrawals');
    if (!auth.authorized || !auth.worker) {
      await safeAnswerCallback(ctx, {
        text: auth.reason || '⚠️ Unauthorized.',
        show_alert: true,
      });
      return;
    }
    const worker = auth.worker;

    // 2. Fetch withdrawal record
    const { data: withdrawal, error: withErr } = await supabase
      .from('withdrawals')
      .select('*')
      .eq('id', withdrawalId)
      .maybeSingle();

    if (withErr || !withdrawal) {
      await safeAnswerCallback(ctx, { text: '❌ Withdrawal not found.', show_alert: true });
      return;
    }

    // 3. Prevent duplicate action
    if (withdrawal.status === 'approved') {
      await safeAnswerCallback(ctx, { text: '⚠️ This withdrawal is already approved.', show_alert: true });
      await clearInlineButtons(ctx);
      return;
    }

    if (withdrawal.status === 'rejected') {
      await safeAnswerCallback(ctx, { text: '⚠️ This withdrawal was already rejected.', show_alert: true });
      await clearInlineButtons(ctx);
      return;
    }

    const workerName = worker.username ? `@${worker.username}` : (worker.first_name || 'Worker');
    const nowEAT = new Date().toLocaleTimeString('en-US', {
      timeZone: 'Africa/Addis_Ababa',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    const targetTelegramId = String(withdrawal.telegram_id).trim();

    // ── REJECT ACTION ────────────────────────────────────────────────────────
    if (action === 'reject') {
      // 1. Atomic conditional claim FIRST so user is never refunded twice
      const { data: claimedReject, error: claimErr } = await supabase
        .from('withdrawals')
        .update({ status: 'rejected', updated_at: new Date().toISOString() })
        .eq('id', withdrawalId)
        .eq('status', 'pending')
        .select('*')
        .maybeSingle();

      if (claimErr) {
        await safeAnswerCallback(ctx, { text: '❌ Error: ' + claimErr.message, show_alert: true });
        return;
      }

      if (!claimedReject) {
        await safeAnswerCallback(ctx, { text: '⚠️ This withdrawal was already processed.', show_alert: true });
        await clearInlineButtons(ctx);
        return;
      }

      // 2. Refund user main_balance & verify update
      const { data: userRec, error: userErr } = await supabase
        .from('users')
        .select('id, main_balance')
        .eq('telegram_id', targetTelegramId)
        .maybeSingle();

      if (userErr || !userRec) {
        await supabase
          .from('withdrawals')
          .update({ status: 'pending', updated_at: new Date().toISOString() })
          .eq('id', withdrawalId)
          .eq('status', 'rejected');
        await safeAnswerCallback(ctx, { text: '❌ User not found to refund balance.', show_alert: true });
        return;
      }

      const refundedBalance = Number((Number(userRec.main_balance || 0) + Number(withdrawal.amount)).toFixed(2));
      const { data: updatedUser, error: refundErr } = await supabase
        .from('users')
        .update({ main_balance: refundedBalance })
        .eq('id', userRec.id)
        .select('id, main_balance')
        .single();

      if (refundErr || !updatedUser) {
        await supabase
          .from('withdrawals')
          .update({ status: 'pending', updated_at: new Date().toISOString() })
          .eq('id', withdrawalId)
          .eq('status', 'rejected');
        await safeAnswerCallback(ctx, {
          text: '❌ Failed to refund user balance: ' + (refundErr?.message || 'Update error'),
          show_alert: true,
        });
        return;
      }

      // 3. Answer worker immediately & delete message
      await safeAnswerCallback(ctx, { text: '❌ Withdrawal rejected, refunded, and removed.' });
      try {
        await ctx.deleteMessage();
      } catch (_) {
        await clearInlineButtons(ctx);
      }

      // 4. Notify user & clean up other workers' messages
      await Promise.allSettled([
        (async () => {
          try {
            const rejMsg = `❌ *Withdrawal Rejected & Refunded*\n\n` +
              `💸 Your withdrawal request of *${Number(withdrawal.amount).toLocaleString('en-US')} ETB* has been rejected.\n\n` +
              `💰 *${Number(withdrawal.amount).toLocaleString('en-US')} ETB* has been refunded back to your wallet balance.\n\n` +
              `🔢 Account: \`${withdrawal.account_number}\`\n` +
              `Please check your account details or contact support for help.`;
            await ctx.api.sendMessage(targetTelegramId, rejMsg, { parse_mode: 'Markdown' });
          } catch (e) {
            console.error('Failed to notify user on withdrawal rejection:', e);
          }
        })(),
        deleteBotNotificationMessages('withdraw', withdrawalId, ctx.from?.id),
      ]);
      return;
    }

    // ── APPROVE ACTION ───────────────────────────────────────────────────────
    const approveWdPayload: any = {
      status: 'approved',
      verified_by_worker_id: callerId,
      verified_by_worker_name: workerName,
      updated_at: new Date().toISOString(),
    };
    let { data: claimedApprove, error: claimErr } = await supabase
      .from('withdrawals')
      .update(approveWdPayload)
      .eq('id', withdrawalId)
      .eq('status', 'pending')
      .select('*')
      .maybeSingle();

    if (claimErr && claimErr.message?.includes('verified_by_worker')) {
      delete approveWdPayload.verified_by_worker_id;
      delete approveWdPayload.verified_by_worker_name;
      const retry = await supabase
        .from('withdrawals')
        .update(approveWdPayload)
        .eq('id', withdrawalId)
        .eq('status', 'pending')
        .select('*')
        .maybeSingle();
      claimedApprove = retry.data;
      claimErr = retry.error;
    }

    if (claimErr) {
      await safeAnswerCallback(ctx, {
        text: '❌ Database error approving withdrawal: ' + claimErr.message,
        show_alert: true,
      });
      return;
    }

    if (!claimedApprove) {
      const { data: latestWd } = await supabase
        .from('withdrawals')
        .select('status')
        .eq('id', withdrawalId)
        .maybeSingle();
      await safeAnswerCallback(ctx, {
        text: `⚠️ This withdrawal was already ${latestWd?.status || 'processed'}.`,
        show_alert: true,
      });
      await clearInlineButtons(ctx);
      return;
    }

    // Immediately confirm & update worker message so buttons disappear on 1st click
    await safeAnswerCallback(ctx, { text: '✅ Withdrawal approved!' });

    const htmlBadge = `\n\n✅ <b>APPROVED &amp; SENT</b> by ${escapeHtml(workerName)} at ${escapeHtml(nowEAT)} (EAT)`;
    const plainBadge = `\n\n✅ APPROVED & SENT by ${workerName} at ${nowEAT} (EAT)`;
    await updateWorkerMessage(ctx, htmlBadge, plainBadge);

    // Notify user & update other workers' messages
    await Promise.allSettled([
      (async () => {
        try {
          const netAmount = Number(withdrawal.net_amount ?? withdrawal.amount);
          const feeAmount = Number(withdrawal.fee_amount ?? 0);
          const feePercent = Number(withdrawal.fee_percent ?? 0);

          const successMsg = `✅ *Withdrawal Approved!*\n\n` +
            `💸 *${netAmount.toLocaleString('en-US')} ETB* has been sent to your account.\n\n` +
            `🔢 Account: \`${withdrawal.account_number}\` (${String(withdrawal.account_name || 'Account Holder').replace(/[_*[\]`]/g, '')})\n` +
            (feeAmount > 0 ? `🏷️ Fee (${feePercent}%): *${feeAmount.toLocaleString('en-US')} ETB*\n` : '') +
            `\n🎉 Thank you for playing on Hdase Bingo!`;

          await ctx.api.sendMessage(targetTelegramId, successMsg, { parse_mode: 'Markdown' });
        } catch (e) {
          console.error('Failed to notify user on withdrawal approval:', e);
        }
      })(),
      removeBotNotificationButtons('withdraw', withdrawalId, htmlBadge, ctx.from?.id),
    ]);
  } catch (err: any) {
    console.error('Unexpected error in handleWithdrawalAction:', err);
    await safeAnswerCallback(ctx, {
      text: '❌ Error processing withdrawal: ' + (err?.message || 'Unexpected error'),
      show_alert: true,
    });
  } finally {
    processingLocks.delete(lockKey);
  }
}

/**
 * Helper to update message text/caption using safe HTML formatting (with plain-text and button-clear fallbacks)
 */
async function updateWorkerMessage(ctx: Context, htmlBadge: string, plainBadge: string) {
  const isPhoto = Boolean(ctx.callbackQuery?.message?.photo);
  const origContent = (isPhoto ? ctx.callbackQuery?.message?.caption : ctx.callbackQuery?.message?.text) || '';
  const cleanContent = origContent.replace(/\n*👇[\s\S]*$/m, '').trimEnd();

  if (isPhoto) {
    // Photo captions in Telegram are limited to 1024 characters
    const maxBaseLen = 820;
    const baseText = cleanContent.length > maxBaseLen ? `${cleanContent.slice(0, maxBaseLen)}...` : cleanContent;
    const htmlCaption = baseText ? `${escapeHtml(baseText)}${htmlBadge}` : htmlBadge.trim();

    try {
      await ctx.editMessageCaption({
        caption: htmlCaption,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [] },
      });
      return;
    } catch (htmlErr: any) {
      if (String(htmlErr?.message || '').includes('message is not modified')) return;
      console.warn('HTML editMessageCaption failed, retrying plain:', htmlErr?.message || htmlErr);
    }

    try {
      const plainCaption = baseText ? `${baseText}${plainBadge}` : plainBadge.trim();
      await ctx.editMessageCaption({
        caption: plainCaption,
        reply_markup: { inline_keyboard: [] },
      });
      return;
    } catch (plainErr: any) {
      console.error('Plain editMessageCaption failed:', plainErr?.message || plainErr);
    }
  } else {
    const maxBaseLen = 3600;
    const baseText = cleanContent.length > maxBaseLen ? `${cleanContent.slice(0, maxBaseLen)}...` : cleanContent;
    const htmlText = baseText ? `${escapeHtml(baseText)}${htmlBadge}` : htmlBadge.trim();

    try {
      await ctx.editMessageText(htmlText, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [] },
      });
      return;
    } catch (htmlErr: any) {
      if (String(htmlErr?.message || '').includes('message is not modified')) return;
      console.warn('HTML editMessageText failed, retrying plain:', htmlErr?.message || htmlErr);
    }

    try {
      const plainText = baseText ? `${baseText}${plainBadge}` : plainBadge.trim();
      await ctx.editMessageText(plainText, {
        reply_markup: { inline_keyboard: [] },
      });
      return;
    } catch (plainErr: any) {
      console.error('Plain editMessageText failed:', plainErr?.message || plainErr);
    }
  }

  // Last-resort guarantee: always clear inline buttons
  await clearInlineButtons(ctx);
}

/**
 * Show eligible Deposit-Verification workers inline in Telegram Bot so worker can transfer a pending deposit
 */
export async function handleDepositTransferMenu(ctx: Context, depositId: string) {
  const callerId = String(ctx.from?.id || '');
  const auth = await authorizeWorker(callerId, 'deposits');
  if (!auth.authorized || !auth.worker) {
    await safeAnswerCallback(ctx, { text: auth.reason || '⚠️ Unauthorized.', show_alert: true });
    return;
  }

  const [{ data: deposit }, depFbMap, depositWorkers] = await Promise.all([
    supabase.from('deposits').select('id, status, assigned_worker_id').eq('id', depositId).maybeSingle(),
    getBotDepositWorkersFallbackMap(),
    getEligibleDepositWorkersDetailsFromBot(),
  ]);

  if (!deposit) {
    await safeAnswerCallback(ctx, { text: '❌ Deposit not found.', show_alert: true });
    return;
  }
  if (deposit.status !== 'pending') {
    await safeAnswerCallback(ctx, { text: `⚠️ Deposit is already ${deposit.status}.`, show_alert: true });
    await clearInlineButtons(ctx);
    return;
  }

  const currentAssigned = (deposit as any).assigned_worker_id || depFbMap[depositId]?.assigned_worker_id || callerId;
  const candidates = depositWorkers.filter((w) => String(w.telegram_id) !== String(currentAssigned));

  if (candidates.length === 0) {
    await safeAnswerCallback(ctx, { text: 'No other active deposit workers available.', show_alert: true });
    return;
  }

  await safeAnswerCallback(ctx, { text: 'Select target deposit worker below' });
  const rows: Array<Array<{ text: string; callback_data: string }>> = candidates.map((w) => [
    {
      text: `👤 Forward to ${w.display_name}`,
      callback_data: `dep_xt_${depositId}_${w.telegram_id}`,
    },
  ]);
  rows.push([{ text: '🔙 Back', callback_data: `dep_xb_${depositId}` }]);

  try {
    await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: rows } });
  } catch (err) {
    console.warn('handleDepositTransferMenu editMessageReplyMarkup warning:', err);
  }
}

/**
 * Restore normal Approve / Reject + Transfer buttons in Telegram Bot
 */
export async function handleDepositTransferBack(ctx: Context, depositId: string) {
  await safeAnswerCallback(ctx);
  const depositWorkers = await getEligibleDepositWorkersDetailsFromBot();
  const rows: Array<Array<{ text: string; callback_data: string }>> = [
    [
      { text: '✅ Approve Deposit', callback_data: `dep_app_${depositId}` },
      { text: '❌ Reject Deposit', callback_data: `dep_rej_${depositId}` },
    ],
  ];
  if (depositWorkers.length > 1) {
    rows.push([{ text: '🔁 Transfer to Other Worker', callback_data: `dep_xm_${depositId}` }]);
  }
  try {
    await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: rows } });
  } catch {}
}

/**
 * Execute deposit transfer to selected Deposit Worker from Telegram Bot:
 * Updates assigned worker in DB, removes sender message, and sends full forwarded alert to target worker!
 */
export async function handleDepositTransferConfirm(
  ctx: Context,
  depositId: string,
  targetWorkerId: string
) {
  const lockKey = `deposit:${depositId}`;
  if (processingLocks.has(lockKey)) {
    await safeAnswerCallback(ctx, { text: '⏳ Already processing, please wait...' });
    return;
  }

  processingLocks.add(lockKey);
  try {
    const callerId = String(ctx.from?.id || '');
    const auth = await authorizeWorker(callerId, 'deposits');
    if (!auth.authorized || !auth.worker) {
      await safeAnswerCallback(ctx, { text: auth.reason || '⚠️ Unauthorized.', show_alert: true });
      return;
    }

    const [{ data: deposit }, depWorkers, depFbMap] = await Promise.all([
      supabase
        .from('deposits')
        .select('*, deposit_methods(type, name, account_number), users!deposits_telegram_id_fkey(first_name, username)')
        .eq('id', depositId)
        .maybeSingle(),
      getEligibleDepositWorkersDetailsFromBot(),
      getBotDepositWorkersFallbackMap(),
    ]);

    if (!deposit) {
      await safeAnswerCallback(ctx, { text: '❌ Deposit not found.', show_alert: true });
      return;
    }
    if (deposit.status !== 'pending') {
      await safeAnswerCallback(ctx, { text: `⚠️ Deposit was already ${deposit.status}.`, show_alert: true });
      await clearInlineButtons(ctx);
      return;
    }

    const curAssigned = (deposit as any).assigned_worker_id || depFbMap[depositId]?.assigned_worker_id || null;
    if (auth.worker.role === 'worker' && curAssigned && String(curAssigned) !== callerId) {
      await safeAnswerCallback(ctx, { text: '⚠️ Assigned to another worker.', show_alert: true });
      return;
    }

    const target = depWorkers.find((w) => String(w.telegram_id) === String(targetWorkerId));
    if (!target) {
      await safeAnswerCallback(ctx, { text: '❌ Target deposit worker not found or lacks permission.', show_alert: true });
      return;
    }

    const { error: updErr } = await supabase
      .from('deposits')
      .update({
        assigned_worker_id: target.telegram_id,
        assigned_worker_name: target.display_name,
        updated_at: new Date().toISOString(),
      })
      .eq('id', depositId)
      .eq('status', 'pending');

    if (updErr && (updErr.message?.includes('assigned_worker') || updErr.code === '42703')) {
      await saveBotDepositWorkerFallback(depositId, {
        assigned_worker_id: target.telegram_id,
        assigned_worker_name: target.display_name,
      });
    } else if (updErr) {
      await safeAnswerCallback(ctx, { text: '❌ Error: ' + updErr.message, show_alert: true });
      return;
    }

    await safeAnswerCallback(ctx, { text: `✅ Transferred to ${target.display_name}!` });

    // Remove sender's message cleanly and purge old tracked alerts
    try {
      await ctx.deleteMessage();
    } catch {
      await clearInlineButtons(ctx);
    }
    await deleteBotNotificationMessages('deposit', depositId, ctx.from?.id).catch(() => {});

    const callerName = auth.worker.first_name?.trim()
      ? `${auth.worker.first_name.trim()}${auth.worker.username ? ` (@${auth.worker.username.replace(/^@/, '')})` : ''}`
      : (auth.worker.username ? `@${auth.worker.username.replace(/^@/, '')}` : callerId);

    const typeLabels: Record<string, string> = {
      cbe: '🏦 Commercial Bank of Ethiopia',
      boa: '🏛️ Bank of Abyssinia',
      telebirr: '📱 Telebirr',
      mpesa: '💚 M-Pesa',
    };
    const dm = (deposit as any).deposit_methods;
    const depUser = (deposit as any).users;
    const methodName = dm ? (typeLabels[dm.type] || dm.name || 'Bank') : 'Unknown';
    const rawScreen = String(deposit.screenshot_url || '').trim();
    const txRef = String((deposit as any).transaction_ref || (rawScreen.startsWith('ft:') ? rawScreen.slice(3) : '')).trim();
    const screenshotUrl = rawScreen.startsWith('http') ? rawScreen : undefined;

    await notifyWorkersDepositFromBot({
      depositId: deposit.id,
      telegramId: String(deposit.telegram_id),
      username: depUser?.username,
      firstName: depUser?.first_name,
      amount: Number(deposit.amount || 0),
      methodName,
      accountName: dm?.name,
      accountNumber: dm?.account_number,
      assignedWorkerId: target.telegram_id,
      forwardedByName: callerName,
      screenshotUrl,
      txRef,
    });
  } catch (err: any) {
    console.error('handleDepositTransferConfirm error:', err);
    await safeAnswerCallback(ctx, { text: '❌ Failed to transfer deposit.', show_alert: true });
  } finally {
    processingLocks.delete(lockKey);
  }
}
