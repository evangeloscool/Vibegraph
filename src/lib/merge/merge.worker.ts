/// <reference lib="webworker" />
/** Runs photo merges off the main thread (see mergeCore.ts). */
import { mergeFocus, mergeHdr, mergePanorama, type Projection, type RGBA } from './mergeCore';

export type MergeMode = 'panorama' | 'hdr' | 'focus';
export interface MergeRequest {
  mode: MergeMode;
  bitmaps: ImageBitmap[];
  align: boolean;
  projection: Projection;
  crop: boolean;
  maxPixels: number;
}

const post = (m: unknown, t?: Transferable[]) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, t ?? []);

self.onmessage = async (e: MessageEvent<MergeRequest>) => {
  const req = e.data;
  try {
    const imgs: RGBA[] = req.bitmaps.map((b) => {
      const c = new OffscreenCanvas(b.width, b.height);
      const x = c.getContext('2d', { willReadFrequently: true })!;
      x.drawImage(b, 0, 0);
      b.close();
      const d = x.getImageData(0, 0, c.width, c.height);
      return { w: d.width, h: d.height, d: d.data };
    });
    const onP = (text: string, p: number) => post({ type: 'progress', text, p });
    let out: RGBA;
    let info = '';
    if (req.mode === 'hdr') out = mergeHdr(imgs, { align: req.align }, onP);
    else if (req.mode === 'focus') out = mergeFocus(imgs, { align: req.align }, onP);
    else {
      const r = mergePanorama(imgs, { projection: req.projection, crop: req.crop, maxPixels: req.maxPixels }, onP);
      out = r.img;
      info = `${r.projection}${r.dropped.length ? ` · left out ${r.dropped.length} photo${r.dropped.length > 1 ? 's' : ''} that didn't overlap` : ''}`;
    }
    onP('Saving', 0.99);
    let alpha = false;
    for (let j = 3; j < out.d.length; j += 4 * 97)
      if (out.d[j] < 255) {
        alpha = true;
        break;
      }
    const c = new OffscreenCanvas(out.w, out.h);
    c.getContext('2d')!.putImageData(new ImageData(out.d as Uint8ClampedArray<ArrayBuffer>, out.w, out.h), 0, 0);
    const blob = await c.convertToBlob(alpha ? { type: 'image/png' } : { type: 'image/jpeg', quality: 0.95 });
    post({ type: 'done', blob, w: out.w, h: out.h, info, alpha });
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
