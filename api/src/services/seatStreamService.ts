import { Response } from 'express';

export interface SeatDeltaPayload {
  g: string; // gameId
  s: number; // stake
  a?: number[]; // added seats
  r?: number[]; // removed seats
  u?: number; // unique_players
  p?: number; // prize_pool
}

const subscribersByStake = new Map<number, Set<Response>>();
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
    for (const set of subscribersByStake.values()) {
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

export function subscribeSeatStream(stake: number, res: Response): () => void {
  ensureHeartbeat();
  let set = subscribersByStake.get(stake);
  if (!set) {
    set = new Set<Response>();
    subscribersByStake.set(stake, set);
  }
  set.add(res);

  return () => {
    const s = subscribersByStake.get(stake);
    if (s) {
      s.delete(res);
      if (s.size === 0) subscribersByStake.delete(stake);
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

  const subs = subscribersByStake.get(payload.s);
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
