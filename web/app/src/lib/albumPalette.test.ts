// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearAlbumPaletteCache,
  DEFAULT_PALETTE,
  extractAlbumPalette,
  extractPaletteFromPixels,
  normalizeArtworkKey,
  type Rgb,
} from './albumPalette';

type Rgba = [number, number, number, number];

function makeBuffer(width: number, height: number, paint: (x: number, y: number) => Rgba): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = paint(x, y);
      const i = (y * width + x) * 4;
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
      buf[i + 3] = a;
    }
  }
  return buf;
}

function luminance([r, g, b]: Rgb): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

describe('extractPaletteFromPixels across 12 album artwork profiles', () => {
  it('1. extracts dark crimson & red for red-on-black cover (reference video style)', () => {
    const px = makeBuffer(48, 48, (x, y) =>
      x > 8 && x < 40 && y > 8 && y < 40 ? [185, 22, 26, 255] : [12, 6, 8, 255],
    );
    const p = extractPaletteFromPixels(px, 48, 48);
    expect(p.monochrome).toBe(false);
    expect(p.dominant[0]).toBeGreaterThan(p.dominant[1] * 2);
    expect(p.dominant[0]).toBeGreaterThan(p.dominant[2] * 2);
    expect(luminance(p.base)).toBeLessThan(0.13);
    expect(luminance(p.dominant)).toBeGreaterThanOrEqual(0.2);
    expect(p.dominant[0]).toBeGreaterThanOrEqual(200);
    expect(luminance(p.shadow)).toBeLessThan(0.1);
  });

  it('2. extracts midnight blue & cyan for blue/cyan artwork', () => {
    const px = makeBuffer(48, 48, (x) => (x < 32 ? [18, 65, 165, 255] : [15, 185, 225, 255]));
    const p = extractPaletteFromPixels(px, 48, 48);
    expect(p.monochrome).toBe(false);
    expect(p.dominant[2]).toBeGreaterThan(p.dominant[0]);
    expect(p.secondary[1] + p.accent[1]).toBeGreaterThan(p.secondary[0] + p.accent[0]);
  });

  it('3. extracts deep purple, violet & magenta', () => {
    const px = makeBuffer(48, 48, (x) => (x < 30 ? [108, 32, 168, 255] : [195, 38, 138, 255]));
    const p = extractPaletteFromPixels(px, 48, 48);
    expect(p.monochrome).toBe(false);
    expect(p.dominant[2]).toBeGreaterThan(p.dominant[1]);
    expect(p.dominant[0]).toBeGreaterThan(p.dominant[1]);
  });

  it('4. extracts emerald & dark green for green artwork', () => {
    const px = makeBuffer(48, 48, (x, y) => ((x + y) % 3 === 0 ? [16, 130, 72, 255] : [22, 175, 92, 255]));
    const p = extractPaletteFromPixels(px, 48, 48);
    expect(p.monochrome).toBe(false);
    expect(p.dominant[1]).toBeGreaterThan(p.dominant[0]);
    expect(p.dominant[1]).toBeGreaterThan(p.dominant[2]);
  });

  it('5. extracts dark amber & warm orange on black', () => {
    const px = makeBuffer(48, 48, (x, y) =>
      x >= 10 && x < 38 && y >= 10 && y < 38 ? [218, 98, 20, 255] : [15, 10, 6, 255],
    );
    const p = extractPaletteFromPixels(px, 48, 48);
    expect(p.monochrome).toBe(false);
    expect(p.dominant[0]).toBeGreaterThan(p.dominant[1]);
    expect(p.dominant[1]).toBeGreaterThan(p.dominant[2]);
  });

  it('6. extracts golden yellow & warm amber', () => {
    const px = makeBuffer(48, 48, (x) => (x < 32 ? [232, 188, 32, 255] : [188, 118, 22, 255]));
    const p = extractPaletteFromPixels(px, 48, 48);
    expect(p.monochrome).toBe(false);
    expect(p.dominant[0]).toBeGreaterThan(p.dominant[2] * 2);
    expect(p.dominant[1]).toBeGreaterThan(p.dominant[2] * 1.5);
  });

  it('7. extracts deep pink, rose & magenta', () => {
    const px = makeBuffer(48, 48, (x) => (x < 30 ? [216, 56, 128, 255] : [146, 28, 92, 255]));
    const p = extractPaletteFromPixels(px, 48, 48);
    expect(p.monochrome).toBe(false);
    expect(p.dominant[0]).toBeGreaterThan(p.dominant[1]);
    expect(p.dominant[2]).toBeGreaterThan(p.dominant[1]);
  });

  it('8. maintains true monochromatic palette for black-and-white artwork', () => {
    const px = makeBuffer(48, 48, (x, y) => {
      const v = (x + y) % 2 === 0 ? 225 : 22;
      return [v, v, v, 255];
    });
    const p = extractPaletteFromPixels(px, 48, 48);
    expect(p.monochrome).toBe(true);
    for (const c of [p.base, p.dominant, p.secondary, p.accent, p.shadow]) {
      expect(Math.max(...c) - Math.min(...c)).toBeLessThanOrEqual(2);
    }
  });

  it('9. extracts visible teal accent from a mostly black album cover without inventing unrelated hues', () => {
    const px = makeBuffer(48, 48, (x, y) =>
      x >= 18 && x < 30 && y >= 18 && y < 30 ? [20, 170, 165, 255] : [10, 10, 12, 255],
    );
    const p = extractPaletteFromPixels(px, 48, 48);
    expect(p.monochrome).toBe(false);
    expect(p.dominant[1]).toBeGreaterThan(p.dominant[0]);
    expect(p.dominant[2]).toBeGreaterThan(p.dominant[0]);
  });

  it('10. shapes bright pastel covers luminous yet readable behind white text', () => {
    const px = makeBuffer(48, 48, () => [235, 200, 245, 255]);
    const p = extractPaletteFromPixels(px, 48, 48);
    expect(luminance(p.base)).toBeLessThanOrEqual(0.13);
    expect(luminance(p.dominant)).toBeGreaterThanOrEqual(0.22);
    expect(luminance(p.dominant)).toBeLessThanOrEqual(0.5);
    expect(luminance(p.secondary)).toBeLessThanOrEqual(0.45);
    expect(luminance(p.accent)).toBeLessThanOrEqual(0.6);
  });

  it('11. ignores transparent pixels so transparent borders do not skew colors', () => {
    const px = makeBuffer(48, 48, (x, y) =>
      x >= 16 && x < 32 && y >= 16 && y < 32 ? [40, 110, 230, 255] : [255, 0, 0, 0],
    );
    const p = extractPaletteFromPixels(px, 48, 48);
    expect(p.monochrome).toBe(false);
    expect(p.dominant[2]).toBeGreaterThan(p.dominant[0] * 1.8);
  });

  it('12. separates dominant and secondary hues on a two-tone split cover', () => {
    const px = makeBuffer(48, 48, (x) => (x < 30 ? [200, 42, 42, 255] : [36, 95, 210, 255]));
    const p = extractPaletteFromPixels(px, 48, 48);
    expect(p.monochrome).toBe(false);
    expect(p.dominant[0]).toBeGreaterThan(p.dominant[2]);
    expect(p.secondary[2]).toBeGreaterThan(p.secondary[0]);
  });
});

describe('normalizeArtworkKey & fallback handling', () => {
  afterEach(() => {
    clearAlbumPaletteCache();
  });

  it('collapses googleusercontent size suffixes into a single cache key', () => {
    const small = 'https://lh3.googleusercontent.com/abc123=w60-h60-l90-rj';
    const large = 'https://lh3.googleusercontent.com/abc123=w544-h544-l90-rj';
    expect(normalizeArtworkKey(small)).toBe(normalizeArtworkKey(large));
  });

  it('falls back safely to DEFAULT_PALETTE when image loading fails or URL is empty', async () => {
    expect(await extractAlbumPalette('')).toEqual(DEFAULT_PALETTE);
    vi.useFakeTimers();
    const pending = extractAlbumPalette('not-a-valid-artwork://broken');
    await vi.advanceTimersByTimeAsync(9000);
    expect(await pending).toEqual(DEFAULT_PALETTE);
    vi.useRealTimers();
  });
});
