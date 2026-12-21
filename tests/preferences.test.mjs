import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { assignKey, resolveKey, tools } from '../src/lib/shortcuts.ts';

test('reassigning a tool swaps occupied keys and releases unused keys', () => {
  const swapped = assignKey({}, 'w', 'c');
  assert.equal(resolveKey('w', swapped), 'c');
  assert.equal(resolveKey('c', swapped), 'w');
  const moved = assignKey(swapped, 'w', 'n');
  assert.equal(resolveKey('c', moved), '');
  assert.equal(resolveKey('n', moved), 'w');
  assert.equal(resolveKey('x', moved), 'x');
  for (const key of Object.keys(tools)) assert.equal(resolveKey(key, {}), key);
});

test('custom vision and image edit providers use independent models and credentials', async () => {
  const { outputFiles } = await build({
    entryPoints: ['src/lib/ai/compatible.ts'],
    bundle: true,
    format: 'esm',
    write: false,
    plugins: [
      {
        name: 'fixture',
        setup(b) {
          b.onResolve({ filter: /.*/ }, ({ path }) =>
            path.includes('compatible.ts') || path === './modelDefaults' ? undefined : { path, namespace: 'mock' },
          );
          b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
            contents:
              "export const isTauriRuntime=()=>false,invoke=()=>{},studio={settings:{imageKey:'image-key',imageModel:'photo-model',get imageBaseUrl(){return globalThis.testImageUrl??'https://photo.example/v1'}}}",
          }));
        },
      },
    ],
  });
  const { compatibleEdit, compatibleVision } = await import(
    'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  );
  const old = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    if (url.startsWith('data:')) return old(url);
    requests.push([url, options]);
    return Response.json({ choices: [{ message: { content: 'ok' } }], data: [{ b64_json: 'AAAA' }] });
  };
  try {
    const photo = 'data:image/png;base64,AAAA';
    await compatibleVision({
      req: { model: 'vision-model', apiKey: 'vision-key', baseUrl: 'https://vision.example/v1', imageDataUrl: photo },
    });
    await compatibleEdit('brighten', photo, null);
    assert.equal(requests[0][0], 'https://vision.example/v1/chat/completions');
    assert.equal(requests[0][1].headers.Authorization, 'Bearer vision-key');
    assert.equal(JSON.parse(requests[0][1].body).model, 'vision-model');
    assert.equal(requests[1][0], 'https://photo.example/v1/images/edits');
    assert.equal(requests[1][1].headers.Authorization, 'Bearer image-key');
    assert.equal(requests[1][1].body.get('model'), 'photo-model');
    globalThis.testImageUrl = 'https://openrouter.ai/api/v1/';
    const result = await compatibleEdit('replace', photo, 'mask', 'reference');
    assert.equal(requests[2][0], 'https://openrouter.ai/api/v1/images');
    assert.equal(requests[2][1].headers.Authorization, 'Bearer image-key');
    const body = JSON.parse(requests[2][1].body);
    assert.deepEqual(
      body.input_references.map((r) => r.image_url.url),
      [photo, 'reference', 'mask'],
    );
    assert.equal(result.imageDataUrl, photo);
    await compatibleVision({
      req: { model: 'gpt-6-luna', apiKey: 'vision-key', baseUrl: 'https://api.openai.com/v1', imageDataUrl: photo },
    });
    const luna = JSON.parse(requests[3][1].body);
    assert.equal(luna.reasoning_effort, 'none');
    assert.equal(luna.messages[1].content[1].image_url.url, photo);
    assert.ok(!('reasoning_effort' in JSON.parse(requests[0][1].body)));
  } finally {
    globalThis.fetch = old;
    delete globalThis.testImageUrl;
  }
});

