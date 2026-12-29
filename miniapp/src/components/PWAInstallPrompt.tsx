import React, { useState, useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { Download, X, Share, PlusSquare, CheckCircle2, Smartphone } from 'lucide-react';

const APK_DOWNLOAD_URL = '/HdaseBingo.apk';
const APK_FILENAME = 'HdaseBingo.apk';

// ── Environment Detectors ──────────────────────────────────────
const isTelegramMiniApp = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    const tg = (window as any).Telegram?.WebApp;
    if (tg && (Boolean(tg.initData) || (tg.platform && tg.platform !== 'unknown' && tg.platform !== 'weba'))) {
      return true;
    }
    const ua = window.navigator.userAgent.toLowerCase();
    if (ua.includes('telegram') || ua.includes('tgwebapp')) {
      return true;
    }
  } catch {}
  return false;
};

const isNativeOrInstalled = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    if (Capacitor.isNativePlatform()) return true;
    const isStandaloneMedia = window.matchMedia('(display-mode: standalone)').matches;
    const isNavStandalone = (window.navigator as any).standalone === true;
    const isLocalInstalled = localStorage.getItem('hdase_pwa_installed') === 'true';
    return isStandaloneMedia || isNavStandalone || isLocalInstalled;
  } catch {}
  return false;
};

