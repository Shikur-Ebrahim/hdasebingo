import { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Radio,
  Plus,
  RefreshCw,
  Send,
  Clock,
  Trash2,
  Image as ImageIcon,
  Edit2,
  CheckCircle2,
  Loader2,
  AlertCircle,
  MessageSquare,
  X,
  Video,
  Film,
  AtSign,
  Calendar,
  Sparkles,
  Users,
  Megaphone,
  ChevronLeft,
  ChevronRight,
  Zap,
  Smartphone,
  Download,
} from 'lucide-react';
import WebApp from '@twa-dev/sdk';
import { getAuthHeaders } from '../lib/api';
import { fastUploadMediaFile, inferMediaMimeType, MAX_UPLOAD_BYTES } from '../lib/fastMediaUpload';

const API_URL = import.meta.env.VITE_API_URL || '/api';
const MAX_BROADCAST_IMAGES = 5;

type SendTo = 'bot' | 'channel' | 'both' | 'app' | 'all_app' | 'home' | 'deposit';
type PostStatus = 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed';
type MediaType = 'image' | 'video' | 'file' | null;
type FilterTab = 'all' | 'app' | 'home' | 'deposit' | 'sent' | 'scheduled' | 'draft' | 'failed';

const DEFAULT_APK_TITLE = '📲 የህዳሴ ቢንጎ ሞባይል አፕ (APK)';
const DEFAULT_APK_BODY =
  '🎉 *አዲሱ የህዳሴ ቢንጎ የሞባይል አፕሊኬሽን ደርሷል!*\n\n' +
  '⚡ በፍጥነት፣ ያለምንም መቆራረጥ እና ቀላል አጠቃቀም በቀጥታ ከስልክዎ ላይ ይጫወቱ።\n' +
  '📲 ከላይ ያለውን የ APK ፋይል በመጫን አፑን አውርደው በቀጥታ ይጫኑና መጫወት ይጀምሩ!\n\n' +
  '🏆 ዕድልዎን አሁኑኑ ይሞክሩ!';

interface BroadcastMediaItem {
  url: string;
  key: string | null;
  type: 'image' | 'video' | 'file';
  name?: string | null;
}

interface MediaAttachment {
  localId: string;
  previewUrl: string;
  url: string | null;
  key: string | null;
  type: 'image' | 'video' | 'file';
  name?: string | null;
  uploading: boolean;
  progress: number;
  speedBps?: number;
  fileSize?: number;
  error?: string | null;
}

interface BroadcastPost {
  id: string;
  title: string;
  body: string;
  media_url: string | null;
  media_key: string | null;
  media_type: MediaType;
  media_items?: BroadcastMediaItem[];
  send_to: SendTo;
  channel_id: string | null;
  popup_max_views?: number;
  popup_auto_close_seconds?: number;
  is_active_home_popup?: boolean;
  status: PostStatus;
  scheduled_at: string | null;
  sent_at: string | null;
  sent_count: number;
  failed_count: number;
  error_message: string | null;
  created_at: string;
}

const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';

