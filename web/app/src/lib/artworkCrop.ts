import type { CSSProperties } from 'react';
import { isYouTubeHostedArtwork, sizedArtwork } from './artwork';

export interface LetterboxCrop {
  /** Normalized [0..1] bar thicknesses detected on each edge. */
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** Natural aspect ratio of the source image before cropping. */
  naturalAspect: number;
  /** Aspect ratio of the unletterboxed content box. */
  contentAspect: number;
}

const SAMPLE_SIDE = 64;
const MAX_PIXEL_VALUE = 16;
const MAX_ROW_MEAN = 9;
const MIN_BAR_FRACTION = 0.06;
const MAX_SYMMETRY_DIFF = 0.06;
const MIN_CONTENT_FRACTION = 0.42;
const MIN_EDGE_LUMINANCE = 18;
const CROP_CACHE_LIMIT = 400;

const cropCache = new Map<string, LetterboxCrop | null>();
const inflight = new Map<string, Promise<LetterboxCrop | null>>();

function rememberCrop(key: string, value: LetterboxCrop | null): LetterboxCrop | null {
  if (cropCache.has(key)) cropCache.delete(key);
  cropCache.set(key, value);
  while (cropCache.size > CROP_CACHE_LIMIT) {
    cropCache.delete(cropCache.keys().next().value!);
  }
  return value;
}

function rowStats(pixels: Uint8ClampedArray, width: number, y: number): { blackFraction: number; meanLum: number } {
  let black = 0;
  let lumSum = 0;
  const offset = y * width * 4;
  for (let x = 0; x < width; x++) {
    const i = offset + x * 4;
    const r = pixels[i]!;
    const g = pixels[i + 1]!;
    const b = pixels[i + 2]!;
    const maxC = Math.max(r, g, b);
    if (maxC <= MAX_PIXEL_VALUE) black++;
    lumSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return { blackFraction: black / width, meanLum: lumSum / width };
}

function colStats(pixels: Uint8ClampedArray, width: number, height: number, x: number): { blackFraction: number; meanLum: number } {
  let black = 0;
  let lumSum = 0;
  for (let y = 0; y < height; y++) {
    const i = (y * width + x) * 4;
    const r = pixels[i]!;
    const g = pixels[i + 1]!;
    const b = pixels[i + 2]!;
    const maxC = Math.max(r, g, b);
    if (maxC <= MAX_PIXEL_VALUE) black++;
    lumSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return { blackFraction: black / height, meanLum: lumSum / height };
}

function isBarLine(stats: { blackFraction: number; meanLum: number }): boolean {
  return stats.blackFraction >= 0.95 && stats.meanLum <= MAX_ROW_MEAN;
}

/**
 * Detects symmetric baked-in black letterbox / pillarbox bars from RGBA pixels.
 * Requires uniform edge-to-edge black bands AND a sharp luminance boundary at the
 * inner frame so genuinely dark album artwork is never falsely cropped.
 */
export function detectLetterboxFromPixels(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  naturalWidth = width,
  naturalHeight = height,
): LetterboxCrop | null {
  if (width < 16 || height < 16 || naturalWidth <= 0 || naturalHeight <= 0) return null;

  let topRows = 0;
  while (topRows < height && isBarLine(rowStats(pixels, width, topRows))) topRows++;

  let bottomRows = 0;
  while (bottomRows < height - topRows && isBarLine(rowStats(pixels, width, height - 1 - bottomRows))) bottomRows++;

  let leftCols = 0;
  while (leftCols < width && isBarLine(colStats(pixels, width, height, leftCols))) leftCols++;

  let rightCols = 0;
  while (rightCols < width - leftCols && isBarLine(colStats(pixels, width, height, width - 1 - rightCols))) rightCols++;

  let top = topRows / height;
  let bottom = bottomRows / height;
  let left = leftCols / width;
  let right = rightCols / width;

  const hasVerticalBars =
    top >= MIN_BAR_FRACTION &&
    bottom >= MIN_BAR_FRACTION &&
    Math.abs(top - bottom) <= MAX_SYMMETRY_DIFF &&
    1 - top - bottom >= MIN_CONTENT_FRACTION;

  if (hasVerticalBars) {
    // Verify a visible content step right inside both top and bottom borders.
    const topEdge = Math.max(
      rowStats(pixels, width, Math.min(height - 1, topRows)).meanLum,
      rowStats(pixels, width, Math.min(height - 1, topRows + 1)).meanLum,
    );
    const bottomEdge = Math.max(
      rowStats(pixels, width, Math.max(0, height - 1 - bottomRows)).meanLum,
      rowStats(pixels, width, Math.max(0, height - 2 - bottomRows)).meanLum,
    );
    if (topEdge < MIN_EDGE_LUMINANCE && bottomEdge < MIN_EDGE_LUMINANCE) {
      top = 0;
      bottom = 0;
    }
  } else {
    top = 0;
    bottom = 0;
  }

  const hasHorizontalBars =
    left >= MIN_BAR_FRACTION &&
    right >= MIN_BAR_FRACTION &&
    Math.abs(left - right) <= MAX_SYMMETRY_DIFF &&
    1 - left - right >= MIN_CONTENT_FRACTION;

  if (hasHorizontalBars) {
    const leftEdge = Math.max(
      colStats(pixels, width, height, Math.min(width - 1, leftCols)).meanLum,
      colStats(pixels, width, height, Math.min(width - 1, leftCols + 1)).meanLum,
    );
    const rightEdge = Math.max(
      colStats(pixels, width, height, Math.max(0, width - 1 - rightCols)).meanLum,
      colStats(pixels, width, height, Math.max(0, width - 2 - rightCols)).meanLum,
    );
    if (leftEdge < MIN_EDGE_LUMINANCE && rightEdge < MIN_EDGE_LUMINANCE) {
      left = 0;
      right = 0;
    }
  } else {
    left = 0;
    right = 0;
  }

  if (top === 0 && bottom === 0 && left === 0 && right === 0) return null;

  const naturalAspect = naturalWidth / naturalHeight;
  const innerW = Math.max(MIN_CONTENT_FRACTION, 1 - left - right);
  const innerH = Math.max(MIN_CONTENT_FRACTION, 1 - top - bottom);
  const contentAspect = naturalAspect * (innerW / innerH);

  return { top, bottom, left, right, naturalAspect, contentAspect };
}

function sampleImageUrl(targetUrl: string): Promise<LetterboxCrop | null> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('No document'));
      return;
    }
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.referrerPolicy = 'no-referrer';
    image.decoding = 'async';

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      image.src = '';
      reject(new Error('Crop sample timeout'));
    }, 5000);

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error('Crop sample failed'));
    };

    const sample = () => {
      if (settled) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = SAMPLE_SIDE;
        canvas.height = SAMPLE_SIDE;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return fail(new Error('No 2d context'));
        ctx.drawImage(image, 0, 0, SAMPLE_SIDE, SAMPLE_SIDE);
        const { data } = ctx.getImageData(0, 0, SAMPLE_SIDE, SAMPLE_SIDE);
        settled = true;
        clearTimeout(timer);
        resolve(detectLetterboxFromPixels(data, SAMPLE_SIDE, SAMPLE_SIDE, image.naturalWidth, image.naturalHeight));
      } catch (err) {
        fail(err);
      }
    };

    image.onload = sample;
    image.onerror = () => fail(new Error('Image error'));
    image.src = targetUrl;
    if (image.complete && image.naturalWidth > 0) sample();
  });
}

