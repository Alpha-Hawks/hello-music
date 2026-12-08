import { useEffect, useRef, useState } from 'react';
import { artworkAtPixels } from './artwork';

export type Rgb = [number, number, number];

export interface AlbumPalette {
  /** Deep near-black foundation subtly tinted with the album's dominant hue. */
  base: Rgb;
  /** Primary atmospheric color field. */
  dominant: Rgb;
  /** Contrasting supporting color field. */
  secondary: Rgb;
  /** Luminous highlight lobe color. */
  accent: Rgb;
  /** Fourth distinct chromatic color for multicolored artwork (or harmonious blend). */
  tertiary: Rgb;
  /** Bright chromatic region color for soft atmospheric lighting. */
  highlight: Rgb;
  /** Dark chromatic region color for rich cinematic depth. */
  deep: Rgb;
  /** Ultra-deep shadow pocket color for depth and contrast. */
  shadow: Rgb;
  /** Overall chromatic energy / saturation of the artwork (0..1). */
  intensity: number;
  /** True when the artwork has negligible chroma (black-and-white / grayscale). */
  monochrome: boolean;
}

export const DEFAULT_PALETTE: AlbumPalette = {
  base: [16, 16, 22],
  dominant: [68, 68, 82],
  secondary: [46, 48, 60],
  accent: [104, 106, 126],
  tertiary: [58, 60, 76],
  highlight: [122, 124, 144],
  deep: [24, 24, 34],
  shadow: [10, 10, 14],
  intensity: 0.25,
  monochrome: true,
};

const MAX_CACHE_ENTRIES = 200;
const LOAD_TIMEOUT_MS = 8000;
const SAMPLE_SIDE = 48;
const BUCKET_DIV = 12;

const paletteCache = new Map<string, AlbumPalette>();
const inflightExtractions = new Map<string, Promise<AlbumPalette>>();

const RESIZABLE_HOST = /googleusercontent\.com|ggpht\.com/;
const APPLE_RESIZABLE = /mzstatic\.com/i;
const APPLE_SIZE_SUFFIX = /\/\d+x\d+[a-z]*(?:-\d+)?\.(jpg|png|webp)$/i;
const PROXYABLE_HOST = /(?:^|\.)(?:ytimg\.com|ggpht\.com|googleusercontent\.com)$/i;

export function clearAlbumPaletteCache(): void {
  paletteCache.clear();
  inflightExtractions.clear();
}

export function normalizeArtworkKey(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (RESIZABLE_HOST.test(trimmed)) {
    return trimmed.replace(/=[^/=]*$/, '');
  }
  if (APPLE_RESIZABLE.test(trimmed) && APPLE_SIZE_SUFFIX.test(trimmed)) {
    return trimmed.replace(APPLE_SIZE_SUFFIX, '');
  }
  return trimmed;
}

export function rgbCss([r, g, b]: Rgb, alpha?: number): string {
  const rr = Math.round(clamp(r, 0, 255));
  const gg = Math.round(clamp(g, 0, 255));
  const bb = Math.round(clamp(b, 0, 255));
  return alpha === undefined ? `rgb(${rr} ${gg} ${bb})` : `rgb(${rr} ${gg} ${bb} / ${alpha})`;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function luminanceOf([r, g, b]: Rgb): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function rgbToHsv([r, g, b]: Rgb): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const s = max === 0 ? 0 : d / max;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, s, max];
}

function hsvToRgb(h: number, s: number, v: number): Rgb {
  const hh = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = v - c;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (hh < 60) [rp, gp, bp] = [c, x, 0];
  else if (hh < 120) [rp, gp, bp] = [x, c, 0];
  else if (hh < 180) [rp, gp, bp] = [0, c, x];
  else if (hh < 240) [rp, gp, bp] = [0, x, c];
  else if (hh < 300) [rp, gp, bp] = [x, 0, c];
  else [rp, gp, bp] = [c, 0, x];
  return [
    Math.round(clamp((rp + m) * 255, 0, 255)),
    Math.round(clamp((gp + m) * 255, 0, 255)),
    Math.round(clamp((bp + m) * 255, 0, 255)),
  ];
}

function rgbDistance(a: Rgb, b: Rgb): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Shapes an extracted color's saturation and perceived luminance into a target
 * range so animated gradients stay rich and legible behind white player text.
 */
