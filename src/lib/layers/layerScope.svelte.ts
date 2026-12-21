/**
 * What sliders and effects work on: the whole photo, or the one layer the user picked or grabbed.
 * A layer added by the AI or a repair becomes active too, but only a deliberate pick puts it in scope.
 */
import { canFilter } from './smartObjects';
import { studio, type StudioLayer } from '../studio.svelte';

class LayerScope {
  private picked = $state<string | null>(null);

  /** The active layer when effects can go on it, whether or not it is in scope. */
  get candidate(): StudioLayer | null {
    const l = studio.activeLayer;
    return canFilter(l) ? l! : null;
  }

  /** The layer in scope, or null for the whole photo. */
  get layer(): StudioLayer | null {
    const l = this.candidate;
    return l && l.id === this.picked ? l : null;
  }

  use(id: string | null) {
    this.picked = id;
  }
}

export const layerScope = new LayerScope();
