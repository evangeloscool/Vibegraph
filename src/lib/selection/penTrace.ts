/**
 * The precise pen. Rough points placed around something become an outline that sits on its real edge:
 *  1. `snapOutline` searches a band around the rough outline for the strongest continuous edge
 *     (dynamic programming, so one noisy pixel can't pull it away) and reports where it found none.
 *  2. `fitPath` turns the outline into as few pen points as it takes, with corners kept sharp and
 *     curves drawn as cubic Béziers (Schneider's fit).
 * Pure maths on pixels: no DOM, no app state.
 */
import type { PathNode, SubPath } from '../layers/shapes';

export type Px = [number, number];
/** A rough point, photo 0–1. `corner` forces (true) or forbids (false) a sharp bend. */
interface PenPoint {
  x: number;
  y: number;
  corner?: boolean;
}
export interface Pixels {
  data: Uint8ClampedArray;
  w: number;
  h: number;
  /** The photo has see-through parts: their border counts as an edge too. */
  alpha?: boolean;
}
export interface WeakSpan {
  /** Middle of the stretch, photo 0–1. */
  x: number;
  y: number;
  /** Share of the outline (0–1). */
  length: number;
}
interface TraceResult {
  path: SubPath;
  /** Share of the outline that lies on a visible edge (0–1). */
  support: number;
  /** Stretches with no visible edge, longest first. */
  weak: WeakSpan[];
}

const dist = (a: Px, b: Px) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// ---------------------------------------------------------------------------
// Rough points → a dense outline split at its corners
// ---------------------------------------------------------------------------

/** True where the outline should bend sharply. */
export function findCorners(points: PenPoint[], w: number, h: number): boolean[] {
  const n = points.length;
  return points.map((p, i) => {
    if (p.corner !== undefined) return p.corner;
    const a = points[(i - 1 + n) % n],
      b = points[(i + 1) % n];
    const ux = (p.x - a.x) * w,
      uy = (p.y - a.y) * h,
      vx = (b.x - p.x) * w,
      vy = (b.y - p.y) * h;
    const turn = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
    return n <= 4 || turn > 0.87; // 50°
  });
}

/** Points every `step` px along the rough outline: straight between corners, curved through the rest. */
function spline(pts: Px[], corner: boolean[], step: number): Px[][] {
  const n = pts.length;
  const at = (i: number) => pts[((i % n) + n) % n];
  const isCorner = (i: number) => corner[((i % n) + n) % n];
  const first = corner.findIndex(Boolean);
  const start = Math.max(0, first);
  const sides: Px[][] = [];
  let side: Px[] = [at(start)];
  for (let k = 0; k < n; k++) {
    const i = start + k;
    const p1 = at(i),
      p2 = at(i + 1);
    const len = dist(p1, p2);
    const steps = Math.max(1, Math.round(len / step));
    const p0 = isCorner(i) ? p1 : at(i - 1);
    const p3 = isCorner(i + 1) ? p2 : at(i + 2);
    // Catmull-Rom with tangents limited to this segment, so uneven spacing never loops
    const tangent = (a: Px, b: Px, own: boolean): Px => {
      if (own) return [p2[0] - p1[0], p2[1] - p1[1]];
      const l = dist(a, b) || 1;
      return [((b[0] - a[0]) / l) * len, ((b[1] - a[1]) / l) * len];
    };
    const t1 = tangent(p0, p2, isCorner(i)),
      t2 = tangent(p1, p3, isCorner(i + 1));
    const straight = isCorner(i) && isCorner(i + 1);
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      if (straight) side.push([p1[0] + (p2[0] - p1[0]) * t, p1[1] + (p2[1] - p1[1]) * t]);
      else {
        const t2_ = t * t,
          t3 = t2_ * t;
        const a = 2 * t3 - 3 * t2_ + 1,
          b = t3 - 2 * t2_ + t,
          c = -2 * t3 + 3 * t2_,
          d = t3 - t2_;
        side.push([a * p1[0] + b * t1[0] + c * p2[0] + d * t2[0], a * p1[1] + b * t1[1] + c * p2[1] + d * t2[1]]);
      }
    }
    if (isCorner(i + 1)) {
      sides.push(side);
      side = [at(i + 1)];
    }
  }
  if (first < 0) sides.push(side);
  return sides.filter((s) => s.length > 1);
}

