/**
 * Adjustment layers: a colour or tone change that applies to everything below it in the layer stack
 * (inside its group, or only the layer below when clipped), shaped by its mask, opacity and blend mode.
 * Like Photoshop's, they never change transparency: out = below + (blend(below, adjusted) − below) × mask × opacity.
 */
import { channel as customChannel, isCustomBlend } from './customBlend';
import { getLut, sampleLut } from '../color/lut';
import type { CurvePoint } from '../studio.svelte';

export type AdjustKind =
  | 'brightness'
  | 'levels'
  | 'curves'
  | 'exposure'
  | 'vibrance'
  | 'hueSat'
  | 'colorBalance'
  | 'blackWhite'
  | 'photoFilter'
  | 'invert'
  | 'posterize'
  | 'threshold'
  | 'gradientMap'
  | 'selective'
  | 'channelMixer'
  | 'lookup';

/** Channel Mixer source amounts for one output channel: red, green, blue (−200..200 %), constant (−200..200 %). */
export type Mix4 = [number, number, number, number];
export interface ChannelMix {
  red: Mix4;
  green: Mix4;
  blue: Mix4;
  gray: Mix4;
}

/** Selective Color ranges, in Photoshop's order. */
export const SEL_RANGES = [
  'reds',
  'yellows',
  'greens',
  'cyans',
  'blues',
  'magentas',
  'whites',
  'neutrals',
  'blacks',
] as const;
export type SelRange = (typeof SEL_RANGES)[number];
/** Cyan, magenta, yellow, black: −100..100 (% of ink added or taken away). */
export type Cmyk4 = [number, number, number, number];

export interface LevelsChannel {
  inBlack: number; // 0..255
  inWhite: number;
  gamma: number; // 0.1..9.99
  outBlack: number;
  outWhite: number;
}
interface HueRange {
  a: number;
  b: number;
  c: number;
  d: number;
  hue: number;
  saturation: number;
  lightness: number;
}
export type Tone3 = [number, number, number]; // cyan–red, magenta–green, yellow–blue, −100..100

export interface AdjustSpec {
  kind: AdjustKind;
  brightness?: number; // −150..150
  /** Photoshop's "Use Legacy" brightness / contrast (a straight line through mid-grey). */
  legacy?: boolean;
  contrast?: number; // −50..100
  /** Levels: master, red, green, blue. */
  levels?: [LevelsChannel, LevelsChannel, LevelsChannel, LevelsChannel];
  curves?: { rgb: CurvePoint[]; r: CurvePoint[]; g: CurvePoint[]; b: CurvePoint[] };
  exposure?: number; // stops −5..5
  offset?: number; // −0.5..0.5
  gammaCorrection?: number; // 0.1..9.99
  vibrance?: number; // −100..100
  saturation?: number; // −100..100
  hue?: number; // −180..180 (colorize: 0..360)
  lightness?: number; // −100..100
  colorize?: boolean;
  /**
   * Hue/Saturation per-colour changes from Photoshop (reds, yellows, greens, cyans, blues, magentas):
   * a..d are the range's hues in degrees (full effect from b to c, fading out to a and d).
   */
  hueRanges?: HueRange[];
  balance?: { shadows: Tone3; midtones: Tone3; highlights: Tone3 };
  preserveLuminosity?: boolean;
  bw?: { reds: number; yellows: number; greens: number; cyans: number; blues: number; magentas: number }; // −200..300
  tint?: string | null;
  color?: string;
  density?: number; // 0..100
  steps?: number; // posterize 2..255
  level?: number; // threshold 1..255
  stops?: { pos: number; color: string }[];
  reverse?: boolean;
  /** Selective Color: ink changes per colour range. */
  selective?: Record<SelRange, Cmyk4>;
  /** Selective Color: absolute (ink added as a flat amount) instead of relative (in proportion to the ink there). */
  absolute?: boolean;
  /** Channel Mixer: how much of each source channel goes into each output channel. */
  mixer?: ChannelMix;
  /** Channel Mixer: one grey output (from mixer.gray) instead of three channels. */
  monochrome?: boolean;
  /** Color Lookup: the LUT (color/lut.ts library id) and its name (shown when the LUT is missing). */
  lutId?: string | null;
  lutName?: string;
}

export const ADJUST_KINDS: { kind: AdjustKind; label: string }[] = [
  { kind: 'brightness', label: 'Brightness/Contrast' },
  { kind: 'levels', label: 'Levels' },
  { kind: 'curves', label: 'Curves' },
  { kind: 'exposure', label: 'Exposure' },
  { kind: 'vibrance', label: 'Vibrance' },
  { kind: 'hueSat', label: 'Hue/Saturation' },
  { kind: 'colorBalance', label: 'Color Balance' },
  { kind: 'blackWhite', label: 'Black & White' },
  { kind: 'photoFilter', label: 'Photo Filter' },
  { kind: 'invert', label: 'Invert' },
  { kind: 'posterize', label: 'Posterize' },
  { kind: 'threshold', label: 'Threshold' },
  { kind: 'gradientMap', label: 'Gradient Map' },
  { kind: 'selective', label: 'Selective Color' },
  { kind: 'channelMixer', label: 'Channel Mixer' },
  { kind: 'lookup', label: 'Color Lookup' },
];
export const adjustLabel = (k: AdjustKind) => ADJUST_KINDS.find((a) => a.kind === k)?.label ?? 'Adjustment';

