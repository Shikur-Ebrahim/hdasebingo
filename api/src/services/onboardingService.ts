import { supabase } from './supabase';
import { resolveProofChannel } from '../routes/channelProofs';

export interface OnboardingStatus {
  enabled: boolean;
  popup_title: string;
  popup_message: string;
  has_phone: boolean;
  phone_number: string | null;
  has_joined_group: boolean;
  needs_phone: boolean;
  needs_group: boolean;
  should_show: boolean;
  group_handle: string;
  group_url: string;
}

interface FallbackUserState {
  phone_number?: string | null;
  joined_group?: boolean;
  joined_group_at?: string | null;
}

const FALLBACK_SETTINGS_KEY = 'user_onboarding_fallback';
const DEFAULT_GROUP_URL = 'https://t.me/HdasebingoG';
const DEFAULT_POPUP_TITLE = 'Welcome to Hdase Bingo';
const DEFAULT_POPUP_MESSAGE =
  'Enter your phone number for instant support & account safety, and join our official Telegram group for live winner proofs and bonus drops!';

export function normalizeEthiopianPhone(raw: unknown): string | null {
  if (!raw || typeof raw !== 'string') return null;
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('251')) {
    digits = digits.slice(3);
  }
  if (digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (/^[97]\d{8}$/.test(digits)) {
    return digits;
  }
  return null;
}

export function formatCanonicalEthiopianPhone(raw: unknown): string | null {
  const digits = normalizeEthiopianPhone(raw);
  return digits ? `+251${digits}` : null;
}

export function buildTelegramJoinUrl(rawLink?: string | null, resolvedChatId?: string | null): {
  groupHandle: string;
  groupUrl: string;
} {
  const raw = String(rawLink || '').trim();
  const chatId = String(resolvedChatId || '').trim();

  // Preserve private invite links like https://t.me/+xxxx directly
  if (/^https?:\/\/(t\.me|telegram\.me)\/\+[A-Za-z0-9_-]+/i.test(raw)) {
    return {
      groupHandle: 'Official Group',
      groupUrl: raw,
    };
  }

  if (chatId.startsWith('@') && chatId.length > 1) {
    const clean = chatId.slice(1);
    return {
      groupHandle: `@${clean}`,
      groupUrl: `https://t.me/${clean}`,
    };
  }

  if (raw) {
    const cleaned = raw
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./i, '')
      .replace(/^(t\.me|telegram\.me)\//i, '')
      .replace(/^@/, '')
      .replace(/\/.*$/, '')
      .trim();
    if (cleaned && !cleaned.startsWith('-') && !/^\d+$/.test(cleaned)) {
      return {
        groupHandle: `@${cleaned}`,
        groupUrl: `https://t.me/${cleaned}`,
      };
    }
  }

  return {
    groupHandle: '@HdasebingoG',
    groupUrl: DEFAULT_GROUP_URL,
  };
}

