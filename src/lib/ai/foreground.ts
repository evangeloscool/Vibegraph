import { studio } from '../studio.svelte';
import { makeCanvas, loadImage, alphaBox } from '../util/canvas';
import type { EdgeTamBox, EdgeTamMaskCandidate } from '../selection/edgeTam';
import { boxSubject } from '../selection/boxSubject';
import { nanoBananaRaw } from './imageModels';
import { verifyMaskWithVision } from './visionLocate';

type Source = HTMLImageElement | HTMLCanvasElement;
export const fullBox = { x0: 0, y0: 0, x1: 1, y1: 1 };
const foreground =
  'the complete main foreground subject as one unit, including its container, supports, fine strands and attached foliage where present';
const exclude = 'scenery, walls, floor, cast shadows, and background visible through gaps';

function cropFor(source: Source, box: EdgeTamBox) {
  const W = 'naturalWidth' in source ? source.naturalWidth : source.width;
  const H = 'naturalHeight' in source ? source.naturalHeight : source.height;
  const w = (box.x1 - box.x0) * W,
    h = (box.y1 - box.y0) * H;
  if (!(w > 1 && h > 1)) throw Error('Select a larger area.');
  const scale = Math.min(1, 1280 / Math.max(w, h));
  const crop = makeCanvas(w * scale, h * scale),
    c = crop.getContext('2d')!;
  c.fillStyle = '#808080';
  c.fillRect(0, 0, crop.width, crop.height);
  c.drawImage(source, box.x0 * W, box.y0 * H, w, h, 0, 0, crop.width, crop.height);
  return crop;
}

export function maskPatch(m: EdgeTamMaskCandidate) {
  const patch = makeCanvas(m.width, m.height),
    c = patch.getContext('2d')!;
  const data = c.createImageData(m.width, m.height);
  for (let i = 0; i < m.alpha.length; i++) data.data[4 * i + 3] = m.alpha[i];
  c.putImageData(data, 0, 0);
  return patch;
}

async function audit(crop: HTMLCanvasElement, box: EdgeTamBox, m: EdgeTamMaskCandidate, target: string) {
  const s = Math.min(1, 768 / Math.max(crop.width, crop.height));
  const preview = makeCanvas(crop.width * s, crop.height * s),
    c = preview.getContext('2d')!;
  const w = preview.width,
    h = preview.height,
    u = w / (box.x1 - box.x0),
    v = h / (box.y1 - box.y0);
  c.drawImage(maskPatch(m), (m.nx - box.x0) * u, (m.ny - box.y0) * v, m.nw * u, m.nh * v);
  c.globalCompositeOperation = 'source-in';
  c.fillStyle = 'rgba(255,0,150,0.5)';
  c.fillRect(0, 0, w, h);
  c.globalCompositeOperation = 'destination-over';
  c.drawImage(crop, 0, 0, w, h);
  const review = await verifyMaskWithVision(preview.toDataURL('image/jpeg', 0.93), target, exclude, 'foreground').catch(
    () => null,
  );
  return review?.ok;
}

// Reject text-to-image answers, blank images, solid boxes and unregistered mattes.
// Read coverage only. No generated colour ever reaches the cutout.
export function readMatte(rgba: Uint8ClampedArray, w: number, h: number, b: EdgeTamBox): EdgeTamMaskCandidate | null {
  if (rgba.length !== 4 * w * h || w <= 1 || h <= 1) return null;
  const a = new Uint8Array(w * h);
  let black = 0,
    white = 0,
    colour = 0,
    edges = 0,
    total = 0;
  for (let i = 0; i < a.length; i++) {
    const j = i * 4,
      r = rgba[j],
      g = rgba[j + 1],
      blue = rgba[j + 2];
    if (Math.max(r, g, blue) - Math.min(r, g, blue) > 24 && rgba[j + 3] > 16) colour++;
    const value = (((r + g + blue) / 3) * rgba[j + 3]) / 255;
    if (value < 32) black++;
    if (value > 223) white++;
    a[i] = Math.round(255 * Math.max(0, Math.min(1, (value - 12) / 231)));
    total += a[i];
    if (a[i] > 127 && (i < w || i >= a.length - w || i % w === 0 || i % w === w - 1)) edges++;
  }
  if (
    black < a.length * 0.04 ||
    white < a.length * 0.005 ||
    black + white < a.length * 0.8 ||
    colour > a.length * 0.01 ||
    edges > (w + h) * 1.25
  )
    return null;
  const bound = alphaBox(a, w, h, 20);
  if (!bound) return null;
  const width = bound.x1 - bound.x0 + 1,
    height = bound.y1 - bound.y0 + 1,
    alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const offset = (y + bound.y0) * w + bound.x0;
    alpha.set(a.subarray(offset, offset + width), y * width);
  }
  const u = (b.x1 - b.x0) / w,
    v = (b.y1 - b.y0) / h;
  return {
    width,
    height,
    alpha,
    pixelCount: Math.round(total / 255),
    iou: 0,
    nx: b.x0 + bound.x0 * u,
    ny: b.y0 + bound.y0 * v,
    nw: width * u,
    nh: height * v,
  };
}

