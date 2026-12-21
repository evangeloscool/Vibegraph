/** Work in the layer's own pixel coordinates, before its transform, styles and filters. */
import { studio, type StudioLayer } from '../studio.svelte';
import { loadImage, makeCanvas } from '../util/canvas';
import { getDecodedMaskForObject } from '../selection/maskOverlay';
import { boxForeground, checkedForeground, fullBox, maskPatch } from './foreground';
import { boxSubject, grabUsesBox } from '../selection/boxSubject';
import { pickBestCandidate } from './maskCandidates';
import { requestLocation } from './visionLocate';
import { nanoBananaRaw } from './imageModels';

function supported(l: StudioLayer) {
  return l.kind === 'cutout' && l.visible && !!l.imageUrl && !l.surfaceText && !l.smart;
}

async function readLayer(l: Pick<StudioLayer, 'imageUrl' | 'bounds' | 'maskEnabled' | 'maskDataUrl'>, limit: number) {
  const [img, mask] = await Promise.all([
    loadImage(l.imageUrl),
    l.maskEnabled && l.maskDataUrl ? loadImage(l.maskDataUrl) : null,
  ]);
  const W = img.naturalWidth,
    H = img.naturalHeight;
  const b = l.bounds ?? { x: 0, y: 0, w: 1, h: 1 };
  const x = Math.max(0, Math.floor(b.x * W)),
    y = Math.max(0, Math.floor(b.y * H));
  const w = Math.min(W, Math.ceil((b.x + b.w) * W)) - x,
    h = Math.min(H, Math.ceil((b.y + b.h) * H)) - y;
  if (!(w > 1 && h > 1)) throw Error('This layer has no usable image area.');
  const scale = Math.min(1, limit / Math.max(w, h));
  const crop = makeCanvas(w * scale, h * scale);
  const c = crop.getContext('2d')!;
  c.drawImage(img, x, y, w, h, 0, 0, crop.width, crop.height);
  if (mask) {
    c.globalCompositeOperation = 'destination-in';
    c.drawImage(
      mask,
      (x / W) * mask.naturalWidth,
      (y / H) * mask.naturalHeight,
      (w / W) * mask.naturalWidth,
      (h / H) * mask.naturalHeight,
      0,
      0,
      crop.width,
      crop.height,
    );
  }
  // Flatten only for the model. Hidden pixels in the original must stay private.
  c.globalCompositeOperation = 'destination-over';
  c.fillStyle = '#808080';
  c.fillRect(0, 0, crop.width, crop.height);
  return { img, mask, crop, x, y, w, h, W, H };
}

export async function isolatedPreview(layer: StudioLayer) {
  if (!supported(layer)) return null;
  try {
    return (await readLayer(layer, 640)).crop.toDataURL('image/jpeg', 0.88);
  } catch {
    return null;
  }
}

