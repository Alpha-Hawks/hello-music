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
 * The 8 iconic film-industry actors rendered as individually background-removed
 * transparent WebP cutouts inside ONE continuous dark OTT cinematic composition:
 * - Back row (z 11-13): Prosenjit Chatterjee (9%), Rajinikanth (29%), Tom Cruise (71%), Diljit Dosanjh (91%)
 * - Front row (z 21-24): Mohanlal (19%), Mahesh Babu (41%), Shah Rukh Khan (59%), Yash (81%)
 */
export const UNIFIED_ACTORS: readonly UnifiedActorEntry[] = [
  {
    id: 'bengali',
    actor: 'Prosenjit Chatterjee',
    industry: 'Bengali Cinema',
    languageId: 'bengali',
    languageLabel: 'Bengali',
    nativeLabel: 'বাংলা',
    imageUrl: '/actors/cutouts/prosenjit-chatterjee.webp',
    fallbackUrl:
      'https://upload.wikimedia.org/wikipedia/commons/2/20/Prosenjit_Chatterjee_during_the_promotion_of_Vijaynagar%27er_Hirey.jpg',
    width: 676,
    height: 960,
    stage: {
      leftPct: 10,
      bottomPct: 2,
      heightPct: 74,
      zIndex: 11,
      depth: 0.32,
      spotX: 11,
      spotY: 48,
      enterDelayMs: 280,
      floatDurationSec: 13.5,
    },
    glowRgb: '82 186 218',
    secondaryGlowRgb: '44 102 178',
  },
  {
    id: 'tamil',
    actor: 'Rajinikanth',
    industry: 'Kollywood',
    languageId: 'tamil',
    languageLabel: 'Tamil',
    nativeLabel: 'தமிழ்',
    imageUrl: '/actors/cutouts/rajinikanth.webp',
    fallbackUrl:
      'https://upload.wikimedia.org/wikipedia/commons/9/9a/Rajinikanth_at_Inauguration_of_MGR_Statue_%28cropped%29.jpg',
    width: 915,
    height: 955,
    stage: {
      leftPct: 33,
      bottomPct: 3,
      heightPct: 73,
      zIndex: 13,
      depth: 0.45,
      spotX: 33,
      spotY: 44,
      enterDelayMs: 140,
      floatDurationSec: 12.2,
    },
    glowRgb: '238 144 58',
    secondaryGlowRgb: '188 64 38',
  },
  {
    id: 'english',
    actor: 'Tom Cruise',
    industry: 'Hollywood',
    languageId: 'english',
    languageLabel: 'English',
    nativeLabel: 'English',
    imageUrl: '/actors/cutouts/tom-cruise.webp',
    fallbackUrl: 'https://upload.wikimedia.org/wikipedia/commons/2/23/Tom_Cruise_at_53rd_Saturn_Awards_2026-01.jpg',
    width: 641,
    height: 960,
    stage: {
      leftPct: 69,
      bottomPct: 3,
      heightPct: 73,
      zIndex: 13,
      depth: 0.45,
      spotX: 69,
      spotY: 44,
      enterDelayMs: 160,
      floatDurationSec: 12.8,
    },
    glowRgb: '82 164 252',
    secondaryGlowRgb: '44 92 212',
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
      leftPct: 91,
      bottomPct: 1,
      heightPct: 75,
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
      leftPct: 21,
      bottomPct: 0,
      heightPct: 79,
      zIndex: 21,
      depth: 0.68,
      spotX: 21,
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
    imageUrl: '/actors/cutouts/mahesh-babu.webp',
    fallbackUrl: 'https://upload.wikimedia.org/wikipedia/commons/4/42/Mahesh_Babu_in_Spyder.jpg',
    width: 657,
    height: 960,
    stage: {
      leftPct: 44,
      bottomPct: 0,
      heightPct: 92,
      zIndex: 24,
      depth: 0.92,
      spotX: 44,
      spotY: 44,
      enterDelayMs: 40,
      floatDurationSec: 10.6,
    },
    glowRgb: '242 134 64',
    secondaryGlowRgb: '196 48 40',
  },
  {
    id: 'hindi',
    actor: 'Shah Rukh Khan',
    industry: 'Bollywood',
    languageId: 'hindi',
    languageLabel: 'Hindi',
    nativeLabel: 'हिन्दी',
    imageUrl: '/actors/cutouts/shah-rukh-khan.webp',
    fallbackUrl: 'https://upload.wikimedia.org/wikipedia/commons/7/7e/Bollywood_star_Shah_Rukh_Khan_at_TED2017.jpg',
    width: 750,
    height: 929,
    stage: {
      leftPct: 57,
      bottomPct: 0,
      heightPct: 91,
      zIndex: 24,
      depth: 0.92,
      spotX: 57,
      spotY: 44,
      enterDelayMs: 80,
      floatDurationSec: 11.0,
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
    imageUrl: '/actors/cutouts/yash.webp',
    fallbackUrl: 'https://upload.wikimedia.org/wikipedia/commons/f/f8/Yash_Actor.jpg',
    width: 763,
    height: 960,
    stage: {
      leftPct: 80,
      bottomPct: 0,
      heightPct: 88,
      zIndex: 22,
      depth: 0.68,
      spotX: 80,
      spotY: 48,
      enterDelayMs: 220,
      floatDurationSec: 11.8,
    },
    glowRgb: '240 178 66',
    secondaryGlowRgb: '178 96 34',
  },
] as const;

export const UNIFIED_DISPLAY_ORDER: readonly UnifiedLanguageId[] = [
  'telugu',
  'hindi',
  'tamil',
  'malayalam',
  'kannada',
  'english',
  'punjabi',
  'bengali',
];

export function getUnifiedActorByLanguage(id: LanguageId | null | undefined): UnifiedActorEntry | null {
  if (!id || id === 'all') return null;
  return UNIFIED_ACTORS.find((a) => a.languageId === id) ?? null;
}
