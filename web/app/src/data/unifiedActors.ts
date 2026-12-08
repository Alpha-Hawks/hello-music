import type { LanguageId } from '@/state/language';

export type UnifiedLanguageId = Exclude<LanguageId, 'all'>;

export interface UnifiedActorEntry {
  id: string;
  actor: string;
  industry: string;
  languageId: UnifiedLanguageId;
  languageLabel: string;
  nativeLabel: string;
  /** Individually segmented transparent WebP cutout with true alpha transparency in `public/actors/cutouts/`. */
  imageUrl: string;
  /** Original authentic Wikimedia Commons source URL for attribution / fallback. */
  fallbackUrl: string;
  /** Verified natural dimensions of the transparent cutout WebP (prevents CLS). */
  width: number;
  height: number;
  /** Fine-tuned placement inside the continuous horizontal OTT composition (percentages of stage). */
  stage: {
    leftPct: number;
    bottomPct: number;
    /** Height percentage of the stage container; width derives naturally from the transparent cutout aspect ratio. */
    heightPct: number;
    /** Base depth layering (back row 11–13, front row 21–24). */
    zIndex: number;
    /** Subtle pointer parallax depth multiplier. */
    depth: number;
    /** Spotlight radial center coordinates when illuminated. */
    spotX: number;
    spotY: number;
    /** Staggered entrance reveal delay in ms. */
    enterDelayMs: number;
    /** Subtle independent floating duration in seconds. */
    floatDurationSec: number;
  };
  /** Soft cinematic atmospheric glow RGB when illuminated. */
  glowRgb: string;
  secondaryGlowRgb: string;
}

/**
 * The 7 iconic representatives rendered as individually background-removed
 * transparent cutouts inside ONE continuous dark OTT cinematic composition
 * with uniform 13% spacing left to right:
 * Mohanlal (11%), Anuv Jain (24%), Rajinikanth (37%), Mahesh Babu (50%),
 * Ed Sheeran (63%), Yash (76%), Diljit Dosanjh (89%).
 */
