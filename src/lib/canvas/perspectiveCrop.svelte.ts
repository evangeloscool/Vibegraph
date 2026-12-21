/** Perspective Crop state: the four corners (photo 0–1, TL TR BR BL) while the tool is open. */
import { studio } from '../studio.svelte';
import { applyPerspectiveCrop } from './documentResize';

export const perspectiveCrop = $state({ active: false, busy: false, quad: [] as [number, number][] });

export function startPerspectiveCrop() {
  if (!studio.hasImage) return;
  studio.activeTool = 'crop';
  perspectiveCrop.quad = [
    [0.1, 0.1],
    [0.9, 0.1],
    [0.9, 0.9],
    [0.1, 0.9],
  ];
  perspectiveCrop.active = true;
}
export function cancelPerspectiveCrop() {
  perspectiveCrop.active = false;
}
export async function finishPerspectiveCrop() {
  if (!perspectiveCrop.active || perspectiveCrop.busy) return;
  perspectiveCrop.busy = true;
  try {
    const ok = await applyPerspectiveCrop($state.snapshot(perspectiveCrop.quad) as [number, number][]);
    if (!ok) studio.showToast('The area is too small to crop', 'info', 1500);
    else {
      perspectiveCrop.active = false;
      studio.activeTool = 'select';
    }
  } catch (e) {
    studio.showToast(`Perspective crop failed: ${e instanceof Error ? e.message : e}`, 'error', 2600);
  } finally {
    perspectiveCrop.busy = false;
  }
}
