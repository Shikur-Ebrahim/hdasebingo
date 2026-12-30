import crypto from 'crypto';
import { supabase } from './supabase';
import { formatCanonicalEthiopianPhone, normalizeEthiopianPhone } from './onboardingService';
import { resolveProofChannel } from '../routes/channelProofs';
import { sendPushToAllAppUsers, sendPushToTelegramIds } from './pushNotificationService';

export type ItaRoundStatus = 'open' | 'full' | 'scheduled' | 'drawing' | 'completed' | 'cancelled';

export interface ItaTicket {
  number: number;
  user_id: string;
  telegram_id: string;
  name: string;
  phone: string;
  price: number;
  bought_at: string;
}

export interface ItaWinner {
  rank: 1 | 2 | 3;
  ticket_number: number;
  user_id: string;
  telegram_id: string;
  name: string;
  phone: string;
  prize: number;
  revealed_at: string;
  credited: boolean;
}

export interface ItaRound {
  id: string;
  title: string;
  description?: string;
  ticket_price: number;
  total_tickets: number;
  max_tickets_per_user: number;
  prize_1: number;
  prize_2: number;
  prize_3: number;
  /** Optional admin-preset winning ticket numbers (default null = random) */
  preset_winner_1?: number | null;
  preset_winner_2?: number | null;
  preset_winner_3?: number | null;
  status: ItaRoundStatus;
  tickets: ItaTicket[];
  /** Pre-selected secret draw order stored server-side once draw starts */
  pending_winners?: Array<{
    rank: 1 | 2 | 3;
    ticket_number: number;
    user_id: string;
    telegram_id: string;
    name: string;
    phone: string;
    prize: number;
  }>;
  winners: ItaWinner[];
  draw_at: string | null;
  draw_started_at: string | null;
  draw_interval_seconds: number;
  next_reveal_at: string | null;
  announcement: string | null;
  announced_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

const ITA_STORE_KEY = 'ita_rounds_store_v1';

// In-process mutex so concurrent buys/draws never overwrite each other
let itaLock: Promise<void> = Promise.resolve();
async function withItaLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = itaLock;
  let release!: () => void;
  itaLock = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

let schedulerRunning = false;
let schedulerTimer: NodeJS.Timeout | null = null;

// Short read cache for GET /api/ita/current (reduces Supabase reads on polling)
let readCache: { at: number; rounds: ItaRound[] } | null = null;
const READ_CACHE_MS = 1200;

function invalidateCache() {
  readCache = null;
}

async function readRounds(bypassCache = false): Promise<ItaRound[]> {
  if (!bypassCache && readCache && Date.now() - readCache.at < READ_CACHE_MS) {
    return readCache.rounds;
  }
  const { data } = await supabase
    .from('settings')
    .select('value')
    .eq('key', ITA_STORE_KEY)
    .maybeSingle();

  let rounds: ItaRound[] = [];
  if (data?.value) {
    try {
      const parsed = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
      if (Array.isArray(parsed)) rounds = parsed;
    } catch {
      rounds = [];
    }
  }
  readCache = { at: Date.now(), rounds };
  return rounds;
}

async function writeRounds(rounds: ItaRound[]): Promise<void> {
  // Keep latest 30 rounds to keep the JSON payload lightweight
  const trimmed = rounds
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 30);

