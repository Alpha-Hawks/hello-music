import { useEffect, useState, type CSSProperties } from 'react';
import { rgbCss, useAlbumPalette } from '@/lib/albumPalette';
import { artworkAtPixels } from '@/lib/artwork';
import { FluidColorCanvas } from './FluidColorCanvas';

export type DynamicAlbumBackgroundVariant = 'fullscreen' | 'panel' | 'pill' | 'page';

export interface DynamicAlbumBackgroundProps {
  artworkUrl: string | null | undefined;
  fallbackArtworkUrl?: string | null;
  variant?: DynamicAlbumBackgroundVariant;
  paused?: boolean;
  className?: string;
}

const VARIANT_CONFIG: Record<DynamicAlbumBackgroundVariant, { filter: string; opacity: number; vignette: number }> = {
  fullscreen: { filter: 'blur(54px) saturate(1.42) brightness(1.16) contrast(1.06)', opacity: 1, vignette: 0.20 },
  panel: { filter: 'blur(28px) saturate(1.24) brightness(1.08)', opacity: 0.66, vignette: 0.20 },
  pill: { filter: 'blur(20px) saturate(1.22) brightness(1.06)', opacity: 0.56, vignette: 0.16 },
  page: { filter: 'blur(72px) saturate(1.25)', opacity: 1, vignette: 0 },
};

/** Single-color flowing atmospheric layers for whole-website playback ambience (uses only --dab-dom). */
const PAGE_LAYER_STYLES: CSSProperties[] = [
  {
    background:
      'radial-gradient(ellipse 68% 60% at 22% 24%, var(--dab-dom) 0%, color-mix(in srgb, var(--dab-dom) 48%, transparent) 46%, transparent 76%)',
    animation: 'dab-morph-1 22s ease-in-out infinite',
  },
  {
    background:
      'radial-gradient(ellipse 72% 64% at 78% 72%, var(--dab-dom) 0%, color-mix(in srgb, var(--dab-dom) 42%, transparent) 48%, transparent 78%)',
    animation: 'dab-morph-2 28s ease-in-out infinite',
  },
  {
    background:
      'radial-gradient(ellipse 60% 54% at 54% 46%, color-mix(in srgb, var(--dab-dom) 82%, transparent) 0%, color-mix(in srgb, var(--dab-dom) 28%, transparent) 48%, transparent 74%)',
    animation: 'dab-morph-5 25s ease-in-out infinite',
  },
];

const LAYER_STYLES: CSSProperties[] = [
  // Layer 1: Primary dominant atmospheric cloud sweeping and morphing across left & center
  {
    background:
      'radial-gradient(ellipse 74% 64% at 24% 30%, var(--dab-dom) 0%, color-mix(in srgb, var(--dab-dom) 62%, transparent) 44%, transparent 74%)',
    animation: 'dab-morph-1 16s ease-in-out infinite',
  },
  // Layer 2: Secondary deep counter-weight glow orbiting opposite from right & bottom
  {
    background:
      'radial-gradient(ellipse 76% 68% at 78% 70%, var(--dab-sec) 0%, color-mix(in srgb, var(--dab-sec) 60%, transparent) 46%, transparent 76%)',
    animation: 'dab-morph-2 21s ease-in-out infinite',
  },
  // Layer 3: Vibrant luminous accent aurora weaving across upper-right and center
  {
    background:
      'radial-gradient(ellipse 62% 56% at 72% 24%, var(--dab-acc) 0%, color-mix(in srgb, var(--dab-acc) 48%, transparent) 42%, transparent 72%)',
    animation: 'dab-morph-3 14s ease-in-out infinite',
    mixBlendMode: 'screen',
  },
  // Layer 4: Flowing multi-color wave blending tertiary, accent and dominant organically
  {
    background:
      'radial-gradient(ellipse 70% 52% at 50% 45%, color-mix(in srgb, var(--dab-hi) 68%, var(--dab-ter)) 0%, var(--dab-ter) 38%, transparent 74%)',
    animation: 'dab-morph-4 19s ease-in-out infinite',
    mixBlendMode: 'screen',
  },
  // Layer 5: Broad warm/cool lower ambient underglow keeping the bottom frame alive
  {
    background:
      'radial-gradient(ellipse 72% 62% at 28% 82%, var(--dab-dom) 0%, var(--dab-sec) 48%, transparent 78%)',
    animation: 'dab-morph-5 24s ease-in-out infinite',
  },
  // Layer 6: Deep cinematic shadow pocket carving liquid contrast behind the glowing clouds
  {
    background: 'radial-gradient(ellipse 52% 52% at 52% 48%, var(--dab-shd) 0%, transparent 68%)',
    animation: 'dab-morph-6 17s ease-in-out infinite',
  },
];

