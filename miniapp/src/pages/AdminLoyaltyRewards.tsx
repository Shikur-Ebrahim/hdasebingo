import { useState, useEffect, useRef } from 'react';
import { 
  ArrowLeft, Gift, Search, RefreshCw, X, CheckCircle2, Clock, 
  Ban, Coins, UserCheck, AlertCircle, Sparkles, Send
} from 'lucide-react';
import { Link } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import { useGameStore } from '../store/gameStore';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface UserItem {
  id: string;
  telegram_id: string;
  first_name?: string;
  username?: string;
  main_balance?: number;
  bonus_balance?: number;
}

interface LoyaltyReward {
  id: string;
  telegram_id: string;
  amount: number;
  title: string;
  message: string;
  status: 'pending' | 'claimed' | 'revoked';
  created_at: string;
  claimed_at?: string | null;
  created_by?: string | null;
  user?: {
    first_name?: string;
    username?: string;
    main_balance?: number;
    bonus_balance?: number;
  };
}

interface Stats {
  totalGranted: number;
  totalClaimed: number;
  totalPending: number;
  totalRevoked: number;
  totalAmountGranted: number;
  totalAmountClaimed: number;
  totalAmountPending: number;
}

const PRESET_AMOUNTS = [25, 50, 100, 200, 500];

