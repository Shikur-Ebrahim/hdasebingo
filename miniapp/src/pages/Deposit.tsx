import { useState, useEffect, useRef } from 'react';
import { ArrowLeft, ChevronRight, CheckCircle2, UploadCloud, X, Clock, AlertCircle, Copy, Check, MessageCircle, Play, ChevronLeft, Video as VideoIcon, Sparkles, Volume2, VolumeX, FileText, UserCheck, Loader2, RefreshCw } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import { useGameStore } from '../store/gameStore';
import { t } from '../lib/translations';
import { getAuthHeaders } from '../lib/api';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface SupportVideo {
  id: string;
  category: string;
  title: string;
  description: string | null;
  video_url: string;
  thumbnail_url?: string | null;
}

interface DepositMethod {
  id: string;
  type: 'cbe' | 'boa' | 'telebirr' | 'mpesa';
  name: string;
  account_number: string;
  logo_url: string;
  min_deposit: number;
  worker_telegram_id?: string | null;
  worker_name?: string | null;
}

const typeLabels: Record<string, string> = {
    cbe: 'Commercial Bank of Ethiopia',
  boa: 'Bank of Abyssinia',
  telebirr: 'Telebirr',
  mpesa: 'M-Pesa',
  cbebirr: 'CBE Birr',
  ebirr: 'E-Birr',
  awash: 'Awash Bank',
  dashen: 'Dashen Bank',
  amhara: 'Amhara Bank',
  coop: 'Cooperative Bank of Oromia',
  amole: 'Amole Wallet',
  hello_cash: 'HelloCash',
  nib: 'Nib International Bank',
  wegagen: 'Wegagen Bank',
  zemen: 'Zemen Bank',
  oromia: 'Oromia Bank',
  hibret: 'Hibret Bank',
};

const typeBadge: Record<string, string> = {
    cbe: 'bg-yellow-100 text-yellow-700',
  boa: 'bg-blue-100 text-blue-700',
  telebirr: 'bg-purple-100 text-purple-700',
  mpesa: 'bg-green-100 text-green-700',
  cbebirr: 'bg-yellow-200 text-yellow-800',
  ebirr: 'bg-orange-100 text-orange-700',
  awash: 'bg-slate-100 text-slate-700',
  dashen: 'bg-blue-200 text-blue-800',
  amhara: 'bg-teal-100 text-teal-700',
  coop: 'bg-indigo-100 text-indigo-700',
  amole: 'bg-red-100 text-red-700',
  hello_cash: 'bg-green-200 text-green-800',
  nib: 'bg-purple-200 text-purple-800',
  wegagen: 'bg-slate-200 text-slate-800',
  zemen: 'bg-orange-200 text-orange-800',
  oromia: 'bg-teal-200 text-teal-800',
  hibret: 'bg-yellow-100 text-yellow-800',
};

type Step = 'list' | 'form' | 'success' | 'pending_status';