/** Photoshop's default Hue/Saturation colour ranges (reds … magentas), no change. */
export function defaultHueRanges(): HueRange[] {
  return [
    [315, 345, 15, 45],
    [15, 45, 75, 105],
    [75, 105, 135, 165],
    [135, 165, 195, 225],
    [195, 225, 255, 285],
    [255, 285, 315, 345],
  ].map(([a, b, c, d]) => ({ a, b, c, d, hue: 0, saturation: 0, lightness: 0 }));
}

const lvl = (): LevelsChannel => ({ inBlack: 0, inWhite: 255, gamma: 1, outBlack: 0, outWhite: 255 });
const line = (): CurvePoint[] => [
  { x: 0, y: 0 },
  { x: 1, y: 1 },
];

export function defaultAdjust(kind: AdjustKind): AdjustSpec {
  switch (kind) {
    case 'brightness':
      return { kind, brightness: 0, contrast: 0 };
    case 'levels':
      return { kind, levels: [lvl(), lvl(), lvl(), lvl()] };
    case 'curves':
      return { kind, curves: { rgb: line(), r: line(), g: line(), b: line() } };
    case 'exposure':
      return { kind, exposure: 0, offset: 0, gammaCorrection: 1 };
    case 'vibrance':
      return { kind, vibrance: 0, saturation: 0 };
    case 'hueSat':
      return { kind, hue: 0, saturation: 0, lightness: 0, colorize: false };
    case 'colorBalance':
      return {
        kind,
        balance: { shadows: [0, 0, 0], midtones: [0, 0, 0], highlights: [0, 0, 0] },
        preserveLuminosity: true,
      };
    case 'blackWhite':
      return { kind, bw: { reds: 40, yellows: 60, greens: 40, cyans: 60, blues: 20, magentas: 80 }, tint: null };
    case 'photoFilter':
      return { kind, color: '#ec8a00', density: 25, preserveLuminosity: true };
    case 'invert':
      return { kind };
    case 'posterize':
      return { kind, steps: 4 };
    case 'threshold':
      return { kind, level: 128 };
    case 'gradientMap':
      return {
        kind,
        stops: [
          { pos: 0, color: '#000000' },
          { pos: 1, color: '#ffffff' },
        ],
        reverse: false,
      };
    case 'selective':
      return {
        kind,
        selective: Object.fromEntries(SEL_RANGES.map((r) => [r, [0, 0, 0, 0]])) as unknown as Record<SelRange, Cmyk4>,
        absolute: false,
      };
    case 'channelMixer':
      return {
        kind,
        mixer: { red: [100, 0, 0, 0], green: [0, 100, 0, 0], blue: [0, 0, 100, 0], gray: [40, 40, 20, 0] },
        monochrome: false,
      };
    case 'lookup':
      return { kind, lutId: null, lutName: '' };
  }
}

export const cloneAdjust = (a?: AdjustSpec): AdjustSpec | undefined =>
  a ? (JSON.parse(JSON.stringify(a)) as AdjustSpec) : undefined;

// ---------------------------------------------------------------------------
// colour helpers (0..1)
// ---------------------------------------------------------------------------

export function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const v =
    h.length === 3
      ? h
          .split('')
          .map((c) => c + c)
          .join('')
      : h.padEnd(6, '0');
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}
const lum = (r: number, g: number, b: number) => 0.3 * r + 0.59 * g + 0.11 * b;
function clipColor(c: number[]): number[] {
  const l = lum(c[0], c[1], c[2]);
  const n = Math.min(c[0], c[1], c[2]),
    x = Math.max(c[0], c[1], c[2]);
  let o = c;
  if (n < 0) o = o.map((v) => l + ((v - l) * l) / (l - n || 1e-9));
  if (x > 1) o = o.map((v) => l + ((v - l) * (1 - l)) / (x - l || 1e-9));
  return o;
}
function setLum(c: number[], l: number): number[] {
  const d = l - lum(c[0], c[1], c[2]);
  return clipColor([c[0] + d, c[1] + d, c[2] + d]);
}
const sat = (c: number[]) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
function setSat(c: number[], s: number): number[] {
  const idx = [0, 1, 2].sort((a, b) => c[a] - c[b]);
  const [mn, md, mx] = idx;
  const o = [0, 0, 0];
  if (c[mx] > c[mn]) {
    o[md] = ((c[md] - c[mn]) * s) / (c[mx] - c[mn]);
    o[mx] = s;
  }
  o[mn] = 0;
  return o;
}
function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b),
    mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s,
    p = 2 * l - q;
  const f = (t: number) => {
    t = ((t % 1) + 1) % 1;
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

// ---------------------------------------------------------------------------
// the adjustment as a pixel function
// ---------------------------------------------------------------------------

type Px = (r: number, g: number, b: number, out: Float64Array) => void; // 0..255 in, 0..1 out

/**
 * Photoshop's Brightness / Contrast, ported from psd-tools (MIT, reverse-engineered from Photoshop):
 * contrast = a natural spline through 4 points, brightness = a polynomial bend applied along the
 * diagonal. Legacy = a straight line through mid-grey.
 */
function brightnessContrastLut(brightness: number, contrast: number, legacy: boolean): Float32Array {
  const out = new Float32Array(256);
  if (legacy) {
    const shift = brightness / 255,
      pivot = 127 / 255;
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      out[i] = clamp01(
        contrast > 0
          ? (t + shift - pivot) * (100 / Math.max(100 - contrast, 1e-9)) + pivot
          : (t - pivot) * ((100 + contrast) / 100) + pivot + shift,
      );
    }
    return out;
  }
  const b = brightness / 150,
    c = contrast / 100;
  const N = 1024;
  const xs = [0, 63 / 255, 191 / 255, 1];
  const ys = [0, xs[1] - c * (25 / 255), xs[2] + c * (25 / 255), 1];
  const spline = naturalSpline(xs, ys);
  const pol = (a: number, x: number, r: number) => a * Math.pow(x, r);
  const ab = Math.abs(b);
  const xr = new Float64Array(N + 1),
    yr = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const h =
      0.5 *
      (ab * (pol(1.65, t, 0.35) + pol(-1, t, 10)) + (1 - ab) * (pol(1.96, t, 0.4) + pol(1, t, 4)) + pol(1, t, 1.25));
    const bs = b * t * (1 - t) * h;
    // the brightness bend runs along the diagonal: rotate it 45°
    xr[i] = t - bs;
    yr[i] = spline(t) + bs;
  }
  // read the rotated curve back at even steps (np.interp: clamps at the ends)
  let j = 0;
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    while (j < N - 1 && xr[j + 1] < t) j++;
    let v: number;
    if (t <= xr[0]) v = yr[0];
    else if (t >= xr[N]) v = yr[N];
    else {
      const span = xr[j + 1] - xr[j];
      v = span > 1e-12 ? yr[j] + ((t - xr[j]) / span) * (yr[j + 1] - yr[j]) : yr[j + 1];
    }
    out[i] = clamp01(v);
  }
  return out;
}

