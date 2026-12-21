import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

async function load(entry, stub) {
  const { outputFiles } = await build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    write: false,
    plugins: [
      {
        name: 'app',
        setup(b) {
          if (!stub) return;
          b.onResolve({ filter: /^\.\.?\// }, ({ path, kind }) =>
            kind === 'entry-point' ||
            path.endsWith('backdropKey') ||
            (entry.endsWith('foreground.ts') && path.endsWith('util/canvas'))
              ? undefined
              : { path, namespace: 'app' },
          );
          b.onLoad({ filter: /.*/, namespace: 'app' }, () => ({ contents: stub }));
        },
      },
    ],
  });
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
}
const key = await load('src/lib/grab/backdropKey.ts');
const grab = await load(
  'src/lib/grab/magicGrab.ts',
  `export const loadImage=0,makeCanvas=0,nanoBananaRaw=0,isSameView=0,SOLID_PAD=0,solidView=0,refineAlphaBuffer=0,tiltedRegion=0,alphaBox=0;`,
);

const picture = (w, h, at) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([...at(x, y), 255], (y * w + x) * 4);
  return d;
};

test('a thing drawn on the backdrop is cut out, also when the green is a bit off', () => {
  for (const green of [
    [0, 255, 0],
    [20, 180, 70],
  ]) {
    const d = picture(40, 40, (x, y) => (x > 12 && x < 28 && y > 12 && y < 28 ? [90, 60, 40] : green));
    const strength = key.backdropStrength(d, 40, 40, false);
    assert.ok(strength);
    key.keyBackdrop(d, false, Math.min(98, strength * 0.85));
    assert.equal(d[3], 0);
    assert.equal(d[(20 * 40 + 20) * 4 + 3], 255);
  }
});

test('a whole scene instead of a single thing is refused', () => {
  const sky = picture(40, 40, () => [90, 190, 240]);
  assert.equal(key.backdropStrength(sky, 40, 40, false), null);
  const half = picture(40, 40, (x) => (x < 22 ? [0, 255, 0] : [200, 60, 30]));
  assert.equal(key.backdropStrength(half, 40, 40, false), null);
});

test('crops take a shape the image model can answer in, and stay inside the photo', () => {
  const c = grab.modelShape({ x: 300, y: 40, w: 500, h: 610 }, 850, 1280);
  assert.ok(
    [1, 2 / 3, 3 / 4, 4 / 5].some((s) => Math.abs(c.w / c.h - s) < 0.01),
    `${c.w}x${c.h}`,
  );
  assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= 850 && c.y + c.h <= 1280);
  assert.ok(c.x <= 300 && c.x + c.w >= 800 && c.y + c.h >= 650);
});

test('what the mask missed goes too, but not changes further away', () => {
  const w = 100,
    h = 100;
  const area = new Uint8Array(w * h);
  for (let y = 30; y < 70; y++) for (let x = 30; x < 60; x++) area[y * w + x] = 255;
  const inside = (x, y, x0, y0, x1, y1) => x >= x0 && x < x1 && y >= y0 && y < y1;
  const before = picture(w, h, (x, y) =>
    inside(x, y, 30, 30, 66, 70) || inside(x, y, 85, 10, 95, 20) ? [220, 190, 50] : [90, 190, 240],
  );
  const after = picture(w, h, () => [90, 190, 240]);
  const out = grab.withLeftovers(area, before, after, [0, 0, 0], w, h);
  assert.equal(out[50 * w + 64], 255, 'the gutter beside the mask');
  assert.equal(out[15 * w + 90], 0, 'a separate change elsewhere');
  assert.equal(out[50 * w + 75], 0);
});

test('the agent is told to remove and add with the right tools', () => {
  const tools = readFileSync('src/lib/ai/studioTools.ts', 'utf8');
  for (const name of ['remove_object', 'add_object'])
    assert.ok(tools.includes(`case '${name}'`) && new RegExp(`^   ${name}$`, 'm').test(tools), name);
  const agent = readFileSync('src/lib/ai/studioAgent.ts', 'utf8');
  assert.match(agent, /REMOVE something .*remove_object/);
  assert.match(agent, /ADD something new.*add_object/);
});

test('the agent can put effects and light on one layer, and knows which layer is in hand', () => {
  const tools = readFileSync('src/lib/ai/studioTools.ts', 'utf8');
  assert.ok(tools.includes("case 'adjust_layer'") && /^ {3}adjust_layer$/m.test(tools));
  assert.match(tools, /"photo"\|"object"\|"background"\|"layer", layerId/);
  assert.match(tools, /layerInHand:/);
  assert.match(readFileSync('src/lib/ai/studioAgent.ts', 'utf8'), /layerInHand is the layer the user picked/);
});