  const { error } = await supabase
    .from('settings')
    .upsert(
      {
        key: ITA_STORE_KEY,
        value: JSON.stringify(trimmed),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );

  if (error) {
    throw new Error(`Failed to save Ita rounds: ${error.message}`);
  }
  readCache = { at: Date.now(), rounds: trimmed };
}

/** Public-safe view (never leaks pending_winners or preset_winner_* before reveal!) */
export function sanitizeRoundForPublic(round: ItaRound) {
  const {
    pending_winners: _hidden,
    preset_winner_1: _p1,
    preset_winner_2: _p2,
    preset_winner_3: _p3,
    ...rest
  } = round;
  const soldCount = round.tickets.length;
  return {
    ...rest,
    sold_count: soldCount,
    remaining_count: Math.max(0, round.total_tickets - soldCount),
    total_pool: round.ticket_price * round.total_tickets,
    collected_amount: round.ticket_price * soldCount,
    total_prizes: round.prize_1 + round.prize_2 + round.prize_3,
    tickets: [...round.tickets].sort((a, b) => a.number - b.number),
    winners: [...round.winners].sort((a, b) => a.rank - b.rank),
  };
}

/** Admin-safe view includes preset_winner_* so Admin can review/edit before draw starts */
export function sanitizeRoundForAdmin(round: ItaRound) {
  const base = sanitizeRoundForPublic(round);
  return {
    ...base,
    preset_winner_1: round.preset_winner_1 ?? null,
    preset_winner_2: round.preset_winner_2 ?? null,
    preset_winner_3: round.preset_winner_3 ?? null,
  };
}

function getPrizeForRank(round: ItaRound, rank: 1 | 2 | 3): number {
  if (rank === 1) return Number(round.prize_1) || 0;
  if (rank === 2) return Number(round.prize_2) || 0;
  return Number(round.prize_3) || 0;
}

async function creditUserMainBalance(userId: string, amount: number): Promise<boolean> {
  if (amount <= 0) return true;
  try {
    const { data: user, error: fetchErr } = await supabase
      .from('users')
      .select('id, main_balance')
      .eq('id', userId)
      .single();
    if (fetchErr || !user) return false;

    const currentBalance = Number(user.main_balance) || 0;
    const newBalance = Number((currentBalance + amount).toFixed(2));
    const { error: updErr } = await supabase
      .from('users')
      .update({ main_balance: newBalance })
      .eq('id', userId);
    if (updErr) return false;
    return true;
  } catch {
    return false;
  }
}

async function deductUserMainBalance(userId: string, amount: number): Promise<{ newBalance: number }> {
  const { data: user, error: fetchErr } = await supabase
    .from('users')
    .select('id, main_balance')
    .eq('id', userId)
    .single();
  if (fetchErr || !user) {
    throw new Error('Account not found');
  }

  const currentBalance = Number(user.main_balance) || 0;
  if (currentBalance < amount) {
    throw new Error(
      `በቂ ዋና ሂሳብ የለም! (ያለዎት: ${currentBalance.toFixed(2)} ብር፣ የሚያስፈልገው: ${amount.toFixed(2)} ብር) — እጣ የሚገዛው ከዋና ሂሳብ ብቻ ነው (ከቦነስ አይቻልም)።`
    );
  }

  const newBalance = Number((currentBalance - amount).toFixed(2));
  const { error: updErr } = await supabase
    .from('users')
    .update({ main_balance: newBalance })
    .eq('id', userId);
  if (updErr) {
    throw new Error('Failed to deduct main balance');
  }

  return { newBalance };
}

async function notifyAdminsItaFull(round: ItaRound): Promise<void> {
  try {
    const botToken = process.env.BOT_TOKEN;
    if (!botToken) return;
    const { data: admins } = await supabase
      .from('users')
      .select('telegram_id')
      .eq('role', 'admin');
    if (!admins || admins.length === 0) return;

    const totalCollected = round.ticket_price * round.tickets.length;
    const msg =
      `🔥 <b>ሁሉም የዕጣ ቲኬቶች ተሽጠው አልቀዋል!</b>\n\n` +
      `🎟 <b>${round.title.replace(/#/g, '')}</b>\n` +
      `✅ የተሸጡ ቲኬቶች: <b>${round.tickets.length}/${round.total_tickets}</b>\n` +
      `💰 የተሰበሰበ ገንዘብ: <b>${totalCollected.toLocaleString()} ብር</b>\n` +
      `🥇 1ኛ: ${round.prize_1.toLocaleString()} | 🥈 2ኛ: ${round.prize_2.toLocaleString()} | 🥉 3ኛ: ${round.prize_3.toLocaleString()}\n\n` +
      `⏰ እባክዎ አድሚን ፓነል (<b>Ita Lottery</b>) ይግቡና የዕጣ ማውጫ ሰዓቱን ያስተካክሉ!`;

    const adminIds = admins.map((a: any) => String(a.telegram_id || '').trim()).filter(Boolean);
    if (adminIds.length > 0) {
      sendPushToTelegramIds(adminIds, {
        title: `🔥 ${round.title.replace(/#/g, '')} SOLD OUT!`,
        body: `All ${round.total_tickets} tickets sold (${totalCollected.toLocaleString()} ETB). Set the draw time now!`,
        source: 'admin_ita_full',
      }).catch(() => {});
    }

    for (const adm of admins) {
      const chatId = String(adm.telegram_id || '').trim();
      if (!/^\d+$/.test(chatId)) continue;
      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: msg,
          parse_mode: 'HTML',
        }),
      }).catch(() => {});
    }
  } catch (err) {
    console.error('notifyAdminsItaFull error:', err);
  }
}