function shapeTone(rgb: Rgb, minLum: number, maxLum: number, satBoost: number): Rgb {
  const [h, s, v] = rgbToHsv(rgb);
  const boosted = hsvToRgb(h, clamp(s * satBoost, 0, 1), clamp(Math.max(v, 0.08), 0, 1));
  const lum = luminanceOf(boosted);
  if (lum <= 0.002) {
    // Near-black input: lift gently along its subtle hue or gray
    const target = minLum * 255;
    return [Math.round(target), Math.round(target), Math.round(target)];
  }
  const targetLum = clamp(lum, minLum, maxLum);
  const factor = targetLum / lum;
  return [
    Math.round(clamp(boosted[0] * factor, 0, 255)),
    Math.round(clamp(boosted[1] * factor, 0, 255)),
    Math.round(clamp(boosted[2] * factor, 0, 255)),
  ];
}

function deriveHarmonious(rgb: Rgb, hueShiftDeg: number, minLum: number, maxLum: number, satFactor = 1.1): Rgb {
  const [h, s, v] = rgbToHsv(rgb);
  const shifted = hsvToRgb(h + hueShiftDeg, clamp(s * satFactor, 0, 1), clamp(Math.max(v, 0.14), 0, 1));
  return shapeTone(shifted, minLum, maxLum, 1);
}

function midtoneWeight(lum: number): number {
  if (lum < 0.03) return 0.06;
  if (lum < 0.08) return 0.35;
  if (lum > 0.92) return 0.12;
  if (lum > 0.8) return 0.45;
  return 1.0;
}

interface Bucket {
  count: number;
  rSum: number;
  gSum: number;
  bSum: number;
  satSum: number;
  lumSum: number;
  mean: Rgb;
  avgSat: number;
  avgLum: number;
  score: number;
}

/**
 * Pure pixel-based palette extraction. Analyzes opaque RGBA pixels to extract
 * a cohesive dark cinematic palette while handling monochromatic and dark covers.
 */
