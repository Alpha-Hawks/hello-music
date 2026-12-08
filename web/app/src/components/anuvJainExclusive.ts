/**
 * Strict activation matcher and verified official song catalogue for the
 * exclusive "Arz Kiya Hai – Anuv Jain (Coke Studio Bharat)" Now Playing visual.
 */

export interface ExclusiveTrackCandidate {
  videoId?: string | null;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
}

/**
 * Verified official Anuv Jain song titles (never invented, never includes other artists' tracks).
 */
export const ANUV_JAIN_CATALOGUE_TITLES = [
  'Arz Kiya Hai',
  'Husn',
  'Baarishein',
  'Alag Aasmaan',
  'Gul',
  'Jo Tum Mere Ho',
  'Mishri',
  'Riha',
  'Antariksh',
  'Maula',
  'Ocean',
  'Mazaak',
  'Meri Baaton Mein Tu',
  'Afsos',
] as const;

const DERIVATIVE_RE =
  /\b(?:cover|karaoke|instrumental|slowed|reverb|lo[\s-]?fi|8d|remix|mashup|tribute|sped\s*up|nightcore|female\s+version|male\s+version|unplugged\s+cover)\b/i;

function normalize(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]+/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Returns true ONLY when the active track is strictly:
 *   Artist = Anuv Jain
 *   AND Track = Arz Kiya Hai
 *   AND Version = Coke Studio Bharat (excluding covers, remixes, karaoke, etc.).
 */
