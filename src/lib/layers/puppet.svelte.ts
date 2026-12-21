/**
 * Puppet Warp: pins on a layer; drag one and the layer bends around the others, staying as rigid as
 * it can (moving least squares, rigid form: Schaefer, McPhail & Warren 2006).
 * The result is a fine mesh on the layer (LayerTransform.mesh, n = 16), with the pins kept in
 * LayerTransform.puppet so it can be reopened and changed later.
 */
import { studio, type LayerTransform, type StudioLayer } from '../studio.svelte';
import { bakeMesh, gridPts, meshMapper, type LayerMesh } from './freeTransform';

export type Pin = [number, number, number, number]; // rest x, y → now x, y (photo 0–1)
export const PUPPET_GRID = 16;

export const puppet = $state({
  active: false,
  layerId: null as string | null,
  pins: [] as Pin[],
  /** Weight falloff: higher keeps bends closer to the pin you drag. */
  alpha: 1.2,
  showMesh: true,
  selected: -1,
});

let start: LayerTransform | undefined;
let base: LayerMesh | null = null;

function layer(): StudioLayer | undefined {
  return studio.layers.find((l) => l.id === puppet.layerId);
}

export function startPuppet(): boolean {
  const l = studio.transformableLayer();
  if (!l) {
    studio.showToast('Puppet Warp bends a layer: Magic Grab an object or duplicate the photo first', 'info', 2600);
    return false;
  }
  if (l.kind === 'shape') {
    studio.showToast('Puppet Warp works on image layers, not shapes', 'info', 2000);
    return false;
  }
  const t = l.transform;
  const aspect = studio.imageDimensions.width / Math.max(1, studio.imageDimensions.height);
  const b = l.bounds ?? { x: 0, y: 0, w: 1, h: 1 };
  start = t ? (JSON.parse(JSON.stringify(t)) as LayerTransform) : undefined;
  base = t?.puppet?.base ?? t?.mesh ?? bakeMesh(t, b, aspect, 3);
  puppet.layerId = l.id;
  puppet.pins = t?.puppet?.pins.map((p) => [...p] as Pin) ?? [];
  puppet.alpha = t?.puppet?.alpha ?? 1.2;
  puppet.selected = -1;
  puppet.active = true;
  studio.activeLayerId = l.id;
  studio.activeTool = 'puppet';
  return true;
}

/** Rigid MLS: where a photo point (pixels) goes. */
function mls(pins: Pin[], W: number, H: number, alpha: number): (x: number, y: number) => [number, number] {
  const P = pins.map((p) => [p[0] * W, p[1] * H]),
    Q = pins.map((p) => [p[2] * W, p[3] * H]);
  const n = pins.length;
  if (n === 1) return (x, y) => [x + Q[0][0] - P[0][0], y + Q[0][1] - P[0][1]];
  const w = new Float64Array(n);
  return (x, y) => {
    let sw = 0,
      px = 0,
      py = 0,
      qx = 0,
      qy = 0;
    for (let i = 0; i < n; i++) {
      const d2 = (P[i][0] - x) ** 2 + (P[i][1] - y) ** 2;
      if (d2 < 1e-8) return [Q[i][0], Q[i][1]];
      w[i] = 1 / Math.pow(d2, alpha);
      sw += w[i];
      px += w[i] * P[i][0];
      py += w[i] * P[i][1];
      qx += w[i] * Q[i][0];
      qy += w[i] * Q[i][1];
    }
    px /= sw;
    py /= sw;
    qx /= sw;
    qy /= sw;
    const dx = x - px,
      dy = y - py;
    let fx = 0,
      fy = 0;
    for (let i = 0; i < n; i++) {
      const ax = P[i][0] - px,
        ay = P[i][1] - py,
        bx = Q[i][0] - qx,
        by = Q[i][1] - qy;
      const r0 = bx * ax + by * ay,
        r1 = bx * ay - by * ax;
      fx += w[i] * (r0 * dx + r1 * dy);
      fy += w[i] * (r0 * dy - r1 * dx);
    }
    const len = Math.hypot(fx, fy),
      dl = Math.hypot(dx, dy);
    if (len < 1e-12) return [x - px + qx, y - py + qy];
    return [(dl * fx) / len + qx, (dl * fy) / len + qy];
  };
}