// ---------------------------------------------------------------------------
// Pulling the outline onto the edge
// ---------------------------------------------------------------------------

/**
 * Colour difference (0–255) across the outline, for every sample and every sideways offset:
 * the mean of 3 px inside against 3 px outside, averaged over neighbouring samples so that
 * noise cancels out while a real edge, which runs along the outline, adds up.
 */
function contrasts(img: Pixels, line: Px[], nm: Px[], radius: number, along: number, closed: boolean): Float32Array {
  const n = line.length,
    K = radius * 2 + 1,
    C = img.alpha ? 4 : 3;
  const raw = new Float32Array(n * K * C);
  const strip = new Float32Array(K + 6);
  for (let i = 0; i < n; i++) {
    const [x, y] = line[i],
      [nx, ny] = nm[i];
    for (let c = 0; c < C; c++) {
      for (let s = 0; s < strip.length; s++)
        strip[s] = sample(img, x + nx * (s - radius - 3), y + ny * (s - radius - 3), c);
      for (let k = 0; k < K; k++) {
        const m = k + 3;
        raw[(i * K + k) * C + c] =
          (strip[m + 1] + strip[m + 2] + strip[m + 3] - strip[m - 1] - strip[m - 2] - strip[m - 3]) / 3;
      }
    }
  }
  const out = new Float32Array(n * K);
  for (let k = 0; k < K; k++)
    for (let c = 0; c < C; c++)
      for (let i = 0; i < n; i++) {
        let sum = 0,
          count = 0;
        for (let d = -along; d <= along; d++) {
          const j = closed ? (i + d + n) % n : i + d;
          if (j < 0 || j >= n) continue;
          sum += raw[(j * K + k) * C + c];
          count++;
        }
        out[i * K + k] = Math.max(out[i * K + k], Math.abs(sum) / count);
      }
  return out;
}

/** See-through pixels still hold a colour nobody sees: fade them out, and compare transparency as well. */
function visible(img: Pixels): Pixels {
  if (img.alpha !== undefined) return img;
  const { data, w, h } = img;
  let solid = true;
  for (let i = 3; i < data.length && solid; i += 4) solid = data[i] === 255;
  if (solid) return { ...img, alpha: false };
  const out = new Uint8ClampedArray(data);
  for (let i = 0; i < out.length; i += 4) for (let c = 0; c < 3; c++) out[i + c] = (out[i + c] * out[i + 3]) / 255;
  return { data: out, w, h, alpha: true };
}

function sample({ data, w, h }: Pixels, x: number, y: number, c: number): number {
  // pixel centres are at .5
  const fx = clamp(x - 0.5, 0, w - 1),
    fy = clamp(y - 0.5, 0, h - 1);
  const x0 = Math.floor(fx),
    y0 = Math.floor(fy);
  const x1 = Math.min(w - 1, x0 + 1),
    y1 = Math.min(h - 1, y0 + 1);
  const u = fx - x0,
    v = fy - y0;
  const a = data[(y0 * w + x0) * 4 + c],
    b = data[(y0 * w + x1) * 4 + c];
  const d = data[(y1 * w + x0) * 4 + c],
    e = data[(y1 * w + x1) * 4 + c];
  return (a * (1 - u) + b * u) * (1 - v) + (d * (1 - u) + e * u) * v;
}

function normals(line: Px[], closed: boolean): Px[] {
  const n = line.length;
  return line.map((_, i) => {
    // averaged over a few samples, so the band doesn't fan out at small wiggles
    const a = closed ? line[(i - 3 + n) % n] : line[Math.max(0, i - 3)];
    const b = closed ? line[(i + 3) % n] : line[Math.min(n - 1, i + 3)];
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      l = Math.hypot(dx, dy) || 1;
    return [-dy / l, dx / l];
  });
}

