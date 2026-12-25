import { useState, useEffect, useCallback } from 'react';
import { Link, Navigate } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import {
  ArrowLeft,
  Gift,
  Plus,
  RefreshCw,
  Play,
  Square,
  Trash2,
  Clock,
  Users,
  Wallet,
  Calendar,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  X,
  Edit3,
} from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import { formatCompactEtb } from './Inviter';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface BonusDropClaimRow {
  id: string;
  telegram_id: string;
  amount: number;
  first_name?: string | null;
  username?: string | null;
  is_system?: boolean;
  claimed_at: string;
}

interface AdminBonusDrop {
  id: string;
  title: string;
  subtitle: string;
  title_am: string;
  subtitle_am: string;
  reward_amount: number;
  max_claims: number;
  real_max_claims: number;
  system_max_claims: number;
  claimed_count: number;
  real_claimed_count: number;
  system_claimed_count: number;
  remaining_claims: number;
  mode: 'now' | 'scheduled';
  starts_at: string;
  ends_at?: string | null;
  status: 'scheduled' | 'active' | 'completed' | 'cancelled';
  created_at: string;
  claims: BonusDropClaimRow[];
}

function getHeaders(): Record<string, string> {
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

function toEatLocalInputValue(dateMs: number): string {
  const eat = new Date(dateMs + 3 * 60 * 60 * 1000);
  const y = eat.getUTCFullYear();
  const m = String(eat.getUTCMonth() + 1).padStart(2, '0');
  const d = String(eat.getUTCDate()).padStart(2, '0');
  const hh = String(eat.getUTCHours()).padStart(2, '0');
  const mm = String(eat.getUTCMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}`;
}

function eatInputToIso(localVal: string): string | null {
  if (!localVal) return null;
  // Treat YYYY-MM-DDTHH:mm as East Africa Time (UTC+3)
  const parsed = new Date(`${localVal}:00+03:00`);
  if (isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

function getEatDatePart(localVal: string): string {
  return (localVal || '').split('T')[0] || toEatLocalInputValue(Date.now()).split('T')[0];
}

function getEatHourPart(localVal: string): string {
  const timePart = (localVal || '').split('T')[1] || '00:00';
  return (timePart.split(':')[0] || '00').padStart(2, '0');
}

function getEatMinutePart(localVal: string): string {
  const timePart = (localVal || '').split('T')[1] || '00:00';
  return (timePart.split(':')[1] || '00').slice(0, 2).padStart(2, '0');
}

function setEatDateTimePart(prev: string, part: 'date' | 'hour' | 'minute', val: string): string {
  const base = prev && prev.includes('T') ? prev : toEatLocalInputValue(Date.now() + 15 * 60 * 1000);
  const d = part === 'date' ? val : getEatDatePart(base);
  const h = part === 'hour' ? val.padStart(2, '0') : getEatHourPart(base);
  const m = part === 'minute' ? val.padStart(2, '0') : getEatMinutePart(base);
  return `${d}T${h}:${m}`;
}

function fmtEatDateTime(iso: string): string {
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
}

export default function AdminBonus() {
  const { user, fetchActiveBonusDrop } = useGameStore();

  const [drops, setDrops] = useState<AdminBonusDrop[]>([]);
  const [stats, setStats] = useState({
    activeDrops: 0,
    scheduledDrops: 0,
    totalDrops: 0,
    totalClaims: 0,
    realClaims: 0,
    systemClaims: 0,
    totalEtbDistributed: 0,
  });
  const [loading, setLoading] = useState(true);
  const [expandedDropId, setExpandedDropId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // Create / Edit Modal state (default: 10 real + 10 system = 20 announced spots, 30 ETB each, Start Now)
  const [showCreate, setShowCreate] = useState(false);
  const [editingDrop, setEditingDrop] = useState<AdminBonusDrop | null>(null);
  const [rewardAmount, setRewardAmount] = useState('30');
  const [realMaxClaims, setRealMaxClaims] = useState('10');
  const [systemMaxClaims, setSystemMaxClaims] = useState('10');
  const [mode, setMode] = useState<'now' | 'scheduled'>('now');
  const [startsAtEat, setStartsAtEat] = useState(() => toEatLocalInputValue(Date.now() + 15 * 60 * 1000));
  const [endsAtEat, setEndsAtEat] = useState(() => toEatLocalInputValue(Date.now() + 2 * 60 * 60 * 1000));
  const [titleEn, setTitleEn] = useState('🎁 Special 30 ETB Gift! First 20 Players Only');
  const [subtitleEn, setSubtitleEn] = useState('Tap now to claim your reward before spots fill up!');
  const [titleAm, setTitleAm] = useState('🎁 ለመጀመሪያ 20 ተጫዋቾች 30 ብር ስጦታ!');
  const [subtitleAm, setSubtitleAm] = useState('ሳያመልጥዎ አሁኑኑ ይጫኑ እና ስጦታዎን ይውሰዱ!');
  const [customTextsEdited, setCustomTextsEdited] = useState(false);
  const [saving, setSaving] = useState(false);

  const showToast = (type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 3200);
  };

  const fetchDrops = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch(`${API_URL}/bonus/admin/drops?_t=${Date.now()}`, {
        headers: getHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        setDrops(data.drops || []);
        if (data.stats) setStats(data.stats);
      }
    } catch (err) {
      console.error(err);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDrops();
  }, [fetchDrops]);

  useEffect(() => {
    const hasLiveOrScheduled = drops.some((d) => d.status === 'active' || d.status === 'scheduled');
    if (!hasLiveOrScheduled) return;
    const t = setInterval(() => {
      fetchDrops(true);
    }, 3000);
    return () => clearInterval(t);
  }, [drops, fetchDrops]);

  if (!user || user.role !== 'admin') {
    return <Navigate to="/" replace />;
  }

  const syncDefaultTextsIfUntouched = (amtStr: string, realStr: string, sysStr: string) => {
    if (customTextsEdited) return;
    const amt = Number(amtStr) || 30;
    const realN = Math.max(1, parseInt(realStr, 10) || 10);
    const sysN = Math.max(0, parseInt(sysStr, 10) || 0);
    const totalCnt = realN + sysN;
    setTitleEn(`🎁 Special ${amt} ETB Gift! First ${totalCnt} Players Only`);
    setSubtitleEn('Tap now to claim your reward before spots fill up!');
    setTitleAm(`🎁 ለመጀመሪያ ${totalCnt} ተጫዋቾች ${amt} ብር ስጦታ!`);
    setSubtitleAm('ሳያመልጥዎ አሁኑኑ ይጫኑ እና ስጦታዎን ይውሰዱ!');
  };

  const openNewModal = () => {
    setEditingDrop(null);
    setRewardAmount('30');
    setRealMaxClaims('10');
    setSystemMaxClaims('10');
    setMode('now');
    const nowMs = Date.now();
    setStartsAtEat(toEatLocalInputValue(nowMs + 10 * 60 * 1000));
    setEndsAtEat(toEatLocalInputValue(nowMs + 2 * 60 * 60 * 1000));
    setCustomTextsEdited(false);
    setTitleEn('🎁 Special 30 ETB Gift! First 20 Players Only');
    setSubtitleEn('Tap now to claim your reward before spots fill up!');
    setTitleAm('🎁 ለመጀመሪያ 20 ተጫዋቾች 30 ብር ስጦታ!');
    setSubtitleAm('ሳያመልጥዎ አሁኑኑ ይጫኑ እና ስጦታዎን ይውሰዱ!');
    setShowCreate(true);
  };

  const openEditModal = (d: AdminBonusDrop) => {
    setEditingDrop(d);
    setRewardAmount(String(d.reward_amount || 30));
    setRealMaxClaims(String(d.real_max_claims || d.max_claims || 10));
    setSystemMaxClaims(String(d.system_max_claims ?? 0));
    const isSched = d.status === 'scheduled' || d.mode === 'scheduled';
    setMode(isSched ? 'scheduled' : 'now');
    const startMs = d.starts_at ? new Date(d.starts_at).getTime() : Date.now() + 10 * 60 * 1000;
    setStartsAtEat(toEatLocalInputValue(startMs));
    setEndsAtEat(
      d.ends_at
        ? toEatLocalInputValue(new Date(d.ends_at).getTime())
        : toEatLocalInputValue(Math.max(Date.now(), startMs) + 2 * 60 * 60 * 1000)
    );
    setTitleEn(d.title || '');
    setSubtitleEn(d.subtitle || '');
    setTitleAm(d.title_am || '');
    setSubtitleAm(d.subtitle_am || '');
    setCustomTextsEdited(true);
    setShowCreate(true);
  };

  const handleCreateDrop = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(rewardAmount);
    const realCnt = parseInt(realMaxClaims, 10);
    const sysCnt = Math.max(0, parseInt(systemMaxClaims || '0', 10) || 0);
    if (!amt || amt <= 0 || !realCnt || realCnt < 1) {
      showToast('error', 'Enter a valid reward amount and real player limit.');
      return;
    }

    let startsIso: string | undefined;
    if (mode === 'scheduled') {
      const parsed = eatInputToIso(startsAtEat);
      if (!parsed) {
        showToast('error', 'Please select a valid 24h scheduled start date & time.');
        return;
      }
      startsIso = parsed;
    }

    const endsIso = endsAtEat ? eatInputToIso(endsAtEat) : null;
    if (!endsIso) {
      showToast('error', 'End Date & Time is required.');
      return;
    }
    const compareStartMs = startsIso ? new Date(startsIso).getTime() : Date.now();
    if (new Date(endsIso).getTime() <= compareStartMs || new Date(endsIso).getTime() <= Date.now()) {
      showToast('error', 'End time must be in the future and after the start time.');
      return;
    }

    setSaving(true);
    try {
      const isEdit = Boolean(editingDrop);
      const url = isEdit
        ? `${API_URL}/bonus/admin/drops/${editingDrop!.id}`
        : `${API_URL}/bonus/admin/drops`;
      const method = isEdit ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: getHeaders(),
        body: JSON.stringify({
          ...(isEdit ? { action: 'edit' } : {}),
          reward_amount: amt,
          real_max_claims: realCnt,
          system_max_claims: sysCnt,
          max_claims: realCnt + sysCnt,
          mode,
          starts_at: startsIso,
          ends_at: endsIso,
          title: titleEn.trim(),
          subtitle: subtitleEn.trim(),
          title_am: titleAm.trim(),
          subtitle_am: subtitleAm.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast('error', json.error || `Failed to ${isEdit ? 'update' : 'create'} bonus drop.`);
        return;
      }
      showToast(
        'success',
        isEdit
          ? mode === 'scheduled'
            ? 'Schedule updated! Upcoming notice refreshed for users.'
            : 'Bonus Drop updated & live!'
          : mode === 'now'
          ? 'Bonus Drop is LIVE! Bonus button & Home notice activated.'
          : 'Bonus Drop scheduled! Countdown notification shown to users.'
      );
      setShowCreate(false);
      setEditingDrop(null);
      await Promise.allSettled([fetchDrops(), fetchActiveBonusDrop()]);
    } catch {
      showToast('error', 'Network error.');
    } finally {
      setSaving(false);
    }
  };

  const handleAction = async (id: string, action: 'start_now' | 'stop') => {
    const label = action === 'start_now' ? 'Activate this bonus drop right now?' : 'Stop & close this bonus drop?';
    if (!window.confirm(label)) return;
    try {
      const res = await fetch(`${API_URL}/bonus/admin/drops/${id}`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        showToast('success', action === 'start_now' ? 'Drop activated now!' : 'Drop stopped.');
        await Promise.allSettled([fetchDrops(), fetchActiveBonusDrop()]);
      } else {
        const j = await res.json();
        showToast('error', j.error || 'Action failed.');
      }
    } catch {
      showToast('error', 'Network error.');
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this bonus drop record?')) return;
    try {
      const res = await fetch(`${API_URL}/bonus/admin/drops/${id}`, {
        method: 'DELETE',
        headers: getHeaders(),
      });
      if (res.ok) {
        showToast('success', 'Drop deleted.');
        await Promise.allSettled([fetchDrops(), fetchActiveBonusDrop()]);
      }
    } catch {
      showToast('error', 'Network error.');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      {toast && (
        <div
          className={`fixed top-3 left-1/2 -translate-x-1/2 z-[300] px-4 py-2 rounded-2xl shadow-lg text-xs font-black flex items-center gap-1.5 ${
            toast.type === 'success' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
          }`}
        >
          {toast.type === 'success' ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* Sticky Header */}
      <div className="bg-white px-4 py-3 border-b border-slate-100 sticky top-0 z-20 shadow-2xs">
        <div className="flex items-center justify-between gap-2 max-w-lg mx-auto">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link
              to="/admin"
              className="w-9 h-9 rounded-xl bg-slate-100 active:bg-slate-200 flex items-center justify-center text-slate-700 shrink-0"
            >
              <ArrowLeft size={18} />
            </Link>
            <div className="min-w-0">
              <h1 className="text-base font-black text-slate-900 leading-tight truncate flex items-center gap-1.5">
                <span>Bonus Drops</span>
                <Sparkles size={14} className="text-amber-500" />
              </h1>
              <p className="text-[10.5px] font-bold text-slate-400 truncate">
                First N players • Credits Bonus Balance • Auto Schedule
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => fetchDrops()}
              className="w-9 h-9 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center active:scale-95 cursor-pointer"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin text-amber-600' : ''} />
            </button>
            <button
              type="button"
              onClick={openNewModal}
              className="h-9 px-3 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white text-xs font-black flex items-center gap-1 shadow-sm active:scale-95 cursor-pointer"
            >
              <Plus size={15} />
              <span>New Bonus</span>
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-3.5 pt-3.5 space-y-3.5">
        {/* 2x2 KPI Strip */}
        <div className="grid grid-cols-2 gap-2">
          <div className="bg-white rounded-2xl p-3 border border-emerald-200/80 shadow-2xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9.5px] font-black text-emerald-600 uppercase">Live Drops</span>
              <Gift size={13} className="text-emerald-600" />
            </div>
            <p className="text-xl font-black text-slate-900">{stats.activeDrops}</p>
            <p className="text-[9.5px] font-semibold text-slate-400">
              {stats.activeDrops > 0 ? 'Bonus button visible to users' : 'Bonus button hidden'}
            </p>
          </div>

          <div className="bg-white rounded-2xl p-3 border border-amber-200/80 shadow-2xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9.5px] font-black text-amber-600 uppercase">Scheduled</span>
              <Clock size={13} className="text-amber-600" />
            </div>
            <p className="text-xl font-black text-slate-900">{stats.scheduledDrops}</p>
            <p className="text-[9.5px] font-semibold text-slate-400">Waiting for start time</p>
          </div>

          <div className="bg-white rounded-2xl p-3 border border-indigo-200/80 shadow-2xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9.5px] font-black text-indigo-600 uppercase">Total Claimed</span>
              <Users size={13} className="text-indigo-600" />
            </div>
            <p className="text-xl font-black text-slate-900">{stats.totalClaims}</p>
            <p className="text-[9.5px] font-semibold text-slate-400">
              {stats.realClaims} real • {stats.systemClaims} system
            </p>
          </div>

          <div className="bg-white rounded-2xl p-3 border border-rose-200/80 shadow-2xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9.5px] font-black text-rose-600 uppercase">Total Given</span>
              <Wallet size={13} className="text-rose-600" />
            </div>
            <p className="text-xl font-black text-rose-600">
              {formatCompactEtb(stats.totalEtbDistributed)} <span className="text-[10px]">ETB</span>
            </p>
            <p className="text-[9.5px] font-semibold text-slate-400">to Bonus Balance</p>
          </div>
        </div>

        {/* Rule Banner */}
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 text-[11px] font-bold text-amber-900 space-y-0.5">
          <p className="font-black text-amber-800 flex items-center gap-1.5">
            <Sparkles size={13} className="text-amber-600" />
            <span>How Bonus Drops Work</span>
          </p>
          <p className="text-[10.5px] font-semibold text-amber-800/90 leading-relaxed">
            Default is <b>10 Real + 10 Official System Players = 20 Total Announced Spots</b> (30 ETB each). The Home banner & announcements display the <b>combined total</b>, while system players claim gradually alongside real players using Official Room profiles without taking real players&apos; slots!
          </p>
        </div>

        {/* Drops List */}
        {loading && drops.length === 0 ? (
          <div className="py-14 flex flex-col items-center justify-center space-y-2.5">
            <div className="w-8 h-8 border-4 border-amber-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs font-bold text-slate-400">Loading bonus drops...</p>
          </div>
        ) : drops.length === 0 ? (
          <div className="bg-white rounded-3xl p-8 border border-slate-200 text-center space-y-3">
            <Gift size={32} className="mx-auto text-amber-400" />
            <div>
              <p className="text-sm font-black text-slate-800">No bonus drops created yet</p>
              <p className="text-xs text-slate-400 mt-0.5">
                Launch a flash gift drop (default: 10 real + 10 system = 20 announced spots, 30 ETB each) right now or schedule one.
              </p>
            </div>
            <button
              type="button"
              onClick={openNewModal}
              className="px-4 py-2.5 rounded-xl bg-amber-500 text-white text-xs font-black inline-flex items-center gap-1.5 shadow-sm active:scale-95 cursor-pointer"
            >
              <Plus size={14} />
              <span>Create First Bonus Drop</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {drops.map(d => {
              const isExpanded = expandedDropId === d.id;
              const pct = d.max_claims > 0 ? Math.min(100, Math.round((d.claimed_count / d.max_claims) * 100)) : 0;
              const badgeClass =
                d.status === 'active'
                  ? 'bg-emerald-500 text-white animate-pulse'
                  : d.status === 'scheduled'
                  ? 'bg-amber-100 text-amber-800 border border-amber-300'
                  : d.status === 'completed'
                  ? 'bg-sky-100 text-sky-700'
                  : 'bg-slate-200 text-slate-600';

              return (
                <div
                  key={d.id}
                  className="bg-white rounded-3xl p-4 border border-slate-200/90 shadow-xs space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`text-[9.5px] font-black px-2 py-0.5 rounded-full uppercase ${badgeClass}`}>
                          {d.status === 'active' ? 'LIVE NOW' : d.status}
                        </span>
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200">
                          {d.reward_amount} ETB × {d.max_claims} users
                        </span>
                      </div>
                      <h3 className="text-xs font-black text-slate-900 leading-snug">{d.title}</h3>
                      <p className="text-[10.5px] font-medium text-slate-500">{d.subtitle}</p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {(d.status === 'scheduled' || d.status === 'active') && (
                        <button
                          type="button"
                          onClick={() => openEditModal(d)}
                          className="w-7 h-7 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center cursor-pointer active:scale-95"
                          title="Edit"
                        >
                          <Edit3 size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDelete(d.id)}
                        className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center shrink-0 cursor-pointer"
                        title="Delete"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  {/* Progress + Real / System Split */}
                  <div className="bg-slate-50 rounded-2xl p-2.5 border border-slate-100 space-y-1.5">
                    <div className="flex justify-between text-[10.5px] font-black">
                      <span className="text-slate-600">
                        Total Claimed: {d.claimed_count} / {d.max_claims}
                      </span>
                      <span className="text-emerald-700">{d.remaining_claims} left</span>
                    </div>
                    <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-amber-500 to-emerald-500 rounded-full transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex items-center gap-1.5 pt-0.5">
                      <span className="text-[9.5px] font-black px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Real: {d.real_claimed_count ?? 0} / {d.real_max_claims ?? d.max_claims}
                      </span>
                      <span className="text-[9.5px] font-black px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200">
                        System: {d.system_claimed_count ?? 0} / {d.system_max_claims ?? 0}
                      </span>
                    </div>
                  </div>

                  {/* Timing + Quick Controls */}
                  <div className="flex items-center justify-between gap-2 text-[10px] font-bold text-slate-500 flex-wrap">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1">
                        <Calendar size={12} className="text-slate-400" />
                        <span>Start: {fmtEatDateTime(d.starts_at)} EAT</span>
                      </div>
                      {d.ends_at && (
                        <div className="flex items-center gap-1 text-amber-700">
                          <Clock size={12} className="text-amber-500" />
                          <span>End: {fmtEatDateTime(d.ends_at)} EAT</span>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {(d.status === 'scheduled' || d.status === 'active') && (
                        <button
                          type="button"
                          onClick={() => openEditModal(d)}
                          className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 text-[10px] font-black flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 size={10} />
                          <span>Edit</span>
                        </button>
                      )}
                      {d.status === 'scheduled' && (
                        <button
                          type="button"
                          onClick={() => handleAction(d.id, 'start_now')}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-black flex items-center gap-1 cursor-pointer"
                        >
                          <Play size={10} />
                          <span>Start Now</span>
                        </button>
                      )}
                      {(d.status === 'active' || d.status === 'scheduled') && (
                        <button
                          type="button"
                          onClick={() => handleAction(d.id, 'stop')}
                          className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-700 text-[10px] font-black flex items-center gap-1 cursor-pointer"
                        >
                          <Square size={10} />
                          <span>Stop</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Expandable Claimed Users */}
                  <button
                    type="button"
                    onClick={() => setExpandedDropId(isExpanded ? null : d.id)}
                    className="w-full pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] font-black text-sky-600 cursor-pointer"
                  >
                    <span>Claimed Players ({d.claims?.length || 0})</span>
                    {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>

                  {isExpanded && (
                    <div className="space-y-1.5 pt-1">
                      {!d.claims || d.claims.length === 0 ? (
                        <p className="text-[11px] text-slate-400 font-semibold text-center py-2">
                          No players have claimed this drop yet.
                        </p>
                      ) : (
                        d.claims.map((c, idx) => (
                          <div
                            key={c.id}
                            className="bg-slate-50 rounded-xl px-3 py-2 border border-slate-100 flex items-center justify-between text-[11px]"
                          >
                            <div className="min-w-0">
                              <p className="font-black text-slate-800 truncate flex items-center gap-1">
                                <span>
                                  #{idx + 1} {c.first_name || 'Player'}{' '}
                                  {c.username ? <span className="text-slate-400 font-semibold">@{c.username}</span> : null}
                                </span>
                                <span
                                  className={`text-[8.5px] font-black px-1.5 py-0.2 rounded-md uppercase shrink-0 ${
                                    c.is_system
                                      ? 'bg-indigo-100 text-indigo-700'
                                      : 'bg-emerald-100 text-emerald-700'
                                  }`}
                                >
                                  {c.is_system ? 'System' : 'Real'}
                                </span>
                              </p>
                              <p className="text-[9.5px] text-slate-400">
                                ID {c.telegram_id} • {fmtEatDateTime(c.claimed_at)}
                              </p>
                            </div>
                            <span className="font-black text-emerald-600 shrink-0">+{c.amount} ETB</span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ─── CREATE / SCHEDULE BONUS DROP MODAL ─── */}
      {showCreate && (
        <div
          className="fixed inset-0 z-[220] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={e => {
            if (e.target === e.currentTarget) setShowCreate(false);
          }}
        >
          <form
            onSubmit={handleCreateDrop}
            className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-black text-slate-900">
                  {editingDrop ? 'Edit Bonus Drop' : 'Launch Bonus Drop'}
                </h3>
                <p className="text-[11px] text-slate-400 font-semibold">
                  {editingDrop
                    ? 'Update spots, reward, 24h schedule or announcement texts'
                    : "Reward credits directly to players' Bonus Balance"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-[9.5px] font-black text-emerald-700 uppercase block mb-1">
                  Real Users *
                </label>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={realMaxClaims}
                  onChange={e => {
                    setRealMaxClaims(e.target.value);
                    syncDefaultTextsIfUntouched(rewardAmount, e.target.value, systemMaxClaims);
                  }}
                  className="w-full bg-emerald-50/60 border border-emerald-200 focus:border-emerald-500 rounded-xl px-2.5 py-2.5 text-sm font-black text-slate-900 text-center outline-none"
                  required
                />
              </div>
              <div>
                <label className="text-[9.5px] font-black text-indigo-700 uppercase block mb-1">
                  System Bots *
                </label>
                <input
                  type="number"
                  min={0}
                  max={5000}
                  value={systemMaxClaims}
                  onChange={e => {
                    setSystemMaxClaims(e.target.value);
                    syncDefaultTextsIfUntouched(rewardAmount, realMaxClaims, e.target.value);
                  }}
                  className="w-full bg-indigo-50/60 border border-indigo-200 focus:border-indigo-500 rounded-xl px-2.5 py-2.5 text-sm font-black text-slate-900 text-center outline-none"
                  required
                />
              </div>
              <div>
                <label className="text-[9.5px] font-black text-slate-500 uppercase block mb-1">
                  Reward (ETB) *
                </label>
                <input
                  type="number"
                  min={1}
                  step="1"
                  value={rewardAmount}
                  onChange={e => {
                    setRewardAmount(e.target.value);
                    syncDefaultTextsIfUntouched(e.target.value, realMaxClaims, systemMaxClaims);
                  }}
                  className="w-full bg-slate-50 border border-slate-200 focus:border-amber-500 rounded-xl px-2.5 py-2.5 text-sm font-black text-emerald-700 text-center outline-none"
                  required
                />
              </div>
            </div>

            <div className="bg-amber-50/90 border border-amber-200 rounded-xl px-3 py-2 flex items-center justify-between text-[11px]">
              <span className="font-bold text-amber-800">Total Announced Spots (Real + System):</span>
              <span className="font-black text-amber-900 bg-white px-2.5 py-0.5 rounded-lg border border-amber-300">
                {(Math.max(1, parseInt(realMaxClaims, 10) || 10)) + Math.max(0, parseInt(systemMaxClaims || '0', 10) || 0)} Players
              </span>
            </div>

            {/* Mode Toggle: Start Now vs Schedule */}
            <div>
              <label className="text-[10px] font-black text-slate-500 uppercase block mb-1.5">
                Launch Timing
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setMode('now')}
                  className={`py-2.5 px-3 rounded-xl text-xs font-black border flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                    mode === 'now'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  <Play size={13} />
                  <span>Start Now</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('scheduled');
                    const baseMs = Date.now() + 15 * 60 * 1000;
                    const sIso = eatInputToIso(startsAtEat);
                    const sMs = sIso && new Date(sIso).getTime() > Date.now() ? new Date(sIso).getTime() : baseMs;
                    setStartsAtEat(toEatLocalInputValue(sMs));
                    const eIso = eatInputToIso(endsAtEat);
                    if (!eIso || new Date(eIso).getTime() <= sMs) {
                      setEndsAtEat(toEatLocalInputValue(sMs + 2 * 60 * 60 * 1000));
                    }
                  }}
                  className={`py-2.5 px-3 rounded-xl text-xs font-black border flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                    mode === 'scheduled'
                      ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  <Clock size={13} />
                  <span>Schedule</span>
                </button>
              </div>
            </div>

            {mode === 'scheduled' && (
              <div className="grid grid-cols-1 gap-3 bg-amber-50 border border-amber-200 rounded-2xl p-3">
                {/* 24-Hour Start Time Picker */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-black text-amber-800 uppercase">
                      Start Date & Time (00–24h EAT) *
                    </label>
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-white text-amber-800 border border-amber-300">
                      {getEatDatePart(startsAtEat)} • {getEatHourPart(startsAtEat)}:{getEatMinutePart(startsAtEat)} EAT
                    </span>
                  </div>

                  {/* Quick Schedule Presets */}
                  <div className="flex items-center gap-1 flex-wrap">
                    {[
                      { label: '+10m', mins: 10 },
                      { label: '+30m', mins: 30 },
                      { label: '+1h', mins: 60 },
                      { label: '+2h', mins: 120 },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setStartsAtEat(toEatLocalInputValue(Date.now() + preset.mins * 60 * 1000))}
                        className="px-2 py-1 rounded-lg bg-white border border-amber-300 text-[10px] font-black text-amber-800 active:scale-95 cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                    {['18:00', '20:00', '21:00', '22:00'].map((hhmm) => (
                      <button
                        key={hhmm}
                        type="button"
                        onClick={() => {
                          const [hh, mm] = hhmm.split(':');
                          setStartsAtEat(`${getEatDatePart(startsAtEat)}T${hh}:${mm}`);
                        }}
                        className={`px-2 py-1 rounded-lg border text-[10px] font-black active:scale-95 cursor-pointer ${
                          `${getEatHourPart(startsAtEat)}:${getEatMinutePart(startsAtEat)}` === hhmm
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-white border-amber-200 text-slate-700'
                        }`}
                      >
                        {hhmm}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-12 gap-1.5">
                    <input
                      type="date"
                      value={getEatDatePart(startsAtEat)}
                      onChange={e => setStartsAtEat(prev => setEatDateTimePart(prev, 'date', e.target.value))}
                      className="col-span-6 bg-white border border-amber-300 rounded-xl px-2.5 py-2 text-xs font-bold text-slate-800 outline-none"
                      required
                    />
                    <select
                      value={getEatHourPart(startsAtEat)}
                      onChange={e => setStartsAtEat(prev => setEatDateTimePart(prev, 'hour', e.target.value))}
                      className="col-span-3 bg-white border border-amber-300 rounded-xl px-2 py-2 text-xs font-black text-slate-800 text-center outline-none"
                    >
                      {Array.from({ length: 24 }, (_, h) => {
                        const hh = String(h).padStart(2, '0');
                        return (
                          <option key={hh} value={hh}>
                            {hh}h
                          </option>
                        );
                      })}
                    </select>
                    <select
                      value={getEatMinutePart(startsAtEat)}
                      onChange={e => setStartsAtEat(prev => setEatDateTimePart(prev, 'minute', e.target.value))}
                      className="col-span-3 bg-white border border-amber-300 rounded-xl px-2 py-2 text-xs font-black text-slate-800 text-center outline-none"
                    >
                      {Array.from({ length: 60 }, (_, m) => {
                        const mm = String(m).padStart(2, '0');
                        return (
                          <option key={mm} value={mm}>
                            :{mm}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* Required 24-Hour End Time Picker (keeps Bonus button & claims visible until End Time) */}
            <div className="space-y-2 bg-indigo-50/70 border border-indigo-200 rounded-2xl p-3">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[10px] font-black text-indigo-900 uppercase">
                  End Date & Time (Required • 00–24h EAT) *
                </label>
                <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-white text-indigo-800 border border-indigo-200">
                  {getEatDatePart(endsAtEat)} • {getEatHourPart(endsAtEat)}:{getEatMinutePart(endsAtEat)} EAT
                </span>
              </div>
              <p className="text-[10px] font-semibold text-indigo-700/90 leading-snug">
                Bonus button, progress bar &amp; claimed players list stay visible to users until this End Time even if all spots fill early.
              </p>

              {/* Quick Duration Presets from Start Time */}
              <div className="flex items-center gap-1 flex-wrap">
                {[
                  { label: '+30m', mins: 30 },
                  { label: '+1h', mins: 60 },
                  { label: '+2h', mins: 120 },
                  { label: '+6h', mins: 360 },
                  { label: '+24h', mins: 1440 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      const startIso = mode === 'scheduled' ? eatInputToIso(startsAtEat) : null;
                      const baseMs = startIso ? new Date(startIso).getTime() : Date.now();
                      setEndsAtEat(toEatLocalInputValue(baseMs + preset.mins * 60 * 1000));
                    }}
                    className="px-2 py-1 rounded-lg bg-white border border-indigo-200 text-[10px] font-black text-indigo-800 active:scale-95 cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-12 gap-1.5">
                <input
                  type="date"
                  value={getEatDatePart(endsAtEat)}
                  onChange={e => setEndsAtEat(prev => setEatDateTimePart(prev, 'date', e.target.value))}
                  className="col-span-6 bg-white border border-indigo-200 rounded-xl px-2.5 py-2 text-xs font-bold text-slate-800 outline-none"
                  required
                />
                <select
                  value={getEatHourPart(endsAtEat)}
                  onChange={e => setEndsAtEat(prev => setEatDateTimePart(prev, 'hour', e.target.value))}
                  className="col-span-3 bg-white border border-indigo-200 rounded-xl px-2 py-2 text-xs font-black text-slate-800 text-center outline-none"
                >
                  {Array.from({ length: 24 }, (_, h) => {
                    const hh = String(h).padStart(2, '0');
                    return (
                      <option key={hh} value={hh}>
                        {hh}h
                      </option>
                    );
                  })}
                </select>
                <select
                  value={getEatMinutePart(endsAtEat)}
                  onChange={e => setEndsAtEat(prev => setEatDateTimePart(prev, 'minute', e.target.value))}
                  className="col-span-3 bg-white border border-indigo-200 rounded-xl px-2 py-2 text-xs font-black text-slate-800 text-center outline-none"
                >
                  {Array.from({ length: 60 }, (_, m) => {
                    const mm = String(m).padStart(2, '0');
                    return (
                      <option key={mm} value={mm}>
                        :{mm}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            {/* Two Home Announcements */}
            <div className="space-y-2.5 border-t border-slate-100 pt-3">
              <p className="text-[10px] font-black text-slate-500 uppercase">
                Home Page 2 Announcements (No balance wording shown to user)
              </p>

              <div>
                <label className="text-[9.5px] font-bold text-slate-400 block mb-0.5">
                  Announcement 1 (English Title)
                </label>
                <input
                  type="text"
                  value={titleEn}
                  onChange={e => {
                    setCustomTextsEdited(true);
                    setTitleEn(e.target.value);
                  }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-amber-500"
                  required
                />
              </div>

              <div>
                <label className="text-[9.5px] font-bold text-slate-400 block mb-0.5">
                  Announcement 2 (English Subtitle)
                </label>
                <input
                  type="text"
                  value={subtitleEn}
                  onChange={e => {
                    setCustomTextsEdited(true);
                    setSubtitleEn(e.target.value);
                  }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-amber-500"
                  required
                />
              </div>

              <div>
                <label className="text-[9.5px] font-bold text-slate-400 block mb-0.5">
                  Announcement 1 (Amharic)
                </label>
                <input
                  type="text"
                  value={titleAm}
                  onChange={e => {
                    setCustomTextsEdited(true);
                    setTitleAm(e.target.value);
                  }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="text-[9.5px] font-bold text-slate-400 block mb-0.5">
                  Announcement 2 (Amharic)
                </label>
                <input
                  type="text"
                  value={subtitleAm}
                  onChange={e => {
                    setCustomTextsEdited(true);
                    setSubtitleAm(e.target.value);
                  }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white font-black text-sm shadow-md active:scale-95 transition-all disabled:opacity-50 cursor-pointer"
            >
              {saving
                ? 'Saving...'
                : editingDrop
                ? '💾 Save Changes'
                : mode === 'now'
                ? '🚀 Start Bonus Drop Now'
                : '⏰ Schedule Bonus Drop'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
