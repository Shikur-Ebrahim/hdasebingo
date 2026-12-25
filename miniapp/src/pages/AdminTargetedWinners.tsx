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
  ChevronDown,
  Globe,
  Building2,
  Check,
  Shuffle,
  Maximize2,
  Grid,
  Minus,
  Plus,
  Coins,
  Users,
  Copy,
  TrendingUp,
  Bot,
  ShieldCheck,
  Power,
  RotateCcw,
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

interface UnwonDepositorItem {
  id: string;
  telegram_id: string;
  first_name: string;
  username: string | null;
  main_balance: number;
  bonus_balance: number;
  total_wins: number;
  total_games: number;
  total_deposited: number;
  deposit_count: number;
  last_deposit_at: string | null;
  total_withdrawn: number;
  withdrawal_count: number;
  has_active_rule: boolean;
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
  queue_position?: number | null;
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

interface StakeSystemWindowRule {
  enabled: boolean;
  start_hour: number;
  end_hour: number;
}

interface SystemWinWindowState {
  enabled: boolean;
  start_hour: number;
  end_hour: number;
  stakes: number[];
  stake_windows: Record<string, StakeSystemWindowRule>;
  known_stakes: number[];
  active_stakes_now: number[];
  is_active_now: boolean;
  current_eat_hour: number;
  current_eat_time: string;
}

const HOUR_OPTIONS_START = Array.from({ length: 24 }, (_, h) => ({
  value: h,
  label: `${String(h).padStart(2, '0')}:00`,
}));

const HOUR_OPTIONS_END = Array.from({ length: 25 }, (_, h) => ({
  value: h,
  label: h === 24 ? '24:00' : `${String(h).padStart(2, '0')}:00`,
})).slice(1); // 01:00 .. 24:00

function isHourInWindowLocal(hour: number, startHour: number, endHour: number): boolean {
  if (startHour === endHour) return true;
  if (startHour < endHour) return hour >= startHour && hour < endHour;
  return hour >= startHour || hour < endHour;
}

const DURATION_PRESETS = [
  { label: '2 Hours', short: '2h', hours: 2 },
  { label: '6 Hours', short: '6h', hours: 6 },
  { label: '12 Hours', short: '12h', hours: 12 },
  { label: '24 Hours', short: '24h', hours: 24 },
  { label: '48 Hours', short: '48h', hours: 48 },
];

const WIN_COUNT_PRESETS = [1, 2, 3, 5];
const GAP_PRESETS = [5, 10, 15, 20];

const PATTERN_OPTIONS: {
  value: PatternPreference;
  label: string;
  desc: string;
  icon: any;
  accent: string;
}[] = [
  {
    value: 'random',
    label: 'Random Mix',
    desc: '6 Official Patterns (Middle, Diag & Corners)',
    icon: Shuffle,
    accent: 'text-amber-600 bg-amber-100',
  },
  {
    value: 'outer_corners',
    label: '4 Corners',
    desc: 'Outer 4 corners pattern',
    icon: Maximize2,
    accent: 'text-emerald-600 bg-emerald-100',
  },
  {
    value: 'inner_corners',
    label: 'Center Corners',
    desc: 'Inner 4 center corners frame',
    icon: Grid,
    accent: 'text-indigo-600 bg-indigo-100',
  },
  {
    value: 'line',
    label: 'Middle / Diag',
    desc: 'Middle Vertical, Middle Horizontal or Diagonal',
    icon: Minus,
    accent: 'text-rose-600 bg-rose-100',
  },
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
  const [showRoomSheet, setShowRoomSheet] = useState(false);
  const [roomSearch, setRoomSearch] = useState('');

  const [stake, setStake] = useState<string>('5');
  const [showCustomStake, setShowCustomStake] = useState(false);
  const [targetWins, setTargetWins] = useState<string>('1');
  const [durationHours, setDurationHours] = useState<string>('24');
  const [gapGames, setGapGames] = useState<string>('10');
  const [patternPref, setPatternPref] = useState<PatternPreference>('random');
  const [note, setNote] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // Daily 24h System-Player-Only Win Window state
  const [sysWindow, setSysWindow] = useState<SystemWinWindowState>({
    enabled: false,
    start_hour: 14,
    end_hour: 20,
    stakes: [],
    stake_windows: {
      '5': { enabled: false, start_hour: 14, end_hour: 20 },
      '10': { enabled: false, start_hour: 14, end_hour: 20 },
      '20': { enabled: false, start_hour: 14, end_hour: 20 },
      '50': { enabled: false, start_hour: 6, end_hour: 24 },
    },
    known_stakes: [5, 10, 20, 50],
    active_stakes_now: [],
    is_active_now: false,
    current_eat_hour: new Date(Date.now() + 3 * 3600 * 1000).getUTCHours(),
    current_eat_time: '--:-- EAT',
  });
  const [savingSysWindow, setSavingSysWindow] = useState(false);
  const [sysPanelExpanded, setSysPanelExpanded] = useState(true);

  // Zero-Win Depositors Analysis Modal state (read-only lookup & ID copy, fast 10-per-page loading)
  const [showDepositorsSheet, setShowDepositorsSheet] = useState(false);
  const [depThreshold, setDepThreshold] = useState<string>('500');
  const [depOp, setDepOp] = useState<'gte' | 'lte'>('gte');
  const [depWinFilter, setDepWinFilter] = useState<'zero' | 'all'>('zero');
  const [depWdOp, setDepWdOp] = useState<'all' | 'lte' | 'gte'>('all');
  const [depWdThreshold, setDepWdThreshold] = useState<string>('300');
  const [depSearch, setDepSearch] = useState('');
  const [depLoading, setDepLoading] = useState(false);
  const [depLoadingMore, setDepLoadingMore] = useState(false);
  const [depHasMore, setDepHasMore] = useState(false);
  const [depPlayers, setDepPlayers] = useState<UnwonDepositorItem[]>([]);
  const [depSummary, setDepSummary] = useState({ total_matching: 0, total_deposits_sum: 0, total_withdrawals_sum: 0 });
  const [copiedDepId, setCopiedDepId] = useState<string | null>(null);

  const searchTimerRef = useRef<any>(null);
  const depFetchTimerRef = useRef<any>(null);
  const depRequestSeqRef = useRef(0);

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
      if (data.systemWindow) setSysWindow(data.systemWindow);
    } catch (err: any) {
      showToast('error', err.message || 'Failed to load data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const fetchZeroWinDepositors = useCallback(
    async (opts?: {
      threshold?: string;
      op?: 'gte' | 'lte';
      winFilter?: 'zero' | 'all';
      wdOp?: 'all' | 'lte' | 'gte';
      wdThreshold?: string;
      q?: string;
      offset?: number;
      append?: boolean;
    }) => {
      const th = opts?.threshold ?? depThreshold;
      const opVal = opts?.op ?? depOp;
      const wfVal = opts?.winFilter ?? depWinFilter;
      const wdOpVal = opts?.wdOp ?? depWdOp;
      const wdThVal = opts?.wdThreshold ?? depWdThreshold;
      const qVal = opts?.q ?? depSearch;
      const offsetVal = Math.max(0, opts?.offset ?? 0);
      const isAppend = Boolean(opts?.append && offsetVal > 0);
      const pageSize = 10;

      const reqSeq = ++depRequestSeqRef.current;
      if (isAppend) setDepLoadingMore(true);
      else setDepLoading(true);

      try {
        const params = new URLSearchParams({
          threshold: String(Math.max(0, Number(th || 0))),
          op: opVal,
          win_filter: wfVal,
          wd_op: wdOpVal,
          wd_threshold: String(Math.max(0, Number(wdThVal || 0))),
          limit: String(pageSize),
          offset: String(offsetVal),
        });
        if (qVal.trim()) params.set('q', qVal.trim());

        const res = await fetch(`${API_URL}/admin/targeted-winners/zero-win-depositors?${params.toString()}`, {
          headers: getAuthHeaders(true),
        });
        if (reqSeq !== depRequestSeqRef.current) return;
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          throw new Error(d.error || 'Failed to analyze depositors');
        }
        const data = await res.json();
        if (reqSeq !== depRequestSeqRef.current) return;

        const incoming: UnwonDepositorItem[] = data.players || [];
        const totalMatching = Number(data.summary?.total_matching || 0);

        if (isAppend) {
          setDepPlayers((prev) => {
            const seen = new Set(prev.map((x) => x.telegram_id));
            const next = [...prev];
            for (const item of incoming) {
              if (!seen.has(item.telegram_id)) {
                seen.add(item.telegram_id);
                next.push(item);
              }
            }
            setDepHasMore(
              typeof data.summary?.has_more === 'boolean'
                ? data.summary.has_more
                : next.length < totalMatching
            );
            return next;
          });
        } else {
          setDepPlayers(incoming);
          setDepHasMore(
            typeof data.summary?.has_more === 'boolean'
              ? data.summary.has_more
              : incoming.length < totalMatching
          );
        }

        setDepSummary({
          total_matching: totalMatching,
          total_deposits_sum: Number(data.summary?.total_deposits_sum || 0),
          total_withdrawals_sum: Number(data.summary?.total_withdrawals_sum || 0),
        });
      } catch (err: any) {
        if (reqSeq === depRequestSeqRef.current) {
          showToast('error', err.message || 'Analysis failed');
        }
      } finally {
        if (reqSeq === depRequestSeqRef.current) {
          setDepLoading(false);
          setDepLoadingMore(false);
        }
      }
    },
    [depThreshold, depOp, depWinFilter, depWdOp, depWdThreshold, depSearch]
  );

