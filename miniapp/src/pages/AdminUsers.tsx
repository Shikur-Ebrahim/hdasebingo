import { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Search, RefreshCw, Users, ChevronRight, X, Wallet, Gift, ArrowDownCircle, ArrowUpCircle, Shield, UserCheck, AlertCircle, CheckCircle2, Minus, Plus, KeyRound, Eye, EyeOff, Phone, PhoneOff } from 'lucide-react';
import { Link } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import { useGameStore } from '../store/gameStore';
import { getAuthHeaders } from '../lib/api';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface User {
  id: string;
  telegram_id: string;
  username: string;
  first_name: string;
  phone_number?: string | null;
  role: string;
  status: string;
  withdrawal_locked?: boolean;
  main_balance: number;
  bonus_balance: number;
  total_wins: number;
  totalDeposited: number;
  depositCount: number;
  invitedCount?: number;
  created_at: string;
}

interface InvitedSummary {
  totalInvited: number;
  activeDepositors: number;
  totalDeposited: number;
  withPhoneCount: number;
}

interface InvitedUserItem extends User {
  totalWithdrawn: number;
}

interface UserDetail extends User {
  deposits: any[];
  withdrawals: any[];
  totalDeposited: number;
  totalWithdrawn: number;
  invitedCount?: number;
  withdrawal_locked?: boolean;
  inviter_commission_rate?: number;
  inviterStats?: {
    totalInvited: number;
    releasedCommission: number;
    pendingCommission: number;
    commissionRate: number;
  } | null;
}

type InvitedSubFilter = 'all' | 'deposited' | 'no_deposit' | 'has_phone';

const INVITED_FILTER_TABS: { id: InvitedSubFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'deposited', label: '💰 Deposited' },
  { id: 'no_deposit', label: '0 Deposits' },
  { id: 'has_phone', label: '📞 Has Phone' },
];

const ROLE_COLORS: Record<string, string> = {
  admin: 'bg-rose-100 text-rose-700',
  worker: 'bg-orange-100 text-orange-700',
  agent: 'bg-blue-100 text-blue-700',
  promoter: 'bg-purple-100 text-purple-700',
  inviter: 'bg-teal-100 text-teal-700',
  user: 'bg-slate-100 text-slate-600',
};

type RoleCategory = 'all' | 'user' | 'agent' | 'promoter' | 'inviter' | 'worker' | 'admin';
type PhoneFilter = 'all' | 'has' | 'none';

const PHONE_FILTER_TABS: { id: PhoneFilter; label: string; emoji: string }[] = [
  { id: 'all', label: 'All Phones', emoji: '📋' },
  { id: 'has', label: 'Has Phone', emoji: '📞' },
  { id: 'none', label: 'No Phone', emoji: '📵' },
];

function sanitizeTelHref(raw: string): string {
  const cleaned = String(raw || '').trim().replace(/[^\d+]/g, '');
  return cleaned ? `tel:${cleaned}` : '#';
}

const ROLE_TABS: { id: RoleCategory; label: string; icon: string }[] = [
  { id: 'all', label: 'All Users', icon: '👥' },
  { id: 'user', label: 'Players', icon: '👤' },
  { id: 'agent', label: 'Agents', icon: '🤝' },
  { id: 'promoter', label: 'Promoters', icon: '📣' },
  { id: 'inviter', label: 'Inviters', icon: '🎁' },
  { id: 'worker', label: 'Workers', icon: '🔧' },
  { id: 'admin', label: 'Admins', icon: '👑' },
];

