/**
 * What an idea would do, as a small picture of the photo the way it looks now. Only for what the app can work out
 * beforehand with the idea's own settings: effects, sliders, looks and curves.
 */
import type { Idea } from '../ai/ideas';
import { getFilterDef, resolveParams } from '../effects/filters';
import { getDecodedMaskForObject } from '../selection/maskOverlay';
import type { SceneObject } from '../selection/sceneObjects';
import { studio, type Adjustments } from '../studio.svelte';
import { catalogueEntry } from '../wiki/forAi';
import { canvasFor, contextFrom, imageOf, renderAdjustments } from '../wiki/previewKit';

const WIDTH = 240;

export const canPreview = (i: Idea) =>
  !!i.use && /^(tool|slider|look|curve):/.test(i.use) && !(isSlider(i) && !i.values);
const isSlider = (i: Idea) => !!i.use?.startsWith('slider:');

/** The canvas as it is now, small. */
export async function currentLook(): Promise<ImageData | null> {
  const full = studio.getCanvasDataUrl?.('image/jpeg', 0.9, 0.5);
  if (!full) return null;
  const img = new Image();
  img.src = full;
  await img.decode();
  const w = Math.min(WIDTH, img.naturalWidth);
  const h = Math.max(1, Math.round((img.naturalHeight * w) / img.naturalWidth));
  const ctx = canvasFor(w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return imageOf(ctx);
}

const url = (image: ImageData) => contextFrom(image).canvas.toDataURL('image/jpeg', 0.85);

export async function ideaPreview(idea: Idea, base: ImageData, selected: SceneObject | null): Promise<string | null> {
  if (!canPreview(idea)) return null;
  const [kind, id] = idea.use!.split(':');
  if (kind === 'slider') {
    // The picture already has what is set now, so only the difference is added
    const now = studio.adjustments as unknown as Record<string, number>;
    const more = Object.fromEntries(Object.entries(idea.values!).map(([k, v]) => [k, Number(v) - (now[k] ?? 0)]));
    return url(renderAdjustments(base, more as Partial<Adjustments>));
  }
  if (kind !== 'tool') {
    const all = new Uint8Array(base.width * base.height).fill(255);
    const out = await catalogueEntry(idea.use!)?.render?.(base, { mask: contextFrom(base).canvas, maskAlpha: all });
    return out ? url(out) : null;
  }
  const def = getFilterDef(id);
  if (!def) return null;
  // Pixel sizes shrink with the picture, but not so far that a fine effect can't be seen
  const pixels = def.run(new Uint8ClampedArray(base.data), base.width, base.height, resolveParams(def, idea.values), {
    scale: Math.max(0.5, base.width / 960),
    seed: 1337,
  });
  const out = new ImageData(new Uint8ClampedArray(pixels), base.width, base.height);
  if (!idea.target || idea.target === 'photo') return url(out);
  return selected ? onlyThere(base, out, selected, idea.target === 'object') : null;
}

/** The effect on the selected object only, or everywhere but on it. */
function onlyThere(base: ImageData, changed: ImageData, obj: SceneObject, inside: boolean): string | null {
  const mask = getDecodedMaskForObject(obj);
  // A cropped or turned photo no longer lines up with the mask
  const t = studio.transform;
  if (!mask || t.x || t.y || t.w !== 1 || t.h !== 1 || t.rotation90 || t.straighten || t.flipH || t.flipV) return null;
  const cr = studio.contentRect;
  const { width: w, height: h } = base;
  const top = contextFrom(changed);
  top.globalCompositeOperation = inside ? 'destination-in' : 'destination-out';
  top.drawImage(
    mask.binaryCanvas,
    ((obj.box.x - cr.x) / cr.w) * w,
    ((obj.box.y - cr.y) / cr.h) * h,
    (obj.box.w / cr.w) * w,
    (obj.box.h / cr.h) * h,
  );
  const ctx = contextFrom(base);
  ctx.drawImage(top.canvas, 0, 0);
  return ctx.canvas.toDataURL('image/jpeg', 0.85);
}
