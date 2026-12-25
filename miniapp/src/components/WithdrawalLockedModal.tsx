import { useEffect, useState } from 'react';
import WebApp from '@twa-dev/sdk';
import { Lock, MessageCircle, ShieldAlert, X } from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface WithdrawalLockedModalProps {
  isOpen: boolean;
  onClose: () => void;
  supportUsername?: string;
  language?: 'en' | 'am';
  mode?: 'withdraw' | 'transfer';
}

export default function WithdrawalLockedModal({
  isOpen,
  onClose,
  supportUsername,
  language = 'am',
  mode = 'withdraw',
}: WithdrawalLockedModalProps) {
  const [resolvedSupport, setResolvedSupport] = useState(supportUsername || 'hdasebingo_admin');

  useEffect(() => {
    if (supportUsername) {
      setResolvedSupport(supportUsername);
      return;
    }
    if (!isOpen) return;
    const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
    fetch(`${API_URL}/player/support-contact`, {
      headers: { 'Content-Type': 'application/json', 'x-telegram-init-data': initData },
    })
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (d?.username) setResolvedSupport(d.username);
      })
      .catch(() => {});
  }, [isOpen, supportUsername]);

  if (!isOpen) return null;

  const isAm = language === 'am';
  const cleanHandle = (resolvedSupport || 'hdasebingo_admin').replace(/^@/, '');

  const handleContactAdmin = () => {
    const url = `https://t.me/${cleanHandle}`;
    if (typeof WebApp !== 'undefined' && WebApp.openTelegramLink) {
      WebApp.openTelegramLink(url);
    } else {
      window.open(url, '_blank');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[250] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-sm bg-white dark:bg-slate-900 rounded-3xl border border-rose-200/80 dark:border-rose-900/50 shadow-2xl overflow-hidden">
        {/* Top gradient bar */}
        <div className="h-2 w-full bg-gradient-to-r from-rose-500 via-amber-500 to-rose-500" />

        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-800 flex items-center justify-center active:scale-95 transition-all cursor-pointer"
        >
          <X size={16} />
        </button>

        <div className="p-6 pt-7 text-center space-y-4">
          {/* Animated Hero Lock Badge */}
          <div className="relative w-20 h-20 mx-auto">
            <div className="absolute inset-0 rounded-3xl bg-rose-500/15 animate-pulse" />
            <div className="relative w-20 h-20 rounded-3xl bg-gradient-to-br from-rose-50 to-amber-50 border-2 border-rose-200/90 flex items-center justify-center shadow-lg shadow-rose-500/10">
              <Lock size={34} className="text-rose-600" />
            </div>
            <div className="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-xl bg-amber-500 text-white flex items-center justify-center shadow-md border-2 border-white">
              <ShieldAlert size={14} />
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/50 text-rose-700 dark:text-rose-300 text-[10px] font-black uppercase tracking-wider">
              {mode === 'transfer'
                ? (isAm ? 'የአድሚን ፍቃድ ያስፈልጋል' : 'Withdrawal & Transfer Restricted')
                : (isAm ? 'የአድሚን ፍቃድ ያስፈልጋል' : 'Withdrawal Restricted')}
            </span>
            <h3 className="text-xl font-black text-slate-900 dark:text-slate-100 tracking-tight">
              {mode === 'transfer'
                ? (isAm ? 'ገንዘብ ማውጣት እና ማስተላለፍ ታግዷል' : 'Withdrawals & Transfers Locked')
                : (isAm ? 'ገንዘብ ማውጣት ታግዷል' : 'Withdrawals Locked')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium leading-relaxed">
              {mode === 'transfer'
                ? (isAm
                    ? 'በመለያዎ ላይ ገንዘብ የማውጣት እና ወደ ሌላ መለያ የማስተላለፍ አገልግሎት በአድሚኑ ተዘግቷል። አገልግሎቱን ለማስከፈት እባክዎ አድሚኑን ያነጋግሩ።'
                    : 'Your withdrawal and balance transfer access is currently locked by the Administrator. Please contact our Admin / Support team to unlock your account.')
                : (isAm
                    ? 'በመለያዎ ላይ ገንዘብ የማውጣት አገልግሎት በአድሚኑ ተዘግቷል። አገልግሎቱን ለማስከፈት እባክዎ አድሚኑን ያነጋግሩ።'
                    : 'Your withdrawal access is currently locked by the Administrator. Please contact our Admin / Support team to unlock withdrawals on your account.')}
            </p>
          </div>

          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={handleContactAdmin}
              className="w-full py-3.5 px-5 rounded-2xl bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 hover:from-slate-800 hover:to-slate-700 text-white font-black text-sm shadow-lg shadow-slate-900/20 flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer"
            >
              <MessageCircle size={17} className="text-sky-400" />
              <span>{isAm ? 'አድሚኑን ያነጋግሩ (Contact Admin)' : 'Contact Admin (@' + cleanHandle + ')'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold hover:bg-slate-200 active:scale-95 transition-all cursor-pointer"
            >
              {isAm ? 'ዝጋ' : 'Close'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
