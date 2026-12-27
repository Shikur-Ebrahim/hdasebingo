import { supabase } from './supabase';
import { generateBingoCard, getFixedCartelaMatrix } from './BingoEngine';
import { invalidatePoolsCache } from '../routes/bingo';
import { emitSeatDelta, syncGameSeatMemory } from './seatStreamService';
import { fetchAllPaginatedRows } from './financialAuditService';

// Default stake target ranges: all 4 stakes ON by default when System Players are activated
export const DEFAULT_STAKE_CONFIGS = {
  stake_1: { min: 4, max: 15, enabled: true },
  stake_2: { min: 3, max: 9, enabled: true },
  stake_3: { min: 2, max: 5, enabled: true },
  stake_4: { min: 2, max: 4, enabled: true },
};

/**
 * Sanitize and normalize stake configs so min >= 1 and max >= min on save and read.
 */
export function normalizeStakeConfigs(rawConfigs: any): Record<string, { min: number; max: number; enabled: boolean }> {
  const keys = ['stake_1', 'stake_2', 'stake_3', 'stake_4'] as const;
  const result: Record<string, { min: number; max: number; enabled: boolean }> = {};
  for (const key of keys) {
    const def = DEFAULT_STAKE_CONFIGS[key];
    const src = rawConfigs && rawConfigs[key] ? rawConfigs[key] : {};
    const parsedMin = Number(src.min);
    const parsedMax = Number(src.max);
    const min = Math.max(1, Number.isFinite(parsedMin) && parsedMin > 0 ? Math.floor(parsedMin) : def.min);
    const max = Math.max(min, Number.isFinite(parsedMax) && parsedMax > 0 ? Math.floor(parsedMax) : Math.max(min, def.max));
    const enabled = src.enabled !== undefined ? Boolean(src.enabled) : def.enabled;
    result[key] = { min, max, enabled };
  }
  return result;
}

/**
 * Sanitize and normalize schedule end time.
 * Default is '24:00' (Midnight). Supports optional post-midnight extensions
 * from '+1' ('25:00' / 01:00 AM) up to '+5' ('29:00' / 05:00 AM).
 */
