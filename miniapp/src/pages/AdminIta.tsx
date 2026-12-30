import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Ticket,
  Plus,
  Play,
  Calendar,
  Megaphone,
  Trash2,
  RefreshCw,
  Loader2,
  Phone,
  Trophy,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { getAuthHeaders } from '../lib/api';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface ItaTicketAdmin {
  number: number;
  user_id: string;
  telegram_id: string;
  name: string;
  phone: string;
  price: number;
  bought_at: string;
}

interface ItaWinnerAdmin {
  rank: 1 | 2 | 3;
  ticket_number: number;
  name: string;
  phone: string;
  prize: number;
  revealed_at: string;
  credited: boolean;
}

interface ItaRoundAdmin {
  id: string;
  title: string;
  ticket_price: number;
  total_tickets: number;
  max_tickets_per_user?: number;
  prize_1: number;
  prize_2: number;
  prize_3: number;
  preset_winner_1?: number | null;
  preset_winner_2?: number | null;
  preset_winner_3?: number | null;
  status: 'open' | 'full' | 'scheduled' | 'drawing' | 'completed' | 'cancelled';
  tickets: ItaTicketAdmin[];
  winners: ItaWinnerAdmin[];
  draw_at: string | null;
  draw_interval_seconds: number;
  announcement: string | null;
  sold_count: number;
  total_pool: number;
  collected_amount: number;
  total_prizes: number;
  created_at: string;
}

