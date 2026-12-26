import crypto from 'crypto';
import { supabase } from './supabase';
import { fetchAllPaginatedRows } from './financialAuditService';

export type TargetedWinnerStatus = 'active' | 'completed' | 'expired' | 'cancelled';
export type PatternPreference = 'random' | 'outer_corners' | 'inner_corners' | 'line';
export type ConcretePatternType =
  | 'outer_corners'
  | 'inner_corners'
  | 'row_0'
  | 'row_1'
  | 'row_2'
  | 'row_3'
  | 'row_4'
  | 'col_0'
  | 'col_1'
  | 'col_2'
  | 'col_3'
  | 'col_4'
  | 'diag_main'
  | 'diag_anti';

export interface TargetedWinnerRule {
  id: string;
  telegram_id: string;
  room_id: string | null;
  stake: number;
  target_wins: number;
  wins_achieved: number;
  duration_hours: number;
  gap_games: number;
  games_since_last_win: number;
  total_games_observed: number;
  pattern_preference: PatternPreference;
  status: TargetedWinnerStatus;
  expires_at: string;
  last_won_at?: string | null;
  last_won_game_id?: string | null;
  last_won_pattern?: string | null;
  completed_at?: string | null;
  note?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at?: string;
  user?: {
    first_name?: string | null;
    username?: string | null;
    main_balance?: number;
    bonus_balance?: number;
  };
  room_name?: string | null;
  queue_position?: number | null;
}

/**
 * Deterministic FIFO + Fair-Turn Priority Comparator for multiple Targeted Winner rules on the same stake:
 * 1) Never-won / oldest-won rule first (`last_won_at`: null = 0, then oldest timestamp) so queued users take turns without starvation.
 * 2) Earliest-created (`created_at` ascending): whoever Admin set FIRST gets priority #1 when 2+ targeted users join the same game.
 * 3) Room-specific tie-breaker if timestamps match.
 */
export function compareTargetedRulePriority(
  a: Pick<TargetedWinnerRule, 'created_at' | 'last_won_at' | 'room_id'>,
  b: Pick<TargetedWinnerRule, 'created_at' | 'last_won_at' | 'room_id'>,
  roomId?: string | null
): number {
  const lastWonA = a.last_won_at ? new Date(a.last_won_at).getTime() : 0;
  const lastWonB = b.last_won_at ? new Date(b.last_won_at).getTime() : 0;
  if (lastWonA !== lastWonB) return lastWonA - lastWonB;

  const createdA = a.created_at ? new Date(a.created_at).getTime() : 0;
  const createdB = b.created_at ? new Date(b.created_at).getTime() : 0;
  if (createdA !== createdB) return createdA - createdB;

  if (roomId) {
    const roomMatchA = a.room_id && String(a.room_id) === String(roomId) ? 0 : 1;
    const roomMatchB = b.room_id && String(b.room_id) === String(roomId) ? 0 : 1;
    if (roomMatchA !== roomMatchB) return roomMatchA - roomMatchB;
  }

  return 0;
}

export interface TargetWinPlan {
  gameId: string;
  ruleId: string;
  telegramId: string;
  cartelaNumber: number;
  patternType: ConcretePatternType;
  patternLabel: string;
  targetNumbers: number[];
  targetTotalCalls: number;
  allTargetPatternSets: number[][];
  systemOnlyMode?: boolean;
}

export interface StakeSystemWindowRule {
  enabled: boolean;
  start_hour: number; // 0..23 EAT (UTC+3)
  end_hour: number;   // 0..24 EAT (24 = 24:00 midnight)
}

export interface SystemWinWindowConfig {
  enabled: boolean; // Master daily recurring switch (runs every day until turned OFF)
  start_hour: number; // Default interval start (14 = 14:00 EAT)
  end_hour: number;   // Default interval end (20 = 20:00 EAT)
  stakes: number[];   // Legacy/fallback stake list (empty [] = all stakes)
  stake_windows: Record<string, StakeSystemWindowRule>; // Per-stake 24h schedule e.g. "5", "10", "20", "50"
  updated_at?: string | null;
  updated_by?: string | null;
}

export interface SystemWinWindowStatus extends SystemWinWindowConfig {
  is_active_now: boolean;
  active_stakes_now: number[];
  known_stakes: number[];
  current_eat_hour: number;
  current_eat_time: string;
}

export const SYSTEM_WIN_WINDOW_KEY = 'targeted_system_win_window';
export const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
export const DEFAULT_SYSTEM_WINDOW_STAKES = [5, 10, 20, 50];

export function buildDefaultStakeWindows(
  knownStakes: number[] = DEFAULT_SYSTEM_WINDOW_STAKES,
  defaultEnabled = false
): Record<string, StakeSystemWindowRule> {
  const ordered = Array.from(
    new Set((knownStakes.length > 0 ? knownStakes : DEFAULT_SYSTEM_WINDOW_STAKES).map(Number).filter((n) => Number.isFinite(n) && n > 0))
  ).sort((a, b) => a - b);

  const map: Record<string, StakeSystemWindowRule> = {};
  ordered.forEach((stakeVal, idx) => {
    const isFourthStake = idx === 3;
    map[String(stakeVal)] = isFourthStake
      ? { enabled: defaultEnabled, start_hour: 6, end_hour: 24 }
      : { enabled: defaultEnabled, start_hour: 14, end_hour: 20 };
  });
  return map;
}

export function getDefaultSystemWinWindow(knownStakes: number[] = DEFAULT_SYSTEM_WINDOW_STAKES): SystemWinWindowConfig {
  return {
    enabled: false,
    start_hour: 14,
    end_hour: 20,
    stakes: [],
    stake_windows: buildDefaultStakeWindows(knownStakes, false),
    updated_at: null,
    updated_by: null,
  };
}

function parseWindowHour(val: any, fallback: number, maxVal: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(maxVal, Math.floor(n)));
}

export function normalizeSystemWinWindow(
  raw: any,
  knownStakes: number[] = DEFAULT_SYSTEM_WINDOW_STAKES
): SystemWinWindowConfig {
  const def = getDefaultSystemWinWindow(knownStakes);
  if (!raw || typeof raw !== 'object') return def;

  const startHour = parseWindowHour(raw.start_hour, def.start_hour, 23);
  let endHour = parseWindowHour(raw.end_hour, def.end_hour, 24);
  if (raw.end_hour === 0 || raw.end_hour === '0') {
    endHour = startHour === 0 ? 0 : 0;
  }

  const stakes: number[] = Array.isArray(raw.stakes)
    ? Array.from(
        new Set<number>(
          raw.stakes
            .map((s: any) => Number(s))
            .filter((n: number) => Number.isFinite(n) && n > 0)
        )
      ).sort((a, b) => a - b)
    : [];

  const stakeWindows: Record<string, StakeSystemWindowRule> = { ...def.stake_windows };

  // Legacy support: if stakes[] was previously set without stake_windows, seed matching rules from startHour..endHour
  if (!raw.stake_windows && stakes.length > 0) {
    for (const k of Object.keys(stakeWindows)) {
      const numK = Number(k);
      stakeWindows[k] = {
        enabled: stakes.includes(numK),
        start_hour: startHour,
        end_hour: endHour,
      };
    }
  }

  if (raw.stake_windows && typeof raw.stake_windows === 'object') {
    for (const [rawKey, val] of Object.entries(raw.stake_windows)) {
      const numKey = Number(rawKey);
      if (!Number.isFinite(numKey) || numKey <= 0 || !val || typeof val !== 'object') continue;
      const key = String(numKey);
      const fallbackRule = stakeWindows[key] || { enabled: true, start_hour: startHour, end_hour: endHour };
      const rObj = val as any;
      const rStart = parseWindowHour(rObj.start_hour, fallbackRule.start_hour, 23);
      const rEnd =
        rObj.end_hour === 0 || rObj.end_hour === '0'
          ? 0
          : parseWindowHour(rObj.end_hour, fallbackRule.end_hour, 24);
      stakeWindows[key] = {
        enabled: rObj.enabled !== undefined ? Boolean(rObj.enabled) : fallbackRule.enabled,
        start_hour: rStart,
        end_hour: rEnd,
      };
    }
  }

  return {
    enabled: Boolean(raw.enabled),
    start_hour: startHour,
    end_hour: endHour,
    stakes,
    stake_windows: stakeWindows,
    updated_at: raw.updated_at ? String(raw.updated_at) : null,
    updated_by: raw.updated_by ? String(raw.updated_by) : null,
  };
}

