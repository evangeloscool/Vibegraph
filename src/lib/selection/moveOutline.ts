import type { NormBox, SceneObject } from './sceneObjects';
import type { SubPath } from '../layers/shapes';

/** Translate a vector selection without resampling the mask or touching layer pixels. */
export function moveOutline(o: SceneObject, paths: SubPath[], cr: NormBox, dx: number, dy: number) {
  const b = o.baseBox ?? o.box;
  if (!(cr.w > 0 && cr.h > 0) || o.maskInverted || o.edge || o.gradient || o.panelSelection) return null;
  const x = Math.max(cr.x - b.x, Math.min(cr.x + cr.w - b.x - b.w, dx * cr.w));
  const y = Math.max(cr.y - b.y, Math.min(cr.y + cr.h - b.y - b.h, dy * cr.h));
  if (!Number.isFinite(x + y) || Math.abs(x) + Math.abs(y) < 1e-9) return null;
  const shift = (r: NormBox) => ({ ...r, x: r.x + x, y: r.y + y });
  const u = x / cr.w,
    v = y / cr.h;
  return {
    ...o,
    box: shift(o.box),
    baseBox: shift(b),
    excludeBox: o.excludeBox && shift(o.excludeBox),
    samPoints: undefined,
    samBox: undefined,
    samCandidates: undefined,
    samCandidateIndex: undefined,
    penPaths: paths.map((p) => ({
      ...p,
      nodes: p.nodes.map((n) => ({
        ...n,
        x: n.x + u,
        y: n.y + v,
        ...(n.ix != null ? { ix: n.ix + u, iy: n.iy! + v } : {}),
        ...(n.ox != null ? { ox: n.ox + u, oy: n.oy! + v } : {}),
      })),
    })),
  };
}
