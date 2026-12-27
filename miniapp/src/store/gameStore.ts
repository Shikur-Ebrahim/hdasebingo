import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { User } from '../types';
import WebApp from '@twa-dev/sdk';
import { createClient } from '@supabase/supabase-js';
import { getOrCreateDeviceId } from '../lib/api';
import {
  StaffLockConfig,
  fetchStaffLockConfig,
  getCachedStaffLockConfig,
  getPersistedStaffLocked,
  hasPhoneBiometricEnabled,
  setCachedStaffLockConfig,
  setPersistedStaffLocked,
} from '../lib/staffLock';

const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY
);

// Clear legacy cached rooms for all users
if (typeof window !== 'undefined' && window.localStorage) {
  try {
    // Remove old cache keys that had preset rooms
    ['hdasebingo-cache', 'hdasebingo-rooms', 'hdasebingo-cache-v2'].forEach(key => {
      const raw = localStorage.getItem(key);
      if (raw && (raw.includes('preset-') || raw.includes('Abay') || raw.includes('Renaissance Dam'))) {
        localStorage.removeItem(key);
      }
    });
  } catch {}
}

export interface Room {
  id: string;
  room_name: string;
  room_number?: number;
  agent_id?: string;
  agent_name?: string;
  total_players: number;
  total_games: number;
  status: string;
  commission_rate?: number;
  is_pinned?: boolean;
  is_private?: boolean;
  system_players_pro_level?: number;
  system_players_enabled?: boolean;
  stakes?: number[];
  created_at?: string;
}

export interface BonusClaimFeedItem {
  id: string;
  first_name: string;
  username?: string | null;
  amount: number;
  claimed_at: string;
}

export interface ActiveBonusDrop {
  id: string;
  title: string;
  subtitle: string;
  title_am: string;
  subtitle_am: string;
  reward_amount: number;
  max_claims: number;
  claimed_count: number;
  remaining_claims: number;
  real_remaining_claims?: number;
  all_claimed?: boolean;
  starts_at: string;
  ends_at?: string | null;
  status: 'scheduled' | 'active' | 'completed' | 'cancelled';
  already_claimed: boolean;
  claimed_at?: string | null;
  server_now?: string;
  recent_claims?: BonusClaimFeedItem[];
}

interface GameStore {
  user: User | null;
  loading: boolean;
  error: string | null;
  isBlocked: boolean;
  isProfileOpen: boolean;
  isDarkMode: boolean;
  language: 'en' | 'am';
  languageUserSelected: boolean;
  rooms: Room[];
  selectedRoomId: string | null;
  activeBonusDrop: ActiveBonusDrop | null;
  isAuthModalOpen: boolean;
  adminSessionExpiresAt: number | null;
  isStaffLocked: boolean;
  staffLockConfig: StaffLockConfig | null;
  isStaffSecurityModalOpen: boolean;
  onboardingDismissedThisSession: boolean;
  setOnboardingDismissedThisSession: (dismissed: boolean) => void;
  setAuthModalOpen: (isOpen: boolean) => void;
  setStaffSecurityModalOpen: (isOpen: boolean) => void;
  setStaffLockConfig: (cfg: StaffLockConfig | null) => void;
  refreshStaffLockConfig: () => Promise<StaffLockConfig | null>;
  lockStaffScreen: () => void;
  unlockStaffScreen: () => void;
  loginPwa: (user: User, token: string, sessionExpiresAt?: number | null, lockConfig?: StaffLockConfig | null) => void;
  logoutPwa: () => void;
  setLanguage: (lang: 'en' | 'am') => void;
  setProfileOpen: (isOpen: boolean) => void;
  toggleDarkMode: () => void;
  selectRoom: (roomId: string, persistManual?: boolean) => Promise<void>;
  setActiveBonusDrop: (drop: ActiveBonusDrop | null) => void;
  fetchActiveBonusDrop: () => Promise<void>;
  fetchUser: () => Promise<void>;
  refreshBalance: () => Promise<void>;
  subscribeToBalance: () => () => void;
  fetchRooms: () => Promise<void>;
  subscribeToRooms: () => () => void;
}

