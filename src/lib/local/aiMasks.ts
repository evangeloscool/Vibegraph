/**
 * AI masks: Subject, Sky and Background, made offline with the EdgeTAM click-select model that already runs on the PC (no AI service call).
 *
 * EdgeTAM answers "what object is at this point?", so:
 *  - Subject: AI-detected subject boxes when the photo has them; otherwise a grid of points,
 *    each answer scored for being central, a sensible size, and not touching many photo edges.
 *  - Sky: points along the top edge; answers that touch the top, sit high, and are blue or
 *    bright are merged.
 *  - Background: the subject, inverted.
 * The result is an ordinary mask (selection/masks.ts), like one made by hand.
 */
import type { EdgeTamMaskCandidate, EdgeTamPoint } from '../selection/edgeTam';
import { studio } from '../studio.svelte';
import type { SceneObject } from '../selection/sceneObjects';
import {
  commitSelection,
  maskDims,
  nextMaskName,
  photoPixels,
  type ContentMask,
  type SelectOp,
} from '../selection/classicSelect';
import type { AiMaskSource } from './localAdjustments';

const MASK_LONG = 1024;

function maskSize(): { w: number; h: number } {
  const { width, height } = studio.imageDimensions;
  const k = MASK_LONG / Math.max(width, height, 1);
  return { w: Math.max(8, Math.round(width * k)), h: Math.max(8, Math.round(height * k)) };
}

/** Paints a candidate (content space) into a w×h 0/1 buffer. */
function paint(c: EdgeTamMaskCandidate, w: number, h: number, into?: Uint8Array): Uint8Array {
  const out = into ?? new Uint8Array(w * h);
  const x0 = Math.max(0, Math.floor(c.nx * w));
  const y0 = Math.max(0, Math.floor(c.ny * h));
  const x1 = Math.min(w, Math.ceil((c.nx + c.nw) * w));
  const y1 = Math.min(h, Math.ceil((c.ny + c.nh) * h));
  for (let y = y0; y < y1; y++) {
    const my = Math.min(c.height - 1, Math.floor((((y + 0.5) / h - c.ny) / c.nh) * c.height));
    if (my < 0) continue;
    for (let x = x0; x < x1; x++) {
      const mx = Math.min(c.width - 1, Math.floor((((x + 0.5) / w - c.nx) / c.nw) * c.width));
      if (mx >= 0 && c.alpha[my * c.width + mx] > 127) out[y * w + x] = 1;
    }
  }
  return out;
}

interface Stats {
  area: number;
  cx: number;
  cy: number;
  /** How many of the 4 photo edges the mask touches. */
  edges: number;
  touchesTop: boolean;
}

function stats(m: Uint8Array, w: number, h: number): Stats {
  let n = 0;
  let sx = 0;
  let sy = 0;
  let top = false;
  let bottom = false;
  let left = false;
  let right = false;
  const bx = Math.max(1, Math.round(w * 0.01));
  const by = Math.max(1, Math.round(h * 0.01));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!m[y * w + x]) continue;
      n++;
      sx += x;
      sy += y;
      if (y < by) top = true;
      if (y >= h - by) bottom = true;
      if (x < bx) left = true;
      if (x >= w - bx) right = true;
    }
  }
  return {
    area: n / (w * h),
    cx: n ? sx / n / w : 0.5,
    cy: n ? sy / n / h : 0.5,
    edges: +top + +bottom + +left + +right,
    touchesTop: top,
  };
}

/** Mean colour of the photo under the mask. */
function meanColor(m: Uint8Array, px: Uint8ClampedArray) {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let k = 0; k < m.length; k++) {
    if (!m[k]) continue;
    r += px[k * 4];
    g += px[k * 4 + 1];
    b += px[k * 4 + 2];
    n++;
  }
  return n ? { r: r / n, g: g / n, b: b / n } : { r: 0, g: 0, b: 0 };
}

/**
 * Share of the mask whose colour also occurs around the photo's border. Walls, floors and skies
 * reach the border, so they score high; subjects score low. `upperOnly` leaves the lower half of the border out.
 */
