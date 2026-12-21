import type { ContentMask } from './classicSelect';

type Point = { x: number; y: number };

// Find a continuous dark groove with similar paint on both sides. A one-sided
// edge (window, tire, molding) is not sufficient evidence for moving a seam.
export function alignPanelSeams(mask: ContentMask, rgba: Uint8ClampedArray, points: Point[]): ContentMask | null {
  const { w, h, a } = mask;
  let left = w,
    right = -1,
    top = h,
    bottom = -1,
    area = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] < 128) continue;
    const x = i % w,
      y = Math.floor(i / w);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    area++;
  }
  const span = Math.min(right - left + 1, bottom - top + 1);
  if (span < 42) return null;
  const radius = Math.max(5, Math.min(56, Math.round(span * 0.17)));
  const probe = Math.max(2, Math.min(6, Math.round(span * 0.014)));
  const out = a.slice();
  const index = (p: Point) => Math.min(h - 1, Math.floor(p.y * h)) * w + Math.min(w - 1, Math.floor(p.x * w));
  const anchors = new Set(points.map(index));
  const light = (i: number) => (rgba[4 * i] * 54 + rgba[4 * i + 1] * 183 + rgba[4 * i + 2] * 19) / 256;
  const delta = (i: number, j: number) =>
    Math.max(
      Math.abs(rgba[4 * i] - rgba[4 * j]),
      Math.abs(rgba[4 * i + 1] - rgba[4 * j + 1]),
      Math.abs(rgba[4 * i + 2] - rgba[4 * j + 2]),
    );

  // Run a short-path search separately from each side. Coordinates increase
  // inward so the same logic works on both sides and on horizontal seams.
  function trace(horizontal: boolean, reverse: boolean) {
    const length = horizontal ? right - left + 1 : bottom - top + 1;
    const cross = horizontal ? bottom - top + 1 : right - left + 1;
    const along = horizontal ? 1 : w;
    const across = (horizontal ? w : 1) * (reverse ? -1 : 1);
    const origin = top * w + left + (reverse ? (cross - 1) * Math.abs(across) : 0);
    const margin = Math.min(radius, horizontal ? (reverse ? h - 1 - bottom : top) : reverse ? w - 1 - right : left);
    const cols = cross + margin;
    const edge = new Int32Array(length).fill(-1);
    const parent = new Int8Array(length * cols);
    const evidence = new Uint8Array(length * cols);
    let previous = new Float32Array(cols),
      next = new Float32Array(cols);
    let best = 0,
      end = 0,
      column = 0;
    for (let t = 0; t < length; t++) {
      const row = origin + t * along;
      let first = 0;
      while (first < cross && a[row + first * across] < 128) first++;
      next.fill(0);
      if (first < cross) {
        edge[t] = first;
        const lo = Math.max(probe - margin, first - radius);
        const hi = Math.min(cross - probe - 1, first + radius);
        for (let u = lo; u <= hi; u++) {
          const i = row + u * across,
            c = u + margin,
            node = t * cols + c;
          const p = i - probe * across,
            q = i + probe * across;
          const depth = Math.min(light(p), light(q)) - light(i);
          const supported =
            depth >= 5 &&
            delta(p, q) <= 35 &&
            rgba[4 * p + 3] >= 200 &&
            rgba[4 * q + 3] >= 200 &&
            a[q] >= 128 &&
            light(i) <= Math.min(light(i - across), light(i + across));
          const distance = Math.abs(u - first) / radius;
          const reward = supported ? 2 + Math.min(2, depth / 12) - distance : -1.6 - distance;
          let prior = previous[c],
            shift = 0;
          for (const d of [-1, 1]) {
            const score = previous[c + d] - 0.65;
            if (score > prior) {
              prior = score;
              shift = d;
            }
          }
          next[c] = Math.max(0, prior + reward);
          parent[node] = prior > 0 ? shift : 2;
          evidence[node] = supported ? 1 : 0;
          if (next[c] > best) {
            best = next[c];
            end = t;
            column = c;
          }
        }
      }
      const swap = previous;
      previous = next;
      next = swap;
    }

    if (!best) return;
    const path: number[] = [];
    let hits = 0,
      near = 0;
    for (let t = end; t >= 0; t--) {
      const node = t * cols + column;
      const u = column - margin;
      path.push(u);
      hits += evidence[node];
      if (Math.abs(u - edge[t]) <= Math.max(3, radius * 0.35)) near++;
      if (parent[node] === 2) break;
      column += parent[node];
    }
    if (hits < Math.max(16, length * 0.16) || hits < path.length * 0.68 || near < path.length * 0.4) return;

    const supportedAt = (k: number) => k >= 0 && k < path.length && evidence[(end - k) * cols + path[k] + margin] !== 0;
    for (let k = 0; k < path.length; k++) {
      const t = end - k,
        u = path[k],
        first = edge[t];
      const row = origin + t * along;
      const inner = row + (u + probe) * across;
      if (first < 0 || a[inner] < 128 || !out[inner]) continue;
      // Bridge only small breaks in a supported seam. Never reach across
      // glass or hardware to fill a new area of paint.
      if (
        !supportedAt(k) &&
        !((supportedAt(k - 1) || supportedAt(k - 2)) && (supportedAt(k + 1) || supportedAt(k + 2)))
      )
        continue;
      const start = Math.min(first, u),
        stop = Math.max(first, u + 1);
      let safe = true;
      for (let v = start; v < stop; v++) {
        const i = row + v * across;
        if (
          anchors.has(i) ||
          rgba[4 * i + 3] < 200 ||
          (Math.abs(v - u) > 1 && delta(i, inner) > 38) ||
          (v > u && delta(i, inner) > 38)
        ) {
          safe = false;
          break;
        }
      }
      if (!safe) continue;
      for (let v = start; v < stop; v++) {
        const i = row + v * across;
        out[i] = v <= u ? 0 : rgba[4 * i + 3];
      }
    }
  }

  trace(false, false);
  trace(false, true);
  trace(true, false);
  trace(true, true);
  let changed = 0;
  for (let i = 0; i < a.length; i++) if (out[i] >= 128 !== a[i] >= 128) changed++;
  return changed >= 3 && changed <= area * 0.08 ? { w, h, a: out } : null;
}