const store = (globalThis.copyFixture = {
  uploadedImageUrl: 'photo',
  layers: [],
  contentRect: { x: 0, y: 0, w: 1, h: 1 },
  transform: { x: 0, y: 0, w: 1, h: 1, rotation90: 0 },
  addLayer(layer) {
    const added = { ...layer, id: 'new' };
    this.layers.push(added);
    return added;
  },
});
const { copyObject } = await load(
  'src/lib/ai/copyObject.ts',
  `
  export const studio=globalThis.copyFixture,defaultLayerTransform=()=>({x:0,y:0,scaleX:1,scaleY:1}),
  displayToContent=pts=>pts,selectionMaskUrl=()=> 'alpha',STAGE_W=1,STAGE_H=1,layerScope={use(){}};
`,
);
test('copy a photographed flower to the opposite side using the same pixels and an editable mask', async () => {
  store.selectedObjectId = 'f';
  store.selectedObject = {
    id: 'f',
    shortLabel: 'flower',
    box: { x: 0.1, y: 0.4, w: 0.2, h: 0.3 },
    maskDataUrl: 'mask',
  };
  const result = await copyObject('', null, { aborted: false });
  assert.ok(result.ok);
  const added = store.layers.at(-1);
  assert.equal(added.imageUrl, 'photo');
  assert.equal(added.maskDataUrl, 'alpha');
  assert.ok(added.maskEnabled);
  assert.ok(Math.abs(added.transform.x - 0.6) < 1e-8);
  assert.equal(added.transform.y, 0);
  assert.equal(store.uploadedImageUrl, 'photo');
});
test('copy a moved cutout at the requested centre without changing the source or its scale', async () => {
  const original = {
    id: 'tree',
    kind: 'cutout',
    name: 'Tree',
    imageUrl: 'original pixels',
    visible: true,
    bounds: { x: 0.15, y: 0.2, w: 0.2, h: 0.2 },
    transform: { x: 0.1, y: 0, scaleX: 1.5, scaleY: 1.5 },
  };
  store.layers = [original];
  assert.ok((await copyObject('tree', { x0: 0.7, x1: 0.8, y0: 0.3, y1: 0.5 }, { aborted: false })).ok);
  assert.equal(store.layers[1].imageUrl, original.imageUrl);
  assert.equal(store.layers[1].transform.x, 0.5);
  assert.equal(store.layers[1].transform.scaleX, 1.5);
  assert.equal(original.transform.x, 0.1);
  assert.equal(store.layers[1].id, 'new');
  assert.equal((await copyObject('unknown', null, { aborted: false })).ok, false);
  assert.equal((await copyObject('tree', null, { aborted: true })).ok, false);
  assert.equal(store.layers.length, 2);
});
const defaults = await load('src/lib/ai/modelDefaults.ts');
test('old built-in presets migrate once and custom endpoints and model overrides stay intact', () => {
  const settings = {
    llmBaseUrl: 'https://api.openai.com/v1/',
    llmModel: 'gpt-4o-mini',
    imageBaseUrl: 'https://openrouter.ai/api/v1',
    imageModel: 'google/gemini-2.5-flash-image',
    geminiImageModel: 'gemini-2.5-flash-image',
  };
  defaults.upgradeModelDefaults(settings);
  assert.equal(settings.llmModel, 'gpt-6-luna');
  assert.equal(settings.imageModel, 'google/gemini-3.1-flash-image');
  assert.equal(settings.geminiImageModel, 'gemini-3.1-flash-image');
  settings.llmModel = 'gpt-4o-mini';
  defaults.upgradeModelDefaults(settings);
  assert.equal(settings.llmModel, 'gpt-4o-mini');
  const custom = { llmBaseUrl: 'https://example.com/v1', llmModel: 'gpt-4o-mini', geminiImageModel: 'custom' };
  defaults.upgradeModelDefaults(custom);
  assert.equal(custom.llmModel, 'gpt-4o-mini');
  assert.equal(custom.geminiImageModel, 'custom');
  const nebius = { llmBaseUrl: 'https://api.studio.nebius.com/v1', llmModel: 'Qwen/Qwen2.5-VL-72B-Instruct' };
  defaults.upgradeModelDefaults(nebius);
  assert.equal(nebius.llmModel, 'zai-org/GLM-5.3-Flash');
  assert.equal(nebius.llmBaseUrl, 'https://api.tokenfactory.nebius.com/v1');
});

