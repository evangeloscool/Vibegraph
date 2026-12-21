import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const panels = readFileSync('src/lib/ai/panels.ts', 'utf8');
const lib = readFileSync('src/lib/openui/library.ts', 'utf8');
const { outputFiles } = await build({
  stdin: {
    contents: [
      "import { fitsScope } from '../ai/editScope';",
      "export * from '../text/surfaceMotion';",
      "export { squareToQuad } from '../layers/freeTransform';",
      "export * from '../ai/intent';",
      "export * from '../retouch/portrait';",
      "export * from '../ai/gradient';",
      "export * from '../ai/inpaintAlpha';",
      "export * from '../retouch/liquify';",
      "export * from '../util/geometry';",
      "import { createParser } from '@openuidev/lang-core';",
      lib.slice(0, lib.indexOf('import { describeTools')).replace('@openuidev/svelte-lang', '@openuidev/lang-core'),
      lib.slice(
        lib.indexOf('export const vibegraphLibrary'),
        lib.indexOf('\n});', lib.indexOf('export const vibegraphLibrary')) + 4,
      ),
      panels.match(/export function validPanel[\s\S]+?\n}/)[0],
      panels.match(/export const surfaceProgram =\s*.+/)[0],
      panels.match(/export const localLooks =\s*.+/)[0],
    ].join('\n'),
    loader: 'ts',
    resolveDir: process.cwd() + '/src/lib/openui',
  },
  plugins: [
    {
      name: 'schemas',
      setup(b) {
        b.onLoad({ filter: /\.svelte$/ }, ({ path }) => ({
          contents:
            readFileSync(path, 'utf8').match(/<script module lang="ts">([\s\S]*?)<\/script>/)[1] +
            '\nexport default ()=>{};',
          loader: 'ts',
        }));
      },
    },
  ],
  bundle: true,
  format: 'esm',
  write: false,
  platform: 'browser',
  minify: true,
});
const {
  applyPortrait,
  hasPortrait,
  previewProgram,
  hasInstruction,
  resolveEditAction,
  gradientFill,
  gradientStops,
  movedOffset,
  arcCoordinate,
  squareToQuad,
  inpaintAlpha,
  emptyField,
  applyDab,
  isEmptyField,
  validPanel,
  surfaceProgram,
  localLooks,
  promptScore,
  validSurface,
} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
test('real OpenUI mixer and invalid panels', () => {
  assert.ok(validPanel(localLooks));
  assert.ok(validPanel(surfaceProgram));
  assert.ok(validPanel('root = Console("Check","",[x])\nx = LookLab([{"name":"Light","values":{"exposure":12}}])'));
  assert.ok(!validPanel('root = Console("Test","",[missing])'));
  assert.ok(!validPanel('root = Console("Test","",[x])\nx = MissingControl()'));
  assert.ok(!validPanel('root = Console('));
});
test('surface winding and degeneracy', () => {
  const q = { tl: [0, 0], tr: [1, 0], br: [0.85, 0.9], bl: [0.2, 0.7] };
  assert.ok(validSurface(q));
  assert.ok(!validSurface({ ...q, br: q.tl }));
  assert.ok(!validSurface({ ...q, bl: q.br, br: q.bl }));
});
test('mask ranking respects positive and negative clicks within crop', () => {
  const m = { width: 2, height: 1, nx: 0.5, ny: 0.5, iou: 0.8, alpha: new Uint8Array([255, 0]) };
  const score = (x) => promptScore(x, 10, 10, [[5, 5]], [[6, 5]]);
  assert.ok(score(m) > score({ ...m, iou: 0.98, alpha: [255, 255] }));
  assert.ok(score(m) > score({ ...m, iou: 0.97, alpha: [0, 0] }));
});

test('generated local controls reject global and wrong-object actions', () => {
  const panel = (child) => 'root = Console("Mask","",[sec])\nsec = Section("Local","",[x])\nx = ' + child;
  const obj = { objectId: 'door' };
  assert.ok(validPanel(panel('ObjectSlider("brightness","Brightness",-50,50)'), obj));
  assert.ok(validPanel(panel('FilterTool("blur",{},"object")'), obj));
  assert.ok(!validPanel(panel('FilterTool("blur",{},"photo")'), obj));
  assert.ok(!validPanel(panel('ObjectScope("wheel","Wrong")'), obj));
  assert.ok(!validPanel(panel('ToneSlider("contrast","Contrast",-100,100)'), obj));
  assert.ok(!validPanel(panel('ToneSlider("contrast","Contrast",-100,100)'), 'paint'));
  assert.ok(validPanel(lib.split('inpaint: ' + String.fromCharCode(96))[1].split(String.fromCharCode(96))[0], 'paint'));
});

