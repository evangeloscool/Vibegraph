/** Mask pixels for local edits: filling, outlining and previewing them. */
import { alphaToMask } from '../../util/canvas';
import { studio } from '../../studio.svelte';
import type { ContentMask } from '../../selection/classicSelect';
import type { EdgeTamMaskCandidate } from '../../selection/edgeTam';

/** Adds a selection candidate to a whole-photo mask. */
export function paintCandidateIntoMask(cand: EdgeTamMaskCandidate, out: ContentMask) {
  const { w, h, a } = out;
  const x0 = Math.max(0, Math.floor(cand.nx * w));
  const y0 = Math.max(0, Math.floor(cand.ny * h));
  const x1 = Math.min(w, Math.ceil((cand.nx + cand.nw) * w));
  const y1 = Math.min(h, Math.ceil((cand.ny + cand.nh) * h));
  const spanX = Math.max(1, x1 - x0);
  const spanY = Math.max(1, y1 - y0);
  for (let y = y0; y < y1; y++) {
    const sy = Math.min(cand.height - 1, Math.floor(((y - y0) / spanY) * cand.height));
    const sRow = sy * cand.width;
    const dRow = y * w;
    for (let x = x0; x < x1; x++) {
      const sx = Math.min(cand.width - 1, Math.floor(((x - x0) / spanX) * cand.width));
      if (cand.alpha[sRow + sx] >= 128) a[dRow + x] = 255;
    }
  }
}

export const contentMaskToLayerMask = ({ a, w, h }: ContentMask) => alphaToMask(a, w, h, 0.75, 16);

/** Outline of a mask (Moore neighbour tracing), simplified with Douglas-Peucker. */
export function extractMaskContour(mask: ContentMask, epsilonPx = 2.2): Array<[number, number]> {
  const { w, h, a } = mask;
  const isOn = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && a[y * w + x] >= 128;

  let sx = -1;
  let sy = -1;
  outer: for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (a[row + x] >= 128) {
        sx = x;
        sy = y;
        break outer;
      }
    }
  }
  if (sx < 0) return [];

  // 8-connected clockwise offsets
  const dx = [0, 1, 1, 1, 0, -1, -1, -1];
  const dy = [-1, -1, 0, 1, 1, 1, 0, -1];
  const raw: Array<[number, number]> = [[sx, sy]];
  let cx = sx;
  let cy = sy;
  let dir = 7; // came from west/north-west
  const maxSteps = Math.min(w * h, 16000);

  for (let step = 0; step < maxSteps; step++) {
    let found = false;
    const startDir = (dir + 6) & 7; // turn left 90° to hug boundary
    for (let k = 0; k < 8; k++) {
      const nd = (startDir + k) & 7;
      const nx = cx + dx[nd];
      const ny = cy + dy[nd];
      if (isOn(nx, ny)) {
        cx = nx;
        cy = ny;
        dir = nd;
        found = true;
        break;
      }
    }
    if (!found || (cx === sx && cy === sy && raw.length > 4)) break;
    raw.push([cx, cy]);
  }
  if (raw.length < 4) return [];

  const keep = new Uint8Array(raw.length);
  keep[0] = 1;
  keep[raw.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, raw.length - 1]];
  const epsSq = epsilonPx * epsilonPx;

  while (stack.length > 0) {
    const [i0, i1] = stack.pop()!;
    if (i1 - i0 <= 1) continue;
    const [x0, y0] = raw[i0];
    const [x1, y1] = raw[i1];
    const vx = x1 - x0;
    const vy = y1 - y0;
    const lenSq = vx * vx + vy * vy;
    let bestIdx = -1;
    let bestDistSq = -1;
    for (let i = i0 + 1; i < i1; i++) {
      const [px, py] = raw[i];
      let dSq: number;
      if (lenSq < 1e-6) {
        dSq = (px - x0) * (px - x0) + (py - y0) * (py - y0);
      } else {
        const t = Math.max(0, Math.min(1, ((px - x0) * vx + (py - y0) * vy) / lenSq));
        const projX = x0 + t * vx;
        const projY = y0 + t * vy;
        dSq = (px - projX) * (px - projX) + (py - projY) * (py - projY);
      }
      if (dSq > bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && bestDistSq > epsSq) {
      keep[bestIdx] = 1;
      stack.push([i0, bestIdx], [bestIdx, i1]);
    }
  }

  const out: Array<[number, number]> = [];
  for (let i = 0; i < raw.length; i++) {
    if (keep[i]) out.push([raw[i][0] / w, raw[i][1] / h]);
  }
  return out.length >= 3
    ? out
    : raw.filter((_, i) => i % Math.max(1, Math.floor(raw.length / 24)) === 0).map(([x, y]) => [x / w, y / h]);
}

/** The photo with the mask in magenta, for the AI to check. */
export async function renderMaskCheckPreview(mask: ContentMask): Promise<string | null> {
  const url = studio.uploadedImageUrl;
  if (!url) return null;
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const maxSide = 768;
    const k = Math.min(1, maxSide / Math.max(1, img.naturalWidth, img.naturalHeight));
    const pw = Math.max(64, Math.round(img.naturalWidth * k));
    const ph = Math.max(64, Math.round(img.naturalHeight * k));

    const c = document.createElement('canvas');
    c.width = pw;
    c.height = ph;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, pw, ph);

    const mc = document.createElement('canvas');
    mc.width = mask.w;
    mc.height = mask.h;
    const mctx = mc.getContext('2d')!;
    const id = mctx.createImageData(mask.w, mask.h);
    const { w, h, a } = mask;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const p = row + x;
        if (a[p] < 128) continue;
        const isEdge =
          x === 0 ||
          y === 0 ||
          x === w - 1 ||
          y === h - 1 ||
          a[p - 1] < 128 ||
          a[p + 1] < 128 ||
          a[p - w] < 128 ||
          a[p + w] < 128;
        const o = p * 4;
        id.data[o] = 255;
        id.data[o + 1] = isEdge ? 20 : 0;
        id.data[o + 2] = 190;
        id.data[o + 3] = isEdge ? 245 : 115;
      }
    }
    mctx.putImageData(id, 0, 0);
    ctx.drawImage(mc, 0, 0, pw, ph);
    return c.toDataURL('image/jpeg', 0.82);
  } catch {
    return null;
  }
}
