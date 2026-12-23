/** Merging photos: shots of the same scene must end up exactly on top of each other. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSync } from 'esbuild';

const code = buildSync({
  entryPoints: ['src/lib/merge/mergeCore.ts'],
  bundle: true,
  write: false,
  format: 'esm',
}).outputFiles[0].text;
const { mergeFocus, mergeHdr } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

const W = 1500,
  H = 1000;
const quiet = () => {};

/** A made-up scene with detail everywhere, readable at any point (0–1). */
const blobs = Array.from({ length: 260 }, (_, i) => {
  const r = (n) => (((Math.sin(i * 12.9898 + n * 78.233) * 43758.5453) % 1) + 1) % 1;
  return { x: r(1) * W, y: r(2) * H, s: 6 + r(3) * 40, v: r(4) - 0.5, c: r(5) };
});
const cells = new Map();
for (const b of blobs)
  for (let y = Math.floor((b.y - 3 * b.s) / 50); y <= (b.y + 3 * b.s) / 50; y++)
    for (let x = Math.floor((b.x - 3 * b.s) / 50); x <= (b.x + 3 * b.s) / 50; x++)
      cells.set(`${x},${y}`, [...(cells.get(`${x},${y}`) ?? []), b]);
function scene(x, y) {
  let v = 0.42 + 0.12 * Math.sin(x / 9) * Math.sin(y / 11);
  for (const b of cells.get(`${Math.floor(x / 50)},${Math.floor(y / 50)}`) ?? []) {
    const d = ((x - b.x) ** 2 + (y - b.y) ** 2) / (b.s * b.s);
    if (d < 9) v += b.v * Math.exp(-d);
  }
  return Math.min(1, Math.max(0, v));
}

/** The scene as a camera saw it that was moved, turned and zoomed a little. */
function shot({ dx = 0, dy = 0, turn = 0, zoom = 1, light = 1, soft = null } = {}) {
  const d = new Uint8ClampedArray(W * H * 4);
  const c = Math.cos(turn) * zoom,
    s = Math.sin(turn) * zoom;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const X = x - W / 2,
        Y = y - H / 2;
      const u = c * X - s * Y + W / 2 + dx,
        v = s * X + c * Y + H / 2 + dy;
      const value = scene(u, v);
      const o = (y * W + x) * 4;
      d[o] = d[o + 1] = d[o + 2] = 255 * Math.min(1, value * light);
      d[o + 3] = 255;
    }
  return soft ? outOfFocus({ w: W, h: H, d }, soft) : { w: W, h: H, d };
}

/** Blurs the columns that `where` names, as a lens focused elsewhere would. */
function outOfFocus(img, where) {
  let from = Float32Array.from({ length: W * H }, (_, i) => img.d[i * 4]);
  for (const step of [1, W, 1, W, 1, W]) {
    const to = new Float32Array(W * H);
    for (let i = 0; i < to.length; i++) {
      let sum = 0;
      for (let k = -6; k <= 6; k++) sum += from[Math.min(to.length - 1, Math.max(0, i + k * step))];
      to[i] = sum / 13;
    }
    from = to;
  }
  const d = img.d.slice();
  for (let i = 0; i < from.length; i++) if (where(i % W)) d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = from[i];
  return { ...img, d };
}

/** Average difference from the scene, away from the border that a merge may trim. */
function offBy(img, truth) {
  const x0 = (W - img.w) / 2,
    y0 = (H - img.h) / 2;
  let sum = 0,
    n = 0;
  for (let y = 20; y < img.h - 20; y += 3)
    for (let x = 20; x < img.w - 20; x += 3) {
      sum += Math.abs(img.d[(y * img.w + x) * 4] - truth.d[((y + y0) * W + x + x0) * 4]);
      n++;
    }
  return sum / n;
}

test('a focus stack from a tripod keeps its size and is sharp everywhere', () => {
  const truth = shot();
  const out = mergeFocus([shot({ soft: (x) => x > W / 2 }), shot({ soft: (x) => x <= W / 2 })], { align: true }, quiet);
  assert.deepEqual([out.w, out.h], [W, H]);
  assert.ok(offBy(out, truth) < 0.8, `off by ${offBy(out, truth)}`);
});

test('a handheld focus stack is lined up to a fraction of a pixel', () => {
  const truth = shot({ soft: null });
  const moved = shot({ dx: 5.4, dy: -3.7, turn: 0.004, zoom: 1.006, soft: (x) => x > W / 2 });
  const out = mergeFocus([moved, shot({ soft: (x) => x <= W / 2 })], { align: true }, quiet);
  assert.ok(out.w > W * 0.96, `cut to ${out.w}`);
  assert.ok(offBy(out, truth) < 0.8, `off by ${offBy(out, truth)}`);
});

test('handheld exposures are lined up although one is dark and one bright', () => {
  const steady = mergeHdr([shot({ light: 0.4 }), shot(), shot({ light: 2 })], { align: false }, quiet);
  const shaky = mergeHdr(
    [shot({ light: 0.4, dx: 6.5, dy: 2.4, turn: -0.003 }), shot(), shot({ light: 2, dx: -4.6, dy: 5.5 })],
    { align: true },
    quiet,
  );
  assert.ok(offBy(shaky, steady) < 0.25, `off by ${offBy(shaky, steady)}`);
});
