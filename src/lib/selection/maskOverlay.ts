import { MB, PictureCache, pictureBytes } from '../util/pictureCache';
import type { SceneObject } from './sceneObjects';

export interface DecodedMask {
  width: number;
  height: number;
  alpha: Uint8Array; // hard mask, 0 or 255
  pixelCount: number;
  binaryCanvas: HTMLCanvasElement;
  outlineCanvas: HTMLCanvasElement;
  hoverCanvas: HTMLCanvasElement;
  selectedCanvas: HTMLCanvasElement;
}

const maskCache = new PictureCache<DecodedMask>(
  256 * MB,
  (m) => m.alpha.length + pictureBytes(m) + 3 * pictureBytes(m.outlineCanvas),
);
const pendingDecodes = new Map<string, Promise<DecodedMask | null>>();

/** Area-average downscale of an alpha plane. */
function downscaleAlpha(alpha: Uint8Array, w: number, h: number, tw: number, th: number): Uint8Array {
  const out = new Uint8Array(tw * th);
  const sx = w / tw;
  const sy = h / th;
  for (let y = 0; y < th; y++) {
    const ya = Math.floor(y * sy);
    const yb = Math.max(ya + 1, Math.min(h, Math.floor((y + 1) * sy)));
    for (let x = 0; x < tw; x++) {
      const xa = Math.floor(x * sx);
      const xb = Math.max(xa + 1, Math.min(w, Math.floor((x + 1) * sx)));
      let sum = 0;
      for (let yy = ya; yy < yb; yy++) {
        const row = yy * w;
        for (let xx = xa; xx < xb; xx++) sum += alpha[row + xx];
      }
      out[y * tw + x] = Math.round(sum / ((yb - ya) * (xb - xa)));
    }
  }
  return out;
}

