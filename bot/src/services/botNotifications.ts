import { supabase } from './supabase';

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

    // Plain fallback if HTML fails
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

export async function mergeTrackedBotNotification(
  type: 'deposit' | 'withdraw',
  id: string,
  newMessages: StoredBotMessage[]
): Promise<void> {
  if (!newMessages || newMessages.length === 0) return;
  try {
    const key = `bot_msg_${type}_${id}`;
    const { data } = await supabase.from('settings').select('value').eq('key', key).maybeSingle();
    let existing: StoredBotMessage[] = [];
    if (data?.value) {
      try { existing = JSON.parse(data.value); } catch (_) { existing = []; }
      if (!Array.isArray(existing)) existing = [];
    }
    const mergedMap = new Map<string, StoredBotMessage>();
    for (const m of [...existing, ...newMessages]) {
      if (m.chat_id && m.message_id) {
        mergedMap.set(`${m.chat_id}:${m.message_id}`, m);
      }
    }
    await supabase.from('settings').upsert({
      key,
      value: JSON.stringify(Array.from(mergedMap.values())),
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error(`Failed to merge bot notification for ${type} ${id}:`, err);
  }
}

export async function getEligibleWorkersFromBot(permKey: 'deposits' | 'withdrawals'): Promise<string[]> {
  let workers: any[] | null = null;
  const { data, error } = await supabase
    .from('users')
    .select('telegram_id, permissions, status')
    .eq('role', 'worker');

  if (error) {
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

export async function sendBotWorkerAlertWithFallback(
  botToken: string,
  chatId: string,
  htmlText: string,
  plainText: string,
  replyMarkup: any,
  photoUrl?: string
): Promise<StoredBotMessage | null> {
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
      console.warn(`Bot sendPhoto to worker failed (${chatId}):`, pData?.description || photoRes.status);
    } catch (err: any) {
      console.warn(`Bot sendPhoto exception (${chatId}):`, err?.message || err);
    }
  }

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
    console.warn(`Bot HTML sendMessage to worker failed (${chatId}):`, mData?.description || msgRes.status);
  } catch (err: any) {
    console.warn(`Bot HTML sendMessage exception (${chatId}):`, err?.message || err);
  }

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
    console.error(`Bot plain sendMessage to worker failed (${chatId}):`, pData?.description || plainRes.status);
  } catch (err: any) {
    console.error(`Bot plain sendMessage exception (${chatId}):`, err?.message || err);
  }

  return null;
}

export async function getBotMethodWorkersFallbackMap(): Promise<Record<string, { worker_telegram_id?: string | null; worker_name?: string | null }>> {
  try {
    const { data } = await supabase.from('settings').select('value').eq('key', 'deposit_method_workers_map').maybeSingle();
    if (!data?.value) return {};
    return JSON.parse(data.value) || {};
  } catch {
    return {};
  }
}

export async function getBotDepositWorkersFallbackMap(): Promise<Record<string, { assigned_worker_id?: string | null; assigned_worker_name?: string | null }>> {
  try {
    const { data } = await supabase.from('settings').select('value').eq('key', 'deposit_workers_map').maybeSingle();
    if (!data?.value) return {};
    return JSON.parse(data.value) || {};
  } catch {
    return {};
  }
}

export async function getEligibleDepositWorkersDetailsFromBot(): Promise<
  Array<{ telegram_id: string; first_name: string; username: string; display_name: string }>
