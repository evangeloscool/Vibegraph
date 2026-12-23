/**
 * 16-bit source pixels for the open photo (currently: developed RAW files).
 *
 * The editor's canvases are 8-bit, so heavy grading on them can band. When a photo has a
 * 16-bit source, the GPU colour pass (gpuColorPass.ts) reads the 16-bit pixel for every canvas
 * pixel that earlier steps left untouched, and grades that instead. `stageToSourceUv` gives the
 * mapping from canvas pixels back to the source, mirroring how the photo is drawn + drawTransformedSource.
 */
import type { CropTransformState } from '../studio.svelte';

export interface HiBitImage {
  width: number;
  height: number;
  /** RGB, 3 values per pixel, 0–65535. */
  data: Uint16Array;
}

/** What the GPU pass needs: 16-bit pixels at the size they're sampled, and the pixel → uv map. */
export interface HiBitInput extends HiBitImage {
  /** Cache key for the GPU texture (changes when the pixels do). */
  key: string;
  /** Affine map canvas pixel (x, y) → source uv: [a, b, c, d, e, f] → u = a·x + b·y + c, v = d·x + e·y + f. */
  map: number[];
}

let source: (HiBitImage & { id: number }) | null = null;
let nextId = 1;
const resampled = new Map<string, HiBitImage>();

export function setHiBitSource(img: HiBitImage | null) {
  source = img ? { ...img, id: nextId++ } : null;
  resampled.clear();
}

export function clearHiBitSource() {
  setHiBitSource(null);
}

export function hasHiBitSource(): boolean {
  return !!source;
}

/** The source box-filtered to w × h (cached; the preview and export sizes are reused every frame). */
function hiBitAt(w: number, h: number): { img: HiBitImage; key: string } | null {
  if (!source) return null;
  w = Math.max(1, Math.round(w));
  h = Math.max(1, Math.round(h));
  const key = `${source.id}:${w}x${h}`;
  let img = resampled.get(key);
  if (!img) {
    img = w === source.width && h === source.height ? source : boxResample(source, w, h);
    if (resampled.size >= 3) resampled.delete(resampled.keys().next().value!);
    resampled.set(key, img);
  }
  return { img, key };
}

/** Area-average downscale (also handles slight upscales by nearest sampling). */
function boxResample(src: HiBitImage, w: number, h: number): HiBitImage {
  const out = new Uint16Array(w * h * 3);
  const sx = src.width / w;
  const sy = src.height / h;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.min(src.height, Math.floor((y + 1) * sy)));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.min(src.width, Math.floor((x + 1) * sx)));
      let r = 0,
        g = 0,
        b = 0;
      for (let yy = y0; yy < y1; yy++) {
        let i = (yy * src.width + x0) * 3;
        for (let xx = x0; xx < x1; xx++, i += 3) {
          r += src.data[i];
          g += src.data[i + 1];
          b += src.data[i + 2];
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      const o = (y * w + x) * 3;
      out[o] = r / n + 0.5;
      out[o + 1] = g / n + 0.5;
      out[o + 2] = b / n + 0.5;
    }
  }
  return { width: w, height: h, data: out };
}

/**
 * Canvas pixel → source uv for a W × H canvas where the photo was drawn into `rect` and then
 * through drawTransformedSource(transform). Keep in step with drawTransformedSource.
 */
function stageToSourceUv(
  W: number,
  H: number,
  rect: { x: number; y: number; w: number; h: number },
  transform: CropTransformState,
): number[] {
  const rad = ((transform.rotation90 + transform.straighten) * Math.PI) / 180;
  const absStraight = Math.abs(transform.straighten);
  const autoScale = absStraight > 0.1 ? 1 + Math.sin((absStraight * Math.PI) / 180) * 0.72 : 1;
  const sx = (transform.flipH ? -1 : 1) * autoScale;
  const sy = (transform.flipV ? -1 : 1) * autoScale;
  const cx = W / 2;
  const cy = H / 2;
  // q = C + diag(1/sx, 1/sy) · R(-rad) · (p - C)
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const m00 = cos / sx,
    m01 = sin / sx;
  const m10 = -sin / sy,
    m11 = cos / sy;
  const qx = [m00, m01, cx - m00 * cx - m01 * cy];
  const qy = [m10, m11, cy - m10 * cx - m11 * cy];
  // uv = (q - rect.xy) / rect.wh
  return [
    qx[0] / rect.w,
    qx[1] / rect.w,
    (qx[2] - rect.x) / rect.w,
    qy[0] / rect.h,
    qy[1] / rect.h,
    (qy[2] - rect.y) / rect.h,
  ];
}

/** Builds the GPU input for a canvas of W × H, sampling the source at the size it's drawn. */
export function hiBitInput(
  W: number,
  H: number,
  rect: { x: number; y: number; w: number; h: number },
  transform: CropTransformState,
  /** Where the canvas starts on the sheet, when it is only a part of it. */
  at = { x: 0, y: 0 },
): HiBitInput | undefined {
  const r = hiBitAt(rect.w, rect.h);
  if (!r) return undefined;
  const map = stageToSourceUv(W, H, rect, transform);
  for (const i of [0, 3]) map[i + 2] += map[i] * at.x + map[i + 1] * at.y;
  return { ...r.img, key: r.key, map };
}
