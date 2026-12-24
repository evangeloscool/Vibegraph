/**
 * The painted part of something: a door without its handle, window frames and shutters without the
 * glass or the flowers in front.
 *
 * Told roughly where to look, this finds the paint by its own colour. Light only makes a colour
 * brighter or darker, so pixels are compared by the direction of their colour (in linear light), not
 * by how bright they are: sunlit and shaded paint match, while metal, wood and leaves don't.
 */
type Mask = { w: number; h: number; a: Uint8Array };
type Point = { x: number; y: number };

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
/** Angle (radians) at which a colour is as likely something else as the paint: at most, and at least. */
const LIMIT = 0.3;
const STRICT = 0.09;
/** Below this the camera's noise decides the colour: such pixels go by their surroundings. */
const DARK = 0.02;
/** Dark glass hears only a faint echo of the frame around it. */
const SURE = 0.1;

/** Mean over a (2r+1)² square of `v`, for every pixel. */
function boxMean(v: Float32Array, w: number, h: number, r: number): Float32Array {
  const pass = (src: Float32Array, n: number, lines: number, step: number, line: number) => {
    const out = new Float32Array(src.length);
    for (let l = 0; l < lines; l++) {
      const o = l * line;
      let sum = 0;
      for (let i = 0; i <= Math.min(r, n - 1); i++) sum += src[o + i * step];
      for (let i = 0; i < n; i++) {
        const from = Math.max(0, i - r),
          to = Math.min(n - 1, i + r);
        out[o + i * step] = sum / (to - from + 1);
        if (i + r + 1 < n) sum += src[o + (i + r + 1) * step];
        if (i - r >= 0) sum -= src[o + (i - r) * step];
      }
    }
    return out;
  };
  return pass(pass(v, w, h, 1, w), h, w, w, 1);
}

/** The colour direction most of the area shares, or null when it has no colour of its own (white, grey, black). */
function paintColour(rgba: ArrayLike<number>, look: number[]): [number, number, number] | null {
  // Hues that come up most, weighted by how colourful they are
  const bins = Array.from({ length: 36 }, () => [0, 0, 0, 0]);
  for (const i of look) {
    const r = LINEAR[rgba[i * 4]],
      g = LINEAR[rgba[i * 4 + 1]],
      b = LINEAR[rgba[i * 4 + 2]];
    const max = Math.max(r, g, b),
      d = max - Math.min(r, g, b);
    if (max < DARK || d / max < 0.35) continue;
    const hue = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    const n = Math.hypot(r, g, b);
    const bin = bins[Math.min(35, Math.floor(hue * 6))];
    bin[0]++;
    bin[1] += r / n;
    bin[2] += g / n;
    bin[3] += b / n;
  }
  const three = (k: number) => [35, 0, 1].map((d) => bins[(k + d) % 36]);
  const count = (k: number) => three(k).reduce((s, x) => s + x[0], 0);
  let best = 0;
  for (let k = 1; k < 36; k++) if (count(k) > count(best)) best = k;
  if (count(best) < look.length * 0.2) return null;
  const sum = three(best).reduce((s, x) => [s[0] + x[1], s[1] + x[2], s[2] + x[3]], [0, 0, 0]);
  const n = Math.hypot(sum[0], sum[1], sum[2]);
  return [sum[0] / n, sum[1] / n, sum[2] / n];
}

/** Removes sizeable pieces without a single known point: the model jumped to something else there. */
export function dropStrays({ w, h, a }: Mask, points: Point[]): Mask {
  const on = Uint8Array.from(a, (v) => (v >= 128 ? 1 : 0));
  const out = a.map((v) => (v >= 128 ? v : 0)); // no soft rims left behind
  const wanted = new Uint8Array(a.length);
  for (const p of points) wanted[Math.min(h - 1, Math.floor(p.y * h)) * w + Math.min(w - 1, Math.floor(p.x * w))] = 1;
  const pieces: { pixels: number[]; hit: boolean }[] = [];
  for (let s = 0; s < on.length; s++) {
    if (!on[s]) continue;
    const pixels = [s];
    let hit = false;
    on[s] = 0;
    for (let q = 0; q < pixels.length; q++) {
      const i = pixels[q],
        x = i % w;
      if (wanted[i]) hit = true;
      for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w])
        if (j >= 0 && j < on.length && on[j]) {
          on[j] = 0;
          pixels.push(j);
        }
    }
    pieces.push({ pixels, hit });
  }
  const total = pieces.reduce((n, p) => n + p.pixels.length, 0);
  if (pieces.some((p) => p.hit))
    for (const p of pieces) if (!p.hit && p.pixels.length > total * 0.04) for (const i of p.pixels) out[i] = 0;
  return { w, h, a: out };
}

