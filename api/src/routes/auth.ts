import { Router } from 'express';
import { AuthRequest, validateTelegramAuth, hashPassword, verifyPassword, generatePwaToken } from '../middleware/auth';
import { supabase } from '../services/supabase';
import {
  ADMIN_PWA_SESSION_TTL_MS,
  validateOrBindAdminPwaLogin,
  getAdminPwaDeviceStatus,
  revokeAdminPwaDevice,
  readStaffLockRecord,
  writeStaffLockRecord,
  getPublicStaffLockConfig,
  StaffLockMode,
} from '../services/adminPwaSecurity';

const router = Router();

// Normalizes Ethiopian phone number to 9 digits starting with 9 or 7
export function normalizeEthiopianPhone(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('251')) {
    digits = digits.slice(3);
  }
  if (digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (/^[97]\d{8}$/.test(digits)) {
    return digits;
  }
  return null;
}

// ── GET /api/auth/me — Check current session (Telegram initData or PWA token) ─
router.get('/me', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const { data: user, error } = await supabase
      .from('users')
      .select('*')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (error || !user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const session_expires_at =
      user.role === 'admin' && req.authSource === 'pwa' && req.pwaTokenPayload?.exp
        ? req.pwaTokenPayload.exp
        : null;

    const lock_config =
      user.role === 'admin' || user.role === 'worker'
        ? await getPublicStaffLockConfig(user.telegram_id, Boolean(user.password_hash))
        : null;

    res.json({ user, session_expires_at, lock_config });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/auth/register — PWA & Web Visitor Registration ──────────────────
router.post('/register', async (req, res) => {
  try {
    const { first_name, phone_number, password, room_id, promoter_ref, social_code } = req.body || {};

    // 1. Validate full name
    const safeName = (first_name || '').toString().trim();
    if (!safeName || safeName.length < 2) {
      res.status(400).json({ error: 'Please enter your full name (minimum 2 characters).' });
      return;
    }

    // 2. Validate and normalize Ethiopian phone
    const cleanPhone = normalizeEthiopianPhone(phone_number);
    if (!cleanPhone) {
      res.status(400).json({
        error: 'Invalid Ethiopian phone number. Must be 9 digits starting with 9 or 7 (e.g. 912345678 or 712345678).'
      });
      return;
    }

    // 3. Validate password
    const safePassword = (password || '').toString();
    if (!safePassword || safePassword.length < 4) {
      res.status(400).json({ error: 'Password must be at least 4 characters long.' });
      return;
    }

    const telegramId = `251${cleanPhone}`; // Direct phone number representation in telegram_id column

    // 4. Resolve promoter/inviter if provided
    let resolvedInviterUuid: string | null = null;
    let inviterRoomId: string | null = null;
    if (typeof promoter_ref === 'string' && promoter_ref.trim()) {
      const cleanRef = promoter_ref.replace('ref_', '').trim();
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanRef);
      const { data: promoterUser } = await (isUuid
        ? supabase.from('users').select('id, telegram_id, room_id, role').eq('id', cleanRef).maybeSingle()
        : supabase.from('users').select('id, telegram_id, room_id, role').eq('telegram_id', cleanRef).maybeSingle()
      );
      if (promoterUser?.id && String(promoterUser.telegram_id) !== String(telegramId)) {
        resolvedInviterUuid = promoterUser.id;
        if (promoterUser.role === 'inviter') {
          inviterRoomId = 'd7c9114a-e112-426f-8f9b-13c00050279c';
        } else if (promoterUser.room_id) {
          inviterRoomId = promoterUser.room_id;
        }
      }
    }

    // Official HDASE BINGO single-room mode: always bind new/unassigned users cleanly to HDASE BINGO
    const effectiveRoomId = 'd7c9114a-e112-426f-8f9b-13c00050279c';

    // 5. Check if user already exists
    const { data: existingUser } = await supabase
      .from('users')
      .select('*')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (existingUser) {
      if (existingUser.status === 'inactive') {
        res.status(403).json({ error: 'Your account has been deactivated. Please contact support.' });
        return;
      }
      if (existingUser.password_hash) {
        res.status(409).json({ error: 'This phone number is already registered. Please login with your password.' });
        return;
      }

      // Existing user without password (e.g. registered via Telegram bot before): set password
      // Never assign inviter_id to an already-existing user
      const updateData: any = {
        password_hash: hashPassword(safePassword),
        first_name: safeName || existingUser.first_name,
        phone_number: existingUser.phone_number || `+251${cleanPhone}`,
        room_id: effectiveRoomId,
      };

      let { data: updated, error: updateErr } = await supabase
        .from('users')
        .update(updateData)
        .eq('id', existingUser.id)
        .select()
        .single();

      if (updateErr && updateErr.message?.includes('phone_number')) {
        delete updateData.phone_number;
        const fbUpd = await supabase
          .from('users')
          .update(updateData)
          .eq('id', existingUser.id)
          .select()
          .single();
        updated = fbUpd.data;
        updateErr = fbUpd.error;
      }

      if (updateErr) {
        res.status(500).json({ error: updateErr.message });
        return;
      }

      const token = generatePwaToken({ telegram_id: updated.telegram_id, id: updated.id });
      res.json({ success: true, user: updated, token });
      return;
    }

    // 6. Fetch welcome bonus setting
    const { data: settingRow } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'welcome_bonus_amount')
      .maybeSingle();
    const welcomeBonus = settingRow && !isNaN(Number(settingRow.value)) ? Number(settingRow.value) : 0;

    // 7. Insert new user (phone number stored in telegram_id and phone_number)
    const insertPayload: any = {
      telegram_id: telegramId,
      phone_number: `+251${cleanPhone}`,
      password_hash: hashPassword(safePassword),
      first_name: safeName,
      username: `user_${cleanPhone}`,
      main_balance: 0,
      bonus_balance: welcomeBonus,
      role: 'user',
    };
    if (effectiveRoomId) insertPayload.room_id = effectiveRoomId;
    if (resolvedInviterUuid) insertPayload.inviter_id = resolvedInviterUuid;
    const parsedSocialCode = parseInt(String(social_code || '').replace(/^sm_/, ''), 10);
    if (!isNaN(parsedSocialCode) && parsedSocialCode > 0 && parsedSocialCode < 1000000) {
      insertPayload.social_campaign_code = parsedSocialCode;
    }

    let { data: newUser, error: insertErr } = await supabase
      .from('users')
      .insert(insertPayload)
      .select()
      .single();

    if (insertErr && (insertErr.message?.includes('social_campaign_code') || insertErr.message?.includes('phone_number'))) {
      if (insertErr.message?.includes('social_campaign_code')) delete insertPayload.social_campaign_code;
      if (insertErr.message?.includes('phone_number')) delete insertPayload.phone_number;
      const fb = await supabase.from('users').insert(insertPayload).select().single();
      newUser = fb.data;
      insertErr = fb.error;
    }

    if (insertErr) {
      res.status(500).json({ error: insertErr.message });
      return;
    }

    const token = generatePwaToken({ telegram_id: newUser.telegram_id, id: newUser.id });
    res.json({ success: true, user: newUser, token });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Registration failed' });
  }
});

