import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import { QRCodeCanvas } from 'qrcode.react';
import {
  Gift,
  Users,
  Wallet,
  ArrowUpFromLine,
  History,
  Copy,
  Check,
  Share2,
  RefreshCw,
  Headphones,
  TrendingUp,
  Clock,
  CheckCircle2,
  Search,
  Sparkles,
  ShieldCheck,
  Send,
  Coins,
  Landmark,
  Globe,
  KeyRound,
  Eye,
  EyeOff,
  X,
  AlertCircle,
  Lock,
  Download,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import { renderHdaseLuxuryFlyer } from '../lib/hdaseFlyer';
import AgentAttackBank from '../components/AgentAttackBank';
import AgentWithdrawModal from '../components/AgentWithdrawModal';
import WithdrawalLockedModal from '../components/WithdrawalLockedModal';

const API_URL = import.meta.env.VITE_API_URL || '/api';

type InviterLang = 'en' | 'am';

interface CommissionRecord {
  id: string;
  deposit_id: string;
  invited_telegram_id: string;
  invited_first_name: string;
  invited_username: string | null;
  deposit_amount: number;
  commission_rate: number;
  commission_amount: number;
  required_wager: number;
  wagered_amount: number;
  progress_percent: number;
  remaining_wager: number;
  status: 'pending' | 'released' | 'cancelled';
  created_at: string;
  released_at: string | null;
}

interface InvitedUserRecord {
  id: string;
  telegram_id: string;
  first_name: string;
  username: string | null;
  joined_at: string;
  total_deposited: number;
  deposit_count: number;
  unlocked_commission: number;
  pending_commission: number;
  total_wagered: number;
  required_wager: number;
}

interface GroupedRewardRecord {
  id: string;
  invited_telegram_id: string;
  invited_first_name: string;
  invited_username: string | null;
  deposit_count: number;
  total_deposited: number;
  total_commission: number;
  unlocked_commission: number;
  pending_commission: number;
  unlocked_count: number;
  pending_count: number;
  total_wagered: number;
  required_wager: number;
  remaining_wager: number;
  progress_percent: number;
  status: 'pending' | 'released';
  latest_activity_at: string;
  latest_released_at: string | null;
  active_deposit: {
    id: string;
    deposit_amount: number;
    commission_amount: number;
    required_wager: number;
    wagered_amount: number;
    remaining_wager: number;
    progress_percent: number;
    created_at: string;
  } | null;
  deposits: CommissionRecord[];
}

interface InviterDashboardResponse {
  inviter: {
    id: string;
    telegram_id: string;
    first_name: string;
    username: string | null;
    main_balance: number;
    bonus_balance: number;
    commission_rate: number;
    withdrawal_locked?: boolean;
    has_password?: boolean;
    official_room_id: string;
    bot_invite_link: string;
  };
  stats: {
    total_invited: number;
    deposited_invited_count: number;
    total_invitee_deposits: number;
    total_released_commission: number;
    total_pending_commission: number;
    released_count: number;
    pending_count: number;
  };
  grouped_rewards?: GroupedRewardRecord[];
  commissions: CommissionRecord[];
  invited_users: InvitedUserRecord[];
}

const INVITER_I18N = {
  en: {
    badge: 'INVITER',
    perDepositSuffix: 'Per Deposit',
    loading: 'Loading Inviter Portal...',
    mainBalance: 'Withdrawable Main Balance',
    withdraw: 'Withdraw',
    bank: 'Bank',
    history: 'History',
    pendingPlay: 'Pending (85% Play)',
    totalReleased: 'Total Unlocked',
    totalInvited: 'Total Invited',
    activeDepositors: (n: number) => `${n} depositor${n === 1 ? '' : 's'}`,
    totalDeposits: 'Total Deposits',
    depositedByInvitees: 'Invitee deposits',
    unlocked: (r: number) => `Unlocked (${r}%)`,
    paidToMain: (n: number) => `${n} paid to Main`,
    pendingUnlock: 'Pending Unlock',
    awaitingPlay: (n: number) => `${n} awaiting 85% play`,
    ruleTitle: (r: number) => `${r}% Per Deposit Rule:`,
    ruleBody: (r: number) =>
      `Every deposit from players invited with your link earns ${r}% into your Main Balance once they play at least 85% of that deposit in cartelas.`,
    tabCommissions: 'Commissions',
    tabInvited: (n: number) => `Invited (${n})`,
    tabLink: 'Invite Link',
    filterAll: (n: number) => `All (${n})`,
    filterUnlocked: (n: number) => `Unlocked ✓ (${n})`,
    filterPending: (n: number) => `Pending ⏳ (${n})`,
    noCommTitle: 'No deposit commissions yet',
    noCommDesc: (r: number) =>
      `Share your link from the Invite Link tab to earn ${r}% on every deposit!`,
    depositLabel: 'Deposit',
    rewardLabel: (r: number) => `${r}% reward`,
    cartelaPlay: 'Cartela Play',
    unlockedAt: 'Unlocked to Main Balance',
    needsMorePlay: (amt: string) => `Needs ${amt} ETB more play to unlock`,
    searchPlaceholder: 'Search by name, @username, or ID...',
    noUsersMatch: 'No matching invited players',
    noUsersYet: 'No invited players yet',
    depositsLabel: 'Deposits',
    pendingWord: 'pending',
    playedWord: 'Played',
    botLinkTitle: 'Telegram Bot Invite Link',
    botLinkDesc: (r: number) =>
      `Players starting the bot from this link earn you ${r}% on every deposit (unlocked after 85% cartela play).`,
    copyBotLink: 'Copy Bot Link',
    copied: 'Copied!',
    shareTelegram: 'Share in Telegram',
    qrTitle: 'Official HDASE BINGO QR Flyer',
    qrDesc: 'Players scanning this Official HDASE BINGO QR code start the bot directly linked to your Telegram ID.',
    downloadFlyer: 'Download Image',
    downloadedFlyer: 'Saved to Files!',
    saveToGallery: 'Save to Gallery',
    sentToTelegram: 'Sent to Telegram!',
    shareFlyer: 'Share Flyer',
    flyerSizeLabel: '750 × 1150 px',
    renderingFlyer: 'Rendering HDASE Flyer...',
    profileTitle: 'Inviter Profile & PWA Login',
    telegramIdLabel: 'Your Telegram ID',
    copyId: 'Copy ID',
    idCopied: 'Copied!',
    pwaHint: 'Use this Telegram ID and your password below to log in on the PWA app.',
    withdrawStatusLabel: 'Withdrawal Access',
    withdrawOpen: 'Allowed (ON)',
    withdrawLocked: 'Locked by Admin',
    passwordTitle: 'PWA App Password',
    passwordDesc: 'Set or change your password for logging in on the browser / PWA app.',
    currPassPlaceholder: 'Current Password',
    newPassPlaceholder: 'New Password (min 4 chars)',
    confirmPassPlaceholder: 'Confirm New Password',
    savePassword: 'Save Password',
    savingPassword: 'Saving...',
    passMinErr: 'Password must be at least 4 characters',
    passMatchErr: 'Passwords do not match',
    currPassErr: 'Please enter your current password',
    passSavedMsg: 'Password saved! You can now sign in on PWA with your Telegram ID.',
  },
  am: {
    badge: 'ጋባዥ',
    perDepositSuffix: 'በእያንዳንዱ ዲፖዚት',
    loading: 'የጋባዥ ገጽ በመጫን ላይ...',
    mainBalance: 'ሊወጣ የሚችል ዋና ሂሳብ',
    withdraw: 'ገንዘብ አውጣ',
    bank: 'ባንክ',
    history: 'ታሪክ',
    pendingPlay: 'በመጠባበቅ (85% ጨዋታ)',
    totalReleased: 'ጠቅላላ የተለቀቀ',
    totalInvited: 'ጠቅላላ የተጋበዙ',
    activeDepositors: (n: number) => `${n} ገንዘብ ያስገቡ`,
    totalDeposits: 'ጠቅላላ ዲፖዚት',
    depositedByInvitees: 'በተጋበዙ የገባ',
    unlocked: (r: number) => `የተለቀቀ (${r}%)`,
    paidToMain: (n: number) => `${n} ወደ ዋና ሂሳብ`,
    pendingUnlock: 'ለመለቀቅ የሚጠብቅ',
    awaitingPlay: (n: number) => `${n} 85% ጨዋታ የሚጠብቅ`,
    ruleTitle: (r: number) => `የ${r}% ኮሚሽን መመሪያ:`,
    ruleBody: (r: number) =>
      `በእርስዎ ሊንክ የገባ ተጫዋች ገንዘብ አስገብቶ ቢያንስ 85% ካርቴላ ሲጫወት ${r}% ኮሚሽን ወደ ዋና ሂሳብዎ በቀጥታ ይገባል።`,
    tabCommissions: 'ኮሚሽኖች',
    tabInvited: (n: number) => `ተጋባዦች (${n})`,
    tabLink: 'መጋበዣ ሊንክ',
    filterAll: (n: number) => `ሁሉም (${n})`,
    filterUnlocked: (n: number) => `የተለቀቀ ✓ (${n})`,
    filterPending: (n: number) => `በመጠባበቅ ⏳ (${n})`,
    noCommTitle: 'እስካሁን ምንም ኮሚሽን የለም',
    noCommDesc: (r: number) =>
      `ከእያንዳንዱ ዲፖዚት ${r}% ለማግኘት ከመጋበዣ ሊንክ ክፍል ሊንክዎን ያጋሩ!`,
    depositLabel: 'ዲፖዚት',
    rewardLabel: (r: number) => `${r}% ሽልማት`,
    cartelaPlay: 'የካርቴላ ጨዋታ',
    unlockedAt: 'ወደ ዋና ሂሳብ ተለቋል',
    needsMorePlay: (amt: string) => `ለመለቀቅ ${amt} ብር ተጨማሪ ጨዋታ ይቀራል`,
    searchPlaceholder: 'በስም፣ @username ወይም ID ይፈልጉ...',
    noUsersMatch: 'የሚዛመድ ተጋባዥ አልተገኘም',
    noUsersYet: 'እስካሁን የተጋበዘ ተጫዋች የለም',
    depositsLabel: 'ዲፖዚት',
    pendingWord: 'በመጠባበቅ',
    playedWord: 'የተጫወተው',
    botLinkTitle: 'የቴሌግራም ቦት መጋበዣ ሊንክ',
    botLinkDesc: (r: number) =>
      `በዚህ ሊንክ ቦቱን የጀመረ ተጫዋች ገንዘብ ሲያስገባና 85% ሲጫወት ከእያንዳንዱ ዲፖዚት ${r}% ያገኛሉ።`,
    copyBotLink: 'ሊንክ ቅዳ',
    copied: 'ተቀድቷል!',
    shareTelegram: 'በቴሌግራም አጋራ',
    qrTitle: 'ኦፊሴላዊ የህዳሴ ቢንጎ QR ፖስተር',
    qrDesc: 'ይህን ኦፊሴላዊ የህዳሴ ቢንጎ QR ኮድ የቃኙ ተጫዋቾች በቀጥታ በእርስዎ ቴሌግራም ID ይመዘገባሉ።',
    downloadFlyer: 'ምስል አውርድ',
    downloadedFlyer: 'ወርዷል!',
    saveToGallery: 'ወደ ጋለሪ አስቀምጥ',
    sentToTelegram: 'ወደ ቴሌግራም ተልኳል!',
    shareFlyer: 'ፖስተር አጋራ',
    flyerSizeLabel: '750 × 1150 px',
    renderingFlyer: 'የህዳሴ ፖስተር በመዘጋጀት ላይ...',
    profileTitle: 'የጋባዥ መገለጫ እና PWA መግቢያ',
    telegramIdLabel: 'የእርስዎ ቴሌግራም ID',
    copyId: 'ID ቅዳ',
    idCopied: 'ተቀድቷል!',
    pwaHint: 'በPWA አፕ ለመግባት ይህን የቴሌግራም ID እና የይለፍ ቃልዎን ይጠቀሙ።',
    withdrawStatusLabel: 'ገንዘብ ማውጣት ሁኔታ',
    withdrawOpen: 'ክፍት ነው (ON)',
    withdrawLocked: 'በአድሚን ታግዷል',
    passwordTitle: 'የPWA መግቢያ ይለፍ ቃል',
    passwordDesc: 'በብራውዘር / PWA አፕ ለመግባት የይለፍ ቃልዎን ያዘጋጁ ወይም ይቀይሩ።',
    currPassPlaceholder: 'የአሁኑ ይለፍ ቃል',
    newPassPlaceholder: 'አዲስ ይለፍ ቃል (ቢያንስ 4 ፊደል)',
    confirmPassPlaceholder: 'አዲሱን ይለፍ ቃል ያረጋግጡ',
    savePassword: 'የይለፍ ቃል አስቀምጥ',
    savingPassword: 'በማስቀመጥ ላይ...',
    passMinErr: 'የይለፍ ቃል ቢያንስ 4 ፊደል መሆን አለበት',
    passMatchErr: 'የይለፍ ቃሎች አይመሳሰሉም',
    currPassErr: 'እባክዎ የአሁኑን ይለፍ ቃል ያስገቡ',
    passSavedMsg: 'የይለፍ ቃልዎ ተቀምጧል! አሁን በቴሌግራም IDዎ PWA ላይ መግባት ይችላሉ።',
  },
} as const;

/**
 * Compact monetary formatter:
 * 1,000 -> 1k | 1,500 -> 1.5k | 1,000,000 -> 1M | 1,000,000,000 -> 1B
 */
export function formatCompactEtb(val: number | undefined | null): string {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return '0';
  const abs = Math.abs(num);
  const trim = (n: number) => parseFloat(n.toFixed(2)).toString();

  if (abs >= 1_000_000_000) return `${trim(num / 1_000_000_000)}B`;
  if (abs >= 1_000_000) return `${trim(num / 1_000_000)}M`;
  if (abs >= 1_000) return `${trim(num / 1_000)}k`;
  return num % 1 === 0 ? String(num) : trim(num);
}

function fmtDate(iso?: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getAuthHeaders(): Record<string, string> {
  const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
  const pwaToken =
    typeof window !== 'undefined'
      ? localStorage.getItem('hdase_pwa_token') || localStorage.getItem('pwa_token')
      : null;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (initData) headers['x-telegram-init-data'] = initData;
  if (pwaToken) {
    headers['x-pwa-token'] = pwaToken;
    headers['x-pwa-auth'] = pwaToken;
    headers['Authorization'] = `Bearer ${pwaToken}`;
  }
  return headers;
}

export default function Inviter() {
  const { user, fetchUser, setProfileOpen } = useGameStore();
  const navigate = useNavigate();

  // Default strictly to English ('en'); user can switch seamlessly to Amharic ('am')
  const [lang, setLang] = useState<InviterLang>('en');
  const txt = INVITER_I18N[lang];

  const [data, setData] = useState<InviterDashboardResponse | null>(() => {
    try {
      const raw = localStorage.getItem('hdase_inviter_cache');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(!data);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<'commissions' | 'users' | 'share'>('commissions');
  const [commFilter, setCommFilter] = useState<'all' | 'released' | 'pending'>('all');
  const [expandedUsers, setExpandedUsers] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedBot, setCopiedBot] = useState(false);

  // Official HDASE QR Flyer Canva graphic state
  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [flyerPreviewUrl, setFlyerPreviewUrl] = useState<string | null>(null);
  const [downloadedFlyer, setDownloadedFlyer] = useState(false);
  const [isSavingFlyer, setIsSavingFlyer] = useState(false);
  const [flyerSentToTg, setFlyerSentToTg] = useState(false);

  // Dedicated Agent/Promoter/Inviter Bank + Withdrawal modals
  const [showAttackBank, setShowAttackBank] = useState(false);
  const [withdrawModalStep, setWithdrawModalStep] = useState<'amount' | 'history' | null>(null);
  const [showWithdrawLockedPopup, setShowWithdrawLockedPopup] = useState(false);

  // Inviter Profile & PWA Password modal state
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [currPass, setCurrPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [showNewPass, setShowNewPass] = useState(false);
  const [passLoading, setPassLoading] = useState(false);
  const [passError, setPassError] = useState<string | null>(null);
  const [passSuccess, setPassSuccess] = useState<string | null>(null);

  const loadDashboard = useCallback(async (isSilent = false) => {
    if (!isSilent && !data) setLoading(true);
    setRefreshing(true);
    try {
      const res = await fetch(`${API_URL}/inviter/dashboard`, { headers: getAuthHeaders() });
      if (res.ok) {
        const json: InviterDashboardResponse = await res.json();
        setData(json);
        try {
          localStorage.setItem('hdase_inviter_cache', JSON.stringify(json));
        } catch {}
      }
    } catch (err) {
      console.error('Failed to load inviter dashboard:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    setProfileOpen(false);
    loadDashboard();
  }, [loadDashboard, setProfileOpen]);

  // Role guard: only 'inviter' (or 'admin' previewing) may stay on /inviter
  if (user && user.role !== 'inviter' && user.role !== 'admin') {
    return <Navigate to="/" replace />;
  }

  const botUsername = import.meta.env.VITE_BOT_USERNAME || 'hdasebingo_bot';
  const tgId = data?.inviter?.telegram_id || user?.telegram_id || '';
  const botInviteLink = tgId
    ? `https://t.me/${botUsername}?start=${tgId}`
    : `https://t.me/${botUsername}`;

  useEffect(() => {
    if (activeTab !== 'share') return;
    const t = setTimeout(() => {
      const url = renderHdaseLuxuryFlyer(qrCanvasRef.current, botUsername);
      if (url) setFlyerPreviewUrl(url);
    }, 100);
    return () => clearTimeout(t);
  }, [activeTab, botInviteLink, botUsername]);

  const commissionRate = data?.inviter?.commission_rate ?? Number(user?.inviter_commission_rate ?? 10);
  const mainBalance = Number(user?.main_balance ?? data?.inviter?.main_balance ?? 0);
  const isWithdrawalLocked = Boolean(user?.withdrawal_locked || data?.inviter?.withdrawal_locked);
  const isInsideTelegram = typeof WebApp !== 'undefined' && Boolean(WebApp.initData && WebApp.initData.trim() !== '');
  const needsCurrentPass = !isInsideTelegram && Boolean(user?.password_hash || data?.inviter?.has_password);
  const stats = data?.stats || {
    total_invited: 0,
    deposited_invited_count: 0,
    total_invitee_deposits: 0,
    total_released_commission: 0,
    total_pending_commission: 0,
    released_count: 0,
    pending_count: 0,
  };

  const groupedRewards: GroupedRewardRecord[] = useMemo(() => {
    if (Array.isArray(data?.grouped_rewards) && data.grouped_rewards.length > 0) {
      return data.grouped_rewards;
    }
    const map = new Map<string, GroupedRewardRecord>();
    for (const c of data?.commissions || []) {
      const tg = c.invited_telegram_id;
      let grp = map.get(tg);
      if (!grp) {
        grp = {
          id: tg,
          invited_telegram_id: tg,
          invited_first_name: c.invited_first_name,
          invited_username: c.invited_username,
          deposit_count: 0,
          total_deposited: 0,
          total_commission: 0,
          unlocked_commission: 0,
          pending_commission: 0,
          unlocked_count: 0,
          pending_count: 0,
          total_wagered: 0,
          required_wager: 0,
          remaining_wager: 0,
          progress_percent: 100,
          status: 'released',
          latest_activity_at: c.created_at,
          latest_released_at: c.released_at,
          active_deposit: null,
          deposits: [],
        };
        map.set(tg, grp);
      }
      grp.deposit_count += 1;
      grp.total_deposited += Number(c.deposit_amount || 0);
      grp.total_commission += Number(c.commission_amount || 0);
      grp.total_wagered += Number(c.wagered_amount || 0);
      grp.required_wager += Number(c.required_wager || 0);
      if (c.status === 'released') {
        grp.unlocked_commission += Number(c.commission_amount || 0);
        grp.unlocked_count += 1;
      } else if (c.status === 'pending') {
        grp.pending_commission += Number(c.commission_amount || 0);
        grp.pending_count += 1;
        grp.status = 'pending';
        if (!grp.active_deposit || c.created_at < grp.active_deposit.created_at) {
          grp.active_deposit = {
            id: c.id,
            deposit_amount: c.deposit_amount,
            commission_amount: c.commission_amount,
            required_wager: c.required_wager,
            wagered_amount: c.wagered_amount,
            remaining_wager: c.remaining_wager,
            progress_percent: c.progress_percent,
            created_at: c.created_at,
          };
        }
      }
      grp.deposits.push(c);
    }
    return Array.from(map.values()).map(g => ({
      ...g,
      remaining_wager: Math.max(0, Number((g.required_wager - g.total_wagered).toFixed(2))),
      progress_percent: g.required_wager > 0 ? Math.min(100, Math.round((g.total_wagered / g.required_wager) * 100)) : 100,
    }));
  }, [data?.grouped_rewards, data?.commissions]);

  const filteredGroupedRewards = useMemo(() => {
    if (commFilter === 'all') return groupedRewards;
    if (commFilter === 'released') return groupedRewards.filter(g => g.unlocked_count > 0);
    return groupedRewards.filter(g => g.pending_count > 0);
  }, [groupedRewards, commFilter]);

  const filteredUsers = useMemo(() => {
    const list = data?.invited_users || [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      u =>
        u.first_name?.toLowerCase().includes(q) ||
        (u.username || '').toLowerCase().includes(q) ||
        u.telegram_id.includes(q)
    );
  }, [data?.invited_users, searchQuery]);

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      if (typeof WebApp !== 'undefined' && WebApp.HapticFeedback) {
        WebApp.HapticFeedback.notificationOccurred('success');
      }
      setCopiedBot(true);
      setTimeout(() => setCopiedBot(false), 2000);
    } catch {}
  };

  const handleDownloadFlyer = () => {
    const dataUrl = renderHdaseLuxuryFlyer(qrCanvasRef.current, botUsername);
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `hdasebingo-invite-${tgId || 'qr'}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setDownloadedFlyer(true);
    setTimeout(() => setDownloadedFlyer(false), 2500);
  };

  const handleSendFlyerToTelegram = async () => {
    const dataUrl = renderHdaseLuxuryFlyer(qrCanvasRef.current, botUsername);
    if (!dataUrl) return;
    setIsSavingFlyer(true);
    try {
      const headers = getAuthHeaders();
      const res = await fetch(`${API_URL}/player/send-flyer`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          image_base64: dataUrl,
          room_name: `Official HDASE BINGO (${tgId})`,
        }),
      });
      if (res.ok) {
        setFlyerSentToTg(true);
        setTimeout(() => setFlyerSentToTg(false), 4000);
      } else {
        handleDownloadFlyer();
      }
    } catch {
      handleDownloadFlyer();
    } finally {
      setIsSavingFlyer(false);
    }
  };

  const handleShareFlyer = async () => {
    const dataUrl = renderHdaseLuxuryFlyer(qrCanvasRef.current, botUsername);
    if (!dataUrl) return;
    try {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      const file = new File([blob], `hdasebingo-invite-${tgId || 'qr'}.png`, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: 'HDASE BINGO Official QR',
          text: `Scan to play HDASE BINGO on Telegram (@${botUsername})!`,
          files: [file],
        });
        return;
      }
    } catch {}
    handleCopy(botInviteLink);
  };

  const handleTelegramShare = () => {
    const shareText =
      lang === 'am'
        ? `🎉 ህዳሴ ቢንጎን ይቀላቀሉና በየዙሩ ይሸለሙ!`
        : `🎉 Join Official HDASE BINGO & win live every round!`;
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(botInviteLink)}&text=${encodeURIComponent(shareText)}`;
    if (typeof WebApp !== 'undefined' && WebApp.openTelegramLink) {
      WebApp.openTelegramLink(shareUrl);
    } else {
      window.open(shareUrl, '_blank');
    }
  };

  const handleRefreshAll = () => {
    fetchUser();
    loadDashboard(true);
  };

  const handleCopyTelegramId = async () => {
    if (!tgId) return;
    try {
      await navigator.clipboard.writeText(tgId);
      setCopiedId(true);
      if (typeof WebApp !== 'undefined' && WebApp.HapticFeedback) {
        WebApp.HapticFeedback.impactOccurred('light');
      }
      setTimeout(() => setCopiedId(false), 2000);
    } catch {}
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassError(null);
    setPassSuccess(null);

    if (needsCurrentPass && !currPass.trim()) {
      setPassError(txt.currPassErr);
      return;
    }
    if (!newPass || newPass.trim().length < 4) {
      setPassError(txt.passMinErr);
      return;
    }
    if (newPass.trim() !== confirmPass.trim()) {
      setPassError(txt.passMatchErr);
      return;
    }

    setPassLoading(true);
    try {
      const res = await fetch(`${API_URL}/auth/set-password`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          password: newPass.trim(),
          current_password: currPass.trim() || undefined,
        }),
      });
      const resJson = await res.json();
      if (!res.ok) {
        throw new Error(resJson.error || 'Failed to save password');
      }
      setPassSuccess(txt.passSavedMsg);
      setCurrPass('');
      setNewPass('');
      setConfirmPass('');
      fetchUser();
      loadDashboard(true);
    } catch (err: any) {
      setPassError(err.message || 'Failed to save password');
    } finally {
      setPassLoading(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 space-y-3">
        <div className="w-10 h-10 border-4 border-teal-500 border-t-transparent rounded-full animate-spin" />
        <p className="text-xs font-black text-slate-500 uppercase tracking-wider">{txt.loading}</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-8 max-w-md mx-auto">
      {/* ─── TOP HEADER (Mobile-first compact) ─── */}
      <div className="bg-gradient-to-br from-slate-900 via-teal-950 to-emerald-950 text-white px-3.5 pt-4 pb-5 rounded-b-3xl shadow-lg">
        <div className="flex items-center justify-between gap-2 mb-3.5">
          <button
            type="button"
            onClick={() => {
              setPassError(null);
              setPassSuccess(null);
              setShowProfileModal(true);
            }}
            className="flex items-center gap-2.5 min-w-0 text-left group active:scale-95 transition-transform cursor-pointer"
            title="View ID & Password Settings"
          >
            <div className="relative w-10 h-10 rounded-2xl bg-gradient-to-br from-teal-400 to-emerald-500 flex items-center justify-center font-black text-base text-slate-950 shadow-md shrink-0 ring-2 ring-white/20 group-hover:ring-teal-300/60">
              {(user?.first_name || data?.inviter?.first_name || 'I').charAt(0).toUpperCase()}
              <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-slate-900 border border-teal-300/60 flex items-center justify-center">
                <KeyRound size={8} className="text-teal-300" />
              </span>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="font-black text-sm tracking-tight truncate">
                  {user?.first_name || data?.inviter?.first_name || 'Inviter'}
                </h1>
                <span className="px-1.5 py-0.5 rounded-full bg-teal-400/20 border border-teal-300/30 text-teal-200 text-[9px] font-black uppercase tracking-wider shrink-0">
                  {txt.badge}
                </span>
              </div>
              <div className="flex items-center gap-1 mt-0.5 text-[11px] font-bold text-amber-300 whitespace-nowrap">
                <Sparkles size={11} className="text-amber-300 shrink-0" />
                <span>{commissionRate}% {txt.perDepositSuffix}</span>
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* EN / AM Language Toggle (Default EN) */}
            <button
              type="button"
              onClick={() => setLang(l => (l === 'en' ? 'am' : 'en'))}
              className="h-8 px-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 flex items-center gap-1 text-[10px] font-black text-white active:scale-95 transition-all cursor-pointer"
              title="Switch Language"
            >
              <Globe size={12} className="text-teal-300" />
              <span>{lang === 'en' ? 'EN' : 'አማ'}</span>
            </button>
            <button
              type="button"
              onClick={handleRefreshAll}
              className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-all active:scale-95 cursor-pointer"
              title="Refresh"
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={() => navigate('/support')}
              className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-all active:scale-95 cursor-pointer"
              title="Support"
            >
              <Headphones size={14} />
            </button>
          </div>
        </div>

        {/* ─── MAIN BALANCE & DEDICATED WITHDRAWAL CARD ─── */}
        <div className="bg-white/10 backdrop-blur-md border border-white/15 rounded-2xl p-3.5 space-y-3">
          {/* Top Horizontal Action Row: Bank | History | Withdraw */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setShowAttackBank(true)}
              className="py-2 px-2 rounded-xl bg-white/12 hover:bg-white/20 border border-white/10 text-white text-[11px] font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
            >
              <Landmark size={13} className="text-teal-300 shrink-0" />
              <span className="truncate">{txt.bank}</span>
            </button>
            <button
              type="button"
              onClick={() => setWithdrawModalStep('history')}
              className="py-2 px-2 rounded-xl bg-white/12 hover:bg-white/20 border border-white/10 text-white text-[11px] font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
            >
              <History size={13} className="text-sky-300 shrink-0" />
              <span className="truncate">{txt.history}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (isWithdrawalLocked) {
                  setShowWithdrawLockedPopup(true);
                } else {
                  setWithdrawModalStep('amount');
                }
              }}
              className={`py-2 px-2 rounded-xl text-[11px] font-black flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition-all cursor-pointer ${
                isWithdrawalLocked
                  ? 'bg-rose-500/85 hover:bg-rose-500 text-white'
                  : 'bg-gradient-to-r from-emerald-400 to-teal-400 hover:from-emerald-300 hover:to-teal-300 text-slate-950'
              }`}
            >
              {isWithdrawalLocked ? <Lock size={13} className="shrink-0" /> : <ArrowUpFromLine size={13} className="shrink-0" />}
              <span className="truncate">{txt.withdraw}</span>
            </button>
          </div>

          {/* Main Balance Display Below Actions */}
          <div className="bg-black/20 border border-white/10 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div>
              <p className="text-[9.5px] font-bold uppercase tracking-wider text-teal-200/80 flex items-center gap-1">
                <Wallet size={10} />
                <span>{txt.mainBalance}</span>
              </p>
              <p className="text-3xl font-black tracking-tight text-white mt-0.5 leading-none">
                {formatCompactEtb(mainBalance)} <span className="text-sm font-bold text-teal-300">ETB</span>
              </p>
            </div>
            <div className="w-10 h-10 rounded-2xl bg-emerald-400/15 border border-emerald-300/25 flex items-center justify-center shrink-0">
              <Coins size={20} className="text-emerald-300" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="bg-black/20 rounded-xl px-2.5 py-1.5">
              <p className="text-[9px] font-bold text-amber-200/80 uppercase">{txt.pendingPlay}</p>
              <p className="text-xs font-black text-amber-300 mt-0.5">
                {formatCompactEtb(stats.total_pending_commission)} ETB
              </p>
            </div>
            <div className="bg-black/20 rounded-xl px-2.5 py-1.5">
              <p className="text-[9px] font-bold text-emerald-200/80 uppercase">{txt.totalReleased}</p>
              <p className="text-xs font-black text-emerald-300 mt-0.5">
                {formatCompactEtb(stats.total_released_commission)} ETB
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* ─── MAIN CONTENT ─── */}
      <div className="px-3.5 -mt-2.5 space-y-3">
        {/* 4 KPI Summary Cards */}
        <div className="grid grid-cols-2 gap-2">
          <div className="bg-white rounded-2xl p-3 border border-slate-200/80 shadow-xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider">{txt.totalInvited}</span>
              <div className="w-6 h-6 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <Users size={13} />
              </div>
            </div>
            <p className="text-xl font-black text-slate-800">{formatCompactEtb(stats.total_invited)}</p>
            <p className="text-[9.5px] font-semibold text-slate-400 mt-0.5">
              {txt.activeDepositors(stats.deposited_invited_count)}
            </p>
          </div>

          <div className="bg-white rounded-2xl p-3 border border-slate-200/80 shadow-xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider">{txt.totalDeposits}</span>
              <div className="w-6 h-6 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                <TrendingUp size={13} />
              </div>
            </div>
            <p className="text-xl font-black text-slate-800">
              {formatCompactEtb(stats.total_invitee_deposits)} <span className="text-[10px] font-bold text-slate-400">ETB</span>
            </p>
            <p className="text-[9.5px] font-semibold text-slate-400 mt-0.5">{txt.depositedByInvitees}</p>
          </div>

          <div className="bg-white rounded-2xl p-3 border border-emerald-200/80 shadow-xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9.5px] font-black text-emerald-600 uppercase tracking-wider">
                {txt.unlocked(commissionRate)}
              </span>
              <div className="w-6 h-6 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <Coins size={13} />
              </div>
            </div>
            <p className="text-xl font-black text-emerald-700">
              {formatCompactEtb(stats.total_released_commission)} <span className="text-[10px] font-bold text-emerald-500">ETB</span>
            </p>
            <p className="text-[9.5px] font-semibold text-emerald-600/80 mt-0.5">
              {txt.paidToMain(stats.released_count)}
            </p>
          </div>

          <div className="bg-white rounded-2xl p-3 border border-amber-200/80 shadow-xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9.5px] font-black text-amber-600 uppercase tracking-wider">{txt.pendingUnlock}</span>
              <div className="w-6 h-6 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
                <Clock size={13} />
              </div>
            </div>
            <p className="text-xl font-black text-amber-700">
              {formatCompactEtb(stats.total_pending_commission)} <span className="text-[10px] font-bold text-amber-500">ETB</span>
            </p>
            <p className="text-[9.5px] font-semibold text-amber-600/80 mt-0.5">
              {txt.awaitingPlay(stats.pending_count)}
            </p>
          </div>
        </div>

        {/* Playthrough Rule Banner */}
        <div className="p-2.5 rounded-2xl bg-teal-50 border border-teal-200/80 flex items-start gap-2 text-[10.5px] text-teal-950">
          <ShieldCheck size={15} className="text-teal-600 shrink-0 mt-0.5" />
          <p className="leading-relaxed font-medium">
            <b>{txt.ruleTitle(commissionRate)}</b> {txt.ruleBody(commissionRate)}
          </p>
        </div>

        {/* ─── TAB NAVIGATION ─── */}
        <div className="bg-white p-1 rounded-2xl border border-slate-200 grid grid-cols-3 gap-1 shadow-2xs">
          <button
            type="button"
            onClick={() => setActiveTab('commissions')}
            className={`py-2 rounded-xl text-[11px] font-black transition-all cursor-pointer ${
              activeTab === 'commissions' ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            💰 {txt.tabCommissions}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('users')}
            className={`py-2 rounded-xl text-[11px] font-black transition-all cursor-pointer ${
              activeTab === 'users' ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            👥 {txt.tabInvited(stats.total_invited)}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('share')}
            className={`py-2 rounded-xl text-[11px] font-black transition-all cursor-pointer ${
              activeTab === 'share' ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            🔗 {txt.tabLink}
          </button>
        </div>

        {/* ─── TAB 1: PER-USER GROUPED COMMISSIONS ─── */}
        {activeTab === 'commissions' && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(['all', 'released', 'pending'] as const).map(f => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setCommFilter(f)}
                  className={`px-2.5 py-1.5 rounded-xl text-[10.5px] font-black border transition-all cursor-pointer ${
                    commFilter === f
                      ? 'bg-teal-600 text-white border-teal-600 shadow-2xs'
                      : 'bg-white text-slate-600 border-slate-200'
                  }`}
                >
                  {f === 'all'
                    ? txt.filterAll(groupedRewards.length)
                    : f === 'released'
                      ? txt.filterUnlocked(groupedRewards.filter(g => g.unlocked_count > 0).length)
                      : txt.filterPending(groupedRewards.filter(g => g.pending_count > 0).length)}
                </button>
              ))}
            </div>

            {filteredGroupedRewards.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-7 text-center space-y-2">
                <Gift size={26} className="text-slate-300 mx-auto" />
                <p className="text-xs font-black text-slate-600">{txt.noCommTitle}</p>
                <p className="text-[11px] text-slate-400">{txt.noCommDesc(commissionRate)}</p>
              </div>
            ) : (
              <div className="space-y-2">
                {filteredGroupedRewards.map(g => {
                  const hasPending = g.pending_count > 0;
                  const isExpanded = Boolean(expandedUsers[g.invited_telegram_id]);
                  return (
                    <div
                      key={g.id}
                      className={`bg-white rounded-2xl p-3 border shadow-2xs space-y-2 ${
                        hasPending ? 'border-amber-200/80' : 'border-emerald-200/80'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-black text-xs text-slate-800 truncate">
                              {g.invited_first_name}
                            </span>
                            {g.invited_username && (
                              <span className="text-[10px] font-semibold text-slate-400 truncate">
                                @{g.invited_username}
                              </span>
                            )}
                            <span className="px-1.5 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-200 text-[9px] font-black">
                              {g.deposit_count}x {txt.depositsLabel}
                            </span>
                          </div>
                          <p className="text-[10px] text-slate-400 font-medium mt-0.5">
                            {txt.totalDeposits}: <b className="text-slate-700">{formatCompactEtb(g.total_deposited)} ETB</b> • {fmtDate(g.latest_activity_at)}
                          </p>
                        </div>

                        <div className="text-right shrink-0">
                          <span className="text-sm font-black block text-emerald-600">
                            +{formatCompactEtb(g.unlocked_commission)} ETB
                          </span>
                          {hasPending ? (
                            <span className="text-[9.5px] font-black text-amber-600">
                              +{formatCompactEtb(g.pending_commission)} {txt.pendingWord}
                            </span>
                          ) : (
                            <span className="text-[9px] font-bold text-slate-400">
                              {txt.rewardLabel(commissionRate)}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Combined 85% Playthrough Progress Bar */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-bold">
                          <span className="text-slate-500">
                            {txt.cartelaPlay}: <b className="text-slate-700">{formatCompactEtb(g.total_wagered)}</b> / {formatCompactEtb(g.required_wager)} ETB (85%)
                          </span>
                          <span className={hasPending ? 'text-amber-600 font-black' : 'text-emerald-600 font-black'}>
                            {g.progress_percent}%
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              hasPending ? 'bg-amber-400' : 'bg-emerald-500'
                            }`}
                            style={{ width: `${Math.min(100, g.progress_percent)}%` }}
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-0.5 gap-2 flex-wrap">
                        {!hasPending ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                            <CheckCircle2 size={11} />
                            {txt.unlockedAt} {g.latest_released_at ? `• ${fmtDate(g.latest_released_at)}` : ''}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-black text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                            <Clock size={11} />
                            {txt.needsMorePlay(formatCompactEtb(g.active_deposit?.remaining_wager ?? g.remaining_wager))}
                          </span>
                        )}

                        {g.deposits.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedUsers(prev => ({
                                ...prev,
                                [g.invited_telegram_id]: !prev[g.invited_telegram_id],
                              }))
                            }
                            className="inline-flex items-center gap-0.5 text-[10px] font-black text-teal-700 active:opacity-70"
                          >
                            {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                            <span>{g.deposits.length}x</span>
                          </button>
                        )}
                      </div>

                      {isExpanded && (
                        <div className="pt-2 border-t border-slate-100 space-y-1.5">
                          {g.deposits.map(dep => {
                            const depUnlocked = dep.status === 'released';
                            return (
                              <div
                                key={dep.id}
                                className="flex items-center justify-between text-[10px] bg-slate-50 rounded-xl px-2.5 py-1.5 border border-slate-100"
                              >
                                <div>
                                  <p className="font-bold text-slate-700">
                                    {formatCompactEtb(dep.deposit_amount)} ETB{' '}
                                    <span className="text-slate-400 font-medium">• {fmtDate(dep.created_at)}</span>
                                  </p>
                                  <p className="text-[9px] text-slate-500">
                                    {txt.playedWord}: {formatCompactEtb(dep.wagered_amount)} / {formatCompactEtb(dep.required_wager)} ETB ({dep.progress_percent}%)
                                  </p>
                                </div>
                                <span
                                  className={`font-black px-2 py-0.5 rounded-full text-[9px] ${
                                    depUnlocked
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      : 'bg-amber-50 text-amber-700 border border-amber-200'
                                  }`}
                                >
                                  +{formatCompactEtb(dep.commission_amount)} ETB {depUnlocked ? '✓' : '⏳'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ─── TAB 2: INVITED USERS ─── */}
        {activeTab === 'users' && (
          <div className="space-y-2.5">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder={txt.searchPlaceholder}
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-xl pl-8 pr-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-teal-500"
              />
            </div>

            {filteredUsers.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-7 text-center space-y-2">
                <Users size={26} className="text-slate-300 mx-auto" />
                <p className="text-xs font-black text-slate-600">
                  {searchQuery ? txt.noUsersMatch : txt.noUsersYet}
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {filteredUsers.map(u => (
                  <div
                    key={u.id}
                    className="bg-white rounded-2xl p-3 border border-slate-200/80 shadow-2xs flex items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-teal-500 text-white font-black text-sm flex items-center justify-center shrink-0">
                        {(u.first_name || u.username || '?').charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="font-black text-xs text-slate-800 truncate">{u.first_name}</p>
                        <p className="text-[10px] text-slate-400 font-medium truncate">
                          {u.username ? `@${u.username} • ` : ''}ID {u.telegram_id}
                        </p>
                        <p className="text-[10px] font-bold text-slate-500 mt-0.5">
                          {txt.depositsLabel}: <span className="text-blue-600">{formatCompactEtb(u.total_deposited)} ETB</span> ({u.deposit_count}x)
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-xs font-black text-emerald-600">+{formatCompactEtb(u.unlocked_commission)} ETB</p>
                      {u.pending_commission > 0 && (
                        <p className="text-[10px] font-bold text-amber-600">
                          ⏳ {formatCompactEtb(u.pending_commission)} ETB {txt.pendingWord}
                        </p>
                      )}
                      <p className="text-[9.5px] text-slate-400 mt-0.5">
                        {txt.playedWord}: {formatCompactEtb(u.total_wagered)} ETB
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ─── TAB 3: INVITE LINK & OFFICIAL HDASE QR FLYER ─── */}
        {activeTab === 'share' && (
          <div className="space-y-3">
            {/* Hidden high-res QR code canvas used to composite the luxury HDASE BINGO flyer */}
            <div style={{ position: 'absolute', top: -9999, left: -9999, opacity: 0, pointerEvents: 'none' }}>
              <QRCodeCanvas
                ref={qrCanvasRef}
                value={botInviteLink}
                size={600}
                level="H"
                marginSize={2}
                bgColor="#ffffff"
                fgColor="#000000"
              />
            </div>

            {/* Telegram Bot Start Link (Telegram ID Only) */}
            <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-2xs space-y-2.5">
              <div className="flex items-center gap-1.5">
                <Send size={14} className="text-sky-600" />
                <h3 className="text-xs font-black text-slate-800">{txt.botLinkTitle}</h3>
              </div>
              <p className="text-[10.5px] text-slate-500 font-medium">{txt.botLinkDesc(commissionRate)}</p>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] font-mono font-bold text-slate-800 break-all">
                {botInviteLink}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy(botInviteLink)}
                  className="py-2.5 rounded-xl bg-slate-900 text-white text-[11px] font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                >
                  {copiedBot ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                  <span>{copiedBot ? txt.copied : txt.copyBotLink}</span>
                </button>
                <button
                  type="button"
                  onClick={handleTelegramShare}
                  className="py-2.5 rounded-xl bg-sky-600 text-white text-[11px] font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                >
                  <Share2 size={14} />
                  <span>{txt.shareTelegram}</span>
                </button>
              </div>
            </div>

            {/* Action Buttons for Official HDASE BINGO Flyer */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleDownloadFlyer}
                className="flex items-center justify-center gap-1.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white font-black py-3 px-3 rounded-2xl shadow-md shadow-amber-500/20 active:scale-95 transition-all text-[11px] cursor-pointer"
              >
                {downloadedFlyer ? <CheckCircle2 size={15} /> : <Download size={15} />}
                <span>{downloadedFlyer ? txt.downloadedFlyer : txt.downloadFlyer}</span>
              </button>

              <button
                type="button"
                onClick={handleSendFlyerToTelegram}
                disabled={isSavingFlyer}
                className="flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white font-black py-3 px-3 rounded-2xl shadow-md shadow-blue-500/20 active:scale-95 transition-all text-[11px] disabled:opacity-50 cursor-pointer"
              >
                {isSavingFlyer ? (
                  <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : flyerSentToTg ? (
                  <CheckCircle2 size={15} />
                ) : (
                  <Send size={15} />
                )}
                <span>{flyerSentToTg ? txt.sentToTelegram : txt.saveToGallery}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleShareFlyer}
              className="w-full flex items-center justify-center gap-2 bg-white hover:bg-slate-50 text-slate-700 font-black py-2.5 px-4 rounded-2xl border border-slate-200 shadow-xs active:scale-95 transition-all text-[11px] cursor-pointer"
            >
              <Share2 size={14} className="text-amber-600" />
              <span>{txt.shareFlyer}</span>
            </button>

            {/* Exact Official HDASE BINGO Canva Graphic Flyer Preview */}
            <div className="bg-white rounded-3xl p-3 border border-slate-200 shadow-sm space-y-2">
              <div className="flex items-center justify-between px-1.5">
                <span className="text-xs font-black text-slate-800">{txt.qrTitle}</span>
                <span className="text-[10px] font-bold text-slate-400">{txt.flyerSizeLabel}</span>
              </div>
              <p className="text-[10.5px] text-slate-500 font-medium px-1.5">{txt.qrDesc}</p>

              <div className="relative rounded-2xl overflow-hidden border border-slate-200 shadow-inner bg-slate-100 flex items-center justify-center">
                {flyerPreviewUrl ? (
                  <img
                    src={flyerPreviewUrl}
                    alt="Official HDASE BINGO Inviter QR Flyer"
                    className="w-full h-auto object-contain select-none"
                  />
                ) : (
                  <div className="py-20 flex flex-col items-center justify-center space-y-2 text-slate-400">
                    <div className="w-7 h-7 border-3 border-amber-500 border-t-transparent rounded-full animate-spin" />
                    <span className="text-xs font-semibold">{txt.renderingFlyer}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ─── BANK / PIN SETUP MODAL ─── */}
      {showAttackBank && <AgentAttackBank onClose={() => setShowAttackBank(false)} />}

      {/* ─── DEDICATED INVITER WITHDRAWAL & HISTORY MODAL (User Fee Rule) ─── */}
      {withdrawModalStep && (
        <AgentWithdrawModal
          initialStep={withdrawModalStep}
          onClose={() => {
            setWithdrawModalStep(null);
            fetchUser();
            loadDashboard(true);
          }}
          onOpenAttackBank={() => {
            setWithdrawModalStep(null);
            setShowAttackBank(true);
          }}
        />
      )}

      {/* ─── WITHDRAWAL LOCKED POPUP (Contact Admin) ─── */}
      <WithdrawalLockedModal
        isOpen={showWithdrawLockedPopup}
        onClose={() => setShowWithdrawLockedPopup(false)}
        language={lang}
      />

      {/* ─── INVITER PROFILE & PWA PASSWORD MODAL ─── */}
      {showProfileModal && (
        <div
          className="fixed inset-0 z-[220] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={e => {
            if (e.target === e.currentTarget) setShowProfileModal(false);
          }}
        >
          <div className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-slate-900 via-teal-950 to-emerald-950 text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-teal-400 to-emerald-500 text-slate-950 font-black text-lg flex items-center justify-center shrink-0">
                  {(user?.first_name || data?.inviter?.first_name || 'I').charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h3 className="font-black text-sm truncate">
                      {user?.first_name || data?.inviter?.first_name || 'Inviter'}
                    </h3>
                    <span className="px-1.5 py-0.5 rounded-full bg-teal-400/20 border border-teal-300/30 text-teal-200 text-[9px] font-black uppercase">
                      {txt.badge}
                    </span>
                  </div>
                  <p className="text-[11px] text-teal-200/80 font-medium truncate">
                    {user?.username || data?.inviter?.username
                      ? `@${user?.username || data?.inviter?.username}`
                      : txt.profileTitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white active:scale-95 transition-all cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-4 space-y-3.5 overflow-y-auto">
              {/* Telegram ID Box */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                    {txt.telegramIdLabel}
                  </span>
                  <span
                    className={`text-[9.5px] font-black px-2 py-0.5 rounded-full border ${
                      isWithdrawalLocked
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    }`}
                  >
                    {txt.withdrawStatusLabel}: {isWithdrawalLocked ? txt.withdrawLocked : txt.withdrawOpen}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
                  <span className="font-mono text-sm font-black text-slate-800 select-all">{tgId}</span>
                  <button
                    type="button"
                    onClick={handleCopyTelegramId}
                    className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[10px] font-black flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                  >
                    {copiedId ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                    <span>{copiedId ? txt.idCopied : txt.copyId}</span>
                  </button>
                </div>
                <p className="text-[10px] text-slate-500 font-medium">{txt.pwaHint}</p>
              </div>

              {/* Set / Update PWA Password Form */}
              <form
                onSubmit={handleSavePassword}
                className="bg-white border border-amber-200/90 rounded-2xl p-3.5 space-y-2.5 shadow-2xs"
              >
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center">
                    <KeyRound size={14} />
                  </div>
                  <div>
                    <h4 className="text-xs font-black text-slate-800">{txt.passwordTitle}</h4>
                    <p className="text-[10px] text-slate-400 font-medium">{txt.passwordDesc}</p>
                  </div>
                </div>

                {passError && (
                  <div className="p-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-bold flex items-center gap-1.5">
                    <AlertCircle size={13} className="shrink-0" />
                    <span>{passError}</span>
                  </div>
                )}

                {passSuccess && (
                  <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold flex items-center gap-1.5">
                    <CheckCircle2 size={13} className="shrink-0" />
                    <span>{passSuccess}</span>
                  </div>
                )}

                {needsCurrentPass && (
                  <input
                    type="password"
                    placeholder={txt.currPassPlaceholder}
                    value={currPass}
                    onChange={e => setCurrPass(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 focus:border-amber-400 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 outline-none"
                  />
                )}

                <div className="relative">
                  <input
                    type={showNewPass ? 'text' : 'password'}
                    placeholder={txt.newPassPlaceholder}
                    value={newPass}
                    onChange={e => setNewPass(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 focus:border-amber-400 rounded-xl px-3 py-2 pr-9 text-xs font-bold text-slate-800 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPass(p => !p)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showNewPass ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>

                <input
                  type={showNewPass ? 'text' : 'password'}
                  placeholder={txt.confirmPassPlaceholder}
                  value={confirmPass}
                  onChange={e => setConfirmPass(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 focus:border-amber-400 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 outline-none"
                />

                <button
                  type="submit"
                  disabled={passLoading || !newPass || !confirmPass}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-all disabled:opacity-50 cursor-pointer"
                >
                  <KeyRound size={13} />
                  <span>{passLoading ? txt.savingPassword : txt.savePassword}</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