/** Natural cubic spline through points (xs increasing). */
function naturalSpline(xs: number[], ys: number[]): (x: number) => number {
  const n = xs.length - 1;
  const h = xs.slice(1).map((x, i) => x - xs[i]);
  const al = new Array(n + 1).fill(0);
  for (let i = 1; i < n; i++) al[i] = (3 / h[i]) * (ys[i + 1] - ys[i]) - (3 / h[i - 1]) * (ys[i] - ys[i - 1]);
  const l = new Array(n + 1).fill(1),
    mu = new Array(n + 1).fill(0),
    z = new Array(n + 1).fill(0);
  for (let i = 1; i < n; i++) {
    l[i] = 2 * (xs[i + 1] - xs[i - 1]) - h[i - 1] * mu[i - 1];
    mu[i] = h[i] / l[i];
    z[i] = (al[i] - h[i - 1] * z[i - 1]) / l[i];
  }
  const cc = new Array(n + 1).fill(0),
    bb = new Array(n).fill(0),
    dd = new Array(n).fill(0);
  for (let j = n - 1; j >= 0; j--) {
    cc[j] = z[j] - mu[j] * cc[j + 1];
    bb[j] = (ys[j + 1] - ys[j]) / h[j] - (h[j] * (cc[j + 1] + 2 * cc[j])) / 3;
    dd[j] = (cc[j + 1] - cc[j]) / (3 * h[j]);
  }
  return (x) => {
    let i = n - 1;
    while (i > 0 && x < xs[i]) i--;
    const d = x - xs[i];
    return ys[i] + bb[i] * d + cc[i] * d * d + dd[i] * d * d * d;
  };
}

function lutFn(make: (c: 0 | 1 | 2, x: number) => number): Px {
  const L = [0, 1, 2].map((c) => {
    const t = new Float32Array(256);
    for (let i = 0; i < 256; i++) t[i] = clamp01(make(c as 0 | 1 | 2, i / 255));
    return t;
  });
  return (r, g, b, o) => {
    o[0] = L[0][r];
    o[1] = L[1][g];
    o[2] = L[2][b];
  };
}

function levelsMap(ch: LevelsChannel, x: number) {
  const span = Math.max(1, ch.inWhite - ch.inBlack);
  let v = clamp01((x * 255 - ch.inBlack) / span);
  v = v ** (1 / Math.max(0.01, ch.gamma));
  return (ch.outBlack + v * (ch.outWhite - ch.outBlack)) / 255;
}

/**
 * Curve through points as Photoshop draws it: a natural cubic spline, flat before the first and after the
 * last point. 256 entries, 0..255.
 */
export function psCurveLut(points: CurvePoint[]): Uint8Array {
  const lut = new Uint8Array(256);
  const pts = [...points].filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)).sort((a, b) => a.x - b.x);
  // drop points sharing an x (the later one wins)
  const P: CurvePoint[] = [];
  for (const p of pts) {
    if (P.length && Math.abs(P[P.length - 1].x - p.x) < 1e-6) P[P.length - 1] = p;
    else P.push(p);
  }
  if (P.length < 2) {
    for (let i = 0; i < 256; i++) lut[i] = i;
    return lut;
  }
  const n = P.length;
  const xs = P.map((p) => p.x),
    ys = P.map((p) => p.y);
  // second derivatives (natural spline: zero at both ends)
  const y2 = new Float64Array(n),
    u = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) {
    const sig = (xs[i] - xs[i - 1]) / (xs[i + 1] - xs[i - 1]);
    const p = sig * y2[i - 1] + 2;
    y2[i] = (sig - 1) / p;
    const d = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]) - (ys[i] - ys[i - 1]) / (xs[i] - xs[i - 1]);
    u[i] = ((6 * d) / (xs[i + 1] - xs[i - 1]) - sig * u[i - 1]) / p;
  }
  for (let k = n - 2; k >= 0; k--) y2[k] = y2[k] * y2[k + 1] + u[k];
  let k = 0;
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let y: number;
    if (x <= xs[0]) y = ys[0];
    else if (x >= xs[n - 1]) y = ys[n - 1];
    else {
      while (k < n - 2 && x > xs[k + 1]) k++;
      const h = xs[k + 1] - xs[k];
      const a = (xs[k + 1] - x) / h,
        b = (x - xs[k]) / h;
      y = a * ys[k] + b * ys[k + 1] + (((a * a * a - a) * y2[k] + (b * b * b - b) * y2[k + 1]) * h * h) / 6;
    }
    lut[i] = Math.max(0, Math.min(255, Math.round(y * 255)));
  }
  return lut;
}