/** Moves every sample sideways by up to `radius` px onto the best continuous edge. */
function snapSide(
  line: Px[],
  closed: boolean,
  img: Pixels,
  radius: number,
  prior: Uint8Array | null,
  inward: number,
): Px[] {
  const n = line.length;
  if (n < 4) return line;
  const nm = normals(line, closed);
  const K = radius * 2 + 1;
  const { w, h } = img;
  const edge = (p: Px) => p[0] < 2 || p[1] < 2 || p[0] > w - 2 || p[1] > h - 2;
  const cost = new Float32Array(n * K);
  const strength = contrasts(img, line, nm, radius, 3, closed);
  const inMask = (x: number, y: number) =>
    prior![clamp(Math.floor(y), 0, h - 1) * w + clamp(Math.floor(x), 0, w - 1)] >= 128 ? 1 : 0;
  for (let i = 0; i < n; i++) {
    const [x, y] = line[i],
      [nx, ny] = nm[i];
    const framed = edge(line[i]); // along the photo's own border there is nothing to find
    for (let k = 0; k < K; k++) {
      const o = k - radius;
      const d = strength[i * K + k];
      let gain = d / (d + 24);
      if (prior) {
        // a second opinion on which of several parallel edges is the object's own
        const s = inward * 3;
        gain +=
          0.45 * Math.max(0, inMask(x + nx * (o + s), y + ny * (o + s)) - inMask(x + nx * (o - s), y + ny * (o - s)));
      }
      cost[i * K + k] = framed ? (o ? 4 : 0) : -gain + 0.22 * (o / radius) ** 2;
    }
  }
  const bend = [0, 0.07, 0.24];
  const run = (startK: number | null): Int16Array => {
    const total = new Float32Array(n * K).fill(Infinity);
    const from = new Int8Array(n * K);
    for (let k = 0; k < K; k++) if (startK === null || Math.abs(k - startK) <= 1) total[k] = cost[k];
    for (let i = 1; i < n; i++)
      for (let k = 0; k < K; k++) {
        let best = Infinity,
          pick = 0;
        for (let d = -2; d <= 2; d++) {
          const q = k + d;
          if (q < 0 || q >= K) continue;
          const v = total[(i - 1) * K + q] + bend[Math.abs(d)];
          if (v < best) {
            best = v;
            pick = d;
          }
        }
        total[i * K + k] = best + cost[i * K + k];
        from[i * K + k] = pick;
      }
    let k = 0,
      best = Infinity;
    for (let q = 0; q < K; q++) {
      if (startK !== null && Math.abs(q - startK) > 1) continue;
      if (total[(n - 1) * K + q] < best) {
        best = total[(n - 1) * K + q];
        k = q;
      }
    }
    const out = new Int16Array(n);
    for (let i = n - 1; i >= 0; i--) {
      out[i] = k - radius;
      k += from[i * K + k];
    }
    return out;
  };
  let shift = run(null);
  if (closed) {
    // the loop has to meet itself: take the offset it settles on halfway round, where the open ends have no say
    const half = n >> 1;
    const turned = [...line.slice(half), ...line.slice(0, half)];
    const turnedCost = new Float32Array(n * K);
    turnedCost.set(cost.subarray(half * K));
    turnedCost.set(cost.subarray(0, half * K), (n - half) * K);
    cost.set(turnedCost);
    const s = run(shift[half] + radius);
    shift = new Int16Array(n);
    for (let i = 0; i < turned.length; i++) shift[(i + half) % n] = s[i];
  }
  // whole-pixel offsets → smooth sub-pixel ones
  let off = Float32Array.from(shift);
  for (let pass = 0; pass < 10; pass++) {
    const next = off.slice();
    for (let i = 0; i < n; i++) {
      const a = closed ? off[(i - 1 + n) % n] : off[Math.max(0, i - 1)];
      const b = closed ? off[(i + 1) % n] : off[Math.min(n - 1, i + 1)];
      next[i] = (a + off[i] * 2 + b) / 4;
    }
    off = next;
  }
  return line.map(([x, y], i) => [x + nm[i][0] * off[i], y + nm[i][1] * off[i]]);
}