export function extractPaletteFromPixels(rgba: Uint8ClampedArray, width: number, height: number): AlbumPalette {
  const totalPixels = Math.min(Math.floor(rgba.length / 4), Math.max(0, width * height));
  if (totalPixels <= 0) return DEFAULT_PALETTE;

  // Cap work on unusually large buffers by striding evenly
  const step = totalPixels > 4096 ? Math.ceil(totalPixels / 4096) : 1;
  const buckets = new Map<number, Bucket>();

  let opaqueCount = 0;
  let chromaticCount = 0;
  let totalSat = 0;
  const lumHistogram = new Uint32Array(16);

  for (let p = 0; p < totalPixels; p += step) {
    const idx = p * 4;
    const a = rgba[idx + 3] ?? 0;
    if (a < 128) continue;

    const r = rgba[idx] ?? 0;
    const g = rgba[idx + 1] ?? 0;
    const b = rgba[idx + 2] ?? 0;
    const rgb: Rgb = [r, g, b];
    const [, sat] = rgbToHsv(rgb);
    const lum = luminanceOf(rgb);

    opaqueCount++;
    totalSat += sat;
    if (sat > 0.14 && lum > 0.04 && lum < 0.96) chromaticCount++;
    const lumBin = Math.min(15, Math.floor(lum * 16));
    lumHistogram[lumBin] = (lumHistogram[lumBin] ?? 0) + 1;

    const br = Math.min(BUCKET_DIV - 1, Math.floor((r * BUCKET_DIV) / 256));
    const bg = Math.min(BUCKET_DIV - 1, Math.floor((g * BUCKET_DIV) / 256));
    const bb = Math.min(BUCKET_DIV - 1, Math.floor((b * BUCKET_DIV) / 256));
    const key = (br << 8) | (bg << 4) | bb;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        count: 0,
        rSum: 0,
        gSum: 0,
        bSum: 0,
        satSum: 0,
        lumSum: 0,
        mean: [0, 0, 0],
        avgSat: 0,
        avgLum: 0,
        score: 0,
      };
      buckets.set(key, bucket);
    }
    bucket.count++;
    bucket.rSum += r;
    bucket.gSum += g;
    bucket.bSum += b;
    bucket.satSum += sat;
    bucket.lumSum += lum;
  }

  if (opaqueCount === 0 || buckets.size === 0) return DEFAULT_PALETTE;

  // Monochromatic detection: keep true grayscale tones with bright cinematic contrast
  if (chromaticCount / opaqueCount < 0.02) {
    let weightedLum = 0;
    for (let i = 0; i < 16; i++) {
      weightedLum += ((i + 0.5) / 16) * (lumHistogram[i] ?? 0);
    }
    const meanLum = weightedLum / opaqueCount;
    const domLevel = Math.round(clamp(70 + meanLum * 48, 66, 118));
    const secLevel = Math.round(clamp(domLevel - 24, 42, 92));
    const accLevel = Math.round(clamp(domLevel + 38, 104, 160));
    const terLevel = Math.round(clamp(domLevel - 10, 52, 104));
    const hiLevel = Math.round(clamp(accLevel + 16, 118, 176));
    const deepLevel = Math.round(clamp(secLevel - 18, 22, 54));
    return {
      base: [16, 16, 16],
      dominant: [domLevel, domLevel, domLevel],
      secondary: [secLevel, secLevel, secLevel],
      accent: [accLevel, accLevel, accLevel],
      tertiary: [terLevel, terLevel, terLevel],
      highlight: [hiLevel, hiLevel, hiLevel],
      deep: [deepLevel, deepLevel, deepLevel],
      shadow: [10, 10, 10],
      intensity: 0.18,
      monochrome: true,
    };
  }

  // Require enough pixels in a bucket so tiny 1px noise doesn't win over real regions
  const minSignificant = Math.max(2, Math.floor(opaqueCount * 0.004));
  const list: Bucket[] = [];
  for (const b of buckets.values()) {
    b.mean = [Math.round(b.rSum / b.count), Math.round(b.gSum / b.count), Math.round(b.bSum / b.count)];
    b.avgSat = b.satSum / b.count;
    b.avgLum = b.lumSum / b.count;
    const noisePenalty = b.count < minSignificant ? 0.2 : 1;
    b.score = b.count * noisePenalty * (0.35 + 1.45 * b.avgSat) * midtoneWeight(b.avgLum);
    list.push(b);
  }
  list.sort((a, b) => b.score - a.score);

  const domBucket = list.find((b) => b.avgSat > 0.12 && b.avgLum > 0.04) ?? list[0]!;
  const rawDom = domBucket.mean;

  const secBucket =
    list.find((b) => b !== domBucket && rgbDistance(b.mean, rawDom) >= 48 && b.avgLum > 0.04) ??
    list.find((b) => b !== domBucket && rgbDistance(b.mean, rawDom) >= 28);
  const rawSec = secBucket ? secBucket.mean : deriveHarmonious(rawDom, -20, 0.12, 0.24, 1.05);

  // Pick a vibrant accent distinct from dominant & secondary
  let bestAccent: Bucket | null = null;
  let bestAccentScore = -1;
  for (const b of list) {
    if (b === domBucket || b === secBucket) continue;
    if (b.count < minSignificant) continue;
    if (rgbDistance(b.mean, rawDom) < 55 || rgbDistance(b.mean, rawSec) < 42) continue;
    const accentScore = b.count * (0.2 + 2.4 * b.avgSat) * midtoneWeight(b.avgLum);
    if (accentScore > bestAccentScore) {
      bestAccentScore = accentScore;
      bestAccent = b;
    }
  }
  const rawAcc = bestAccent
    ? bestAccent.mean
    : secBucket
      ? deriveHarmonious(rawSec, 8, 0.34, 0.56, 1.32)
      : deriveHarmonious(rawDom, 18, 0.34, 0.54, 1.38);

  // Pick a 4th distinct chromatic color for multicolored artwork (e.g. rainbow/collage covers)
  let bestTertiary: Bucket | null = null;
  let bestTertiaryScore = -1;
  for (const b of list) {
    if (b === domBucket || b === secBucket || b === bestAccent) continue;
    if (b.count < minSignificant) continue;
    if (rgbDistance(b.mean, rawDom) < 52 || rgbDistance(b.mean, rawSec) < 48 || rgbDistance(b.mean, rawAcc) < 48) continue;
    const tScore = b.count * (0.3 + 1.8 * b.avgSat) * midtoneWeight(b.avgLum);
    if (tScore > bestTertiaryScore) {
      bestTertiaryScore = tScore;
      bestTertiary = b;
    }
  }
  const rawTer: Rgb = bestTertiary
    ? bestTertiary.mean
    : [
        Math.round((rawDom[0] * 0.55 + rawSec[0] * 0.45)),
        Math.round((rawDom[1] * 0.55 + rawSec[1] * 0.45)),
        Math.round((rawDom[2] * 0.55 + rawSec[2] * 0.45)),
      ];

  // Brightest significant chromatic region for atmospheric lighting highlights
  let brightBucket: Bucket | null = null;
  let brightScore = -1;
  for (const b of list) {
    if (b.count < minSignificant || b.avgSat < 0.14 || b.avgLum < 0.25 || b.avgLum > 0.94) continue;
    const score = b.avgLum * (0.4 + 1.6 * b.avgSat) * Math.min(1, b.count / (opaqueCount * 0.02));
    if (score > brightScore) {
      brightScore = score;
      brightBucket = b;
    }
  }
  const rawHighlight = brightBucket ? brightBucket.mean : deriveHarmonious(rawAcc, 10, 0.4, 0.62, 1.25);

  // Darkest rich chromatic region for deep cinematic shadow pockets
  let darkBucket: Bucket | null = null;
  let darkScore = -1;
  for (const b of list) {
    if (b.count < minSignificant || b.avgLum < 0.03 || b.avgLum > 0.32) continue;
    const score = (1 - b.avgLum) * (0.3 + 1.4 * b.avgSat) * Math.min(1, b.count / (opaqueCount * 0.02));
    if (score > darkScore) {
      darkScore = score;
      darkBucket = b;
    }
  }
  const rawDeep = darkBucket ? darkBucket.mean : rawSec;

  const dominant = shapeTone(rawDom, 0.24, 0.48, 1.32);
  const secondary = shapeTone(rawSec, 0.2, 0.42, 1.28);
  const accent = shapeTone(rawAcc, 0.34, 0.58, 1.38);
  const tertiary = shapeTone(rawTer, 0.22, 0.46, 1.26);
  const highlight = shapeTone(rawHighlight, 0.38, 0.64, 1.28);
  const deep = shapeTone(rawDeep, 0.07, 0.16, 1.15);
  const base = shapeTone(rawDom, 0.05, 0.11, 1.15);
  const shadow = shapeTone(secBucket ? rawSec : rawDom, 0.035, 0.085, 1.0);

  const avgSat = totalSat / opaqueCount;
  const chromaticRatio = chromaticCount / opaqueCount;
  const intensity = clamp(avgSat * 0.65 + chromaticRatio * 0.35, 0.15, 1);

  return {
    base,
    dominant,
    secondary,
    accent,
    tertiary,
    highlight,
    deep,
    shadow,
    intensity,
    monochrome: false,
  };
}

