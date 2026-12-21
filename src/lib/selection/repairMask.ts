import { MinCut } from './mincut';
import type { ContentMask } from './classicSelect';

export type RepairPoint = { x: number; y: number; add: boolean };
type Patch = { indices: number[]; score: number };

// Evaluate a small edit against the original photograph. The graph can
// change only the requested side of the mask, inside a bounded neighborhood.
// The boundary outside that neighborhood stays fixed.
function propose(
  mask: ContentMask,
  pixels: Uint8ClampedArray,
  point: RepairPoint,
  radius: number,
  originalArea: number,
  anchors: Set<number>,
): Patch | null {
  const { w, h, a } = mask;
  const { x, y, add } = point;
  const seed = y * w + x;
  const wanted = (i: number) => a[i] >= 128 === add;
  if (wanted(seed) || (add && pixels[4 * seed + 3] < 128)) return null;
  const left = Math.max(0, x - radius),
    right = Math.min(w - 1, x + radius);
  const top = Math.max(0, y - radius),
    bottom = Math.min(h - 1, y + radius);
  const width = right - left + 1;
  const nodes = new Int32Array(width * (bottom - top + 1)).fill(-1);
  const indices: number[] = [];
  const nodeAt = (u: number, v: number) =>
    u < left || u > right || v < top || v > bottom ? -1 : nodes[(v - top) * width + u - left];
  const difference = (i: number, j: number) =>
    Math.max(
      Math.abs(pixels[4 * i] - pixels[4 * j]),
      Math.abs(pixels[4 * i + 1] - pixels[4 * j + 1]),
      Math.abs(pixels[4 * i + 2] - pixels[4 * j + 2]),
    );
  const link = (i: number, j: number) => 4 + Math.round(300 / (1 + (difference(i, j) / 8) ** 2));
  for (let v = top; v <= bottom; v++)
    for (let u = left; u <= right; u++) {
      const i = v * w + u;
      if (
        wanted(i) ||
        anchors.has(i) ||
        (add && pixels[4 * i + 3] < 128) ||
        (u - x) ** 2 + (v - y) ** 2 > radius * radius
      )
        continue;
      nodes[(v - top) * width + u - left] = indices.length;
      indices.push(i);
    }
  if (nodeAt(x, y) < 0) return null;
  const graph = new MinCut(indices.length, 2 * indices.length);
  const neighbors = (i: number, visit: (j: number, k: number) => void) => {
    const u = i % w,
      v = Math.floor(i / w);
    if (u) visit(i - 1, nodeAt(u - 1, v));
    if (u < w - 1) visit(i + 1, nodeAt(u + 1, v));
    if (v) visit(i - w, nodeAt(u, v - 1));
    if (v < h - 1) visit(i + w, nodeAt(u, v + 1));
  };
  for (let t = 0; t < indices.length; t++) {
    const i = indices[t];
    const d2 = ((i % w) - x) ** 2 + (Math.floor(i / w) - y) ** 2;
    const delta = difference(seed, i);
    // Source = apply the correction. Distant or dissimilar pixels are
    // progressively more expensive to change. Only the click is forced.
    const stay = 3 + Math.round((26 * d2) / (radius * radius) + Math.min(250, (delta * delta) / 36));
    graph.addTerminal(t, i === seed ? 10000 : 0, stay);
    neighbors(i, (j, k) => {
      const cost = link(i, j);
      if (k >= 0) {
        if (k < t) graph.addEdge(t, k, cost, cost);
      } else if (wanted(j)) graph.addTerminal(t, cost, 0);
      else graph.addTerminal(t, 0, cost);
    });
  }
  graph.solve();
  // Ignore independent changes made by the optimizer away from the hint.
  const seen = new Uint8Array(indices.length);
  const patch = [seed];
  seen[nodeAt(x, y)] = 1;
  for (let head = 0; head < patch.length; head++)
    neighbors(patch[head], (j, k) => {
      if (k >= 0 && !seen[k] && graph.isSource(k)) {
        seen[k] = 1;
        patch.push(j);
      }
    });
  if (patch.length < 5 || patch.length > originalArea * 0.12) return null;
  // A click alone cannot justify a change. The new boundary must cut
  // through fewer similar pixels than the old one, including patch ends.
  let oldCost = 0,
    newCost = 0,
    oldLength = 0,
    newLength = 0;
  for (const i of patch)
    neighbors(i, (j, k) => {
      if (k >= 0 && seen[k]) return;
      if (wanted(j)) {
        oldCost += link(i, j);
        oldLength++;
      } else {
        newCost += link(i, j);
        newLength++;
      }
    });
  if (!oldLength || !newLength || newLength > oldLength * 1.6) return null;
  const score = oldCost - newCost - 2 * patch.length;
  return score > oldCost * 0.06 ? { indices: patch, score } : null;
}

export function repairMask(
  mask: ContentMask,
  pixels: Uint8ClampedArray,
  points: RepairPoint[],
  protectedPixels: Set<number>,
): ContentMask | null {
  const { w, h, a } = mask;
  let area = 0;
  for (const value of a) if (value >= 128) area++;
  if (area < 64) return null;
  const result = { w, h, a: a.slice() };
  const radius = Math.min(84, Math.max(14, Math.round(Math.sqrt(area) * 0.3)));
  let changed = 0;
  for (const pt of points.slice(0, 4)) {
    const seed = pt.y * w + pt.x;
    if (a[seed] >= 128 === pt.add || result.a[seed] >= 128 === pt.add) continue;
    let best: Patch | null = null;
    for (const r of [Math.ceil(radius / 2), radius]) {
      const proposal = propose(result, pixels, pt, r, area, protectedPixels);
      if (proposal && (!best || proposal.score > best.score)) best = proposal;
    }
    if (!best || changed + best.indices.length > area * 0.18) continue;
    for (const index of best.indices) result.a[index] = pt.add ? pixels[4 * index + 3] : 0;
    changed += best.indices.length;
    protectedPixels.add(seed);
  }
  return changed ? result : null;
}
