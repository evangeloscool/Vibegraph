/**
 * Where things on the photo show up on screen.
 *
 * Selections, click points, the selection HUD and object masks all live on the photo as it was
 * opened ("source stage" space: stage pixels before any geometry). The preview then moves pixels
 * twice: Lens Corrections (distortion / Upright / lens rotate, first in the effect stack, inside
 * the content rect) and the crop panel's rotate / straighten / flip (around the stage centre,
 * see drawTransformedSource). This module maps points both ways and warps overlay canvases so
 * outlines sit on the picture the user actually sees.
 *
 * All coordinates are stage pixels (0..STAGE_W × 0..STAGE_H).
 */
import { STAGE_W, STAGE_H } from '../render/canvasEngine';
import { studio } from '../studio.svelte';
import type { CropTransformState } from '../studio.svelte';
import type { FilterInstance } from '../effects/filters';
import { LENS_TOOL_ID } from '../effects/filters';
import { lensFrom, lensPointMap, type LensPointMap, type LensParams } from '../lens/lensCorrection';

interface ViewGeometry {
  /** Nothing moves: callers can skip mapping entirely. */
  identity: boolean;
  /** Source stage px → display stage px. */
  toDisplay(x: number, y: number): [number, number];
  /** Display stage px → source stage px; null where the screen shows no photo. */
  toSource(x: number, y: number): [number, number] | null;
  /** Draws a source-space overlay canvas (stage sized) onto `dst`, warped to the display. */
  drawWarped(dst: CanvasRenderingContext2D, src: HTMLCanvasElement): void;
}

type Rect = { x: number; y: number; w: number; h: number };

/** The lens instance that the preview runs, or null when it moves nothing. */
export function activeLens(filters: FilterInstance[]): LensParams | null {
  const f = filters.find((x) => x.tool === LENS_TOOL_ID && x.enabled && x.opacity > 0);
  return f ? lensFrom(f.params as Record<string, unknown>) : null;
}

let cacheKey = '';
let cached: ViewGeometry | null = null;

/** Geometry for the current studio state (reactive when read inside an effect / derived). */
export function currentViewGeometry(): ViewGeometry {
  return viewGeometry(studio.filters, studio.contentRect, studio.transform);
}

export function viewGeometry(filters: FilterInstance[], cr: Rect, t: CropTransformState): ViewGeometry {
  const lp = activeLens(filters);
  const key = JSON.stringify([lp, cr.x, cr.y, cr.w, cr.h, t.rotation90, t.straighten, t.flipH, t.flipV]);
  if (key === cacheKey && cached) return cached;
  cacheKey = key;
  cached = build(lp, cr, t);
  return cached;
}