function buildBinaryCanvas(width: number, height: number, alpha: Uint8Array): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(width, height);
  const d = img.data;
  for (let i = 0, p = 0; i < alpha.length; i++, p += 4) {
    const a = alpha[i];
    if (a === 0) continue;
    d[p] = 255;
    d[p + 1] = 255;
    d[p + 2] = 255;
    d[p + 3] = a;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Full-detail masks can be several times larger than they appear on screen. The binary
 * canvas (used for cutouts, exports and edits) keeps every pixel; the outline, hover and
 * tint canvases are built at screen scale so the drawn outline keeps its usual width.
 */
function buildStyledCanvases(
  width: number,
  height: number,
  alpha: Uint8Array,
  displayScale = 1,
): Omit<DecodedMask, 'width' | 'height' | 'alpha' | 'pixelCount'> {
  if (displayScale >= 0.95) return buildOverlayCanvases(width, height, alpha);
  const tw = Math.max(1, Math.round(width * displayScale));
  const th = Math.max(1, Math.round(height * displayScale));
  const small = buildOverlayCanvases(tw, th, downscaleAlpha(alpha, width, height, tw, th));
  return { ...small, binaryCanvas: buildBinaryCanvas(width, height, alpha) };
}

function buildOverlayCanvases(
  width: number,
  height: number,
  alpha: Uint8Array,
): Omit<DecodedMask, 'width' | 'height' | 'alpha' | 'pixelCount'> {
  const binaryCanvas = document.createElement('canvas');
  binaryCanvas.width = width;
  binaryCanvas.height = height;
  const binCtx = binaryCanvas.getContext('2d')!;
  const binImg = binCtx.createImageData(width, height);

  const outlineCanvas = document.createElement('canvas');
  outlineCanvas.width = width;
  outlineCanvas.height = height;
  const outCtx = outlineCanvas.getContext('2d')!;
  const outImg = outCtx.createImageData(width, height);

  const hoverCanvas = document.createElement('canvas');
  hoverCanvas.width = width;
  hoverCanvas.height = height;
  const hovCtx = hoverCanvas.getContext('2d')!;
  const hovImg = hovCtx.createImageData(width, height);

  const selectedCanvas = document.createElement('canvas');
  selectedCanvas.width = width;
  selectedCanvas.height = height;
  const selCtx = selectedCanvas.getContext('2d')!;
  const selImg = selCtx.createImageData(width, height);

  const isSolid = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    return alpha[y * width + x] >= 128;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const a = alpha[idx];
      if (a === 0) continue;

      const p = idx * 4;
      // Soft alpha, for cut-outs
      binImg.data[p] = 255;
      binImg.data[p + 1] = 255;
      binImg.data[p + 2] = 255;
      binImg.data[p + 3] = a;

      const solid = a >= 128;
      // 2 px outline where alpha crosses 50 %
      const isEdge1 = solid && (!isSolid(x - 1, y) || !isSolid(x + 1, y) || !isSolid(x, y - 1) || !isSolid(x, y + 1));
      const isEdge2 =
        solid && (isEdge1 || !isSolid(x - 2, y) || !isSolid(x + 2, y) || !isSolid(x, y - 2) || !isSolid(x, y + 2));

      if (isEdge2) {
        // Outline only
        outImg.data[p] = 255;
        outImg.data[p + 1] = isEdge1 ? 64 : 112;
        outImg.data[p + 2] = isEdge1 ? 180 : 204;
        outImg.data[p + 3] = isEdge1 ? 255 : 200;

        // Hover outline
        hovImg.data[p] = 122;
        hovImg.data[p + 1] = 184;
        hovImg.data[p + 2] = 255;
        hovImg.data[p + 3] = 235;

        // Outline in overlay mode
        selImg.data[p] = 255;
        selImg.data[p + 1] = 64;
        selImg.data[p + 2] = 180;
        selImg.data[p + 3] = 255;
      } else {
        const scale = a / 255;
        // Hover fill
        hovImg.data[p] = 59;
        hovImg.data[p + 1] = 143;
        hovImg.data[p + 2] = 245;
        hovImg.data[p + 3] = Math.round(48 * scale);

        // Fill in overlay mode
        selImg.data[p] = 236;
        selImg.data[p + 1] = 56;
        selImg.data[p + 2] = 160;
        selImg.data[p + 3] = Math.round(78 * scale);
      }
    }
  }

  binCtx.putImageData(binImg, 0, 0);
  outCtx.putImageData(outImg, 0, 0);
  hovCtx.putImageData(hovImg, 0, 0);
  selCtx.putImageData(selImg, 0, 0);

  return { binaryCanvas, outlineCanvas, hoverCanvas, selectedCanvas };
}

export async function decodeSegmentationMask(maskDataUrl: string): Promise<DecodedMask | null> {
  const existing = maskCache.get(maskDataUrl);
  if (existing) return existing;

  const inflight = pendingDecodes.get(maskDataUrl);
  if (inflight) return inflight;

  const task = new Promise<DecodedMask | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = Math.max(1, img.naturalWidth || img.width);
        const h = Math.max(1, img.naturalHeight || img.height);
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;

        const alpha = new Uint8Array(w * h);
        let pixelCount = 0;
        for (let i = 0; i < w * h; i++) {
          const r = data[i * 4];
          const g = data[i * 4 + 1];
          const b = data[i * 4 + 2];
          const a = data[i * 4 + 3];
          const luma = (r + g + b) / 3;
          const val = Math.round((a * luma) / 255);
          if (val > 2) {
            alpha[i] = val;
            if (val >= 128) pixelCount++;
          }
        }

        // Saved full-detail masks: keep outlines at screen width (the stage is 960 px wide)
        const canvases = buildStyledCanvases(w, h, alpha, Math.min(1, 1024 / Math.max(w, h)));
        const decoded: DecodedMask = {
          width: w,
          height: h,
          alpha,
          pixelCount,
          ...canvases,
        };
        maskCache.set(maskDataUrl, decoded);
        resolve(decoded);
      } catch {
        resolve(null);
      } finally {
        pendingDecodes.delete(maskDataUrl);
      }
    };
    img.onerror = () => {
      pendingDecodes.delete(maskDataUrl);
      resolve(null);
    };
    img.src = maskDataUrl;
  });

  pendingDecodes.set(maskDataUrl, task);
  return task;
}

