import { Router, Response, NextFunction } from 'express';
import { AuthRequest, validateTelegramAuth } from '../middleware/auth';
import { supabase } from '../services/supabase';
import { getTimeFilterRangeIso } from './admin';

const router = Router();
router.use(validateTelegramAuth);

const requireAdmin = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const telegramId = req.telegramUser!.id.toString();
  const { data } = await supabase
    .from('users')
    .select('role')
    .eq('telegram_id', telegramId)
    .maybeSingle();

  if (!data || data.role !== 'admin') {
    res.status(403).json({ error: 'Admin access only' });
    return;
  }
  next();
};

const VALID_PLATFORMS = ['facebook', 'tiktok', 'telegram', 'youtube', 'instagram', 'other'] as const;

function normalizeSocialPeriod(period?: string): string {
  const p = (period || 'today').toLowerCase();
  if (p === '7d') return 'week';
  if (p === '30d') return 'month';
  return p;
}

/**
 * Fetch period-scoped games played & total stake per telegram_id from bingo_players.
 * Used whenever a bounded time window is selected (today, yesterday, 7d, 30d, etc.).
 */
async function fetchPeriodPlaysByTg(
  tgIds: string[],
  timeRange: { from: string | null; to: string | null }
): Promise<Record<string, { games: number; wagered: number }>> {
  const result: Record<string, { games: number; wagered: number }> = {};
  if (tgIds.length === 0) return result;

  for (let i = 0; i < tgIds.length; i += 400) {
    const chunk = tgIds.slice(i, i + 400);
    let q = supabase
      .from('bingo_players')
      .select('telegram_id, bingo_games(stake, status)')
      .in('telegram_id', chunk);

    if (timeRange.from) q = q.gte('created_at', timeRange.from);
    if (timeRange.to) q = q.lt('created_at', timeRange.to);

    const { data: plays } = await q;
    for (const p of plays || []) {
      const bg: any = (p as any).bingo_games;
      if (bg && bg.status === 'cancelled') continue;
      const tid = p.telegram_id;
      if (!tid) continue;
      if (!result[tid]) result[tid] = { games: 0, wagered: 0 };
      result[tid].games += 1;
      result[tid].wagered += Number(bg?.stake || 0);
    }
  }

  return result;
}

/**
 * Fetch approved deposits grouped by telegram_id within an optional EAT time range.
 */
async function fetchDepositsByTg(
  tgIds: string[],
  timeRange: { from: string | null; to: string | null }
): Promise<Record<string, { amount: number; count: number; last_at: string | null }>> {
  const result: Record<string, { amount: number; count: number; last_at: string | null }> = {};
  if (tgIds.length === 0) return result;

  for (let i = 0; i < tgIds.length; i += 400) {
    const chunk = tgIds.slice(i, i + 400);
    let q = supabase
      .from('deposits')
      .select('telegram_id, amount, created_at')
      .in('telegram_id', chunk)
      .eq('status', 'approved')
      .order('created_at', { ascending: false });

    if (timeRange.from) q = q.gte('created_at', timeRange.from);
    if (timeRange.to) q = q.lt('created_at', timeRange.to);

    const { data: deps } = await q;
    for (const d of deps || []) {
      const tid = d.telegram_id;
      if (!tid) continue;
      if (!result[tid]) {
        result[tid] = { amount: 0, count: 0, last_at: d.created_at };
      }
      result[tid].amount += Number(d.amount || 0);
      result[tid].count += 1;
    }
  }

  return result;
}

function isInTimeRange(iso: string | null | undefined, timeRange: { from: string | null; to: string | null }): boolean {
  if (!timeRange.from && !timeRange.to) return true;
  if (!iso) return false;
  if (timeRange.from && iso < timeRange.from) return false;
  if (timeRange.to && iso >= timeRange.to) return false;
  return true;
}

