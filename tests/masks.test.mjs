import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const { outputFiles } = await build({
  entryPoints: ['src/lib/selection/maskMath.ts'],
  bundle: true,
  format: 'esm',
  write: false,
});
const { combine, nextName, urlTag } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);
const mask = (...a) => ({ w: a.length, h: 1, a: Uint8Array.from(a) });

test('masks combine without losing soft edges or changing their inputs', () => {
  const base = mask(0, 128, 255, 255);
  const next = mask(255, 64, 128, 0);
  assert.deepEqual([...combine(base, next, 'add').a], [255, 128, 255, 255]);
  assert.deepEqual([...combine(base, next, 'subtract').a], [0, 96, 127, 255]);
  assert.deepEqual([...combine(base, next, 'intersect').a], [0, 64, 128, 0]);
  assert.equal(combine(base, next, 'new'), next);
  assert.equal(combine(null, next, 'subtract'), next);
  assert.deepEqual([...base.a], [0, 128, 255, 255]);
});

test('mask names use the next free number', () => {
  assert.equal(nextName('Brush', []), 'Brush 1');
  assert.equal(nextName('Brush', ['Brush 1', 'Brush 4', 'Brush strokes', 'Sky']), 'Brush 5');
});

test('a mask fingerprint changes with the image', () => {
  assert.equal(urlTag(undefined), '');
  assert.notEqual(urlTag('data:image/png;base64,AAAA'), urlTag('data:image/png;base64,AAAB'));
});

test('the AI tool manifest and its handler cover the same mask actions', () => {
  const src = readFileSync('src/lib/ai/studioTools.ts', 'utf8');
  const actions = src
    .match(/args: \{ action: ("select"[^,]+),/)[1]
    .match(/"(\w+)"/g)
    .map((s) => s.slice(1, -1));
  const handler = src.slice(src.indexOf("case 'manage_mask'"), src.indexOf("case 'gradient_recolor'"));
  assert.equal(actions.length, 12);
  for (const a of actions) assert.ok(handler.includes(`action === '${a}'`), a);
});

const frame = await (async () => {
  const b = await build({ entryPoints: ['src/lib/ai/maskFrame.ts'], bundle: true, format: 'esm', write: false });
  return import('data:text/javascript;base64,' + Buffer.from(b.outputFiles[0].contents).toString('base64'));
})();
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

test('places the AI reads from a close-up land on the right part of the photo', () => {
  const view = { x0: 0.4, y0: 0.2, x1: 0.6, y1: 0.6 };
  const out = frame.viewToPhoto(
    'draw_mask',
    {
      frame: 'view',
      points: [{ x: 0, y: 0, corner: true }, [1, 1], { x: 0.5, y: 0.5 }],
      holes: [
        [
          [0.5, 0],
          [1, 0],
          [1, 0.5],
        ],
      ],
      box: { x0: 1, y0: 1, x1: 0, y1: 0 },
      strokes: [{ points: [[0.5, 0.5]], size: 0.1 }],
      ops: [
        { op: 'move', index: 3, x: 0.25, y: 0.5 },
        { op: 'delete', index: 1 },
      ],
    },
    view,
  );
  assert.equal(out.frame, undefined);
  near(out.points[0].x, 0.4);
  near(out.points[0].y, 0.2);
  assert.equal(out.points[0].corner, true);
  near(out.points[1].x, 0.6);
  near(out.points[1].y, 0.6);
  near(out.holes[0][0].x, 0.5);
  near(out.box.x0, 0.4);
  near(out.box.y1, 0.6);
  near(out.strokes[0].points[0].y, 0.4);
  near(out.strokes[0].size, 0.02);
  near(out.ops[0].x, 0.45);
  assert.equal(out.ops[0].index, 3);
  assert.deepEqual(out.ops[1], { op: 'delete', index: 1 });
});

test('point lists are read in whatever scale the model used, as one piece', () => {
  assert.deepEqual(
    frame.readPoints([
      { x: 100, y: 5 },
      { x: 900, y: 500 },
    ])[0],
    { x: 0.1, y: 0.005 },
  );
  assert.deepEqual(frame.readPoints([[0.2, '0.3'], { x: 'no' }, null]), [{ x: 0.2, y: 0.3 }]);
  assert.equal(frame.readBox({ x0: 0.2, y0: 0.2, x1: 0.2, y1: 0.8 }), null);
});

test('a close-up keeps its surroundings and gives up when it would show nearly everything', () => {
  const v = frame.viewAround({ x0: 0.5, y0: 0.5, x1: 0.51, y1: 0.51 });
  assert.ok(v.x1 - v.x0 >= 0.11 && v.x0 < 0.5 && v.x1 > 0.51);
  assert.ok(frame.isFull(frame.viewAround({ x0: 0.02, y0: 0.05, x1: 0.97, y1: 0.95 })));
});

test('every masking tool the AI is told about exists, and panel masks stay protected from all of them', () => {
  const tools = readFileSync('src/lib/ai/studioTools.ts', 'utf8');
  for (const name of frame.PLACED) {
    assert.match(tools, new RegExp(`^(\\d\\.|  ) ${name}$`, 'm'), `${name} is documented`);
    if (name !== 'look_closer') assert.ok(tools.includes(`case '${name}'`), `${name} runs`);
  }
  const agent = readFileSync('src/lib/ai/studioAgent.ts', 'utf8');
  assert.ok(agent.includes("decision.action === 'look_closer'"));
  const guard = agent.slice(agent.indexOf('const automaticMaskChanges'), agent.indexOf('let lookAt'));
  for (const name of frame.PLACED)
    if (name === 'copy_object') {
      // Only selecting a different source can replace a protected mask.
      assert.ok(
        agent.includes("decision.action === 'copy_object' && !decision.args.layerId && !!decision.args.target"),
      );
    } else if (!['look_closer', 'fill_color', 'add_object'].includes(name))
      assert.ok(guard.includes(`'${name}'`), name);
});
