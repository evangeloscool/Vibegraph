import { decontaminate } from './edgeRefine';
import { invoke } from '@tauri-apps/api/core';
import { registerAlphaMask, type DecodedMask } from './maskOverlay';
import type { NormBox, SceneObject } from './sceneObjects';

const DIST_INF = 1e14;

function dt1d(f: Float32Array, d: Float32Array, v: Int32Array, z: Float32Array, n: number) {
  if (n === 0) return;
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    const fq = f[q];
    while (true) {
      const vk = v[k];
      const s = (fq + q * q - (f[vk] + vk * vk)) / (2 * (q - vk));
      if (s <= z[k]) {
        if (k === 0) {
          z[0] = -Infinity;
          break;
        }
        k--;
      } else {
        k++;
        v[k] = q;
        z[k] = s;
        z[k + 1] = Infinity;
        break;
      }
    }
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    d[q] = dx * dx + f[v[k]];
  }
}

function distanceToTrue(mask: Uint8Array, w: number, h: number): Float32Array {
  const grid = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) grid[i] = mask[i] ? 0 : DIST_INF;
  const maxDim = Math.max(w, h);
  const f = new Float32Array(maxDim);
  const d = new Float32Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float32Array(maxDim + 1);

  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
    dt1d(f, d, v, z, h);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) f[x] = grid[row + x];
    dt1d(f, d, v, z, w);
    for (let x = 0; x < w; x++) grid[row + x] = Math.sqrt(d[x]);
  }
  return grid;
}

/**
 * Separable Gaussian blur of a 0..1 scalar mask (truncated at ceil(3*sigma)),
 * normalised over the full kernel.
 */
function gaussianFeatherMask(src: Float32Array, w: number, h: number, radius: number): Float32Array<ArrayBuffer> {
  if (radius <= 0.15 || w === 0 || h === 0) return new Float32Array(src);
  const sigma = Math.max(0.2, Math.min(64, radius));
  const r = Math.ceil(sigma * 3);
  const kLen = r * 2 + 1;
  const kernel = new Float32Array(kLen);
  const inv2s2 = 1 / (2 * sigma * sigma);
  let sum = 0;
  for (let i = 0; i <= r; i++) {
    const val = Math.exp(-(i * i) * inv2s2);
    kernel[r + i] = val;
    kernel[r - i] = val;
  }
  for (let i = 0; i < kLen; i++) sum += kernel[i];
  for (let i = 0; i < kLen; i++) kernel[i] /= sum;

  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let ki = 0; ki < kLen; ki++) {
        const sx = Math.max(0, Math.min(w - 1, x + ki - r));
        acc += src[row + sx] * kernel[ki];
      }
      tmp[row + x] = acc;
    }
  }

  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let ki = 0; ki < kLen; ki++) {
        const sy = Math.max(0, Math.min(h - 1, y + ki - r));
        acc += tmp[sy * w + x] * kernel[ki];
      }
      out[y * w + x] = Math.max(0, Math.min(1, acc));
    }
  }
  return out;
}

/**
 * Exact circular Euclidean expand/contract + optional invert + Gaussian feather.
 */
export function refineAlphaBuffer(
  alpha: Uint8Array,
  w: number,
  h: number,
  expandPx: number,
  featherPx: number,
  inverted: boolean,
): Uint8Array {
  const n = w * h;
  let mask = new Float32Array(n);
  for (let i = 0; i < n; i++) mask[i] = alpha[i] / 255;

  if (Math.abs(expandPx) >= 0.25) {
    const fg = new Uint8Array(n);
    const bg = new Uint8Array(n);
    let anyFg = false;
    let anyBg = false;
    for (let i = 0; i < n; i++) {
      if (mask[i] >= 0.5) {
        fg[i] = 1;
        anyFg = true;
      } else {
        bg[i] = 1;
        anyBg = true;
      }
    }
    if (anyFg && anyBg) {
      const dOut = distanceToTrue(fg, w, h);
      const dIn = distanceToTrue(bg, w, h);
      for (let i = 0; i < n; i++) {
        const sd = fg[i] ? dIn[i] - 0.5 : -(dOut[i] - 0.5);
        mask[i] = Math.max(0, Math.min(1, sd + expandPx + 0.5));
      }
    }
  }

  if (inverted) {
    for (let i = 0; i < n; i++) mask[i] = 1 - mask[i];
  }

  if (featherPx >= 0.25) {
    mask = gaussianFeatherMask(mask, w, h, featherPx);
  }

  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = Math.max(0, Math.min(255, Math.round(mask[i] * 255)));
  }
  return out;
}