function fmt(n: number) {
  return (n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function initial(u: User) {
  return (u.first_name || u.username || '?').charAt(0).toUpperCase();
}

export default function AdminUsers() {
  const [users, setUsers] = useState<User[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [selectedRole, setSelectedRole] = useState<RoleCategory>('all');
  const [phoneFilter, setPhoneFilter] = useState<PhoneFilter>('all');
  const [onlyWithInvited, setOnlyWithInvited] = useState<boolean>(false);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<UserDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // Invited users view inside detail sheet
  const [invitedViewOpen, setInvitedViewOpen] = useState(false);
  const [invitedList, setInvitedList] = useState<InvitedUserItem[]>([]);
  const [invitedTotal, setInvitedTotal] = useState(0);
  const [invitedPage, setInvitedPage] = useState(1);
  const [invitedSearch, setInvitedSearch] = useState('');
  const [invitedSubFilter, setInvitedSubFilter] = useState<InvitedSubFilter>('all');
  const [invitedSummary, setInvitedSummary] = useState<InvitedSummary>({
    totalInvited: 0,
    activeDepositors: 0,
    totalDeposited: 0,
    withPhoneCount: 0,
  });
  const [invitedLoading, setInvitedLoading] = useState(false);
  const invitedSearchTimer = useRef<any>(null);

  // Balance adjust state
  const [adjField, setAdjField] = useState<'main_balance' | 'bonus_balance'>('main_balance');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjNote, setAdjNote] = useState('');
  const [adjSaving, setAdjSaving] = useState(false);

  // Role change state
  const [roleSaving, setRoleSaving] = useState(false);
  const [showWorkerPhonePrompt, setShowWorkerPhonePrompt] = useState(false);
  const [workerPhoneInput, setWorkerPhoneInput] = useState('');
  const [workerPhoneSaving, setWorkerPhoneSaving] = useState(false);
  const [inviterRateInput, setInviterRateInput] = useState('10');
  const [inviterRateSaving, setInviterRateSaving] = useState(false);

  // Reset password state
  const [resetPassValue, setResetPassValue] = useState('');
  const [showResetPass, setShowResetPass] = useState(false);
  const [resetPassLoading, setResetPassLoading] = useState(false);
  const [resetPassMsg, setResetPassMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const searchTimer = useRef<any>(null);
  const LIMIT = 20;

  const getHeaders = () => getAuthHeaders(true);

  const showToast = (type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 3000);
  };

  const fetchUsers = async (q = search, p = page, r = selectedRole, pf = phoneFilter, invOnly = onlyWithInvited) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        search: q,
        page: String(p),
        limit: String(LIMIT),
        role: r,
        phone_filter: pf,
        invited_filter: invOnly ? 'has' : 'all',
      });
      const res = await fetch(`${API_URL}/admin/users?${params}`, { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setUsers(p === 1 ? data.users : prev => [...prev, ...data.users]);
        setTotal(data.total);
      }
    } catch (err) { console.error(err); }
    finally { setLoading(false); }
  };

  const fetchInvitedUsers = async (
    targetTgId: string,
    q = invitedSearch,
    p = invitedPage,
    f: InvitedSubFilter = invitedSubFilter
  ) => {
    setInvitedLoading(true);
    try {
      const params = new URLSearchParams({
        search: q,
        page: String(p),
        limit: String(LIMIT),
        filter: f,
      });
      const res = await fetch(`${API_URL}/admin/users/${targetTgId}/invited?${params}`, { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setInvitedList(p === 1 ? (data.invited || []) : prev => [...prev, ...(data.invited || [])]);
        setInvitedTotal(data.total || 0);
        if (data.summary) setInvitedSummary(data.summary);
      }
    } catch (err) { console.error(err); }
    finally { setInvitedLoading(false); }
  };

  const openInvitedView = (targetUser: UserDetail) => {
    setInvitedViewOpen(true);
    setInvitedSearch('');
    setInvitedSubFilter('all');
    setInvitedPage(1);
    setInvitedList([]);
    fetchInvitedUsers(targetUser.telegram_id, '', 1, 'all');
  };

  const fetchDetail = async (telegramId: string) => {
    setDetailLoading(true);
    setSelected(null);
    setInvitedViewOpen(false);
    try {
      const res = await fetch(`${API_URL}/admin/users/${telegramId}`, { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setSelected(data.user ? {
          ...data.user,
          deposits: data.deposits,
          withdrawals: data.withdrawals,
          totalDeposited: data.totalDeposited,
          totalWithdrawn: data.totalWithdrawn,
          invitedCount: data.invitedCount ?? data.inviterStats?.totalInvited ?? 0,
          inviterStats: data.inviterStats || null,
        } : null);
        setInviterRateInput(String(data.inviterStats?.commissionRate ?? data.user?.inviter_commission_rate ?? 10));
        setAdjField('main_balance');
        setAdjAmount('');
        setAdjNote('');
        setResetPassValue('');
        setResetPassMsg(null);
      }
    } catch (err) { console.error(err); }
    finally { setDetailLoading(false); }
  };

  useEffect(() => { fetchUsers('', 1, 'all', 'all', false); }, []);

  const { user } = useGameStore();
  if (!user || (user.role !== 'admin' && !(user.role === 'worker' && user.permissions?.users))) {
    return <div className="p-10 text-center font-bold text-slate-600">Access Denied</div>;
  }

  const handleRoleChange = (r: RoleCategory) => {
    if (selectedRole === r) return;
    setSelectedRole(r);
    setPage(1);
    setUsers([]);
    fetchUsers(search, 1, r, phoneFilter, onlyWithInvited);
  };

  const handlePhoneFilterChange = (pf: PhoneFilter) => {
    if (phoneFilter === pf) return;
    setPhoneFilter(pf);
    setPage(1);
    setUsers([]);
    fetchUsers(search, 1, selectedRole, pf, onlyWithInvited);
  };

  const handleToggleInvitedOnly = () => {
    const next = !onlyWithInvited;
    setOnlyWithInvited(next);
    setPage(1);
    setUsers([]);
    fetchUsers(search, 1, selectedRole, phoneFilter, next);
  };

  const handleSearch = (val: string) => {
    setSearch(val);
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      setPage(1);
      setUsers([]);
      fetchUsers(val, 1, selectedRole, phoneFilter, onlyWithInvited);
    }, 400);
  };

  const loadMore = () => {
    const nextPage = page + 1;
    setPage(nextPage);
    fetchUsers(search, nextPage, selectedRole, phoneFilter, onlyWithInvited);
  };

  const adjustBalance = async () => {
    if (!selected || !adjAmount || isNaN(Number(adjAmount))) return;
    setAdjSaving(true);
    try {
      const res = await fetch(`${API_URL}/admin/users/${selected.telegram_id}/balance`, {
        method: 'PUT', headers: getHeaders(),
        body: JSON.stringify({ field: adjField, amount: Number(adjAmount), note: adjNote }),
      });
      const d = await res.json();
      if (res.ok) {
        showToast('success', 'Balance updated! User notified.');
        setSelected(prev => prev ? { ...prev, [adjField]: d.newValue } : prev);
        setAdjAmount(''); setAdjNote('');
        fetchUsers(search, 1, selectedRole);
      } else {
        showToast('error', d.error || 'Failed');
      }
    } catch { showToast('error', 'Network error'); }
    finally { setAdjSaving(false); }
  };

  const changeRole = async (role: string, phoneOverride?: string) => {
    if (!selected) return;
    if (role === 'worker' && !selected.phone_number && !phoneOverride) {
      setWorkerPhoneInput('');
      setShowWorkerPhonePrompt(true);
      return;
    }
    setRoleSaving(true);
    try {
      const payload: Record<string, string> = { role };
      if (phoneOverride) payload.phone_number = phoneOverride.trim();
      const res = await fetch(`${API_URL}/admin/users/${selected.telegram_id}/role`, {
        method: 'PUT', headers: getHeaders(),
        body: JSON.stringify(payload),
      });
      const d = await res.json();
      if (res.ok) {
        showToast('success', `Role changed to ${role}`);
        setShowWorkerPhonePrompt(false);
        setSelected(prev => prev ? { ...prev, role, phone_number: d.phone_number || prev.phone_number } : prev);
        fetchUsers(search, 1, selectedRole);
        fetchDetail(selected.telegram_id);
      } else {
        showToast('error', d.error || 'Failed');
      }
    } catch { showToast('error', 'Network error'); }
    finally { setRoleSaving(false); }
  };

  const saveWorkerPhone = async () => {
    if (!selected) return;
    const trimmed = workerPhoneInput.trim();
    if (!trimmed) {
      showToast('error', 'Enter a valid phone number (e.g. 09XXXXXXXX).');
      return;
    }
    setWorkerPhoneSaving(true);
    try {
      const res = await fetch(`${API_URL}/admin/users/${selected.telegram_id}/phone`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ phone_number: trimmed }),
      });
      const d = await res.json();
      if (res.ok) {
        showToast('success', `Phone saved: ${d.phone_number}`);
        setSelected(prev => prev ? { ...prev, phone_number: d.phone_number } : prev);
        setWorkerPhoneInput('');
        fetchUsers(search, 1, selectedRole);
        fetchDetail(selected.telegram_id);
      } else {
        showToast('error', d.error || 'Failed to save phone number');
      }
    } catch {
      showToast('error', 'Network error');
    } finally {
      setWorkerPhoneSaving(false);
    }
  };

  const saveInviterRate = async () => {
    if (!selected) return;
    const rateNum = Number(inviterRateInput);
    if (isNaN(rateNum) || rateNum < 0 || rateNum > 100) {
      showToast('error', 'Rate must be 0–100%');
      return;
    }
    setInviterRateSaving(true);
    try {
      const res = await fetch(`${API_URL}/admin/users/${selected.telegram_id}/inviter-rate`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ rate: rateNum }),
      });
      const d = await res.json();
      if (res.ok) {
        showToast('success', `Inviter rate updated to ${d.inviter_commission_rate}%`);
        setSelected(prev =>
          prev
            ? {
                ...prev,
                inviter_commission_rate: d.inviter_commission_rate,
                inviterStats: prev.inviterStats
                  ? { ...prev.inviterStats, commissionRate: d.inviter_commission_rate }
                  : prev.inviterStats,
              }
            : prev
        );
      } else {
        showToast('error', d.error || 'Failed to update rate');
      }
    } catch { showToast('error', 'Network error'); }
    finally { setInviterRateSaving(false); }
  };

  const [statusSaving, setStatusSaving] = useState(false);
  const changeStatus = async (status: string) => {
    if (!selected) return;
    setStatusSaving(true);
    try {
      const res = await fetch(`${API_URL}/admin/users/${selected.telegram_id}/status`, {
        method: 'PUT', headers: getHeaders(),
        body: JSON.stringify({ status }),
      });
      const d = await res.json();
      if (res.ok) {
        showToast('success', `Account ${status === 'active' ? 'activated' : 'deactivated'}`);
        setSelected(prev => prev ? { ...prev, status } : prev);
        fetchUsers(search, 1, selectedRole);
      } else {
        showToast('error', d.error || 'Failed');
      }
    } catch { showToast('error', 'Network error'); }
    finally { setStatusSaving(false); }
  };

  const [withdrawLockSaving, setWithdrawLockSaving] = useState(false);
  const toggleWithdrawalLock = async (locked: boolean) => {
    if (!selected) return;
    setWithdrawLockSaving(true);
    try {
      const res = await fetch(`${API_URL}/admin/users/${selected.telegram_id}/withdrawal-lock`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ withdrawal_locked: locked }),
      });
      const d = await res.json();
      if (res.ok) {
        showToast('success', locked ? 'Withdrawals locked (OFF)' : 'Withdrawals enabled (ON)');
        setSelected(prev => (prev ? { ...prev, withdrawal_locked: locked } : prev));
        setUsers(prev =>
          prev.map(u => (u.telegram_id === selected.telegram_id ? { ...u, withdrawal_locked: locked } : u))
        );
      } else {
        showToast('error', d.error || 'Failed');
      }
    } catch { showToast('error', 'Network error'); }
    finally { setWithdrawLockSaving(false); }
  };

  const handleResetPassword = async () => {
    if (!selected) return;
    const clean = resetPassValue.trim();
    if (!clean || clean.length < 4) {
      setResetPassMsg({ type: 'error', text: 'Password must be at least 4 characters • ቢያንስ 4 ፊደል' });
      return;
    }
    setResetPassLoading(true);
    setResetPassMsg(null);
    try {
      const res = await fetch(`${API_URL}/admin/users/${selected.telegram_id}/reset-password`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ new_password: clean }),
      });
      const d = await res.json();
      if (res.ok) {
        setResetPassMsg({ type: 'success', text: `Password successfully reset to: ${clean}` });
        showToast('success', `Password reset to ${clean}!`);
      } else {
        setResetPassMsg({ type: 'error', text: d.error || 'Failed to reset password' });
        showToast('error', d.error || 'Failed to reset password');
      }
    } catch (e: any) {
      setResetPassMsg({ type: 'error', text: e.message || 'Network error' });
    } finally {
      setResetPassLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-screen bg-slate-50 overflow-hidden">
      {/* Toast */}
      {toast && (
        <div className={`fixed top-2 left-3 right-3 z-50 flex items-center space-x-2 px-3 py-2.5 rounded-xl shadow-lg text-xs font-bold ${toast.type === 'success' ? 'bg-emerald-500' : 'bg-rose-500'} text-white`}>
          {toast.type === 'success' ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* HEADER */}
      <div className="bg-white px-3 py-3 shadow-sm border-b border-gray-100 flex items-center space-x-2 shrink-0">
        <Link to="/admin" className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-700 active:bg-slate-200">
          <ArrowLeft size={18} />
        </Link>
        <div className="flex-1">
          <h1 className="text-base font-black text-slate-800 leading-tight">Users</h1>
          <p className="text-[10px] text-slate-400 font-medium">
            {total} {selectedRole === 'all' ? 'total users' : `${ROLE_TABS.find(t => t.id === selectedRole)?.label || selectedRole}`}
          </p>
        </div>
        <button onClick={() => { setPage(1); setUsers([]); fetchUsers(search, 1, selectedRole, phoneFilter, onlyWithInvited); }} className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 active:scale-90 transition-all">
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {/* SEARCH */}
      <div className="px-3 py-2 bg-white border-b border-gray-100 shrink-0">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search name, username, phone, or Telegram ID..."
            value={search}
            onChange={e => handleSearch(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-8 py-2 text-xs font-medium text-slate-700 outline-none focus:border-violet-400"
          />
          {search && (
            <button onClick={() => handleSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400">
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* ROLE CATEGORIES & PHONE FILTER */}
      <div className="px-3 py-2 bg-white border-b border-gray-100 shrink-0 shadow-sm space-y-2">
        <div className="flex items-center space-x-1.5 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] py-0.5">
          {ROLE_TABS.map((tab) => {
            const isSelected = selectedRole === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => handleRoleChange(tab.id)}
                className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-black shrink-0 transition-all active:scale-95 ${
                  isSelected
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 active:bg-slate-300'
                }`}
              >
                <span>{tab.icon}</span>
                <span>{tab.label}</span>
                {isSelected && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] bg-white/20 text-white font-bold">
                    {total}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center space-x-1.5 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] pb-0.5">
          {PHONE_FILTER_TABS.map((tab) => {
            const active = phoneFilter === tab.id;
            const activeCls =
              tab.id === 'has'
                ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                : tab.id === 'none'
                ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
                : 'bg-slate-800 text-white border-slate-800 shadow-sm';
            return (
              <button
                key={tab.id}
                onClick={() => handlePhoneFilterChange(tab.id)}
                className={`flex items-center justify-center space-x-1 py-1.5 px-2.5 rounded-xl border text-[11px] font-black shrink-0 transition-all active:scale-95 ${
                  active
                    ? activeCls
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span>{tab.emoji}</span>
                <span>{tab.label}</span>
              </button>
            );
          })}
          <button
            onClick={handleToggleInvitedOnly}
            className={`flex items-center justify-center space-x-1 py-1.5 px-2.5 rounded-xl border text-[11px] font-black shrink-0 transition-all active:scale-95 ${
              onlyWithInvited
                ? 'bg-teal-600 text-white border-teal-600 shadow-sm'
                : 'bg-teal-50 text-teal-700 border-teal-200 hover:bg-teal-100'
            }`}
          >
            <span>🎁</span>
            <span>Has Invited</span>
          </button>
        </div>
      </div>

      {/* LIST */}
      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2">
        {users.length === 0 && !loading && (
          <div className="flex flex-col items-center justify-center py-16 space-y-2">
            <Users size={32} className="text-slate-300" />
            <p className="text-xs font-bold text-slate-400">
              {search ? 'No users matching search' : `No ${selectedRole === 'all' ? 'users' : ROLE_TABS.find(t => t.id === selectedRole)?.label || 'users'} found`}
            </p>
          </div>
        )}
        {users.map(u => (
          <button key={u.id} onClick={() => fetchDetail(u.telegram_id)}
            className="w-full bg-white rounded-2xl border border-gray-100 shadow-sm px-3 py-2.5 flex items-center space-x-3 active:scale-98 transition-all text-left">
            {/* Avatar */}
            <div className={`w-10 h-10 rounded-full flex items-center justify-center font-black text-sm text-white shrink-0 ${
              u.role === 'admin' ? 'bg-rose-500' : u.role === 'worker' ? 'bg-orange-500' : u.role === 'agent' ? 'bg-blue-500' : u.role === 'promoter' ? 'bg-purple-500' : u.role === 'inviter' ? 'bg-teal-500' : 'bg-emerald-500'
            }`}>
              {initial(u)}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center space-x-1.5 mb-0.5 flex-wrap">
                <span className="font-black text-[13px] text-slate-800 truncate">{u.first_name}</span>
                <span className={`text-[9px] font-black px-1.5 py-0.5 rounded-full ${ROLE_COLORS[u.role] || ROLE_COLORS['user']}`}>{u.role}</span>
                {u.status === 'inactive' && <span className="text-[9px] font-black px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-700">Inactive</span>}
                {u.withdrawal_locked && <span className="text-[9px] font-black px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800">🔒 No Withdraw / Transfer</span>}
              </div>
              <p className="text-[10px] text-slate-400 font-medium truncate">
                @{u.username} · ID {u.telegram_id}
                {u.phone_number ? <span className="text-emerald-600 font-bold"> · 📞 {u.phone_number}</span> : null}
              </p>
              <div className="flex items-center space-x-3 mt-1 flex-wrap">
                <span className="text-[10px] font-bold text-emerald-600">💰 {fmt(u.main_balance)} ETB</span>
                <span className="text-[10px] font-bold text-violet-600">🎁 {fmt(u.bonus_balance)} ETB</span>
                {(u.invitedCount || 0) > 0 && (
                  <span className="text-[10px] font-black text-teal-700 bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded-full">
                    👥 {u.invitedCount} invited
                  </span>
                )}
              </div>
            </div>
            <ChevronRight size={14} className="text-slate-300 shrink-0" />
          </button>
        ))}

        {/* Load more */}
        {users.length < total && !loading && (
          <button onClick={loadMore} className="w-full py-2 text-xs font-bold text-slate-500 bg-white rounded-xl border border-slate-200 active:bg-slate-50">
            Load more ({users.length}/{total})
          </button>
        )}
        {loading && (
          <div className="flex justify-center py-4">
            <div className="w-5 h-5 border-2 border-violet-400 border-t-transparent rounded-full animate-spin" />
          </div>
        )}
      </div>

      {/* DETAIL SHEET */}
      {(selected || detailLoading) && (
        <div className="fixed inset-0 z-40 bg-black/40 flex items-end" onClick={e => { if (e.target === e.currentTarget) setSelected(null); }}>
          <div className="w-full bg-white rounded-t-3xl max-h-[92vh] flex flex-col overflow-hidden">
            {/* Sheet Header */}
            <div className="flex items-center px-4 pt-4 pb-2 shrink-0 relative">
              <div className="w-10 h-1 rounded-full bg-slate-200 mx-auto mb-2 absolute left-1/2 -translate-x-1/2 top-2" />
              {invitedViewOpen && selected ? (
                <button
                  onClick={() => setInvitedViewOpen(false)}
                  className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-black active:scale-95 transition-all"
                >
                  <ArrowLeft size={14} />
                  <span>Back to User</span>
                </button>
              ) : null}
              <div className="flex-1" />
              <button onClick={() => { setSelected(null); setInvitedViewOpen(false); }} className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500">
                <X size={16} />
              </button>
            </div>

            {detailLoading ? (
              <div className="flex justify-center items-center py-16">
                <div className="w-6 h-6 border-2 border-violet-400 border-t-transparent rounded-full animate-spin" />
              </div>
            ) : selected && invitedViewOpen ? (
              <div className="overflow-y-auto flex-1 px-4 pb-8 space-y-3">
                {/* Invited Header Banner */}
                <div className="bg-gradient-to-r from-teal-600 to-emerald-600 text-white rounded-2xl p-3.5 shadow-sm">
                  <div className="flex items-center justify-between">
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-teal-100">Invited Players By</p>
                      <p className="text-sm font-black truncate">{selected.first_name} (@{selected.username})</p>
                    </div>
                    <span className="px-2.5 py-1 rounded-xl bg-white/20 text-xs font-black shrink-0">
                      👥 {invitedSummary.totalInvited} Invited
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 mt-3">
                    <div className="bg-white/15 rounded-xl px-2.5 py-1.5">
                      <p className="text-[9px] text-teal-100 font-bold uppercase">Depositors</p>
                      <p className="text-xs font-black">{invitedSummary.activeDepositors}</p>
                    </div>
                    <div className="bg-white/15 rounded-xl px-2.5 py-1.5">
                      <p className="text-[9px] text-teal-100 font-bold uppercase">Total Deposit</p>
                      <p className="text-xs font-black">{fmt(invitedSummary.totalDeposited)} ETB</p>
                    </div>
                    <div className="bg-white/15 rounded-xl px-2.5 py-1.5">
                      <p className="text-[9px] text-teal-100 font-bold uppercase">With Phone</p>
                      <p className="text-xs font-black">{invitedSummary.withPhoneCount}</p>
                    </div>
                  </div>
                </div>

                {/* Search & Filter Invited Users */}
                <div className="space-y-2">
                  <div className="relative">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Search invited name, @username, phone, ID..."
                      value={invitedSearch}
                      onChange={e => {
                        const val = e.target.value;
                        setInvitedSearch(val);
                        clearTimeout(invitedSearchTimer.current);
                        invitedSearchTimer.current = setTimeout(() => {
                          setInvitedPage(1);
                          setInvitedList([]);
                          fetchInvitedUsers(selected.telegram_id, val, 1, invitedSubFilter);
                        }, 350);
                      }}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-8 py-2 text-xs font-medium text-slate-700 outline-none focus:border-teal-400"
                    />
                    {invitedSearch && (
                      <button
                        onClick={() => {
                          setInvitedSearch('');
                          setInvitedPage(1);
                          setInvitedList([]);
                          fetchInvitedUsers(selected.telegram_id, '', 1, invitedSubFilter);
                        }}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center space-x-1.5 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
                    {INVITED_FILTER_TABS.map(tab => {
                      const active = invitedSubFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          onClick={() => {
                            if (invitedSubFilter === tab.id) return;
                            setInvitedSubFilter(tab.id);
                            setInvitedPage(1);
                            setInvitedList([]);
                            fetchInvitedUsers(selected.telegram_id, invitedSearch, 1, tab.id);
                          }}
                          className={`px-2.5 py-1.5 rounded-xl text-[11px] font-black border shrink-0 transition-all active:scale-95 ${
                            active
                              ? 'bg-teal-600 text-white border-teal-600 shadow-sm'
                              : 'bg-slate-50 text-slate-600 border-slate-200'
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Invited Users List */}
                {invitedLoading && invitedList.length === 0 ? (
                  <div className="flex justify-center py-10">
                    <div className="w-6 h-6 border-2 border-teal-500 border-t-transparent rounded-full animate-spin" />
                  </div>
                ) : invitedList.length === 0 ? (
                  <div className="text-center py-10 bg-slate-50 rounded-2xl border border-slate-200">
                    <Users size={28} className="text-slate-300 mx-auto mb-1.5" />
                    <p className="text-xs font-bold text-slate-500">No invited users found</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {invitedList.map((iu) => (
                      <div
                        key={iu.id}
                        className="bg-white border border-slate-200 rounded-2xl p-3 shadow-sm space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => fetchDetail(iu.telegram_id)}
                            className="flex items-center space-x-2.5 min-w-0 flex-1 text-left active:opacity-75"
                          >
                            <div className="w-9 h-9 rounded-full bg-teal-500 text-white flex items-center justify-center font-black text-xs shrink-0">
                              {initial(iu)}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center space-x-1.5 flex-wrap">
                                <span className="text-xs font-black text-slate-800 truncate">{iu.first_name}</span>
                                <span className={`text-[9px] font-black px-1.5 py-0.5 rounded-full ${ROLE_COLORS[iu.role] || ROLE_COLORS['user']}`}>{iu.role}</span>
                                {iu.status === 'inactive' && (
                                  <span className="text-[9px] font-black px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-700">Inactive</span>
                                )}
                              </div>
                              <p className="text-[10px] text-slate-400 font-medium truncate">
                                @{iu.username} · ID {iu.telegram_id}
                              </p>
                              <p className="text-[9px] text-slate-400">Joined {fmtDate(iu.created_at)}</p>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => fetchDetail(iu.telegram_id)}
                            className="px-2 py-1 rounded-lg bg-slate-100 text-slate-600 text-[10px] font-black shrink-0 active:scale-95"
                          >
                            Open →
                          </button>
                        </div>

                        {iu.phone_number && (
                          <a
                            href={sanitizeTelHref(iu.phone_number)}
                            onClick={(e) => {
                              e.preventDefault();
                              const href = sanitizeTelHref(iu.phone_number || '');
                              if (href === '#') return;
                              try { WebApp.HapticFeedback?.impactOccurred('medium'); } catch {}
                              window.location.href = href;
                            }}
                            className="flex items-center justify-between bg-emerald-50 border border-emerald-200 rounded-xl px-2.5 py-1.5 text-[11px] font-black text-emerald-800 no-underline active:scale-[0.99]"
                          >
                            <span>📞 {iu.phone_number}</span>
                            <span className="text-[10px] bg-emerald-600 text-white px-2 py-0.5 rounded-lg">Call</span>
                          </a>
                        )}

                        <div className="grid grid-cols-4 gap-1.5 text-center">
                          <div className="bg-slate-50 rounded-xl py-1.5 px-1">
                            <p className="text-[8px] font-bold text-slate-400 uppercase">Main</p>
                            <p className="text-[10px] font-black text-emerald-600">{fmt(iu.main_balance)}</p>
                          </div>
                          <div className="bg-slate-50 rounded-xl py-1.5 px-1">
                            <p className="text-[8px] font-bold text-slate-400 uppercase">Bonus</p>
                            <p className="text-[10px] font-black text-violet-600">{fmt(iu.bonus_balance)}</p>
                          </div>
                          <div className="bg-slate-50 rounded-xl py-1.5 px-1">
                            <p className="text-[8px] font-bold text-slate-400 uppercase">Deposit ({iu.depositCount})</p>
                            <p className="text-[10px] font-black text-blue-600">{fmt(iu.totalDeposited)}</p>
                          </div>
                          <div className="bg-slate-50 rounded-xl py-1.5 px-1">
                            <p className="text-[8px] font-bold text-slate-400 uppercase">Wins</p>
                            <p className="text-[10px] font-black text-amber-600">{fmt(iu.total_wins)}</p>
                          </div>
                        </div>
                      </div>
                    ))}

                    {invitedList.length < invitedTotal && !invitedLoading && (
                      <button
                        onClick={() => {
                          const next = invitedPage + 1;
                          setInvitedPage(next);
                          fetchInvitedUsers(selected.telegram_id, invitedSearch, next, invitedSubFilter);
                        }}
                        className="w-full py-2 text-xs font-bold text-teal-700 bg-teal-50 rounded-xl border border-teal-200 active:bg-teal-100"
                      >
                        Load more ({invitedList.length}/{invitedTotal})
                      </button>
                    )}
                    {invitedLoading && (
                      <div className="flex justify-center py-3">
                        <div className="w-5 h-5 border-2 border-teal-500 border-t-transparent rounded-full animate-spin" />
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : selected ? (
              <div className="overflow-y-auto flex-1 px-4 pb-8">
                {/* Profile card */}
                <div className="flex items-center space-x-3 mb-4">
                  <div className={`w-12 h-12 rounded-full flex items-center justify-center font-black text-lg text-white shrink-0 ${
                    selected.role === 'admin' ? 'bg-rose-500' : selected.role === 'worker' ? 'bg-orange-500' : selected.role === 'agent' ? 'bg-blue-500' : selected.role === 'promoter' ? 'bg-purple-500' : selected.role === 'inviter' ? 'bg-teal-500' : 'bg-emerald-500'
                  }`}>
                    {initial(selected)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center space-x-2">
                      <p className="font-black text-slate-800 text-sm truncate">{selected.first_name}</p>
                      <span className={`text-[9px] font-black px-1.5 py-0.5 rounded-full shrink-0 ${ROLE_COLORS[selected.role] || ROLE_COLORS['user']}`}>{selected.role}</span>
                      {selected.status === 'inactive' && <span className="text-[9px] font-black px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-700 shrink-0">Inactive</span>}
                    </div>
                    <p className="text-[11px] text-slate-400 font-medium truncate">@{selected.username} · {selected.telegram_id}</p>
                    <p className="text-[10px] text-slate-400 mt-0.5">Joined {fmtDate(selected.created_at)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openInvitedView(selected)}
                    className="shrink-0 flex flex-col items-center justify-center px-3 py-2 rounded-2xl border border-teal-200 bg-teal-50 hover:bg-teal-100 active:scale-95 transition-all shadow-sm"
                  >
                    <span className="text-[10px] font-black text-teal-700 leading-none mb-1">🎁 Invited</span>
                    <span className="text-sm font-black text-teal-900 leading-none">{selected.invitedCount ?? 0}</span>
                  </button>
                </div>

                {/* Clickable Phone Call Card */}
                {selected.phone_number ? (
                  <a
                    href={sanitizeTelHref(selected.phone_number)}
                    onClick={(e) => {
                      e.preventDefault();
                      const href = sanitizeTelHref(selected.phone_number || '');
                      if (href === '#') return;
                      try {
                        WebApp.HapticFeedback?.impactOccurred('medium');
                      } catch {}
                      window.location.href = href;
                    }}
                    className="flex items-center justify-between bg-emerald-50 hover:bg-emerald-100 active:scale-[0.99] border border-emerald-200 rounded-2xl px-3.5 py-2.5 mb-3 transition-all no-underline"
                  >
                    <div className="flex items-center space-x-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                        <Phone size={15} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[9px] font-black text-emerald-700 uppercase tracking-wider">Phone Number</p>
                        <p className="text-xs font-black text-emerald-950 truncate">{selected.phone_number}</p>
                      </div>
                    </div>
                    <span className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-[11px] font-black shrink-0 shadow-sm">
                      📞 Call Now
                    </span>
                  </a>
                ) : (
                  <div className="flex items-center space-x-2.5 bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2 mb-3">
                    <div className="w-7 h-7 rounded-xl bg-slate-200 text-slate-500 flex items-center justify-center shrink-0">
                      <PhoneOff size={13} />
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-slate-500">Phone Number Not Set</p>
                    </div>
                  </div>
                )}

                {/* Balance Stats */}
                <div className="grid grid-cols-2 gap-2 mb-4">
                  {[
                    { label: 'Main Balance', value: selected.main_balance, icon: <Wallet size={14} />, color: 'text-emerald-600', bg: 'bg-emerald-50' },
                    { label: 'Bonus Balance', value: selected.bonus_balance, icon: <Gift size={14} />, color: 'text-violet-600', bg: 'bg-violet-50' },
                    { label: 'Total Deposited', value: selected.totalDeposited, icon: <ArrowDownCircle size={14} />, color: 'text-blue-600', bg: 'bg-blue-50' },
                    { label: 'Total Withdrawn', value: selected.totalWithdrawn, icon: <ArrowUpCircle size={14} />, color: 'text-rose-600', bg: 'bg-rose-50' },
                  ].map(s => (
                    <div key={s.label} className="bg-slate-50 rounded-xl p-2.5 flex items-center space-x-2">
                      <div className={`w-7 h-7 rounded-lg ${s.bg} ${s.color} flex items-center justify-center shrink-0`}>{s.icon}</div>
                      <div>
                        <p className="text-[9px] text-slate-400 font-bold uppercase">{s.label}</p>
                        <p className={`text-xs font-black ${s.color}`}>{fmt(s.value)} <span className="text-[9px] font-semibold text-slate-400">ETB</span></p>
                      </div>
                    </div>
                  ))}
                </div>

                {/* ─── ADJUST BALANCE ─── */}
                <div className="bg-white border border-slate-200 rounded-2xl p-3 mb-3">
                  <p className="text-[11px] font-black text-slate-700 mb-2">⚖️ Adjust Balance</p>

                  {/* Field selector */}
                  <div className="flex space-x-1.5 mb-2">
                    {(['main_balance', 'bonus_balance'] as const).map(f => (
                      <button key={f} onClick={() => setAdjField(f)}
                        className={`flex-1 py-1 rounded-lg text-[10px] font-black border transition-all ${adjField === f ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-500 border-slate-200'}`}>
                        {f === 'main_balance' ? 'Main Balance' : 'Bonus Balance'}
                      </button>
                    ))}
                  </div>

                  {/* Amount row */}
                  <div className="flex items-center space-x-2 mb-2">
                    <button onClick={() => setAdjAmount(a => a.startsWith('-') ? a.slice(1) : '-' + a)}
                      className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                      <Minus size={14} />
                    </button>
                    <input
                      type="number"
                      placeholder="Amount (+ add / - deduct)"
                      value={adjAmount}
                      onChange={e => setAdjAmount(e.target.value)}
                      className="flex-1 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-bold text-slate-700 outline-none focus:border-violet-400 text-center"
                    />
                    <button onClick={() => setAdjAmount(a => a.startsWith('-') ? a.slice(1) : a)}
                      className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                      <Plus size={14} />
                    </button>
                  </div>

                  <input
                    type="text"
                    placeholder="Note to user (optional)"
                    value={adjNote}
                    onChange={e => setAdjNote(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-700 outline-none focus:border-violet-400 mb-2"
                  />

                  <button onClick={adjustBalance} disabled={adjSaving || !adjAmount}
                    className="w-full py-2 bg-slate-800 text-white text-xs font-black rounded-xl flex items-center justify-center space-x-1.5 active:scale-95 transition-all disabled:opacity-50">
                    {adjSaving ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <CheckCircle2 size={14} />}
                    <span>Apply Adjustment</span>
                  </button>
                </div>

                {/* ─── CHANGE ROLE ─── */}
                <div className="bg-white border border-slate-200 rounded-2xl p-3 mb-3 space-y-2.5">
                  <p className="text-[11px] font-black text-slate-700">🛡️ Change Role</p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {['user', 'agent', 'promoter', 'inviter', 'worker', 'admin'].map(r => (
                      <button key={r} onClick={() => changeRole(r)} disabled={roleSaving || selected.role === r}
                        className={`py-1.5 rounded-xl text-[10px] font-black border transition-all disabled:opacity-50 ${selected.role === r ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200 active:scale-95'}`}>
                        {r === 'admin' ? '👑 Admin' : r === 'worker' ? '🔧 Worker' : r === 'agent' ? '🤝 Agent' : r === 'promoter' ? '📣 Promoter' : r === 'inviter' ? '🎁 Inviter' : '👤 User'}
                      </button>
                    ))}
                  </div>

                  {/* Required Phone Prompt when promoting a user with no phone to Worker */}
                  {showWorkerPhonePrompt && selected.role !== 'worker' && (
                    <div className="rounded-xl bg-orange-50 border border-orange-200 p-2.5 space-y-2">
                      <p className="text-[10.5px] font-black text-orange-800">
                        📞 Phone Number Required for Worker
                      </p>
                      <p className="text-[9.5px] font-semibold text-orange-700/90 leading-snug">
                        Customers will call this number directly on the Deposit page for fast approval &amp; help.
                      </p>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="tel"
                          placeholder="09XXXXXXXX"
                          value={workerPhoneInput}
                          onChange={e => setWorkerPhoneInput(e.target.value)}
                          className="flex-1 bg-white border border-orange-300 rounded-xl px-2.5 py-2 text-xs font-black text-slate-800 outline-none focus:border-orange-500"
                        />
                        <button
                          type="button"
                          disabled={roleSaving || !workerPhoneInput.trim()}
                          onClick={() => changeRole('worker', workerPhoneInput)}
                          className="px-3 py-2 rounded-xl bg-orange-600 text-white text-[10.5px] font-black active:scale-95 disabled:opacity-50 shrink-0"
                        >
                          {roleSaving ? 'Saving...' : 'Assign Worker'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Existing Worker Phone Editor */}
                  {selected.role === 'worker' && (
                    <div className="rounded-xl bg-emerald-50/80 border border-emerald-200 p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[10.5px] font-black text-emerald-800">
                          📞 Worker Deposit Call Number
                        </p>
                        {!selected.phone_number && (
                          <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">
                            REQUIRED
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="tel"
                          placeholder={selected.phone_number || '09XXXXXXXX'}
                          value={workerPhoneInput}
                          onChange={e => setWorkerPhoneInput(e.target.value)}
                          className="flex-1 bg-white border border-emerald-300 rounded-xl px-2.5 py-1.5 text-xs font-black text-slate-800 outline-none focus:border-emerald-500"
                        />
                        <button
                          type="button"
                          disabled={workerPhoneSaving || !workerPhoneInput.trim()}
                          onClick={saveWorkerPhone}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-[10.5px] font-black active:scale-95 disabled:opacity-50 shrink-0"
                        >
                          {workerPhoneSaving ? '...' : 'Save'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* ─── INVITER SETTINGS & ANALYTICS (When Role = Inviter) ─── */}
                {selected.role === 'inviter' && (
                  <div className="bg-teal-50/70 border border-teal-200 rounded-2xl p-3 mb-3 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-black text-teal-900">🎁 Inviter Reward Settings (85% Playthrough)</p>
                      <span className="text-[9.5px] font-black px-2 py-0.5 rounded-full bg-teal-600 text-white">
                        Main Balance Payout
                      </span>
                    </div>

                    {selected.inviterStats && (
                      <div className="grid grid-cols-3 gap-1.5 text-center">
                        <div className="bg-white rounded-xl p-2 border border-teal-100">
                          <p className="text-[9px] font-bold text-slate-400 uppercase">Invited</p>
                          <p className="text-xs font-black text-slate-800">{selected.inviterStats.totalInvited}</p>
                        </div>
                        <div className="bg-white rounded-xl p-2 border border-teal-100">
                          <p className="text-[9px] font-bold text-emerald-600 uppercase">Released</p>
                          <p className="text-xs font-black text-emerald-700">{fmt(selected.inviterStats.releasedCommission)} ETB</p>
                        </div>
                        <div className="bg-white rounded-xl p-2 border border-teal-100">
                          <p className="text-[9px] font-bold text-amber-600 uppercase">Pending</p>
                          <p className="text-xs font-black text-amber-700">{fmt(selected.inviterStats.pendingCommission)} ETB</p>
                        </div>
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <div className="flex-1 flex items-center bg-white border border-teal-200 rounded-xl px-2.5 py-1.5">
                        <span className="text-[10px] font-bold text-slate-500 mr-2">Reward %:</span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step="0.5"
                          value={inviterRateInput}
                          onChange={e => setInviterRateInput(e.target.value)}
                          className="w-full text-xs font-black text-slate-800 outline-none"
                        />
                        <span className="text-xs font-black text-teal-700 ml-1">%</span>
                      </div>
                      <button
                        type="button"
                        onClick={saveInviterRate}
                        disabled={inviterRateSaving}
                        className="px-3 py-2 rounded-xl bg-teal-600 text-white text-[11px] font-black active:scale-95 transition-all disabled:opacity-50"
                      >
                        {inviterRateSaving ? '...' : 'Save Rate'}
                      </button>
                    </div>
                  </div>
                )}

                {/* ─── ACCOUNT STATUS ─── */}
                <div className="bg-white border border-slate-200 rounded-2xl p-3 mb-3">
                  <p className="text-[11px] font-black text-slate-700 mb-2">🔒 Account Status</p>
                  <div className="flex space-x-1.5">
                    <button onClick={() => changeStatus('active')} disabled={statusSaving || selected.status === 'active' || !selected.status}
                      className={`flex-1 py-1.5 rounded-xl text-[10px] font-black border transition-all disabled:opacity-50 ${(selected.status === 'active' || !selected.status) ? 'bg-emerald-50 text-emerald-600 border-emerald-200' : 'bg-white text-slate-600 border-slate-200 active:scale-95'}`}>
                      ✅ Active
                    </button>
                    <button onClick={() => changeStatus('inactive')} disabled={statusSaving || selected.status === 'inactive'}
                      className={`flex-1 py-1.5 rounded-xl text-[10px] font-black border transition-all disabled:opacity-50 ${selected.status === 'inactive' ? 'bg-rose-50 text-rose-600 border-rose-200' : 'bg-white text-slate-600 border-slate-200 active:scale-95'}`}>
                      🚫 Inactive
                    </button>
                  </div>
                </div>

                {/* ─── WITHDRAWAL & TRANSFER LOCK CONTROL (Default: ON) ─── */}
                <div className="bg-white border border-slate-200 rounded-2xl p-3 mb-3">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-[11px] font-black text-slate-700">💸 Withdrawal & Transfer Access</p>
                    <span className={`text-[9px] font-black px-2 py-0.5 rounded-full border ${
                      selected.withdrawal_locked
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    }`}>
                      {selected.withdrawal_locked ? '🔒 Locked (OFF)' : '✅ Allowed (Default ON)'}
                    </span>
                  </div>
                  <div className="flex space-x-1.5">
                    <button
                      type="button"
                      onClick={() => toggleWithdrawalLock(false)}
                      disabled={withdrawLockSaving || !selected.withdrawal_locked}
                      className={`flex-1 py-1.5 rounded-xl text-[10px] font-black border transition-all disabled:opacity-50 ${
                        !selected.withdrawal_locked
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-white text-slate-600 border-slate-200 active:scale-95'
                      }`}
                    >
                      ✅ Allow Both (ON)
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleWithdrawalLock(true)}
                      disabled={withdrawLockSaving || Boolean(selected.withdrawal_locked)}
                      className={`flex-1 py-1.5 rounded-xl text-[10px] font-black border transition-all disabled:opacity-50 ${
                        selected.withdrawal_locked
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : 'bg-white text-slate-600 border-slate-200 active:scale-95'
                      }`}
                    >
                      🔒 Lock Both (OFF)
                    </button>
                  </div>
                </div>

                {/* ─── RESET USER PASSWORD ─── */}
                <div className="bg-white border border-amber-200/90 rounded-2xl p-3 mb-3 shadow-2xs">
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="flex items-center space-x-1.5">
                      <div className="w-5 h-5 rounded-md bg-amber-100 text-amber-700 flex items-center justify-center">
                        <KeyRound size={12} />
                      </div>
                      <p className="text-[11px] font-black text-slate-800">Reset Password • የይለፍ ቃል ቀይር</p>
                    </div>
                    <span className="text-[9px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200/60 font-mono">
                      ID: {selected.telegram_id}
                    </span>
                  </div>

                  <p className="text-[9.5px] text-slate-400 mb-2 leading-tight">
                    Enter any new password for this user. The player can use their Telegram ID and this password to log in on PWA.
                  </p>

                  {resetPassMsg && (
                    <div className={`p-2 rounded-xl mb-2 text-xs flex items-center space-x-1.5 ${
                      resetPassMsg.type === 'success' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}>
                      {resetPassMsg.type === 'success' ? <CheckCircle2 size={13} className="shrink-0" /> : <AlertCircle size={13} className="shrink-0" />}
                      <span className="font-bold text-[10.5px]">{resetPassMsg.text}</span>
                    </div>
                  )}

                  <div className="flex items-center space-x-2 mb-2">
                    <div className="relative flex-1">
                      <input
                        type={showResetPass ? 'text' : 'password'}
                        placeholder="Enter new password (e.g. 123456)"
                        value={resetPassValue}
                        onChange={e => {
                          setResetPassValue(e.target.value);
                          setResetPassMsg(null);
                        }}
                        className="w-full border border-slate-200 focus:border-amber-400 outline-none rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-800 pr-8 bg-slate-50/50"
                      />
                      <button
                        type="button"
                        onClick={() => setShowResetPass(p => !p)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      >
                        {showResetPass ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        const randomPass = Math.floor(100000 + Math.random() * 900000).toString();
                        setResetPassValue(randomPass);
                        setShowResetPass(true);
                        setResetPassMsg(null);
                      }}
                      className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-700 rounded-xl text-[10px] font-black border border-amber-200/80 active:scale-95 transition-all shrink-0"
                      title="Generate random 6-digit password"
                    >
                      🎲 6-Digit
                    </button>
                  </div>

                  <button
                    onClick={handleResetPassword}
                    disabled={resetPassLoading || !resetPassValue.trim()}
                    className="w-full py-2 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white text-xs font-black rounded-xl flex items-center justify-center space-x-1.5 active:scale-95 transition-all disabled:opacity-50 shadow-xs"
                  >
                    {resetPassLoading ? (
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <>
                        <KeyRound size={13} />
                        <span>Save & Reset Password</span>
                      </>
                    )}
                  </button>
                </div>

                {/* ─── RECENT TRANSACTIONS ─── */}
                {(selected.deposits.length > 0 || selected.withdrawals.length > 0) && (
                  <div className="bg-white border border-slate-200 rounded-2xl p-3">
                    <p className="text-[11px] font-black text-slate-700 mb-2">📋 Recent Transactions</p>
                    <div className="space-y-1.5">
                      {[
                        ...selected.deposits.slice(0, 6).map((d: any) => ({ ...d, _txType: 'deposit' as const })),
                        ...selected.withdrawals.slice(0, 6).map((w: any) => ({ ...w, _txType: 'withdrawal' as const })),
                      ]
                        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
                        .slice(0, 10)
                        .map((tx: any, i: number) => {
                          const isDeposit = tx._txType === 'deposit';
                          return (
                            <div key={tx.id || i} className="flex items-center justify-between py-1 border-b border-slate-50 last:border-0">
                              <div className="flex items-center space-x-2">
                                <div className={`w-6 h-6 rounded-lg flex items-center justify-center ${isDeposit ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
                                  {isDeposit ? <ArrowDownCircle size={12} /> : <ArrowUpCircle size={12} />}
                                </div>
                                <div>
                                  <p className={`text-[10px] font-bold ${isDeposit ? 'text-slate-700' : 'text-rose-600'}`}>{isDeposit ? 'Deposit' : 'Withdrawal'}</p>
                                  <p className="text-[9px] text-slate-400">{new Date(tx.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</p>
                                </div>
                              </div>
                              <div className="text-right">
                                <p className={`text-[11px] font-black ${isDeposit ? 'text-emerald-600' : 'text-rose-600'}`}>{isDeposit ? '+' : '-'}{fmt(tx.amount)} ETB</p>
                                <span className={`text-[9px] font-bold ${tx.status === 'approved' ? 'text-emerald-500' : tx.status === 'pending' ? 'text-amber-500' : 'text-rose-500'}`}>{tx.status}</span>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
