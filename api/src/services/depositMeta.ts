import { supabase } from './supabase';

const DEPOSIT_META_KEY = 'deposit_extra_meta_map';

export interface DepositExtraMeta {
  reject_reason?: string | null;
  original_amount?: number | null;
}

export function isMissingDepositMetaColumnError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('reject_reason') ||
    msg.includes('original_amount')
  );
}

async function readMetaMap(): Promise<Record<string, DepositExtraMeta>> {
  try {
    const { data } = await supabase
      .from('settings')
      .select('value')
      .eq('key', DEPOSIT_META_KEY)
      .maybeSingle();
    if (!data?.value) return {};
    const parsed = JSON.parse(data.value);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeMetaMap(map: Record<string, DepositExtraMeta>): Promise<void> {
  try {
    await supabase.from('settings').upsert({
      key: DEPOSIT_META_KEY,
      value: JSON.stringify(map),
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.warn('[depositMeta] Failed to save fallback meta:', err);
  }
}

export async function saveDepositMetaFallback(
  depositId: string,
  meta: DepositExtraMeta
): Promise<void> {
  const id = String(depositId || '').trim();
  if (!id) return;
  const map = await readMetaMap();
  map[id] = {
    ...(map[id] || {}),
    ...meta,
  };
  await writeMetaMap(map);
}

export async function removeDepositMetaFallback(depositId: string): Promise<void> {
  const id = String(depositId || '').trim();
  if (!id) return;
  const map = await readMetaMap();
  if (id in map) {
    delete map[id];
    await writeMetaMap(map);
  }
}

export async function enrichDepositsWithMeta<T extends Record<string, any>>(
  deposits: T[]
): Promise<Array<T & DepositExtraMeta>> {
  if (!deposits || deposits.length === 0) return [];
  const needsFallback = deposits.some(
    (d) =>
      (d.status === 'rejected' && (d.reject_reason === undefined || d.reject_reason === null)) ||
      (d.status === 'approved' && d.original_amount === undefined)
  );
  if (!needsFallback) return deposits;

  const map = await readMetaMap();
  return deposits.map((d) => {
    const fb = map[String(d.id)];
    if (!fb) return d;
    return {
      ...d,
      reject_reason: d.reject_reason ?? fb.reject_reason ?? null,
      original_amount: d.original_amount ?? fb.original_amount ?? null,
    };
  });
}
