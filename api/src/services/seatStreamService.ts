import { Response } from 'express';

export interface SeatDeltaPayload {
  g: string; // gameId
  s: number; // stake
  roomId?: string; // room isolation key (HDASE BINGO vs HDASE 100)
  a?: number[]; // added seats
  r?: number[]; // removed seats
  u?: number; // unique_players
  p?: number; // prize_pool
}

const DEFAULT_OFFICIAL_ROOM_ID = 'd7c9114a-e112-426f-8f9b-13c00050279c';
const subscribersByRoomStake = new Map<string, Set<Response>>();
function streamKey(roomId: string | undefined, stake: number): string {
  return `${roomId || DEFAULT_OFFICIAL_ROOM_ID}:${stake}`;
}
const latestSnapshotByGame = new Map<
  string,
  {
    stake: number;
    taken: Set<number>;
    uniquePlayers: number;
    prizePool: number;
    updatedAt: number;
  }
>();

let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

function ensureHeartbeat() {
  if (heartbeatTimer) return;
  heartbeatTimer = setInterval(() => {
    for (const set of subscribersByRoomStake.values()) {
      for (const res of set) {
        try {
          res.write(':hb\n\n');
        } catch {
          set.delete(res);
        }
      }
    }
  }, 20000);
  if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();
}

export function subscribeSeatStream(roomId: string, stake: number, res: Response): () => void {
  ensureHeartbeat();
  const key = streamKey(roomId, stake);
  let set = subscribersByRoomStake.get(key);
  if (!set) {
    set = new Set<Response>();
    subscribersByRoomStake.set(key, set);
  }
  set.add(res);

  return () => {
    const s = subscribersByRoomStake.get(key);
    if (s) {
      s.delete(res);
      if (s.size === 0) subscribersByRoomStake.delete(key);
    }
  };
}

export function syncGameSeatMemory(
  gameId: string,
  stake: number,
  takenSeats: number[],
  uniquePlayers: number,
  prizePool: number
) {
  latestSnapshotByGame.set(gameId, {
    stake,
    taken: new Set(takenSeats),
    uniquePlayers,
    prizePool,
    updatedAt: Date.now(),
  });
  if (latestSnapshotByGame.size > 32) {
    const oldest = latestSnapshotByGame.keys().next().value;
    if (oldest) latestSnapshotByGame.delete(oldest);
  }
}

export function getGameSeatMemory(gameId: string) {
  const entry = latestSnapshotByGame.get(gameId);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > 15000) return null;
  return entry;
}

export function clearGameSeatMemory(gameId?: string) {
  if (gameId) latestSnapshotByGame.delete(gameId);
  else latestSnapshotByGame.clear();
}

export function emitSeatDelta(payload: SeatDeltaPayload) {
  const mem = latestSnapshotByGame.get(payload.g);
  if (mem) {
    if (Array.isArray(payload.a)) {
      for (const n of payload.a) mem.taken.add(n);
    }
    if (Array.isArray(payload.r)) {
      for (const n of payload.r) mem.taken.delete(n);
    }
    if (payload.u !== undefined) mem.uniquePlayers = payload.u;
    if (payload.p !== undefined) mem.prizePool = payload.p;
    mem.updatedAt = Date.now();
  }

  const key = streamKey(payload.roomId, payload.s);
  const subs = subscribersByRoomStake.get(key);
  if (!subs || subs.size === 0) return;

  const line = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of subs) {
    try {
      res.write(line);
    } catch {
      subs.delete(res);
    }
  }
}
