import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Ticket,
  Phone,
  Trophy,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Megaphone,
  Wallet,
  History,
  RefreshCw,
} from 'lucide-react';
import toast from 'react-hot-toast';
import WebApp from '@twa-dev/sdk';
import { useGameStore } from '../store/gameStore';
import { getAuthHeaders } from '../lib/api';
import Ita3DLotteryDrum, { ItaWinnerView } from '../components/Ita3DLotteryDrum';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface ItaTicketView {
  number: number;
  user_id: string;
  telegram_id: string;
  name: string;
  phone: string;
  price: number;
  bought_at: string;
}

interface ItaRoundView {
  id: string;
  title: string;
  description?: string;
  ticket_price: number;
  total_tickets: number;
  max_tickets_per_user?: number;
  prize_1: number;
  prize_2: number;
  prize_3: number;
  status: 'open' | 'full' | 'scheduled' | 'drawing' | 'completed' | 'cancelled';
  tickets: ItaTicketView[];
  winners: ItaWinnerView[];
  draw_at: string | null;
  draw_started_at: string | null;
  draw_interval_seconds: number;
  next_reveal_at: string | null;
  announcement: string | null;
  announced_at: string | null;
  sold_count: number;
  remaining_count: number;
  total_pool: number;
  collected_amount: number;
  total_prizes: number;
  created_at: string;
  completed_at: string | null;
}