function build(lp: LensParams | null, cr: Rect, t: CropTransformState): ViewGeometry {
  // The lens runs on the content rect, rounded the way applyFilterStack rounds it
  const rx = Math.max(0, Math.round(cr.x * STAGE_W));
  const ry = Math.max(0, Math.round(cr.y * STAGE_H));
  const rw = Math.min(STAGE_W - rx, Math.round(cr.w * STAGE_W));
  const rh = Math.min(STAGE_H - ry, Math.round(cr.h * STAGE_H));
  const lens: LensPointMap | null = lp ? lensPointMap(lp, rw, rh) : null;

  // drawTransformedSource: display = C + R·S·(p − C)
  const rad = ((t.rotation90 + t.straighten) * Math.PI) / 180;
  const abs = Math.abs(t.straighten);
  const auto = abs > 0.1 ? 1 + Math.sin((abs * Math.PI) / 180) * 0.72 : 1;
  const sx = (t.flipH ? -1 : 1) * auto,
    sy = (t.flipV ? -1 : 1) * auto;
  const affine = rad !== 0 || sx !== 1 || sy !== 1;
  const cos = Math.cos(rad),
    sin = Math.sin(rad);
  const cx = STAGE_W / 2,
    cy = STAGE_H / 2;

  const identity = !lens && !affine;
  const inRegion = (x: number, y: number) => x >= rx && x <= rx + rw && y >= ry && y <= ry + rh;

  const toDisplay = (x: number, y: number): [number, number] => {
    if (lens && inRegion(x, y)) {
      const o = lens.toOutput(x - rx, y - ry);
      x = o[0] + rx;
      y = o[1] + ry;
    }
    if (!affine) return [x, y];
    const px = (x - cx) * sx,
      py = (y - cy) * sy;
    return [cx + cos * px - sin * py, cy + sin * px + cos * py];
  };

  const toSource = (x: number, y: number): [number, number] | null => {
    if (affine) {
      const dx = x - cx,
        dy = y - cy;
      x = cx + (cos * dx + sin * dy) / sx;
      y = cy + (-sin * dx + cos * dy) / sy;
    }
    if (lens && inRegion(x, y)) {
      const s = lens.toSource(x - rx, y - ry);
      if (!s) return null;
      return [s[0] + rx, s[1] + ry];
    }
    return [x, y];
  };

  // Lens remap table: for each region pixel, the source pixel it shows (−1: none)
  let table: Int32Array | null = null;
  const remap = () => {
    if (table || !lens) return table;
    table = new Int32Array(rw * rh);
    for (let y = 0; y < rh; y++)
      for (let x = 0; x < rw; x++) {
        const s = lens.toSource(x + 0.5, y + 0.5);
        if (!s) {
          table[y * rw + x] = -1;
          continue;
        }
        const ix = Math.min(rw - 1, Math.max(0, s[0] | 0)),
          iy = Math.min(rh - 1, Math.max(0, s[1] | 0));
        table[y * rw + x] = iy * rw + ix;
      }
    return table;
  };
  let scratch: HTMLCanvasElement | null = null;

  const drawWarped = (dst: CanvasRenderingContext2D, src: HTMLCanvasElement) => {
    let img: CanvasImageSource = src;
    if (lens && rw > 0 && rh > 0) {
      const tb = remap()!;
      scratch ??= document.createElement('canvas');
      if (scratch.width !== src.width || scratch.height !== src.height) {
        scratch.width = src.width;
        scratch.height = src.height;
      }
      const s = scratch.getContext('2d', { willReadFrequently: true })!;
      s.clearRect(0, 0, scratch.width, scratch.height);
      s.drawImage(src, 0, 0);
      const sctx = src.getContext('2d', { willReadFrequently: true })!;
      const from = new Uint32Array(sctx.getImageData(rx, ry, rw, rh).data.buffer);
      const out = new ImageData(rw, rh);
      const to = new Uint32Array(out.data.buffer);
      for (let i = 0; i < tb.length; i++) {
        const k = tb[i];
        if (k >= 0) to[i] = from[k];
      }
      s.putImageData(out, rx, ry);
      img = scratch;
    }
    dst.save();
    if (affine) {
      dst.translate(cx, cy);
      dst.rotate(rad);
      dst.scale(sx, sy);
      dst.translate(-cx, -cy);
    }
    dst.drawImage(img, 0, 0);
    dst.restore();
  };

  return { identity, toDisplay, toSource, drawWarped };
}

/**
 * An object mask built on the un-corrected photo region (w × h), moved to where Lens Corrections
 * put those pixels, for effects that run after the lens in the stack.
 */
export function lensWarpMask(m: Float32Array, w: number, h: number, lp: LensParams): Float32Array {
  const map = lensPointMap(lp, w, h);
  if (!map) return m;
  const out = new Float32Array(w * h);
  const W1 = w - 1,
    H1 = h - 1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const s = map.toSource(x + 0.5, y + 0.5);
      if (!s) continue;
      let fx = s[0] - 0.5,
        fy = s[1] - 0.5;
      fx = fx < 0 ? 0 : fx > W1 ? W1 : fx;
      fy = fy < 0 ? 0 : fy > H1 ? H1 : fy;
      const x0 = fx | 0,
        y0 = fy | 0;
      const x1 = x0 < W1 ? x0 + 1 : x0,
        y1 = y0 < H1 ? y0 + 1 : y0;
      const ax = fx - x0,
        ay = fy - y0;
      out[y * w + x] =
        (m[y0 * w + x0] * (1 - ax) + m[y0 * w + x1] * ax) * (1 - ay) +
        (m[y1 * w + x0] * (1 - ax) + m[y1 * w + x1] * ax) * ay;
    }
  return out;
}