function borderLikeShare(m: Uint8Array, px: Uint8ClampedArray, w: number, h: number, upperOnly = false): number {
  const ring: number[] = [];
  const bw = Math.max(2, Math.round(w * 0.03));
  const bh = Math.max(2, Math.round(h * 0.03));
  const stepR = Math.max(1, Math.round((w + h) / 160));
  for (let x = 0; x < w; x += stepR)
    for (const y of upperOnly ? [Math.floor(bh / 2)] : [Math.floor(bh / 2), h - 1 - Math.floor(bh / 2)])
      ring.push(y * w + x);
  for (let y = 0; y < (upperOnly ? h / 2 : h); y += stepR)
    for (const x of [Math.floor(bw / 2), w - 1 - Math.floor(bw / 2)]) ring.push(y * w + x);
  const samples = ring.map((k) => [px[k * 4], px[k * 4 + 1], px[k * 4 + 2]]);
  let n = 0;
  let like = 0;
  const step = 5;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const k = y * w + x;
      if (!m[k]) continue;
      n++;
      const r = px[k * 4];
      const g = px[k * 4 + 1];
      const b = px[k * 4 + 2];
      for (const [sr, sg, sb] of samples) {
        if (Math.abs(r - sr) + Math.abs(g - sg) + Math.abs(b - sb) < 36) {
          like++;
          break;
        }
      }
    }
  }
  return n ? like / n : 1;
}

async function prompt(points: EdgeTamPoint[], box?: { x0: number; y0: number; x1: number; y1: number }) {
  if (!studio.segmentPrompt) return [];
  return (await studio.segmentPrompt({ points, box })) ?? [];
}

// ---------------------------------------------------------------------------
// Finders
// ---------------------------------------------------------------------------

async function findSubject(w: number, h: number): Promise<Uint8Array | null> {
  const cr = studio.contentRect;
  // 1. Subjects the AI already found in this photo (their boxes make very clean prompts)
  const known = studio.sceneObjects.filter(
    (o) => !o.maskDataUrl && (o.category === 'subject' || o.category === 'person'),
  ); // boxes only: anything with a mask was made by hand
  if (known.length) {
    const acc = new Uint8Array(w * h);
    let any = false;
    for (const o of known.slice(0, 4)) {
      const b = {
        x0: (o.box.x - cr.x) / cr.w,
        y0: (o.box.y - cr.y) / cr.h,
        x1: (o.box.x + o.box.w - cr.x) / cr.w,
        y1: (o.box.y + o.box.h - cr.y) / cr.h,
      };
      const cands = await prompt([], b);
      const best = cands.slice().sort((p, q) => q.iou - p.iou)[0];
      if (best) {
        paint(best, w, h, acc);
        any = true;
      }
    }
    if (any) return acc;
  }

  // 2. A grid of points over the middle; score every answer
  const px = (await photoPixels(w, h)).data;
  type Scored = { mask: Uint8Array; score: number; point: EdgeTamPoint; distinct: number };
  const scored: Scored[] = [];
  for (const gy of [0.3, 0.45, 0.6, 0.75]) {
    for (const gx of [0.3, 0.5, 0.7]) {
      const point: EdgeTamPoint = { x: gx, y: gy, label: 1 };
      const cands = await prompt([point]);
      for (const c of cands) {
        const mask = paint(c, w, h);
        const s = stats(mask, w, h);
        if (s.area < 0.01 || s.area > 0.8) continue;
        const edgeScore = s.edges <= 1 ? 1 : s.edges === 2 ? 0.45 : 0.08;
        const dist = Math.hypot(s.cx - 0.5, (s.cy - 0.5) * 0.8);
        const central = Math.max(0.05, 1 - dist * 1.6);
        const size = Math.sqrt(Math.min(s.area, 0.35) / 0.35);
        const distinct = 1 - borderLikeShare(mask, px, w, h);
        scored.push({
          mask,
          point,
          distinct,
          score: edgeScore * central * size * (0.5 + c.iou / 2) * (0.05 + distinct ** 2),
        });
      }
    }
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];

  // The model answers per part (jeans, arm, hair). Ask once more with every subject-like point
  // as "include" and the photo corners as "exclude": that returns the whole subject.
  const seen = new Set<string>();
  const positives: EdgeTamPoint[] = [];
  for (const s of scored) {
    const key = `${s.point.x},${s.point.y}`;
    if (seen.has(key) || s.score < best.score * 0.25 || s.distinct < 0.45) continue;
    seen.add(key);
    positives.push(s.point);
    if (positives.length >= 6) break;
  }
  const negatives: EdgeTamPoint[] = [
    { x: 0.03, y: 0.03, label: 0 },
    { x: 0.97, y: 0.03, label: 0 },
    { x: 0.5, y: 0.02, label: 0 },
    { x: 0.03, y: 0.97, label: 0 },
    { x: 0.97, y: 0.97, label: 0 },
  ];
  let out = best.mask.slice();
  const whole = await prompt([...positives, ...negatives]);
  let bestWhole: { mask: Uint8Array; area: number } | null = null;
  for (const c of whole) {
    const mask = paint(c, w, h);
    const st = stats(mask, w, h);
    if (st.area > 0.7 || st.edges >= 3) continue;
    if (borderLikeShare(mask, px, w, h) > 0.75) continue;
    // must contain most of the best part, i.e. be the same subject, only more of it
    let inPart = 0;
    let partN = 0;
    for (let k = 0; k < mask.length; k++)
      if (best.mask[k]) {
        partN++;
        if (mask[k]) inPart++;
      }
    if (partN && inPart / partN < 0.6) continue;
    if (!bestWhole || st.area > bestWhole.area) bestWhole = { mask, area: st.area };
  }
  if (bestWhole) for (let k = 0; k < out.length; k++) if (bestWhole.mask[k]) out[k] = 1;
  return (await cutOffByFrame(out, px, w, h)) ?? out;
}

