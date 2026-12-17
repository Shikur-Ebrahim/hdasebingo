import crypto from 'crypto';
import { Router, Response, NextFunction } from 'express';
import { AuthRequest, validateTelegramAuth, verifyPwaToken } from '../middleware/auth';
import { supabase } from '../services/supabase';
import {
  claimActiveBonusDrop,
  createBonusDropAdmin,
  deleteBonusDropAdmin,
  editBonusDropAdmin,
  getActiveBonusDropForUser,
  listAllBonusDropsAdmin,
  updateBonusDropAdmin,
} from '../services/bonusDropService';

const router = Router();

function extractOptionalTelegramId(req: AuthRequest): string | null {
  try {
    const initData = req.headers['x-telegram-init-data'] as string;
    if (initData && initData.trim() !== '') {
      const params = new URLSearchParams(initData);
      const hash = params.get('hash');
      params.delete('hash');
      const dataCheckString = Array.from(params.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${v}`)
        .join('\n');
      const secretKey = crypto.createHmac('sha256', 'WebAppData').update(process.env.BOT_TOKEN!).digest();
      const expectedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
      if (expectedHash === hash) {
        const userData = params.get('user');
        if (userData) {
          const parsed = JSON.parse(decodeURIComponent(userData));
          if (parsed?.id) return String(parsed.id);
        }
      }
    }

    const authHeader = req.headers['authorization'] as string;
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const pwaToken =
      (req.headers['x-pwa-auth'] as string) ||
      (req.headers['x-pwa-token'] as string) ||
      bearer;
    if (pwaToken) {
      const payload = verifyPwaToken(pwaToken);
      if (payload?.telegram_id) return String(payload.telegram_id);
    }
  } catch {}
  return null;
}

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

// ── GET /api/bonus/active — public/authed: current live bonus drop if active ──
router.get('/active', async (req: AuthRequest, res: Response) => {
  try {
    const telegramId = extractOptionalTelegramId(req);
    const result = await getActiveBonusDropForUser(telegramId);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to check active bonus drop' });
  }
});

// ── POST /api/bonus/claim — player claims reward strictly into bonus_balance ──
router.post('/claim', validateTelegramAuth, async (req: AuthRequest, res: Response) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const { drop_id } = req.body || {};
    const result = await claimActiveBonusDrop(drop_id, telegramId);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Could not claim bonus' });
  }
});

// ── ADMIN ROUTES ──────────────────────────────────────────────────────────────
router.get('/admin/drops', validateTelegramAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const data = await listAllBonusDropsAdmin();
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load bonus drops' });
  }
});

router.post('/admin/drops', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const drop = await createBonusDropAdmin({
      ...(req.body || {}),
      created_by: req.telegramUser!.id.toString(),
    });
    res.json({ success: true, drop });
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Failed to create bonus drop' });
  }
});

router.put('/admin/drops/:id', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const body = req.body || {};
    if (body.action === 'start_now' || body.action === 'stop') {
      const drop = await updateBonusDropAdmin(req.params.id, body.action);
      res.json({ success: true, drop });
      return;
    }
    const drop = await editBonusDropAdmin(req.params.id, body);
    res.json({ success: true, drop });
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Failed to update bonus drop' });
  }
});

router.delete('/admin/drops/:id', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const result = await deleteBonusDropAdmin(req.params.id);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Failed to delete bonus drop' });
  }
});

export default router;
