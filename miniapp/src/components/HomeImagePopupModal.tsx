import { useEffect, useState } from 'react';
import { X } from 'lucide-react';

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
  const initialSeconds =
    popup?.auto_close_seconds && popup.auto_close_seconds >= 5
      ? Math.floor(popup.auto_close_seconds)
      : DEFAULT_AUTO_DISMISS_SECONDS;
  const [secondsLeft, setSecondsLeft] = useState(initialSeconds);

  useEffect(() => {
    if (!popup) return;
    setSecondsLeft(initialSeconds);

    const interval = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          onClose();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [popup?.id, popup?.version, initialSeconds, onClose]);

  if (!popup || !popup.image_url) return null;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="relative max-w-[92vw] sm:max-w-sm w-auto max-h-[85vh] flex items-center justify-center"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Auto-dismiss countdown pill (top-left) */}
        <span className="absolute top-2.5 left-2.5 z-10 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-xs text-white/95 text-[10px] font-black font-mono tracking-wide select-none shadow-md">
          {secondsLeft}s
        </span>

        {/* Close X button (top-right) */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close announcement"
          className="absolute top-2.5 right-2.5 z-10 w-8 h-8 rounded-full bg-black/65 hover:bg-black/85 text-white flex items-center justify-center shadow-lg active:scale-90 transition-all cursor-pointer"
        >
          <X size={18} className="stroke-[2.5]" />
        </button>

        {/* Borderless Full Image */}
        <img
          src={popup.image_url}
          alt="Announcement"
          onClick={onClose}
          className="block max-w-full max-h-[82vh] w-auto h-auto object-contain rounded-2xl shadow-[0_24px_70px_-10px_rgba(0,0,0,0.85)] select-none cursor-pointer"
        />
      </div>
    </div>
  );
}