test('all six Liquify modes produce local, immutable changes', () => {
  const field = emptyField(1.5);
  const dab = { u: 0.5, v: 0.5, radius: 0.2, strength: 0.8, du: 0.05, dv: 0.04 };
  for (const mode of ['push', 'twirl', 'pucker', 'bloat', 'smooth', 'restore']) {
    const base = ['smooth', 'restore'].includes(mode) ? applyDab(field, { ...dab, mode: 'push' }, 1.5) : field;
    const before = base.dx.slice();
    const next = applyDab(base, { ...dab, mode }, 1.5);
    assert.deepEqual(base.dx, before);
    assert.notDeepEqual(next.dx, before);
    assert.equal(next.dx[0], 0);
    assert.ok(next.dx.every(Number.isFinite) && next.dy.every(Number.isFinite));
  }
  assert.ok(isEmptyField(field));
});

test('opaque provider masks become local alpha without exposing black pixels', () => {
  const pixels = Uint8ClampedArray.of(0, 0, 0, 255, 255, 255, 255, 255, 128, 128, 128, 255, 255, 255, 255, 0);
  inpaintAlpha(pixels);
  assert.deepEqual([...pixels.filter((_, i) => i % 4 === 3)], [0, 255, 128, 0]);
  assert.throws(() => inpaintAlpha(Uint8ClampedArray.of(0, 0, 0, 255)), /Empty/);
});

test('surface drag follows perspective without resizing or moving the pinned quad', () => {
  const quad = { tl: [0.1, 0.2], tr: [0.96, 0.28], br: [0.88, 0.65], bl: [0.1, 0.8] };
  const original = structuredClone(quad);
  const m = squareToQuad([quad.tl, quad.tr, quad.br, quad.bl]);
  const point = (u, v) => [0, 3].map((i) => (m[i] * u + m[i + 1] * v + m[i + 2]) / (m[6] * u + m[7] * v + m[8]));
  const start = point(0.5, 0.5),
    end = point(0.8, 0.4);
  const offset = movedOffset({ quad }, start, end);
  assert.ok(Math.abs(offset[0] - 0.3) < 1e-8 && Math.abs(offset[1] + 0.1) < 1e-8);
  const back = movedOffset({ quad, offset }, end, start);
  assert.ok(back.every((x) => Math.abs(x) < 1e-8));
  assert.equal(movedOffset({ quad, offset }, start, [2, 0.5])[0], 0.5);
  assert.deepEqual(quad, original);
});
test('cylindrical drag tracks the pointer and foreshortens near the rim', () => {
  const quad = { tl: [0, 0], tr: [1, 0], br: [1, 1], bl: [0, 1] };
  const wrap = 1.15;
  const [du, dv] = movedOffset({ quad, wrap, curve: 0.1 }, [0.5, 0.5], [0.9, 0.5]);
  assert.ok(Math.abs(du - (arcCoordinate(0.9, wrap) - 0.5)) < 1e-8);
  assert.ok(Math.abs(dv - 0.064) < 1e-8);
  assert.ok(
    arcCoordinate(0.95, wrap) - arcCoordinate(0.85, wrap) > arcCoordinate(0.55, wrap) - arcCoordinate(0.45, wrap),
  );
});

test('watercolour recolouring keeps the requested gradient stop order and direction', () => {
  const stops = gradientStops('keep the bg but change color to a gradient pink to yellow');
  assert.deepEqual(stops, { color: '#ec4899', color2: '#eab308' });
  const f = gradientFill(stops);
  assert.deepEqual([f.type, f.gradient, f.x0, f.y0, f.x1, f.y1], ['gradient', 'linear', 0, 0.5, 1, 0.5]);
  const vertical = gradientFill({ ...gradientStops('gradient #ffaa00 to blue'), angle: 90 });
  assert.equal(vertical.y0, 0);
  assert.equal(vertical.y1, 1);
  assert.equal(vertical.color, '#ffaa00');
  assert.equal(gradientFill({ ...stops, color: 'invalid' }), null);
  assert.equal(gradientStops('change the background to pink'), null);
});