async function broadcastItaDrawScheduled(round: ItaRound): Promise<void> {
  try {
    if (!round.draw_at) return;
    const drawDate = new Date(round.draw_at);
    const timeLabel = drawDate.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Africa/Addis_Ababa',
    });

    const cleanTitle = round.title.replace(/#/g, '');
    const customNote = round.announcement ? `\n\n💬 ${round.announcement.replace(/#/g, '')}` : '';
    const htmlMessage =
      `⏰ <b>የህዳሴ እጣ ማውጫ ሰዓት ተቆርጧል!</b>\n\n` +
      `🎟 <b>${cleanTitle}</b>\n` +
      `📅 ሰዓት: <b>${timeLabel} (EAT)</b>\n` +
      `✅ የተሸጡ ቲኬቶች: <b>${round.tickets.length}/${round.total_tickets}</b>\n` +
      `🥇 1ኛ ሽልማት: <b>${round.prize_1.toLocaleString()} ብር</b>\n` +
      `🥈 2ኛ ሽልማት: <b>${round.prize_2.toLocaleString()} ብር</b>\n` +
      `🥉 3ኛ ሽልማት: <b>${round.prize_3.toLocaleString()} ብር</b>` +
      `${customNote}\n\n` +
      `🔥 በቀጥታ ሎተሪ አሸናፊዎችን ለመከታተል አሁኑኑ ይግቡ!`;

    const plainTitle = `⏰ ${cleanTitle} • የዕጣ ማውጫ ሰዓት`;
    const plainBody = `${timeLabel} (EAT) • 1ኛ ${round.prize_1.toLocaleString()} ብር | 2ኛ ${round.prize_2.toLocaleString()} ብር | 3ኛ ${round.prize_3.toLocaleString()} ብር`;

    // 1. Send Push Notification to all Capacitor Mobile App users
    sendPushToAllAppUsers({
      title: plainTitle,
      body: plainBody,
    }).catch((err) => console.error('Ita FCM push error:', err));

    const botToken = process.env.BOT_TOKEN;
    if (!botToken) return;

    const replyMarkup = {
      inline_keyboard: [
        [{ text: '🎟 ህዳሴ እጣ ይክፈቱ • Open Ita', url: 'https://hdasebingo.com' }],
      ],
    };

    // 2. Post to Official Telegram Channel / Group
    try {
      const channelId = await resolveProofChannel();
      if (channelId) {
        await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: channelId,
            text: htmlMessage,
            parse_mode: 'HTML',
            reply_markup: replyMarkup,
          }),
        }).catch(() => {});
      }
    } catch (err) {
      console.error('Ita channel post error:', err);
    }

    // 3. Broadcast to all real Telegram Bot users in gentle batches
    const { data: users } = await supabase
      .from('users')
      .select('telegram_id')
      .neq('role', 'admin')
      .limit(5000);

    const realIds = Array.from(
      new Set(
        (users || [])
          .map((u: any) => String(u.telegram_id || '').trim())
          .filter((id) => /^\d+$/.test(id) && !/^1000000\d+$/.test(id))
      )
    );

    const BATCH_SIZE = 20;
    for (let i = 0; i < realIds.length; i += BATCH_SIZE) {
      const batch = realIds.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(
        batch.map((chatId) =>
          fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              text: htmlMessage,
              parse_mode: 'HTML',
              reply_markup: replyMarkup,
            }),
          })
        )
      );
      if (i + BATCH_SIZE < realIds.length) {
        await new Promise((r) => setTimeout(r, 800));
      }
    }
    console.log(`✅ Ita draw schedule broadcast completed for ${cleanTitle} -> ${realIds.length} bot users + channel + app push.`);
  } catch (err) {
    console.error('broadcastItaDrawScheduled error:', err);
  }
}

