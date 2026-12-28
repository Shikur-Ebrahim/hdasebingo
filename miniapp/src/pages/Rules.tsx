import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Trophy,
  Zap,
  Hand,
  Sparkles,
  Power,
  Megaphone,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useGameStore } from '../store/gameStore';
import { t } from '../lib/translations';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface PatternCard3D {
  id: string;
  number: number;
  titleEn: string;
  titleAm: string;
  descEn: string;
  descAm: string;
  cells: Set<string>;
  accentFrom: string;
  accentTo: string;
  tileBg: string;
  tileEdge: string;
  badgeClass: string;
  glowColor: string;
}

const BINGO_HEADER_COLORS = ['#3b82f6', '#8b5cf6', '#ec4899', '#10b981', '#f59e0b'];
const BINGO_LETTERS = ['B', 'I', 'N', 'G', 'O'];

const SIX_PATTERNS_3D: PatternCard3D[] = [
  {
    id: 'row_0',
    number: 1,
    titleEn: 'Horizontal Row 1',
    titleAm: 'አግድም መስመር 1',
    descEn: 'Top row (left to right)',
    descAm: '1ኛው ረድፍ (ከግራ ወደ ቀኝ)',
    cells: new Set(['0-0', '0-1', '0-2', '0-3', '0-4']),
    accentFrom: 'from-sky-500',
    accentTo: 'to-blue-600',
    tileBg: 'linear-gradient(145deg, #38bdf8 0%, #2563eb 100%)',
    tileEdge: '#1d4ed8',
    badgeClass: 'bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30',
    glowColor: 'rgba(14,165,233,0.45)',
  },
  {
    id: 'row_1',
    number: 2,
    titleEn: 'Horizontal Row 2',
    titleAm: 'አግድም መስመር 2',
    descEn: 'Row 2 (left to right)',
    descAm: '2ኛው ረድፍ (ከግራ ወደ ቀኝ)',
    cells: new Set(['1-0', '1-1', '1-2', '1-3', '1-4']),
    accentFrom: 'from-sky-500',
    accentTo: 'to-blue-600',
    tileBg: 'linear-gradient(145deg, #38bdf8 0%, #2563eb 100%)',
    tileEdge: '#1d4ed8',
    badgeClass: 'bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30',
    glowColor: 'rgba(14,165,233,0.45)',
  },
  {
    id: 'row_2',
    number: 3,
    titleEn: 'Middle Horizontal',
    titleAm: 'መሃል አግድም መስመር',
    descEn: 'Row 3 (left to right)',
    descAm: '3ኛው ረድፍ (ከግራ ወደ ቀኝ)',
    cells: new Set(['2-0', '2-1', '2-2', '2-3', '2-4']),
    accentFrom: 'from-sky-500',
    accentTo: 'to-blue-600',
    tileBg: 'linear-gradient(145deg, #38bdf8 0%, #2563eb 100%)',
    tileEdge: '#1d4ed8',
    badgeClass: 'bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30',
    glowColor: 'rgba(14,165,233,0.45)',
  },
  {
    id: 'row_3',
    number: 4,
    titleEn: 'Horizontal Row 4',
    titleAm: 'አግድም መስመር 4',
    descEn: 'Row 4 (left to right)',
    descAm: '4ኛው ረድፍ (ከግራ ወደ ቀኝ)',
    cells: new Set(['3-0', '3-1', '3-2', '3-3', '3-4']),
    accentFrom: 'from-sky-500',
    accentTo: 'to-blue-600',
    tileBg: 'linear-gradient(145deg, #38bdf8 0%, #2563eb 100%)',
    tileEdge: '#1d4ed8',
    badgeClass: 'bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30',
    glowColor: 'rgba(14,165,233,0.45)',
  },
  {
    id: 'row_4',
    number: 5,
    titleEn: 'Horizontal Row 5',
    titleAm: 'አግድም መስመር 5',
    descEn: 'Bottom row (left to right)',
    descAm: '5ኛው ረድፍ (ከግራ ወደ ቀኝ)',
    cells: new Set(['4-0', '4-1', '4-2', '4-3', '4-4']),
    accentFrom: 'from-sky-500',
    accentTo: 'to-blue-600',
    tileBg: 'linear-gradient(145deg, #38bdf8 0%, #2563eb 100%)',
    tileEdge: '#1d4ed8',
    badgeClass: 'bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30',
    glowColor: 'rgba(14,165,233,0.45)',
  },
  {
    id: 'col_0',
    number: 6,
    titleEn: 'Vertical Column B',
    titleAm: 'ቀጥተኛ መስመር B',
    descEn: 'Column B (top to bottom)',
    descAm: 'የ B አምድ (ከላይ ወደ ታች)',
    cells: new Set(['0-0', '1-0', '2-0', '3-0', '4-0']),
    accentFrom: 'from-emerald-500',
    accentTo: 'to-teal-600',
    tileBg: 'linear-gradient(145deg, #34d399 0%, #059669 100%)',
    tileEdge: '#047857',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
    glowColor: 'rgba(16,185,129,0.45)',
  },
  {
    id: 'col_1',
    number: 7,
    titleEn: 'Vertical Column I',
    titleAm: 'ቀጥተኛ መስመር I',
    descEn: 'Column I (top to bottom)',
    descAm: 'የ I አምድ (ከላይ ወደ ታች)',
    cells: new Set(['0-1', '1-1', '2-1', '3-1', '4-1']),
    accentFrom: 'from-emerald-500',
    accentTo: 'to-teal-600',
    tileBg: 'linear-gradient(145deg, #34d399 0%, #059669 100%)',
    tileEdge: '#047857',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
    glowColor: 'rgba(16,185,129,0.45)',
  },
  {
    id: 'col_2',
    number: 8,
    titleEn: 'Middle Vertical (N)',
    titleAm: 'መሃል ቀጥተኛ መስመር',
    descEn: 'Column N (top to bottom)',
    descAm: 'የ N አምድ (ከላይ ወደ ታች)',
    cells: new Set(['0-2', '1-2', '2-2', '3-2', '4-2']),
    accentFrom: 'from-emerald-500',
    accentTo: 'to-teal-600',
    tileBg: 'linear-gradient(145deg, #34d399 0%, #059669 100%)',
    tileEdge: '#047857',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
    glowColor: 'rgba(16,185,129,0.45)',
  },
  {
    id: 'col_3',
    number: 9,
    titleEn: 'Vertical Column G',
    titleAm: 'ቀጥተኛ መስመር G',
    descEn: 'Column G (top to bottom)',
    descAm: 'የ G አምድ (ከላይ ወደ ታች)',
    cells: new Set(['0-3', '1-3', '2-3', '3-3', '4-3']),
    accentFrom: 'from-emerald-500',
    accentTo: 'to-teal-600',
    tileBg: 'linear-gradient(145deg, #34d399 0%, #059669 100%)',
    tileEdge: '#047857',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
    glowColor: 'rgba(16,185,129,0.45)',
  },
  {
    id: 'col_4',
    number: 10,
    titleEn: 'Vertical Column O',
    titleAm: 'ቀጥተኛ መስመር O',
    descEn: 'Column O (top to bottom)',
    descAm: 'የ O አምድ (ከላይ ወደ ታች)',
    cells: new Set(['0-4', '1-4', '2-4', '3-4', '4-4']),
    accentFrom: 'from-emerald-500',
    accentTo: 'to-teal-600',
    tileBg: 'linear-gradient(145deg, #34d399 0%, #059669 100%)',
    tileEdge: '#047857',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
    glowColor: 'rgba(16,185,129,0.45)',
  },
  {
    id: 'diag_anti',
    number: 11,
    titleEn: 'Diagonal ↙',
    titleAm: 'ሰያፍ መስመር ↙',
    descEn: 'Top-right to bottom-left',
    descAm: 'ከቀኝ ላይ ወደ ግራ ታች',
    cells: new Set(['0-4', '1-3', '2-2', '3-1', '4-0']),
    accentFrom: 'from-violet-500',
    accentTo: 'to-purple-600',
    tileBg: 'linear-gradient(145deg, #a78bfa 0%, #7c3aed 100%)',
    tileEdge: '#5b21b6',
    badgeClass: 'bg-violet-100 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-500/30',
    glowColor: 'rgba(139,92,246,0.45)',
  },
  {
    id: 'diag_main',
    number: 12,
    titleEn: 'Diagonal ↘',
    titleAm: 'ሰያፍ መስመር ↘',
    descEn: 'Top-left to bottom-right',
    descAm: 'ከግራ ላይ ወደ ቀኝ ታች',
    cells: new Set(['0-0', '1-1', '2-2', '3-3', '4-4']),
    accentFrom: 'from-amber-500',
    accentTo: 'to-orange-600',
    tileBg: 'linear-gradient(145deg, #fbbf24 0%, #ea580c 100%)',
    tileEdge: '#c2410c',
    badgeClass: 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30',
    glowColor: 'rgba(245,158,11,0.48)',
  },
  {
    id: 'outer_corners',
    number: 13,
    titleEn: '4 Outer Corners',
    titleAm: '4 የውጭ ማዕዘኖች',
    descEn: 'All 4 edge corners',
    descAm: '4ቱ የውጭ ጫፍ ማዕዘኖች',
    cells: new Set(['0-0', '0-4', '4-0', '4-4']),
    accentFrom: 'from-rose-500',
    accentTo: 'to-pink-600',
    tileBg: 'linear-gradient(145deg, #fb7185 0%, #e11d48 100%)',
    tileEdge: '#9f1239',
    badgeClass: 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30',
    glowColor: 'rgba(244,63,94,0.45)',
  },
  {
    id: 'inner_corners',
    number: 14,
    titleEn: '4 Center Corners',
    titleAm: '4 የውስጥ ማዕዘኖች',
    descEn: 'Inner 4 corner frame',
    descAm: '4ቱ የመሃል/ውስጥ ማዕዘኖች',
    cells: new Set(['1-1', '1-3', '3-1', '3-3']),
    accentFrom: 'from-cyan-500',
    accentTo: 'to-indigo-600',
    tileBg: 'linear-gradient(145deg, #22d3ee 0%, #4f46e5 100%)',
    tileEdge: '#3730a3',
    badgeClass: 'bg-cyan-100 dark:bg-cyan-950/70 text-cyan-800 dark:text-cyan-300 border-cyan-200 dark:border-cyan-500/30',
    glowColor: 'rgba(6,182,212,0.45)',
  },
];

