import React, { useRef, useState, useCallback, useEffect } from 'react';
import WebApp from '@twa-dev/sdk';

interface PatternLockGridProps {
  onComplete: (pattern: string) => void;
  error?: boolean;
  success?: boolean;
  disabled?: boolean;
  size?: number;
  theme?: 'dark' | 'light';
}

const DOT_COORDS: Array<{ id: number; row: number; col: number }> = [
  { id: 0, row: 0, col: 0 },
  { id: 1, row: 0, col: 1 },
  { id: 2, row: 0, col: 2 },
  { id: 3, row: 1, col: 0 },
  { id: 4, row: 1, col: 1 },
  { id: 5, row: 1, col: 2 },
  { id: 6, row: 2, col: 0 },
  { id: 7, row: 2, col: 1 },
  { id: 8, row: 2, col: 2 },
];

// Standard Android pattern midpoint lookup: e.g. 0->2 skips through 1
function getMidpointDot(a: number, b: number): number | null {
  const ra = Math.floor(a / 3);
  const ca = a % 3;
  const rb = Math.floor(b / 3);
  const cb = b % 3;
  if ((ra + rb) % 2 === 0 && (ca + cb) % 2 === 0) {
    const rm = (ra + rb) / 2;
    const cm = (ca + cb) / 2;
    const mid = rm * 3 + cm;
    if (mid !== a && mid !== b) return mid;
  }
  return null;
}

export const PatternLockGrid: React.FC<PatternLockGridProps> = ({
  onComplete,
  error = false,
  success = false,
  disabled = false,
  size = 240,
  theme = 'dark',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [isDrawing, setIsDrawing] = useState(false);
  const [pointerPos, setPointerPos] = useState<{ x: number; y: number } | null>(null);
  const selectedRef = useRef<number[]>([]);

  const pad = size * 0.16;
  const step = (size - pad * 2) / 2;

  const getDotCenter = useCallback(
    (id: number) => {
      const col = id % 3;
      const row = Math.floor(id / 3);
      return { x: pad + col * step, y: pad + row * step };
    },
    [pad, step]
  );

  // Clear drawn trace shortly after error/success reset
  useEffect(() => {
    if (error) {
      const t = setTimeout(() => {
        selectedRef.current = [];
        setSelected([]);
        setPointerPos(null);
      }, 650);
      return () => clearTimeout(t);
    }
  }, [error]);

  const triggerHaptic = () => {
    try {
      if (typeof WebApp !== 'undefined' && WebApp.HapticFeedback) {
        WebApp.HapticFeedback.selectionChanged();
      } else if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(14);
      }
    } catch {}
  };

  const getRelativePoint = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  };

  const hitTestDot = (x: number, y: number): number | null => {
    const hitRadius = Math.max(22, step * 0.34);
    for (const dot of DOT_COORDS) {
      const c = getDotCenter(dot.id);
      const dist = Math.hypot(x - c.x, y - c.y);
      if (dist <= hitRadius) return dot.id;
    }
    return null;
  };

  const pushDot = (dotId: number) => {
    const cur = selectedRef.current;
    if (cur.includes(dotId)) return;
    const next = [...cur];
    if (next.length > 0) {
      const mid = getMidpointDot(next[next.length - 1], dotId);
      if (mid !== null && !next.includes(mid)) {
        next.push(mid);
      }
    }
    next.push(dotId);
    selectedRef.current = next;
    setSelected(next);
    triggerHaptic();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const pt = getRelativePoint(e.clientX, e.clientY);
    if (!pt) return;
    selectedRef.current = [];
    setSelected([]);
    setIsDrawing(true);
    setPointerPos(pt);
    const hit = hitTestDot(pt.x, pt.y);
    if (hit !== null) {
      pushDot(hit);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDrawing || disabled) return;
    const pt = getRelativePoint(e.clientX, e.clientY);
    if (!pt) return;
    setPointerPos(pt);
    const hit = hitTestDot(pt.x, pt.y);
    if (hit !== null) {
      pushDot(hit);
    }
  };

  const finishDrawing = () => {
    if (!isDrawing) return;
    setIsDrawing(false);
    setPointerPos(null);
    const finalDots = selectedRef.current;
    if (finalDots.length > 0) {
      onComplete(finalDots.join('-'));
    }
    setTimeout(() => {
      if (!error && !success) {
        selectedRef.current = [];
        setSelected([]);
      }
    }, 320);
  };

  const lineStroke = error
    ? '#f43f5e'
    : success
    ? '#10b981'
    : theme === 'dark'
    ? '#34d399'
    : '#4f46e5';

  const polylinePoints = selected
    .map((id) => {
      const c = getDotCenter(id);
      return `${c.x},${c.y}`;
    })
    .join(' ');

  const lastCenter = selected.length > 0 ? getDotCenter(selected[selected.length - 1]) : null;

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrawing}
      onPointerCancel={finishDrawing}
      style={{ width: size, height: size, touchAction: 'none' }}
      className={`relative select-none mx-auto rounded-3xl ${
        theme === 'dark'
          ? 'bg-slate-900/80 border border-white/10 shadow-inner'
          : 'bg-slate-50 border border-slate-200 shadow-inner'
      }`}
    >
      <svg width={size} height={size} className="absolute inset-0 pointer-events-none">
        {selected.length >= 2 && (
          <polyline
            points={polylinePoints}
            fill="none"
            stroke={lineStroke}
            strokeWidth={5}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.85}
          />
        )}
        {isDrawing && lastCenter && pointerPos && (
          <line
            x1={lastCenter.x}
            y1={lastCenter.y}
            x2={pointerPos.x}
            y2={pointerPos.y}
            stroke={lineStroke}
            strokeWidth={4}
            strokeLinecap="round"
            opacity={0.55}
          />
        )}
      </svg>

      {DOT_COORDS.map((dot) => {
        const c = getDotCenter(dot.id);
        const isActive = selected.includes(dot.id);
        return (
          <div
            key={dot.id}
            style={{
              left: c.x - 18,
              top: c.y - 18,
              width: 36,
              height: 36,
            }}
            className="absolute flex items-center justify-center pointer-events-none"
          >
            <div
              className={`rounded-full transition-all duration-150 flex items-center justify-center ${
                isActive
                  ? error
                    ? 'w-8 h-8 bg-rose-500/25 ring-2 ring-rose-400'
                    : success
                    ? 'w-8 h-8 bg-emerald-500/25 ring-2 ring-emerald-400'
                    : theme === 'dark'
                    ? 'w-8 h-8 bg-emerald-400/25 ring-2 ring-emerald-400'
                    : 'w-8 h-8 bg-indigo-500/20 ring-2 ring-indigo-500'
                  : 'w-6 h-6'
              }`}
            >
              <div
                className={`rounded-full transition-all duration-150 ${
                  isActive
                    ? error
                      ? 'w-3.5 h-3.5 bg-rose-400'
                      : success
                      ? 'w-3.5 h-3.5 bg-emerald-400'
                      : theme === 'dark'
                      ? 'w-3.5 h-3.5 bg-emerald-400'
                      : 'w-3.5 h-3.5 bg-indigo-600'
                    : theme === 'dark'
                    ? 'w-3 h-3 bg-slate-400/70'
                    : 'w-3 h-3 bg-slate-400'
                }`}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};
