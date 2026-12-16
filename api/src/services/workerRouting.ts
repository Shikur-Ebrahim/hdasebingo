import { supabase } from './supabase';

export interface MethodWorkerInfo {
  worker_telegram_id: string | null;
  worker_name: string | null;
}

export interface DepositWorkerInfo {
  assigned_worker_id?: string | null;
  assigned_worker_name?: string | null;
  verified_by_worker_id?: string | null;
  verified_by_worker_name?: string | null;
}

const METHOD_WORKERS_KEY = 'deposit_method_workers_map';
const DEPOSIT_WORKERS_KEY = 'deposit_workers_map';

export function isMissingRoutingColumnError(err: any): boolean {
  if (!err) return false;
  const msg = String(err.message || '').toLowerCase();
  return (
    msg.includes('worker_telegram_id') ||
    msg.includes('worker_name') ||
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

export async function getMethodWorkerFallbackMap(): Promise<Record<string, MethodWorkerInfo>> {
  return readJsonSetting<Record<string, MethodWorkerInfo>>(METHOD_WORKERS_KEY);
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
  methods: T[]
): Promise<Array<T & MethodWorkerInfo>> {
  if (!methods || methods.length === 0) return [];
  const needFallback = methods.some(m => !m.worker_telegram_id);
  const fbMap = needFallback ? await getMethodWorkerFallbackMap() : {};

  return methods.map(m => {
    const fb = fbMap[m.id];
    const worker_telegram_id = m.worker_telegram_id || fb?.worker_telegram_id || null;
    const worker_name = m.worker_name || fb?.worker_name || null;
    return {
      ...m,
      worker_telegram_id,
      worker_name,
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
