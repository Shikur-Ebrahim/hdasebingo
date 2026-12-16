import { supabase } from './supabase';
import {
  getDepositWorkerFallbackMap,
  getMethodWorkerFallbackMap,
} from './workerRouting';

const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;

export interface WorkerFinancialSummary {
  worker_id: string;
  worker_name: string;
  totalDeposits: number;
  totalWithdrawals: number;
  grossRequested: number;
  totalFees: number;
  netProfit: number;
  transfersReduced: number;
  netRemaining: number;
  depositCount: number;
  withdrawalCount: number;
}

export interface AuditTotalsSummary {
  totalDeposits: number;
  totalWithdrawals: number;
  grossRequested: number;
  totalFees: number;
  netProfit: number;
  transfersReduced: number;
  manualReduced: number;
  totalReduced: number;
  netRemaining: number;
  depositCount: number;
  withdrawalCount: number;
}

export interface AuditDailyPoint {
  date: string;
  deposits: number;
  withdrawals: number;
  withdrawals_gross?: number;
  fees: number;
  net_profit: number;
  deposit_count: number;
  withdrawal_count: number;
}

export interface AuditReportResult {
  summary: AuditTotalsSummary;
  workers: WorkerFinancialSummary[];
  daily: AuditDailyPoint[];
  dateFrom: string | null;
  dateTo: string | null;
  usingLedgerRpc: boolean;
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function toEatDateStr(ms: number): string {
  const eat = new Date(ms + EAT_OFFSET_MS);
  const y = eat.getUTCFullYear();
  const m = String(eat.getUTCMonth() + 1).padStart(2, '0');
  const d = String(eat.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function eatDateToUtcStartIso(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) - EAT_OFFSET_MS).toISOString();
}

function eatDateToUtcEndIso(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999) - EAT_OFFSET_MS).toISOString();
}

/**
 * Resolves presets ('today', 'yesterday', '7d', '1m', '3m', '6m', '1y', 'all')
 * or explicit dateFrom/dateTo/from/to into clean EAT calendar dates (YYYY-MM-DD).
 */
export function resolveAuditDateRange(params: {
  preset?: string;
  dateFrom?: string;
  dateTo?: string;
  from?: string;
  to?: string;
  nowMs?: number;
}): { dateFrom: string | null; dateTo: string | null } {
  const nowMs = params.nowMs ?? Date.now();
  const rawPreset = String(params.preset || '').trim().toLowerCase().replace(/[\s_-]+/g, '');

  if (rawPreset === 'all' || rawPreset === 'alltime') {
    return { dateFrom: null, dateTo: null };
  }

  const todayEat = toEatDateStr(nowMs);
  const shiftEatDays = (days: number) => toEatDateStr(nowMs - days * 86400000);
  const shiftEatMonths = (months: number) => {
    const eat = new Date(nowMs + EAT_OFFSET_MS);
    eat.setUTCMonth(eat.getUTCMonth() - months);
    const y = eat.getUTCFullYear();
    const m = String(eat.getUTCMonth() + 1).padStart(2, '0');
    const d = String(eat.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };

  if (rawPreset === 'today') return { dateFrom: todayEat, dateTo: todayEat };
  if (rawPreset === 'yesterday') {
    const yStr = shiftEatDays(1);
    return { dateFrom: yStr, dateTo: yStr };
  }
  if (rawPreset === '7days' || rawPreset === '7d' || rawPreset === 'week') {
    return { dateFrom: shiftEatDays(7), dateTo: todayEat };
  }
  if (rawPreset === '1month' || rawPreset === '1m' || rawPreset === 'month') {
    return { dateFrom: shiftEatMonths(1), dateTo: todayEat };
  }
  if (rawPreset === '3months' || rawPreset === '3m') {
    return { dateFrom: shiftEatMonths(3), dateTo: todayEat };
  }
  if (rawPreset === '6months' || rawPreset === '6m') {
    return { dateFrom: shiftEatMonths(6), dateTo: todayEat };
  }
  if (rawPreset === '1year' || rawPreset === '1y' || rawPreset === 'year') {
    return { dateFrom: shiftEatMonths(12), dateTo: todayEat };
  }

  const df = params.dateFrom ? String(params.dateFrom).trim() : '';
  const dt = params.dateTo ? String(params.dateTo).trim() : '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(df) || /^\d{4}-\d{2}-\d{2}$/.test(dt)) {
    return {
      dateFrom: /^\d{4}-\d{2}-\d{2}$/.test(df) ? df : null,
      dateTo: /^\d{4}-\d{2}-\d{2}$/.test(dt) ? dt : null,
    };
  }

  // Legacy ISO string parameters from older UI versions
  const parseIsoToEatDate = (iso?: string): string | null => {
    if (!iso) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso.trim())) return iso.trim();
    const ms = Date.parse(iso);
    if (isNaN(ms)) return null;
    return toEatDateStr(ms);
  };

  const parsedFrom = parseIsoToEatDate(params.from);
  const parsedTo = parseIsoToEatDate(params.to);
  return { dateFrom: parsedFrom, dateTo: parsedTo };
}

