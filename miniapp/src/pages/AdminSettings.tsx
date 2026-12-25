import { useState, useEffect } from 'react';
import { ArrowLeft, Settings, Save, Gift, Users, Headphones, Megaphone, CheckCircle2, AlertCircle, Phone, PhoneCall, CalendarDays, ToggleLeft, ToggleRight, KeyRound, Copy, Check, Eye, EyeOff, ShieldCheck, LogOut, Smartphone, Trash2, Clock, Lock } from 'lucide-react';
import { Link } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import { useGameStore } from '../store/gameStore';
import { getAuthHeaders } from '../lib/api';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface SettingField {
  key: string;
  label: string;
  icon: React.ReactNode;
  type: 'number' | 'text' | 'textarea';
  unit?: string;
  color: string;
  bg: string;
  defaultValue: string | number;
}

const SETTING_FIELDS: SettingField[] = [
  { key: 'welcome_bonus_amount', label: 'Welcome / Signup Bonus', icon: <Gift size={16} />, type: 'number', unit: 'ETB', color: 'text-amber-600', bg: 'bg-amber-50', defaultValue: 0 },
  { key: 'first_deposit_bonus_pct', label: '1st Deposit Bonus', icon: <Gift size={16} />, type: 'number', unit: '%', color: 'text-emerald-600', bg: 'bg-emerald-50', defaultValue: 7 },
  { key: 'second_deposit_bonus_pct', label: '2nd Deposit Bonus', icon: <Gift size={16} />, type: 'number', unit: '%', color: 'text-blue-600', bg: 'bg-blue-50', defaultValue: 3 },
  { key: 'invitation_reward_pct', label: 'Invite Reward', icon: <Users size={16} />, type: 'number', unit: '%', color: 'text-violet-600', bg: 'bg-violet-50', defaultValue: 10 },
  { key: 'support_username', label: 'Support Team User', icon: <Headphones size={16} />, type: 'text', color: 'text-orange-600', bg: 'bg-orange-50', defaultValue: 'hdasebingo_admin' },
  { key: 'support_phone_eth', label: 'Ethiopia Support Phone', icon: <Phone size={16} />, type: 'text', color: 'text-green-700', bg: 'bg-green-50', defaultValue: '+251996598686' },
  { key: 'channel_link', label: 'Official Group Link', icon: <Users size={16} />, type: 'text', color: 'text-indigo-600', bg: 'bg-indigo-50', defaultValue: 'https://t.me/HdasebingoG' },
  { key: 'announcement_message', label: 'Announcement Message', icon: <Megaphone size={16} />, type: 'textarea', color: 'text-fuchsia-600', bg: 'bg-fuchsia-50', defaultValue: '' },
  { key: 'announcement_max_views', label: 'Popup Max Views', icon: <Users size={16} />, type: 'number', color: 'text-pink-600', bg: 'bg-pink-50', defaultValue: 2 },
  { key: 'rules_popup_max_views', label: 'Rules Popup Max Views (0 = Off)', icon: <ShieldCheck size={16} />, type: 'number', unit: 'times', color: 'text-amber-600', bg: 'bg-amber-50', defaultValue: 2 },
];