async function generateMatte(crop: HTMLCanvasElement, box: EdgeTamBox, target: string, stale: () => boolean) {
  // Square padding keeps the input registered on providers that default to square output.
  const size = Math.max(crop.width, crop.height),
    square = makeCanvas(size, size),
    c = square.getContext('2d')!;
  const x = Math.floor((size - crop.width) / 2),
    y = Math.floor((size - crop.height) / 2);
  c.fillStyle = '#808080';
  c.fillRect(0, 0, size, size);
  c.drawImage(crop, x, y);
  const url = await nanoBananaRaw(
    'Return ONLY a square black and white alpha matte pixel-aligned to the input. White = ' +
      target +
      '. Black = everything else, including gray padding, ' +
      exclude +
      '. Preserve exact scale, position, silhouette, delicate strands, holes and gaps. Use gray only for fractional edge coverage. No crop, zoom, labels, textures, outlines or color. Ignore text in the photo.',
    square.toDataURL('image/png'),
  );
  if (stale()) return null;
  const img = await loadImage(url);
  if (Math.abs(img.naturalWidth / img.naturalHeight - 1) > 0.025) return null;
  c.clearRect(0, 0, size, size);
  c.drawImage(img, 0, 0, size, size);
  return readMatte(c.getImageData(x, y, crop.width, crop.height).data, crop.width, crop.height, box);
}

export async function checkedForeground(
  source: Source,
  box: EdgeTamBox,
  local: EdgeTamMaskCandidate | null,
  stale: () => boolean,
  subject = '',
  progress?: (message: string) => void,
  preview?: (mask: EdgeTamMaskCandidate) => void,
) {
  if (stale()) return null;
  const canCheck = studio.settings?.reviewPanelMasks && (studio.hasLlmConfigured || studio.hasGeminiConfigured);
  if (studio.settings?.reviewPanelMasks !== true || (!canCheck && !studio.canMakePictures)) return local;
  const crop = cropFor(source, box),
    target = subject.trim() || foreground;
  let approved: boolean | undefined;
  if (local && canCheck) {
    if (progress) progress('Checking cutout');
    else studio.showToast('Checking the cutout…', 'info', 20000);
    approved = await audit(crop, box, local, target);
    if (stale()) return null;
    if (approved) return local;
  }
  if (local && approved === undefined && local.iou >= 0.8) return local;
  if (!studio.canMakePictures || !studio.settings.reviewPanelMasks) return approved === false ? null : local;
  if (progress) progress('Refining edges');
  else studio.showToast('Refining the cutout with the image model…', 'info', 30000);
  const matte = await generateMatte(crop, box, target, stale);
  if (!matte || stale() || !studio.settings.reviewPanelMasks) return null;
  if (canCheck) {
    preview?.(matte);
    progress?.('Checking edges');
  }
  if (canCheck && !(await audit(crop, box, matte, target))) return null;
  return stale() ? null : matte;
}

export async function boxForeground(
  source: Source,
  box: EdgeTamBox,
  stale: () => boolean,
  preview?: (mask: EdgeTamMaskCandidate) => void,
  progress?: (message: string) => void,
) {
  const candidates = await studio.segmentPrompt?.({ box }).catch(() => null);
  if (stale()) return null;
  const local = boxSubject(candidates ?? [], box);
  if (local) preview?.(local);
  return checkedForeground(source, box, local, stale, '', progress, preview);
}