function pickRandomWinners(round: ItaRound) {
  const pool = [...round.tickets];
  const byNumber = new Map<number, ItaTicket>();
  for (const t of pool) byNumber.set(t.number, t);

  const usedNumbers = new Set<number>();
  const pickedByRank: Partial<Record<1 | 2 | 3, ItaTicket>> = {};

  // 1. Honor any valid admin-preset winning ticket numbers that were sold
  const presets: Array<{ rank: 1 | 2 | 3; num?: number | null }> = [
    { rank: 1, num: round.preset_winner_1 },
    { rank: 2, num: round.preset_winner_2 },
    { rank: 3, num: round.preset_winner_3 },
  ];
  for (const p of presets) {
    if (p.num && Number.isFinite(p.num)) {
      const ticket = byNumber.get(Math.floor(p.num));
      if (ticket && !usedNumbers.has(ticket.number)) {
        pickedByRank[p.rank] = ticket;
        usedNumbers.add(ticket.number);
      }
    }
  }

  // 2. Shuffle remaining unsold/unpicked tickets with crypto.randomInt for fair random selection
  const remainingPool = pool.filter((t) => !usedNumbers.has(t.number));
  for (let i = remainingPool.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = remainingPool[i];
    remainingPool[i] = remainingPool[j];
    remainingPool[j] = tmp;
  }

  const maxRanks = Math.min(3, pool.length);
  const picked: NonNullable<ItaRound['pending_winners']> = [];
  for (let idx = 0; idx < maxRanks; idx++) {
    const rank = (idx + 1) as 1 | 2 | 3;
    const ticket = pickedByRank[rank] || remainingPool.shift();
    if (!ticket) break;
    const prize = getPrizeForRank(round, rank);
    picked.push({
      rank,
      ticket_number: ticket.number,
      user_id: ticket.user_id,
      telegram_id: ticket.telegram_id,
      name: ticket.name,
      phone: ticket.phone,
      prize,
    });
  }
  return picked;
}

async function beginDrawInternal(round: ItaRound): Promise<void> {
  if (round.tickets.length === 0) {
    throw new Error('Cannot start draw with 0 sold tickets');
  }
  const now = Date.now();
  const picked = pickRandomWinners(round);
  round.status = 'drawing';
  round.draw_started_at = new Date(now).toISOString();
  round.pending_winners = picked;
  round.winners = [];
  // Short 4-second spin-up for 1st winner so players watch the 3D drum roll!
  round.next_reveal_at = new Date(now + 4000).toISOString();
  round.updated_at = new Date(now).toISOString();
  round.announcement =
    round.announcement ||
    '🎰 የዕጣ ማውጣቱ አሁን በቀጥታ ተጀምሯል! መልካም ዕድል!';
  round.announced_at = new Date(now).toISOString();
}

