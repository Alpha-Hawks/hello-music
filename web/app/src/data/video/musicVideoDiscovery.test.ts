// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildVideoSearchQueries,
  classifyChannel,
  classifyVideoType,
  MIN_VERIFICATION_CONFIDENCE,
  MusicVideoDiscoveryService,
  musicVideoDiscoveryService,
  scoreVideoCandidate,
  verifyEmbeddedMusicVideo,
  type TrackInspection,
  type VerifiedVideoDetails,
  type VideoCandidate,
  type VideoDiscoveryProvider,
  type VideoDiscoveryQuery,
} from './musicVideoDiscovery';
import { followVideo, stopVideo } from '@/playback/youtube/videoDeck';
import {
  getVideoElement,
  resetVideoForTrack,
  retryVideoDiscovery,
  setVideoMode,
  UNAVAILABLE_VIDEO_MESSAGE,
  useVideo,
} from '@/state/video';
import type { YouTubeEngine } from '@/playback/youtube/engine';

interface SongScenario {
  id: number;
  industry: string;
  query: VideoDiscoveryQuery;
  trackInspection?: TrackInspection | null;
  searchResults?: VideoCandidate[];
  videoDetails?: Record<string, VerifiedVideoDetails>;
  expectedVideoId: string | null;
  expectedSource?: string;
  expectedChannel?: string;
}

