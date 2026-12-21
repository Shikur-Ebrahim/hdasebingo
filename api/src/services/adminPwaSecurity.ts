import crypto from 'crypto';
import { supabase } from './supabase';

export const ADMIN_PWA_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days persistent PWA session (protected by Screen Lock + Single-Device Lock)

export interface AdminPwaDeviceRecord {
  telegram_id: string;
  device_id: string;
  device_name: string;
  bound_at: string;
  session_id: string;
  session_started_at: string;
  session_expires_at: number;
  last_active_at: string;
}

const SETTINGS_PREFIX = 'admin_pwa_device_';

// Serialize per-admin device operations to prevent race conditions during simultaneous logins/revocations
const adminLocks = new Map<string, Promise<void>>();
async function withAdminDeviceLock<T>(telegramId: string, fn: () => Promise<T>): Promise<T> {
  const key = String(telegramId);
  const prev = adminLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  adminLocks.set(key, prev.then(() => next, () => next));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (adminLocks.get(key) === next) {
      adminLocks.delete(key);
    }
  }
}

export async function readAdminPwaDeviceRecord(telegramId: string): Promise<AdminPwaDeviceRecord | null> {
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('value')
      .eq('key', `${SETTINGS_PREFIX}${telegramId}`)
      .maybeSingle();

    if (error || !data?.value) return null;
    const parsed = JSON.parse(data.value);
    if (!parsed || !parsed.device_id) return null;
    return parsed as AdminPwaDeviceRecord;
  } catch {
    return null;
  }
}

async function writeAdminPwaDeviceRecord(telegramId: string, record: AdminPwaDeviceRecord | null): Promise<void> {
  const key = `${SETTINGS_PREFIX}${telegramId}`;
  if (!record) {
    await supabase.from('settings').delete().eq('key', key);
    return;
  }
  await supabase.from('settings').upsert({
    key,
    value: JSON.stringify(record),
    updated_at: new Date().toISOString(),
  });
}

/**
 * Single-device lock & persistent session binding for Admin PWA login:
 * - First device binds cleanly.
 * - Any DIFFERENT device is rejected with 403 until Admin removes the bound device from Telegram Admin Settings.
 * - Replaced 5-minute auto-logout with on-demand & configurable Screen Lock (PIN / Pattern / Phone Lock / Password).
 */