function loadAndSampleUrl(targetUrl: string): Promise<AlbumPalette> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.referrerPolicy = 'no-referrer';
    image.decoding = 'async';

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      image.src = '';
      reject(new Error('Image load timeout'));
    }, LOAD_TIMEOUT_MS);

    const finishError = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error('Failed to load artwork'));
    };

    const finishLoad = () => {
      if (settled) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = SAMPLE_SIDE;
        canvas.height = SAMPLE_SIDE;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          finishError(new Error('2D canvas unavailable'));
          return;
        }
        ctx.drawImage(image, 0, 0, SAMPLE_SIDE, SAMPLE_SIDE);
        const { data } = ctx.getImageData(0, 0, SAMPLE_SIDE, SAMPLE_SIDE);
        const palette = extractPaletteFromPixels(data, SAMPLE_SIDE, SAMPLE_SIDE);
        settled = true;
        clearTimeout(timer);
        resolve(palette);
      } catch (err) {
        finishError(err);
      }
    };

    image.onload = finishLoad;
    image.onerror = () => finishError(new Error('Image error'));
    image.src = targetUrl;

    if (image.complete && image.naturalWidth > 0) {
      finishLoad();
    }
  });
}

function localProxyCandidate(sizedUrl: string): string | null {
  if (typeof window === 'undefined') return null;
  const host = window.location.hostname;
  if (host !== 'localhost' && host !== '127.0.0.1') return null;
  try {
    const parsed = new URL(sizedUrl);
    if (!PROXYABLE_HOST.test(parsed.hostname)) return null;
    return `/__proxy/${encodeURIComponent(sizedUrl)}`;
  } catch {
    return null;
  }
}