/** How sure the model must be that a subject goes on past the bottom of the photo. */
const CUT_OFF_SURE = 0.85;

/**
 * A portrait's shoulders reach the bottom and often both sides, which above looks like a background. A box from
 * the top of what was found down to the bottom of the photo finds the whole person.
 */
async function cutOffByFrame(part: Uint8Array, px: Uint8ClampedArray, w: number, h: number) {
  const partSize = part.reduce((n, v) => n + v, 0);
  const top = Math.floor(part.indexOf(1) / w) / h;
  let best: { mask: Uint8Array; iou: number } | null = null;
  for (const c of await prompt([], { x0: 0, y0: Math.max(0, top - 0.02), x1: 1, y1: 1 })) {
    if (c.iou < CUT_OFF_SURE || c.iou <= (best?.iou ?? 0)) continue;
    const mask = paint(c, w, h);
    const s = stats(mask, w, h);
    if (s.touchesTop || s.area > 0.8 || borderLikeShare(mask, px, w, h, true) > 0.35) continue;
    let kept = 0;
    for (let k = 0; k < mask.length; k++) if (part[k] && mask[k]) kept++;
    if (kept >= partSize * 0.9) best = { mask, iou: c.iou };
  }
  return best?.mask;
}

async function findSky(w: number, h: number): Promise<Uint8Array | null> {
  const cr = studio.contentRect;
  const px = (await photoPixels(w, h)).data;
  const acc = new Uint8Array(w * h);
  let any = false;

  const known = studio.sceneObjects.filter((o) => o.category === 'sky');
  const tries: { points: EdgeTamPoint[]; box?: { x0: number; y0: number; x1: number; y1: number } }[] = known.map(
    (o) => ({
      points: [],
      box: {
        x0: (o.box.x - cr.x) / cr.w,
        y0: (o.box.y - cr.y) / cr.h,
        x1: (o.box.x + o.box.w - cr.x) / cr.w,
        y1: (o.box.y + o.box.h - cr.y) / cr.h,
      },
    }),
  );
  for (const x of [0.12, 0.35, 0.5, 0.65, 0.88]) tries.push({ points: [{ x, y: 0.04, label: 1 }] });

  for (const t of tries) {
    const cands = await prompt(t.points, t.box);
    // Sky is usually the biggest answer for a point at the top
    for (const c of cands.slice().sort((a, b) => b.pixelCount - a.pixelCount)) {
      const mask = paint(c, w, h);
      const s = stats(mask, w, h);
      if (!s.touchesTop || s.area < 0.01 || s.area > 0.9 || s.cy > 0.55) continue;
      const { r, g, b } = meanColor(mask, px);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const blue = b > r + 8 && b >= g - 10;
      const bright = lum > 175 && Math.max(r, g, b) - Math.min(r, g, b) < 60; // overcast / haze
      const dusk = r > b && lum > 110 && s.cy < 0.4 && t.box === undefined && s.area > 0.08; // sunset band
      if (!(blue || bright || dusk || t.box)) continue;
      for (let k = 0; k < acc.length; k++) if (mask[k]) acc[k] = 1;
      any = true;
      break;
    }
  }
  if (!any) return null;
  fillSkyHoles(acc, px, w, h);
  return acc;
}

/**
 * Clouds, the sun and haze come back as separate objects, leaving holes in the sky. Fill
 * non-sky patches that never reach the bottom of the photo and are bright or bluish.
 */