// ── POST /api/auth/login — PWA & Web Visitor Login (by Telegram ID or Phone) ────────────
router.post('/login', async (req, res) => {
  try {
    const { identifier, phone_number, telegram_id, password } = req.body || {};
    const rawIdentifier = (identifier || telegram_id || phone_number || '').toString().trim();
    const safePassword = (password || '').toString();

    if (!rawIdentifier) {
      res.status(400).json({ error: 'Please enter your Telegram ID or phone number • የቴሌግራም ID ወይም ስልክ ቁጥር ያስገቡ' });
      return;
    }

    if (!safePassword) {
      res.status(400).json({ error: 'Please enter your password • የይለፍ ቃል ያስገቡ' });
      return;
    }

    const cleanId = rawIdentifier.replace(/^@/, '').trim();

    // 1. First, search by exact telegram_id (matches numeric Telegram ID like "8921867837" or phone-based "251912345678")
    let { data: user } = await supabase
      .from('users')
      .select('*')
      .eq('telegram_id', cleanId)
      .maybeSingle();

    // 2. If not found, check if input is an Ethiopian phone number (e.g. "0912345678", "912345678", "+251912345678")
    if (!user) {
      const cleanPhone = normalizeEthiopianPhone(cleanId);
      if (cleanPhone) {
        const phoneTgId = `251${cleanPhone}`;
        const { data: phoneUser } = await supabase
          .from('users')
          .select('*')
          .or(`telegram_id.eq.${phoneTgId},phone_number.eq.${cleanPhone},phone_number.eq.+251${cleanPhone}`)
          .maybeSingle();
        if (phoneUser) user = phoneUser;
      }
    }

    // 3. If still not found, check by username
    if (!user) {
      const { data: unameUser } = await supabase
        .from('users')
        .select('*')
        .ilike('username', cleanId)
        .maybeSingle();
      if (unameUser) user = unameUser;
    }

    if (!user) {
      res.status(401).json({ error: 'Account not found. Please check your Telegram ID / phone or register first.' });
      return;
    }

    if (user.status === 'inactive') {
      res.status(403).json({ error: 'Your account has been deactivated. Please contact support.' });
      return;
    }

    if (!user.password_hash) {
      res.status(400).json({
        error: 'No password has been set for this account yet. Open the bot on Telegram and save a password in Profile!'
      });
      return;
    }

    const isMatch = verifyPassword(safePassword, user.password_hash);
    if (!isMatch) {
      res.status(401).json({ error: 'Incorrect password. Please try again • የተሳሳተ ይለፍ ቃል' });
      return;
    }

    // Admin single-device PWA binding (persistent 30-day session; protected by Screen Lock + Single-Device Lock)
    if (user.role === 'admin') {
      const deviceId = (req.body?.device_id || req.headers['x-device-id'] || '') as string;
      const deviceName = (req.body?.device_name || '') as string;
      const bindRes = await validateOrBindAdminPwaLogin({
        telegramId: user.telegram_id,
        deviceId,
        deviceName,
      });
      if (!bindRes.ok) {
        res.status(bindRes.status).json({ error: bindRes.error });
        return;
      }

      const token = generatePwaToken({
        telegram_id: user.telegram_id,
        id: user.id,
        role: 'admin',
        device_id: bindRes.record.device_id,
        session_id: bindRes.record.session_id,
        exp: bindRes.record.session_expires_at,
      });

      const lock_config = await getPublicStaffLockConfig(user.telegram_id, Boolean(user.password_hash));

      res.json({
        success: true,
        user,
        token,
        session_expires_at: bindRes.record.session_expires_at,
        pwa_ttl_ms: ADMIN_PWA_SESSION_TTL_MS,
        lock_config,
      });
      return;
    }

    const token = generatePwaToken({
      telegram_id: user.telegram_id,
      id: user.id,
      role: user.role,
    });
    const lock_config =
      user.role === 'worker'
        ? await getPublicStaffLockConfig(user.telegram_id, Boolean(user.password_hash))
        : null;
    res.json({ success: true, user, token, lock_config });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Login failed' });
  }
});

