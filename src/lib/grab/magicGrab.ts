/**
 * AI Magic Grab.
 *
 *  1. Hole fill: Nano Banana repaints what was behind the grabbed object (hair, skin,
 *     background) in a full-resolution crop around it, so no smudge or shadow is left.
 *  2. Object completion: Nano Banana redraws the whole object (including parts hidden
 *     behind the head, hair or other things) on flat green, in the same framing; we key
 *     the green out. Visible parts keep the original photo's pixels.
 *  3. Occluder: the photo pixels that covered the hidden parts (hair, head) are kept as
 *     a separate image. Drawn over the object while it sits at (or near) its original
 *     place, it puts the band back behind the hair, so it looks worn.
 *
 * Every step falls back to the offline result if the AI is unavailable or its answer
 * doesn't line up with the photo.
 */
import { loadImage, makeCanvas } from '../util/canvas';
import { greenShare, keyBackdrop } from './backdropKey';
import { nanoBananaRaw } from '../ai/imageModels';
import { isSameView } from '../object3d/sameView';
import { SOLID_PAD, solidView } from '../object3d/solidView';
import type { Relief } from '../object3d/relief';
import { refineAlphaBuffer } from '../selection/maskOps';
import type { DecodedMask } from '../selection/maskOverlay';
import type { NormBox, SceneObject } from '../selection/sceneObjects';
import type { LayerTransform } from '../studio.svelte';

const MAX_LAYER = 4096;
const MAX_CROP = 1024;

interface GrabGeometry {
  /** Full-size working canvas (the photo capped at 4096 px). */
  W: number;
  H: number;
  /** Object mask at full size (0..255). */
  mask: Uint8Array;
  /** Crop around the object (with context), in full-size pixels. */
  crop: { x: number; y: number; w: number; h: number };
}

/** The object's mask at full size, and a padded crop around it. */
export function grabGeometry(
  sourceImg: HTMLImageElement,
  obj: SceneObject,
  decoded: DecodedMask,
  contentRect: NormBox,
): GrabGeometry {
  const natW = Math.max(1, sourceImg.naturalWidth || sourceImg.width);
  const natH = Math.max(1, sourceImg.naturalHeight || sourceImg.height);
  const cap = Math.min(1, MAX_LAYER / Math.max(natW, natH));
  const W = Math.max(16, Math.round(natW * cap));
  const H = Math.max(16, Math.round(natH * cap));
  const rx = ((obj.box.x - contentRect.x) / Math.max(1e-4, contentRect.w)) * W;
  const ry = ((obj.box.y - contentRect.y) / Math.max(1e-4, contentRect.h)) * H;
  const rw = (obj.box.w / Math.max(1e-4, contentRect.w)) * W;
  const rh = (obj.box.h / Math.max(1e-4, contentRect.h)) * H;

  const mc = makeCanvas(W, H);
  const mctx = mc.getContext('2d', { willReadFrequently: true })!;
  mctx.imageSmoothingQuality = 'high';
  mctx.drawImage(decoded.binaryCanvas, rx, ry, rw, rh);
  const md = mctx.getImageData(0, 0, W, H).data;
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < mask.length; i++) mask[i] = md[i * 4 + 3];

  // Context around the object: the AI needs to see what continues behind it
  const pad = Math.max(rw, rh) * 0.6 + 24;
  const x0 = Math.max(0, Math.floor(rx - pad));
  const y0 = Math.max(0, Math.floor(ry - pad));
  const x1 = Math.min(W, Math.ceil(rx + rw + pad));
  const y1 = Math.min(H, Math.ceil(ry + rh + pad));
  const crop = modelShape({ x: x0, y: y0, w: Math.max(8, x1 - x0), h: Math.max(8, y1 - y0) }, W, H);
  return { W, H, mask, crop };
}

/** Image models only answer in these shapes. Anything else comes back stretched and no longer lines up. */
const MODEL_SHAPES = [1, 2 / 3, 3 / 2, 3 / 4, 4 / 3, 4 / 5, 5 / 4, 9 / 16, 16 / 9];

/** Widens the crop to the nearest shape a model can answer in, if the photo has room for it. */
export function modelShape(crop: { x: number; y: number; w: number; h: number }, W: number, H: number) {
  let best: { w: number; h: number } | null = null;
  for (const shape of MODEL_SHAPES) {
    const w = Math.max(crop.w, Math.ceil(crop.h * shape)),
      h = Math.max(crop.h, Math.ceil(crop.w / shape));
    if (w > W || h > H) continue;
    if (!best || w * h < best.w * best.h) best = { w, h };
  }
  if (!best) return crop;
  const { w, h } = best;
  const place = (at: number, size: number, was: number, all: number) =>
    Math.max(0, Math.min(all - size, Math.round(at - (size - was) / 2)));
  return { x: place(crop.x, w, crop.w, W), y: place(crop.y, h, crop.h, H), w, h };
}

