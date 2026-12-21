/**
 * Shape layers: rectangles, ellipses, polygons, stars, lines, arrows and pen paths.
 *
 * A shape is vector data in photo 0–1 coordinates, drawn fresh at whatever size is being rendered
 * (like fill layers), so exports stay sharp. Live shapes (`geom`) keep their box, corner radius and
 * number of sides editable; editing a single point turns them into a plain path (`paths`).
 * Stroke width and corner radius are in photo pixels.
 */
import type { LayerTransform, StudioLayer } from '../studio.svelte';
import { affinePoint, meshMapper, type Box, type Pt } from './freeTransform';

type ShapeKind = 'rect' | 'ellipse' | 'polygon' | 'star' | 'line' | 'arrow' | 'path';
export type LiveShapeKind = Exclude<ShapeKind, 'path'>;

export const SHAPE_KINDS: [LiveShapeKind, string][] = [
  ['rect', 'Rectangle'],
  ['ellipse', 'Ellipse'],
  ['polygon', 'Polygon'],
  ['star', 'Star'],
  ['line', 'Line'],
  ['arrow', 'Arrow'],
];
export const SHAPE_LABEL: Record<ShapeKind, string> = {
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  polygon: 'Polygon',
  star: 'Star',
  line: 'Line',
  arrow: 'Arrow',
  path: 'Path',
};

/** An anchor with optional in / out handles (absolute, photo 0–1). */
export interface PathNode {
  x: number;
  y: number;
  ix?: number;
  iy?: number;
  ox?: number;
  oy?: number;
  /** Handles stay in line when one is dragged. */
  smooth?: boolean;
}
export interface SubPath {
  nodes: PathNode[];
  closed: boolean;
}

export interface ShapeSpec {
  kind: ShapeKind;
  /** Live shapes: the dragged box (line / arrow: start → end), photo 0–1. */
  geom?: { x0: number; y0: number; x1: number; y1: number };
  /** Paths (pen, or a live shape whose points were edited). */
  paths?: SubPath[];
  fill: string;
  fillOn: boolean;
  stroke: string;
  strokeOn: boolean;
  /** Photo pixels. */
  strokeWidth: number;
  dash?: 'solid' | 'dash' | 'dot';
  /** Rectangle corner radius, photo pixels. */
  radius?: number;
  /** Polygon / star points. */
  sides?: number;
  /** Star: inner radius as a share of the outer one. */
  inner?: number;
  arrowStart?: boolean;
  arrowEnd?: boolean;
}

export interface ShapeStyle {
  fill: string;
  fillOn: boolean;
  stroke: string;
  strokeOn: boolean;
  strokeWidth: number;
  dash: 'solid' | 'dash' | 'dot';
  radius: number;
  sides: number;
  inner: number;
}

export function cloneShape(s: ShapeSpec): ShapeSpec {
  return {
    ...s,
    geom: s.geom ? { ...s.geom } : undefined,
    paths: s.paths?.map((p) => ({ closed: p.closed, nodes: p.nodes.map((n) => ({ ...n })) })),
  };
}

/** Lines and paths with no closed outline: their stroke always shows (else they'd be invisible). */
export function isOpenShape(s: ShapeSpec, paths: SubPath[]): boolean {
  return s.kind === 'line' || s.kind === 'arrow' || paths.every((p) => !p.closed);
}

const K = 0.5522847498; // circle by four cubic curves