/** Turns groups of fewer than `min` equal pixels into what surrounds them. */
function dropSpecks(on: Uint8Array, w: number, h: number, value: number, min: number) {
  const seen = new Uint8Array(on.length);
  const queue = new Int32Array(on.length);
  for (let s = 0; s < on.length; s++) {
    if (seen[s] || on[s] !== value) continue;
    let tail = 1;
    queue[0] = s;
    seen[s] = 1;
    for (let q = 0; q < tail; q++) {
      const i = queue[q],
        x = i % w;
      const visit = (j: number) => {
        if (!seen[j] && on[j] === value) {
          seen[j] = 1;
          queue[tail++] = j;
        }
      };
      if (x) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < on.length - w) visit(i + w);
    }
    if (tail < min) for (let q = 0; q < tail; q++) on[queue[q]] = 1 - value;
  }
}

/**
 * The paint inside `area` (a rough outline or box is enough). `points` are known to be on it.
 * `not` are points on other things (skin next to an orange sweater), `known` what the object model takes
 * for the thing: outside it, only a really good match counts.
 * Null when the thing has no distinct colour, or that colour covers too little of it to be its paint:
 * then the outline itself is the best there is. `alone` is false when the same paint goes on outside the
 * area, as on a car door: then only the outline knows where to stop.
 */
