import { getInitData } from './telegram';

const BASE = import.meta.env.VITE_API_URL || 'http://localhost:3002/api';
const DEVICE_ID_KEY = 'hdase_device_id';

export function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'server-ssr';
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id || id.length < 8) {
      id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `dev_${crypto.randomUUID()}`
          : `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return 'dev_fallback_session';
  }
}

export function getFriendlyDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent || '';
  let os = 'Device';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'Mac';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  return `${browser} on ${os}`;
}

export function getAuthHeaders(includeJsonContentType = true): Record<string, string> {
  const pwaToken =
    typeof window !== 'undefined'
      ? localStorage.getItem('hdase_pwa_token') || localStorage.getItem('pwa_token')
      : null;
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  const initData = getInitData();
  if (initData) {
    headers['x-telegram-init-data'] = initData;
  }
  if (pwaToken) {
    headers['x-pwa-token'] = pwaToken;
    headers['x-pwa-auth'] = pwaToken;
    headers['Authorization'] = `Bearer ${pwaToken}`;
    headers['x-device-id'] = getOrCreateDeviceId();
  }
  return headers;
}

async function req<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      ...getAuthHeaders(true),
      ...opts.headers,
    },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data as T;
}

export const api = {
  verify: () => req('/auth/verify', { method: 'POST' }),
  getRoom: (code: string) => req<{ room: any; players: any[]; calledNumbers: number[] }>(`/game/room/${code}`),
  getMyCard: (code: string) => req<{ player: any }>(`/game/room/${code}/mycard`),
  markCell: (code: string, row: number, col: number) =>
    req<{ success: boolean; markedCells: boolean[][] }>(`/game/room/${code}/mark`, { method: 'POST', body: JSON.stringify({ row, col }) }),
  claimBingo: (code: string) => req<{ success: boolean; winner: string }>(`/game/room/${code}/bingo`, { method: 'POST' }),
  leaderboard: () => req<{ leaderboard: any[] }>('/game/leaderboard'),
  profile: () => req<{ player: any }>('/player/profile'),
  history: () => req<{ history: any[] }>('/player/history'),
};
