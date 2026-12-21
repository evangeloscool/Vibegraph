/**
 * Shared building blocks for every effect in src/lib/effects/: parameter helpers (n, choice, color, num, str),
 * the FilterDef type, and fast image kernels (blurs, guided filter, Kuwahara, median, Sobel, warps).
 */

export type ParamValue = number | string;

export interface NumberParam {
  key: string;
  label: string;
  type: 'number';
  min: number;
  max: number;
  step?: number;
  unit?: string;
  def: number;
  /** Set by the effect's own panel, not shown as a slider or offered to the AI. */
  hidden?: boolean;
}
export interface ChoiceParam {
  key: string;
  label: string;
  type: 'choice';
  options: { value: string; label: string }[];
  def: string;
}
export interface ColorParam {
  key: string;
  label: string;
  type: 'color';
  def: string;
}
export type ParamSpec = NumberParam | ChoiceParam | ColorParam;

export type ToolCategory =
  'blur' | 'sharpen' | 'noise' | 'artistic' | 'stylize' | 'pixelate' | 'distort' | 'color' | 'light' | 'retouch';

export const CATEGORY_META: Record<ToolCategory, { label: string; accent: string }> = {
  blur: { label: 'Blur', accent: '#60a5fa' },
  sharpen: { label: 'Sharpen', accent: '#a3e635' },
  noise: { label: 'Noise', accent: '#94a3b8' },
  artistic: { label: 'Artistic', accent: '#f472b6' },
  stylize: { label: 'Stylize', accent: '#c084fc' },
  pixelate: { label: 'Pixelate', accent: '#fb923c' },
  distort: { label: 'Distort', accent: '#2dd4bf' },
  color: { label: 'Color', accent: '#facc15' },
  light: { label: 'Light', accent: '#fbbf24' },
  retouch: { label: 'Retouch & Lens', accent: '#34d399' },
};

export interface FilterEnv {
  /** Multiplier for pixel-sized params (1 at preview resolution). */
  scale: number;
  seed: number;
  /** Id of the .cube LUT for the hidden 'lut' effect. */
  lut?: string;
}

export type Pix = Uint8ClampedArray;
export type Params = Record<string, ParamValue>;

export interface FilterDef {
  id: string;
  name: string;
  category: ToolCategory;
  summary: string;
  keywords: string[];
  related: string[];
  params: ParamSpec[];
  run: (src: Pix, w: number, h: number, p: Params, env: FilterEnv) => Pix;
  /** Effects Wiki page extras (optional). */
  wiki?: EffectWiki;
  /**
   * On-canvas pin: param keys (0..100 %) for the effect's position, and optionally a size
   * param (its % of the shorter side is shown as a ring) and an angle param (degrees).
   */
  handle?: EffectHandle;
}

/**
 * On-canvas pins for an effect (drag to change its params):
 *  - 'point' (default): position pin (x, y in %), optional size ring and direction knob;
 *  - 'line': a line through (x ?? 50 %, y) at `angle`, with a band of `band` % of the height;
 *  - 'dial': a direction arrow at (x, y) or the centre; `length` = arrow length in px;
 *  - 'axis': draggable mirror lines at x (vertical) and/or y (horizontal), per `axes`.
 */
interface EffectHandle {
  kind?: 'point' | 'line' | 'dial' | 'axis';
  x?: string;
  y?: string;
  size?: string;
  angle?: string;
  /** Size % of the short (default) or long side. */
  sizeBase?: 'short' | 'long';
  band?: string;
  length?: string;
  /** The angle param counts counter-clockwise with y up (maths convention). */
  angleUp?: boolean;
  axes?: (p: Params) => { v: boolean; h: boolean };
  /** Show the pins only when this holds (e.g. a mode that uses them). */
  when?: (p: Params) => boolean;
}

interface EffectWiki {
  /** "Good for" line on the Wiki page. */
  goodFor?: string;
  /** Settings for the preview when the defaults show nothing, with the caption. */
  preview?: { values: Record<string, number | string>; note: string };
  /** Repair effects: makes the damaged "before" image the preview starts from. */
  previewBefore?: (src: ImageData) => ImageData;
  /** Fine-detail effects: the preview opens on a close-up. */
  closeUp?: boolean;
}

