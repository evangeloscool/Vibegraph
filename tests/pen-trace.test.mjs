import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { outputFiles } = await build({
  entryPoints: ['src/lib/selection/penTrace.ts'],
  bundle: true,
  format: 'esm',
  write: false,
});
const { traceOutline, fitPath, findCorners } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

// Repeatable "randomness", so a failure can be looked into
function random(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}
const W = 900,
  H = 600;
const inPoly = (poly, x, y) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i],
      [bx, by] = poly[j];
    if (ay > y !== by > y && x < ax + ((bx - ax) * (y - ay)) / (by - ay)) inside = !inside;
  }
  return inside;
};
/** A noisy photo of one shape on an uneven background. */
function photo(inside, seed, contrast = 60) {
  const r = random(seed);
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let cover = 0;
      for (const dx of [0.25, 0.75]) for (const dy of [0.25, 0.75]) if (inside(x + dx, y + dy)) cover += 0.25;
      const base = 90 + 25 * Math.sin(x / 130) + 15 * Math.cos(y / 90) + (r() - 0.5) * 24;
      const i = (y * W + x) * 4;
      data[i] = base + cover * contrast;
      data[i + 1] = base + cover * contrast * 0.4;
      data[i + 2] = base - cover * contrast * 0.5;
      data[i + 3] = 255;
    }
  return { data, w: W, h: H };
}
const flatten = (path, steps = 24) =>
  path.nodes.flatMap((a, i) => {
    const b = path.nodes[(i + 1) % path.nodes.length];
    const p = [
      [a.x, a.y],
      [a.ox ?? a.x, a.oy ?? a.y],
      [b.ix ?? b.x, b.iy ?? b.y],
      [b.x, b.y],
    ];
    return Array.from({ length: steps }, (_, k) => {
      const t = k / steps,
        s = 1 - t;
      const at = (c) => s ** 3 * p[0][c] + 3 * s * s * t * p[1][c] + 3 * s * t * t * p[2][c] + t ** 3 * p[3][c];
      return [at(0) * W, at(1) * H];
    });
  });
function overlap(poly, inside) {
  let both = 0,
    either = 0;
  for (let y = 0.5; y < H; y++) {
    // where this row enters and leaves the polygon
    const cuts = [];
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [ax, ay] = poly[i],
        [bx, by] = poly[j];
      if (ay > y !== by > y) cuts.push(ax + ((bx - ax) * (y - ay)) / (by - ay));
    }
    cuts.sort((a, b) => a - b);
    for (let x = 0.5, k = 0; x < W; x++) {
      while (k < cuts.length && cuts[k] <= x) k++;
      const a = k % 2 === 1,
        b = inside(x, y);
      if (a && b) both++;
      if (a || b) either++;
    }
  }
  return both / either;
}
/** What a vision model gives: points near the edge, off by up to about 1% of the photo. */
const rough = (pts, seed, off = 9) => {
  const r = random(seed);
  return pts.map(([x, y]) => ({ x: (x + (r() - 0.5) * 2 * off) / W, y: (y + (r() - 0.5) * 2 * off) / H }));
};

const van = [
  [150, 190],
  [560, 180],
  [690, 300],
  [760, 330],
  [760, 450],
  [150, 460],
];
const ring = (n, cx, cy, rx, ry) =>
  Array.from({ length: n }, (_, i) => [
    cx + rx * Math.cos((i * 2 * Math.PI) / n),
    cy + ry * Math.sin((i * 2 * Math.PI) / n),
  ]);
const oval = (x, y) => ((x - 450) / 240) ** 2 + ((y - 300) / 170) ** 2 <= 1;
const tab = (x, y) => {
  // a screen with rounded corners
  const r = 40,
    dx = Math.max(250 + r - x, 0, x - (650 - r)),
    dy = Math.max(150 + r - y, 0, y - (430 - r));
  return dx * dx + dy * dy <= r * r;
};
const tabPts = [
  [290, 150],
  [450, 150],
  [610, 150],
  [638, 162],
  [650, 190],
  [650, 390],
  [638, 418],
  [610, 430],
  [450, 430],
  [290, 430],
  [262, 418],
  [250, 390],
  [250, 190],
  [262, 162],
];

