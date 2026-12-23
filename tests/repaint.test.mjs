import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { load } from './loadApp.mjs';
import { test } from 'node:test';

const { outputFiles } = await build({
  stdin: {
    contents: `export * from './selection/paintArea'; export * from './render/repaint'; export * from './ai/maskCandidates';`,
    loader: 'ts',
    resolveDir: process.cwd() + '/src/lib',
  },
  bundle: true,
  format: 'esm',
  write: false,
});
const { dropStrays, paintInside, repaint, brightnessAt, pickInBox } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

const W = 200,
  H = 200;
/** A photo from a function giving each pixel's colour, with a little noise. */
function photo(at) {
  const d = new Uint8ClampedArray(W * H * 4);
  let s = 7;
  for (let i = 0; i < W * H; i++) {
    const c = at(i % W, (i / W) | 0);
    for (let k = 0; k < 3; k++) {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0;
      d[i * 4 + k] = c[k] + (s >>> 24) / 40 - 3;
    }
    d[i * 4 + 3] = 255;
  }
  return d;
}
const box = (x0, y0, x1, y1) => {
  const a = new Uint8Array(W * H);
  for (let y = y0; y < y1; y++) a.fill(255, y * W + x0, y * W + x1);
  return { w: W, h: H, a };
};
const within = (x, y, x0, y0, x1, y1) => x >= x0 && x < x1 && y >= y0 && y < y1;
const isHandle = (x, y) => within(x, y, 96, 90, 101, 112) || within(x, y, 96, 96, 112, 99);
const isDoor = (x, y) => within(x, y, 60, 30, 140, 180);
/** Blue, half of it in shade, with a brass handle, on a stone wall. */
const door = photo((x, y) =>
  isDoor(x, y) ? (isHandle(x, y) ? [190, 140, 90] : x < 100 ? [25, 85, 190] : [8, 32, 82]) : [215, 195, 165],
);
const share = (mask, inside) => {
  let on = 0,
    n = 0;
  for (let i = 0; i < W * H; i++) if (inside(i % W, (i / W) | 0)) (n++, (on += mask.a[i] / 255));
  return on / n;
};

test('the paint of a door is found in sun and shade, without its handle, from a sloppy outline', () => {
  for (const [name, rough] of [
    ['exact', box(60, 30, 140, 180)],
    ['too big', box(52, 22, 149, 188)],
    ['too small', box(63, 33, 137, 177)],
    ['shifted', box(63, 34, 143, 184)],
  ]) {
    const m = paintInside(rough, door, [
      { x: 0.4, y: 0.3 },
      { x: 0.6, y: 0.3 },
    ]);
    assert.ok(m?.alone, name);
    assert.ok(share(m, (x, y) => isDoor(x, y) && !isHandle(x, y)) > 0.98, `${name}: door covered`);
    assert.ok(share(m, isHandle) < 0.06, `${name}: handle free`);
    assert.ok(share(m, (x, y) => !isDoor(x, y)) < 0.002, `${name}: wall free`);
  }
});

test('where the same paint goes on outside, the outline is kept', () => {
  const car = photo((x, y) => (within(x, y, 95, 60, 105, 64) ? [30, 30, 32] : [170, 20, 25]));
  const panel = box(60, 40, 140, 150);
  const m = paintInside(panel, car);
  assert.equal(m.alone, false);
  for (let i = 0; i < W * H; i++) if (!panel.a[i]) assert.equal(m.a[i], 0);
  assert.ok(share(m, (x, y) => within(x, y, 62, 70, 138, 148)) > 0.99);
});

test('a thing without a colour of its own is left to its outline', () => {
  assert.equal(
    paintInside(
      box(60, 30, 140, 180),
      photo(() => [225, 224, 222]),
    ),
    null,
  );
  assert.equal(
    paintInside(
      box(60, 30, 140, 180),
      photo(() => [18, 18, 19]),
    ),
    null,
  );
  assert.equal(paintInside(box(0, 0, 3, 3), door), null);
});

test('repainting reaches the asked colour, whatever was there, and keeps the light', () => {
  const yellow = [234, 179, 8];
  for (const [name, lit, shade] of [
    ['dark blue', [25, 85, 190], [8, 32, 82]],
    ['white', [240, 240, 238], [120, 120, 119]],
    ['mid red', [170, 30, 30], [60, 11, 11]],
  ]) {
    const px = new Uint8ClampedArray([...lit, 255, ...shade, 255, ...lit, 0]);
    repaint(px, yellow, 1, brightnessAt(new Uint8ClampedArray([...lit, 255, ...lit, 255, ...shade, 255]), 0.6));
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(px[c] - yellow[c]) < 6, `${name}: ${[...px.slice(0, 3)]}`);
    assert.ok(px[4] < px[0] * 0.75 && px[4] > 20, `${name}: shade stays darker, ${[...px.slice(4, 7)]}`);
    assert.deepEqual([...px.slice(8, 11)], lit, 'see-through pixels are left alone');
  }
  const half = new Uint8ClampedArray([0, 0, 200, 255]);
  repaint(half, [200, 0, 0], 0, 0.1);
  assert.deepEqual([...half], [0, 0, 200, 255]);
});

