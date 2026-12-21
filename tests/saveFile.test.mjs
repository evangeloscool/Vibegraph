import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveFile } from '../src/lib/io/saveFile.ts';

test('save remembers only successful destinations per document and always asks for exports', async (t) => {
  const writes = [];
  const file = new Blob(['test']);
  let prompts = 0;
  let cancel = false;
  let fail = false;
  globalThis.window = {
    async showSaveFilePicker() {
      const number = ++prompts;
      if (cancel) throw new DOMException('Cancel', 'AbortError');
      return {
        name: 'file' + number,
        async createWritable() {
          return {
            async write(data) {
              assert.equal(data, file);
            },
            async close() {
              if (fail) throw Error('Disk full');
              writes.push(number);
            },
            async abort() {},
          };
        },
      };
    },
  };
  t.after(() => delete globalThis.window);
  const a = {},
    b = {};
  const save = (tab, as = false) => saveFile('test.vibegraph', file, tab, as);
  cancel = true;
  assert.equal(await save(a), null);
  cancel = false;
  assert.equal(await save(a), 'file2');
  await save(b);
  await save(a);
  cancel = true;
  assert.equal(await save(a, true), null);
  cancel = false;
  await save(a);
  fail = true;
  await assert.rejects(save(a, true), /Disk full/);
  fail = false;
  await save(a);
  await save(a, true);
  await save(a);
  await save(b);
  await saveFile('image.png', file);
  await saveFile('image.png', file);
  assert.deepEqual(writes, [2, 3, 2, 2, 2, 6, 6, 3, 7, 8]);
});

test('native saves send raw bytes and one unique destination ID per tab', async (t) => {
  const calls = [];
  globalThis.window = {
    __TAURI_INTERNALS__: {
      invoke: async (...args) => {
        calls.push(args);
        return null;
      },
    },
  };
  t.after(() => delete globalThis.window);
  const tab = {},
    file = new Blob(['test']);
  for (const doc of [tab, tab, {}, undefined]) {
    assert.equal(await saveFile(doc ? 'test.vibegraph' : 'image.png', file, doc), null);
  }
  assert.equal(calls[0][0], 'save_document');
  assert.equal(new TextDecoder().decode(calls[0][1]), 'test');
  const ids = calls.map((c) => c[2].headers['x-project']);
  assert.ok(ids[0]);
  assert.equal(ids[0], ids[1]);
  assert.notEqual(ids[0], ids[2]);
  assert.equal(ids[3], '');
});
