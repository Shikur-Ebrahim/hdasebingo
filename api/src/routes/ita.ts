import { Router, Response, NextFunction } from 'express';
import { AuthRequest, validateTelegramAuth } from '../middleware/auth';
import { supabase } from '../services/supabase';
import {
  announceItaRoundAdmin,
  buyItaTickets,
  cancelItaRoundAdmin,
  createItaRoundAdmin,
  getItaPublicState,
  listItaRoundsAdmin,
  scheduleItaDrawAdmin,
  startItaDrawNowAdmin,
} from '../services/itaService';

const router = Router();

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

// ── Public / Player endpoints ──────────────────────────────────────────────
router.get('/current', async (_req, res: Response) => {
  try {
    const state = await getItaPublicState();
    res.json(state);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load Ita lottery state' });
  }
});

router.post('/buy', validateTelegramAuth, async (req: AuthRequest, res: Response) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const { round_id, ticket_numbers, phone_number } = req.body || {};
    const result = await buyItaTickets({
      round_id,
      ticket_numbers: Array.isArray(ticket_numbers) ? ticket_numbers : [],
      telegram_id: telegramId,
      phone_override: phone_number,
    });
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Could not buy tickets' });
  }
});

// ── Admin endpoints ────────────────────────────────────────────────────────
router.get('/admin/rounds', validateTelegramAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const data = await listItaRoundsAdmin();
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load Ita rounds' });
  }
});

router.post('/admin/rounds', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const round = await createItaRoundAdmin({
      ...(req.body || {}),
      created_by: req.telegramUser!.id.toString(),
    });
    res.json({ success: true, round });
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Failed to create Ita round' });
  }
});

router.put('/admin/rounds/:id/schedule', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const {
      draw_at,
      draw_interval_seconds,
      announcement,
      max_tickets_per_user,
      preset_winner_1,
      preset_winner_2,
      preset_winner_3,
    } = req.body || {};
    const hasPresets =
      preset_winner_1 !== undefined ||
      preset_winner_2 !== undefined ||
      preset_winner_3 !== undefined;
    const round = await scheduleItaDrawAdmin(
      req.params.id,
      draw_at || null,
      draw_interval_seconds,
      announcement,
      max_tickets_per_user,
      hasPresets
        ? { w1: preset_winner_1, w2: preset_winner_2, w3: preset_winner_3 }
        : undefined
    );
    res.json({ success: true, round });
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Failed to schedule Ita draw' });
  }
});

router.post('/admin/rounds/:id/start-draw', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { draw_interval_seconds } = req.body || {};
    const round = await startItaDrawNowAdmin(req.params.id, draw_interval_seconds);
    res.json({ success: true, round });
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Failed to start draw' });
  }
});

router.post('/admin/rounds/:id/announce', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { message } = req.body || {};
    const round = await announceItaRoundAdmin(req.params.id, String(message || ''));
    res.json({ success: true, round });
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Failed to update announcement' });
  }
});

router.post('/admin/rounds/:id/cancel', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const round = await cancelItaRoundAdmin(req.params.id);
    res.json({ success: true, round });
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Failed to cancel Ita round' });
  }
});

export default router;
