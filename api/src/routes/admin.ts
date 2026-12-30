import { Router, Request, Response, NextFunction } from 'express';
import { AuthRequest, validateTelegramAuth, hashPassword } from '../middleware/auth';
import { supabase } from '../services/supabase';
import { getWithdrawalFeeSettings, saveWithdrawalFeeSettings, calculateWithdrawalFee } from '../services/withdrawalFee';
import { getAgencyWithdrawalFeeSettings, saveAgencyWithdrawalFeeSettings, calculateAgencyWithdrawalFee } from '../services/agencyWithdrawalFee';
import { checkAndAutoPostProofs, countUnpostedRealRows } from './channelProofs';
import { systemPlayerService, normalizeStakeConfigs, normalizeScheduleEnd } from '../services/systemPlayerService';
import { invalidatePoolsCache } from './bingo';
import { notifyWorkersDeposit, removeBotNotificationButtons, deleteBotNotificationMessages } from '../services/botNotifications';
import { getAllLoyaltyRewards, createLoyaltyReward, revokeLoyaltyReward } from '../services/loyaltyService';
import { trackInviterDepositPending, DEFAULT_INVITER_RATE_PCT, recordInviterActivationTimestamp } from '../services/inviterService';
import {
  enrichDepositMethodsWithWorkers,
  enrichDepositsWithWorkerRouting,
  getEatHourNow,
  getWorkerShiftSchedulesMap,
  isMethodActiveAtEatHour,
  isMissingRoutingColumnError,
  isTimeInWorkerSchedule,
  normalizeMethodSchedule,
  resolveWorkerDisplayName,
  saveDepositWorkerFallback,
  saveMethodScheduleFallback,
  saveMethodWorkerFallback,
} from '../services/workerRouting';
import { getFinancialAuditReport, fetchAllPaginatedRows } from '../services/financialAuditService';
import {
  enrichDepositsWithMeta,
  isMissingDepositMetaColumnError,
  removeDepositMetaFallback,
  saveDepositMetaFallback,
} from '../services/depositMeta';

const router = Router();

const BANK_NAMES: Record<string, string> = {
  cbe: 'Commercial Bank of Ethiopia (CBE)',
  boa: 'Bank of Abyssinia (BOA)',
  telebirr: 'Telebirr',
};

const requireAdmin = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const telegramId = req.telegramUser!.id.toString();
  
  // Attempt to select role and permissions. Fallback to just role if permissions column is missing.
  let { data, error } = await supabase.from('users').select('role, permissions, first_name, username').eq('telegram_id', telegramId).single();
  
  if (error && error.message.includes('permissions')) {
    const fallback = await supabase.from('users').select('role, first_name, username').eq('telegram_id', telegramId).single();
    if (fallback.data) {
      data = { ...fallback.data, permissions: {} };
    } else {
      data = null;
    }
  }
  
  if (!data || (data.role !== 'admin' && data.role !== 'worker')) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  
  (req as any).userRole = data.role;
  (req as any).workerPermissions = data.permissions || {};
  (req as any).callerTelegramId = telegramId;
  (req as any).callerDisplayName = data.first_name?.trim()
    ? `${data.first_name.trim()}${data.username ? ` (@${data.username.replace(/^@/, '')})` : ''}`
    : (data.username ? `@${data.username.replace(/^@/, '')}` : telegramId);

  if (data.role === 'admin') {
    return next();
  }

  // Worker permissions check
  const path = req.path;
  const perms = data.permissions || {};

  let allowed = false;
  if (path.startsWith('/stats')) allowed = true; // Allow workers to view stats dashboard
  else if (path.startsWith('/pending-counts')) allowed = true; // Workers always see pending counts
  else if (path.startsWith('/worker-deposits')) allowed = true; // Allow workers to search users & record direct deposits
  else if (path.startsWith('/deposit-methods') && req.method === 'GET') allowed = true; // Allow workers to view deposit methods
  else if (path.includes('deposit') && perms.deposits) allowed = true;
  else if (path.includes('withdraw') && perms.withdrawals) allowed = true;
  else if (path.startsWith('/users') && perms.users) allowed = true;
  else if (path.startsWith('/settings') && perms.settings) allowed = true;
  else if (path.startsWith('/profit-report')) allowed = true; // Allow workers to view profit report
  else if (path.startsWith('/audit/worker-balance')) allowed = true; // Workers see net remaining balance
  else if (path.startsWith('/worker-transfers') && !path.includes('/review')) allowed = true; // Workers can submit/view transfers
  else if (path.startsWith('/manager-accounts') && req.method === 'GET') allowed = true; // Workers view manager accounts
  else if (path.startsWith('/games') && perms.games) allowed = true;
  else if (path.startsWith('/system-pro')) allowed = true;
  else if (path.startsWith('/loyalty-rewards')) allowed = true;
  
  // Explicitly deny these to anyone but admin
  if (
    path.startsWith('/workers') || 
    (path.startsWith('/deposit-methods') && req.method !== 'GET') || 
    path.startsWith('/withdrawal-methods')
  ) {
    allowed = false;
  }

  if (!allowed) {
    res.status(403).json({ error: 'Access denied. Missing permission.' });
    return;
  }

  next();
};

router.use(validateTelegramAuth);
router.use(requireAdmin);

const HIDDEN_DEPOSIT_METHODS_KEY = 'hidden_deleted_deposit_method_ids';

async function getHiddenDeletedDepositMethodIds(): Promise<Set<string>> {
  try {
    const { data } = await supabase
      .from('settings')
      .select('value')
      .eq('key', HIDDEN_DEPOSIT_METHODS_KEY)
      .maybeSingle();
    if (!data?.value) return new Set();
    const parsed = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
    if (Array.isArray(parsed)) {
      return new Set(parsed.map((id) => String(id)));
    }
  } catch {}
  return new Set();
}

async function addHiddenDeletedDepositMethodId(id: string): Promise<void> {
  const existing = await getHiddenDeletedDepositMethodIds();
  existing.add(String(id));
  await supabase
    .from('settings')
    .upsert(
      {
        key: HIDDEN_DEPOSIT_METHODS_KEY,
        value: JSON.stringify(Array.from(existing)),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );
}

// Get all deposit methods (excluding safely archived/deleted ones)
router.get('/deposit-methods', async (_req, res) => {
  const [{ data, error }, hiddenIds] = await Promise.all([
    supabase
      .from('deposit_methods')
      .select('*')
      .order('created_at', { ascending: false }),
    getHiddenDeletedDepositMethodIds(),
  ]);

  if (error) { res.status(500).json({ error: error.message }); return; }
  const visible = (data || []).filter((m: any) => !hiddenIds.has(String(m.id)));
  const enriched = await enrichDepositMethodsWithWorkers(visible);
  res.json(enriched);
});

// Create a deposit method (worker assignment + 0-24h shift schedule)
router.post('/deposit-methods', async (req, res) => {
  const { type, name, account_number, logo_url, min_deposit, worker_telegram_id, start_hour, end_hour } = req.body || {};
  const cleanWorkerId = String(worker_telegram_id || '').trim();
  if (!cleanWorkerId) {
    res.status(400).json({ error: 'Please select a worker from the dropdown list.' });
    return;
  }

  const workerInfo = await resolveWorkerDisplayName(cleanWorkerId);
  if (!workerInfo.exists || (workerInfo.role !== 'worker' && workerInfo.role !== 'admin')) {
    res.status(400).json({ error: 'Selected worker was not found or does not have worker role.' });
    return;
  }

  const sched = normalizeMethodSchedule(start_hour, end_hour);
  const { hour: eatHour } = getEatHourNow();

  const insertRow: any = {
    type,
    name,
    account_number,
    logo_url,
    min_deposit,
    worker_telegram_id: workerInfo.telegram_id,
    worker_name: workerInfo.worker_name,
    start_hour: sched.start_hour,
    end_hour: sched.end_hour,
  };

  let { data, error } = await supabase
    .from('deposit_methods')
    .insert([insertRow])
    .select().single();

  let usedWorkerFallback = false;
  let usedScheduleFallback = false;
  if (error && isMissingRoutingColumnError(error)) {
    const errMsg = String(error.message || '').toLowerCase();
    const retryRow: any = {
      type,
      name,
      account_number,
      logo_url,
      min_deposit,
    };
    if (!errMsg.includes('worker_telegram_id') && !errMsg.includes('worker_name')) {
      retryRow.worker_telegram_id = workerInfo.telegram_id;
      retryRow.worker_name = workerInfo.worker_name;
    } else {
      usedWorkerFallback = true;
    }
    if (!errMsg.includes('start_hour') && !errMsg.includes('end_hour')) {
      retryRow.start_hour = sched.start_hour;
      retryRow.end_hour = sched.end_hour;
    } else {
      usedScheduleFallback = true;
    }
    let retry = await supabase.from('deposit_methods').insert([retryRow]).select().single();
    if (retry.error && isMissingRoutingColumnError(retry.error)) {
      usedWorkerFallback = true;
      usedScheduleFallback = true;
      retry = await supabase
        .from('deposit_methods')
        .insert([{ type, name, account_number, logo_url, min_deposit }])
        .select()
        .single();
    }
    data = retry.data;
    error = retry.error;
  }

  if (error) { res.status(500).json({ error: error.message }); return; }
  if (data?.id && usedWorkerFallback) {
    await saveMethodWorkerFallback(data.id, workerInfo.telegram_id, workerInfo.worker_name);
  }
  if (data?.id && usedScheduleFallback) {
    await saveMethodScheduleFallback(data.id, sched);
  }
  res.json({
    ...data,
    worker_telegram_id: workerInfo.telegram_id,
    worker_name: workerInfo.worker_name,
    start_hour: sched.start_hour,
    end_hour: sched.end_hour,
    is_full_24h: sched.start_hour === 0 && sched.end_hour === 24,
    is_in_shift: isMethodActiveAtEatHour(sched, eatHour),
  });
});

// Update a deposit method (worker assignment + 0-24h shift schedule)
router.put('/deposit-methods/:id', async (req, res) => {
  const { type, name, account_number, logo_url, min_deposit, is_active, worker_telegram_id, start_hour, end_hour } = req.body || {};
  const cleanWorkerId = String(worker_telegram_id || '').trim();
  if (!cleanWorkerId) {
    res.status(400).json({ error: 'Please select a worker from the dropdown list.' });
    return;
  }

  const workerInfo = await resolveWorkerDisplayName(cleanWorkerId);
  if (!workerInfo.exists || (workerInfo.role !== 'worker' && workerInfo.role !== 'admin')) {
    res.status(400).json({ error: 'Selected worker was not found or does not have worker role.' });
    return;
  }

  const sched = normalizeMethodSchedule(start_hour, end_hour);
  const { hour: eatHour } = getEatHourNow();

  const updateRow: any = {
    type,
    name,
    account_number,
    logo_url,
    min_deposit,
    is_active,
    worker_telegram_id: workerInfo.telegram_id,
    worker_name: workerInfo.worker_name,
    start_hour: sched.start_hour,
    end_hour: sched.end_hour,
    updated_at: new Date(),
  };

  let { data, error } = await supabase
    .from('deposit_methods')
    .update(updateRow)
    .eq('id', req.params.id)
    .select().single();

  let usedWorkerFallback = false;
  let usedScheduleFallback = false;
  if (error && isMissingRoutingColumnError(error)) {
    const errMsg = String(error.message || '').toLowerCase();
    const retryRow: any = {
      type,
      name,
      account_number,
      logo_url,
      min_deposit,
      is_active,
      updated_at: new Date(),
    };
    if (!errMsg.includes('worker_telegram_id') && !errMsg.includes('worker_name')) {
      retryRow.worker_telegram_id = workerInfo.telegram_id;
      retryRow.worker_name = workerInfo.worker_name;
    } else {
      usedWorkerFallback = true;
    }
    if (!errMsg.includes('start_hour') && !errMsg.includes('end_hour')) {
      retryRow.start_hour = sched.start_hour;
      retryRow.end_hour = sched.end_hour;
    } else {
      usedScheduleFallback = true;
    }
    let retry = await supabase
      .from('deposit_methods')
      .update(retryRow)
      .eq('id', req.params.id)
      .select()
      .single();
    if (retry.error && isMissingRoutingColumnError(retry.error)) {
      usedWorkerFallback = true;
      usedScheduleFallback = true;
      retry = await supabase
        .from('deposit_methods')
        .update({ type, name, account_number, logo_url, min_deposit, is_active, updated_at: new Date() })
        .eq('id', req.params.id)
        .select()
        .single();
    }
    data = retry.data;
    error = retry.error;
  }

  if (error) { res.status(500).json({ error: error.message }); return; }
  if (data?.id && usedWorkerFallback) {
    await saveMethodWorkerFallback(data.id, workerInfo.telegram_id, workerInfo.worker_name);
  }
  if (data?.id && usedScheduleFallback) {
    await saveMethodScheduleFallback(data.id, sched);
  } else if (data?.id) {
    // Keep fallback synchronized if previously stored before migration
    await saveMethodScheduleFallback(data.id, sched).catch(() => {});
  }
  res.json({
    ...data,
    worker_telegram_id: workerInfo.telegram_id,
    worker_name: workerInfo.worker_name,
    start_hour: sched.start_hour,
    end_hour: sched.end_hour,
    is_full_24h: sched.start_hour === 0 && sched.end_hour === 24,
    is_in_shift: isMethodActiveAtEatHour(sched, eatHour),
  });
});

// Toggle deposit method active / deactivated state (never shown to users when deactivated)
router.patch('/deposit-methods/:id/toggle', async (req, res) => {
  try {
    const methodId = req.params.id;
    const { is_active } = req.body || {};
    let nextActive = typeof is_active === 'boolean' ? is_active : undefined;

    if (nextActive === undefined) {
      const { data: current, error: fetchErr } = await supabase
        .from('deposit_methods')
        .select('is_active')
        .eq('id', methodId)
        .maybeSingle();
      if (fetchErr || !current) {
        res.status(404).json({ error: 'Deposit method not found' });
        return;
      }
      nextActive = !current.is_active;
    }

    const { data, error } = await supabase
      .from('deposit_methods')
      .update({ is_active: nextActive, updated_at: new Date() })
      .eq('id', methodId)
      .select()
      .single();

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json({ success: true, method: data });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to toggle deposit method' });
  }
});

// Delete a deposit method WITHOUT affecting any user's deposit history
router.delete('/deposit-methods/:id', async (req, res) => {
  const methodId = req.params.id;
  try {
    const { count: depositRefCount, error: countErr } = await supabase
      .from('deposits')
      .select('id', { count: 'exact', head: true })
      .eq('method_id', methodId);

    const hasHistory = !countErr && Number(depositRefCount || 0) > 0;

    if (hasHistory) {
      // Soft-archive: deactivate so NO user ever sees it, hide from Admin list,
      // and keep the DB row so every user's deposit history stays 100% intact!
      const { error: updErr } = await supabase
        .from('deposit_methods')
        .update({ is_active: false, updated_at: new Date() })
        .eq('id', methodId);
      if (updErr) {
        res.status(500).json({ error: updErr.message });
        return;
      }
      await Promise.all([
        addHiddenDeletedDepositMethodId(methodId),
        saveMethodWorkerFallback(methodId, null, null),
        saveMethodScheduleFallback(methodId, null),
      ]);
      res.json({
        success: true,
        archived: true,
        message: 'Deposit method removed completely. Existing user deposit history is safely preserved.',
      });
      return;
    }

    // No deposits reference it — try hard delete first
    const { error: delErr } = await supabase.from('deposit_methods').delete().eq('id', methodId);
    if (delErr) {
      // Fallback: if FK constraint still blocks delete, safely archive + hide instead of failing
      const errCode = (delErr as any).code || '';
      const errMsg = String(delErr.message || '').toLowerCase();
      if (errCode === '23503' || errMsg.includes('foreign key') || errMsg.includes('violates')) {
        const { error: updErr } = await supabase
          .from('deposit_methods')
          .update({ is_active: false, updated_at: new Date() })
          .eq('id', methodId);
        if (updErr) {
          res.status(500).json({ error: updErr.message });
          return;
        }
        await Promise.all([
          addHiddenDeletedDepositMethodId(methodId),
          saveMethodWorkerFallback(methodId, null, null),
          saveMethodScheduleFallback(methodId, null),
        ]);
        res.json({
          success: true,
          archived: true,
          message: 'Deposit method removed completely. Existing user deposit history is safely preserved.',
        });
        return;
      }
      res.status(500).json({ error: delErr.message });
      return;
    }

    await Promise.all([
      saveMethodWorkerFallback(methodId, null, null),
      saveMethodScheduleFallback(methodId, null),
    ]);
    res.json({ success: true, archived: false });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to delete deposit method' });
  }
});

// ─── WITHDRAWAL METHODS ───────────────────────────────────────────────────────

// Get all withdrawal methods
router.get('/withdrawal-methods', async (req, res) => {
  const { data, error } = await supabase
    .from('withdrawal_methods')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data);
});

// Create a withdrawal method
router.post('/withdrawal-methods', async (req, res) => {
  const { type, logo_url, min_withdrawal } = req.body;
  const { data, error } = await supabase
    .from('withdrawal_methods')
    .insert([{ type, logo_url, min_withdrawal }])
    .select().single();
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data);
});

// Update a withdrawal method
router.put('/withdrawal-methods/:id', async (req, res) => {
  const { type, logo_url, min_withdrawal, is_active } = req.body;
  const { data, error } = await supabase
    .from('withdrawal_methods')
    .update({ type, logo_url, min_withdrawal, is_active, updated_at: new Date() })
    .eq('id', req.params.id)
    .select().single();
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data);
});

// Delete a withdrawal method
router.delete('/withdrawal-methods/:id', async (req, res) => {
  const { error } = await supabase.from('withdrawal_methods').delete().eq('id', req.params.id);
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true });
});

// ─── PENDING COUNTS (for worker badge — isolated per worker) ────────────────────
router.get('/pending-counts', async (req, res) => {
  const userRole = (req as any).userRole;
  const callerId = String((req as any).callerTelegramId || '');
  const perms = (req as any).workerPermissions || {};

  if (userRole === 'worker') {
    const canDeposits = perms.deposits !== false;
    const canWithdrawals = perms.withdrawals !== false;

    let pendingDeposits = 0;
    if (canDeposits) {
      const dRes = await supabase
        .from('deposits')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'pending')
        .or(`assigned_worker_id.eq.${callerId},assigned_worker_id.is.null`);

      if (dRes.error && isMissingRoutingColumnError(dRes.error)) {
        const fbRes = await supabase.from('deposits').select('id, method_id').eq('status', 'pending');
        const enriched = await enrichDepositsWithWorkerRouting(fbRes.data || []);
        pendingDeposits = enriched.filter(d => !d.assigned_worker_id || String(d.assigned_worker_id) === callerId).length;
      } else {
        pendingDeposits = dRes.count ?? 0;
      }
    }

    let pendingWithdrawals = 0;
    if (canWithdrawals) {
      const wRes = await supabase.from('withdrawals').select('id', { count: 'exact', head: true }).eq('status', 'pending');
      pendingWithdrawals = wRes.count ?? 0;
    }

    res.json({
      pendingDeposits,
      pendingWithdrawals,
      pendingSystemPro: 0,
    });
    return;
  }

  const [dRes, wRes, pRes] = await Promise.all([
    supabase.from('deposits').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('withdrawals').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('pro_upgrade_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
  ]);
  res.json({
    pendingDeposits: dRes.count ?? 0,
    pendingWithdrawals: wRes.count ?? 0,
    pendingSystemPro: pRes.count ?? 0,
  });
});

// ─── DEPOSIT VERIFICATION ─────────────────────────────────────────────────────

const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;

/**
 * Compute UTC ISO boundaries aligned to 00:00:00.000 Ethiopian Time (EAT / UTC+3)
 * so "Today" and multi-day admin filters reset at midnight EAT instead of rolling 24h windows.
 */
export function getTimeFilterRangeIso(
  time?: string,
  nowMs: number = Date.now()
): { from: string | null; to: string | null } {
  if (!time || time === 'all') return { from: null, to: null };

  const eatNow = new Date(nowMs + EAT_OFFSET_MS);
  const y = eatNow.getUTCFullYear();
  const m = eatNow.getUTCMonth();
  const d = eatNow.getUTCDate();

  const eatMidnightUtcIso = (year: number, month: number, day: number) =>
    new Date(Date.UTC(year, month, day, 0, 0, 0, 0) - EAT_OFFSET_MS).toISOString();

  switch (time) {
    case 'today':
      return { from: eatMidnightUtcIso(y, m, d), to: null };
    case 'yesterday':
      return { from: eatMidnightUtcIso(y, m, d - 1), to: eatMidnightUtcIso(y, m, d) };
    case 'week':
      return { from: eatMidnightUtcIso(y, m, d - 7), to: null };
    case 'month':
      return { from: eatMidnightUtcIso(y, m - 1, d), to: null };
    case '3months':
    case '3month':
      return { from: eatMidnightUtcIso(y, m - 3, d), to: null };
    case '6months':
    case '6month':
      return { from: eatMidnightUtcIso(y, m - 6, d), to: null };
    case 'year':
      return { from: eatMidnightUtcIso(y - 1, m, d), to: null };
    default:
      return { from: null, to: null };
  }
}

// Helper: find matching telegram_ids in users table for fast search
async function findMatchingUserTelegramIds(rawSearch: string): Promise<string[]> {
  const clean = rawSearch.replace(/^@/, '').replace(/[,()]/g, '').trim();
  if (!clean) return [];
  const { data } = await supabase
    .from('users')
    .select('telegram_id')
    .or(`first_name.ilike.%${clean}%,username.ilike.%${clean}%,telegram_id.ilike.%${clean}%`)
    .limit(50);
  return (data || []).map((u: any) => String(u.telegram_id)).filter(Boolean);
}