function deterministicYt43Fallback(url: string, img?: { naturalWidth: number; naturalHeight: number }): LetterboxCrop | null {
  if (!/i\d?\.ytimg\.com|img\.youtube\.com/i.test(url)) return null;
  if (!/\/(?:sddefault|hqdefault|default)\.jpg(?:\?|$)/i.test(url)) return null;
  if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
    const aspect = img.naturalWidth / img.naturalHeight;
    if (Math.abs(aspect - 4 / 3) > 0.1) return null;
  }
  return {
    top: 0.125,
    bottom: 0.125,
    left: 0,
    right: 0,
    naturalAspect: 4 / 3,
    contentAspect: 16 / 9,
  };
}

/**
 * Measures baked-in black letterbox/pillarbox bars for YouTube-hosted artwork.
 * Never alters Apple Music or Cover Art Archive master covers.
 */
export function measureLetterboxCrop(
  url: string | null | undefined,
  img?: { naturalWidth: number; naturalHeight: number },
): Promise<LetterboxCrop | null> {
  if (!url || !isYouTubeHostedArtwork(url)) return Promise.resolve(null);

  const key = url;
  if (cropCache.has(key)) return Promise.resolve(cropCache.get(key) ?? null);

  let running = inflight.get(key);
  if (!running) {
    running = (async () => {
      const sampleUrl = sizedArtwork(url, 180);
      const candidates = [sampleUrl];
      if (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
        candidates.push(`/__proxy/${encodeURIComponent(sampleUrl)}`);
      }
      for (const candidate of candidates) {
        try {
          const detected = await sampleImageUrl(candidate);
          return rememberCrop(key, detected);
        } catch {
          // Try next candidate
        }
      }
      return rememberCrop(key, deterministicYt43Fallback(url, img));
    })().finally(() => inflight.delete(key));
    inflight.set(key, running);
  }
  return running;
}

export function cachedLetterboxCrop(url: string | null | undefined): LetterboxCrop | null {
  if (!url) return null;
  return cropCache.get(url) ?? null;
}

/**
 * Computes a uniform scale+translate transform so an `object-cover` <img> inside an
 * `overflow-hidden` container clips away baked-in black bars without distortion.
 */
export function cropTransformStyle(crop: LetterboxCrop | null, containerAspect = 1): CSSProperties | undefined {
  if (!crop) return undefined;
  const innerW = Math.max(MIN_CONTENT_FRACTION, 1 - crop.left - crop.right);
  const innerH = Math.max(MIN_CONTENT_FRACTION, 1 - crop.top - crop.bottom);

  // Rendered box dimensions relative to container width = 1, container height = 1 / containerAspect.
  const containerH = 1 / containerAspect;
  const renderedW = crop.naturalAspect >= containerAspect ? crop.naturalAspect * containerH : 1;
  const renderedH = crop.naturalAspect >= containerAspect ? containerH : 1 / crop.naturalAspect;

  const scale = Math.max(1 / (renderedW * innerW), containerH / (renderedH * innerH));
  if (!Number.isFinite(scale) || scale <= 1.01) return undefined;

  const centerX = (crop.left + (1 - crop.right)) / 2;
  const centerY = (crop.top + (1 - crop.bottom)) / 2;
  const shiftX = (0.5 - centerX) * renderedW * 100;
  const shiftY = (0.5 - centerY) * (renderedH / containerH) * 100;

  return {
    transform: `scale(${scale.toFixed(4)}) translate(${shiftX.toFixed(2)}%, ${shiftY.toFixed(2)}%)`,
    transformOrigin: 'center center',
  };
}
