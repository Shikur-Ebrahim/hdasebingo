import crypto from 'crypto';
import { supabase } from './supabase';
import { generateStylizedSystemNames } from './systemPlayerService';

export type BonusDropStatus = 'scheduled' | 'active' | 'completed' | 'cancelled';

export interface BonusDrop {
  id: string;
  title: string;
  subtitle: string;
  title_am: string;
  subtitle_am: string;
  reward_amount: number;
  max_claims: number;
  real_max_claims: number;
  system_max_claims: number;
  claimed_count: number;
  real_claimed_count: number;
  system_claimed_count: number;
  mode: 'now' | 'scheduled';
  starts_at: string;
  ends_at?: string | null;
  status: BonusDropStatus;
  created_by?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface BonusDropClaim {
  id: string;
  drop_id: string;
  telegram_id: string;
  amount: number;
  first_name?: string | null;
  username?: string | null;
  is_system?: boolean;
  system_player_id?: string | null;
  claimed_at: string;
}

const DROPS_FALLBACK_KEY = 'bonus_drops_store';
const CLAIMS_FALLBACK_KEY = 'bonus_drop_claims_store';
const SPLIT_META_KEY = 'bonus_drop_splits_meta';
const HDASE_OFFICIAL_ROOM_ID = 'd7c9114a-e112-426f-8f9b-13c00050279c';

let botTickRunning = false;
let systemPlayerPoolCache: {
  loadedAt: number;
  players: Array<{ id: string | null; telegram_id: string; first_name: string }>;
} | null = null;

// Separate per-drop lock ONLY for fallback (non-RPC) local persistence; never blocks RPC claims
const dropFallbackLocks = new Map<string, Promise<void>>();
async function withDropFallbackLock<T>(dropKey: string, fn: () => Promise<T>): Promise<T> {
  const prev = dropFallbackLocks.get(dropKey) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  dropFallbackLocks.set(dropKey, current);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (dropFallbackLocks.get(dropKey) === current) {
      dropFallbackLocks.delete(dropKey);
    }
    void chained;
  }
}

function isClaimRpcMissing(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42883' ||
    code === 'PGRST202' ||
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('claim_bonus_drop_fast')
  );
}

function isMissingTableError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    ((msg.includes('bonus_drops') || msg.includes('bonus_drop_claims')) &&
      (msg.includes('does not exist') || msg.includes('not found') || msg.includes('schema cache')))
  );
}

function isMissingColumnError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('real_max_claims') ||
    msg.includes('system_max_claims') ||
    msg.includes('real_claimed_count') ||
    msg.includes('system_claimed_count') ||
    msg.includes('is_system') ||
    msg.includes('system_player_id')
  );
}