function fillSkyHoles(sky: Uint8Array, px: Uint8ClampedArray, w: number, h: number) {
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let start = 0; start < sky.length; start++) {
    if (sky[start] || seen[start]) continue;
    const comp: number[] = [];
    let touchesBottom = false;
    let bright = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const k = stack.pop()!;
      comp.push(k);
      const x = k % w;
      const y = (k / w) | 0;
      if (y >= h - 2) touchesBottom = true;
      const r = px[k * 4];
      const g = px[k * 4 + 1];
      const b = px[k * 4 + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum > 170 || (b > r + 8 && b >= g - 10)) bright++;
      if (x > 0 && !sky[k - 1] && !seen[k - 1]) {
        seen[k - 1] = 1;
        stack.push(k - 1);
      }
      if (x < w - 1 && !sky[k + 1] && !seen[k + 1]) {
        seen[k + 1] = 1;
        stack.push(k + 1);
      }
      if (y > 0 && !sky[k - w] && !seen[k - w]) {
        seen[k - w] = 1;
        stack.push(k - w);
      }
      if (y < h - 1 && !sky[k + w] && !seen[k + w]) {
        seen[k + w] = 1;
        stack.push(k + w);
      }
    }
    if (!touchesBottom && bright / comp.length > 0.7) for (const k of comp) sky[k] = 1;
  }
}

// ---------------------------------------------------------------------------
// Mask images
// ---------------------------------------------------------------------------

/** The finder's small 0/1 grid at full mask size, with smooth edges. */
function fullSize(m: Uint8Array, w: number, h: number): ContentMask {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d')!;
  const img = x.createImageData(w, h);
  for (let k = 0; k < m.length; k++) img.data[k * 4 + 3] = m[k] ? 255 : 0;
  x.putImageData(img, 0, 0);
  const d = maskDims();
  const big = document.createElement('canvas');
  big.width = d.w;
  big.height = d.h;
  const bx = big.getContext('2d', { willReadFrequently: true })!;
  bx.imageSmoothingQuality = 'high';
  bx.filter = `blur(${(Math.min(d.w, d.h) * 0.001).toFixed(2)}px)`;
  bx.drawImage(c, 0, 0, d.w, d.h);
  const px = bx.getImageData(0, 0, d.w, d.h).data;
  const a = new Uint8Array(d.w * d.h);
  for (let k = 0; k < a.length; k++) a[k] = px[k * 4 + 3];
  return { ...d, a };
}

let busy = false;

/** Finds the subject / sky / background: a new mask, or combined with the selected one. */
export async function addAiMask(
  source: Exclude<AiMaskSource, 'object'>,
  op: SelectOp = 'new',
): Promise<SceneObject | null> {
  if (busy || !studio.hasImage) return null;
  if (!studio.segmentPrompt) {
    studio.showToast('The selection model is not ready yet', 'info', 2000);
    return null;
  }
  busy = true;
  studio.isSegmenting = true;
  const what = source === 'sky' ? 'sky' : 'subject';
  studio.showToast(`Finding the ${what}…`, 'info', 8000);
  try {
    const { w, h } = maskSize();
    const mask = source === 'sky' ? await findSky(w, h) : await findSubject(w, h);
    if (!mask) {
      studio.showToast(
        source === 'sky' ? 'No sky found in this photo' : 'No clear subject found: try Object and click it',
        'info',
        2600,
      );
      return null;
    }
    if (source === 'background') for (let k = 0; k < mask.length; k++) mask[k] = mask[k] ? 0 : 1;
    const name = source === 'sky' ? 'Sky' : source === 'background' ? 'Background' : 'Subject';
    const fresh = op === 'new' || !studio.selectedObject?.maskDataUrl;
    const label = studio.sceneObjects.some((o) => o.shortLabel === name) ? nextMaskName(name) : name;
    if (
      !commitSelection(
        fullSize(mask, w, h),
        fresh ? 'new' : op,
        name,
        fresh ? { label, shortLabel: label, savedMask: true } : undefined,
      )
    )
      return null;
    studio.activeTool = 'select';
    studio.showObjectOverlay = true;
    studio.showToast(
      fresh ? `${label} selected` : `${name} combined with ${studio.selectedObject?.shortLabel ?? 'the mask'}`,
      'success',
      1800,
    );
    return studio.selectedObject;
  } finally {
    busy = false;
    studio.isSegmenting = false;
  }
}