const { grabUsesBox, boxSubject } = await load('src/lib/selection/boxSubject.ts');
const solid = (n) => new Uint8Array(n).fill(255);
test('Magic Grab searches inside plain rectangles and preserves manual refinements', () => {
  const rectangle = { label: 'Rectangle selection' };
  assert.equal(grabUsesBox(rectangle, solid(100)), true);
  assert.equal(grabUsesBox({ ...rectangle, grabMarquee: false }, solid(100)), false);
  assert.equal(grabUsesBox({ ...rectangle, maskFeather: 3 }, solid(100)), false);
  assert.equal(grabUsesBox({ ...rectangle, edge: {} }, solid(100)), false);
  assert.equal(grabUsesBox({ label: 'Lasso selection' }, solid(100)), false);
  assert.equal(grabUsesBox(rectangle, solid(100).fill(0, 0, 50)), false);
});
test('a solid wall or off-target mask cannot win a box grab and excess pixels get clipped', () => {
  const box = { x0: 0.25, x1: 0.75, y0: 0.25, y1: 0.75 };
  const wall = { nx: 0.25, ny: 0.25, nw: 0.5, nh: 0.5, width: 10, height: 10, iou: 1, alpha: solid(100) };
  const wrong = { ...wall, nx: 0, ny: 0 };
  assert.equal(boxSubject([wall, wrong], box), null);
  const vase = { ...wall, nx: 0.21, nw: 0.4, nh: 0.4, iou: 0.85 };
  const selected = boxSubject([wall, wrong, vase], box);
  assert.equal(selected.pixelCount, 90);
  assert.equal(selected.alpha[0], 0);
  assert.equal(selected.alpha[5], 255);
  assert.equal(vase.alpha[0], 255);
});

const { moveOutline } = await load('src/lib/selection/moveOutline.ts');
test('a mask drag translates anchors, handles and normalized boxes together while keeping its original pixels', () => {
  const box = { x: 0.25, y: 0.25, w: 0.25, h: 0.25 };
  const mask = {
    box,
    baseBox: box,
    maskDataUrl: 'original',
    baseMaskDataUrl: 'original',
    grabMarquee: true,
    localEdit: { brightness: 15 },
  };
  const path = [{ closed: true, nodes: [{ x: 0, y: 0.25, ix: 0.1, iy: 0.25, ox: 0.25, oy: 0.125 }] }];
  const area = { x: 0.25, y: 0, w: 0.5, h: 1 };
  const result = moveOutline(mask, path, area, 0.25, 0.125);
  assert.equal(result.maskDataUrl, mask.maskDataUrl);
  assert.equal(result.localEdit, mask.localEdit);
  assert.equal(result.grabMarquee, true);
  assert.deepEqual(result.box, { x: 0.375, y: 0.375, w: 0.25, h: 0.25 });
  assert.deepEqual(result.baseBox, result.box);
  assert.deepEqual(result.penPaths[0].nodes[0], { x: 0.25, y: 0.375, ix: 0.35, iy: 0.375, ox: 0.5, oy: 0.25 });
  assert.equal(path[0].nodes[0].x, 0);
  assert.equal(mask.box.x, 0.25);
  assert.equal(moveOutline(mask, path, area, -1, 0), null);
  assert.deepEqual(moveOutline(mask, path, area, 2, 2).box, { x: 0.5, y: 0.75, w: 0.25, h: 0.25 });
});
const { readMatte, checkedForeground } = await load(
  'src/lib/ai/foreground.ts',
  'export const studio={settings:{reviewPanelMasks:false},canMakePictures:true,hasLlmConfigured:true},boxSubject=0,nanoBananaRaw=0,verifyMaskWithVision=0;',
);
test('generated masks reject colors, empty or solid frames and preserve holes and fractional coverage', () => {
  const region = { x0: 0.25, y0: 0, x1: 0.75, y1: 1 };
  const rgba = new Uint8ClampedArray(400).fill(255);
  assert.equal(readMatte(rgba, 10, 10, region), null);
  for (let i = 0; i < 100; i++) rgba.fill(0, 4 * i, 4 * i + 3);
  assert.equal(readMatte(rgba, 10, 10, region), null);
  for (let i = 22; i <= 77; i++) if (i % 10 >= 2 && i % 10 <= 7) rgba.fill(255, 4 * i, 4 * i + 3);
  rgba.fill(0, 44 * 4, 44 * 4 + 3);
  rgba.fill(129, 22 * 4, 22 * 4 + 3);
  const mask = readMatte(rgba, 10, 10, region);
  assert.equal(mask.nx, 0.35);
  assert.equal(mask.width, 6);
  assert.equal(mask.alpha[14], 0);
  assert.ok(mask.alpha[0] > 100 && mask.alpha[0] < 150);
  rgba[23 * 4] = rgba[24 * 4] = 0;
  assert.equal(readMatte(rgba, 10, 10, region), null);
});

