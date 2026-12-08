export type ComposerId =
  | 'anirudh-ravichander'
  | 'ar-rahman'
  | 'sai-abhyankkar'
  | 'ilaiyaraaja'
  | 'harris-jayaraj'
  | 'mm-keeravani'
  | 's-thaman'
  | 'gv-prakash-kumar';

export interface FeaturedComposer {
  id: ComposerId;
  /** Official full name of the composer. */
  name: string;
  /** Concise stage/nav display name. */
  shortName: string;
  /** Subtitle / signature title shown in the cinematic header. */
  eraLabel: string;
  /** Primary languages this composer officially scores for. */
  languages: readonly string[];
  /** Primary default language when a track's title/album has no explicit language tag. */
  primaryLanguage: string;
  /** Normalized name aliases used to strictly verify composer credits on tracks. */
  aliases: readonly string[];
  /** Targeted YouTube Music search queries for original compositions. */
  discoveryQueries: readonly string[];
  /** Background-removed transparent WebP portrait cutout in `public/composers/cutouts/`. */
  imageUrl: string;
  /** Authentic original source photograph fallback. */
  fallbackUrl: string;
  /** Natural dimensions of the cutout WebP to prevent layout shift (CLS). */
  width: number;
  height: number;
  /** Fine-tuned placement inside the continuous horizontal OTT stage composition. */
  stage: {
    leftPct: number;
    bottomPct: number;
    heightPct: number;
    zIndex: number;
    depth: number;
    spotX: number;
    spotY: number;
    enterDelayMs: number;
    floatDurationSec: number;
  };
  /** Composer-themed cinematic spotlight glow RGB. */
  glowRgb: string;
  secondaryGlowRgb: string;
}

/**
 * The 8 featured Indian Music Composers in exact canonical display order
 * (for bottom navigation & default showcase ordering).
 */