const startApkDownload = () => {
  if (typeof document === 'undefined') return;
  const link = document.createElement('a');
  link.href = APK_DOWNLOAD_URL;
  link.download = APK_FILENAME;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

export function PWAInstallPrompt() {
  const [shouldShow, setShouldShow] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [downloadingToast, setDownloadingToast] = useState(false);

  useEffect(() => {
    // Never show inside Capacitor native APK, Telegram Mini App, or standalone mode
    if (Capacitor.isNativePlatform() || isTelegramMiniApp() || isNativeOrInstalled()) {
      return;
    }

    const ua = window.navigator.userAgent.toLowerCase();
    const isIosDevice = /iphone|ipad|ipod/.test(ua) && !(window as any).MSStream;
    setIsIOS(isIosDevice);

    const dismissedAt = localStorage.getItem('hdase_apk_dismissed_at');
    const isRecentlyDismissed = dismissedAt && Date.now() - Number(dismissedAt) < 24 * 60 * 60 * 1000;

    const timer = setTimeout(() => {
      if (!isRecentlyDismissed && !isNativeOrInstalled() && !isTelegramMiniApp()) {
        setShouldShow(true);
      }
    }, 800);

    const handleTriggerInstall = () => {
      if (isIosDevice) {
        setShowGuideModal(true);
      } else {
        startApkDownload();
        setDownloadingToast(true);
        setShowGuideModal(true);
        setTimeout(() => setDownloadingToast(false), 5000);
      }
    };
    window.addEventListener('hdase-trigger-pwa-install', handleTriggerInstall);

    return () => {
      window.removeEventListener('hdase-trigger-pwa-install', handleTriggerInstall);
      clearTimeout(timer);
    };
  }, []);

  const handleInstallClick = () => {
    if (isIOS) {
      setShowGuideModal(true);
      return;
    }
    startApkDownload();
    setDownloadingToast(true);
    setShowGuideModal(true);
    setTimeout(() => setDownloadingToast(false), 5000);
  };

  const handleDismiss = (e: React.MouseEvent) => {
    e.stopPropagation();
    setShouldShow(false);
    localStorage.setItem('hdase_apk_dismissed_at', Date.now().toString());
  };

  if (Capacitor.isNativePlatform() || isTelegramMiniApp() || isNativeOrInstalled()) {
    return null;
  }

  return (
    <>
      {/* ─── DOWNLOAD STARTED TOAST ─── */}
      {downloadingToast && (
        <div className="fixed top-3 left-3 right-3 z-[60] animate-in fade-in slide-in-from-top-4 duration-300">
          <div className="bg-emerald-600 text-white p-3.5 rounded-2xl shadow-2xl flex items-center space-x-3 border border-emerald-400">
            <CheckCircle2 size={24} className="shrink-0 text-white" />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-black">HdaseBingo.apk በመውረድ ላይ ነው! (1.7 MB)</p>
              <p className="text-[10px] text-emerald-100">Tap the downloaded file to install the app.</p>
            </div>
          </div>
        </div>
      )}

      {/* ─── CLEAN CAPACITOR ANDROID APK INSTALL BANNER ─── */}
      {shouldShow && (
        <div className="sticky top-0 left-0 right-0 z-40 px-3 pt-2 pb-1 bg-slate-50 dark:bg-slate-900 animate-in fade-in slide-in-from-top-3 duration-300">
          <div
            onClick={handleInstallClick}
            className="cursor-pointer bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-950 text-white rounded-2xl p-2.5 shadow-lg border border-emerald-500/40 flex items-center justify-between gap-2.5 active:scale-[0.99] transition-transform"
          >
            {/* App Icon + Details */}
            <div className="flex items-center space-x-2.5 min-w-0">
              <div className="relative shrink-0">
                <img
                  src="/app-icon.png"
                  alt="Hdase Bingo App Icon"
                  className="w-11 h-11 rounded-xl object-contain bg-white p-0.5 border border-emerald-400/80 shadow-md"
                />
                <span className="absolute -bottom-1 -right-1 bg-emerald-500 text-white font-black text-[7.5px] px-1 rounded-full border border-white">
                  {isIOS ? 'APP' : 'APK'}
                </span>
              </div>
              <div className="min-w-0">
                <div className="flex items-center space-x-1.5">
                  <span className="font-black text-xs text-white truncate">HDASE BINGO</span>
                  <span className="bg-emerald-400/20 text-emerald-300 text-[8.5px] font-black px-1.5 py-0.2 rounded-full border border-emerald-400/30">
                    {isIOS ? 'iOS' : '1.7 MB'}
                  </span>
                </div>
                <p className="text-[10px] text-emerald-200/95 font-bold truncate">
                  {isIOS ? 'ወደ ስልክዎ ይጫኑ • Add to Home' : 'አንድሮይድ አፕ ይጫኑ • Android App'}
                </p>
                <p className="text-[9px] text-slate-300 truncate">
                  {isIOS ? 'ፈጣን አጨዋወት • Full Screen' : 'ፈጣን • ማሳወቂያ • Auto Update'}
                </p>
              </div>
            </div>

            {/* Direct APK Install Button */}
            <div className="flex items-center space-x-1.5 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleInstallClick();
                }}
                className="bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 active:scale-95 text-slate-950 px-3.5 py-2 rounded-xl font-black text-xs shadow-md shadow-emerald-500/25 flex items-center space-x-1.5 transition-all whitespace-nowrap"
              >
                <Download size={13} strokeWidth={3} />
                <span>ጫን / Install</span>
              </button>
              <button
                type="button"
                onClick={handleDismiss}
                className="w-7 h-7 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center active:scale-95 transition-all"
                title="Dismiss"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── SIMPLE INSTALL STEPS MODAL (Android APK or iOS Safari fallback) ─── */}
      {showGuideModal && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm z-[70] flex items-end sm:items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 w-full max-w-sm shadow-2xl border border-slate-100 dark:border-slate-800 animate-in slide-in-from-bottom-6 duration-200 space-y-4">
            {/* Header */}
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center space-x-3">
                <img
                  src="/app-icon.png"
                  alt="App Icon"
                  className="w-11 h-11 rounded-2xl object-contain bg-white p-0.5 border border-emerald-400 shadow-md"
                />
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">Hdase Bingo ጫን</h3>
                  <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold">
                    {isIOS ? 'Add to Home Screen' : 'Android App (1.7 MB APK)'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 flex items-center justify-center"
              >
                <X size={16} />
              </button>
            </div>

            {/* Steps */}
            <div className="space-y-2.5 py-1">
              {isIOS ? (
                <>
                  <div className="flex items-start space-x-3 bg-amber-50/70 dark:bg-slate-800/60 p-2.5 rounded-2xl border border-amber-200/60 dark:border-slate-700">
                    <div className="w-7 h-7 rounded-xl bg-amber-500 text-white flex items-center justify-center font-black text-xs shrink-0">1</div>
                    <div className="text-xs">
                      <p className="font-black text-slate-800 dark:text-slate-200">
                        በ Safari ታችኛ ክፍል ያለውን <Share size={13} className="inline text-blue-500 mx-0.5" /> <span className="text-blue-600 font-bold">Share</span> ቁልፍ ይጫኑ
                      </p>
                      <p className="text-[10px] text-slate-400">Tap the Share icon at the bottom of Safari</p>
                    </div>
                  </div>
                  <div className="flex items-start space-x-3 bg-amber-50/70 dark:bg-slate-800/60 p-2.5 rounded-2xl border border-amber-200/60 dark:border-slate-700">
                    <div className="w-7 h-7 rounded-xl bg-amber-500 text-white flex items-center justify-center font-black text-xs shrink-0">2</div>
                    <div className="text-xs">
                      <p className="font-black text-slate-800 dark:text-slate-200">
                        <PlusSquare size={13} className="inline text-slate-700 dark:text-slate-300 mx-0.5" /> <span className="font-black">"Add to Home Screen"</span> ይምረጡ
                      </p>
                      <p className="text-[10px] text-slate-400">Scroll down and tap "Add to Home Screen"</p>
                    </div>
                  </div>
                  <div className="flex items-start space-x-3 bg-amber-50/70 dark:bg-slate-800/60 p-2.5 rounded-2xl border border-amber-200/60 dark:border-slate-700">
                    <div className="w-7 h-7 rounded-xl bg-amber-500 text-white flex items-center justify-center font-black text-xs shrink-0">3</div>
                    <div className="text-xs">
                      <p className="font-black text-slate-800 dark:text-slate-200">
                        በላይኛው ቀኝ ጥግ <span className="text-blue-600 font-black">"Add"</span> ይጫኑ
                      </p>
                      <p className="text-[10px] text-slate-400">Tap "Add" in the top right corner</p>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-start space-x-3 bg-emerald-50/70 dark:bg-slate-800/60 p-2.5 rounded-2xl border border-emerald-200/60 dark:border-slate-700">
                    <div className="w-7 h-7 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-black text-xs shrink-0">1</div>
                    <div className="text-xs">
                      <p className="font-black text-slate-800 dark:text-slate-200">
                        <span className="text-emerald-700 dark:text-emerald-400">HdaseBingo.apk</span> ማውረድ ጀምሯል
                      </p>
                      <p className="text-[10px] text-slate-400">Download started — tap "Open" when finished</p>
                    </div>
                  </div>
                  <div className="flex items-start space-x-3 bg-emerald-50/70 dark:bg-slate-800/60 p-2.5 rounded-2xl border border-emerald-200/60 dark:border-slate-700">
                    <div className="w-7 h-7 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-black text-xs shrink-0">2</div>
                    <div className="text-xs">
                      <p className="font-black text-slate-800 dark:text-slate-200">
                        <Smartphone size={13} className="inline text-emerald-600 mx-0.5" /> <span className="font-black">"Install"</span> (ጫን) የሚለውን ይጫኑ
                      </p>
                      <p className="text-[10px] text-slate-400">Allow "Install unknown apps" once if Android asks</p>
                    </div>
                  </div>
                  <div className="flex items-start space-x-3 bg-emerald-50/70 dark:bg-slate-800/60 p-2.5 rounded-2xl border border-emerald-200/60 dark:border-slate-700">
                    <div className="w-7 h-7 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-black text-xs shrink-0">3</div>
                    <div className="text-xs">
                      <p className="font-black text-slate-800 dark:text-slate-200">
                        አፑን ከፍተው <span className="text-emerald-700 dark:text-emerald-400">"Allow"</span> (ማሳወቂያ) ይፍቀዱ!
                      </p>
                      <p className="text-[10px] text-slate-400">Open the app & tap Allow for instant alerts</p>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="space-y-2">
              {!isIOS && (
                <a
                  href={APK_DOWNLOAD_URL}
                  download={APK_FILENAME}
                  className="w-full py-2.5 bg-gradient-to-r from-emerald-500 to-teal-500 hover:brightness-105 text-white font-black text-xs rounded-xl shadow-md flex items-center justify-center gap-1.5 active:scale-95 transition-all"
                >
                  <Download size={14} strokeWidth={2.8} />
                  <span>እንደገና አውርድ / Download APK</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                className="w-full py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs rounded-xl active:scale-95 transition-all text-center"
              >
                ተረድቻለሁ / Got it!
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// Global trigger function
export function triggerPWAInstall() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hdase-trigger-pwa-install'));
  }
}
