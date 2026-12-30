import { useState, useEffect } from 'react';
import { useGameStore } from '../store/gameStore';
import { ArrowLeft, Plus, Edit2, Trash2, UploadCloud, Save, X, ChevronDown, CheckCircle2, Landmark, UserCheck, AlertCircle, Clock, Power } from 'lucide-react';
import { Link } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface DepositMethod {
  id: string;
  type: 'cbe' | 'boa' | 'telebirr' | 'mpesa';
  name: string;
  account_number: string;
  logo_url: string;
  min_deposit: number;
  is_active: boolean;
  worker_telegram_id?: string | null;
  worker_name?: string | null;
  start_hour?: number;
  end_hour?: number;
  is_full_24h?: boolean;
  is_in_shift?: boolean;
}

const START_HOURS = Array.from({ length: 24 }, (_, h) => ({
  value: h,
  label: `${String(h).padStart(2, '0')}:00`,
}));

const END_HOURS = Array.from({ length: 25 }, (_, h) => ({
  value: h,
  label: h === 24 ? '24:00' : `${String(h).padStart(2, '0')}:00`,
})).slice(1);

function isShift24h(startH?: number, endH?: number): boolean {
  const s = Number(startH ?? 0);
  const e = Number(endH ?? 24);
  return (s === 0 && e === 24) || s === e;
}

function formatShiftLabel(startH?: number, endH?: number): string {
  const s = Number(startH ?? 0);
  const e = Number(endH ?? 24);
  if (isShift24h(s, e)) return 'Full 24h (0–24)';
  return `${String(s).padStart(2, '0')}:00 – ${String(e).padStart(2, '0')}:00 EAT`;
}

function isShiftActiveNowEat(startH?: number, endH?: number): boolean {
  const eatHour = new Date(Date.now() + 3 * 3600 * 1000).getUTCHours();
  const s = Number(startH ?? 0);
  const e = Number(endH ?? 24);
  if (s === e) return true;
  if (s < e) return eatHour >= s && eatHour < e;
  return eatHour >= s || eatHour < e;
}

interface WorkerOption {
  id: string;
  telegram_id: string;
  username?: string;
  first_name?: string;
  status?: string;
  permissions?: { deposits?: boolean; withdrawals?: boolean };
}