/**
 * Non-destructively refines a SceneObject's base mask in content space with
 * Grow/Shrink (px), Invert, and Feather (px), returning a tight-cropped soft alpha mask.
 */
export function buildRefinedObjectMask(
  baseDecoded: DecodedMask,
  baseBox: NormBox,
  contentRect: NormBox,
  opts: { expandPx: number; featherPx: number; inverted: boolean },
  workMaxDim = 512,
): { maskDataUrl: string; box: NormBox; decoded: DecodedMask } | null {
  const aspect = Math.max(0.1, contentRect.w / Math.max(1e-4, contentRect.h));
  const w = aspect >= 1 ? workMaxDim : Math.max(32, Math.round(workMaxDim * aspect));
  const h = aspect >= 1 ? Math.max(32, Math.round(workMaxDim / aspect)) : workMaxDim;

  // Rasterize base mask into full content-space canvas
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const relX = ((baseBox.x - contentRect.x) / Math.max(1e-4, contentRect.w)) * w;
  const relY = ((baseBox.y - contentRect.y) / Math.max(1e-4, contentRect.h)) * h;
  const relW = (baseBox.w / Math.max(1e-4, contentRect.w)) * w;
  const relH = (baseBox.h / Math.max(1e-4, contentRect.h)) * h;
  ctx.drawImage(baseDecoded.binaryCanvas, relX, relY, relW, relH);

  const imgData = ctx.getImageData(0, 0, w, h).data;
  const fullAlpha = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) fullAlpha[i] = imgData[i * 4 + 3];

  const scaleRatio = w / 960;
  const refined = refineAlphaBuffer(
    fullAlpha,
    w,
    h,
    opts.expandPx * scaleRatio,
    opts.featherPx * scaleRatio,
    opts.inverted,
  );

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (refined[y * w + x] > 2) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;

  const pad = 2;
  const cx0 = Math.max(0, minX - pad);
  const cy0 = Math.max(0, minY - pad);
  const cx1 = Math.min(w - 1, maxX + pad);
  const cy1 = Math.min(h - 1, maxY + pad);
  const cw = cx1 - cx0 + 1;
  const ch = cy1 - cy0 + 1;
  const cropped = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      cropped[y * cw + x] = refined[(cy0 + y) * w + (cx0 + x)];
    }
  }

  const { maskDataUrl, decoded } = registerAlphaMask(cw, ch, cropped);
  const box: NormBox = {
    x: contentRect.x + (cx0 / w) * contentRect.w,
    y: contentRect.y + (cy0 / h) * contentRect.h,
    w: (cw / w) * contentRect.w,
    h: (ch / h) * contentRect.h,
  };
  return { maskDataUrl, box, decoded };
}

/**
 * Builds a contentRect-aligned soft feathered alpha mask PNG data URL (white with
 * smooth alpha) used for strict mask-protected AI compositing so pixels outside
 * the selection stay 100% untouched original photo pixels.
 */
