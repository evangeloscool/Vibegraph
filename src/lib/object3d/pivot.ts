import type { LayerTransform } from '../studio.svelte';

type Box = { x: number; y: number; w: number; h: number };

/**
 * A layer turns and scales around the middle of its box. When the box changes but the picture must
 * stay put, the move has to make up for it. Boxes and moves are shares of the photo; `aspect` = its width / height.
 */
export function rePivot(t: LayerTransform, from: Box, to: Box, aspect: number): { x: number; y: number } {
  const dx = (to.x + to.w / 2 - from.x - from.w / 2) * aspect,
    dy = to.y + to.h / 2 - from.y - from.h / 2;
  const a = (t.rotation * Math.PI) / 180,
    sx = t.scaleX * (t.flipH ? -1 : 1),
    sy = t.scaleY * (t.flipV ? -1 : 1);
  const X = dx * sx,
    Y = dy * sy;
  return {
    x: t.x + (Math.cos(a) * X - Math.sin(a) * Y - dx) / aspect,
    y: t.y + Math.sin(a) * X + Math.cos(a) * Y - dy,
  };
}
