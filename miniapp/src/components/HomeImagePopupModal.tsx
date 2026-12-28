import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useGameStore } from '../store/gameStore';

export interface HomeBroadcastPopupData {
  id: string;
  image_url: string;
  max_views: number;
  auto_close_seconds?: number;
  version: string;
}

interface HomeImagePopupModalProps {
  popup: HomeBroadcastPopupData | null;
  onClose: () => void;
}

const DEFAULT_AUTO_DISMISS_SECONDS = 15;

export default function HomeImagePopupModal({ popup, onClose }: HomeImagePopupModalProps) {
  const language = useGameStore((s) => s.language);
  const isAm = language === 'am';

  const initialSeconds =
    popup?.auto_close_seconds && popup.auto_close_seconds >= 5
      ? Math.floor(popup.auto_close_seconds)
      : DEFAULT_AUTO_DISMISS_SECONDS;

  const [secondsLeft, setSecondsLeft] = useState(initialSeconds);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!popup?.id) return;
    setSecondsLeft(initialSeconds);

    const interval = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          setTimeout(() => onCloseRef.current(), 0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [popup?.id, popup?.version, initialSeconds]);

  if (!popup || !popup.image_url) return null;

  const progressPct = Math.max(0, Math.min(100, (secondsLeft / initialSeconds) * 100));

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/82 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[340px] sm:max-w-sm flex flex-col items-center gap-3.5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Borderless Full Image Container */}
        <div className="relative w-full flex items-center justify-center">
          {/* Small corner X button (top-right) */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close announcement"
            className="absolute top-2.5 right-2.5 z-10 w-8 h-8 rounded-full bg-black/65 hover:bg-black/85 text-white flex items-center justify-center shadow-lg active:scale-90 transition-all cursor-pointer"
          >
            <X size={18} className="stroke-[2.5]" />
          </button>

          <img
            src={popup.image_url}
            alt="Announcement"
            onClick={onClose}
            className="block max-w-full max-h-[72vh] w-auto h-auto object-contain rounded-2xl shadow-[0_24px_70px_-10px_rgba(0,0,0,0.85)] select-none cursor-pointer"
          />
        </div>

        {/* Attractive Mobile-First Close Button with Live Countdown Bar */}
        <button
          type="button"
          onClick={onClose}
          className="relative w-full max-w-[260px] overflow-hidden rounded-full bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500 px-6 py-3 text-white shadow-[0_10px_28px_-6px_rgba(249,115,22,0.75)] ring-2 ring-white/30 active:scale-95 transition-all cursor-pointer"
        >
          {/* Draining timer progress bar along bottom edge */}
          <span
            className="pointer-events-none absolute left-0 bottom-0 h-1 bg-white/75 transition-all duration-1000 ease-linear"
            style={{ width: `${progressPct}%` }}
          />
          <span className="relative z-10 flex items-center justify-center gap-2 text-sm font-black tracking-wide">
            <span className="w-5 h-5 rounded-full bg-white/25 flex items-center justify-center shrink-0">
              <X size={13} className="stroke-[3]" />
            </span>
            <span>{isAm ? 'ዝጋ' : 'CLOSE'}</span>
            <span className="ml-1 px-2 py-0.5 rounded-full bg-black/30 font-mono text-[11px] font-black tabular-nums leading-none">
              {secondsLeft}s
            </span>
          </span>
        </button>
      </div>
    </div>
  );
}