async function measureWithFallback(url: string, fallbackUrl?: string | null): Promise<AlbumPalette> {
  const candidates: string[] = [];
  const pushCandidate = (u: string | null | undefined) => {
    if (!u) return;
    const sized = artworkAtPixels(u, 60);
    if (!candidates.includes(sized)) candidates.push(sized);
    const proxied = localProxyCandidate(sized);
    if (proxied && !candidates.includes(proxied)) candidates.push(proxied);
  };

  pushCandidate(url);
  if (fallbackUrl && normalizeArtworkKey(fallbackUrl) !== normalizeArtworkKey(url)) {
    pushCandidate(fallbackUrl);
  }

  for (const candidate of candidates) {
    try {
      return await loadAndSampleUrl(candidate);
    } catch {
      // Try next candidate
    }
  }
  return DEFAULT_PALETTE;
}

function storeInCache(key: string, palette: AlbumPalette): void {
  if (paletteCache.has(key)) paletteCache.delete(key);
  paletteCache.set(key, palette);
  if (paletteCache.size > MAX_CACHE_ENTRIES) {
    const oldest = paletteCache.keys().next().value;
    if (oldest !== undefined) paletteCache.delete(oldest);
  }
}

/**
 * Extracts and caches the color palette for an artwork URL.
 * Never rejects; returns DEFAULT_PALETTE when extraction is unavailable.
 */
export function extractAlbumPalette(url: string, fallbackUrl?: string | null): Promise<AlbumPalette> {
  const key = normalizeArtworkKey(url);
  if (!key) return Promise.resolve(DEFAULT_PALETTE);

  const cached = paletteCache.get(key);
  if (cached) {
    // Refresh LRU order
    paletteCache.delete(key);
    paletteCache.set(key, cached);
    return Promise.resolve(cached);
  }

  const inflight = inflightExtractions.get(key);
  if (inflight) return inflight;

  const promise = measureWithFallback(url, fallbackUrl).then((palette) => {
    inflightExtractions.delete(key);
    storeInCache(key, palette);
    return palette;
  });
  inflightExtractions.set(key, promise);
  return promise;
}

export function getCachedAlbumPalette(url: string | null | undefined): AlbumPalette | null {
  if (!url) return null;
  const key = normalizeArtworkKey(url);
  return key ? paletteCache.get(key) ?? null : null;
}

/** Warms the palette cache in the background for upcoming queue tracks so song transitions start immediately. */
export function prefetchAlbumPalette(url: string | null | undefined): void {
  if (!url || typeof Image === 'undefined') return;
  const key = normalizeArtworkKey(url);
  if (!key || paletteCache.has(key) || inflightExtractions.has(key)) return;
  void extractAlbumPalette(url).catch(() => undefined);
}

/**
 * React hook returning the synchronized AlbumPalette for the current track artwork.
 * Rapid track changes are guarded by a monotonic request id so stale async results
 * cannot overwrite a newer song's palette.
 */
export function useAlbumPalette(artworkUrl: string | null | undefined, fallbackUrl?: string | null): AlbumPalette {
  const [palette, setPalette] = useState<AlbumPalette>(() => {
    return getCachedAlbumPalette(artworkUrl) ?? getCachedAlbumPalette(fallbackUrl) ?? DEFAULT_PALETTE;
  });
  const seqRef = useRef(0);

  useEffect(() => {
    const seq = ++seqRef.current;
    const primary = artworkUrl?.trim() || null;
    const fallback = fallbackUrl?.trim() || null;

    if (!primary && !fallback) {
      setPalette(DEFAULT_PALETTE);
      return;
    }

    const immediate = getCachedAlbumPalette(primary) ?? getCachedAlbumPalette(fallback);
    if (immediate) {
      setPalette(immediate);
      return;
    }

    const target = primary ?? fallback!;
    void extractAlbumPalette(target, fallback).then((next) => {
      if (seqRef.current === seq) {
        setPalette(next);
      }
    });
  }, [artworkUrl, fallbackUrl]);

  return palette;
}