export default function AdminIta() {
  const [loading, setLoading] = useState(true);
  const [rounds, setRounds] = useState<ItaRoundAdmin[]>([]);
  const [busy, setBusy] = useState(false);

  // Create form (matches user's example: 200 birr, 15 tickets, 2000/500/200)
  const [title, setTitle] = useState('ህዳሴ ዕጣ 1');
  const [ticketPrice, setTicketPrice] = useState('200');
  const [totalTickets, setTotalTickets] = useState('15');
  const [maxPerUser, setMaxPerUser] = useState('3');
  const [prize1, setPrize1] = useState('2000');
  const [prize2, setPrize2] = useState('500');
  const [prize3, setPrize3] = useState('200');
  const [drawInterval, setDrawInterval] = useState('60');
  const [presetW1, setPresetW1] = useState('');
  const [presetW2, setPresetW2] = useState('');
  const [presetW3, setPresetW3] = useState('');

  // Schedule & Announce controls for active round
  const [scheduleInput, setScheduleInput] = useState('');
  const [announceInput, setAnnounceInput] = useState('');
  const [activeIntervalInput, setActiveIntervalInput] = useState('60');
  const [activeMaxPerUserInput, setActiveMaxPerUserInput] = useState('3');
  const [activePresetW1, setActivePresetW1] = useState('');
  const [activePresetW2, setActivePresetW2] = useState('');
  const [activePresetW3, setActivePresetW3] = useState('');

  const loadRounds = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch(`${API_URL}/ita/admin/rounds`, {
        headers: getAuthHeaders(true),
      });
      const data = await res.json();
      if (Array.isArray(data?.rounds)) {
        setRounds(data.rounds);
        const act = data.rounds.find((r: ItaRoundAdmin) =>
          ['open', 'full', 'scheduled', 'drawing'].includes(r.status)
        );
        if (act && !silent) {
          setActiveIntervalInput(String(act.draw_interval_seconds || 60));
          setActiveMaxPerUserInput(String(act.max_tickets_per_user || 3));
          setActivePresetW1(act.preset_winner_1 ? String(act.preset_winner_1) : '');
          setActivePresetW2(act.preset_winner_2 ? String(act.preset_winner_2) : '');
          setActivePresetW3(act.preset_winner_3 ? String(act.preset_winner_3) : '');
          setAnnounceInput(act.announcement || '');
          if (act.draw_at) {
            const d = new Date(act.draw_at);
            const localIso = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
              .toISOString()
              .slice(0, 16);
            setScheduleInput(localIso);
          }
        }
      }
    } catch {
      if (!silent) toast.error('Failed to load Ita rounds');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRounds();
    const timer = setInterval(() => loadRounds(true), 3000);
    return () => clearInterval(timer);
  }, [loadRounds]);

  const activeRound = rounds.find((r) =>
    ['open', 'full', 'scheduled', 'drawing'].includes(r.status)
  ) || null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/ita/admin/rounds`, {
        method: 'POST',
        headers: getAuthHeaders(true),
        body: JSON.stringify({
          title,
          ticket_price: Number(ticketPrice),
          total_tickets: Number(totalTickets),
          max_tickets_per_user: Number(maxPerUser) || 3,
          prize_1: Number(prize1),
          prize_2: Number(prize2),
          prize_3: Number(prize3),
          preset_winner_1: presetW1.trim() ? Number(presetW1) : null,
          preset_winner_2: presetW2.trim() ? Number(presetW2) : null,
          preset_winner_3: presetW3.trim() ? Number(presetW3) : null,
          draw_interval_seconds: Number(drawInterval) || 60,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to create round');
      toast.success('Ita round created & live!');
      await loadRounds();
    } catch (err: any) {
      toast.error(err?.message || 'Error creating round');
    } finally {
      setBusy(false);
    }
  };

  const handleSchedule = async () => {
    if (!activeRound) return;
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/ita/admin/rounds/${activeRound.id}/schedule`, {
        method: 'PUT',
        headers: getAuthHeaders(true),
        body: JSON.stringify({
          draw_at: scheduleInput ? new Date(scheduleInput).toISOString() : null,
          draw_interval_seconds: Number(activeIntervalInput) || 60,
          max_tickets_per_user: Number(activeMaxPerUserInput) || 3,
          preset_winner_1: activePresetW1.trim() ? Number(activePresetW1) : null,
          preset_winner_2: activePresetW2.trim() ? Number(activePresetW2) : null,
          preset_winner_3: activePresetW3.trim() ? Number(activePresetW3) : null,
          announcement: announceInput,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to schedule');
      toast.success('Schedule saved! Auto-notifying Bot users, Channel/Group & Mobile App!');
      await loadRounds();
    } catch (err: any) {
      toast.error(err?.message || 'Schedule failed');
    } finally {
      setBusy(false);
    }
  };

  const handleAnnounce = async () => {
    if (!activeRound) return;
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/ita/admin/rounds/${activeRound.id}/announce`, {
        method: 'POST',
        headers: getAuthHeaders(true),
        body: JSON.stringify({ message: announceInput }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to announce');
      toast.success('Announcement published to Ita page!');
      await loadRounds(true);
    } catch (err: any) {
      toast.error(err?.message || 'Announcement failed');
    } finally {
      setBusy(false);
    }
  };

  const handleStartDrawNow = async () => {
    if (!activeRound) return;
    if (!confirm('Start the live 3D random draw RIGHT NOW? Winners will be automatically paid to their main balance.')) {
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/ita/admin/rounds/${activeRound.id}/start-draw`, {
        method: 'POST',
        headers: getAuthHeaders(true),
        body: JSON.stringify({ draw_interval_seconds: Number(activeIntervalInput) || 60 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to start draw');
      toast.success('🎰 Live 3D Draw started!');
      await loadRounds(true);
    } catch (err: any) {
      toast.error(err?.message || 'Start draw failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!activeRound) return;
    if (!confirm('Cancel this Ita round and REFUND all ticket buyers back to their main balance?')) {
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/ita/admin/rounds/${activeRound.id}/cancel`, {
        method: 'POST',
        headers: getAuthHeaders(true),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to cancel');
      toast.success('Round cancelled & buyers refunded.');
      await loadRounds();
    } catch (err: any) {
      toast.error(err?.message || 'Cancel failed');
    } finally {
      setBusy(false);
    }
  };

  const previewPool = (Number(ticketPrice) || 0) * (Number(totalTickets) || 0);
  const previewPrizes = (Number(prize1) || 0) + (Number(prize2) || 0) + (Number(prize3) || 0);
  const previewProfit = previewPool - previewPrizes;

  return (
    <div className="min-h-screen bg-slate-50 pb-16">
      {/* Header */}
      <div className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Link
            to="/admin"
            className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center text-slate-700 active:scale-95"
          >
            <ArrowLeft size={18} />
          </Link>
          <div>
            <h1 className="text-base font-black text-slate-900 leading-none">Ita Lottery Manager (እጣ)</h1>
            <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
              Create rounds, schedule 3D draws &amp; announce winners
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => loadRounds()}
          className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center text-slate-600"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      <div className="p-4 max-w-2xl mx-auto space-y-4">
        {loading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="w-8 h-8 text-amber-500 animate-spin" />
          </div>
        ) : activeRound ? (
          /* ACTIVE ROUND CONTROL PANEL */
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-amber-200 shadow-sm p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-black text-slate-900">{activeRound.title}</h2>
                  <p className="text-xs font-bold text-slate-500">
                    Ticket: {activeRound.ticket_price} ETB • Total: {activeRound.total_tickets} • Max/User: {activeRound.max_tickets_per_user || 3} • Interval: {activeRound.draw_interval_seconds}s
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[11px] font-black uppercase bg-amber-100 text-amber-700">
                  {activeRound.status}
                </span>
              </div>

              <div className="grid grid-cols-4 gap-2 text-center">
                <div className="rounded-xl bg-slate-50 p-2">
                  <p className="text-[10px] font-bold text-slate-500">Sold</p>
                  <p className="text-sm font-black text-slate-900">
                    {activeRound.sold_count}/{activeRound.total_tickets}
                  </p>
                </div>
                <div className="rounded-xl bg-emerald-50 p-2">
                  <p className="text-[10px] font-bold text-emerald-700">Collected</p>
                  <p className="text-sm font-black text-emerald-800">
                    {activeRound.collected_amount.toLocaleString()}
                  </p>
                </div>
                <div className="rounded-xl bg-amber-50 p-2">
                  <p className="text-[10px] font-bold text-amber-700">Prizes</p>
                  <p className="text-sm font-black text-amber-800">
                    {activeRound.total_prizes.toLocaleString()}
                  </p>
                </div>
                <div className="rounded-xl bg-indigo-50 p-2">
                  <p className="text-[10px] font-bold text-indigo-700">Profit</p>
                  <p className="text-sm font-black text-indigo-800">
                    {(activeRound.collected_amount - activeRound.total_prizes).toLocaleString()}
                  </p>
                </div>
              </div>

              {/* Prizes */}
              <div className="flex items-center justify-between text-xs font-black bg-slate-50 rounded-xl px-3 py-2">
                <span>🥇 1st: {activeRound.prize_1.toLocaleString()} ETB</span>
                <span>🥈 2nd: {activeRound.prize_2.toLocaleString()} ETB</span>
                <span>🥉 3rd: {activeRound.prize_3.toLocaleString()} ETB</span>
              </div>

              {/* Winners (if drawing/completed) */}
              {activeRound.winners.length > 0 && (
                <div className="space-y-1.5 bg-emerald-50/70 border border-emerald-200 rounded-xl p-3">
                  <p className="text-xs font-black text-emerald-900 flex items-center gap-1.5">
                    <Trophy size={14} /> Revealed Winners
                  </p>
                  {activeRound.winners.map((w) => (
                    <div key={w.rank} className="flex items-center justify-between text-xs font-bold">
                      <span>
                        {w.rank === 1 ? '🥇' : w.rank === 2 ? '🥈' : '🥉'} Ticket {w.ticket_number} — {w.name} ({w.phone})
                      </span>
                      <span className="text-emerald-700 font-black">
                        +{w.prize.toLocaleString()} ETB {w.credited ? '✓' : '⚠'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Sold-out Admin notification banner */}
              {activeRound.status === 'full' && (
                <div className="rounded-xl bg-gradient-to-r from-rose-600 via-orange-500 to-amber-500 text-white px-3.5 py-2.5 flex items-center justify-between gap-2 shadow-md animate-pulse">
                  <div className="text-xs font-black leading-snug">
                    🔥 All {activeRound.total_tickets} tickets SOLD OUT! Set the draw time below now!
                  </div>
                </div>
              )}

              {/* Schedule & Announcement Controls */}
              <div className="space-y-2.5 pt-1 border-t border-slate-100">
                <p className="text-[10.5px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-100 rounded-xl px-3 py-2">
                  📣 Saving a draw time automatically broadcasts to <strong>Telegram Bot users</strong>, <strong>Official Channel/Group</strong>, and <strong>Mobile App Push Notifications</strong>!
                </p>
                {/* Quick Draw Time Presets */}
                <div className="flex items-center flex-wrap gap-1.5">
                  <span className="text-[10px] font-black text-slate-500 uppercase mr-1">Quick Set:</span>
                  {[
                    { label: '+1 min', mins: 1 },
                    { label: '+2 min', mins: 2 },
                    { label: '+5 min', mins: 5 },
                    { label: '+15 min', mins: 15 },
                    { label: '+1 hr', mins: 60 },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        const dt = new Date(Date.now() + p.mins * 60000);
                        const localIso = new Date(dt.getTime() - dt.getTimezoneOffset() * 60000)
                          .toISOString()
                          .slice(0, 16);
                        setScheduleInput(localIso);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-[10px] font-black active:scale-95 transition-all"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="text-[10px] font-black text-slate-500 uppercase">Draw Date &amp; Time</label>
                    <input
                      type="datetime-local"
                      value={scheduleInput}
                      onChange={(e) => setScheduleInput(e.target.value)}
                      className="w-full mt-1 h-10 rounded-xl border border-slate-200 px-3 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-slate-500 uppercase">
                      Interval (sec)
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={600}
                      value={activeIntervalInput}
                      onChange={(e) => setActiveIntervalInput(e.target.value)}
                      className="w-full mt-1 h-10 rounded-xl border border-slate-200 px-3 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-slate-500 uppercase">
                      Max Tickets / User
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={activeRound.total_tickets}
                      value={activeMaxPerUserInput}
                      onChange={(e) => setActiveMaxPerUserInput(e.target.value)}
                      className="w-full mt-1 h-10 rounded-xl border border-slate-200 px-3 text-xs font-bold"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase">
                    Optional Winner Ticket Numbers (leave blank = 100% Random)
                  </label>
                  <div className="grid grid-cols-3 gap-2 mt-1">
                    <input
                      type="number"
                      min={1}
                      max={activeRound.total_tickets}
                      value={activePresetW1}
                      onChange={(e) => setActivePresetW1(e.target.value)}
                      placeholder="🥇 1st (Random)"
                      className="h-9 rounded-xl border border-amber-200 bg-amber-50/40 px-2.5 text-xs font-black"
                    />
                    <input
                      type="number"
                      min={1}
                      max={activeRound.total_tickets}
                      value={activePresetW2}
                      onChange={(e) => setActivePresetW2(e.target.value)}
                      placeholder="🥈 2nd (Random)"
                      className="h-9 rounded-xl border border-slate-200 px-2.5 text-xs font-black"
                    />
                    <input
                      type="number"
                      min={1}
                      max={activeRound.total_tickets}
                      value={activePresetW3}
                      onChange={(e) => setActivePresetW3(e.target.value)}
                      placeholder="🥉 3rd (Random)"
                      className="h-9 rounded-xl border border-orange-200 bg-orange-50/40 px-2.5 text-xs font-black"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase">
                    Announcement Banner (shown on Ita page)
                  </label>
                  <div className="flex gap-2 mt-1">
                    <input
                      type="text"
                      value={announceInput}
                      onChange={(e) => setAnnounceInput(e.target.value)}
                      placeholder="e.g. ሁሉም ቲኬቶች ተሽጠዋል! እጣው ዛሬ 3:00 ሰዓት ይወጣል!"
                      className="flex-1 h-10 rounded-xl border border-slate-200 px-3 text-xs font-bold"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleAnnounce}
                      className="h-10 px-3 rounded-xl bg-amber-500 text-white text-xs font-black flex items-center gap-1"
                    >
                      <Megaphone size={13} /> Post
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSchedule}
                    className="flex-1 h-10 rounded-xl bg-indigo-600 text-white text-xs font-black flex items-center justify-center gap-1.5"
                  >
                    <Calendar size={14} /> Save Schedule &amp; Notify All
                  </button>
                  <button
                    type="button"
                    disabled={busy || activeRound.sold_count === 0 || activeRound.status === 'drawing'}
                    onClick={handleStartDrawNow}
                    className="flex-1 h-10 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white text-xs font-black flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <Play size={14} /> Start 3D Draw Now
                  </button>
                  <button
                    type="button"
                    disabled={busy || activeRound.status === 'drawing'}
                    onClick={handleCancel}
                    className="h-10 px-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-black flex items-center gap-1 disabled:opacity-50"
                  >
                    <Trash2 size={14} /> Refund &amp; Cancel
                  </button>
                </div>
              </div>
            </div>

            {/* Ticket Buyers Table */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-2.5">
              <h3 className="text-sm font-black text-slate-900">
                Sold Tickets &amp; Buyer Phone Numbers ({activeRound.tickets.length})
              </h3>
              {activeRound.tickets.length === 0 ? (
                <p className="text-xs font-semibold text-slate-400 py-4 text-center">
                  No tickets sold yet.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {activeRound.tickets.map((tk) => (
                    <div
                      key={tk.number}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-8 h-8 rounded-lg bg-amber-500 text-white font-black flex items-center justify-center shrink-0">
                          {tk.number}
                        </span>
                        <div className="min-w-0">
                          <p className="font-black text-slate-900 truncate">{tk.name}</p>
                          <p className="text-[10.5px] font-bold text-indigo-600 flex items-center gap-1">
                            <Phone size={10} /> {tk.phone}
                          </p>
                        </div>
                      </div>
                      <span className="text-[11px] font-black text-emerald-700 shrink-0">
                        {tk.price} ETB
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* CREATE NEW ITA ROUND */
          <form onSubmit={handleCreate} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center">
                <Ticket size={18} />
              </div>
              <div>
                <h2 className="text-sm font-black text-slate-900">Launch New Ita Lottery Round</h2>
                <p className="text-[11px] font-semibold text-slate-500">
                  Example: 200 ETB/ticket, 15 tickets, 1st 2000 / 2nd 500 / 3rd 200
                </p>
              </div>
            </div>

            <div>
              <label className="text-[10px] font-black text-slate-500 uppercase">Round Title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                className="w-full mt-1 h-10 rounded-xl border border-slate-200 px-3 text-sm font-bold"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label className="text-[10px] font-black text-slate-500 uppercase">Ticket Price (ETB)</label>
                <input
                  type="number"
                  min={1}
                  value={ticketPrice}
                  onChange={(e) => setTicketPrice(e.target.value)}
                  required
                  className="w-full mt-1 h-10 rounded-xl border border-slate-200 px-3 text-sm font-black"
                />
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-500 uppercase">Total Tickets (1-N)</label>
                <input
                  type="number"
                  min={3}
                  max={200}
                  value={totalTickets}
                  onChange={(e) => setTotalTickets(e.target.value)}
                  required
                  className="w-full mt-1 h-10 rounded-xl border border-slate-200 px-3 text-sm font-black"
                />
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-500 uppercase">Max / User</label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={maxPerUser}
                  onChange={(e) => setMaxPerUser(e.target.value)}
                  required
                  className="w-full mt-1 h-10 rounded-xl border border-slate-200 px-3 text-sm font-black"
                />
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-500 uppercase">Interval (sec)</label>
                <input
                  type="number"
                  min={5}
                  max={600}
                  value={drawInterval}
                  onChange={(e) => setDrawInterval(e.target.value)}
                  required
                  className="w-full mt-1 h-10 rounded-xl border border-slate-200 px-3 text-sm font-black"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="text-[10px] font-black text-amber-600 uppercase">🥇 1st Prize</label>
                <input
                  type="number"
                  min={1}
                  value={prize1}
                  onChange={(e) => setPrize1(e.target.value)}
                  required
                  className="w-full mt-1 h-10 rounded-xl border border-amber-200 bg-amber-50/40 px-3 text-sm font-black"
                />
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-600 uppercase">🥈 2nd Prize</label>
                <input
                  type="number"
                  min={0}
                  value={prize2}
                  onChange={(e) => setPrize2(e.target.value)}
                  className="w-full mt-1 h-10 rounded-xl border border-slate-200 px-3 text-sm font-black"
                />
              </div>
              <div>
                <label className="text-[10px] font-black text-orange-600 uppercase">🥉 3rd Prize</label>
                <input
                  type="number"
                  min={0}
                  value={prize3}
                  onChange={(e) => setPrize3(e.target.value)}
                  className="w-full mt-1 h-10 rounded-xl border border-orange-200 bg-orange-50/40 px-3 text-sm font-black"
                />
              </div>
            </div>

            <div>
              <label className="text-[10px] font-black text-slate-500 uppercase">
                Optional Winner Numbers (leave blank = 100% Random)
              </label>
              <div className="grid grid-cols-3 gap-2 mt-1">
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={presetW1}
                  onChange={(e) => setPresetW1(e.target.value)}
                  placeholder="🥇 1st (Random)"
                  className="h-9 rounded-xl border border-amber-200 bg-amber-50/40 px-2.5 text-xs font-black"
                />
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={presetW2}
                  onChange={(e) => setPresetW2(e.target.value)}
                  placeholder="🥈 2nd (Random)"
                  className="h-9 rounded-xl border border-slate-200 px-2.5 text-xs font-black"
                />
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={presetW3}
                  onChange={(e) => setPresetW3(e.target.value)}
                  placeholder="🥉 3rd (Random)"
                  className="h-9 rounded-xl border border-orange-200 bg-orange-50/40 px-2.5 text-xs font-black"
                />
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 flex items-center justify-between text-xs font-black">
              <span className="text-slate-600">Max Pool: {previewPool.toLocaleString()} ETB</span>
              <span className="text-amber-700">Prizes: {previewPrizes.toLocaleString()} ETB</span>
              <span className={previewProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'}>
                House: {previewProfit.toLocaleString()} ETB
              </span>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full h-11 rounded-xl bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 text-white font-black text-sm shadow-md flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
              <span>Launch Ita Round Now</span>
            </button>
          </form>
        )}

        {/* Past Rounds History */}
        {rounds.filter((r) => r.status === 'completed' || r.status === 'cancelled').length > 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-2.5">
            <h3 className="text-sm font-black text-slate-900">Past Rounds</h3>
            {rounds
              .filter((r) => r.status === 'completed' || r.status === 'cancelled')
              .map((r) => (
                <div key={r.id} className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-black">
                    <span>{r.title}</span>
                    <span className="uppercase text-[10px] text-slate-500">{r.status}</span>
                  </div>
                  {r.winners.map((w) => (
                    <p key={w.rank} className="text-[11px] font-bold text-slate-700">
                      {w.rank === 1 ? '🥇' : w.rank === 2 ? '🥈' : '🥉'} {w.ticket_number} {w.name} ({w.phone}) —{' '}
                      <span className="text-emerald-700">{w.prize.toLocaleString()} ETB</span>
                    </p>
                  ))}
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
