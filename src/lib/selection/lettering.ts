/**
 * Pale flat lettering: the model often fills the hole in an O or Q. When the area inside clearly is the
 * background showing through, this offers the same mask with those holes open.
 */
import type { EdgeTamMaskCandidate, EdgeTamPoint } from './edgeTam';

interface Guide {
  w: number;
  h: number;
  rgb: Uint8Array;
}

/** Colours at most this far apart (0-255 RGB distance) count as the same background. */
const SAME_COLOUR = 48;
/** The share of everything around the lettering that must have the hole's colour. */
const SURROUND_SHARE = 0.6;
/** The share of the mask that must be pale. The filled-in hole is part of the mask here. */
const PALE_SHARE = 0.35;
/** Largest hole, relative to the lettering's own area: a thin O is mostly hole. */
const MAX_HOLE = 2;

export function letteringAlternative(
  c: EdgeTamMaskCandidate,
  clicks: EdgeTamPoint[],
  g: Guide | null,
): EdgeTamMaskCandidate | null {
  const { width: w, height: h, alpha } = c;
  if (!g || w < 12 || h < 12 || w * h > 450000) return null;
  const ox = Math.round(c.nx * g.w),
    oy = Math.round(c.ny * g.h);
  const offset = (i: number) => 3 * ((oy + Math.floor(i / w)) * g.w + ox + (i % w));
  const spread = (k: number) =>
    Math.max(g.rgb[k], g.rgb[k + 1], g.rgb[k + 2]) - Math.min(g.rgb[k], g.rgb[k + 1], g.rgb[k + 2]);
  let solid = 0,
    neutral = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] < 220) continue;
    solid++;
    const k = offset(i);
    if (spread(k) < 32 && Math.min(g.rgb[k], g.rgb[k + 1], g.rgb[k + 2]) > 150) neutral++;
  }
  if (solid < 60 || neutral < solid * PALE_SHARE) return null;

  // What is around the lettering, on every side: a logo that matches one thing beside a white mug is no hole
  const around: number[] = [];
  const pad = Math.max(4, Math.round(Math.min(w, h) * 0.2));
  const step = Math.max(1, Math.floor(Math.min(w, h) / 60));
  for (let y = Math.max(0, oy - pad); y < Math.min(g.h, oy + h + pad); y += step)
    for (let x = Math.max(0, ox - pad); x < Math.min(g.w, ox + w + pad); x += step) {
      const inX = x - ox,
        inY = y - oy;
      const inside = inX >= 0 && inY >= 0 && inX < w && inY < h;
      if (!inside || alpha[inY * w + inX] < 12) around.push(3 * (y * g.w + x));
    }
  const isBackground = (r: number, gr: number, b: number) => {
    let same = 0;
    for (const k of around) if (Math.hypot(g.rgb[k] - r, g.rgb[k + 1] - gr, g.rgb[k + 2] - b) <= SAME_COLOUR) same++;
    return around.length > 0 && same >= around.length * SURROUND_SHARE;
  };

  const protectedPixels = new Set(
    clicks.filter((p) => p.label === 1).map((p) => (Math.floor(p.y * g.h) - oy) * w + Math.floor(p.x * g.w) - ox),
  );
  const seen = new Uint8Array(alpha.length),
    queue = new Int32Array(alpha.length);
  const out = alpha.slice();
  let removed = 0;
  const coloured = (i: number) => alpha[i] >= 128 && spread(offset(i)) > 56;
  for (let i = 0; i < alpha.length; i++) {
    if (seen[i] || !coloured(i)) continue;
    let tail = 1,
      enclosed = true,
      r = 0,
      gr = 0,
      b = 0;
    queue[0] = i;
    seen[i] = 1;
    for (let head = 0; head < tail; head++) {
      const j = queue[head];
      const k = offset(j);
      r += g.rgb[k];
      gr += g.rgb[k + 1];
      b += g.rgb[k + 2];
      if (protectedPixels.has(j) || j < w || j >= alpha.length - w || j % w === 0 || j % w === w - 1) {
        enclosed = false;
        continue;
      }
      for (const next of [j - 1, j + 1, j - w, j + w]) {
        if (alpha[next] < 128) enclosed = false;
        if (!seen[next] && coloured(next)) {
          seen[next] = 1;
          queue[tail++] = next;
        }
      }
    }
    if (!enclosed || tail < 12 || tail > solid * MAX_HOLE || !isBackground(r / tail, gr / tail, b / tail)) continue;
    for (let j = 0; j < tail; j++) out[queue[j]] = 0;
    removed += tail;
  }
  return removed ? { ...c, alpha: out, pixelCount: Math.max(1, c.pixelCount - removed) } : null;
}