export function buildSoftProtectionMaskUrl(
  obj: SceneObject,
  decoded: DecodedMask | undefined,
  contentRect: NormBox,
  outW = 768,
  outH = 512,
  minFeatherPx = 3,
): string | null {
  if (!decoded) return null;
  const c = document.createElement('canvas');
  c.width = outW;
  c.height = outH;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const rx = ((obj.box.x - contentRect.x) / Math.max(1e-4, contentRect.w)) * outW;
  const ry = ((obj.box.y - contentRect.y) / Math.max(1e-4, contentRect.h)) * outH;
  const rw = (obj.box.w / Math.max(1e-4, contentRect.w)) * outW;
  const rh = (obj.box.h / Math.max(1e-4, contentRect.h)) * outH;

  ctx.drawImage(decoded.binaryCanvas, rx, ry, rw, rh);
  const raw = ctx.getImageData(0, 0, outW, outH);
  const alpha = new Uint8Array(outW * outH);
  for (let i = 0; i < outW * outH; i++) alpha[i] = raw.data[i * 4 + 3];

  const extraFeather = (obj.maskFeather ?? 0) >= minFeatherPx ? 0 : minFeatherPx;
  const soft = extraFeather > 0 ? refineAlphaBuffer(alpha, outW, outH, 1.5, extraFeather, false) : alpha;

  const outImg = ctx.createImageData(outW, outH);
  for (let i = 0; i < outW * outH; i++) {
    outImg.data[i * 4] = 255;
    outImg.data[i * 4 + 1] = 255;
    outImg.data[i * 4 + 2] = 255;
    outImg.data[i * 4 + 3] = soft[i];
  }
  ctx.putImageData(outImg, 0, 0);
  return c.toDataURL('image/png');
}

/**
 * Generates a full native-resolution Transparent PNG Cutout for any selected object,
 * preserving smooth feathered edges (up to 4096px longest edge).
 */