/** The shape's outline as paths in photo 0–1 coordinates (imgW / imgH: photo size in pixels). */
export function shapePaths(s: ShapeSpec, imgW: number, imgH: number): SubPath[] {
  if (s.kind === 'path' || !s.geom) return s.paths ?? [];
  const g = s.geom;
  if (s.kind === 'line' || s.kind === 'arrow')
    return [
      {
        closed: false,
        nodes: [
          { x: g.x0, y: g.y0 },
          { x: g.x1, y: g.y1 },
        ],
      },
    ];
  const x0 = Math.min(g.x0, g.x1),
    x1 = Math.max(g.x0, g.x1);
  const y0 = Math.min(g.y0, g.y1),
    y1 = Math.max(g.y0, g.y1);
  const cx = (x0 + x1) / 2,
    cy = (y0 + y1) / 2,
    rx = (x1 - x0) / 2,
    ry = (y1 - y0) / 2;
  if (s.kind === 'ellipse') {
    const kx = rx * K,
      ky = ry * K;
    return [
      {
        closed: true,
        nodes: [
          { x: cx, y: y0, ix: cx - kx, iy: y0, ox: cx + kx, oy: y0, smooth: true },
          { x: x1, y: cy, ix: x1, iy: cy - ky, ox: x1, oy: cy + ky, smooth: true },
          { x: cx, y: y1, ix: cx + kx, iy: y1, ox: cx - kx, oy: y1, smooth: true },
          { x: x0, y: cy, ix: x0, iy: cy + ky, ox: x0, oy: cy - ky, smooth: true },
        ],
      },
    ];
  }
  if (s.kind === 'rect') {
    // radius in pixels → photo units per axis, no bigger than half a side
    const rPx = Math.max(0, Math.min(s.radius ?? 0, rx * imgW, ry * imgH));
    if (rPx < 0.5)
      return [
        {
          closed: true,
          nodes: [
            { x: x0, y: y0 },
            { x: x1, y: y0 },
            { x: x1, y: y1 },
            { x: x0, y: y1 },
          ],
        },
      ];
    const ax = rPx / imgW,
      ay = rPx / imgH,
      kx = ax * K,
      ky = ay * K;
    return [
      {
        closed: true,
        nodes: [
          { x: x0 + ax, y: y0, ix: x0 + ax - kx, iy: y0 },
          { x: x1 - ax, y: y0, ox: x1 - ax + kx, oy: y0 },
          { x: x1, y: y0 + ay, ix: x1, iy: y0 + ay - ky },
          { x: x1, y: y1 - ay, ox: x1, oy: y1 - ay + ky },
          { x: x1 - ax, y: y1, ix: x1 - ax + kx, iy: y1 },
          { x: x0 + ax, y: y1, ox: x0 + ax - kx, oy: y1 },
          { x: x0, y: y1 - ay, ix: x0, iy: y1 - ay + ky },
          { x: x0, y: y0 + ay, ox: x0, oy: y0 + ay - ky },
        ],
      },
    ];
  }
  // polygon / star, fitted to the box
  const n = Math.max(3, Math.min(64, Math.round(s.sides ?? (s.kind === 'star' ? 5 : 6))));
  const pts: PathNode[] = [];
  const count = s.kind === 'star' ? n * 2 : n;
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / count;
    const r = s.kind === 'star' && i % 2 ? Math.max(0.05, Math.min(1, s.inner ?? 0.5)) : 1;
    pts.push({ x: cx + Math.cos(a) * rx * r, y: cy + Math.sin(a) * ry * r });
  }
  return [{ closed: true, nodes: pts }];
}

/** Path2D in pixel space (photo point (u, v) → (ox + u·w, oy + v·h)). */
export function toPath2D(paths: SubPath[], w: number, h: number, ox = 0, oy = 0): Path2D {
  const p = new Path2D();
  const X = (u: number) => ox + u * w;
  const Y = (v: number) => oy + v * h;
  for (const sp of paths) {
    const ns = sp.nodes;
    if (!ns.length) continue;
    p.moveTo(X(ns[0].x), Y(ns[0].y));
    const segs = sp.closed ? ns.length : ns.length - 1;
    for (let i = 0; i < segs; i++) {
      const a = ns[i];
      const b = ns[(i + 1) % ns.length];
      if (a.ox == null && b.ix == null) p.lineTo(X(b.x), Y(b.y));
      else p.bezierCurveTo(X(a.ox ?? a.x), Y(a.oy ?? a.y), X(b.ix ?? b.x), Y(b.iy ?? b.y), X(b.x), Y(b.y));
    }
    if (sp.closed) p.closePath();
  }
  return p;
}

/** SVG path data with every point passed through `map` (photo 0–1 → stage px). */
export function toSvgD(paths: SubPath[], map: (p: Pt) => Pt): string {
  const f = (p: Pt) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
  let d = '';
  for (const sp of paths) {
    const ns = sp.nodes;
    if (!ns.length) continue;
    d += `M${f(map([ns[0].x, ns[0].y]))}`;
    const segs = sp.closed ? ns.length : ns.length - 1;
    for (let i = 0; i < segs; i++) {
      const a = ns[i];
      const b = ns[(i + 1) % ns.length];
      if (a.ox == null && b.ix == null) d += `L${f(map([b.x, b.y]))}`;
      else d += `C${f(map([a.ox ?? a.x, a.oy ?? a.y]))} ${f(map([b.ix ?? b.x, b.iy ?? b.y]))} ${f(map([b.x, b.y]))}`;
    }
    if (sp.closed) d += 'Z';
  }
  return d;
}

