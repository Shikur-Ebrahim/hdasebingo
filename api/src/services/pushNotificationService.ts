import fs from 'fs';
import path from 'path';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { supabase } from './supabase';

const FCM_TOKENS_KEY = 'fcm_tokens_store';

export interface StoredFcmToken {
  token: string;
  telegram_id: string | null;
  platform: string;
  updated_at: string;
}

let firebaseInitialized = false;
let firebaseInitAttempted = false;

function initFirebase(): boolean {
  if (firebaseInitialized) return true;
  if (firebaseInitAttempted) return false;
  firebaseInitAttempted = true;

  try {
    let serviceAccount: any = null;

    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
      serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    } else if (process.env.FIREBASE_SERVICE_ACCOUNT_PATH) {
      const p = path.resolve(process.env.FIREBASE_SERVICE_ACCOUNT_PATH);
      if (fs.existsSync(p)) {
        serviceAccount = JSON.parse(fs.readFileSync(p, 'utf8'));
      }
    } else {
      const candidates = [
        path.resolve(__dirname, '../../firebase-service-account.json'),
        path.resolve(process.cwd(), 'firebase-service-account.json'),
        path.resolve(process.cwd(), 'api/firebase-service-account.json'),
      ];
      for (const c of candidates) {
        if (fs.existsSync(c)) {
          serviceAccount = JSON.parse(fs.readFileSync(c, 'utf8'));
          break;
        }
      }
    }

    if (!serviceAccount) {
      console.warn('[FCM] No Firebase service account found (set FIREBASE_SERVICE_ACCOUNT_JSON or place api/firebase-service-account.json)');
      return false;
    }

    if (getApps().length === 0) {
      initializeApp({
        credential: cert(serviceAccount),
      });
    }
    firebaseInitialized = true;
    console.log('🔔 Firebase Admin SDK initialized for push notifications');
    return true;
  } catch (err: any) {
    console.error('[FCM] Failed to initialize Firebase Admin SDK:', err?.message || err);
    return false;
  }
}

