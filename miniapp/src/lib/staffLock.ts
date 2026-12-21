import { getAuthHeaders } from './api';

const API_URL = import.meta.env.VITE_API_URL || '/api';

export type StaffLockMode = 'password' | 'pin' | 'pattern' | 'phone';

export interface StaffLockConfig {
  lock_mode: StaffLockMode;
  has_password: boolean;
  has_pin: boolean;
  has_pattern: boolean;
  auto_lock_minutes: number;
  updated_at?: string | null;
}

const LOCKED_PREFIX = 'hdase_staff_locked_';
const CONFIG_PREFIX = 'hdase_staff_lock_cfg_';
const WEBAUTHN_CRED_PREFIX = 'hdase_staff_webauthn_cred_';
const LOCAL_VERIFIER_PREFIX = 'hdase_staff_local_ver_';

export function getPersistedStaffLocked(telegramId?: string | null): boolean {
  if (typeof window === 'undefined' || !telegramId) return false;
  try {
    return localStorage.getItem(`${LOCKED_PREFIX}${telegramId}`) === '1';
  } catch {
    return false;
  }
}

export function setPersistedStaffLocked(telegramId: string | undefined | null, locked: boolean): void {
  if (typeof window === 'undefined' || !telegramId) return;
  try {
    if (locked) localStorage.setItem(`${LOCKED_PREFIX}${telegramId}`, '1');
    else localStorage.removeItem(`${LOCKED_PREFIX}${telegramId}`);
  } catch {}
}

export function getCachedStaffLockConfig(telegramId?: string | null): StaffLockConfig | null {
  if (typeof window === 'undefined' || !telegramId) return null;
  try {
    const raw = localStorage.getItem(`${CONFIG_PREFIX}${telegramId}`);
    if (!raw) return null;
    return JSON.parse(raw) as StaffLockConfig;
  } catch {
    return null;
  }
}

export function setCachedStaffLockConfig(telegramId: string | undefined | null, cfg: StaffLockConfig | null): void {
  if (typeof window === 'undefined' || !telegramId) return;
  try {
    if (!cfg) localStorage.removeItem(`${CONFIG_PREFIX}${telegramId}`);
    else localStorage.setItem(`${CONFIG_PREFIX}${telegramId}`, JSON.stringify(cfg));
  } catch {}
}

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return '';
}

export async function cacheLocalStaffVerifier(
  telegramId: string,
  method: 'pin' | 'pattern',
  secret: string
): Promise<void> {
  try {
    const digest = await sha256Hex(`hdase_lock_v1:${telegramId}:${method}:${secret.trim()}`);
    if (digest) {
      localStorage.setItem(`${LOCAL_VERIFIER_PREFIX}${telegramId}_${method}`, digest);
    }
  } catch {}
}

export function clearLocalStaffVerifier(telegramId: string, method: 'pin' | 'pattern'): void {
  try {
    localStorage.removeItem(`${LOCAL_VERIFIER_PREFIX}${telegramId}_${method}`);
  } catch {}
}

async function verifyLocalStaffVerifier(
  telegramId: string,
  method: 'pin' | 'pattern',
  secret: string
): Promise<boolean> {
  try {
    const stored = localStorage.getItem(`${LOCAL_VERIFIER_PREFIX}${telegramId}_${method}`);
    if (!stored) return false;
    const digest = await sha256Hex(`hdase_lock_v1:${telegramId}:${method}:${secret.trim()}`);
    return Boolean(digest && digest === stored);
  } catch {
    return false;
  }
}

// ── Phone Native Screen Lock (WebAuthn Platform Authenticator: Phone Pattern / Fingerprint / Face) ──

function bufToBase64Url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToUint8(b64u: string): Uint8Array {
  const pad = '='.repeat((4 - (b64u.length % 4)) % 4);
  const b64 = (b64u + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function isPhoneBiometricSupported(): Promise<boolean> {
  try {
    if (typeof window === 'undefined' || !window.PublicKeyCredential) return false;
    if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function') {
      return false;
    }
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export function hasPhoneBiometricEnabled(telegramId?: string | null): boolean {
  if (typeof window === 'undefined' || !telegramId) return false;
  try {
    return Boolean(localStorage.getItem(`${WEBAUTHN_CRED_PREFIX}${telegramId}`));
  } catch {
    return false;
  }
}

export function disablePhoneBiometricLock(telegramId?: string | null): void {
  if (typeof window === 'undefined' || !telegramId) return;
  try {
    localStorage.removeItem(`${WEBAUTHN_CRED_PREFIX}${telegramId}`);
  } catch {}
}

export async function enablePhoneBiometricLock(
  telegramId: string,
  displayName: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const supported = await isPhoneBiometricSupported();
    if (!supported) {
      return {
        ok: false,
        error: 'Phone screen lock (fingerprint/pattern) is only supported inside Chrome / PWA browser on this device. Use 3x3 Pattern or PIN inside Telegram.',
      };
    }

    const challenge = new Uint8Array(32);
    crypto.getRandomValues(challenge);
    const userIdBytes = new TextEncoder().encode(`hdase_${telegramId}`);

    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: {
          name: 'Hdase Bingo Staff Lock',
          id: window.location.hostname,
        },
        user: {
          id: userIdBytes,
          name: String(telegramId),
          displayName: displayName || `Staff ${telegramId}`,
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        timeout: 60000,
      },
    })) as PublicKeyCredential | null;

    if (!cred) {
      return { ok: false, error: 'Phone lock registration was cancelled.' };
    }

    localStorage.setItem(`${WEBAUTHN_CRED_PREFIX}${telegramId}`, bufToBase64Url(cred.rawId));
    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error:
        err?.name === 'NotAllowedError'
          ? 'Phone lock verification was cancelled or blocked in this browser.'
          : err?.message || 'Could not enable phone lock on this device.',
    };
  }
}

