import { build } from 'esbuild';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// Run the real store and editor operations without mounting a WebView.
const bundle = await build({
  stdin: {
    contents:
      "export {studio} from './src/lib/studio.svelte';export {filmstrip} from './src/lib/batch/filmstrip.svelte';export * from './src/lib/ai/editorCommands';",
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
  plugins: [
    {
      name: 'desktop-boundaries',
      setup(b) {
        b.onResolve({ filter: /edgeTam$|batch\/filmstrip\.svelte$|selection\/classicSelect$/ }, (args) => ({
          path: args.path.split('/').at(-1),
          namespace: 'boundary',
        }));
        b.onLoad({ filter: /.*/, namespace: 'boundary' }, () => ({
          contents:
            'export const edgeTam={},filmstrip={items:[],selected:[]},syncToSelected=()=>{filmstrip.calls++;return 1},selectionMaskUrl=()=>null,maskDims=()=>({w:64,h:64});',
        }));
      },
    },
  ],
});
const mod = { exports: {} };
const state = Object.assign((v) => v, { raw: (v) => v, snapshot: structuredClone });
new Function('module', 'exports', 'require', '$state', 'localStorage', bundle.outputFiles[0].text)(
  mod,
  mod.exports,
  createRequire(import.meta.url),
  state,
  { getItem: () => null },
);
const { studio: s, editorCommand } = mod.exports;
s.uploadedImageUrl = 'test';
s.imageDimensions = { width: 960, height: 540 };
s.pushSnapshot('Start');
const ctx = { signal: { aborted: false }, checkpointId: s.history[0].id, batchIds: [] };
const call = async (name, args) => {
  const r = await editorCommand(name, args, ctx);
  assert.ok(r?.ok, name + ' ' + r?.summary);
  return r;
};
test('editable type, shape, effects, duplicate, group, clip and mesh', async () => {
  const t = s.addTextLayer();
  await call('edit_text', { id: t.id, patch: { text: 'Corn', tracking: 40, glow: true } });
  assert.equal(s.activeText.glow.on, true);
  const { layerId } = await call('vector_shape', { kind: 'rect', from: [0.1, 0.2], to: [0.5, 0.6] });
  await call('layer_style', { layerId, effect: 'stroke', size: 5 });
  assert.equal(s.activeLayer.style.stroke.size, 5);
  await call('warp_layer', {
    layerId,
    points: [
      [0.1, 0.2],
      [0.6, 0.2],
      [0.5, 0.6],
      [0.1, 0.6],
    ],
  });
  assert.equal(s.activeLayer.transform.mesh.n, 1);
  await call('layer_structure', { op: 'duplicate', ids: [layerId] });
  const other = s.activeLayerId;
  assert.notEqual(other, layerId);
  await call('layer_structure', { op: 'clip', ids: [other] });
  assert.ok(s.activeLayer.clip);
  await call('layer_structure', { op: 'group', ids: [layerId, other] });
  assert.ok(s.layers.some((l) => l.kind === 'group'));
});
test('retouch, liquify, gradient endpoints, curves and rollback', async () => {
  await call('retouch_path', { mode: 'clone', source: [0.3, 0.3], points: [[0.1, 0.1]], radius: 0.02 });
  assert.ok(Math.abs(s.retouchSpots[0].dx - 0.2) < 1e-6);
  await call('liquify_path', {
    mode: 'push',
    points: [
      [0.4, 0.4],
      [0.5, 0.5],
    ],
    radius: 0.1,
    strength: 0.8,
  });
  assert.ok(s.liquify.dx.some(Boolean));
  s.addFillLayer({ type: 'gradient', color: '#112233', color2: '#445566' });
  await call('edit_gradient', { layerId: s.activeLayerId, color: '#1155ff', from: [0, 0.5], to: [1, 0.5] });
  assert.equal(s.activeLayer.fill.color, '#1155ff');
  await call('channel_curve', {
    channel: 'r',
    points: [
      [0, 0],
      [0.5, 0.7],
      [1, 1],
    ],
  });
  assert.equal(s.activeLayer.adjust.curves.r[1].y, 0.7);
  await call('history_action', { op: 'undo' });
  assert.equal(s.layers.at(-1).kind, 'fill');
  await call('history_action', { op: 'redo' });
  assert.equal(s.layers.at(-1).kind, 'adjust');
  await call('history_action', { op: 'rollback' });
  assert.equal(s.layers.length, 0);
  assert.equal(s.retouchSpots.length, 0);
});
test('invalid targets, shapes, batch, strokes and curves leave history unchanged', async () => {
  const before = s.history;
  for (const [name, args] of Object.entries({
    batch_sync: { ids: ['unselected'] },
    layer_style: { layerId: 'missing', effect: 'stroke' },
    channel_curve: {
      channel: 'b',
      points: [
        [0.9, 0.1],
        [0.1, 0.7],
      ],
    },
    vector_shape: { kind: 'star', from: [0, 0], to: [0, 0] },
    brush_stroke: { mode: 'eraser', points: [[0.4, 0.5]], size: 20 },
    puppet_warp: { layerId: 'missing', pins: [] },
    sample_pixel: { point: [1.2, 0] },
  }))
    assert.equal((await editorCommand(name, args, ctx)).ok, false);
  assert.equal(s.history, before);
});

test('puppet pins update a raster mesh', async () => {
  const l = s.addLayer({
    name: 'Cutout',
    kind: 'cutout',
    imageUrl: 'test',
    maskEnabled: false,
    maskDataUrl: null,
    opacity: 100,
    blendMode: 'source-over',
    visible: true,
  });
  await call('puppet_warp', {
    layerId: l.id,
    pins: [
      [0.2, 0.2, 0.2, 0.2],
      [0.7, 0.7, 0.8, 0.65],
    ],
  });
  assert.equal(s.activeLayer.transform.puppet.pins.length, 2);
});
test('brush save, erasing, history and sampling use the canvas boundary', async () => {
  // Simulate only the browser drawing API and async PNG encoder. No pixel-quality assertion.
  let saved = 0;
  const ctx2d = new Proxy(
    { createRadialGradient: () => ({ addColorStop() {} }), getImageData: () => ({ data: [15, 30, 45, 255] }) },
    { get: (obj, key) => obj[key] ?? (() => {}) },
  );
  const canvas = () => ({
    width: 64,
    height: 64,
    getContext: () => ctx2d,
    toDataURL: () => 'blank',
    toBlob: (cb) => setTimeout(() => cb(new Blob(['stroke'])), 3),
  });
  globalThis.document = { createElement: canvas };
  globalThis.Image = class {
    width = 64;
    height = 64;
    set src(v) {
      queueMicrotask(() => this.onload?.());
    }
    async decode() {}
  };
  globalThis.FileReader = class {
    readAsDataURL() {
      this.result = 'saved-' + ++saved;
      this.onload();
    }
  };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  s.renderPixelLayer = canvas;
  s.getCanvasDataUrl = () => 'image';
  s.activeLayerId = null;
  for (const mode of ['brush', 'eraser', 'history']) {
    await call('brush_stroke', {
      mode,
      points: [
        [0.3, 0.3],
        [0.35, 0.35],
      ],
      size: 20,
    });
    if (mode !== 'history') assert.equal(s.activeLayer.imageUrl, 'saved-' + saved);
    else assert.ok(s.activeLayer.paintSource);
  }
  assert.equal(saved, 2);
  assert.match((await call('sample_pixel', { point: [0.5, 0.5] })).summary, /#0f1e2d/);
});

test('batch dispatch requires the same selected destination IDs at planning and execution', async () => {
  const strip = mod.exports.filmstrip;
  Object.assign(strip, {
    activeId: 'a',
    selected: ['a', 'b'],
    items: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    syncGroups: ['light'],
    calls: 0,
  });
  const batch = { ...ctx, batchIds: ['b'] };
  const run = (ids) => editorCommand('batch_sync', { ids }, batch);
  assert.ok((await run(['b'])).ok);
  assert.equal(strip.calls, 1);
  strip.selected = ['a', 'c'];
  assert.equal((await run(['b'])).ok, false);
  assert.equal((await run(['c'])).ok, false);
  assert.equal(strip.calls, 1);
});