export type ToolTarget = 'photo' | 'object' | 'background';

export interface FilterInstance {
  uid: string;
  tool: string;
  enabled: boolean;
  params: Params;
  /** 0..100 blend of the tool result over its input. */
  opacity: number;
  target: ToolTarget;
  objectId: string | null;
  /** Where the effect applies and how it blends (optional; whole photo, normal when missing). */
  place?: Partial<import('./placement').Placement>;
  /** The 'lut' effect only: which imported .cube LUT it applies. */
  lutId?: string;
}

// ---------------------------------------------------------------------------
// Param helpers
// ---------------------------------------------------------------------------

export const n = (
  key: string,
  label: string,
  min: number,
  max: number,
  def: number,
  extra: Partial<NumberParam> = {},
): NumberParam => ({
  key,
  label,
  type: 'number',
  min,
  max,
  def,
  ...extra,
});
export const choice = (key: string, label: string, opts: [string, string][], def: string): ChoiceParam => ({
  key,
  label,
  type: 'choice',
  options: opts.map(([value, l]) => ({ value, label: l })),
  def,
});
export const color = (key: string, label: string, def: string): ColorParam => ({ key, label, type: 'color', def });

export function num(p: Params, k: string, d: number): number {
  const v = p[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}
export function str(p: Params, k: string, d: string): string {
  const v = p[k];
  return typeof v === 'string' && v ? v : d;
}
export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [255, 255, 255];
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const smooth = (t: number) => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};
export const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/**
 * Deterministic value in [0,1) for a pixel/channel/seed: the inputs are folded together with
 * odd multipliers and finished with the MurmurHash3 32-bit finaliser (public domain).
 */
export function hash01(x: number, y: number, c: number, seed: number): number {
  let h = (Math.imul(x | 0, 0x27d4eb2f) + Math.imul(y | 0, 0x165667b1) + Math.imul((c | 0) + 1, 0x61c88647)) | 0;
  h ^= Math.imul(seed | 0, 0x1b873593);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 8) / 16777216;
}

export function copyOf(src: Pix): Pix {
  return new Uint8ClampedArray(src);
}

// ---------------------------------------------------------------------------
// Core kernels
// ---------------------------------------------------------------------------

/** Running-sum box blur of the RGB channels of an interleaved RGBA float buffer, horizontal. */
function boxH(src: Float32Array, dst: Float32Array, w: number, h: number, r: number) {
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[row + clamp(k, 0, w - 1) * 4 + c];
      for (let x = 0; x < w; x++) {
        dst[row + x * 4 + c] = sum * inv;
        const xa = x + r + 1 >= w ? w - 1 : x + r + 1;
        const xs = x - r < 0 ? 0 : x - r;
        sum += src[row + xa * 4 + c] - src[row + xs * 4 + c];
      }
    }
  }
}

function boxV(src: Float32Array, dst: Float32Array, w: number, h: number, r: number) {
  const inv = 1 / (2 * r + 1);
  const stride = w * 4;
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 3; c++) {
      const col = x * 4 + c;
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[clamp(k, 0, h - 1) * stride + col];
      for (let y = 0; y < h; y++) {
        dst[y * stride + col] = sum * inv;
        const ya = y + r + 1 >= h ? h - 1 : y + r + 1;
        const ys = y - r < 0 ? 0 : y - r;
        sum += src[ya * stride + col] - src[ys * stride + col];
      }
    }
  }
}