/** Best straight line through points: a point on it and its direction. */
function lineThrough(pts: Px[]): { p: Px; d: Px } {
  let mx = 0,
    my = 0;
  for (const [x, y] of pts) {
    mx += x;
    my += y;
  }
  mx /= pts.length;
  my /= pts.length;
  let xx = 0,
    xy = 0,
    yy = 0;
  for (const [x, y] of pts) {
    xx += (x - mx) ** 2;
    xy += (x - mx) * (y - my);
    yy += (y - my) ** 2;
  }
  const a = 0.5 * Math.atan2(2 * xy, xx - yy);
  return { p: [mx, my], d: [Math.cos(a), Math.sin(a)] };
}

/**
 * Near a corner the two sides' search bands overlap, so samples there are unreliable.
 * They are dropped and the corner is put where the two clean sides meet.
 */
function rejoin(sides: Px[][], snapped: Px[][], radius: number, margin: number, step: number): Px[][] {
  const n = sides.length;
  const cut = snapped.map((s) => Math.min(Math.round((radius * 1.1 + margin) / step), Math.floor((s.length - 2) / 4)));
  const trimmed = snapped.map((s, i) => s.slice(cut[i], s.length - cut[i]));
  const reach = Math.max(4, Math.round(14 / step));
  const corners = sides.map((side, i) => {
    // the corner at the start of side i, shared with the end of the side before it
    const before = trimmed[(i - 1 + n) % n],
      after = trimmed[i];
    const rough = side[0];
    if (before.length < 2 || after.length < 2) return rough;
    const l1 = lineThrough(before.slice(-reach)),
      l2 = lineThrough(after.slice(0, reach));
    const det = l1.d[0] * l2.d[1] - l1.d[1] * l2.d[0];
    const mid: Px = [(before.at(-1)![0] + after[0][0]) / 2, (before.at(-1)![1] + after[0][1]) / 2];
    if (Math.abs(det) < 0.17) return dist(mid, rough) < radius * 2 + margin ? mid : rough;
    const t = ((l2.p[0] - l1.p[0]) * l2.d[1] - (l2.p[1] - l1.p[1]) * l2.d[0]) / det;
    const hit: Px = [l1.p[0] + l1.d[0] * t, l1.p[1] + l1.d[1] * t];
    return dist(hit, rough) <= radius * 2.2 + margin ? hit : rough;
  });
  return trimmed.map((s, i) => [corners[i], ...s, corners[(i + 1) % n]]);
}

const area = (pts: Px[]) => {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i],
      q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
};

/** How far the search may reach: model points miss by about 1.5% of the photo, but never jump across thin things. */
function bandFor(pts: Px[], w: number, h: number): number {
  const xs = pts.map((p) => p[0]),
    ys = pts.map((p) => p[1]);
  const thin = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const mean =
    (2 * Math.abs(area(pts))) /
    Math.max(
      1,
      pts.reduce((s, p, i) => s + dist(p, pts[(i + 1) % pts.length]), 0),
    );
  return Math.round(clamp(Math.min(0.018 * Math.max(w, h), thin * 0.16, mean * 0.45), 3, 36));
}

/**
 * Rough points around something → a pen path on its edge.
 * `prior` is another mask of the same thing (0–255 per pixel), used to choose between parallel edges.
 */
