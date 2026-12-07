import { create } from 'zustand';

/** The appearance the user picked: follow the OS, or force one. */
export type ThemeMode = 'system' | 'light' | 'dark';

/**
 * Read by the inline script in index.html as well, which sets data-theme
 * before first paint so a forced theme never flashes the system one.
 */
const KEY = 'hellomusic:theme';

const system = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;

function stored(): ThemeMode {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : 'system';
}

/** Writes the resolved theme to <html data-theme> (tokens.css keys off it) and the browser chrome colour. */
function apply(mode: ThemeMode) {
  const dark = mode === 'dark' || (mode === 'system' && !!system?.matches);
  const root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1f1f1f' : '#ffffff');
}

interface ThemeState {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
}

export const useTheme = create<ThemeState>()((set) => ({
  mode: stored(),
  setMode: (mode) => {
    if (mode === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, mode);
    apply(mode);
    set({ mode });
  },
}));

apply(useTheme.getState().mode);
// While following the OS, track it live.
system?.addEventListener('change', () => apply(useTheme.getState().mode));
