import { supabase } from './supabase';
import { getSettings } from '../routes/adminSettings';
import { systemPlayerService } from './systemPlayerService';
import { invalidatePoolsCache } from '../routes/bingo';
import { recordInviterWagersForFinishedGame } from './inviterService';
import { targetedWinnerService, selectTargetedNextNumber } from './targetedWinnerService';
import { fetchAllPaginatedRows } from './financialAuditService';

const TICK_MS = 1000; // 1s tick: reduces #1 bingo_games query load while keeping calls & starts responsive
export const DEFAULT_ROOM_STAKES = [5, 10, 20, 35];
export const HDASE_OFFICIAL_ROOM_ID = 'd7c9114a-e112-426f-8f9b-13c00050279c';
export const HDASE_MINI_ROOM_ID = 'a100b100-0100-4100-8100-000000000100';
export const HDASE_MINI_ROOM_MAX_CARTELAS = 100;
export const OFFICIAL_ROOM_IDS = [HDASE_OFFICIAL_ROOM_ID, HDASE_MINI_ROOM_ID];

export function resolveOfficialRoomId(raw?: unknown): string {
  const s = String(raw || '').trim();
  if (s === HDASE_MINI_ROOM_ID) return HDASE_MINI_ROOM_ID;
  return HDASE_OFFICIAL_ROOM_ID;
}

export function getRoomMaxCartelas(roomId: string | null | undefined, globalMax: number): number {
  if (roomId === HDASE_MINI_ROOM_ID) return HDASE_MINI_ROOM_MAX_CARTELAS;
  return globalMax;
}

