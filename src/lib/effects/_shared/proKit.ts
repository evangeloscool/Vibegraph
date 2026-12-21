/**
 * Extra helpers used by the Photoshop / Lightroom style effects: HSL conversion, value noise,
 * bokeh, downsampling, palettes and dithering matrices.
 */
import { clamp, copyOf, hash01, luma, type Pix } from './kit';

// ---------------------------------------------------------------------------
// Colour-space helpers (0..1 floats)
// ---------------------------------------------------------------------------

/** RGB 0..255 → [h 0..360, s 0..1, l 0..1] written into out. */
export function rgbToHsl(r: number, g: number, b: number, out: Float64Array) {
  r /= 255;
  g /= 255;
  b /= 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  let h = 0;
  let s = 0;
  const d = mx - mn;
  if (d > 1e-6) {
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (mx === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  out[0] = h;
  out[1] = s;
  out[2] = l;
}

function hue2rgb(p: number, q: number, t: number) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

/** HSL → RGB 0..255 written into out[o..o+2]. */
export function hslToRgb(h: number, s: number, l: number, out: Pix, o: number) {
  h = (((h % 360) + 360) % 360) / 360;
  if (s <= 1e-6) {
    out[o] = out[o + 1] = out[o + 2] = l * 255;
    return;
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  out[o] = hue2rgb(p, q, h + 1 / 3) * 255;
  out[o + 1] = hue2rgb(p, q, h) * 255;
  out[o + 2] = hue2rgb(p, q, h - 1 / 3) * 255;
}

/** Hue in degrees and HSV saturation of an RGB pixel. */
export function hueSat(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  let h = 0;
  if (d > 1e-6) {
    if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (mx === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return [h, mx > 0 ? d / mx : 0, mx / 255];
}

export const hueDist = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/** Smooth 1D value noise in [0,1) along t (deterministic per seed/channel). */
export function noise1(t: number, c: number, seed: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const u = f * f * (3 - 2 * f);
  return hash01(i, 0, c, seed) * (1 - u) + hash01(i + 1, 0, c, seed) * u;
}

/** Mirror a coordinate back into [0, size). */
export function reflect(v: number, size: number): number {
  const period = size * 2;
  v = ((v % period) + period) % period;
  return v < size ? v : period - v;
}

// ---------------------------------------------------------------------------
// Kernels used by several tools
// ---------------------------------------------------------------------------

/** Luminance plane (0..255). */
export function lumaPlane(s: Pix, N: number): Float32Array {
  const Y = new Float32Array(N);
  for (let i = 0; i < N; i++) Y[i] = luma(s[i * 4], s[i * 4 + 1], s[i * 4 + 2]);
  return Y;
}

/** Adds a per-pixel luminance change to RGB (keeps colour, alpha copied). */
export function applyLumaDelta(s: Pix, before: Float32Array, after: Float32Array, limit = 255): Pix {
  const out = copyOf(s);
  for (let i = 0, o = 0; i < before.length; i++, o += 4) {
    const d = clamp(after[i] - before[i], -limit, limit);
    out[o] = s[o] + d;
    out[o + 1] = s[o + 1] + d;
    out[o + 2] = s[o + 2] + d;
  }
  return out;
}

/**
 * Square-to-quad projective map (Heckbert 1989): returns f(u,v) for u,v in 0..1 to the quad
 * TL, TR, BR, BL.
 */
export function squareToQuad(q: [number, number][]) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2,
    dx2 = x3 - x2,
    dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2,
    dy2 = y3 - y2,
    dy3 = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1 || 1e-9;
  const g = (dx3 * dy2 - dx2 * dy3) / det;
  const hh = (dx1 * dy3 - dx3 * dy1) / det;
  const a = x1 - x0 + g * x1,
    b = x3 - x0 + hh * x3,
    c = x0;
  const d = y1 - y0 + g * y1,
    e = y3 - y0 + hh * y3,
    f = y0;
  return (u: number, v: number, pt: Float64Array) => {
    const z = g * u + hh * v + 1;
    pt[0] = (a * u + b * v + c) / z;
    pt[1] = (d * u + e * v + f) / z;
  };
}

/** Box-average downsample of RGB into float planes (linear light if lin given). */
export function downsamplePlanes(s: Pix, w: number, h: number, f: number, lin?: Float32Array) {
  const sw = Math.ceil(w / f);
  const sh = Math.ceil(h / f);
  const planes = [new Float32Array(sw * sh), new Float32Array(sw * sh), new Float32Array(sw * sh)];
  const cnt = new Float32Array(sw * sh);
  for (let y = 0; y < h; y++) {
    const sy = (y / f) | 0;
    for (let x = 0; x < w; x++) {
      const si = sy * sw + ((x / f) | 0);
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) planes[c][si] += lin ? lin[o + c] : s[o + c];
      cnt[si]++;
    }
  }
  for (let i = 0; i < sw * sh; i++) {
    const k = cnt[i] > 0 ? 1 / cnt[i] : 0;
    planes[0][i] *= k;
    planes[1][i] *= k;
    planes[2][i] *= k;
  }
  return { planes, sw, sh };
}

/** Box-average downsample of one channel of an interleaved RGBA float buffer. */
export function downsampleChannel(
  src: Float32Array,
  w: number,
  h: number,
  f: number,
  c: number,
  sw: number,
  sh: number,
): Float32Array {
  const out = new Float32Array(sw * sh);
  const cnt = new Float32Array(sw * sh);
  for (let y = 0; y < h; y++) {
    const sy = (y / f) | 0;
    for (let x = 0; x < w; x++) {
      const si = sy * sw + ((x / f) | 0);
      out[si] += src[(y * w + x) * 4 + c];
      cnt[si]++;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= Math.max(1, cnt[i]);
  return out;
}

/** Bilinear sample of a float plane (pixel-centre convention). */
export function planeAt(p: Float32Array, w: number, h: number, x: number, y: number): number {
  x = clamp(x - 0.5, 0, w - 1);
  y = clamp(y - 0.5, 0, h - 1);
  const x0 = x | 0,
    y0 = y | 0;
  const x1 = Math.min(w - 1, x0 + 1),
    y1 = Math.min(h - 1, y0 + 1);
  const fx = x - x0,
    fy = y - y0;
  const a = p[y0 * w + x0] + (p[y0 * w + x1] - p[y0 * w + x0]) * fx;
  const b = p[y1 * w + x0] + (p[y1 * w + x1] - p[y1 * w + x0]) * fx;
  return a + (b - a) * fy;
}

/** Disc / hexagon bokeh blur of a float plane using per-row prefix sums: O(n x r). */
export function bokehPlane(src: Float32Array, w: number, h: number, r: number, hex: boolean): Float32Array {
  const ri = Math.max(1, Math.round(r));
  const half: number[] = [];
  for (let dy = -ri; dy <= ri; dy++) {
    const a = Math.abs(dy);
    let hw: number;
    if (hex) hw = a <= r / 2 ? r * 0.866 : (r - a) * 1.732;
    else hw = Math.sqrt(Math.max(0, r * r - dy * dy));
    half.push(Math.max(0, Math.floor(hw + 0.5)));
  }
  const W1 = w + 1;
  const pre = new Float64Array(W1 * h);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = 0; x < w; x++) {
      acc += src[y * w + x];
      pre[y * W1 + x + 1] = acc;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let cnt = 0;
      for (let k = 0; k < half.length; k++) {
        const yy = y + k - ri;
        if (yy < 0 || yy >= h) continue;
        const hw = half[k];
        const xa = x - hw < 0 ? 0 : x - hw;
        const xb = x + hw >= w ? w - 1 : x + hw;
        sum += pre[yy * W1 + xb + 1] - pre[yy * W1 + xa];
        cnt += xb - xa + 1;
      }
      out[y * w + x] = sum / cnt;
    }
  }
  return out;
}

/** Smooth 2D value-noise lattice (one octave), sampled per pixel with smoothstep weights. */
export function valueNoise(w: number, h: number, cell: number, seed: number, stretchX = 1): Float32Array {
  const cx = Math.max(1, cell * stretchX);
  const cy = Math.max(1, cell);
  const gw = Math.ceil(w / cx) + 2;
  const gh = Math.ceil(h / cy) + 2;
  const lat = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) lat[j * gw + i] = hash01(i, j, 7, seed);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = y / cy;
    const j = fy | 0;
    let ty = fy - j;
    ty = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < w; x++) {
      const fx = x / cx;
      const i = fx | 0;
      let tx = fx - i;
      tx = tx * tx * (3 - 2 * tx);
      const a = lat[j * gw + i] + (lat[j * gw + i + 1] - lat[j * gw + i]) * tx;
      const b = lat[(j + 1) * gw + i] + (lat[(j + 1) * gw + i + 1] - lat[(j + 1) * gw + i]) * tx;
      out[y * w + x] = a + (b - a) * ty;
    }
  }
  return out;
}

