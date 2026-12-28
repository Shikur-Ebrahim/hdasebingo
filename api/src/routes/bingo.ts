import { Router } from 'express';
import { AuthRequest, validateTelegramAuth, optionalTelegramAuth } from '../middleware/auth';
import { supabase } from '../services/supabase';
import { generateBingoCard, getFixedCartelaMatrix, checkBingo, engine, HDASE_OFFICIAL_ROOM_ID, getRoomMaxCartelas, resolveOfficialRoomId } from '../services/BingoEngine';
import { systemPlayerService } from '../services/systemPlayerService';
import { targetedWinnerService } from '../services/targetedWinnerService';
import { getSettings } from './adminSettings';
import { fetchAllPaginatedRows } from '../services/financialAuditService';
import {
  subscribeSeatStream,
  syncGameSeatMemory,
  getGameSeatMemory,
  emitSeatDelta,
} from '../services/seatStreamService';

const router = Router();

// In-memory caches for fast, sub-millisecond responses under 500-bot games & heavy polling
let poolsCache: { [key: string]: { time: number; pools: any[] } } = {};
const currentPlayersSnapshotCache = new Map<string, { time: number; rows: any[] }>();

interface CurrentSharedSnapshot {
  time: number;
  game: any | null;
  taken_cartelas: number[];
  unique_players: number;
  byUserCartelas: Map<string, Array<{ cartela_number: number; card_matrix: number[][] }>>;
  cartela_matrices?: Record<number, number[][]>;
  cartela_players?: Record<number, { first_name?: string; is_system?: boolean; is_waiter?: boolean }>;
  recentFinished: any | null;
  finishedWinnerSet: Set<string>;
  finishedParticipantSet: Set<string> | null;
  room_stakes: Array<{ stake: number; status: string; prize_pool: number; total_players: number }>;
  max_players: number;
  max_cartelas_per_user: number;
}

const currentEndpointCache = new Map<string, CurrentSharedSnapshot>();
const inFlightCurrentSnapshot = new Map<string, Promise<CurrentSharedSnapshot>>();
const finishedParticipantsCache = new Map<string, { time: number; set: Set<string> }>();
let cacheEpoch = 0;

export function invalidatePoolsCache(gameId?: string) {
  cacheEpoch += 1;
  poolsCache = {};
  currentEndpointCache.clear();
  if (gameId) {
    currentPlayersSnapshotCache.delete(`${gameId}:0`);
    currentPlayersSnapshotCache.delete(`${gameId}:1`);
  } else {
    currentPlayersSnapshotCache.clear();
  }
}

// User-level async mutex to prevent concurrent financial / cartela race conditions
const userMutexes = new Map<string, Promise<void>>();

async function runWithUserLock<T>(userId: string, task: () => Promise<T>): Promise<T> {
  const currentLock = userMutexes.get(userId) || Promise.resolve();
  let releaseLock!: () => void;
  const newLock = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });
  userMutexes.set(userId, currentLock.then(() => newLock, () => newLock));

  await currentLock;
  try {
    return await task();
  } finally {
    releaseLock();
    if (userMutexes.get(userId) === newLock) {
      userMutexes.delete(userId);
    }
  }
}

// ── GET /api/bingo/pools ── server-side unique player count (supports Official HDASE BINGO & HDASE 100) ──
router.get('/pools', async (req, res) => {
  const roomId = resolveOfficialRoomId(req.query.room || req.query.room_id || req.query.roomId);
  const cacheKey = roomId;
  const now = Date.now();

  // Return cached result if under 4000ms old to reduce Supabase CPU while keeping lobby pools live
  if (poolsCache[cacheKey] && (now - poolsCache[cacheKey].time) < 4000) {
    res.json({ pools: poolsCache[cacheKey].pools, server_time: new Date().toISOString() });
    return;
  }

  const { data: games } = await supabase
    .from('bingo_games')
    .select('id, stake, prize_pool, total_players, start_at, status, room_id, created_at')
    .eq('room_id', roomId)
    .in('status', ['waiting', 'calling'])
    .order('created_at', { ascending: false });

  if (!games || games.length === 0) {
    poolsCache[cacheKey] = { time: now, pools: [] };
    res.json({ pools: [], server_time: new Date().toISOString() });
    return;
  }

  // Deduplicate by stake: keep the primary active game per stake
  // Priority: 'calling' game wins over 'waiting' game; otherwise newer created_at wins
  const stakeMap = new Map<number, any>();
  for (const g of games) {
    const s = Number(g.stake);
    if (!stakeMap.has(s)) {
      stakeMap.set(s, g);
    } else {
      const existing = stakeMap.get(s);
      if (existing.status !== 'calling' && g.status === 'calling') {
        stakeMap.set(s, g);
      } else if (existing.status === 'waiting' && g.status === 'waiting') {
        if ((Number(g.total_players) || 0) > (Number(existing.total_players) || 0)) {
          stakeMap.set(s, g);
        }
      }
    }
  }

  const activeGames = Array.from(stakeMap.values());

  // Read player count & prize pool directly from bingo_games (eliminates paginating 1,000+ bingo_players rows per lobby poll)
  const pools = activeGames.map(g => {
    const uCount = Number(g.total_players || 0);
    const stakeAmt = Number(g.stake);
    const prizePercent = uCount >= 3 ? 80 : 100;
    const computedDerash = Math.floor((uCount * stakeAmt * prizePercent) / 100);
    const finalDerash = Math.max(Number(g.prize_pool || 0), computedDerash);

    return {
      stake: stakeAmt,
      prize_pool: finalDerash,
      start_at: g.start_at,
      status: g.status,
      players: uCount,
      unique_players: uCount,
      cartelas: uCount,
      room_id: g.room_id,
    };
  });

  poolsCache[cacheKey] = { time: now, pools };
  res.json({ pools, server_time: new Date().toISOString() });
});

