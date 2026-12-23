/**
 * Liquify: push, twirl, pucker, bloat, smooth and restore the photo with a brush.
 *
 * Kept as a grid of offsets: for each point of the result, where in the photo to take the
 * pixel from (dx as a fraction of the width, dy of the height). Applied after retouch, before
 * adjustments and layers, at whatever size is being drawn (preview or full-size export).
 * A field is never changed in place: every stroke makes a new one, so undo snapshots can share it.
 */

export interface LiquifyField {
  cols: number;
  rows: number;
  dx: Float32Array;
  dy: Float32Array;
}

export type LiquifyMode = 'push' | 'twirl' | 'pucker' | 'bloat' | 'smooth' | 'restore';
export const LIQUIFY_MODES: [LiquifyMode, string, string][] = [
  ['push', 'Push', 'Drag to push pixels along'],
  ['twirl', 'Twirl', 'Hold to twirl clockwise (Alt: anticlockwise)'],
  ['pucker', 'Pucker', 'Hold to shrink towards the brush centre'],
  ['bloat', 'Bloat', 'Hold to swell out from the brush centre'],
  ['smooth', 'Smooth', 'Evens out bumpy warping'],
  ['restore', 'Restore', 'Paints the photo back to how it was'],
];

export function emptyField(aspect: number): LiquifyField {
  const cols = 160;
  const rows = Math.max(24, Math.min(320, Math.round(cols / Math.max(0.2, aspect))));
  return { cols, rows, dx: new Float32Array(cols * rows), dy: new Float32Array(cols * rows) };
}

export function isEmptyField(f: LiquifyField | null | undefined): boolean {
  if (!f) return true;
  for (let i = 0; i < f.dx.length; i++) if (Math.abs(f.dx[i]) > 1e-5 || Math.abs(f.dy[i]) > 1e-5) return false;
  return true;
}

/** Bilinear look-up of the field at u, v (0–1). */
export function sampleField(f: LiquifyField, u: number, v: number): [number, number] {
  const gx = Math.max(0, Math.min(f.cols - 1, u * (f.cols - 1)));
  const gy = Math.max(0, Math.min(f.rows - 1, v * (f.rows - 1)));
  const x0 = Math.floor(gx),
    y0 = Math.floor(gy);
  const x1 = Math.min(f.cols - 1, x0 + 1),
    y1 = Math.min(f.rows - 1, y0 + 1);
  const tx = gx - x0,
    ty = gy - y0;
  const i00 = y0 * f.cols + x0,
    i10 = y0 * f.cols + x1,
    i01 = y1 * f.cols + x0,
    i11 = y1 * f.cols + x1;
  const a = (1 - tx) * (1 - ty),
    b = tx * (1 - ty),
    c = (1 - tx) * ty,
    d = tx * ty;
  return [
    f.dx[i00] * a + f.dx[i10] * b + f.dx[i01] * c + f.dx[i11] * d,
    f.dy[i00] * a + f.dy[i10] * b + f.dy[i01] * c + f.dy[i11] * d,
  ];
}

interface Dab {
  mode: LiquifyMode;
  /** Brush centre, photo 0–1. */
  u: number;
  v: number;
  /** Brush radius as a fraction of the photo width. */
  radius: number;
  /** 0–1. */
  strength: number;
  /** Push: how far the brush moved since the last dab (photo 0–1). */
  du?: number;
  dv?: number;
  /** Twirl the other way. */
  reverse?: boolean;
}

/**
 * One brush dab: returns a new field. `aspect` = photo width / height (so the brush is round).
 * Each change composes with what is there: the new offset at p is the old offset where the
 * dab sends p, plus the dab's own move.
 */