export function getEatClockInfo(nowMs: number = Date.now()) {
  const eatDate = new Date(nowMs + EAT_OFFSET_MS);
  const hour = eatDate.getUTCHours();
  const minute = eatDate.getUTCMinutes();
  return {
    hour,
    minute,
    label: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} EAT`,
  };
}

export function isHourInDailyInterval(hour: number, startHour: number, endHour: number): boolean {
  if (startHour === endHour) return true; // e.g. 0..0 or 14..14 => full 24h day
  if (startHour < endHour) {
    // e.g. 14..20 => 14:00..19:59 EAT; 6..24 => 06:00..23:59 EAT
    return hour >= startHour && hour < endHour;
  }
  // Overnight wrap-around e.g. 22..06 => 22..23 and 00..05 EAT
  return hour >= startHour || hour < endHour;
}

export function isSystemWinWindowActive(
  config: SystemWinWindowConfig,
  stake?: number,
  nowMs: number = Date.now()
): boolean {
  if (!config || !config.enabled) return false;
  const { hour } = getEatClockInfo(nowMs);

  if (stake !== undefined) {
    const key = String(Number(stake));
    const perStake = config.stake_windows?.[key];
    if (perStake) {
      if (!perStake.enabled) return false;
      return isHourInDailyInterval(hour, perStake.start_hour, perStake.end_hour);
    }
    if (Array.isArray(config.stakes) && config.stakes.length > 0 && !config.stakes.includes(Number(stake))) {
      return false;
    }
    return isHourInDailyInterval(hour, config.start_hour, config.end_hour);
  }

  // No specific stake provided: true if ANY configured stake (or default window) is currently active
  const entries = Object.values(config.stake_windows || {});
  if (entries.length > 0) {
    return entries.some((r) => r.enabled && isHourInDailyInterval(hour, r.start_hour, r.end_hour));
  }
  return isHourInDailyInterval(hour, config.start_hour, config.end_hour);
}

export interface GamePlayerLite {
  telegram_id: string;
  cartela_number: number;
  card_matrix: number[][];
  is_system?: boolean;
  first_name?: string;
}

const FALLBACK_KEY = 'targeted_winners_store';

// All 14 standard winning cell coordinate lists on a 5x5 matrix ([2][2] is FREE = 0):
// 5 Horizontal Rows, 5 Vertical Columns, 2 Diagonals, Outer 4 Corners, Inner/Center 4 Corners
const PATTERN_DEFINITIONS: { type: ConcretePatternType; family: 'outer_corners' | 'inner_corners' | 'line'; label: string; cells: [number, number][] }[] = [
  { type: 'outer_corners', family: 'outer_corners', label: '4 Corners', cells: [[0, 0], [0, 4], [4, 0], [4, 4]] },
  { type: 'inner_corners', family: 'inner_corners', label: 'Center Corners', cells: [[1, 1], [1, 3], [3, 1], [3, 3]] },
  { type: 'row_0', family: 'line', label: 'Horizontal Line', cells: [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]] },
  { type: 'row_1', family: 'line', label: 'Horizontal Line', cells: [[1, 0], [1, 1], [1, 2], [1, 3], [1, 4]] },
  { type: 'row_2', family: 'line', label: 'Middle Horizontal Line', cells: [[2, 0], [2, 1], [2, 3], [2, 4]] },
  { type: 'row_3', family: 'line', label: 'Horizontal Line', cells: [[3, 0], [3, 1], [3, 2], [3, 3], [3, 4]] },
  { type: 'row_4', family: 'line', label: 'Horizontal Line', cells: [[4, 0], [4, 1], [4, 2], [4, 3], [4, 4]] },
  { type: 'col_0', family: 'line', label: 'Vertical Line (B)', cells: [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]] },
  { type: 'col_1', family: 'line', label: 'Vertical Line (I)', cells: [[0, 1], [1, 1], [2, 1], [3, 1], [4, 1]] },
  { type: 'col_2', family: 'line', label: 'Middle Vertical Line (N)', cells: [[0, 2], [1, 2], [3, 2], [4, 2]] },
  { type: 'col_3', family: 'line', label: 'Vertical Line (G)', cells: [[0, 3], [1, 3], [2, 3], [3, 3], [4, 3]] },
  { type: 'col_4', family: 'line', label: 'Vertical Line (O)', cells: [[0, 4], [1, 4], [2, 4], [3, 4], [4, 4]] },
  { type: 'diag_main', family: 'line', label: 'Diagonal', cells: [[0, 0], [1, 1], [3, 3], [4, 4]] },
  { type: 'diag_anti', family: 'line', label: 'Diagonal', cells: [[0, 4], [1, 3], [3, 1], [4, 0]] },
];

export interface CompiledPatternEntry {
  type: ConcretePatternType;
  family: 'outer_corners' | 'inner_corners' | 'line';
  label: string;
  nums: number[];
}

const compiledMatrixCache = new WeakMap<number[][], CompiledPatternEntry[]>();

export function extractAllPatternNumberSets(matrix: number[][]): CompiledPatternEntry[] {
  if (!Array.isArray(matrix) || matrix.length < 5) return [];
  const cached = compiledMatrixCache.get(matrix);
  if (cached) return cached;

  const results: CompiledPatternEntry[] = [];
  for (const def of PATTERN_DEFINITIONS) {
    const nums: number[] = [];
    for (const [r, c] of def.cells) {
      const val = Number(matrix[r]?.[c] ?? 0);
      if (val > 0) nums.push(val);
    }
    if (nums.length > 0) {
      results.push({ type: def.type, family: def.family, label: def.label, nums });
    }
  }
  compiledMatrixCache.set(matrix, results);
  return results;
}

// Serialize writes & active rule queries so concurrent game finishes never race
let storeLockChain: Promise<void> = Promise.resolve();
async function withStoreLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = storeLockChain;
  let release!: () => void;
  storeLockChain = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

function isMissingTableError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (msg.includes('targeted_winners') &&
      (msg.includes('does not exist') || msg.includes('not found') || msg.includes('schema cache')))
  );
}

async function readFallback(): Promise<TargetedWinnerRule[]> {
  try {
    const { data } = await supabase.from('settings').select('value').eq('key', FALLBACK_KEY).maybeSingle();
    if (!data?.value) return [];
    const parsed = JSON.parse(data.value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeFallback(rules: TargetedWinnerRule[]): Promise<void> {
  await supabase.from('settings').upsert({
    key: FALLBACK_KEY,
    value: JSON.stringify(rules),
    updated_at: new Date().toISOString(),
  });
}

function computeEffectiveStatus(rule: TargetedWinnerRule, nowMs: number = Date.now()): TargetedWinnerStatus {
  if (rule.status === 'cancelled') return 'cancelled';
  if (Number(rule.wins_achieved || 0) >= Number(rule.target_wins || 1)) return 'completed';
  if (rule.status === 'completed') return 'completed';
  if (rule.expires_at && nowMs >= new Date(rule.expires_at).getTime()) return 'expired';
  return 'active';
}

function normalizeRule(row: any): TargetedWinnerRule {
  const targetWins = Math.max(1, Number(row.target_wins ?? 1));
  const winsAchieved = Math.max(0, Number(row.wins_achieved ?? 0));
  const base: TargetedWinnerRule = {
    id: String(row.id),
    telegram_id: String(row.telegram_id).trim(),
    room_id: row.room_id ? String(row.room_id) : null,
    stake: Number(row.stake || 5),
    target_wins: targetWins,
    wins_achieved: winsAchieved,
    duration_hours: Number(row.duration_hours ?? 24),
    gap_games: Math.max(0, Number(row.gap_games ?? (targetWins > 1 ? 10 : 0))),
    games_since_last_win: Math.max(0, Number(row.games_since_last_win ?? 0)),
    total_games_observed: Math.max(0, Number(row.total_games_observed ?? 0)),
    pattern_preference: (['random', 'outer_corners', 'inner_corners', 'line'].includes(row.pattern_preference)
      ? row.pattern_preference
      : 'random') as PatternPreference,
    status: (row.status || 'active') as TargetedWinnerStatus,
    expires_at: row.expires_at,
    last_won_at: row.last_won_at || null,
    last_won_game_id: row.last_won_game_id || null,
    last_won_pattern: row.last_won_pattern || null,
    completed_at: row.completed_at || null,
    note: row.note || null,
    created_by: row.created_by || null,
    created_at: row.created_at || new Date().toISOString(),
    updated_at: row.updated_at || undefined,
  };
  base.status = computeEffectiveStatus(base);
  return base;
}

class TargetedWinnerService {
  private activePlans = new Map<string, TargetWinPlan>();
  private rulesCache: { loadedAt: number; rules: TargetedWinnerRule[] } | null = null;
  private systemWindowCache: { loadedAt: number; config: SystemWinWindowConfig; knownStakes: number[] } | null = null;
  private readonly CACHE_TTL_MS = 2000;

  public invalidateCache() {
    this.rulesCache = null;
  }

  public invalidateSystemWindowCache() {
    this.systemWindowCache = null;
  }

  private async resolveKnownRoomStakes(): Promise<number[]> {
    try {
      const { data: rooms } = await supabase
        .from('rooms')
        .select('stakes, is_pinned')
        .eq('status', 'active')
        .order('is_pinned', { ascending: false });

      if (rooms && rooms.length > 0) {
        // Prefer the official/pinned room stakes list if present so its 4th stake aligns cleanly,
        // then union any extra active room stakes sorted ascending.
        const pinned = rooms.find((r: any) => r.is_pinned && Array.isArray(r.stakes) && r.stakes.length > 0);
        const set = new Set<number>(
          pinned && Array.isArray(pinned.stakes) ? pinned.stakes.map(Number) : []
        );
        for (const r of rooms) {
          if (Array.isArray(r.stakes)) {
            r.stakes.forEach((s: any) => {
              const n = Number(s);
              if (Number.isFinite(n) && n > 0) set.add(n);
            });
          }
        }
        const sorted = Array.from(set).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
        if (sorted.length > 0) return sorted;
      }
    } catch {
      // fallback to default stakes
    }
    return [...DEFAULT_SYSTEM_WINDOW_STAKES];
  }

  public async getSystemWinWindowConfig(): Promise<SystemWinWindowConfig> {
    const now = Date.now();
    if (this.systemWindowCache && now - this.systemWindowCache.loadedAt < this.CACHE_TTL_MS) {
      return this.systemWindowCache.config;
    }

    const knownStakes = await this.resolveKnownRoomStakes();

    try {
      const { data } = await supabase
        .from('settings')
        .select('value')
        .eq('key', SYSTEM_WIN_WINDOW_KEY)
        .maybeSingle();

      let parsed: any = null;
      if (data?.value) {
        try {
          parsed = JSON.parse(data.value);
        } catch {
          parsed = null;
        }
      }
      const config = normalizeSystemWinWindow(parsed, knownStakes);
      this.systemWindowCache = { loadedAt: now, config, knownStakes };
      return config;
    } catch (err) {
      console.error('[TargetedWinnerService] Error loading system win window:', err);
      return getDefaultSystemWinWindow(knownStakes);
    }
  }

  public async getSystemWinWindowStatus(nowMs: number = Date.now()): Promise<SystemWinWindowStatus> {
    const config = await this.getSystemWinWindowConfig();
    const knownStakes =
      this.systemWindowCache?.knownStakes ||
      Array.from(new Set(Object.keys(config.stake_windows || {}).map(Number))).sort((a, b) => a - b);
    const clock = getEatClockInfo(nowMs);
    const activeStakesNow = knownStakes.filter((s) => isSystemWinWindowActive(config, s, nowMs));
    return {
      ...config,
      known_stakes: knownStakes,
      active_stakes_now: activeStakesNow,
      is_active_now: config.enabled && (activeStakesNow.length > 0 || isSystemWinWindowActive(config, undefined, nowMs)),
      current_eat_hour: clock.hour,
      current_eat_time: clock.label,
    };
  }

  public async updateSystemWinWindow(
    input: Partial<SystemWinWindowConfig>,
    updatedBy?: string | null
  ): Promise<SystemWinWindowStatus> {
    const current = await this.getSystemWinWindowConfig();
    const knownStakes = this.systemWindowCache?.knownStakes || (await this.resolveKnownRoomStakes());
    const normalized = normalizeSystemWinWindow(
      {
        ...current,
        ...input,
        stake_windows:
          input.stake_windows !== undefined ? input.stake_windows : current.stake_windows,
        updated_at: new Date().toISOString(),
        updated_by: updatedBy || current.updated_by || null,
      },
      knownStakes
    );

    const { error } = await supabase.from('settings').upsert({
      key: SYSTEM_WIN_WINDOW_KEY,
      value: JSON.stringify(normalized),
      updated_at: new Date().toISOString(),
    });

    if (error) {
      throw new Error(error.message || 'Failed to save system win schedule');
    }

    this.systemWindowCache = { loadedAt: Date.now(), config: normalized, knownStakes };
    // Clear any in-flight System-Only plans so stake toggle / interval changes take effect immediately!
    for (const [gid, plan] of this.activePlans.entries()) {
      if (plan.systemOnlyMode) {
        this.activePlans.delete(gid);
      }
    }
    const clock = getEatClockInfo();
    const activeStakesNow = knownStakes.filter((s) => isSystemWinWindowActive(normalized, s));
    return {
      ...normalized,
      known_stakes: knownStakes,
      active_stakes_now: activeStakesNow,
      is_active_now:
        normalized.enabled && (activeStakesNow.length > 0 || isSystemWinWindowActive(normalized)),
      current_eat_hour: clock.hour,
      current_eat_time: clock.label,
    };
  }

  public async isSystemWinWindowActiveForStake(stake: number, nowMs: number = Date.now()): Promise<boolean> {
    const config = await this.getSystemWinWindowConfig();
    return isSystemWinWindowActive(config, stake, nowMs);
  }

  /**
   * Determines whether System-Only (Bot-Only) enforcement applies when resolving winners/claims
   * for a given game. Targeted Real Player rules ALWAYS take priority over Bot-Only mode!
   */
  public async shouldEnforceSystemOnlyOnOutcome(
    gameId: string,
    stake: number,
    players: GamePlayerLite[],
    targetTelegramId?: string | null
  ): Promise<boolean> {
    const hasSystemBots = (players || []).some((p) => Boolean(p.is_system));
    if (!hasSystemBots) return false;

    const activePlan = this.activePlans.get(gameId);
    if (activePlan) {
      if (activePlan.systemOnlyMode) return true;
      // Targeted Real Player plan is active on this game:
      // never block that targeted real player (or auto-winner check when target is present).
      if (targetTelegramId) {
        if (String(targetTelegramId) === String(activePlan.telegramId)) {
          return false;
        }
        return true;
      }
      return false;
    }

    const sysActive = await this.isSystemWinWindowActiveForStake(stake);
    if (!sysActive) return false;

    // Fallback (e.g. if server restarted mid-game and activePlans was cleared):
    // still honor active targeted real player rules in this game before falling back to Bot-Only.
    const activeRules = await this.loadActiveRulesCached();
    const realTids = new Set((players || []).filter((p) => !p.is_system).map((p) => String(p.telegram_id)));
    const hasTargetedRealInGame = activeRules.some(
      (r) =>
        Number(r.stake) === Number(stake) &&
        r.wins_achieved < r.target_wins &&
        (r.wins_achieved === 0 || r.games_since_last_win >= r.gap_games) &&
        realTids.has(String(r.telegram_id)) &&
        (!targetTelegramId || String(r.telegram_id) === String(targetTelegramId))
    );
    return !hasTargetedRealInGame;
  }

  public clearGamePlan(gameId: string) {
    this.activePlans.delete(gameId);
  }

  public getGamePlan(gameId: string): TargetWinPlan | undefined {
    return this.activePlans.get(gameId);
  }

  private async fetchRawRules(): Promise<{ rules: TargetedWinnerRule[]; usingFallback: boolean }> {
    const { data, error } = await supabase
      .from('targeted_winners')
      .select('*')
      .order('created_at', { ascending: false })
      .order('id', { ascending: true });

    if (error) {
      if (isMissingTableError(error)) {
        const list = (await readFallback()).map(normalizeRule);
        return { rules: list, usingFallback: true };
      }
      throw error;
    }

    const rules = (data || []).map(normalizeRule);
    return { rules, usingFallback: false };
  }

  private async loadActiveRulesCached(): Promise<TargetedWinnerRule[]> {
    const now = Date.now();
    if (this.rulesCache && now - this.rulesCache.loadedAt < this.CACHE_TTL_MS) {
      return this.rulesCache.rules
        .map((r) => ({ ...r, status: computeEffectiveStatus(r, now) }))
        .filter((r) => r.status === 'active');
    }

    const { rules, usingFallback } = await this.fetchRawRules();
    const expiredIds: string[] = [];
    for (const r of rules) {
      if (r.status === 'expired') {
        // Persist newly expired rows lazily if DB still thought they were active
        expiredIds.push(r.id);
      }
    }

    if (usingFallback && expiredIds.length > 0) {
      await writeFallback(rules);
    } else if (!usingFallback && expiredIds.length > 0) {
      await supabase
        .from('targeted_winners')
        .update({ status: 'expired', updated_at: new Date().toISOString() })
        .in('id', expiredIds)
        .eq('status', 'active');
    }

    this.rulesCache = { loadedAt: now, rules };
    return rules.filter((r) => r.status === 'active');
  }

  public async listRulesAdmin(statusFilter?: string) {
    const { rules: rawRules, usingFallback } = await this.fetchRawRules();
    const now = Date.now();
    let changed = false;

    const rules = rawRules.map((r) => {
      const eff = computeEffectiveStatus(r, now);
      if (eff !== r.status) changed = true;
      return { ...r, status: eff };
    });

    if (changed) {
      if (usingFallback) {
        await writeFallback(rules);
      } else {
        const expiredIds = rules.filter((r) => r.status === 'expired').map((r) => r.id);
        if (expiredIds.length > 0) {
          await supabase
            .from('targeted_winners')
            .update({ status: 'expired', updated_at: new Date().toISOString() })
            .in('id', expiredIds)
            .eq('status', 'active');
        }
      }
    }

    this.rulesCache = { loadedAt: now, rules };

    // Enrich with user details and room names
    const uniqueTids = Array.from(new Set(rules.map((r) => r.telegram_id).filter(Boolean)));
    const uniqueRooms = Array.from(new Set(rules.map((r) => r.room_id).filter(Boolean))) as string[];

    const userMap = new Map<string, any>();
    if (uniqueTids.length > 0) {
      const { data: users } = await supabase
        .from('users')
        .select('telegram_id, first_name, username, main_balance, bonus_balance')
        .in('telegram_id', uniqueTids);
      for (const u of users || []) userMap.set(String(u.telegram_id), u);
    }

    const roomMap = new Map<string, string>();
    if (uniqueRooms.length > 0) {
      const { data: rooms } = await supabase.from('rooms').select('id, room_name').in('id', uniqueRooms);
      for (const rm of rooms || []) roomMap.set(String(rm.id), rm.room_name);
    }

    // Compute live FIFO queue position per stake for active rules ready for their next turn
    const queuePosByRuleId = new Map<string, number>();
    const readyByStake = new Map<number, TargetedWinnerRule[]>();
    for (const r of rules) {
      if (r.status !== 'active') continue;
      if (r.wins_achieved >= r.target_wins) continue;
      if (r.wins_achieved > 0 && r.games_since_last_win < r.gap_games) continue;
      const arr = readyByStake.get(Number(r.stake)) || [];
      arr.push(r);
      readyByStake.set(Number(r.stake), arr);
    }
    for (const [, group] of readyByStake.entries()) {
      group.sort((a, b) => compareTargetedRulePriority(a, b, null));
      group.forEach((r, idx) => queuePosByRuleId.set(r.id, idx + 1));
    }

    const enriched: TargetedWinnerRule[] = rules.map((r) => ({
      ...r,
      user: userMap.get(r.telegram_id) || undefined,
      room_name: r.room_id ? roomMap.get(r.room_id) || 'Room' : 'All Rooms',
      queue_position: queuePosByRuleId.get(r.id) ?? null,
    }));

    const filtered =
      statusFilter && statusFilter !== 'all' ? enriched.filter((r) => r.status === statusFilter) : enriched;

    const stats = {
      totalRules: enriched.length,
      activeCount: enriched.filter((r) => r.status === 'active').length,
      completedCount: enriched.filter((r) => r.status === 'completed').length,
      expiredCount: enriched.filter((r) => r.status === 'expired').length,
      totalWinsTarget: enriched.reduce((s, r) => s + r.target_wins, 0),
      totalWinsDelivered: enriched.reduce((s, r) => s + r.wins_achieved, 0),
      inCooldownCount: enriched.filter(
        (r) => r.status === 'active' && r.wins_achieved > 0 && r.games_since_last_win < r.gap_games
      ).length,
    };

    return { rules: filtered, stats };
  }

  public async createRule(input: {
    telegram_id: string;
    room_id?: string | null;
    stake: number;
    target_wins?: number;
    duration_hours?: number;
    gap_games?: number;
    pattern_preference?: PatternPreference;
    note?: string | null;
    created_by?: string | null;
  }): Promise<TargetedWinnerRule> {
    return withStoreLock(async () => {
      const cleanTid = String(input.telegram_id || '').trim();
      if (!cleanTid) throw new Error('Telegram ID is required');

      const stake = Math.floor(Number(input.stake));
      if (!Number.isFinite(stake) || stake <= 0) throw new Error('Valid stake amount is required');

      const targetWins = Math.max(1, Math.floor(Number(input.target_wins ?? 1)));
      const durationHours = Math.max(0.25, Number(input.duration_hours ?? 24));
      const gapGames = Math.max(
        0,
        Math.floor(Number(input.gap_games !== undefined ? input.gap_games : targetWins > 1 ? 10 : 0))
      );
      const patternPref: PatternPreference = (
        ['random', 'outer_corners', 'inner_corners', 'line'].includes(String(input.pattern_preference || ''))
          ? input.pattern_preference
          : 'random'
      ) as PatternPreference;
      const roomId = input.room_id ? String(input.room_id).trim() : null;

      const now = new Date();
      const expiresAt = new Date(now.getTime() + durationHours * 3600 * 1000).toISOString();

      const payload = {
        telegram_id: cleanTid,
        room_id: roomId || null,
        stake,
        target_wins: targetWins,
        wins_achieved: 0,
        duration_hours: durationHours,
        gap_games: gapGames,
        games_since_last_win: 0,
        total_games_observed: 0,
        pattern_preference: patternPref,
        status: 'active' as TargetedWinnerStatus,
        expires_at: expiresAt,
        note: input.note ? String(input.note).trim() : null,
        created_by: input.created_by || null,
        created_at: now.toISOString(),
        updated_at: now.toISOString(),
      };

      let saved: TargetedWinnerRule;
      const { data, error } = await supabase.from('targeted_winners').insert(payload).select('*').single();

      if (error) {
        if (isMissingTableError(error)) {
          const existing = await readFallback();
          saved = normalizeRule({ id: crypto.randomUUID(), ...payload });
          existing.unshift(saved);
          await writeFallback(existing);
        } else {
          throw error;
        }
      } else {
        saved = normalizeRule(data);
      }

      // Clear matching in-flight Bot-Only plans so a newly created Targeted Real Player rule takes effect right away
      for (const [gid, plan] of this.activePlans.entries()) {
        if (plan.systemOnlyMode) {
          this.activePlans.delete(gid);
        }
      }
      this.invalidateCache();
      return saved;
    });
  }

  public async cancelRule(id: string): Promise<TargetedWinnerRule | null> {
    return withStoreLock(async () => {
      const nowIso = new Date().toISOString();
      let updated: TargetedWinnerRule | null = null;

      const { data, error } = await supabase
        .from('targeted_winners')
        .update({ status: 'cancelled', updated_at: nowIso })
        .eq('id', id)
        .select('*')
        .maybeSingle();

      if (error) {
        if (isMissingTableError(error)) {
          const existing = await readFallback();
          const idx = existing.findIndex((r) => r.id === id);
          if (idx >= 0) {
            existing[idx] = { ...existing[idx], status: 'cancelled', updated_at: nowIso };
            await writeFallback(existing);
            updated = normalizeRule(existing[idx]);
          }
        } else {
          throw error;
        }
      } else if (data) {
        updated = normalizeRule(data);
      }

      // Clear any running plan in memory associated with this rule
      for (const [gid, plan] of this.activePlans.entries()) {
        if (plan.ruleId === id) this.activePlans.delete(gid);
      }
      this.invalidateCache();
      return updated;
    });
  }

  public async deleteRule(id: string): Promise<boolean> {
    return withStoreLock(async () => {
      const { error } = await supabase.from('targeted_winners').delete().eq('id', id);
      if (error) {
        if (isMissingTableError(error)) {
          const existing = await readFallback();
          const filtered = existing.filter((r) => r.id !== id);
          await writeFallback(filtered);
        } else {
          throw error;
        }
      }
      for (const [gid, plan] of this.activePlans.entries()) {
        if (plan.ruleId === id) this.activePlans.delete(gid);
      }
      this.invalidateCache();
      return true;
    });
  }

  /**
   * Called by BingoEngine when a game finishes (any outcome: winner, split, rematch, 75 balls, manual claim).
   * - If a targeted user won this game in a matching rule: increments wins_achieved and resets cooldown counter.
   * - If another player won (or no winner): increments games_since_last_win for multi-win rules in cooldown.
   */
  public async recordGameFinished(
    gameId: string,
    roomId: string | null | undefined,
    stake: number,
    winnerTelegramIds: string[],
    winnerPatternLabel?: string | null
  ): Promise<void> {
    const activePlan = this.activePlans.get(gameId);
    this.activePlans.delete(gameId);

    await withStoreLock(async () => {
      try {
        const { rules, usingFallback } = await this.fetchRawRules();
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const winnerSet = new Set((winnerTelegramIds || []).map((t) => String(t)));
        const safeStake = Number(stake);

        let fallbackDirty = false;
        const dbUpdates: Promise<any>[] = [];

        // If a user has multiple active rules on the same stake, consume ONLY one rule per game win:
        // activePlan.ruleId first, else highest-priority eligible rule for that telegram_id.
        const matchingRulesOrdered = rules
          .map((rule, idx) => ({ rule, idx }))
          .filter(({ rule }) => {
            const eff = computeEffectiveStatus(rule, nowMs);
            if (eff !== 'active') return false;
            if (Number(rule.stake) !== safeStake) return false;
            if (rule.room_id && roomId && String(rule.room_id) !== String(roomId)) return false;
            return true;
          })
          .sort((a, b) => {
            const aIsPlan = activePlan && a.rule.id === activePlan.ruleId ? 0 : 1;
            const bIsPlan = activePlan && b.rule.id === activePlan.ruleId ? 0 : 1;
            if (aIsPlan !== bIsPlan) return aIsPlan - bIsPlan;
            return compareTargetedRulePriority(a.rule, b.rule, roomId);
          });

        const creditedRuleForWinnerTid = new Map<string, string>();
        for (const { rule } of matchingRulesOrdered) {
          const tid = String(rule.telegram_id);
          if (winnerSet.has(tid) && !creditedRuleForWinnerTid.has(tid)) {
            creditedRuleForWinnerTid.set(tid, rule.id);
          }
        }

        for (let i = 0; i < rules.length; i++) {
          const rule = rules[i];
          const effStatus = computeEffectiveStatus(rule, nowMs);

          if (effStatus !== rule.status) {
            rule.status = effStatus;
            rule.updated_at = nowIso;
            fallbackDirty = true;
            if (!usingFallback) {
              dbUpdates.push(
                Promise.resolve(
                  supabase
                    .from('targeted_winners')
                    .update({ status: effStatus, updated_at: nowIso })
                    .eq('id', rule.id)
                )
              );
            }
          }

          if (rule.status !== 'active') continue;
          if (Number(rule.stake) !== safeStake) continue;
          if (rule.room_id && roomId && String(rule.room_id) !== String(roomId)) continue;

          const rulePatch: Partial<TargetedWinnerRule> = {
            total_games_observed: rule.total_games_observed + 1,
            updated_at: nowIso,
          };

          const tid = String(rule.telegram_id);
          if (winnerSet.has(tid) && creditedRuleForWinnerTid.get(tid) === rule.id) {
            const nextWins = rule.wins_achieved + 1;
            rulePatch.wins_achieved = nextWins;
            rulePatch.games_since_last_win = 0;
            rulePatch.last_won_at = nowIso;
            rulePatch.last_won_game_id = gameId;
            if (activePlan && activePlan.ruleId === rule.id) {
              rulePatch.last_won_pattern = activePlan.patternLabel;
            } else if (winnerPatternLabel) {
              rulePatch.last_won_pattern = winnerPatternLabel;
            }
            if (nextWins >= rule.target_wins) {
              rulePatch.status = 'completed';
              rulePatch.completed_at = nowIso;
            }
            console.log(
              `🎯 [TargetedWinner] User ${rule.telegram_id} won Stake ${safeStake} ETB (${nextWins}/${rule.target_wins}) | Rule ${rule.id.slice(0, 8)}`
            );
          } else if (rule.wins_achieved > 0) {
            rulePatch.games_since_last_win = rule.games_since_last_win + 1;
          }

          Object.assign(rule, rulePatch);
          fallbackDirty = true;

          if (!usingFallback) {
            dbUpdates.push(
              Promise.resolve(supabase.from('targeted_winners').update(rulePatch).eq('id', rule.id))
            );
          }
        }

        if (usingFallback && fallbackDirty) {
          await writeFallback(rules);
        } else if (dbUpdates.length > 0) {
          await Promise.allSettled(dbUpdates);
        }

        this.invalidateCache();
      } catch (err) {
        console.error('[TargetedWinnerService] Error recording finished game:', err);
      }
    });
  }

  /**
   * Initialize or retrieve a TargetWinPlan for a calling game if an eligible rule matches a real player in this game,
   * OR if System-Only Win Window is active on this stake.
   * Supports both Ball #0 initialization AND mid-game recovery (e.g. after server restart or schedule toggle)
   * so real players NEVER accidentally fulfill Bingo patterns during protected games.
   */
  public async getOrInitPlanForCallingGame(
    game: { id: string; room_id?: string | null; stake: number },
    players: GamePlayerLite[],
    calledOrCount: number | number[]
  ): Promise<TargetWinPlan | null> {
    if (!players || players.length === 0) return null;

    const calledNums = Array.isArray(calledOrCount) ? calledOrCount.map(Number) : [];
    const calledSet = new Set(calledNums);
    const gameStake = Number(game.stake);
    const existing = this.activePlans.get(game.id);
    if (existing) {
      if (existing.systemOnlyMode) {
        const stillSysActive = await this.isSystemWinWindowActiveForStake(gameStake);
        if (!stillSysActive) {
          this.activePlans.delete(game.id);
        } else {
          return existing;
        }
      } else {
        return existing;
      }
    }

    const systemPlayers = players.filter((p) => Boolean(p.is_system));
    const realPlayers = players.filter((p) => !p.is_system);

    // 1. PRIORITY #1: Check explicit Targeted Real Player rules FIRST!
    // Even if Daily System-Win (Bot-Only) is currently active on this stake,
    // an explicitly set Targeted Real Player joining this game gets #1 priority to win!
    if (realPlayers.length > 0) {
      const activeRules = await this.loadActiveRulesCached();
      if (activeRules.length > 0) {
        const realTids = new Set(realPlayers.map((p) => String(p.telegram_id)));

        // Sort eligible rules deterministically in FIFO / Fair-Turn order:
        // Whoever was set first (and hasn't won ahead of queued players) wins this game solo;
        // any other targeted users in the same game stay queued and win cleanly on subsequent games!
        const candidates = activeRules
          .filter((r) => {
            if (Number(r.stake) !== gameStake) return false;
            if (r.room_id && game.room_id && String(r.room_id) !== String(game.room_id)) return false;
            if (r.wins_achieved >= r.target_wins) return false;
            // First win triggers on first entered game; subsequent wins wait until gap_games have finished
            if (r.wins_achieved > 0 && r.games_since_last_win < r.gap_games) return false;
            return realTids.has(String(r.telegram_id));
          })
          .sort((a, b) => compareTargetedRulePriority(a, b, game.room_id));

        if (candidates.length > 0) {
          const rule = candidates[0];
          if (candidates.length > 1) {
            const queuedNames = candidates.slice(1).map((c) => `${c.telegram_id} (Rule ${c.id.slice(0, 6)})`).join(', ');
            console.log(
              `🎯 [TargetedWinner Queue] ${candidates.length} targeted users in Stake ${gameStake} Game #${game.id.slice(0, 8)} — Priority #1: ${rule.telegram_id}; Next in queue: ${queuedNames}`
            );
          }
          const targetCartelas = realPlayers.filter((p) => String(p.telegram_id) === String(rule.telegram_id));
          if (targetCartelas.length > 0) {
            const opponents = players.filter((p) => String(p.telegram_id) !== String(rule.telegram_id));
            const plan = buildTargetWinPlan(game.id, rule, targetCartelas, opponents, calledSet);
            if (plan) {
              plan.systemOnlyMode = false;
              this.activePlans.set(game.id, plan);
              console.log(
                `🎯 [TargetedWinner PRIORITY #1] Activated for Game #${game.id.slice(0, 8)} | User ${rule.telegram_id} Cartela #${plan.cartelaNumber} | Pattern: ${plan.patternLabel} [${plan.targetNumbers.join(', ')}] | Target Calls: ~${plan.targetTotalCalls}`
              );
              return plan;
            }
          }
        }
      }
    }

    // 2. Otherwise (no eligible Targeted Real Player in this game):
    // Check 24-hour Recurring Daily System-Player-Only Win Window.
    // When enabled & within the configured EAT interval + matching stake,
    // ONLY a System Player can win while real players NEVER fulfill any Bingo pattern.
    const sysWindowActive = await this.isSystemWinWindowActiveForStake(gameStake);
    if (sysWindowActive && systemPlayers.length > 0 && realPlayers.length > 0) {
      // With cached compiled patterns we can evaluate up to all 500 system bots in <0.4ms to pick the cleanest bot winner!
      const shuffledBots = [...systemPlayers].sort(() => Math.random() - 0.5).slice(0, 500);
      const sysPseudoRule: Pick<TargetedWinnerRule, 'id' | 'telegram_id' | 'pattern_preference'> = {
        id: 'syswin_daily_window',
        telegram_id: String(shuffledBots[0].telegram_id),
        pattern_preference: 'random',
      };
      const plan = buildTargetWinPlan(game.id, sysPseudoRule, shuffledBots, realPlayers, calledSet);
      if (plan) {
        const chosenBot = shuffledBots.find((b) => Number(b.cartela_number) === plan.cartelaNumber);
        if (chosenBot) {
          plan.telegramId = String(chosenBot.telegram_id);
        }
        plan.systemOnlyMode = true;
        this.activePlans.set(game.id, plan);
        console.log(
          `🤖 [SystemWinWindow] Active for Stake ${gameStake} Game #${game.id.slice(0, 8)} | Assigned Bot ${plan.telegramId} Cartela #${plan.cartelaNumber} | Pattern: ${plan.patternLabel} | Target Calls: ~${plan.targetTotalCalls}`
        );
        return plan;
      }
    }

    return null;
  }
}

