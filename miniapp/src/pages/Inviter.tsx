import { useEffect, useState, useMemo, useCallback } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import { QRCodeCanvas } from 'qrcode.react';
import {
  Gift,
  Users,
  Wallet,
  ArrowUpFromLine,
  History,
  Copy,
  Check,
  Share2,
  RefreshCw,
  Headphones,
  TrendingUp,
  Clock,
  CheckCircle2,
  Search,
  Sparkles,
  ShieldCheck,
  Link2,
  Send,
  Coins,
  Building2,
} from 'lucide-react';
import { useGameStore } from '../store/gameStore';

const API_URL = import.meta.env.VITE_API_URL || '/api';
const HDASE_OFFICIAL_ROOM_ID = 'd7c9114a-e112-426f-8f9b-13c00050279c';

interface CommissionRecord {
  id: string;
  deposit_id: string;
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
  status: 'pending' | 'released' | 'cancelled';
  created_at: string;
  released_at: string | null;
}

interface InvitedUserRecord {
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
}

interface InviterDashboardResponse {
  inviter: {
    id: string;
    telegram_id: string;
    first_name: string;
    username: string | null;
    main_balance: number;
    bonus_balance: number;
    commission_rate: number;
    official_room_id: string;
    bot_invite_link: string;
  };
  stats: {
    total_invited: number;
    deposited_invited_count: number;
    total_invitee_deposits: number;
    total_released_commission: number;
    total_pending_commission: number;
    released_count: number;
    pending_count: number;
  };
  commissions: CommissionRecord[];
  invited_users: InvitedUserRecord[];
  recent_withdrawals: Array<{
    id: string;
    amount: number;
    net_amount?: number;
    status: string;
    created_at: string;
    withdrawal_methods?: { type?: string };
  }>;
}

