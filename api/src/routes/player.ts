import { Router } from 'express';
import { AuthRequest, validateTelegramAuth, verifyPwaToken } from '../middleware/auth';
import { supabase } from '../services/supabase';
import { uploadToR2 } from '../services/r2';
import { engine, DEFAULT_ROOM_STAKES } from '../services/BingoEngine';
import { getPendingRewardForUser, claimLoyaltyReward } from '../services/loyaltyService';
import { fetchAllPaginatedRows } from '../services/financialAuditService';

const router = Router();

router.get('/profile', validateTelegramAuth, async (req: AuthRequest, res) => {
  const { data } = await supabase.from('users').select('*').eq('telegram_id', req.telegramUser!.id.toString()).single();
  if (!data) { res.status(404).json({ error: 'Player not found' }); return; }
  res.json({ player: data });
});

// GET /player/balance — ultra-fast real-time balance check for miniapp & PWA
router.get('/balance', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const { data: user, error } = await supabase
      .from('users')
      .select('id, telegram_id, main_balance, bonus_balance, status')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (error || !user) {
      res.status(404).json({ error: 'Player not found' });
      return;
    }

    res.json({
      main_balance: Number(user.main_balance || 0),
      bonus_balance: Number(user.bonus_balance || 0),
      status: user.status || 'active',
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /player/resolve-invite — resolve inviter telegram_id or UUID to get their room_id
router.get('/resolve-invite', async (req, res) => {
  try {
    const rawRef = (req.query.ref as string || '').replace('ref_', '').trim();
    if (!rawRef) {
      return res.json({ room_id: null, inviter_id: null });
    }

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawRef);
    const { data: inviterUser } = await (isUuid
      ? supabase.from('users').select('id, telegram_id, room_id, first_name, role').eq('id', rawRef).maybeSingle()
      : supabase.from('users').select('id, telegram_id, room_id, first_name, role').eq('telegram_id', rawRef).maybeSingle()
    );

    if (inviterUser?.role === 'inviter') {
      return res.json({
        room_id: 'd7c9114a-e112-426f-8f9b-13c00050279c',
        inviter_id: inviterUser.id,
        inviter_name: inviterUser.first_name,
      });
    }

    if (inviterUser?.role !== 'inviter' && inviterUser?.room_id) {
      return res.json({
        room_id: inviterUser.room_id,
        inviter_id: inviterUser.id,
        inviter_name: inviterUser.first_name,
      });
    }

    // Fallback to default HDASE room if inviter has no room_id
    const { data: defRoom } = await supabase
      .from('rooms')
      .select('id, room_name')
      .ilike('room_name', '%hdase%')
      .limit(1)
      .maybeSingle();

    res.json({
      room_id: defRoom?.id || null,
      inviter_id: inviterUser?.id || null,
      inviter_name: inviterUser?.first_name || null,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /player/manifest — dynamic PWA Web Manifest with room and inviter pre-baked
router.get(['/manifest', '/manifest.json', '/manifest.webmanifest'], async (req, res) => {
  try {
    const rawRoom = (req.query.room as string || '').replace('room_', '').trim();
    const rawRef = (req.query.ref as string || '').replace('ref_', '').trim();

    let roomName = '';
    if (rawRoom) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawRoom);
      const { data: rData } = await (isUuid
        ? supabase.from('rooms').select('room_name').eq('id', rawRoom).maybeSingle()
        : supabase.from('rooms').select('room_name').ilike('room_name', `%${rawRoom}%`).limit(1).maybeSingle()
      );
      if (rData?.room_name) roomName = rData.room_name;
    }

    let startUrl = '/?source=pwa';
    if (rawRoom) {
      startUrl += `&room=${encodeURIComponent(rawRoom)}`;
      if (rawRef) startUrl += `&ref=${encodeURIComponent(rawRef)}`;
    } else if (rawRef) {
      startUrl += `&ref=${encodeURIComponent(rawRef)}`;
    }

    const appName = roomName ? `Hdase Bingo • ${roomName}` : 'Hdase Bingo • ሕዳሴ ቢንጎ';
    const appShortName = roomName ? `${roomName} Bingo` : 'Hdase Bingo';

    const manifest = {
      id: '/',
      name: 'Hdase Bingo • ሕዳሴ ቢንጎ',
      short_name: 'Hdase Bingo',
      description: 'የሕዳሴ ቢንጎ መድረክ - Official Ethiopian Online Bingo. Play live games, win real cash and enjoy instant payouts!',
      start_url: startUrl,
      scope: '/',
      display: 'standalone',
      display_override: [
        'window-controls-overlay',
        'standalone',
        'minimal-ui'
      ],
      orientation: 'portrait',
      background_color: '#ffffff',
      theme_color: '#f59e0b',
      lang: 'am',
      dir: 'ltr',
      categories: ['games', 'entertainment', 'sports'],
      icons: [
        { src: '/favicon-16x16.png', sizes: '16x16', type: 'image/png', purpose: 'any' },
        { src: '/favicon-32x32.png', sizes: '32x32', type: 'image/png', purpose: 'any' },
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
      ]
    };

    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json(manifest);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/player/invited — returns all users invited by the current user
router.get('/invited', validateTelegramAuth, async (req: AuthRequest, res) => {
  const telegramId = req.telegramUser!.id.toString();

  // Fetch all users who have this user as their inviter (UUID or telegram_id)
  const { data: curUser } = await supabase.from('users').select('id').eq('telegram_id', telegramId).maybeSingle();
  let invitedQuery = supabase.from('users').select('telegram_id, first_name, username, created_at');
  if (curUser?.id) {
    invitedQuery = invitedQuery.or(`inviter_id.eq.${curUser.id},inviter_id.eq.${telegramId}`);
  } else {
    invitedQuery = invitedQuery.eq('inviter_id', telegramId);
  }
  const { data: invitedUsers, error } = await invitedQuery.order('created_at', { ascending: false });

  if (error) { res.status(500).json({ error: error.message }); return; }
  if (!invitedUsers || invitedUsers.length === 0) {
    res.json({ invited: [], total_earned: 0 });
    return;
  }

  // Fetch real invite reward % from settings
  const { data: invSetting } = await supabase
    .from('settings')
    .select('value')
    .eq('key', 'invitation_reward_pct')
    .maybeSingle();
  const invPct = invSetting ? parseFloat(invSetting.value) : 10;
  const rewardRate = (!isNaN(invPct) && invPct >= 0) ? invPct / 100 : 0.10;

  // For each invited user, check if they made a first approved deposit and calculate reward
  const invitedWithRewards = await Promise.all(
    invitedUsers.map(async (u: any) => {
      const { data: firstDeposit } = await supabase
        .from('deposits')
        .select('amount, created_at')
        .eq('telegram_id', u.telegram_id)
        .eq('status', 'approved')
        .order('created_at', { ascending: true })
        .limit(1)
        .single();

      const rewardEarned = firstDeposit ? firstDeposit.amount * rewardRate : 0;
      return {
        telegram_id: u.telegram_id,
        first_name: u.first_name,
        username: u.username,
        joined_at: u.created_at,
        has_deposited: !!firstDeposit,
        first_deposit_amount: firstDeposit?.amount || 0,
        first_deposit_date: firstDeposit?.created_at || null,
        reward_earned: rewardEarned,
      };
    })
  );

  const total_earned = invitedWithRewards.reduce((sum, u) => sum + u.reward_earned, 0);
  res.json({ invited: invitedWithRewards, total_earned });
});
// Fetch support contact and channel link from settings (fallback to real admin username)
router.get('/support-contact', async (_req, res) => {
  try {
    const { data: allSettings } = await supabase.from('settings').select('key, value');
    const getSetting = (k: string, def: string) => {
      const row = allSettings?.find(s => s.key === k);
      return row ? row.value : def;
    };

    let username = (getSetting('support_username', '') || '').trim().replace('@', '');

    // If support_username is not customized, dynamically track the actual admin user from the database
    if (!username || username === 'hdasebingo_admin' || username === 'adwabingo_admin') {
      const { data: adminUser } = await supabase
        .from('users')
        .select('username')
        .eq('role', 'admin')
        .not('username', 'is', null)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();

      if (adminUser?.username) {
        username = adminUser.username.replace('@', '');
      }
    }

    if (!username) {
      username = 'Mosque_Dona';
    }

    let ethPhone = getSetting('support_phone_eth', '+251996598686');
    if ((ethPhone.startsWith('09') || ethPhone.startsWith('07')) && ethPhone.length === 10) {
      ethPhone = '+251' + ethPhone.slice(1);
    }

    // Query active home popup video (if enabled)
    let homePopupVideo: any = null;
    try {
      const popupEnabledSetting = getSetting('home_popup_video_enabled', 'true');
      if (popupEnabledSetting !== 'false') {
        const specificVideoId = getSetting('home_popup_video_id', '');
        const specificViews = parseInt(getSetting('home_popup_video_views', '1'), 10) || 1;

        if (specificVideoId) {
          const { data: v } = await supabase
            .from('support_videos')
            .select('*')
            .eq('id', specificVideoId)
            .eq('is_active', true)
            .maybeSingle();

          if (v && v.video_url && (v.show_on_home === undefined || v.show_on_home === true)) {
            homePopupVideo = {
              id: v.id,
              title: v.title,
              description: v.description,
              video_url: v.video_url,
              thumbnail_url: v.thumbnail_url,
              max_views: typeof v.popup_max_views === 'number' ? v.popup_max_views : specificViews,
            };
          }
        }

        // If no specific video found via settings, fallback to latest active 'how_to_use' video
        if (!homePopupVideo) {
          const { data: v } = await supabase
            .from('support_videos')
            .select('*')
            .eq('category', 'how_to_use')
            .eq('is_active', true)
            .order('sort_order', { ascending: true })
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

          if (v && v.video_url && (v.show_on_home === undefined || v.show_on_home === true)) {
            homePopupVideo = {
              id: v.id,
              title: v.title,
              description: v.description,
              video_url: v.video_url,
              thumbnail_url: v.thumbnail_url,
              max_views: typeof v.popup_max_views === 'number' ? v.popup_max_views : 1,
            };
          }
        }
      }
    } catch {
      // Safe fallback if support_videos query fails
    }

    res.json({
      username,
      channel: getSetting('channel_link', 'https://t.me/HdasebingoG'),
      announcement_message: getSetting('announcement_message', ''),
      announcement_max_views: parseInt(getSetting('announcement_max_views', '2'), 10),
      support_phone_usa: getSetting('support_phone_usa', ''),
      support_phone_eth: ethPhone,
      home_popup_video: homePopupVideo,
    });
  } catch {
    res.json({
      username: 'Mosque_Dona',
      channel: 'https://t.me/HdasebingoG',
      announcement_message: '',
      announcement_max_views: 2,
      home_popup_video: null,
    });
  }
});

// GET /api/player/public-settings — unauthenticated, returns public-facing reward percentages
router.get('/public-settings', async (_req, res) => {
  try {
    const { data } = await supabase.from('settings').select('key, value').in('key', [
      'invitation_reward_pct',
      'welcome_bonus_amount',
      'first_deposit_bonus_pct',
      'weekend_bonus_pct',
      'weekend_bonus_enabled',
    ]);
    const map: Record<string, string> = {};
    (data || []).forEach((row: any) => { map[row.key] = row.value; });
    res.json({
      invitation_reward_pct: parseFloat(map['invitation_reward_pct'] ?? '10'),
      welcome_bonus_amount: parseFloat(map['welcome_bonus_amount'] ?? '0'),
      first_deposit_bonus_pct: parseFloat(map['first_deposit_bonus_pct'] ?? '7'),
      weekend_bonus_pct: parseFloat(map['weekend_bonus_pct'] ?? '10'),
      weekend_bonus_enabled: map['weekend_bonus_enabled'] === 'true',
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/player/transfer/lookup — verify recipient before showing confirmation
router.get('/transfer/lookup', validateTelegramAuth, async (req: AuthRequest, res) => {
  const senderTelegramId = req.telegramUser!.id.toString();
  const recipient_id = (req.query.recipient_id as string || '').trim();
  if (!recipient_id) {
    res.status(400).json({ error: 'Recipient Telegram ID is required.' });
    return;
  }
  if (recipient_id === senderTelegramId) {
    res.status(400).json({ error: 'You cannot transfer to yourself.' });
    return;
  }
  const { data: recipient, error } = await supabase
    .from('users')
    .select('telegram_id, first_name, username')
    .eq('telegram_id', recipient_id)
    .maybeSingle();

  if (error || !recipient) {
    res.status(404).json({ error: 'Recipient not found. Please check the Telegram ID.' });
    return;
  }

  res.json({
    recipient_telegram_id: recipient.telegram_id,
    first_name: recipient.first_name || 'User',
    username: recipient.username || '',
  });
});

// POST /api/player/transfer — transfer main_balance between users
router.post('/transfer', validateTelegramAuth, async (req: AuthRequest, res) => {
  const senderTelegramId = req.telegramUser!.id.toString();
  const { recipient_telegram_id, amount } = req.body;

  if (!recipient_telegram_id || !amount || Number(amount) <= 0) {
    res.status(400).json({ error: 'Recipient Telegram ID and a valid amount are required.' });
    return;
  }

  if (recipient_telegram_id === senderTelegramId) {
    res.status(400).json({ error: 'You cannot transfer to yourself.' });
    return;
  }

  const transferAmount = Number(amount);

  // Fetch sender balance
  const { data: sender } = await supabase
    .from('users')
    .select('main_balance, first_name, username')
    .eq('telegram_id', senderTelegramId)
    .single();

  if (!sender) { res.status(404).json({ error: 'Sender not found.' }); return; }
  if (sender.main_balance < transferAmount) {
    res.status(400).json({ error: `Insufficient main balance. You have ${sender.main_balance} ETB.` });
    return;
  }

  // Fetch recipient
  const { data: recipient } = await supabase
    .from('users')
    .select('main_balance, first_name, username')
    .eq('telegram_id', recipient_telegram_id)
    .single();

  if (!recipient) {
    res.status(404).json({ error: 'Recipient not found. Make sure the Telegram ID is correct.' });
    return;
  }

  // Deduct from sender
  const { error: senderErr } = await supabase
    .from('users')
    .update({ main_balance: sender.main_balance - transferAmount })
    .eq('telegram_id', senderTelegramId)
    .gte('main_balance', transferAmount);

  if (senderErr) { res.status(500).json({ error: 'Failed to deduct balance. Please try again.' }); return; }

  // Add to recipient
  const { error: recipientErr } = await supabase
    .from('users')
    .update({ main_balance: recipient.main_balance + transferAmount })
    .eq('telegram_id', recipient_telegram_id);

  if (recipientErr) {
    // Rollback sender
    await supabase.from('users').update({ main_balance: sender.main_balance }).eq('telegram_id', senderTelegramId);
    res.status(500).json({ error: 'Failed to credit recipient. Transfer rolled back.' }); return;
  }

  // Notify recipient and sender via Telegram bot
  try {
    const botToken = process.env.BOT_TOKEN;
    const safeSender = (sender.username || sender.first_name || 'Someone').replace(/[_*[\]]/g, '\\$&');
    const safeRecipient = (recipient.username || recipient.first_name || 'User').replace(/[_*[\]]/g, '\\$&');
    
    if (botToken) {
      // Notify Recipient
      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: recipient_telegram_id,
          text: `💸 *You received a transfer!*\n\n👤 From: @${safeSender}\n💰 Amount: *${transferAmount.toLocaleString('en-US')} ETB*\n\n✅ Added to your Main Balance.`,
          parse_mode: 'Markdown'
        })
      });

      // Notify Sender
      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: senderTelegramId,
          text: `📤 *Transfer Sent Successfully!*\n\n👤 To: @${safeRecipient}\n💰 Amount: *${transferAmount.toLocaleString('en-US')} ETB*\n\n✅ Deducted from your Main Balance.`,
          parse_mode: 'Markdown'
        })
      });
    }
  } catch (e) { console.error('Notify error:', e); }

  res.json({
    success: true,
    recipient_name: recipient.first_name || recipient.username || 'User',
    amount: transferAmount,
    new_balance: Number((sender.main_balance - transferAmount).toFixed(2))
  });
});


router.get('/audit', validateTelegramAuth, async (req: AuthRequest, res) => {
  const telegramId = req.telegramUser!.id.toString();
  try {
    const txList: any[] = [];
    
    // 1. Get settings for percentages
    const { data: allSettings } = await supabase.from('settings').select('key, value');
    const getSetting = (key: string, def: string) => {
      const row = allSettings?.find(s => s.key === key);
      return row ? row.value : def;
    };
    const depPct = parseFloat(getSetting('first_deposit_bonus_pct', '7')) / 100;
    const secondDepPct = parseFloat(getSetting('second_deposit_bonus_pct', '3')) / 100;
    const invPct = parseFloat(getSetting('invitation_reward_pct', '10')) / 100;

    // 2. Fetch Deposits
    const { data: deposits } = await supabase.from('deposits').select('*').eq('telegram_id', telegramId).order('created_at', { ascending: true });
    let approvedCount = 0;
    (deposits || []).forEach((d: any) => {
      txList.push({ id: d.id, type: 'deposit', amount: d.amount, status: d.status, created_at: d.created_at, note: d.payment_method });
      
      if (d.status === 'approved') {
        approvedCount++;
        if (approvedCount === 1 && depPct > 0) {
          const bAmount = d.amount * depPct;
          txList.push({ id: d.id + '_db1', type: 'deposit_bonus', amount: bAmount, status: 'approved', created_at: d.created_at, note: '1st Deposit Bonus' });
        } else if (approvedCount === 2 && secondDepPct > 0) {
          const bAmount = d.amount * secondDepPct;
          txList.push({ id: d.id + '_db2', type: 'second_deposit_bonus', amount: bAmount, status: 'approved', created_at: d.created_at, note: '2nd Deposit Bonus' });
        }
      }
    });

    // 3. Fetch Withdrawals
    const { data: withdrawals } = await supabase.from('withdrawals').select('*').eq('telegram_id', telegramId);
    (withdrawals || []).forEach((w: any) => {
      txList.push({ id: w.id, type: 'withdrawal', amount: w.amount, status: w.status, created_at: w.created_at, note: w.withdrawal_method });
    });

    // 4. Fetch Bingo Wins
    const { data: wins } = await supabase.from('bingo_games').select('*').eq('winner_telegram_id', telegramId).eq('status', 'finished');
    (wins || []).forEach((g: any) => {
      const wType = g.win_type || 'normal';
      let typeLabel = 'game_win';
      if (wType === 'jackpot_8') typeLabel = 'jackpot_8';
      if (wType === 'jackpot_10') typeLabel = 'jackpot_10';
      
      txList.push({ id: 'win_' + g.id, type: typeLabel, amount: g.winner_prize, status: 'approved', created_at: g.finished_at, note: 'Game #' + g.id });
    });

    // 5. Fetch Bingo Stakes (Games Played)
    const { data: plays } = await supabase.from('bingo_players').select('created_at, game_id, bingo_games(stake, status)').eq('telegram_id', telegramId);
    (plays || []).forEach((p: any) => {
      if (p.bingo_games) {
        // Only count if game actually finished (stake was taken and not refunded)
        // Wait, stake is taken on join. Refunded if cancelled. Let's just say "stake" for all plays.
        // Actually, if cancelled, it's refunded. So let's only show completed/active games stakes.
        if (p.bingo_games.status !== 'cancelled') {
           const gId = p.game_id ? p.game_id.replace(/-/g, '').substring(0, 8).toUpperCase() : '';
           txList.push({ id: 'play_' + p.game_id + '_' + Math.random(), type: 'game_stake', amount: p.bingo_games.stake, status: 'approved', created_at: p.created_at, note: 'Game #' + gId });
        }
      }
    });

    // 6. Fetch Invitation Rewards
    const { data: curUserStatement } = await supabase.from('users').select('id').eq('telegram_id', telegramId).maybeSingle();
    let invQ = supabase.from('users').select('telegram_id, username');
    if (curUserStatement?.id) {
      invQ = invQ.or(`inviter_id.eq.${curUserStatement.id},inviter_id.eq.${telegramId}`);
    } else {
      invQ = invQ.eq('inviter_id', telegramId);
    }
    const { data: invited } = await invQ;
    if (invited && invited.length > 0) {
      const invitedIds = invited.map((u: any) => u.telegram_id);
      const { data: theirDeps } = await supabase.from('deposits').select('telegram_id, amount, status, created_at').in('telegram_id', invitedIds).eq('status', 'approved').order('created_at', { ascending: true });
      
      const countedFirstDep = new Set();
      (theirDeps || []).forEach((d: any) => {
        if (!countedFirstDep.has(d.telegram_id)) {
          countedFirstDep.add(d.telegram_id);
          const iAmount = d.amount * invPct;
          if (iAmount > 0) {
            const uInfo = invited.find((u: any) => u.telegram_id === d.telegram_id);
            txList.push({ id: 'inv_' + d.telegram_id, type: 'invitation_reward', amount: iAmount, status: 'approved', created_at: d.created_at, note: 'Invited @' + (uInfo?.username || 'user') });
          }
        }
      });
    }

    txList.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    res.json({ transactions: txList });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Helper to safely extract user from initData or PWA token without failing if unauthenticated
function extractTelegramUser(req: any) {
  const initData = req.headers['x-telegram-init-data'] as string;
  if (initData) {
    try {
      const params = new URLSearchParams(initData);
      const userData = params.get('user');
      if (userData) return JSON.parse(decodeURIComponent(userData));
    } catch {}
  }
  let pwaToken = req.headers['x-pwa-auth'] as string;
  if (!pwaToken && req.headers['authorization']) {
    const authHeader = req.headers['authorization'] as string;
    if (authHeader.startsWith('Bearer ')) pwaToken = authHeader.slice(7).trim();
  }
  if (pwaToken) {
    const payload = verifyPwaToken(pwaToken);
    if (payload?.telegram_id) {
      return { id: payload.telegram_id };
    }
  }
  return null;
}

// GET /player/rooms — list active rooms (private rooms only visible to their assigned home room users or admins)
router.get('/rooms', async (req, res) => {
  try {
    let requestingUserRoomId: string | null = (req.query.invited_room_id as string) || (req.query.room_id as string) || null;
    let isElevatedUser = false;

    const tgUser = extractTelegramUser(req);
    if (tgUser?.id) {
      const { data: dbUser } = await supabase
        .from('users')
        .select('id, telegram_id, role, room_id')
        .eq('telegram_id', tgUser.id.toString())
        .maybeSingle();

      if (dbUser) {
        if (dbUser.room_id) requestingUserRoomId = dbUser.room_id;
        if (['admin', 'worker'].includes(dbUser.role)) {
          isElevatedUser = true;
        }
      }
    }

    const { data: rooms, error } = await supabase
      .from('rooms')
      .select('*')
      .eq('status', 'active');

    if (error) throw error;

    // Filter private rooms:
    // If a room is private, it is ONLY displayed for users who have that room as their home room or invited room!
    const visibleRooms = (rooms || []).filter((room: any) => {
      if (!room.is_private) return true; // public room visible to everyone
      if (isElevatedUser) return true;   // admins can see all rooms
      if (requestingUserRoomId && String(room.id) === String(requestingUserRoomId)) return true;
      return false;
    });

    // Sum active players across all games in each room
    const { data: activeGames } = await supabase
      .from('bingo_games')
      .select('room_id, total_players')
      .in('status', ['waiting', 'calling']);

    const roomPlayersMap: Record<string, number> = {};
    (activeGames || []).forEach((g: any) => {
      if (g.room_id) {
        roomPlayersMap[g.room_id] = (roomPlayersMap[g.room_id] || 0) + Number(g.total_players || 0);
      }
    });

    // ── Compute room commission earned in the last 24 hours ─────────────────
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data: recentGames } = await supabase
      .from('bingo_games')
      .select('room_id, stake, total_players, real_players_count, winner_prize')
      .eq('status', 'finished')
      .gte('created_at', since24h);

    // Build a map from room_id → { commissionEarned, gamesCount }
    const roomCommMap: Record<string, { commission: number; games: number }> = {};
    // Also fetch rooms' commission_rate for this calculation
    const roomCommRateMap: Record<string, number> = {};
    visibleRooms.forEach((r: any) => {
      roomCommRateMap[r.id] = Number(r.commission_rate ?? 10);
    });

    (recentGames || []).forEach((g: any) => {
      if (!g.room_id) return;
      const realPlayers = Number(g.real_players_count !== undefined && g.real_players_count !== null ? g.real_players_count : g.total_players || 0);
      if (realPlayers < 3) return; // Commission ONLY when real players >= 3!
      const stake = Number(g.stake || 0);
      const pot = realPlayers * stake;
      const commRate = roomCommRateMap[g.room_id] ?? 10;
      const roomComm = (pot * commRate) / 100;
      if (!roomCommMap[g.room_id]) {
        roomCommMap[g.room_id] = { commission: 0, games: 0 };
      }
      roomCommMap[g.room_id].commission += roomComm;
      roomCommMap[g.room_id].games += 1;
    });

    const enrichedRooms = visibleRooms.map((room: any) => ({
      ...room,
      stakes: (Array.isArray(room.stakes) && room.stakes.length === 4)
        ? room.stakes.map(Number)
        : DEFAULT_ROOM_STAKES,
      is_pinned: Boolean(room.is_pinned),
      is_private: Boolean(room.is_private),
      system_players_pro_level: Number(room.system_players_pro_level || 0),
      system_players_enabled: Boolean(room.system_players_enabled),
      commission_rate: room.commission_rate ?? 7,
      total_players: roomPlayersMap[room.id] || 0,
      total_games: Number(room.total_games || 0),
      commission_24h: Math.round((roomCommMap[room.id]?.commission || 0) * 100) / 100,
      games_24h: roomCommMap[room.id]?.games || 0,
    }));

    // ── Smart Sort Priority (server-side) ───────────────────────────────────
    // 1. HDASE BINGO (Official platform room) is ALWAYS #1 at the absolute top!
    // 2. PRO rooms next
    // 3. Rooms with active players (higher player count first)
    // 4. Higher 24h commission
    // 5. Total games
    const HDASE_ROOM_ID = 'd7c9114a-e112-426f-8f9b-13c00050279c';
    enrichedRooms.sort((a, b) => {
      const aIsHdase = a.id === HDASE_ROOM_ID || (a.room_name && a.room_name.toUpperCase().includes('HDASE'));
      const bIsHdase = b.id === HDASE_ROOM_ID || (b.room_name && b.room_name.toUpperCase().includes('HDASE'));
      if (aIsHdase && !bIsHdase) return -1;
      if (!aIsHdase && bIsHdase) return 1;

      // PRO rooms next
      const aPro = Number(a.system_players_pro_level || 0);
      const bPro = Number(b.system_players_pro_level || 0);
      if (aPro !== bPro) return bPro - aPro;

      // Higher active players
      const playerDiff = (b.total_players || 0) - (a.total_players || 0);
      if (playerDiff !== 0) return playerDiff;

      // Higher 24h commission
      const commDiff = (b.commission_24h || 0) - (a.commission_24h || 0);
      if (Math.abs(commDiff) > 0.001) return commDiff;

      // Total games
      return (b.total_games || 0) - (a.total_games || 0);
    });

    res.json({ rooms: enrichedRooms });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /player/public-room/:id — get public room details for landing & invitation
router.get('/public-room/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { data: room, error } = await supabase
      .from('rooms')
      .select('id, room_name, total_players, stakes, commission_rate, status')
      .eq('id', id)
      .maybeSingle();

    if (error || !room) {
      return res.status(404).json({ error: 'Room not found' });
    }

    res.json({ room });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /player/rooms/:id/enter — track player entering a room (no longer mutates total_players in rooms table)
router.post('/rooms/:id/enter', async (_req, res) => {
  res.json({ success: true });
});

// POST /player/room/select — update player's assigned room
router.post('/room/select', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const { room_id } = req.body || {};
    if (!room_id) {
      res.status(400).json({ error: 'room_id is required' });
      return;
    }
    const { data: room, error: roomErr } = await supabase.from('rooms').select('id, room_name').eq('id', room_id).maybeSingle();
    if (roomErr || !room) {
      res.status(404).json({ error: 'Room not found' });
      return;
    }
    await supabase.from('users').update({ room_id: room.id }).eq('telegram_id', telegramId);
    res.json({ success: true, room });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /player/support-videos?category=<cat> — public: active videos for users
router.get('/support-videos', async (req, res) => {
  try {
    let query = supabase
      .from('support_videos')
      .select('id, category, title, description, video_url, thumbnail_url, sort_order')
      .eq('is_active', true)
      .order('sort_order')
      .order('created_at');

    if (req.query.category && req.query.category !== 'all') {
      query = query.eq('category', req.query.category as string);
    }

    const { data, error } = await query;
    if (error) throw error;
    res.json({ videos: data || [] });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /player/agent-room — get room assigned to current agent with live stats & game analytics
router.get('/agent-room', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const { data: currentUser } = await supabase
      .from('users')
      .select('id, telegram_id, main_balance, first_name, username')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    let room: any = null;
    if (currentUser?.id) {
      const { data: r1 } = await supabase
        .from('rooms')
        .select('*')
        .eq('agent_id', currentUser.id)
        .maybeSingle();
      room = r1;
    }
    if (!room) {
      const { data: r2 } = await supabase
        .from('rooms')
        .select('*')
        .eq('agent_id', telegramId)
        .maybeSingle();
      room = r2;
    }

    if (!room?.id) {
      return res.json({
        room: null,
        active_games: [],
        recent_games: [],
        stats: null,
      });
    }

    const commRate = Number(room.commission_rate ?? 7);

    // 1. Fetch active games (waiting or calling)
    const { data: games } = await supabase
      .from('bingo_games')
      .select('id, stake, prize_pool, total_players, status, start_at, created_at')
      .eq('room_id', room.id)
      .in('status', ['waiting', 'calling'])
      .order('created_at', { ascending: false });

    // Deduplicate by stake: keep 'calling' first, then latest created (max 1 game per stake)
    const stakeMap = new Map<number, any>();
    for (const g of games || []) {
      const stake = Number(g.stake || 0);
      const existing = stakeMap.get(stake);
      if (!existing) {
        stakeMap.set(stake, g);
      } else if (existing.status !== 'calling' && g.status === 'calling') {
        stakeMap.set(stake, g);
      }
    }
    const deduplicatedGames = Array.from(stakeMap.values());

    // Enrich with exact unique players and real players from bingo_players table
    const activeGameIds = deduplicatedGames.map((g: any) => g.id).filter(Boolean);
    let gameUniquePlayersMap: Record<string, number> = {};
    let gameRealPlayersMap: Record<string, number> = {};
    let gameRealCartelasMap: Record<string, number> = {};

    if (activeGameIds.length > 0) {
      const { data: playerRows } = await supabase
        .from('bingo_players')
        .select('game_id, telegram_id, is_system')
        .in('game_id', activeGameIds);

      if (playerRows && playerRows.length > 0) {
        const totalSetsMap: Record<string, Set<string>> = {};
        const realSetsMap: Record<string, Set<string>> = {};
        const realCartelasMap: Record<string, number> = {};

        playerRows.forEach((row: any) => {
          if (!totalSetsMap[row.game_id]) totalSetsMap[row.game_id] = new Set();
          totalSetsMap[row.game_id].add(row.telegram_id);

          if (!row.is_system) {
            if (!realSetsMap[row.game_id]) realSetsMap[row.game_id] = new Set();
            realSetsMap[row.game_id].add(row.telegram_id);
            realCartelasMap[row.game_id] = (realCartelasMap[row.game_id] || 0) + 1;
          }
        });

        for (const [gid, set] of Object.entries(totalSetsMap)) {
          gameUniquePlayersMap[gid] = set.size;
        }
        for (const [gid, set] of Object.entries(realSetsMap)) {
          gameRealPlayersMap[gid] = set.size;
        }
        for (const [gid, count] of Object.entries(realCartelasMap)) {
          gameRealCartelasMap[gid] = count;
        }
      }
    }

    const activeGames = deduplicatedGames.map((g: any) => {
      const stake = Number(g.stake || 0);
      const totalPlayers = gameUniquePlayersMap[g.id] ?? Number(g.total_players || 0);
      const realPlayers = gameRealPlayersMap[g.id] ?? 0;
      const realCartelas = gameRealCartelasMap[g.id] ?? 0;
      const rawPool = Number(g.prize_pool || 0);
      const totalPot = (totalPlayers >= 3 && rawPool > 0)
        ? Math.round(rawPool / 0.8)
        : (rawPool || stake * totalPlayers);

      // Estimated commission: ONLY from real players, and ONLY if real players >= 3 (above 2 real players)!
      const realPot = realCartelas * stake;
      const estComm = realPlayers >= 3
        ? Number(((realPot * commRate) / 100).toFixed(2))
        : 0;

      return {
        ...g,
        total_players: totalPlayers,
        real_players: realPlayers,
        real_cartelas: realCartelas,
        prize_pool: totalPot,
        winner_prize: rawPool,
        estimated_commission: estComm,
      };
    });

    // 2. Fetch recent finished games (up to 30) for history report
    const { data: finishedGames } = await supabase
      .from('bingo_games')
      .select('id, stake, prize_pool, winner_prize, winner_first_name, winner_telegram_id, winner_cartela, total_players, status, created_at, finished_at, real_players_count, system_players_count, waiter_players_count, room_owner_risk_amount')
      .eq('room_id', room.id)
      .eq('status', 'finished')
      .order('finished_at', { ascending: false })
      .limit(100);

    const mappedRecentGames = (finishedGames || []).map((g: any) => {
      const stake = Number(g.stake || 0);
      const players = Number(g.total_players || 0);
      const realPlayers = Number(g.real_players_count !== undefined && g.real_players_count !== null ? g.real_players_count : players);
      const winnerPrize = Number(g.winner_prize || 0);
      const rawPool = Number(g.prize_pool || winnerPrize || 0);
      // Winner prize is 80% when players >= 3; raw total stake (100% pot) is rawPool / 0.8
      const totalAmount = (players >= 3 && rawPool > 0)
        ? Math.round(rawPool / 0.8) 
        : (rawPool || (stake * players) || 0);
      // Commission ONLY applies when real players >= 3 (above 2 real players)!
      const realPot = realPlayers * stake;
      const comm = realPlayers >= 3 ? Number(((realPot * commRate) / 100).toFixed(2)) : 0;
      return {
        id: g.id,
        stake,
        total_players: players,
        real_players_count: realPlayers,
        system_players_count: g.system_players_count ?? 0,
        waiter_players_count: g.waiter_players_count ?? 0,
        room_owner_risk_amount: Number(g.room_owner_risk_amount || 0),
        prize_pool: totalAmount,
        winner_prize: winnerPrize || (players >= 3 ? Math.floor(totalAmount * 0.8) : totalAmount),
        winner_first_name: g.winner_first_name || 'Anonymous',
        winner_cartela: g.winner_cartela,
        agent_commission: comm,
        commission_rate: commRate,
        created_at: g.created_at,
        finished_at: g.finished_at,
        status: g.status,
      };
    });

    // 3. Fetch all finished games for full metrics & 7-day trend
    const { data: allFinished } = await supabase
      .from('bingo_games')
      .select('id, stake, prize_pool, total_players, real_players_count, finished_at, created_at')
      .eq('room_id', room.id)
      .eq('status', 'finished')
      .order('finished_at', { ascending: false });

    // 4. Count referred players for this agent
    const { data: curAgent } = await supabase.from('users').select('id').eq('telegram_id', telegramId).maybeSingle();
    let refQ = supabase.from('users').select('id', { count: 'exact', head: true });
    if (curAgent?.id) {
      refQ = refQ.or(`inviter_id.eq.${curAgent.id},inviter_id.eq.${telegramId}`);
    } else {
      refQ = refQ.eq('inviter_id', telegramId);
    }
    const { count: referredCount } = await refQ;

    const now = new Date();
    const todayDateStr = now.toISOString().split('T')[0];
    let todayGames = 0;
    let todayCommission = 0;
    let totalCommissionAllTime = 0;
    let totalPotVolume = 0;

    (allFinished || []).forEach((g: any) => {
      const stake = Number(g.stake || 0);
      const players = Number(g.total_players || 0);
      const realPlayers = Number(g.real_players_count !== undefined && g.real_players_count !== null ? g.real_players_count : players);
      const rawPool = Number(g.prize_pool || 0);
      const totalAmount = (players >= 3 && rawPool > 0)
        ? Math.round(rawPool / 0.8)
        : (rawPool || (stake * players) || 0);
      // Commission ONLY applies when real players >= 3 (above 2 real players)!
      const realPot = realPlayers * stake;
      const comm = (realPlayers >= 3) ? Number(((realPot * commRate) / 100).toFixed(2)) : 0;

      totalPotVolume += totalAmount;
      totalCommissionAllTime += comm;

      const fDate = (g.finished_at || g.created_at || '').split('T')[0];
      if (fDate === todayDateStr) {
        todayGames++;
        todayCommission += comm;
      }
    });

    const roomPayload = {
      ...room,
      stakes: (Array.isArray(room.stakes) && room.stakes.length === 4)
        ? room.stakes.map(Number)
        : DEFAULT_ROOM_STAKES,
      total_players: referredCount ?? (room.total_players || 0),
      total_games: (allFinished?.length ?? 0) || (room.total_games || 0),
    };

    res.json({
      room: roomPayload,
      active_games: activeGames,
      recent_games: mappedRecentGames,
      stats: {
        today_games: todayGames,
        today_commission: Number(todayCommission.toFixed(2)),
        total_games_finished: allFinished?.length || 0,
        total_commission_all_time: Number(totalCommissionAllTime.toFixed(2)),
        total_volume_all_time: Number(totalPotVolume.toFixed(2)),
        total_referred_players: referredCount || 0,
        commission_rate: commRate,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /player/agent-room/stakes — update 4 dynamic stakes for the agent's room
router.put('/agent-room/stakes', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const { stakes } = req.body;

    if (!Array.isArray(stakes) || stakes.length !== 4) {
      return res.status(400).json({ error: 'Please provide exactly 4 stake values.' });
    }

    const parsedStakes = stakes.map(s => Math.round(Number(s)));
    if (parsedStakes.some(s => isNaN(s) || s <= 0)) {
      return res.status(400).json({ error: 'All stakes must be positive numbers greater than 0.' });
    }

    // Check for duplicates
    if (new Set(parsedStakes).size !== 4) {
      return res.status(400).json({ error: 'All 4 stakes must be unique numbers.' });
    }

    // Sort ascending
    parsedStakes.sort((a, b) => a - b);

    // 1. Identify user and room
    const { data: currentUser } = await supabase
      .from('users')
      .select('id, telegram_id, role')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (!currentUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    let room: any = null;
    if (currentUser.id) {
      const { data: r1 } = await supabase
        .from('rooms')
        .select('*')
        .eq('agent_id', currentUser.id)
        .maybeSingle();
      room = r1;
    }
    if (!room) {
      const { data: r2 } = await supabase
        .from('rooms')
        .select('*')
        .eq('agent_id', telegramId)
        .maybeSingle();
      room = r2;
    }

    if (!room) {
      return res.status(404).json({ error: 'No room assigned to your account.' });
    }

    // 2. Update room stakes in database
    const { data: updatedRoom, error: updateErr } = await supabase
      .from('rooms')
      .update({
        stakes: parsedStakes,
        updated_at: new Date().toISOString(),
      })
      .eq('id', room.id)
      .select()
      .single();

    if (updateErr) throw updateErr;

    // 3. Immediately initialize games for the new 4 stakes
    for (const stake of parsedStakes) {
      try {
        await engine.createGame(room.id, stake);
      } catch (e) {
        console.error(`Error initializing game for stake ${stake}:`, e);
      }
    }

    // 4. Remove obsolete waiting games that have 0 players
    try {
      const { data: oldWaitingGames } = await supabase
        .from('bingo_games')
        .select('id, stake, total_players')
        .eq('room_id', room.id)
        .eq('status', 'waiting');

      for (const og of oldWaitingGames || []) {
        if (!parsedStakes.includes(Number(og.stake)) && (!og.total_players || og.total_players === 0)) {
          await supabase.from('bingo_games').delete().eq('id', og.id);
        }
      }
    } catch (e) {
      console.warn('Error cleaning up obsolete waiting games:', e);
    }

    res.json({
      success: true,
      room: {
        ...updatedRoom,
        stakes: parsedStakes,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /player/promoter-dashboard — get promoted rooms, live games, 7-day analytics & reports for promoter
router.get('/promoter-dashboard', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const requestedRoomId = req.query.room_id as string | undefined;

    const { data: currentUser } = await supabase
      .from('users')
      .select('id, telegram_id, main_balance, bonus_balance, first_name, username, role')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (!currentUser) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    // 1. Find all rooms promoted by this user
    // A) Directly linked via rooms.promoter_id
    let roomQueries: any[] = [];
    if (currentUser.id) {
      const { data: r1 } = await supabase
        .from('rooms')
        .select('*')
        .eq('promoter_id', currentUser.id);
      if (r1) roomQueries = roomQueries.concat(r1);
    }
    const { data: r2 } = await supabase
      .from('rooms')
      .select('*')
      .eq('promoter_id', telegramId);
    if (r2) roomQueries = roomQueries.concat(r2);

    // B) Indirectly linked: agents invited by this promoter
    const { data: invitedAgents } = await supabase
      .from('users')
      .select('id, telegram_id')
      .or(`inviter_id.eq.${currentUser.id},inviter_id.eq.${telegramId}`)
      .eq('role', 'agent');

    if (invitedAgents && invitedAgents.length > 0) {
      const agentUuids = invitedAgents.map(a => a.id).filter(Boolean);
      const agentTgIds = invitedAgents.map(a => a.telegram_id).filter(Boolean);
      if (agentUuids.length > 0) {
        const { data: rAgents } = await supabase.from('rooms').select('*').in('agent_id', agentUuids);
        if (rAgents) roomQueries = roomQueries.concat(rAgents);
      }
      if (agentTgIds.length > 0) {
        const { data: rTgAgents } = await supabase.from('rooms').select('*').in('agent_id', agentTgIds);
        if (rTgAgents) roomQueries = roomQueries.concat(rTgAgents);
      }
    }

    // Deduplicate rooms by id
    const roomsMap = new Map<string, any>();
    for (const r of roomQueries) {
      if (r && r.id && !roomsMap.has(r.id)) {
        roomsMap.set(r.id, {
          ...r,
          commission_rate: r.commission_rate ?? 7,
          promoter_commission_rate: r.promoter_commission_rate ?? 3,
        });
      }
    }

    const allPromotedRoomIds = Array.from(roomsMap.keys());
    let totalActivePlayersAcrossAllRooms = 0;
    if (allPromotedRoomIds.length > 0) {
      // 1. Fetch active games for all promoted rooms
      const { data: activeGamesForAll } = await supabase
        .from('bingo_games')
        .select('id, room_id, total_players, stake, status, prize_pool')
        .in('room_id', allPromotedRoomIds)
        .in('status', ['waiting', 'calling']);

      const roomPlayersMap: Record<string, number> = {};
      const activeGameIds = (activeGamesForAll || []).map((g: any) => g.id).filter(Boolean);
      let gameUniquePlayersMap: Record<string, number> = {};
      if (activeGameIds.length > 0) {
        const playerRows = await fetchAllPaginatedRows<any>((fromIdx, toIdx) =>
          supabase
            .from('bingo_players')
            .select('game_id, telegram_id')
            .in('game_id', activeGameIds)
            .range(fromIdx, toIdx)
        );

        if (playerRows.length > 0) {
          const setsMap: Record<string, Set<string>> = {};
          playerRows.forEach((row: any) => {
            if (!setsMap[row.game_id]) setsMap[row.game_id] = new Set();
            setsMap[row.game_id].add(row.telegram_id);
          });
          for (const [gid, set] of Object.entries(setsMap)) {
            gameUniquePlayersMap[gid] = set.size;
          }
        }
      }

      (activeGamesForAll || []).forEach((g: any) => {
        const count = gameUniquePlayersMap[g.id] ?? Number(g.total_players || 0);
        totalActivePlayersAcrossAllRooms += count;
        if (g.room_id) {
          roomPlayersMap[g.room_id] = (roomPlayersMap[g.room_id] || 0) + count;
        }
      });

      // 2. Count finished games for each room
      const { data: finishedGamesForAll } = await supabase
        .from('bingo_games')
        .select('room_id')
        .in('room_id', allPromotedRoomIds)
        .eq('status', 'finished');

      const roomFinishedGamesMap: Record<string, number> = {};
      (finishedGamesForAll || []).forEach((g: any) => {
        if (g.room_id) {
          roomFinishedGamesMap[g.room_id] = (roomFinishedGamesMap[g.room_id] || 0) + 1;
        }
      });

      for (const [id, r] of roomsMap.entries()) {
        const roomGames = (activeGamesForAll || []).filter((g: any) => g.room_id === id);
        const roomStakePresets = (Array.isArray(r.stakes) && r.stakes.length === 4)
          ? r.stakes.map(Number)
          : DEFAULT_ROOM_STAKES;

        const activeStakes = roomStakePresets.map((stk: number) => {
          const matching = roomGames.filter((g: any) => Number(g.stake) === stk);
          const callingGame = matching.find((g: any) => g.status === 'calling');
          const waitingGame = matching.find((g: any) => g.status === 'waiting');
          const chosen = callingGame || waitingGame || null;
          const pCount = chosen ? (gameUniquePlayersMap[chosen.id] ?? Number(chosen.total_players || 0)) : 0;
          return {
            stake: stk,
            status: chosen ? (chosen.status as 'calling' | 'waiting') : 'idle',
            players: pCount,
            prize_pool: chosen ? Number(chosen.prize_pool || 0) : 0,
            game_id: chosen ? chosen.id : null,
          };
        });

        const liveStakes = activeStakes.filter((s: any) => s.status === 'calling');
        const liveGame = liveStakes[0] || null;

        roomsMap.set(id, {
          ...r,
          total_players: roomPlayersMap[id] || 0,
          total_games: Math.max(roomFinishedGamesMap[id] || 0, Number(r.total_games || 0)),
          active_stakes: activeStakes,
          live_stakes: liveStakes.map((s: any) => s.stake),
          live_game: liveGame,
        });
      }
    }
    const promotedRooms = Array.from(roomsMap.values());

    // 2. Select active room
    let selectedRoom = (requestedRoomId ? promotedRooms.find(r => String(r.id) === String(requestedRoomId)) : null) 
      || promotedRooms[0] 
      || null;

    // 3. Count total players invited by this promoter
    let refQ = supabase.from('users').select('id', { count: 'exact', head: true });
    refQ = refQ.or(`inviter_id.eq.${currentUser.id},inviter_id.eq.${telegramId}`);
    const { count: referredCount } = await refQ;

    if (!selectedRoom) {
      return res.json({
        rooms: [],
        selected_room: null,
        active_games: [],
        recent_games: [],
        stats: {
          today_games: 0,
          today_commission: 0,
          total_games_finished: 0,
          total_commission_all_time: 0,
          total_volume_all_time: 0,
          total_referred_players: referredCount || 0,
          promoter_commission_rate: 3,
          total_promoted_rooms: 0,
        },
        chart_data: [],
      });
    }

    const promoterRate = Number(selectedRoom.promoter_commission_rate ?? 3);

    // 4. Fetch active games for this room
    const { data: games } = await supabase
      .from('bingo_games')
      .select('id, stake, prize_pool, total_players, status, start_at, created_at')
      .eq('room_id', selectedRoom.id)
      .in('status', ['waiting', 'calling'])
      .order('created_at', { ascending: false });

    // Deduplicate by stake: keep 'calling' first, then latest created
    const stakeMap = new Map<number, any>();
    for (const g of games || []) {
      const stake = Number(g.stake || 0);
      const existing = stakeMap.get(stake);
      if (!existing) {
        stakeMap.set(stake, g);
      } else if (existing.status !== 'calling' && g.status === 'calling') {
        stakeMap.set(stake, g);
      }
    }
    const deduplicatedGames = Array.from(stakeMap.values());

    const selectedActiveIds = deduplicatedGames.map((g: any) => g.id).filter(Boolean);
    let selectedGamePlayersMap: Record<string, number> = {};
    if (selectedActiveIds.length > 0) {
      const { data: sRows } = await supabase
        .from('bingo_players')
        .select('game_id, telegram_id')
        .in('game_id', selectedActiveIds);
      if (sRows) {
        const sSets: Record<string, Set<string>> = {};
        sRows.forEach((r: any) => {
          if (!sSets[r.game_id]) sSets[r.game_id] = new Set();
          sSets[r.game_id].add(r.telegram_id);
        });
        for (const [gid, set] of Object.entries(sSets)) {
          selectedGamePlayersMap[gid] = set.size;
        }
      }
    }

    const activeGames = deduplicatedGames.map((g: any) => {
      const stake = Number(g.stake || 0);
      const players = selectedGamePlayersMap[g.id] ?? Number(g.total_players || 0);
      const rawPool = Number(g.prize_pool || 0);
      const totalPot = (players >= 3 && rawPool > 0)
        ? Math.round(rawPool / 0.8)
        : (rawPool || stake * players);
      return {
        ...g,
        total_players: players,
        prize_pool: totalPot,
        winner_prize: rawPool,
      };
    });

    // 5. Fetch finished games across promoter's rooms for reports & room filtering
    const allRoomIds = promotedRooms.map(r => r.id);
    const { data: finishedGames } = await supabase
      .from('bingo_games')
      .select('id, room_id, stake, prize_pool, winner_prize, winner_first_name, winner_telegram_id, winner_cartela, total_players, status, created_at, finished_at')
      .in('room_id', allRoomIds.length > 0 ? allRoomIds : [selectedRoom.id])
      .eq('status', 'finished')
      .order('finished_at', { ascending: false })
      .limit(150);

    const mappedRecentGames = (finishedGames || []).map((g: any) => {
      const stake = Number(g.stake || 0);
      const players = Number(g.total_players || 0);
      const winnerPrize = Number(g.winner_prize || 0);
      const rawPool = Number(g.prize_pool || winnerPrize || 0);
      const totalAmount = (players >= 3 && rawPool > 0)
        ? Math.round(rawPool / 0.8) 
        : (rawPool || (stake * players) || 0);
      const gameRoom = promotedRooms.find(r => r.id === g.room_id) || selectedRoom;
      const gameRate = Number(gameRoom?.promoter_commission_rate ?? 3);
      const comm = players >= 3 ? Number(((totalAmount * gameRate) / 100).toFixed(2)) : 0;
      return {
        id: g.id,
        room_id: g.room_id,
        room_name: gameRoom?.room_name || 'Room',
        stake,
        total_players: players,
        prize_pool: totalAmount,
        winner_prize: winnerPrize || (players >= 3 ? Math.floor(totalAmount * 0.8) : totalAmount),
        winner_first_name: g.winner_first_name || 'Anonymous',
        winner_cartela: g.winner_cartela,
        agent_commission: comm, // promoter cut shown in badge
        commission_rate: gameRate,
        created_at: g.created_at,
        finished_at: g.finished_at,
        status: g.status,
      };
    });

    // 6. Fetch all finished games across ALL promoted rooms for full metrics & 7-day chart
    const { data: allFinished } = await supabase
      .from('bingo_games')
      .select('id, room_id, stake, prize_pool, total_players, finished_at, created_at')
      .in('room_id', allRoomIds.length > 0 ? allRoomIds : [selectedRoom.id])
      .eq('status', 'finished')
      .order('finished_at', { ascending: false });

    // Build 7-day trend map
    const daysMap: Record<string, { date: string; label: string; games_count: number; commission: number; volume: number }> = {};
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().split('T')[0];
      daysMap[dateStr] = {
        date: dateStr,
        label: dayNames[d.getDay()],
        games_count: 0,
        commission: 0,
        volume: 0,
      };
    }

    const now = new Date();
    const todayDateStr = now.toISOString().split('T')[0];
    let todayGames = 0;
    let todayCommission = 0;
    let totalCommissionAllTime = 0;
    let totalPotVolume = 0;

    (allFinished || []).forEach((g: any) => {
      const stake = Number(g.stake || 0);
      const players = Number(g.total_players || 0);
      const rawPool = Number(g.prize_pool || 0);
      const totalAmount = (players >= 3 && rawPool > 0)
        ? Math.round(rawPool / 0.8)
        : (rawPool || (stake * players) || 0);
      // Use the per-room promoter commission rate
      const gameRoom = roomsMap.get(g.room_id) || selectedRoom;
      const gameRate = Number(gameRoom?.promoter_commission_rate ?? promoterRate);
      const comm = (players >= 3) ? Number(((totalAmount * gameRate) / 100).toFixed(2)) : 0;

      totalPotVolume += totalAmount;
      totalCommissionAllTime += comm;

      const fDate = (g.finished_at || g.created_at || '').split('T')[0];
      if (fDate === todayDateStr) {
        todayGames++;
        todayCommission += comm;
      }

      if (daysMap[fDate]) {
        daysMap[fDate].games_count += 1;
        daysMap[fDate].commission = Number((daysMap[fDate].commission + comm).toFixed(2));
        daysMap[fDate].volume = Number((daysMap[fDate].volume + totalAmount).toFixed(2));
      }
    });

    const chartData = Object.values(daysMap);

    res.json({
      rooms: promotedRooms,
      selected_room: selectedRoom,
      active_games: activeGames,
      recent_games: mappedRecentGames,
      stats: {
        today_games: todayGames,
        today_commission: Number(todayCommission.toFixed(2)),
        total_games_finished: allFinished?.length || 0,
        total_commission_all_time: Number(totalCommissionAllTime.toFixed(2)),
        total_volume_all_time: Number(totalPotVolume.toFixed(2)),
        total_referred_players: referredCount || 0,
        total_active_players: totalActivePlayersAcrossAllRooms,
        promoter_commission_rate: promoterRate,
        total_promoted_rooms: promotedRooms.length,
      },
      chart_data: chartData,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /player/send-flyer — saves flyer to R2 and delivers high-res photo directly to user's Telegram chat so it can be saved to Gallery
router.post('/send-flyer', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const { image_base64, room_name } = req.body;

    if (!image_base64) {
      res.status(400).json({ error: 'image_base64 is required' });
      return;
    }

    const base64Data = image_base64.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64Data, 'base64');

    const key = `flyers/${telegramId}/${Date.now()}_table_flyer.png`;
    let publicUrl = '';
    try {
      publicUrl = await uploadToR2(key, buffer, 'image/png');
    } catch (uploadErr) {
      console.error('Error uploading flyer to R2:', uploadErr);
    }

    const botToken = process.env.BOT_TOKEN;
    let botSent = false;

    if (botToken && publicUrl) {
      const caption = `🖼️ <b>Official Table Flyer • ${room_name || 'HDASE BINGO'}</b>\n\n` +
        `📥 <b>To save directly to your Phone's Gallery:</b>\n` +
        `1️⃣ Tap on this image to open it.\n` +
        `2️⃣ Tap the <b>⋮</b> (three dots) in the top-right corner.\n` +
        `3️⃣ Tap <b>"Save to Gallery"</b> (or Save to Downloads)!\n\n` +
        `🖨️ <i>Ready for high-resolution printing for tables & flyers.</i>`;

      try {
        const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: telegramId,
            photo: publicUrl,
            caption,
            parse_mode: 'HTML',
          }),
        });
        botSent = tgRes.ok;
      } catch (tgErr) {
        console.error('Failed to send flyer photo via Telegram Bot API:', tgErr);
      }
    }

    res.json({
      success: true,
      publicUrl,
      botSent,
    });
  } catch (err: any) {
    console.error('send-flyer error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

// ==========================================
// Player Loyalty Reward Routes
// ==========================================

router.get('/loyalty-reward', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const reward = await getPendingRewardForUser(telegramId);
    if (!reward) {
      res.json({ hasReward: false, reward: null });
      return;
    }
    res.json({ hasReward: true, reward });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/loyalty-reward/claim', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const { rewardId } = req.body;
    if (!rewardId) {
      res.status(400).json({ error: 'rewardId is required' });
      return;
    }

    const result = await claimLoyaltyReward(rewardId, telegramId);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

export default router;