function boxesForGauss(sigma: number, count = 3): number[] {
  const wIdeal = Math.sqrt((12 * sigma * sigma) / count + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const mIdeal = (12 * sigma * sigma - count * wl * wl - 4 * count * wl - 3 * count) / (-4 * wl - 4);
  const m = Math.round(mIdeal);
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(Math.max(0, ((i < m ? wl : wu) - 1) / 2));
  return out;
}

/** Gaussian blur (3 box passes each way) returning a float RGBA buffer (alpha copied). */
export function gaussianF(src: Pix | Float32Array, w: number, h: number, sigma: number): Float32Array {
  const a = new Float32Array(src);
  if (sigma < 0.3) return a;
  const b = new Float32Array(a.length);
  for (const r of boxesForGauss(sigma)) {
    if (r < 1) continue;
    boxH(a, b, w, h, r);
    boxV(b, a, w, h, r);
  }
  return a;
}

export function gaussianPix(src: Pix, w: number, h: number, sigma: number): Pix {
  if (sigma < 0.3) return copyOf(src);
  const f = gaussianF(src, w, h, sigma);
  const out = new Uint8ClampedArray(src.length);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = f[i];
    out[i + 1] = f[i + 1];
    out[i + 2] = f[i + 2];
    out[i + 3] = src[i + 3];
  }
  return out;
}

/** Single-plane box mean with clamped edges. */
function boxPlane(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[row + clamp(k, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum * inv;
      sum += src[row + (x + r + 1 >= w ? w - 1 : x + r + 1)] - src[row + (x - r < 0 ? 0 : x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += tmp[clamp(k, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum * inv;
      sum += tmp[(y + r + 1 >= h ? h - 1 : y + r + 1) * w + x] - tmp[(y - r < 0 ? 0 : y - r) * w + x];
    }
  }
  return out;
}

export function gaussianPlane(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  let cur = src;
  if (sigma < 0.3) return new Float32Array(src);
  for (const r of boxesForGauss(sigma)) if (r >= 1) cur = boxPlane(cur, w, h, r);
  return cur === src ? new Float32Array(src) : cur;
}

/** Self-guided filter per channel (He et al.): edge-preserving smoothing in O(n). */
export function guidedRGBA(src: Pix, w: number, h: number, r: number, eps: number): Pix {
  const N = w * h;
  const out = new Uint8ClampedArray(src.length);
  const I = new Float32Array(N);
  const II = new Float32Array(N);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < N; i++) {
      const v = src[i * 4 + c];
      I[i] = v;
      II[i] = v * v;
    }
    const mI = boxPlane(I, w, h, r);
    const mII = boxPlane(II, w, h, r);
    const A = new Float32Array(N);
    const B = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const varI = mII[i] - mI[i] * mI[i];
      const a = varI / (varI + eps);
      A[i] = a;
      B[i] = mI[i] - a * mI[i];
    }
    const mA = boxPlane(A, w, h, r);
    const mB = boxPlane(B, w, h, r);
    for (let i = 0; i < N; i++) out[i * 4 + c] = mA[i] * I[i] + mB[i];
  }
  for (let i = 3; i < src.length; i += 4) out[i] = src[i];
  return out;
}

/** Bilinear sample with clamped edges into out[o..o+3]. */
export function sampleBilinear(
  src: Pix,
  w: number,
  h: number,
  x: number,
  y: number,
  out: Pix | Float32Array,
  o: number,
) {
  x -= 0.5;
  y -= 0.5;
  if (x < 0) x = 0;
  else if (x > w - 1) x = w - 1;
  if (y < 0) y = 0;
  else if (y > h - 1) y = h - 1;
  const x0 = x | 0;
  const y0 = y | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const fx = x - x0;
  const fy = y - y0;
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  for (let c = 0; c < 4; c++) {
    out[o + c] = src[i00 + c] * w00 + src[i10 + c] * w10 + src[i01 + c] * w01 + src[i11 + c] * w11;
  }
}

/** Inverse-mapping distortion: for each output pixel, f writes the source point into pt. */
export function remap(src: Pix, w: number, h: number, f: (x: number, y: number, pt: Float64Array) => void): Pix {
  const out = new Uint8ClampedArray(src.length);
  const pt = new Float64Array(2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      f(x + 0.5, y + 0.5, pt);
      sampleBilinear(src, w, h, pt[0], pt[1], out, (y * w + x) * 4);
    }
  }
  return out;
}