// Get eligible deposit-verification workers ONLY (excludes withdrawal-only & inactive workers)
router.get('/deposits/workers', async (_req, res) => {
  try {
    let { data: workers, error } = await supabase
      .from('users')
      .select('id, telegram_id, username, first_name, role, status, permissions, created_at')
      .eq('role', 'worker')
      .order('created_at', { ascending: true });

    if (error && error.message?.includes('permissions')) {
      const fb = await supabase
        .from('users')
        .select('id, telegram_id, username, first_name, role, status, created_at')
        .eq('role', 'worker')
        .order('created_at', { ascending: true });
      workers = (fb.data || []).map((w: any) => ({ ...w, permissions: {} }));
    }

    const { data: rawMethods } = await supabase.from('deposit_methods').select('*').eq('is_active', true);
    const enrichedMethods = await enrichDepositMethodsWithWorkers(rawMethods || []);
    const methodsByWorker: Record<string, Array<{ id: string; type: string; name: string; account_number: string }>> = {};
    for (const m of enrichedMethods) {
      const wid = String((m as any).worker_telegram_id || '').trim();
      if (!wid) continue;
      if (!methodsByWorker[wid]) methodsByWorker[wid] = [];
      methodsByWorker[wid].push({ id: m.id, type: m.type, name: m.name, account_number: m.account_number });
    }

    const depositWorkers = (workers || [])
      .filter((w: any) => {
        if (String(w.status || 'active').toLowerCase() === 'inactive') return false;
        const perms = w.permissions || {};
        // Strict: exclude withdrawal-only workers (deposits === false)
        return perms.deposits !== false;
      })
      .map((w: any) => {
        const wid = String(w.telegram_id).trim();
        const display = w.first_name?.trim()
          ? `${w.first_name.trim()}${w.username ? ` (@${w.username.replace(/^@/, '')})` : ''}`
          : (w.username ? `@${w.username.replace(/^@/, '')}` : wid);
        return {
          telegram_id: wid,
          first_name: w.first_name || '',
          username: w.username || '',
          display_name: display,
          assigned_methods: methodsByWorker[wid] || [],
        };
      });

    res.json({ workers: depositWorkers });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Forward/Transfer a pending deposit to another eligible deposit worker & send them full notification
router.post('/deposits/:id/reassign-worker', async (req, res) => {
  try {
    const targetWorkerId = String(req.body?.target_worker_id || '').trim();
    if (!targetWorkerId) {
      res.status(400).json({ error: 'target_worker_id is required' });
      return;
    }

    const { data: rawDeposit, error: fetchErr } = await supabase
      .from('deposits')
      .select('*, deposit_methods(id, type, name, account_number), users!deposits_telegram_id_fkey(first_name, username)')
      .eq('id', req.params.id)
      .single();

    if (fetchErr || !rawDeposit) {
      res.status(404).json({ error: 'Deposit not found' });
      return;
    }

    if (rawDeposit.status !== 'pending') {
      res.status(400).json({ error: 'Only pending deposits can be transferred to another worker.' });
      return;
    }

    const [deposit] = await enrichDepositsWithWorkerRouting([rawDeposit]);
    const userRole = (req as any).userRole;
    const callerId = String((req as any).callerTelegramId || '');
    const callerDisplayName = String((req as any).callerDisplayName || callerId);

    if (
      userRole === 'worker' &&
      deposit.assigned_worker_id &&
      String(deposit.assigned_worker_id) !== callerId
    ) {
      res.status(403).json({
        error: `This deposit is assigned to ${deposit.assigned_worker_name || 'another worker'}. Only they or an Admin can forward it.`,
      });
      return;
    }

    // Validate target is an active worker with deposit verification permission
    let { data: targetUser, error: tErr } = await supabase
      .from('users')
      .select('telegram_id, first_name, username, role, status, permissions')
      .eq('telegram_id', targetWorkerId)
      .eq('role', 'worker')
      .maybeSingle();

    if (tErr && tErr.message?.includes('permissions')) {
      const fb = await supabase
        .from('users')
        .select('telegram_id, first_name, username, role, status')
        .eq('telegram_id', targetWorkerId)
        .eq('role', 'worker')
        .maybeSingle();
      targetUser = fb.data ? { ...fb.data, permissions: { deposits: true } } : null;
    }

    if (!targetUser || String(targetUser.status || 'active').toLowerCase() === 'inactive') {
      res.status(404).json({ error: 'Target worker is not active.' });
      return;
    }
    if ((targetUser as any).permissions?.deposits === false) {
      res.status(400).json({ error: 'Selected worker does not have deposit verification permission.' });
      return;
    }

    const targetDisplayName = targetUser.first_name?.trim()
      ? `${targetUser.first_name.trim()}${targetUser.username ? ` (@${targetUser.username.replace(/^@/, '')})` : ''}`
      : (targetUser.username ? `@${targetUser.username.replace(/^@/, '')}` : targetWorkerId);

    // Update deposit assigned_worker_id & assigned_worker_name atomically
    const { data: updatedDep, error: updErr } = await supabase
      .from('deposits')
      .update({
        assigned_worker_id: targetWorkerId,
        assigned_worker_name: targetDisplayName,
        updated_at: new Date().toISOString(),
      })
      .eq('id', req.params.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (updErr && isMissingRoutingColumnError(updErr)) {
      await saveDepositWorkerFallback(req.params.id, {
        assigned_worker_id: targetWorkerId,
        assigned_worker_name: targetDisplayName,
      });
    } else if (updErr) {
      res.status(500).json({ error: updErr.message });
      return;
    } else if (!updatedDep) {
      res.status(400).json({ error: 'Deposit is no longer pending.' });
      return;
    }

    // Delete old worker's stale Telegram alert buttons/messages, then send full forwarded alert to target worker
    await deleteBotNotificationMessages('deposit', req.params.id).catch(() => {});

    const typeLabels: Record<string, string> = {
      cbe: '🏦 Commercial Bank of Ethiopia',
      boa: '🏛️ Bank of Abyssinia',
      telebirr: '📱 Telebirr',
      mpesa: '💚 M-Pesa',
    };
    const dm = (rawDeposit as any).deposit_methods;
    const depUser = (rawDeposit as any).users;
    const methodName = dm ? (typeLabels[dm.type] || dm.name || 'Bank') : 'Unknown';
    const rawScreenshot = String(rawDeposit.screenshot_url || '').trim();
    const txRef = String(rawDeposit.transaction_ref || (rawScreenshot.startsWith('ft:') ? rawScreenshot.slice(3) : '')).trim();
    const screenshotUrl = rawScreenshot.startsWith('http') ? rawScreenshot : undefined;

    await notifyWorkersDeposit({
      depositId: rawDeposit.id,
      telegramId: String(rawDeposit.telegram_id),
      username: depUser?.username,
      firstName: depUser?.first_name,
      amount: Number(rawDeposit.amount || 0),
      methodName,
      accountName: dm?.name,
      accountNumber: dm?.account_number,
      assignedWorkerId: targetWorkerId,
      assignedWorkerName: targetDisplayName,
      forwardedByName: callerDisplayName,
      screenshotUrl,
      txRef,
    });

    res.json({
      success: true,
      assigned_worker_id: targetWorkerId,
      assigned_worker_name: targetDisplayName,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get deposits (supports fast paginated, status, time, and search filtering; isolated per assigned worker for workers)
router.get('/deposits', async (req, res) => {
  try {
    const userRole = (req as any).userRole;
    const callerId = String((req as any).callerTelegramId || '');
    const workerFilterParam = req.query.worker_id ? String(req.query.worker_id).trim() : '';
    const effectiveWorkerFilter = userRole === 'worker' ? callerId : workerFilterParam;

    const isPaginated = Boolean(
      req.query.paginated || req.query.status || req.query.limit || req.query.page || req.query.search || req.query.time
    );

    if (!isPaginated) {
      let q = supabase
        .from('deposits')
        .select('*, deposit_methods(type, name, logo_url), users!deposits_telegram_id_fkey(first_name, username, phone_number)')
        .order('created_at', { ascending: false })
        .limit(200);
      if (effectiveWorkerFilter) {
        q = q.or(`assigned_worker_id.eq.${effectiveWorkerFilter},assigned_worker_id.is.null`);
      }
      let { data, error } = await q;
      if (error && (isMissingRoutingColumnError(error) || error.message?.includes('phone_number'))) {
        const fb = await supabase
          .from('deposits')
          .select('*, deposit_methods(type, name, logo_url), users!deposits_telegram_id_fkey(first_name, username)')
          .order('created_at', { ascending: false })
          .limit(200);
        data = fb.data;
        error = fb.error;
      }
      if (error) { res.status(500).json({ error: error.message }); return; }
      let enriched = await enrichDepositsWithWorkerRouting(data || []);
      if (effectiveWorkerFilter) {
        enriched = enriched.filter(d => !d.assigned_worker_id || String(d.assigned_worker_id) === effectiveWorkerFilter);
      }
      res.json(enriched);
      return;
    }

    const status = String(req.query.status || 'pending');
    const time = String(req.query.time || 'all');
    const search = String(req.query.search || '').trim();
    const pageNum = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const defaultLimit = status === 'pending' ? 50 : 10;
    const limitNum = Math.min(100, Math.max(1, parseInt(String(req.query.limit || defaultLimit), 10) || defaultLimit));
    const from = (pageNum - 1) * limitNum;
    const to = from + limitNum - 1;

    const timeRange = getTimeFilterRangeIso(time);
    const matchedTids = search ? await findMatchingUserTelegramIds(search) : [];
    const cleanSearch = search.replace(/[,()]/g, '').trim();

    const buildQuery = (includeTxRef: boolean, includeWorkerDbFilter: boolean, includeUserPhone = true) => {
      const userCols = includeUserPhone ? 'first_name, username, phone_number' : 'first_name, username';
      let q = supabase
        .from('deposits')
        .select(`*, deposit_methods(type, name, logo_url), users!deposits_telegram_id_fkey(${userCols})`, { count: 'exact' });

      if (status && status !== 'all') {
        q = q.eq('status', status);
      }
      if (timeRange.from) {
        q = q.gte('created_at', timeRange.from);
      }
      if (timeRange.to) {
        q = q.lt('created_at', timeRange.to);
      }
      if (includeWorkerDbFilter && effectiveWorkerFilter) {
        if (userRole === 'worker') {
          if (status === 'rejected' || status === 'approved') {
            q = q.or(`assigned_worker_id.eq.${effectiveWorkerFilter},verified_by_worker_id.eq.${effectiveWorkerFilter}`);
          } else {
            q = q.or(`assigned_worker_id.eq.${effectiveWorkerFilter},assigned_worker_id.is.null`);
          }
        } else {
          q = q.eq('assigned_worker_id', effectiveWorkerFilter);
        }
      }
      if (cleanSearch) {
        const orParts: string[] = [
          `telegram_id.ilike.%${cleanSearch}%`,
          `screenshot_url.ilike.%${cleanSearch}%`,
        ];
        if (includeTxRef) {
          orParts.push(`transaction_ref.ilike.%${cleanSearch}%`);
        }
        if (matchedTids.length > 0) {
          orParts.push(`telegram_id.in.(${matchedTids.map(id => `"${id}"`).join(',')})`);
        }
        const numVal = Number(cleanSearch);
        if (!isNaN(numVal) && numVal > 0) {
          orParts.push(`amount.eq.${numVal}`);
        }
        q = q.or(orParts.join(','));
      }

      return q.order('created_at', { ascending: false }).range(from, to);
    };

    const buildPendingCountQuery = (includeWorkerDbFilter: boolean) => {
      let pq = supabase.from('deposits').select('id', { count: 'exact', head: true }).eq('status', 'pending');
      if (includeWorkerDbFilter && effectiveWorkerFilter) {
        if (userRole === 'worker') {
          pq = pq.or(`assigned_worker_id.eq.${effectiveWorkerFilter},assigned_worker_id.is.null`);
        } else {
          pq = pq.eq('assigned_worker_id', effectiveWorkerFilter);
        }
      }
      return pq;
    };

    const buildRejectedCountQuery = (includeWorkerDbFilter: boolean) => {
      let rq = supabase.from('deposits').select('id', { count: 'exact', head: true }).eq('status', 'rejected');
      if (includeWorkerDbFilter && effectiveWorkerFilter) {
        if (userRole === 'worker') {
          rq = rq.or(`assigned_worker_id.eq.${effectiveWorkerFilter},verified_by_worker_id.eq.${effectiveWorkerFilter}`);
        } else {
          rq = rq.eq('assigned_worker_id', effectiveWorkerFilter);
        }
      }
      return rq;
    };

    let usedRoutingFallback = false;
    let [listRes, pendingRes, rejectedRes] = await Promise.all([
      buildQuery(true, true),
      buildPendingCountQuery(true),
      buildRejectedCountQuery(true),
    ]);

    if (listRes.error && isMissingRoutingColumnError(listRes.error)) {
      usedRoutingFallback = true;
      // Fallback if migration 049 columns aren't created yet
      [listRes, pendingRes, rejectedRes] = await Promise.all([
        buildQuery(true, false, true),
        buildPendingCountQuery(false),
        buildRejectedCountQuery(false),
      ]);
      if (listRes.error && listRes.error.message?.includes('phone_number')) {
        listRes = await buildQuery(true, false, false);
      }
      if (listRes.error && listRes.error.message?.includes('transaction_ref')) {
        listRes = await buildQuery(false, false, false);
      }
    } else if (listRes.error && listRes.error.message?.includes('phone_number')) {
      listRes = await buildQuery(true, true, false);
      if (listRes.error && listRes.error.message?.includes('transaction_ref')) {
        listRes = await buildQuery(false, true, false);
      }
    } else if (listRes.error && listRes.error.message?.includes('transaction_ref')) {
      listRes = await buildQuery(false, true, true);
    }

    if (listRes.error) {
      res.status(500).json({ error: listRes.error.message });
      return;
    }

    let items = await enrichDepositsWithWorkerRouting(listRes.data || []);
    items = await enrichDepositsWithMeta(items);
    if (effectiveWorkerFilter) {
      items = items.filter(d => {
        const assignedId = String(d.assigned_worker_id || '');
        const verifiedId = String(d.verified_by_worker_id || '');
        if (userRole === 'worker') {
          if (d.status === 'pending') {
            return !assignedId || assignedId === effectiveWorkerFilter;
          }
          return assignedId === effectiveWorkerFilter || verifiedId === effectiveWorkerFilter;
        }
        return assignedId === effectiveWorkerFilter;
      });
    }
    const total = usedRoutingFallback && effectiveWorkerFilter ? items.length : (listRes.count || items.length);
    const pendingCount = usedRoutingFallback && effectiveWorkerFilter && status === 'pending'
      ? items.length
      : (pendingRes.count ?? 0);
    const rejectedCount = usedRoutingFallback && effectiveWorkerFilter && status === 'rejected'
      ? items.length
      : (rejectedRes.count ?? 0);

    res.json({
      items,
      total,
      pendingCount,
      rejectedCount,
      page: pageNum,
      limit: limitNum,
      hasMore: from + (listRes.data || []).length < total,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Approve deposit → add to user balance + mark approved + apply bonus + notify user
router.post('/deposits/:id/approve', async (req, res) => {
  const { data: rawDeposit, error: fetchErr } = await supabase
    .from('deposits').select('*').eq('id', req.params.id).single();
  if (fetchErr || !rawDeposit) { res.status(404).json({ error: 'Deposit not found' }); return; }

  const [deposit] = await enrichDepositsWithWorkerRouting([rawDeposit]);
  const userRole = (req as any).userRole;
  const callerId = String((req as any).callerTelegramId || '');
  const callerDisplayName = String((req as any).callerDisplayName || callerId);

  if (
    userRole === 'worker' &&
    deposit.assigned_worker_id &&
    String(deposit.assigned_worker_id) !== callerId
  ) {
    res.status(403).json({
      error: `This deposit is assigned to ${deposit.assigned_worker_name || 'another worker'}. Only they or an Admin can approve it.`,
    });
    return;
  }

  // Prevent double approval or approving a rejected deposit
  if (deposit.status === 'approved') {
    res.status(400).json({ error: 'This deposit has already been approved.' });
    return;
  }
  if (deposit.status === 'rejected') {
    res.status(400).json({ error: 'This deposit was already rejected.' });
    return;
  }

  // Check if this is their first approved deposit (excluding current)
  const { count: approvedCount } = await supabase
    .from('deposits')
    .select('*', { count: 'exact', head: true })
    .eq('telegram_id', deposit.telegram_id)
    .eq('status', 'approved')
    .neq('id', req.params.id);

  const isFirstDeposit = approvedCount === 0;
  const isSecondDeposit = approvedCount === 1;

  // Fetch depositor user record from public.users table
  const { data: depRecord, error: userFetchErr } = await supabase
    .from('users')
    .select('id, telegram_id, first_name, username, main_balance, bonus_balance, inviter_id')
    .eq('telegram_id', String(deposit.telegram_id).trim())
    .maybeSingle();

  if (userFetchErr || !depRecord) {
    res.status(404).json({ error: `User with Telegram ID ${deposit.telegram_id} not found in users table.` });
    return;
  }

  const originalAmount = Number(deposit.amount || 0);
  const rawApprovedAmount = req.body?.approved_amount ?? req.body?.amount;
  let depAmount = originalAmount;
  if (rawApprovedAmount !== undefined && rawApprovedAmount !== null && String(rawApprovedAmount).trim() !== '') {
    const parsedAmt = Number(rawApprovedAmount);
    if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      res.status(400).json({ error: 'Please enter a valid positive deposit amount to approve.' });
      return;
    }
    depAmount = Number(parsedAmt.toFixed(2));
  }
  const amountWasEdited = Math.abs(depAmount - originalAmount) > 0.001;

  let depositorBonus = 0;
  let inviterBonus = 0;
  let inviterId: string | null = null;
  let bonusReason = '';

  // 1. First & Second Deposit Bonus
  if (isFirstDeposit || isSecondDeposit) {
    const { data: allSettings } = await supabase.from('settings').select('key, value');
    const getSetting = (key: string, def: number | string) => {
      const row = allSettings?.find(s => s.key === key);
      return row ? row.value : def;
    };

    const firstDepositPct = parseFloat(getSetting('first_deposit_bonus_pct', '7') as string) / 100;
    const secondDepositPct = parseFloat(getSetting('second_deposit_bonus_pct', '3') as string) / 100;
    const invitationPct = parseFloat(getSetting('invitation_reward_pct', '10') as string) / 100;

    if (isFirstDeposit) {
      depositorBonus = Number((depAmount * firstDepositPct).toFixed(2));
      bonusReason = 'First Deposit';
      
      if (depRecord.inviter_id) {
        inviterId = depRecord.inviter_id;
        inviterBonus = Number((depAmount * invitationPct).toFixed(2));
      }
    } else if (isSecondDeposit && secondDepositPct > 0) {
      depositorBonus = Number((depAmount * secondDepositPct).toFixed(2));
      bonusReason = 'Second Deposit';
    }
  }

  // 2. Weekend Bonus (independent of 1st/2nd deposit bonuses)
  let weekendBonus = 0;
  try {
    const { data: wkSettings } = await supabase.from('settings').select('key, value')
      .in('key', ['weekend_bonus_enabled', 'weekend_bonus_days', 'weekend_bonus_pct']);
    const getWk = (key: string, def: string) => {
      const row = wkSettings?.find(s => s.key === key);
      return row ? row.value : def;
    };
    const wkEnabled = getWk('weekend_bonus_enabled', 'false') === 'true';
    if (wkEnabled) {
      const wkPct = parseFloat(getWk('weekend_bonus_pct', '10')) / 100;
      let wkDays: number[] = [0, 6]; // default: Sunday & Saturday
      try { wkDays = JSON.parse(getWk('weekend_bonus_days', '[0,6]')); } catch (_) {}

      // Determine day-of-week and calendar day in Ethiopian Time (UTC+3)
      const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
      const depositTime = new Date(deposit.created_at).getTime();
      const eatDate = new Date(depositTime + EAT_OFFSET_MS);

      const dayOfWeek = eatDate.getUTCDay(); // 0=Sun, 1=Mon, ... 6=Sat

      if (wkDays.includes(dayOfWeek) && wkPct > 0) {
        // Calculate the start and end of this calendar day (in UTC)
        const year = eatDate.getUTCFullYear();
        const month = eatDate.getUTCMonth();
        const day = eatDate.getUTCDate();
        const startOfDayUTC = new Date(Date.UTC(year, month, day, 0, 0, 0, 0) - EAT_OFFSET_MS);
        const endOfDayUTC = new Date(startOfDayUTC.getTime() + 24 * 60 * 60 * 1000 - 1);

        // Check if user already had an approved deposit on this specific day
        const { count: priorDepositsOnDay } = await supabase
          .from('deposits')
          .select('*', { count: 'exact', head: true })
          .eq('telegram_id', deposit.telegram_id)
          .eq('status', 'approved')
          .neq('id', deposit.id)
          .gte('created_at', startOfDayUTC.toISOString())
          .lte('created_at', endOfDayUTC.toISOString());

        // Weekend bonus only awarded once per day (on user's first approved deposit for that day)
        if ((priorDepositsOnDay || 0) === 0) {
          weekendBonus = Number((depAmount * wkPct).toFixed(2));
        }
      }
    }
  } catch (err) {
    console.error('Weekend bonus calculation error:', err);
  }

  // 3. Atomic claim: mark deposit approved ONLY if still pending & preserve receiving worker attribution
  const approveUpdate: any = {
    status: 'approved',
    amount: depAmount,
    verified_by_worker_id: callerId,
    verified_by_worker_name: callerDisplayName,
    updated_at: new Date().toISOString(),
  };
  if (amountWasEdited) {
    approveUpdate.original_amount = originalAmount;
  }
  if (deposit.assigned_worker_id) {
    approveUpdate.assigned_worker_id = deposit.assigned_worker_id;
    approveUpdate.assigned_worker_name = deposit.assigned_worker_name || null;
  }
  let { data: claimedDep, error: claimErr } = await supabase
    .from('deposits')
    .update(approveUpdate)
    .eq('id', req.params.id)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle();

  if (claimErr && (isMissingRoutingColumnError(claimErr) || isMissingDepositMetaColumnError(claimErr))) {
    const missingRouting = isMissingRoutingColumnError(claimErr);
    const missingMeta = isMissingDepositMetaColumnError(claimErr);
    if (missingRouting) {
      delete approveUpdate.verified_by_worker_id;
      delete approveUpdate.verified_by_worker_name;
      delete approveUpdate.assigned_worker_id;
      delete approveUpdate.assigned_worker_name;
    }
    if (missingMeta) {
      delete approveUpdate.original_amount;
    }
    let retry = await supabase
      .from('deposits')
      .update(approveUpdate)
      .eq('id', req.params.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();
    if (retry.error && (isMissingRoutingColumnError(retry.error) || isMissingDepositMetaColumnError(retry.error))) {
      delete approveUpdate.verified_by_worker_id;
      delete approveUpdate.verified_by_worker_name;
      delete approveUpdate.assigned_worker_id;
      delete approveUpdate.assigned_worker_name;
      delete approveUpdate.original_amount;
      retry = await supabase
        .from('deposits')
        .update(approveUpdate)
        .eq('id', req.params.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();
    }
    claimedDep = retry.data;
    claimErr = retry.error;
    if (claimedDep) {
      if (missingRouting) {
        await saveDepositWorkerFallback(req.params.id, {
          assigned_worker_id: deposit.assigned_worker_id || null,
          assigned_worker_name: deposit.assigned_worker_name || null,
          verified_by_worker_id: callerId,
          verified_by_worker_name: callerDisplayName,
        });
      }
      if (amountWasEdited) {
        await saveDepositMetaFallback(req.params.id, { original_amount: originalAmount });
      }
    }
  } else if (!claimErr && claimedDep && amountWasEdited) {
    saveDepositMetaFallback(req.params.id, { original_amount: originalAmount }).catch(() => {});
  }

  if (claimErr) {
    res.status(500).json({ error: 'Database error: ' + claimErr.message });
    return;
  }
  if (!claimedDep) {
    res.status(400).json({ error: 'This deposit has already been processed.' });
    return;
  }

  // Re-fetch latest balance right before crediting
  const { data: freshUser, error: freshErr } = await supabase
    .from('users')
    .select('id, main_balance, bonus_balance')
    .eq('id', depRecord.id)
    .single();

  if (freshErr || !freshUser) {
    await supabase.from('deposits').update({ status: 'pending', updated_at: new Date().toISOString() }).eq('id', req.params.id).eq('status', 'approved');
    res.status(500).json({ error: 'Failed to read latest user balance' });
    return;
  }

  const newMainBalance = Number((Number(freshUser.main_balance || 0) + depAmount).toFixed(2));
  const totalBonusAdded = Number((depositorBonus + weekendBonus).toFixed(2));
  const newBonusBalance = Number((Number(freshUser.bonus_balance || 0) + totalBonusAdded).toFixed(2));

  const { data: updatedUser, error: balErr } = await supabase
    .from('users')
    .update({
      main_balance: newMainBalance,
      bonus_balance: newBonusBalance
    })
    .eq('id', freshUser.id)
    .select('id')
    .single();

  if (balErr || !updatedUser) {
    // Rollback deposit status & amount to pending if credit failed
    await supabase.from('deposits').update({ status: 'pending', amount: originalAmount, updated_at: new Date().toISOString() }).eq('id', req.params.id).eq('status', 'approved');
    res.status(500).json({ error: 'Failed to update user balances: ' + (balErr?.message || 'Update error') });
    return;
  }

  // 4. Handle inviter reward:
  // - If inviter has role='inviter': record pending commission on EVERY deposit (unlocks to main_balance at 85% cartela play)
  // - Otherwise (regular user/agent/promoter): legacy 1st deposit bonus_balance reward (untouched)
  let inviterTelegramId: string | null = null;
  const invTracker = await trackInviterDepositPending({
    depositId: req.params.id,
    depositAmount: depAmount,
    depositor: depRecord,
  });
  if (invTracker.handledByInviterRole) {
    inviterBonus = 0;
  } else if (inviterId && inviterBonus > 0) {
    try {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inviterId);
      const { data: invRecord } = await (isUuid
        ? supabase.from('users').select('id, telegram_id, bonus_balance').eq('id', inviterId).maybeSingle()
        : supabase.from('users').select('id, telegram_id, bonus_balance').eq('telegram_id', String(inviterId)).maybeSingle()
      );
      if (invRecord) {
        inviterTelegramId = invRecord.telegram_id || null;
        const currentInvBonus = Number(invRecord.bonus_balance || 0);
        await supabase.from('users').update({
          bonus_balance: Number((currentInvBonus + inviterBonus).toFixed(2))
        }).eq('id', invRecord.id);
      }
    } catch (err) {
      console.error('Failed to credit inviter bonus:', err);
    }
  }

  // Remove buttons from Telegram bot notification messages sent to workers
  removeBotNotificationButtons('deposit', req.params.id).catch(e => console.error('bot buttons removal error:', e));

  // Send Telegram Notification to the depositor
  try {
    let msgText = amountWasEdited
      ? `✅ *Deposit Approved!*\n\n💰 Approved Amount: *${depAmount.toLocaleString('en-US')} ETB* _(Requested: ${originalAmount.toLocaleString('en-US')} ETB)_ has been added to your balance.`
      : `✅ *Deposit Approved!*\n\n💰 Amount: *${depAmount.toLocaleString('en-US')} ETB* has been added to your balance.`;
    if (depositorBonus > 0) {
      msgText += `\n\n🎁 *${bonusReason} Bonus!* You received an extra *${Number(depositorBonus).toLocaleString('en-US')} ETB* in your bonus balance!`;
    }
    if (weekendBonus > 0) {
      msgText += `\n\n🎉 *Weekend Bonus!* You also received *${Number(weekendBonus).toLocaleString('en-US')} ETB* weekend bonus in your bonus balance!`;
    }
    msgText += `\n\n🎮 Open the Mini App to start playing!`;

    await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: deposit.telegram_id,
        text: msgText,
        parse_mode: 'Markdown',
      })
    });
  } catch (err) {
    console.error('Failed to notify user on Telegram:', err);
  }

  // Send Telegram Notification to the Inviter
  if (inviterTelegramId && inviterBonus > 0) {
    try {
      const inviterMsg = `🎉 *Referral Bonus Received!*\n\nYour invited friend made their first deposit! You have received *${Number(inviterBonus).toLocaleString('en-US')} ETB* in your bonus balance. Keep inviting friends for more rewards! 🎁`;
      await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: inviterTelegramId,
          text: inviterMsg,
          parse_mode: 'Markdown',
        })
      });
    } catch (err) {
      console.error('Failed to notify inviter on Telegram:', err);
    }
  }

  // Check auto-post milestone in background
  checkAndAutoPostProofs('deposit').catch(e => console.error('auto-post deposit error:', e));

  res.json({
    success: true,
    approved_amount: depAmount,
    original_amount: amountWasEdited ? originalAmount : undefined,
    isFirstDeposit,
    isSecondDeposit,
    depositorBonus,
    inviterBonus,
    weekendBonus,
  });
});

// Reject deposit → KEEP row in DB with status='rejected' + reason, notify user (never deletes!)
async function handleRejectDeposit(req: AuthRequest, res: Response) {
  const { data: rawDeposit } = await supabase.from('deposits').select('*').eq('id', req.params.id).maybeSingle();
  if (!rawDeposit) {
    res.status(404).json({ error: 'Deposit not found' });
    return;
  }
  const [deposit] = await enrichDepositsWithWorkerRouting([rawDeposit]);
  const userRole = (req as any).userRole;
  const callerId = String((req as any).callerTelegramId || '');
  const callerDisplayName = String((req as any).callerDisplayName || callerId);

  if (
    userRole === 'worker' &&
    deposit.assigned_worker_id &&
    String(deposit.assigned_worker_id) !== callerId
  ) {
    res.status(403).json({
      error: `This deposit is assigned to ${deposit.assigned_worker_name || 'another worker'}. Only they or an Admin can reject it.`,
    });
    return;
  }

  const rawReason = req.body?.reason ?? req.body?.reject_reason ?? req.query?.reason ?? '';
  const rejectReason = String(rawReason || '').trim().slice(0, 400);

  if (deposit.status === 'pending') {
    const rejectUpdate: any = {
      status: 'rejected',
      verified_by_worker_id: callerId,
      verified_by_worker_name: callerDisplayName,
      updated_at: new Date().toISOString(),
    };
    if (rejectReason) {
      rejectUpdate.reject_reason = rejectReason;
    }

    let { data: claimed, error: updErr } = await supabase
      .from('deposits')
      .update(rejectUpdate)
      .eq('id', req.params.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (updErr && (isMissingRoutingColumnError(updErr) || isMissingDepositMetaColumnError(updErr))) {
      const missingRouting = isMissingRoutingColumnError(updErr);
      if (missingRouting) {
        delete rejectUpdate.verified_by_worker_id;
        delete rejectUpdate.verified_by_worker_name;
      }
      if (isMissingDepositMetaColumnError(updErr)) {
        delete rejectUpdate.reject_reason;
      }
      let retry = await supabase
        .from('deposits')
        .update(rejectUpdate)
        .eq('id', req.params.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();
      if (retry.error && (isMissingRoutingColumnError(retry.error) || isMissingDepositMetaColumnError(retry.error))) {
        delete rejectUpdate.verified_by_worker_id;
        delete rejectUpdate.verified_by_worker_name;
        delete rejectUpdate.reject_reason;
        retry = await supabase
          .from('deposits')
          .update(rejectUpdate)
          .eq('id', req.params.id)
          .eq('status', 'pending')
          .select('id')
          .maybeSingle();
      }
      claimed = retry.data;
      updErr = retry.error;
      if (claimed) {
        if (missingRouting) {
          await saveDepositWorkerFallback(req.params.id, {
            verified_by_worker_id: callerId,
            verified_by_worker_name: callerDisplayName,
          });
        }
        if (rejectReason) {
          await saveDepositMetaFallback(req.params.id, { reject_reason: rejectReason });
        }
      }
    } else if (!updErr && claimed && rejectReason) {
      saveDepositMetaFallback(req.params.id, { reject_reason: rejectReason }).catch(() => {});
    }

    if (updErr) {
      res.status(500).json({ error: updErr.message });
      return;
    }
    if (claimed) {
      // Remove notification message from Telegram bot for all workers
      deleteBotNotificationMessages('deposit', req.params.id).catch(e => console.error('bot message delete error:', e));

      try {
        const reasonBlock = rejectReason
          ? `\n\n📝 *Reason / ምክንያት:* ${rejectReason}`
          : '';
        const msg = `❌ *Deposit Rejected*\n\nYour deposit of *${Number(deposit.amount).toLocaleString('en-US')} ETB* could not be verified and has been rejected.${reasonBlock}\n\nIf you believe this is an error, please contact support with your receipt.`;
        await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: deposit.telegram_id, text: msg, parse_mode: 'Markdown' })
        });
      } catch (e) {
        console.error('Failed to notify user on deposit rejection:', e);
      }
    }
  }
  res.json({ success: true, reject_reason: rejectReason || null });
}

router.delete('/deposits/:id/reject', handleRejectDeposit);
router.post('/deposits/:id/reject', handleRejectDeposit);

// ADMIN-ONLY: Permanently delete a rejected deposit from the database
router.delete('/deposits/:id', async (req: AuthRequest, res: Response) => {
  try {
    const userRole = (req as any).userRole;
    if (userRole !== 'admin') {
      res.status(403).json({ error: 'Only Admin can permanently delete rejected deposits.' });
      return;
    }

    const { data: existing, error: fetchErr } = await supabase
      .from('deposits')
      .select('id, status')
      .eq('id', req.params.id)
      .maybeSingle();

    if (fetchErr || !existing) {
      res.status(404).json({ error: 'Deposit not found.' });
      return;
    }
    if (existing.status !== 'rejected') {
      res.status(400).json({ error: 'Only rejected deposits can be permanently deleted.' });
      return;
    }

    const { error: delErr } = await supabase
      .from('deposits')
      .delete()
      .eq('id', req.params.id)
      .eq('status', 'rejected');

    if (delErr) {
      res.status(500).json({ error: delErr.message });
      return;
    }

    await removeDepositMetaFallback(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to delete rejected deposit.' });
  }
});

// List deposit methods for Direct Deposit (prioritizes calling worker's own methods first)
router.get('/worker-deposits/methods', async (req: AuthRequest, res: Response) => {
  try {
    const workerTgId = String((req as any).callerTelegramId || req.telegramUser?.id || '');
    let { data: methods, error } = await supabase
      .from('deposit_methods')
      .select('*')
      .eq('is_active', true)
      .order('created_at', { ascending: true });

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    if (!methods || methods.length === 0) {
      const fb = await supabase
        .from('deposit_methods')
        .select('*')
        .order('created_at', { ascending: true });
      methods = fb.data || [];
    }

    const enriched = await enrichDepositMethodsWithWorkers(methods);
    enriched.sort((a: any, b: any) => {
      const aMine = String(a?.worker_telegram_id || '') === workerTgId ? 0 : 1;
      const bMine = String(b?.worker_telegram_id || '') === workerTgId ? 0 : 1;
      return aMine - bMine;
    });

    res.json({ methods: enriched });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load deposit methods' });
  }
});

// Search users for manual deposit credit (name, username, telegram ID, or phone)
router.get('/worker-deposits/search-users', async (req: AuthRequest, res: Response) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) {
      res.json({ users: [] });
      return;
    }

    const clean = q.replace(/^@/, '');
    let altPhone = '';
    if (clean.startsWith('0')) {
      altPhone = '251' + clean.slice(1);
    } else if (clean.startsWith('+251')) {
      altPhone = clean.replace('+', '');
    } else if (clean.startsWith('251')) {
      altPhone = '0' + clean.slice(3);
    }

    let filter = `username.ilike.%${clean}%,first_name.ilike.%${clean}%,telegram_id.ilike.%${clean}%`;
    if (altPhone) {
      filter += `,telegram_id.ilike.%${altPhone}%`;
    }

    const { data: users, error } = await supabase
      .from('users')
      .select('id, telegram_id, username, first_name, main_balance, bonus_balance, role')
      .or(filter)
      .limit(20);

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    res.json({ users: users || [] });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Error searching users' });
  }
});

// Create and immediately approve a manual deposit recorded by a worker or admin
router.post('/worker-deposits/create-and-approve', async (req: AuthRequest, res: Response) => {
  try {
    const {
      telegram_id,
      amount,
      method_id,
      screenshot_url,
      ft_number,
      note
    } = req.body;

    if (!telegram_id) {
      res.status(400).json({ error: 'telegram_id is required' });
      return;
    }

    const depAmount = parseFloat(String(amount));
    if (isNaN(depAmount) || depAmount <= 0) {
      res.status(400).json({ error: 'Please enter a valid deposit amount greater than 0.' });
      return;
    }

    const cleanTxRef = (ft_number || '').trim();
    const cleanScreenshotUrl = (screenshot_url || '').trim();

    if (!cleanScreenshotUrl && !cleanTxRef) {
      res.status(400).json({ error: 'Please provide either a payment receipt screenshot or FT / transaction reference number.' });
      return;
    }

    // Fetch user from users table
    const { data: depRecord, error: userFetchErr } = await supabase
      .from('users')
      .select('id, telegram_id, first_name, username, main_balance, bonus_balance, inviter_id')
      .eq('telegram_id', String(telegram_id))
      .maybeSingle();

    if (userFetchErr || !depRecord) {
      res.status(404).json({ error: `User with Telegram ID / Phone ${telegram_id} not found.` });
      return;
    }

    // Check prior approved deposit count
    const { count: approvedCount } = await supabase
      .from('deposits')
      .select('*', { count: 'exact', head: true })
      .eq('telegram_id', String(telegram_id))
      .eq('status', 'approved');

    const isFirstDeposit = (approvedCount || 0) === 0;
    const isSecondDeposit = (approvedCount || 0) === 1;

    const currentMain = Number(depRecord.main_balance || 0);
    const currentBonus = Number(depRecord.bonus_balance || 0);

    let depositorBonus = 0;
    let inviterBonus = 0;
    let inviterId: string | null = null;
    let bonusReason = '';

    // 1. First & Second Deposit Bonus
    if (isFirstDeposit || isSecondDeposit) {
      const { data: allSettings } = await supabase.from('settings').select('key, value');
      const getSetting = (key: string, def: number | string) => {
        const row = allSettings?.find(s => s.key === key);
        return row ? row.value : def;
      };

      const firstDepositPct = parseFloat(getSetting('first_deposit_bonus_pct', '7') as string) / 100;
      const secondDepositPct = parseFloat(getSetting('second_deposit_bonus_pct', '3') as string) / 100;
      const invitationPct = parseFloat(getSetting('invitation_reward_pct', '10') as string) / 100;

      if (isFirstDeposit) {
        depositorBonus = Number((depAmount * firstDepositPct).toFixed(2));
        bonusReason = 'First Deposit';
        
        if (depRecord.inviter_id) {
          inviterId = depRecord.inviter_id;
          inviterBonus = Number((depAmount * invitationPct).toFixed(2));
        }
      } else if (isSecondDeposit && secondDepositPct > 0) {
        depositorBonus = Number((depAmount * secondDepositPct).toFixed(2));
        bonusReason = 'Second Deposit';
      }
    }

    // 2. Weekend Bonus
    let weekendBonus = 0;
    try {
      const { data: wkSettings } = await supabase.from('settings').select('key, value')
        .in('key', ['weekend_bonus_enabled', 'weekend_bonus_days', 'weekend_bonus_pct']);
      const getWk = (key: string, def: string) => {
        const row = wkSettings?.find(s => s.key === key);
        return row ? row.value : def;
      };
      const wkEnabled = getWk('weekend_bonus_enabled', 'false') === 'true';
      if (wkEnabled) {
        const wkPct = parseFloat(getWk('weekend_bonus_pct', '10')) / 100;
        let wkDays: number[] = [0, 6];
        try { wkDays = JSON.parse(getWk('weekend_bonus_days', '[0,6]')); } catch (_) {}

        const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
        const nowTime = Date.now();
        const eatDate = new Date(nowTime + EAT_OFFSET_MS);
        const dayOfWeek = eatDate.getUTCDay();

        if (wkDays.includes(dayOfWeek) && wkPct > 0) {
          const year = eatDate.getUTCFullYear();
          const month = eatDate.getUTCMonth();
          const day = eatDate.getUTCDate();
          const startOfDayUTC = new Date(Date.UTC(year, month, day, 0, 0, 0, 0) - EAT_OFFSET_MS);
          const endOfDayUTC = new Date(startOfDayUTC.getTime() + 24 * 60 * 60 * 1000 - 1);

          const { count: priorDepositsOnDay } = await supabase
            .from('deposits')
            .select('*', { count: 'exact', head: true })
            .eq('telegram_id', String(telegram_id))
            .eq('status', 'approved')
            .gte('created_at', startOfDayUTC.toISOString())
            .lte('created_at', endOfDayUTC.toISOString());

          if ((priorDepositsOnDay || 0) === 0) {
            weekendBonus = Number((depAmount * wkPct).toFixed(2));
          }
        }
      }
    } catch (err) {
      console.error('Weekend bonus calculation error:', err);
    }

    // 3. Resolve payment method & stamp worker attribution
    const workerName = req.telegramUser?.first_name || 'Worker';
    const workerTgId = String((req as any).callerTelegramId || req.telegramUser?.id || '');
    const callerDisplayName = String((req as any).callerDisplayName || workerName);

    let assignedWorkerId = workerTgId;
    let assignedWorkerName = callerDisplayName;
    let resolvedMethodId: string | null =
      method_id && typeof method_id === 'string' && method_id.trim() ? method_id.trim() : null;

    if (resolvedMethodId) {
      const { data: rawMethod } = await supabase
        .from('deposit_methods')
        .select('*')
        .eq('id', resolvedMethodId)
        .maybeSingle();
      if (rawMethod) {
        const [enrichedM] = await enrichDepositMethodsWithWorkers([rawMethod]);
        if (enrichedM?.worker_telegram_id) {
          assignedWorkerId = String(enrichedM.worker_telegram_id).trim();
          assignedWorkerName = enrichedM.worker_name || assignedWorkerId;
        }
      } else {
        resolvedMethodId = null;
      }
    }

    // Ensure deposits.method_id NOT NULL constraint is always satisfied even if client omitted method_id
    if (!resolvedMethodId) {
      let { data: candidateMethods } = await supabase
        .from('deposit_methods')
        .select('*')
        .eq('is_active', true)
        .order('created_at', { ascending: true });

      if (!candidateMethods || candidateMethods.length === 0) {
        const anyRes = await supabase
          .from('deposit_methods')
          .select('*')
          .order('created_at', { ascending: true })
          .limit(20);
        candidateMethods = anyRes.data || [];
      }

      if (candidateMethods && candidateMethods.length > 0) {
        const enrichedCandidates = await enrichDepositMethodsWithWorkers(candidateMethods);
        const ownMethod = enrichedCandidates.find(
          (m: any) => String(m?.worker_telegram_id || '').trim() === workerTgId
        );
        const chosen = ownMethod || enrichedCandidates[0];
        resolvedMethodId = chosen?.id || null;
        if (ownMethod) {
          assignedWorkerId = workerTgId;
          assignedWorkerName = callerDisplayName;
        }
      }
    }

    const insertPayload: any = {
      telegram_id: String(telegram_id),
      amount: depAmount,
      status: 'approved',
      screenshot_url: cleanScreenshotUrl || (cleanTxRef ? `ft:${cleanTxRef}` : null),
      transaction_ref: cleanTxRef || null,
      assigned_worker_id: assignedWorkerId || null,
      assigned_worker_name: assignedWorkerName || null,
      verified_by_worker_id: workerTgId || null,
      verified_by_worker_name: callerDisplayName || null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    if (resolvedMethodId) {
      insertPayload.method_id = resolvedMethodId;
    }

    let { data: newDep, error: insertErr } = await supabase
      .from('deposits')
      .insert([insertPayload])
      .select()
      .single();

    // Handle missing optional columns if schema differs (never strip method_id unless column missing)
    let needRoutingFallback = false;
    const isMethodColumnMissing = Boolean(
      insertErr?.message?.includes('method_id') &&
      (insertErr.message.includes('does not exist') || insertErr.message.includes('schema cache'))
    );
    if (insertErr && (insertErr.message.includes('transaction_ref') || isMethodColumnMissing || isMissingRoutingColumnError(insertErr))) {
      const fallbackPayload: any = {
        telegram_id: String(telegram_id),
        amount: depAmount,
        status: 'approved',
        screenshot_url: cleanScreenshotUrl || (cleanTxRef ? `ft:${cleanTxRef}` : null),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      if (!insertErr.message.includes('transaction_ref') && cleanTxRef) {
        fallbackPayload.transaction_ref = cleanTxRef;
      }
      if (!isMethodColumnMissing && resolvedMethodId) {
        fallbackPayload.method_id = resolvedMethodId;
      }
      if (isMissingRoutingColumnError(insertErr)) {
        needRoutingFallback = true;
      } else {
        fallbackPayload.assigned_worker_id = assignedWorkerId || null;
        fallbackPayload.assigned_worker_name = assignedWorkerName || null;
        fallbackPayload.verified_by_worker_id = workerTgId || null;
        fallbackPayload.verified_by_worker_name = callerDisplayName || null;
      }
      const retry = await supabase
        .from('deposits')
        .insert([fallbackPayload])
        .select()
        .single();
      newDep = retry.data;
      insertErr = retry.error;
    }

    if (insertErr || !newDep) {
      res.status(500).json({ error: 'Failed to record deposit: ' + (insertErr?.message || 'Database error') });
      return;
    }

    if (needRoutingFallback && newDep.id && (assignedWorkerId || workerTgId)) {
      await saveDepositWorkerFallback(newDep.id, {
        assigned_worker_id: assignedWorkerId || null,
        assigned_worker_name: assignedWorkerName || null,
        verified_by_worker_id: workerTgId || null,
        verified_by_worker_name: callerDisplayName || null,
      });
    }

    // 4. Update user balance in users table
    const newMainBalance = Number((currentMain + depAmount).toFixed(2));
    const totalBonusAdded = Number((depositorBonus + weekendBonus).toFixed(2));
    const newBonusBalance = Number((currentBonus + totalBonusAdded).toFixed(2));

    const { error: balErr } = await supabase
      .from('users')
      .update({
        main_balance: newMainBalance,
        bonus_balance: newBonusBalance
      })
      .eq('telegram_id', String(depRecord.telegram_id));

    if (balErr) {
      res.status(500).json({ error: 'Failed to update user balance: ' + balErr.message });
      return;
    }

    // 5. Handle inviter reward: role='inviter' tracks pending commission (unlocks at 85% play); others keep legacy 1st deposit bonus
    const invTracker = await trackInviterDepositPending({
      depositId: newDep.id,
      depositAmount: depAmount,
      depositor: depRecord,
    });
    if (invTracker.handledByInviterRole) {
      inviterBonus = 0;
    } else if (inviterId && inviterBonus > 0) {
      try {
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inviterId);
        const { data: invRecord } = await (isUuid
          ? supabase.from('users').select('id, bonus_balance').eq('id', inviterId).maybeSingle()
          : supabase.from('users').select('id, bonus_balance').eq('telegram_id', String(inviterId)).maybeSingle()
        );
        if (invRecord) {
          const currentInvBonus = Number(invRecord.bonus_balance || 0);
          await supabase.from('users').update({
            bonus_balance: Number((currentInvBonus + inviterBonus).toFixed(2))
          }).eq('id', invRecord.id);
        }
      } catch (err) {
        console.error('Failed to credit inviter bonus:', err);
      }
    }

    // 6. Send Telegram Notification to the user
    try {
      let msgText = `✅ *Deposit Approved!*\n\n💰 Amount: *${depAmount.toLocaleString('en-US')} ETB* has been added to your balance.`;
      if (cleanTxRef) {
        msgText += `\n🧾 Ref: \`${cleanTxRef}\``;
      }
      if (depositorBonus > 0) {
        msgText += `\n\n🎁 *${bonusReason} Bonus!* You received an extra *${depositorBonus.toLocaleString('en-US')} ETB* in your bonus balance!`;
      }
      if (weekendBonus > 0) {
        msgText += `\n\n🎉 *Weekend Bonus!* You also received *${weekendBonus.toLocaleString('en-US')} ETB* weekend bonus in your bonus balance!`;
      }
      msgText += `\n\n🎮 Open the Mini App to start playing!`;

      await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: depRecord.telegram_id,
          text: msgText,
          parse_mode: 'Markdown',
        })
      });
    } catch (err) {
      console.error('Failed to notify user on Telegram:', err);
    }

    // 7. Check auto-post proofs in background
    checkAndAutoPostProofs('deposit').catch(e => console.error('auto-post deposit error:', e));

    res.json({
      success: true,
      deposit: newDep,
      user: {
        id: depRecord.id,
        telegram_id: depRecord.telegram_id,
        first_name: depRecord.first_name,
        username: depRecord.username,
        main_balance: newMainBalance,
        bonus_balance: newBonusBalance,
      },
      depositorBonus,
      weekendBonus,
      inviterBonus,
      isFirstDeposit,
      isSecondDeposit
    });
  } catch (err: any) {
    console.error('create-and-approve worker deposit error:', err);
    res.status(500).json({ error: err.message || 'Server error' });
  }
});

