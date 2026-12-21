import { alignPanelSeams } from '../selection/panelSeams';
import { studio } from '../studio.svelte';
import { aiCursor } from './aiCursor.svelte';
import { verifyMaskWithVision } from './visionLocate';
import { commitSelection, maskDims, objectMask, photoPixels, type ContentMask } from '../selection/classicSelect';
import { correctAnchors } from './penSelection';
import { savedPenPaths, objectPenPaths } from '../selection/maskToPenPath';
import { repairMask, type RepairPoint } from '../selection/repairMask';

type Options = {
  manual?: boolean;
  mode?: 'remove' | 'add' | 'seam';
  signal: { aborted: boolean };
  instruction?: string;
};

// Canvas pixels only. Never capture the desktop, UI, cursor, or other windows.
function reviewCrop({ w, h, a }: ContentMask, pixels: Uint8ClampedArray) {
  let left = w,
    top = h,
    right = -1,
    bottom = -1;
  for (let i = 0; i < a.length; i++)
    if (a[i] >= 128) {
      const x = i % w,
        y = Math.floor(i / w);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  if (right < left || bottom < top) return null;
  const margin = Math.max(12, Math.round(0.17 * Math.max(right - left, bottom - top)));
  left = Math.max(0, left - margin);
  top = Math.max(0, top - margin);
  const width = Math.min(w, right + 1 + margin) - left;
  const height = Math.min(h, bottom + 1 + margin) - top;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(width, height);
  const size = Math.min(2, 768 / Math.max(width, height));
  const preview = document.createElement('canvas');
  preview.width = Math.max(1, Math.round(width * size));
  preview.height = Math.max(1, Math.round(height * size));
  function render(mask: ContentMask) {
    const dst = image.data;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = (top + y) * w + left + x,
          d = 4 * (y * width + x);
        const alpha = pixels[4 * i + 3] / 255;
        const tint = (mask.a[i] / 255) * 0.43;
        for (let k = 0; k < 3; k++) {
          const original = pixels[4 * i + k] * alpha + 120 * (1 - alpha);
          dst[d + k] = original * (1 - tint) + (k === 0 ? 255 : k === 1 ? 0 : 174) * tint;
        }
        dst[d + 3] = 255;
      }
    ctx.putImageData(image, 0, 0);
    preview.getContext('2d')!.drawImage(canvas, 0, 0, preview.width, preview.height);
    return preview.toDataURL('image/jpeg', 0.94);
  }
  const toPhoto = ({ x, y }: { x: number; y: number }, add: boolean): RepairPoint => ({
    x: left + Math.min(width - 1, Math.floor(x * width)),
    y: top + Math.min(height - 1, Math.floor(y * height)),
    add,
  });
  return { render, toPhoto };
}