export default function Deposit() {
  const navigate = useNavigate();
  const { language, fetchUser, refreshBalance } = useGameStore();
  const [methods, setMethods] = useState<DepositMethod[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<DepositMethod | null>(null);
  const [step, setStep] = useState<Step>('list');
  const [pendingAmount, setPendingAmount] = useState<number | null>(null);
  const [depositApproved, setDepositApproved] = useState(false);
  const [supportUsername, setSupportUsername] = useState<string | null>(null);

  // How to Deposit Video state
  const [depositVideos, setDepositVideos] = useState<SupportVideo[]>([]);
  const [isVideoModalOpen, setIsVideoModalOpen] = useState(false);
  const [activeVideoIndex, setActiveVideoIndex] = useState(0);
  const videoPlayerRef = useRef<HTMLVideoElement>(null);
  const inlineVideoRef = useRef<HTMLVideoElement>(null);
  const [showDepositPopup, setShowDepositPopup] = useState(false);
  const [isClosingDepositVideo, setIsClosingDepositVideo] = useState(false);
  const [highlightGuideBtn, setHighlightGuideBtn] = useState(false);
  const [isMuted, setIsMuted] = useState(false);

  // Form state
  const [amount, setAmount] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null);
  const [preUploadedUrl, setPreUploadedUrl] = useState<string | null>(null);
  const [uploadPhase, setUploadPhase] = useState<'idle' | 'compressing' | 'uploading' | 'ready' | 'error'>('idle');
  const [compressedKb, setCompressedKb] = useState<number | null>(null);
  const [transactionRef, setTransactionRef] = useState('');
  const [uploadStatus, setUploadStatus] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const uploadTokenRef = useRef(0);
  const activeUploadPromiseRef = useRef<Promise<string> | null>(null);

  // Priority per-user assigned worker session lock & display timer
  const [sessionDeadlineMs, setSessionDeadlineMs] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  const trackMethodOpen = (methodId?: string | null) => {
    try {
      const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
      const pwaToken = typeof window !== 'undefined'
        ? (localStorage.getItem('hdase_pwa_token') || localStorage.getItem('pwa_token'))
        : null;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (initData) headers['x-telegram-init-data'] = initData;
      if (pwaToken) {
        headers['x-pwa-token'] = pwaToken;
        headers['x-pwa-auth'] = pwaToken;
        headers['Authorization'] = `Bearer ${pwaToken}`;
      }
      fetch(`${API_URL}/deposit/track-open`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ method_id: methodId || null }),
      }).catch(() => {});
    } catch {}
  };

  const formatCountdown = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const renderSessionTimerBanner = () => {
    if (secondsLeft === null) return null;
    const isOver30 = secondsLeft <= 0;
    return (
      <div
        className={`rounded-xl border px-2.5 py-1.5 flex items-center justify-between gap-2 transition-colors ${
          isOver30
            ? 'bg-emerald-50/90 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60'
            : 'bg-amber-50/90 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
              isOver30
                ? 'bg-emerald-600 text-white'
                : 'bg-amber-500 text-white'
            }`}
          >
            {isOver30 ? <UserCheck size={13} /> : <Clock size={13} />}
          </div>
          <div className="min-w-0">
            <p
              className={`text-[10px] font-black uppercase tracking-wide leading-tight truncate ${
                isOver30 ? 'text-emerald-800 dark:text-emerald-200' : 'text-amber-800 dark:text-amber-200'
              }`}
            >
              {language === 'am'
                ? 'ተቀባይ አካውንት ለእርስዎ ተይዟል'
                : 'Receiver Account Locked'}
            </p>
            <p
              className={`text-[9px] font-semibold leading-tight truncate ${
                isOver30 ? 'text-emerald-700/90 dark:text-emerald-300/90' : 'text-amber-700/90 dark:text-amber-300/90'
              }`}
            >
              {language === 'am'
                ? 'SMS / ፎቶ እስኪልኩ ድረስ አይቀየርም'
                : 'Locked until you submit SMS/photo'}
            </p>
          </div>
        </div>
        <div
          className={`px-2 py-1 rounded-lg font-mono font-black text-[11px] tabular-nums shrink-0 shadow-2xs border ${
            isOver30
              ? 'bg-emerald-600 text-white border-emerald-500'
              : 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-700'
          }`}
        >
          {isOver30 ? (language === 'am' ? 'ተጠብቋል' : 'LOCKED') : formatCountdown(secondsLeft)}
        </div>
      </div>
    );
  };

  const copyToClipboard = (text: string) => {
    if (selected?.id) trackMethodOpen(selected.id);
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const openVideoModal = (index = 0) => {
    setActiveVideoIndex(index);
    setIsVideoModalOpen(true);
  };

  const closeVideoModal = () => {
    if (videoPlayerRef.current) {
      videoPlayerRef.current.pause();
    }
    setIsVideoModalOpen(false);
  };

  const nextVideo = () => {
    if (depositVideos.length <= 1) return;
    setActiveVideoIndex((prev) => (prev + 1) % depositVideos.length);
  };

  const prevVideo = () => {
    if (depositVideos.length <= 1) return;
    setActiveVideoIndex((prev) => (prev - 1 + depositVideos.length) % depositVideos.length);
  };

  // Auto-play deposit popup video on mount with sound ON by default
  useEffect(() => {
    if (showDepositPopup && inlineVideoRef.current) {
      inlineVideoRef.current.muted = false;
      inlineVideoRef.current.volume = 1.0;
      setIsMuted(false);
      const p = inlineVideoRef.current.play();
      if (p !== undefined) {
        p.then(() => {
          setIsMuted(false);
        }).catch(() => {
          if (inlineVideoRef.current) {
            inlineVideoRef.current.muted = true;
            inlineVideoRef.current.play().catch(() => {});
          }
          const enableAudio = () => {
            if (inlineVideoRef.current) {
              inlineVideoRef.current.muted = false;
              inlineVideoRef.current.volume = 1.0;
              setIsMuted(false);
            }
          };
          window.addEventListener('touchstart', enableAudio, { once: true, passive: true });
          window.addEventListener('pointerdown', enableAudio, { once: true, passive: true });
          window.addEventListener('click', enableAudio, { once: true, passive: true });
        });
      }
    }
  }, [showDepositPopup]);

  const handleCloseDepositPopup = (_fromVideoEnd = false) => {
    if (inlineVideoRef.current) {
      try { inlineVideoRef.current.pause(); } catch (_) {}
    }
    if (typeof WebApp !== 'undefined') {
      WebApp.HapticFeedback?.notificationOccurred('success');
    }
    setIsClosingDepositVideo(true);
    setTimeout(() => {
      setShowDepositPopup(false);
      setIsClosingDepositVideo(false);
      setHighlightGuideBtn(true);
      setTimeout(() => setHighlightGuideBtn(false), 5000);
    }, 280);
  };

  const toggleInlineSound = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (inlineVideoRef.current) {
      inlineVideoRef.current.muted = !inlineVideoRef.current.muted;
      setIsMuted(inlineVideoRef.current.muted);
      if (typeof WebApp !== 'undefined') {
        WebApp.HapticFeedback?.impactOccurred('light');
      }
    }
  };

  useEffect(() => { fetchMethods(); }, []);

  // Live 1-second display timer; keeps the user's priority lock intact even past 30 mins until submission
  useEffect(() => {
    if (sessionDeadlineMs === null) return;
    const updateTimer = () => {
      const left = Math.max(0, Math.ceil((sessionDeadlineMs - Date.now()) / 1000));
      setSecondsLeft(left);
    };
    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [sessionDeadlineMs]);

  // Auto-dismiss success notification after 1 second
  useEffect(() => {
    if (step === 'success') {
      const timer = setTimeout(() => {
        navigate('/');
      }, 1000);
      return () => clearTimeout(timer);
    }
  }, [step, navigate]);

  const fetchMethods = async () => {
    try {
      const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
      const pwaToken = typeof window !== 'undefined'
        ? (localStorage.getItem('hdase_pwa_token') || localStorage.getItem('pwa_token'))
        : null;
      const headers: Record<string, string> = {};
      if (initData) headers['x-telegram-init-data'] = initData;
      if (pwaToken) {
        headers['x-pwa-token'] = pwaToken;
        headers['x-pwa-auth'] = pwaToken;
        headers['Authorization'] = `Bearer ${pwaToken}`;
      }
      const [methodsRes, historyRes, supportRes, videosRes] = await Promise.all([
        fetch(`${API_URL}/deposit/methods`, { headers }),
        fetch(`${API_URL}/deposit/history`, { headers }),
        fetch(`${API_URL}/player/support-contact`, { headers }),
        fetch(`${API_URL}/player/support-videos?category=deposit`, { headers })
      ]);

      if (methodsRes.ok) {
        const raw = await methodsRes.json();
        const list: DepositMethod[] = Array.isArray(raw) ? raw : (raw.methods || []);
        const remSecs = !Array.isArray(raw) && typeof raw.remaining_seconds === 'number'
          ? Math.max(0, Number(raw.remaining_seconds))
          : null;

        setMethods(list);
        if (remSecs !== null && list.length > 0) {
          setSessionDeadlineMs(Date.now() + remSecs * 1000);
          setSecondsLeft(remSecs);
        } else {
          setSessionDeadlineMs(null);
          setSecondsLeft(null);
        }
      }
      
      if (historyRes.ok) {
        const history = await historyRes.json();
        const pending = history.find((d: any) => d.status === 'pending');
        if (pending) {
          setPendingAmount(pending.amount);
          setStep('pending_status');
        }
      }

      if (supportRes.ok) {
        const support = await supportRes.json();
        if (support.username) setSupportUsername(support.username);
      }

      if (videosRes.ok) {
        const vData = await videosRes.json();
        const vids = vData.videos || [];
        setDepositVideos(vids);

        // One-time auto popup for deposit guidance
        if (vids.length > 0 && vids[0].video_url) {
          const firstVid = vids[0];
          const viewedKey = `deposit_video_viewed_${firstVid.id}`;
          const hasViewed = localStorage.getItem(viewedKey) || localStorage.getItem('deposit_guide_viewed_once');
          if (!hasViewed) {
            localStorage.setItem(viewedKey, 'true');
            localStorage.setItem('deposit_guide_viewed_once', 'true');
            setShowDepositPopup(true);
          }
        }
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  // Active fast polling when waiting on a pending deposit (every 2 seconds)
  useEffect(() => {
    if (step !== 'pending_status') return;

    let isMounted = true;
    const checkDepositStatus = async () => {
      try {
        const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
        const pwaToken = typeof window !== 'undefined' ? (localStorage.getItem('hdase_pwa_token') || localStorage.getItem('pwa_token')) : null;
        const headers: Record<string, string> = {};
        if (initData) headers['x-telegram-init-data'] = initData;
        if (pwaToken) headers['x-pwa-auth'] = pwaToken;

        const res = await fetch(`${API_URL}/deposit/history`, { headers });
        if (res.ok && isMounted) {
          const history = await res.json();
          const pending = history.find((d: any) => d.status === 'pending');
          if (!pending) {
            // Pending deposit is no longer pending! Refresh balance immediately
            await refreshBalance();
            await fetchUser();

            const approvedDep = history.find((d: any) => d.status === 'approved');
            if (approvedDep) {
              setPendingAmount(approvedDep.amount);
              setDepositApproved(true);
              if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.notificationOccurred('success');
              setTimeout(() => {
                if (isMounted) navigate('/');
              }, 2200);
            } else {
              setStep('list');
            }
          }
        }
      } catch {}
    };

    const timer = setInterval(checkDepositStatus, 2000);
    return () => {
      isMounted = false;
      clearInterval(timer);
    };
  }, [step, fetchUser, refreshBalance, navigate]);

  const clearAttachment = () => {
    uploadTokenRef.current += 1;
    activeUploadPromiseRef.current = null;
    if (filePreviewUrl) {
      try { URL.revokeObjectURL(filePreviewUrl); } catch {}
    }
    setFile(null);
    setFilePreviewUrl(null);
    setPreUploadedUrl(null);
    setUploadPhase('idle');
    setCompressedKb(null);
    setUploadStatus('');
  };

  useEffect(() => {
    return () => {
      if (filePreviewUrl) {
        try { URL.revokeObjectURL(filePreviewUrl); } catch {}
      }
    };
  }, [filePreviewUrl]);

  const selectMethod = (method: DepositMethod) => {
    trackMethodOpen(method.id);
    setSelected(method);
    setAmount('');
    clearAttachment();
    setTransactionRef('');
    setError('');
    setStep('form');
  };

  const fetchWithTimeout = async (url: string, init: RequestInit, timeoutMs = 12000): Promise<Response> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  };

  const blobToDataUrl = (b: Blob): Promise<string> =>
    new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(typeof r.result === 'string' ? r.result : '');
      r.onerror = () => resolve('');
      r.readAsDataURL(b);
    });

  // Ultra-fast adaptive compression: shrinks 3-10MB phone screenshots to ~35-85KB JPEG
  // while keeping bank FT codes & amounts crystal clear for 2G/weak 3G connections.
  const compressImage = async (fileToCompress: File): Promise<{ blob: Blob; base64: string }> => {
    if (!fileToCompress.type.startsWith('image/')) {
      const base64 = await blobToDataUrl(fileToCompress);
      return { blob: fileToCompress, base64 };
    }

    const encodeCanvas = (
      source: ImageBitmap | HTMLImageElement,
      srcW: number,
      srcH: number,
      maxDim: number,
      quality: number
    ): Promise<Blob | null> =>
      new Promise((resolve) => {
        let w = srcW;
        let h = srcH;
        if (w > maxDim || h > maxDim) {
          if (w > h) {
            h = Math.max(1, Math.round((h * maxDim) / w));
            w = maxDim;
          } else {
            w = Math.max(1, Math.round((w * maxDim) / h));
            h = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) { resolve(null); return; }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(source, 0, 0, w, h);
        canvas.toBlob((b) => resolve(b), 'image/jpeg', quality);
      });

    try {
      if (typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(fileToCompress);
        try {
          let blob = await encodeCanvas(bitmap, bitmap.width, bitmap.height, 960, 0.65);
          if (blob && blob.size > 95 * 1024) {
            const smaller = await encodeCanvas(bitmap, bitmap.width, bitmap.height, 960, 0.48);
            if (smaller && smaller.size < blob.size) blob = smaller;
          }
          if (blob && blob.size > 110 * 1024) {
            const compact = await encodeCanvas(bitmap, bitmap.width, bitmap.height, 760, 0.42);
            if (compact && compact.size < blob.size) blob = compact;
          }
          if (blob && blob.size > 0) {
            const finalBlob = blob.size < fileToCompress.size ? blob : fileToCompress;
            const base64 = await blobToDataUrl(finalBlob);
            return { blob: finalBlob, base64 };
          }
        } finally {
          bitmap.close?.();
        }
      }
    } catch {
      // Fall through to HTMLImageElement path
    }

    return new Promise((resolve) => {
      const img = new Image();
      const objectUrl = URL.createObjectURL(fileToCompress);
      img.onload = async () => {
        URL.revokeObjectURL(objectUrl);
        let blob = await encodeCanvas(img, img.width, img.height, 960, 0.65);
        if (blob && blob.size > 95 * 1024) {
          const smaller = await encodeCanvas(img, img.width, img.height, 800, 0.45);
          if (smaller && smaller.size < blob.size) blob = smaller;
        }
        const finalBlob = blob && blob.size > 0 && blob.size < fileToCompress.size ? blob : fileToCompress;
        const base64 = await blobToDataUrl(finalBlob);
        resolve({ blob: finalBlob, base64 });
      };
      img.onerror = async () => {
        URL.revokeObjectURL(objectUrl);
        const base64 = await blobToDataUrl(fileToCompress);
        resolve({ blob: fileToCompress, base64 });
      };
      img.src = objectUrl;
    });
  };

  // 3-tier resilient upload with per-attempt timeouts & auto-retries for weak connections:
  // Path 1: Raw binary POST /api/upload/fast (0% base64 bloat, 1 round-trip, CORS-safe)
  // Path 2: Compressed base64 POST /api/upload/direct
  // Path 3: Direct R2 Presigned PUT fallback
  const uploadScreenshot = async (fileToUpload: File, tokenAtStart?: number): Promise<string> => {
    const isStale = () => tokenAtStart !== undefined && uploadTokenRef.current !== tokenAtStart;
    const rawHeaders = getAuthHeaders(false) as Record<string, string>;
    const authOnlyHeaders: Record<string, string> = {};
    if (rawHeaders['x-telegram-init-data']) authOnlyHeaders['x-telegram-init-data'] = rawHeaders['x-telegram-init-data'];
    if (rawHeaders['x-pwa-auth']) authOnlyHeaders['x-pwa-auth'] = rawHeaders['x-pwa-auth'];
    if (rawHeaders['Authorization']) authOnlyHeaders['Authorization'] = rawHeaders['Authorization'];

    if (!isStale()) {
      setUploadPhase('compressing');
      setUploadStatus(language === 'am' ? 'ምስሉን በማሳነስ ላይ...' : 'Optimizing photo...');
    }

    const { blob, base64 } = await compressImage(fileToUpload).catch(async () => ({
      blob: fileToUpload as Blob,
      base64: await blobToDataUrl(fileToUpload),
    }));

    if (isStale()) throw new Error('Cancelled');
    const sizeKb = Math.max(1, Math.round(blob.size / 1024));
    setCompressedKb(sizeKb);
    setUploadPhase('uploading');
    setUploadStatus(
      language === 'am' ? `በመጫን ላይ (${sizeKb} KB)...` : `Uploading (${sizeKb} KB)...`
    );

    const safeName = (fileToUpload.name || 'receipt').replace(/\.[^/.]+$/, '') + '.jpg';

    // Path 1: Raw binary POST /api/upload/fast (up to 2 attempts, 12s timeout each)
    for (let attempt = 0; attempt < 2; attempt++) {
      if (isStale()) throw new Error('Cancelled');
      try {
        const fastRes = await fetchWithTimeout(
          `${API_URL}/upload/fast?filename=${encodeURIComponent(safeName)}&contentType=image%2Fjpeg`,
          {
            method: 'POST',
            headers: { ...authOnlyHeaders, 'Content-Type': 'application/octet-stream' },
            body: blob,
          },
          12000
        );
        if (fastRes.ok) {
          const fData = await fastRes.json();
          if (fData?.publicUrl || fData?.url) {
            return fData.publicUrl || fData.url;
          }
        }
      } catch (err) {
        console.warn(`Fast binary upload attempt ${attempt + 1} failed:`, err);
      }
      if (attempt === 0) await new Promise((r) => setTimeout(r, 400));
    }

    // Path 2: Base64 POST /api/upload/direct (up to 2 attempts)
    if (base64) {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (isStale()) throw new Error('Cancelled');
        try {
          const directRes = await fetchWithTimeout(
            `${API_URL}/upload/direct`,
            {
              method: 'POST',
              headers: { ...authOnlyHeaders, 'Content-Type': 'application/json' },
              body: JSON.stringify({
                filename: safeName,
                contentType: 'image/jpeg',
                fileBase64: base64,
              }),
            },
            14000
          );
          if (directRes.ok) {
            const dData = await directRes.json();
            if (dData?.publicUrl || dData?.url) {
              return dData.publicUrl || dData.url;
            }
          }
        } catch (directErr) {
          console.warn(`Direct base64 upload attempt ${attempt + 1} failed:`, directErr);
        }
        if (attempt === 0) await new Promise((r) => setTimeout(r, 400));
      }
    }

    // Path 3: Presigned direct-to-R2 PUT fallback
    try {
      if (isStale()) throw new Error('Cancelled');
      const res = await fetchWithTimeout(
        `${API_URL}/upload/presign`,
        {
          method: 'POST',
          headers: { ...authOnlyHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: safeName, contentType: blob.type || 'image/jpeg', fileSize: blob.size }),
        },
        10000
      );
      if (res.ok) {
        const { uploadUrl, publicUrl, resolvedContentType } = await res.json();
        const uploadRes = await fetchWithTimeout(
          uploadUrl,
          {
            method: 'PUT',
            headers: { 'Content-Type': resolvedContentType || blob.type || 'image/jpeg' },
            body: blob,
          },
          15000
        );
        if (uploadRes.ok) return publicUrl;
      }
    } catch (presignErr) {
      console.warn('Presigned upload fallback failed:', presignErr);
    }

    throw new Error(
      language === 'am'
        ? 'ስክሪንሾት መጫን አልተሳካም። Retry ይንኩ ወይም የ FT ቁጥር / SMS ጽሁፍ አማራጭ ይጠቀሙ።'
        : 'Weak network prevented screenshot upload. Tap Retry or paste the SMS / FT text.'
    );
  };

  // Start background compression + upload the instant user picks a screenshot!
  const startBackgroundUpload = (pickedFile: File) => {
    const token = ++uploadTokenRef.current;
    setPreUploadedUrl(null);
    setUploadPhase('compressing');
    setCompressedKb(null);

    const p = uploadScreenshot(pickedFile, token)
      .then((url) => {
        if (uploadTokenRef.current === token) {
          setPreUploadedUrl(url);
          setUploadPhase('ready');
          setUploadStatus('');
        }
        return url;
      })
      .catch((err) => {
        if (uploadTokenRef.current === token) {
          setUploadPhase('error');
          setUploadStatus('');
        }
        throw err;
      })
      .finally(() => {
        if (uploadTokenRef.current === token) {
          activeUploadPromiseRef.current = null;
        }
      });

    activeUploadPromiseRef.current = p;
    return p;
  };

  const handleFilePicked = (picked: File | null) => {
    clearAttachment();
    setError('');
    if (!picked) return;
    setFile(picked);
    try {
      setFilePreviewUrl(URL.createObjectURL(picked));
    } catch {
      setFilePreviewUrl(null);
    }
    startBackgroundUpload(picked).catch(() => {});
  };

  const handleSubmit = async () => {
    if (!selected) return;
    const numAmount = parseFloat(amount);
    if (!amount || isNaN(numAmount) || numAmount <= 0) {
      setError(language === 'am' ? 'እባክዎ ትክክለኛ የብር መጠን ያስገቡ።' : 'Please enter a valid amount.');
      return;
    }
    if (numAmount < selected.min_deposit) {
      setError(
        language === 'am'
          ? `ዝቅተኛው የገንዘብ ማስገቢያ ${selected.min_deposit.toLocaleString()} ብር ነው።`
          : `Minimum deposit is ${selected.min_deposit.toLocaleString()} ETB`
      );
      return;
    }
    const cleanRef = transactionRef.trim();
    if (!file && !cleanRef) {
      setError(
        language === 'am'
          ? 'እባክዎ የክፍያ ስክሪንሾት ያያይዙ ወይም የ FT/SMS ቁጥር ያስገቡ።'
          : 'Please attach a payment screenshot or enter the FT / Transaction reference.'
      );
      return;
    }

    setError('');
    setSubmitting(true);
    try {
      let screenshotUrl: string | undefined = undefined;
      if (file) {
        if (preUploadedUrl) {
          screenshotUrl = preUploadedUrl;
        } else if (activeUploadPromiseRef.current) {
          setUploadStatus(language === 'am' ? 'ደረሰኙን በመጫን ላይ...' : 'Finishing upload...');
          screenshotUrl = await activeUploadPromiseRef.current;
        } else {
          screenshotUrl = await startBackgroundUpload(file);
        }
      }

      setUploadStatus(language === 'am' ? 'ጥያቄዎን በመላክ ላይ...' : 'Submitting deposit request...');
      const headers = getAuthHeaders(true);
      const requestBody = JSON.stringify({
        method_id: selected.id,
        amount: numAmount,
        screenshot_url: screenshotUrl,
        transaction_ref: cleanRef || undefined,
        ft_number: cleanRef || undefined,
      });

      let res: Response | null = null;
      let lastNetErr: any = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          res = await fetchWithTimeout(
            `${API_URL}/deposit/request`,
            {
              method: 'POST',
              headers,
              body: requestBody,
            },
            18000
          );
          break;
        } catch (netErr) {
          lastNetErr = netErr;
          if (attempt === 0) await new Promise((r) => setTimeout(r, 500));
        }
      }

      if (!res) {
        throw lastNetErr || new Error('Network timeout while submitting deposit.');
      }

      if (res.ok) {
        setStep('success');
      } else {
        const err = await res.json().catch(() => ({}));
        setError(err.error || 'Failed to submit.');
      }
    } catch (err: any) {
      setError(err.message || 'Failed to submit. Please try again.');
    } finally {
      setSubmitting(false);
      setUploadStatus('');
    }
  };

  const renderVideoModal = () => {
    if (!isVideoModalOpen) return null;
    const currentVid = depositVideos[activeVideoIndex];

    return (
      <div
        className="fixed inset-0 z-50 bg-white flex flex-col justify-between select-none animate-in fade-in duration-200"
        onClick={(e) => { if (e.target === e.currentTarget) closeVideoModal(); }}
      >
        {/* Top Bar - Clean White */}
        <div className="flex items-center justify-between px-4 py-3 bg-white border-b border-slate-100 z-20 shrink-0">
          <div className="flex items-center space-x-2.5 min-w-0 pr-2">
            <div className="w-9 h-9 rounded-full bg-gradient-to-br from-red-500 to-amber-500 flex items-center justify-center shrink-0 shadow-md shadow-red-500/30">
              <Play size={14} className="fill-white ml-0.5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-black text-slate-800 truncate">
                {currentVid?.title || (language === 'am' ? 'የገንዘብ ማስገቢያ ቪዲዮ' : 'How to Deposit')}
              </p>
              <p className="text-[10px] text-slate-400 font-semibold truncate">
                {depositVideos.length > 1
                  ? `${language === 'am' ? 'ቪዲዮ' : 'Video'} ${activeVideoIndex + 1} / ${depositVideos.length}`
                  : (language === 'am' ? 'ኦፊሴላዊ የቪዲዮ መመሪያ' : 'Official Step-by-Step Guide')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeVideoModal}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center active:scale-90 transition-all shrink-0 border border-slate-200"
          >
            <X size={16} />
          </button>
        </div>

        {/* Video Player */}
        <div className="flex-1 min-h-0 relative flex items-center justify-center bg-white overflow-hidden p-3">
          {currentVid ? (
            <div className="w-full h-full flex flex-col items-center justify-center">
              <video
                ref={videoPlayerRef}
                key={currentVid.id}
                src={currentVid.video_url}
                poster={currentVid.thumbnail_url || undefined}
                controls autoPlay playsInline
                className="w-full max-h-full rounded-2xl shadow-lg bg-white border border-slate-100 object-contain"
              >
                Your browser does not support video playback.
              </video>
              {depositVideos.length > 1 && (
                <div className="flex items-center justify-center space-x-3 mt-3 shrink-0">
                  <button type="button" onClick={prevVideo} className="px-4 py-1.5 rounded-full bg-slate-200 hover:bg-slate-300 active:scale-95 text-slate-700 text-xs font-bold transition-all flex items-center space-x-1">
                    <ChevronLeft size={14} /><span>{language === 'am' ? 'ቀዳሚ' : 'Prev'}</span>
                  </button>
                  <span className="text-xs text-slate-500 font-black px-2">{activeVideoIndex + 1} / {depositVideos.length}</span>
                  <button type="button" onClick={nextVideo} className="px-4 py-1.5 rounded-full bg-slate-200 hover:bg-slate-300 active:scale-95 text-slate-700 text-xs font-bold transition-all flex items-center space-x-1">
                    <span>{language === 'am' ? 'ቀጣይ' : 'Next'}</span><ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white border border-slate-100 rounded-3xl p-6 text-center max-w-sm mx-auto shadow-sm">
              <div className="w-14 h-14 rounded-2xl bg-red-50 border border-red-100 flex items-center justify-center mx-auto mb-3 text-red-400">
                <Play size={24} className="fill-red-300" />
              </div>
              <h3 className="text-base font-black text-slate-800 mb-1">{language === 'am' ? 'የቪዲዮ መመሪያ በቅርቡ ይጫናል' : 'Video Guide Coming Soon'}</h3>
              <p className="text-xs text-slate-400 leading-relaxed mb-4">
                {language === 'am' ? 'አድሚኑ አዲስ ቪዲዮ እያዘጋጀ ነው።' : 'The deposit video tutorial is being updated. Please follow the on-screen instructions or contact support.'}
              </p>
              <button type="button" onClick={closeVideoModal} className="w-full py-2.5 rounded-xl bg-gradient-to-r from-red-500 to-amber-500 text-white font-black text-xs active:scale-95 transition-all shadow-md">
                {language === 'am' ? 'እሺ ተረድቻለሁ' : 'Got It'}
              </button>
            </div>
          )}
        </div>

        {/* Bottom Action - Clean White */}
        <div className="p-4 bg-white border-t border-slate-100 z-20 space-y-2 shrink-0">
          {currentVid?.description && (
            <p className="text-xs text-slate-500 font-medium text-center line-clamp-2">{currentVid.description}</p>
          )}
          <button
            type="button"
            onClick={closeVideoModal}
            className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-red-600 via-rose-600 to-amber-500 hover:from-red-500 hover:to-amber-400 text-white font-black text-sm shadow-xl shadow-red-500/30 active:scale-95 transition-all border border-white/20 tracking-wide"
          >
            {language === 'am' ? 'ተረድቻለሁ • ክፍያ ልፈጽም' : "Got it, Let's Deposit!"}
          </button>
        </div>
      </div>
    );
  };

  // ── STEP: SUCCESS ────────────────────────────────────────────────────────────
  if (step === 'success') {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900 flex flex-col items-center justify-center p-6">
        <div className="bg-white dark:bg-slate-900 w-full max-w-sm rounded-3xl shadow-sm border border-gray-100 dark:border-slate-800 p-8 text-center animate-in fade-in zoom-in-95 duration-200">
          <div className="w-20 h-20 bg-emerald-50 dark:bg-emerald-950/40 rounded-full flex items-center justify-center mx-auto mb-5 border-4 border-emerald-100 dark:border-emerald-900/50">
            <CheckCircle2 size={40} className="text-emerald-500" />
          </div>
          <h2 className="text-2xl font-black text-slate-800 dark:text-slate-100">{t[language].deposit.submitted}</h2>
          <p className="text-slate-500 dark:text-slate-400 font-medium mt-2 leading-relaxed">
            {t[language].deposit.pendingReview.split('{amount}')[0]}<span className="font-black text-slate-700 dark:text-slate-200">{parseFloat(amount).toLocaleString('en-US')} ETB</span>{t[language].deposit.pendingReview.split('{amount}')[1]}
          </p>
          <div className="mt-5 bg-yellow-50 dark:bg-yellow-950/30 border border-yellow-100 dark:border-yellow-900/40 rounded-xl p-4 flex items-start space-x-3">
            <Clock size={18} className="text-yellow-600 dark:text-yellow-400 mt-0.5 flex-shrink-0" />
            <p className="text-xs text-yellow-700 dark:text-yellow-400 font-semibold text-left">{t[language].deposit.willBeCredited}</p>
          </div>
          <div className="mt-5 flex items-center justify-center space-x-2 text-xs font-semibold text-slate-400 dark:text-slate-500">
            <div className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
            <span>Redirecting...</span>
          </div>
        </div>
      </div>
    );
  }

  // ── STEP: PENDING STATUS ─────────────────────────────────────────────────────
  if (step === 'pending_status') {
    if (depositApproved) {
      return (
        <div className="min-h-screen bg-slate-50 dark:bg-slate-900 flex flex-col items-center justify-center p-6">
          <div className="bg-white dark:bg-slate-900 w-full max-w-sm rounded-3xl shadow-lg border border-emerald-100 dark:border-emerald-800/60 p-8 text-center animate-in zoom-in-95 duration-200">
            <div className="w-20 h-20 bg-emerald-50 dark:bg-emerald-950/40 rounded-full flex items-center justify-center mx-auto mb-5 border-4 border-emerald-100 dark:border-emerald-900/50 shadow-sm">
              <CheckCircle2 size={44} className="text-emerald-500" />
            </div>
            <h2 className="text-2xl font-black text-slate-800 dark:text-slate-100">
              {language === 'am' ? 'ተቀማጭ ገንዘብ ፀድቋል!' : 'Deposit Approved!'}
            </h2>
            <p className="text-emerald-600 dark:text-emerald-400 font-black text-xl mt-2 tracking-wide">
              +{pendingAmount?.toLocaleString('en-US')} ETB
            </p>
            <p className="text-xs text-slate-400 font-medium mt-1">
              {language === 'am' ? 'ገንዘቡ ወዲያውኑ ወደ ሂሳብዎ ተጨምሯል' : 'Amount has been credited to your balance'}
            </p>
            <div className="mt-6 flex items-center justify-center space-x-2 text-xs font-semibold text-slate-400">
              <div className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
              <span>{language === 'am' ? 'ወደ ጨዋታ ገጽ በመመለስ ላይ...' : 'Redirecting to games...'}</span>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900 flex flex-col items-center justify-center p-6">
        <div className="bg-white dark:bg-slate-900 w-full max-w-sm rounded-3xl shadow-sm border border-gray-100 dark:border-slate-800 p-8 text-center">
          <div className="w-20 h-20 bg-yellow-50 rounded-full flex items-center justify-center mx-auto mb-5 border-4 border-yellow-100">
            <Clock size={40} className="text-yellow-500" />
          </div>
          <h2 className="text-2xl font-black text-slate-800 dark:text-slate-100">{t[language].deposit.alreadyPendingTitle}</h2>
          <p className="text-slate-500 dark:text-slate-400 font-medium mt-2 leading-relaxed">
            {t[language].deposit.alreadyPendingDesc.split('{amount}')[0]}<span className="font-black text-slate-700 dark:text-slate-200">{pendingAmount?.toLocaleString('en-US')} ETB</span> {t[language].deposit.alreadyPendingDesc.split('{amount}')[1]}
          </p>
          <div className="mt-5 bg-blue-50 border border-blue-100 rounded-xl p-4">
            <p className="text-xs text-blue-700 font-semibold text-center">{t[language].deposit.waitAdmin}</p>
          </div>
          
          {supportUsername && (
            <a 
              href={`https://t.me/${supportUsername.replace('@', '')}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 flex items-center justify-center space-x-2 text-blue-600 font-black text-sm bg-blue-50 hover:bg-blue-100 transition-colors py-3.5 rounded-xl w-full border border-blue-100"
            >
              <MessageCircle size={18} />
              <span>Need Help? {t[language].deposit.contactSupport}</span>
            </a>
          )}

          <Link to="/" className="mt-3 block w-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200 font-black py-4 rounded-xl text-center transition-all active:scale-95">
            {t[language].deposit.backHome}
          </Link>
        </div>
      </div>
    );
  }

  // ── STEP: FORM ───────────────────────────────────────────────────────────────
  if (step === 'form' && selected) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900 pb-28">
        <style>{`
          @keyframes copyNudge {
            0%, 100% { transform: translateY(0) scale(1); }
            50% { transform: translateY(-3px) scale(1.06); }
          }
          .animate-copy-nudge {
            animation: copyNudge 1.3s ease-in-out infinite;
          }
        `}</style>
        {/* Header */}
        <div className="bg-white dark:bg-slate-900 px-3.5 py-2 rounded-b-2xl shadow-sm border-b border-gray-100 dark:border-slate-800 flex items-center justify-between sticky top-0 z-10">
          <div className="flex items-center space-x-2.5 min-w-0 flex-1 mr-2">
            <button onClick={() => setStep('list')} className="p-1.5 bg-slate-100 dark:bg-slate-800 rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-200 transition-colors shrink-0">
              <ArrowLeft size={16} />
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="font-black text-slate-800 dark:text-slate-100 text-sm leading-tight truncate">
                {t[language].deposit.depositVia} {typeLabels[selected.type] || selected.name}
              </h1>
              <p className="text-[10px] text-slate-400 font-semibold truncate">
                {selected.name}
              </p>
            </div>
          </div>

          {/* Video Button */}
          <button
            type="button"
            onClick={() => openVideoModal(0)}
            className="relative flex items-center space-x-1.5 px-2.5 py-1 rounded-full bg-gradient-to-r from-red-600 via-rose-500 to-amber-500 hover:from-red-500 hover:to-amber-400 text-white shadow-md shadow-red-500/20 active:scale-95 transition-all text-xs font-black border border-white/20 shrink-0"
          >
            <span className="relative flex h-4 w-4 items-center justify-center rounded-full bg-white/25 text-white">
              <Play size={9} className="fill-white ml-0.5" />
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-40 duration-1000" />
            </span>
            <span className="text-[10.5px] font-black tracking-wide whitespace-nowrap">
              {language === 'am' ? 'ቪዲዮ' : 'Video'}
            </span>
          </button>
        </div>

        <div className="px-3 py-2 space-y-2">
          {renderSessionTimerBanner()}

          {/* Card 1: Single Assigned Worker Bank & Account Details, 1-Tap Copy & Min Deposit */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xs border border-slate-200/80 dark:border-slate-800 p-2.5">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider">
                  {t[language].deposit.sendMoneyTo}
                </span>
                <span className="text-[9.5px] font-black text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-100 dark:border-emerald-900/40">
                  Min: {selected.min_deposit.toLocaleString('en-US')} ETB
                </span>
              </div>

              <div className="flex items-center space-x-2.5">
                {selected.logo_url ? (
                  <img src={selected.logo_url} alt="logo" className="w-10 h-10 rounded-xl object-contain bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700/60 p-1 flex-shrink-0" />
                ) : (
                  <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400 font-bold text-xs flex-shrink-0">
                    {selected.type}
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-slate-800 dark:text-slate-100 text-xs truncate">
                      {selected.name}
                    </span>
                    {selected.worker_name && (
                      <span className="inline-flex items-center gap-1 text-[9.5px] font-bold text-indigo-600 dark:text-indigo-400 shrink-0 truncate max-w-[48%]">
                        <UserCheck size={10} />
                        <span className="truncate">{language === 'am' ? selected.worker_name : `Desk: ${selected.worker_name}`}</span>
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-2">
                    <span className="font-black text-base text-slate-900 dark:text-slate-100 tracking-wider select-all truncate">
                      {selected.account_number}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(selected.account_number)}
                      className={`relative flex items-center space-x-1 px-2.5 py-1 rounded-xl text-[11px] font-black transition-all active:scale-95 shadow-sm shrink-0 ${
                        copied
                          ? 'bg-emerald-500 text-white shadow-emerald-500/30'
                          : 'bg-amber-400 hover:bg-amber-500 text-slate-950 shadow-amber-400/40 animate-copy-nudge'
                      }`}
                    >
                      {copied ? (
                        <>
                          <Check size={11} strokeWidth={3} />
                          <span>{t[language].deposit.copySuccess}</span>
                        </>
                      ) : (
                        <>
                          <Copy size={11} />
                          <span>{t[language].deposit.copy}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Card 2: Amount Input */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xs border border-slate-200/80 dark:border-slate-800 p-2.5">
            <div className="flex items-center justify-between mb-1">
              <label className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider">
                {t[language].deposit.amountSent}
              </label>
              <span className="text-[9.5px] text-slate-400 font-semibold">
                ETB
              </span>
            </div>
            <div className="relative">
              <input
                type="number"
                min={selected.min_deposit}
                placeholder={`Minimum ${selected.min_deposit.toLocaleString()} ETB`}
                className="w-full h-10 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-sm font-black outline-none focus:border-amber-400 focus:bg-white dark:focus:bg-slate-900 transition-all text-slate-800 dark:text-slate-100"
                value={amount}
                onChange={(e) => { setAmount(e.target.value); setError(''); }}
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-black text-slate-400">
                ETB
              </span>
            </div>
          </div>

          {/* Card 3: Payment Proof (PRIMARY: Full Transaction SMS / FT Text + SECONDARY: Optional Screenshot Button) */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xs border border-slate-200/80 dark:border-slate-800 p-2.5 space-y-2">
            {/* PRIMARY OPTION: Attention-Seeking Full SMS / Transaction Message Card */}
            <div className="rounded-xl bg-gradient-to-br from-amber-50 via-orange-50/70 to-emerald-50/50 dark:from-amber-950/35 dark:via-slate-900 dark:to-emerald-950/25 border-2 border-amber-300/90 dark:border-amber-500/50 p-2.5 space-y-1.5 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[10px] font-black text-slate-800 dark:text-amber-200 uppercase tracking-wide flex items-center gap-1 min-w-0">
                  <FileText size={12} className="text-orange-500 shrink-0" />
                  <span className="truncate">
                    {language === 'am' ? 'ሙሉ የግብይት SMS / FT መልዕክት' : 'FULL TRANSACTION SMS / FT MESSAGE'}
                  </span>
                </label>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gradient-to-r from-orange-500 via-amber-500 to-rose-500 text-white text-[8.5px] font-black uppercase tracking-wider shadow-xs shrink-0 animate-pulse">
                  <Sparkles size={8} />
                  <span>{language === 'am' ? '⚡ በጣም ፈጣን' : '⚡ FASTEST'}</span>
                </span>
              </div>

              <div className="relative">
                <textarea
                  rows={3}
                  value={transactionRef}
                  onChange={(e) => {
                    setTransactionRef(e.target.value);
                    setError('');
                  }}
                  placeholder={
                    language === 'am'
                      ? 'ሙሉ የባንክ / ቴሌብር SMS እዚህ Paste ያድርጉ ወይም FT ቁጥር ይጻፉ...'
                      : 'Paste the full Telebirr / Bank SMS here (or enter FT number)...'
                  }
                  className="w-full min-h-[82px] bg-white dark:bg-slate-800/90 border border-amber-200 dark:border-slate-700 rounded-xl p-2.5 pr-16 text-[11.5px] font-bold outline-none focus:border-orange-500 focus:ring-2 focus:ring-amber-400/30 transition-all text-slate-800 dark:text-slate-100 placeholder:text-slate-400 resize-none leading-snug"
                />
                <div className="absolute right-1.5 top-1.5 flex items-center gap-1">
                  {transactionRef ? (
                    <button
                      type="button"
                      onClick={() => setTransactionRef('')}
                      className="w-6 h-6 rounded-lg bg-slate-100 dark:bg-slate-700 text-slate-500 hover:text-rose-600 flex items-center justify-center cursor-pointer"
                      title="Clear"
                    >
                      <X size={12} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const clip = await navigator.clipboard.readText();
                          if (clip && clip.trim()) {
                            setTransactionRef(clip.trim());
                            setError('');
                            if (typeof WebApp !== 'undefined') WebApp.HapticFeedback?.impactOccurred('light');
                          }
                        } catch {
                          // Clipboard read unavailable; user can long-press paste in textarea
                        }
                      }}
                      className="px-2 py-1 rounded-lg bg-amber-400 hover:bg-amber-500 text-slate-950 text-[10px] font-black flex items-center gap-1 shadow-xs active:scale-95 cursor-pointer"
                    >
                      <Copy size={10} />
                      <span>{language === 'am' ? 'Paste' : 'Paste'}</span>
                    </button>
                  )}
                </div>
              </div>

              <p className="text-[9.5px] font-bold text-amber-900/80 dark:text-amber-300/90 leading-tight truncate">
                💡 {language === 'am'
                  ? 'ሙሉ SMS ብቻ በማስገባት ፎቶ ሳይጭኑ በፍጥነት ያረጋግጡ!'
                  : 'Best for slow internet! Paste SMS text — no image needed.'}
              </p>
            </div>

            {/* SECONDARY OPTION: Optional Screenshot Button */}
            <div>
              {file ? (
                <div className={`min-h-12 rounded-xl px-2.5 py-1.5 flex items-center justify-between border transition-colors ${
                  uploadPhase === 'error'
                    ? 'bg-rose-50/90 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60'
                    : 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50'
                }`}>
                  <div className="flex items-center space-x-2 overflow-hidden">
                    {filePreviewUrl ? (
                      <img src={filePreviewUrl} alt="Receipt" className="w-8 h-8 object-cover rounded-lg border border-emerald-300 flex-shrink-0" />
                    ) : (
                      <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center flex-shrink-0">
                        <UploadCloud size={14} className="text-emerald-600" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-[11px] font-black text-slate-800 dark:text-emerald-100 truncate">{file.name}</p>
                      <p className={`text-[9.5px] font-bold flex items-center space-x-1 ${
                        uploadPhase === 'error'
                          ? 'text-rose-600 dark:text-rose-400'
                          : uploadPhase === 'ready'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}>
                        {(uploadPhase === 'compressing' || uploadPhase === 'uploading') && (
                          <>
                            <Loader2 size={10} className="animate-spin shrink-0" />
                            <span>
                              {uploadPhase === 'compressing'
                                ? (language === 'am' ? 'በማዘጋጀት ላይ...' : 'Optimizing...')
                                : (language === 'am' ? `በመጫን ላይ${compressedKb ? ` (${compressedKb} KB)` : ''}...` : `Uploading${compressedKb ? ` (${compressedKb} KB)` : ''}...`)}
                            </span>
                          </>
                        )}
                        {uploadPhase === 'ready' && (
                          <>
                            <Check size={10} strokeWidth={3} />
                            <span>
                              {language === 'am'
                                ? `ተጭኗል • ዝግጁ ነው${compressedKb ? ` (${compressedKb} KB)` : ''}`
                                : `Uploaded • Ready${compressedKb ? ` (${compressedKb} KB)` : ''}`}
                            </span>
                          </>
                        )}
                        {uploadPhase === 'error' && (
                          <>
                            <AlertCircle size={10} className="shrink-0" />
                            <span>{language === 'am' ? 'መጫን ተቋርጧል' : 'Network dropped'}</span>
                          </>
                        )}
                        {uploadPhase === 'idle' && (
                          <>
                            <Check size={10} strokeWidth={3} />
                            <span>{language === 'am' ? 'ስክሪንሾት ተያይዟል' : 'Screenshot Attached'}</span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center space-x-1.5 flex-shrink-0 ml-2">
                    {uploadPhase === 'error' && (
                      <button
                        type="button"
                        onClick={() => { setError(''); startBackgroundUpload(file).catch(() => {}); }}
                        className="px-2 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-black flex items-center space-x-1 active:scale-95 cursor-pointer"
                      >
                        <RefreshCw size={10} />
                        <span>{language === 'am' ? 'እንደገና' : 'Retry'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => { clearAttachment(); setError(''); }}
                      className="w-6 h-6 rounded-full bg-rose-100 hover:bg-rose-200 text-rose-600 flex items-center justify-center flex-shrink-0 cursor-pointer"
                    >
                      <X size={12} strokeWidth={2.5} />
                    </button>
                  </div>
                </div>
              ) : (
                <label className="w-full py-2 px-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-between cursor-pointer active:scale-[0.99] transition-all">
                  <div className="flex items-center space-x-2 min-w-0">
                    <div className="w-6 h-6 rounded-lg bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                      <UploadCloud size={13} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] font-black text-slate-700 dark:text-slate-200 leading-tight truncate">
                        {language === 'am' ? 'ወይም ስክሪንሾት ፎቶ ጫን' : 'Or Upload Receipt Screenshot'}
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] font-black text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 px-2 py-0.5 rounded-lg shadow-2xs shrink-0">
                    {language === 'am' ? 'ምረጥ' : 'Upload'}
                  </span>
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => handleFilePicked(e.target.files?.[0] || null)} />
                </label>
              )}
            </div>
          </div>

          {/* Error */}
          {error && (
            <div className="bg-rose-50 border border-rose-100 rounded-xl p-2 flex items-center space-x-2">
              <AlertCircle size={14} className="text-rose-500 flex-shrink-0" />
              <p className="text-[11px] font-bold text-rose-600">{error}</p>
            </div>
          )}

          {/* Submit Button — Always clearly visible on single mobile screen & never covered by bottom navbar */}
          <button
            onClick={handleSubmit}
            disabled={submitting}
            className="w-full h-11 bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-500 hover:to-amber-600 active:scale-95 text-slate-950 font-black rounded-2xl shadow-md shadow-amber-400/25 text-sm transition-all disabled:opacity-50 flex items-center justify-center space-x-2 cursor-pointer"
          >
            {submitting ? (
              <div className="flex items-center space-x-2">
                <div className="w-4 h-4 border-2 border-slate-900 border-t-transparent rounded-full animate-spin" />
                <span>{uploadStatus || t[language].deposit.submitting}</span>
              </div>
            ) : (
              <span>{t[language].deposit.submitBtn}</span>
            )}
          </button>

          {/* Simple How to Deposit Guide Card */}
          <div className="bg-gradient-to-br from-amber-50/80 via-white to-orange-50/40 dark:from-slate-800/80 dark:via-slate-850 dark:to-slate-800/50 rounded-2xl border border-amber-200/60 dark:border-amber-500/20 p-3.5 shadow-xs">
            <div className="flex items-center justify-between mb-2.5">
              <div className="flex items-center space-x-1.5">
                <span className="text-sm">💡</span>
                <p className="text-[11px] font-black text-slate-800 dark:text-slate-100 uppercase tracking-wider">
                  {language === 'am' ? 'እንዴት ማስገባት ይቻላል?' : 'How to Deposit?'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => openVideoModal(0)}
                className="flex items-center space-x-1 text-[11px] font-black text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 px-2.5 py-0.5 rounded-full border border-rose-200/50 transition-colors"
              >
                <Play size={10} className="fill-current ml-0.5" />
                <span>{language === 'am' ? 'ቪዲዮ ይመልከቱ' : 'Watch Video'}</span>
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex items-start space-x-2.5">
                <span className="w-5 h-5 rounded-full bg-amber-400 text-slate-950 font-black text-[10px] flex items-center justify-center flex-shrink-0 mt-0.5 shadow-xs">
                  1
                </span>
                <p className="text-[11.5px] font-bold text-slate-600 dark:text-slate-300 leading-snug">
                  {language === 'am'
                    ? 'ከላይ ያለውን የሂሳብ ቁጥር ኮፒ በማድረግ ማስገባት የፈለጉትን ገንዘብ በባንክዎ ይላኩ።'
                    : 'Copy the account number above & transfer the amount you want to deposit.'}
                </p>
              </div>

              <div className="flex items-start space-x-2.5">
                <span className="w-5 h-5 rounded-full bg-amber-400 text-slate-950 font-black text-[10px] flex items-center justify-center flex-shrink-0 mt-0.5 shadow-xs">
                  2
                </span>
                <p className="text-[11.5px] font-bold text-slate-600 dark:text-slate-300 leading-snug">
                  {language === 'am'
                    ? 'ክፍያውን ከፈጸሙ በኋላ የደረሰኙን ስክሪንሾት ያንሱ ወይም የግብይቱን FT/SMS ቁጥር ይያዙ።'
                    : 'After paying, take a clear screenshot of the receipt or copy the FT / transaction reference number.'}
                </p>
              </div>

              <div className="flex items-start space-x-2.5">
                <span className="w-5 h-5 rounded-full bg-amber-400 text-slate-950 font-black text-[10px] flex items-center justify-center flex-shrink-0 mt-0.5 shadow-xs">
                  3
                </span>
                <p className="text-[11.5px] font-bold text-slate-600 dark:text-slate-300 leading-snug">
                  {language === 'am'
                    ? 'የላኩትን መጠን ያስገቡ፣ ስክሪንሾቱን በማያያዝ ወይም የ FT ቁጥር በመጻፍ "ገንዘብ አስገባ" ይጫኑ።'
                    : 'Enter the amount you sent, attach the screenshot or enter FT number, and tap Submit Deposit.'}
                </p>
              </div>
            </div>
          </div>
        </div>
        {renderVideoModal()}
      </div>
    );
  }

  // ── STEP: LIST ───────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 pb-20 relative">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 px-4 py-3 rounded-b-2xl shadow-sm border-b border-gray-100 dark:border-slate-800 flex items-center justify-between sticky top-0 z-30 h-[60px]">
        <div className="flex items-center space-x-3 min-w-0">
          <Link to="/" className="p-2 bg-slate-100 dark:bg-slate-800 rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-200 transition-colors shrink-0">
            <ArrowLeft size={18} />
          </Link>
          <div className="min-w-0">
            <h1 className="font-black text-slate-800 dark:text-slate-100 text-lg leading-tight truncate">{t[language].deposit.title}</h1>
            <p className="text-xs text-slate-400 font-semibold truncate">{t[language].deposit.selectMethod}</p>
          </div>
        </div>

        {/* Video Guide Button */}
        <div className="relative shrink-0 ml-2">
          {highlightGuideBtn && (
            <div className="absolute -bottom-8 right-0 z-40 whitespace-nowrap bg-gradient-to-r from-red-600 via-rose-500 to-amber-500 text-white text-[9.5px] font-black px-2.5 py-0.5 rounded-full shadow-lg shadow-red-500/50 flex items-center space-x-1 animate-bounce">
              <Sparkles size={10} className="text-amber-300" />
              <span>Rewatch guide here!</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => openVideoModal(0)}
            className={`relative flex items-center space-x-1.5 px-3 py-1.5 rounded-full bg-gradient-to-r from-red-600 via-rose-500 to-amber-500 hover:from-red-500 hover:to-amber-400 text-white shadow-md shadow-red-500/25 active:scale-95 transition-all text-xs font-black border border-white/20 ${
              highlightGuideBtn ? 'ring-4 ring-red-500 ring-offset-2 scale-105 shadow-xl shadow-red-500/40 animate-pulse' : ''
            }`}
          >
            <span className="relative flex h-4 w-4 items-center justify-center rounded-full bg-white/25 text-white">
              <Play size={9} className="fill-white ml-0.5" />
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-40 duration-1000" />
            </span>
            <span className="text-[11px] font-black tracking-wide whitespace-nowrap">
              {language === 'am' ? 'የቪዲዮ መመሪያ' : 'Video Guide'}
            </span>
          </button>
        </div>
      </div>

      {/* OVERLAY OVER AVAILABLE METHODS SECTION (CLEAN WHITE THEME - NEVER COVERS NAV BAR) */}
      {showDepositPopup && depositVideos.length > 0 && (
        <div 
          style={{
            top: '60px',
            bottom: 'calc(4rem + env(safe-area-inset-bottom, 0px))',
          }}
          className={`fixed inset-x-0 z-30 bg-white flex flex-col justify-between overflow-hidden shadow-xl transition-all duration-300 ${
            isClosingDepositVideo ? 'opacity-0 scale-95 pointer-events-none' : 'opacity-100 scale-100 animate-fadeIn'
          }`}
          onClick={() => handleCloseDepositPopup(false)}
        >
          {/* Top Controls: Sound Toggle and Close Button */}
          <div className="p-3 pb-1.5 flex items-center justify-between shrink-0 bg-white border-b border-slate-100/80 z-20">
            <button
              type="button"
              onClick={toggleInlineSound}
              className={`flex items-center space-x-1.5 px-3.5 py-1.5 rounded-full text-xs font-black shadow-md border transition-all active:scale-95 ${
                isMuted 
                  ? 'bg-rose-500 text-white border-rose-400' 
                  : 'bg-emerald-600 text-white border-emerald-500 shadow-emerald-600/20'
              }`}
            >
              {isMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
              <span>{isMuted ? (language === 'am' ? 'ድምጽ አጥፋ' : 'Sound OFF') : (language === 'am' ? 'ድምጽ በርቷል 🔊' : 'Sound ON 🔊')}</span>
            </button>

            <button
              type="button"
              onClick={() => handleCloseDepositPopup(false)}
              className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 active:scale-90 text-slate-700 flex items-center justify-center shadow-sm border border-slate-200 transition-all"
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>

          {/* Full Video Container - Clean White Background */}
          <div 
            className="flex-1 min-h-0 relative w-full flex items-center justify-center bg-white overflow-hidden p-2"
            onClick={(e) => {
              e.stopPropagation();
              if (inlineVideoRef.current && inlineVideoRef.current.muted) {
                inlineVideoRef.current.muted = false;
                inlineVideoRef.current.volume = 1.0;
                setIsMuted(false);
              }
            }}
          >
            <video
              ref={inlineVideoRef}
              src={depositVideos[0].video_url}
              poster={depositVideos[0].thumbnail_url || undefined}
              controls
              playsInline
              autoPlay
              onEnded={() => handleCloseDepositPopup(true)}
              className="w-full h-full max-h-full object-contain bg-white rounded-xl"
            >
              Your browser does not support video playback.
            </video>
          </div>

          {/* Centered Attractive Action Button (Redesigned & Guaranteed 100% Visible Above Bottom Nav) */}
          <div 
            className="p-3.5 pb-3.5 sm:pb-4 bg-white/95 backdrop-blur-md border-t border-slate-100 flex flex-col items-center justify-center shrink-0 z-20 shadow-[0_-8px_24px_rgba(0,0,0,0.08)]"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => handleCloseDepositPopup(false)}
              className="w-full max-w-sm py-3.5 px-6 bg-gradient-to-r from-red-600 via-rose-600 to-amber-500 hover:from-red-500 hover:to-amber-400 active:scale-95 text-white font-black text-sm sm:text-base rounded-2xl shadow-xl shadow-red-500/35 transition-all flex items-center justify-center border border-white/25 tracking-wide ring-2 ring-red-500/20"
            >
              <span>{language === 'am' ? 'ተረድቻለሁ • ክፍያ ልፈጽም' : "Got it, Let's Deposit!"}</span>
            </button>
          </div>
        </div>
      )}

      <div className="p-4 space-y-3">
        {loading ? (
          <div className="grid grid-cols-2 gap-3 mt-1">
            {[1, 2, 3, 4].map(i => (
              <div key={i} className="bg-white dark:bg-slate-900 rounded-3xl h-28 animate-pulse border border-slate-100 dark:border-slate-800" />
            ))}
          </div>
        ) : methods.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-gray-100 dark:border-slate-800 p-10 text-center mt-4">
            <p className="text-slate-500 dark:text-slate-400 font-medium">No deposit methods available.</p>
            <p className="text-xs text-slate-400 mt-1">Please check back later.</p>
          </div>
        ) : (
          <>
            {renderSessionTimerBanner()}
            <div className="flex items-center justify-between px-1 pt-1">
              <p className="text-[11px] font-black text-slate-400 tracking-widest uppercase">
                {t[language].deposit.availableMethods}
              </p>
              <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-0.5 rounded-full border border-amber-200/50">
                {methods.length} {language === 'am' ? 'መንገዶች' : 'Methods'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:gap-3.5 pt-1">
              {methods.map((method) => (
                <button
                  key={method.id}
                  onClick={() => selectMethod(method)}
                  className="group relative flex flex-col items-center justify-center p-3 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/70 dark:border-slate-800/80 shadow-[0_2px_12px_rgba(0,0,0,0.03)] hover:shadow-md hover:border-amber-400 dark:hover:border-amber-500 active:scale-95 transition-all duration-200 overflow-hidden min-h-[112px] space-y-1.5"
                >
                  {method.logo_url ? (
                    <img
                      src={method.logo_url}
                      alt={typeLabels[method.type] || method.name}
                      className="max-h-11 max-w-[78%] object-contain drop-shadow-xs group-hover:scale-105 transition-transform duration-200"
                    />
                  ) : (
                    <div className="text-slate-500 dark:text-slate-300 text-xs font-black uppercase">
                      {method.type}
                    </div>
                  )}
                  <div className="w-full text-center px-1">
                    <p className="text-[11px] font-black text-slate-800 dark:text-slate-100 truncate leading-tight">
                      {method.name}
                    </p>
                    <p className="text-[9.5px] font-bold text-slate-400 truncate leading-tight">
                      {typeLabels[method.type] || method.type}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      {renderVideoModal()}
    </div>
  );
}