function fmtEtb(val: number | undefined | null): string {
  const num = Number(val || 0);
  return num.toLocaleString('en-US', {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function fmtDate(iso?: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getAuthHeaders(): Record<string, string> {
  const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
  const pwaToken =
    typeof window !== 'undefined'
      ? localStorage.getItem('hdase_pwa_token') || localStorage.getItem('pwa_token')
      : null;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (initData) headers['x-telegram-init-data'] = initData;
  if (pwaToken) {
    headers['x-pwa-token'] = pwaToken;
    headers['x-pwa-auth'] = pwaToken;
    headers['Authorization'] = `Bearer ${pwaToken}`;
  }
  return headers;
}

export default function Inviter() {
  const { user, fetchUser } = useGameStore();
  const navigate = useNavigate();

  const [data, setData] = useState<InviterDashboardResponse | null>(() => {
    try {
      const raw = localStorage.getItem('hdase_inviter_cache');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(!data);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<'commissions' | 'users' | 'share'>('commissions');
  const [commFilter, setCommFilter] = useState<'all' | 'released' | 'pending'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedBot, setCopiedBot] = useState(false);
  const [copiedWeb, setCopiedWeb] = useState(false);

  const loadDashboard = useCallback(async (isSilent = false) => {
    if (!isSilent && !data) setLoading(true);
    setRefreshing(true);
    try {
      const res = await fetch(`${API_URL}/inviter/dashboard`, { headers: getAuthHeaders() });
      if (res.ok) {
        const json: InviterDashboardResponse = await res.json();
        setData(json);
        try {
          localStorage.setItem('hdase_inviter_cache', JSON.stringify(json));
        } catch {}
      }
    } catch (err) {
      console.error('Failed to load inviter dashboard:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  // Role guard: only 'inviter' (or 'admin' previewing) may stay on /inviter
  if (user && user.role !== 'inviter' && user.role !== 'admin') {
    return <Navigate to="/" replace />;
  }

  const botUsername = import.meta.env.VITE_BOT_USERNAME || 'hdasebingo_bot';
  const tgId = data?.inviter?.telegram_id || user?.telegram_id || '';
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://hdasebingo-44kc.vercel.app';
  const botInviteLink =
    data?.inviter?.bot_invite_link ||
    `https://t.me/${botUsername}?start=ref_${tgId}_room_${HDASE_OFFICIAL_ROOM_ID}`;
  const webInviteLink = `${origin}/join?room=${HDASE_OFFICIAL_ROOM_ID}&ref=${tgId}`;

  const commissionRate = data?.inviter?.commission_rate ?? Number(user?.inviter_commission_rate ?? 10);
  const mainBalance = Number(user?.main_balance ?? data?.inviter?.main_balance ?? 0);
  const stats = data?.stats || {
    total_invited: 0,
    deposited_invited_count: 0,
    total_invitee_deposits: 0,
    total_released_commission: 0,
    total_pending_commission: 0,
    released_count: 0,
    pending_count: 0,
  };

  const filteredCommissions = useMemo(() => {
    const list = data?.commissions || [];
    if (commFilter === 'all') return list;
    return list.filter(c => c.status === commFilter);
  }, [data?.commissions, commFilter]);

  const filteredUsers = useMemo(() => {
    const list = data?.invited_users || [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      u =>
        u.first_name?.toLowerCase().includes(q) ||
        (u.username || '').toLowerCase().includes(q) ||
        u.telegram_id.includes(q)
    );
  }, [data?.invited_users, searchQuery]);

  const handleCopy = async (text: string, which: 'bot' | 'web') => {
    try {
      await navigator.clipboard.writeText(text);
      if (typeof WebApp !== 'undefined' && WebApp.HapticFeedback) {
        WebApp.HapticFeedback.notificationOccurred('success');
      }
      if (which === 'bot') {
        setCopiedBot(true);
        setTimeout(() => setCopiedBot(false), 2000);
      } else {
        setCopiedWeb(true);
        setTimeout(() => setCopiedWeb(false), 2000);
      }
    } catch {}
  };

  const handleTelegramShare = () => {
    const shareText = `🎉 Join Official HDASE BINGO & win live every round!`;
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(botInviteLink)}&text=${encodeURIComponent(shareText)}`;
    if (typeof WebApp !== 'undefined' && WebApp.openTelegramLink) {
      WebApp.openTelegramLink(shareUrl);
    } else {
      window.open(shareUrl, '_blank');
    }
  };

  const handleRefreshAll = () => {
    fetchUser();
    loadDashboard(true);
  };

  if (loading && !data) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 space-y-3">
        <div className="w-10 h-10 border-4 border-teal-500 border-t-transparent rounded-full animate-spin" />
        <p className="text-xs font-black text-slate-500 uppercase tracking-wider">Loading Inviter Portal...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-10">
      {/* ─── TOP HEADER ─── */}
      <div className="bg-gradient-to-br from-slate-900 via-teal-950 to-emerald-950 text-white px-4 pt-5 pb-6 rounded-b-3xl shadow-lg">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-teal-400 to-emerald-500 flex items-center justify-center font-black text-lg text-slate-950 shadow-md shrink-0">
              {(user?.first_name || data?.inviter?.first_name || 'I').charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h1 className="font-black text-base tracking-tight truncate">
                  {user?.first_name || data?.inviter?.first_name || 'Inviter'}
                </h1>
                <span className="px-2 py-0.5 rounded-full bg-teal-400/20 border border-teal-300/30 text-teal-200 text-[9px] font-black uppercase tracking-wider">
                  Inviter
                </span>
              </div>
              <div className="flex items-center gap-2 mt-0.5 text-[11px] text-teal-200/80 font-semibold">
                <span className="flex items-center gap-1">
                  <Sparkles size={11} className="text-amber-300" />
                  {commissionRate}% Per Deposit
                </span>
                <span>•</span>
                <span className="flex items-center gap-1 truncate">
                  <Building2 size={11} className="text-emerald-300" />
                  Official HDASE Room
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleRefreshAll}
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-all active:scale-95 cursor-pointer"
              title="Refresh"
            >
              <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={() => navigate('/support')}
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-all active:scale-95 cursor-pointer"
              title="Support"
            >
              <Headphones size={16} />
            </button>
          </div>
        </div>

        {/* ─── MAIN BALANCE & WITHDRAW CARD ─── */}
        <div className="bg-white/10 backdrop-blur-md border border-white/15 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-teal-200/80 flex items-center gap-1">
                <Wallet size={11} />
                Withdrawable Main Balance
              </p>
              <p className="text-3xl font-black tracking-tight text-white mt-0.5">
                {fmtEtb(mainBalance)} <span className="text-sm font-bold text-teal-300">ETB</span>
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => navigate('/withdraw-history')}
                className="px-2.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
              >
                <History size={13} />
                <span>History</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('/withdraw')}
                className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-400 hover:from-emerald-300 hover:to-teal-300 text-slate-950 text-xs font-black flex items-center gap-1.5 shadow-md active:scale-95 transition-all cursor-pointer"
              >
                <ArrowUpFromLine size={14} />
                <span>Withdraw</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/10">
            <div className="bg-black/20 rounded-xl px-3 py-2">
              <p className="text-[9.5px] font-bold text-amber-200/80 uppercase">Pending Unlock (85% Play)</p>
              <p className="text-sm font-black text-amber-300">{fmtEtb(stats.total_pending_commission)} ETB</p>
            </div>
            <div className="bg-black/20 rounded-xl px-3 py-2">
              <p className="text-[9.5px] font-bold text-emerald-200/80 uppercase">Total Released Earned</p>
              <p className="text-sm font-black text-emerald-300">{fmtEtb(stats.total_released_commission)} ETB</p>
            </div>
          </div>
        </div>
      </div>

      {/* ─── MAIN CONTENT ─── */}
      <div className="px-4 -mt-3 space-y-4">
        {/* 4 KPI Summary Cards */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Total Invited</span>
              <div className="w-7 h-7 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <Users size={14} />
              </div>
            </div>
            <p className="text-2xl font-black text-slate-800">{stats.total_invited}</p>
            <p className="text-[10px] font-semibold text-slate-400 mt-0.5">
              {stats.deposited_invited_count} active depositor{stats.deposited_invited_count === 1 ? '' : 's'}
            </p>
          </div>

          <div className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Total Deposits</span>
              <div className="w-7 h-7 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                <TrendingUp size={14} />
              </div>
            </div>
            <p className="text-2xl font-black text-slate-800">{fmtEtb(stats.total_invitee_deposits)}</p>
            <p className="text-[10px] font-semibold text-slate-400 mt-0.5">ETB deposited by invitees</p>
          </div>

          <div className="bg-white rounded-2xl p-3.5 border border-emerald-200/80 shadow-xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] font-black text-emerald-600 uppercase tracking-wider">Unlocked ({commissionRate}%)</span>
              <div className="w-7 h-7 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <Coins size={14} />
              </div>
            </div>
            <p className="text-2xl font-black text-emerald-700">{fmtEtb(stats.total_released_commission)}</p>
            <p className="text-[10px] font-semibold text-emerald-600/80 mt-0.5">
              {stats.released_count} deposit{stats.released_count === 1 ? '' : 's'} paid to Main
            </p>
          </div>

          <div className="bg-white rounded-2xl p-3.5 border border-amber-200/80 shadow-xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] font-black text-amber-600 uppercase tracking-wider">Pending Unlock</span>
              <div className="w-7 h-7 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                <Clock size={14} />
              </div>
            </div>
            <p className="text-2xl font-black text-amber-700">{fmtEtb(stats.total_pending_commission)}</p>
            <p className="text-[10px] font-semibold text-amber-600/80 mt-0.5">
              {stats.pending_count} awaiting 85% cartela play
            </p>
          </div>
        </div>

        {/* Playthrough Rule Banner */}
        <div className="p-3 rounded-2xl bg-teal-50 border border-teal-200/80 flex items-start gap-2.5 text-[11px] text-teal-950">
          <ShieldCheck size={16} className="text-teal-600 shrink-0 mt-0.5" />
          <p className="leading-relaxed font-medium">
            <b>{commissionRate}% Per Deposit Rule:</b> Users joining from your link open the <b>Official HDASE BINGO Room</b>. When an invited player deposits and plays at least <b>85%</b> of that deposit amount in cartelas, your <b>{commissionRate}% commission</b> unlocks automatically into your <b>Main Balance</b> for withdrawal.
          </p>
        </div>

        {/* ─── TAB NAVIGATION ─── */}
        <div className="bg-white p-1.5 rounded-2xl border border-slate-200 grid grid-cols-3 gap-1 shadow-2xs">
          <button
            type="button"
            onClick={() => setActiveTab('commissions')}
            className={`py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
              activeTab === 'commissions'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            💰 Commissions
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('users')}
            className={`py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
              activeTab === 'users'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            👥 Invited ({stats.total_invited})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('share')}
            className={`py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
              activeTab === 'share'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            🔗 Invite Link
          </button>
        </div>

        {/* ─── TAB 1: PER-DEPOSIT COMMISSIONS ─── */}
        {activeTab === 'commissions' && (
          <div className="space-y-3">
            <div className="flex items-center gap-1.5">
              {(['all', 'released', 'pending'] as const).map(f => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setCommFilter(f)}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-black border transition-all cursor-pointer ${
                    commFilter === f
                      ? 'bg-teal-600 text-white border-teal-600 shadow-2xs'
                      : 'bg-white text-slate-600 border-slate-200'
                  }`}
                >
                  {f === 'all'
                    ? `All (${data?.commissions?.length || 0})`
                    : f === 'released'
                      ? `Unlocked ✓ (${stats.released_count})`
                      : `Pending ⏳ (${stats.pending_count})`}
                </button>
              ))}
            </div>

            {filteredCommissions.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
                <Gift size={28} className="text-slate-300 mx-auto" />
                <p className="text-xs font-black text-slate-600">No deposit commissions tracked yet</p>
                <p className="text-[11px] text-slate-400">
                  Share your link from the Invite Link tab to start earning {commissionRate}% on every deposit!
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredCommissions.map(c => {
                  const isUnlocked = c.status === 'released';
                  return (
                    <div
                      key={c.id}
                      className={`bg-white rounded-2xl p-3.5 border shadow-2xs space-y-2.5 ${
                        isUnlocked ? 'border-emerald-200/80' : 'border-amber-200/80'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-black text-xs text-slate-800 truncate">
                              {c.invited_first_name}
                            </span>
                            {c.invited_username && (
                              <span className="text-[10px] font-semibold text-slate-400 truncate">
                                @{c.invited_username}
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-slate-400 font-medium mt-0.5">
                            Deposit: <b className="text-slate-600">{fmtEtb(c.deposit_amount)} ETB</b> • {fmtDate(c.created_at)}
                          </p>
                        </div>

                        <div className="text-right shrink-0">
                          <span
                            className={`text-sm font-black block ${
                              isUnlocked ? 'text-emerald-600' : 'text-amber-600'
                            }`}
                          >
                            +{fmtEtb(c.commission_amount)} ETB
                          </span>
                          <span className="text-[9.5px] font-bold text-slate-400">
                            {c.commission_rate}% reward
                          </span>
                        </div>
                      </div>

                      {/* 85% Playthrough Progress Bar */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-bold">
                          <span className="text-slate-500">
                            Cartela Play: <b className="text-slate-700">{fmtEtb(c.wagered_amount)}</b> / {fmtEtb(c.required_wager)} ETB (85%)
                          </span>
                          <span className={isUnlocked ? 'text-emerald-600 font-black' : 'text-amber-600 font-black'}>
                            {c.progress_percent}%
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              isUnlocked ? 'bg-emerald-500' : 'bg-amber-400'
                            }`}
                            style={{ width: `${Math.min(100, c.progress_percent)}%` }}
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-0.5">
                        {isUnlocked ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                            <CheckCircle2 size={11} />
                            Unlocked to Main Balance {c.released_at ? `• ${fmtDate(c.released_at)}` : ''}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-black text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                            <Clock size={11} />
                            Needs {fmtEtb(c.remaining_wager)} ETB more play to unlock
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ─── TAB 2: INVITED USERS ─── */}
        {activeTab === 'users' && (
          <div className="space-y-3">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search invited players by name, @username, or ID..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-xl pl-8 pr-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-teal-500"
              />
            </div>

            {filteredUsers.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
                <Users size={28} className="text-slate-300 mx-auto" />
                <p className="text-xs font-black text-slate-600">
                  {searchQuery ? 'No matching invited players' : 'No invited players yet'}
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {filteredUsers.map(u => (
                  <div
                    key={u.id}
                    className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-2xs flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-10 h-10 rounded-full bg-teal-500 text-white font-black text-sm flex items-center justify-center shrink-0">
                        {(u.first_name || u.username || '?').charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="font-black text-xs text-slate-800 truncate">{u.first_name}</p>
                        <p className="text-[10px] text-slate-400 font-medium truncate">
                          {u.username ? `@${u.username} • ` : ''}ID {u.telegram_id}
                        </p>
                        <p className="text-[10px] font-bold text-slate-500 mt-0.5">
                          Deposits: <span className="text-blue-600">{fmtEtb(u.total_deposited)} ETB</span> ({u.deposit_count}x)
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-xs font-black text-emerald-600">+{fmtEtb(u.unlocked_commission)} ETB</p>
                      {u.pending_commission > 0 && (
                        <p className="text-[10px] font-bold text-amber-600">
                          ⏳ {fmtEtb(u.pending_commission)} ETB pending
                        </p>
                      )}
                      <p className="text-[9.5px] text-slate-400 mt-0.5">
                        Played: {fmtEtb(u.total_wagered)} ETB
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ─── TAB 3: INVITE LINK & QR ─── */}
        {activeTab === 'share' && (
          <div className="space-y-3">
            {/* Telegram Bot Start Link */}
            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Send size={14} className="text-sky-600" />
                  <h3 className="text-xs font-black text-slate-800">Telegram Bot Invite Link</h3>
                </div>
                <span className="text-[9.5px] font-black px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200">
                  Official HDASE Room
                </span>
              </div>
              <p className="text-[10.5px] text-slate-500 font-medium">
                Anyone who starts the Telegram bot with this link automatically opens the Official HDASE Room and earns you {commissionRate}% on every deposit (unlocked at 85% cartela play).
              </p>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] font-mono text-slate-700 break-all">
                {botInviteLink}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy(botInviteLink, 'bot')}
                  className="py-2.5 rounded-xl bg-slate-900 text-white text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                >
                  {copiedBot ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                  <span>{copiedBot ? 'Copied!' : 'Copy Bot Link'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleTelegramShare}
                  className="py-2.5 rounded-xl bg-sky-600 text-white text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                >
                  <Share2 size={14} />
                  <span>Share in Telegram</span>
                </button>
              </div>
            </div>

            {/* Web / App Link */}
            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs space-y-2.5">
              <div className="flex items-center gap-1.5">
                <Link2 size={14} className="text-indigo-600" />
                <h3 className="text-xs font-black text-slate-800">Direct Web / App Join Link</h3>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] font-mono text-slate-700 break-all">
                {webInviteLink}
              </div>
              <button
                type="button"
                onClick={() => handleCopy(webInviteLink, 'web')}
                className="w-full py-2.5 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
              >
                {copiedWeb ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                <span>{copiedWeb ? 'Web Link Copied!' : 'Copy Direct Web Link'}</span>
              </button>
            </div>

            {/* Scannable QR Code */}
            <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs flex flex-col items-center text-center space-y-3">
              <span className="text-xs font-black text-slate-800">Your Official Inviter QR Code</span>
              <div className="p-3 bg-white rounded-2xl border-2 border-teal-200 shadow-sm">
                <QRCodeCanvas value={botInviteLink} size={180} level="M" includeMargin={false} />
              </div>
              <p className="text-[10.5px] text-slate-500 font-medium max-w-xs">
                Players scanning this QR code start HDASE BINGO linked directly to your Inviter account.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