const MULTI_INDUSTRY_SONG_MATRIX: SongScenario[] = [
  // ---- Embedded official videos (2) ----
  {
    id: 1,
    industry: 'embedded',
    query: {
      trackVideoId: '9bZkp7q19f0',
      title: 'Gangnam Style',
      artist: 'PSY',
      album: 'Psy 6 (Six Rules), Pt. 1',
      durationSec: 252,
      directVideo: { videoId: '9bZkp7q19f0', aspect: 16 / 9, heights: [1080, 720] },
    },
    expectedVideoId: '9bZkp7q19f0',
    expectedSource: 'embedded',
    expectedChannel: 'PSY',
  },
  {
    id: 2,
    industry: 'embedded',
    query: {
      trackVideoId: 'kJQP7kiw5Fk',
      title: 'Despacito',
      artist: 'Luis Fonsi, Daddy Yankee',
      album: 'Vida',
      durationSec: 281,
      directVideo: { videoId: 'kJQP7kiw5Fk', aspect: 16 / 9, heights: [2160, 1080, 720] },
    },
    expectedVideoId: 'kJQP7kiw5Fk',
    expectedSource: 'embedded',
    expectedChannel: 'Luis Fonsi, Daddy Yankee',
  },

  // ---- 1. Telugu / Tollywood (4) ----
  {
    id: 3,
    industry: 'telugu',
    query: {
      trackVideoId: 'atv-naatu-telugu',
      title: 'Naatu Naatu',
      artist: 'Rahul Sipligunj, Kaala Bhairava',
      album: 'RRR (Original Motion Picture Soundtrack)',
      language: 'telugu',
      durationSec: 214,
      releaseYear: 2022,
    },
    searchResults: [
      {
        videoId: 'bad-naatu-lyric',
        title: 'Naatu Naatu Lyrical Video (Telugu) | RRR',
        channel: 'Lahari Music | T-Series',
        durationSec: 215,
      },
      {
        videoId: 'bad-naatu-hindi',
        title: 'Naatu Naatu Full Video Song (Hindi) | RRR | NTR, Ram Charan',
        channel: 'T-Series',
        durationSec: 216,
      },
      {
        videoId: 'bad-naatu-promo',
        title: 'Naatu Naatu Song Promo (Telugu) | RRR',
        channel: 'Lahari Music | T-Series',
        durationSec: 48,
      },
      {
        videoId: 'OsU0CGZoV8E',
        title: 'Naatu Naatu Full Video Song (Telugu) | RRR | NTR, Ram Charan | M M Keeravaani',
        channel: 'Lahari Music | T-Series',
        durationSec: 217,
      },
    ],
    expectedVideoId: 'OsU0CGZoV8E',
    expectedSource: 'official-label',
    expectedChannel: 'Lahari Music | T-Series',
  },
  {
    id: 4,
    industry: 'telugu',
    query: {
      trackVideoId: 'atv-butta-bomma',
      title: 'Butta Bomma',
      artist: 'Armaan Malik, Thaman S',
      album: 'Ala Vaikunthapurramuloo',
      language: 'telugu',
      durationSec: 198,
    },
    searchResults: [
      {
        videoId: 'bad-bb-fan',
        title: 'Butta Bomma Official Video | Allu Arjun | Armaan Malik',
        channel: 'Allu Arjun Fan Club',
        durationSec: 202,
      },
      {
        videoId: 'bad-bb-slowed',
        title: 'Butta Bomma (Slowed + Reverb) | Armaan Malik',
        channel: 'Telugu Lofi Vibes',
        durationSec: 230,
      },
      {
        videoId: '2mDCVzGvYzQ',
        title: '#AlaVaikunthapurramuloo - Butta Bomma Full Video Song (4K) | Allu Arjun | Armaan Malik',
        channel: 'Aditya Music',
        durationSec: 204,
      },
    ],
    expectedVideoId: '2mDCVzGvYzQ',
    expectedSource: 'official-label',
    expectedChannel: 'Aditya Music',
  },
  {
    id: 5,
    industry: 'telugu',
    query: {
      trackVideoId: 'atv-samajavaragamana',
      title: 'Samajavaragamana',
      artist: 'Sid Sriram, Thaman S',
      album: 'Ala Vaikunthapurramuloo',
      language: 'telugu',
      durationSec: 221,
    },
    trackInspection: {
      counterpart: {
        videoId: 'OCg6BWlAXSw',
        title: 'Samajavaragamana Full Video Song (Telugu) | Ala Vaikunthapurramuloo | Sid Sriram',
        channel: 'Aditya Music',
        durationSec: 225,
        isCounterpart: true,
        musicVideoType: 'MUSIC_VIDEO_TYPE_OMV',
      },
    },
    expectedVideoId: 'OCg6BWlAXSw',
    expectedSource: 'official-label',
    expectedChannel: 'Aditya Music',
  },
  {
    id: 6,
    industry: 'telugu',
    query: {
      trackVideoId: 'atv-oo-antava',
      title: 'Oo Antava Oo Oo Antava',
      artist: 'Indravathi Chauhan, Devi Sri Prasad',
      album: 'Pushpa: The Rise (Telugu)',
      language: 'telugu',
      durationSec: 223,
    },
    searchResults: [
      {
        videoId: 'bad-oo-tamil',
        title: 'Oo Antava Oo Oo Antava Full Video (Tamil) | Pushpa',
        channel: 'Aditya Music Tamil',
        durationSec: 224,
      },
      {
        videoId: 'bad-oo-lyric',
        title: 'Oo Antava Oo Oo Antava Lyrical | Pushpa | Indravathi Chauhan',
        channel: 'Aditya Music',
        durationSec: 223,
      },
      {
        videoId: 'u_wB6byrl5k',
        title: 'Oo Antava Oo Oo Antava Full Video Song (Telugu) | Pushpa | Allu Arjun, Samantha | DSP',
        channel: 'Aditya Music',
        durationSec: 226,
      },
    ],
    expectedVideoId: 'u_wB6byrl5k',
    expectedSource: 'official-label',
    expectedChannel: 'Aditya Music',
  },

  // ---- 2. Hindi / Bollywood (4) ----
  {
    id: 7,
    industry: 'hindi',
    query: {
      trackVideoId: 'atv-chaleya',
      title: 'Chaleya',
      artist: 'Arijit Singh, Shilpa Rao, Anirudh Ravichander',
      album: 'Jawan',
      language: 'hindi',
      durationSec: 200,
    },
    searchResults: [
      {
        videoId: 'bad-chaleya-lyric',
        title: 'Chaleya (Lyric Video) | Jawan | Arijit Singh',
        channel: 'T-Series',
        durationSec: 201,
      },
      {
        videoId: 'bad-chaleya-unverified',
        title: 'JAWAN: Chaleya (Hindi) | Arijit Singh | Official Video',
        channel: 'Bollywood Hits 4K',
        durationSec: 205,
      },
      {
        videoId: 'VAdGW7QDJiU',
        title: 'JAWAN: Chaleya (Hindi) | Shah Rukh Khan | Nayanthara | Arijit Singh | Official Video',
        channel: 'T-Series',
        durationSec: 207,
      },
    ],
    expectedVideoId: 'VAdGW7QDJiU',
    expectedSource: 'official-label',
    expectedChannel: 'T-Series',
  },
  {
    id: 8,
    industry: 'hindi',
    query: {
      trackVideoId: 'atv-kesariya',
      title: 'Kesariya',
      artist: 'Pritam, Arijit Singh',
      album: 'Brahmāstra (Original Motion Picture Soundtrack)',
      language: 'hindi',
      durationSec: 268,
    },
    searchResults: [
      {
        videoId: 'bad-kesariya-telugu',
        title: 'Kesariya Full Video Song (Telugu) | Brahmastra | Pritam',
        channel: 'Sony Music South',
        durationSec: 268,
      },
      {
        videoId: 'BddP6PYo2gs',
        title: 'Kesariya - Brahmāstra | Ranbir Kapoor | Alia Bhatt | Pritam | Arijit Singh | Official Video',
        channel: 'Sony Music India',
        durationSec: 270,
      },
    ],
    expectedVideoId: 'BddP6PYo2gs',
    expectedSource: 'official-label',
    expectedChannel: 'Sony Music India',
  },
  {
    id: 9,
    industry: 'hindi',
    query: {
      trackVideoId: 'atv-tum-hi-ho',
      title: 'Tum Hi Ho',
      artist: 'Arijit Singh, Mithoon',
      album: 'Aashiqui 2',
      language: 'hindi',
      durationSec: 262,
    },
    searchResults: [
      {
        videoId: 'bad-thh-jukebox',
        title: 'Aashiqui 2 Full Album Audio Jukebox | Tum Hi Ho | Arijit Singh',
        channel: 'T-Series',
        durationSec: 1850,
      },
      {
        videoId: 'Umqb9KENgmk',
        title: '"Tum Hi Ho" Aashiqui 2 Full Video Song | Aditya Roy Kapur, Shraddha Kapoor | Arijit Singh',
        channel: 'T-Series',
        durationSec: 267,
      },
    ],
    expectedVideoId: 'Umqb9KENgmk',
    expectedSource: 'official-label',
    expectedChannel: 'T-Series',
  },
  {
    id: 10,
    industry: 'hindi',
    query: {
      trackVideoId: 'atv-kala-chashma',
      title: 'Kala Chashma',
      artist: 'Amar Arshi, Badshah, Neha Kakkar',
      album: 'Baar Baar Dekho',
      language: 'hindi',
      durationSec: 187,
    },
    searchResults: [
      {
        videoId: 'bad-kc-audio',
        title: 'Kala Chashma (Official Audio) | Baar Baar Dekho',
        channel: 'Zee Music Company',
        durationSec: 187,
      },
      {
        videoId: 'bad-kc-live',
        title: 'Kala Chashma Live Concert Performance | Badshah',
        channel: 'Dharma Productions',
        durationSec: 230,
      },
      {
        videoId: 'k4yXQkG2s1E',
        title: 'Kala Chashma | Baar Baar Dekho | Sidharth Katrina | Badshah, Neha Kakkar | Full Video Song',
        channel: 'Dharma Productions',
        durationSec: 174,
      },
    ],
    expectedVideoId: 'k4yXQkG2s1E',
    expectedSource: 'official-production-house',
    expectedChannel: 'Dharma Productions',
  },

  // ---- 3. Tamil / Kollywood (3) ----
  {
    id: 11,
    industry: 'tamil',
    query: {
      trackVideoId: 'atv-hukum',
      title: 'Hukum - Thalaivar Alappara',
      artist: 'Anirudh Ravichander, Super Subu',
      album: 'Jailer',
      language: 'tamil',
      durationSec: 207,
    },
    searchResults: [
      {
        videoId: 'bad-hukum-lyric',
        title: 'JAILER - Hukum Lyric Video | Superstar Rajinikanth | Anirudh',
        channel: 'Sun TV',
        durationSec: 208,
      },
      {
        videoId: '1F3hm6MfR1k',
        title: 'JAILER - Hukum Thalaivar Alappara Video Song | Superstar Rajinikanth | Anirudh Ravichander',
        channel: 'Sun TV',
        durationSec: 212,
      },
    ],
    expectedVideoId: '1F3hm6MfR1k',
    expectedSource: 'official-label',
    expectedChannel: 'Sun TV',
  },
  {
    id: 12,
    industry: 'tamil',
    query: {
      trackVideoId: 'atv-vaathi-coming',
      title: 'Vaathi Coming',
      artist: 'Anirudh Ravichander, Gana Balachandar',
      album: 'Master',
      language: 'tamil',
      durationSec: 229,
    },
    searchResults: [
      {
        videoId: 'bad-vc-dance',
        title: 'Vaathi Coming Dance Practice | Master',
        channel: 'Tamil Dance Crew',
        durationSec: 220,
      },
      {
        videoId: 'fRD_3vJagxk',
        title: 'Master - Vaathi Coming Video | Thalapathy Vijay | Anirudh Ravichander | Official Video',
        channel: 'Sony Music South',
        durationSec: 256,
      },
    ],
    expectedVideoId: 'fRD_3vJagxk',
    expectedSource: 'official-label',
    expectedChannel: 'Sony Music South',
  },
  {
    id: 13,
    industry: 'tamil',
    query: {
      trackVideoId: 'atv-kolaveri',
      title: 'Why This Kolaveri Di',
      artist: 'Dhanush, Anirudh Ravichander',
      album: '3 (Original Motion Picture Soundtrack)',
      language: 'tamil',
      durationSec: 259,
    },
    searchResults: [
      {
        videoId: 'YR12Z8f1Dh8',
        title: '3 - Why This Kolaveri Di Official Video | Dhanush, Anirudh Ravichander',
        channel: 'Sony Music India',
        durationSec: 260,
      },
    ],
    expectedVideoId: 'YR12Z8f1Dh8',
    expectedSource: 'official-label',
    expectedChannel: 'Sony Music India',
  },

  // ---- 4. Malayalam / Mollywood (2) ----
  {
    id: 14,
    industry: 'malayalam',
    query: {
      trackVideoId: 'atv-illuminati',
      title: 'Illuminati',
      artist: 'Sushin Shyam, Dabzee',
      album: 'Aavesham',
      language: 'malayalam',
      durationSec: 212,
    },
    searchResults: [
      {
        videoId: 'bad-illum-lyric',
        title: 'Illuminati Lyric Video | Aavesham | Sushin Shyam',
        channel: 'Think Music India',
        durationSec: 212,
      },
      {
        videoId: 'tOM-nWPcR4U',
        title: 'Illuminati Video Song | Aavesham | Fahadh Faasil | Sushin Shyam | Dabzee',
        channel: 'Think Music India',
        durationSec: 221,
      },
    ],
    expectedVideoId: 'tOM-nWPcR4U',
    expectedSource: 'official-label',
    expectedChannel: 'Think Music India',
  },
  {
    id: 15,
    industry: 'malayalam',
    query: {
      trackVideoId: 'atv-malare',
      title: 'Malare',
      artist: 'Vijay Yesudas, Rajesh Murugesan',
      album: 'Premam',
      language: 'malayalam',
      durationSec: 315,
    },
    searchResults: [
      {
        videoId: '0G2VxhV_gXM',
        title: 'Premam: Malare Video Song | Nivin Pauly, Sai Pallavi | Vijay Yesudas | Rajesh Murugesan',
        channel: 'Muzik247',
        durationSec: 325,
      },
    ],
    expectedVideoId: '0G2VxhV_gXM',
    expectedSource: 'official-label',
    expectedChannel: 'Muzik247',
  },

  // ---- 5. Kannada / Sandalwood (3) ----
  {
    id: 16,
    industry: 'kannada',
    query: {
      trackVideoId: 'atv-toofan-kn',
      title: 'Toofan',
      artist: 'Ravi Basrur, Santhosh Venky',
      album: 'KGF Chapter 2 (Kannada)',
      language: 'kannada',
      durationSec: 215,
    },
    searchResults: [
      {
        videoId: 'bad-toofan-hindi',
        title: 'Toofan Video Song (Hindi) | KGF Chapter 2 | Yash | Ravi Basrur',
        channel: 'Lahari Music | T-Series',
        durationSec: 218,
      },
      {
        videoId: 'kn-toofan-official',
        title: 'Toofan Video Song (Kannada) | KGF Chapter 2 | Rocking Star Yash | Ravi Basrur',
        channel: 'Lahari Music | T-Series',
        durationSec: 219,
      },
    ],
    expectedVideoId: 'kn-toofan-official',
    expectedSource: 'official-label',
    expectedChannel: 'Lahari Music | T-Series',
  },
  {
    id: 17,
    industry: 'kannada',
    query: {
      trackVideoId: 'atv-varaha-roopam',
      title: 'Varaha Roopam',
      artist: 'Sai Vignesh, B. Ajaneesh Loknath',
      album: 'Kantara',
      language: 'kannada',
      durationSec: 276,
    },
    searchResults: [
      {
        videoId: 'bad-vr-scene',
        title: 'Varaha Roopam Climax Scene | Kantara | Rishab Shetty',
        channel: 'Kannada Clips',
        durationSec: 280,
      },
      {
        videoId: 'kn-varaha-official',
        title: 'Kantara - Varaha Roopam Video Song | Rishab Shetty | Ajaneesh Loknath',
        channel: 'Hombale Films',
        durationSec: 285,
      },
    ],
    expectedVideoId: 'kn-varaha-official',
    expectedSource: 'official-production-house',
    expectedChannel: 'Hombale Films',
  },
  {
    id: 18,
    industry: 'kannada',
    query: {
      trackVideoId: 'atv-belageddu',
      title: 'Belageddu',
      artist: 'Vijay Prakash, B. Ajaneesh Loknath',
      album: 'Kirik Party',
      language: 'kannada',
      durationSec: 218,
    },
    searchResults: [
      {
        videoId: 'kn-belageddu-official',
        title: 'Kirik Party - Belageddu Video Song | Rakshit Shetty, Rashmika Mandanna | Vijay Prakash',
        channel: 'Paramvah Music',
        durationSec: 230,
      },
    ],
    expectedVideoId: 'kn-belageddu-official',
    expectedSource: 'official-label',
    expectedChannel: 'Paramvah Music',
  },

  // ---- 6. Punjabi Cinema & Music (3) ----
  {
    id: 19,
    industry: 'punjabi',
    query: {
      trackVideoId: 'atv-lover-diljit',
      title: 'Lover',
      artist: 'Diljit Dosanjh',
      album: 'MoonChild Era',
      language: 'punjabi',
      durationSec: 191,
    },
    searchResults: [
      {
        videoId: 'bad-lover-taylor',
        title: 'Taylor Swift - Lover (Official Music Video)',
        channel: 'Taylor Swift',
        durationSec: 238,
      },
      {
        videoId: 'pb-lover-official',
        title: 'Diljit Dosanjh: Lover (Official Music Video) | MoonChild Era',
        channel: 'Diljit Dosanjh',
        durationSec: 204,
      },
    ],
    expectedVideoId: 'pb-lover-official',
    expectedSource: 'official-artist',
    expectedChannel: 'Diljit Dosanjh',
  },
  {
    id: 20,
    industry: 'punjabi',
    query: {
      trackVideoId: 'atv-295-smw',
      title: '295',
      artist: 'Sidhu Moose Wala',
      album: 'Moosetape',
      language: 'punjabi',
      durationSec: 270,
    },
    searchResults: [
      {
        videoId: 'bad-295-fan',
        title: '295 Official Video | Sidhu Moose Wala',
        channel: 'Sidhu Moose Wala Fans',
        durationSec: 272,
      },
      {
        videoId: 'pb-295-official',
        title: '295 (Official Video) | Sidhu Moose Wala | The Kidd | Moosetape',
        channel: 'Sidhu Moose Wala',
        durationSec: 272,
      },
    ],
    expectedVideoId: 'pb-295-official',
    expectedSource: 'official-artist',
    expectedChannel: 'Sidhu Moose Wala',
  },
  {
    id: 21,
    industry: 'punjabi',
    query: {
      trackVideoId: 'atv-softly-ka',
      title: 'Softly',
      artist: 'Karan Aujla, Ikky',
      album: 'Making Memories',
      language: 'punjabi',
      durationSec: 155,
    },
    searchResults: [
      {
        videoId: 'pb-softly-official',
        title: 'Softly (Official Music Video) Karan Aujla | IKKY | Making Memories',
        channel: 'Warner Music India',
        durationSec: 168,
      },
    ],
    expectedVideoId: 'pb-softly-official',
    expectedSource: 'official-label',
    expectedChannel: 'Warner Music India',
  },

  // ---- 7. Bengali Cinema (3) ----
  {
    id: 22,
    industry: 'bengali',
    query: {
      trackVideoId: 'atv-bojhena',
      title: 'Bojhena Shey Bojhena',
      artist: 'Arijit Singh, Indraadip Dasgupta',
      album: 'Bojhena Shey Bojhena',
      language: 'bengali',
      durationSec: 271,
    },
    searchResults: [
      {
        videoId: 'bad-bojhena-cover',
        title: 'Bojhena Shey Bojhena Acoustic Cover | Arijit Singh',
        channel: 'Bengali Covers',
        durationSec: 250,
      },
      {
        videoId: 'bn-bojhena-official',
        title: 'Bojhena Shey Bojhena | Full Video Song | Abir, Soham, Mimi | Arijit Singh | SVF',
        channel: 'SVF',
        durationSec: 280,
      },
    ],
    expectedVideoId: 'bn-bojhena-official',
    expectedSource: 'official-production-house',
    expectedChannel: 'SVF',
  },
  {
    id: 23,
    industry: 'bengali',
    query: {
      trackVideoId: 'atv-tumi-jaake',
      title: 'Tumi Jaake Bhalobasho',
      artist: 'Iman Chakraborty, Anupam Roy',
      album: 'Praktan',
      language: 'bengali',
      durationSec: 288,
    },
    searchResults: [
      {
        videoId: 'bn-tumi-official',
        title: 'Tumi Jaake Bhalobasho | Praktan | Prosenjit, Rituparna | Iman Chakraborty | Official Video',
        channel: 'Windows Production',
        durationSec: 296,
      },
    ],
    expectedVideoId: 'bn-tumi-official',
    expectedSource: 'official-production-house',
    expectedChannel: 'Windows Production',
  },
  {
    id: 24,
    industry: 'bengali',
    query: {
      trackVideoId: 'atv-mon-majhi',
      title: 'Mon Majhi Re',
      artist: 'Arijit Singh, Jeet Gannguli',
      album: 'Boss',
      language: 'bengali',
      durationSec: 263,
    },
    searchResults: [
      {
        videoId: 'bn-mon-majhi-official',
        title: 'Mon Majhi Re | Boss | Jeet, Subhashree | Arijit Singh | Full Video Song',
        channel: 'SVF Music',
        durationSec: 274,
      },
    ],
    expectedVideoId: 'bn-mon-majhi-official',
    expectedSource: 'official-production-house',
    expectedChannel: 'SVF Music',
  },

  // ---- 8. Marathi Cinema (3) ----
  {
    id: 25,
    industry: 'marathi',
    query: {
      trackVideoId: 'atv-zingaat',
      title: 'Zingaat',
      artist: 'Ajay-Atul',
      album: 'Sairat',
      language: 'marathi',
      durationSec: 226,
    },
    searchResults: [
      {
        videoId: 'bad-zingaat-hindi',
        title: 'Zingaat Hindi Full Video Song | Dhadak | Ajay-Atul',
        channel: 'Zee Music Company',
        durationSec: 228,
      },
      {
        videoId: 'mr-zingaat-official',
        title: 'Zingaat Official Full Video | Sairat | Rinku Rajguru & Akash Thosar | Ajay Atul | झिंगाट',
        channel: 'Zee Music Marathi',
        durationSec: 234,
      },
    ],
    expectedVideoId: 'mr-zingaat-official',
    expectedSource: 'official-label',
    expectedChannel: 'Zee Music Marathi',
  },
  {
    id: 26,
    industry: 'marathi',
    query: {
      trackVideoId: 'atv-apsara-aali',
      title: 'Apsara Aali',
      artist: 'Bela Shende, Ajay-Atul',
      album: 'Natarang',
      language: 'marathi',
      durationSec: 269,
    },
    searchResults: [
      {
        videoId: 'bad-apsara-dance',
        title: 'Apsara Aali Dance Performance | Natarang',
        channel: 'Marathi Stage Dance',
        durationSec: 260,
      },
      {
        videoId: 'mr-apsara-official',
        title: 'Apsara Aali Full Video Song | Natarang | Sonalee Kulkarni | Bela Shende | Ajay-Atul',
        channel: 'Everest Marathi',
        durationSec: 279,
      },
    ],
    expectedVideoId: 'mr-apsara-official',
    expectedSource: 'official-label',
    expectedChannel: 'Everest Marathi',
  },
  {
    id: 27,
    industry: 'marathi',
    query: {
      trackVideoId: 'atv-yad-lagla',
      title: 'Yad Lagla',
      artist: 'Ajay Gogavale, Ajay-Atul',
      album: 'Sairat',
      language: 'marathi',
      durationSec: 314,
    },
    searchResults: [
      {
        videoId: 'mr-yad-lagla-official',
        title: 'Yad Lagla Official Full Video | Sairat | Ajay Gogavale | Ajay Atul | याड लागलं',
        channel: 'Zee Music Marathi',
        durationSec: 325,
      },
    ],
    expectedVideoId: 'mr-yad-lagla-official',
    expectedSource: 'official-label',
    expectedChannel: 'Zee Music Marathi',
  },

  // ---- 9. International / English (4) ----
  {
    id: 28,
    industry: 'international',
    query: {
      trackVideoId: 'atv-blinding-lights',
      title: 'Blinding Lights',
      artist: 'The Weeknd',
      album: 'After Hours',
      language: 'english',
      durationSec: 200,
    },
    searchResults: [
      {
        videoId: 'bad-bl-live',
        title: 'The Weeknd - Blinding Lights (Live at Super Bowl)',
        channel: 'The Weeknd',
        durationSec: 215,
      },
      {
        videoId: 'bad-bl-topic',
        title: 'Blinding Lights',
        channel: 'The Weeknd - Topic',
        durationSec: 200,
      },
      {
        videoId: '4NRXx6U8ABQ',
        title: 'The Weeknd - Blinding Lights (Official Video)',
        channel: 'TheWeekndVEVO',
        durationSec: 263,
      },
    ],
    expectedVideoId: '4NRXx6U8ABQ',
    expectedSource: 'official-label',
    expectedChannel: 'TheWeekndVEVO',
  },
  {
    id: 29,
    industry: 'international',
    query: {
      trackVideoId: 'atv-anti-hero',
      title: 'Anti-Hero',
      artist: 'Taylor Swift',
      album: 'Midnights',
      language: 'english',
      durationSec: 200,
    },
    searchResults: [
      {
        videoId: 'bad-ah-lyric',
        title: 'Taylor Swift - Anti-Hero (Official Lyric Video)',
        channel: 'Taylor Swift',
        durationSec: 202,
      },
      {
        videoId: 'b1kbLwvqugk',
        title: 'Taylor Swift - Anti-Hero (Official Music Video)',
        channel: 'Taylor Swift',
        durationSec: 310,
      },
    ],
    expectedVideoId: 'b1kbLwvqugk',
    expectedSource: 'official-artist',
    expectedChannel: 'Taylor Swift',
  },
  {
    id: 30,
    industry: 'international',
    query: {
      trackVideoId: 'atv-shape-of-you',
      title: 'Shape of You',
      artist: 'Ed Sheeran',
      album: '÷ (Deluxe)',
      language: 'english',
      durationSec: 233,
    },
    searchResults: [
      {
        videoId: 'bad-soy-guitar',
        title: 'Ed Sheeran - Shape of You (Guitar Cover Tutorial)',
        channel: 'Acoustic Lessons',
        durationSec: 240,
      },
      {
        videoId: 'JGwWNGJdvx8',
        title: 'Ed Sheeran - Shape of You (Official Music Video)',
        channel: 'Ed Sheeran',
        durationSec: 264,
      },
    ],
    expectedVideoId: 'JGwWNGJdvx8',
    expectedSource: 'official-artist',
    expectedChannel: 'Ed Sheeran',
  },
  {
    id: 31,
    industry: 'international',
    query: {
      trackVideoId: 'atv-as-it-was',
      title: 'As It Was',
      artist: 'Harry Styles',
      album: "Harry's House",
      language: 'english',
      durationSec: 167,
    },
    trackInspection: {
      counterpart: {
        videoId: 'H5v3kku4y6Q',
        title: 'Harry Styles - As It Was (Official Video)',
        channel: 'HarryStylesVEVO',
        durationSec: 166,
        isCounterpart: true,
        musicVideoType: 'MUSIC_VIDEO_TYPE_OMV',
      },
    },
    expectedVideoId: 'H5v3kku4y6Q',
    expectedSource: 'official-label',
    expectedChannel: 'HarryStylesVEVO',
  },

  // ---- Duplicate Song Titles across Different Artists (2) ----
  {
    id: 32,
    industry: 'duplicate-title',
    query: {
      trackVideoId: 'atv-hello-adele',
      title: 'Hello',
      artist: 'Adele',
      album: '25',
      durationSec: 295,
    },
    searchResults: [
      {
        videoId: 'mHONNcZbwDY',
        title: 'Lionel Richie - Hello (Official Music Video)',
        channel: 'LionelRichieVEVO',
        durationSec: 325,
      },
      {
        videoId: 'YQHsXMglC9A',
        title: 'Adele - Hello (Official Music Video)',
        channel: 'AdeleVEVO',
        durationSec: 367,
      },
    ],
    expectedVideoId: 'YQHsXMglC9A',
    expectedSource: 'official-label',
    expectedChannel: 'AdeleVEVO',
  },
  {
    id: 33,
    industry: 'duplicate-title',
    query: {
      trackVideoId: 'atv-hello-lionel',
      title: 'Hello',
      artist: 'Lionel Richie',
      album: "Can't Slow Down",
      durationSec: 251,
    },
    searchResults: [
      {
        videoId: 'YQHsXMglC9A',
        title: 'Adele - Hello (Official Music Video)',
        channel: 'AdeleVEVO',
        durationSec: 367,
      },
      {
        videoId: 'mHONNcZbwDY',
        title: 'Lionel Richie - Hello (Official Music Video)',
        channel: 'LionelRichieVEVO',
        durationSec: 325,
      },
    ],
    expectedVideoId: 'mHONNcZbwDY',
    expectedSource: 'official-label',
    expectedChannel: 'LionelRichieVEVO',
  },

  // ---- No Official Video Available -> MUST return null, never substitute a random video (1) ----
  {
    id: 34,
    industry: 'unavailable',
    query: {
      trackVideoId: 'atv-rain-ambient',
      title: 'Rain on Tin Roof',
      artist: 'Nature Soundscape Collective',
      album: 'Sleep Sounds Vol. 4',
      durationSec: 240,
    },
    searchResults: [
      {
        videoId: 'bad-rain-1hr',
        title: 'Rain on Tin Roof 1 Hour Relaxing Loop',
        channel: 'Ambient Loops',
        durationSec: 3600,
      },
      {
        videoId: 'bad-rain-fake-official',
        title: 'Rain on Tin Roof - Nature Soundscape Collective (Official Music Video)',
        channel: 'Random Reuploads TV',
        durationSec: 241,
      },
      {
        videoId: 'bad-unrelated',
        title: 'Adele - Set Fire to the Rain (Official Video)',
        channel: 'AdeleVEVO',
        durationSec: 242,
      },
    ],
    expectedVideoId: null,
  },
];