/** Crop of the photo and of the mask, scaled so the long side is at most MAX_CROP. */
function cropPair(sourceImg: HTMLImageElement, g: GrabGeometry, dilatePx: number) {
  const s = Math.min(1, MAX_CROP / Math.max(g.crop.w, g.crop.h));
  const pw = Math.max(8, Math.round(g.crop.w * s));
  const ph = Math.max(8, Math.round(g.crop.h * s));

  const img = makeCanvas(pw, ph);
  const ictx = img.getContext('2d', { willReadFrequently: true })!;
  ictx.imageSmoothingQuality = 'high';
  const u = (sourceImg.naturalWidth || sourceImg.width) / g.W,
    v = (sourceImg.naturalHeight || sourceImg.height) / g.H;
  ictx.drawImage(sourceImg, g.crop.x * u, g.crop.y * v, g.crop.w * u, g.crop.h * v, 0, 0, pw, ph);

  const m = new Uint8Array(pw * ph);
  for (let y = 0; y < ph; y++) {
    const sy = Math.min(g.H - 1, Math.floor(g.crop.y + (y + 0.5) / s));
    for (let x = 0; x < pw; x++) {
      const sx = Math.min(g.W - 1, Math.floor(g.crop.x + (x + 0.5) / s));
      m[y * pw + x] = g.mask[sy * g.W + sx] > 100 ? 255 : 0;
    }
  }
  const grown = dilatePx > 0 ? dilate(m, pw, ph, dilatePx) : m;
  return { img, pw, ph, s, mask: m, grown };
}

// The transparency check and inpaint request consume the same pixels and dilation.
const fillCrops = new WeakMap<GrabGeometry, { source: HTMLImageElement; pair: ReturnType<typeof cropPair> }>();
function fillCrop(source: HTMLImageElement, g: GrabGeometry, r: number) {
  const prior = fillCrops.get(g);
  if (prior?.source === source) {
    fillCrops.delete(g);
    return prior.pair;
  }
  const pair = cropPair(source, g, r);
  fillCrops.set(g, { source, pair });
  return pair;
}

/** Square dilation by r pixels (two separable passes). */
function dilate(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const tmp = new Uint8Array(m.length);
  const out = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    for (let x = 0; x < w; x++)
      if (m[y * w + x]) last = x;
      else if (x - last <= r) tmp[y * w + x] = 255;
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (m[i]) {
        tmp[i] = 255;
        last = x;
      } else if (last - x <= r) tmp[i] = 255;
    }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++)
      if (tmp[y * w + x]) last = y;
      else if (y - last <= r) out[y * w + x] = 255;
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) {
      const i = y * w + x;
      if (tmp[i]) {
        out[i] = 255;
        last = y;
      } else if (last - y <= r) out[i] = 255;
    }
  }
  return out;
}

function maskPng(m: Uint8Array, w: number, h: number): string {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d')!;
  const id = ctx.createImageData(w, h);
  for (let i = 0; i < m.length; i++) {
    const v = m[i];
    id.data[i * 4] = v;
    id.data[i * 4 + 1] = v;
    id.data[i * 4 + 2] = v;
    id.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  return c.toDataURL('image/png');
}

async function aiImageAt(url: string, w: number, h: number): Promise<Uint8ClampedArray> {
  const img = await loadImage(url, 'Could not read the AI image');
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

/** Places a crop-sized patch into a full-size transparent canvas and returns a PNG. */
function fullLayer(g: GrabGeometry, patch: HTMLCanvasElement): string {
  const c = makeCanvas(g.W, g.H);
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(patch, g.crop.x, g.crop.y, g.crop.w, g.crop.h);
  return c.toDataURL('image/png');
}

/**
 * A cut-out on a see-through photo has nothing behind it to repaint: taking it away leaves a hole.
 * Returns the layer that cuts it (used with the "Erase" blend mode), or null when there is a background.
 */
export function cutHole(sourceImg: HTMLImageElement, g: GrabGeometry): string | null {
  const r = Math.max(4, Math.round(Math.max(g.crop.w, g.crop.h) * 0.012));
  const { img, pw, ph, grown } = fillCrop(sourceImg, g, r);
  const d = img.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, pw, ph).data;
  const ring = dilate(grown, pw, ph, Math.max(6, r * 2));
  let clear = 0,
    all = 0;
  for (let i = 0; i < grown.length; i++)
    if (ring[i] && !grown[i]) {
      all++;
      if (d[i * 4 + 3] < 24) clear++;
    }
  if (!all || clear / all < 0.8) return null;
  const patch = makeCanvas(pw, ph);
  const x = patch.getContext('2d')!;
  const id = x.createImageData(pw, ph);
  const soft = refineAlphaBuffer(grown, pw, ph, 1, 1, false);
  for (let i = 0; i < grown.length; i++) id.data[i * 4 + 3] = soft[i];
  x.putImageData(id, 0, 0);
  return fullLayer(g, patch);
}

/**
 * 1. AI hole fill. Returns a full-size transparent layer with only the repainted area,
 * colour-matched to the photo around it.
 *
 * `whole`: the object is to disappear for good. Parts the mask missed (a gutter, a strap, a shadow)
 * are taken out as well, so no leftovers stand around the repaired area.
 */
export async function aiFillHole(
  sourceImg: HTMLImageElement,
  g: GrabGeometry,
  label: string,
  whole = false,
): Promise<string> {
  // A generic "Object 3" name would confuse the AI; let it see what the item is
  if (/^object\s*\d*$/i.test(label.trim())) label = 'item';
  const r = Math.max(4, Math.round(Math.max(g.crop.w, g.crop.h) * 0.012));
  const { img, pw, ph, grown } = fillCrop(sourceImg, g, r);
  const prompt = [
    'You are given a photo crop (image 1) and a black-and-white mask (image 2).',
    `Completely remove the ${label} inside the WHITE mask area, together with any shadow, contact mark or reflection it leaves,`,
    'and repaint that area as what would naturally be there without it, with the same lighting, grain and focus.',
    'IMPORTANT: if it is anything a person wears or carries, the person stays exactly in place, complete, in the same pose, and only that item is gone. Never erase, thin out, ghost or shorten any part of the body.',
    'Small accessories (headphones, hat, glasses, jewellery, watch, bag, gloves): paint what was under them (hair, ears, eyes, hands).',
    'Shoes: her feet in plain socks matching the outfit, standing exactly where the shoes were.',
    'Clothing that covers the body (trousers, jeans, skirt, shorts, top, shirt, dress, jacket, coat): do NOT show skin or underwear; dress that same area in simple plain clothing of the same shape and fit in a neutral colour that suits the outfit (for jeans: plain grey or black trousers or leggings).',
    'If it is not worn, continue the hair, skin, clothing and background seamlessly.',
    whole
      ? 'The white area is approximate. Parts of the object just outside it must disappear too, so that no trace, outline or leftover piece of it remains. Things in front of it and next to it stay complete and exactly where they are.'
      : 'Keep every pixel in the BLACK area identical.',
    'Same framing, same size, no borders, no text. Return only the edited photo.',
  ].join(' ');
  const out = await nanoBananaRaw(prompt, img.toDataURL('image/png'), maskPng(grown, pw, ph));
  const ai = await aiImageAt(out, pw, ph);
  const orig = img.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, pw, ph).data;

  // Match colour: compare a ring just outside the mask (should be unchanged)
  const ring = dilate(grown, pw, ph, Math.max(3, r));
  // the middle value, so that leftovers of the object in the ring don't count
  const off = [0, 1, 2].map((c) => {
    const by: number[] = [];
    for (let i = 0; i < grown.length; i++) if (ring[i] && !grown[i]) by.push(orig[i * 4 + c] - ai[i * 4 + c]);
    return by.sort((p, q) => p - q)[by.length >> 1] ?? 0;
  });

  const area = whole ? withLeftovers(grown, orig, ai, off, pw, ph) : grown;
  const soft = refineAlphaBuffer(area, pw, ph, 2, 3, false);
  const patch = makeCanvas(pw, ph);
  const pctx = patch.getContext('2d')!;
  const id = pctx.createImageData(pw, ph);
  for (let i = 0; i < grown.length; i++) {
    const o = i * 4;
    id.data[o] = ai[o] + off[0];
    id.data[o + 1] = ai[o + 1] + off[1];
    id.data[o + 2] = ai[o + 2] + off[2];
    id.data[o + 3] = soft[i];
  }
  pctx.putImageData(id, 0, 0);
  return fullLayer(g, patch);
}