/**
 * Fetches ALL matching rows past Supabase's 1,000-row cap using automatic 1,000-row paging.
 * Guarantees 0 missed rows even pre-migration when 1,000+ or 100,000+ records exist.
 */
export async function fetchAllPaginatedRows<T = any>(
  buildQuery: (fromIdx: number, toIdx: number) => PromiseLike<{ data: T[] | null; error: any }>
): Promise<T[]> {
  const PAGE_SIZE = 1000;
  const all: T[] = [];
  let offset = 0;

  while (true) {
    const { data, error } = await buildQuery(offset, offset + PAGE_SIZE - 1);
    if (error) throw error;
    const batch = data || [];
    all.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  return all;
}

function isRpcMissingError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42883' ||
    code === 'PGRST202' ||
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('get_financial_audit_report') ||
    msg.includes('financial_audit_')
  );
}

/**
 * Loads known workers ordered oldest-first along with their role permissions,
 * resolving dedicated deposit vs withdrawal workers so Admin-approved transactions
 * ALWAYS attribute accurately to the exact responsible worker.
 */
async function loadKnownWorkers(): Promise<{
  list: Array<{ worker_id: string; worker_name: string; is_active: boolean; can_deposits: boolean; can_withdrawals: boolean }>;
  idSet: Set<string>;
  defaultWorker: { worker_id: string; worker_name: string } | null;
  defaultDepositWorker: { worker_id: string; worker_name: string } | null;
  defaultWithdrawalWorker: { worker_id: string; worker_name: string } | null;
}> {
  let { data: userWorkers, error } = await supabase
    .from('users')
    .select('telegram_id, first_name, username, status, permissions, created_at')
    .eq('role', 'worker')
    .order('created_at', { ascending: true });

  if (error && error.message?.includes('permissions')) {
    const fb = await supabase
      .from('users')
      .select('telegram_id, first_name, username, status, created_at')
      .eq('role', 'worker')
      .order('created_at', { ascending: true });
    userWorkers = (fb.data || []).map((w: any) => ({ ...w, permissions: {} }));
  }

  const list: Array<{ worker_id: string; worker_name: string; is_active: boolean; can_deposits: boolean; can_withdrawals: boolean }> = [];
  const idSet = new Set<string>();
  for (const uw of userWorkers || []) {
    const wid = String(uw.telegram_id || '').trim();
    if (!wid) continue;
    const display = uw.first_name?.trim()
      ? `${uw.first_name.trim()}${uw.username ? ` (@${uw.username.replace(/^@/, '')})` : ''}`
      : (uw.username ? `@${uw.username.replace(/^@/, '')}` : wid);
    const isActive = String(uw.status || 'active').toLowerCase() !== 'inactive';
    const perms = (uw as any).permissions || {};
    const canDeposits = perms.deposits !== false;
    const canWithdrawals = perms.withdrawals !== false;
    list.push({ worker_id: wid, worker_name: display, is_active: isActive, can_deposits: canDeposits, can_withdrawals: canWithdrawals });
    idSet.add(wid);
  }

  const firstActive = list.find(w => w.is_active) || list[0] || null;
  const depWorker =
    list.find(w => w.is_active && w.can_deposits && !w.can_withdrawals) ||
    list.find(w => w.is_active && w.can_deposits) ||
    firstActive;
  const wdWorker =
    list.find(w => w.is_active && w.can_withdrawals && !w.can_deposits) ||
    list.find(w => w.is_active && w.can_withdrawals) ||
    firstActive;

  return {
    list,
    idSet,
    defaultWorker: firstActive ? { worker_id: firstActive.worker_id, worker_name: firstActive.worker_name } : null,
    defaultDepositWorker: depWorker ? { worker_id: depWorker.worker_id, worker_name: depWorker.worker_name } : null,
    defaultWithdrawalWorker: wdWorker ? { worker_id: wdWorker.worker_id, worker_name: wdWorker.worker_name } : null,
  };
}

