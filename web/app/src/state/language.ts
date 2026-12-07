import { create } from 'zustand';

export type LanguageId =
  | 'all'
  | 'telugu'
  | 'hindi'
  | 'english'
  | 'tamil'
  | 'malayalam'
  | 'kannada'
  | 'punjabi'
  | 'bengali';

export interface LanguageOption {
  id: LanguageId;
  label: string;
  nativeLabel: string;
  subtitle: string;
  /** Subtle RGB accent used at low opacity for restrained Liquid Glass illumination. */
  accentRgb: string;
  queries: {
    madeForYou: string;
    trending: string;
    popular: string;
    discover: string;
  };
}

export const LANGUAGE_OPTIONS: readonly LanguageOption[] = [
  {
    id: 'all',
    label: 'All Languages',
    nativeLabel: 'Global',
    subtitle: 'Mixed discovery',
    accentRgb: '142 142 152',
    queries: {
      madeForYou: 'top hit songs latest',
      trending: 'trending songs 2026',
      popular: 'most popular songs right now',
      discover: 'new indie pop songs',
    },
  },
  {
    id: 'telugu',
    label: 'Telugu',
    nativeLabel: 'తెలుగు',
    subtitle: 'Tollywood & Indie',
    accentRgb: '214 96 64',
    queries: {
      madeForYou: 'best telugu hit songs latest',
      trending: 'trending telugu songs 2026',
      popular: 'popular telugu movie songs',
      discover: 'telugu melody independent songs',
    },
  },
  {
    id: 'hindi',
    label: 'Hindi',
    nativeLabel: 'हिन्दी',
    subtitle: 'Bollywood & Indie',
    accentRgb: '210 72 108',
    queries: {
      madeForYou: 'best hindi bollywood songs latest',
      trending: 'trending hindi songs 2026',
      popular: 'popular bollywood hit songs',
      discover: 'hindi indie soulful songs',
    },
  },
  {
    id: 'english',
    label: 'English',
    nativeLabel: 'English',
    subtitle: 'Pop, Indie & Hits',
    accentRgb: '68 134 228',
    queries: {
      madeForYou: 'best english pop songs latest',
      trending: 'trending english songs 2026',
      popular: 'popular english hit songs right now',
      discover: 'english indie chill songs',
    },
  },
  {
    id: 'tamil',
    label: 'Tamil',
    nativeLabel: 'தமிழ்',
    subtitle: 'Kollywood & Indie',
    accentRgb: '198 118 52',
    queries: {
      madeForYou: 'best tamil hit songs latest',
      trending: 'trending tamil songs 2026',
      popular: 'popular tamil movie songs',
      discover: 'tamil melody independent songs',
    },
  },
  {
    id: 'malayalam',
    label: 'Malayalam',
    nativeLabel: 'മലയാളം',
    subtitle: 'Mollywood & Indie',
    accentRgb: '56 158 132',
    queries: {
      madeForYou: 'best malayalam hit songs latest',
      trending: 'trending malayalam songs 2026',
      popular: 'popular malayalam movie songs',
      discover: 'malayalam melody indie songs',
    },
  },
  {
    id: 'kannada',
    label: 'Kannada',
    nativeLabel: 'ಕನ್ನಡ',
    subtitle: 'Sandalwood & Indie',
    accentRgb: '196 146 56',
    queries: {
      madeForYou: 'best kannada hit songs latest',
      trending: 'trending kannada songs 2026',
      popular: 'popular kannada movie songs',
      discover: 'kannada melody indie songs',
    },
  },
  {
    id: 'punjabi',
    label: 'Punjabi',
    nativeLabel: 'ਪੰਜਾਬੀ',
    subtitle: 'Punjabi Pop & Beats',
    accentRgb: '148 92 214',
    queries: {
      madeForYou: 'best punjabi hit songs latest',
      trending: 'trending punjabi songs 2026',
      popular: 'popular punjabi songs right now',
      discover: 'punjabi chill indie songs',
    },
  },
  {
    id: 'bengali',
    label: 'Bengali',
    nativeLabel: 'বাংলা',
    subtitle: 'Bangla & Indie',
    accentRgb: '68 152 178',
    queries: {
      madeForYou: 'best bengali hit songs latest',
      trending: 'trending bengali songs 2026',
      popular: 'popular bengali movie songs',
      discover: 'bengali indie acoustic songs',
    },
  },
] as const;

