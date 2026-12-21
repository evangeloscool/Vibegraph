/**
 * Photo coordinates (0–1) to stage pixels and back, through lens correction, rotation and flips.
 * For overlays that draw handles on the photo.
 */
import { STAGE_W, STAGE_H } from '../render/canvasEngine';
import { studio } from '../studio.svelte';
import { currentViewGeometry } from './viewGeometry';

type Pt = [number, number];

export function photoSpace() {
  const rect = $derived(studio.contentRect);
  const view = $derived.by(() => {
    void studio.filters;
    void studio.transform;
    void rect;
    return currentViewGeometry();
  });

  const toStage = (u: number, v: number): Pt => {
    const x = (rect.x + u * rect.w) * STAGE_W;
    const y = (rect.y + v * rect.h) * STAGE_H;
    return view.identity ? [x, y] : view.toDisplay(x, y);
  };
  /** Off the photo, where the lens shows nothing, the point is used as it is. */
  const fromStage = ([x, y]: Pt): Pt => {
    const [sx, sy] = view.identity ? [x, y] : (view.toSource(x, y) ?? [x, y]);
    return [(sx / STAGE_W - rect.x) / rect.w, (sy / STAGE_H - rect.y) / rect.h];
  };
  const pointer = (e: MouseEvent, overlay: Element): Pt => {
    const r = overlay.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * STAGE_W, ((e.clientY - r.top) / r.height) * STAGE_H];
  };
  return {
    /** Nothing turns or bends the photo. */
    get identity() {
      return view.identity;
    },
    toStage,
    fromStage,
    /** Pointer position in stage pixels. */
    pointer,
    /** Pointer position on the photo. */
    pointerOnPhoto: (e: MouseEvent, overlay: Element) => fromStage(pointer(e, overlay)),
  };
}
