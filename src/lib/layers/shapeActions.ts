/** Shape layer actions that need the selection code (kept out of studio to avoid an import loop). */
import { studio } from '../studio.svelte';
import { commitSelection, maskDims } from '../selection/classicSelect';
import { shapeMask } from './shapes';

/** The shape's area as a new selection (an open path is closed with a straight line). */
export function selectionFromShape(id?: string): boolean {
  const l = studio.layers.find((x) => x.id === (id ?? studio.activeLayerId));
  if (l?.kind !== 'shape' || !l.shape) {
    studio.showToast('Pick a shape layer first', 'info', 1400);
    return false;
  }
  studio.settleShapeLayer(l.id);
  const s = studio.layers.find((x) => x.id === l.id)!.shape!;
  const { w, h } = maskDims();
  const a = shapeMask(s, w, h, studio.imageDimensions.width, studio.imageDimensions.height);
  if (!a.some((v) => v)) {
    studio.showToast('That shape has no area to select (close the path first)', 'info', 1600);
    return false;
  }
  studio.activeTool = 'select';
  studio.showObjectOverlay = true;
  return commitSelection({ w, h, a }, studio.selectOp, l.name);
}

/** Pick the shape tool (optionally a kind) or the pen. */
export function pickShapeTool(kind?: typeof studio.shapeTool.kind | 'pen') {
  if (!studio.hasImage) return;
  if (kind === 'pen') {
    studio.activeTool = 'pen';
    return;
  }
  if (kind) studio.shapeTool.kind = kind;
  studio.activeTool = 'shape';
}