  useEffect(() => {
    if (!showDepositorsSheet) return;
    if (depFetchTimerRef.current) clearTimeout(depFetchTimerRef.current);
    depFetchTimerRef.current = setTimeout(() => {
      fetchZeroWinDepositors({ offset: 0, append: false });
    }, 220);
    return () => {
      if (depFetchTimerRef.current) clearTimeout(depFetchTimerRef.current);
    };
  }, [showDepositorsSheet, depThreshold, depOp, depWinFilter, depWdOp, depWdThreshold, depSearch, fetchZeroWinDepositors]);

  const saveSystemWindow = async (nextState?: SystemWinWindowState, customToast?: string) => {
    const target = nextState || sysWindow;
    setSavingSysWindow(true);
    try {
      const res = await fetch(`${API_URL}/admin/targeted-winners/system-window`, {
        method: 'PUT',
        headers: getAuthHeaders(true),
        body: JSON.stringify({
          enabled: target.enabled,
          start_hour: target.start_hour,
          end_hour: target.end_hour,
          stakes: target.stakes,
          stake_windows: target.stake_windows,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save system schedule');
      if (data.systemWindow) setSysWindow(data.systemWindow);
      showToast(
        'success',
        customToast ||
          (target.enabled
            ? 'Daily System-Win Schedule saved!'
            : 'All stakes set to Normal Game (OFF)')
      );
      if (typeof WebApp !== 'undefined' && WebApp.HapticFeedback) {
        WebApp.HapticFeedback.notificationOccurred('success');
      }
    } catch (err: any) {
      showToast('error', err.message || 'Failed to update schedule');
    } finally {
      setSavingSysWindow(false);
    }
  };

  const toggleSingleStakeWindow = async (stakeVal: number, idx: number) => {
    const ordered = sysWindow.known_stakes.length > 0 ? sysWindow.known_stakes : [5, 10, 20, 50];
    const key = String(stakeVal);
    const currentlyActive =
      sysWindow.enabled && Boolean(sysWindow.stake_windows[key]?.enabled);
    const nextEnabled = !currentlyActive;

    const nextWindows: Record<string, StakeSystemWindowRule> = {};
    ordered.forEach((s, i) => {
      const k = String(s);
      const is4th = i === 3;
      const existing = sysWindow.stake_windows[k] || {
        enabled: false,
        start_hour: is4th ? 6 : 14,
        end_hour: is4th ? 24 : 20,
      };
      // If master was previously OFF, keep all OTHER stakes OFF (Normal Game) unless already explicitly active
      nextWindows[k] = {
        ...existing,
        enabled: k === key ? nextEnabled : sysWindow.enabled ? existing.enabled : false,
      };
    });

    const anyStakeOn = Object.values(nextWindows).some((r) => r.enabled);
    const nextState: SystemWinWindowState = {
      ...sysWindow,
      enabled: anyStakeOn,
      stake_windows: nextWindows,
    };
    setSysWindow(nextState);
    const rule = nextWindows[key];
    await saveSystemWindow(
      nextState,
      nextEnabled
        ? `${stakeVal} ETB set to System Only (${String(rule.start_hour).padStart(2, '0')}:00–${String(rule.end_hour).padStart(2, '0')}:00)`
        : `${stakeVal} ETB released to Normal Game`
    );
  };

  const toggleAllStakesMaster = async () => {
    const ordered = sysWindow.known_stakes.length > 0 ? sysWindow.known_stakes : [5, 10, 20, 50];
    const activeCount = ordered.filter(
      (s) => sysWindow.enabled && sysWindow.stake_windows[String(s)]?.enabled
    ).length;
    const turnAllOn = activeCount === 0;

    const nextWindows: Record<string, StakeSystemWindowRule> = {};
    ordered.forEach((s, i) => {
      const k = String(s);
      const is4th = i === 3;
      const existing = sysWindow.stake_windows[k] || {
        enabled: false,
        start_hour: is4th ? 6 : 14,
        end_hour: is4th ? 24 : 20,
      };
      nextWindows[k] = { ...existing, enabled: turnAllOn };
    });

    const nextState: SystemWinWindowState = {
      ...sysWindow,
      enabled: turnAllOn,
      stake_windows: nextWindows,
    };
    setSysWindow(nextState);
    await saveSystemWindow(
      nextState,
      turnAllOn
        ? 'All stakes ON for scheduled System-Only hours!'
        : 'All stakes turned OFF (Normal Game)'
    );
  };

  const resetSystemWindowDefaults = () => {
    const ordered = sysWindow.known_stakes.length > 0 ? sysWindow.known_stakes : [5, 10, 20, 50];
    const nextWindows: Record<string, StakeSystemWindowRule> = {};
    ordered.forEach((sVal, idx) => {
      const k = String(sVal);
      const keepOn = sysWindow.enabled && Boolean(sysWindow.stake_windows[k]?.enabled);
      nextWindows[k] =
        idx === 3
          ? { enabled: keepOn, start_hour: 6, end_hour: 24 }
          : { enabled: keepOn, start_hour: 14, end_hour: 20 };
    });
    setSysWindow((prev) => ({
      ...prev,
      start_hour: 14,
      end_hour: 20,
      stake_windows: nextWindows,
    }));
  };

  const applyIntervalToAllStakes = (startH: number, endH: number) => {
    const ordered = sysWindow.known_stakes.length > 0 ? sysWindow.known_stakes : [5, 10, 20, 50];
    const nextWindows: Record<string, StakeSystemWindowRule> = { ...sysWindow.stake_windows };
    ordered.forEach((sVal) => {
      const k = String(sVal);
      nextWindows[k] = {
        enabled: nextWindows[k]?.enabled ?? false,
        start_hour: startH,
        end_hour: endH,
      };
    });
    setSysWindow((prev) => ({
      ...prev,
      start_hour: startH,
      end_hour: endH,
      stake_windows: nextWindows,
    }));
  };

  const handleCopyDepositorId = async (tid: string) => {
    try {
      await navigator.clipboard.writeText(tid);
      setCopiedDepId(tid);
      showToast('success', `Copied ID ${tid}`);
      if (typeof WebApp !== 'undefined' && WebApp.HapticFeedback) {
        WebApp.HapticFeedback.impactOccurred('light');
      }
      setTimeout(() => setCopiedDepId(null), 2000);
    } catch {
      showToast('success', `Telegram ID: ${tid}`);
    }
  };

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
    return Array.from(set)
      .filter((n) => n > 0)
      .sort((a, b) => a - b);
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
    const tid =
      selectedUser?.telegram_id || (/^\d{4,}$/.test(userQuery.trim()) ? userQuery.trim() : '');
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
      showToast('success', 'Rule stopped');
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
  const selectedRoomObj = rooms.find((r) => r.id === selectedRoomId) || null;
  const filteredRooms = rooms.filter((rm) =>
    rm.room_name.toLowerCase().includes(roomSearch.trim().toLowerCase())
  );

  const updateWinCount = (nextVal: number) => {
    const clamped = Math.max(1, Math.min(100, Math.floor(nextVal)));
    setTargetWins(String(clamped));
    if (clamped === 1) setGapGames('0');
    else if (Number(gapGames) === 0) setGapGames('10');
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col pb-12">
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
      <div className="bg-white/95 backdrop-blur-md px-3.5 py-3 shadow-xs border-b border-slate-100 flex items-center sticky top-0 z-20">
        <Link
          to="/admin"
          className="w-9 h-9 rounded-2xl bg-slate-100 flex items-center justify-center text-slate-700 active:scale-95 transition-all shrink-0"
        >
          <ArrowLeft size={18} />
        </Link>
        <div className="ml-3 flex-1 min-w-0">
          <h1 className="text-[15px] font-black text-slate-800 leading-tight truncate">
            Targeted Player Wins
          </h1>
          <p className="text-[10px] font-semibold text-slate-400 truncate">
            Stake & pattern win scheduler
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowDepositorsSheet(true)}
            className="h-9 px-2.5 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-center gap-1.5 text-indigo-700 text-[11px] font-black active:scale-95 transition-all shrink-0"
          >
            <Users size={14} />
            <span>Players ({depThreshold || 500}+)</span>
          </button>
          <button
            type="button"
            onClick={fetchData}
            disabled={loading}
            className="w-9 h-9 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 active:scale-95 transition-all shrink-0"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      <div className="px-3 py-3 space-y-3 w-full max-w-md mx-auto">
        {/* Highlight Button: Analyze Unwon Players by Total Deposit */}
        <button
          type="button"
          onClick={() => setShowDepositorsSheet(true)}
          className="w-full bg-gradient-to-r from-indigo-600 via-violet-600 to-indigo-700 text-white rounded-2xl px-3.5 py-2.5 shadow-sm flex items-center justify-between gap-2 active:scale-[0.99] transition-all"
        >
          <div className="flex items-center gap-2.5 min-w-0 text-left">
            <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <TrendingUp size={16} />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-black leading-tight truncate">
                Analyze Depositors ({depOp === 'gte' ? `${depThreshold || 500}+` : `≤${depThreshold || 500}`} ETB
                {depWdOp !== 'all' ? ` • Wd ${depWdOp === 'lte' ? '≤' : '≥'}${depWdThreshold || 300}` : ''})
              </p>
              <p className="text-[10px] font-semibold text-indigo-100 leading-tight truncate mt-0.5">
                Filter by total deposit, withdrawal (≤300 ETB) &amp; wins
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-xl bg-white text-indigo-700 text-[10px] font-black shrink-0 shadow-2xs">
            View List
          </span>
        </button>

        {/* Compact Mobile Stats Row */}
        <div className="grid grid-cols-3 gap-2">
          <div className="bg-white rounded-2xl p-2.5 border border-emerald-100 shadow-2xs">
            <div className="flex items-center justify-between">
              <p className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider">Active</p>
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
            </div>
            <p className="text-xl font-black text-emerald-600 leading-tight mt-0.5">{stats.activeCount}</p>
            <p className="text-[9px] text-slate-400 font-bold truncate">{stats.inCooldownCount} in gap</p>
          </div>
          <div className="bg-white rounded-2xl p-2.5 border border-amber-100 shadow-2xs">
            <div className="flex items-center justify-between">
              <p className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider">Won</p>
              <Trophy size={11} className="text-amber-500" />
            </div>
            <p className="text-xl font-black text-amber-600 leading-tight mt-0.5">
              {stats.totalWinsDelivered}
              <span className="text-xs text-slate-400 font-bold">/{stats.totalWinsTarget}</span>
            </p>
            <p className="text-[9px] text-slate-400 font-bold truncate">Hits / Goal</p>
          </div>
          <div className="bg-white rounded-2xl p-2.5 border border-indigo-100 shadow-2xs">
            <div className="flex items-center justify-between">
              <p className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider">Done</p>
              <CheckCircle2 size={11} className="text-indigo-500" />
            </div>
            <p className="text-xl font-black text-indigo-600 leading-tight mt-0.5">{stats.completedCount}</p>
            <p className="text-[9px] text-slate-400 font-bold truncate">{stats.expiredCount} expired</p>
          </div>
        </div>

        {/* Daily 24h System-Player-Only Win Schedule Card */}
        <div className="bg-white rounded-3xl border border-rose-200/90 shadow-sm overflow-hidden">
          <div className="px-4 py-3 bg-gradient-to-r from-slate-900 via-slate-800 to-rose-950 text-white flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setSysPanelExpanded((v) => !v)}
              className="flex items-center gap-2.5 min-w-0 text-left flex-1"
            >
              <div className={`w-8 h-8 rounded-2xl flex items-center justify-center shrink-0 shadow-xs ${
                sysWindow.enabled ? 'bg-rose-500 text-white' : 'bg-white/15 text-slate-300'
              }`}>
                <Bot size={16} />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <p className="text-[12.5px] font-black leading-tight truncate">
                    Daily System-Win (24h Loop)
                  </p>
                  {sysWindow.enabled && sysWindow.is_active_now && (
                    <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-[9px] font-black uppercase animate-pulse shrink-0">
                      LIVE
                    </span>
                  )}
                </div>
                <p className="text-[10px] text-slate-300 font-semibold truncate mt-0.5">
                  {sysWindow.enabled
                    ? `Active daily (${sysWindow.current_eat_time}) • Set Real Player still wins #1`
                    : `Currently OFF • Clock: ${sysWindow.current_eat_time}`}
                </p>
              </div>
            </button>

            <button
              type="button"
              disabled={savingSysWindow}
              onClick={toggleAllStakesMaster}
              className={`shrink-0 px-3 py-1.5 rounded-2xl text-[11px] font-black flex items-center gap-1.5 transition-all active:scale-95 border ${
                sysWindow.enabled
                  ? 'bg-emerald-500 hover:bg-emerald-600 text-white border-emerald-400 shadow-sm'
                  : 'bg-white/10 hover:bg-white/20 text-slate-200 border-white/20'
              }`}
            >
              <Power size={12} />
              <span>{sysWindow.enabled ? 'ALL OFF' : 'ALL ON'}</span>
            </button>
          </div>

          {sysPanelExpanded && (
            <div className="p-3.5 space-y-3">
              {/* Quick explanation & Reset / Apply-All pills */}
              <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200/80 rounded-2xl px-3 py-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <ShieldCheck size={14} className="text-rose-600 shrink-0" />
                  <p className="text-[10.5px] font-bold text-slate-600 leading-tight truncate">
                    ON = System Only • OFF = Normal (Real + Bot)
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => applyIntervalToAllStakes(14, 20)}
                    className="px-2 py-1 rounded-xl bg-white border border-slate-200 text-[9.5px] font-black text-slate-700 hover:bg-slate-100 active:scale-95"
                  >
                    All 14–20
                  </button>
                  <button
                    type="button"
                    onClick={resetSystemWindowDefaults}
                    title="Reset Defaults (1-3: 14-20, 4th: 6-24)"
                    className="px-2 py-1 rounded-xl bg-amber-50 border border-amber-200 text-[9.5px] font-black text-amber-800 hover:bg-amber-100 active:scale-95 flex items-center gap-1"
                  >
                    <RotateCcw size={10} />
                    <span>Default</span>
                  </button>
                </div>
              </div>

              {/* Per-Stake 24h Schedule Rows */}
              <div className="space-y-2">
                {(sysWindow.known_stakes.length > 0 ? sysWindow.known_stakes : [5, 10, 20, 50]).map((sVal, idx) => {
                  const key = String(sVal);
                  const isFourth = idx === 3;
                  const rule = sysWindow.stake_windows[key] || {
                    enabled: false,
                    start_hour: isFourth ? 6 : 14,
                    end_hour: isFourth ? 24 : 20,
                  };
                  const isStakeOn = sysWindow.enabled && rule.enabled;
                  const liveForStake =
                    isStakeOn &&
                    isHourInWindowLocal(sysWindow.current_eat_hour, rule.start_hour, rule.end_hour);

                  return (
                    <div
                      key={key}
                      className={`rounded-2xl border p-2.5 transition-all ${
                        liveForStake
                          ? 'bg-rose-50/70 border-rose-300'
                          : isStakeOn
                          ? 'bg-emerald-50/40 border-emerald-200'
                          : 'bg-slate-50/70 border-slate-200/80'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <span className="px-2.5 py-0.5 rounded-xl bg-slate-900 text-white text-[11px] font-black">
                            {sVal} ETB
                          </span>
                          {isFourth && (
                            <span className="px-1.5 py-0.5 rounded-lg bg-amber-100 text-amber-800 text-[9px] font-black">
                              4th • 6–24
                            </span>
                          )}
                          {liveForStake ? (
                            <span className="px-1.5 py-0.5 rounded-lg bg-rose-600 text-white text-[9px] font-black animate-pulse">
                              BOT ONLY NOW
                            </span>
                          ) : !isStakeOn ? (
                            <span className="px-1.5 py-0.5 rounded-lg bg-slate-200/80 text-slate-600 text-[9px] font-bold">
                              Normal Game
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 text-[9px] font-bold">
                              Scheduled
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={savingSysWindow}
                          onClick={() => toggleSingleStakeWindow(sVal, idx)}
                          className={`px-2.5 py-1 rounded-xl text-[10px] font-black border transition-all active:scale-95 shrink-0 ${
                            isStakeOn
                              ? 'bg-rose-600 text-white border-rose-500 shadow-xs'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {isStakeOn ? '🤖 System ON' : '🎮 Normal OFF'}
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[9px] font-black text-slate-400 uppercase mb-0.5">
                            From (Start EAT)
                          </label>
                          <select
                            value={rule.start_hour}
                            onChange={(e) =>
                              setSysWindow((prev) => ({
                                ...prev,
                                stake_windows: {
                                  ...prev.stake_windows,
                                  [key]: { ...rule, start_hour: Number(e.target.value) },
                                },
                              }))
                            }
                            className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-black text-slate-800 outline-none focus:border-rose-400"
                          >
                            {HOUR_OPTIONS_START.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label} ({opt.value}h)
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[9px] font-black text-slate-400 uppercase mb-0.5">
                            To (End EAT)
                          </label>
                          <select
                            value={rule.end_hour}
                            onChange={(e) =>
                              setSysWindow((prev) => ({
                                ...prev,
                                stake_windows: {
                                  ...prev.stake_windows,
                                  [key]: { ...rule, end_hour: Number(e.target.value) },
                                },
                              }))
                            }
                            className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-black text-slate-800 outline-none focus:border-rose-400"
                          >
                            {HOUR_OPTIONS_END.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label} ({opt.value}h)
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                disabled={savingSysWindow}
                onClick={() => saveSystemWindow()}
                className="w-full py-2.5 rounded-2xl bg-gradient-to-r from-rose-600 to-amber-600 hover:from-rose-700 hover:to-amber-700 text-white font-black text-xs shadow-sm active:scale-[0.99] transition-all flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                <Clock size={14} />
                <span>{savingSysWindow ? 'Saving Schedule...' : 'Save Daily System Schedule'}</span>
              </button>
            </div>
          )}
        </div>

        {/* Create Form Card */}
        <form
          onSubmit={handleCreateRule}
          className="bg-white rounded-3xl border border-amber-200/90 shadow-sm overflow-hidden"
        >
          <div className="px-4 py-3 bg-gradient-to-r from-amber-50 via-orange-50 to-yellow-50 border-b border-amber-100 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-500 text-white flex items-center justify-center shadow-xs shrink-0">
                <Target size={16} />
              </div>
              <div>
                <p className="text-[13px] font-black text-slate-800 leading-none">Set Player Win Rule</p>
                <p className="text-[10px] text-slate-500 font-semibold mt-0.5">
                  4-Corner, Middle-Corner & 1-Line natural calls
                </p>
              </div>
            </div>
            <Sparkles size={16} className="text-amber-500 shrink-0" />
          </div>

          <div className="p-3.5 space-y-4">
            {/* 1. User Search / Telegram ID */}
            <div>
              <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                Player Telegram ID or Search
              </label>
              <div className="relative">
                <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={userQuery}
                  onChange={(e) => handleUserSearchChange(e.target.value)}
                  placeholder="Enter ID (e.g. 7229545203) or @username..."
                  className="w-full pl-9 pr-9 py-2.5 rounded-2xl border border-slate-200 focus:border-amber-400 outline-none bg-slate-50 focus:bg-white text-xs font-bold text-slate-800 transition-colors"
                />
                {userQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setUserQuery('');
                      setSelectedUser(null);
                      setSearchResults([]);
                    }}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              {(searching || searchResults.length > 0) && (
                <div className="mt-1.5 bg-white border border-slate-200 rounded-2xl shadow-lg max-h-52 overflow-y-auto divide-y divide-slate-100">
                  {searching ? (
                    <div className="p-3.5 text-center text-[11px] font-bold text-slate-400">Searching...</div>
                  ) : (
                    searchResults.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => handlePickUser(u)}
                        className="w-full px-3.5 py-2.5 text-left hover:bg-amber-50 active:bg-amber-100 flex items-center justify-between gap-2 transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-black text-slate-800 truncate">
                            {u.first_name || 'Player'}{' '}
                            {u.username ? <span className="text-slate-400 font-semibold">@{u.username}</span> : null}
                          </p>
                          <p className="text-[10px] font-mono text-slate-500 font-bold mt-0.5">
                            ID: {u.telegram_id}
                          </p>
                        </div>
                        <span className="text-[10px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-xl shrink-0">
                          {Number(u.main_balance || 0).toFixed(0)} ETB
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}

              {selectedUser && (
                <div className="mt-2 px-3 py-2 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between text-[11px]">
                  <span className="font-black text-emerald-800 flex items-center gap-1.5 truncate">
                    <UserCheck size={14} className="shrink-0" />
                    <span className="truncate">{selectedUser.first_name || 'Player'}</span>
                    <span className="font-mono text-emerald-700">({selectedUser.telegram_id})</span>
                  </span>
                  <span className="font-black text-emerald-700 bg-white px-2 py-0.5 rounded-lg border border-emerald-200 shrink-0">
                    {Number(selectedUser.main_balance || 0).toFixed(0)} ETB
                  </span>
                </div>
              )}
            </div>

            {/* 2. Custom Mobile Room Dropdown Button */}
            <div>
              <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                Room Scope
              </label>
              <button
                type="button"
                onClick={() => {
                  setRoomSearch('');
                  setShowRoomSheet(true);
                }}
                className="w-full px-3 py-2.5 rounded-2xl border border-slate-200 hover:border-amber-300 bg-slate-50/90 active:scale-[0.99] flex items-center justify-between gap-2.5 transition-all text-left"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                      !selectedRoomObj
                        ? 'bg-indigo-100 text-indigo-600'
                        : selectedRoomObj.is_pinned || selectedRoomObj.room_name.toUpperCase().includes('HDASE')
                        ? 'bg-amber-100 text-amber-600'
                        : 'bg-sky-100 text-sky-600'
                    }`}
                  >
                    {!selectedRoomObj ? (
                      <Globe size={16} />
                    ) : selectedRoomObj.is_pinned || selectedRoomObj.room_name.toUpperCase().includes('HDASE') ? (
                      <Flame size={16} />
                    ) : (
                      <Building2 size={16} />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-black text-slate-800 truncate">
                      {selectedRoomObj ? selectedRoomObj.room_name : 'All Rooms (Any Room)'}
                    </p>
                    <p className="text-[10px] font-semibold text-slate-400 truncate mt-0.5">
                      {selectedRoomObj && Array.isArray(selectedRoomObj.stakes)
                        ? `Stakes: ${selectedRoomObj.stakes.join(', ')} ETB`
                        : 'Applies across every active Bingo room'}
                    </p>
                  </div>
                </div>
                <div className="w-7 h-7 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-500 shrink-0">
                  <ChevronDown size={15} />
                </div>
              </button>
            </div>

            {/* 3. Selected Stake (Uniform Mobile Grid) */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider flex items-center gap-1">
                  <Coins size={11} className="text-amber-500" />
                  Selected Stake (ETB)
                </label>
                <button
                  type="button"
                  onClick={() => setShowCustomStake((prev) => !prev)}
                  className="text-[10px] font-black text-amber-600 hover:text-amber-700"
                >
                  {showCustomStake ? 'Hide custom' : '+ Custom ETB'}
                </button>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {availableStakes.map((s) => {
                  const active = Number(stake) === s;
                  return (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setStake(String(s));
                        setShowCustomStake(false);
                      }}
                      className={`h-10 rounded-2xl text-xs font-black border flex items-center justify-center transition-all active:scale-95 ${
                        active
                          ? 'bg-gradient-to-b from-amber-400 to-amber-500 text-white border-amber-500 shadow-xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {s}
                    </button>
                  );
                })}
              </div>
              {showCustomStake && (
                <div className="mt-2 flex items-center gap-2 bg-amber-50/70 border border-amber-200 rounded-2xl px-3 py-1.5">
                  <span className="text-[10px] font-black text-amber-700 uppercase">Custom Stake:</span>
                  <input
                    type="number"
                    min="1"
                    value={stake}
                    onChange={(e) => setStake(e.target.value)}
                    className="flex-1 bg-white border border-amber-200 rounded-xl px-2.5 py-1 text-xs font-black text-center text-slate-800 outline-none focus:border-amber-500"
                    placeholder="ETB"
                  />
                  <span className="text-[11px] font-black text-amber-700">ETB</span>
                </div>
              )}
            </div>

            {/* 4. Win Count (1 or Above) */}
            <div>
              <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                Win Count (1 or Above)
              </label>
              <div className="grid grid-cols-4 gap-1.5 mb-2">
                {WIN_COUNT_PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => updateWinCount(n)}
                    className={`h-9 rounded-2xl text-xs font-black border transition-all active:scale-95 ${
                      numericTargetWins === n
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {n} {n === 1 ? 'Win' : 'Wins'}
                  </button>
                ))}
              </div>
              {/* Clean Stepper Bar */}
              <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-2xl p-1">
                <button
                  type="button"
                  onClick={() => updateWinCount(numericTargetWins - 1)}
                  className="w-9 h-8 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-700 active:scale-90 transition-all"
                >
                  <Minus size={14} />
                </button>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={targetWins}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTargetWins(val);
                      if (Number(val) > 1 && Number(gapGames) === 0) setGapGames('10');
                    }}
                    className="w-12 bg-transparent text-sm font-black text-center text-slate-800 outline-none"
                  />
                  <span className="text-[11px] font-bold text-slate-500">
                    {numericTargetWins === 1 ? 'total win' : 'total wins'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => updateWinCount(numericTargetWins + 1)}
                  className="w-9 h-8 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-700 active:scale-90 transition-all"
                >
                  <Plus size={14} />
                </button>
              </div>
            </div>

            {/* 5. Expiry Window (Clean Mobile Grid) */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                  Expiry Window
                </label>
                <span className="text-[10px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                  {durationHours || 24}h active
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1.5 mb-2">
                {DURATION_PRESETS.map((d) => (
                  <button
                    key={d.hours}
                    type="button"
                    onClick={() => setDurationHours(String(d.hours))}
                    className={`h-9 rounded-2xl text-xs font-black border transition-all active:scale-95 ${
                      Number(durationHours) === d.hours
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {d.short}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-2xl px-3 py-1.5">
                <span className="text-[10.5px] font-bold text-slate-500 flex items-center gap-1.5">
                  <Clock size={12} className="text-emerald-600" />
                  Custom Hours:
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={durationHours}
                    onChange={(e) => setDurationHours(e.target.value)}
                    className="w-16 bg-white border border-slate-200 rounded-xl px-2 py-1 text-xs font-black text-center text-slate-800 outline-none focus:border-emerald-500"
                  />
                  <span className="text-[11px] font-bold text-slate-500">hrs</span>
                </div>
              </div>
            </div>

            {/* 6. Multi-win Cooldown Gap (shown whenever win count > 1) */}
            {numericTargetWins > 1 && (
              <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black text-indigo-800 uppercase tracking-wider flex items-center gap-1.5">
                    <Hourglass size={12} />
                    Wait Games After Each Win
                  </span>
                  <span className="text-[10px] font-black text-indigo-600 bg-white px-2 py-0.5 rounded-full border border-indigo-200 shrink-0">
                    {gapGames || 0} games
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {GAP_PRESETS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGapGames(String(g))}
                      className={`h-8 rounded-xl text-[11px] font-black border transition-all active:scale-95 ${
                        Number(gapGames) === g
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                          : 'bg-white text-indigo-700 border-indigo-200'
                      }`}
                    >
                      {g} Games
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between bg-white border border-indigo-200 rounded-xl p-1">
                  <button
                    type="button"
                    onClick={() => setGapGames(String(Math.max(0, Number(gapGames || 0) - 1)))}
                    className="w-8 h-7 rounded-lg bg-indigo-50 flex items-center justify-center text-indigo-700 active:scale-90"
                  >
                    <Minus size={13} />
                  </button>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min="0"
                      max="200"
                      value={gapGames}
                      onChange={(e) => setGapGames(e.target.value)}
                      className="w-12 text-xs font-black text-center text-indigo-900 outline-none"
                    />
                    <span className="text-[10px] font-bold text-indigo-500">games wait</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setGapGames(String(Math.min(200, Number(gapGames || 0) + 1)))}
                    className="w-8 h-7 rounded-lg bg-indigo-50 flex items-center justify-center text-indigo-700 active:scale-90"
                  >
                    <Plus size={13} />
                  </button>
                </div>
              </div>
            )}

            {/* 7. Winning Pattern Style (2x2 Mobile Card Grid) */}
            <div>
              <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                Winning Pattern Mode
              </label>
              <div className="grid grid-cols-2 gap-2">
                {PATTERN_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = patternPref === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setPatternPref(opt.value)}
                      className={`p-2.5 rounded-2xl border text-left transition-all active:scale-95 flex items-start gap-2.5 ${
                        active
                          ? 'bg-amber-50/90 border-amber-400 ring-1 ring-amber-400 shadow-2xs'
                          : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <div className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${opt.accent}`}>
                        <Icon size={14} />
                      </div>
                      <div className="min-w-0">
                        <p
                          className={`text-[11.5px] font-black leading-tight truncate ${
                            active ? 'text-amber-900' : 'text-slate-700'
                          }`}
                        >
                          {opt.label}
                        </p>
                        <p className="text-[9.5px] text-slate-400 font-semibold leading-tight mt-0.5">
                          {opt.desc}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Optional Note */}
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional note (e.g. VIP bonus recovery)..."
              className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-200 bg-slate-50 focus:bg-white text-xs font-semibold text-slate-700 outline-none focus:border-amber-400"
            />

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 hover:from-amber-600 hover:to-orange-600 active:scale-[0.98] disabled:opacity-50 text-white font-black text-xs rounded-2xl flex items-center justify-center gap-2 shadow-md shadow-amber-500/20 transition-all"
            >
              {submitting ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <Trophy size={15} />
                  <span>
                    Activate ({stake || 5} ETB • {numericTargetWins} Win
                    {numericTargetWins > 1 ? 's' : ''} • {durationHours || 24}h)
                  </span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Filter Tabs */}
        <div className="grid grid-cols-4 gap-1 bg-white p-1.5 rounded-2xl border border-slate-200 shadow-2xs">
          {(['all', 'active', 'completed', 'expired'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`py-2 rounded-xl text-[11px] font-black capitalize transition-all ${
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
          <div className="bg-white rounded-3xl p-8 text-center border border-slate-100">
            <div className="w-6 h-6 border-2 border-amber-500 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-xs font-bold text-slate-400 mt-2">Loading rules...</p>
          </div>
        ) : visibleRules.length === 0 ? (
          <div className="bg-white rounded-3xl p-8 text-center border border-slate-100">
            <Target size={28} className="text-slate-300 mx-auto mb-2" />
            <p className="text-xs font-black text-slate-500">No targeted winner rules found</p>
            <p className="text-[10px] text-slate-400 mt-0.5">
              Set a Telegram ID & stake above to activate pattern-assisted wins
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
                  className="bg-white rounded-3xl border border-slate-200/80 p-3.5 shadow-2xs space-y-2.5"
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
                        <span className="text-[10px] font-mono font-black bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded-lg">
                          {rule.telegram_id}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                        <span className="inline-flex items-center gap-1 text-[10px] font-black bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-xl">
                          <Flame size={10} /> {rule.stake} ETB
                        </span>
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-slate-50 text-slate-600 border border-slate-200 px-2 py-0.5 rounded-xl">
                          <Layers size={10} /> {rule.room_name || 'All Rooms'}
                        </span>
                        <span className="text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200 px-2 py-0.5 rounded-xl">
                          {PATTERN_OPTIONS.find((p) => p.value === rule.pattern_preference)?.label || 'Random Mix'}
                        </span>
                        {rule.status === 'active' && !inCooldown && rule.queue_position && (
                          <span
                            className={`text-[10px] font-black px-2 py-0.5 rounded-xl border ${
                              rule.queue_position === 1
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-sky-50 text-sky-700 border-sky-200'
                            }`}
                          >
                            {rule.queue_position === 1
                              ? '🥇 Priority #1 (Next)'
                              : `🕒 Queue #${rule.queue_position}`}
                          </span>
                        )}
                      </div>
                    </div>

                    <span
                      className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border shrink-0 ${statusBadge}`}
                    >
                      {rule.status}
                    </span>
                  </div>

                  {/* Progress + Cooldown */}
                  <div className="bg-slate-50 rounded-2xl p-2.5 border border-slate-100 space-y-1.5">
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
                            ? `⏳ Wait: ${rule.games_since_last_win} / ${rule.gap_games} games`
                            : '✅ Ready for next win'}
                        </span>
                        <span className="text-slate-400 font-semibold">
                          {rule.total_games_observed} games watched
                        </span>
                      </div>
                    )}

                    {rule.last_won_pattern && (
                      <p className="text-[10px] font-bold text-emerald-700">
                        🏆 Last Win: {rule.last_won_pattern}
                        {rule.last_won_at
                          ? ` • ${new Date(rule.last_won_at).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}`
                          : ''}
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
                        className="flex-1 sm:flex-initial justify-center px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 text-[11px] font-black flex items-center gap-1.5 active:scale-95 transition-all"
                      >
                        <Ban size={12} />
                        <span>Stop Rule</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteRule(rule.id)}
                      disabled={actingId === rule.id}
                      className="flex-1 sm:flex-initial justify-center px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-[11px] font-black flex items-center gap-1.5 active:scale-95 transition-all"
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

      {/* ── CUSTOM MOBILE BOTTOM SHEET: ROOM SCOPE SELECTOR ──────────────── */}
      {showRoomSheet && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowRoomSheet(false)}
        >
          <div
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border-t sm:border border-slate-200 max-h-[82vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drag handle + header */}
            <div className="pt-2.5 pb-3 px-4 border-b border-slate-100 shrink-0">
              <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto mb-2.5 sm:hidden" />
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-slate-800">Choose Room Scope</h3>
                  <p className="text-[10.5px] font-semibold text-slate-400">
                    Apply win boost to All Rooms or a specific Bingo Room
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowRoomSheet(false)}
                  className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 active:scale-90"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Search room */}
              <div className="relative mt-2.5">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={roomSearch}
                  onChange={(e) => setRoomSearch(e.target.value)}
                  placeholder="Search room by name..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 focus:border-amber-400 outline-none text-xs font-bold text-slate-800"
                />
              </div>
            </div>

            {/* Room Option Cards */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {/* All Rooms Option */}
              <button
                type="button"
                onClick={() => {
                  setSelectedRoomId('');
                  setShowRoomSheet(false);
                }}
                className={`w-full p-3 rounded-2xl border flex items-center justify-between gap-2.5 text-left transition-all active:scale-[0.99] ${
                  selectedRoomId === ''
                    ? 'bg-indigo-50/90 border-indigo-400 ring-1 ring-indigo-400'
                    : 'bg-slate-50/70 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-indigo-100 text-indigo-600 flex items-center justify-center shrink-0">
                    <Globe size={18} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-black text-slate-800">All Rooms (Any Room)</p>
                    <p className="text-[10px] font-semibold text-slate-500">
                      Boost applies in whatever room user plays this stake
                    </p>
                  </div>
                </div>
                <div
                  className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                    selectedRoomId === ''
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white border border-slate-300'
                  }`}
                >
                  {selectedRoomId === '' && <Check size={13} />}
                </div>
              </button>

              {filteredRooms.map((rm) => {
                const isSelected = selectedRoomId === rm.id;
                const isOfficial = rm.is_pinned || rm.room_name.toUpperCase().includes('HDASE');
                return (
                  <button
                    key={rm.id}
                    type="button"
                    onClick={() => {
                      setSelectedRoomId(rm.id);
                      if (Array.isArray(rm.stakes) && rm.stakes.length > 0 && !rm.stakes.includes(Number(stake))) {
                        setStake(String(rm.stakes[0]));
                      }
                      setShowRoomSheet(false);
                    }}
                    className={`w-full p-3 rounded-2xl border flex items-center justify-between gap-2.5 text-left transition-all active:scale-[0.99] ${
                      isSelected
                        ? 'bg-amber-50/90 border-amber-400 ring-1 ring-amber-400'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                          isOfficial ? 'bg-amber-100 text-amber-600' : 'bg-sky-100 text-sky-600'
                        }`}
                      >
                        {isOfficial ? <Flame size={18} /> : <Building2 size={18} />}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="text-xs font-black text-slate-800 truncate">{rm.room_name}</p>
                          {isOfficial && (
                            <span className="text-[8.5px] font-black uppercase bg-amber-500 text-white px-1.5 py-0.5 rounded-full">
                              Official
                            </span>
                          )}
                        </div>
                        {Array.isArray(rm.stakes) && rm.stakes.length > 0 && (
                          <div className="flex items-center gap-1 flex-wrap mt-1">
                            {rm.stakes.map((s) => (
                              <span
                                key={s}
                                className="text-[9px] font-black bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded-md"
                              >
                                {s} ETB
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div
                      className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                        isSelected
                          ? 'bg-amber-500 text-white'
                          : 'bg-white border border-slate-300'
                      }`}
                    >
                      {isSelected && <Check size={13} />}
                    </div>
                  </button>
                );
              })}

              {filteredRooms.length === 0 && (
                <p className="text-center text-xs font-bold text-slate-400 py-6">No matching rooms</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL SHEET: UNWON DEPOSITORS ANALYSIS (DYNAMIC DEPOSIT FILTER) ── */}
      {showDepositorsSheet && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowDepositorsSheet(false)}
        >
          <div
            className="w-full sm:max-w-md bg-slate-50 rounded-t-3xl sm:rounded-3xl shadow-2xl border-t sm:border border-slate-200 h-[88vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="bg-white pt-2.5 pb-3 px-4 border-b border-slate-200 shrink-0 space-y-2.5">
              <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto sm:hidden" />
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-black text-slate-800 truncate flex items-center gap-1.5">
                    <Users size={15} className="text-indigo-600 shrink-0" />
                    <span>Depositors Support List</span>
                  </h3>
                  <p className="text-[10px] font-semibold text-slate-400 truncate">
                    Filter by deposit, withdrawal &amp; wins — copy ID to assign
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDepositorsSheet(false)}
                  className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 active:scale-90 shrink-0"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Dynamic Operator (>= Above vs <= Below) + Win Filter */}
              <div className="grid grid-cols-2 gap-1.5">
                <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setDepOp('gte')}
                    className={`py-1.5 rounded-lg text-[10.5px] font-black transition-all ${
                      depOp === 'gte' ? 'bg-indigo-600 text-white shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    &ge; Above
                  </button>
                  <button
                    type="button"
                    onClick={() => setDepOp('lte')}
                    className={`py-1.5 rounded-lg text-[10.5px] font-black transition-all ${
                      depOp === 'lte' ? 'bg-indigo-600 text-white shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    &le; Below
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setDepWinFilter('zero')}
                    className={`py-1.5 rounded-lg text-[10.5px] font-black transition-all ${
                      depWinFilter === 'zero' ? 'bg-rose-600 text-white shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    0 Wins Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setDepWinFilter('all')}
                    className={`py-1.5 rounded-lg text-[10.5px] font-black transition-all ${
                      depWinFilter === 'all' ? 'bg-slate-800 text-white shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    All Players
                  </button>
                </div>
              </div>

              {/* Dynamic Deposit ETB Presets + Custom Input */}
              <div className="space-y-1.5">
                <div className="grid grid-cols-5 gap-1">
                  {[200, 500, 1000, 2000, 5000].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setDepThreshold(String(amt))}
                      className={`py-1.5 rounded-xl text-[10.5px] font-black border transition-all active:scale-95 ${
                        Number(depThreshold) === amt
                          ? 'bg-amber-500 text-white border-amber-500 shadow-2xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      {amt}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={depSearch}
                      onChange={(e) => setDepSearch(e.target.value)}
                      placeholder="Filter ID, name, @username..."
                      className="w-full pl-8 pr-2 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-800 outline-none focus:border-indigo-400"
                    />
                  </div>
                  <div className="flex items-center gap-1 bg-amber-50 border border-amber-200 rounded-xl px-2 py-1 shrink-0">
                    <span className="text-[10px] font-black text-amber-700">
                      {depOp === 'gte' ? '≥' : '≤'}
                    </span>
                    <input
                      type="number"
                      min="0"
                      value={depThreshold}
                      onChange={(e) => setDepThreshold(e.target.value)}
                      className="w-14 bg-white border border-amber-200 rounded-lg px-1.5 py-0.5 text-[11px] font-black text-center text-slate-800 outline-none"
                    />
                    <span className="text-[9.5px] font-black text-amber-700">ETB</span>
                  </div>
                </div>
              </div>

              {/* Dynamic Withdrawal Filter (All / <= Below / >= Above, e.g. 300 ETB and below) */}
              <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-2 space-y-1.5">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[9.5px] font-black text-slate-500 uppercase tracking-wider shrink-0">
                    Withdrawal
                  </span>
                  <div className="grid grid-cols-3 gap-1 bg-slate-200/70 p-0.5 rounded-xl flex-1">
                    <button
                      type="button"
                      onClick={() => setDepWdOp('all')}
                      className={`py-1 rounded-lg text-[10px] font-black transition-all ${
                        depWdOp === 'all' ? 'bg-slate-800 text-white shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      All Wd
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDepWdOp('lte');
                        if (!depWdThreshold) setDepWdThreshold('300');
                      }}
                      className={`py-1 rounded-lg text-[10px] font-black transition-all ${
                        depWdOp === 'lte' ? 'bg-violet-600 text-white shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      &le; Below
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDepWdOp('gte');
                        if (!depWdThreshold) setDepWdThreshold('300');
                      }}
                      className={`py-1 rounded-lg text-[10px] font-black transition-all ${
                        depWdOp === 'gte' ? 'bg-teal-600 text-white shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      &ge; Above
                    </button>
                  </div>
                </div>

                {depWdOp !== 'all' && (
                  <div className="flex items-center gap-1 pt-0.5">
                    <div className="grid grid-cols-5 gap-1 flex-1">
                      {[0, 100, 300, 500, 1000].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setDepWdThreshold(String(amt))}
                          className={`py-1 rounded-lg text-[10px] font-black border transition-all active:scale-95 ${
                            Number(depWdThreshold) === amt
                              ? 'bg-violet-600 text-white border-violet-600 shadow-2xs'
                              : 'bg-white text-slate-700 border-slate-200'
                          }`}
                        >
                          {amt}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1 bg-violet-50 border border-violet-200 rounded-lg px-1.5 py-0.5 shrink-0">
                      <span className="text-[10px] font-black text-violet-700">
                        {depWdOp === 'lte' ? '≤' : '≥'}
                      </span>
                      <input
                        type="number"
                        min="0"
                        value={depWdThreshold}
                        onChange={(e) => setDepWdThreshold(e.target.value)}
                        className="w-12 bg-white border border-violet-200 rounded-md px-1 py-0.5 text-[10.5px] font-black text-center text-slate-800 outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Summary Strip */}
              <div className="flex items-center justify-between gap-2 bg-indigo-50/90 border border-indigo-200 rounded-xl px-3 py-1.5 text-[10px]">
                <span className="font-black text-indigo-800 truncate">
                  {depPlayers.length.toLocaleString('en-US')} of {depSummary.total_matching.toLocaleString('en-US')} player{depSummary.total_matching === 1 ? '' : 's'}
                </span>
                <div className="flex items-center gap-2 shrink-0 font-black">
                  <span className="text-emerald-700">
                    Dep: {depSummary.total_deposits_sum.toLocaleString('en-US')}
                  </span>
                  <span className="text-violet-700">
                    Wd: {depSummary.total_withdrawals_sum.toLocaleString('en-US')}
                  </span>
                </div>
              </div>
            </div>

            {/* Player Results List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {depLoading ? (
                <div className="bg-white rounded-2xl p-8 text-center border border-slate-200">
                  <div className="w-6 h-6 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto" />
                  <p className="text-xs font-bold text-slate-400 mt-2">Analyzing deposit &amp; win history...</p>
                </div>
              ) : depPlayers.length === 0 ? (
                <div className="bg-white rounded-2xl p-8 text-center border border-slate-200">
                  <Users size={28} className="text-slate-300 mx-auto mb-1.5" />
                  <p className="text-xs font-black text-slate-600">No matching players found</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    Try adjusting the ETB threshold or &ge; / &le; filter above
                  </p>
                </div>
              ) : (
                <>
                  {depPlayers.map((p) => (
                    <div
                      key={p.id}
                      className="bg-white rounded-2xl border border-slate-200 p-3 shadow-2xs space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-black text-slate-800 truncate">{p.first_name}</span>
                            {p.username && (
                              <span className="text-[10px] font-bold text-slate-400">@{p.username}</span>
                            )}
                            {p.has_active_rule && (
                              <span className="text-[9px] font-black bg-emerald-100 text-emerald-700 border border-emerald-200 px-1.5 py-0.5 rounded-full">
                                Active Rule
                              </span>
                            )}
                          </div>
                          <p className="text-[10.5px] font-mono font-black text-slate-500 mt-0.5">
                            ID: {p.telegram_id}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleCopyDepositorId(p.telegram_id)}
                          className={`px-2.5 py-1.5 rounded-xl text-[10.5px] font-black flex items-center gap-1 shrink-0 active:scale-95 transition-all ${
                            copiedDepId === p.telegram_id
                              ? 'bg-emerald-500 text-white'
                              : 'bg-slate-900 hover:bg-slate-800 text-white'
                          }`}
                        >
                          {copiedDepId === p.telegram_id ? <Check size={12} /> : <Copy size={12} />}
                          <span>{copiedDepId === p.telegram_id ? 'Copied' : 'Copy ID'}</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 bg-slate-50 rounded-xl p-2 border border-slate-100 text-center">
                        <div className="bg-white rounded-lg py-1.5 px-2 border border-slate-100">
                          <p className="text-[9px] font-black text-slate-400 uppercase">Total Deposit</p>
                          <p className="text-xs font-black text-emerald-700">
                            {p.total_deposited.toLocaleString('en-US')} ETB
                          </p>
                          <p className="text-[8.5px] font-semibold text-slate-400">
                            {p.deposit_count} deposit{p.deposit_count === 1 ? '' : 's'}
                          </p>
                        </div>
                        <div className="bg-white rounded-lg py-1.5 px-2 border border-slate-100">
                          <p className="text-[9px] font-black text-slate-400 uppercase">Withdrawal</p>
                          <p
                            className={`text-xs font-black ${
                              (p.total_withdrawn || 0) <= 300 ? 'text-violet-700' : 'text-amber-700'
                            }`}
                          >
                            {(p.total_withdrawn || 0).toLocaleString('en-US')} ETB
                          </p>
                          <p className="text-[8.5px] font-semibold text-slate-400">
                            {p.withdrawal_count || 0} withdrawal{(p.withdrawal_count || 0) === 1 ? '' : 's'}
                          </p>
                        </div>
                        <div className="bg-white rounded-lg py-1.5 px-2 border border-slate-100">
                          <p className="text-[9px] font-black text-slate-400 uppercase">Win History</p>
                          <p
                            className={`text-xs font-black ${
                              p.total_wins === 0 ? 'text-rose-600' : 'text-indigo-700'
                            }`}
                          >
                            {p.total_wins} Win{p.total_wins === 1 ? '' : 's'}
                          </p>
                          <p className="text-[8.5px] font-semibold text-slate-400">
                            {p.total_games} games played
                          </p>
                        </div>
                        <div className="bg-white rounded-lg py-1.5 px-2 border border-slate-100">
                          <p className="text-[9px] font-black text-slate-400 uppercase">Balance</p>
                          <p className="text-xs font-black text-slate-800">
                            {p.main_balance.toLocaleString('en-US')} ETB
                          </p>
                          <p className="text-[8.5px] font-semibold text-slate-400">Main wallet</p>
                        </div>
                      </div>
                    </div>
                  ))}

                  {depHasMore && (
                    <button
                      type="button"
                      disabled={depLoadingMore}
                      onClick={() => fetchZeroWinDepositors({ offset: depPlayers.length, append: true })}
                      className="w-full py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-black flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-all"
                    >
                      {depLoadingMore ? (
                        <>
                          <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                          <span>Loading next 10 players...</span>
                        </>
                      ) : (
                        <>
                          <Plus size={14} />
                          <span>
                            Load Next 10 ({depSummary.total_matching - depPlayers.length} remaining)
                          </span>
                        </>
                      )}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