export async function verifyPhoneBiometricLock(telegramId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const rawCredId = localStorage.getItem(`${WEBAUTHN_CRED_PREFIX}${telegramId}`);
    if (!rawCredId) {
      return { ok: false, error: 'Phone lock is not enabled on this device.' };
    }

    const challenge = new Uint8Array(32);
    crypto.getRandomValues(challenge);

    const credIdBytes = base64UrlToUint8(rawCredId);
    const credIdBuffer = credIdBytes.buffer.slice(
      credIdBytes.byteOffset,
      credIdBytes.byteOffset + credIdBytes.byteLength
    ) as ArrayBuffer;

    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: window.location.hostname,
        allowCredentials: [
          {
            type: 'public-key',
            id: credIdBuffer,
            transports: ['internal'],
          },
        ],
        userVerification: 'required',
        timeout: 60000,
      },
    });

    if (!assertion) {
      return { ok: false, error: 'Phone lock verification failed.' };
    }
    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error:
        err?.name === 'NotAllowedError'
          ? 'Phone unlock was cancelled. Try again or use PIN / Pattern / Password.'
          : err?.message || 'Phone lock unavailable here. Use PIN / Pattern / Password.',
    };
  }
}

// ── Backend Lock Config API Helpers ──────────────────────────────────────────

export async function fetchStaffLockConfig(telegramId?: string | null): Promise<StaffLockConfig | null> {
  try {
    const res = await fetch(`${API_URL}/auth/staff-lock`, {
      headers: getAuthHeaders(false),
    });
    if (!res.ok) return getCachedStaffLockConfig(telegramId);
    const data = await res.json();
    if (data?.config) {
      setCachedStaffLockConfig(telegramId, data.config);
      return data.config as StaffLockConfig;
    }
  } catch {}
  return getCachedStaffLockConfig(telegramId);
}

export async function saveStaffLockConfig(
  telegramId: string,
  payload: {
    lock_mode?: StaffLockMode;
    pin?: string;
    pattern?: string;
    clear_pin?: boolean;
    clear_pattern?: boolean;
    auto_lock_minutes?: number;
  }
): Promise<{ ok: boolean; config?: StaffLockConfig; error?: string }> {
  try {
    const res = await fetch(`${API_URL}/auth/staff-lock`, {
      method: 'PUT',
      headers: getAuthHeaders(true),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.error || 'Failed to save lock settings' };
    }
    if (payload.pin) await cacheLocalStaffVerifier(telegramId, 'pin', payload.pin);
    if (payload.pattern) await cacheLocalStaffVerifier(telegramId, 'pattern', payload.pattern);
    if (payload.clear_pin) clearLocalStaffVerifier(telegramId, 'pin');
    if (payload.clear_pattern) clearLocalStaffVerifier(telegramId, 'pattern');
    if (data.config) setCachedStaffLockConfig(telegramId, data.config);
    return { ok: true, config: data.config };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error' };
  }
}

export async function verifyStaffUnlockSecret(
  telegramId: string,
  method: 'password' | 'pin' | 'pattern',
  secret: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${API_URL}/auth/verify-unlock`, {
      method: 'POST',
      headers: getAuthHeaders(true),
      body: JSON.stringify({ method, secret }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) {
      if (method === 'pin' || method === 'pattern') {
        cacheLocalStaffVerifier(telegramId, method, secret).catch(() => {});
      }
      return { ok: true };
    }
    return { ok: false, error: data.error || 'Verification failed' };
  } catch {
    // Weak-connection fallback ONLY for locally cached PIN/Pattern verifier
    if (method === 'pin' || method === 'pattern') {
      const localMatch = await verifyLocalStaffVerifier(telegramId, method, secret);
      if (localMatch) return { ok: true };
    }
    return { ok: false, error: 'Connection weak. Please retry or check network.' };
  }
}
