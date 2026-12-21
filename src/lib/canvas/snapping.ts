/**
 * Snapping for on-canvas tools: guides, the photo's edges and centre, and other layers' edges
 * and centres. Everything is in photo 0–1 coordinates; the distance that counts as "close" is
 * a few screen pixels, worked out from the current zoom.
 *
 * Tools call snapPoint (a dragged point) or snapBox (a dragged box: its edges and centre), then
 * clearSnapLines() on release. Hold Ctrl while dragging to not snap.
 */
import { STAGE_W, STAGE_H } from '../render/canvasEngine';
import { studio } from '../studio.svelte';
import { layerBox } from '../layers/layerStack';
import { currentViewGeometry } from './viewGeometry';

export interface Guide {
  id: string;
  /** 'x' = vertical line at x = pos; 'y' = horizontal line at y = pos (photo 0–1). */
  axis: 'x' | 'y';
  pos: number;
}

export interface SnapLine {
  axis: 'x' | 'y';
  pos: number;
}

/** How close (in screen px) counts as snapping. */
const SNAP_PX = 7;

function tolerance(): { tx: number; ty: number } {
  const cr = studio.contentRect;
  const z = Math.max(0.1, studio.zoom || 1);
  const canvas =
    typeof document !== 'undefined' ? document.querySelector<HTMLCanvasElement>('canvas[data-main-canvas]') : null;
  // screen px per stage px (includes the zoom transform)
  const k = canvas ? canvas.getBoundingClientRect().width / STAGE_W : z;
  return { tx: SNAP_PX / Math.max(1e-3, k * cr.w * STAGE_W), ty: SNAP_PX / Math.max(1e-3, k * cr.h * STAGE_H) };
}

/** Lines things snap to, per axis. `skipLayerIds`: the layers being dragged. */
function snapTargets(skipLayerIds: string[] = []): { x: number[]; y: number[] } {
  const x: number[] = [0, 0.5, 1];
  const y: number[] = [0, 0.5, 1];
  if (studio.showGuides) {
    for (const g of studio.guides) if (g.pos >= 0) (g.axis === 'x' ? x : y).push(g.pos);
  }
  if (studio.snapToLayers) {
    for (const l of studio.layers) {
      if (
        skipLayerIds.includes(l.id) ||
        l.visible === false ||
        l.kind === 'group' ||
        l.kind === 'fill' ||
        l.kind === 'adjust'
      )
        continue;
      const b = layerBox(l, studio.imageDimensions.width / Math.max(1, studio.imageDimensions.height));
      if (!b || (b.w >= 0.999 && b.h >= 0.999)) continue;
      x.push(b.x, b.x + b.w / 2, b.x + b.w);
      y.push(b.y, b.y + b.h / 2, b.y + b.h);
    }
  }
  return { x, y };
}

function nearest(vals: number[], targets: number[], tol: number): { d: number; at: number } | null {
  let best: { d: number; at: number } | null = null;
  for (const v of vals)
    for (const t of targets) {
      const d = t - v;
      if (Math.abs(d) <= tol && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: t };
    }
  return best;
}

/** Snaps a point. Returns the snapped point and shows the lines it snapped to. */
export function snapPoint(u: number, v: number, opts: { skip?: string[]; off?: boolean } = {}): [number, number] {
  if (!studio.snapEnabled || opts.off) {
    studio.snapLines = [];
    return [u, v];
  }
  const { tx, ty } = tolerance();
  const T = snapTargets(opts.skip);
  const sx = nearest([u], T.x, tx);
  const sy = nearest([v], T.y, ty);
  const lines: SnapLine[] = [];
  if (sx) lines.push({ axis: 'x', pos: sx.at });
  if (sy) lines.push({ axis: 'y', pos: sy.at });
  studio.snapLines = lines;
  return [u + (sx?.d ?? 0), v + (sy?.d ?? 0)];
}

/**
 * Snaps a moving box by its edges and centre. Returns how far to shift it (du, dv).
 */
export function snapBox(
  b: { x: number; y: number; w: number; h: number },
  opts: { skip?: string[]; off?: boolean } = {},
): [number, number] {
  if (!studio.snapEnabled || opts.off) {
    studio.snapLines = [];
    return [0, 0];
  }
  const { tx, ty } = tolerance();
  const T = snapTargets(opts.skip);
  const sx = nearest([b.x, b.x + b.w / 2, b.x + b.w], T.x, tx);
  const sy = nearest([b.y, b.y + b.h / 2, b.y + b.h], T.y, ty);
  const lines: SnapLine[] = [];
  if (sx) lines.push({ axis: 'x', pos: sx.at });
  if (sy) lines.push({ axis: 'y', pos: sy.at });
  studio.snapLines = lines;
  return [sx?.d ?? 0, sy?.d ?? 0];
}

export function clearSnapLines() {
  if (studio.snapLines.length) studio.snapLines = [];
}

/** Snaps a point given in stage pixels (what overlays work in), through the view geometry. */
export function snapStage(p: [number, number], off = false): [number, number] {
  if (!studio.snapEnabled || off) {
    clearSnapLines();
    return p;
  }
  const cr = studio.contentRect;
  const geo = currentViewGeometry();
  const s = geo.identity ? p : (geo.toSource(p[0], p[1]) ?? p);
  const u = (s[0] / STAGE_W - cr.x) / cr.w;
  const v = (s[1] / STAGE_H - cr.y) / cr.h;
  const [su, sv] = snapPoint(u, v);
  if (su === u && sv === v) return p;
  const x = (cr.x + su * cr.w) * STAGE_W;
  const y = (cr.y + sv * cr.h) * STAGE_H;
  return geo.identity ? [x, y] : geo.toDisplay(x, y);
}
