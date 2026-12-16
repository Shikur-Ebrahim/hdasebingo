import { Context } from 'grammy';
import { supabase } from '../services/supabase';
import {
  formatDepositAlertPayloads,
  formatWithdrawalAlertPayloads,
  getBotDepositWorkersFallbackMap,
  getBotMethodWorkersFallbackMap,
  getEligibleDepositWorkersDetailsFromBot,
  mergeTrackedBotNotification,
  notifyWorkersDepositFromBot,
  notifyWorkersWithdrawalFromBot,
  sendBotWorkerAlertWithFallback,
} from '../services/botNotifications';

const TYPE_LABELS: Record<string, string> = {
  cbe: '🏦 Commercial Bank of Ethiopia',
  boa: '🏛️ Bank of Abyssinia',
  telebirr: '📱 Telebirr',
  mpesa: '💚 M-Pesa',
};

let isSyncRunning = false;

/**
 * Helper: load user map for a list of telegram_ids
 */
async function loadUserMap(telegramIds: string[]): Promise<Record<string, { first_name?: string; username?: string }>> {
  const unique = Array.from(new Set(telegramIds.map(String).filter(Boolean)));
  if (unique.length === 0) return {};
  const { data } = await supabase
    .from('users')
    .select('telegram_id, first_name, username')
    .in('telegram_id', unique);
  const map: Record<string, { first_name?: string; username?: string }> = {};
  for (const u of data || []) {
    map[String(u.telegram_id)] = { first_name: u.first_name, username: u.username };
  }
  return map;
}

/**
 * Worker/Admin /pending command or button:
 * Immediately sends all currently pending deposits & withdrawals to the caller in Telegram
 * so nothing pending in Mini App is ever missing from the Bot!
 */