/** Summed-area tables of R, G, B, luma and luma² (Float64, (w+1)x(h+1)). */
function buildSat(src: Pix, w: number, h: number) {
  const W = w + 1;
  const size = W * (h + 1);
  const R = new Float64Array(size);
  const G = new Float64Array(size);
  const B = new Float64Array(size);
  const L = new Float64Array(size);
  const L2 = new Float64Array(size);
  for (let y = 0; y < h; y++) {
    let sr = 0,
      sg = 0,
      sb = 0,
      sl = 0,
      sl2 = 0;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = src[i],
        g = src[i + 1],
        b = src[i + 2];
      const l = luma(r, g, b);
      sr += r;
      sg += g;
      sb += b;
      sl += l;
      sl2 += l * l;
      const o = (y + 1) * W + x + 1;
      const u = y * W + x + 1;
      R[o] = R[u] + sr;
      G[o] = G[u] + sg;
      B[o] = B[u] + sb;
      L[o] = L[u] + sl;
      L2[o] = L2[u] + sl2;
    }
  }
  return { R, G, B, L, L2, W };
}

/** Generalised 4-quadrant Kuwahara filter (painterly smoothing), O(n) via SATs. */
export function kuwahara(src: Pix, w: number, h: number, r: number): Pix {
  const { R, G, B, L, L2, W } = buildSat(src, w, h);
  const out = new Uint8ClampedArray(src.length);
  const rect = (T: Float64Array, x0: number, y0: number, x1: number, y1: number) =>
    T[(y1 + 1) * W + x1 + 1] - T[y0 * W + x1 + 1] - T[(y1 + 1) * W + x0] + T[y0 * W + x0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let best = Infinity;
      let br = 0,
        bg = 0,
        bb = 0;
      for (let q = 0; q < 4; q++) {
        const x0 = q & 1 ? x : Math.max(0, x - r);
        const x1 = q & 1 ? Math.min(w - 1, x + r) : x;
        const y0 = q & 2 ? y : Math.max(0, y - r);
        const y1 = q & 2 ? Math.min(h - 1, y + r) : y;
        const cnt = (x1 - x0 + 1) * (y1 - y0 + 1);
        const ml = rect(L, x0, y0, x1, y1) / cnt;
        const v = rect(L2, x0, y0, x1, y1) / cnt - ml * ml;
        if (v < best) {
          best = v;
          br = rect(R, x0, y0, x1, y1) / cnt;
          bg = rect(G, x0, y0, x1, y1) / cnt;
          bb = rect(B, x0, y0, x1, y1) / cnt;
        }
      }
      const i = (y * w + x) * 4;
      out[i] = br;
      out[i + 1] = bg;
      out[i + 2] = bb;
      out[i + 3] = src[i + 3];
    }
  }
  return out;
}

/** Huang sliding-histogram median per channel; with threshold, only outliers are replaced. */
export function medianRGBA(src: Pix, w: number, h: number, r: number, threshold = -1): Pix {
  const out = copyOf(src);
  const hist = new Int32Array(256);
  const half = ((2 * r + 1) * (2 * r + 1)) >> 1;
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < h; y++) {
      hist.fill(0);
      for (let dy = -r; dy <= r; dy++) {
        const yy = clamp(y + dy, 0, h - 1) * w;
        for (let dx = -r; dx <= r; dx++) hist[src[(yy + clamp(dx, 0, w - 1)) * 4 + c]]++;
      }
      let mdn = 0;
      let lt = 0;
      while (lt + hist[mdn] <= half) lt += hist[mdn++];
      for (let x = 0; x < w; x++) {
        if (x > 0) {
          const xs = clamp(x - r - 1, 0, w - 1);
          const xa = clamp(x + r, 0, w - 1);
          for (let dy = -r; dy <= r; dy++) {
            const yy = clamp(y + dy, 0, h - 1) * w;
            const vo = src[(yy + xs) * 4 + c];
            hist[vo]--;
            if (vo < mdn) lt--;
            const vi = src[(yy + xa) * 4 + c];
            hist[vi]++;
            if (vi < mdn) lt++;
          }
          if (lt > half) {
            while (lt > half) {
              mdn--;
              lt -= hist[mdn];
            }
          } else {
            while (lt + hist[mdn] <= half) lt += hist[mdn++];
          }
        }
        const i = (y * w + x) * 4 + c;
        if (threshold < 0 || Math.abs(src[i] - mdn) > threshold) out[i] = mdn;
      }
    }
  }
  return out;
}

