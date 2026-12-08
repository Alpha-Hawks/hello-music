import { useEffect, useRef } from 'react';
import type { AlbumPalette, Rgb } from '@/lib/albumPalette';
import { isMobileBrowser } from '@/lib/platform';

const VERTEX_SHADER = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision highp float;

varying vec2 vUv;

uniform float uTime;
uniform vec2 uResolution;
uniform float uIntensity;
uniform vec3 uBase;
uniform vec3 uDom;
uniform vec3 uSec;
uniform vec3 uAcc;
uniform vec3 uTer;
uniform vec3 uHi;
uniform vec3 uDeep;
uniform vec3 uShd;

vec3 toLinear(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

vec3 toSrgb(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
}

// Interleaved Gradient Noise (Jorge Jimenez) eliminates 8-bit banding on 4K displays.
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

float lobe(vec2 p, vec2 center, vec2 radii, float angle) {
  vec2 d = p - center;
  float s = sin(angle);
  float c = cos(angle);
  vec2 r = vec2(d.x * c - d.y * s, d.x * s + d.y * c) / radii;
  return exp(-dot(r, r) * 1.45);
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0) * 2.0;

  // Slow organic liquid flow using mutually irrational frequencies so motion never visibly loops.
  float speed = 0.72 + uIntensity * 0.34;
  float t = uTime * speed;

  vec2 q = p;
  q += 0.28 * vec2(
    sin(p.y * 1.35 + t * 0.19) + 0.52 * cos(p.x * 1.08 - t * 0.14),
    cos(p.x * 1.28 - t * 0.17) + 0.52 * sin(p.y * 1.12 + t * 0.15)
  );
  q += 0.15 * vec2(
    sin(q.y * 2.18 - t * 0.11 + 1.618),
    cos(q.x * 1.97 + t * 0.13 + 2.236)
  );
  q += 0.07 * vec2(
    cos((q.x + q.y) * 2.65 + t * 0.09),
    sin((q.x - q.y) * 2.41 - t * 0.10)
  );

  // Convert extracted album palette to linear space for luminous, mud-free optical mixing.
  vec3 cBase = toLinear(uBase);
  vec3 cDom  = toLinear(uDom);
  vec3 cSec  = toLinear(uSec);
  vec3 cAcc  = toLinear(uAcc);
  vec3 cTer  = toLinear(uTer);
  vec3 cHi   = toLinear(uHi);
  vec3 cDeep = toLinear(uDeep);
  vec3 cShd  = toLinear(uShd);

  // Drifting color currents anchored across all quadrants for rich atmospheric immersion.
  vec2 pos1 = vec2(-0.48 * aspect + 0.34 * sin(t * 0.13), -0.22 + 0.28 * cos(t * 0.11));
  vec2 pos2 = vec2( 0.46 * aspect + 0.30 * cos(t * 0.12 + 1.2),  0.32 + 0.26 * sin(t * 0.10 + 0.8));
  vec2 pos3 = vec2( 0.34 * aspect + 0.36 * sin(t * 0.16 + 2.4), -0.34 + 0.24 * cos(t * 0.14 + 1.7));
  vec2 pos4 = vec2(-0.32 * aspect + 0.32 * cos(t * 0.10 + 3.1),  0.38 + 0.24 * sin(t * 0.13 + 2.1));
  vec2 pos5 = vec2( 0.06 * aspect + 0.42 * sin(t * 0.09 + 4.3),  0.04 + 0.30 * cos(t * 0.15 + 0.5));
  vec2 pos6 = vec2( 0.10 * aspect + 0.38 * cos(t * 0.08 + 5.0), -0.06 + 0.28 * sin(t * 0.11 + 3.7));

  float w1 = lobe(q, pos1, vec2(1.05 * aspect, 0.92),  t * 0.07);
  float w2 = lobe(q, pos2, vec2(1.08 * aspect, 0.96), -t * 0.06);
  float w3 = lobe(q, pos3, vec2(0.84 * aspect, 0.78),  t * 0.09);
  float w4 = lobe(q, pos4, vec2(0.96 * aspect, 0.86), -t * 0.08);
  float w5 = lobe(q, pos5, vec2(0.76 * aspect, 0.70),  t * 0.05);
  float wShd = lobe(q, pos6, vec2(0.82 * aspect, 0.80), -t * 0.05);

  // Soft fluid wave modulation for natural atmospheric diffusion.
  float wave = 0.5 + 0.5 * sin(q.x * 1.45 - q.y * 1.25 + t * 0.22);

  vec3 col = mix(cBase, cDeep, 0.55 + 0.25 * wave);
  col = mix(col, cDom,  clamp(w1 * 0.88, 0.0, 0.92));
  col = mix(col, cSec,  clamp(w2 * 0.82, 0.0, 0.88));
  col = mix(col, cTer,  clamp(w4 * 0.74, 0.0, 0.82));

  // Soft screen-like bloom for accent & bright highlight regions (never harsh neon).
  vec3 accLight = cAcc * (w3 * (0.58 + 0.18 * uIntensity));
  vec3 hiLight  = cHi  * (w5 * (0.34 + 0.14 * uIntensity));
  col = col + accLight * (vec3(1.0) - col) * 0.85;
  col = col + hiLight  * (vec3(1.0) - col) * 0.65;

  // Deep cinematic shadow pocket keeps foreground artwork and white typography crisp.
  col = mix(col, cShd, clamp(wShd * 0.36, 0.0, 0.42));

  // Gentle balanced edge vignette and subtle bottom lift protection.
  float dist = length((vUv - vec2(0.5, 0.46)) * vec2(1.18, 1.12));
  float vig = smoothstep(0.32, 1.18, dist);
  col *= (1.0 - vig * 0.30);

  // Soft filmic shoulder to prevent bright color clipping on pastel/high-key covers.
  col = col / (vec3(1.0) + col * 0.16);
  vec3 srgb = toSrgb(col);

  // Triangular dithering removes visible banding across 4K displays.
  float dither = (ign(gl_FragCoord.xy) + ign(gl_FragCoord.xy + vec2(17.0, 31.0)) - 1.0) / 255.0;
  gl_FragColor = vec4(clamp(srgb + dither, 0.0, 1.0), 1.0);
}
`;

export interface FluidColorCanvasProps {
  palette: AlbumPalette;
  paused?: boolean;
  onActiveChange?: (active: boolean) => void;
}

const MAX_4K_WIDTH = 3840;
const MAX_4K_HEIGHT = 2160;
const MOBILE_MAX_WIDTH = 1280;
const MOBILE_MAX_HEIGHT = 720;

/** Computes resolution-aware buffer dimensions (up to 4K on desktop, capped on mobile/low-power). */
export function computeFluidResolution(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  lowPower: boolean,
): { width: number; height: number } {
  const safeW = Math.max(1, cssWidth);
  const safeH = Math.max(1, cssHeight);
  if (lowPower) {
    const scale = Math.min(1, MOBILE_MAX_WIDTH / safeW, MOBILE_MAX_HEIGHT / safeH);
    return {
      width: Math.max(1, Math.round(safeW * scale)),
      height: Math.max(1, Math.round(safeH * scale)),
    };
  }
  const effectiveDpr = Math.min(Math.max(1, dpr), 2);
  const rawW = safeW * effectiveDpr;
  const rawH = safeH * effectiveDpr;
  const cap = Math.min(1, MAX_4K_WIDTH / rawW, MAX_4K_HEIGHT / rawH);
  return {
    width: Math.max(1, Math.round(rawW * cap)),
    height: Math.max(1, Math.round(rawH * cap)),
  };
}

function isLowPowerHardware(): boolean {
  if (isMobileBrowser()) return true;
  if (typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 4) {
    return true;
  }
  return false;
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function packPalette(p: AlbumPalette, out: Float32Array): void {
  const colors: readonly Rgb[] = [p.base, p.dominant, p.secondary, p.accent, p.tertiary, p.highlight, p.deep, p.shadow];
  for (let i = 0; i < colors.length; i++) {
    const c = colors[i]!;
    out[i * 3] = c[0] / 255;
    out[i * 3 + 1] = c[1] / 255;
    out[i * 3 + 2] = c[2] / 255;
  }
  out[24] = p.intensity;
}

/**
 * GPU-accelerated WebGL fluid color background supporting up to 4K (3840x2160)
 * and 60Hz/120Hz displays with smooth exponential song-to-song color transitions
 * and zero React re-renders per frame.
 */
export function FluidColorCanvas({ palette, paused = false, onActiveChange }: FluidColorCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetRef = useRef(new Float32Array(25));
  const pausedRef = useRef(paused);
  const activeCbRef = useRef(onActiveChange);
  activeCbRef.current = onActiveChange;

  packPalette(palette, targetRef.current);
  pausedRef.current = paused;

  const drawSingleFrameRef = useRef<(() => void) | null>(null);

  // Trigger a redraw when palette changes while paused or under reduced-motion.
  useEffect(() => {
    drawSingleFrameRef.current?.();
  }, [palette, paused]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let gl: WebGLRenderingContext | null = null;
    try {
      const candidate =
        canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' }) ??
        canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
      if (candidate && typeof (candidate as WebGLRenderingContext).createShader === 'function') {
        gl = candidate as WebGLRenderingContext;
      }
    } catch {
      gl = null;
    }

    if (!gl) {
      activeCbRef.current?.(false);
      return;
    }

    const vert = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vert || !frag) {
      if (vert) gl.deleteShader(vert);
      if (frag) gl.deleteShader(frag);
      activeCbRef.current?.(false);
      return;
    }

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vert);
      gl.deleteShader(frag);
      activeCbRef.current?.(false);
      return;
    }
    gl.attachShader(program, vert);
    gl.attachShader(program, frag);
    gl.linkProgram(program);
    gl.deleteShader(vert);
    gl.deleteShader(frag);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      activeCbRef.current?.(false);
      return;
    }

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const posLoc = gl.getAttribLocation(program, 'aPosition');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    gl.useProgram(program);

    const loc = {
      time: gl.getUniformLocation(program, 'uTime'),
      res: gl.getUniformLocation(program, 'uResolution'),
      intensity: gl.getUniformLocation(program, 'uIntensity'),
      base: gl.getUniformLocation(program, 'uBase'),
      dom: gl.getUniformLocation(program, 'uDom'),
      sec: gl.getUniformLocation(program, 'uSec'),
      acc: gl.getUniformLocation(program, 'uAcc'),
      ter: gl.getUniformLocation(program, 'uTer'),
      hi: gl.getUniformLocation(program, 'uHi'),
      deep: gl.getUniformLocation(program, 'uDeep'),
      shd: gl.getUniformLocation(program, 'uShd'),
    };

    const current = new Float32Array(targetRef.current);
    const lowPower = isLowPowerHardware();
    let elapsedSec = 0;
    let lastTs = 0;
    let rafId = 0;
    let disposed = false;

    const reducedMotionQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

    const resize = () => {
      if (disposed || !gl) return;
      const rect = canvas.getBoundingClientRect();
      const { width, height } = computeFluidResolution(
        rect.width || window.innerWidth,
        rect.height || window.innerHeight,
        window.devicePixelRatio || 1,
        lowPower,
      );
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
    };

    const renderFrame = (dt: number, snapPalette: boolean) => {
      if (disposed || !gl) return;
      const target = targetRef.current;
      const alpha = snapPalette ? 1 : 1 - Math.exp(-dt * 2.2);
      for (let i = 0; i < 25; i++) {
        current[i] = current[i]! + (target[i]! - current[i]!) * alpha;
      }
      if (!snapPalette) elapsedSec += dt;

      gl.uniform1f(loc.time, elapsedSec);
      gl.uniform2f(loc.res, canvas.width, canvas.height);
      gl.uniform1f(loc.intensity, current[24]!);
      gl.uniform3f(loc.base, current[0]!, current[1]!, current[2]!);
      gl.uniform3f(loc.dom, current[3]!, current[4]!, current[5]!);
      gl.uniform3f(loc.sec, current[6]!, current[7]!, current[8]!);
      gl.uniform3f(loc.acc, current[9]!, current[10]!, current[11]!);
      gl.uniform3f(loc.ter, current[12]!, current[13]!, current[14]!);
      gl.uniform3f(loc.hi, current[15]!, current[16]!, current[17]!);
      gl.uniform3f(loc.deep, current[18]!, current[19]!, current[20]!);
      gl.uniform3f(loc.shd, current[21]!, current[22]!, current[23]!);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    const shouldAnimate = () =>
      !disposed &&
      !pausedRef.current &&
      !(typeof document !== 'undefined' && document.visibilityState === 'hidden') &&
      !reducedMotionQuery?.matches;

    const tick = (ts: number) => {
      rafId = 0;
      if (!shouldAnimate()) return;
      const dt = lastTs ? Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000)) : 1 / 60;
      lastTs = ts;
      renderFrame(dt, false);
      rafId = requestAnimationFrame(tick);
    };

    const syncLoop = () => {
      if (disposed) return;
      if (shouldAnimate()) {
        if (!rafId) {
          lastTs = 0;
          rafId = requestAnimationFrame(tick);
        }
      } else {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (reducedMotionQuery?.matches && !pausedRef.current) {
          renderFrame(0, true);
        }
      }
    };

    drawSingleFrameRef.current = syncLoop;

    resize();
    renderFrame(0, true);
    activeCbRef.current?.(true);
    syncLoop();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        resize();
        if (!shouldAnimate()) renderFrame(0, false);
      });
      ro.observe(canvas);
    }

    const onVisibility = () => syncLoop();
    const onReducedMotion = () => syncLoop();
    const onContextLost = (e: Event) => {
      e.preventDefault();
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      activeCbRef.current?.(false);
    };

    document.addEventListener('visibilitychange', onVisibility);
    reducedMotionQuery?.addEventListener?.('change', onReducedMotion);
    canvas.addEventListener('webglcontextlost', onContextLost);

    return () => {
      disposed = true;
      drawSingleFrameRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      reducedMotionQuery?.removeEventListener?.('change', onReducedMotion);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="dab-canvas absolute inset-0 size-full"
      aria-hidden="true"
    />
  );
}
