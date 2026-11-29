import { supabase } from './supabase';
import crypto from 'crypto';

export interface LoyaltyReward {
  id: string;
  telegram_id: string;
  amount: number;
  title: string;
  message: string;
  status: 'pending' | 'claimed' | 'revoked';
  created_at: string;
  claimed_at?: string | null;
  created_by?: string | null;
  updated_at?: string;
  user?: {
    first_name?: string;
    username?: string;
    main_balance?: number;
    bonus_balance?: number;
  };
}

const SETTINGS_FALLBACK_KEY = 'loyalty_rewards_store';

function isMissingTableError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('loyalty_rewards') && (msg.includes('does not exist') || msg.includes('not found') || msg.includes('schema cache'))
  );
}

async function getFallbackStore(): Promise<LoyaltyReward[]> {
  try {
    const { data } = await supabase
      .from('settings')
      .select('value')
      .eq('key', SETTINGS_FALLBACK_KEY)
      .maybeSingle();

    if (!data?.value) return [];
    const parsed = JSON.parse(data.value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.warn('[LoyaltyReward] Error reading fallback store:', e);
    return [];
  }
}

async function saveFallbackStore(rewards: LoyaltyReward[]): Promise<void> {
  try {
    await supabase.from('settings').upsert({
      key: SETTINGS_FALLBACK_KEY,
      value: JSON.stringify(rewards),
      updated_at: new Date().toISOString(),
    });
  } catch (e) {
    console.error('[LoyaltyReward] Error saving fallback store:', e);
  }
}

export async function getAllLoyaltyRewards(): Promise<{
  rewards: LoyaltyReward[];
  stats: {
    totalGranted: number;
    totalClaimed: number;
    totalPending: number;
    totalRevoked: number;
    totalAmountGranted: number;
    totalAmountClaimed: number;
    totalAmountPending: number;
  };
}> {
  let list: LoyaltyReward[] = [];

  try {
    const { data, error } = await supabase
      .from('loyalty_rewards')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      if (isMissingTableError(error)) {
        list = await getFallbackStore();
      } else {
        throw error;
      }
    } else {
      list = (data || []).map((r: any) => ({
        ...r,
        amount: Number(r.amount),
      }));
    }
  } catch (err: any) {
    if (isMissingTableError(err)) {
      list = await getFallbackStore();
    } else {
      console.warn('[LoyaltyReward] Table query failed, falling back to settings store:', err?.message);
      list = await getFallbackStore();
    }
  }

  // Sort descending by created_at
  list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  // Enrich with user info
  if (list.length > 0) {
    const telegramIds = Array.from(new Set(list.map(r => String(r.telegram_id))));
    try {
      const { data: users } = await supabase
        .from('users')
        .select('telegram_id, first_name, username, main_balance, bonus_balance')
        .in('telegram_id', telegramIds);

      if (users && users.length > 0) {
        const userMap = new Map<string, any>();
        users.forEach((u: any) => userMap.set(String(u.telegram_id), u));
        list = list.map(r => {
          const u = userMap.get(String(r.telegram_id));
          return {
            ...r,
            user: u ? {
              first_name: u.first_name,
              username: u.username,
              main_balance: Number(u.main_balance || 0),
              bonus_balance: Number(u.bonus_balance || 0),
            } : undefined
          };
        });
      }
    } catch (uErr) {
      console.warn('[LoyaltyReward] User enrichment error:', uErr);
    }
  }

  // Calculate stats
  let totalGranted = list.length;
  let totalClaimed = 0;
  let totalPending = 0;
  let totalRevoked = 0;
  let totalAmountGranted = 0;
  let totalAmountClaimed = 0;
  let totalAmountPending = 0;

  for (const r of list) {
    const amt = Number(r.amount) || 0;
    totalAmountGranted += amt;
    if (r.status === 'claimed') {
      totalClaimed++;
      totalAmountClaimed += amt;
    } else if (r.status === 'pending') {
      totalPending++;
      totalAmountPending += amt;
    } else if (r.status === 'revoked') {
      totalRevoked++;
    }
  }

  return {
    rewards: list,
    stats: {
      totalGranted,
      totalClaimed,
      totalPending,
      totalRevoked,
      totalAmountGranted: Number(totalAmountGranted.toFixed(2)),
      totalAmountClaimed: Number(totalAmountClaimed.toFixed(2)),
      totalAmountPending: Number(totalAmountPending.toFixed(2)),
    }
  };
}