/** The area plus every spot touching it that the AI clearly changed as well. */
export function withLeftovers(
  area: Uint8Array,
  before: Uint8ClampedArray,
  after: Uint8ClampedArray,
  off: number[],
  w: number,
  h: number,
): Uint8Array {
  const changed = new Uint8Array(area.length);
  for (let i = 0; i < area.length; i++)
    for (let c = 0; c < 3; c++) if (Math.abs(before[i * 4 + c] - after[i * 4 + c] - off[c]) > 44) changed[i] = 255;
  // An outline redrawn a pixel off is not a leftover: only spots with some width count
  const solid = new Uint8Array(area.length);
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      if (changed[i] && changed[i - 2] && changed[i + 2] && changed[i - 2 * w] && changed[i + 2 * w]) solid[i] = 255;
    }
  const reach = dilate(area, w, h, Math.round(Math.max(w, h) * 0.08));
  const found = new Uint8Array(area.length);
  for (let i = 0; i < area.length; i++) if (area[i] || (reach[i] && solid[i])) found[i] = 255;
  keepConnected(found, area, w, h);
  const out = dilate(found, w, h, 4);
  for (let i = 0; i < out.length; i++) out[i] = area[i] || (found[i] && 255) || (changed[i] && out[i]);
  return out;
}

interface CompletedObject {
  /** Full-size transparent layer with the whole object. */
  imageUrl: string;
  /** Full-size transparent layer of what covered its hidden parts (hair, head); null if nothing was hidden. */
  occluderUrl: string | null;
  /** Object bounds in content-normalised coords. */
  bounds: { x: number; y: number; w: number; h: number };
}

/**
 * 2 + 3. AI object completion. Returns null when the AI's object doesn't line up with
 * the photo (then the plain cut-out is used).
 */
