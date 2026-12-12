import { useState, useEffect } from 'react';
import WebApp from '@twa-dev/sdk';
import {
  SCHEDULE_EXTENSION_HOURS,
  normalizeScheduleEndClient,
  getScheduleExtraHours,
  formatScheduleEndLabel,
} from '../utils/scheduleTime';
import {
  X,
  Bot,
  Zap,
  Clock,
  ShieldAlert,
  Users,
  CheckCircle2,
  AlertCircle,
  Copy,
  Search,
  Sparkles,
  Sliders,
  DollarSign,
  Building2,
  Calendar,
  Check,
  Edit2,
  Plus,
  UploadCloud,
  Image as ImageIcon,
  ChevronLeft,
  ChevronRight,
  Lock
} from 'lucide-react';

interface ManagerAccount {
  id: string;
  bank_type: string;
  account_name: string;
  account_number: string;
}

interface StakeTierConfig {
  min: number;
  max: number;
  enabled?: boolean;
}

interface StakeConfigs {
  stake_1: StakeTierConfig;
  stake_2: StakeTierConfig;
  stake_3: StakeTierConfig;
  stake_4: StakeTierConfig;
}

interface WaiterStakeTierConfig {
  min: number;
  max: number;
  enabled: boolean;
}

interface WaiterStakeConfigs {
  stake_1: WaiterStakeTierConfig;
  stake_2: WaiterStakeTierConfig;
  stake_3: WaiterStakeTierConfig;
  stake_4: WaiterStakeTierConfig;
}

interface Props {
  roomId: string;
  roomName: string;
  onClose: () => void;
  onSuccess?: () => void;
}

const API = import.meta.env.VITE_API_URL || '/api';