function createScenarioProvider(scenario: SongScenario): VideoDiscoveryProvider {
  return {
    inspectTrack: vi.fn().mockResolvedValue(scenario.trackInspection ?? null),
    searchVideos: vi.fn().mockResolvedValue(scenario.searchResults ?? []),
    ...(scenario.videoDetails && {
      inspectVideo: vi.fn().mockImplementation(async (id: string) => scenario.videoDetails?.[id] ?? null),
    }),
  };
}

describe('MusicVideoDiscoveryService — 9-industry strict verification matrix', () => {
  beforeEach(() => {
    localStorage.clear();
    musicVideoDiscoveryService.clearCache();
    resetVideoForTrack();
  });

  it.each(MULTI_INDUSTRY_SONG_MATRIX)(
    '#$id [$industry] $query.title — $query.artist',
    async (scenario) => {
      const provider = createScenarioProvider(scenario);
      const service = new MusicVideoDiscoveryService(provider);

      const found = await service.discover(scenario.query);

      if (scenario.expectedVideoId === null) {
        expect(found).toBeNull();
      } else {
        expect(found).not.toBeNull();
        expect(found?.videoId).toBe(scenario.expectedVideoId);
        expect(found?.url).toBe(`https://www.youtube.com/watch?v=${scenario.expectedVideoId}`);
        if (scenario.expectedSource) expect(found?.source).toBe(scenario.expectedSource);
        if (scenario.expectedChannel) expect(found?.channel).toBe(scenario.expectedChannel);
        expect(found?.confidence).toBeGreaterThanOrEqual(MIN_VERIFICATION_CONFIDENCE);

        if (scenario.expectedSource === 'embedded') {
          expect(provider.inspectTrack).not.toHaveBeenCalled();
          expect(provider.searchVideos).not.toHaveBeenCalled();
        }
      }
    },
  );
});