> {
  let { data: workers, error } = await supabase
    .from('users')
    .select('telegram_id, first_name, username, role, status, permissions')
    .eq('role', 'worker');

  if (error && error.message?.includes('permissions')) {
    const fb = await supabase
      .from('users')
      .select('telegram_id, first_name, username, role, status')
      .eq('role', 'worker');
    workers = (fb.data || []).map((w: any) => ({ ...w, permissions: {} }));
  }

  return (workers || [])
    .filter((w: any) => {
      if (!w.telegram_id) return false;
      if (w.status && String(w.status).toLowerCase() === 'inactive') return false;
      return !w.permissions || w.permissions.deposits !== false;
    })
    .map((w: any) => {
      const wid = String(w.telegram_id).trim();
      const display = w.first_name?.trim()
        ? `${w.first_name.trim()}${w.username ? ` (@${w.username.replace(/^@/, '')})` : ''}`
        : (w.username ? `@${w.username.replace(/^@/, '')}` : wid);
      return {
        telegram_id: wid,
        first_name: w.first_name || '',
        username: w.username || '',
        display_name: display,
      };
    });
}

export async function saveBotDepositWorkerFallback(
  depositId: string,
  info: { assigned_worker_id?: string | null; assigned_worker_name?: string | null }
): Promise<void> {
  try {
    const existing = await getBotDepositWorkersFallbackMap();
    existing[depositId] = { ...(existing[depositId] || {}), ...info };
    await supabase.from('settings').upsert({
      key: 'deposit_workers_map',
      value: JSON.stringify(existing),
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.warn('saveBotDepositWorkerFallback warning:', err);
  }
}

export async function resolveAssignedDepositWorkerFromBot(assignedWorkerId?: string | null): Promise<string[]> {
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
    }
  }
  return getEligibleWorkersFromBot('deposits');
}

export function formatDepositAlertPayloads(params: {
  depositId: string;
  telegramId: string;
  username?: string;
  firstName?: string;
  amount: number;
  methodName: string;
  accountName?: string;
  accountNumber?: string;
  forwardedByName?: string | null;
  showTransferButton?: boolean;
  screenshotUrl?: string;
  txRef?: string;
}) {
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

  const headerHtml = params.forwardedByName
    ? `🔁 <b>Forwarded Deposit Request!</b>\n📩 Sent by: <b>${escapeHtml(params.forwardedByName)}</b>\n\n`
    : `🔔 <b>New Deposit Request!</b>\n\n`;
  const headerPlain = params.forwardedByName
    ? `🔁 Forwarded Deposit Request!\n📩 Sent by: ${params.forwardedByName}\n\n`
    : `🔔 New Deposit Request!\n\n`;

  const htmlText =
    headerHtml +
    `👤 User: ${escapeHtml(displayUser)} (ID: <code>${escapeHtml(params.telegramId)}</code>)\n` +
    `💰 Amount: <b>${amtFormatted} ETB</b>\n` +
    `🏦 Method: <b>${escapeHtml(params.methodName)}</b>\n` +
    accountLineHtml +
    (shortRef ? `🧾 <b>FT / Ref:</b> <code>${escapeHtml(shortRef)}</code>\n` : '') +
    `\n👇 Choose an action below:`;

  const plainText =
    headerPlain +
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
  if (params.showTransferButton) {
    inlineRows.push([
      { text: '🔁 Transfer to Other Worker', callback_data: `dep_xm_${params.depositId}` },
    ]);
  }
  const replyMarkup = { inline_keyboard: inlineRows };

  const photoUrl = params.screenshotUrl && params.screenshotUrl.startsWith('http') ? params.screenshotUrl : undefined;
  return { htmlText, plainText, replyMarkup, photoUrl };
}