/**
 * How two Hue/Saturation colour-range saturation changes combine (x = so far, y = this range's), −1..1.
 * Measured in Photoshop on a 21×21 grid by psd-tools (MIT licence); bilinear in between.
 */
const SAT_GRID = new Int8Array([
  -100, -100, -100, -100, -100, -100, -100, -100, -100, -100, -100, -89, -76, -58, -35, -1, 32, 56, 74, 88, 100, -100,
  -100, -100, -100, -100, -100, -100, -100, -100, -99, -90, -79, -66, -48, -25, 9, 36, 58, 75, 88, 100, -100, -100,
  -100, -100, -100, -100, -100, -100, -99, -89, -80, -69, -56, -38, -15, 17, 41, 59, 76, 88, 100, -100, -100, -100,
  -100, -100, -100, -100, -99, -90, -79, -70, -59, -46, -28, -5, 22, 44, 61, 76, 89, 100, -100, -100, -100, -100, -100,
  -100, -99, -89, -79, -70, -60, -49, -36, -18, 5, 28, 47, 62, 77, 89, 100, -100, -100, -100, -100, -100, -99, -90, -79,
  -70, -60, -49, -39, -26, -8, 13, 33, 49, 64, 77, 89, 100, -100, -100, -100, -100, -99, -90, -79, -70, -60, -50, -40,
  -29, -16, 2, 21, 37, 52, 65, 78, 89, 100, -100, -100, -100, -99, -89, -79, -70, -59, -50, -40, -30, -19, -6, 11, 26,
  41, 54, 66, 78, 89, 100, -100, -100, -99, -90, -79, -70, -60, -50, -40, -30, -20, -9, 4, 19, 31, 44, 56, 67, 79, 89,
  100, -100, -99, -89, -79, -70, -60, -50, -40, -30, -19, -10, 1, 13, 24, 36, 47, 58, 68, 79, 89, 100, -100, -90, -80,
  -70, -60, -49, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, -89, -79, -69, -59, -49, -39, -29, -19,
  -9, 1, 10, 17, 26, 35, 43, 52, 61, 70, 80, 90, 100, -76, -66, -56, -46, -36, -26, -16, -6, 4, 13, 20, 26, 33, 39, 47,
  55, 63, 71, 81, 90, 100, -58, -48, -38, -28, -18, -8, 2, 11, 19, 24, 30, 35, 39, 46, 52, 59, 65, 73, 81, 90, 100, -35,
  -25, -15, -5, 5, 13, 21, 26, 31, 36, 40, 43, 47, 52, 57, 62, 68, 74, 82, 90, 100, -1, 9, 17, 22, 28, 33, 37, 41, 44,
  47, 50, 52, 55, 59, 62, 66, 71, 77, 83, 90, 100, 32, 36, 41, 44, 47, 49, 52, 54, 56, 58, 60, 61, 63, 65, 68, 71, 75,
  79, 84, 91, 100, 56, 58, 59, 61, 62, 64, 65, 66, 67, 68, 70, 70, 71, 73, 74, 77, 79, 82, 86, 91, 100, 74, 75, 76, 76,
  77, 77, 78, 78, 79, 79, 80, 80, 81, 81, 82, 83, 84, 86, 89, 92, 100, 88, 88, 88, 89, 89, 89, 89, 89, 89, 89, 90, 90,
  90, 90, 90, 90, 91, 91, 92, 94, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100,
  100, 100, 100, 100, 100,
]);
function satGrid(x: number, y: number): number {
  const fx = (Math.max(-1, Math.min(1, x)) + 1) * 10,
    fy = (Math.max(-1, Math.min(1, y)) + 1) * 10;
  const i0 = Math.min(19, Math.floor(fx)),
    j0 = Math.min(19, Math.floor(fy));
  const tx = fx - i0,
    ty = fy - j0;
  const at = (i: number, j: number) => SAT_GRID[i * 21 + j] / 100;
  return (
    (at(i0, j0) * (1 - ty) + at(i0, j0 + 1) * ty) * (1 - tx) +
    (at(i0 + 1, j0) * (1 - ty) + at(i0 + 1, j0 + 1) * ty) * tx
  );
}

const compiled = new Map<string, Px>();

function compileAdjust(a: AdjustSpec): Px {
  const key = JSON.stringify(a);
  const hit = compiled.get(key);
  if (hit) return hit;
  const fn = build(a);
  // a LUT that isn't here yet (still loading from a project) isn't cached, so it shows once it arrives
  if (a.kind === 'lookup' && a.lutId && !getLut(a.lutId)) return fn;
  compiled.set(key, fn);
  if (compiled.size > 40) compiled.delete(compiled.keys().next().value!);
  return fn;
}

