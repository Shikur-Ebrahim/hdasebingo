import { supabase } from './supabase';

export interface MethodWorkerInfo {
  worker_telegram_id: string | null;
  worker_name: string | null;
  start_hour: number; // 0..23 EAT (UTC+3), default 0
  end_hour: number;   // 1..24 EAT (UTC+3), default 24
  is_in_shift?: boolean;
  is_full_24h?: boolean;
}

export interface MethodScheduleInfo {
  start_hour: number;
  end_hour: number;
}

export interface DepositWorkerInfo {
  assigned_worker_id?: string | null;
  assigned_worker_name?: string | null;
  verified_by_worker_id?: string | null;
  verified_by_worker_name?: string | null;
}

const METHOD_WORKERS_KEY = 'deposit_method_workers_map';
const METHOD_SCHEDULES_KEY = 'deposit_method_schedules_map';
const DEPOSIT_WORKERS_KEY = 'deposit_workers_map';
const WORKER_SESSIONS_KEY = 'deposit_worker_sessions_map';
const LAST_WORKER_HISTORY_KEY = 'deposit_last_worker_map';
export const DEPOSIT_SESSION_DURATION_MS = 30 * 60 * 1000; // 30 minutes active load-weight window
export const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;

export function normalizeMethodSchedule(
  rawStart?: unknown,
  rawEnd?: unknown
): MethodScheduleInfo {
  const sNum = Number(rawStart);
  const start_hour =
    rawStart !== undefined && rawStart !== null && rawStart !== '' && Number.isFinite(sNum)
      ? Math.max(0, Math.min(23, Math.floor(sNum)))
      : 0;

  const eNum = Number(rawEnd);
  let end_hour =
    rawEnd !== undefined && rawEnd !== null && rawEnd !== '' && Number.isFinite(eNum)
      ? Math.max(0, Math.min(24, Math.floor(eNum)))
      : 24;

  // Treat 00:00..00:00 as Full 24 Hours (0..24)
  if (start_hour === 0 && end_hour === 0) {
    end_hour = 24;
  }

  return { start_hour, end_hour };
}

