import { supabase } from './supabase';
import { sendPushToTelegramIds } from './pushNotificationService';
import { getWorkerShiftSchedulesMap, isTimeInWorkerSchedule } from './workerRouting';

export interface StoredBotMessage {
  chat_id: string | number;
  message_id: number;
}

/**
 * Record bot notification message IDs sent to workers
 */
export async function trackBotNotification(
  type: 'deposit' | 'withdraw',
  id: string,
  messages: StoredBotMessage[]
): Promise<void> {
  if (!messages || messages.length === 0) return;
  try {
    const key = `bot_msg_${type}_${id}`;
    await supabase.from('settings').upsert({
      key,
      value: JSON.stringify(messages),
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error(`Failed to track bot notification for ${type} ${id}:`, err);
  }
}

async function updateSingleWorkerNotification(
  botToken: string,
  msg: StoredBotMessage,
  badge: string
): Promise<void> {
  if (!msg.chat_id || !msg.message_id) return;

  // 1. Always remove inline buttons first
  try {
    await fetch(`https://api.telegram.org/bot${botToken}/editMessageReplyMarkup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: msg.chat_id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      }),
    });
  } catch (e) {
    console.warn(`Failed to remove buttons for ${msg.chat_id}:${msg.message_id}:`, e);
  }

  // 2. Try to update caption or text to show approved badge (HTML-safe, with plain fallback)
  const cleanBadge = badge.trim();
  const plainBadge = cleanBadge.replace(/<\/?b>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

  try {
    const captionRes = await fetch(`https://api.telegram.org/bot${botToken}/editMessageCaption`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: msg.chat_id,
        message_id: msg.message_id,
        caption: cleanBadge,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [] },
      }),
    });
    if (captionRes.ok) return;

    const textRes = await fetch(`https://api.telegram.org/bot${botToken}/editMessageText`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: msg.chat_id,
        message_id: msg.message_id,
        text: cleanBadge,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [] },
      }),
    });
    if (textRes.ok) return;

    const plainCapRes = await fetch(`https://api.telegram.org/bot${botToken}/editMessageCaption`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: msg.chat_id,
        message_id: msg.message_id,
        caption: plainBadge,
        reply_markup: { inline_keyboard: [] },
      }),
    });
    if (!plainCapRes.ok) {
      await fetch(`https://api.telegram.org/bot${botToken}/editMessageText`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: msg.chat_id,
          message_id: msg.message_id,
          text: plainBadge,
          reply_markup: { inline_keyboard: [] },
        }),
      });
    }
  } catch (_) {}
}

/**
 * When approved in Mini App or Bot:
 * Remove Approve & Reject inline buttons from Telegram bot messages sent to workers,
 * and mark message with an approved status badge.
 */
export async function removeBotNotificationButtons(
  type: 'deposit' | 'withdraw',
  id: string,
  badgeText?: string,
  excludeChatId?: string | number
): Promise<void> {
  const botToken = process.env.BOT_TOKEN;
  if (!botToken) return;

  const key = `bot_msg_${type}_${id}`;
  try {
    const { data } = await supabase
      .from('settings')
      .select('value')
      .eq('key', key)
      .maybeSingle();

    if (!data?.value) return;

    let messages: StoredBotMessage[] = [];
    try {
      messages = JSON.parse(data.value);
    } catch (_) {
      return;
    }

    const badge = badgeText || (type === 'deposit' ? '✅ <b>APPROVED in Mini App</b>' : '✅ <b>APPROVED &amp; SENT in Mini App</b>');

    const targets = messages.filter(
      (msg) => msg.chat_id && msg.message_id && !(excludeChatId && String(msg.chat_id) === String(excludeChatId))
    );

    await Promise.allSettled(targets.map((msg) => updateSingleWorkerNotification(botToken, msg, badge)));

    // Clean up settings entry after resolving
    await supabase.from('settings').delete().eq('key', key);
  } catch (err) {
    console.error(`Failed to remove bot buttons for ${type} ${id}:`, err);
  }
}

/**
 * When rejected in Mini App or Bot:
 * Completely delete the notification message(s) from the Telegram bot for all workers.
 */
