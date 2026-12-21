/**
 * Taking things out of the photo and putting new ones in. Both leave the rest of the photo alone:
 * a removal is a patch over the object, an addition is a cut-out layer of its own.
 */
import { backdropStrength, keyBackdrop } from '../grab/backdropKey';
import { aiFillHole, cutHole, grabGeometry } from '../grab/magicGrab';
import { canvasBlend } from '../layers/customBlend';
import { layerScope } from '../layers/layerScope.svelte';
import { placeImages } from '../layers/placeImage';
import { compositeStudioLayer } from '../render/canvasEngine';
import { runContentAwareRemove } from '../selection/maskOps';
import { getDecodedMaskForObject } from '../selection/maskOverlay';
import type { SceneObject } from '../selection/sceneObjects';
import { studio, type StudioLayer } from '../studio.svelte';
import { alphaBox, loadImage, makeCanvas } from '../util/canvas';
import { nanoBananaRaw } from './imageModels';

type Signal = { readonly aborted: boolean };
type Outcome = { ok: boolean; summary: string };

/** Layers that repaint the photo itself. A new repair goes on top of these and under everything else. */
const REPAIRS = new Set<StudioLayer['kind']>(['backdrop', 'inpaint', 'ai-edit']);

/** The photo with its repairs, so that something removed earlier doesn't come back in the next patch. */
async function repairedPhoto(layers: StudioLayer[]): Promise<HTMLImageElement> {
  const photo = await loadImage(studio.uploadedImageUrl!);
  const shown = layers.filter((l) => l.visible && l.opacity > 0);
  if (!shown.length) return photo;
  const c = makeCanvas(photo.naturalWidth, photo.naturalHeight);
  const x = c.getContext('2d')!;
  x.drawImage(photo, 0, 0);
  for (const l of shown) {
    const mask = l.maskEnabled && l.maskDataUrl ? await loadImage(l.maskDataUrl) : null;
    const rect = { x: 0, y: 0, w: c.width, h: c.height };
    compositeStudioLayer(
      x,
      await loadImage(l.imageUrl),
      mask,
      rect,
      l.opacity,
      canvasBlend(l.blendMode),
      l.transform,
      l.bounds,
    );
  }
  return loadImage(c.toDataURL('image/png'));
}

/** Removes a selected object and paints what would be behind it. Without an image model the surroundings are copied in. */
export async function removeObject(obj: SceneObject, signal?: Signal): Promise<Outcome> {
  const photo = studio.uploadedImageUrl;
  // A mask made a moment ago may still be loading
  for (let i = 0; i < 25 && !getDecodedMaskForObject(obj); i++) await new Promise((r) => setTimeout(r, 80));
  const decoded = getDecodedMaskForObject(obj);
  if (!photo || !decoded) return { ok: false, summary: 'Select what should be removed first.' };

  const name = obj.shortLabel || obj.label;
  const withAi = studio.hasImageModelConfigured && studio.settings.imageEngine !== 'ideogram';
  studio.isRunningModel = true;
  try {
    studio.showToast(`Removing ${name}…`, 'info', 20000);
    const above = studio.layers.findIndex((l) => !REPAIRS.has(l.kind));
    const at = above < 0 ? studio.layers.length : above;
    const source = await repairedPhoto(studio.layers.slice(0, at));
    const area = grabGeometry(source, obj, decoded, studio.contentRect);

    const hole = cutHole(source, area);
    let imageUrl = hole;
    let maskDataUrl: string | null = null;
    let aiProblem: unknown = null;
    if (!imageUrl && withAi) {
      try {
        imageUrl = await aiFillHole(source, area, obj.label || name, true);
      } catch (err) {
        aiProblem = err;
      }
    }
    if (signal?.aborted || photo !== studio.uploadedImageUrl) return { ok: false, summary: 'Cancelled' };
    // With a model set up, its error is worth more than a smudged copy of the surroundings
    if (aiProblem) throw aiProblem;
    if (!imageUrl) {
      const fill = await runContentAwareRemove({
        sourceImg: source,
        obj,
        decoded,
        contentRect: studio.contentRect,
      });
      if (!fill) return { ok: false, summary: `Could not remove ${name}` };
      imageUrl = fill.imageDataUrl;
      maskDataUrl = fill.maskDataUrl;
    }
    if (signal?.aborted || photo !== studio.uploadedImageUrl) return { ok: false, summary: 'Cancelled' };

    studio.addLayer(
      {
        name: `Removed ${name}`,
        kind: 'inpaint',
        imageUrl,
        maskDataUrl,
        maskEnabled: Boolean(maskDataUrl),
        visible: true,
        opacity: 100,
        blendMode: hole ? 'destination-out' : 'source-over',
      },
      `Remove ${name}`,
      at,
    );
    if (studio.selectedObjectId === obj.id) studio.selectedObjectId = null;
    studio.showToast(`Removed ${name}`, 'success', 2200);
    return { ok: true, summary: `Removed "${name}" and repainted what was behind it, as its own layer.` };
  } finally {
    studio.isRunningModel = false;
  }
}