async function revealNextWinnerIfDue(round: ItaRound): Promise<boolean> {
  if (round.status !== 'drawing') return false;
  if (!round.pending_winners || round.pending_winners.length === 0) {
    round.status = 'completed';
    round.completed_at = new Date().toISOString();
    round.next_reveal_at = null;
    round.updated_at = new Date().toISOString();
    return true;
  }

  const dueAt = round.next_reveal_at ? new Date(round.next_reveal_at).getTime() : 0;
  if (Date.now() < dueAt) return false;

  const next = round.pending_winners.shift()!;
  const credited = await creditUserMainBalance(next.user_id, next.prize);
  const nowIso = new Date().toISOString();

  round.winners.push({
    ...next,
    revealed_at: nowIso,
    credited,
  });

  if (round.pending_winners.length > 0) {
    const intervalMs = Math.max(5, Number(round.draw_interval_seconds) || 60) * 1000;
    round.next_reveal_at = new Date(Date.now() + intervalMs).toISOString();
  } else {
    round.status = 'completed';
    round.completed_at = nowIso;
    round.next_reveal_at = null;
  }
  round.updated_at = nowIso;
  return true;
}

// ── Public API helpers ───────────────────────────────────────────────────────
export async function getItaPublicState() {
  const rounds = await readRounds();
  const activeRound =
    rounds.find((r) => ['drawing', 'scheduled', 'full', 'open'].includes(r.status)) || null;
  const recentCompleted = rounds
    .filter((r) => r.status === 'completed')
    .slice(0, 10)
    .map(sanitizeRoundForPublic);

  return {
    server_time: new Date().toISOString(),
    active_round: activeRound ? sanitizeRoundForPublic(activeRound) : null,
    history: recentCompleted,
    has_live_ita: Boolean(activeRound),
  };
}

export async function buyItaTickets(params: {
  round_id: string;
  ticket_numbers: number[];
  telegram_id: string;
  phone_override?: string;
}) {
  return withItaLock(async () => {
    const rounds = await readRounds(true);
    const round = rounds.find((r) => r.id === params.round_id);
    if (!round) throw new Error('እጣው አልተገኘም (Ita round not found)');
    if (round.status !== 'open') {
      throw new Error('ይህ እጣ ለግዢ ተዘግቷል (This round is no longer open for ticket purchase)');
    }

    const uniqueNumbers = Array.from(
      new Set(
        (params.ticket_numbers || [])
          .map((n) => Math.floor(Number(n)))
          .filter((n) => Number.isFinite(n) && n >= 1 && n <= round.total_tickets)
      )
    );
    if (uniqueNumbers.length === 0) {
      throw new Error('እባክዎ ቢያንስ 1 ቲኬት ቁጥር ይምረጡ');
    }

    const takenSet = new Set(round.tickets.map((t) => t.number));
    const alreadyTaken = uniqueNumbers.filter((n) => takenSet.has(n));
    if (alreadyTaken.length > 0) {
      throw new Error(`ቁጥር ${alreadyTaken.join(', ')} አስቀድሞ ተገዝቷል! እባክዎ ሌላ ቁጥር ይምረጡ።`);
    }

    // Load real user from Supabase
    const { data: user, error: userErr } = await supabase
      .from('users')
      .select('id, telegram_id, first_name, username, phone_number, main_balance')
      .eq('telegram_id', params.telegram_id)
      .maybeSingle();
    if (userErr || !user) {
      throw new Error('Account not found');
    }

    // Enforce per-user ticket limit (default 3)
    const maxPerUser = Math.max(1, Number(round.max_tickets_per_user || 3));
    const userExistingCount = round.tickets.filter(
      (t) => String(t.telegram_id) === String(params.telegram_id)
    ).length;
    if (userExistingCount + uniqueNumbers.length > maxPerUser) {
      const remaining = Math.max(0, maxPerUser - userExistingCount);
      throw new Error(
        `አንድ ተጫዋች ከፍተኛው ${maxPerUser} ቲኬት ብቻ መግዛት ይችላል! (ቀድሞ የገዙት: ${userExistingCount}፣ የቀረዎት: ${remaining})`
      );
    }

    // Require valid Ethiopian phone number
    let phone = user.phone_number ? formatCanonicalEthiopianPhone(user.phone_number) : null;
    if (!phone && params.phone_override) {
      const normalized = normalizeEthiopianPhone(params.phone_override);
      if (!normalized) {
        throw new Error('እባክዎ ትክክለኛ የኢትዮጵያ ስልክ ቁጥር ያስገቡ (ለምሳሌ 0996598686)');
      }
      phone = `+251${normalized}`;
      await supabase
        .from('users')
        .update({ phone_number: phone })
        .eq('id', user.id);
    }

    if (!phone) {
      throw new Error('PHONE_REQUIRED: እጣ ለመግዛት መጀመሪያ ስልክ ቁጥርዎን ማስገባት አለብዎት!');
    }

    const totalCost = Number((round.ticket_price * uniqueNumbers.length).toFixed(2));
    // Strictly deduct from MAIN balance (never bonus_balance!)
    const { newBalance } = await deductUserMainBalance(user.id, totalCost);

    const displayName = user.first_name || user.username || 'Player';
    const nowIso = new Date().toISOString();
    const boughtTickets: ItaTicket[] = uniqueNumbers.map((num) => ({
      number: num,
      user_id: user.id,
      telegram_id: String(user.telegram_id),
      name: displayName,
      phone: phone!,
      price: round.ticket_price,
      bought_at: nowIso,
    }));

    round.tickets.push(...boughtTickets);
    round.updated_at = nowIso;

    // Auto-transition to full when all tickets are sold & notify admins immediately!
    let becameFull = false;
    if (round.tickets.length >= round.total_tickets) {
      round.status = 'full';
      round.announcement =
        '🔥 ሁሉም የዕጣ ቲኬቶች ተሽጠው አልቀዋል! የዕጣ ማውጣት ሰዓት በቅርቡ ይገለጻል!';
      round.announced_at = nowIso;
      becameFull = true;
    }

    await writeRounds(rounds);

    if (becameFull) {
      notifyAdminsItaFull(round).catch(() => {});
    }

    return {
      success: true,
      new_balance: newBalance,
      bought_tickets: boughtTickets,
      round: sanitizeRoundForPublic(round),
    };
  });
}

