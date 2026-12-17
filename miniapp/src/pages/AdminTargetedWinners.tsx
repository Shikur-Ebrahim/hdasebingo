import { useState, useEffect, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import {
  ArrowLeft,
  Target,
  Search,
  RefreshCw,
  X,
  CheckCircle2,
  Clock,
  Ban,
  Trophy,
  AlertCircle,
  Sparkles,
  Trash2,
  Flame,
  Layers,
  UserCheck,
  Hourglass,
} from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import { getAuthHeaders } from '../lib/api';

const API_URL = import.meta.env.VITE_API_URL || '/api';

type PatternPreference = 'random' | 'outer_corners' | 'inner_corners' | 'line';

interface UserSearchItem {
  id: string;
  telegram_id: string;
  first_name?: string;
  username?: string;
  main_balance?: number;
  bonus_balance?: number;
}

interface RoomOption {
  id: string;
  room_name: string;
  stakes?: number[];
  is_pinned?: boolean;
}

interface TargetedRule {
  id: string;
  telegram_id: string;
  room_id: string | null;
  room_name?: string | null;
  stake: number;
  target_wins: number;
  wins_achieved: number;
  duration_hours: number;
  gap_games: number;
  games_since_last_win: number;
  total_games_observed: number;
  pattern_preference: PatternPreference;
  status: 'active' | 'completed' | 'expired' | 'cancelled';
  expires_at: string;
  last_won_at?: string | null;
  last_won_game_id?: string | null;
  last_won_pattern?: string | null;
  note?: string | null;
  created_at: string;
  user?: {
    first_name?: string | null;
    username?: string | null;
    main_balance?: number;
    bonus_balance?: number;
  };
}

interface Stats {
  totalRules: number;
  activeCount: number;
  completedCount: number;
  expiredCount: number;
  totalWinsTarget: number;
  totalWinsDelivered: number;
  inCooldownCount: number;
}

const DURATION_PRESETS = [
  { label: '2h', hours: 2 },
  { label: '6h', hours: 6 },
  { label: '12h', hours: 12 },
  { label: '24h', hours: 24 },
  { label: '48h', hours: 48 },
];

const WIN_COUNT_PRESETS = [1, 2, 3, 5];
const GAP_PRESETS = [5, 10, 15, 20];

const PATTERN_OPTIONS: { value: PatternPreference; label: string; desc: string }[] = [
  { value: 'random', label: 'Random Mix', desc: '4 Corners, Middle Corners & 1 Line' },
  { value: 'outer_corners', label: '4 Corners', desc: 'Outer 4 corners only' },
  { value: 'inner_corners', label: 'Middle Corners', desc: '2nd / Inner 4 corners only' },
  { value: 'line', label: '1 Line', desc: 'Row, Column or Diagonal' },
];

function formatRemaining(expiresAt: string): string {
  const diff = new Date(expiresAt).getTime() - Date.now();
  if (diff <= 0) return 'Expired';
  const mins = Math.floor(diff / 60000);
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs >= 24) {
    const days = Math.floor(hrs / 24);
    const remH = hrs % 24;
    return `${days}d ${remH}h left`;
  }
  if (hrs > 0) return `${hrs}h ${remMins}m left`;
  return `${Math.max(1, remMins)}m left`;
}