export async function deleteBotNotificationMessages(
  type: 'deposit' | 'withdraw',
  id: string,
  excludeChatId?: string | number
): Promise<void> {
  const botToken = process.env.BOT_TOKEN;
  if (!botToken) return;

  const key = `bot_msg_${type}_${id}`;
  try {
    const { data } = await supabase
      .from('settings')
      .select('value')
      .eq('key', key)
      .maybeSingle();

    if (!data?.value) return;

    let messages: StoredBotMessage[] = [];
    try {
      messages = JSON.parse(data.value);
    } catch (_) {
      return;
    }

    const targets = messages.filter(
      (msg) => msg.chat_id && msg.message_id && !(excludeChatId && String(msg.chat_id) === String(excludeChatId))
    );

    await Promise.allSettled(
      targets.map((msg) =>
        fetch(`https://api.telegram.org/bot${botToken}/deleteMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: msg.chat_id,
            message_id: msg.message_id,
          }),
        }).catch((e) => {
          console.warn(`Failed to delete bot message ${msg.chat_id}:${msg.message_id}:`, e);
        })
      )
    );

    // Clean up settings entry
    await supabase.from('settings').delete().eq('key', key);
  } catch (err) {
    console.error(`Failed to delete bot messages for ${type} ${id}:`, err);
  }
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function getEligibleWorkers(permKey: 'deposits' | 'withdrawals'): Promise<string[]> {
  let workers: any[] | null = null;
  const { data, error } = await supabase
    .from('users')
    .select('telegram_id, permissions, status')
    .eq('role', 'worker');

  if (error) {
    // Fallback if permissions or status column is missing in some DBs
    const fb = await supabase
      .from('users')
      .select('telegram_id')
      .eq('role', 'worker');
    workers = fb.data || [];
  } else {
    workers = data || [];
  }

  return workers
    .filter((w: any) => {
      if (!w.telegram_id) return false;
      if (w.status && String(w.status).toLowerCase() === 'inactive') return false;
      if (w.permissions && w.permissions[permKey] === false) return false;
      return true;
    })
    .map((w: any) => String(w.telegram_id).trim());
}

async function sendWorkerAlertWithFallback(
  botToken: string,
  chatId: string,
  htmlText: string,
  plainText: string,
  replyMarkup: any,
  photoUrl?: string
): Promise<StoredBotMessage | null> {
  // 1. If photoUrl provided, try sendPhoto with safe HTML caption (max 1024 chars)
  if (photoUrl && photoUrl.startsWith('http')) {
    const safeCaption = htmlText.length > 980 ? `${htmlText.slice(0, 977)}...` : htmlText;
    try {
      const photoRes = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          photo: photoUrl,
          caption: safeCaption,
          parse_mode: 'HTML',
          reply_markup: replyMarkup,
        }),
      });
      const pData: any = await photoRes.json().catch(() => ({}));
      if (photoRes.ok && pData?.ok && pData?.result?.message_id) {
        return { chat_id: chatId, message_id: pData.result.message_id };
      }
      console.warn(`Worker sendPhoto failed (${chatId}):`, pData?.description || photoRes.status);
    } catch (err: any) {
      console.warn(`Worker sendPhoto exception (${chatId}):`, err?.message || err);
    }
  }

  // 2. Try sendMessage with HTML (include link if photoUrl failed)
  const htmlFallback = photoUrl && photoUrl.startsWith('http')
    ? `${htmlText}\n\n📸 <a href="${escapeHtml(photoUrl)}">View Receipt Screenshot</a>`
    : htmlText;

  try {
    const msgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: htmlFallback.slice(0, 4000),
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      }),
    });
    const mData: any = await msgRes.json().catch(() => ({}));
    if (msgRes.ok && mData?.ok && mData?.result?.message_id) {
      return { chat_id: chatId, message_id: mData.result.message_id };
    }
    console.warn(`Worker HTML sendMessage failed (${chatId}):`, mData?.description || msgRes.status);
  } catch (err: any) {
    console.warn(`Worker HTML sendMessage exception (${chatId}):`, err?.message || err);
  }

  // 3. Guaranteed plain-text fallback (never fails entity parsing)
  const plainFallback = photoUrl && photoUrl.startsWith('http')
    ? `${plainText}\n\n📸 Screenshot: ${photoUrl}`
    : plainText;

  try {
    const plainRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: plainFallback.slice(0, 4000),
        reply_markup: replyMarkup,
      }),
    });
    const pData: any = await plainRes.json().catch(() => ({}));
    if (plainRes.ok && pData?.ok && pData?.result?.message_id) {
      return { chat_id: chatId, message_id: pData.result.message_id };
    }
    console.error(`Worker plain sendMessage failed (${chatId}):`, pData?.description || plainRes.status);
  } catch (err: any) {
    console.error(`Worker plain sendMessage exception (${chatId}):`, err?.message || err);
  }

  return null;
}

async function resolveAssignedDepositWorker(assignedWorkerId?: string | null): Promise<string[]> {
  const cleanAssigned = String(assignedWorkerId || '').trim();
  if (cleanAssigned) {
    let { data: target, error } = await supabase
      .from('users')
      .select('telegram_id, role, status, permissions')
      .eq('telegram_id', cleanAssigned)
      .maybeSingle();

    if (error && error.message?.includes('permissions')) {
      const fb = await supabase
        .from('users')
        .select('telegram_id, role, status')
        .eq('telegram_id', cleanAssigned)
        .maybeSingle();
      target = fb.data ? { ...fb.data, permissions: {} } : null;
    }

    if (target?.telegram_id) {
      const isInactive = target.status && String(target.status).toLowerCase() === 'inactive';
      const canDeposit = target.role === 'admin' || !target.permissions || target.permissions.deposits !== false;
      if (!isInactive && canDeposit) {
        return [String(target.telegram_id).trim()];
      }
      console.warn(`[notifyWorkersDeposit] Assigned worker ${cleanAssigned} is inactive or missing deposits perm; falling back to active deposit workers.`);
    }
  }
  return getEligibleWorkers('deposits');
}

/**
 * Notify ONLY the assigned worker (if deposit method is assigned to a specific worker)
 * or fall back to all eligible deposit workers for legacy unassigned methods.
 */
export async function notifyWorkersDeposit(params: {
  depositId: string;
  telegramId: string;
  username?: string;
  firstName?: string;
  amount: number;
  methodName: string;
  accountName?: string;
  accountNumber?: string;
  assignedWorkerId?: string | null;
  assignedWorkerName?: string | null;
  forwardedByName?: string | null;
  screenshotUrl?: string;
  txRef?: string;
}): Promise<void> {
  const botToken = process.env.BOT_TOKEN;
  if (!botToken) return;

  try {
    const [workerIds, allDepositWorkers] = await Promise.all([
      resolveAssignedDepositWorker(params.assignedWorkerId),
      getEligibleWorkers('deposits'),
    ]);
    if (workerIds.length === 0) {
      console.warn('[notifyWorkersDeposit] No active workers found for deposit', params.depositId);
      return;
    }

    const displayUser = params.username ? `@${params.username.replace(/^@/, '')}` : (params.firstName || 'User');
    const amtFormatted = Number(params.amount).toLocaleString('en-US');
    const cleanRef = (params.txRef || '').trim();
    const shortRef = cleanRef.length > 420 ? `${cleanRef.slice(0, 420)}...` : cleanRef;

    const accountLineHtml = params.accountName
      ? `🧾 Account: <b>${escapeHtml(params.accountName)}</b>${params.accountNumber ? ` (<code>${escapeHtml(params.accountNumber)}</code>)` : ''}\n`
      : '';
    const accountLinePlain = params.accountName
      ? `🧾 Account: ${params.accountName}${params.accountNumber ? ` (${params.accountNumber})` : ''}\n`
      : '';

    const forwardHeaderHtml = params.forwardedByName
      ? `🔁 <b>Forwarded Deposit Request!</b>\n📩 Sent by: <b>${escapeHtml(params.forwardedByName)}</b>\n\n`
      : `🔔 <b>New Deposit Request!</b>\n\n`;
    const forwardHeaderPlain = params.forwardedByName
      ? `🔁 Forwarded Deposit Request!\n📩 Sent by: ${params.forwardedByName}\n\n`
      : `🔔 New Deposit Request!\n\n`;

    const htmlMessage =
      forwardHeaderHtml +
      `👤 User: ${escapeHtml(displayUser)} (ID: <code>${escapeHtml(params.telegramId)}</code>)\n` +
      `💰 Amount: <b>${amtFormatted} ETB</b>\n` +
      `🏦 Method: <b>${escapeHtml(params.methodName)}</b>\n` +
      accountLineHtml +
      (shortRef ? `🧾 <b>FT / Ref:</b> <code>${escapeHtml(shortRef)}</code>\n` : '') +
      `\n👇 Choose an action below:`;

    const plainMessage =
      forwardHeaderPlain +
      `👤 User: ${displayUser} (ID: ${params.telegramId})\n` +
      `💰 Amount: ${amtFormatted} ETB\n` +
      `🏦 Method: ${params.methodName}\n` +
      accountLinePlain +
      (shortRef ? `🧾 FT / Ref: ${shortRef}\n` : '') +
      `\n👇 Choose an action below:`;

    const inlineRows: Array<Array<{ text: string; callback_data: string }>> = [
      [
        { text: '✅ Approve Deposit', callback_data: `dep_app_${params.depositId}` },
        { text: '❌ Reject Deposit', callback_data: `dep_rej_${params.depositId}` },
      ],
    ];
    if (allDepositWorkers.length > 1) {
      inlineRows.push([
        { text: '🔁 Transfer to Other Worker', callback_data: `dep_xm_${params.depositId}` },
      ]);
    }
    const replyMarkup = { inline_keyboard: inlineRows };

    const photoUrl = params.screenshotUrl && params.screenshotUrl.startsWith('http') ? params.screenshotUrl : undefined;
    const results = await Promise.all(
      workerIds.map((chatId) =>
        sendWorkerAlertWithFallback(botToken, chatId, htmlMessage, plainMessage, replyMarkup, photoUrl)
      )
    );

    const sentMessages = results.filter((m): m is StoredBotMessage => m !== null);
    if (sentMessages.length > 0) {
      await trackBotNotification('deposit', params.depositId, sentMessages);
    }

    // Mirror deposit notification to Capacitor Mobile App on assigned worker(s)' devices
    sendPushToTelegramIds(workerIds, {
      title: params.forwardedByName ? '🔁 Forwarded Deposit Request' : '🔔 New Deposit Request',
      body: `${displayUser} • ${amtFormatted} ETB • ${params.methodName}${shortRef ? ` • FT: ${shortRef.slice(0, 40)}` : ''}`,
      imageUrl: photoUrl,
      source: 'worker_deposit',
    }).catch(() => {});
  } catch (err) {
    console.error('notifyWorkersDeposit error:', err);
  }
}

/**
 * Notify all eligible workers about a new pending withdrawal (HTML-safe + plain fallback + parallel delivery).
 */
export async function notifyWorkersWithdrawal(params: {
  withdrawalId: string;
  telegramId: string;
  username?: string;
  firstName?: string;
  amount: number;
  netAmount: number;
  feeAmount: number;
  feePercent: number;
  methodType: string;
  accountName: string;
  accountNumber: string;
}): Promise<void> {
  const botToken = process.env.BOT_TOKEN;
  if (!botToken) return;

  try {
    const allWithdrawalWorkers = await getEligibleWorkers('withdrawals');
    if (allWithdrawalWorkers.length === 0) {
      console.warn('[notifyWorkersWithdrawal] No active workers found for withdrawal', params.withdrawalId);
      return;
    }

    // Route strictly to the worker(s) whose deposit-method schedule is active RIGHT NOW (EAT UTC+3)
    const schedulesMap = await getWorkerShiftSchedulesMap();
    const nowIso = new Date().toISOString();
    const scheduledWorkers = allWithdrawalWorkers.filter((wid) =>
      isTimeInWorkerSchedule(nowIso, wid, schedulesMap)
    );
    const workerIds = scheduledWorkers.length > 0 ? scheduledWorkers : allWithdrawalWorkers;

    const displayUser = params.username ? `@${params.username.replace(/^@/, '')}` : (params.firstName || 'User');
    const payoutAmt = Number(params.feeAmount > 0 ? params.netAmount : params.amount).toLocaleString('en-US');
    const methodLabel = String(params.methodType || 'BANK').toUpperCase();

    const htmlMessage =
      `💸 <b>New Withdrawal Request!</b>\n\n` +
      `👤 User: ${escapeHtml(displayUser)} (ID: <code>${escapeHtml(params.telegramId)}</code>)\n` +
      `💵 <b>Payout to Send: ${payoutAmt} ETB</b>\n` +
      `🏦 Method: <b>${escapeHtml(methodLabel)}</b>\n` +
      `📝 Name: <b>${escapeHtml(params.accountName)}</b>\n` +
      `🔢 Account: <code>${escapeHtml(params.accountNumber)}</code>\n\n` +
      `👇 Choose an action below:`;

    const plainMessage =
      `💸 New Withdrawal Request!\n\n` +
      `👤 User: ${displayUser} (ID: ${params.telegramId})\n` +
      `💵 Payout to Send: ${payoutAmt} ETB\n` +
      `🏦 Method: ${methodLabel}\n` +
      `📝 Name: ${params.accountName}\n` +
      `🔢 Account: ${params.accountNumber}\n\n` +
      `👇 Choose an action below:`;

    const replyMarkup = {
      inline_keyboard: [
        [
          { text: '✅ Approve Payout', callback_data: `wd_app_${params.withdrawalId}` },
          { text: '❌ Reject & Refund', callback_data: `wd_rej_${params.withdrawalId}` },
        ],
      ],
    };

    const results = await Promise.all(
      workerIds.map((chatId) =>
        sendWorkerAlertWithFallback(botToken, chatId, htmlMessage, plainMessage, replyMarkup)
      )
    );

    const sentMessages = results.filter((m): m is StoredBotMessage => m !== null);
    if (sentMessages.length > 0) {
      await trackBotNotification('withdraw', params.withdrawalId, sentMessages);
    }

    // Mirror withdrawal notification to Capacitor Mobile App on scheduled worker(s)' devices
    sendPushToTelegramIds(workerIds, {
      title: '💸 New Withdrawal Request',
      body: `${displayUser} • Payout: ${payoutAmt} ETB • ${methodLabel} • ${params.accountName}`,
      source: 'worker_withdrawal',
    }).catch(() => {});
  } catch (err) {
    console.error('notifyWorkersWithdrawal error:', err);
  }
}