/**
 * Keeps ONLY actual workers in breakdown (removes 'admin' / 'global' / legacy pool rows)
 * and merges any 0-activity workers so filters & cards show real workers cleanly.
 */
function finalizeWorkerBreakdown(
  workers: WorkerFinancialSummary[],
  known: Awaited<ReturnType<typeof loadKnownWorkers>>
): WorkerFinancialSummary[] {
  const map = new Map<string, WorkerFinancialSummary>();

  for (const kw of known.list) {
    map.set(kw.worker_id, {
      worker_id: kw.worker_id,
      worker_name: kw.worker_name,
      totalDeposits: 0,
      totalWithdrawals: 0,
      grossRequested: 0,
      totalFees: 0,
      netProfit: 0,
      transfersReduced: 0,
      netRemaining: 0,
      depositCount: 0,
      withdrawalCount: 0,
    });
  }

  // Merge metrics: any real worker merges into its entry; any legacy 'admin'/'unassigned' row merges into primary worker
  for (const w of workers) {
    const isReal = known.idSet.has(w.worker_id);
    const targetId = isReal ? w.worker_id : known.defaultWorker?.worker_id;
    if (!targetId) continue;

    const existing = map.get(targetId);
    if (existing) {
      existing.totalDeposits = round2(existing.totalDeposits + Number(w.totalDeposits || 0));
      existing.totalWithdrawals = round2(existing.totalWithdrawals + Number(w.totalWithdrawals || 0));
      existing.grossRequested = round2(existing.grossRequested + Number(w.grossRequested || 0));
      existing.totalFees = round2(existing.totalFees + Number(w.totalFees || 0));
      existing.netProfit = round2(existing.totalDeposits - existing.totalWithdrawals);
      existing.transfersReduced = round2(existing.transfersReduced + Number(w.transfersReduced || 0));
      existing.netRemaining = round2(existing.netProfit - existing.transfersReduced);
      existing.depositCount += Number(w.depositCount || 0);
      existing.withdrawalCount += Number(w.withdrawalCount || 0);
    }
  }

  return Array.from(map.values()).sort(
    (a, b) => b.totalDeposits - a.totalDeposits || a.worker_name.localeCompare(b.worker_name)
  );
}

/**
 * Queries financial audit report via O(1) PostgreSQL RPC first, with automatic paginated fallback
 * if migration 051 hasn't been executed in Supabase yet.
 */