async function readStoredTokens(): Promise<StoredFcmToken[]> {
  try {
    const { data } = await supabase
      .from('settings')
      .select('value')
      .eq('key', FCM_TOKENS_KEY)
      .maybeSingle();
    if (!data?.value) return [];
    const parsed = JSON.parse(data.value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeStoredTokens(tokens: StoredFcmToken[]): Promise<void> {
  await supabase.from('settings').upsert({
    key: FCM_TOKENS_KEY,
    value: JSON.stringify(tokens),
    updated_at: new Date().toISOString(),
  });
}

export async function registerFcmToken(
  token: string,
  telegramId?: string | null,
  platform = 'android'
): Promise<{ total: number }> {
  const cleanToken = String(token || '').trim();
  if (!cleanToken || cleanToken.length < 20) {
    throw new Error('Invalid FCM token');
  }

  const list = await readStoredTokens();
  const existingIdx = list.findIndex((t) => t.token === cleanToken);
  const entry: StoredFcmToken = {
    token: cleanToken,
    telegram_id: telegramId ? String(telegramId) : (existingIdx >= 0 ? list[existingIdx].telegram_id : null),
    platform: String(platform || 'android'),
    updated_at: new Date().toISOString(),
  };

  if (existingIdx >= 0) {
    list[existingIdx] = entry;
  } else {
    list.push(entry);
  }

  // Keep most recent 20,000 device tokens
  const trimmed = list.length > 20000 ? list.slice(list.length - 20000) : list;
  await writeStoredTokens(trimmed);
  return { total: trimmed.length };
}

export async function getFcmTokenStats(): Promise<{ total: number; configured: boolean }> {
  const list = await readStoredTokens();
  return {
    total: list.length,
    configured: initFirebase(),
  };
}

export async function sendPushToAllAppUsers(payload: {
  title?: string;
  body: string;
  imageUrl?: string | null;
}): Promise<{ sent: number; failed: number; lastError: string }> {
  if (!initFirebase()) {
    return {
      sent: 0,
      failed: 0,
      lastError: 'Firebase Admin SDK is not configured on the server (missing FIREBASE_SERVICE_ACCOUNT_JSON).',
    };
  }

  const stored = await readStoredTokens();
  if (stored.length === 0) {
    return {
      sent: 0,
      failed: 0,
      lastError: 'No Capacitor mobile app devices registered for push notifications yet.',
    };
  }

  const cleanTitle = (payload.title && payload.title.trim()) || 'Hdase Bingo';
  // Strip Telegram Markdown symbols (* and _) for clean mobile notification banner text
  const cleanBody = String(payload.body || '')
    .replace(/[*_]/g, '')
    .trim()
    .slice(0, 1000);

  const tokens = stored.map((s) => s.token);
  const invalidTokens = new Set<string>();
  let sent = 0;
  let failed = 0;
  let lastError = '';

  const BATCH_SIZE = 500;
  for (let i = 0; i < tokens.length; i += BATCH_SIZE) {
    const batch = tokens.slice(i, i + BATCH_SIZE);
    try {
      const resp = await getMessaging().sendEachForMulticast({
        tokens: batch,
        notification: {
          title: cleanTitle,
          body: cleanBody,
          ...(payload.imageUrl ? { imageUrl: payload.imageUrl } : {}),
        },
        android: {
          priority: 'high',
          notification: {
            channelId: 'hdase_bingo_alerts',
            sound: 'default',
            ...(payload.imageUrl ? { imageUrl: payload.imageUrl } : {}),
          },
        },
        data: {
          source: 'hdase_broadcast',
        },
      });

      sent += resp.successCount;
      failed += resp.failureCount;

      resp.responses.forEach((r: { success: boolean; error?: { code?: string; message?: string } }, idx: number) => {
        if (!r.success) {
          const code = r.error?.code || '';
          if (
            code === 'messaging/registration-token-not-registered' ||
            code === 'messaging/invalid-registration-token'
          ) {
            invalidTokens.add(batch[idx]);
          }
          if (!lastError && r.error?.message) {
            lastError = r.error.message;
          }
        }
      });
    } catch (err: any) {
      failed += batch.length;
      if (!lastError) lastError = err?.message || 'FCM multicast send failed';
    }
  }

  // Prune uninstalled/invalid device tokens automatically
  if (invalidTokens.size > 0) {
    const remaining = stored.filter((s) => !invalidTokens.has(s.token));
    await writeStoredTokens(remaining);
  }

  return { sent, failed, lastError };
}

/**
 * Send targeted FCM push notifications ONLY to Capacitor devices logged into specific Telegram IDs
 * (e.g., Admins or scheduled/assigned Workers — mirrors Telegram bot alerts!).
 */
export async function sendPushToTelegramIds(
  telegramIds: string[],
  payload: {
    title: string;
    body: string;
    imageUrl?: string | null;
    source?: string;
  }
): Promise<{ sent: number; failed: number; lastError: string }> {
  if (!initFirebase()) {
    return { sent: 0, failed: 0, lastError: 'Firebase Admin SDK is not configured.' };
  }

  const targetSet = new Set(
    (telegramIds || []).map((id) => String(id || '').trim()).filter(Boolean)
  );
  if (targetSet.size === 0) {
    return { sent: 0, failed: 0, lastError: 'No target telegram_ids provided.' };
  }

  const stored = await readStoredTokens();
  const matched = stored.filter(
    (s) => s.telegram_id && targetSet.has(String(s.telegram_id).trim())
  );
  if (matched.length === 0) {
    return { sent: 0, failed: 0, lastError: 'No registered Capacitor devices for target accounts.' };
  }

  const cleanTitle = (payload.title && payload.title.trim()) || 'Hdase Bingo';
  const cleanBody = String(payload.body || '')
    .replace(/<[^>]+>/g, '')
    .replace(/[*_]/g, '')
    .trim()
    .slice(0, 1000);

  const tokens = matched.map((s) => s.token);
  const invalidTokens = new Set<string>();
  let sent = 0;
  let failed = 0;
  let lastError = '';

  const BATCH_SIZE = 500;
  for (let i = 0; i < tokens.length; i += BATCH_SIZE) {
    const batch = tokens.slice(i, i + BATCH_SIZE);
    try {
      const resp = await getMessaging().sendEachForMulticast({
        tokens: batch,
        notification: {
          title: cleanTitle,
          body: cleanBody,
          ...(payload.imageUrl ? { imageUrl: payload.imageUrl } : {}),
        },
        android: {
          priority: 'high',
          notification: {
            channelId: 'hdase_bingo_alerts',
            sound: 'default',
            ...(payload.imageUrl ? { imageUrl: payload.imageUrl } : {}),
          },
        },
        data: {
          source: payload.source || 'hdase_staff_alert',
        },
      });
      sent += resp.successCount;
      failed += resp.failureCount;
      resp.responses.forEach((r: { success: boolean; error?: { code?: string; message?: string } }, idx: number) => {
        if (!r.success) {
          const code = r.error?.code || '';
          if (
            code === 'messaging/registration-token-not-registered' ||
            code === 'messaging/invalid-registration-token'
          ) {
            invalidTokens.add(batch[idx]);
          }
          if (!lastError && r.error?.message) lastError = r.error.message;
        }
      });
    } catch (err: any) {
      failed += batch.length;
      if (!lastError) lastError = err?.message || 'FCM targeted send failed';
    }
  }

  if (invalidTokens.size > 0) {
    const remaining = stored.filter((s) => !invalidTokens.has(s.token));
    await writeStoredTokens(remaining);
  }

  return { sent, failed, lastError };
}