export function traceOutline(
  points: PenPoint[],
  photo: Pixels,
  opts: { prior?: Uint8Array | null; radius?: number } = {},
): TraceResult | null {
  const img = visible(photo);
  const { w, h } = img;
  const clean = points.filter((p, i) => {
    const q = points[(i + 1) % points.length];
    return Math.hypot((p.x - q.x) * w, (p.y - q.y) * h) >= 1.5;
  });
  if (clean.length < 3) return null;
  const pts = clean.map((p): Px => [clamp(p.x, 0, 1) * w, clamp(p.y, 0, 1) * h]);
  const turn = area(pts);
  if (Math.abs(turn) < 12) return null;
  // normals point right of travel: inside for a clockwise outline (y is down)
  const inward = turn > 0 ? 1 : -1;
  const corner = findCorners(clean, w, h);
  let closed = !corner.some(Boolean);
  const tolerance = Math.max(0.6, Math.max(w, h) / 1700);
  const pull = (lines: Px[][], radius: number, margin: number): Px[][] => {
    const snapped = lines.map((s) =>
      snapSide(closed ? s.slice(0, -1) : s, closed, img, radius, opts.prior ?? null, inward),
    );
    return closed ? [[...snapped[0], snapped[0][0]]] : rejoin(lines, snapped, radius, margin, 2);
  };
  const sound = (lines: Px[][]) => {
    const all = lines.flat();
    return (
      all.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])) && Math.abs(area(all)) >= Math.abs(turn) * 0.4
    );
  };
  let sides = spline(pts, corner, 2);
  const coarse = pull(sides, opts.radius ?? bandFor(pts, w, h), 0);
  if (sound(coarse)) {
    sides = coarse;
    // Now that the line follows the real edge, its true corners show: the rough points only hinted at them
    const loop = coarse.flatMap((s) => s.slice(0, -1));
    const reach = clamp(Math.round(Math.max(w, h) / 150), 4, 9);
    const near = (c: number, want: boolean) =>
      clean.some((p, i) => p.corner === want && dist(pts[i], loop[c]) < reach * 4);
    const bends = loop.length > reach * 6 ? sharpBends(loop, reach, 0.42).filter((c) => !near(c, false)) : [];
    if (bends.length) {
      closed = false;
      const turned = [...loop.slice(bends[0]), ...loop.slice(0, bends[0] + 1)];
      const cuts = [...bends.map((c) => c - bends[0]), turned.length - 1];
      sides = cuts.slice(1).map((end, i) => turned.slice(cuts[i], end + 1));
    } else if (!closed && !clean.some((p) => p.corner)) {
      closed = true;
      sides = [[...loop, loop[0]]];
    }
    // the fine search starts from a smooth fit, whose normals are right
    const fine = pull(resample(fitSides(sides, closed, tolerance * 1.5), closed, 2), 4, reach * 1.2);
    if (sound(fine)) sides = fine;
  }
  const path = fitSides(sides, closed, tolerance);
  return { path: toPhoto(path, w, h), ...edgeSupport(path, img) };
}

/** How much of a path lies on a visible edge, and where it doesn't. */
export function pathSupport(path: SubPath, img: Pixels): Pick<TraceResult, 'support' | 'weak'> {
  return edgeSupport(toPixels(path, img.w, img.h), visible(img));
}

function edgeSupport(path: SubPath, img: Pixels): Pick<TraceResult, 'support' | 'weak'> {
  const { w, h } = img;
  const line = resample(path, true, 3).flat();
  const n = line.length;
  if (n < 8) return { support: 1, weak: [] };
  const nm = normals(line, true);
  const strength = contrasts(img, line, nm, 1, 4, true);
  const ok = line.map(([x, y], i) => {
    if (x < 3 || y < 3 || x > w - 3 || y > h - 3) return true;
    return Math.max(strength[i * 3], strength[i * 3 + 1], strength[i * 3 + 2]) >= 10;
  });
  const weak: WeakSpan[] = [];
  let begin = ok.indexOf(true);
  if (begin < 0) return { support: 0, weak: [{ x: line[0][0] / w, y: line[0][1] / h, length: 1 }] };
  let run = 0;
  for (let k = 1; k <= n; k++) {
    const i = (begin + k) % n;
    if (!ok[i]) run++;
    else {
      if (run / n >= 0.025) {
        const m = line[(begin + k - Math.ceil(run / 2) + n) % n];
        weak.push({ x: +(m[0] / w).toFixed(3), y: +(m[1] / h).toFixed(3), length: +(run / n).toFixed(2) });
      }
      run = 0;
    }
  }
  return { support: ok.filter(Boolean).length / n, weak: weak.sort((a, b) => b.length - a.length).slice(0, 5) };
}