// Get admin stats (pending counts)
router.get('/stats', async (req, res) => {
  try {
    const [depRes, withRes, trRes, postedDepRow, postedWithRow, proReqRes] = await Promise.all([
      supabase.from('deposits').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('withdrawals').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('worker_transfers').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('settings').select('value').eq('key', 'posted_deposit_ids').single(),
      supabase.from('settings').select('value').eq('key', 'posted_withdraw_ids').single(),
      supabase.from('pro_upgrade_requests').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
    ]);

    let postedDepIds: string[] = [];
    try {
      postedDepIds = JSON.parse(postedDepRow.data?.value || '[]');
      if (!Array.isArray(postedDepIds)) postedDepIds = [];
    } catch {
      postedDepIds = [];
    }

    let postedWithIds: string[] = [];
    try {
      postedWithIds = JSON.parse(postedWithRow.data?.value || '[]');
      if (!Array.isArray(postedWithIds)) postedWithIds = [];
    } catch {
      postedWithIds = [];
    }

    const [unpostedProofDeposits, unpostedProofWithdrawals] = await Promise.all([
      countUnpostedRealRows('deposits', postedDepIds),
      countUnpostedRealRows('withdrawals', postedWithIds),
    ]);
      
    res.json({ 
      pendingDeposits: depRes.count || 0,
      pendingWithdrawals: withRes.count || 0,
      pendingTransfers: trRes.count || 0,
      pendingSystemPro: proReqRes.count || 0,
      unpostedProofDeposits,
      unpostedProofWithdrawals,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Error fetching stats' });
  }
});

// ─── WITHDRAWAL MANAGEMENT ───────────────────────────────────────────────────

// User withdrawal fee settings
router.get('/withdrawal-fee', async (req, res) => {
  try {
    const settings = await getWithdrawalFeeSettings();
    res.json({ ok: true, settings });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/withdrawal-fee', async (req, res) => {
  try {
    const updated = await saveWithdrawalFeeSettings(req.body);
    res.json({ ok: true, settings: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Agency & Promoter withdrawal fee settings
router.get('/agency-withdrawal-fee', async (req, res) => {
  try {
    const settings = await getAgencyWithdrawalFeeSettings();
    res.json({ ok: true, settings });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/agency-withdrawal-fee', async (req, res) => {
  try {
    const updated = await saveAgencyWithdrawalFeeSettings(req.body);
    res.json({ ok: true, settings: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get withdrawals (supports fast paginated, status, time, and search filtering)
router.get('/withdrawals', async (req, res) => {
  try {
    const isPaginated = Boolean(
      req.query.paginated || req.query.status || req.query.limit || req.query.page || req.query.search || req.query.time
    );

    const status = String(req.query.status || 'all');
    const time = String(req.query.time || 'all');
    const search = String(req.query.search || '').trim();
    const pageNum = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const defaultLimit = status === 'pending' ? 50 : 10;
    const limitNum = isPaginated
      ? Math.min(100, Math.max(1, parseInt(String(req.query.limit || defaultLimit), 10) || defaultLimit))
      : 200;
    const from = (pageNum - 1) * limitNum;
    const to = from + limitNum - 1;

    const timeRange = getTimeFilterRangeIso(time);
    const matchedTids = search ? await findMatchingUserTelegramIds(search) : [];
    const cleanSearch = search.replace(/[,()]/g, '').trim();
    const userRole = (req as any).userRole;
    const callerId = String((req as any).callerTelegramId || '');
    const isWorker = userRole === 'worker' && Boolean(callerId);
    const filterByWorkerShift = isWorker && (status === 'pending' || status === 'all');
    const filterByWorkerApproved = isWorker && (status === 'approved' || status === 'rejected');

    const buildWithdrawalQuery = (includeVerifiedDbFilter: boolean, applyRange: boolean) => {
      let wQuery = supabase
        .from('withdrawals')
        .select('*, withdrawal_methods(type, logo_url)', { count: 'exact' });

      if (isPaginated && status && status !== 'all') {
        wQuery = wQuery.eq('status', status);
      }
      if (includeVerifiedDbFilter && filterByWorkerApproved) {
        wQuery = wQuery.eq('verified_by_worker_id', callerId);
      }
      if (timeRange.from) {
        wQuery = wQuery.gte('created_at', timeRange.from);
      }
      if (timeRange.to) {
        wQuery = wQuery.lt('created_at', timeRange.to);
      }
      if (cleanSearch) {
        const orParts: string[] = [
          `telegram_id.ilike.%${cleanSearch}%`,
          `account_name.ilike.%${cleanSearch}%`,
          `account_number.ilike.%${cleanSearch}%`,
        ];
        if (matchedTids.length > 0) {
          orParts.push(`telegram_id.in.(${matchedTids.map(id => `"${id}"`).join(',')})`);
        }
        const numVal = Number(cleanSearch);
        if (!isNaN(numVal) && numVal > 0) {
          orParts.push(`amount.eq.${numVal}`);
        }
        wQuery = wQuery.or(orParts.join(','));
      }

      const ordered = wQuery.order('created_at', { ascending: false });
      return applyRange ? ordered.range(from, to) : ordered.limit(200);
    };

    const schedulesPromise = isWorker ? getWorkerShiftSchedulesMap() : Promise.resolve(null);
    const pendingQueryPromise = isPaginated
      ? (isWorker
          ? supabase.from('withdrawals').select('id, created_at').eq('status', 'pending').limit(500)
          : supabase.from('withdrawals').select('id', { count: 'exact', head: true }).eq('status', 'pending'))
      : Promise.resolve({ count: 0, data: [] });

    let [listRes, feeSettings, pendingRes, schedulesMap] = await Promise.all([
      buildWithdrawalQuery(true, !filterByWorkerShift),
      getWithdrawalFeeSettings(),
      pendingQueryPromise,
      schedulesPromise,
    ]);

    if (listRes.error && isMissingRoutingColumnError(listRes.error) && filterByWorkerApproved) {
      listRes = await buildWithdrawalQuery(false, !filterByWorkerShift);
    }

    if (listRes.error) { res.status(500).json({ error: listRes.error.message }); return; }

    let rawWithdrawals = listRes.data || [];
    let filteredTotal = listRes.count || 0;

    if (isWorker && schedulesMap) {
      if (filterByWorkerApproved) {
        rawWithdrawals = rawWithdrawals.filter(
          (w: any) => String(w.verified_by_worker_id || '') === callerId
        );
        if (listRes.count === null || listRes.count === undefined) {
          filteredTotal = rawWithdrawals.length;
        }
      } else if (filterByWorkerShift) {
        rawWithdrawals = rawWithdrawals.filter((w: any) => {
          if (w.status === 'pending') {
            return isTimeInWorkerSchedule(w.created_at, callerId, schedulesMap);
          }
          return String(w.verified_by_worker_id || '') === callerId;
        });
        filteredTotal = rawWithdrawals.length;
        if (isPaginated) {
          rawWithdrawals = rawWithdrawals.slice(from, to + 1);
        }
      }
    }

    const withdrawals = rawWithdrawals;

    // Enrich only the fetched page of withdrawals with user info & fees
    if (withdrawals.length > 0) {
      const telegramIds = [...new Set(withdrawals.map(w => w.telegram_id))];
      const { data: users } = await supabase
        .from('users')
        .select('telegram_id, first_name, username, role')
        .in('telegram_id', telegramIds);

      const userMap = users ? Object.fromEntries(users.map(u => [u.telegram_id, u])) : {};
      for (const w of withdrawals) {
        const u = userMap[w.telegram_id] || null;
        (w as any).users = u;

        let fee_percent = (w as any).fee_percent;
        let fee_amount = (w as any).fee_amount;
        let net_amount = (w as any).net_amount;

        if (fee_percent === undefined || fee_percent === null || net_amount === undefined || net_amount === null) {
          const calc = calculateWithdrawalFee(Number(w.amount), u?.role, feeSettings);
          fee_percent = calc.fee_percent;
          fee_amount = calc.fee_amount;
          net_amount = calc.net_amount;
        }

        (w as any).fee_percent = Number(fee_percent) || 0;
        (w as any).fee_amount = Number(fee_amount) || 0;
        (w as any).net_amount = Number(net_amount) || Number(w.amount);
      }
    }

    if (!isPaginated) {
      res.json(withdrawals);
      return;
    }

    const computedPendingCount = isWorker && schedulesMap && Array.isArray((pendingRes as any).data)
      ? (pendingRes as any).data.filter((p: any) =>
          isTimeInWorkerSchedule(p.created_at, callerId, schedulesMap)
        ).length
      : Number((pendingRes as any).count ?? 0);

    const total = filteredTotal;
    res.json({
      items: withdrawals,
      total,
      pendingCount: computedPendingCount,
      page: pageNum,
      limit: limitNum,
      hasMore: from + withdrawals.length < total,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Approve withdrawal → mark as approved and notify user
router.post('/withdrawals/:id/approve', async (req, res) => {
  const { data: withdrawal, error: fetchErr } = await supabase
    .from('withdrawals').select('*').eq('id', req.params.id).single();
  if (fetchErr || !withdrawal) { res.status(404).json({ error: 'Withdrawal not found' }); return; }

  if (withdrawal.status === 'approved') {
    res.status(400).json({ error: 'This withdrawal has already been approved.' });
    return;
  }
  if (withdrawal.status === 'rejected') {
    res.status(400).json({ error: 'This withdrawal was already rejected.' });
    return;
  }

  const callerId = String((req as any).callerTelegramId || '');
  const callerDisplayName = String((req as any).callerDisplayName || callerId);

  const approveUpdate: any = {
    status: 'approved',
    verified_by_worker_id: callerId,
    verified_by_worker_name: callerDisplayName,
    updated_at: new Date().toISOString(),
  };
  let { data: claimed, error: claimErr } = await supabase
    .from('withdrawals')
    .update(approveUpdate)
    .eq('id', req.params.id)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle();

  if (claimErr && isMissingRoutingColumnError(claimErr)) {
    delete approveUpdate.verified_by_worker_id;
    delete approveUpdate.verified_by_worker_name;
    const retry = await supabase
      .from('withdrawals')
      .update(approveUpdate)
      .eq('id', req.params.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();
    claimed = retry.data;
    claimErr = retry.error;
  }

  if (claimErr) { res.status(500).json({ error: claimErr.message }); return; }
  if (!claimed) { res.status(400).json({ error: 'This withdrawal was already processed.' }); return; }

  // Remove buttons from Telegram bot notification messages sent to workers
  removeBotNotificationButtons('withdraw', req.params.id).catch(e => console.error('bot buttons removal error:', e));

  // Notify user
  try {
    const feeSettings = await getWithdrawalFeeSettings();
    const { data: user } = await supabase.from('users').select('role').eq('telegram_id', withdrawal.telegram_id).maybeSingle();
    const calc = calculateWithdrawalFee(Number(withdrawal.amount), user?.role, feeSettings);
    const netAmount = Number(withdrawal.net_amount ?? calc.net_amount);
    const feeAmount = Number(withdrawal.fee_amount ?? calc.fee_amount);
    const feePercent = Number(withdrawal.fee_percent ?? calc.fee_percent);

    const feeText = feeAmount > 0 
      ? `\n🏷️ Fee (${feePercent}%): *${feeAmount.toLocaleString('en-US')} ETB*\n💰 Total Deducted: *${Number(withdrawal.amount).toLocaleString('en-US')} ETB*`
      : '';
    const msg = `✅ *Withdrawal Approved!*\n\n💸 Amount: *${netAmount.toLocaleString('en-US')} ETB* has been sent to your account.${feeText}\n\n⏳ Funds will arrive within a few minutes.`;
    await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: withdrawal.telegram_id, text: msg, parse_mode: 'Markdown' })
    });
  } catch (err) { console.error('Failed to notify user:', err); }

  // Check auto-post milestone in background
  checkAndAutoPostProofs('withdrawal').catch(e => console.error('auto-post withdrawal error:', e));

  res.json({ success: true });
});

// Reject withdrawal → refund main_balance + mark rejected + notify user
router.delete('/withdrawals/:id/reject', async (req, res) => {
  const { data: withdrawal, error: fetchErr } = await supabase
    .from('withdrawals').select('*').eq('id', req.params.id).single();
  if (fetchErr || !withdrawal) { res.status(404).json({ error: 'Withdrawal not found' }); return; }

  if (withdrawal.status === 'pending') {
    const callerId = String((req as any).callerTelegramId || '');
    const callerDisplayName = String((req as any).callerDisplayName || callerId);

    const rejectUpdate: any = {
      status: 'rejected',
      verified_by_worker_id: callerId,
      verified_by_worker_name: callerDisplayName,
      updated_at: new Date().toISOString(),
    };
    let { data: claimed, error: claimErr } = await supabase
      .from('withdrawals')
      .update(rejectUpdate)
      .eq('id', req.params.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (claimErr && isMissingRoutingColumnError(claimErr)) {
      delete rejectUpdate.verified_by_worker_id;
      delete rejectUpdate.verified_by_worker_name;
      const retry = await supabase
        .from('withdrawals')
        .update(rejectUpdate)
        .eq('id', req.params.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();
      claimed = retry.data;
      claimErr = retry.error;
    }

    if (claimErr) { res.status(500).json({ error: claimErr.message }); return; }
    if (!claimed) { res.status(400).json({ error: 'This withdrawal was already processed.' }); return; }

    // Refund main_balance
    const { data: user } = await supabase
      .from('users')
      .select('id, main_balance')
      .eq('telegram_id', String(withdrawal.telegram_id).trim())
      .single();

    if (!user) {
      await supabase.from('withdrawals').update({ status: 'pending', updated_at: new Date().toISOString() }).eq('id', req.params.id).eq('status', 'rejected');
      res.status(500).json({ error: 'User not found to refund balance' });
      return;
    }

    const { error: refundErr } = await supabase
      .from('users')
      .update({ main_balance: Number((Number(user.main_balance || 0) + Number(withdrawal.amount)).toFixed(2)) })
      .eq('id', user.id);

    if (refundErr) {
      await supabase.from('withdrawals').update({ status: 'pending', updated_at: new Date().toISOString() }).eq('id', req.params.id).eq('status', 'rejected');
      res.status(500).json({ error: 'Failed to refund user balance: ' + refundErr.message });
      return;
    }

    // Completely delete the notification message from the Telegram bot for all workers
    deleteBotNotificationMessages('withdraw', req.params.id).catch(e => console.error('bot message delete error:', e));

    // Notify user
    try {
      const msg = `❌ *Withdrawal Rejected & Refunded*\n\n💸 Your withdrawal of *${Number(withdrawal.amount).toLocaleString('en-US')} ETB* has been rejected.\n\n💰 Your balance has been refunded back to your wallet. Please contact support for more info.`;
      await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: withdrawal.telegram_id, text: msg, parse_mode: 'Markdown' })
      });
    } catch (err) { console.error('Failed to notify user:', err); }
  }

  res.json({ success: true });
});

// ─── PROFIT REPORT ────────────────────────────────────────────────────────────
router.get('/profit-report', validateTelegramAuth, requireAdmin, async (req, res) => {
  try {
    const userRole = (req as any).userRole;
    const callerId = String((req as any).callerTelegramId || '');
    const workerIdParam = userRole === 'worker'
      ? callerId
      : (req.query.worker_id ? String(req.query.worker_id).trim() : null);

    const report = await getFinancialAuditReport({
      preset: req.query.preset ? String(req.query.preset) : undefined,
      dateFrom: req.query.dateFrom ? String(req.query.dateFrom) : undefined,
      dateTo: req.query.dateTo ? String(req.query.dateTo) : undefined,
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
      workerId: workerIdParam,
    });

    const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const nowMs = Date.now() + EAT_OFFSET_MS;
    const endDate = report.dateTo ? new Date(`${report.dateTo}T00:00:00Z`) : new Date(nowMs);
    let numDays = 14;
    if (report.dateFrom && report.dateTo) {
      const diff = Math.round((new Date(`${report.dateTo}T00:00:00Z`).getTime() - new Date(`${report.dateFrom}T00:00:00Z`).getTime()) / 86400000);
      numDays = diff <= 1 ? 7 : Math.min(30, Math.max(7, diff + 1));
    }

    const dailyLookup = new Map(report.daily.map(d => [d.date, d]));
    const chart_data = [];
    for (let i = numDays - 1; i >= 0; i--) {
      const d = new Date(endDate.getTime() - i * 86400000);
      const key = d.toISOString().slice(0, 10);
      const vals = dailyLookup.get(key);
      chart_data.push({
        date: key,
        label: DAYS[d.getUTCDay()],
        deposits: vals ? Math.round(vals.deposits * 100) / 100 : 0,
        withdrawals: vals ? Math.round(vals.withdrawals * 100) / 100 : 0,
        withdrawals_gross: vals
          ? Math.round(
              (vals.withdrawals_gross !== undefined
                ? vals.withdrawals_gross
                : vals.withdrawals + (vals.fees || 0)) * 100
            ) / 100
          : 0,
        fees: vals ? Math.round((vals.fees || 0) * 100) / 100 : 0,
        net_profit: vals ? Math.round(vals.net_profit * 100) / 100 : 0,
        deposit_count: vals?.deposit_count || 0,
        withdrawal_count: vals?.withdrawal_count || 0,
      });
    }

    res.json({
      totalDeposits: report.summary.totalDeposits,
      totalWithdrawals: report.summary.totalWithdrawals,
      grossRequested: report.summary.grossRequested,
      totalFees: report.summary.totalFees,
      netProfit: report.summary.netProfit,
      depositCount: report.summary.depositCount,
      withdrawalCount: report.summary.withdrawalCount,
      chart_data,
      workers: userRole === 'admin' ? report.workers : undefined,
      usingLedgerRpc: report.usingLedgerRpc,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── USER MANAGEMENT ──────────────────────────────────────────────────────────

router.get('/users', async (req, res) => {
  const { search = '', page = '1', limit = '20', role = 'all', phone_filter = 'all', invited_filter = 'all' } = req.query;
  const pageNum = Math.max(1, parseInt(page as string));
  const limitNum = Math.min(50, parseInt(limit as string));
  const offset = (pageNum - 1) * limitNum;
  const phoneFilter = String(phone_filter || 'all').trim().toLowerCase();
  const invitedFilter = String(invited_filter || 'all').trim().toLowerCase();

  // Fast path when filtering users who have invited at least 1 other user
  if (invitedFilter === 'has') {
    try {
      const invRefRows = await fetchAllPaginatedRows<any>((fromIdx, toIdx) =>
        supabase
          .from('users')
          .select('inviter_id')
          .not('inviter_id', 'is', null)
          .order('id', { ascending: true })
          .range(fromIdx, toIdx)
      );

      const refCounts = new Map<string, number>();
      for (const r of invRefRows) {
        const key = String(r.inviter_id || '').trim();
        if (key) refCounts.set(key, (refCounts.get(key) || 0) + 1);
      }

      if (refCounts.size === 0) {
        res.json({ users: [], total: 0, page: pageNum, limit: limitNum });
        return;
      }

      const fetchCandidateInviters = async (withLockCol: boolean, withPhoneCol: boolean) => {
        const cols = [
          'id', 'telegram_id', 'username', 'first_name', 'role', 'status',
          ...(withPhoneCol ? ['phone_number'] : []),
          ...(withLockCol ? ['withdrawal_locked'] : []),
          'main_balance', 'bonus_balance', 'total_wins', 'created_at',
        ].join(', ');

        return fetchAllPaginatedRows<any>((fromIdx, toIdx) => {
          let q = supabase.from('users').select(cols).order('created_at', { ascending: false }).order('id', { ascending: true }).range(fromIdx, toIdx);
          if (role && role !== 'all' && ['user', 'agent', 'promoter', 'inviter', 'worker', 'admin'].includes(role as string)) {
            q = q.eq('role', role);
          }
          return q;
        });
      };

      let allCandidates: any[] = [];
      try {
        allCandidates = await fetchCandidateInviters(true, true);
      } catch (colErr: any) {
        if (colErr?.message?.includes('withdrawal_locked') || colErr?.message?.includes('phone_number')) {
          allCandidates = await fetchCandidateInviters(
            !colErr.message?.includes('withdrawal_locked'),
            !colErr.message?.includes('phone_number')
          );
        } else {
          throw colErr;
        }
      }

      const trimmedSearch = String(search || '').trim().toLowerCase();
      const matched = allCandidates
        .map((u: any) => {
          const cnt = (refCounts.get(String(u.id)) || 0) + (u.telegram_id && String(u.telegram_id) !== String(u.id) ? (refCounts.get(String(u.telegram_id)) || 0) : 0);
          return { ...u, invitedCount: cnt };
        })
        .filter((u: any) => {
          if (u.invitedCount <= 0) return false;
          if (phoneFilter === 'has' && !String(u.phone_number || '').trim()) return false;
          if (phoneFilter === 'none' && String(u.phone_number || '').trim()) return false;
          if (trimmedSearch) {
            const matches =
              String(u.first_name || '').toLowerCase().includes(trimmedSearch) ||
              String(u.username || '').toLowerCase().includes(trimmedSearch) ||
              String(u.telegram_id || '').toLowerCase() === trimmedSearch ||
              String(u.phone_number || '').toLowerCase().includes(trimmedSearch);
            if (!matches) return false;
          }
          return true;
        })
        .sort((a: any, b: any) => b.invitedCount - a.invitedCount || new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

      const pageSlice = matched.slice(offset, offset + limitNum);
      const tgIds = pageSlice.map((u: any) => u.telegram_id).filter(Boolean);
      const statsMap: Record<string, { totalDeposited: number; depositCount: number }> = {};
      if (tgIds.length > 0) {
        const { data: depositStats } = await supabase
          .from('deposits').select('telegram_id, amount, status')
          .in('telegram_id', tgIds).eq('status', 'approved');
        for (const d of depositStats || []) {
          if (!statsMap[d.telegram_id]) statsMap[d.telegram_id] = { totalDeposited: 0, depositCount: 0 };
          statsMap[d.telegram_id].totalDeposited += Number(d.amount);
          statsMap[d.telegram_id].depositCount += 1;
        }
      }

      const enriched = pageSlice.map((u: any) => ({
        ...u,
        totalDeposited: statsMap[u.telegram_id]?.totalDeposited || 0,
        depositCount: statsMap[u.telegram_id]?.depositCount || 0,
      }));
      res.json({ users: enriched, total: matched.length, page: pageNum, limit: limitNum });
      return;
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to filter invited users' });
      return;
    }
  }

  const buildUsersQuery = (withLockCol: boolean, withPhoneCol: boolean) => {
    const cols = [
      'id', 'telegram_id', 'username', 'first_name', 'role', 'status',
      ...(withPhoneCol ? ['phone_number'] : []),
      ...(withLockCol ? ['withdrawal_locked'] : []),
      'main_balance', 'bonus_balance', 'total_wins', 'created_at',
    ].join(', ');

    let query = supabase
      .from('users')
      .select(cols, { count: 'exact' });

    if (role && role !== 'all' && ['user', 'agent', 'worker', 'promoter', 'inviter', 'admin'].includes(role as string)) {
      query = query.eq('role', role);
    }

    const trimmedSearch = String(search || '').trim();
    if (withPhoneCol) {
      if (phoneFilter === 'has') {
        query = query.not('phone_number', 'is', null).neq('phone_number', '');
      } else if (phoneFilter === 'none') {
        if (!trimmedSearch) {
          query = query.or('phone_number.is.null,phone_number.eq.');
        } else {
          query = query.is('phone_number', null);
        }
      }
    }

    if (trimmedSearch) {
      const orParts = [`username.ilike.%${trimmedSearch}%`, `first_name.ilike.%${trimmedSearch}%`, `telegram_id.eq.${trimmedSearch}`];
      if (withPhoneCol) orParts.push(`phone_number.ilike.%${trimmedSearch}%`);
      query = query.or(orParts.join(','));
    }

    return query
      .order('created_at', { ascending: false })
      .range(offset, offset + limitNum - 1);
  };

  let { data, error, count } = await buildUsersQuery(true, true);
  if (error && (error.message?.includes('withdrawal_locked') || error.message?.includes('phone_number'))) {
    const fb = await buildUsersQuery(
      !error.message?.includes('withdrawal_locked'),
      !error.message?.includes('phone_number')
    );
    data = fb.data as any;
    error = fb.error;
    count = fb.count;
  }
  if (error) { res.status(500).json({ error: error.message }); return; }

  const telegramIds = (data || []).map((u: any) => u.telegram_id);
  const pageRefs = Array.from(
    new Set(
      (data || []).flatMap((u: any) => [String(u.id || ''), String(u.telegram_id || '')]).filter(Boolean)
    )
  );

  let statsMap: Record<string, { totalDeposited: number; depositCount: number }> = {};
  const invitedCountsByRef = new Map<string, number>();

  await Promise.all([
    (async () => {
      if (telegramIds.length === 0) return;
      const { data: depositStats } = await supabase
        .from('deposits').select('telegram_id, amount, status')
        .in('telegram_id', telegramIds).eq('status', 'approved');
      for (const d of depositStats || []) {
        if (!statsMap[d.telegram_id]) statsMap[d.telegram_id] = { totalDeposited: 0, depositCount: 0 };
        statsMap[d.telegram_id].totalDeposited += Number(d.amount);
        statsMap[d.telegram_id].depositCount += 1;
      }
    })(),
    (async () => {
      if (pageRefs.length === 0) return;
      const { data: refRows } = await supabase
        .from('users')
        .select('inviter_id')
        .in('inviter_id', pageRefs);
      for (const r of refRows || []) {
        const key = String(r.inviter_id || '').trim();
        if (key) invitedCountsByRef.set(key, (invitedCountsByRef.get(key) || 0) + 1);
      }
    })(),
  ]);

  const enriched = (data || []).map((u: any) => ({
    ...u,
    totalDeposited: statsMap[u.telegram_id]?.totalDeposited || 0,
    depositCount: statsMap[u.telegram_id]?.depositCount || 0,
    invitedCount:
      (invitedCountsByRef.get(String(u.id || '')) || 0) +
      (u.telegram_id && String(u.telegram_id) !== String(u.id)
        ? (invitedCountsByRef.get(String(u.telegram_id)) || 0)
        : 0),
  }));

  res.json({ users: enriched, total: count || 0, page: pageNum, limit: limitNum });
});

router.get('/users/:telegramId', async (req, res) => {
  const { data: user, error } = await supabase.from('users').select('*').eq('telegram_id', req.params.telegramId).single();
  if (error || !user) { res.status(404).json({ error: 'User not found' }); return; }

  const [dRes, wRes, invCountRes] = await Promise.all([
    supabase.from('deposits').select('*').eq('telegram_id', req.params.telegramId).order('created_at', { ascending: false }).limit(20),
    supabase.from('withdrawals').select('*').eq('telegram_id', req.params.telegramId).order('created_at', { ascending: false }).limit(20),
    supabase
      .from('users')
      .select('*', { count: 'exact', head: true })
      .or(`inviter_id.eq.${user.id},inviter_id.eq.${user.telegram_id}`),
  ]);

  const totalDeposited = (dRes.data || []).filter((d: any) => d.status === 'approved').reduce((s: number, d: any) => s + Number(d.amount), 0);
  const totalWithdrawn = (wRes.data || []).filter((w: any) => w.status === 'approved').reduce((s: number, w: any) => s + Number(w.amount), 0);
  const invitedCount = invCountRes.count || 0;

  let inviterStats: {
    totalInvited: number;
    releasedCommission: number;
    pendingCommission: number;
    commissionRate: number;
  } | null = null;

  if (user.role === 'inviter') {
    const { data: commRows } = await supabase
      .from('inviter_commissions')
      .select('commission_amount, status')
      .or(`inviter_id.eq.${user.id},inviter_telegram_id.eq.${user.telegram_id}`);

    let releasedCommission = 0;
    let pendingCommission = 0;
    for (const c of commRows || []) {
      if (c.status === 'released') releasedCommission += Number(c.commission_amount || 0);
      else if (c.status === 'pending') pendingCommission += Number(c.commission_amount || 0);
    }

    inviterStats = {
      totalInvited: invitedCount,
      releasedCommission: Number(releasedCommission.toFixed(2)),
      pendingCommission: Number(pendingCommission.toFixed(2)),
      commissionRate: Number((user as any).inviter_commission_rate ?? DEFAULT_INVITER_RATE_PCT),
    };
  }

  res.json({
    user,
    deposits: dRes.data || [],
    withdrawals: wRes.data || [],
    totalDeposited,
    totalWithdrawn,
    invitedCount,
    inviterStats,
  });
});

// ── GET /api/admin/users/:telegramId/invited — All users invited by ANY user ──
router.get('/users/:telegramId/invited', async (req, res) => {
  try {
    const { data: parentUser, error: uErr } = await supabase
      .from('users')
      .select('id, telegram_id, first_name, username')
      .eq('telegram_id', req.params.telegramId)
      .maybeSingle();

    if (uErr || !parentUser) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const search = String(req.query.search || '').trim().toLowerCase().replace(/^@/, '');
    const filter = String(req.query.filter || 'all').trim().toLowerCase();
    const pageNum = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(String(req.query.limit || '20'), 10) || 20));
    const offset = (pageNum - 1) * limitNum;

    const loadInvited = async (withPhoneCol: boolean) => {
      const cols = [
        'id', 'telegram_id', 'username', 'first_name', 'role', 'status',
        ...(withPhoneCol ? ['phone_number'] : []),
        'main_balance', 'bonus_balance', 'total_wins', 'created_at',
      ].join(', ');
      return fetchAllPaginatedRows<any>((fromIdx, toIdx) =>
        supabase
          .from('users')
          .select(cols)
          .or(`inviter_id.eq.${parentUser.id},inviter_id.eq.${parentUser.telegram_id}`)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .range(fromIdx, toIdx)
      );
    };

    let allInvited: any[] = [];
    try {
      allInvited = await loadInvited(true);
    } catch (err: any) {
      if (err?.message?.includes('phone_number')) {
        allInvited = await loadInvited(false);
      } else {
        throw err;
      }
    }

    // Aggregate approved deposits & total withdrawals per invited user (batched 500 at a time)
    const tgIds = allInvited.map((u: any) => u.telegram_id).filter(Boolean);
    const depStats = new Map<string, { totalDeposited: number; depositCount: number }>();
    const wdStats = new Map<string, { totalWithdrawn: number }>();

    for (let i = 0; i < tgIds.length; i += 500) {
      const chunk = tgIds.slice(i, i + 500);
      const [deps, wds] = await Promise.all([
        fetchAllPaginatedRows<any>((fromIdx, toIdx) =>
          supabase
            .from('deposits')
            .select('telegram_id, amount')
            .in('telegram_id', chunk)
            .eq('status', 'approved')
            .order('id', { ascending: true })
            .range(fromIdx, toIdx)
        ),
        fetchAllPaginatedRows<any>((fromIdx, toIdx) =>
          supabase
            .from('withdrawals')
            .select('telegram_id, amount')
            .in('telegram_id', chunk)
            .eq('status', 'approved')
            .order('id', { ascending: true })
            .range(fromIdx, toIdx)
        ),
      ]);

      for (const d of deps) {
        const cur = depStats.get(d.telegram_id) || { totalDeposited: 0, depositCount: 0 };
        cur.totalDeposited += Number(d.amount || 0);
        cur.depositCount += 1;
        depStats.set(d.telegram_id, cur);
      }
      for (const w of wds) {
        const cur = wdStats.get(w.telegram_id) || { totalWithdrawn: 0 };
        cur.totalWithdrawn += Number(w.amount || 0);
        wdStats.set(w.telegram_id, cur);
      }
    }

    let summaryDeposited = 0;
    let activeDepositors = 0;
    let withPhoneCount = 0;

    const enrichedAll = allInvited.map((u: any) => {
      const d = depStats.get(u.telegram_id) || { totalDeposited: 0, depositCount: 0 };
      const w = wdStats.get(u.telegram_id) || { totalWithdrawn: 0 };
      if (d.depositCount > 0) activeDepositors += 1;
      summaryDeposited += d.totalDeposited;
      if (String(u.phone_number || '').trim()) withPhoneCount += 1;

      return {
        ...u,
        totalDeposited: Number(d.totalDeposited.toFixed(2)),
        depositCount: d.depositCount,
        totalWithdrawn: Number(w.totalWithdrawn.toFixed(2)),
      };
    });

    const filtered = enrichedAll.filter((u: any) => {
      if (filter === 'deposited' && u.depositCount <= 0) return false;
      if (filter === 'no_deposit' && u.depositCount > 0) return false;
      if (filter === 'has_phone' && !String(u.phone_number || '').trim()) return false;
      if (search) {
        const matches =
          String(u.first_name || '').toLowerCase().includes(search) ||
          String(u.username || '').toLowerCase().includes(search) ||
          String(u.telegram_id || '').toLowerCase().includes(search) ||
          String(u.phone_number || '').toLowerCase().includes(search);
        if (!matches) return false;
      }
      return true;
    });

    const paged = filtered.slice(offset, offset + limitNum);
    res.json({
      invited: paged,
      total: filtered.length,
      page: pageNum,
      limit: limitNum,
      summary: {
        totalInvited: enrichedAll.length,
        activeDepositors,
        totalDeposited: Number(summaryDeposited.toFixed(2)),
        withPhoneCount,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load invited users' });
  }
});

router.put('/users/:telegramId/balance', async (req, res) => {
  const { field, amount, note } = req.body;
  if (!field || amount === undefined) { res.status(400).json({ error: 'field and amount required' }); return; }
  if (!['main_balance', 'bonus_balance'].includes(field)) { res.status(400).json({ error: 'Invalid field' }); return; }

  const { data: user } = await supabase.from('users').select('main_balance, bonus_balance').eq('telegram_id', req.params.telegramId).single();
  if (!user) { res.status(404).json({ error: 'User not found' }); return; }

  const current = Number((user as Record<string, any>)[field] || 0);
  const newValue = Math.max(0, current + Number(amount));
  const { error } = await supabase.from('users').update({ [field]: newValue }).eq('telegram_id', req.params.telegramId);
  if (error) { res.status(500).json({ error: error.message }); return; }

  try {
    const label = field === 'main_balance' ? 'Main Balance' : 'Bonus Balance';
    const sign = Number(amount) >= 0 ? '+' : '';
    const msg = `💼 *Balance Adjustment*\n\nYour ${label} has been adjusted by *${sign}${Number(amount).toLocaleString('en-US')} ETB*.\n${note ? `📝 Note: ${note}` : ''}\n\n💰 New ${label}: *${newValue.toLocaleString('en-US')} ETB*`;
    await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: req.params.telegramId, text: msg, parse_mode: 'Markdown' })
    });
  } catch (e) { console.error('Notify failed:', e); }

  res.json({ success: true, newValue });
});

function normalizeWorkerPhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/[^\d+]/g, '').trim();
  if (!digits) return null;
  const clean = digits.startsWith('+') ? digits.slice(1) : digits;
  if (/^0[79]\d{8}$/.test(clean)) return `+251${clean.slice(1)}`;
  if (/^251[79]\d{8}$/.test(clean)) return `+${clean}`;
  if (/^[79]\d{8}$/.test(clean)) return `+251${clean}`;
  if (clean.length >= 9 && clean.length <= 15 && /^\d+$/.test(clean)) return `+${clean}`;
  return null;
}

router.put('/users/:telegramId/role', async (req, res) => {
  const { role, phone_number } = req.body;
  if (!['user', 'agent', 'worker', 'promoter', 'inviter', 'admin'].includes(role)) { res.status(400).json({ error: 'Invalid role' }); return; }
  const updateData: any = { role };

  if (role === 'worker') {
    const providedPhone = normalizeWorkerPhone(phone_number);
    const { data: curUser } = await supabase
      .from('users')
      .select('phone_number')
      .eq('telegram_id', req.params.telegramId)
      .maybeSingle();
    const existingPhone = normalizeWorkerPhone(curUser?.phone_number);
    const finalPhone = providedPhone || existingPhone;
    if (!finalPhone) {
      res.status(400).json({ error: 'Phone number is required when assigning the Worker role (e.g. 09XXXXXXXX).' });
      return;
    }
    updateData.phone_number = finalPhone;
  }

  if (role === 'inviter') {
    const { data: cur } = await supabase
      .from('users')
      .select('inviter_commission_rate')
      .eq('telegram_id', req.params.telegramId)
      .maybeSingle();
    if (cur && (cur.inviter_commission_rate === null || cur.inviter_commission_rate === undefined)) {
      updateData.inviter_commission_rate = DEFAULT_INVITER_RATE_PCT;
    }
    await recordInviterActivationTimestamp(req.params.telegramId);
  }
  const { error } = await supabase.from('users').update(updateData).eq('telegram_id', req.params.telegramId);
  if (error && error.message?.includes('inviter_commission_rate')) {
    const fb = await supabase.from('users').update({ role }).eq('telegram_id', req.params.telegramId);
    if (fb.error) { res.status(500).json({ error: fb.error.message }); return; }
    res.json({ success: true });
    return;
  }
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true, phone_number: updateData.phone_number || undefined });
});

router.put('/users/:telegramId/phone', async (req, res) => {
  const normalized = normalizeWorkerPhone(req.body?.phone_number);
  if (!normalized) {
    res.status(400).json({ error: 'Please enter a valid phone number (e.g. 09XXXXXXXX or +2519XXXXXXXX).' });
    return;
  }
  const { error } = await supabase
    .from('users')
    .update({ phone_number: normalized })
    .eq('telegram_id', req.params.telegramId);
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true, phone_number: normalized });
});

router.put('/users/:telegramId/inviter-rate', async (req, res) => {
  const rawRate = Number(req.body?.rate);
  if (isNaN(rawRate) || rawRate < 0 || rawRate > 100) {
    res.status(400).json({ error: 'Commission rate must be between 0 and 100%' });
    return;
  }
  const rate = Number(rawRate.toFixed(2));
  const { error } = await supabase
    .from('users')
    .update({ inviter_commission_rate: rate })
    .eq('telegram_id', req.params.telegramId);
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true, inviter_commission_rate: rate });
});

router.put('/users/:telegramId/status', async (req, res) => {
  const { status } = req.body;
  if (!['active', 'inactive'].includes(status)) { res.status(400).json({ error: 'Invalid status' }); return; }
  const { error } = await supabase.from('users').update({ status }).eq('telegram_id', req.params.telegramId);
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true });
});

router.put('/users/:telegramId/withdrawal-lock', async (req, res) => {
  const locked = Boolean(req.body?.withdrawal_locked);
  const { error } = await supabase
    .from('users')
    .update({ withdrawal_locked: locked })
    .eq('telegram_id', req.params.telegramId);
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true, withdrawal_locked: locked });
});

router.put('/users/:telegramId/reset-password', async (req, res) => {
  const { new_password } = req.body || {};
  const safePassword = (new_password || '').toString().trim();
  if (!safePassword || safePassword.length < 4) {
    res.status(400).json({ error: 'Password must be at least 4 characters • የይለፍ ቃል ቢያንስ 4 ፊደል መሆን አለበት' });
    return;
  }

  const { data: user, error: userErr } = await supabase
    .from('users')
    .select('id, telegram_id, username, first_name')
    .eq('telegram_id', req.params.telegramId)
    .maybeSingle();

  if (userErr || !user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  const password_hash = hashPassword(safePassword);
  const { error: updateErr } = await supabase
    .from('users')
    .update({ password_hash })
    .eq('telegram_id', req.params.telegramId);

  if (updateErr) {
    res.status(500).json({ error: updateErr.message });
    return;
  }

  // Notify user on Telegram if applicable
  try {
    const msg = `🔐 *Password Reset by Admin*\n\nYour account password has been updated by administrator.\n\n🔑 *New Password:* \`${safePassword}\`\n🆔 *Telegram ID:* \`${user.telegram_id}\`\n\nYou can use this Telegram ID and password to log in on the Web / PWA app!`;
    await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: user.telegram_id, text: msg, parse_mode: 'Markdown' })
    });
  } catch (e) {
    // Non-blocking notification
  }

  res.json({ success: true, message: `Password reset successfully to: ${safePassword}` });
});

// ─── WORKERS ───────────────────────────────────────────────────────────────────

router.get('/workers', async (req, res) => {
  let { data, error } = await supabase
    .from('users')
    .select('id, telegram_id, username, first_name, role, status, permissions, created_at')
    .eq('role', 'worker')
    .order('created_at', { ascending: false });
    
  if (error && error.message.includes('permissions')) {
    const fallback = await supabase
      .from('users')
      .select('id, telegram_id, username, first_name, role, status, created_at')
      .eq('role', 'worker')
      .order('created_at', { ascending: false });
    data = fallback.data as any;
    error = fallback.error;
  }
  
  if (error) { res.status(500).json({ error: error.message }); return; }

  // Enrich workers with their assigned deposit methods count
  const { data: rawMethods } = await supabase.from('deposit_methods').select('*').eq('is_active', true);
  const enrichedMethods = await enrichDepositMethodsWithWorkers(rawMethods || []);
  const byWorker: Record<string, Array<{ id: string; type: string; name: string; account_number: string }>> = {};
  for (const m of enrichedMethods) {
    const wid = String((m as any).worker_telegram_id || '').trim();
    if (!wid) continue;
    if (!byWorker[wid]) byWorker[wid] = [];
    byWorker[wid].push({ id: m.id, type: m.type, name: m.name, account_number: m.account_number });
  }

  const enrichedWorkers = (data || []).map((w: any) => {
    const assigned = byWorker[String(w.telegram_id)] || [];
    return {
      ...w,
      assigned_methods: assigned,
      assigned_methods_count: assigned.length,
    };
  });

  res.json({ workers: enrichedWorkers });
});

router.put('/workers/:telegramId/permissions', async (req, res) => {
  const { permissions } = req.body;
  const { error } = await supabase
    .from('users')
    .update({ permissions })
    .eq('telegram_id', req.params.telegramId)
    .eq('role', 'worker');
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true });
});

