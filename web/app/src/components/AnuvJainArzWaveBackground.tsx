import { useEffect, useRef } from 'react';
import { FLOATING_TITLE_STREAMS } from './anuvJainExclusive';

export interface AnuvJainArzWaveBackgroundProps {
  paused?: boolean;
  className?: string;
}

/**
 * Exclusive Now Playing background for "Arz Kiya Hai – Anuv Jain (Coke Studio Bharat)".
 *
 * Layering (strictly behind main album artwork and controls at -z-1):
 * 1. Deep reddish-brown cinematic foundation.
 * 2. Official Anuv Jain song titles drifting smoothly LEFT -> RIGHT along independent sine waves.
 * 3. Warm red & burnt-orange atmospheric color diffusion & edge vignette.
 *
 * Driven by a single delta-time requestAnimationFrame mutating GPU translate3d directly
 * (zero React re-renders per frame; 60 Hz & 120 Hz smooth; pauses when hidden or reduced-motion).
 */
export function AnuvJainArzWaveBackground({ paused = false, className = '' }: AnuvJainArzWaveBackgroundProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const reducedMotionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    let viewportW = root.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1440);
    const widths = FLOATING_TITLE_STREAMS.map((_, i) => itemRefs.current[i]?.offsetWidth || 220);

    // Independent horizontal positions initialized across the full viewport span.
    const posX = FLOATING_TITLE_STREAMS.map((stream, i) => {
      const span = viewportW + widths[i]! + 160;
      return stream.initialProgress * span - widths[i]! - 80;
    });

    let elapsed = 0;
    let lastTs = 0;
    let rafId = 0;
    let disposed = false;

    const applyTransforms = () => {
      for (let i = 0; i < FLOATING_TITLE_STREAMS.length; i++) {
        const el = itemRefs.current[i];
        if (!el) continue;
        const stream = FLOATING_TITLE_STREAMS[i]!;
        const x = posX[i]!;
        const y = Math.sin(elapsed * stream.waveFreq + stream.phase) * stream.waveAmpPx;
        el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
      }
    };

    const measure = () => {
      viewportW = root.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1440);
      for (let i = 0; i < FLOATING_TITLE_STREAMS.length; i++) {
        const w = itemRefs.current[i]?.offsetWidth;
        if (w && w > 0) widths[i] = w;
      }
    };

    const shouldAnimate = () =>
      !disposed &&
      !pausedRef.current &&
      !(typeof document !== 'undefined' && document.visibilityState === 'hidden') &&
      !reducedMotionQuery?.matches;

    const tick = (ts: number) => {
      rafId = 0;
      if (!shouldAnimate()) return;
      const dt = lastTs ? Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000)) : 1 / 60;
      lastTs = ts;
      elapsed += dt;

      for (let i = 0; i < FLOATING_TITLE_STREAMS.length; i++) {
        const stream = FLOATING_TITLE_STREAMS[i]!;
        let nextX = posX[i]! + stream.speedPx * dt;
        const exitEdge = viewportW + 80;
        if (nextX > exitEdge) {
          // Re-enter naturally from beyond the left edge with zero jump.
          nextX = -widths[i]! - 80;
        }
        posX[i] = nextX;
      }

      applyTransforms();
      rafId = requestAnimationFrame(tick);
    };

    const syncLoop = () => {
      if (disposed) return;
      if (shouldAnimate()) {
        if (!rafId) {
          lastTs = 0;
          rafId = requestAnimationFrame(tick);
        }
      } else if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    measure();
    applyTransforms();
    syncLoop();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        measure();
        applyTransforms();
      });
      ro.observe(root);
    }

    const onVisibility = () => syncLoop();
    const onReducedMotion = () => syncLoop();

    document.addEventListener('visibilitychange', onVisibility);
    reducedMotionQuery?.addEventListener?.('change', onReducedMotion);

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      reducedMotionQuery?.removeEventListener?.('change', onReducedMotion);
    };
  }, [paused]);

  return (
    <div
      ref={rootRef}
      className={`pointer-events-none absolute inset-0 -z-1 overflow-hidden select-none${className ? ` ${className}` : ''}`}
      aria-hidden="true"
      data-exclusive-bg="anuv-jain-arz-kiya-hai"
      data-paused={paused || undefined}
      style={{
        // Layer 1: Deep reddish-brown cinematic foundation matching the reference atmosphere.
        background:
          'radial-gradient(ellipse 95% 85% at 50% 42%, #3a140c 0%, #240b07 48%, #140504 100%)',
      }}
    >
      {/* Layer 2: Floating Anuv Jain song titles drifting left-to-right along smooth sine waves */}
      <div className="absolute inset-0 overflow-hidden" data-floating-titles>
        {FLOATING_TITLE_STREAMS.map((stream, index) => (
          <span
            key={stream.id}
            ref={(el) => {
              itemRefs.current[index] = el;
            }}
            data-wave-title={stream.title}
            data-wave-tier={stream.tier}
            className="absolute left-0 whitespace-nowrap will-change-transform"
            style={{
              top: `${stream.topPct}%`,
              fontSize: stream.fontSize,
              fontWeight: stream.fontWeight,
              letterSpacing: stream.letterSpacing,
              color: `rgba(255, 246, 238, ${stream.opacity})`,
              filter: stream.blurPx > 0 ? `blur(${stream.blurPx}px)` : undefined,
              textShadow:
                stream.tier === 'foreground'
                  ? '0 0 24px rgba(255, 138, 84, 0.24), 0 2px 10px rgba(0, 0, 0, 0.35)'
                  : '0 0 14px rgba(255, 118, 72, 0.14)',
              lineHeight: 1.15,
            }}
          >
            {stream.title}
          </span>
        ))}
      </div>

      {/* Layer 3: Soft warm red & burnt-orange atmospheric color diffusion over the floating text (still behind album artwork) */}
      <div
        className="absolute inset-0"
        style={{
          background: [
            'radial-gradient(ellipse 68% 58% at 24% 28%, rgba(196, 56, 28, 0.28) 0%, transparent 72%)',
            'radial-gradient(ellipse 64% 56% at 78% 68%, rgba(218, 92, 34, 0.24) 0%, transparent 74%)',
            'radial-gradient(ellipse 56% 52% at 50% 44%, rgba(164, 42, 22, 0.16) 0%, transparent 68%)',
          ].join(', '),
          mixBlendMode: 'screen',
        }}
      />

      {/* Subtle cinematic vignette keeping foreground artwork & white controls crisp */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 84% 84% at 50% 46%, transparent 34%, rgba(10, 2, 2, 0.56) 100%), linear-gradient(to top, rgba(10, 2, 2, 0.36) 0%, transparent 42%)',
        }}
      />
    </div>
  );
}