export default function AdminLoyaltyRewards() {
  const { user } = useGameStore();

  const [rewards, setRewards] = useState<LoyaltyReward[]>([]);
  const [stats, setStats] = useState<Stats>({
    totalGranted: 0,
    totalClaimed: 0,
    totalPending: 0,
    totalRevoked: 0,
    totalAmountGranted: 0,
    totalAmountClaimed: 0,
    totalAmountPending: 0,
  });
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'claimed' | 'revoked'>('all');

  // Search & Grant Form State
  const [userQuery, setUserQuery] = useState('');
  const [userSearchResults, setUserSearchResults] = useState<UserItem[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [selectedUser, setSelectedUser] = useState<UserItem | null>(null);

  const [amount, setAmount] = useState<string>('50');
  const [title, setTitle] = useState('የታማኝነት ሽልማት');
  const [message, setMessage] = useState('ውድ ደንበኛችን፣ በጨዋታችን ላይ ላሳዩት ታማኝነት የተበረከተ ልዩ የቦነስ ሽልማት!');
  const [granting, setGranting] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const searchTimeoutRef = useRef<any>(null);

  const getHeaders = () => {
    const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
    const pwaToken = typeof window !== 'undefined' 
      ? (localStorage.getItem('hdase_pwa_token') || localStorage.getItem('pwa_token')) 
      : null;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (initData) headers['x-telegram-init-data'] = initData;
    if (pwaToken) headers['x-pwa-token'] = pwaToken;
    return headers;
  };

  const showToast = (type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 4500);
  };

  const fetchRewards = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/admin/loyalty-rewards`, { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setRewards(data.rewards || []);
        if (data.stats) setStats(data.stats);
      } else {
        const err = await res.json().catch(() => ({}));
        showToast('error', err.error || 'Failed to fetch loyalty rewards');
      }
    } catch {
      showToast('error', 'Network error fetching loyalty rewards');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRewards();
  }, []);

  // Handle user search debounce
  const handleUserSearchChange = (val: string) => {
    setUserQuery(val);
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);

    if (!val.trim()) {
      setUserSearchResults([]);
      setSearchingUsers(false);
      return;
    }

    setSearchingUsers(true);
    searchTimeoutRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`${API_URL}/admin/users?search=${encodeURIComponent(val.trim())}&limit=10`, {
          headers: getHeaders(),
        });
        if (res.ok) {
          const data = await res.json();
          setUserSearchResults(data.users || []);
        } else {
          setUserSearchResults([]);
        }
      } catch {
        setUserSearchResults([]);
      } finally {
        setSearchingUsers(false);
      }
    }, 350);
  };

  const handleSelectUser = (u: UserItem) => {
    setSelectedUser(u);
    setUserQuery('');
    setUserSearchResults([]);
  };

  const handleGrantReward = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) {
      showToast('error', 'Please search and select a target player');
      return;
    }
    const numAmount = Number(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      showToast('error', 'Please enter a valid bonus amount greater than 0');
      return;
    }

    setGranting(true);
    try {
      const res = await fetch(`${API_URL}/admin/loyalty-rewards`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({
          telegram_id: selectedUser.telegram_id,
          amount: numAmount,
          title: title.trim() || 'የታማኝነት ሽልማት',
          message: message.trim() || 'ውድ ደንበኛችን፣ በጨዋታችን ላይ ላሳዩት ታማኝነት የተበረከተ ልዩ የቦነስ ሽልማት!',
        }),
      });

      const data = await res.json();
      if (res.ok) {
        showToast('success', data.message || `Granted ${numAmount} ETB loyalty reward!`);
        setSelectedUser(null);
        setAmount('50');
        fetchRewards();
      } else {
        showToast('error', data.error || 'Failed to grant loyalty reward');
      }
    } catch {
      showToast('error', 'Network error granting reward');
    } finally {
      setGranting(false);
    }
  };

  const handleRevoke = async (rewardId: string) => {
    if (!window.confirm('Are you sure you want to revoke this pending reward?')) return;
    setRevokingId(rewardId);
    try {
      const res = await fetch(`${API_URL}/admin/loyalty-rewards/${rewardId}`, {
        method: 'DELETE',
        headers: getHeaders(),
      });
      const data = await res.json();
      if (res.ok) {
        showToast('success', 'Reward revoked successfully');
        fetchRewards();
      } else {
        showToast('error', data.error || 'Failed to revoke reward');
      }
    } catch {
      showToast('error', 'Network error revoking reward');
    } finally {
      setRevokingId(null);
    }
  };

  if (!user || (user.role !== 'admin' && user.role !== 'worker')) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-50 text-slate-600 font-bold">
        Access Denied
      </div>
    );
  }

  const filteredRewards = rewards.filter(r => {
    if (statusFilter === 'all') return true;
    return r.status === statusFilter;
  });

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 pb-16">
      {/* HEADER */}
      <div className="bg-white border-b border-gray-200 sticky top-0 z-30 px-4 py-3.5 flex items-center justify-between shadow-sm">
        <div className="flex items-center space-x-3">
          <Link
            to="/admin"
            className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center text-slate-600 active:scale-95 transition-all"
          >
            <ArrowLeft size={18} />
          </Link>
          <div>
            <h1 className="font-black text-base text-slate-900 flex items-center gap-1.5">
              <Gift className="text-pink-600" size={18} />
              Loyalty Rewards
            </h1>
            <p className="text-[11px] font-semibold text-slate-500">
              የታማኝነት ሽልማት — Gift Custom Bonus to Players
            </p>
          </div>
        </div>
        <button
          onClick={fetchRewards}
          disabled={loading}
          className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center text-slate-600 active:scale-95 transition-all"
        >
          <RefreshCw size={16} className={loading ? 'animate-spin text-pink-600' : ''} />
        </button>
      </div>

      {/* TOAST ALERT */}
      {toast && (
        <div className="fixed top-16 left-4 right-4 z-50 animate-bounce">
          <div
            className={`p-3.5 rounded-2xl shadow-xl border flex items-center space-x-2.5 text-xs font-bold ${
              toast.type === 'success'
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                : 'bg-rose-50 border-rose-300 text-rose-800'
            }`}
          >
            {toast.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
            <span className="flex-1">{toast.msg}</span>
            <button onClick={() => setToast(null)} className="opacity-60 hover:opacity-100">
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      <div className="max-w-2xl mx-auto p-4 space-y-5">
        {/* STATS OVERVIEW CARDS */}
        <div className="grid grid-cols-3 gap-2.5">
          <div className="bg-gradient-to-br from-pink-500 to-rose-600 text-white rounded-2xl p-3.5 shadow-sm">
            <div className="flex items-center justify-between text-pink-100 text-[11px] font-bold">
              <span>Total Granted</span>
              <Gift size={14} />
            </div>
            <div className="text-xl font-black mt-1">{stats.totalGranted}</div>
            <div className="text-[10px] font-semibold text-pink-100/90 mt-0.5">
              {stats.totalAmountGranted.toLocaleString()} ETB
            </div>
          </div>

          <div className="bg-white rounded-2xl p-3.5 border border-gray-100 shadow-sm">
            <div className="flex items-center justify-between text-emerald-600 text-[11px] font-bold">
              <span>Claimed</span>
              <CheckCircle2 size={14} />
            </div>
            <div className="text-xl font-black text-slate-800 mt-1">{stats.totalClaimed}</div>
            <div className="text-[10px] font-semibold text-emerald-600 mt-0.5">
              {stats.totalAmountClaimed.toLocaleString()} ETB
            </div>
          </div>

          <div className="bg-white rounded-2xl p-3.5 border border-gray-100 shadow-sm">
            <div className="flex items-center justify-between text-amber-500 text-[11px] font-bold">
              <span>Pending</span>
              <Clock size={14} />
            </div>
            <div className="text-xl font-black text-slate-800 mt-1">{stats.totalPending}</div>
            <div className="text-[10px] font-semibold text-amber-600 mt-0.5">
              {stats.totalAmountPending.toLocaleString()} ETB
            </div>
          </div>
        </div>

        {/* GRANT REWARD FORM */}
        <div className="bg-white rounded-3xl p-5 border border-gray-200/80 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-slate-800 flex items-center gap-2">
              <Sparkles className="text-pink-600" size={17} />
              Grant Loyalty Bonus to Player
            </h2>
            <span className="text-[11px] font-bold text-pink-600 bg-pink-50 px-2 py-0.5 rounded-full">
              Instant Telegram & Home Alert
            </span>
          </div>

          <form onSubmit={handleGrantReward} className="space-y-4">
            {/* USER SEARCH & SELECTION */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-600">Target Player</label>
              {!selectedUser ? (
                <div className="relative">
                  <div className="relative">
                    <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Search player name, @username, or Telegram ID..."
                      value={userQuery}
                      onChange={(e) => handleUserSearchChange(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-2xl pl-10 pr-9 py-2.5 text-xs font-semibold text-slate-800 outline-none focus:border-pink-500 focus:bg-white transition-all"
                    />
                    {userQuery && (
                      <button
                        type="button"
                        onClick={() => handleUserSearchChange('')}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>

                  {/* Dropdown Results */}
                  {userSearchResults.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-slate-200 rounded-2xl shadow-xl max-h-56 overflow-y-auto z-20 p-1 divide-y divide-gray-50">
                      {userSearchResults.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => handleSelectUser(u)}
                          className="w-full text-left p-2.5 hover:bg-pink-50 rounded-xl flex items-center justify-between transition-all"
                        >
                          <div className="flex items-center space-x-2.5">
                            <div className="w-8 h-8 rounded-full bg-pink-100 text-pink-700 font-black text-xs flex items-center justify-center">
                              {u.first_name ? u.first_name.charAt(0).toUpperCase() : 'U'}
                            </div>
                            <div>
                              <div className="font-bold text-xs text-slate-800">
                                {u.first_name || 'Player'}{' '}
                                {u.username && <span className="text-slate-400 font-normal">@{u.username}</span>}
                              </div>
                              <div className="text-[10px] text-slate-400 font-mono">ID: {u.telegram_id}</div>
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-[11px] font-bold text-slate-700">{u.main_balance || 0} ETB</div>
                            <div className="text-[10px] text-pink-600 font-semibold">{u.bonus_balance || 0} Bonus</div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}

                  {searchingUsers && (
                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 text-pink-600">
                      <RefreshCw size={14} className="animate-spin" />
                    </div>
                  )}
                </div>
              ) : (
                /* Selected User Badge */
                <div className="bg-pink-50/70 border border-pink-200 rounded-2xl p-3 flex items-center justify-between">
                  <div className="flex items-center space-x-3">
                    <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-pink-500 to-rose-500 text-white font-black text-sm flex items-center justify-center shadow-sm">
                      {selectedUser.first_name ? selectedUser.first_name.charAt(0).toUpperCase() : 'U'}
                    </div>
                    <div>
                      <div className="font-black text-xs text-slate-900 flex items-center gap-1.5">
                        <UserCheck size={14} className="text-pink-600" />
                        {selectedUser.first_name || 'Player'}{' '}
                        {selectedUser.username && (
                          <span className="text-slate-500 font-normal">@{selectedUser.username}</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                        Telegram ID: <span className="font-bold text-slate-700">{selectedUser.telegram_id}</span>
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        Main: <span className="font-bold text-slate-700">{selectedUser.main_balance || 0} ETB</span> | Bonus: <span className="font-bold text-pink-600">{selectedUser.bonus_balance || 0} ETB</span>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedUser(null)}
                    className="w-8 h-8 rounded-full bg-white border border-pink-200 flex items-center justify-center text-slate-500 hover:text-rose-600 hover:border-rose-200 active:scale-95 transition-all shadow-sm"
                    title="Change target user"
                  >
                    <X size={15} />
                  </button>
                </div>
              )}
            </div>

            {/* AMOUNT SELECTION */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-600 flex items-center justify-between">
                <span>Bonus Amount (ETB)</span>
                <span className="text-pink-600 font-semibold text-[11px]">Added directly to Bonus Balance</span>
              </label>

              {/* Presets */}
              <div className="grid grid-cols-5 gap-1.5">
                {PRESET_AMOUNTS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setAmount(String(p))}
                    className={`py-2 rounded-xl text-xs font-black transition-all active:scale-95 ${
                      amount === String(p)
                        ? 'bg-pink-600 text-white shadow-md shadow-pink-600/20'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {p} ETB
                  </button>
                ))}
              </div>

              {/* Custom Input */}
              <div className="relative mt-1.5">
                <Coins size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-500" />
                <input
                  type="number"
                  min="1"
                  step="any"
                  placeholder="Custom amount (e.g. 50)"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-2xl pl-10 pr-14 py-2.5 text-xs font-black text-slate-800 outline-none focus:border-pink-500 focus:bg-white transition-all"
                />
                <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                  ETB
                </span>
              </div>
            </div>

            {/* TITLE & MESSAGE */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-600">Reward Title (Amharic)</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="የታማኝነት ሽልማት"
                className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2 text-xs font-bold text-slate-800 outline-none focus:border-pink-500 focus:bg-white"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-600">Congratulation Message (Amharic)</label>
              <textarea
                rows={2}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="ውድ ደንበኛችን፣ በጨዋታችን ላይ ላሳዩት ታማኝነት የተበረከተ ልዩ የቦነስ ሽልማት!"
                className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-pink-500 focus:bg-white resize-none"
              />
            </div>

            {/* SUBMIT BUTTON */}
            <button
              type="submit"
              disabled={granting || !selectedUser || !amount || Number(amount) <= 0}
              className="w-full py-3.5 rounded-2xl font-black text-xs text-white bg-gradient-to-r from-pink-600 to-rose-600 shadow-lg shadow-pink-600/30 flex items-center justify-center space-x-2 active:scale-98 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {granting ? (
                <>
                  <RefreshCw size={15} className="animate-spin" />
                  <span>Granting & Notifying...</span>
                </>
              ) : (
                <>
                  <Send size={15} />
                  <span>🎁 Grant Loyalty Reward ({amount || 0} ETB)</span>
                </>
              )}
            </button>
          </form>
        </div>

        {/* REWARDS HISTORY & MANAGEMENT */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-black text-slate-800 uppercase tracking-wider">
              Rewards History ({filteredRewards.length})
            </h2>

            {/* Filter Tabs */}
            <div className="flex bg-slate-200/80 p-0.5 rounded-xl text-[11px] font-bold">
              {(['all', 'pending', 'claimed', 'revoked'] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setStatusFilter(tab)}
                  className={`px-2.5 py-1 rounded-lg capitalize transition-all ${
                    statusFilter === tab ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="p-8 text-center bg-white rounded-2xl border border-gray-100">
              <RefreshCw size={20} className="animate-spin text-pink-600 mx-auto mb-2" />
              <p className="text-xs font-bold text-slate-500">Loading loyalty rewards...</p>
            </div>
          ) : filteredRewards.length === 0 ? (
            <div className="p-8 text-center bg-white rounded-2xl border border-gray-100">
              <Gift size={28} className="text-slate-300 mx-auto mb-2" />
              <p className="text-xs font-bold text-slate-500">No loyalty rewards found</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredRewards.map((r) => {
                const isPending = r.status === 'pending';
                const isClaimed = r.status === 'claimed';
                const isRevoked = r.status === 'revoked';

                return (
                  <div
                    key={r.id}
                    className="bg-white rounded-2xl p-3.5 border border-gray-200/70 shadow-sm flex flex-col space-y-2.5 transition-all"
                  >
                    <div className="flex items-start justify-between">
                      <div className="flex items-center space-x-2.5">
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center font-black text-xs ${
                            isClaimed
                              ? 'bg-emerald-100 text-emerald-700'
                              : isPending
                              ? 'bg-amber-100 text-amber-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          <Gift size={16} />
                        </div>
                        <div>
                          <div className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                            <span>{r.user?.first_name || 'Player'}</span>
                            {r.user?.username && (
                              <span className="text-[11px] text-slate-400 font-normal">@{r.user.username}</span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono">ID: {r.telegram_id}</div>
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="text-sm font-black text-pink-600">+{r.amount} ETB</div>
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full mt-0.5 ${
                            isClaimed
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : isPending
                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {isClaimed && <CheckCircle2 size={10} />}
                          {isPending && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />}
                          {isRevoked && <Ban size={10} />}
                          {r.status.toUpperCase()}
                        </span>
                      </div>
                    </div>

                    <div className="text-[11px] font-medium text-slate-600 bg-slate-50 p-2 rounded-xl">
                      <span className="font-bold text-slate-800">{r.title}: </span>
                      {r.message}
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1 border-t border-gray-50">
                      <div>
                        Granted: {new Date(r.created_at).toLocaleDateString()} at{' '}
                        {new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        {r.created_by && ` by ${r.created_by}`}
                      </div>
                      {isClaimed && r.claimed_at && (
                        <div className="text-emerald-600 font-bold">
                          Claimed: {new Date(r.claimed_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      )}
                      {isPending && (
                        <button
                          type="button"
                          onClick={() => handleRevoke(r.id)}
                          disabled={revokingId === r.id}
                          className="text-rose-600 hover:text-rose-700 font-bold hover:underline disabled:opacity-50"
                        >
                          {revokingId === r.id ? 'Revoking...' : 'Revoke'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