/**
 * Pure helper: selects a realistic pattern across the target user's (or system bots') cartela(s)
 * preferring minimal opponent overlap while maintaining natural variety across
 * 4 Corners, Middle/2nd Corners, and 1 Line (Rows/Cols/Diagonals).
 */
export function buildTargetWinPlan(
  gameId: string,
  rule: Pick<TargetedWinnerRule, 'id' | 'telegram_id' | 'pattern_preference'>,
  targetCartelas: GamePlayerLite[],
  opponents: GamePlayerLite[],
  alreadyCalledSet?: Set<number>
): TargetWinPlan | null {
  if (!targetCartelas || targetCartelas.length === 0) return null;

  // Build opponent fast-frequency map (how often each ball appears in 4-cell or 5-cell patterns of opponents)
  const opponentBallWeight = new Array<number>(76).fill(0);
  for (const opp of opponents) {
    const sets = extractAllPatternNumberSets(opp.card_matrix);
    const seenOnCard = new Set<number>();
    for (const s of sets) {
      const weight = s.nums.length <= 4 ? 2.2 : 1;
      for (const n of s.nums) {
        if (!seenOnCard.has(n)) {
          seenOnCard.add(n);
          opponentBallWeight[n] += weight;
        } else {
          opponentBallWeight[n] += 0.35;
        }
      }
    }
  }

  // Decide which pattern family to use for this game
  const pref = rule.pattern_preference || 'random';
  const families: ('outer_corners' | 'inner_corners' | 'line')[] =
    pref === 'outer_corners'
      ? ['outer_corners']
      : pref === 'inner_corners'
      ? ['inner_corners']
      : pref === 'line'
      ? ['line']
      : ['outer_corners', 'inner_corners', 'line'];

  const chosenFamily = families[Math.floor(Math.random() * families.length)];

  const allScoredOptions: {
    cartelaNumber: number;
    type: ConcretePatternType;
    family: 'outer_corners' | 'inner_corners' | 'line';
    label: string;
    nums: number[];
    remainingCount: number;
    overlapScore: number;
    allSets: number[][];
  }[] = [];

  for (const card of targetCartelas) {
    const sets = extractAllPatternNumberSets(card.card_matrix);
    const allNumsOnly = sets.map((s) => s.nums);
    for (const s of sets) {
      const remainingNums = alreadyCalledSet && alreadyCalledSet.size > 0
        ? s.nums.filter((n) => !alreadyCalledSet.has(n))
        : s.nums;
      if (remainingNums.length === 0) continue; // skip patterns already completed
      const overlapScore = remainingNums.reduce((acc, n) => acc + opponentBallWeight[n], 0);
      allScoredOptions.push({
        cartelaNumber: card.cartela_number,
        type: s.type,
        family: s.family,
        label: s.label,
        nums: s.nums,
        remainingCount: remainingNums.length,
        overlapScore,
        allSets: allNumsOnly,
      });
    }
  }

  if (allScoredOptions.length === 0) return null;

  const oppCount = opponents.length;
  const isSysPseudo = rule.id === 'syswin_daily_window';

  // For dense real crowds (>= 80 real cartelas) in Bot-Only mode, prefer lowest-overlap 4-ball patterns first
  // so a system bot can complete cleanly before real players saturate all 75 balls.
  let pool =
    isSysPseudo && oppCount >= 80
      ? allScoredOptions.filter((o) => o.family === 'outer_corners' || o.family === 'inner_corners')
      : allScoredOptions.filter((o) => o.family === chosenFamily);
  if (pool.length === 0) pool = allScoredOptions;

  pool.sort((a, b) => {
    if (a.overlapScore !== b.overlapScore) return a.overlapScore - b.overlapScore;
    return a.remainingCount - b.remainingCount;
  });
  // Pick randomly among the safest lowest-overlap options in that chosen family
  const topSliceCount = chosenFamily === 'line' ? Math.min(4, pool.length) : Math.min(Math.max(1, targetCartelas.length > 20 ? 3 : targetCartelas.length), pool.length);
  const chosen = pool[Math.floor(Math.random() * Math.max(1, topSliceCount))];

  // Crowd-adaptive call length when System-Only is active:
  // - 0-40 real cartelas (current normal traffic): 14-23 organic longer calls
  // - 40-120 real cartelas: 10-15 calls
  // - 120-500 real cartelas (heavy crowd scaling): 7-12 calls so a bot always wins before real cards fill safe headroom
  let minCalls = isSysPseudo ? 14 : 11;
  let maxCalls = isSysPseudo ? 21 : 16;
  if (isSysPseudo) {
    if (oppCount >= 220) {
      minCalls = 7;
      maxCalls = 10;
    } else if (oppCount >= 120) {
      minCalls = 8;
      maxCalls = 12;
    } else if (oppCount >= 80) {
      minCalls = 10;
      maxCalls = 13;
    } else if (oppCount >= 40) {
      minCalls = 11;
      maxCalls = 15;
    } else if (oppCount >= 18) {
      minCalls = 13;
      maxCalls = 18;
    } else if (oppCount <= 5) {
      minCalls = 16;
      maxCalls = 23;
    }
  } else {
    if (oppCount >= 120) {
      minCalls = 10;
      maxCalls = 13;
    } else if (oppCount >= 40) {
      minCalls = 10;
      maxCalls = 14;
    } else if (oppCount <= 6) {
      minCalls = 11;
      maxCalls = 16;
    }
  }
  const targetTotalCalls = minCalls + Math.floor(Math.random() * (maxCalls - minCalls + 1));

  // Combine target pattern sets cleanly (only needed for non-system personal multi-cartela guard)
  const allTargetPatternSets: number[][] = [];
  if (!isSysPseudo) {
    for (const card of targetCartelas) {
      for (const s of extractAllPatternNumberSets(card.card_matrix)) {
        allTargetPatternSets.push(s.nums);
      }
    }
  }

  const minFloor = isSysPseudo
    ? (oppCount >= 220 ? 7 : oppCount >= 120 ? 8 : oppCount >= 80 ? 10 : 11)
    : 10;

  return {
    gameId,
    ruleId: rule.id,
    telegramId: String(rule.telegram_id),
    cartelaNumber: chosen.cartelaNumber,
    patternType: chosen.type,
    patternLabel: chosen.label,
    targetNumbers: [...chosen.nums],
    targetTotalCalls: Math.max(minFloor, chosen.nums.length + (oppCount >= 80 && isSysPseudo ? 3 : 5), targetTotalCalls),
    allTargetPatternSets,
    systemOnlyMode: isSysPseudo,
  };
}