export function formatWithdrawalAlertPayloads(params: {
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
}) {
  const displayUser = params.username ? `@${params.username.replace(/^@/, '')}` : (params.firstName || 'User');
  const reqAmt = Number(params.amount).toLocaleString('en-US');
  const netAmt = Number(params.netAmount).toLocaleString('en-US');
  const feeAmt = Number(params.feeAmount).toLocaleString('en-US');
  const methodLabel = String(params.methodType || 'BANK').toUpperCase();

  const feeHtml = params.feeAmount > 0
    ? `\n🏷️ Fee (${params.feePercent}%): <b>${feeAmt} ETB</b>\n💵 <b>Payout to Send: ${netAmt} ETB</b>`
    : `\n💵 <b>Payout to Send: ${reqAmt} ETB</b> (No Fee)`;

  const feePlain = params.feeAmount > 0
    ? `\n🏷️ Fee (${params.feePercent}%): ${feeAmt} ETB\n💵 Payout to Send: ${netAmt} ETB`
    : `\n💵 Payout to Send: ${reqAmt} ETB (No Fee)`;

  const htmlText =
    `💸 <b>New Withdrawal Request!</b>\n\n` +
    `👤 User: ${escapeHtml(displayUser)} (ID: <code>${escapeHtml(params.telegramId)}</code>)\n` +
    `💰 Requested: <b>${reqAmt} ETB</b>` +
    feeHtml + `\n` +
    `🏦 Method: <b>${escapeHtml(methodLabel)}</b>\n` +
    `📝 Name: <b>${escapeHtml(params.accountName)}</b>\n` +
    `🔢 Account: <code>${escapeHtml(params.accountNumber)}</code>\n\n` +
    `👇 Choose an action below:`;

  const plainText =
    `💸 New Withdrawal Request!\n\n` +
    `👤 User: ${displayUser} (ID: ${params.telegramId})\n` +
    `💰 Requested: ${reqAmt} ETB` +
    feePlain + `\n` +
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

  return { htmlText, plainText, replyMarkup };
}

export async function notifyWorkersDepositFromBot(params: {
  depositId: string;
  telegramId: string;
  username?: string;
  firstName?: string;
  amount: number;
  methodName: string;
  accountName?: string;
  accountNumber?: string;
  assignedWorkerId?: string | null;
  forwardedByName?: string | null;
  screenshotUrl?: string;
  txRef?: string;
}): Promise<number> {
  const botToken = process.env.BOT_TOKEN;
  if (!botToken) return 0;

  const [workerIds, eligibleDepositWorkers] = await Promise.all([
    resolveAssignedDepositWorkerFromBot(params.assignedWorkerId),
    getEligibleWorkersFromBot('deposits'),
  ]);
  if (workerIds.length === 0) return 0;

  const { htmlText, plainText, replyMarkup, photoUrl } = formatDepositAlertPayloads({
    ...params,
    showTransferButton: eligibleDepositWorkers.length > 1,
  });
  const results = await Promise.all(
    workerIds.map((chatId) =>
      sendBotWorkerAlertWithFallback(botToken, chatId, htmlText, plainText, replyMarkup, photoUrl)
    )
  );
  const sent = results.filter((m): m is StoredBotMessage => m !== null);
  if (sent.length > 0) {
    await mergeTrackedBotNotification('deposit', params.depositId, sent);
  }
  return sent.length;
}

export async function notifyWorkersWithdrawalFromBot(params: {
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
}): Promise<number> {
  const botToken = process.env.BOT_TOKEN;
  if (!botToken) return 0;

  const workerIds = await getEligibleWorkersFromBot('withdrawals');
  if (workerIds.length === 0) return 0;

  const { htmlText, plainText, replyMarkup } = formatWithdrawalAlertPayloads(params);
  const results = await Promise.all(
    workerIds.map((chatId) =>
      sendBotWorkerAlertWithFallback(botToken, chatId, htmlText, plainText, replyMarkup)
    )
  );
  const sent = results.filter((m): m is StoredBotMessage => m !== null);
  if (sent.length > 0) {
    await mergeTrackedBotNotification('withdraw', params.withdrawalId, sent);
  }
  return sent.length;
}

const BOT_SESSIONS_KEY = 'deposit_worker_sessions_map';
const BOT_LAST_WORKER_KEY = 'deposit_last_worker_map';
const DEPOSIT_SESSION_DURATION_MS = 30 * 60 * 1000;

function isSessionSchemaMissing(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return code === '42P01' || code === 'PGRST205' || msg.includes('deposit_worker_sessions');
}

