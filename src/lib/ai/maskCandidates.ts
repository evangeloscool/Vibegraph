import type { EdgeTamMaskCandidate } from '../selection/edgeTam';

import type { VisionLocateResult } from './visionLocate';

export function candidateContainsPoint(c: EdgeTamMaskCandidate, pt: { x: number; y: number }): boolean {
  if (pt.x < c.nx || pt.x > c.nx + c.nw || pt.y < c.ny || pt.y > c.ny + c.nh) return false;
  const lx = Math.max(0, Math.min(c.width - 1, Math.floor(((pt.x - c.nx) / Math.max(1e-5, c.nw)) * c.width)));
  const ly = Math.max(0, Math.min(c.height - 1, Math.floor(((pt.y - c.ny) / Math.max(1e-5, c.nh)) * c.height)));
  return c.alpha[ly * c.width + lx] >= 128;
}

export function pickBestCandidate(
  cands: EdgeTamMaskCandidate[] | null | undefined,
  posPts: Array<{ x: number; y: number }>,
  negPts: Array<{ x: number; y: number }>,
  maxArea = 0.92,
): EdgeTamMaskCandidate | null {
  if (!cands || cands.length === 0) return null;
  const valid = cands.filter((c) => c.pixelCount > 0 && c.nw * c.nh <= maxArea);
  if (valid.length === 0) return null;
  let best: EdgeTamMaskCandidate | null = null;
  let bestScore = -Infinity;
  for (const c of valid) {
    if (negPts.some((pt) => candidateContainsPoint(c, pt))) continue;
    const hits = posPts.filter((pt) => candidateContainsPoint(c, pt)).length;
    if (!hits) continue;
    const score = hits * 2 + c.iou - (c.nw * c.nh > 0.65 ? 1.5 : 0);
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

/** The candidate that fills the box best without leaving it, and agrees with the clicks. */
export function pickInBox(
  cands: EdgeTamMaskCandidate[] | null | undefined,
  box: { x0: number; y0: number; x1: number; y1: number },
  pos: Array<{ x: number; y: number }>,
  neg: Array<{ x: number; y: number }>,
): EdgeTamMaskCandidate | null {
  let best: EdgeTamMaskCandidate | null = null,
    bestScore = 0.35;
  for (const c of cands ?? []) {
    if (!c.pixelCount) continue;
    const w = Math.min(box.x1, c.nx + c.nw) - Math.max(box.x0, c.nx),
      h = Math.min(box.y1, c.ny + c.nh) - Math.max(box.y0, c.ny);
    if (w <= 0 || h <= 0) continue;
    const shared = w * h,
      all = (box.x1 - box.x0) * (box.y1 - box.y0) + c.nw * c.nh - shared;
    const hits = pos.length ? pos.filter((p) => candidateContainsPoint(c, p)).length / pos.length : 1;
    const misses = neg.length ? neg.filter((p) => candidateContainsPoint(c, p)).length / neg.length : 0;
    const score = shared / all + 0.5 * (hits - 1) - 0.5 * misses + 0.1 * c.iou;
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

type PanelLimit = Pick<VisionLocateResult, 'boundary'>;

export function panelBox(location?: PanelLimit) {
  if (!location?.boundary?.length) return undefined;
  const xs = location.boundary.map((p) => p.x);
  const ys = location.boundary.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
