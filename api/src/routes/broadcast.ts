/**
 * api/src/routes/broadcast.ts
 * Admin Broadcast / Post management
 *
 * Endpoints:
 *  GET    /api/broadcast                 – list all posts (admin)
 *  GET    /api/broadcast/channel-default – get default configured channel (@hdasebingo)
 *  POST   /api/broadcast                 – create post (draft or scheduled)
 *  PUT    /api/broadcast/:id             – update post
 *  DELETE /api/broadcast/:id             – delete post (also deletes R2 media)
 *  POST   /api/broadcast/:id/send        – immediately send/publish a post
 *  POST   /api/broadcast/presign         – get R2 presigned URL for image/video upload
 */

import { Router, Response, NextFunction } from 'express';
import { AuthRequest, validateTelegramAuth } from '../middleware/auth';
import { supabase } from '../services/supabase';
import {
  getPresignedUploadUrl,
  deleteFromR2,
  PUBLIC_URL,
  MAX_IMAGE_UPLOAD_BYTES,
  MAX_VIDEO_UPLOAD_BYTES,
  MAX_FILE_UPLOAD_BYTES,
  resolveAllowedMediaType,
} from '../services/r2';
import {
  registerFcmToken,
  getFcmTokenStats,
  sendPushToAllAppUsers,
} from '../services/pushNotificationService';
import crypto from 'crypto';

const router = Router();

export const DEFAULT_CHANNEL = '@hdasebingo';
export const MAX_BROADCAST_IMAGES = 5;
const HOME_POPUP_CONFIG_KEY = 'home_popup_broadcast_config';

export interface HomePopupMeta {
  id: string;
  image_url: string;
  max_views: number;
  auto_close_seconds: number;
  version: string;
  active: boolean;
}

type PopupTarget = 'home' | 'deposit';
function isPopupTarget(v: unknown): v is PopupTarget {
  return v === 'home' || v === 'deposit';
}

const popupCaches: Record<PopupTarget, { time: number; popups: HomePopupMeta[] } | null> = {
  home: null,
  deposit: null,
};

function invalidateHomePopupCache(target?: PopupTarget) {
  if (target) {
    popupCaches[target] = null;
  } else {
    popupCaches.home = null;
    popupCaches.deposit = null;
  }
}

async function readHomePopupMetaMap(): Promise<{
  activeId: string | null;
  viewsById: Record<string, number>;
  secondsById: Record<string, number>;
  versionById: Record<string, string>;
}> {
  try {
    const { data } = await supabase.from('settings').select('value').eq('key', HOME_POPUP_CONFIG_KEY).maybeSingle();
    if (!data?.value) return { activeId: null, viewsById: {}, secondsById: {}, versionById: {} };
    const parsed = JSON.parse(data.value);
    return {
      activeId: parsed?.activeId ? String(parsed.activeId) : null,
      viewsById: parsed?.viewsById && typeof parsed.viewsById === 'object' ? parsed.viewsById : {},
      secondsById: parsed?.secondsById && typeof parsed.secondsById === 'object' ? parsed.secondsById : {},
      versionById: parsed?.versionById && typeof parsed.versionById === 'object' ? parsed.versionById : {},
    };
  } catch {
    return { activeId: null, viewsById: {}, secondsById: {}, versionById: {} };
  }
}

async function saveHomePopupMetaMap(cfg: {
  activeId: string | null;
  viewsById: Record<string, number>;
  secondsById: Record<string, number>;
  versionById: Record<string, string>;
}) {
  await supabase.from('settings').upsert({
    key: HOME_POPUP_CONFIG_KEY,
    value: JSON.stringify(cfg),
    updated_at: new Date().toISOString(),
  });
  invalidateHomePopupCache();
}

function normalizePopupMaxViews(val: unknown): number {
  const n = Math.floor(Number(val));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(20, n);
}

function normalizePopupAutoCloseSeconds(val: unknown): number {
  const n = Math.floor(Number(val));
  if (!Number.isFinite(n) || n < 5) return 15;
  return Math.min(300, n);
}

export interface BroadcastMediaItem {
  url: string;
  key?: string | null;
  type: 'image' | 'video' | 'file';
  name?: string | null;
}

function normalizeMediaItemType(t: unknown): 'image' | 'video' | 'file' {
  if (t === 'video') return 'video';
  if (t === 'file') return 'file';
  return 'image';
}

export function extractBroadcastMediaItems(row: any): BroadcastMediaItem[] {
  if (!row) return [];
  if (Array.isArray(row.media_items) && row.media_items.length > 0) {
    return row.media_items
      .filter((m: any) => m && typeof m.url === 'string' && m.url.trim())
      .map((m: any) => ({
        url: String(m.url).trim(),
        key: m.key ? String(m.key) : null,
        type: normalizeMediaItemType(m.type),
        name: m.name ? String(m.name) : null,
      }));
  }

  if (typeof row.media_url === 'string' && row.media_url.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(row.media_url);
      if (parsed?.__multi && Array.isArray(parsed.items)) {
        return parsed.items
          .filter((m: any) => m && typeof m.url === 'string' && m.url.trim())
          .map((m: any) => ({
            url: String(m.url).trim(),
            key: m.key ? String(m.key) : null,
            type: normalizeMediaItemType(m.type),
            name: m.name ? String(m.name) : null,
          }));
      }
    } catch {
      // fall through to single media_url
    }
  }

  if (typeof row.media_url === 'string' && row.media_url.trim()) {
    return [
      {
        url: row.media_url.trim(),
        key: row.media_key ? String(row.media_key) : null,
        type: normalizeMediaItemType(row.media_type),
      },
    ];
  }

  return [];
}

export function hydrateBroadcastPost(row: any) {
  if (!row) return row;
  const items = extractBroadcastMediaItems(row);
  return {
    ...row,
    media_items: items,
    media_url: items[0]?.url || null,
    media_key: items[0]?.key || null,
    media_type: items[0]?.type || null,
  };
}

export function normalizeMediaInput(input: any):
  | {
      items: BroadcastMediaItem[];
      media_url: string | null;
      media_key: string | null;
      media_type: 'image' | 'video' | 'file' | null;
    }
  | { error: string } {
  let items: BroadcastMediaItem[] = [];

  if (Array.isArray(input?.media_items) && input.media_items.length > 0) {
    items = input.media_items
      .filter((m: any) => m && typeof m.url === 'string' && m.url.trim())
      .map((m: any) => ({
        url: String(m.url).trim(),
        key: m.key ? String(m.key) : null,
        type: normalizeMediaItemType(m.type),
        name: m.name ? String(m.name) : null,
      }));
  } else if (typeof input?.media_url === 'string' && input.media_url.trim()) {
    items = [
      {
        url: input.media_url.trim(),
        key: input.media_key ? String(input.media_key) : null,
        type: normalizeMediaItemType(input.media_type),
      },
    ];
  }

  const hasVideo = items.some((m) => m.type === 'video');
  const hasFile = items.some((m) => m.type === 'file');
  if ((hasVideo || hasFile) && items.length > 1) {
    return { error: 'Only 1 APK file, 1 video, or up to 5 images can be attached to a broadcast post.' };
  }
  if (!hasVideo && !hasFile && items.length > MAX_BROADCAST_IMAGES) {
    return { error: `Maximum ${MAX_BROADCAST_IMAGES} images can be attached to one broadcast post.` };
  }

  return {
    items,
    media_url: items[0]?.url || null,
    media_key: items[0]?.key || null,
    media_type: items[0]?.type || null,
  };
}

