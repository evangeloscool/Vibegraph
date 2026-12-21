/**
 * Free Transform for layers: skew (affine), distort / perspective (4 free corners) and warp
 * (a 4×4 grid of control points).
 *
 * Scale, rotate, skew and flip stay an affine transform (LayerTransform). Distort, perspective
 * and warp store a mesh: where the corners (n = 1) or a 4×4 grid (n = 3) of the layer's box end
 * up, in photo 0–1 coordinates. Corners map with a true perspective (homography); a warp grid
 * is a smooth Catmull-Rom surface through its points. Drawn as a fine triangle mesh, cached.
 */
import type { LayerTransform } from '../studio.svelte';

export interface LayerMesh {
  /** 1 = four corners (distort / perspective), 3 = warp grid (4×4 points), more = puppet warp grid. */
  n: number;
  /** (n+1)² points, row by row from the top-left, x,y in photo 0–1. */
  pts: number[];
}

export type Box = { x: number; y: number; w: number; h: number };
export type Pt = [number, number];

// ---------------------------------------------------------------------------
// Affine (scale / rotate / skew / flip / move), as compositeStudioLayer draws it
// ---------------------------------------------------------------------------

/** Where a photo point (0–1) of the layer lands under its affine transform. `aspect` = photo w/h. */
export function affinePoint(t: LayerTransform | undefined, b: Box, aspect: number, u: number, v: number): Pt {
  if (!t) return [u, v];
  const pcx = b.x + b.w / 2;
  const pcy = b.y + b.h / 2;
  let X = (u - pcx) * aspect * (t.flipH ? -1 : 1) * t.scaleX;
  let Y = (v - pcy) * (t.flipV ? -1 : 1) * t.scaleY;
  const kx = Math.tan(((t.skewX ?? 0) * Math.PI) / 180);
  const ky = Math.tan(((t.skewY ?? 0) * Math.PI) / 180);
  const X2 = X + kx * Y;
  const Y2 = Y + ky * X;
  const a = (t.rotation * Math.PI) / 180;
  X = X2 * Math.cos(a) - Y2 * Math.sin(a);
  Y = X2 * Math.sin(a) + Y2 * Math.cos(a);
  return [pcx + t.x + X / aspect, pcy + t.y + Y];
}

// ---------------------------------------------------------------------------
// Mesh
// ---------------------------------------------------------------------------

