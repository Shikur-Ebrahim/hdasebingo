import { Router } from 'express';
import { AuthRequest, validateTelegramAuth } from '../middleware/auth';
import { supabase } from '../services/supabase';
import { notifyWorkersDeposit } from '../services/botNotifications';
import {
  clearUserDepositSession,
  enrichDepositMethodsWithWorkers,
  getOrAssignUserDepositMethods,
  isMissingRoutingColumnError,
  saveDepositWorkerFallback,
  trackUserDepositOpen,
} from '../services/workerRouting';
import { enrichDepositsWithMeta } from '../services/depositMeta';

const router = Router();

router.use(validateTelegramAuth);

// GET /api/deposit/methods — return strictly ONE fairly-assigned worker's methods (locked with priority until submit)
router.get('/methods', async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    const assignment = await getOrAssignUserDepositMethods(telegramId);
    res.json(assignment);
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to load deposit methods' });
  }
});

// POST /api/deposit/track-open — record when user opens or copies an account number
router.post('/track-open', async (req: AuthRequest, res) => {
  try {
    const telegramId = req.telegramUser!.id.toString();
    await trackUserDepositOpen(telegramId, req.body?.method_id || null);
    res.json({ ok: true });
  } catch {
    res.json({ ok: false });
  }
});

// POST /api/deposit/request — submit a deposit request
router.post('/request', async (req: AuthRequest, res) => {
  const telegramId = req.telegramUser!.id.toString();
  const { method_id, amount, screenshot_url, transaction_ref, ft_number } = req.body;

  if (!method_id || !amount) {
    res.status(400).json({ error: 'method_id and amount are required' });
    return;
  }

  const cleanTxRef = (transaction_ref || ft_number || '').trim();
  const cleanScreenshotUrl = (screenshot_url || '').trim();

  // User must provide either a screenshot OR an FT / Transaction reference
  if (!cleanScreenshotUrl && !cleanTxRef) {
    res.status(400).json({ error: 'Please provide a payment screenshot or transaction FT number/SMS' });
    return;
  }

  // Check if user already has a pending deposit
  const { data: existingPending } = await supabase
    .from('deposits')
    .select('id')
    .eq('telegram_id', telegramId)
    .eq('status', 'pending')
    .maybeSingle();

  if (existingPending) {
    res.status(400).json({ error: 'You already have a pending deposit. Please wait for approval.' });
    return;
  }

  // Check min deposit and get method details + assigned worker
  const { data: rawMethod } = await supabase
    .from('deposit_methods')
    .select('*')
    .eq('id', method_id)
    .maybeSingle();

  if (!rawMethod) {
    res.status(400).json({ error: 'Selected deposit method not found.' });
    return;
  }

  const [method] = await enrichDepositMethodsWithWorkers([rawMethod]);

  if (method && Number(amount) < Number(method.min_deposit || 0)) {
    res.status(400).json({ error: `Minimum deposit is ${method.min_deposit} ETB` });
    return;
  }

  const assignedWorkerId = method?.worker_telegram_id ? String(method.worker_telegram_id).trim() : null;
  const assignedWorkerName = method?.worker_name ? String(method.worker_name).trim() : null;

  // Prepare payload
  const insertPayload: any = {
    telegram_id: telegramId,
    method_id,
    amount,
    screenshot_url: cleanScreenshotUrl || (cleanTxRef ? `ft:${cleanTxRef}` : null),
    status: 'pending',
  };
  if (cleanTxRef) {
    insertPayload.transaction_ref = cleanTxRef;
  }
  if (assignedWorkerId) {
    insertPayload.assigned_worker_id = assignedWorkerId;
    insertPayload.assigned_worker_name = assignedWorkerName;
  }

  let { data, error } = await supabase
    .from('deposits')
    .insert([insertPayload])
    .select()
    .single();

  // Graceful fallback if transaction_ref or worker routing columns do not exist yet
  let usedRoutingFallback = false;
  if (error && (error.message?.includes('transaction_ref') || isMissingRoutingColumnError(error))) {
    if (error.message?.includes('transaction_ref')) delete insertPayload.transaction_ref;
    if (isMissingRoutingColumnError(error)) {
      delete insertPayload.assigned_worker_id;
      delete insertPayload.assigned_worker_name;
      usedRoutingFallback = true;
    }
    const retry = await supabase
      .from('deposits')
      .insert([insertPayload])
      .select()
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error) { res.status(500).json({ error: error.message }); return; }

  if (data?.id && assignedWorkerId && usedRoutingFallback) {
    await saveDepositWorkerFallback(data.id, {
      assigned_worker_id: assignedWorkerId,
      assigned_worker_name: assignedWorkerName,
    });
  }

  // Clear user's sticky worker session only after successful submission so future deposits rotate fairly
  await clearUserDepositSession(telegramId, assignedWorkerId);

  // Notify ONLY the assigned worker (or fallback to all deposit workers for unassigned legacy methods)
  const typeLabels: Record<string, string> = {
    cbe: '🏦 Commercial Bank of Ethiopia',
    boa: '🏛️ Bank of Abyssinia',
    telebirr: '📱 Telebirr',
    mpesa: '💚 M-Pesa',
  };
  const methodName = method ? (typeLabels[method.type] || method.name) : 'Unknown';

  await notifyWorkersDeposit({
    depositId: data.id,
    telegramId,
    username: req.telegramUser?.username,
    firstName: req.telegramUser?.first_name,
    amount: Number(amount),
    methodName,
    accountName: method?.name,
    accountNumber: method?.account_number,
    assignedWorkerId,
    assignedWorkerName,
    screenshotUrl: cleanScreenshotUrl,
    txRef: cleanTxRef,
  });

  res.json({ success: true, deposit: data });
});

// GET /api/deposit/history — user's deposit history
router.get('/history', async (req: AuthRequest, res) => {
  const telegramId = req.telegramUser!.id.toString();
  const { data, error } = await supabase
    .from('deposits')
    .select('*, deposit_methods(type, name)')
    .eq('telegram_id', telegramId)
    .order('created_at', { ascending: false })
    .limit(20);

  if (error) { res.status(500).json({ error: error.message }); return; }
  const enriched = await enrichDepositsWithMeta(data || []);
  res.json(enriched);
});

export default router;
