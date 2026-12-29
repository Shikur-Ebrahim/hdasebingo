import { useState, useEffect, useCallback, useRef } from 'react';
import {
  ArrowLeft,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Clock,
  ImageIcon,
  ChevronDown,
  ChevronUp,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  X,
  ExternalLink,
  FileText,
  Copy,
  Check,
  Search,
  Send,
  Users,
  Trash2,
  Edit3,
  AlertTriangle,
  PhoneCall,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import { getAuthHeaders } from '../lib/api';
import { useGameStore } from '../store/gameStore';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface DepositRequest {
  id: string;
  telegram_id: string;
  amount: number;
  original_amount?: number | null;
  reject_reason?: string | null;
  screenshot_url?: string;
  transaction_ref?: string;
  assigned_worker_id?: string | null;
  assigned_worker_name?: string | null;
  verified_by_worker_id?: string | null;
  verified_by_worker_name?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
  updated_at?: string;
  deposit_methods: { type: string; name: string; logo_url: string } | null;
  users: { first_name: string; username: string; phone_number?: string | null } | null;
}

const QUICK_REJECT_REASONS = [
  'Invalid screenshot / ትክክለኛ ያልሆነ ስክሪንሾት',
  'FT / Ref number not found / የFT ቁጥር አልተገኘም',
  'Wrong amount / የተሳሳተ መጠን',
  'Duplicate receipt / ተደጋጋሚ ደረሰኝ',
  'Payment not received / ክፍያ አልደረሰም',
];

interface DepositWorkerOption {
  telegram_id: string;
  first_name: string;
  username: string;
  display_name: string;
  assigned_methods: Array<{ id: string; type: string; name: string; account_number: string }>;
}

const typeBadge: Record<string, string> = {
  cbe: 'bg-yellow-100 text-yellow-700',
  boa: 'bg-blue-100 text-blue-700',
  telebirr: 'bg-purple-100 text-purple-700',
  mpesa: 'bg-green-100 text-green-700',
};

// ── Full-featured Zoomable Image Viewer Modal ─────────────────────────────────
function ImageZoomModal({
  imageUrl,
  onClose,
}: {
  imageUrl: string;
  onClose: () => void;
}) {
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [touchDistance, setTouchDistance] = useState<number | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleZoom = (newScale: number) => {
    const clamped = Math.min(Math.max(newScale, 1), 4);
    setScale(clamped);
    if (clamped === 1) {
      setPosition({ x: 0, y: 0 });
    }
  };

  const zoomIn = () => handleZoom(scale + 0.5);
  const zoomOut = () => handleZoom(scale - 0.5);
  const resetZoom = () => {
    setScale(1);
    setPosition({ x: 0, y: 0 });
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    if (e.deltaY < 0) {
      handleZoom(scale + 0.25);
    } else {
      handleZoom(scale - 0.25);
    }
  };

  const handleDoubleClick = () => {
    if (scale > 1) {
      resetZoom();
    } else {
      handleZoom(2);
    }
  };

  // Mouse Drag handlers
  const handleMouseDown = (e: React.MouseEvent) => {
    if (scale <= 1) return;
    setIsDragging(true);
    setDragStart({ x: e.clientX - position.x, y: e.clientY - position.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || scale <= 1) return;
    setPosition({
      x: e.clientX - dragStart.x,
      y: e.clientY - dragStart.y,
    });
  };

  const handleMouseUp = () => setIsDragging(false);

  // Touch handlers (pan and pinch)
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1 && scale > 1) {
      setIsDragging(true);
      setDragStart({
        x: e.touches[0].clientX - position.x,
        y: e.touches[0].clientY - position.y,
      });
    } else if (e.touches.length === 2) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      setTouchDistance(dist);
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 1 && isDragging && scale > 1) {
      setPosition({
        x: e.touches[0].clientX - dragStart.x,
        y: e.touches[0].clientY - dragStart.y,
      });
    } else if (e.touches.length === 2 && touchDistance !== null) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const factor = dist / touchDistance;
      handleZoom(scale * factor);
      setTouchDistance(dist);
    }
  };

  const handleTouchEnd = () => {
    setIsDragging(false);
    setTouchDistance(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/95 flex flex-col justify-between select-none touch-none"
      onWheel={handleWheel}
    >
      {/* Top Header */}
      <div className="flex items-center justify-between p-4 z-10 bg-gradient-to-b from-black/80 to-transparent">
        <div className="flex items-center space-x-2 text-white/90">
          <span className="text-xs font-black bg-white/20 px-2.5 py-1 rounded-full">
            {Math.round(scale * 100)}%
          </span>
          <span className="text-xs text-white/60 font-medium">
            Drag to pan · Double-tap to zoom
          </span>
        </div>
        <div className="flex items-center space-x-2">
          <a
            href={imageUrl}
            target="_blank"
            rel="noreferrer"
            className="p-2.5 bg-white/10 hover:bg-white/20 text-white rounded-full transition-colors"
            title="Open original"
          >
            <ExternalLink size={18} />
          </a>
          <button
            onClick={onClose}
            className="p-2.5 bg-white/20 hover:bg-white/30 text-white rounded-full transition-colors active:scale-95"
            title="Close"
          >
            <X size={20} />
          </button>
        </div>
      </div>

      {/* Center Image Container */}
      <div
        className="flex-1 w-full h-full flex items-center justify-center overflow-hidden cursor-grab active:cursor-grabbing p-2"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onDoubleClick={handleDoubleClick}
      >
        <img
          src={imageUrl}
          alt="Payment Receipt Zoom"
          draggable={false}
          style={{
            transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`,
            transition: isDragging ? 'none' : 'transform 0.15s ease-out',
          }}
          className="max-h-[85vh] max-w-[95vw] object-contain rounded-lg shadow-2xl"
        />
      </div>

      {/* Bottom Floating Control Bar */}
      <div className="p-4 z-10 flex items-center justify-center bg-gradient-to-t from-black/80 to-transparent">
        <div className="flex items-center space-x-2 bg-slate-900/90 border border-white/20 backdrop-blur-md px-4 py-2 rounded-full shadow-2xl">
          <button
            onClick={zoomOut}
            disabled={scale <= 1}
            className="p-2 text-white hover:text-yellow-400 disabled:opacity-30 disabled:hover:text-white transition-colors"
            title="Zoom Out"
          >
            <ZoomOut size={20} />
          </button>

          <button
            onClick={resetZoom}
            className="px-3 py-1 text-xs font-bold text-white/80 hover:text-white bg-white/10 hover:bg-white/20 rounded-full transition-colors flex items-center space-x-1"
            title="Reset Zoom"
          >
            <RotateCcw size={13} />
            <span>1x</span>
          </button>

          <button
            onClick={() => handleZoom(2)}
            className={`px-3 py-1 text-xs font-bold rounded-full transition-colors ${
              scale === 2 ? 'bg-yellow-400 text-slate-900' : 'text-white/80 hover:text-white bg-white/10 hover:bg-white/20'
            }`}
          >
            2x
          </button>

          <button
            onClick={() => handleZoom(3)}
            className={`px-3 py-1 text-xs font-bold rounded-full transition-colors ${
              scale === 3 ? 'bg-yellow-400 text-slate-900' : 'text-white/80 hover:text-white bg-white/10 hover:bg-white/20'
            }`}
          >
            3x
          </button>

          <button
            onClick={zoomIn}
            disabled={scale >= 4}
            className="p-2 text-white hover:text-yellow-400 disabled:opacity-30 disabled:hover:text-white transition-colors"
            title="Zoom In"
          >
            <ZoomIn size={20} />
          </button>
        </div>
      </div>
    </div>
  );
}

// ── AdminDeposits Page ────────────────────────────────────────────────────────
export default function AdminDeposits() {
  const { user } = useGameStore();
  const [deposits, setDeposits] = useState<DepositRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'pending' | 'approved' | 'rejected'>('pending');
  const [timeFilter, setTimeFilter] = useState('today');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [rejectedCount, setRejectedCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [zoomImageUrl, setZoomImageUrl] = useState<string | null>(null);
  const [copiedRefId, setCopiedRefId] = useState<string | null>(null);
  const [depositWorkers, setDepositWorkers] = useState<DepositWorkerOption[]>([]);
  const [transferTargetDep, setTransferTargetDep] = useState<DepositRequest | null>(null);
  const [reassigningWorkerId, setReassigningWorkerId] = useState<string | null>(null);
  const [approveModalDep, setApproveModalDep] = useState<DepositRequest | null>(null);
  const [approveAmountInput, setApproveAmountInput] = useState('');
  const [rejectModalDep, setRejectModalDep] = useState<DepositRequest | null>(null);
  const [rejectReasonInput, setRejectReasonInput] = useState('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const searchTimerRef = useRef<any>(null);

  const getHeaders = () => getAuthHeaders(false);

  const copyTxRef = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedRefId(id);
    setTimeout(() => setCopiedRefId(null), 2000);
  };

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3200);
  };

  const fetchDepositWorkers = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/admin/deposits/workers`, { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setDepositWorkers(Array.isArray(data.workers) ? data.workers : []);
      }
    } catch {}
  }, []);

  useEffect(() => {
    fetchDepositWorkers();
  }, [fetchDepositWorkers]);

  const fetchDeposits = useCallback(async (
    targetPage = 1,
    append = false,
    tab = activeTab,
    time = timeFilter,
    search = searchQuery
  ) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    try {
      const limit = tab === 'pending' ? 50 : 10;
      const params = new URLSearchParams({
        paginated: '1',
        status: tab,
        time,
        page: String(targetPage),
        limit: String(limit),
      });
      if (search.trim()) params.set('search', search.trim());

      const res = await fetch(`${API_URL}/admin/deposits?${params.toString()}`, {
        headers: getHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        const items: DepositRequest[] = Array.isArray(data) ? data : (data.items || []);
        setDeposits(prev => (append ? [...prev, ...items] : items));
        setTotal(Array.isArray(data) ? items.length : Number(data.total || 0));
        if (!Array.isArray(data)) {
          setPendingCount(Number(data.pendingCount ?? 0));
          setRejectedCount(Number(data.rejectedCount ?? 0));
          setHasMore(Boolean(data.hasMore));
        } else {
          setPendingCount(items.filter(d => d.status === 'pending').length);
          setRejectedCount(items.filter(d => d.status === 'rejected').length);
          setHasMore(false);
        }
        setPage(targetPage);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [activeTab, timeFilter, searchQuery]);

  useEffect(() => {
    fetchDeposits(1, false, activeTab, timeFilter, searchQuery);
  }, [activeTab, timeFilter, searchQuery, fetchDeposits]);

  const handleSearchChange = (val: string) => {
    setSearchInput(val);
    clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => {
      setSearchQuery(val.trim());
    }, 350);
  };

  if (!user || (user.role !== 'admin' && !(user.role === 'worker' && user.permissions?.deposits))) {
    return <div className="p-10 text-center font-bold text-slate-600">Access Denied</div>;
  }

  const openApproveModal = (dep: DepositRequest) => {
    setApproveModalDep(dep);
    setApproveAmountInput(String(dep.amount ?? ''));
  };

  const handleConfirmApprove = async () => {
    if (!approveModalDep) return;
    const id = approveModalDep.id;
    const parsedAmt = Number(approveAmountInput);
    if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      alert('Please enter a valid positive amount.');
      return;
    }

    setProcessingId(id);
    try {
      const res = await fetch(`${API_URL}/admin/deposits/${id}/approve`, {
        method: 'POST',
        headers: { ...getHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ approved_amount: parsedAmt }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDeposits((prev) => prev.filter((d) => d.id !== id));
        setPendingCount((c) => Math.max(0, c - 1));
        setTotal((t) => Math.max(0, t - 1));
        setApproveModalDep(null);
        const editedNote =
          data.original_amount && Number(data.original_amount) !== Number(data.approved_amount)
            ? ` (edited from ${Number(data.original_amount).toLocaleString('en-US')} ETB)`
            : '';
        showToast(`✅ Approved ${parsedAmt.toLocaleString('en-US')} ETB${editedNote}`);
      } else {
        alert('Error: ' + (data.error || 'Failed to approve'));
      }
    } catch (err: any) {
      alert('Failed: ' + err.message);
    } finally {
      setProcessingId(null);
    }
  };

  const openRejectModal = (dep: DepositRequest) => {
    setRejectModalDep(dep);
    setRejectReasonInput('');
  };

  const handleConfirmReject = async () => {
    if (!rejectModalDep) return;
    const id = rejectModalDep.id;
    const reason = rejectReasonInput.trim();
    if (!reason) {
      alert('Please enter or select a rejection reason so the user knows why.');
      return;
    }

    setProcessingId(id);
    try {
      const res = await fetch(`${API_URL}/admin/deposits/${id}/reject`, {
        method: 'POST',
        headers: { ...getHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDeposits((prev) => prev.filter((d) => d.id !== id));
        setPendingCount((c) => Math.max(0, c - 1));
        setRejectedCount((c) => c + 1);
        setTotal((t) => Math.max(0, t - 1));
        setRejectModalDep(null);
        setRejectReasonInput('');
        showToast('❌ Deposit rejected & saved to Rejected tab');
      } else {
        alert('Error: ' + (data.error || 'Failed to reject'));
      }
    } catch (err: any) {
      alert('Failed: ' + err.message);
    } finally {
      setProcessingId(null);
    }
  };

  const handleAdminDeleteRejected = async (dep: DepositRequest) => {
    if (user?.role !== 'admin') return;
    const confirmed = window.confirm(
      `Permanently delete this rejected deposit (${Number(dep.amount || 0).toLocaleString('en-US')} ETB from ${dep.users?.first_name || dep.telegram_id}) from the database? This cannot be undone.`
    );
    if (!confirmed) return;

    setProcessingId(dep.id);
    try {
      const res = await fetch(`${API_URL}/admin/deposits/${dep.id}`, {
        method: 'DELETE',
        headers: getHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDeposits((prev) => prev.filter((d) => d.id !== dep.id));
        setRejectedCount((c) => Math.max(0, c - 1));
        setTotal((t) => Math.max(0, t - 1));
        showToast('🗑️ Rejected deposit deleted from database');
      } else {
        alert('Error: ' + (data.error || 'Failed to delete'));
      }
    } catch (err: any) {
      alert('Failed: ' + err.message);
    } finally {
      setProcessingId(null);
    }
  };

  const handleReassignWorker = async (deposit: DepositRequest, targetWorker: DepositWorkerOption) => {
    setReassigningWorkerId(targetWorker.telegram_id);
    try {
      const res = await fetch(`${API_URL}/admin/deposits/${deposit.id}/reassign-worker`, {
        method: 'POST',
        headers: { ...getHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ target_worker_id: targetWorker.telegram_id }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'Failed to transfer deposit');
        return;
      }

      setTransferTargetDep(null);
      if (user?.role === 'worker' && String(targetWorker.telegram_id) !== String(user.telegram_id)) {
        // Transferred to another worker -> remove from sender's pending list cleanly
        setDeposits((prev) => prev.filter((d) => d.id !== deposit.id));
        setPendingCount((c) => Math.max(0, c - 1));
        setTotal((t) => Math.max(0, t - 1));
      } else {
        setDeposits((prev) =>
          prev.map((d) =>
            d.id === deposit.id
              ? {
                  ...d,
                  assigned_worker_id: data.assigned_worker_id,
                  assigned_worker_name: data.assigned_worker_name,
                }
              : d
          )
        );
      }
      showToast(`✅ Forwarded to ${targetWorker.display_name}`);
    } catch (err: any) {
      alert('Transfer failed: ' + err.message);
    } finally {
      setReassigningWorkerId(null);
    }
  };

  const formatExactTime = (dateStr?: string | null) => {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '';
    const datePart = d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined
    });
    const timePart = d.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
    return `${datePart}, ${timePart}`;
  };

  const filteredDeposits = deposits;

  const filters = [
    { id: 'all', label: 'All Time' },
    { id: 'today', label: 'Today' },
    { id: 'yesterday', label: 'Yesterday' },
    { id: 'week', label: 'This Week' },
    { id: 'month', label: 'This Month' },
    { id: '3months', label: '3 Months' },
    { id: '6months', label: '6 Months' },
    { id: 'year', label: '1 Year' },
  ];

  return (
    <div className="min-h-screen bg-slate-50 pb-24">
      {toastMsg && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs font-black px-4 py-2.5 rounded-full shadow-xl border border-white/15 animate-in fade-in whitespace-nowrap">
          {toastMsg}
        </div>
      )}

      {/* Approve Deposit Modal — Edit Amount Before Crediting (Audited) */}
      {approveModalDep && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4 animate-in fade-in duration-150"
          onClick={() => processingId !== approveModalDep.id && setApproveModalDep(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-4 sm:p-5 shadow-2xl space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 rounded-full bg-slate-200 mx-auto -mt-1 sm:hidden" />
            <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-emerald-600">
                  <Edit3 size={14} />
                  <span className="text-[10px] font-black uppercase tracking-wider">Verify &amp; Credit Balance</span>
                </div>
                <h3 className="text-base font-black text-slate-900 leading-tight mt-0.5">
                  Approve Deposit
                </h3>
                <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                  {approveModalDep.users?.first_name || 'User'} • Requested:{' '}
                  <strong className="text-slate-800">
                    {Number(approveModalDep.amount || 0).toLocaleString('en-US')} ETB
                  </strong>
                </p>
              </div>
              <button
                type="button"
                disabled={processingId === approveModalDep.id}
                onClick={() => setApproveModalDep(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 shrink-0"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-black text-slate-700 block">
                Approved Amount (ETB) — editable if receipt differs
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="1"
                value={approveAmountInput}
                onChange={(e) => setApproveAmountInput(e.target.value)}
                className="w-full bg-emerald-50/70 border-2 border-emerald-300 focus:border-emerald-600 rounded-2xl px-4 py-3 text-xl font-black text-emerald-700 text-center outline-none"
              />
              {Number(approveAmountInput) > 0 &&
                Math.abs(Number(approveAmountInput) - Number(approveModalDep.amount || 0)) > 0.001 && (
                  <p className="text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5">
                    ⚠️ Edited from {Number(approveModalDep.amount || 0).toLocaleString('en-US')} ETB →{' '}
                    <strong>{Number(approveAmountInput).toLocaleString('en-US')} ETB</strong>. Both user balance &amp; Financial Audit will record{' '}
                    {Number(approveAmountInput).toLocaleString('en-US')} ETB.
                  </p>
                )}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={processingId === approveModalDep.id}
                onClick={() => setApproveModalDep(null)}
                className="py-3 rounded-2xl bg-slate-100 text-slate-700 font-black text-sm active:scale-95 transition-all"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={processingId === approveModalDep.id || !(Number(approveAmountInput) > 0)}
                onClick={handleConfirmApprove}
                className="py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm shadow-md active:scale-95 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 size={16} />
                <span>
                  {processingId === approveModalDep.id
                    ? 'Approving...'
                    : `Approve ${Number(approveAmountInput || 0).toLocaleString('en-US')}`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Deposit Modal — Keeps Row in DB & Sends Reason to User */}
      {rejectModalDep && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4 animate-in fade-in duration-150"
          onClick={() => processingId !== rejectModalDep.id && setRejectModalDep(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-4 sm:p-5 shadow-2xl space-y-3.5 max-h-[88vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 rounded-full bg-slate-200 mx-auto -mt-1 sm:hidden" />
            <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-rose-600">
                  <AlertTriangle size={14} />
                  <span className="text-[10px] font-black uppercase tracking-wider">Saved in Rejected Tab</span>
                </div>
                <h3 className="text-base font-black text-slate-900 leading-tight mt-0.5">
                  Reject Deposit
                </h3>
                <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                  {rejectModalDep.users?.first_name || 'User'} •{' '}
                  <strong className="text-rose-600">
                    {Number(rejectModalDep.amount || 0).toLocaleString('en-US')} ETB
                  </strong>
                </p>
              </div>
              <button
                type="button"
                disabled={processingId === rejectModalDep.id}
                onClick={() => setRejectModalDep(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 shrink-0"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-[10.5px] font-black text-slate-500 uppercase tracking-wide">
                Quick Reasons
              </p>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_REJECT_REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRejectReasonInput(r)}
                    className={`text-[10.5px] font-bold px-2.5 py-1.5 rounded-xl border text-left transition-all ${
                      rejectReasonInput === r
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-rose-300'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-black text-slate-700 block">
                Rejection Reason (shown to user) *
              </label>
              <textarea
                rows={3}
                placeholder="Write why this deposit was rejected..."
                value={rejectReasonInput}
                onChange={(e) => setRejectReasonInput(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 focus:border-rose-500 rounded-2xl px-3 py-2.5 text-xs font-semibold text-slate-800 outline-none resize-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={processingId === rejectModalDep.id}
                onClick={() => setRejectModalDep(null)}
                className="py-3 rounded-2xl bg-slate-100 text-slate-700 font-black text-sm active:scale-95 transition-all"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={processingId === rejectModalDep.id || !rejectReasonInput.trim()}
                onClick={handleConfirmReject}
                className="py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-black text-sm shadow-md active:scale-95 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                <XCircle size={16} />
                <span>{processingId === rejectModalDep.id ? 'Rejecting...' : 'Reject Deposit'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Zoom Modal */}
      {zoomImageUrl && (
        <ImageZoomModal
          imageUrl={zoomImageUrl}
          onClose={() => setZoomImageUrl(null)}
        />
      )}

      {/* Mobile-First Bottom Sheet Picker: Forward Deposit to Another Deposit Worker */}
      {transferTargetDep && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4 animate-in fade-in duration-150"
          onClick={() => !reassigningWorkerId && setTransferTargetDep(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-4 sm:p-5 shadow-2xl space-y-3.5 max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 rounded-full bg-slate-200 mx-auto -mt-1 sm:hidden" />

            <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-indigo-600">
                  <Users size={15} />
                  <span className="text-[10px] font-black uppercase tracking-wider">Deposit Workers Only</span>
                </div>
                <h3 className="text-base font-black text-slate-900 leading-tight mt-0.5">
                  Send Deposit to Other Worker
                </h3>
                <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                  {transferTargetDep.users?.first_name || 'User'} •{' '}
                  <strong className="text-emerald-600">
                    {Number(transferTargetDep.amount || 0).toLocaleString('en-US')} ETB
                  </strong>
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(reassigningWorkerId)}
                onClick={() => setTransferTargetDep(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 shrink-0 active:scale-90 transition-all"
              >
                <X size={16} />
              </button>
            </div>

            {(() => {
              const candidates = depositWorkers.filter(
                (w) => String(w.telegram_id) !== String(transferTargetDep.assigned_worker_id || '')
              );
              if (candidates.length === 0) {
                return (
                  <div className="py-8 text-center bg-slate-50 rounded-2xl border border-slate-200/80 px-4">
                    <Users size={28} className="mx-auto mb-2 text-slate-300" />
                    <p className="text-xs font-black text-slate-700">No Other Deposit Workers Available</p>
                    <p className="text-[11px] text-slate-400 font-medium mt-1">
                      Only active workers with "Verify Deposits" permission appear here.
                    </p>
                  </div>
                );
              }
              return (
                <div className="space-y-2">
                  {candidates.map((w) => {
                    const isSending = reassigningWorkerId === w.telegram_id;
                    const initial = (w.first_name || w.username || 'W')[0].toUpperCase();
                    return (
                      <button
                        key={w.telegram_id}
                        type="button"
                        disabled={Boolean(reassigningWorkerId)}
                        onClick={() => handleReassignWorker(transferTargetDep, w)}
                        className="w-full p-3 rounded-2xl bg-slate-50 hover:bg-indigo-50/70 active:scale-[0.98] border border-slate-200/90 hover:border-indigo-300 flex items-center justify-between gap-2.5 transition-all text-left disabled:opacity-60"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-blue-600 text-white font-black text-sm flex items-center justify-center shrink-0 shadow-xs">
                            {initial}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-black text-slate-900 truncate">
                              {w.display_name}
                            </p>
                            {w.assigned_methods.length > 0 ? (
                              <div className="flex flex-wrap gap-1 mt-1">
                                {w.assigned_methods.slice(0, 3).map((m) => (
                                  <span
                                    key={m.id}
                                    className="text-[9px] font-black px-1.5 py-0.5 rounded-md bg-white border border-slate-200 text-slate-600 uppercase"
                                  >
                                    {m.type}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <p className="text-[10px] font-semibold text-slate-400">Deposit Verifier</p>
                            )}
                          </div>
                        </div>

                        <span className="shrink-0 px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-[11px] font-black flex items-center gap-1 shadow-xs">
                          {isSending ? (
                            <>
                              <RefreshCw size={12} className="animate-spin" />
                              <span>Sending</span>
                            </>
                          ) : (
                            <>
                              <Send size={12} />
                              <span>Send</span>
                            </>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Header */}
      <div className="bg-white px-4 py-4 border-b border-gray-100 flex items-center justify-between sticky top-0 z-10">
        <Link
          to={user?.role === 'worker' ? '/worker' : '/admin'}
          className="p-2 bg-slate-100 rounded-full text-slate-600 hover:bg-slate-200 transition-colors"
        >
          <ArrowLeft size={18} />
        </Link>
        <div className="text-center">
          <h1 className="font-black text-slate-800 text-lg leading-tight">Deposits</h1>
          {pendingCount > 0 && (
            <span className="text-xs font-bold text-yellow-600">{pendingCount} pending</span>
          )}
        </div>
        <button
          onClick={() => fetchDeposits(1, false, activeTab, timeFilter, searchQuery)}
          className="p-2 bg-slate-100 rounded-full text-slate-600 hover:bg-slate-200 transition-colors"
        >
          <RefreshCw size={18} className={loading ? 'animate-spin text-emerald-600' : ''} />
        </button>
      </div>

      {/* Tabs */}
      <div className="flex bg-white px-3 py-3 space-x-1.5 border-b border-gray-100">
        <button
          onClick={() => setActiveTab('pending')}
          className={`flex-1 py-2 font-bold text-xs rounded-xl transition-colors ${
            activeTab === 'pending'
              ? 'bg-yellow-400 text-yellow-950 shadow-sm'
              : 'bg-slate-50 text-slate-500 hover:bg-slate-100'
          }`}
        >
          Pending{pendingCount > 0 ? ` (${pendingCount})` : ''}
        </button>
        <button
          onClick={() => setActiveTab('approved')}
          className={`flex-1 py-2 font-bold text-xs rounded-xl transition-colors ${
            activeTab === 'approved'
              ? 'bg-emerald-400 text-emerald-950 shadow-sm'
              : 'bg-slate-50 text-slate-500 hover:bg-slate-100'
          }`}
        >
          Approved
        </button>
        <button
          onClick={() => setActiveTab('rejected')}
          className={`flex-1 py-2 font-bold text-xs rounded-xl transition-colors ${
            activeTab === 'rejected'
              ? 'bg-rose-500 text-white shadow-sm'
              : 'bg-slate-50 text-slate-500 hover:bg-slate-100'
          }`}
        >
          Rejected{rejectedCount > 0 ? ` (${rejectedCount})` : ''}
        </button>
      </div>

      {/* API Search Bar */}
      <div className="bg-white px-4 py-2 border-b border-gray-100">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search name, @username, Telegram ID, FT ref, amount..."
            value={searchInput}
            onChange={(e) => handleSearchChange(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-8 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-500 focus:bg-white transition-all"
          />
          {searchInput && (
            <button
              onClick={() => handleSearchChange('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Filter Chips */}
      <div className="bg-white border-b border-gray-100 shadow-sm mb-2 rounded-b-2xl overflow-x-auto whitespace-nowrap px-4 py-2 flex space-x-2 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
        {filters.map((f) => (
          <button
            key={f.id}
            onClick={() => setTimeFilter(f.id)}
            className={`px-4 py-1.5 rounded-full text-xs font-bold transition-colors ${
              timeFilter === f.id
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="p-4 space-y-3">
        {!loading && total > 0 && (
          <div className="flex items-center justify-between px-1 text-[11px] font-bold text-slate-500">
            <span>Showing {filteredDeposits.length} of {total.toLocaleString('en-US')}</span>
            {searchQuery && <span className="text-emerald-600">Search: "{searchQuery}"</span>}
          </div>
        )}
        {loading ? (
          <div className="space-y-3 mt-2">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="bg-white rounded-2xl h-28 animate-pulse border border-gray-100"
              />
            ))}
          </div>
        ) : filteredDeposits.length === 0 ? (
          <div className="bg-white rounded-2xl border-2 border-dashed border-gray-200 p-12 text-center flex flex-col items-center mt-4">
            <div
              className={`w-16 h-16 rounded-full flex items-center justify-center mb-3 ${
                activeTab === 'pending'
                  ? 'bg-emerald-50 text-emerald-400'
                  : 'bg-slate-50 text-slate-300'
              }`}
            >
              <CheckCircle2 size={28} />
            </div>
            <p className="text-slate-600 font-bold text-lg">
              {activeTab === 'pending' ? 'All Clear!' : activeTab === 'rejected' ? 'No Rejected Deposits' : 'No History'}
            </p>
            <p className="text-slate-400 text-sm font-medium mt-1">
              {activeTab === 'pending'
                ? 'No pending deposits to review.'
                : activeTab === 'rejected'
                ? 'Rejected deposits will appear here with their reason.'
                : 'No approved deposits yet.'}
            </p>
          </div>
        ) : (
          filteredDeposits.map((dep) => {
            const isExpanded = expandedId === dep.id;
            const isProcessing = processingId === dep.id;
            const methodType = dep.deposit_methods?.type || 'cbe';

            return (
              <div
                key={dep.id}
                className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden"
              >
                {/* Main Row */}
                <div className="p-4">
                  <div className="flex items-start justify-between">
                    {/* Left — User + method info */}
                    <div className="flex items-center space-x-3 flex-1">
                      {dep.deposit_methods?.logo_url ? (
                        <img
                          src={dep.deposit_methods.logo_url}
                          alt="method"
                          className="w-11 h-11 rounded-xl object-contain bg-slate-50 border border-slate-100 p-1 flex-shrink-0"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-xl bg-slate-100 flex items-center justify-center flex-shrink-0">
                          <ImageIcon size={18} className="text-slate-400" />
                        </div>
                      )}
                      <div>
                        <div className="flex items-center space-x-2">
                          <p className="font-black text-slate-800 leading-tight">
                            {dep.users?.first_name || 'Unknown'}
                          </p>
                          {dep.users?.username && (
                            <p className="text-[10px] text-slate-400 font-semibold">
                              @{dep.users.username}
                            </p>
                          )}
                        </div>
                        <span
                          className={`text-[10px] font-black px-1.5 py-0.5 rounded-full ${typeBadge[methodType]}`}
                        >
                          {methodType.toUpperCase()}
                        </span>
                        <div className="space-y-0.5 mt-1.5">
                          <div className="flex items-center space-x-1.5 text-slate-500">
                            <Clock size={11} className="text-slate-400 shrink-0" />
                            <span className="text-[11px] font-semibold">
                              Req: <strong className="text-slate-700 font-bold">{formatExactTime(dep.created_at)}</strong>
                            </span>
                          </div>
                          {dep.status === 'approved' && dep.updated_at && (
                            <div className="flex items-center space-x-1.5 text-emerald-600">
                              <CheckCircle2 size={11} className="text-emerald-500 shrink-0" />
                              <span className="text-[11px] font-semibold">
                                App: <strong className="text-emerald-700 font-bold">{formatExactTime(dep.updated_at)}</strong>
                              </span>
                            </div>
                          )}
                          {(dep.verified_by_worker_name || dep.assigned_worker_name) && (
                            <div className="pt-0.5">
                              <span className="inline-block text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                                {dep.verified_by_worker_name
                                  ? `By: ${dep.verified_by_worker_name}`
                                  : `Desk: ${dep.assigned_worker_name}`}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Right — Amount */}
                    <div className="text-right flex-shrink-0">
                      <p className={`font-black text-xl ${dep.status === 'rejected' ? 'text-rose-600' : 'text-emerald-600'}`}>
                        {dep.amount.toLocaleString('en-US')}
                      </p>
                      <p className="text-xs font-bold text-slate-400">ETB</p>
                      {dep.original_amount && Math.abs(Number(dep.original_amount) - Number(dep.amount)) > 0.001 && (
                        <p className="text-[9.5px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 mt-0.5 whitespace-nowrap">
                          Req: {Number(dep.original_amount).toLocaleString('en-US')}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Phone & Telegram ID — always side-by-side on one full-width row */}
                  {(dep.users?.phone_number || dep.telegram_id) && (
                    <div className="mt-2 flex flex-nowrap items-center justify-start gap-2 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
                      {dep.users?.phone_number && (
                        <a
                          href={`tel:${dep.users.phone_number.replace(/[\s()\-]/g, '')}`}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-emerald-50 hover:bg-emerald-100 active:scale-95 text-emerald-700 border border-emerald-200/90 text-[11px] font-black tracking-tight transition-all shadow-2xs whitespace-nowrap shrink-0"
                          title="Tap to call user"
                        >
                          <PhoneCall size={11} className="shrink-0" />
                          <span className="tabular-nums">{dep.users.phone_number}</span>
                        </a>
                      )}
                      {dep.telegram_id && (
                        <button
                          type="button"
                          onClick={() => copyTxRef(String(dep.telegram_id), `tg_${dep.id}`)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-700 border border-slate-200/90 text-[11px] font-black tracking-tight transition-all shadow-2xs whitespace-nowrap shrink-0"
                          title="Tap to copy Telegram ID"
                        >
                          <span className="tabular-nums">ID: {dep.telegram_id}</span>
                          {copiedRefId === `tg_${dep.id}` ? (
                            <Check size={11} strokeWidth={3} className="text-emerald-600 shrink-0" />
                          ) : (
                            <Copy size={11} className="text-slate-500 shrink-0" />
                          )}
                        </button>
                      )}
                    </div>
                  )}

                  {/* FT / Transaction Ref with 1-click copy */}
                  {(() => {
                    const txRef = dep.transaction_ref || (dep.screenshot_url?.startsWith('ft:') ? dep.screenshot_url.slice(3) : null);
                    if (!txRef) return null;
                    return (
                      <div className="mt-2.5 bg-amber-50/80 border border-amber-200/90 rounded-xl p-2.5 flex items-center justify-between gap-2 shadow-2xs">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center space-x-1.5 text-amber-800">
                            <FileText size={12} className="text-amber-600" />
                            <span className="text-[9.5px] font-black uppercase tracking-wider">FT / Transaction Ref</span>
                          </div>
                          <p className="text-xs font-mono font-black text-slate-900 break-all select-all mt-0.5">
                            {txRef}
                          </p>
                        </div>
                        <button
                          onClick={() => copyTxRef(txRef, dep.id)}
                          className="px-2.5 py-1 bg-white hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[10px] font-black shrink-0 flex items-center gap-1 active:scale-95 transition-all cursor-pointer shadow-2xs"
                        >
                          {copiedRefId === dep.id ? <Check size={11} strokeWidth={3} className="text-emerald-600" /> : <Copy size={11} />}
                          <span>{copiedRefId === dep.id ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                    );
                  })()}

                  {/* Expand/Collapse toggle */}
                  {(() => {
                    const actualScreenshot = dep.screenshot_url && !dep.screenshot_url.startsWith('ft:') ? dep.screenshot_url : null;
                    return (
                      <button
                        onClick={() => setExpandedId(isExpanded ? null : dep.id)}
                        className="mt-3 w-full flex items-center justify-center space-x-1 text-xs font-bold text-blue-500 hover:text-blue-600 py-1 cursor-pointer"
                      >
                        <span>
                          {isExpanded
                            ? 'Hide Details'
                            : actualScreenshot
                            ? 'View Screenshot & Details'
                            : 'View Details'}
                        </span>
                        {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </button>
                    );
                  })()}
                </div>

                {/* Screenshot preview with tap-to-zoom or FT notice */}
                {(() => {
                  if (!isExpanded) return null;
                  const actualScreenshot = dep.screenshot_url && !dep.screenshot_url.startsWith('ft:') ? dep.screenshot_url : null;
                  return (
                    <div className="px-4 pb-3">
                      {actualScreenshot ? (
                        <div
                          onClick={() => setZoomImageUrl(actualScreenshot)}
                          className="relative group rounded-xl overflow-hidden border border-gray-100 cursor-zoom-in bg-slate-900/5 hover:border-yellow-400 transition-colors"
                        >
                          <img
                            src={actualScreenshot}
                            alt="Payment receipt"
                            className="w-full rounded-xl object-contain max-h-72 transition-transform duration-200 group-hover:scale-[1.01]"
                          />
                          <div className="absolute bottom-2 right-2 bg-black/75 hover:bg-black/90 text-white text-xs font-bold px-3 py-1.5 rounded-lg flex items-center space-x-1.5 shadow-lg backdrop-blur-sm">
                            <ZoomIn size={14} className="text-yellow-400" />
                            <span>Tap to Zoom</span>
                          </div>
                        </div>
                      ) : (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-center text-xs font-bold text-slate-500">
                          No screenshot image uploaded — verified via FT / SMS reference above.
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Action buttons (Only show if pending) */}
                {activeTab === 'pending' ? (
                  <div className="border-t border-gray-100">
                    {depositWorkers.filter((w) => String(w.telegram_id) !== String(dep.assigned_worker_id || '')).length > 0 && (
                      <div className="px-3 py-2 bg-indigo-50/70 border-b border-indigo-100/80 flex items-center justify-between gap-2">
                        <span className="text-[10.5px] font-bold text-indigo-800 truncate">
                          {dep.assigned_worker_name
                            ? `Desk: ${dep.assigned_worker_name}`
                            : 'Transfer to another verifier'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setTransferTargetDep(dep)}
                          disabled={isProcessing}
                          className="shrink-0 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white text-[11px] font-black flex items-center gap-1.5 shadow-xs transition-all disabled:opacity-40"
                        >
                          <Send size={12} />
                          <span>Send to Worker</span>
                        </button>
                      </div>
                    )}
                    <div className="grid grid-cols-2">
                      <button
                        onClick={() => openRejectModal(dep)}
                        disabled={isProcessing}
                        className="flex items-center justify-center space-x-2 py-3.5 text-rose-600 font-black text-sm bg-rose-50 hover:bg-rose-100 transition-colors border-r border-gray-100 disabled:opacity-40"
                      >
                        <XCircle size={18} />
                        <span>Reject</span>
                      </button>
                      <button
                        onClick={() => openApproveModal(dep)}
                        disabled={isProcessing}
                        className="flex items-center justify-center space-x-2 py-3.5 text-emerald-600 font-black text-sm bg-emerald-50 hover:bg-emerald-100 transition-colors disabled:opacity-40"
                      >
                        {isProcessing ? (
                          <span>Processing...</span>
                        ) : (
                          <>
                            <CheckCircle2 size={18} />
                            <span>Approve</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ) : activeTab === 'rejected' ? (
                  <div className="bg-rose-50/80 border-t border-rose-100 px-4 py-2.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-rose-700 font-black flex items-center space-x-1.5">
                        <XCircle size={16} />
                        <span>Rejected</span>
                      </span>
                      {dep.updated_at && (
                        <span className="text-[11px] font-bold text-rose-700 font-mono">
                          {formatExactTime(dep.updated_at)}
                        </span>
                      )}
                    </div>
                    {dep.reject_reason && (
                      <div className="bg-white border border-rose-200 rounded-xl px-3 py-2 text-rose-800 font-semibold text-[11px] leading-snug">
                        <span className="text-[9.5px] font-black uppercase text-rose-500 block mb-0.5">
                          Rejection Reason
                        </span>
                        {dep.reject_reason}
                      </div>
                    )}
                    {user?.role === 'admin' && (
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => handleAdminDeleteRejected(dep)}
                        className="w-full py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all disabled:opacity-50"
                      >
                        <Trash2 size={13} />
                        <span>{isProcessing ? 'Deleting...' : 'Delete Permanently (Admin)'}</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="bg-emerald-50/80 border-t border-emerald-100 px-4 py-2.5 flex items-center justify-between text-xs">
                    <span className="text-emerald-700 font-black flex items-center space-x-1.5">
                      <CheckCircle2 size={16} />
                      <span>Approved</span>
                    </span>
                    {dep.updated_at && (
                      <span className="text-[11px] font-bold text-emerald-700 font-mono">
                        {formatExactTime(dep.updated_at)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}

        {!loading && hasMore && (
          <div className="pt-2 pb-4">
            <button
              type="button"
              onClick={() => fetchDeposits(page + 1, true, activeTab, timeFilter, searchQuery)}
              disabled={loadingMore}
              className="w-full py-3 rounded-2xl bg-white border border-slate-200 shadow-sm font-black text-xs text-slate-700 hover:bg-slate-50 active:scale-[0.99] transition-all flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {loadingMore ? (
                <>
                  <RefreshCw size={14} className="animate-spin text-emerald-600" />
                  <span>Loading more...</span>
                </>
              ) : (
                <span>Load 10 More ({Math.max(0, total - filteredDeposits.length).toLocaleString('en-US')} remaining)</span>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