test('mask review opt-out skips both providers and abandoned operations discard their result', async () => {
  const mask = { iou: 0.01 };
  assert.equal(await checkedForeground(null, null, mask, () => false), mask);
  assert.equal(await checkedForeground(null, null, mask, () => true), null);
  assert.equal(await checkedForeground(null, null, null, () => false), null);
});

const { previewFill } = await load('src/lib/grab/grabPreview.ts');
test('the temporary repair fills only the mask, from its boundary inward', () => {
  const width = 15,
    height = 13;
  const pixels = picture(width, height, (x, y) => (x > 2 && x < 12 && y > 2 && y < 10 ? [255, 0, 0] : [18, 94, 153]));
  const mask = new Uint8ClampedArray(width * height * 4);
  for (let y = 3; y < 10; y++) for (let x = 3; x < 12; x++) mask[4 * (y * width + x) + 3] = 255;
  previewFill(pixels, mask, width, height);
  assert.deepEqual(
    pixels,
    picture(width, height, () => [18, 94, 153]),
  );
});

test('Magic Grab locks before segmentation, previews before AI returns and commits only after drop', async () => {
  const state = (globalThis.grabState = {
    canMakePictures: true,
    canMagicGrabSelected: true,
    activeTool: 'select',
    history: [],
    historyRevision: 0,
    contentRect: { x: 0, y: 0, w: 1, h: 1 },
    layers: [],
    showToast() {},
    addLayer(l, label) {
      this.layers.push(l);
      if (label) this.history.push(label);
    },
  });
  try {
    const { installGrabActions } = await load(
      'src/lib/grab/grabActions.ts',
      `
 export const studio=globalThis.grabState,layerScope={use(){}},defaultLayerTransform=()=>({x:0,y:0}),maskPatch=()=>({}),grabUsesBox=()=>true,
  boxForeground=async(src,box,stale,preview)=>{const cut={nx:.2,ny:.3,nw:.4,nh:.5};await 0;preview(cut);await studio.audit;return cut},
  registerAlphaMask=()=>({decoded:{binaryCanvas:{}},maskDataUrl:'mask'}),aiErrorText=String,autoLabelClickedObject=0,rePivot=0,activeRelief=0,flattened=0,photoAspect=0,reliefFor=0,compositeStudioLayer=0,CLOTHING_GRAB_NOTE='blocked',
  cutHole=()=>null, aiCompleteObject=0, aiFillHole=()=>studio.fill, aiHarmonize=0, aiRotateObject=0,grabGeometry=()=>({}),buildNativeCutoutPng=()=>({dataUrl:'subject'}),runContentAwareRemove=0;`,
    );
    let busy = false;
    const image = {},
      obj = {
        id: 'a',
        label: 'Rectangle selection',
        box: { x: 0.1, y: 0.1, w: 0.6, h: 0.7 },
        maskDataUrl: 'rectangle',
      };
    installGrabActions({
      source: () => image,
      selected: () => obj,
      busy: () => busy,
      setBusy: (b) => (busy = b),
      maskOf: () => ({ alpha: [255] }),
    });
    let approve, finish;
    state.audit = new Promise((r) => (approve = r));
    state.fill = new Promise((r) => (finish = r));
    const result = state.magicGrabSelected();
    const job = state.grabJob;
    assert.ok(job && busy);
    assert.equal(job.preview, null);
    await state.magicGrabSelected();
    assert.equal(state.grabJob, job);
    assert.equal(job.preview.box.x, 0.2);
    job.dragging = true;
    approve();
    await new Promise(setImmediate);
    assert.equal(job.message, 'Filling background');
    finish('repaired');
    await new Promise(setImmediate);
    assert.equal(state.layers.length, 0);
    assert.equal(job.message, 'Release to place');
    job.x = 0.25;
    job.y = -0.12;
    job.dragging = false;
    job.onDrop();
    await result;
    assert.equal(state.grabJob, null);
    assert.equal(busy, false);
    assert.equal(state.layers.length, 2);
    assert.equal(state.history.length, 1);
    assert.deepEqual(state.layers[1].transform, { x: 0.25, y: -0.12 });
    assert.equal(obj.maskDataUrl, 'rectangle');
    assert.equal(obj.box.x, 0.1);
    state.audit = new Promise((r) => (approve = r));
    const abandoned = state.magicGrabSelected();
    await new Promise(setImmediate);
    state.grabJob.cancel();
    assert.equal(busy, false);
    const replacement = state.magicGrabSelected();
    const nextJob = state.grabJob;
    state.historyRevision++;
    approve();
    await Promise.all([replacement, abandoned]);
    assert.ok(nextJob);
    assert.equal(state.layers.length, 2);
    assert.equal(state.grabJob, null);
    assert.equal(busy, false);
  } finally {
    delete globalThis.grabState;
  }
});