/**
 * Computes exact per-ball opponent threat counts across all 14 Bingo patterns:
 * - dangerCount[b]: number of opponents who fulfill a Bingo pattern IMMEDIATELY if ball `b` is called
 * - realDangerCount[b]: subset of dangerCount[b] for non-target REAL players (never allowed to fulfill Bingo!)
 * - near2Count[b]: number of opponents pushed from 2-away to 1-away if ball `b` is called
 * - near3Count[b]: number of opponents pushed from 3-away to 2-away if ball `b` is called
 */
function analyzeProtectedOpponents(
  opponents: GamePlayerLite[],
  calledMask: Uint8Array,
  winBallTarget: number
) {
  const dangerCount = new Int32Array(76);
  const realDangerCount = new Int32Array(76);
  const near2Count = new Int32Array(76);
  const near3Count = new Int32Array(76);
  const winBallBlockerCount = new Int32Array(76);

  for (let i = 0; i < opponents.length; i++) {
    const opp = opponents[i];
    const sets = extractAllPatternNumberSets(opp.card_matrix);
    const immediateMask = new Uint8Array(76);
    const near2Mask = new Uint8Array(76);
    const near3Mask = new Uint8Array(76);

    for (let sIdx = 0; sIdx < sets.length; sIdx++) {
      const nums = sets[sIdx].nums;
      let missing1 = -1;
      let missing2 = -1;
      let missing3 = -1;
      let missingCount = 0;

      for (let k = 0; k < nums.length; k++) {
        const n = nums[k];
        if (!calledMask[n]) {
          missingCount++;
          if (missingCount === 1) missing1 = n;
          else if (missingCount === 2) missing2 = n;
          else if (missingCount === 3) missing3 = n;
          else break;
        }
      }

      if (missingCount === 1 && missing1 > 0) {
        immediateMask[missing1] = 1;
      } else if (missingCount === 2 && missing1 > 0 && missing2 > 0) {
        near2Mask[missing1] = 1;
        near2Mask[missing2] = 1;
        if (winBallTarget > 0) {
          if (missing1 === winBallTarget) winBallBlockerCount[missing2]++;
          else if (missing2 === winBallTarget) winBallBlockerCount[missing1]++;
        }
      } else if (missingCount === 3 && missing1 > 0 && missing2 > 0 && missing3 > 0) {
        near3Mask[missing1] = 1;
        near3Mask[missing2] = 1;
        near3Mask[missing3] = 1;
      }
    }

    const isReal = !opp.is_system;
    for (let b = 1; b <= 75; b++) {
      if (immediateMask[b]) {
        dangerCount[b]++;
        if (isReal) realDangerCount[b]++;
      }
      if (near2Mask[b]) near2Count[b]++;
      if (near3Mask[b]) near3Count[b]++;
    }
  }

  return { dangerCount, realDangerCount, near2Count, near3Count, winBallBlockerCount };
}