function build(a: AdjustSpec): Px {
  switch (a.kind) {
    case 'brightness': {
      const T = brightnessContrastLut(a.brightness ?? 0, a.contrast ?? 0, !!a.legacy);
      return lutFn((_, x) => T[Math.round(x * 255)]);
    }
    case 'levels': {
      const L = a.levels ?? [lvl(), lvl(), lvl(), lvl()];
      return lutFn((c, x) => levelsMap(L[0], levelsMap(L[c + 1], x)));
    }
    case 'curves': {
      const cv = a.curves!;
      const master = psCurveLut(cv.rgb);
      const per = [psCurveLut(cv.r), psCurveLut(cv.g), psCurveLut(cv.b)];
      return lutFn((c, x) => master[per[c][Math.round(x * 255)]] / 255);
    }
    case 'exposure': {
      const e = 2 ** (a.exposure ?? 0),
        off = a.offset ?? 0,
        gm = 1 / Math.max(0.01, a.gammaCorrection ?? 1);
      // as Photoshop: a 2.2 power curve to linear, exposure and offset (clamped), gamma, back
      return lutFn((_, x) => (Math.min(1, Math.max(0, x ** 2.2 * e + off)) ** gm) ** (1 / 2.2));
    }
    case 'invert':
      return lutFn((_, x) => 1 - x);
    case 'posterize': {
      const n = Math.max(2, Math.round(a.steps ?? 4));
      // as Photoshop (psd-tools): floor into n bands, spread back over 0–1
      return lutFn((_, x) => Math.min(n - 1, Math.floor((255 / 256) * x * n)) / (n - 1));
    }
    case 'threshold': {
      // as Photoshop (psd-tools): whole-level luminosity above the level, nudged as Photoshop does
      const t = ((a.level ?? 128) - 1 / 255) * (255 / 256);
      return (r, g, b, o) => {
        o[0] = o[1] = o[2] = Math.round(0.3 * r + 0.59 * g + 0.11 * b) > t ? 1 : 0;
      };
    }
    case 'vibrance': {
      const v = (a.vibrance ?? 0) / 100,
        s = (a.saturation ?? 0) / 100;
      return (r, g, b, o) => {
        const R = r / 255,
          G = g / 255,
          B = b / 255;
        const l = 0.299 * R + 0.587 * G + 0.114 * B;
        const cur = Math.max(R, G, B) - Math.min(R, G, B);
        const k = 1 + s + v * (v > 0 ? 1 - cur : 1) * (v > 0 ? 1.5 : 1);
        o[0] = clamp01(l + (R - l) * k);
        o[1] = clamp01(l + (G - l) * k);
        o[2] = clamp01(l + (B - l) * k);
      };
    }
    case 'hueSat': {
      // Photoshop's Hue/Saturation, after psd-tools' measured reimplementation
      // (github.com/psd-tools/psd-tools, src/psd_tools/composite/adjustments.py, MIT licence)
      const mh = (a.hue ?? 0) / 360,
        ms = (a.saturation ?? 0) / 100,
        ml = (a.lightness ?? 0) / 100;
      const lightOf = (v: number, l: number) => (l > 0 ? v * (1 - l) + l : l < 0 ? v * (1 + l) : v);
      if (a.colorize) {
        const h = ((((a.hue ?? 0) % 360) + 360) % 360) / 360,
          s = clamp01((a.saturation ?? 25) / 100);
        return (r, g, b, o) => {
          const l = rgbToHsl(r / 255, g / 255, b / 255)[2];
          const c = hslToRgb(h, s, clamp01(lightOf(l, ml)));
          o[0] = clamp01(c[0]);
          o[1] = clamp01(c[1]);
          o[2] = clamp01(c[2]);
        };
      }
      const ranges = (a.hueRanges ?? []).filter((q) => q.hue || q.saturation || q.lightness);
      const satOf = (v: number, k: number) => clamp01(k > 0 ? v / (1 - k + 0.01) : v * (1 + k));
      const frac = (v: number) => ((v % 1) + 1) % 1;
      const mask = (q: HueRange, hue: number) => {
        const bl = q.a / 360;
        const at = frac(hue - bl),
          left = frac(q.b / 360 - bl),
          centre = frac(q.c / 360 - bl),
          right = frac(q.d / 360 - bl);
        if (at >= left && at <= centre) return 1;
        if (at < left) return left > 1e-6 ? at / left : 0;
        if (at > centre && at <= right) return right - centre > 1e-6 ? (right - at) / (right - centre) : 0;
        return 0;
      };
      return (r, g, b, o) => {
        // master lightness first, on RGB
        let R = lightOf(r / 255, ml),
          G = lightOf(g / 255, ml),
          B = lightOf(b / 255, ml);
        R = clamp01(R);
        G = clamp01(G);
        B = clamp01(B);
        let [h, s, l] = rgbToHsl(R, G, B);
        let rh = 0,
          rs = 0,
          rl = 0;
        for (const q of ranges) {
          const m = mask(q, h);
          const qs = q.saturation / 100;
          rh += (q.hue / 360) * m;
          rl = Math.max(-1, Math.min(1, rl + (q.lightness / 100) * m));
          const contrib = qs * (qs > 0 ? 1 - Math.pow(1 - m, 1.5 / (1 - qs ** 4 + 0.05)) : m);
          rs = satGrid(rs, contrib);
        }
        if (rl !== 0) {
          // range lightness works in HSV
          const V = l + s * Math.min(l, 1 - l);
          let SV = V > 1e-6 ? 2 * (1 - l / V) : 0;
          let V2 = rl >= 0 ? V : V * (1 + rl * SV);
          V2 = clamp01(V2);
          if (rl >= 0) SV = SV * (1 - rl);
          else {
            const div = 1 / (SV + 1e-3);
            SV = 1 + (div - 1) / (Math.abs(rl) - div + 1e-3);
          }
          SV = clamp01(SV);
          l = V2 * (1 - SV / 2);
          const den = Math.min(l, 1 - l);
          s = den > 1e-6 ? (V2 - l) / den : 0;
        }
        h = frac(h + rh + mh);
        s = satOf(satOf(s, ms), rs);
        const c = hslToRgb(h, s, l);
        o[0] = clamp01(c[0]);
        o[1] = clamp01(c[1]);
        o[2] = clamp01(c[2]);
      };
    }
    case 'colorBalance': {
      const bal = a.balance ?? { shadows: [0, 0, 0], midtones: [0, 0, 0], highlights: [0, 0, 0] };
      const keep = a.preserveLuminosity !== false;
      const A = 0.25,
        Bq = 0.333,
        scale = 0.7;
      const wS = (l: number) => clamp01((l - Bq) / -A + 0.5) * scale;
      const wM = (l: number) => clamp01((l - Bq) / A + 0.5) * clamp01((l + Bq - 1) / -A + 0.5) * scale;
      const wH = (l: number) => clamp01((l + Bq - 1) / A + 0.5) * scale;
      return (r, g, b, o) => {
        const c = [r / 255, g / 255, b / 255];
        for (let i = 0; i < 3; i++) {
          const v = c[i];
          c[i] = clamp01(
            v + (bal.shadows[i] / 100) * wS(v) + (bal.midtones[i] / 100) * wM(v) + (bal.highlights[i] / 100) * wH(v),
          );
        }
        if (keep) {
          // Photoshop keeps the luminosity (fitted against Photoshop's own render of fill_adjustments.psd)
          const out = setLum(c, lum(r / 255, g / 255, b / 255));
          o[0] = out[0];
          o[1] = out[1];
          o[2] = out[2];
        } else {
          o[0] = c[0];
          o[1] = c[1];
          o[2] = c[2];
        }
      };
    }
    case 'blackWhite': {
      const w = a.bw ?? { reds: 40, yellows: 60, greens: 40, cyans: 60, blues: 20, magentas: 80 };
      const tint = a.tint ? hexRgb(a.tint).map((v) => v / 255) : null;
      return (r, g, b, o) => {
        const R = r / 255,
          G = g / 255,
          B = b / 255;
        const mx = Math.max(R, G, B),
          mn = Math.min(R, G, B);
        const md = R + G + B - mx - mn;
        // primary = the largest channel's colour, secondary = the mix of the two largest
        const prim = mx === R ? w.reds : mx === G ? w.greens : w.blues;
        const lowest = mn === B ? 'b' : mn === R ? 'r' : 'g';
        const second = lowest === 'b' ? w.yellows : lowest === 'r' ? w.cyans : w.magentas;
        const gray = clamp01(mn + ((mx - md) * prim) / 100 + ((md - mn) * second) / 100);
        if (tint) {
          // Photoshop: the tint colour given the grey's luminosity
          const c = setLum([tint[0], tint[1], tint[2]], gray);
          o[0] = c[0];
          o[1] = c[1];
          o[2] = c[2];
        } else o[0] = o[1] = o[2] = gray;
      };
    }
    case 'photoFilter': {
      const col = hexRgb(a.color ?? '#ec8a00').map((v) => v / 255);
      const d = (a.density ?? 25) / 100,
        keep = a.preserveLuminosity !== false;
      return (r, g, b, o) => {
        const c = [r / 255, g / 255, b / 255];
        // Photoshop: the filter colour multiplied in at the density, then the original lightness put back
        // (fitted against Photoshop's own render of fill_adjustments.psd)
        let out = c.map((v, i) => v * (1 - d + d * col[i]));
        if (keep) {
          const [h, s] = rgbToHsl(out[0], out[1], out[2]);
          out = hslToRgb(h, s, rgbToHsl(c[0], c[1], c[2])[2]);
        }
        o[0] = out[0];
        o[1] = out[1];
        o[2] = out[2];
      };
    }
    case 'lookup': {
      const lut = getLut(a.lutId);
      if (!lut)
        return (r, g, b, o) => {
          o[0] = r / 255;
          o[1] = g / 255;
          o[2] = b / 255;
        };
      // photos repeat colours a lot: remember recent results
      const cache = new Map<number, number>();
      const tmp = new Float64Array(3);
      return (r, g, b, o) => {
        const key = (r << 16) | (g << 8) | b;
        const hit = cache.get(key);
        if (hit !== undefined) {
          o[0] = (hit >> 20) / 1023;
          o[1] = ((hit >> 10) & 1023) / 1023;
          o[2] = (hit & 1023) / 1023;
          return;
        }
        sampleLut(lut, r, g, b, tmp);
        const q0 = Math.round(clamp01(tmp[0]) * 1023),
          q1 = Math.round(clamp01(tmp[1]) * 1023),
          q2 = Math.round(clamp01(tmp[2]) * 1023);
        o[0] = q0 / 1023;
        o[1] = q1 / 1023;
        o[2] = q2 / 1023;
        if (cache.size > 250_000) cache.clear();
        cache.set(key, (q0 << 20) | (q1 << 10) | q2);
      };
    }
    case 'channelMixer': {
      const m = a.mixer ?? defaultAdjust('channelMixer').mixer!;
      const rows = (a.monochrome ? [m.gray, m.gray, m.gray] : [m.red, m.green, m.blue]).map((v) =>
        v.map((x) => x / 100),
      );
      // per-source lookup tables: out = Σ source × amount + constant (a fraction of white)
      const T = rows.map((row) =>
        [0, 1, 2].map((src) => {
          const t = new Float32Array(256);
          for (let i = 0; i < 256; i++) t[i] = (i / 255) * row[src];
          return t;
        }),
      );
      const K = rows.map((row) => row[3]);
      return (r, g, b, o) => {
        for (let c = 0; c < 3; c++) {
          const t = T[c];
          o[c] = clamp01(t[0][r] + t[1][g] + t[2][b] + K[c]);
        }
      };
    }
    case 'selective': {
      const sel = a.selective;
      // ranges with any change, as [cyan, magenta, yellow, black] fractions
      const live = SEL_RANGES.map((r, i) => ({ i, v: (sel?.[r] ?? [0, 0, 0, 0]).map((x) => x / 100) })).filter((x) =>
        x.v.some((y) => y !== 0),
      );
      const rel = !a.absolute;
      const w = new Float64Array(9);
      return (r, g, b, o) => {
        const c = [r / 255, g / 255, b / 255];
        o[0] = c[0];
        o[1] = c[1];
        o[2] = c[2];
        if (!live.length) return;
        const mx = Math.max(c[0], c[1], c[2]),
          mn = Math.min(c[0], c[1], c[2]);
        const md = c[0] + c[1] + c[2] - mx - mn;
        // how much the pixel belongs to each range (as Photoshop measures it)
        w[0] = c[0] === mx ? mx - md : 0; // reds
        w[2] = c[1] === mx && c[0] !== mx ? mx - md : 0; // greens
        w[4] = c[2] === mx && c[0] !== mx && c[1] !== mx ? mx - md : 0; // blues
        w[3] = c[0] === mn ? md - mn : 0; // cyans
        w[5] = c[1] === mn && c[0] !== mn ? md - mn : 0; // magentas
        w[1] = c[2] === mn && c[0] !== mn && c[1] !== mn ? md - mn : 0; // yellows
        w[6] = mn > 0.5 ? (mn - 0.5) * 2 : 0; // whites
        w[8] = mx < 0.5 ? (0.5 - mx) * 2 : 0; // blacks
        w[7] = clamp01(1 - (Math.abs(mx - 0.5) + Math.abs(mn - 0.5))); // neutrals
        for (const { i, v } of live) {
          const k = w[i];
          if (k <= 0) continue;
          // black ink there now (relative mode scales by it)
          const kInk = rel ? 1 - mx : 1;
          for (let ch = 0; ch < 3; ch++) {
            const x = c[ch];
            // colour ink for this channel (cyan↔red, magenta↔green, yellow↔blue): relative scales by the ink already there
            const dc = -v[ch] * (rel ? 1 - x : 1);
            // black takes away a share of the light (or, below zero, gives back a share of what's missing)
            const dk = (v[3] > 0 ? -v[3] * x : -v[3] * (1 - x)) * kInk;
            o[ch] += Math.max(-x, Math.min(1 - x, dc + dk)) * k;
          }
        }
        o[0] = clamp01(o[0]);
        o[1] = clamp01(o[1]);
        o[2] = clamp01(o[2]);
      };
    }
    case 'gradientMap': {
      const stops = [...(a.stops ?? [])]
        .sort((p, q) => p.pos - q.pos)
        .map((s) => ({ pos: s.pos, c: hexRgb(s.color).map((v) => v / 255) }));
      if (stops.length < 2) stops.push({ pos: 1, c: [1, 1, 1] });
      const L = new Float32Array(256 * 3);
      for (let i = 0; i < 256; i++) {
        let t = i / 255;
        if (a.reverse) t = 1 - t;
        let k = 0;
        while (k < stops.length - 2 && t > stops[k + 1].pos) k++;
        const s0 = stops[k],
          s1 = stops[k + 1];
        const u = clamp01((t - s0.pos) / Math.max(1e-6, s1.pos - s0.pos));
        for (let c = 0; c < 3; c++) L[i * 3 + c] = s0.c[c] + (s1.c[c] - s0.c[c]) * u;
      }
      return (r, g, b, o) => {
        const i = Math.round(0.299 * r + 0.587 * g + 0.114 * b) * 3;
        o[0] = L[i];
        o[1] = L[i + 1];
        o[2] = L[i + 2];
      };
    }
  }
}

