// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FEATURED_COMPOSERS } from '@/data/composers';
import { classifyComposerCredit } from '@/data/music/composerDiscovery';
import type { Track } from '@/data/music/types';
import { extensionQueryKey } from '@/extension/useExtension';
import { useLanguage } from '@/state/language';
import { CinematicComposersShowcase } from './CinematicComposersShowcase';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockSearchSongs = vi.fn();

vi.mock('@/data/music/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/data/music/api')>();
  return {
    ...actual,
    searchSongs: (...args: unknown[]) => mockSearchSongs(...args),
  };
});

function makeTrack(overrides: Partial<Track> & { videoId: string; title: string }): Track {
  return {
    videoId: overrides.videoId,
    title: overrides.title,
    artists: overrides.artists ?? [],
    album: overrides.album ?? { id: 'alb-1', name: 'Test Movie (2024)' },
    durationSec: overrides.durationSec ?? 210,
    thumbnail: overrides.thumbnail ?? 'https://lh3.googleusercontent.com/composer-art=w544-h544-l90-rj',
    explicit: false,
    index: null,
    plays: null,
  };
}

describe('CinematicComposersShowcase — 8 Indian Music Composers Spotlight & Verified Discovery', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  beforeEach(() => {
    useLanguage.setState({ selected: ['telugu'], multiSelect: false });
    mockSearchSongs.mockReset();
    mockSearchSongs.mockImplementation(async (query: string) => {
      if (query.includes('Rahman')) {
        return [
          makeTrack({
            videoId: 'arr-1',
            title: 'Kun Faya Kun',
            artists: [
              { id: 'a1', name: 'A. R. Rahman' },
              { id: 'a2', name: 'Javed Ali' },
              { id: 'a3', name: 'Mohit Chauhan' },
            ],
            album: { id: 'rockstar', name: 'Rockstar (Hindi) 2011' },
          }),
          makeTrack({
            videoId: 'arr-bgm',
            title: 'Roja Background Score Theme',
            artists: [{ id: 'a1', name: 'A. R. Rahman' }],
            album: { id: 'roja', name: 'Roja Original Score' },
          }),
          makeTrack({
            videoId: 'arr-remix',
            title: 'Chaiyya Chaiyya Lo-Fi Remix',
            artists: [{ id: 'a1', name: 'A. R. Rahman' }],
            album: { id: 'rem', name: 'Lo-Fi Mix' },
          }),
          makeTrack({
            videoId: 'unrelated-1',
            title: 'Unrelated Song',
            artists: [{ id: 'x1', name: 'Some Other Composer' }],
          }),
        ];
      }
      return [
        makeTrack({
          videoId: 'ani-1',
          title: 'Hukum - Thalaivar Alappara',
          artists: [
            { id: 'c1', name: 'Anirudh Ravichander' },
            { id: 's1', name: 'Super Subu' },
          ],
          album: { id: 'jailer', name: 'Jailer (Tamil) 2023' },
        }),
      ];
    });

    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(extensionQueryKey, {
      info: { version: '0.4.4', capabilities: ['yt'] },
    });

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.clearAllMocks();
  });

  it('strictly verifies composer credits and distinguishes original compositions from background scores & arrangements', () => {
    const rahman = FEATURED_COMPOSERS.find((c) => c.id === 'ar-rahman')!;

    expect(
      classifyComposerCredit(
        makeTrack({
          videoId: 't1',
          title: 'Uyire',
          artists: [{ id: null, name: 'A. R. Rahman' }, { id: null, name: 'Hariharan' }],
        }),
        rahman,
      ),
    ).toBe('original-composition');

    expect(
      classifyComposerCredit(
        makeTrack({
          videoId: 't2',
          title: 'Bombay Theme BGM',
          artists: [{ id: null, name: 'A. R. Rahman' }],
        }),
        rahman,
      ),
    ).toBe('background-score');

    expect(
      classifyComposerCredit(
        makeTrack({
          videoId: 't3',
          title: 'Munbe Vaa Slowed Reverb Remix',
          artists: [{ id: null, name: 'A. R. Rahman' }],
        }),
        rahman,
      ),
    ).toBe('arrangement');

    expect(
      classifyComposerCredit(
        makeTrack({
          videoId: 't4',
          title: 'Naatu Naatu',
          artists: [{ id: null, name: 'M. M. Keeravani' }],
        }),
        rahman,
      ),
    ).toBe('unverified');
  });

  it('starts collapsed behind the full-width bar button, opens smoothly on click with all 8 composers (1 illuminated + 7 grayscale), switches spotlight without changing user language, and displays verified composer metadata in 5|5|5 table', async () => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <CinematicComposersShowcase />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    // Starts collapsed behind the full-width Music Composers bar button
    const barToggle = container.querySelector('[data-composer-bar-toggle]') as HTMLButtonElement;
    expect(barToggle).toBeTruthy();
    expect(barToggle.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelectorAll('[data-hero-composer]').length).toBe(0);

    // Click the bar button to animate and open the Music Composers showcase
    await act(async () => {
      barToggle.click();
    });
    expect(barToggle.getAttribute('aria-expanded')).toBe('true');

    // Wait for initial query
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    // All 8 featured Indian composers are rendered as transparent WebP cutouts
    const cutouts = container.querySelectorAll('[data-hero-composer]');
    expect(cutouts.length).toBe(8);
    const names = [...cutouts].map((el) => el.getAttribute('data-composer-name'));
    expect(names).toEqual(
      expect.arrayContaining([
        'Anirudh Ravichander',
        'A. R. Rahman',
        'Sai Abhyankkar',
        'Ilaiyaraaja',
        'Harris Jayaraj',
        'M. M. Keeravani',
        'S. Thaman',
        'G. V. Prakash Kumar',
      ]),
    );

    // Exactly 1 illuminated (Anirudh by default) and 7 dimmed grayscale
    expect(container.querySelectorAll('[data-hero-composer][data-composer-state="illuminated"]').length).toBe(1);
    expect(container.querySelectorAll('[data-hero-composer][data-composer-state="dimmed"]').length).toBe(7);

    // Click A. R. Rahman portrait -> transitions spotlight & updates discovery WITHOUT altering user language ('telugu')
    const rahmanBtn = container.querySelector('[data-hero-composer="ar-rahman"]') as HTMLButtonElement;
    expect(rahmanBtn).toBeTruthy();

    await act(async () => {
      rahmanBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    expect(rahmanBtn.getAttribute('data-composer-state')).toBe('illuminated');
    expect(container.querySelector('[data-hero-composer="anirudh-ravichander"]')?.getAttribute('data-composer-state')).toBe(
      'dimmed',
    );
    expect(container.querySelector('[data-active-composer-label]')?.textContent).toContain('A. R. Rahman');

    // User's selected language MUST remain untouched ('telugu')
    expect(useLanguage.getState().selected).toEqual(['telugu']);

    // Verified original composition shown in tabular 5|5|5 grid, unrelated & remix tracks excluded, background score separated into tab
    expect(container.querySelector('[data-composer-song-table]')).toBeTruthy();
    expect(container.querySelector('[data-composer-song-card="arr-1"]')).toBeTruthy();
    expect(container.querySelector('[data-composer-song-card="unrelated-1"]')).toBeNull();
    expect(container.querySelector('[data-composer-song-card="arr-remix"]')).toBeNull();
    expect(container.textContent).toContain('Kun Faya Kun');
    expect(container.textContent).toContain('Javed Ali, Mohit Chauhan');
    expect(container.textContent).toContain('Music: A. R. Rahman');
    expect(container.textContent).toContain('Background Scores (1)');
  });
});