async function readFallback<T>(key: string): Promise<T[]> {
  try {
    const { data } = await supabase.from('settings').select('value').eq('key', key).maybeSingle();
    if (!data?.value) return [];
    const parsed = JSON.parse(data.value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeFallback<T>(key: string, items: T[]): Promise<void> {
  await supabase.from('settings').upsert({
    key,
    value: JSON.stringify(items),
    updated_at: new Date().toISOString(),
  });
}

async function readSplitMeta(): Promise<Record<string, { real_max_claims: number; system_max_claims: number }>> {
  try {
    const { data } = await supabase.from('settings').select('value').eq('key', SPLIT_META_KEY).maybeSingle();
    if (!data?.value) return {};
    const parsed = JSON.parse(data.value);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function saveSplitMeta(dropId: string, realMax: number, sysMax: number): Promise<void> {
  try {
    const meta = await readSplitMeta();
    meta[dropId] = { real_max_claims: realMax, system_max_claims: sysMax };
    await supabase.from('settings').upsert({
      key: SPLIT_META_KEY,
      value: JSON.stringify(meta),
      updated_at: new Date().toISOString(),
    });
  } catch {}
}

function isBotClaimRow(c: Partial<BonusDropClaim>): boolean {
  if (typeof c.is_system === 'boolean') return c.is_system;
  if (c.system_player_id) return true;
  const tid = String(c.telegram_id || '');
  return tid.startsWith('sys_') || tid.startsWith('10000000');
}

function computeEffectiveStatus(drop: BonusDrop, nowMs: number = Date.now()): BonusDropStatus {
  if (drop.status === 'cancelled') return 'cancelled';
  const startMs = new Date(drop.starts_at).getTime();
  if (drop.ends_at) {
    const endMs = new Date(drop.ends_at).getTime();
    if (!isNaN(endMs)) {
      if (nowMs >= endMs) return 'completed';
      // Stay visible & active until ends_at even after all slots are claimed
      return nowMs < startMs ? 'scheduled' : 'active';
    }
  }
  if (Number(drop.claimed_count || 0) >= Number(drop.max_claims || 1)) return 'completed';
  if (drop.status === 'scheduled') {
    return nowMs >= startMs ? 'active' : 'scheduled';
  }
  if (drop.status === 'active' && nowMs < startMs) return 'scheduled';
  return drop.status;
}

function normalizeDrop(
  row: any,
  metaMap?: Record<string, { real_max_claims: number; system_max_claims: number }>
): BonusDrop {
  const rewardAmount = Number(row.reward_amount ?? 30);
  const meta = metaMap?.[row.id];
  const rawMax = Math.max(1, Number(row.max_claims ?? 20));
  const realMax = Math.max(
    1,
    Number(row.real_max_claims ?? meta?.real_max_claims ?? rawMax)
  );
  const systemMax = Math.max(
    0,
    Number(row.system_max_claims ?? meta?.system_max_claims ?? Math.max(0, rawMax - realMax))
  );
  const totalMax = Math.max(1, realMax + systemMax);
  const claimedCount = Number(row.claimed_count ?? 0);
  const realClaimedCount = Number(row.real_claimed_count ?? 0);
  const systemClaimedCount = Number(row.system_claimed_count ?? 0);

  const base: BonusDrop = {
    id: row.id,
    title: row.title || `🎁 Special ${rewardAmount} ETB Gift! First ${totalMax} Players Only`,
    subtitle: row.subtitle || 'Tap now to claim your reward before spots fill up!',
    title_am: row.title_am || `🎁 ለመጀመሪያ ${totalMax} ተጫዋቾች ${rewardAmount} ብር ስጦታ!`,
    subtitle_am: row.subtitle_am || 'ሳያመልጥዎ አሁኑኑ ይጫኑ እና ስጦታዎን ይውሰዱ!',
    reward_amount: rewardAmount,
    max_claims: totalMax,
    real_max_claims: realMax,
    system_max_claims: systemMax,
    claimed_count: claimedCount,
    real_claimed_count: realClaimedCount,
    system_claimed_count: systemClaimedCount,
    mode: row.mode === 'scheduled' ? 'scheduled' : 'now',
    starts_at: row.starts_at || row.created_at || new Date().toISOString(),
    ends_at: row.ends_at || null,
    status: row.status || 'active',
    created_by: row.created_by || null,
    created_at: row.created_at || new Date().toISOString(),
    updated_at: row.updated_at,
  };
  base.status = computeEffectiveStatus(base);
  return base;
}

async function loadAllDropsAndClaims(options?: { activeOrScheduledOnly?: boolean }): Promise<{
  drops: BonusDrop[];
  claims: BonusDropClaim[];
  useFallback: boolean;
}> {
  let dropsQuery = supabase
    .from('bonus_drops')
    .select('*')
    .order('created_at', { ascending: false });

  if (options?.activeOrScheduledOnly) {
    // Include 'completed' rows whose ends_at is still in the future (e.g., if legacy RPC wrote completed early)
    dropsQuery = dropsQuery.in('status', ['active', 'scheduled', 'completed']);
  }

  const { data: dropRows, error: dropErr } = await dropsQuery;

  if (dropErr) {
    if (isMissingTableError(dropErr)) {
      const [drops, claims] = await Promise.all([
        readFallback<any>(DROPS_FALLBACK_KEY),
        readFallback<BonusDropClaim>(CLAIMS_FALLBACK_KEY),
      ]);
      return {
        drops: drops
          .map((d) => normalizeDrop(d))
          .filter((d) => !options?.activeOrScheduledOnly || d.status === 'active' || d.status === 'scheduled')
          .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
        claims,
        useFallback: true,
      };
    }
    throw dropErr;
  }

  const nowMs = Date.now();
  const filteredDropRows = options?.activeOrScheduledOnly
    ? (dropRows || []).filter((r: any) => {
        if (r.status === 'cancelled') return false;
        if (r.ends_at) {
          const endMs = new Date(r.ends_at).getTime();
          if (!isNaN(endMs) && nowMs >= endMs) return false;
          return true;
        }
        return r.status === 'active' || r.status === 'scheduled';
      })
    : (dropRows || []);

  const dropIds = filteredDropRows.map((r: any) => r.id).filter(Boolean);
  const [claimRows, metaMap] = await Promise.all([
    (async () => {
      if (dropIds.length === 0) return [];
      const PAGE_SIZE = 1000;
      const allClaims: any[] = [];
      let offset = 0;
      while (true) {
        let q = supabase
          .from('bonus_drop_claims')
          .select('*')
          .order('claimed_at', { ascending: false })
          .order('id', { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1);
        if (options?.activeOrScheduledOnly) {
          q = q.in('drop_id', dropIds);
        }
        const { data, error } = await q;
        if (error) break;
        const batch = data || [];
        allClaims.push(...batch);
        if (batch.length < PAGE_SIZE) break;
        offset += PAGE_SIZE;
      }
      return allClaims;
    })(),
    readSplitMeta(),
  ]);

  const claims: BonusDropClaim[] = (claimRows || []).map((c: any) => ({
    id: c.id,
    drop_id: c.drop_id,
    telegram_id: String(c.telegram_id),
    amount: Number(c.amount || 0),
    first_name: c.first_name || null,
    username: c.username || null,
    is_system: isBotClaimRow(c),
    system_player_id: c.system_player_id || null,
    claimed_at: c.claimed_at,
  }));

  const drops = filteredDropRows.map((row: any) => {
    const d = normalizeDrop(row, metaMap);
    const dropClaims = claims.filter((c) => c.drop_id === d.id);
    const realCount = dropClaims.filter((c) => !c.is_system).length;
    const sysCount = dropClaims.filter((c) => Boolean(c.is_system)).length;
    const totalCount = Math.max(d.claimed_count, dropClaims.length);
    const updated: BonusDrop = {
      ...d,
      real_claimed_count: Math.max(d.real_claimed_count, realCount),
      system_claimed_count: Math.max(d.system_claimed_count, sysCount),
      claimed_count: totalCount,
    };
    updated.status = computeEffectiveStatus(updated);
    return updated;
  });

  return {
    drops,
    claims,
    useFallback: false,
  };
}

// Track next scheduled bot-claim timestamp per drop so bots join organically over time
const nextBotClaimAtMap = new Map<string, number>();

export interface PublicBonusClaimItem {
  id: string;
  first_name: string;
  username: string | null;
  amount: number;
  claimed_at: string;
}

export async function getActiveBonusDropForUser(telegramId?: string | null): Promise<{
  activeDrop: (BonusDrop & {
    remaining_claims: number;
    real_remaining_claims: number;
    all_claimed: boolean;
    already_claimed: boolean;
    claimed_at: string | null;
    server_now: string;
    recent_claims: PublicBonusClaimItem[];
  }) | null;
}> {
  const { drops, claims } = await loadAllDropsAndClaims({ activeOrScheduledOnly: true });
  const nowIso = new Date().toISOString();

  const buildResponseDrop = (chosen: BonusDrop) => {
    const dropClaims = claims.filter((c) => c.drop_id === chosen.id);
    const realCount = Math.max(chosen.real_claimed_count, dropClaims.filter((c) => !c.is_system).length);
    const sysCount = Math.max(chosen.system_claimed_count, dropClaims.filter((c) => Boolean(c.is_system)).length);
    const totalCount = Math.max(chosen.claimed_count, realCount + sysCount);
    const realRemaining = Math.max(0, chosen.real_max_claims - realCount);
    const totalRemaining = Math.max(0, chosen.max_claims - totalCount);
    const myClaim = telegramId
      ? dropClaims.find((c) => !c.is_system && String(c.telegram_id) === String(telegramId)) || null
      : null;

    // Show all claimed players (real + system seamlessly as normal players) until ends_at
    const recentClaims: PublicBonusClaimItem[] = dropClaims.slice(0, 200).map((c) => ({
      id: c.id,
      first_name: (c.first_name || 'Player').trim(),
      username: c.is_system ? null : (c.username || null),
      amount: Number(c.amount || chosen.reward_amount || 0),
      claimed_at: c.claimed_at,
    }));

    return {
      ...chosen,
      real_claimed_count: realCount,
      system_claimed_count: sysCount,
      claimed_count: totalCount,
      remaining_claims: totalRemaining,
      real_remaining_claims: realRemaining,
      all_claimed: realRemaining <= 0 || totalRemaining <= 0,
      already_claimed: Boolean(myClaim),
      claimed_at: myClaim?.claimed_at || null,
      server_now: nowIso,
      recent_claims: recentClaims,
    };
  };

  // 1. Prefer any live ACTIVE drop (keep visible even when all spots are filled until ends_at!)
  const activeDrops = drops.filter((d) => d.status === 'active');
  if (activeDrops.length > 0) {
    const builtList = activeDrops.map(buildResponseDrop);
    const openOrMine = builtList.find((b) => !b.all_claimed || b.already_claimed);
    return { activeDrop: openOrMine || builtList[0] };
  }

  // 2. Otherwise surface the nearest upcoming SCHEDULED drop so users see the countdown notification
  const scheduledDrops = drops
    .filter((d) => d.status === 'scheduled')
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());

  if (scheduledDrops.length > 0) {
    return { activeDrop: buildResponseDrop(scheduledDrops[0]) };
  }

  return { activeDrop: null };
}

async function loadSingleDropSnapshot(
  dropId: string | undefined,
  telegramId: string
): Promise<{
  target: BonusDrop | null;
  existingClaim: BonusDropClaim | null;
  realClaimsCount: number;
  sysClaimsCount: number;
  useFallback: boolean;
  allDrops?: BonusDrop[];
  allClaims?: BonusDropClaim[];
}> {
  let dropQuery = supabase.from('bonus_drops').select('*');
  if (dropId) {
    dropQuery = dropQuery.eq('id', dropId).limit(1);
  } else {
    dropQuery = dropQuery.in('status', ['active', 'scheduled']).order('created_at', { ascending: false }).limit(10);
  }

  const { data: dropRows, error: dropErr } = await dropQuery;
  if (dropErr) {
    if (isMissingTableError(dropErr)) {
      const [drops, claims] = await Promise.all([
        readFallback<any>(DROPS_FALLBACK_KEY),
        readFallback<BonusDropClaim>(CLAIMS_FALLBACK_KEY),
      ]);
      const normalized = drops
        .map((d) => normalizeDrop(d))
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      const found = dropId
        ? normalized.find((d) => d.id === dropId) || null
        : normalized.find((d) => d.status === 'active' && d.real_claimed_count < d.real_max_claims) || null;
      if (!found) {
        return { target: null, existingClaim: null, realClaimsCount: 0, sysClaimsCount: 0, useFallback: true, allDrops: normalized, allClaims: claims };
      }
      const dropClaims = claims.filter((c) => c.drop_id === found.id);
      const existing = dropClaims.find((c) => String(c.telegram_id) === String(telegramId)) || null;
      const realCnt = Math.max(found.real_claimed_count, dropClaims.filter((c) => !c.is_system).length);
      const sysCnt = Math.max(found.system_claimed_count, dropClaims.filter((c) => Boolean(c.is_system)).length);
      return {
        target: found,
        existingClaim: existing,
        realClaimsCount: realCnt,
        sysClaimsCount: sysCnt,
        useFallback: true,
        allDrops: normalized,
        allClaims: claims,
      };
    }
    throw dropErr;
  }

  const metaMap = await readSplitMeta();
  const normalizedList = (dropRows || []).map((r: any) => normalizeDrop(r, metaMap));
  const target = dropId
    ? normalizedList[0] || null
    : normalizedList.find((d) => d.status === 'active') || null;

  if (!target) {
    return { target: null, existingClaim: null, realClaimsCount: 0, sysClaimsCount: 0, useFallback: false };
  }

  // Fetch user's own claim + lightweight counts scoped strictly to this drop_id
  const [myClaimRes, realCountRes, sysCountRes] = await Promise.all([
    supabase
      .from('bonus_drop_claims')
      .select('*')
      .eq('drop_id', target.id)
      .eq('telegram_id', telegramId)
      .limit(1)
      .maybeSingle(),
    supabase
      .from('bonus_drop_claims')
      .select('*', { count: 'exact', head: true })
      .eq('drop_id', target.id)
      .eq('is_system', false),
    supabase
      .from('bonus_drop_claims')
      .select('*', { count: 'exact', head: true })
      .eq('drop_id', target.id)
      .eq('is_system', true),
  ]);

  let realClaimsCount = Math.max(target.real_claimed_count, Number(realCountRes.count ?? 0));
  let sysClaimsCount = Math.max(target.system_claimed_count, Number(sysCountRes.count ?? 0));
  if (realCountRes.error && isMissingColumnError(realCountRes.error)) {
    const totalRes = await supabase
      .from('bonus_drop_claims')
      .select('*', { count: 'exact', head: true })
      .eq('drop_id', target.id);
    realClaimsCount = Math.max(target.real_claimed_count, Number(totalRes.count ?? 0));
    sysClaimsCount = target.system_claimed_count;
  }

  const existingRow = myClaimRes.data
    ? {
        id: myClaimRes.data.id,
        drop_id: myClaimRes.data.drop_id,
        telegram_id: String(myClaimRes.data.telegram_id),
        amount: Number(myClaimRes.data.amount || 0),
        first_name: myClaimRes.data.first_name || null,
        username: myClaimRes.data.username || null,
        is_system: isBotClaimRow(myClaimRes.data),
        system_player_id: myClaimRes.data.system_player_id || null,
        claimed_at: myClaimRes.data.claimed_at,
      }
    : null;

  return {
    target,
    existingClaim: existingRow,
    realClaimsCount,
    sysClaimsCount,
    useFallback: false,
  };
}

export async function claimActiveBonusDrop(
  dropId: string | undefined,
  telegramId: string
): Promise<{
  success: boolean;
  amount: number;
  new_bonus_balance: number;
  already_claimed?: boolean;
  drop: BonusDrop & { remaining_claims: number; real_remaining_claims: number };
}> {
  // 1. Primary fast atomic Postgres RPC path (~10ms, never blocked by background scheduler)
  try {
    if (typeof (supabase as any).rpc === 'function') {
      const { data: rpcData, error: rpcErr } = await supabase.rpc('claim_bonus_drop_fast', {
        p_drop_id: dropId || null,
        p_telegram_id: telegramId,
      });

      if (!rpcErr && rpcData && rpcData.success && rpcData.drop) {
        const d = rpcData.drop;
        const realCount = Number(d.real_claimed_count || 0);
        const realMax = Number(d.real_max_claims || d.max_claims || 10);
        const sysCount = Number(d.system_claimed_count || 0);
        const sysMax = Number(d.system_max_claims || 0);

        if (!rpcData.already_claimed && sysCount < sysMax && realCount >= Math.max(1, realMax - 1)) {
          nextBotClaimAtMap.set(d.id, Date.now());
          setTimeout(() => {
            tickSystemPlayerBonusClaims().catch(() => {});
          }, 50);
        }

        return {
          success: true,
          already_claimed: Boolean(rpcData.already_claimed),
          amount: Number(rpcData.amount || d.reward_amount || 0),
          new_bonus_balance: Number(rpcData.new_bonus_balance || 0),
          drop: d,
        };
      }

      if (rpcErr && !isClaimRpcMissing(rpcErr)) {
        throw new Error(rpcErr.message || 'Could not claim bonus');
      }
    }
  } catch (err: any) {
    if (!isClaimRpcMissing(err)) {
      throw err;
    }
  }

  // 2. Fast single-drop JS fallback (pre-migration / test mocks)
  return withDropFallbackLock(dropId || 'default-active', async () => {
    const snap = await loadSingleDropSnapshot(dropId, telegramId);
    const target = snap.target;

    if (!target) {
      throw new Error('No active bonus drop available right now.');
    }

    const effectiveStatus = computeEffectiveStatus(target);
    if (effectiveStatus === 'scheduled') {
      throw new Error('This bonus drop has not started yet.');
    }
    if (effectiveStatus === 'cancelled') {
      throw new Error('This bonus drop has been cancelled.');
    }

    const existingClaim = snap.existingClaim;
    const realClaimsCount = snap.realClaimsCount;
    const sysClaimsCount = snap.sysClaimsCount;
    const totalCount = Math.max(target.claimed_count, realClaimsCount + sysClaimsCount);

    if (existingClaim) {
      const { data: curU } = await supabase
        .from('users')
        .select('bonus_balance')
        .eq('telegram_id', telegramId)
        .maybeSingle();

      return {
        success: true,
        already_claimed: true,
        amount: Number(existingClaim.amount),
        new_bonus_balance: Number(curU?.bonus_balance || 0),
        drop: {
          ...target,
          real_claimed_count: realClaimsCount,
          system_claimed_count: sysClaimsCount,
          claimed_count: totalCount,
          remaining_claims: Math.max(0, target.max_claims - totalCount),
          real_remaining_claims: Math.max(0, target.real_max_claims - realClaimsCount),
        },
      };
    }

    // Real users only compete for the real_max_claims quota (protected from bots stealing real user spots!)
    if (effectiveStatus === 'completed' || realClaimsCount >= target.real_max_claims) {
      throw new Error(`Sorry! All ${target.max_claims} bonus spots have already been claimed.`);
    }

    const { data: userRow, error: uErr } = await supabase
      .from('users')
      .select('id, telegram_id, first_name, username, bonus_balance')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (uErr || !userRow) {
      throw new Error('Player account not found.');
    }

    const rewardAmt = Number(target.reward_amount || 30);
    const newRealCount = realClaimsCount + 1;
    const newTotalCount = newRealCount + sysClaimsCount;
    const hasFutureEnd = Boolean(target.ends_at && Date.now() < new Date(target.ends_at).getTime());
    const nextStatus: BonusDropStatus = hasFutureEnd
      ? 'active'
      : newRealCount >= target.real_max_claims && sysClaimsCount >= target.system_max_claims
      ? 'completed'
      : 'active';
    const nowIso = new Date().toISOString();

    const newClaim: BonusDropClaim = {
      id: crypto.randomUUID(),
      drop_id: target.id,
      telegram_id: telegramId,
      amount: rewardAmt,
      first_name: userRow.first_name || null,
      username: userRow.username || null,
      is_system: false,
      system_player_id: null,
      claimed_at: nowIso,
    };

    await persistNewClaimAndUpdateDrop(
      newClaim,
      target.id,
      newTotalCount,
      newRealCount,
      sysClaimsCount,
      nextStatus,
      nowIso,
      snap.allDrops || [],
      snap.allClaims || [],
      snap.useFallback
    );

    // Credit STRICTLY to users.bonus_balance (NOT main_balance)
    const newBonusBalance = Number((Number(userRow.bonus_balance || 0) + rewardAmt).toFixed(2));
    const { error: balErr } = await supabase
      .from('users')
      .update({ bonus_balance: newBonusBalance })
      .eq('telegram_id', telegramId);

    if (balErr) {
      throw balErr;
    }

    // Wake bot scheduler ONLY when real players reach near the end so bots keep steady progress cleanly
    if (sysClaimsCount < target.system_max_claims && newRealCount >= Math.max(1, target.real_max_claims - 1)) {
      nextBotClaimAtMap.set(target.id, Date.now());
      setTimeout(() => {
        tickSystemPlayerBonusClaims().catch(() => {});
      }, 50);
    }

    return {
      success: true,
      already_claimed: false,
      amount: rewardAmt,
      new_bonus_balance: newBonusBalance,
      drop: {
        ...target,
        real_claimed_count: newRealCount,
        system_claimed_count: sysClaimsCount,
        claimed_count: newTotalCount,
        status: nextStatus,
        remaining_claims: Math.max(0, target.max_claims - newTotalCount),
        real_remaining_claims: Math.max(0, target.real_max_claims - newRealCount),
      },
    };
  });
}

async function persistNewClaimAndUpdateDrop(
  newClaim: BonusDropClaim,
  dropId: string,
  newTotalCount: number,
  newRealCount: number,
  newSysCount: number,
  nextStatus: BonusDropStatus,
  nowIso: string,
  drops: BonusDrop[],
  claims: BonusDropClaim[],
  useFallback: boolean
) {
  if (useFallback) {
    const updatedClaims = [newClaim, ...claims];
    const updatedDrops = drops.map((d) =>
      d.id === dropId
        ? {
            ...d,
            claimed_count: newTotalCount,
            real_claimed_count: newRealCount,
            system_claimed_count: newSysCount,
            status: nextStatus,
            updated_at: nowIso,
          }
        : d
    );
    await writeFallback(CLAIMS_FALLBACK_KEY, updatedClaims);
    await writeFallback(DROPS_FALLBACK_KEY, updatedDrops);
    return;
  }

  // Insert claim (retry without is_system/system_player_id if migration 053 hasn't run yet)
  const { error: insErr } = await supabase.from('bonus_drop_claims').insert(newClaim);
  if (insErr) {
    if (insErr.code === '23505') {
      throw new Error('You have already claimed this bonus.');
    }
    if (isMissingColumnError(insErr)) {
      const legacyClaim = {
        id: newClaim.id,
        drop_id: newClaim.drop_id,
        telegram_id: newClaim.telegram_id,
        amount: newClaim.amount,
        first_name: newClaim.first_name,
        username: newClaim.username,
        claimed_at: newClaim.claimed_at,
      };
      const { error: legacyErr } = await supabase.from('bonus_drop_claims').insert(legacyClaim);
      if (legacyErr) throw legacyErr;
    } else {
      throw insErr;
    }
  }

  // Update drop totals (retry without new split counters if migration 053 hasn't run yet)
  const { error: updErr } = await supabase
    .from('bonus_drops')
    .update({
      claimed_count: newTotalCount,
      real_claimed_count: newRealCount,
      system_claimed_count: newSysCount,
      status: nextStatus,
      updated_at: nowIso,
    })
    .eq('id', dropId);

  if (updErr && isMissingColumnError(updErr)) {
    await supabase
      .from('bonus_drops')
      .update({
        claimed_count: newTotalCount,
        status: nextStatus,
        updated_at: nowIso,
      })
      .eq('id', dropId);
  }
}

/**
 * Pick a parallel batch of unique Official Room system players (falling back to any system_players
 * or stylized Ethiopian names if the drop quota exceeds existing bot rows).
 */
async function pickBatchOfficialSystemPlayers(
  count: number,
  usedTelegramIds: Set<string>
): Promise<Array<{ id: string | null; telegram_id: string; first_name: string }>> {
  const picked: Array<{ id: string | null; telegram_id: string; first_name: string }> = [];
  const localUsed = new Set(usedTelegramIds);

  try {
    const nowMs = Date.now();
    if (!systemPlayerPoolCache || nowMs - systemPlayerPoolCache.loadedAt > 60_000) {
      const [officialRes, otherRes] = await Promise.all([
        supabase
          .from('system_players')
          .select('id, first_name, telegram_id, room_id')
          .eq('room_id', HDASE_OFFICIAL_ROOM_ID)
          .limit(400),
        supabase
          .from('system_players')
          .select('id, first_name, telegram_id, room_id')
          .neq('room_id', HDASE_OFFICIAL_ROOM_ID)
          .limit(400),
      ]);

      const merged = [...(officialRes.data || []), ...(otherRes.data || [])].map((b: any) => ({
        id: b.id || null,
        telegram_id: String(b.telegram_id || `1000000${String(b.id).slice(0, 5)}`),
        first_name: (b.first_name || 'Player').trim(),
      }));
      systemPlayerPoolCache = { loadedAt: nowMs, players: merged };
    }

    const pool = [...systemPlayerPoolCache.players].sort(() => Math.random() - 0.5);
    for (const b of pool) {
      if (picked.length >= count) break;
      if (localUsed.has(b.telegram_id)) continue;
      localUsed.add(b.telegram_id);
      picked.push(b);
    }
  } catch (err) {
    console.warn('[BonusDropBots] Error fetching system_players batch:', err);
  }

  if (picked.length < count) {
    const needed = count - picked.length;
    const synthNames = generateStylizedSystemNames(needed + 10);
    for (let i = 0; i < needed; i++) {
      let tid = '';
      do {
        tid = `10000${Math.floor(100000 + Math.random() * 899999)}`;
      } while (localUsed.has(tid));
      localUsed.add(tid);
      picked.push({
        id: null,
        telegram_id: tid,
        first_name: synthNames[i % synthNames.length] || 'Player',
      });
    }
  }

  return picked;
}

async function persistBatchBotClaimsAndUpdateDrop(
  botClaims: BonusDropClaim[],
  dropId: string,
  newTotalCount: number,
  realCount: number,
  newSysCount: number,
  nextStatus: BonusDropStatus,
  nowIso: string,
  drops: BonusDrop[],
  claims: BonusDropClaim[],
  useFallback: boolean
) {
  if (botClaims.length === 0) return;

  if (useFallback) {
    const updatedClaims = [...botClaims, ...claims];
    const updatedDrops = drops.map((d) =>
      d.id === dropId
        ? {
            ...d,
            claimed_count: newTotalCount,
            real_claimed_count: realCount,
            system_claimed_count: newSysCount,
            status: nextStatus,
            updated_at: nowIso,
          }
        : d
    );
    await writeFallback(CLAIMS_FALLBACK_KEY, updatedClaims);
    await writeFallback(DROPS_FALLBACK_KEY, updatedDrops);
    return;
  }

  const { error: insErr } = await supabase.from('bonus_drop_claims').insert(botClaims);
  if (insErr) {
    if (isMissingColumnError(insErr)) {
      const legacyBatch = botClaims.map((c) => ({
        id: c.id,
        drop_id: c.drop_id,
        telegram_id: c.telegram_id,
        amount: c.amount,
        first_name: c.first_name,
        username: c.username,
        claimed_at: c.claimed_at,
      }));
      const { error: legacyErr } = await supabase.from('bonus_drop_claims').insert(legacyBatch);
      if (legacyErr && legacyErr.code !== '23505') throw legacyErr;
    } else if (insErr.code !== '23505') {
      throw insErr;
    }
  }

  const { error: updErr } = await supabase
    .from('bonus_drops')
    .update({
      claimed_count: newTotalCount,
      real_claimed_count: realCount,
      system_claimed_count: newSysCount,
      status: nextStatus,
      updated_at: nowIso,
    })
    .eq('id', dropId);

  if (updErr && isMissingColumnError(updErr)) {
    await supabase
      .from('bonus_drops')
      .update({
        claimed_count: newTotalCount,
        status: nextStatus,
        updated_at: nowIso,
      })
      .eq('id', dropId);
  }
}

/**
 * Progressive System-Player Bonus Drop Claimer:
 * - Persists scheduled drops to 'active' right when starts_at arrives (triggering live UI updates).
 * - Spreads Official HDASE system-player claims steadily "in progress" (1-3 bots per 2.6-3.8s wave)
 *   so system spots don't fill instantaneously, staying smoothly slightly ahead of real players and
 *   wrapping up before the final real user spot closes.
 */
export async function tickSystemPlayerBonusClaims(): Promise<void> {
  if (botTickRunning) return;
  botTickRunning = true;
  try {
    // Auto-complete any active/scheduled DB rows whose ends_at has now elapsed
    try {
      await supabase
        .from('bonus_drops')
        .update({ status: 'completed', updated_at: new Date().toISOString() })
        .in('status', ['active', 'scheduled'])
        .not('ends_at', 'is', null)
        .lte('ends_at', new Date().toISOString());
    } catch {}

    const { drops, claims, useFallback } = await loadAllDropsAndClaims({ activeOrScheduledOnly: true });
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    for (const drop of drops) {
      // Persist scheduled -> active (or restore active if ends_at is still in future)
      if (!useFallback && drop.status === 'active') {
        await supabase
          .from('bonus_drops')
          .update({ status: 'active', updated_at: nowIso })
          .eq('id', drop.id)
          .in('status', ['scheduled', 'completed']);
      }

      if (drop.status !== 'active') {
        nextBotClaimAtMap.delete(drop.id);
        continue;
      }
      if (drop.system_max_claims <= 0) continue;

      const dropClaims = claims.filter((c) => c.drop_id === drop.id);
      const realCount = Math.max(drop.real_claimed_count, dropClaims.filter((c) => !c.is_system).length);
      const sysCount = Math.max(drop.system_claimed_count, dropClaims.filter((c) => Boolean(c.is_system)).length);
      const sysRemaining = Math.max(0, drop.system_max_claims - sysCount);

      if (sysRemaining <= 0) {
        const hasFutureEnd = Boolean(drop.ends_at && nowMs < new Date(drop.ends_at).getTime());
        if (!hasFutureEnd && realCount >= drop.real_max_claims && drop.status === 'active') {
          if (useFallback) {
            await writeFallback(
              DROPS_FALLBACK_KEY,
              drops.map((d) => (d.id === drop.id ? { ...d, status: 'completed', updated_at: nowIso } : d))
            );
          } else {
            await supabase
              .from('bonus_drops')
              .update({ status: 'completed', updated_at: nowIso })
              .eq('id', drop.id);
          }
        }
        nextBotClaimAtMap.delete(drop.id);
        continue;
      }

      const realMax = Math.max(1, drop.real_max_claims);
      const realNearlyDone = realCount >= Math.max(1, realMax - 1);

      // First wave starts smoothly 2s after activation (not instant flood)
      if (!nextBotClaimAtMap.has(drop.id)) {
        nextBotClaimAtMap.set(drop.id, nowMs + 2000);
        continue;
      }

      const scheduledAt = nextBotClaimAtMap.get(drop.id)!;
      if (!realNearlyDone && nowMs < scheduledAt) continue;

      let batchSize = 0;
      if (realNearlyDone) {
        // Real players reached the last spot(s): finish remaining system players so bots never lag behind
        batchSize = sysRemaining;
      } else {
        // Gentle steady in-progress waves: 1 to 3 bots per ~3s tick, staying ~15% ahead of real ratio
        const organicWave = Math.max(1, Math.min(3, Math.ceil(drop.system_max_claims / 25)));
        const realRatio = realCount / realMax;
        const targetSysAhead = Math.min(
          drop.system_max_claims,
          Math.ceil((realRatio + 0.15) * drop.system_max_claims)
        );
        const aheadGap = Math.max(0, targetSysAhead - sysCount);
        batchSize = Math.min(sysRemaining, Math.max(organicWave, Math.min(4, aheadGap)));
      }

      if (batchSize <= 0) continue;

      const usedTids = new Set(dropClaims.map((c) => String(c.telegram_id)));
      const botBatch = await pickBatchOfficialSystemPlayers(batchSize, usedTids);

      const botClaims: BonusDropClaim[] = botBatch.map((bot, idx) => ({
        id: crypto.randomUUID(),
        drop_id: drop.id,
        telegram_id: bot.telegram_id,
        amount: Number(drop.reward_amount || 30),
        first_name: bot.first_name,
        username: null,
        is_system: true,
        system_player_id: bot.id,
        claimed_at: new Date(nowMs - (botBatch.length - 1 - idx) * 250).toISOString(),
      }));

      await withDropFallbackLock(drop.id, async () => {
        // Re-read authoritative real_claimed_count inside drop lock so bot wave never overwrites concurrent real claim!
        let latestRealCount = realCount;
        let latestSysCount = sysCount;
        if (!useFallback) {
          const { data: freshDrop } = await supabase
            .from('bonus_drops')
            .select('real_claimed_count, system_claimed_count')
            .eq('id', drop.id)
            .maybeSingle();
          if (freshDrop) {
            latestRealCount = Math.max(realCount, Number(freshDrop.real_claimed_count || 0));
            latestSysCount = Math.max(sysCount, Number(freshDrop.system_claimed_count || 0));
          }
        }
        const safeSysCount = Math.min(drop.system_max_claims, latestSysCount + botClaims.length);
        const newTotalCount = latestRealCount + safeSysCount;
        const hasFutureEnd = Boolean(drop.ends_at && nowMs < new Date(drop.ends_at).getTime());
        const nextStatus: BonusDropStatus = hasFutureEnd
          ? 'active'
          : latestRealCount >= drop.real_max_claims && safeSysCount >= drop.system_max_claims
          ? 'completed'
          : 'active';

        await persistBatchBotClaimsAndUpdateDrop(
          botClaims,
          drop.id,
          newTotalCount,
          latestRealCount,
          safeSysCount,
          nextStatus,
          nowIso,
          drops,
          claims,
          useFallback
        );
      });

      claims.unshift(...botClaims);
      const updatedSysCount = Math.min(drop.system_max_claims, sysCount + botClaims.length);

      console.log(
        `🎁🤖 [BonusDrop] +${botClaims.length} system players claimed drop #${drop.id.slice(0, 8)} | Sys ${updatedSysCount}/${drop.system_max_claims} | Real ${realCount}/${drop.real_max_claims}`
      );

      if (updatedSysCount < drop.system_max_claims) {
        nextBotClaimAtMap.set(drop.id, nowMs + 2600 + Math.floor(Math.random() * 1200));
      } else {
        nextBotClaimAtMap.delete(drop.id);
      }
    }
  } catch (err) {
    console.error('[BonusDropBots] Tick error:', err);
  } finally {
    botTickRunning = false;
  }
}

let bonusBotSchedulerHandle: ReturnType<typeof setInterval> | null = null;
export function startBonusDropBotScheduler() {
  if (bonusBotSchedulerHandle) return;
  bonusBotSchedulerHandle = setInterval(() => {
    tickSystemPlayerBonusClaims();
  }, 2000);
  console.log('🎁 Bonus Drop Progressive System Player scheduler running (2.0s waves)');
}

export async function listAllBonusDropsAdmin() {
  const { drops, claims } = await loadAllDropsAndClaims();
  const enriched = drops.map((d) => {
    const dropClaims = claims.filter((c) => c.drop_id === d.id);
    const realClaims = dropClaims.filter((c) => !c.is_system).length;
    const sysClaims = dropClaims.filter((c) => Boolean(c.is_system)).length;
    const actualCount = Math.max(d.claimed_count, realClaims + sysClaims);
    return {
      ...d,
      real_claimed_count: Math.max(d.real_claimed_count, realClaims),
      system_claimed_count: Math.max(d.system_claimed_count, sysClaims),
      claimed_count: actualCount,
      remaining_claims: Math.max(0, d.max_claims - actualCount),
      real_remaining_claims: Math.max(0, d.real_max_claims - Math.max(d.real_claimed_count, realClaims)),
      claims: dropClaims,
    };
  });

  const realClaimRows = claims.filter((c) => !c.is_system);
  const stats = {
    activeDrops: enriched.filter((d) => d.status === 'active').length,
    scheduledDrops: enriched.filter((d) => d.status === 'scheduled').length,
    totalDrops: enriched.length,
    totalClaims: claims.length,
    realClaims: realClaimRows.length,
    systemClaims: claims.length - realClaimRows.length,
    totalEtbDistributed: Number(
      realClaimRows.reduce((sum, c) => sum + Number(c.amount || 0), 0).toFixed(2)
    ),
  };

  return { drops: enriched, stats };
}

export async function createBonusDropAdmin(input: {
  title?: string;
  subtitle?: string;
  title_am?: string;
  subtitle_am?: string;
  reward_amount?: number;
  max_claims?: number;
  real_max_claims?: number;
  system_max_claims?: number;
  mode?: 'now' | 'scheduled';
  starts_at?: string;
  ends_at?: string | null;
  created_by?: string;
}) {
  const rewardAmount = Math.max(1, Number(input.reward_amount ?? 30) || 30);
  const realMaxClaims = Math.max(
    1,
    Math.floor(Number(input.real_max_claims ?? input.max_claims ?? 10) || 10)
  );
  const systemMaxClaims = Math.max(
    0,
    Math.floor(
      input.system_max_claims !== undefined && input.system_max_claims !== null
        ? Number(input.system_max_claims)
        : 10
    )
  );
  const totalMaxClaims = Math.max(1, realMaxClaims + systemMaxClaims);
  const mode: 'now' | 'scheduled' = input.mode === 'scheduled' ? 'scheduled' : 'now';
  const nowIso = new Date().toISOString();

  let startsAtIso = nowIso;
  let initialStatus: BonusDropStatus = 'active';
  if (mode === 'scheduled' && input.starts_at) {
    const parsed = new Date(input.starts_at);
    if (!isNaN(parsed.getTime())) {
      startsAtIso = parsed.toISOString();
      initialStatus = parsed.getTime() > Date.now() ? 'scheduled' : 'active';
    }
  }

  let endsAtIso: string | null = null;
  if (input.ends_at) {
    const parsedEnd = new Date(input.ends_at);
    if (!isNaN(parsedEnd.getTime())) {
      endsAtIso = parsedEnd.toISOString();
    }
  }
  if (!endsAtIso) {
    throw new Error('End time is required. Please set when this bonus drop should end.');
  }
  if (new Date(endsAtIso).getTime() <= new Date(startsAtIso).getTime()) {
    throw new Error('End time must be after start time.');
  }
  if (new Date(endsAtIso).getTime() <= Date.now()) {
    throw new Error('End time must be in the future.');
  }

  const dropId = crypto.randomUUID();
  const newDrop: BonusDrop = {
    id: dropId,
    title:
      (input.title || '').trim() ||
      `🎁 Special ${rewardAmount} ETB Gift! First ${totalMaxClaims} Players Only`,
    subtitle: (input.subtitle || '').trim() || 'Tap now to claim your reward before spots fill up!',
    title_am:
      (input.title_am || '').trim() ||
      `🎁 ለመጀመሪያ ${totalMaxClaims} ተጫዋቾች ${rewardAmount} ብር ስጦታ!`,
    subtitle_am:
      (input.subtitle_am || '').trim() || 'ሳያመልጥዎ አሁኑኑ ይጫኑ እና ስጦታዎን ይውሰዱ!',
    reward_amount: rewardAmount,
    max_claims: totalMaxClaims,
    real_max_claims: realMaxClaims,
    system_max_claims: systemMaxClaims,
    claimed_count: 0,
    real_claimed_count: 0,
    system_claimed_count: 0,
    mode,
    starts_at: startsAtIso,
    ends_at: endsAtIso,
    status: initialStatus,
    created_by: input.created_by || null,
    created_at: nowIso,
    updated_at: nowIso,
  };

  await saveSplitMeta(dropId, realMaxClaims, systemMaxClaims);

  const { drops, useFallback } = await loadAllDropsAndClaims();
  if (useFallback) {
    await writeFallback(DROPS_FALLBACK_KEY, [newDrop, ...drops]);
    return newDrop;
  }

  const { data, error } = await supabase.from('bonus_drops').insert(newDrop).select().single();
  if (error) {
    if (isMissingColumnError(error)) {
      const legacyRow = {
        id: newDrop.id,
        title: newDrop.title,
        subtitle: newDrop.subtitle,
        title_am: newDrop.title_am,
        subtitle_am: newDrop.subtitle_am,
        reward_amount: newDrop.reward_amount,
        max_claims: totalMaxClaims,
        claimed_count: 0,
        mode: newDrop.mode,
        starts_at: newDrop.starts_at,
        ends_at: newDrop.ends_at,
        status: newDrop.status,
        created_by: newDrop.created_by,
        created_at: newDrop.created_at,
        updated_at: newDrop.updated_at,
      };
      const { data: legacyData, error: legacyErr } = await supabase
        .from('bonus_drops')
        .insert(legacyRow)
        .select()
        .single();
      if (legacyErr) throw legacyErr;
      return normalizeDrop(legacyData, { [dropId]: { real_max_claims: realMaxClaims, system_max_claims: systemMaxClaims } });
    }
    throw error;
  }
  if (initialStatus === 'active' && systemMaxClaims > 0) {
    nextBotClaimAtMap.set(dropId, Date.now());
    setTimeout(() => {
      tickSystemPlayerBonusClaims().catch(() => {});
    }, 300);
  }

  return normalizeDrop(data);
}

export async function editBonusDropAdmin(
  id: string,
  input: {
    title?: string;
    subtitle?: string;
    title_am?: string;
    subtitle_am?: string;
    reward_amount?: number;
    max_claims?: number;
    real_max_claims?: number;
    system_max_claims?: number;
    mode?: 'now' | 'scheduled';
    starts_at?: string;
    ends_at?: string | null;
  }
) {
  const { drops, claims, useFallback } = await loadAllDropsAndClaims();
  const target = drops.find((d) => d.id === id);
  if (!target) throw new Error('Bonus drop not found');

  const dropClaims = claims.filter((c) => c.drop_id === id);
  const existingReal = Math.max(target.real_claimed_count, dropClaims.filter((c) => !c.is_system).length);
  const existingSys = Math.max(target.system_claimed_count, dropClaims.filter((c) => Boolean(c.is_system)).length);

  const rewardAmount = Math.max(1, Number(input.reward_amount ?? target.reward_amount) || target.reward_amount);
  const realMaxClaims = Math.max(
    Math.max(1, existingReal),
    Math.floor(Number(input.real_max_claims ?? target.real_max_claims) || target.real_max_claims)
  );
  const systemMaxClaims = Math.max(
    existingSys,
    Math.floor(
      input.system_max_claims !== undefined && input.system_max_claims !== null
        ? Number(input.system_max_claims)
        : target.system_max_claims
    )
  );
  const totalMaxClaims = Math.max(1, realMaxClaims + systemMaxClaims);
  const mode: 'now' | 'scheduled' = input.mode === 'scheduled' ? 'scheduled' : 'now';
  const nowIso = new Date().toISOString();

  let startsAtIso = mode === 'now' ? nowIso : target.starts_at;
  if (mode === 'scheduled' && input.starts_at) {
    const parsed = new Date(input.starts_at);
    if (!isNaN(parsed.getTime())) {
      startsAtIso = parsed.toISOString();
    }
  }

  let endsAtIso: string | null = target.ends_at || null;
  if (input.ends_at) {
    const parsedEnd = new Date(input.ends_at);
    if (!isNaN(parsedEnd.getTime())) {
      endsAtIso = parsedEnd.toISOString();
    }
  }
  if (!endsAtIso) {
    throw new Error('End time is required. Please set when this bonus drop should end.');
  }
  if (new Date(endsAtIso).getTime() <= new Date(startsAtIso).getTime()) {
    throw new Error('End time must be after start time.');
  }

  let nextStatus: BonusDropStatus = 'active';
  if (endsAtIso && Date.now() >= new Date(endsAtIso).getTime()) {
    nextStatus = 'completed';
  } else if (mode === 'scheduled' && new Date(startsAtIso).getTime() > Date.now()) {
    nextStatus = 'scheduled';
  } else {
    nextStatus = 'active';
  }

  const updates: Partial<BonusDrop> = {
    title: (input.title || '').trim() || `🎁 Special ${rewardAmount} ETB Gift! First ${totalMaxClaims} Players Only`,
    subtitle: (input.subtitle || '').trim() || 'Tap now to claim your reward before spots fill up!',
    title_am: (input.title_am || '').trim() || `🎁 ለመጀመሪያ ${totalMaxClaims} ተጫዋቾች ${rewardAmount} ብር ስጦታ!`,
    subtitle_am: (input.subtitle_am || '').trim() || 'ሳያመልጥዎ አሁኑኑ ይጫኑ እና ስጦታዎን ይውሰዱ!',
    reward_amount: rewardAmount,
    real_max_claims: realMaxClaims,
    system_max_claims: systemMaxClaims,
    max_claims: totalMaxClaims,
    mode,
    starts_at: startsAtIso,
    ends_at: endsAtIso,
    status: nextStatus,
    updated_at: nowIso,
  };

  await saveSplitMeta(id, realMaxClaims, systemMaxClaims);
  if (nextStatus === 'active' && existingSys < systemMaxClaims) {
    nextBotClaimAtMap.set(id, Date.now());
  } else if (nextStatus === 'scheduled') {
    nextBotClaimAtMap.delete(id);
  }

  if (useFallback) {
    const updatedList = drops.map((d) => (d.id === id ? { ...d, ...updates } : d));
    await writeFallback(DROPS_FALLBACK_KEY, updatedList);
    return updatedList.find((d) => d.id === id)!;
  }

  let { data, error } = await supabase
    .from('bonus_drops')
    .update(updates)
    .eq('id', id)
    .select()
    .single();

  if (error && isMissingColumnError(error)) {
    const legacyUpdates: any = { ...updates };
    delete legacyUpdates.real_max_claims;
    delete legacyUpdates.system_max_claims;
    const retry = await supabase
      .from('bonus_drops')
      .update(legacyUpdates)
      .eq('id', id)
      .select()
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error) throw error;
  const metaMap = await readSplitMeta();
  return normalizeDrop(data, metaMap);
}

export async function updateBonusDropAdmin(id: string, action: 'start_now' | 'stop') {
  const nowIso = new Date().toISOString();
  const { drops, useFallback } = await loadAllDropsAndClaims();
  const target = drops.find((d) => d.id === id);
  if (!target) throw new Error('Bonus drop not found');

  const targetEndMs = target.ends_at ? new Date(target.ends_at).getTime() : NaN;
  const fallbackEndIso =
    !isNaN(targetEndMs) && targetEndMs > Date.now()
      ? target.ends_at
      : new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

  const updates: Partial<BonusDrop> =
    action === 'start_now'
      ? { mode: 'now', starts_at: nowIso, ends_at: fallbackEndIso, status: 'active', updated_at: nowIso }
      : { status: 'cancelled', updated_at: nowIso };

  if (action === 'stop') {
    nextBotClaimAtMap.delete(id);
  } else if (action === 'start_now' && target.system_max_claims > target.system_claimed_count) {
    nextBotClaimAtMap.set(id, Date.now());
    setTimeout(() => {
      tickSystemPlayerBonusClaims().catch(() => {});
    }, 200);
  }

  if (useFallback) {
    const updated = drops.map((d) => (d.id === id ? { ...d, ...updates } : d));
    await writeFallback(DROPS_FALLBACK_KEY, updated);
    return updated.find((d) => d.id === id)!;
  }

  const { data, error } = await supabase
    .from('bonus_drops')
    .update(updates)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  const metaMap = await readSplitMeta();
  return normalizeDrop(data, metaMap);
}

export async function deleteBonusDropAdmin(id: string) {
  nextBotClaimAtMap.delete(id);
  const { drops, claims, useFallback } = await loadAllDropsAndClaims();
  if (useFallback) {
    await writeFallback(DROPS_FALLBACK_KEY, drops.filter((d) => d.id !== id));
    await writeFallback(CLAIMS_FALLBACK_KEY, claims.filter((c) => c.drop_id !== id));
    return { success: true };
  }

  const { error } = await supabase.from('bonus_drops').delete().eq('id', id);
  if (error) throw error;
  return { success: true };
}