export function registerAlphaMask(
  width: number,
  height: number,
  alpha: Uint8Array,
  displayScale = 1,
): { maskDataUrl: string; decoded: DecodedMask } {
  let pixelCount = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] > 0) pixelCount++;
  }
  const canvases = buildStyledCanvases(width, height, alpha, displayScale);
  const decoded: DecodedMask = { width, height, alpha, pixelCount, ...canvases };
  const maskDataUrl = canvases.binaryCanvas.toDataURL('image/png');
  maskCache.set(maskDataUrl, decoded);
  return { maskDataUrl, decoded };
}

/** Frees masks no object uses any more. One that comes back with undo is decoded again (PhotoCanvas). */
export const releaseMasks = (objects: SceneObject[], keepSpare: boolean) =>
  maskCache.release(
    objects.flatMap((o) => [o.maskDataUrl, o.baseMaskDataUrl]),
    keepSpare,
  );

export function getDecodedMaskForObject(obj: SceneObject): DecodedMask | undefined {
  if (obj.maskDataUrl) {
    return maskCache.get(obj.maskDataUrl);
  }
  return undefined;
}

/** Draws the selected object's outline or tint, with its name above it. */
export function drawObjectMaskOverlay(
  ctx: CanvasRenderingContext2D,
  obj: SceneObject,
  decoded: DecodedMask | undefined,
  mode: 'hover' | 'selected',
  stageW = 960,
  stageH = 640,
  viewMode: 'outline' | 'overlay' = 'outline',
) {
  const x = obj.box.x * stageW;
  const y = obj.box.y * stageH;
  const w = obj.box.w * stageW;
  const h = obj.box.h * stageH;

  ctx.save();
  if (decoded) {
    const srcCanvas =
      mode === 'selected'
        ? viewMode === 'outline'
          ? decoded.outlineCanvas
          : decoded.selectedCanvas
        : decoded.hoverCanvas;
    ctx.drawImage(srcCanvas, x, y, w, h);
  } else {
    ctx.fillStyle = mode === 'selected' ? 'rgba(255, 64, 180, 0.14)' : 'rgba(122, 184, 255, 0.14)';
    ctx.strokeStyle = mode === 'selected' ? '#ff40b4' : '#7ab8ff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 8);
    ctx.fill();
    ctx.stroke();
  }

  let anchorX = x + w / 2;
  let anchorY = y;
  if (decoded) {
    let topRow = decoded.height;
    let sumX = 0;
    let countX = 0;
    for (let py = 0; py < decoded.height; py++) {
      for (let px = 0; px < decoded.width; px++) {
        if (decoded.alpha[py * decoded.width + px] > 0) {
          if (py < topRow) topRow = py;
          if (py <= topRow + 6) {
            sumX += px;
            countX++;
          }
        }
      }
      if (countX > 0 && py > topRow + 6) break;
    }
    if (countX > 0) {
      anchorX = x + (sumX / countX / decoded.width) * w;
      anchorY = y + (topRow / decoded.height) * h;
    }
  }

  const label = mode === 'selected' ? obj.label : obj.shortLabel;
  ctx.font = '600 11px sans-serif';
  const textW = ctx.measureText(label).width;
  const pillW = Math.ceil(textW + 16);
  const pillH = 20;
  const pillX = Math.max(8, Math.min(stageW - pillW - 8, anchorX - pillW / 2));
  const pillY = Math.max(8, anchorY - pillH - 6);

  ctx.fillStyle = mode === 'selected' ? '#d9268a' : 'rgba(20, 20, 24, 0.92)';
  ctx.strokeStyle = mode === 'selected' ? '#ff79c6' : '#7ab8ff';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, pillX + 8, pillY + pillH / 2 + 0.5);
  ctx.restore();
}
