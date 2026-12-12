import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link, Navigate } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import { QRCodeCanvas } from 'qrcode.react';
import {
  ArrowLeft,
  Plus,
  Copy,
  Check,
  Share2,
  RefreshCw,
  Search,
  Users,
  Wallet,
  Gamepad2,
  MousePointerClick,
  QrCode,
  Trash2,
  Edit3,
  X,
  TrendingUp,
  ChevronRight,
  AlertCircle,
  CheckCircle2,
  Star,
} from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import { formatCompactEtb } from './Inviter';

const API_URL = import.meta.env.VITE_API_URL || '/api';

type PlatformId = 'facebook' | 'tiktok' | 'telegram' | 'youtube' | 'instagram' | 'other';
type PeriodId = 'all' | 'today' | 'yesterday' | '7d' | '30d' | '3months' | '6months' | 'year';
type UserSegment = 'all' | 'good' | 'deposited' | 'played' | 'nodep';
type UserSort = 'newest' | 'deposit' | 'games' | 'wager';

interface SocialCampaign {
  id: string;
  code: number;
  name: string;
  platform: PlatformId;
  promoter_name: string | null;
  clicks_count: number;
  is_active: boolean;
  created_at: string;
  bot_link: string;
  short_tag: string;
  started_users: number;
  all_time_started: number;
  deposited_users: number;
  deposit_count: number;
  total_deposit_amount: number;
  played_users: number;
  deposited_and_played_users: number;
  total_games_played: number;
  total_wagered: number;
  conversion_rate: number;
}

interface CampaignSummary {
  total_campaigns: number;
  total_clicks: number;
  total_started: number;
  total_deposited_users: number;
  total_deposit_count: number;
  total_deposit_amount: number;
  total_played_users: number;
  total_wagered: number;
}

interface CampaignUserRow {
  id: string;
  telegram_id: string;
  first_name: string;
  username: string | null;
  main_balance: number;
  deposit_amount: number;
  deposit_count: number;
  last_deposit_at: string | null;
  total_games: number;
  total_wagered: number;
  created_at: string;
}

const PERIOD_OPTIONS: { id: PeriodId; label: string }[] = [
  { id: 'all', label: 'All Time' },
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: '7d', label: '7 Days' },
  { id: '30d', label: '30 Days' },
  { id: '3months', label: '3 Months' },
  { id: '6months', label: '6 Months' },
  { id: 'year', label: '1 Year' },
];

