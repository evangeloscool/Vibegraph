// The photo at the sharpness of the screen: how big it is drawn, which part of it, and when.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const canvas = () => ({
  width: 0,
  height: 0,
  getContext: () => ({
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    clearRect() {},
    drawImage() {},
    putImageData() {},
  }),
});
globalThis.document = { createElement: canvas };
globalThis.ImageData = class {
  constructor(data, width, height) {
    Object.assign(this, { data, width, height });
  }
};
/** Effects take as long as the test wants. */
const workers = [];
globalThis.Worker = class {
  constructor() {
    this.jobs = [];
    workers.push(this);
  }
  postMessage(job) {
    this.jobs.push(job);
  }
  finish() {
    const job = this.jobs.shift();
    this.onmessage({ data: { id: job.id, data: job.data } });
  }
  terminate() {
    this.ended = true;
  }
};
const { load } = await import('./loadApp.mjs');
const { fitWidth, sharpWidth, visiblePart, regionFor, covers, sharpPicture } = await load(`
  export * from './render/sharpSize';
  export { sharpPicture } from './render/sharpPicture.svelte';
`);
const settle = (ms = 260) => new Promise((r) => setTimeout(r, ms));

test('at Fit the stage covers whole screen pixels, whatever the scaling', () => {
  for (const dpr of [1, 1.25, 1.5, 1.75, 2])
    for (const board of [700, 1063, 1464.5, 2100]) {
      const css = fitWidth(board, 900, 6000, 1, dpr);
      const px = css * dpr;
      assert.ok(Math.abs(px / 6 - Math.round(px / 6)) < 1e-6, `${dpr} ${board}: ${px}`);
      assert.ok(css <= Math.min(board, 1350) + 1e-6 && css > Math.min(board, 1350) - 6);
    }
  assert.equal(fitWidth(2100, 2000, 619, 0.67, 1), 960, 'a small photo is not blown up');
});

test('it is drawn as big as it is on screen, within what the photo and the computer have', () => {
  assert.equal(sharpWidth(1440, 6000, 1, 4), 1440);
  assert.equal(sharpWidth(9000, 6000, 1, 4), 6000, 'not past the pixels of the photo');
  assert.equal(sharpWidth(1500, 619, 0.67, 4), 1500, 'text on a small photo is still sharp');
  const slow = sharpWidth(6000, 6000, 1, 100);
  assert.ok(slow < 2600 && slow >= 1500, `a slow computer gets less, but never too little: ${slow}`);
  assert.equal(sharpWidth(6000, 6000, 1, 1e6), 1500);
  for (const w of [1441, 2222, 3001]) assert.equal(sharpWidth(w, 9000, 1, 4) % 3, 0, 'the height is whole too');
});

test('only what is on screen is drawn, with room to move', () => {
  assert.equal(visiblePart(2000, 0, 960, 640, 1500, 900), null);
  assert.deepEqual(visiblePart(100, 100, 960, 640, 1500, 900), { x: 0, y: 0, w: 1, h: 1 });
  const seen = visiblePart(-1500, -1000, 4500, 3000, 1500, 1000);
  const region = regionFor(seen, 4500);
  assert.ok(region.w < 2600 && region.h < 1800, 'a part of it');
  assert.ok(covers(region, 4500, seen));
  assert.ok(covers(region, 4500, { ...seen, x: seen.x + 0.05 }), 'a small move needs no new picture');
  assert.ok(!covers(region, 4500, { ...seen, x: seen.x + 0.3 }));
});

let calls, view, fx, version, slow, picture;
beforeEach(() => {
  picture?.clear();
  calls = [];
  workers.length = 0;
  view = { onScreen: 1440, seen: { x: 0, y: 0, w: 1, h: 1 }, photoW: 6000, photoShare: 1 };
  fx = null;
  version = 1;
  slow = false;
  picture = sharpPicture({
    view: () => view,
    sourceKey: () => String(version),
    source: () => calls.push('source'),
    effects: () => fx && { key: fx, at: { x: 0, y: 0, w: 4, h: 4 }, stack: [], masks: () => [] },
    look: () => calls.push('look'),
    show: () => calls.push('show'),
    slow: () => slow,
  });
  picture.screen = canvas();
});

test('it follows a slider without a gap once it is there', async () => {
  picture.update(true);
  assert.equal(picture.visible, false, 'the preview shows until it is ready');
  await settle();
  assert.deepEqual([picture.visible, picture.width], [true, 1440]);
  calls.length = 0;
  picture.update(true);
  assert.deepEqual(calls, ['look', 'show'], 'at once, and the photo itself is not drawn again');
  assert.equal(picture.visible, true);
  calls.length = 0;
  picture.update(false);
  await settle();
  assert.deepEqual(calls, [], 'nothing changed');
});

test('while zooming or moving, the old picture stays until the new one is ready', async () => {
  picture.update(true);
  await settle();
  view = { ...view, onScreen: 4320, seen: { x: 0.4, y: 0.4, w: 0.3, h: 0.3 } };
  picture.update(false);
  assert.deepEqual([picture.visible, picture.width], [true, 1440]);
  await settle();
  assert.equal(picture.width, 4320);
});

test('anything slow waits for a pause, and out-of-date work is dropped', async () => {
  slow = true;
  picture.update(true);
  await settle();
  picture.update(true);
  assert.equal(picture.visible, false);
  fx = 'bloom 10';
  picture.update(true);
  await settle();
  assert.equal(workers[0].jobs.length, 1);
  fx = 'bloom 20';
  picture.update(true);
  await settle();
  assert.ok(workers[0].ended, 'the first one is not finished for nothing');
  assert.equal(picture.visible, false);
  workers[1].finish();
  await settle(20);
  assert.equal(picture.visible, true);
  slow = false;
  calls.length = 0;
  picture.update(true);
  assert.deepEqual(calls, ['look', 'show'], 'the effect is remembered when only the light changes');
  version++;
  picture.update(true);
  assert.equal(picture.visible, false, 'another photo or layer: everything again');
});

test('without anything to show it is gone', async () => {
  picture.update(true);
  await settle();
  view = null;
  picture.update(false);
  assert.equal(picture.visible, false);
});