export async function validateOrBindAdminPwaLogin(params: {
  telegramId: string;
  deviceId?: string | null;
  deviceName?: string | null;
}): Promise<{ ok: true; record: AdminPwaDeviceRecord } | { ok: false; status: number; error: string }> {
  const telegramId = String(params.telegramId).trim();
  const cleanDeviceId = String(params.deviceId || '').trim();
  const cleanDeviceName = String(params.deviceName || 'Browser Device').trim().slice(0, 80) || 'Browser Device';

  if (!cleanDeviceId || cleanDeviceId.length < 6) {
    return {
      ok: false,
      status: 400,
      error: 'Device verification missing. Please reload the page and try again.',
    };
  }

  return withAdminDeviceLock(telegramId, async () => {
    const existing = await readAdminPwaDeviceRecord(telegramId);

    if (existing && existing.device_id && existing.device_id !== cleanDeviceId) {
      return {
        ok: false,
        status: 403,
        error: `Security Lock: Admin PWA is bound to another device (${existing.device_name}). To allow a new device, open Hdase Bingo inside Telegram → Admin Settings and remove the bound device first.`,
      };
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const nextRecord: AdminPwaDeviceRecord = {
      telegram_id: telegramId,
      device_id: cleanDeviceId,
      device_name: cleanDeviceName,
      bound_at: existing?.bound_at || nowIso,
      session_id: crypto.randomUUID(),
      session_started_at: nowIso,
      session_expires_at: nowMs + ADMIN_PWA_SESSION_TTL_MS,
      last_active_at: nowIso,
    };

    await writeAdminPwaDeviceRecord(telegramId, nextRecord);
    return { ok: true, record: nextRecord };
  });
}

/**
 * Verifies an Admin PWA token payload against the server's bound device & 5-minute session limit.
 */
export async function verifyAdminPwaSession(
  telegramId: string,
  tokenPayload: { device_id?: string; session_id?: string; exp?: number },
  headerDeviceId?: string | null
): Promise<{ valid: true; record: AdminPwaDeviceRecord } | { valid: false; reason: string }> {
  const cleanTid = String(telegramId).trim();
  const record = await readAdminPwaDeviceRecord(cleanTid);

  if (!record) {
    return {
      valid: false,
      reason: 'This PWA device was removed from Telegram Admin Settings. Please sign in again.',
    };
  }

  if (!tokenPayload.device_id || tokenPayload.device_id !== record.device_id) {
    return {
      valid: false,
      reason: 'Admin PWA access is locked to another device.',
    };
  }

  if (headerDeviceId && String(headerDeviceId).trim() !== record.device_id) {
    return {
      valid: false,
      reason: 'Device mismatch detected. Signed out for Admin security.',
    };
  }

  if (!tokenPayload.session_id || tokenPayload.session_id !== record.session_id) {
    return {
      valid: false,
      reason: 'Admin PWA session replaced or invalidated. Please log in again.',
    };
  }

  const startedAtMs = record.session_started_at ? new Date(record.session_started_at).getTime() : 0;
  const effectiveExpiresAt = Math.max(
    Number(record.session_expires_at || 0),
    startedAtMs > 0 ? startedAtMs + ADMIN_PWA_SESSION_TTL_MS : 0
  );
  if (effectiveExpiresAt > 0 && Date.now() >= effectiveExpiresAt) {
    return {
      valid: false,
      reason: 'Admin PWA session expired. Please log in again.',
    };
  }

  return { valid: true, record };
}

export async function getAdminPwaDeviceStatus(telegramId: string) {
  const record = await readAdminPwaDeviceRecord(String(telegramId));
  if (!record) {
    return {
      bound: false,
      device_name: null,
      device_id_masked: null,
      bound_at: null,
      session_active: false,
      session_expires_at: null,
      remaining_ms: 0,
    };
  }

  const remainingMs = Math.max(0, Number(record.session_expires_at || 0) - Date.now());
  const rawId = record.device_id;
  const masked =
    rawId.length > 8 ? `${rawId.slice(0, 4)}••••${rawId.slice(-4)}` : rawId;

  return {
    bound: true,
    device_name: record.device_name,
    device_id_masked: masked,
    bound_at: record.bound_at,
    session_started_at: record.session_started_at,
    session_expires_at: record.session_expires_at,
    session_active: remainingMs > 0,
    remaining_ms: remainingMs,
  };
}

export async function revokeAdminPwaDevice(telegramId: string): Promise<void> {
  const cleanTid = String(telegramId).trim();
  await withAdminDeviceLock(cleanTid, async () => {
    await writeAdminPwaDeviceRecord(cleanTid, null);
  });
}

// ── Staff (Admin & Worker) Screen Lock Settings (Pattern / PIN / Password / Phone) ──

export type StaffLockMode = 'password' | 'pin' | 'pattern' | 'phone';

export interface StaffLockRecord {
  telegram_id: string;
  lock_mode: StaffLockMode;
  pin_hash: string | null;
  pattern_hash: string | null;
  auto_lock_minutes: number;
  updated_at: string;
}

const STAFF_LOCK_PREFIX = 'staff_lock_';

export async function readStaffLockRecord(telegramId: string): Promise<StaffLockRecord | null> {
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('value')
      .eq('key', `${STAFF_LOCK_PREFIX}${String(telegramId).trim()}`)
      .maybeSingle();

    if (error || !data?.value) return null;
    const parsed = JSON.parse(data.value);
    if (!parsed) return null;
    const allowedModes: StaffLockMode[] = ['password', 'pin', 'pattern', 'phone'];
    const lockMode: StaffLockMode = allowedModes.includes(parsed.lock_mode) ? parsed.lock_mode : 'password';
    return {
      telegram_id: String(telegramId).trim(),
      lock_mode: lockMode,
      pin_hash: typeof parsed.pin_hash === 'string' && parsed.pin_hash ? parsed.pin_hash : null,
      pattern_hash: typeof parsed.pattern_hash === 'string' && parsed.pattern_hash ? parsed.pattern_hash : null,
      auto_lock_minutes: Number.isFinite(Number(parsed.auto_lock_minutes))
        ? Math.max(0, Math.min(120, Math.floor(Number(parsed.auto_lock_minutes))))
        : 0,
      updated_at: parsed.updated_at || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function writeStaffLockRecord(telegramId: string, record: StaffLockRecord): Promise<void> {
  const cleanTid = String(telegramId).trim();
  const key = `${STAFF_LOCK_PREFIX}${cleanTid}`;
  await supabase.from('settings').upsert({
    key,
    value: JSON.stringify(record),
    updated_at: new Date().toISOString(),
  });
}

export async function getPublicStaffLockConfig(telegramId: string, hasPassword: boolean) {
  const rec = await readStaffLockRecord(telegramId);
  const hasPin = Boolean(rec?.pin_hash);
  const hasPattern = Boolean(rec?.pattern_hash);
  let lockMode: StaffLockMode = rec?.lock_mode || 'password';
  if (lockMode === 'pin' && !hasPin) lockMode = hasPassword ? 'password' : 'pin';
  if (lockMode === 'pattern' && !hasPattern) lockMode = hasPassword ? 'password' : 'pattern';

  return {
    lock_mode: lockMode,
    has_password: Boolean(hasPassword),
    has_pin: hasPin,
    has_pattern: hasPattern,
    auto_lock_minutes: rec?.auto_lock_minutes || 0,
    updated_at: rec?.updated_at || null,
  };
}