export function getEatHourNow(nowMs: number = Date.now()): {
  hour: number;
  minute: number;
  label: string;
} {
  const eat = new Date(nowMs + EAT_OFFSET_MS);
  const hour = eat.getUTCHours();
  const minute = eat.getUTCMinutes();
  return {
    hour,
    minute,
    label: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} EAT`,
  };
}

export function isMethodActiveAtEatHour(
  schedule: Partial<MethodScheduleInfo>,
  eatHour: number
): boolean {
  const { start_hour, end_hour } = normalizeMethodSchedule(schedule.start_hour, schedule.end_hour);
  if (start_hour === end_hour) return true; // full 24 hours
  if (start_hour < end_hour) {
    // Same-day window e.g. 0..24 => 00:00..23:59, 8..20 => 08:00..19:59
    return eatHour >= start_hour && eatHour < end_hour;
  }
  // Overnight wrap-around window e.g. 21..2 => 21:00..01:59
  return eatHour >= start_hour || eatHour < end_hour;
}

export interface DepositWorkerSession {
  telegram_id: string;
  worker_telegram_id: string;
  worker_name: string | null;
  assigned_at: string;
  expires_at: string;
}

let sessionLockChain: Promise<void> = Promise.resolve();
async function withSessionLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = sessionLockChain;
  let release!: () => void;
  sessionLockChain = new Promise<void>(resolve => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function isMissingRoutingColumnError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('deposit_worker_sessions') ||
    msg.includes('worker_telegram_id') ||
    msg.includes('worker_name') ||
    msg.includes('start_hour') ||
    msg.includes('end_hour') ||
    msg.includes('assigned_worker_id') ||
    msg.includes('assigned_worker_name') ||
    msg.includes('verified_by_worker_id') ||
    msg.includes('verified_by_worker_name')
  );
}

async function readJsonSetting<T extends Record<string, any>>(key: string): Promise<T> {
  try {
    const { data } = await supabase.from('settings').select('value').eq('key', key).maybeSingle();
    if (!data?.value) return {} as T;
    const parsed = JSON.parse(data.value);
    return parsed && typeof parsed === 'object' ? parsed : ({} as T);
  } catch {
    return {} as T;
  }
}

async function writeJsonSetting(key: string, value: Record<string, any>): Promise<void> {
  try {
    await supabase.from('settings').upsert({
      key,
      value: JSON.stringify(value),
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.warn(`[workerRouting] Failed saving fallback setting ${key}:`, err);
  }
}

export async function getMethodWorkerFallbackMap(): Promise<Record<string, Partial<MethodWorkerInfo>>> {
  return readJsonSetting<Record<string, Partial<MethodWorkerInfo>>>(METHOD_WORKERS_KEY);
}

export async function getMethodScheduleFallbackMap(): Promise<Record<string, MethodScheduleInfo>> {
  return readJsonSetting<Record<string, MethodScheduleInfo>>(METHOD_SCHEDULES_KEY);
}

export async function saveMethodWorkerFallback(
  methodId: string,
  workerTelegramId: string | null,
  workerName: string | null
): Promise<void> {
  const map = await getMethodWorkerFallbackMap();
  if (workerTelegramId) {
    map[methodId] = { worker_telegram_id: workerTelegramId, worker_name: workerName };
  } else {
    delete map[methodId];
  }
  await writeJsonSetting(METHOD_WORKERS_KEY, map);
}

export async function saveMethodScheduleFallback(
  methodId: string,
  schedule: MethodScheduleInfo | null
): Promise<void> {
  const map = await getMethodScheduleFallbackMap();
  if (schedule) {
    map[methodId] = normalizeMethodSchedule(schedule.start_hour, schedule.end_hour);
  } else {
    delete map[methodId];
  }
  await writeJsonSetting(METHOD_SCHEDULES_KEY, map);
}

export async function getDepositWorkerFallbackMap(): Promise<Record<string, DepositWorkerInfo>> {
  return readJsonSetting<Record<string, DepositWorkerInfo>>(DEPOSIT_WORKERS_KEY);
}

export async function saveDepositWorkerFallback(
  depositId: string,
  info: DepositWorkerInfo
): Promise<void> {
  const map = await getDepositWorkerFallbackMap();
  const keys = Object.keys(map);
  if (keys.length > 500) {
    // Keep fallback compact if ever used
    for (const k of keys.slice(0, keys.length - 400)) delete map[k];
  }
  map[depositId] = { ...(map[depositId] || {}), ...info };
  await writeJsonSetting(DEPOSIT_WORKERS_KEY, map);
}

export async function resolveWorkerDisplayName(telegramId: string): Promise<{
  exists: boolean;
  telegram_id: string;
  worker_name: string;
  role: string;
  status: string;
}> {
  const cleanId = String(telegramId || '').trim();
  const { data } = await supabase
    .from('users')
    .select('telegram_id, first_name, username, role, status')
    .eq('telegram_id', cleanId)
    .maybeSingle();

  if (!data) {
    return {
      exists: false,
      telegram_id: cleanId,
      worker_name: cleanId,
      role: 'user',
      status: 'inactive',
    };
  }

  const displayName = data.first_name?.trim()
    ? `${data.first_name.trim()}${data.username ? ` (@${data.username.replace(/^@/, '')})` : ''}`
    : (data.username ? `@${data.username.replace(/^@/, '')}` : cleanId);

  return {
    exists: true,
    telegram_id: String(data.telegram_id),
    worker_name: displayName,
    role: data.role || 'user',
    status: data.status || 'active',
  };
}

export async function enrichDepositMethodsWithWorkers<T extends Record<string, any>>(
  methods: T[],
  nowMs: number = Date.now()
): Promise<Array<T & MethodWorkerInfo>> {
  if (!methods || methods.length === 0) return [];
  const needWorkerFallback = methods.some(m => !m.worker_telegram_id);
  const needScheduleFallback = methods.some(
    m => m.start_hour === undefined || m.start_hour === null || m.end_hour === undefined || m.end_hour === null
  );
  const [fbMap, schedFbMap] = await Promise.all([
    needWorkerFallback ? getMethodWorkerFallbackMap() : Promise.resolve({} as Record<string, Partial<MethodWorkerInfo>>),
    needScheduleFallback ? getMethodScheduleFallbackMap() : Promise.resolve({} as Record<string, MethodScheduleInfo>),
  ]);

  const { hour: currentEatHour } = getEatHourNow(nowMs);

  return methods.map(m => {
    const fb = fbMap[m.id];
    const sfb = schedFbMap[m.id];
    const worker_telegram_id = m.worker_telegram_id || fb?.worker_telegram_id || null;
    const worker_name = m.worker_name || fb?.worker_name || null;
    const sched = normalizeMethodSchedule(
      m.start_hour ?? sfb?.start_hour,
      m.end_hour ?? sfb?.end_hour
    );
    const is_full_24h = sched.start_hour === 0 && sched.end_hour === 24;
    const is_in_shift = isMethodActiveAtEatHour(sched, currentEatHour);

    return {
      ...m,
      worker_telegram_id,
      worker_name,
      start_hour: sched.start_hour,
      end_hour: sched.end_hour,
      is_full_24h,
      is_in_shift,
    };
  });
}

export async function enrichDepositsWithWorkerRouting<T extends Record<string, any>>(
  deposits: T[]
): Promise<Array<T & DepositWorkerInfo>> {
  if (!deposits || deposits.length === 0) return [];
  const needFallback = deposits.some(d => !d.assigned_worker_id);
  if (!needFallback) return deposits;

  const [depFbMap, methodFbMap] = await Promise.all([
    getDepositWorkerFallbackMap(),
    getMethodWorkerFallbackMap(),
  ]);

  return deposits.map(d => {
    const dfb = depFbMap[d.id];
    const mfb = d.method_id ? methodFbMap[d.method_id] : undefined;
    const dm = d.deposit_methods;
    return {
      ...d,
      assigned_worker_id: d.assigned_worker_id || dfb?.assigned_worker_id || dm?.worker_telegram_id || mfb?.worker_telegram_id || null,
      assigned_worker_name: d.assigned_worker_name || dfb?.assigned_worker_name || dm?.worker_name || mfb?.worker_name || null,
      verified_by_worker_id: d.verified_by_worker_id || dfb?.verified_by_worker_id || null,
      verified_by_worker_name: d.verified_by_worker_name || dfb?.verified_by_worker_name || null,
    };
  });
}

async function loadSessionsStore(): Promise<{
  sessions: Record<string, DepositWorkerSession>;
  useFallback: boolean;
}> {
  const { data, error } = await supabase.from('deposit_worker_sessions').select('*');
  if (error) {
    if (isMissingRoutingColumnError(error)) {
      const fb = await readJsonSetting<Record<string, DepositWorkerSession>>(WORKER_SESSIONS_KEY);
      return { sessions: fb, useFallback: true };
    }
    throw error;
  }
  const map: Record<string, DepositWorkerSession> = {};
  for (const r of data || []) {
    if (r.telegram_id) {
      map[String(r.telegram_id)] = {
        telegram_id: String(r.telegram_id),
        worker_telegram_id: String(r.worker_telegram_id),
        worker_name: r.worker_name || null,
        assigned_at: r.assigned_at,
        expires_at: r.expires_at,
      };
    }
  }
  return { sessions: map, useFallback: false };
}

async function saveSessionRecord(
  session: DepositWorkerSession,
  useFallback: boolean,
  allSessions: Record<string, DepositWorkerSession>
): Promise<void> {
  if (useFallback) {
    allSessions[session.telegram_id] = session;
    await writeJsonSetting(WORKER_SESSIONS_KEY, allSessions);
    return;
  }
  await supabase.from('deposit_worker_sessions').upsert({
    telegram_id: session.telegram_id,
    worker_telegram_id: session.worker_telegram_id,
    worker_name: session.worker_name,
    assigned_at: session.assigned_at,
    expires_at: session.expires_at,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'telegram_id' });
}

export async function clearUserDepositSession(
  telegramId: string,
  submittedWorkerId?: string | null
): Promise<void> {
  const cleanId = String(telegramId || '').trim();
  if (!cleanId) return;
  try {
    if (submittedWorkerId) {
      const lastMap = await readJsonSetting<Record<string, string>>(LAST_WORKER_HISTORY_KEY);
      lastMap[cleanId] = String(submittedWorkerId).trim();
      await writeJsonSetting(LAST_WORKER_HISTORY_KEY, lastMap);
    }

    const { sessions, useFallback } = await loadSessionsStore();
    if (useFallback) {
      if (sessions[cleanId]) {
        delete sessions[cleanId];
        await writeJsonSetting(WORKER_SESSIONS_KEY, sessions);
      }
      return;
    }
    await supabase.from('deposit_worker_sessions').delete().eq('telegram_id', cleanId);
  } catch (err) {
    console.warn('[workerRouting] clearUserDepositSession warning:', err);
  }
}

/**
 * Tracks when a user opens/copies a deposit method, keeping their priority lock alive
 * and refreshing their active load window until they submit their deposit proof.
 */
export async function trackUserDepositOpen(
  telegramId: string,
  methodId?: string | null
): Promise<void> {
  const cleanUserId = String(telegramId || '').trim();
  if (!cleanUserId) return;
  return withSessionLock(async () => {
    try {
      const nowMs = Date.now();
      const { sessions, useFallback } = await loadSessionsStore();
      const existing = sessions[cleanUserId];
      if (existing) {
        const updated: DepositWorkerSession = {
          ...existing,
          expires_at: new Date(nowMs + DEPOSIT_SESSION_DURATION_MS).toISOString(),
        };
        await saveSessionRecord(updated, useFallback, sessions);
        return;
      }

      if (methodId) {
        const { data: rawMethod } = await supabase
          .from('deposit_methods')
          .select('*')
          .eq('id', methodId)
          .maybeSingle();
        if (rawMethod) {
          const [enriched] = await enrichDepositMethodsWithWorkers([rawMethod]);
          if (enriched?.worker_telegram_id) {
            await saveSessionRecord(
              {
                telegram_id: cleanUserId,
                worker_telegram_id: String(enriched.worker_telegram_id).trim(),
                worker_name: enriched.worker_name || String(enriched.worker_telegram_id).trim(),
                assigned_at: new Date(nowMs).toISOString(),
                expires_at: new Date(nowMs + DEPOSIT_SESSION_DURATION_MS).toISOString(),
              },
              useFallback,
              sessions
            );
          }
        }
      }
    } catch (err) {
      console.warn('[workerRouting] trackUserDepositOpen warning:', err);
    }
  });
}

/**
 * Assigns or returns a single fairly-balanced random worker's deposit methods for this user.
 * Keeps PRIORITY on the user's first opened/assigned worker EVEN BEYOND 30 minutes until
 * the user successfully submits a deposit (clearUserDepositSession), so delayed SMS/photo proofs
 * always route to the exact worker whose account details the user copied.
 */
export async function getOrAssignUserDepositMethods(
  telegramId: string,
  nowMs: number = Date.now()
): Promise<{
  methods: any[];
  assigned_worker: { telegram_id: string; name: string | null; phone_number: string | null } | null;
  session_expires_at: string | null;
  remaining_seconds: number | null;
  sticky_until_submit: boolean;
}> {
  return withSessionLock(async () => {
    const cleanUserId = String(telegramId || '').trim();

    const [methodsRes, usersRes, pendingDepsRes, sessionsStore, lastWorkerMap] = await Promise.all([
      supabase.from('deposit_methods').select('*').eq('is_active', true).order('created_at', { ascending: true }),
      supabase.from('users').select('telegram_id, first_name, username, phone_number, role, status, permissions').eq('role', 'worker'),
      supabase.from('deposits').select('id, method_id, assigned_worker_id').eq('status', 'pending'),
      loadSessionsStore(),
      readJsonSetting<Record<string, string>>(LAST_WORKER_HISTORY_KEY),
    ]);

    let rawMethods = methodsRes.data;
    let mErr = methodsRes.error;
    // One automatic retry if Supabase had a transient error reading deposit_methods
    if (mErr) {
      const retryRes = await supabase
        .from('deposit_methods')
        .select('*')
        .eq('is_active', true)
        .order('created_at', { ascending: true });
      rawMethods = retryRes.data;
      mErr = retryRes.error;
    }

    if (mErr) throw mErr;
    const allEnrichedMethods = await enrichDepositMethodsWithWorkers(rawMethods || [], nowMs);
    if (allEnrichedMethods.length === 0) {
      return { methods: [], assigned_worker: null, session_expires_at: null, remaining_seconds: null, sticky_until_submit: false };
    }

    // Filter methods to those currently active at this EAT (UTC+3) hour!
    // If all scheduled shifts happen to be off-shift at this hour, fall back to allEnrichedMethods
    // so players never hit an empty Deposit screen.
    const inShiftMethods = allEnrichedMethods.filter(m => m.is_in_shift);
    const allMethods = inShiftMethods.length > 0 ? inShiftMethods : allEnrichedMethods;

    // Handle workers fetch fallback if permissions/phone_number/status missing
    let workerRows = usersRes.data;
    if (usersRes.error && (usersRes.error.message?.includes('permissions') || usersRes.error.message?.includes('phone_number'))) {
      const fb = await supabase.from('users').select('telegram_id, first_name, username, role, status').eq('role', 'worker');
      workerRows = (fb.data || []).map((w: any) => ({ ...w, permissions: {}, phone_number: null }));
    }

    const activeWorkerMap = new Map<string, { telegram_id: string; name: string; phone_number: string | null }>();
    for (const w of workerRows || []) {
      const wid = String(w.telegram_id || '').trim();
      if (!wid) continue;
      if (w.status && String(w.status).toLowerCase() === 'inactive') continue;
      if (w.permissions && w.permissions.deposits === false) continue;
      const wName = w.first_name?.trim()
        ? `${w.first_name.trim()}${w.username ? ` (@${w.username.replace(/^@/, '')})` : ''}`
        : (w.username ? `@${w.username.replace(/^@/, '')}` : wid);
      const rawPhone = typeof w.phone_number === 'string' && w.phone_number.trim() ? w.phone_number.trim() : null;
      activeWorkerMap.set(wid, { telegram_id: wid, name: wName, phone_number: rawPhone });
    }

    // Group active deposit methods by assigned active worker
    const methodsByWorker = new Map<string, any[]>();
    const unassignedMethods: any[] = [];

    for (const m of allMethods) {
      const wid = m.worker_telegram_id ? String(m.worker_telegram_id).trim() : '';
      if (wid && (activeWorkerMap.has(wid) || m.worker_name)) {
        if (!methodsByWorker.has(wid)) methodsByWorker.set(wid, []);
        methodsByWorker.get(wid)!.push(m);
        if (!activeWorkerMap.has(wid)) {
          activeWorkerMap.set(wid, { telegram_id: wid, name: m.worker_name || wid, phone_number: null });
        }
      } else {
        unassignedMethods.push(m);
      }
    }

    const eligibleWorkerIds = Array.from(methodsByWorker.keys());

    // If no methods are assigned to any worker yet, return legacy unassigned methods cleanly
    if (eligibleWorkerIds.length === 0) {
      return {
        methods: unassignedMethods.length > 0 ? unassignedMethods : allMethods,
        assigned_worker: null,
        session_expires_at: null,
        remaining_seconds: null,
        sticky_until_submit: false,
      };
    }

    const { sessions, useFallback } = sessionsStore;

    // Count recent open sessions (< 30 mins window) for real-time concurrency load balancing,
    // WITHOUT deleting unsubmitted sticky sessions so returning users (>30m) STILL keep priority!
    const activeSessionsByWorker: Record<string, number> = {};
    for (const wid of eligibleWorkerIds) activeSessionsByWorker[wid] = 0;

    for (const [, sess] of Object.entries(sessions)) {
      const expMs = Date.parse(sess.expires_at || '');
      if (expMs > nowMs && activeSessionsByWorker[sess.worker_telegram_id] !== undefined) {
        activeSessionsByWorker[sess.worker_telegram_id] += 1;
      }
    }

    // Priority rule: If this user already opened Deposit and hasn't submitted yet,
    // ALWAYS keep priority on their first opened/assigned worker (even past 30 mins)!
    const existingSession = cleanUserId ? sessions[cleanUserId] : undefined;
    let activeSession: DepositWorkerSession | null = null;
    if (
      existingSession &&
      methodsByWorker.has(existingSession.worker_telegram_id)
    ) {
      activeSession = existingSession;
    }

    if (!activeSession) {
      // Fair load-balanced random pick across eligible workers (only runs when user has NO unsubmitted open session,
      // e.g. first visit OR after their previous deposit submission cleared the hold):
      const pendingByWorker: Record<string, number> = {};
      for (const wid of eligibleWorkerIds) pendingByWorker[wid] = 0;

      let pendingRows = pendingDepsRes.data;
      if (pendingDepsRes.error && isMissingRoutingColumnError(pendingDepsRes.error)) {
        const fbPend = await supabase.from('deposits').select('id, method_id').eq('status', 'pending');
        pendingRows = fbPend.data as any;
      }
      const enrichedPending = await enrichDepositsWithWorkerRouting(pendingRows || []);
      for (const pd of enrichedPending) {
        const pwid = pd.assigned_worker_id ? String(pd.assigned_worker_id).trim() : '';
        if (pwid && pendingByWorker[pwid] !== undefined) {
          pendingByWorker[pwid] += 1;
        }
      }

      let minLoad = Infinity;
      const loadScores: Record<string, number> = {};
      for (const wid of eligibleWorkerIds) {
        const score = (activeSessionsByWorker[wid] || 0) + (pendingByWorker[wid] || 0);
        loadScores[wid] = score;
        if (score < minLoad) minLoad = score;
      }

      let leastLoaded = eligibleWorkerIds.filter(wid => loadScores[wid] === minLoad);
      const lastSubmittedWorkerId = cleanUserId ? lastWorkerMap[cleanUserId] : undefined;
      if (leastLoaded.length > 1 && lastSubmittedWorkerId) {
        const rotated = leastLoaded.filter(wid => wid !== lastSubmittedWorkerId);
        if (rotated.length > 0) leastLoaded = rotated;
      }

      const chosenWorkerId = leastLoaded[Math.floor(Math.random() * leastLoaded.length)];
      const chosenMeta = activeWorkerMap.get(chosenWorkerId);
      const assignedAtIso = new Date(nowMs).toISOString();
      const expiresAtIso = new Date(nowMs + DEPOSIT_SESSION_DURATION_MS).toISOString();

      activeSession = {
        telegram_id: cleanUserId || `anon_${nowMs}`,
        worker_telegram_id: chosenWorkerId,
        worker_name: chosenMeta?.name || chosenWorkerId,
        assigned_at: assignedAtIso,
        expires_at: expiresAtIso,
      };

      if (cleanUserId) {
        await saveSessionRecord(activeSession, useFallback, sessions);
      }
    }

    const chosenMethods = methodsByWorker.get(activeSession.worker_telegram_id) || [];
    // Include unassigned global methods only for bank types not already provided by this worker
    const coveredTypes = new Set(chosenMethods.map(m => String(m.type || '').toLowerCase()));
    const fallbackUnassigned = unassignedMethods.filter(m => !coveredTypes.has(String(m.type || '').toLowerCase()));

    // Deduplicate: strictly 1 method card per bank type for this user
    const seenTypes = new Set<string>();
    const visibleMethods: any[] = [];
    for (const m of [...chosenMethods, ...fallbackUnassigned]) {
      const tKey = String(m.type || '').toLowerCase();
      if (seenTypes.has(tKey)) continue;
      seenTypes.add(tKey);
      visibleMethods.push(m);
    }

    // Final safety guard: never return an empty list if active deposit methods exist
    if (visibleMethods.length === 0 && allEnrichedMethods.length > 0) {
      for (const m of allEnrichedMethods) {
        const tKey = String(m.type || '').toLowerCase();
        if (seenTypes.has(tKey)) continue;
        seenTypes.add(tKey);
        visibleMethods.push(m);
      }
    }

    const remainingSeconds = Math.max(
      0,
      Math.ceil((Date.parse(activeSession.expires_at) - nowMs) / 1000)
    );
    const assignedWorkerMeta = activeWorkerMap.get(activeSession.worker_telegram_id);
    const assignedPhone = assignedWorkerMeta?.phone_number || null;

    return {
      methods: visibleMethods.map(m => ({
        ...m,
        worker_phone: m.worker_telegram_id
          ? (activeWorkerMap.get(String(m.worker_telegram_id))?.phone_number || assignedPhone)
          : assignedPhone,
      })),
      assigned_worker: {
        telegram_id: activeSession.worker_telegram_id,
        name: assignedWorkerMeta?.name || activeSession.worker_name,
        phone_number: assignedPhone,
      },
      session_expires_at: activeSession.expires_at,
      remaining_seconds: remainingSeconds,
      sticky_until_submit: true,
    };
  });
}

/**
 * Load active deposit method shift schedules grouped by worker_telegram_id.
 * Used to scope pending withdrawals strictly to the worker on shift at the withdrawal's time (EAT).
 */
export async function getWorkerShiftSchedulesMap(): Promise<Map<string, MethodScheduleInfo[]>> {
  const { data: methods } = await supabase
    .from('deposit_methods')
    .select('*')
    .eq('is_active', true);

  const enriched = await enrichDepositMethodsWithWorkers(methods || []);
  const map = new Map<string, MethodScheduleInfo[]>();

  for (const m of enriched) {
    const wid = String(m.worker_telegram_id || '').trim();
    if (!wid) continue;
    const sched = normalizeMethodSchedule(m.start_hour, m.end_hour);
    const list = map.get(wid) || [];
    const exists = list.some(s => s.start_hour === sched.start_hour && s.end_hour === sched.end_hour);
    if (!exists) {
      list.push(sched);
      map.set(wid, list);
    }
  }

  return map;
}

/**
 * Check whether a timestamp (EAT UTC+3) belongs to a specific worker's configured shift window(s).
 */
export function isTimeInWorkerSchedule(
  isoTimestamp: string | null | undefined,
  workerTelegramId: string,
  schedulesMap: Map<string, MethodScheduleInfo[]>
): boolean {
  if (!workerTelegramId) return true;
  if (schedulesMap.size === 0) return true;

  const tsMs = isoTimestamp ? Date.parse(isoTimestamp) : Date.now();
  const { hour: eatHour } = getEatHourNow(Number.isFinite(tsMs) ? tsMs : Date.now());
  const mySchedules = schedulesMap.get(String(workerTelegramId)) || [];

  if (mySchedules.length > 0) {
    return mySchedules.some(s => isMethodActiveAtEatHour(s, eatHour));
  }

  // Worker has no assigned deposit-method shift: hide during hours covered by scheduled workers
  for (const [, scheds] of schedulesMap) {
    if (scheds.some(s => isMethodActiveAtEatHour(s, eatHour))) {
      return false;
    }
  }
  return true;
}
