import { useState, useEffect, useRef, useMemo } from 'react';
import { useGameStore } from '../store/gameStore';
import { t } from '../lib/translations';
import { Gift, ArrowDownToLine, Share2, PlusCircle, Info, DoorOpen, Users, Gamepad2, RefreshCw, ChevronDown, Clapperboard, Play, X, Sparkles, Volume2, VolumeX, Headphones, Flame, Clock, Wallet, AlertTriangle, Download, Bell } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { triggerPWAInstall } from '../components/PWAInstallPrompt';
import { getSeenNewsIds } from './News';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import { supabase } from '../lib/supabase';
import LoyaltyRewardModal from '../components/LoyaltyRewardModal';
import UserOnboardingPopup, { OnboardingPopupStatus } from '../components/UserOnboardingPopup';
import DualRoomPopupModal from '../components/DualRoomPopupModal';
import HomeImagePopupModal, { HomeBroadcastPopupData } from '../components/HomeImagePopupModal';
import { getAuthHeaders } from '../lib/api';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface Room {
  id: string;
  room_name: string;
  agent_id: string;
  agent_name?: string;
  total_players: number;
  total_games: number;
  status: string;
  stakes?: number[];
}

const ROOM_GRADIENTS = [
  'from-blue-500 to-indigo-600',
  'from-emerald-500 to-teal-600',
  'from-violet-500 to-purple-600',
  'from-rose-500 to-pink-600',
  'from-amber-500 to-orange-600',
  'from-cyan-500 to-sky-600',
];

