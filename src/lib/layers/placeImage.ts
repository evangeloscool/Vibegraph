/**
 * Pasting or dropping a picture onto the open one: each becomes its own layer, upright as seen on
 * screen, ready to be moved and scaled. Layers are drawn at photo size, so the picture goes onto a
 * see-through sheet of the photo's shape, fine enough to keep the picture's own detail.
 */
import { displayToContent } from '../selection/classicSelect';
import { layerScope } from './layerScope.svelte';
import { STAGE_H, STAGE_W } from '../render/canvasEngine';
import { studio } from '../studio.svelte';

const MAX_SIDE = 4096;

/**
 * How large a w×h picture starts out on a W×H photo: its own size when there is room. A bigger one
 * takes up most of the photo, or all of it when it has the same shape (another version of the photo).
 */
export function startScale(w: number, h: number, W: number, H: number): number {
  const fit = Math.min(W / w, H / h);
  if (Math.abs(W / H / (w / h) - 1) < 0.01) return Math.min(1, fit);
  return Math.min(1, fit * 0.75);
}

/** The middle, moved just enough that a box of this half size stays on the sheet: what hangs over the edge would be lost. */
export const keepInside = (c: number, half: number, size: number) =>
  half * 2 >= size ? size / 2 : Math.max(half, Math.min(size - half, c));

async function decode(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Where a screen point is on the stage (the 960×640 sheet the photo is shown on). */
function toStage(at: { x: number; y: number }): [number, number] | null {
  const r = document.querySelector('[data-main-canvas]')?.getBoundingClientRect();
  return r?.width ? [((at.x - r.left) / r.width) * STAGE_W, ((at.y - r.top) / r.height) * STAGE_H] : null;
}

function stageMiddle(): [number, number] {
  const c = studio.contentRect,
    t = studio.transform;
  return [(c.x + (t.x + t.w / 2) * c.w) * STAGE_W, (c.y + (t.y + t.h / 2) * c.h) * STAGE_H];
}

/**
 * Adds the pictures as layers, the middle of the first at `at` (screen px) or in the middle of the photo.
 * `room` makes each as large as fits into that share of the photo, instead of its own size.
 */
export async function placeImages(
  files: File[],
  at?: { x: number; y: number },
  room?: { w: number; h: number },
): Promise<number> {
  const photo = studio.uploadedImageUrl;
  if (!photo) return 0;
  const { width: W, height: H } = studio.imageDimensions;
  const middle = (at && toStage(at)) ?? stageMiddle();
  let done = 0;
  for (const file of files) {
    let img: HTMLImageElement;
    try {
      img = await decode(file);
    } catch {
      studio.showToast(`Could not read ${file.name || 'that image'}`, 'error', 2600);
      continue;
    }
    if (studio.uploadedImageUrl !== photo) return done; // another photo was opened meanwhile
    const w = img.naturalWidth,
      h = img.naturalHeight;
    if (!w || !h) continue;

    // Which way is right and down, as seen on screen: a turned or flipped photo must not turn the new picture
    const [sx, sy] = [middle[0] + done * 14, middle[1] + done * 14];
    const pts = displayToContent([
      [sx, sy],
      [sx + 4, sy],
      [sx, sy + 4],
    ]).map(([u, v]) => [u * W, v * H]);
    const [o, r, d] =
      pts.length === 3
        ? pts
        : [
            [W / 2, H / 2],
            [W / 2 + 1, H / 2],
            [W / 2, H / 2 + 1],
          ];
    const unit = (p: number[]) => {
      const l = Math.hypot(p[0] - o[0], p[1] - o[1]) || 1;
      return [(p[0] - o[0]) / l, (p[1] - o[1]) / l];
    };
    const right = unit(r),
      down = unit(d);

    const turned = Math.abs(right[0]) < Math.abs(right[1]);
    const [seenW, seenH] = turned ? [H, W] : [W, H];
    const s = room ? Math.min((seenW * room.w) / w, (seenH * room.h) / h) : startScale(w, h, seenW, seenH);
    const hw = (w * s) / 2,
      hh = (h * s) / 2;
    const reachX = Math.abs(right[0]) * hw + Math.abs(down[0]) * hh,
      reachY = Math.abs(right[1]) * hw + Math.abs(down[1]) * hh;
    const cx = keepInside(o[0], reachX, W),
      cy = keepInside(o[1], reachY, H);

    // a shrunk picture keeps its pixels, so it can be enlarged again
    const fine = Math.max(1, Math.min(1 / s, MAX_SIDE / Math.max(W, H)));
    const sheet = document.createElement('canvas');
    sheet.width = Math.round(W * fine);
    sheet.height = Math.round(H * fine);
    const x = sheet.getContext('2d')!;
    x.imageSmoothingQuality = 'high';
    x.setTransform(right[0] * fine, right[1] * fine, down[0] * fine, down[1] * fine, cx * fine, cy * fine);
    x.drawImage(img, -hw, -hh, hw * 2, hh * 2);

    const named = file.name.replace(/\.[^.]+$/, '');
    const name = !named || /^image$/i.test(named) ? 'Pasted image' : named.slice(0, 60);
    const x0 = Math.max(0, (cx - reachX) / W),
      y0 = Math.max(0, (cy - reachY) / H);
    studio.addLayer(
      {
        name,
        kind: 'cutout',
        imageUrl: sheet.toDataURL('image/png'),
        maskDataUrl: null,
        maskEnabled: false,
        visible: true,
        opacity: 100,
        blendMode: 'source-over',
        bounds: { x: x0, y: y0, w: Math.min(1, (cx + reachX) / W) - x0, h: Math.min(1, (cy + reachY) / H) - y0 },
      },
      `Add ${name}`,
    );
    done++;
  }
  if (done) {
    studio.selectedLayerIds = studio.activeLayerId ? [studio.activeLayerId] : [];
    layerScope.use(studio.activeLayerId);
    studio.activeTool = 'move';
    studio.showToast(done === 1 ? 'Added as a layer. Drag to move it.' : `Added ${done} layers`, 'success', 2200);
  }
  return done;
}
