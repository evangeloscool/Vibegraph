/**
 * Photo effects and light / colour sliders on a single layer. They are made for photos without gaps,
 * so the layer's colours are first spread into its see-through surroundings (no dark fringes), the
 * effect runs on that, and the layer's own outline is put back.
 */
import { getFilterDef, type FilterInstance } from '../effects/filters';
import { STAGE_W, applyPixelAdjustments, drawPostEffects } from '../render/canvasEngine';
import { defaultAdjustments, defaultCurves, studio, type ToneControlKey } from '../studio.svelte';
import { alphaBox, makeCanvas } from '../util/canvas';

export type ToneValues = Partial<Record<ToneControlKey, number>>;

/** These move or smear the outline itself, not only what is inside it. */
const RESHAPES = new Set(['blur', 'distort']);

/** A slider is being dragged: work at half size until it is let go. */
export const isDraft = () => performance.now() - studio.filterInteractionAt < 260;

/** The layer with its colours carried on past its outline, without any see-through pixels. */
function withoutGaps(src: HTMLCanvasElement): ImageData {
  const { width: w, height: h } = src;
  const c = makeCanvas(w, h);
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(src, 0, 0);
  x.globalCompositeOperation = 'destination-over';
  const side = Math.max(w, h);
  for (const r of [0.004, 0.02, 0.08]) {
    x.filter = `blur(${Math.max(1, side * r).toFixed(1)}px)`;
    for (let i = 0; i < 3; i++) x.drawImage(src, 0, 0);
  }
  x.filter = 'none';
  const dot = makeCanvas(1, 1);
  const dx = dot.getContext('2d', { willReadFrequently: true })!;
  dx.imageSmoothingQuality = 'high';
  dx.drawImage(src, 0, 0, 1, 1);
  const [r, g, b] = dx.getImageData(0, 0, 1, 1).data;
  x.fillStyle = `rgb(${r},${g},${b})`;
  x.fillRect(0, 0, w, h);
  return x.getImageData(0, 0, w, h);
}

/**
 * One effect to run on pixels without gaps. The code here hands these out (`yield`) and gets the
 * result back, so the same steps can run at once or wait for a worker (smartObjects.ts).
 */
export interface EffectJob {
  data: Uint8ClampedArray<ArrayBuffer>;
  w: number;
  h: number;
  fx: FilterInstance;
  scale: number;
}
export type Steps<T> = Generator<EffectJob, T, Uint8ClampedArray>;

/** Runs `work` on the part of the layer that has a picture (plus room to spread) and returns the new layer. */
function* onPicture(
  src: HTMLCanvasElement,
  draft: boolean,
  work: (region: HTMLCanvasElement, shrink: number) => Steps<ImageData>,
): Steps<HTMLCanvasElement> {
  const { width: W, height: H } = src;
  const all = src.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, W, H).data;
  const alpha = new Uint8Array(W * H);
  for (let i = 0; i < alpha.length; i++) alpha[i] = all[i * 4 + 3];
  const box = alphaBox(alpha, W, H);
  if (!box) return src;
  const room = Math.round(Math.max(box.x1 - box.x0, box.y1 - box.y0) * 0.12) + 8;
  const x0 = Math.max(0, box.x0 - room),
    y0 = Math.max(0, box.y0 - room);
  const w = Math.min(W, box.x1 + room + 1) - x0,
    h = Math.min(H, box.y1 + room + 1) - y0;
  const shrink = draft && w * h > 300_000 ? Math.sqrt(300_000 / (w * h)) : 1;
  const region = makeCanvas(Math.max(8, w * shrink), Math.max(8, h * shrink));
  const rx = region.getContext('2d', { willReadFrequently: true })!;
  rx.imageSmoothingQuality = 'high';
  rx.drawImage(src, x0, y0, w, h, 0, 0, region.width, region.height);
  rx.putImageData(yield* work(region, region.width / w), 0, 0);
  const out = makeCanvas(W, H);
  const ox = out.getContext('2d', { willReadFrequently: true })!;
  ox.imageSmoothingQuality = 'high';
  ox.drawImage(region, 0, 0, region.width, region.height, x0, y0, w, h);
  return out;
}

/** The layer with one of the photo effects on it. */
export function* effectOnLayer(src: HTMLCanvasElement, fx: FilterInstance, draft: boolean): Steps<HTMLCanvasElement> {
  const def = getFilterDef(fx.tool);
  if (!def) return src;
  return yield* onPicture(src, draft, function* (region, shrink) {
    const { width: w, height: h } = region;
    // pixel-sized settings mean the same as on the photo
    const scale = (src.width / Math.max(1, studio.contentRect.w * STAGE_W)) * shrink;
    const own = region.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;
    const out = new ImageData(new Uint8ClampedArray(yield { data: withoutGaps(region).data, w, h, fx, scale }), w, h);
    let outline: ArrayLike<number> = own;
    let at = 3;
    if (RESHAPES.has(def.category)) {
      const shape = new Uint8ClampedArray(own.length);
      for (let i = 0; i < own.length; i += 4) {
        shape[i] = shape[i + 1] = shape[i + 2] = own[i + 3];
        shape[i + 3] = 255;
      }
      const plain: FilterInstance = { ...fx, place: fx.place && { ...fx.place, blend: 'normal' } };
      outline = yield { data: shape, w, h, fx: plain, scale };
      at = 1;
    }
    for (let i = 0; i < own.length; i += 4) out.data[i + 3] = outline[i + at];
    return out;
  });
}

/** The layer with light and colour sliders on it. `strength` 0..100 fades them. */
export function* toneOnLayer(
  src: HTMLCanvasElement,
  values: ToneValues,
  strength: number,
  draft: boolean,
): Steps<HTMLCanvasElement> {
  return yield* onPicture(src, draft, function* (region, shrink) {
    const { width: w, height: h } = region;
    const scale = (src.width / Math.max(1, studio.contentRect.w * STAGE_W)) * shrink;
    const own = region.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;
    const base = withoutGaps(region);
    const c = makeCanvas(w, h);
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.putImageData(base, 0, 0);
    const adj = { ...defaultAdjustments(), ...values };
    applyPixelAdjustments(x, { ...adj, blur: 0 }, defaultCurves());
    drawPostEffects(x, adj);
    const out = x.getImageData(0, 0, w, h);
    const k = strength / 100;
    for (let i = 0; i < own.length; i += 4) {
      for (let j = 0; j < 3; j++) out.data[i + j] = base.data[i + j] + (out.data[i + j] - base.data[i + j]) * k;
      out.data[i + 3] = own[i + 3];
    }
    if (!(adj.blur > 0)) return out;
    // blur last: it also softens the outline
    x.putImageData(out, 0, 0);
    const soft = makeCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
    soft.filter = `blur(${(adj.blur * scale * k).toFixed(2)}px)`;
    soft.drawImage(c, 0, 0);
    return soft.getImageData(0, 0, w, h);
  });
}
