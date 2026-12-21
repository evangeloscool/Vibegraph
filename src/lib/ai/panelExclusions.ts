import type { ContentMask } from '../selection/classicSelect';

type Point = { x: number; y: number };

// A model can satisfy a point with a pinhole. Check the surrounding material
// on two rings as well. A click just outside a real seam may straddle it.
export function coveredRegion(pt: Point, dx: number, dy: number, inside: (p: Point) => boolean) {
  let count = 0;
  for (const r of [0.5, 1]) {
    for (let k = 0; k < 12; k++) {
      const t = (k * Math.PI) / 6;
      if (inside({ x: pt.x + r * dx * Math.cos(t), y: pt.y + r * dy * Math.sin(t) })) count++;
    }
  }
  return inside(pt) || count >= 15;
}

// A material exclusion is allowed to subtract from the selected panel only.
// Grow from negative clicks in the original photograph, never the recolored image.
export function excludeMaterials(
  mask: ContentMask,
  rgba: Uint8ClampedArray,
  positive: Point[],
  negative: Point[],
  radius: number,
): ContentMask | null {
  const { w, h, a } = mask;
  const index = (p: Point) =>
    Math.min(h - 1, Math.max(0, Math.floor(p.y * h))) * w + Math.min(w - 1, Math.max(0, Math.floor(p.x * w)));
  const includes = positive.map(index);
  const out = a.slice();
  const inside = (p: Point) => p.x >= 0 && p.y >= 0 && p.x < 1 && p.y < 1 && out[index(p)] >= 128;
  const covered = (p: Point) => coveredRegion(p, radius / w, radius / h, inside);
  if (!negative.some(covered)) return mask;
  const difference = (i: number, j: number) =>
    Math.max(
      Math.abs(rgba[4 * i] - rgba[4 * j]),
      Math.abs(rgba[4 * i + 1] - rgba[4 * j + 1]),
      Math.abs(rgba[4 * i + 2] - rgba[4 * j + 2]),
    );
  const paintDistance = (i: number) => {
    let d = 255;
    for (const j of includes) d = Math.min(d, difference(i, j));
    return d;
  };
  const seen = new Uint8Array(a.length);
  const queue = new Int32Array(a.length);
  let total = 0,
    removed = 0;
  for (const alpha of a) total += alpha;
  for (const pt of negative) {
    if (!covered(pt)) continue;
    const seed = index(pt),
      separation = paintDistance(seed);
    // White-on-white seams need a different EdgeTAM candidate, not a flood fill.
    if (separation < 32 || rgba[4 * seed + 3] < 32) return null;
    const sx = seed % w,
      sy = Math.floor(seed / w);
    seen.fill(0);
    let tail = 1,
      changed = 0;
    queue[0] = seed;
    seen[seed] = 1;
    const visit = (i: number) => {
      if (seen[i]) return;
      seen[i] = 1;
      if (rgba[4 * i + 3] < 32) return;
      // Bridge small existing click holes, but never cross open background.
      if (!a[i] && (Math.abs((i % w) - sx) > radius || Math.abs(Math.floor(i / w) - sy) > radius)) return;
      const d = paintDistance(i);
      if (d < Math.max(16, separation * 0.28) || difference(i, seed) > d * 1.35) return;
      queue[tail++] = i;
    };
    for (let head = 0; head < tail; head++) {
      const i = queue[head];
      if (out[i]) {
        removed += out[i];
        changed++;
        out[i] = 0;
      }
      if (i % w) visit(i - 1);
      if (i % w < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < a.length - w) visit(i + w);
    }
    if (changed < 4 || removed > total * 0.7) return null;
  }
  if (negative.some(covered) || includes.some((i) => a[i] >= 128 && out[i] < 128)) return null;
  return { w, h, a: out };
}