export async function aiCompleteObject(
  sourceImg: HTMLImageElement,
  g: GrabGeometry,
  label: string,
): Promise<CompletedObject | null> {
  // A generic "Object 3" name would confuse the AI; let it see what the item is
  if (/^object\s*\d*$/i.test(label.trim())) label = 'item';
  const { img, pw, ph, s, mask } = cropPair(sourceImg, g, 0);
  const prompt = [
    `Image 1 is a photo crop; image 2 marks the visible part of the ${label} in white.`,
    `Redraw the COMPLETE ${label} as a standalone object, including every part that is hidden behind the person, hair or anything else,`,
    'exactly where it is in image 1: same position, size, angle, perspective, colours, materials and lighting.',
    'Remove everything else (person, hair, skin, background) and fill it with flat pure green #00FF00.',
    'Do not move, resize or re-centre the object. No shadows on the green, no text. Return only the image.',
  ].join(' ');
  const out = await nanoBananaRaw(prompt, img.toDataURL('image/png'), maskPng(mask, pw, ph));
  const ai = await aiImageAt(out, pw, ph);
  const orig = img.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, pw, ph).data;

  // Key out the green
  const alpha = new Uint8Array(pw * ph);
  for (let i = 0; i < alpha.length; i++) {
    const o = i * 4;
    const gExcess = ai[o + 1] - Math.max(ai[o], ai[o + 2]);
    const a = 1 - (gExcess - 28) / 70;
    alpha[i] = Math.round(255 * Math.max(0, Math.min(1, a)));
  }
  // Keep only the part connected to the original object (drops stray AI leftovers)
  keepConnected(alpha, mask, pw, ph);

  // Does it line up? Most of the visible object must be covered, and not wildly bigger.
  let vis = 0;
  let covered = 0;
  let area = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (mask[i]) {
      vis++;
      if (alpha[i] > 128) covered++;
    }
    if (alpha[i] > 128) area++;
  }
  if (vis < 20 || covered / vis < 0.6 || area / vis > 4 || area / vis < 0.8) return null;

  // Build the object: original pixels where it was visible, AI pixels for the hidden parts
  // Original pixels only well inside the selection: its edge carries hair/background, so the
  // AI's clean silhouette forms the outline (this is what left a dark hair ring before)
  const softVis = refineAlphaBuffer(mask, pw, ph, -2, 1, false);
  const objC = makeCanvas(pw, ph);
  const octx = objC.getContext('2d')!;
  const od = octx.createImageData(pw, ph);
  const occC = makeCanvas(pw, ph);
  const occCtx = occC.getContext('2d')!;
  const occD = occCtx.createImageData(pw, ph);
  let hidden = 0;
  for (let i = 0; i < alpha.length; i++) {
    const o = i * 4;
    const v = softVis[i] / 255;
    const a = Math.max(alpha[i], softVis[i]);
    // Spill: pull green fringes back to neutral
    const r = ai[o];
    const b = ai[o + 2];
    const gg = Math.min(ai[o + 1], Math.max(r, b) + 6);
    od.data[o] = orig[o] * v + r * (1 - v);
    od.data[o + 1] = orig[o + 1] * v + gg * (1 - v);
    od.data[o + 2] = orig[o + 2] * v + b * (1 - v);
    od.data[o + 3] = a;
    // Hidden part: something in the photo was in front of it here
    const hid = alpha[i] > 100 && softVis[i] < 40 ? Math.min(255, alpha[i] * 1.2) : 0;
    if (hid) hidden++;
    occD.data[o] = orig[o];
    occD.data[o + 1] = orig[o + 1];
    occD.data[o + 2] = orig[o + 2];
    occD.data[o + 3] = hid;
  }
  octx.putImageData(od, 0, 0);
  occCtx.putImageData(occD, 0, 0);

  // Bounds of the completed object
  let bx0 = pw,
    by0 = ph,
    bx1 = -1,
    by1 = -1;
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      if (od.data[(y * pw + x) * 4 + 3] > 40) {
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
      }
    }
  }
  const fx = g.crop.x + bx0 / s;
  const fy = g.crop.y + by0 / s;
  return {
    imageUrl: fullLayer(g, objC),
    occluderUrl: hidden > vis * 0.03 ? fullLayer(g, occC) : null,
    bounds: {
      x: fx / g.W,
      y: fy / g.H,
      w: Math.max(0.02, (bx1 - bx0 + 1) / s / g.W),
      h: Math.max(0.02, (by1 - by0 + 1) / s / g.H),
    },
  };
}

/** Zeroes alpha regions not connected to the seed mask (4-connected flood fill). */
function keepConnected(alpha: Uint8Array, seed: Uint8Array, w: number, h: number) {
  const keep = new Uint8Array(alpha.length);
  const stack: number[] = [];
  for (let i = 0; i < seed.length; i++) {
    if (seed[i] && alpha[i] > 60 && !keep[i]) {
      keep[i] = 1;
      stack.push(i);
    }
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
    for (const j of nb) {
      if (j < 0 || j >= alpha.length || keep[j] || alpha[j] <= 60) continue;
      keep[j] = 1;
      stack.push(j);
    }
  }
  for (let i = 0; i < alpha.length; i++) {
    if (!keep[i] && alpha[i] > 0) {
      // Soft edge pixels next to kept ones survive; isolated blobs go
      const x = i % w;
      const near = (x > 0 && keep[i - 1]) || (x < w - 1 && keep[i + 1]) || keep[i - w] || keep[i + w];
      if (!near) alpha[i] = 0;
    }
  }
}

// ---------------- Placement helpers ----------------

/**
 * How close a grabbed layer is to where it came from: 1 = in place (the hair covers it
 * like the original), fading to 0 as it is moved, scaled, turned or flipped away.
 */
export function homeFactor(t?: LayerTransform): number {
  if (!t) return 1;
  if (t.flipH || t.flipV) return 0;
  const c = Math.max(
    Math.hypot(t.x, t.y) / 0.035,
    Math.abs(t.scaleX - 1) / 0.1,
    Math.abs(t.scaleY - 1) / 0.1,
    Math.abs(t.rotation) / 8,
    Math.abs(t.tiltX ?? 0) / 14,
    Math.abs(t.tiltY ?? 0) / 14,
  );
  return Math.max(0, Math.min(1, 2 - c));
}

