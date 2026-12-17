import { Router } from 'express';
import { AuthRequest, validateTelegramAuth } from '../middleware/auth';
import { supabase } from '../services/supabase';
import {
  DEFAULT_INVITER_RATE_PCT,
  buildInviterDetailsAnalytics,
} from '../services/inviterService';

const router = Router();

/**
 * GET /api/inviter/dashboard
 * Dedicated dashboard analytics, per-deposit commissions (85% playthrough progress),
 * invited players list, official HDASE referral links, and recent withdrawals.
 */
router.get('/dashboard', validateTelegramAuth, async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();

    let { data: inviter, error: userErr } = await supabase
      .from('users')
      .select('id, telegram_id, username, first_name, role, main_balance, bonus_balance, inviter_commission_rate, withdrawal_locked, password_hash, created_at')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (
      userErr &&
      (userErr.message?.includes('inviter_commission_rate') ||
        userErr.message?.includes('withdrawal_locked') ||
        userErr.message?.includes('password_hash'))
    ) {
      const fb = await supabase
        .from('users')
        .select('id, telegram_id, username, first_name, role, main_balance, bonus_balance, created_at')
        .eq('telegram_id', telegramId)
        .maybeSingle();
      inviter = fb.data
        ? {
            ...fb.data,
            inviter_commission_rate: DEFAULT_INVITER_RATE_PCT,
            withdrawal_locked: false,
            password_hash: null,
          }
        : null;
    }

    if (!inviter) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    if (inviter.role !== 'inviter' && inviter.role !== 'admin') {
      res.status(403).json({ error: 'Inviter access only' });
      return;
    }

    const details = await buildInviterDetailsAnalytics(inviter, null);
    res.json(details);
  } catch (err: any) {
    console.error('Error loading inviter dashboard:', err);
    res.status(500).json({ error: err.message || 'Failed to load inviter dashboard' });
  }
});

export default router;
