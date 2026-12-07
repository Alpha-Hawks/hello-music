import type { CategoryGroup, MusicItem, Shelf, Suggestions, Track } from './types';

/**
 * Excludes Christianity / Gospel / Worship tracks, playlists, categories, and shelves
 * from direct app suggestions (Home, Language Discovery, Explore/New, Moods & Genres,
 * AutoPlay/Radio, and unprompted search suggestions) while avoiding false positives
 * on secular music (e.g. "Take Me to Church", "Christian Nodal", "Christina Aguilera").
 */

const CHRISTIAN_TEXT_PATTERNS: readonly RegExp[] = [
  // Explicit Christianity / Gospel / Worship terms
  /\bchristianity\b/i,
  /\bchristian\s+(?:song|songs|music|worship|praise|gospel|devotional|hymn|hymns|hits|mix|playlist|album|choir|band|rock|pop|rap|contemporary|melody|melodies|telugu|hindi|tamil|malayalam|kannada|punjabi|bengali|marathi|english)\b/i,
  /\b(?:telugu|hindi|tamil|malayalam|kannada|punjabi|bengali|marathi|english|new|latest|best|top|superhit|hit|contemporary|modern|indian)\s+christian\b/i,
  /\bgospel\b/i,
  /\bworship\b/i,
  /\bpraise\s*(?:&|and)\s*worship\b/i,
  /\bpraise\s+the\s+lord\b/i,
  /\bjesus\b/i,
  /\bchrist\b/i,
  /\bmessiah\b/i,
  /\bhosanna\b/i,
  /\bhallelujah\b/i,
  /\balleluia\b/i,
  /\bhalleluiah\b/i,
  /\byahweh\b/i,
  /\bjehovah\b/i,
  /\bholy\s+spirit\b/i,
  /\bcalvary\b/i,
  /\bgolgotha\b/i,
  /\bhymn(?:s)?\b/i,
  /\bpsalm(?:s)?\b/i,
  /\bbible\s+(?:song|songs|verse|verses|story|stories)\b/i,
  /\bsunday\s+(?:worship|school|service|church)\b/i,
  /\bchurch\s+(?:song|songs|worship|music|choir|hymn|hymns|praise)\b/i,
  /\bministr(?:y|ies)\b/i,
  /\bccm\b/i,

  // Indian regional Christian song & ministry markers (Telugu, Tamil, Malayalam, Hindi, Kannada, Marathi, Punjabi, Bengali)
  /\byesayya(?:a)?\b/i,
  /\byesaiah\b/i,
  /\byesu\b/i,
  /\byeshu\b/i,
  /\byeshua\b/i,
  /\byesappa\b/i,
  /\byesuve\b/i,
  /\byesuvin\b/i,
  /\biyesu\b/i,
  /\beesho\b/i,
  /\bkristhu\b/i,
  /\bkristu\b/i,
  /\bkreesthu\b/i,
  /\bmasihi\b/i,
  /\bmasih\s+(?:geet|song|songs|bhajan)\b/i,
  /\bprabhu\s+yeshu\b/i,
  /\bkhuda\s+yeshu\b/i,
  /\bsiluva(?:lo)?\b/i,
  /\bparishuddhatma\b/i,
  /\bstotra\s+geethalu\b/i,
  /\bstuthi\s+aradhana\b/i,
  /\bcalvary\s+temple\b/i,
  /\bhosanna\s+ministries\b/i,

  // Well-known Christian / Gospel / Worship artists & collectives
  /\bhillsong\b/i,
  /\belevation\s+worship\b/i,
  /\bbethel\s+music\b/i,
  /\bmaverick\s+city\b/i,
  /\bcasting\s+crowns\b/i,
  /\bchris\s+tomlin\b/i,
  /\blauren\s+daigle\b/i,
  /\bphil\s+wickham\b/i,
  /\bbrandon\s+lake\b/i,
  /\bplanetshakers\b/i,
  /\bjesus\s+culture\b/i,
  /\bkari\s+jobe\b/i,
  /\bmatt\s+redman\b/i,
  /\bdon\s+moen\b/i,
  /\bsinach\b/i,
  /\bkirk\s+franklin\b/i,
  /\bcece\s+winans\b/i,
  /\btasha\s+cobbs\b/i,
  /\bmercyme\b/i,
  /\btobymac\b/i,
  /\bjeremy\s+camp\b/i,
  /\bcory\s+asbury\b/i,
  /\bnathaniel\s+bassey\b/i,
  /\bdunsin\s+oyekan\b/i,
  /\bmaranatha\s+music\b/i,
  /\bintegrity\s+music\b/i,
  /\bsheldon\s+bangera\b/i,
  /\bamit\s+kamble\b/i,
  /\bjohn\s+jebaraj\b/i,
  /\bfr\.?\s*berchmans\b/i,
  /\bgersson\s+edinbaro\b/i,
  /\braj\s+prakash\s+paul\b/i,
  /\bjoshua\s+shaik\b/i,
  /\bdr\.?\s*p\.?\s*satish\s+kumar\b/i,
  /\bankur\s+narula\b/i,

  // Native Indic scripts (Telugu, Tamil, Malayalam, Devanagari Hindi/Marathi, Kannada, Bengali, Gurmukhi Punjabi)
  /యేసయ్య|యేసు|క్రీస్తు|క్రైస్తవ|హోసన్నా|పరిశుద్ధాత్మ|సిలువ|స్తుతి\s*ఆరాధన/,
  /இயேசு|கிறிஸ்து|கிறிஸ்தவ|ஓசன்னா/,
  /യേശു|ഈശോ|ക്രിസ്തു|ക്രിസ്തീയ/,
  /यीशु|येशु|येशू|मसीह|मसीही|ईसाई|ख्रिस्त/,
  /ಯೇಸು|ಕ್ರಿಸ್ತ|ಕ್ರೈಸ್ತ/,
  /যীশু|খ্রীষ্ট|খ্রিস্ট|খ্রিস্টান/,
  /ਯਿਸੂ|ਮਸੀਹ|ਈਸਾਈ/,
];