// ---------------------------------------------------------------------------
// A dense outline → as few Bézier points as it takes
// ---------------------------------------------------------------------------

type Cubic = [Px, Px, Px, Px];
const sub = (a: Px, b: Px): Px => [a[0] - b[0], a[1] - b[1]];
const unit = (a: Px): Px => {
  const l = Math.hypot(a[0], a[1]) || 1;
  return [a[0] / l, a[1] / l];
};
const bez = (c: Cubic, t: number): Px => {
  const s = 1 - t,
    a = s * s * s,
    b = 3 * s * s * t,
    d = 3 * s * t * t,
    e = t * t * t;
  return [a * c[0][0] + b * c[1][0] + d * c[2][0] + e * c[3][0], a * c[0][1] + b * c[1][1] + d * c[2][1] + e * c[3][1]];
};

/** Direction of the curve at index i, looking a few points ahead so one noisy point doesn't decide. */
function heading(pts: Px[], i: number, dir: 1 | -1): Px {
  const j = clamp(i + dir * Math.min(5, Math.max(1, Math.floor(pts.length / 3))), 0, pts.length - 1);
  return unit(sub(pts[j], pts[i]));
}

function fitOne(pts: Px[], u: number[], t1: Px, t2: Px): Cubic {
  const a = pts[0],
    b = pts.at(-1)!;
  let c00 = 0,
    c01 = 0,
    c11 = 0,
    x0 = 0,
    x1 = 0;
  for (let i = 0; i < pts.length; i++) {
    const t = u[i],
      s = 1 - t;
    const b0 = s * s * s,
      b1 = 3 * s * s * t,
      b2 = 3 * s * t * t,
      b3 = t * t * t;
    const A1: Px = [t1[0] * b1, t1[1] * b1],
      A2: Px = [t2[0] * b2, t2[1] * b2];
    c00 += A1[0] * A1[0] + A1[1] * A1[1];
    c01 += A1[0] * A2[0] + A1[1] * A2[1];
    c11 += A2[0] * A2[0] + A2[1] * A2[1];
    const rx = pts[i][0] - (a[0] * (b0 + b1) + b[0] * (b2 + b3)),
      ry = pts[i][1] - (a[1] * (b0 + b1) + b[1] * (b2 + b3));
    x0 += A1[0] * rx + A1[1] * ry;
    x1 += A2[0] * rx + A2[1] * ry;
  }
  const det = c00 * c11 - c01 * c01;
  const chord = dist(a, b);
  let l = det ? (x0 * c11 - x1 * c01) / det : 0,
    r = det ? (c00 * x1 - c01 * x0) / det : 0;
  if (!(l > chord * 0.02) || !(r > chord * 0.02) || l > chord * 2.5 || r > chord * 2.5) l = r = chord / 3;
  return [a, [a[0] + t1[0] * l, a[1] + t1[1] * l], [b[0] + t2[0] * r, b[1] + t2[1] * r], b];
}