describe('Strict anti-false-positive & root-cause regression guards', () => {
  beforeEach(() => {
    localStorage.clear();
    musicVideoDiscoveryService.clearCache();
    resetVideoForTrack();
  });

  it('NEVER classifies an empty channel string, fan club, or random uploader as official (fixes a.includes("") bug)', () => {
    expect(classifyChannel('', 'Arijit Singh').tier).toBe('unverified');
    expect(classifyChannel('   ', 'The Weeknd').tier).toBe('unverified');
    expect(classifyChannel('Arijit Singh Fan Club', 'Arijit Singh').tier).toBe('unverified');
    expect(classifyChannel('T-Series Lyrics', 'Arijit Singh').tier).toBe('unverified');
    expect(classifyChannel('The Weeknd Edits', 'The Weeknd').tier).toBe('unverified');
    expect(classifyChannel('Ram', 'Ram Miriyala').tier).toBe('unverified');
    expect(classifyChannel('Random Movie Clips HD', 'Anirudh Ravichander').tier).toBe('unverified');
    expect(classifyChannel('LionelRichieVEVO', 'Adele').wrongArtistChannel).toBe(true);

    // Legitimate official channels pass
    expect(classifyChannel('T-Series', 'Arijit Singh').tier).toBe('official-label');
    expect(classifyChannel('Dharma Productions', 'Arijit Singh').tier).toBe('official-production-house');
    expect(classifyChannel('Taylor Swift', 'Taylor Swift').tier).toBe('official-artist');
    expect(classifyChannel('AdeleVEVO', 'Adele').tier).toBe('official-label');
    expect(classifyChannel('Believe Music', 'Indie Artist').tier).toBe('official-distributor');
  });

  it('rejects random unofficial uploaders even when they write "(Official Music Video)" in the title', () => {
    const score = scoreVideoCandidate(
      {
        videoId: 'fake-official-1',
        title: 'Chaleya - Arijit Singh | Jawan (Official Music Video)',
        channel: 'Desi Music Zone 4K',
        durationSec: 201,
      },
      {
        trackVideoId: 'atv-chaleya',
        title: 'Chaleya',
        artist: 'Arijit Singh',
        album: 'Jawan',
        language: 'hindi',
        durationSec: 200,
      },
    );
    expect(score).toBeNull();
  });

  it('eliminates partial-word substring false positives ("fear" != "fearless", "king" != "making", "rain" != "set fire to the rain")', () => {
    // "Fear Song" must NOT match "Fearless Glimpse" or "No Fear Action Dialogue"
    const fearQuery: VideoDiscoveryQuery = {
      trackVideoId: 'atv-fear',
      title: 'Fear Song',
      artist: 'Anirudh Ravichander',
      album: 'Devara',
      language: 'telugu',
      durationSec: 195,
    };
    expect(
      scoreVideoCandidate(
        {
          videoId: 'bad-fearless',
          title: 'Devara: Fearless Glimpse | NTR | Anirudh Ravichander',
          channel: 'T-Series Telugu',
          durationSec: 190,
        },
        fearQuery,
      ),
    ).toBeNull();
    expect(
      scoreVideoCandidate(
        {
          videoId: 'bad-other-song',
          title: 'Devara: Chuttamalle Full Video (No Fear Action Cut) | Anirudh Ravichander',
          channel: 'T-Series Telugu',
          durationSec: 196,
        },
        fearQuery,
      ),
    ).toBeNull();
    // Exact official "Fear Song" DOES pass
    expect(
      scoreVideoCandidate(
        {
          videoId: 'good-fear-song',
          title: 'Devara: Fear Song Full Video (Telugu) | NTR | Anirudh Ravichander',
          channel: 'T-Series Telugu',
          durationSec: 201,
        },
        fearQuery,
      ),
    ).not.toBeNull();

    // "King" must NOT match "Making"
    expect(
      scoreVideoCandidate(
        {
          videoId: 'bad-making',
          title: 'Pushpa Song Making | Devi Sri Prasad',
          channel: 'Aditya Music',
          durationSec: 200,
        },
        {
          trackVideoId: 'atv-king',
          title: 'King',
          artist: 'Devi Sri Prasad',
          album: 'Pushpa',
          durationSec: 200,
        },
      ),
    ).toBeNull();
  });

  it('rejects UGC counterparts, vertical Shorts, live streams, unplayable videos, auto-generated audio, short promos, and wrong release years', () => {
    const query: VideoDiscoveryQuery = {
      trackVideoId: 'atv-test',
      title: 'Naatu Naatu',
      artist: 'Rahul Sipligunj',
      album: 'RRR',
      language: 'telugu',
      durationSec: 214,
      releaseYear: 2022,
    };
    const base: VideoCandidate = {
      videoId: 'cand-1',
      title: 'Naatu Naatu Full Video Song (Telugu) | RRR',
      channel: 'Lahari Music | T-Series',
      durationSec: 216,
      playable: true,
      isLive: false,
      isWidescreen: true,
      publishYear: 2022,
    };

    expect(scoreVideoCandidate(base, query)).not.toBeNull();
    expect(scoreVideoCandidate({ ...base, musicVideoType: 'MUSIC_VIDEO_TYPE_UGC', isCounterpart: true }, query)).toBeNull();
    expect(scoreVideoCandidate({ ...base, isWidescreen: false }, query)).toBeNull();
    expect(scoreVideoCandidate({ ...base, isLive: true }, query)).toBeNull();
    expect(scoreVideoCandidate({ ...base, playable: false }, query)).toBeNull();
    expect(scoreVideoCandidate({ ...base, description: 'Provided to YouTube by T-Series\nAuto-generated by YouTube.' }, query)).toBeNull();
    expect(scoreVideoCandidate({ ...base, durationSec: 95 }, query)).toBeNull(); // short promo cut
    expect(scoreVideoCandidate({ ...base, publishYear: 2015 }, query)).toBeNull(); // uploaded 7 years before 2022 release
  });

  it('enriches missing album/artists via inspectTrack and verifies real channel/description via inspectVideo', async () => {
    // Simulates a song played from Home where `album` is initially null AND search snippet omitted channel
    const provider: VideoDiscoveryProvider = {
      inspectTrack: vi.fn().mockResolvedValue({
        canonical: {
          title: 'Oo Antava Oo Oo Antava',
          artist: 'Indravathi Chauhan, Devi Sri Prasad',
          album: 'Pushpa: The Rise (Telugu)',
          durationSec: 223,
        },
        counterpart: null,
      }),
      searchVideos: vi.fn().mockResolvedValue([
        {
          videoId: 'random-unofficial',
          title: 'Oo Antava Oo Oo Antava Full Video Song (Telugu) | Pushpa',
          channel: '', // search snippet missing channel
          durationSec: 226,
        },
        {
          videoId: 'u_wB6byrl5k',
          title: 'Oo Antava Oo Oo Antava Full Video Song (Telugu) | Pushpa',
          channel: '', // search snippet missing channel; inspectVideo reveals true Aditya Music channel
          durationSec: 226,
        },
      ]),
      inspectVideo: vi.fn().mockImplementation(async (id: string) => {
        if (id === 'random-unofficial') {
          return {
            videoId: id,
            title: 'Oo Antava Oo Oo Antava Full Video Song (Telugu) | Pushpa',
            channel: 'Random Movie Hub',
            durationSec: 226,
            playable: true,
            isWidescreen: true,
            isLive: false,
          };
        }
        return {
          videoId: id,
          title: 'Oo Antava Oo Oo Antava Full Video Song (Telugu) | Pushpa | Allu Arjun, Samantha | DSP',
          channel: 'Aditya Music',
          channelId: 'UCNApqoVYJbYSrni4YsbXzyQ',
          durationSec: 226,
          description: 'Watch Oo Antava from Pushpa: The Rise, music by Devi Sri Prasad.',
          playable: true,
          isWidescreen: true,
          isLive: false,
        };
      }),
    };

    const service = new MusicVideoDiscoveryService(provider);
    const result = await service.discover({
      trackVideoId: 'atv-home-oo',
      title: 'Oo Antava Oo Oo Antava',
      artist: 'Indravathi Chauhan',
      album: null, // missing on Home card!
      language: 'telugu',
    });

    expect(result?.videoId).toBe('u_wB6byrl5k');
    expect(result?.channel).toBe('Aditya Music');
    expect(result?.source).toBe('official-label');
  });

  it('purges legacy v1 cache, caches verified v2 hits, prevents conflicting duplicate mappings, and supports forceRefresh retry', async () => {
    localStorage.setItem('hellomusic:mv-discovery:v1', JSON.stringify({ stale: { video: { videoId: 'bad-old' }, at: Date.now() } }));

    let allowHits = false;
    const provider: VideoDiscoveryProvider = {
      inspectTrack: vi.fn().mockResolvedValue(null),
      searchVideos: vi.fn().mockImplementation(async () => {
        if (!allowHits) return [];
        return [
          {
            videoId: '4NRXx6U8ABQ',
            title: 'The Weeknd - Blinding Lights (Official Video)',
            channel: 'TheWeekndVEVO',
            durationSec: 263,
          },
        ];
      }),
    };

    const query: VideoDiscoveryQuery = {
      trackVideoId: 'atv-bl-retry',
      title: 'Blinding Lights',
      artist: 'The Weeknd',
      album: 'After Hours',
      durationSec: 200,
    };

    const service = new MusicVideoDiscoveryService(provider);

    // First attempt exhausts primary + multi-channel fallback queries, returns null & clears legacy v1 cache
    expect(await service.discover(query)).toBeNull();
    expect(localStorage.getItem('hellomusic:mv-discovery:v1')).toBeNull();
    const callsAfterFirstRun = (provider.searchVideos as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(callsAfterFirstRun).toBeGreaterThanOrEqual(3);

    // Cached miss stays null without re-calling provider
    expect(await service.discover(query)).toBeNull();
    expect(provider.searchVideos).toHaveBeenCalledTimes(callsAfterFirstRun);

    // Manual Retry (forceRefresh: true) invalidates miss cache and discovers official video
    allowHits = true;
    const retried = await service.discover(query, { forceRefresh: true });
    expect(retried?.videoId).toBe('4NRXx6U8ABQ');
  });

  it('builds prioritized queries starting with [Song Name] Video Song and refining with album, artist, language, year, and ISRC', () => {
    const queries = buildVideoSearchQueries({
      trackVideoId: 'atv-1',
      title: 'Naatu Naatu (From "RRR")',
      artist: 'Rahul Sipligunj, Kaala Bhairava',
      album: 'RRR (Original Motion Picture Soundtrack)',
      language: 'telugu',
      releaseYear: 2022,
      isrc: 'INL122100452',
    });

    expect(queries[0]).toBe('Naatu Naatu Video Song');
    expect(queries[1]).toBe('Naatu Naatu RRR telugu Video Song');
    expect(queries[2]).toBe('Naatu Naatu Rahul Sipligunj RRR telugu 2022 official music video');
    expect(queries[3]).toBe('INL122100452 official music video');
  });

  it('selects the FIRST verified official full music video in YouTube relevance order, skipping leading lyric/fan uploads and saving query + channel verification', async () => {
    const searchVideos = vi.fn().mockResolvedValue([
      {
        videoId: 'lyric-first',
        title: 'Inkem Inkem Lyrical Video | Geetha Govindam',
        channel: 'Aditya Music',
        durationSec: 266,
      },
      {
        videoId: 'fan-second',
        title: 'Inkem Inkem Video Song Cover',
        channel: 'Random Fan Channel',
        durationSec: 260,
      },
      {
        videoId: 'official-third',
        title: 'Inkem Inkem Full Video Song | Geetha Govindam | Vijay Deverakonda | Sid Sriram',
        channel: 'Aditya Music',
        durationSec: 268,
      },
      {
        videoId: 'official-fourth',
        title: 'Inkem Inkem Official Video Song 4K | Geetha Govindam | Sid Sriram',
        channel: 'Aditya Music',
        durationSec: 268,
      },
    ]);

    const service = new MusicVideoDiscoveryService({ searchVideos });
    service.clearCache();

    const result = await service.discover({
      trackVideoId: 'atv-inkem',
      title: 'Inkem Inkem',
      artist: 'Sid Sriram, Gopi Sundar',
      album: 'Geetha Govindam',
      language: 'Telugu',
      durationSec: 266,
    });

    // Primary query MUST be `[Song Name] Video Song` and stops immediately on first verified official MV
    expect(searchVideos).toHaveBeenCalledTimes(1);
    expect(searchVideos).toHaveBeenCalledWith('Inkem Inkem Video Song');
    expect(result?.videoId).toBe('official-third');
    expect(result?.searchQuery).toBe('Inkem Inkem Video Song');
    expect(result?.channelVerified).toBe(true);
  });

  it('sets unavailable message and allows retry via videoDeck.followVideo without interrupting audio', async () => {
    let available = false;
    const discoverSpy = vi.spyOn(musicVideoDiscoveryService, 'discover').mockImplementation(async () => {
      if (!available) return null;
      return {
        videoId: 'OsU0CGZoV8E',
        url: 'https://www.youtube.com/watch?v=OsU0CGZoV8E',
        title: 'Naatu Naatu Full Video Song (Telugu) | RRR',
        channel: 'Lahari Music | T-Series',
        source: 'official-label',
        confidence: 100,
        durationSec: 217,
        verifiedAt: Date.now(),
      };
    });

    const fakeEngine = {
      availableVideo: vi.fn().mockReturnValue(null),
      videoStreamForId: vi.fn().mockResolvedValue(null),
      invalidateVideoCache: vi.fn(),
    } as unknown as YouTubeEngine;
    const audio = document.createElement('audio');

    followVideo(fakeEngine, audio, {
      videoId: 'atv-naatu-telugu',
      title: 'Naatu Naatu',
      artist: 'Rahul Sipligunj, Kaala Bhairava',
      album: 'RRR',
      durationSec: 214,
      language: 'telugu',
    });

    await vi.waitFor(() => {
      expect(useVideo.getState().discoveryStatus).toBe('unavailable');
    });

    // No random video played; stays in artwork mode with exact unavailable message
    expect(useVideo.getState().availableVideoId).toBeNull();
    expect(useVideo.getState().mediaVideoId).toBeNull();
    expect(useVideo.getState().mode).toBe('artwork');
    expect(useVideo.getState().error).toBe(UNAVAILABLE_VIDEO_MESSAGE);

    // User clicks Retry -> re-runs discovery with forceRefresh and succeeds while STAYING in album artwork mode
    available = true;
    retryVideoDiscovery();

    await vi.waitFor(() => {
      expect(useVideo.getState().discoveryStatus).toBe('available');
    });

    expect(discoverSpy).toHaveBeenLastCalledWith(expect.any(Object), { forceRefresh: true });
    expect(useVideo.getState().availableVideoId).toBe('atv-naatu-telugu');
    expect(useVideo.getState().mediaVideoId).toBe('OsU0CGZoV8E');
    expect(useVideo.getState().mode).toBe('artwork');
    expect(useVideo.getState().error).toBeNull();
    expect(getVideoElement().muted).toBe(true);

    setVideoMode('video');
    expect(useVideo.getState().mode).toBe('video');

    stopVideo();
    discoverSpy.mockRestore();
  });

  it('explicitly classifies lyric videos, audio-only, visualizers, slideshows, covers, remixes, live, and fan edits separately from official MVs', () => {
    expect(
      classifyVideoType({ title: 'Devara - Fear Song (Official Lyric Video)', channel: 'T-Series' }, 'Fear Song'),
    ).toBe('lyric-video');
    expect(
      classifyVideoType({ title: 'Fear Song | Devara', channel: 'T-Series', description: 'Presenting the Official Lyrical Video of Fear Song' }, 'Fear Song'),
    ).toBe('lyric-video');
    expect(
      classifyVideoType({ title: 'Kesariya (Full Audio) | Brahmastra', channel: 'Sony Music India' }, 'Kesariya'),
    ).toBe('audio-only');
    expect(
      classifyVideoType({ title: 'Blinding Lights (Official Visualizer)', channel: 'The Weeknd' }, 'Blinding Lights'),
    ).toBe('visualizer');
    expect(
      classifyVideoType({ title: 'Taras Slideshow Photo Video', channel: 'Maddock Films' }, 'Taras'),
    ).toBe('slideshow');
    expect(
      classifyVideoType({ title: 'Tum Hi Ho (Live in Concert)', channel: 'T-Series' }, 'Tum Hi Ho'),
    ).toBe('live-performance');
    expect(
      classifyVideoType({ title: 'Naatu Naatu Acoustic Cover', channel: 'Indie Music' }, 'Naatu Naatu'),
    ).toBe('cover');
    expect(
      classifyVideoType({ title: 'Naatu Naatu DJ Remix', channel: 'T-Series' }, 'Naatu Naatu'),
    ).toBe('remix');
    expect(
      classifyVideoType({ title: 'Naatu Naatu Fan Edit', channel: 'Cinema Edits' }, 'Naatu Naatu'),
    ).toBe('fan-made');
    expect(
      classifyVideoType({ title: 'Taras - Full Video Song | Munjya | Sachin-Jigar, Jasmine Sandlas', channel: 'Zee Music Company' }, 'Taras'),
    ).toBe('official-music-video');
  });

  it('rejects an embedded widescreen lyric video or visualizer on the playing track and discovers the real official MV instead', async () => {
    const embeddedLyric = verifyEmbeddedMusicVideo(
      {
        videoId: 'lyric-embedded-1',
        aspect: 16 / 9,
        heights: [1080, 720],
        title: 'Fear Song (Lyrical Video) | Devara | NTR | Anirudh',
        channel: 'T-Series Telugu',
      },
      {
        trackVideoId: 'lyric-embedded-1',
        title: 'Fear Song',
        artist: 'Anirudh Ravichander',
        composer: 'Anirudh Ravichander',
        album: 'Devara',
        language: 'telugu',
      },
    );
    expect(embeddedLyric).toBeNull();

    const discoverSpy = vi.spyOn(musicVideoDiscoveryService, 'discover').mockResolvedValueOnce({
      trackId: 'lyric-embedded-1',
      songTitle: 'Fear Song',
      artist: 'Anirudh Ravichander',
      composer: 'Anirudh Ravichander',
      album: 'Devara',
      language: 'telugu',
      videoId: 'official-fear-mv',
      url: 'https://www.youtube.com/watch?v=official-fear-mv',
      sourceReference: 'https://www.youtube.com/watch?v=official-fear-mv',
      title: 'Fear Song Full Video Song | Devara | NTR | Anirudh Ravichander',
      channel: 'T-Series Telugu',
      videoType: 'official-music-video',
      verificationStatus: 'verified',
      source: 'official-label',
      confidence: 98,
      durationSec: 196,
      verifiedAt: Date.now(),
    });

    const fakeEngine = {
      availableVideo: vi.fn().mockReturnValue({
        videoId: 'lyric-embedded-1',
        aspect: 16 / 9,
        heights: [1080, 720],
        maxFps: 30,
        title: 'Fear Song (Lyrical Video) | Devara | NTR | Anirudh',
        channel: 'T-Series Telugu',
      }),
      videoStreamForId: vi.fn().mockResolvedValue(null),
      invalidateVideoCache: vi.fn(),
    } as unknown as YouTubeEngine;
    const audio = document.createElement('audio');

    followVideo(fakeEngine, audio, {
      videoId: 'lyric-embedded-1',
      title: 'Fear Song',
      artist: 'Anirudh Ravichander',
      composer: 'Anirudh Ravichander',
      album: 'Devara',
      durationSec: 195,
      language: 'telugu',
    });

    await vi.waitFor(() => {
      expect(useVideo.getState().discoveryStatus).toBe('available');
    });

    // Must exclude the embedded lyric video and bind the genuine official MV
    expect(discoverSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        trackVideoId: 'lyric-embedded-1',
        excludeVideoIds: ['lyric-embedded-1'],
      }),
      { forceRefresh: false },
    );
    expect(useVideo.getState().mediaVideoId).toBe('official-fear-mv');
    expect(useVideo.getState().videoSource).toBe('official-label');

    stopVideo();
    discoverSpy.mockRestore();
  });

  it('stores full Verified Video Database metadata and supports lookup by Track ID or ISRC across multiple languages', async () => {
    const provider: VideoDiscoveryProvider = {
      searchVideos: vi.fn().mockResolvedValue([
        {
          videoId: 'lyric-taras',
          title: 'Taras (Official Lyric Video) | Munjya | Sachin-Jigar, Jasmine Sandlas',
          channel: 'Zee Music Company',
          durationSec: 188,
        },
        {
          videoId: 'mv-taras-official',
          title: 'Taras - Official Video | Munjya | Sachin-Jigar, Jasmine Sandlas, Amitabh Bhattacharya',
          channel: 'Zee Music Company',
          durationSec: 192,
        },
      ]),
      inspectVideo: vi.fn().mockResolvedValue({
        videoId: 'mv-taras-official',
        title: 'Taras - Official Video | Munjya | Sachin-Jigar, Jasmine Sandlas, Amitabh Bhattacharya',
        channel: 'Zee Music Company',
        channelId: 'UCFFbwnve3yF62-tVXkTyHqg',
        durationSec: 192,
        description: 'Presenting the official music video of Taras from Munjya. Music by Sachin-Jigar.',
        publishYear: 2024,
        isLive: false,
        playable: true,
        isWidescreen: true,
      }),
    };

    const service = new MusicVideoDiscoveryService(provider);
    service.clearCache();

    const verified = await service.discover({
      trackVideoId: 'atv-taras-munjya',
      isrc: 'INZ031415678',
      title: 'Taras (From "Munjya")',
      artist: 'Jasmine Sandlas',
      composer: 'Sachin-Jigar',
      album: 'Munjya',
      language: 'hindi',
      durationSec: 189,
      releaseYear: 2024,
    });

    expect(verified).not.toBeNull();
    expect(verified?.videoId).toBe('mv-taras-official');
    expect(verified?.trackId).toBe('atv-taras-munjya');
    expect(verified?.isrc).toBe('INZ031415678');
    expect(verified?.composer).toBe('Sachin-Jigar');
    expect(verified?.album).toBe('Munjya');
    expect(verified?.language).toBe('hindi');
    expect(verified?.videoType).toBe('official-music-video');
    expect(verified?.verificationStatus).toBe('verified');
    expect(verified?.sourceReference).toBe('https://www.youtube.com/watch?v=mv-taras-official');

    // Reusable verified database lookups by Track ID and ISRC
    expect(service.getVerifiedRecord('atv-taras-munjya')?.videoId).toBe('mv-taras-official');
    expect(service.getVerifiedRecord('other-id', 'INZ031415678')?.videoId).toBe('mv-taras-official');
    expect(UNAVAILABLE_VIDEO_MESSAGE).toBe('Official video song unavailable.');
  });

  it('rejects Aditya Music lyrical/static-artwork upload for Inkem Inkem and automatically falls back to Volga Music Box full official video song', async () => {
    const queried: string[] = [];
    const provider: VideoDiscoveryProvider = {
      searchVideos: vi.fn().mockImplementation(async (q: string) => {
        queried.push(q);
        // Primary search returns only Aditya Music's lyrical upload + auto-generated static album art track
        if (!q.includes('Volga Music Box')) {
          return [
            {
              videoId: 'aditya-lyrical-inkem',
              title: 'Inkem Inkem Inkem Kaavaale Full Lyrical Video | Geetha Govindam | Vijay Deverakonda',
              channel: 'Aditya Music',
              durationSec: 266,
            },
            {
              videoId: 'aditya-static-art-inkem',
              title: 'Inkem Inkem Inkem Kaavaale | Geetha Govindam',
              channel: 'Aditya Music',
              description: 'Provided to YouTube by Aditya Music. Auto-generated by YouTube.',
              durationSec: 267,
            },
          ];
        }
        // Fallback channel search on Volga Music Box returns the real official full video song
        return [
          {
            videoId: 'volga-full-mv-inkem',
            title: 'Inkem Inkem Inkem Kaavaale Full Video Song | Geetha Govindam | Vijay Deverakonda, Rashmika | Sid Sriram',
            channel: 'Volga Music Box',
            channelId: 'UCVolgaMusicBoxOfficial',
            durationSec: 270,
          },
        ];
      }),
      inspectVideo: vi.fn().mockImplementation(async (id: string) => {
        if (id === 'volga-full-mv-inkem') {
          return {
            videoId: 'volga-full-mv-inkem',
            title: 'Inkem Inkem Inkem Kaavaale Full Video Song | Geetha Govindam | Vijay Deverakonda, Rashmika | Sid Sriram',
            channel: 'Volga Music Box',
            channelId: 'UCVolgaMusicBoxOfficial',
            durationSec: 270,
            description: 'Watch Inkem Inkem Inkem Kaavaale Full Video Song from Geetha Govindam. Sung by Sid Sriram, Music by Gopi Sundar.',
            publishYear: 2018,
            isLive: false,
            playable: true,
            isWidescreen: true,
          };
        }
        return null;
      }),
    };

    const service = new MusicVideoDiscoveryService(provider);
    service.clearCache();

    const verified = await service.discover({
      trackVideoId: 'atv-inkem-inkem',
      title: 'Inkem Inkem Inkem Kaavaale',
      artist: 'Sid Sriram',
      composer: 'Gopi Sundar',
      album: 'Geetha Govindam',
      language: 'telugu',
      durationSec: 267,
      releaseYear: 2018,
    });

    // Primary query MUST start with `[Song Name] Video Song`
    expect(queried[0]).toBe('Inkem Inkem Inkem Kaavaale Video Song');
    // Must continue past Aditya Music's rejected lyrical/static-art results to Volga Music Box
    expect(queried.some((q) => q.includes('Volga Music Box'))).toBe(true);
    expect(verified).not.toBeNull();
    expect(verified?.videoId).toBe('volga-full-mv-inkem');
    expect(verified?.channel).toBe('Volga Music Box');
    expect(verified?.channelUrl).toBe('https://www.youtube.com/channel/UCVolgaMusicBoxOfficial');
    expect(verified?.videoType).toBe('official-music-video');
    expect(verified?.verificationStatus).toBe('verified');
    expect(verified?.searchQuery).toContain('Volga Music Box');
  });
});