export function paintInside(
  area: Mask,
  rgba: ArrayLike<number>,
  points: Point[] = [],
  not: Point[] = [],
  known: Mask | null = null,
): (Mask & { alone: boolean }) | null {
  const { w, h, a } = area;
  let size = 0,
    x0 = w,
    x1 = -1,
    y0 = h,
    y1 = -1;
  for (let i = 0; i < a.length; i++) {
    if (a[i] < 128) continue;
    size++;
    const x = i % w,
      y = (i / w) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    y1 = y;
  }
  if (size < 64) return null;

  // Around the known points if there are any, else everywhere
  const near = Math.max(2, Math.round(Math.sqrt(size) * 0.02));
  const look: number[] = [];
  for (const p of points) {
    const px = Math.floor(p.x * w),
      py = Math.floor(p.y * h);
    for (let y = Math.max(0, py - near); y <= Math.min(h - 1, py + near); y++)
      for (let x = Math.max(0, px - near); x <= Math.min(w - 1, px + near); x++)
        if (a[y * w + x] >= 128) look.push(y * w + x);
  }
  if (look.length < 30)
    for (let i = 0, step = Math.ceil(size / 20000), n = 0; i < a.length; i++)
      if (a[i] >= 128 && !(n++ % step)) look.push(i);
  const paint = paintColour(rgba, look);
  if (!paint) return null;
  const angleOf = (i: number) => {
    const r = LINEAR[rgba[i * 4]],
      g = LINEAR[rgba[i * 4 + 1]],
      b = LINEAR[rgba[i * 4 + 2]];
    const n = Math.hypot(r, g, b);
    return n < DARK ? NaN : Math.acos(Math.min(1, (r * paint[0] + g * paint[1] + b * paint[2]) / n));
  };
  // How much the paint itself varies says how strict to be. What is not paint pulls the line closer.
  let limit = LIMIT;
  if (points.length) {
    const spread = look
      .map(angleOf)
      .filter((v) => v < LIMIT)
      .sort((p, q) => p - q);
    if (spread.length > 30)
      limit = Math.min(limit, Math.max(STRICT * 1.6, spread[Math.floor(spread.length * 0.9)] * 2.5));
  }
  for (const p of not) {
    const at = Math.min(h - 1, Math.floor(p.y * h)) * w + Math.min(w - 1, Math.floor(p.x * w));
    const angle = angleOf(at);
    if (angle > STRICT) limit = Math.min(limit, Math.max(STRICT, angle * 0.6));
  }

  /** 1 = surely the paint, -1 = surely not, near 0 = too dark to tell. */
  const score = new Float32Array(w * h);
  // The outline may be a little inside the real edge: look just outside it too
  const grow = Math.max(2, Math.round(Math.sqrt(size) * 0.035));
  const bx0 = Math.max(0, x0 - 4 * grow),
    bx1 = Math.min(w - 1, x1 + 4 * grow),
    by0 = Math.max(0, y0 - 4 * grow),
    by1 = Math.min(h - 1, y1 + 4 * grow);
  for (let y = by0; y <= by1; y++)
    for (let x = bx0; x <= bx1; x++) {
      const i = y * w + x;
      const r = LINEAR[rgba[i * 4]],
        g = LINEAR[rgba[i * 4 + 1]],
        b = LINEAR[rgba[i * 4 + 2]];
      const n = Math.hypot(r, g, b);
      if (n < 1e-4) continue;
      const toPaint = (r: number, g: number, b: number) =>
        Math.acos(Math.min(1, (r * paint[0] + g * paint[1] + b * paint[2]) / Math.max(1e-6, Math.hypot(r, g, b))));
      let angle = toPaint(r, g, b);
      // A highlight on it is the paint's colour with white added
      const white = Math.min(r, g, b) * 0.9;
      if (known && known.a[i] >= 128 && Math.hypot(r - white, g - white, b - white) > 0.3 * n)
        angle = Math.min(angle, 1.3 * toPaint(r - white, g - white, b - white));
      const line = !known ? limit : known.a[i] >= 128 ? Math.max(limit, LIMIT * 0.6) : Math.max(STRICT, limit * 0.6);
      score[i] = Math.max(-1, 1 - (angle / line) ** 2) * Math.min(1, n / DARK);
    }
  // Dark pixels ask their neighbours, further and further away
  for (const r of [1, 3, 5]) {
    const around = boxMean(score, w, h, r);
    for (let i = 0; i < score.length; i++) if (Math.abs(score[i]) < 0.35) score[i] = (score[i] + around[i]) / 2;
  }

  const inside = boxMean(
    Float32Array.from(a, (v) => v / 255),
    w,
    h,
    grow,
  );
  const around = boxMean(inside, w, h, 2 * grow);
  let ring = 0,
    ringPaint = 0,
    kept = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] >= 128) kept += score[i] > 0 ? 1 : 0;
    else if (inside[i] <= 1e-6 && around[i] > 1e-6) {
      // Further out than the outline can be wrong: what is next to the thing
      ring++;
      ringPaint += score[i] > 0 ? 1 : 0;
    }
  }
  if (kept < size * 0.15) return null;
  const alone = ringPaint < ring * 0.4;

  const on = new Uint8Array(w * h);
  for (let i = 0; i < on.length; i++) on[i] = score[i] > SURE && (a[i] >= 128 || (alone && inside[i] > 1e-6)) ? 1 : 0;
  const speck = Math.max(6, Math.round(size * 0.0001));
  dropSpecks(on, w, h, 1, speck);
  dropSpecks(on, w, h, 0, Math.min(40, 2 * speck)); // screws and dents get painted, handles don't
  /** How much of a pixel is paint. On an edge it is a mix: where does it lie between the two sides? */
  function share(i: number, x: number, y: number): number {
    let edge = false;
    for (let dy = -1; dy <= 1 && !edge; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const u = x + dx,
          v = y + dy;
        if (u >= 0 && v >= 0 && u < w && v < h && on[v * w + u] !== on[i]) edge = true;
      }
    if (!edge) return on[i];
    const side = [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const u = x + dx,
          v = y + dy;
        if (u < 0 || v < 0 || u >= w || v >= h) continue;
        const j = v * w + u,
          s = side[on[j]];
        const sure = Math.abs(score[j]) + 0.05;
        for (let c = 0; c < 3; c++) s[c] += rgba[j * 4 + c] * sure;
        s[3] += sure;
      }
    let dot = 0,
      len = 0;
    for (let c = 0; c < 3; c++) {
      const other = side[0][c] / side[0][3],
        d = side[1][c] / side[1][3] - other;
      dot += (rgba[i * 4 + c] - other) * d;
      len += d * d;
    }
    if (len < 200) return on[i];
    const mix = Math.max(0, Math.min(1, dot / len));
    return on[i] ? Math.max(0.5, Math.min(1, mix * 1.3)) : mix < 0.15 ? 0 : Math.min(0.7, mix);
  }

  const out = new Uint8Array(w * h);
  for (let y = by0; y <= by1; y++)
    for (let x = bx0; x <= bx1; x++) {
      const i = y * w + x;
      out[i] = 255 * share(i, x, y);
      if (!alone) out[i] = Math.min(out[i], a[i]);
    }
  return { w, h, a: out, alone };
}