export async function getPendingRewardForUser(telegramId: string): Promise<LoyaltyReward | null> {
  const tid = String(telegramId).trim();
  try {
    const { data, error } = await supabase
      .from('loyalty_rewards')
      .select('*')
      .eq('telegram_id', tid)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      if (isMissingTableError(error)) {
        const fallback = await getFallbackStore();
        const found = fallback.find(r => String(r.telegram_id) === tid && r.status === 'pending');
        return found ? { ...found, amount: Number(found.amount) } : null;
      }
      throw error;
    }

    if (!data) return null;
    return {
      ...data,
      amount: Number(data.amount),
    };
  } catch (err: any) {
    if (isMissingTableError(err)) {
      const fallback = await getFallbackStore();
      const found = fallback.find(r => String(r.telegram_id) === tid && r.status === 'pending');
      return found ? { ...found, amount: Number(found.amount) } : null;
    }
    console.warn('[LoyaltyReward] getPendingReward error:', err?.message);
    const fallback = await getFallbackStore();
    const found = fallback.find(r => String(r.telegram_id) === tid && r.status === 'pending');
    return found ? { ...found, amount: Number(found.amount) } : null;
  }
}

export async function createLoyaltyReward(params: {
  telegram_id: string;
  amount: number;
  title?: string;
  message?: string;
  created_by?: string;
}): Promise<LoyaltyReward> {
  const tid = String(params.telegram_id).trim();
  const amt = Number(params.amount);
  if (!tid) throw new Error('Telegram ID is required');
  if (isNaN(amt) || amt <= 0) throw new Error('Reward amount must be greater than 0');

  const defaultTitle = 'የታማኝነት ሽልማት';
  const defaultMsg = 'ውድ ደንበኛችን፣ በጨዋታችን ላይ ላሳዩት ታማኝነት የተበረከተ ልዩ የቦነስ ሽልማት!';

  const newReward: LoyaltyReward = {
    id: crypto.randomUUID(),
    telegram_id: tid,
    amount: Number(amt.toFixed(2)),
    title: params.title?.trim() || defaultTitle,
    message: params.message?.trim() || defaultMsg,
    status: 'pending',
    created_at: new Date().toISOString(),
    claimed_at: null,
    created_by: params.created_by || 'admin',
    updated_at: new Date().toISOString(),
  };

  let savedInTable = false;
  try {
    const { error } = await supabase.from('loyalty_rewards').insert({
      id: newReward.id,
      telegram_id: newReward.telegram_id,
      amount: newReward.amount,
      title: newReward.title,
      message: newReward.message,
      status: 'pending',
      created_by: newReward.created_by,
      created_at: newReward.created_at,
      updated_at: newReward.updated_at,
    });

    if (error) {
      if (isMissingTableError(error)) {
        const store = await getFallbackStore();
        store.unshift(newReward);
        await saveFallbackStore(store);
      } else {
        throw error;
      }
    } else {
      savedInTable = true;
    }
  } catch (err: any) {
    if (isMissingTableError(err)) {
      const store = await getFallbackStore();
      store.unshift(newReward);
      await saveFallbackStore(store);
    } else {
      // Save in fallback store as safety net
      const store = await getFallbackStore();
      store.unshift(newReward);
      await saveFallbackStore(store);
    }
  }

  // Also sync to fallback store if table failed or as duplicate backup
  if (!savedInTable) {
    console.log('[LoyaltyReward] Saved to settings fallback store.');
  }

  // Send Telegram bot notification to the lucky user
  try {
    const botToken = process.env.BOT_TOKEN;
    if (botToken) {
      const text = `🎉 *እንኳን ደስ አሎት! የታማኝነት ሽልማት ተበርክቶሎታል!* 🎁\n\n` +
        `🏆 *ሽልማት:* ${newReward.title}\n` +
        `💰 *የቦነስ መጠን:* *+${newReward.amount} ETB*\n\n` +
        `📝 ${newReward.message}\n\n` +
        `👉 _አሁኑኑ ቦቱን ወይም አፑን ከፍተው ሽልማትዎን በHome ገጽ ላይ በቀላሉ ይቀበሉ!_`;

      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: tid,
          text,
          parse_mode: 'Markdown',
        }),
      }).catch(e => console.warn('[LoyaltyReward] Telegram alert send failed:', e.message));
    }
  } catch (notifyErr: any) {
    console.warn('[LoyaltyReward] Telegram notify caught error:', notifyErr?.message);
  }

  return newReward;
}