/**
 * Pure ball-selection helper when a TargetWinPlan is active on a game (Targeted Real Winner OR System-Only Bot Window).
 * Hard Invariant: NEVER selects a ball that causes any protected non-winner (especially ANY non-target real player!)
 * to fulfill a Bingo pattern whenever ANY safe ball exists, and in Bot-Only mode keeps calls longer naturally
 * while always ensuring a clean Bot win before real players exhaust safe headroom.
 */
export function selectTargetedNextNumber(
  plan: TargetWinPlan,
  called: number[],
  players: GamePlayerLite[],
  options?: { earlyCall8Enabled?: boolean }
): number {
  const calledMask = new Uint8Array(76);
  for (let i = 0; i < called.length; i++) {
    const num = Number(called[i]);
    if (num >= 1 && num <= 75) calledMask[num] = 1;
  }

  const uncalled: number[] = [];
  for (let i = 1; i <= 75; i++) {
    if (!calledMask[i]) uncalled.push(i);
  }
  if (uncalled.length === 0) return 1;

  const opponents = plan.systemOnlyMode
    ? players.filter((p) => !p.is_system)
    : players.filter((p) => String(p.telegram_id) !== String(plan.telegramId));

  const remPattern = plan.targetNumbers.filter((n) => !calledMask[n]);
  const winBallTarget = remPattern.length === 1 ? remPattern[0] : -1;

  const {
    dangerCount,
    realDangerCount,
    near2Count,
    near3Count,
    winBallBlockerCount,
  } = analyzeProtectedOpponents(opponents, calledMask, winBallTarget);

  const safeFromAllOpponents = uncalled.filter((b) => dangerCount[b] === 0);
  const safeFromRealOpponents = uncalled.filter((b) => realDangerCount[b] === 0);
  const safeUniverse =
    safeFromAllOpponents.length > 0
      ? safeFromAllOpponents
      : safeFromRealOpponents.length > 0
      ? safeFromRealOpponents
      : uncalled;

  const pickBestFromList = (list: number[], addJitter = true): number => {
    const scored = list.map((b) => ({
      b,
      realDanger: realDangerCount[b],
      danger: dangerCount[b],
      blocker: winBallBlockerCount[b],
      near2: near2Count[b],
      near3: near3Count[b],
      jitter: addJitter ? Math.random() * 0.65 : 0,
    }));
    scored.sort((a, b) => {
      if (a.realDanger !== b.realDanger) return a.realDanger - b.realDanger;
      if (a.danger !== b.danger) return a.danger - b.danger;
      if (a.blocker !== b.blocker) return a.blocker - b.blocker;
      if (a.near2 !== b.near2) return a.near2 - b.near2;
      if (a.near3 !== b.near3) return a.near3 - b.near3;
      return a.jitter - b.jitter;
    });
    return scored[0].b;
  };

  // ── BRANCH 1: SYSTEM-ONLY (BOT-ONLY) MODE ──────────────────────────────────
  // High-speed scan across ALL system bots (up to 500+) so calls stay naturally longer while
  // ensuring ZERO real players ever fulfill a Bingo pattern!
  if (plan.systemOnlyMode) {
    const systemBots = players.filter((p) => Boolean(p.is_system));
    const botWinCount = new Int32Array(76);
    const bot1AwayBoost = new Int32Array(76);
    const bot2AwayBoost = new Int32Array(76);

    for (let i = 0; i < systemBots.length; i++) {
      const bot = systemBots[i];
      const sets = extractAllPatternNumberSets(bot.card_matrix);
      const winMask = new Uint8Array(76);
      const near1Mask = new Uint8Array(76);
      const near2Mask = new Uint8Array(76);

      for (let sIdx = 0; sIdx < sets.length; sIdx++) {
        const nums = sets[sIdx].nums;
        let m1 = -1;
        let m2 = -1;
        let m3 = -1;
        let mCount = 0;

        for (let k = 0; k < nums.length; k++) {
          const n = nums[k];
          if (!calledMask[n]) {
            mCount++;
            if (mCount === 1) m1 = n;
            else if (mCount === 2) m2 = n;
            else if (mCount === 3) m3 = n;
            else break;
          }
        }
        if (mCount === 1 && m1 > 0) {
          winMask[m1] = 1;
        } else if (mCount === 2 && m1 > 0 && m2 > 0) {
          near1Mask[m1] = 1;
          near1Mask[m2] = 1;
        } else if (mCount === 3 && m1 > 0 && m2 > 0 && m3 > 0) {
          near2Mask[m1] = 1;
          near2Mask[m2] = 1;
          near2Mask[m3] = 1;
        }
      }

      for (let b = 1; b <= 75; b++) {
        if (winMask[b]) botWinCount[b]++;
        if (near1Mask[b]) bot1AwayBoost[b]++;
        if (near2Mask[b]) bot2AwayBoost[b]++;
      }
    }

    const safeBotWinBalls = safeUniverse.filter((b) => botWinCount[b] > 0);
    const zeroDangerUncalledCount = safeFromAllOpponents.length;
    const realThreatCount = uncalled.reduce((acc, b) => acc + (realDangerCount[b] > 0 ? 1 : 0), 0);
    const superCleanSafeBalls = safeUniverse.filter((b) => near2Count[b] === 0 && botWinCount[b] === 0);
    const realOpponentCount = opponents.length;

    // Crowd-adaptive minimum calls:
    // - 0-59 real cartelas: stay at organic 12-13+ calls
    // - 60-500 real cartelas: scale minimum floor smoothly down so bots always finish before real danger saturates 75 balls
    const baseMinNatural = options?.earlyCall8Enabled ? 13 : 12;
    const minNaturalCalls =
      realOpponentCount >= 220
        ? 6
        : realOpponentCount >= 140
        ? 7
        : realOpponentCount >= 90
        ? 9
        : realOpponentCount >= 55
        ? 10
        : baseMinNatural;
    const effectiveTargetCalls =
      realOpponentCount >= 80
        ? Math.max(minNaturalCalls, Math.min(plan.targetTotalCalls, minNaturalCalls + 3))
        : Math.max(plan.targetTotalCalls, minNaturalCalls);

    const zeroDangerFloor =
      realOpponentCount >= 60
        ? Math.min(50, Math.max(28, Math.floor(realOpponentCount * 0.45)))
        : Math.max(28, Math.min(40, 22 + Math.floor(realOpponentCount * 0.35)));
    const superCleanFloor = realOpponentCount >= 40 ? 8 : 4;
    const realThreatCeiling = realOpponentCount >= 40 ? 2 : 3;

    // Low headroom means real players are getting close -> finish cleanly with a bot win NOW!
    const headroomLow =
      zeroDangerUncalledCount <= zeroDangerFloor ||
      superCleanSafeBalls.length <= superCleanFloor ||
      realThreatCount >= realThreatCeiling ||
      (realOpponentCount >= 100 && safeBotWinBalls.length > 0 && zeroDangerUncalledCount <= 44);

    // 1A. Finish cleanly with a single System Bot win once we hit longer target calls OR real safety margin tightens
    if (safeBotWinBalls.length > 0) {
      const reachedLongWindow = called.length + 1 >= effectiveTargetCalls;
      if (reachedLongWindow || headroomLow) {
        const rankedWins = [...safeBotWinBalls].sort((a, b) => {
          if (realDangerCount[a] !== realDangerCount[b]) return realDangerCount[a] - realDangerCount[b];
          // Prefer fewer simultaneous bot winners (1 single clean bot instead of 5+ bot tie / REMATCH!)
          if (botWinCount[a] !== botWinCount[b]) return botWinCount[a] - botWinCount[b];
          if (near2Count[a] !== near2Count[b]) return near2Count[a] - near2Count[b];
          return Math.random() - 0.5;
        });
        return rankedWins[0];
      }
    }

    // 1B. Hold & pace naturally across longer calls while zero real players fulfill Bingo!
    // Prefer balls that do NOT prematurely finish a bot below `minNaturalCalls` while plenty of safe fillers exist,
    // and weave primary bot's balls toward `effectiveTargetCalls` (faster under heavy 80-500 real crowds).
    const nonFinishingFillers = safeUniverse.filter((b) => botWinCount[b] === 0 && !remPattern.includes(b));
    const bestCleanFillers = superCleanSafeBalls.filter((b) => !remPattern.includes(b));
    const fillerPool = bestCleanFillers.length > 0 ? bestCleanFillers : nonFinishingFillers;

    const nonFinishingPlanBalls = remPattern.filter((b) => dangerCount[b] === 0 && botWinCount[b] === 0);
    const safePlanBalls = remPattern.filter((b) => dangerCount[b] === 0);
    // Primary plan is only completable if EVERY remaining ball in remPattern has realDangerCount === 0!
    const primaryPlanUnblocked = remPattern.length > 0 && remPattern.every((b) => realDangerCount[b] === 0);

    const holdChance = realOpponentCount >= 140 ? 0.12 : realOpponentCount >= 80 ? 0.25 : 0.52;
    const boostMinCall = realOpponentCount >= 80 ? 2 : 4;

    // If still below desired longer call window and safe fillers exist, stay in safe non-threatening fillers
    // while ensuring at least 1 bot reaches 1-away cleanly before safe headroom narrows!
    if (called.length + 1 < effectiveTargetCalls && !headroomLow) {
      if (fillerPool.length > 0 && (!primaryPlanUnblocked || nonFinishingPlanBalls.length === 0 || remPattern.length <= 1 || Math.random() < holdChance)) {
        const mildAdvance = fillerPool.filter((b) => bot1AwayBoost[b] > 0 || bot2AwayBoost[b] > 0);
        const needBotReadiness = safeBotWinBalls.length === 0 && (called.length >= boostMinCall || zeroDangerUncalledCount <= 48 || realThreatCount >= 1);
        return pickBestFromList(mildAdvance.length > 0 && needBotReadiness ? mildAdvance : fillerPool);
      }
      if (primaryPlanUnblocked && nonFinishingPlanBalls.length > 0) {
        return pickBestFromList(nonFinishingPlanBalls);
      }
    }

    // Ready to advance toward completion (`called.length + 1 >= effectiveTargetCalls` or `headroomLow`),
    // ONLY advance primary bot if its full remaining pattern is unblocked (`primaryPlanUnblocked`).
    if (primaryPlanUnblocked && safePlanBalls.length > 0 && (safeFromAllOpponents.length > 0 || safePlanBalls.some((b) => realDangerCount[b] === 0))) {
      if (called.length + 1 < minNaturalCalls && !headroomLow && fillerPool.length > 0 && remPattern.length <= 1) {
        return pickBestFromList(fillerPool);
      }
      return pickBestFromList(safePlanBalls);
    }

    // 1C. Primary bot blocked or missing 1-away bot -> immediately pivot across ALL 500 bots to push a safe bot to win,
    // sorting LOWEST real-player near2Count FIRST so we NEVER collapse remaining safe balls!
    const botPushSafe = safeUniverse.filter(
      (b) => (bot1AwayBoost[b] > 0 || bot2AwayBoost[b] > 0) && (called.length + 1 >= minNaturalCalls || headroomLow || botWinCount[b] === 0)
    );
    if (botPushSafe.length > 0) {
      botPushSafe.sort((a, b) => {
        if (realDangerCount[a] !== realDangerCount[b]) return realDangerCount[a] - realDangerCount[b];
        if (near2Count[a] !== near2Count[b]) return near2Count[a] - near2Count[b];
        if (bot1AwayBoost[b] !== bot1AwayBoost[a]) return bot1AwayBoost[b] - bot1AwayBoost[a];
        if (near3Count[a] !== near3Count[b]) return near3Count[a] - near3Count[b];
        return bot2AwayBoost[b] - bot2AwayBoost[a];
      });
      return botPushSafe[0];
    }

    // 1D. Strict safety fallback: stay inside `safeUniverse` (`realDangerCount === 0`) so NO real player ever fulfills Bingo!
    if (safeBotWinBalls.length > 0 && (headroomLow || called.length + 1 >= minNaturalCalls)) {
      return [...safeBotWinBalls].sort((a, b) => {
        if (realDangerCount[a] !== realDangerCount[b]) return realDangerCount[a] - realDangerCount[b];
        if (botWinCount[a] !== botWinCount[b]) return botWinCount[a] - botWinCount[b];
        return near2Count[a] - near2Count[b];
      })[0];
    }
    return pickBestFromList(nonFinishingFillers.length > 0 ? nonFinishingFillers : safeUniverse);
  }

  // ── BRANCH 2: TARGETED REAL PLAYER WINNER MODE ─────────────────────────────
  // Protect ALL other players (especially ALL other real players!) from completing Bingo before/with target user.
  const targetUnplannedWinBalls = new Set<number>();
  for (const pNums of plan.allTargetPatternSets) {
    const rem = pNums.filter((n) => !calledMask[n]);
    if (rem.length === 1 && !remPattern.includes(rem[0])) {
      targetUnplannedWinBalls.add(rem[0]);
    }
  }

  const safeFillers = safeUniverse.filter(
    (b) => !remPattern.includes(b) && !targetUnplannedWinBalls.has(b) && dangerCount[b] === 0
  );

  if (remPattern.length === 0) {
    return pickBestFromList(safeUniverse);
  }

  const earlyFloor = Math.max(10, options?.earlyCall8Enabled ? 11 : 10);
  const effectiveTargetCalls = Math.max(plan.targetTotalCalls, earlyFloor);

  if (remPattern.length === 1) {
    const winBall = remPattern[0];
    const dangerBallsCount = uncalled.reduce((acc, b) => acc + (dangerCount[b] > 0 ? 1 : 0), 0);
    const cleanFillers = safeFillers.filter((f) => winBallBlockerCount[f] === 0);
    const fillerPool = cleanFillers.length > 0 ? cleanFillers : safeFillers;

    const belowFloor = called.length + 1 < earlyFloor;
    const shouldHoldForPacing =
      dangerCount[winBall] === 0 &&
      fillerPool.length > 0 &&
      (belowFloor || (called.length + 1 < effectiveTargetCalls && dangerBallsCount === 0));

    if (shouldHoldForPacing) {
      const superCleanFillers = fillerPool.filter((f) => near2Count[f] <= 2);
      return pickBestFromList(superCleanFillers.length > 0 ? superCleanFillers : fillerPool);
    }

    if (dangerCount[winBall] === 0) {
      return winBall;
    }

    const soloAltWins = Array.from(targetUnplannedWinBalls).filter((b) => dangerCount[b] === 0);
    if (soloAltWins.length > 0) {
      return pickBestFromList(soloAltWins, false);
    }

    if (safeFillers.length > 0 && realDangerCount[winBall] > 0) {
      return pickBestFromList(safeFillers);
    }

    const allTarget1Away = Array.from(new Set([winBall, ...Array.from(targetUnplannedWinBalls)]));
    return pickBestFromList(allTarget1Away, false);
  }

  const safePatternBalls = remPattern.filter((b) => dangerCount[b] === 0);
  const patternDirectlyThreatened = remPattern.some((b) => dangerCount[b] > 0 || near2Count[b] >= 2);
  const callsRemainingToTarget = Math.max(1, effectiveTargetCalls - called.length);

  if (safePatternBalls.length > 0) {
    const urgentTurnBudget = remPattern.length >= Math.max(2, callsRemainingToTarget - 2);
    if (patternDirectlyThreatened || safeFillers.length === 0 || urgentTurnBudget) {
      return pickBestFromList(safePatternBalls);
    }

    if (remPattern.length === 2 && called.length + 2 < earlyFloor && safeFillers.length > 0) {
      return pickBestFromList(safeFillers);
    }

    const organicRatio = Math.min(0.6, Math.max(0.35, remPattern.length / callsRemainingToTarget));
    if (Math.random() < organicRatio) {
      return pickBestFromList(safePatternBalls);
    }
    return pickBestFromList(safeFillers);
  }

  const targetPlayers = players.filter((p) => String(p.telegram_id) === String(plan.telegramId));
  const safeAltPatternBalls = new Set<number>();
  for (const tp of targetPlayers) {
    for (const s of extractAllPatternNumberSets(tp.card_matrix)) {
      const rem = s.nums.filter((n) => !calledMask[n]);
      if (rem.length > 0 && rem.every((n) => dangerCount[n] === 0)) {
        rem.forEach((n) => safeAltPatternBalls.add(n));
      }
    }
  }
  if (safeAltPatternBalls.size > 0) {
    return pickBestFromList(Array.from(safeAltPatternBalls));
  }

  if (safeFillers.length > 0) {
    return pickBestFromList(safeFillers);
  }
  return pickBestFromList(safeFromRealOpponents.length > 0 ? safeFromRealOpponents : remPattern);
}

