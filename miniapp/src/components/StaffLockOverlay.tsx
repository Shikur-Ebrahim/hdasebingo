import React, { useState, useEffect, useCallback } from 'react';
import {
  Lock,
  Fingerprint,
  KeyRound,
  Grid3X3,
  Hash,
  Eye,
  EyeOff,
  AlertCircle,
  CheckCircle2,
  Delete,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import WebApp from '@twa-dev/sdk';
import { useGameStore } from '../store/gameStore';
import { PatternLockGrid } from './PatternLockGrid';
import {
  StaffLockMode,
  hasPhoneBiometricEnabled,
  verifyPhoneBiometricLock,
  verifyStaffUnlockSecret,
} from '../lib/staffLock';

export function StaffLockOverlay() {
  const {
    user,
    isStaffLocked,
    staffLockConfig,
    unlockStaffScreen,
    refreshStaffLockConfig,
    logoutPwa,
  } = useGameStore();

  const isStaff = Boolean(user && (user.role === 'admin' || user.role === 'worker'));
  const hasPhoneCred = hasPhoneBiometricEnabled(user?.telegram_id);
  const hasPin = Boolean(staffLockConfig?.has_pin);
  const hasPattern = Boolean(staffLockConfig?.has_pattern);
  const hasPassword = Boolean(user?.password_hash || staffLockConfig?.has_password);

  const pickInitialMode = useCallback((): StaffLockMode => {
    const pref = staffLockConfig?.lock_mode;
    if (pref === 'phone' && hasPhoneCred) return 'phone';
    if (pref === 'pattern' && hasPattern) return 'pattern';
    if (pref === 'pin' && hasPin) return 'pin';
    if (pref === 'password' && hasPassword) return 'password';
    if (hasPattern) return 'pattern';
    if (hasPin) return 'pin';
    if (hasPhoneCred) return 'phone';
    return 'password';
  }, [staffLockConfig?.lock_mode, hasPhoneCred, hasPattern, hasPin, hasPassword]);

  const [activeMode, setActiveMode] = useState<StaffLockMode>(pickInitialMode);
  const [pinInput, setPinInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [patternError, setPatternError] = useState(false);
  const [successFlash, setSuccessFlash] = useState(false);

  const isInsideTelegram =
    typeof WebApp !== 'undefined' && Boolean(WebApp.initData && WebApp.initData.trim() !== '');

  useEffect(() => {
    if (isStaffLocked && isStaff) {
      refreshStaffLockConfig().catch(() => {});
      setError(null);
      setPinInput('');
      setPasswordInput('');
      setPatternError(false);
      setSuccessFlash(false);
    }
  }, [isStaffLocked, isStaff, refreshStaffLockConfig]);

  useEffect(() => {
    if (isStaffLocked) {
      setActiveMode(pickInitialMode());
    }
  }, [isStaffLocked, pickInitialMode]);

  const completeUnlock = useCallback(() => {
    setSuccessFlash(true);
    try {
      if (typeof WebApp !== 'undefined' && WebApp.HapticFeedback) {
        WebApp.HapticFeedback.notificationOccurred('success');
      }
    } catch {}
    setTimeout(() => {
      setSuccessFlash(false);
      setPinInput('');
      setPasswordInput('');
      setError(null);
      unlockStaffScreen();
    }, 220);
  }, [unlockStaffScreen]);

  const handlePhoneUnlock = useCallback(async () => {
    if (!user?.telegram_id) return;
    setLoading(true);
    setError(null);
    const res = await verifyPhoneBiometricLock(user.telegram_id);
    setLoading(false);
    if (res.ok) {
      completeUnlock();
    } else {
      setError(res.error || 'Phone lock failed.');
    }
  }, [user?.telegram_id, completeUnlock]);

  // Auto-trigger Phone Lock prompt when overlay opens in 'phone' mode
  useEffect(() => {
    if (isStaffLocked && isStaff && activeMode === 'phone' && hasPhoneCred) {
      const t = setTimeout(() => {
        handlePhoneUnlock();
      }, 250);
      return () => clearTimeout(t);
    }
  }, [isStaffLocked, isStaff, activeMode, hasPhoneCred, handlePhoneUnlock]);

  if (!isStaffLocked || !isStaff || !user) return null;

  const verifySecret = async (method: 'password' | 'pin' | 'pattern', secret: string) => {
    setLoading(true);
    setError(null);
    const res = await verifyStaffUnlockSecret(user.telegram_id, method, secret);
    setLoading(false);
    if (res.ok) {
      completeUnlock();
    } else {
      if (method === 'pattern') {
        setPatternError(true);
        setTimeout(() => setPatternError(false), 650);
      } else if (method === 'pin') {
        setPinInput('');
      }
      setError(res.error || 'Wrong credentials');
      try {
        if (typeof WebApp !== 'undefined' && WebApp.HapticFeedback) {
          WebApp.HapticFeedback.notificationOccurred('error');
        }
      } catch {}
    }
  };

  const handlePatternComplete = (pattern: string) => {
    const parts = pattern.split('-').filter(Boolean);
    if (parts.length < 4) {
      setPatternError(true);
      setTimeout(() => setPatternError(false), 550);
      setError('Connect at least 4 dots to unlock.');
      return;
    }
    verifySecret('pattern', pattern);
  };

  const handlePinDigit = (d: string) => {
    if (loading || pinInput.length >= 6) return;
    setError(null);
    const next = pinInput + d;
    setPinInput(next);
    try {
      if (typeof WebApp !== 'undefined' && WebApp.HapticFeedback) {
        WebApp.HapticFeedback.selectionChanged();
      }
    } catch {}
  };

  const handlePinSubmit = () => {
    if (pinInput.length < 4) {
      setError('Enter your 4–6 digit PIN.');
      return;
    }
    verifySecret('pin', pinInput);
  };

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordInput.trim()) {
      setError('Please enter your password.');
      return;
    }
    verifySecret('password', passwordInput);
  };

  const modeCandidates: Array<{ id: StaffLockMode; label: string; icon: any; show: boolean }> = [
    { id: 'pattern', label: 'Pattern', icon: Grid3X3, show: hasPattern },
    { id: 'pin', label: 'PIN', icon: Hash, show: hasPin },
    { id: 'phone', label: 'Phone Lock', icon: Fingerprint, show: hasPhoneCred },
    { id: 'password', label: 'Password', icon: KeyRound, show: hasPassword || (!hasPattern && !hasPin && !hasPhoneCred) },
  ];
  const availableModes = modeCandidates.filter((m) => m.show);

  return (
    <div className="fixed inset-0 z-[120] bg-gradient-to-b from-white via-slate-50 to-amber-50/40 text-slate-900 flex flex-col justify-between p-5 select-none overflow-y-auto">
      {/* Subtle decorative ambient blobs like Home */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-24 -right-24 w-64 h-64 bg-amber-400/15 rounded-full blur-3xl" />
        <div className="absolute -bottom-24 -left-24 w-64 h-64 bg-orange-400/10 rounded-full blur-3xl" />
      </div>

      {/* Top Status */}
      <div className="relative z-10 flex items-center justify-between pt-1">
        <div className="flex items-center gap-2 bg-white border border-amber-200/80 shadow-xs rounded-full px-3.5 py-1.5">
          <ShieldCheck size={14} className="text-emerald-600" />
          <span className="text-[11px] font-black tracking-wide uppercase text-slate-800">
            {user.role === 'admin' ? 'Admin Lock' : 'Worker Lock'}
          </span>
        </div>

        {!isInsideTelegram && (
          <button
            type="button"
            onClick={logoutPwa}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 text-[11px] font-black active:scale-95 transition-all shadow-xs"
          >
            <LogOut size={12} />
            <span>Sign Out</span>
          </button>
        )}
      </div>

      {/* Center White Card Panel */}
      <div className="relative z-10 w-full max-w-sm mx-auto my-auto py-3">
        <div className="bg-white rounded-3xl border border-slate-200/90 shadow-xl shadow-slate-900/5 p-5 space-y-5">
          <div className="text-center space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-[10px] font-black tracking-wider uppercase text-amber-700 mb-1">
              <span>HDASE</span>
              <span className="text-orange-600">BINGO</span>
            </div>

            <div
              className={`w-16 h-16 mx-auto rounded-3xl flex items-center justify-center shadow-md transition-all ${
                successFlash
                  ? 'bg-emerald-50 border-2 border-emerald-400 text-emerald-600 scale-105'
                  : 'bg-gradient-to-br from-amber-50 to-orange-50 border border-amber-200 text-amber-600'
              }`}
            >
              {successFlash ? <CheckCircle2 size={32} /> : <Lock size={28} />}
            </div>
            <h2 className="text-xl font-black tracking-tight text-slate-900 pt-1">
              {user.first_name || 'Staff'}
            </h2>
            <p className="text-xs font-semibold text-slate-500">
              {activeMode === 'pattern'
                ? 'Draw your pattern to unlock'
                : activeMode === 'pin'
                ? 'Enter your PIN code to unlock'
                : activeMode === 'phone'
                ? 'Use Phone Screen Lock / Fingerprint'
                : 'Enter your PWA Password to unlock'}
            </p>
          </div>

          {error && (
            <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl px-3.5 py-2.5 text-xs font-bold flex items-center gap-2">
              <AlertCircle size={15} className="shrink-0 text-rose-500" />
              <span>{error}</span>
            </div>
          )}

          {/* Mode 1: Pattern Grid */}
          {activeMode === 'pattern' && (
            <div className="space-y-3">
              <PatternLockGrid
                onComplete={handlePatternComplete}
                error={patternError}
                success={successFlash}
                disabled={loading}
                size={246}
                theme="light"
              />
              <p className="text-[11px] text-center text-slate-400 font-semibold">
                Connect at least 4 dots • Slide finger across grid
              </p>
            </div>
          )}

          {/* Mode 2: PIN Keypad */}
          {activeMode === 'pin' && (
            <div className="space-y-4">
              <div className="flex items-center justify-center gap-3 py-2">
                {[0, 1, 2, 3, 4, 5].map((idx) => {
                  const filled = idx < pinInput.length;
                  if (idx >= 4 && pinInput.length <= 4) return null;
                  return (
                    <div
                      key={idx}
                      className={`w-4 h-4 rounded-full border-2 transition-all ${
                        filled
                          ? 'bg-amber-500 border-amber-500 scale-110 shadow-xs'
                          : 'bg-slate-100 border-slate-300'
                      }`}
                    />
                  );
                })}
              </div>

              <div className="grid grid-cols-3 gap-2.5 max-w-[260px] mx-auto">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => handlePinDigit(d)}
                    disabled={loading}
                    className="h-14 rounded-2xl bg-slate-50 hover:bg-amber-50 active:bg-amber-100 active:scale-95 text-xl font-black text-slate-800 transition-all border border-slate-200 shadow-xs"
                  >
                    {d}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setPinInput((p) => p.slice(0, -1))}
                  disabled={loading || pinInput.length === 0}
                  className="h-14 rounded-2xl bg-slate-100 hover:bg-slate-200 active:scale-95 flex items-center justify-center text-slate-600 disabled:opacity-40 border border-slate-200"
                  aria-label="Backspace"
                >
                  <Delete size={20} />
                </button>
                <button
                  type="button"
                  onClick={() => handlePinDigit('0')}
                  disabled={loading}
                  className="h-14 rounded-2xl bg-slate-50 hover:bg-amber-50 active:bg-amber-100 active:scale-95 text-xl font-black text-slate-800 transition-all border border-slate-200 shadow-xs"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={handlePinSubmit}
                  disabled={loading || pinInput.length < 4}
                  className="h-14 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 active:scale-95 disabled:opacity-40 text-xs font-black uppercase tracking-wider text-white flex items-center justify-center shadow-md shadow-amber-500/25"
                >
                  {loading ? '...' : 'Unlock'}
                </button>
              </div>
            </div>
          )}

          {/* Mode 3: Phone Lock (WebAuthn Fingerprint / Device Pattern / Face) */}
          {activeMode === 'phone' && (
            <div className="bg-slate-50 border border-slate-200/90 rounded-2xl p-5 text-center space-y-4">
              <div className="w-16 h-16 mx-auto rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600 shadow-xs">
                <Fingerprint size={34} />
              </div>
              <p className="text-xs text-slate-600 leading-relaxed font-semibold">
                Tap below to verify with your phone screen lock (Fingerprint, Face, or Phone Pattern).
              </p>
              <button
                type="button"
                onClick={handlePhoneUnlock}
                disabled={loading}
                className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 active:scale-95 font-black text-sm text-white shadow-lg shadow-emerald-500/25 flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Fingerprint size={18} />
                <span>{loading ? 'Verifying...' : 'Unlock with Phone Lock'}</span>
              </button>
            </div>
          )}

          {/* Mode 4: PWA Password */}
          {activeMode === 'password' && (
            <form onSubmit={handlePasswordSubmit} className="space-y-3">
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  value={passwordInput}
                  onChange={(e) => {
                    setPasswordInput(e.target.value);
                    setError(null);
                  }}
                  placeholder="Enter your password"
                  autoFocus
                  className="w-full pl-4 pr-11 py-3.5 rounded-2xl bg-slate-50 border border-slate-200 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 outline-none text-slate-900 placeholder:text-slate-400 font-bold text-sm transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                >
                  {showPass ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-amber-400 via-amber-500 to-orange-500 text-white font-black text-sm shadow-lg shadow-amber-500/25 active:scale-95 disabled:opacity-50"
              >
                {loading ? 'Checking...' : 'Unlock Screen'}
              </button>
            </form>
          )}

          {/* Quick Mode Switcher */}
          {availableModes.length > 1 && (
            <div className="pt-2 border-t border-slate-100">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 text-center mb-2">
                Unlock with another method
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {availableModes.map((m) => {
                  const Icon = m.icon;
                  const active = activeMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setActiveMode(m.id);
                        setError(null);
                        setPinInput('');
                      }}
                      className={`px-3 py-1.5 rounded-xl text-[11px] font-black flex items-center gap-1.5 transition-all active:scale-95 border ${
                        active
                          ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white border-amber-500 shadow-xs'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <Icon size={13} />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Footer */}
      <div className="relative z-10 text-center text-[10px] font-bold text-slate-400 pb-1">
        HDASE BINGO • Protected Staff Session
      </div>
    </div>
  );
}