/** Where a new thing goes: its middle on the screen, and the share of the photo it may fill. */
export interface Spot {
  at?: { x: number; y: number };
  room: { w: number; h: number };
}

/** Draws one new thing on an empty backdrop, cuts it out and adds it as a layer. The photo is never sent or redrawn. */
export async function addObject(
  what: string,
  name: string,
  isGreen: boolean,
  spot: Spot,
  signal?: Signal,
): Promise<Outcome> {
  const photo = studio.uploadedImageUrl;
  studio.isRunningModel = true;
  try {
    studio.showToast(`Drawing ${name}…`, 'info', 20000);
    if (signal?.aborted) return { ok: false, summary: 'Cancelled' };
    const cutout = await drawCutout(what, isGreen);
    if (signal?.aborted || photo !== studio.uploadedImageUrl) return { ok: false, summary: 'Cancelled' };
    if (!cutout) return { ok: false, summary: 'The image model drew a scene instead of a single object. Try again.' };
    const added = await placeImages([new File([cutout], `${name}.png`, { type: 'image/png' })], spot.at, spot.room);
    // the next request may well be about the picture again
    layerScope.use(null);
    return added
      ? { ok: true, summary: `Added "${name}" as its own movable layer with a transparent background.` }
      : { ok: false, summary: `Could not add ${name}` };
  } finally {
    studio.isRunningModel = false;
  }
}

async function drawCutout(what: string, isGreen: boolean): Promise<Blob | null> {
  const [css, named] = isGreen ? ['#ff00ff', 'magenta #FF00FF'] : ['#00ff00', 'green #00FF00'];
  const empty = makeCanvas(1024, 1024);
  const ex = empty.getContext('2d')!;
  ex.fillStyle = css;
  ex.fillRect(0, 0, 1024, 1024);
  const url = await nanoBananaRaw(
    [
      `Image 1 is an empty, flat ${named} backdrop. Draw only this on it: ${what}.`,
      'Show it complete, large and in the middle, with clear space on every side. Nothing is cut off.',
      `Everything around it stays the same flat pure ${named}: no scenery, no sky, no ground, no shadow, no glow, no frame, no text, no checkerboard.`,
      'Return only the image.',
    ].join(' '),
    empty.toDataURL('image/png'),
  );
  const img = await loadImage(url, 'Could not read the AI image');
  const c = makeCanvas(img.naturalWidth, img.naturalHeight);
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(img, 0, 0);
  const id = x.getImageData(0, 0, c.width, c.height);
  const strength = backdropStrength(id.data, c.width, c.height, isGreen);
  if (strength === null) return null;
  keyBackdrop(id.data, isGreen, Math.min(98, strength * 0.85));
  x.putImageData(id, 0, 0);

  const alpha = new Uint8Array(c.width * c.height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = id.data[i * 4 + 3];
  const box = alphaBox(alpha, c.width, c.height, 60);
  if (!box || box.x1 - box.x0 < 8 || box.y1 - box.y0 < 8) return null;
  const pad = 2;
  const out = makeCanvas(box.x1 - box.x0 + 1 + pad * 2, box.y1 - box.y0 + 1 + pad * 2);
  out.getContext('2d')!.drawImage(c, pad - box.x0, pad - box.y0);
  return new Promise((done) => out.toBlob(done, 'image/png'));
}
