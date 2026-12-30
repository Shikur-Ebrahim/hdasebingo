import { useEffect, useState, useCallback, useRef } from 'react';
import WebApp from '@twa-dev/sdk';
import {
  Phone,
  Users,
  X,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sparkles,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import { getAuthHeaders } from '../lib/api';

const API_URL = import.meta.env.VITE_API_URL || '/api';

export interface OnboardingPopupStatus {
  enabled: boolean;
  popup_title: string;
  popup_message: string;
  has_phone: boolean;
  phone_number: string | null;
  has_joined_group: boolean;
  needs_phone: boolean;
  needs_group: boolean;
  should_show: boolean;
  group_handle: string;
  group_url: string;
}

interface UserOnboardingPopupProps {
  isOpen: boolean;
  status: OnboardingPopupStatus;
  language?: 'en' | 'am';
  onStatusUpdated: (next: OnboardingPopupStatus) => void;
  onClose: () => void;
}

const DEFAULT_TITLE_EN = 'Welcome to Hdase Bingo';
const DEFAULT_TITLE_AM = 'እንኳን ወደ ህዳሴ ቢንጎ በደህና መጡ';
const DEFAULT_MSG_EN =
  'Enter your phone number for instant support & account safety, and join our official Telegram group for live winner proofs and bonus drops!';
const DEFAULT_MSG_AM =
  'ፈጣን ድጋፍ ለማግኘት እና የአካውንትዎን ደህንነት ለመጠበቅ ስልክ ቁጥርዎን ያስገቡ፤ እንዲሁም የቀጥታ አሸናፊዎችን ማስረጃ እና የቦነስ ስጦታዎችን ለማግኘት ኦፊሴላዊ የቴሌግራም ግሩፓችንን ይቀላቀሉ!';

export default function UserOnboardingPopup({
  isOpen,
  status,
  language = 'am',
  onStatusUpdated,
  onClose,
}: UserOnboardingPopupProps) {
  const [phoneInput, setPhoneInput] = useState('');
  const [savingPhone, setSavingPhone] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [phoneSavedFlash, setPhoneSavedFlash] = useState(false);

  const [clickedJoin, setClickedJoin] = useState(false);
  const [verifyingGroup, setVerifyingGroup] = useState(false);
  const [groupHint, setGroupHint] = useState<string | null>(null);
  const [groupJoinedFlash, setGroupJoinedFlash] = useState(false);
  const autoVerifyInFlightRef = useRef(false);

  const isAm = language === 'am';

  const rawTitle = (status.popup_title || '').trim();
  const rawMessage = (status.popup_message || '').trim();
  const displayTitle = isAm
    ? (!rawTitle || rawTitle === DEFAULT_TITLE_EN ? DEFAULT_TITLE_AM : rawTitle)
    : (!rawTitle || rawTitle === DEFAULT_TITLE_AM ? DEFAULT_TITLE_EN : rawTitle);
  const displayMessage = isAm
    ? (!rawMessage || rawMessage === DEFAULT_MSG_EN ? DEFAULT_MSG_AM : rawMessage)
    : (!rawMessage || rawMessage === DEFAULT_MSG_AM ? DEFAULT_MSG_EN : rawMessage);

  const verifyGroupMembership = useCallback(
    async (explicitClicked?: boolean) => {
      if (autoVerifyInFlightRef.current || status.has_joined_group) return;
      autoVerifyInFlightRef.current = true;
      setVerifyingGroup(true);
      setGroupHint(null);
      try {
        const res = await fetch(`${API_URL}/player/onboarding/verify-group`, {
          method: 'POST',
          headers: getAuthHeaders(true),
          body: JSON.stringify({
            clicked_join: Boolean(explicitClicked ?? clickedJoin),
          }),
        });
        const data = await res.json();
        if (data?.status) {
          onStatusUpdated(data.status);
        }
        if (data?.joined) {
          setGroupJoinedFlash(true);
          if (typeof WebApp !== 'undefined') {
            WebApp.HapticFeedback?.notificationOccurred('success');
          }
          if (!data?.status?.needs_phone) {
            setTimeout(() => {
              onClose();
            }, 900);
          }
        } else if (data?.message) {
          setGroupHint(data.message);
        }
      } catch {
        // silent retry next focus
      } finally {
        setVerifyingGroup(false);
        autoVerifyInFlightRef.current = false;
      }
    },
    [clickedJoin, status.has_joined_group, onStatusUpdated, onClose]
  );

  // Automatically verify membership right when the user returns from Telegram Group screen
  useEffect(() => {
    if (!isOpen || !clickedJoin || status.has_joined_group) return;

    const handleReturn = () => {
      if (document.visibilityState === 'visible') {
        verifyGroupMembership(true);
      }
    };

    window.addEventListener('focus', handleReturn);
    document.addEventListener('visibilitychange', handleReturn);
    return () => {
      window.removeEventListener('focus', handleReturn);
      document.removeEventListener('visibilitychange', handleReturn);
    };
  }, [isOpen, clickedJoin, status.has_joined_group, verifyGroupMembership]);

  if (!isOpen) return null;

  const handleSavePhone = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneError(null);

    const trimmed = phoneInput.trim();
    if (!trimmed) {
      setPhoneError(
        isAm ? 'እባክዎ ስልክ ቁጥር ያስገቡ (ለምሳሌ 0996598686)' : 'Please enter your phone number (e.g. 0996598686)'
      );
      return;
    }

    setSavingPhone(true);
    try {
      const res = await fetch(`${API_URL}/player/onboarding/phone`, {
        method: 'POST',
        headers: getAuthHeaders(true),
        body: JSON.stringify({ phone_number: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Invalid phone number');
      }

      if (typeof WebApp !== 'undefined') {
        WebApp.HapticFeedback?.notificationOccurred('success');
      }
      setPhoneSavedFlash(true);
      if (data?.status) {
        onStatusUpdated(data.status);
        if (!data.status.needs_group) {
          setTimeout(() => {
            onClose();
          }, 900);
        }
      }
    } catch (err: any) {
      setPhoneError(err?.message || 'Please enter a valid Ethiopian phone number (e.g. 0996598686)');
    } finally {
      setSavingPhone(false);
    }
  };

  const handleJoinGroupClick = () => {
    setClickedJoin(true);
    setGroupHint(null);
    if (typeof WebApp !== 'undefined') {
      WebApp.HapticFeedback?.impactOccurred('medium');
    }

    const url = status.group_url || 'https://t.me/HdasebingoG';
    if (typeof WebApp !== 'undefined' && WebApp.openTelegramLink) {
      WebApp.openTelegramLink(url);
    } else {
      window.open(url, '_blank');
    }

    // Also run an automatic check shortly after in case Telegram updates immediately
    setTimeout(() => {
      verifyGroupMembership(true);
    }, 3500);
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-sm bg-white dark:bg-[#111729] rounded-3xl shadow-2xl border border-amber-200/80 dark:border-slate-700/80 overflow-hidden">
        {/* Vibrant top accent strip */}
        <div className="h-2 w-full bg-gradient-to-r from-amber-500 via-orange-500 to-emerald-500" />

        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300 hover:bg-slate-200 flex items-center justify-center active:scale-95 transition-all z-10"
          aria-label="Close"
        >
          <X size={16} />
        </button>

        {/* Header */}
        <div className="px-5 pt-5 pb-3 text-center space-y-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 dark:bg-amber-950/50 border border-amber-200/80 dark:border-amber-800/60 text-amber-700 dark:text-amber-300 text-[10px] font-black uppercase tracking-wider">
            <Sparkles size={11} className="text-amber-500" />
            <span>{isAm ? 'ጠቃሚ ማስታወቂያ' : 'Quick Setup'}</span>
          </div>

          <h3 className="text-lg font-black text-slate-900 dark:text-white leading-tight">
            {displayTitle}
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-300 font-semibold leading-relaxed">
            {displayMessage}
          </p>
        </div>

        <div className="px-4 pb-5 space-y-3">
          {/* 1. PHONE NUMBER SECTION — hidden automatically once saved */}
          {status.needs_phone && !phoneSavedFlash && (
            <form
              onSubmit={handleSavePhone}
              className="bg-gradient-to-br from-emerald-50/90 to-teal-50/70 dark:from-emerald-950/30 dark:to-teal-950/20 border border-emerald-200/90 dark:border-emerald-800/50 rounded-2xl p-3.5 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-black text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                  <Phone size={13} className="text-emerald-600" />
                  <span>{isAm ? 'ስልክ ቁጥርዎን ያስገቡ' : 'Enter Your Phone Number'}</span>
                </label>
                <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">🇪🇹 ETH</span>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="tel"
                  inputMode="tel"
                  value={phoneInput}
                  onChange={(e) => {
                    setPhoneInput(e.target.value);
                    setPhoneError(null);
                  }}
                  placeholder="0996598686"
                  className="flex-1 min-w-0 bg-white dark:bg-slate-900 border-2 border-emerald-200 dark:border-emerald-800 focus:border-emerald-500 rounded-xl px-3.5 py-2.5 text-sm font-black text-slate-900 dark:text-white placeholder:text-slate-400 outline-none tracking-wide"
                />
                <button
                  type="submit"
                  disabled={savingPhone}
                  className="shrink-0 h-[44px] px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-black text-xs shadow-md shadow-emerald-600/20 active:scale-95 disabled:opacity-60 transition-all flex items-center justify-center gap-1.5"
                >
                  {savingPhone ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <span>{isAm ? 'አስቀምጥ' : 'Save'}</span>
                  )}
                </button>
              </div>

              {phoneError && (
                <div className="flex items-start gap-1.5 text-[11px] font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/50 rounded-xl px-2.5 py-1.5">
                  <AlertCircle size={13} className="shrink-0 mt-0.5" />
                  <span>{phoneError}</span>
                </div>
              )}
            </form>
          )}

          {phoneSavedFlash && (
            <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-3 flex items-center justify-center gap-2 text-emerald-700 dark:text-emerald-300 text-xs font-black">
              <CheckCircle2 size={16} />
              <span>{isAm ? 'ስልክ ቁጥርዎ በተሳካ ሁኔታ ተቀምጧል!' : 'Phone number saved!'}</span>
            </div>
          )}

          {/* 2. JOIN OFFICIAL GROUP SECTION — hidden automatically once joined */}
          {status.needs_group && !groupJoinedFlash && (
            <div className="bg-gradient-to-br from-indigo-50/95 via-blue-50/80 to-sky-50/80 dark:from-indigo-950/40 dark:to-sky-950/30 border border-indigo-200/90 dark:border-indigo-800/60 rounded-2xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                    <Users size={15} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-black text-slate-900 dark:text-white leading-tight truncate">
                      {isAm ? 'ኦፊሴላዊ ግሩፕ ይቀላቀሉ' : 'Join Official Telegram Group'}
                    </p>
                    <p className="text-[10.5px] font-bold text-indigo-600 dark:text-indigo-300 truncate">
                      {status.group_handle}
                    </p>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleJoinGroupClick}
                className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-indigo-600 via-blue-600 to-sky-500 hover:from-indigo-500 hover:to-sky-400 text-white font-black text-xs shadow-lg shadow-indigo-600/25 active:scale-95 transition-all flex items-center justify-center gap-2"
              >
                <Users size={15} />
                <span>{isAm ? 'አሁኑኑ ግሩፑን ይቀላቀሉ' : 'Join Group Now'}</span>
                <ExternalLink size={13} className="opacity-80" />
              </button>

              {clickedJoin && (
                <button
                  type="button"
                  disabled={verifyingGroup}
                  onClick={() => verifyGroupMembership(true)}
                  className="w-full py-2 px-3 rounded-xl bg-white dark:bg-slate-800 border border-indigo-200 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 font-black text-[11px] active:scale-95 transition-all flex items-center justify-center gap-1.5"
                >
                  {verifyingGroup ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>{isAm ? 'በማረጋገጥ ላይ...' : 'Checking membership...'}</span>
                    </>
                  ) : (
                    <>
                      <RefreshCw size={12} />
                      <span>{isAm ? 'ተቀላቅያለሁ • አረጋግጥ' : "I've Joined • Verify Now"}</span>
                    </>
                  )}
                </button>
              )}

              {groupHint && (
                <p className="text-[10.5px] font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-xl px-2.5 py-1.5 text-center">
                  {groupHint}
                </p>
              )}
            </div>
          )}

          {groupJoinedFlash && (
            <div className="bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-2xl p-3 flex items-center justify-center gap-2 text-indigo-700 dark:text-indigo-300 text-xs font-black">
              <CheckCircle2 size={16} />
              <span>{isAm ? 'ግሩፑን በተሳካ ሁኔታ ተቀላቅለዋል!' : 'Joined official group!'}</span>
            </div>
          )}

          {/* Non-blocking dismiss button */}
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2 rounded-xl text-[11px] font-bold text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 active:scale-98 transition-all"
          >
            {isAm ? 'በኋላ ላይ' : 'Continue to Game • Later'}
          </button>
        </div>
      </div>
    </div>
  );
}
