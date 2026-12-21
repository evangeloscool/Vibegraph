/** Shared helpers for rendering Effects Wiki previews on the bundled sample photo. */
import { applyPixelAdjustments, drawPostEffects } from '../render/canvasEngine';
import {
  defaultAdjustments,
  defaultCurves,
  studio,
  type Adjustments,
  type ColorWheelsState,
  type CurvesState,
  type HslMixerState,
} from '../studio.svelte';
import { SAMPLES, type SampleId } from './samples';
import { drawTextLayers, type TextLayer } from '../text/textLayers';

/** Extra inputs some previews need: the sample's subject mask. */
export interface PreviewKit {
  /** Sample-sized canvas: white, alpha = subject. */
  mask: HTMLCanvasElement;
  /** Subject alpha per pixel (0..255). */
  maskAlpha: Uint8Array;
}

export function canvasFor(w: number, h: number): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d', { willReadFrequently: true })!;
}

export function contextFrom(src: ImageData): CanvasRenderingContext2D {
  const ctx = canvasFor(src.width, src.height);
  ctx.putImageData(src, 0, 0);
  return ctx;
}

export function imageOf(ctx: CanvasRenderingContext2D): ImageData {
  return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
}

/** The editor's tone pipeline (blur → pixel adjustments → fade/vignette/grain/type). */
export function renderAdjustments(
  src: ImageData,
  patch: Partial<Adjustments>,
  extra: {
    curves?: CurvesState;
    hsl?: HslMixerState;
    wheels?: ColorWheelsState;
    textLayers?: TextLayer[];
  } = {},
): ImageData {
  const adj: Adjustments = { ...defaultAdjustments(), vignette: 0, ...patch };
  const ctx = canvasFor(src.width, src.height);
  if (adj.blur > 0) {
    const tmp = contextFrom(src);
    ctx.filter = `blur(${adj.blur}px)`;
    ctx.drawImage(tmp.canvas, 0, 0);
    ctx.filter = 'none';
  } else {
    ctx.putImageData(src, 0, 0);
  }
  applyPixelAdjustments(ctx, adj, extra.curves ?? defaultCurves(), extra.hsl, extra.wheels);
  drawPostEffects(ctx, adj);
  if (extra.textLayers) drawTextLayers(ctx, extra.textLayers, { x: 0, y: 0, w: src.width, h: src.height });
  return imageOf(ctx);
}

/** The sample's subject, cut out (transparent elsewhere). */
export function cutoutCanvas(src: ImageData, kit: PreviewKit): HTMLCanvasElement {
  const ctx = contextFrom(src);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(kit.mask, 0, 0);
  return ctx.canvas;
}

export function needImage(): boolean {
  if (studio.hasImage) return true;
  studio.showToast('Open a photo first, then use this on it', 'info', 2200);
  return false;
}

const kits = new Map<SampleId, Promise<{ image: ImageData; kit: PreviewKit }>>();

function loadImageData(url: string): Promise<ImageData> {
  return new Promise<ImageData>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const ctx = canvasFor(img.naturalWidth, img.naturalHeight);
      ctx.drawImage(img, 0, 0);
      resolve(imageOf(ctx));
    };
    img.onerror = () => reject(new Error('Could not load the wiki sample image'));
    img.src = url;
  });
}

/** Loads a sample photo and its subject mask once. */
export function loadSampleKit(id: SampleId): Promise<{ image: ImageData; kit: PreviewKit }> {
  let kit = kits.get(id);
  if (!kit) {
    const { url, maskUrl } = SAMPLES[id];
    kit = Promise.all([loadImageData(url), maskUrl ? loadImageData(maskUrl) : null])
      .then(([image, maskData]) => {
        const maskCtx = canvasFor(image.width, image.height);
        // The mask is stored at the sample's size; scale defensively if it ever differs
        if (maskData) maskCtx.drawImage(contextFrom(maskData).canvas, 0, 0, image.width, image.height);
        else {
          maskCtx.fillStyle = '#fff';
          maskCtx.fillRect(0, 0, image.width, image.height);
        }
        const m = imageOf(maskCtx).data;
        const maskAlpha = new Uint8Array(image.width * image.height);
        for (let i = 0; i < maskAlpha.length; i++) maskAlpha[i] = m[i * 4 + 3];
        return { image, kit: { mask: maskCtx.canvas, maskAlpha } };
      })
      .catch((err) => {
        kits.delete(id);
        throw err;
      });
    kits.set(id, kit);
  }
  return kit;
}