export async function clearBotDepositSession(telegramId: string, submittedWorkerId?: string | null): Promise<void> {
  const cleanId = String(telegramId || '').trim();
  if (!cleanId) return;
  try {
    if (submittedWorkerId) {
      const { data: lwRow } = await supabase.from('settings').select('value').eq('key', BOT_LAST_WORKER_KEY).maybeSingle();
      let lastMap: Record<string, string> = {};
      if (lwRow?.value) {
        try { lastMap = JSON.parse(lwRow.value) || {}; } catch {}
      }
      lastMap[cleanId] = String(submittedWorkerId).trim();
      await supabase.from('settings').upsert({ key: BOT_LAST_WORKER_KEY, value: JSON.stringify(lastMap), updated_at: new Date().toISOString() });
    }
    const { error } = await supabase.from('deposit_worker_sessions').delete().eq('telegram_id', cleanId);
    if (error && isSessionSchemaMissing(error)) {
      const { data } = await supabase.from('settings').select('value').eq('key', BOT_SESSIONS_KEY).maybeSingle();
      if (data?.value) {
        const parsed = JSON.parse(data.value) || {};
        if (parsed[cleanId]) {
          delete parsed[cleanId];
          await supabase.from('settings').upsert({ key: BOT_SESSIONS_KEY, value: JSON.stringify(parsed), updated_at: new Date().toISOString() });
        }
      }
    }
  } catch {}
}

