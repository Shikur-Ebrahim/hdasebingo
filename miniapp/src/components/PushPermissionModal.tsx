import { useEffect, useState, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { Bell, Gift, Zap, Trophy, CheckCircle2, X, ShieldCheck } from 'lucide-react';
import { useGameStore } from '../store/gameStore';

const API_URL = import.meta.env.VITE_API_URL || 'https://hdasebingo.com/api';
const DISMISS_SESSION_KEY = 'hdase_push_prompt_dismissed_session';

export function PushPermissionModal() {
  const { user, language } = useGameStore();
  const isAm = language === 'am';

  const [visible, setVisible] = useState(false);
  const [status, setStatus] = useState<'prompt' | 'denied' | 'granted' | 'checking'>('checking');
  const [busy, setBusy] = useState(false);
  const [enabledToast, setEnabledToast] = useState(false);
  const listenersReadyRef = useRef(false);
  const telegramIdRef = useRef<string | null>(null);

  telegramIdRef.current = user?.telegram_id ? String(user.telegram_id) : null;

  const registerTokenOnServer = async (token: string) => {
    if (!token) return;
    try {
      localStorage.setItem('hdase_fcm_token', token);
      await fetch(`${API_URL}/broadcast/push/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          telegram_id: telegramIdRef.current,
          platform: Capacitor.getPlatform(),
        }),
      });
    } catch {
      // silent retry on next open
    }
  };

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let cancelled = false;
    const handles: Array<{ remove: () => Promise<void> }> = [];

    const init = async () => {
      try {
        await PushNotifications.createChannel({
          id: 'hdase_bingo_alerts',
          name: 'Hdase Bingo Alerts',
          description: 'Broadcast announcements, bonuses, and game alerts',
          importance: 5,
          sound: 'default',
          vibration: true,
        }).catch(() => {});

        if (!listenersReadyRef.current) {
          listenersReadyRef.current = true;
          const regH = await PushNotifications.addListener('registration', async (tokenData) => {
            if (tokenData?.value) {
              await registerTokenOnServer(tokenData.value);
            }
          });
          const errH = await PushNotifications.addListener('registrationError', () => {});
          handles.push(regH, errH);
        }

        const perm = await PushNotifications.checkPermissions();
        if (cancelled) return;

        if (perm.receive === 'granted') {
          setStatus('granted');
          setVisible(false);
          await PushNotifications.register();
          const savedToken = localStorage.getItem('hdase_fcm_token');
          if (savedToken && telegramIdRef.current) {
            await registerTokenOnServer(savedToken);
          }
          return;
        }

        const dismissed = sessionStorage.getItem(DISMISS_SESSION_KEY) === '1';
        if (perm.receive === 'denied') {
          setStatus('denied');
          if (!dismissed) setVisible(true);
        } else {
          setStatus('prompt');
          if (!dismissed) {
            // Slight delay so the Home screen renders cleanly first
            setTimeout(() => {
              if (!cancelled) setVisible(true);
            }, 800);
          }
        }
      } catch {
        setStatus('granted');
      }
    };

    void init();

    return () => {
      cancelled = true;
      handles.forEach((h) => h.remove?.().catch(() => {}));
      if (handles.length > 0) listenersReadyRef.current = false;
    };
  }, [user?.telegram_id]);

  // Also ensure already-granted tokens stay synced with telegram_id once user loads
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    if (status === 'granted' && user?.telegram_id) {
      const saved = localStorage.getItem('hdase_fcm_token');
      if (saved) {
        void registerTokenOnServer(saved);
      }
    }
  }, [status, user?.telegram_id]);

  if (!Capacitor.isNativePlatform()) return null;

  const handleAllow = async () => {
    setBusy(true);
    try {
      const res = await PushNotifications.requestPermissions();
      if (res.receive === 'granted') {
        setStatus('granted');
        await PushNotifications.register();
        setVisible(false);
        setEnabledToast(true);
        setTimeout(() => setEnabledToast(false), 3000);
      } else {
        setStatus('denied');
      }
    } catch {
      // ignore
    } finally {
      setBusy(false);
    }
  };

  const handleDismiss = () => {
    try {
      sessionStorage.setItem(DISMISS_SESSION_KEY, '1');
    } catch {}
    setVisible(false);
  };

  return (
    <>
      {/* Success Toast when enabled */}
      {enabledToast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[120] bg-emerald-600 text-white px-4 py-2.5 rounded-2xl shadow-xl flex items-center gap-2 text-xs font-black whitespace-nowrap animate-bounce">
          <CheckCircle2 size={16} className="shrink-0" />
          <span>{isAm ? 'ማሳወቂያዎች በተሳካ ሁኔታ ተከፍተዋል!' : 'Notifications enabled!'}</span>
        </div>
      )}

      {/* Attractive Bilingual Push Permission Modal */}
      {visible && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm">
          <div className="relative w-full max-w-[340px] rounded-3xl overflow-hidden bg-white dark:bg-[#0f172a] border border-amber-200/80 dark:border-amber-500/30 shadow-2xl">
            {/* Close button */}
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Close"
              className="absolute top-3 right-3 z-10 w-8 h-8 rounded-full bg-slate-100/90 dark:bg-slate-800/90 text-slate-500 dark:text-slate-300 flex items-center justify-center active:scale-90 transition-transform"
            >
              <X size={16} />
            </button>

            {/* Top glowing header */}
            <div className="pt-7 pb-5 px-5 text-center bg-gradient-to-b from-amber-50 via-orange-50/40 to-transparent dark:from-amber-950/40 dark:via-slate-900/60 dark:to-transparent">
              <div className="relative mx-auto w-20 h-20 flex items-center justify-center mb-3">
                <span className="absolute inset-0 rounded-full bg-amber-400/30 animate-ping" />
                <div className="relative w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-400 via-orange-500 to-amber-600 shadow-lg shadow-amber-500/40 flex items-center justify-center text-white">
                  <Bell size={32} className="drop-shadow" strokeWidth={2.4} />
                </div>
              </div>

              <h2 className="text-lg font-black text-slate-900 dark:text-white leading-snug">
                {status === 'denied'
                  ? (isAm ? 'ማሳወቂያዎች ተዘግተዋል' : 'Notifications Are Off')
                  : (isAm ? 'ማሳወቂያዎችን ይፍቀዱ!' : 'Allow Notifications!')}
              </h2>
              <p className="mt-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
                {status === 'denied'
                  ? (isAm
                      ? 'ቦነስ፣ የዲፖዚት ማረጋገጫ እና አስፈላጊ መልዕክቶችን ለማግኘት እባክዎ ከስልክዎ Settings → Apps → Hdase Bingo → Notifications ያብሩ።'
                      : 'To receive bonus drops, deposit updates & announcements, please turn on Notifications in Phone Settings → Apps → Hdase Bingo.')
                  : (isAm
                      ? 'አዲስ ቦነስ፣ ልዩ ሽልማቶች እና የጨዋታ መልዕክቶች በቀጥታ እንዲደርስዎ ማሳወቂያ ይፍቀዱ።'
                      : 'Get instant alerts for bonus drops, deposit approvals, and live Bingo promos.')}
              </p>
            </div>

            {/* Benefits list */}
            {status !== 'denied' && (
              <div className="px-5 pb-4 space-y-2">
                <div className="flex items-center gap-2.5 p-2.5 rounded-xl bg-amber-50/70 dark:bg-slate-800/60 border border-amber-100 dark:border-slate-700/60">
                  <Gift size={16} className="text-amber-500 shrink-0" />
                  <span className="text-[11.5px] font-bold text-slate-700 dark:text-slate-200">
                    {isAm ? 'ነፃ ቦነስ እና ልዩ ሽልማቶች' : 'Instant flash bonuses & promos'}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 p-2.5 rounded-xl bg-emerald-50/70 dark:bg-slate-800/60 border border-emerald-100 dark:border-slate-700/60">
                  <Zap size={16} className="text-emerald-500 shrink-0" />
                  <span className="text-[11.5px] font-bold text-slate-700 dark:text-slate-200">
                    {isAm ? 'ፈጣን የዲፖዚት እና ዊዝድሮዋል መልዕክት' : 'Live deposit & payout alerts'}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 p-2.5 rounded-xl bg-sky-50/70 dark:bg-slate-800/60 border border-sky-100 dark:border-slate-700/60">
                  <Trophy size={16} className="text-sky-500 shrink-0" />
                  <span className="text-[11.5px] font-bold text-slate-700 dark:text-slate-200">
                    {isAm ? 'አስፈላጊ የህዳሴ ቢንጎ ማስታወቂያዎች' : 'Important Hdase Bingo updates'}
                  </span>
                </div>
              </div>
            )}

            {/* Action buttons */}
            <div className="px-5 pb-5 space-y-2">
              {status !== 'denied' ? (
                <button
                  type="button"
                  onClick={handleAllow}
                  disabled={busy}
                  className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-amber-500 hover:brightness-105 active:scale-[0.98] text-white font-black text-sm shadow-lg shadow-amber-500/35 flex items-center justify-center gap-2 transition-all disabled:opacity-60"
                >
                  <Bell size={17} />
                  <span>
                    {busy
                      ? (isAm ? 'በመክፈት ላይ...' : 'Enabling...')
                      : (isAm ? '🔔 ማሳወቂያ ፍቀድ • Allow' : '🔔 Allow Notifications')}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleAllow}
                  disabled={busy}
                  className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 active:scale-[0.98] text-white font-black text-xs shadow-lg shadow-emerald-500/25 flex items-center justify-center gap-2 transition-all"
                >
                  <ShieldCheck size={16} />
                  <span>{isAm ? 'እንደገና ሞክር • Try Again' : 'Try Again'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleDismiss}
                className="w-full py-2.5 rounded-xl text-xs font-bold text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 active:scale-95 transition-all"
              >
                {isAm ? 'በኋላ' : 'Not Now'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
