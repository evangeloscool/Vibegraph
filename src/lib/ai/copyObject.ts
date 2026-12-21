import { studio, defaultLayerTransform, type StudioLayer } from '../studio.svelte';
import { displayToContent, selectionMaskUrl } from '../selection/classicSelect';
import { STAGE_W, STAGE_H } from '../render/canvasEngine';
import { layerScope } from '../layers/layerScope.svelte';
import type { View } from './maskFrame';

type Source = Omit<StudioLayer, 'id'>;

/** Reuse the artwork and move only the copy. A destination box specifies the centre, never a resize. */
export async function copyObject(layerId: string, box: View | null, signal: { readonly aborted: boolean }) {
  const photo = studio.uploadedImageUrl;
  const fail = (summary: string) => ({ ok: false, summary });
  if (!photo || signal.aborted) return fail('Cancelled');
  let source: Source;
  const cr = studio.contentRect;
  if (layerId) {
    const layer = studio.layers.find((l) => l.id === layerId);
    if (!layer?.visible || layer.kind !== 'cutout' || !layer.bounds || layer.surfaceText || layer.transform?.mesh)
      return fail('Choose a visible, unwarped cutout layer to copy.');
    source = JSON.parse(JSON.stringify(layer));
  } else {
    const obj = studio.selectedObject;
    if (!obj?.maskDataUrl) return fail('Select the object you want to copy.');
    let mask = selectionMaskUrl(obj);
    for (let i = 0; i < 25 && !mask && !signal.aborted; i++) {
      await new Promise((resolve) => setTimeout(resolve, 80));
      mask = selectionMaskUrl(obj);
    }
    if (signal.aborted || photo !== studio.uploadedImageUrl || studio.selectedObjectId !== obj.id)
      return fail('Selection changed.');
    if (!mask) return fail('Could not read the selected mask.');
    source = {
      name: obj.shortLabel || obj.label,
      kind: 'cutout',
      imageUrl: photo,
      maskDataUrl: mask,
      maskEnabled: true,
      visible: true,
      opacity: 100,
      blendMode: 'source-over',
      bounds: { x: (obj.box.x - cr.x) / cr.w, y: (obj.box.y - cr.y) / cr.h, w: obj.box.w / cr.w, h: obj.box.h / cr.h },
    };
  }
  const b = source.bounds!;
  const t = source.transform ?? defaultLayerTransform();
  const x = b.x + b.w / 2,
    y = b.y + b.h / 2;
  const crop = studio.transform;
  // A quarter turn exchanges the horizontal and vertical axes in the original.
  const vertical = Math.abs(crop.rotation90) % 180 === 90;
  let cx = vertical ? x + t.x : 2 * crop.x + crop.w - x - t.x;
  let cy = vertical ? 2 * crop.y + crop.h - y - t.y : y + t.y;
  if (box) {
    const [dest] = displayToContent([
      [(cr.x + (cr.w * (box.x0 + box.x1)) / 2) * STAGE_W, (cr.y + (cr.h * (box.y0 + box.y1)) / 2) * STAGE_H],
    ]);
    if (!dest) return fail('Choose a destination inside the photo.');
    [cx, cy] = dest;
  }
  const inside = (v: number, half: number) => (half >= 0.5 ? 0.5 : Math.max(half, Math.min(1 - half, v)));
  cx = inside(cx, (b.w * Math.abs(t.scaleX)) / 2);
  cy = inside(cy, (b.h * Math.abs(t.scaleY)) / 2);
  if (!Number.isFinite(cx + cy) || Math.hypot(cx - x - t.x, cy - y - t.y) < 0.002)
    return fail('Choose a different destination for the copy.');
  const layer = studio.addLayer(
    { ...source, name: source.name + ' Copy', transform: { ...t, x: cx - x, y: cy - y } },
    'Copy ' + source.name,
  );
  studio.selectedLayerIds = [layer.id];
  studio.selectedObjectId = null;
  layerScope.use(null);
  studio.activeTool = 'move';
  return {
    ok: true,
    layerId: layer.id,
    summary: 'Copied the original pixels to a movable layer ' + layer.id + '. Adjust placement with transform_layer.',
  };
}
