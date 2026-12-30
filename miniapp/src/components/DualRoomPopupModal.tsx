import { useNavigate } from 'react-router-dom';
import { X, Trophy, Zap, Sparkles, Users, CheckCircle2, ArrowRight, Ticket } from 'lucide-react';

interface DualRoomPopupModalProps {
  isOpen: boolean;
  language: 'en' | 'am';
  officialRoomId: string;
  miniRoomId: string;
  activeRoomId: string;
  officialPlayers: number;
  miniPlayers: number;
  onSelectRoom: (roomId: string) => void;
  onClose: () => void;
}

export default function DualRoomPopupModal({
  isOpen,
  language,
  officialRoomId,
  miniRoomId,
  activeRoomId,
  officialPlayers,
  miniPlayers,
  onSelectRoom,
  onClose,
}: DualRoomPopupModalProps) {
  const navigate = useNavigate();
  if (!isOpen) return null;

  const isAm = language === 'am';
  const isOfficialActive = activeRoomId === officialRoomId;
  const isMiniActive = activeRoomId === miniRoomId;

  const handleOpenIta = () => {
    onClose();
    navigate('/ita');
  };

  return (
    <div
      className="fixed inset-0 z-[76] flex items-center justify-center p-3 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={onClose}
    >
      <style>{`
        @keyframes dualCardFloatL {
          0%, 100% { transform: rotateY(7deg) rotateX(6deg) translateY(0px); }
          50% { transform: rotateY(3deg) rotateX(3deg) translateY(-5px); }
        }
        @keyframes dualCardFloatR {
          0%, 100% { transform: rotateY(-7deg) rotateX(6deg) translateY(-3px); }
          50% { transform: rotateY(-3deg) rotateX(3deg) translateY(2px); }
        }
        @keyframes dualShimmer {
          0% { transform: translateX(-120%); }
          100% { transform: translateX(120%); }
        }
      `}</style>

      <div
        className="w-full max-w-sm bg-white dark:bg-[#090f1f] rounded-[28px] shadow-[0_24px_70px_-12px_rgba(0,0,0,0.55)] border border-amber-200/80 dark:border-amber-500/30 overflow-hidden transition-all duration-300"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Animated Top Gradient Bar */}
        <div className="h-1.5 bg-gradient-to-r from-amber-400 via-orange-500 to-emerald-500" />

        {/* Header */}
        <div className="px-4 pt-3.5 pb-2.5 flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-amber-400 via-orange-500 to-emerald-500 text-white flex items-center justify-center shadow-[0_6px_16px_rgba(245,158,11,0.4)] shrink-0">
              <Sparkles size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-black text-slate-900 dark:text-white leading-tight truncate">
                {isAm ? 'ህዳሴ ቢንጎ እና አዲሱ እጣ!' : 'Bingo Rooms & New Ita!'}
              </h2>
              <p className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {isAm ? 'ቢንጎ ክፍል ወይም ህዳሴ እጣ መርጠው ይጫወቱ' : 'Pick a Bingo room or try Hdase Ita'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center active:scale-90 transition-all shrink-0 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* 3D Floating Dual-Room Showcase */}
        <div className="px-3.5 pt-4 pb-3 space-y-3 bg-gradient-to-b from-amber-50/40 via-white to-emerald-50/40 dark:from-[#0d1428] dark:via-[#090f1f] dark:to-[#0a181c]">
          <div className="grid grid-cols-2 gap-3" style={{ perspective: '850px' }}>
            {/* LEFT 3D CARD: OFFICIAL HDASE BINGO (500) */}
            <button
              type="button"
              onClick={() => onSelectRoom(officialRoomId)}
              style={{
                transformStyle: 'preserve-3d',
                animation: 'dualCardFloatL 4.2s ease-in-out infinite',
              }}
              className={`relative rounded-2xl p-3 text-left flex flex-col justify-between overflow-hidden cursor-pointer active:scale-95 transition-shadow border-2 ${
                isOfficialActive
                  ? 'bg-gradient-to-br from-amber-50 via-white to-orange-100/90 dark:from-[#1f1912] dark:via-[#1a1f32] dark:to-[#291a0d] border-amber-500 shadow-[0_14px_26px_-8px_rgba(245,158,11,0.55),0_4px_0_0_rgba(217,119,6,0.55)]'
                  : 'bg-white dark:bg-[#11192e] border-amber-200/80 dark:border-slate-700/80 shadow-[0_10px_22px_-8px_rgba(245,158,11,0.28),0_4px_0_0_rgba(148,163,184,0.3)]'
              }`}
            >
              {/* Gloss shimmer */}
              <div
                className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-white/35 to-transparent"
                style={{ animation: 'dualShimmer 3.8s ease-in-out infinite' }}
              />

              <div className="relative z-10 flex items-center justify-between gap-1 flex-nowrap">
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 text-[8px] font-black uppercase whitespace-nowrap shrink-0 leading-none">
                  <Trophy size={9} />
                  {isAm ? 'ዋና ክፍል' : 'Official'}
                </span>
                {isOfficialActive && (
                  <CheckCircle2 size={14} className="text-amber-500 shrink-0" />
                )}
              </div>

              {/* 3D Mini Cube Graphic */}
              <div className="relative z-10 my-2.5 flex items-center justify-center">
                <div className="relative w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-400 via-orange-500 to-amber-600 shadow-[0_8px_18px_-4px_rgba(245,158,11,0.6),inset_0_2px_0_rgba(255,255,255,0.45)] flex flex-col items-center justify-center text-white border border-amber-300/60">
                  <span className="text-lg font-black leading-none drop-shadow-sm">500</span>
                  <span className="text-[7px] font-black uppercase tracking-wider opacity-90 mt-0.5">
                    {isAm ? 'ካርቴላ' : 'CARDS'}
                  </span>
                </div>
              </div>

              <div className="relative z-10">
                <div className="text-[13px] font-black leading-tight text-slate-900 dark:text-white">
                  {isAm ? 'ህዳሴ ' : 'HDASE '}
                  <span className="text-orange-500">{isAm ? 'ቢንጎ' : 'BINGO'}</span>
                </div>
                <p className="text-[9.5px] font-bold text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">
                  {isAm ? 'ትልቅ ደራሽ • ክላሲክ ጨዋታ' : 'Big Prize Pool • Classic'}
                </p>
                <div className="mt-2 pt-1.5 border-t border-amber-200/70 dark:border-slate-700/70 flex items-center justify-between text-[9px] font-black">
                  <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                    <Users size={10} />
                    {officialPlayers.toLocaleString('en-US')}
                  </span>
                  <span className="text-amber-700 dark:text-amber-300 whitespace-nowrap">
                    {isAm ? 'ምረጥ' : 'PICK'}
                  </span>
                </div>
              </div>
            </button>

            {/* RIGHT 3D CARD: HDASE 100 (MINI ROOM) */}
            <button
              type="button"
              onClick={() => onSelectRoom(miniRoomId)}
              style={{
                transformStyle: 'preserve-3d',
                animation: 'dualCardFloatR 4.2s ease-in-out infinite',
              }}
              className={`relative rounded-2xl p-3 text-left flex flex-col justify-between overflow-hidden cursor-pointer active:scale-95 transition-shadow border-2 ${
                isMiniActive
                  ? 'bg-gradient-to-br from-emerald-50 via-white to-teal-100/90 dark:from-[#0f2422] dark:via-[#12262e] dark:to-[#0c1f24] border-emerald-500 shadow-[0_14px_26px_-8px_rgba(16,185,129,0.55),0_4px_0_0_rgba(5,150,105,0.55)]'
                  : 'bg-white dark:bg-[#11192e] border-emerald-200/80 dark:border-slate-700/80 shadow-[0_10px_22px_-8px_rgba(16,185,129,0.28),0_4px_0_0_rgba(148,163,184,0.3)]'
              }`}
            >
              {/* Gloss shimmer */}
              <div
                className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-white/35 to-transparent"
                style={{ animation: 'dualShimmer 3.8s ease-in-out infinite', animationDelay: '1.2s' }}
              />

              <div className="relative z-10 flex items-center justify-between gap-1 flex-nowrap">
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 text-[8px] font-black uppercase whitespace-nowrap shrink-0 leading-none">
                  <Zap size={9} />
                  {isAm ? '100 ካርቴላ' : 'Mini 100'}
                </span>
                {isMiniActive && (
                  <CheckCircle2 size={14} className="text-emerald-500 shrink-0" />
                )}
              </div>

              {/* 3D Mini Cube Graphic */}
              <div className="relative z-10 my-2.5 flex items-center justify-center">
                <div className="relative w-14 h-14 rounded-2xl bg-gradient-to-br from-emerald-400 via-teal-500 to-emerald-600 shadow-[0_8px_18px_-4px_rgba(16,185,129,0.6),inset_0_2px_0_rgba(255,255,255,0.45)] flex flex-col items-center justify-center text-white border border-emerald-300/60">
                  <span className="text-lg font-black leading-none drop-shadow-sm">100</span>
                  <span className="text-[7px] font-black uppercase tracking-wider opacity-90 mt-0.5">
                    {isAm ? 'ካርቴላ' : 'CARDS'}
                  </span>
                </div>
              </div>

              <div className="relative z-10">
                <div className="text-[13px] font-black leading-tight text-slate-900 dark:text-white">
                  {isAm ? 'ህዳሴ ' : 'HDASE '}
                  <span className="text-emerald-600 dark:text-emerald-400">100</span>
                </div>
                <p className="text-[9.5px] font-bold text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">
                  {isAm ? 'ፈጣን ጨዋታ • ቀላል ማሸነፍ' : 'Fast Games • Higher Odds'}
                </p>
                <div className="mt-2 pt-1.5 border-t border-emerald-200/70 dark:border-slate-700/70 flex items-center justify-between text-[9px] font-black">
                  <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                    <Users size={10} />
                    {miniPlayers.toLocaleString('en-US')}
                  </span>
                  <span className="text-teal-700 dark:text-teal-300 whitespace-nowrap">
                    {isAm ? 'ምረጥ' : 'PICK'}
                  </span>
                </div>
              </div>
            </button>
          </div>

          {/* NEW FEATURED CARD: HDASE ITA (LOTTERY) */}
          <button
            type="button"
            onClick={handleOpenIta}
            className="relative w-full rounded-2xl p-3 text-left flex items-center gap-3 overflow-hidden cursor-pointer active:scale-[0.98] transition-all border-2 border-rose-400/80 dark:border-amber-400/75 bg-gradient-to-r from-rose-50 via-amber-50 to-orange-50 dark:from-[#261124] dark:via-[#2a170c] dark:to-[#1d1208] shadow-[0_10px_24px_-8px_rgba(244,63,94,0.45)]"
          >
            {/* Shimmer */}
            <div
              className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-white/30 to-transparent"
              style={{ animation: 'dualShimmer 3.2s ease-in-out infinite', animationDelay: '0.6s' }}
            />

            {/* Ticket Icon Cube */}
            <div className="relative z-10 w-12 h-12 rounded-2xl bg-gradient-to-br from-rose-500 via-orange-500 to-amber-400 text-white flex items-center justify-center shadow-[0_8px_18px_-4px_rgba(244,63,94,0.6),inset_0_2px_0_rgba(255,255,255,0.4)] shrink-0 border border-amber-200/60">
              <Ticket size={24} strokeWidth={2.5} />
            </div>

            <div className="relative z-10 flex-1 min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[13px] font-black leading-tight text-slate-900 dark:text-white">
                  {isAm ? 'ህዳሴ ' : 'HDASE '}
                  <span className="text-rose-500 dark:text-amber-400">{isAm ? 'እጣ' : 'ITA'}</span>
                </span>
                <span className="px-1.5 py-0.5 rounded-full bg-gradient-to-r from-rose-500 to-amber-500 text-white text-[8px] font-black uppercase leading-none shadow-sm animate-pulse">
                  {isAm ? 'አዲስ' : 'NEW'}
                </span>
              </div>
              <p className="text-[10px] font-bold text-slate-600 dark:text-amber-100/85 mt-0.5 leading-snug">
                {isAm
                  ? 'ቲኬት ይግዙ • 1ኛ፣ 2ኛ፣ 3ኛ ትልቅ ሽልማት ያሸንፉ!'
                  : 'Pick lucky numbers • Win 1st, 2nd & 3rd prizes!'}
              </p>
            </div>

            <div className="relative z-10 px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-rose-500 to-amber-500 text-white text-[10px] font-black whitespace-nowrap shrink-0 flex items-center gap-1 shadow-md">
              <span>{isAm ? 'ክፈት' : 'OPEN'}</span>
              <ArrowRight size={12} />
            </div>
          </button>

          {/* Compact Comparison Strip */}
          <div className="rounded-2xl bg-slate-50/90 dark:bg-[#0f172a] border border-slate-200/80 dark:border-slate-800 px-3 py-2.5 space-y-1.5 text-[10.5px] font-bold text-slate-700 dark:text-slate-200">
            <div className="flex items-start gap-2">
              <span className="w-2 h-2 rounded-full bg-amber-500 mt-1 shrink-0" />
              <p className="leading-snug">
                {isAm
                  ? 'ዋና ክፍል (500 ካርቴላ): ብዙ ተጫዋቾችና በጣም ትልቅ ደራሽ ሽልማት።'
                  : 'Official (500 Cartelas): Huge crowds and massive prize pools.'}
              </p>
            </div>
            <div className="flex items-start gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500 mt-1 shrink-0" />
              <p className="leading-snug">
                {isAm
                  ? 'ህዳሴ 100 (100 ካርቴላ): አነስተኛ ካርቴላ፣ ፈጣን ጨዋታና የማሸነፍ እድሉ ከፍ ያለ።'
                  : 'HDASE 100 (100 Cartelas): Fewer cards, faster rounds & higher win odds.'}
              </p>
            </div>
            <div className="flex items-start gap-2">
              <span className="w-2 h-2 rounded-full bg-rose-500 mt-1 shrink-0" />
              <p className="leading-snug">
                {isAm
                  ? 'ህዳሴ እጣ: ቁጥርዎን ይምረጡና በቀጥታ እጣ 1ኛ፣ 2ኛ፣ 3ኛ ያሸንፉ።'
                  : 'Hdase Ita: Buy lucky tickets and win 1st, 2nd & 3rd prizes live.'}
              </p>
            </div>
          </div>
        </div>

        {/* Footer Buttons */}
        <div className="px-3.5 pb-3.5 pt-2 bg-white dark:bg-[#090f1f] flex items-center gap-2 border-t border-slate-100 dark:border-slate-800/80">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-black active:scale-95 transition-all cursor-pointer shrink-0"
          >
            {isAm ? 'ዝጋ' : 'Close'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-emerald-500 text-white text-xs font-black shadow-[0_6px_18px_rgba(249,115,22,0.4)] active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <span>{isAm ? 'ገባኝ፣ አሁን ይጫወቱ' : 'Got It, Play Now'}</span>
            <ArrowRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