test('dragging a window keeps its title bar visible and ignores controls', async () => {
  const { windowGrip } = await import('../src/lib/components/windowGrip.ts');
  const events = {};
  const panel = {
    style: {},
    classList: { add() {} },
    getBoundingClientRect() {
      const [x, y] = (this.style.translate || '0px 0px').split(' ').map(parseFloat);
      return { left: 100 + x, top: 100 + y, width: 300, height: 200 };
    },
  };
  const handle = {
    parentElement: panel,
    classList: panel.classList,
    contains: () => false,
    setPointerCapture() {
      throw Error('capture unavailable');
    },
    addEventListener(k, f) {
      events[k] = f;
    },
    removeEventListener(k) {
      delete events[k];
    },
  };
  globalThis.innerWidth = 800;
  globalThis.innerHeight = 600;
  globalThis.window = new EventTarget();
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  const action = windowGrip(handle);
  const start = { pointerId: 1, isPrimary: true, button: 0, clientX: 100, clientY: 100, preventDefault() {} };
  events.pointerdown({ ...start, target: { closest: () => true } });
  events.pointermove({ ...start, clientX: 300 });
  assert.equal(panel.style.translate, undefined);
  events.pointerdown({ ...start, target: { closest: () => false } });
  events.pointermove({ ...start, clientX: 900, clientY: -100 });
  assert.equal(panel.style.translate, '400px -100px');
  const outside = Object.assign(new Event('pointermove'), { pointerId: 1, clientX: 850, clientY: -70 });
  window.dispatchEvent(outside);
  assert.equal(panel.style.translate, '350px -70px');
  window.dispatchEvent(new Event('pointerup'));
  outside.clientX = 100;
  window.dispatchEvent(outside);
  assert.equal(panel.style.translate, '350px -70px');
  action.destroy();
  assert.deepEqual(events, {});
  delete globalThis.window;
  delete globalThis.ResizeObserver;
  delete globalThis.innerWidth;
  delete globalThis.innerHeight;
});

test('key storage is opt-in and disabled profiles never load an old key', async () => {
  const { readFileSync } = await import('node:fs');
  const studio = readFileSync('src/lib/studio.svelte.ts', 'utf8');
  assert.match(studio, /rememberKeys: false,/);
  assert.match(studio, /rememberKeys: parsed.rememberKeys === true,/);
  const { outputFiles } = await build({
    entryPoints: ['src/lib/ai/keyStore.ts'],
    bundle: true,
    format: 'esm',
    write: false,
    plugins: [
      {
        name: 'mock-windows',
        setup(b) {
          b.onResolve({ filter: /.*/ }, ({ path, kind }) =>
            kind === 'entry-point' ? undefined : { path, namespace: 'mock' },
          );
          b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
            contents:
              'export const studio=globalThis.keyFixture,isTauriRuntime=()=>true,invoke=async(name,args)=>studio.call(name,args)',
          }));
        },
      },
    ],
    define: { 'navigator.platform': '"Win32"' },
  });
  const calls = [];
  const fixture = (globalThis.keyFixture = {
    settings: { rememberKeys: false, geminiKey: '', llmKey: '', imageKey: '', ideogramKey: '' },
    call(name, args) {
      calls.push([name, args]);
      return JSON.stringify({ geminiKey: 'test-only' });
    },
  });
  try {
    const { restoreKeys } = await import(
      'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
    );
    await restoreKeys();
    assert.deepEqual(calls, []);
    fixture.settings.geminiKey = 'session';
    fixture.keepKeys();
    assert.deepEqual(calls.pop(), ['save_keys', { keys: null }]);
    fixture.settings.geminiKey = '';
    fixture.settings.rememberKeys = true;
    await restoreKeys();
    assert.equal(fixture.settings.geminiKey, 'test-only');
    fixture.keepKeys();
    assert.deepEqual(calls.pop(), ['save_keys', { keys: JSON.stringify({ geminiKey: 'test-only' }) }]);
  } finally {
    delete globalThis.keyFixture;
  }
});

test('the welcome tour remains available after completion', async () => {
  const { readFileSync } = await import('node:fs');
  const button = readFileSync('src/lib/openui/StartTour.svelte', 'utf8');
  assert.doesNotMatch(button, /tour\.seen/);
  assert.match(button, /tour\.start\(\)/);
  assert.doesNotMatch(readFileSync('src/lib/tour/tour.svelte.ts', 'utf8'), /tourSeen/);
});
