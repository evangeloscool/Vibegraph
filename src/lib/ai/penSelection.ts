import type { VisionLocateResult } from './visionLocate';
import { shapeMask, type SubPath } from '../layers/shapes';
import { maskDims, photoPixels, type ContentMask } from '../selection/classicSelect';
import { fitCubicBezierNodes, maskToBezierPaths } from '../selection/maskToPenPath';
import { traceOutline } from '../selection/penTrace';

type Point = { x: number; y: number };
type Plan = { mask: ContentMask; paths: SubPath[] };
function raster(paths: SubPath[], w: number, h: number): ContentMask {
  return {
    w,
    h,
    a: shapeMask(
      { kind: 'path', paths, fill: '#fff', fillOn: true, stroke: '#000', strokeOn: false, strokeWidth: 0 },
      w,
      h,
      w,
      h,
    ),
  };
}

function contains(m: ContentMask, p: Point) {
  return m.a[Math.min(m.h - 1, Math.floor(p.y * m.h)) * m.w + Math.min(m.w - 1, Math.floor(p.x * m.w))] >= 128;
}
function matches(m: ContentMask, loc: VisionLocateResult) {
  return loc.points.every((p) => contains(m, p)) && !loc.negativePoints.some((p) => contains(m, p));
}

function simple(points: Point[]) {
  const turn = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const n = points.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = points[i],
      b = points[(i + 1) % n];
    if (Math.hypot(a.x - b.x, a.y - b.y) < 0.0001) return false;
    for (let j = i + 2; j < n; j++) {
      if (!i && j === n - 1) continue;
      const c = points[j],
        d = points[(j + 1) % n];
      if (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0) return false;
    }
  }
  return true;
}

export async function planPen(loc: VisionLocateResult): Promise<Plan | null> {
  if (!loc.boundary || loc.method === 'sam') return null;
  const { w, h } = maskDims();
  const rings = [loc.boundary, ...(loc.holes ?? [])].map((r) => {
    const a = r[0],
      b = r.at(-1);
    return a && b && a.x === b.x && a.y === b.y ? r.slice(0, -1) : r;
  });
  if (!rings.every(simple)) return null;
  function build(paths: SubPath[]): Plan | null {
    const mask = raster([paths[0]], w, h);
    // Subtractions must be interior, disjoint, and supported by exclusion clicks.
    for (const hole of paths.slice(1)) {
      const cut = raster([hole], w, h);
      if (!loc.negativePoints.some((p) => contains(cut, p))) return null;
      for (let i = 0; i < cut.a.length; i++) {
        if (cut.a[i] && mask.a[i] < 255) return null;
        mask.a[i] -= cut.a[i];
      }
    }
    if (!loc.points.every((p) => contains(mask, p))) return null;
    return { mask, paths };
  }
  const original = build(rings.map((r) => ({ closed: true, nodes: fitCubicBezierNodes(r.map((p) => [p.x, p.y])) })));
  try {
    const img = await photoPixels(w, h);
    const traced = rings.map((r) => traceOutline(r, img)?.path);
    const aligned = traced.every((p) => !!p) ? build(traced as SubPath[]) : null;
    if (aligned && matches(aligned.mask, loc)) return aligned;
  } catch {
    /* The unadjusted path may still be valid. */
  }
  return original;
}

export function acceptsPen(plan: Plan, loc: VisionLocateResult) {
  return matches(plan.mask, loc);
}

export function combinePen(model: ContentMask, plan: Plan | null, loc: VisionLocateResult): Plan | null {
  const { w, h, a } = model;
  const clipped = { w, h, a: a.slice() };
  let before = 0,
    after = 0;
  for (let i = 0; i < a.length; i++) {
    if (plan) clipped.a[i] = Math.min(a[i], plan.mask.a[i]);
    before += a[i];
    after += clipped.a[i];
  }
  if (!after || after < before * 0.65 || !matches(clipped, loc)) return null;
  const paths = maskToBezierPaths(clipped, 0.001);
  if (!paths.length) return null;
  const mask = raster(paths, w, h);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference += Math.abs(mask.a[i] - clipped.a[i]);
  // Reject a curve fit that loses thin details, holes or user exclusions.
  return difference <= after * 0.035 && matches(mask, loc) ? { mask, paths } : null;
}

// Try a small displacement of nearby anchors toward the repaired contour.
// Keep a change only if it reduces the disagreement with the proposed repair
// without changing protected samples or a larger area than the repair itself.
export function correctAnchors(
  paths: SubPath[],
  current: ContentMask,
  target: ContentMask,
  protectedPixels: Set<number>,
) {
  const { w, h } = current;
  let left = w,
    right = -1,
    top = h,
    bottom = -1,
    delta = 0;
  for (let i = 0; i < current.a.length; i++) {
    if (current.a[i] >= 128 === target.a[i] >= 128) continue;
    const x = i % w,
      y = Math.floor(i / w);
    delta++;
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  if (!delta) return null;
  const candidates = paths
    .flatMap((p, k) =>
      p.nodes.map((n, j) => ({
        k,
        j,
        dist: Math.hypot(Math.max(0, left - n.x * w, n.x * w - right), Math.max(0, top - n.y * h, n.y * h - bottom)),
      })),
    )
    .sort((a, b) => a.dist - b.dist);
  let best: Plan | null = null,
    score = delta;
  const radius = Math.min(12, Math.max(2, Math.ceil(Math.sqrt(delta) / 2)));
  for (const { k, j, dist } of candidates.slice(0, 2)) {
    if (dist > radius * 2) break;
    for (const [x, y] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      const trial = paths.slice();
      const nodes = paths[k].nodes.slice();
      const n = { ...nodes[j] };
      const dx = (x * radius) / w,
        dy = (y * radius) / h;
      n.x += dx;
      n.y += dy;
      if (n.x < 0 || n.x > 1 || n.y < 0 || n.y > 1) continue;
      if (n.ix != null) n.ix += dx;
      if (n.ox != null) n.ox += dx;
      if (n.iy != null) n.iy += dy;
      if (n.oy != null) n.oy += dy;
      nodes[j] = n;
      if (!simple(nodes)) continue;
      trial[k] = { closed: true, nodes };
      const mask = raster(trial, w, h);
      if ([...protectedPixels].some((i) => mask.a[i] >= 128 !== current.a[i] >= 128)) continue;
      let error = 0,
        changed = 0;
      for (let i = 0; i < mask.a.length; i++) {
        if (mask.a[i] >= 128 !== target.a[i] >= 128) error++;
        if (mask.a[i] >= 128 !== current.a[i] >= 128) changed++;
        if (error >= score || changed > delta) break;
      }
      if (changed <= delta && error < score && error <= delta * 0.85) {
        best = { mask, paths: trial };
        score = error;
      }
    }
  }
  return best;
}