export default function Rules() {
  const navigate = useNavigate();
  const { language } = useGameStore();
  const isAm = language === 'am';

  const [previewManualOn, setPreviewManualOn] = useState(false);
  const [activePatternId, setActivePatternId] = useState<string | null>(null);
  const [announcementImages, setAnnouncementImages] = useState<Array<{ id: string; image_url: string }>>([]);
  const [zoomImageUrl, setZoomImageUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/broadcast/home-popup`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        const rawList = Array.isArray(data?.popups)
          ? data.popups
          : data?.popup?.image_url
          ? [data.popup]
          : [];
        setAnnouncementImages(
          rawList
            .filter((p: any) => p && typeof p.image_url === 'string' && p.image_url.trim())
            .map((p: any) => ({ id: String(p.id), image_url: String(p.image_url).trim() }))
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070b14] pb-24 text-slate-800 dark:text-slate-100 transition-colors">
      {/* Sticky Header */}
      <div className="bg-white/95 dark:bg-[#0b1020]/95 backdrop-blur-md sticky top-0 z-20 px-4 pt-4 pb-3 border-b border-slate-100 dark:border-slate-800/80 shadow-xs transition-colors">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-[#12192c] hover:bg-slate-200 dark:hover:bg-[#19233d] border border-transparent dark:border-slate-700/80 flex items-center justify-center active:scale-90 transition-all shrink-0"
          >
            <ArrowLeft size={18} className="text-slate-600 dark:text-slate-200" />
          </button>
          <div className="min-w-0">
            <h1 className="text-lg font-black text-slate-900 dark:text-white leading-tight flex items-center gap-1.5">
              <span>{t[language].rules.title}</span>
              <Sparkles size={15} className="text-amber-500" />
            </h1>
            <p className="text-[11px] font-semibold text-slate-400 truncate">
              {isAm ? 'ማንዋል/አውቶ እና 14ቱ የቢንጎ ማሸነፊያ ህጎች' : 'Manual ON/OFF & All 14 Official 3D Winning Patterns'}
            </p>
          </div>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-3.5 pt-4 space-y-5">
        {/* ═══ TOP SECTION: MANUAL ON & OFF ═══ */}
        <div
          className="relative overflow-hidden rounded-3xl p-4 border border-amber-300/60 dark:border-amber-500/30 shadow-[0_14px_30px_-8px_rgba(245,158,11,0.28)]"
          style={{
            background:
              'linear-gradient(145deg, rgba(255,251,235,1) 0%, rgba(254,243,199,0.92) 48%, rgba(255,255,255,1) 100%)',
          }}
        >
          <div className="absolute inset-0 hidden dark:block bg-gradient-to-br from-[#0f172a] via-[#131d36] to-[#090e1c]" />
          <div className="absolute -top-8 -right-8 w-32 h-32 rounded-full bg-amber-400/20 dark:bg-amber-500/15 blur-2xl pointer-events-none" />

          <div className="relative z-10 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-amber-400 to-orange-600 text-white flex items-center justify-center shadow-[0_4px_12px_rgba(245,158,11,0.4)] shrink-0">
                  <Hand size={19} />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-black text-slate-900 dark:text-white leading-tight">
                    {isAm ? 'አውቶ እና ማንዋል' : 'Auto & Manual Mode'}
                  </h2>
                  <p className="text-[10px] font-bold text-amber-700 dark:text-amber-300 truncate">
                    {isAm ? 'ነባሪው አውቶ ነው — በጨዋታ ጊዜ መቀየር ይችላሉ' : 'Default is Auto — switch anytime in game'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setPreviewManualOn(prev => !prev)}
                className={`relative px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 border transition-all active:scale-95 shrink-0 shadow-md cursor-pointer ${
                  !previewManualOn
                    ? 'bg-gradient-to-r from-indigo-500 to-violet-600 text-white border-indigo-300/60 shadow-indigo-500/30'
                    : 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white border-emerald-300/60 shadow-emerald-500/30'
                }`}
              >
                <Power size={12} />
                <span>{previewManualOn ? (isAm ? 'ማንዋል' : 'MANUAL') : (isAm ? 'አውቶ' : 'AUTO')}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setPreviewManualOn(false)}
                className={`text-left rounded-2xl p-3 border transition-all cursor-pointer ${
                  !previewManualOn
                    ? 'bg-white dark:bg-[#0b1224] border-indigo-400 shadow-[0_6px_16px_rgba(99,102,241,0.22)] -translate-y-0.5'
                    : 'bg-white/70 dark:bg-[#0b1224]/60 border-slate-200/80 dark:border-slate-700/60 opacity-80'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[9.5px] font-black px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300">
                    {isAm ? 'አውቶ (ነባሪ)' : 'AUTO (DEFAULT)'}
                  </span>
                  <Zap size={13} className="text-indigo-500" />
                </div>
                <p className="text-[10.5px] font-bold text-slate-700 dark:text-slate-200 leading-snug mt-1">
                  {isAm
                    ? 'ስርዓቱ የተጠሩ ቁጥሮችን በራስ-ሰር ይመርጣል እና ቢንጎ ሲሆን በራስ-ሰር ያሳውቃል!'
                    : 'The game automatically marks called numbers and claims Bingo the instant you win!'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setPreviewManualOn(true)}
                className={`text-left rounded-2xl p-3 border transition-all cursor-pointer ${
                  previewManualOn
                    ? 'bg-white dark:bg-[#0b1224] border-emerald-400 shadow-[0_6px_16px_rgba(16,185,129,0.22)] -translate-y-0.5'
                    : 'bg-white/70 dark:bg-[#0b1224]/60 border-slate-200/80 dark:border-slate-700/60 opacity-80'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[9.5px] font-black px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300">
                    {isAm ? 'ማንዋል' : 'MANUAL'}
                  </span>
                  <Hand size={13} className="text-emerald-500" />
                </div>
                <p className="text-[10.5px] font-bold text-slate-700 dark:text-slate-200 leading-snug mt-1">
                  {isAm
                    ? 'የተጠሩ ቁጥሮችን በራስዎ ካርቴላ ላይ ይጫኑ። ከ14ቱ ህግ አንዱ ሲሞላ BINGO የሚለውን ይጫኑ!'
                    : 'Tap called numbers yourself on your cartela. Press BINGO when you finish any of the 14 rules!'}
                </p>
              </button>
            </div>
          </div>
        </div>

        {/* ═══ ACTIVE ANNOUNCEMENT IMAGES (permanent until deleted in Admin Broadcast) ═══ */}
        {announcementImages.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-0.5">
              <h2 className="text-sm font-black text-slate-900 dark:text-white tracking-wide flex items-center gap-1.5">
                <Megaphone size={15} className="text-orange-500" />
                <span>{isAm ? 'ማስታወቂያዎች' : 'Announcements'}</span>
              </h2>
              <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-orange-100 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border border-orange-200 dark:border-orange-500/30">
                {announcementImages.length}
              </span>
            </div>
            <div className={`grid gap-2.5 ${announcementImages.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
              {announcementImages.map((img) => (
                <button
                  key={img.id}
                  type="button"
                  onClick={() => setZoomImageUrl(img.image_url)}
                  className="group relative overflow-hidden rounded-2xl bg-slate-900/5 dark:bg-slate-900 shadow-[0_10px_24px_-8px_rgba(15,23,42,0.28)] active:scale-[0.98] transition-all cursor-pointer"
                >
                  <img
                    src={img.image_url}
                    alt="Announcement"
                    className={`w-full object-cover ${announcementImages.length === 1 ? 'max-h-[380px] object-contain bg-black/5 dark:bg-black/40' : 'aspect-[4/5]'}`}
                  />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ═══ 14 OFFICIAL 3D BINGO WINNING PATTERNS (2 SIDE-BY-SIDE) ═══ */}
        <div className="space-y-3">
          <div className="flex items-center justify-between px-0.5">
            <div>
              <h2 className="text-sm font-black text-slate-900 dark:text-white tracking-wide flex items-center gap-1.5">
                <Trophy size={15} className="text-amber-500" />
                <span>{isAm ? '14ቱ የቢንጎ ማሸነፊያ ህጎች' : '14 Official Winning Patterns'}</span>
              </h2>
              <p className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                {isAm
                  ? 'ማንኛውም አግድም፣ ቀጥተኛ፣ ሰያፍ መስመር ወይም ማዕዘኖች ያሸንፋሉ'
                  : 'Any horizontal, vertical, diagonal line or corners win'}
              </p>
            </div>
            <span className="text-[10px] font-black px-2.5 py-1 rounded-full bg-gradient-to-r from-amber-400 to-orange-500 text-white shadow-sm shrink-0">
              14 RULES
            </span>
          </div>

          {/* 2-Column Side-by-Side 3D Grid */}
          <div className="grid grid-cols-2 gap-3">
            {SIX_PATTERNS_3D.map((pat) => {
              const isSelected = activePatternId === pat.id;
              return (
                <button
                  key={pat.id}
                  type="button"
                  onClick={() => setActivePatternId(isSelected ? null : pat.id)}
                  className={`group relative rounded-3xl px-3 pt-1.5 pb-3 text-left transition-all duration-300 border cursor-pointer overflow-hidden ${
                    isSelected
                      ? 'bg-white dark:bg-[#0f172a] border-amber-400 dark:border-amber-400/70 -translate-y-1 shadow-[0_14px_28px_-8px_rgba(245,158,11,0.35)]'
                      : 'bg-white dark:bg-[#0c1222] border-slate-200/80 dark:border-slate-800/90 shadow-[0_8px_20px_-6px_rgba(15,23,42,0.12)] dark:shadow-[0_10px_24px_-6px_rgba(0,0,0,0.55)] hover:-translate-y-0.5'
                  }`}
                >
                  <div
                    className="absolute -top-8 -right-8 w-24 h-24 rounded-full blur-2xl opacity-30 pointer-events-none transition-opacity group-hover:opacity-50"
                    style={{ background: pat.glowColor }}
                  />

                  {/* 3D Tilted Bingo Mini-Board */}
                  <div
                    className="relative z-10 flex items-center justify-center pt-1 pb-2.5"
                    style={{ perspective: '620px' }}
                  >
                    <div
                      className="w-full max-w-[132px] rounded-xl p-[3px] transition-transform duration-300"
                      style={{
                        transform: isSelected
                          ? 'rotateX(2deg) rotateY(0deg) scale(1.04)'
                          : 'rotateX(16deg) rotateY(-5deg)',
                        transformStyle: 'preserve-3d',
                        background: 'linear-gradient(160deg, #1e293b 0%, #0f172a 100%)',
                        boxShadow: `0 10px 0 -2px rgba(15,23,42,0.45), 0 14px 20px -4px ${pat.glowColor}`,
                      }}
                    >
                      <div className="grid grid-cols-5 gap-[2px] mb-[2px]">
                        {BINGO_LETTERS.map((letter, idx) => (
                          <div
                            key={letter}
                            className="h-3.5 rounded-[3px] flex items-center justify-center text-[7px] font-black text-white shadow-inner"
                            style={{ background: BINGO_HEADER_COLORS[idx] }}
                          >
                            {letter}
                          </div>
                        ))}
                      </div>

                      <div className="grid grid-cols-5 gap-[2px]">
                        {Array.from({ length: 5 }).flatMap((_, r) =>
                          Array.from({ length: 5 }).map((_, c) => {
                            const key = `${r}-${c}`;
                            const isCenter = r === 2 && c === 2;
                            const isWinCell = pat.cells.has(key);

                            return (
                              <div
                                key={key}
                                className="aspect-square rounded-[4px] flex items-center justify-center relative transition-transform duration-300"
                                style={
                                  isWinCell
                                    ? {
                                        background: pat.tileBg,
                                        boxShadow: `0 2.5px 0 ${pat.tileEdge}, 0 0 8px ${pat.glowColor}, inset 0 1px 1px rgba(255,255,255,0.55)`,
                                        transform: isSelected ? 'translateZ(8px) scale(1.06)' : 'translateZ(4px)',
                                      }
                                    : isCenter
                                    ? {
                                        background: 'linear-gradient(145deg, #fde047 0%, #f59e0b 100%)',
                                        boxShadow: '0 2px 0 #b45309, inset 0 1px 1px rgba(255,255,255,0.6)',
                                      }
                                    : {
                                        background: 'linear-gradient(145deg, #334155 0%, #1e293b 100%)',
                                        boxShadow: '0 1.5px 0 #0f172a',
                                      }
                                }
                              >
                                {isCenter ? (
                                  <span className="text-[7px] font-black text-white drop-shadow-xs leading-none">
                                    ★
                                  </span>
                                ) : isWinCell ? (
                                  <span className="w-1.5 h-1.5 rounded-full bg-white shadow-[0_0_4px_#fff]" />
                                ) : (
                                  <span className="w-1 h-1 rounded-full bg-slate-500/60" />
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="relative z-10 text-center space-y-0.5 pt-0.5">
                    <p className="text-[11px] font-black text-slate-900 dark:text-white leading-tight flex items-center justify-center gap-1 min-w-0">
                      <span className={`text-[9px] font-black px-1.5 py-0.2 rounded-full border shrink-0 ${pat.badgeClass}`}>
                        #{pat.number}
                      </span>
                      <span className="truncate">{isAm ? pat.titleAm : pat.titleEn}</span>
                    </p>
                    <p className="text-[9.5px] font-semibold text-slate-500 dark:text-slate-400 leading-tight truncate">
                      {isAm ? pat.descAm : pat.descEn}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Fullscreen Image Lightbox */}
      {zoomImageUrl && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm animate-in fade-in duration-150"
          onClick={() => setZoomImageUrl(null)}
        >
          <div className="relative max-w-[94vw] max-h-[86vh] flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setZoomImageUrl(null)}
              aria-label="Close"
              className="absolute top-2.5 right-2.5 z-10 w-8 h-8 rounded-full bg-black/65 hover:bg-black/85 text-white flex items-center justify-center shadow-lg active:scale-90 transition-all cursor-pointer"
            >
              <X size={18} className="stroke-[2.5]" />
            </button>
            <img
              src={zoomImageUrl}
              alt="Announcement"
              onClick={() => setZoomImageUrl(null)}
              className="block max-w-full max-h-[78vh] w-auto h-auto object-contain rounded-2xl shadow-2xl cursor-pointer"
            />
          </div>
        </div>
      )}
    </div>
  );
}