export async function revokeLoyaltyReward(rewardId: string): Promise<boolean> {
  let updated = false;

  try {
    const { error } = await supabase
      .from('loyalty_rewards')
      .update({ status: 'revoked', updated_at: new Date().toISOString() })
      .eq('id', rewardId)
      .eq('status', 'pending');

    if (!error) {
      updated = true;
    }
  } catch (err) {
    // ignore
  }

  // Also update fallback store if present
  try {
    const store = await getFallbackStore();
    const idx = store.findIndex(r => r.id === rewardId && r.status === 'pending');
    if (idx !== -1) {
      store[idx].status = 'revoked';
      store[idx].updated_at = new Date().toISOString();
      await saveFallbackStore(store);
      updated = true;
    }
  } catch (e) {
    // ignore
  }

  return updated;
}

export async function claimLoyaltyReward(
  rewardId: string,
  telegramId: string
): Promise<{
  success: boolean;
  reward: LoyaltyReward;
  new_bonus_balance: number;
  added_amount: number;
}> {
  const tid = String(telegramId).trim();

  // Find reward
  let reward: LoyaltyReward | null = null;
  let source: 'table' | 'settings' = 'table';

  try {
    const { data, error } = await supabase
      .from('loyalty_rewards')
      .select('*')
      .eq('id', rewardId)
      .maybeSingle();

    if (error || !data) {
      const store = await getFallbackStore();
      const found = store.find(r => r.id === rewardId);
      if (found) {
        reward = found;
        source = 'settings';
      }
    } else {
      reward = {
        ...data,
        amount: Number(data.amount),
      };
    }
  } catch (e) {
    const store = await getFallbackStore();
    const found = store.find(r => r.id === rewardId);
    if (found) {
      reward = found;
      source = 'settings';
    }
  }

  if (!reward) {
    throw new Error('Reward not found');
  }

  if (String(reward.telegram_id) !== tid) {
    throw new Error('This reward is not assigned to your account');
  }

  if (reward.status !== 'pending') {
    throw new Error(`Reward has already been ${reward.status}`);
  }

  const now = new Date().toISOString();
  const amountToAdd = Number(reward.amount);

  // 1. Mark reward claimed in database or fallback store
  if (source === 'table') {
    const { error: updErr } = await supabase
      .from('loyalty_rewards')
      .update({
        status: 'claimed',
        claimed_at: now,
        updated_at: now,
      })
      .eq('id', rewardId)
      .eq('status', 'pending');

    if (updErr) {
      console.warn('[LoyaltyReward] Table update failed, checking fallback store:', updErr.message);
    }
  }

  // Always update fallback store if it exists there
  try {
    const store = await getFallbackStore();
    const idx = store.findIndex(r => r.id === rewardId);
    if (idx !== -1) {
      store[idx].status = 'claimed';
      store[idx].claimed_at = now;
      store[idx].updated_at = now;
      await saveFallbackStore(store);
    }
  } catch (e) {
    // ignore
  }

  // 2. Fetch user to update bonus balance
  const { data: user, error: userErr } = await supabase
    .from('users')
    .select('id, telegram_id, bonus_balance')
    .eq('telegram_id', tid)
    .single();

  if (userErr || !user) {
    throw new Error('User record not found to credit bonus');
  }

  const currentBonus = Number(user.bonus_balance || 0);
  const newBonus = Number((currentBonus + amountToAdd).toFixed(2));

  const { error: creditErr } = await supabase
    .from('users')
    .update({
      bonus_balance: newBonus,
    })
    .eq('telegram_id', tid);

  if (creditErr) {
    throw new Error('Failed to credit bonus to user: ' + creditErr.message);
  }

  reward.status = 'claimed';
  reward.claimed_at = now;

  return {
    success: true,
    reward,
    new_bonus_balance: newBonus,
    added_amount: amountToAdd,
  };
}
