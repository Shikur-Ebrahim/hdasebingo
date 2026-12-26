import { X, Trophy, Sparkles } from 'lucide-react';

interface RulesPopupModalProps {
  isOpen: boolean;
  language: 'en' | 'am';
  onClose: () => void;
}

const BINGO_HEADER_COLORS = ['#3b82f6', '#8b5cf6', '#ec4899', '#10b981', '#f59e0b'];
const BINGO_LETTERS = ['B', 'I', 'N', 'G', 'O'];

const SIX_PATTERNS = [
  {
    id: 'row_0',
    number: 1,
    titleEn: 'Horizontal Row 1',
    titleAm: 'አግድም መስመር 1',
    cells: new Set(['0-0', '0-1', '0-2', '0-3', '0-4']),
    tileBg: 'linear-gradient(145deg, #38bdf8 0%, #2563eb 100%)',
    tileEdge: '#1d4ed8',
    badgeClass: 'bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30',
    glowColor: 'rgba(14,165,233,0.42)',
  },
  {
    id: 'row_1',
    number: 2,
    titleEn: 'Horizontal Row 2',
    titleAm: 'አግድም መስመር 2',
    cells: new Set(['1-0', '1-1', '1-2', '1-3', '1-4']),
    tileBg: 'linear-gradient(145deg, #38bdf8 0%, #2563eb 100%)',
    tileEdge: '#1d4ed8',
    badgeClass: 'bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30',
    glowColor: 'rgba(14,165,233,0.42)',
  },
  {
    id: 'row_2',
    number: 3,
    titleEn: 'Middle Horizontal',
    titleAm: 'መሃል አግድም መስመር',
    cells: new Set(['2-0', '2-1', '2-2', '2-3', '2-4']),
    tileBg: 'linear-gradient(145deg, #38bdf8 0%, #2563eb 100%)',
    tileEdge: '#1d4ed8',
    badgeClass: 'bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30',
    glowColor: 'rgba(14,165,233,0.42)',
  },
  {
    id: 'row_3',
    number: 4,
    titleEn: 'Horizontal Row 4',
    titleAm: 'አግድም መስመር 4',
    cells: new Set(['3-0', '3-1', '3-2', '3-3', '3-4']),
    tileBg: 'linear-gradient(145deg, #38bdf8 0%, #2563eb 100%)',
    tileEdge: '#1d4ed8',
    badgeClass: 'bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30',
    glowColor: 'rgba(14,165,233,0.42)',
  },
  {
    id: 'row_4',
    number: 5,
    titleEn: 'Horizontal Row 5',
    titleAm: 'አግድም መስመር 5',
    cells: new Set(['4-0', '4-1', '4-2', '4-3', '4-4']),
    tileBg: 'linear-gradient(145deg, #38bdf8 0%, #2563eb 100%)',
    tileEdge: '#1d4ed8',
    badgeClass: 'bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30',
    glowColor: 'rgba(14,165,233,0.42)',
  },
  {
    id: 'col_0',
    number: 6,
    titleEn: 'Vertical Column B',
    titleAm: 'ቀጥተኛ መስመር B',
    cells: new Set(['0-0', '1-0', '2-0', '3-0', '4-0']),
    tileBg: 'linear-gradient(145deg, #34d399 0%, #059669 100%)',
    tileEdge: '#047857',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
    glowColor: 'rgba(16,185,129,0.42)',
  },
  {
    id: 'col_1',
    number: 7,
    titleEn: 'Vertical Column I',
    titleAm: 'ቀጥተኛ መስመር I',
    cells: new Set(['0-1', '1-1', '2-1', '3-1', '4-1']),
    tileBg: 'linear-gradient(145deg, #34d399 0%, #059669 100%)',
    tileEdge: '#047857',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
    glowColor: 'rgba(16,185,129,0.42)',
  },
  {
    id: 'col_2',
    number: 8,
    titleEn: 'Middle Vertical (N)',
    titleAm: 'መሃል ቀጥተኛ መስመር',
    cells: new Set(['0-2', '1-2', '2-2', '3-2', '4-2']),
    tileBg: 'linear-gradient(145deg, #34d399 0%, #059669 100%)',
    tileEdge: '#047857',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
    glowColor: 'rgba(16,185,129,0.42)',
  },
  {
    id: 'col_3',
    number: 9,
    titleEn: 'Vertical Column G',
    titleAm: 'ቀጥተኛ መስመር G',
    cells: new Set(['0-3', '1-3', '2-3', '3-3', '4-3']),
    tileBg: 'linear-gradient(145deg, #34d399 0%, #059669 100%)',
    tileEdge: '#047857',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
    glowColor: 'rgba(16,185,129,0.42)',
  },
  {
    id: 'col_4',
    number: 10,
    titleEn: 'Vertical Column O',
    titleAm: 'ቀጥተኛ መስመር O',
    cells: new Set(['0-4', '1-4', '2-4', '3-4', '4-4']),
    tileBg: 'linear-gradient(145deg, #34d399 0%, #059669 100%)',
    tileEdge: '#047857',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
    glowColor: 'rgba(16,185,129,0.42)',
  },
  {
    id: 'diag_anti',
    number: 11,
    titleEn: 'Diagonal ↙',
    titleAm: 'ሰያፍ መስመር ↙',
    cells: new Set(['0-4', '1-3', '2-2', '3-1', '4-0']),
    tileBg: 'linear-gradient(145deg, #a78bfa 0%, #7c3aed 100%)',
    tileEdge: '#5b21b6',
    badgeClass: 'bg-violet-100 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-500/30',
    glowColor: 'rgba(139,92,246,0.42)',
  },
  {
    id: 'diag_main',
    number: 12,
    titleEn: 'Diagonal ↘',
    titleAm: 'ሰያፍ መስመር ↘',
    cells: new Set(['0-0', '1-1', '2-2', '3-3', '4-4']),
    tileBg: 'linear-gradient(145deg, #fbbf24 0%, #ea580c 100%)',
    tileEdge: '#c2410c',
    badgeClass: 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30',
    glowColor: 'rgba(245,158,11,0.45)',
  },
  {
    id: 'outer_corners',
    number: 13,
    titleEn: '4 Outer Corners',
    titleAm: '4 የውጭ ማዕዘኖች',
    cells: new Set(['0-0', '0-4', '4-0', '4-4']),
    tileBg: 'linear-gradient(145deg, #fb7185 0%, #e11d48 100%)',
    tileEdge: '#9f1239',
    badgeClass: 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30',
    glowColor: 'rgba(244,63,94,0.42)',
  },
  {
    id: 'inner_corners',
    number: 14,
    titleEn: '4 Center Corners',
    titleAm: '4 የውስጥ ማዕዘኖች',
    cells: new Set(['1-1', '1-3', '3-1', '3-3']),
    tileBg: 'linear-gradient(145deg, #22d3ee 0%, #4f46e5 100%)',
    tileEdge: '#3730a3',
    badgeClass: 'bg-cyan-100 dark:bg-cyan-950/70 text-cyan-800 dark:text-cyan-300 border-cyan-200 dark:border-cyan-500/30',
    glowColor: 'rgba(6,182,212,0.42)',
  },
];