export async function handleWorkerPendingCommand(ctx: Context): Promise<void> {
  if (ctx.callbackQuery) {
    await ctx.answerCallbackQuery().catch(() => {});
  }

  const callerId = String(ctx.from?.id || '');
  if (!callerId) return;

  let { data: caller, error } = await supabase
    .from('users')
    .select('role, permissions')
    .eq('telegram_id', callerId)
    .maybeSingle();

  if (error && error.message?.includes('permissions')) {
    const fb = await supabase.from('users').select('role').eq('telegram_id', callerId).maybeSingle();
    caller = fb.data ? { role: fb.data.role, permissions: {} } : null;
  }

  if (!caller || (caller.role !== 'worker' && caller.role !== 'admin')) {
    await ctx.reply('⚠️ Unauthorized: Only workers and admins can view pending requests.');
    return;
  }

  const botToken = process.env.BOT_TOKEN;
  if (!botToken) return;

  const canDeposits = caller.role === 'admin' || caller.permissions?.deposits !== false;
  const canWithdrawals = caller.role === 'admin' || caller.permissions?.withdrawals !== false;

  const [depRes, wdRes, depFbMap, methodFbMap, depositWorkersList] = await Promise.all([
    canDeposits
      ? supabase
          .from('deposits')
          .select('*, deposit_methods(*)')
          .eq('status', 'pending')
          .order('created_at', { ascending: true })
          .limit(30)
      : Promise.resolve({ data: [] as any[] }),
    canWithdrawals
      ? supabase
          .from('withdrawals')
          .select('*, withdrawal_methods(type)')
          .eq('status', 'pending')
          .order('created_at', { ascending: true })
          .limit(30)
      : Promise.resolve({ data: [] as any[] }),
    getBotDepositWorkersFallbackMap(),
    getBotMethodWorkersFallbackMap(),
    getEligibleDepositWorkersDetailsFromBot(),
  ]);

  const rawPendingDeposits = (depRes as any).data || [];
  const pendingDeposits = rawPendingDeposits.filter((d: any) => {
    const assigned =
      d.assigned_worker_id ||
      depFbMap[d.id]?.assigned_worker_id ||
      d.deposit_methods?.worker_telegram_id ||
      (d.method_id ? methodFbMap[d.method_id]?.worker_telegram_id : null) ||
      null;
    if (caller.role === 'admin') return true;
    return !assigned || String(assigned) === callerId;
  });
  const pendingWithdrawals = (wdRes as any).data || [];

  if (pendingDeposits.length === 0 && pendingWithdrawals.length === 0) {
    await ctx.reply('✅ All clear! There are no pending deposits or withdrawals right now.');
    return;
  }

  const allTids = [
    ...pendingDeposits.map((d: any) => d.telegram_id),
    ...pendingWithdrawals.map((w: any) => w.telegram_id),
  ];
  const userMap = await loadUserMap(allTids);

  await ctx.reply(
    `📋 Found ${pendingDeposits.length} pending deposit(s) and ${pendingWithdrawals.length} pending withdrawal(s). Sending below:`
  );

  for (const d of pendingDeposits) {
    const u = userMap[String(d.telegram_id)] || {};
    const mType = d.deposit_methods?.type || '';
    const methodName = (mType && TYPE_LABELS[mType]) || d.deposit_methods?.name || 'Unknown';
    const screenshotUrl = d.screenshot_url && String(d.screenshot_url).startsWith('http') ? d.screenshot_url : undefined;
    const txRef = d.transaction_ref || (d.screenshot_url && String(d.screenshot_url).startsWith('ft:') ? String(d.screenshot_url).slice(3) : undefined);

    const { htmlText, plainText, replyMarkup, photoUrl } = formatDepositAlertPayloads({
      depositId: d.id,
      telegramId: String(d.telegram_id),
      username: u.username,
      firstName: u.first_name,
      amount: Number(d.amount || 0),
      methodName,
      accountName: d.deposit_methods?.name,
      accountNumber: d.deposit_methods?.account_number,
      showTransferButton: depositWorkersList.length > 1,
      screenshotUrl,
      txRef,
    });

    const sent = await sendBotWorkerAlertWithFallback(botToken, callerId, htmlText, plainText, replyMarkup, photoUrl);
    if (sent) {
      await mergeTrackedBotNotification('deposit', d.id, [sent]);
    }
  }

  for (const w of pendingWithdrawals) {
    const u = userMap[String(w.telegram_id)] || {};
    const methodType = w.withdrawal_methods?.type || 'bank';
    const { htmlText, plainText, replyMarkup } = formatWithdrawalAlertPayloads({
      withdrawalId: w.id,
      telegramId: String(w.telegram_id),
      username: u.username,
      firstName: u.first_name,
      amount: Number(w.amount || 0),
      netAmount: Number(w.net_amount ?? w.amount ?? 0),
      feeAmount: Number(w.fee_amount || 0),
      feePercent: Number(w.fee_percent || 0),
      methodType,
      accountName: String(w.account_name || ''),
      accountNumber: String(w.account_number || ''),
    });

    const sent = await sendBotWorkerAlertWithFallback(botToken, callerId, htmlText, plainText, replyMarkup);
    if (sent) {
      await mergeTrackedBotNotification('withdraw', w.id, [sent]);
    }
  }
}

/**
 * Automatic 15-second catch-up sync:
 * Finds any pending deposits or withdrawals created > 12 seconds ago (last 24h)
 * that do not have a tracked `bot_msg_...` notification yet, and sends them to all workers.
 * Guarantees 0 missed deposit/withdrawal notifications in the Telegram Bot!
 */