test('of several answers for a box, the one that fills it wins', () => {
  const cand = (nx, ny, nw, nh, iou = 0.9) => ({
    nx,
    ny,
    nw,
    nh,
    iou,
    width: 10,
    height: 10,
    pixelCount: 100,
    alpha: new Uint8Array(100).fill(255),
  });
  const target = { x0: 0.2, y0: 0.2, x1: 0.6, y1: 0.6 };
  const whole = cand(0.21, 0.2, 0.39, 0.4),
    part = cand(0.2, 0.2, 0.1, 0.4, 0.99),
    everything = cand(0, 0, 1, 1, 0.99);
  assert.equal(pickInBox([part, everything, whole], target, [{ x: 0.5, y: 0.5 }], []), whole);
  assert.equal(pickInBox([part], target, [{ x: 0.5, y: 0.5 }], []), null);
  assert.equal(pickInBox(null, target, [], []), null);
});

test('skin next to an orange sweater is not taken for it', () => {
  const sweater = photo((x, y) =>
    within(x, y, 70, 20, 130, 100)
      ? [205, 140, 100]
      : y >= 100
        ? x < 100
          ? [195, 72, 48]
          : [120, 40, 26]
        : [140, 175, 180],
  );
  const known = box(0, 100, 200, 200);
  const m = paintInside(box(0, 60, 200, 200), sweater, [{ x: 0.3, y: 0.8 }], [{ x: 0.5, y: 0.2 }], known);
  assert.ok(share(m, (x, y) => y > 102) > 0.98);
  assert.ok(share(m, (x, y) => within(x, y, 70, 60, 130, 97)) < 0.01);
});

test('large stray pieces without a known point go, small ones stay', () => {
  const m = box(10, 10, 60, 60);
  for (const [x0, y0, x1, y1] of [
    [100, 100, 150, 150],
    [70, 10, 74, 14],
  ])
    for (let y = y0; y < y1; y++) m.a.fill(255, y * W + x0, y * W + x1);
  const out = dropStrays(m, [{ x: 0.15, y: 0.15 }]);
  assert.deepEqual([out.a[30 * W + 30], out.a[120 * W + 120], out.a[12 * W + 72]], [255, 0, 255]);
  assert.deepEqual(dropStrays(m, []).a, m.a);
});

test('several things to repaint are asked for as boxes; a door keeps its outline', async () => {
  const { requestLocation, studio } = await load(
    `export { requestLocation } from './ai/visionLocate'; export { studio } from './studio.svelte';`,
  );
  studio.settings.geminiKey = 'test';
  const asked = [];
  const good = {
    label: 'shutters',
    boxes: [
      { x0: 0.1, y0: 0.2, x1: 0.2, y1: 0.6 },
      { x0: 0.3, y0: 0.2, x1: 0.4, y1: 0.6 },
    ],
    points: [
      { x: 0.15, y: 0.4 },
      { x: 0.35, y: 0.4 },
    ],
    negativePoints: [{ x: 0.25, y: 0.4 }],
  };
  let answers = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (_, { body }) => {
    asked.push(JSON.parse(body));
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answers.shift() ?? good) }] } }] });
  };
  try {
    const picture = 'data:image/jpeg;base64,AA==';
    const shape = () => Object.keys(asked.at(-1).generationConfig.responseSchema.properties);
    const found = await requestLocation('all window shutters', 'the door', picture, undefined, true);
    assert.deepEqual(shape(), ['label', 'boxes', 'points', 'negativePoints']);
    assert.match(JSON.stringify(asked.at(-1).contents), /EXCLUDE.*the door/);
    assert.equal(found.boxes.length, 2);
    assert.equal(found.points.length, 2);
    await requestLocation('left car door', null, picture, undefined, true);
    assert.ok(shape().includes('boundary'), 'where a door ends in the same paint only its outline tells');
    await requestLocation('all window shutters', null, picture);
    assert.ok(shape().includes('boundary'), 'and so does a selection that is not about colour');

    // The same two shutters, the way different models put it
    const t = (v) => Math.round(v * 1000);
    const points = good.points.map((p) => ({ x: t(p.x), y: t(p.y) }));
    const near = good.boxes.map((b) => Object.values(b));
    const inThousandths = good.boxes.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, t(v)])));
    for (const [name, answer] of Object.entries({
      'thousandths by name': { ...good, points, boxes: inThousandths },
      'a list, left side first': { ...good, boxes: near },
      'a list in thousandths, top side first': {
        ...good,
        points,
        boxes: good.boxes.map((b) => ({ box_2d: [b.y0, b.x0, b.y1, b.x1].map(t) })),
      },
    })) {
      answers = [answer];
      const { boxes, points: at } = await requestLocation('all window shutters', null, picture, undefined, true);
      assert.deepEqual(boxes, good.boxes, name);
      assert.deepEqual(at, good.points, name);
    }

    // 50 of 1000 is the left edge. Read on its own it would be the middle of the photo
    answers = [{ ...good, points: [{ x: 50, y: 400 }] }];
    const edge = await requestLocation('the shutter', null, picture);
    assert.deepEqual(edge.points, [{ x: 0.05, y: 0.4 }]);

    // Without boxes it is asked once more
    asked.length = 0;
    answers = [{ ...good, boxes: [] }];
    const again = await requestLocation('all window shutters', null, picture, undefined, true);
    assert.equal(asked.length, 2);
    assert.equal(again.boxes.length, 2);
  } finally {
    globalThis.fetch = real;
  }
});