export default function RulesPopupModal({ isOpen, language, onClose }: RulesPopupModalProps) {
  if (!isOpen) return null;

  const isAm = language === 'am';

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center p-3 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm max-h-[88vh] bg-white dark:bg-[#0b1020] rounded-3xl shadow-2xl border border-amber-200/80 dark:border-amber-500/30 flex flex-col overflow-hidden transition-all duration-300"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top gradient bar */}
        <div className="h-1.5 bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500 shrink-0" />

        {/* Header with Cancel X */}
        <div className="px-4 py-2.5 flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800/80 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 text-white flex items-center justify-center shadow-md shrink-0">
              <Trophy size={16} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-black text-slate-900 dark:text-white leading-tight flex items-center gap-1 truncate">
                <span>{isAm ? '14ቱ የቢንጎ ህጎች' : '14 Winning Patterns'}</span>
                <Sparkles size={13} className="text-amber-500 shrink-0" />
              </h2>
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

        {/* Strictly the 6 3D Pattern Boards (2 Side-by-Side) */}
        <div className="p-3 overflow-y-auto flex-1 min-h-0">
          <div className="grid grid-cols-2 gap-2.5">
            {SIX_PATTERNS.map((pat) => (
              <div
                key={pat.id}
                className="relative rounded-2xl px-2.5 pt-1.5 pb-2 bg-slate-50/80 dark:bg-[#0f172a] border border-slate-200/80 dark:border-slate-800 overflow-hidden"
              >
                <div
                  className="flex items-center justify-center pt-0.5 pb-2"
                  style={{ perspective: '520px' }}
                >
                  <div
                    className="w-full max-w-[106px] rounded-lg p-[2px]"
                    style={{
                      transform: 'rotateX(14deg) rotateY(-4deg)',
                      transformStyle: 'preserve-3d',
                      background: 'linear-gradient(160deg, #1e293b 0%, #0f172a 100%)',
                      boxShadow: `0 7px 0 -2px rgba(15,23,42,0.4), 0 10px 14px -4px ${pat.glowColor}`,
                    }}
                  >
                    <div className="grid grid-cols-5 gap-[1.5px] mb-[1.5px]">
                      {BINGO_LETTERS.map((letter, idx) => (
                        <div
                          key={letter}
                          className="h-2.5 rounded-[2px] flex items-center justify-center text-[6px] font-black text-white"
                          style={{ background: BINGO_HEADER_COLORS[idx] }}
                        >
                          {letter}
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-5 gap-[1.5px]">
                      {Array.from({ length: 5 }).flatMap((_, r) =>
                        Array.from({ length: 5 }).map((_, c) => {
                          const key = `${r}-${c}`;
                          const isCenter = r === 2 && c === 2;
                          const isWinCell = pat.cells.has(key);
                          return (
                            <div
                              key={key}
                              className="aspect-square rounded-[3px] flex items-center justify-center"
                              style={
                                isWinCell
                                  ? {
                                      background: pat.tileBg,
                                      boxShadow: `0 2px 0 ${pat.tileEdge}, 0 0 6px ${pat.glowColor}, inset 0 1px 0 rgba(255,255,255,0.5)`,
                                    }
                                  : isCenter
                                  ? {
                                      background: 'linear-gradient(145deg, #fde047 0%, #f59e0b 100%)',
                                      boxShadow: '0 1.5px 0 #b45309',
                                    }
                                  : {
                                      background: 'linear-gradient(145deg, #334155 0%, #1e293b 100%)',
                                    }
                              }
                            >
                              {isCenter ? (
                                <span className="text-[5.5px] font-black text-white leading-none">★</span>
                              ) : isWinCell ? (
                                <span className="w-1 h-1 rounded-full bg-white shadow-[0_0_3px_#fff]" />
                              ) : null}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>

                <p className="text-[10px] font-black text-slate-800 dark:text-white leading-tight flex items-center justify-center gap-1 min-w-0">
                  <span className={`text-[8.5px] font-black px-1.5 rounded-full border shrink-0 ${pat.badgeClass}`}>
                    #{pat.number}
                  </span>
                  <span className="truncate">{isAm ? pat.titleAm : pat.titleEn}</span>
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Footer Cancel & Got It Buttons */}
        <div className="px-3.5 py-2.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center gap-2 shrink-0 bg-white dark:bg-[#0b1020]">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-black text-xs active:scale-95 transition-all cursor-pointer"
          >
            {isAm ? 'ዝጋ' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex-[1.5] py-2.5 rounded-xl bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500 text-white font-black text-xs shadow-md active:scale-95 transition-all cursor-pointer"
          >
            {isAm ? 'ገባኝ' : 'Got it'}
          </button>
        </div>
      </div>
    </div>
  );
}