export default function AdminSettings() {
  const { user, fetchUser, logoutPwa, setStaffSecurityModalOpen, lockStaffScreen } = useGameStore();
  const [values, setValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // ── Admin PWA Account & Password state ─────────────────────────────────────
  const [copiedId, setCopiedId] = useState(false);
  const [currPass, setCurrPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [showNewPass, setShowNewPass] = useState(false);
  const [passLoading, setPassLoading] = useState(false);
  const [passError, setPassError] = useState<string | null>(null);
  const [passSuccess, setPassSuccess] = useState<string | null>(null);
  const [pwaDevice, setPwaDevice] = useState<{
    bound: boolean;
    device_name: string | null;
    device_id_masked: string | null;
    bound_at: string | null;
    session_active: boolean;
    session_expires_at: number | null;
    remaining_ms: number;
  } | null>(null);
  const [revokingDevice, setRevokingDevice] = useState(false);

  // ── Weekend Bonus state ────────────────────────────────────────────────────
  const [wkEnabled, setWkEnabled] = useState(false);
  const [wkDays, setWkDays]       = useState<number[]>([0, 6]); // 0=Sun,6=Sat
  const [wkPct, setWkPct]         = useState('10');
  const [savingWk, setSavingWk]   = useState(false);

  // ── Onboarding Popup (Phone & Join Group) state ──────────────────────────
  const [onbEnabled, setOnbEnabled] = useState(true);
  const [onbTitle, setOnbTitle] = useState('Welcome to Hdase Bingo');
  const [onbMsg, setOnbMsg] = useState(
    'Enter your phone number for instant support & account safety, and join our official Telegram group for live winner proofs and bonus drops!'
  );
  const [savingOnb, setSavingOnb] = useState(false);

  const getHeaders = () => getAuthHeaders(true);

  const isInsideTelegram =
    typeof WebApp !== 'undefined' && Boolean(WebApp.initData && WebApp.initData.trim() !== '');
  const hasPasswordSet = Boolean(user?.password_hash);
  const needsCurrentPass = !isInsideTelegram && hasPasswordSet;

  const showToast = (type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 3000);
  };

  const fetchSettings = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/admin/settings`, { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        const map: Record<string, string> = {};
        (data.settings || []).forEach((s: any) => { map[s.key] = s.value; });
        SETTING_FIELDS.forEach(f => {
          if (!(f.key in map)) map[f.key] = String(f.defaultValue);
        });
        // Normalize 09 to +251 on load if needed
        if (map['support_phone_eth'] && (map['support_phone_eth'].startsWith('09') || map['support_phone_eth'].startsWith('07')) && map['support_phone_eth'].length === 10) {
          map['support_phone_eth'] = '+251' + map['support_phone_eth'].slice(1);
        }
        setValues(map);

        // Load weekend bonus settings
        setWkEnabled(map['weekend_bonus_enabled'] === 'true');
        try { setWkDays(JSON.parse(map['weekend_bonus_days'] || '[0,6]')); } catch { setWkDays([0, 6]); }
        setWkPct(map['weekend_bonus_pct'] || '10');

        // Load onboarding popup settings
        setOnbEnabled(map['onboarding_popup_enabled'] !== 'false');
        if (map['onboarding_popup_title']) setOnbTitle(map['onboarding_popup_title']);
        if (map['onboarding_popup_message']) setOnbMsg(map['onboarding_popup_message']);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const fetchPwaDevice = async () => {
    if (user?.role !== 'admin') return;
    try {
      const res = await fetch(`${API_URL}/auth/admin-pwa-device`, { headers: getHeaders() });
      if (res.ok) {
        const d = await res.json();
        setPwaDevice(d.device || null);
      }
    } catch {}
  };

  useEffect(() => {
    fetchSettings();
    fetchPwaDevice();
  }, [user?.role]);

  const handleRevokePwaDevice = async () => {
    if (!confirm('Remove the bound PWA device? That browser will be automatically logged out and a new device can sign in next.')) {
      return;
    }
    setRevokingDevice(true);
    try {
      const res = await fetch(`${API_URL}/auth/admin-pwa-device`, {
        method: 'DELETE',
        headers: getHeaders(),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(d.error || 'Failed to remove device');
      }
      showToast('success', 'PWA device lock removed!');
      if (typeof WebApp !== 'undefined' && WebApp.HapticFeedback) {
        WebApp.HapticFeedback.notificationOccurred('success');
      }
      await fetchPwaDevice();
    } catch (err: any) {
      showToast('error', err.message || 'Failed to remove bound device');
    } finally {
      setRevokingDevice(false);
    }
  };

  if (!user || (user.role !== 'admin' && !(user.role === 'worker' && user.permissions?.settings))) {
    return <div className="p-10 text-center font-bold text-slate-600">Access Denied</div>;
  }

  const handleSave = async (key: string) => {
    setSaving(key);
    try {
      const res = await fetch(`${API_URL}/admin/settings`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ key, value: values[key] }),
      });
      if (res.ok) {
        showToast('success', 'Saved!');
        if (typeof WebApp !== 'undefined') WebApp.HapticFeedback.notificationOccurred('success');
      } else {
        try {
          const d = await res.json();
          showToast('error', d.error || `Error ${res.status}`);
        } catch {
          showToast('error', `HTTP ${res.status} - Update VPS!`);
        }
      }
    } catch (err: any) {
      showToast('error', err.message || 'Network Error');
    } finally {
      setSaving(null);
    }
  };

  const handleSaveOnboarding = async () => {
    setSavingOnb(true);
    try {
      const updates = [
        { key: 'onboarding_popup_enabled', value: onbEnabled ? 'true' : 'false' },
        { key: 'onboarding_popup_title', value: onbTitle.trim() || 'Welcome to Hdase Bingo' },
        { key: 'onboarding_popup_message', value: onbMsg.trim() },
      ];
      for (const upd of updates) {
        const res = await fetch(`${API_URL}/admin/settings`, {
          method: 'PUT',
          headers: getHeaders(),
          body: JSON.stringify(upd),
        });
        if (!res.ok) throw new Error('Failed to save onboarding popup settings');
      }
      showToast('success', 'Phone & Group Popup Settings Saved!');
      if (typeof WebApp !== 'undefined') WebApp.HapticFeedback.notificationOccurred('success');
    } catch (err: any) {
      showToast('error', err.message || 'Network Error');
    } finally {
      setSavingOnb(false);
    }
  };

  // ── Save all three weekend bonus settings at once ──────────────────────────
  const handleSaveWeekend = async () => {
    setSavingWk(true);
    try {
      const updates = [
        { key: 'weekend_bonus_enabled', value: wkEnabled ? 'true' : 'false' },
        { key: 'weekend_bonus_days',    value: JSON.stringify(wkDays) },
        { key: 'weekend_bonus_pct',     value: wkPct },
      ];
      for (const upd of updates) {
        await fetch(`${API_URL}/admin/settings`, {
          method: 'PUT',
          headers: getHeaders(),
          body: JSON.stringify(upd),
        });
      }
      showToast('success', 'Weekend Bonus Saved!');
      if (typeof WebApp !== 'undefined') WebApp.HapticFeedback.notificationOccurred('success');
    } catch (err: any) {
      showToast('error', err.message || 'Network Error');
    } finally {
      setSavingWk(false);
    }
  };

  const handleCopyTelegramId = async () => {
    const idText = String(user?.telegram_id || '').trim();
    if (!idText) return;
    try {
      await navigator.clipboard.writeText(idText);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // Fallback for webviews where clipboard API is restricted
      showToast('error', `ID: ${idText}`);
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassError(null);
    setPassSuccess(null);

    if (needsCurrentPass && !currPass.trim()) {
      setPassError('Please enter your current password.');
      return;
    }
    if (newPass.trim().length < 4) {
      setPassError('Password must be at least 4 characters.');
      return;
    }
    if (newPass.trim() !== confirmPass.trim()) {
      setPassError('Passwords do not match.');
      return;
    }

    setPassLoading(true);
    try {
      const res = await fetch(`${API_URL}/auth/set-password`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({
          password: newPass.trim(),
          current_password: currPass.trim() || undefined,
        }),
      });
      const resJson = await res.json();
      if (!res.ok) {
        throw new Error(resJson.error || 'Failed to save password');
      }

      setCurrPass('');
      setNewPass('');
      setConfirmPass('');
      const msg = 'Password saved! Use your Telegram ID and password to log in on the PWA app.';
      setPassSuccess(msg);
      showToast('success', 'Admin PWA password saved!');
      if (typeof WebApp !== 'undefined' && WebApp.HapticFeedback) {
        WebApp.HapticFeedback.notificationOccurred('success');
      }
      await fetchUser();
    } catch (err: any) {
      const errMsg = err?.message || 'Failed to save password';
      setPassError(errMsg);
      showToast('error', errMsg);
    } finally {
      setPassLoading(false);
    }
  };

  const toggleWkDay = (day: number) => {
    setWkDays(prev => prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day]);
  };

  const handleCall = (phone: string) => {
    if (typeof WebApp !== 'undefined') WebApp.HapticFeedback.impactOccurred('medium');
    // Strip formatting to get raw digits/+ for tel: link
    const clean = phone.replace(/[\s()\-]/g, '');
    window.open(`tel:${clean}`, '_self');
  };

  // Read phone values from DB (falls back to hardcoded defaults)
  let ethPhone = values['support_phone_eth'] || '+251996598686';
  if ((ethPhone.startsWith('09') || ethPhone.startsWith('07')) && ethPhone.length === 10) {
    ethPhone = '+251' + ethPhone.slice(1);
  }

  const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  return (
    <div className="flex flex-col h-screen bg-slate-50 overflow-hidden">
      {/* Toast */}
      {toast && (
        <div className={`fixed top-2 left-4 right-4 z-50 flex items-center justify-center space-x-1.5 px-3 py-2 rounded-xl shadow-md text-xs font-bold ${
          toast.type === 'success' ? 'bg-emerald-500 text-white' : 'bg-rose-500 text-white'
        }`}>
          {toast.type === 'success' ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* Header */}
      <div className="bg-white px-3 py-3 shadow-sm border-b border-gray-100 flex items-center shrink-0">
        <Link to="/admin" className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-700 active:bg-slate-200 transition-colors">
          <ArrowLeft size={18} />
        </Link>
        <div className="ml-3 flex-1">
          <h1 className="text-lg font-black text-slate-800 leading-tight">Settings</h1>
        </div>
        <div className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-white shrink-0">
          <Settings size={16} />
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
        {loading ? (
          <div className="flex flex-col items-center justify-center h-full space-y-2">
            <div className="w-6 h-6 border-2 border-violet-400 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs font-bold text-slate-400">Loading...</p>
          </div>
        ) : (
          <>
            {/* ── ADMIN ACCOUNT & PWA LOGIN PASSWORD ─────────────── */}
            <div className="bg-white rounded-2xl shadow-sm border border-violet-100 overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2.5 bg-gradient-to-r from-violet-50 via-indigo-50 to-sky-50 border-b border-violet-100">
                <div className="flex items-center space-x-2">
                  <div className="w-7 h-7 rounded-lg bg-violet-100 flex items-center justify-center shrink-0">
                    <ShieldCheck size={15} className="text-violet-600" />
                  </div>
                  <div>
                    <p className="text-[12px] font-black text-slate-800 leading-none">PWA Login & Password</p>
                    <p className="text-[9px] text-slate-500 leading-none mt-0.5">
                      Sign in on browser / PWA using your Telegram ID
                    </p>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[9.5px] font-black border ${
                    hasPasswordSet
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-700 border-amber-200'
                  }`}
                >
                  {hasPasswordSet ? 'Password Set' : 'Not Set'}
                </span>
              </div>

              <div className="p-3 space-y-3">
                {/* Telegram ID Display & Copy */}
                <div className="bg-slate-50 border border-slate-200/90 rounded-xl p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[9px] font-black text-slate-400 uppercase tracking-wider leading-none">
                      {user?.role === 'admin' ? 'Admin Telegram ID' : 'Account Telegram ID'}
                    </p>
                    <p className="text-sm font-black text-slate-800 font-mono tracking-tight mt-1 truncate">
                      {user?.telegram_id}
                    </p>
                    <p className="text-[10px] text-slate-500 font-semibold truncate mt-0.5">
                      {user?.first_name}
                      {user?.username ? ` • @${user.username}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleCopyTelegramId}
                      className={`h-8 px-2.5 rounded-lg font-black text-[11px] flex items-center gap-1 transition-all active:scale-95 ${
                        copiedId
                          ? 'bg-emerald-500 text-white'
                          : 'bg-slate-800 hover:bg-slate-900 text-white'
                      }`}
                    >
                      {copiedId ? <Check size={12} /> : <Copy size={12} />}
                      <span>{copiedId ? 'Copied' : 'Copy ID'}</span>
                    </button>
                    {!isInsideTelegram && (
                      <button
                        type="button"
                        onClick={logoutPwa}
                        title="Sign out of PWA"
                        className="h-8 px-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 font-black text-[11px] flex items-center gap-1 transition-all active:scale-95"
                      >
                        <LogOut size={12} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Set / Update Password Form */}
                <form onSubmit={handleSavePassword} className="space-y-2">
                  {needsCurrentPass && (
                    <input
                      type="password"
                      placeholder="Current Password"
                      value={currPass}
                      onChange={(e) => {
                        setCurrPass(e.target.value);
                        setPassError(null);
                      }}
                      className="w-full border border-slate-200 focus:border-violet-400 outline-none rounded-xl px-3 py-2 font-bold text-slate-800 bg-slate-50 text-xs"
                    />
                  )}

                  <div className="relative">
                    <input
                      type={showNewPass ? 'text' : 'password'}
                      placeholder={hasPasswordSet ? 'New Password (min 4 chars)' : 'Set Password (min 4 chars)'}
                      value={newPass}
                      onChange={(e) => {
                        setNewPass(e.target.value);
                        setPassError(null);
                        setPassSuccess(null);
                      }}
                      className="w-full border border-slate-200 focus:border-violet-400 outline-none rounded-xl pl-3 pr-9 py-2 font-bold text-slate-800 bg-slate-50 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPass(prev => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5"
                      aria-label={showNewPass ? 'Hide password' : 'Show password'}
                    >
                      {showNewPass ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>

                  <input
                    type={showNewPass ? 'text' : 'password'}
                    placeholder="Confirm Password"
                    value={confirmPass}
                    onChange={(e) => {
                      setConfirmPass(e.target.value);
                      setPassError(null);
                      setPassSuccess(null);
                    }}
                    className="w-full border border-slate-200 focus:border-violet-400 outline-none rounded-xl px-3 py-2 font-bold text-slate-800 bg-slate-50 text-xs"
                  />

                  {passError && (
                    <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-3 py-1.5 text-[11px] font-bold flex items-center gap-1.5">
                      <AlertCircle size={13} className="shrink-0" />
                      <span>{passError}</span>
                    </div>
                  )}

                  {passSuccess && (
                    <div className="bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-xl px-3 py-1.5 text-[11px] font-bold flex items-center gap-1.5">
                      <CheckCircle2 size={13} className="shrink-0" />
                      <span>{passSuccess}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={passLoading}
                    className="w-full h-9 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 active:scale-95 disabled:opacity-50 text-white font-black text-[12px] rounded-xl flex items-center justify-center space-x-1.5 shadow-sm transition-all"
                  >
                    {passLoading ? (
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <>
                        <KeyRound size={13} />
                        <span>{hasPasswordSet ? 'Update PWA Password' : 'Save PWA Password'}</span>
                      </>
                    )}
                  </button>
                </form>

                <p className="text-[9.5px] text-slate-400 font-medium leading-snug text-center">
                  After setting a password, open the PWA app &rarr; tap <strong>Login</strong> &rarr; enter ID <strong className="font-mono text-slate-600">{user?.telegram_id}</strong> and your password.
                </p>

                {/* Quick Screen Lock Setup Button (Pattern / PIN / Phone Lock) */}
                <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-black text-slate-800 leading-none">
                      Screen Lock (Pattern / PIN / Phone Lock)
                    </p>
                    <p className="text-[9.5px] text-slate-500 font-semibold mt-1 leading-snug">
                      Tap the Lock icon anytime instead of signing out every 5 mins.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setStaffSecurityModalOpen(true)}
                      className="h-8 px-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[10.5px] font-black flex items-center gap-1 active:scale-95 transition-all"
                    >
                      <KeyRound size={12} />
                      <span>Setup Lock</span>
                    </button>
                    <button
                      type="button"
                      onClick={lockStaffScreen}
                      title="Lock screen now"
                      className="h-8 w-8 rounded-lg bg-slate-900 text-amber-300 flex items-center justify-center active:scale-95 transition-all"
                    >
                      <Lock size={13} />
                    </button>
                  </div>
                </div>

                {/* Admin-only Single-Device Lock Security Panel */}
                {user?.role === 'admin' && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-black text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                        <Smartphone size={12} className="text-indigo-600" />
                        <span>Single-Device PWA Lock</span>
                      </span>
                      <span
                        className={`text-[9px] font-black px-2 py-0.5 rounded-full border ${
                          pwaDevice?.bound
                            ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                            : 'bg-slate-100 text-slate-500 border-slate-200'
                        }`}
                      >
                        {pwaDevice?.bound ? '1 Device Locked' : 'Unlocked'}
                      </span>
                    </div>

                    {pwaDevice?.bound ? (
                      <div className="bg-white border border-slate-200/80 rounded-lg p-2 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[10.5px]">
                          <span className="font-black text-slate-800 truncate">{pwaDevice.device_name || 'PWA Browser'}</span>
                          <span className="font-mono text-[9.5px] text-slate-400 shrink-0">{pwaDevice.device_id_masked}</span>
                        </div>
                        <div className="flex items-center justify-between text-[9.5px] font-bold text-slate-500">
                          <span className="flex items-center gap-1">
                            <Clock size={10} className="text-emerald-500" />
                            Persistent PWA session active (protected by Screen Lock)
                          </span>
                        </div>
                        {isInsideTelegram ? (
                          <button
                            type="button"
                            onClick={handleRevokePwaDevice}
                            disabled={revokingDevice}
                            className="w-full h-8 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10.5px] font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all"
                          >
                            <Trash2 size={12} />
                            <span>{revokingDevice ? 'Removing...' : 'Remove Bound Device (Allow New Device)'}</span>
                          </button>
                        ) : (
                          <p className="text-[9.5px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 leading-snug">
                            Locked exclusively to this device. To switch devices, remove this device from Admin Settings inside Telegram.
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="text-[9.5px] font-semibold text-slate-500 leading-snug">
                        No PWA device is bound yet. The first device that logs in with your Admin ID + password locks exclusively until removed here from Telegram.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* ── SUPPORT CONTACT NUMBER (ETHIOPIA) ─────────────── */}
            <div className="space-y-2">
              {/* Section label */}
              <div className="flex items-center space-x-2 px-0.5">
                <div className="w-6 h-6 rounded-lg bg-emerald-100 flex items-center justify-center shrink-0">
                  <PhoneCall size={13} className="text-emerald-600" />
                </div>
                <span className="text-[10.5px] font-black text-slate-500 uppercase tracking-widest">
                  Support Contact Phone (Ethiopia)
                </span>
              </div>

              {/* Ethiopia Card */}
              <div className="relative bg-white rounded-2xl border border-green-100 shadow-sm overflow-hidden flex flex-col justify-between">
                {/* Ethiopian flag stripe: green / yellow / red */}
                <div className="h-[3px] w-full" style={{ background: 'linear-gradient(90deg, #078930 0%, #FCDD09 50%, #DA121A 100%)' }} />

                <div className="p-3 space-y-2.5">
                  {/* Flag + label */}
                  <div className="flex items-center space-x-2">
                    <span className="text-2xl leading-none" role="img" aria-label="Ethiopia">🇪🇹</span>
                    <div>
                      <p className="text-[11px] font-black text-slate-800 uppercase tracking-wide leading-none">Ethiopia Direct Line</p>
                      <p className="text-[9px] text-slate-400 leading-none mt-1">Official Ethiopia Player Support Line</p>
                    </div>
                  </div>

                  {/* Editable Number Input (auto formats 09/07 to +251) */}
                  <div className="flex items-center space-x-2">
                    <input
                      type="text"
                      value={values['support_phone_eth'] ?? '+251996598686'}
                      onChange={(e) => {
                        let val = e.target.value.trim();
                        if ((val.startsWith('09') || val.startsWith('07')) && val.length === 10) {
                          val = '+251' + val.slice(1);
                        }
                        setValues(prev => ({ ...prev, support_phone_eth: val }));
                      }}
                      className="flex-1 text-center font-black text-xs text-emerald-700 bg-emerald-50/90 border border-emerald-200 focus:border-green-500 focus:bg-white outline-none rounded-xl px-2.5 py-2 transition-all font-mono"
                      placeholder="+2519xxxxxxxx"
                    />

                    {/* Action buttons: Save & Call */}
                    <button
                      type="button"
                      onClick={() => handleSave('support_phone_eth')}
                      disabled={saving === 'support_phone_eth'}
                      className="h-9 px-3 bg-slate-800 hover:bg-slate-900 active:scale-95 disabled:opacity-50 text-white rounded-xl flex items-center justify-center space-x-1.5 transition-all shadow-xs"
                    >
                      {saving === 'support_phone_eth' ? (
                        <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      ) : (
                        <>
                          <Save size={12} />
                          <span className="text-[11px] font-black">Save</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCall(ethPhone)}
                      className="h-9 px-3 bg-green-600 hover:bg-green-700 active:scale-95 text-white rounded-xl flex items-center justify-center space-x-1.5 transition-all shadow-xs"
                    >
                      <Phone size={12} />
                      <span className="text-[11px] font-black">Call</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Helper note */}
              <p className="text-[9px] text-slate-400 text-center font-medium">
                Edit number directly above and tap Save • Changes sync to all pages instantly
              </p>
            </div>

            {/* Section divider */}
            <div className="flex items-center space-x-2">
              <div className="flex-1 h-px bg-slate-200" />
              <span className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider shrink-0">System Settings</span>
              <div className="flex-1 h-px bg-slate-200" />
            </div>

            {/* ── ONBOARDING POPUP (PHONE & JOIN GROUP) SECTION ────────────── */}
            <div className="bg-white rounded-2xl shadow-sm border border-emerald-100 overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2.5 bg-gradient-to-r from-emerald-50 to-teal-50 border-b border-emerald-100">
                <div className="flex items-center space-x-2">
                  <div className="w-7 h-7 rounded-lg bg-emerald-100 flex items-center justify-center shrink-0">
                    <PhoneCall size={15} className="text-emerald-700" />
                  </div>
                  <div>
                    <p className="text-[12px] font-black text-slate-800 leading-none">Phone &amp; Join Group Popup</p>
                    <p className="text-[9px] text-slate-500 leading-none mt-0.5">Shows on open until phone saved &amp; group joined</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setOnbEnabled(prev => !prev)}
                  className={`flex items-center space-x-1 px-2 py-1 rounded-xl text-[10px] font-black transition-all active:scale-95 ${onbEnabled ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-slate-500'}`}
                >
                  {onbEnabled ? <ToggleRight size={14} /> : <ToggleLeft size={14} />}
                  <span>{onbEnabled ? 'ON' : 'OFF'}</span>
                </button>
              </div>

              <div className="p-3 space-y-2.5">
                <div>
                  <p className="text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">Popup Title</p>
                  <input
                    type="text"
                    value={onbTitle}
                    onChange={(e) => setOnbTitle(e.target.value)}
                    placeholder="Welcome to Hdase Bingo"
                    className="w-full border border-emerald-200 focus:border-emerald-400 outline-none rounded-xl px-3 py-2 font-bold text-slate-800 bg-emerald-50/40 text-xs"
                  />
                </div>

                <div>
                  <p className="text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">Popup Message</p>
                  <textarea
                    value={onbMsg}
                    onChange={(e) => setOnbMsg(e.target.value)}
                    rows={2}
                    placeholder="Enter your phone number (e.g. 0996598686) & join our official group!"
                    className="w-full border border-emerald-200 focus:border-emerald-400 outline-none rounded-xl px-3 py-2 font-bold text-slate-800 bg-emerald-50/40 text-[11px] resize-none"
                  />
                </div>

                <div className="bg-indigo-50 border border-indigo-100 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold text-indigo-700 truncate">
                    Join Group uses Official Group Link: <strong>{values['channel_link'] || 'https://t.me/HdasebingoG'}</strong>
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleSaveOnboarding}
                  disabled={savingOnb}
                  className="w-full h-10 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 active:scale-95 disabled:opacity-50 text-white font-black text-[12px] rounded-xl flex items-center justify-center space-x-2 shadow-sm transition-all"
                >
                  {savingOnb ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <>
                      <Save size={14} />
                      <span>Save Phone &amp; Group Popup</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* ── WEEKEND BONUS SECTION ────────────────────────────────────── */}
            <div className="bg-white rounded-2xl shadow-sm border border-orange-100 overflow-hidden">
              {/* Header */}
              <div className="flex items-center justify-between px-3 py-2.5 bg-gradient-to-r from-orange-50 to-amber-50 border-b border-orange-100">
                <div className="flex items-center space-x-2">
                  <div className="w-7 h-7 rounded-lg bg-orange-100 flex items-center justify-center shrink-0">
                    <CalendarDays size={15} className="text-orange-600" />
                  </div>
                  <div>
                    <p className="text-[12px] font-black text-slate-800 leading-none">Weekend Bonus</p>
                    <p className="text-[9px] text-slate-500 leading-none mt-0.5">Added to bonus balance • Independent of other rewards</p>
                  </div>
                </div>
                {/* Toggle */}
                <button
                  type="button"
                  onClick={() => setWkEnabled(prev => !prev)}
                  className={`flex items-center space-x-1 px-2 py-1 rounded-xl text-[10px] font-black transition-all active:scale-95 ${wkEnabled ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-slate-500'}`}
                >
                  {wkEnabled ? <ToggleRight size={14} /> : <ToggleLeft size={14} />}
                  <span>{wkEnabled ? 'ON' : 'OFF'}</span>
                </button>
              </div>

              <div className="p-3 space-y-3">
                {/* Day selector */}
                <div>
                  <p className="text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1.5">Active Days</p>
                  <div className="flex gap-1.5 flex-wrap">
                    {DAY_LABELS.map((label, idx) => {
                      const isSelected = wkDays.includes(idx);
                      const isTypical = idx === 0 || idx === 6; // Sun or Sat
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => toggleWkDay(idx)}
                          className={`flex-1 min-w-[36px] h-9 rounded-xl text-[11px] font-black transition-all active:scale-90 border ${
                            isSelected
                              ? 'bg-orange-500 text-white border-orange-500 shadow-sm'
                              : isTypical
                              ? 'bg-orange-50 text-orange-400 border-orange-200'
                              : 'bg-slate-50 text-slate-400 border-slate-200'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[9px] text-slate-400 mt-1 text-center">Tap days to toggle • Orange = active bonus day</p>
                </div>

                {/* Percentage input */}
                <div className="flex items-center space-x-2">
                  <div className="flex-1">
                    <p className="text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">Bonus Percentage</p>
                    <div className="relative">
                      <input
                        type="number"
                        min="1"
                        max="100"
                        value={wkPct}
                        onChange={(e) => setWkPct(e.target.value)}
                        className="w-full border border-orange-200 focus:border-orange-400 outline-none rounded-xl px-3 py-2 font-black text-slate-800 bg-orange-50/60 text-sm text-center"
                      />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-orange-400 font-black text-xs">%</span>
                    </div>
                  </div>
                  {/* Preview */}
                  <div className="flex-1 bg-amber-50 border border-amber-100 rounded-xl px-2 py-2 text-center">
                    <p className="text-[9px] text-amber-600 font-bold leading-none mb-0.5">Example Bonus</p>
                    <p className="text-[13px] font-black text-amber-700">
                      +{((parseFloat(wkPct) || 0)).toFixed(0)}%
                    </p>
                    <p className="text-[8.5px] text-amber-500 leading-none">on weekend deposit</p>
                  </div>
                </div>

                {/* Info note */}
                <div className="bg-blue-50 border border-blue-100 rounded-xl px-3 py-2">
                  <p className="text-[9.5px] text-blue-600 font-bold leading-snug">
                    ℹ️ Weekend bonus is awarded <strong>once per day</strong> (on the user&apos;s first deposit of that day), on top of any 1st or 2nd deposit bonus. Credited to <strong>bonus balance</strong> only.
                  </p>
                </div>

                {/* Save button */}
                <button
                  type="button"
                  onClick={handleSaveWeekend}
                  disabled={savingWk}
                  className="w-full h-10 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 active:scale-95 disabled:opacity-50 text-white font-black text-[12px] rounded-xl flex items-center justify-center space-x-2 shadow-sm transition-all"
                >
                  {savingWk ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <>
                      <Save size={14} />
                      <span>Save Weekend Bonus Settings</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Section divider */}
            <div className="flex items-center space-x-2">
              <div className="flex-1 h-px bg-slate-200" />
              <span className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider shrink-0">Bonus & System</span>
              <div className="flex-1 h-px bg-slate-200" />
            </div>

            {/* Settings fields */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-2 space-y-1">
              {SETTING_FIELDS.map((field, idx) => (
                <div key={field.key} className={`p-2 flex flex-col space-y-2 ${idx !== SETTING_FIELDS.length - 1 ? 'border-b border-gray-50' : ''}`}>
                  <div className="flex items-center space-x-2">
                    <div className={`w-7 h-7 rounded-lg ${field.bg} ${field.color} flex items-center justify-center shrink-0`}>
                      {field.icon}
                    </div>
                    <span className="font-bold text-[13px] text-slate-700">{field.label}</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <div className="flex-1 relative">
                      {field.type === 'textarea' ? (
                        <textarea
                          value={values[field.key] ?? field.defaultValue}
                          onChange={(e) => setValues(prev => ({ ...prev, [field.key]: e.target.value }))}
                          rows={3}
                          className="w-full border border-slate-200 focus:border-violet-400 outline-none rounded-lg px-2 py-1.5 font-bold text-slate-800 bg-slate-50 text-[11px] resize-none"
                        />
                      ) : (
                        <input
                          type={field.type}
                          value={values[field.key] ?? field.defaultValue}
                          onChange={(e) => setValues(prev => ({ ...prev, [field.key]: e.target.value }))}
                          className={`w-full border border-slate-200 focus:border-violet-400 outline-none rounded-lg px-2 py-1.5 font-bold text-slate-800 bg-slate-50 ${field.type === 'number' ? 'text-sm text-center' : 'text-[11px]'}`}
                        />
                      )}
                      {field.unit && (
                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 font-black text-xs">
                          {field.unit}
                        </span>
                      )}
                    </div>
                    <button
                      onClick={() => handleSave(field.key)}
                      disabled={saving === field.key}
                      className="h-8 px-3 bg-slate-800 hover:bg-slate-900 active:scale-95 disabled:opacity-50 text-white font-bold text-[11px] rounded-lg flex items-center justify-center shadow-sm shrink-0 w-16 transition-all"
                    >
                      {saving === field.key ? (
                        <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      ) : (
                        <div className="flex items-center space-x-1">
                          <Save size={12} />
                          <span>Save</span>
                        </div>
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