export const FEATURED_COMPOSERS: readonly FeaturedComposer[] = [
  {
    id: 'anirudh-ravichander',
    name: 'Anirudh Ravichander',
    shortName: 'Anirudh Ravichander',
    eraLabel: 'Rockstar · Tamil · Telugu · Hindi',
    languages: ['Tamil', 'Telugu', 'Hindi'],
    primaryLanguage: 'Tamil',
    aliases: ['anirudh ravichander', 'anirudh'],
    discoveryQueries: ['Anirudh Ravichander hit songs', 'Anirudh Ravichander Tamil Telugu songs'],
    imageUrl: '/composers/cutouts/anirudh-ravichander.webp',
    fallbackUrl:
      'https://upload.wikimedia.org/wikipedia/commons/d/d4/Anirudh_Ravichander_at_Audi_Ritz_Style_Awards_2017_%28cropped%29.jpg',
    width: 1800,
    height: 1654,
    stage: {
      leftPct: 43,
      bottomPct: 0,
      heightPct: 90,
      zIndex: 24,
      depth: 0.92,
      spotX: 43,
      spotY: 44,
      enterDelayMs: 40,
      floatDurationSec: 10.6,
    },
    glowRgb: '246 154 58',
    secondaryGlowRgb: '204 72 38',
  },
  {
    id: 'ar-rahman',
    name: 'A. R. Rahman',
    shortName: 'A. R. Rahman',
    eraLabel: 'Mozart of Madras · Tamil · Hindi · Telugu',
    languages: ['Tamil', 'Hindi', 'Telugu', 'Malayalam', 'English'],
    primaryLanguage: 'Tamil',
    aliases: ['a r rahman', 'ar rahman', 'a.r. rahman', 'a. r. rahman', 'allah rakha rahman'],
    discoveryQueries: ['A. R. Rahman hit songs', 'A. R. Rahman Tamil Hindi songs'],
    imageUrl: '/composers/cutouts/ar-rahman.webp',
    fallbackUrl:
      'https://upload.wikimedia.org/wikipedia/commons/1/10/AR_Rahman_at_Premier_Futsal_Press_Meet_%28cropped%29.jpg',
    width: 779,
    height: 1018,
    stage: {
      leftPct: 57,
      bottomPct: 0,
      heightPct: 92,
      zIndex: 24,
      depth: 0.92,
      spotX: 57,
      spotY: 44,
      enterDelayMs: 80,
      floatDurationSec: 11.2,
    },
    glowRgb: '246 196 86',
    secondaryGlowRgb: '188 112 42',
  },
  {
    id: 'sai-abhyankkar',
    name: 'Sai Abhyankkar',
    shortName: 'Sai Abhyankkar',
    eraLabel: 'New-Wave Sensation · Tamil · Telugu',
    languages: ['Tamil', 'Telugu', 'Malayalam'],
    primaryLanguage: 'Tamil',
    aliases: ['sai abhyankkar', 'sai abhyankar'],
    discoveryQueries: ['Sai Abhyankkar songs', 'Sai Abhyankkar Katchi Sera Aasa Kooda'],
    imageUrl: '/composers/cutouts/sai-abhyankkar.webp',
    fallbackUrl: 'https://cdn-images.dzcdn.net/images/artist/234646e93d6ab2923f3bdc363f53d330/1000x1000-000000-80-0-0.jpg',
    width: 1000,
    height: 1000,
    stage: {
      leftPct: 79,
      bottomPct: 0,
      heightPct: 84,
      zIndex: 22,
      depth: 0.68,
      spotX: 79,
      spotY: 48,
      enterDelayMs: 220,
      floatDurationSec: 11.8,
    },
    glowRgb: '238 96 144',
    secondaryGlowRgb: '164 48 112',
  },
  {
    id: 'ilaiyaraaja',
    name: 'Ilaiyaraaja',
    shortName: 'Ilaiyaraaja',
    eraLabel: 'Isaignani · Tamil · Telugu · Malayalam',
    languages: ['Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Hindi'],
    primaryLanguage: 'Tamil',
    aliases: ['ilaiyaraaja', 'ilayaraja', 'ilayaraaja', 'maestro ilaiyaraaja'],
    discoveryQueries: ['Ilaiyaraaja evergreen hit songs', 'Ilaiyaraaja Tamil Telugu classics'],
    imageUrl: '/composers/cutouts/ilaiyaraaja.webp',
    fallbackUrl:
      'https://upload.wikimedia.org/wikipedia/commons/a/ab/Ilaiyaraaja_at_Merku_Thodarchi_Malai_Press_Meet_%28cropped%29.jpg',
    width: 552,
    height: 676,
    stage: {
      leftPct: 10,
      bottomPct: 2,
      heightPct: 75,
      zIndex: 11,
      depth: 0.32,
      spotX: 11,
      spotY: 48,
      enterDelayMs: 280,
      floatDurationSec: 13.6,
    },
    glowRgb: '242 186 78',
    secondaryGlowRgb: '172 104 34',
  },
  {
    id: 'harris-jayaraj',
    name: 'Harris Jayaraj',
    shortName: 'Harris Jayaraj',
    eraLabel: 'Melody Architect · Tamil · Telugu · Hindi',
    languages: ['Tamil', 'Telugu', 'Hindi'],
    primaryLanguage: 'Tamil',
    aliases: ['harris jayaraj', 'harris jeyaraj'],
    discoveryQueries: ['Harris Jayaraj hit songs', 'Harris Jayaraj Tamil Telugu melodies'],
    imageUrl: '/composers/cutouts/harris-jayaraj.webp',
    fallbackUrl:
      'https://upload.wikimedia.org/wikipedia/commons/8/82/Harris_Jayaraj_at_Gethu_Audio_Launch_%28cropped%29.jpg',
    width: 738,
    height: 928,
    stage: {
      leftPct: 31,
      bottomPct: 3,
      heightPct: 74,
      zIndex: 13,
      depth: 0.45,
      spotX: 31,
      spotY: 44,
      enterDelayMs: 140,
      floatDurationSec: 12.2,
    },
    glowRgb: '82 188 238',
    secondaryGlowRgb: '42 108 186',
  },
  {
    id: 'mm-keeravani',
    name: 'M. M. Keeravani',
    shortName: 'M. M. Keeravani',
    eraLabel: 'Academy Award Winner · Telugu · Hindi',
    languages: ['Telugu', 'Hindi', 'Tamil', 'Malayalam', 'Kannada'],
    primaryLanguage: 'Telugu',
    aliases: ['m m keeravani', 'mm keeravani', 'm. m. keeravani', 'm.m. keeravani', 'marakathamani', 'm m kreem', 'mm kreem'],
    discoveryQueries: ['M. M. Keeravani hit songs', 'M. M. Keeravani Telugu Hindi songs'],
    imageUrl: '/composers/cutouts/mm-keeravani.webp',
    fallbackUrl:
      'https://upload.wikimedia.org/wikipedia/commons/9/9b/M._M._Keeravani_at_Inji_Iduppazhagi_Audio_Launch_%28cropped%29.jpg',
    width: 927,
    height: 1237,
    stage: {
      leftPct: 21,
      bottomPct: 0,
      heightPct: 82,
      zIndex: 21,
      depth: 0.68,
      spotX: 21,
      spotY: 50,
      enterDelayMs: 200,
      floatDurationSec: 11.4,
    },
    glowRgb: '246 178 64',
    secondaryGlowRgb: '184 96 32',
  },
  {
    id: 's-thaman',
    name: 'S. Thaman',
    shortName: 'S. Thaman',
    eraLabel: 'Chartbuster Maestro · Telugu · Tamil',
    languages: ['Telugu', 'Tamil', 'Kannada', 'Hindi'],
    primaryLanguage: 'Telugu',
    aliases: ['s thaman', 'thaman s', 's. thaman', 'thaman', 'ss thaman', 's.s. thaman'],
    discoveryQueries: ['Thaman S hit songs', 'S Thaman Telugu Tamil songs'],
    imageUrl: '/composers/cutouts/s-thaman.webp',
    fallbackUrl: 'https://upload.wikimedia.org/wikipedia/commons/e/e8/S._Thaman_at_Damaal_Dumeel_Audio_Launch.jpg',
    width: 754,
    height: 1005,
    stage: {
      leftPct: 68,
      bottomPct: 3,
      heightPct: 74,
      zIndex: 13,
      depth: 0.45,
      spotX: 68,
      spotY: 44,
      enterDelayMs: 160,
      floatDurationSec: 12.8,
    },
    glowRgb: '112 148 252',
    secondaryGlowRgb: '64 88 214',
  },
  {
    id: 'gv-prakash-kumar',
    name: 'G. V. Prakash Kumar',
    shortName: 'G. V. Prakash Kumar',
    eraLabel: 'National Award Winner · Tamil · Telugu',
    languages: ['Tamil', 'Telugu', 'Hindi'],
    primaryLanguage: 'Tamil',
    aliases: ['g v prakash kumar', 'gv prakash kumar', 'g. v. prakash kumar', 'g.v. prakash kumar', 'g v prakash', 'gv prakash'],
    discoveryQueries: ['G. V. Prakash Kumar hit songs', 'G. V. Prakash Kumar Tamil Telugu songs'],
    imageUrl: '/composers/cutouts/gv-prakash-kumar.webp',
    fallbackUrl: 'https://upload.wikimedia.org/wikipedia/commons/b/b4/GV_Prakash_Kumar_at_Komban_Success_Meet.jpg',
    width: 800,
    height: 1200,
    stage: {
      leftPct: 90,
      bottomPct: 1,
      heightPct: 76,
      zIndex: 11,
      depth: 0.32,
      spotX: 89,
      spotY: 48,
      enterDelayMs: 300,
      floatDurationSec: 14.0,
    },
    glowRgb: '72 204 164',
    secondaryGlowRgb: '36 132 118',
  },
];

/** Stage-ordered composers (back row first, front row on top) for clean DOM stacking. */
export const STAGE_ORDERED_COMPOSERS: readonly FeaturedComposer[] = [...FEATURED_COMPOSERS].sort(
  (a, b) => a.stage.zIndex - b.stage.zIndex,
);

/** Left-to-right stage order matching the exact horizontal composer lineup for bottom navigation. */
export const NAV_ORDERED_COMPOSERS: readonly FeaturedComposer[] = [...FEATURED_COMPOSERS].sort(
  (a, b) => a.stage.leftPct - b.stage.leftPct,
);

export function getFeaturedComposer(id: ComposerId | null | undefined): FeaturedComposer | null {
  if (!id) return null;
  return FEATURED_COMPOSERS.find((c) => c.id === id) ?? null;
}
