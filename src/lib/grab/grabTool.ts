/** The Magic Grab tool (toolbar and G): lift what is selected, or move a layer that is already loose. */
import { studio, type StudioLayer } from '../studio.svelte';

/** The layer the move box acts on: the active one if it is an object of its own, else the topmost that is. */
export function movableLayer(): StudioLayer | null {
  const cur = studio.activeLayer;
  if (cur?.kind === 'cutout') return cur;
  return [...studio.layers].reverse().find((l) => l.kind === 'cutout') ?? cur ?? null;
}

export function useMagicGrab() {
  if (!studio.hasImage) return;
  if (studio.selectedObject?.maskDataUrl) {
    void studio.magicGrabSelected?.();
  } else if (studio.layers.some((l) => l.kind === 'cutout')) {
    studio.activeTool = 'move';
  } else {
    studio.activeTool = 'select';
    studio.selectShape = 'ai';
    studio.showObjectOverlay = true;
    studio.showToast('Click what you want to move, then click Magic Grab again (G)', 'info', 3200);
  }
}
