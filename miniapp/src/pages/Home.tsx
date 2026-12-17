import { useState, useEffect, useRef, useMemo } from 'react';
import { useGameStore } from '../store/gameStore';
import { t } from '../lib/translations';
import { Gift, ArrowDownToLine, Share2, PlusCircle, Info, DoorOpen, Users, Gamepad2, RefreshCw, ChevronDown, Clapperboard, Play, X, Sparkles, Volume2, VolumeX, Headphones, Flame, Clock } from 'lucide-react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import { supabase } from '../lib/supabase';
import LoyaltyRewardModal from '../components/LoyaltyRewardModal';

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
  const { user, language, rooms, selectedRoomId: storeSelectedRoomId, selectRoom, activeBonusDrop, fetchActiveBonusDrop, fetchRooms, subscribeToRooms, setAuthModalOpen } = useGameStore();
  const navigate = useNavigate();
  const location = useLocation();

  const [homeGames, setHomeGames] = useState<Record<number, { pool: number; start_at?: string; status: string; players: number }>>({});
  const fetchPoolsRef = useRef<() => void>(() => {});
  const [homeTimeLeft, setHomeTimeLeft] = useState<Record<number, number>>({});
  const [bonusClockNowMs, setBonusClockNowMs] = useState<number>(() => Date.now());
  const bonusZeroSyncedRef = useRef<string | null>(null);
  const [announcement, setAnnouncement] = useState<{ message: string; maxViews: number } | null>(null);
  const [showAnnouncement, setShowAnnouncement] = useState(false);
  const announcementShownRef = useRef(false);

  // Home Video Guide Popup state
  const [loyaltyReward, setLoyaltyReward] = useState<any>(null);
  const [showLoyaltyModal, setShowLoyaltyModal] = useState(false);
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

  const handleManualRefresh = async () => {
    setManualRefreshing(true);
    await Promise.allSettled([fetchRooms(), fetchPoolsRef.current()]);
    setTimeout(() => setManualRefreshing(false), 500);
  };

  const HDASE_OFFICIAL_ROOM_ID = 'd7c9114a-e112-426f-8f9b-13c00050279c';

  // Read URL param ?room=... if present
  const urlRoomId = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const sp = new URLSearchParams(window.location.search);
    return sp.get('room') || sp.get('roomId');
  }, [location.search]);

  // Read explicitly chosen room from store / localStorage
  const selectedRoomId = storeSelectedRoomId || (typeof window !== 'undefined' ? localStorage.getItem('hdase_selected_room_id') : null);
  // Read session room if user entered via a direct invite link this session
  const sessionRoomId = typeof window !== 'undefined' ? sessionStorage.getItem('hdase_session_room') : null;
  const userDbRoomId = (user as any)?.room_id || null;

  const activeRoom = useMemo(() => {
    // 1. URL parameter explicitly passed in route
    if (urlRoomId) {
      const found = rooms.find(r => r.id === urlRoomId);
      if (found) return found;
    }
    // 2. Explicitly selected room from Profile -> Room Selection or store
    if (selectedRoomId) {
      const found = rooms.find(r => r.id === selectedRoomId);
      if (found) return found;
    }
    // 3. Session room from invite link entered during this visit
    if (sessionRoomId) {
      const found = rooms.find(r => r.id === sessionRoomId);
      if (found) return found;
    }
    // 4. User's stored room on backend
    if (userDbRoomId) {
      const found = rooms.find(r => r.id === userDbRoomId);
      if (found) return found;
    }
    // 5. Default: Official HDASE BINGO room
    const official = rooms.find(r => r.id === HDASE_OFFICIAL_ROOM_ID || r.room_name?.trim().toUpperCase() === 'HDASE BINGO');
    if (official) return official;

    const pinned = rooms.find(r => r.is_pinned);
    if (pinned) return pinned;

    return rooms[0] || null;
  }, [rooms, urlRoomId, selectedRoomId, sessionRoomId, userDbRoomId]);

  const activeRoomId = activeRoom?.id || HDASE_OFFICIAL_ROOM_ID;
  const isOfficialHdase = !activeRoom || activeRoom.id === HDASE_OFFICIAL_ROOM_ID || activeRoom.room_name?.trim().toUpperCase().includes('HDASE');

  const handleSwitchToOfficialHdase = async () => {
    if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.impactOccurred('medium');
    const official = rooms.find(r => r.id === HDASE_OFFICIAL_ROOM_ID || r.room_name?.trim().toUpperCase().includes('HDASE'));
    await selectRoom(official?.id || HDASE_OFFICIAL_ROOM_ID, true);
    if (location.search) {
      navigate('/', { replace: true });
    }
  };
  const activeStakes = useMemo(() => {
    if (activeRoom && Array.isArray(activeRoom.stakes) && activeRoom.stakes.length === 4) {
      return activeRoom.stakes.map(Number);
    }
    return [5, 10, 20, 35];
  }, [activeRoom]);


  useEffect(() => {
    let isMounted = true;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const fetchPools = async () => {
      if (document.visibilityState === 'hidden') return;
      let loadedPools: any[] | null = null;
      try {
        const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
        const token = typeof window !== 'undefined' ? localStorage.getItem('hdase_pwa_token') : null;
        const hdrs: Record<string, string> = { 'Content-Type': 'application/json' };
        if (initData) hdrs['x-telegram-init-data'] = initData;
        if (token) hdrs['Authorization'] = `Bearer ${token}`;

        const url = `${API_URL}/bingo/pools?room=${activeRoomId}&_t=${Date.now()}`;
        const r = await fetch(url, { headers: hdrs });
        if (r.ok) {
          const d = await r.json();
          if (Array.isArray(d.pools)) loadedPools = d.pools;
        }
      } catch {}

      if (!loadedPools) {
        let q = supabase
          .from('bingo_games')
          .select('id, stake, prize_pool, total_players, start_at, status, room_id')
          .in('status', ['waiting', 'calling'])
          .eq('room_id', activeRoomId)
          .order('created_at', { ascending: false });

        const { data: dbGames } = await q;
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
            // Priority: calling over waiting; higher player count over 0 players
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

    // Fast polling fallback: every 1.2s to guarantee instant sync of derash, players, and countdown
    pollTimer = setInterval(fetchPools, 1200);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchPools();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const ch = supabase.channel(`home_pools_${activeRoomId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bingo_games' }, () => {
        if (isMounted) fetchPools();
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'bingo_players' }, () => {
        if (isMounted) fetchPools();
      })
      .subscribe();

    return () => {
      isMounted = false;
      if (pollTimer) clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      supabase.removeChannel(ch);
    };
  }, [activeRoomId]);

  useEffect(() => {
    const update = () => {
      if (document.visibilityState === 'hidden') return;
      let shouldRefresh = false;
      setHomeTimeLeft(prev => {
        const next: Record<number, number> = {};
        for (const [stake, g] of Object.entries(homeGames)) {
          const pCount = Number(g.players || 0);
          if (g.status === 'waiting' && g.start_at && pCount >= 2) {
            const diff = Math.ceil((new Date(g.start_at).getTime() - Date.now()) / 1000);
            if (diff > 0 && diff <= 120) {
              next[Number(stake)] = diff;
            } else {
              next[Number(stake)] = 0;
              // Transition from counting down to 0: immediately refresh to flip to calling!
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
        // Phone numbers from DB
        if (data?.support_phone_eth) setSupportPhoneEth(data.support_phone_eth);
        if (data?.username) setSupportUsername(data.username);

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
        }
      })
      .catch(() => {});
  }, []);
  // ----------------------------------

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
              <span>Got it, Let's Play!</span>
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
                Got it!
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

      {/* HEADER */}
      <div className="bg-white dark:bg-[#0b1020]/95 backdrop-blur-md px-3.5 py-1.5 shadow-2xs border-b border-gray-100 dark:border-slate-800/80 flex items-center justify-between shrink-0 transition-colors">
        <div className="flex items-center space-x-2.5">
          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-emerald-400 to-teal-600 flex items-center justify-center text-white font-black text-sm shadow-[0_0_10px_rgba(16,185,129,0.35)]">
            {initial}
          </div>
          <div>
            <p className="font-black text-xs uppercase tracking-wider text-slate-800 dark:text-white leading-tight">
              {user?.first_name || 'USER'}
            </p>
            {user?.role !== 'user' && (
              <span className="text-[9px] bg-blue-100 dark:bg-blue-900/60 text-blue-600 dark:text-blue-300 px-1.5 py-0.2 rounded-full font-bold">
                {user?.role}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center space-x-3 text-right">
          <div className="flex flex-col items-center">
            <div className="flex items-center space-x-0.5 text-purple-500 dark:text-purple-400 mb-0.2">
              <Gift size={12} />
            </div>
            <p className="text-[11px] font-bold text-slate-700 dark:text-purple-300">{formatMoney(user?.bonus_balance)} ETB</p>
          </div>
          <div className="flex flex-col items-end">
            <p className="text-[9px] text-slate-400 dark:text-slate-400 font-bold uppercase tracking-wider">{t[language].home.wallet}</p>
            <p className="text-xs font-black text-emerald-600 dark:text-emerald-400 drop-shadow-[0_0_8px_rgba(16,185,129,0.25)]">{formatMoney(user?.main_balance)} ETB</p>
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
              Guide
            </span>
            <Clapperboard size={16} className="text-rose-500 dark:text-rose-400 stroke-[2.2]" />
            <span>Videos</span>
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

        {activeBonusDrop && activeBonusDrop.status === 'active' && activeBonusDrop.remaining_claims > 0 && !activeBonusDrop.already_claimed && (
          <button
            type="button"
            onClick={() => {
              if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.impactOccurred('medium');
              navigate('/bonus');
            }}
            className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-gradient-to-r from-rose-500 via-orange-500 to-amber-500 text-white shadow-[0_6px_18px_rgba(244,63,94,0.38)] border border-amber-200/70 active:scale-[0.98] transition-all cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-7 h-7 rounded-xl bg-white/20 flex items-center justify-center shrink-0 animate-bounce">
                <Gift size={15} className="text-white" />
              </span>
              <div className="text-left min-w-0">
                <p className="text-[11px] font-black leading-tight truncate">
                  {language === 'am' ? activeBonusDrop.title_am : activeBonusDrop.title}
                </p>
                <p className="text-[9.5px] font-bold text-amber-100 leading-tight truncate">
                  {(language === 'am' ? activeBonusDrop.subtitle_am : activeBonusDrop.subtitle)}{' '}
                  • {activeBonusDrop.remaining_claims}/{activeBonusDrop.max_claims} {language === 'am' ? 'ቀርቷል' : 'left'}
                </p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-xl bg-white text-rose-600 text-[10px] font-black uppercase tracking-wide shrink-0 shadow-xs">
              {language === 'am' ? `${activeBonusDrop.reward_amount} ብር ውሰድ →` : `Claim ${activeBonusDrop.reward_amount} ETB →`}
            </span>
          </button>
        )}

        {!isOfficialHdase && (
          <button
            type="button"
            onClick={handleSwitchToOfficialHdase}
            className="w-full flex items-center justify-between gap-2 px-3.5 py-2 rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-orange-500 text-white shadow-[0_4px_14px_rgba(249,115,22,0.35)] border border-amber-300/60 active:scale-[0.98] transition-all cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                <Flame size={14} className="text-white fill-white/80 animate-pulse" />
              </span>
              <div className="text-left min-w-0">
                <p className="text-[11px] font-black leading-tight truncate">
                  {language === 'am' ? 'ወደ ኦፊሴላዊው HDASE BINGO ይግቡ' : 'Tap to HDASE Official Room'}
                </p>
                <p className="text-[9.5px] font-bold text-amber-100 leading-tight truncate">
                  {language === 'am'
                    ? `አሁን ያሉበት: ${activeRoom?.room_name || 'Room'} • ለመቀየር ይጫኑ`
                    : `In ${activeRoom?.room_name || 'Room'} • Switch in 1 tap`}
                </p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-xl bg-white text-orange-600 text-[10px] font-black uppercase tracking-wide shrink-0 shadow-xs">
              {language === 'am' ? 'HDASE ክፈት →' : 'Tap to HDASE →'}
            </span>
          </button>
        )}

        <Link
          to={`/bingo/live?room=${activeRoomId}`}
          onClick={() => {
            if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.impactOccurred('medium');
          }}
          className="block relative rounded-2xl overflow-hidden shadow-xl h-48 sm:h-52 flex flex-col items-center justify-center border border-amber-200/50 dark:border-amber-500/25 cursor-pointer active:scale-[0.99] transition-transform"
        >
          {/* Light mode warm champagne, dark mode luxury midnight blue */}
          <div className="absolute inset-0 pointer-events-none bg-gradient-to-br from-[#fffbf0] via-[#fef3c7] to-[#fffbf0] dark:from-[#090e1c] dark:via-[#131b2e] dark:to-[#0c1224]" />
          
          {/* Subtle radial glow in center */}
          <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_50%_60%,rgba(251,191,36,0.18)_0%,transparent_70%)] dark:bg-[radial-gradient(ellipse_at_50%_50%,rgba(245,158,11,0.22)_0%,rgba(249,115,22,0.12)_45%,transparent_70%)]" />
          
          {/* Top border neon accent */}
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-amber-400 via-orange-400 to-amber-400 dark:from-amber-500 dark:via-orange-500 dark:to-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.4)] pointer-events-none" />

          {/* Scrolling marquee strip — live room names */}
          <div className="absolute top-1 left-0 right-0 overflow-hidden py-1.5 bg-amber-50/80 dark:bg-[#080d19]/85 border-b border-amber-200/60 dark:border-amber-500/20 pointer-events-none" style={{ top: '4px' }}>
            {(() => {
              const publicOrUserRooms = rooms.filter(r => !r.is_private || (activeRoomId && r.id === activeRoomId));
              return publicOrUserRooms.length > 0 ? (
                <div className="flex whitespace-nowrap animate-marquee">
                  {[...publicOrUserRooms, ...publicOrUserRooms].map((room, i) => (
                    <span key={i} className="text-amber-700 dark:text-amber-300 font-black text-[10px] uppercase tracking-[0.2em] px-4 shrink-0 flex items-center gap-1">
                      🚪 {room.room_name} &nbsp;·&nbsp;
                    </span>
                  ))}
                </div>
              ) : (
                <div className="flex whitespace-nowrap animate-marquee">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <span key={i} className="text-amber-700 dark:text-amber-300 font-black text-[10px] uppercase tracking-[0.25em] px-5 shrink-0">
                      🚪 {activeRoom?.room_name || 'HDASE BINGO'} &nbsp;·&nbsp; 🏆 Live Rooms &nbsp;·&nbsp; 🔥 Play Now &nbsp;·&nbsp;
                    </span>
                  ))}
                </div>
              );
            })()}
          </div>

          {/* Main content: LIVE BINGO, HDASE BINGO, PLAY NOW button */}
          <div className="relative z-10 flex flex-col items-center text-center px-4 pt-6 pb-4">
            <span className="text-[10px] font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-widest mb-1.5 flex items-center gap-1.5 dark:bg-emerald-950/60 dark:border dark:border-emerald-500/30 dark:px-2.5 dark:py-0.5 dark:rounded-full dark:shadow-[0_0_10px_rgba(16,185,129,0.3)]">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              LIVE BINGO
            </span>
            {/* Split color title: HDASE dark, BINGO orange or Active Room Name */}
            {isOfficialHdase ? (
              <div className="mb-4 flex items-baseline gap-2">
                <span className="text-slate-900 dark:text-white font-black text-4xl tracking-wide leading-none drop-shadow-xs dark:drop-shadow-[0_2px_12px_rgba(255,255,255,0.2)]">HDASE</span>
                <span className="text-orange-500 font-black text-4xl tracking-wide leading-none drop-shadow-xs dark:drop-shadow-[0_2px_14px_rgba(249,115,22,0.5)]">BINGO</span>
              </div>
            ) : (
              <div className="mb-4 flex flex-col items-center">
                <div className="text-slate-900 dark:text-white font-black text-3xl sm:text-4xl tracking-wide leading-tight drop-shadow-xs uppercase">
                  {activeRoom?.room_name || 'BINGO ROOM'}
                </div>
              </div>
            )}
            <div className="bg-gradient-to-r from-orange-500 via-amber-500 to-orange-500 hover:from-orange-600 hover:to-amber-600 text-white px-9 py-2.5 rounded-full font-black text-sm shadow-[0_4px_18px_rgba(249,115,22,0.45)] border border-amber-300/30 active:scale-95 transition-all">
              PLAY NOW →
            </div>
          </div>

          {/* ── Support & Ethiopia phone numbers — bottom corners ── */}
          <div className="absolute bottom-1.5 left-2 right-2 flex justify-between items-center pointer-events-none z-20">
            {/* SUPPORT button — bottom left */}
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
              className="pointer-events-auto flex items-center gap-1.5 px-3 py-1 rounded-full bg-gradient-to-r from-cyan-400 via-cyan-400 to-teal-400 text-slate-950 border border-cyan-200/90 dark:border-cyan-300/40 shadow-xs active:scale-95 transition-all select-none shrink-0"
            >
              <Headphones size={11} className="stroke-[2.5]" />
              <span className="text-[9.5px] font-black tracking-widest uppercase leading-none">
                SUPPORT
              </span>
            </button>

            {/* Ethiopia — bottom right */}
            <button
              type="button"
              onClick={e => {
                e.preventDefault();
                e.stopPropagation();
                if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.impactOccurred('medium');
                window.location.href = `tel:${formatEthPhone(supportPhoneEth).replace(/[\s()\-]/g, '')}`;
              }}
              className="pointer-events-auto flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/5 dark:bg-slate-900/80 border border-transparent dark:border-slate-700/60 text-slate-900 dark:text-slate-200 active:scale-95 active:opacity-75 transition-all shrink-0"
            >
              <span className="text-[14px] leading-none" role="img" aria-label="Ethiopia">🇪🇹</span>
              <span className="text-[10.5px] font-black leading-none tracking-tight">{formatEthPhone(supportPhoneEth)}</span>
            </button>
          </div>
        </Link>
      </div>

      {/* ══════════ LIVE STAKE TABLES SECTION (SELECT MEDEB) ══════════ */}
      <div className="px-3 pb-2">
        {/* Section title: SELECT MEDEB */}
        <div className="flex items-center justify-between mb-2 px-0.5">
          <h2 className="text-xs font-black text-slate-800 dark:text-white tracking-wider uppercase flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.8)] inline-block" />
            <span>SELECT MEDEB</span>
          </h2>
          <button
            onClick={() => handleManualRefresh()}
            className="w-6 h-6 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-[#131b2e] dark:hover:bg-[#1c2742] border border-slate-200/60 dark:border-slate-700/70 text-slate-500 dark:text-slate-300 flex items-center justify-center active:scale-95 transition-all"
            title="Refresh"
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
                    ETB
                  </div>
                </div>

                {/* 2-Column Stats Row: PLAYERS and STATUS (Clickable as part of the card) */}
                <div className="px-3 py-2 flex items-center justify-around text-center border-b border-slate-50 dark:border-slate-800/80 bg-white dark:bg-[#080d19] select-none">
                  <div className="flex-1 flex flex-col items-center">
                    <span className="text-[8.5px] font-bold text-slate-400 dark:text-slate-400 uppercase tracking-wider">PLAYERS</span>
                    <span className="text-[11px] font-black text-emerald-500 dark:text-emerald-400 drop-shadow-[0_0_6px_rgba(16,185,129,0.35)] mt-0.5">{players}</span>
                  </div>
                  <div className="w-px h-6 bg-slate-100 dark:bg-slate-800/80" />
                  <div className="flex-1 flex flex-col items-center">
                    <span className="text-[8.5px] font-bold text-slate-400 dark:text-slate-400 uppercase tracking-wider">STATUS</span>
                    <span className={`text-[11px] font-black mt-0.5 ${
                      isLiveCalling
                        ? 'text-emerald-500 dark:text-emerald-400 animate-pulse drop-shadow-[0_0_8px_rgba(16,185,129,0.5)]'
                        : isCountingDown
                        ? 'text-amber-500 dark:text-amber-400 drop-shadow-[0_0_6px_rgba(245,158,11,0.35)]'
                        : 'text-orange-400 dark:text-amber-500/80 font-bold'
                    }`}>
                      {isLiveCalling ? 'Calling...' : isCountingDown ? `${timeLeft}s...` : 'Waiting...'}
                    </span>
                  </div>
                </div>

                {/* Bottom Action Button: Displays STAKE amount */}
                <div className="p-2 pt-1.5 bg-white dark:bg-[#080d19]">
                  <button
                    type="button"
                    className="w-full bg-[#eef3f9] hover:bg-[#e2eaf5] dark:bg-[#12192c] dark:hover:bg-[#19233d] text-slate-800 dark:text-slate-100 font-black py-2 rounded-xl text-xs transition-all shadow-2xs dark:shadow-xs border border-slate-200/60 dark:border-slate-700/80 flex items-center justify-center pointer-events-none"
                  >
                    {stake} ETB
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