/** Snap a transform back home when it was dropped close to it. Returns null if not close. */
export function snapHome(t: LayerTransform): LayerTransform | null {
  const near =
    Math.hypot(t.x, t.y) < 0.045 &&
    Math.abs(t.scaleX - 1) < 0.12 &&
    Math.abs(t.rotation) < 10 &&
    Math.abs(t.tiltX ?? 0) < 15 &&
    Math.abs(t.tiltY ?? 0) < 15 &&
    !t.flipH &&
    !t.flipV;
  if (!near) return null;
  if (Math.hypot(t.x, t.y) < 1e-4 && t.rotation === 0 && t.scaleX === 1 && !(t.tiltX || t.tiltY)) return null;
  return { ...t, x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, tiltX: 0, tiltY: 0 };
}

export { tiltedRegion } from './tiltWarp';

// ---------------- Rotate Object (AI) ----------------

/** Region of a full-size layer image covered by `bounds` (plus a margin), in pixels. */
/** A small copy of the part in the box, stretched to a square: enough to tell two views apart. */
function thumb(c: HTMLCanvasElement, b: PixelBox): Uint8ClampedArray {
  const t = makeCanvas(24, 24),
    x = t.getContext('2d', { willReadFrequently: true })!;
  x.fillStyle = '#808080';
  x.fillRect(0, 0, 24, 24);
  x.imageSmoothingQuality = 'high';
  x.drawImage(c, b.x, b.y, b.w, b.h, 0, 0, 24, 24);
  return x.getImageData(0, 0, 24, 24).data;
}

