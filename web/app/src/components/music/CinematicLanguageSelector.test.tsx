// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { actorDisplayUrl, actorSrcSet, CINEMATIC_LANGUAGES } from '@/data/languageActors';
import { useLanguage } from '@/state/language';
import { CinematicLanguageSelector } from './CinematicLanguageSelector';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('CinematicLanguageSelector & Authentic Actor Catalog', () => {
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

  it('defines unique authentic Wikimedia Commons actor portraits for all 8 languages with responsive srcSet', () => {
    expect(CINEMATIC_LANGUAGES.map((l) => l.id)).toEqual([
      'telugu',
      'hindi',
      'english',
      'tamil',
      'malayalam',
      'kannada',
      'punjabi',
      'bengali',
    ]);

    const seenUrls = new Set<string>();
    for (const lang of CINEMATIC_LANGUAGES) {
      expect(lang.actors.length).toBeGreaterThanOrEqual(4);
      for (const actor of lang.actors) {
        expect(actor.originalUrl).toMatch(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\//);
        expect(actor.width).toBeGreaterThan(500);
        expect(actor.height).toBeGreaterThan(500);
        expect(seenUrls.has(actor.originalUrl)).toBe(false);
        seenUrls.add(actor.originalUrl);
        expect(actorDisplayUrl(actor)).toContain('upload.wikimedia.org');
      }
    }

    // High-res 6K Leonardo DiCaprio generates responsive srcSet ending with full 6000w original
    const leo = CINEMATIC_LANGUAGES.find((l) => l.id === 'english')!.actors[0]!;
    expect(actorSrcSet(leo)).toContain('6000w');
  });

  it('illuminates only the selected language while fading all other 7 languages into darkness across every language', async () => {
    const onClose = vi.fn();

    await act(async () => {
      root.render(<CinematicLanguageSelector open onClose={onClose} />);
    });

    const expectedActors: Record<string, string[]> = {
      telugu: ['Prabhas', 'Allu Arjun', 'Ram Charan', 'Jr NTR', 'Mahesh Babu'],
      hindi: ['Shah Rukh Khan', 'Salman Khan', 'Aamir Khan', 'Hrithik Roshan', 'Ranbir Kapoor'],
      english: ['Leonardo DiCaprio', 'Tom Cruise', 'Robert Downey Jr.', 'Chris Hemsworth', 'Keanu Reeves'],
      tamil: ['Vijay', 'Ajith Kumar', 'Suriya', 'Rajinikanth', 'Dhanush'],
      malayalam: ['Mohanlal', 'Mammootty', 'Fahadh Faasil', 'Dulquer Salmaan'],
      kannada: ['Yash', 'Sudeep', 'Puneeth Rajkumar', 'Rishab Shetty'],
      punjabi: ['Diljit Dosanjh', 'Gippy Grewal', 'Ammy Virk', 'Harrdy Sandhu'],
      bengali: ['Prosenjit Chatterjee', 'Dev', 'Jeet', 'Jisshu Sengupta'],
    };

    for (const lang of CINEMATIC_LANGUAGES) {
      const btn = container.querySelector(`[data-cinematic-lang="${lang.id}"]`) as HTMLButtonElement;
      expect(btn).not.toBeNull();

      await act(async () => {
        btn.click();
      });

      // Exactly ONE language is illuminated (`data-selected="true"`), and all 7 others are darkened (`data-selected="false"`)
      const illuminated = container.querySelectorAll('[data-cinematic-lang][data-selected="true"]');
      const darkened = container.querySelectorAll('[data-cinematic-lang][data-selected="false"]');
      expect(illuminated.length).toBe(1);
      expect(illuminated[0]?.getAttribute('data-cinematic-lang')).toBe(lang.id);
      expect(darkened.length).toBe(CINEMATIC_LANGUAGES.length - 1);

      // Hero ensemble displays the exact actors for this language
      const hero = container.querySelector(`[data-hero-ensemble="${lang.id}"]`) as HTMLElement;
      expect(hero).not.toBeNull();
      const alts = [...hero.querySelectorAll('img')].map((img) => img.getAttribute('alt'));
      expect(alts).toEqual(expectedActors[lang.id]);

      // Dynamic CTA button matches the selected language
      const cta = container.querySelector('[data-listen-language-cta]') as HTMLButtonElement;
      expect(cta.textContent).toContain(`Listen to ${lang.label} Songs`);
    }

    // Pressing Escape closes cleanly
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('applies selected language and invokes onClose when Listen CTA is clicked', async () => {
    const onClose = vi.fn();

    await act(async () => {
      root.render(<CinematicLanguageSelector open onClose={onClose} />);
    });

    // Pick Tamil and click "Listen to Tamil Songs"
    await act(async () => {
      (container.querySelector('[data-cinematic-lang="tamil"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container.querySelector('[data-listen-language-cta]') as HTMLButtonElement).click();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(useLanguage.getState().selected).toEqual(['tamil']);
  });
});
