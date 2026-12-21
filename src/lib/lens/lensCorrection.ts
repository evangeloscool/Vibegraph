/**
 * Lens corrections (like Lightroom's Optics + Geometry), run as the hidden `lensCorrection`
 * effect, always first in the effect stack, on the whole un-cropped photo.
 *
 * One resample does it all, mapping each output pixel back to the photo:
 *   offset / scale / aspect / rotate → perspective (camera turned by Vertical / Horizontal,
 *   with the lens' focal length) → lens distortion (radial polynomial) → per-channel lateral
 *   chromatic aberration (red and blue scaled against green).
 * Vignetting correction is a radial gain in linear light, from the lens' point of view.
 * "Constrain crop" finds the smallest zoom that leaves no empty corners.
 *
 * Coordinates: centred, in units of the half-diagonal (corner = radius 1).
 */

export interface LensParams {
  distortion: number; // -100..100, + corrects barrel, − corrects pincushion
  vignette: number; // -100..100, + brightens the corners
  vigMid: number; // 0..100, higher = only the far corners
  caRed: number; // -100..100
  caBlue: number; // -100..100
  purple: number; // 0..100 defringe
  green: number; // 0..100 defringe
  vertical: number; // -100..100, + widens the top
  horizontal: number; // -100..100, + widens the right
  rotate: number; // -10..10 degrees
  scale: number; // 50..150 %
  aspect: number; // -100..100, + wider
  offX: number; // -100..100
  offY: number; // -100..100
  focal: number; // 35mm-equivalent focal length, 10..200
  constrain: 'on' | 'off';
}

export const LENS_DEFAULTS: LensParams = {
  distortion: 0,
  vignette: 0,
  vigMid: 50,
  caRed: 0,
  caBlue: 0,
  purple: 0,
  green: 0,
  vertical: 0,
  horizontal: 0,
  rotate: 0,
  scale: 100,
  aspect: 0,
  offX: 0,
  offY: 0,
  focal: 28,
  constrain: 'on',
};

/** Slider units → model. */
const K_DIST = 0.3; // distortion 100 → k1 = −0.3
const CA_UNIT = 0.003; // CA 100 → 0.3 % channel scale
const PERSP_DEG = 30; // perspective 100 → camera turned 30°

export function lensFrom(p: Record<string, unknown>): LensParams {
  const out = { ...LENS_DEFAULTS } as Record<string, unknown>;
  for (const k of Object.keys(LENS_DEFAULTS)) {
    const v = p[k];
    if (k === 'constrain') out[k] = v === 'off' ? 'off' : 'on';
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out as unknown as LensParams;
}

export function isGeometric(p: LensParams): boolean {
  return !!(p.distortion || p.vertical || p.horizontal || p.rotate || p.scale !== 100 || p.aspect || p.offX || p.offY);
}
export function isIdentity(p: LensParams): boolean {
  return !isGeometric(p) && !p.vignette && !p.caRed && !p.caBlue && !p.purple && !p.green;
}

type M3 = [number, number, number, number, number, number, number, number, number];

function mul(a: M3, b: M3): M3 {
  const o = new Array(9) as M3;
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
}
export function inv3(m: M3): M3 | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h,
    B = -(d * i - f * g),
    C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  const k = 1 / det;
  return [
    A * k,
    -(b * i - c * h) * k,
    (b * f - c * e) * k,
    B * k,
    (a * i - c * g) * k,
    -(a * f - c * d) * k,
    C * k,
    -(a * h - b * g) * k,
    (a * e - b * d) * k,
  ];
}

/**
 * Output → photo (before distortion) as one 3×3 matrix, for a given extra zoom.
 * `ar` = width / height of the photo (needed to place offsets in width/height units).
 */