const PLATFORMS: { id: PlatformId; label: string; icon: string; badge: string }[] = [
  { id: 'facebook', label: 'Facebook', icon: '📘', badge: 'bg-blue-50 text-blue-700 border-blue-200' },
  { id: 'tiktok', label: 'TikTok', icon: '🎵', badge: 'bg-slate-100 text-slate-800 border-slate-300' },
  { id: 'telegram', label: 'Telegram', icon: '✈️', badge: 'bg-sky-50 text-sky-700 border-sky-200' },
  { id: 'youtube', label: 'YouTube', icon: '▶️', badge: 'bg-rose-50 text-rose-700 border-rose-200' },
  { id: 'instagram', label: 'Instagram', icon: '📸', badge: 'bg-pink-50 text-pink-700 border-pink-200' },
  { id: 'other', label: 'Other', icon: '🌐', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
];

function getPlatformMeta(p: string) {
  return PLATFORMS.find(x => x.id === p) || PLATFORMS[5];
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

export default function AdminSocialMedia() {
  const { user } = useGameStore();

  const [campaigns, setCampaigns] = useState<SocialCampaign[]>([]);
  const [summary, setSummary] = useState<CampaignSummary>({
    total_campaigns: 0,
    total_clicks: 0,
    total_started: 0,
    total_deposited_users: 0,
    total_deposit_count: 0,
    total_deposit_amount: 0,
    total_played_users: 0,
    total_wagered: 0,
  });
  const [botUsername, setBotUsername] = useState(import.meta.env.VITE_BOT_USERNAME || 'hdasebingo_bot');
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [period, setPeriod] = useState<PeriodId>('today');
  const [platformFilter, setPlatformFilter] = useState<'all' | PlatformId>('all');
  const [sortBy, setSortBy] = useState<'code' | 'deposit' | 'started'>('code');
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // Create / Edit modal
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<SocialCampaign | null>(null);
  const [formName, setFormName] = useState('');
  const [formPlatform, setFormPlatform] = useState<PlatformId>('facebook');
  const [formPromoter, setFormPromoter] = useState('');
  const [saving, setSaving] = useState(false);

  // QR Modal
  const [qrCampaign, setQrCampaign] = useState<SocialCampaign | null>(null);

  // Full-Page Campaign Detail State
  const [selectedCampaignCode, setSelectedCampaignCode] = useState<number | null>(null);
  const [campaignUsers, setCampaignUsers] = useState<CampaignUserRow[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [userSegment, setUserSegment] = useState<UserSegment>('all');
  const [userSort, setUserSort] = useState<UserSort>('newest');

  const showToast = (type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 3000);
  };

  const fetchCampaigns = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/admin/social-media/campaigns?period=${period}`, {
        headers: getHeaders(),
      });
      if (res.ok) {
        const json = await res.json();
        setCampaigns(json.campaigns || []);
        if (json.summary) setSummary(json.summary);
        if (json.bot_username) setBotUsername(json.bot_username);
        setMigrationRequired(Boolean(json.migration_required));
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [period]);

  const fetchCampaignUsers = useCallback(async (code: number, activePeriod: PeriodId) => {
    setUsersLoading(true);
    try {
      const res = await fetch(
        `${API_URL}/admin/social-media/campaigns/${code}/users?period=${activePeriod}`,
        { headers: getHeaders() }
      );
      if (res.ok) {
        const j = await res.json();
        setCampaignUsers(j.users || []);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setUsersLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCampaigns();
  }, [fetchCampaigns]);

  useEffect(() => {
    if (selectedCampaignCode !== null) {
      fetchCampaignUsers(selectedCampaignCode, period);
    }
  }, [selectedCampaignCode, period, fetchCampaignUsers]);

  const activeCampaign = useMemo(
    () => (selectedCampaignCode !== null ? campaigns.find(c => c.code === selectedCampaignCode) || null : null),
    [campaigns, selectedCampaignCode]
  );

  const nextCodePreview = campaigns.length > 0
    ? Math.max(...campaigns.map(c => Number(c.code || 0))) + 1
    : 1;

  const filteredCampaigns = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^#/, '');
    let list = campaigns.filter(c => {
      if (platformFilter !== 'all' && c.platform !== platformFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.promoter_name || '').toLowerCase().includes(q) ||
        String(c.code) === q ||
        `=${c.code}` === q
      );
    });

    if (sortBy === 'deposit') {
      list = [...list].sort((a, b) => b.total_deposit_amount - a.total_deposit_amount || b.started_users - a.started_users);
    } else if (sortBy === 'started') {
      list = [...list].sort((a, b) => b.started_users - a.started_users || b.total_deposit_amount - a.total_deposit_amount);
    } else {
      list = [...list].sort((a, b) => a.code - b.code);
    }
    return list;
  }, [campaigns, platformFilter, search, sortBy]);

  const userSegmentCounts = useMemo(() => {
    let good = 0;
    let deposited = 0;
    let played = 0;
    let nodep = 0;
    for (const u of campaignUsers) {
      const hasDep = u.deposit_amount > 0;
      const hasPlay = u.total_games > 0 || u.total_wagered > 0;
      if (hasDep) deposited += 1;
      else nodep += 1;
      if (hasDep && hasPlay) good += 1;
      if (!hasDep && hasPlay) played += 1;
    }
    return { all: campaignUsers.length, good, deposited, played, nodep };
  }, [campaignUsers]);

  const filteredCampaignUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    let rows = campaignUsers.filter(u => {
      const hasDep = u.deposit_amount > 0;
      const hasPlay = u.total_games > 0 || u.total_wagered > 0;
      if (userSegment === 'good' && !(hasDep && hasPlay)) return false;
      if (userSegment === 'deposited' && !hasDep) return false;
      if (userSegment === 'played' && !(hasPlay && !hasDep)) return false;
      if (userSegment === 'nodep' && hasDep) return false;
      if (!q) return true;
      return (
        (u.first_name || '').toLowerCase().includes(q) ||
        (u.username || '').toLowerCase().includes(q) ||
        String(u.telegram_id || '').includes(q)
      );
    });

    if (userSort === 'deposit') {
      rows = [...rows].sort((a, b) => b.deposit_amount - a.deposit_amount || b.total_wagered - a.total_wagered);
    } else if (userSort === 'games') {
      rows = [...rows].sort((a, b) => b.total_games - a.total_games || b.total_wagered - a.total_wagered);
    } else if (userSort === 'wager') {
      rows = [...rows].sort((a, b) => b.total_wagered - a.total_wagered || b.deposit_amount - a.deposit_amount);
    } else {
      rows = [...rows].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    }
    return rows;
  }, [campaignUsers, userSearch, userSegment, userSort]);

  if (!user || user.role !== 'admin') {
    return <Navigate to="/" replace />;
  }

  const openCreateModal = () => {
    setEditingCampaign(null);
    setFormName('');
    setFormPlatform('facebook');
    setFormPromoter('');
    setShowFormModal(true);
  };

  const openEditModal = (c: SocialCampaign) => {
    setEditingCampaign(c);
    setFormName(c.name);
    setFormPlatform(c.platform || 'facebook');
    setFormPromoter(c.promoter_name || '');
    setShowFormModal(true);
  };

  const openCampaignPage = (c: SocialCampaign) => {
    setUserSearch('');
    setUserSegment('all');
    setUserSort('newest');
    setCampaignUsers([]);
    setSelectedCampaignCode(c.code);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSaveCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) {
      showToast('error', 'Please enter a campaign / promoter name');
      return;
    }
    setSaving(true);
    try {
      const url = editingCampaign
        ? `${API_URL}/admin/social-media/campaigns/${editingCampaign.id}`
        : `${API_URL}/admin/social-media/campaigns`;
      const method = editingCampaign ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: getHeaders(),
        body: JSON.stringify({
          name: formName.trim(),
          platform: formPlatform,
          promoter_name: formPromoter.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast('error', json.error || 'Failed to save campaign');
        return;
      }

      if (!editingCampaign && json.campaign?.bot_link) {
        try {
          await navigator.clipboard.writeText(json.campaign.bot_link);
        } catch {}
        showToast('success', `Link #${json.campaign.code} created & copied!`);
      } else {
        showToast('success', 'Campaign updated!');
      }

      setShowFormModal(false);
      fetchCampaigns();
    } catch {
      showToast('error', 'Network error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCampaign = async (c: SocialCampaign) => {
    if (!window.confirm(`Delete "#${c.code} ${c.name}"?`)) return;
    try {
      const res = await fetch(`${API_URL}/admin/social-media/campaigns/${c.id}`, {
        method: 'DELETE',
        headers: getHeaders(),
      });
      if (res.ok) {
        showToast('success', `Deleted #${c.code}`);
        if (selectedCampaignCode === c.code) {
          setSelectedCampaignCode(null);
        }
        fetchCampaigns();
      } else {
        const j = await res.json();
        showToast('error', j.error || 'Delete failed');
      }
    } catch {
      showToast('error', 'Network error');
    }
  };

  const handleCopy = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      if (typeof WebApp !== 'undefined' && WebApp.HapticFeedback) {
        WebApp.HapticFeedback.impactOccurred('light');
      }
      setTimeout(() => setCopiedId(null), 2000);
    } catch {}
  };

  const handleShare = (c: SocialCampaign) => {
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(c.bot_link)}`;
    if (typeof WebApp !== 'undefined' && WebApp.openTelegramLink) {
      WebApp.openTelegramLink(shareUrl);
    } else {
      window.open(shareUrl, '_blank');
    }
  };

  const renderPeriodStrip = () => (
    <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
      {PERIOD_OPTIONS.map(p => (
        <button
          key={p.id}
          type="button"
          onClick={() => setPeriod(p.id)}
          className={`px-3 py-1.5 rounded-full text-[11px] font-black shrink-0 transition-all cursor-pointer ${
            period === p.id
              ? 'bg-slate-900 text-white shadow-xs'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          {p.label}
        </button>
      ))}
    </div>
  );

  // ─────────────────────────────────────────────────────────────────────────────
  // RENDER: FULL-PAGE CAMPAIGN ANALYTICS DETAIL VIEW
  // ─────────────────────────────────────────────────────────────────────────────
  if (activeCampaign) {
    const pMeta = getPlatformMeta(activeCampaign.platform);
    const isCopied = copiedId === activeCampaign.id;
    const goodPlayerRate = activeCampaign.started_users > 0
      ? Math.min(100, Math.round((activeCampaign.deposited_and_played_users / activeCampaign.started_users) * 100))
      : 0;
    const avgDepositEtb = activeCampaign.deposited_users > 0
      ? activeCampaign.total_deposit_amount / activeCampaign.deposited_users
      : 0;

    return (
      <div className="min-h-screen bg-slate-50 pb-24">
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

        {/* Sticky Detail Header */}
        <div className="bg-white px-4 py-3 border-b border-slate-100 sticky top-0 z-20 shadow-2xs">
          <div className="flex items-center justify-between gap-2 max-w-lg mx-auto">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setSelectedCampaignCode(null)}
                className="w-9 h-9 rounded-xl bg-slate-100 active:bg-slate-200 flex items-center justify-center text-slate-700 shrink-0 cursor-pointer"
              >
                <ArrowLeft size={18} />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-md bg-sky-100 text-sky-700 text-[10px] font-black shrink-0">
                    ={activeCampaign.code}
                  </span>
                  <h1 className="text-sm font-black text-slate-900 truncate">{activeCampaign.name}</h1>
                </div>
                <p className="text-[10.5px] font-bold text-slate-400 truncate mt-0.5">
                  {pMeta.icon} {pMeta.label}
                  {activeCampaign.promoter_name ? ` • ${activeCampaign.promoter_name}` : ''}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  fetchCampaigns();
                  fetchCampaignUsers(activeCampaign.code, period);
                }}
                className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center active:scale-95 cursor-pointer"
                title="Refresh"
              >
                <RefreshCw size={14} className={loading || usersLoading ? 'animate-spin text-sky-600' : ''} />
              </button>
              <button
                type="button"
                onClick={() => openEditModal(activeCampaign)}
                className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center active:scale-95 cursor-pointer"
                title="Edit"
              >
                <Edit3 size={14} />
              </button>
              <button
                type="button"
                onClick={() => handleDeleteCampaign(activeCampaign)}
                className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center active:scale-95 cursor-pointer"
                title="Delete"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        </div>

        <div className="max-w-lg mx-auto px-3.5 pt-3.5 space-y-3.5">
          {/* Quick Link Bar */}
          <div className="bg-white rounded-2xl p-3 border border-slate-200/90 shadow-2xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">
                Bot Tracking Link
              </span>
              <span className="text-[10px] font-bold text-slate-400">
                All-time hits: <b className="text-slate-700">{formatCompactEtb(activeCampaign.clicks_count)}</b>
              </span>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-2 flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-bold text-slate-700 truncate pl-1 select-all">
                {activeCampaign.bot_link}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(activeCampaign.bot_link, activeCampaign.id)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-[10px] font-black flex items-center gap-1 active:scale-95 cursor-pointer"
                >
                  {isCopied ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                  <span>{isCopied ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setQrCampaign(activeCampaign)}
                  className="w-7 h-7 rounded-lg bg-white border border-slate-200 text-slate-700 flex items-center justify-center active:scale-95 cursor-pointer"
                  title="QR Code"
                >
                  <QrCode size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => handleShare(activeCampaign)}
                  className="w-7 h-7 rounded-lg bg-sky-50 border border-sky-200 text-sky-600 flex items-center justify-center active:scale-95 cursor-pointer"
                  title="Share in Telegram"
                >
                  <Share2 size={12} />
                </button>
              </div>
            </div>
          </div>

          {/* EAT 00:00 Period Filter Strip */}
          <div className="bg-white rounded-2xl p-3 border border-slate-200/80 shadow-2xs space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">
                Time Filter (00:00 EAT)
              </span>
              <span className="text-[10px] font-bold text-sky-600">
                {PERIOD_OPTIONS.find(p => p.id === period)?.label}
              </span>
            </div>
            {renderPeriodStrip()}
          </div>

          {/* 2x2 Link Analytics KPI Grid */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="bg-white rounded-2xl p-3.5 border border-indigo-100 shadow-2xs">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[9.5px] font-black text-indigo-600 uppercase">Started Bot</span>
                <Users size={13} className="text-indigo-500" />
              </div>
              <p className="text-xl font-black text-slate-900">{formatCompactEtb(activeCampaign.started_users)}</p>
              <p className="text-[10px] font-semibold text-slate-400 mt-0.5">
                {activeCampaign.all_time_started} total ever
              </p>
            </div>

            <div className="bg-white rounded-2xl p-3.5 border border-sky-100 shadow-2xs">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[9.5px] font-black text-sky-600 uppercase">Depositors</span>
                <MousePointerClick size={13} className="text-sky-500" />
              </div>
              <p className="text-xl font-black text-slate-900">{activeCampaign.deposited_users}</p>
              <p className="text-[10px] font-semibold text-sky-600/80 mt-0.5">
                {activeCampaign.deposit_count}x dep • {activeCampaign.conversion_rate}% conv
              </p>
            </div>

            <div className="bg-white rounded-2xl p-3.5 border border-emerald-200/80 shadow-2xs">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[9.5px] font-black text-emerald-600 uppercase">Total Deposited</span>
                <Wallet size={13} className="text-emerald-600" />
              </div>
              <p className="text-xl font-black text-emerald-700">
                {formatCompactEtb(activeCampaign.total_deposit_amount)} <span className="text-[10px]">ETB</span>
              </p>
              <p className="text-[10px] font-semibold text-emerald-600/80 mt-0.5">
                Avg {formatCompactEtb(avgDepositEtb)} ETB/user
              </p>
            </div>

            <div className="bg-white rounded-2xl p-3.5 border border-violet-200/80 shadow-2xs">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[9.5px] font-black text-violet-600 uppercase">Good Players</span>
                <Gamepad2 size={13} className="text-violet-600" />
              </div>
              <p className="text-xl font-black text-violet-700">{activeCampaign.deposited_and_played_users}</p>
              <p className="text-[10px] font-semibold text-violet-600/80 mt-0.5">
                {activeCampaign.played_users} played • {activeCampaign.total_games_played} games
              </p>
            </div>
          </div>

          {/* Quality Funnel Bar */}
          <div className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-2xs space-y-2">
            <div className="flex items-center justify-between text-[11px] font-black">
              <span className="text-slate-700 flex items-center gap-1.5">
                <TrendingUp size={13} className="text-emerald-600" />
                Promoter Quality Funnel
              </span>
              <span className="text-emerald-700">{formatCompactEtb(activeCampaign.total_wagered)} ETB played</span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[10px] font-bold">
              <div className="bg-slate-50 rounded-xl p-2 border border-slate-100">
                <div className="flex justify-between mb-1">
                  <span className="text-slate-500">Deposit Conv.</span>
                  <span className="text-slate-800 font-black">{activeCampaign.conversion_rate}%</span>
                </div>
                <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full transition-all"
                    style={{ width: `${activeCampaign.conversion_rate}%` }}
                  />
                </div>
              </div>
              <div className="bg-slate-50 rounded-xl p-2 border border-slate-100">
                <div className="flex justify-between mb-1">
                  <span className="text-slate-500">Dep + Play Rate</span>
                  <span className="text-slate-800 font-black">{goodPlayerRate}%</span>
                </div>
                <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-violet-500 rounded-full transition-all"
                    style={{ width: `${goodPlayerRate}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Player Search, Filter Segments & Sort */}
          <div className="bg-white rounded-2xl p-3 border border-slate-200/80 shadow-2xs space-y-2.5">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search player name, @username, ID..."
                  value={userSearch}
                  onChange={e => setUserSearch(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-sky-500"
                />
              </div>
              <select
                value={userSort}
                onChange={e => setUserSort(e.target.value as UserSort)}
                className="bg-slate-100 border border-slate-200 rounded-xl px-2.5 py-2 text-[10.5px] font-black text-slate-700 outline-none cursor-pointer shrink-0"
              >
                <option value="newest">Newest</option>
                <option value="deposit">Top Deposit</option>
                <option value="games">Most Games</option>
                <option value="wager">Top Wagered</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
              {(
                [
                  { id: 'all', label: `All (${userSegmentCounts.all})` },
                  { id: 'good', label: `Good Players (${userSegmentCounts.good})` },
                  { id: 'deposited', label: `Deposited (${userSegmentCounts.deposited})` },
                  { id: 'played', label: `Played Only (${userSegmentCounts.played})` },
                  { id: 'nodep', label: `No Deposit (${userSegmentCounts.nodep})` },
                ] as const
              ).map(seg => (
                <button
                  key={seg.id}
                  type="button"
                  onClick={() => setUserSegment(seg.id)}
                  className={`px-2.5 py-1 rounded-xl text-[10px] font-black border shrink-0 cursor-pointer transition-all ${
                    userSegment === seg.id
                      ? 'bg-sky-600 text-white border-sky-600'
                      : 'bg-white text-slate-600 border-slate-200'
                  }`}
                >
                  {seg.label}
                </button>
              ))}
            </div>
          </div>

          {/* Users List */}
          {usersLoading ? (
            <div className="py-12 flex flex-col items-center justify-center space-y-2.5">
              <div className="w-7 h-7 border-4 border-sky-500 border-t-transparent rounded-full animate-spin" />
              <p className="text-xs font-bold text-slate-400">Loading player breakdown...</p>
            </div>
          ) : filteredCampaignUsers.length === 0 ? (
            <div className="bg-white rounded-3xl p-8 border border-slate-200 text-center space-y-1.5">
              <Users size={26} className="mx-auto text-slate-300" />
              <p className="text-xs font-black text-slate-700">No players match this filter</p>
              <p className="text-[11px] text-slate-400">
                Try switching the time filter to All Time or another segment.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredCampaignUsers.map(u => {
                const isGood = u.deposit_amount > 0 && (u.total_games > 0 || u.total_wagered > 0);
                return (
                  <div
                    key={u.id}
                    className="bg-white border border-slate-200/90 rounded-2xl p-3 flex items-center justify-between gap-2 shadow-2xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <p className="text-xs font-black text-slate-900 truncate">
                          {u.first_name || 'User'}
                        </p>
                        {isGood && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-[9px] font-black shrink-0">
                            <Star size={9} className="fill-amber-500 text-amber-500" /> Good
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-500 font-medium truncate">
                        {u.username ? `@${u.username} • ` : ''}ID {u.telegram_id}
                      </p>
                      <p className="text-[9.5px] text-slate-400">
                        Joined {new Date(u.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                      </p>
                    </div>

                    <div className="text-right shrink-0 space-y-0.5">
                      <p className={`text-xs font-black ${u.deposit_amount > 0 ? 'text-emerald-600' : 'text-slate-400'}`}>
                        {u.deposit_amount > 0
                          ? `+${formatCompactEtb(u.deposit_amount)} ETB (${u.deposit_count}x)`
                          : '0 ETB dep'}
                      </p>
                      <p className="text-[10px] font-bold text-violet-600">
                        🎮 {u.total_games} games • {formatCompactEtb(u.total_wagered)} ETB
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {showFormModal && (
          <CampaignFormModal
            editingCampaign={editingCampaign}
            nextCodePreview={nextCodePreview}
            botUsername={botUsername}
            formName={formName}
            setFormName={setFormName}
            formPlatform={formPlatform}
            setFormPlatform={setFormPlatform}
            formPromoter={formPromoter}
            setFormPromoter={setFormPromoter}
            saving={saving}
            onClose={() => setShowFormModal(false)}
            onSubmit={handleSaveCampaign}
          />
        )}

        {qrCampaign && (
          <CampaignQrModal
            qrCampaign={qrCampaign}
            copiedId={copiedId}
            onClose={() => setQrCampaign(null)}
            onCopy={handleCopy}
          />
        )}
      </div>
    );
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // RENDER: MAIN SOCIAL MEDIA LINKS LIST (COMPACT NAME-ONLY ROWS)
  // ─────────────────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      {/* Toast */}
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

      {/* Header */}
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
              <h1 className="text-base font-black text-slate-900 leading-tight truncate">Social Media Links</h1>
              <p className="text-[10.5px] font-bold text-slate-400 truncate">
                Tap any link name to inspect full analytics
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={fetchCampaigns}
              className="w-9 h-9 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center active:scale-95 transition-all cursor-pointer"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin text-sky-600' : ''} />
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="h-9 px-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-black flex items-center gap-1 shadow-sm active:scale-95 transition-all cursor-pointer"
            >
              <Plus size={15} />
              <span>New Link</span>
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-3.5 pt-3.5 space-y-3.5">
        {migrationRequired && (
          <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-bold flex items-start gap-2">
            <AlertCircle size={16} className="text-amber-600 shrink-0 mt-0.5" />
            <span>Please run SQL migration <b>047_social_media_campaigns.sql</b> in Supabase to enable campaign tracking.</span>
          </div>
        )}

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 gap-2">
          <div className="bg-white rounded-2xl p-3 border border-slate-200/80 shadow-2xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9.5px] font-black text-slate-400 uppercase">Promo Links</span>
              <div className="w-6 h-6 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center">
                <Share2 size={12} />
              </div>
            </div>
            <p className="text-xl font-black text-slate-800">{summary.total_campaigns}</p>
            <p className="text-[9.5px] font-semibold text-slate-400">
              {formatCompactEtb(summary.total_clicks)} total bot hits
            </p>
          </div>

          <div className="bg-white rounded-2xl p-3 border border-slate-200/80 shadow-2xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9.5px] font-black text-slate-400 uppercase">Started Bot</span>
              <div className="w-6 h-6 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <Users size={12} />
              </div>
            </div>
            <p className="text-xl font-black text-slate-800">{formatCompactEtb(summary.total_started)}</p>
            <p className="text-[9.5px] font-semibold text-slate-400">attributed users</p>
          </div>

          <div className="bg-white rounded-2xl p-3 border border-emerald-200/80 shadow-2xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9.5px] font-black text-emerald-600 uppercase">Deposited</span>
              <div className="w-6 h-6 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <Wallet size={12} />
              </div>
            </div>
            <p className="text-xl font-black text-emerald-700">
              {formatCompactEtb(summary.total_deposit_amount)} <span className="text-[10px] font-bold">ETB</span>
            </p>
            <p className="text-[9.5px] font-semibold text-emerald-600/80">
              {summary.total_deposited_users} users ({summary.total_deposit_count}x)
            </p>
          </div>

          <div className="bg-white rounded-2xl p-3 border border-violet-200/80 shadow-2xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9.5px] font-black text-violet-600 uppercase">Played Games</span>
              <div className="w-6 h-6 rounded-lg bg-violet-50 text-violet-600 flex items-center justify-center">
                <Gamepad2 size={12} />
              </div>
            </div>
            <p className="text-xl font-black text-violet-700">
              {summary.total_played_users} <span className="text-[10px] font-bold">players</span>
            </p>
            <p className="text-[9.5px] font-semibold text-violet-600/80">
              {formatCompactEtb(summary.total_wagered)} ETB played
            </p>
          </div>
        </div>

        {/* Period + Search + Sort Controls */}
        <div className="bg-white rounded-2xl p-3 border border-slate-200/80 space-y-2.5 shadow-2xs">
          {renderPeriodStrip()}

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search name, promoter, or #1..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-sky-500"
              />
            </div>
            <select
              value={sortBy}
              onChange={e => setSortBy(e.target.value as any)}
              className="bg-slate-100 border border-slate-200 rounded-xl px-2.5 py-2 text-[10.5px] font-black text-slate-700 outline-none cursor-pointer shrink-0"
            >
              <option value="code">Sort: #1, #2...</option>
              <option value="deposit">Top Deposit ETB</option>
              <option value="started">Most Started</option>
            </select>
          </div>

          {/* Platform category filter */}
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
            <button
              type="button"
              onClick={() => setPlatformFilter('all')}
              className={`px-2.5 py-1 rounded-xl text-[10px] font-black border shrink-0 cursor-pointer ${
                platformFilter === 'all'
                  ? 'bg-sky-600 text-white border-sky-600'
                  : 'bg-white text-slate-600 border-slate-200'
              }`}
            >
              All Channels
            </button>
            {PLATFORMS.map(pl => (
              <button
                key={pl.id}
                type="button"
                onClick={() => setPlatformFilter(pl.id)}
                className={`px-2.5 py-1 rounded-xl text-[10px] font-black border shrink-0 cursor-pointer flex items-center gap-1 ${
                  platformFilter === pl.id
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'bg-white text-slate-600 border-slate-200'
                }`}
              >
                <span>{pl.icon}</span>
                <span>{pl.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Clean Name-Only Campaigns List */}
        {loading && campaigns.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center space-y-3">
            <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs font-bold text-slate-400">Loading campaign links...</p>
          </div>
        ) : filteredCampaigns.length === 0 ? (
          <div className="bg-white rounded-3xl p-8 border border-slate-200 text-center space-y-3">
            <Share2 size={32} className="mx-auto text-slate-300" />
            <div>
              <p className="text-sm font-black text-slate-800">No tracking links yet</p>
              <p className="text-xs text-slate-400 mt-0.5">
                Create your first numbered bot link (?start=1) and assign a promoter name like "Muhammed Facebook".
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateModal}
              className="px-4 py-2.5 rounded-xl bg-sky-600 text-white text-xs font-black inline-flex items-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer"
            >
              <Plus size={14} />
              <span>Generate Link #1</span>
            </button>
          </div>
        ) : (
          <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs divide-y divide-slate-100 overflow-hidden">
            {filteredCampaigns.map(c => {
              const pMeta = getPlatformMeta(c.platform);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => openCampaignPage(c)}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 active:bg-slate-100 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white font-black text-sm flex items-center justify-center shrink-0 shadow-xs">
                      ={c.code}
                    </div>
                    <div className="min-w-0">
                      <p className="font-black text-sm text-slate-900 truncate">{c.name}</p>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className={`text-[9.5px] font-black px-2 py-0.5 rounded-full border ${pMeta.badge}`}>
                          {pMeta.icon} {pMeta.label}
                        </span>
                        {c.promoter_name && (
                          <span className="text-[10.5px] font-semibold text-slate-400 truncate">
                            • {c.promoter_name}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 text-slate-400">
                    <ChevronRight size={18} />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {showFormModal && (
        <CampaignFormModal
          editingCampaign={editingCampaign}
          nextCodePreview={nextCodePreview}
          botUsername={botUsername}
          formName={formName}
          setFormName={setFormName}
          formPlatform={formPlatform}
          setFormPlatform={setFormPlatform}
          formPromoter={formPromoter}
          setFormPromoter={setFormPromoter}
          saving={saving}
          onClose={() => setShowFormModal(false)}
          onSubmit={handleSaveCampaign}
        />
      )}

      {qrCampaign && (
        <CampaignQrModal
          qrCampaign={qrCampaign}
          copiedId={copiedId}
          onClose={() => setQrCampaign(null)}
          onCopy={handleCopy}
        />
      )}
    </div>
  );
}

function CampaignFormModal({
  editingCampaign,
  nextCodePreview,
  botUsername,
  formName,
  setFormName,
  formPlatform,
  setFormPlatform,
  formPromoter,
  setFormPromoter,
  saving,
  onClose,
  onSubmit,
}: {
  editingCampaign: SocialCampaign | null;
  nextCodePreview: number;
  botUsername: string;
  formName: string;
  setFormName: (v: string) => void;
  formPlatform: PlatformId;
  setFormPlatform: (v: PlatformId) => void;
  formPromoter: string;
  setFormPromoter: (v: string) => void;
  saving: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[220] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={onSubmit}
        className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-black text-slate-900">
              {editingCampaign ? `Edit Link =${editingCampaign.code}` : `Generate Social Link =${nextCodePreview}`}
            </h3>
            <p className="text-[11px] text-slate-400 font-semibold">
              Assign a clear name so you can track every promoter's results
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="text-[10px] font-black text-slate-500 uppercase block mb-1">
              Campaign / Promoter Name *
            </label>
            <input
              type="text"
              placeholder="e.g. Muhammed Facebook"
              value={formName}
              onChange={e => setFormName(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 focus:border-sky-500 rounded-xl px-3 py-2.5 text-sm font-bold text-slate-800 outline-none"
              required
            />
          </div>

          <div>
            <label className="text-[10px] font-black text-slate-500 uppercase block mb-1.5">
              Social Platform
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {PLATFORMS.map(pl => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => setFormPlatform(pl.id)}
                  className={`py-2 px-2 rounded-xl text-[11px] font-black border flex items-center justify-center gap-1 cursor-pointer transition-all ${
                    formPlatform === pl.id
                      ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                      : 'bg-white text-slate-600 border-slate-200'
                  }`}
                >
                  <span>{pl.icon}</span>
                  <span>{pl.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-[10px] font-black text-slate-500 uppercase block mb-1">
              Promoter Contact / Note (Optional)
            </label>
            <input
              type="text"
              placeholder="e.g. @muhammed or Phone / Page URL"
              value={formPromoter}
              onChange={e => setFormPromoter(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 focus:border-sky-500 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 outline-none"
            />
          </div>

          <div className="bg-sky-50 border border-sky-200 rounded-2xl p-3 space-y-1">
            <p className="text-[10px] font-black text-sky-800 uppercase flex items-center gap-1">
              <MousePointerClick size={11} />
              <span>Generated Bot Tracking Link</span>
            </p>
            <p className="font-mono text-xs font-black text-slate-800 break-all">
              https://t.me/{botUsername}?start={editingCampaign ? editingCampaign.code : nextCodePreview}
            </p>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full py-3.5 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white font-black text-sm shadow-md active:scale-95 transition-all disabled:opacity-50 cursor-pointer"
        >
          {saving ? 'Saving...' : editingCampaign ? 'Save Changes' : 'Create & Copy Link'}
        </button>
      </form>
    </div>
  );
}

function CampaignQrModal({
  qrCampaign,
  copiedId,
  onClose,
  onCopy,
}: {
  qrCampaign: SocialCampaign;
  copiedId: string | null;
  onClose: () => void;
  onCopy: (text: string, id: string) => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[230] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xs bg-white rounded-3xl p-5 text-center space-y-3 shadow-2xl relative">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
        >
          <X size={15} />
        </button>
        <div>
          <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-700 text-[10px] font-black">
            ={qrCampaign.code}
          </span>
          <h4 className="text-sm font-black text-slate-900 mt-1">{qrCampaign.name}</h4>
        </div>
        <div className="p-3 bg-white rounded-2xl border-2 border-sky-200 inline-block">
          <QRCodeCanvas value={qrCampaign.bot_link} size={180} level="M" includeMargin={false} />
        </div>
        <p className="font-mono text-[10px] text-slate-500 break-all">{qrCampaign.bot_link}</p>
        <button
          type="button"
          onClick={() => onCopy(qrCampaign.bot_link, `qr-${qrCampaign.id}`)}
          className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
        >
          {copiedId === `qr-${qrCampaign.id}` ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
          <span>{copiedId === `qr-${qrCampaign.id}` ? 'Copied!' : 'Copy Bot Link'}</span>
        </button>
      </div>
    </div>
  );
}
