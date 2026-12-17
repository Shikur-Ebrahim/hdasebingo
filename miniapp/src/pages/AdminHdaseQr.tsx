import { useState, useEffect, useRef, useCallback } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { 
  ArrowLeft, Download, Share2, Copy, Check, CheckCircle2, 
  Send, ExternalLink, Sparkles, QrCode, Smartphone, RefreshCw, Edit3
} from 'lucide-react';
import { Link } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import { useGameStore } from '../store/gameStore';
import { renderHdaseLuxuryFlyer } from '../lib/hdaseFlyer';

const API_URL = import.meta.env.VITE_API_URL || '/api';

export default function AdminHdaseQr() {
  const { user } = useGameStore();
  const botUsername = import.meta.env.VITE_BOT_USERNAME || 'hdasebingo_bot';

  // Preset options for QR code link
  // 1. 'qr' (Adwa exact format: https://t.me/hdasebingo_bot?start=qr) - auto-starts bot & delivers play button instantly
  // 2. 'bot' (https://t.me/hdasebingo_bot - direct bot chat page)
  // 3. 'play' (https://t.me/hdasebingo_bot?start=play)
  // 4. 'direct_app' (https://t.me/hdasebingo_bot/app - if BotFather short name is configured)
  // 5. 'custom' (admin typed link)
  const [selectedPreset, setSelectedPreset] = useState<'qr' | 'bot' | 'play' | 'direct_app' | 'custom'>('qr');
  const [customUrl, setCustomUrl] = useState(`https://t.me/${botUsername}?start=qr`);
  
  const [copiedLink, setCopiedLink] = useState(false);
  const [downloadedFlyer, setDownloadedFlyer] = useState(false);
  const [isSavingFlyer, setIsSavingFlyer] = useState(false);
  const [flyerSentToTg, setFlyerSentToTg] = useState(false);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);

  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Determine active target link
  const targetLink = selectedPreset === 'custom' 
    ? customUrl 
    : selectedPreset === 'qr'
      ? `https://t.me/${botUsername}?start=qr`
      : selectedPreset === 'bot'
        ? `https://t.me/${botUsername}`
        : selectedPreset === 'play'
          ? `https://t.me/${botUsername}?start=play`
          : `https://t.me/${botUsername}/app`;

  const triggerHaptic = (style: 'light' | 'medium' | 'heavy' = 'light') => {
    try {
      if (WebApp?.HapticFeedback) {
        WebApp.HapticFeedback.impactOccurred(style);
      }
    } catch {}
  };

  const triggerSuccessHaptic = () => {
    try {
      if (WebApp?.HapticFeedback) {
        WebApp.HapticFeedback.notificationOccurred('success');
      }
    } catch {}
  };

  // Generate high-resolution luxury flyer (750 x 1150) using shared HDASE renderer
  const generateFlyerImage = useCallback((): string | null => {
    return renderHdaseLuxuryFlyer(qrCanvasRef.current, botUsername);
  }, [botUsername]);

  // Refresh preview when target link changes
  const refreshPreview = useCallback(() => {
    setTimeout(() => {
      const url = generateFlyerImage();
      if (url) setPreviewDataUrl(url);
    }, 120);
  }, [generateFlyerImage]);

  useEffect(() => {
    refreshPreview();
  }, [refreshPreview, targetLink]);

  // Download directly to device / gallery
  const handleDownloadFlyer = () => {
    triggerHaptic('medium');
    const dataUrl = generateFlyerImage();
    if (!dataUrl) return;

    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `hdasebingo-official-qr.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    setDownloadedFlyer(true);
    triggerSuccessHaptic();
    setTimeout(() => setDownloadedFlyer(false), 2500);
  };

  // Deliver directly to Admin's Telegram Chat so they can tap "Save to Gallery"
  const handleSendFlyerToTelegram = async () => {
    triggerHaptic('heavy');
    const dataUrl = generateFlyerImage();
    if (!dataUrl) return;

    setIsSavingFlyer(true);
    try {
      const res = await fetch(`${API_URL}/player/send-flyer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-telegram-init-data': WebApp?.initData || '',
        },
        body: JSON.stringify({
          image_base64: dataUrl,
          room_name: 'Official HDASE BINGO Bot QR',
        }),
      });

      if (res.ok) {
        setFlyerSentToTg(true);
        triggerSuccessHaptic();
        setTimeout(() => setFlyerSentToTg(false), 4000);
      } else {
        // Fallback: download directly
        handleDownloadFlyer();
      }
    } catch (e) {
      console.error('Error sending flyer to Telegram:', e);
      handleDownloadFlyer();
    } finally {
      setIsSavingFlyer(false);
    }
  };

  // Native Web Share API (share as image to camera roll or social)
  const handleShareFlyer = async () => {
    triggerHaptic('light');
    const dataUrl = generateFlyerImage();
    if (!dataUrl) return;

    try {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      const file = new File([blob], 'hdasebingo-qr.png', { type: 'image/png' });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: 'HDASE BINGO Official QR',
          text: `Scan to play HDASE BINGO on Telegram (@${botUsername})!`,
          files: [file],
        });
        triggerSuccessHaptic();
        return;
      }
    } catch (e) {
      console.log('Share canceled or not supported', e);
    }

    // Fallback: copy link
    handleCopyLink();
  };

  const handleCopyLink = () => {
    triggerHaptic('light');
    navigator.clipboard.writeText(targetLink).then(() => {
      setCopiedLink(true);
      triggerSuccessHaptic();
      setTimeout(() => setCopiedLink(false), 2000);
    });
  };

  if (!user || user.role !== 'admin') {
    return <div className="p-10 text-center font-bold text-slate-600">Access Denied!</div>;
  }

  return (
    <div className="flex flex-col min-h-screen bg-slate-50 text-slate-900 pb-16">
      {/* Hidden high-res QR code canvas for flyer drawing */}
      <div style={{ position: 'absolute', top: -9999, left: -9999, opacity: 0, pointerEvents: 'none' }}>
        <QRCodeCanvas
          ref={qrCanvasRef}
          value={targetLink}
          size={600}
          level="H"
          marginSize={2}
          bgColor="#ffffff"
          fgColor="#000000"
        />
      </div>

      {/* Header */}
      <div className="bg-white border-b border-slate-200 px-4 py-4 sticky top-0 z-30 shadow-sm flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <Link
            to="/admin"
            className="w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 active:scale-95 transition-all"
          >
            <ArrowLeft size={20} />
          </Link>
          <div>
            <h1 className="text-lg font-black text-slate-900 flex items-center space-x-1.5">
              <span>HDASE QR Code</span>
              <Sparkles size={16} className="text-amber-500 fill-amber-500" />
            </h1>
            <p className="text-xs text-slate-500 font-medium">Official Bot Launch & Mini App Scanner</p>
          </div>
        </div>

        <button
          onClick={refreshPreview}
          className="p-2 rounded-xl bg-slate-100 text-slate-600 hover:bg-slate-200 active:scale-95 transition-all"
          title="Refresh Flyer"
        >
          <RefreshCw size={18} />
        </button>
      </div>

      <div className="p-4 max-w-xl mx-auto w-full space-y-4">
        {/* Preset Selector Card */}
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">QR Code Link Mode</span>
            <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
              @{botUsername}
            </span>
          </div>

          {/* Quick Presets */}
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => { triggerHaptic('light'); setSelectedPreset('qr'); }}
              className={`p-2.5 rounded-xl border text-center transition-all ${
                selectedPreset === 'qr'
                  ? 'border-amber-500 bg-amber-50/80 shadow-sm ring-1 ring-amber-400 font-black text-amber-900'
                  : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold'
              }`}
            >
              <div className="text-xs font-bold">⭐ ?start=qr</div>
              <div className="text-[10px] text-slate-500 mt-0.5">Adwa Auto-Start (Recommended)</div>
            </button>

            <button
              onClick={() => { triggerHaptic('light'); setSelectedPreset('bot'); }}
              className={`p-2.5 rounded-xl border text-center transition-all ${
                selectedPreset === 'bot'
                  ? 'border-amber-500 bg-amber-50/80 shadow-sm ring-1 ring-amber-400 font-black text-amber-900'
                  : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold'
              }`}
            >
              <div className="text-xs font-bold">🤖 @{botUsername}</div>
              <div className="text-[10px] text-slate-500 mt-0.5">Direct Bot Page</div>
            </button>

            <button
              onClick={() => { triggerHaptic('light'); setSelectedPreset('play'); }}
              className={`p-2.5 rounded-xl border text-center transition-all ${
                selectedPreset === 'play'
                  ? 'border-amber-500 bg-amber-50/80 shadow-sm ring-1 ring-amber-400 font-black text-amber-900'
                  : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold'
              }`}
            >
              <div className="text-xs font-bold">🎮 ?start=play</div>
              <div className="text-[10px] text-slate-500 mt-0.5">Play Direct</div>
            </button>

            <button
              onClick={() => { triggerHaptic('light'); setSelectedPreset('direct_app'); }}
              className={`p-2.5 rounded-xl border text-center transition-all ${
                selectedPreset === 'direct_app'
                  ? 'border-amber-500 bg-amber-50/80 shadow-sm ring-1 ring-amber-400 font-black text-amber-900'
                  : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold'
              }`}
            >
              <div className="text-xs font-bold">📱 /app</div>
              <div className="text-[10px] text-slate-500 mt-0.5">Direct Mini App</div>
            </button>
          </div>

          {/* Editable / Current URL */}
          <div className="space-y-1.5 pt-1">
            <label className="text-[11px] font-bold text-slate-500 flex items-center justify-between">
              <span>Encoded URL:</span>
              {selectedPreset === 'qr' && <span className="text-emerald-600 font-semibold">✓ Exact Adwa match (auto-start)</span>}
            </label>
            <div className="flex items-center space-x-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
              <input
                type="text"
                value={selectedPreset === 'custom' ? customUrl : targetLink}
                onChange={(e) => {
                  setSelectedPreset('custom');
                  setCustomUrl(e.target.value);
                }}
                className="text-xs font-mono text-slate-800 bg-transparent flex-1 focus:outline-none"
                placeholder="https://t.me/hdasebingo_bot?start=qr"
              />
              <button
                onClick={handleCopyLink}
                className="px-2.5 py-1 text-xs font-bold rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 active:scale-95 transition-all flex items-center space-x-1 shrink-0"
              >
                {copiedLink ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                <span>{copiedLink ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            onClick={handleDownloadFlyer}
            className="flex items-center justify-center space-x-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white font-black py-3.5 px-4 rounded-2xl shadow-md shadow-amber-500/20 active:scale-95 transition-all text-xs"
          >
            {downloadedFlyer ? <CheckCircle2 size={16} /> : <Download size={16} />}
            <span>{downloadedFlyer ? 'Saved to Files!' : 'Download Image'}</span>
          </button>

          <button
            onClick={handleSendFlyerToTelegram}
            disabled={isSavingFlyer}
            className="flex items-center justify-center space-x-2 bg-blue-600 hover:bg-blue-700 text-white font-black py-3.5 px-4 rounded-2xl shadow-md shadow-blue-500/20 active:scale-95 transition-all text-xs disabled:opacity-50"
          >
            {isSavingFlyer ? (
              <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : flyerSentToTg ? (
              <CheckCircle2 size={16} />
            ) : (
              <Send size={16} />
            )}
            <span>{flyerSentToTg ? 'Sent to Telegram!' : 'Save to Gallery'}</span>
          </button>
        </div>

        {/* Secondary Actions */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            onClick={handleShareFlyer}
            className="flex items-center justify-center space-x-2 bg-white hover:bg-slate-50 text-slate-700 font-bold py-3 px-4 rounded-2xl border border-slate-200 shadow-sm active:scale-95 transition-all text-xs"
          >
            <Share2 size={15} className="text-amber-600" />
            <span>Share Flyer</span>
          </button>

          <a
            href={targetLink}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center space-x-2 bg-white hover:bg-slate-50 text-slate-700 font-bold py-3 px-4 rounded-2xl border border-slate-200 shadow-sm active:scale-95 transition-all text-xs"
          >
            <ExternalLink size={15} className="text-blue-600" />
            <span>Test Link</span>
          </a>
        </div>

        {/* Gallery tip */}
        <div className="bg-amber-50 border border-amber-200/80 rounded-2xl p-3.5 text-xs text-amber-900 space-y-1">
          <p className="font-bold flex items-center space-x-1.5">
            <span>💡 How Scanning Works:</span>
          </p>
          <p className="text-[11px] text-amber-800 leading-relaxed">
            Scanning <b>?start=qr</b> (default) triggers the Telegram Bot directly without showing "Restart", and immediately presents the player with the <b>START PLAYING</b> button to launch the Mini App!
          </p>
        </div>

        {/* Live Poster Preview */}
        <div className="bg-white rounded-3xl p-3 border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between px-2 py-1.5 mb-2">
            <span className="text-xs font-black text-slate-700">Flyer Preview (High Resolution)</span>
            <span className="text-[10px] font-bold text-slate-400">750 × 1150 px</span>
          </div>

          <div className="relative rounded-2xl overflow-hidden border border-slate-200 shadow-inner bg-slate-100 flex items-center justify-center">
            {previewDataUrl ? (
              <img
                src={previewDataUrl}
                alt="HDASE BINGO QR Flyer"
                className="w-full h-auto object-contain select-none"
              />
            ) : (
              <div className="py-24 flex flex-col items-center justify-center space-y-2 text-slate-400">
                <div className="w-8 h-8 border-3 border-amber-500 border-t-transparent rounded-full animate-spin" />
                <span className="text-xs font-semibold">Rendering HDASE Flyer...</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