export default function Home() {
  const {
    user,
    language,
    rooms,
    activeBonusDrop,
    fetchActiveBonusDrop,
    fetchRooms,
    subscribeToRooms,
    setAuthModalOpen,
    setProfileOpen,
    onboardingDismissedThisSession,
    setOnboardingDismissedThisSession,
  } = useGameStore();
  const navigate = useNavigate();
  const location = useLocation();

  const [homeGames, setHomeGames] = useState<Record<number, { pool: number; start_at?: string; status: string; players: number }>>({});
  const fetchPoolsRef = useRef<() => void>(() => {});
  const [homeTimeLeft, setHomeTimeLeft] = useState<Record<number, number>>({});
  const [bonusClockNowMs, setBonusClockNowMs] = useState<number>(() => Date.now());
  const [unreadNewsCount, setUnreadNewsCount] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;
    let cachedIds: string[] = [];

    const recomputeUnread = () => {
      const seen = getSeenNewsIds();
      let count = 0;
      for (const id of cachedIds) {
        if (!seen.has(id)) count++;
      }
      if (!cancelled) setUnreadNewsCount(count);
    };

    const loadNewsCount = async () => {
      try {
        const r = await fetch(`${API_URL}/broadcast/news`);
        if (!r.ok) return;
        const d = await r.json();
        const list = Array.isArray(d?.posts) ? d.posts : [];
        cachedIds = list.map((p: any) => String(p.id));
        recomputeUnread();
      } catch {}
    };

    void loadNewsCount();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void loadNewsCount();
    }, 60_000);
    window.addEventListener('hdase_news_read', recomputeUnread);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('hdase_news_read', recomputeUnread);
    };
  }, []);
  const bonusZeroSyncedRef = useRef<string | null>(null);
  const [announcement, setAnnouncement] = useState<{ message: string; maxViews: number } | null>(null);
  const [showAnnouncement, setShowAnnouncement] = useState(false);
  const announcementShownRef = useRef(false);
  const [showRulesPopup, setShowRulesPopup] = useState(false);
  const pendingRulesPopupRef = useRef(false);
  const rulesPopupCheckedRef = useRef(false);
  const [onboardingStatus, setOnboardingStatus] = useState<OnboardingPopupStatus | null>(null);
  const [showOnboardingModal, setShowOnboardingModal] = useState(false);
  const pendingOnboardingRef = useRef(false);

  // Home Video Guide Popup state
  const [loyaltyReward, setLoyaltyReward] = useState<any>(null);
  const [showLoyaltyModal, setShowLoyaltyModal] = useState(false);
  const [homeBroadcastQueue, setHomeBroadcastQueue] = useState<HomeBroadcastPopupData[]>([]);
  const [homeBroadcastIdx, setHomeBroadcastIdx] = useState(0);
  const [homePopupVideo, setHomePopupVideo] = useState<{
    id: string;
    title: string;
    description: string | null;
    video_url: string;
    thumbnail_url: string | null;
    max_views: number;
  } | null>(null);
  const [showVideoPopup, setShowVideoPopup] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const pendingAnnouncementRef = useRef(false);
  const [isClosingVideo, setIsClosingVideo] = useState(false);
  const [highlightGuideBtn, setHighlightGuideBtn] = useState(false);
  const [isMuted, setIsMuted] = useState(false);

  // Auto-play popup video on mount with sound ON by default
  useEffect(() => {
    if (showVideoPopup && videoRef.current) {
      videoRef.current.muted = false;
      videoRef.current.volume = 1.0;
      setIsMuted(false);

      const p = videoRef.current.play();
      if (p !== undefined) {
        p.then(() => {
          setIsMuted(false);
        }).catch(() => {
          // If browser strictly blocks unmuted autoplay without prior interaction,
          // play muted temporarily and instantly unmute on the very first touch/click
          if (videoRef.current) {
            videoRef.current.muted = true;
            videoRef.current.play().catch(() => {});
          }
          const enableAudio = () => {
            if (videoRef.current) {
              videoRef.current.muted = false;
              videoRef.current.volume = 1.0;
              setIsMuted(false);
            }
          };
          window.addEventListener('touchstart', enableAudio, { once: true, passive: true });
          window.addEventListener('pointerdown', enableAudio, { once: true, passive: true });
          window.addEventListener('click', enableAudio, { once: true, passive: true });
        });
      }
    }
  }, [showVideoPopup]);

  const toggleSound = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (videoRef.current) {
      const nextMuted = !videoRef.current.muted;
      videoRef.current.muted = nextMuted;
      setIsMuted(nextMuted);
      if (typeof WebApp !== 'undefined') {
        WebApp.HapticFeedback?.impactOccurred('light');
      }
    }
  };

  // Manual refresh spinner
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [homeRoomSortFilter, setHomeRoomSortFilter] = useState<'all' | 'most_players' | 'most_games' | 'newest'>('all');
  const [showHomeFilterDropdown, setShowHomeFilterDropdown] = useState(false);
  const [homeRoomSearch, setHomeRoomSearch] = useState('');
  const [showHomeSearchBar, setShowHomeSearchBar] = useState(false);
  const [supportPhoneEth, setSupportPhoneEth] = useState('+251996598686');
  const [supportUsername, setSupportUsername] = useState('Mosque_Dona');
  const [minDepositAmount, setMinDepositAmount] = useState<number>(50);
  const [liveProofItems, setLiveProofItems] = useState<Array<{ id: string; type: 'deposit' | 'withdrawal'; name: string; amount: number; timestamp: string }>>([]);
  const [insufficientModal, setInsufficientModal] = useState<{ open: boolean; requiredStake: number }>({
    open: false,
    requiredStake: 5,
  });
  const [redirectCountdown, setRedirectCountdown] = useState<number>(5);

  const formatEthPhone = (phone: string) => {
    if (!phone) return '+251996598686';
    const clean = phone.trim();
    if ((clean.startsWith('09') || clean.startsWith('07')) && clean.length === 10) {
      return '+251' + clean.slice(1);
    }
    return clean;
  };

  // Sync rooms silently on mount + realtime subscription (NO loading effect on revisit)
  useEffect(() => {
    fetchRooms();
    const unsub = subscribeToRooms();
    const interval = setInterval(() => fetchRooms(), 30000);
    return () => {
      unsub();
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (!activeBonusDrop || activeBonusDrop.status !== 'scheduled') return;
    setBonusClockNowMs(Date.now());
    const timer = setInterval(() => {
      const now = Date.now();
      setBonusClockNowMs(now);
      const startMs = new Date(activeBonusDrop.starts_at).getTime();
      if (now >= startMs && bonusZeroSyncedRef.current !== activeBonusDrop.id) {
        bonusZeroSyncedRef.current = activeBonusDrop.id;
        fetchActiveBonusDrop();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [activeBonusDrop, fetchActiveBonusDrop]);

  const formatCountdownHms = (ms: number): string => {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
  };

  const formatEat24h = (iso: string): string => {
    try {
      return new Date(iso).toLocaleTimeString('en-GB', {
        timeZone: 'Africa/Addis_Ababa',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    } catch {
      return '';
    }
  };

  const fetchLiveProofs = async () => {
    try {
      const res = await fetch(`${API_URL}/player/live-proof-ticker`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.items)) {
          setLiveProofItems(data.items);
        }
      }
    } catch {}
  };

  useEffect(() => {
    fetchLiveProofs();
    const tickerInterval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchLiveProofs();
      }
    }, 20000);
    return () => clearInterval(tickerInterval);
  }, []);

  const handleManualRefresh = async () => {
    setManualRefreshing(true);
    await Promise.allSettled([fetchRooms(), fetchPoolsRef.current(), fetchLiveProofs()]);
    setTimeout(() => setManualRefreshing(false), 500);
  };

  const HDASE_OFFICIAL_ROOM_ID = 'd7c9114a-e112-426f-8f9b-13c00050279c';
  const HDASE_MINI_ROOM_ID = 'a100b100-0100-4100-8100-000000000100';
  const { selectedRoomId: storeSelectedRoomId, selectRoom } = useGameStore();
  const serverClockOffsetRef = useRef<number>(0);
  const isPoolsPollInFlightRef = useRef<boolean>(false);

  // Dual Official Room Mode: Default Official HDASE BINGO (500 cartelas) + HDASE 100 (100 cartelas)
  const officialRoom = useMemo(() => {
    return rooms.find(r => r.id === HDASE_OFFICIAL_ROOM_ID || r.room_name?.trim().toUpperCase() === 'HDASE BINGO') || rooms[0] || null;
  }, [rooms]);
  const miniRoom = useMemo(() => {
    return rooms.find(r => r.id === HDASE_MINI_ROOM_ID || r.room_name?.trim().toUpperCase() === 'HDASE 100') || null;
  }, [rooms]);

  const activeRoomId = storeSelectedRoomId === HDASE_MINI_ROOM_ID ? HDASE_MINI_ROOM_ID : HDASE_OFFICIAL_ROOM_ID;
  const activeRoom = activeRoomId === HDASE_MINI_ROOM_ID ? (miniRoom || officialRoom) : officialRoom;
  const handleSelectHeroRoom = (targetId: string) => {
    if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.impactOccurred('light');
    if (targetId !== activeRoomId) {
      setHomeGames({});
      setHomeTimeLeft({});
    }
    selectRoom(targetId);
  };

  // Accurate total players for the currently active room (prefers live sum of stake pools over stale room cache)
  const activeRoomLivePlayers = useMemo(() => {
    const vals = Object.values(homeGames || {});
    if (vals.length === 0) return null;
    return vals.reduce((acc, g) => acc + Number(g?.players || 0), 0);
  }, [homeGames]);

  const officialDisplayPlayers =
    activeRoomId === HDASE_OFFICIAL_ROOM_ID && activeRoomLivePlayers !== null
      ? activeRoomLivePlayers
      : Number(officialRoom?.total_players || 0);

  const miniDisplayPlayers =
    activeRoomId === HDASE_MINI_ROOM_ID && activeRoomLivePlayers !== null
      ? activeRoomLivePlayers
      : Number(miniRoom?.total_players || 0);
  const activeStakes = useMemo(() => {
    if (activeRoom && Array.isArray(activeRoom.stakes) && activeRoom.stakes.length === 4) {
      return activeRoom.stakes.map(Number);
    }
    return [5, 10, 20, 35];
  }, [activeRoom]);

  const minPlayableStake = useMemo(() => {
    return activeStakes.length > 0 ? Math.min(...activeStakes) : 5;
  }, [activeStakes]);

  const playableBalance = Number(user?.main_balance || 0) + Number(user?.bonus_balance || 0);
  const isBalanceReady = Boolean(user && user.id !== 'temp');

  const openInsufficientBalanceNotice = (requiredStake: number) => {
    if (typeof WebApp !== 'undefined') {
      WebApp.HapticFeedback?.notificationOccurred('warning');
    }
    setRedirectCountdown(5);
    setInsufficientModal({ open: true, requiredStake });
  };

  useEffect(() => {
    if (!insufficientModal.open) return;
    if (redirectCountdown <= 0) {
      setInsufficientModal((prev) => ({ ...prev, open: false }));
      navigate('/deposit');
      return;
    }
    const timer = setTimeout(() => {
      setRedirectCountdown((c) => Math.max(0, c - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [insufficientModal.open, redirectCountdown, navigate]);


  useEffect(() => {
    let isMounted = true;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let rtDebounce: ReturnType<typeof setTimeout> | null = null;

    const fetchPools = async () => {
      if (document.visibilityState === 'hidden') return;
      if (isPoolsPollInFlightRef.current) return;
      isPoolsPollInFlightRef.current = true;
      let loadedPools: any[] | null = null;
      const ctrl = new AbortController();
      const timeoutId = setTimeout(() => ctrl.abort(), 6000);
      try {
        const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
        const token = typeof window !== 'undefined' ? localStorage.getItem('hdase_pwa_token') : null;
        const hdrs: Record<string, string> = { 'Content-Type': 'application/json' };
        if (initData) hdrs['x-telegram-init-data'] = initData;
        if (token) hdrs['Authorization'] = `Bearer ${token}`;

        const url = `${API_URL}/bingo/pools?room=${activeRoomId}&_t=${Date.now()}`;
        const r = await fetch(url, { headers: hdrs, signal: ctrl.signal });
        if (r.ok) {
          const d = await r.json();
          if (d.server_time) {
            const st = new Date(d.server_time).getTime();
            if (Number.isFinite(st)) serverClockOffsetRef.current = st - Date.now();
          }
          if (Array.isArray(d.pools)) loadedPools = d.pools;
        }
      } catch {} finally {
        clearTimeout(timeoutId);
        isPoolsPollInFlightRef.current = false;
      }

      if (!loadedPools) {
        const { data: dbGames } = await supabase
          .from('bingo_games')
          .select('id, stake, prize_pool, total_players, start_at, status, room_id')
          .in('status', ['waiting', 'calling'])
          .eq('room_id', activeRoomId)
          .order('created_at', { ascending: false });

        if (dbGames && dbGames.length > 0) {
          loadedPools = dbGames.map(g => ({
            stake: g.stake,
            prize_pool: g.prize_pool,
            start_at: g.start_at,
            status: g.status,
            unique_players: g.total_players || 0,
          }));
        }
      }

      if (isMounted && loadedPools) {
        const p: Record<number, any> = {};
        loadedPools.forEach((g: any) => {
          const s = Number(g.stake);
          const pool = Number(g.prize_pool || 0);
          const players = Number(g.players !== undefined ? g.players : (g.unique_players !== undefined ? g.unique_players : 0));
          const status = g.status;

          if (!p[s]) {
            p[s] = { pool, start_at: g.start_at, status, players };
          } else {
            if (p[s].status !== 'calling' && status === 'calling') {
              p[s] = { pool, start_at: g.start_at, status, players };
            } else if (p[s].status === status && players > p[s].players) {
              p[s] = { pool, start_at: g.start_at, status, players };
            }
          }
        });
        setHomeGames(p);
      }
    };

    fetchPoolsRef.current = fetchPools;
    fetchPools();

    pollTimer = setInterval(fetchPools, 6000);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchPools();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Filtered ONLY to this room's bingo_games changes (zero 800-row bingo_players flood).
    // Apply Realtime payload DIRECTLY to state in 0ms (bypasses 4s poolsCache lag with 0 extra DB queries!)
    const ch = supabase.channel(`home_pools_${activeRoomId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bingo_games', filter: `room_id=eq.${activeRoomId}` },
        (payload: any) => {
          if (!isMounted) return;
          const row = payload?.new;
          if (row && row.stake !== undefined && row.status) {
            const s = Number(row.stake);
            if (row.status === 'finished') {
              // Immediately clear finished card so it transitions cleanly to waiting while new game loads
              setHomeGames(prev => ({
                ...prev,
                [s]: { pool: 0, start_at: new Date(Date.now() + 86400000 * 365).toISOString(), status: 'waiting', players: 0 },
              }));
              if (!rtDebounce) {
                rtDebounce = setTimeout(() => {
                  rtDebounce = null;
                  if (isMounted) fetchPools();
                }, 400);
              }
            } else {
              const pool = Number(row.prize_pool || 0);
              const players = Number(row.total_players || 0);
              const status = row.status;
              const start_at = row.start_at;
              setHomeGames(prev => {
                const cur = prev[s];
                // Do not let an older waiting update overwrite an active calling card
                if (cur && cur.status === 'calling' && status === 'waiting' && payload.eventType === 'INSERT') {
                  return prev;
                }
                return {
                  ...prev,
                  [s]: { pool, start_at, status, players },
                };
              });
            }
            return;
          }
          if (!rtDebounce) {
            rtDebounce = setTimeout(() => {
              rtDebounce = null;
              if (isMounted) fetchPools();
            }, 600);
          }
        }
      )
      .subscribe();

    return () => {
      isMounted = false;
      if (pollTimer) clearInterval(pollTimer);
      if (rtDebounce) clearTimeout(rtDebounce);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      supabase.removeChannel(ch);
    };
  }, [activeRoomId]);

  useEffect(() => {
    const update = () => {
      if (document.visibilityState === 'hidden') return;
      const serverNow = Date.now() + serverClockOffsetRef.current;
      let shouldRefresh = false;
      setHomeTimeLeft(prev => {
        const next: Record<number, number> = {};
        for (const [stake, g] of Object.entries(homeGames)) {
          const pCount = Number(g.players || 0);
          if (g.status === 'waiting' && g.start_at && pCount >= 2) {
            const diff = Math.ceil((new Date(g.start_at).getTime() - serverNow) / 1000);
            if (diff > 0 && diff <= 120) {
              next[Number(stake)] = diff;
            } else {
              next[Number(stake)] = 0;
              if (prev[Number(stake)] && prev[Number(stake)] > 0) {
                shouldRefresh = true;
              }
            }
          } else {
            next[Number(stake)] = 0;
          }
        }
        return next;
      });
      if (shouldRefresh) {
        fetchPoolsRef.current();
      }
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [homeGames]);

  const handleInvite = () => navigate('/invite');

  // ---- ANNOUNCEMENT POPUP LOGIC + PHONE NUMBERS ----
  useEffect(() => {
    const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
    const API_URL_LOCAL = import.meta.env.VITE_API_URL || '/api';
    fetch(`${API_URL_LOCAL}/player/support-contact`, {
      headers: { 'Content-Type': 'application/json', 'x-telegram-init-data': initData }
    })
      .then(r => r.json())
      .then(data => {
        // Phone numbers & min deposit from DB
        if (data?.support_phone_eth) setSupportPhoneEth(data.support_phone_eth);
        if (data?.username) setSupportUsername(data.username);
        if (typeof data?.min_deposit === 'number' && data.min_deposit > 0) {
          setMinDepositAmount(data.min_deposit);
        }

        // Check for Home Video Guide Popup (only if authed; PWA auth modal handles guests)
        let isVideoShowing = false;
        const isTelegramOrAuthed = Boolean(initData || localStorage.getItem('hdase_pwa_token'));
        if (isTelegramOrAuthed && data?.home_popup_video && data.home_popup_video.video_url) {
          const vid = data.home_popup_video;
          const vidKey = `home_vid_views_${vid.id}`;
          const currentViews = parseInt(localStorage.getItem(vidKey) || '0', 10);
          const maxViews = typeof vid.max_views === 'number' ? vid.max_views : 1;
          if (currentViews < maxViews) {
            localStorage.setItem(vidKey, String(currentViews + 1));
            setHomePopupVideo(vid);
            setShowVideoPopup(true);
            isVideoShowing = true;
          }
        }

        // 3D Dual-Room Guide Popup (replaces Rules popup on Home; default 2 views, uses Admin Settings rules_popup_max_views; 0 = off)
        if (!rulesPopupCheckedRef.current) {
          rulesPopupCheckedRef.current = true;
          const rawRulesMax = typeof data?.rules_popup_max_views === 'number' ? data.rules_popup_max_views : 2;
          if (rawRulesMax > 0) {
            const rulesKey = 'dual_room_popup_views_v2';
            const rulesViews = parseInt(localStorage.getItem(rulesKey) || '0', 10);
            if (rulesViews < rawRulesMax) {
              localStorage.setItem(rulesKey, String(rulesViews + 1));
              if (isVideoShowing || (!announcementShownRef.current && Boolean(data?.announcement_message?.trim()))) {
                pendingRulesPopupRef.current = true;
              } else {
                setShowRulesPopup(true);
              }
            }
          }
        }

        if (announcementShownRef.current) return;
        const msg = data?.announcement_message || '';
        const maxViews = typeof data?.announcement_max_views === 'number' ? data.announcement_max_views : 2;
        if (!msg.trim()) return;
        const storageKey = `ann_views_${msg.slice(0, 20)}`;
        const viewCount = parseInt(localStorage.getItem(storageKey) || '0', 10);
        if (viewCount < maxViews) {
          localStorage.setItem(storageKey, String(viewCount + 1));
          setAnnouncement({ message: msg, maxViews });
          if (isVideoShowing) {
            pendingAnnouncementRef.current = true;
          } else {
            setShowAnnouncement(true);
          }
          announcementShownRef.current = true;
        } else if (pendingRulesPopupRef.current) {
          pendingRulesPopupRef.current = false;
          setShowRulesPopup(true);
        }
      })
      .catch(() => {});
  }, []);
  // ----------------------------------

  // Check for Phone + Join Group Onboarding Popup on every fresh app open until completed
  useEffect(() => {
    const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
    const pwaToken = typeof window !== 'undefined'
      ? (localStorage.getItem('hdase_pwa_token') || localStorage.getItem('pwa_token'))
      : null;

    if (!initData && !pwaToken) return;
    if (onboardingDismissedThisSession) return;

    fetch(`${API_URL}/player/onboarding/status`, {
      headers: getAuthHeaders(false),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: OnboardingPopupStatus | null) => {
        if (!data) return;
        setOnboardingStatus(data);
        if (data.should_show) {
          if (showVideoPopup || showAnnouncement) {
            pendingOnboardingRef.current = true;
          } else {
            setShowOnboardingModal(true);
          }
        }
      })
      .catch(() => {});
  }, [user?.telegram_id, onboardingDismissedThisSession]);

  // Open pending rules / onboarding popups cleanly right after video/announcement modals close
  useEffect(() => {
    if (!showVideoPopup && !showAnnouncement && pendingRulesPopupRef.current) {
      pendingRulesPopupRef.current = false;
      setShowRulesPopup(true);
      return;
    }
    if (!showVideoPopup && !showAnnouncement && !showRulesPopup && pendingOnboardingRef.current) {
      pendingOnboardingRef.current = false;
      if (onboardingStatus?.should_show && !onboardingDismissedThisSession) {
        setShowOnboardingModal(true);
      }
    }
  }, [showVideoPopup, showAnnouncement, showRulesPopup, onboardingStatus, onboardingDismissedThisSession]);

  // Fetch Home Broadcast Image Popups (sequential queue: first saved shows first, default 15s auto-close)
  // Popups wait until Video/Announcement/Dual-Room popups close, and each view is counted ONLY when actually shown.
  useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/broadcast/home-popup`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        const rawList: HomeBroadcastPopupData[] = Array.isArray(data?.popups)
          ? data.popups
          : data?.popup?.image_url
          ? [data.popup]
          : [];
        const eligible: HomeBroadcastPopupData[] = [];
        for (const p of rawList) {
          if (!p?.image_url) continue;
          const viewKey = `home_bc_popup_${p.id}_${p.version}`;
          const views = parseInt(localStorage.getItem(viewKey) || '0', 10);
          const maxViews = typeof p.max_views === 'number' && p.max_views > 0 ? p.max_views : 1;
          if (views < maxViews) {
            eligible.push(p);
          }
        }
        if (eligible.length > 0) {
          setHomeBroadcastQueue(eligible);
          setHomeBroadcastIdx(0);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const canShowHomeBroadcastPopup =
    !showVideoPopup &&
    !showAnnouncement &&
    !showRulesPopup &&
    !pendingRulesPopupRef.current &&
    !pendingAnnouncementRef.current;

  const activeHomeBroadcastPopup = canShowHomeBroadcastPopup
    ? (homeBroadcastQueue[homeBroadcastIdx] || null)
    : null;

  // Track view count ONLY when a Home Broadcast popup is actually displayed on screen
  const countedHomePopupKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!activeHomeBroadcastPopup) return;
    const viewKey = `home_bc_popup_${activeHomeBroadcastPopup.id}_${activeHomeBroadcastPopup.version}`;
    if (countedHomePopupKeysRef.current.has(viewKey)) return;
    countedHomePopupKeysRef.current.add(viewKey);
    const currentViews = parseInt(localStorage.getItem(viewKey) || '0', 10);
    localStorage.setItem(viewKey, String(currentViews + 1));
  }, [activeHomeBroadcastPopup?.id, activeHomeBroadcastPopup?.version]);

  // Check for Pending Loyalty Reward for this player
  useEffect(() => {
    const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
    const pwaToken = typeof window !== 'undefined' 
      ? (localStorage.getItem('hdase_pwa_token') || localStorage.getItem('pwa_token')) 
      : null;

    if (!initData && !pwaToken) return;

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (initData) headers['x-telegram-init-data'] = initData;
    if (pwaToken) headers['x-pwa-token'] = pwaToken;

    fetch(`${API_URL}/player/loyalty-reward`, { headers })
      .then(res => res.json())
      .then(data => {
        if (data?.hasReward && data.reward) {
          setLoyaltyReward(data.reward);
          setShowLoyaltyModal(true);
        }
      })
      .catch(() => {});
  }, [user?.telegram_id]);



  const handleCloseVideoPopup = (_fromVideoEnd = false) => {
    if (videoRef.current) {
      try { videoRef.current.pause(); } catch (_) {}
    }
    if (typeof WebApp !== 'undefined') {
      WebApp.HapticFeedback?.impactOccurred('medium');
    }
    setIsClosingVideo(true);
    setTimeout(() => {
      setShowVideoPopup(false);
      setIsClosingVideo(false);
      setHighlightGuideBtn(true);
      setTimeout(() => setHighlightGuideBtn(false), 5000);
    }, 280);
    if (pendingAnnouncementRef.current) {
      setShowAnnouncement(true);
      pendingAnnouncementRef.current = false;
    }
  };

  const initial = user?.first_name ? user.first_name.charAt(0).toUpperCase() : 'U';
  const formatMoney = (amount: number | undefined) => (amount || 0).toLocaleString('en-US');

  return (
    <div className="flex flex-col min-h-screen pb-4 space-y-3">

      {/* HOME VIDEO GUIDE FULLSCREEN POPUP */}
      {showVideoPopup && homePopupVideo && (
        <div 
          className={`fixed inset-0 z-50 bg-white dark:bg-[#070b14] flex flex-col justify-between overflow-hidden transition-all duration-300 ${
            isClosingVideo ? 'opacity-0 scale-95 pointer-events-none' : 'opacity-100 scale-100 animate-fadeIn'
          }`}
          onClick={() => handleCloseVideoPopup(false)}
        >
          {/* Top Floating Controls: Sound Toggle & Close Button */}
          <div className="absolute top-3 left-3 right-3 z-30 flex items-center justify-between pointer-events-none">
            <button
              type="button"
              onClick={toggleSound}
              className={`pointer-events-auto flex items-center space-x-1.5 px-3.5 py-1.5 rounded-full text-xs font-black shadow-md border transition-all active:scale-95 ${
                isMuted 
                  ? 'bg-rose-500 text-white border-rose-400' 
                  : 'bg-emerald-600 text-white border-emerald-500 shadow-emerald-600/20'
              }`}
            >
              {isMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
              <span>{isMuted ? (language === 'am' ? 'ድምጽ አጥፋ' : 'Sound OFF') : (language === 'am' ? 'ድምጽ በርቷል 🔊' : 'Sound ON 🔊')}</span>
            </button>

            <button
              onClick={() => handleCloseVideoPopup(false)}
              className="pointer-events-auto w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 active:scale-90 text-slate-700 dark:text-slate-200 flex items-center justify-center shadow-md border border-slate-200/80 dark:border-slate-700 transition-all"
              aria-label="Close"
            >
              <X size={18} />
            </button>
          </div>

          {/* Full Screen Video Container */}
          <div 
            className="flex-1 min-h-0 relative w-full h-full flex items-center justify-center bg-white dark:bg-[#070b14] overflow-hidden p-1 pt-12 pb-2"
            onClick={(e) => {
              e.stopPropagation();
              if (videoRef.current && videoRef.current.muted) {
                videoRef.current.muted = false;
                videoRef.current.volume = 1.0;
                setIsMuted(false);
              }
            }}
          >
            <video
              ref={videoRef}
              src={homePopupVideo.video_url}
              poster={homePopupVideo.thumbnail_url || undefined}
              controls
              playsInline
              autoPlay
              onEnded={() => handleCloseVideoPopup(true)}
              className="w-full h-full object-contain bg-black rounded-xl"
            >
              Your browser does not support video playback.
            </video>
          </div>

          {/* Middle / Center Attractive Action Button (No Icon) */}
          <div 
            className="p-4 pt-2 pb-6 bg-white dark:bg-[#070b14] flex items-center justify-center shrink-0 z-20"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => handleCloseVideoPopup(false)}
              className="w-full max-w-sm py-4 px-6 bg-gradient-to-r from-violet-600 via-indigo-600 to-purple-600 hover:from-violet-500 hover:to-indigo-500 active:scale-95 text-white font-black text-base rounded-2xl shadow-xl shadow-violet-500/30 transition-all flex items-center justify-center border border-violet-400/30"
            >
              <span>{t[language].home.gotItPlay}</span>
            </button>
          </div>
        </div>
      )}

      {/* ANNOUNCEMENT POPUP */}
      {showAnnouncement && announcement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/60 backdrop-blur-sm" onClick={() => setShowAnnouncement(false)}>
          <div
            className="bg-white dark:bg-[#111729] rounded-2xl shadow-2xl border border-gray-100 dark:border-white/10 w-full max-w-sm overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-2 bg-gradient-to-r from-violet-500 via-fuchsia-500 to-pink-500 rounded-t-2xl" />
            <div className="px-5 pt-4 pb-2 flex items-center space-x-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-600 flex items-center justify-center shadow-md shrink-0">
                <Info size={20} className="text-white" />
              </div>
              <div>
                <p className="text-[11px] font-bold text-fuchsia-600 dark:text-fuchsia-400 uppercase tracking-widest">{t[language].home.announcement}</p>
                <p className="text-sm font-black text-slate-800 dark:text-white">{t[language].home.adwaBingo}</p>
              </div>
              <button onClick={() => setShowAnnouncement(false)} className="ml-auto w-7 h-7 rounded-full bg-slate-100 dark:bg-white/10 flex items-center justify-center text-slate-500 dark:text-white/60 active:bg-slate-200">
                <span className="text-sm font-black">x</span>
              </button>
            </div>
            <div className="h-px bg-gray-100 dark:bg-white/5 mx-4" />
            <div className="px-5 py-4">
              <p className="text-sm text-slate-700 dark:text-slate-300 font-semibold leading-relaxed whitespace-pre-wrap">{announcement.message}</p>
            </div>
            <div className="px-5 pb-5">
              <button
                onClick={() => setShowAnnouncement(false)}
                className="w-full py-2.5 bg-gradient-to-r from-violet-500 to-fuchsia-600 text-white font-black text-sm rounded-xl shadow-md active:scale-95 transition-transform"
              >
                {t[language].home.gotIt}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* LOYALTY REWARD POPUP WITH AMHARIC CELEBRATION */}
      {showLoyaltyModal && loyaltyReward && (
        <LoyaltyRewardModal
          reward={loyaltyReward}
          onClaimSuccess={() => {
            // celebration sound & state handled inside LoyaltyRewardModal
          }}
          onClose={() => {
            setShowLoyaltyModal(false);
            setLoyaltyReward(null);
          }}
        />
      )}

      {/* HOME BROADCAST BORDERLESS IMAGE POPUP QUEUE (shows strictly AFTER Dual-Room popup closes, first saved first, default 15s auto-close) */}
      <HomeImagePopupModal
        popup={activeHomeBroadcastPopup}
        onClose={() => {
          const nextIdx = homeBroadcastIdx + 1;
          if (homeBroadcastQueue[nextIdx]) {
            setHomeBroadcastIdx(nextIdx);
          } else {
            setHomeBroadcastQueue([]);
            setHomeBroadcastIdx(0);
            try {
              window.dispatchEvent(new CustomEvent('hdase_highlight_rules_nav'));
            } catch {}
          }
        }}
      />

      {/* 3D DUAL-ROOM GUIDE POPUP (replaces Rules popup on Home; default 2 views) */}
      <DualRoomPopupModal
        isOpen={showRulesPopup}
        language={language}
        officialRoomId={HDASE_OFFICIAL_ROOM_ID}
        miniRoomId={HDASE_MINI_ROOM_ID}
        activeRoomId={activeRoomId}
        officialPlayers={officialDisplayPlayers}
        miniPlayers={miniDisplayPlayers}
        onSelectRoom={(targetId) => {
          handleSelectHeroRoom(targetId);
          setShowRulesPopup(false);
        }}
        onClose={() => {
          setShowRulesPopup(false);
        }}
      />

      {/* PHONE & OFFICIAL GROUP ONBOARDING POPUP (shows on app open until completed) */}
      {onboardingStatus && (
        <UserOnboardingPopup
          isOpen={showOnboardingModal && onboardingStatus.should_show && !onboardingDismissedThisSession}
          status={onboardingStatus}
          language={language}
          onStatusUpdated={(next) => {
            setOnboardingStatus(next);
            if (next.phone_number && useGameStore.getState().user) {
              useGameStore.setState((s) => ({
                user: s.user ? { ...s.user, phone_number: next.phone_number || undefined } : s.user,
              }));
            }
            if (!next.should_show) {
              setShowOnboardingModal(false);
            }
          }}
          onClose={() => {
            setShowOnboardingModal(false);
            setOnboardingDismissedThisSession(true);
          }}
        />
      )}

      {/* INSUFFICIENT BALANCE NOTIFICATION MODAL (5-Second Auto-Redirect to Deposit) */}
      {insufficientModal.open && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center px-4 bg-black/65 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={() => setInsufficientModal((prev) => ({ ...prev, open: false }))}
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-[#0f172a] rounded-3xl shadow-2xl border border-amber-200/80 dark:border-amber-500/30 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top gradient accent */}
            <div className="h-1.5 bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500" />

            <div className="p-5 text-center space-y-4">
              {/* Close X */}
              <div className="relative flex items-center justify-center">
                <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-400 via-orange-500 to-rose-500 p-[2px] shadow-[0_8px_24px_rgba(249,115,22,0.35)]">
                  <div className="w-full h-full rounded-[14px] bg-white dark:bg-[#0b1120] flex items-center justify-center relative">
                    <Wallet size={28} className="text-orange-500 dark:text-amber-400" />
                    <span className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-rose-500 text-white flex items-center justify-center shadow-md border-2 border-white dark:border-[#0b1120]">
                      <AlertTriangle size={12} />
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInsufficientModal((prev) => ({ ...prev, open: false }))}
                  className="absolute top-0 right-0 w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center active:scale-90 transition-all"
                  aria-label="Close"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Title & Message */}
              <div className="space-y-1.5">
                <h3 className="text-lg font-black text-slate-900 dark:text-white leading-snug">
                  {t[language].home.insufficientTitle}
                </h3>
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 leading-relaxed px-1">
                  {t[language].home.insufficientDesc
                    .replace('{amount}', insufficientModal.requiredStake.toLocaleString('en-US'))
                    .replace('{minDeposit}', minDepositAmount.toLocaleString('en-US'))}
                </p>
              </div>

              {/* Current vs Required Balance Strip */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-2xl bg-rose-50/90 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-500/30 px-3 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-rose-500 dark:text-rose-300">
                    {t[language].home.yourBalance}
                  </p>
                  <p className="text-sm font-black text-rose-600 dark:text-rose-400 mt-0.5">
                    {formatMoney(playableBalance)} {t[language].home.etb}
                  </p>
                </div>
                <div className="rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-500/30 px-3 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-300">
                    {t[language].home.minRequired}
                  </p>
                  <p className="text-sm font-black text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {insufficientModal.requiredStake.toLocaleString('en-US')} {t[language].home.etb}
                  </p>
                </div>
              </div>

              {/* Dynamic Min Deposit Callout (e.g. 50 ETB and above) */}
              <div className="rounded-xl bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 dark:from-emerald-950/40 dark:via-teal-950/30 dark:to-emerald-950/40 border border-emerald-200/90 dark:border-emerald-500/35 px-3 py-2 flex items-center justify-center gap-1.5">
                <Sparkles size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="text-[11px] font-black text-emerald-700 dark:text-emerald-300">
                  {t[language].home.minDepositNotice.replace(
                    '{minDeposit}',
                    minDepositAmount.toLocaleString('en-US')
                  )}
                </span>
              </div>

              {/* 5-second animated auto-redirect countdown bar */}
              <div className="rounded-2xl bg-amber-50/90 dark:bg-amber-950/25 border border-amber-200/70 dark:border-amber-500/25 px-3 py-2.5 space-y-2">
                <div className="flex items-center justify-center gap-1.5 text-[11px] font-black text-amber-700 dark:text-amber-300">
                  <Clock size={13} className="animate-spin" style={{ animationDuration: '3s' }} />
                  <span>
                    {t[language].home.redirectingIn.replace('{sec}', String(redirectCountdown))}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-amber-200/70 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500 transition-all duration-1000 ease-linear"
                    style={{ width: `${Math.max(0, Math.min(100, ((5 - redirectCountdown) / 5) * 100))}%` }}
                  />
                </div>
              </div>

              {/* Primary Deposit CTA + Cancel */}
              <div className="space-y-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.impactOccurred('medium');
                    setInsufficientModal((prev) => ({ ...prev, open: false }));
                    navigate('/deposit');
                  }}
                  className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500 hover:from-amber-300 hover:to-rose-400 active:scale-[0.98] text-white font-black text-sm shadow-[0_8px_20px_rgba(249,115,22,0.4)] border border-amber-200/40 transition-all flex items-center justify-center gap-2"
                >
                  <PlusCircle size={18} className="stroke-[2.5]" />
                  <span>
                    {t[language].home.depositToPlay.replace(
                      '{minDeposit}',
                      minDepositAmount.toLocaleString('en-US')
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setInsufficientModal((prev) => ({ ...prev, open: false }))}
                  className="w-full py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 font-bold text-xs active:scale-95 transition-all"
                >
                  {t[language].home.stayHere}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* HEADER */}
      <div className="bg-white dark:bg-[#0b1020]/95 backdrop-blur-md px-3.5 py-1.5 shadow-2xs border-b border-gray-100 dark:border-slate-800/80 flex items-center justify-between gap-2 shrink-0 transition-colors">
        <button
          type="button"
          onClick={() => setProfileOpen(true)}
          className="flex items-center space-x-2 min-w-0 text-left active:scale-95 transition-transform"
          aria-label="Open profile menu"
        >
          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-emerald-400 to-teal-600 flex items-center justify-center text-white font-black text-sm shadow-[0_0_10px_rgba(16,185,129,0.35)] shrink-0">
            {initial}
          </div>
          <div className="min-w-0">
            <p className="font-black text-xs uppercase tracking-wider text-slate-800 dark:text-white leading-tight truncate">
              {user?.first_name || (language === 'am' ? 'ተጫዋች' : 'USER')}
            </p>
            {user?.role !== 'user' && (
              <span className="text-[9px] bg-blue-100 dark:bg-blue-900/60 text-blue-600 dark:text-blue-300 px-1.5 py-0.2 rounded-full font-bold">
                {user?.role}
              </span>
            )}
          </div>
        </button>

        {/* Center controls: News / Notifications bell with real unread count (+ APK Install button in external browser) */}
        <div className="shrink-0 flex items-center gap-1.5">
          {typeof window !== 'undefined' &&
            !Capacitor.isNativePlatform() &&
            !window.matchMedia('(display-mode: standalone)').matches &&
            !(window.navigator as any).standalone &&
            !(window as any).Telegram?.WebApp?.initData && (
              <button
                type="button"
                onClick={() => triggerPWAInstall()}
                className="relative shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-slate-950 via-slate-900 to-black hover:brightness-110 active:scale-95 text-white font-black text-[10px] border border-amber-400/90 shadow-[0_0_10px_rgba(251,191,36,0.4)] whitespace-nowrap transition-all animate-pulse"
              >
                <Download size={11} strokeWidth={3} className="text-amber-400 shrink-0" />
                <span className="tracking-tight">{language === 'am' ? 'አፕ ጫን' : 'Install'}</span>
              </button>
            )}

          <button
            type="button"
            onClick={() => navigate('/news')}
            className="relative shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 dark:hover:bg-amber-900/60 border border-amber-200/90 dark:border-amber-500/40 text-amber-800 dark:text-amber-300 font-black text-[10.5px] active:scale-95 transition-all shadow-2xs"
            aria-label={language === 'am' ? 'ዜናዎች እና ማሳወቂያዎች' : 'News & Alerts'}
          >
            <Bell size={13} strokeWidth={2.6} className={unreadNewsCount > 0 ? 'text-amber-600 dark:text-amber-400 animate-bounce' : 'text-amber-600 dark:text-amber-400'} />
            <span className="whitespace-nowrap">{language === 'am' ? 'ዜና' : 'News'}</span>
            {unreadNewsCount > 0 && (
              <span className="min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center shadow-sm leading-none">
                {unreadNewsCount > 99 ? '99+' : unreadNewsCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center space-x-2.5 text-right shrink-0">
          <div className="flex flex-col items-center">
            <div className="flex items-center space-x-0.5 text-purple-500 dark:text-purple-400 mb-0.2">
              <Gift size={12} />
            </div>
            <p className="text-[11px] font-bold text-slate-700 dark:text-purple-300">{formatMoney(user?.bonus_balance)} {t[language].home.etb}</p>
          </div>
          <div className="flex flex-col items-end">
            <p className="text-[9px] text-slate-400 dark:text-slate-400 font-bold uppercase tracking-wider">{t[language].home.wallet}</p>
            <p className="text-xs font-black text-emerald-600 dark:text-emerald-400 drop-shadow-[0_0_8px_rgba(16,185,129,0.25)]">{formatMoney(user?.main_balance)} {t[language].home.etb}</p>
          </div>
        </div>
      </div>

      {/* ACTION BUTTONS */}
      <div className="px-3 grid grid-cols-4 gap-2 shrink-0">
        <Link
          to="/deposit"
          onClick={(e) => {
            if (!user && !WebApp?.initData) {
              e.preventDefault();
              setAuthModalOpen(true);
            }
          }}
          className="flex flex-col items-center justify-center space-y-0.5 bg-gradient-to-br from-amber-400 via-amber-500 to-yellow-500 hover:from-amber-300 hover:to-yellow-400 active:scale-95 text-slate-950 py-2 rounded-xl font-black text-[10.5px] shadow-[0_4px_14px_rgba(245,158,11,0.3)] border border-amber-300/40 transition-all"
        >
          <PlusCircle size={16} className="text-slate-950 stroke-[2.5]" />
          <span>{t[language].home.deposit}</span>
        </Link>
        <Link
          to="/withdraw"
          onClick={(e) => {
            if (!user && !WebApp?.initData) {
              e.preventDefault();
              setAuthModalOpen(true);
            }
          }}
          className="flex flex-col items-center justify-center space-y-0.5 bg-white dark:bg-[#0f172a] border border-gray-200 dark:border-slate-800 hover:bg-gray-50 dark:hover:bg-[#1a253e] dark:hover:border-cyan-500/40 active:scale-95 text-slate-700 dark:text-slate-100 py-2 rounded-xl font-black text-[10.5px] shadow-2xs dark:shadow-xs transition-all"
        >
          <ArrowDownToLine size={16} className="text-cyan-600 dark:text-cyan-400 stroke-[2.2]" />
          <span>{t[language].home.withdraw}</span>
        </Link>
        <button
          onClick={handleInvite}
          className="flex flex-col items-center justify-center space-y-0.5 bg-white dark:bg-[#0f172a] border border-gray-200 dark:border-slate-800 hover:bg-gray-50 dark:hover:bg-[#1a253e] dark:hover:border-purple-500/40 active:scale-95 text-slate-700 dark:text-slate-100 py-2 rounded-xl font-black text-[10.5px] shadow-2xs dark:shadow-xs transition-all"
        >
          <Share2 size={16} className="text-purple-600 dark:text-purple-400 stroke-[2.2]" />
          <span>{t[language].home.invite}</span>
        </button>
        <div className="relative">
          <Link
            to="/help-videos"
            className="relative flex flex-col items-center justify-center space-y-0.5 bg-slate-950 dark:bg-[#0f172a] hover:bg-slate-900 dark:hover:bg-[#1a253e] active:scale-95 text-white py-2 rounded-xl font-black text-[10.5px] shadow-2xs dark:shadow-xs transition-all border border-slate-800 dark:border-slate-800 dark:hover:border-rose-500/40"
          >
            <span className="absolute -top-1 -right-1 bg-gradient-to-r from-amber-400 to-rose-500 text-white text-[7px] font-black px-1.5 py-0.2 rounded-full shadow-[0_0_8px_rgba(244,63,94,0.5)] tracking-wider uppercase">
              {t[language].home.guide}
            </span>
            <Clapperboard size={16} className="text-rose-500 dark:text-rose-400 stroke-[2.2]" />
            <span>{t[language].home.videos}</span>
          </Link>
        </div>
      </div>

      {/* HERO LIVE BINGO BANNER */}
      <div className="px-4 shrink-0 space-y-2">
        {activeBonusDrop && activeBonusDrop.status === 'scheduled' && (
          <button
            type="button"
            onClick={() => {
              if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.impactOccurred('light');
              navigate('/bonus');
            }}
            className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-2xl bg-gradient-to-r from-indigo-600 via-violet-600 to-amber-500 text-white shadow-[0_6px_18px_rgba(99,102,241,0.35)] border border-amber-200/70 active:scale-[0.98] transition-all cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                <Clock size={16} className="text-amber-200 animate-pulse" />
              </span>
              <div className="text-left min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[8.5px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-300 text-slate-900 shrink-0">
                    {language === 'am' ? 'በቅርቡ' : 'SOON'} • {formatEat24h(activeBonusDrop.starts_at)} EAT
                  </span>
                  <p className="text-[11px] font-black leading-tight truncate">
                    {language === 'am' ? activeBonusDrop.title_am : activeBonusDrop.title}
                  </p>
                </div>
                <p className="text-[9.5px] font-bold text-indigo-100 leading-tight truncate mt-0.5">
                  {(language === 'am' ? activeBonusDrop.subtitle_am : activeBonusDrop.subtitle)}{' '}
                  • {activeBonusDrop.max_claims} {language === 'am' ? 'ተጫዋቾች' : 'players'}
                </p>
              </div>
            </div>
            <div className="px-2.5 py-1 rounded-xl bg-white text-indigo-700 text-[10px] font-black tracking-wide shrink-0 shadow-xs text-center">
              <span className="block text-[8px] uppercase text-amber-600 leading-none">
                {language === 'am' ? 'ቀሪ ጊዜ' : 'Starts In'}
              </span>
              <span className="font-mono text-[11px] font-black">
                {formatCountdownHms(new Date(activeBonusDrop.starts_at).getTime() - bonusClockNowMs)}
              </span>
            </div>
          </button>
        )}

        {activeBonusDrop && activeBonusDrop.status === 'active' && (
          <button
            type="button"
            onClick={() => {
              if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.impactOccurred('medium');
              navigate('/bonus');
            }}
            className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-gradient-to-r from-rose-500 via-orange-500 to-amber-500 text-white shadow-[0_6px_18px_rgba(244,63,94,0.38)] border border-amber-200/70 active:scale-[0.98] transition-all cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className={`w-7 h-7 rounded-xl bg-white/20 flex items-center justify-center shrink-0 ${!activeBonusDrop.already_claimed && activeBonusDrop.remaining_claims > 0 ? 'animate-bounce' : ''}`}>
                <Gift size={15} className="text-white" />
              </span>
              <div className="text-left min-w-0">
                <p className="text-[11px] font-black leading-tight truncate">
                  {language === 'am' ? activeBonusDrop.title_am : activeBonusDrop.title}
                </p>
                <p className="text-[9.5px] font-bold text-amber-100 leading-tight truncate">
                  {(language === 'am' ? activeBonusDrop.subtitle_am : activeBonusDrop.subtitle)}{' '}
                  • {activeBonusDrop.claimed_count}/{activeBonusDrop.max_claims} {language === 'am' ? 'ተወስዷል' : 'claimed'}
                </p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-xl bg-white text-rose-600 text-[10px] font-black uppercase tracking-wide shrink-0 shadow-xs">
              {activeBonusDrop.already_claimed
                ? (language === 'am' ? '✓ ተወስዷል →' : '✓ Claimed →')
                : activeBonusDrop.all_claimed || activeBonusDrop.remaining_claims <= 0
                ? (language === 'am' ? 'ዝርዝር ይመልከቱ →' : 'View List →')
                : (language === 'am' ? `${activeBonusDrop.reward_amount} ብር ውሰድ →` : `Claim ${activeBonusDrop.reward_amount} ETB →`)}
            </span>
          </button>
        )}

        <div className="block relative rounded-2xl overflow-hidden shadow-xl min-h-[206px] sm:min-h-[214px] flex flex-col justify-between border border-amber-200/60 dark:border-amber-500/30 transition-all">
          {/* Light mode warm champagne, dark mode luxury midnight blue */}
          <div className="absolute inset-0 pointer-events-none bg-gradient-to-br from-[#fffbf0] via-[#fef3c7] to-[#fffbf0] dark:from-[#090e1c] dark:via-[#131b2e] dark:to-[#0c1224]" />
          
          {/* Subtle radial glow in center */}
          <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_50%_55%,rgba(251,191,36,0.2)_0%,transparent_72%)] dark:bg-[radial-gradient(ellipse_at_50%_50%,rgba(245,158,11,0.22)_0%,rgba(16,185,129,0.12)_45%,transparent_72%)]" />
          
          {/* Top border neon accent */}
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-amber-400 via-orange-400 to-emerald-400 dark:from-amber-500 dark:via-orange-500 dark:to-emerald-500 shadow-[0_0_10px_rgba(245,158,11,0.4)] pointer-events-none" />

          {/* Scrolling marquee strip — unposted real & system player approved deposits & withdrawals */}
          <div className="relative z-10 mt-1 overflow-hidden py-1.5 bg-amber-50/85 dark:bg-[#080d19]/85 border-b border-amber-200/60 dark:border-amber-500/20 pointer-events-none">
            {liveProofItems.length > 0 ? (() => {
              const repeatedBase = liveProofItems.length < 4
                ? Array.from({ length: Math.ceil(4 / liveProofItems.length) }).flatMap(() => liveProofItems)
                : liveProofItems;
              const marqueeLoop = [...repeatedBase, ...repeatedBase];
              return (
                <div
                  className="flex whitespace-nowrap w-max animate-marquee"
                  style={{ animationDuration: `${Math.max(12, repeatedBase.length * 4)}s` }}
                >
                  {marqueeLoop.map((item, i) => (
                    <span
                      key={`${item.id}-${i}`}
                      className="font-black text-[10px] tracking-[0.06em] px-4 shrink-0 flex items-center gap-1.5 text-slate-700 dark:text-amber-200"
                    >
                      <span className={item.type === 'deposit' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-300'}>
                        {item.type === 'deposit' ? '📥' : '📤'}
                      </span>
                      <span className="text-slate-800 dark:text-white">{item.name}</span>
                      <span className={item.type === 'deposit' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                        {item.type === 'deposit' ? '+' : '-'}{Number(item.amount || 0).toLocaleString('en-US')} {t[language].home.etb}
                      </span>
                      <span className="text-[9px] font-bold text-slate-500 dark:text-slate-400">
                        ({item.type === 'deposit' ? t[language].home.depositProofLabel : t[language].home.withdrawProofLabel})
                      </span>
                      <span className="text-amber-500/60 dark:text-amber-500/40">&nbsp;·&nbsp;</span>
                    </span>
                  ))}
                </div>
              );
            })() : (
              <div className="flex items-center justify-center w-full px-3 text-[10px] font-black text-amber-800/80 dark:text-amber-300/80 tracking-wide gap-3">
                <span>📥 {t[language].home.depositProofLabel}</span>
                <span className="opacity-40">·</span>
                <span>📤 {t[language].home.withdrawProofLabel}</span>
              </div>
            )}
          </div>

          {/* ── 2 SIDE-BY-SIDE ROOM CATEGORY CARDS (OFFICIAL vs 100-CARTELA MINI ROOM) ── */}
          <div className="relative z-10 grid grid-cols-2 gap-2.5 px-2.5 pt-2.5 pb-2 flex-1">
            {/* LEFT: OFFICIAL HDASE BINGO (Default) */}
            <button
              type="button"
              onClick={() => handleSelectHeroRoom(HDASE_OFFICIAL_ROOM_ID)}
              className={`relative rounded-2xl p-2.5 text-left flex flex-col justify-between transition-all duration-200 cursor-pointer active:scale-[0.97] overflow-hidden border-2 ${
                activeRoomId === HDASE_OFFICIAL_ROOM_ID
                  ? 'bg-gradient-to-br from-amber-50 via-white to-orange-50 dark:from-[#171d2e] dark:via-[#1e263c] dark:to-[#241b12] border-amber-500 shadow-[0_8px_22px_-6px_rgba(245,158,11,0.5)]'
                  : 'bg-white/70 dark:bg-[#0d1426]/80 border-slate-200/80 dark:border-slate-700/70 opacity-85 hover:opacity-100'
              }`}
            >
              <div className="flex items-center justify-between gap-1 flex-nowrap min-w-0">
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[8px] font-black uppercase tracking-wide whitespace-nowrap shrink-0 leading-none">
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${activeRoomId === HDASE_OFFICIAL_ROOM_ID ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400'}`} />
                  {language === 'am' ? 'ዋና ክፍል' : 'Official'}
                </span>
                {activeRoomId === HDASE_OFFICIAL_ROOM_ID && (
                  <span className="text-[7.5px] font-black px-1.5 py-0.5 rounded-full bg-amber-500 text-white shadow-xs whitespace-nowrap shrink-0 leading-none">
                    {language === 'am' ? '✓ ተመርጧል' : '✓ ACTIVE'}
                  </span>
                )}
              </div>

              <div className="my-1.5">
                <div className="text-[15px] font-black leading-tight tracking-tight">
                  <span className="text-slate-900 dark:text-white">{t[language].home.brandFirst} </span>
                  <span className="text-orange-500">{t[language].home.brandSecond}</span>
                </div>
                <p className="text-[9.5px] font-bold text-slate-500 dark:text-slate-400 mt-0.5">
                  {language === 'am' ? '500 ካርቴላ • ትልቅ ደራሽ' : '500 Cartelas • Big Pool'}
                </p>
              </div>

              <div className="flex items-center justify-between pt-1 border-t border-amber-200/60 dark:border-slate-700/60 text-[9.5px] font-black">
                <span className="text-emerald-600 dark:text-emerald-400">
                  👥 {officialDisplayPlayers.toLocaleString('en-US')}
                </span>
                <span className="text-amber-700 dark:text-amber-300">
                  {language === 'am' ? 'ክላሲክ' : 'CLASSIC'}
                </span>
              </div>
            </button>

            {/* RIGHT: SECOND ROOM (100-CARTELA MINI ROOM) */}
            <button
              type="button"
              onClick={() => handleSelectHeroRoom(HDASE_MINI_ROOM_ID)}
              className={`relative rounded-2xl p-2.5 text-left flex flex-col justify-between transition-all duration-200 cursor-pointer active:scale-[0.97] overflow-hidden border-2 ${
                activeRoomId === HDASE_MINI_ROOM_ID
                  ? 'bg-gradient-to-br from-emerald-50 via-white to-teal-50 dark:from-[#0f2422] dark:via-[#122b2b] dark:to-[#0f2027] border-emerald-500 shadow-[0_8px_22px_-6px_rgba(16,185,129,0.5)]'
                  : 'bg-white/70 dark:bg-[#0d1426]/80 border-slate-200/80 dark:border-slate-700/70 opacity-85 hover:opacity-100'
              }`}
            >
              <div className="flex items-center justify-between gap-1 flex-nowrap min-w-0">
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 text-[8px] font-black uppercase tracking-wide whitespace-nowrap shrink-0 leading-none">
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${activeRoomId === HDASE_MINI_ROOM_ID ? 'bg-emerald-500 animate-pulse' : 'bg-teal-400'}`} />
                  {language === 'am' ? '100 ካርቴላ' : 'Mini 100'}
                </span>
                {activeRoomId === HDASE_MINI_ROOM_ID && (
                  <span className="text-[7.5px] font-black px-1.5 py-0.5 rounded-full bg-emerald-500 text-white shadow-xs whitespace-nowrap shrink-0 leading-none">
                    {language === 'am' ? '✓ ተመርጧል' : '✓ ACTIVE'}
                  </span>
                )}
              </div>

              <div className="my-1.5">
                <div className="text-[15px] font-black leading-tight tracking-tight">
                  <span className="text-slate-900 dark:text-white">{language === 'am' ? 'ህዳሴ ' : 'HDASE '}</span>
                  <span className="text-emerald-600 dark:text-emerald-400">100</span>
                </div>
                <p className="text-[9.5px] font-bold text-slate-500 dark:text-slate-400 mt-0.5">
                  {language === 'am' ? '100 ካርቴላ • ፈጣን ማሸነፍ' : '100 Cartelas • Fast Win'}
                </p>
              </div>

              <div className="flex items-center justify-between pt-1 border-t border-emerald-200/60 dark:border-slate-700/60 text-[9.5px] font-black">
                <span className="text-emerald-600 dark:text-emerald-400">
                  👥 {miniDisplayPlayers.toLocaleString('en-US')}
                </span>
                <span className="text-teal-700 dark:text-teal-300">
                  {language === 'am' ? 'ፈጣን' : 'FAST'}
                </span>
              </div>
            </button>
          </div>

          {/* ── BOTTOM BAR: SUPPORT (left) | PLAY NOW (center) | PHONE (right) ── */}
          <div className="relative z-20 px-2 pb-2 pt-0.5 flex items-center justify-between gap-1.5">
            {/* SUPPORT button — left */}
            <button
              type="button"
              onClick={e => {
                e.preventDefault();
                e.stopPropagation();
                if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.impactOccurred('medium');
                const target = (supportUsername || 'Mosque_Dona').replace('@', '').trim();
                const tgUrl = `https://t.me/${target}`;
                if (typeof WebApp !== 'undefined' && WebApp.openTelegramLink) {
                  WebApp.openTelegramLink(tgUrl);
                } else {
                  window.open(tgUrl, '_blank');
                }
              }}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-gradient-to-r from-cyan-400 via-cyan-400 to-teal-400 text-slate-950 border border-cyan-200/90 dark:border-cyan-300/40 shadow-xs active:scale-95 transition-all select-none shrink-0"
            >
              <Headphones size={11} className="stroke-[2.5]" />
              <span className="text-[9px] font-black tracking-wide uppercase leading-none">
                {t[language].home.supportBtn}
              </span>
            </button>

            {/* PLAY NOW (አሁን ይጫወቱ →) — CENTER between Support and Phone */}
            <Link
              to={`/bingo/live?room=${activeRoomId}`}
              onClick={(e) => {
                if (!user && !WebApp?.initData) {
                  e.preventDefault();
                  setAuthModalOpen(true);
                  return;
                }
                if (isBalanceReady && playableBalance < minPlayableStake) {
                  e.preventDefault();
                  openInsufficientBalanceNotice(minPlayableStake);
                  return;
                }
                if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.impactOccurred('medium');
              }}
              className="flex-1 text-center bg-gradient-to-r from-orange-500 via-amber-500 to-orange-500 hover:from-orange-600 hover:to-amber-600 text-white px-3 py-1.5 rounded-full font-black text-[11px] shadow-[0_4px_14px_rgba(249,115,22,0.45)] border border-amber-300/40 active:scale-95 transition-all truncate"
            >
              {t[language].home.playNow}
            </Link>

            {/* Ethiopia Phone — right */}
            <button
              type="button"
              onClick={e => {
                e.preventDefault();
                e.stopPropagation();
                if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.impactOccurred('medium');
                window.location.href = `tel:${formatEthPhone(supportPhoneEth).replace(/[\s()\-]/g, '')}`;
              }}
              className="flex items-center gap-1 px-2 py-1.5 rounded-full bg-black/5 dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-700/60 text-slate-900 dark:text-slate-200 active:scale-95 active:opacity-75 transition-all shrink-0"
            >
              <span className="text-[12px] leading-none" role="img" aria-label="Ethiopia">🇪🇹</span>
              <span className="text-[9.5px] font-black leading-none tracking-tight">{formatEthPhone(supportPhoneEth)}</span>
            </button>
          </div>
        </div>
      </div>

      {/* ══════════ LIVE STAKE TABLES SECTION (SELECT MEDEB) ══════════ */}
      <div className="px-3 pb-2">
        {/* Section title: SELECT MEDEB */}
        <div className="flex items-center justify-between mb-2 px-0.5">
          <h2 className="text-xs font-black text-slate-800 dark:text-white tracking-wider uppercase flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.8)] inline-block" />
            <span>{t[language].home.selectMedeb}</span>
          </h2>
          <button
            onClick={() => handleManualRefresh()}
            className="w-6 h-6 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-[#131b2e] dark:hover:bg-[#1c2742] border border-slate-200/60 dark:border-slate-700/70 text-slate-500 dark:text-slate-300 flex items-center justify-center active:scale-95 transition-all"
            title={t[language].home.refresh}
          >
            <RefreshCw size={11} className={manualRefreshing ? 'animate-spin text-amber-500' : ''} />
          </button>
        </div>

        {/* 4 Live Stake Tables Grid */}
        <div className="grid grid-cols-2 gap-2.5">
          {activeStakes.map((stake, idx) => {
            const hg = homeGames[stake];
            const pool = hg?.pool || 0;
            const players = hg?.players || 0;
            const isCalling = hg?.status === 'calling';
            const timeLeft = homeTimeLeft[stake] || 0;
            const isCountingDown = hg?.status === 'waiting' && players >= 2 && timeLeft > 0 && timeLeft <= 120;
            const isStarting = hg?.status === 'waiting' && players >= 2 && timeLeft === 0 && hg?.start_at && (new Date(hg.start_at).getTime() <= Date.now() + 4000);
            const isLiveCalling = isCalling || isStarting;
            const displayPool = pool > 0 ? pool : (players >= 2 ? Math.floor(players * stake * (players >= 3 ? 0.8 : 1)) : 0);

            const THEMES = [
              { gradient: 'from-[#1e40af] via-[#2563eb] to-[#3b82f6]' }, // Blue
              { gradient: 'from-[#047857] via-[#059669] to-[#10b981]' }, // Green
              { gradient: 'from-[#7e22ce] via-[#9333ea] to-[#a855f7]' }, // Purple
              { gradient: 'from-[#b91c1c] via-[#dc2626] to-[#ef4444]' }, // Red
            ];

            const theme = THEMES[idx % THEMES.length];

            const handleJoin = () => {
              if (!user && !WebApp?.initData) {
                setAuthModalOpen(true);
                return;
              }
              if (isBalanceReady && playableBalance < stake) {
                openInsufficientBalanceNotice(stake);
                return;
              }
              if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.impactOccurred('medium');
              navigate(`/bingo/live?stake=${stake}&room=${activeRoomId}`);
            };

            return (
              <div
                key={stake}
                onClick={handleJoin}
                className="bg-white dark:bg-[#0c1222] rounded-2xl shadow-[0_2px_12px_rgba(0,0,0,0.06)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.45)] border border-slate-100/90 dark:border-slate-800/80 dark:hover:border-slate-700 overflow-hidden flex flex-col cursor-pointer active:scale-[0.98] transition-all"
              >
                {/* Header with vibrant gradient (exact height ~64px, snug & centered) - Displays DERASH */}
                <div
                  className={`h-16 bg-gradient-to-r ${theme.gradient} flex items-center justify-center relative rounded-t-2xl`}
                >
                  <span className="text-white font-black text-3xl tracking-tight drop-shadow-[0_2px_6px_rgba(0,0,0,0.4)] select-none">
                    {displayPool || 0}
                  </span>
                  <div className="absolute top-2 right-2 bg-white/25 dark:bg-black/35 backdrop-blur-xs text-white text-[8.5px] font-black px-1.5 py-0.5 rounded tracking-wider border border-white/20 select-none">
                    {t[language].home.derash}
                  </div>
                </div>

                {/* 2-Column Stats Row: PLAYERS and STATUS (Clickable as part of the card) */}
                <div className="px-3 py-2 flex items-center justify-around text-center border-b border-slate-50 dark:border-slate-800/80 bg-white dark:bg-[#080d19] select-none">
                  <div className="flex-1 flex flex-col items-center">
                    <span className="text-[8.5px] font-bold text-slate-400 dark:text-slate-400 uppercase tracking-wider">{t[language].home.players}</span>
                    <span className="text-[11px] font-black text-emerald-500 dark:text-emerald-400 drop-shadow-[0_0_6px_rgba(16,185,129,0.35)] mt-0.5">{players}</span>
                  </div>
                  <div className="w-px h-6 bg-slate-100 dark:bg-slate-800/80" />
                  <div className="flex-1 flex flex-col items-center">
                    <span className="text-[8.5px] font-bold text-slate-400 dark:text-slate-400 uppercase tracking-wider">{t[language].home.status}</span>
                    <span className={`text-[11px] font-black mt-0.5 ${
                      isLiveCalling
                        ? 'text-emerald-500 dark:text-emerald-400 animate-pulse drop-shadow-[0_0_8px_rgba(16,185,129,0.5)]'
                        : isCountingDown
                        ? 'text-amber-500 dark:text-amber-400 drop-shadow-[0_0_6px_rgba(245,158,11,0.35)]'
                        : 'text-orange-400 dark:text-amber-500/80 font-bold'
                    }`}>
                      {isLiveCalling ? t[language].home.calling : isCountingDown ? `${timeLeft}${t[language].home.secShort}` : t[language].home.waiting}
                    </span>
                  </div>
                </div>

                {/* Bottom Action Button: Displays STAKE amount */}
                <div className="p-2 pt-1.5 bg-white dark:bg-[#080d19]">
                  <button
                    type="button"
                    className="w-full bg-[#eef3f9] hover:bg-[#e2eaf5] dark:bg-[#12192c] dark:hover:bg-[#19233d] text-slate-800 dark:text-slate-100 font-black py-2 rounded-xl text-xs transition-all shadow-2xs dark:shadow-xs border border-slate-200/60 dark:border-slate-700/80 flex items-center justify-center pointer-events-none"
                  >
                    {stake} {t[language].home.etb}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

    </div>
  );
}
