import { useEffect, useRef, useState } from 'react';
import { MemoryRouter, Routes, Route, Link, useLocation, Navigate, useNavigate } from 'react-router-dom';
import { Gamepad2, BookOpen, Trophy, User, Headphones, ShieldAlert, MessageCircle, Gift } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { PushNotifications } from '@capacitor/push-notifications';
import WebApp from '@twa-dev/sdk';
import { useGameStore } from './store/gameStore';
import { syncManifestWithRoom } from './lib/pwa';
import { t } from './lib/translations';
import { supabase } from './lib/supabase';

import Home from './pages/Home';
import Deposit from './pages/Deposit';
import Withdraw from './pages/Withdraw';
import Profile from './pages/Profile';
import Admin from './pages/Admin';
import Worker from './pages/Worker';
import BingoGame from './pages/BingoGame';
import AdminBingoGames from './pages/AdminBingoGames';
import Leaderboard from './pages/Leaderboard';
import Rules from './pages/Rules';
import Support from './pages/Support';
import AdminHdaseQr from './pages/AdminHdaseQr';
import AdminChannelProofs from './pages/AdminChannelProofs';
import AdminAgencyWithdrawalFee from './pages/AdminAgencyWithdrawalFee';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PWAInstallPrompt } from './components/PWAInstallPrompt';
import { PWAAuthModal } from './components/PWAAuthModal';
import { StaffLockOverlay } from './components/StaffLockOverlay';
import { StaffSecurityModal } from './components/StaffSecurityModal';

// Show/hide Telegram's native Back button based on route depth
// Uses a stable ref so we NEVER register multiple onClick handlers
function TelegramBackButton() {
  const location = useLocation();
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  const isRoot =
    location.pathname === '/' ||
    location.pathname === '/admin' ||
    location.pathname === '/worker' ||
    location.pathname === '/agent' ||
    location.pathname === '/promoter' ||
    location.pathname === '/inviter' ||
    location.pathname === '/join';

  useEffect(() => {
    if (!WebApp?.BackButton) return;

    // Single stable handler — registered once, never duplicated
    const handler = () => { navigateRef.current(-1); };

    if (isRoot) {
      WebApp.BackButton.hide();
      WebApp.BackButton.offClick(handler);
    } else {
      // Clear previous, then set fresh — prevents stacking
      WebApp.BackButton.offClick(handler);
      WebApp.BackButton.onClick(handler);
      WebApp.BackButton.show();
    }

    return () => { WebApp.BackButton.offClick(handler); };
  }, [isRoot]);

  // Native Android hardware Back button support (Capacitor only — zero effect on Telegram/Web)
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let handle: { remove: () => Promise<void> } | null = null;
    CapApp.addListener('backButton', ({ canGoBack }) => {
      if (!isRoot && canGoBack) {
        navigateRef.current(-1);
      } else if (!isRoot) {
        navigateRef.current('/');
      } else {
        CapApp.exitApp();
      }
    }).then((h) => {
      handle = h;
    }).catch(() => {});

    return () => {
      handle?.remove?.().catch(() => {});
    };
  }, [isRoot]);

  return null;
}