/** Soft round dab blended into out (alpha 0..1). */
export function dab(
  out: Pix,
  w: number,
  h: number,
  cx: number,
  cy: number,
  r: number,
  col: [number, number, number],
  alpha: number,
) {
  const x0 = Math.max(0, Math.floor(cx - r - 1)),
    x1 = Math.min(w - 1, Math.ceil(cx + r + 1));
  const y0 = Math.max(0, Math.floor(cy - r - 1)),
    y1 = Math.min(h - 1, Math.ceil(cy + r + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const a = alpha * clamp(r + 0.5 - d, 0, 1);
      if (a <= 0) continue;
      const o = (y * w + x) * 4;
      out[o] += (col[0] - out[o]) * a;
      out[o + 1] += (col[1] - out[o + 1]) * a;
      out[o + 2] += (col[2] - out[o + 2]) * a;
    }
  }
}

// ---------------------------------------------------------------------------
// Palettes for Dither
// ---------------------------------------------------------------------------

export const PALETTES: Record<string, [number, number, number][]> = {
  bw: [
    [0, 0, 0],
    [255, 255, 255],
  ],
  gray4: [
    [0, 0, 0],
    [85, 85, 85],
    [170, 170, 170],
    [255, 255, 255],
  ],
  gameboy: [
    [15, 56, 15],
    [48, 98, 48],
    [139, 172, 15],
    [155, 188, 15],
  ],
  cga: [
    [0, 0, 0],
    [85, 255, 255],
    [255, 85, 255],
    [255, 255, 255],
  ],
  rgb8: [
    [0, 0, 0],
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 255, 0],
    [0, 255, 255],
    [255, 0, 255],
    [255, 255, 255],
  ],
};

export const BAYER8 = (() => {
  const m = [[0]];
  let cur = m;
  for (let n2 = 1; n2 < 8; n2 *= 2) {
    const size = n2 * 2;
    const next: number[][] = Array.from({ length: size }, () => new Array(size).fill(0));
    for (let y = 0; y < n2; y++) {
      for (let x = 0; x < n2; x++) {
        const v = cur[y][x] * 4;
        next[y][x] = v;
        next[y][x + n2] = v + 2;
        next[y + n2][x] = v + 3;
        next[y + n2][x + n2] = v + 1;
      }
    }
    cur = next;
  }
  return cur;
})();