/** Arrowheads at the open ends that want one, as closed triangles (pixel space). */
function arrowHeads(s: ShapeSpec, paths: SubPath[], w: number, h: number, lw: number): Path2D | null {
  const wantStart = s.arrowStart;
  const wantEnd = s.arrowEnd ?? s.kind === 'arrow';
  if (!wantStart && !wantEnd) return null;
  const p = new Path2D();
  const size = Math.max(lw * 4, 8);
  const head = (tip: Pt, from: Pt) => {
    const dx = tip[0] - from[0],
      dy = tip[1] - from[1];
    const d = Math.hypot(dx, dy) || 1;
    const ux = dx / d,
      uy = dy / d;
    const bx = tip[0] - ux * size,
      by = tip[1] - uy * size;
    p.moveTo(tip[0] + ux * lw * 0.5, tip[1] + uy * lw * 0.5);
    p.lineTo(bx - uy * size * 0.55, by + ux * size * 0.55);
    p.lineTo(bx + uy * size * 0.55, by - ux * size * 0.55);
    p.closePath();
  };
  for (const sp of paths) {
    if (sp.closed || sp.nodes.length < 2) continue;
    const ns = sp.nodes;
    const P = (n: PathNode): Pt => [n.x * w, n.y * h];
    if (wantEnd) {
      const e = ns[ns.length - 1];
      const prev = ns[ns.length - 2];
      head(
        P(e),
        e.ix != null
          ? [e.ix * w, (e.iy ?? e.y) * h]
          : prev.ox != null
            ? [prev.ox * w, (prev.oy ?? prev.y) * h]
            : P(prev),
      );
    }
    if (wantStart) {
      const s0 = ns[0];
      const nx = ns[1];
      head(
        P(s0),
        s0.ox != null ? [s0.ox * w, (s0.oy ?? s0.y) * h] : nx.ix != null ? [nx.ix * w, (nx.iy ?? nx.y) * h] : P(nx),
      );
    }
  }
  return p;
}

/** Short hash of the shape (cache keys). */
export function shapeKey(s: ShapeSpec): string {
  const j = JSON.stringify(s);
  let h = 2166136261;
  for (let i = 0; i < j.length; i++) h = Math.imul(h ^ j.charCodeAt(i), 16777619);
  return `${j.length}:${(h >>> 0).toString(36)}`;
}

const cache = new Map<string, HTMLCanvasElement>();