export interface ZeroWinDepositorFilter {
  threshold?: number;
  op?: 'gte' | 'lte';
  winFilter?: 'zero' | 'all';
  wdThreshold?: number;
  wdOp?: 'all' | 'lte' | 'gte';
  search?: string;
  limit?: number;
  offset?: number;
}

export interface ZeroWinDepositorItem {
  id: string;
  telegram_id: string;
  first_name: string;
  username: string | null;
  role: string;
  main_balance: number;
  bonus_balance: number;
  total_wins: number;
  total_games: number;
  total_deposited: number;
  deposit_count: number;
  last_deposit_at: string | null;
  total_withdrawn: number;
  withdrawal_count: number;
  has_active_rule: boolean;
  created_at: string | null;
}

function isDepositorRpcMissing(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42883' ||
    code === 'PGRST202' ||
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('get_zero_win_depositors_page')
  );
}

interface AggregatedDepositorEntry {
  id: string;
  telegram_id: string;
  first_name: string;
  username: string | null;
  role: string;
  main_balance: number;
  bonus_balance: number;
  total_wins: number;
  total_games: number;
  total_deposited: number;
  deposit_count: number;
  last_deposit_at: string | null;
  total_withdrawn: number;
  withdrawal_count: number;
  created_at: string | null;
}

