import { useState, useEffect } from 'react';
import { useGameStore } from '../store/gameStore';
import { Users, UserCog, ArrowDownToLine, ArrowUpFromLine, Landmark, CreditCard, Gamepad2, Settings2, Radio, Building2, Video, Megaphone, BadgeDollarSign, Percent, ShieldCheck, QrCode, Sparkles, Coins, Bot, Flame, Gift, Share2, LogOut, Target, UserPlus, Lock, KeyRound, Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import { supabase } from '../lib/supabase';
import { getAuthHeaders } from '../lib/api';

const API_URL = import.meta.env.VITE_API_URL || '/api';

export default function Admin() {
  const { user, logoutPwa, lockStaffScreen, setStaffSecurityModalOpen, staffLockConfig } = useGameStore();
  const isInsideTelegram =
    typeof WebApp !== 'undefined' && Boolean(WebApp.initData && WebApp.initData.trim() !== '');
  const [stats, setStats] = useState({ 
    pendingDeposits: 0, 
    pendingWithdrawals: 0, 
    pendingTransfers: 0,
    pendingSystemPro: 0,
    unpostedProofDeposits: 0,
    unpostedProofWithdrawals: 0
  });
  const [pendingAgentWithdrawals, setPendingAgentWithdrawals] = useState(0);
  const [itaFullAlert, setItaFullAlert] = useState(false);

  useEffect(() => {
    const fetchStats = async () => {
      try {
        const res = await fetch(`${API_URL}/admin/stats`, { headers: getAuthHeaders(false) });
        if (res.ok) {
          const data = await res.json();
          setStats(data);
        }

        const agRes = await fetch(`${API_URL}/admin/agent-withdrawals/pending-count`, { headers: getAuthHeaders(false) });
        if (agRes.ok) {
          const agData = await agRes.json();
          setPendingAgentWithdrawals(agData.pending || 0);
        }

        try {
          const itaRes = await fetch(`${API_URL}/ita/current`);
          if (itaRes.ok) {
            const itaData = await itaRes.json();
            setItaFullAlert(itaData?.active_round?.status === 'full');
          }
        } catch {}

        try {
          const proRes = await fetch(`${API_URL}/admin/system-pro/pending-count`, { headers: getAuthHeaders(false) });
          if (proRes.ok) {
            const proData = await proRes.json();
            setStats(prev => ({ ...prev, pendingSystemPro: proData.pending ?? prev.pendingSystemPro }));
          }
        } catch {}
      } catch (err) {}
    };

    fetchStats();

    // Realtime subscription for live badge count updates
    const channel = supabase
      .channel(`admin-stats-realtime-${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pro_upgrade_requests' }, () => {
        fetchStats();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deposits' }, () => {
        fetchStats();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'withdrawals' }, () => {
        fetchStats();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'agent_withdrawals' }, () => {
        fetchStats();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'settings' }, (payload: any) => {
        const key = payload?.new?.key || payload?.old?.key;
        if (key === 'posted_deposit_ids' || key === 'posted_withdraw_ids') {
          fetchStats();
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  if (!user || (user.role !== 'admin' && user.role !== 'worker')) {
    return <div className="p-10 text-center font-bold text-slate-600">Access Denied!</div>;
  }

  const perms = user.permissions || {};
  const isAdmin = user.role === 'admin';

  let adminModules = [
    // ── TOP PRIORITY BUTTONS ─────────────────────────────────────────────────
    { id: 'hdase_bingo', title: 'HDASE BINGO Room', icon: Flame, color: 'text-amber-500', bg: 'bg-amber-100', show: isAdmin },
    { id: 'financial_audit', title: 'Financial Audit', icon: ShieldCheck, color: 'text-indigo-600', bg: 'bg-indigo-100', show: isAdmin },
    { id: 'channel_proofs', title: 'Channel Proofs', icon: Sparkles, color: 'text-emerald-600', bg: 'bg-emerald-100', show: isAdmin },
    { id: 'broadcast', title: 'Broadcast', icon: Radio, color: 'text-pink-600', bg: 'bg-pink-100', show: isAdmin },
    { id: 'deposits', title: 'Deposits', icon: ArrowDownToLine, color: 'text-emerald-600', bg: 'bg-emerald-100', show: isAdmin || perms.deposits },
    { id: 'withdrawals', title: 'Withdrawals', icon: ArrowUpFromLine, color: 'text-rose-600', bg: 'bg-rose-100', show: isAdmin || perms.withdrawals },
    { id: 'bonus_drops', title: 'Bonus Drops', icon: Gift, color: 'text-orange-600', bg: 'bg-orange-100', show: isAdmin },
    { id: 'ita_lottery', title: 'Ita Lottery (እጣ)', icon: Trophy, color: 'text-rose-600', bg: 'bg-rose-100', show: isAdmin },
    { id: 'loyalty_rewards', title: 'Loyalty Rewards', icon: Gift, color: 'text-pink-600', bg: 'bg-pink-100', show: isAdmin },
    { id: 'targeted_winners', title: 'Targeted Winners', icon: Target, color: 'text-amber-600', bg: 'bg-amber-100', show: isAdmin },
    { id: 'users', title: 'Users', icon: Users, color: 'text-indigo-600', bg: 'bg-indigo-100', show: isAdmin || perms.users },
    { id: 'inviters', title: 'Inviters', icon: UserPlus, color: 'text-teal-600', bg: 'bg-teal-100', show: isAdmin },
    { id: 'social_media', title: 'Social Media', icon: Share2, color: 'text-sky-600', bg: 'bg-sky-100', show: isAdmin },
    // ── OTHER BUTTONS ────────────────────────────────────────────────────────
    { id: 'agent_withdrawals', title: 'Agent, Promoter & Inviter Withdrawals', icon: BadgeDollarSign, color: 'text-amber-600', bg: 'bg-amber-100', show: isAdmin },
    { id: 'system_pro', title: 'System Pro Requests', icon: Bot, color: 'text-amber-600', bg: 'bg-amber-100', show: isAdmin },
    { id: 'dep_methods', title: 'Deposit Methods', icon: Landmark, color: 'text-blue-600', bg: 'bg-blue-100', show: isAdmin },
    { id: 'with_methods', title: 'Withdraw Methods', icon: CreditCard, color: 'text-purple-600', bg: 'bg-purple-100', show: isAdmin },
    { id: 'user_withdrawal_fee', title: 'User Withdrawal Fee', icon: Percent, color: 'text-amber-600', bg: 'bg-amber-100', show: isAdmin },
    { id: 'agency_withdrawal_fee', title: 'Agency & Promoter Fee', icon: Coins, color: 'text-purple-600', bg: 'bg-purple-100', show: isAdmin },
    { id: 'agent_banks', title: 'Agent, Promoter & Inviter Banks', icon: Landmark, color: 'text-emerald-600', bg: 'bg-emerald-100', show: isAdmin },
    { id: 'workers', title: 'Workers', icon: UserCog, color: 'text-orange-600', bg: 'bg-orange-100', show: isAdmin },
    { id: 'agents', title: 'Agent Rooms', icon: Building2, color: 'text-sky-600', bg: 'bg-sky-100', show: isAdmin },
    { id: 'promoters', title: 'Promoters', icon: Megaphone, color: 'text-violet-600', bg: 'bg-violet-100', show: isAdmin },
    { id: 'bingo_games', title: 'Bingo Games', icon: Gamepad2, color: 'text-yellow-600', bg: 'bg-yellow-100', show: isAdmin || perms.games },
    { id: 'settings', title: 'Settings', icon: Settings2, color: 'text-slate-600', bg: 'bg-slate-100', show: isAdmin || perms.settings },
    { id: 'support_videos', title: 'Support Videos', icon: Video, color: 'text-violet-600', bg: 'bg-violet-100', show: isAdmin },
    { id: 'hdase_qr', title: 'HDASE QR Code', icon: QrCode, color: 'text-amber-600', bg: 'bg-amber-100', show: isAdmin },
  ].filter(m => m.show);

  return (
    <div className="flex flex-col min-h-screen bg-slate-50  p-4 pt-6 pb-8">
      <div className="mb-3 bg-white rounded-2xl border border-slate-200 px-3.5 py-2.5 flex items-center justify-between shadow-xs gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <p className="text-[10px] font-black text-violet-600 uppercase tracking-wider leading-none">
              {isInsideTelegram ? 'Admin Dashboard' : 'PWA Admin Session'}
            </p>
            <span className="text-[9.5px] font-black px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 uppercase">
              {staffLockConfig?.has_pattern
                ? 'Pattern Lock'
                : staffLockConfig?.has_pin
                ? 'PIN Lock'
                : staffLockConfig?.lock_mode === 'phone'
                ? 'Phone Lock'
                : 'Protected'}
            </span>
          </div>
          <p className="text-xs font-bold text-slate-700 truncate mt-1">
            {user.first_name} • ID: <span className="font-mono font-black">{user.telegram_id}</span>
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={lockStaffScreen}
            title="Tap to lock screen (Pattern / PIN / Phone Lock)"
            className="h-8 px-2.5 rounded-xl bg-slate-900 hover:bg-black text-white font-black text-[11px] flex items-center gap-1 active:scale-95 transition-all shadow-xs"
          >
            <Lock size={12} className="text-amber-300" />
            <span>Lock</span>
          </button>
          <button
            type="button"
            onClick={() => setStaffSecurityModalOpen(true)}
            title="Configure Pattern, PIN, Phone Lock & PWA Password"
            className="h-8 w-8 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 flex items-center justify-center active:scale-95 transition-all"
          >
            <KeyRound size={13} />
          </button>
          {!isInsideTelegram && (
            <button
              type="button"
              onClick={logoutPwa}
              title="Sign out of PWA"
              className="h-8 w-8 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 flex items-center justify-center active:scale-95 transition-all"
            >
              <LogOut size={13} />
            </button>
          )}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {adminModules.map((mod) => {
          const Icon = mod.icon;
          
          if (mod.id === 'dep_methods') {
            return (
              <Link 
                key={mod.id}
                to="/admin/deposit-methods" 
                className="bg-white  p-5 rounded-2xl shadow-sm border border-gray-100  flex flex-col items-center justify-center space-y-3 transition-all hover:shadow-md active:scale-95"
              >
                <div className={`w-12 h-12 rounded-2xl ${mod.bg} ${mod.color} flex items-center justify-center shadow-inner`}>
                  <Icon size={24} strokeWidth={2.5} />
                </div>
                <span className="font-bold text-sm text-slate-700  text-center">{mod.title}</span>
              </Link>
            )
          }

          if (mod.id === 'with_methods') {
            return (
              <Link
                key={mod.id}
                to="/admin/withdrawal-methods"
                className="bg-white  p-5 rounded-2xl shadow-sm border border-gray-100  flex flex-col items-center justify-center space-y-3 transition-all hover:shadow-md active:scale-95"
              >
                <div className={`w-12 h-12 rounded-2xl ${mod.bg} ${mod.color} flex items-center justify-center shadow-inner`}>
                  <Icon size={24} strokeWidth={2.5} />
                </div>
                <span className="font-bold text-sm text-slate-700  text-center">{mod.title}</span>
              </Link>
            )
          }

          if (mod.id === 'deposits') {
            return (
              <Link
                key={mod.id}
                to="/admin/deposits"
                className="bg-white  p-5 rounded-2xl shadow-sm border border-gray-100  flex flex-col items-center justify-center space-y-3 transition-all hover:shadow-md active:scale-95"
              >
                <div className={`w-12 h-12 rounded-2xl ${mod.bg} ${mod.color} flex items-center justify-center shadow-inner`}>
                  <Icon size={24} strokeWidth={2.5} />
                </div>
                <div className="flex items-center justify-center space-x-1.5">
                  <span className="font-bold text-sm text-slate-700  text-center">{mod.title}</span>
                  {stats.pendingDeposits > 0 && (
                    <span className="bg-emerald-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded-md animate-pulse shadow-sm">
                      {stats.pendingDeposits}
                    </span>
                  )}
                </div>
              </Link>
            )
          }

          if (mod.id === 'withdrawals') {
            return (
              <Link
                key={mod.id}
                to="/admin/withdrawals"
                className="bg-white  p-5 rounded-2xl shadow-sm border border-gray-100  flex flex-col items-center justify-center space-y-3 transition-all hover:shadow-md active:scale-95"
              >
                <div className={`w-12 h-12 rounded-2xl ${mod.bg} ${mod.color} flex items-center justify-center shadow-inner`}>
                  <Icon size={24} strokeWidth={2.5} />
                </div>
                <div className="flex items-center justify-center space-x-1.5">
                  <span className="font-bold text-sm text-slate-700  text-center">{mod.title}</span>
                  {stats.pendingWithdrawals > 0 && (
                    <span className="bg-rose-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded-md animate-pulse shadow-sm">
                      {stats.pendingWithdrawals}
                    </span>
                  )}
                </div>
              </Link>
            )
          }

          if (mod.id === 'agent_withdrawals') {
            return (
              <Link
                key={mod.id}
                to="/admin/agent-withdrawals"
                className="bg-white  p-5 rounded-2xl shadow-sm border border-gray-100  flex flex-col items-center justify-center space-y-3 transition-all hover:shadow-md active:scale-95"
              >
                <div className={`w-12 h-12 rounded-2xl ${mod.bg} ${mod.color} flex items-center justify-center shadow-inner`}>
                  <Icon size={24} strokeWidth={2.5} />
                </div>
                <div className="flex items-center justify-center space-x-1.5">
                  <span className="font-bold text-sm text-slate-700  text-center">{mod.title}</span>
                  {pendingAgentWithdrawals > 0 && (
                    <span className="bg-amber-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded-md animate-pulse shadow-sm">
                      {pendingAgentWithdrawals}
                    </span>
                  )}
                </div>
              </Link>
            );
          }

          if (mod.id === 'channel_proofs') {
            const unpostedDep = stats.unpostedProofDeposits ?? 0;
            const unpostedWith = stats.unpostedProofWithdrawals ?? 0;

            return (
              <Link
                key={mod.id}
                to="/admin/channel-proofs"
                className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 flex flex-col items-center justify-center space-y-2.5 transition-all hover:shadow-md active:scale-95"
              >
                <div className={`w-12 h-12 rounded-2xl ${mod.bg} ${mod.color} flex items-center justify-center shadow-inner`}>
                  <Icon size={24} strokeWidth={2.5} />
                </div>
                <div className="flex flex-col items-center justify-center space-y-1">
                  <span className="font-bold text-sm text-slate-700 text-center">{mod.title}</span>
                  {/* Real tracked counts: Green for unposted deposits, Red for unposted withdrawals */}
                  <div className="flex items-center gap-1.5 flex-wrap justify-center">
                    <span
                      className={`text-[10px] font-black px-1.5 py-0.5 rounded-md shadow-sm flex items-center gap-0.5 ${
                        unpostedDep > 0
                          ? 'bg-emerald-500 text-white animate-pulse'
                          : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      }`}
                      title="Unposted Approved Deposits"
                    >
                      <span>↓</span>
                      <span>{unpostedDep}</span>
                    </span>

                    <span
                      className={`text-[10px] font-black px-1.5 py-0.5 rounded-md shadow-sm flex items-center gap-0.5 ${
                        unpostedWith > 0
                          ? 'bg-rose-500 text-white animate-pulse'
                          : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}
                      title="Unposted Approved Withdrawals"
                    >
                      <span>↑</span>
                      <span>{unpostedWith}</span>
                    </span>
                  </div>
                </div>
              </Link>
            );
          }

          // Route-based modules
          const routeMap: Record<string, string> = {
            users: '/admin/users',
            workers: '/admin/workers',
            agents: '/admin/agents',
            agent_banks: '/admin/agent-banks',
            promoters: '/admin/promoters',
            inviters: '/admin/inviters',
            bingo_games: '/admin/bingo-games',
            settings: '/admin/settings',
            user_withdrawal_fee: '/admin/user-withdrawal-fee',
            agency_withdrawal_fee: '/admin/agency-withdrawal-fee',
            financial_audit: '/admin/financial-audit',
            broadcast: '/admin/broadcast',
            support_videos: '/admin/support-videos',
            hdase_qr: '/admin/hdase-qr',
            channel_proofs: '/admin/channel-proofs',
            system_pro: '/admin/system-pro',
            hdase_bingo: '/admin/hdase-bingo',
            loyalty_rewards: '/admin/loyalty-rewards',
            bonus_drops: '/admin/bonus',
            ita_lottery: '/admin/ita',
            targeted_winners: '/admin/targeted-winners',
            social_media: '/admin/social-media',
          };
          if (routeMap[mod.id]) {
            return (
              <Link
                key={mod.id}
                to={routeMap[mod.id]}
                className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 flex flex-col items-center justify-center space-y-3 transition-all hover:shadow-md active:scale-95"
              >
                <div className={`w-12 h-12 rounded-2xl ${mod.bg} ${mod.color} flex items-center justify-center shadow-inner`}>
                  <Icon size={24} strokeWidth={2.5} />
                </div>
                <div className="flex items-center justify-center space-x-1.5">
                  <span className="font-bold text-sm text-slate-700 text-center">{mod.title}</span>
                  {mod.id === 'system_pro' && (stats.pendingSystemPro ?? 0) > 0 && (
                    <span className="bg-amber-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded-md animate-pulse shadow-sm">
                      {stats.pendingSystemPro}
                    </span>
                  )}
                  {mod.id === 'ita_lottery' && itaFullAlert && (
                    <span className="bg-rose-600 text-white text-[10px] font-black px-1.5 py-0.5 rounded-md animate-pulse shadow-sm">
                      FULL!
                    </span>
                  )}
                  {mod.id === 'financial_audit' && stats.pendingTransfers > 0 && (
                    <span className="bg-rose-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded-md animate-pulse shadow-sm">
                      {stats.pendingTransfers}
                    </span>
                  )}
                </div>
              </Link>
            );
          }

          return (
            <button
              key={mod.id}
              className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 flex flex-col items-center justify-center space-y-3 transition-all hover:shadow-md active:scale-95"
            >
              <div className={`w-12 h-12 rounded-2xl ${mod.bg} ${mod.color} flex items-center justify-center shadow-inner`}>
                <Icon size={24} strokeWidth={2.5} />
              </div>
              <span className="font-bold text-sm text-slate-700 text-center">{mod.title}</span>
            </button>
          )
        })}
      </div>
    </div>
  );
}
