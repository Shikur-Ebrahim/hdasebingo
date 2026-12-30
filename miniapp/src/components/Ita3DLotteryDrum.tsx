import { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2, VolumeX, Trophy, Sparkles, Clock } from 'lucide-react';
import confetti from 'canvas-confetti';

export interface ItaWinnerView {
  rank: 1 | 2 | 3;
  ticket_number: number;
  user_id: string;
  telegram_id: string;
  name: string;
  phone: string;
  prize: number;
  revealed_at: string;
  credited: boolean;
}

interface Ita3DLotteryDrumProps {
  /** Only actual sold ticket numbers are placed inside the drum chamber */
  soldTicketNumbers: number[];
  isSpinning: boolean;
  isScheduled?: boolean;
  drawAt?: string | null;
  nextRevealAt?: string | null;
  winners: ItaWinnerView[];
  serverTimeOffsetMs?: number;
  isAm?: boolean;
}

const BALL_PALETTES = [
  'radial-gradient(circle at 32% 28%, #fff7ed 0%, #fbbf24 38%, #d97706 78%, #78350f 100%)',
  'radial-gradient(circle at 32% 28%, #eff6ff 0%, #60a5fa 38%, #2563eb 78%, #1e3a8a 100%)',
  'radial-gradient(circle at 32% 28%, #ecfdf5 0%, #34d399 38%, #059669 78%, #064e3b 100%)',
  'radial-gradient(circle at 32% 28%, #fef2f2 0%, #f87171 38%, #dc2626 78%, #7f1d1d 100%)',
  'radial-gradient(circle at 32% 28%, #f5f3ff 0%, #a78bfa 38%, #7c3aed 78%, #4c1d95 100%)',
  'radial-gradient(circle at 32% 28%, #fff1f2 0%, #fb7185 38%, #e11d48 78%, #881337 100%)',
];

function playTone(ctx: AudioContext, freq: number, duration: number, type: OscillatorType = 'sine', volume = 0.08) {
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch {
    // Audio blocked by browser policy
  }
}

function playWinnerFanfare(ctx: AudioContext) {
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((freq, i) => {
    setTimeout(() => playTone(ctx, freq, 0.35, 'triangle', 0.11), i * 110);
  });
}

