import React, { useState, useEffect } from 'react';
import {
  X,
  Lock,
  KeyRound,
  Copy,
  Check,
  Eye,
  EyeOff,
  ShieldCheck,
  Grid3X3,
  Hash,
  Fingerprint,
  CheckCircle2,
  AlertCircle,
  LogOut,
  Clock,
} from 'lucide-react';
import WebApp from '@twa-dev/sdk';
import { useGameStore } from '../store/gameStore';
import { getAuthHeaders } from '../lib/api';
import { PatternLockGrid } from './PatternLockGrid';
import {
  StaffLockMode,
  enablePhoneBiometricLock,
  disablePhoneBiometricLock,
  hasPhoneBiometricEnabled,
  isPhoneBiometricSupported,
  saveStaffLockConfig,
} from '../lib/staffLock';

const API_URL = import.meta.env.VITE_API_URL || '/api';

export function StaffSecurityModal() {
  const {
    user,
    fetchUser,
    logoutPwa,
    isStaffSecurityModalOpen,
    setStaffSecurityModalOpen,
    staffLockConfig,
    setStaffLockConfig,
    refreshStaffLockConfig,
    lockStaffScreen,
  } = useGameStore();

  const isStaff = Boolean(user && (user.role === 'admin' || user.role === 'worker'));
  const isInsideTelegram =
    typeof WebApp !== 'undefined' && Boolean(WebApp.initData && WebApp.initData.trim() !== '');
  const hasPasswordSet = Boolean(user?.password_hash || staffLockConfig?.has_password);
  const needsCurrentPass = !isInsideTelegram && hasPasswordSet;

  // Section 1: Password + ID
  const [copiedId, setCopiedId] = useState(false);
  const [currPass, setCurrPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [showNewPass, setShowNewPass] = useState(false);
  const [passLoading, setPassLoading] = useState(false);

  // Section 2: Screen Lock (Pattern / PIN / Phone Lock / Password)
  const [lockMode, setLockMode] = useState<StaffLockMode>('pattern');
  const [pinVal, setPinVal] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [patternStep, setPatternStep] = useState<'draw1' | 'draw2'>('draw1');
  const [firstPattern, setFirstPattern] = useState('');
  const [patternSuccessFlash, setPatternSuccessFlash] = useState(false);
  const [patternErrorFlash, setPatternErrorFlash] = useState(false);
  const [autoLockMin, setAutoLockMin] = useState<number>(0);
  const [phoneSupported, setPhoneSupported] = useState(false);
  const [phoneEnabled, setPhoneEnabled] = useState(false);
  const [lockSaving, setLockSaving] = useState(false);

  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!isStaffSecurityModalOpen || !isStaff || !user) return;
    setMsg(null);
    setPatternStep('draw1');
    setFirstPattern('');
    setPinVal('');
    setPinConfirm('');
    refreshStaffLockConfig().then((cfg) => {
      if (cfg) {
        setLockMode(cfg.lock_mode);
        setAutoLockMin(cfg.auto_lock_minutes || 0);
      }
    });
    isPhoneBiometricSupported().then(setPhoneSupported);
    setPhoneEnabled(hasPhoneBiometricEnabled(user.telegram_id));
  }, [isStaffSecurityModalOpen, isStaff, user, refreshStaffLockConfig]);

  if (!isStaffSecurityModalOpen || !isStaff || !user) return null;

  const notifyMsg = (type: 'success' | 'error', text: string) => {
    setMsg({ type, text });
    try {
      if (typeof WebApp !== 'undefined' && WebApp.HapticFeedback) {
        WebApp.HapticFeedback.notificationOccurred(type === 'success' ? 'success' : 'error');
      }
    } catch {}
  };

  const handleCopyId = async () => {
    try {
      await navigator.clipboard.writeText(String(user.telegram_id));
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    } catch {
      notifyMsg('success', `Telegram ID: ${user.telegram_id}`);
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);

    if (needsCurrentPass && !currPass.trim()) {
      notifyMsg('error', 'Please enter your current password.');
      return;
    }
    if (newPass.trim().length < 4) {
      notifyMsg('error', 'Password must be at least 4 characters.');
      return;
    }
    if (newPass.trim() !== confirmPass.trim()) {
      notifyMsg('error', 'Passwords do not match.');
      return;
    }

    setPassLoading(true);
    try {
      const res = await fetch(`${API_URL}/auth/set-password`, {
        method: 'POST',
        headers: getAuthHeaders(true),
        body: JSON.stringify({
          password: newPass.trim(),
          current_password: currPass.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save password');
      setCurrPass('');
      setNewPass('');
      setConfirmPass('');
      await fetchUser();
      await refreshStaffLockConfig();
      notifyMsg(
        'success',
        `PWA password saved! Log in on the PWA app with ID ${user.telegram_id} and your password.`
      );
    } catch (err: any) {
      notifyMsg('error', err?.message || 'Failed to save password');
    } finally {
      setPassLoading(false);
    }
  };

  const handlePatternDraw = async (drawn: string) => {
    const parts = drawn.split('-').filter(Boolean);
    if (parts.length < 4) {
      setPatternErrorFlash(true);
      setTimeout(() => setPatternErrorFlash(false), 550);
      notifyMsg('error', 'Connect at least 4 dots for your lock pattern.');
      return;
    }

    if (patternStep === 'draw1') {
      setFirstPattern(drawn);
      setPatternStep('draw2');
      setMsg({ type: 'success', text: 'Draw the same pattern again to confirm.' });
      return;
    }

    if (drawn !== firstPattern) {
      setPatternErrorFlash(true);
      setTimeout(() => setPatternErrorFlash(false), 600);
      setPatternStep('draw1');
      setFirstPattern('');
      notifyMsg('error', 'Patterns did not match. Draw your new pattern again.');
      return;
    }

    setLockSaving(true);
    const res = await saveStaffLockConfig(user.telegram_id, {
      lock_mode: 'pattern',
      pattern: drawn,
      auto_lock_minutes: autoLockMin,
    });
    setLockSaving(false);
    if (res.ok && res.config) {
      setStaffLockConfig(res.config);
      setLockMode('pattern');
      setPatternSuccessFlash(true);
      setTimeout(() => setPatternSuccessFlash(false), 600);
      setPatternStep('draw1');
      setFirstPattern('');
      notifyMsg('success', 'Pattern lock saved! Tap Lock anytime to lock your screen.');
    } else {
      notifyMsg('error', res.error || 'Failed to save pattern lock');
    }
  };

  const handleSavePin = async () => {
    if (!/^\d{4,6}$/.test(pinVal.trim())) {
      notifyMsg('error', 'PIN must be 4 to 6 numbers (e.g. 1234).');
      return;
    }
    if (pinVal.trim() !== pinConfirm.trim()) {
      notifyMsg('error', 'PIN entries do not match.');
      return;
    }
    setLockSaving(true);
    const res = await saveStaffLockConfig(user.telegram_id, {
      lock_mode: 'pin',
      pin: pinVal.trim(),
      auto_lock_minutes: autoLockMin,
    });
    setLockSaving(false);
    if (res.ok && res.config) {
      setStaffLockConfig(res.config);
      setLockMode('pin');
      setPinVal('');
      setPinConfirm('');
      notifyMsg('success', 'PIN lock saved! Tap the Lock icon anytime to lock.');
    } else {
      notifyMsg('error', res.error || 'Failed to save PIN');
    }
  };

  const handleEnablePhoneLock = async () => {
    setLockSaving(true);
    const reg = await enablePhoneBiometricLock(user.telegram_id, user.first_name || 'Staff');
    if (!reg.ok) {
      setLockSaving(false);
      notifyMsg('error', reg.error || 'Phone lock unavailable here.');
      return;
    }
    setPhoneEnabled(true);
    const res = await saveStaffLockConfig(user.telegram_id, {
      lock_mode: 'phone',
      auto_lock_minutes: autoLockMin,
    });
    setLockSaving(false);
    if (res.ok && res.config) {
      setStaffLockConfig(res.config);
      setLockMode('phone');
    }
    notifyMsg('success', 'Phone Lock (Fingerprint / Screen Lock) enabled on this device!');
  };

  const handleSwitchMode = async (mode: StaffLockMode) => {
    setMsg(null);
    setLockMode(mode);
    if (
      (mode === 'pattern' && staffLockConfig?.has_pattern) ||
      (mode === 'pin' && staffLockConfig?.has_pin) ||
      (mode === 'phone' && phoneEnabled) ||
      (mode === 'password' && hasPasswordSet)
    ) {
      const res = await saveStaffLockConfig(user.telegram_id, {
        lock_mode: mode,
        auto_lock_minutes: autoLockMin,
      });
      if (res.ok && res.config) {
        setStaffLockConfig(res.config);
      }
    }
  };

  const handleAutoLockChange = async (minutes: number) => {
    setAutoLockMin(minutes);
    const res = await saveStaffLockConfig(user.telegram_id, {
      auto_lock_minutes: minutes,
    });
    if (res.ok && res.config) {
      setStaffLockConfig(res.config);
      notifyMsg(
        'success',
        minutes === 0
          ? 'Manual Lock icon mode active (no automatic logout).'
          : `Auto screen lock set to ${minutes} minute${minutes > 1 ? 's' : ''}.`
      );
    }
  };

  const canLockNow = Boolean(
    hasPasswordSet ||
      staffLockConfig?.has_pin ||
      staffLockConfig?.has_pattern ||
      phoneEnabled
  );

  return (
    <div className="fixed inset-0 z-[110] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3.5 bg-gradient-to-r from-slate-900 to-indigo-950 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-white/15 flex items-center justify-center">
              <ShieldCheck size={18} className="text-emerald-300" />
            </div>
            <div>
              <h3 className="font-black text-sm leading-tight">
                {user.role === 'admin' ? 'Admin PWA & Screen Lock' : 'Worker PWA & Screen Lock'}
              </h3>
              <p className="text-[10px] text-slate-300 font-medium">
                PWA Login Password • Pattern / PIN / Phone Lock
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setStaffSecurityModalOpen(false)}
            className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center active:scale-90 transition-all"
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {msg && (
            <div
              className={`rounded-2xl px-3.5 py-2.5 text-xs font-bold flex items-start gap-2 border ${
                msg.type === 'success'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-rose-50 text-rose-700 border-rose-200'
              }`}
            >
              {msg.type === 'success' ? (
                <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
              ) : (
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
              )}
              <span>{msg.text}</span>
            </div>
          )}

          {/* 1. Telegram ID + PWA Password */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-black text-slate-700 uppercase tracking-wider">
                1. PWA App Login Credentials
              </span>
              <span
                className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${
                  hasPasswordSet
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-amber-50 text-amber-700 border-amber-200'
                }`}
              >
                {hasPasswordSet ? 'Password Set' : 'Not Set'}
              </span>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[9.5px] font-bold text-slate-400 uppercase">Your Login ID</p>
                <p className="text-sm font-black font-mono text-slate-800 truncate">{user.telegram_id}</p>
              </div>
              <button
                type="button"
                onClick={handleCopyId}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black flex items-center gap-1 transition-all active:scale-95 ${
                  copiedId ? 'bg-emerald-500 text-white' : 'bg-slate-800 text-white'
                }`}
              >
                {copiedId ? <Check size={12} /> : <Copy size={12} />}
                <span>{copiedId ? 'Copied' : 'Copy ID'}</span>
              </button>
            </div>

            <form onSubmit={handleSavePassword} className="space-y-2">
              {needsCurrentPass && (
                <input
                  type="password"
                  placeholder="Current Password"
                  value={currPass}
                  onChange={(e) => setCurrPass(e.target.value)}
                  className="w-full bg-white border border-slate-200 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs font-bold outline-none"
                />
              )}
              <div className="relative">
                <input
                  type={showNewPass ? 'text' : 'password'}
                  placeholder={hasPasswordSet ? 'New PWA Password (min 4 chars)' : 'Set PWA Password (min 4 chars)'}
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  className="w-full bg-white border border-slate-200 focus:border-indigo-500 rounded-xl pl-3 pr-9 py-2 text-xs font-bold outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPass((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                >
                  {showNewPass ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
              <input
                type={showNewPass ? 'text' : 'password'}
                placeholder="Confirm PWA Password"
                value={confirmPass}
                onChange={(e) => setConfirmPass(e.target.value)}
                className="w-full bg-white border border-slate-200 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs font-bold outline-none"
              />
              <button
                type="submit"
                disabled={passLoading}
                className="w-full h-9 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all disabled:opacity-50"
              >
                <KeyRound size={13} />
                <span>{passLoading ? 'Saving...' : hasPasswordSet ? 'Update PWA Password' : 'Save PWA Password'}</span>
              </button>
            </form>
          </div>

          {/* 2. Screen Lock Setup (Pattern / PIN / Phone Lock / Password) */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-black text-slate-700 uppercase tracking-wider">
                2. Lock Icon Unlock Method
              </span>
              {canLockNow && (
                <button
                  type="button"
                  onClick={() => {
                    setStaffSecurityModalOpen(false);
                    lockStaffScreen();
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-black flex items-center gap-1 active:scale-95 transition-all shadow-xs"
                >
                  <Lock size={11} />
                  <span>Lock Now</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              {[
                {
                  id: 'pattern' as StaffLockMode,
                  label: '3x3 Pattern',
                  icon: Grid3X3,
                  ready: Boolean(staffLockConfig?.has_pattern),
                },
                {
                  id: 'pin' as StaffLockMode,
                  label: '4-6 Digit PIN',
                  icon: Hash,
                  ready: Boolean(staffLockConfig?.has_pin),
                },
                {
                  id: 'phone' as StaffLockMode,
                  label: 'Phone Lock',
                  icon: Fingerprint,
                  ready: phoneEnabled,
                },
                {
                  id: 'password' as StaffLockMode,
                  label: 'Password',
                  icon: KeyRound,
                  ready: hasPasswordSet,
                },
              ].map((opt) => {
                const Icon = opt.icon;
                const selected = lockMode === opt.id;
                const isActiveDefault = staffLockConfig?.lock_mode === opt.id && opt.ready;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSwitchMode(opt.id)}
                    className={`p-2.5 rounded-xl border text-left transition-all active:scale-95 ${
                      selected
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                        : 'bg-white text-slate-700 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <Icon size={15} />
                      {isActiveDefault ? (
                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-400 text-slate-950">
                          Active
                        </span>
                      ) : opt.ready ? (
                        <span
                          className={`text-[9px] font-bold ${
                            selected ? 'text-indigo-100' : 'text-emerald-600'
                          }`}
                        >
                          Ready
                        </span>
                      ) : (
                        <span
                          className={`text-[9px] font-bold ${
                            selected ? 'text-indigo-200' : 'text-slate-400'
                          }`}
                        >
                          Setup
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-black mt-1.5">{opt.label}</p>
                  </button>
                );
              })}
            </div>

            {lockMode === 'pattern' && (
              <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-black text-slate-700">
                    {patternStep === 'draw1'
                      ? staffLockConfig?.has_pattern
                        ? 'Draw a new 3x3 pattern (4+ dots)'
                        : 'Draw your 3x3 pattern (4+ dots)'
                      : 'Draw the same pattern again to confirm'}
                  </p>
                  {patternStep === 'draw2' && (
                    <button
                      type="button"
                      onClick={() => {
                        setPatternStep('draw1');
                        setFirstPattern('');
                      }}
                      className="text-[10px] font-bold text-indigo-600 underline"
                    >
                      Reset
                    </button>
                  )}
                </div>
                <PatternLockGrid
                  onComplete={handlePatternDraw}
                  error={patternErrorFlash}
                  success={patternSuccessFlash}
                  disabled={lockSaving}
                  size={216}
                  theme="light"
                />
              </div>
            )}

            {lockMode === 'pin' && (
              <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={pinVal}
                  onChange={(e) => setPinVal(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Enter 4–6 digit PIN"
                  className="w-full bg-slate-50 border border-slate-200 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs font-bold outline-none font-mono tracking-widest"
                />
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={pinConfirm}
                  onChange={(e) => setPinConfirm(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Confirm PIN"
                  className="w-full bg-slate-50 border border-slate-200 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs font-bold outline-none font-mono tracking-widest"
                />
                <button
                  type="button"
                  onClick={handleSavePin}
                  disabled={lockSaving}
                  className="w-full h-9 rounded-xl bg-slate-900 hover:bg-black text-white font-black text-xs active:scale-95 transition-all disabled:opacity-50"
                >
                  {lockSaving ? 'Saving PIN...' : staffLockConfig?.has_pin ? 'Update PIN Lock' : 'Save PIN Lock'}
                </button>
              </div>
            )}

            {lockMode === 'phone' && (
              <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2.5">
                <p className="text-[11px] text-slate-600 font-medium leading-relaxed">
                  Uses your phone&apos;s own screen lock (Fingerprint, Face, or Android Phone Pattern) when unlocking in the PWA app.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleEnablePhoneLock}
                    disabled={lockSaving}
                    className="flex-1 h-9 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all disabled:opacity-50"
                  >
                    <Fingerprint size={14} />
                    <span>{phoneEnabled ? 'Re-register Phone Lock' : 'Enable Phone Lock'}</span>
                  </button>
                  {phoneEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        disablePhoneBiometricLock(user.telegram_id);
                        setPhoneEnabled(false);
                        notifyMsg('success', 'Phone lock disabled on this browser.');
                      }}
                      className="px-3 h-9 rounded-xl bg-rose-50 text-rose-600 border border-rose-200 font-black text-xs active:scale-95"
                    >
                      Disable
                    </button>
                  )}
                </div>
                {!phoneSupported && (
                  <p className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 font-semibold">
                    Tip: Native phone biometric/pattern works inside Chrome / installed PWA. Inside Telegram webview, use 3x3 Pattern or PIN above!
                  </p>
                )}
              </div>
            )}

            {lockMode === 'password' && (
              <div className="bg-white border border-slate-200 rounded-2xl p-3">
                <p className="text-[11px] text-slate-600 font-medium leading-relaxed">
                  {hasPasswordSet
                    ? 'Screen lock is set to use your PWA password when you tap the Lock icon.'
                    : 'Set a PWA password in section 1 above first to use password screen lock.'}
                </p>
              </div>
            )}

            {/* Idle Auto-Lock (Screen Lock, NOT Sign Out) */}
            <div className="pt-1 border-t border-slate-200">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[10.5px] font-black text-slate-600 flex items-center gap-1">
                  <Clock size={12} className="text-indigo-500" />
                  <span>Auto-Lock Screen When Idle</span>
                </span>
                <span className="text-[10px] font-bold text-slate-400">Never logs out</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { min: 0, label: 'Manual' },
                  { min: 1, label: '1 min' },
                  { min: 5, label: '5 min' },
                  { min: 15, label: '15 min' },
                ].map((opt) => (
                  <button
                    key={opt.min}
                    type="button"
                    onClick={() => handleAutoLockChange(opt.min)}
                    className={`py-1.5 rounded-lg text-[10.5px] font-black border transition-all active:scale-95 ${
                      autoLockMin === opt.min
                        ? 'bg-slate-800 text-white border-slate-800'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {!isInsideTelegram && (
            <button
              type="button"
              onClick={() => {
                setStaffSecurityModalOpen(false);
                logoutPwa();
              }}
              className="w-full py-2.5 rounded-2xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 font-black text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all"
            >
              <LogOut size={14} />
              <span>Sign Out of PWA</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