// ---------------------------------------------------------------------------
// blend modes (W3C compositing definitions), on 0..1 values
// ---------------------------------------------------------------------------

function sepBlend(mode: string, cb: number, cs: number): number {
  switch (mode) {
    case 'multiply':
      return cb * cs;
    case 'screen':
      return cb + cs - cb * cs;
    case 'overlay':
      return sepBlend('hard-light', cs, cb);
    case 'darken':
      return Math.min(cb, cs);
    case 'lighten':
      return Math.max(cb, cs);
    case 'color-dodge':
      return cb === 0 ? 0 : cs >= 1 ? 1 : Math.min(1, cb / (1 - cs));
    case 'color-burn':
      return cb >= 1 ? 1 : cs <= 0 ? 0 : 1 - Math.min(1, (1 - cb) / cs);
    case 'hard-light':
      return cs <= 0.5 ? cb * 2 * cs : sepBlend('screen', cb, 2 * cs - 1);
    case 'soft-light': {
      if (cs <= 0.5) return cb - (1 - 2 * cs) * cb * (1 - cb);
      const d = cb <= 0.25 ? ((16 * cb - 12) * cb + 4) * cb : Math.sqrt(cb);
      return cb + (2 * cs - 1) * (d - cb);
    }
    case 'difference':
      return Math.abs(cb - cs);
    case 'exclusion':
      return cb + cs - 2 * cb * cs;
    case 'lighter':
      return Math.min(1, cb + cs);
    default:
      return isCustomBlend(mode) ? customChannel(mode, cb, cs) : cs;
  }
}