const STATUS_CONFIG: Record<PostStatus, { label: string; badgeCls: string; dotCls: string }> = {
  draft:     { label: 'Draft',     badgeCls: 'bg-slate-100 text-slate-700 border-slate-200', dotCls: 'bg-slate-400' },
  scheduled: { label: 'Scheduled', badgeCls: 'bg-blue-50 text-blue-700 border-blue-200',     dotCls: 'bg-blue-500' },
  sending:   { label: 'Sending…',  badgeCls: 'bg-amber-50 text-amber-700 border-amber-200',  dotCls: 'bg-amber-500 animate-ping' },
  sent:      { label: 'Delivered', badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200', dotCls: 'bg-emerald-500' },
  failed:    { label: 'Failed',    badgeCls: 'bg-rose-50 text-rose-700 border-rose-200',     dotCls: 'bg-rose-500' },
};

const AUDIENCE_OPTIONS: { value: SendTo; label: string; sub: string; icon: any }[] = [
  { value: 'all_app', label: 'All + App',     sub: 'Bot, Channel & APK Push',  icon: Zap },
  { value: 'both',    label: 'Bot + Channel', sub: 'All players & @hdasebingo', icon: Megaphone },
  { value: 'bot',     label: 'Bot Only',      sub: 'All registered players',   icon: Users },
  { value: 'channel', label: 'Channel Only',  sub: 'Public Telegram channel',  icon: AtSign },
  { value: 'app',     label: 'Mobile App',    sub: 'APK Push Notifications',   icon: Smartphone },
  { value: 'home',    label: 'Home Popup',    sub: 'Full image popup on Home', icon: ImageIcon },
  { value: 'deposit', label: 'Deposit Popup', sub: 'Image popup on Deposit',   icon: ImageIcon },
];

export default function AdminBroadcast() {
  const navigate = useNavigate();
  const [posts, setPosts] = useState<BroadcastPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeFilter, setActiveFilter] = useState<FilterTab>('all');
  const [defaultChannel, setDefaultChannel] = useState('@hdasebingo');
  const [showForm, setShowForm] = useState(false);
  const [editPost, setEditPost] = useState<BroadcastPost | null>(null);

  // Form states
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [sendTo, setSendTo] = useState<SendTo>('all_app');
  const [channelId, setChannelId] = useState('@hdasebingo');
  const [popupMaxViews, setPopupMaxViews] = useState<number>(1);
  const [popupAutoCloseSeconds, setPopupAutoCloseSeconds] = useState<number>(15);
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduledAt, setScheduledAt] = useState('');
  const [mediaItems, setMediaItems] = useState<MediaAttachment[]>([]);
  const [saving, setSaving] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const apkInputRef = useRef<HTMLInputElement>(null);
  const uploadAbortRefs = useRef<Record<string, { cancelled: boolean; abortFn?: () => void }>>({});

  const isAnyUploading = mediaItems.some((m) => m.uploading);
  const activeMediaType: MediaType = mediaItems[0]?.type ?? null;

  const fetchPosts = async () => {
    setLoading(true);
    try {
      const r = await fetch(`${API_URL}/broadcast`, { headers: getAuthHeaders(false) });
      const d = await r.json();
      setPosts(d.posts || []);
    } catch {
      setError('Failed to load broadcast posts');
    } finally {
      setLoading(false);
    }
  };

  const fetchDefaultChannel = async () => {
    try {
      const r = await fetch(`${API_URL}/broadcast/channel-default`, { headers: getAuthHeaders(false) });
      const d = await r.json();
      if (d.defaultChannel) {
        setDefaultChannel(d.defaultChannel);
        setChannelId(d.defaultChannel);
      }
    } catch {
      // silent
    }
  };

  useEffect(() => {
    fetchPosts();
    fetchDefaultChannel();
  }, []);

  // Auto-refresh when any post is currently sending
  useEffect(() => {
    const hasSending = posts.some(p => p.status === 'sending');
    if (!hasSending) return;
    const t = setTimeout(() => fetchPosts(), 6000);
    return () => clearTimeout(t);
  }, [posts]);

  // Filtered posts
  const filteredPosts = useMemo(() => {
    if (activeFilter === 'all') return posts;
    if (activeFilter === 'app') return posts.filter(p => p.send_to === 'app' || p.send_to === 'all_app');
    if (activeFilter === 'home') return posts.filter(p => p.send_to === 'home');
    if (activeFilter === 'deposit') return posts.filter(p => p.send_to === 'deposit');
    return posts.filter(p => p.status === activeFilter);
  }, [posts, activeFilter]);

  // Counts for tabs
  const counts = useMemo(() => {
    return {
      all: posts.length,
      app: posts.filter(p => p.send_to === 'app' || p.send_to === 'all_app').length,
      home: posts.filter(p => p.send_to === 'home').length,
      deposit: posts.filter(p => p.send_to === 'deposit').length,
      sent: posts.filter(p => p.status === 'sent').length,
      scheduled: posts.filter(p => p.status === 'scheduled').length,
      draft: posts.filter(p => p.status === 'draft').length,
      failed: posts.filter(p => p.status === 'failed').length,
    };
  }, [posts]);

  const cancelAllActiveUploads = () => {
    Object.values(uploadAbortRefs.current).forEach((ctrl) => {
      ctrl.cancelled = true;
      ctrl.abortFn?.();
    });
    uploadAbortRefs.current = {};
  };

  const resetForm = () => {
    cancelAllActiveUploads();
    setTitle('');
    setBody('');
    setSendTo('all_app');
    setChannelId(defaultChannel || '@hdasebingo');
    setPopupMaxViews(1);
    setPopupAutoCloseSeconds(15);
    setScheduleEnabled(false);
    setScheduledAt('');
    setMediaItems([]);
    setError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const openCreateForm = () => {
    setEditPost(null);
    resetForm();
    setShowForm(true);
  };

  const openEditForm = (post: BroadcastPost) => {
    cancelAllActiveUploads();
    setEditPost(post);
    setTitle(post.title || '');
    setBody(post.body);
    setSendTo(post.send_to);
    setChannelId(post.channel_id || defaultChannel || '@hdasebingo');
    setPopupMaxViews(post.popup_max_views && post.popup_max_views >= 1 ? post.popup_max_views : 1);
    setPopupAutoCloseSeconds(post.popup_auto_close_seconds && post.popup_auto_close_seconds >= 5 ? post.popup_auto_close_seconds : 15);
    setScheduleEnabled(Boolean(post.scheduled_at));
    setScheduledAt(post.scheduled_at ? post.scheduled_at.slice(0, 16) : '');
    const hydrated: BroadcastMediaItem[] =
      post.media_items && post.media_items.length > 0
        ? post.media_items
        : post.media_url
        ? [
            {
              url: post.media_url,
              key: post.media_key || null,
              type: post.media_type === 'video' ? 'video' : post.media_type === 'file' ? 'file' : 'image',
            },
          ]
        : [];
    setMediaItems(
      hydrated.map((m, idx) => ({
        localId: `existing-${idx}-${Date.now()}`,
        previewUrl: m.url,
        url: m.url,
        key: m.key || null,
        type: m.type,
        name: m.name || null,
        uploading: false,
        progress: 100,
        error: null,
      }))
    );
    setError('');
    setShowForm(true);
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []);
    if (e.target) e.target.value = '';
    if (selectedFiles.length === 0) return;

    setError('');
    const currentImages = mediaItems.filter((m) => m.type === 'image');
    const currentHasVideo = mediaItems.some((m) => m.type === 'video');
    const currentHasFile = mediaItems.some((m) => m.type === 'file');

    const acceptedTasks: Array<{ file: File; attachment: MediaAttachment }> = [];
    const warnings: string[] = [];

    for (const file of selectedFiles) {
      const mime = inferMediaMimeType(file);
      const isApk =
        file.name.toLowerCase().endsWith('.apk') ||
        mime === 'application/vnd.android.package-archive';
      const isVideo = mime.startsWith('video/');
      const isImage = mime.startsWith('image/');

      if (!isVideo && !isImage && !isApk) {
        warnings.push(`"${file.name}" is not a supported image, video, or APK file.`);
        continue;
      }

      if (file.size > MAX_UPLOAD_BYTES) {
        warnings.push(`"${file.name}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB (max 100 MB).`);
        continue;
      }

      if (isApk) {
        if (sendTo === 'home' || sendTo === 'deposit') {
          warnings.push('APK files can only be sent to Bot / Channel audiences.');
          continue;
        }
        if (currentImages.length > 0 || currentHasVideo || acceptedTasks.length > 0) {
          warnings.push('Clear existing media first to attach an APK file.');
          continue;
        }
        if (currentHasFile || acceptedTasks.some((t) => t.attachment.type === 'file')) {
          warnings.push('Only 1 APK file can be attached per broadcast.');
          continue;
        }
        const localId = `apk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        acceptedTasks.push({
          file,
          attachment: {
            localId,
            previewUrl: '',
            url: null,
            key: null,
            type: 'file',
            name: file.name,
            uploading: true,
            progress: 0,
            fileSize: file.size,
            error: null,
          },
        });
        // Auto-fill attractive Amharic mobile app install title & body so admin doesn't have to type it
        setTitle((prev) => (prev.trim() ? prev : DEFAULT_APK_TITLE));
        setBody((prev) => (prev.trim() ? prev : DEFAULT_APK_BODY));
        continue;
      }

      if (currentHasFile) {
        warnings.push('Remove the APK file first to attach images or a video.');
        continue;
      }

      if (isVideo) {
        if (currentImages.length > 0 || acceptedTasks.some((t) => t.attachment.type === 'image')) {
          warnings.push('Cannot mix video with images. Clear images first to attach a video.');
          continue;
        }
        if (currentHasVideo || acceptedTasks.some((t) => t.attachment.type === 'video')) {
          warnings.push('Only 1 video can be attached per broadcast.');
          continue;
        }
        const localId = `vid-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        acceptedTasks.push({
          file,
          attachment: {
            localId,
            previewUrl: URL.createObjectURL(file),
            url: null,
            key: null,
            type: 'video',
            uploading: true,
            progress: 0,
            fileSize: file.size,
            error: null,
          },
        });
      } else {
        if (currentHasVideo) {
          warnings.push('Remove the video first to attach images.');
          continue;
        }
        const totalAfter = currentImages.length + acceptedTasks.length;
        if (totalAfter >= MAX_BROADCAST_IMAGES) {
          warnings.push(`Maximum ${MAX_BROADCAST_IMAGES} images can be attached to one post.`);
          break;
        }
        const localId = `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        acceptedTasks.push({
          file,
          attachment: {
            localId,
            previewUrl: URL.createObjectURL(file),
            url: null,
            key: null,
            type: 'image',
            uploading: true,
            progress: 0,
            fileSize: file.size,
            error: null,
          },
        });
      }
    }

    if (warnings.length > 0) {
      setError(warnings[0]);
    }
    if (acceptedTasks.length === 0) return;

    setMediaItems((prev) => [...prev, ...acceptedTasks.map((t) => t.attachment)]);

    // Upload all selected files concurrently for fast multi-image posting
    await Promise.all(
      acceptedTasks.map(async ({ file, attachment }) => {
        const ctrl: { cancelled: boolean; abortFn?: () => void } = { cancelled: false };
        uploadAbortRefs.current[attachment.localId] = ctrl;

        try {
          const uploaded = await fastUploadMediaFile(file, {
            scope: 'broadcast',
            optimizeLargeImage: true,
            abortController: {
              get cancelled() {
                return ctrl.cancelled;
              },
              registerAbort: (fn) => {
                ctrl.abortFn = fn;
              },
            },
            onProgress: (info) => {
              setMediaItems((prev) =>
                prev.map((m) =>
                  m.localId === attachment.localId
                    ? { ...m, progress: info.percent, speedBps: info.speedBps }
                    : m
                )
              );
            },
          });

          if (!ctrl.cancelled) {
            setMediaItems((prev) =>
              prev.map((m) =>
                m.localId === attachment.localId
                  ? {
                      ...m,
                      url: uploaded.url,
                      key: uploaded.key,
                      type: uploaded.type,
                      uploading: false,
                      progress: 100,
                      error: null,
                    }
                  : m
              )
            );
          }
        } catch (err: any) {
          if (!ctrl.cancelled) {
            setMediaItems((prev) =>
              prev.map((m) =>
                m.localId === attachment.localId
                  ? { ...m, uploading: false, error: err?.message || 'Upload failed' }
                  : m
              )
            );
            setError((prevErr) => prevErr || `Upload failed: ${err?.message || 'Network error'}`);
          }
        } finally {
          delete uploadAbortRefs.current[attachment.localId];
        }
      })
    );
  };

  const removeMediaItem = (localId: string) => {
    const ctrl = uploadAbortRefs.current[localId];
    if (ctrl) {
      ctrl.cancelled = true;
      ctrl.abortFn?.();
      delete uploadAbortRefs.current[localId];
    }
    setMediaItems((prev) => prev.filter((m) => m.localId !== localId));
  };

  const moveMediaItem = (idx: number, direction: -1 | 1) => {
    setMediaItems((prev) => {
      const target = idx + direction;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  };

  const removeAllMedia = () => {
    cancelAllActiveUploads();
    setMediaItems([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (apkInputRef.current) apkInputRef.current.value = '';
  };

  const handleSave = async (autoSendImmediately: boolean = false) => {
    const isPopup = sendTo === 'home' || sendTo === 'deposit';
    if (isPopup) {
      const hasImage = mediaItems.some((m) => m.type === 'image');
      if (!hasImage) {
        setError(`Please upload an image for the ${sendTo === 'deposit' ? 'Deposit' : 'Home'} Popup`);
        return;
      }
    } else if (!body.trim()) {
      setError('Message text is required');
      return;
    }
    if (isAnyUploading) {
      setError('Please wait for all media uploads to finish');
      return;
    }
    const failedItem = mediaItems.find((m) => m.error || !m.url);
    if (failedItem) {
      setError('Remove failed attachments before saving or sending');
      return;
    }
    if (scheduleEnabled && !scheduledAt && !autoSendImmediately) {
      setError('Please select scheduled date and time');
      return;
    }

    setSaving(true);
    setError('');

    try {
      const targetChannel = (sendTo === 'channel' || sendTo === 'both' || sendTo === 'all_app')
        ? (channelId.trim() || defaultChannel || '@hdasebingo')
        : null;

      const readyMedia: BroadcastMediaItem[] = mediaItems
        .filter((m) => Boolean(m.url))
        .map((m) => ({
          url: m.url!,
          key: m.key || null,
          type: m.type,
          ...(m.name ? { name: m.name } : {}),
        }));

      const payload = {
        title: title.trim(),
        body: body.trim() || (isPopup ? (title.trim() || (sendTo === 'deposit' ? 'Deposit Popup' : 'Home Popup')) : ''),
        media_items: readyMedia,
        media_url: readyMedia[0]?.url || null,
        media_key: readyMedia[0]?.key || null,
        media_type: readyMedia[0]?.type || null,
        send_to: sendTo,
        channel_id: targetChannel,
        popup_max_views: isPopup ? popupMaxViews : undefined,
        popup_auto_close_seconds: isPopup ? popupAutoCloseSeconds : undefined,
        scheduled_at: (scheduleEnabled && !autoSendImmediately) ? new Date(scheduledAt).toISOString() : null,
      };

      const url = editPost ? `${API_URL}/broadcast/${editPost.id}` : `${API_URL}/broadcast`;
      const method = editPost ? 'PUT' : 'POST';

      const r = await fetch(url, {
        method,
        headers: getAuthHeaders(true),
        body: JSON.stringify(payload),
      });
      const d = await r.json();

      if (!r.ok) {
        setError(d.error || 'Failed to save post');
        return;
      }

      const savedId = editPost ? editPost.id : d.post?.id;

      if (autoSendImmediately && savedId) {
        await handleSend(savedId);
      }

      setShowForm(false);
      resetForm();
      fetchPosts();
    } catch (err: any) {
      setError(err.message || 'Error saving broadcast post');
    } finally {
      setSaving(false);
    }
  };

  const handleSend = async (postId: string) => {
    setSendingId(postId);
    setError('');
    try {
      const r = await fetch(`${API_URL}/broadcast/${postId}/send`, {
        method: 'POST',
        headers: getAuthHeaders(false),
      });
      const d = await r.json();
      if (!r.ok) {
        setError(d.error || 'Failed to send broadcast');
        return;
      }
      setPosts(prev => prev.map(p => p.id === postId ? { ...p, status: 'sending' } : p));
      setTimeout(() => fetchPosts(), 2500);
    } catch (err: any) {
      setError(err.message || 'Send error');
    } finally {
      setSendingId(null);
    }
  };

  const handleDelete = async (postId: string) => {
    const target = posts.find((p) => p.id === postId);
    const isSentToTg =
      target &&
      target.status === 'sent' &&
      (target.send_to === 'bot' || target.send_to === 'channel' || target.send_to === 'both' || target.send_to === 'all_app');
    const msg = isSentToTg
      ? 'Delete this post completely from Telegram (Channel/Group & all users who received it within 48h) and from Admin?'
      : 'Are you sure you want to delete this broadcast post?';
    if (!confirm(msg)) return;
    try {
      const r = await fetch(`${API_URL}/broadcast/${postId}`, {
        method: 'DELETE',
        headers: getAuthHeaders(false),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        setPosts(prev => prev.filter(p => p.id !== postId));
        if (isSentToTg && typeof d.deleted_from_telegram === 'number' && d.deleted_from_telegram > 0) {
          alert(`✅ Deleted from Telegram (${d.deleted_from_telegram} message${d.deleted_from_telegram === 1 ? '' : 's'} removed).`);
        }
      } else {
        setError(d.error || 'Failed to delete broadcast post');
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  const fmtDate = (d: string | null) => {
    if (!d) return '—';
    const date = new Date(d);
    return date.toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  // ── FORM VIEW (Mobile First) ───────────────────────────────────────────────
  if (showForm) {
    const isMedia = mediaItems.length > 0;
    const isApkAttachment = activeMediaType === 'file';
    const maxChars = isMedia ? 1024 : 4096;
    const isOverLimit = body.length > maxChars;
    const canAddMoreImages = activeMediaType !== 'video' && !isApkAttachment && mediaItems.length < MAX_BROADCAST_IMAGES;

    return (
      <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
        <div>
          {/* Mobile Top Header */}
          <div className="bg-white border-b border-slate-100 px-4 pt-4 pb-3 flex items-center justify-between sticky top-0 z-20">
            <button
              onClick={() => { setShowForm(false); resetForm(); }}
              className="w-9 h-9 flex items-center justify-center rounded-xl bg-slate-100 active:bg-slate-200 text-slate-700 active:scale-95 transition-all"
            >
              <ArrowLeft size={18} />
            </button>
            <div className="flex items-center space-x-2">
              <Radio size={17} className="text-amber-500" />
              <span className="font-bold text-slate-800 text-sm">
                {editPost ? 'Edit Broadcast' : 'New Broadcast'}
              </span>
            </div>
            <button
              onClick={() => { setShowForm(false); resetForm(); }}
              className="w-9 h-9 flex items-center justify-center rounded-xl bg-slate-100 active:bg-slate-200 text-slate-600 active:scale-95 transition-all"
            >
              <X size={17} />
            </button>
          </div>

          <div className="p-3.5 space-y-3.5 max-w-lg mx-auto pb-28">
            {/* Error banner */}
            {error && (
              <div className="flex items-center space-x-2 bg-rose-50 border border-rose-200 rounded-2xl p-3 text-rose-700 text-xs font-semibold">
                <AlertCircle size={16} className="shrink-0" />
                <span className="flex-1">{error}</span>
                <button onClick={() => setError('')}><X size={14} /></button>
              </div>
            )}

            {/* Target Audience Segmented Buttons */}
            <div className="bg-white rounded-2xl p-3.5 border border-slate-100 shadow-sm space-y-2">
              <label className="text-[11px] font-bold text-slate-500">Target Audience</label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {AUDIENCE_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const selected = sendTo === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setSendTo(opt.value)}
                      className={`flex flex-col items-center justify-center py-2.5 px-2 rounded-xl border text-center transition-all active:scale-95 ${
                        selected
                          ? 'bg-amber-500 border-amber-500 text-white shadow-sm'
                          : 'bg-slate-50 border-slate-200/70 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Icon size={16} className={selected ? 'text-white mb-1' : 'text-slate-500 mb-1'} />
                      <span className="text-[11px] font-bold leading-tight">{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Home / Deposit Popup Display Times & Timer selector */}
              {(sendTo === 'home' || sendTo === 'deposit') && (
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-700">Popup Display Times (per user)</span>
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                      {popupMaxViews}× {popupMaxViews === 1 ? 'time' : 'times'}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[1, 2, 3, 5].map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => setPopupMaxViews(cnt)}
                        className={`py-1.5 rounded-xl text-[11px] font-black border transition-all active:scale-95 ${
                          popupMaxViews === cnt
                            ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {cnt}×
                      </button>
                    ))}
                  </div>
                  <div className="pt-1.5 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-700">Auto-Close Timer (seconds)</span>
                      <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                        {popupAutoCloseSeconds}s
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {[10, 15, 30, 60].map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => setPopupAutoCloseSeconds(sec)}
                          className={`py-1.5 rounded-xl text-[11px] font-black border transition-all active:scale-95 ${
                            popupAutoCloseSeconds === sec
                              ? 'bg-blue-600 border-blue-600 text-white shadow-sm'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {sec}s
                        </button>
                      ))}
                    </div>
                    <input
                      type="number"
                      min={5}
                      max={300}
                      value={popupAutoCloseSeconds}
                      onChange={(e) => {
                        const v = Math.floor(Number(e.target.value));
                        if (Number.isFinite(v)) setPopupAutoCloseSeconds(Math.max(5, Math.min(300, v)));
                      }}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400"
                      placeholder="Custom seconds (5–300)"
                    />
                  </div>
                  <p className="text-[10px] text-slate-500 leading-relaxed">
                    Displays as a <strong>borderless full image</strong> on the <strong>{sendTo === 'deposit' ? 'Deposit' : 'Home'}</strong> screen when users open it, with an <strong>X</strong> close button and <strong>{popupAutoCloseSeconds}s auto-close</strong>. Multiple images show one after another (first saved first). Editing keeps previous viewers from seeing it again; delete and save a new post to show it to everyone.
                  </p>
                </div>
              )}

              {/* Telegram Channel handle input if channel or both */}
              {(sendTo === 'channel' || sendTo === 'both' || sendTo === 'all_app') && (
                <div className="pt-2 border-t border-slate-100 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-600">Telegram Channel Username</span>
                    <button
                      type="button"
                      onClick={() => setChannelId('@hdasebingo')}
                      className="text-[10px] font-bold text-indigo-600 active:underline"
                    >
                      Use @hdasebingo
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type="text"
                      value={channelId}
                      onChange={e => setChannelId(e.target.value)}
                      placeholder="@hdasebingo"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
                    />
                  </div>
                  <p className="text-[10px] text-slate-400 leading-relaxed">
                    Make sure the Telegram bot is an <strong>Administrator</strong> in the channel with permission to post.
                  </p>
                </div>
              )}
            </div>

            {/* Media Upload Area (Up to 5 Images or 1 Video, Max 100 MB each) */}
            <div className="bg-white rounded-2xl p-3.5 border border-slate-100 shadow-sm space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <label className="text-[11px] font-bold text-slate-600">Photos, Video or APK App</label>
                  <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200/70">
                    {activeMediaType === 'file'
                      ? '1 APK File'
                      : activeMediaType === 'video'
                      ? '1 Video'
                      : `${mediaItems.length} / ${MAX_BROADCAST_IMAGES} Images`}
                  </span>
                </div>
                {mediaItems.length > 0 && (
                  <button
                    type="button"
                    onClick={removeAllMedia}
                    className="text-[10px] font-bold text-rose-600 flex items-center space-x-1"
                  >
                    <Trash2 size={12} />
                    <span>Clear All</span>
                  </button>
                )}
              </div>

              {mediaItems.length > 0 ? (
                activeMediaType === 'file' ? (
                  <div className="relative rounded-xl overflow-hidden border border-emerald-200 bg-gradient-to-br from-emerald-50 to-teal-50 p-3.5">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                        <Smartphone size={24} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-black text-slate-800 truncate">
                          {mediaItems[0].name || 'HdaseBingo.apk'}
                        </p>
                        <p className="text-[10px] font-bold text-emerald-700 mt-0.5">
                          Android APK •{' '}
                          {mediaItems[0].fileSize
                            ? `${(mediaItems[0].fileSize / (1024 * 1024)).toFixed(1)} MB`
                            : 'Ready to send'}
                        </p>
                        <p className="text-[10px] text-slate-500 mt-0.5">
                          Includes <strong className="text-emerald-700">"📲 አሁን ጫን"</strong> button & Amharic text
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeMediaItem(mediaItems[0].localId)}
                        className="w-7 h-7 rounded-full bg-white hover:bg-rose-50 text-slate-600 hover:text-rose-600 border border-slate-200 flex items-center justify-center shrink-0"
                        aria-label="Remove APK"
                      >
                        <X size={14} />
                      </button>
                    </div>
                    {mediaItems[0].uploading && (
                      <div className="mt-3 space-y-1.5">
                        <div className="flex items-center justify-between text-[10px] font-bold text-emerald-800">
                          <span className="flex items-center gap-1">
                            <Loader2 size={12} className="animate-spin" />
                            Uploading APK...
                          </span>
                          <span>
                            {mediaItems[0].progress}%
                            {mediaItems[0].speedBps ? ` • ${(mediaItems[0].speedBps / (1024 * 1024)).toFixed(1)} MB/s` : ''}
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-emerald-200/80 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-emerald-600 rounded-full transition-all"
                            style={{ width: `${mediaItems[0].progress}%` }}
                          />
                        </div>
                      </div>
                    )}
                    {mediaItems[0].error && !mediaItems[0].uploading && (
                      <p className="mt-2 text-[10px] font-bold text-rose-600 flex items-center gap-1">
                        <AlertCircle size={12} />
                        {mediaItems[0].error}
                      </p>
                    )}
                  </div>
                ) : activeMediaType === 'video' ? (
                  <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-900">
                    <div className="relative w-full h-44 flex items-center justify-center">
                      <video src={mediaItems[0].previewUrl} className="h-full w-full object-cover" muted playsInline />
                      <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                        <div className="bg-black/60 rounded-full p-2.5">
                          <Film size={22} className="text-white" />
                        </div>
                      </div>
                      <span className="absolute bottom-2 left-2 text-[10px] font-bold px-2 py-0.5 rounded-md bg-purple-600 text-white shadow">
                        Video
                      </span>
                      <button
                        type="button"
                        onClick={() => removeMediaItem(mediaItems[0].localId)}
                        className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/70 text-white flex items-center justify-center"
                      >
                        <X size={14} />
                      </button>
                    </div>
                    {mediaItems[0].uploading && (
                      <div className="absolute inset-0 bg-black/65 flex flex-col items-center justify-center space-y-2 p-4">
                        <Loader2 size={24} className="text-white animate-spin" />
                        <span className="text-white text-xs font-bold">
                          {mediaItems[0].progress}% uploading
                          {mediaItems[0].speedBps ? ` • ${(mediaItems[0].speedBps / (1024 * 1024)).toFixed(1)} MB/s` : '...'}
                        </span>
                        <div className="w-full max-w-[200px] h-1.5 bg-white/30 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-amber-400 rounded-full transition-all"
                            style={{ width: `${mediaItems[0].progress}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {mediaItems.map((item, idx) => (
                        <div
                          key={item.localId}
                          className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100 aspect-square"
                        >
                          <img src={item.previewUrl} alt={`upload-${idx + 1}`} className="w-full h-full object-cover" />

                          {/* Order badge (#1 gets Telegram caption) */}
                          <span className="absolute top-1.5 left-1.5 text-[9px] font-black px-1.5 py-0.5 rounded-md bg-black/70 text-white">
                            {idx === 0 && mediaItems.length > 1 ? '#1 Cover' : `#${idx + 1}`}
                          </span>

                          {/* Remove button */}
                          <button
                            type="button"
                            onClick={() => removeMediaItem(item.localId)}
                            className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/70 hover:bg-rose-600 text-white flex items-center justify-center active:scale-90 transition-all"
                            aria-label="Remove image"
                          >
                            <X size={12} />
                          </button>

                          {/* Reorder arrows when multiple photos */}
                          {mediaItems.length > 1 && !item.uploading && (
                            <div className="absolute bottom-1.5 left-1.5 flex items-center space-x-1">
                              {idx > 0 && (
                                <button
                                  type="button"
                                  onClick={() => moveMediaItem(idx, -1)}
                                  className="w-6 h-6 rounded-lg bg-black/65 text-white flex items-center justify-center active:scale-90"
                                  aria-label="Move left"
                                >
                                  <ChevronLeft size={12} />
                                </button>
                              )}
                              {idx < mediaItems.length - 1 && (
                                <button
                                  type="button"
                                  onClick={() => moveMediaItem(idx, 1)}
                                  className="w-6 h-6 rounded-lg bg-black/65 text-white flex items-center justify-center active:scale-90"
                                  aria-label="Move right"
                                >
                                  <ChevronRight size={12} />
                                </button>
                              )}
                            </div>
                          )}

                          {/* Uploading overlay */}
                          {item.uploading && (
                            <div className="absolute inset-0 bg-black/65 flex flex-col items-center justify-center p-2 text-center">
                              <Loader2 size={18} className="text-white animate-spin mb-1" />
                              <span className="text-[10px] font-black text-white">{item.progress}%</span>
                              {item.speedBps ? (
                                <span className="text-[9px] font-semibold text-amber-300">
                                  {(item.speedBps / (1024 * 1024)).toFixed(1)} MB/s
                                </span>
                              ) : null}
                              <div className="w-full h-1 bg-white/30 rounded-full overflow-hidden mt-1.5">
                                <div
                                  className="h-full bg-amber-400 rounded-full transition-all"
                                  style={{ width: `${item.progress}%` }}
                                />
                              </div>
                            </div>
                          )}

                          {/* Error overlay */}
                          {item.error && !item.uploading && (
                            <div className="absolute inset-0 bg-rose-950/80 flex flex-col items-center justify-center p-2 text-center">
                              <AlertCircle size={16} className="text-rose-300 mb-1" />
                              <span className="text-[9px] font-bold text-white line-clamp-2">{item.error}</span>
                            </div>
                          )}
                        </div>
                      ))}

                      {canAddMoreImages && (
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="aspect-square rounded-xl border-2 border-dashed border-amber-300 bg-amber-50/40 hover:bg-amber-50 flex flex-col items-center justify-center text-amber-700 active:scale-95 transition-all p-2"
                        >
                          <Plus size={20} className="mb-1" />
                          <span className="text-[11px] font-extrabold text-center leading-tight">Add Photo</span>
                          <span className="text-[9px] font-semibold text-amber-600/80 mt-0.5">
                            {MAX_BROADCAST_IMAGES - mediaItems.length} left
                          </span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-slate-400 pt-0.5">
                      <span className="flex items-center space-x-1">
                        <Zap size={11} className="text-amber-500" />
                        <span>Fast upload up to 100 MB each</span>
                      </span>
                      {mediaItems.length > 1 && <span>Sent together as 1 album</span>}
                    </div>
                  </div>
                )
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="py-4 px-2 border-2 border-dashed border-slate-200 rounded-xl flex flex-col items-center justify-center text-slate-500 hover:border-amber-400 hover:bg-amber-50/20 active:scale-[0.98] transition-all"
                  >
                    <div className="flex items-center space-x-1.5 text-amber-500 mb-1.5">
                      <ImageIcon size={20} />
                      <Video size={20} />
                    </div>
                    <span className="text-xs font-bold text-slate-800">Photo / Video</span>
                    <span className="text-[10px] text-slate-400 mt-0.5 text-center leading-tight">
                      Max 5 photos or 1 video
                    </span>
                  </button>

                  {sendTo !== 'home' && sendTo !== 'deposit' && (
                    <button
                      type="button"
                      onClick={() => apkInputRef.current?.click()}
                      className="py-4 px-2 border-2 border-dashed border-emerald-300 bg-emerald-50/40 rounded-xl flex flex-col items-center justify-center text-emerald-700 hover:border-emerald-500 hover:bg-emerald-50 active:scale-[0.98] transition-all"
                    >
                      <div className="flex items-center justify-center text-emerald-600 mb-1.5">
                        <Smartphone size={22} />
                      </div>
                      <span className="text-xs font-bold text-emerald-800">APK File</span>
                      <span className="text-[10px] text-emerald-600/90 mt-0.5 text-center leading-tight">
                        Auto Amharic + Install
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* Photo / Video gallery picker */}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,video/*"
                className="hidden"
                onChange={handleFileSelect}
              />

              {/* Dedicated APK file manager picker (no accept filter so Android/Samsung opens full File Manager -> Installation files) */}
              <input
                ref={apkInputRef}
                type="file"
                className="hidden"
                onChange={handleFileSelect}
              />
            </div>

            {/* Post Title & Message Body */}
            <div className="bg-white rounded-2xl p-3.5 border border-slate-100 shadow-sm space-y-3">
              <div>
                <label className="text-[11px] font-bold text-slate-500 block mb-1">
                  Title (Optional Heading)
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  placeholder="e.g. 🎁 Weekend Bingo Bonus!"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-slate-500">
                    Message Body <span className="text-rose-500">*</span>
                  </label>
                  <span className={`text-[10px] font-semibold ${isOverLimit ? 'text-rose-600 font-bold' : 'text-slate-400'}`}>
                    {body.length} / {maxChars}
                  </span>
                </div>
                <textarea
                  value={body}
                  onChange={e => setBody(e.target.value)}
                  placeholder="Type your broadcast announcement here... Supports *bold* and _italic_ text."
                  rows={4}
                  className={`w-full bg-slate-50 border rounded-xl p-3 text-xs leading-relaxed text-slate-800 focus:outline-none focus:ring-2 resize-none ${
                    isOverLimit ? 'border-rose-400 focus:ring-rose-400' : 'border-slate-200 focus:ring-amber-400'
                  }`}
                />
              </div>

              {/* Formatting Helper Pills */}
              <div className="flex items-center space-x-1.5 pt-1 overflow-x-auto scrollbar-none">
                <span className="text-[10px] text-slate-400 font-semibold shrink-0">Quick format:</span>
                <button
                  type="button"
                  onClick={() => setBody(prev => prev + ' *bold text*')}
                  className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600 active:bg-slate-200 shrink-0"
                >
                  *Bold*
                </button>
                <button
                  type="button"
                  onClick={() => setBody(prev => prev + ' _italic text_')}
                  className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600 active:bg-slate-200 shrink-0"
                >
                  _Italic_
                </button>
                <button
                  type="button"
                  onClick={() => setBody(prev => prev + ' 🎉')}
                  className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600 active:bg-slate-200 shrink-0"
                >
                  🎉 Emoji
                </button>
              </div>
            </div>

            {/* Telegram Interactive Button Preview */}
            {sendTo !== 'home' && sendTo !== 'deposit' && (
            <div className="bg-white rounded-2xl p-3.5 border border-slate-100 shadow-sm space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-1.5">
                  <Sparkles size={14} className="text-emerald-600" />
                  <span className="text-[11px] font-bold text-slate-800">Attached Play Button</span>
                </div>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                  Included
                </span>
              </div>
              <p className="text-[10px] text-slate-400 leading-relaxed">
                A high-converting button is automatically added below your post:
              </p>
              <div className="p-2 bg-slate-100 rounded-xl">
                <div className="w-full py-2 px-3 bg-emerald-600 text-white rounded-lg text-center font-bold text-xs flex items-center justify-center space-x-1.5 shadow-sm">
                  <span>🎮 አሁኑኑ ይጫወቱ • PLAY NOW</span>
                </div>
              </div>
            </div>
            )}

            {/* Scheduling Section */}
            <div className="bg-white rounded-2xl p-3.5 border border-slate-100 shadow-sm space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-1.5">
                  <Calendar size={14} className="text-slate-500" />
                  <span className="text-[11px] font-bold text-slate-700">Schedule for Later</span>
                </div>
                <button
                  type="button"
                  onClick={() => setScheduleEnabled(!scheduleEnabled)}
                  className={`w-11 h-6 rounded-full transition-colors relative ${
                    scheduleEnabled ? 'bg-amber-500' : 'bg-slate-200'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${
                      scheduleEnabled ? 'translate-x-5' : ''
                    }`}
                  />
                </button>
              </div>

              {scheduleEnabled && (
                <div className="pt-2 border-t border-slate-100">
                  <input
                    type="datetime-local"
                    value={scheduledAt}
                    onChange={e => setScheduledAt(e.target.value)}
                    min={new Date().toISOString().slice(0, 16)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Fixed Mobile Bottom Action Bar */}
        <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200/80 p-3 z-30 shadow-lg">
          <div className="max-w-lg mx-auto flex items-center space-x-2">
            <button
              type="button"
              onClick={() => { setShowForm(false); resetForm(); }}
              className="flex-1 py-3 px-3 rounded-xl border border-slate-200 bg-slate-50 text-slate-700 font-bold text-xs active:scale-[0.98] transition-all"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => handleSave(false)}
              disabled={saving || isAnyUploading}
              className="flex-1 py-3 px-3 rounded-xl bg-slate-900 text-white font-bold text-xs flex items-center justify-center space-x-1.5 disabled:opacity-60 active:scale-[0.98] transition-all shadow-sm"
            >
              {saving && <Loader2 size={13} className="animate-spin" />}
              <span>{scheduleEnabled ? '📅 Schedule' : '💾 Save Draft'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleSave(true)}
              disabled={saving || isAnyUploading}
              className="flex-1 py-3 px-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs flex items-center justify-center space-x-1.5 disabled:opacity-60 active:scale-[0.98] transition-all shadow-sm"
            >
              <Send size={13} />
              <span>Send Now</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── LIST VIEW (Mobile First) ───────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-slate-50 pb-12">
      {/* Sticky Mobile Header */}
      <div className="bg-white border-b border-slate-100 px-4 pt-4 pb-3 flex items-center justify-between sticky top-0 z-10 shadow-sm">
        <button
          onClick={() => navigate(-1)}
          className="w-9 h-9 flex items-center justify-center rounded-xl bg-slate-100 active:bg-slate-200 text-slate-700 active:scale-95 transition-all"
        >
          <ArrowLeft size={18} />
        </button>
        <div className="flex items-center space-x-2">
          <Radio size={17} className="text-amber-500" />
          <span className="font-bold text-slate-800 text-sm">Broadcast</span>
        </div>
        <div className="flex items-center space-x-1.5">
          <button
            onClick={fetchPosts}
            disabled={loading}
            className="w-9 h-9 flex items-center justify-center rounded-xl bg-slate-100 active:bg-slate-200 text-slate-600 active:scale-95 transition-all disabled:opacity-50"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
          <button
            onClick={openCreateForm}
            className="h-9 px-3 flex items-center space-x-1.5 rounded-xl bg-amber-500 active:bg-amber-600 text-white text-xs font-bold active:scale-95 transition-all shadow-sm"
          >
            <Plus size={15} />
            <span>New</span>
          </button>
        </div>
      </div>

      <div className="p-3.5 space-y-3 max-w-lg mx-auto">
        {/* Error notification */}
        {error && (
          <div className="flex items-center space-x-2 bg-rose-50 border border-rose-200 rounded-2xl p-3 text-rose-700 text-xs font-semibold">
            <AlertCircle size={16} className="shrink-0" />
            <span className="flex-1">{error}</span>
            <button onClick={() => setError('')}><X size={14} /></button>
          </div>
        )}

        {/* Filter Pills Bar */}
        <div className="flex space-x-1.5 overflow-x-auto pb-1 scrollbar-none">
          {[
            { key: 'all', label: 'All', count: counts.all },
            { key: 'app', label: 'Mobile App', count: counts.app },
            { key: 'home', label: 'Home Popup', count: counts.home },
            { key: 'deposit', label: 'Deposit Popup', count: counts.deposit },
            { key: 'sent', label: 'Delivered', count: counts.sent },
            { key: 'scheduled', label: 'Scheduled', count: counts.scheduled },
            { key: 'draft', label: 'Drafts', count: counts.draft },
            { key: 'failed', label: 'Failed', count: counts.failed },
          ].map(tab => {
            const isActive = activeFilter === tab.key;
            return (
              <button
                key={tab.key}
                onClick={() => setActiveFilter(tab.key as FilterTab)}
                className={`shrink-0 flex items-center space-x-1 px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${
                  isActive
                    ? 'bg-slate-900 border-slate-900 text-white shadow-sm'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                    isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Posts List */}
        {loading && posts.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 space-y-2.5 text-slate-400">
            <Loader2 size={28} className="animate-spin text-amber-500" />
            <p className="text-xs font-bold">Loading broadcasts...</p>
          </div>
        ) : filteredPosts.length === 0 ? (
          <div className="bg-white rounded-2xl border border-dashed border-slate-200 p-8 text-center space-y-2">
            <div className="w-12 h-12 bg-amber-50 text-amber-500 rounded-full flex items-center justify-center mx-auto">
              <MessageSquare size={22} />
            </div>
            <p className="text-xs font-bold text-slate-700">No broadcasts found</p>
            <p className="text-[11px] text-slate-400">Tap "+ New" above to compose a message</p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredPosts.map((post) => {
              const cfg = STATUS_CONFIG[post.status];
              const isSending = sendingId === post.id || post.status === 'sending';
              const canSend = post.status === 'draft' || post.status === 'scheduled' || post.status === 'failed';
              const canEdit = canSend || post.send_to === 'home' || post.send_to === 'deposit';

              return (
                <div
                  key={post.id}
                  className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden flex flex-col"
                >
                  {/* Media Banner preview (Multi-image album, single image, or video) */}
                  {post.media_items && post.media_items.length > 1 ? (
                    <div className="relative bg-slate-100 p-1">
                      <div className={`grid gap-1 ${post.media_items.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
                        {post.media_items.slice(0, 5).map((m, idx) => (
                          <div key={idx} className="h-24 rounded-lg overflow-hidden bg-slate-200">
                            <img src={m.url} alt={`broadcast-${idx + 1}`} className="w-full h-full object-cover" />
                          </div>
                        ))}
                      </div>
                      <span className="absolute bottom-2.5 left-2.5 text-[10px] font-bold px-2 py-0.5 rounded-md bg-black/70 text-white shadow">
                        📷 {post.media_items.length} Images
                      </span>
                    </div>
                  ) : post.media_url && post.media_type === 'image' ? (
                    <div className="w-full h-36 bg-slate-100 overflow-hidden">
                      <img src={post.media_url} alt="broadcast" className="w-full h-full object-cover" />
                    </div>
                  ) : null}
                  {post.media_url && post.media_type === 'file' && (
                    <div className="w-full px-3.5 py-3 bg-gradient-to-r from-emerald-50 to-teal-50 border-b border-emerald-100 flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                        <Smartphone size={20} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-black text-slate-800 truncate">
                          {post.media_items?.[0]?.name || 'HdaseBingo.apk'}
                        </p>
                        <p className="text-[10px] font-bold text-emerald-700 flex items-center gap-1 mt-0.5">
                          <Download size={10} />
                          <span>Android APK • "አሁን ጫን" button attached</span>
                        </p>
                      </div>
                    </div>
                  )}
                  {post.media_url && post.media_type === 'video' && (
                    <div className="relative w-full h-36 bg-slate-900 flex items-center justify-center overflow-hidden">
                      <video src={post.media_url} className="h-full w-full object-cover" muted playsInline />
                      <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                        <div className="bg-black/60 rounded-full p-2.5">
                          <Film size={20} className="text-white" />
                        </div>
                      </div>
                      <span className="absolute bottom-2 left-2 text-[10px] font-bold px-2 py-0.5 rounded-md bg-purple-600 text-white shadow">
                        Video
                      </span>
                    </div>
                  )}

                  {/* Body Content */}
                  <div className="p-3.5 space-y-2.5">
                    {/* Top Row: Title + Status Badge */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        {post.title ? (
                          <p className="font-bold text-slate-800 text-sm truncate">{post.title}</p>
                        ) : (
                          <p className="font-bold text-slate-500 text-xs italic">No title</p>
                        )}
                      </div>
                      <div className={`shrink-0 flex items-center space-x-1.5 px-2.5 py-1 rounded-full border text-[10px] font-bold ${cfg.badgeCls}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${cfg.dotCls}`} />
                        <span>{cfg.label}</span>
                      </div>
                    </div>

                    {/* Message snippet */}
                    <p className="text-xs text-slate-600 leading-relaxed line-clamp-3">
                      {post.body}
                    </p>

                    {/* Metadata chips */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="inline-flex items-center space-x-1 bg-slate-100 text-slate-700 text-[10px] font-bold px-2 py-0.5 rounded-md">
                        {post.send_to === 'both' && '📡 Bot + Channel'}
                        {post.send_to === 'app' && '📲 Mobile App Push'}
                        {post.send_to === 'all_app' && '🚀 Bot + Channel + App'}
                        {post.send_to === 'bot' && '🤖 Bot Only'}
                        {post.send_to === 'channel' && `📢 ${post.channel_id || '@hdasebingo'}`}
                        {post.send_to === 'home' && `🏠 Home Popup${post.popup_max_views ? ` (${post.popup_max_views}×)` : ''}`}
                        {post.send_to === 'deposit' && `💳 Deposit Popup${post.popup_max_views ? ` (${post.popup_max_views}×)` : ''}`}
                      </span>

                      {post.send_to === 'home' || post.send_to === 'deposit' ? (
                        <span className={`inline-flex items-center space-x-1 text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                          post.is_active_home_popup
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-amber-50 text-amber-700 border-amber-100'
                        }`}>
                          <span>{post.is_active_home_popup ? `🟢 Live (${post.popup_auto_close_seconds || 15}s)` : `⏱ ${post.popup_auto_close_seconds || 15}s Auto-Close`}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center space-x-1 bg-emerald-50 text-emerald-700 text-[10px] font-bold px-2 py-0.5 rounded-md border border-emerald-100">
                          <span>🎮 Play Button</span>
                        </span>
                      )}

                      {post.scheduled_at && post.status === 'scheduled' && (
                        <span className="inline-flex items-center space-x-1 bg-blue-50 text-blue-700 text-[10px] font-bold px-2 py-0.5 rounded-md">
                          <Clock size={11} />
                          <span>{fmtDate(post.scheduled_at)}</span>
                        </span>
                      )}
                    </div>

                    {/* Delivery metrics */}
                    <div className="text-[10px] text-slate-400 flex items-center justify-between pt-1 border-t border-slate-50">
                      <span>Created {fmtDate(post.created_at)}</span>
                      {post.status === 'sent' && (
                        <span className="text-emerald-600 font-bold">
                          ✅ {post.sent_count} delivered {post.failed_count > 0 ? `(${post.failed_count} failed)` : ''}
                        </span>
                      )}
                      {post.status === 'failed' && (
                        <span className="text-rose-600 font-bold">
                          ❌ {post.failed_count} errors
                        </span>
                      )}
                    </div>

                    {/* Error message if any */}
                    {post.error_message && (
                      <div className="text-[10px] text-rose-600 bg-rose-50 p-2 rounded-xl border border-rose-100">
                        {post.error_message}
                      </div>
                    )}

                    {/* Action Buttons Row (Mobile Screen Touch Friendly) */}
                    <div className="grid grid-cols-12 gap-1.5 pt-1">
                      {canSend && (
                        <button
                          type="button"
                          onClick={() => handleSend(post.id)}
                          disabled={isSending}
                          className="col-span-6 flex items-center justify-center space-x-1.5 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs active:scale-95 transition-all disabled:opacity-60 shadow-sm"
                        >
                          {isSending ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <Send size={13} />
                          )}
                          <span>{isSending ? 'Sending…' : 'Send Now'}</span>
                        </button>
                      )}

                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openEditForm(post)}
                          className={`${canSend ? 'col-span-4' : 'col-span-9'} flex items-center justify-center space-x-1 py-2.5 px-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs active:scale-95 transition-all`}
                        >
                          <Edit2 size={13} />
                          <span>Edit</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleDelete(post.id)}
                        className={`${canSend ? 'col-span-2' : 'col-span-3'} flex items-center justify-center py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 active:scale-95 transition-all`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