// ── Admin API helpers ────────────────────────────────────────────────────────
export async function listItaRoundsAdmin() {
  const rounds = await readRounds(true);
  return {
    server_time: new Date().toISOString(),
    rounds: rounds.map(sanitizeRoundForAdmin),
  };
}

export async function createItaRoundAdmin(params: {
  title?: string;
  description?: string;
  ticket_price: number;
  total_tickets: number;
  max_tickets_per_user?: number;
  prize_1: number;
  prize_2?: number;
  prize_3?: number;
  preset_winner_1?: number | null;
  preset_winner_2?: number | null;
  preset_winner_3?: number | null;
  draw_interval_seconds?: number;
  draw_at?: string | null;
  announcement?: string | null;
  created_by: string;
}) {
  return withItaLock(async () => {
    const rounds = await readRounds(true);
    const hasActive = rounds.some((r) => ['open', 'full', 'scheduled', 'drawing'].includes(r.status));
    if (hasActive) {
      throw new Error('Currently an active Ita round exists. Complete or cancel it before creating a new one.');
    }

    const ticketPrice = Number(params.ticket_price);
    const totalTickets = Math.floor(Number(params.total_tickets));
    const maxPerUser = Math.max(1, Math.min(totalTickets, Math.floor(Number(params.max_tickets_per_user ?? 3))));
    const prize1 = Number(params.prize_1);
    const prize2 = Number(params.prize_2 || 0);
    const prize3 = Number(params.prize_3 || 0);
    const drawInterval = Math.max(5, Math.min(600, Math.floor(Number(params.draw_interval_seconds || 60))));

    if (!Number.isFinite(ticketPrice) || ticketPrice <= 0) {
      throw new Error('Ticket price must be greater than 0');
    }
    if (!Number.isFinite(totalTickets) || totalTickets < 3 || totalTickets > 200) {
      throw new Error('Total tickets must be between 3 and 200');
    }
    if (!Number.isFinite(prize1) || prize1 <= 0) {
      throw new Error('1st prize must be greater than 0');
    }

    const nowIso = new Date().toISOString();
    const roundNumber = rounds.length + 1;
    const round: ItaRound = {
      id: crypto.randomUUID(),
      title: (params.title || '').trim() || `ህዳሴ ዕጣ ${roundNumber}`,
      description: (params.description || '').trim() || undefined,
      ticket_price: ticketPrice,
      total_tickets: totalTickets,
      max_tickets_per_user: maxPerUser,
      prize_1: prize1,
      prize_2: prize2,
      prize_3: prize3,
      preset_winner_1: params.preset_winner_1 ? Math.floor(Number(params.preset_winner_1)) : null,
      preset_winner_2: params.preset_winner_2 ? Math.floor(Number(params.preset_winner_2)) : null,
      preset_winner_3: params.preset_winner_3 ? Math.floor(Number(params.preset_winner_3)) : null,
      status: 'open',
      tickets: [],
      winners: [],
      draw_at: params.draw_at || null,
      draw_started_at: null,
      draw_interval_seconds: drawInterval,
      next_reveal_at: null,
      announcement: (params.announcement || '').trim() || null,
      announced_at: params.announcement ? nowIso : null,
      created_by: params.created_by,
      created_at: nowIso,
      updated_at: nowIso,
      completed_at: null,
    };

    rounds.unshift(round);
    await writeRounds(rounds);
    return sanitizeRoundForAdmin(round);
  });
}

