import { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import {
  ArrowLeft,
  Users,
  RefreshCw,
  Search,
  ChevronRight,
  Coins,
  TrendingUp,
  Gift,
  Lock,
  Unlock,
  Copy,
  Check,
  Percent,
  Save,
  Clock,
  CheckCircle2,
  AlertCircle,
  Wallet,
  ArrowUpRight,
  Award,
  X,
  Plus,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import { getAuthHeaders } from '../lib/api';

const API_URL = import.meta.env.VITE_API_URL || '/api';

type PeriodKey = 'all' | 'today' | '7d' | '30d';
type DetailTab = 'commissions' | 'invited' | 'withdrawals';
type CommFilter = 'all' | 'released' | 'pending';

interface InviterSummaryItem {
  id: string;
  telegram_id: string;
  first_name: string;
  username: string | null;
  status: string;
  main_balance: number;
  commission_rate: number;
  withdrawal_locked: boolean;
  created_at: string;
  total_invited: number;
  all_time_invited: number;
  deposited_invited_count: number;
  total_invitee_deposits: number;
  total_released_commission: number;
  total_pending_commission: number;
  released_count: number;
  pending_count: number;
}

interface InvitersSummaryTotals {
  total_inviters: number;
  total_invited: number;
  total_depositors: number;
  total_invitee_deposits: number;
  total_unlocked_commission: number;
  total_pending_commission: number;
}

interface InviterDetailData {
  period: PeriodKey;
  inviter: {
    id: string;
    telegram_id: string;
    first_name: string;
    username: string | null;
    main_balance: number;
    bonus_balance: number;
    commission_rate: number;
    withdrawal_locked: boolean;
    has_password: boolean;
    created_at?: string;
    bot_invite_link: string;
  };
  stats: {
    total_invited: number;
    deposited_invited_count: number;
    total_invitee_deposits: number;
    total_tracked_deposits?: number;
    total_released_commission: number;
    total_pending_commission: number;
    released_count: number;
    pending_count: number;
    untracked_deposits_count?: number;
    untracked_deposits_amount?: number;
  };
  grouped_rewards?: Array<{
    id: string;
    invited_user_id: string;
    invited_telegram_id: string;
    invited_first_name: string;
    invited_username: string | null;
    deposit_count: number;
    total_deposited: number;
    total_commission: number;
    unlocked_commission: number;
    pending_commission: number;
    unlocked_count: number;
    pending_count: number;
    total_wagered: number;
    required_wager: number;
    remaining_wager: number;
    progress_percent: number;
    status: 'pending' | 'released';
    latest_activity_at: string;
    latest_released_at: string | null;
    active_deposit: {
      id: string;
      deposit_amount: number;
      commission_amount: number;
      required_wager: number;
      wagered_amount: number;
      remaining_wager: number;
      progress_percent: number;
      created_at: string;
    } | null;
    deposits: Array<{
      id: string;
      invited_telegram_id: string;
      invited_first_name: string;
      invited_username: string | null;
      deposit_amount: number;
      commission_rate: number;
      commission_amount: number;
      required_wager: number;
      wagered_amount: number;
      progress_percent: number;
      remaining_wager: number;
      status: string;
      created_at: string;
      released_at?: string | null;
    }>;
  }>;
  commissions: Array<{
    id: string;
    invited_telegram_id: string;
    invited_first_name: string;
    invited_username: string | null;
    deposit_amount: number;
    commission_rate: number;
    commission_amount: number;
    required_wager: number;
    wagered_amount: number;
    progress_percent: number;
    remaining_wager: number;
    status: string;
    created_at: string;
    released_at?: string | null;
  }>;
  invited_users: Array<{
    id: string;
    telegram_id: string;
    first_name: string;
    username: string | null;
    joined_at: string;
    total_deposited: number;
    deposit_count: number;
    unlocked_commission: number;
    pending_commission: number;
    total_wagered: number;
    required_wager: number;
  }>;
  recent_withdrawals: Array<{
    id: string;
    amount: number;
    net_amount?: number;
    fee_amount?: number;
    status: string;
    account_name?: string;
    account_number?: string;
    created_at: string;
    withdrawal_methods?: { type?: string } | null;
  }>;
  counts?: {
    commissions_total: number;
    grouped_rewards_total?: number;
    invited_total: number;
    withdrawals_total: number;
  };
  pagination?: {
    commissions_has_more: boolean;
    grouped_rewards_has_more?: boolean;
    invited_has_more: boolean;
    withdrawals_has_more: boolean;
  };
}

const PERIOD_OPTIONS: { key: PeriodKey; label: string }[] = [
  { key: 'all', label: 'All Time' },
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7 Days' },
  { key: '30d', label: '30 Days' },
];

function fmtCompact(val: number): string {
  const n = Number(val || 0);
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2).replace(/\.00$/, '')}B`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace(/\.00$/, '')}M`;
  if (abs >= 10_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function fmtShortDate(iso?: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export default function AdminInviters() {
  const { user } = useGameStore();

  const [period, setPeriod] = useState<PeriodKey>('today');
  const [search, setSearch] = useState('');
  const [inviters, setInviters] = useState<InviterSummaryItem[]>([]);
  const [totalInvitersMatching, setTotalInvitersMatching] = useState(0);
  const [hasMoreInviters, setHasMoreInviters] = useState(false);
  const [loadingMoreInviters, setLoadingMoreInviters] = useState(false);
  const [summary, setSummary] = useState<InvitersSummaryTotals>({
    total_inviters: 0,
    total_invited: 0,
    total_depositors: 0,
    total_invitee_deposits: 0,
    total_unlocked_commission: 0,
    total_pending_commission: 0,
  });
  const [loading, setLoading] = useState(true);

  // Selected Inviter Detail state
  const [selectedTgId, setSelectedTgId] = useState<string | null>(null);
  const [detail, setDetail] = useState<InviterDetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailLoadingMore, setDetailLoadingMore] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailTab>('commissions');
  const [commFilter, setCommFilter] = useState<CommFilter>('all');
  const [expandedUserIds, setExpandedUserIds] = useState<Record<string, boolean>>({});
  const [syncingCommissions, setSyncingCommissions] = useState(false);

  const listReqSeqRef = useRef(0);
  const detailReqSeqRef = useRef(0);

  // Inline quick settings inside detail view
  const [editRate, setEditRate] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  const showToast = (type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 3500);
  };

  const fetchInviters = useCallback(async (p: PeriodKey, qText = '', offset = 0, append = false) => {
    const reqSeq = ++listReqSeqRef.current;
    if (append && offset > 0) setLoadingMoreInviters(true);
    else setLoading(true);

    try {
      const params = new URLSearchParams({
        period: p,
        limit: '10',
        offset: String(Math.max(0, offset)),
      });
      if (qText.trim()) params.set('q', qText.trim());

      const res = await fetch(`${API_URL}/admin/inviters?${params.toString()}`, {
        headers: getAuthHeaders(true),
      });
      if (reqSeq !== listReqSeqRef.current) return;
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to load inviters');
      }
      const data = await res.json();
      if (reqSeq !== listReqSeqRef.current) return;

      const incoming: InviterSummaryItem[] = data.inviters || [];
      if (append && offset > 0) {
        setInviters((prev) => {
          const seen = new Set(prev.map((x) => x.telegram_id));
          const merged = [...prev];
          for (const it of incoming) {
            if (!seen.has(it.telegram_id)) {
              seen.add(it.telegram_id);
              merged.push(it);
            }
          }
          return merged;
        });
      } else {
        setInviters(incoming);
      }

      if (data.summary) setSummary(data.summary);
      setTotalInvitersMatching(Number(data.pagination?.total ?? incoming.length));
      setHasMoreInviters(Boolean(data.pagination?.hasMore));
    } catch (err: any) {
      if (reqSeq === listReqSeqRef.current) {
        showToast('error', err.message || 'Failed to load inviters');
      }
    } finally {
      if (reqSeq === listReqSeqRef.current) {
        setLoading(false);
        setLoadingMoreInviters(false);
      }
    }
  }, []);

  const fetchInviterDetail = useCallback(
    async (
      tgId: string,
      p: PeriodKey,
      opts?: { commOffset?: number; groupOffset?: number; invOffset?: number; wdOffset?: number; appendTab?: DetailTab }
    ) => {
      const reqSeq = ++detailReqSeqRef.current;
      const isAppend = Boolean(opts?.appendTab);
      if (isAppend) setDetailLoadingMore(true);
      else setDetailLoading(true);

      try {
        const params = new URLSearchParams({
          period: p,
          comm_limit: '10',
          comm_offset: String(opts?.commOffset ?? 0),
          group_limit: '15',
          group_offset: String(opts?.groupOffset ?? 0),
          inv_limit: '10',
          inv_offset: String(opts?.invOffset ?? 0),
          wd_limit: '10',
          wd_offset: String(opts?.wdOffset ?? 0),
        });

        const res = await fetch(`${API_URL}/admin/inviters/${tgId}?${params.toString()}`, {
          headers: getAuthHeaders(true),
        });
        if (reqSeq !== detailReqSeqRef.current) return;
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          throw new Error(d.error || 'Failed to load inviter details');
        }
        const data: InviterDetailData = await res.json();
        if (reqSeq !== detailReqSeqRef.current) return;

        if (isAppend) {
          setDetail((prev) => {
            if (!prev) return data;
            const mergeUnique = <T extends { id: string }>(oldList: T[], addList: T[]) => {
              const seen = new Set(oldList.map((i) => i.id));
              return [...oldList, ...addList.filter((i) => !seen.has(i.id))];
            };
            return {
              ...prev,
              stats: data.stats,
              counts: data.counts,
              pagination: {
                commissions_has_more:
                  opts?.appendTab === 'commissions'
                    ? Boolean(data.pagination?.commissions_has_more)
                    : Boolean(prev.pagination?.commissions_has_more),
                grouped_rewards_has_more:
                  opts?.appendTab === 'commissions'
                    ? Boolean(data.pagination?.grouped_rewards_has_more)
                    : Boolean(prev.pagination?.grouped_rewards_has_more),
                invited_has_more:
                  opts?.appendTab === 'invited'
                    ? Boolean(data.pagination?.invited_has_more)
                    : Boolean(prev.pagination?.invited_has_more),
                withdrawals_has_more:
                  opts?.appendTab === 'withdrawals'
                    ? Boolean(data.pagination?.withdrawals_has_more)
                    : Boolean(prev.pagination?.withdrawals_has_more),
              },
              grouped_rewards:
                opts?.appendTab === 'commissions'
                  ? mergeUnique(prev.grouped_rewards || [], data.grouped_rewards || [])
                  : prev.grouped_rewards,
              commissions:
                opts?.appendTab === 'commissions'
                  ? mergeUnique(prev.commissions, data.commissions)
                  : prev.commissions,
              invited_users:
                opts?.appendTab === 'invited'
                  ? mergeUnique(prev.invited_users, data.invited_users)
                  : prev.invited_users,
              recent_withdrawals:
                opts?.appendTab === 'withdrawals'
                  ? mergeUnique(prev.recent_withdrawals, data.recent_withdrawals)
                  : prev.recent_withdrawals,
            };
          });
        } else {
          setDetail(data);
          setEditRate(String(data.inviter.commission_rate ?? 10));
        }
      } catch (err: any) {
        if (reqSeq === detailReqSeqRef.current) {
          showToast('error', err.message || 'Failed to load details');
        }
      } finally {
        if (reqSeq === detailReqSeqRef.current) {
          setDetailLoading(false);
          setDetailLoadingMore(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchInviters(period, search, 0, false);
    }, search ? 240 : 0);
    return () => clearTimeout(timer);
  }, [fetchInviters, period, search]);

  useEffect(() => {
    if (selectedTgId) {
      fetchInviterDetail(selectedTgId, period);
    }
  }, [selectedTgId, period, fetchInviterDetail]);

  if (!user || user.role !== 'admin') {
    return <div className="p-10 text-center font-bold text-slate-600">Access Denied</div>;
  }

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {}
  };

  const handleSaveRate = async () => {
    if (!detail) return;
    const rateNum = Number(editRate);
    if (!Number.isFinite(rateNum) || rateNum < 0 || rateNum > 100) {
      showToast('error', 'Rate must be 0 - 100%');
      return;
    }
    setSavingSettings(true);
    try {
      const res = await fetch(`${API_URL}/admin/inviters/${detail.inviter.telegram_id}`, {
        method: 'PUT',
        headers: getAuthHeaders(true),
        body: JSON.stringify({ commission_rate: rateNum }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Update failed');
      showToast('success', `Rate updated to ${rateNum}%`);
      if (typeof WebApp !== 'undefined' && WebApp.HapticFeedback) {
        WebApp.HapticFeedback.notificationOccurred('success');
      }
      await Promise.all([
        fetchInviterDetail(detail.inviter.telegram_id, period),
        fetchInviters(period, search, 0, false),
      ]);
    } catch (err: any) {
      showToast('error', err.message || 'Failed to update rate');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleLock = async () => {
    if (!detail) return;
    const nextLocked = !detail.inviter.withdrawal_locked;
    setSavingSettings(true);
    try {
      const res = await fetch(`${API_URL}/admin/inviters/${detail.inviter.telegram_id}`, {
        method: 'PUT',
        headers: getAuthHeaders(true),
        body: JSON.stringify({ withdrawal_locked: nextLocked }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Update failed');
      showToast('success', nextLocked ? 'Withdrawals locked' : 'Withdrawals unlocked');
      await Promise.all([
        fetchInviterDetail(detail.inviter.telegram_id, period),
        fetchInviters(period, search, 0, false),
      ]);
    } catch (err: any) {
      showToast('error', err.message || 'Update failed');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSyncMissingCommissions = async () => {
    if (!detail || syncingCommissions) return;
    setSyncingCommissions(true);
    try {
      const res = await fetch(
        `${API_URL}/admin/inviters/${detail.inviter.telegram_id}/sync-commissions?period=${period}`,
        {
          method: 'POST',
          headers: getAuthHeaders(true),
        }
      );
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Sync failed');
      const syncInfo = d.sync || {};
      showToast(
        'success',
        syncInfo.syncedCount > 0
          ? `Synced ${syncInfo.syncedCount} deposit(s) (${fmtCompact(syncInfo.syncedAmount)} ETB) · Unlocked ${syncInfo.unlockedCount}`
          : 'All approved deposits are already synced'
      );
      setDetail(d);
      await fetchInviters(period, search, 0, false);
    } catch (err: any) {
      showToast('error', err.message || 'Failed to sync commissions');
    } finally {
      setSyncingCommissions(false);
    }
  };

  const filteredInviters = inviters;

  // ── DETAIL VIEW FOR SELECTED INVITER ─────────────────────────────────────────
  if (selectedTgId) {
    const groupedSource = detail?.grouped_rewards || [];
    const filteredGrouped = groupedSource.filter((g) => {
      if (commFilter === 'all') return true;
      if (commFilter === 'released') return g.unlocked_count > 0;
      return g.pending_count > 0;
    });
    const unlockedUsersCount = groupedSource.filter((g) => g.unlocked_count > 0).length;
    const pendingUsersCount = groupedSource.filter((g) => g.pending_count > 0).length;

    return (
      <div className="min-h-screen bg-slate-50 flex flex-col pb-12">
        {toast && (
          <div
            className={`fixed top-3 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-2xl shadow-lg border text-xs font-black flex items-center gap-2 max-w-[92vw] ${
              toast.type === 'success'
                ? 'bg-emerald-600 text-white border-emerald-400'
                : 'bg-rose-600 text-white border-rose-400'
            }`}
          >
            {toast.type === 'success' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
            <span className="truncate">{toast.msg}</span>
          </div>
        )}

        {/* Detail Header */}
        <div className="bg-white/95 backdrop-blur-md px-3.5 py-3 border-b border-slate-100 sticky top-0 z-20 flex items-center justify-between gap-2 shadow-2xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                setSelectedTgId(null);
                setDetail(null);
              }}
              className="w-9 h-9 rounded-2xl bg-slate-100 flex items-center justify-center text-slate-700 active:scale-95 transition-all shrink-0"
            >
              <ArrowLeft size={18} />
            </button>
            <div className="min-w-0">
              <h1 className="text-[15px] font-black text-slate-800 leading-tight truncate">
                {detail?.inviter.first_name || 'Inviter Analytics'}
              </h1>
              <p className="text-[10px] font-bold text-slate-400 truncate font-mono">
                ID: {selectedTgId}
                {detail?.inviter.username ? ` • @${detail.inviter.username}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => fetchInviterDetail(selectedTgId, period)}
            disabled={detailLoading}
            className="w-9 h-9 rounded-2xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700 active:scale-95 shrink-0"
          >
            <RefreshCw size={15} className={detailLoading ? 'animate-spin' : ''} />
          </button>
        </div>

        <div className="px-3 py-3 space-y-3 w-full max-w-md mx-auto">
          {/* Period Filter */}
          <div className="grid grid-cols-4 gap-1 bg-white p-1.5 rounded-2xl border border-slate-200 shadow-2xs">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setPeriod(opt.key)}
                className={`py-2 rounded-xl text-[11px] font-black transition-all ${
                  period === opt.key
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {detailLoading && !detail ? (
            <div className="bg-white rounded-3xl p-10 text-center border border-slate-100">
              <div className="w-7 h-7 border-3 border-teal-500 border-t-transparent rounded-full animate-spin mx-auto" />
              <p className="text-xs font-bold text-slate-400 mt-2">Loading inviter report...</p>
            </div>
          ) : detail ? (
            <>
              {/* Hero Inviter Card */}
              <div className="rounded-3xl bg-gradient-to-br from-slate-900 via-teal-950 to-emerald-950 p-4 text-white shadow-lg space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-teal-400 to-emerald-500 text-slate-950 font-black text-lg flex items-center justify-center shrink-0">
                      {(detail.inviter.first_name || 'I')[0].toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h2 className="text-sm font-black truncate">{detail.inviter.first_name}</h2>
                        <span className="px-2 py-0.5 rounded-full bg-teal-400/20 text-teal-300 border border-teal-400/30 text-[9px] font-black uppercase">
                          Inviter
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopy('tid', detail.inviter.telegram_id)}
                        className="mt-0.5 inline-flex items-center gap-1 text-[10.5px] font-mono text-slate-300 hover:text-white"
                      >
                        <span>ID: {detail.inviter.telegram_id}</span>
                        {copiedKey === 'tid' ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                      </button>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <p className="text-[9px] font-black text-teal-300 uppercase">Main Balance</p>
                    <p className="text-lg font-black leading-tight">
                      {fmtCompact(detail.inviter.main_balance)}{' '}
                      <span className="text-[10px] text-teal-300">ETB</span>
                    </p>
                  </div>
                </div>

                {/* Controls Bar: Rate + Lock Toggle + Copy Link */}
                <div className="grid grid-cols-12 gap-1.5 pt-2 border-t border-white/10">
                  <div className="col-span-5 flex items-center bg-white/10 rounded-xl px-2 py-1 gap-1">
                    <Percent size={12} className="text-amber-300 shrink-0" />
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      value={editRate}
                      onChange={(e) => setEditRate(e.target.value)}
                      className="w-full bg-transparent text-xs font-black text-white outline-none text-center"
                    />
                    <button
                      type="button"
                      onClick={handleSaveRate}
                      disabled={savingSettings}
                      className="px-2 py-1 rounded-lg bg-emerald-500 text-slate-950 text-[10px] font-black active:scale-95 shrink-0"
                    >
                      <Save size={11} />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleToggleLock}
                    disabled={savingSettings}
                    className={`col-span-4 rounded-xl px-2 py-1.5 text-[10px] font-black flex items-center justify-center gap-1 border active:scale-95 transition-all ${
                      detail.inviter.withdrawal_locked
                        ? 'bg-rose-500/20 text-rose-200 border-rose-400/40'
                        : 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                    }`}
                  >
                    {detail.inviter.withdrawal_locked ? <Lock size={11} /> : <Unlock size={11} />}
                    <span>{detail.inviter.withdrawal_locked ? 'Locked' : 'Withdraw ON'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCopy('link', detail.inviter.bot_invite_link)}
                    className="col-span-3 rounded-xl px-2 py-1.5 bg-white/10 hover:bg-white/20 text-white text-[10px] font-black flex items-center justify-center gap-1 active:scale-95"
                  >
                    {copiedKey === 'link' ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                    <span>Link</span>
                  </button>
                </div>
              </div>

              {/* 4 KPI Cards (Matches Inviter Dashboard Layout) */}
              <div className="grid grid-cols-2 gap-2">
                <div className="bg-white rounded-2xl p-3 border border-slate-200 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[9.5px] font-black text-slate-400 uppercase">Total Invited</span>
                    <Users size={14} className="text-indigo-500" />
                  </div>
                  <p className="text-xl font-black text-slate-900 mt-1">{detail.stats.total_invited}</p>
                  <p className="text-[10px] font-semibold text-slate-400">
                    {detail.stats.deposited_invited_count} depositors
                  </p>
                </div>

                <div className="bg-white rounded-2xl p-3 border border-slate-200 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[9.5px] font-black text-slate-400 uppercase">Total Deposits</span>
                    <TrendingUp size={14} className="text-sky-500" />
                  </div>
                  <p className="text-xl font-black text-slate-900 mt-1">
                    {fmtCompact(detail.stats.total_invitee_deposits)}{' '}
                    <span className="text-[10px] text-slate-400">ETB</span>
                  </p>
                  <p className="text-[10px] font-semibold text-slate-400">
                    {detail.stats.total_tracked_deposits !== undefined &&
                    detail.stats.total_tracked_deposits < detail.stats.total_invitee_deposits
                      ? `Tracked: ${fmtCompact(detail.stats.total_tracked_deposits)} ETB`
                      : 'Invitee approved'}
                  </p>
                </div>

                <div className="bg-white rounded-2xl p-3 border border-emerald-200 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[9.5px] font-black text-emerald-700 uppercase">
                      Unlocked ({detail.inviter.commission_rate}%)
                    </span>
                    <Coins size={14} className="text-emerald-600" />
                  </div>
                  <p className="text-xl font-black text-emerald-600 mt-1">
                    {fmtCompact(detail.stats.total_released_commission)}{' '}
                    <span className="text-[10px]">ETB</span>
                  </p>
                  <p className="text-[10px] font-semibold text-slate-400">
                    {detail.stats.released_count} paid to Main
                  </p>
                </div>

                <div className="bg-white rounded-2xl p-3 border border-amber-200 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[9.5px] font-black text-amber-700 uppercase">Pending Unlock</span>
                    <Clock size={14} className="text-amber-600" />
                  </div>
                  <p className="text-xl font-black text-amber-600 mt-1">
                    {fmtCompact(detail.stats.total_pending_commission)}{' '}
                    <span className="text-[10px]">ETB</span>
                  </p>
                  <p className="text-[10px] font-semibold text-slate-400">
                    {detail.stats.pending_count} awaiting 85% play
                  </p>
                </div>
              </div>

              {(detail.stats.untracked_deposits_count || 0) > 0 && (
                <div className="bg-amber-50 border border-amber-300/90 rounded-2xl p-3 flex items-center justify-between gap-2.5 shadow-2xs">
                  <div className="min-w-0">
                    <p className="text-[11px] font-black text-amber-900">
                      ⚠️ {fmtCompact(detail.stats.untracked_deposits_amount || 0)} ETB ({detail.stats.untracked_deposits_count} deposits) Untracked
                    </p>
                    <p className="text-[10px] font-semibold text-amber-700 leading-snug">
                      Approved deposits missing commission rows (e.g. before Inviter role). Sync & credit eligible play now.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleSyncMissingCommissions}
                    disabled={syncingCommissions}
                    className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-[10.5px] font-black shrink-0 active:scale-95 transition-all shadow-xs"
                  >
                    {syncingCommissions ? 'Syncing...' : 'Sync Now'}
                  </button>
                </div>
              )}

              {/* Detail Tabs */}
              <div className="grid grid-cols-3 gap-1 bg-white p-1.5 rounded-2xl border border-slate-200 shadow-2xs">
                <button
                  type="button"
                  onClick={() => setDetailTab('commissions')}
                  className={`py-2 rounded-xl text-[11px] font-black transition-all ${
                    detailTab === 'commissions'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-500'
                  }`}
                >
                  Rewards ({detail.counts?.grouped_rewards_total ?? groupedSource.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDetailTab('invited')}
                  className={`py-2 rounded-xl text-[11px] font-black transition-all ${
                    detailTab === 'invited'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-500'
                  }`}
                >
                  Invited ({detail.counts?.invited_total ?? detail.invited_users.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDetailTab('withdrawals')}
                  className={`py-2 rounded-xl text-[11px] font-black transition-all ${
                    detailTab === 'withdrawals'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-500'
                  }`}
                >
                  Payouts ({detail.counts?.withdrawals_total ?? detail.recent_withdrawals.length})
                </button>
              </div>

              {/* Tab 1: Per-User Grouped Commissions Breakdown */}
              {detailTab === 'commissions' && (
                <div className="space-y-2.5">
                  <div className="flex gap-1.5">
                    {(
                      [
                        { k: 'all', label: `All Users (${groupedSource.length})` },
                        { k: 'released', label: `Unlocked (${unlockedUsersCount})` },
                        { k: 'pending', label: `Pending (${pendingUsersCount})` },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.k}
                        type="button"
                        onClick={() => setCommFilter(f.k)}
                        className={`px-3 py-1.5 rounded-full text-[10.5px] font-black border transition-all ${
                          commFilter === f.k
                            ? 'bg-teal-600 text-white border-teal-600'
                            : 'bg-white text-slate-600 border-slate-200'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  {filteredGrouped.length === 0 ? (
                    <div className="bg-white rounded-3xl p-8 text-center border border-slate-200">
                      <Gift size={28} className="mx-auto text-slate-300 mb-1.5" />
                      <p className="text-xs font-black text-slate-500">No commission records in this period</p>
                    </div>
                  ) : (
                    filteredGrouped.map((g) => {
                      const hasPending = g.pending_count > 0;
                      const isExpanded = Boolean(expandedUserIds[g.invited_telegram_id]);
                      return (
                        <div
                          key={g.id}
                          className={`bg-white rounded-2xl p-3 border shadow-2xs space-y-2.5 ${
                            hasPending ? 'border-amber-200/90' : 'border-emerald-200/80'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="text-xs font-black text-slate-800 truncate">
                                  {g.invited_first_name}{' '}
                                  {g.invited_username ? (
                                    <span className="text-slate-400 font-semibold">@{g.invited_username}</span>
                                  ) : null}
                                </p>
                                <span className="px-1.5 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-200 text-[9px] font-black">
                                  {g.deposit_count}x Dep
                                </span>
                              </div>
                              <p className="text-[10px] text-slate-400 font-semibold mt-0.5">
                                Total Deposit: <b className="text-slate-700">{fmtCompact(g.total_deposited)} ETB</b> •{' '}
                                {fmtShortDate(g.latest_activity_at)}
                              </p>
                            </div>

                            <div className="text-right shrink-0">
                              <p className="text-xs font-black text-emerald-600">
                                +{fmtCompact(g.unlocked_commission)} ETB
                              </p>
                              {hasPending ? (
                                <span className="inline-block text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                                  +{fmtCompact(g.pending_commission)} Pending
                                </span>
                              ) : (
                                <span className="inline-block text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  All Unlocked
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="bg-slate-50 rounded-xl p-2 border border-slate-100 space-y-1">
                            <div className="flex justify-between text-[9.5px] font-bold text-slate-500">
                              <span>
                                Total Played: <b className="text-slate-700">{fmtCompact(g.total_wagered)}</b> / {fmtCompact(g.required_wager)} ETB (85%)
                              </span>
                              <span className={hasPending ? 'text-amber-600 font-black' : 'text-emerald-600 font-black'}>
                                {g.progress_percent}%
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-200 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${hasPending ? 'bg-amber-500' : 'bg-emerald-500'}`}
                                style={{ width: `${g.progress_percent}%` }}
                              />
                            </div>
                            {g.active_deposit && (
                              <p className="text-[9.5px] font-bold text-amber-700 pt-0.5">
                                ⏳ Current {fmtCompact(g.active_deposit.deposit_amount)} ETB deposit: needs {fmtCompact(g.active_deposit.remaining_wager)} ETB more play (+{fmtCompact(g.active_deposit.commission_amount)} ETB)
                              </p>
                            )}
                          </div>

                          {g.deposits.length > 0 && (
                            <div>
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedUserIds((prev) => ({
                                    ...prev,
                                    [g.invited_telegram_id]: !prev[g.invited_telegram_id],
                                  }))
                                }
                                className="text-[10px] font-black text-teal-700 flex items-center gap-1 active:opacity-70"
                              >
                                {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                                <span>
                                  {isExpanded
                                    ? 'Hide Deposit Breakdown'
                                    : `View ${g.deposits.length} Deposit${g.deposits.length > 1 ? 's' : ''} Breakdown`}
                                </span>
                              </button>

                              {isExpanded && (
                                <div className="mt-2 space-y-1.5 pt-2 border-t border-slate-100">
                                  {g.deposits.map((dep) => {
                                    const depUnlocked = dep.status === 'released';
                                    return (
                                      <div
                                        key={dep.id}
                                        className="flex items-center justify-between text-[10px] bg-slate-50 rounded-xl px-2.5 py-1.5 border border-slate-100"
                                      >
                                        <div>
                                          <p className="font-bold text-slate-700">
                                            {fmtCompact(dep.deposit_amount)} ETB{' '}
                                            <span className="text-slate-400 font-medium">
                                              • {fmtShortDate(dep.created_at)}
                                            </span>
                                          </p>
                                          <p className="text-[9px] text-slate-500">
                                            Played {fmtCompact(dep.wagered_amount)} / {fmtCompact(dep.required_wager)} ETB ({dep.progress_percent}%)
                                          </p>
                                        </div>
                                        <span
                                          className={`font-black px-2 py-0.5 rounded-full text-[9px] ${
                                            depUnlocked
                                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                              : 'bg-amber-50 text-amber-700 border border-amber-200'
                                          }`}
                                        >
                                          +{fmtCompact(dep.commission_amount)} ETB {depUnlocked ? '✓' : '⏳'}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}

                  {detail.pagination?.grouped_rewards_has_more && (
                    <button
                      type="button"
                      disabled={detailLoadingMore}
                      onClick={() =>
                        fetchInviterDetail(selectedTgId, period, {
                          groupOffset: groupedSource.length,
                          appendTab: 'commissions',
                        })
                      }
                      className="w-full py-2.5 rounded-2xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-xs active:scale-[0.98]"
                    >
                      <Plus size={14} />
                      <span>
                        {detailLoadingMore
                          ? 'Loading next users...'
                          : `Load Next 15 Users (${Math.max(0, (detail.counts?.grouped_rewards_total ?? groupedSource.length) - groupedSource.length)} left)`}
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* Tab 2: Invited Users */}
              {detailTab === 'invited' && (
                <div className="space-y-2">
                  {detail.invited_users.length === 0 ? (
                    <div className="bg-white rounded-3xl p-8 text-center border border-slate-200">
                      <Users size={28} className="mx-auto text-slate-300 mb-1.5" />
                      <p className="text-xs font-black text-slate-500">No invited users in this period</p>
                    </div>
                  ) : (
                    detail.invited_users.map((u) => (
                      <div
                        key={u.id}
                        className="bg-white rounded-2xl p-3 border border-slate-200/90 shadow-2xs space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-black text-slate-800 truncate">
                              {u.first_name}{' '}
                              {u.username ? <span className="text-slate-400 font-semibold">@{u.username}</span> : null}
                            </p>
                            <p className="text-[10px] font-mono text-slate-400">
                              ID: {u.telegram_id} • {fmtShortDate(u.joined_at)}
                            </p>
                          </div>
                          <span className="text-[10px] font-black bg-sky-50 text-sky-700 border border-sky-200 px-2 py-0.5 rounded-lg shrink-0">
                            {u.deposit_count}x Dep
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5 text-center bg-slate-50 rounded-xl p-2 border border-slate-100">
                          <div>
                            <p className="text-[9px] font-bold text-slate-400 uppercase">Deposited</p>
                            <p className="text-xs font-black text-slate-800">{fmtCompact(u.total_deposited)} ETB</p>
                          </div>
                          <div>
                            <p className="text-[9px] font-bold text-emerald-600 uppercase">Unlocked</p>
                            <p className="text-xs font-black text-emerald-600">
                              +{fmtCompact(u.unlocked_commission)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[9px] font-bold text-amber-600 uppercase">Pending</p>
                            <p className="text-xs font-black text-amber-600">
                              +{fmtCompact(u.pending_commission)}
                            </p>
                          </div>
                        </div>
                      </div>
                    ))
                  )}

                  {detail.pagination?.invited_has_more && (
                    <button
                      type="button"
                      disabled={detailLoadingMore}
                      onClick={() =>
                        fetchInviterDetail(selectedTgId, period, {
                          invOffset: detail.invited_users.length,
                          appendTab: 'invited',
                        })
                      }
                      className="w-full py-2.5 rounded-2xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-xs active:scale-[0.98]"
                    >
                      <Plus size={14} />
                      <span>
                        {detailLoadingMore
                          ? 'Loading next 10...'
                          : `Load Next 10 Invited (${Math.max(0, (detail.counts?.invited_total ?? detail.invited_users.length) - detail.invited_users.length)} left)`}
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* Tab 3: Inviter Withdrawals */}
              {detailTab === 'withdrawals' && (
                <div className="space-y-2">
                  {detail.recent_withdrawals.length === 0 ? (
                    <div className="bg-white rounded-3xl p-8 text-center border border-slate-200">
                      <Wallet size={28} className="mx-auto text-slate-300 mb-1.5" />
                      <p className="text-xs font-black text-slate-500">No withdrawals yet</p>
                    </div>
                  ) : (
                    detail.recent_withdrawals.map((w) => (
                      <div
                        key={w.id}
                        className="bg-white rounded-2xl p-3 border border-slate-200/90 shadow-2xs flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <ArrowUpRight size={13} className="text-rose-500 shrink-0" />
                            <p className="text-xs font-black text-slate-800">
                              {w.amount} ETB
                              {w.net_amount !== undefined && w.net_amount !== null ? (
                                <span className="text-[10px] text-slate-400 font-semibold">
                                  {' '}
                                  (Net: {w.net_amount} ETB)
                                </span>
                              ) : null}
                            </p>
                          </div>
                          <p className="text-[10px] text-slate-400 truncate mt-0.5">
                            {w.withdrawal_methods?.type?.toUpperCase() || 'Bank'} • {w.account_name || w.account_number || ''} •{' '}
                            {fmtShortDate(w.created_at)}
                          </p>
                        </div>

                        <span
                          className={`text-[9.5px] font-black uppercase px-2 py-0.5 rounded-full border shrink-0 ${
                            w.status === 'approved'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : w.status === 'rejected'
                              ? 'bg-rose-50 text-rose-600 border-rose-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {w.status}
                        </span>
                      </div>
                    ))
                  )}

                  {detail.pagination?.withdrawals_has_more && (
                    <button
                      type="button"
                      disabled={detailLoadingMore}
                      onClick={() =>
                        fetchInviterDetail(selectedTgId, period, {
                          wdOffset: detail.recent_withdrawals.length,
                          appendTab: 'withdrawals',
                        })
                      }
                      className="w-full py-2.5 rounded-2xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-xs active:scale-[0.98]"
                    >
                      <Plus size={14} />
                      <span>
                        {detailLoadingMore
                          ? 'Loading next 10...'
                          : `Load Next 10 Payouts (${Math.max(0, (detail.counts?.withdrawals_total ?? detail.recent_withdrawals.length) - detail.recent_withdrawals.length)} left)`}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    );
  }

  // ── INVITERS DIRECTORY & OVERVIEW LIST ───────────────────────────────────────
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col pb-12">
      {toast && (
        <div
          className={`fixed top-3 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-2xl shadow-lg border text-xs font-black flex items-center gap-2 max-w-[92vw] ${
            toast.type === 'success'
              ? 'bg-emerald-600 text-white border-emerald-400'
              : 'bg-rose-600 text-white border-rose-400'
          }`}
        >
          {toast.type === 'success' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
          <span className="truncate">{toast.msg}</span>
        </div>
      )}

      {/* Header */}
      <div className="bg-white/95 backdrop-blur-md px-3.5 py-3 border-b border-slate-100 sticky top-0 z-20 flex items-center justify-between gap-2 shadow-2xs">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            to="/admin"
            className="w-9 h-9 rounded-2xl bg-slate-100 flex items-center justify-center text-slate-700 active:scale-95 transition-all shrink-0"
          >
            <ArrowLeft size={18} />
          </Link>
          <div className="min-w-0">
            <h1 className="text-[15px] font-black text-slate-800 leading-tight truncate flex items-center gap-1.5">
              <span>Inviters</span>
              <Award size={15} className="text-teal-600" />
            </h1>
            <p className="text-[10px] font-semibold text-slate-400 truncate">
              Tap any inviter to view invited players, deposits & rewards
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => fetchInviters(period, search, 0, false)}
          disabled={loading}
          className="w-9 h-9 rounded-2xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700 active:scale-95 transition-all shrink-0"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      <div className="px-3 py-3 space-y-3 w-full max-w-md mx-auto">
        {/* Global KPI 2x2 Strip */}
        <div className="grid grid-cols-2 gap-2">
          <div className="bg-white rounded-2xl p-3 border border-teal-100 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-[9.5px] font-black text-slate-400 uppercase">Active Inviters</span>
              <Users size={13} className="text-teal-600" />
            </div>
            <p className="text-xl font-black text-slate-900 mt-0.5">{summary.total_inviters}</p>
            <p className="text-[10px] font-semibold text-slate-400">
              {summary.total_invited} invited ({summary.total_depositors} dep)
            </p>
          </div>

          <div className="bg-white rounded-2xl p-3 border border-sky-100 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-[9.5px] font-black text-slate-400 uppercase">Invitee Deposits</span>
              <TrendingUp size={13} className="text-sky-600" />
            </div>
            <p className="text-xl font-black text-sky-700 mt-0.5">
              {fmtCompact(summary.total_invitee_deposits)}{' '}
              <span className="text-[10px] text-slate-400">ETB</span>
            </p>
            <p className="text-[10px] font-semibold text-slate-400">Approved deposits</p>
          </div>

          <div className="bg-white rounded-2xl p-3 border border-emerald-100 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-[9.5px] font-black text-emerald-700 uppercase">Unlocked Reward</span>
              <Coins size={13} className="text-emerald-600" />
            </div>
            <p className="text-xl font-black text-emerald-600 mt-0.5">
              {fmtCompact(summary.total_unlocked_commission)} <span className="text-[10px]">ETB</span>
            </p>
            <p className="text-[10px] font-semibold text-slate-400">Paid to Main Balance</p>
          </div>

          <div className="bg-white rounded-2xl p-3 border border-amber-100 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-[9.5px] font-black text-amber-700 uppercase">Pending Reward</span>
              <Clock size={13} className="text-amber-600" />
            </div>
            <p className="text-xl font-black text-amber-600 mt-0.5">
              {fmtCompact(summary.total_pending_commission)} <span className="text-[10px]">ETB</span>
            </p>
            <p className="text-[10px] font-semibold text-slate-400">Awaiting 85% play</p>
          </div>
        </div>

        {/* Period Filter */}
        <div className="grid grid-cols-4 gap-1 bg-white p-1.5 rounded-2xl border border-slate-200 shadow-2xs">
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setPeriod(opt.key)}
              className={`py-2 rounded-xl text-[11px] font-black transition-all ${
                period === opt.key
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search inviter name, @username, or Telegram ID..."
            className="w-full pl-9 pr-9 py-2.5 rounded-2xl border border-slate-200 focus:border-teal-500 outline-none bg-white text-xs font-bold text-slate-800 shadow-2xs"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X size={14} />
            </button>
          )}
        </div>

        {/* Inviters List */}
        {loading && inviters.length === 0 ? (
          <div className="bg-white rounded-3xl p-10 text-center border border-slate-200">
            <div className="w-7 h-7 border-3 border-teal-500 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-xs font-bold text-slate-400 mt-2">Loading inviters...</p>
          </div>
        ) : filteredInviters.length === 0 ? (
          <div className="bg-white rounded-3xl p-8 text-center border border-slate-200 space-y-2">
            <Users size={30} className="mx-auto text-slate-300" />
            <p className="text-xs font-black text-slate-600">
              {inviters.length === 0 ? 'No Inviters Found Yet' : 'No matching inviters'}
            </p>
            <p className="text-[10.5px] text-slate-400">
              Assign users to the <b>Inviter</b> role inside Admin &rarr; Users to track them here.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredInviters.map((inv, idx) => (
              <button
                key={inv.id}
                type="button"
                onClick={() => {
                  setDetailTab('commissions');
                  setCommFilter('all');
                  setSelectedTgId(inv.telegram_id);
                }}
                className="w-full text-left bg-white rounded-3xl p-3.5 border border-slate-200/90 hover:border-teal-300 shadow-2xs active:scale-[0.99] transition-all space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="relative w-10 h-10 rounded-2xl bg-gradient-to-br from-teal-500 to-emerald-600 text-white font-black text-sm flex items-center justify-center shrink-0">
                      {(inv.first_name || 'I')[0].toUpperCase()}
                      <span className="absolute -top-1 -left-1 w-4 h-4 rounded-full bg-slate-900 text-white text-[8.5px] font-black flex items-center justify-center border border-white">
                        {idx + 1}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-black text-slate-800 truncate">{inv.first_name}</span>
                        {inv.username && (
                          <span className="text-[10px] font-bold text-slate-400">@{inv.username}</span>
                        )}
                        {inv.withdrawal_locked && (
                          <Lock size={11} className="text-rose-500 shrink-0" />
                        )}
                      </div>
                      <p className="text-[10px] font-mono font-bold text-slate-400 mt-0.5">
                        ID: {inv.telegram_id} • {inv.commission_rate}% Rate • Bal: {fmtCompact(inv.main_balance)} ETB
                      </p>
                    </div>
                  </div>

                  <div className="w-7 h-7 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center shrink-0">
                    <ChevronRight size={15} />
                  </div>
                </div>

                {/* Inline Inviter Metrics Row */}
                <div className="grid grid-cols-3 gap-1.5 bg-slate-50 rounded-2xl p-2 border border-slate-100 text-center">
                  <div>
                    <p className="text-[9px] font-black text-slate-400 uppercase">Invited</p>
                    <p className="text-xs font-black text-slate-800">
                      {inv.total_invited}
                      <span className="text-[9px] text-slate-400 font-bold"> ({inv.deposited_invited_count} dep)</span>
                    </p>
                  </div>
                  <div>
                    <p className="text-[9px] font-black text-slate-400 uppercase">Total Dep</p>
                    <p className="text-xs font-black text-sky-700">
                      {fmtCompact(inv.total_invitee_deposits)} ETB
                    </p>
                  </div>
                  <div>
                    <p className="text-[9px] font-black text-emerald-600 uppercase">Reward</p>
                    <p className="text-xs font-black text-emerald-600">
                      +{fmtCompact(inv.total_released_commission)} ETB
                    </p>
                  </div>
                </div>
              </button>
            ))}

            {hasMoreInviters && (
              <button
                type="button"
                disabled={loadingMoreInviters}
                onClick={() => fetchInviters(period, search, inviters.length, true)}
                className="w-full py-3 rounded-2xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white text-xs font-black flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-all"
              >
                <Plus size={14} />
                <span>
                  {loadingMoreInviters
                    ? 'Loading next 10 inviters...'
                    : `Load Next 10 (${Math.max(0, totalInvitersMatching - inviters.length)} remaining)`}
                </span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