// ── POST /api/auth/set-password — Set or Update Password (Telegram Mini App & PWA) ──
router.post('/set-password', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const { new_password, password, current_password } = req.body || {};
    const safeNew = (new_password || password || '').toString().trim();
    const safeCurr = (current_password || '').toString().trim();

    if (!safeNew || safeNew.length < 4) {
      res.status(400).json({ error: 'Password must be at least 4 characters • የይለፍ ቃል ቢያንስ 4 ፊደል መሆን አለበት' });
      return;
    }

    const telegramId = req.telegramUser!.id.toString();
    const { data: user, error: userErr } = await supabase
      .from('users')
      .select('*')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (userErr || !user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    // If caller is in PWA (not Telegram WebApp initData verified) and already has a password, verify current password
    const isTelegramVerified = req.authSource === 'telegram';
    if (user.password_hash && !isTelegramVerified) {
      if (!safeCurr) {
        res.status(400).json({ error: 'Please enter your current password • የድሮውን ይለፍ ቃል ያስገቡ' });
        return;
      }
      const isMatch = verifyPassword(safeCurr, user.password_hash);
      if (!isMatch) {
        res.status(400).json({ error: 'Current password is incorrect • ያስገቡት የድሮ ይለፍ ቃል የተሳሳተ ነው' });
        return;
      }
    }

    const newHash = hashPassword(safeNew);
    const { error: updateErr } = await supabase
      .from('users')
      .update({ password_hash: newHash })
      .eq('id', user.id);

    if (updateErr) {
      res.status(500).json({ error: updateErr.message });
      return;
    }

    res.json({
      success: true,
      message: 'Password saved successfully! You can now log into the PWA app using your Telegram ID and this password. • የይለፍ ቃልዎ ተቀምጧል!',
      user: { ...user, password_hash: newHash },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to save password' });
  }
});

// ── POST /api/auth/change-password — Reset / Change Password for Registered Accounts ──
router.post('/change-password', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const { current_password, new_password } = req.body || {};
    const safeCurr = (current_password || '').toString();
    const safeNew = (new_password || '').toString();

    if (!safeCurr) {
      res.status(400).json({ error: 'Please enter your current password • የድሮውን ይለፍ ቃል ያስገቡ' });
      return;
    }

    if (!safeNew || safeNew.length < 4) {
      res.status(400).json({ error: 'New password must be at least 4 characters • አዲሱ ይለፍ ቃል ቢያንስ 4 ፊደል መሆን አለበት' });
      return;
    }

    const telegramId = req.telegramUser!.id.toString();
    const { data: user, error } = await supabase
      .from('users')
      .select('*')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (error || !user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    if (!user.password_hash) {
      res.status(400).json({ error: 'No password is set on this account. Please register with a password.' });
      return;
    }

    const isMatch = verifyPassword(safeCurr, user.password_hash);
    if (!isMatch) {
      res.status(400).json({ error: 'Current password is incorrect • ያስገቡት የድሮ ይለፍ ቃል የተሳሳተ ነው' });
      return;
    }

    const newHash = hashPassword(safeNew);
    const { error: updateErr } = await supabase
      .from('users')
      .update({ password_hash: newHash })
      .eq('id', user.id);

    if (updateErr) {
      res.status(500).json({ error: updateErr.message });
      return;
    }

    res.json({ success: true, message: 'Password updated successfully! • የይለፍ ቃልዎ በተሳካ ሁኔታ ተቀይሯል' });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to update password.' });
  }
});