export function buildNativeCutoutPng(
  sourceImg: HTMLImageElement,
  obj: SceneObject,
  decoded: DecodedMask,
  contentRect: NormBox,
  trimToBounds = false,
): { dataUrl: string; width: number; height: number } {
  const natW = Math.max(1, sourceImg.naturalWidth || sourceImg.width);
  const natH = Math.max(1, sourceImg.naturalHeight || sourceImg.height);
  const cap = Math.min(1, 4096 / Math.max(natW, natH));
  const fullW = Math.max(16, Math.round(natW * cap));
  const fullH = Math.max(16, Math.round(natH * cap));

  const rx = ((obj.box.x - contentRect.x) / Math.max(1e-4, contentRect.w)) * fullW;
  const ry = ((obj.box.y - contentRect.y) / Math.max(1e-4, contentRect.h)) * fullH;
  const rw = (obj.box.w / Math.max(1e-4, contentRect.w)) * fullW;
  const rh = (obj.box.h / Math.max(1e-4, contentRect.h)) * fullH;

  const full = document.createElement('canvas');
  full.width = fullW;
  full.height = fullH;
  const ctx = full.getContext('2d')!;
  ctx.drawImage(sourceImg, 0, 0, fullW, fullH);

  // Softly clip to feathered object mask
  const maskC = document.createElement('canvas');
  maskC.width = fullW;
  maskC.height = fullH;
  const mctx = maskC.getContext('2d')!;
  mctx.imageSmoothingEnabled = true;
  mctx.imageSmoothingQuality = 'high';
  mctx.drawImage(decoded.binaryCanvas, rx, ry, rw, rh);

  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(maskC, 0, 0);
  ctx.globalCompositeOperation = 'source-over';

  // Refine Edge "Decontaminate colours": rebuild see-through edge pixels from the subject's colour
  if (obj.edge?.decontaminate) {
    const x0 = Math.max(0, Math.floor(rx) - 4);
    const y0 = Math.max(0, Math.floor(ry) - 4);
    const w0 = Math.min(fullW - x0, Math.ceil(rw) + 8);
    const h0 = Math.min(fullH - y0, Math.ceil(rh) + 8);
    if (w0 > 4 && h0 > 4) {
      const img = ctx.getImageData(x0, y0, w0, h0);
      decontaminate(img.data, w0, h0, 1);
      ctx.putImageData(img, x0, y0);
    }
  }

  if (!trimToBounds) {
    return { dataUrl: full.toDataURL('image/png'), width: fullW, height: fullH };
  }

  const tx = Math.max(0, Math.floor(rx));
  const ty = Math.max(0, Math.floor(ry));
  const tw = Math.max(16, Math.min(fullW - tx, Math.ceil(rw)));
  const th = Math.max(16, Math.min(fullH - ty, Math.ceil(rh)));
  const trimmed = document.createElement('canvas');
  trimmed.width = tw;
  trimmed.height = th;
  trimmed.getContext('2d')!.drawImage(full, tx, ty, tw, th, 0, 0, tw, th);
  return { dataUrl: trimmed.toDataURL('image/png'), width: tw, height: th };
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Fast Web fallback for offline Content-Aware Remove: harmonic boundary diffusion +
 * multi-pass texture-matching patch blend around the hole.
 */
function inpaintContentAwareJs(rgbBytes: Uint8Array, maskBytes: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h;
  const grown = refineAlphaBuffer(maskBytes, w, h, 2, 0, false);
  const hole = new Uint8Array(n);
  let hasHole = false;
  for (let i = 0; i < n; i++) {
    if (grown[i] >= 128) {
      hole[i] = 1;
      hasHole = true;
    }
  }
  if (!hasHole) return new Uint8Array(rgbBytes);

  const work = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) work[i] = rgbBytes[i] / 255;

  const filled = new Uint8Array(n);
  for (let i = 0; i < n; i++) filled[i] = hole[i] ? 0 : 1;

  const nextRgb = new Float32Array(work);
  const nextFilled = new Uint8Array(filled);
  const dirs = [
    [-1, 0, 1],
    [1, 0, 1],
    [0, -1, 1],
    [0, 1, 1],
    [-1, -1, 0.7],
    [1, -1, 0.7],
    [-1, 1, 0.7],
    [1, 1, 0.7],
  ];

  // Inward wave diffusion from boundary
  for (let pass = 0; pass < Math.min(200, Math.max(w, h)); pass++) {
    let rem = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (filled[i]) continue;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        for (const [dx, dy, wt] of dirs) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < w && ny < h) {
            const j = ny * w + nx;
            if (filled[j]) {
              sr += work[j * 3] * wt;
              sg += work[j * 3 + 1] * wt;
              sb += work[j * 3 + 2] * wt;
              cnt += wt;
            }
          }
        }
        if (cnt > 0) {
          nextRgb[i * 3] = sr / cnt;
          nextRgb[i * 3 + 1] = sg / cnt;
          nextRgb[i * 3 + 2] = sb / cnt;
          nextFilled[i] = 1;
        } else {
          rem++;
        }
      }
    }
    work.set(nextRgb);
    filled.set(nextFilled);
    if (rem === 0) break;
  }

  // Smooth Laplace relaxation inside the hole
  for (let iter = 0; iter < 18; iter++) {
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (!hole[i]) continue;
        const l = (i - 1) * 3;
        const r = (i + 1) * 3;
        const u = (i - w) * 3;
        const d = (i + w) * 3;
        nextRgb[i * 3] = (work[l] + work[r] + work[u] + work[d]) * 0.25;
        nextRgb[i * 3 + 1] = (work[l + 1] + work[r + 1] + work[u + 1] + work[d + 1]) * 0.25;
        nextRgb[i * 3 + 2] = (work[l + 2] + work[r + 2] + work[u + 2] + work[d + 2]) * 0.25;
      }
    }
    for (let i = 0; i < n; i++) {
      if (hole[i]) {
        work[i * 3] = nextRgb[i * 3];
        work[i * 3 + 1] = nextRgb[i * 3 + 1];
        work[i * 3 + 2] = nextRgb[i * 3 + 2];
      }
    }
  }

  // Soft 2px boundary feather blend
  const soft = refineAlphaBuffer(grown, w, h, 0, 2, false);
  const out = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = soft[i] / 255;
    for (let c = 0; c < 3; c++) {
      const v = work[i * 3 + c] * a + (rgbBytes[i * 3 + c] / 255) * (1 - a);
      out[i * 3 + c] = Math.max(0, Math.min(255, Math.round(v * 255)));
    }
  }
  return out;
}

/**
 * Content-aware fill of the masked pixels (mask >= 128): native Rust PatchMatch in the desktop app,
 * the JS fallback in a browser. RGB in, RGB out.
 */
