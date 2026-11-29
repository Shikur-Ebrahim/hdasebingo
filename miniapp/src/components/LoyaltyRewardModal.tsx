import { useState, useEffect, useRef } from 'react';
import { Gift, Sparkles, CheckCircle2, X, RefreshCw } from 'lucide-react';
import WebApp from '@twa-dev/sdk';
import { useGameStore } from '../store/gameStore';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface LoyaltyReward {
  id: string;
  telegram_id: string;
  amount: number;
  title: string;
  message: string;
  status: 'pending' | 'claimed' | 'revoked';
}

interface Props {
  reward: LoyaltyReward;
  onClaimSuccess: (newBonus: number, addedAmount: number) => void;
  onClose: () => void;
}

export default function LoyaltyRewardModal({ reward, onClaimSuccess, onClose }: Props) {
  const { refreshBalance } = useGameStore();
  const [claiming, setClaiming] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [particles, setParticles] = useState<Array<{ id: number; left: number; delay: number; color: string; size: number }>>([]);

  // Synthesize triumphant celebration sound via Web Audio API
  const playCelebrationChime = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        ctx.resume();
      }

      // Chord progression: C5 -> E5 -> G5 -> C6 with fanfare flourish
      const notes = [523.25, 659.25, 783.99, 1046.50, 1318.51];
      const now = ctx.currentTime;

      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = i === notes.length - 1 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(freq, now + i * 0.12);

        gain.gain.setValueAtTime(0, now + i * 0.12);
        gain.gain.linearRampToValueAtTime(0.35, now + i * 0.12 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.12 + 0.65);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now + i * 0.12);
        osc.stop(now + i * 0.12 + 0.7);
      });
    } catch {
      // Audio autoplay policy fallback
    }
  };

  // Generate festive confetti particles on mount & win
  useEffect(() => {
    const colors = ['#F59E0B', '#EC4899', '#10B981', '#3B82F6', '#8B5CF6', '#F43F5E'];
    const newParticles = Array.from({ length: 32 }).map((_, i) => ({
      id: i,
      left: Math.random() * 96,
      delay: Math.random() * 2,
      color: colors[i % colors.length],
      size: Math.random() * 8 + 6,
    }));
    setParticles(newParticles);
  }, [claimed]);

  const handleClaim = async () => {
    if (claiming || claimed) return;
    setClaiming(true);
    setErrorMsg(null);

    try {
      const initData = typeof WebApp !== 'undefined' ? WebApp.initData : '';
      const pwaToken = typeof window !== 'undefined' 
        ? (localStorage.getItem('hdase_pwa_token') || localStorage.getItem('pwa_token')) 
        : null;

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (initData) headers['x-telegram-init-data'] = initData;
      if (pwaToken) headers['x-pwa-token'] = pwaToken;

      const res = await fetch(`${API_URL}/player/loyalty-reward/claim`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ rewardId: reward.id }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setClaimed(true);
        playCelebrationChime();
        await refreshBalance();
        onClaimSuccess(data.new_bonus_balance, data.added_amount);

        // Auto close after 3.5 seconds of joyful animation
        setTimeout(() => {
          onClose();
        }, 3600);
      } else {
        setErrorMsg(data.error || 'ሽልማቱን መቀበል አልተቻለም። እባክዎ እንደገና ይሞክሩ።');
      }
    } catch {
      setErrorMsg('የኔትወርክ ችግር ተፈጥሯል፣ እባክዎ እንደገና ይሞክሩ።');
    } finally {
      setClaiming(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in duration-300">
      {/* FALLING CONFETTI / PARTICLES */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        {particles.map((p) => (
          <div
            key={p.id}
            className="absolute rounded-full animate-pulse"
            style={{
              left: `${p.left}%`,
              top: `${(p.id * 3) % 90}%`,
              width: `${p.size}px`,
              height: `${p.size}px`,
              backgroundColor: p.color,
              boxShadow: `0 0 10px ${p.color}`,
              opacity: claimed ? 0.9 : 0.6,
              transform: `rotate(${p.delay * 90}deg)`,
              animation: `floatParticle ${2.5 + p.delay}s ease-in-out infinite alternate`,
            }}
          />
        ))}
      </div>

      <style>{`
        @keyframes floatParticle {
          0% { transform: translateY(0px) rotate(0deg); opacity: 0.4; }
          50% { opacity: 0.9; }
          100% { transform: translateY(-20px) rotate(180deg); opacity: 0.4; }
        }
        @keyframes radiantGlow {
          0% { transform: scale(1) rotate(0deg); opacity: 0.5; }
          50% { transform: scale(1.15) rotate(180deg); opacity: 0.85; }
          100% { transform: scale(1) rotate(360deg); opacity: 0.5; }
        }
      `}</style>

      {/* MODAL CARD */}
      <div className="relative w-full max-w-sm bg-gradient-to-b from-[#181d36] via-[#11162b] to-[#0b0e1d] text-white rounded-3xl p-6 shadow-2xl border border-amber-500/40 overflow-hidden text-center">
        {/* Glow backdrop behind gift */}
        <div
          className="absolute -top-12 left-1/2 -translate-x-1/2 w-64 h-64 bg-gradient-to-tr from-amber-500/25 via-pink-500/25 to-yellow-400/25 rounded-full blur-3xl pointer-events-none"
          style={{ animation: 'radiantGlow 8s linear infinite' }}
        />

        {/* Close button (top right) */}
        {!claimed && (
          <button
            onClick={onClose}
            className="absolute top-4 right-4 w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white/70 hover:text-white flex items-center justify-center transition-all z-10"
          >
            <X size={16} />
          </button>
        )}

        {/* REWARD OR CELEBRATION CONTENT */}
        {!claimed ? (
          <div className="relative z-10 space-y-4">
            {/* Top Pill */}
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-gradient-to-r from-amber-500/20 to-pink-500/20 border border-amber-500/40 text-[11px] font-bold text-amber-300">
              <Sparkles size={13} className="text-amber-400 animate-spin" />
              <span>ልዩ የታማኝነት ሽልማት</span>
            </div>

            {/* Glowing 3D Gift Box Animation */}
            <div className="relative mx-auto w-24 h-24 flex items-center justify-center">
              <div className="absolute inset-0 bg-amber-500/30 rounded-full blur-xl animate-pulse" />
              <div className="w-20 h-20 rounded-2xl bg-gradient-to-tr from-amber-500 via-pink-500 to-yellow-400 p-0.5 shadow-xl shadow-amber-500/30 flex items-center justify-center">
                <div className="w-full h-full bg-[#11162b] rounded-2xl flex items-center justify-center">
                  <Gift size={44} className="text-amber-400 animate-bounce" />
                </div>
              </div>
            </div>

            {/* Amharic Headings */}
            <div className="space-y-1">
              <h2 className="text-xl font-black text-white tracking-wide">
                እንኳን ደስ አሎት! 🎉
              </h2>
              <p className="text-xs font-semibold text-amber-300/90">
                {reward.title || 'የታማኝነት ሽልማት ተበርክቶሎታል!'}
              </p>
            </div>

            {/* Big Highlight Amount Card */}
            <div className="bg-gradient-to-r from-amber-500/15 via-pink-500/15 to-amber-500/15 border border-amber-500/40 rounded-2xl py-3 px-4 shadow-inner">
              <div className="text-3xl font-black text-amber-400 drop-shadow-md tracking-tight">
                +{reward.amount} <span className="text-xl text-yellow-300 font-bold">ETB</span>
              </div>
              <div className="text-[11px] font-bold text-pink-300 mt-0.5">
                🎁 ወደ ቦነስ ሒሳብዎ የሚጨመር
              </div>
            </div>

            {/* Amharic Explanatory Message */}
            <p className="text-xs text-slate-300 leading-relaxed font-medium px-2">
              {reward.message || 'ውድ ደንበኛችን፣ በጨዋታችን ላይ ላሳዩት ታማኝነት የተበረከተ ልዩ የቦነስ ሽልማት! አሁኑኑ ተቀብለው ጨዋታዎን ይቀጥሉ!'}
            </p>

            {/* Error Message if any */}
            {errorMsg && (
              <div className="text-xs font-bold text-rose-400 bg-rose-500/15 border border-rose-500/30 rounded-xl p-2.5">
                {errorMsg}
              </div>
            )}

            {/* CLAIM BUTTON */}
            <button
              onClick={handleClaim}
              disabled={claiming}
              className="w-full py-3.5 rounded-2xl font-black text-sm text-slate-950 bg-gradient-to-r from-yellow-400 via-amber-400 to-yellow-500 hover:from-yellow-300 hover:to-amber-400 shadow-xl shadow-amber-500/30 active:scale-98 transition-all flex items-center justify-center space-x-2 border border-yellow-200 disabled:opacity-50"
            >
              {claiming ? (
                <>
                  <RefreshCw size={17} className="animate-spin text-slate-950" />
                  <span>እየተቀበለ ነው...</span>
                </>
              ) : (
                <>
                  <Gift size={18} />
                  <span>🎁 ሽልማቱን ተቀበል (Claim Reward)</span>
                </>
              )}
            </button>
          </div>
        ) : (
          /* CELEBRATION SUCCESS VIEW */
          <div className="relative z-10 space-y-4 py-3 animate-in zoom-in-95 duration-400">
            {/* Animated Check & Trophy */}
            <div className="mx-auto w-20 h-20 rounded-full bg-emerald-500/20 border-2 border-emerald-400 flex items-center justify-center shadow-lg shadow-emerald-500/30">
              <CheckCircle2 size={46} className="text-emerald-400 animate-bounce" />
            </div>

            <div className="space-y-1">
              <h2 className="text-2xl font-black text-white">
                በተሳካ ሁኔታ ተቀብለዋል! 🎊
              </h2>
              <p className="text-xs font-bold text-emerald-400">
                +{reward.amount} ETB ወደ ቦነስ ሒሳብዎ ገብቷል!
              </p>
            </div>

            <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-3 text-xs text-emerald-200 font-semibold leading-relaxed">
              🎉 የቦነስ ሒሳብዎ ጨምሯል! አሁኑኑ በደስታ መጫወት እና ማሸነፍ ይችላሉ።
            </div>

            <button
              onClick={onClose}
              className="w-full py-3 rounded-2xl font-black text-xs text-white bg-gradient-to-r from-emerald-600 to-teal-600 shadow-lg shadow-emerald-600/30 active:scale-98 transition-all"
            >
              ጨዋታ ጀምር (Start Playing)
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