/** Category / shelf / mix headings also exclude standalone "Christian" genre headings (e.g. "Christian & Gospel"). */
const CHRISTIAN_CATEGORY_PATTERN = /\bchristian(?:ity)?\b/i;

export function isExcludedChristianText(text: string | null | undefined): boolean {
  if (!text || !text.trim()) return false;
  return CHRISTIAN_TEXT_PATTERNS.some((rx) => rx.test(text));
}

export function isExcludedChristianCategory(title: string | null | undefined): boolean {
  if (!title || !title.trim()) return false;
  return CHRISTIAN_CATEGORY_PATTERN.test(title) || isExcludedChristianText(title);
}

export function isExcludedChristianTrack(track: Pick<Track, 'title' | 'artists' | 'album'>): boolean {
  const fields = [
    track.title,
    ...track.artists.map((a) => a.name),
    track.album?.name ?? '',
  ];
  return fields.some((value) => isExcludedChristianText(value));
}

export function isExcludedChristianItem(
  item: Pick<MusicItem, 'title' | 'subtitle' | 'artists' | 'album'>,
): boolean {
  const fields = [
    item.title,
    item.subtitle,
    ...item.artists.map((a) => a.name),
    item.album?.name ?? '',
  ];
  return fields.some((value) => isExcludedChristianText(value));
}

export function filterSuggestedTracks<T extends Pick<Track, 'title' | 'artists' | 'album'>>(
  tracks: readonly T[],
): T[] {
  return tracks.filter((t) => !isExcludedChristianTrack(t));
}

export function filterSuggestedShelves(shelves: readonly Shelf[]): Shelf[] {
  const out: Shelf[] = [];
  for (const shelf of shelves) {
    if (isExcludedChristianCategory(shelf.title) || isExcludedChristianCategory(shelf.strapline)) {
      continue;
    }
    const items = shelf.items.filter((item) => !isExcludedChristianItem(item));
    if (items.length > 0) {
      out.push(items.length === shelf.items.length ? shelf : { ...shelf, items });
    }
  }
  return out;
}

export function filterSuggestedCategories(groups: readonly CategoryGroup[]): CategoryGroup[] {
  const out: CategoryGroup[] = [];
  for (const group of groups) {
    if (isExcludedChristianCategory(group.title)) continue;
    const categories = group.categories.filter((cat) => !isExcludedChristianCategory(cat.title));
    if (categories.length > 0) {
      out.push(categories.length === group.categories.length ? group : { ...group, categories });
    }
  }
  return out;
}

/**
 * Filters Christian/Gospel autocomplete completions and suggested media items unless
 * the user's own search input explicitly asks for them.
 */
export function filterSearchSuggestions(input: string, suggestions: Suggestions): Suggestions {
  if (isExcludedChristianCategory(input)) return suggestions;
  return {
    queries: suggestions.queries.filter((q) => !isExcludedChristianCategory(q.text)),
    items: suggestions.items.filter((item) => !isExcludedChristianItem(item)),
  };
}