/** 3×3 homography taking the unit square's corners (TL, TR, BR, BL) to q. */
export function squareToQuad(q: Pt[]): number[] {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2,
    dx2 = x3 - x2,
    sx = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2,
    dy2 = y3 - y2,
    sy = y0 - y1 + y2 - y3;
  let g = 0,
    h = 0;
  if (Math.abs(sx) > 1e-12 || Math.abs(sy) > 1e-12) {
    const den = dx1 * dy2 - dx2 * dy1 || 1e-12;
    g = (sx * dy2 - dx2 * sy) / den;
    h = (dx1 * sy - sx * dy1) / den;
  }
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

function catmull(p0: number, p1: number, p2: number, p3: number, t: number) {
  const t2 = t * t,
    t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/** A smooth curve through 4 points (x or y values), t in 0–1 over the whole curve. */
/** Catmull-Rom through v (n+1 evenly spaced points) at t in 0–1. */
function curveN(v: number[], t: number) {
  const n = v.length - 1;
  const s = Math.max(0, Math.min(n - 1e-4, t * n));
  const i = Math.floor(s);
  const at = (k: number) => (k < 0 ? 2 * v[0] - v[1] : k > n ? 2 * v[n] - v[n - 1] : v[k]);
  return catmull(at(i - 1), at(i), at(i + 1), at(i + 2), s - i);
}

/** Maps (u, v) in the layer's box (0–1 each) through the mesh. */
export function meshMapper(m: LayerMesh): (u: number, v: number) => Pt {
  if (m.n === 1) {
    const q: Pt[] = [
      [m.pts[0], m.pts[1]],
      [m.pts[2], m.pts[3]],
      [m.pts[6], m.pts[7]],
      [m.pts[4], m.pts[5]],
    ];
    const H = squareToQuad(q);
    return (u, v) => {
      const w = H[6] * u + H[7] * v + H[8];
      return [(H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w];
    };
  }
  const n = m.n;
  const rowsX: number[][] = [],
    rowsY: number[][] = [];
  for (let r = 0; r <= n; r++) {
    const rx: number[] = [],
      ry: number[] = [];
    for (let c = 0; c <= n; c++) {
      rx.push(m.pts[(r * (n + 1) + c) * 2]);
      ry.push(m.pts[(r * (n + 1) + c) * 2 + 1]);
    }
    rowsX.push(rx);
    rowsY.push(ry);
  }
  if (n > 3) {
    // fine puppet grid: bilinear inside each cell is smooth enough and much cheaper
    return (u, v) => {
      const su = Math.max(0, Math.min(n - 1e-6, u * n)),
        sv = Math.max(0, Math.min(n - 1e-6, v * n));
      const c = Math.floor(su),
        r = Math.floor(sv),
        tu = su - c,
        tv = sv - r;
      const lx = (row: number[]) => row[c] + (row[c + 1] - row[c]) * tu;
      const x0 = lx(rowsX[r]),
        x1 = lx(rowsX[r + 1]),
        y0 = lx(rowsY[r]),
        y1 = lx(rowsY[r + 1]);
      return [x0 + (x1 - x0) * tv, y0 + (y1 - y0) * tv];
    };
  }
  return (u, v) => {
    const xs = rowsX.map((row) => curveN(row, u));
    const ys = rowsY.map((row) => curveN(row, u));
    return [curveN(xs, v), curveN(ys, v)];
  };
}

/** The mesh a layer would have now: its affine transform baked into corners or a grid. */
export function bakeMesh(t: LayerTransform | undefined, b: Box, aspect: number, n: number): LayerMesh {
  if (t?.mesh) {
    if (t.mesh.n === n) return { n, pts: [...t.mesh.pts] };
    const f = meshMapper(t.mesh);
    return { n, pts: gridPts(n, f) };
  }
  return { n, pts: gridPts(n, (u, v) => affinePoint(t, b, aspect, b.x + u * b.w, b.y + v * b.h)) };
}

export function gridPts(n: number, f: (u: number, v: number) => Pt): number[] {
  const pts: number[] = [];
  for (let r = 0; r <= n; r++) for (let c = 0; c <= n; c++) pts.push(...f(c / n, r / n));
  return pts;
}

/** Bounding box of a mesh (photo 0–1). */
export function meshBox(m: LayerMesh): Box {
  const f = meshMapper(m);
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (let i = 0; i <= 12; i++)
    for (let j = 0; j <= 12; j++) {
      if (i && j && i < 12 && j < 12) continue;
      const [x, y] = f(i / 12, j / 12);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const translateMesh = (m: LayerMesh, dx: number, dy: number): LayerMesh => ({
  n: m.n,
  pts: m.pts.map((p, i) => p + (i % 2 ? dy : dx)),
});

// ---------------------------------------------------------------------------
// Warp presets (applied to the current box: the four corners of a fresh grid)
// ---------------------------------------------------------------------------

export type WarpPreset = 'arc' | 'arch' | 'bulge' | 'flag' | 'wave' | 'squeeze' | 'rise';
export const WARP_PRESETS: [WarpPreset, string][] = [
  ['arc', 'Arc'],
  ['arch', 'Arch'],
  ['bulge', 'Bulge'],
  ['flag', 'Flag'],
  ['wave', 'Wave'],
  ['squeeze', 'Squeeze'],
  ['rise', 'Rise'],
];

/** A 4×4 warp grid over the box spanned by `corners` (TL, TR, BR, BL), bent by `bend` (-1…1). */
export function warpPreset(kind: WarpPreset, corners: Pt[], bend: number): LayerMesh {
  const H = squareToQuad(corners);
  const map = (u: number, v: number): Pt => {
    const w = H[6] * u + H[7] * v + H[8];
    return [(H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w];
  };
  const k = bend * 0.35;
  const pts: number[] = [];
  for (let r = 0; r <= 3; r++)
    for (let c = 0; c <= 3; c++) {
      const u = c / 3;
      const v = r / 3;
      const cu = u - 0.5;
      const cv = v - 0.5;
      let du = 0;
      let dv = 0;
      switch (kind) {
        case 'arc':
          dv = -k * (1 - 4 * cu * cu);
          break;
        case 'arch':
          dv = -k * (1 - 4 * cu * cu) * (1 - v * 0.5);
          break;
        case 'bulge':
          dv = -k * (1 - 4 * cu * cu) * Math.sign(-cv) * 0.6;
          du = k * (1 - 4 * cv * cv) * Math.sign(cu) * 0.3;
          break;
        case 'flag':
          dv = k * 0.6 * Math.sin(u * Math.PI * 2);
          break;
        case 'wave':
          dv = k * 0.5 * Math.sin(u * Math.PI * 2) * (v < 0.5 ? 1 : -1);
          break;
        case 'squeeze':
          du = -k * (1 - 4 * cv * cv) * Math.sign(cu) * 0.6;
          break;
        case 'rise':
          dv = -k * 0.6 * cu * 2;
          break;
      }
      pts.push(...map(u + du, v + dv));
    }
  return { n: 3, pts };
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** Draws one source triangle onto three destination points (affine), grown 0.6 px to hide seams. */
function triangle(ctx: CanvasRenderingContext2D, img: CanvasImageSource, s: number[], d: number[]) {
  const cx = (d[0] + d[2] + d[4]) / 3;
  const cy = (d[1] + d[3] + d[5]) / 3;
  const grow = (x: number, y: number): Pt => {
    const l = Math.hypot(x - cx, y - cy) || 1;
    return [x + ((x - cx) / l) * 0.6, y + ((y - cy) / l) * 0.6];
  };
  const [a0, a1] = grow(d[0], d[1]);
  const [b0, b1] = grow(d[2], d[3]);
  const [c0, c1] = grow(d[4], d[5]);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(a0, a1);
  ctx.lineTo(b0, b1);
  ctx.lineTo(c0, c1);
  ctx.closePath();
  ctx.clip();
  // affine from source to destination
  const [sx0, sy0, sx1, sy1, sx2, sy2] = s;
  const [dx0, dy0, dx1, dy1, dx2, dy2] = d;
  const den = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0) || 1e-9;
  const a = ((dx1 - dx0) * (sy2 - sy0) - (dx2 - dx0) * (sy1 - sy0)) / den;
  const b = ((dy1 - dy0) * (sy2 - sy0) - (dy2 - dy0) * (sy1 - sy0)) / den;
  const c = ((dx2 - dx0) * (sx1 - sx0) - (dx1 - dx0) * (sx2 - sx0)) / den;
  const dd = ((dy2 - dy0) * (sx1 - sx0) - (dy1 - dy0) * (sx2 - sx0)) / den;
  ctx.transform(a, b, c, dd, dx0 - a * sx0 - c * sy0, dy0 - b * sx0 - dd * sy0);
  // only the source triangle's own patch (much faster than the whole image for every triangle)
  const iw = (img as HTMLImageElement).naturalWidth || (img as HTMLCanvasElement).width;
  const ih = (img as HTMLImageElement).naturalHeight || (img as HTMLCanvasElement).height;
  const x0 = Math.max(0, Math.floor(Math.min(sx0, sx1, sx2)) - 2);
  const y0 = Math.max(0, Math.floor(Math.min(sy0, sy1, sy2)) - 2);
  const x1 = Math.min(iw, Math.ceil(Math.max(sx0, sx1, sx2)) + 2);
  const y1 = Math.min(ih, Math.ceil(Math.max(sy0, sy1, sy2)) + 2);
  if (x1 > x0 && y1 > y0) ctx.drawImage(img, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
  ctx.restore();
}

const meshCache = new Map<string, HTMLCanvasElement>();

/**
 * The layer image warped by its mesh, as a canvas covering `rect` (the photo area being drawn).
 * `src` is the layer image (covering the whole photo); `b` the layer's box in photo 0–1.
 */
export function warpedLayer(
  src: HTMLImageElement | HTMLCanvasElement,
  b: Box,
  mesh: LayerMesh,
  rect: Box,
  key: string,
): HTMLCanvasElement {
  const W = Math.max(1, Math.round(rect.w));
  const H = Math.max(1, Math.round(rect.h));
  const ck = `${key}|${W}x${H}|${mesh.pts.map((p) => p.toFixed(5)).join(',')}|${b.x},${b.y},${b.w},${b.h}`;
  const hit = meshCache.get(ck);
  if (hit) return hit;
  const sw = (src as HTMLImageElement).naturalWidth || src.width;
  const sh = (src as HTMLImageElement).naturalHeight || src.height;
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const ctx = out.getContext('2d')!;
  const f = meshMapper(mesh);
  const N = mesh.n === 1 ? 18 : Math.max(28, mesh.n * 2);
  const P: number[] = [];
  const S: number[] = [];
  for (let r = 0; r <= N; r++)
    for (let c = 0; c <= N; c++) {
      const u = c / N,
        v = r / N;
      const [x, y] = f(u, v);
      P.push(x * W, y * H);
      S.push((b.x + u * b.w) * sw, (b.y + v * b.h) * sh);
    }
  const at = (arr: number[], r: number, c: number) => {
    const i = (r * (N + 1) + c) * 2;
    return [arr[i], arr[i + 1]];
  };
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) {
      const s00 = at(S, r, c),
        s10 = at(S, r, c + 1),
        s01 = at(S, r + 1, c),
        s11 = at(S, r + 1, c + 1);
      const d00 = at(P, r, c),
        d10 = at(P, r, c + 1),
        d01 = at(P, r + 1, c),
        d11 = at(P, r + 1, c + 1);
      triangle(ctx, src, [...s00, ...s10, ...s11], [...d00, ...d10, ...d11]);
      triangle(ctx, src, [...s00, ...s11, ...s01], [...d00, ...d11, ...d01]);
    }
  meshCache.set(ck, out);
  if (meshCache.size > 6) meshCache.delete(meshCache.keys().next().value!);
  return out;
}