type Pixels = Awaited<ReturnType<typeof readLayer>>;
async function subjectMask(p: Pixels, subject: string, stale: () => boolean, removing: boolean) {
  const box = { x0: 0.02, y0: 0.02, x1: 0.98, y1: 0.98 };
  const loc = subject
    ? await requestLocation(subject, 'background', p.crop.toDataURL('image/jpeg', 0.92), undefined, 'sam').catch(
        () => null,
      )
    : null;
  if (stale()) throw Error('Layer changed.');
  const missing = subject && !loc?.points.length;
  const points = loc
    ? [
        ...loc.points.map((q) => ({ ...q, label: 1 as const })),
        ...loc.negativePoints.map((q) => ({ ...q, label: 0 as const })),
      ]
    : [];
  const candidates = missing
    ? null
    : await studio
        .segmentPrompt?.({
          detailUrl: p.crop.toDataURL('image/png'),
          points,
          box: loc ? undefined : box,
        })
        .catch(() => null);
  const local = loc
    ? pickBestCandidate(candidates, loc.points, loc.negativePoints, 1)
    : boxSubject(candidates ?? [], { x0: 0, y0: 0, x1: 1, y1: 1 });
  const best = removing ? await checkedForeground(p.crop, fullBox, local, stale, subject) : local;
  if (!best) throw Error('Could not isolate the subject on this layer. The layer is unchanged.');
  const patch = maskPatch(best);
  const mask = makeCanvas(p.W, p.H),
    m = mask.getContext('2d')!;
  m.drawImage(patch, p.x + best.nx * p.w, p.y + best.ny * p.h, best.nw * p.w, best.nh * p.h);
  if (p.mask) {
    m.globalCompositeOperation = 'destination-in';
    m.drawImage(p.mask, 0, 0, p.W, p.H);
  }
  // Avoid blank or effectively unchanged masks (including an already isolated subject).
  const check = makeCanvas(Math.min(p.w, 384), Math.min(p.h, 384)),
    q = check.getContext('2d', { willReadFrequently: true })!;
  q.drawImage(p.img, p.x, p.y, p.w, p.h, 0, 0, check.width, check.height);
  if (p.mask) {
    q.globalCompositeOperation = 'destination-in';
    q.drawImage(
      p.mask,
      (p.x / p.W) * p.mask.naturalWidth,
      (p.y / p.H) * p.mask.naturalHeight,
      (p.w / p.W) * p.mask.naturalWidth,
      (p.h / p.H) * p.mask.naturalHeight,
      0,
      0,
      check.width,
      check.height,
    );
  }
  const before = q.getImageData(0, 0, check.width, check.height).data;
  q.globalCompositeOperation = 'copy';
  q.drawImage(p.img, p.x, p.y, p.w, p.h, 0, 0, check.width, check.height);
  q.globalCompositeOperation = 'destination-in';
  q.drawImage(mask, p.x, p.y, p.w, p.h, 0, 0, check.width, check.height);
  const after = q.getImageData(0, 0, check.width, check.height).data;
  let kept = 0,
    total = 0;
  for (let i = 3; i < before.length; i += 4) {
    total += before[i];
    kept += after[i];
  }
  if (!kept || kept < total * 0.005 || kept > total * 0.998) throw Error('No clear foreground found. Layer unchanged.');
  return mask;
}

async function repaint(p: Pixels, prompt: string, mask: HTMLCanvasElement | HTMLImageElement | null) {
  const url = await nanoBananaRaw(
    'Edit only this isolated subject. Preserve framing, pose, scale and silhouette. Keep the neutral background unchanged. ' +
      prompt,
    p.crop.toDataURL('image/png'),
  );
  const result = await loadImage(url);
  const out = makeCanvas(p.W, p.H),
    c = out.getContext('2d')!;
  c.drawImage(p.img, 0, 0);
  // Source-atop preserves every original alpha value. Never grow the cutout into an opaque box.
  c.globalCompositeOperation = 'source-atop';
  if (mask) {
    const patch = makeCanvas(p.w, p.h),
      x = patch.getContext('2d')!;
    x.drawImage(result, 0, 0, p.w, p.h);
    x.globalCompositeOperation = 'destination-in';
    const sw = mask.width / p.W,
      sh = mask.height / p.H;
    x.drawImage(mask, p.x * sw, p.y * sh, p.w * sw, p.h * sh, 0, 0, p.w, p.h);
    c.drawImage(patch, p.x, p.y);
  } else c.drawImage(result, p.x, p.y, p.w, p.h);
  return out.toDataURL('image/png');
}

export async function editLayerPixels(
  id: string,
  subject: string,
  prompt: string | null,
  signal: { readonly aborted: boolean },
) {
  const layer = studio.layers.find((l) => l.id === id);
  if (!layer || !supported(layer)) throw Error('Select a visible grabbed or pasted image layer.');
  if (prompt !== null && (!prompt.trim() || !studio.canMakePictures))
    throw Error('Layer redraw needs a prompt and a Gemini or compatible image model.');
  const photo = studio.uploadedImageUrl,
    history = studio.history,
    revision = studio.historyRevision,
    active = studio.activeLayerId;
  const stale = () =>
    signal.aborted ||
    photo !== studio.uploadedImageUrl ||
    history !== studio.history ||
    revision !== studio.historyRevision ||
    active !== studio.activeLayerId ||
    studio.layers.find((l) => l.id === id) !== layer;
  if (stale() || studio.isRunningModel || studio.isSegmenting) throw Error('The editor is busy or the layer changed.');
  studio.isRunningModel = true;
  try {
    const p = await readLayer(layer, 1280);
    if (stale()) throw Error('Layer changed.');
    const mask = prompt === null || subject ? await subjectMask(p, subject, stale, prompt === null) : null;
    if (stale()) throw Error('Layer changed.');
    const patch =
      prompt === null
        ? { maskDataUrl: mask!.toDataURL('image/png'), maskEnabled: true }
        : { imageUrl: await repaint(p, prompt, mask ?? p.mask) };
    if (stale()) throw Error('Layer changed.');
    studio.updateLayer(id, patch);
    studio.pushSnapshot((prompt === null ? 'Mask ' : 'Edit ') + layer.name);
    return {
      ok: true,
      layerId: id,
      summary:
        prompt === null
          ? 'Isolated the subject with an editable layer mask.'
          : 'Edited only the layer pixels and kept transparency.',
    };
  } finally {
    studio.isRunningModel = false;
  }
}