const API_URL = import.meta.env.VITE_API_URL || '/api';

function getInitialSelectedRoomId(): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return localStorage.getItem('hdase_selected_room_id') || null;
    }
  } catch {}
  return null;
}

export const useGameStore = create<GameStore>()(
  persist(
    (set, get) => ({
      user: null,
      loading: false,
      error: null,
      isBlocked: false,
      isProfileOpen: false,
      isDarkMode: false,
      language: 'am',
      languageUserSelected: false,
      rooms: [],
      selectedRoomId: getInitialSelectedRoomId(),
      activeBonusDrop: null,
      isAuthModalOpen: false,
      isStaffLocked: false,
      staffLockConfig: null,
      isStaffSecurityModalOpen: false,
      onboardingDismissedThisSession: false,
      setOnboardingDismissedThisSession: (dismissed: boolean) =>
        set({ onboardingDismissedThisSession: dismissed }),
      adminSessionExpiresAt: (() => {
        try {
          if (typeof window !== 'undefined') {
            const raw = localStorage.getItem('hdase_admin_session_expires_at');
            const parsed = raw ? Number(raw) : NaN;
            return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
          }
        } catch {}
        return null;
      })(),

      setAuthModalOpen: (isOpen: boolean) => set({ isAuthModalOpen: isOpen }),
      setStaffSecurityModalOpen: (isOpen: boolean) => set({ isStaffSecurityModalOpen: isOpen }),
      setStaffLockConfig: (cfg: StaffLockConfig | null) => {
        const tid = get().user?.telegram_id;
        setCachedStaffLockConfig(tid, cfg);
        set({ staffLockConfig: cfg });
      },
      refreshStaffLockConfig: async () => {
        const u = get().user;
        if (!u || (u.role !== 'admin' && u.role !== 'worker')) return null;
        const cfg = await fetchStaffLockConfig(u.telegram_id);
        if (cfg) {
          set({ staffLockConfig: cfg });
        }
        return cfg;
      },
      lockStaffScreen: () => {
        const u = get().user;
        if (!u || (u.role !== 'admin' && u.role !== 'worker')) return;
        const cfg = get().staffLockConfig || getCachedStaffLockConfig(u.telegram_id);
        const hasAnySecret = Boolean(
          u.password_hash ||
            cfg?.has_password ||
            cfg?.has_pin ||
            cfg?.has_pattern ||
            hasPhoneBiometricEnabled(u.telegram_id)
        );
        if (!hasAnySecret) {
          set({ isStaffSecurityModalOpen: true });
          return;
        }
        setPersistedStaffLocked(u.telegram_id, true);
        set({ isStaffLocked: true });
      },
      unlockStaffScreen: () => {
        const u = get().user;
        if (u?.telegram_id) {
          setPersistedStaffLocked(u.telegram_id, false);
        }
        set({ isStaffLocked: false });
      },
      setActiveBonusDrop: (drop: ActiveBonusDrop | null) => set({ activeBonusDrop: drop }),
      fetchActiveBonusDrop: async () => {
        try {
          const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
          const pwaToken = typeof window !== 'undefined'
            ? (localStorage.getItem('hdase_pwa_token') || localStorage.getItem('pwa_token'))
            : null;
          const headers: Record<string, string> = {};
          if (initData) headers['x-telegram-init-data'] = initData;
          if (pwaToken) {
            headers['x-pwa-auth'] = pwaToken;
            headers['x-pwa-token'] = pwaToken;
            headers['Authorization'] = `Bearer ${pwaToken}`;
          }
          const res = await fetch(`${API_URL}/bonus/active?_t=${Date.now()}`, { headers });
          if (res.ok) {
            const data = await res.json();
            set({ activeBonusDrop: data?.activeDrop || null });
          }
        } catch {}
      },
      loginPwa: (user: User, token: string, sessionExpiresAt?: number | null, lockConfig?: StaffLockConfig | null) => {
        const computedExp =
          user?.role === 'admin' && sessionExpiresAt
            ? Number(sessionExpiresAt)
            : null;
        if (typeof window !== 'undefined') {
          localStorage.setItem('hdase_pwa_token', token);
          if (computedExp) {
            localStorage.setItem('hdase_admin_session_expires_at', String(computedExp));
          } else {
            localStorage.removeItem('hdase_admin_session_expires_at');
          }
        }
        if (user?.telegram_id) {
          setPersistedStaffLocked(user.telegram_id, false);
          if (lockConfig) setCachedStaffLockConfig(user.telegram_id, lockConfig);
        }
        set({
          user,
          loading: false,
          isBlocked: false,
          isAuthModalOpen: false,
          isStaffLocked: false,
          staffLockConfig: lockConfig || getCachedStaffLockConfig(user?.telegram_id),
          onboardingDismissedThisSession: false,
          adminSessionExpiresAt: computedExp,
        });
      },
      logoutPwa: () => {
        const prevTid = get().user?.telegram_id;
        if (prevTid) setPersistedStaffLocked(prevTid, false);
        if (typeof window !== 'undefined') {
          localStorage.removeItem('hdase_pwa_token');
          localStorage.removeItem('hdase_admin_session_expires_at');
        }
        set({
          user: null,
          loading: false,
          isAuthModalOpen: false,
          isStaffLocked: false,
          staffLockConfig: null,
          isStaffSecurityModalOpen: false,
          onboardingDismissedThisSession: false,
          adminSessionExpiresAt: null,
        });
      },
      setLanguage: (lang) => set({ language: lang, languageUserSelected: true }),
      setProfileOpen: (isOpen: boolean) => set({ isProfileOpen: isOpen }),
      toggleDarkMode: () => set((state) => {
        const newMode = !state.isDarkMode;
        if (newMode) document.documentElement.classList.add('dark');
        else document.documentElement.classList.remove('dark');
        return { isDarkMode: newMode };
      }),

      selectRoom: async (roomId: string, _persistManual = true) => {
        const officialId = 'd7c9114a-e112-426f-8f9b-13c00050279c';
        const miniId = 'a100b100-0100-4100-8100-000000000100';
        const targetId = roomId === miniId ? miniId : officialId;
        if (typeof window !== 'undefined') {
          try { localStorage.setItem('hdase_selected_room_id', targetId); } catch {}
        }
        set((state) => ({
          selectedRoomId: targetId,
          user: state.user ? { ...state.user, room_id: targetId } : state.user,
        }));
      },

      fetchRooms: async () => {
        try {
          const officialId = 'd7c9114a-e112-426f-8f9b-13c00050279c';
          let loadedRooms: Room[] | null = null;
          try {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 5000);
            const res = await fetch(`${API_URL}/player/rooms`, { signal: ctrl.signal });
            clearTimeout(t);
            if (res.ok) {
              const data = await res.json();
              if (Array.isArray(data.rooms) && data.rooms.length > 0) {
                loadedRooms = data.rooms;
              }
            }
          } catch {}

          if (!loadedRooms || loadedRooms.length === 0) {
            const { data: officialRow } = await supabase
              .from('rooms')
              .select('id, room_name, room_number, agent_id, stakes, total_games, status, is_pinned, is_private, commission_rate, created_at')
              .eq('id', officialId)
              .maybeSingle();

            if (officialRow) {
              loadedRooms = [{
                id: officialRow.id,
                room_name: officialRow.room_name || 'HDASE BINGO',
                room_number: officialRow.room_number !== undefined && officialRow.room_number !== null ? Number(officialRow.room_number) : undefined,
                agent_id: officialRow.agent_id,
                total_games: Number(officialRow.total_games || 0),
                total_players: 0,
                status: officialRow.status || 'active',
                is_pinned: true,
                is_private: false,
                commission_rate: officialRow.commission_rate ?? 20,
                stakes: Array.isArray(officialRow.stakes) && officialRow.stakes.length === 4 ? officialRow.stakes.map(Number) : [5, 10, 20, 35],
                created_at: officialRow.created_at,
              }];
            }
          }

          if (loadedRooms && loadedRooms.length > 0) {
            const currentSelected = get().selectedRoomId;
            const miniId = 'a100b100-0100-4100-8100-000000000100';
            const keepSelected = currentSelected === miniId ? miniId : officialId;
            set({ rooms: loadedRooms, selectedRoomId: keepSelected });
          }
        } catch (err) {
          console.error('Error fetching official room:', err);
        }
      },

      subscribeToRooms: () => {
        // Lightweight subscription ONLY to the Official HDASE BINGO room settings row (no bingo_games flood!)
        const officialId = 'd7c9114a-e112-426f-8f9b-13c00050279c';
        let debounceTimer: ReturnType<typeof setTimeout> | null = null;
        const channel = supabase
          .channel(`official-room-sync-${Date.now()}`)
          .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'rooms', filter: `id=eq.${officialId}` },
            () => {
              if (debounceTimer) return;
              debounceTimer = setTimeout(() => {
                debounceTimer = null;
                get().fetchRooms();
              }, 800);
            }
          )
          .subscribe();

        return () => {
          if (debounceTimer) clearTimeout(debounceTimer);
          supabase.removeChannel(channel);
        };
      },

      fetchUser: async () => {
        try {
          // Instantly show UI using Telegram data if no cache exists
          if (!get().user && typeof WebApp !== 'undefined' && WebApp.initDataUnsafe?.user) {
            const tgUser = WebApp.initDataUnsafe.user;
            set({
              user: {
                id: 'temp',
                telegram_id: tgUser.id.toString(),
                username: tgUser.username || '',
                first_name: tgUser.first_name || 'User',
                main_balance: 0,
                bonus_balance: 0,
                role: 'user',
                total_wins: 0
              }
            });
          }

          let initData = '';
          if (typeof WebApp !== 'undefined' && WebApp.initData) {
            initData = WebApp.initData;
          }

          const hasManualRoom = typeof window !== 'undefined' && localStorage.getItem('hdase_manual_room_choice') === '1';
          const manualSelectedRoom = typeof window !== 'undefined' ? localStorage.getItem('hdase_selected_room_id') : null;
          const rawInvitedRoom = typeof window !== 'undefined' ? localStorage.getItem('hdase_invited_room_id') : null;
          // Only pass a specific agent room as invited room_id if user hasn't manually picked a room
          const invitedRoomId = (!hasManualRoom && rawInvitedRoom && rawInvitedRoom !== 'd7c9114a-e112-426f-8f9b-13c00050279c')
            ? rawInvitedRoom
            : null;
          const promoterRef = typeof window !== 'undefined' ? localStorage.getItem('hdase_promoter_ref') : null;
          const socialCode = typeof window !== 'undefined' ? localStorage.getItem('hdase_social_campaign') : null;
          
          // Silently fetch real data in background
          if (initData) {
            const response = await fetch(`${API_URL}/auth/verify`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-telegram-init-data': initData,
              },
              body: JSON.stringify({
                room_id: invitedRoomId,
                promoter_ref: promoterRef,
                social_code: socialCode,
                preserve_manual_room: hasManualRoom,
              }),
            });

            if (response.ok) {
              const data = await response.json();
              const resolvedSelected = (hasManualRoom && manualSelectedRoom)
                ? manualSelectedRoom
                : (get().selectedRoomId || data.user?.room_id || null);
              const syncedUser = (data.user && resolvedSelected)
                ? { ...data.user, room_id: resolvedSelected }
                : data.user;
              const isStaff = syncedUser?.role === 'admin' || syncedUser?.role === 'worker';
              const cachedCfg = isStaff ? getCachedStaffLockConfig(syncedUser.telegram_id) : null;
              set({
                user: syncedUser,
                selectedRoomId: resolvedSelected,
                loading: false,
                isBlocked: false,
                isStaffLocked: isStaff ? getPersistedStaffLocked(syncedUser.telegram_id) : false,
                staffLockConfig: cachedCfg,
              });
              if (isStaff) {
                fetchStaffLockConfig(syncedUser.telegram_id).then((cfg) => {
                  if (cfg) set({ staffLockConfig: cfg });
                }).catch(() => {});
              }
            } else if (response.status === 403) {
              set({ loading: false, isBlocked: true, user: null });
            }
          } else {
            // Outside Telegram Mini App: check stored PWA token
            const pwaToken = typeof window !== 'undefined'
              ? (localStorage.getItem('hdase_pwa_token') || localStorage.getItem('pwa_token'))
              : null;
            if (pwaToken) {
              const response = await fetch(`${API_URL}/auth/me`, {
                headers: {
                  'Content-Type': 'application/json',
                  'x-pwa-auth': pwaToken,
                  'x-pwa-token': pwaToken,
                  'x-device-id': getOrCreateDeviceId(),
                },
              });
              if (response.ok) {
                const data = await response.json();
                const resolvedSelected = (hasManualRoom && manualSelectedRoom)
                  ? manualSelectedRoom
                  : (get().selectedRoomId || data.user?.room_id || null);
                const syncedUser = (data.user && resolvedSelected)
                  ? { ...data.user, room_id: resolvedSelected }
                  : data.user;
                const nextAdminExp =
                  syncedUser?.role === 'admin' && data.session_expires_at
                    ? Number(data.session_expires_at)
                    : get().adminSessionExpiresAt;
                if (typeof window !== 'undefined' && syncedUser?.role === 'admin' && nextAdminExp) {
                  localStorage.setItem('hdase_admin_session_expires_at', String(nextAdminExp));
                }
                const isStaff = syncedUser?.role === 'admin' || syncedUser?.role === 'worker';
                const nextLockConfig: StaffLockConfig | null = data.lock_config || (isStaff ? getCachedStaffLockConfig(syncedUser?.telegram_id) : null);
                if (isStaff && nextLockConfig) {
                  setCachedStaffLockConfig(syncedUser.telegram_id, nextLockConfig);
                }
                set({
                  user: syncedUser,
                  selectedRoomId: resolvedSelected,
                  loading: false,
                  isBlocked: false,
                  isAuthModalOpen: false,
                  isStaffLocked: isStaff ? getPersistedStaffLocked(syncedUser?.telegram_id) : false,
                  staffLockConfig: nextLockConfig,
                  onboardingDismissedThisSession: false,
                  adminSessionExpiresAt: syncedUser?.role === 'admin' ? nextAdminExp : null,
                });
              } else if (response.status === 403) {
                set({ loading: false, isBlocked: true, user: null, adminSessionExpiresAt: null });
              } else {
                if (typeof window !== 'undefined') {
                  localStorage.removeItem('hdase_pwa_token');
                  localStorage.removeItem('hdase_admin_session_expires_at');
                }
                set({ user: null, loading: false, isAuthModalOpen: false, adminSessionExpiresAt: null });
              }
            } else {
              // Visitor without account: allow browsing leaderboard & rooms freely
              set({ user: null, loading: false, isAuthModalOpen: false });
            }
          }
        } catch (error: any) {
          console.error('Error fetching user:', error);
          set({ loading: false });
        }
      },

      // Fast lightweight balance fetch (sub-5ms)
      refreshBalance: async () => {
        try {
          const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
          const pwaToken = typeof window !== 'undefined' ? (localStorage.getItem('hdase_pwa_token') || localStorage.getItem('pwa_token')) : null;
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (initData) headers['x-telegram-init-data'] = initData;
          if (pwaToken) {
            headers['x-pwa-auth'] = pwaToken;
            headers['x-pwa-token'] = pwaToken;
            headers['x-device-id'] = getOrCreateDeviceId();
          }

          if (!initData && !pwaToken) return;

          const res = await fetch(`${API_URL}/player/balance`, { headers });
          if (res.status === 401 && !initData && pwaToken) {
            get().logoutPwa();
            return;
          }
          if (res.ok) {
            const data = await res.json();
            set((state) => {
              if (!state.user) return state;
              const newMain = Number(data.main_balance ?? state.user.main_balance);
              const newBonus = Number(data.bonus_balance ?? state.user.bonus_balance);
              if (
                state.user.main_balance === newMain &&
                state.user.bonus_balance === newBonus
              ) {
                return state;
              }
              return {
                user: {
                  ...state.user,
                  main_balance: newMain,
                  bonus_balance: newBonus,
                }
              };
            });
          }
        } catch {
          // silent fallback
        }
      },

      // Realtime subscription — updates balance instantly when admin or worker approves or transfers
      subscribeToBalance: () => {
        const currentUser = get().user;
        const telegramId = currentUser?.telegram_id;
        const userId = currentUser?.id;
        if (!telegramId && !userId) return () => {};

        const channelName = `user-balance-${telegramId || userId}-${Date.now()}`;
        let ch = supabase.channel(channelName);

        // 1. Listen on users table by primary key UUID (if present and not temp)
        if (userId && userId !== 'temp') {
          ch = ch.on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'users',
              filter: `id=eq.${userId}`,
            },
            (payload) => {
              const updated = payload.new as any;
              if (updated) {
                set((state) => {
                  if (!state.user) return state;
                  return {
                    user: {
                      ...state.user,
                      main_balance: Number(updated.main_balance ?? state.user.main_balance),
                      bonus_balance: Number(updated.bonus_balance ?? state.user.bonus_balance),
                    }
                  };
                });
              }
            }
          );
        }

        // 2. Listen on users table by telegram_id
        if (telegramId) {
          ch = ch.on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'users',
              filter: `telegram_id=eq.${telegramId}`,
            },
            (payload) => {
              const updated = payload.new as any;
              if (updated) {
                set((state) => {
                  if (!state.user) return state;
                  return {
                    user: {
                      ...state.user,
                      main_balance: Number(updated.main_balance ?? state.user.main_balance),
                      bonus_balance: Number(updated.bonus_balance ?? state.user.bonus_balance),
                    }
                  };
                });
              }
            }
          )
          // 3. Listen on deposits table for instant approval event
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'deposits',
              filter: `telegram_id=eq.${telegramId}`,
            },
            (payload) => {
              const updated = payload.new as any;
              if (updated?.status === 'approved') {
                get().refreshBalance();
                if (typeof WebApp !== 'undefined') {
                  WebApp.HapticFeedback?.notificationOccurred('success');
                }
              }
            }
          );
        }

        ch.subscribe();

        return () => {
          supabase.removeChannel(ch);
        };
      },
    }),
    {
      name: 'hdasebingo-v4',
      version: 2,
      migrate: (persistedState: any, version: number) => {
        if (!persistedState || typeof persistedState !== 'object') return persistedState;
        if (version < 2 && !persistedState.languageUserSelected) {
          return {
            ...persistedState,
            language: 'am',
            languageUserSelected: false,
          };
        }
        return persistedState;
      },
      partialize: (state) => ({
        user: state.user,
        selectedRoomId: state.selectedRoomId,
        language: state.language,
        languageUserSelected: state.languageUserSelected,
        isDarkMode: state.isDarkMode,
        adminSessionExpiresAt: state.adminSessionExpiresAt,
      }),
    }
  )
);