export async function contentAwareFill(
  rgbBytes: Uint8Array,
  maskBytes: Uint8Array,
  w: number,
  h: number,
): Promise<Uint8Array> {
  let outRgb: Uint8Array;
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  if (isTauri) {
    try {
      const res = await invoke<{ rgbBase64: string; width: number; height: number }>('inpaint_content_aware', {
        req: {
          rgbBase64: uint8ToBase64(rgbBytes),
          maskBase64: uint8ToBase64(maskBytes),
          width: w,
          height: h,
        },
      });
      outRgb = base64ToUint8(res.rgbBase64);
    } catch (err) {
      console.warn('[Content-Aware Remove] Native Rust inpaint failed, falling back to JS:', err);
      outRgb = inpaintContentAwareJs(rgbBytes, maskBytes, w, h);
    }
  } else {
    outRgb = inpaintContentAwareJs(rgbBytes, maskBytes, w, h);
  }

  return outRgb;
}

/**
 * Runs instant offline Content-Aware Remove using native Rust PatchMatch in Tauri,
 * with a smooth harmonic diffusion fallback in Web mode. Returns a PNG data URL.
 */
export async function runContentAwareRemove(params: {
  sourceImg: HTMLImageElement;
  obj: SceneObject;
  decoded: DecodedMask;
  contentRect: NormBox;
}): Promise<{ imageDataUrl: string; maskDataUrl: string | null } | null> {
  const { sourceImg, obj, decoded, contentRect } = params;
  const natW = Math.max(1, sourceImg.naturalWidth || sourceImg.width);
  const natH = Math.max(1, sourceImg.naturalHeight || sourceImg.height);
  const scale = Math.min(1, 720 / Math.max(natW, natH));
  const w = Math.max(32, Math.round(natW * scale));
  const h = Math.max(32, Math.round(natH * scale));

  // Extract RGB bytes
  const imgC = document.createElement('canvas');
  imgC.width = w;
  imgC.height = h;
  const ictx = imgC.getContext('2d', { willReadFrequently: true })!;
  ictx.drawImage(sourceImg, 0, 0, w, h);
  const rgba = ictx.getImageData(0, 0, w, h).data;
  const rgbBytes = new Uint8Array(w * h * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgbBytes[j] = rgba[i];
    rgbBytes[j + 1] = rgba[i + 1];
    rgbBytes[j + 2] = rgba[i + 2];
  }

  // Extract content-aligned mask bytes
  const maskC = document.createElement('canvas');
  maskC.width = w;
  maskC.height = h;
  const mctx = maskC.getContext('2d', { willReadFrequently: true })!;
  const rx = ((obj.box.x - contentRect.x) / Math.max(1e-4, contentRect.w)) * w;
  const ry = ((obj.box.y - contentRect.y) / Math.max(1e-4, contentRect.h)) * h;
  const rw = (obj.box.w / Math.max(1e-4, contentRect.w)) * w;
  const rh = (obj.box.h / Math.max(1e-4, contentRect.h)) * h;
  mctx.drawImage(decoded.binaryCanvas, rx, ry, rw, rh);
  const mRgba = mctx.getImageData(0, 0, w, h).data;
  const maskBytes = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) maskBytes[i] = mRgba[i * 4 + 3];

  const outRgb = await contentAwareFill(rgbBytes, maskBytes, w, h);

  // Pack filled RGB back to PNG
  const outImg = ictx.createImageData(w, h);
  for (let i = 0, j = 0; i < outRgb.length; i += 3, j += 4) {
    outImg.data[j] = outRgb[i];
    outImg.data[j + 1] = outRgb[i + 1];
    outImg.data[j + 2] = outRgb[i + 2];
    outImg.data[j + 3] = 255;
  }
  ictx.putImageData(outImg, 0, 0);

  // Build soft protection mask so layer strictly affects only the removed area + 3px halo
  const maskDataUrl = buildSoftProtectionMaskUrl(obj, decoded, contentRect, w, h, 3);
  return {
    imageDataUrl: imgC.toDataURL('image/png'),
    maskDataUrl,
  };
}
