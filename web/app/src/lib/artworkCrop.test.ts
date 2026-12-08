import { describe, expect, it } from 'vitest';
import { highResArtwork, previewArtwork, sizedArtwork } from './artwork';
import { cropTransformStyle, detectLetterboxFromPixels } from './artworkCrop';

function makeImagePixels(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number],
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return data;
}

describe('detectLetterboxFromPixels', () => {
  it('detects symmetric 16:9-in-1:1 baked-in black bars (like YouTube Music OMV thumbnails)', () => {
    const w = 64;
    const h = 64;
    // Top 14 rows and bottom 14 rows are pure black (~21.9% each); middle is bright orange/skin artwork
    const pixels = makeImagePixels(w, h, (_x, y) => (y < 14 || y >= 50 ? [0, 0, 0] : [220, 120, 60]));
    const crop = detectLetterboxFromPixels(pixels, w, h, 544, 544);
    expect(crop).not.toBeNull();
    expect(crop!.top).toBeCloseTo(14 / 64, 3);
    expect(crop!.bottom).toBeCloseTo(14 / 64, 3);
    expect(crop!.left).toBe(0);
    expect(crop!.right).toBe(0);
    expect(crop!.contentAspect).toBeGreaterThan(1.7);

    const style = cropTransformStyle(crop, 1);
    expect(style?.transform).toContain('scale(');
  });

  it('detects symmetric 4:3 letterbox bars on sddefault/hqdefault frames', () => {
    const w = 64;
    const h = 64;
    // 12.5% bars (8 rows top/bottom) in a 640x480 4:3 image
    const pixels = makeImagePixels(w, h, (_x, y) => (y < 8 || y >= 56 ? [2, 2, 2] : [180, 190, 200]));
    const crop = detectLetterboxFromPixels(pixels, w, h, 640, 480);
    expect(crop).not.toBeNull();
    expect(crop!.top).toBeCloseTo(8 / 64, 3);
    expect(crop!.bottom).toBeCloseTo(8 / 64, 3);
    expect(crop!.contentAspect).toBeCloseTo(16 / 9, 1);
  });

  it('never crops genuinely dark-themed square album artwork', () => {
    const w = 64;
    const h = 64;
    // Dark charcoal album cover with subtle dark textures across the whole canvas
    const pixels = makeImagePixels(w, h, (x, y) => {
      const v = (x + y) % 5 === 0 ? 18 : 6;
      return [v, v, v];
    });
    expect(detectLetterboxFromPixels(pixels, w, h, 1200, 1200)).toBeNull();
  });

  it('never crops normal full-bleed artwork', () => {
    const w = 64;
    const h = 64;
    const pixels = makeImagePixels(w, h, (x, y) => [100 + x, 80 + y, 140]);
    expect(detectLetterboxFromPixels(pixels, w, h, 1000, 1000)).toBeNull();
  });
});

describe('4K & progressive artwork helpers', () => {
  it('uses lightweight WebP for small Apple CDN UI thumbnails without downloading 4K', () => {
    const small = sizedArtwork(
      'https://is1-ssl.mzstatic.com/image/thumb/Music1/v4/x/cover.jpg/3000x3000bb-100.jpg',
      40,
    );
    expect(small).toMatch(/\/(?:160x160|300x300)bb\.webp$/);
  });

  it('preserves genuine 4K Apple catalog dimensions in highResArtwork', () => {
    expect(
      highResArtwork('https://is1-ssl.mzstatic.com/image/thumb/Music1/v4/x/cover.jpg/3840x3840bb-100.jpg'),
    ).toBe('https://is1-ssl.mzstatic.com/image/thumb/Music1/v4/x/cover.jpg/3840x3840bb-100.jpg');
  });

  it('provides a fast preview URL for progressive loading of 4K/master artwork', () => {
    expect(previewArtwork('https://lh3.googleusercontent.com/abc=s0')).toBe(
      'https://lh3.googleusercontent.com/abc=w226-h226-l90-rj',
    );
    expect(
      previewArtwork('https://is1-ssl.mzstatic.com/image/thumb/Music1/v4/x/cover.jpg/3000x3000bb-100.jpg'),
    ).toBe('https://is1-ssl.mzstatic.com/image/thumb/Music1/v4/x/cover.jpg/300x300bb.webp');
  });
});
