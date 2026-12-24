/**
 * Did an edit actually show? A tool can succeed and still change nothing anyone can see (a tint on
 * pure black, an effect on a flat area). The agent is told what happened to the pixels, so it can
 * think again instead of trusting the settings.
 */
import { maskDims, objectMask } from '../selection/classicSelect';
import { studio } from '../studio.svelte';

export type Look = { w: number; h: number; data: Uint8ClampedArray; scope: Uint8Array | null };

/** Tools that are supposed to alter the picture. */
export const VISUAL = new Set([
  'apply_look',
  'edit_selected_mask',
  'fill_color',
  'adjustment_layer',
  'apply_effect',
  'adjust_layer',
  'remove_effect',
  'set_photo_adjustments',
  'gradient_recolor',
  'set_layer_blend',
  'set_layer_opacity',
  'add_layer_smart_filter',
  'channel_curve',
  'edit_gradient',
  'layer_style',
  'brush_stroke',
  'retouch_path',
  'liquify_path',
  'generative_image_edit',
  'remove_object',
  'copy_object',
  'add_object',
]);

/** The picture as it is now, small. `scope` marks the selection when one is active. */
export async function takeLook(): Promise<Look | null> {
  try {
    for (let i = 0; i < (studio.layerEffectsWaiting ? 150 : 25) && !studio.exportReady(); i++)
      await new Promise((r) => setTimeout(r, 80));
    const url = studio.getCanvasDataUrl?.('image/png', 1, 1);
    if (!url) return null;
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    const w = (c.width = img.naturalWidth),
      h = (c.height = img.naturalHeight);
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(img, 0, 0);
    const t = studio.transform;
    const straight = !t.rotation90 && !t.flipH && !t.flipV && t.x < 0.001 && t.y < 0.001 && t.w > 0.999 && t.h > 0.999;
    const sel = studio.selectedObject;
    let scope: Uint8Array | null = null;
    if (sel?.maskDataUrl && straight) {
      const d = maskDims(),
        m = objectMask(sel, d.w, d.h);
      if (m) {
        scope = new Uint8Array(w * h);
        for (let y = 0; y < h; y++)
          for (let i = 0; i < w; i++)
            scope[y * w + i] = m.a[Math.floor(((y + 0.5) / h) * d.h) * d.w + Math.floor(((i + 0.5) / w) * d.w)];
      }
    }
    return { w, h, data: x.getImageData(0, 0, w, h).data, scope };
  } catch {
    return null;
  }
}

/**
 * What changed between two looks, in words. `seen` is false when nobody could tell them apart.
 * `recolor`: the edit was meant to colour the whole selection, so a few tinted edge pixels don't count.
 */
export function compareLooks(a: Look | null, b: Look | null, recolor = false): { seen: boolean; note: string } | null {
  if (!a || !b || a.w !== b.w || a.h !== b.h) return null;
  const scope = a.scope?.some((v) => v >= 128) ? a.scope : null;
  let touched = 0,
    changed = 0,
    total = 0,
    inside = 0,
    size = 0;
  const was = [0, 0, 0],
    is = [0, 0, 0];
  for (let i = 0; i < a.w * a.h; i++) {
    const o = i * 4;
    if (!a.data[o + 3] && !b.data[o + 3]) continue;
    total++;
    const by = Math.max(
      Math.abs(a.data[o] - b.data[o]),
      Math.abs(a.data[o + 1] - b.data[o + 1]),
      Math.abs(a.data[o + 2] - b.data[o + 2]),
      Math.abs(a.data[o + 3] - b.data[o + 3]),
    );
    const diff = by > 12;
    if (by > 3) touched++; // fine work such as skin smoothing or grain
    if (diff) changed++;
    if (scope && scope[i] < 128) continue;
    size++;
    if (diff) inside++;
    for (let c = 0; c < 3; c++) {
      was[c] += a.data[o + c];
      is[c] += b.data[o + c];
    }
  }
  if (!total || !size) return null;
  const hex = (s: number[]) =>
    '#' +
    s
      .map((v) =>
        Math.round(v / size)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('');
  const pct = (n: number, d: number) => `${((n / d) * 100).toFixed(n / d < 0.1 ? 1 : 0)}%`;
  const seen = touched > 30 && !(recolor && scope && inside / size < 0.15);
  return {
    seen,
    note: scope
      ? `Measured: ${pct(inside, size)} of the selected pixels and ${pct(changed, total)} of the whole picture changed visibly. Average colour in the selection: ${hex(was)} before, ${hex(is)} now.`
      : `Measured: ${pct(changed, total)} of the picture changed visibly. Average colour: ${hex(was)} before, ${hex(is)} now.`,
  };
}