type PixelBox = { x: number; y: number; w: number; h: number };
function alphaBox(d: Uint8ClampedArray, w: number, h: number): PixelBox | null {
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (d[(y * w + x) * 4 + 3] > 60) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Photoshop-style Rotate Object: the AI draws the same object seen from a new angle
 * (revealing its sides/back), from the ORIGINAL front view each time so quality doesn't
 * drift. With `relief` (object3d/) the AI also gets the turned 3D shape to follow, and the result is
 * put exactly where that stood. Returns a full-size transparent layer and the new bounds.
 */
export async function aiRotateObject(
  baseUrl: string,
  bounds: { x: number; y: number; w: number; h: number },
  yawDeg: number,
  pitchDeg: number,
  label: string,
  relief: Relief | null = null,
  onRetry?: () => void,
): Promise<{
  imageUrl: string;
  bounds: NormBox;
  /** Where it belongs: can reach past the photo, which `bounds` can't. */ spot: NormBox;
  /** bounds' size / spot's size. */ fit: number;
}> {
  const base = await loadImage(baseUrl, 'Could not read the AI image');
  const W = base.naturalWidth;
  const H = base.naturalHeight;
  // Room for the object to grow when turned
  // (past the photo's edge too: a moved layer may still show what lies there)
  const reg = {
    x: Math.floor((bounds.x - bounds.w * 0.35) * W),
    y: Math.floor((bounds.y - bounds.h * 0.35) * H),
    w: Math.ceil(bounds.w * 1.7 * W),
    h: Math.ceil(bounds.h * 1.7 * H),
  };
  const s = Math.min(1, MAX_CROP / Math.max(reg.w, reg.h));
  const pw = Math.max(8, Math.round(reg.w * s));
  const ph = Math.max(8, Math.round(reg.h * s));
  const onGreen = makeCanvas(pw, ph);
  const gctx = onGreen.getContext('2d')!;
  gctx.drawImage(base, reg.x, reg.y, reg.w, reg.h, 0, 0, pw, ph);
  // a green object needs another backdrop, or it would be cut away with it
  const baseAlpha = gctx.getImageData(0, 0, pw, ph).data;
  const magenta = greenShare(baseAlpha) > 0.04;
  const [backdrop, named] = magenta ? ['#ff00ff', 'magenta #FF00FF'] : ['#00ff00', 'green #00FF00'];
  /** Fills in behind a picture; returns how it was without. */
  const behind = (c: HTMLCanvasElement) => {
    const bare = makeCanvas(c.width, c.height);
    bare.getContext('2d')!.drawImage(c, 0, 0);
    const x = c.getContext('2d')!;
    x.globalCompositeOperation = 'destination-over';
    x.fillStyle = backdrop;
    x.fillRect(0, 0, c.width, c.height);
    return bare;
  };
  const startBare = behind(onGreen);

  // The turned 3D shape, in the same frame
  let guide: HTMLCanvasElement | null = null;
  let guideBare: HTMLCanvasElement | null = null;
  let spot: PixelBox | null = null;
  if (relief) {
    const box = { x: bounds.x * W, y: bounds.y * H, w: bounds.w * W, h: bounds.h * H };
    const view = solidView(
      base,
      `guide|${baseUrl.length}|${baseUrl.slice(-32)}`,
      box,
      relief,
      Math.round(yawDeg),
      Math.round(pitchDeg),
      s,
    );
    if (view) {
      guide = makeCanvas(pw, ph);
      const x = guide.getContext('2d', { willReadFrequently: true })!;
      const vw = box.w * (1 + SOLID_PAD * 2) * s,
        vh = box.h * (1 + SOLID_PAD * 2) * s;
      x.drawImage(view, (box.x + box.w / 2 - reg.x) * s - vw / 2, (box.y + box.h / 2 - reg.y) * s - vh / 2, vw, vh);
      spot = alphaBox(x.getImageData(0, 0, pw, ph).data, pw, ph);
      if (spot) guideBare = behind(guide);
      else guide = null;
    }
  }

  const turn =
    Math.abs(yawDeg) >= 3
      ? `turned ${Math.abs(Math.round(yawDeg))} degrees to its ${yawDeg > 0 ? 'right' : 'left'} around its vertical axis`
      : '';
  const tilt =
    Math.abs(pitchDeg) >= 3
      ? `tilted ${Math.abs(Math.round(pitchDeg))} degrees ${pitchDeg > 0 ? 'toward' : 'away from'} the camera`
      : '';
  const clean = `Flat pure ${named} background, no shadow, no text, nothing else. Return only the image.`;

  /** The AI's answer cut out of its backdrop, in its own proportions. */
  const cutOut = async (url: string, own: boolean) => {
    const img = await loadImage(url, 'Could not read the AI image');
    const fit = Math.min(1, 2048 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = own ? makeCanvas(img.naturalWidth * fit, img.naturalHeight * fit) : makeCanvas(pw, ph);
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, c.width, c.height);
    const id = x.getImageData(0, 0, c.width, c.height);
    keyBackdrop(id.data, magenta);
    x.putImageData(id, 0, 0);
    const box = alphaBox(id.data, c.width, c.height);
    if (!box) throw new Error('The AI did not return the object');
    if (box.w >= c.width * 0.995 && box.h >= c.height * 0.995)
      throw new Error('The AI changed the backdrop, so the object could not be cut out');
    return { c, box };
  };

  let got: { c: HTMLCanvasElement; box: PixelBox };
  if (guide && spot) {
    // Image models edit the first picture they get and only borrow from the others: the turned shape goes first
    const ask = [
      `Image 1 is a rough 3D preview of a ${label}, ${[turn, tilt].filter(Boolean).join(' and ')}. Turn image 1 into a finished, sharp picture.`,
      'Keep the viewing angle, outline, proportions, size and position of image 1. This new angle is the whole point of the edit: never go back to the angle of image 2.',
      `Image 2 is the same ${label} seen from its original angle. Use it only to know the design, materials, colours, logos, fine detail, lighting and art style (photo, drawing, manga...).`,
      'Repair the flaws of image 1: smeared, stretched or bent areas, dark copies on the far side, ragged edges. Things that are straight or round in reality must be straight or round, in correct perspective. Draw what would really be visible from this angle.',
      clean,
    ].join(' ');
    got = await cutOut(await nanoBananaRaw(ask, guide.toDataURL('image/png'), onGreen.toDataURL('image/png')), true);
    const big = Math.max(Math.abs(yawDeg), Math.abs(pitchDeg)) >= 12;
    const start = alphaBox(baseAlpha, pw, ph);
    const same = () =>
      big && start && isSameView(thumb(got.c, got.box), thumb(startBare, start), thumb(guideBare!, spot!));
    if (same()) {
      // It copied the original view. Without that picture there is nothing left to copy.
      onRetry?.();
      got = await cutOut(
        await nanoBananaRaw(
          [
            `This is a rough 3D preview of a ${label}. Redraw it as a finished, sharp picture from exactly this viewing angle, with the same outline, size, position, colours and art style.`,
            'Repair smeared, stretched or bent areas, dark copies on the far side and ragged edges. Things that are straight or round in reality must be straight or round, in correct perspective.',
            clean,
          ].join(' '),
          guide.toDataURL('image/png'),
        ),
        true,
      );
      if (same()) throw new Error('Gemini kept drawing the original angle. Your 3D version is unchanged.');
    }
  } else {
    got = await cutOut(
      await nanoBananaRaw(
        [
          `Image 1 shows a ${label} on a flat ${magenta ? 'magenta' : 'green'} background.`,
          `Show the SAME ${label} as a real 3D object, ${[turn, tilt].filter(Boolean).join(' and ')}.`,
          'Reveal the sides or back that become visible at this angle. Keep the exact same design, shape, materials, colours, logos and lighting, the same size and the same centre position.',
          clean,
        ].join(' '),
        onGreen.toDataURL('image/png'),
      ),
      false,
    );
  }

  // Where it belongs, in layer pixels. Size and place are never kept to the pixel, so it goes where the preview stood
  const { c: res, box: drawn } = got;
  const k = spot ? Math.sqrt((spot.w * spot.h) / (drawn.w * drawn.h)) / s : 1 / s;
  const want = { w: drawn.w * k, h: drawn.h * k, x: 0, y: 0 };
  want.x = spot ? reg.x + (spot.x + spot.w / 2) / s - want.w / 2 : reg.x + drawn.x / s;
  want.y = spot ? reg.y + (spot.y + spot.h / 2) / s - want.h / 2 : reg.y + drawn.y / s;
  // A layer is only as large as the photo: move (and if need be shrink) it so nothing is cut off
  const fit = Math.min(1, W / want.w, H / want.h);
  const w = want.w * fit,
    h = want.h * fit;
  const x = Math.max(0, Math.min(W - w, want.x + (want.w - w) / 2)),
    y = Math.max(0, Math.min(H - h, want.y + (want.h - h) / 2));
  const full = makeCanvas(W, H);
  const fctx = full.getContext('2d')!;
  fctx.imageSmoothingQuality = 'high';
  fctx.drawImage(res, drawn.x, drawn.y, drawn.w, drawn.h, x, y, w, h);
  return {
    imageUrl: full.toDataURL('image/png'),
    bounds: { x: x / W, y: y / H, w: Math.max(0.02, w / W), h: Math.max(0.02, h / H) },
    spot: { x: want.x / W, y: want.y / H, w: want.w / W, h: want.h / H },
    fit,
  };
}

// ---------------- Harmonize (AI) ----------------

interface HarmonizeResult {
  /** Per-channel colour transfer for the object: out = in * gain + offset. */
  tone: { gain: [number, number, number]; offset: [number, number, number] };
  /** Full-size transparent layer with the shadow the object casts (black, varying alpha); null if none. */
  shadowUrl: string | null;
  /** Full-size layer with what the AI put IN FRONT of the object (fingers gripping it); null if none. */
  frontUrl: string | null;
}

/**
 * Photoshop-style Harmonize: the AI relights the placed object to match the scene and
 * adds its cast shadow. We keep the result non-destructive: a colour transfer for the
 * object (so it can still move) and a separate shadow image for this placement.
 *
 * @param scene   the full edited photo (object included), full size
 * @param objAlpha the object's alpha as placed, same size (0..255)
 */
export async function aiHarmonize(
  scene: HTMLCanvasElement,
  objAlpha: Uint8Array,
  label: string,
): Promise<HarmonizeResult> {
  const W = scene.width;
  const H = scene.height;
  let bx0 = W,
    by0 = H,
    bx1 = -1,
    by1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (objAlpha[y * W + x] > 128) {
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
      }
    }
  }
  if (bx1 < 0) throw new Error('The object is outside the photo');
  const ow = bx1 - bx0 + 1;
  const oh = by1 - by0 + 1;
  const pad = Math.max(ow, oh) * 0.8 + 24;
  const cx = Math.max(0, Math.floor(bx0 - pad));
  const cy = Math.max(0, Math.floor(by0 - pad));
  const cw = Math.min(W, Math.ceil(bx1 + pad)) - cx;
  const ch = Math.min(H, Math.ceil(by1 + pad)) - cy;
  const s = Math.min(1, MAX_CROP / Math.max(cw, ch));
  const pw = Math.max(8, Math.round(cw * s));
  const ph = Math.max(8, Math.round(ch * s));

  const crop = makeCanvas(pw, ph);
  const cctx = crop.getContext('2d', { willReadFrequently: true })!;
  cctx.imageSmoothingQuality = 'high';
  cctx.drawImage(scene, cx, cy, cw, ch, 0, 0, pw, ph);
  const orig = cctx.getImageData(0, 0, pw, ph).data;
  const m = new Uint8Array(pw * ph);
  for (let y = 0; y < ph; y++) {
    const sy = Math.min(H - 1, Math.floor(cy + (y + 0.5) / s));
    for (let x = 0; x < pw; x++) {
      const sx = Math.min(W - 1, Math.floor(cx + (x + 0.5) / s));
      m[y * pw + x] = objAlpha[sy * W + sx];
    }
  }
  const bin = new Uint8Array(m.length);
  for (let i = 0; i < m.length; i++) bin[i] = m[i] > 128 ? 255 : 0;

  const prompt = [
    `The ${label} inside the WHITE area of image 2 was pasted into this photo (image 1) and does not match it yet.`,
    'Harmonize it: relight and recolour ONLY that object so it matches the scene: same light direction and softness, colour temperature, contrast, saturation, sharpness and grain.',
    'Also add the natural soft shadow it would cast onto the nearby surfaces (wall, skin, hair, clothes).',
    'If it touches or overlaps a hand, make the person naturally hold it: fingers wrapping around it in front of it where a real grip would be, matching her real hand. If it sits on the head or body, make it sit on it naturally the same way.',
    "Do not change the object's shape, design, size or position, and keep everything else identical. Return only the edited photo.",
  ].join(' ');
  const out = await nanoBananaRaw(prompt, crop.toDataURL('image/png'), maskPng(bin, pw, ph));
  const ai = await aiImageAt(out, pw, ph);

  // Ignore any global drift: compare a far ring (should be unchanged)
  const near = dilate(bin, pw, ph, Math.max(6, Math.round(Math.max(ow, oh) * s * 0.35)));
  const far = dilate(near, pw, ph, Math.max(4, Math.round(Math.max(pw, ph) * 0.04)));
  const drift = [0, 0, 0];
  let nf = 0;
  for (let i = 0; i < bin.length; i++) {
    if (far[i] && !near[i]) {
      for (let c = 0; c < 3; c++) drift[c] += ai[i * 4 + c] - orig[i * 4 + c];
      nf++;
    }
  }
  for (let c = 0; c < 3; c++) drift[c] = nf ? drift[c] / nf : 0;

  // Colour transfer for the object (mean/std match per channel)
  const st = [0, 1, 2].map(() => ({ so: 0, so2: 0, sa: 0, sa2: 0 }));
  let no = 0;
  for (let i = 0; i < m.length; i++) {
    if (m[i] < 220) continue;
    no++;
    for (let c = 0; c < 3; c++) {
      const o = orig[i * 4 + c];
      const a = ai[i * 4 + c] - drift[c];
      st[c].so += o;
      st[c].so2 += o * o;
      st[c].sa += a;
      st[c].sa2 += a * a;
    }
  }
  const gain: [number, number, number] = [1, 1, 1];
  const offset: [number, number, number] = [0, 0, 0];
  if (no > 30) {
    for (let c = 0; c < 3; c++) {
      const mo = st[c].so / no;
      const ma = st[c].sa / no;
      const sdo = Math.sqrt(Math.max(1, st[c].so2 / no - mo * mo));
      const sda = Math.sqrt(Math.max(1, st[c].sa2 / no - ma * ma));
      const g = Math.max(0.6, Math.min(1.5, sda / sdo));
      gain[c] = g;
      offset[c] = Math.max(-70, Math.min(70, ma - mo * g));
    }
  }

  // In front: inside the object, pixels the AI turned into something else (a gripping finger)
  const front = new Uint8Array(m.length);
  let frontPx = 0;
  for (let i = 0; i < m.length; i++) {
    if (m[i] < 200) continue;
    let d = 0;
    for (let c = 0; c < 3; c++) d += Math.abs(ai[i * 4 + c] - drift[c] - (orig[i * 4 + c] * gain[c] + offset[c]));
    if (d > 110) {
      front[i] = Math.min(255, (d - 110) * 4);
      frontPx++;
    }
  }
  let frontUrl: string | null = null;
  // Ignore specks and wholesale redraws (that is not a grip)
  if (frontPx > Math.max(12, no * 0.02) && frontPx < no * 0.6) {
    const fa = blurAlpha(front, pw, ph, 1);
    const fc = makeCanvas(pw, ph);
    const fctx2 = fc.getContext('2d')!;
    const fd = fctx2.createImageData(pw, ph);
    for (let i = 0; i < m.length; i++) {
      const o = i * 4;
      for (let c = 0; c < 3; c++) fd.data[o + c] = Math.max(0, Math.min(255, ai[o + c] - drift[c]));
      fd.data[o + 3] = Math.min(fa[i], m[i]);
    }
    fctx2.putImageData(fd, 0, 0);
    const full = makeCanvas(W, H);
    const ff = full.getContext('2d')!;
    ff.imageSmoothingQuality = 'high';
    ff.drawImage(fc, cx, cy, cw, ch);
    frontUrl = full.toDataURL('image/png');
  }

  // Cast shadow: darker-than-before pixels near (not on) the object
  const shadow = makeCanvas(pw, ph);
  const sctx = shadow.getContext('2d')!;
  const sd = sctx.createImageData(pw, ph);
  const lum = (d: ArrayLike<number>, o: number, k = [0, 0, 0]) =>
    0.299 * (d[o] - k[0]) + 0.587 * (d[o + 1] - k[1]) + 0.114 * (d[o + 2] - k[2]);
  let shadowPx = 0;
  const raw = new Uint8Array(m.length);
  for (let i = 0; i < m.length; i++) {
    if (!near[i] || m[i] > 30) continue;
    const lo = lum(orig, i * 4);
    const la = lum(ai, i * 4, drift);
    const r = la / Math.max(8, lo);
    if (r < 0.96) {
      raw[i] = Math.round(Math.min(0.75, 1 - r) * 255);
      shadowPx++;
    }
  }
  const soft = shadowPx > 20 ? blurAlpha(raw, pw, ph, 2) : null;
  if (soft) {
    for (let i = 0; i < m.length; i++) sd.data[i * 4 + 3] = soft[i];
    sctx.putImageData(sd, 0, 0);
  }
  let shadowUrl: string | null = null;
  if (soft) {
    const full = makeCanvas(W, H);
    const fctx = full.getContext('2d')!;
    fctx.imageSmoothingQuality = 'high';
    fctx.drawImage(shadow, cx, cy, cw, ch);
    shadowUrl = full.toDataURL('image/png');
  }
  return { tone: { gain, offset }, shadowUrl, frontUrl };
}

