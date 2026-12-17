import { getInitData } from './telegram';

const BASE = import.meta.env.VITE_API_URL || 'http://localhost:3002/api';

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
