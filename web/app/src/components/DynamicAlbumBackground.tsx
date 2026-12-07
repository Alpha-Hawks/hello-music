import type { CSSProperties } from 'react';
import { rgbCss, useAlbumPalette } from '@/lib/albumPalette';

export type DynamicAlbumBackgroundVariant = 'fullscreen' | 'panel' | 'pill';

export interface DynamicAlbumBackgroundProps {
  artworkUrl: string | null | undefined;
  fallbackArtworkUrl?: string | null;
  variant?: DynamicAlbumBackgroundVariant;
  paused?: boolean;
  className?: string;
}

const VARIANT_CONFIG: Record<DynamicAlbumBackgroundVariant, { filter: string; opacity: number; vignette: number }> = {
  fullscreen: { filter: 'blur(52px) saturate(1.22) brightness(1.08)', opacity: 1, vignette: 0.28 },
  panel: { filter: 'blur(28px) saturate(1.18) brightness(1.05)', opacity: 0.62, vignette: 0.24 },
  pill: { filter: 'blur(20px) saturate(1.18) brightness(1.04)', opacity: 0.52, vignette: 0.18 },
};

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
  // Layer 4: Flowing color wave blending dominant, accent and secondary organically
  {
    background:
      'radial-gradient(ellipse 70% 52% at 50% 45%, color-mix(in srgb, var(--dab-acc) 72%, var(--dab-dom)) 0%, var(--dab-dom) 38%, transparent 74%)',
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
 * Dynamic animated album-art background with vibrant, organically morphing color clouds.
 * Extracts dominant, secondary, and accent colors from the playing album artwork and
 * smoothly crossfades palettes over 1.6s without restarting continuous layer animations.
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

  const rootStyle = {
    '--dab-base': rgbCss(palette.base),
    '--dab-dom': rgbCss(palette.dominant),
    '--dab-sec': rgbCss(palette.secondary),
    '--dab-acc': rgbCss(palette.accent),
    '--dab-shd': rgbCss(palette.shadow),
  } as CSSProperties;

  return (
    <div
      className={`dab-root pointer-events-none absolute inset-0 -z-1 overflow-hidden select-none${className ? ` ${className}` : ''}`}
      style={rootStyle}
      aria-hidden="true"
      data-variant={variant}
      data-monochrome={palette.monochrome || undefined}
      data-paused={paused || undefined}
    >
      {/* Overscaled blurred gradient stage so wide morphing sweeps never expose viewport edges */}
      <div
        className="absolute inset-0 scale-122"
        style={{
          filter,
          opacity,
        }}
      >
        {LAYER_STYLES.map((style, idx) => (
          <div key={idx} className="dab-layer absolute -inset-1/3" style={style} />
        ))}
      </div>

      {/* Balanced edge vignette + soft lower legibility scrim so white controls & titles stay crisp */}
      <div
        className="absolute inset-0"
        style={{
          background: `radial-gradient(ellipse 88% 88% at 50% 46%, transparent 38%, rgb(0 0 0 / ${vignette}) 100%), linear-gradient(to top, rgb(0 0 0 / 0.24) 0%, transparent 45%)`,
        }}
      />

      {/* Subtle film grain eliminates dark gradient banding */}
      <div className="bg-grain absolute inset-0 opacity-4" />
    </div>
  );
}