export function applyDab(f: LiquifyField, dab: Dab, aspect: number): LiquifyField {
  const out: LiquifyField = { cols: f.cols, rows: f.rows, dx: f.dx.slice(), dy: f.dy.slice() };
  const r = Math.max(1e-4, dab.radius);
  const rv = r * aspect; // radius in v units
  const gx0 = Math.max(0, Math.floor((dab.u - r) * (f.cols - 1)));
  const gx1 = Math.min(f.cols - 1, Math.ceil((dab.u + r) * (f.cols - 1)));
  const gy0 = Math.max(0, Math.floor((dab.v - rv) * (f.rows - 1)));
  const gy1 = Math.min(f.rows - 1, Math.ceil((dab.v + rv) * (f.rows - 1)));
  const s = Math.max(0, Math.min(1, dab.strength));
  for (let gy = gy0; gy <= gy1; gy++) {
    const v = gy / (f.rows - 1);
    for (let gx = gx0; gx <= gx1; gx++) {
      const u = gx / (f.cols - 1);
      const ox = u - dab.u;
      const oy = (v - dab.v) / aspect; // in width units
      const d2 = (ox * ox + oy * oy) / (r * r);
      if (d2 >= 1) continue;
      const w = (1 - d2) * (1 - d2) * s;
      const i = gy * f.cols + gx;
      // where this point should now take its pixel from, before the old field (u units / v units)
      let qu = u,
        qv = v;
      switch (dab.mode) {
        case 'push':
          qu = u - (dab.du ?? 0) * w;
          qv = v - (dab.dv ?? 0) * w;
          break;
        case 'pucker':
        case 'bloat': {
          const k = (dab.mode === 'pucker' ? 1 : -1) * 0.06 * w;
          qu = u + ox * k;
          qv = v + oy * aspect * k;
          break;
        }
        case 'twirl': {
          const a = (dab.reverse ? 1 : -1) * 0.09 * w;
          const c = Math.cos(a),
            sn = Math.sin(a);
          qu = dab.u + ox * c - oy * sn;
          qv = dab.v + (ox * sn + oy * c) * aspect;
          break;
        }
        case 'restore':
          out.dx[i] = f.dx[i] * (1 - w * 0.35);
          out.dy[i] = f.dy[i] * (1 - w * 0.35);
          continue;
        case 'smooth': {
          let sx = 0,
            sy = 0,
            n = 0;
          for (let yy = Math.max(0, gy - 2); yy <= Math.min(f.rows - 1, gy + 2); yy++)
            for (let xx = Math.max(0, gx - 2); xx <= Math.min(f.cols - 1, gx + 2); xx++) {
              const j = yy * f.cols + xx;
              sx += f.dx[j];
              sy += f.dy[j];
              n++;
            }
          out.dx[i] = f.dx[i] + (sx / n - f.dx[i]) * w * 0.5;
          out.dy[i] = f.dy[i] + (sy / n - f.dy[i]) * w * 0.5;
          continue;
        }
      }
      const [pdx, pdy] = sampleField(f, qu, qv);
      out.dx[i] = qu - u + pdx;
      out.dy[i] = qv - v + pdy;
    }
  }
  return out;
}

/** Field `outer` applied after `inner`: one field doing both. */
export function composeFields(inner: LiquifyField, outer: LiquifyField): LiquifyField {
  const out: LiquifyField = {
    cols: inner.cols,
    rows: inner.rows,
    dx: new Float32Array(inner.dx.length),
    dy: new Float32Array(inner.dy.length),
  };
  for (let gy = 0; gy < inner.rows; gy++) {
    const v = gy / (inner.rows - 1);
    for (let gx = 0; gx < inner.cols; gx++) {
      const u = gx / (inner.cols - 1);
      const i = gy * inner.cols + gx;
      const [sx, sy] = sampleField(outer, u, v);
      const [ix, iy] = sampleField(inner, u + sx, v + sy);
      out.dx[i] = sx + ix;
      out.dy[i] = sy + iy;
    }
  }
  return out;
}

/**
 * Warps `src` (pixels of a w×h area) by the field into `dst`. `box` limits the work to part of
 * the area (pixels outside it are copied as they are).
 */
export function warpPixels(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  w: number,
  h: number,
  f: LiquifyField,
  box?: { x0: number; y0: number; x1: number; y1: number },
) {
  if (dst !== src) dst.set(src);
  const bx0 = Math.max(0, Math.floor(box?.x0 ?? 0)),
    by0 = Math.max(0, Math.floor(box?.y0 ?? 0));
  const bx1 = Math.min(w, Math.ceil(box?.x1 ?? w)),
    by1 = Math.min(h, Math.ceil(box?.y1 ?? h));
  const cx = (f.cols - 1) / Math.max(1, w - 1);
  const cy = (f.rows - 1) / Math.max(1, h - 1);
  for (let y = by0; y < by1; y++) {
    const gy = y * cy;
    const y0 = Math.min(f.rows - 2, Math.floor(gy));
    const ty = gy - y0;
    for (let x = bx0; x < bx1; x++) {
      const gx = x * cx;
      const x0 = Math.min(f.cols - 2, Math.floor(gx));
      const tx = gx - x0;
      const i00 = y0 * f.cols + x0;
      const i01 = i00 + f.cols;
      const a = (1 - tx) * (1 - ty),
        b = tx * (1 - ty),
        c = (1 - tx) * ty,
        d = tx * ty;
      const ddx = f.dx[i00] * a + f.dx[i00 + 1] * b + f.dx[i01] * c + f.dx[i01 + 1] * d;
      const ddy = f.dy[i00] * a + f.dy[i00 + 1] * b + f.dy[i01] * c + f.dy[i01 + 1] * d;
      if (ddx === 0 && ddy === 0) continue;
      let sx = x + ddx * (w - 1);
      let sy = y + ddy * (h - 1);
      sx = sx < 0 ? 0 : sx > w - 1 ? w - 1 : sx;
      sy = sy < 0 ? 0 : sy > h - 1 ? h - 1 : sy;
      const px = Math.min(w - 2, Math.floor(sx)),
        py = Math.min(h - 2, Math.floor(sy));
      const fx = sx - px,
        fy = sy - py;
      const p00 = (py * w + px) * 4,
        p10 = p00 + 4,
        p01 = p00 + w * 4,
        p11 = p01 + 4;
      const wa = (1 - fx) * (1 - fy),
        wb = fx * (1 - fy),
        wc = (1 - fx) * fy,
        wd = fx * fy;
      const o = (y * w + x) * 4;
      dst[o] = src[p00] * wa + src[p10] * wb + src[p01] * wc + src[p11] * wd;
      dst[o + 1] = src[p00 + 1] * wa + src[p10 + 1] * wb + src[p01 + 1] * wc + src[p11 + 1] * wd;
      dst[o + 2] = src[p00 + 2] * wa + src[p10 + 2] * wb + src[p01 + 2] * wc + src[p11 + 2] * wd;
      dst[o + 3] = src[p00 + 3] * wa + src[p10 + 3] * wb + src[p01 + 3] * wc + src[p11 + 3] * wd;
    }
  }
}