function fitCurve(pts: Px[], t1: Px, t2: Px, tol: number, depth = 0): Cubic[] {
  const a = pts[0],
    b = pts.at(-1)!;
  if (pts.length <= 2) {
    const l = dist(a, b) / 3;
    return [[a, [a[0] + t1[0] * l, a[1] + t1[1] * l], [b[0] + t2[0] * l, b[1] + t2[1] * l], b]];
  }
  const u = [0];
  for (let i = 1; i < pts.length; i++) u.push(u[i - 1] + dist(pts[i], pts[i - 1]));
  const total = u.at(-1) || 1;
  for (let i = 0; i < u.length; i++) u[i] /= total;
  let worst = 0,
    split = pts.length >> 1;
  for (let pass = 0; pass < 5; pass++) {
    const c = fitOne(pts, u, t1, t2);
    worst = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = dist(bez(c, u[i]), pts[i]);
      if (d > worst) {
        worst = d;
        split = i;
      }
    }
    if (worst <= tol) return [c];
    if (worst > tol * 6) break;
    // Newton step: move each sample's t towards its nearest point on the curve
    for (let i = 1; i < pts.length - 1; i++) {
      const t = u[i],
        s = 1 - t,
        q = bez(c, t);
      const d1: Px = [0, 0],
        d2: Px = [0, 0];
      for (const k of [0, 1] as const) {
        d1[k] = 3 * (s * s * (c[1][k] - c[0][k]) + 2 * s * t * (c[2][k] - c[1][k]) + t * t * (c[3][k] - c[2][k]));
        d2[k] = 6 * (s * (c[2][k] - 2 * c[1][k] + c[0][k]) + t * (c[3][k] - 2 * c[2][k] + c[1][k]));
      }
      const num = (q[0] - pts[i][0]) * d1[0] + (q[1] - pts[i][1]) * d1[1];
      const den = d1[0] ** 2 + d1[1] ** 2 + (q[0] - pts[i][0]) * d2[0] + (q[1] - pts[i][1]) * d2[1];
      if (den) u[i] = clamp(t - num / den, 0, 1);
    }
  }
  if (depth > 12) return [fitOne(pts, u, t1, t2)];
  split = clamp(split, 1, pts.length - 2);
  const k = Math.min(4, split, pts.length - 1 - split);
  const mid = unit(sub(pts[split - k], pts[split + k]));
  return [
    ...fitCurve(pts.slice(0, split + 1), t1, mid, tol, depth + 1),
    ...fitCurve(pts.slice(split), [-mid[0], -mid[1]], t2, tol, depth + 1),
  ];
}

const isStraight = (pts: Px[], tol: number) => {
  const a = pts[0],
    b = pts.at(-1)!;
  if (dist(a, b) < 1) return false;
  const d = unit(sub(b, a));
  let worst = 0,
    sum = 0;
  for (const p of pts) {
    const off = Math.abs((p[0] - a[0]) * d[1] - (p[1] - a[1]) * d[0]);
    worst = Math.max(worst, off);
    sum += off * off;
  }
  return worst <= tol * 2.4 && Math.sqrt(sum / pts.length) <= tol;
};

/** One path (pixels) through the sides. Sides meet in corners; a closed single side has none. */
function fitSides(sides: Px[][], closed: boolean, tol: number): SubPath {
  const nodes: PathNode[] = [];
  const pending: [PathNode, number][] = [];
  sides.forEach((side) => {
    const start: PathNode = { x: side[0][0], y: side[0][1] };
    nodes.push(start);
    if (!closed && isStraight(side, tol)) return;
    let t1 = heading(side, 0, 1),
      t2 = heading(side, side.length - 1, -1);
    if (closed) {
      // start and end are the same point: one tangent straight through it
      const n = side.length;
      const through = unit(sub(side[Math.min(4, n - 1)], side[Math.max(0, n - 5)]));
      t1 = through;
      t2 = [-through[0], -through[1]];
      start.smooth = true;
    }
    let last = start;
    const curves = fitCurve(side, t1, t2, tol);
    curves.forEach((c, i) => {
      last.ox = c[1][0];
      last.oy = c[1][1];
      const next: PathNode = { x: c[3][0], y: c[3][1], ix: c[2][0], iy: c[2][1], smooth: true };
      if (i < curves.length - 1) nodes.push(next);
      else pending.push([next, nodes.length]);
      last = next;
    });
  });
  // each side's last handle belongs to the first point of the side after it
  for (const [end, index] of pending) {
    const n = nodes[index % nodes.length];
    n.ix = end.ix;
    n.iy = end.iy;
  }
  return { closed: true, nodes };
}