function geometryMatrix(p: LensParams, zoom: number, w: number, h: number): M3 {
  const D = Math.hypot(w / 2, h / 2);
  // 1. offset (in half-width / half-height units, up to 30 %)
  const ox = (p.offX / 100) * 0.3 * (w / 2 / D);
  const oy = (p.offY / 100) * 0.3 * (h / 2 / D);
  const T: M3 = [1, 0, -ox, 0, 1, -oy, 0, 0, 1];
  // 2. scale and aspect (output → photo divides)
  const s = (p.scale / 100) * zoom;
  const ax = p.aspect > 0 ? 1 + (p.aspect / 100) * 0.5 : 1;
  const ay = p.aspect < 0 ? 1 - (p.aspect / 100) * 0.5 : 1;
  const S: M3 = [1 / (s * ax), 0, 0, 0, 1 / (s * ay), 0, 0, 0, 1];
  // 3. rotate (clockwise slider turns the picture clockwise)
  const t = (-p.rotate * Math.PI) / 180;
  const R: M3 = [Math.cos(t), -Math.sin(t), 0, Math.sin(t), Math.cos(t), 0, 0, 0, 1];
  // 4. perspective: K · Ry · Rx · K⁻¹ with the lens' focal length
  const f = Math.max(0.2, p.focal / 21.63); // half-diagonal of a 36×24 frame = 21.63 mm
  const phi = (-p.vertical / 100) * PERSP_DEG * (Math.PI / 180);
  const psi = (p.horizontal / 100) * PERSP_DEG * (Math.PI / 180);
  const Rx: M3 = [1, 0, 0, 0, Math.cos(phi), -Math.sin(phi), 0, Math.sin(phi), Math.cos(phi)];
  const Ry: M3 = [Math.cos(psi), 0, Math.sin(psi), 0, 1, 0, -Math.sin(psi), 0, Math.cos(psi)];
  const K: M3 = [f, 0, 0, 0, f, 0, 0, 0, 1];
  const Ki: M3 = [1 / f, 0, 0, 0, 1 / f, 0, 0, 0, 1];
  let P = mul(K, mul(Ry, mul(Rx, Ki)));
  // keep the photo centre where it is: P maps 0 → (P[2]/P[8], P[5]/P[8]); undo that shift
  const cx0 = P[2] / P[8],
    cy0 = P[5] / P[8];
  P = mul([1, 0, -cx0, 0, 1, -cy0, 0, 0, 1], P);
  return mul(P, mul(R, mul(S, T)));
}

/** Output point (centred, half-diagonal units) → photo point, writes [gx, gy] (green). */
function mapPoint(M: M3, k1: number, x: number, y: number, out: Float64Array) {
  const X = M[0] * x + M[1] * y + M[2];
  const Y = M[3] * x + M[4] * y + M[5];
  let Z = M[6] * x + M[7] * y + M[8];
  if (Z < 1e-6) Z = 1e-6;
  const qx = X / Z,
    qy = Y / Z;
  const r2 = qx * qx + qy * qy;
  const f = 1 + k1 * r2 + k1 * 0.15 * r2 * r2;
  out[0] = qx * f;
  out[1] = qy * f;
  return Z > 1e-6;
}

