/**
 * Placement for every effect: where it applies (whole photo, a radial spot or a linear
 * gradient, with position, size, angle, feather, invert) and how it blends over the photo.
 * Coordinates are 0..1 of the photo, sizes a share of the photo's shorter side.
 */
import type { Pix } from './kit';

type PlaceShape = 'all' | 'radial' | 'linear';
export type BlendMode =
  'normal' | 'screen' | 'multiply' | 'overlay' | 'softLight' | 'lighten' | 'darken' | 'color' | 'luminosity';

export interface Placement {
  shape: PlaceShape;
  /** Centre, 0..1 of the photo. */
  x: number;
  y: number;
  /** Radial: radius; linear: the length of the fade. Share of the shorter side. */
  size: number;
  /** Radial: width/height ratio (0.2..5). */
  aspect: number;
  /** Degrees. Radial: ellipse turn; linear: the direction the effect fades toward. */
  angle: number;
  /** 0..100: how soft the edge is. */
  feather: number;
  invert: boolean;
  blend: BlendMode;
}

const DEFAULT_PLACEMENT: Placement = {
  shape: 'all',
  x: 0.5,
  y: 0.5,
  size: 0.35,
  aspect: 1,
  angle: 0,
  feather: 60,
  invert: false,
  blend: 'normal',
};

export const BLEND_MODES: { id: BlendMode; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'screen', label: 'Screen' },
  { id: 'multiply', label: 'Multiply' },
  { id: 'overlay', label: 'Overlay' },
  { id: 'softLight', label: 'Soft light' },
  { id: 'lighten', label: 'Lighten' },
  { id: 'darken', label: 'Darken' },
  { id: 'color', label: 'Colour' },
  { id: 'luminosity', label: 'Luminosity' },
];

export function placementOf(p: Partial<Placement> | undefined | null): Placement {
  return { ...DEFAULT_PLACEMENT, ...(p ?? {}) };
}

/** True when the placement changes nothing (whole photo, normal blend). */
export function isPlain(p: Placement): boolean {
  return p.shape === 'all' && !p.invert && p.blend === 'normal';
}

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** 0..1 coverage per pixel, or null for the whole photo. */
export function placementMask(p: Placement, w: number, h: number): Float32Array | null {
  if (p.shape === 'all' && !p.invert) return null;
  const m = new Float32Array(w * h);
  const short = Math.min(w, h);
  const cx = p.x * w;
  const cy = p.y * h;
  const a = (p.angle * Math.PI) / 180;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const soft = Math.max(0.01, p.feather / 100);
  if (p.shape === 'all') {
    m.fill(p.invert ? 0 : 1);
    return m;
  }
  if (p.shape === 'radial') {
    const asp = Math.max(0.2, Math.min(5, p.aspect));
    const rx = Math.max(1, p.size * short * Math.sqrt(asp));
    const ry = Math.max(1, (p.size * short) / Math.sqrt(asp));
    const inner = 1 - soft;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const u = (dx * ca + dy * sa) / rx;
        const v = (-dx * sa + dy * ca) / ry;
        const d = Math.sqrt(u * u + v * v);
        let k = d <= inner ? 1 : 1 - smooth((d - inner) / Math.max(1e-3, soft));
        if (p.invert) k = 1 - k;
        m[y * w + x] = k;
      }
    }
    return m;
  }
  // linear: full at the centre side, fading over `size` toward `angle`
  const len = Math.max(1, p.size * short);
  const band = len * soft;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = (x - cx) * ca + (y - cy) * sa; // distance along the direction
      let k = 1 - smooth((t + band / 2) / Math.max(1e-3, band));
      if (p.invert) k = 1 - k;
      m[y * w + x] = k;
    }
  }
  return m;
}

function lum(r: number, g: number, b: number) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}
function setLum(r: number, g: number, b: number, l: number): [number, number, number] {
  const d = l - lum(r, g, b);
  r += d;
  g += d;
  b += d;
  const L = lum(r, g, b);
  const n = Math.min(r, g, b);
  const x = Math.max(r, g, b);
  if (n < 0) {
    r = L + ((r - L) * L) / Math.max(1e-3, L - n);
    g = L + ((g - L) * L) / Math.max(1e-3, L - n);
    b = L + ((b - L) * L) / Math.max(1e-3, L - n);
  }
  if (x > 255) {
    r = L + ((r - L) * (255 - L)) / Math.max(1e-3, x - L);
    g = L + ((g - L) * (255 - L)) / Math.max(1e-3, x - L);
    b = L + ((b - L) * (255 - L)) / Math.max(1e-3, x - L);
  }
  return [r, g, b];
}

function ch(mode: BlendMode, a: number, b: number): number {
  // a = photo, b = effect result, 0..255
  switch (mode) {
    case 'screen':
      return 255 - ((255 - a) * (255 - b)) / 255;
    case 'multiply':
      return (a * b) / 255;
    case 'overlay':
      return a < 128 ? (2 * a * b) / 255 : 255 - (2 * (255 - a) * (255 - b)) / 255;
    case 'softLight': {
      const A = a / 255;
      const B = b / 255;
      const r =
        B <= 0.5
          ? A - (1 - 2 * B) * A * (1 - A)
          : A + (2 * B - 1) * ((A <= 0.25 ? ((16 * A - 12) * A + 4) * A : Math.sqrt(A)) - A);
      return r * 255;
    }
    case 'lighten':
      return Math.max(a, b);
    case 'darken':
      return Math.min(a, b);
    default:
      return b;
  }
}

/** Blends `out` (effect result) over `src` in place, using mode, coverage mask and opacity. */
export function blendInto(src: Pix, out: Pix, mode: BlendMode, mask: Float32Array | null, opacity: number) {
  for (let i = 0, p = 0; i < out.length; i += 4, p++) {
    const k = (mask ? mask[p] : 1) * opacity;
    const r0 = src[i];
    const g0 = src[i + 1];
    const b0 = src[i + 2];
    let r = out[i];
    let g = out[i + 1];
    let b = out[i + 2];
    if (mode === 'color') [r, g, b] = setLum(r, g, b, lum(r0, g0, b0));
    else if (mode === 'luminosity') [r, g, b] = setLum(r0, g0, b0, lum(r, g, b));
    else if (mode !== 'normal') {
      r = ch(mode, r0, r);
      g = ch(mode, g0, g);
      b = ch(mode, b0, b);
    }
    out[i] = r0 + (r - r0) * k;
    out[i + 1] = g0 + (g - g0) * k;
    out[i + 2] = b0 + (b - b0) * k;
    out[i + 3] = src[i + 3];
  }
}
