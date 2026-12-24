import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './util/pictureCache'; export { stackKey, runStack } from './effects/filters';",
    loader: 'ts',
    resolveDir: process.cwd() + '/src/lib',
  },
  bundle: true,
  format: 'esm',
  write: false,
});
const { PictureCache, stackKey } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

test('a picture cache frees the longest unused pictures and never one in use', () => {
  const cache = new PictureCache(30, () => 10);
  for (const k of ['a', 'b', 'c', 'd', 'e', 'f']) cache.set(k, k);
  cache.get('b'); // used again: now the newest
  cache.release(['a']);
  assert.deepEqual(
    ['a', 'b', 'c', 'd', 'e', 'f'].filter((k) => cache.has(k)),
    ['a', 'b', 'e', 'f'],
  );
  cache.release(['a', null, undefined], false);
  assert.deepEqual(
    ['a', 'b', 'e', 'f'].filter((k) => cache.has(k)),
    ['a'],
  );
});

test('changing any single pixel makes the effects run again', () => {
  const fx = [{ uid: '1', tool: 'median', enabled: true, params: {}, opacity: 100, target: 'photo', objectId: null }];
  const w = 200,
    h = 100;
  const photo = new Uint8ClampedArray(w * h * 4).fill(120);
  const keys = new Set([stackKey(photo, w, h, fx)]);
  for (let i = 0; i < photo.length; i += 397) {
    photo[i]++;
    keys.add(stackKey(photo, w, h, fx));
    photo[i]--;
  }
  assert.equal(keys.size, 1 + Math.ceil(photo.length / 397));
  assert.ok(keys.has(stackKey(photo, w, h, fx)));
  assert.ok(!keys.has(stackKey(photo, w, h, [{ ...fx[0], params: { radius: 5 } }])));
});