/** Small box blur of an alpha buffer (r passes of 3x3). */
function blurAlpha(a: Uint8Array, w: number, h: number, passes: number): Uint8Array {
  let cur = a;
  for (let p = 0; p < passes; p++) {
    const out = new Uint8Array(cur.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            s += cur[yy * w + xx];
            n++;
          }
        }
        out[y * w + x] = s / n;
      }
    }
    cur = out;
  }
  return cur;
}

/** Applies a Harmonize colour transfer to an object image (cached by the caller). */
export function tonedCanvas(
  img: HTMLImageElement,
  tone: { gain: [number, number, number]; offset: [number, number, number] },
): HTMLCanvasElement {
  const c = makeCanvas(img.naturalWidth, img.naturalHeight);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const id = ctx.getImageData(0, 0, c.width, c.height);
  const d = id.data;
  for (let o = 0; o < d.length; o += 4) {
    if (!d[o + 3]) continue;
    d[o] = d[o] * tone.gain[0] + tone.offset[0];
    d[o + 1] = d[o + 1] * tone.gain[1] + tone.offset[1];
    d[o + 2] = d[o + 2] * tone.gain[2] + tone.offset[2];
  }
  ctx.putImageData(id, 0, 0);
  return c;
}

/** True while the object is still where it was harmonized (so its cast shadow still fits). */
export function sameSpot(a?: LayerTransform, b?: LayerTransform | null): boolean {
  if (!a || !b) return false;
  return (
    Math.hypot(a.x - b.x, a.y - b.y) < 0.004 &&
    Math.abs(a.scaleX - b.scaleX) < 0.01 &&
    Math.abs(a.rotation - b.rotation) < 1 &&
    a.flipH === b.flipH &&
    a.flipV === b.flipV
  );
}
