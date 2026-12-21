/** Before/after images for Wiki pages: the sample photo, close-up crops and a render cache. */
import type { PreviewKit } from './previewKit';
import { SAMPLES, type SampleId } from './samples';
import type { WikiEntry } from './types';

export { loadSampleKit } from './previewKit';

const previewCache = new Map<string, Promise<ImageData>>();

/** Close-up crop (2:3) of a bundled sample's finest detail; the preview box scales it up. */
export function closeUpCrop(img: ImageData, sample: SampleId): ImageData {
  const at = SAMPLES[sample].closeUp;
  const w = Math.round(img.width * at.w);
  const h = Math.round((w * 3) / 2);
  const x = Math.max(0, Math.min(img.width - w, Math.round(img.width * at.x)));
  const y = Math.max(0, Math.min(img.height - h, Math.round(img.height * at.y)));
  const out = new ImageData(w, h);
  for (let row = 0; row < h; row++) {
    const s = ((y + row) * img.width + x) * 4;
    out.data.set(img.data.subarray(s, s + w * 4), row * w * 4);
  }
  return out;
}

const beforeCache = new Map<string, ImageData>();

/** The "before" image for an entry: the sample, or the damaged version a repair tool fixes. */
export function previewBefore(entry: WikiEntry, sample: ImageData): ImageData {
  if (!entry.before) return sample;
  let b = beforeCache.get(entry.id);
  if (!b) {
    b = entry.before(sample);
    beforeCache.set(entry.id, b);
  }
  return b;
}

/** The "after" image for an entry (rendered once, then cached); null when it has no preview. */
export function renderPreview(entry: WikiEntry, sample: ImageData, kit: PreviewKit): Promise<ImageData> | null {
  if (!entry.render) return null;
  let out = previewCache.get(entry.id);
  if (!out) {
    const render = entry.render;
    out = Promise.resolve().then(() => render(sample, kit));
    out.catch(() => previewCache.delete(entry.id));
    previewCache.set(entry.id, out);
  }
  return out;
}