/** Points every `step` px along a path, split at its corners (a path without corners is one side). */
function resample(path: SubPath, closed: boolean, step: number): Px[][] {
  const ns = path.nodes;
  const sides: Px[][] = [];
  let side: Px[] = [];
  ns.forEach((a, i) => {
    const b = ns[(i + 1) % ns.length];
    if (!side.length || (!closed && !a.smooth)) {
      if (side.length) sides.push(side);
      side = [[a.x, a.y]];
    }
    const c: Cubic = [
      [a.x, a.y],
      [a.ox ?? a.x, a.oy ?? a.y],
      [b.ix ?? b.x, b.iy ?? b.y],
      [b.x, b.y],
    ];
    const straight = a.ox == null && b.ix == null;
    const len = straight
      ? dist(c[0], c[3])
      : (dist(c[0], c[1]) + dist(c[1], c[2]) + dist(c[2], c[3]) + dist(c[0], c[3])) / 2;
    const m = Math.max(1, Math.round(len / step));
    for (let s = 1; s <= m; s++) {
      const t = s / m;
      side.push(straight ? [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t] : bez(c, t));
    }
  });
  if (side.length) sides.push(side);
  return sides;
}

const scale = (path: SubPath, sx: number, sy: number): SubPath => ({
  closed: path.closed,
  nodes: path.nodes.map((n) => ({
    ...n,
    x: n.x * sx,
    y: n.y * sy,
    ...(n.ix != null ? { ix: n.ix * sx, iy: (n.iy ?? n.y) * sy } : {}),
    ...(n.ox != null ? { ox: n.ox * sx, oy: (n.oy ?? n.y) * sy } : {}),
  })),
});
const toPhoto = (p: SubPath, w: number, h: number) => scale(p, 1 / w, 1 / h);
const toPixels = (p: SubPath, w: number, h: number) => scale(p, w, h);

/** Indexes where a closed outline turns by more than `least` radians within `reach` points either way. */
function sharpBends(pts: Px[], reach: number, least: number): number[] {
  const n = pts.length;
  const bend = pts.map((p, i) => {
    const u = sub(p, pts[(i - reach + n) % n]),
      v = sub(pts[(i + reach) % n], p);
    return Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
  });
  const found: number[] = [];
  for (let i = 0; i < n; i++) {
    if (bend[i] < least) continue;
    let top = true;
    for (let d = -reach; d <= reach && top; d++) {
      const j = (i + d + n) % n;
      if (bend[j] > bend[i] || (bend[j] === bend[i] && d < 0)) top = false;
    }
    if (top) found.push(i);
  }
  return found;
}

/**
 * A closed pixel outline (every boundary pixel corner, px) → a pen path, photo 0–1.
 * Corners are found from how sharply the outline turns over a few pixels.
 */
export function fitPath(loop: Px[], w: number, h: number, tol: number): SubPath | null {
  const n = loop.length;
  if (n < 8) return null;
  // stair-steps → a line through them
  let pts = loop;
  for (let pass = 0; pass < 3; pass++)
    pts = pts.map((p, i) => {
      const a = pts[(i - 1 + n) % n],
        b = pts[(i + 1) % n];
      return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4];
    });
  const corners = sharpBends(pts, clamp(Math.round(tol * 7), 5, Math.max(5, Math.floor(n / 10))), 0.9);
  const closed = corners.length < 2;
  const start = corners[0] ?? 0;
  const turned: Px[] = Array.from({ length: n + 1 }, (_, i) => pts[(start + i) % n]);
  // smoothing pulls corners in; the original outline still has them
  for (const c of closed ? [] : corners) turned[c - start] = loop[c];
  if (!closed) turned[n] = loop[start];
  const cuts = closed ? [0, n] : [...corners.map((c) => c - start), n];
  const sides = cuts
    .slice(1)
    .map((end, i) => turned.slice(cuts[i], end + 1))
    .filter((s) => s.length > 1);
  const path = fitSides(sides, closed, tol);
  return path.nodes.length >= 2 ? toPhoto(path, w, h) : null;
}
