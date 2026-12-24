import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './loadApp.mjs';

const { packProject, unpackProject, projectBlob, readProject } = await load("export * from './io/projectPack';");
const picture = (letter, size = 5000) => 'data:image/png;base64,' + letter.repeat(size);
const project = () => ({
  app: 'vibegraph',
  sourceImageDataUrl: picture('S'),
  layers: [{ name: 'Sky "blue"\n☀', imageUrl: picture('A') }],
  gone: undefined,
  history: Array.from({ length: 50 }, (_, i) => ({ id: i, layers: [{ imageUrl: picture(i < 25 ? 'A' : 'B') }] })),
});

test('a project comes back the same, with every picture in the file once', async () => {
  const before = JSON.parse(JSON.stringify(project()));
  const { pictures } = packProject(before);
  assert.deepEqual(pictures, [picture('S'), picture('A'), picture('B')]);
  const file = projectBlob(before);
  assert.ok(file.size < 25_000, `${file.size} bytes`);
  assert.deepEqual(await readProject(file), before);
});

test('the file is ordinary JSON, also without any picture', async () => {
  const saved = JSON.parse(await projectBlob(project()).text());
  assert.equal(saved.app, 'vibegraph');
  assert.equal(saved.pictures.length, 3);
  assert.deepEqual(await readProject(projectBlob({ app: 'vibegraph', layers: [] })), { app: 'vibegraph', layers: [] });
});

test('older project files still open, on one line or many', async () => {
  const old = JSON.parse(JSON.stringify(project()));
  assert.deepEqual(await readProject(new Blob([JSON.stringify(old)])), old);
  assert.deepEqual(await readProject(new Blob([JSON.stringify(old, null, 2)])), old);
});

test('a cut-off or damaged file is refused, not half opened', async () => {
  const file = projectBlob(project());
  const text = await file.text();
  const lines = text.split('\n');
  await assert.rejects(readProject(new Blob([lines.slice(0, 2).join('\n')])), /damaged/);
  await assert.rejects(readProject(new Blob([lines.slice(0, 3).join('\n') + '\n]}'])), /damaged/);
  await assert.rejects(readProject(new Blob(['not a project'])));
  assert.throws(() => unpackProject({ head: '{"a":{"$pic":0}}', pictures: [] }), /damaged/);
});

test('liquify survives in undo steps, also from files that stored it as number lists', async () => {
  const { encodeField, decodeField } = await load("export * from './retouch/liquify';");
  const field = { cols: 2, rows: 1, dx: Float32Array.of(0.25, -0.5), dy: Float32Array.of(0, 0.125) };
  assert.deepEqual(decodeField(JSON.parse(JSON.stringify(encodeField(field)))), field);
  assert.deepEqual(decodeField(JSON.parse(JSON.stringify(field))), field);
  assert.equal(encodeField(field), encodeField({ ...field }));
  assert.equal(decodeField({ cols: 9, rows: 9, dx: {}, dy: {} }), null);
  assert.equal(decodeField(null), null);
});

test('undoing a new canvas or image size brings the masks back with the old photo', async () => {
  const { studio } = await load("export { studio } from './studio.svelte';");
  const mask = { id: 'm1', label: 'Mask 1', box: { x: 0, y: 0, w: 1, h: 1 }, maskDataUrl: 'mask', localEdit: {} };
  studio.uploadedImageUrl = 'old';
  studio.imageDimensions = { width: 100, height: 50 };
  studio.sceneObjects = [mask];
  studio.pushSnapshot('Mask');
  studio.sceneObjects = [];
  studio.uploadedImageUrl = 'new';
  studio.imageDimensions = { width: 50, height: 25 };
  studio.pushSnapshot('Image Size');
  studio.undo();
  assert.equal(studio.uploadedImageUrl, 'old');
  assert.deepEqual(studio.imageDimensions, { width: 100, height: 50 });
  assert.deepEqual(
    studio.sceneObjects.map((o) => o.id),
    ['m1'],
  );
  studio.redo();
  assert.equal(studio.uploadedImageUrl, 'new');
  assert.equal(studio.sceneObjects.length, 0);
});