export async function scheduleItaDrawAdmin(
  roundId: string,
  drawAtIso: string | null,
  drawIntervalSeconds?: number,
  announcement?: string | null,
  maxTicketsPerUser?: number,
  presetWinners?: { w1?: number | null; w2?: number | null; w3?: number | null }
) {
  return withItaLock(async () => {
    const rounds = await readRounds(true);
    const round = rounds.find((r) => r.id === roundId);
    if (!round) throw new Error('Round not found');
    if (round.status === 'completed' || round.status === 'cancelled') {
      throw new Error('Round is already finished');
    }

    const nowIso = new Date().toISOString();
    let shouldBroadcastSchedule = false;
    if (presetWinners) {
      const sanitizeNum = (v?: number | null) => {
        if (v === null || v === undefined || String(v).trim() === '') return null;
        const n = Math.floor(Number(v));
        return Number.isFinite(n) && n >= 1 && n <= round.total_tickets ? n : null;
      };
      round.preset_winner_1 = sanitizeNum(presetWinners.w1);
      round.preset_winner_2 = sanitizeNum(presetWinners.w2);
      round.preset_winner_3 = sanitizeNum(presetWinners.w3);
    }
    if (maxTicketsPerUser !== undefined) {
      round.max_tickets_per_user = Math.max(
        1,
        Math.min(round.total_tickets, Math.floor(Number(maxTicketsPerUser) || 3))
      );
    }
    if (drawIntervalSeconds !== undefined) {
      round.draw_interval_seconds = Math.max(5, Math.min(600, Math.floor(Number(drawIntervalSeconds) || 60)));
    }
    if (drawAtIso) {
      round.draw_at = new Date(drawAtIso).toISOString();
      if (round.status === 'full' || round.status === 'open') {
        round.status = 'scheduled';
      }
      shouldBroadcastSchedule = true;
    } else if (round.status === 'scheduled') {
      round.draw_at = null;
      round.status = round.tickets.length >= round.total_tickets ? 'full' : 'open';
    }
    if (announcement !== undefined) {
      round.announcement = announcement ? announcement.trim() : null;
      round.announced_at = announcement ? nowIso : null;
    }
    round.updated_at = nowIso;
    await writeRounds(rounds);

    // Automatically notify Channel/Group + all Bot Users + Capacitor App Push!
    if (shouldBroadcastSchedule) {
      broadcastItaDrawScheduled(round).catch(() => {});
    }

    return sanitizeRoundForAdmin(round);
  });
}