for (const [name, inside, pts, best, most] of [
  ['hard corners', (x, y) => inPoly(van, x, y), van, 0.992, 12],
  ['a curve', oval, ring(10, 450, 300, 240, 170), 0.992, 12],
  ['rounded corners', tab, tabPts, 0.992, 26],
]) {
  test(`rough points become a precise path: ${name}`, () => {
    for (let seed = 1; seed <= 5; seed++) {
      const points = rough(pts, seed);
      const before = overlap(
        points.map((p) => [p.x * W, p.y * H]),
        inside,
      );
      const out = traceOutline(points, photo(inside, seed));
      const after = overlap(flatten(out.path), inside);
      if (process.env.SHOW)
        console.log(
          name,
          seed,
          before.toFixed(3),
          '→',
          after.toFixed(4),
          out.path.nodes.length,
          out.support.toFixed(2),
          JSON.stringify(out.weak),
        );
      assert.ok(after >= best, `seed ${seed}: ${before.toFixed(3)} → ${after.toFixed(4)}`);
      assert.ok(out.path.nodes.length <= most, `seed ${seed}: ${out.path.nodes.length} points`);
      assert.ok(out.support > 0.9);
    }
  });
}

test('a side without a visible edge is reported, not invented', () => {
  // the right half of the shape has the background's own colour
  const inside = (x, y) => inPoly(van, x, y) && x < 420;
  const out = traceOutline(
    van.map(([x, y]) => ({ x: x / W, y: y / H })),
    photo(inside, 3),
  );
  if (process.env.SHOW) console.log(out.support, out.weak);
  assert.ok(out.support < 0.8);
  assert.ok(out.weak[0].x > 0.45 && out.weak[0].length > 0.2);
  // and the outline stays near the points that were given
  assert.ok(overlap(flatten(out.path), (x, y) => inPoly(van, x, y)) > 0.93);
});

test('another mask of the object decides between two parallel edges', () => {
  const outer = (x, y) => x > 200 && x < 700 && y > 150 && y < 450;
  const inner = (x, y) => x > 212 && x < 688 && y > 162 && y < 438;
  const img = photo(outer, 4, 70);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inner(x, y)) img.data[(y * W + x) * 4 + 2] = 220;
  const pts = [
    [206, 156],
    [694, 156],
    [694, 444],
    [206, 444],
  ].map(([x, y]) => ({ x: x / W, y: y / H }));
  for (const want of [outer, inner]) {
    const prior = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (want(x, y)) prior[y * W + x] = 255;
    assert.ok(overlap(flatten(traceOutline(pts, img, { prior }).path), want) > 0.985);
  }
});

test('pixel outlines become few points and keep their corners', () => {
  const loop = [];
  for (let x = 100; x < 500; x++) loop.push([x, 100]);
  for (let y = 100; y < 400; y++) loop.push([500, y]);
  for (let x = 500; x > 100; x--) loop.push([x, 400]);
  for (let y = 400; y > 100; y--) loop.push([100, y]);
  const box = fitPath(loop, W, H, 0.8);
  assert.equal(box.nodes.length, 4);
  assert.ok(box.nodes.every((n) => n.ix == null && n.ox == null));
});

test('corners can be forced or forbidden', () => {
  const pts = ring(8, 450, 300, 200, 200).map(([x, y]) => ({ x: x / W, y: y / H }));
  assert.equal(findCorners(pts, W, H).filter(Boolean).length, 0);
  pts[2].corner = true;
  assert.equal(findCorners(pts, W, H).filter(Boolean).length, 1);
});

test('degenerate input gives nothing instead of a broken path', () => {
  const img = photo(() => false, 1);
  assert.equal(
    traceOutline(
      [
        { x: 0.1, y: 0.1 },
        { x: 0.2, y: 0.2 },
      ],
      img,
    ),
    null,
  );
  assert.equal(
    traceOutline(
      [
        { x: 0.1, y: 0.1 },
        { x: 0.2, y: 0.2 },
        { x: 0.3, y: 0.3 },
      ],
      img,
    ),
    null,
  );
});