/** Smallest zoom (0.3..5) that maps every output edge point inside the photo. */
function constrainZoom(p: LensParams, w: number, h: number): number {
  if (!isGeometric(p)) return 1;
  const D = Math.hypot(w / 2, h / 2);
  const hx = w / 2 / D,
    hy = h / 2 / D;
  const k1 = (-p.distortion / 100) * K_DIST;
  const pt = new Float64Array(2);
  const N = 48;
  const fits = (z: number) => {
    const M = geometryMatrix(p, z, w, h);
    for (let i = 0; i <= N; i++) {
      const t = -1 + (2 * i) / N;
      const pts: [number, number][] = [
        [t * hx, -hy],
        [t * hx, hy],
        [-hx, t * hy],
        [hx, t * hy],
      ];
      for (const [x, y] of pts) {
        mapPoint(M, k1, x, y, pt);
        if (Math.abs(pt[0]) > hx * 1.0005 || Math.abs(pt[1]) > hy * 1.0005) return false;
      }
    }
    return true;
  };
  let lo = 0.3,
    hi = 5;
  if (!fits(hi)) return hi;
  for (let it = 0; it < 30; it++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * The geometric part of the correction as a point map, in the region's own pixel coordinates
 * (continuous, 0..w × 0..h), the same as `applyLens` samples. Overlays and masks that live
 * on the un-corrected photo use it to land where the corrected photo shows them.
 * Null when the correction moves nothing.
 */
export interface LensPointMap {
  /** Shown point → photo point; null where the corrected picture shows nothing. */
  toSource(x: number, y: number): [number, number] | null;
  /** Photo point → where it shows (Newton on toSource; the map is smooth and one-to-one). */
  toOutput(x: number, y: number): [number, number];
}

export function lensPointMap(p: LensParams, w: number, h: number): LensPointMap | null {
  if (!isGeometric(p) || w < 2 || h < 2) return null;
  const D = Math.hypot(w / 2, h / 2);
  const cx = w / 2,
    cy = h / 2;
  const hx = cx / D + 1e-3,
    hy = cy / D + 1e-3;
  const zoom = p.constrain === 'on' ? constrainZoom(p, w, h) : 1;
  const M = geometryMatrix(p, zoom, w, h);
  const k1 = (-p.distortion / 100) * K_DIST;
  const pt = new Float64Array(2);
  const g = (nx: number, ny: number) => {
    mapPoint(M, k1, nx, ny, pt);
    return [pt[0], pt[1]] as [number, number];
  };
  const Mi = inv3(M);
  return {
    toSource(x, y) {
      const [gx, gy] = g((x - cx) / D, (y - cy) / D);
      if (gx < -hx || gx > hx || gy < -hy || gy > hy) return null;
      return [cx + gx * D, cy + gy * D];
    },
    toOutput(x, y) {
      const tx = (x - cx) / D,
        ty = (y - cy) / D;
      // start from the inverse homography (ignores the small radial term)
      let ux = tx,
        uy = ty;
      if (Mi) {
        const Z = Mi[6] * tx + Mi[7] * ty + Mi[8];
        if (Math.abs(Z) > 1e-9) {
          ux = (Mi[0] * tx + Mi[1] * ty + Mi[2]) / Z;
          uy = (Mi[3] * tx + Mi[4] * ty + Mi[5]) / Z;
        }
      }
      const e = 1e-4;
      for (let it = 0; it < 8; it++) {
        const [fx, fy] = g(ux, uy);
        const rx = fx - tx,
          ry = fy - ty;
        if (rx * rx + ry * ry < 1e-14) break;
        const [ax, ay] = g(ux + e, uy);
        const [bx, by] = g(ux, uy + e);
        const j00 = (ax - fx) / e,
          j10 = (ay - fy) / e,
          j01 = (bx - fx) / e,
          j11 = (by - fy) / e;
        const det = j00 * j11 - j01 * j10;
        if (Math.abs(det) < 1e-12) break;
        ux -= (j11 * rx - j01 * ry) / det;
        uy -= (-j10 * rx + j00 * ry) / det;
      }
      return [cx + ux * D, cy + uy * D];
    },
  };
}

// sRGB ↔ linear (8-bit in, 12-bit table out)
let toLin: Float32Array | null = null;
let fromLin: Uint8ClampedArray | null = null;
function tables() {
  if (!toLin) {
    toLin = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const c = i / 255;
      toLin[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }
    fromLin = new Uint8ClampedArray(4097);
    for (let i = 0; i <= 4096; i++) {
      const c = i / 4096;
      fromLin[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
    }
  }
  return { toLin: toLin!, fromLin: fromLin! };
}
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const srgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

function vignetteGain(p: LensParams) {
  const a = p.vignette / 100;
  const v = a >= 0 ? a * 1.5 : Math.max(-0.9, a * 0.9);
  const pw = 1.5 + (p.vigMid / 100) * 5;
  return (r: number) => 1 + v * Math.pow(Math.min(1.5, r), pw);
}

type Buf = Uint8ClampedArray | Float32Array;

function sample(src: Buf, w: number, h: number, x: number, y: number, c: number): number {
  x -= 0.5;
  y -= 0.5;
  if (x < 0) x = 0;
  else if (x > w - 1) x = w - 1;
  if (y < 0) y = 0;
  else if (y > h - 1) y = h - 1;
  const x0 = x | 0,
    y0 = y | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0,
    y1 = y0 + 1 < h ? y0 + 1 : y0;
  const fx = x - x0,
    fy = y - y0;
  const a = src[(y0 * w + x0) * 4 + c],
    b = src[(y0 * w + x1) * 4 + c];
  const d = src[(y1 * w + x0) * 4 + c],
    e = src[(y1 * w + x1) * 4 + c];
  return (a + (b - a) * fx) * (1 - fy) + (d + (e - d) * fx) * fy;
}

/**
 * Applies the corrections to an RGBA buffer (8-bit, or float 0..1 for 16-bit export).
 * Returns a new buffer of the same type. Areas outside the photo become transparent.
 */
export function applyLens<T extends Buf>(src: T, w: number, h: number, p: LensParams): T {
  const isFloat = src instanceof Float32Array;
  const out = (isFloat ? new Float32Array(src.length) : new Uint8ClampedArray(src.length)) as T;
  const D = Math.hypot(w / 2, h / 2);
  const cx = w / 2,
    cy = h / 2;
  const hx = cx / D + 1e-3,
    hy = cy / D + 1e-3;
  const geo = isGeometric(p);
  const zoom = p.constrain === 'on' ? constrainZoom(p, w, h) : 1;
  const M = geometryMatrix(p, zoom, w, h);
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = M;
  const k1 = (-p.distortion / 100) * K_DIST;
  const k2 = k1 * 0.15;
  const cr = 1 + (p.caRed / 100) * CA_UNIT;
  const cb = 1 + (p.caBlue / 100) * CA_UNIT;
  const hasCa = cr !== 1 || cb !== 1;
  const resample = geo || hasCa;

  // Vignetting gain by r² (table), applied in linear light
  const VN = 2048;
  let gainT: Float32Array | null = null;
  if (p.vignette) {
    const g = vignetteGain(p);
    gainT = new Float32Array(VN + 1);
    for (let i = 0; i <= VN; i++) gainT[i] = g(Math.sqrt((i / VN) * 2.25));
  }
  const { toLin: TL, fromLin: FL } = tables();
  // 8-bit: sRGB → linear at 1/16 steps so interpolated samples stay smooth
  let TL16: Float32Array | null = null;
  if (gainT && !isFloat) {
    TL16 = new Float32Array(256 * 16 + 1);
    for (let i = 0; i <= 256 * 16; i++) {
      const v = i / 16,
        a = Math.min(255, v | 0),
        f = v - (v | 0);
      TL16[i] = a >= 255 ? TL[255] : TL[a] + (TL[a + 1] - TL[a]) * f;
    }
  }
  const W1 = w - 1,
    H1 = h - 1;

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5 - cy) / D;
    let o = y * w * 4;
    for (let x = 0; x < w; x++, o += 4) {
      const nx = (x + 0.5 - cx) / D;
      let gx = nx,
        gy = ny;
      if (geo) {
        let Z = m6 * nx + m7 * ny + m8;
        if (Z < 1e-6) Z = 1e-6;
        const qx = (m0 * nx + m1 * ny + m2) / Z,
          qy = (m3 * nx + m4 * ny + m5) / Z;
        const r2 = qx * qx + qy * qy;
        const f = 1 + k1 * r2 + k2 * r2 * r2;
        gx = qx * f;
        gy = qy * f;
        if (gx < -hx || gx > hx || gy < -hy || gy > hy) {
          out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0;
          continue;
        }
      }
      let r: number, g: number, b: number, a: number;
      if (resample) {
        // one set of bilinear weights for G and A (and R/B when there's no CA)
        let sx = cx + gx * D - 0.5,
          sy = cy + gy * D - 0.5;
        if (sx < 0) sx = 0;
        else if (sx > W1) sx = W1;
        if (sy < 0) sy = 0;
        else if (sy > H1) sy = H1;
        const x0 = sx | 0,
          y0 = sy | 0;
        const x1 = x0 < W1 ? x0 + 1 : x0,
          y1 = y0 < H1 ? y0 + 1 : y0;
        const fx = sx - x0,
          fy = sy - y0;
        const w00 = (1 - fx) * (1 - fy),
          w10 = fx * (1 - fy),
          w01 = (1 - fx) * fy,
          w11 = fx * fy;
        const i00 = (y0 * w + x0) * 4,
          i10 = (y0 * w + x1) * 4,
          i01 = (y1 * w + x0) * 4,
          i11 = (y1 * w + x1) * 4;
        g = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
        a = src[i00 + 3] * w00 + src[i10 + 3] * w10 + src[i01 + 3] * w01 + src[i11 + 3] * w11;
        r =
          cr !== 1
            ? sample(src, w, h, cx + gx * cr * D, cy + gy * cr * D, 0)
            : src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
        b =
          cb !== 1
            ? sample(src, w, h, cx + gx * cb * D, cy + gy * cb * D, 2)
            : src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
      } else {
        r = src[o];
        g = src[o + 1];
        b = src[o + 2];
        a = src[o + 3];
      }
      if (gainT) {
        const ri = Math.min(VN, ((gx * gx + gy * gy) / 2.25) * VN) | 0;
        const k = gainT[ri];
        if (isFloat) {
          r = srgb(Math.min(1, lin(Math.max(0, r)) * k));
          g = srgb(Math.min(1, lin(Math.max(0, g)) * k));
          b = srgb(Math.min(1, lin(Math.max(0, b)) * k));
        } else {
          const T = TL16!;
          r = FL[Math.min(4096, (T[(r * 16) | 0] * k * 4096 + 0.5) | 0)];
          g = FL[Math.min(4096, (T[(g * 16) | 0] * k * 4096 + 0.5) | 0)];
          b = FL[Math.min(4096, (T[(b * 16) | 0] * k * 4096 + 0.5) | 0)];
        }
      }
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = a;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Auto: lateral chromatic aberration
// ---------------------------------------------------------------------------

function downsample(src: Uint8ClampedArray, w: number, h: number, maxDim: number) {
  const k = Math.min(1, maxDim / Math.max(w, h));
  if (k >= 1) return { d: src, w, h };
  const W = Math.max(8, Math.round(w * k)),
    H = Math.max(8, Math.round(h * k));
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      // box average over the source footprint
      const x0 = Math.floor(x / k),
        x1 = Math.min(w, Math.floor((x + 1) / k));
      const y0 = Math.floor(y / k),
        y1 = Math.min(h, Math.floor((y + 1) / k));
      let r = 0,
        g = 0,
        b = 0,
        n = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const o = (yy * w + xx) * 4;
          r += src[o];
          g += src[o + 1];
          b += src[o + 2];
          n++;
        }
      const o = (y * W + x) * 4;
      d[o] = r / n;
      d[o + 1] = g / n;
      d[o + 2] = b / n;
      d[o + 3] = 255;
    }
  return { d, w: W, h: H };
}

/**
 * Measures red and blue lateral CA: for each, the radial scale that best lines its edges up
 * with green's (correlation over strong edges that run across the radius). Returns slider values.
 */
export function measureCA(
  src: Uint8ClampedArray,
  w: number,
  h: number,
): { caRed: number; caBlue: number; edges: number } {
  // keep enough resolution: CA is ~1-3 px at full size
  const { d, w: W, h: H } = downsample(src, w, h, 2400);
  const D = Math.hypot(W / 2, H / 2),
    cx = W / 2,
    cy = H / 2;
  const G = (x: number, y: number) => d[(y * W + x) * 4 + 1];
  const pts: number[] = [];
  for (let y = 2; y < H - 2; y += 1)
    for (let x = 2; x < W - 2; x += 1) {
      const gx = G(x + 1, y) - G(x - 1, y);
      const gy = G(x, y + 1) - G(x, y - 1);
      const m = Math.hypot(gx, gy);
      if (m < 40) continue;
      const rx = x + 0.5 - cx,
        ry = y + 0.5 - cy;
      const rr = Math.hypot(rx, ry);
      if (rr < D * 0.25) continue;
      // edge must cross the radius (gradient along it), where lateral CA shows
      if (Math.abs(gx * rx + gy * ry) / (m * rr) < 0.75) continue;
      pts.push(x, y);
    }
  const n = pts.length / 2;
  if (n < 200) return { caRed: 0, caBlue: 0, edges: n };
  // subsample to at most 30k edge points
  const step = Math.max(1, Math.floor(n / 30000));
  const fit = (c: number) => {
    const corr = (s: number) => {
      let sa = 0,
        sb = 0,
        saa = 0,
        sbb = 0,
        sab = 0,
        k = 0;
      for (let i = 0; i < n; i += step) {
        const x = pts[i * 2],
          y = pts[i * 2 + 1];
        const g = G(x, y);
        // samples around the edge point (±1 px across) for a fuller signal
        const v = sample(d, W, H, cx + (x + 0.5 - cx) * s, cy + (y + 0.5 - cy) * s, c);
        sa += v;
        sb += g;
        saa += v * v;
        sbb += g * g;
        sab += v * g;
        k++;
      }
      const cov = sab / k - (sa / k) * (sb / k);
      const va = saa / k - (sa / k) ** 2,
        vb = sbb / k - (sb / k) ** 2;
      return cov / Math.sqrt(Math.max(1e-9, va * vb));
    };
    let best = 0,
      bestC = -2;
    const R = CA_UNIT * 1.2;
    const stepS = R / 30;
    const cs: number[] = [];
    for (let i = -30; i <= 30; i++) {
      const v = corr(1 + i * stepS);
      cs.push(v);
      if (v > bestC) {
        bestC = v;
        best = i;
      }
    }
    // parabolic refinement
    let off = 0;
    if (best > -30 && best < 30) {
      const a = cs[best + 29],
        b = cs[best + 30],
        e = cs[best + 31];
      const den = a - 2 * b + e;
      if (Math.abs(den) > 1e-9) off = Math.max(-0.5, Math.min(0.5, (0.5 * (a - e)) / den));
    }
    const s = (best + off) * stepS;
    return Math.max(-100, Math.min(100, Math.round((s / CA_UNIT) * 100)));
  };
  return { caRed: fit(0), caBlue: fit(2), edges: n };
}

// ---------------------------------------------------------------------------
// Auto: Upright (level / vertical / full) from detected straight lines
// ---------------------------------------------------------------------------

interface Seg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  len: number;
  vertical: boolean;
}

/** Straight line segments (centred, half-diagonal units) via a Hough transform on edges. */
export function detectLines(src: Uint8ClampedArray, w: number, h: number): Seg[] {
  const { d, w: W, h: H } = downsample(src, w, h, 900);
  const L = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) L[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  const ex: number[] = [],
    ey: number[] = [],
    eo: number[] = [];
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      const gx = L[i - W + 1] + 2 * L[i + 1] + L[i + W + 1] - L[i - W - 1] - 2 * L[i - 1] - L[i + W - 1];
      const gy = L[i + W - 1] + 2 * L[i + W] + L[i + W + 1] - L[i - W - 1] - 2 * L[i - W] - L[i - W + 1];
      const m = Math.hypot(gx, gy);
      if (m < 90) continue;
      ex.push(x);
      ey.push(y);
      eo.push(Math.atan2(gy, gx)); // gradient angle; the line runs perpendicular
    }
  const nT = 180; // 1° steps over 0..180
  const diag = Math.ceil(Math.hypot(W, H));
  const nR = diag * 2 + 1;
  const acc = new Uint16Array(nT * nR);
  const cosT = new Float32Array(nT),
    sinT = new Float32Array(nT);
  for (let t = 0; t < nT; t++) {
    const a = (t * Math.PI) / nT;
    cosT[t] = Math.cos(a);
    sinT[t] = Math.sin(a);
  }
  // only near-vertical and near-horizontal lines (normal angle within 35° of 0/90/180)
  const allowed = (t: number) => t <= 35 || t >= 145 || (t >= 55 && t <= 125);
  for (let i = 0; i < ex.length; i++) {
    // vote only near the edge's own orientation (±4°)
    const tg = Math.round((((eo[i] % Math.PI) + Math.PI) % Math.PI) * (nT / Math.PI));
    for (let dt = -4; dt <= 4; dt++) {
      const t = (tg + dt + nT) % nT;
      if (!allowed(t)) continue;
      const r = Math.round(ex[i] * cosT[t] + ey[i] * sinT[t]) + diag;
      acc[t * nR + r]++;
    }
  }
  const minVotes = Math.max(25, Math.round(Math.min(W, H) * 0.1));
  const peaks: { t: number; r: number; v: number }[] = [];
  for (let t = 0; t < nT; t++)
    for (let r = 1; r < nR - 1; r++) {
      const v = acc[t * nR + r];
      if (v < minVotes) continue;
      let isMax = true;
      for (let dt = -3; dt <= 3 && isMax; dt++)
        for (let dr = -4; dr <= 4; dr++) {
          if (!dt && !dr) continue;
          const tt = (t + dt + nT) % nT,
            rr = r + dr;
          if (rr < 0 || rr >= nR) continue;
          if (acc[tt * nR + rr] > v || (acc[tt * nR + rr] === v && (dt < 0 || (dt === 0 && dr < 0)))) {
            isMax = false;
            break;
          }
        }
      if (isMax) peaks.push({ t, r: r - diag, v });
    }
  peaks.sort((a, b) => b.v - a.v);
  const D = Math.hypot(W / 2, H / 2);
  const segs: Seg[] = [];
  for (const pk of peaks.slice(0, 60)) {
    const c = cosT[pk.t],
      s = sinT[pk.t];
    // supporting edge pixels: near the line with a matching gradient direction
    let n = 0,
      sx = 0,
      sy = 0;
    const idx: number[] = [];
    for (let i = 0; i < ex.length; i++) {
      if (Math.abs(ex[i] * c + ey[i] * s - pk.r) > 2) continue;
      if (Math.abs(Math.sin(eo[i] - (pk.t * Math.PI) / nT)) > 0.12) continue;
      idx.push(i);
      sx += ex[i];
      sy += ey[i];
      n++;
    }
    if (n < minVotes * 0.8) continue;
    // total least squares: the line's exact direction (Hough bins are 1° wide)
    const mx = sx / n,
      my = sy / n;
    let sxx = 0,
      syy = 0,
      sxy = 0;
    for (const i of idx) {
      const dx = ex[i] - mx,
        dy = ey[i] - my;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy); // principal direction
    const ux = Math.cos(ang),
      uy = Math.sin(ang);
    let tmin = Infinity,
      tmax = -Infinity;
    for (const i of idx) {
      const t = (ex[i] - mx) * ux + (ey[i] - my) * uy;
      if (t < tmin) tmin = t;
      if (t > tmax) tmax = t;
    }
    const len = tmax - tmin;
    if (len < Math.min(W, H) * 0.12 || n / len < 0.35) continue;
    const vertical = pk.t <= 35 || pk.t >= 145;
    segs.push({
      x0: (mx + ux * tmin - W / 2) / D,
      y0: (my + uy * tmin - H / 2) / D,
      x1: (mx + ux * tmax - W / 2) / D,
      y1: (my + uy * tmax - H / 2) / D,
      len: len / D,
      vertical,
    });
  }
  return segs;
}

