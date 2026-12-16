import crypto from 'crypto';
import { supabase } from './supabase';

export type BonusDropStatus = 'scheduled' | 'active' | 'completed' | 'cancelled';

export interface BonusDrop {
  id: string;
  title: string;
  subtitle: string;
  title_am: string;
  subtitle_am: string;
  reward_amount: number;
  max_claims: number;
  claimed_count: number;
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
  claimed_at: string;
}

const DROPS_FALLBACK_KEY = 'bonus_drops_store';
const CLAIMS_FALLBACK_KEY = 'bonus_drop_claims_store';

let claimLockChain: Promise<void> = Promise.resolve();
async function withClaimLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = claimLockChain;
  let release!: () => void;
  claimLockChain = new Promise<void>(resolve => {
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
    ((msg.includes('bonus_drops') || msg.includes('bonus_drop_claims')) &&
      (msg.includes('does not exist') || msg.includes('not found') || msg.includes('schema cache')))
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

function computeEffectiveStatus(drop: BonusDrop, nowMs: number = Date.now()): BonusDropStatus {
  if (drop.status === 'cancelled') return 'cancelled';
  if (Number(drop.claimed_count || 0) >= Number(drop.max_claims || 1)) return 'completed';
  if (drop.ends_at && nowMs >= new Date(drop.ends_at).getTime()) return 'completed';
  const startMs = new Date(drop.starts_at).getTime();
  if (drop.status === 'scheduled') {
    return nowMs >= startMs ? 'active' : 'scheduled';
  }
  if (drop.status === 'active' && nowMs < startMs) return 'scheduled';
  return drop.status;
}

function normalizeDrop(row: any): BonusDrop {
  const rewardAmount = Number(row.reward_amount ?? 30);
  const maxClaims = Number(row.max_claims ?? 10);
  const claimedCount = Number(row.claimed_count ?? 0);
  const base: BonusDrop = {
    id: row.id,
    title: row.title || `🎁 Special ${rewardAmount} ETB Gift! First ${maxClaims} Players Only`,
    subtitle: row.subtitle || 'Tap now to claim your reward before spots fill up!',
    title_am: row.title_am || `🎁 ለመጀመሪያ ${maxClaims} ተጫዋቾች ${rewardAmount} ብር ስጦታ!`,
    subtitle_am: row.subtitle_am || 'ሳያመልጥዎ አሁኑኑ ይጫኑ እና ስጦታዎን ይውሰዱ!',
    reward_amount: rewardAmount,
    max_claims: maxClaims,
    claimed_count: claimedCount,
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

async function loadAllDropsAndClaims(): Promise<{
  drops: BonusDrop[];
  claims: BonusDropClaim[];
  useFallback: boolean;
}> {
  const { data: dropRows, error: dropErr } = await supabase
    .from('bonus_drops')
    .select('*')
    .order('created_at', { ascending: false });

  if (dropErr) {
    if (isMissingTableError(dropErr)) {
      const [drops, claims] = await Promise.all([
        readFallback<any>(DROPS_FALLBACK_KEY),
        readFallback<BonusDropClaim>(CLAIMS_FALLBACK_KEY),
      ]);
      return {
        drops: drops.map(normalizeDrop).sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
        claims,
        useFallback: true,
      };
    }
    throw dropErr;
  }

  const { data: claimRows } = await supabase
    .from('bonus_drop_claims')
    .select('*')
    .order('claimed_at', { ascending: false });

  return {
    drops: (dropRows || []).map(normalizeDrop),
    claims: (claimRows || []).map((c: any) => ({
      id: c.id,
      drop_id: c.drop_id,
      telegram_id: String(c.telegram_id),
      amount: Number(c.amount || 0),
      first_name: c.first_name || null,
      username: c.username || null,
      claimed_at: c.claimed_at,
    })),
    useFallback: false,
  };
}

export async function getActiveBonusDropForUser(telegramId?: string | null): Promise<{
  activeDrop: (BonusDrop & {
    remaining_claims: number;
    already_claimed: boolean;
    claimed_at: string | null;
  }) | null;
}> {
  const { drops, claims } = await loadAllDropsAndClaims();
  const activeDrops = drops.filter(d => d.status === 'active' && d.claimed_count < d.max_claims);

  // If no open active drop, check if the user already claimed a still-recent drop that hasn't expired/been stopped?
  // Note: Per requirement, only active drops with available slots OR freshly active drop should keep nav visible;
  // once max_claims reached (status === 'completed'), the Bonus button automatically hides unless user stays on /bonus.
  const chosen = activeDrops[0] || null;
  if (!chosen) {
    return { activeDrop: null };
  }

  const dropClaims = claims.filter(c => c.drop_id === chosen.id);
  const actualCount = Math.max(chosen.claimed_count, dropClaims.length);
  const remaining = Math.max(0, chosen.max_claims - actualCount);
  const myClaim = telegramId
    ? dropClaims.find(c => String(c.telegram_id) === String(telegramId)) || null
    : null;

  if (remaining <= 0) {
    return { activeDrop: null };
  }

  return {
    activeDrop: {
      ...chosen,
      claimed_count: actualCount,
      remaining_claims: remaining,
      already_claimed: Boolean(myClaim),
      claimed_at: myClaim?.claimed_at || null,
    },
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
  drop: BonusDrop & { remaining_claims: number };
}> {
  return withClaimLock(async () => {
    const { drops, claims, useFallback } = await loadAllDropsAndClaims();

    const target = dropId
      ? drops.find(d => d.id === dropId)
      : drops.find(d => d.status === 'active' && d.claimed_count < d.max_claims);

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

    const dropClaims = claims.filter(c => c.drop_id === target.id);
    const existingClaim = dropClaims.find(c => String(c.telegram_id) === String(telegramId));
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
          remaining_claims: Math.max(0, target.max_claims - Math.max(target.claimed_count, dropClaims.length)),
        },
      };
    }

    const currentCount = Math.max(target.claimed_count, dropClaims.length);
    if (effectiveStatus === 'completed' || currentCount >= target.max_claims) {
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
    const newClaimCount = currentCount + 1;
    const nextStatus: BonusDropStatus = newClaimCount >= target.max_claims ? 'completed' : 'active';
    const nowIso = new Date().toISOString();

    const newClaim: BonusDropClaim = {
      id: crypto.randomUUID(),
      drop_id: target.id,
      telegram_id: telegramId,
      amount: rewardAmt,
      first_name: userRow.first_name || null,
      username: userRow.username || null,
      claimed_at: nowIso,
    };

    if (useFallback) {
      const updatedClaims = [newClaim, ...claims];
      const updatedDrops = drops.map(d =>
        d.id === target.id
          ? { ...d, claimed_count: newClaimCount, status: nextStatus, updated_at: nowIso }
          : d
      );
      await writeFallback(CLAIMS_FALLBACK_KEY, updatedClaims);
      await writeFallback(DROPS_FALLBACK_KEY, updatedDrops);
    } else {
      const { error: insErr } = await supabase.from('bonus_drop_claims').insert(newClaim);
      if (insErr) {
        if (insErr.code === '23505') {
          throw new Error('You have already claimed this bonus.');
        }
        throw insErr;
      }

      await supabase
        .from('bonus_drops')
        .update({
          claimed_count: newClaimCount,
          status: nextStatus,
          updated_at: nowIso,
        })
        .eq('id', target.id);
    }

    // Credit STRICTLY to users.bonus_balance (NOT main_balance)
    const newBonusBalance = Number((Number(userRow.bonus_balance || 0) + rewardAmt).toFixed(2));
    const { error: balErr } = await supabase
      .from('users')
      .update({ bonus_balance: newBonusBalance })
      .eq('telegram_id', telegramId);

    if (balErr) {
      throw balErr;
    }

    return {
      success: true,
      already_claimed: false,
      amount: rewardAmt,
      new_bonus_balance: newBonusBalance,
      drop: {
        ...target,
        claimed_count: newClaimCount,
        status: nextStatus,
        remaining_claims: Math.max(0, target.max_claims - newClaimCount),
      },
    };
  });
}

export async function listAllBonusDropsAdmin() {
  const { drops, claims } = await loadAllDropsAndClaims();
  const enriched = drops.map(d => {
    const dropClaims = claims.filter(c => c.drop_id === d.id);
    const actualCount = Math.max(d.claimed_count, dropClaims.length);
    return {
      ...d,
      claimed_count: actualCount,
      remaining_claims: Math.max(0, d.max_claims - actualCount),
      claims: dropClaims,
    };
  });

  const stats = {
    activeDrops: enriched.filter(d => d.status === 'active').length,
    scheduledDrops: enriched.filter(d => d.status === 'scheduled').length,
    totalDrops: enriched.length,
    totalClaims: claims.length,
    totalEtbDistributed: Number(
      claims.reduce((sum, c) => sum + Number(c.amount || 0), 0).toFixed(2)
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
  mode?: 'now' | 'scheduled';
  starts_at?: string;
  ends_at?: string | null;
  created_by?: string;
}) {
  const rewardAmount = Math.max(1, Number(input.reward_amount ?? 30) || 30);
  const maxClaims = Math.max(1, Math.floor(Number(input.max_claims ?? 10) || 10));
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

  const newDrop: BonusDrop = {
    id: crypto.randomUUID(),
    title: (input.title || '').trim() || `🎁 Special ${rewardAmount} ETB Gift! First ${maxClaims} Players Only`,
    subtitle: (input.subtitle || '').trim() || 'Tap now to claim your reward before spots fill up!',
    title_am: (input.title_am || '').trim() || `🎁 ለመጀመሪያ ${maxClaims} ተጫዋቾች ${rewardAmount} ብር ስጦታ!`,
    subtitle_am: (input.subtitle_am || '').trim() || 'ሳያመልጥዎ አሁኑኑ ይጫኑ እና ስጦታዎን ይውሰዱ!',
    reward_amount: rewardAmount,
    max_claims: maxClaims,
    claimed_count: 0,
    mode,
    starts_at: startsAtIso,
    ends_at: endsAtIso,
    status: initialStatus,
    created_by: input.created_by || null,
    created_at: nowIso,
    updated_at: nowIso,
  };

  const { drops, useFallback } = await loadAllDropsAndClaims();
  if (useFallback) {
    await writeFallback(DROPS_FALLBACK_KEY, [newDrop, ...drops]);
    return newDrop;
  }

  const { data, error } = await supabase
    .from('bonus_drops')
    .insert(newDrop)
    .select()
    .single();

  if (error) throw error;
  return normalizeDrop(data);
}

export async function updateBonusDropAdmin(
  id: string,
  action: 'start_now' | 'stop'
) {
  const nowIso = new Date().toISOString();
  const { drops, useFallback } = await loadAllDropsAndClaims();
  const target = drops.find(d => d.id === id);
  if (!target) throw new Error('Bonus drop not found');

  const updates: Partial<BonusDrop> =
    action === 'start_now'
      ? { mode: 'now', starts_at: nowIso, status: 'active', updated_at: nowIso }
      : { status: 'cancelled', updated_at: nowIso };

  if (useFallback) {
    const updated = drops.map(d => (d.id === id ? { ...d, ...updates } : d));
    await writeFallback(DROPS_FALLBACK_KEY, updated);
    return updated.find(d => d.id === id)!;
  }

  const { data, error } = await supabase
    .from('bonus_drops')
    .update(updates)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return normalizeDrop(data);
}

export async function deleteBonusDropAdmin(id: string) {
  const { drops, claims, useFallback } = await loadAllDropsAndClaims();
  if (useFallback) {
    await writeFallback(DROPS_FALLBACK_KEY, drops.filter(d => d.id !== id));
    await writeFallback(CLAIMS_FALLBACK_KEY, claims.filter(c => c.drop_id !== id));
    return { success: true };
  }

  const { error } = await supabase.from('bonus_drops').delete().eq('id', id);
  if (error) throw error;
  return { success: true };
}