// ── GET /api/admin/social-media/campaigns ─────────────────────────────────────
router.get('/campaigns', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const rawPeriod = String(req.query.period || 'today');
    const normalizedPeriod = normalizeSocialPeriod(rawPeriod);
    const timeRange = getTimeFilterRangeIso(normalizedPeriod);
    const isPeriodFiltered = Boolean(timeRange.from || timeRange.to);
    const botUsername = process.env.BOT_USERNAME || process.env.VITE_BOT_USERNAME || 'hdasebingo_bot';

    const { data: campaigns, error: campErr } = await supabase
      .from('social_media_campaigns')
      .select('*')
      .order('code', { ascending: true });

    if (campErr) {
      if (campErr.message?.includes('does not exist') || campErr.code === '42P01') {
        res.json({
          migration_required: true,
          bot_username: botUsername,
          campaigns: [],
          summary: {
            total_campaigns: 0,
            total_clicks: 0,
            total_started: 0,
            total_deposited_users: 0,
            total_deposit_count: 0,
            total_deposit_amount: 0,
            total_played_users: 0,
            total_wagered: 0,
          },
        });
        return;
      }
      res.status(500).json({ error: campErr.message });
      return;
    }

    const list = campaigns || [];

    // Fetch all users attributed to any social campaign
    let attributedUsers: any[] = [];
    const { data: uRows, error: uErr } = await supabase
      .from('users')
      .select('id, telegram_id, first_name, username, social_campaign_code, total_games, total_wagered, created_at')
      .not('social_campaign_code', 'is', null);

    if (!uErr && uRows) {
      attributedUsers = uRows;
    } else if (uErr && uErr.message?.includes('total_wagered')) {
      const fb = await supabase
        .from('users')
        .select('id, telegram_id, first_name, username, social_campaign_code, total_games, created_at')
        .not('social_campaign_code', 'is', null);
      attributedUsers = fb.data || [];
    }

    const allTgIds = attributedUsers.map(u => u.telegram_id).filter(Boolean);
    const [depositsByTg, playsByTg] = await Promise.all([
      fetchDepositsByTg(allTgIds, timeRange),
      isPeriodFiltered ? fetchPeriodPlaysByTg(allTgIds, timeRange) : Promise.resolve(null),
    ]);

    const summary = {
      total_campaigns: list.length,
      total_clicks: 0,
      total_started: 0,
      total_deposited_users: 0,
      total_deposit_count: 0,
      total_deposit_amount: 0,
      total_played_users: 0,
      total_wagered: 0,
    };

    const enriched = list.map((c: any) => {
      const campUsersAll = attributedUsers.filter(u => Number(u.social_campaign_code) === Number(c.code));
      const campUsersPeriod = isPeriodFiltered
        ? campUsersAll.filter(u => isInTimeRange(u.created_at, timeRange))
        : campUsersAll;

      let depositedUsers = 0;
      let depositCount = 0;
      let totalDepositAmount = 0;
      let playedUsers = 0;
      let depositedAndPlayedUsers = 0;
      let totalGamesPlayed = 0;
      let totalWagered = 0;

      for (const u of campUsersAll) {
        const depStat = depositsByTg[u.telegram_id];
        const hasDeposited = Boolean(depStat && depStat.count > 0);
        const gamesCount = playsByTg
          ? (playsByTg[u.telegram_id]?.games || 0)
          : Number(u.total_games || 0);
        const wageredAmt = playsByTg
          ? (playsByTg[u.telegram_id]?.wagered || 0)
          : Number(u.total_wagered || 0);
        const hasPlayed = gamesCount > 0 || wageredAmt > 0;

        if (hasDeposited && depStat) {
          depositedUsers += 1;
          depositCount += depStat.count;
          totalDepositAmount += depStat.amount;
        }
        if (hasPlayed) {
          playedUsers += 1;
          totalGamesPlayed += gamesCount;
          totalWagered += wageredAmt;
        }
        if (hasDeposited && hasPlayed) {
          depositedAndPlayedUsers += 1;
        }
      }

      const startedUsers = campUsersPeriod.length;
      const allTimeStarted = campUsersAll.length;
      const clicksCount = Math.max(Number(c.clicks_count || 0), allTimeStarted);
      const baseStarted = isPeriodFiltered ? Math.max(startedUsers, depositedUsers) : allTimeStarted;
      const conversionRate = baseStarted > 0 ? Math.min(100, Math.round((depositedUsers / baseStarted) * 100)) : 0;

      summary.total_clicks += clicksCount;
      summary.total_started += startedUsers;
      summary.total_deposited_users += depositedUsers;
      summary.total_deposit_count += depositCount;
      summary.total_deposit_amount += totalDepositAmount;
      summary.total_played_users += playedUsers;
      summary.total_wagered += totalWagered;

      return {
        ...c,
        code: Number(c.code),
        clicks_count: clicksCount,
        bot_link: `https://t.me/${botUsername}?start=${c.code}`,
        short_tag: `=${c.code}`,
        started_users: startedUsers,
        all_time_started: allTimeStarted,
        deposited_users: depositedUsers,
        deposit_count: depositCount,
        total_deposit_amount: Number(totalDepositAmount.toFixed(2)),
        played_users: playedUsers,
        deposited_and_played_users: depositedAndPlayedUsers,
        total_games_played: totalGamesPlayed,
        total_wagered: Number(totalWagered.toFixed(2)),
        conversion_rate: conversionRate,
      };
    });

    summary.total_deposit_amount = Number(summary.total_deposit_amount.toFixed(2));
    summary.total_wagered = Number(summary.total_wagered.toFixed(2));

    res.json({
      bot_username: botUsername,
      period: rawPeriod,
      time_range: timeRange,
      campaigns: enriched,
      summary,
    });
  } catch (err: any) {
    console.error('GET /admin/social-media/campaigns error:', err);
    res.status(500).json({ error: err.message || 'Server error' });
  }
});