function blendInto(mode: string, b: number[], s: Float64Array, out: Float64Array) {
  switch (mode) {
    case 'source-over':
      out[0] = s[0];
      out[1] = s[1];
      out[2] = s[2];
      return;
    case 'hue': {
      const o = setLum(setSat([s[0], s[1], s[2]], sat(b)), lum(b[0], b[1], b[2]));
      out[0] = o[0];
      out[1] = o[1];
      out[2] = o[2];
      return;
    }
    case 'saturation': {
      const o = setLum(setSat(b, sat([s[0], s[1], s[2]])), lum(b[0], b[1], b[2]));
      out[0] = o[0];
      out[1] = o[1];
      out[2] = o[2];
      return;
    }
    case 'color': {
      const o = setLum([s[0], s[1], s[2]], lum(b[0], b[1], b[2]));
      out[0] = o[0];
      out[1] = o[1];
      out[2] = o[2];
      return;
    }
    case 'luminosity': {
      const o = setLum(b, lum(s[0], s[1], s[2]));
      out[0] = o[0];
      out[1] = o[1];
      out[2] = o[2];
      return;
    }
    case 'darker-color':
    case 'lighter-color': {
      const ls = 0.3 * s[0] + 0.59 * s[1] + 0.11 * s[2],
        lb = 0.3 * b[0] + 0.59 * b[1] + 0.11 * b[2];
      const src = mode === 'darker-color' ? ls < lb : ls > lb;
      for (let c = 0; c < 3; c++) out[c] = src ? s[c] : b[c];
      return;
    }
    case 'dissolve':
      for (let c = 0; c < 3; c++) out[c] = s[c];
      return;
    default:
      for (let c = 0; c < 3; c++) out[c] = sepBlend(mode, b[c], s[c]);
  }
}