async function readFallbackStore(): Promise<Record<string, FallbackUserState>> {
  try {
    const { data } = await supabase
      .from('settings')
      .select('value')
      .eq('key', FALLBACK_SETTINGS_KEY)
      .maybeSingle();
    if (!data?.value) return {};
    const parsed = JSON.parse(data.value);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeFallbackUserState(telegramId: string, patch: FallbackUserState): Promise<void> {
  try {
    const all = await readFallbackStore();
    all[telegramId] = { ...(all[telegramId] || {}), ...patch };
    await supabase.from('settings').upsert(
      {
        key: FALLBACK_SETTINGS_KEY,
        value: JSON.stringify(all),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );
  } catch {
    // ignore fallback write error
  }
}

async function loadOnboardingSettings() {
  const [{ data: rows }, proofChatId] = await Promise.all([
    supabase
      .from('settings')
      .select('key, value')
      .in('key', [
        'onboarding_popup_enabled',
        'onboarding_popup_title',
        'onboarding_popup_message',
        'channel_link',
      ]),
    resolveProofChannel(),
  ]);

  const map: Record<string, string> = {};
  for (const r of rows || []) {
    map[r.key] = r.value;
  }

  const enabled = map['onboarding_popup_enabled'] !== 'false';
  const title = (map['onboarding_popup_title'] || '').trim() || DEFAULT_POPUP_TITLE;
  const message = (map['onboarding_popup_message'] || '').trim() || DEFAULT_POPUP_MESSAGE;
  const configuredLink = map['channel_link'] || DEFAULT_GROUP_URL;
  const { groupHandle, groupUrl } = buildTelegramJoinUrl(configuredLink, proofChatId);

  return {
    enabled,
    title,
    message,
    proofChatId: proofChatId || groupHandle,
    configuredLink,
    groupHandle,
    groupUrl,
  };
}

async function fetchUserOnboardingRow(telegramId: string): Promise<{
  found: boolean;
  phone_number: string | null;
  joined_group: boolean;
  role: string;
  schemaMissing: boolean;
}> {
  const { data, error } = await supabase
    .from('users')
    .select('telegram_id, phone_number, joined_group, role')
    .eq('telegram_id', telegramId)
    .maybeSingle();

  if (!error) {
    if (!data) {
      return { found: false, phone_number: null, joined_group: false, role: 'user', schemaMissing: false };
    }
    return {
      found: true,
      phone_number: (data as any).phone_number || null,
      joined_group: Boolean((data as any).joined_group),
      role: (data as any).role || 'user',
      schemaMissing: false,
    };
  }

  // Fallback if phone_number or joined_group columns haven't been migrated yet
  const fb = await supabase
    .from('users')
    .select('telegram_id, role')
    .eq('telegram_id', telegramId)
    .maybeSingle();
  const fbMap = await readFallbackStore();
  const local = fbMap[telegramId] || {};

  return {
    found: Boolean(fb.data),
    phone_number: local.phone_number || null,
    joined_group: Boolean(local.joined_group),
    role: (fb.data as any)?.role || 'user',
    schemaMissing: true,
  };
}

async function resolveLiveTelegramGroupUrl(
  botToken: string | undefined,
  chatId: string,
  defaultUrl: string
): Promise<string> {
  if (!botToken || !chatId || !chatId.startsWith('-')) {
    return defaultUrl;
  }
  try {
    const r = await fetch(
      `https://api.telegram.org/bot${botToken}/getChat?chat_id=${encodeURIComponent(chatId)}`
    );
    const j = (await r.json().catch(() => null)) as any;
    if (j?.ok && j?.result) {
      if (j.result.username) return `https://t.me/${j.result.username}`;
      if (j.result.invite_link) return j.result.invite_link;
    }
    const exp = await fetch(`https://api.telegram.org/bot${botToken}/exportChatInviteLink`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId }),
    });
    const expJson = (await exp.json().catch(() => null)) as any;
    if (expJson?.ok && typeof expJson.result === 'string') {
      return expJson.result;
    }
  } catch {
    // ignore and return defaultUrl
  }
  return defaultUrl;
}

export async function checkTelegramMembership(
  telegramId: string,
  chatId: string
): Promise<{ checked: boolean; isMember: boolean; telegramStatus?: string; reason?: string }> {
  const botToken = process.env.BOT_TOKEN;
  if (!botToken) {
    return { checked: false, isMember: false, reason: 'BOT_TOKEN not configured' };
  }

  // Phone-registered PWA synthetic IDs (e.g. "251912345678") are not real Telegram chat user IDs
  if (/^251[79]\d{8}$/.test(telegramId) || !/^\d+$/.test(telegramId)) {
    return { checked: false, isMember: false, reason: 'Non-Telegram synthetic ID' };
  }

  try {
    const url = `https://api.telegram.org/bot${botToken}/getChatMember?chat_id=${encodeURIComponent(
      chatId
    )}&user_id=${encodeURIComponent(telegramId)}`;
    const res = await fetch(url);
    const json = (await res.json().catch(() => null)) as any;

    if (!json || !json.ok || !json.result) {
      return {
        checked: false,
        isMember: false,
        reason: json?.description || `HTTP ${res.status}`,
      };
    }

    const st = String(json.result.status || '');
    const isMember =
      st === 'member' ||
      st === 'administrator' ||
      st === 'creator' ||
      (st === 'restricted' && Boolean(json.result.is_member));

    return {
      checked: true,
      isMember,
      telegramStatus: st,
    };
  } catch (err: any) {
    return { checked: false, isMember: false, reason: err?.message || 'Network error' };
  }
}

async function markGroupJoinedInDb(telegramId: string, schemaMissing: boolean) {
  const nowIso = new Date().toISOString();
  if (!schemaMissing) {
    const { error } = await supabase
      .from('users')
      .update({ joined_group: true, joined_group_at: nowIso })
      .eq('telegram_id', telegramId);
    if (!error) return;
  }
  await writeFallbackUserState(telegramId, { joined_group: true, joined_group_at: nowIso });
}