// ── GET /api/admin/social-media/campaigns/:code/users ─────────────────────────
router.get('/campaigns/:code/users', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const codeNum = parseInt(req.params.code, 10);
    if (!codeNum || codeNum < 1) {
      res.status(400).json({ error: 'Invalid campaign code' });
      return;
    }

    const rawPeriod = String(req.query.period || 'today');
    const normalizedPeriod = normalizeSocialPeriod(rawPeriod);
    const timeRange = getTimeFilterRangeIso(normalizedPeriod);
    const isPeriodFiltered = Boolean(timeRange.from || timeRange.to);

    let { data: usersRaw, error: uErr } = await supabase
      .from('users')
      .select('id, telegram_id, first_name, username, main_balance, total_games, total_wins, total_wagered, created_at')
      .eq('social_campaign_code', codeNum)
      .order('created_at', { ascending: false })
      .limit(500);

    if (uErr && uErr.message?.includes('total_wagered')) {
      const fb = await supabase
        .from('users')
        .select('id, telegram_id, first_name, username, main_balance, total_games, total_wins, created_at')
        .eq('social_campaign_code', codeNum)
        .order('created_at', { ascending: false })
        .limit(500);
      usersRaw = fb.data as any;
      uErr = fb.error;
    }

    if (uErr) {
      res.status(500).json({ error: uErr.message });
      return;
    }

    const allUsers = usersRaw || [];
    const tgIds = allUsers.map(u => u.telegram_id).filter(Boolean);
    const [depMap, playsMap] = await Promise.all([
      fetchDepositsByTg(tgIds, timeRange),
      isPeriodFiltered ? fetchPeriodPlaysByTg(tgIds, timeRange) : Promise.resolve(null),
    ]);

    const enriched = allUsers
      .map((u: any) => {
        const dep = depMap[u.telegram_id];
        const depositAmount = Number((dep?.amount || 0).toFixed(2));
        const depositCount = dep?.count || 0;
        const gamesCount = playsMap ? (playsMap[u.telegram_id]?.games || 0) : Number(u.total_games || 0);
        const wageredAmt = playsMap ? (playsMap[u.telegram_id]?.wagered || 0) : Number(u.total_wagered || 0);
        const joinedInPeriod = isInTimeRange(u.created_at, timeRange);

        return {
          ...u,
          deposit_amount: depositAmount,
          deposit_count: depositCount,
          last_deposit_at: dep?.last_at || null,
          total_games: gamesCount,
          total_wagered: Number(wageredAmt.toFixed(2)),
          main_balance: Number(u.main_balance || 0),
          joined_in_period: joinedInPeriod,
        };
      })
      // In a period view, include users who joined, deposited, or played in that period
      .filter((u: any) =>
        !isPeriodFiltered || u.joined_in_period || u.deposit_count > 0 || u.total_games > 0
      );

    res.json({ code: codeNum, period: rawPeriod, users: enriched });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Server error' });
  }
});

// ── POST /api/admin/social-media/campaigns ────────────────────────────────────
router.post('/campaigns', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { name, platform = 'facebook', promoter_name = '' } = req.body || {};
    const cleanName = String(name || '').trim();
    if (!cleanName) {
      res.status(400).json({ error: 'Campaign / Promoter name is required' });
      return;
    }

    const safePlatform = VALID_PLATFORMS.includes(platform) ? platform : 'other';

    // Determine next sequential code (1, 2, 3, ...)
    const { data: latestRow } = await supabase
      .from('social_media_campaigns')
      .select('code')
      .order('code', { ascending: false })
      .limit(1)
      .maybeSingle();

    const nextCode = latestRow?.code ? Number(latestRow.code) + 1 : 1;
    const botUsername = process.env.BOT_USERNAME || process.env.VITE_BOT_USERNAME || 'hdasebingo_bot';

    const { data: created, error: insErr } = await supabase
      .from('social_media_campaigns')
      .insert({
        code: nextCode,
        name: cleanName,
        platform: safePlatform,
        promoter_name: String(promoter_name || '').trim() || null,
        created_by: req.telegramUser!.id.toString(),
      })
      .select()
      .single();

    if (insErr) {
      res.status(500).json({ error: insErr.message });
      return;
    }

    res.json({
      success: true,
      campaign: {
        ...created,
        bot_link: `https://t.me/${botUsername}?start=${created.code}`,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to create campaign' });
  }
});

// ── PUT /api/admin/social-media/campaigns/:id ─────────────────────────────────
router.put('/campaigns/:id', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { name, platform, promoter_name, is_active } = req.body || {};
    const updates: any = { updated_at: new Date().toISOString() };

    if (name !== undefined) {
      const cleanName = String(name).trim();
      if (!cleanName) {
        res.status(400).json({ error: 'Name cannot be empty' });
        return;
      }
      updates.name = cleanName;
    }
    if (platform !== undefined) {
      updates.platform = VALID_PLATFORMS.includes(platform) ? platform : 'other';
    }
    if (promoter_name !== undefined) {
      updates.promoter_name = String(promoter_name || '').trim() || null;
    }
    if (is_active !== undefined) {
      updates.is_active = Boolean(is_active);
    }

    const { data: updated, error } = await supabase
      .from('social_media_campaigns')
      .update(updates)
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json({ success: true, campaign: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── DELETE /api/admin/social-media/campaigns/:id ──────────────────────────────
router.delete('/campaigns/:id', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { error } = await supabase
      .from('social_media_campaigns')
      .delete()
      .eq('id', req.params.id);

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