/** Writes the bent mesh onto the layer (live while dragging). */
export function applyPuppet() {
  const l = layer();
  if (!l || !base) return;
  const moved = puppet.pins.some((p) => Math.abs(p[0] - p[2]) > 1e-6 || Math.abs(p[1] - p[3]) > 1e-6);
  if (!puppet.pins.length || !moved) {
    // nothing bent: the layer as it was before any puppet warp
    const t: LayerTransform | undefined = start ? { ...start } : undefined;
    if (t?.puppet) {
      t.mesh = { n: base.n, pts: [...base.pts] };
      delete t.puppet;
    }
    studio.updateLayer(l.id, { transform: t });
    return;
  }
  const W = studio.imageDimensions.width,
    H = studio.imageDimensions.height;
  const f = mls(puppet.pins, W, H, puppet.alpha);
  const bm = meshMapper(base);
  const pts = gridPts(PUPPET_GRID, (u, v) => {
    const [x, y] = bm(u, v);
    const [X, Y] = f(x * W, y * H);
    return [X / W, Y / H];
  });
  const t = l.transform ?? { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, flipH: false, flipV: false };
  studio.updateLayer(l.id, {
    transform: {
      ...t,
      mesh: { n: PUPPET_GRID, pts },
      puppet: {
        pins: puppet.pins.map((p) => [...p] as Pin),
        alpha: puppet.alpha,
        base: { n: base.n, pts: [...base.pts] },
      },
    },
  });
}

/** Where a point on screen (photo 0–1) is on the layer at rest, or null if it's off the layer. */
function restPoint(x: number, y: number): [number, number] | null {
  const l = layer();
  if (!l || !base) return null;
  const cur = l.transform?.mesh ? meshMapper(l.transform.mesh) : meshMapper(base);
  const W = studio.imageDimensions.width,
    H = studio.imageDimensions.height;
  // coarse search, then Gauss-Newton
  let bu = 0.5,
    bv = 0.5,
    bd = Infinity;
  const N = 40;
  for (let j = 0; j <= N; j++)
    for (let i = 0; i <= N; i++) {
      const [px, py] = cur(i / N, j / N);
      const d = ((px - x) * W) ** 2 + ((py - y) * H) ** 2;
      if (d < bd) ((bd = d), (bu = i / N), (bv = j / N));
    }
  for (let it = 0; it < 8; it++) {
    const e = 1e-3;
    const [px, py] = cur(bu, bv);
    const [ux, uy] = cur(bu + e, bv);
    const [vx, vy] = cur(bu, bv + e);
    const a = (ux - px) / e,
      b = (vx - px) / e,
      c = (uy - py) / e,
      d = (vy - py) / e;
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-12) break;
    const rx = x - px,
      ry = y - py;
    bu = Math.max(0, Math.min(1, bu + (d * rx - b * ry) / det));
    bv = Math.max(0, Math.min(1, bv + (-c * rx + a * ry) / det));
  }
  const [px, py] = cur(bu, bv);
  if (Math.hypot((px - x) * W, (py - y) * H) > 6) return null;
  return meshMapper(base)(bu, bv);
}

export function addPin(x: number, y: number): number {
  const r = restPoint(x, y);
  if (!r) return -1;
  // pin goes where you clicked (on the bent layer) and rests at the matching layer point
  puppet.pins = [...puppet.pins, [r[0], r[1], x, y]];
  return puppet.pins.length - 1;
}
export function movePin(i: number, x: number, y: number) {
  puppet.pins = puppet.pins.map((p, k) => (k === i ? [p[0], p[1], x, y] : p));
  applyPuppet();
}
export function removePin(i: number) {
  puppet.pins = puppet.pins.filter((_, k) => k !== i);
  puppet.selected = -1;
  applyPuppet();
}

export function finishPuppet() {
  if (!puppet.active) return;
  applyPuppet();
  puppet.active = false;
  studio.activeTool = 'select';
  studio.pushSnapshot('Puppet Warp');
}
export function cancelPuppet() {
  if (!puppet.active) return;
  const l = layer();
  if (l) studio.updateLayer(l.id, { transform: start });
  puppet.active = false;
  if (studio.activeTool === 'puppet') studio.activeTool = 'select';
}
