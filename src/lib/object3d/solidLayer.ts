/** Gives a layer its 3D shape, and tells the drawing code when to use it. */
import { urlTag } from '../selection/maskMath';
import { studio, type LayerTransform, type StudioLayer } from '../studio.svelte';
import { estimateDepth } from './depth';
import { buildRelief, type Relief } from './relief';

/** Which picture a shape belongs to: the layer's image, and its mask if that is cutting it out. */
const pictureOf = (l: StudioLayer) =>
  urlTag(l.imageUrl) + (l.maskEnabled && l.maskDataUrl ? '+' + urlTag(l.maskDataUrl) : '');

/** How far a 3D shape may turn. Beyond this the unseen side would have to be shown. */
export const SOLID_MAX = 45;
const within = (v = 0) => Math.max(-SOLID_MAX, Math.min(SOLID_MAX, v));
const limited = (t?: LayerTransform) => (t ? { ...t, tiltX: within(t.tiltX), tiltY: within(t.tiltY) } : t);

/** The layer's shape, when it is switched on and still belongs to its picture. */
export function activeRelief(l: StudioLayer): Relief | null {
  return l.relief?.on && l.relief.of === pictureOf(l) ? l.relief : null;
}

/** Redrawn or rotated by the AI: the untouched original is kept with the layer. */
export const isRedrawn = (l: StudioLayer) => !!l.baseImageUrl && !!l.baseBounds && l.baseImageUrl !== l.imageUrl;

/** The untouched original again, as it was before any AI redraw. */
export const original = (l: StudioLayer): Partial<StudioLayer> => ({
  imageUrl: l.baseImageUrl!,
  bounds: l.baseBounds,
  relief: l.baseRelief,
  aiYaw: 0,
  aiPitch: 0,
  baseImageUrl: undefined,
  baseBounds: undefined,
  baseRelief: undefined,
  shadowUrl: null,
  frontUrl: null,
  harmonizedAt: null,
});

export const photoAspect = () => studio.imageDimensions.width / Math.max(1, studio.imageDimensions.height);

/** The 3D shape of a freshly redrawn picture, so turning goes on from there. Null if it can't be read. */
export async function reliefFor(
  imageUrl: string,
  bounds: { x: number; y: number; w: number; h: number },
): Promise<StudioLayer['relief']> {
  const made = await shapeOf(imageUrl, null, bounds, () => {}).catch(() => null);
  return made ? { ...made, of: urlTag(imageUrl), on: true } : undefined;
}

/** The layer's picture with its mask cut in, for the AI: a picture of its own, with the shape moved over to it. */
export async function flattened(l: StudioLayer): Promise<Partial<StudioLayer>> {
  if (!l.maskEnabled || !l.maskDataUrl) return {};
  const [img, mask] = await Promise.all([load(l.imageUrl), load(l.maskDataUrl)]);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const x = c.getContext('2d')!;
  x.drawImage(img, 0, 0);
  x.globalCompositeOperation = 'destination-in';
  x.drawImage(mask, 0, 0, c.width, c.height);
  const imageUrl = c.toDataURL('image/png');
  return {
    imageUrl,
    maskEnabled: false,
    ...(l.relief && l.relief.of === pictureOf(l) ? { relief: { ...l.relief, of: urlTag(imageUrl) } } : {}),
  };
}

async function load(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

async function shapeOf(
  url: string,
  mask: string | null,
  b: { x: number; y: number; w: number; h: number },
  progress: (p: number) => void,
): Promise<Relief | null> {
  const img = await load(url);
  const W = img.naturalWidth,
    H = img.naturalHeight;
  // some surroundings help the model see an object instead of a texture
  const px = b.w * W,
    py = b.h * H,
    m = 0.12 * Math.max(px, py);
  const k = Math.min(1, 700 / (Math.max(px, py) + m * 2));
  const c = document.createElement('canvas');
  c.width = Math.max(16, Math.round((px + m * 2) * k));
  c.height = Math.max(16, Math.round((py + m * 2) * k));
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(img, -(b.x * W - m) * k, -(b.y * H - m) * k, W * k, H * k);
  if (mask) {
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(await load(mask), -(b.x * W - m) * k, -(b.y * H - m) * k, W * k, H * k);
  }
  const { data } = x.getImageData(0, 0, c.width, c.height);

  // a plain backdrop that contrasts with the object, so its outline is read as one
  let lum = 0,
    seen = 0;
  for (let i = 0; i < data.length; i += 4)
    if (data[i + 3] > 128) {
      lum += data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
      seen++;
    }
  if (!seen) return null;
  const back = lum / seen > 140 ? 70 : 205;
  const rgb = new Uint8ClampedArray(c.width * c.height * 3);
  for (let i = 0, o = 0; i < data.length; i += 4, o += 3) {
    const a = data[i + 3] / 255;
    for (let j = 0; j < 3; j++) rgb[o + j] = data[i + j] * a + back * (1 - a);
  }
  const found = await estimateDepth(rgb, c.width, c.height, progress);

  // back to the object's own box
  const gw = Math.max(8, Math.round(px * k)),
    gh = Math.max(8, Math.round(py * k)),
    off = Math.round(m * k);
  const alpha = new Uint8Array(gw * gh),
    depth = new Float32Array(gw * gh);
  for (let y = 0; y < gh; y++)
    for (let i = 0; i < gw; i++) {
      const sx = Math.min(c.width - 1, i + off),
        sy = Math.min(c.height - 1, y + off);
      alpha[y * gw + i] = data[(sy * c.width + sx) * 4 + 3];
      const dx = Math.min(found.w - 1, Math.floor(((sx + 0.5) / c.width) * found.w)),
        dy = Math.min(found.h - 1, Math.floor(((sy + 0.5) / c.height) * found.h));
      depth[y * gw + i] = found.depth[dy * found.w + dx];
    }
  return buildRelief({ depth, w: gw, h: gh }, { a: alpha, w: gw, h: gh }, px / py);
}

let working = false;

/** Switches a layer between leaning flat and turning in 3D. The shape is worked out the first time. */
export async function toggleSolid(id: string): Promise<boolean> {
  const l = studio.layers.find((x) => x.id === id);
  if (!l || working) return false;
  const of = pictureOf(l);
  if (l.relief?.of === of) {
    studio.updateLayer(id, {
      relief: { ...l.relief, on: !l.relief.on },
      ...(l.relief.on ? {} : { transform: limited(l.transform) }),
    });
    studio.pushSnapshot(l.relief.on ? '3D shape off' : '3D shape on');
    return true;
  }
  working = true;
  studio.solidState = 'Reading its shape…';
  try {
    const made = await shapeOf(
      l.imageUrl,
      l.maskEnabled ? (l.maskDataUrl ?? null) : null,
      l.bounds ?? { x: 0, y: 0, w: 1, h: 1 },
      (p) => (studio.solidState = `Downloading… ${p}%`),
    );
    const now = studio.layers.find((x) => x.id === id);
    if (!now || pictureOf(now) !== of) return false;
    if (!made) {
      studio.showToast('There is not enough of it to shape in 3D', 'info', 2400);
      return false;
    }
    studio.updateLayer(id, { relief: { ...made, of, on: true }, transform: limited(now.transform) });
    studio.pushSnapshot('3D shape on');
    return true;
  } catch (e) {
    console.warn('[3D] depth failed:', e);
    studio.showToast('Could not read its shape. The first time needs the internet.', 'error', 3200);
    return false;
  } finally {
    working = false;
    studio.solidState = null;
  }
}