/**
 * Dynamic animated album-art background with 4K GPU WebGL fluid color mixing
 * (fullscreen) and smooth CSS fallback layers (panels / non-WebGL).
 *
 * Extracts dominant, secondary, accent, tertiary, bright, and deep color regions
 * from the playing album artwork and smoothly transitions palettes on song change
 * with zero flashing and automatic pause when hidden or playing fullscreen video.
 */
export function DynamicAlbumBackground({
  artworkUrl,
  fallbackArtworkUrl = null,
  variant = 'fullscreen',
  paused = false,
  className = '',
}: DynamicAlbumBackgroundProps) {
  const palette = useAlbumPalette(artworkUrl, fallbackArtworkUrl);
  const { filter, opacity, vignette } = VARIANT_CONFIG[variant];
  const [webglActive, setWebglActive] = useState(false);
  const [tabHidden, setTabHidden] = useState(() => (typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false));

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibility = () => setTabHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const effectivePaused = paused || tabHidden;
  const useWebgl = variant === 'fullscreen';
  const isPage = variant === 'page';
  const layers = isPage ? PAGE_LAYER_STYLES : LAYER_STYLES;
  const rawArtUrl = artworkUrl || fallbackArtworkUrl || null;
  const ambientArtUrl = useWebgl && rawArtUrl ? artworkAtPixels(rawArtUrl, 180) : null;

  // Smooth song-to-song crossfade for the blurred original album artwork layers (zero black flashes)
  const [artCrossfade, setArtCrossfade] = useState<{ current: string | null; prev: string | null }>({
    current: ambientArtUrl,
    prev: null,
  });

  useEffect(() => {
    setArtCrossfade((s) => (s.current === ambientArtUrl ? s : { current: ambientArtUrl, prev: s.current }));
  }, [ambientArtUrl]);

  useEffect(() => {
    if (!artCrossfade.prev) return;
    const timer = setTimeout(() => {
      setArtCrossfade((s) => ({ ...s, prev: null }));
    }, 1150);
    return () => clearTimeout(timer);
  }, [artCrossfade.prev]);

  const rootStyle = {
    '--dab-base': rgbCss(palette.base),
    '--dab-dom': rgbCss(palette.dominant),
    '--dab-sec': rgbCss(palette.secondary),
    '--dab-acc': rgbCss(palette.accent),
    '--dab-ter': rgbCss(palette.tertiary),
    '--dab-hi': rgbCss(palette.highlight),
    '--dab-shd': rgbCss(palette.shadow),
  } as CSSProperties;

  return (
    <div
      className={`dab-root pointer-events-none absolute inset-0 -z-1 overflow-hidden select-none${className ? ` ${className}` : ''}`}
      style={rootStyle}
      aria-hidden="true"
      data-variant={variant}
      data-renderer={useWebgl && webglActive ? 'webgl' : 'css'}
      data-monochrome={palette.monochrome || undefined}
      data-paused={effectivePaused || undefined}
    >
      {/* 4K GPU-accelerated liquid color shader (active in fullscreen when WebGL is available) */}
      {useWebgl && <FluidColorCanvas palette={palette} paused={effectivePaused} onActiveChange={setWebglActive} />}

      {/* CSS multi-layer gradient stage (single-color atmospheric flow for 'page', fallback for 'fullscreen') */}
      <div
        className="dab-css-stage absolute inset-0 scale-122"
        style={{
          filter,
          ...(isPage ? undefined : { opacity: useWebgl && webglActive ? 0 : opacity }),
        }}
      >
        {layers.map((style, idx) => (
          <div key={idx} className="dab-layer absolute -inset-1/3" style={style} />
        ))}
      </div>

      {/* Apple Music-inspired multi-layer blurred original album artwork reflection with smooth song crossfade */}
      {artCrossfade.prev && (
        <div
          key={`prev-${artCrossfade.prev}`}
          className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-1000 ease-out"
          data-art-crossfade="exiting"
        >
          <img
            src={artCrossfade.prev}
            alt=""
            referrerPolicy="no-referrer"
            decoding="async"
            className="dab-art-layer absolute inset-0 size-full object-cover blur-[58px] saturate-[1.65] brightness-[1.18] contrast-[1.06] max-sm:blur-[38px]"
            style={{ animation: 'dab-art-flow-1 24s ease-in-out infinite', opacity: 0.56 }}
          />
        </div>
      )}
      {artCrossfade.current && (
        <div
          key={`curr-${artCrossfade.current}`}
          className="pointer-events-none absolute inset-0 opacity-100 transition-opacity duration-1000 ease-out"
          data-art-crossfade="active"
        >
          {/* Layer A: Enlarged core original artwork reflection preserving true cover color geography */}
          <img
            src={artCrossfade.current}
            alt=""
            referrerPolicy="no-referrer"
            decoding="async"
            className="dab-art-layer dab-veil absolute inset-0 size-full object-cover opacity-0 blur-[56px] saturate-[1.65] brightness-[1.18] contrast-[1.06] transition-opacity duration-1000 ease-out data-loaded:opacity-[0.54] max-sm:blur-[36px]"
            style={{ animation: 'dab-art-flow-1 24s ease-in-out infinite' }}
            onLoad={(e) => e.currentTarget.setAttribute('data-loaded', '')}
          />
          {/* Layer B: Counter-rotating mirrored artwork diffusion for organic liquid colour flow */}
          <img
            src={artCrossfade.current}
            alt=""
            referrerPolicy="no-referrer"
            decoding="async"
            className="dab-art-layer absolute inset-0 size-full object-cover opacity-0 mix-blend-screen blur-[74px] saturate-[1.85] brightness-[1.22] transition-opacity duration-1000 ease-out data-loaded:opacity-[0.34] max-sm:hidden"
            style={{ animation: 'dab-art-flow-2 31s ease-in-out infinite' }}
            onLoad={(e) => e.currentTarget.setAttribute('data-loaded', '')}
          />
          {/* Layer C: Luminous atmospheric breathing highlight drift */}
          <img
            src={artCrossfade.current}
            alt=""
            referrerPolicy="no-referrer"
            decoding="async"
            className="dab-art-layer absolute inset-0 size-full object-cover opacity-0 mix-blend-soft-light blur-[66px] saturate-[1.9] brightness-[1.28] transition-opacity duration-1000 ease-out data-loaded:opacity-[0.42] max-sm:blur-[42px]"
            style={{ animation: 'dab-art-flow-3 20s ease-in-out infinite' }}
            onLoad={(e) => e.currentTarget.setAttribute('data-loaded', '')}
          />
        </div>
      )}

      {/* Soft edge vignette + gentle lower legibility scrim so foreground artwork & white controls stay sharp */}
      {vignette > 0 && (
        <div
          className="absolute inset-0"
          style={{
            background: `radial-gradient(ellipse 90% 90% at 50% 46%, transparent 42%, rgb(0 0 0 / ${vignette}) 100%), linear-gradient(to top, rgb(0 0 0 / 0.18) 0%, transparent 42%)`,
          }}
        />
      )}

      {/* Subtle film grain eliminates dark gradient banding in CSS fallback mode */}
      {!isPage && !(useWebgl && webglActive) && <div className="bg-grain absolute inset-0 opacity-4" />}
    </div>
  );
}