/** The area of the field that moves anything, in 0–1 (null when nothing moves). */
function fieldBox(f: LiquifyField): { u0: number; v0: number; u1: number; v1: number } | null {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -1,
    y1 = -1;
  for (let gy = 0; gy < f.rows; gy++)
    for (let gx = 0; gx < f.cols; gx++) {
      const i = gy * f.cols + gx;
      if (Math.abs(f.dx[i]) > 1e-6 || Math.abs(f.dy[i]) > 1e-6) {
        if (gx < x0) x0 = gx;
        if (gx > x1) x1 = gx;
        if (gy < y0) y0 = gy;
        if (gy > y1) y1 = gy;
      }
    }
  if (x1 < 0) return null;
  return {
    u0: Math.max(0, (x0 - 1) / (f.cols - 1)),
    v0: Math.max(0, (y0 - 1) / (f.rows - 1)),
    u1: Math.min(1, (x1 + 1) / (f.cols - 1)),
    v1: Math.min(1, (y1 + 1) / (f.rows - 1)),
  };
}

/** Applies the field to a drawn area of `ctx` (the photo, drawn into `rect`). */
export function applyLiquify(
  ctx: CanvasRenderingContext2D,
  f: LiquifyField | null | undefined,
  rect: { x: number; y: number; w: number; h: number },
) {
  if (!f) return;
  const fb = fieldBox(f);
  if (!fb) return;
  const x = Math.round(rect.x),
    y = Math.round(rect.y);
  const w = Math.max(2, Math.round(rect.w)),
    h = Math.max(2, Math.round(rect.h));
  const img = ctx.getImageData(x, y, w, h);
  const out = new ImageData(w, h);
  warpPixels(img.data, out.data, w, h, f, { x0: fb.u0 * w, y0: fb.v0 * h, x1: fb.u1 * w + 1, y1: fb.v1 * h + 1 });
  ctx.putImageData(out, x, y);
}

// ---- saving ----

function toB64(a: Float32Array): string {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(s: string): Float32Array {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}
export type SavedField = { cols: number; rows: number; dx: string; dy: string };
/** Fields never change in place and undo steps share them, so each is encoded once. */
const encoded = new WeakMap<Float32Array, SavedField>();
export function encodeField(f: LiquifyField | null | undefined): SavedField | null {
  if (!f) return null;
  let s = encoded.get(f.dx);
  if (!s) encoded.set(f.dx, (s = { cols: f.cols, rows: f.rows, dx: toB64(f.dx), dy: toB64(f.dy) }));
  return s;
}
/** Older files kept the undo steps' fields as plain number lists: { "0": 0.1, "1": … }. */
const numbers = (v: unknown) =>
  typeof v === 'string' ? fromB64(v) : Float32Array.from(Object.values((v ?? {}) as Record<string, number>));
export function decodeField(s: unknown): LiquifyField | null {
  const o = s as SavedField | null;
  if (!o) return null;
  try {
    const dx = numbers(o.dx),
      dy = numbers(o.dy);
    if (dx.length !== o.cols * o.rows || dy.length !== dx.length) return null;
    return { cols: o.cols, rows: o.rows, dx, dy };
  } catch {
    return null;
  }
}
