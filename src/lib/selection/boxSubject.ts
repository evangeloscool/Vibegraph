import type { EdgeTamBox, EdgeTamMaskCandidate } from './edgeTam';
import type { SceneObject } from './sceneObjects';

/** A plain marquee is a search region only for Magic Grab. Preserve edited masks. */
export function grabUsesBox(obj: SceneObject, alpha: Uint8Array) {
  if (
    !(obj.grabMarquee ?? obj.label === 'Rectangle selection') ||
    obj.maskInverted ||
    obj.maskExpand ||
    obj.maskFeather ||
    obj.edge ||
    obj.samBox ||
    obj.samPoints?.length ||
    !alpha.length
  )
    return false;
  let filled = 0;
  for (const a of alpha) if (a >= 128) filled++;
  return filled / alpha.length >= 0.96;
}

/** Reject blank, off-target and nearly solid box answers, even if they have the highest IoU. */
export function boxSubject(candidates: EdgeTamMaskCandidate[], box: EdgeTamBox) {
  const w = box.x1 - box.x0,
    h = box.y1 - box.y0;
  if (!(w > 0 && h > 0)) return null;
  let best: EdgeTamMaskCandidate | null = null,
    score = -Infinity;
  for (const c of candidates) {
    if (!c.width || !c.height || !c.nw || !c.nh || c.alpha.length !== c.width * c.height) continue;
    const alpha = c.alpha.slice();
    let inside = 0,
      outside = 0;
    for (let i = 0; i < alpha.length; i++) {
      if (!alpha[i]) continue;
      const x = c.nx + (((i % c.width) + 0.5) * c.nw) / c.width;
      const y = c.ny + ((Math.floor(i / c.width) + 0.5) * c.nh) / c.height;
      if (x < box.x0 || x > box.x1 || y < box.y0 || y > box.y1) {
        outside += alpha[i];
        alpha[i] = 0;
      } else inside += alpha[i];
    }
    const fraction = ((inside / (255 * alpha.length)) * c.nw * c.nh) / (w * h);
    if (fraction < 0.015 || fraction > 0.94 || outside > inside * 0.25) continue;
    const fit = Math.min(1, c.nw / w) * Math.min(1, c.nh / h);
    const rank = c.iou + 0.18 * fit;
    if (rank > score) {
      best = { ...c, alpha, pixelCount: Math.round(inside / 255) };
      score = rank;
    }
  }
  return best;
}