// Review exactly once. An unavailable or uncertain review must not undo the
// underlying edit, submit another prompt, or modify a later document.
export async function reviewSelectedMask(opts: Options) {
  const obj = studio.selectedObject;
  const source = studio.uploadedImageUrl;
  if (!obj?.maskDataUrl || !source || opts.signal.aborted) return;
  if (!opts.manual && (!studio.settings.reviewPanelMasks || !obj.panelSelection)) return;
  if (opts.mode !== 'seam' && !studio.hasGeminiConfigured && !studio.hasLlmConfigured) {
    if (opts.manual) studio.showToast('Connect a vision provider in Settings to review a mask.', 'info');
    return;
  }

  const objectId = obj.id;
  const maskUrl = obj.maskDataUrl,
    version = studio.maskVersion,
    revision = studio.historyRevision;
  const history = studio.history;
  const stale = () =>
    opts.signal.aborted ||
    source !== studio.uploadedImageUrl ||
    studio.selectedObject?.id !== obj.id ||
    studio.selectedObject?.maskDataUrl !== maskUrl ||
    version !== studio.maskVersion ||
    revision !== studio.historyRevision ||
    history !== studio.history;
  const start = performance.now();
  function report(message: string, changed = false) {
    const seconds = ((performance.now() - start) / 1000).toFixed(1);
    studio.maskReviewObjectId = objectId;
    studio.maskReview = message + ' (' + seconds + 's)';
    if (opts.manual || changed) studio.showToast(message, changed ? 'success' : 'info', 3600);
  }
  try {
    aiCursor.setThought('Checking mask edges');
    const { w, h } = maskDims();
    const current = objectMask(obj, w, h, true);
    if (!current) return report('Mask preview unavailable');
    const { data } = await photoPixels(w, h);
    if (stale()) return;
    if (opts.mode === 'seam') {
      const snapped = alignPanelSeams(current, data, obj.panelAnchors ?? []);
      if (!snapped || !commitSelection(snapped, 'replace', 'Snap mask to panel seams')) {
        return report('No stronger seam found. Original mask kept.');
      }
      objectPenPaths.delete(objectId);
      return report('Aligned to visible seams. Undo to restore.', true);
    }
    const crop = reviewCrop(current, data);
    if (!crop) return report('The selection is empty');
    const snapshot = crop.render(current);
    if (studio.maskDiagnostics) {
      studio.maskPreviews = [
        ...studio.maskPreviews.filter((p) => !p.label.startsWith('Review ')),
        { label: 'Review before', url: snapshot },
      ];
    }
    const target = obj.panelTarget || obj.label;
    const hint = opts.instruction ? ' User correction: ' + opts.instruction.slice(0, 240) : '';
    const focus =
      opts.mode === 'remove'
        ? ' Only find selected spill outside the target.'
        : opts.mode === 'add'
          ? ' Only find unselected gaps inside the target.'
          : '';
    const audit = await verifyMaskWithVision(
      snapshot,
      target + hint + focus,
      obj.panelSelection
        ? 'adjacent panels beyond the seams, roof, glass, handle, mirror, trim, tires or wheel arches'
        : null,
      true,
    );
    if (stale()) return;
    if (!audit) return report('Review unavailable. Original mask kept.');
    if (audit.ok) return report('No clear mask errors reported');
    const hints: RepairPoint[] = [];
    for (let k = 0; k < 4; k++) {
      if (opts.mode !== 'add' && audit.removePoints[k]) hints.push(crop.toPhoto(audit.removePoints[k], false));
      if (opts.mode !== 'remove' && audit.addPoints[k]) hints.push(crop.toPhoto(audit.addPoints[k], true));
    }
    if (!hints.length) return report('No clear correction found. Original mask kept.');
    const protectedPixels = new Set<number>();
    for (const pt of obj.panelAnchors ?? []) {
      protectedPixels.add(Math.floor(pt.y * h) * w + Math.floor(pt.x * w));
    }
    aiCursor.setThought('Comparing corrected edges');
    const better = repairMask(current, data, hints, protectedPixels);
    if (stale()) return;
    if (!better) return report('No stronger edge found. Original mask kept.');
    if (opts.mode) {
      let changed = false;
      for (let i = 0; i < better.a.length; i++) {
        better.a[i] =
          opts.mode === 'remove' ? Math.min(current.a[i], better.a[i]) : Math.max(current.a[i], better.a[i]);
        if (better.a[i] !== current.a[i]) changed = true;
      }
      if (!changed) return report('No clear correction found. Original mask kept.');
    }
    const paths = savedPenPaths(obj);
    const correction = paths && !opts.mode ? correctAnchors(paths, current, better, protectedPixels) : null;
    if (paths && !opts.manual && !correction) return report('No reliable anchor correction. Original path kept.');
    const result = correction?.mask ?? better;
    if (!commitSelection(result, 'replace', 'AI mask correction', { penPaths: correction?.paths }))
      return report('Original mask kept');
    objectPenPaths.delete(obj.id);
    report('Mask edges corrected. Undo to restore.', true);
    if (studio.maskDiagnostics) {
      studio.maskPreviews = [...studio.maskPreviews, { label: 'Review after', url: crop.render(result) }];
    }
  } catch (error) {
    if (stale()) return;
    const reason = String(error);
    if (/timeout|timed out/i.test(reason)) return report('Review timed out. Original mask kept.');
    if (/429|rate limit/i.test(reason)) return report('Vision rate limit reached. Original mask kept.');
    if (/401|403/i.test(reason)) return report('Check your vision API key. Original mask kept.');
    if (/invalid mask review/i.test(reason)) return report('Unreadable review. Original mask kept.');
    report('Review unavailable. Original mask kept.');
  }
}