function Navigation() {
  const location = useLocation();
  const { user, isProfileOpen, setProfileOpen, language, setAuthModalOpen, activeBonusDrop } = useGameStore();
  const [highlightRulesNav, setHighlightRulesNav] = useState(false);

  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const onHighlight = () => {
      setHighlightRulesNav(true);
      if (t) clearTimeout(t);
      t = setTimeout(() => setHighlightRulesNav(false), 5000);
    };
    window.addEventListener('hdase_highlight_rules_nav', onHighlight);
    return () => {
      window.removeEventListener('hdase_highlight_rules_nav', onHighlight);
      if (t) clearTimeout(t);
    };
  }, []);

  // Hide the player bottom navigation if the user is an Admin, Worker, Agent, Promoter, Inviter, or on the Join landing page
  if (user?.role === 'admin' || user?.role === 'worker' || user?.role === 'agent' || user?.role === 'promoter' || user?.role === 'inviter' || location.pathname === '/join') {
    return null;
  }

  const showBonusTab = Boolean(
    (activeBonusDrop &&
      (activeBonusDrop.status === 'active' || activeBonusDrop.status === 'scheduled')) ||
    location.pathname === '/bonus'
  );

  const navItems: Array<{ path: string; label: string; icon: any; isBonus?: boolean }> = [
    { path: '/', label: t[language].nav.games, icon: Gamepad2 },
    { path: '/rules', label: t[language].nav.rules, icon: BookOpen },
    { path: '/leaderboard', label: t[language].nav.leaderboard, icon: Trophy },
    ...(showBonusTab ? [{ path: '/bonus', label: t[language].nav.bonus, icon: Gift, isBonus: true }] : []),
    { path: '#', label: t[language].nav.profile, icon: User },
  ];

  return (
    <div className="fixed bottom-0 left-0 right-0 bg-white/95 dark:bg-[#090e1c]/95 backdrop-blur-lg border-t border-gray-200 dark:border-slate-800/80 pb-safe z-40 transition-colors">
      <div className="flex justify-around items-center h-16">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isProfileTab = item.icon === User;
          const isRulesTab = item.path === '/rules';
          const isRulesHighlighted = isRulesTab && highlightRulesNav;
          const isActive = isProfileTab ? isProfileOpen : (!isProfileOpen && location.pathname === item.path);
          const hasUnclaimedBonus = Boolean(
            item.isBonus &&
              activeBonusDrop &&
              activeBonusDrop.status === 'active' &&
              !activeBonusDrop.already_claimed &&
              !activeBonusDrop.all_claimed &&
              activeBonusDrop.remaining_claims > 0
          );
          const hasScheduledBonus = Boolean(
            item.isBonus && activeBonusDrop && activeBonusDrop.status === 'scheduled'
          );
          
          return (
            <Link
              key={item.path + item.label}
              to={isProfileTab ? location.pathname : item.path}
              onClick={(e) => {
                if (isRulesTab) setHighlightRulesNav(false);
                if (isProfileTab) {
                  e.preventDefault();
                  setProfileOpen(true);
                } else if (item.path === '/deposit' && !user && !WebApp?.initData) {
                  e.preventDefault();
                  setAuthModalOpen(true);
                } else {
                  setProfileOpen(false);
                }
              }}
              className={`relative flex flex-col items-center justify-center w-full h-full space-y-1 transition-all ${
                isRulesHighlighted
                  ? 'text-amber-500 dark:text-amber-400 scale-110'
                  : isActive
                  ? 'text-yellow-600 dark:text-yellow-500'
                  : item.isBonus
                  ? 'text-orange-500 dark:text-amber-400'
                  : 'text-gray-400 dark:text-slate-500 hover:text-gray-600 dark:hover:text-slate-300'
              }`}
            >
              {isRulesHighlighted && (
                <span className="absolute inset-x-2 inset-y-1.5 rounded-2xl bg-amber-400/20 dark:bg-amber-500/20 border border-amber-400/60 shadow-[0_0_16px_rgba(245,158,11,0.55)] animate-pulse pointer-events-none" />
              )}
              <div className="relative">
                <Icon size={24} strokeWidth={isActive ? 2.5 : 2} className={hasUnclaimedBonus && !isActive ? 'animate-bounce' : ''} />
                {(hasUnclaimedBonus || hasScheduledBonus) && (
                  <span className="absolute -top-0.5 -right-1 flex h-2.5 w-2.5">
                    <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${hasScheduledBonus ? 'bg-amber-400' : 'bg-rose-400'}`}></span>
                    <span className={`relative inline-flex rounded-full h-2.5 w-2.5 border border-white dark:border-slate-900 ${hasScheduledBonus ? 'bg-amber-500' : 'bg-rose-500'}`}></span>
                  </span>
                )}
              </div>
              <span className={`text-[10px] ${item.isBonus ? 'font-black' : 'font-medium'}`}>{item.label}</span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function RoleRouter() {
  const { user, loading } = useGameStore();
  
  // Show spinner while user is loading (prevents blank flash)
  if (!user && loading) {
    return (
      <div className="h-screen flex items-center justify-center bg-slate-50">
        <div className="w-10 h-10 border-4 border-yellow-400 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }
  
  if (user?.role === 'admin') {
    return <Navigate to="/admin" replace />;
  }
  
  if (user?.role === 'worker') {
    return <Navigate to="/worker" replace />;
  }

  if (user?.role === 'agent') {
    return <Navigate to="/agent" replace />;
  }

  if (user?.role === 'promoter') {
    return <Navigate to="/promoter" replace />;
  }

  if (user?.role === 'inviter') {
    return <Navigate to="/inviter" replace />;
  }

  // Default user role sees the normal bingo home page
  return <Home />;
}



import AdminDepositMethods from './pages/AdminDepositMethods';
import AdminWithdrawalMethods from './pages/AdminWithdrawalMethods';
import AdminUserWithdrawalFee from './pages/AdminUserWithdrawalFee';
import AdminAudit from './pages/AdminAudit';
import AdminDeposits from './pages/AdminDeposits';
import AdminWithdrawals from './pages/AdminWithdrawals';
import AdminAgentWithdrawals from './pages/AdminAgentWithdrawals';
import AdminAgentBanks from './pages/AdminAgentBanks';
import AdminSettings from './pages/AdminSettings';
import AdminRoomRanking from './pages/AdminRoomRanking';
import AdminSystemPro from './pages/AdminSystemPro';
import AdminHdaseBingo from './pages/AdminHdaseBingo';
import AdminLoyaltyRewards from './pages/AdminLoyaltyRewards';
import AdminUsers from './pages/AdminUsers';
import AdminWorkers from './pages/AdminWorkers';
import AdminBroadcast from './pages/AdminBroadcast';
import AdminAgents from './pages/AdminAgents';
import AdminPromoters from './pages/AdminPromoters';
import AdminInviters from './pages/AdminInviters';
import AdminSupportVideos from './pages/AdminSupportVideos';
import AdminSocialMedia from './pages/AdminSocialMedia';
import AdminBonus from './pages/AdminBonus';
import AdminTargetedWinners from './pages/AdminTargetedWinners';
import Bonus from './pages/Bonus';
import SupportVideos from './pages/SupportVideos';
import Agent from './pages/Agent';
import Promoter from './pages/Promoter';
import Inviter from './pages/Inviter';
import RoomJoinLanding from './pages/RoomJoinLanding';



import DepositHistory from './pages/DepositHistory';
import WithdrawHistory from './pages/WithdrawHistory';
import Transfer from './pages/Transfer';
import Invite from './pages/Invite';
import InvitedPeople from './pages/InvitedPeople';

function App() {
  const { user, fetchUser, fetchRooms, fetchActiveBonusDrop, refreshBalance, subscribeToBalance, isDarkMode, isBlocked, setProfileOpen, logoutPwa, setAuthModalOpen, staffLockConfig, isStaffLocked, lockStaffScreen } = useGameStore();
  const [supportUsername, setSupportUsername] = useState<string>('');
  const [isAppInitializing, setIsAppInitializing] = useState(true);

  // Native Firebase Push Notifications (Capacitor APK only — zero effect on Telegram/Web)
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let regHandle: { remove: () => Promise<void> } | null = null;
    let errHandle: { remove: () => Promise<void> } | null = null;
    let cancelled = false;

    const apiBase = import.meta.env.VITE_API_URL || 'https://hdasebingo.com/api';

    const setupPush = async () => {
      try {
        await PushNotifications.createChannel({
          id: 'hdase_bingo_alerts',
          name: 'Hdase Bingo Alerts',
          description: 'Broadcast announcements, bonuses, and game alerts',
          importance: 5,
          sound: 'default',
          vibration: true,
        }).catch(() => {});

        let perm = await PushNotifications.checkPermissions();
        if (perm.receive === 'prompt') {
          perm = await PushNotifications.requestPermissions();
        }
        if (perm.receive !== 'granted' || cancelled) return;

        regHandle = await PushNotifications.addListener('registration', async (tokenData) => {
          try {
            const token = tokenData?.value;
            if (!token) return;
            localStorage.setItem('hdase_fcm_token', token);
            await fetch(`${apiBase}/broadcast/push/register`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                token,
                telegram_id: user?.telegram_id || null,
                platform: Capacitor.getPlatform(),
              }),
            });
          } catch {}
        });

        errHandle = await PushNotifications.addListener('registrationError', () => {});
        await PushNotifications.register();
      } catch {}
    };

    void setupPush();

    return () => {
      cancelled = true;
      regHandle?.remove?.().catch(() => {});
      errHandle?.remove?.().catch(() => {});
    };
  }, [user?.telegram_id]);

  // Live Flash Bonus Drops monitor (immediate + realtime + 15s schedule check)
  useEffect(() => {
    fetchActiveBonusDrop();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchActiveBonusDrop();
      }
    }, 15000);

    const bonusChannel = supabase
      .channel(`bonus-drops-live-${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bonus_drops' }, () => {
        fetchActiveBonusDrop();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bonus_drop_claims' }, () => {
        fetchActiveBonusDrop();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'settings' }, (payload: any) => {
        const key = payload?.new?.key || payload?.old?.key;
        if (key === 'bonus_drops_store' || key === 'bonus_drop_claims_store') {
          fetchActiveBonusDrop();
        }
      })
      .subscribe();

    return () => {
      clearInterval(timer);
      supabase.removeChannel(bonusChannel);
    };
  }, [fetchActiveBonusDrop, user?.telegram_id]);

  // Optional Idle Screen Lock for Admin & Worker (locks screen with PIN / Pattern / Phone Lock — NEVER logs out)
  useEffect(() => {
    const isStaff = user?.role === 'admin' || user?.role === 'worker';
    const autoLockMinutes = Number(staffLockConfig?.auto_lock_minutes || 0);
    if (!isStaff || !autoLockMinutes || autoLockMinutes <= 0 || isStaffLocked) return;

    const timeoutMs = autoLockMinutes * 60 * 1000;
    let lastActivity = Date.now();
    const bump = () => {
      lastActivity = Date.now();
    };
    const events = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, bump, { passive: true }));

    const timer = setInterval(() => {
      if (Date.now() - lastActivity >= timeoutMs) {
        lockStaffScreen();
      }
    }, 5000);

    return () => {
      clearInterval(timer);
      events.forEach((ev) => window.removeEventListener(ev, bump));
    };
  }, [user?.id, user?.role, staffLockConfig?.auto_lock_minutes, isStaffLocked, lockStaffScreen]);

  // Global Realtime Balance Sync & Fast 2.5s Heartbeat
  useEffect(() => {
    if (!user?.telegram_id && !user?.id) return;

    // 1. Subscribe to Realtime WebSocket
    const unsub = subscribeToBalance();

    // 2. Fallback Heartbeat Polling (every 15s) - Realtime WebSocket + focus listener already sync balance instantly
    const heartbeatTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        refreshBalance();
      }
    }, 15000);

    // 3. Instant refresh on app focus / tab visibility / network reconnect
    const handleFocusOrVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        refreshBalance();
        fetchUser();
      }
    };

    window.addEventListener('focus', handleFocusOrVisible);
    window.addEventListener('online', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);

    return () => {
      unsub();
      clearInterval(heartbeatTimer);
      window.removeEventListener('focus', handleFocusOrVisible);
      window.removeEventListener('online', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [user?.telegram_id, user?.id, subscribeToBalance, refreshBalance, fetchUser]);

  useEffect(() => {
    WebApp.ready();
    WebApp.expand();
    // Always start with profile closed (prevent persisted open state)
    setProfileOpen(false);

    // Capture agent room invite start_param if present
    try {
      let detectedRoomId: string | null = null;
      let detectedPromoterRef: string | null = null;
      let launchStartKey = '';
      if (typeof WebApp !== 'undefined' && WebApp.initDataUnsafe?.start_param) {
        const sp = String(WebApp.initDataUnsafe.start_param).trim();
        launchStartKey = sp;
        if (sp.includes('ref_')) {
          const m = sp.match(/ref_([a-zA-Z0-9-]+)/);
          if (m) detectedPromoterRef = `ref_${m[1]}`;
        }
        if (/^\d+$/.test(sp)) {
          if (Number(sp) >= 1000000) {
            detectedPromoterRef = `ref_${sp}`;
          } else {
            localStorage.setItem('hdase_social_campaign', sp);
          }
        } else if (sp.includes('sm_')) {
          const smM = sp.match(/sm_(\d+)/);
          if (smM) localStorage.setItem('hdase_social_campaign', smM[1]);
        }
        if (sp.includes('room_')) {
          const m = sp.match(/room_([a-zA-Z0-9-]+)/);
          if (m) detectedRoomId = m[1];
        }
        if (!detectedRoomId && !detectedPromoterRef && !/^\d+$/.test(sp) && !sp.includes('sm_')) {
          if (sp.startsWith('room_')) {
            detectedRoomId = sp.replace('room_', '');
          } else if (sp.startsWith('ref_')) {
            detectedPromoterRef = sp;
          } else {
            detectedRoomId = sp;
          }
        }
      }
      if (!detectedRoomId && !detectedPromoterRef && typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        let qStart = params.get('room') || params.get('startapp') || params.get('start') || params.get('tgWebAppStartParam') || params.get('ref');
        const qRef = params.get('ref') || params.get('promoter');
        const qRoom = params.get('room');
        if (!launchStartKey) launchStartKey = qRoom || qStart || qRef || '';
        if (qRoom) {
          detectedRoomId = qRoom.replace('room_', '');
        }
        if (qRef) {
          detectedPromoterRef = qRef.startsWith('ref_') ? qRef : `ref_${qRef}`;
        }
        if (!detectedRoomId && !detectedPromoterRef && window.location.hash) {
          const hashStr = window.location.hash.startsWith('#') ? window.location.hash.substring(1) : window.location.hash;
          const hashParams = new URLSearchParams(hashStr);
          qStart = hashParams.get('tgWebAppStartParam') || hashParams.get('room') || hashParams.get('startapp') || hashParams.get('start') || hashParams.get('ref');
          const hRef = hashParams.get('ref') || hashParams.get('promoter');
          const hRoom = hashParams.get('room');
          if (!launchStartKey) launchStartKey = hRoom || qStart || hRef || '';
          if (hRoom) detectedRoomId = hRoom.replace('room_', '');
          if (hRef) detectedPromoterRef = hRef.startsWith('ref_') ? hRef : `ref_${hRef}`;
        }
        if (qStart && !detectedRoomId && !detectedPromoterRef) {
          if (qStart.startsWith('room_')) {
            detectedRoomId = qStart.replace('room_', '');
          } else if (qStart.startsWith('ref_')) {
            detectedPromoterRef = qStart;
          } else {
            detectedRoomId = qStart;
          }
        }
      }

      const lastStartKey = localStorage.getItem('hdase_last_start_param') || '';
      const hasManualRoomChoice = localStorage.getItem('hdase_manual_room_choice') === '1';
      const isFreshLink = Boolean(launchStartKey && launchStartKey !== lastStartKey);

      if (detectedPromoterRef && (!hasManualRoomChoice || isFreshLink)) {
        localStorage.setItem('hdase_promoter_ref', detectedPromoterRef);
      }

      if (!hasManualRoomChoice || isFreshLink) {
        if (launchStartKey) {
          localStorage.setItem('hdase_last_start_param', launchStartKey);
        }
        if (detectedRoomId) {
          localStorage.removeItem('hdase_manual_room_choice');
          localStorage.removeItem('hdase_selected_room_id');
          useGameStore.setState({ selectedRoomId: detectedRoomId });
          sessionStorage.setItem('hdase_session_room', detectedRoomId);
          localStorage.setItem('hdase_invited_room_id', detectedRoomId);
          syncManifestWithRoom(detectedRoomId, detectedPromoterRef);
        }
        if (detectedPromoterRef) {
          localStorage.setItem('hdase_promoter_ref', detectedPromoterRef);
          // Automatically resolve friend's room so user enters friend's room on first/fresh invite
          const apiUrl = import.meta.env.VITE_API_URL || '/api';
          fetch(`${apiUrl}/player/resolve-invite?ref=${encodeURIComponent(detectedPromoterRef)}`)
            .then(r => r.json())
            .then(data => {
              if (data?.room_id) {
                localStorage.removeItem('hdase_manual_room_choice');
                localStorage.removeItem('hdase_selected_room_id');
                useGameStore.setState({ selectedRoomId: data.room_id });
                sessionStorage.setItem('hdase_session_room', data.room_id);
                localStorage.setItem('hdase_invited_room_id', data.room_id);
                syncManifestWithRoom(data.room_id, detectedPromoterRef);
              }
            })
            .catch(() => {});
        }
      }
    } catch {}

    // Synchronize PWA manifest so any installed app carries this room into the WebAPK
    const storedRoom = typeof window !== 'undefined' ? localStorage.getItem('hdase_invited_room_id') : null;
    const storedRef = typeof window !== 'undefined' ? localStorage.getItem('hdase_promoter_ref') : null;
    if (storedRoom) syncManifestWithRoom(storedRoom, storedRef);

    // Apply dark mode on initial load
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }

    // Load initial data (User + Rooms) concurrently with attractive splash screen
    Promise.all([
      fetchUser(),
      fetchRooms(),
      new Promise(resolve => setTimeout(resolve, 1100)) // smooth display duration
    ]).then(async () => {
      // If user is an agent or promoter, prefetch dashboard so it opens immediately with zero second loader
      try {
        const currentUser = useGameStore.getState().user;
        if (currentUser?.role === 'agent') {
          const res = await fetch(`${import.meta.env.VITE_API_URL || '/api'}/player/agent-room`, {
            headers: { 'x-telegram-init-data': WebApp.initData },
          });
          if (res.ok) {
            const data = await res.json();
            localStorage.setItem('hdase_agent_cache', JSON.stringify(data));
          }
        } else if (currentUser?.role === 'promoter') {
          const res = await fetch(`${import.meta.env.VITE_API_URL || '/api'}/player/promoter-dashboard`, {
            headers: { 'x-telegram-init-data': WebApp.initData },
          });
          if (res.ok) {
            const data = await res.json();
            localStorage.setItem('hdase_promoter_cache', JSON.stringify(data));
          }
        }
      } catch (e) {
        console.error('Dashboard prefetch error:', e);
      }
      setIsAppInitializing(false);
    }).catch(() => {
      setIsAppInitializing(false);
    });
  }, [fetchUser, fetchRooms]);

  useEffect(() => {
    const manualRoom = typeof window !== 'undefined' && localStorage.getItem('hdase_manual_room_choice') === '1'
      ? localStorage.getItem('hdase_selected_room_id')
      : null;
    const effectiveRoom = manualRoom || user?.room_id;
    if (effectiveRoom) {
      const HDASE_OFFICIAL_ROOM_ID = 'd7c9114a-e112-426f-8f9b-13c00050279c';
      if (effectiveRoom === HDASE_OFFICIAL_ROOM_ID) {
        const currentSelected = typeof window !== 'undefined' ? localStorage.getItem('hdase_selected_room_id') : null;
        if (!currentSelected || manualRoom) {
          localStorage.setItem('hdase_invited_room_id', HDASE_OFFICIAL_ROOM_ID);
        }
      } else {
        localStorage.setItem('hdase_invited_room_id', effectiveRoom);
      }
      syncManifestWithRoom(effectiveRoom, user?.telegram_id || user?.id);
    }
  }, [user?.room_id, user?.telegram_id, user?.id]);

  useEffect(() => {
    if (isBlocked) {
      fetch(`${import.meta.env.VITE_API_URL || '/api'}/player/support-contact`, {
        headers: { 'x-telegram-init-data': WebApp.initData }
      })
      .then(r => r.json())
      .then(d => {
        if (d.username) setSupportUsername(d.username);
      })
      .catch(e => console.error(e));
    }
  }, [isBlocked]);

  const handleSupport = () => {
    if (supportUsername) {
      const username = supportUsername.replace('@', '');
      WebApp.openTelegramLink(`https://t.me/${username}`);
    }
  };

  // Attractive initial loading effect on first app launch
  if (isAppInitializing) {
    return (
      <div className="fixed inset-0 z-[9999] flex flex-col items-center justify-between py-12 px-6 bg-gradient-to-b from-white via-slate-50 to-amber-50/30 text-slate-800 select-none overflow-hidden">
        {/* Ambient soft background glows */}
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-80 h-80 bg-amber-400/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute bottom-1/4 left-1/2 -translate-x-1/2 translate-y-1/2 w-80 h-80 bg-blue-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="w-full" />

        {/* Center brand & animated bingo badge */}
        <div className="flex flex-col items-center text-center relative z-10 space-y-4">
          <div className="relative">
            <div className="w-24 h-24 rounded-3xl bg-gradient-to-br from-amber-400 via-yellow-400 to-amber-500 shadow-[0_12px_36px_rgba(245,158,11,0.25)] flex items-center justify-center p-1.5 animate-pulse">
              <div className="w-full h-full rounded-[20px] bg-gradient-to-b from-white to-amber-50/90 flex flex-col items-center justify-center border border-amber-300/40 shadow-inner">
                <span className="text-3xl font-black text-transparent bg-clip-text bg-gradient-to-br from-amber-600 via-yellow-600 to-amber-700">
                  75
                </span>
                <span className="text-[9px] font-black tracking-widest text-amber-600 uppercase -mt-0.5">
                  BINGO
                </span>
              </div>
            </div>
            {/* Spinning decorative orbit ring */}
            <div className="absolute -inset-2.5 rounded-[32px] border border-amber-400/25 border-t-amber-500 animate-spin pointer-events-none" style={{ animationDuration: '3s' }} />
          </div>

          {/* Title */}
          <div>
            <h1 className="text-3xl font-black tracking-wider text-slate-900 drop-shadow-sm">
              HDASE <span className="text-transparent bg-clip-text bg-gradient-to-r from-amber-500 to-yellow-600">BINGO</span>
            </h1>
            <p className="text-xs font-bold text-amber-700/80 tracking-widest uppercase mt-1">
              ሕዳሴ ቢንጎ • ይጫወቱ ያሸንፉ
            </p>
          </div>

          {/* Modern Glowing Loading Bar */}
          <div className="w-48 space-y-2.5 pt-2">
            <div className="h-2 w-full bg-slate-200/80 rounded-full overflow-hidden p-0.5 shadow-inner">
              <div
                className="h-full bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 rounded-full animate-pulse shadow-sm"
                style={{
                  width: '100%',
                  animation: 'pulse 1.2s cubic-bezier(0.4, 0, 0.6, 1) infinite'
                }}
              />
            </div>
            <p className="text-[11px] text-slate-500 font-medium tracking-wide">
              {user?.role === 'promoter'
                ? 'በመጫን ላይ... Loading promoter room'
                : user?.role === 'agent'
                ? 'በመጫን ላይ... Loading your room'
                : 'በመጫን ላይ... Loading game rooms'}
            </p>
          </div>
        </div>

        {/* Footer security / platform note */}
        <div className="text-center relative z-10 text-[10px] text-slate-400 font-semibold tracking-wider">
          🇪🇹 Official Ethiopian Bingo Platform
        </div>
      </div>
    );
  }

  if (isBlocked) {
    return (
      <div className="fixed inset-0 bg-gradient-to-b from-white via-slate-50 to-rose-50/20 flex flex-col items-center justify-between p-6 select-none overflow-hidden z-50">
        {/* Ambient background glows */}
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-80 h-80 bg-rose-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute bottom-1/4 left-1/2 -translate-x-1/2 translate-y-1/2 w-80 h-80 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />

        {/* Top bar branding */}
        <div className="w-full flex items-center justify-center pt-4 relative z-10">
          <div className="px-3.5 py-1 rounded-full bg-white border border-slate-200/80 shadow-xs flex items-center space-x-1.5 text-[11px] font-bold text-slate-500">
            <span>🇪🇹</span>
            <span>HDASE BINGO • Official Platform</span>
          </div>
        </div>

        {/* Center content */}
        <div className="flex flex-col items-center text-center relative z-10 max-w-sm px-4">
          <div className="w-20 h-20 rounded-3xl bg-rose-50 border-2 border-rose-200/80 shadow-xl shadow-rose-500/15 flex items-center justify-center mb-5 text-rose-600">
            <ShieldAlert size={40} className="text-rose-600" />
          </div>

          <h1 className="text-slate-900 font-black text-2xl mb-1 text-center tracking-tight">Account Deactivated</h1>
          <p className="text-rose-600 font-bold text-xs uppercase tracking-wider mb-3">የተጠቃሚ መለያ ታግዷል</p>

          <p className="text-slate-600 text-sm font-medium text-center leading-relaxed mb-6">
            Your account has been deactivated by the admin. Please contact our official support team for verification and assistance.
          </p>

          <button 
            onClick={handleSupport}
            className="w-full py-3.5 px-6 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 hover:from-slate-800 hover:to-slate-700 active:scale-95 text-white rounded-2xl font-black text-sm shadow-xl shadow-slate-900/20 transition-all flex items-center justify-center space-x-2 border border-slate-700 cursor-pointer"
          >
            <MessageCircle size={18} className="text-sky-400" />
            <span>Contact Support • አድሚኑን ያነጋግሩ</span>
          </button>

          {supportUsername && (
            <p className="mt-3 text-xs text-slate-400 font-mono">
              @{supportUsername.replace(/^@/, '')}
            </p>
          )}
        </div>

        {/* Bottom security note */}
        <div className="text-center relative z-10 text-[10px] text-slate-400 font-semibold tracking-wider pb-4">
          Customer Protection & Security Policy
        </div>
      </div>
    );
  }

  const initialEntry = (() => {
    if (typeof window !== 'undefined') {
      const p = window.location.pathname;
      const s = window.location.search;
      if (p === '/join') {
        return `/join${s}`;
      }
    }
    return '/';
  })();

  return (
    <MemoryRouter initialEntries={[initialEntry]} initialIndex={0}>
      <PWAInstallPrompt />
      <PWAAuthModal />
      <StaffLockOverlay />
      <StaffSecurityModal />
      <TelegramBackButton />
      <div className="min-h-screen bg-slate-50 dark:bg-[#070b14] pb-20 font-sans text-slate-800 dark:text-slate-100 transition-colors">
        <ErrorBoundary><Routes>
          <Route path="/" element={<RoleRouter />} />
          <Route path="/join" element={<RoomJoinLanding />} />
          <Route path="/deposit" element={<Deposit />} />
          <Route path="/deposit-history" element={<DepositHistory />} />
          <Route path="/withdraw-history" element={<WithdrawHistory />} />
          <Route path="/transfer" element={<Transfer />} />
          <Route path="/bingo/live" element={<BingoGame />} />
          <Route path="/rooms" element={<BingoGame />} />
          <Route path="/invite" element={<Invite />} />
          <Route path="/invited" element={<InvitedPeople />} />
          <Route path="/withdraw" element={<Withdraw />} />
          <Route path="/leaderboard" element={<Leaderboard />} />
          <Route path="/bonus" element={<Bonus />} />
          <Route path="/rules" element={<Rules />} />
          <Route path="/support" element={<Support />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="/admin/bingo-games" element={<AdminBingoGames />} />
          <Route path="/admin/deposit-methods" element={<AdminDepositMethods />} />
          <Route path="/admin/withdrawal-methods" element={<AdminWithdrawalMethods />} />
          <Route path="/admin/user-withdrawal-fee" element={<AdminUserWithdrawalFee />} />
          <Route path="/admin/agency-withdrawal-fee" element={<AdminAgencyWithdrawalFee />} />
          <Route path="/admin/financial-audit" element={<AdminAudit />} />
          <Route path="/admin/deposits" element={<AdminDeposits />} />
          <Route path="/admin/withdrawals" element={<AdminWithdrawals />} />
          <Route path="/admin/agent-withdrawals" element={<AdminAgentWithdrawals />} />
          <Route path="/admin/agent-banks" element={<AdminAgentBanks />} />
          <Route path="/admin/settings" element={<AdminSettings />} />
          <Route path="/admin/users" element={<AdminUsers />} />
          <Route path="/admin/workers" element={<AdminWorkers />} />
          <Route path="/admin/broadcast" element={<AdminBroadcast />} />
          <Route path="/admin/agents" element={<AdminAgents />} />
          <Route path="/admin/promoters" element={<AdminPromoters />} />
          <Route path="/admin/inviters" element={<AdminInviters />} />
          <Route path="/admin/support-videos" element={<AdminSupportVideos />} />
          <Route path="/admin/hdase-qr" element={<AdminHdaseQr />} />
          <Route path="/admin/channel-proofs" element={<AdminChannelProofs />} />
          <Route path="/admin/system-proofs" element={<Navigate to="/admin/channel-proofs" replace />} />
          <Route path="/admin/room-ranking" element={<AdminRoomRanking />} />
          <Route path="/admin/system-pro" element={<AdminSystemPro />} />
          <Route path="/admin/hdase-bingo" element={<AdminHdaseBingo />} />
          <Route path="/admin/loyalty-rewards" element={<AdminLoyaltyRewards />} />
          <Route path="/admin/bonus" element={<AdminBonus />} />
          <Route path="/admin/targeted-winners" element={<AdminTargetedWinners />} />
          <Route path="/admin/social-media" element={<AdminSocialMedia />} />
          <Route path="/help-videos" element={<SupportVideos />} />
          <Route path="/worker" element={<Worker />} />
          <Route path="/agent" element={<Agent />} />
          <Route path="/promoter" element={<Promoter />} />
          <Route path="/inviter" element={<Inviter />} />


        </Routes></ErrorBoundary>
        <Profile />
        <Navigation />
      </div>
    </MemoryRouter>
  );
}

export default App;