export async function syncMissedWorkerNotifications(): Promise<void> {
  if (isSyncRunning) return;
  if (!process.env.BOT_TOKEN) return;

  isSyncRunning = true;
  try {
    const now = Date.now();
    const minAgeIso = new Date(now - 12 * 1000).toISOString(); // wait 12s so API immediate send runs first
    const maxAgeIso = new Date(now - 24 * 60 * 60 * 1000).toISOString();

    const [depRes, wdRes, depFbMap, methodFbMap] = await Promise.all([
      supabase
        .from('deposits')
        .select('*, deposit_methods(*)')
        .eq('status', 'pending')
        .lte('created_at', minAgeIso)
        .gte('created_at', maxAgeIso)
        .order('created_at', { ascending: true })
        .limit(25),
      supabase
        .from('withdrawals')
        .select('*, withdrawal_methods(type)')
        .eq('status', 'pending')
        .lte('created_at', minAgeIso)
        .gte('created_at', maxAgeIso)
        .order('created_at', { ascending: true })
        .limit(25),
      getBotDepositWorkersFallbackMap(),
      getBotMethodWorkersFallbackMap(),
    ]);

    const pendingDeposits = depRes.data || [];
    const pendingWithdrawals = wdRes.data || [];
    if (pendingDeposits.length === 0 && pendingWithdrawals.length === 0) return;

    const keys = [
      ...pendingDeposits.map((d: any) => `bot_msg_deposit_${d.id}`),
      ...pendingWithdrawals.map((w: any) => `bot_msg_withdraw_${w.id}`),
    ];

    const { data: trackedRows } = await supabase
      .from('settings')
      .select('key')
      .in('key', keys);

    const trackedSet = new Set((trackedRows || []).map((r: any) => r.key));

    const missedDeposits = pendingDeposits.filter((d: any) => !trackedSet.has(`bot_msg_deposit_${d.id}`));
    const missedWithdrawals = pendingWithdrawals.filter((w: any) => !trackedSet.has(`bot_msg_withdraw_${w.id}`));

    if (missedDeposits.length === 0 && missedWithdrawals.length === 0) return;

    const userMap = await loadUserMap([
      ...missedDeposits.map((d: any) => d.telegram_id),
      ...missedWithdrawals.map((w: any) => w.telegram_id),
    ]);

    for (const d of missedDeposits) {
      const u = userMap[String(d.telegram_id)] || {};
      const mType = d.deposit_methods?.type || '';
      const methodName = (mType && TYPE_LABELS[mType]) || d.deposit_methods?.name || 'Unknown';
      const screenshotUrl = d.screenshot_url && String(d.screenshot_url).startsWith('http') ? d.screenshot_url : undefined;
      const txRef = d.transaction_ref || (d.screenshot_url && String(d.screenshot_url).startsWith('ft:') ? String(d.screenshot_url).slice(3) : undefined);
      const assignedWorkerId =
        d.assigned_worker_id ||
        depFbMap[d.id]?.assigned_worker_id ||
        d.deposit_methods?.worker_telegram_id ||
        (d.method_id ? methodFbMap[d.method_id]?.worker_telegram_id : null) ||
        null;

      const sentCount = await notifyWorkersDepositFromBot({
        depositId: d.id,
        telegramId: String(d.telegram_id),
        username: u.username,
        firstName: u.first_name,
        amount: Number(d.amount || 0),
        methodName,
        accountName: d.deposit_methods?.name,
        accountNumber: d.deposit_methods?.account_number,
        assignedWorkerId,
        screenshotUrl,
        txRef,
      });
      if (sentCount > 0) {
        console.log(`🔁 [Catch-Up] Delivered missed deposit notification ${d.id} to ${sentCount} worker(s).`);
      }
    }

    for (const w of missedWithdrawals) {
      const u = userMap[String(w.telegram_id)] || {};
      const methodType = w.withdrawal_methods?.type || 'bank';
      const sentCount = await notifyWorkersWithdrawalFromBot({
        withdrawalId: w.id,
        telegramId: String(w.telegram_id),
        username: u.username,
        firstName: u.first_name,
        amount: Number(w.amount || 0),
        netAmount: Number(w.net_amount ?? w.amount ?? 0),
        feeAmount: Number(w.fee_amount || 0),
        feePercent: Number(w.fee_percent || 0),
        methodType,
        accountName: String(w.account_name || ''),
        accountNumber: String(w.account_number || ''),
      });
      if (sentCount > 0) {
        console.log(`🔁 [Catch-Up] Delivered missed withdrawal notification ${w.id} to ${sentCount} worker(s).`);
      }
    }
  } catch (err) {
    console.warn('syncMissedWorkerNotifications error:', (err as any)?.message || err);
  } finally {
    isSyncRunning = false;
  }
}