// Deterministic 32-bit PRNG (Mulberry32)
function mulberry32(a: number) {
  return function() {
    let t = (a += 0x6D2B79F5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 32-bit integer hash to ensure high entropy across all cartela numbers
function getCartelaSeed(num: number): number {
  let h = (Math.floor(num) * 2654435761) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, 2246822507) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  return h || 1;
}

/**
 * Standard fixed 300-cartela Bingo matrix generator.
 * For any given cartela number (1..300), returns the exact same fixed 5x5 card every time.
 * - Column 0 (B): 5 unique numbers from range 1-15
 * - Column 1 (I): 5 unique numbers from range 16-30
 * - Column 2 (N): 4 unique numbers from range 31-45, with center [2][2] = 0 (Free Space)
 * - Column 3 (G): 5 unique numbers from range 46-60
 * - Column 4 (O): 5 unique numbers from range 61-75
 */
export function getFixedCartelaMatrix(cartelaNumber: number): number[][] {
  const safeNum = Math.max(1, Math.floor(Number(cartelaNumber) || 1));
  const seed = getCartelaSeed(safeNum);
  const rng = mulberry32(seed);
  const zones: [number, number][] = [
    [1, 15],
    [16, 30],
    [31, 45],
    [46, 60],
    [61, 75],
  ];
  const card: number[][] = Array.from({ length: 5 }, () => Array(5).fill(0));

  for (let col = 0; col < 5; col++) {
    const [lo, hi] = zones[col];
    const available: number[] = [];
    for (let n = lo; n <= hi; n++) available.push(n);

    // Deterministic Fisher-Yates shuffle for first 5 rows
    for (let r = 0; r < 5; r++) {
      const idx = r + Math.floor(rng() * (available.length - r));
      const temp = available[r];
      available[r] = available[idx];
      available[idx] = temp;
      card[r][col] = available[r];
    }
  }

  card[2][2] = 0; // Standard center FREE space
  return card;
}

export function generateBingoCard(seat?: number): number[][] {
  return getFixedCartelaMatrix(typeof seat === 'number' && seat > 0 ? seat : 1);
}

export function buildCalledMask(called: number[]): Uint8Array {
  const mask = new Uint8Array(76);
  for (let i = 0; i < called.length; i++) {
    const n = Number(called[i]);
    if (n >= 1 && n <= 75) mask[n] = 1;
  }
  return mask;
}

export function cardContainsNumber(card: number[][], num: number): boolean {
  if (!Array.isArray(card) || !num) return false;
  for (let r = 0; r < 5; r++) {
    const row = card[r];
    if (!row) continue;
    for (let c = 0; c < 5; c++) {
      if (Number(row[c]) === num) return true;
    }
  }
  return false;
}

export function isWinningPatternCompletedByBall(
  card: number[][],
  prevMask: Uint8Array,
  lastBall: number
): boolean {
  if (!lastBall || !cardContainsNumber(card, lastBall)) return false;
  if (checkBingoWithMask(card, prevMask)) return false;
  const fullMask = new Uint8Array(prevMask);
  fullMask[lastBall] = 1;
  return checkBingoWithMask(card, fullMask);
}

export function checkBingoWithMask(card: number[][], mask: Uint8Array): boolean {
  if (!card || card.length < 5) return false;
  const r0 = card[0]; const r1 = card[1]; const r2 = card[2]; const r3 = card[3]; const r4 = card[4];
  if (!r0 || !r1 || !r2 || !r3 || !r4) return false;
  const hit = (v: number) => v === 0 || (v >= 1 && v <= 75 && mask[v] === 1);

  // All 14 standard winning patterns:
  // 5 Horizontal Rows
  if (hit(r0[0]) && hit(r0[1]) && hit(r0[2]) && hit(r0[3]) && hit(r0[4])) return true;
  if (hit(r1[0]) && hit(r1[1]) && hit(r1[2]) && hit(r1[3]) && hit(r1[4])) return true;
  if (hit(r2[0]) && hit(r2[1]) && hit(r2[2]) && hit(r2[3]) && hit(r2[4])) return true;
  if (hit(r3[0]) && hit(r3[1]) && hit(r3[2]) && hit(r3[3]) && hit(r3[4])) return true;
  if (hit(r4[0]) && hit(r4[1]) && hit(r4[2]) && hit(r4[3]) && hit(r4[4])) return true;

  // 5 Vertical Columns
  if (hit(r0[0]) && hit(r1[0]) && hit(r2[0]) && hit(r3[0]) && hit(r4[0])) return true;
  if (hit(r0[1]) && hit(r1[1]) && hit(r2[1]) && hit(r3[1]) && hit(r4[1])) return true;
  if (hit(r0[2]) && hit(r1[2]) && hit(r2[2]) && hit(r3[2]) && hit(r4[2])) return true;
  if (hit(r0[3]) && hit(r1[3]) && hit(r2[3]) && hit(r3[3]) && hit(r4[3])) return true;
  if (hit(r0[4]) && hit(r1[4]) && hit(r2[4]) && hit(r3[4]) && hit(r4[4])) return true;

  // 2 Diagonals
  if (hit(r0[0]) && hit(r1[1]) && hit(r2[2]) && hit(r3[3]) && hit(r4[4])) return true;
  if (hit(r0[4]) && hit(r1[3]) && hit(r2[2]) && hit(r3[1]) && hit(r4[0])) return true;

  // Outer 4 Corners
  if (hit(r0[0]) && hit(r0[4]) && hit(r4[0]) && hit(r4[4])) return true;

  // Inner 4 Corners (Center Corners)
  if (hit(r1[1]) && hit(r1[3]) && hit(r3[1]) && hit(r3[3])) return true;

  return false;
}

export function checkBingo(card: number[][], called: number[]): boolean {
  if (!card || !called) return false;
  return checkBingoWithMask(card, buildCalledMask(called));
}

function formatGameId(id: string | null | undefined): string {
  if (!id) return '???';
  return id.replace(/-/g, '').substring(0, 8).toUpperCase();
}

class BingoEngine {
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private waitingBusy = false;
  private watchdogBusy = false;
  private callingInFlight = new Set<string>();
  private waitingInFlight = new Set<string>();
  private creatingGamesInFlight = new Map<string, Promise<any>>();
  private activeRoomsCache: { time: number; rooms: any[] } | null = null;
  private playerManualModes = new Map<string, boolean>();
  private gameLastCallTime = new Map<string, number>();
  private gamePlayersCache = new Map<string, any[]>();
  private lastWaitingSweepTime = 0;
  private lastWatchdogTime = 0;
  private atomicPayoutRpcAvailable: boolean | null = null;
  private settledPayoutKeys = new Set<string>();
  private pendingPayoutRetries = new Map<string, {
    gameId: string;
    telegramId?: string;
    userId?: string;
    amount: number;
    winIncrement: number;
    payoutType: 'win' | 'split_win' | 'rematch_refund' | 'waiter_win' | 'waiter_split_win' | 'agent_commission' | 'promoter_commission';
    cartelaNumber?: number | null;
    attempts: number;
  }>();

  setPlayerMode(telegramId: string, gameId?: string, isManual?: boolean) {
    if (isManual === undefined) return;
    this.playerManualModes.set(telegramId, isManual);
    if (gameId) {
      this.playerManualModes.set(`${gameId}:${telegramId}`, isManual);
    }
  }

  isPlayerManual(telegramId: string, gameId?: string, dbIsManual?: boolean | null): boolean {
    if (gameId && this.playerManualModes.has(`${gameId}:${telegramId}`)) {
      return this.playerManualModes.get(`${gameId}:${telegramId}`)!;
    }
    if (this.playerManualModes.has(telegramId)) {
      return this.playerManualModes.get(telegramId)!;
    }
    if (dbIsManual !== null && dbIsManual !== undefined) {
      return Boolean(dbIsManual);
    }
    // Default is MANUAL OFF (auto mode: false)
    return false;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    console.log('🎰 BingoEngine running — auto-game loop active');

    // Run initial startup cleanup: purge old finished games and clear idle 0-player games from legacy non-official rooms
    this.purgeStaleFinishedGames(300);
    void (async () => {
      try {
        await supabase
          .from('bingo_games')
          .delete()
          .not('room_id', 'in', `(${OFFICIAL_ROOM_IDS.join(',')})`)
          .eq('status', 'waiting')
          .eq('total_players', 0);
      } catch {}
    })();

    // Continuous background sweep: purge finished games older than 5 minutes (300s)
    setInterval(() => {
      this.purgeStaleFinishedGames(300);
    }, 120000);
  }

  private async tick() {
    if (this.busy) return;
    this.busy = true;
    try { await this.step(); }
    catch (e) { console.error('[BingoEngine]', e); }
    finally { this.busy = false; }
  }

  private async step() {
    const now = Date.now();
    // 1. Cache active dual official rooms for 3s so the 300ms calling loop doesn't hammer Supabase
    let rooms: any[] = [];
    if (this.activeRoomsCache && (now - this.activeRoomsCache.time) < 3000) {
      rooms = this.activeRoomsCache.rooms;
    } else {
      const { data: activeRooms } = await supabase
        .from('rooms')
        .select('id, stakes, room_name, agent_id, commission_rate, promoter_id, promoter_commission_rate, system_players_enabled, system_players_pro_level, system_players_pro_expires_at, system_players_schedule_start, system_players_schedule_end, system_players_stake_configs, system_players_risk_percent, waiter_players_enabled, waiter_players_stake_configs, system_players_night_unlocked')
        .in('id', OFFICIAL_ROOM_IDS)
        .eq('status', 'active');
      rooms = activeRooms || [];
      this.activeRoomsCache = { time: now, rooms };
    }

    if (rooms.length === 0) return;
    const roomIds = rooms.map(r => r.id);

    // 2. Fetch active non-finished games using explicit lean columns (avoids transferring unused JSONB/text fields)
    const { data: activeGames } = await supabase
      .from('bingo_games')
      .select('id, room_id, stake, status, start_at, called_numbers, prize_pool, total_players, real_players_count, system_players_count, waiter_players_count, created_at, updated_at')
      .in('room_id', roomIds)
      .neq('status', 'finished')
      .order('created_at', { ascending: false });

    const gamesMap = new Map<string, any>();
    const duplicateWaitersToClean: string[] = [];

    for (const g of activeGames || []) {
      const key = `${g.room_id}_${g.stake}`;
      if (!gamesMap.has(key)) {
        gamesMap.set(key, g);
      } else {
        const existing = gamesMap.get(key);
        // Priority: 'calling' game wins over 'waiting' game
        if (existing.status === 'waiting' && g.status === 'calling') {
          if (!existing.total_players || existing.total_players === 0) {
            duplicateWaitersToClean.push(existing.id);
          }
          gamesMap.set(key, g);
        } else if (existing.status === 'calling' && g.status === 'waiting') {
          if (!g.total_players || g.total_players === 0) {
            duplicateWaitersToClean.push(g.id);
          }
        } else if (existing.status === 'waiting' && g.status === 'waiting') {
          // If both waiting, keep the one with players or the newer one
          if ((Number(g.total_players) || 0) > (Number(existing.total_players) || 0)) {
            if (!existing.total_players || existing.total_players === 0) {
              duplicateWaitersToClean.push(existing.id);
            }
            gamesMap.set(key, g);
          } else if (!g.total_players || g.total_players === 0) {
            duplicateWaitersToClean.push(g.id);
          }
        }
      }
    }

    if (duplicateWaitersToClean.length > 0) {
      // Clean up orphaned empty duplicate games by deleting them instead of marking 'finished',
      // preventing clients from receiving false 'finished' events that shut down active countdowns!
      await supabase.from('bingo_games').delete().in('id', duplicateWaitersToClean);
    }

    // Separate games by operational state for decoupled, priority-based execution
    const callingGames: any[] = [];
    const waitingGames: { game: any; room: any }[] = [];
    const missingGames: { roomId: string; stake: number }[] = [];

    for (const room of rooms) {
      const roomStakes: number[] = (Array.isArray((room as any).stakes) && (room as any).stakes.length === 4)
        ? (room as any).stakes.map(Number)
        : DEFAULT_ROOM_STAKES;

      for (const stake of roomStakes) {
        const key = `${room.id}_${stake}`;
        const game = gamesMap.get(key);

        if (!game) {
          missingGames.push({ roomId: room.id, stake });
        } else if (game.status === 'calling') {
          callingGames.push(game);
        } else if (game.status === 'waiting') {
          waitingGames.push({ game, room });
        }
      }
    }

    // ── STEP A & C-READY: PRIORITY 1 — LIVE CALLING & READY-TO-START GAMES ──
    // Fire each game INDEPENDENTLY with its own per-game lock so a slow DB call
    // in one game NEVER stalls ball calling or game start in the other 7 games!
    const dueWaitingGames = waitingGames.filter(wg => {
      const sTime = new Date(wg.game.start_at).getTime();
      return sTime <= now && sTime < now + 86400000;
    });

    for (const cg of callingGames) {
      if (this.callingInFlight.has(cg.id)) continue;
      this.callingInFlight.add(cg.id);
      void this.handleCalling(cg)
        .catch(() => {})
        .finally(() => { this.callingInFlight.delete(cg.id); });
    }

    for (const wg of dueWaitingGames) {
      if (this.waitingInFlight.has(wg.game.id)) continue;
      this.waitingInFlight.add(wg.game.id);
      void this.handleWaiting(wg.game, wg.room)
        .catch(() => {})
        .finally(() => { this.waitingInFlight.delete(wg.game.id); });
    }

    for (const m of missingGames) {
      void this.createGame(m.roomId, m.stake);
    }

    // ── STEP C-BACKGROUND: WAITING BOT JOINS (NON-BLOCKING) ─────────────────
    // Guarded by waitingBusy so slow bot inserts in one room NEVER stall calling in either room!
    if (!this.waitingBusy && (now - this.lastWaitingSweepTime >= 650)) {
      const otherWaiting = waitingGames.filter(wg => !dueWaitingGames.includes(wg));
      if (otherWaiting.length > 0) {
        this.lastWaitingSweepTime = now;
        this.waitingBusy = true;
        Promise.allSettled(otherWaiting.map(wg => this.handleWaiting(wg.game, wg.room)))
          .catch(() => {})
          .finally(() => { this.waitingBusy = false; });
      }
    }

    // ── STEP D: ENGINE WATCHDOG (NON-BLOCKING, EVERY 20 SECONDS) ────────────
    if (!this.watchdogBusy && (now - this.lastWatchdogTime >= 20000)) {
      this.lastWatchdogTime = now;
      this.watchdogBusy = true;
      this.runEngineWatchdog(rooms)
        .catch(() => {})
        .finally(() => { this.watchdogBusy = false; });
    }
  }

  /**
   * Engine Watchdog: Automatically identifies and unsticks frozen/zombie games:
   * 1. Calling games older than 5 minutes (max 75 calls = 225s; any game calling > 5m is stuck).
   * 2. Waiting games with start_at expired > 90s ago that failed to transition.
   */
  private async runEngineWatchdog(rooms: any[]) {
    try {
      const now = Date.now();
      const cutoff5m = new Date(now - 300000).toISOString();

      // 1. Terminate stuck calling games (> 5 mins old)
      const { data: stuckCalling } = await supabase
        .from('bingo_games')
        .select('id, room_id, stake, created_at, updated_at')
        .eq('status', 'calling')
        .lt('created_at', cutoff5m);

      for (const sg of stuckCalling || []) {
        console.warn(`🚨 [Watchdog] Detected stuck calling game #${formatGameId(sg.id)} (Stake: ${sg.stake}). Force finishing.`);
        this.gameLastCallTime.delete(sg.id);
        this.gamePlayersCache.delete(sg.id);
        systemPlayerService.cleanupGame(sg.id);
        systemPlayerService.recordGameFinished(sg.room_id, Number(sg.stake));
        targetedWinnerService.clearGamePlan(sg.id);
        await supabase.from('bingo_games').update({
          status: 'finished',
          winner_first_name: 'Time Limit Expired',
          winner_prize: 0,
          finished_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }).eq('id', sg.id);

        this.scheduleFinishedGameCleanup(sg.id);
        if (sg.room_id) {
          await this.createGame(sg.room_id, Number(sg.stake));
        }
      }

      // 2. Resolve waiting games with start_at expired > 90s ago
      const cutoff90s = new Date(now - 90000).toISOString();
      const { data: stuckWaiting } = await supabase
        .from('bingo_games')
        .select('id, room_id, stake, start_at')
        .eq('status', 'waiting')
        .lt('start_at', cutoff90s);

      for (const sw of stuckWaiting || []) {
        console.warn(`⚠️ [Watchdog] Detected stuck waiting game #${formatGameId(sw.id)} (Stake: ${sw.stake}, start_at expired). Resolving.`);
        const room = rooms.find(r => r.id === sw.room_id);
        await this.handleWaiting(sw, room);
      }

      // 3. Reconcile any queued failed payouts + recent finished real-winner games (when atomic RPC ledger is active)
      await this.reconcilePendingPayouts();
    } catch (wErr) {
      console.warn('[BingoEngine Watchdog] Error running watchdog:', wErr);
    }
  }

  private markSettledKey(key: string) {
    this.settledPayoutKeys.add(key);
    if (this.settledPayoutKeys.size > 5000) {
      const oldest = this.settledPayoutKeys.values().next().value;
      if (oldest) this.settledPayoutKeys.delete(oldest);
    }
  }

  /**
   * Atomically credits a winner prize, rematch refund, or commission with automatic retries
   * and CAS fallback so a winning player NEVER misses their balance update.
   */
  public async creditBingoPayoutWithRetry(params: {
    gameId: string;
    telegramId?: string;
    userId?: string;
    amount: number;
    winIncrement: number;
    payoutType: 'win' | 'split_win' | 'rematch_refund' | 'waiter_win' | 'waiter_split_win' | 'agent_commission' | 'promoter_commission';
    cartelaNumber?: number | null;
  }): Promise<boolean> {
    const cleanTid = params.telegramId ? String(params.telegramId).trim() : '';
    const cleanUid = params.userId ? String(params.userId).trim() : '';
    const targetKey = cleanTid || cleanUid;
    const amount = Math.round(Math.max(0, Number(params.amount) || 0) * 100) / 100;
    const winInc = Math.max(0, Math.floor(Number(params.winIncrement) || 0));

    if (!params.gameId || !targetKey || (amount <= 0 && winInc <= 0)) {
      return false;
    }

    const dedupKey = `${params.gameId}:${targetKey}:${params.payoutType}`;
    if (this.settledPayoutKeys.has(dedupKey)) {
      return true;
    }

    const isPayoutRpcMissing = (err: any) => {
      const code = String(err?.code || '');
      const msg = String(err?.message || '').toLowerCase();
      return (
        code === '42883' ||
        code === 'PGRST202' ||
        code === '42P01' ||
        code === 'PGRST205' ||
        msg.includes('credit_bingo_payout_atomic') ||
        msg.includes('bingo_payout_ledger')
      );
    };

    const retryDelays = [150, 350, 750, 1500];
    let useCasFallback = this.atomicPayoutRpcAvailable === false;

    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      try {
        // 1. Primary path: atomic Postgres ledger + balance credit RPC
        if (!useCasFallback && typeof (supabase as any).rpc === 'function') {
          const { data: rpcData, error: rpcErr } = await supabase.rpc('credit_bingo_payout_atomic', {
            p_game_id: params.gameId,
            p_telegram_id: cleanTid || null,
            p_user_id: cleanUid || null,
            p_amount: amount,
            p_win_inc: winInc,
            p_payout_type: params.payoutType,
            p_cartela_number: params.cartelaNumber ?? null,
          });

          if (!rpcErr && rpcData && (rpcData.success || rpcData.already_credited)) {
            this.atomicPayoutRpcAvailable = true;
            this.markSettledKey(dedupKey);
            this.pendingPayoutRetries.delete(dedupKey);
            return true;
          }

          if (rpcErr && isPayoutRpcMissing(rpcErr)) {
            this.atomicPayoutRpcAvailable = false;
            useCasFallback = true;
          } else if (rpcErr) {
            // Permanent error: user doesn't exist (e.g. deleted user or system bot ID) — NEVER retry forever!
            const errCode = String((rpcErr as any)?.code || '');
            const errMsg = String((rpcErr as any)?.message || '').toLowerCase();
            if (errCode === 'P0001' && errMsg.includes('user not found')) {
              console.warn(`⚠️ [Payout] Skipping permanent missing-user payout ${dedupKey}`);
              this.markSettledKey(dedupKey);
              this.pendingPayoutRetries.delete(dedupKey);
              return false;
            }
            throw rpcErr;
          }
        }

        // 2. Fallback path (pre-migration 056): optimistic Compare-And-Swap update loop
        if (useCasFallback) {
          for (let casRound = 0; casRound < 10; casRound++) {
            const isUidUuid = cleanUid && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanUid);
            const { data: uRow, error: uErr } = await (cleanTid
              ? supabase.from('users').select('id, telegram_id, main_balance, total_wins').eq('telegram_id', cleanTid).maybeSingle()
              : isUidUuid
              ? supabase.from('users').select('id, telegram_id, main_balance, total_wins').eq('id', cleanUid).maybeSingle()
              : supabase.from('users').select('id, telegram_id, main_balance, total_wins').eq('telegram_id', cleanUid).maybeSingle());

            if (uErr) throw uErr;
            if (!uRow) {
              console.error(`❌ [Payout] User row not found for ${dedupKey}`);
              break;
            }

            const prevMain = uRow.main_balance === null || uRow.main_balance === undefined ? 0 : Number(uRow.main_balance);
            const prevWins = uRow.total_wins === null || uRow.total_wins === undefined ? 0 : Number(uRow.total_wins);
            const nextMain = Number((prevMain + amount).toFixed(2));
            const nextWins = prevWins + winInc;

            let updQ = supabase
              .from('users')
              .update({
                main_balance: nextMain,
                total_wins: nextWins,
                updated_at: new Date().toISOString(),
              })
              .eq('id', uRow.id);

            // Optimistic concurrency guard: only match if balance hasn't changed mid-flight
            if (uRow.main_balance !== null && uRow.main_balance !== undefined) {
              updQ = updQ.eq('main_balance', uRow.main_balance);
            }

            const { data: updatedRows, error: updErr } = await updQ.select('id, main_balance');
            if (updErr) throw updErr;
            if (updatedRows && updatedRows.length > 0) {
              this.markSettledKey(dedupKey);
              this.pendingPayoutRetries.delete(dedupKey);
              return true;
            }
            // CAS conflict due to concurrent write -> brief jittered backoff & retry with fresh balance!
            await new Promise((r) => setTimeout(r, 15 * (casRound + 1) + Math.floor(Math.random() * 20)));
          }
          throw new Error(`CAS conflict exhausted for ${dedupKey}`);
        }
      } catch (err: any) {
        console.warn(`⚠️ [Payout] Attempt ${attempt + 1} failed for ${dedupKey}:`, err?.message || err);
      }

      if (attempt < retryDelays.length) {
        await new Promise((r) => setTimeout(r, retryDelays[attempt]));
      }
    }

    // Queue for background watchdog recovery so payout still completes on DB recovery
    const prevQueued = this.pendingPayoutRetries.get(dedupKey);
    this.pendingPayoutRetries.set(dedupKey, {
      gameId: params.gameId,
      telegramId: cleanTid || undefined,
      userId: cleanUid || undefined,
      amount,
      winIncrement: winInc,
      payoutType: params.payoutType,
      cartelaNumber: params.cartelaNumber ?? null,
      attempts: (prevQueued?.attempts || 0) + 1,
    });
    console.error(`🚨 [Payout] Queued ${dedupKey} (+${amount} ETB) for watchdog recovery after retries!`);
    return false;
  }

  private async reconcilePendingPayouts() {
    // 1. Drain explicit queued retry items (with hard cap so no permanent error loops forever)
    if (this.pendingPayoutRetries.size > 0) {
      const entries = Array.from(this.pendingPayoutRetries.entries());
      for (const [key, item] of entries) {
        if (item.attempts >= 5) {
          console.warn(`⚠️ [Watchdog Payout Recovery] Dropping ${key} after ${item.attempts} failed attempts`);
          this.markSettledKey(key);
          this.pendingPayoutRetries.delete(key);
          continue;
        }
        const ok = await this.creditBingoPayoutWithRetry(item);
        if (ok) {
          this.pendingPayoutRetries.delete(key);
          console.log(`✅ [Watchdog Payout Recovery] Successfully credited queued ${key} (+${item.amount} ETB)`);
        }
      }
    }

    // 2. Re-verify recent finished games (works cleanly under BOTH atomic SQL RPC and CAS fallback)
    try {
      const since10m = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      const { data: recentWins } = await supabase
        .from('bingo_games')
        .select('id, winner_telegram_id, winner_first_name, winner_prize, winner_cartela')
        .eq('status', 'finished')
        .gt('winner_prize', 0)
        .gte('finished_at', since10m)
        .limit(30);

      for (const g of recentWins || []) {
        const rawParts = String(g.winner_telegram_id || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        // Exclude ALL system bot IDs: sys_*, Official (10000000*), and Mini HDASE 100 (10000001*, 10000002*, ...)
        const tids = rawParts.filter((s) => !s.startsWith('sys_') && !/^1000000\d+$/.test(s));
        if (tids.length === 0) continue;

        const isSplit =
          rawParts.length > 1 ||
          String(g.winner_telegram_id || '').includes(',') ||
          String(g.winner_first_name || '').includes(' & ');
        const payoutType = isSplit ? 'split_win' : 'win';
        for (const tid of tids) {
          const dedupKey = `${g.id}:${tid}:${payoutType}`;
          if (this.settledPayoutKeys.has(dedupKey)) continue;
          if (this.atomicPayoutRpcAvailable !== true && !this.pendingPayoutRetries.has(dedupKey)) continue;
          await this.creditBingoPayoutWithRetry({
            gameId: g.id,
            telegramId: tid,
            amount: Number(g.winner_prize || 0),
            winIncrement: 1,
            payoutType,
            cartelaNumber: rawParts.length === 1 ? g.winner_cartela : null,
          });
        }
      }
    } catch {}
  }

  public invalidateGamePlayersCache(gameId?: string) {
    if (gameId) {
      this.gamePlayersCache.delete(gameId);
    } else {
      this.gamePlayersCache.clear();
    }
  }

  public async createGame(roomId: string, stake: number) {
    const inflightKey = `${roomId}_${stake}`;
    const existingPromise = this.creatingGamesInFlight.get(inflightKey);
    if (existingPromise) return existingPromise;

    const p = this._createGameInternal(roomId, stake).finally(() => {
      this.creatingGamesInFlight.delete(inflightKey);
    });
    this.creatingGamesInFlight.set(inflightKey, p);
    return p;
  }

  private async _createGameInternal(roomId: string, stake: number) {
    // Prevent duplicate active games: check if a waiting or calling game already exists
    const { data: existing } = await supabase
      .from('bingo_games')
      .select('*')
      .eq('room_id', roomId)
      .eq('stake', stake)
      .in('status', ['waiting', 'calling'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing) {
      return existing;
    }

    const start_at = new Date(Date.now() + 86400000 * 365).toISOString();

    const { data: newGame, error } = await supabase.from('bingo_games').insert({
      room_id: roomId,
      stake,
      prize_pool: 0,
      total_players: 0,
      status: 'waiting',
      called_numbers: [],
      start_at,
    }).select('*').single();

    if (error) {
      console.error(`❌ Failed to create game for room ${roomId} (Stake: ${stake}):`, error);
      return null;
    }

    const displayId = formatGameId(newGame?.id);
    console.log(`🎰 Room ${roomId} Game #${displayId} (Stake: ${stake}) created, waiting for first player`);
    return newGame;
  }

  private async handleWaiting(game: any, room?: any) {
    const cfg = await getSettings();

    // 🤖 System Player Simulation & Waiter Player:
    // If room has Pro Level 1, tick waiting game (handles auto-bustle if enabled & active, or waiter players if off/inactive)
    if (room && systemPlayerService.isRoomProActive(room)) {
      await systemPlayerService.tickWaitingGame(game, room, cfg);
    }

    const startTime = new Date(game.start_at).getTime();
    if (startTime > Date.now() + 86400000) return;
    if (Date.now() < startTime) return;

    let players = await fetchAllPaginatedRows<any>((fromIdx, toIdx) =>
      supabase
        .from('bingo_players')
        .select('id, telegram_id, cartela_number, created_at, bonus_used, main_used, is_system, card_matrix, first_name, is_waiter, waiter_agent_id, system_player_id')
        .eq('game_id', game.id)
        .order('created_at', { ascending: true })
        .range(fromIdx, toIdx)
    );
    let uniquePlayers = new Set(players.map((r: any) => r.telegram_id)).size;

    // Enforce minimum system bots before starting when Auto-Bustle is active (never below min unless in end-time ramp-down)
    if (room && systemPlayerService.isRoomProActive(room)) {
      const botEnforce = systemPlayerService.getMinimumBotEnforcement(game, room);
      if (botEnforce.active) {
        let botUniqueCount = new Set(players.filter((r: any) => r.is_system).map((r: any) => r.telegram_id)).size;
        if (botUniqueCount < botEnforce.minBots) {
          await systemPlayerService.tickWaitingGame(game, room, cfg, true);
          const refreshedRows = await fetchAllPaginatedRows<any>((fromIdx, toIdx) =>
            supabase
              .from('bingo_players')
              .select('id, telegram_id, cartela_number, created_at, bonus_used, main_used, is_system, card_matrix, first_name, is_waiter, waiter_agent_id, system_player_id')
              .eq('game_id', game.id)
              .order('created_at', { ascending: true })
              .range(fromIdx, toIdx)
          );
          players = refreshedRows;
          uniquePlayers = new Set(players.map((r: any) => r.telegram_id)).size;
          botUniqueCount = new Set(players.filter((r: any) => r.is_system).map((r: any) => r.telegram_id)).size;
        }
        if (botUniqueCount < botEnforce.minBots) {
          // Very brief 800ms hold while top-up completes (never stall on Ready...)
          const holdMs = 800;
          await supabase.from('bingo_games').update({
            start_at: new Date(Date.now() + holdMs).toISOString(),
            updated_at: new Date().toISOString(),
          }).eq('id', game.id);
          console.log(`🤖 Game #${formatGameId(game.id)} held 0.8s (${botUniqueCount}/${botEnforce.minBots} bots joined — enforcing min bots)`);
          return;
        }
      }
    }

    const minPlayers = Math.max(2, Number(cfg.min_players || 2));

    if (uniquePlayers < minPlayers) {
      if (players.length === 0) {
        // No players at all — reset timer to far future
        await supabase.from('bingo_games').update({
          start_at: new Date(Date.now() + 86400000 * 365).toISOString(),
          prize_pool: 0,
          total_players: 0,
          updated_at: new Date().toISOString(),
        }).eq('id', game.id);
        return;
      }

      const realPlayers = players.filter((p: any) => !p.is_system);
      const firstJoinedTime = new Date((realPlayers.length > 0 ? realPlayers[0] : players[0]).created_at).getTime();
      const waitingDurationSec = (Date.now() - firstJoinedTime) / 1000;
      const releaseTimeoutSec = Math.max(300, Number(cfg.release_time_s || 300)); // strictly at least 5 minutes (300s)

      // Has the release time (strictly 5 minutes / 300s) expired?
      if (waitingDurationSec >= releaseTimeoutSec) {
        console.log(`⏰ Game #${formatGameId(game.id)} (Stake: ${game.stake}): Release time reached (${Math.round(waitingDurationSec)}s >= ${releaseTimeoutSec}s). Refunding cartelas and releasing player.`);
        await this.refundAndResetGame(game);
        return;
      }

      // Still within release time: extend timer smoothly by 30s
      const remainingSec = Math.min(30, Math.ceil(releaseTimeoutSec - waitingDurationSec));
      await supabase.from('bingo_games').update({
        start_at: new Date(Date.now() + remainingSec * 1000).toISOString(),
        updated_at: new Date().toISOString(),
      }).eq('id', game.id);
      console.log(`🎰 Game #${formatGameId(game.id)} extended by ${remainingSec}s (${Math.round(waitingDurationSec)}s elapsed / ${releaseTimeoutSec}s total release limit)`);
      return;
    }

    // Final invariant check before transition: NEVER transition to 'calling' below minBots outside ramp-down
    if (room && systemPlayerService.isRoomProActive(room)) {
      const finalCheck = systemPlayerService.getMinimumBotEnforcement(game, room);
      if (finalCheck.active) {
        const finalBotCount = new Set(players.filter((r: any) => r.is_system).map((r: any) => r.telegram_id)).size;
        if (finalBotCount < finalCheck.minBots) {
          return;
        }
      }
    }

    // 2+ unique players (real, bot, or real + bot): START GAME!
    // Atomically lock status waiting -> calling FIRST so late /join calls cannot sneak in after snapshot!
    const totalCartelas = players.length;
    const rawPot = totalCartelas * Number(game.stake);
    const prizePercent = uniquePlayers >= 3 ? Number(cfg.prize_percent || 80) : 100;
    const prizePool = Math.floor((rawPot * prizePercent) / 100);

    // Give weak-connection clients ~1.8s to transition & play "Game Start" voice before Ball #1 fires!
    const intervalMs = Number(cfg.call_interval_ms || 3000);
    this.gameLastCallTime.set(game.id, Date.now() - Math.max(0, intervalMs - 1800));

    const { data: startedRows, error: startErr } = await supabase.from('bingo_games').update({
      status: 'calling',
      called_numbers: [],
      prize_pool: prizePool,
      total_players: uniquePlayers,
      updated_at: new Date().toISOString(),
    }).eq('id', game.id).eq('status', 'waiting').select('id');

    if (startErr) {
      console.error(`❌ Error starting Game #${formatGameId(game.id)}:`, startErr);
      return;
    }
    if (!startedRows || startedRows.length === 0) {
      return;
    }
    game.status = 'calling';

    // Reload canonical committed bingo_players snapshot AFTER status='calling' lock
    // so ANY late real player who joined in the final millisecond is 100% included in gamePlayersCache!
    try {
      const canonicalPlayers = await fetchAllPaginatedRows<any>((fromIdx, toIdx) =>
        supabase
          .from('bingo_players')
          .select('id, telegram_id, cartela_number, card_matrix, first_name, is_system, is_waiter, waiter_agent_id, system_player_id')
          .eq('game_id', game.id)
          .order('created_at', { ascending: true })
          .range(fromIdx, toIdx)
      );
      if (canonicalPlayers && canonicalPlayers.length > 0) {
        players = canonicalPlayers;
        uniquePlayers = new Set(players.map((r: any) => r.telegram_id)).size;
        const freshRawPot = players.length * Number(game.stake);
        const freshPercent = uniquePlayers >= 3 ? Number(cfg.prize_percent || 80) : 100;
        const freshPrizePool = Math.floor((freshRawPot * freshPercent) / 100);
        if (freshPrizePool !== prizePool || uniquePlayers !== Number(game.total_players || 0)) {
          await supabase.from('bingo_games').update({
            prize_pool: freshPrizePool,
            total_players: uniquePlayers,
            updated_at: new Date().toISOString(),
          }).eq('id', game.id);
        }
      }
    } catch {}

    this.gamePlayersCache.set(game.id, players);
    systemPlayerService.clearWaitingBotCache(game.id);
    invalidatePoolsCache(game.id);
    console.log(`🎰 Game #${formatGameId(game.id)} started with ${uniquePlayers} unique players (min: ${minPlayers})! Stake: ${game.stake} ETB | Derash: ${prizePool} ETB | First ball in ~0.6s.`);
  }

  private async refundAndResetGame(game: any) {
    const stake = Number(game.stake);
    const botToken = process.env.BOT_TOKEN;

    // 1. ATOMIC DELETE FIRST: Delete all players for this game and retrieve only those actually deleted!
    // This guarantees that concurrent cancel requests (/leave) cannot double-refund!
    const { data: deletedRows, error: delErr } = await supabase
      .from('bingo_players')
      .delete()
      .eq('game_id', game.id)
      .select('id, telegram_id, cartela_number, bonus_used, main_used, is_system, is_waiter, waiter_agent_id, waiter_stake_deducted');

    if (delErr) {
      console.error(`❌ Error deleting players during refund for game #${formatGameId(game.id)}:`, delErr);
      return;
    }

    const players = deletedRows || [];
    if (players.length === 0) {
      console.log(`ℹ️ No players left to refund for expired game #${formatGameId(game.id)} (already cancelled).`);
      await supabase.from('bingo_games').update({
        start_at: new Date(Date.now() + 86400000 * 365).toISOString(),
        prize_pool: 0,
        total_players: 0,
        real_players_count: 0,
        system_players_count: 0,
        updated_at: new Date().toISOString()
      }).eq('id', game.id);
      return;
    }

    // Filter only REAL players for refund
    const realPlayers = players.filter((p: any) => !p.is_system);

    // Group real players by telegram_id — summing bonus_used and main_used per user
    const userRefunds: Record<string, { bonusAmt: number; mainAmt: number; count: number }> = {};
    for (const p of realPlayers) {
      if (!userRefunds[p.telegram_id]) {
        userRefunds[p.telegram_id] = { bonusAmt: 0, mainAmt: 0, count: 0 };
      }
      let m = Number(p.main_used || 0);
      let b = Number(p.bonus_used || 0);
      if (m === 0 && b === 0) m = stake;
      if (m + b > stake) m = Math.max(0, stake - b);
      userRefunds[p.telegram_id].bonusAmt += b;
      userRefunds[p.telegram_id].mainAmt  += m;
      userRefunds[p.telegram_id].count    += 1;
    }

    // Refund each real user back to the SAME wallet they originally paid from
    for (const [telegramId, { bonusAmt, mainAmt, count }] of Object.entries(userRefunds)) {
      const totalRefund = bonusAmt + mainAmt;
      const { data: u } = await supabase
        .from('users')
        .select('main_balance, bonus_balance')
        .eq('telegram_id', telegramId)
        .single();

      if (u) {
        await supabase.from('users').update({
          main_balance: Number(u.main_balance || 0) + mainAmt,
          bonus_balance: Number(u.bonus_balance || 0) + bonusAmt,
        }).eq('telegram_id', telegramId);
      }

      if (botToken) {
        try {
          await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: telegramId,
              text: `⏰ Game #${formatGameId(game.id)} expired (no second player joined). Your ${totalRefund} ETB (${count} cartela${count > 1 ? 's' : ''}) has been refunded.`,
            }),
          });
        } catch {}
      }
    }

    // Refund waiter players back to the Room Owner / Agent Balance
    const waiterPlayers = players.filter((p: any) => p.is_waiter && p.waiter_agent_id);
    for (const wp of waiterPlayers) {
      const stakeToRefund = Number(wp.waiter_stake_deducted || wp.main_used || stake || 0);
      if (stakeToRefund > 0) {
        try {
          const { data: agent } = await supabase
            .from('users')
            .select('id, main_balance')
            .eq('id', wp.waiter_agent_id)
            .maybeSingle();

          if (agent) {
            const refundedBal = Number(agent.main_balance || 0) + stakeToRefund;
            await supabase.from('users').update({ main_balance: refundedBal }).eq('id', agent.id);
            console.log(`↩️ Refunded ${stakeToRefund} ETB to Agent ${agent.id} for cancelled Waiter Player cartela #${wp.cartela_number}`);
          }
        } catch (rfErr) {
          console.error('Error refunding agent for waiter cartela:', rfErr);
        }
      }
    }

    // Reset game state
    await supabase.from('bingo_games').update({
      start_at: new Date(Date.now() + 86400000 * 365).toISOString(),
      prize_pool: 0,
      total_players: 0,
      real_players_count: 0,
      system_players_count: 0,
      status: 'waiting',
      called_numbers: [],
      updated_at: new Date().toISOString(),
    }).eq('id', game.id);

    systemPlayerService.cleanupGame(game.id);
    this.gameLastCallTime.delete(game.id);
    this.gamePlayersCache.delete(game.id);
  }

  private async handleCalling(game: any) {
    try {
      const called: number[] = (game.called_numbers || []).map(Number);
      const cfg = await getSettings();

      // Check if interval has passed since last called ball
      const callIntervalMs = Number(cfg.call_interval_ms || 3000);
      const lastCalledTime = this.gameLastCallTime.get(game.id) || 0;
      const timeSinceLastCall = Date.now() - lastCalledTime;

      // FIRST BALL FIX: If called is empty (ball #1), call immediately with 0 delay!
      // 200ms jitter compensation ensures a 3.0s setting fires right on ~3.0s instead of waiting an extra 1.0s tick!
      if (called.length > 0 && lastCalledTime > 0 && timeSinceLastCall < Math.max(800, callIntervalMs - 200)) {
        return;
      }

      if (called.length >= 75) {
        // All 75 numbers called — finish with no winner
        console.log(`🎰 Game #${formatGameId(game.id)} finished: all 75 numbers called with no winner.`);
        this.gameLastCallTime.delete(game.id);
    this.gamePlayersCache.delete(game.id);
        await supabase.from('bingo_games').update({
          status: 'finished',
          winner_first_name: 'No Winner',
          winner_prize: 0,
          finished_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }).eq('id', game.id);
        systemPlayerService.cleanupGame(game.id);
        systemPlayerService.recordGameFinished(game.room_id, Number(game.stake));
        await targetedWinnerService.recordGameFinished(game.id, game.room_id, Number(game.stake), []);
        this.scheduleFinishedGameCleanup(game.id);
        await this.incrementRoomGames(game.room_id);
        if (game.room_id) {
          await this.createGame(game.room_id, game.stake);
        }
        return;
      }

      // Ensure players are cached so targeted-win rules & checkWinners share one snapshot
      const cachedPlayers = await this.getOrLoadPlayers(game.id);

      // Hard guard: if any eligible winner (system bot or auto real player) ALREADY completed a Bingo pattern
      // on the existing `called` numbers (e.g., after a transient claim retry), finish immediately on that
      // exact ball instead of calling an unrelated extra ball that isn't on the winner's cartela!
      if (called.length > 0 && cachedPlayers.length > 0) {
        const preMask = buildCalledMask(called);
        const alreadyWinning = cachedPlayers.some(
          (p) =>
            (p.is_system || !this.isPlayerManual(p.telegram_id, game.id, (p as any).is_manual)) &&
            checkBingoWithMask(p.card_matrix as number[][], preMask)
        );
        if (alreadyWinning) {
          const sysOnlyNow = await targetedWinnerService.shouldEnforceSystemOnlyOnOutcome(
            game.id,
            Number(game.stake),
            cachedPlayers
          );
          const hasEligibleWinner = sysOnlyNow
            ? cachedPlayers.some((p) => Boolean(p.is_system) && checkBingoWithMask(p.card_matrix as number[][], preMask))
            : true;
          if (hasEligibleWinner) {
            await this.checkWinners(game.id, called, game.prize_pool, game.stake, game.room_id);
            return;
          }
        }
      }

      const targetPlan = cachedPlayers.length > 0
        ? await targetedWinnerService.getOrInitPlanForCallingGame(game, cachedPlayers, called)
        : null;

      // Pick next uncalled number (uses pattern-guided selector if an active Targeted Winner or System-Only rule applies)
      let nextNumber: number;
      if (targetPlan) {
        nextNumber = selectTargetedNextNumber(targetPlan, called, cachedPlayers, {
          earlyCall8Enabled: Boolean(cfg.early_call_8_enabled),
        });
      } else {
        const calledSet = new Set(called);
        const uncalled: number[] = [];
        for (let i = 1; i <= 75; i++) {
          if (!calledSet.has(i)) uncalled.push(i);
        }
        nextNumber = uncalled[Math.floor(Math.random() * uncalled.length)];
      }

      // Hard pre-call verification guard:
      // During System-Only or Targeted-Winner games, NEVER emit a ball that makes any non-winner
      // real player fulfill a Bingo pattern as long as any safer uncalled number exists.
      const sysWindowGuardActive =
        (!targetPlan || targetPlan.systemOnlyMode) &&
        cachedPlayers.some((p) => p.is_system) &&
        (await targetedWinnerService.isSystemWinWindowActiveForStake(Number(game.stake)));

      if ((targetPlan || sysWindowGuardActive) && cachedPlayers.length > 0) {
        const isSysOnly = targetPlan ? Boolean(targetPlan.systemOnlyMode) : true;
        const protectedPlayers = isSysOnly
          ? cachedPlayers.filter((p) => !p.is_system)
          : cachedPlayers.filter((p) => !p.is_system && String(p.telegram_id) !== String(targetPlan!.telegramId));

        if (protectedPlayers.length > 0) {
          const baseCalledMask = buildCalledMask(called);
          const wouldRealComplete = (candidate: number) => {
            baseCalledMask[candidate] = 1;
            let hit = false;
            for (let i = 0; i < protectedPlayers.length; i++) {
              if (checkBingoWithMask(protectedPlayers[i].card_matrix as number[][], baseCalledMask)) {
                hit = true;
                break;
              }
            }
            baseCalledMask[candidate] = 0;
            return hit;
          };

          if (wouldRealComplete(nextNumber)) {
            const safeAlternates: number[] = [];
            for (let i = 1; i <= 75; i++) {
              if (!baseCalledMask[i] && !wouldRealComplete(i)) {
                safeAlternates.push(i);
              }
            }
            if (safeAlternates.length > 0) {
              if (isSysOnly) {
                const sysBots = cachedPlayers.filter((p) => p.is_system);
                const safeBotWin = safeAlternates.find((b) => {
                  baseCalledMask[b] = 1;
                  const won = sysBots.some((bot) => checkBingoWithMask(bot.card_matrix as number[][], baseCalledMask));
                  baseCalledMask[b] = 0;
                  return won;
                });
                nextNumber = safeBotWin ?? safeAlternates[Math.floor(Math.random() * safeAlternates.length)];
              } else if (targetPlan) {
                const targetRows = cachedPlayers.filter((p) => String(p.telegram_id) === String(targetPlan.telegramId));
                const safeTargetWin = safeAlternates.find((b) => {
                  baseCalledMask[b] = 1;
                  const won = targetRows.some((tr) => checkBingoWithMask(tr.card_matrix as number[][], baseCalledMask));
                  baseCalledMask[b] = 0;
                  return won;
                });
                nextNumber = safeTargetWin ?? safeAlternates[Math.floor(Math.random() * safeAlternates.length)];
              }
            }
          }
        }
      }

      // Strict sanity guard: guarantee nextNumber is an uncalled integer in 1..75
      const existingCalledSet = new Set(called.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 75));
      if (!Number.isInteger(nextNumber) || nextNumber < 1 || nextNumber > 75 || existingCalledSet.has(nextNumber)) {
        const fallbackUncalled: number[] = [];
        for (let i = 1; i <= 75; i++) {
          if (!existingCalledSet.has(i)) fallbackUncalled.push(i);
        }
        if (fallbackUncalled.length === 0) return;
        nextNumber = fallbackUncalled[Math.floor(Math.random() * fallbackUncalled.length)];
      }

      const newCalled = [...Array.from(existingCalledSet), nextNumber];

      const { error: updErr } = await supabase.from('bingo_games').update({
        called_numbers: newCalled,
        updated_at: new Date().toISOString(),
      }).eq('id', game.id).eq('status', 'calling');

      if (updErr) {
        console.error(`❌ Failed to update called numbers for Game #${formatGameId(game.id)}:`, updErr);
        return;
      }

      this.gameLastCallTime.set(game.id, Date.now());

      // Check winners after calling this number
      await this.checkWinners(game.id, newCalled, game.prize_pool, game.stake, game.room_id);
    } catch (err) {
      console.error(`❌ Error in handleCalling for Game #${formatGameId(game.id)}:`, err);
    }
  }

  private async getOrLoadPlayers(gameId: string): Promise<any[]> {
    let players = this.gamePlayersCache.get(gameId);
    if (players && players.length > 0) return players;

    try {
      players = await fetchAllPaginatedRows<any>((fromIdx, toIdx) =>
        supabase
          .from('bingo_players')
          .select('id, telegram_id, cartela_number, card_matrix, first_name, is_system, is_waiter, waiter_agent_id, system_player_id')
          .eq('game_id', gameId)
          .range(fromIdx, toIdx)
      );
    } catch (plErr) {
      console.error(`❌ Error fetching players for Game #${formatGameId(gameId)}:`, plErr);
      return [];
    }
    if (players.length > 0) {
      this.gamePlayersCache.set(gameId, players);
    }
    return players;
  }

  private async checkWinners(
    gameId: string,
    called: number[],
    prizePool: number,
    stake: number,
    roomId?: string,
  ) {
    try {
      const players = await this.getOrLoadPlayers(gameId);

      if (!players || players.length === 0) {
        // If a calling game has 0 players, don't keep calling 75 balls for ghost!
        console.warn(`⚠️ Game #${formatGameId(gameId)} has 0 players in calling status. Finishing ghost game.`);
        this.gameLastCallTime.delete(gameId);
        this.gamePlayersCache.delete(gameId);
        systemPlayerService.cleanupGame(gameId);
        systemPlayerService.recordGameFinished(roomId, Number(stake));
        targetedWinnerService.clearGamePlan(gameId);
        await supabase.from('bingo_games').update({
          status: 'finished',
          winner_first_name: 'No Players',
          winner_prize: 0,
          finished_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }).eq('id', gameId);
        this.scheduleFinishedGameCleanup(gameId);
        if (roomId) await this.createGame(roomId, stake);
        return;
      }

    // System bots check automatically. Real players check automatically ONLY if auto mode is on.
    const calledMask = buildCalledMask(called);
    const winningRows = players.filter(
      (p) => (p.is_system || !this.isPlayerManual(p.telegram_id, gameId, (p as any).is_manual)) &&
             checkBingoWithMask(p.card_matrix as number[][], calledMask)
    );
    if (winningRows.length === 0) return;

    // Deduplicate by telegram_id: if same user/bot wins with 2 cartelas, pick one (preferring targeted cartela if active)
    const activePlan = targetedWinnerService.getGamePlan(gameId);
    const sysOnlyWindow = await targetedWinnerService.shouldEnforceSystemOnlyOnOutcome(
      gameId,
      Number(stake),
      players
    );

    // During active 24h System-Win Window (when no Targeted Real Player has priority), bots only win
    let candidateRows = winningRows;
    if (sysOnlyWindow) {
      candidateRows = winningRows.filter((w) => Boolean(w.is_system));
      if (candidateRows.length === 0) {
        return;
      }
    }

    // Strict consistency guard: prefer winners whose Bingo pattern was ACTUALLY completed by the final called ball
    // so the winning card shown in the celebration popup always contains the final announced number!
    const lastBall = called.length > 0 ? Number(called[called.length - 1]) : 0;
    if (lastBall >= 1 && lastBall <= 75 && candidateRows.length > 0) {
      const prevMask = buildCalledMask(called.slice(0, -1));
      const completedByLastBall = candidateRows.filter((w) =>
        isWinningPatternCompletedByBall(w.card_matrix as number[][], prevMask, lastBall)
      );
      if (completedByLastBall.length > 0) {
        candidateRows = completedByLastBall;
      } else {
        const containsLastBall = candidateRows.filter((w) =>
          cardContainsNumber(w.card_matrix as number[][], lastBall)
        );
        if (containsLastBall.length > 0) {
          candidateRows = containsLastBall;
        }
      }
    }

    const orderedRows = activePlan
      ? [...candidateRows].sort((a, b) => {
          const aMatch = String(a.telegram_id) === activePlan.telegramId && Number(a.cartela_number) === activePlan.cartelaNumber ? 0 : 1;
          const bMatch = String(b.telegram_id) === activePlan.telegramId && Number(b.cartela_number) === activePlan.cartelaNumber ? 0 : 1;
          return aMatch - bMatch;
        })
      : candidateRows;

    const seenTelegramIds = new Set<string>();
    let winners: typeof winningRows = [];
    for (const row of orderedRows) {
      const cleanTid = String(row.telegram_id || '').trim();
      if (!cleanTid) continue;
      if (!seenTelegramIds.has(cleanTid)) {
        seenTelegramIds.add(cleanTid);
        winners.push(row);
      }
    }

    // If a Targeted Winner hit Bingo on the same call as another player, give solo priority to the targeted user
    if (activePlan && !activePlan.systemOnlyMode && winners.length > 1 && winners.some(w => String(w.telegram_id).trim() === String(activePlan.telegramId).trim())) {
      winners = winners.filter(w => String(w.telegram_id).trim() === String(activePlan.telegramId).trim());
    }

    // Strictly guarantee during Bot-Only window that a real player and a bot NEVER share a win,
    // and pick ONE clean bot winner so Bot-Only NEVER triggers a 5-bot REMATCH or multi-bot TIE!
    if (sysOnlyWindow && winners.some(w => Boolean(w.is_system))) {
      const botOnlyWinners = winners.filter(w => Boolean(w.is_system));
      winners = botOnlyWinners.length > 1 ? [botOnlyWinners[0]] : botOnlyWinners;
    } else if (!sysOnlyWindow && winners.length >= 5) {
      // Outside Bot-Only: do not let unbacked auto-bustle bots push 1-4 real/waiter winners into a 5-way REMATCH!
      const humanOrWaiters = winners.filter(w => !w.is_system || (w as any).is_waiter);
      const autoBots = winners.filter(w => Boolean(w.is_system) && !(w as any).is_waiter);
      if (humanOrWaiters.length >= 1 && humanOrWaiters.length <= 4) {
        const extraBotSlots = Math.max(0, 4 - humanOrWaiters.length);
        winners = [...humanOrWaiters, ...autoBots.slice(0, extraBotSlots)];
      } else if (humanOrWaiters.length === 0 && autoBots.length >= 5) {
        winners = [autoBots[0]];
      }
    }

    const realPlayers = players.filter(p => !p.is_system);
    const realUniqueCount = new Set(realPlayers.map(p => p.telegram_id)).size;
    const realCartelasCount = realPlayers.length;

    const systemPlayers = players.filter(p => p.is_system);
    const systemPlayersCount = new Set(systemPlayers.map(p => p.telegram_id)).size;

    const waiterPlayers = players.filter((p: any) => p.is_waiter);
    const waiterPlayersCount = new Set(waiterPlayers.map((p: any) => p.telegram_id)).size;
    const autoBustleBotsCount = systemPlayersCount - waiterPlayersCount;

    const totalUniqueCount = realUniqueCount + systemPlayersCount;
    const totalCartelasCount = players.length;
    const rawPot = totalCartelasCount * stake;
    const cfg = await getSettings();
    // Derash is 100% (0% commission) for 2 players; 80% (or prize_percent) for 3+ players
    const prizePercent = totalUniqueCount >= 3 ? Number(cfg.prize_percent || 80) : 100;
    const prize = Math.floor((rawPot * prizePercent) / 100);

    const token = process.env.BOT_TOKEN;

    const notify = async (chatId: string, text: string) => {
      try {
        if (token && !chatId.startsWith('sys_') && !chatId.startsWith('10000000')) {
          const ctrl = new AbortController();
          const tid = setTimeout(() => ctrl.abort(), 3500);
          try {
            await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ chat_id: chatId, text }),
              signal: ctrl.signal,
            });
          } finally {
            clearTimeout(tid);
          }
        }
      } catch {}
    };

    // ── CASE 1: Single winner ──────────────────────────────────────────────────
    if (winners.length === 1) {
      const w = winners[0];
      const cfg = await getSettings();
      let finalPrize = prize;
      let isEarlyCall = false;

      // Early call bonuses
      if (cfg.early_call_8_enabled && called.length <= 8) {
        const rewards8 = cfg.early_call_8_rewards as Record<string, number>;
        const rew = rewards8[String(stake)] || rewards8[stake.toString()];
        if (rew) { finalPrize = Number(rew); isEarlyCall = true; }
      } else if (cfg.early_call_10_enabled && called.length <= 10) {
        const rewards10 = cfg.early_call_10_rewards as Record<string, number>;
        const rew = rewards10[String(stake)] || rewards10[stake.toString()];
        if (rew) { finalPrize = Number(rew); isEarlyCall = true; }
      }

      const isWinnerSystem = Boolean(w.is_system);
      let roomOwnerRiskAmount = 0;

      // Room owner risk logic (default 0%):
      // Applies ONLY if real player won AND at least one unbacked auto-bustle bot was in this game!
      // If only waiter players (backed by agent balance) were present, no extra deduction!
      // NEVER applies to HDASE BINGO official room (never deducts admin balance)
      const isOfficialHdaseRoom = OFFICIAL_ROOM_IDS.includes(String(roomId || ''));
      if (!isWinnerSystem && autoBustleBotsCount >= 1 && roomId && !isOfficialHdaseRoom) {
        try {
          const { data: roomData } = await supabase
            .from('rooms')
            .select('room_name, agent_id, system_players_risk_percent')
            .eq('id', roomId)
            .maybeSingle();

          const isPlatformRoom = roomData?.agent_id === '5b3ac1f4-6a29-4929-9fc4-5043c0118572' || roomData?.room_name === 'HDASE BINGO' || roomData?.room_name === 'HDASE 100';
          if (roomData && roomData.agent_id && !isPlatformRoom) {
            const riskPercent = Number(roomData.system_players_risk_percent ?? 0);
            roomOwnerRiskAmount = Math.round(((finalPrize * riskPercent) / 100) * 100) / 100;

            const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(roomData.agent_id);
            const agentQuery = isUuid
              ? supabase.from('users').select('id, main_balance').eq('id', roomData.agent_id)
              : supabase.from('users').select('id, main_balance').eq('telegram_id', roomData.agent_id);

            const { data: agentUser } = await agentQuery.maybeSingle();
            if (agentUser) {
              const newBal = Math.max(0, Number(agentUser.main_balance || 0) - roomOwnerRiskAmount);
              await supabase.from('users').update({ main_balance: newBal }).eq('id', agentUser.id);
              console.log(`⚠️ Room Owner Risk: Agent ${agentUser.id} deducted -${roomOwnerRiskAmount} ETB (${riskPercent}% risk on ${finalPrize} ETB won by real user with ${autoBustleBotsCount} bots)`);
            }
          }
        } catch (riskErr) {
          console.error('Error applying room owner risk:', riskErr);
        }
      }

      const { data: claim, error: claimErr } = await supabase.from('bingo_games').update({
        status:             'finished',
        called_numbers:     called,
        prize_pool:         finalPrize,
        winner_telegram_id: w.telegram_id,
        winner_first_name:  isEarlyCall ? `🚀 EARLY BINGO: ${w.first_name}` : w.first_name,
        winner_cartela:     w.cartela_number,
        winner_prize:       finalPrize,
        room_owner_risk_amount: roomOwnerRiskAmount,
        real_players_count: realUniqueCount,
        system_players_count: systemPlayersCount,
        waiter_players_count: waiterPlayersCount,
        finished_at:        new Date().toISOString(),
        updated_at:         new Date().toISOString(),
      }).eq('id', gameId).eq('status', 'calling').select('id');

      if (claimErr || !claim || claim.length === 0) return;

      if (isWinnerSystem) {
        // System bot won: update system_players.total_won
        if (w.system_player_id) {
          try {
            const { data: sp } = await supabase.from('system_players').select('total_won').eq('id', w.system_player_id).maybeSingle();
            if (sp) {
              await supabase.from('system_players').update({
                total_won: Number(sp.total_won || 0) + finalPrize
              }).eq('id', w.system_player_id);
            }
          } catch {}
        }

        // If winner was a Waiter Player backed by the Agent Balance:
        // Credit the entire Derash pot atomically to the Agent's main_balance!
        if ((w as any).is_waiter && (w as any).waiter_agent_id) {
          const credited = await this.creditBingoPayoutWithRetry({
            gameId,
            userId: String((w as any).waiter_agent_id),
            amount: finalPrize,
            winIncrement: 0,
            payoutType: 'waiter_win',
            cartelaNumber: w.cartela_number,
          });
          if (credited) {
            console.log(`💰 Waiter Player Won: Agent ${(w as any).waiter_agent_id} credited +${finalPrize} ETB (Derash pot) to main_balance!`);
          }
        }

        console.log(`🤖 ${(w as any).is_waiter ? 'Waiter Player' : 'System Bot'} "${w.first_name}" won Game #${formatGameId(gameId)}: ${finalPrize} ETB on Cartela #${w.cartela_number}`);
      } else {
        // Real user won: atomically award full derash to wallet (with retries + CAS fallback)
        const credited = await this.creditBingoPayoutWithRetry({
          gameId,
          telegramId: String(w.telegram_id),
          amount: finalPrize,
          winIncrement: 1,
          payoutType: 'win',
          cartelaNumber: w.cartela_number,
        });

        if (!credited) {
          console.error(`🚨 CRITICAL: Winner ${w.telegram_id} credit queued for watchdog recovery on Game #${formatGameId(gameId)} (${finalPrize} ETB)`);
        }

        const msg = isEarlyCall
          ? `🚀 EARLY CALL BINGO (${called.length} calls)! You won ${finalPrize} ETB on Cartela #${w.cartela_number}!`
          : `🎉 BINGO! You won ${finalPrize} ETB on Cartela #${w.cartela_number}!`;
        void notify(String(w.telegram_id), msg);
        console.log(`🏆 Real Player "${w.first_name}" won Game #${formatGameId(gameId)}: ${finalPrize} ETB (Credited: ${credited}, Risk: -${roomOwnerRiskAmount} ETB)`);
      }

      // Immediately open the next waiting game FIRST so players never see a stuck/refresh gap!
      if (roomId) {
        void this.createGame(roomId, stake);
      }

      // Commission: ONLY taken from real players if real unique players >= 3 (above 2 players)
      await this.awardAgentCommission(roomId, realCartelasCount, stake, gameId, realUniqueCount);
      await recordInviterWagersForFinishedGame(realPlayers, stake);
      await this.incrementRoomGames(roomId);
      systemPlayerService.cleanupGame(gameId);
      systemPlayerService.recordGameFinished(roomId, Number(stake));
      await targetedWinnerService.recordGameFinished(gameId, roomId, Number(stake), [w.telegram_id]);
      this.gameLastCallTime.delete(gameId);
      this.gamePlayersCache.delete(gameId);
      invalidatePoolsCache(gameId);
      this.scheduleFinishedGameCleanup(gameId);
      return;
    }

    // ── CASE 2: 2 to 4 winners — split prize equally ─────────────────────────
    if (winners.length >= 2 && winners.length <= 4) {
      const splitPrize = Math.floor(prize / winners.length);
      const w1 = winners[0];
      const winnerNames = winners.map(w => w.first_name).join(' & ');
      const winnerTelegramIds = winners.map(w => w.telegram_id).join(',');

      let totalRoomOwnerRisk = 0;
      const isOfficialHdaseRoom2 = OFFICIAL_ROOM_IDS.includes(String(roomId || ''));
      for (const w of winners) {
        if (!w.is_system && systemPlayersCount >= 1 && roomId && !isOfficialHdaseRoom2) {
          try {
            const { data: roomData } = await supabase.from('rooms').select('room_name, agent_id, system_players_risk_percent').eq('id', roomId).maybeSingle();
            const isPlatformRoom = roomData?.agent_id === '5b3ac1f4-6a29-4929-9fc4-5043c0118572' || roomData?.room_name === 'HDASE BINGO' || roomData?.room_name === 'HDASE 100';
            if (roomData?.agent_id && !isPlatformRoom) {
              const riskPercent = Number(roomData.system_players_risk_percent ?? 0);
              const riskShare = Math.round(((splitPrize * riskPercent) / 100) * 100) / 100;
              totalRoomOwnerRisk += riskShare;

              const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(roomData.agent_id);
              const agentQuery = isUuid
                ? supabase.from('users').select('id, main_balance').eq('id', roomData.agent_id)
                : supabase.from('users').select('id, main_balance').eq('telegram_id', roomData.agent_id);

              const { data: agentUser } = await agentQuery.maybeSingle();
              if (agentUser) {
                const newBal = Math.max(0, Number(agentUser.main_balance || 0) - riskShare);
                await supabase.from('users').update({ main_balance: newBal }).eq('id', agentUser.id);
              }
            }
          } catch {}
        }
      }

      const { data: claim, error: claimErr } = await supabase.from('bingo_games').update({
        status:             'finished',
        called_numbers:     called,
        prize_pool:         prize,
        winner_telegram_id: winnerTelegramIds,
        winner_first_name:  winnerNames,
        winner_cartela:     w1.cartela_number,
        winner_prize:       splitPrize,
        room_owner_risk_amount: totalRoomOwnerRisk,
        real_players_count: realUniqueCount,
        system_players_count: systemPlayersCount,
        waiter_players_count: waiterPlayersCount,
        finished_at:        new Date().toISOString(),
        updated_at:         new Date().toISOString(),
      }).eq('id', gameId).eq('status', 'calling').select('id');

      if (claimErr || !claim || claim.length === 0) return;

      // Credit ALL winners concurrently FIRST before firing Telegram notifications so Winner #2/#3/#4 never wait!
      await Promise.all(
        winners.map(async (w) => {
          if (w.is_system) {
            if (w.system_player_id) {
              try {
                const { data: sp } = await supabase.from('system_players').select('total_won').eq('id', w.system_player_id).maybeSingle();
                if (sp) {
                  await supabase.from('system_players').update({
                    total_won: Number(sp.total_won || 0) + splitPrize
                  }).eq('id', w.system_player_id);
                }
              } catch {}
            }

            // If waiter bot tied: atomically credit split prize to the Agent's main_balance!
            if ((w as any).is_waiter && (w as any).waiter_agent_id) {
              const credited = await this.creditBingoPayoutWithRetry({
                gameId,
                userId: String((w as any).waiter_agent_id),
                amount: splitPrize,
                winIncrement: 0,
                payoutType: 'waiter_split_win',
                cartelaNumber: w.cartela_number,
              });
              if (credited) {
                console.log(`💰 Waiter Player Split Won: Agent ${(w as any).waiter_agent_id} credited +${splitPrize} ETB to main_balance!`);
              }
            }
          } else {
            const credited = await this.creditBingoPayoutWithRetry({
              gameId,
              telegramId: String(w.telegram_id).trim(),
              amount: splitPrize,
              winIncrement: 1,
              payoutType: 'split_win',
              cartelaNumber: w.cartela_number,
            });
            if (!credited) {
              console.error(`🚨 CRITICAL: Split winner ${w.telegram_id} credit queued on Game #${formatGameId(gameId)} (${splitPrize} ETB)`);
            } else {
              console.log(`💰 Split Winner ${w.telegram_id} (${w.first_name}) credited +${splitPrize} ETB on Game #${formatGameId(gameId)}`);
            }
          }
        })
      );

      // Fire Telegram notifications in parallel non-blocking after all balances are updated
      void Promise.allSettled(
        winners
          .filter((w) => !w.is_system)
          .map((w) =>
            notify(
              String(w.telegram_id).trim(),
              `🎉 BINGO! You tied with ${winners.length - 1} other player(s)! You each won ${splitPrize} ETB on Cartela #${w.cartela_number}!`
            )
          )
      );

      console.log(`🤝 Game #${formatGameId(gameId)}: ${winners.length}-way tie — ${winnerNames} — ${splitPrize} ETB each`);
      // Immediately open the next waiting game FIRST so players never see a stuck/refresh gap!
      if (roomId) {
        void this.createGame(roomId, stake);
      }

      await this.awardAgentCommission(roomId, realCartelasCount, stake, gameId, realUniqueCount);
      await recordInviterWagersForFinishedGame(realPlayers, stake);
      await this.incrementRoomGames(roomId);
      systemPlayerService.cleanupGame(gameId);
      systemPlayerService.recordGameFinished(roomId, Number(stake));
      await targetedWinnerService.recordGameFinished(gameId, roomId, Number(stake), winners.map(w => w.telegram_id));
      this.gameLastCallTime.delete(gameId);
      this.gamePlayersCache.delete(gameId);
      invalidatePoolsCache(gameId);
      this.scheduleFinishedGameCleanup(gameId);
      return;
    }

    // ── CASE 3: 5 or more winners — REMATCH ──────────────────────────────────
    console.log(`🔄 Game #${formatGameId(gameId)}: ${winners.length}-way tie (5+ players) — triggering REMATCH`);

    const { data: claim, error: claimErr } = await supabase.from('bingo_games').update({
      status:            'finished',
      winner_first_name: 'REMATCH',
      winner_prize:      0,
      winner_cartela:    null,
      room_owner_risk_amount: 0,
      real_players_count: realUniqueCount,
      system_players_count: systemPlayersCount,
      finished_at:       new Date().toISOString(),
      updated_at:        new Date().toISOString(),
    }).eq('id', gameId).eq('status', 'calling').select('id');

    if (claimErr || !claim || claim.length === 0) return;

    // Refund only real players (grouped by telegram_id so multi-cartela rematch refunds sum cleanly & atomically)
    const rematchRefundTotals = new Map<string, number>();
    for (const p of realPlayers) {
      const tid = String(p.telegram_id || '').trim();
      if (!tid) continue;
      rematchRefundTotals.set(tid, (rematchRefundTotals.get(tid) || 0) + Number(stake));
    }

    await Promise.all(
      Array.from(rematchRefundTotals.entries()).map(([tid, totalRefundAmt]) =>
        this.creditBingoPayoutWithRetry({
          gameId,
          telegramId: tid,
          amount: totalRefundAmt,
          winIncrement: 0,
          payoutType: 'rematch_refund',
        })
      )
    );

    void Promise.allSettled(
      Array.from(rematchRefundTotals.entries()).map(([tid, totalRefundAmt]) =>
        notify(
          tid,
          `🔄 REMATCH! ${winners.length} players hit BINGO at the same time on Game #${formatGameId(gameId)}. Your ${totalRefundAmt} ETB stake has been refunded.`
        )
      )
    );

    // Immediately open the next waiting game FIRST so players never see a stuck/refresh gap!
    if (roomId) {
      void this.createGame(roomId, stake);
    }

    await this.incrementRoomGames(roomId);
    systemPlayerService.cleanupGame(gameId);
    systemPlayerService.recordGameFinished(roomId, Number(stake));
    await targetedWinnerService.recordGameFinished(gameId, roomId, Number(stake), []);
    this.gameLastCallTime.delete(gameId);
    this.gamePlayersCache.delete(gameId);
    this.scheduleFinishedGameCleanup(gameId);
    } catch (err) {
      console.error(`❌ Error in checkWinners for Game #${formatGameId(gameId)}:`, err);
    }
  }

  private async incrementRoomGames(roomId?: string) {
    if (!roomId) return;
    try {
      const { data: room } = await supabase.from('rooms').select('total_games').eq('id', roomId).maybeSingle();
      if (room) {
        await supabase.from('rooms').update({
          total_games: Number(room.total_games || 0) + 1,
          updated_at: new Date().toISOString()
        }).eq('id', roomId);
      }
    } catch (e) {
      console.error('Failed to increment room total_games', e);
    }
  }

  private async awardAgentCommission(
    roomId: string | undefined | null,
    realCartelas: number,
    stake: number,
    gameId: string,
    realUniquePlayers: number
  ) {
    if (!roomId || realCartelas <= 0 || stake <= 0) return;
    // Commission ONLY applies when real unique players >= 3 (above 2 real players)!
    // If real unique players < 3 (0, 1, or 2 real players), 0% commission is taken!
    if (realUniquePlayers < 3) {
      console.log(`ℹ️ Room Commission skipped: Game #${formatGameId(gameId)} had ${realUniquePlayers} real players (< 3 real players = 0% agent commission)`);
      return;
    }

    try {
      const { data: room, error: rErr } = await supabase
        .from('rooms')
        .select('id, agent_id, commission_rate, promoter_id, promoter_commission_rate, room_name')
        .eq('id', roomId)
        .maybeSingle();

      if (rErr || !room) return;

      const realPot = realCartelas * stake;

      // 1. Award Agent Commission (atomically so concurrent wins never overwrite balance)
      if (room.agent_id) {
        const commRate = Number(room.commission_rate ?? 10);
        if (commRate > 0) {
          const commAmount = Number(((realPot * commRate) / 100).toFixed(2));
          if (commAmount > 0) {
            const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(room.agent_id);
            const agentOk = await this.creditBingoPayoutWithRetry({
              gameId,
              telegramId: isUuid ? undefined : String(room.agent_id),
              userId: isUuid ? String(room.agent_id) : undefined,
              amount: commAmount,
              winIncrement: 0,
              payoutType: 'agent_commission',
            });
            if (agentOk) {
              console.log(`💼 Room Commission: Agent ${room.agent_id} credited +${commAmount} ETB (${commRate}% from real pot ${realPot} ETB) for Game #${formatGameId(gameId)} in "${room.room_name}"`);
            }
          }
        }
      }

      // 2. Award Promoter Commission (atomically)
      if (room.promoter_id) {
        const promRate = Number((room as any).promoter_commission_rate ?? 3);
        if (promRate > 0) {
          const promAmount = Number(((realPot * promRate) / 100).toFixed(2));
          if (promAmount > 0) {
            const isUuidP = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(room.promoter_id);
            const promOk = await this.creditBingoPayoutWithRetry({
              gameId,
              telegramId: isUuidP ? undefined : String(room.promoter_id),
              userId: isUuidP ? String(room.promoter_id) : undefined,
              amount: promAmount,
              winIncrement: 0,
              payoutType: 'promoter_commission',
            });
            if (promOk) {
              console.log(`🚀 Promoter Commission: Promoter ${room.promoter_id} credited +${promAmount} ETB (${promRate}% from real pot ${realPot} ETB) for Game #${formatGameId(gameId)} in "${room.room_name}"`);
            }
          }
        }
      }
    } catch (e) {
      console.error('Error awarding room commissions:', e);
    }
  }

  async handleManualClaim(
    gameId: string,
    telegramId: string,
    cartelaNumber: number,
    markedNumbers?: number[],
  ): Promise<{ success: boolean; winner?: string; prize?: number; error?: string }> {
    const { data: game } = await supabase
      .from('bingo_games')
      .select('*')
      .eq('id', gameId)
      .eq('status', 'calling')
      .maybeSingle();

    if (!game) {
      return { success: false, error: 'Game is no longer active or already finished' };
    }

    const { data: player } = await supabase
      .from('bingo_players')
      .select('id, telegram_id, cartela_number, card_matrix, first_name, is_system')
      .eq('game_id', gameId)
      .eq('telegram_id', telegramId)
      .eq('cartela_number', cartelaNumber)
      .maybeSingle();

    if (!player) {
      return { success: false, error: 'Cartela not found or not owned by you' };
    }

    const matrix = player.card_matrix as number[][];
    const called = (game.called_numbers || []).map(Number);

    // 1. Verify mathematically that the card fulfills Bingo with the called balls
    const isBingo = checkBingo(matrix, called);
    if (!isBingo) {
      return { success: false, error: 'False Bingo claim! No completed winning pattern found.' };
    }

    // 2. If marked numbers provided, verify that marked numbers contain the winning pattern
    if (Array.isArray(markedNumbers)) {
      const isMarkedValid = checkBingo(matrix, markedNumbers.map(Number));
      if (!isMarkedValid) {
        return { success: false, error: 'Please mark all called winning numbers on your card first!' };
      }
    }

    // Fetch all players to evaluate authoritative prize pot, real vs system counts & room owner risk
    const { data: allPlayers } = await supabase
      .from('bingo_players')
      .select('telegram_id, is_system, is_waiter')
      .eq('game_id', gameId);

    const realPlayers = (allPlayers || []).filter(p => !p.is_system);
    const realUniqueCount = new Set(realPlayers.map(p => p.telegram_id)).size;
    const realCartelasCount = realPlayers.length;

    const systemPlayers = (allPlayers || []).filter(p => p.is_system);
    const systemPlayersCount = new Set(systemPlayers.map(p => p.telegram_id)).size;

    const waiterPlayers = (allPlayers || []).filter((p: any) => p.is_waiter);
    const waiterPlayersCount = new Set(waiterPlayers.map((p: any) => p.telegram_id)).size;
    const autoBustleBotsCount = systemPlayersCount - waiterPlayersCount;

    const totalUniqueCount = realUniqueCount + systemPlayersCount;
    const totalCartelasCount = (allPlayers || []).length;
    const cfg = await getSettings();
    const stake = Number(game.stake || 5);

    if (!player.is_system && systemPlayersCount > 0) {
      const sysOnlyBlocked = await targetedWinnerService.shouldEnforceSystemOnlyOnOutcome(
        gameId,
        stake,
        (allPlayers || []) as any[],
        player.telegram_id
      );
      if (sysOnlyBlocked) {
        return { success: false, error: 'Game already won by another player!' };
      }
    }
    const prizePercent = totalUniqueCount >= 3 ? Number(cfg.prize_percent || 80) : 100;
    const computedDerash = Math.floor((totalCartelasCount * stake * prizePercent) / 100);
    const prize = Math.max(Number(game.prize_pool || 0), computedDerash);
    let finalPrize = prize;
    let isEarlyCall = false;

    if (cfg.early_call_8_enabled && called.length <= 8) {
      const rewards8 = cfg.early_call_8_rewards as Record<string, number>;
      const rew = rewards8[String(stake)] || rewards8[stake.toString()];
      if (rew) {
        finalPrize = Number(rew);
        isEarlyCall = true;
      }
    } else if (cfg.early_call_10_enabled && called.length <= 10) {
      const rewards10 = cfg.early_call_10_rewards as Record<string, number>;
      const rew = rewards10[String(stake)] || rewards10[stake.toString()];
      if (rew) {
        finalPrize = Number(rew);
        isEarlyCall = true;
      }
    }

    // Room owner risk logic (default 0%):
    // Applies ONLY if at least one unbacked auto-bustle bot was in this game!
    // If only waiter players (backed by agent balance) were present, 0 ETB extra deduction!
    // NEVER applies to HDASE BINGO official room (never deducts admin balance)
    let roomOwnerRiskAmount = 0;
    const isOfficialHdaseManual = OFFICIAL_ROOM_IDS.includes(String(game.room_id || ''));
    if (autoBustleBotsCount >= 1 && game.room_id && !isOfficialHdaseManual) {
      try {
        const { data: roomData } = await supabase
          .from('rooms')
          .select('room_name, agent_id, system_players_risk_percent')
          .eq('id', game.room_id)
          .maybeSingle();

        const isPlatformRoom = roomData?.agent_id === '5b3ac1f4-6a29-4929-9fc4-5043c0118572' || roomData?.room_name === 'HDASE BINGO' || roomData?.room_name === 'HDASE 100';
        if (roomData && roomData.agent_id && !isPlatformRoom) {
          const riskPercent = Number(roomData.system_players_risk_percent ?? 0);
          roomOwnerRiskAmount = Math.round(((finalPrize * riskPercent) / 100) * 100) / 100;

          const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(roomData.agent_id);
          const agentQuery = isUuid
            ? supabase.from('users').select('id, main_balance').eq('id', roomData.agent_id)
            : supabase.from('users').select('id, main_balance').eq('telegram_id', roomData.agent_id);

          const { data: agentUser } = await agentQuery.maybeSingle();
          if (agentUser) {
            const newBal = Math.max(0, Number(agentUser.main_balance || 0) - roomOwnerRiskAmount);
            await supabase.from('users').update({ main_balance: newBal }).eq('id', agentUser.id);
            console.log(`⚠️ Room Owner Risk: Agent ${agentUser.id} deducted -${roomOwnerRiskAmount} ETB (${riskPercent}% risk on ${finalPrize} ETB won by real player via manual claim with ${autoBustleBotsCount} bots)`);
          }
        }
      } catch (riskErr) {
        console.error('Error applying room owner risk in manual claim:', riskErr);
      }
    }

    const { data: claim, error: claimErr } = await supabase.from('bingo_games').update({
      status:             'finished',
      called_numbers:     called,
      prize_pool:         finalPrize,
      winner_telegram_id: player.telegram_id,
      winner_first_name:  isEarlyCall ? `🚀 EARLY BINGO: ${player.first_name}` : player.first_name,
      winner_cartela:     player.cartela_number,
      winner_prize:       finalPrize,
      room_owner_risk_amount: roomOwnerRiskAmount,
      real_players_count: realUniqueCount,
      system_players_count: systemPlayersCount,
      waiter_players_count: waiterPlayersCount,
      finished_at:        new Date().toISOString(),
      updated_at:         new Date().toISOString(),
    }).eq('id', gameId).eq('status', 'calling').select('id');

    if (claimErr || !claim || claim.length === 0) {
      return { success: false, error: 'Another player already claimed or game ended' };
    }

    // Atomically award prize to winner (with automatic retries + CAS fallback)
    const manualCredited = await this.creditBingoPayoutWithRetry({
      gameId,
      telegramId: String(player.telegram_id),
      amount: finalPrize,
      winIncrement: 1,
      payoutType: 'win',
      cartelaNumber: player.cartela_number,
    });
    if (!manualCredited) {
      console.error(`🚨 CRITICAL: Manual claim winner ${player.telegram_id} credit queued on Game #${formatGameId(gameId)} (${finalPrize} ETB)`);
    }

    const token = process.env.BOT_TOKEN;

    const notify = async (chatId: string, text: string) => {
      try {
        if (token && !chatId.startsWith('sys_') && !chatId.startsWith('10000000')) {
          const ctrl = new AbortController();
          const tid = setTimeout(() => ctrl.abort(), 3500);
          try {
            await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ chat_id: chatId, text }),
              signal: ctrl.signal,
            });
          } finally {
            clearTimeout(tid);
          }
        }
      } catch {}
    };
    if (token) {
      try {
        const msg = isEarlyCall
          ? `🚀 EARLY CALL BINGO (${called.length} calls)! You won ${finalPrize} ETB on Cartela #${player.cartela_number}!`
          : `🎉 BINGO! You won ${finalPrize} ETB on Cartela #${player.cartela_number}!`;
        await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: player.telegram_id, text: msg }),
        });
      } catch {}
    }

    console.log(`🏆 Manual BINGO Claim: Game #${formatGameId(gameId)} won by ${player.first_name} — ${finalPrize} ETB (Risk: -${roomOwnerRiskAmount} ETB)`);
    // Immediately open the next waiting game FIRST so players never see a stuck/refresh gap!
    if (game.room_id) {
      void this.createGame(game.room_id, stake);
    }

    await this.awardAgentCommission(game.room_id, realCartelasCount, stake, gameId, realUniqueCount);
    await recordInviterWagersForFinishedGame(realPlayers, stake);
    await this.incrementRoomGames(game.room_id);
    systemPlayerService.cleanupGame(gameId);
    systemPlayerService.recordGameFinished(game.room_id, Number(stake));
    await targetedWinnerService.recordGameFinished(gameId, game.room_id, Number(stake), [player.telegram_id]);
    this.gameLastCallTime.delete(gameId);
    this.gamePlayersCache.delete(gameId);
    this.scheduleFinishedGameCleanup(gameId);

    return {
      success: true,
      winner: player.first_name,
      prize: finalPrize,
    };
  }

  /**
   * Schedule automatic permanent deletion of a finished game after a 5-minute (300s) grace window.
   * Gives players time to enjoy the celebration popup & view the winning cartela,
   * then completely removes the game row and all bulky player JSON cartela matrices.
   */
  private scheduleFinishedGameCleanup(gameId: string, delayMs: number = 300000) {
    if (!gameId) return;
    setTimeout(async () => {
      try {
        await this.reconcilePendingPayouts();
        // Never purge a game that still has an unresolved payout queued
        for (const qKey of this.pendingPayoutRetries.keys()) {
          if (qKey.startsWith(`${gameId}:`)) return;
        }
        // Delete players first so it never fails even if ON DELETE CASCADE is missing
        await supabase.from('bingo_players').delete().eq('game_id', gameId);
        const { error } = await supabase.from('bingo_games').delete().eq('id', gameId);
        if (!error) {
          console.log(`🧹 [Auto-Cleanup] Purged finished game #${formatGameId(gameId)} and all player cartelas from database.`);
        }
      } catch (err) {
        console.warn(`[Auto-Cleanup] Failed to delete game #${formatGameId(gameId)}:`, err);
      }
    }, delayMs);
  }

  /**
   * Periodic sweep: removes any finished games older than maxAgeSeconds (default 300s / 5 minutes).
   * Catches any games left behind after server restarts or network anomalies.
   */
  public async purgeStaleFinishedGames(maxAgeSeconds: number = 300) {
    try {
      await this.reconcilePendingPayouts();
      const cutoff = new Date(Date.now() - maxAgeSeconds * 1000).toISOString();
      const { data: finishedGames, error: fetchErr } = await supabase
        .from('bingo_games')
        .select('id')
        .eq('status', 'finished')
        .or(`finished_at.lt.${cutoff},finished_at.is.null,updated_at.lt.${cutoff}`)
        .limit(200);

      if (!fetchErr && finishedGames && finishedGames.length > 0) {
        const queuedGameIds = new Set(Array.from(this.pendingPayoutRetries.values()).map((p) => p.gameId));
        const ids = finishedGames.map(g => g.id).filter(id => !queuedGameIds.has(id));
        if (ids.length === 0) return;
        // Clean up players first to guarantee zero foreign-key constraint violations
        await supabase.from('bingo_players').delete().in('game_id', ids);
        const { data: deleted } = await supabase.from('bingo_games').delete().in('id', ids).select('id');
        if (deleted && deleted.length > 0) {
          console.log(`🧹 [Database Cleaner] Purged ${deleted.length} finished game(s) and all player cartelas.`);
        }
      }
    } catch (err) {
      console.warn('[Database Cleaner] Error purging old games:', err);
    }
  }
}

export const engine = new BingoEngine();