export const UNIFIED_ACTORS: readonly UnifiedActorEntry[] = [
  {
    id: 'tamil',
    actor: 'Rajinikanth',
    industry: 'Kollywood',
    languageId: 'tamil',
    languageLabel: 'Tamil',
    nativeLabel: 'தமிழ்',
    imageUrl: '/actors/cutouts/rajinikanth-hero.png',
    fallbackUrl: '/actors/cutouts/rajinikanth-hero.png',
    width: 301,
    height: 617,
    stage: {
      leftPct: 37,
      bottomPct: 0,
      heightPct: 94,
      zIndex: 26,
      depth: 0.96,
      spotX: 37,
      spotY: 44,
      enterDelayMs: 40,
      floatDurationSec: 10.6,
    },
    glowRgb: '238 144 58',
    secondaryGlowRgb: '188 64 38',
  },
  {
    id: 'english',
    actor: 'Ed Sheeran',
    industry: 'English Music',
    languageId: 'english',
    languageLabel: 'English',
    nativeLabel: 'English',
    imageUrl: '/actors/cutouts/ed-sheeran-hero.png',
    fallbackUrl: '/actors/cutouts/ed-sheeran-hero.png',
    width: 576,
    height: 720,
    stage: {
      leftPct: 63,
      bottomPct: 2,
      heightPct: 79,
      zIndex: 13,
      depth: 0.45,
      spotX: 63,
      spotY: 44,
      enterDelayMs: 160,
      floatDurationSec: 12.8,
    },
    glowRgb: '242 138 74',
    secondaryGlowRgb: '186 72 48',
  },
  {
    id: 'punjabi',
    actor: 'Diljit Dosanjh',
    industry: 'Punjabi Cinema',
    languageId: 'punjabi',
    languageLabel: 'Punjabi',
    nativeLabel: 'ਪੰਜਾਬੀ',
    imageUrl: '/actors/cutouts/diljit-dosanjh.webp',
    fallbackUrl:
      'https://upload.wikimedia.org/wikipedia/commons/0/0a/Diljit_Dosanjh_-_IIFA_2017_Green_Carpet_%2835586489253%29_%28cropped%29.jpg',
    width: 965,
    height: 960,
    stage: {
      leftPct: 89,
      bottomPct: 1,
      heightPct: 76,
      zIndex: 11,
      depth: 0.32,
      spotX: 89,
      spotY: 48,
      enterDelayMs: 300,
      floatDurationSec: 14.0,
    },
    glowRgb: '184 108 248',
    secondaryGlowRgb: '218 74 146',
  },
  {
    id: 'malayalam',
    actor: 'Mohanlal',
    industry: 'Mollywood',
    languageId: 'malayalam',
    languageLabel: 'Malayalam',
    nativeLabel: 'മലയാളം',
    imageUrl: '/actors/cutouts/mohanlal.webp',
    fallbackUrl: 'https://upload.wikimedia.org/wikipedia/commons/5/5d/Mohanlal_Viswanathan_BNC.jpg',
    width: 922,
    height: 960,
    stage: {
      leftPct: 11,
      bottomPct: 0,
      heightPct: 80,
      zIndex: 21,
      depth: 0.68,
      spotX: 11,
      spotY: 50,
      enterDelayMs: 200,
      floatDurationSec: 11.4,
    },
    glowRgb: '68 202 158',
    secondaryGlowRgb: '34 128 118',
  },
  {
    id: 'telugu',
    actor: 'Mahesh Babu',
    industry: 'Tollywood',
    languageId: 'telugu',
    languageLabel: 'Telugu',
    nativeLabel: 'తెలుగు',
    imageUrl: '/actors/cutouts/mahesh-babu.png',
    fallbackUrl: '/actors/cutouts/mahesh-babu.png',
    width: 549,
    height: 831,
    stage: {
      leftPct: 50,
      bottomPct: 0,
      heightPct: 90,
      zIndex: 24,
      depth: 0.86,
      spotX: 50,
      spotY: 44,
      enterDelayMs: 80,
      floatDurationSec: 11.0,
    },
    glowRgb: '242 134 64',
    secondaryGlowRgb: '196 48 40',
  },
  {
    id: 'hindi',
    actor: 'Anuv Jain',
    industry: 'Hindi Music',
    languageId: 'hindi',
    languageLabel: 'Hindi',
    nativeLabel: 'हिन्दी',
    imageUrl: '/actors/cutouts/anuv-jain.webp',
    fallbackUrl: '/actors/cutouts/anuv-jain.webp',
    width: 526,
    height: 569,
    stage: {
      leftPct: 24,
      bottomPct: 0,
      heightPct: 88,
      zIndex: 24,
      depth: 0.86,
      spotX: 24,
      spotY: 44,
      enterDelayMs: 100,
      floatDurationSec: 11.4,
    },
    glowRgb: '236 78 118',
    secondaryGlowRgb: '168 42 102',
  },
  {
    id: 'kannada',
    actor: 'Yash',
    industry: 'Sandalwood',
    languageId: 'kannada',
    languageLabel: 'Kannada',
    nativeLabel: 'ಕನ್ನಡ',
    imageUrl: '/actors/cutouts/yash-hero.png',
    fallbackUrl: '/actors/cutouts/yash-hero.png',
    width: 300,
    height: 607,
    stage: {
      leftPct: 76,
      bottomPct: 0,
      heightPct: 88,
      zIndex: 22,
      depth: 0.68,
      spotX: 76,
      spotY: 48,
      enterDelayMs: 220,
      floatDurationSec: 11.8,
    },
    glowRgb: '240 178 66',
    secondaryGlowRgb: '178 96 34',
  },
] as const;

export const UNIFIED_DISPLAY_ORDER: readonly UnifiedLanguageId[] = [
  'malayalam',
  'hindi',
  'tamil',
  'telugu',
  'english',
  'kannada',
  'punjabi',
];

export function getUnifiedActorByLanguage(id: LanguageId | null | undefined): UnifiedActorEntry | null {
  if (!id || id === 'all') return null;
  return UNIFIED_ACTORS.find((a) => a.languageId === id) ?? null;
}