/** The shape drawn on a w×h canvas covering the photo. Cached (a few entries). */
export function renderShape(s: ShapeSpec, w: number, h: number, imgW: number, imgH: number): HTMLCanvasElement {
  w = Math.max(1, Math.round(w));
  h = Math.max(1, Math.round(h));
  const key = `${w}x${h}|${imgW}x${imgH}|${JSON.stringify(s)}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d')!;
  const paths = shapePaths(s, imgW, imgH);
  const path = toPath2D(paths, w, h);
  const open = isOpenShape(s, paths);
  // only closed outlines are filled
  const closed = paths.filter((p) => p.closed);
  if (s.fillOn && closed.length) {
    x.fillStyle = s.fill;
    x.fill(closed.length === paths.length ? path : toPath2D(closed, w, h), 'evenodd');
  }
  const lw = Math.max(0.5, s.strokeWidth * (w / Math.max(1, imgW)));
  // a line with its stroke off would vanish: lines always draw their stroke colour
  if (s.strokeOn || open) {
    x.strokeStyle = s.stroke;
    x.lineWidth = lw;
    x.lineJoin = 'round';
    x.lineCap = s.dash === 'dot' ? 'round' : 'butt';
    if (s.dash === 'dash') x.setLineDash([lw * 3, lw * 2]);
    else if (s.dash === 'dot') x.setLineDash([0.01, lw * 2]);
    x.stroke(path);
    x.setLineDash([]);
    const heads = arrowHeads(s, paths, w, h, lw);
    if (heads) {
      x.fillStyle = s.stroke;
      x.fill(heads);
    }
  }
  cache.set(key, c);
  while (cache.size > 8) cache.delete(cache.keys().next().value!);
  return c;
}

/** Box around the shape including its stroke (photo 0–1). */
export function shapeBounds(s: ShapeSpec, imgW: number, imgH: number): Box {
  const paths = shapePaths(s, imgW, imgH);
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  const add = (x?: number, y?: number) => {
    if (x == null || y == null) return;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  };
  for (const sp of paths)
    for (const n of sp.nodes) {
      add(n.x, n.y);
      add(n.ix, n.iy);
      add(n.ox, n.oy);
    }
  if (!isFinite(x0)) return { x: 0, y: 0, w: 0.001, h: 0.001 };
  const open = isOpenShape(s, paths);
  const heads = s.arrowStart || s.arrowEnd || s.kind === 'arrow';
  const padPx = s.strokeOn || open ? s.strokeWidth * (heads ? 4 : 0.75) + 2 : 1;
  const px = padPx / Math.max(1, imgW),
    py = padPx / Math.max(1, imgH);
  return { x: x0 - px, y: y0 - py, w: x1 - x0 + 2 * px, h: y1 - y0 + 2 * py };
}

/** Every point (anchors and handles) moved by `f`. */
export function mapPaths(paths: SubPath[], f: (p: Pt) => Pt): SubPath[] {
  const m = (x?: number, y?: number): [number | undefined, number | undefined] => {
    if (x == null || y == null) return [undefined, undefined];
    const r = f([x, y]);
    return [r[0], r[1]];
  };
  return paths.map((sp) => ({
    closed: sp.closed,
    nodes: sp.nodes.map((n) => {
      const [x, y] = f([n.x, n.y]);
      const [ix, iy] = m(n.ix, n.iy);
      const [ox, oy] = m(n.ox, n.oy);
      const out: PathNode = { x, y };
      if (ix != null) {
        out.ix = ix;
        out.iy = iy;
      }
      if (ox != null) {
        out.ox = ox;
        out.oy = oy;
      }
      if (n.smooth) out.smooth = true;
      return out;
    }),
  }));
}

/** The shape as a plain path (drops the live box). */
export function toPathShape(s: ShapeSpec, imgW: number, imgH: number): ShapeSpec {
  if (s.kind === 'path') return s;
  return {
    ...cloneShape(s),
    kind: 'path',
    paths: shapePaths(s, imgW, imgH),
    geom: undefined,
    arrowEnd: s.arrowEnd ?? s.kind === 'arrow',
  };
}

function isIdentity(t?: LayerTransform) {
  return (
    !t ||
    (!t.mesh &&
      Math.abs(t.x) < 1e-6 &&
      Math.abs(t.y) < 1e-6 &&
      Math.abs(t.scaleX - 1) < 1e-6 &&
      Math.abs(t.scaleY - 1) < 1e-6 &&
      Math.abs(t.rotation) < 1e-6 &&
      !t.flipH &&
      !t.flipV &&
      !t.skewX &&
      !t.skewY)
  );
}

/**
 * Puts a moved / scaled / rotated (or warped) shape layer's transform into its points, so the
 * shape stays sharp and its points can be edited where they show. Plain moves and scales keep a
 * live shape live; rotation, skew and warps turn it into a path. Returns the layer patch, or null.
 */
export function bakeShapeLayer(l: StudioLayer, imgW: number, imgH: number): Partial<StudioLayer> | null {
  const s = l.shape;
  if (!s || isIdentity(l.transform)) return null;
  const t = l.transform!;
  const b = l.bounds ?? { x: 0, y: 0, w: 1, h: 1 };
  const aspect = imgW / Math.max(1, imgH);
  let f: (p: Pt) => Pt;
  if (t.mesh) {
    const m = meshMapper(t.mesh);
    f = ([u, v]) => m((u - b.x) / Math.max(1e-9, b.w), (v - b.y) / Math.max(1e-9, b.h));
  } else f = ([u, v]) => affinePoint(t, b, aspect, u, v);
  const keepsLive = !t.mesh && s.kind !== 'path' && s.geom && Math.abs(t.rotation % 360) < 1e-6 && !t.skewX && !t.skewY;
  let next: ShapeSpec;
  if (keepsLive && s.geom) {
    const a = f([s.geom.x0, s.geom.y0]);
    const c = f([s.geom.x1, s.geom.y1]);
    next = { ...cloneShape(s), geom: { x0: a[0], y0: a[1], x1: c[0], y1: c[1] } };
  } else {
    const base = toPathShape(s, imgW, imgH);
    next = { ...base, paths: mapPaths(base.paths ?? [], f) };
  }
  // a scaled shape keeps its look: stroke and corner radius scale with it
  if (!t.mesh) {
    const k = Math.sqrt(Math.abs(t.scaleX * t.scaleY)) || 1;
    if (Math.abs(k - 1) > 1e-4) {
      next.strokeWidth = Math.max(0.5, Math.round(next.strokeWidth * k * 10) / 10);
      if (next.radius) next.radius = Math.round(next.radius * k * 10) / 10;
    }
  }
  return { shape: next, bounds: shapeBounds(next, imgW, imgH), transform: undefined };
}

/** Even-odd test: is photo point (u, v) inside the shape (or on its stroke)? */
export function hitShape(s: ShapeSpec, u: number, v: number, imgW: number, imgH: number, tolPx = 6): boolean {
  const c = hitCtx();
  const paths = shapePaths(s, imgW, imgH);
  const path = toPath2D(paths, imgW, imgH);
  const x = u * imgW,
    y = v * imgH;
  const open = isOpenShape(s, paths);
  const closed = paths.filter((p) => p.closed);
  if (s.fillOn && closed.length && c.isPointInPath(toPath2D(closed, imgW, imgH), x, y, 'evenodd')) return true;
  c.lineWidth = Math.max(s.strokeOn || open ? s.strokeWidth : 0, 0) + tolPx * 2;
  return c.isPointInStroke(path, x, y);
}
let _hit: CanvasRenderingContext2D | null = null;
function hitCtx() {
  if (!_hit) _hit = document.createElement('canvas').getContext('2d')!;
  return _hit;
}

/** Splits segment i (node i → i+1) of a sub-path at t, adding a node there. */
export function splitSegment(sp: SubPath, i: number, t: number): SubPath {
  const ns = sp.nodes.map((n) => ({ ...n }));
  const a = ns[i];
  const j = (i + 1) % ns.length;
  const b = ns[j];
  const lerp = (p: Pt, q: Pt, k: number): Pt => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
  const P0: Pt = [a.x, a.y];
  const P1: Pt = [a.ox ?? a.x, a.oy ?? a.y];
  const P2: Pt = [b.ix ?? b.x, b.iy ?? b.y];
  const P3: Pt = [b.x, b.y];
  let mid: PathNode;
  if (a.ox == null && b.ix == null) {
    const m = lerp(P0, P3, t);
    mid = { x: m[0], y: m[1] };
  } else {
    const A = lerp(P0, P1, t),
      B = lerp(P1, P2, t),
      C = lerp(P2, P3, t);
    const D = lerp(A, B, t),
      E = lerp(B, C, t),
      F = lerp(D, E, t);
    a.ox = A[0];
    a.oy = A[1];
    b.ix = C[0];
    b.iy = C[1];
    mid = { x: F[0], y: F[1], ix: D[0], iy: D[1], ox: E[0], oy: E[1], smooth: true };
  }
  ns.splice(i + 1, 0, mid);
  return { closed: sp.closed, nodes: ns };
}

/** Point on segment i at t (photo 0–1). */
export function segmentPoint(sp: SubPath, i: number, t: number): Pt {
  const a = sp.nodes[i];
  const b = sp.nodes[(i + 1) % sp.nodes.length];
  const u = 1 - t;
  const p1: Pt = [a.ox ?? a.x, a.oy ?? a.y];
  const p2: Pt = [b.ix ?? b.x, b.iy ?? b.y];
  return [
    u * u * u * a.x + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * b.x,
    u * u * u * a.y + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * b.y,
  ];
}

/** Fills the shape into a 0/255 mask (w×h covers the photo). */
export function shapeMask(s: ShapeSpec, w: number, h: number, imgW: number, imgH: number, soft = false): Uint8Array {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.fillStyle = '#fff';
  x.fill(toPath2D(shapePaths(s, imgW, imgH), w, h), 'evenodd');
  const d = x.getImageData(0, 0, w, h).data;
  const a = new Uint8Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = soft ? d[i * 4 + 3] : d[i * 4 + 3] >= 128 ? 255 : 0;
  return a;
}
