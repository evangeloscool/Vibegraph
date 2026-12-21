import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { outputFiles } = await build({
  entryPoints: ['src/lib/object3d/relief.ts'],
  bundle: true,
  format: 'esm',
  write: false,
});
const { buildRelief, readRelief, inner } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

const W = 120,
  H = 80;
const make = (f) => Float32Array.from({ length: W * H }, (_, i) => f(i % W, Math.floor(i / W)));
const bar = { a: make((x, y) => (x >= 10 && x < 110 && y >= 20 && y < 60 ? 255 : 0)), w: W, h: H };

test('the nearer end of an object stands out and its outline closes', () => {
  // nearer to the right; a background far behind it that must not leak in
  const depth = { depth: make((x, y) => (bar.a[y * W + x] ? 5 + x / 20 : 0)), w: W, h: H };
  const r = buildRelief(depth, bar, W / H);
  const b = readRelief(r);
  assert.equal(b.length, r.w * r.h * 2);
  const at = (u, v) => {
    const i = (Math.floor(v * r.h) * r.w + Math.floor(u * r.w)) * 2;
    return [b[i], b[i + 1]];
  };
  const [left, thickL] = at(0.15, 0.5),
    [right] = at(0.85, 0.5);
  assert.ok(right > left + 120, `${left} → ${right}`);
  assert.ok(thickL > 60);
  assert.equal(at(0.5, 0.1)[1], 0);
  // right at the edge the depth comes from inside, not from the background
  assert.ok(Math.abs(at(0.85, 0.27)[0] - right) < 25);
});

test('flat depth still gives a rounded body', () => {
  const r = buildRelief({ depth: make(() => 1), w: W, h: H }, bar, W / H);
  const b = readRelief(r);
  const t = (u, v) => b[(Math.floor(v * r.h) * r.w + Math.floor(u * r.w)) * 2 + 1];
  assert.ok(t(0.5, 0.5) > t(0.5, 0.29) && t(0.5, 0.29) > 0);
  assert.ok(r.thick > 0.02 && r.thick < 0.3);
});

test('nothing to shape gives nothing', () => {
  assert.equal(buildRelief({ depth: make(() => 1), w: W, h: H }, { a: make(() => 0), w: W, h: H }, 1.5), null);
  assert.equal(inner(new Uint8Array(9).fill(1), 3, 3)[4], 2);
});

test('a new box around the same picture does not make it jump', async () => {
  const b = await build({ entryPoints: ['src/lib/object3d/pivot.ts'], bundle: true, format: 'esm', write: false });
  const { rePivot } = await import(
    'data:text/javascript;base64,' + Buffer.from(b.outputFiles[0].contents).toString('base64')
  );
  const W = 300,
    H = 200,
    A = { x: 0.2, y: 0.1, w: 0.4, h: 0.5 },
    B = { x: 0.3, y: 0.15, w: 0.2, h: 0.7 };
  const t = { x: 0.1, y: -0.05, scaleX: 1.6, scaleY: 0.8, rotation: 35, flipH: true, flipV: false };
  // how the compositor places a point of the photo
  const draw = (m, box, p) => {
    const cx = (box.x + box.w / 2) * W,
      cy = (box.y + box.h / 2) * H,
      a = (m.rotation * Math.PI) / 180;
    const x = (p[0] - cx) * -m.scaleX,
      y = (p[1] - cy) * m.scaleY;
    return [cx + m.x * W + x * Math.cos(a) - y * Math.sin(a), cy + m.y * H + x * Math.sin(a) + y * Math.cos(a)];
  };
  const moved = { ...t, ...rePivot(t, A, B, W / H) };
  for (const p of [
    [90, 40],
    [200, 150],
  ])
    draw(t, A, p).forEach((v, i) => assert.ok(Math.abs(v - draw(moved, B, p)[i]) < 1e-9));
});

test('getting the original view back is noticed, a really turned one is not', async () => {
  const b = await build({ entryPoints: ['src/lib/object3d/sameView.ts'], bundle: true, format: 'esm', write: false });
  const { isSameView } = await import(
    'data:text/javascript;base64,' + Buffer.from(b.outputFiles[0].contents).toString('base64')
  );
  const pic = (f) => Array.from({ length: 24 * 24 * 4 }, (_, i) => f((i >> 2) % 24, Math.floor((i >> 2) / 24)));
  // a window on the right side of a light van; turned, it sits further left and is wider
  const original = pic((x, y) => (x > 16 && x < 21 && y > 4 && y < 11 ? 40 : 230)),
    turned = pic((x, y) => (x > 7 && x < 17 && y > 4 && y < 12 ? 40 : 225));
  const noisy = (p) => p.map((v, i) => v + ((i * 7) % 9) - 4);
  assert.equal(isSameView(noisy(original), original, turned), true);
  assert.equal(isSameView(noisy(turned), original, turned), false);
  assert.equal(
    isSameView(
      pic(() => 120),
      original,
      turned,
    ),
    false,
  );
});
