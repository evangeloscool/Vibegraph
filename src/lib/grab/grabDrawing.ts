/**
 * How Magic Grab layers are drawn on the canvas, on top of the normal layer drawing:
 * - Harmonize colour match (layerSource), cast shadow (drawGrabShadow) and gripping fingers (drawGrabFront);
 * - the hair/head drawn back over a grabbed object while it sits in its original place (drawGrabOccluder),
 *   so it looks worn, not pasted on.
 */
import { compositeStudioLayer } from '../render/canvasEngine';
import { homeFactor, sameSpot, tonedCanvas } from './magicGrab';
import type { PictureCache } from '../util/pictureCache';
import type { StudioLayer } from '../studio.svelte';

type Rect = { x: number; y: number; w: number; h: number };

/** `layerImages` is the canvas's cache of loaded layer images (by URL). */
export function createGrabDrawing(layerImages: PictureCache<HTMLImageElement>) {
  /** Harmonize: the object's colour transfer, applied once per image + tone and cached. */
  const tonedCache = new Map<string, HTMLCanvasElement>();

  function layerSource(layer: StudioLayer, img: HTMLImageElement): HTMLImageElement | HTMLCanvasElement {
    if (!layer.tone) return img;
    const key = `${layer.id}|${layer.imageUrl.length}|${layer.imageUrl.slice(-24)}|${layer.tone.gain.join(',')}|${layer.tone.offset.join(',')}`;
    let c = tonedCache.get(key);
    if (!c) {
      c = tonedCanvas(img, layer.tone);
      tonedCache.set(key, c);
      if (tonedCache.size > 8) tonedCache.delete(tonedCache.keys().next().value!);
    }
    return c;
  }

  /** Harmonize: the cast shadow, only while the object stays where it was harmonized. */
  function drawGrabShadow(ctx: CanvasRenderingContext2D, layer: StudioLayer, rect: Rect) {
    if (!layer.shadowUrl || !sameSpot(layer.transform, layer.harmonizedAt)) return;
    const sh = layerImages.get(layer.shadowUrl);
    if (sh) compositeStudioLayer(ctx, sh, null, rect, layer.opacity, 'source-over');
  }

  /** Harmonize: fingers gripping it, only at the spot it was harmonized. */
  function drawGrabFront(ctx: CanvasRenderingContext2D, layer: StudioLayer, rect: Rect) {
    if (!layer.frontUrl || !sameSpot(layer.transform, layer.harmonizedAt)) return;
    const f = layerImages.get(layer.frontUrl);
    if (f) compositeStudioLayer(ctx, f, null, rect, layer.opacity, 'source-over');
  }

  /** The hair/head back over the object while it is in its original place (fades as it moves away). */
  function drawGrabOccluder(ctx: CanvasRenderingContext2D, layer: StudioLayer, rect: Rect) {
    // The hair only fits the original view of the object
    if (!layer.occluderUrl || layer.aiYaw || layer.aiPitch) return;
    const k = homeFactor(layer.transform);
    if (k <= 0) return;
    const occ = layerImages.get(layer.occluderUrl);
    if (!occ) return;
    compositeStudioLayer(ctx, occ, null, rect, layer.opacity * k, 'source-over');
  }

  return { layerSource, drawGrabShadow, drawGrabFront, drawGrabOccluder };
}