export default function AdminTargetedWinners() {
  const { user } = useGameStore();

  const [rules, setRules] = useState<TargetedRule[]>([]);
  const [rooms, setRooms] = useState<RoomOption[]>([]);
  const [stats, setStats] = useState<Stats>({
    totalRules: 0,
    activeCount: 0,
    completedCount: 0,
    expiredCount: 0,
    totalWinsTarget: 0,
    totalWinsDelivered: 0,
    inCooldownCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'completed' | 'expired'>('all');

  // Form State
  const [userQuery, setUserQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserSearchItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedUser, setSelectedUser] = useState<UserSearchItem | null>(null);

  const [selectedRoomId, setSelectedRoomId] = useState<string>(''); // '' = All Rooms
  const [stake, setStake] = useState<string>('5');
  const [targetWins, setTargetWins] = useState<string>('1');
  const [durationHours, setDurationHours] = useState<string>('24');
  const [gapGames, setGapGames] = useState<string>('10');
  const [patternPref, setPatternPref] = useState<PatternPreference>('random');
  const [note, setNote] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  const searchTimerRef = useRef<any>(null);

  const showToast = (type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 4000);
  };

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/admin/targeted-winners?status=all`, {
        headers: getAuthHeaders(true),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to load rules');
      }
      const data = await res.json();
      setRules(data.rules || []);
      if (data.stats) setStats(data.stats);
      if (Array.isArray(data.rooms)) setRooms(data.rooms);
    } catch (err: any) {
      showToast('error', err.message || 'Failed to load data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Dynamically derive available stake pills from selected room or all rooms
  const availableStakes = (() => {
    const set = new Set<number>([5, 10, 20, 35]);
    if (selectedRoomId) {
      const rm = rooms.find((r) => r.id === selectedRoomId);
      if (rm && Array.isArray(rm.stakes)) {
        rm.stakes.forEach((s) => set.add(Number(s)));
      }
    } else {
      rooms.forEach((rm) => {
        if (Array.isArray(rm.stakes)) {
          rm.stakes.forEach((s) => set.add(Number(s)));
        }
      });
    }
    return Array.from(set).filter((n) => n > 0).sort((a, b) => a - b);
  })();

  if (!user || user.role !== 'admin') {
    return <div className="p-10 text-center font-bold text-slate-600">Access Denied</div>;
  }

  const handleUserSearchChange = (val: string) => {
    setUserQuery(val);
    setSelectedUser(null);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);

    if (!val.trim()) {
      setSearchResults([]);
      return;
    }

    searchTimerRef.current = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(
          `${API_URL}/admin/targeted-winners/search-users?q=${encodeURIComponent(val.trim())}`,
          { headers: getAuthHeaders(true) }
        );
        if (res.ok) {
          const data = await res.json();
          setSearchResults(data.users || []);
        }
      } catch {
        // silent
      } finally {
        setSearching(false);
      }
    }, 280);
  };

  const handlePickUser = (u: UserSearchItem) => {
    setSelectedUser(u);
    setUserQuery(`${u.first_name || 'Player'} (${u.telegram_id})`);
    setSearchResults([]);
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const tid = selectedUser?.telegram_id || (/^\d{4,}$/.test(userQuery.trim()) ? userQuery.trim() : '');
    if (!tid) {
      showToast('error', 'Select a player from search or enter a valid Telegram ID');
      return;
    }

    const stakeNum = Number(stake);
    const winsNum = Math.max(1, Math.floor(Number(targetWins || 1)));
    const hrsNum = Math.max(0.25, Number(durationHours || 24));
    const gapNum = winsNum > 1 ? Math.max(0, Math.floor(Number(gapGames || 10))) : 0;

    if (!stakeNum || stakeNum <= 0) {
      showToast('error', 'Please choose a valid stake');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/admin/targeted-winners`, {
        method: 'POST',
        headers: getAuthHeaders(true),
        body: JSON.stringify({
          telegram_id: tid,
          room_id: selectedRoomId || null,
          stake: stakeNum,
          target_wins: winsNum,
          duration_hours: hrsNum,
          gap_games: gapNum,
          pattern_preference: patternPref,
          note: note.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save rule');
      }

      showToast(
        'success',
        `Activated! ID ${tid} set for ${winsNum} win${winsNum > 1 ? 's' : ''} on ${stakeNum} ETB (${hrsNum}h)`
      );
      if (typeof WebApp !== 'undefined' && WebApp.HapticFeedback) {
        WebApp.HapticFeedback.notificationOccurred('success');
      }

      setSelectedUser(null);
      setUserQuery('');
      setNote('');
      await fetchData();
    } catch (err: any) {
      showToast('error', err.message || 'Failed to create rule');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelRule = async (id: string) => {
    setActingId(id);
    try {
      const res = await fetch(`${API_URL}/admin/targeted-winners/${id}/cancel`, {
        method: 'PUT',
        headers: getAuthHeaders(true),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Cancel failed');
      }
      showToast('success', 'Rule cancelled');
      await fetchData();
    } catch (err: any) {
      showToast('error', err.message || 'Cancel failed');
    } finally {
      setActingId(null);
    }
  };

  const handleDeleteRule = async (id: string) => {
    if (!confirm('Delete this targeted winner record?')) return;
    setActingId(id);
    try {
      const res = await fetch(`${API_URL}/admin/targeted-winners/${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(true),
      });
      if (!res.ok) throw new Error('Delete failed');
      showToast('success', 'Deleted');
      await fetchData();
    } catch (err: any) {
      showToast('error', err.message || 'Delete failed');
    } finally {
      setActingId(null);
    }
  };

  const visibleRules =
    statusFilter === 'all' ? rules : rules.filter((r) => r.status === statusFilter);

  const numericTargetWins = Math.max(1, Math.floor(Number(targetWins || 1)));

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col pb-10">
      {/* Toast */}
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
      <div className="bg-white px-3 py-3 shadow-sm border-b border-gray-100 flex items-center sticky top-0 z-20">
        <Link
          to="/admin"
          className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-700 active:bg-slate-200 transition-colors shrink-0"
        >
          <ArrowLeft size={18} />
        </Link>
        <div className="ml-3 flex-1 min-w-0">
          <h1 className="text-base font-black text-slate-800 leading-tight truncate">
            Targeted Player Wins
          </h1>
          <p className="text-[10px] font-semibold text-slate-400 truncate">
            Stake-based natural Bingo pattern win control
          </p>
        </div>
        <button
          type="button"
          onClick={fetchData}
          disabled={loading}
          className="w-8 h-8 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 active:scale-95 transition-all shrink-0"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      <div className="px-3 py-3 space-y-3 max-w-2xl w-full mx-auto">
        {/* Stats Strip */}
        <div className="grid grid-cols-3 gap-2">
          <div className="bg-white rounded-2xl p-2.5 border border-emerald-100 shadow-xs">
            <p className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider">Active</p>
            <p className="text-lg font-black text-emerald-600 leading-tight mt-0.5">{stats.activeCount}</p>
            <p className="text-[9px] text-slate-400 font-semibold">{stats.inCooldownCount} in gap wait</p>
          </div>
          <div className="bg-white rounded-2xl p-2.5 border border-amber-100 shadow-xs">
            <p className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider">Wins Won</p>
            <p className="text-lg font-black text-amber-600 leading-tight mt-0.5">
              {stats.totalWinsDelivered}
              <span className="text-xs text-slate-400 font-bold"> / {stats.totalWinsTarget}</span>
            </p>
            <p className="text-[9px] text-slate-400 font-semibold">Delivered / Target</p>
          </div>
          <div className="bg-white rounded-2xl p-2.5 border border-indigo-100 shadow-xs">
            <p className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider">Completed</p>
            <p className="text-lg font-black text-indigo-600 leading-tight mt-0.5">{stats.completedCount}</p>
            <p className="text-[9px] text-slate-400 font-semibold">{stats.expiredCount} expired</p>
          </div>
        </div>

        {/* Create Form Card */}
        <form
          onSubmit={handleCreateRule}
          className="bg-white rounded-2xl border border-amber-200/80 shadow-sm overflow-hidden"
        >
          <div className="px-3.5 py-2.5 bg-gradient-to-r from-amber-50 via-orange-50 to-yellow-50 border-b border-amber-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-xl bg-amber-500 text-white flex items-center justify-center shadow-xs">
                <Target size={15} />
              </div>
              <div>
                <p className="text-xs font-black text-slate-800 leading-none">Set Player Win Rule</p>
                <p className="text-[9.5px] text-slate-500 font-medium mt-0.5">
                  Calls genuine 4-Corner, Middle-Corner & 1-Line patterns
                </p>
              </div>
            </div>
            <Sparkles size={15} className="text-amber-500" />
          </div>

          <div className="p-3.5 space-y-3">
            {/* 1. User Search / Telegram ID */}
            <div className="relative">
              <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">
                Player Telegram ID or Search
              </label>
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={userQuery}
                  onChange={(e) => handleUserSearchChange(e.target.value)}
                  placeholder="Enter Telegram ID (e.g. 7229545203) or @username..."
                  className="w-full pl-8 pr-8 py-2.5 rounded-xl border border-slate-200 focus:border-amber-400 outline-none bg-slate-50 focus:bg-white text-xs font-bold text-slate-800"
                />
                {userQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setUserQuery('');
                      setSelectedUser(null);
                      setSearchResults([]);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              {/* Search Dropdown */}
              {(searching || searchResults.length > 0) && (
                <div className="mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-48 overflow-y-auto divide-y divide-slate-100">
                  {searching ? (
                    <div className="p-3 text-center text-[11px] font-bold text-slate-400">Searching...</div>
                  ) : (
                    searchResults.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => handlePickUser(u)}
                        className="w-full px-3 py-2 text-left hover:bg-amber-50 flex items-center justify-between gap-2 transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-black text-slate-800 truncate">
                            {u.first_name || 'Player'}{' '}
                            {u.username ? <span className="text-slate-400 font-semibold">@{u.username}</span> : null}
                          </p>
                          <p className="text-[10px] font-mono text-slate-500 font-bold">ID: {u.telegram_id}</p>
                        </div>
                        <span className="text-[10px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg shrink-0">
                          {Number(u.main_balance || 0).toFixed(0)} ETB
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}

              {selectedUser && (
                <div className="mt-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between text-[11px]">
                  <span className="font-black text-emerald-800 flex items-center gap-1.5 truncate">
                    <UserCheck size={13} />
                    {selectedUser.first_name || 'Player'} •{' '}
                    <span className="font-mono">{selectedUser.telegram_id}</span>
                  </span>
                  <span className="font-black text-emerald-700 shrink-0">
                    {Number(selectedUser.main_balance || 0).toFixed(0)} ETB
                  </span>
                </div>
              )}
            </div>

            {/* 2. Room Filter + Selected Stake */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">
                  Room Scope
                </label>
                <select
                  value={selectedRoomId}
                  onChange={(e) => setSelectedRoomId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:border-amber-400 outline-none bg-slate-50 text-xs font-bold text-slate-800"
                >
                  <option value="">All Rooms (Any Room)</option>
                  {rooms.map((rm) => (
                    <option key={rm.id} value={rm.id}>
                      {rm.room_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">
                  Selected Stake (ETB)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {availableStakes.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setStake(String(s))}
                      className={`px-2.5 py-1.5 rounded-xl text-xs font-black border transition-all active:scale-95 ${
                        Number(stake) === s
                          ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                  <input
                    type="number"
                    min="1"
                    value={stake}
                    onChange={(e) => setStake(e.target.value)}
                    className="w-16 px-2 py-1 rounded-xl border border-slate-200 bg-slate-50 text-xs font-black text-center text-slate-800 outline-none focus:border-amber-400"
                    placeholder="ETB"
                  />
                </div>
              </div>
            </div>

            {/* 3. Target Wins + Expiry Hours */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">
                  Win Count (1 or Above)
                </label>
                <div className="flex items-center gap-1.5">
                  {WIN_COUNT_PRESETS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => {
                        setTargetWins(String(n));
                        if (n === 1) setGapGames('0');
                        else if (Number(gapGames) === 0) setGapGames('10');
                      }}
                      className={`flex-1 py-1.5 rounded-xl text-xs font-black border transition-all active:scale-95 ${
                        numericTargetWins === n
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      {n}x
                    </button>
                  ))}
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={targetWins}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTargetWins(val);
                      if (Number(val) > 1 && Number(gapGames) === 0) {
                        setGapGames('10');
                      }
                    }}
                    className="w-14 py-1.5 px-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-black text-center text-slate-800 outline-none focus:border-indigo-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">
                  Expiry Window (Default 24h)
                </label>
                <div className="flex items-center gap-1">
                  {DURATION_PRESETS.map((d) => (
                    <button
                      key={d.hours}
                      type="button"
                      onClick={() => setDurationHours(String(d.hours))}
                      className={`flex-1 py-1.5 rounded-xl text-[11px] font-black border transition-all active:scale-95 ${
                        Number(durationHours) === d.hours
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={durationHours}
                    onChange={(e) => setDurationHours(e.target.value)}
                    className="w-14 py-1.5 px-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-black text-center text-slate-800 outline-none focus:border-emerald-400"
                    title="Hours"
                  />
                </div>
              </div>
            </div>

            {/* 4. Multi-win Cooldown Gap (shown whenever win count > 1) */}
            {numericTargetWins > 1 && (
              <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black text-indigo-800 uppercase tracking-wider flex items-center gap-1">
                    <Hourglass size={12} />
                    Wait Games After Each Win (Other Players Win In Between)
                  </span>
                  <span className="text-[10px] font-black text-indigo-600">Default: 10 games</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {GAP_PRESETS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGapGames(String(g))}
                      className={`flex-1 py-1 rounded-lg text-[11px] font-black border transition-all ${
                        Number(gapGames) === g
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-indigo-700 border-indigo-200'
                      }`}
                    >
                      {g} games
                    </button>
                  ))}
                  <input
                    type="number"
                    min="0"
                    max="200"
                    value={gapGames}
                    onChange={(e) => setGapGames(e.target.value)}
                    className="w-14 py-1 px-2 rounded-lg border border-indigo-200 bg-white text-xs font-black text-center text-indigo-900 outline-none"
                  />
                </div>
              </div>
            )}

            {/* 5. Pattern Style */}
            <div>
              <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">
                Winning Pattern Mode
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {PATTERN_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setPatternPref(opt.value)}
                    className={`p-2 rounded-xl border text-left transition-all active:scale-95 ${
                      patternPref === opt.value
                        ? 'bg-amber-50 border-amber-400 ring-1 ring-amber-400'
                        : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <p
                      className={`text-[11px] font-black leading-tight ${
                        patternPref === opt.value ? 'text-amber-800' : 'text-slate-700'
                      }`}
                    >
                      {opt.label}
                    </p>
                    <p className="text-[9px] text-slate-400 font-medium leading-tight mt-0.5">
                      {opt.desc}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            {/* Optional Note */}
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional note (e.g. VIP bonus recovery)..."
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 outline-none focus:border-amber-400"
            />

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-10 bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 hover:from-amber-600 hover:to-orange-600 active:scale-[0.98] disabled:opacity-50 text-white font-black text-xs rounded-xl flex items-center justify-center gap-2 shadow-sm transition-all"
            >
              {submitting ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <Trophy size={14} />
                  <span>
                    Activate Target Win ({stake || 5} ETB • {numericTargetWins} Win
                    {numericTargetWins > 1 ? 's' : ''} • {durationHours || 24}h)
                  </span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Filter Tabs */}
        <div className="flex items-center gap-1.5 bg-white p-1 rounded-2xl border border-slate-200 shadow-xs">
          {(['all', 'active', 'completed', 'expired'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`flex-1 py-1.5 rounded-xl text-[11px] font-black capitalize transition-all ${
                statusFilter === tab
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        {/* Rules List */}
        {loading ? (
          <div className="bg-white rounded-2xl p-8 text-center border border-slate-100">
            <div className="w-6 h-6 border-2 border-amber-500 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-xs font-bold text-slate-400 mt-2">Loading rules...</p>
          </div>
        ) : visibleRules.length === 0 ? (
          <div className="bg-white rounded-2xl p-8 text-center border border-slate-100">
            <Target size={28} className="text-slate-300 mx-auto mb-2" />
            <p className="text-xs font-black text-slate-500">No targeted winner rules found</p>
            <p className="text-[10px] text-slate-400 mt-0.5">
              Set a Telegram ID & stake above to activate pattern-assisted solo wins
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleRules.map((rule) => {
              const pct = Math.min(100, Math.round((rule.wins_achieved / rule.target_wins) * 100));
              const inCooldown =
                rule.status === 'active' &&
                rule.wins_achieved > 0 &&
                rule.games_since_last_win < rule.gap_games;

              const statusBadge =
                rule.status === 'active'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : rule.status === 'completed'
                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                  : rule.status === 'expired'
                  ? 'bg-slate-100 text-slate-500 border-slate-200'
                  : 'bg-rose-50 text-rose-600 border-rose-200';

              return (
                <div
                  key={rule.id}
                  className="bg-white rounded-2xl border border-slate-200/80 p-3 shadow-xs space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-black text-slate-800 truncate">
                          {rule.user?.first_name || 'Player'}
                        </span>
                        {rule.user?.username && (
                          <span className="text-[10px] font-bold text-slate-400">@{rule.user.username}</span>
                        )}
                        <span className="text-[10px] font-mono font-black bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded-md">
                          {rule.telegram_id}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap mt-1">
                        <span className="inline-flex items-center gap-1 text-[10px] font-black bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-lg">
                          <Flame size={10} /> {rule.stake} ETB Stake
                        </span>
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-slate-50 text-slate-600 border border-slate-200 px-2 py-0.5 rounded-lg">
                          <Layers size={10} /> {rule.room_name || 'All Rooms'}
                        </span>
                        <span className="text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200 px-2 py-0.5 rounded-lg">
                          {PATTERN_OPTIONS.find((p) => p.value === rule.pattern_preference)?.label || 'Random Mix'}
                        </span>
                      </div>
                    </div>

                    <span
                      className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full border shrink-0 ${statusBadge}`}
                    >
                      {rule.status}
                    </span>
                  </div>

                  {/* Progress + Cooldown */}
                  <div className="bg-slate-50 rounded-xl p-2 border border-slate-100 space-y-1.5">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="font-black text-slate-700">
                        Wins: {rule.wins_achieved} / {rule.target_wins}
                      </span>
                      <span className="font-bold text-slate-500 flex items-center gap-1">
                        <Clock size={11} />
                        {rule.status === 'active' ? formatRemaining(rule.expires_at) : `${rule.duration_hours}h window`}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          rule.status === 'completed' ? 'bg-indigo-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    {rule.status === 'active' && rule.target_wins > 1 && (
                      <div className="flex items-center justify-between text-[10px]">
                        <span className={inCooldown ? 'font-black text-amber-700' : 'font-black text-emerald-700'}>
                          {inCooldown
                            ? `⏳ Cooldown: ${rule.games_since_last_win} / ${rule.gap_games} games waited`
                            : '✅ Ready on next game player joins'}
                        </span>
                        <span className="text-slate-400 font-semibold">
                          Observed: {rule.total_games_observed} games
                        </span>
                      </div>
                    )}

                    {rule.last_won_pattern && (
                      <p className="text-[10px] font-bold text-emerald-700">
                        🏆 Last Win Pattern: {rule.last_won_pattern}
                        {rule.last_won_at ? ` • ${new Date(rule.last_won_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
                      </p>
                    )}

                    {rule.note && <p className="text-[10px] text-slate-500 italic">Note: {rule.note}</p>}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center justify-end gap-2">
                    {rule.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => handleCancelRule(rule.id)}
                        disabled={actingId === rule.id}
                        className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 text-[11px] font-black flex items-center gap-1 active:scale-95 transition-all"
                      >
                        <Ban size={12} />
                        <span>Stop Rule</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteRule(rule.id)}
                      disabled={actingId === rule.id}
                      className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-[11px] font-black flex items-center gap-1 active:scale-95 transition-all"
                    >
                      <Trash2 size={12} />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
