import type { LanguageId } from '@/state/language';

export type CinematicLanguageId = Exclude<LanguageId, 'all'>;

export interface ActorPortrait {
  name: string;
  /** Authentic Wikimedia Commons original URL (verified high-resolution real photograph). */
  originalUrl: string;
  /** Verified natural pixel dimensions of the original photograph. */
  width: number;
  height: number;
  /** Facial crop anchor (`object-position`) so faces stay centered and undistorted during motion. */
  objectPosition: string;
}

export interface CinematicLanguageShowcase {
  id: CinematicLanguageId;
  label: string;
  nativeLabel: string;
  tagline: string;
  /** Cinematic spotlight RGB used for ambient glow behind the selected ensemble. */
  spotlightRgb: string;
  /** Secondary ambient glow RGB for depth. */
  secondaryRgb: string;
  actors: readonly ActorPortrait[];
}

/**
 * Generates responsive Wikimedia Commons thumbnail URLs when an original exceeds
 * `targetWidth`, falling back cleanly to the original URL so 2K–6K originals stay
 * razor-sharp on desktop while loading smoothly on mobile.
 */
export function wikimediaAtWidth(originalUrl: string, origWidth: number, targetWidth: number): string {
  if (origWidth <= targetWidth) return originalUrl;
  const match = originalUrl.match(/^(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons)\/([0-9a-f]\/[0-9a-f]{2})\/([^/?#]+)$/i);
  if (!match) return originalUrl;
  const [, base, hashPath, filename] = match;
  // PNG originals on Commons still render crisp thumbnails with the original filename suffix
  const thumbName = /\.png$/i.test(filename!) ? `${targetWidth}px-${filename}` : `${targetWidth}px-${filename}`;
  return `${base}/thumb/${hashPath}/${filename}/${thumbName}`;
}

/** Builds a responsive `srcSet` preferring authentic high-res originals on large screens. */
export function actorSrcSet(actor: ActorPortrait): string | undefined {
  if (actor.width <= 1200) return undefined;
  const entries: string[] = [];
  if (actor.width > 1000) entries.push(`${wikimediaAtWidth(actor.originalUrl, actor.width, 960)} 960w`);
  if (actor.width > 1800) entries.push(`${wikimediaAtWidth(actor.originalUrl, actor.width, 1600)} 1600w`);
  entries.push(`${actor.originalUrl} ${actor.width}w`);
  return entries.join(', ');
}

/** Primary display URL: crisp up to 2000px for smooth GPU compositing, or original if smaller. */
export function actorDisplayUrl(actor: ActorPortrait): string {
  return actor.width > 2200 ? wikimediaAtWidth(actor.originalUrl, actor.width, 2000) : actor.originalUrl;
}

/**
 * Authentic Wikimedia Commons real-photograph catalog of iconic cinema actors
 * representing each music language industry in Hello Music.
 */
export const CINEMATIC_LANGUAGES: readonly CinematicLanguageShowcase[] = [
  {
    id: 'telugu',
    label: 'Telugu',
    nativeLabel: 'తెలుగు',
    tagline: 'Tollywood Soundtracks, Mass Anthems & Melodies',
    spotlightRgb: '232 126 56',
    secondaryRgb: '188 46 38',
    actors: [
      {
        name: 'Prabhas',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/2/22/Prabhas_by_Gage_Skidmore.jpg',
        width: 2820,
        height: 3559,
        objectPosition: '50% 18%',
      },
      {
        name: 'Allu Arjun',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/a/a9/Allu_Arjun_National_Award.jpg',
        width: 2200,
        height: 1530,
        objectPosition: '50% 20%',
      },
      {
        name: 'Ram Charan',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/d/d3/Ram_Charan_at_Game_Changer_trailer_launch.jpg',
        width: 1170,
        height: 1544,
        objectPosition: '50% 18%',
      },
      {
        name: 'Jr NTR',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/e/e7/N.T.Rama_Rao_Jr._at_the_RRR_Press_Meet_in_Chennai.jpg',
        width: 2944,
        height: 4416,
        objectPosition: '50% 16%',
      },
      {
        name: 'Mahesh Babu',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/4/42/Mahesh_Babu_in_Spyder.jpg',
        width: 1283,
        height: 1926,
        objectPosition: '50% 18%',
      },
    ],
  },
  {
    id: 'hindi',
    label: 'Hindi',
    nativeLabel: 'हिन्दी',
    tagline: 'Bollywood Classics, Chartbusters & Soulful Indie',
    spotlightRgb: '226 68 106',
    secondaryRgb: '164 40 94',
    actors: [
      {
        name: 'Shah Rukh Khan',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/e/ee/Shah_Rukh_Khan_at_SLAM_The_Tour_-_20_September_2014.jpg',
        width: 5184,
        height: 3456,
        objectPosition: '50% 18%',
      },
      {
        name: 'Salman Khan',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/f/f1/Salman_khan_spotted.jpg',
        width: 4928,
        height: 3264,
        objectPosition: '50% 18%',
      },
      {
        name: 'Aamir Khan',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/0/0c/Aamir_Khan_%28Berlin_Film_Festival_2011%29.jpg',
        width: 2124,
        height: 2832,
        objectPosition: '50% 20%',
      },
      {
        name: 'Hrithik Roshan',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/b/bb/Hrithik_Roshan_snapped_at_Mehboob_studio_03.jpg',
        width: 585,
        height: 877,
        objectPosition: '50% 16%',
      },
      {
        name: 'Ranbir Kapoor',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/9/97/Ranbir_Kapoor_at_%27Gangs_Of_Wasseypur%27_screening_01.jpg',
        width: 585,
        height: 881,
        objectPosition: '50% 16%',
      },
    ],
  },
  {
    id: 'english',
    label: 'English',
    nativeLabel: 'English',
    tagline: 'Global Pop, Cinema Scores & Modern Hits',
    spotlightRgb: '72 152 245',
    secondaryRgb: '48 88 206',
    actors: [
      {
        name: 'Leonardo DiCaprio',
        originalUrl:
          'https://upload.wikimedia.org/wikipedia/commons/f/f4/Leonardo_DiCaprio_at_the_One_Battle_After_Another%27s_premiere_in_Mexico_City.jpg',
        width: 6000,
        height: 4000,
        objectPosition: '50% 18%',
      },
      {
        name: 'Tom Cruise',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/2/23/Tom_Cruise_at_53rd_Saturn_Awards_2026-01.jpg',
        width: 1600,
        height: 2000,
        objectPosition: '50% 18%',
      },
      {
        name: 'Robert Downey Jr.',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/a/a9/RobertDowneyJr-byPhilipRomano7_%28cropped%29.jpg',
        width: 3200,
        height: 4800,
        objectPosition: '50% 18%',
      },
      {
        name: 'Chris Hemsworth',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/8/86/Chris_Hemsworth_-_Crime_101.jpg',
        width: 1600,
        height: 2000,
        objectPosition: '50% 18%',
      },
      {
        name: 'Keanu Reeves',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/b/b4/Keanu_Reeves_at_TIFF_2025_02_%28Cropped%29.jpg',
        width: 2259,
        height: 3010,
        objectPosition: '50% 18%',
      },
    ],
  },
  {
    id: 'tamil',
    label: 'Tamil',
    nativeLabel: 'தமிழ்',
    tagline: 'Kollywood Bangers, Timeless Scores & Indie',
    spotlightRgb: '224 134 52',
    secondaryRgb: '180 62 42',
    actors: [
      {
        name: 'Vijay',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/d/d8/JosephVijay.jpg',
        width: 602,
        height: 753,
        objectPosition: '50% 18%',
      },
      {
        name: 'Ajith Kumar',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Ajith_Kumar_at_Irungattukottai_Race_Track.jpg',
        width: 1430,
        height: 1797,
        objectPosition: '50% 18%',
      },
      {
        name: 'Suriya',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/7/7d/Soorya_sivakumar.jpg',
        width: 3146,
        height: 3916,
        objectPosition: '50% 18%',
      },
      {
        name: 'Rajinikanth',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/9/9a/Rajinikanth_at_Inauguration_of_MGR_Statue_%28cropped%29.jpg',
        width: 915,
        height: 1089,
        objectPosition: '50% 18%',
      },
      {
        name: 'Dhanush',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/8/86/Dhanush_for_the_Best_Actor.jpg',
        width: 2200,
        height: 1799,
        objectPosition: '50% 18%',
      },
    ],
  },
  {
    id: 'malayalam',
    label: 'Malayalam',
    nativeLabel: 'മലയാളം',
    tagline: 'Mollywood Melodies, Folk & Contemporary Indie',
    spotlightRgb: '58 186 146',
    secondaryRgb: '34 118 112',
    actors: [
      {
        name: 'Mohanlal',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/0/0f/Kerala_School_Kalolsavam_2026_day_5_Mohanlal_%28277%29_%28cropped%29.jpg',
        width: 2821,
        height: 3361,
        objectPosition: '50% 18%',
      },
      {
        name: 'Mammootty',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/c/c6/Mammootty_at_Thiruvananthapuram_in_2026.png',
        width: 1312,
        height: 1199,
        objectPosition: '50% 18%',
      },
      {
        name: 'Fahadh Faasil',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/b/ba/Fahadh_Faasil_2019.jpg',
        width: 1122,
        height: 1440,
        objectPosition: '50% 18%',
      },
      {
        name: 'Dulquer Salmaan',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/a/ac/Dulquer_Salmaan_at_Amazon_Prime_Video_event_-_It_Starts_Here_2026.jpg',
        width: 3048,
        height: 4064,
        objectPosition: '50% 16%',
      },
    ],
  },
  {
    id: 'kannada',
    label: 'Kannada',
    nativeLabel: 'ಕನ್ನಡ',
    tagline: 'Sandalwood Epics, Chart Hits & Melodies',
    spotlightRgb: '230 168 58',
    secondaryRgb: '176 92 36',
    actors: [
      {
        name: 'Yash',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/f/f8/Yash_Actor.jpg',
        width: 3058,
        height: 4335,
        objectPosition: '50% 16%',
      },
      {
        name: 'Sudeep',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/e/e4/Sudeep_interview_TeachAIDS.jpg',
        width: 2112,
        height: 2475,
        objectPosition: '50% 18%',
      },
      {
        name: 'Puneeth Rajkumar',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/6/65/PUNEETH_RAJKUMAR.jpg',
        width: 4480,
        height: 6720,
        objectPosition: '50% 16%',
      },
      {
        name: 'Rishab Shetty',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/7/7e/Rishab_Shetty.jpg',
        width: 4024,
        height: 6048,
        objectPosition: '50% 16%',
      },
    ],
  },
  {
    id: 'punjabi',
    label: 'Punjabi',
    nativeLabel: 'ਪੰਜਾਬੀ',
    tagline: 'Punjabi Pop, Global Bhangra & High-Energy Beats',
    spotlightRgb: '172 96 240',
    secondaryRgb: '218 76 142',
    actors: [
      {
        name: 'Diljit Dosanjh',
        originalUrl:
          'https://upload.wikimedia.org/wikipedia/commons/0/0a/Diljit_Dosanjh_-_IIFA_2017_Green_Carpet_%2835586489253%29_%28cropped%29.jpg',
        width: 1574,
        height: 1846,
        objectPosition: '50% 18%',
      },
      {
        name: 'Gippy Grewal',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/3/30/Gippy_Grewal.jpg',
        width: 617,
        height: 789,
        objectPosition: '50% 18%',
      },
      {
        name: 'Ammy Virk',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/0/02/Ammy_Virk_2019.jpg',
        width: 807,
        height: 1009,
        objectPosition: '50% 18%',
      },
      {
        name: 'Harrdy Sandhu',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/f/f6/Harrdy_Sandhu.jpg',
        width: 609,
        height: 717,
        objectPosition: '50% 18%',
      },
    ],
  },
  {
    id: 'bengali',
    label: 'Bengali',
    nativeLabel: 'বাংলা',
    tagline: 'Bangla Cinema Songs, Acoustic & Modern Soul',
    spotlightRgb: '72 178 206',
    secondaryRgb: '52 104 176',
    actors: [
      {
        name: 'Prosenjit Chatterjee',
        originalUrl:
          'https://upload.wikimedia.org/wikipedia/commons/2/20/Prosenjit_Chatterjee_during_the_promotion_of_Vijaynagar%27er_Hirey.jpg',
        width: 687,
        height: 1024,
        objectPosition: '50% 16%',
      },
      {
        name: 'Dev',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/9/9a/Deepak_Adhikari_-_Kolkata_2023-12-05_8546.jpg',
        width: 4000,
        height: 6000,
        objectPosition: '50% 16%',
      },
      {
        name: 'Jeet',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/c/c5/Jeet_%28actor%29_portrait_2017.jpg',
        width: 1166,
        height: 1774,
        objectPosition: '50% 18%',
      },
      {
        name: 'Jisshu Sengupta',
        originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/8/8d/Jisshu_Sengupta.jpg',
        width: 585,
        height: 881,
        objectPosition: '50% 16%',
      },
    ],
  },
] as const;

export function getCinematicLanguage(id: LanguageId): CinematicLanguageShowcase {
  return CINEMATIC_LANGUAGES.find((l) => l.id === id) ?? CINEMATIC_LANGUAGES[0]!;
}