export default function Ita() {
  const navigate = useNavigate();
  const { user, refreshBalance, fetchUser, language, setAuthModalOpen } = useGameStore();
  const isAm = language === 'am';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeRound, setActiveRound] = useState<ItaRoundView | null>(null);
  const [history, setHistory] = useState<ItaRoundView[]>([]);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);

  // User ticket mark/unmark selection
  const [selectedNumbers, setSelectedNumbers] = useState<number[]>([]);
  const [phoneInput, setPhoneInput] = useState('');
  const [needsPhoneModal, setNeedsPhoneModal] = useState(false);
  const [buying, setBuying] = useState(false);
  const [inspectTicket, setInspectTicket] = useState<ItaTicketView | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [drawCountdown, setDrawCountdown] = useState('00:00');
  const [insufficientModal, setInsufficientModal] = useState<{
    required: number;
    balance: number;
    countdown: number;
  } | null>(null);

  const loadState = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const res = await fetch(`${API_URL}/ita/current`);
      const data = await res.json();
      if (data?.server_time) {
        setServerOffsetMs(new Date(data.server_time).getTime() - Date.now());
      }
      setActiveRound(data?.active_round || null);
      setHistory(Array.isArray(data?.history) ? data.history : []);

      // Drop any locally marked numbers that someone else just bought
      if (data?.active_round?.tickets) {
        const taken = new Set<number>(data.active_round.tickets.map((t: ItaTicketView) => t.number));
        setSelectedNumbers((prev) => prev.filter((n) => !taken.has(n)));
      }
    } catch {
      // silent retry on next poll
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

  // Faster polling during live 3D draw so 1st/2nd/3rd reveals feel instant!
  useEffect(() => {
    const ms = activeRound?.status === 'drawing' ? 1500 : 5000;
    const timer = setInterval(() => loadState(true), ms);
    return () => clearInterval(timer);
  }, [activeRound?.status, loadState]);

  const ticketMap = useMemo(() => {
    const map = new Map<number, ItaTicketView>();
    if (activeRound?.tickets) {
      for (const t of activeRound.tickets) {
        map.set(t.number, t);
      }
    }
    return map;
  }, [activeRound]);

  const maxPerUser = Math.max(1, Number(activeRound?.max_tickets_per_user || 3));
  const myOwnedCount = useMemo(() => {
    if (!activeRound?.tickets || !user?.telegram_id) return 0;
    return activeRound.tickets.filter((t) => String(t.telegram_id) === String(user.telegram_id)).length;
  }, [activeRound, user?.telegram_id]);

  const toggleNumber = (num: number) => {
    if (!activeRound || activeRound.status !== 'open') return;
    const taken = ticketMap.get(num);
    if (taken) {
      setInspectTicket(taken);
      return;
    }
    setInspectTicket(null);
    setSelectedNumbers((prev) => {
      if (prev.includes(num)) {
        return prev.filter((n) => n !== num);
      }
      if (myOwnedCount + prev.length >= maxPerUser) {
        toast.error(
          isAm
            ? `አንድ ሰው ከፍተኛው ${maxPerUser} ቲኬት ብቻ መግዛት ይችላል!`
            : `Max ${maxPerUser} ticket(s) allowed per user!`
        );
        return prev;
      }
      return [...prev, num].sort((a, b) => a - b);
    });
    try {
      WebApp?.HapticFeedback?.selectionChanged();
    } catch {}
  };

  const totalCost = activeRound ? selectedNumbers.length * activeRound.ticket_price : 0;
  const userMainBalance = Number(user?.main_balance || 0);
  const userHasPhone = Boolean(user?.phone_number && String(user.phone_number).trim().length >= 9);

  // Live scheduled draw countdown tick
  useEffect(() => {
    if (activeRound?.status !== 'scheduled' || !activeRound.draw_at) {
      setDrawCountdown('00:00');
      return;
    }
    const update = () => {
      const diff = Math.max(
        0,
        Math.floor((new Date(activeRound.draw_at!).getTime() - (Date.now() + serverOffsetMs)) / 1000)
      );
      const hrs = Math.floor(diff / 3600);
      const mins = Math.floor((diff % 3600) / 60);
      const secs = diff % 60;
      setDrawCountdown(
        hrs > 0
          ? `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
          : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
      );
    };
    update();
    const t = setInterval(update, 500);
    return () => clearInterval(t);
  }, [activeRound?.status, activeRound?.draw_at, serverOffsetMs]);

  // 5-second auto-redirect countdown to /deposit when insufficient balance popup is open
  useEffect(() => {
    if (!insufficientModal) return;
    if (insufficientModal.countdown <= 0) {
      setInsufficientModal(null);
      navigate('/deposit');
      return;
    }
    const timer = setTimeout(() => {
      setInsufficientModal((prev) =>
        prev ? { ...prev, countdown: prev.countdown - 1 } : null
      );
    }, 1000);
    return () => clearTimeout(timer);
  }, [insufficientModal, navigate]);

  const handleBuy = async (phoneOverride?: string) => {
    if (!activeRound || selectedNumbers.length === 0) return;

    if (!user && !WebApp?.initData) {
      // If guest has 0 balance, still show attractive insufficient balance popup so they can deposit/login
      if (userMainBalance < totalCost) {
        setInsufficientModal({ required: totalCost, balance: userMainBalance, countdown: 5 });
        return;
      }
      setAuthModalOpen(true);
      return;
    }

    if (userMainBalance < totalCost) {
      setInsufficientModal({ required: totalCost, balance: userMainBalance, countdown: 5 });
      return;
    }

    if (!userHasPhone && !phoneOverride) {
      setPhoneInput(user?.phone_number || '');
      setNeedsPhoneModal(true);
      return;
    }

    setBuying(true);
    try {
      const res = await fetch(`${API_URL}/ita/buy`, {
        method: 'POST',
        headers: getAuthHeaders(true),
        body: JSON.stringify({
          round_id: activeRound.id,
          ticket_numbers: selectedNumbers,
          phone_number: phoneOverride || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (String(data?.error || '').includes('PHONE_REQUIRED')) {
          setNeedsPhoneModal(true);
          return;
        }
        throw new Error(data?.error || 'Could not buy tickets');
      }

      if (data?.round) setActiveRound(data.round);
      await Promise.allSettled([refreshBalance(), fetchUser()]);
      setSelectedNumbers([]);
      setNeedsPhoneModal(false);
      setPhoneInput('');
      try {
        WebApp?.HapticFeedback?.notificationOccurred('success');
      } catch {}
      toast.success(
        isAm
          ? `🎉 ${data.bought_tickets?.length || 1} የዕጣ ቲኬት በተሳካ ሁኔታ ገዝተዋል!`
          : `🎉 Bought ${data.bought_tickets?.length || 1} Ita ticket(s)!`
      );
    } catch (err: any) {
      toast.error(err?.message || 'Failed to buy tickets');
    } finally {
      setBuying(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#070b14] flex items-center justify-center">
        <Loader2 className="w-9 h-9 text-amber-500 animate-spin" />
      </div>
    );
  }

  const latestCompleted = history[0] || null;
  const soldPct = activeRound
    ? Math.min(100, Math.round((activeRound.sold_count / Math.max(1, activeRound.total_tickets)) * 100))
    : 0;

  return (
    <div className="min-h-screen bg-gradient-to-b from-amber-50/60 via-slate-50 to-slate-100 dark:from-[#0a1020] dark:via-[#070b14] dark:to-[#070b14] pb-28">
      {/* Header */}
      <div className="sticky top-0 z-30 bg-white/90 dark:bg-[#0b1120]/90 backdrop-blur-lg border-b border-amber-200/70 dark:border-slate-800 px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-amber-400 via-orange-500 to-rose-500 text-white flex items-center justify-center shadow-md shadow-amber-500/30 shrink-0">
            <Ticket size={20} strokeWidth={2.5} />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-black text-slate-900 dark:text-white leading-none flex items-center gap-1.5">
              <span>{isAm ? 'ህዳሴ እጣ' : 'Hdase Ita'}</span>
            </h1>
            <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {isAm ? 'ከዋና ሂሳብ ብቻ ይግዙ • 1ኛ፣ 2ኛ፣ 3ኛ ያሸንፉ' : 'Main Balance only • Win 1st, 2nd & 3rd'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="px-2.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex items-center gap-1">
            <Wallet size={12} className="text-emerald-600" />
            <span className="text-[11px] font-black text-emerald-700 dark:text-emerald-300">
              {userMainBalance.toLocaleString()} {isAm ? 'ብር' : 'ETB'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => loadState()}
            className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center active:scale-90 transition-all"
            aria-label="Refresh"
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      <div className="p-3.5 space-y-3.5 max-w-md mx-auto">
        {/* Active Round Section */}
        {activeRound ? (
          <>
            {/* Announcement Banner */}
            {activeRound.announcement && (
              <div className="rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 p-[1.5px] shadow-md">
                <div className="rounded-[14px] bg-white dark:bg-slate-900 px-3 py-2.5 flex items-start gap-2.5">
                  <div className="w-7 h-7 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 flex items-center justify-center shrink-0 mt-0.5">
                    <Megaphone size={14} />
                  </div>
                  <p className="text-xs font-extrabold text-slate-800 dark:text-slate-100 leading-snug">
                    {activeRound.announcement.replace(/#/g, '')}
                  </p>
                </div>
              </div>
            )}

            {/* Animated Lottery Drum — ONLY bought ticket numbers enter the chamber */}
            <Ita3DLotteryDrum
              soldTicketNumbers={activeRound.tickets.map((t) => t.number)}
              isSpinning={activeRound.status === 'drawing'}
              isScheduled={activeRound.status === 'scheduled'}
              drawAt={activeRound.draw_at}
              nextRevealAt={activeRound.next_reveal_at}
              winners={activeRound.winners}
              serverTimeOffsetMs={serverOffsetMs}
              isAm={isAm}
            />

            {/* Scheduled Draw Live Countdown Card */}
            {activeRound.status === 'scheduled' && activeRound.draw_at && (
              <div className="rounded-2xl bg-gradient-to-r from-indigo-600 via-purple-600 to-rose-600 text-white p-3.5 shadow-lg flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-wider text-amber-200">
                    {isAm ? '⏰ የዕጣ ማውጫ ሰዓት ተቆርጧል' : '⏰ Draw Scheduled'}
                  </p>
                  <p className="text-xs font-extrabold mt-0.5 truncate">
                    {isAm ? 'ሁሉም ቲኬቶች ተሽጠዋል — ዝግጁ ይሁኑ!' : 'All tickets sold — get ready!'}
                  </p>
                  <p className="text-[10px] font-bold text-white/80 mt-0.5">
                    {new Date(activeRound.draw_at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </p>
                </div>
                <div className="px-3.5 py-2 rounded-2xl bg-black/30 border border-white/25 text-center shrink-0">
                  <p className="text-[9px] font-bold text-amber-200 uppercase">
                    {isAm ? 'የቀረ ሰዓት' : 'Starts In'}
                  </p>
                  <p className="text-xl font-black text-amber-300 tabular-nums tracking-wider leading-tight">
                    {drawCountdown}
                  </p>
                </div>
              </div>
            )}

            {/* Live Drawing Status Card */}
            {activeRound.status === 'drawing' && (
              <div className="rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-rose-600 text-white px-3.5 py-2.5 shadow-lg flex items-center justify-between gap-2 animate-pulse">
                <span className="text-xs font-black">
                  {isAm
                    ? '🎰 እጣው አሁን በቀጥታ እየወጣ ነው! አሸናፊዎች እየተመረጡ ነው...'
                    : '🎰 Live Draw in progress! Selecting winners...'}
                </span>
              </div>
            )}

            {/* Prizes Summary Row */}
            <div className="rounded-2xl bg-white dark:bg-[#111729] border border-slate-200 dark:border-slate-800 shadow-sm p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-black text-slate-900 dark:text-white">{activeRound.title.replace(/#/g, '')}</h2>
                  <p className="text-[11px] font-bold text-slate-500">
                    {isAm ? 'የአንድ ቲኬት ዋጋ' : 'Ticket Price'}:{' '}
                    <span className="text-amber-600 font-black">
                      {activeRound.ticket_price.toLocaleString()} {isAm ? 'ብር' : 'ETB'}
                    </span>
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase ${
                    activeRound.status === 'open'
                      ? 'bg-emerald-100 text-emerald-700'
                      : activeRound.status === 'drawing'
                      ? 'bg-rose-100 text-rose-700 animate-pulse'
                      : 'bg-amber-100 text-amber-700'
                  }`}
                >
                  {activeRound.status === 'open'
                    ? isAm ? 'ክፍት ነው' : 'OPEN'
                    : activeRound.status === 'full'
                    ? isAm ? 'ሙሉ ተሽጧል' : 'FULL'
                    : activeRound.status === 'scheduled'
                    ? isAm ? 'ሰዓት ተቆርጧል' : 'SCHEDULED'
                    : isAm ? 'እየወጣ ነው' : 'LIVE DRAW'}
                </span>
              </div>

              {/* 1st / 2nd / 3rd Prize Cards */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-gradient-to-br from-amber-50 to-yellow-100/80 dark:from-amber-950/40 dark:to-amber-900/20 border border-amber-300/70 p-2 text-center">
                  <p className="text-[10px] font-black text-amber-700 dark:text-amber-300">🥇 {isAm ? '1ኛ ሽልማት' : '1st Prize'}</p>
                  <p className="text-sm font-black text-slate-900 dark:text-white mt-0.5">
                    {activeRound.prize_1.toLocaleString()} {isAm ? 'ብር' : 'ETB'}
                  </p>
                </div>
                <div className="rounded-xl bg-gradient-to-br from-slate-50 to-slate-200/70 dark:from-slate-800/70 dark:to-slate-900/40 border border-slate-300/70 p-2 text-center">
                  <p className="text-[10px] font-black text-slate-600 dark:text-slate-300">🥈 {isAm ? '2ኛ ሽልማት' : '2nd Prize'}</p>
                  <p className="text-sm font-black text-slate-900 dark:text-white mt-0.5">
                    {activeRound.prize_2.toLocaleString()} {isAm ? 'ብር' : 'ETB'}
                  </p>
                </div>
                <div className="rounded-xl bg-gradient-to-br from-orange-50 to-amber-100/70 dark:from-orange-950/40 dark:to-orange-900/20 border border-orange-300/70 p-2 text-center">
                  <p className="text-[10px] font-black text-orange-700 dark:text-orange-300">🥉 {isAm ? '3ኛ ሽልማት' : '3rd Prize'}</p>
                  <p className="text-sm font-black text-slate-900 dark:text-white mt-0.5">
                    {activeRound.prize_3.toLocaleString()} {isAm ? 'ብር' : 'ETB'}
                  </p>
                </div>
              </div>

              {/* Ticket Sold Progress */}
              <div>
                <div className="flex items-center justify-between text-[11px] font-extrabold mb-1">
                  <span className="text-slate-600 dark:text-slate-300">
                    {isAm ? 'የተሸጡ ቲኬቶች' : 'Tickets Sold'}: {activeRound.sold_count} / {activeRound.total_tickets}
                  </span>
                  <span className="text-amber-600">{soldPct}%</span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-400 via-orange-500 to-emerald-500 transition-all duration-500"
                    style={{ width: `${soldPct}%` }}
                  />
                </div>
              </div>

              {/* Phone required reminder banner (clickable button to insert phone number) */}
              {!userHasPhone && activeRound.status === 'open' && (
                <button
                  type="button"
                  onClick={() => {
                    setPhoneInput(user?.phone_number || '');
                    setNeedsPhoneModal(true);
                  }}
                  className="w-full rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300/80 dark:border-amber-700/70 px-3 py-2.5 flex items-center justify-between gap-2 text-left active:scale-[0.98] transition-all cursor-pointer"
                >
                  <span className="flex items-center gap-2 text-[11px] font-bold text-amber-800 dark:text-amber-200 min-w-0">
                    <Phone size={14} className="shrink-0 text-amber-600 dark:text-amber-400" />
                    <span className="truncate">
                      {isAm
                        ? 'እጣ ለመግዛት ስልክ ቁጥርዎን ማስገባት አስፈላጊ ነው።'
                        : 'Phone number required to buy Ita tickets.'}
                    </span>
                  </span>
                  <span className="shrink-0 px-2.5 py-1 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 text-white text-[10px] font-black shadow-sm">
                    {isAm ? 'ስልክ አስገባ' : 'Add Phone'}
                  </span>
                </button>
              )}
            </div>

            {/* Interactive Ticket Grid (Mark / Unmark) */}
            <div className="rounded-2xl bg-white dark:bg-[#111729] border border-slate-200 dark:border-slate-800 shadow-sm p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Sparkles size={14} className="text-amber-500" />
                  <span>{isAm ? `ቲኬት ቁጥር ይምረጡ (ከፍተኛ ${maxPerUser})` : `Select Numbers (Max ${maxPerUser})`}</span>
                </h3>
                <div className="flex items-center gap-2 text-[9px] font-bold text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-slate-950 dark:bg-emerald-500 inline-block" />
                    {isAm ? 'የተመረጠ' : 'Selected'}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-slate-300 dark:bg-white border border-slate-400/50 inline-block" />
                    {isAm ? 'ተሽጧል' : 'Sold'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {Array.from({ length: activeRound.total_tickets }, (_, i) => i + 1).map((num) => {
                  const taken = ticketMap.get(num);
                  const isSelected = selectedNumbers.includes(num);
                  const isMine = taken && user?.telegram_id && String(taken.telegram_id) === String(user.telegram_id);
                  const isWinner = activeRound.winners.find((w) => w.ticket_number === num);

                  return (
                    <button
                      key={num}
                      type="button"
                      onClick={() => toggleNumber(num)}
                      className={`relative rounded-2xl p-2 min-h-[68px] flex flex-col items-center justify-center border-2 transition-all active:scale-95 ${
                        isWinner
                          ? 'bg-gradient-to-br from-amber-300 to-yellow-500 border-amber-600 text-slate-950 shadow-md'
                          : taken
                          ? isMine
                            ? 'bg-indigo-50 dark:bg-indigo-600 border-indigo-400 dark:border-indigo-300 text-indigo-900 dark:text-white'
                            : 'bg-slate-100 dark:bg-white border-slate-300 dark:border-slate-200 text-slate-600 dark:text-slate-900'
                          : isSelected
                          ? 'bg-gradient-to-br from-slate-900 via-black to-slate-800 dark:from-emerald-500 dark:via-emerald-600 dark:to-teal-600 border-amber-400/90 dark:border-emerald-300 text-white shadow-lg shadow-slate-950/40 dark:shadow-emerald-500/35 scale-[1.03]'
                          : 'bg-[#4a2b18] dark:bg-[#3d2314] border-[#7c4a2d] dark:border-[#7c4a2d] text-white dark:text-amber-50 hover:border-amber-400 shadow-sm'
                      }`}
                    >
                      <span className="text-lg font-black leading-none">{num}</span>
                      {taken ? (
                        <>
                          <span className="text-[9px] font-black mt-1 truncate max-w-full">
                            {isMine ? (isAm ? 'የእርስዎ' : 'Yours') : taken.name}
                          </span>
                          <span className="text-[8px] font-bold opacity-85 truncate max-w-full">
                            {taken.phone}
                          </span>
                        </>
                      ) : isSelected ? (
                        <span className="text-[9px] font-black mt-1 inline-flex items-center gap-0.5">
                          <CheckCircle2 size={10} />
                          {isAm ? 'ተመርጧል' : 'Marked'}
                        </span>
                      ) : (
                        <span className="text-[9px] font-bold text-amber-300 dark:text-amber-200 mt-1">
                          {activeRound.ticket_price} {isAm ? 'ብር' : 'ETB'}
                        </span>
                      )}

                      {isWinner && (
                        <span className="absolute -top-2 -right-1.5 text-sm drop-shadow">
                          {isWinner.rank === 1 ? '🥇' : isWinner.rank === 2 ? '🥈' : '🥉'}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Inspected buyer info strip */}
              {inspectTicket && (
                <div className="rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-black text-indigo-900 dark:text-indigo-200 truncate">
                      {isAm ? `ቲኬት ${inspectTicket.number}` : `Ticket ${inspectTicket.number}`} • {inspectTicket.name}
                    </p>
                    <p className="text-[11px] font-bold text-indigo-600 dark:text-indigo-300 flex items-center gap-1">
                      <Phone size={11} />
                      {inspectTicket.phone}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInspectTicket(null)}
                    className="text-[10px] font-black text-slate-400 px-2 py-1"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Buy Action Bar */}
              {activeRound.status === 'open' && selectedNumbers.length > 0 && (
                <div className="pt-1 space-y-2">
                  <div className="flex items-center justify-between text-xs font-black px-1">
                    <span className="text-slate-600 dark:text-slate-300">
                      {isAm
                        ? `የተመረጡ: ${selectedNumbers.join(', ')}`
                        : `Selected: ${selectedNumbers.join(', ')}`}
                    </span>
                    <span className="text-emerald-600">
                      {totalCost.toLocaleString()} {isAm ? 'ብር' : 'ETB'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={buying}
                    onClick={() => handleBuy()}
                    className="w-full h-12 rounded-2xl bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-500 text-white font-black text-sm shadow-lg shadow-emerald-600/30 active:scale-[0.98] disabled:opacity-60 flex items-center justify-center gap-2 transition-all"
                  >
                    {buying ? (
                      <Loader2 size={18} className="animate-spin" />
                    ) : (
                      <>
                        <Ticket size={18} />
                        <span>
                          {isAm
                            ? `${selectedNumbers.length} ቲኬት ግዛ (${totalCost.toLocaleString()} ብር)`
                            : `Buy ${selectedNumbers.length} Ticket(s) — ${totalCost.toLocaleString()} ETB`}
                        </span>
                      </>
                    )}
                  </button>
                  <p className="text-center text-[10px] font-bold text-slate-400">
                    {isAm
                      ? '⚠ ከዋና ሂሳብ ብቻ ይቆረጣል (ከቦነስ ሂሳብ አይቻልም)'
                      : '⚠ Deducted from Main Balance only (bonus balance excluded)'}
                  </p>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="space-y-3">
            <Ita3DLotteryDrum
              soldTicketNumbers={[]}
              isSpinning={false}
              winners={latestCompleted?.winners || []}
              isAm={isAm}
            />
            <div className="rounded-2xl bg-white dark:bg-[#111729] border border-slate-200 dark:border-slate-800 p-5 text-center space-y-1.5">
              <AlertCircle size={28} className="mx-auto text-amber-500" />
              <h2 className="text-sm font-black text-slate-900 dark:text-white">
                {isAm ? 'አሁን ክፍት እጣ የለም' : 'No active Ita round right now'}
              </h2>
              <p className="text-xs font-semibold text-slate-500">
                {isAm
                  ? 'አዲስ እጣ ሲከፈት እዚህ ላይ ይታያል። ከታች ያለፈውን ውጤት ይመልከቱ!'
                  : 'New rounds will appear here as soon as Admin launches them.'}
              </p>
            </div>
          </div>
        )}

        {/* Past Winners / History */}
        {history.length > 0 && (
          <div className="rounded-2xl bg-white dark:bg-[#111729] border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
            <button
              type="button"
              onClick={() => setShowHistory((s) => !s)}
              className="w-full px-4 py-3 flex items-center justify-between text-xs font-black text-slate-800 dark:text-white"
            >
              <span className="flex items-center gap-2">
                <History size={15} className="text-amber-500" />
                {isAm ? 'ያለፉ የዕጣ ውጤቶች' : 'Previous Ita Results'} ({history.length})
              </span>
              <span className="text-amber-600">{showHistory ? '▲' : '▼'}</span>
            </button>

            {showHistory && (
              <div className="px-3.5 pb-3.5 space-y-2.5 border-t border-slate-100 dark:border-slate-800 pt-2.5">
                {history.map((round) => (
                  <div
                    key={round.id}
                    className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between text-xs font-black">
                      <span className="text-slate-900 dark:text-white">{round.title}</span>
                      <span className="text-slate-400 text-[10px]">
                        {round.completed_at ? new Date(round.completed_at).toLocaleDateString() : ''}
                      </span>
                    </div>
                    <div className="space-y-1">
                      {round.winners.map((w) => (
                        <div
                          key={`${round.id}-${w.rank}`}
                          className="flex items-center justify-between text-[11px] bg-white dark:bg-slate-800 rounded-lg px-2.5 py-1.5"
                        >
                          <span className="font-black text-slate-800 dark:text-slate-100 truncate">
                            {w.rank === 1 ? '🥇' : w.rank === 2 ? '🥈' : '🥉'} {w.ticket_number} • {w.name} ({w.phone})
                          </span>
                          <span className="font-black text-emerald-600 shrink-0 ml-2">
                            {w.prize.toLocaleString()} {isAm ? 'ብር' : 'ETB'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Attractive Insufficient Main Balance Popup (5s auto-redirect to Deposit) */}
      {insufficientModal && (
        <div
          className="fixed inset-0 z-[130] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInsufficientModal(null);
          }}
        >
          <div className="relative w-full max-w-xs bg-white dark:bg-[#111729] rounded-3xl shadow-2xl border border-amber-300/70 dark:border-amber-500/40 overflow-hidden">
            <div className="h-2 w-full bg-gradient-to-r from-rose-500 via-orange-500 to-amber-400" />
            <div className="p-5 text-center space-y-3.5">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-rose-500 to-orange-500 text-white flex items-center justify-center shadow-lg shadow-rose-500/30">
                <Wallet size={26} />
              </div>

              <div className="space-y-1">
                <h3 className="text-lg font-black text-slate-900 dark:text-white leading-tight">
                  {isAm ? 'በቂ ዋና ሂሳብ የለም!' : 'Insufficient Main Balance!'}
                </h3>
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-300 leading-relaxed">
                  {isAm
                    ? `የመረጡትን እጣ ለመግዛት ${insufficientModal.required.toLocaleString()} ብር ያስፈልጋል። (ከዋና ሂሳብ ብቻ — ከቦነስ አይቻልም)`
                    : `You need ${insufficientModal.required.toLocaleString()} ETB in Main Balance to buy the selected ticket(s).`}
                </p>
              </div>

              {/* Balance breakdown cards */}
              <div className="grid grid-cols-2 gap-2 text-center">
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5">
                  <p className="text-[10px] font-bold text-slate-400">
                    {isAm ? 'ዋና ሂሳብዎ' : 'Your Balance'}
                  </p>
                  <p className="text-sm font-black text-rose-600 dark:text-rose-400 mt-0.5">
                    {insufficientModal.balance.toLocaleString()} {isAm ? 'ብር' : 'ETB'}
                  </p>
                </div>
                <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-700/60 p-2.5">
                  <p className="text-[10px] font-bold text-amber-700 dark:text-amber-300">
                    {isAm ? 'የሚያስፈልገው' : 'Required'}
                  </p>
                  <p className="text-sm font-black text-amber-700 dark:text-amber-300 mt-0.5">
                    {insufficientModal.required.toLocaleString()} {isAm ? 'ብር' : 'ETB'}
                  </p>
                </div>
              </div>

              {/* 5-second countdown progress bar */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-black text-emerald-600 dark:text-emerald-400">
                  {isAm
                    ? `በ ${insufficientModal.countdown} ሰከንድ ውስጥ ወደ ገንዘብ ማስገቢያ ይወስድዎታል...`
                    : `Redirecting to Deposit in ${insufficientModal.countdown}s...`}
                </p>
                <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-400 via-orange-500 to-emerald-500 transition-all duration-1000 ease-linear"
                    style={{ width: `${(insufficientModal.countdown / 5) * 100}%` }}
                  />
                </div>
              </div>

              <div className="space-y-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setInsufficientModal(null);
                    navigate('/deposit');
                  }}
                  className="w-full h-11 rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 text-white font-black text-xs shadow-lg shadow-orange-500/30 active:scale-95 transition-all"
                >
                  {isAm ? 'አሁኑኑ ገንዘብ አስገባ →' : 'Deposit Now →'}
                </button>
                <button
                  type="button"
                  onClick={() => setInsufficientModal(null)}
                  className="w-full h-9 rounded-xl text-[11px] font-bold text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-all"
                >
                  {isAm ? 'በኋላ ላይ • Stay Here' : 'Stay Here'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Required Phone Number Modal before buying Ita */}
      {needsPhoneModal && (
        <div
          className="fixed inset-0 z-[120] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget) setNeedsPhoneModal(false);
          }}
        >
          <div className="w-full max-w-xs bg-white dark:bg-[#111729] rounded-3xl shadow-2xl border border-emerald-200 dark:border-emerald-700/60 overflow-hidden">
            <div className="h-1.5 w-full bg-gradient-to-r from-emerald-500 via-teal-500 to-amber-400" />
            <div className="p-5 space-y-3.5">
              <div className="text-center space-y-1.5">
                <div className="w-[52px] h-[52px] mx-auto rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-lg shadow-emerald-500/30">
                  <Phone size={24} />
                </div>
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  {isAm ? 'ስልክ ቁጥርዎን ያስገቡ' : 'Phone Number Required'}
                </h3>
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-300 leading-relaxed">
                  {isAm
                    ? 'የእጣ ቲኬት ለመግዛት እና አሸናፊ ሲሆኑ በፍጥነት ለማሳወቅ ስልክ ቁጥርዎ ያስፈልጋል።'
                    : 'Required to attach to your ticket and contact winners.'}
                </p>
              </div>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-black text-emerald-700 dark:text-emerald-400">
                  🇪🇹
                </span>
                <input
                  type="tel"
                  inputMode="tel"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  placeholder="0996598686"
                  className="w-full h-11 rounded-xl border-2 border-emerald-300 dark:border-emerald-700 focus:border-emerald-500 pl-10 pr-3.5 text-sm font-black text-slate-900 dark:text-white bg-emerald-50/40 dark:bg-slate-900 outline-none tracking-wide"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setNeedsPhoneModal(false)}
                  className="flex-1 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-black text-xs active:scale-95 transition-all"
                >
                  {isAm ? 'ሰርዝ' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={buying || phoneInput.trim().length < 9}
                  onClick={() => {
                    if (selectedNumbers.length === 0) {
                      setNeedsPhoneModal(false);
                      toast.success(
                        isAm
                          ? 'አሁን ቲኬት ቁጥር ይምረጡና ይግዙ!'
                          : 'Now select a ticket number and buy!'
                      );
                      return;
                    }
                    handleBuy(phoneInput.trim());
                  }}
                  className="flex-1 h-10 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-black text-xs shadow-md shadow-emerald-600/25 disabled:opacity-50 active:scale-95 transition-all"
                >
                  {buying ? '...' : isAm ? 'አስቀምጥና ግዛ' : 'Save & Buy'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