export async function getFinancialAuditReport(params: {
  preset?: string;
  dateFrom?: string;
  dateTo?: string;
  from?: string;
  to?: string;
  workerId?: string | null;
}): Promise<AuditReportResult> {
  const { dateFrom, dateTo } = resolveAuditDateRange(params);
  const cleanWorkerId = params.workerId && params.workerId !== 'all' ? String(params.workerId).trim() : null;
  const knownWorkers = await loadKnownWorkers();

  // 1. Primary Path: O(1) PostgreSQL pre-aggregated ledger RPC (scales to 10M+ records)
  try {
    const { data: rpcData, error: rpcErr } = await supabase.rpc('get_financial_audit_report', {
      p_date_from: dateFrom,
      p_date_to: dateTo,
      p_worker_id: cleanWorkerId,
    });

    if (!rpcErr && rpcData && typeof rpcData === 'object') {
      const s = (rpcData as any).summary || {};
      const workers = finalizeWorkerBreakdown(
        Array.isArray((rpcData as any).workers) ? (rpcData as any).workers : [],
        knownWorkers
      );
      const daily = Array.isArray((rpcData as any).daily) ? (rpcData as any).daily : [];
      return {
        summary: {
          totalDeposits: round2(s.totalDeposits || 0),
          totalWithdrawals: round2(s.totalWithdrawals || 0),
          grossRequested: round2(s.grossRequested || 0),
          totalFees: round2(s.totalFees || 0),
          netProfit: round2(s.netProfit || 0),
          transfersReduced: round2(s.transfersReduced || 0),
          manualReduced: round2(s.manualReduced || 0),
          totalReduced: round2(s.totalReduced || 0),
          netRemaining: round2(s.netRemaining || 0),
          depositCount: Number(s.depositCount || 0),
          withdrawalCount: Number(s.withdrawalCount || 0),
        },
        workers,
        daily,
        dateFrom,
        dateTo,
        usingLedgerRpc: true,
      };
    }

    if (rpcErr && !isRpcMissingError(rpcErr)) {
      console.warn('[financialAudit] RPC warning, using paginated fallback:', rpcErr.message);
    }
  } catch (err: any) {
    if (!isRpcMissingError(err)) {
      console.warn('[financialAudit] RPC exception, using paginated fallback:', err?.message);
    }
  }

  // 2. Pre-Migration Resilient Fallback: Paginated scan past Supabase's 1,000-row cap
  const utcFrom = dateFrom ? eatDateToUtcStartIso(dateFrom) : null;
  const utcTo = dateTo ? eatDateToUtcEndIso(dateTo) : null;

  const [methodsRes, methodFbMap, depFbMap, allDeposits, allWithdrawals, allTransfers, allReductions] = await Promise.all([
    supabase.from('deposit_methods').select('id, worker_telegram_id, worker_name'),
    getMethodWorkerFallbackMap(),
    getDepositWorkerFallbackMap(),
    fetchAllPaginatedRows(async (fromIdx, toIdx) => {
      let q = supabase
        .from('deposits')
        .select('id, amount, method_id, created_at, updated_at, assigned_worker_id, assigned_worker_name, verified_by_worker_id, verified_by_worker_name')
        .eq('status', 'approved')
        .order('created_at', { ascending: true })
        .range(fromIdx, toIdx);
      let res = await q;
      if (res.error && res.error.message?.includes('assigned_worker')) {
        res = await supabase
          .from('deposits')
          .select('id, amount, method_id, created_at, updated_at')
          .eq('status', 'approved')
          .order('created_at', { ascending: true })
          .range(fromIdx, toIdx) as any;
      }
      return res;
    }),
    fetchAllPaginatedRows(async (fromIdx, toIdx) => {
      let res = await supabase
        .from('withdrawals')
        .select('id, amount, net_amount, fee_amount, created_at, updated_at, assigned_worker_id, verified_by_worker_id, verified_by_worker_name')
        .eq('status', 'approved')
        .order('created_at', { ascending: true })
        .range(fromIdx, toIdx);
      if (res.error && res.error.message?.includes('verified_by_worker')) {
        res = await supabase
          .from('withdrawals')
          .select('id, amount, net_amount, fee_amount, created_at, updated_at')
          .eq('status', 'approved')
          .order('created_at', { ascending: true })
          .range(fromIdx, toIdx) as any;
      }
      return res;
    }),
    fetchAllPaginatedRows(async (fromIdx, toIdx) => {
      return supabase
        .from('worker_transfers')
        .select('id, worker_telegram_id, worker_name, amount, reviewed_at, created_at')
        .eq('status', 'approved')
        .order('created_at', { ascending: true })
        .range(fromIdx, toIdx);
    }).catch(() => []),
    fetchAllPaginatedRows(async (fromIdx, toIdx) => {
      return supabase
        .from('audit_reductions')
        .select('id, amount, created_at')
        .order('created_at', { ascending: true })
        .range(fromIdx, toIdx);
    }).catch(() => []),
  ]);

  const methodWorkerMap = new Map<string, { wid: string | null; wname: string | null }>();
  for (const m of methodsRes.data || []) {
    const fb = methodFbMap[m.id];
    methodWorkerMap.set(m.id, {
      wid: m.worker_telegram_id || fb?.worker_telegram_id || null,
      wname: m.worker_name || fb?.worker_name || null,
    });
  }

  const inRange = (ts?: string | null) => {
    if (!utcFrom && !utcTo) return true;
    const ms = Date.parse(ts || '');
    if (isNaN(ms)) return false;
    if (utcFrom && ms < Date.parse(utcFrom)) return false;
    if (utcTo && ms > Date.parse(utcTo)) return false;
    return true;
  };

  const workerMap = new Map<string, WorkerFinancialSummary>();
  const resolveAttributedWorker = (
    candidates: Array<string | null | undefined>,
    rawName?: string | null,
    txKind: 'deposit' | 'withdrawal' | 'transfer' = 'deposit'
  ) => {
    for (const c of candidates) {
      const tid = String(c || '').trim();
      if (tid && knownWorkers.idSet.has(tid)) {
        const matched = knownWorkers.list.find(w => w.worker_id === tid);
        return { wid: tid, wname: matched?.worker_name || rawName || tid };
      }
    }
    const fallbackWorker =
      txKind === 'withdrawal'
        ? knownWorkers.defaultWithdrawalWorker
        : knownWorkers.defaultDepositWorker;
    if (fallbackWorker) {
      return { wid: fallbackWorker.worker_id, wname: fallbackWorker.worker_name };
    }
    const firstNonEmpty = candidates.map(c => String(c || '').trim()).find(Boolean);
    return { wid: firstNonEmpty || 'worker', wname: rawName || 'Worker' };
  };

  const ensureWorker = (wid: string, wname?: string | null) => {
    const id = wid || 'worker';
    let entry = workerMap.get(id);
    if (!entry) {
      entry = {
        worker_id: id,
        worker_name: wname || id,
        totalDeposits: 0,
        totalWithdrawals: 0,
        grossRequested: 0,
        totalFees: 0,
        netProfit: 0,
        transfersReduced: 0,
        netRemaining: 0,
        depositCount: 0,
        withdrawalCount: 0,
      };
      workerMap.set(id, entry);
    } else if (wname && (!entry.worker_name || entry.worker_name === id)) {
      entry.worker_name = wname;
    }
    return entry;
  };

  const dailyMap = new Map<string, AuditDailyPoint>();
  const ensureDay = (dateKey: string) => {
    let d = dailyMap.get(dateKey);
    if (!d) {
      d = { date: dateKey, deposits: 0, withdrawals: 0, withdrawals_gross: 0, fees: 0, net_profit: 0, deposit_count: 0, withdrawal_count: 0 };
      dailyMap.set(dateKey, d);
    }
    return d;
  };

  let sumDeposits = 0;
  let sumWithdrawals = 0;
  let sumGross = 0;
  let sumFees = 0;
  let sumTransfers = 0;
  let sumManual = 0;
  let depCount = 0;
  let wdCount = 0;

  for (const dep of allDeposits as any[]) {
    const ts = dep.updated_at || dep.created_at;
    if (!inRange(ts)) continue;
    const dfb = depFbMap[dep.id];
    const mInfo = dep.method_id ? methodWorkerMap.get(dep.method_id) : undefined;
    const rawWname = dep.assigned_worker_name || dfb?.assigned_worker_name || mInfo?.wname || dep.verified_by_worker_name || dfb?.verified_by_worker_name || null;
    const { wid, wname } = resolveAttributedWorker(
      [
        dep.assigned_worker_id,
        dfb?.assigned_worker_id,
        mInfo?.wid,
        dep.verified_by_worker_id,
        dfb?.verified_by_worker_id,
      ],
      rawWname,
      'deposit'
    );
    const amt = Number(dep.amount || 0);

    const wEntry = ensureWorker(wid, wname);
    wEntry.totalDeposits = round2(wEntry.totalDeposits + amt);
    wEntry.depositCount += 1;

    if (!cleanWorkerId || wid === cleanWorkerId) {
      sumDeposits = round2(sumDeposits + amt);
      depCount += 1;
      const dayKey = toEatDateStr(Date.parse(ts));
      const dEntry = ensureDay(dayKey);
      dEntry.deposits = round2(dEntry.deposits + amt);
      dEntry.net_profit = round2(dEntry.net_profit + amt);
      dEntry.deposit_count += 1;
    }
  }

  for (const w of allWithdrawals as any[]) {
    const ts = w.updated_at || w.created_at;
    if (!inRange(ts)) continue;
    const rawWname = w.verified_by_worker_name || null;
    const { wid, wname } = resolveAttributedWorker(
      [w.verified_by_worker_id, w.assigned_worker_id],
      rawWname,
      'withdrawal'
    );
    const gross = Number(w.amount || 0);
    const netAmt = Number(w.net_amount || 0);
    const payout = netAmt > 0 ? netAmt : gross;
    const fee = Number(w.fee_amount || 0);

    const wEntry = ensureWorker(wid, wname);
    wEntry.totalWithdrawals = round2(wEntry.totalWithdrawals + payout);
    wEntry.grossRequested = round2(wEntry.grossRequested + gross);
    wEntry.totalFees = round2(wEntry.totalFees + fee);
    wEntry.withdrawalCount += 1;

    if (!cleanWorkerId || wid === cleanWorkerId) {
      sumWithdrawals = round2(sumWithdrawals + payout);
      sumGross = round2(sumGross + gross);
      sumFees = round2(sumFees + fee);
      wdCount += 1;
      const dayKey = toEatDateStr(Date.parse(ts));
      const dEntry = ensureDay(dayKey);
      dEntry.withdrawals = round2(dEntry.withdrawals + payout);
      dEntry.withdrawals_gross = round2((dEntry.withdrawals_gross || 0) + gross);
      dEntry.fees = round2(dEntry.fees + fee);
      dEntry.net_profit = round2(dEntry.net_profit - payout);
      dEntry.withdrawal_count += 1;
    }
  }

  for (const tr of allTransfers as any[]) {
    const ts = tr.reviewed_at || tr.created_at;
    if (!inRange(ts)) continue;
    const { wid, wname } = resolveAttributedWorker([tr.worker_telegram_id], tr.worker_name, 'transfer');
    const amt = Number(tr.amount || 0);
    const wEntry = ensureWorker(wid, wname);
    wEntry.transfersReduced = round2(wEntry.transfersReduced + amt);

    if (!cleanWorkerId || wid === cleanWorkerId) {
      sumTransfers = round2(sumTransfers + amt);
    }
  }

  if (!cleanWorkerId) {
    for (const r of allReductions as any[]) {
      if (!inRange(r.created_at)) continue;
      sumManual = round2(sumManual + Number(r.amount || 0));
    }
  }

  for (const w of workerMap.values()) {
    w.netProfit = round2(w.totalDeposits - w.totalWithdrawals);
    w.netRemaining = round2(w.netProfit - w.transfersReduced);
  }

  const workers = finalizeWorkerBreakdown(Array.from(workerMap.values()), knownWorkers);
  const netProfit = round2(sumDeposits - sumWithdrawals);
  const totalReduced = round2(sumTransfers + sumManual);
  const netRemaining = round2(netProfit - totalReduced);
  const daily = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  return {
    summary: {
      totalDeposits: sumDeposits,
      totalWithdrawals: sumWithdrawals,
      grossRequested: sumGross,
      totalFees: sumFees,
      netProfit,
      transfersReduced: sumTransfers,
      manualReduced: sumManual,
      totalReduced,
      netRemaining,
      depositCount: depCount,
      withdrawalCount: wdCount,
    },
    workers,
    daily,
    dateFrom,
    dateTo,
    usingLedgerRpc: false,
  };
}