/** Erase only the base background. Existing layers render above this reversible eraser. */
export async function removePhotoBackground(subject: string, signal: { readonly aborted: boolean }) {
  const url = studio.uploadedImageUrl,
    selected = studio.selectedObject;
  const rev = studio.historyRevision,
    history = studio.history,
    active = studio.activeLayerId;
  const stale = () =>
    signal.aborted ||
    url !== studio.uploadedImageUrl ||
    selected !== studio.selectedObject ||
    rev !== studio.historyRevision ||
    history !== studio.history ||
    active !== studio.activeLayerId;
  if (!url || stale() || studio.isRunningModel || studio.isSegmenting)
    throw Error('Wait for the current edit to finish.');
  studio.isRunningModel = true;
  try {
    const p = await readLayer({ imageUrl: url, maskEnabled: false, maskDataUrl: null }, 1280);
    if (stale()) throw Error('Selection changed.');
    let keep: HTMLCanvasElement;
    if (selected?.maskDataUrl && !subject) {
      const decoded = getDecodedMaskForObject(selected);
      if (!decoded) throw Error('Wait for the selection to load.');
      const cr = studio.contentRect,
        b = selected.box;
      const x = (b.x - cr.x) / cr.w,
        y = (b.y - cr.y) / cr.h,
        w = b.w / cr.w,
        h = b.h / cr.h;
      keep = makeCanvas(p.W, p.H);
      const c = keep.getContext('2d')!;
      if (grabUsesBox(selected, decoded.alpha)) {
        const cut = await boxForeground(p.img, { x0: x, y0: y, x1: x + w, y1: y + h }, stale);
        if (!cut) throw Error('Could not isolate a subject. Try a tighter selection.');
        c.drawImage(maskPatch(cut), cut.nx * p.W, cut.ny * p.H, cut.nw * p.W, cut.nh * p.H);
      } else if (
        (selected.samBox || selected.samPoints?.length === 1) &&
        !selected.maskExpand &&
        !selected.maskFeather &&
        !selected.edge &&
        !selected.maskInverted &&
        !selected.penPaths &&
        !selected.savedMask &&
        !selected.panelSelection &&
        !selected.samPoints?.some((p) => !p.label)
      ) {
        const area = {
          x0: Math.max(0, x - w * 0.1),
          y0: Math.max(0, y - h * 0.1),
          x1: Math.min(1, x + w * 1.1),
          y1: Math.min(1, y + h * 1.1),
        };
        const cut = await checkedForeground(
          p.img,
          area,
          {
            ...decoded,
            nx: x,
            ny: y,
            nw: w,
            nh: h,
            iou: selected.samCandidates?.[selected.samCandidateIndex ?? 0]?.iou ?? 1,
          },
          stale,
        );
        if (!cut) throw Error('Could not verify the cutout. Adjust the selection and try again.');
        c.drawImage(maskPatch(cut), cut.nx * p.W, cut.ny * p.H, cut.nw * p.W, cut.nh * p.H);
      } else {
        // A manually edited mask is authoritative.
        c.drawImage(decoded.binaryCanvas, x * p.W, y * p.H, w * p.W, h * p.H);
      }
    } else keep = await subjectMask(p, subject, stale, true);
    if (stale()) throw Error('Selection changed.');
    const eraser = makeCanvas(p.W, p.H),
      ctx = eraser.getContext('2d')!;
    ctx.fillRect(0, 0, p.W, p.H);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.drawImage(keep, 0, 0);
    studio.addLayer(
      {
        kind: 'inpaint',
        name: 'Remove background',
        imageUrl: eraser.toDataURL('image/png'),
        maskEnabled: false,
        maskDataUrl: null,
        opacity: 100,
        visible: true,
        blendMode: 'destination-out',
      },
      'Remove background',
      0,
    );
    return { ok: true, summary: 'Removed the photo background. Hide the eraser layer to restore it.' };
  } finally {
    studio.isRunningModel = false;
  }
}
