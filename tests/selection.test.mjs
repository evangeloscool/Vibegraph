// Which mask a click selects, and how Shift/Alt-clicks change a selection.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { outputFiles } = await build({
  stdin: {
    contents: `
      export * from './src/lib/selection/maskCombine';
      export * from './src/lib/selection/lettering';
      export { unionCandidates } from './src/lib/selection/aiParts';
      export { pickPrompted } from './src/lib/util/geometry';`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  // aiParts only reaches the AI code when it runs
  plugins: [
    { name: 'no-ai', setup: (b) => b.onResolve({ filter: /^\.\.\/ai$/ }, () => ({ path: 'ai', external: true })) },
  ],
});
const sel = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const W = 60,
  H = 40;
const plane = (f) => Uint8Array.from({ length: W * H }, (_, i) => f(i % W, Math.floor(i / W)));
const rect = (x0, y0, x1, y1, v = 255) => plane((x, y) => (x >= x0 && x < x1 && y >= y0 && y < y1 ? v : 0));
const both = (a, b) => a.map((v, i) => Math.max(v, b[i]));
const asMask = (a, iou = 0.9) => sel.fullToPayload(a, W, H, iou);

test('Shift-click adds the clicked piece and leaves the rest of the selection alone', () => {
  const prev = rect(5, 5, 25, 35);
  prev[20 * W + 24] = 140; // a soft edge pixel the user already has
  // The model redraws the object a little smaller, and finds the clicked piece
  const answer = both(rect(6, 6, 24, 34), rect(40, 10, 50, 20));
  const out = sel.applyClickedPiece(prev, answer, W, H, 45, 15, true);
  assert.deepEqual(out, both(prev, rect(40, 10, 50, 20)));
});

test('Shift-click does not add pieces that were not clicked', () => {
  const prev = rect(5, 5, 25, 35);
  const answer = both(both(prev, rect(40, 5, 48, 13)), rect(40, 25, 48, 33));
  const out = sel.applyClickedPiece(prev, answer, W, H, 44, 9, true);
  assert.equal(out[9 * W + 44], 255);
  assert.equal(out[29 * W + 44], 0);
});

test('Alt-click cuts out the clicked piece only, and never adds', () => {
  const prev = rect(5, 5, 45, 35);
  const answer = both(rect(5, 5, 30, 33), rect(50, 5, 55, 10));
  const out = sel.applyClickedPiece(prev, answer, W, H, 38, 20, false);
  assert.equal(out[20 * W + 38], 0, 'the clicked piece is gone');
  assert.equal(out[20 * W + 10], 255);
  assert.equal(out[7 * W + 52], 0, 'nothing new is selected');
  assert.ok(out.every((v, i) => v <= prev[i]));
});

test('the edge passes only redraw what a Shift-click changed', () => {
  const soft = rect(5, 5, 25, 35).map((v, i) => (v && i % W === 24 ? 97 + (i % 50) : v));
  const base = asMask(both(soft, rect(6, 6, 24, 34)));
  const combined = asMask(both(soft, rect(40, 10, 50, 20)));
  const redrawn = asMask(both(rect(5, 5, 24, 35, 200), rect(40, 10, 50, 20, 230)));
  const size = { w: W, h: H };
  const out = sel.cropToFull(sel.keepUntouched(redrawn, combined, base, size, size), W, H);
  assert.equal(out[15 * W + 45], 230, 'the new piece has its refined edge');
  for (let y = 5; y < 35; y++) for (let x = 5; x < 25; x++) assert.equal(out[y * W + x], soft[y * W + x]);
});

test('several clicks prefer the mask that holds the whole thing', () => {
  const part = asMask(both(rect(20, 10, 40, 20), rect(10, 25, 50, 40)), 0.86);
  const whole = asMask(rect(10, 2, 50, 40), 0.79);
  const everything = asMask(rect(0, 0, W, H), 0.4);
  const pick = (include) => sel.pickPrompted([part, whole, everything], W, H, include, []);
  assert.equal(
    pick([
      [30, 15],
      [30, 35],
    ]),
    1,
  );
  assert.equal(pick([[30, 15]]), 0, 'one click keeps the answer the model is surest of');
});

/** A pale ring or slab on a red wall, as the photo copy the check reads. */
function scene(colourAt) {
  const w = 120,
    h = 100;
  const rgb = new Uint8Array(w * h * 3);
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const { rgb: c, on } = colourAt(i % w, Math.floor(i / w));
    rgb.set(c, i * 3);
    mask[i] = on ? 255 : 0;
  }
  return { guide: { w, h, rgb }, mask: sel.fullToPayload(mask, w, h, 0.9) };
}
const PALE = [240, 240, 238],
  RED = [170, 40, 40],
  WOOD = [138, 111, 85];

test('the hole in a letter O is opened when the wall shows through it', () => {
  const { guide, mask } = scene((x, y) => {
    const d = Math.hypot(x - 60, y - 50);
    return { rgb: d < 30 && d > 21 ? PALE : RED, on: d < 30 };
  });
  const out = sel.letteringAlternative(mask, [{ x: 0.715, y: 0.5, label: 1 }], guide);
  assert.ok(out);
  const full = sel.cropToFull(out, 120, 100);
  assert.equal(full[50 * 120 + 60], 0);
  assert.equal(full[50 * 120 + 60 + 26], 255);
});

test('a logo on a white mug stays selected, also with something of its colour beside it', () => {
  const { guide, mask } = scene((x, y) => {
    const mug = x >= 40 && x < 90 && y >= 20 && y < 85;
    const logo = Math.hypot(x - 65, y - 50) < 12;
    return { rgb: mug ? (logo ? RED : PALE) : x > 30 && x < 40 ? RED : WOOD, on: mug };
  });
  assert.equal(sel.letteringAlternative(mask, [{ x: 0.4, y: 0.3, label: 1 }], guide), null);
});

test('joining the pieces the AI found keeps soft edges', () => {
  const soft = asMask(rect(5, 5, 25, 35).map((v, i) => (v && i % W === 24 ? 90 : v)));
  const out = sel.unionCandidates([soft, asMask(rect(40, 10, 50, 20))]);
  assert.ok(out.alpha.includes(90));
  assert.equal(out.pixelCount, 19 * 30 + 100);
});