export async function getOrAssignBotDepositMethods(telegramId: string): Promise<{
  methods: any[];
  remainingMinutes: number | null;
}> {
  const nowMs = Date.now();
  const cleanUserId = String(telegramId || '').trim();
  const [{ data: rawMethods }, methodFbMap, workersRes, pendingRes] = await Promise.all([
    supabase.from('deposit_methods').select('*').eq('is_active', true).order('created_at', { ascending: true }),
    getBotMethodWorkersFallbackMap(),
    supabase.from('users').select('telegram_id, first_name, username, role, status, permissions').eq('role', 'worker'),
    supabase.from('deposits').select('id, method_id, assigned_worker_id').eq('status', 'pending'),
  ]);

  const methods = (rawMethods || []).map((m: any) => ({
    ...m,
    worker_telegram_id: m.worker_telegram_id || methodFbMap[m.id]?.worker_telegram_id || null,
    worker_name: m.worker_name || methodFbMap[m.id]?.worker_name || null,
  }));

  if (methods.length === 0) return { methods: [], remainingMinutes: null };

  const activeWorkerNames = new Map<string, string>();
  for (const w of workersRes.data || []) {
    const wid = String(w.telegram_id || '').trim();
    if (!wid) continue;
    if (w.status && String(w.status).toLowerCase() === 'inactive') continue;
    if (w.permissions && w.permissions.deposits === false) continue;
    activeWorkerNames.set(wid, w.first_name?.trim() || w.username || wid);
  }

  const methodsByWorker = new Map<string, any[]>();
  const unassignedMethods: any[] = [];
  for (const m of methods) {
    const wid = m.worker_telegram_id ? String(m.worker_telegram_id).trim() : '';
    if (wid && (activeWorkerNames.has(wid) || m.worker_name)) {
      if (!methodsByWorker.has(wid)) methodsByWorker.set(wid, []);
      methodsByWorker.get(wid)!.push(m);
    } else {
      unassignedMethods.push(m);
    }
  }

  const eligibleWorkerIds = Array.from(methodsByWorker.keys());
  if (eligibleWorkerIds.length === 0) {
    return { methods: unassignedMethods.length > 0 ? unassignedMethods : methods, remainingMinutes: null };
  }

  let useFallback = false;
  let sessions: Record<string, any> = {};
  const { data: sessRows, error: sErr } = await supabase.from('deposit_worker_sessions').select('*');
  if (sErr && isSessionSchemaMissing(sErr)) {
    useFallback = true;
    const { data: fbRow } = await supabase.from('settings').select('value').eq('key', BOT_SESSIONS_KEY).maybeSingle();
    if (fbRow?.value) {
      try { sessions = JSON.parse(fbRow.value) || {}; } catch {}
    }
  } else {
    for (const r of sessRows || []) sessions[String(r.telegram_id)] = r;
  }

  const activeSessionsByWorker: Record<string, number> = {};
  for (const wid of eligibleWorkerIds) activeSessionsByWorker[wid] = 0;

  for (const [, s] of Object.entries(sessions)) {
    if (Date.parse(s.expires_at || '') > nowMs && activeSessionsByWorker[s.worker_telegram_id] !== undefined) {
      activeSessionsByWorker[s.worker_telegram_id] += 1;
    }
  }

  // Keep priority on user's first opened worker until they submit a deposit (even beyond 30 mins!)
  let activeSess = cleanUserId ? sessions[cleanUserId] : null;
  if (!activeSess || !methodsByWorker.has(activeSess.worker_telegram_id)) {
    const pendingByWorker: Record<string, number> = {};
    for (const wid of eligibleWorkerIds) pendingByWorker[wid] = 0;
    for (const pd of pendingRes.data || []) {
      const pwid = String((pd as any).assigned_worker_id || '').trim();
      if (pwid && pendingByWorker[pwid] !== undefined) pendingByWorker[pwid] += 1;
    }

    let lastSubmittedWorkerId: string | undefined;
    if (cleanUserId) {
      const { data: lwRow } = await supabase.from('settings').select('value').eq('key', BOT_LAST_WORKER_KEY).maybeSingle();
      if (lwRow?.value) {
        try { lastSubmittedWorkerId = (JSON.parse(lwRow.value) || {})[cleanUserId]; } catch {}
      }
    }

    let minLoad = Infinity;
    const scores: Record<string, number> = {};
    for (const wid of eligibleWorkerIds) {
      const sc = (activeSessionsByWorker[wid] || 0) + (pendingByWorker[wid] || 0);
      scores[wid] = sc;
      if (sc < minLoad) minLoad = sc;
    }
    let candidates = eligibleWorkerIds.filter(wid => scores[wid] === minLoad);
    if (candidates.length > 1 && lastSubmittedWorkerId) {
      const rotated = candidates.filter(wid => wid !== lastSubmittedWorkerId);
      if (rotated.length > 0) candidates = rotated;
    }
    const chosenId = candidates[Math.floor(Math.random() * candidates.length)];
    activeSess = {
      telegram_id: cleanUserId,
      worker_telegram_id: chosenId,
      worker_name: activeWorkerNames.get(chosenId) || chosenId,
      assigned_at: new Date(nowMs).toISOString(),
      expires_at: new Date(nowMs + DEPOSIT_SESSION_DURATION_MS).toISOString(),
    };

    if (cleanUserId) {
      if (useFallback) {
        sessions[cleanUserId] = activeSess;
        await supabase.from('settings').upsert({ key: BOT_SESSIONS_KEY, value: JSON.stringify(sessions), updated_at: new Date().toISOString() });
      } else {
        await supabase.from('deposit_worker_sessions').upsert({
          ...activeSess,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'telegram_id' });
      }
    }
  }

  const chosenMethods = methodsByWorker.get(activeSess.worker_telegram_id) || [];
  const coveredTypes = new Set(chosenMethods.map((m: any) => String(m.type || '').toLowerCase()));
  const fallbackUnassigned = unassignedMethods.filter((m: any) => !coveredTypes.has(String(m.type || '').toLowerCase()));

  const seenTypes = new Set<string>();
  const visible: any[] = [];
  for (const m of [...chosenMethods, ...fallbackUnassigned]) {
    const tKey = String(m.type || '').toLowerCase();
    if (seenTypes.has(tKey)) continue;
    seenTypes.add(tKey);
    visible.push(m);
  }

  const remainingMinutes = Math.max(1, Math.ceil((Date.parse(activeSess.expires_at) - nowMs) / 60000));
  return { methods: visible, remainingMinutes };
}