// ---------------------------------------------------------------------------
// applying to a canvas
// ---------------------------------------------------------------------------

const maskCache = new Map<string, Uint8ClampedArray>();
const maskIds = new WeakMap<object, number>();
let nextMask = 1;
function maskAlpha(
  mask: CanvasImageSource & { width: number; height: number },
  w: number,
  h: number,
): Uint8ClampedArray {
  let id = maskIds.get(mask);
  if (!id) maskIds.set(mask, (id = nextMask++));
  const key = `${id}|${w}x${h}`;
  const hit = maskCache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(mask, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;
  const a = new Uint8ClampedArray(w * h);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
  maskCache.set(key, a);
  if (maskCache.size > 6) maskCache.delete(maskCache.keys().next().value!);
  return a;
}

/**
 * Applies the adjustment to what's already on ctx inside rect (the photo area), in place.
 * Transparency is kept; the mask (a whole-photo image, its alpha = where it applies) is stretched over rect.
 */
export function applyAdjustLayer(
  ctx: CanvasRenderingContext2D,
  a: AdjustSpec,
  mask: (CanvasImageSource & { width: number; height: number }) | null,
  rect: { x: number; y: number; w: number; h: number },
  opacityPct: number,
  blend: string,
) {
  const k0 = Math.max(0, Math.min(1, opacityPct / 100));
  if (k0 <= 0) return;
  const cw = ctx.canvas.width,
    ch = ctx.canvas.height;
  const x0 = Math.max(0, Math.floor(rect.x)),
    y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(cw, Math.ceil(rect.x + rect.w)),
    y1 = Math.min(ch, Math.ceil(rect.y + rect.h));
  const w = x1 - x0,
    h = y1 - y0;
  if (w <= 0 || h <= 0) return;
  const img = ctx.getImageData(x0, y0, w, h);
  const d = img.data;
  const fn = compileAdjust(a);
  // mask sampled over the photo rect (it may start a fraction of a pixel off the grid)
  let m: Uint8ClampedArray | null = null;
  let mw = 0,
    mh = 0,
    mx0 = 0,
    my0 = 0;
  if (mask) {
    mw = Math.max(1, Math.round(rect.w));
    mh = Math.max(1, Math.round(rect.h));
    m = maskAlpha(mask, mw, mh);
    mx0 = Math.round(rect.x) - x0;
    my0 = Math.round(rect.y) - y0;
  }
  const adj = new Float64Array(3),
    bl = new Float64Array(3);
  const base = [0, 0, 0];
  const normal = blend === 'source-over' || !blend;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (d[i + 3] === 0) continue;
      let k = k0;
      if (m) {
        const mxp = x - mx0,
          myp = y - my0;
        const mv = mxp >= 0 && myp >= 0 && mxp < mw && myp < mh ? m[myp * mw + mxp] : 0;
        if (!mv) continue;
        k *= mv / 255;
      }
      const r = d[i],
        g = d[i + 1],
        b = d[i + 2];
      fn(r, g, b, adj);
      let res: Float64Array = adj;
      if (!normal) {
        base[0] = r / 255;
        base[1] = g / 255;
        base[2] = b / 255;
        blendInto(blend, base, adj, bl);
        res = bl;
      }
      d[i] = r + (res[0] * 255 - r) * k;
      d[i + 1] = g + (res[1] * 255 - g) * k;
      d[i + 2] = b + (res[2] * 255 - b) * k;
    }
  }
  ctx.putImageData(img, x0, y0);
}
