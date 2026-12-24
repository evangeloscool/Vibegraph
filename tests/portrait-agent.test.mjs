import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, run } from './agentHarness.mjs';

test('preview with a previous face selection invokes no editing tools', async () => {
  fixture.selectedObjectId = 'face';
  fixture.steps = [
    {
      action: 'preview_looks',
      args: { looks: ['A', 'B', 'C'].map((name, i) => ({ name, values: { warmth: i + 1 } })) },
    },
  ];
  await run('Δείξε μου τρία στυλ χωρίς αλλαγές');
  assert.match(fixture.panel, /LookLab/);
  assert.equal(fixture.selectedObjectId, 'face');
  assert.deepEqual(fixture.history, []);
  assert.deepEqual(fixture.tools, []);
});
test('manual heal starts with an independent brush', async () => {
  fixture.selectedObjectId = 'face';
  fixture.retouchSourcePin = { u: 0.3, v: 0.2 };
  fixture.steps = [{ action: 'manual_heal', args: {} }];
  await run('Manually heal a blemish');
  assert.equal(fixture.selectedObjectId, null);
  assert.equal(fixture.activeTool, 'retouch');
  assert.equal(fixture.retouchBrush.mode, 'heal');
  assert.equal(fixture.retouchSourcePin, null);
  assert.deepEqual(fixture.tools, []);
});
test('an edit announced as the last one ends the run without asking again', async () => {
  fixture.selectedObjectId = null;
  fixture.steps = [
    { action: 'history_action', args: { op: 'undo' }, done: true },
    { action: 'fill_color', args: {}, done: true },
  ];
  await run('Undo that');
  assert.deepEqual(fixture.tools, ['history_action']);
  assert.equal(fixture.steps.length, 1);
});
test('a mask is always looked at, even when announced as the last step', async () => {
  fixture.tools.length = 0;
  fixture.steps = [
    { action: 'mask_object', args: { target: 'van' }, done: true },
    { action: 'finish', args: { summary: 'ok' } },
  ];
  await run('Select the van');
  assert.deepEqual(fixture.tools, ['mask_object']);
  assert.equal(fixture.steps.length, 0);
});

test('same flower is copied even when the planner initially asks to draw it', async () => {
  fixture.tools.length = 0;
  fixture.hasImageModelConfigured = false;
  fixture.steps = [
    { action: 'add_object', args: { prompt: 'a red flower' } },
    { action: 'copy_object', args: { target: 'flower on left' } },
    { action: 'finish', args: { openuiFocus: 'layer' } },
  ];
  await run('Add the same flower/tree to the other side too');
  assert.deepEqual(fixture.tools, ['copy_object']);
  assert.equal(fixture.steps.length, 0);
});

test('a reworded request cannot buy a second image or switch to full-frame generation', async () => {
  fixture.hasImageModelConfigured = true;
  for (const action of ['add_object', 'no_matching_tool', 'place_surface_graphic']) {
    fixture.tools.length = 0;
    fixture.steps = [
      { action: 'add_object', args: { prompt: 'a red flower' } },
      { action, args: { prompt: 'a more realistic red flower' } },
    ];
    await run('Add a new red flower');
    assert.deepEqual(fixture.tools, ['add_object']);
  }
});

test('copy instruction in Greek blocks repeated generation proposals', async () => {
  fixture.tools.length = 0;
  fixture.hasImageModelConfigured = true;
  fixture.steps = [
    { action: 'no_matching_tool', args: {} },
    { action: 'add_object', args: { prompt: 'flower' } },
  ];
  await run('Βάλε το ίδιο λουλούδι στην άλλη πλευρά');
  assert.deepEqual(fixture.tools, []);
  assert.equal(fixture.steps.length, 0);
});

test('remove the bg of the grabbed object masks the picked layer without calling a planner', async () => {
  fixture.tools.length = 0;
  fixture.steps = [{ action: 'generative_image_edit' }];
  fixture.picked = { id: 'grab', kind: 'cutout' };
  fixture.hasGeminiConfigured = false;
  try {
    assert.equal(await run('remove the bg of the grabbed object'), true);
    assert.deepEqual(fixture.tools, ['mask_layer_subject']);
    assert.equal(fixture.lastArgs.layerId, 'grab');
    fixture.picked = null;
    assert.equal(await run('Remove background from this layer'), true);
    assert.deepEqual(fixture.tools, ['mask_layer_subject']);
    assert.equal(fixture.steps.length, 1);
  } finally {
    fixture.picked = null;
    fixture.hasGeminiConfigured = true;
  }
});

test('the agent sees an isolated preview and targets redraws to that layer unless the entire photo is requested', async () => {
  fixture.picked = { id: 'grab', kind: 'cutout' };
  fixture.hasImageModelConfigured = true;
  try {
    for (const global of [false, true]) {
      fixture.tools.length = 0;
      fixture.steps = [{ action: 'generative_image_edit', args: { prompt: 'blue' }, done: true }];
      await run(global ? 'Make the entire photo blue' : 'Paint this vase blue');
      assert.deepEqual(fixture.tools, ['generative_image_edit']);
      assert.equal(fixture.request.auditImageDataUrl ?? null, global ? null : 'layer-preview');
      assert.equal(fixture.lastArgs.layerId, global ? undefined : 'grab');
    }
  } finally {
    fixture.picked = null;
  }
});

test('plain photo background removal has a dedicated tool and a picked layer stays scoped', async () => {
  fixture.tools.length = 0;
  fixture.picked = null;
  fixture.steps = [];
  await run('Remove the background');
  assert.deepEqual(fixture.tools, ['remove_photo_background']);
  fixture.picked = { id: 'grab', kind: 'cutout' };
  try {
    fixture.tools.length = 0;
    fixture.steps = [
      { action: 'remove_photo_background', args: { subject: 'the entire plant and pot' } },
      { action: 'generative_image_edit', args: { prompt: 'more' } },
    ];
    await run('Make everything around this plant transparent');
    assert.deepEqual(fixture.tools, ['mask_layer_subject']);
    assert.equal(fixture.lastArgs.layerId, 'grab');
    assert.equal(fixture.steps.length, 1);
  } finally {
    fixture.picked = null;
  }
});