// ── POST /api/auth/verify — Legacy & Telegram WebApp User Verification ────────
router.post('/verify', validateTelegramAuth, async (req: AuthRequest, res) => {
  const user = req.telegramUser!;
  const startParam = typeof req.body?.start_param === 'string' ? req.body.start_param.trim() : '';
  let explicitRoomId: string | null = null;
  let rawPromoterRef: string | null = req.body?.promoter_ref || null;
  let socialCampaignCode: number | null = null;

  const bodySocial = parseInt(String(req.body?.social_code || '').replace(/^sm_/, ''), 10);
  if (!isNaN(bodySocial) && bodySocial > 0 && bodySocial < 1000000) {
    socialCampaignCode = bodySocial;
  }

  // Extract ref, social campaign (sm_1 or numeric 1), and room from startParam
  if (startParam) {
    if (/^\d+$/.test(startParam)) {
      const code = parseInt(startParam, 10);
      if (code >= 1000000 && !rawPromoterRef) {
        rawPromoterRef = startParam;
      } else if (code > 0 && code < 1000000) {
        socialCampaignCode = code;
      }
    } else if (/sm_(\d+)/.test(startParam)) {
      const m = startParam.match(/sm_(\d+)/);
      if (m) socialCampaignCode = parseInt(m[1], 10);
    }
    if (startParam.includes('ref_')) {
      const m = startParam.match(/ref_([a-zA-Z0-9-]+)/);
      if (m && !rawPromoterRef) rawPromoterRef = m[1];
    }
    if (startParam.includes('room_')) {
      const m = startParam.match(/room_([a-zA-Z0-9-]+)/);
      if (m) explicitRoomId = m[1];
    } else if (!explicitRoomId && !startParam.includes('ref_') && !startParam.includes('sm_') && !/^\d+$/.test(startParam)) {
      explicitRoomId = startParam;
    }
  }

  // Also check direct room_id in body
  if (!explicitRoomId && req.body?.room_id) {
    const raw = String(req.body.room_id).trim();
    explicitRoomId = raw.startsWith('room_') ? raw.replace('room_', '').trim() : raw;
  }

  // Resolve promoter_ref → inviter_id UUID & inherited room
  let resolvedInviterUuid: string | null = null;
  let inviterRoomId: string | null = null;
  if (typeof rawPromoterRef === 'string' && rawPromoterRef.trim()) {
    const cleanRef = rawPromoterRef.replace('ref_', '').trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanRef);
    const { data: promoterUser } = await (isUuid
      ? supabase.from('users').select('id, telegram_id, room_id, role').eq('id', cleanRef).maybeSingle()
      : supabase.from('users').select('id, telegram_id, room_id, role').eq('telegram_id', cleanRef).maybeSingle()
    );
    if (promoterUser?.id && String(promoterUser.telegram_id) !== user.id.toString()) {
      resolvedInviterUuid = promoterUser.id;
      if (promoterUser.role === 'inviter') {
        inviterRoomId = 'd7c9114a-e112-426f-8f9b-13c00050279c';
      } else if (promoterUser.room_id) {
        inviterRoomId = promoterUser.room_id;
      }
    }
  }

  const defaultRoomId = 'd7c9114a-e112-426f-8f9b-13c00050279c';
  
  // Check if user already exists
  const { data: existing } = await supabase.from('users').select('*').eq('telegram_id', user.id.toString()).maybeSingle();
  if (existing && existing.status === 'inactive') {
    res.status(403).json({ error: 'Your account has been deactivated.' });
    return;
  }

  if (existing) {
    const updatePayload: any = {
      username: user.username || user.first_name,
      first_name: user.first_name,
      room_id: defaultRoomId,
    };
    // STRICT FIRST-TIME ATTRIBUTION: Existing users (already started bot/app previously)
    // must NEVER be linked to an inviter or grant inviter rewards when clicking an invite link later.
    // Only set social_campaign_code if not already set (first-time attribution)
    if (!existing.social_campaign_code && socialCampaignCode) {
      updatePayload.social_campaign_code = socialCampaignCode;
    }
    const { data, error } = await supabase
      .from('users')
      .update(updatePayload)
      .eq('telegram_id', user.id.toString())
      .select().single();
    if (error) {
      // Fallback without room_id in case column is not yet in schema
      const fallback = await supabase
        .from('users')
        .update({ username: user.username || user.first_name, first_name: user.first_name })
        .eq('telegram_id', user.id.toString())
        .select().single();
      res.json({ user: fallback.data || existing });
      return;
    }
    res.json({ user: data });
  } else {
    // New user: fetch welcome bonus from settings (default 0)
    const { data: settingRow } = await supabase.from('settings').select('value').eq('key', 'welcome_bonus_amount').maybeSingle();
    const welcomeBonus = settingRow && !isNaN(Number(settingRow.value)) ? Number(settingRow.value) : 0;

    const insertPayload: any = {
      telegram_id: user.id.toString(),
      username: user.username || user.first_name,
      first_name: user.first_name,
      main_balance: 0,
      bonus_balance: welcomeBonus,
      room_id: defaultRoomId,
    };
    if (resolvedInviterUuid) {
      insertPayload.inviter_id = resolvedInviterUuid; // Store promoter UUID!
    }
    if (socialCampaignCode) {
      insertPayload.social_campaign_code = socialCampaignCode;
    }
    const { data, error } = await supabase
      .from('users')
      .insert(insertPayload)
      .select().single();
    if (error) {
      delete insertPayload.room_id;
      delete insertPayload.inviter_id;
      delete insertPayload.social_campaign_code;
      const fallback = await supabase.from('users').insert(insertPayload).select().single();
      if (fallback.error) { res.status(500).json({ error: fallback.error.message }); return; }
      res.json({ user: fallback.data });
      return;
    }
    res.json({ user: data });
  }
});