function collectMediaKeys(items: BroadcastMediaItem[], legacyKey?: string | null): string[] {
  const keys = new Set<string>();
  for (const item of items) {
    if (item.key) keys.add(item.key);
  }
  if (legacyKey && !legacyKey.startsWith('[')) {
    keys.add(legacyKey);
  }
  return Array.from(keys);
}

// ── Middleware: admin only ────────────────────────────────────────────────────
const requireAdmin = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const telegramId = req.telegramUser!.id.toString();
  const { data } = await supabase.from('users').select('role').eq('telegram_id', telegramId).single();
  if (!data || data.role !== 'admin') {
    res.status(403).json({ error: 'Admin only' });
    return;
  }
  next();
};

/**
 * Normalizes any channel link or username into a valid Telegram chat_id:
 * - "https://t.me/hdasebingo" -> "@hdasebingo"
 * - "t.me/hdasebingo"        -> "@hdasebingo"
 * - "@hdasebingo"            -> "@hdasebingo"
 * - "hdasebingo"             -> "@hdasebingo"
 * - "-100123456789"         -> "-100123456789"
 * - empty / null            -> "@hdasebingo"
 */
export function normalizeTelegramChannel(input?: string | null): string {
  if (!input || !input.trim()) return DEFAULT_CHANNEL;
  let ch = input.trim();
  // Strip http://, https://, www., t.me/, telegram.me/
  ch = ch.replace(/^https?:\/\//i, '');
  ch = ch.replace(/^www\./i, '');
  ch = ch.replace(/^(t\.me|telegram\.me)\//i, '');
  ch = ch.replace(/\/.*$/, ''); // strip any trailing slash or path parts
  ch = ch.trim();
  if (!ch) return DEFAULT_CHANNEL;
  // If numeric channel/group ID (e.g. -100123456789 or 100123456789)
  if (ch.startsWith('-') || /^\d+$/.test(ch)) {
    return ch.startsWith('-') ? ch : `-${ch}`;
  }
  // Otherwise it's a username handle
  ch = ch.replace(/^@/, '');
  return `@${ch}`;
}

// ── Helper: resolve Telegram Channel username or chat ID ────────────────────
async function resolveChannelId(customChannel?: string | null): Promise<string> {
  if (customChannel && customChannel.trim()) {
    return normalizeTelegramChannel(customChannel);
  }

  if (process.env.TELEGRAM_CHANNEL_ID && process.env.TELEGRAM_CHANNEL_ID.trim()) {
    return normalizeTelegramChannel(process.env.TELEGRAM_CHANNEL_ID);
  }

  try {
    const { data: rows } = await supabase
      .from('settings')
      .select('key, value')
      .in('key', ['channel_link', 'channel_id', 'telegram_channel_id']);

    if (rows && rows.length > 0) {
      for (const k of ['channel_id', 'telegram_channel_id', 'channel_link']) {
        const found = rows.find(r => r.key === k && r.value);
        if (found && found.value.trim()) {
          return normalizeTelegramChannel(found.value);
        }
      }
    }
  } catch (err) {
    console.error('[Broadcast] Failed to read channel from settings:', err);
  }

  return DEFAULT_CHANNEL;
}

// ── Helper: extract message_ids from Telegram API JSON response ──────────────
function extractTelegramMessageIds(json: any): number[] {
  const res = json?.result;
  if (!res) return [];
  if (Array.isArray(res)) {
    return res.map((m: any) => Number(m?.message_id)).filter((n) => Number.isFinite(n) && n > 0);
  }
  const mid = Number(res?.message_id);
  return Number.isFinite(mid) && mid > 0 ? [mid] : [];
}

const BROADCAST_TG_MSGS_PREFIX = 'broadcast_tg_msgs_';

async function saveBroadcastSentMessages(postId: string, targets: Array<[string, number]>) {
  if (!postId || targets.length === 0) return;
  try {
    await supabase.from('settings').upsert({
      key: `${BROADCAST_TG_MSGS_PREFIX}${postId}`,
      value: JSON.stringify(targets),
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.warn('[Broadcast] Failed to save sent message IDs:', err);
  }
}

async function deleteBroadcastFromTelegram(postId: string): Promise<{ deleted: number; failed: number }> {
  const botToken = process.env.BOT_TOKEN;
  if (!botToken || !postId) return { deleted: 0, failed: 0 };

  const key = `${BROADCAST_TG_MSGS_PREFIX}${postId}`;
  const { data } = await supabase.from('settings').select('value').eq('key', key).maybeSingle();
  if (!data?.value) return { deleted: 0, failed: 0 };

  let targets: Array<[string, number]> = [];
  try {
    const parsed = JSON.parse(data.value);
    if (Array.isArray(parsed)) {
      targets = parsed.filter((t) => Array.isArray(t) && t.length === 2 && t[0] && Number(t[1]) > 0);
    }
  } catch {
    targets = [];
  }

  let deleted = 0;
  let failed = 0;
  const base = `https://api.telegram.org/bot${botToken}`;
  const BATCH = 10;

  for (let i = 0; i < targets.length; i += BATCH) {
    const slice = targets.slice(i, i + BATCH);
    const results = await Promise.all(
      slice.map(async ([chatId, messageId]) => {
        try {
          const r = await fetch(`${base}/deleteMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, message_id: messageId }),
          });
          const j = (await r.json().catch(() => null)) as any;
          return r.ok && j?.ok ? true : false;
        } catch {
          return false;
        }
      })
    );
    for (const ok of results) {
      if (ok) deleted++;
      else failed++;
    }
    if (i + BATCH < targets.length) {
      await new Promise((r) => setTimeout(r, 350)); // stay safely under Telegram rate limit
    }
  }

  try {
    await supabase.from('settings').delete().eq('key', key);
  } catch {}

  console.log(`[Broadcast] Deleted post ${postId} from Telegram: deleted=${deleted}, failed=${failed}`);
  return { deleted, failed };
}

// ── Helper: send one Telegram request with fallback for markdown parse errors ─
async function sendTelegramRequest(
  base: string,
  endpoint: string,
  payload: any
): Promise<{ ok: boolean; error?: string; messageIds?: number[] }> {
  try {
    let r = await fetch(`${base}/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!r.ok) {
      const errJson = (await r.json().catch(() => null)) as any;
      const desc = errJson?.description || r.statusText;

      // If WebApp button failed (e.g. not allowed in channels or older client), retry with standard url button
      if (
        payload.reply_markup &&
        (desc.includes('BUTTON_') || desc.includes('button') || desc.includes('WebApp') || desc.includes('web_app'))
      ) {
        const urlPayload = { ...payload };
        const botUsername = process.env.BOT_USERNAME || 'Hdasebingo_bot';
        urlPayload.reply_markup = {
          inline_keyboard: [
            [
              {
                text: '🎮 አሁኑኑ ይጫወቱ • PLAY NOW',
                url: `https://t.me/${botUsername}?start=play`,
              },
            ],
          ],
        };
        const retryBtn = await fetch(`${base}/${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(urlPayload),
        });
        if (retryBtn.ok) {
          const retryBtnJson = (await retryBtn.json().catch(() => null)) as any;
          return { ok: true, messageIds: extractTelegramMessageIds(retryBtnJson) };
        }
      }

      // If Markdown parse failed (bad entity / formatting), retry without Markdown
      const hasAlbumMarkdown =
        Array.isArray(payload.media) && payload.media.some((m: any) => Boolean(m?.parse_mode));
      if (
        (payload.parse_mode || hasAlbumMarkdown) &&
        (desc.includes('parse') || desc.includes('entity') || desc.includes('can\'t parse'))
      ) {
        const plainPayload = { ...payload };
        delete plainPayload.parse_mode;
        if (Array.isArray(plainPayload.media)) {
          plainPayload.media = plainPayload.media.map((m: any) => {
            const copy = { ...m };
            delete copy.parse_mode;
            return copy;
          });
        }
        const retryR = await fetch(`${base}/${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(plainPayload),
        });
        if (retryR.ok) {
          const retryOkJson = (await retryR.json().catch(() => null)) as any;
          return { ok: true, messageIds: extractTelegramMessageIds(retryOkJson) };
        }
        const retryJson = (await retryR.json().catch(() => null)) as any;
        return { ok: false, error: retryJson?.description || retryR.statusText };
      }

      return { ok: false, error: desc };
    }

    const okJson = (await r.json().catch(() => null)) as any;
    return { ok: true, messageIds: extractTelegramMessageIds(okJson) };
  } catch (err: any) {
    return { ok: false, error: err.message };
  }
}

// Cache Telegram file_id for uploaded APK documents so broadcasts to thousands of users
// upload the binary ONCE and reuse the instant file_id afterwards.
const telegramDocumentFileIdCache = new Map<string, string>();

async function sendApkDocumentNative(
  base: string,
  chatId: string,
  apkUrl: string,
  filename: string,
  caption: string,
  replyMarkup?: any
): Promise<{ ok: boolean; error?: string; messageIds?: number[] }> {
  const cachedFileId = telegramDocumentFileIdCache.get(apkUrl);
  if (cachedFileId) {
    const byId = await sendTelegramRequest(base, 'sendDocument', {
      chat_id: chatId,
      document: cachedFileId,
      caption,
      parse_mode: 'Markdown',
      reply_markup: replyMarkup || undefined,
    });
    if (byId.ok) return byId;
    telegramDocumentFileIdCache.delete(apkUrl);
  }

  // Upload real binary via multipart/form-data so Telegram posts a native downloadable/installable APK card
  try {
    const dl = await fetch(apkUrl);
    if (!dl.ok) {
      return { ok: false, error: `Failed to fetch APK from storage (${dl.status})` };
    }
    const arrayBuf = await dl.arrayBuffer();
    // Telegram Bot API multipart upload limit is 50 MB
    if (arrayBuf.byteLength > 49 * 1024 * 1024) {
      return { ok: false, error: 'APK exceeds Telegram 50 MB direct upload limit' };
    }

    const safeName = (filename && filename.trim())
      ? (filename.toLowerCase().endsWith('.apk') ? filename.trim() : `${filename.trim()}.apk`)
      : 'HdaseBingo.apk';

    const buildForm = (withMarkdown: boolean) => {
      const form = new FormData();
      form.append('chat_id', chatId);
      form.append(
        'document',
        new Blob([arrayBuf], { type: 'application/vnd.android.package-archive' }),
        safeName
      );
      if (caption) form.append('caption', caption);
      if (withMarkdown && caption) form.append('parse_mode', 'Markdown');
      if (replyMarkup) form.append('reply_markup', JSON.stringify(replyMarkup));
      return form;
    };

    let resp = await fetch(`${base}/sendDocument`, { method: 'POST', body: buildForm(true) });
    let json = (await resp.json().catch(() => null)) as any;

    if (!resp.ok && String(json?.description || '').toLowerCase().includes('parse')) {
      resp = await fetch(`${base}/sendDocument`, { method: 'POST', body: buildForm(false) });
      json = (await resp.json().catch(() => null)) as any;
    }

    if (resp.ok && json?.ok) {
      const docFileId = json?.result?.document?.file_id;
      if (docFileId) {
        telegramDocumentFileIdCache.set(apkUrl, String(docFileId));
      }
      return { ok: true, messageIds: extractTelegramMessageIds(json) };
    }

    return { ok: false, error: json?.description || resp.statusText };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to upload APK to Telegram' };
  }
}

// ── Helper: send media / album / message to a user or channel ────────────────
export async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  body: string,
  mediaUrl?: string | null,
  mediaType?: string | null,
  replyMarkup?: any,
  mediaItems?: BroadcastMediaItem[]
): Promise<{ ok: boolean; error?: string; messageIds?: number[] }> {
  const base = `https://api.telegram.org/bot${botToken}`;

  const resolvedItems: BroadcastMediaItem[] =
    mediaItems && mediaItems.length > 0
      ? mediaItems
      : mediaUrl
      ? [{ url: mediaUrl, type: normalizeMediaItemType(mediaType) }]
      : [];

  const hasMedia = resolvedItems.length > 0;
  const isAlbum = resolvedItems.length > 1 && resolvedItems.every((m) => m.type === 'image');

  // Telegram photo/video caption limit is 1024 chars
  const isCaptionTooLong = hasMedia && body.length > 1020;
  const caption = isCaptionTooLong ? body.slice(0, 1017) + '...' : body;

  let result: { ok: boolean; error?: string; messageIds?: number[] };
  const allSentIds: number[] = [];

  if (isAlbum) {
    const albumMedia = resolvedItems.slice(0, MAX_BROADCAST_IMAGES).map((item, idx) => ({
      type: 'photo',
      media: item.url,
      ...(idx === 0 && caption ? { caption, parse_mode: 'Markdown' } : {}),
    }));

    result = await sendTelegramRequest(base, 'sendMediaGroup', {
      chat_id: chatId,
      media: albumMedia,
    });
    if (result.messageIds) allSentIds.push(...result.messageIds);

    // Telegram sendMediaGroup does not support inline_keyboard directly;
    // send a follow-up Play button (or full text if caption exceeded 1020 chars).
    if (result.ok && (isCaptionTooLong || replyMarkup)) {
      const followRes = await sendTelegramRequest(base, 'sendMessage', {
        chat_id: chatId,
        text: isCaptionTooLong ? body : '🎮 *አሁኑኑ ይጫወቱ • Tap below to play!*',
        parse_mode: 'Markdown',
        reply_markup: replyMarkup || undefined,
      });
      if (followRes.messageIds) allSentIds.push(...followRes.messageIds);
    }
    return { ...result, messageIds: allSentIds };
  }

  const primary = resolvedItems[0];
  if (primary && primary.type === 'file') {
    const apkCaption =
      (caption && caption.trim()) ||
      '📲 *የህዳሴ ቢንጎ ሞባይል አፕሊኬሽን*\n\nበፍጥነት እና ያለምንም መቆራረጥ ለመጫወት ከላይ ያለውን የ APK ፋይል በመጫን በቀጥታ ይጫኑ!';

    // Send as a REAL native Telegram APK document so tapping it downloads & installs directly in Android
    result = await sendApkDocumentNative(
      base,
      chatId,
      primary.url,
      primary.name || 'HdaseBingo.apk',
      apkCaption,
      replyMarkup
    );

    // Fallback ONLY if APK > 49 MB (Telegram Bot API limit)
    if (!result.ok) {
      const existingRows = Array.isArray(replyMarkup?.inline_keyboard) ? replyMarkup.inline_keyboard : [];
      const fallbackMarkup = {
        inline_keyboard: [[{ text: '📲 አሁን ጫን • Install App', url: primary.url }], ...existingRows],
      };
      result = await sendTelegramRequest(base, 'sendMessage', {
        chat_id: chatId,
        text: body?.trim() || apkCaption,
        parse_mode: 'Markdown',
        reply_markup: fallbackMarkup,
      });
    }
  } else if (primary && primary.type === 'video') {
    result = await sendTelegramRequest(base, 'sendVideo', {
      chat_id: chatId,
      video: primary.url,
      caption: caption || undefined,
      parse_mode: 'Markdown',
      supports_streaming: true,
      reply_markup: replyMarkup || undefined,
    });
  } else if (primary && primary.type === 'image') {
    result = await sendTelegramRequest(base, 'sendPhoto', {
      chat_id: chatId,
      photo: primary.url,
      caption: caption || undefined,
      parse_mode: 'Markdown',
      reply_markup: replyMarkup || undefined,
    });
  } else {
    result = await sendTelegramRequest(base, 'sendMessage', {
      chat_id: chatId,
      text: body,
      parse_mode: 'Markdown',
      reply_markup: replyMarkup || undefined,
    });
  }

  if (result.messageIds) allSentIds.push(...result.messageIds);

  // If caption was too long, send the full body as follow-up text message
  if (result.ok && isCaptionTooLong) {
    const followRes = await sendTelegramRequest(base, 'sendMessage', {
      chat_id: chatId,
      text: body,
      parse_mode: 'Markdown',
      reply_markup: replyMarkup || undefined,
    });
    if (followRes.messageIds) allSentIds.push(...followRes.messageIds);
  }

  return { ...result, messageIds: allSentIds };
}

// ── Core: broadcast a post to all eligible users and/or channel ───────────────
async function executeBroadcast(postId: string): Promise<void> {
  const { data: post } = await supabase
    .from('broadcast_posts')
    .select('*')
    .eq('id', postId)
    .single();

  if (!post) return;

  // Handle Home / Deposit Popup broadcasts (no Telegram delivery needed — activates immediately on target screen)
  if (isPopupTarget(post.send_to)) {
    const popupTarget: PopupTarget = post.send_to;
    const hydratedPopup = hydrateBroadcastPost(post);
    const imgItem = (hydratedPopup.media_items || []).find((m: BroadcastMediaItem) => m.type === 'image') || null;
    if (!imgItem?.url) {
      await supabase.from('broadcast_posts').update({
        status: 'failed',
        error_message: `${popupTarget === 'deposit' ? 'Deposit' : 'Home'} popup requires at least 1 image.`,
        updated_at: new Date().toISOString(),
      }).eq('id', postId);
      return;
    }
    const meta = await readHomePopupMetaMap();
    if (popupTarget === 'home') meta.activeId = postId;
    if (!meta.viewsById[postId]) meta.viewsById[postId] = 1;
    if (!meta.secondsById[postId]) meta.secondsById[postId] = 15;
    if (!meta.versionById[postId]) meta.versionById[postId] = String(Date.now());
    await saveHomePopupMetaMap(meta);

    await supabase.from('broadcast_posts').update({
      status: 'sent',
      sent_at: new Date().toISOString(),
      sent_count: 1,
      failed_count: 0,
      error_message: null,
      updated_at: new Date().toISOString(),
    }).eq('id', postId);
    invalidateHomePopupCache(popupTarget);
    console.log(`[Broadcast] ${popupTarget === 'deposit' ? 'Deposit' : 'Home'} Popup ${postId} activated`);
    return;
  }

  const botToken = process.env.BOT_TOKEN;
  if (!botToken) {
    await supabase.from('broadcast_posts').update({
      status: 'failed',
      error_message: 'BOT_TOKEN environment variable is not set on the server',
      updated_at: new Date().toISOString(),
    }).eq('id', postId);
    console.error('[Broadcast] BOT_TOKEN not set');
    return;
  }

  // Mark as sending
  await supabase.from('broadcast_posts').update({
    status: 'sending',
    updated_at: new Date().toISOString(),
  }).eq('id', postId);

  let sentCount = 0;
  let failedCount = 0;
  let lastError = '';
  const sentTargets: Array<[string, number]> = [];

  const hydrated = hydrateBroadcastPost(post);
  const mediaItems: BroadcastMediaItem[] = hydrated.media_items || [];
  const mediaUrl = hydrated.media_url || null;
  const mediaType = hydrated.media_type || null;

  const botUsername = process.env.BOT_USERNAME || 'Hdasebingo_bot';
  const miniAppUrl = process.env.MINI_APP_URL || 'https://hdasebingo-44kc.vercel.app';

  // 1. Channel button: Must use URL deep link (Telegram forbids web_app in channels)
  // When clicked, it opens the bot:
  // - If user hasn't started bot: Telegram prompts "START"
  // - When they click START: bot runs /start play and launches Mini App!
  // - If user has already started bot: opens the bot with the Mini App ready!
  const channelKeyboard = {
    inline_keyboard: [
      [
        {
          text: '🎮 አሁኑኑ ይጫወቱ • PLAY NOW',
          url: `https://t.me/${botUsername}?start=play`,
        },
      ],
    ],
  };

  // 2. Direct Bot User button: Opens Mini App directly in Telegram!
  const botUserKeyboard = {
    inline_keyboard: [
      [
        {
          text: '🎮 አሁኑኑ ይጫወቱ • PLAY NOW',
          web_app: { url: miniAppUrl },
        },
      ],
    ],
  };

  // Format message text: combine title + body
  const messageText = post.title && post.title.trim()
    ? `*${post.title.trim()}*\n\n${post.body.trim()}`
    : post.body.trim();

  // ── 1. Send to channel if requested ─────────────────────────────────────────
  const sendToChannel = post.send_to === 'channel' || post.send_to === 'both' || post.send_to === 'all_app';
  if (sendToChannel) {
    const channelId = await resolveChannelId(post.channel_id);
    console.log(`[Broadcast] Sending to Telegram channel: ${channelId} (post.id: ${postId})`);
    const res = await sendTelegramMessage(
      botToken,
      channelId,
      messageText,
      mediaUrl,
      mediaType,
      channelKeyboard,
      mediaItems
    );
    if (res.ok) {
      sentCount++;
      for (const mid of res.messageIds || []) {
        sentTargets.push([channelId, mid]);
      }
      console.log(`[Broadcast] ✅ Successfully posted to channel ${channelId}`);
    } else {
      failedCount++;
      let friendlyError = res.error || 'Failed to send to channel';
      if (
        friendlyError.includes('chat not found') ||
        friendlyError.includes('not a member') ||
        friendlyError.includes('administrator') ||
        friendlyError.includes('CHAT_ADMIN')
      ) {
        friendlyError = `Channel (${channelId}): Bot is not an Administrator in the channel. Please add your Telegram Bot as an Admin in ${channelId} with "Post Messages" permission.`;
      }
      lastError = friendlyError;
      console.warn(`[Broadcast] ❌ Channel error: ${friendlyError}`);
    }
  }

  // ── 2. Send to all users (excluding admins, workers, and inactive accounts) ──
  const sendToBot = post.send_to === 'bot' || post.send_to === 'both' || post.send_to === 'all_app';
  if (sendToBot) {
    let page = 0;
    const pageSize = 100;

    while (true) {
      const { data: users, error: uErr } = await supabase
        .from('users')
        .select('telegram_id, role, status')
        .range(page * pageSize, (page + 1) * pageSize - 1);

      if (uErr) {
        console.error('[Broadcast] Error fetching users page', page, uErr);
        if (!lastError) lastError = `DB error: ${uErr.message}`;
        break;
      }

      if (!users || users.length === 0) break;

      // Filter in JS: only regular players (not admin, not worker, not inactive)
      const eligible = users.filter((u: any) =>
        u.telegram_id &&
        u.role !== 'admin' &&
        u.role !== 'worker' &&
        u.status !== 'inactive'
      );

      for (const u of eligible) {
        await new Promise(r => setTimeout(r, 35)); // ~28 msg/sec Telegram rate limit
        const res = await sendTelegramMessage(
          botToken,
          u.telegram_id,
          messageText,
          mediaUrl,
          mediaType,
          botUserKeyboard,
          mediaItems
        );
        if (res.ok) {
          sentCount++;
          for (const mid of res.messageIds || []) {
            sentTargets.push([String(u.telegram_id), mid]);
          }
        } else {
          failedCount++;
          if (!lastError && res.error) lastError = res.error;
        }
      }

      if (users.length < pageSize) break;
      page++;
    }
  }

  // ── 3. Send native Firebase Push Notification to Capacitor Mobile App users ──
  const sendToApp = post.send_to === 'app' || post.send_to === 'all_app';
  if (sendToApp) {
    const firstImage = mediaItems.find((m) => m.type === 'image')?.url || null;
    const pushRes = await sendPushToAllAppUsers({
      title: post.title || 'Hdase Bingo',
      body: post.body || '',
      imageUrl: firstImage,
    });
    sentCount += pushRes.sent;
    failedCount += pushRes.failed;
    if (!lastError && pushRes.lastError && pushRes.sent === 0) {
      lastError = pushRes.lastError;
    }
    console.log(`[Broadcast] 🔔 Mobile App Push finished: sent=${pushRes.sent}, failed=${pushRes.failed}`);
  }

  const finalStatus = sentCount > 0 ? 'sent' : 'failed';

  // Persist sent Telegram chat_id/message_id pairs so Delete Everywhere removes them from channel & all users
  if (sentTargets.length > 0) {
    await saveBroadcastSentMessages(postId, sentTargets);
  }

  await supabase.from('broadcast_posts').update({
    status: finalStatus,
    sent_at: new Date().toISOString(),
    sent_count: sentCount,
    failed_count: failedCount,
    error_message: lastError || null,
    updated_at: new Date().toISOString(),
  }).eq('id', postId);

  console.log(`[Broadcast] Post ${postId} finished: status=${finalStatus}, sent=${sentCount}, failed=${failedCount}`);
  invalidateNewsCache();
}

// ── News Feed Cache (last 14 days for Bot & Capacitor App posts) ─────────────
const NEWS_RETENTION_DAYS = 14;
const NEWS_SEND_TO_TARGETS = ['bot', 'both', 'app', 'all_app'];
let newsFeedCache: { time: number; posts: any[] } | null = null;

function invalidateNewsCache() {
  newsFeedCache = null;
}

async function purgeExpiredBroadcastPosts() {
  try {
    const cutoffIso = new Date(Date.now() - NEWS_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
    // Only auto-clear Bot / Capacitor App posts older than 2 weeks.
    // Channel-only ('channel') group posts and Home/Deposit popups ('home', 'deposit') are kept as-is!
    let { data: expired, error } = await supabase
      .from('broadcast_posts')
      .select('id, media_url, media_key, media_type, media_items, send_to')
      .eq('status', 'sent')
      .in('send_to', NEWS_SEND_TO_TARGETS)
      .lt('sent_at', cutoffIso)
      .limit(100);

    if (error && error.message?.includes('media_items')) {
      const fb = await supabase
        .from('broadcast_posts')
        .select('id, media_url, media_key, media_type, send_to')
        .eq('status', 'sent')
        .in('send_to', NEWS_SEND_TO_TARGETS)
        .lt('sent_at', cutoffIso)
        .limit(100);
      expired = fb.data as any;
    }

    if (!expired || expired.length === 0) return;

    for (const row of expired) {
      const keys = collectMediaKeys(extractBroadcastMediaItems(row), row.media_key);
      for (const k of keys) {
        deleteFromR2(k).catch(() => {});
      }
      try {
        await supabase.from('settings').delete().eq('key', `${BROADCAST_TG_MSGS_PREFIX}${row.id}`);
      } catch {}
    }

    const ids = expired.map((r: any) => r.id);
    await supabase.from('broadcast_posts').delete().in('id', ids);
    invalidateNewsCache();
    console.log(`🧹 [Broadcast Cleanup] Purged ${ids.length} Bot/App post(s) older than ${NEWS_RETENTION_DAYS} days`);
  } catch (e) {
    console.warn('[Broadcast Cleanup] Error purging expired posts:', e);
  }
}

// ── Background scheduler ──────────────────────────────────────────────────────
let schedulerRunning = false;
export function startBroadcastScheduler() {
  if (schedulerRunning) return;
  schedulerRunning = true;

  // Run 2-week cleanup once shortly after startup, then every 6 hours
  setTimeout(() => { void purgeExpiredBroadcastPosts(); }, 15_000);
  setInterval(() => { void purgeExpiredBroadcastPosts(); }, 6 * 60 * 60 * 1000);

  setInterval(async () => {
    try {
      const { data: duePosts } = await supabase
        .from('broadcast_posts')
        .select('id')
        .eq('status', 'scheduled')
        .lte('scheduled_at', new Date().toISOString());

      if (!duePosts || duePosts.length === 0) return;

      for (const p of duePosts) {
        console.log(`[Broadcast] Scheduled post due: ${p.id}`);
        executeBroadcast(p.id).catch(e => console.error('[Broadcast Scheduler]', e));
      }
    } catch (e) {
      console.error('[Broadcast Scheduler]', e);
    }
  }, 30_000);

  console.log('📢 Broadcast scheduler running');
}

async function fetchPopupQueue(target: PopupTarget): Promise<HomePopupMeta[]> {
  const now = Date.now();
  const cached = popupCaches[target];
  if (cached && now - cached.time < 10000) {
    return cached.popups;
  }

  const meta = await readHomePopupMetaMap();
  let { data: rows, error: rowsErr } = await supabase
    .from('broadcast_posts')
    .select('id, media_url, media_key, media_type, media_items, send_to, status, sent_at, created_at, updated_at')
    .eq('send_to', target)
    .eq('status', 'sent')
    .order('created_at', { ascending: true })
    .limit(20);

  if (rowsErr && rowsErr.message?.includes('media_items')) {
    const fb = await supabase
      .from('broadcast_posts')
      .select('id, media_url, media_key, media_type, send_to, status, sent_at, created_at, updated_at')
      .eq('send_to', target)
      .eq('status', 'sent')
      .order('created_at', { ascending: true })
      .limit(20);
    rows = fb.data as any;
  }

  const popups: HomePopupMeta[] = [];
  for (const row of rows || []) {
    const hydrated = hydrateBroadcastPost(row);
    const imgItems = (hydrated.media_items || []).filter((m: BroadcastMediaItem) => m.type === 'image' && m.url);
    if (imgItems.length === 0) continue;
    const maxViews = normalizePopupMaxViews(meta.viewsById[row.id] ?? 1);
    const autoCloseSeconds = normalizePopupAutoCloseSeconds(meta.secondsById[row.id] ?? 15);
    // Use stored version (or stable created_at/id fallback) so editing an image never resets prior viewers
    const version = meta.versionById[row.id] || String(row.created_at || row.id);
    imgItems.forEach((imgItem: BroadcastMediaItem, idx: number) => {
      popups.push({
        id: imgItems.length === 1 ? row.id : `${row.id}_${idx}`,
        image_url: imgItem.url,
        max_views: maxViews,
        auto_close_seconds: autoCloseSeconds,
        version,
        active: true,
      });
    });
  }

  popupCaches[target] = { time: now, popups };
  return popups;
}

// ── GET /api/broadcast/news ── public lightweight feed of Bot & App posts (last 14 days) ──
router.get('/news', async (_req, res) => {
  try {
    const now = Date.now();
    if (newsFeedCache && now - newsFeedCache.time < 30_000) {
      res.json({
        posts: newsFeedCache.posts,
        total: newsFeedCache.posts.length,
        retention_days: NEWS_RETENTION_DAYS,
      });
      return;
    }

    const cutoffIso = new Date(now - NEWS_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
    let { data: rows, error } = await supabase
      .from('broadcast_posts')
      .select('id, title, body, media_url, media_key, media_type, media_items, send_to, sent_at, created_at')
      .eq('status', 'sent')
      .in('send_to', NEWS_SEND_TO_TARGETS)
      .gte('sent_at', cutoffIso)
      .order('sent_at', { ascending: false })
      .limit(50);

    if (error && error.message?.includes('media_items')) {
      const fb = await supabase
        .from('broadcast_posts')
        .select('id, title, body, media_url, media_key, media_type, send_to, sent_at, created_at')
        .eq('status', 'sent')
        .in('send_to', NEWS_SEND_TO_TARGETS)
        .gte('sent_at', cutoffIso)
        .order('sent_at', { ascending: false })
        .limit(50);
      rows = fb.data as any;
    }

    const posts = (rows || []).map((row: any) => {
      const h = hydrateBroadcastPost(row);
      return {
        id: h.id,
        title: h.title || '',
        body: h.body || '',
        media_url: h.media_url,
        media_type: h.media_type,
        media_items: (h.media_items || []).map((m: BroadcastMediaItem) => ({
          url: m.url,
          type: m.type,
          name: m.name || null,
        })),
        send_to: h.send_to,
        sent_at: h.sent_at || h.created_at,
        created_at: h.created_at,
      };
    });

    newsFeedCache = { time: now, posts };
    res.json({ posts, total: posts.length, retention_days: NEWS_RETENTION_DAYS });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to load news', posts: [], total: 0 });
  }
});

// ── GET /api/broadcast/home-popup ── public lightweight endpoint for sequential Home screen image popups ──
router.get('/home-popup', async (_req, res) => {
  try {
    const popups = await fetchPopupQueue('home');
    res.json({ popup: popups[0] || null, popups });
  } catch {
    res.json({ popup: null, popups: [] });
  }
});

// ── GET /api/broadcast/deposit-popup ── public lightweight endpoint for sequential Deposit screen image popups ──
router.get('/deposit-popup', async (_req, res) => {
  try {
    const popups = await fetchPopupQueue('deposit');
    res.json({ popup: popups[0] || null, popups });
  } catch {
    res.json({ popup: null, popups: [] });
  }
});

// ── POST /api/broadcast/push/register ── register Capacitor APK FCM device token ──
router.post('/push/register', async (req: AuthRequest, res) => {
  try {
    const { token, telegram_id, platform } = req.body || {};
    if (!token || typeof token !== 'string') {
      res.status(400).json({ error: 'token is required' });
      return;
    }
    const tid = telegram_id ? String(telegram_id) : (req.telegramUser?.id ? String(req.telegramUser.id) : null);
    const result = await registerFcmToken(token, tid, String(platform || 'android'));
    res.json({ success: true, total: result.total });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to register push token' });
  }
});

// ── GET /api/broadcast/push/stats ── admin check for registered Capacitor devices ──
router.get('/push/stats', validateTelegramAuth, requireAdmin, async (_req, res) => {
  try {
    const stats = await getFcmTokenStats();
    res.json(stats);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to load push stats' });
  }
});

// ── GET /api/broadcast/channel-default ────────────────────────────────────────
router.get('/channel-default', validateTelegramAuth, requireAdmin, async (_req, res) => {
  const channel = await resolveChannelId();
  res.json({ defaultChannel: channel || DEFAULT_CHANNEL });
});

// ── GET /api/broadcast ────────────────────────────────────────────────────────
router.get('/', validateTelegramAuth, requireAdmin, async (_req, res) => {
  const { data, error } = await supabase
    .from('broadcast_posts')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) { res.status(500).json({ error: error.message }); return; }
  const meta = await readHomePopupMetaMap();
  const posts = (data || []).map((row: any) => ({
    ...hydrateBroadcastPost(row),
    popup_max_views: isPopupTarget(row.send_to) ? normalizePopupMaxViews(meta.viewsById[row.id] ?? 1) : undefined,
    popup_auto_close_seconds: isPopupTarget(row.send_to) ? normalizePopupAutoCloseSeconds(meta.secondsById[row.id] ?? 15) : undefined,
    is_active_home_popup: isPopupTarget(row.send_to) && row.status === 'sent',
  }));
  res.json({ posts });
});

// ── POST /api/broadcast/presign ───────────────────────────────────────────────
router.post('/presign', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res) => {
  const { filename, contentType, fileSize } = req.body;
  if (!filename && !contentType) {
    res.status(400).json({ error: 'filename and contentType required' }); return;
  }

  const media = resolveAllowedMediaType(filename, contentType);
  if (!media) {
    res.status(400).json({ error: 'Only image, video, or APK files allowed' }); return;
  }

  if (fileSize !== undefined && fileSize !== null) {
    const numericSize = Number(fileSize);
    const maxBytes =
      media.kind === 'video'
        ? MAX_VIDEO_UPLOAD_BYTES
        : media.kind === 'file'
        ? MAX_FILE_UPLOAD_BYTES
        : MAX_IMAGE_UPLOAD_BYTES;
    if (Number.isFinite(numericSize) && numericSize > maxBytes) {
      res.status(400).json({
        error: `File is too large. Maximum allowed size is ${Math.round(maxBytes / (1024 * 1024))} MB.`,
      });
      return;
    }
  }

  const folder = media.kind === 'video' ? 'post-videos' : media.kind === 'file' ? 'post-files' : 'post-images';
  const key = `${folder}/${crypto.randomBytes(10).toString('hex')}.${media.ext}`;

  try {
    const uploadUrl = await getPresignedUploadUrl(key, media.contentType, 1800);
    const publicUrl = `${PUBLIC_URL}/${key}`;
    res.json({
      uploadUrl,
      publicUrl,
      key,
      mediaType: media.kind,
      resolvedContentType: media.contentType,
      maxImageBytes: MAX_IMAGE_UPLOAD_BYTES,
      maxVideoBytes: MAX_VIDEO_UPLOAD_BYTES,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/broadcast ───────────────────────────────────────────────────────
router.post('/', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res) => {
  const telegramId = req.telegramUser!.id.toString();
  const { title, body, send_to, channel_id, scheduled_at, popup_max_views, popup_auto_close_seconds } = req.body;

  const sendTo = ['bot', 'channel', 'both', 'app', 'all_app', 'home', 'deposit'].includes(send_to) ? send_to : 'bot';
  const isPopup = isPopupTarget(sendTo);
  const normalizedMedia = normalizeMediaInput(req.body);
  if ('error' in normalizedMedia) {
    res.status(400).json({ error: normalizedMedia.error }); return;
  }

  if (isPopup) {
    const hasImage = normalizedMedia.items.some((m) => m.type === 'image');
    if (!hasImage) {
      res.status(400).json({ error: `Please upload an image for the ${sendTo === 'deposit' ? 'Deposit' : 'Home'} Popup.` }); return;
    }
  } else if (!body || !body.trim()) {
    res.status(400).json({ error: 'Post body is required' }); return;
  }

  const status = scheduled_at ? 'scheduled' : 'draft';
  const resolvedChannel = (sendTo === 'channel' || sendTo === 'both' || sendTo === 'all_app')
    ? normalizeTelegramChannel(channel_id)
    : null;

  const baseRow = {
    title: title || '',
    body: body?.trim() || (isPopup ? (title?.trim() || (sendTo === 'deposit' ? 'Deposit Popup' : 'Home Popup')) : ''),
    media_url: normalizedMedia.media_url,
    media_key: normalizedMedia.media_key,
    media_type: normalizedMedia.media_type,
    send_to: sendTo,
    channel_id: resolvedChannel,
    status,
    scheduled_at: scheduled_at || null,
    created_by: telegramId,
  };

  let { data, error } = await supabase
    .from('broadcast_posts')
    .insert({ ...baseRow, media_items: normalizedMedia.items })
    .select()
    .single();

  if (error && error.message?.includes('media_items')) {
    const fallbackUrl =
      normalizedMedia.items.length > 1
        ? JSON.stringify({ __multi: true, items: normalizedMedia.items })
        : normalizedMedia.media_url;
    const fb = await supabase
      .from('broadcast_posts')
      .insert({ ...baseRow, media_url: fallbackUrl })
      .select()
      .single();
    data = fb.data;
    error = fb.error;
  }

  if (error) { res.status(500).json({ error: error.message }); return; }
  const maxViews = isPopup ? normalizePopupMaxViews(popup_max_views ?? 1) : undefined;
  const autoCloseSec = isPopup ? normalizePopupAutoCloseSeconds(popup_auto_close_seconds ?? 15) : undefined;
  if (isPopup && data?.id) {
    const meta = await readHomePopupMetaMap();
    meta.viewsById[data.id] = maxViews!;
    meta.secondsById[data.id] = autoCloseSec!;
    if (!meta.versionById[data.id]) {
      meta.versionById[data.id] = String(data.created_at || data.id);
    }
    await saveHomePopupMetaMap(meta);
  }
  res.json({ post: { ...hydrateBroadcastPost(data), popup_max_views: maxViews, popup_auto_close_seconds: autoCloseSec } });
});

// ── PUT /api/broadcast/:id ────────────────────────────────────────────────────
router.put('/:id', validateTelegramAuth, requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { title, body, send_to, channel_id, scheduled_at, popup_max_views, popup_auto_close_seconds } = req.body;

  let { data: existing, error: exErr } = await supabase
    .from('broadcast_posts')
    .select('status, send_to, media_url, media_key, media_type, media_items')
    .eq('id', id)
    .single();

  if (exErr && exErr.message?.includes('media_items')) {
    const fb = await supabase
      .from('broadcast_posts')
      .select('status, send_to, media_url, media_key, media_type')
      .eq('id', id)
      .single();
    existing = fb.data as any;
  }

  if (!existing) { res.status(404).json({ error: 'Post not found' }); return; }
  const isEditingExistingPopup = isPopupTarget(existing.send_to);
  if (existing.status === 'sending' || (existing.status === 'sent' && !isEditingExistingPopup)) {
    res.status(400).json({ error: 'Cannot edit a post that is already sent or sending' }); return;
  }

  const normalizedMedia = normalizeMediaInput(req.body);
  if ('error' in normalizedMedia) {
    res.status(400).json({ error: normalizedMedia.error }); return;
  }

  const prevItems = extractBroadcastMediaItems(existing);
  const oldKeys = collectMediaKeys(prevItems, existing.media_key);
  const nextKeys = new Set(collectMediaKeys(normalizedMedia.items));
  for (const oldKey of oldKeys) {
    if (!nextKeys.has(oldKey)) {
      deleteFromR2(oldKey).catch(() => {});
    }
  }

  const sendTo = ['bot', 'channel', 'both', 'app', 'all_app', 'home', 'deposit'].includes(send_to) ? send_to : 'bot';
  const isPopup = isPopupTarget(sendTo);
  if (isPopup && !normalizedMedia.items.some((m) => m.type === 'image')) {
    res.status(400).json({ error: `Please upload an image for the ${sendTo === 'deposit' ? 'Deposit' : 'Home'} Popup.` }); return;
  }
  // Keep status 'sent' when editing a live Home/Deposit popup so it stays active without re-triggering prior viewers
  const status = (existing.status === 'sent' && isPopup) ? 'sent' : (scheduled_at ? 'scheduled' : 'draft');
  const resolvedChannel = (sendTo === 'channel' || sendTo === 'both' || sendTo === 'all_app')
    ? normalizeTelegramChannel(channel_id)
    : null;

  const baseUpdate = {
    title: title || '',
    body: body?.trim() || (isPopup ? (title?.trim() || (sendTo === 'deposit' ? 'Deposit Popup' : 'Home Popup')) : ''),
    media_url: normalizedMedia.media_url,
    media_key: normalizedMedia.media_key,
    media_type: normalizedMedia.media_type,
    send_to: sendTo,
    channel_id: resolvedChannel,
    status,
    scheduled_at: scheduled_at || null,
    updated_at: new Date().toISOString(),
  };

  let { data, error } = await supabase
    .from('broadcast_posts')
    .update({ ...baseUpdate, media_items: normalizedMedia.items })
    .eq('id', id)
    .select()
    .single();

  if (error && error.message?.includes('media_items')) {
    const fallbackUrl =
      normalizedMedia.items.length > 1
        ? JSON.stringify({ __multi: true, items: normalizedMedia.items })
        : normalizedMedia.media_url;
    const fb = await supabase
      .from('broadcast_posts')
      .update({ ...baseUpdate, media_url: fallbackUrl })
      .eq('id', id)
      .select()
      .single();
    data = fb.data;
    error = fb.error;
  }

  if (error) { res.status(500).json({ error: error.message }); return; }
  const maxViews = isPopup ? normalizePopupMaxViews(popup_max_views ?? 1) : undefined;
  const autoCloseSec = isPopup ? normalizePopupAutoCloseSeconds(popup_auto_close_seconds ?? 15) : undefined;
  if (isPopup && data?.id) {
    const meta = await readHomePopupMetaMap();
    meta.viewsById[data.id] = maxViews!;
    meta.secondsById[data.id] = autoCloseSec!;
    if (!meta.versionById[data.id]) {
      meta.versionById[data.id] = String(data.created_at || data.id);
    }
    await saveHomePopupMetaMap(meta);
  }
  res.json({ post: { ...hydrateBroadcastPost(data), popup_max_views: maxViews, popup_auto_close_seconds: autoCloseSec } });
});

// ── DELETE /api/broadcast/:id ─────────────────────────────────────────────────
router.delete('/:id', validateTelegramAuth, requireAdmin, async (req, res) => {
  const { id } = req.params;
  let { data: existing, error: exErr } = await supabase
    .from('broadcast_posts')
    .select('media_url, media_key, media_type, media_items')
    .eq('id', id)
    .single();

  if (exErr && exErr.message?.includes('media_items')) {
    const fb = await supabase
      .from('broadcast_posts')
      .select('media_url, media_key, media_type')
      .eq('id', id)
      .single();
    existing = fb.data as any;
  }

  if (!existing) { res.status(404).json({ error: 'Not found' }); return; }

  const tgResult = await deleteBroadcastFromTelegram(id);

  const keys = collectMediaKeys(extractBroadcastMediaItems(existing), existing.media_key);
  for (const k of keys) {
    deleteFromR2(k).catch(() => {});
  }

  const { error } = await supabase.from('broadcast_posts').delete().eq('id', id);
  if (error) { res.status(500).json({ error: error.message }); return; }
  const meta = await readHomePopupMetaMap();
  if (meta.activeId === id || meta.viewsById[id] !== undefined) {
    if (meta.activeId === id) meta.activeId = null;
    delete meta.viewsById[id];
    delete meta.secondsById[id];
    delete meta.versionById[id];
    await saveHomePopupMetaMap(meta);
  }
  invalidateHomePopupCache();
  invalidateNewsCache();
  res.json({
    success: true,
    deleted_from_telegram: tgResult.deleted,
    failed_from_telegram: tgResult.failed,
  });
});

// ── POST /api/broadcast/:id/send ─────────────────────────────────────────────
router.post('/:id/send', validateTelegramAuth, requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { data: post } = await supabase.from('broadcast_posts').select('status').eq('id', id).single();
  if (!post) { res.status(404).json({ error: 'Post not found' }); return; }
  if (post.status === 'sending') { res.status(400).json({ error: 'Already sending' }); return; }
  if (post.status === 'sent') { res.status(400).json({ error: 'Already sent' }); return; }

  res.json({ success: true, message: 'Broadcast started' });
  executeBroadcast(id).catch(e => console.error('[Broadcast Send]', e));
});

export default router;
