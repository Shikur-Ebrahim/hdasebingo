import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Bell,
  RefreshCw,
  Loader2,
  Clock,
  Smartphone,
  Download,
  X,
  Sparkles,
  Megaphone,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { useGameStore } from '../store/gameStore';

const API_URL = import.meta.env.VITE_API_URL || '/api';
export const NEWS_SEEN_IDS_KEY = 'hdase_news_seen_ids';

export interface NewsMediaItem {
  url: string;
  type: 'image' | 'video' | 'file';
  name?: string | null;
}

export interface NewsPost {
  id: string;
  title: string;
  body: string;
  media_url: string | null;
  media_type: 'image' | 'video' | 'file' | null;
  media_items: NewsMediaItem[];
  send_to: string;
  sent_at: string;
  created_at: string;
}

export function getSeenNewsIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(NEWS_SEEN_IDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

export function markNewsIdsSeen(ids: string[]) {
  if (typeof window === 'undefined' || ids.length === 0) return;
  try {
    const existing = getSeenNewsIds();
    for (const id of ids) existing.add(String(id));
    // Keep last 200 IDs so localStorage stays tiny
    const arr = Array.from(existing).slice(-200);
    localStorage.setItem(NEWS_SEEN_IDS_KEY, JSON.stringify(arr));
    window.dispatchEvent(new CustomEvent('hdase_news_read'));
  } catch {}
}

function formatRelativeTime(iso: string, isAm: boolean): string {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return isAm ? 'አሁን' : 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return isAm ? `ከ${diffMin} ደቂቃ በፊት` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return isAm ? `ከ${diffHr} ሰዓት በፊት` : `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return isAm ? `ከ${diffDay} ቀን በፊት` : `${diffDay}d ago`;
}

function formatExactDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

// Safely render *bold* and _italic_ inline tokens without dangerouslySetInnerHTML
function renderFormattedLine(line: string, lineIdx: number) {
  const parts = line.split(/(\*[^*]+\*|_[^_]+_)/g);
  return (
    <span key={lineIdx}>
      {parts.map((part, idx) => {
        if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
          return (
            <strong key={idx} className="font-black text-slate-900 dark:text-white">
              {part.slice(1, -1)}
            </strong>
          );
        }
        if (part.startsWith('_') && part.endsWith('_') && part.length > 2) {
          return (
            <em key={idx} className="italic">
              {part.slice(1, -1)}
            </em>
          );
        }
        return <span key={idx}>{part}</span>;
      })}
    </span>
  );
}

export default function News() {
  const navigate = useNavigate();
  const { language } = useGameStore();
  const isAm = language === 'am';

  const [posts, setPosts] = useState<NewsPost[]>([]);
  const [newIds, setNewIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lightbox, setLightbox] = useState<{ urls: string[]; index: number } | null>(null);

  const fetchNews = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await fetch(`${API_URL}/broadcast/news`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed to load news');
      const list: NewsPost[] = Array.isArray(d.posts) ? d.posts : [];
      const seenBefore = getSeenNewsIds();
      const fresh = new Set<string>();
      for (const p of list) {
        if (!seenBefore.has(p.id)) fresh.add(p.id);
      }
      setNewIds(fresh);
      setPosts(list);
      // Mark all currently fetched posts as seen immediately so top bell badge clears
      if (list.length > 0) {
        markNewsIdsSeen(list.map((p) => p.id));
      }
    } catch (e: any) {
      setError(e?.message || (isAm ? 'ዜናዎችን መጫን አልተቻለም' : 'Could not load notifications'));
    } finally {
      setLoading(false);
    }
  }, [isAm]);

  useEffect(() => {
    void fetchNews();
  }, [fetchNews]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070b14] pb-24 transition-colors">
      {/* Sticky Header */}
      <div className="sticky top-0 z-20 bg-white/95 dark:bg-[#0b1020]/95 backdrop-blur-md border-b border-slate-100 dark:border-slate-800/80 px-4 py-3 flex items-center justify-between shadow-2xs">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center active:scale-95 transition-transform"
          aria-label="Back"
        >
          <ArrowLeft size={18} />
        </button>

        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-amber-400 to-orange-500 text-white flex items-center justify-center shadow-sm shadow-amber-500/30">
            <Bell size={15} strokeWidth={2.6} />
          </div>
          <div className="text-left">
            <h1 className="text-sm font-black text-slate-900 dark:text-white leading-tight">
              {isAm ? 'ዜናዎች እና ማሳወቂያዎች' : 'News & Alerts'}
            </h1>
            <p className="text-[9.5px] font-bold text-slate-400 dark:text-slate-400 leading-tight">
              {isAm ? 'የመጨረሻ 14 ቀናት መልዕክቶች' : 'Last 14 days updates'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={fetchNews}
          disabled={loading}
          className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center active:scale-95 transition-transform disabled:opacity-50"
          aria-label="Refresh"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {/* Content */}
      <div className="max-w-lg mx-auto p-3.5 space-y-3.5">
        {error && (
          <div className="rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 p-3 text-xs font-bold text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {loading && posts.length === 0 ? (
          <div className="py-24 flex flex-col items-center justify-center gap-2.5 text-slate-400">
            <Loader2 size={28} className="animate-spin text-amber-500" />
            <p className="text-xs font-bold">{isAm ? 'በመጫን ላይ...' : 'Loading updates...'}</p>
          </div>
        ) : posts.length === 0 ? (
          <div className="bg-white dark:bg-[#0f172a] rounded-3xl border border-dashed border-slate-200 dark:border-slate-800 p-10 text-center space-y-3">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-amber-500 flex items-center justify-center">
              <Megaphone size={26} />
            </div>
            <p className="text-sm font-black text-slate-800 dark:text-white">
              {isAm ? 'ምንም አዲስ ማሳወቂያ የለም' : 'No recent news yet'}
            </p>
            <p className="text-xs text-slate-400 dark:text-slate-400 leading-relaxed">
              {isAm
                ? 'አዲስ ዜና፣ ቦነስ እና ማስታወቂያዎች እዚህ ይታያሉ። ከ2 ሳምንት በላይ የቆዩ መልዕክቶች በራስ-ሰር ይጸዳሉ።'
                : 'New promos, bonuses & announcements will appear here automatically.'}
            </p>
          </div>
        ) : (
          posts.map((post) => {
            const isFresh = newIds.has(post.id);
            const items: NewsMediaItem[] =
              post.media_items && post.media_items.length > 0
                ? post.media_items
                : post.media_url
                ? [{ url: post.media_url, type: post.media_type || 'image' }]
                : [];
            const imageUrls = items.filter((m) => m.type === 'image').map((m) => m.url);
            const videoItem = items.find((m) => m.type === 'video');
            const fileItem = items.find((m) => m.type === 'file');

            return (
              <article
                key={post.id}
                className={`rounded-3xl overflow-hidden bg-white dark:bg-[#0f172a] border shadow-sm transition-all ${
                  isFresh
                    ? 'border-amber-400/80 dark:border-amber-500/60 shadow-amber-500/10 ring-1 ring-amber-400/30'
                    : 'border-slate-100 dark:border-slate-800/90'
                }`}
              >
                {/* Media: Images (single or multi-grid) */}
                {imageUrls.length === 1 && (
                  <button
                    type="button"
                    onClick={() => setLightbox({ urls: imageUrls, index: 0 })}
                    className="block w-full bg-slate-100 dark:bg-slate-900 overflow-hidden"
                  >
                    <img
                      src={imageUrls[0]}
                      alt={post.title || 'Hdase Bingo news'}
                      className="w-full max-h-72 object-cover hover:scale-[1.01] transition-transform"
                      loading="lazy"
                    />
                  </button>
                )}

                {imageUrls.length > 1 && (
                  <div className={`grid gap-1 p-1 bg-slate-100 dark:bg-slate-900 ${imageUrls.length === 2 ? 'grid-cols-2' : 'grid-cols-2'}`}>
                    {imageUrls.slice(0, 4).map((url, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setLightbox({ urls: imageUrls, index: idx })}
                        className="relative h-36 rounded-2xl overflow-hidden bg-slate-200 dark:bg-slate-800"
                      >
                        <img src={url} alt={`news-${idx + 1}`} className="w-full h-full object-cover" loading="lazy" />
                        {idx === 3 && imageUrls.length > 4 && (
                          <div className="absolute inset-0 bg-black/55 flex items-center justify-center text-white font-black text-lg">
                            +{imageUrls.length - 4}
                          </div>
                        )}
                      </button>
                    ))}
                  </div>
                )}

                {/* Media: Video */}
                {videoItem && (
                  <div className="bg-slate-950">
                    <video
                      src={videoItem.url}
                      controls
                      playsInline
                      preload="metadata"
                      className="w-full max-h-72 object-contain"
                    />
                  </div>
                )}

                {/* Media: APK Download */}
                {fileItem && (
                  <div className="p-3.5 bg-gradient-to-r from-emerald-50 to-teal-50 dark:from-emerald-950/50 dark:to-teal-950/40 border-b border-emerald-100 dark:border-emerald-900/60 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                        <Smartphone size={20} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-black text-slate-900 dark:text-white truncate">
                          {fileItem.name || 'HdaseBingo.apk'}
                        </p>
                        <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                          {isAm ? 'የአንድሮይድ ሞባይል አፕ' : 'Android Mobile App'}
                        </p>
                      </div>
                    </div>
                    <a
                      href={fileItem.url}
                      download={fileItem.name || 'HdaseBingo.apk'}
                      className="shrink-0 inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black active:scale-95 transition-all shadow-sm"
                    >
                      <Download size={13} strokeWidth={2.8} />
                      <span>{isAm ? 'ጫን' : 'Install'}</span>
                    </a>
                  </div>
                )}

                {/* Post Body */}
                <div className="p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {isFresh && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[9.5px] font-black shadow-2xs">
                          <Sparkles size={10} />
                          {isAm ? 'አዲስ' : 'NEW'}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[9.5px] font-bold">
                        <Megaphone size={10} className="text-amber-500" />
                        {isAm ? 'ህዳሴ ቢንጎ' : 'Hdase Bingo'}
                      </span>
                    </div>
                    <span
                      className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400 shrink-0"
                      title={formatExactDate(post.sent_at)}
                    >
                      <Clock size={10} />
                      {formatRelativeTime(post.sent_at, isAm)}
                    </span>
                  </div>

                  {post.title && post.title.trim() && (
                    <h2 className="text-[15px] font-black text-slate-900 dark:text-white leading-snug">
                      {post.title.trim()}
                    </h2>
                  )}

                  {post.body && post.body.trim() && (
                    <div className="text-[12.5px] leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-line break-words">
                      {post.body
                        .split('\n')
                        .map((line, i) => (
                          <div key={i}>{renderFormattedLine(line, i)}</div>
                        ))}
                    </div>
                  )}

                  <div className="pt-1 flex items-center justify-between border-t border-slate-100 dark:border-slate-800/80 text-[10px] font-semibold text-slate-400">
                    <span>{formatExactDate(post.sent_at)}</span>
                    <span>{isAm ? 'ለ 14 ቀን ይቆያል' : 'Kept for 14 days'}</span>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>

      {/* Fullscreen Image Lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-[100] bg-black/95 flex items-center justify-center p-3"
          onClick={() => setLightbox(null)}
        >
          <button
            type="button"
            onClick={() => setLightbox(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center active:scale-90"
            aria-label="Close"
          >
            <X size={20} />
          </button>

          {lightbox.urls.length > 1 && lightbox.index > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLightbox({ ...lightbox, index: lightbox.index - 1 });
              }}
              className="absolute left-3 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center active:scale-90"
              aria-label="Previous"
            >
              <ChevronLeft size={22} />
            </button>
          )}

          <img
            src={lightbox.urls[lightbox.index]}
            alt="Full view"
            className="max-w-full max-h-[85vh] object-contain rounded-xl"
            onClick={(e) => e.stopPropagation()}
          />

          {lightbox.urls.length > 1 && lightbox.index < lightbox.urls.length - 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLightbox({ ...lightbox, index: lightbox.index + 1 });
              }}
              className="absolute right-3 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center active:scale-90"
              aria-label="Next"
            >
              <ChevronRight size={22} />
            </button>
          )}

          {lightbox.urls.length > 1 && (
            <span className="absolute bottom-5 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-white/15 text-white text-xs font-bold">
              {lightbox.index + 1} / {lightbox.urls.length}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