export default function AgentSystemPlayerModal({
  roomId,
  roomName,
  onClose,
  onSuccess,
}: Props) {
  const [activeTab, setActiveTab] = useState<'settings' | 'upgrade' | 'pool'>('settings');

  // Status state
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [isProActive, setIsProActive] = useState(false);
  const [daysRemaining, setDaysRemaining] = useState(0);
  const [proExpiresAt, setProExpiresAt] = useState<string | null>(null);
  const [scheduleStart, setScheduleStart] = useState('06:00');
  const [scheduleEnd, setScheduleEnd] = useState('24:00');
  const [nightUnlocked, setNightUnlocked] = useState(false);
  const [riskPercent, setRiskPercent] = useState(0);
  const [monthlyPrice, setMonthlyPrice] = useState(1000);
  const [agentBalance, setAgentBalance] = useState(0);
  const [totalBotsInPool, setTotalBotsInPool] = useState(0);
  const [managerAccounts, setManagerAccounts] = useState<ManagerAccount[]>([]);
  const [pendingRequest, setPendingRequest] = useState<any | null>(null);

  // Stake configs (all 4 stakes default ON when Pro active)
  const [stakeConfigs, setStakeConfigs] = useState<StakeConfigs>({
    stake_1: { min: 4, max: 15, enabled: true },
    stake_2: { min: 3, max: 9, enabled: true },
    stake_3: { min: 2, max: 5, enabled: true },
    stake_4: { min: 2, max: 4, enabled: true },
  });

  // Waiter Player states (All stakes default OFF, backed by Agent Balance)
  const [waiterEnabled, setWaiterEnabled] = useState(false);
  const [waiterStakeConfigs, setWaiterStakeConfigs] = useState<WaiterStakeConfigs>({
    stake_1: { min: 1, max: 2, enabled: false },
    stake_2: { min: 1, max: 2, enabled: false },
    stake_3: { min: 1, max: 2, enabled: false },
    stake_4: { min: 1, max: 2, enabled: false },
  });
  const [waiterModalConfirmTier, setWaiterModalConfirmTier] = useState<keyof WaiterStakeConfigs | null>(null);

  // Action states
  const [saving, setSaving] = useState(false);
  const [upgrading, setUpgrading] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedAccount, setCopiedAccount] = useState<string | null>(null);

  // Transfer Proof submission state
  const [selectedAccId, setSelectedAccId] = useState<string>('');
  const [proofAmount, setProofAmount] = useState<string>('1000');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofPreview, setProofPreview] = useState<string | null>(null);
  const [submittingProof, setSubmittingProof] = useState(false);

  // Pool browsing & editing state
  const [botSearch, setBotSearch] = useState('');
  const [botList, setBotList] = useState<any[]>([]);
  const [botPage, setBotPage] = useState(1);
  const [totalBotPages, setTotalBotPages] = useState(1);
  const [loadingPool, setLoadingPool] = useState(false);
  const [editingBot, setEditingBot] = useState<any | null>(null);
  const [editBotName, setEditBotName] = useState('');
  const [savingBotName, setSavingBotName] = useState(false);
  const [showAddBotModal, setShowAddBotModal] = useState(false);
  const [newBotName, setNewBotName] = useState('');
  const [addingBot, setAddingBot] = useState(false);

  const triggerHaptic = (type: 'light' | 'medium' | 'heavy' = 'light') => {
    try {
      if (WebApp?.HapticFeedback) {
        WebApp.HapticFeedback.impactOccurred(type);
      }
    } catch {}
  };

  const fetchStatus = async () => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const initData = WebApp?.initData || '';
      const res = await fetch(`${API}/system-players/status?roomId=${roomId}`, {
        headers: {
          'x-telegram-init-data': initData,
          'Content-Type': 'application/json',
        },
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to load system player status');
      }

      const data = await res.json();
      setEnabled(Boolean(data.enabled));
      setWaiterEnabled(Boolean(data.waiter_enabled));
      setIsProActive(Boolean(data.is_pro_active));
      setDaysRemaining(Number(data.days_remaining || 0));
      setProExpiresAt(data.pro_expires_at);
      setNightUnlocked(Boolean(data.night_unlocked));
      const rawStart = data.schedule_start || '06:00';
      const rawEnd = data.schedule_end || '24:00';
      let parsedStart = rawStart.includes(':') ? `${rawStart.split(':')[0].padStart(2, '0')}:00` : '06:00';
      if (!data.night_unlocked && parsedStart < '06:00') {
        parsedStart = '06:00';
      }
      setScheduleStart(parsedStart);
      setScheduleEnd(normalizeScheduleEndClient(rawEnd));
      setRiskPercent(Number(data.risk_percent ?? 0));
      setMonthlyPrice(Number(data.monthly_price ?? 1000));
      setAgentBalance(Number(data.agent_balance || 0));
      setTotalBotsInPool(Number(data.total_bots_in_pool || 0));
      setManagerAccounts(data.manager_accounts || []);
      setPendingRequest(data.pending_request || null);

      if (data.manager_accounts && data.manager_accounts.length > 0) {
        setSelectedAccId(data.manager_accounts[0].id);
      }

      if (data.stake_configs) {
        setStakeConfigs({
          stake_1: { min: 4, max: 15, enabled: true, ...data.stake_configs.stake_1 },
          stake_2: { min: 3, max: 9, enabled: true, ...data.stake_configs.stake_2 },
          stake_3: { min: 2, max: 5, enabled: true, ...data.stake_configs.stake_3 },
          stake_4: { min: 2, max: 4, enabled: true, ...data.stake_configs.stake_4 },
        });
      }

      if (data.waiter_stake_configs) {
        setWaiterStakeConfigs({
          stake_1: { min: 1, max: 2, enabled: false, ...data.waiter_stake_configs.stake_1 },
          stake_2: { min: 1, max: 2, enabled: false, ...data.waiter_stake_configs.stake_2 },
          stake_3: { min: 1, max: 2, enabled: false, ...data.waiter_stake_configs.stake_3 },
          stake_4: { min: 1, max: 2, enabled: false, ...data.waiter_stake_configs.stake_4 },
        });
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Error loading status');
    } finally {
      setLoading(false);
    }
  };

  const fetchPool = async (page = 1, search = '') => {
    try {
      setLoadingPool(true);
      const initData = WebApp?.initData || '';
      const res = await fetch(
        `${API}/system-players/pool?roomId=${roomId}&page=${page}&limit=25&search=${encodeURIComponent(search)}`,
        {
          headers: {
            'x-telegram-init-data': initData,
            'Content-Type': 'application/json',
          },
        }
      );

      if (res.ok) {
        const data = await res.json();
        setBotList(data.players || []);
        setBotPage(data.page || 1);
        setTotalBotPages(data.total_pages || 1);
        if (data.total !== undefined) {
          setTotalBotsInPool(data.total);
        }
      }
    } catch {
      /* ignore */
    } finally {
      setLoadingPool(false);
    }
  };

  useEffect(() => {
    fetchStatus();
  }, [roomId]);

  useEffect(() => {
    if (activeTab === 'pool') {
      fetchPool(botPage, botSearch);
    }
  }, [activeTab, botPage]);

  const handleCopy = (text: string, id: string) => {
    triggerHaptic('light');
    navigator.clipboard.writeText(text);
    setCopiedAccount(id);
    setTimeout(() => setCopiedAccount(null), 2500);
  };

  const requireProUpgrade = (actionName = 'activate System Players') => {
    triggerHaptic('heavy');
    setErrorMsg(`Pro Level 1 upgrade required to ${actionName}. Please upgrade your room first.`);
    setActiveTab('upgrade');
  };

  const handleSaveSettings = async () => {
    triggerHaptic('medium');
    const anyStakeOn = Object.values(stakeConfigs).some(c => c.enabled);
    const anyWaiterStakeOn = Object.values(waiterStakeConfigs).some(c => c.enabled);
    if (!isProActive && (enabled || waiterEnabled || anyStakeOn || anyWaiterStakeOn)) {
      requireProUpgrade('activate System Players or Waiter Players');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    const normalizedConfigs: StakeConfigs = {
      stake_1: {
        ...stakeConfigs.stake_1,
        min: Math.max(1, Number(stakeConfigs.stake_1?.min) || 1),
        max: Math.max(Math.max(1, Number(stakeConfigs.stake_1?.min) || 1), Number(stakeConfigs.stake_1?.max) || 1),
      },
      stake_2: {
        ...stakeConfigs.stake_2,
        min: Math.max(1, Number(stakeConfigs.stake_2?.min) || 1),
        max: Math.max(Math.max(1, Number(stakeConfigs.stake_2?.min) || 1), Number(stakeConfigs.stake_2?.max) || 1),
      },
      stake_3: {
        ...stakeConfigs.stake_3,
        min: Math.max(1, Number(stakeConfigs.stake_3?.min) || 1),
        max: Math.max(Math.max(1, Number(stakeConfigs.stake_3?.min) || 1), Number(stakeConfigs.stake_3?.max) || 1),
      },
      stake_4: {
        ...stakeConfigs.stake_4,
        min: Math.max(1, Number(stakeConfigs.stake_4?.min) || 1),
        max: Math.max(Math.max(1, Number(stakeConfigs.stake_4?.min) || 1), Number(stakeConfigs.stake_4?.max) || 1),
      },
    };
    setStakeConfigs(normalizedConfigs);

    try {
      const initData = WebApp?.initData || '';
      const res = await fetch(`${API}/system-players/settings`, {
        method: 'POST',
        headers: {
          'x-telegram-init-data': initData,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          roomId,
          enabled,
          schedule_start: scheduleStart,
          schedule_end: scheduleEnd,
          stake_configs: normalizedConfigs,
          risk_percent: riskPercent,
          waiter_enabled: waiterEnabled,
          waiter_stake_configs: waiterStakeConfigs,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save settings');
      }

      setSuccessMsg('Settings saved successfully!');
      setTimeout(() => setSuccessMsg(null), 3500);
      onSuccess?.();
    } catch (err: any) {
      setErrorMsg(err.message || 'Error saving settings');
    } finally {
      setSaving(false);
    }
  };

  const handleUpgradeBalance = async () => {
    triggerHaptic('heavy');
    setUpgrading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const initData = WebApp?.initData || '';
      const res = await fetch(`${API}/system-players/upgrade`, {
        method: 'POST',
        headers: {
          'x-telegram-init-data': initData,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          roomId,
          method: 'balance',
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Upgrade failed');
      }

      setIsProActive(true);
      setDaysRemaining(30);
      setProExpiresAt(data.pro_expires_at);
      setTotalBotsInPool(1000);
      if (data.new_balance !== undefined) {
        setAgentBalance(data.new_balance);
      }
      setSuccessMsg('🎉 Successfully upgraded to Pro Level 1 (30 days active)! 1,000 system players saved.');
      fetchPool(1, '');
      setTimeout(() => setSuccessMsg(null), 4000);
      onSuccess?.();
    } catch (err: any) {
      setErrorMsg(err.message || 'Upgrade failed');
    } finally {
      setUpgrading(false);
    }
  };

  const uploadScreenshot = async (file: File): Promise<string> => {
    const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
    const res = await fetch(`${API}/upload/presign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-telegram-init-data': initData },
      body: JSON.stringify({ filename: file.name, contentType: file.type }),
    });
    if (!res.ok) throw new Error('Could not get upload URL');
    const { uploadUrl, publicUrl } = await res.json();
    const uploadRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': file.type },
      body: file,
    });
    if (!uploadRes.ok) throw new Error('Screenshot upload failed. Please try again.');
    return publicUrl;
  };

  const handleSubmitProof = async () => {
    if (!proofFile) {
      setErrorMsg('Please select a payment screenshot');
      return;
    }
    const numAmt = parseFloat(proofAmount);
    if (isNaN(numAmt) || numAmt <= 0) {
      setErrorMsg('Please enter a valid amount');
      return;
    }

    triggerHaptic('heavy');
    setSubmittingProof(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const selectedAccount = managerAccounts.find((a) => a.id === selectedAccId) || managerAccounts[0];
      const screenshotUrl = await uploadScreenshot(proofFile);
      const initData = WebApp?.initData || '';

      const res = await fetch(`${API}/system-players/submit-proof`, {
        method: 'POST',
        headers: {
          'x-telegram-init-data': initData,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          roomId,
          manager_account_id: selectedAccount?.id,
          bank_type: selectedAccount?.bank_type || 'cbe',
          account_name: selectedAccount?.account_name || '',
          account_number: selectedAccount?.account_number || '',
          amount: numAmt,
          screenshot_url: screenshotUrl,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to submit proof');
      }

      setPendingRequest(data.request);
      setSuccessMsg('🎉 Upgrade proof submitted! Admin will verify and activate Pro Level 1.');
      setProofFile(null);
      setProofPreview(null);
      setTimeout(() => setSuccessMsg(null), 5000);
    } catch (err: any) {
      setErrorMsg(err.message || 'Submission failed');
    } finally {
      setSubmittingProof(false);
    }
  };

  const handleSaveBotName = async () => {
    if (!editingBot || !editBotName.trim()) return;
    triggerHaptic('medium');
    setSavingBotName(true);
    try {
      const initData = WebApp?.initData || '';
      const res = await fetch(`${API}/system-players/bot/${editingBot.id}`, {
        method: 'PUT',
        headers: {
          'x-telegram-init-data': initData,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          roomId,
          first_name: editBotName.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setBotList((prev) =>
          prev.map((b) => (b.id === editingBot.id ? { ...b, first_name: editBotName.trim() } : b))
        );
        setSuccessMsg(`Name updated to "${editBotName.trim()}"`);
        setEditingBot(null);
        setTimeout(() => setSuccessMsg(null), 2500);
      } else {
        setErrorMsg(data.error || 'Failed to update name');
      }
    } catch {
      setErrorMsg('Error updating bot name');
    } finally {
      setSavingBotName(false);
    }
  };

  const handleAddBot = async () => {
    if (!newBotName.trim()) return;
    triggerHaptic('medium');
    setAddingBot(true);
    try {
      const initData = WebApp?.initData || '';
      const res = await fetch(`${API}/system-players/add-bot`, {
        method: 'POST',
        headers: {
          'x-telegram-init-data': initData,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          roomId,
          first_name: newBotName.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setSuccessMsg(`Added bot "${newBotName.trim()}"`);
        setNewBotName('');
        setShowAddBotModal(false);
        fetchPool(1, botSearch);
        setTimeout(() => setSuccessMsg(null), 2500);
      } else {
        setErrorMsg(data.error || 'Failed to add bot');
      }
    } catch {
      setErrorMsg('Error adding bot');
    } finally {
      setAddingBot(false);
    }
  };

  const [reseedingPool, setReseedingPool] = useState(false);

  const handleReseedPool = async () => {
    if (!roomId) return;
    const confirmed = window.confirm(
      'Refresh 1,000 system player handles with unique creative symbols (@, $, %, emojis)? This will replace default handles with fresh non-repeated usernames.'
    );
    if (!confirmed) return;

    setReseedingPool(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const initData = WebApp?.initData || '';
      const res = await fetch(`${API}/system-players/reseed`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-telegram-init-data': initData,
        },
        body: JSON.stringify({ roomId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to reseed pool');
      setSuccessMsg('1,000 stylized creative handles (@, $, %, emojis) refreshed successfully!');
      setBotPage(1);
      fetchPool(1, '');
      fetchStatus();
    } catch (e: any) {
      setErrorMsg(e.message || 'Error refreshing pool');
    } finally {
      setReseedingPool(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col w-full h-full bg-slate-50 overflow-hidden animate-in fade-in duration-200">
      {/* ── MOBILE-FIRST FULLSCREEN HEADER (Clean Light Theme - No Dark Colors) ── */}
      <div className="bg-white text-slate-900 px-4 pt-4 pb-3 flex items-center justify-between border-b border-slate-200/80 shrink-0 shadow-2xs">
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-600 shadow-xs">
            <Bot size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-black text-sm tracking-wide text-slate-900">System Player (AI Bots)</h3>
              {isProActive ? (
                <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-emerald-500 text-white shadow-xs">
                  PRO LEVEL 1
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setActiveTab('upgrade');
                  }}
                  className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-amber-100 text-amber-800 border border-amber-300 hover:bg-amber-200 active:scale-95 transition-all cursor-pointer"
                >
                  Pro Needed →
                </button>
              )}
            </div>
            <p className="text-[10px] text-slate-500 font-bold">
              {roomName} • {isProActive ? `Active (${daysRemaining}d remaining)` : `${monthlyPrice.toLocaleString('en-US')} ETB / month`}
            </p>
          </div>
        </div>
        <div className="flex items-center space-x-2">
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 active:scale-90 transition-all border border-slate-200 shrink-0"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      {/* ── TOP TABS (Bright Clean Light Style - No Slate-900) ── */}
      <div className="flex items-center border-b border-slate-200 bg-slate-50/80 px-3 py-2 shrink-0 gap-1.5 shadow-2xs">
        <button
          onClick={() => { triggerHaptic('light'); setActiveTab('settings'); }}
          className={`flex-1 py-2 px-2.5 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
            activeTab === 'settings'
              ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-xs'
              : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200/80'
          }`}
        >
          <Sliders size={13} />
          <span>Settings</span>
        </button>
        <button
          onClick={() => { triggerHaptic('light'); setActiveTab('upgrade'); }}
          className={`flex-1 py-2 px-2.5 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
            activeTab === 'upgrade'
              ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-xs'
              : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200/80'
          }`}
        >
          <Zap size={13} className={activeTab === 'upgrade' ? 'text-white' : 'text-amber-500'} />
          <span>Pro & Pay</span>
        </button>
        <button
          onClick={() => { triggerHaptic('light'); setActiveTab('pool'); }}
          className={`flex-1 py-2 px-2.5 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
            activeTab === 'pool'
              ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-xs'
              : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200/80'
          }`}
        >
          {isProActive ? <Users size={13} /> : <Lock size={12} className="text-amber-600" />}
          <span>Pool ({isProActive ? (totalBotsInPool || 1000) : '0'})</span>
        </button>
      </div>

      {/* ── TOAST NOTIFICATIONS ── */}
      {errorMsg && (
        <div className="mx-4 mt-2.5 p-3 rounded-2xl bg-rose-50 border border-rose-200 flex items-center gap-2 text-rose-700 text-xs font-bold shrink-0 animate-in fade-in">
          <AlertCircle size={16} className="text-rose-500 shrink-0" />
          <span className="flex-1">{errorMsg}</span>
        </div>
      )}
      {successMsg && (
        <div className="mx-4 mt-2.5 p-3 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center gap-2 text-emerald-700 text-xs font-bold shrink-0 animate-in fade-in">
          <CheckCircle2 size={16} className="text-emerald-500 shrink-0" />
          <span className="flex-1">{successMsg}</span>
        </div>
      )}

      {/* ── SCROLLABLE BODY ── */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* ──────────────── TAB 1: SETTINGS ──────────────── */}
        {activeTab === 'settings' && (
          <div className="space-y-4 max-w-md mx-auto">
            {/* Pro Lock Notice if not upgraded */}
            {!isProActive && (
              <div className="p-3.5 rounded-2xl bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200 flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-sm mt-0.5">
                  <Zap size={16} />
                </div>
                <div className="flex-1">
                  <h4 className="text-xs font-black text-amber-900">Pro Level 1 Upgrade Required</h4>
                  <p className="text-[11px] text-amber-700 mt-0.5 leading-relaxed">
                    To activate System Players for this room, upgrade to <b>Pro Level 1</b> ({monthlyPrice.toLocaleString('en-US')} ETB/month).
                  </p>
                  <button
                    onClick={() => setActiveTab('upgrade')}
                    className="mt-2 px-3 py-1.5 rounded-xl bg-amber-500 text-white text-[11px] font-black shadow-xs hover:bg-amber-600 active:scale-95 transition-all"
                  >
                    Upgrade Now ({monthlyPrice.toLocaleString('en-US')} ETB) →
                  </button>
                </div>
              </div>
            )}

            {/* Master ON/OFF Switch */}
            <div className="p-4 rounded-2xl bg-white border border-slate-200/80 flex items-center justify-between shadow-xs">
              <div>
                <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                  <Bot size={15} className="text-indigo-600" />
                  <span>System Players Master Switch</span>
                </h4>
                <p className="text-[10px] text-slate-400 font-bold mt-0.5">
                  Default is OFF. Turn ON to activate Ethiopian bots.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium');
                  if (!isProActive) {
                    requireProUpgrade('activate System Players');
                    return;
                  }
                  setEnabled(!enabled);
                }}
                className={`relative inline-flex h-7 w-13 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                  !isProActive ? 'bg-slate-300' : enabled ? 'bg-emerald-500' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                    enabled && isProActive ? 'translate-x-6' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* 24h Schedule */}
            <div className="p-4 rounded-2xl bg-white border border-slate-200/80 space-y-3 shadow-xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Clock size={15} className="text-indigo-600" />
                  <h4 className="text-xs font-black text-slate-800">Operating Schedule (Default: 06:00 – 24:00)</h4>
                </div>
                <span className="text-[10px] text-slate-400 font-bold">Ethiopia Time (UTC+3)</span>
              </div>
              <p className="text-[10px] text-slate-500 font-medium leading-relaxed">
                Default ends at <b>24:00</b>. You can extend after midnight by <b>+1h, +2h...</b> (up to +5h / 05:00 AM) if bots are needed late.
              </p>

              {/* Night Rest / Extension Status Indicator */}
              {(() => {
                const extraHours = getScheduleExtraHours(scheduleEnd);
                return (
                  <div className="p-2.5 rounded-xl bg-indigo-50/70 border border-indigo-200/60 text-[10.5px] text-indigo-950 font-medium flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span>🌙</span>
                      {extraHours > 0 ? (
                        <span>
                          <b>Extended Close (+{extraHours}h):</b> Active until <b>0{extraHours}:00 AM</b> past 24:00, then rests until 06:00.
                        </span>
                      ) : (
                        <span>
                          <b>Night Rest (00:00 – 05:59):</b> System players are <b>OFF</b> unless extended past 24:00.
                        </span>
                      )}
                    </div>
                    {nightUnlocked ? (
                      <span className="text-[9px] bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded-full font-black shrink-0">
                        Admin Unlocked ✓
                      </span>
                    ) : (
                      <span className="text-[9px] bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded-full font-bold shrink-0">
                        Admin Protected
                      </span>
                    )}
                  </div>
                );
              })()}

              {/* 24-Hour Format Selectors */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <span className="text-[9px] font-black text-slate-500 uppercase tracking-wider block mb-1">
                    Start Time (Min: 06:00)
                  </span>
                  <select
                    value={scheduleStart}
                    onChange={(e) => setScheduleStart(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-black text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-400 cursor-pointer"
                  >
                    {Array.from({ length: 24 }).map((_, h) => {
                      const val = `${h.toString().padStart(2, '0')}:00`;
                      const isNight = h < 6;
                      if (isNight && !nightUnlocked) {
                        return (
                          <option key={val} value={val} disabled>
                            {val} 🔒 (Night Rest - Admin Unlock Required)
                          </option>
                        );
                      }
                      return (
                        <option key={val} value={val}>
                          {val} {h === 6 ? '(06:00 Default Start)' : h === 12 ? '(12:00 Noon)' : isNight ? '(Admin Unlocked)' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <span className="text-[9px] font-black text-slate-500 uppercase tracking-wider block mb-1">
                    End Time (Default: 24:00)
                  </span>
                  <select
                    value={scheduleEnd}
                    onChange={(e) => setScheduleEnd(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-black text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-400 cursor-pointer"
                  >
                    <option value="24:00">24:00 (Default Midnight)</option>
                    {[1, 2, 3, 4, 5].map((extra) => {
                      const val = `${24 + extra}:00`;
                      return (
                        <option key={val} value={val}>
                          +{extra}h → 0{extra}:00 AM (24:00 +{extra}h)
                        </option>
                      );
                    })}
                    {Array.from({ length: 18 }).map((_, i) => {
                      const h = i + 6; // from 06:00 to 23:00
                      const val = `${h.toString().padStart(2, '0')}:00`;
                      return (
                        <option key={val} value={val}>
                          {val} {h === 12 ? '(12:00 Noon)' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>

              {/* Extend Past 24:00 (+1h, +2h...) Controls */}
              {(() => {
                const extraHours = getScheduleExtraHours(scheduleEnd);
                return (
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-black text-slate-700 block">
                          Extend After 24:00 (Midnight)
                        </span>
                        <span className="text-[9.5px] font-semibold text-slate-500">
                          Active window: <b className="text-indigo-700">{scheduleStart} → {formatScheduleEndLabel(scheduleEnd)}</b>
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={extraHours <= 0}
                          onClick={() => {
                            triggerHaptic('light');
                            const next = Math.max(0, extraHours - 1);
                            setScheduleEnd(`${24 + next}:00`);
                          }}
                          className="w-7 h-7 rounded-lg bg-white border border-slate-300 text-xs font-black text-slate-700 disabled:opacity-40 active:scale-95 transition-all cursor-pointer"
                        >
                          -1
                        </button>
                        <span className="min-w-[44px] text-center text-[11px] font-black text-indigo-700">
                          {extraHours > 0 ? `+${extraHours}h` : '24:00'}
                        </span>
                        <button
                          type="button"
                          disabled={extraHours >= 5}
                          onClick={() => {
                            triggerHaptic('light');
                            const next = Math.min(5, extraHours + 1);
                            setScheduleEnd(`${24 + next}:00`);
                          }}
                          className="w-7 h-7 rounded-lg bg-indigo-600 text-white text-xs font-black disabled:opacity-40 active:scale-95 transition-all cursor-pointer"
                        >
                          +1
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 flex-wrap">
                      {SCHEDULE_EXTENSION_HOURS.map((extra) => {
                        const targetVal = `${24 + extra}:00`;
                        const isSelected = scheduleEnd === targetVal;
                        return (
                          <button
                            key={targetVal}
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              setScheduleEnd(targetVal);
                            }}
                            className={`px-2 py-1 rounded-lg text-[10px] font-black border transition-all cursor-pointer active:scale-95 ${
                              isSelected
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50'
                            }`}
                          >
                            {extra === 0 ? '24:00 (Default)' : `+${extra}h (0${extra}:00)`}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* Schedule Presets */}
              <div className="flex items-center gap-1.5 flex-wrap pt-1">
                <button
                  type="button"
                  onClick={() => { triggerHaptic('light'); setScheduleStart('06:00'); setScheduleEnd('24:00'); }}
                  className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-[10px] font-black text-indigo-800 border border-indigo-200 active:scale-95 transition-all"
                >
                  ⚡ Standard (06:00 - 24:00)
                </button>
                <button
                  type="button"
                  onClick={() => { triggerHaptic('light'); setScheduleStart('08:00'); setScheduleEnd('23:00'); }}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[10px] font-black text-slate-700 active:scale-95 transition-all"
                >
                  ☀️ Daytime (08:00 - 23:00)
                </button>
                <button
                  type="button"
                  onClick={() => { triggerHaptic('light'); setScheduleStart('17:00'); setScheduleEnd('24:00'); }}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[10px] font-black text-slate-700 active:scale-95 transition-all"
                >
                  🌆 Evening Peak (17:00 - 24:00)
                </button>
              </div>
            </div>

            {/* Bot Targets by Stake */}
            <div className="p-4 rounded-2xl bg-white border border-slate-200/80 space-y-3 shadow-xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Users size={15} className="text-indigo-600" />
                  <h4 className="text-xs font-black text-slate-800">Target System Players by Stake</h4>
                </div>
                <span className="text-[10px] text-slate-400 font-bold">Min - Max Bots</span>
              </div>
              <p className="text-[10px] text-slate-500 font-medium">
                Configures how many bots randomly join waiting tables for each stake tier:
              </p>

              <div className="space-y-2.5">
                {[
                  { key: 'stake_1' as const, label: '1st Stake (Lowest)', defRange: '4 - 15' },
                  { key: 'stake_2' as const, label: '2nd Stake (Medium)', defRange: '3 - 9' },
                  { key: 'stake_3' as const, label: '3rd Stake (High)', defRange: '2 - 5' },
                  { key: 'stake_4' as const, label: '4th Stake (VIP)', defRange: '2 - 4' },
                ].map(({ key, label, defRange }) => {
                  const cfg = stakeConfigs[key];
                  const isEnabled = cfg.enabled !== false;
                  return (
                    <div
                      key={key}
                      className={`p-3 rounded-xl border transition-all ${
                        isEnabled
                          ? 'bg-slate-50 border-slate-200'
                          : 'bg-amber-50/50 border-amber-200'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <p className="text-xs font-black text-slate-800">{label}</p>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-black tracking-wide ${
                                isEnabled
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                  : 'bg-amber-100 text-amber-800 border border-amber-300'
                              }`}
                            >
                              {isEnabled ? 'ON • AUTO-BUSTLE' : 'OFF • WAITER MODE'}
                            </span>
                          </div>
                          <p className="text-[9px] text-slate-500 font-bold mt-0.5">
                            {isEnabled
                              ? `Auto-bustle active (default: ${defRange} bots)`
                              : 'Waiter Mode: 2-4 bots wait 10s if real player joins'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            if (!isProActive) {
                              requireProUpgrade('configure System Players');
                              return;
                            }
                            setStakeConfigs(prev => ({
                              ...prev,
                              [key]: { ...prev[key], enabled: !isEnabled }
                            }));
                          }}
                          className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                            isEnabled && isProActive
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                              : 'bg-slate-200 hover:bg-slate-300 text-slate-700'
                          }`}
                        >
                          {isEnabled && isProActive ? 'ON' : 'OFF'}
                        </button>
                      </div>

                      <div className="flex items-center justify-between pt-1 border-t border-slate-200/60">
                        <span className="text-[10px] text-slate-500 font-bold">
                          {isEnabled ? 'Bot target range:' : 'Custom range (when turned ON):'}
                        </span>
                        <div className="flex items-center space-x-1.5">
                          <input
                            type="number"
                            min="1"
                            max="100"
                            value={cfg.min === 0 ? '' : cfg.min}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const val = raw === '' ? 0 : Math.max(1, parseInt(raw) || 1);
                              setStakeConfigs(prev => ({
                                ...prev,
                                [key]: { ...prev[key], min: val }
                              }));
                            }}
                            onBlur={() => {
                              setStakeConfigs(prev => {
                                const current = prev[key];
                                const safeMin = Math.max(1, current.min || 1);
                                const safeMax = Math.max(safeMin, current.max || safeMin);
                                return {
                                  ...prev,
                                  [key]: { ...current, min: safeMin, max: safeMax }
                                };
                              });
                            }}
                            className="w-12 text-center py-1 bg-white border border-slate-200 rounded-lg text-xs font-black text-slate-800"
                          />
                          <span className="text-xs text-slate-400 font-bold">-</span>
                          <input
                            type="number"
                            min="1"
                            max="100"
                            value={cfg.max === 0 ? '' : cfg.max}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const val = raw === '' ? 0 : Math.max(1, parseInt(raw) || 1);
                              setStakeConfigs(prev => ({
                                ...prev,
                                [key]: { ...prev[key], max: val }
                              }));
                            }}
                            onBlur={() => {
                              setStakeConfigs(prev => {
                                const current = prev[key];
                                const safeMin = Math.max(1, current.min || 1);
                                const safeMax = Math.max(safeMin, current.max || safeMin);
                                return {
                                  ...prev,
                                  [key]: { ...current, min: safeMin, max: safeMax }
                                };
                              });
                            }}
                            className="w-12 text-center py-1 bg-white border border-slate-200 rounded-lg text-xs font-black text-slate-800"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Schedule Ramp-Up & Ramp-Down Information */}
              <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200/80 space-y-1.5">
                <div className="flex items-center gap-1.5 text-indigo-900">
                  <Bot size={15} />
                  <h4 className="text-xs font-black uppercase tracking-wide">Auto-Bustle Schedule Transitions</h4>
                </div>
                <ul className="text-[11px] text-indigo-950 font-medium leading-relaxed space-y-1">
                  <li>
                    • <b>Gradual Ramp-Up</b>: At 06:00 (or your configured start time), auto-bustle bots join smoothly starting from the minimum player count.
                  </li>
                  <li>
                    • <b>Gradual Ramp-Down</b>: Approaching 24:00 (or your configured end time), bots taper down to minimum, then 2 bots in the final 5 minutes, reaching 0 at end time without sudden drops.
                  </li>
                  <li>
                    • <b>Night Rest (00:00 – 05:59)</b>: System player auto-bustle is completely OFF during overnight hours. (Start times before 06:00 require Admin Unlock).
                  </li>
                  <li>
                    • <b>24/7 Waiter Bots</b>: Waiter bots operate 24 hours continuously without any schedule restriction whenever a real player joins!
                  </li>
                </ul>
              </div>
            </div>

            {/* Risk Policy (Default 0%) & Commission Rules Explanation */}
            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-300/60 space-y-2 shadow-xs">
              <div className="flex items-center gap-1.5 text-amber-800">
                <ShieldAlert size={16} />
                <h4 className="text-xs font-black uppercase tracking-wide">Financial Rules & Risk Policy</h4>
              </div>
              <ul className="text-[11px] text-slate-700 space-y-1.5 font-medium leading-relaxed">
                <li className="flex items-start gap-1.5">
                  <span className="text-amber-600 font-bold shrink-0">•</span>
                  <span>
                    <b>Default 0% Room Owner Risk</b>: Room owner risk is set to <b>0%</b> by default (no deduction from room owner balance when real users win).
                  </span>
                </li>
                <li className="flex items-start gap-1.5">
                  <span className="text-emerald-600 font-bold shrink-0">✓</span>
                  <span className="text-emerald-800">
                    <b>Zero Risk when Real Only</b>: If a game has <b>0 auto-bustle bots</b> (all real users), your risk is <b>0 ETB (no deduction)</b>!
                  </span>
                </li>
                <li className="flex items-start gap-1.5">
                  <span className="text-indigo-600 font-bold shrink-0">•</span>
                  <span>
                    <b>Real User Commission Only</b>: Room & agent commission is calculated strictly on real players' stakes (when &ge; 3 real users). System player stakes are 0% commission.
                  </span>
                </li>
                <li className="flex items-start gap-1.5">
                  <span className="text-purple-600 font-bold shrink-0">•</span>
                  <span>
                    <b>System Bot Wins</b>: Displays authentic Ethiopian name in celebration; their winnings increment in the pool profile; 0 ETB is deducted from your balance.
                  </span>
                </li>
              </ul>
            </div>

            {/* ──────── SECTION 2: WAITER PLAYERS (AGENT BALANCE BACKED) ──────── */}
            <div className="p-4 rounded-2xl bg-white border border-amber-300/80 space-y-3 shadow-xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
                    <Bot size={18} />
                  </div>
                  <div>
                    <h4 className="text-xs font-black text-slate-800">Waiter Players (Agent-Backed)</h4>
                    <p className="text-[9px] text-amber-700 font-bold">Default: OFF for all stakes • 1 cartela each</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    if (!isProActive) {
                      requireProUpgrade('activate Waiter Players');
                      return;
                    }
                    setWaiterEnabled(!waiterEnabled);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all ${
                    waiterEnabled && isProActive
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                  }`}
                >
                  {waiterEnabled && isProActive ? 'WAITER ON' : 'WAITER OFF'}
                </button>
              </div>

              {/* Informational Callout */}
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200/90 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-amber-900 flex items-center gap-1">
                    <ShieldAlert size={12} className="text-amber-600" />
                    Agent Balance Integration
                  </span>
                  <span className="text-[10px] font-black text-emerald-800 bg-emerald-100/90 px-2 py-0.5 rounded-md border border-emerald-300">
                    Your Balance: {agentBalance} ETB
                  </span>
                </div>
                <ul className="text-[10px] text-amber-950 font-medium leading-relaxed space-y-1">
                  <li>
                    • <b>When Joining</b>: Each waiter bot buys <b>1 cartela</b>, deducted directly from your <b>Agent Balance</b>.
                  </li>
                  <li>
                    • <b>When Winning</b>: The <b>entire Derash pot won is added directly to your Agent Balance</b>!
                  </li>
                  <li>
                    • <b>When Real Customer Wins</b>: Your ticket stake forms part of the pot won by the real customer (0% extra risk).
                  </li>
                  <li>
                    • <b>Pool Player Names</b>: Random authentic Ethiopian names from your room's 1,000 pool are displayed.
                  </li>
                  <li>
                    • <b>When Cancelled</b>: Ticket cost is 100% refunded back to your Agent Balance.
                  </li>
                </ul>
              </div>

              {/* 4 Stakes for Waiter Players */}
              <div className="space-y-2.5">
                {[
                  { key: 'stake_1' as const, label: '1st Stake (Lowest)' },
                  { key: 'stake_2' as const, label: '2nd Stake (Medium)' },
                  { key: 'stake_3' as const, label: '3rd Stake (High)' },
                  { key: 'stake_4' as const, label: '4th Stake (VIP)' },
                ].map(({ key, label }) => {
                  const cfg = waiterStakeConfigs[key];
                  const isEnabled = Boolean(cfg.enabled);
                  return (
                    <div
                      key={key}
                      className={`p-3 rounded-xl border transition-all ${
                        isEnabled
                          ? 'bg-amber-500/10 border-amber-300'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <p className="text-xs font-black text-slate-800">{label}</p>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-black tracking-wide ${
                                isEnabled
                                  ? 'bg-amber-500 text-white'
                                  : 'bg-slate-200 text-slate-600'
                              }`}
                            >
                              {isEnabled ? 'ACTIVE (WAITER ON)' : 'OFF (DEFAULT)'}
                            </span>
                          </div>
                          <p className="text-[9px] text-slate-500 font-bold mt-0.5">
                            {isEnabled
                              ? '1-2 waiter bots join after 10s if real user buys (1 cartela each)'
                              : 'Waiter Player OFF on this stake'}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            if (!isProActive) {
                              requireProUpgrade('activate Waiter Players');
                              return;
                            }
                            if (!isEnabled) {
                              // Trigger notification & confirmation modal
                              setWaiterModalConfirmTier(key);
                            } else {
                              setWaiterStakeConfigs(prev => ({
                                ...prev,
                                [key]: { ...prev[key], enabled: false }
                              }));
                            }
                          }}
                          className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                            isEnabled && isProActive
                              ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-xs'
                              : 'bg-slate-200 hover:bg-slate-300 text-slate-700'
                          }`}
                        >
                          {isEnabled && isProActive ? 'ON' : 'OFF'}
                        </button>
                      </div>

                      <div className="flex items-center justify-between pt-1 border-t border-slate-200/60">
                        <span className="text-[10px] text-slate-500 font-bold">
                          Waiter bots range (default: 1 - 2 bots):
                        </span>
                        <div className="flex items-center space-x-1.5">
                          <input
                            type="number"
                            min="1"
                            max="50"
                            value={cfg.min === 0 ? '' : cfg.min}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const val = raw === '' ? 0 : Math.max(1, parseInt(raw) || 1);
                              setWaiterStakeConfigs(prev => ({
                                ...prev,
                                [key]: { ...prev[key], min: val }
                              }));
                            }}
                            onBlur={() => {
                              setWaiterStakeConfigs(prev => {
                                const current = prev[key];
                                const safeMin = Math.max(1, current.min || 1);
                                const safeMax = Math.max(safeMin, current.max || safeMin);
                                return {
                                  ...prev,
                                  [key]: { ...current, min: safeMin, max: safeMax }
                                };
                              });
                            }}
                            className="w-12 text-center py-1 bg-white border border-slate-200 rounded-lg text-xs font-black text-slate-800"
                          />
                          <span className="text-xs text-slate-400 font-bold">-</span>
                          <input
                            type="number"
                            min="1"
                            max="50"
                            value={cfg.max === 0 ? '' : cfg.max}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const val = raw === '' ? 0 : Math.max(1, parseInt(raw) || 1);
                              setWaiterStakeConfigs(prev => ({
                                ...prev,
                                [key]: { ...prev[key], max: val }
                              }));
                            }}
                            onBlur={() => {
                              setWaiterStakeConfigs(prev => {
                                const current = prev[key];
                                const safeMin = Math.max(1, current.min || 1);
                                const safeMax = Math.max(safeMin, current.max || safeMin);
                                return {
                                  ...prev,
                                  [key]: { ...current, min: safeMin, max: safeMax }
                                };
                              });
                            }}
                            className="w-12 text-center py-1 bg-white border border-slate-200 rounded-lg text-xs font-black text-slate-800"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Save button */}
            <button
              type="button"
              disabled={saving || (!isProActive && enabled)}
              onClick={handleSaveSettings}
              className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-700 hover:to-indigo-800 text-white font-black text-xs tracking-wider uppercase shadow-lg shadow-indigo-600/20 active:scale-[0.98] transition-all disabled:opacity-50"
            >
              {saving ? 'Saving Settings...' : 'Save Settings'}
            </button>
          </div>
        )}

        {/* ──────────────── TAB 2: PRO UPGRADE & PAYMENT ──────────────── */}
        {activeTab === 'upgrade' && (
          <div className="space-y-4 max-w-md mx-auto">
            {/* Pro Status Card (Clean Warm Amber Gold Gradient - No Dark Slate) */}
            <div className="p-4 rounded-2xl bg-gradient-to-br from-amber-500 via-amber-600 to-orange-500 text-white shadow-md relative overflow-hidden">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[10px] uppercase font-black tracking-wider text-amber-100">
                    Monthly Room Subscription
                  </span>
                  <h3 className="text-lg font-black text-white mt-0.5">PRO Level 1</h3>
                  <p className="text-xs text-amber-100/90 mt-1 font-medium">
                    Enables 24/7 AI System Players & automated table bustling.
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-2xl font-black text-white">{monthlyPrice}</p>
                  <p className="text-[10px] text-amber-100 font-bold">ETB / Month</p>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-white/20 flex items-center justify-between text-xs font-bold">
                <span>Current Status:</span>
                {isProActive ? (
                  <span className="bg-white/20 px-2 py-0.5 rounded-full text-white flex items-center gap-1 font-black shadow-2xs">
                    <CheckCircle2 size={13} /> ACTIVE ({daysRemaining} days remaining)
                  </span>
                ) : (
                  <span className="bg-white/20 px-2 py-0.5 rounded-full text-white flex items-center gap-1 font-black shadow-2xs">
                    <AlertCircle size={13} /> EXPIRED / NOT UPGRADED
                  </span>
                )}
              </div>
            </div>

            {/* Pending Request Banner if any */}
            {pendingRequest && (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 space-y-1.5 shadow-xs">
                <div className="flex items-center gap-2">
                  <Clock size={16} className="text-amber-600 animate-spin" />
                  <h4 className="text-xs font-black">Upgrade Request Pending Review</h4>
                </div>
                <p className="text-[11px] leading-relaxed">
                  You submitted <b>{pendingRequest.amount} ETB</b> via <b>{pendingRequest.bank_type?.toUpperCase()}</b>. Management is verifying your payment screenshot and will activate Pro Level 1 shortly!
                </p>
              </div>
            )}

            {/* Option 1: Pay with Agent Balance */}
            <div className="p-4 rounded-2xl bg-white border border-slate-200/80 space-y-3 shadow-xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
                    <DollarSign size={16} />
                  </div>
                  <div>
                    <h4 className="text-xs font-black text-slate-800">1-Click Instant Upgrade</h4>
                    <p className="text-[10px] text-slate-400 font-bold">Pay directly using your Agent Balance</p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-xs font-black text-slate-800">{agentBalance} ETB</p>
                  <p className="text-[9px] text-slate-400 font-bold">Your Balance</p>
                </div>
              </div>

              <button
                type="button"
                disabled={upgrading || agentBalance < monthlyPrice}
                onClick={handleUpgradeBalance}
                className={`w-full py-3 rounded-xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 ${
                  agentBalance >= monthlyPrice
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-md shadow-emerald-600/20 active:scale-95'
                    : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                }`}
              >
                <Zap size={14} />
                <span>
                  {upgrading
                    ? 'Activating Pro...'
                    : agentBalance >= monthlyPrice
                    ? `Upgrade with Balance (-${monthlyPrice} ETB)`
                    : `Insufficient Balance (Need ${monthlyPrice} ETB)`}
                </span>
              </button>
            </div>

            {/* Option 2: Pay via Official Manager Accounts (Financial Audit) */}
            <div className="p-4 rounded-2xl bg-white border border-slate-200/80 space-y-3.5 shadow-xs">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold">
                  <Building2 size={16} />
                </div>
                <div>
                  <h4 className="text-xs font-black text-slate-800">Official Manager Receiving Accounts</h4>
                  <p className="text-[10px] text-slate-400 font-bold">From platform Financial Audit section</p>
                </div>
              </div>

              <p className="text-[10px] text-slate-500 font-medium leading-relaxed">
                Copy an official account below, transfer <b>{monthlyPrice} ETB</b>, and submit your receipt screenshot:
              </p>

              {managerAccounts.length === 0 ? (
                <div className="p-3 rounded-xl bg-slate-50 text-center text-xs text-slate-400 font-bold">
                  No manager accounts configured yet. Contact platform administrator.
                </div>
              ) : (
                <div className="space-y-2">
                  {managerAccounts.map((acc) => (
                    <div
                      key={acc.id}
                      onClick={() => setSelectedAccId(acc.id)}
                      className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                        selectedAccId === acc.id
                          ? 'bg-indigo-50/70 border-indigo-400 shadow-2xs'
                          : 'bg-slate-50 border-slate-200/60 hover:border-slate-300'
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[9px] uppercase px-1.5 py-0.5 rounded font-black bg-indigo-100 text-indigo-700">
                            {acc.bank_type}
                          </span>
                          <span className="text-xs font-black text-slate-800">{acc.account_name}</span>
                        </div>
                        <p className="text-xs font-mono font-black text-slate-700 mt-1 tracking-wider">
                          {acc.account_number}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCopy(acc.account_number, acc.id);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[10px] font-black text-slate-700 flex items-center gap-1 active:scale-95 transition-all shadow-2xs"
                      >
                        {copiedAccount === acc.id ? (
                          <>
                            <Check size={12} className="text-emerald-500" />
                            <span className="text-emerald-600">Copied!</span>
                          </>
                        ) : (
                          <>
                            <Copy size={12} />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Transfer Proof Submission Form */}
              <div className="pt-3 border-t border-slate-100 space-y-3">
                <h5 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                  <UploadCloud size={15} className="text-indigo-600" />
                  <span>Submit Payment Receipt / Screenshot</span>
                </h5>

                <div>
                  <label className="text-[10px] font-black text-slate-600 uppercase">Transfer Amount (ETB)</label>
                  <input
                    type="number"
                    value={proofAmount}
                    onChange={(e) => setProofAmount(e.target.value)}
                    className="w-full mt-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-black text-slate-800 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-black text-slate-600 uppercase">Payment Screenshot</label>
                  <div className="mt-1">
                    <input
                      type="file"
                      accept="image/*"
                      id="pro-screenshot-upload"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          setProofFile(file);
                          setProofPreview(URL.createObjectURL(file));
                        }
                      }}
                    />
                    {proofPreview ? (
                      <div className="relative rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 p-2 flex items-center justify-between">
                        <img
                          src={proofPreview}
                          alt="Proof preview"
                          className="w-16 h-16 object-cover rounded-xl"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setProofFile(null);
                            setProofPreview(null);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-rose-50 text-rose-600 font-bold text-xs hover:bg-rose-100"
                        >
                          Remove
                        </button>
                      </div>
                    ) : (
                      <label
                        htmlFor="pro-screenshot-upload"
                        className="flex flex-col items-center justify-center p-4 border-2 border-dashed border-slate-200 hover:border-indigo-400 rounded-2xl cursor-pointer bg-slate-50/50 hover:bg-slate-50 transition-all text-center"
                      >
                        <ImageIcon size={24} className="text-slate-400 mb-1" />
                        <span className="text-xs font-black text-indigo-600">Tap to upload receipt image</span>
                        <span className="text-[10px] text-slate-400 font-medium mt-0.5">PNG, JPG, JPEG</span>
                      </label>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={submittingProof || !proofFile}
                  onClick={handleSubmitProof}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-700 text-white font-black text-xs uppercase tracking-wider shadow-md shadow-indigo-600/20 active:scale-95 transition-all disabled:opacity-40"
                >
                  {submittingProof ? 'Uploading Receipt...' : 'Submit Receipt for Admin Review'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ──────────────── TAB 3: BOT POOL ──────────────── */}
        {activeTab === 'pool' && (
          <div className="space-y-3 max-w-md mx-auto">
            {!isProActive ? (
              <div className="p-6 rounded-3xl bg-gradient-to-b from-amber-50 to-orange-50 border border-amber-200 text-center space-y-3.5 shadow-xs">
                <div className="w-12 h-12 rounded-2xl bg-amber-500 text-white flex items-center justify-center mx-auto shadow-md">
                  <Lock size={22} />
                </div>
                <div>
                  <h4 className="font-black text-sm text-slate-800">1,000 System Players Pool (Locked)</h4>
                  <p className="text-[11px] font-bold text-slate-500 leading-relaxed max-w-xs mx-auto mt-1">
                    To keep database storage clean, system players are never saved until your room is upgraded to <b>Pro Level 1</b>.
                  </p>
                </div>
                <div className="p-3.5 rounded-2xl bg-white border border-amber-200/80 text-[11px] font-bold text-amber-950 text-left space-y-1.5 shadow-2xs">
                  <p className="flex items-center gap-1.5 font-black text-amber-800">
                    <Sparkles size={14} className="text-amber-600" /> Once Pro is Active:
                  </p>
                  <p className="text-slate-600">• 1,000 unique stylized handles (@, $, %, emojis) saved automatically</p>
                  <p className="text-slate-600">• 24/7 AI automated gameplay & waiter player auto-bustle</p>
                  <p className="text-slate-600">• Full pool management: rename handles, add custom bots, reset pool</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('medium');
                    setActiveTab('upgrade');
                  }}
                  className="w-full py-3 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 text-white font-black text-xs uppercase tracking-wider shadow-md hover:from-amber-600 hover:to-orange-600 active:scale-95 transition-all flex items-center justify-center gap-2"
                >
                  <Zap size={14} />
                  <span>Upgrade to Pro Level 1 ({monthlyPrice.toLocaleString('en-US')} ETB)</span>
                </button>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-black text-slate-800">1,000 System Players</h4>
                    <p className="text-[10px] text-slate-400 font-bold">
                      Unique handles with @, $, %, emojis • "{roomName}"
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={reseedingPool}
                      onClick={handleReseedPool}
                      className="px-2.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-black flex items-center gap-1 shadow-xs active:scale-95 disabled:opacity-50 transition-all"
                      title="Refresh all 1,000 bots with fresh unique creative handles"
                    >
                      <Sparkles size={12} className={reseedingPool ? 'animate-spin' : ''} />
                      <span>{reseedingPool ? 'Refreshing...' : 'Reset Handles'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNewBotName('');
                        setShowAddBotModal(true);
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-black flex items-center gap-1 shadow-xs active:scale-95"
                    >
                      <Plus size={12} />
                      <span>Add Bot</span>
                    </button>
                  </div>
                </div>

                {/* Search Bar */}
                <div className="relative">
                  <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search handle (e.g. @miki, Dani$, 💎Sara, %)..."
                    value={botSearch}
                    onChange={(e) => {
                      setBotSearch(e.target.value);
                      fetchPool(1, e.target.value);
                    }}
                    className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:border-amber-500 shadow-xs"
                  />
                </div>

                {/* Bot List */}
                {loadingPool ? (
                  <div className="py-16 text-center text-xs font-bold text-slate-400">Loading system player pool...</div>
                ) : botList.length === 0 ? (
                  <div className="py-16 text-center text-xs font-bold text-slate-400 space-y-2 bg-white rounded-2xl p-6 border border-slate-100">
                    <Bot size={28} className="mx-auto text-slate-300" />
                    <p>No system players found matching "{botSearch}".</p>
                    <button
                      type="button"
                      onClick={() => fetchPool(1, '')}
                      className="px-3 py-1.5 rounded-xl bg-amber-500 text-white text-xs font-black shadow-xs"
                    >
                      Clear Search
                    </button>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {botList.map((bot, index) => (
                      <div
                        key={bot.id}
                        className="p-3 rounded-2xl bg-white border border-slate-200/70 hover:border-amber-300 flex items-center justify-between text-xs shadow-2xs transition-all"
                      >
                        <div className="flex items-center space-x-2.5">
                          <div className="w-8 h-8 rounded-xl bg-slate-100 flex items-center justify-center text-[10px] font-black text-slate-600">
                            {index + 1 + (botPage - 1) * 25}
                          </div>
                          <div>
                            <div className="flex items-center gap-1.5">
                              <p className="font-black text-slate-900 text-xs tracking-wide">{bot.first_name}</p>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingBot(bot);
                                  setEditBotName(bot.first_name);
                                }}
                                className="p-1 rounded-md text-slate-400 hover:text-amber-600 hover:bg-amber-50 active:scale-90 transition-all"
                                title="Edit name"
                              >
                                <Edit2 size={11} />
                              </button>
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <p className="text-[9px] text-slate-400 font-bold">Verified System Player</p>
                              {bot.telegram_id && (
                                <span className="text-[9px] font-mono font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                                  ID: {bot.telegram_id}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="text-right">
                          <span className="font-black text-emerald-600">{bot.total_won || 0} ETB</span>
                          <p className="text-[8px] text-slate-400 uppercase font-bold">Won</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Pagination Controls */}
                {totalBotPages > 1 && (
                  <div className="flex items-center justify-between p-2 rounded-2xl bg-white border border-slate-200 text-xs font-bold text-slate-700 shadow-2xs">
                    <button
                      disabled={botPage <= 1}
                      onClick={() => setBotPage((p) => Math.max(1, p - 1))}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-black disabled:opacity-40 flex items-center gap-1"
                    >
                      <ChevronLeft size={14} />
                      <span>Prev</span>
                    </button>
                    <span className="text-[11px] font-black text-slate-500">
                      Page {botPage} of {totalBotPages} ({totalBotsInPool} total)
                    </span>
                    <button
                      disabled={botPage >= totalBotPages}
                      onClick={() => setBotPage((p) => Math.min(totalBotPages, p + 1))}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-black disabled:opacity-40 flex items-center gap-1"
                    >
                      <span>Next</span>
                      <ChevronRight size={14} />
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* ── EDIT BOT NAME MODAL ── */}
      {editingBot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/35 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-sm bg-white rounded-3xl p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-800">Edit System Player Handle</h3>
              <button
                onClick={() => setEditingBot(null)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 hover:bg-slate-200"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Customize the handle of this bot for <b>{roomName}</b> (use @, $, %, ., emojis):
            </p>
            <input
              type="text"
              value={editBotName}
              onChange={(e) => setEditBotName(e.target.value)}
              placeholder="e.g. @miki_21, 💎Sara, Dani$, Robel%..."
              className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:border-amber-500"
            />
            <div className="flex items-center gap-2">
              <button
                onClick={() => setEditingBot(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-100 font-black text-xs text-slate-600 hover:bg-slate-200"
              >
                Cancel
              </button>
              <button
                disabled={savingBotName || !editBotName.trim()}
                onClick={handleSaveBotName}
                className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 text-white font-black text-xs shadow-xs hover:from-amber-600 active:scale-95 transition-all"
              >
                {savingBotName ? 'Saving...' : 'Save Handle'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── ADD NEW BOT MODAL ── */}
      {showAddBotModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/35 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-sm bg-white rounded-3xl p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-800">Add New System Player</h3>
              <button
                onClick={() => setShowAddBotModal(false)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 hover:bg-slate-200"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Enter a handle with @, $, %, ., or emojis to add to <b>{roomName}</b>'s pool:
            </p>
            <input
              type="text"
              value={newBotName}
              onChange={(e) => setNewBotName(e.target.value)}
              placeholder="e.g. @dani_07, ★Robel★, Alex$..."
              className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:border-amber-500"
            />
            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowAddBotModal(false)}
                className="flex-1 py-2.5 rounded-xl bg-slate-100 font-black text-xs text-slate-600 hover:bg-slate-200"
              >
                Cancel
              </button>
              <button
                disabled={addingBot || !newBotName.trim()}
                onClick={handleAddBot}
                className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 text-white font-black text-xs shadow-xs hover:from-amber-600 active:scale-95 transition-all"
              >
                {addingBot ? 'Adding...' : 'Add to Pool'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ── WAITER ACTIVATION CONFIRMATION MODAL ── */}
      {waiterModalConfirmTier && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 space-y-4 shadow-2xl border border-amber-300 relative">
            <div className="flex items-center gap-2 text-amber-700">
              <ShieldAlert size={22} className="text-amber-600" />
              <h3 className="text-base font-black uppercase tracking-tight">Enable Waiter Player</h3>
            </div>

            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200/80 space-y-2 text-xs text-slate-800">
              <p className="font-bold text-amber-950">
                Please confirm balance integration for <b>{waiterModalConfirmTier.replace('_', ' ').toUpperCase()}</b>:
              </p>
              <ul className="space-y-1.5 text-[11px] text-slate-700 leading-relaxed">
                <li className="flex items-start gap-1.5">
                  <span className="text-amber-600 font-black">•</span>
                  <span><b>Deducted from Agent Balance</b>: Each waiter bot buys 1 cartela using your Agent Balance (Current: <b>{agentBalance} ETB</b>).</span>
                </li>
                <li className="flex items-start gap-1.5">
                  <span className="text-emerald-600 font-black">✓</span>
                  <span className="text-emerald-900"><b>Winnings Credited to Balance</b>: If the waiter bot wins, the entire Derash pot is credited directly back to your balance!</span>
                </li>
                <li className="flex items-start gap-1.5">
                  <span className="text-indigo-600 font-black">•</span>
                  <span><b>Real Customer Games</b>: If a real customer wins, your stake remains in the winning pot (0% risk).</span>
                </li>
                <li className="flex items-start gap-1.5">
                  <span className="text-purple-600 font-black">•</span>
                  <span><b>Authentic Names</b>: Waiter bots display random Ethiopian nicknames from your 1,000 pool.</span>
                </li>
              </ul>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setWaiterModalConfirmTier(null);
                }}
                className="w-full py-2.5 rounded-xl border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-xs uppercase"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('heavy');
                  if (!isProActive) {
                    setWaiterModalConfirmTier(null);
                    requireProUpgrade('activate Waiter Players');
                    return;
                  }
                  const tier = waiterModalConfirmTier;
                  setWaiterStakeConfigs(prev => ({
                    ...prev,
                    [tier]: { ...prev[tier], enabled: true }
                  }));
                  setWaiterEnabled(true);
                  setWaiterModalConfirmTier(null);
                }}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white font-black text-xs uppercase shadow-md shadow-amber-500/20 active:scale-95 transition-all"
              >
                I Understand & Enable
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