// ── GET /api/auth/admin-pwa-device — Inspect single-device PWA lock & 5m session ──
router.get('/admin-pwa-device', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const { data: user } = await supabase
      .from('users')
      .select('role')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (!user || user.role !== 'admin') {
      res.status(403).json({ error: 'Admin access only' });
      return;
    }

    const device = await getAdminPwaDeviceStatus(telegramId);
    res.json({ device, auth_source: req.authSource || 'telegram' });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to inspect Admin PWA device lock' });
  }
});

// ── DELETE /api/auth/admin-pwa-device — Telegram-only reset/remove of bound PWA device ──
router.delete('/admin-pwa-device', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    if (req.authSource !== 'telegram') {
      res.status(403).json({
        error: 'For security, removing a bound Admin PWA device can only be done inside Telegram → Admin Settings.',
      });
      return;
    }

    const telegramId = req.telegramUser!.id.toString();
    const { data: user } = await supabase
      .from('users')
      .select('role')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (!user || user.role !== 'admin') {
      res.status(403).json({ error: 'Admin access only' });
      return;
    }

    await revokeAdminPwaDevice(telegramId);
    res.json({
      success: true,
      message: 'Bound PWA device removed. Active PWA sessions are logged out and a new device can now sign in.',
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to remove bound Admin PWA device' });
  }
});

