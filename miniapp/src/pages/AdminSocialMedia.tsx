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
} from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import { formatCompactEtb } from './Inviter';

const API_URL = import.meta.env.VITE_API_URL || '/api';

type PlatformId = 'facebook' | 'tiktok' | 'telegram' | 'youtube' | 'instagram' | 'other';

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
  total_games: number;
  total_wagered: number;
  created_at: string;
}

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
  const [period, setPeriod] = useState<'all' | 'today' | '7d' | '30d'>('all');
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

  // Drill-down Users Modal
  const [selectedCampaign, setSelectedCampaign] = useState<SocialCampaign | null>(null);
  const [campaignUsers, setCampaignUsers] = useState<CampaignUserRow[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);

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

  useEffect(() => {
    fetchCampaigns();
  }, [fetchCampaigns]);

  if (!user || user.role !== 'admin') {
    return <Navigate to="/" replace />;
  }

  const nextCodePreview = campaigns.length > 0
    ? Math.max(...campaigns.map(c => Number(c.code || 0))) + 1
    : 1;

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
        fetchCampaigns();
      } else {
        const j = await res.json();
        showToast('error', j.error || 'Delete failed');
      }
    } catch {
      showToast('error', 'Network error');
    }
  };

  const openCampaignUsers = async (c: SocialCampaign) => {
    setSelectedCampaign(c);
    setUsersLoading(true);
    setCampaignUsers([]);
    try {
      const res = await fetch(`${API_URL}/admin/social-media/campaigns/${c.code}/users`, {
        headers: getHeaders(),
      });
      if (res.ok) {
        const j = await res.json();
        setCampaignUsers(j.users || []);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setUsersLoading(false);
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
                Promo Links (?start=1, 2...) & Conversion Audit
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
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'All Time' },
                  { id: 'today', label: 'Today' },
                  { id: '7d', label: '7 Days' },
                  { id: '30d', label: '30 Days' },
                ] as const
              ).map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPeriod(p.id)}
                  className={`px-2.5 py-1 rounded-xl text-[10.5px] font-black shrink-0 transition-all cursor-pointer ${
                    period === p.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <select
              value={sortBy}
              onChange={e => setSortBy(e.target.value as any)}
              className="bg-slate-100 border border-slate-200 rounded-xl px-2 py-1 text-[10.5px] font-black text-slate-700 outline-none cursor-pointer"
            >
              <option value="code">Sort: #1, #2...</option>
              <option value="deposit">Top Deposit ETB</option>
              <option value="started">Most Started</option>
            </select>
          </div>

          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search name, promoter, or number (#1, #2...)"
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-sky-500"
            />
          </div>

          {/* Platform category filter */}
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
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

        {/* Campaigns List */}
        {loading && campaigns.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center space-y-3">
            <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs font-bold text-slate-400">Loading campaign analytics...</p>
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
          <div className="space-y-3">
            {filteredCampaigns.map(c => {
              const pMeta = getPlatformMeta(c.platform);
              const isCopied = copiedId === c.id;
              return (
                <div
                  key={c.id}
                  className="bg-white rounded-3xl p-4 border border-slate-200/90 shadow-xs space-y-3"
                >
                  {/* Top Row: #Code + Name + Platform + Edit/Delete */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white font-black text-sm flex items-center justify-center shrink-0 shadow-xs">
                        ={c.code}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h3 className="font-black text-sm text-slate-900 truncate">{c.name}</h3>
                          <span className={`text-[9.5px] font-black px-2 py-0.5 rounded-full border ${pMeta.badge}`}>
                            {pMeta.icon} {pMeta.label}
                          </span>
                        </div>
                        {c.promoter_name && (
                          <p className="text-[10.5px] font-bold text-slate-500 mt-0.5 truncate">
                            Promoter: {c.promoter_name}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditModal(c)}
                        className="w-7 h-7 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 flex items-center justify-center cursor-pointer"
                        title="Edit"
                      >
                        <Edit3 size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCampaign(c)}
                        className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 flex items-center justify-center cursor-pointer"
                        title="Delete"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>

                  {/* Link Row + Quick Actions */}
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-2 flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold text-slate-700 truncate pl-1 select-all">
                      {c.bot_link}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopy(c.bot_link, c.id)}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-900 text-white text-[10px] font-black flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                      >
                        {isCopied ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                        <span>{isCopied ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setQrCampaign(c)}
                        className="w-7 h-7 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center active:scale-95 cursor-pointer"
                        title="QR Code"
                      >
                        <QrCode size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleShare(c)}
                        className="w-7 h-7 rounded-xl bg-sky-50 border border-sky-200 text-sky-600 flex items-center justify-center active:scale-95 cursor-pointer"
                        title="Share in Telegram"
                      >
                        <Share2 size={12} />
                      </button>
                    </div>
                  </div>

                  {/* 4 Metrics Grid */}
                  <div className="grid grid-cols-4 gap-1.5 text-center">
                    <div className="bg-indigo-50/70 border border-indigo-100 rounded-xl p-2">
                      <p className="text-[8.5px] font-black text-indigo-600 uppercase">Started</p>
                      <p className="text-sm font-black text-slate-900 mt-0.5">{c.started_users}</p>
                      <p className="text-[8.5px] text-slate-400 font-semibold">{c.clicks_count} clicks</p>
                    </div>
                    <div className="bg-sky-50/70 border border-sky-100 rounded-xl p-2">
                      <p className="text-[8.5px] font-black text-sky-600 uppercase">Depositors</p>
                      <p className="text-sm font-black text-slate-900 mt-0.5">{c.deposited_users}</p>
                      <p className="text-[8.5px] text-slate-400 font-semibold">{c.deposit_count}x dep</p>
                    </div>
                    <div className="bg-emerald-50/70 border border-emerald-100 rounded-xl p-2">
                      <p className="text-[8.5px] font-black text-emerald-700 uppercase">Deposit ETB</p>
                      <p className="text-sm font-black text-emerald-700 mt-0.5">
                        {formatCompactEtb(c.total_deposit_amount)}
                      </p>
                      <p className="text-[8.5px] text-emerald-600/80 font-semibold">{c.conversion_rate}% conv</p>
                    </div>
                    <div className="bg-violet-50/70 border border-violet-100 rounded-xl p-2">
                      <p className="text-[8.5px] font-black text-violet-700 uppercase">Played</p>
                      <p className="text-sm font-black text-violet-700 mt-0.5">{c.played_users}</p>
                      <p className="text-[8.5px] text-violet-600/80 font-semibold">{c.total_games_played} games</p>
                    </div>
                  </div>

                  {/* Bottom Footer: Conversion Summary & Drill-Down */}
                  <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                    <div className="flex items-center gap-2 text-[10px] font-bold text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <TrendingUp size={11} className="text-emerald-600" />
                        Good Players (Dep+Play): <b className="text-slate-800">{c.deposited_and_played_users}</b>
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => openCampaignUsers(c)}
                      className="text-[11px] font-black text-sky-600 hover:text-sky-700 flex items-center gap-0.5 cursor-pointer"
                    >
                      <span>View Users ({c.all_time_started})</span>
                      <ChevronRight size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ─── CREATE / EDIT CAMPAIGN MODAL ─── */}
      {showFormModal && (
        <div
          className="fixed inset-0 z-[220] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={e => {
            if (e.target === e.currentTarget) setShowFormModal(false);
          }}
        >
          <form
            onSubmit={handleSaveCampaign}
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
                onClick={() => setShowFormModal(false)}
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
      )}

      {/* ─── QR CODE MODAL ─── */}
      {qrCampaign && (
        <div
          className="fixed inset-0 z-[230] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={e => {
            if (e.target === e.currentTarget) setQrCampaign(null);
          }}
        >
          <div className="w-full max-w-xs bg-white rounded-3xl p-5 text-center space-y-3 shadow-2xl relative">
            <button
              type="button"
              onClick={() => setQrCampaign(null)}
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
              onClick={() => handleCopy(qrCampaign.bot_link, `qr-${qrCampaign.id}`)}
              className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {copiedId === `qr-${qrCampaign.id}` ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
              <span>{copiedId === `qr-${qrCampaign.id}` ? 'Copied!' : 'Copy Bot Link'}</span>
            </button>
          </div>
        </div>
      )}

      {/* ─── CAMPAIGN USERS DRILL-DOWN MODAL ─── */}
      {selectedCampaign && (
        <div
          className="fixed inset-0 z-[220] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={e => {
            if (e.target === e.currentTarget) setSelectedCampaign(null);
          }}
        >
          <div className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-md bg-sky-100 text-sky-700 text-[10px] font-black">
                    ={selectedCampaign.code}
                  </span>
                  <h3 className="font-black text-sm text-slate-900 truncate">{selectedCampaign.name}</h3>
                </div>
                <p className="text-[10.5px] font-semibold text-slate-400 mt-0.5">
                  {selectedCampaign.all_time_started} started • {selectedCampaign.deposited_users} deposited • {selectedCampaign.played_users} played
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCampaign(null)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {usersLoading ? (
                <div className="py-12 flex justify-center">
                  <div className="w-7 h-7 border-4 border-sky-500 border-t-transparent rounded-full animate-spin" />
                </div>
              ) : campaignUsers.length === 0 ? (
                <div className="py-12 text-center text-xs font-bold text-slate-400">
                  No users have started from link ={selectedCampaign.code} yet.
                </div>
              ) : (
                campaignUsers.map(u => (
                  <div
                    key={u.id}
                    className="bg-slate-50 border border-slate-200/80 rounded-2xl p-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-black text-slate-800 truncate">{u.first_name || 'User'}</p>
                      <p className="text-[10px] text-slate-400 font-medium truncate">
                        {u.username ? `@${u.username} • ` : ''}ID {u.telegram_id}
                      </p>
                      <p className="text-[9.5px] text-slate-400 mt-0.5">
                        Joined {new Date(u.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                      </p>
                    </div>
                    <div className="text-right shrink-0 space-y-0.5">
                      <p className={`text-xs font-black ${u.deposit_amount > 0 ? 'text-emerald-600' : 'text-slate-400'}`}>
                        {u.deposit_amount > 0 ? `+${formatCompactEtb(u.deposit_amount)} ETB` : '0 ETB dep'}
                      </p>
                      <p className="text-[10px] font-bold text-violet-600">
                        🎮 {u.total_games} games ({formatCompactEtb(u.total_wagered)} ETB)
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