function formatCountdown(targetIso: string | null | undefined, offsetMs: number): string {
  if (!targetIso) return '00:00';
  const diff = Math.max(0, Math.floor((new Date(targetIso).getTime() - (Date.now() + offsetMs)) / 1000));
  const mins = Math.floor(diff / 60);
  const secs = diff % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function Ita3DLotteryDrum({
  soldTicketNumbers,
  isSpinning,
  isScheduled = false,
  drawAt,
  nextRevealAt,
  winners,
  serverTimeOffsetMs = 0,
  isAm = true,
}: Ita3DLotteryDrumProps) {
  const [soundOn, setSoundOn] = useState(true);
  const [countdown, setCountdown] = useState('00:00');
  const [spotlightWinner, setSpotlightWinner] = useState<ItaWinnerView | null>(null);
  const prevWinnerCountRef = useRef(winners.length);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const [rollingNum, setRollingNum] = useState<number>(1);

  const ensureAudio = () => {
    if (!soundOn) return null;
    if (!audioCtxRef.current) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (AC) audioCtxRef.current = new AC();
    }
    if (audioCtxRef.current?.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  };

  // Only show balls for actual SOLD ticket numbers that haven't already been drawn out!
  const remainingBallNumbers = useMemo(() => {
    const wonSet = new Set(winners.map((w) => w.ticket_number));
    return Array.from(new Set(soldTicketNumbers))
      .filter((n) => !wonSet.has(n))
      .sort((a, b) => a - b);
  }, [soldTicketNumbers, winners]);

  const balls = useMemo(() => {
    const count = remainingBallNumbers.length;
    if (count === 0) return [];
    return remainingBallNumbers.map((num, idx) => {
      const angle = (idx / count) * Math.PI * 2;
      const ring = idx % 3;
      const radius = 26 + ring * 18;
      const baseX = Math.cos(angle) * radius;
      const baseY = Math.sin(angle) * radius * 0.72 + (idx % 2 === 0 ? 12 : -8);
      return {
        num,
        palette: BALL_PALETTES[(num - 1 + BALL_PALETTES.length) % BALL_PALETTES.length],
        baseX,
        baseY,
        duration: 1.35 + (idx % 5) * 0.26,
        delay: -(idx * 0.21),
        size: num >= 100 ? 30 : 35,
      };
    });
  }, [remainingBallNumbers]);

  // Countdown tick
  useEffect(() => {
    const target = isSpinning ? nextRevealAt : isScheduled ? drawAt : null;
    if (!target) {
      setCountdown('00:00');
      return;
    }
    setCountdown(formatCountdown(target, serverTimeOffsetMs));
    const timer = setInterval(() => {
      setCountdown(formatCountdown(target, serverTimeOffsetMs));
    }, 500);
    return () => clearInterval(timer);
  }, [isSpinning, isScheduled, nextRevealAt, drawAt, serverTimeOffsetMs]);

  // Rapidly cycle preview drum number ONLY across sold remaining ticket numbers
  useEffect(() => {
    if (!isSpinning || remainingBallNumbers.length === 0) return;
    const interval = setInterval(() => {
      const n = remainingBallNumbers[Math.floor(Math.random() * remainingBallNumbers.length)];
      setRollingNum(n);
      const ctx = ensureAudio();
      if (ctx && Math.random() < 0.35) {
        playTone(ctx, 280 + Math.random() * 240, 0.045, 'square', 0.018);
      }
    }, 95);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSpinning, remainingBallNumbers, soundOn]);

  // Trigger dramatic confetti + fanfare + spotlight whenever a new winner is revealed!
  useEffect(() => {
    if (winners.length > prevWinnerCountRef.current) {
      const latest = [...winners].sort((a, b) => b.rank - a.rank)[winners.length - 1] || winners[winners.length - 1];
      const newest = [...winners].sort(
        (a, b) => new Date(b.revealed_at).getTime() - new Date(a.revealed_at).getTime()
      )[0];
      if (newest) {
        setSpotlightWinner(newest);
        const ctx = ensureAudio();
        if (ctx) playWinnerFanfare(ctx);

        confetti({
          particleCount: newest.rank === 1 ? 130 : 85,
          spread: 75,
          origin: { y: 0.45 },
          colors: ['#fbbf24', '#f59e0b', '#10b981', '#3b82f6', '#ffffff'],
        });
        setTimeout(() => {
          setSpotlightWinner((cur) => (cur?.rank === newest.rank ? null : cur));
        }, 7000);
      }
    }
    prevWinnerCountRef.current = winners.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [winners]);

  const nextRank = Math.min(3, winners.length + 1);
  const rankBadgeText =
    nextRank === 1
      ? isAm ? '🥇 1ኛ አሸናፊ በመምረጥ ላይ...' : '🥇 Drawing 1st Winner...'
      : nextRank === 2
      ? isAm ? '🥈 2ኛ አሸናፊ በመምረጥ ላይ...' : '🥈 Drawing 2nd Winner...'
      : isAm ? '🥉 3ኛ አሸናፊ በመምረጥ ላይ...' : '🥉 Drawing 3rd Winner...';

  return (
    <div className="relative overflow-hidden rounded-3xl bg-gradient-to-b from-[#0b1224] via-[#131d3a] to-[#090f1f] border border-amber-400/35 shadow-2xl p-4 text-white">
      {/* Custom 3D keyframes */}
      <style>{`
        @keyframes itaOrbitX {
          0%   { transform: translate(-50%, -50%) translate3d(var(--bx), var(--by), 20px) rotate(0deg) scale(1); }
          25%  { transform: translate(-50%, -50%) translate3d(calc(var(--bx) * -0.6), calc(var(--by) * -0.9), 48px) rotate(110deg) scale(1.12); }
          50%  { transform: translate(-50%, -50%) translate3d(calc(var(--bx) * -0.95), calc(var(--by) * 0.45), -18px) rotate(220deg) scale(0.84); }
          75%  { transform: translate(-50%, -50%) translate3d(calc(var(--bx) * 0.55), calc(var(--by) * -0.7), 38px) rotate(310deg) scale(1.06); }
          100% { transform: translate(-50%, -50%) translate3d(var(--bx), var(--by), 20px) rotate(360deg) scale(1); }
        }
        @keyframes itaFloatIdle {
          0%, 100% { transform: translate(-50%, -50%) translate3d(var(--bx), var(--by), 0px) scale(1); }
          50%      { transform: translate(-50%, -50%) translate3d(var(--bx), calc(var(--by) - 8px), 10px) scale(1.04); }
        }
        @keyframes itaRingSpinA {
          from { transform: rotateX(70deg) rotateZ(0deg); }
          to   { transform: rotateX(70deg) rotateZ(360deg); }
        }
        @keyframes itaRingSpinB {
          from { transform: rotateY(72deg) rotateZ(0deg); }
          to   { transform: rotateY(72deg) rotateZ(-360deg); }
        }
        @keyframes itaRaySpin {
          from { transform: translate(-50%, -50%) rotate(0deg); }
          to   { transform: translate(-50%, -50%) rotate(360deg); }
        }
        @keyframes itaEjectBall {
          0%   { transform: translateY(38px) scale(0.22) rotate(-320deg); opacity: 0; filter: blur(2px); }
          45%  { transform: translateY(-28px) scale(1.22) rotate(18deg); opacity: 1; filter: blur(0px); }
          72%  { transform: translateY(6px) scale(0.96) rotate(-5deg); opacity: 1; }
          100% { transform: translateY(0px) scale(1) rotate(0deg); opacity: 1; }
        }
        @keyframes itaGlowAura {
          0%, 100% { box-shadow: 0 0 36px rgba(251,191,36,0.75), 0 0 70px rgba(245,158,11,0.35), inset 0 0 24px rgba(251,191,36,0.25); }
          50%      { box-shadow: 0 0 58px rgba(251,191,36,1), 0 0 110px rgba(251,191,36,0.6), inset 0 0 36px rgba(251,191,36,0.45); }
        }
        @keyframes itaShockwave {
          0%   { transform: translate(-50%, -50%) scale(0.35); opacity: 0.9; }
          100% { transform: translate(-50%, -50%) scale(1.65); opacity: 0; }
        }
        @keyframes itaPopWinner {
          0%   { transform: scale(0.6) translateY(18px); opacity: 0; }
          65%  { transform: scale(1.04) translateY(-4px); opacity: 1; }
          100% { transform: scale(1) translateY(0px); opacity: 1; }
        }
        @keyframes itaBallEnter {
          0%   { transform: translate(-50%, -50%) translate3d(var(--bx), calc(var(--by) - 42px), 30px) scale(0.3); opacity: 0; }
          70%  { transform: translate(-50%, -50%) translate3d(var(--bx), calc(var(--by) + 5px), 10px) scale(1.08); opacity: 1; }
          100% { transform: translate(-50%, -50%) translate3d(var(--bx), var(--by), 0px) scale(1); opacity: 1; }
        }
      `}</style>

      {/* Ambient radial lighting */}
      <div className="pointer-events-none absolute -top-14 left-1/2 -translate-x-1/2 w-64 h-64 rounded-full bg-amber-500/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-16 right-0 w-48 h-48 rounded-full bg-emerald-500/15 blur-3xl" />

      {/* Top status bar */}
      <div className="relative z-10 flex items-center justify-between gap-2 mb-2">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-300 text-[10px] font-black tracking-wide">
          <Sparkles size={12} className={isSpinning ? 'animate-spin' : 'animate-pulse'} />
          <span>
            {isSpinning
              ? rankBadgeText
              : isScheduled
              ? isAm ? '⏰ የዕጣ ሰዓት ተቆርጧል' : '⏰ Draw Scheduled'
              : winners.length >= 3 || (winners.length > 0 && !isSpinning)
              ? isAm ? '🏆 እጣው ተጠናቅቋል' : '🏆 Draw Completed'
              : isAm ? '🎰 የዕጣ ማሽን' : '🎰 Lottery Drum'}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setSoundOn((s) => !s)}
          className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-amber-200 transition-all active:scale-90"
          aria-label="Toggle Sound"
        >
          {soundOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
        </button>
      </div>

      {/* 3D Chamber */}
      <div className="relative flex flex-col items-center justify-center py-2">
        <div
          className="relative w-52 h-52 sm:w-56 sm:h-56"
          style={{ perspective: '900px', transformStyle: 'preserve-3d' }}
        >
          {/* Outer rotating golden 3D gyroscopic rings */}
          <div
            className="pointer-events-none absolute inset-0 rounded-full border-2 border-amber-400/60 shadow-[0_0_24px_rgba(251,191,36,0.35)]"
            style={{
              animation: `itaRingSpinA ${isSpinning ? '1.6s' : '7s'} linear infinite`,
              transformStyle: 'preserve-3d',
            }}
          />
          <div
            className="pointer-events-none absolute inset-2 rounded-full border-2 border-sky-400/45 shadow-[0_0_20px_rgba(56,189,248,0.28)]"
            style={{
              animation: `itaRingSpinB ${isSpinning ? '2.1s' : '9s'} linear infinite`,
              transformStyle: 'preserve-3d',
            }}
          />

          {/* Main 3D glass sphere chamber */}
          <div
            className="relative w-full h-full rounded-full overflow-hidden border border-white/25 shadow-[inset_0_0_40px_rgba(251,191,36,0.22),0_20px_50px_rgba(0,0,0,0.65)]"
            style={{
              background:
                'radial-gradient(circle at 30% 22%, rgba(255,255,255,0.22) 0%, rgba(15,23,42,0.55) 45%, rgba(2,6,23,0.92) 100%)',
              transformStyle: 'preserve-3d',
            }}
          >
            {/* Empty chamber message when 0 tickets bought yet */}
            {balls.length === 0 && !isSpinning && !spotlightWinner && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
                <span className="text-3xl font-black text-white/20 leading-none">0</span>
                <span className="text-[10px] font-bold text-slate-400/75 mt-1">
                  {isAm ? 'ቲኬት ሲገዛ እዚህ ይታያል' : 'Balls appear as tickets sell'}
                </span>
              </div>
            )}

            {/* Tumbling 3D Keno Balls — ONLY sold ticket numbers */}
            {balls.map((b) => (
              <div
                key={b.num}
                className="absolute left-1/2 top-1/2 rounded-full flex items-center justify-center font-black text-slate-900 select-none shadow-[0_6px_14px_rgba(0,0,0,0.55),inset_0_-3px_6px_rgba(0,0,0,0.35)]"
                style={{
                  width: `${b.size}px`,
                  height: `${b.size}px`,
                  background: b.palette,
                  ['--bx' as any]: `${b.baseX}px`,
                  ['--by' as any]: `${b.baseY}px`,
                  animation: isSpinning
                    ? `itaOrbitX ${b.duration}s ease-in-out ${b.delay}s infinite`
                    : `itaBallEnter 0.45s cubic-bezier(0.22, 1, 0.36, 1) 1, itaFloatIdle ${b.duration + 2.2}s ease-in-out ${b.delay}s infinite`,
                }}
              >
                <span className="w-[62%] h-[62%] rounded-full bg-white/95 flex items-center justify-center text-[11px] font-black shadow-inner">
                  {b.num}
                </span>
              </div>
            ))}

            {/* Center spotlight live rolling number during spin */}
            {isSpinning && !spotlightWinner && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="w-16 h-16 rounded-full bg-gradient-to-br from-amber-300 via-yellow-400 to-orange-500 p-[3px] shadow-[0_0_35px_rgba(251,191,36,0.95)] animate-pulse">
                  <div className="w-full h-full rounded-full bg-slate-950/95 flex items-center justify-center">
                    <span className="text-2xl font-black text-amber-300 tabular-nums">{rollingNum}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Glass dome highlight reflection */}
            <div
              className="pointer-events-none absolute top-2 left-6 w-20 h-10 rounded-full opacity-40 blur-[1px]"
              style={{
                background: 'linear-gradient(180deg, rgba(255,255,255,0.85), rgba(255,255,255,0))',
                transform: 'rotate(-24deg)',
              }}
            />
          </div>

          {/* 3D Golden Pedestal */}
          <div className="mx-auto -mt-2 w-32 h-3.5 rounded-full bg-gradient-to-r from-amber-700 via-yellow-400 to-amber-700 shadow-[0_8px_20px_rgba(245,158,11,0.45)]" />

          {/* Spotlight Winner Eject / Pop-Out Overlay with shockwave & ray burst */}
          {spotlightWinner && (
            <div
              className="absolute inset-0 z-20 flex flex-col items-center justify-center rounded-full bg-slate-950/90 backdrop-blur-sm border-2 border-amber-400 shadow-[0_0_55px_rgba(251,191,36,0.9)]"
              style={{ animation: 'itaPopWinner 0.45s cubic-bezier(0.22, 1, 0.36, 1) forwards, itaGlowAura 1.4s ease-in-out infinite' }}
            >
              {/* Expanding golden shockwaves */}
              <div
                className="pointer-events-none absolute left-1/2 top-1/2 w-40 h-40 rounded-full border-2 border-amber-300/80"
                style={{ animation: 'itaShockwave 1.1s ease-out infinite' }}
              />
              <div
                className="pointer-events-none absolute left-1/2 top-1/2 w-40 h-40 rounded-full border-2 border-emerald-300/60"
                style={{ animation: 'itaShockwave 1.1s ease-out 0.35s infinite' }}
              />
              <div
                className="pointer-events-none absolute left-1/2 top-1/2 w-56 h-56 opacity-25 rounded-full"
                style={{
                  background:
                    'repeating-conic-gradient(from 0deg, #fbbf24 0deg 12deg, transparent 12deg 24deg)',
                  animation: 'itaRaySpin 8s linear infinite',
                }}
              />
              <span className="relative text-[10px] font-black px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 mb-1.5 shadow">
                {spotlightWinner.rank === 1 ? '🥇 1ST WINNER' : spotlightWinner.rank === 2 ? '🥈 2ND WINNER' : '🥉 3RD WINNER'}
              </span>
              <div
                className="relative w-20 h-20 rounded-full bg-gradient-to-br from-yellow-200 via-amber-400 to-orange-600 flex items-center justify-center shadow-[0_0_40px_rgba(251,191,36,0.95)] border-2 border-white"
                style={{ animation: 'itaEjectBall 0.72s cubic-bezier(0.22, 1, 0.36, 1) forwards' }}
              >
                <span className="w-[52px] h-[52px] rounded-full bg-white text-slate-950 flex items-center justify-center text-3xl font-black shadow-inner">
                  {spotlightWinner.ticket_number}
                </span>
              </div>
              <p className="relative mt-2 text-sm font-black text-white max-w-[165px] truncate">
                {spotlightWinner.name}
              </p>
              <p className="relative text-[10.5px] font-bold text-amber-300">
                {spotlightWinner.phone}
              </p>
              <p className="relative mt-0.5 text-xs font-black text-emerald-400">
                +{spotlightWinner.prize.toLocaleString()} ብር
              </p>
            </div>
          )}
        </div>

        {/* Countdown pill under drum */}
        {(isSpinning || isScheduled) && (
          <div className="mt-4 inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-white/10 border border-amber-400/35 backdrop-blur-md">
            <Clock size={14} className="text-amber-400 animate-pulse" />
            <span className="text-[11px] font-bold text-slate-200">
              {isSpinning
                ? isAm ? `ለ${nextRank}ኛው አሸናፊ የቀረ ሰዓት` : `Next winner (${nextRank}) in`
                : isAm ? 'እጣው የሚወጣበት ሰዓት' : 'Draw starts in'}
            </span>
            <span className="text-sm font-black text-amber-300 tabular-nums tracking-wider">
              {countdown}
            </span>
          </div>
        )}
      </div>

      {/* Live Winners Podium */}
      {winners.length > 0 && (
        <div className="relative z-10 mt-3 grid grid-cols-3 gap-2">
          {[1, 2, 3].map((rank) => {
            const w = winners.find((x) => x.rank === rank);
            const medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : '🥉';
            const borderCls =
              rank === 1
                ? 'border-amber-400/70 bg-amber-500/15'
                : rank === 2
                ? 'border-slate-300/60 bg-slate-400/15'
                : 'border-orange-400/60 bg-orange-500/15';

            return (
              <div
                key={rank}
                className={`rounded-2xl border p-2 text-center transition-all ${
                  w ? borderCls : 'border-white/10 bg-white/5 opacity-60'
                }`}
              >
                <div className="flex items-center justify-center gap-1 text-[10px] font-black text-slate-200">
                  <span>{medal}</span>
                  <span>{isAm ? `${rank}ኛ` : `#${rank}`}</span>
                </div>
                {w ? (
                  <>
                    <div className="mx-auto my-1 w-9 h-9 rounded-full bg-white text-slate-950 flex items-center justify-center text-sm font-black shadow-md">
                      {w.ticket_number}
                    </div>
                    <p className="text-[10px] font-black text-white truncate">{w.name}</p>
                    <p className="text-[8.5px] font-bold text-amber-200 truncate">{w.phone}</p>
                    <p className="text-[10px] font-black text-emerald-300 mt-0.5">
                      {w.prize.toLocaleString()} ብር
                    </p>
                  </>
                ) : (
                  <div className="py-4 flex flex-col items-center justify-center text-slate-400">
                    <Trophy size={14} className="opacity-40 mb-1" />
                    <span className="text-[9px] font-bold">{isAm ? 'በመጠባበቅ ላይ' : 'Waiting'}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