let depositorsFallbackCache: {
  loadedAt: number;
  rows: AggregatedDepositorEntry[];
} | null = null;
const DEPOSITORS_CACHE_TTL_MS = 15_000;

/**
 * Analyze all approved player deposits & withdrawals across the full database (1,000,000+ rows via SQL RPC
 * with deterministic keyset-ordered JS fallback) and return paginated chunks (default 10 per page)
 * matching dynamic deposit threshold (>= or <= threshold, default >= 500 ETB), win filter, and
 * withdrawal filter (all / <= wd_threshold / >= wd_threshold, e.g. <= 300 ETB).
 */
export async function getZeroWinDepositorsAnalysis(filter: ZeroWinDepositorFilter = {}): Promise<{
  players: ZeroWinDepositorItem[];
  summary: {
    total_matching: number;
    threshold: number;
    op: 'gte' | 'lte';
    win_filter: 'zero' | 'all';
    wd_threshold: number;
    wd_op: 'all' | 'lte' | 'gte';
    total_deposits_sum: number;
    total_withdrawals_sum: number;
    limit: number;
    offset: number;
    has_more: boolean;
  };
}> {
  const threshold = Math.max(0, Number(filter.threshold ?? 500) || 0);
  const op: 'gte' | 'lte' = filter.op === 'lte' ? 'lte' : 'gte';
  const winFilter: 'zero' | 'all' = filter.winFilter === 'all' ? 'all' : 'zero';
  const wdThreshold = Math.max(0, Number(filter.wdThreshold ?? 300) || 0);
  const wdOp: 'all' | 'lte' | 'gte' =
    filter.wdOp === 'lte' ? 'lte' : filter.wdOp === 'gte' ? 'gte' : 'all';
  const cleanSearch = (filter.search || '').trim().toLowerCase().replace(/^@/, '');
  const limit = Math.max(1, Math.min(100, Math.floor(Number(filter.limit) || 10)));
  const offset = Math.max(0, Math.floor(Number(filter.offset) || 0));

  // 1. Primary ultra-fast Postgres RPC path (handles 1,000,000+ rows natively in DB)
  try {
    const { data: rpcData, error: rpcErr } = await supabase.rpc('get_zero_win_depositors_page', {
      p_threshold: threshold,
      p_op: op,
      p_win_filter: winFilter,
      p_search: cleanSearch,
      p_limit: limit,
      p_offset: offset,
      p_wd_threshold: wdThreshold,
      p_wd_op: wdOp,
    });

    if (
      !rpcErr &&
      rpcData &&
      Array.isArray(rpcData.players) &&
      rpcData.summary &&
      rpcData.summary.total_withdrawals_sum !== undefined
    ) {
      const totalMatching = Number(rpcData.summary.total_matching || 0);
      return {
        players: rpcData.players.map((p: any) => ({
          ...p,
          total_withdrawn: Number(p.total_withdrawn || 0),
          withdrawal_count: Number(p.withdrawal_count || 0),
        })),
        summary: {
          total_matching: totalMatching,
          threshold,
          op,
          win_filter: winFilter,
          wd_threshold: wdThreshold,
          wd_op: wdOp,
          total_deposits_sum: Number(rpcData.summary.total_deposits_sum || 0),
          total_withdrawals_sum: Number(rpcData.summary.total_withdrawals_sum || 0),
          limit,
          offset,
          has_more: Boolean(rpcData.summary.has_more ?? (offset + rpcData.players.length < totalMatching)),
        },
      };
    }

    if (rpcErr && !isDepositorRpcMissing(rpcErr)) {
      console.warn('[TargetedWinners] RPC get_zero_win_depositors_page fallback:', rpcErr.message);
    }
  } catch (err: any) {
    if (!isDepositorRpcMissing(err)) {
      console.warn('[TargetedWinners] RPC invocation fallback:', err?.message || err);
    }
  }

  // 2. Fallback path (pre-migration / local mock): deterministic full pagination + 15s cache
  const nowMs = Date.now();
  const [aggregatedRows, activeRules] = await Promise.all([
    (async () => {
      if (depositorsFallbackCache && nowMs - depositorsFallbackCache.loadedAt < DEPOSITORS_CACHE_TTL_MS && offset > 0) {
        return depositorsFallbackCache.rows;
      }

      const [approvedDeposits, approvedWithdrawals, allUsers] = await Promise.all([
        fetchAllPaginatedRows(async (fromIdx, toIdx) => {
          return supabase
            .from('deposits')
            .select('id, telegram_id, amount, created_at')
            .eq('status', 'approved')
            .order('id', { ascending: true })
            .range(fromIdx, toIdx);
        }),
        fetchAllPaginatedRows(async (fromIdx, toIdx) => {
          return supabase
            .from('withdrawals')
            .select('id, telegram_id, amount, created_at')
            .eq('status', 'approved')
            .order('id', { ascending: true })
            .range(fromIdx, toIdx);
        }),
        fetchAllPaginatedRows(async (fromIdx, toIdx) => {
          return supabase
            .from('users')
            .select('id, telegram_id, first_name, username, role, status, main_balance, bonus_balance, total_wins, total_games, created_at')
            .order('id', { ascending: true })
            .range(fromIdx, toIdx);
        }),
      ]);

      const depMap = new Map<string, { total: number; count: number; lastAt: string | null }>();
      for (const d of approvedDeposits || []) {
        const tid = String(d.telegram_id || '').trim();
        if (!tid) continue;
        const cur = depMap.get(tid) || { total: 0, count: 0, lastAt: null };
        cur.total += Number(d.amount || 0);
        cur.count += 1;
        if (d.created_at && (!cur.lastAt || d.created_at > cur.lastAt)) {
          cur.lastAt = d.created_at;
        }
        depMap.set(tid, cur);
      }

      const wdMap = new Map<string, { total: number; count: number }>();
      for (const w of approvedWithdrawals || []) {
        const tid = String(w.telegram_id || '').trim();
        if (!tid) continue;
        const cur = wdMap.get(tid) || { total: 0, count: 0 };
        cur.total += Number(w.amount || 0);
        cur.count += 1;
        wdMap.set(tid, cur);
      }

      const combined: AggregatedDepositorEntry[] = [];
      for (const u of allUsers || []) {
        const tid = String(u.telegram_id || '').trim();
        if (!tid || tid.startsWith('10000000') || tid.startsWith('sys_')) continue;
        if (String(u.status || '').toLowerCase() === 'inactive') continue;
        if (u.role && u.role !== 'user') continue;

        const dep = depMap.get(tid);
        if (!dep || dep.count === 0) continue;
        const wd = wdMap.get(tid);

        combined.push({
          id: String(u.id),
          telegram_id: tid,
          first_name: u.first_name || 'Player',
          username: u.username || null,
          role: u.role || 'user',
          main_balance: Number(u.main_balance || 0),
          bonus_balance: Number(u.bonus_balance || 0),
          total_wins: Number(u.total_wins || 0),
          total_games: Number(u.total_games || 0),
          total_deposited: Number(dep.total.toFixed(2)),
          deposit_count: dep.count,
          last_deposit_at: dep.lastAt,
          total_withdrawn: Number((wd?.total || 0).toFixed(2)),
          withdrawal_count: wd?.count || 0,
          created_at: u.created_at || null,
        });
      }

      // Sort highest deposited first (deterministic tie-break on telegram_id)
      combined.sort((a, b) => {
        if (b.total_deposited !== a.total_deposited) return b.total_deposited - a.total_deposited;
        if (b.deposit_count !== a.deposit_count) return b.deposit_count - a.deposit_count;
        return a.telegram_id.localeCompare(b.telegram_id);
      });

      depositorsFallbackCache = { loadedAt: Date.now(), rows: combined };
      return combined;
    })(),
    targetedWinnerService.listRulesAdmin('active').then((r) => r.rules).catch(() => []),
  ]);

  const activeRuleTids = new Set(activeRules.map((r) => String(r.telegram_id)));
  const matched: ZeroWinDepositorItem[] = [];
  let totalDepositsSum = 0;
  let totalWithdrawalsSum = 0;

  for (const row of aggregatedRows) {
    if (winFilter === 'zero' && row.total_wins > 0) continue;

    const matchesThreshold = op === 'lte' ? row.total_deposited <= threshold : row.total_deposited >= threshold;
    if (!matchesThreshold) continue;

    if (wdOp === 'lte' && row.total_withdrawn > wdThreshold) continue;
    if (wdOp === 'gte' && row.total_withdrawn < wdThreshold) continue;

    if (cleanSearch) {
      const hay = `${row.telegram_id} ${row.first_name || ''} ${row.username || ''}`.toLowerCase();
      if (!hay.includes(cleanSearch)) continue;
    }

    totalDepositsSum += row.total_deposited;
    totalWithdrawalsSum += row.total_withdrawn;
    matched.push({
      ...row,
      has_active_rule: activeRuleTids.has(row.telegram_id),
    });
  }

  const pagePlayers = matched.slice(offset, offset + limit);
  return {
    players: pagePlayers,
    summary: {
      total_matching: matched.length,
      threshold,
      op,
      win_filter: winFilter,
      wd_threshold: wdThreshold,
      wd_op: wdOp,
      total_deposits_sum: Number(totalDepositsSum.toFixed(2)),
      total_withdrawals_sum: Number(totalWithdrawalsSum.toFixed(2)),
      limit,
      offset,
      has_more: offset + pagePlayers.length < matched.length,
    },
  };
}

export const targetedWinnerService = new TargetedWinnerService();
