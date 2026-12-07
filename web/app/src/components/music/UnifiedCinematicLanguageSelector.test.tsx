// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UNIFIED_ACTORS } from '@/data/unifiedActors';
import type { Track } from '@/data/music/types';
import { useLanguage } from '@/state/language';
import HomePage from '@/pages/HomePage';
import { UnifiedCinematicLanguageSelector } from './UnifiedCinematicLanguageSelector';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const makeTrack = (id: string, title: string, artist: string): Track => ({
  videoId: id,
  title,
  artists: [{ name: artist, id: `UC_${id}` }],
  album: null,
  durationSec: 205,
  explicit: false,
  thumbnail: `https://lh3.googleusercontent.com/${id}=w226-h226-l90-rj`,
  index: null,
  plays: null,
});

vi.mock('@/data/music/api', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/data/music/api')>();
  return {
    ...orig,
    fetchHome: vi.fn(async () => ({ data: [], next: null })),
    searchSongs: vi.fn(async (q: string) => {
      const lower = q.toLowerCase();
      if (lower.includes('telugu')) return [makeTrack('te-1', 'Kurchi Madathapetti', 'Thaman S')];
      if (lower.includes('hindi') || lower.includes('bollywood')) return [makeTrack('hi-1', 'Chaleya', 'Arijit Singh')];
      if (lower.includes('tamil')) return [makeTrack('ta-1', 'Hukum', 'Anirudh Ravichander')];
      if (lower.includes('kannada')) return [makeTrack('kn-1', 'Salaam Rocky Bhai', 'Ravi Basrur')];
      return [makeTrack('g-1', 'Global Track', 'Artist')];
    }),
    fetchLibrary: vi.fn(async () => ({ data: { title: 'Recently Played', shelves: [], grid: [], tracks: [] }, next: null })),
  };
});

vi.mock('@/extension/useExtension', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/extension/useExtension')>();
  return {
    ...orig,
    useExtension: () => ({ state: 'present' as const, extension: { info: { capabilities: ['yt'] } } }),
  };
});

vi.mock('@/extension/useYtAuth', () => ({
  useYtAuth: () => ({ state: 'ready', auth: { signedIn: false } }),
  ytAuthSnapshot: () => ({ signedIn: false }),
}));

describe('UnifiedCinematicLanguageSelector — ONE Single 8-Actor Composition', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    useLanguage.setState({ selected: ['all'], multiSelect: false });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('renders all 8 representative actors simultaneously inside ONE continuous composition, starts all dark, illuminates ONLY the selected actor, and never replaces the composition when switching', async () => {
    const onClose = vi.fn();

    await act(async () => {
      root.render(<UnifiedCinematicLanguageSelector open onClose={onClose} />);
    });

    const composition = container.querySelector('[data-unified-composition]') as HTMLElement;
    expect(composition).not.toBeNull();

    // 1. All 8 actors appear together simultaneously inside the ONE shared composition
    const actorButtons = [...composition.querySelectorAll('[data-unified-actor]')] as HTMLButtonElement[];
    expect(actorButtons.length).toBe(8);

    // 2. Initially all 8 actors are dark silhouettes (`data-state="idle"`), zero illuminated
    expect(composition.querySelectorAll('[data-state="idle"]').length).toBe(8);
    expect(composition.querySelectorAll('[data-state="illuminated"]').length).toBe(0);

    // Capture exact DOM references to prove switching actors NEVER replaces the composition or actor elements
    const initialNodes = new Map(actorButtons.map((el) => [el.getAttribute('data-unified-actor')!, el]));

    const expectedMapping: [string, string, string][] = [
      ['telugu', 'Mahesh Babu', 'Telugu'],
      ['hindi', 'Shah Rukh Khan', 'Hindi'],
      ['tamil', 'Rajinikanth', 'Tamil'],
      ['malayalam', 'Mohanlal', 'Malayalam'],
      ['kannada', 'Yash', 'Kannada'],
      ['english', 'Tom Cruise', 'English'],
      ['punjabi', 'Diljit Dosanjh', 'Punjabi'],
      ['bengali', 'Prosenjit Chatterjee', 'Bengali'],
    ];

    for (const [langId, actorName, langLabel] of expectedMapping) {
      const target = composition.querySelector(`[data-unified-actor="${langId}"]`) as HTMLButtonElement;
      expect(target).not.toBeNull();
      expect(target.getAttribute('data-actor-name')).toBe(actorName);

      await act(async () => {
        target.click();
      });

      // Exactly ONE actor glows (`illuminated`), all 7 others remain darkened silhouettes (`dimmed`)
      const illuminated = composition.querySelectorAll('[data-state="illuminated"]');
      const dimmed = composition.querySelectorAll('[data-state="dimmed"]');
      expect(illuminated.length).toBe(1);
      expect(illuminated[0]).toBe(initialNodes.get(langId));
      expect(dimmed.length).toBe(7);

      // Exact same composition element & exact same 8 actor DOM nodes preserved in place
      expect(container.querySelector('[data-unified-composition]')).toBe(composition);
      for (const [id, origEl] of initialNodes.entries()) {
        expect(composition.querySelector(`[data-unified-actor="${id}"]`)).toBe(origEl);
      }

      // Clicking the actor automatically updates the active language, prominent title, and dynamic Listen CTA
      expect(useLanguage.getState().selected).toEqual([langId]);
      expect(container.querySelector('[data-unified-language-title]')?.textContent).toContain(langLabel);
      expect(container.querySelector('[data-unified-listen-cta]')?.textContent).toContain(`Listen to ${langLabel} Songs`);
    }

    // Verify every actor has a distinct local verified photo
    const uniqueImgs = new Set(UNIFIED_ACTORS.map((a) => a.imageUrl));
    expect(uniqueImgs.size).toBe(8);
  });

  it('opens from HomePage Explore Languages button and displays individual songs for the chosen actor language', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <HomePage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    // Does not open automatically on Home load
    expect(container.querySelector('[data-unified-cinematic-selector]')).toBeNull();

    // Open via Explore Languages
    await act(async () => {
      (container.querySelector('[data-explore-languages-btn]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-unified-cinematic-selector]')).not.toBeNull();

    // Click Mahesh Babu -> Telugu -> click Listen to Telugu Songs
    await act(async () => {
      (container.querySelector('[data-unified-actor="telugu"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container.querySelector('[data-unified-listen-cta]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(container.querySelector('[data-unified-cinematic-selector]')).toBeNull();
    expect(useLanguage.getState().selected).toEqual(['telugu']);
    expect(container.textContent).toContain('Kurchi Madathapetti');
  });
});
