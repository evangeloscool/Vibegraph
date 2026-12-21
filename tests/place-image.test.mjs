import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { outputFiles } = await build({
  entryPoints: ['src/lib/layers/placeImage.ts'],
  bundle: true,
  format: 'esm',
  write: false,
  plugins: [
    {
      name: 'app',
      setup(b) {
        b.onResolve({ filter: /^\.\.?\// }, ({ path, kind }) =>
          kind === 'entry-point' ? undefined : { path, namespace: 'app' },
        );
        b.onLoad({ filter: /.*/, namespace: 'app' }, () => ({
          contents:
            'export const studio = {}, displayToContent = null, STAGE_W = 960, STAGE_H = 640, layerScope = null;',
        }));
      },
    },
  ],
});
const { startScale, keepInside } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

test('a pasted picture keeps its size when there is room, and never hides the photo unless it matches it', () => {
  assert.equal(startScale(200, 100, 2400, 1700), 1);
  const s = startScale(4000, 1000, 2000, 1500);
  assert.ok(Math.abs(4000 * s - 1500) < 1e-9);
  assert.equal(startScale(4800, 3400, 2400, 1700), 0.5);
});
test('a picture dropped at the edge stays whole', () => {
  assert.equal(keepInside(5, 100, 1000), 100);
  assert.equal(keepInside(990, 100, 1000), 900);
  assert.equal(keepInside(400, 100, 1000), 400);
  assert.equal(keepInside(0, 600, 1000), 500);
});