const methodNames: Record<string, string> = {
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

function getAuthHeaders(includeJson = false): Record<string, string> {
  const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
  const pwaToken = typeof window !== 'undefined'
    ? (localStorage.getItem('hdase_pwa_token') || localStorage.getItem('pwa_token'))
    : null;
  const headers: Record<string, string> = {};
  if (includeJson) headers['Content-Type'] = 'application/json';
  if (initData) headers['x-telegram-init-data'] = initData;
  if (pwaToken) {
    headers['x-pwa-token'] = pwaToken;
    headers['x-pwa-auth'] = pwaToken;
    headers['Authorization'] = `Bearer ${pwaToken}`;
  }
  return headers;
}

export default function AdminDepositMethods() {
  const { user } = useGameStore();
  const [methods, setMethods] = useState<DepositMethod[]>([]);
  const [workers, setWorkers] = useState<WorkerOption[]>([]);
  const [loading, setLoading] = useState(true);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showTypeSelect, setShowTypeSelect] = useState(false);
  const [showWorkerSelect, setShowWorkerSelect] = useState(false);

  // Form State
  const [formData, setFormData] = useState({
    type: 'cbe',
    name: '',
    account_number: '',
    min_deposit: 10,
    worker_telegram_id: '',
    start_hour: 0,
    end_hour: 24,
    is_active: true,
  });
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [existingLogoUrl, setExistingLogoUrl] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setLoading(true);
    try {
      const headers = getAuthHeaders();
      const [mRes, wRes] = await Promise.all([
        fetch(`${API_URL}/admin/deposit-methods`, { headers }),
        fetch(`${API_URL}/admin/workers`, { headers }),
      ]);
      if (mRes.ok) {
        setMethods(await mRes.json());
      }
      if (wRes.ok) {
        const wd = await wRes.json();
        setWorkers(wd.workers || []);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const formatWorkerLabel = (w?: WorkerOption | null) => {
    if (!w) return '';
    const name = w.first_name?.trim() || 'Worker';
    return w.username ? `${name} (@${w.username.replace(/^@/, '')})` : `${name} (ID ${w.telegram_id})`;
  };

  const selectedWorkerObj = workers.find(w => String(w.telegram_id) === String(formData.worker_telegram_id));

  const openNewModal = () => {
    setEditingId(null);
    setShowTypeSelect(false);
    setShowWorkerSelect(false);
    setFormData({
      type: 'cbe',
      name: '',
      account_number: '',
      min_deposit: 10,
      worker_telegram_id: workers.length === 1 ? String(workers[0].telegram_id) : '',
      start_hour: 0,
      end_hour: 24,
      is_active: true,
    });
    setFile(null);
    setExistingLogoUrl('');
    setIsModalOpen(true);
  };

  const openEditModal = (method: DepositMethod) => {
    setEditingId(method.id);
    setShowTypeSelect(false);
    setShowWorkerSelect(false);
    setFormData({
      type: method.type,
      name: method.name,
      account_number: method.account_number,
      min_deposit: method.min_deposit,
      worker_telegram_id: method.worker_telegram_id ? String(method.worker_telegram_id) : '',
      start_hour: method.start_hour ?? 0,
      end_hour: method.end_hour ?? 24,
      is_active: method.is_active !== false,
    });
    setFile(null);
    setExistingLogoUrl(method.logo_url || '');
    setIsModalOpen(true);
  };

  const handleToggleActive = async (method: DepositMethod) => {
    const nextActive = method.is_active === false;
    const actionLabel = nextActive ? 'ACTIVATE' : 'DEACTIVATE';
    if (
      !confirm(
        nextActive
          ? `Activate ${methodNames[method.type] || method.type} (${method.account_number}) so users can see and deposit to it?`
          : `Deactivate ${methodNames[method.type] || method.type} (${method.account_number})? Users will NOT see this account anywhere.`
      )
    ) {
      return;
    }
    setTogglingId(method.id);
    try {
      const res = await fetch(`${API_URL}/admin/deposit-methods/${method.id}/toggle`, {
        method: 'PATCH',
        headers: getAuthHeaders(true),
        body: JSON.stringify({ is_active: nextActive }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(`Failed to ${actionLabel.toLowerCase()}: ${err.error || 'Server error'}`);
        return;
      }
      fetchData();
    } catch (err: any) {
      alert(`Failed to ${actionLabel.toLowerCase()}: ${err?.message || 'Network error'}`);
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this deposit method? It will be removed completely from Admin & users without affecting any past deposit history.')) return;
    try {
      const res = await fetch(`${API_URL}/admin/deposit-methods/${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        fetchData();
      } else {
        alert('Delete failed: ' + (data.error || 'Server error'));
      }
    } catch (err: any) {
      console.error(err);
      alert('Delete failed: ' + (err?.message || 'Network error'));
    }
  };

  const uploadLogo = async (fileToUpload: File): Promise<string> => {
    const res = await fetch(`${API_URL}/upload/presign`, {
      method: 'POST',
      headers: getAuthHeaders(true),
      body: JSON.stringify({ filename: fileToUpload.name, contentType: fileToUpload.type }),
    });

    if (!res.ok) {
      const errData = await res.json();
      throw new Error(errData.error || 'Failed to get upload URL');
    }

    const { uploadUrl, publicUrl } = await res.json();

    const uploadRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': fileToUpload.type },
      body: fileToUpload,
    });

    if (!uploadRes.ok) {
      throw new Error('Cloudflare rejected the upload. Check R2 CORS settings.');
    }

    return publicUrl;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.worker_telegram_id.trim()) {
      alert('Please select a Worker from the dropdown list. Every deposit method must be assigned to a worker.');
      return;
    }

    setIsSubmitting(true);

    try {
      let finalLogoUrl = existingLogoUrl;
      if (file) {
        finalLogoUrl = await uploadLogo(file);
      }

      const payload = {
        ...formData,
        logo_url: finalLogoUrl,
        is_active: formData.is_active !== false,
      };

      const url = editingId
        ? `${API_URL}/admin/deposit-methods/${editingId}`
        : `${API_URL}/admin/deposit-methods`;

      const res = await fetch(url, {
        method: editingId ? 'PUT' : 'POST',
        headers: getAuthHeaders(true),
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        setIsModalOpen(false);
        fetchData();
      } else {
        const err = await res.json();
        alert('API Error: ' + err.error);
      }
    } catch (err: any) {
      console.error(err);
      alert(`Save failed! ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (user?.role !== 'admin') {
    return <div className="p-10 text-center font-bold text-slate-600">Admin only!</div>;
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      {/* Header */}
      <div className="bg-white px-4 py-4 rounded-b-2xl shadow-sm border-b border-gray-100 flex items-center justify-between sticky top-0 z-10">
        <Link to="/admin" className="p-2 bg-slate-100 rounded-full text-slate-600 hover:bg-slate-200 transition-colors">
          <ArrowLeft size={18} />
        </Link>
        <div className="text-center">
          <h1 className="font-black text-slate-800 text-lg tracking-tight">Deposit Methods</h1>
          <p className="text-[10px] font-bold text-slate-400">Assign each account to a specific worker</p>
        </div>
        <button onClick={openNewModal} className="p-2.5 bg-yellow-400 text-yellow-950 rounded-full hover:bg-yellow-500 shadow-sm transition-transform active:scale-95">
          <Plus size={18} strokeWidth={3} />
        </button>
      </div>

      {/* List of Methods */}
      <div className="p-4 space-y-3">
        {loading ? (
          <p className="text-center text-slate-500 mt-10 font-medium">Loading...</p>
        ) : methods.length === 0 ? (
          <div className="bg-white border-2 border-dashed border-gray-200 rounded-2xl p-10 text-center flex flex-col items-center">
            <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mb-3">
              <Landmark size={24} className="text-slate-400" />
            </div>
            <p className="text-slate-500 font-medium">No deposit methods found.</p>
            <p className="text-xs text-slate-400 mt-1">Click the + button to add one.</p>
          </div>
        ) : (
          methods.map((method) => {
            const isActive = method.is_active !== false;
            return (
            <div
              key={method.id}
              className={`bg-white p-4 rounded-2xl shadow-sm border flex items-center justify-between gap-2 transition-opacity ${
                isActive ? 'border-gray-100' : 'border-rose-200 bg-rose-50/30 opacity-80'
              }`}
            >
              <div className="flex items-center space-x-3.5 min-w-0">
                {method.logo_url ? (
                  <img src={method.logo_url} alt="Logo" className={`w-12 h-12 rounded-xl object-contain bg-slate-50 border border-slate-100 p-1 shrink-0 ${!isActive ? 'grayscale' : ''}`} />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center text-slate-400 text-[10px] font-bold shrink-0">NO IMG</div>
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h3 className="font-bold text-slate-800 leading-tight truncate">{methodNames[method.type] || method.type}</h3>
                    {!isActive && (
                      <span className="px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[9px] font-black uppercase tracking-wide shrink-0">
                        Deactivated
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 font-bold uppercase tracking-wider mt-0.5 truncate">
                    Account Name: {method.name}
                  </p>
                  <p className="text-sm font-black text-slate-700 mt-0.5">{method.account_number}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {method.worker_name || method.worker_telegram_id ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-[10px] font-black">
                        <UserCheck size={11} />
                        <span>Worker: {method.worker_name || method.worker_telegram_id}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-[10px] font-black">
                        <AlertCircle size={11} />
                        <span>No Worker Assigned (Tap Edit)</span>
                      </span>
                    )}

                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-black ${
                        isActive && isShiftActiveNowEat(method.start_hour, method.end_hour)
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                          : 'bg-slate-100 border-slate-200 text-slate-500'
                      }`}
                    >
                      <Clock size={10} />
                      <span>{formatShiftLabel(method.start_hour, method.end_hour)}</span>
                      <span className="opacity-75">
                        • {!isActive ? 'HIDDEN' : isShiftActiveNowEat(method.start_hour, method.end_hour) ? 'ON SHIFT' : 'OFF SHIFT'}
                      </span>
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex flex-col space-y-2 shrink-0">
                <button
                  type="button"
                  disabled={togglingId === method.id}
                  onClick={() => handleToggleActive(method)}
                  title={isActive ? 'Deactivate (hide from users)' : 'Activate (show to users)'}
                  className={`p-2.5 rounded-xl transition-colors disabled:opacity-50 ${
                    isActive
                      ? 'bg-emerald-50 text-emerald-600 hover:bg-emerald-100'
                      : 'bg-slate-200 text-slate-600 hover:bg-slate-300'
                  }`}
                >
                  <Power size={16} />
                </button>
                <button onClick={() => openEditModal(method)} className="p-2.5 bg-blue-50 text-blue-600 rounded-xl hover:bg-blue-100 transition-colors">
                  <Edit2 size={16} />
                </button>
                <button onClick={() => handleDelete(method.id)} className="p-2.5 bg-rose-50 text-rose-600 rounded-xl hover:bg-rose-100 transition-colors">
                  <Trash2 size={16} />
                </button>
              </div>
            </div>
          );
          })
        )}
      </div>

      {/* Main Form Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center sm:p-4">
          <div className="bg-white w-full max-w-sm rounded-t-3xl sm:rounded-3xl shadow-xl overflow-hidden max-h-[92vh] overflow-y-auto animate-slide-up">
            <div className="px-5 py-4 border-b border-gray-100 flex justify-between items-center bg-slate-50/50 sticky top-0 z-10">
              <h2 className="font-black text-slate-800 text-lg">{editingId ? 'Edit Method' : 'Add New Method'}</h2>
              <button onClick={() => setIsModalOpen(false)} className="bg-white p-2 rounded-full text-slate-400 hover:text-slate-600 shadow-sm border border-gray-100">
                <X size={18} strokeWidth={3} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              {/* Custom Bank Method Type Dropdown */}
              <div className="relative">
                <label className="block text-[10px] font-black text-slate-400 tracking-wider mb-1.5">METHOD TYPE *</label>
                <button
                  type="button"
                  onClick={() => {
                    setShowTypeSelect(!showTypeSelect);
                    setShowWorkerSelect(false);
                  }}
                  className="w-full bg-slate-50 border border-gray-200 rounded-xl px-4 py-3 text-sm font-bold text-slate-700 flex justify-between items-center text-left focus:border-blue-500 transition-all"
                >
                  <span>{methodNames[formData.type] || formData.type}</span>
                  <ChevronDown size={18} className={`text-slate-400 transition-transform ${showTypeSelect ? 'rotate-180' : ''}`} />
                </button>

                {showTypeSelect && (
                  <div className="absolute top-full left-0 right-0 mt-1.5 bg-white rounded-xl shadow-xl border border-gray-100 z-50 overflow-y-auto max-h-56">
                    <div className="flex flex-col">
                      {Object.entries(methodNames).map(([key, name]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => {
                            setFormData({ ...formData, type: key });
                            setShowTypeSelect(false);
                          }}
                          className={`w-full text-left px-4 py-3 font-bold flex items-center justify-between transition-colors border-b border-gray-50 last:border-0 text-sm ${
                            formData.type === key ? 'bg-blue-50/50 text-blue-600' : 'bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span>{name}</span>
                          {formData.type === key && <CheckCircle2 size={16} className="text-blue-500" />}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* REQUIRED: Assigned Worker Dropdown */}
              <div className="relative">
                <label className="block text-[10px] font-black text-indigo-600 tracking-wider mb-1.5">
                  ASSIGNED WORKER (REQUIRED) *
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setShowWorkerSelect(!showWorkerSelect);
                    setShowTypeSelect(false);
                  }}
                  className={`w-full border rounded-xl px-4 py-3 text-sm font-bold flex justify-between items-center text-left transition-all ${
                    formData.worker_telegram_id
                      ? 'bg-indigo-50/60 border-indigo-300 text-indigo-900'
                      : 'bg-rose-50/50 border-rose-300 text-rose-700'
                  }`}
                >
                  <span className="truncate">
                    {selectedWorkerObj
                      ? formatWorkerLabel(selectedWorkerObj)
                      : formData.worker_telegram_id
                      ? `Worker ID: ${formData.worker_telegram_id}`
                      : '-- Select Worker from List --'}
                  </span>
                  <ChevronDown size={18} className={`shrink-0 transition-transform ${showWorkerSelect ? 'rotate-180' : ''}`} />
                </button>
                <p className="text-[10px] text-slate-400 font-semibold mt-1">
                  Only this worker receives notifications &amp; verifies deposits sent to this account.
                </p>

                {showWorkerSelect && (
                  <div className="absolute top-full left-0 right-0 mt-1.5 bg-white rounded-xl shadow-xl border border-gray-200 z-50 overflow-y-auto max-h-56">
                    {workers.length === 0 ? (
                      <div className="p-4 text-center text-xs font-bold text-slate-500">
                        No workers found. Promote a user to Worker in Admin → Users first.
                      </div>
                    ) : (
                      workers.map(w => {
                        const isPicked = String(formData.worker_telegram_id) === String(w.telegram_id);
                        return (
                          <button
                            key={w.telegram_id}
                            type="button"
                            onClick={() => {
                              setFormData({ ...formData, worker_telegram_id: String(w.telegram_id) });
                              setShowWorkerSelect(false);
                            }}
                            className={`w-full text-left px-4 py-3 flex items-center justify-between border-b border-gray-50 last:border-0 transition-colors ${
                              isPicked ? 'bg-indigo-50 text-indigo-700' : 'bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-black truncate">{formatWorkerLabel(w)}</p>
                              <p className="text-[10px] text-slate-400 font-semibold">
                                ID: {w.telegram_id}
                                {w.permissions?.deposits === false ? ' • Deposits OFF' : ' • Deposits ✓'}
                              </p>
                            </div>
                            {isPicked && <CheckCircle2 size={16} className="text-indigo-600 shrink-0" />}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[10px] font-black text-slate-400 tracking-wider mb-1.5">
                  ACCOUNT HOLDER NAME (SHOWN TO USER WHEN COPYING) *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Abebe Kebede (Telebirr / CBE name)"
                  className="w-full bg-slate-50 border border-gray-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-all"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                />
              </div>

              <div>
                <label className="block text-[10px] font-black text-slate-400 tracking-wider mb-1.5">ACCOUNT / PHONE NUMBER *</label>
                <input
                  type="text"
                  required
                  placeholder={formData.type === 'cbe' || formData.type === 'boa' ? '1000123456789' : '0911234567'}
                  className="w-full bg-slate-50 border border-gray-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-all"
                  value={formData.account_number}
                  onChange={(e) => setFormData({ ...formData, account_number: e.target.value })}
                />
              </div>

              {/* Active Shift Schedule (0-24 Hours EAT) */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] font-black text-slate-700 tracking-wider flex items-center gap-1.5">
                    <Clock size={12} className="text-emerald-600" />
                    <span>DISPLAY SHIFT HOURS (0–24h EAT)</span>
                  </label>
                  <span
                    className={`text-[9px] font-black px-2 py-0.5 rounded-full border ${
                      isShiftActiveNowEat(formData.start_hour, formData.end_hour)
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                    }`}
                  >
                    {isShiftActiveNowEat(formData.start_hour, formData.end_hour) ? 'ON NOW' : 'OFF NOW'}
                  </span>
                </div>

                {/* Quick mode switch: Full 24h vs Custom Shift */}
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, start_hour: 0, end_hour: 24 })}
                    className={`py-2 px-2.5 rounded-xl text-[11px] font-black border transition-all ${
                      isShift24h(formData.start_hour, formData.end_hour)
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    🕒 Full 24 Hours
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (isShift24h(formData.start_hour, formData.end_hour)) {
                        setFormData({ ...formData, start_hour: 21, end_hour: 2 });
                      }
                    }}
                    className={`py-2 px-2.5 rounded-xl text-[11px] font-black border transition-all ${
                      !isShift24h(formData.start_hour, formData.end_hour)
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    ⏱️ Shift (e.g. 21–02)
                  </button>
                </div>

                {/* Start & End Hour Pickers */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[9px] font-black text-slate-400 uppercase mb-1">
                      Start Hour (EAT)
                    </label>
                    <select
                      value={formData.start_hour}
                      onChange={(e) => setFormData({ ...formData, start_hour: Number(e.target.value) })}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-black text-slate-800 outline-none focus:border-blue-500"
                    >
                      {START_HOURS.map((h) => (
                        <option key={h.value} value={h.value}>
                          {h.label} ({h.value}h)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] font-black text-slate-400 uppercase mb-1">
                      End Hour (EAT)
                    </label>
                    <select
                      value={formData.end_hour}
                      onChange={(e) => setFormData({ ...formData, end_hour: Number(e.target.value) })}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-black text-slate-800 outline-none focus:border-blue-500"
                    >
                      {END_HOURS.map((h) => (
                        <option key={h.value} value={h.value}>
                          {h.label} ({h.value}h)
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* 1-tap Shift Presets */}
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: '0–24 (Full)', s: 0, e: 24 },
                    { label: '06–21 (Day)', s: 6, e: 21 },
                    { label: '21–02 (Night)', s: 21, e: 2 },
                    { label: '08–20', s: 8, e: 20 },
                  ].map((p) => {
                    const active = formData.start_hour === p.s && formData.end_hour === p.e;
                    return (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => setFormData({ ...formData, start_hour: p.s, end_hour: p.e })}
                        className={`px-2 py-1 rounded-lg text-[9.5px] font-black border transition-all ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>

                <p className="text-[9.5px] text-slate-500 font-semibold leading-snug">
                  {isShift24h(formData.start_hour, formData.end_hour)
                    ? 'Shown 24/7. If multiple workers are active at the same hour, users are randomly balanced across them.'
                    : `Active daily from ${String(formData.start_hour).padStart(2, '0')}:00 to ${String(formData.end_hour).padStart(2, '0')}:00 EAT${formData.start_hour > formData.end_hour ? ' (overnight)' : ''}.`}
                </p>
              </div>

              <div>
                <label className="block text-[10px] font-black text-slate-400 tracking-wider mb-1.5">MIN DEPOSIT (ETB) *</label>
                <input
                  type="number"
                  required
                  min="1"
                  className="w-full bg-slate-50 border border-gray-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-all"
                  value={formData.min_deposit}
                  onChange={(e) => setFormData({ ...formData, min_deposit: Number(e.target.value) })}
                />
              </div>

              <div>
                <label className="block text-[10px] font-black text-slate-400 tracking-wider mb-1.5">LOGO IMAGE</label>
                <div className="flex items-center space-x-3">
                  <label className="flex-1 bg-blue-50 text-blue-600 px-4 py-3 rounded-xl text-center font-bold text-sm cursor-pointer border border-blue-100 flex justify-center items-center space-x-2 hover:bg-blue-100 transition-colors">
                    <UploadCloud size={18} />
                    <span>Choose Image</span>
                    <input type="file" accept="image/*" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
                  </label>
                  {(file || existingLogoUrl) && (
                    <div className="w-12 h-12 rounded-xl bg-slate-50 border border-gray-200 flex-shrink-0 flex items-center justify-center p-1 shadow-inner">
                      <img
                        src={file ? URL.createObjectURL(file) : existingLogoUrl}
                        alt="Preview"
                        className="w-full h-full object-contain rounded-lg"
                      />
                    </div>
                  )}
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full bg-yellow-400 hover:bg-yellow-500 text-yellow-950 font-black py-3.5 rounded-xl flex items-center justify-center space-x-2 mt-2 shadow-sm disabled:opacity-50 transition-all active:scale-95"
              >
                {isSubmitting ? <span>Saving...</span> : <><Save size={18} /> <span>Save Method</span></>}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