test('generation fallback needs no English command and keeps the selected region', () => {
  for (const goal of [
    '\u039a\u03ac\u03bd\u03b5 \u03c4\u03bf \u03c6\u03cc\u03bd\u03c4\u03bf \u03c1\u03bf\u03b6',
    '\u96ea',
    '\u062b\u0644\u062c',
    'une ambiance hivernale',
  ]) {
    assert.ok(hasInstruction(goal));
    const result = resolveEditAction('no_matching_tool', {}, goal, false);
    assert.equal(result.action, 'generative_image_edit');
    assert.equal(result.args.prompt, goal);
    assert.equal(result.args.mode, 'direct-edit');
    assert.equal(resolveEditAction('generative_image_edit', { mode: 'replace-bg' }, goal, true).args.mode, 'inpaint');
    assert.equal(resolveEditAction('gradient_recolor', {}, goal, true).action, 'gradient_recolor');
  }
  assert.ok(!hasInstruction(' ... '));
});

test('masked portrait controls and a preview-only LookLab parse in OpenUI', () => {
  for (const key of ['shadows', 'skinSmoothing', 'teethWhitening']) {
    assert.ok(validPanel('root = Console("Mask","",[x])\nx = ObjectSlider("' + key + '","Test",0,100)'));
  }
  const looks = [
    { name: 'Warm', values: { warmth: 20 } },
    { name: 'Cool', values: { warmth: -20 } },
    { name: 'Φως', values: { shadows: 18, invalid: 10 } },
  ];
  const program = previewProgram(looks, localLooks);
  assert.notEqual(program, localLooks);
  assert.ok(validPanel(program));
  assert.doesNotMatch(program, /invalid|ToneSlider|ObjectSlider/);
  assert.equal(previewProgram(looks.slice(0, 2), localLooks), localLooks);
});
test('face shadows preserve highlights, transparent pixels and alpha', () => {
  const data = Uint8ClampedArray.from([60, 60, 60, 255, 235, 235, 235, 255, 70, 70, 70, 0]);
  const before = data.slice();
  assert.equal(hasPortrait({}), false);
  applyPortrait({ data, width: 3, height: 1 }, { shadows: 40 }, 1);
  assert.ok(data[0] > before[0]);
  assert.deepEqual(data.slice(3), before.slice(3));
});
test('yellow reduction leaves red lips, neutrals and blue unchanged', () => {
  const data = Uint8ClampedArray.from([225, 217, 180, 255, 190, 85, 87, 255, 225, 225, 225, 255, 150, 185, 225, 255]);
  const before = data.slice();
  applyPortrait({ data, width: 4, height: 1 }, { teethWhitening: 50 }, 1);
  assert.ok(data[2] > 180 && data[2] <= data[1]);
  assert.deepEqual(data.slice(3), before.slice(3));
});
test('skin smoothing modifies skin detail but keeps a dark lash and alpha', () => {
  const data = new Uint8ClampedArray(32 * 32 * 4);
  for (let i = 0; i < 1024; i++) data.set([195 + (i % 7), 146 + (i % 7), 126, 255], i * 4);
  data.set([12, 10, 8, 255], 512 * 4);
  const before = data.slice();
  applyPortrait({ data, width: 32, height: 32 }, { skinSmoothing: 50 }, 1);
  assert.notDeepEqual(data, before);
  assert.deepEqual(data.slice(2048, 2052), before.slice(2048, 2052));
  assert.ok(data.every((v, i) => i % 4 !== 3 || v === 255));
});

test('every link in the privacy notice can be opened from the app', () => {
  const links = [...readFileSync('PRIVACY.md', 'utf8').matchAll(/\]\((https:[^)]+)\)/g)].map((m) => m[1]);
  const allowed = readFileSync('src-tauri/src/keys.rs', 'utf8');
  assert.ok(links.length > 3);
  for (const url of links) assert.ok(allowed.includes(`"${url}"`), url);
});