export type UprightMode = 'level' | 'vertical' | 'full' | 'auto';

/**
 * Finds Rotate / Vertical / Horizontal that make the detected lines level and/or upright.
 * Lines are matched through the inverse of the geometry (so the answer is exact for the
 * perspective model; distortion should be corrected first).
 */
export function solveUpright(
  segs: Seg[],
  base: LensParams,
  mode: UprightMode,
  w: number,
  h: number,
): Partial<LensParams> | null {
  const vs = segs.filter((s) => s.vertical);
  const hs = segs.filter((s) => !s.vertical);
  if (mode === 'level' && !hs.length && !vs.length) return null;
  if ((mode === 'vertical' || mode === 'full' || mode === 'auto') && vs.length < 2) return null;
  const angleErr = (p: LensParams) => {
    const M = geometryMatrix({ ...p, distortion: 0 }, 1, w, h);
    const Mi = inv3(M);
    if (!Mi) return Infinity;
    const fwd = (x: number, y: number): [number, number] => {
      const X = Mi[0] * x + Mi[1] * y + Mi[2],
        Y = Mi[3] * x + Mi[4] * y + Mi[5],
        Z = Mi[6] * x + Mi[7] * y + Mi[8];
      return [X / Z, Y / Z];
    };
    let e = 0;
    const useV = mode !== 'level' || hs.length === 0;
    const useH = mode === 'level' || mode === 'full' || (mode === 'auto' && hs.length >= 2);
    const cap = (a: number) => Math.min(a * a, 0.03); // capped near 10°, so lines that really slant don't decide
    if (useV)
      for (const s of vs) {
        const [ax, ay] = fwd(s.x0, s.y0),
          [bx, by] = fwd(s.x1, s.y1);
        let a = Math.atan2(bx - ax, by - ay);
        if (a > Math.PI / 2) a -= Math.PI;
        if (a < -Math.PI / 2) a += Math.PI;
        e += cap(a) * s.len;
      }
    if (useH)
      for (const s of hs) {
        const [ax, ay] = fwd(s.x0, s.y0),
          [bx, by] = fwd(s.x1, s.y1);
        let a = Math.atan2(by - ay, bx - ax);
        if (a > Math.PI / 2) a -= Math.PI;
        if (a < -Math.PI / 2) a += Math.PI;
        e += cap(a) * s.len * (mode === 'auto' ? 0.5 : 1);
      }
    return e;
  };
  const keys: ('rotate' | 'vertical' | 'horizontal')[] =
    mode === 'level' ? ['rotate'] : mode === 'vertical' ? ['rotate', 'vertical'] : ['rotate', 'vertical', 'horizontal'];
  const range = { rotate: [-10, 10], vertical: [-100, 100], horizontal: [-100, 100] } as const;
  const p: LensParams = { ...base, rotate: 0, vertical: 0, horizontal: 0 };
  // coarse grid on rotate first, then coordinate descent with shrinking steps
  let bestE = angleErr(p);
  for (let r = -10; r <= 10; r += 0.5) {
    const e = angleErr({ ...p, rotate: r });
    if (e < bestE) {
      bestE = e;
      p.rotate = r;
    }
  }
  let step = { rotate: 0.5, vertical: 16, horizontal: 16 };
  for (let it = 0; it < 60; it++) {
    let improved = false;
    for (const k of keys) {
      for (const dir of [-1, 1]) {
        const v = Math.max(range[k][0], Math.min(range[k][1], p[k] + dir * step[k]));
        const e = angleErr({ ...p, [k]: v });
        if (e < bestE - 1e-12) {
          bestE = e;
          p[k] = v;
          improved = true;
        }
      }
    }
    if (!improved) {
      step = { rotate: step.rotate / 2, vertical: step.vertical / 2, horizontal: step.horizontal / 2 };
      if (step.rotate < 0.01 && step.vertical < 0.2) break;
    }
  }
  const out: Partial<LensParams> = { rotate: Math.round(p.rotate * 10) / 10 };
  if (keys.includes('vertical')) out.vertical = Math.round(p.vertical);
  if (keys.includes('horizontal')) out.horizontal = Math.round(p.horizontal);
  if (mode === 'level') {
    out.vertical = base.vertical;
    out.horizontal = base.horizontal;
  } else if (mode === 'vertical') out.horizontal = 0;
  return out;
}
