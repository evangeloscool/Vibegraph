import { MinCut } from './mincut';
import { fitGmm, gmmCost } from './colorGmm';
import { rgbToLab } from './lab';

type Input = {
  w: number;
  h: number;
  rgba: Uint8ClampedArray;
  prior: Uint8Array;
  outline: Uint8Array | null;
  points: Array<{ x: number; y: number; label: number }>;
};

// The neural votes locate the part. Only pixels reachable from paint seeds
// should survive, even when the network returns the entire door assembly.
function cut({ w, h, rgba, prior, outline, points }: Input) {
  const n = w * h;
  const lab = new Float32Array(3 * n);
  const rgb = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4],
      g = rgba[i * 4 + 1],
      b = rgba[i * 4 + 2];
    lab.set(rgbToLab(r, g, b), 3 * i);
    rgb[3 * i] = r / 255;
    rgb[3 * i + 1] = g / 255;
    rgb[3 * i + 2] = b / 255;
  }
  const distance = (i: number, j: number) =>
    (lab[3 * i] - lab[3 * j]) ** 2 + (lab[3 * i + 1] - lab[3 * j + 1]) ** 2 + (lab[3 * i + 2] - lab[3 * j + 2]) ** 2;
  const adjacent = (i: number, visit: (j: number) => void) => {
    if (i % w) visit(i - 1);
    if (i % w < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < n - w) visit(i + w);
  };
  const seeds: number[] = [];
  const blocked = new Uint8Array(n);
  for (const pt of points) {
    const x = Math.min(w - 1, Math.floor(pt.x * w)),
      y = Math.min(h - 1, Math.floor(pt.y * h));
    const i = y * w + x;
    if (pt.label && rgba[4 * i + 3] >= 128) seeds.push(i);
    if (!pt.label) {
      blocked[i] = 1;
      adjacent(i, (j) => {
        blocked[j] = 1;
      });
    }
  }
  if (!seeds.length || seeds.some((i) => blocked[i])) return null;
  // The first pass is independent of every predicted mask. Compare both
  // adjacent colors and colors across a wider span to catch antialiased seams.
  const crossesSeam = (i: number, j: number) => {
    const stride = j - i;
    if (distance(i, j) > 81) return true;
    if (Math.abs(stride) === 1 && (i % w < 1 || i % w >= w - 1 || j % w < 1 || j % w >= w - 1)) return false;
    const a = i - stride,
      b = j + stride;
    return a >= 0 && a < n && b >= 0 && b < n && distance(a, b) > 196 && distance(i, j) > 9;
  };
  const queue = new Int32Array(n);
  const grown = new Uint8Array(n);
  for (const seed of seeds) {
    if (grown[seed]) continue;
    let tail = 1;
    queue[0] = seed;
    grown[seed] = 1;
    for (let head = 0; head < tail; head++) {
      const i = queue[head];
      adjacent(i, (j) => {
        if (grown[j] || blocked[j] || rgba[4 * j + 3] < 128) return;
        // A faint seam in white paint matters even if both panels match.
        if (crossesSeam(i, j) || distance(seed, j) > 625) return;
        grown[j] = 1;
        queue[tail++] = j;
      });
    }
  }

  const connected = Uint8Array.from(grown, (on, i) => (on ? rgba[4 * i + 3] : 0));

  // Let paint and background compete across the full crop. A gradual change
  // in light costs little, while crossing even a narrow seam is expensive.
  // Distances are measured along the image, never from a polygon edge alone.
  const horizontal = new Float32Array(n);
  const vertical = new Float32Array(n);
  const foreground = new Float32Array(n).fill(Infinity);
  const background = new Float32Array(n).fill(Infinity);
  const expected = new Uint8Array(n);
  const span = Math.min(w, h);
  const stepCost = (i: number, j: number) => 1 + Math.min(2048, distance(i, j) * Math.max(1, span / 150));
  for (let i = 0; i < n; i++) {
    if (i % w) horizontal[i] = stepCost(i, i - 1);
    if (i >= w) vertical[i] = stepCost(i, i - w);
    const edge = i < w || i >= n - w || i % w === 0 || i % w === w - 1;
    if (blocked[i] || rgba[i * 4 + 3] < 128) {
      background[i] = 0;
      continue;
    }
    let paint = Infinity;
    for (const seed of seeds) paint = Math.min(paint, distance(seed, i));
    const inPanel = outline ? outline[i] >= 128 : prior[i] >= 128;
    // Measure coverage independently of the final prediction. Exclude
    // dissimilar glass, hardware and the centers of negative clicks.
    if (inPanel && paint < 225) expected[i] = 255;
    if (edge && !inPanel) background[i] = 0;
    if (paint > 1024 && !grown[i]) background[i] = 0;
    // These are soft starting distances. The actual photo can override
    // either estimate when the predicted edge is a few pixels off.
    if (expected[i] && !blocked[i]) foreground[i] = span * (prior[i] >= 128 ? 0.08 : 0.18);
    if (!inPanel && !prior[i]) background[i] = Math.min(background[i], span * 0.16);
  }
  for (const seed of seeds) foreground[seed] = 0;

  // Bounded sweeps avoid allocating a priority queue for a megapixel crop.
  function propagate(cost: Float32Array) {
    for (let pass = 0; pass < 5; pass++) {
      let changed = false;
      for (let i = 0; i < n; i++) {
        const d = Math.min(
          cost[i],
          i % w ? cost[i - 1] + horizontal[i] : Infinity,
          i >= w ? cost[i - w] + vertical[i] : Infinity,
        );
        if (d < cost[i]) {
          cost[i] = d;
          changed = true;
        }
      }
      for (let i = n - 1; i >= 0; i--) {
        const d = Math.min(
          cost[i],
          i % w !== w - 1 ? cost[i + 1] + horizontal[i + 1] : Infinity,
          i < n - w ? cost[i + w] + vertical[i + w] : Infinity,
        );
        if (d < cost[i]) {
          cost[i] = d;
          changed = true;
        }
      }
      if (!changed) break;
    }
  }
  propagate(foreground);
  propagate(background);
  // Retain only components that can be reached from a genuine paint click.
  const seams = new Uint8Array(n);
  let reached = 0;
  const visit = (i: number) => {
    if (seams[i] || blocked[i] || rgba[i * 4 + 3] < 128 || foreground[i] >= background[i]) return;
    seams[i] = rgba[4 * i + 3];
    queue[reached++] = i;
  };
  seeds.forEach(visit);
  for (let head = 0; head < reached; head++) adjacent(queue[head], visit);
  const baseline = { connected, seams, expected, refined: null };
  if (reached < 16 || reached > n * 0.9) return baseline;
  for (let i = 0; i < n; i++) grown[i] = seams[i] ? 1 : 0;

  // Learn the two colors from the crop, then solve only a narrow boundary
  // band. Flat interiors never get individually reclassified by texture.
  const fgIdx = new Int32Array(n),
    bgIdx = new Int32Array(n);
  let nf = 0,
    nb = 0;
  const band = new Uint8Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (rgba[4 * i + 3] < 128) continue;
    if (grown[i]) fgIdx[nf++] = i;
    else bgIdx[nb++] = i;
    if ((i % w && grown[i - 1] !== grown[i]) || (i >= w && grown[i - w] !== grown[i])) {
      band[i] = 1;
      queue[count++] = i;
    }
  }
  if (nf < 16 || nf > n * 0.9) return baseline;
  for (let head = 0; head < count; head++) {
    const i = queue[head];
    if (band[i] >= 5) continue;
    adjacent(i, (j) => {
      if (!band[j]) {
        band[j] = band[i] + 1;
        queue[count++] = j;
      }
    });
  }
  const fg = fitGmm(rgb, fgIdx, nf, 4),
    bg = fitGmm(rgb, bgIdx, nb, 4);
  const selected = grown.slice();
  if (fg && bg && count > 0 && count <= 150000) {
    const nodes = new Int32Array(n).fill(-1);
    for (let t = 0; t < count; t++) nodes[queue[t]] = t;
    const graph = new MinCut(count, 2 * count);
    for (let t = 0; t < count; t++) {
      const i = queue[t],
        r = rgb[i * 3],
        g = rgb[i * 3 + 1],
        b = rgb[i * 3 + 2];
      const color = gmmCost(bg, r, g, b) - gmmCost(fg, r, g, b);
      const vote = Math.min(5, Math.max(-5, color)) + (prior[i] / 255 - 0.5) * 3 + (grown[i] ? 1 : -1);
      const fixed = blocked[i] || rgba[i * 4 + 3] < 128;
      const weight = fixed ? -100000 : seeds.includes(i) ? 100000 : Math.round(100 * vote);
      graph.addTerminal(t, Math.max(0, weight), Math.max(0, -weight));
      adjacent(i, (j) => {
        const other = nodes[j];
        if (other >= 0 && other < t) return;
        const edge = 5 + Math.round(650 * Math.exp(-distance(i, j) / 85));
        if (other >= 0) graph.addEdge(t, other, edge, edge);
        else graph.addTerminal(t, grown[j] ? edge : 0, grown[j] ? 0 : edge);
      });
    }
    graph.solve();
    for (let t = 0; t < count; t++) selected[queue[t]] = graph.isSource(t) ? 1 : 0;
  }

  // Disconnected painted pieces are legal only when explicitly seeded.
  const alpha = new Uint8Array(n);
  let tail = 0;
  const keep = (i: number) => {
    if (selected[i] && !alpha[i] && !blocked[i]) {
      alpha[i] = 255;
      queue[tail++] = i;
    }
  };
  seeds.forEach(keep);
  for (let head = 0; head < tail; head++) adjacent(queue[head], keep);
  if (tail < 16 || tail < nf * 0.7 || tail > nf * 1.35) return baseline;
  for (let t = 0; t < tail; t++) {
    const i = queue[t];
    let neighbors = 0;
    adjacent(i, (j) => {
      if (alpha[j]) neighbors++;
    });
    alpha[i] = Math.min(rgba[4 * i + 3], 155 + 25 * neighbors);
  }
  return { ...baseline, refined: alpha };
}

self.onmessage = (event: MessageEvent<Input>) => {
  const alpha = cut(event.data);
  self.postMessage(alpha);
};