export function isExclusiveAnuvJainArzKiyaHai(track: ExclusiveTrackCandidate | null | undefined): boolean {
  if (!track) return false;

  const rawTitle = track.title ?? '';
  const rawArtist = track.artist ?? '';
  const rawAlbum = track.album ?? '';

  if (DERIVATIVE_RE.test(rawTitle) || DERIVATIVE_RE.test(rawAlbum)) return false;

  const normArtist = normalize(rawArtist);
  const normTitle = normalize(rawTitle);
  const normAlbum = normalize(rawAlbum);

  // Artist must strictly contain Anuv Jain.
  if (!/\banuv jain\b/.test(normArtist)) return false;

  // Track title must strictly be Arz Kiya Hai (allowing optional Coke Studio Bharat / Official suffixes).
  const strippedTitle = normTitle
    .replace(/\bcoke studio bharat\b/g, ' ')
    .replace(/\b(?:official|video|audio|music video|song|lyrics|lyric|full|single|by|anuv jain)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (strippedTitle !== 'arz kiya hai') return false;

  // Version must strictly match Coke Studio Bharat in title, album, or artist credits.
  const combined = `${normTitle} ${normAlbum} ${normArtist}`;
  return /\bcoke studio bharat\b/.test(combined);
}

export type WaveDepthTier = 'foreground' | 'midground' | 'distant';

export interface FloatingTitleStream {
  id: number;
  title: string;
  tier: WaveDepthTier;
  /** Base vertical position as percentage of viewport height (0..100). */
  topPct: number;
  /** Horizontal drift speed in px/sec (always positive: left -> right). */
  speedPx: number;
  /** Sine-wave vertical amplitude in px. */
  waveAmpPx: number;
  /** Sine-wave angular frequency in rad/sec. */
  waveFreq: number;
  /** Initial phase offset in radians. */
  phase: number;
  /** Initial horizontal progress across viewport (0..1). */
  initialProgress: number;
  /** Font size CSS clamp. */
  fontSize: string;
  /** Opacity matching the depth tier (foreground 0.25-0.40, midground 0.10-0.20, distant 0.08-0.12). */
  opacity: number;
  /** Subtle depth blur in px. */
  blurPx: number;
  /** Font weight for visual hierarchy. */
  fontWeight: number;
  /** Subtle letter spacing. */
  letterSpacing: string;
}

/**
 * Deterministic multi-wave stream layout spanning the full height behind the artwork.
 * Each stream has independent speed, sine-wave frequency, phase, and depth tier.
 */
export const FLOATING_TITLE_STREAMS: readonly FloatingTitleStream[] = [
  // Upper sky waves (top 7% - 28%)
  { id: 0, title: 'Baarishein', tier: 'distant', topPct: 7, speedPx: 19, waveAmpPx: 8, waveFreq: 0.42, phase: 0.3, initialProgress: 0.12, fontSize: 'clamp(13px, 1.25vw, 19px)', opacity: 0.11, blurPx: 1.5, fontWeight: 400, letterSpacing: '0.06em' },
  { id: 1, title: 'Husn', tier: 'foreground', topPct: 14, speedPx: 34, waveAmpPx: 14, waveFreq: 0.56, phase: 1.4, initialProgress: 0.58, fontSize: 'clamp(24px, 2.7vw, 42px)', opacity: 0.34, blurPx: 0.2, fontWeight: 600, letterSpacing: '0.03em' },
  { id: 2, title: 'Alag Aasmaan', tier: 'midground', topPct: 21, speedPx: 25, waveAmpPx: 12, waveFreq: 0.48, phase: 2.7, initialProgress: 0.28, fontSize: 'clamp(18px, 1.9vw, 30px)', opacity: 0.18, blurPx: 0.7, fontWeight: 500, letterSpacing: '0.04em' },
  { id: 3, title: 'Mishri', tier: 'distant', topPct: 26, speedPx: 17, waveAmpPx: 7, waveFreq: 0.39, phase: 4.1, initialProgress: 0.82, fontSize: 'clamp(12px, 1.15vw, 17px)', opacity: 0.10, blurPx: 1.6, fontWeight: 400, letterSpacing: '0.07em' },

  // Mid-upper waves flanking the artwork (top 32% - 49%)
  { id: 4, title: 'Jo Tum Mere Ho', tier: 'foreground', topPct: 33, speedPx: 31, waveAmpPx: 16, waveFreq: 0.51, phase: 0.9, initialProgress: 0.05, fontSize: 'clamp(22px, 2.4vw, 38px)', opacity: 0.30, blurPx: 0.3, fontWeight: 600, letterSpacing: '0.03em' },
  { id: 5, title: 'Gul', tier: 'midground', topPct: 39, speedPx: 27, waveAmpPx: 13, waveFreq: 0.61, phase: 3.3, initialProgress: 0.68, fontSize: 'clamp(19px, 2.0vw, 32px)', opacity: 0.17, blurPx: 0.8, fontWeight: 500, letterSpacing: '0.05em' },
  { id: 6, title: 'Antariksh', tier: 'distant', topPct: 45, speedPx: 18, waveAmpPx: 9, waveFreq: 0.44, phase: 5.2, initialProgress: 0.40, fontSize: 'clamp(13px, 1.2vw, 18px)', opacity: 0.11, blurPx: 1.4, fontWeight: 400, letterSpacing: '0.06em' },

  // Center-lower waves flowing behind & beside the artwork (top 52% - 72%)
  { id: 7, title: 'Arz Kiya Hai', tier: 'foreground', topPct: 53, speedPx: 36, waveAmpPx: 15, waveFreq: 0.53, phase: 2.1, initialProgress: 0.74, fontSize: 'clamp(26px, 2.9vw, 44px)', opacity: 0.36, blurPx: 0.2, fontWeight: 600, letterSpacing: '0.025em' },
  { id: 8, title: 'Riha', tier: 'midground', topPct: 60, speedPx: 24, waveAmpPx: 11, waveFreq: 0.47, phase: 4.6, initialProgress: 0.19, fontSize: 'clamp(17px, 1.8vw, 28px)', opacity: 0.16, blurPx: 0.8, fontWeight: 500, letterSpacing: '0.05em' },
  { id: 9, title: 'Maula', tier: 'distant', topPct: 66, speedPx: 16, waveAmpPx: 8, waveFreq: 0.37, phase: 1.8, initialProgress: 0.54, fontSize: 'clamp(12px, 1.15vw, 17px)', opacity: 0.09, blurPx: 1.7, fontWeight: 400, letterSpacing: '0.07em' },
  { id: 10, title: 'Baarishein', tier: 'foreground', topPct: 72, speedPx: 32, waveAmpPx: 14, waveFreq: 0.58, phase: 3.9, initialProgress: 0.34, fontSize: 'clamp(23px, 2.5vw, 39px)', opacity: 0.29, blurPx: 0.25, fontWeight: 600, letterSpacing: '0.03em' },

  // Lower atmospheric waves behind controls (top 79% - 92%)
  { id: 11, title: 'Ocean', tier: 'midground', topPct: 79, speedPx: 26, waveAmpPx: 10, waveFreq: 0.49, phase: 0.6, initialProgress: 0.87, fontSize: 'clamp(16px, 1.7vw, 26px)', opacity: 0.15, blurPx: 0.9, fontWeight: 500, letterSpacing: '0.05em' },
  { id: 12, title: 'Mazaak', tier: 'distant', topPct: 84, speedPx: 18, waveAmpPx: 7, waveFreq: 0.41, phase: 2.9, initialProgress: 0.14, fontSize: 'clamp(12px, 1.1vw, 16px)', opacity: 0.10, blurPx: 1.5, fontWeight: 400, letterSpacing: '0.06em' },
  { id: 13, title: 'Meri Baaton Mein Tu', tier: 'midground', topPct: 89, speedPx: 23, waveAmpPx: 9, waveFreq: 0.45, phase: 5.0, initialProgress: 0.62, fontSize: 'clamp(16px, 1.65vw, 25px)', opacity: 0.14, blurPx: 0.9, fontWeight: 500, letterSpacing: '0.04em' },
  { id: 14, title: 'Afsos', tier: 'foreground', topPct: 93, speedPx: 29, waveAmpPx: 11, waveFreq: 0.54, phase: 1.1, initialProgress: 0.45, fontSize: 'clamp(20px, 2.1vw, 34px)', opacity: 0.26, blurPx: 0.35, fontWeight: 600, letterSpacing: '0.04em' },
];
