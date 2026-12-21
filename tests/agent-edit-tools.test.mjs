import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';

// The pure parts, with the editor itself stubbed out
async function load(entry) {
  const { outputFiles } = await build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    write: false,
    plugins: [
      {
        name: 'app',
        setup(b) {
          b.onResolve({ filter: /\.svelte$|classicSelect$|canvasEngine$|color\/lut$/ }, ({ path }) => ({
            path,
            namespace: 'app',
          }));
          b.onLoad({ filter: /.*/, namespace: 'app' }, () => ({
            contents:
              'export const studio = {}, maskDims = null, objectMask = null, magicWand = null, maskToUrl = null, getLut = null, sampleLut = null, getPattern = null;',
            resolveDir: '.',
          }));
        },
      },
    ],
  });
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
}
const { compareLooks } = await load('src/lib/ai/visibleChange.ts');
const { mergeSettings } = await load('src/lib/ai/editTools.ts');

const look = (color, scope = null, n = 40) => ({
  w: n,
  h: n,
  scope,
  data: Uint8ClampedArray.from({ length: n * n * 4 }, (_, i) => (i % 4 === 3 ? 255 : color(i >> 2)[i % 4])),
});
const all = new Uint8Array(1600).fill(255);

test('a tint that leaves black hair black is reported as no visible change', () => {
  const black = look(() => [2, 2, 2], all);
  // only the soft edge of the hair picks up the colour
  const tinted = look((i) => (i % 20 ? [2, 0, 0] : [120, 10, 10]), all);
  const r = compareLooks(black, tinted, true);
  assert.equal(r.seen, false);
  assert.match(r.note, /5\.0% of the selected pixels/);
  assert.equal(
    compareLooks(
      black,
      look(() => [200, 20, 20], all),
      true,
    ).seen,
    true,
  );
});

test('subtle but real edits still count', () => {
  assert.equal(
    compareLooks(
      look(() => [90, 90, 90]),
      look(() => [96, 94, 92]),
    ).seen,
    true,
  );
  assert.equal(
    compareLooks(
      look(() => [90, 90, 90]),
      look(() => [90, 90, 90]),
    ).seen,
    false,
  );
  assert.equal(
    compareLooks(
      null,
      look(() => [0, 0, 0]),
    ),
    null,
  );
});

test('adjustment settings are clamped, and wrong names are named', () => {
  const base = { hue: 0, saturation: 0, colorize: false, balance: { shadows: [0, 0, 0] }, color: '#000000' };
  const wrong = [];
  assert.deepEqual(
    mergeSettings(
      base,
      { hue: 900, colorize: true, balance: { shadows: [5, -500, 0] }, color: '#ff0000' },
      'settings',
      wrong,
    ),
    { hue: 360, saturation: 0, colorize: true, balance: { shadows: [5, -100, 0] }, color: '#ff0000' },
  );
  assert.deepEqual(wrong, []);
  const out = mergeSettings(
    base,
    { hu: 5, saturation: 'lots', balance: { shadows: [1] }, color: 'red', __proto__: { x: 1 } },
    'settings',
    wrong,
  );
  assert.deepEqual(out, base);
  assert.equal(wrong.length, 4);
});