// ─── SETTINGS ────────────────────────────────────────────────────────────────

// GET /admin/settings — return all key/value settings
router.get('/settings', validateTelegramAuth, requireAdmin, async (_req, res) => {
  const { data, error } = await supabase.from('settings').select('key, value');
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ settings: data || [] });
});

// PUT /admin/settings — upsert a single setting by key
router.put('/settings', validateTelegramAuth, requireAdmin, async (req, res) => {
  const { key, value } = req.body;
  if (!key || value === undefined) { res.status(400).json({ error: 'key and value are required' }); return; }

  const { error } = await supabase
    .from('settings')
    .upsert({ key, value: String(value) }, { onConflict: 'key' });

  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true });
});

// ─── BINGO ADMIN MONITORING ───────────────────────────────────────────────────

// GET /admin/bingo-games — list recent games for monitoring
router.get('/bingo-games', validateTelegramAuth, requireAdmin, async (_req, res) => {
  const { data, error } = await supabase
    .from('bingo_games')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data);
});

// GET /admin/bingo-games/:id/players — get player count + list for a game
router.get('/bingo-games/:id/players', validateTelegramAuth, requireAdmin, async (req, res) => {
  const { data, error } = await supabase
    .from('bingo_players')
    .select('cartela_number, telegram_id, created_at')
    .eq('game_id', req.params.id)
    .order('created_at', { ascending: true });
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ count: (data || []).length, players: data });
});