async function buildCurrentSharedSnapshot(
  stake: number,
  roomId: string,
  watchingGameId: string | undefined,
  includeMatrices: boolean
): Promise<CurrentSharedSnapshot> {
  const baseQuery = supabase
    .from('bingo_games')
    .select('id, room_id, stake, status, start_at, called_numbers, prize_pool, total_players, real_players_count, system_players_count, created_at, updated_at')
    .eq('stake', stake)
    .eq('room_id', roomId);

  // Find the active waiting or calling game for Official HDASE BINGO & stake
  const { data: activeGame } = await baseQuery
    .in('status', ['waiting', 'calling'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  let game: any = activeGame ?? null;

  // If no active game exists yet, auto-create the next waiting game immediately
  if (!game) {
    game = await engine.createGame(roomId, stake);
  }

  if (!game) {
    return {
      time: Date.now(),
      game: null,
      taken_cartelas: [],
      unique_players: 0,
      byUserCartelas: new Map(),
      recentFinished: null,
      finishedWinnerSet: new Set(),
      finishedParticipantSet: null,
      room_stakes: [],
      max_players: 300,
      max_cartelas_per_user: 4,
    };
  }

  const selectCols = includeMatrices
    ? 'cartela_number, telegram_id, card_matrix, first_name, is_system, is_waiter'
    : 'cartela_number, telegram_id, card_matrix';

  const snapKey = `${game.id}:${includeMatrices ? '1' : '0'}`;
  const snapCached = currentPlayersSnapshotCache.get(snapKey);
  const nowSnapMs = Date.now();
  // Calling-game player lists are immutable — cache 15s; waiting games cache 2s (cuts massive PostgREST matrix reads)
  const snapTtlMs = game.status === 'calling' ? 15000 : 2000;
  let rows: any[];
  if (snapCached && nowSnapMs - snapCached.time < snapTtlMs) {
    rows = snapCached.rows;
  } else {
    rows = await fetchAllPaginatedRows<any>((fromIdx, toIdx) =>
      supabase
        .from('bingo_players')
        .select(selectCols)
        .eq('game_id', game.id)
        .range(fromIdx, toIdx)
    );
    currentPlayersSnapshotCache.set(snapKey, { time: nowSnapMs, rows });
    if (currentPlayersSnapshotCache.size > 40) {
      const oldestKey = currentPlayersSnapshotCache.keys().next().value;
      if (oldestKey) currentPlayersSnapshotCache.delete(oldestKey);
    }
  }

  const taken_cartelas: number[] = [];
  const uniqueIds = new Set<string>();
  const byUserCartelas = new Map<string, Array<{ cartela_number: number; card_matrix: number[][] }>>();
  const cartela_matrices: Record<number, number[][]> | undefined = includeMatrices ? {} : undefined;
  const cartela_players: Record<number, { first_name?: string; is_system?: boolean; is_waiter?: boolean }> | undefined = includeMatrices ? {} : undefined;

  for (const p of rows || []) {
    const num = Number(p.cartela_number);
    const tid = String(p.telegram_id || '');
    if (num) taken_cartelas.push(num);
    if (tid) {
      uniqueIds.add(tid);
      let list = byUserCartelas.get(tid);
      if (!list) {
        list = [];
        byUserCartelas.set(tid, list);
      }
      list.push({
        cartela_number: num,
        card_matrix: p.card_matrix || getFixedCartelaMatrix(num),
      });
    }
    if (includeMatrices && cartela_matrices && cartela_players && num) {
      cartela_matrices[num] = p.card_matrix || getFixedCartelaMatrix(num);
      cartela_players[num] = {
        first_name: p.first_name || undefined,
        is_system: Boolean(p.is_system),
        is_waiter: Boolean(p.is_waiter),
      };
    }
  }
  const unique_players = uniqueIds.size;

  const cfg = await getSettings();

  // Instantaneous live Derash & unique players recalculation
  const totalCartelas = taken_cartelas.length;
  const rawPot = totalCartelas * Number(game.stake);
  const prizePercent = unique_players >= 3 ? Number(cfg.prize_percent || 80) : 100;
  const calculatedDerash = Math.floor((rawPot * prizePercent) / 100);
  const finalDerash = Math.max(Number(game.prize_pool || 0), calculatedDerash);
  game.prize_pool = finalDerash;
  game.total_players = Math.max(Number(game.total_players || 0), unique_players);
  if (game.status === 'waiting') {
    syncGameSeatMemory(game.id, stake, taken_cartelas, unique_players, finalDerash);
  }

  // Fetch recent finished game & participant set once per snapshot (0 per-player DB queries!)
  let recentFinished: any = null;
  if (watchingGameId && watchingGameId !== game.id) {
    const { data: watchedFin } = await supabase
      .from('bingo_games')
      .select('*')
      .eq('id', watchingGameId)
      .eq('status', 'finished')
      .maybeSingle();
    if (watchedFin) recentFinished = watchedFin;
  }

  if (!recentFinished) {
    let finishedQuery = supabase
      .from('bingo_games')
      .select('*')
      .eq('stake', stake)
      .eq('status', 'finished');
    if (roomId) finishedQuery = finishedQuery.eq('room_id', roomId);

    const { data: latestFin } = await finishedQuery
      .order('finished_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    recentFinished = latestFin;
  }

  const finishedWinnerSet = new Set<string>();
  let finishedParticipantSet: Set<string> | null = null;
  if (recentFinished && recentFinished.finished_at) {
    if (recentFinished.winner_telegram_id) {
      for (const id of String(recentFinished.winner_telegram_id).split(',')) {
        const trimmed = id.trim();
        if (trimmed) finishedWinnerSet.add(trimmed);
      }
    }
    const msSince = Date.now() - new Date(recentFinished.finished_at).getTime();
    if (msSince < 60000) {
      const finCache = finishedParticipantsCache.get(recentFinished.id);
      if (finCache && Date.now() - finCache.time < 60000) {
        finishedParticipantSet = finCache.set;
      } else {
        const finRows = await fetchAllPaginatedRows<any>((fromIdx, toIdx) =>
          supabase
            .from('bingo_players')
            .select('telegram_id')
            .eq('game_id', recentFinished.id)
            .eq('is_system', false)
            .range(fromIdx, toIdx)
        );
        const pSet = new Set<string>();
        for (const r of finRows) {
          if (r.telegram_id) pSet.add(String(r.telegram_id));
        }
        finishedParticipantsCache.set(recentFinished.id, { time: Date.now(), set: pSet });
        if (finishedParticipantsCache.size > 24) {
          const oldest = finishedParticipantsCache.keys().next().value;
          if (oldest) finishedParticipantsCache.delete(oldest);
        }
        finishedParticipantSet = pSet;
      }

      if (recentFinished.winner_cartela && !recentFinished.winner_matrix) {
        const { data: wp } = await supabase
          .from('bingo_players')
          .select('card_matrix')
          .eq('game_id', recentFinished.id)
          .eq('cartela_number', recentFinished.winner_cartela)
          .maybeSingle();
        recentFinished.winner_matrix = wp?.card_matrix || getFixedCartelaMatrix(Number(recentFinished.winner_cartela));
      }
    }
  }

  // Reuse in-memory poolsCache for room_stakes (avoids redundant bingo_games query on every snapshot)
  let room_stakes: Array<{ stake: number; status: string; prize_pool: number; total_players: number }> = [];
  if (roomId) {
    const cachedRoomPools = poolsCache[roomId];
    if (cachedRoomPools && (Date.now() - cachedRoomPools.time) < 6000) {
      room_stakes = cachedRoomPools.pools.map((p: any) => ({
        stake: Number(p.stake),
        status: p.status,
        prize_pool: Number(p.prize_pool || 0),
        total_players: Number(p.players ?? p.unique_players ?? 0),
      }));
    } else {
      const { data: activeGames } = await supabase
        .from('bingo_games')
        .select('stake, status, prize_pool, total_players, created_at')
        .eq('room_id', roomId)
        .in('status', ['waiting', 'calling'])
        .order('created_at', { ascending: false });

      if (activeGames) {
        const stakeDedup = new Map<number, any>();
        for (const g of activeGames) {
          const s = Number(g.stake);
          if (!stakeDedup.has(s)) {
            stakeDedup.set(s, g);
          } else {
            const existing = stakeDedup.get(s);
            if (existing.status !== 'calling' && g.status === 'calling') {
              stakeDedup.set(s, g);
            } else if (existing.status === 'waiting' && g.status === 'waiting') {
              if ((Number(g.total_players) || 0) > (Number(existing.total_players) || 0)) {
                stakeDedup.set(s, g);
              }
            }
          }
        }
        room_stakes = Array.from(stakeDedup.values()).map((g: any) => ({
          stake: Number(g.stake),
          status: g.status,
          prize_pool: Number(g.prize_pool || 0),
          total_players: Number(g.total_players || 0),
        }));
      }
    }
  }

  return {
    time: Date.now(),
    game,
    taken_cartelas,
    unique_players,
    byUserCartelas,
    cartela_matrices,
    cartela_players,
    recentFinished,
    finishedWinnerSet,
    finishedParticipantSet,
    room_stakes,
    max_players: getRoomMaxCartelas(roomId, cfg.max_players),
    max_cartelas_per_user: cfg.max_cartelas_per_user,
  };
}

// ── GET /api/bingo/current ── optional auth so visitors/unregistered users can view the table
// Single-flight + 450ms shared snapshot cache handles 500+ concurrent polls/sec per stake with <= 3 DB cycles/sec.
router.get('/current', optionalTelegramAuth, async (req: AuthRequest, res) => {
  const telegramId = req.telegramUser?.id ? req.telegramUser.id.toString() : null;
  const stake = Number(req.query.stake) || 5;
  const roomId = resolveOfficialRoomId(req.query.room || req.query.room_id || req.query.roomId);
  const watchingGameId = (req.query.watching_game_id as string | undefined)?.trim();
  const includeMatrices = req.query.include_matrices === '1';

  const cacheKey = `${roomId}:${stake}:${watchingGameId || ''}:${includeMatrices ? '1' : '0'}`;
  const cached = currentEndpointCache.get(cacheKey);
  let snap: CurrentSharedSnapshot;
  const cacheTtlMs = cached?.game?.status === 'waiting' ? 450 : 750;

  if (cached && Date.now() - cached.time < cacheTtlMs) {
    snap = cached;
  } else {
    let pending = inFlightCurrentSnapshot.get(cacheKey);
    if (!pending) {
      const buildEpoch = cacheEpoch;
      pending = buildCurrentSharedSnapshot(stake, roomId, watchingGameId, includeMatrices)
        .then((result) => {
          if (buildEpoch === cacheEpoch) {
            currentEndpointCache.set(cacheKey, result);
            if (currentEndpointCache.size > 40) {
              const oldestKey = currentEndpointCache.keys().next().value;
              if (oldestKey) currentEndpointCache.delete(oldestKey);
            }
          }
          return result;
        })
        .finally(() => {
          inFlightCurrentSnapshot.delete(cacheKey);
        });
      inFlightCurrentSnapshot.set(cacheKey, pending);
    }
    snap = await pending;
  }

  if (!snap.game) {
    res.json({
      game: null,
      server_time: new Date().toISOString(),
      taken_cartelas: [],
      my_card: null,
      my_cartelas: [],
      max_players: 300,
      max_cartelas_per_user: 4,
    });
    return;
  }

  const my_cartelas = telegramId ? (snap.byUserCartelas.get(telegramId) || []) : [];
  const my_card = my_cartelas.length > 0 ? my_cartelas[0] : null;

  let last_finished_game: any = null;
  let last_finished_game_participated = false;

  if (snap.recentFinished && snap.recentFinished.finished_at) {
    const msSince = Date.now() - new Date(snap.recentFinished.finished_at).getTime();
    const isWatchedMatch = Boolean(watchingGameId && snap.recentFinished.id === watchingGameId);

    if (telegramId) {
      if (snap.finishedWinnerSet.has(telegramId)) {
        last_finished_game_participated = true;
      } else if (snap.finishedParticipantSet) {
        last_finished_game_participated = snap.finishedParticipantSet.has(telegramId);
      }
    }

    const maxWindowMs = (isWatchedMatch || last_finished_game_participated) ? 60000 : 30000;
    if (msSince < maxWindowMs) {
      last_finished_game = snap.recentFinished;
    }
  }

  res.json({
    game: snap.game,
    server_time: new Date().toISOString(),
    last_finished_game,
    last_finished_game_participated,
    cartela_matrices: snap.cartela_matrices,
    cartela_players: snap.cartela_players,
    taken_cartelas: snap.taken_cartelas,
    unique_players: snap.unique_players,
    my_card,
    my_cartelas,
    room_stakes: snap.room_stakes,
    max_players: snap.max_players,
    max_cartelas_per_user: snap.max_cartelas_per_user,
  });
});

// ── GET /api/bingo/seat-stream ── Real-time SSE push for cartela grabs/cancels (~10ms fanout, strictly room-isolated) ──
router.get('/seat-stream', (req, res) => {
  const stake = Number(req.query.stake) || 5;
  const roomId = resolveOfficialRoomId(req.query.room || req.query.room_id || req.query.roomId);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof (res as any).flushHeaders === 'function') {
    (res as any).flushHeaders();
  }
  res.write(`:connected room=${roomId} stake=${stake}\n\n`);

  const unsubscribe = subscribeSeatStream(roomId, stake, res);
  req.on('close', () => {
    unsubscribe();
  });
});

// ── POST /api/bingo/join ────────────────────────────────────────────────────
router.post('/join', validateTelegramAuth, async (req: AuthRequest, res) => {
  const telegramId = req.telegramUser!.id.toString();
  return runWithUserLock(telegramId, async () => {
    const { cartela_number } = req.body;
    const selectedRoomId = resolveOfficialRoomId(req.body.room_id || req.body.roomId || req.query.room);
    const seat = Number(cartela_number);
    const cfg = await getSettings();
    const roomMaxPlayers = getRoomMaxCartelas(selectedRoomId, cfg.max_players);

    if (!seat || seat < 1 || seat > roomMaxPlayers) {
      res.status(400).json({ error: `Pick a cartela between 1 and ${roomMaxPlayers}` }); return;
    }

    const requestedStake = req.body.stake || 5;
    const targetGameId = req.body.game_id;
    const isManual = req.body.is_manual !== undefined ? Boolean(req.body.is_manual) : true;
    engine.setPlayerMode(telegramId, targetGameId, isManual);

    // Sub-millisecond memory rejection if another user or bot already claimed this seat
    if (targetGameId) {
      const mem = getGameSeatMemory(String(targetGameId));
      if (mem && mem.taken.has(seat)) {
        res.status(409).json({
          error: `Cartela #${seat} is already taken! Pick another.`,
          seat_conflict: true,
        });
        return;
      }
    }

    let query = supabase
      .from('bingo_games')
      .select('id, stake, status, start_at, room_id, prize_pool, total_players')
      .eq('status', 'waiting')
      .eq('stake', Number(requestedStake));

    if (selectedRoomId) {
      query = query.eq('room_id', selectedRoomId);
    }

    // Parallel fetch: Game + User balance (+ user's existing seats when targetGameId is known) in ONE round trip!
    const gameQuery = targetGameId
      ? supabase.from('bingo_games').select('id, stake, status, start_at, room_id, prize_pool, total_players').eq('id', targetGameId).eq('status', 'waiting').maybeSingle()
      : query.order('created_at', { ascending: false }).limit(1).maybeSingle();

    const userQuery = supabase.from('users').select('main_balance, bonus_balance, first_name').eq('telegram_id', telegramId).single();
    const preExistingQuery = targetGameId
      ? supabase.from('bingo_players').select('id').eq('game_id', String(targetGameId)).eq('telegram_id', telegramId)
      : Promise.resolve({ data: null as any[] | null });

    const [gameRes, userRes, preExistingRes] = await Promise.all([gameQuery, userQuery, preExistingQuery]);
    let game = (gameRes as any)?.data;
    const user = (userRes as any)?.data;

    // Refund a failed / raced join exactly by what was deducted (fresh balance read, never stale)
    const refundJoinFailure = async () => {
      try {
        const { data: curUser } = await supabase.from('users').select('main_balance, bonus_balance').eq('telegram_id', telegramId).single();
        if (curUser) {
          await supabase.from('users').update({
            main_balance: Number(curUser.main_balance || 0) + mainUsed,
            bonus_balance: Number(curUser.bonus_balance || 0) + bonusUsed,
          }).eq('telegram_id', telegramId);
        }
      } catch {}
    };

    // Fallback: Before falling back or auto-creating a waiting game, verify the game hasn't ALREADY started calling!
    if (!game) {
      const { data: activeCalling } = await supabase
        .from('bingo_games')
        .select('id, status')
        .eq('room_id', selectedRoomId)
        .eq('stake', Number(requestedStake))
        .eq('status', 'calling')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (activeCalling) {
        res.status(409).json({
          error: 'Game just started! Moving to live round...',
          game_started: true,
          calling_game_id: activeCalling.id,
        });
        return;
      }

      if (targetGameId) {
        const { data: targetCurrent } = await supabase
          .from('bingo_games')
          .select('id, status')
          .eq('id', targetGameId)
          .maybeSingle();
        if (targetCurrent && targetCurrent.status !== 'waiting') {
          res.status(409).json({
            error: 'Game round just started! Refreshing...',
            game_started: true,
          });
          return;
        }
      }

      const { data: fallbackGame } = await query.order('created_at', { ascending: false }).limit(1).maybeSingle();
      game = fallbackGame;
    }

    // If still no active calling or waiting game, auto-create waiting game cleanly
    if (!game && selectedRoomId) {
      const createdOrActive = await engine.createGame(selectedRoomId, Number(requestedStake));
      if (createdOrActive && createdOrActive.status !== 'waiting') {
        res.status(409).json({
          error: 'Game just started! Moving to live round...',
          game_started: true,
        });
        return;
      }
      game = createdOrActive;
    }

    if (!game) {
      res.status(400).json({ error: 'No game accepting players for this stake right now.' }); return;
    }
    if (!user) { res.status(404).json({ error: 'User not found' }); return; }

    // Only query existing count if we didn't already fetch it in parallel (fallback game resolution);
    // atomic seat uniqueness is enforced by UNIQUE(game_id, cartela_number) on insert below, saving 1 full DB roundtrip!
    const existingRows =
      preExistingRes?.data && targetGameId === game.id
        ? preExistingRes.data
        : (await supabase.from('bingo_players').select('id').eq('game_id', game.id).eq('telegram_id', telegramId)).data;

    const existingCount = existingRows?.length || 0;
    if (existingCount >= cfg.max_cartelas_per_user) {
      res.status(400).json({ error: `You can only pick ${cfg.max_cartelas_per_user} cartela${cfg.max_cartelas_per_user > 1 ? 's' : ''} per game` }); return;
    }

    const stakeAmt = Number(game.stake);
    const mainBal = Number(user.main_balance || 0);
    const bonusBal = Number(user.bonus_balance || 0);
    
    if (mainBal + bonusBal < stakeAmt) {
      res.status(400).json({ error: `Insufficient balance — need ${stakeAmt} ETB` }); return;
    }

    let toDeduct = stakeAmt;
    let newBonus = bonusBal;
    let newMain = mainBal;

    // Track how much came from each wallet for accurate refund later
    let bonusUsed = 0;
    let mainUsed = 0;

    if (newBonus >= toDeduct) {
      bonusUsed = toDeduct;
      newBonus -= toDeduct;
      toDeduct = 0;
    } else {
      bonusUsed = newBonus;
      toDeduct -= newBonus;
      newBonus = 0;
      mainUsed = toDeduct;
      newMain -= toDeduct;
    }

    const { error: deductErr } = await supabase
      .from('users')
      .update({ main_balance: newMain, bonus_balance: newBonus })
      .eq('telegram_id', telegramId);

    if (deductErr) { res.status(400).json({ error: 'Payment failed — please try again' }); return; }

    // Use the canonical fixed 300-cartela matrix for this cartela number (seat)
    const card_matrix = getFixedCartelaMatrix(seat);

    // ATOMIC SEAT LOCK: the UNIQUE(game_id, cartela_number) constraint is the real race guard.
    // A plain insert means the FIRST pick for a cartela wins and is committed immediately;
    // any concurrent pick (another user, a bot, or a double-tap) hits 23505 — we refund their
    // deduction and tell them the cartela was just taken, so no money is ever lost and no
    // two players can hold the same cartela.
    const { data: insData, error: insertErr } = await supabase
      .from('bingo_players')
      .insert({
        game_id: game.id,
        telegram_id: telegramId,
        first_name: user.first_name || 'User',
        cartela_number: seat,
        card_matrix,
        bonus_used: bonusUsed,
        main_used: mainUsed,
      });

    if (insertErr) {
      await refundJoinFailure();
      if (insertErr.code === '23505') {
        // Lost the seat race to someone else — broadcast taken seat immediately & invalidate cache
        invalidatePoolsCache(game.id);
        emitSeatDelta({ g: game.id, s: stakeAmt, roomId: game.room_id, a: [seat] });
        res.status(409).json({ error: `Cartela #${seat} is already taken! Pick another.`, seat_conflict: true }); return;
      }
      res.status(400).json({ error: `Insert error: ${insertErr.message}` }); return;
    }

    // Immediately invalidate caches & push seat grab to all waiting players in <10ms!
    engine.invalidateGamePlayersCache(game.id);
    targetedWinnerService.clearGamePlan(game.id);
    systemPlayerService.clearWaitingBotCache(game.id);
    invalidatePoolsCache(game.id);

    const memBefore = getGameSeatMemory(game.id);
    const currentStartMs = new Date(game.start_at || 0).getTime();
    const countdownAlreadyActive = currentStartMs <= Date.now() + 86400000 && currentStartMs > Date.now();
    const canFastRespond = Boolean(memBefore && countdownAlreadyActive && (memBefore.uniquePlayers >= 2 || existingCount === 0));

    const syncGameTotalsToDb = async () => {
      const allRows = await fetchAllPaginatedRows<any>((fromIdx, toIdx) =>
        supabase
          .from('bingo_players')
          .select('telegram_id, is_system')
          .eq('game_id', game.id)
          .range(fromIdx, toIdx)
      );
      const realRows = allRows.filter((r: any) => !r.is_system);
      const sysRows = allRows.filter((r: any) => r.is_system);

      const unique_real = new Set(realRows.map((r: any) => r.telegram_id)).size;
      const unique_sys = new Set(sysRows.map((r: any) => r.telegram_id)).size;
      const unique_players = unique_real + unique_sys;
      const total_cartelas = allRows.length;

      const rawPool = total_cartelas * stakeAmt;
      const prizePercent = unique_players >= 3 ? Number(cfg.prize_percent || 80) : 100;
      const prizePool = Math.floor((rawPool * prizePercent) / 100);

      let newStartAt = game.start_at;
      if (currentStartMs > Date.now() + 86400000 || (unique_players <= 1 && currentStartMs <= Date.now())) {
        newStartAt = new Date(Date.now() + 30000).toISOString();
        systemPlayerService.clearFinishGrace(game.room_id, Number(game.stake));
      }

      await supabase.from('bingo_games').update({
        prize_pool: prizePool,
        total_players: unique_players,
        real_players_count: unique_real,
        system_players_count: unique_sys,
        start_at: newStartAt,
        updated_at: new Date().toISOString()
      }).eq('id', game.id).eq('status', 'waiting');

      invalidatePoolsCache(game.id);
      return { unique_players, prizePool, newStartAt };
    };

    if (canFastRespond && memBefore) {
      const approxUnique = memBefore.uniquePlayers + (existingCount === 0 ? 1 : 0);
      const approxTotal = memBefore.taken.size + (memBefore.taken.has(seat) ? 0 : 1);
      const approxPercent = approxUnique >= 3 ? Number(cfg.prize_percent || 80) : 100;
      const approxPrize = Math.floor((approxTotal * stakeAmt * approxPercent) / 100);

      emitSeatDelta({ g: game.id, s: stakeAmt, roomId: game.room_id, a: [seat], u: approxUnique, p: approxPrize });
      res.json({
        success: true,
        server_time: new Date().toISOString(),
        cartela_number: seat,
        card_matrix,
        unique_players: approxUnique,
        start_at: game.start_at,
        prize_pool: approxPrize,
        total_players: approxUnique,
        game_id: game.id,
      });

      void syncGameTotalsToDb().catch(() => {});
      return;
    }

    const { unique_players, prizePool, newStartAt } = await syncGameTotalsToDb();
    emitSeatDelta({ g: game.id, s: stakeAmt, roomId: game.room_id, a: [seat], u: unique_players, p: prizePool });

    res.json({
      success: true,
      server_time: new Date().toISOString(),
      cartela_number: seat,
      card_matrix,
      unique_players,
      start_at: newStartAt,
      prize_pool: prizePool,
      total_players: unique_players,
      game_id: game.id,
    });
  });
});

// ── POST /api/bingo/leave ────────────────────────────────────────────────────
router.post('/leave', validateTelegramAuth, async (req: AuthRequest, res) => {
  const telegramId = req.telegramUser!.id.toString();
  return runWithUserLock(telegramId, async () => {
    const { cartela_number, game_id } = req.body || {};
    const seat = Number(cartela_number);

    if (!seat || !game_id) {
      res.status(400).json({ error: 'cartela_number and game_id required' });
      return;
    }

    // Check if game is still waiting
    const { data: game } = await supabase.from('bingo_games').select('*').eq('id', game_id).maybeSingle();
    if (!game || game.status !== 'waiting') {
      res.status(400).json({ error: 'Cannot cancel cartela after game starts' });
      return;
    }

    // 1. ATOMIC DELETE FIRST: Guarantees that concurrent or spam clicks CANNOT double refund!
    const { data: deletedRows, error: delErr } = await supabase
      .from('bingo_players')
      .delete()
      .eq('game_id', game.id)
      .eq('telegram_id', telegramId)
      .eq('cartela_number', seat)
      .select('id, main_used, bonus_used, is_system');

    if (delErr) {
      res.status(500).json({ error: 'Database error cancelling cartela' });
      return;
    }

    if (!deletedRows || deletedRows.length === 0) {
      // Row was already deleted or doesn't belong to this user
      res.status(404).json({ error: 'Cartela not found or already cancelled • ካርቴላው አልተገኘም ወይም አስቀድሞ ተሰርዟል' });
      return;
    }

    const playerRow = deletedRows[0];

    // 2. Strict Capped Refund: Never refund more than the actual game stake!
    const stakeAmt = Number(game.stake || 0);
    let refundMain = Number(playerRow.main_used || 0);
    let refundBonus = Number(playerRow.bonus_used || 0);

    // Fallback for legacy records that didn't track main_used
    if (refundMain === 0 && refundBonus === 0) {
      refundMain = stakeAmt;
    }
    // Absolute ceiling cap
    if (refundMain + refundBonus > stakeAmt) {
      refundMain = Math.max(0, stakeAmt - refundBonus);
    }

    // 3. Update user balance atomically
    const { data: user } = await supabase.from('users').select('main_balance, bonus_balance').eq('telegram_id', telegramId).single();
    if (user) {
      await supabase.from('users').update({
        main_balance: Number(user.main_balance || 0) + refundMain,
        bonus_balance: Number(user.bonus_balance || 0) + refundBonus,
      }).eq('telegram_id', telegramId);
    }

    // 4. Re-calculate game pool & players
    const allRem = await fetchAllPaginatedRows<any>((fromIdx, toIdx) =>
      supabase
        .from('bingo_players')
        .select('telegram_id, is_system')
        .eq('game_id', game.id)
        .range(fromIdx, toIdx)
    );
    const realRem = allRem.filter((r: any) => !r.is_system);
    const sysRem = allRem.filter((r: any) => r.is_system);

    const unique_real = new Set(realRem.map((r: any) => r.telegram_id)).size;
    const unique_sys = new Set(sysRem.map((r: any) => r.telegram_id)).size;
    const unique_players = unique_real + unique_sys;
    const total_cartelas = allRem.length;

    const cfg = await getSettings();

    const rawPool = total_cartelas * Number(game.stake);
    const prizePercent = unique_players >= 3 ? Number(cfg.prize_percent || 80) : 100;
    const prizePool = Math.floor((rawPool * prizePercent) / 100);

    // If no cartelas remaining, reset countdown
    let newStartAt = game.start_at;
    if (total_cartelas === 0) {
      newStartAt = new Date(Date.now() + 86400000 * 365).toISOString();
    }

    await supabase.from('bingo_games').update({
      prize_pool: prizePool,
      total_players: unique_players,
      real_players_count: unique_real,
      system_players_count: unique_sys,
      start_at: newStartAt,
      updated_at: new Date().toISOString()
    }).eq('id', game.id).eq('status', 'waiting');

    systemPlayerService.clearWaitingBotCache(game.id);
    engine.invalidateGamePlayersCache(game.id);
    targetedWinnerService.clearGamePlan(game.id);
    invalidatePoolsCache(game.id);
    emitSeatDelta({ g: game.id, s: stakeAmt, roomId: game.room_id, r: [seat], u: unique_players, p: prizePool });

    res.json({
      success: true,
      cartela_number: seat,
      unique_players,
      prize_pool: prizePool,
      start_at: newStartAt,
    });
  });
});

router.get('/card', async (req, res) => {
  const { game_id, cartela } = req.query;
  if (!game_id || !cartela) { res.json({ matrix: null }); return; }
  const cNum = Number(cartela);
  const { data } = await supabase.from('bingo_players')
    .select('card_matrix')
    .eq('game_id', String(game_id))
    .eq('cartela_number', isNaN(cNum) ? cartela : cNum)
    .maybeSingle();
  res.json({ matrix: data?.card_matrix || null });
});

const winnersResponseCache = new Map<string, { time: number; winners: any[] }>();

router.get('/winners', async (req, res) => {
  const { game_id } = req.query;
  if (!game_id) { res.status(400).json({ error: 'game_id required' }); return; }
  const gid = String(game_id);
  const wCached = winnersResponseCache.get(gid);
  if (wCached && Date.now() - wCached.time < 20000) {
    res.json({ winners: wCached.winners });
    return;
  }

  const { data: game } = await supabase
    .from('bingo_games')
    .select('called_numbers, winner_telegram_id')
    .eq('id', gid)
    .maybeSingle();
  if (!game) { res.json({ winners: [] }); return; }

  const officialIdsList = String(game.winner_telegram_id || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const officialIds = new Set(officialIdsList);

  // Query only official winner rows when winner_telegram_id is known (1-5 rows vs 1,000+ rows!)
  const players = officialIdsList.length > 0
    ? ((await supabase
        .from('bingo_players')
        .select('telegram_id, first_name, cartela_number, card_matrix')
        .eq('game_id', gid)
        .in('telegram_id', officialIdsList)).data || [])
    : await fetchAllPaginatedRows<any>((fromIdx, toIdx) =>
        supabase
          .from('bingo_players')
          .select('telegram_id, first_name, cartela_number, card_matrix')
          .eq('game_id', gid)
          .range(fromIdx, toIdx)
      );

  const matching = (players || []).filter((p: any) => {
    if (officialIds.size > 0 && !officialIds.has(String(p.telegram_id || '').trim())) {
      return false;
    }
    return checkBingo(p.card_matrix as number[][], game.called_numbers);
  });

  // Deduplicate by telegram_id (keep 1 winning cartela per official winner)
  const seen = new Set<string>();
  const winners: any[] = [];
  for (const p of matching) {
    const tid = String(p.telegram_id || '').trim();
    if (tid && !seen.has(tid)) {
      seen.add(tid);
      winners.push({
        first_name: p.first_name,
        cartela_number: p.cartela_number,
        card_matrix: p.card_matrix,
      });
    }
  }
  winnersResponseCache.set(gid, { time: Date.now(), winners });
  if (winnersResponseCache.size > 40) {
    const oldest = winnersResponseCache.keys().next().value;
    if (oldest) winnersResponseCache.delete(oldest);
  }
  res.json({ winners });
});

router.get('/tts', async (req, res) => {
  try {
    const text = req.query.text;
    if (!text) { res.status(400).send('No text'); return; }
    const url = 'https://translate.google.com/translate_tts?ie=UTF-8&tl=am&client=tw-ob&q=' + encodeURIComponent(String(text));
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } });
    if (!r.ok) throw new Error('TTS failed');
    const buffer = await r.arrayBuffer();
    res.set('Content-Type', 'audio/mpeg');
    res.set('Cache-Control', 'public, max-age=864000');
    res.send(Buffer.from(buffer));
  } catch (e) {
    console.error('[TTS Proxy Error]', e);
    res.status(500).send('Error');
  }
});
// ── POST /api/bingo/mode ── Toggle between Manual and Auto mode ───────────
router.post('/mode', validateTelegramAuth, async (req: AuthRequest, res) => {
  const telegramId = req.telegramUser!.id.toString();
  const { game_id, is_manual } = req.body || {};
  const isMan = Boolean(is_manual);
  engine.setPlayerMode(telegramId, game_id, isMan);
  if (game_id) {
    try {
      await supabase
        .from('bingo_players')
        .update({ is_manual: isMan })
        .eq('game_id', game_id)
        .eq('telegram_id', telegramId);
    } catch {}
  }
  res.json({ success: true, is_manual: isMan });
});

// ── POST /api/bingo/claim ── Manual BINGO Claim ───────────────────────────
router.post('/claim', validateTelegramAuth, async (req: AuthRequest, res) => {
  const telegramId = req.telegramUser!.id.toString();
  const { game_id, cartela_number, marked_numbers } = req.body || {};
  if (!game_id || !cartela_number) {
    res.status(400).json({ error: 'game_id and cartela_number are required' });
    return;
  }
  const result = await engine.handleManualClaim(
    String(game_id),
    telegramId,
    Number(cartela_number),
    Array.isArray(marked_numbers) ? marked_numbers : undefined
  );
  if (result.success) {
    res.json(result);
  } else {
    res.status(400).json({ error: result.error || 'Claim rejected' });
  }
});

export default router;