const OPTION_MAP = new Map<LanguageId, LanguageOption>(LANGUAGE_OPTIONS.map((o) => [o.id, o]));

export function getLanguageOption(id: LanguageId): LanguageOption {
  return OPTION_MAP.get(id) ?? LANGUAGE_OPTIONS[0]!;
}

const STORAGE_KEY = 'hellomusic:home-languages:v1';

function loadStoredLanguages(): LanguageId[] {
  if (typeof localStorage === 'undefined') return ['all'];
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (!Array.isArray(raw)) return ['all'];
    const valid = raw.filter((v): v is LanguageId => typeof v === 'string' && OPTION_MAP.has(v as LanguageId));
    if (!valid.length || valid.includes('all')) return ['all'];
    return [...new Set(valid)];
  } catch {
    return ['all'];
  }
}

function saveStoredLanguages(selected: LanguageId[]) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(selected));
  } catch {
    // Storage unavailable
  }
}

interface LanguageState {
  /** Active listening language(s); `['all']` restores mixed-language discovery. */
  selected: LanguageId[];
  /** When enabled, clicking language cards toggles multiple languages simultaneously. */
  multiSelect: boolean;
  /** Selects a language (single-select switches immediately; multi-select toggles). */
  selectLanguage: (id: LanguageId, forceMulti?: boolean) => void;
  /** Switches multi-language selection mode on or off. */
  setMultiSelect: (enabled: boolean) => void;
  /** Restores All Languages mixed discovery. */
  resetToAll: () => void;
}

export const useLanguage = create<LanguageState>()((set, get) => ({
  selected: loadStoredLanguages(),
  multiSelect: false,

  selectLanguage: (id, forceMulti = false) => {
    if (id === 'all') {
      saveStoredLanguages(['all']);
      set({ selected: ['all'] });
      return;
    }

    const { selected, multiSelect } = get();
    const combine = multiSelect || forceMulti;

    if (!combine) {
      // Single-select mode: clicking a new language switches cleanly; clicking the only active one keeps it selected.
      const next: LanguageId[] = [id];
      saveStoredLanguages(next);
      set({ selected: next });
      return;
    }

    // Multi-select mode: add or remove the language; fall back to ['all'] if everything is deselected.
    const withoutAll = selected.filter((l) => l !== 'all');
    const exists = withoutAll.includes(id);
    const next: LanguageId[] = exists ? withoutAll.filter((l) => l !== id) : [...withoutAll, id];
    const resolved: LanguageId[] = next.length > 0 ? next : ['all'];
    saveStoredLanguages(resolved);
    set({ selected: resolved });
  },

  setMultiSelect: (enabled) => {
    set((state) => {
      if (!enabled && state.selected.length > 1) {
        const single: LanguageId[] = [state.selected[0]!];
        saveStoredLanguages(single);
        return { multiSelect: false, selected: single };
      }
      return { multiSelect: enabled };
    });
  },

  resetToAll: () => {
    saveStoredLanguages(['all']);
    set({ selected: ['all'] });
  },
}));

/** Human-readable label for the active language filter, e.g. "Telugu", "Telugu & Hindi", or null for All. */
export function formatSelectedLanguages(selected: readonly LanguageId[]): string | null {
  const specific = selected.filter((id) => id !== 'all');
  if (!specific.length) return null;
  const names = specific.map((id) => getLanguageOption(id).label);
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}