export async function getOnboardingStatus(telegramId: string): Promise<OnboardingStatus> {
  const [cfg, userRow] = await Promise.all([
    loadOnboardingSettings(),
    fetchUserOnboardingRow(telegramId),
  ]);

  // PWA users registered via phone number already have "2519xxxxxxxx" in telegram_id
  const isPwaPhoneAccount = /^251[79]\d{8}$/.test(telegramId);
  const resolvedPhone =
    userRow.phone_number || (isPwaPhoneAccount ? `+${telegramId}` : null);
  const hasPhone = Boolean(resolvedPhone && normalizeEthiopianPhone(resolvedPhone));

  let hasJoinedGroup = userRow.joined_group;

  // Live check via Bot API (where Bot is Admin in settings channel_link) if not yet marked joined
  if (!hasJoinedGroup && cfg.enabled && userRow.role === 'user') {
    const mem = await checkTelegramMembership(telegramId, cfg.proofChatId);
    if (mem.checked && mem.isMember) {
      hasJoinedGroup = true;
      await markGroupJoinedInDb(telegramId, userRow.schemaMissing);
    }
  }

  // Admin / worker / staff accounts don't need player phone/group onboarding prompt
  const isStaff = ['admin', 'worker'].includes(userRow.role);
  const needsPhone = !isStaff && !hasPhone;
  const needsGroup = !isStaff && !hasJoinedGroup;
  const groupUrl = await resolveLiveTelegramGroupUrl(
    process.env.BOT_TOKEN,
    cfg.proofChatId,
    cfg.groupUrl
  );

  return {
    enabled: cfg.enabled,
    popup_title: cfg.title,
    popup_message: cfg.message,
    has_phone: hasPhone,
    phone_number: resolvedPhone,
    has_joined_group: hasJoinedGroup,
    needs_phone: needsPhone,
    needs_group: needsGroup,
    should_show: cfg.enabled && (needsPhone || needsGroup),
    group_handle: cfg.groupHandle,
    group_url: groupUrl,
  };
}

export async function saveOnboardingPhone(
  telegramId: string,
  rawPhone: string
): Promise<{ status: OnboardingStatus; phone_number: string }> {
  const canonical = formatCanonicalEthiopianPhone(rawPhone);
  if (!canonical) {
    throw new Error(
      'Please enter a valid Ethiopian phone number (e.g. 0996598686) • እባክዎ ትክክለኛ ስልክ ቁጥር ያስገቡ (ለምሳሌ 0996598686)'
    );
  }

  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from('users')
    .update({ phone_number: canonical, phone_updated_at: nowIso })
    .eq('telegram_id', telegramId);

  if (error) {
    if (
      error.message?.includes('phone_number') ||
      error.message?.includes('phone_updated_at')
    ) {
      // Retry without phone_updated_at first, then fallback store if phone_number also missing
      const retry = await supabase
        .from('users')
        .update({ phone_number: canonical })
        .eq('telegram_id', telegramId);
      if (retry.error) {
        await writeFallbackUserState(telegramId, { phone_number: canonical });
      }
    } else {
      throw new Error(error.message || 'Failed to save phone number');
    }
  }

  const status = await getOnboardingStatus(telegramId);
  return { status, phone_number: canonical };
}

export async function verifyOnboardingGroupJoin(
  telegramId: string,
  clickedJoin?: boolean
): Promise<{
  joined: boolean;
  checkedByBot: boolean;
  status: OnboardingStatus;
  message?: string;
}> {
  const [cfg, userRow] = await Promise.all([
    loadOnboardingSettings(),
    fetchUserOnboardingRow(telegramId),
  ]);

  if (userRow.joined_group) {
    const status = await getOnboardingStatus(telegramId);
    return { joined: true, checkedByBot: true, status };
  }

  const mem = await checkTelegramMembership(telegramId, cfg.proofChatId);
  if (mem.checked) {
    if (mem.isMember) {
      await markGroupJoinedInDb(telegramId, userRow.schemaMissing);
      const status = await getOnboardingStatus(telegramId);
      return { joined: true, checkedByBot: true, status };
    }
    const status = await getOnboardingStatus(telegramId);
    return {
      joined: false,
      checkedByBot: true,
      status,
      message:
        'Tap "Join Group" first and click Join inside Telegram, then come back! • መጀመሪያ ግሩፑን ይቀላቀሉ።',
    };
  }

  // If Telegram cannot verify due to PWA synthetic ID, private invite link, or missing bot admin permissions
  // (never bypass when Telegram explicitly confirmed user is NOT a member!), mark joined once user clicked Join.
  const unverifiableChat =
    /^251[79]\d{8}$/.test(telegramId) ||
    Boolean(
      mem.reason &&
        (mem.reason.includes('BOT_TOKEN') ||
          mem.reason.includes('chat not found') ||
          mem.reason.includes('inaccessible') ||
          mem.reason.includes('CHAT_ADMIN_REQUIRED'))
    );
  if (clickedJoin && unverifiableChat) {
    await markGroupJoinedInDb(telegramId, userRow.schemaMissing);
    const status = await getOnboardingStatus(telegramId);
    return { joined: true, checkedByBot: false, status };
  }

  const status = await getOnboardingStatus(telegramId);
  return {
    joined: false,
    checkedByBot: false,
    status,
    message: 'Could not verify membership yet. Please tap Join inside the Telegram group first.',
  };
}