export function sobelLuma(src: Pix, w: number, h: number): Float32Array {
  const N = w * h;
  const L = new Float32Array(N);
  for (let i = 0; i < N; i++) L[i] = luma(src[i * 4], src[i * 4 + 1], src[i * 4 + 2]);
  const E = new Float32Array(N);
  for (let y = 0; y < h; y++) {
    const ym = (y > 0 ? y - 1 : 0) * w;
    const y0 = y * w;
    const yp = (y < h - 1 ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < w - 1 ? x + 1 : w - 1;
      const gx = L[ym + xp] + 2 * L[y0 + xp] + L[yp + xp] - L[ym + xm] - 2 * L[y0 + xm] - L[yp + xm];
      const gy = L[yp + xm] + 2 * L[yp + x] + L[yp + xp] - L[ym + xm] - 2 * L[ym + x] - L[ym + xp];
      E[y0 + x] = Math.sqrt(gx * gx + gy * gy) / 4;
    }
  }
  return E;
}

/** Jittered-grid seeds for Crystallize / Pointillize (one random point per grid cell). */
export function cellSeeds(w: number, h: number, cs: number, seed: number) {
  const gw = Math.ceil(w / cs) + 1;
  const gh = Math.ceil(h / cs) + 1;
  const sx = new Float32Array(gw * gh);
  const sy = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const k = gy * gw + gx;
      sx[k] = (gx + 0.15 + 0.7 * hash01(gx, gy, 1, seed)) * cs;
      sy[k] = (gy + 0.15 + 0.7 * hash01(gx, gy, 2, seed)) * cs;
    }
  }
  return { gw, gh, sx, sy };
}

export function nearestSeed(x: number, y: number, cs: number, g: ReturnType<typeof cellSeeds>): [number, number] {
  const cx = Math.floor(x / cs);
  const cy = Math.floor(y / cs);
  let best = -1;
  let bd = Infinity;
  for (let dy = -1; dy <= 1; dy++) {
    const yy = cy + dy;
    if (yy < 0 || yy >= g.gh) continue;
    for (let dx = -1; dx <= 1; dx++) {
      const xx = cx + dx;
      if (xx < 0 || xx >= g.gw) continue;
      const k = yy * g.gw + xx;
      const ddx = g.sx[k] - x;
      const ddy = g.sy[k] - y;
      const d = ddx * ddx + ddy * ddy;
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
  }
  return [best, bd];
}

/** Per-channel Sobel magnitude (0..~1020) into out, edges clamped; no closures in the hot loop. */
export function sobelRGB(s: Pix, w: number, h: number, each: (o: number, c: number, mag: number) => void) {
  for (let y = 0; y < h; y++) {
    const rm = (y > 0 ? y - 1 : 0) * w,
      r0 = y * w,
      rp = (y < h - 1 ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      const xm = x > 0 ? x - 1 : 0,
        xp = x < w - 1 ? x + 1 : w - 1;
      const a = (rm + xm) * 4,
        b = (rm + x) * 4,
        c2 = (rm + xp) * 4;
      const d = (r0 + xm) * 4,
        f = (r0 + xp) * 4;
      const g = (rp + xm) * 4,
        hh = (rp + x) * 4,
        k = (rp + xp) * 4;
      const o = (r0 + x) * 4;
      for (let c = 0; c < 3; c++) {
        const gx = s[c2 + c] + 2 * s[f + c] + s[k + c] - s[a + c] - 2 * s[d + c] - s[g + c];
        const gy = s[g + c] + 2 * s[hh + c] + s[k + c] - s[a + c] - 2 * s[b + c] - s[c2 + c];
        each(o, c, Math.sqrt(gx * gx + gy * gy));
      }
    }
  }
}

export function screenBlend(a: number, b: number) {
  return 255 - ((255 - a) * (255 - b)) / 255;
}