// POST /admin/purge-finished-games — immediately purge all finished games to reclaim database storage
router.post('/purge-finished-games', validateTelegramAuth, requireAdmin, async (_req, res) => {
  try {
    const { data: deleted, error } = await supabase
      .from('bingo_games')
      .delete()
      .eq('status', 'finished')
      .select('id');
    if (error) { res.status(500).json({ error: error.message }); return; }
    res.json({ success: true, purged_count: deleted?.length || 0 });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/bingo-report — advanced report with time filters
router.get('/bingo-report', validateTelegramAuth, requireAdmin, async (req, res) => {
  const period = (req.query.period as string) || 'today';
  const timeRange = getTimeFilterRangeIso(period);

  // Fetch games
  let gamesQuery = supabase
    .from('bingo_games')
    .select('id, stake, status, winner_prize, winner_first_name, winner_cartela, created_at, finished_at');
  if (timeRange.from) gamesQuery = gamesQuery.gte('created_at', timeRange.from);
  if (timeRange.to) gamesQuery = gamesQuery.lt('created_at', timeRange.to);

  const { data: games, error } = await gamesQuery.order('created_at', { ascending: false });

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  // Fetch all players in date range to calculate collected stakes accurately
  let playersQuery = supabase
    .from('bingo_players')
    .select('game_id');
  if (timeRange.from) playersQuery = playersQuery.gte('created_at', timeRange.from);
  if (timeRange.to) playersQuery = playersQuery.lt('created_at', timeRange.to);

  const { data: players } = await playersQuery;

  const playerCounts: Record<string, number> = {};
  (players || []).forEach(p => {
    playerCounts[p.game_id] = (playerCounts[p.game_id] || 0) + 1;
  });

  let total_games = 0;
  let total_stakes_collected = 0;
  let total_prizes_paid = 0;

  const enrichedGames = (games || []).map(g => {
    const pc = playerCounts[g.id] || 0;
    const collected = pc * Number(g.stake);
    const paid = Number(g.winner_prize || 0);
    
    if (g.status === 'finished') {
      total_games++;
      total_stakes_collected += collected;
      total_prizes_paid += paid;
    }

    return { ...g, players_count: pc, collected, paid };
  });

  res.json({
    stats: {
      total_games,
      total_stakes_collected,
      total_prizes_paid,
      profit: total_stakes_collected - total_prizes_paid
    },
    games: enrichedGames
  });
});

// GET /admin/room-ranking — advanced room analytics ranked by commission, games, players
router.get('/room-ranking', validateTelegramAuth, requireAdmin, async (req, res) => {
  const period = (req.query.period as string) || 'week';

  let startDate = new Date();
  startDate.setHours(0, 0, 0, 0);
  let endDate = new Date();
  endDate.setHours(23, 59, 59, 999);
  const now = new Date();

  switch (period) {
    case 'today': break;
    case 'week':
      startDate.setDate(now.getDate() - 7);
      endDate = now;
      break;
    case 'month':
      startDate.setMonth(now.getMonth() - 1);
      endDate = now;
      break;
    case 'all':
      startDate = new Date(0);
      endDate = now;
      break;
    default: break;
  }

  try {
    // 1. Fetch all rooms
    const { data: rooms } = await supabase
      .from('rooms')
      .select('id, room_name, status, commission_rate, promoter_commission_rate, agent_name, total_games, created_at, is_pinned');

    // 2. Fetch finished games in period
    const { data: periodGames } = await supabase
      .from('bingo_games')
      .select('id, room_id, stake, winner_prize, total_players, created_at, finished_at')
      .eq('status', 'finished')
      .gte('created_at', startDate.toISOString())
      .lte('created_at', endDate.toISOString())
      .limit(50000);

    // 3. Fetch active players per room right now
    const { data: activeGames } = await supabase
      .from('bingo_games')
      .select('room_id, total_players')
      .in('status', ['waiting', 'calling']);

    const activePlayers: Record<string, number> = {};
    (activeGames || []).forEach((g: any) => {
      if (g.room_id) activePlayers[g.room_id] = (activePlayers[g.room_id] || 0) + Number(g.total_players || 0);
    });

    // 4. Fetch player counts for period games
    const periodGameIds = (periodGames || []).map((g: any) => g.id);
    let playerCountMap: Record<string, number> = {};
    let uniquePlayerMap: Record<string, Set<string>> = {};
    if (periodGameIds.length > 0) {
      const { data: bplayers } = await supabase
        .from('bingo_players')
        .select('game_id, telegram_id')
        .in('game_id', periodGameIds)
        .limit(100000);
      (bplayers || []).forEach((p: any) => {
        playerCountMap[p.game_id] = (playerCountMap[p.game_id] || 0) + 1;
        if (!uniquePlayerMap[p.game_id]) uniquePlayerMap[p.game_id] = new Set();
        if (p.telegram_id) uniquePlayerMap[p.game_id].add(p.telegram_id);
      });
    }

    // 5. Build per-room stats
    const roomMap: Record<string, any> = {};
    (rooms || []).forEach((r: any) => {
      roomMap[r.id] = {
        id: r.id,
        room_name: r.room_name,
        status: r.status,
        agent_name: r.agent_name || null,
        commission_rate: Number(r.commission_rate ?? 7),
        promoter_commission_rate: Number(r.promoter_commission_rate ?? 3),
        total_games_all_time: Number(r.total_games || 0),
        is_pinned: Boolean(r.is_pinned),
        created_at: r.created_at,
        // period stats
        period_games: 0,
        period_pot: 0,
        period_room_commission: 0,
        period_promoter_commission: 0,
        period_platform_commission: 0,
        period_winner_prizes: 0,
        active_players: activePlayers[r.id] || 0,
      };
    });

    // 6. Accumulate period stats per room
    (periodGames || []).forEach((g: any) => {
      const room = roomMap[g.room_id];
      if (!room) return;
      const cartelasCount = playerCountMap[g.id] || Number(g.total_players || 0);
      const uniqueCount = uniquePlayerMap[g.id]?.size || Number(g.total_players || 0);
      const stake = Number(g.stake || 0);
      const pot = cartelasCount * stake;
      const prize = Number(g.winner_prize || 0);

      let roomComm = 0;
      let promoComm = 0;
      let platComm = 0;

      // In Bingo, commission (20% total house cut) is ONLY charged when unique players >= 3!
      // If unique players < 3, 100% of the pot went to the winner (0% platform fee, 0% room, 0% promoter).
      if (uniqueCount >= 3) {
        const totalCut = Math.max(0, pot - prize);
        const commRate = Number(room.commission_rate ?? 7);
        const promoRate = Number(room.promoter_commission_rate ?? 3);
        
        roomComm = Math.min(totalCut, (pot * commRate) / 100);
        promoComm = Math.min(Math.max(0, totalCut - roomComm), (pot * promoRate) / 100);
        platComm = Math.max(0, totalCut - roomComm - promoComm);
      }

      room.period_games += 1;
      room.period_pot += pot;
      room.period_room_commission += roomComm;
      room.period_promoter_commission += promoComm;
      room.period_platform_commission += platComm;
      room.period_winner_prizes += prize;
    });

    // 7. Round and rank
    const rankedRooms = Object.values(roomMap).map((r: any) => ({
      ...r,
      period_pot: Math.round(r.period_pot * 100) / 100,
      period_room_commission: Math.round(r.period_room_commission * 100) / 100,
      period_promoter_commission: Math.round(r.period_promoter_commission * 100) / 100,
      period_platform_commission: Math.round(r.period_platform_commission * 100) / 100,
      period_winner_prizes: Math.round(r.period_winner_prizes * 100) / 100,
    })).sort((a, b) => {
      // Rank by: period_room_commission DESC → active_players DESC → total_games DESC
      const commDiff = b.period_room_commission - a.period_room_commission;
      if (Math.abs(commDiff) > 0.001) return commDiff;
      const playerDiff = b.active_players - a.active_players;
      if (playerDiff !== 0) return playerDiff;
      return b.total_games_all_time - a.total_games_all_time;
    });

    // 8. Grand totals
    const totals = rankedRooms.reduce((acc, r) => ({
      total_games: acc.total_games + r.period_games,
      total_pot: acc.total_pot + r.period_pot,
      total_room_commission: acc.total_room_commission + r.period_room_commission,
      total_promoter_commission: acc.total_promoter_commission + r.period_promoter_commission,
      total_platform_commission: acc.total_platform_commission + r.period_platform_commission,
    }), { total_games: 0, total_pot: 0, total_room_commission: 0, total_promoter_commission: 0, total_platform_commission: 0 });

    res.json({
      rooms: rankedRooms,
      totals: {
        total_games: totals.total_games,
        total_pot: Math.round(totals.total_pot * 100) / 100,
        total_room_commission: Math.round(totals.total_room_commission * 100) / 100,
        total_promoter_commission: Math.round(totals.total_promoter_commission * 100) / 100,
        total_platform_commission: Math.round(totals.total_platform_commission * 100) / 100,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/bingo-games/:id/finish — force-finish a stuck game
router.post('/bingo-games/:id/finish', validateTelegramAuth, requireAdmin, async (req, res) => {
  const { error } = await supabase
    .from('bingo_games')
    .update({ status: 'finished', finished_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', req.params.id);
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true });
});


// ─── AGENTS & ROOMS ──────────────────────────────────────────────────────────

// GET /admin/agents — list all agents and their rooms
router.get('/agents', async (_req, res) => {
  try {
    const { data: agents, error: aErr } = await supabase
      .from('users')
      .select('id, telegram_id, username, first_name, role, status, main_balance, bonus_balance, total_wins, created_at')
      .eq('role', 'agent')
      .order('created_at', { ascending: false });

    if (aErr) throw aErr;

    const { data: rooms, error: rErr } = await supabase.from('rooms').select('*');
    if (rErr && !rErr.message.includes('does not exist')) throw rErr;

    const roomByAgent = new Map<string, any>();
    (rooms || []).forEach((r: any) => {
      if (r.agent_id) roomByAgent.set(r.agent_id, r);
    });

    const result = (agents || []).map((a: any) => ({
      ...a,
      room: roomByAgent.get(a.id) || roomByAgent.get(a.telegram_id) || null,
    }));

    res.json({ agents: result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/agents/search/:telegramId — search user and their assigned room
router.get('/agents/search/:telegramId', async (req, res) => {
  try {
    const { data: user, error: uErr } = await supabase
      .from('users')
      .select('id, telegram_id, username, first_name, role, status, main_balance, bonus_balance, total_wins, created_at, inviter_id')
      .eq('telegram_id', req.params.telegramId)
      .maybeSingle();

    if (uErr) throw uErr;
    if (!user) {
      res.status(404).json({ error: 'User not found with this Telegram ID' });
      return;
    }

    // Check room by user.id (UUID) OR telegram_id
    let room = null;
    const { data: r1 } = await supabase
      .from('rooms')
      .select('*')
      .eq('agent_id', user.id)
      .maybeSingle();
    room = r1;

    if (!room) {
      const { data: r2 } = await supabase
        .from('rooms')
        .select('*')
        .eq('agent_id', req.params.telegramId)
        .maybeSingle();
      room = r2;
    }

    // If room or user has promoter, enrich with promoter details
    const effectivePromoterId = room?.promoter_id || user.inviter_id || null;
    let promoter_name: string | null = null;
    let promoter_telegram_id: string | null = null;
    if (effectivePromoterId) {
      const isUuidP = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(effectivePromoterId);
      const { data: prUser } = await (isUuidP
        ? supabase.from('users').select('telegram_id, first_name, username').eq('id', effectivePromoterId)
        : supabase.from('users').select('telegram_id, first_name, username').eq('telegram_id', effectivePromoterId)
      ).maybeSingle();
      if (prUser) {
        promoter_name = prUser.first_name || prUser.username || null;
        promoter_telegram_id = prUser.telegram_id || null;
      }
    }

    res.json({
      user,
      room: room ? { ...room, promoter_name, promoter_telegram_id } : null,
      suggested_promoter_id: effectivePromoterId,
      suggested_promoter_name: promoter_name,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/agents/assign-room — assign or create a room for an agent
router.post('/agents/assign-room', async (req, res) => {
  try {
    const { telegramId, roomName, status, commission_rate, is_pinned, is_private, promoter_id, promoter_commission_rate } = req.body;
    if (!telegramId) {
      res.status(400).json({ error: 'telegramId is required' });
      return;
    }

    // Check user
    const { data: user, error: uErr } = await supabase
      .from('users')
      .select('id, telegram_id, username, first_name, role, inviter_id')
      .eq('telegram_id', telegramId)
      .maybeSingle();

    if (uErr) throw uErr;
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    // Ensure user has agent role (promote if user/worker)
    if (user.role !== 'agent' && user.role !== 'admin') {
      await supabase.from('users').update({ role: 'agent' }).eq('telegram_id', telegramId);
    }

    const assignedRoomName = roomName?.trim() || `${user.first_name || user.username || 'Agent'}'s Room`;
    const roomStatus = status || 'active';
    const commRate = commission_rate !== undefined ? Number(commission_rate) : 10;
    const isPinned = is_pinned !== undefined ? Boolean(is_pinned) : false;
    const isPrivate = is_private !== undefined ? Boolean(is_private) : false;
    const promoterCommRate = promoter_commission_rate !== undefined ? Number(promoter_commission_rate) : 3;
    // promoter_id: use provided promoter_id, or fallback to the agent's inviter_id (promoter UUID)
    let promoterId: string | null = null;
    if (promoter_id !== undefined && promoter_id !== null) {
      promoterId = typeof promoter_id === 'string' && promoter_id.trim() ? promoter_id.trim() : null;
    } else {
      promoterId = user.inviter_id || null;
    }

    // Check if room already exists by user.id (UUID) or telegramId
    let existingRoom = null;
    const { data: er1 } = await supabase.from('rooms').select('id').eq('agent_id', user.id).maybeSingle();
    existingRoom = er1;
    if (!existingRoom) {
      const { data: er2 } = await supabase.from('rooms').select('id').eq('agent_id', telegramId).maybeSingle();
      existingRoom = er2;
    }

    let roomResult = null;
    if (existingRoom) {
      // Update existing room with user.id (UUID) as agent_id
      const updateRoomPayload: any = {
        agent_id: user.id, // Store users.id UUID!
        room_name: assignedRoomName,
        agent_name: user.first_name || user.username || 'Agent',
        status: roomStatus,
        commission_rate: commRate,
        is_pinned: isPinned,
        is_private: isPrivate,
        promoter_commission_rate: promoterCommRate,
        stakes: (req.body.stakes && Array.isArray(req.body.stakes)) ? req.body.stakes : undefined,
        updated_at: new Date().toISOString(),
      };
      if (req.body.system_players_risk_percent !== undefined) {
        updateRoomPayload.system_players_risk_percent = Math.max(0, Math.min(100, Number(req.body.system_players_risk_percent)));
      }
      if (req.body.system_players_monthly_price !== undefined) {
        updateRoomPayload.system_players_monthly_price = Math.max(0, Number(req.body.system_players_monthly_price));
      }
      if (!updateRoomPayload.stakes) delete updateRoomPayload.stakes;
      if (promoterId !== null) updateRoomPayload.promoter_id = promoterId;
      const { data: updated, error: uErr } = await supabase
        .from('rooms')
        .update(updateRoomPayload)
        .eq('id', existingRoom.id)
        .select()
        .single();
      if (uErr) throw uErr;
      roomResult = updated;
    } else {
      // Calculate next sequential room_number (1, 2, 3...)
      let nextRoomNumber = 1;
      try {
        const { data: maxRoom } = await supabase
          .from('rooms')
          .select('room_number')
          .order('room_number', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (maxRoom?.room_number) {
          nextRoomNumber = Number(maxRoom.room_number) + 1;
        }
      } catch (e) {
        console.warn('Could not determine max room_number:', e);
      }

      // Insert new room with user.id (UUID) as agent_id
      const insertRoomPayload: any = {
        agent_id: user.id, // Store users.id UUID!
        room_name: assignedRoomName,
        room_number: nextRoomNumber,
        agent_name: user.first_name || user.username || 'Agent',
        total_games: 0,
        status: roomStatus,
        commission_rate: commRate,
        is_pinned: isPinned,
        is_private: isPrivate,
        promoter_commission_rate: promoterCommRate,
        system_players_risk_percent: req.body.system_players_risk_percent !== undefined ? Math.max(0, Math.min(100, Number(req.body.system_players_risk_percent))) : 0,
        system_players_monthly_price: req.body.system_players_monthly_price !== undefined ? Math.max(0, Number(req.body.system_players_monthly_price)) : 1000,
        updated_at: new Date().toISOString(),
      };
      if (promoterId !== null) insertRoomPayload.promoter_id = promoterId;

      let inserted = null;
      const { data: iData, error: iErr } = await supabase
        .from('rooms')
        .insert(insertRoomPayload)
        .select()
        .single();

      if (iErr) {
        // Fallback in case room_number column is not in DB yet
        delete insertRoomPayload.room_number;
        const { data: fbData, error: fbErr } = await supabase
          .from('rooms')
          .insert(insertRoomPayload)
          .select()
          .single();
        if (fbErr) throw fbErr;
        inserted = fbData;
      } else {
        inserted = iData;
      }
      roomResult = inserted;
    }

    res.json({ success: true, room: roomResult });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/rooms — get all rooms (enriched with real player count, agent balance, pinned status)
router.get('/rooms', async (_req, res) => {
  try {
    const { data: rooms, error } = await supabase
      .from('rooms')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) throw error;

    const enriched = await Promise.all(
      (rooms || []).map(async (r) => {
        let players = 0;
        let agent_balance = 0;
        let agent_telegram_id = '';
        let agent_first_name = r.agent_name || 'Agent';
        let promoter_name: string | null = null;
        let promoter_telegram_id: string | null = null;

        if (r.agent_id) {
          // Check if agent_id is UUID or telegram_id
          const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.agent_id);
          const { data: agUser } = await (isUuid
            ? supabase.from('users').select('id, telegram_id, main_balance, first_name, username').eq('id', r.agent_id)
            : supabase.from('users').select('id, telegram_id, main_balance, first_name, username').eq('telegram_id', r.agent_id)
          ).maybeSingle();

          if (agUser) {
            agent_balance = Number(agUser.main_balance || 0);
            agent_telegram_id = agUser.telegram_id;
            agent_first_name = agUser.first_name || agUser.username || agent_first_name;

            const { count } = await supabase
              .from('users')
              .select('id', { count: 'exact', head: true })
              .or(`inviter_id.eq.${agUser.id},inviter_id.eq.${agUser.telegram_id}`);
            players = count || 0;
          }
        }

        // Enrich promoter info
        if (r.promoter_id) {
          const isUuidP = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.promoter_id);
          const { data: prUser } = await (isUuidP
            ? supabase.from('users').select('telegram_id, first_name, username').eq('id', r.promoter_id)
            : supabase.from('users').select('telegram_id, first_name, username').eq('telegram_id', r.promoter_id)
          ).maybeSingle();
          if (prUser) {
            promoter_name = prUser.first_name || prUser.username || null;
            promoter_telegram_id = prUser.telegram_id || null;
          }
        }

        return {
          ...r,
          commission_rate: r.commission_rate ?? 10,
          promoter_commission_rate: r.promoter_commission_rate ?? 3,
          is_pinned: Boolean(r.is_pinned),
          is_private: Boolean(r.is_private),
          system_players_risk_percent: Number(r.system_players_risk_percent ?? 0),
          system_players_monthly_price: Number(r.system_players_monthly_price ?? 1000),
          system_players_enabled: Boolean(r.system_players_enabled),
          system_players_pro_level: Number(r.system_players_pro_level || 0),
          total_players: players,
          agent_balance,
          agent_telegram_id,
          agent_name: agent_first_name,
          promoter_name,
          promoter_telegram_id,
        };
      })
    );

    // Pinned rooms ALWAYS come first, then sequential room_number (1, 2, 3...)
    enriched.sort((a, b) => {
      if (Boolean(b.is_pinned) !== Boolean(a.is_pinned)) {
        return b.is_pinned ? 1 : -1;
      }
      if (a.room_number !== undefined && b.room_number !== undefined && a.room_number !== b.room_number) {
        return Number(a.room_number) - Number(b.room_number);
      }
      return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
    });

    res.json({ rooms: enriched });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /admin/rooms/:id — update room details
router.put('/rooms/:id', async (req, res) => {
  try {
    const updates: any = { updated_at: new Date().toISOString() };
    if (req.body.room_name !== undefined) updates.room_name = req.body.room_name;
    if (req.body.room_number !== undefined) updates.room_number = Number(req.body.room_number);
    if (req.body.status !== undefined) updates.status = req.body.status;
    if (req.body.total_games !== undefined) updates.total_games = Number(req.body.total_games);
    if (req.body.commission_rate !== undefined) updates.commission_rate = Number(req.body.commission_rate);
    if (req.body.promoter_commission_rate !== undefined) updates.promoter_commission_rate = Number(req.body.promoter_commission_rate);
    if (req.body.is_pinned !== undefined) updates.is_pinned = Boolean(req.body.is_pinned);
    if (req.body.is_private !== undefined) updates.is_private = Boolean(req.body.is_private);
    if (req.body.promoter_id !== undefined) updates.promoter_id = req.body.promoter_id || null;
    if (req.body.stakes !== undefined && Array.isArray(req.body.stakes)) updates.stakes = req.body.stakes;
    if (req.body.system_players_risk_percent !== undefined) {
      updates.system_players_risk_percent = Math.max(0, Math.min(100, Number(req.body.system_players_risk_percent)));
    }
    if (req.body.system_players_monthly_price !== undefined) {
      updates.system_players_monthly_price = Math.max(0, Number(req.body.system_players_monthly_price));
    }

    const { data: room, error } = await supabase
      .from('rooms')
      .update(updates)
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json({ success: true, room });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/promoters — get all promoters with their linked rooms and metrics
router.get('/promoters', async (_req, res) => {
  try {
    const { data: promoters, error: pErr } = await supabase
      .from('users')
      .select('id, telegram_id, username, first_name, role, status, main_balance, bonus_balance, created_at')
      .eq('role', 'promoter')
      .order('created_at', { ascending: false });

    if (pErr) throw pErr;

    const enriched = await Promise.all(
      (promoters || []).map(async (p) => {
        // Find rooms directly assigned to this promoter
        const { data: rooms } = await supabase
          .from('rooms')
          .select('id, room_name, status, total_games, commission_rate, promoter_commission_rate, agent_name, agent_id')
          .or(`promoter_id.eq.${p.id},promoter_id.eq.${p.telegram_id}`);

        // Count users invited by this promoter
        const { count: invitedCount } = await supabase
          .from('users')
          .select('id', { count: 'exact', head: true })
          .or(`inviter_id.eq.${p.id},inviter_id.eq.${p.telegram_id}`);

        return {
          ...p,
          rooms: rooms || [],
          total_rooms: (rooms || []).length,
          total_invited: invitedCount || 0,
        };
      })
    );

    res.json({ promoters: enriched });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/promoters/assign-room — assign or link a room to a promoter with custom commission rate
router.post('/promoters/assign-room', async (req, res) => {
  try {
    const { roomId, promoterId, promoter_commission_rate } = req.body;
    if (!roomId) {
      res.status(400).json({ error: 'roomId is required' });
      return;
    }

    const updates: any = {
      promoter_id: promoterId ? String(promoterId).trim() : null,
      promoter_commission_rate: promoter_commission_rate !== undefined ? Number(promoter_commission_rate) : 3,
      updated_at: new Date().toISOString(),
    };

    const { data: room, error } = await supabase
      .from('rooms')
      .update(updates)
      .eq('id', roomId)
      .select()
      .single();

    if (error) throw error;
    res.json({ success: true, room });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /admin/rooms/:id — delete a room
router.delete('/rooms/:id', async (req, res) => {
  try {
    const { error } = await supabase.from('rooms').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── SUPPORT VIDEOS ─────────────────────────────────────────────────────────

// GET /admin/support-videos
router.get('/support-videos', async (_req, res) => {
  try {
    const { data, error } = await supabase
      .from('support_videos')
      .select('*')
      .order('category')
      .order('sort_order')
      .order('created_at');
    if (error) throw error;

    // Also get settings for home popup
    const { data: settingsData } = await supabase
      .from('settings')
      .select('key, value')
      .in('key', ['home_popup_video_id', 'home_popup_video_views', 'home_popup_video_enabled']);

    const settingsMap: Record<string, string> = {};
    (settingsData || []).forEach((r: any) => { settingsMap[r.key] = r.value; });

    const activePopupId = settingsMap['home_popup_video_id'];
    const activePopupViews = parseInt(settingsMap['home_popup_video_views'] || '1', 10);
    const popupEnabled = settingsMap['home_popup_video_enabled'] !== 'false';

    const augmented = (data || []).map((v: any) => {
      const isHomePopup = activePopupId
        ? (v.id === activePopupId && popupEnabled)
        : (v.show_on_home ?? (v.category === 'how_to_use'));

      const maxViews = (activePopupId && v.id === activePopupId)
        ? activePopupViews
        : (typeof v.popup_max_views === 'number' ? v.popup_max_views : 1);

      return {
        ...v,
        show_on_home: isHomePopup,
        popup_max_views: maxViews,
      };
    });

    res.json({ videos: augmented });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/support-videos
router.post('/support-videos', async (req, res) => {
  try {
    const { category, title, description, video_url, video_key, thumbnail_url, sort_order, show_on_home, popup_max_views } = req.body;
    if (!category || !title || !video_url || !video_key) {
      res.status(400).json({ error: 'category, title, video_url and video_key are required' });
      return;
    }

    const isShowOnHome = show_on_home !== undefined ? Boolean(show_on_home) : (category === 'how_to_use');
    const parsedViews = popup_max_views !== undefined ? Math.max(1, parseInt(popup_max_views, 10) || 1) : 1;

    const insertData: any = {
      category,
      title,
      description: description || null,
      video_url,
      video_key,
      thumbnail_url: thumbnail_url || null,
      sort_order: sort_order ?? 0,
      show_on_home: isShowOnHome,
      popup_max_views: parsedViews,
    };

    let savedVideo: any = null;
    const { data, error } = await supabase
      .from('support_videos')
      .insert(insertData)
      .select()
      .single();

    if (error) {
      if (error.code === '23514') {
        res.status(400).json({
          error: `Category '${category}' is blocked by database check constraint. Please run migration 037 to enable '${category}' in public.support_videos.`,
        });
        return;
      }
      // If error is missing column (e.g. 42703), retry without show_on_home & popup_max_views
      if (error.code === '42703' || String(error.message).includes('column')) {
        delete insertData.show_on_home;
        delete insertData.popup_max_views;
        const retry = await supabase.from('support_videos').insert(insertData).select().single();
        if (retry.error) throw retry.error;
        savedVideo = retry.data;
      } else {
        throw error;
      }
    } else {
      savedVideo = data;
    }

    // Always update settings table with home popup preference so it works immediately
    if (savedVideo && isShowOnHome) {
      await supabase.from('settings').upsert([
        { key: 'home_popup_video_id', value: String(savedVideo.id) },
        { key: 'home_popup_video_views', value: String(parsedViews) },
        { key: 'home_popup_video_enabled', value: 'true' }
      ], { onConflict: 'key' });
    }

    res.json({ success: true, video: savedVideo });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /admin/support-videos/:id
router.put('/support-videos/:id', async (req, res) => {
  try {
    const updates: any = { updated_at: new Date().toISOString() };
    const fields = ['category', 'title', 'description', 'video_url', 'video_key', 'thumbnail_url', 'is_active', 'sort_order', 'show_on_home', 'popup_max_views'];
    for (const f of fields) {
      if (req.body[f] !== undefined) updates[f] = req.body[f];
    }

    let savedVideo: any = null;
    const { data, error } = await supabase
      .from('support_videos')
      .update(updates)
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) {
      if (error.code === '23514') {
        res.status(400).json({
          error: `Category update blocked by database check constraint. Please run migration 037 in Supabase SQL editor.`,
        });
        return;
      }
      if (error.code === '42703' || String(error.message).includes('column')) {
        delete updates.show_on_home;
        delete updates.popup_max_views;
        const retry = await supabase.from('support_videos').update(updates).eq('id', req.params.id).select().single();
        if (retry.error) throw retry.error;
        savedVideo = retry.data;
      } else {
        throw error;
      }
    } else {
      savedVideo = data;
    }

    // Sync settings table for home popup
    if (req.body.show_on_home !== undefined || req.body.popup_max_views !== undefined) {
      const isShowOnHome = req.body.show_on_home !== false;
      const parsedViews = req.body.popup_max_views !== undefined ? Math.max(1, parseInt(req.body.popup_max_views, 10) || 1) : 1;
      if (isShowOnHome) {
        await supabase.from('settings').upsert([
          { key: 'home_popup_video_id', value: String(req.params.id) },
          { key: 'home_popup_video_views', value: String(parsedViews) },
          { key: 'home_popup_video_enabled', value: 'true' }
        ], { onConflict: 'key' });
      } else {
        await supabase.from('settings').upsert([
          { key: 'home_popup_video_enabled', value: 'false' }
        ], { onConflict: 'key' });
      }
    }

    res.json({ success: true, video: savedVideo });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /admin/support-videos/:id
router.delete('/support-videos/:id', async (req, res) => {
  try {
    // Fetch the video_key first so we can clean up R2
    const { data: vid, error: fetchErr } = await supabase
      .from('support_videos')
      .select('video_key')
      .eq('id', req.params.id)
      .single();
    if (fetchErr) throw fetchErr;

    const { error } = await supabase.from('support_videos').delete().eq('id', req.params.id);
    if (error) throw error;

    // Clean up settings if this was the active home popup video
    await supabase.from('settings').delete().eq('key', 'home_popup_video_id').eq('value', String(req.params.id));

    // Best-effort R2 deletion
    if (vid?.video_key) {
      try {
        const { deleteFromR2 } = await import('../services/r2');
        await deleteFromR2(vid.video_key);
      } catch (_) {}
    }

    res.json({ success: true });

    // Best-effort R2 deletion
    if (vid?.video_key) {
      try {
        const { deleteFromR2 } = await import('../services/r2');
        await deleteFromR2(vid.video_key);
      } catch (_) {}
    }

    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── FINANCIAL AUDIT & TRANSFERS ROUTES ─────────────────────────────────────

// GET /admin/audit — full scalable financial summary (global + per-worker breakdown)
router.get('/audit', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const userRole = (req as any).userRole;
    const callerId = String((req as any).callerTelegramId || '');
    const requestedWorkerId = userRole === 'worker'
      ? callerId
      : (req.query.worker_id ? String(req.query.worker_id).trim() : null);

    let trQuery = supabase.from('worker_transfers').select('*').order('created_at', { ascending: false }).limit(200);
    if (requestedWorkerId && requestedWorkerId !== 'all') {
      trQuery = trQuery.eq('worker_telegram_id', requestedWorkerId);
    }

    const [report, redRes, trRes] = await Promise.all([
      getFinancialAuditReport({
        preset: req.query.preset ? String(req.query.preset) : undefined,
        dateFrom: req.query.dateFrom ? String(req.query.dateFrom) : undefined,
        dateTo: req.query.dateTo ? String(req.query.dateTo) : undefined,
        from: req.query.from ? String(req.query.from) : undefined,
        to: req.query.to ? String(req.query.to) : undefined,
        workerId: requestedWorkerId,
      }),
      supabase.from('audit_reductions').select('*').order('created_at', { ascending: false }).limit(100),
      trQuery,
    ]);

    res.json({
      totalDeposits: report.summary.totalDeposits,
      totalWithdrawals: report.summary.totalWithdrawals,
      grossRequested: report.summary.grossRequested,
      totalFees: report.summary.totalFees,
      netProfit: report.summary.netProfit,
      transfersReduced: report.summary.transfersReduced,
      manualReduced: report.summary.manualReduced,
      totalReduced: report.summary.totalReduced,
      netRemaining: report.summary.netRemaining,
      depositCount: report.summary.depositCount,
      withdrawalCount: report.summary.withdrawalCount,
      workers: userRole === 'admin' ? report.workers : [],
      selectedWorkerId: requestedWorkerId || 'all',
      reductions: redRes.data || [],
      transfers: trRes.data || [],
      usingLedgerRpc: report.usingLedgerRpc,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/audit/reduce — add a manual reduction entry (legacy/direct support)
router.post('/audit/reduce', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { amount, note } = req.body;
    const amt = Number(amount);
    if (!amt || amt <= 0) return res.status(400).json({ error: 'Amount must be positive.' });

    const reducedBy = req.telegramUser?.username || req.telegramUser?.first_name || 'admin';

    const { data, error } = await supabase
      .from('audit_reductions')
      .insert({ amount: amt, note: note?.trim() || '', reduced_by: reducedBy })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    res.json({ success: true, entry: data });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /admin/audit/reduce/:id — remove a reduction entry
router.delete('/audit/reduce/:id', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { error } = await supabase.from('audit_reductions').delete().eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/audit/worker-balance — worker sees THEIR individual live net remaining + transfer history
router.get('/audit/worker-balance', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const userRole = (req as any).userRole;
    const workerTelegramId = req.telegramUser!.id.toString();
    const targetWorkerId = userRole === 'worker'
      ? workerTelegramId
      : (req.query.worker_id ? String(req.query.worker_id).trim() : null);

    let trQuery = supabase.from('worker_transfers').select('*').order('created_at', { ascending: false }).limit(100);
    if (userRole === 'worker') {
      trQuery = trQuery.eq('worker_telegram_id', workerTelegramId);
    } else if (targetWorkerId && targetWorkerId !== 'all') {
      trQuery = trQuery.eq('worker_telegram_id', targetWorkerId);
    }

    const [report, redRes, trRes] = await Promise.all([
      getFinancialAuditReport({
        preset: 'all',
        workerId: targetWorkerId,
      }),
      userRole === 'admin'
        ? supabase.from('audit_reductions').select('*').order('created_at', { ascending: false }).limit(50)
        : Promise.resolve({ data: [] }),
      trQuery,
    ]);

    res.json({
      netRemaining: report.summary.netRemaining,
      netProfit: report.summary.netProfit,
      totalDeposits: report.summary.totalDeposits,
      totalWithdrawals: report.summary.totalWithdrawals,
      grossRequested: report.summary.grossRequested,
      totalFees: report.summary.totalFees,
      totalReduced: report.summary.totalReduced,
      transfers: trRes.data || [],
      reductions: redRes.data || [],
      usingLedgerRpc: report.usingLedgerRpc,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── MANAGER RECEIVING ACCOUNTS (CBE, BOA, Telebirr) ──────────────────────────

// GET /admin/manager-accounts — list manager accounts
router.get('/manager-accounts', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const isAdmin = (req as any).userRole === 'admin';
    let query = supabase.from('manager_accounts').select('*').order('created_at', { ascending: false });
    if (!isAdmin) {
      query = query.eq('is_active', true);
    }
    const { data, error } = await query;
    if (error && error.code !== 'PGRST205') return res.status(500).json({ error: error.message });
    res.json(data || []);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/manager-accounts — add new manager account (Admin only)
router.post('/manager-accounts', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    if ((req as any).userRole !== 'admin') return res.status(403).json({ error: 'Admin only.' });
    const { bank_type, account_name, account_number } = req.body;
    if (!bank_type || !account_name || !account_number) {
      return res.status(400).json({ error: 'Bank type, account name, and account number are required.' });
    }
    const { data, error } = await supabase
      .from('manager_accounts')
      .insert({
        bank_type: bank_type.toLowerCase().trim(),
        account_name: account_name.trim(),
        account_number: account_number.trim(),
        is_active: true
      })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    res.json({ success: true, account: data });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /admin/manager-accounts/:id — update manager account (Admin only)
router.put('/manager-accounts/:id', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    if ((req as any).userRole !== 'admin') return res.status(403).json({ error: 'Admin only.' });
    const { id } = req.params;
    const { bank_type, account_name, account_number, is_active } = req.body;
    const updatePayload: any = { updated_at: new Date().toISOString() };
    if (bank_type !== undefined) updatePayload.bank_type = bank_type.toLowerCase().trim();
    if (account_name !== undefined) updatePayload.account_name = account_name.trim();
    if (account_number !== undefined) updatePayload.account_number = account_number.trim();
    if (is_active !== undefined) updatePayload.is_active = Boolean(is_active);

    const { data, error } = await supabase
      .from('manager_accounts')
      .update(updatePayload)
      .eq('id', id)
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    res.json({ success: true, account: data });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /admin/manager-accounts/:id — delete manager account (Admin only)
router.delete('/manager-accounts/:id', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    if ((req as any).userRole !== 'admin') return res.status(403).json({ error: 'Admin only.' });
    const { id } = req.params;
    const { error } = await supabase.from('manager_accounts').delete().eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── WORKER TRANSFERS (Transfer to Manager) ──────────────────────────────────

// POST /admin/worker-transfers — Worker submits transfer to manager
router.post('/worker-transfers', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { manager_account_id, amount, screenshot_url, note } = req.body;
    const amt = Number(amount);
    if (!amt || amt <= 0) return res.status(400).json({ error: 'Valid positive amount required.' });
    if (!screenshot_url) return res.status(400).json({ error: 'Payment screenshot receipt is required.' });

    // Fetch the manager account details
    const { data: mAccount, error: mErr } = await supabase
      .from('manager_accounts')
      .select('*')
      .eq('id', manager_account_id)
      .single();

    if (mErr || !mAccount) return res.status(400).json({ error: 'Selected manager account not found.' });

    const workerTelegramId = req.telegramUser!.id.toString();
    const workerName = req.telegramUser?.first_name || 'Worker';

    const { data, error } = await supabase
      .from('worker_transfers')
      .insert({
        worker_telegram_id: workerTelegramId,
        worker_name: workerName,
        manager_account_id: mAccount.id,
        bank_type: mAccount.bank_type,
        account_name: mAccount.account_name,
        account_number: mAccount.account_number,
        amount: amt,
        screenshot_url: screenshot_url.trim(),
        note: (note || '').trim(),
        status: 'pending'
      })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });

    // Notify all admins via Telegram Bot
    try {
      const { data: admins } = await supabase
        .from('users')
        .select('telegram_id')
        .eq('role', 'admin');

      const botToken = process.env.BOT_TOKEN;
      if (botToken && admins && admins.length > 0) {
        const safeWorkerName = (req.telegramUser?.username ? `@${req.telegramUser.username}` : (req.telegramUser?.first_name || 'Worker')).replace(/[_*[\]]/g, '\\$&');
        const bankName = BANK_NAMES[mAccount.bank_type] || mAccount.bank_type.toUpperCase();
        const safeBank = bankName.replace(/[_*[\]]/g, '\\$&');
        const safeHolder = mAccount.account_name.replace(/[_*[\]]/g, '\\$&');
        const safeAcc = mAccount.account_number.replace(/[_*[\]]/g, '\\$&');
        const safeId = (data.id || '').replace(/[_*[\]]/g, '\\$&');
        const safeNote = (note || '').trim().replace(/[_*[\]]/g, '\\$&');

        const msg =
          `⚡ *New Worker Balance Transfer Request!*\n\n` +
          `👤 *Worker:* ${safeWorkerName}\n` +
          `💰 *Amount:* *${amt.toLocaleString()} ETB*\n` +
          `🏦 *Method:* ${safeBank}\n` +
          `📛 *Holder:* ${safeHolder}\n` +
          `🔢 *Account:* \`${safeAcc}\`\n` +
          (safeNote ? `📝 *Note:* ${safeNote}\n` : '') +
          `\n📋 *Ref:* \`${safeId.slice(0, 8).toUpperCase()}\`\n` +
          `👉 Check *Admin Dashboard → Financial Audit*`;

        for (const a of admins) {
          if (!a.telegram_id) continue;
          await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: a.telegram_id, text: msg, parse_mode: 'Markdown' }),
          }).catch(() => {});
        }
      }
    } catch (notifyErr) {
      console.error('Worker transfer admin notification error:', notifyErr);
    }

    res.json({ success: true, transfer: data });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/worker-transfers — List worker transfers (Admin sees all; worker sees own)
router.get('/worker-transfers', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const isAdmin = (req as any).userRole === 'admin';
    const { status } = req.query;
    let query = supabase.from('worker_transfers').select('*').order('created_at', { ascending: false });

    if (!isAdmin) {
      query = query.eq('worker_telegram_id', req.telegramUser!.id.toString());
    }
    if (status && typeof status === 'string') {
      query = query.eq('status', status);
    }

    const { data, error } = await query;
    if (error && error.code !== 'PGRST205') return res.status(500).json({ error: error.message });
    res.json(data || []);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /admin/worker-transfers/:id/review — Admin approves or rejects worker transfer
router.put('/worker-transfers/:id/review', validateTelegramAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    if ((req as any).userRole !== 'admin') return res.status(403).json({ error: 'Admin only.' });
    const { id } = req.params;
    const { action } = req.body;
    if (action !== 'approve' && action !== 'reject') {
      return res.status(400).json({ error: 'Action must be approve or reject.' });
    }

    const reviewerName = req.telegramUser?.first_name || req.telegramUser?.username || 'Admin';

    const { data, error } = await supabase
      .from('worker_transfers')
      .update({
        status: action === 'approve' ? 'approved' : 'rejected',
        reviewed_by: reviewerName,
        reviewed_at: new Date().toISOString()
      })
      .eq('id', id)
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });

    // Notify worker of approval / rejection
    try {
      const botToken = process.env.BOT_TOKEN;
      if (botToken && data?.worker_telegram_id) {
        const isApproved = action === 'approve';
        const msg = isApproved
          ? `✅ *Balance Transfer Approved!*\n\n💰 *Amount:* *${Number(data.amount).toLocaleString()} ETB*\n🏦 *Account:* ${data.account_name} (\`${data.account_number}\`)\n\n✨ Your manager transfer has been approved and deducted from your net balance.`
          : `❌ *Balance Transfer Rejected*\n\n💰 *Amount:* *${Number(data.amount).toLocaleString()} ETB*\nYour balance transfer request was rejected by admin. Please contact manager for more info.`;

        await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: data.worker_telegram_id, text: msg, parse_mode: 'Markdown' }),
        }).catch(() => {});
      }
    } catch (notifyErr) {
      console.error('Worker notification error:', notifyErr);
    }

    res.json({ success: true, transfer: data });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── SYSTEM PRO UPGRADE REQUESTS (ADMIN / WORKER) ───────────────────────────
router.get('/system-pro/requests', async (req: AuthRequest, res: Response) => {
  try {
    const status = (req.query.status as string) || 'all';
    let query = supabase
      .from('pro_upgrade_requests')
      .select('*')
      .order('created_at', { ascending: false });

    if (status && status !== 'all') {
      query = query.eq('status', status);
    }

    const { data, error } = await query.limit(100);
    if (error && error.code !== 'PGRST205') {
      return res.status(500).json({ error: error.message });
    }

    res.json(data || []);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/system-pro/pending-count', async (_req: AuthRequest, res: Response) => {
  try {
    const { count, error } = await supabase
      .from('pro_upgrade_requests')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'pending');

    if (error && error.code !== 'PGRST205') {
      return res.status(500).json({ error: error.message });
    }

    res.json({ pending: count || 0 });
  } catch (err: any) {
    res.status(500).json({ error: err.message, pending: 0 });
  }
});

router.post('/system-pro/requests/:id/review', async (req: AuthRequest, res: Response) => {
  try {
    const requestId = req.params.id ? req.params.id.trim() : '';
    const { action, reason } = req.body;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (!requestId || !isUuid.test(requestId)) {
      return res.status(400).json({ error: 'Invalid request ID format' });
    }

    const telegramId = req.telegramUser?.id?.toString() || '';
    let reviewerUuid: string | null = null;
    if (req.pwaUser?.id && isUuid.test(req.pwaUser.id)) {
      reviewerUuid = req.pwaUser.id;
    } else if (telegramId) {
      const { data: dbUser } = await supabase
        .from('users')
        .select('id')
        .eq('telegram_id', telegramId)
        .maybeSingle();
      if (dbUser?.id && isUuid.test(dbUser.id)) {
        reviewerUuid = dbUser.id;
      }
    }

    const { data: request, error: reqErr } = await supabase
      .from('pro_upgrade_requests')
      .select('*')
      .eq('id', requestId)
      .maybeSingle();

    if (reqErr || !request) {
      return res.status(404).json({ error: 'Upgrade request not found' });
    }

    // Resolve the agent's telegram_id to send them the bot notification (like deposits/withdrawals)
    let agentTelegramId = '';
    if (request.agent_id && /^\d+$/.test(request.agent_id.toString())) {
      agentTelegramId = request.agent_id.toString();
    } else if (request.agent_id && isUuid.test(request.agent_id.toString())) {
      const { data: agentUser } = await supabase
        .from('users')
        .select('telegram_id')
        .eq('id', request.agent_id)
        .maybeSingle();
      if (agentUser?.telegram_id) {
        agentTelegramId = agentUser.telegram_id.toString();
      }
    }

    if (!agentTelegramId && request.room_id && isUuid.test(request.room_id.toString())) {
      const { data: roomData } = await supabase
        .from('rooms')
        .select('owner_telegram_id, agent_id')
        .eq('id', request.room_id)
        .maybeSingle();
      if (roomData?.owner_telegram_id) {
        agentTelegramId = roomData.owner_telegram_id.toString();
      } else if (roomData?.agent_id && /^\d+$/.test(roomData.agent_id.toString())) {
        agentTelegramId = roomData.agent_id.toString();
      }
    }

    const botToken = process.env.BOT_TOKEN;

    if (action === 'approve') {
      // 1. Mark request as approved (reviewed_by column is UUID type)
      const { error: updErr } = await supabase
        .from('pro_upgrade_requests')
        .update({
          status: 'approved',
          reviewed_by: reviewerUuid,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', requestId);

      if (updErr) {
        return res.status(500).json({ error: updErr.message });
      }

      // 2. Fetch room to compute 30 days extension
      let newExpiresAt = new Date(Date.now() + 30 * 86400000).toISOString();
      if (request.room_id && isUuid.test(request.room_id.toString())) {
        const { data: room } = await supabase
          .from('rooms')
          .select('system_players_pro_expires_at')
          .eq('id', request.room_id)
          .maybeSingle();

        let baseTime = Date.now();
        if (room?.system_players_pro_expires_at) {
          const existingExpires = new Date(room.system_players_pro_expires_at).getTime();
          if (existingExpires > baseTime) baseTime = existingExpires;
        }
        newExpiresAt = new Date(baseTime + 30 * 86400000).toISOString();

        await supabase
          .from('rooms')
          .update({
            system_players_pro_level: 1,
            system_players_pro_expires_at: newExpiresAt,
            updated_at: new Date().toISOString(),
          })
          .eq('id', request.room_id);

        // 3. Ensure 1,000 bots are seeded in the database for this room
        await systemPlayerService.seedSystemPlayersPool(request.room_id, 1000);
      }

      // 4. Send Telegram Bot Notification to the Agent (like deposit approved)
      if (botToken && agentTelegramId) {
        const safeRoomName = (request.room_name || 'Your Room').replace(/[_*[\]]/g, '\\$&');
        const amountStr = Number(request.amount || 1000).toLocaleString('en-US');
        const expiresStr = new Date(newExpiresAt).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });

        const approveMsg =
          `🎉 *System Pro Upgrade Approved!*\n\n` +
          `🏢 *Room:* *${safeRoomName}*\n` +
          `💰 *Amount Verified:* *${amountStr} ETB*\n` +
          `🤖 *Status:* *PRO Level 1 Activated!*\n` +
          `⏳ *Valid Until:* *${expiresStr}* (30 Days)\n` +
          `👥 *Bots Seeded:* *1,000 Bots in your Room Pool*\n\n` +
          `🚀 Open your Agent Portal to manage your automated players!`;

        await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: agentTelegramId,
            text: approveMsg,
            parse_mode: 'Markdown',
          }),
        }).catch((err) => console.error('[SystemPro] Failed to notify agent on approve:', err));
      }

      return res.json({
        success: true,
        message: `Pro Level 1 activated for room until ${newExpiresAt}`,
        pro_expires_at: newExpiresAt,
      });
    } else if (action === 'reject') {
      const rejectReasonText = (reason && reason.trim()) ? reason.trim() : 'Payment proof verification failed';

      const { error: updErr } = await supabase
        .from('pro_upgrade_requests')
        .update({
          status: 'rejected',
          rejection_reason: rejectReasonText,
          reviewed_by: reviewerUuid,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', requestId);

      if (updErr) {
        return res.status(500).json({ error: updErr.message });
      }

      // Send Telegram Bot Notification to the Agent (like deposit rejected)
      if (botToken && agentTelegramId) {
        const safeRoomName = (request.room_name || 'Your Room').replace(/[_*[\]]/g, '\\$&');
        const amountStr = Number(request.amount || 1000).toLocaleString('en-US');
        const safeReason = rejectReasonText.replace(/[_*[\]]/g, '\\$&');

        const rejectMsg =
          `❌ *System Pro Upgrade Request Rejected*\n\n` +
          `🏢 *Room:* *${safeRoomName}*\n` +
          `💰 *Amount:* *${amountStr} ETB*\n` +
          `📝 *Reason:* ${safeReason}\n\n` +
          `Please verify your transfer receipt and submit again from your Agent portal if this was an error.`;

        await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: agentTelegramId,
            text: rejectMsg,
            parse_mode: 'Markdown',
          }),
        }).catch((err) => console.error('[SystemPro] Failed to notify agent on reject:', err));
      }

      return res.json({
        success: true,
        message: 'Upgrade request rejected',
      });
    } else {
      return res.status(400).json({ error: 'Invalid action. Must be approve or reject.' });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── HDASE BINGO & ROOM SYSTEM PLAYER MANAGEMENT ─────────────────────────────
const HDASE_ROOM_ID = 'd7c9114a-e112-426f-8f9b-13c00050279c';
const HDASE_MINI_ROOM_ID = 'a100b100-0100-4100-8100-000000000100';
const HDASE_AGENT_ID = '5b3ac1f4-6a29-4929-9fc4-5043c0118572';

async function ensureMiniRoomRecord() {
  try {
    const { data: existing } = await supabase
      .from('rooms')
      .select('*')
      .eq('id', HDASE_MINI_ROOM_ID)
      .maybeSingle();
    if (existing) return existing;

    const ownerTid = 'hdase_mini_100_owner';
    let { data: ownerUser } = await supabase
      .from('users')
      .select('id')
      .eq('telegram_id', ownerTid)
      .maybeSingle();

    if (!ownerUser) {
      const { data: insertedOwner, error: ownerErr } = await supabase
        .from('users')
        .insert({
          telegram_id: ownerTid,
          first_name: 'HDASE 100',
          username: 'hdase100_official',
          role: 'agent',
          status: 'active',
        })
        .select('id')
        .single();
      if (ownerErr) {
        console.warn('[ensureMiniRoomRecord] owner insert err:', ownerErr.message);
        return null;
      }
      ownerUser = insertedOwner;
    }

    const { data: created, error: createErr } = await supabase
      .from('rooms')
      .insert({
        id: HDASE_MINI_ROOM_ID,
        room_name: 'HDASE 100',
        room_number: 2,
        agent_id: ownerUser.id,
        status: 'active',
        is_pinned: true,
        is_private: false,
        stakes: [5, 10, 20, 50],
        system_players_enabled: true,
        system_players_pro_level: 1,
        system_players_risk_percent: 0,
        waiter_players_enabled: true,
        updated_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (createErr) {
      console.warn('[ensureMiniRoomRecord] room insert err:', createErr.message);
      return null;
    }
    systemPlayerService.seedSystemPlayersPool(HDASE_MINI_ROOM_ID, 500).catch(console.error);
    return created;
  } catch (err) {
    console.warn('[ensureMiniRoomRecord] error:', err);
    return null;
  }
}

// GET /admin/rooms/all — list all rooms for admin room-management switcher (Official & HDASE 100 at top)
router.get('/rooms/all', requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    await ensureMiniRoomRecord();
    const { data: allRooms, error } = await supabase
      .from('rooms')
      .select('id, room_name, status, is_pinned, stakes, system_players_enabled, system_players_pro_level, system_players_pro_expires_at')
      .order('is_pinned', { ascending: false })
      .order('room_name', { ascending: true });
    if (error) throw error;

    // Sort with Official Platform Room & HDASE 100 Mini Room strictly at the top
    const sorted = (allRooms || []).sort((a: any, b: any) => {
      // 1. Official Platform Room first
      if (a.id === HDASE_ROOM_ID) return -1;
      if (b.id === HDASE_ROOM_ID) return 1;
      // 2. HDASE 100 Mini Room second
      if (a.id === HDASE_MINI_ROOM_ID) return -1;
      if (b.id === HDASE_MINI_ROOM_ID) return 1;

      // 2. PRO Rooms (Level 1, Level 2, etc.) top priority
      const aPro = Number(a.system_players_pro_level || 0);
      const bPro = Number(b.system_players_pro_level || 0);
      if (aPro !== bPro) return bPro - aPro;

      // 3. System players active next
      const aSys = a.system_players_enabled ? 1 : 0;
      const bSys = b.system_players_enabled ? 1 : 0;
      if (aSys !== bSys) return bSys - aSys;

      // 4. Alphabetical by room name
      return (a.room_name || '').localeCompare(b.room_name || '');
    });

    res.json({ rooms: sorted });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/hdase-room — get room details, bot pool, and live games by roomId (default: HDASE BINGO)
router.get('/hdase-room', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const targetRoomId = (req.query.roomId || req.query.room_id || HDASE_ROOM_ID) as string;
    let { data: room, error: rErr } = await supabase
      .from('rooms')
      .select('*')
      .eq('id', targetRoomId)
      .maybeSingle();

    if (!room && (targetRoomId === HDASE_ROOM_ID || targetRoomId.toLowerCase().includes('hdase'))) {
      const { data: fallback } = await supabase
        .from('rooms')
        .select('*')
        .eq('room_name', 'HDASE BINGO')
        .maybeSingle();
      room = fallback;
    }

    if (!room) {
      if (targetRoomId === HDASE_MINI_ROOM_ID) {
        room = await ensureMiniRoomRecord();
      }
      if (!room && targetRoomId !== HDASE_ROOM_ID) {
        return res.status(404).json({ error: 'Room not found' });
      }
      if (!room) {

      // Resolve admin user from users table
      const { data: adminUser } = await supabase
        .from('users')
        .select('id, first_name, username')
        .or(`id.eq.${HDASE_AGENT_ID},role.eq.admin`)
        .limit(1)
        .maybeSingle();

      const targetAdminId = adminUser?.id || HDASE_AGENT_ID;
      const targetAdminName = adminUser?.first_name || adminUser?.username || 'Admin';

      // Auto-initialize official room if not in DB
      const { data: newRoom, error: createErr } = await supabase
        .from('rooms')
        .insert({
          id: HDASE_ROOM_ID,
          room_name: 'HDASE BINGO',
          room_number: 1,
          agent_id: targetAdminId,
          agent_name: targetAdminName,
          status: 'active',
          is_pinned: true,
          is_private: false,
          stakes: [5, 10, 20, 35],
          system_players_enabled: true,
          system_players_pro_level: 1,
          system_players_risk_percent: 0,
          waiter_players_enabled: true,
          updated_at: new Date().toISOString(),
        })
        .select()
        .single();

      if (createErr) throw createErr;
      room = newRoom;
      }
    } else if (room.id === HDASE_ROOM_ID) {
      // Ensure agent_id is synced to admin user id for official platform room
      const { data: adminUser } = await supabase
        .from('users')
        .select('id, first_name, username')
        .or(`id.eq.${HDASE_AGENT_ID},role.eq.admin`)
        .limit(1)
        .maybeSingle();

      const targetAdminId = adminUser?.id || HDASE_AGENT_ID;
      const targetAdminName = adminUser?.first_name || adminUser?.username || 'Admin';

      if (room.agent_id !== targetAdminId) {
        await supabase
          .from('rooms')
          .update({
            agent_id: targetAdminId,
            agent_name: targetAdminName,
            system_players_pro_level: 1,
          })
          .eq('id', room.id);
        room.agent_id = targetAdminId;
        room.agent_name = targetAdminName;
      }
    }

    const roomId = room.id;

    // Fetch bot pool count for this room
    const { count: botCount } = await supabase
      .from('system_players')
      .select('*', { count: 'exact', head: true })
      .eq('room_id', roomId);

    // If pool is empty, auto-seed in background
    if (!botCount || botCount < 100) {
      systemPlayerService.seedSystemPlayersPool(roomId, 1000).catch(console.error);
    }

    // Fetch active games for HDASE BINGO room
    const { data: activeGames } = await supabase
      .from('bingo_games')
      .select('id, stake, status, total_players, prize_pool, called_numbers, start_at, created_at')
      .eq('room_id', roomId)
      .in('status', ['waiting', 'calling'])
      .order('created_at', { ascending: false });

    // Deduplicate: Keep strictly 1 latest active game per stake (prefer 'calling' if multiple, else newest)
    const gamesByStake = new Map<number, any>();
    const duplicateWaitersToFinish: string[] = [];

    for (const g of (activeGames || [])) {
      const s = Number(g.stake);
      const existing = gamesByStake.get(s);
      if (!existing) {
        gamesByStake.set(s, g);
      } else if (existing.status === 'waiting' && g.status === 'calling') {
        duplicateWaitersToFinish.push(existing.id);
        gamesByStake.set(s, g);
      } else if (g.status === 'waiting') {
        duplicateWaitersToFinish.push(g.id);
      }
    }

    if (duplicateWaitersToFinish.length > 0) {
      await supabase.from('bingo_games').update({ status: 'finished' }).in('id', duplicateWaitersToFinish);
    }

    const uniqueGames = Array.from(gamesByStake.values()).sort((a, b) => Number(a.stake) - Number(b.stake));

    // Enrich active games with real vs system vs waiter player counts
    const enrichedGames = await Promise.all(
      uniqueGames.map(async (g) => {
        const { data: pData } = await supabase
          .from('bingo_players')
          .select('telegram_id, is_system, is_waiter, cartela_number')
          .eq('game_id', g.id);

        const players = pData || [];
        const real = new Set(players.filter(p => !p.is_system).map(p => p.telegram_id)).size;
        const system = new Set(players.filter(p => p.is_system && !p.is_waiter).map(p => p.telegram_id)).size;
        const waiter = new Set(players.filter((p: any) => p.is_waiter).map((p: any) => p.telegram_id)).size;

        return {
          id: g.id,
          stake: Number(g.stake),
          status: g.status,
          start_at: g.start_at,
          prize_pool: Number(g.prize_pool || 0),
          called_count: (g.called_numbers || []).length,
          real_count: real,
          system_count: system,
          waiter_count: waiter,
          cartelas_count: players.length,
        };
      })
    );

    res.json({
      room,
      bot_count: botCount || 0,
      live_games: enrichedGames,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /admin/hdase-room — update room stakes, Pro status, and system player / waiter settings by roomId
router.put('/hdase-room', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const targetRoomId = (req.body.roomId || req.body.room_id || req.query.roomId || req.query.room_id || HDASE_ROOM_ID) as string;
    const {
      stakes,
      system_players_enabled,
      system_players_pro_level,
      system_players_pro_expires_at,
      system_players_schedule_start,
      system_players_schedule_end,
      system_players_stake_configs,
      system_players_risk_percent,
      waiter_players_enabled,
      waiter_players_stake_configs,
      status,
    } = req.body;

    const updates: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };

    if (targetRoomId === HDASE_ROOM_ID) {
      // Ensure agent_id is linked to admin from users table for official room
      const { data: adminUser } = await supabase
        .from('users')
        .select('id, first_name, username')
        .or(`id.eq.${HDASE_AGENT_ID},role.eq.admin`)
        .limit(1)
        .maybeSingle();

      const targetAdminId = adminUser?.id || HDASE_AGENT_ID;
      const targetAdminName = adminUser?.first_name || adminUser?.username || 'Admin';
      updates.agent_id = targetAdminId;
      updates.agent_name = targetAdminName;
      updates.system_players_pro_level = 1; // Permanent Pro status for official room
    } else {
      if (system_players_pro_level !== undefined) {
        updates.system_players_pro_level = Number(system_players_pro_level);
        if (Number(system_players_pro_level) >= 1 && !system_players_pro_expires_at) {
          updates.system_players_pro_expires_at = new Date(Date.now() + 30 * 86400000).toISOString();
        }
      }
      if (system_players_pro_expires_at !== undefined) {
        updates.system_players_pro_expires_at = system_players_pro_expires_at;
      }
    }

    if (stakes !== undefined && Array.isArray(stakes)) {
      updates.stakes = stakes.map(Number);
    }
    if (system_players_enabled !== undefined) {
      updates.system_players_enabled = Boolean(system_players_enabled);
    }
    if (req.body.system_players_night_unlocked !== undefined) {
      updates.system_players_night_unlocked = Boolean(req.body.system_players_night_unlocked);
    }
    if (system_players_schedule_start !== undefined) {
      let s = String(system_players_schedule_start || '06:00').trim();
      const [sH] = s.split(':').map(Number);
      // Unless admin explicitly unlocks night hours, start time cannot be before 06:00
      if ((sH === undefined || sH < 6) && !updates.system_players_night_unlocked) {
        s = '06:00';
      }
      updates.system_players_schedule_start = s;
    }
    if (system_players_schedule_end !== undefined) {
      updates.system_players_schedule_end = normalizeScheduleEnd(system_players_schedule_end);
    }
    if (system_players_stake_configs !== undefined) {
      updates.system_players_stake_configs = normalizeStakeConfigs(system_players_stake_configs);
    }
    if (system_players_risk_percent !== undefined) {
      updates.system_players_risk_percent = Math.max(0, Math.min(100, Number(system_players_risk_percent)));
    }
    if (waiter_players_enabled !== undefined) {
      updates.waiter_players_enabled = Boolean(waiter_players_enabled);
    }
    if (waiter_players_stake_configs !== undefined) {
      updates.waiter_players_stake_configs = waiter_players_stake_configs;
    } else if (req.body.waiter_stake_configs !== undefined) {
      updates.waiter_players_stake_configs = req.body.waiter_stake_configs;
    }
    if (status !== undefined) {
      updates.status = status;
    }

    const { data: updated, error: uErr } = await supabase
      .from('rooms')
      .update(updates)
      .eq('id', targetRoomId)
      .select()
      .single();

    if (uErr) {
      if (targetRoomId === HDASE_ROOM_ID) {
        // Fallback: try by room_name if ID match failed
        const { data: fallbackUpdated, error: fbErr } = await supabase
          .from('rooms')
          .update(updates)
          .eq('room_name', 'HDASE BINGO')
          .select()
          .single();

        if (fbErr) throw fbErr;
        await systemPlayerService.cleanDisabledWaitingGames(fallbackUpdated.id || HDASE_ROOM_ID);
        systemPlayerService.invalidateRoomGameTargets(fallbackUpdated.id || HDASE_ROOM_ID);
        invalidatePoolsCache();
        return res.json({ success: true, room: fallbackUpdated });
      }
      throw uErr;
    }

    // Immediately clean up any waiting games for disabled stakes, reset cached targets, and invalidate pools cache
    await systemPlayerService.cleanDisabledWaitingGames(targetRoomId);
    systemPlayerService.invalidateRoomGameTargets(targetRoomId);
    invalidatePoolsCache();

    // Auto-seed bot pool if needed
    if (updates.system_players_enabled) {
      systemPlayerService.seedSystemPlayersPool(targetRoomId, 1000).catch(console.error);
    }

    res.json({ success: true, room: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/hdase-room/reseed — force seed bots (500 distinct for HDASE 100, 1,000 for Official)
router.post('/hdase-room/reseed', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const targetRoomId = (req.query.roomId || req.query.room_id || req.body?.roomId || req.body?.room_id || HDASE_ROOM_ID) as string;
    const defaultCount = targetRoomId === HDASE_MINI_ROOM_ID ? 500 : 1000;
    await systemPlayerService.reseedSystemPlayersPool(targetRoomId, defaultCount);
    const { count } = await supabase
      .from('system_players')
      .select('*', { count: 'exact', head: true })
      .eq('room_id', targetRoomId);

    res.json({
      success: true,
      message: `Successfully seeded ${count || defaultCount} system players`,
      bot_count: count || defaultCount,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/hdase-room/bots — get paginated, searchable bots in target room pool
router.get('/hdase-room/bots', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const targetRoomId = (req.query.roomId || req.query.room_id || HDASE_ROOM_ID) as string;
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.max(1, Math.min(100, parseInt(req.query.limit as string) || 25));
    const search = ((req.query.search as string) || '').trim();
    const offset = (page - 1) * limit;

    let query = supabase
      .from('system_players')
      .select('id, first_name, telegram_id, total_won, created_at', { count: 'exact' })
      .eq('room_id', targetRoomId)
      .order('created_at', { ascending: true });

    if (search) {
      query = query.ilike('first_name', `%${search}%`);
    }

    let data: any[] | null = null;
    let count: number | null = null;
    const { data: qData, count: qCount, error } = await query.range(offset, offset + limit - 1);

    if (error && error.code === '42703') {
      let fbQuery = supabase
        .from('system_players')
        .select('id, first_name, total_won, created_at', { count: 'exact' })
        .eq('room_id', targetRoomId)
        .order('created_at', { ascending: true });
      if (search) fbQuery = fbQuery.ilike('first_name', `%${search}%`);
      const { data: fbData, count: fbCount, error: fbErr } = await fbQuery.range(offset, offset + limit - 1);
      if (fbErr) throw fbErr;
      data = fbData;
      count = fbCount;
    } else if (error) {
      throw error;
    } else {
      data = qData;
      count = qCount;
    }

    const enriched = (data || []).map((bot: any) => ({
      ...bot,
      telegram_id: bot.telegram_id || systemPlayerService.getBotTelegramId(bot.id, targetRoomId),
    }));

    res.json({
      players: enriched,
      total: count || 0,
      page,
      limit,
      total_pages: Math.ceil((count || 0) / limit),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /admin/hdase-room/bots/:id — edit system player handle/name
router.put('/hdase-room/bots/:id', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const botId = req.params.id;
    const { first_name } = req.body;

    if (!first_name || !first_name.trim()) {
      return res.status(400).json({ error: 'Valid Name or Handle is required' });
    }

    const cleanName = first_name.trim();
    const { data, error } = await supabase
      .from('system_players')
      .update({ first_name: cleanName })
      .eq('id', botId)
      .select('id, first_name, telegram_id, total_won')
      .single();

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    res.json({
      success: true,
      message: `System player updated to "${cleanName}"`,
      bot: {
        ...data,
        telegram_id: data?.telegram_id || systemPlayerService.getBotTelegramId(data?.id || botId),
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/hdase-room/bots — add custom bot to room pool
router.post('/hdase-room/bots', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const targetRoomId = (req.body.roomId || req.body.room_id || HDASE_ROOM_ID) as string;
    const { first_name } = req.body;

    if (!first_name || !first_name.trim()) {
      return res.status(400).json({ error: 'Valid Name or Handle is required' });
    }

    const cleanName = first_name.trim();
    const nextTelegramId = await systemPlayerService.getNextSystemTelegramId();
    const tidStr = String(nextTelegramId);

    let data: any = null;
    const { data: insData, error: insErr } = await supabase
      .from('system_players')
      .insert({
        room_id: targetRoomId,
        first_name: cleanName,
        telegram_id: tidStr,
        total_won: 0,
      })
      .select('id, first_name, telegram_id, total_won')
      .single();

    if (insErr && insErr.code === '42703') {
      const { data: fbData, error: fbErr } = await supabase
        .from('system_players')
        .insert({
          room_id: targetRoomId,
          first_name: cleanName,
          total_won: 0,
        })
        .select('id, first_name, total_won')
        .single();
      if (fbErr) throw fbErr;
      data = fbData;
      systemPlayerService.setBotTelegramId(data.id, tidStr);
      data.telegram_id = tidStr;
    } else if (insErr) {
      throw insErr;
    } else {
      data = insData;
      systemPlayerService.setBotTelegramId(data.id, tidStr);
    }

    res.json({
      success: true,
      message: `Added system player "${cleanName}" with ID ${tidStr}`,
      bot: data,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// Loyalty Rewards Management
// ==========================================

router.get('/loyalty-rewards', async (_req: AuthRequest, res) => {
  try {
    const result = await getAllLoyaltyRewards();
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/loyalty-rewards', async (req: AuthRequest, res) => {
  try {
    const { telegram_id, amount, title, message } = req.body;
    if (!telegram_id) {
      res.status(400).json({ error: 'telegram_id is required' });
      return;
    }
    const numAmount = Number(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      res.status(400).json({ error: 'amount must be a positive number' });
      return;
    }

    // Verify user exists in database
    const { data: user, error: userErr } = await supabase
      .from('users')
      .select('id, telegram_id, first_name, username')
      .eq('telegram_id', String(telegram_id))
      .maybeSingle();

    if (userErr || !user) {
      res.status(404).json({ error: 'Player with this Telegram ID not found in database' });
      return;
    }

    const adminName = req.telegramUser?.username || req.telegramUser?.first_name || 'Admin';
    const reward = await createLoyaltyReward({
      telegram_id: String(telegram_id),
      amount: numAmount,
      title,
      message,
      created_by: adminName,
    });

    res.json({
      success: true,
      message: `Loyalty reward of ${numAmount} ETB granted to ${user.first_name || user.username || telegram_id}`,
      reward,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/loyalty-rewards/:id', async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const revoked = await revokeLoyaltyReward(id);
    if (!revoked) {
      res.status(400).json({ error: 'Reward could not be revoked (may already be claimed or not found)' });
      return;
    }
    res.json({ success: true, message: 'Reward revoked successfully' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;