export function normalizeScheduleEnd(raw?: string | null): string {
  const s = String(raw || '24:00').trim();
  if (!s || s === '00:00' || s === '23:59') return '24:00';

  const plusMatch = s.match(/^\+(\d+)$/);
  if (plusMatch) {
    const extra = Math.max(0, Math.min(5, parseInt(plusMatch[1], 10) || 0));
    return `${24 + extra}:00`;
  }

  const [hPart, mPart] = s.split(':');
  let h = parseInt(hPart, 10);
  if (isNaN(h)) return '24:00';
  const m = Math.max(0, Math.min(59, parseInt(mPart || '0', 10) || 0));

  if (h === 0) {
    h = 24;
  } else if (h >= 1 && h <= 5) {
    // 01:00..05:xx represents +1h..+5h past 24:00
    h += 24;
  }

  if (h < 6) return '06:00';
  if (h > 29 || (h === 29 && m > 0)) return '29:00';

  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

// Default Waiter Player configs: all stakes default OFF, 1-2 bots each, 1 cartela each (backed by Agent Balance)
export const DEFAULT_WAITER_STAKE_CONFIGS = {
  stake_1: { enabled: false, min: 1, max: 2 },
  stake_2: { enabled: false, min: 1, max: 2 },
  stake_3: { enabled: false, min: 1, max: 2 },
  stake_4: { enabled: false, min: 1, max: 2 },
};

/**
 * Calculate dynamic waiting countdown duration based on target/max bot count.
 * - Standard pool (<= 15 bots): 30s (default quick start)
 * - Medium pool (16-30 bots): 40s
 * - Busy pool (31-60 bots): 55s
 * - Large pool (61-100 bots): 75s
 * - Giant pool (> 100 bots): up to 90s - 120s
 */
export function calculateWaitingDuration(targetBots: number, configuredWaitingSec = 30): number {
  const base = Math.max(25, Number(configuredWaitingSec) || 30);
  if (targetBots <= 15) return base;
  if (targetBots <= 30) return Math.max(base, 40);
  if (targetBots <= 60) return Math.max(base, 55);
  if (targetBots <= 100) return Math.max(base, 75);
  return Math.min(120, Math.max(base, Math.round(35 + targetBots * 0.4)));
}

// Modern authentic player handles pool (featuring @, $, %, ., emojis, gaming tags, and non-repeated Ethiopian nicknames)
const BOT_ROOTS = [
  'miki', 'dani', 'alex', 'robel', 'natty', 'sami', 'yoni', 'teddy', 'bini', 'abdu',
  'kaleb', 'dagi', 'aman', 'fasil', 'henok', 'ermias', 'nahom', 'brook', 'dawit', 'biruk',
  'beti', 'hanna', 'sara', 'marta', 'tsion', 'liyu', 'helen', 'eden', 'ruth', 'feven',
  'blen', 'genet', 'sosina', 'kalki', 'mimi', 'tigist', 'hiwi', 'mahlet', 'saron', 'ruta',
  'hermela', 'nardos', 'meron', 'rediet', 'haset', 'lensa', 'bontu', 'hawine', 'chaltu', 'biftu',
  'zeineb', 'rahwa', 'weyni', 'selam', 'abebe', 'kebede', 'almaz', 'chala', 'yared', 'abel',
  'eyob', 'kibrom', 'bereket', 'surafel', 'tamirat', 'mikiyas', 'tewodros', 'desta', 'haile', 'girma',
  'muluken', 'tesfaye', 'getachew', 'ashenafi', 'tadesse', 'kassahun', 'fikadu', 'mulugeta', 'worku', 'dereje',
  'negash', 'endale', 'amanuel', 'fisseha', 'senay', 'bisrat', 'eskinder', 'tilahun', 'tariku', 'elias',
  'tedros', 'nebiyu', 'dagim', 'samson', 'temesgen', 'zelalem', 'zelek', 'belay', 'belete', 'yonas'
];

const BOT_TAGS = ['pro', 'win', 'king', 'queen', 'star', 'lucky', 'boss', 'gold', 'cash', 'vip', 'fast', 'top', 'tiger', 'lion', 'speed', 'addis', 'ethio', 'habesha', 'bingo', 'money'];
const BOT_EMOJIS = ['💎', '⚡', '🔥', '👑', '✨', '⭐', '🎯', '🚀', '🦁', '🏆', '💰', '🍀', '🌟', '💫', '🦅', '🎲', '💥', '🤍', '🌹', '🕊️', '💸', '🧨', '🥇', '🔮', '🎮'];
const BOT_NUMS = ['01', '07', '10', '11', '21', '24', '77', '88', '99', '100', '777', '007', '1', '2', '3', '7', '9'];

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Generate 1,000 completely unique stylized system player handles
 * using characters like @, $, %, ., emojis, gaming nicknames, and numbers.
 * Zero duplicate names guaranteed.
 */
export function generateStylizedSystemNames(count = 1000): string[] {
  const set = new Set<string>();
  const list: string[] = [];

  const add = (name: string) => {
    if (!set.has(name) && list.length < count) {
      set.add(name);
      list.push(name);
    }
  };

  let cycle = 0;
  while (list.length < count && cycle < 300) {
    for (let i = 0; i < BOT_ROOTS.length && list.length < count; i++) {
      const r = BOT_ROOTS[i];
      const em = BOT_EMOJIS[(i + cycle * 3) % BOT_EMOJIS.length];
      const tag = BOT_TAGS[(i + cycle * 5) % BOT_TAGS.length];
      const num = BOT_NUMS[(i + cycle * 7) % BOT_NUMS.length];

      const pType = (i + cycle) % 25;
      let name = '';
      switch (pType) {
        case 0: name = `@${r}_${num}`; break;
        case 1: name = `${em}${cap(r)}$`; break;
        case 2: name = `${cap(r)}%${num}`; break;
        case 3: name = `@${r}.${tag}`; break;
        case 4: name = `${em}${cap(r)}${em}`; break;
        case 5: name = `${cap(r)}.x$`; break;
        case 6: name = `@${tag}_${r}`; break;
        case 7: name = `${cap(r)}.et%`; break;
        case 8: name = `${cap(r)}$$`; break;
        case 9: name = `${cap(r)}@${num}`; break;
        case 10: name = `${tag}_${cap(r)}%`; break;
        case 11: name = `${em} ${cap(r)}`; break;
        case 12: name = `${cap(r)}_${num}%`; break;
        case 13: name = `@${r}_${tag}${num}`; break;
        case 14: name = `${cap(r)}${em}$`; break;
        case 15: name = `★${cap(r)}★`; break;
        case 16: name = `${cap(r)}.pro$`; break;
        case 17: name = `🎯${cap(r)}🎯`; break;
        case 18: name = `@${r}_win${num}`; break;
        case 19: name = `${cap(r)}#${num}`; break;
        case 20: name = `${em}${r}_${num}%`; break;
        case 21: name = `@${tag}.${r}$`; break;
        case 22: name = `${cap(r)}.win%`; break;
        case 23: name = `💎${r}@${num}`; break;
        case 24: name = `${cap(r)}${num}$$`; break;
      }
      add(name);
    }
    cycle++;
  }

  return list;
}

// Separate name pool exclusively for HDASE 100 (Mini 100-cartela room) — 0% overlap with Official BOT_ROOTS
const MINI_ROOM_ROOTS = [
  'abraha', 'adem', 'afyaf', 'alemayehu', 'alula', 'amare', 'andualem', 'aragaw', 'asrat', 'atnafu',
  'awol', 'ayalew', 'ayele', 'bahta', 'bekele', 'berhane', 'berhe', 'beyene', 'biniam', 'birhanu',
  'bogale', 'dagne', 'degefu', 'demeke', 'desalegn', 'dibaba', 'dinku', 'ejigu', 'endalk', 'eshetu',
  'fantu', 'fenta', 'fekre', 'feyisa', 'gashaw', 'gebru', 'gedion', 'gemechu', 'gessese', 'getaneh',
  'gizaw', 'gobena', 'goshu', 'guluma', 'habtamu', 'hailu', 'hasen', 'hassen', 'ibrahim', 'imran',
  'jemal', 'kadir', 'kalayu', 'kebret', 'kefale', 'kenea', 'kiflu', 'kinfe', 'lemma', 'liben',
  'mamush', 'medhin', 'megersa', 'mekonen', 'melaku', 'melese', 'mengistu', 'meseret', 'mesfin', 'minilik',
  'misael', 'mitiku', 'mohammed', 'mokenen', 'moti', 'muhammed', 'mulatu', 'nasir', 'negatu', 'nigus',
  'olana', 'omar', 'rahel', 'sadia', 'saed', 'salim', 'seid', 'seifu', 'shewa', 'shiferaw',
  'shukri', 'sileshi', 'simeneh', 'sisay', 'solomon', 'tadele', 'takel', 'taye', 'tefera', 'tekalign'
];
const MINI_ROOM_TAGS = ['mini', 'quick', 'rush', 'ace', 'nova', 'club', 'zone', 'play', 'hub', 'max', 'dash', 'bolt', 'peak', 'edge', 'wave', 'glow', 'fire', 'hero', 'champ', 'prime'];
const MINI_ROOM_PREFIXES = ['mr', 'ms', 'xo', 'zz', 'hx', 'et', 'ab', 'kx', 'vx', 'rx'];
const MINI_ROOM_EMOJIS = ['♠️', '♣️', '♦️', '♥️', '🎪', '🏅', '🎖️', '💠', '🔷', '🔶', '🟢', '🟣', '🟡', '🔵', '⚔️', '🛡️', '🌈', '☄️', '🪐', '🎵'];
const MINI_ROOM_NUMS = ['12', '15', '18', '22', '25', '33', '44', '45', '50', '55', '66', '75', '81', '90', '95', '101', '202'];

export function generateMiniRoomSystemNames(count = 500): string[] {
  const officialSet = new Set(generateStylizedSystemNames(1000).map(n => n.toLowerCase()));
  const set = new Set<string>();
  const list: string[] = [];

  const add = (name: string) => {
    const key = name.toLowerCase();
    if (!set.has(key) && !officialSet.has(key) && list.length < count) {
      set.add(key);
      list.push(name);
    }
  };

  let cycle = 0;
  while (list.length < count && cycle < 200) {
    for (let i = 0; i < MINI_ROOM_ROOTS.length && list.length < count; i++) {
      const r = MINI_ROOM_ROOTS[i];
      const tag = MINI_ROOM_TAGS[(i + cycle * 3) % MINI_ROOM_TAGS.length];
      const pref = MINI_ROOM_PREFIXES[(i + cycle * 5) % MINI_ROOM_PREFIXES.length];
      const em = MINI_ROOM_EMOJIS[(i + cycle * 7) % MINI_ROOM_EMOJIS.length];
      const num = MINI_ROOM_NUMS[(i + cycle * 11) % MINI_ROOM_NUMS.length];

      const pType = (i + cycle) % 16;
      let name = '';
      switch (pType) {
        case 0: name = `${cap(r)}_${tag}`; break;
        case 1: name = `${pref}.${r}${num}`; break;
        case 2: name = `${em}${cap(r)}~`; break;
        case 3: name = `${cap(r)}-${num}`; break;
        case 4: name = `${tag}${cap(r)}${num}`; break;
        case 5: name = `~${cap(r)}_${num}`; break;
        case 6: name = `${cap(r)}.100`; break;
        case 7: name = `${em}${r}.${tag}`; break;
        case 8: name = `${pref}_${cap(r)}`; break;
        case 9: name = `${cap(r)}!${num}`; break;
        case 10: name = `✦${cap(r)}✦`; break;
        case 11: name = `${r}+${tag}`; break;
        case 12: name = `${cap(r)}/${num}`; break;
        case 13: name = `${em} ${cap(r)} ${num}`; break;
        case 14: name = `${tag}_${r}_${num}`; break;
        case 15: name = `${cap(r)}•${tag}`; break;
      }
      add(name);
    }
    cycle++;
  }

  return list;
}

const MINI_ROOM_ID = 'a100b100-0100-4100-8100-000000000100';

// In-memory tracking of assigned target bot count per active game
const gameBotTargets = new Map<string, number>();

// In-memory throttle, observed DB cycle timing & completion snapshot so 500-bot waiting countdowns run with near-zero DB overhead
const gameLastBotJoinTime = new Map<string, number>();
const gameObservedCycleMs = new Map<string, number>();
const gameWaitingBotState = new Map<string, { targetReached: boolean; currentBots: number; targetBots: number; lastSyncAt: number; intervalMs: number }>();

// In-memory tracking of when a game finishes per room & stake to synchronize celebration window
const roomStakeLastFinishTime = new Map<string, number>();

export const SYSTEM_PLAYER_STARTING_TELEGRAM_ID = 10000000000n;

export class SystemPlayerService {
  private botTelegramIdCache = new Map<string, string>();
  private roomBotsCache = new Map<string, { time: number; bots: any[] }>();

  /**
   * Cached fetch of room system players pool (60s cache).
   * Drastically reduces repeated heavy 1000-row network roundtrips to Supabase.
   */
  async getRoomPoolBots(roomId: string): Promise<any[]> {
    const cached = this.roomBotsCache.get(roomId);
    if (cached && Date.now() - cached.time < 60000 && cached.bots.length > 0) {
      return cached.bots;
    }

    let poolBots: any[] | null = null;
    const { data: botsWithTid, error: poolErr } = await supabase
      .from('system_players')
      .select('id, first_name, telegram_id')
      .eq('room_id', roomId)
      .limit(1000);

    if (poolErr && poolErr.code === '42703') {
      const { data: fallbackBots } = await supabase
        .from('system_players')
        .select('id, first_name')
        .eq('room_id', roomId)
        .limit(1000);
      poolBots = fallbackBots;
    } else {
      poolBots = botsWithTid;
    }

    if (poolBots && poolBots.length > 0) {
      this.roomBotsCache.set(roomId, { time: Date.now(), bots: poolBots });
      this.registerRoomBots(roomId, poolBots);
      return poolBots;
    }
    return [];
  }

  invalidateRoomBotsCache(roomId?: string) {
    if (roomId) {
      this.roomBotsCache.delete(roomId);
    } else {
      this.roomBotsCache.clear();
    }
  }

  /**
   * Determine the next available global system player telegram_id
   */
  async getNextSystemTelegramId(): Promise<bigint> {
    try {
      const { data, error } = await supabase
        .from('system_players')
        .select('telegram_id')
        .not('telegram_id', 'is', null)
        .order('telegram_id', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!error && data && data.telegram_id) {
        try {
          const num = BigInt(data.telegram_id.replace(/\D/g, ''));
          if (num >= SYSTEM_PLAYER_STARTING_TELEGRAM_ID) {
            return num + 1n;
          }
        } catch {}
      }
    } catch {}

    // Check cached in-memory IDs
    let maxCached = SYSTEM_PLAYER_STARTING_TELEGRAM_ID - 1n;
    for (const tid of this.botTelegramIdCache.values()) {
      try {
        const num = BigInt(tid.replace(/\D/g, ''));
        if (num > maxCached) maxCached = num;
      } catch {}
    }

    return maxCached >= SYSTEM_PLAYER_STARTING_TELEGRAM_ID ? maxCached + 1n : SYSTEM_PLAYER_STARTING_TELEGRAM_ID;
  }

  /**
   * Get sequential telegram_id for a bot:
   * 1. Check in-memory cache
   * 2. If missing, compute sequential fallback
   */
  getBotTelegramId(botId: string, roomId?: string): string {
    if (this.botTelegramIdCache.has(botId)) {
      return this.botTelegramIdCache.get(botId)!;
    }
    const fallbackId = String(SYSTEM_PLAYER_STARTING_TELEGRAM_ID + BigInt(this.botTelegramIdCache.size));
    this.botTelegramIdCache.set(botId, fallbackId);
    return fallbackId;
  }

  setBotTelegramId(botId: string, tid: string) {
    this.botTelegramIdCache.set(botId, tid);
  }

  /**
   * Register bots with sequential telegram_ids starting from 10000000000
   */
  registerRoomBots(roomId: string, bots: { id: string; telegram_id?: string | null }[]) {
    let maxExisting = SYSTEM_PLAYER_STARTING_TELEGRAM_ID - 1n;
    for (const b of bots) {
      if (b.telegram_id) {
        this.botTelegramIdCache.set(b.id, b.telegram_id);
        try {
          const num = BigInt(b.telegram_id.replace(/\D/g, ''));
          if (num > maxExisting) maxExisting = num;
        } catch {}
      }
    }

    let nextSeq = maxExisting >= SYSTEM_PLAYER_STARTING_TELEGRAM_ID ? maxExisting + 1n : SYSTEM_PLAYER_STARTING_TELEGRAM_ID;
    for (const b of bots) {
      if (!this.botTelegramIdCache.has(b.id)) {
        const tid = String(nextSeq);
        this.botTelegramIdCache.set(b.id, tid);
        nextSeq += 1n;
      }
    }
  }

  /**
   * Automatically backfills telegram_id on system_players table in batches if column exists
   */
  async backfillSystemPlayersTelegramId(): Promise<void> {
    try {
      const { data: allBots, error } = await supabase
        .from('system_players')
        .select('id, room_id, created_at')
        .order('created_at', { ascending: true });

      if (error || !allBots || allBots.length === 0) return;

      const roomMap = new Map<string, typeof allBots>();
      for (const b of allBots) {
        const list = roomMap.get(b.room_id) || [];
        list.push(b);
        roomMap.set(b.room_id, list);
      }

      let currentSeq = SYSTEM_PLAYER_STARTING_TELEGRAM_ID;
      for (const [, bots] of roomMap.entries()) {
        for (const b of bots) {
          const tid = String(currentSeq);
          this.botTelegramIdCache.set(b.id, tid);
          currentSeq += 1n;
        }
      }

      console.log(`🤖 Cached sequential telegram_ids (10000000000..) for ${allBots.length} system players across ${roomMap.size} room(s)`);

      // Try updating database rows if telegram_id column exists
      for (const b of allBots.slice(0, 10)) {
        const tid = this.botTelegramIdCache.get(b.id);
        const { error: testErr } = await supabase.from('system_players').update({ telegram_id: tid }).eq('id', b.id);
        if (testErr) {
          if (testErr.code === '42703') {
            // Column does not exist yet on DB schema
            return;
          }
          break;
        }
      }

      // Update in chunks
      for (let i = 0; i < allBots.length; i += 50) {
        const chunk = allBots.slice(i, i + 50);
        await Promise.all(chunk.map(b => 
          supabase.from('system_players').update({ telegram_id: this.botTelegramIdCache.get(b.id) }).eq('id', b.id)
        ));
      }
      console.log(`✅ Backfilled sequential telegram_id on ${allBots.length} system_players in database!`);
    } catch (e) {
      console.warn('System player telegram_id backfill notice:', e);
    }
  }

  /**
   * Seed / Ensure 1,000 stylized system players exist for a given room
   */
  async seedSystemPlayersPool(roomId: string, targetCount = 1000): Promise<number> {
    try {
      const effectiveTarget = roomId === MINI_ROOM_ID ? Math.min(targetCount, 500) : targetCount;
      const { count, error } = await supabase
        .from('system_players')
        .select('*', { count: 'exact', head: true })
        .eq('room_id', roomId);

      if (error && error.code !== 'PGRST205') {
        console.error(`Error checking system players count for room ${roomId}:`, error);
        return 0;
      }

      const existingCount = count || 0;
      if (existingCount >= effectiveTarget) {
        // Check if existing pool contains old non-stylized names (e.g. "Haile L.")
        const { data: sample } = await supabase
          .from('system_players')
          .select('first_name')
          .eq('room_id', roomId)
          .limit(10);

        const hasOldStyle = sample?.some(b => /\b[A-Z]\.$/.test(b.first_name || ''));
        if (hasOldStyle) {
          console.log(`🤖 Detected old non-stylized names in room ${roomId}. Auto-refreshing to stylized handles...`);
          return await this.reseedSystemPlayersPool(roomId, effectiveTarget);
        }
        return existingCount;
      }

      const needed = effectiveTarget - existingCount;
      const allNames = roomId === MINI_ROOM_ID
        ? generateMiniRoomSystemNames(effectiveTarget)
        : generateStylizedSystemNames(effectiveTarget);
      const namesToInsert = allNames.slice(existingCount, existingCount + needed);

      const startTelegramId = await this.getNextSystemTelegramId();

      const batchSize = 100;
      let inserted = 0;
      for (let i = 0; i < namesToInsert.length; i += batchSize) {
        const batch = namesToInsert.slice(i, i + batchSize).map((name, idx) => ({
          room_id: roomId,
          first_name: name,
          telegram_id: String(startTelegramId + BigInt(existingCount + i + idx)),
          total_won: 0,
        }));

        let { error: insErr } = await supabase.from('system_players').insert(batch);
        if (insErr) {
          if (insErr.code === '42703') {
            // Column telegram_id does not exist yet: insert without it
            const fallback = batch.map(({ telegram_id, ...r }) => r);
            const { error: fbErr } = await supabase.from('system_players').insert(fallback);
            if (fbErr) {
              if (fbErr.code === 'PGRST205') break;
              console.error(`Batch insert error for system_players in room ${roomId}:`, fbErr);
              break;
            }
          } else if (insErr.code === 'PGRST205') {
            break; // Table not yet created
          } else {
            console.error(`Batch insert error for system_players in room ${roomId}:`, insErr);
            break;
          }
        }
        inserted += batch.length;
      }

      console.log(`🤖 Seeded ${inserted} stylized system players for room ${roomId} (total pool: ${existingCount + inserted})`);
      this.invalidateRoomBotsCache(roomId);
      return existingCount + inserted;
    } catch (e) {
      console.error(`Failed to seed system players for room ${roomId}:`, e);
      return 0;
    }
  }

  /**
   * Reseed 1,000 fresh stylized system players with creative symbols (@, $, %, emojis)
   * Guaranteed 100% unique names and sequential telegram_ids starting from 10000000000.
   */
  async reseedSystemPlayersPool(roomId: string, targetCount = 1000): Promise<number> {
    try {
      const effectiveTarget = roomId === MINI_ROOM_ID ? Math.min(targetCount, 500) : targetCount;
      // Clear old bot names for this room
      await supabase.from('system_players').delete().eq('room_id', roomId);

      const allNames = roomId === MINI_ROOM_ID
        ? generateMiniRoomSystemNames(effectiveTarget)
        : generateStylizedSystemNames(effectiveTarget);
      const startTelegramId = await this.getNextSystemTelegramId();

      const batchSize = 100;
      let inserted = 0;
      for (let i = 0; i < allNames.length; i += batchSize) {
        const batch = allNames.slice(i, i + batchSize).map((name, idx) => ({
          room_id: roomId,
          first_name: name,
          telegram_id: String(startTelegramId + BigInt(i + idx)),
          total_won: 0,
        }));

        let { error: insErr } = await supabase.from('system_players').insert(batch);
        if (insErr) {
          if (insErr.code === '42703') {
            const fallback = batch.map(({ telegram_id, ...r }) => r);
            const { error: fbErr } = await supabase.from('system_players').insert(fallback);
            if (fbErr) break;
          } else {
            console.error(`Batch insert error during reseed for room ${roomId}:`, insErr);
            break;
          }
        }
        inserted += batch.length;
      }

      console.log(`🤖 Reseeded ${inserted} fresh unique stylized system players for room ${roomId} (starting Telegram ID: ${startTelegramId})`);
      this.invalidateRoomBotsCache(roomId);
      return inserted;
    } catch (e) {
      console.error(`Failed to reseed system players for room ${roomId}:`, e);
      return 0;
    }
  }

  /**
   * Check if a room has Pro Level 1 active (not expired)
   */
  isRoomProActive(room: any): boolean {
    if (!room) return false;
    // HDASE BINGO official platform room (ID d7c9114a-e112-426f-8f9b-13c00050279c or agent 5b3ac1f4-6a29-4929-9fc4-5043c0118572)
    // is platform owned: always active, never needs pro upgrade or monthly renewal!
    if (
      room.id === 'd7c9114a-e112-426f-8f9b-13c00050279c' ||
      room.id === MINI_ROOM_ID ||
      room.room_name === 'HDASE BINGO' ||
      room.room_name === 'HDASE 100' ||
      room.agent_id === '5b3ac1f4-6a29-4929-9fc4-5043c0118572'
    ) {
      return true;
    }
    const proLevel = Number(room.system_players_pro_level || 0);
    if (proLevel < 1) return false;

    if (!room.system_players_pro_expires_at) return true;
    const expiresAt = new Date(room.system_players_pro_expires_at).getTime();
    return expiresAt > Date.now();
  }

  /**
   * Get schedule ramp info for smooth realistic transition:
   * - Ramp-up (first 30m of schedule): starts at min player amount and scales up
   * - Ramp-down (last 30m of schedule): tapers down gradually to 1 and becomes 0 at end time
   * (Uses UTC+3 East Africa Time / Ethiopia)
   */
  /**
   * Get schedule ramp info for smooth realistic transition:
   * - Standard Operating Schedule: 06:00 to 24:00 (East Africa Time / UTC+3).
   * - Platform Night Rest: 00:00 to 05:59 is strictly OFF for system players across all rooms unless admin-unlocked.
   * - Waiter bots operate 24 hours continuously without any schedule restriction.
   * - Ramp-up (first 30m of schedule): starts at 2 players and scales up to target
   * - Ramp-down (last 30m of schedule): tapers down gradually to 2 players, reaches 0 at end time
   */
  getScheduleRampInfo(scheduleStart?: string, scheduleEnd?: string, room?: any): {
    isActive: boolean;
    is24h: boolean;
    isRampingUp: boolean;
    isRampingDown: boolean;
    remainingMinutes: number;
    elapsedMinutes: number;
  } {
    const rawStart = (scheduleStart || '06:00').trim();
    let start = rawStart || '06:00';

    const isNightUnlocked = Boolean(room?.system_players_night_unlocked);

    // Unless unlocked by Admin, start time cannot be before 06:00
    if (!isNightUnlocked) {
      const [sH] = start.split(':').map(Number);
      if (sH === undefined || isNaN(sH) || sH < 6) {
        start = '06:00';
      }
    }

    const end = normalizeScheduleEnd(scheduleEnd);

    const [sH, sM] = start.split(':').map(Number);
    const startMinutes = (sH || 0) * 60 + (sM || 0);

    const [eH, eM] = end.split(':').map(Number);
    const endMinutes = (eH || 24) * 60 + (eM || 0);

    const now = new Date();
    // UTC+3 for Ethiopian local time
    const etHour = (now.getUTCHours() + 3) % 24;
    const etMinute = now.getUTCMinutes();
    const currentMinutes = etHour * 60 + etMinute;

    // Platform Night Rest: 00:00 - 05:59 (minutes 0 to 359).
    // Allowed during night hours if within a configured post-24:00 extension
    // (e.g. 25:00 = +1h until 01:00, 26:00 = +2h until 02:00) OR explicitly admin-unlocked.
    const isNightRestInterval = currentMinutes >= 0 && currentMinutes < 6 * 60;
    const extendedCurrentMinutes = 24 * 60 + currentMinutes;
    const isWithinExtendedEnd = endMinutes > 24 * 60 && extendedCurrentMinutes <= endMinutes;

    if (isNightRestInterval && !isNightUnlocked && !isWithinExtendedEnd) {
      return {
        isActive: false,
        is24h: false,
        isRampingUp: false,
        isRampingDown: false,
        remainingMinutes: 0,
        elapsedMinutes: 0,
      };
    }

    const effectiveMinutes =
      isNightRestInterval && isWithinExtendedEnd && startMinutes <= endMinutes
        ? extendedCurrentMinutes
        : currentMinutes;

    let isActive = false;
    let elapsedMinutes = 0;
    let remainingMinutes = 0;

    if (startMinutes <= endMinutes) {
      // Normal or extended-past-24:00 operating window (e.g. 06:00 to 24:00, or 06:00 to 26:00)
      isActive = effectiveMinutes >= startMinutes && effectiveMinutes <= endMinutes;
      if (isActive) {
        elapsedMinutes = effectiveMinutes - startMinutes;
        remainingMinutes = endMinutes - effectiveMinutes;
      }
    } else {
      // Overnight window (only active if night hours are admin-unlocked)
      if (isNightUnlocked) {
        isActive = currentMinutes >= startMinutes || currentMinutes <= endMinutes;
        if (isActive) {
          if (currentMinutes >= startMinutes) {
            elapsedMinutes = currentMinutes - startMinutes;
            remainingMinutes = (24 * 60 - currentMinutes) + endMinutes;
          } else {
            elapsedMinutes = (24 * 60 - startMinutes) + currentMinutes;
            remainingMinutes = endMinutes - currentMinutes;
          }
        }
      } else {
        isActive = false;
      }
    }

    return {
      isActive,
      is24h: false,
      isRampingUp: isActive && elapsedMinutes <= 30, // First 30 mins after start (e.g. 06:00 - 06:30)
      isRampingDown: isActive && remainingMinutes <= 30, // Last 30 mins before end (e.g. 23:30 - 24:00)
      remainingMinutes,
      elapsedMinutes,
    };
  }

  /**
   * Check if the current time falls within the room's configured 24h schedule
   */
  isScheduleActive(scheduleStart?: string, scheduleEnd?: string, room?: any): boolean {
    return this.getScheduleRampInfo(scheduleStart, scheduleEnd, room).isActive;
  }

  /**
   * Clear cached targets so updated min/max settings take effect immediately
   */
  invalidateRoomGameTargets(roomId?: string): void {
    gameBotTargets.clear();
  }

  /**
   * Get target number of bots for this game:
   * - In Normal Active Schedule AND Ramp-Up: strictly respects [min, max], NEVER falling below min!
   * - ONLY in Schedule Ramp-Down (end-time window, last 30m before end time): smoothly tapers below min, scaling down to 2 players.
   */
  getTargetBotsForGame(
    game: any,
    room: any,
    isWaiterMode = false,
    tierConfig?: { min: number; max: number; enabled?: boolean },
    rampInfo?: { is24h: boolean; isRampingUp: boolean; isRampingDown: boolean; remainingMinutes: number; elapsedMinutes: number }
  ): number {
    // Waiter Mode: waiter bots count configured in waiter configs
    if (isWaiterMode) {
      const minW = Math.max(1, Number(tierConfig?.min) || 1);
      const maxW = Math.max(minW, Number(tierConfig?.max) || 2);
      const cached = gameBotTargets.get(game.id);
      if (cached !== undefined && cached >= minW && cached <= maxW) {
        return cached;
      }
      const target = Math.floor(Math.random() * (maxW - minW + 1)) + minW;
      gameBotTargets.set(game.id, target);
      return target;
    }

    const parsedMin = Number(tierConfig?.min);
    const parsedMax = Number(tierConfig?.max);
    const min = Math.max(1, Number.isFinite(parsedMin) && parsedMin > 0 ? Math.floor(parsedMin) : 2);
    const max = Math.max(min, Number.isFinite(parsedMax) && parsedMax > 0 ? Math.floor(parsedMax) : Math.max(min, 5));

    // ONLY End-Time Ramp-Down (last 30m before configured schedule_end) may taper below min
    if (rampInfo && !rampInfo.is24h && rampInfo.isRampingDown) {
      const cached = gameBotTargets.get(game.id);
      if (cached !== undefined && cached >= 2 && cached <= max) {
        return cached;
      }
      let rampedTarget = 2;
      if (rampInfo.remainingMinutes <= 5) {
        // Final 5 minutes before close: 2 players
        rampedTarget = 2;
      } else if (rampInfo.remainingMinutes <= 15) {
        // 15 to 5 mins before close: between 2 and 3 players (below min if min > 2)
        rampedTarget = Math.min(min, Math.floor(Math.random() * 2) + 2);
      } else {
        // 30 to 15 mins before close: gradually scale down from min towards 2
        const factor = Math.max(0, (rampInfo.remainingMinutes - 15) / 15);
        rampedTarget = Math.round(2 + (min - 2) * factor * 0.7);
      }
      const target = Math.max(2, Math.min(max, rampedTarget));
      gameBotTargets.set(game.id, target);
      return target;
    }

    // All other active times (including Ramp-Up at start time and Normal Active hours):
    // Strictly respect configured [min, max], NEVER falling below min!
    const cached = gameBotTargets.get(game.id);
    if (cached !== undefined && cached >= min && cached <= max) {
      return cached;
    }

    let target: number;
    if (rampInfo && !rampInfo.is24h && rampInfo.isRampingUp) {
      // Ramp-Up at start time: starts at min (NEVER below min) and scales smoothly up within [min, max]
      const factor = Math.min(1, Math.max(0, rampInfo.elapsedMinutes / 30));
      const maxWindow = Math.max(min, Math.round(min + (max - min) * (0.25 + 0.75 * factor)));
      target = Math.floor(Math.random() * (maxWindow - min + 1)) + min;
    } else {
      // Pick a random target within [min, max]
      target = Math.floor(Math.random() * (max - min + 1)) + min;
    }

    // Strict clamp: NEVER fall below min and NEVER exceed max
    target = Math.max(min, Math.min(max, target));
    gameBotTargets.set(game.id, target);
    return target;
  }

  /**
   * Returns the minimum bot count that MUST be present before BingoEngine starts the game.
   * Outside the end-time ramp-down window, games can NEVER start below configured min!
   */
  getMinimumBotEnforcement(game: any, room: any): { active: boolean; minBots: number; targetBots: number } {
    if (!room || !this.isRoomProActive(room)) {
      return { active: false, minBots: 0, targetBots: 0 };
    }

    const ramp = this.getScheduleRampInfo(room.system_players_schedule_start, room.system_players_schedule_end, room);
    const roomStakes: number[] = Array.isArray(room.stakes) && room.stakes.length === 4
      ? room.stakes.map(Number)
      : [5, 10, 20, 35];

    const stakeIndex = roomStakes.indexOf(Number(game.stake));
    const tier = stakeIndex >= 0 ? `stake_${stakeIndex + 1}` : 'stake_1';
    const configs = normalizeStakeConfigs(room.system_players_stake_configs);
    const tierConfig = configs[tier] || DEFAULT_STAKE_CONFIGS[tier as keyof typeof DEFAULT_STAKE_CONFIGS];
    const isStakeEnabled = tierConfig.enabled !== false;

    const isAutoBustleActive = Boolean(room.system_players_enabled) && ramp.isActive && isStakeEnabled;
    if (!isAutoBustleActive) {
      return { active: false, minBots: 0, targetBots: 0 };
    }

    const targetBots = this.getTargetBotsForGame(game, room, false, tierConfig, ramp);
    const minBots = ramp.isRampingDown && !ramp.is24h ? Math.min(tierConfig.min, 2) : tierConfig.min;
    return { active: true, minBots, targetBots };
  }

  /**
   * Distribution of cartelas:
   * Normal bots: 90% -> 1 cartela, 8% -> 2 cartelas, 2% -> 3 cartelas
   * Waiter bots (Fixed platform standard): 95% -> 1 cartela, 4% -> 2 cartelas, 1% -> 3 cartelas
   */
  decideCartelaCount(isWaiterMode = false): number {
    const r = Math.random() * 100;
    if (isWaiterMode) {
      if (r < 95) return 1;
      if (r < 99) return 2; // 95% to 99% (4%)
      return 3;             // 99% to 100% (1%)
    }
    if (r < 90) return 1;
    if (r < 98) return 2;
    return 3;
  }

  /**
   * Gradual step-by-step bot joining during the 30-second waiting period.
   * Called on every tick of BingoEngine for waiting games.
   * When forceImmediate=true (or remainingSec <= 4.0s), immediately adds all missing bots up to targetBots!
   */
  async tickWaitingGame(game: any, room: any, cfg: any, forceImmediate = false): Promise<void> {
    if (!room) return;
    if (!this.isRoomProActive(room)) return;

    // Resolve schedule ramp & active window (UTC+3 East Africa Time)
    const ramp = this.getScheduleRampInfo(room.system_players_schedule_start, room.system_players_schedule_end, room);

    // Resolve stake tier and whether it is enabled (3rd & 4th stakes are default OFF)
    const roomStakes: number[] = Array.isArray(room.stakes) && room.stakes.length === 4
      ? room.stakes.map(Number)
      : [5, 10, 20, 35];

    const stakeIndex = roomStakes.indexOf(Number(game.stake));
    const tier = stakeIndex >= 0 ? `stake_${stakeIndex + 1}` : 'stake_1';

    const configs = normalizeStakeConfigs(room.system_players_stake_configs);
    const tierConfig = configs[tier] || DEFAULT_STAKE_CONFIGS[tier as keyof typeof DEFAULT_STAKE_CONFIGS];

    const isStakeEnabled = tierConfig.enabled !== false;

    // Check if normal Auto-Bustle is eligible:
    // Room owner must have system_players_enabled = true, schedule must be active, and this specific stake must be enabled.
    const isAutoBustleActive = Boolean(room.system_players_enabled) && ramp.isActive && isStakeEnabled;

    // Check Waiter Player configuration for this room:
    const waiterConfigs = room.waiter_players_stake_configs || DEFAULT_WAITER_STAKE_CONFIGS;
    const waiterTierConfig = waiterConfigs[tier] || DEFAULT_WAITER_STAKE_CONFIGS[tier as keyof typeof DEFAULT_WAITER_STAKE_CONFIGS] || {
      enabled: false,
      min: 1,
      max: 2,
    };
    const isWaiterActiveForStake = Boolean(waiterTierConfig.enabled) && (room.waiter_players_enabled !== false);

    // If neither Auto-Bustle nor Waiter Player is active for this stake:
    if (!isAutoBustleActive && !isWaiterActiveForStake) {
      // Check if there are orphaned bots with 0 real players that should be cleaned immediately
      const { data: currentPlayers } = await supabase
        .from('bingo_players')
        .select('id, is_system')
        .eq('game_id', game.id);

      const players = currentPlayers || [];
      const realPlayers = players.filter(p => !p.is_system);
      const botPlayers = players.filter(p => p.is_system);

      if (realPlayers.length === 0 && botPlayers.length > 0) {
        await supabase
          .from('bingo_players')
          .delete()
          .eq('game_id', game.id)
          .eq('is_system', true);

        await supabase
          .from('bingo_games')
          .update({
            total_players: 0,
            prize_pool: 0,
            start_at: new Date(Date.now() + 365 * 86400000).toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', game.id);

        gameWaitingBotState.delete(game.id);
        invalidatePoolsCache(game.id);
        syncGameSeatMemory(game.id, Number(game.stake || 5), [], 0, 0);
      }
      return;
    }

    const startTime = new Date(game.start_at).getTime();
    const now = Date.now();
    const remainingSec = (startTime - now) / 1000;

    // Fast-path before querying 500+ rows from Supabase on every 500ms tick:
    // 1) If target bot count is already reached and we synced within the last 4.5s, skip heavy 500-row poll completely.
    // 2) If a wave just finished and throttle interval hasn't elapsed (outside final 2s catchup), skip DB poll completely.
    if (!forceImmediate && startTime <= now + 86400000) {
      const wState = gameWaitingBotState.get(game.id);
      const lastJoinAt = gameLastBotJoinTime.get(game.id) || 0;
      if (wState) {
        if (wState.targetReached && now - wState.lastSyncAt < 4500 && remainingSec > 1.8) {
          return;
        }
        if (remainingSec > 2.2 && lastJoinAt > 0 && now - lastJoinAt < wState.intervalMs) {
          return;
        }
      }
    }

    // Fetch current players in this game (paginated so 500+ bots & 1,000+ rows never truncate)
    let players: any[] = [];
    try {
      players = await fetchAllPaginatedRows<any>((fromIdx, toIdx) =>
        supabase
          .from('bingo_players')
          .select('id, telegram_id, is_system, is_waiter, cartela_number, system_player_id')
          .eq('game_id', game.id)
          .order('created_at', { ascending: true })
          .range(fromIdx, toIdx)
      );
    } catch (pErr) {
      console.error('Failed loading players in tickWaitingGame:', pErr);
      return;
    }

    const initialRealPlayers = players.filter(p => !p.is_system);
    const initialRealUnique = new Set(initialRealPlayers.map(p => p.telegram_id)).size;

    // If game start_at is in the far future (no player had joined yet):
    if (startTime > now + 86400000) {
      // If Auto-Bustle is NOT active: DO NOT KICKSTART!
      // (Waiter bots only join after a real human buys a cartela, they never kickstart empty far-future tables)
      if (!isAutoBustleActive) return;

      // If a previous game in this room & stake just finished: hold kickstart for ~8.5 seconds
      // so players finish viewing the winning ball & celebration modal before the 30s countdown starts!
      const lastFinished = roomStakeLastFinishTime.get(`${room.id}:${game.stake}`) || 0;
      const msSinceFinish = now - lastFinished;
      if (lastFinished > 0 && msSinceFinish < 8500) {
        return;
      }

      // Auto-Bustle active: kickstart 30-second waiting countdown (strictly 30s)
      const waitingSec = Math.min(30, cfg.waiting_period_s || 30);
      const newStartAt = new Date(now + waitingSec * 1000).toISOString();
      await supabase.from('bingo_games').update({
        start_at: newStartAt,
        updated_at: new Date().toISOString(),
      }).eq('id', game.id);
      game.start_at = newStartAt;
      console.log(`🤖 Room ${room.room_name || room.id} (Stake: ${game.stake}): System Player kickstarted 30s waiting countdown`);
      return;
    }

    if (remainingSec > 65 && !forceImmediate) return;

    // Determine active mode for this tick:
    let isWaiterMode = false;
    if (isAutoBustleActive) {
      isWaiterMode = false;
    } else if (isWaiterActiveForStake) {
      // Waiter mode: only joins after at least 1 real player has bought a cartela!
      if (initialRealUnique === 0) return;
      // Waiter bots join promptly so table has 2+ players immediately!
      if (remainingSec > 60 && !forceImmediate) return;
      isWaiterMode = true;
    } else {
      return;
    }

    // Check how many bots should join this game
    let targetBots = 0;
    if (isWaiterMode) {
      const minW = Math.max(1, Number(waiterTierConfig.min) || 1);
      const maxW = Math.max(minW, Number(waiterTierConfig.max) || 2);
      const cached = gameBotTargets.get(game.id);
      if (cached !== undefined && cached >= minW && cached <= maxW) {
        targetBots = cached;
      } else {
        targetBots = Math.floor(Math.random() * (maxW - minW + 1)) + minW;
        gameBotTargets.set(game.id, targetBots);
      }
    } else {
      targetBots = this.getTargetBotsForGame(game, room, false, tierConfig, ramp);
    }

    const existingSystemPlayerIds = new Set<string>();
    const existingBotTelegramIds = new Set<string>();
    const takenSeats = new Set<number>();

    for (const p of players) {
      takenSeats.add(Number(p.cartela_number));
      if (p.is_system) {
        if (p.telegram_id) existingBotTelegramIds.add(String(p.telegram_id));
        if (p.system_player_id) existingSystemPlayerIds.add(p.system_player_id);
      }
    }

    const currentBotCount = existingBotTelegramIds.size;
    if (currentBotCount >= targetBots) {
      gameWaitingBotState.set(game.id, {
        targetReached: true,
        currentBots: currentBotCount,
        targetBots,
        lastSyncAt: now,
        intervalMs: 1000,
      });
      return;
    }

    const needed = targetBots - currentBotCount;
    const lastJoin = gameLastBotJoinTime.get(game.id) || 0;
    const timeSinceLastJoin = now - lastJoin;

    // Smooth self-adapting 30s progression supporting up to 500 bots per stake concurrently!
    // Uses larger wave chunks + shorter wave cadence for 150-500 bot pools so 100% finish before 0s with zero Ready... stall.
    const maxProgressiveBatch = Math.max(14, Math.min(80, Math.ceil(targetBots / 6)));
    let countToAdd = 1;

    if (isWaiterMode && currentBotCount === 0) {
      // Waiter bot mode: First opponent bot joins IMMEDIATELY with zero delay
      countToAdd = 1;
    } else if (forceImmediate || remainingSec <= 2.0) {
      const finalBatchCap = forceImmediate ? 160 : 120;
      if (needed > finalBatchCap && !isWaiterMode) {
        if (lastJoin > 0 && timeSinceLastJoin < 180) return;
        countToAdd = finalBatchCap;
      } else {
        countToAdd = needed;
      }
    } else {
      const baseIntervalMs =
        needed <= 15
          ? 1300
          : needed <= 50
            ? 800
            : 520;
      const targetIntervalMs = Math.max(480, Math.min(1800, baseIntervalMs));
      gameWaitingBotState.set(game.id, {
        targetReached: false,
        currentBots: currentBotCount,
        targetBots,
        lastSyncAt: now,
        intervalMs: targetIntervalMs,
      });
      if (lastJoin > 0 && timeSinceLastJoin < targetIntervalMs) return;

      const availableMs = Math.max(600, (remainingSec - 2.0) * 1000);
      const observedCycle = gameObservedCycleMs.get(game.id) || 1050;
      const effectiveCycleMs = Math.max(targetIntervalMs, observedCycle);
      const intervalsRemaining = Math.max(1, availableMs / effectiveCycleMs);
      const idealWave = needed / intervalsRemaining;
      const jitter = 0.9 + Math.random() * 0.2;
      const paced = Math.max(1, Math.round(idealWave * jitter));
      countToAdd = Math.min(needed, Math.max(1, Math.min(maxProgressiveBatch, paced)));
    }

    // Pick system players from the room pool who haven't joined this game yet (uses 60s in-memory cache)
    let poolBots = await this.getRoomPoolBots(room.id);

    if (!poolBots || poolBots.length === 0) {
      // Pool empty? If near start or forced, await seeding immediately so bots can join right now!
      if (forceImmediate || remainingSec <= 5.0) {
        await this.seedSystemPlayersPool(room.id, 1000);
        poolBots = await this.getRoomPoolBots(room.id);
      } else {
        this.seedSystemPlayersPool(room.id, 1000).catch(console.error);
        return;
      }
    }

    if (!poolBots || poolBots.length === 0) return;

    const availableBots = poolBots.filter((b) => {
      if (existingSystemPlayerIds.has(b.id)) return false;
      const tid = String((b as any).telegram_id || this.getBotTelegramId(b.id, room.id));
      return !existingBotTelegramIds.has(tid);
    });
    if (availableBots.length === 0) return;

    // Shuffle and pick up to countToAdd distinct bots
    const chosenBots: any[] = [];
    const poolCopy = [...availableBots];
    const actualToAdd = Math.min(countToAdd, poolCopy.length);

    for (let i = 0; i < actualToAdd; i++) {
      const idx = Math.floor(Math.random() * poolCopy.length);
      chosenBots.push(poolCopy[idx]);
      poolCopy.splice(idx, 1);
    }

    if (chosenBots.length === 0) return;

    // Find available seats across the room's configured cartela range (strictly 1..100 for HDASE 100 Mini Room)
    const maxSeat = room.id === MINI_ROOM_ID
      ? 100
      : Math.max(10, Number(cfg.max_players || 300), isWaiterMode ? 10 : Math.min(2000, targetBots + 5));
    const availableSeats: number[] = [];
    for (let s = 1; s <= maxSeat; s++) {
      if (!takenSeats.has(s)) {
        availableSeats.push(s);
      }
    }

    if (availableSeats.length === 0) return;

    const stakeAmt = Number(game.stake || 5);
    const isOfficialHdaseRoom =
      room.id === 'd7c9114a-e112-426f-8f9b-13c00050279c' ||
      room.id === MINI_ROOM_ID ||
      room.room_name === 'HDASE BINGO' ||
      room.room_name === 'HDASE 100' ||
      room.agent_id === '5b3ac1f4-6a29-4929-9fc4-5043c0118572';

    // If Waiter Mode & not platform room: check agent balance
    let agentUserId: string | null = null;
    let agentCurrentBalance = 0;
    if (isWaiterMode && !isOfficialHdaseRoom) {
      if (!room.agent_id) return;
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(room.agent_id);
      const agentQuery = isUuid
        ? supabase.from('users').select('id, main_balance').eq('id', room.agent_id)
        : supabase.from('users').select('id, main_balance').eq('telegram_id', room.agent_id);

      const { data: agentUser } = await agentQuery.maybeSingle();
      if (!agentUser) return;
      agentUserId = agentUser.id;
      agentCurrentBalance = Number(agentUser.main_balance || 0);
    }

    const allBotRows: any[] = [];
    let totalDeductedForBatch = 0;

    for (let bIdx = 0; bIdx < chosenBots.length; bIdx++) {
      const bot = chosenBots[bIdx];
      if (availableSeats.length === 0) break;

      // Protect unique-bot & real-player seat capacity: for large pools (>=150) or tight capacity use 1 cartela per bot cleanly
      const botsRemainingOverall = Math.max(0, targetBots - currentBotCount - bIdx - 1);
      const rawCartelaCount = (isWaiterMode || targetBots >= 150) ? 1 : this.decideCartelaCount(false);
      const allowMultiCartela = rawCartelaCount > 1 && availableSeats.length - 1 >= botsRemainingOverall + 25;
      const cartelaCount = allowMultiCartela ? rawCartelaCount : 1;
      const maxAllowedNow = Math.max(1, availableSeats.length - botsRemainingOverall);
      const neededSeats = Math.min(cartelaCount, allowMultiCartela ? maxAllowedNow : 1, availableSeats.length);
      if (neededSeats <= 0) break;

      const totalCost = stakeAmt * neededSeats;

      if (isWaiterMode && !isOfficialHdaseRoom) {
        if (agentCurrentBalance < totalCost) {
          // Agent ran out of balance
          break;
        }
        agentCurrentBalance -= totalCost;
        totalDeductedForBatch += totalCost;
      }

      const botSeats: number[] = [];
      for (let c = 0; c < neededSeats; c++) {
        const sIdx = Math.floor(Math.random() * availableSeats.length);
        const seat = availableSeats[sIdx];
        botSeats.push(seat);
        takenSeats.add(seat);
        availableSeats.splice(sIdx, 1);
      }

      const botTelegramId = String((bot as any).telegram_id || this.getBotTelegramId(bot.id, room.id));

      for (const seat of botSeats) {
        allBotRows.push({
          game_id: game.id,
          telegram_id: botTelegramId,
          first_name: bot.first_name,
          cartela_number: seat,
          card_matrix: getFixedCartelaMatrix(seat),
          is_system: true,
          is_waiter: isWaiterMode,
          waiter_agent_id: isOfficialHdaseRoom ? null : agentUserId,
          waiter_stake_deducted: isOfficialHdaseRoom ? 0 : (isWaiterMode ? stakeAmt : 0),
          system_player_id: bot.id,
          bonus_used: 0,
          main_used: isOfficialHdaseRoom ? 0 : (isWaiterMode ? stakeAmt : 0),
        });
      }
    }

    if (allBotRows.length === 0) return;

    // Insert chunks in parallel so larger final top-ups finish in 1 roundtrip (~200ms),
    // with row-by-row seat collision retry on any failed chunk.
    const insertedRows: any[] = [];
    const failedWaiterCost = { count: 0 };
    const chunkSize = 80;
    const chunks: any[][] = [];
    for (let i = 0; i < allBotRows.length; i += chunkSize) {
      chunks.push(allBotRows.slice(i, i + chunkSize));
    }
    const chunkResults = await Promise.all(
      chunks.map(async (chunk) => {
        const { error: chunkErr } = await supabase.from('bingo_players').insert(chunk);
        return { chunk, error: chunkErr };
      })
    );

    for (const { chunk, error: chunkErr } of chunkResults) {
      if (!chunkErr) {
        insertedRows.push(...chunk);
        continue;
      }
      // Fallback row-by-row for failed chunk, re-picking an unused seat once if 23505 collision occurred
      for (const row of chunk) {
        const { error: singleErr } = await supabase.from('bingo_players').insert(row);
        if (!singleErr) {
          insertedRows.push(row);
          continue;
        }
        if (singleErr.code === '23505' && availableSeats.length > 0) {
          const retryIdx = Math.floor(Math.random() * availableSeats.length);
          const fallbackSeat = availableSeats.splice(retryIdx, 1)[0];
          const retryRow = {
            ...row,
            cartela_number: fallbackSeat,
            card_matrix: getFixedCartelaMatrix(fallbackSeat),
          };
          const { error: retryErr } = await supabase.from('bingo_players').insert(retryRow);
          if (!retryErr) {
            insertedRows.push(retryRow);
            continue;
          }
        }
        if (isWaiterMode && !isOfficialHdaseRoom) {
          failedWaiterCost.count += stakeAmt;
        }
      }
    }

    if (insertedRows.length === 0) {
      console.error('Failed to insert any bot cartelas for game', game.id);
      return;
    }

    // Deduct agent balance ONLY for rows that actually inserted
    const netWaiterDeduction = Math.max(0, totalDeductedForBatch - failedWaiterCost.count);
    if (isWaiterMode && !isOfficialHdaseRoom && agentUserId && netWaiterDeduction > 0) {
      const finalBalance = Math.max(0, agentCurrentBalance + failedWaiterCost.count);
      await supabase.from('users').update({ main_balance: finalBalance }).eq('id', agentUserId);
    }

    const prevJoinAt = gameLastBotJoinTime.get(game.id);
    if (prevJoinAt && !forceImmediate) {
      const sample = Math.max(600, Math.min(2400, now - prevJoinAt));
      const prevEma = gameObservedCycleMs.get(game.id) || sample;
      gameObservedCycleMs.set(game.id, Math.round(prevEma * 0.65 + sample * 0.35));
    }
    gameLastBotJoinTime.set(game.id, now);

    // Compute updated game pot and player counts directly from existing + inserted rows (saves 1 DB roundtrip)
    const allP = [...players, ...insertedRows];
    const totalCartelas = allP.length;

    const realPlayers = allP.filter(p => !p.is_system);
    const realUnique = new Set(realPlayers.map(p => p.telegram_id)).size;

    const systemPlayers = allP.filter(p => p.is_system);
    const systemUnique = new Set(systemPlayers.map(p => p.telegram_id)).size;

    const waiterPlayers = allP.filter((p: any) => p.is_waiter);
    const waiterUnique = new Set(waiterPlayers.map((p: any) => p.telegram_id)).size;

    const totalUnique = realUnique + systemUnique;

    // Derash (Prize Pool): If 2 players, 100% (0% commission). If 3+ players, prize_percent (default 80%)
    const rawPot = totalCartelas * stakeAmt;
    const prizePercent = totalUnique >= 3 ? Number(cfg.prize_percent || 80) : 100;
    const prizePool = Math.floor((rawPot * prizePercent) / 100);

    await supabase.from('bingo_games').update({
      prize_pool: prizePool,
      total_players: totalUnique,
      real_players_count: realUnique,
      system_players_count: systemUnique,
      waiter_players_count: waiterUnique,
      updated_at: new Date().toISOString(),
    }).eq('id', game.id);

    gameWaitingBotState.set(game.id, {
      targetReached: systemUnique >= targetBots,
      currentBots: systemUnique,
      targetBots,
      lastSyncAt: now,
      intervalMs: needed <= 15 ? 1300 : needed <= 50 ? 800 : 520,
    });
    invalidatePoolsCache(game.id);
    syncGameSeatMemory(
      game.id,
      stakeAmt,
      allP.map((p: any) => Number(p.cartela_number)).filter(Boolean),
      totalUnique,
      prizePool
    );
    emitSeatDelta({
      g: game.id,
      s: stakeAmt,
      roomId: room.id,
      a: insertedRows.map((r: any) => Number(r.cartela_number)).filter(Boolean),
      u: totalUnique,
      p: prizePool,
    });

    console.log(`🤖 [Bots Joined] +${chosenBots.length} bot(s) on Game #${game.id.slice(0, 8)} | Stake: ${stakeAmt} | Derash: ${prizePool} ETB | Players: ${realUnique} Real + ${systemUnique} Bots (${targetBots} target)`);
  }

  /**
   * Clean up any orphaned system players in waiting games when bots are disabled
   * either globally for the room or for specific stakes.
   */
  async cleanDisabledWaitingGames(roomId: string): Promise<void> {
    try {
      const { data: room, error: rErr } = await supabase
        .from('rooms')
        .select('*')
        .eq('id', roomId)
        .maybeSingle();

      if (rErr || !room) return;

      const scheduleStart = room.system_players_schedule_start || '06:00';
      const scheduleEnd = room.system_players_schedule_end || '24:00';
      const ramp = this.getScheduleRampInfo(scheduleStart, scheduleEnd, room);

      const roomStakes: number[] = Array.isArray(room.stakes) && room.stakes.length === 4
        ? room.stakes.map(Number)
        : [5, 10, 20, 35];

      const configs = normalizeStakeConfigs(room.system_players_stake_configs);
      const waiterConfigs = room.waiter_players_stake_configs || DEFAULT_WAITER_STAKE_CONFIGS;

      // Fetch all waiting games for this room
      const { data: waitingGames, error: gErr } = await supabase
        .from('bingo_games')
        .select('id, stake, total_players, prize_pool')
        .eq('room_id', roomId)
        .eq('status', 'waiting');

      if (gErr || !waitingGames || waitingGames.length === 0) return;

      for (const game of waitingGames) {
        const stakeIndex = roomStakes.indexOf(Number(game.stake));
        const tier = stakeIndex >= 0 ? `stake_${stakeIndex + 1}` : 'stake_1';

        const tierConfig = configs[tier] || DEFAULT_STAKE_CONFIGS[tier as keyof typeof DEFAULT_STAKE_CONFIGS];
        const isStakeEnabled = tierConfig.enabled !== false;
        const isAutoBustleActive = Boolean(room.system_players_enabled) && ramp.isActive && isStakeEnabled;

        const waiterTierConfig = waiterConfigs[tier] || DEFAULT_WAITER_STAKE_CONFIGS[tier as keyof typeof DEFAULT_WAITER_STAKE_CONFIGS] || { enabled: false };
        const isWaiterActiveForStake = Boolean(waiterTierConfig.enabled) && (room.waiter_players_enabled !== false);

        // If neither Auto-Bustle nor Waiter is active for this stake:
        if (!isAutoBustleActive && !isWaiterActiveForStake) {
          const { data: players } = await supabase
            .from('bingo_players')
            .select('id, is_system')
            .eq('game_id', game.id);

          const realCount = (players || []).filter(p => !p.is_system).length;
          const botCount = (players || []).filter(p => p.is_system).length;

          // If there are bots and 0 real players, purge bots and reset game immediately
          if (realCount === 0 && botCount > 0) {
            await supabase
              .from('bingo_players')
              .delete()
              .eq('game_id', game.id)
              .eq('is_system', true);

            await supabase
              .from('bingo_games')
              .update({
                total_players: 0,
                prize_pool: 0,
                start_at: new Date(Date.now() + 365 * 86400000).toISOString(),
                updated_at: new Date().toISOString(),
              })
              .eq('id', game.id);
          }
        } else {
          // If stake IS active, check if current bot count exceeds newly updated max
          const maxBots = isAutoBustleActive
            ? Math.max(1, Number(tierConfig.max || 5))
            : Math.max(1, Number(waiterTierConfig.max || 2));
          const { data: players } = await supabase
            .from('bingo_players')
            .select('id, telegram_id, is_system, cartela_number')
            .eq('game_id', game.id);

          const realPlayers = (players || []).filter(p => !p.is_system);
          const botPlayers = (players || []).filter(p => p.is_system);
          const botUnique = new Set(botPlayers.map(p => p.telegram_id));

          if (realPlayers.length === 0 && botUnique.size > maxBots) {
            // Trim excess bots down to maxBots so settings apply immediately
            const excessBots = Array.from(botUnique).slice(maxBots);
            await supabase
              .from('bingo_players')
              .delete()
              .eq('game_id', game.id)
              .in('telegram_id', excessBots);

            const remainingBots = botPlayers.filter(p => !excessBots.includes(p.telegram_id));
            const stakeAmt = Number(game.stake || 5);
            const prizePool = Math.floor((remainingBots.length * stakeAmt * 80) / 100);

            await supabase
              .from('bingo_games')
              .update({
                total_players: maxBots,
                system_players_count: maxBots,
                prize_pool: prizePool,
                updated_at: new Date().toISOString(),
              })
              .eq('id', game.id);
          }
        }
      }

      gameWaitingBotState.clear();
      invalidatePoolsCache();
    } catch (e) {
      console.error('Error in cleanDisabledWaitingGames:', e);
    }
  }

  /**
   * Cleanup targets when game finishes
   */
  cleanupGame(gameId: string) {
    gameBotTargets.delete(gameId);
    gameLastBotJoinTime.delete(gameId);
    gameObservedCycleMs.delete(gameId);
    gameWaitingBotState.delete(gameId);
  }

  clearWaitingBotCache(gameId: string) {
    gameWaitingBotState.delete(gameId);
  }

  /**
   * Record when a game finished in a room & stake so Auto-Bustle waits for players
   * to view the winning celebration before kickstarting the next 30s countdown.
   */
  recordGameFinished(roomId?: string, stake?: number) {
    if (!roomId || !stake) return;
    roomStakeLastFinishTime.set(`${roomId}:${stake}`, Date.now());
  }

  /**
   * If a real player joins early (e.g. skips celebration), clear the grace hold
   * so system players/waiter bots can join promptly.
   */
  clearFinishGrace(roomId?: string, stake?: number) {
    if (!roomId || !stake) return;
    roomStakeLastFinishTime.delete(`${roomId}:${stake}`);
  }
}

export const systemPlayerService = new SystemPlayerService();