// ── GET /api/auth/staff-lock — Inspect Admin / Worker Screen Lock settings ────
router.get('/staff-lock', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const { data: user, error } = await supabase
      .from('users')
      .select('role, password_hash')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (error || !user || (user.role !== 'admin' && user.role !== 'worker')) {
      res.status(403).json({ error: 'Admin or Worker access only' });
      return;
    }

    const config = await getPublicStaffLockConfig(telegramId, Boolean(user.password_hash));
    res.json({ config });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load screen lock configuration' });
  }
});

// ── PUT /api/auth/staff-lock — Configure Admin / Worker Screen Lock (PIN / Pattern / Phone / Password) ──
router.put('/staff-lock', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const { data: user, error } = await supabase
      .from('users')
      .select('role, password_hash')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (error || !user || (user.role !== 'admin' && user.role !== 'worker')) {
      res.status(403).json({ error: 'Admin or Worker access only' });
      return;
    }

    const { lock_mode, pin, pattern, clear_pin, clear_pattern, auto_lock_minutes } = req.body || {};
    const existing = await readStaffLockRecord(telegramId);

    let pinHash = existing?.pin_hash || null;
    let patternHash = existing?.pattern_hash || null;

    if (clear_pin) {
      pinHash = null;
    }
    if (clear_pattern) {
      patternHash = null;
    }

    if (typeof pin === 'string' && pin.trim() !== '') {
      const cleanPin = pin.trim();
      if (!/^\d{4,6}$/.test(cleanPin)) {
        res.status(400).json({ error: 'PIN must be 4 to 6 numeric digits.' });
        return;
      }
      pinHash = hashPassword(cleanPin);
    }

    if (typeof pattern === 'string' && pattern.trim() !== '') {
      const cleanPattern = pattern.trim();
      const parts = cleanPattern.split('-').filter(Boolean);
      const uniqueDots = new Set(parts);
      if (parts.length < 4 || uniqueDots.size !== parts.length || parts.some((p) => !/^[0-8]$/.test(p))) {
        res.status(400).json({ error: 'Pattern must connect at least 4 dots.' });
        return;
      }
      patternHash = hashPassword(cleanPattern);
    }

    const allowedModes: StaffLockMode[] = ['password', 'pin', 'pattern', 'phone'];
    let nextMode: StaffLockMode = existing?.lock_mode || 'password';
    if (typeof lock_mode === 'string' && allowedModes.includes(lock_mode as StaffLockMode)) {
      nextMode = lock_mode as StaffLockMode;
    } else if (typeof pattern === 'string' && pattern.trim() !== '') {
      nextMode = 'pattern';
    } else if (typeof pin === 'string' && pin.trim() !== '') {
      nextMode = 'pin';
    }

    if (nextMode === 'pin' && !pinHash) {
      res.status(400).json({ error: 'Please set a 4–6 digit PIN first.' });
      return;
    }
    if (nextMode === 'pattern' && !patternHash) {
      res.status(400).json({ error: 'Please draw a Pattern first.' });
      return;
    }

    const nextAutoLock =
      auto_lock_minutes !== undefined && auto_lock_minutes !== null
        ? Math.max(0, Math.min(120, Math.floor(Number(auto_lock_minutes) || 0)))
        : existing?.auto_lock_minutes || 0;

    await writeStaffLockRecord(telegramId, {
      telegram_id: telegramId,
      lock_mode: nextMode,
      pin_hash: pinHash,
      pattern_hash: patternHash,
      auto_lock_minutes: nextAutoLock,
      updated_at: new Date().toISOString(),
    });

    const config = await getPublicStaffLockConfig(telegramId, Boolean(user.password_hash));
    res.json({ success: true, config });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to save screen lock settings' });
  }
});

