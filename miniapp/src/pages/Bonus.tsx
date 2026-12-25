import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import {
  ArrowLeft,
  Gift,
  Sparkles,
  CheckCircle2,
  Flame,
  Clock,
  Users,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import { useGameStore } from '../store/gameStore';

const API_URL = import.meta.env.VITE_API_URL || '/api';

export default function Bonus() {
  const navigate = useNavigate();
  const {
    user,
    language,
    activeBonusDrop,
    fetchActiveBonusDrop,
    setActiveBonusDrop,
    refreshBalance,
    setAuthModalOpen,
  } = useGameStore();

  const [claiming, setClaiming] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [claimedInfo, setClaimedInfo] = useState<{ amount: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [clockNowMs, setClockNowMs] = useState<number>(() => Date.now());
  const unlockedSyncRef = useRef<string | null>(null);

  useEffect(() => {
    fetchActiveBonusDrop();
  }, [fetchActiveBonusDrop]);

  useEffect(() => {
    if (!activeBonusDrop || activeBonusDrop.status !== 'active') return;
    const poll = setInterval(() => {
      if (!claiming) fetchActiveBonusDrop();
    }, 3500);
    return () => clearInterval(poll);
  }, [activeBonusDrop?.id, activeBonusDrop?.status, claiming, fetchActiveBonusDrop]);

  useEffect(() => {
    if (!activeBonusDrop) return;
    const isSched = activeBonusDrop.status === 'scheduled';
    const hasEnd = activeBonusDrop.status === 'active' && Boolean(activeBonusDrop.ends_at);
    if (!isSched && !hasEnd) return;

    setClockNowMs(Date.now());
    const t = setInterval(() => {
      const now = Date.now();
      setClockNowMs(now);
      if (isSched) {
        const startMs = new Date(activeBonusDrop.starts_at).getTime();
        if (now >= startMs && unlockedSyncRef.current !== `start-${activeBonusDrop.id}`) {
          unlockedSyncRef.current = `start-${activeBonusDrop.id}`;
          fetchActiveBonusDrop();
        }
      } else if (hasEnd && activeBonusDrop.ends_at) {
        const endMs = new Date(activeBonusDrop.ends_at).getTime();
        if (now >= endMs && unlockedSyncRef.current !== `end-${activeBonusDrop.id}`) {
          unlockedSyncRef.current = `end-${activeBonusDrop.id}`;
          fetchActiveBonusDrop();
        }
      }
    }, 1000);
    return () => clearInterval(t);
  }, [activeBonusDrop?.id, activeBonusDrop?.status, activeBonusDrop?.starts_at, activeBonusDrop?.ends_at, fetchActiveBonusDrop]);

  const formatCountdown = (ms: number): string => {
    const secTotal = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(secTotal / 3600);
    const m = Math.floor((secTotal % 3600) / 60);
    const s = secTotal % 60;
    return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
  };

  const formatEat24h = (iso: string): string => {
    try {
      return new Date(iso).toLocaleString('en-GB', {
        timeZone: 'Africa/Addis_Ababa',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    } catch {
      return iso;
    }
  };

  const formatEatTimeOnly = (iso: string): string => {
    try {
      return new Date(iso).toLocaleTimeString('en-GB', {
        timeZone: 'Africa/Addis_Ababa',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
    } catch {
      return '';
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    await fetchActiveBonusDrop();
    setTimeout(() => setRefreshing(false), 400);
  };

  const handleClaim = async () => {
    if (!activeBonusDrop || claiming) return;
    if (!user && !WebApp?.initData) {
      setAuthModalOpen(true);
      return;
    }

    setErrorMsg(null);
    setClaiming(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);

    try {
      if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.impactOccurred('heavy');

      const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
      const pwaToken =
        typeof window !== 'undefined'
          ? localStorage.getItem('hdase_pwa_token') || localStorage.getItem('pwa_token')
          : null;

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (initData) headers['x-telegram-init-data'] = initData;
      if (pwaToken) {
        headers['x-pwa-auth'] = pwaToken;
        headers['x-pwa-token'] = pwaToken;
        headers['Authorization'] = `Bearer ${pwaToken}`;
      }

      const res = await fetch(`${API_URL}/bonus/claim`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ drop_id: activeBonusDrop.id }),
        signal: controller.signal,
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not claim right now.');
        fetchActiveBonusDrop();
        return;
      }

      if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.notificationOccurred('success');

      const amount = Number(data.amount ?? activeBonusDrop.reward_amount);
      setClaimedInfo({ amount });

      if (user && data.new_bonus_balance !== undefined) {
        useGameStore.setState({
          user: { ...user, bonus_balance: Number(data.new_bonus_balance) },
        });
      }

      if (activeBonusDrop) {
        setActiveBonusDrop({
          ...activeBonusDrop,
          already_claimed: true,
          claimed_count: data.drop?.claimed_count ?? activeBonusDrop.claimed_count + 1,
          remaining_claims: data.drop?.remaining_claims ?? Math.max(0, activeBonusDrop.remaining_claims - 1),
        });
      }

      // Sync full store in background so Claim UI celebrates instantaneously without blocking
      Promise.allSettled([refreshBalance(), fetchActiveBonusDrop()]);
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setErrorMsg('Connection timed out. Please tap Claim again.');
        refreshBalance();
        fetchActiveBonusDrop();
      } else {
        setErrorMsg(err?.message || 'Network error while claiming.');
      }
    } finally {
      clearTimeout(timeoutId);
      setClaiming(false);
    }
  };

  const isAm = language === 'am';
  const isClaimed = Boolean(claimedInfo || activeBonusDrop?.already_claimed);
  const displayTitle = activeBonusDrop
    ? (isAm ? activeBonusDrop.title_am : activeBonusDrop.title)
    : '';
  const displaySubtitle = activeBonusDrop
    ? (isAm ? activeBonusDrop.subtitle_am : activeBonusDrop.subtitle)
    : '';

  const totalSlots = activeBonusDrop?.max_claims || 10;
  const remainingSlots = activeBonusDrop?.remaining_claims ?? 0;
  const claimedSlots = activeBonusDrop
    ? Math.min(totalSlots, Math.max(activeBonusDrop.claimed_count ?? 0, totalSlots - remainingSlots))
    : 0;
  const fillPct = totalSlots > 0 ? Math.min(100, Math.round((claimedSlots / totalSlots) * 100)) : 0;
  const isAllClaimed = Boolean(
    activeBonusDrop &&
      activeBonusDrop.status === 'active' &&
      (activeBonusDrop.all_claimed ||
        remainingSlots <= 0 ||
        (activeBonusDrop.real_remaining_claims !== undefined && activeBonusDrop.real_remaining_claims <= 0))
  );
  const endsAtMs = activeBonusDrop?.ends_at ? new Date(activeBonusDrop.ends_at).getTime() : NaN;
  const hasValidEndCountdown = Boolean(
    activeBonusDrop?.status === 'active' && !isNaN(endsAtMs) && endsAtMs > clockNowMs
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070b14] pb-24 transition-colors">
      {/* Header */}
      <div className="bg-white/95 dark:bg-[#0b1020]/95 backdrop-blur-md px-4 py-3 border-b border-slate-100 dark:border-slate-800/80 sticky top-0 z-20 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Link
            to="/"
            className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 active:scale-95 transition-transform"
          >
            <ArrowLeft size={18} />
          </Link>
          <div>
            <h1 className="text-base font-black text-slate-900 dark:text-white leading-tight flex items-center gap-1.5">
              <span>{isAm ? 'ልዩ ቦነስ ስጦታ' : 'Flash Gift Drop'}</span>
              <Sparkles size={15} className="text-amber-500 animate-pulse" />
            </h1>
            <p className="text-[10.5px] font-bold text-slate-400">
              {isAm ? 'ለፈጣን ተጫዋቾች የተዘጋጀ ሽልማት' : 'Limited spots — claim fast!'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center active:scale-95 transition-all cursor-pointer"
        >
          <RefreshCw size={15} className={refreshing ? 'animate-spin text-amber-500' : ''} />
        </button>
      </div>

      <div className="max-w-md mx-auto px-4 pt-5 space-y-4">
        {isClaimed ? (
          /* ── CELEBRATION CLAIMED CARD + LIVE PROGRESS UNTIL END TIME ── */
          <div className="space-y-4">
            <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-500 via-teal-600 to-emerald-700 p-6 text-white text-center shadow-2xl border border-emerald-300/40 space-y-4">
              <div className="w-16 h-16 mx-auto rounded-2xl bg-white/20 backdrop-blur-sm flex items-center justify-center shadow-lg">
                <CheckCircle2 size={36} className="text-white" />
              </div>

              <div className="space-y-1.5">
                <span className="inline-block px-3 py-1 rounded-full bg-white/20 text-[10px] font-black uppercase tracking-wider">
                  {isAm ? '🎉 ስጦታዎ ደርሷል!' : '🎉 REWARD CLAIMED!'}
                </span>
                <h2 className="text-3xl font-black tracking-tight">
                  +{claimedInfo?.amount ?? activeBonusDrop?.reward_amount ?? 30} ETB
                </h2>
                <p className="text-xs font-bold text-emerald-100 leading-relaxed">
                  {isAm
                    ? 'ሽልማትዎ በተሳካ ሁኔታ ወደ ሂሳብዎ ገብቷል። መልካም ጨዋታ!'
                    : 'Your reward has been added to your account. Good luck and enjoy playing!'}
                </p>
              </div>

              <button
                type="button"
                onClick={() => navigate('/')}
                className="w-full py-3.5 rounded-2xl bg-white text-emerald-700 font-black text-sm shadow-xl active:scale-95 transition-transform cursor-pointer flex items-center justify-center gap-2"
              >
                <Flame size={17} className="text-orange-500 fill-orange-500" />
                <span>{isAm ? 'አሁኑኑ ይጫወቱ →' : 'Play Bingo Now →'}</span>
              </button>
            </div>

            {activeBonusDrop && (
              <div className="bg-white dark:bg-[#0f172a] rounded-3xl p-4 border border-slate-200/90 dark:border-slate-800 shadow-sm space-y-2.5">
                <div className="flex items-center justify-between text-[11px] font-black">
                  <span className="text-slate-600 dark:text-slate-300">
                    {isAm ? 'የቦነስ ሂደት' : 'Bonus Progress'}: {claimedSlots} / {totalSlots} ({fillPct}%)
                  </span>
                  {hasValidEndCountdown && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-700/50 font-mono text-[10px]">
                      <Clock size={11} />
                      <span>{formatCountdown(endsAtMs - clockNowMs)}</span>
                    </span>
                  )}
                </div>
                <div className="h-2.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-amber-400 via-orange-500 to-emerald-500 rounded-full transition-all duration-500"
                    style={{ width: `${fillPct}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        ) : activeBonusDrop && activeBonusDrop.status === 'scheduled' ? (
          /* ── SCHEDULED UPCOMING COUNTDOWN CARD ── */
          <div className="relative overflow-hidden rounded-3xl bg-white dark:bg-[#0f172a] border-2 border-indigo-300/80 dark:border-indigo-500/40 shadow-2xl p-5 space-y-5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 text-white text-[10px] font-black uppercase tracking-wider shadow-sm">
                <Clock size={12} className="animate-pulse" />
                <span>{isAm ? 'በቅርቡ ይጀምራል' : 'SCHEDULED DROP'}</span>
              </span>

              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10.5px] font-black">
                <Users size={12} />
                <span>
                  {totalSlots} {isAm ? 'ተጫዋቾች' : 'Total Spots'}
                </span>
              </span>
            </div>

            <div className="text-center space-y-3 py-1">
              <div className="w-20 h-20 mx-auto rounded-3xl bg-gradient-to-br from-indigo-500 via-violet-600 to-amber-500 text-white flex items-center justify-center shadow-xl shadow-indigo-500/30">
                <Gift size={40} strokeWidth={2.2} className="animate-pulse" />
              </div>

              <div className="inline-block px-4 py-1 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-700/50">
                <span className="text-2xl font-black text-orange-600 dark:text-amber-400">
                  {activeBonusDrop.reward_amount} ETB
                </span>
              </div>

              <div className="space-y-1.5 px-1">
                <h2 className="text-lg font-black text-slate-900 dark:text-white leading-snug">
                  {displayTitle}
                </h2>
                <p className="text-xs font-bold text-slate-500 dark:text-slate-300 leading-relaxed">
                  {displaySubtitle}
                </p>
              </div>
            </div>

            <div className="bg-gradient-to-br from-indigo-50 to-amber-50 dark:from-slate-800 dark:to-slate-800/80 rounded-2xl p-4 border border-indigo-200/80 dark:border-slate-700 text-center space-y-1">
              <p className="text-[10px] font-black uppercase tracking-wider text-indigo-600 dark:text-indigo-300">
                {isAm ? 'መክፈቻ ሰዓት' : 'Opens In'} • {formatEat24h(activeBonusDrop.starts_at)} EAT (24h)
              </p>
              <p className="text-3xl font-mono font-black text-slate-900 dark:text-white tracking-wider">
                {formatCountdown(new Date(activeBonusDrop.starts_at).getTime() - clockNowMs)}
              </p>
              <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                {isAm
                  ? 'ሰዓቱ ሲደርስ በራስ-ሰር ይከፈታል — ዝግጁ ይሁኑ!'
                  : 'Will unlock automatically at start time — get ready!'}
              </p>
            </div>
          </div>
        ) : activeBonusDrop ? (
          /* ── ACTIVE DROP CLAIM CARD ── */
          <div className="relative overflow-hidden rounded-3xl bg-white dark:bg-[#0f172a] border-2 border-amber-300/80 dark:border-amber-500/40 shadow-2xl p-5 space-y-5">
            {/* Ambient Top Ribbon */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-white text-[10px] font-black uppercase tracking-wider shadow-sm ${
                isAllClaimed
                  ? 'bg-gradient-to-r from-slate-600 to-slate-700'
                  : 'bg-gradient-to-r from-rose-500 to-orange-500'
              }`}>
                {!isAllClaimed && <span className="w-2 h-2 rounded-full bg-white animate-ping" />}
                <span>
                  {isAllClaimed
                    ? (isAm ? 'ሁሉም ቦታዎች ተወስደዋል' : 'ALL SPOTS CLAIMED')
                    : (isAm ? 'አሁን ክፍት ነው' : 'LIVE NOW')}
                </span>
              </span>

              <div className="flex items-center gap-1.5">
                {hasValidEndCountdown && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-[10px] font-mono font-black border border-indigo-200/80 dark:border-indigo-700/50">
                    <Clock size={11} />
                    <span>{formatCountdown(endsAtMs - clockNowMs)}</span>
                  </span>
                )}
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10.5px] font-black">
                  <Users size={12} />
                  <span>
                    {remainingSlots}/{totalSlots} {isAm ? 'ቀርቷል' : 'left'}
                  </span>
                </span>
              </div>
            </div>

            {/* Hero Gift Icon & 2 Announcements */}
            <div className="text-center space-y-3 py-1">
              <div className="w-20 h-20 mx-auto rounded-3xl bg-gradient-to-br from-amber-400 via-orange-500 to-rose-500 text-white flex items-center justify-center shadow-xl shadow-orange-500/30 animate-bounce">
                <Gift size={40} strokeWidth={2.2} />
              </div>

              <div className="inline-block px-4 py-1 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-700/50">
                <span className="text-2xl font-black text-orange-600 dark:text-amber-400">
                  {activeBonusDrop.reward_amount} ETB
                </span>
              </div>

              <div className="space-y-1.5 px-1">
                <h2 className="text-lg font-black text-slate-900 dark:text-white leading-snug">
                  {displayTitle}
                </h2>
                <p className="text-xs font-bold text-slate-500 dark:text-slate-300 leading-relaxed">
                  {displaySubtitle}
                </p>
              </div>
            </div>

            {/* Slots Progress Bar */}
            <div className="bg-slate-50 dark:bg-slate-800/70 rounded-2xl p-3 border border-slate-200/80 dark:border-slate-700/60 space-y-1.5">
              <div className="flex justify-between text-[11px] font-black">
                <span className="text-slate-500 dark:text-slate-400">
                  {isAm ? 'የተወሰዱ ቦታዎች' : 'Claimed Spots'}
                </span>
                <span className="text-orange-600 dark:text-amber-400">
                  {claimedSlots} / {totalSlots}
                </span>
              </div>
              <div className="h-2.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500 rounded-full transition-all duration-500"
                  style={{ width: `${fillPct}%` }}
                />
              </div>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2">
                <AlertCircle size={15} className="shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="button"
              disabled={claiming || isAllClaimed}
              onClick={handleClaim}
              className={`w-full py-4 rounded-2xl font-black text-base transition-all flex items-center justify-center gap-2 ${
                isAllClaimed
                  ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                  : 'bg-gradient-to-r from-orange-500 via-amber-500 to-rose-500 hover:from-orange-600 hover:to-rose-600 text-white shadow-[0_8px_24px_rgba(249,115,22,0.4)] active:scale-[0.98] disabled:opacity-50 cursor-pointer'
              }`}
            >
              <Gift size={20} />
              <span>
                {claiming
                  ? (isAm ? 'እየተወሰደ ነው...' : 'Claiming...')
                  : isAllClaimed
                  ? (isAm ? 'ሁሉም ቦታዎች ተወስደዋል' : 'All Spots Claimed')
                  : (isAm
                    ? `🎁 ${activeBonusDrop.reward_amount} ብር አሁን ውሰድ`
                    : `🎁 Tap to Claim ${activeBonusDrop.reward_amount} ETB`)}
              </span>
            </button>
          </div>
        ) : (
          /* ── NO ACTIVE DROP ── */
          <div className="bg-white dark:bg-[#0f172a] rounded-3xl p-8 border border-slate-200 dark:border-slate-800 text-center space-y-3 shadow-sm">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center">
              <Clock size={28} />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-black text-slate-800 dark:text-white">
                {isAm ? 'በአሁኑ ጊዜ ክፍት የስጦታ ዙር የለም' : 'No Active Gift Drop Right Now'}
              </h3>
              <p className="text-xs font-medium text-slate-400">
                {isAm
                  ? 'ሁሉም ቦታዎች ተወስደዋል ወይም ቀጣዩ ዙር ገና አልጀመረም።'
                  : 'All spots have been claimed or the next drop has not started yet.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="px-5 py-2.5 rounded-xl bg-amber-500 text-white text-xs font-black shadow-sm active:scale-95 cursor-pointer"
            >
              {isAm ? 'ወደ ጨዋታዎች ተመለስ' : 'Back to Games'}
            </button>
          </div>
        )}

        {/* ── LIVE CLAIMED PLAYERS FEED (Real + System Claimers Seamless Feed) ── */}
        {activeBonusDrop && activeBonusDrop.status !== 'scheduled' && (activeBonusDrop.recent_claims?.length || 0) > 0 && (
          <div className="bg-white dark:bg-[#0f172a] rounded-3xl p-4 border border-slate-200/90 dark:border-slate-800 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                <h3 className="text-xs font-black text-slate-800 dark:text-white uppercase tracking-wide">
                  {isAm ? 'የወሰዱ ተጫዋቾች' : 'Claimed Players'}
                </h3>
              </div>
              <span className="text-[10.5px] font-black px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                {claimedSlots} / {totalSlots}
              </span>
            </div>

            <div className="space-y-1.5 max-h-72 overflow-y-auto pr-0.5">
              {activeBonusDrop.recent_claims!.map((c, idx) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700/60 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-6 h-6 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 text-[10px] font-black flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="font-black text-slate-800 dark:text-slate-100 truncate text-[11.5px]">
                        {c.first_name || 'Player'}
                      </p>
                      <p className="text-[9.5px] font-semibold text-slate-400">
                        {formatEatTimeOnly(c.claimed_at)} EAT
                      </p>
                    </div>
                  </div>
                  <span className="font-black text-emerald-600 dark:text-emerald-400 text-[11.5px] shrink-0">
                    +{Number(c.amount || activeBonusDrop.reward_amount).toLocaleString('en-US')} ETB
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