export async function startItaDrawNowAdmin(roundId: string, drawIntervalSeconds?: number) {
  return withItaLock(async () => {
    const rounds = await readRounds(true);
    const round = rounds.find((r) => r.id === roundId);
    if (!round) throw new Error('Round not found');
    if (round.status === 'drawing' || round.status === 'completed' || round.status === 'cancelled') {
      throw new Error(`Cannot start draw when status is ${round.status}`);
    }
    if (drawIntervalSeconds !== undefined) {
      round.draw_interval_seconds = Math.max(5, Math.min(600, Math.floor(Number(drawIntervalSeconds) || 60)));
    }
    await beginDrawInternal(round);
    await writeRounds(rounds);
    return sanitizeRoundForPublic(round);
  });
}

export async function announceItaRoundAdmin(roundId: string, message: string) {
  return withItaLock(async () => {
    const rounds = await readRounds(true);
    const round = rounds.find((r) => r.id === roundId);
    if (!round) throw new Error('Round not found');
    const nowIso = new Date().toISOString();
    round.announcement = message.trim() || null;
    round.announced_at = message.trim() ? nowIso : null;
    round.updated_at = nowIso;
    await writeRounds(rounds);
    return sanitizeRoundForPublic(round);
  });
}

export async function cancelItaRoundAdmin(roundId: string) {
  return withItaLock(async () => {
    const rounds = await readRounds(true);
    const round = rounds.find((r) => r.id === roundId);
    if (!round) throw new Error('Round not found');
    if (round.status === 'completed' || round.status === 'cancelled') {
      throw new Error(`Cannot cancel round in status ${round.status}`);
    }

    // Refund all ticket buyers back to main balance
    const refundsByUser = new Map<string, number>();
    for (const ticket of round.tickets) {
      refundsByUser.set(ticket.user_id, (refundsByUser.get(ticket.user_id) || 0) + ticket.price);
    }
    for (const [userId, totalRefund] of refundsByUser.entries()) {
      await creditUserMainBalance(userId, totalRefund);
    }

    round.status = 'cancelled';
    round.pending_winners = undefined;
    round.next_reveal_at = null;
    round.announcement = 'ይህ እጣ ተሰርዟል። የተገዙ ቲኬቶች ገንዘብ ወደ ዋና ሂሳብ ተመልሷል።';
    round.announced_at = new Date().toISOString();
    round.updated_at = new Date().toISOString();
    await writeRounds(rounds);
    return sanitizeRoundForPublic(round);
  });
}

// ── Background scheduler (ticks every 1s for smooth real-time 1st/2nd/3rd reveals) ──
export function startItaDrawScheduler() {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(async () => {
    if (schedulerRunning) return;
    schedulerRunning = true;
    try {
      await withItaLock(async () => {
        const rounds = await readRounds(true);
        let dirty = false;
        const now = Date.now();

        for (const round of rounds) {
          // 1. Trigger scheduled draw when draw_at arrives
          if (
            round.status === 'scheduled' &&
            round.draw_at &&
            now >= new Date(round.draw_at).getTime()
          ) {
            if (round.tickets.length > 0) {
              await beginDrawInternal(round);
              dirty = true;
            }
          }

          // 2. Reveal next winner if due (1st -> interval -> 2nd -> interval -> 3rd)
          if (round.status === 'drawing') {
            const changed = await revealNextWinnerIfDue(round);
            if (changed) dirty = true;
          }
        }

        if (dirty) {
          await writeRounds(rounds);
        }
      });
    } catch (err) {
      console.error('Ita scheduler tick error:', err);
    } finally {
      schedulerRunning = false;
    }
  }, 1000);
}
