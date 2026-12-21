/**
 * From "how near is each part" to a closed shape: a front that follows the depth and a back as far
 * behind it as each part is wide, meeting at the outline. Pure maths.
 */
export interface Relief {
  w: number;
  h: number;
  /** Two bytes per point, row by row: depth (255 = nearest) and thickness (255 = the thickest part). */
  data: string;
  /** Thickness 255 in shares of the object's mean size. */
  thick: number;
}

const at = (a: ArrayLike<number>, w: number, h: number, u: number, v: number) => {
  const x = Math.max(0, Math.min(w - 1, u * w - 0.5)),
    y = Math.max(0, Math.min(h - 1, v * h - 0.5));
  const x0 = Math.floor(x),
    y0 = Math.floor(y),
    x1 = Math.min(w - 1, x0 + 1),
    y1 = Math.min(h - 1, y0 + 1);
  const p = x - x0,
    q = y - y0;
  return (
    (a[y0 * w + x0] * (1 - p) + a[y0 * w + x1] * p) * (1 - q) + (a[y1 * w + x0] * (1 - p) + a[y1 * w + x1] * p) * q
  );
};

/** Distance of every inside point to the outside, in points (two-pass chamfer). */
export function inner(on: Uint8Array, w: number, h: number): Float32Array {
  const d = new Float32Array(w * h);
  const get = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (on[y * w + x])
        d[y * w + x] = Math.min(
          get(x - 1, y) + 1,
          get(x, y - 1) + 1,
          get(x - 1, y - 1) + 1.414,
          get(x + 1, y - 1) + 1.414,
        );
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--)
      if (on[y * w + x])
        d[y * w + x] = Math.min(
          d[y * w + x],
          get(x + 1, y) + 1,
          get(x, y + 1) + 1,
          get(x + 1, y + 1) + 1.414,
          get(x - 1, y + 1) + 1.414,
        );
  return d;
}

/** Spreads the trusted points' values over the rest, nearest first. */
function spread(v: Float32Array, known: Uint8Array, w: number, h: number) {
  let edge: number[] = [];
  for (let i = 0; i < known.length; i++) if (known[i]) edge.push(i);
  while (edge.length) {
    const sum = new Map<number, [number, number]>();
    for (const i of edge) {
      const x = i % w,
        y = (i - x) / w;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const X = x + dx,
          Y = y + dy,
          j = Y * w + X;
        if (X < 0 || Y < 0 || X >= w || Y >= h || known[j]) continue;
        const s = sum.get(j) ?? [0, 0];
        s[0] += v[i];
        s[1]++;
        sum.set(j, s);
      }
    }
    edge = [...sum.keys()];
    for (const [j, [s, n]] of sum) {
      v[j] = s / n;
      known[j] = 1;
    }
  }
}

function soften(a: Float32Array, w: number, h: number, passes: number) {
  for (let p = 0; p < passes; p++) {
    const b = a.slice();
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const l = b[y * w + Math.max(0, x - 1)],
          r = b[y * w + Math.min(w - 1, x + 1)];
        const t = b[Math.max(0, y - 1) * w + x],
          d = b[Math.min(h - 1, y + 1) * w + x];
        a[y * w + x] = (b[y * w + x] * 4 + l + r + t + d) / 8;
      }
  }
}

/** `depth` (bigger = nearer) and `alpha` (0–255) cover the same area: the object's box, `aspect` = width / height. */
export function buildRelief(
  depth: { depth: ArrayLike<number>; w: number; h: number },
  alpha: { a: ArrayLike<number>; w: number; h: number },
  aspect: number,
): Relief | null {
  const SIDE = 176;
  const w = Math.max(8, Math.round(aspect >= 1 ? SIDE : SIDE * aspect)),
    h = Math.max(8, Math.round(aspect >= 1 ? SIDE / aspect : SIDE));
  const n = w * h,
    on = new Uint8Array(n),
    z = new Float32Array(n);
  let count = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w,
        v = (y + 0.5) / h,
        i = y * w + x;
      z[i] = at(depth.depth, depth.w, depth.h, u, v);
      if (at(alpha.a, alpha.w, alpha.h, u, v) >= 110) {
        on[i] = 1;
        count++;
      }
    }
  if (count < 24) return null;
  const dist = inner(on, w, h);

  // Next to the outline the model mixes in the background: take the depth from a little further inside
  const trusted = new Uint8Array(n);
  let safe = 0;
  for (let i = 0; i < n; i++)
    if (dist[i] > 3.2) {
      trusted[i] = 1;
      safe++;
    }
  if (safe < count * 0.1) for (let i = 0; i < n; i++) trusted[i] = on[i];
  spread(z, trusted, w, h);
  soften(z, w, h, 2);

  const inside = Array.from(z.filter((_, i) => on[i])).sort((a, b) => a - b);
  const lo = inside[Math.floor(inside.length * 0.02)],
    hi = inside[Math.floor(inside.length * 0.98)];
  const span = Math.max(1e-6, hi - lo);

  // Round cross-section: a part is about as thick as it is wide, up to a limit for big flat areas
  const cap = 0.17 * Math.min(w, h);
  const t = dist.map((d) => Math.min(d, cap * 1.5)).map((d) => Math.min(cap, d) * 0.85);
  soften(t, w, h, 4);
  for (let i = 0; i < n; i++) t[i] *= Math.min(1, dist[i] / 2);
  let most = 1e-6;
  for (const v of t) most = Math.max(most, v);

  const bytes = new Uint8Array(n * 2);
  for (let i = 0; i < n; i++) {
    bytes[i * 2] = Math.round(Math.max(0, Math.min(1, (z[i] - lo) / span)) * 255);
    bytes[i * 2 + 1] = Math.round((t[i] / most) * 255);
  }
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return { w, h, data: btoa(text), thick: most / Math.sqrt(w * h) };
}

export function readRelief(r: Relief): Uint8Array {
  const s = atob(r.data);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