// ── POST /api/auth/verify-unlock — Verify Password, PIN, or Pattern to Unlock Screen ──
router.post('/verify-unlock', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const { data: user, error } = await supabase
      .from('users')
      .select('role, password_hash')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (error || !user || (user.role !== 'admin' && user.role !== 'worker')) {
      res.status(403).json({ error: 'Admin or Worker access only' });
      return;
    }

    const method = String(req.body?.method || 'password').trim();
    const secret = String(req.body?.secret || '');
    if (!secret) {
      res.status(400).json({ error: 'Please enter your unlock code.' });
      return;
    }

    if (method === 'password') {
      if (!user.password_hash) {
        res.status(400).json({ error: 'No password has been set on this account yet.' });
        return;
      }
      if (!verifyPassword(secret.trim(), user.password_hash) && !verifyPassword(secret, user.password_hash)) {
        res.status(401).json({ error: 'Incorrect password. Please try again.' });
        return;
      }
      res.json({ success: true });
      return;
    }

    const lockRec = await readStaffLockRecord(telegramId);
    if (method === 'pin') {
      if (!lockRec?.pin_hash) {
        res.status(400).json({ error: 'No PIN is configured. Unlock with Password or Pattern instead.' });
        return;
      }
      if (!verifyPassword(secret.trim(), lockRec.pin_hash)) {
        res.status(401).json({ error: 'Incorrect PIN. Please try again.' });
        return;
      }
      res.json({ success: true });
      return;
    }

    if (method === 'pattern') {
      if (!lockRec?.pattern_hash) {
        res.status(400).json({ error: 'No Pattern is configured. Unlock with Password or PIN instead.' });
        return;
      }
      if (!verifyPassword(secret.trim(), lockRec.pattern_hash)) {
        res.status(401).json({ error: 'Wrong pattern. Please try again.' });
        return;
      }
      res.json({ success: true });
      return;
    }

    res.status(400).json({ error: 'Unsupported unlock method.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Verification failed' });
  }
});

export default router;
