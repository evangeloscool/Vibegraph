// The ideas in the sidebar and above the chat bar: anything in the app can be one, and each does what it says.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { load } from './loadApp.mjs';

const app = await load(`
  export { studio } from './studio.svelte';
  export { parseIdeas, withIdeas, backupIdeas, IDEA_RULES } from './ai/ideas';
  export { ideaStore } from './ai/ideaStore.svelte';
  export { runIdea } from './ai/requests/idea';
  export { bringIdeas } from './ai/requests/moreIdeas';
  export { validPanel, streamProgram, quickToolsProgram, showIdeas, reviewControls } from './ai/panels';
  export { getStudioSystemPrompt, vibegraphLibrary } from './openui/library';
  export { agentSystemPrompt } from './ai/agent/prompt';
  export { wikiEntries } from './wiki/catalog';
  export * from './openui/objectConsoles';
`);
const { studio, parseIdeas, withIdeas, backupIdeas, ideaStore, validPanel } = app;
const photo = (stats = {}) => ({ mean: 128, stdDev: 60, clippedShadowsPct: 0, clippedHighlightsPct: 0, ...stats });
const object = (more = {}) => ({ id: 'o1', label: 'Red "Door"', shortLabel: 'Door', category: 'part', ...more });
const BASE = 'root = Console("Test", "", [a])\na = ToneSlider("exposure", "Exposure", -100, 100)';
const fog = { use: 'tool:fog', title: 'Morning mist', why: 'Flat valley', values: { density: 30 }, target: 'photo' };
const crop = { use: 'feature:crop', title: 'Crop', why: 'Empty left third' };
const warm = { use: 'slider:warmth', title: 'Warm it', why: 'Blue shade', values: { warmth: 20, shadows: 10 } };

beforeEach(() => {
  studio.uploadedImageUrl = 'photo';
  studio.selectedObjectId = null;
  studio.resetAll();
  studio.history = [];
  studio.pushSnapshot('Open');
  studio.settings = { ...studio.settings, mainEngine: 'gemini', geminiKey: '' };
  studio.runDirectEdit = null;
  studio.getCanvasDataUrl = null;
  ideaStore.clear();
});

test('everything in the catalogue can be an idea', () => {
  for (const e of app.wikiEntries()) {
    const [idea] = parseIdeas([{ use: e.id, title: 'Try it', why: 'Because' }]);
    assert.equal(idea?.use, e.id);
  }
  assert.equal(parseIdeas([{ use: 'gaussianBlur', title: 'Soften', why: '' }])[0].use, 'tool:gaussianBlur');
});

test('settings are put in range, and what does not exist is left out', () => {
  const [blur, tone, single] = parseIdeas([
    { use: 'gaussianBlur', title: 'Blur', why: 'x', values: { radius: 9999, nonsense: 4 }, target: 'background' },
    { use: 'slider:contrast', title: 'Depth', why: 'x', values: { contrast: 900, vignette: -5, magic: 3 } },
    { use: 'slider:clarity', title: 'Texture', why: 'x', values: { value: 20 } },
  ]);
  assert.ok(blur.values.radius < 9999);
  assert.deepEqual(Object.keys(blur.values), ['radius']);
  assert.equal(blur.target, 'background');
  assert.deepEqual(tone.values, { contrast: 100, vignette: 0 });
  assert.deepEqual(single.values, { clarity: 20 });
  assert.deepEqual(parseIdeas([{ use: 'tool:doesNotExist', title: 'X', why: 'x' }, null, 5, { title: 'Nothing' }]), []);
  assert.deepEqual(parseIdeas('nonsense'), []);
});

test('a request is kept, but never one about files, and doubles go', () => {
  const ideas = parseIdeas([
    { ask: 'Remove the lamp post on the left', title: 'Remove the lamp', why: 'It cuts the sky' },
    { ask: 'remove the lamp post on the left', title: 'Again', why: 'x' },
    { ask: 'Export it and upload to a website', title: 'Share', why: 'x' },
    'Make the boat red',
  ]);
  assert.deepEqual(
    ideas.map((i) => i.title),
    ['Remove the lamp', 'Make the boat red'],
  );
  assert.equal(parseIdeas(Array.from({ length: 9 }, (_, i) => `Idea number ${i}`)).length, 5);
});

test('ideas are added to a panel, and replaced wherever they are', () => {
  const nasty = { ask: 'Write "Hi" (big), then go)', title: 'Say "Hi" (now', why: 'Back\\slash ])' };
  const once = withIdeas(BASE, parseIdeas([nasty, fog]));
  assert.ok(validPanel(once), once);
  assert.equal(once.match(/Recommendations\(/g).length, 1);
  const twice = withIdeas(once, parseIdeas([crop]));
  assert.ok(validPanel(twice), twice);
  assert.equal(twice.match(/Recommendations\(/g).length, 1);
  assert.ok(twice.includes('feature:crop') && !twice.includes('Hi') && twice.includes('ToneSlider('));
  const byAi =
    'root = Console("A", "", [s])\ns = Section("Now", "", [Recommendations([{use: "fog", title: "F", why: "w"}])])';
  assert.ok(validPanel(withIdeas(byAi, parseIdeas([crop]))));
});

test('without an AI the ideas still follow from the photo', () => {
  const uses = (h) => backupIdeas(h).map((i) => i.use);
  const dark = uses(photo({ mean: 50, stdDev: 30, clippedShadowsPct: 9 }));
  const bright = uses(photo({ mean: 200, clippedHighlightsPct: 12 }));
  assert.ok(dark.includes('slider:shadows') && dark.includes('slider:contrast'));
  assert.ok(bright.includes('slider:highlights') && !bright.includes('slider:shadows'));
  assert.match(backupIdeas(photo({ clippedHighlightsPct: 12 }))[0].why, /12% of it is pure white/);
  assert.ok(backupIdeas(null).length > 1);
  assert.ok(backupIdeas(null, object()).every((i) => i.ask || i.target !== 'photo'));
});

test('every built-in panel is valid and ends with ideas', () => {
  studio.histogram = photo({ mean: 60 });
  const panels = {
    scene: app.buildWholeSceneConsole(true, false),
    quick: app.quickToolsProgram(),
    ...Object.fromEntries(
      ['part', 'distraction'].map((category) => [category, app.buildObjectConsole(object({ category }))]),
    ),
    intent: app.buildIntentSuggestionConsole('something odd', null),
    dark: app.buildIntentSuggestionConsole('luxury ad', object()),
    ...Object.fromEntries(
      ['color', 'addition', 'label', 'removal', 'backdrop', 'atmosphere', 'general'].flatMap((category) =>
        [null, object()].map((selectedObj) => [
          `${category} ${!!selectedObj}`,
          app.buildContextualFollowUpConsole({ editSummary: 'x "y"', category, selectedObj, usedLiveAi: true }),
        ]),
      ),
    ),
  };
  for (const [name, program] of Object.entries(panels)) {
    assert.ok(validPanel(program), `${name}\n${program}`);
    if (name !== 'distraction') assert.ok(program.includes('Recommendations([{'), name);
  }
});

test('both AIs get the same rules, and the old fixed cards are gone', () => {
  for (const prompt of [app.agentSystemPrompt(), app.getStudioSystemPrompt()]) {
    assert.ok(prompt.includes(app.IDEA_RULES));
    assert.ok(!prompt.includes('SuggestionDeck'));
  }
});

test('the ideas of the panel on screen are the ones on offer', async () => {
  await app.streamProgram(withIdeas(BASE, parseIdeas([fog, crop])), 0);
  assert.deepEqual(
    ideaStore.list.map((i) => i.title),
    ['Morning mist', 'Crop'],
  );
  await app.streamProgram(BASE, 0);
  assert.equal(ideaStore.list.length, 2, 'a panel without ideas leaves the last ones');
  app.showIdeas(parseIdeas([warm]));
  assert.deepEqual(
    ideaStore.list.map((i) => i.title),
    ['Warm it'],
  );
  assert.ok(studio.openuiResponse.includes('ToneSlider('), 'the controls stay');
  assert.match(ideaStore.shownText(), /Morning mist; Crop; Warm it/);
  app.reviewControls('');
  assert.equal(ideaStore.list.length, 0, 'another photo starts without');
});

const offer = async (...ideas) => {
  await app.streamProgram(withIdeas(BASE, parseIdeas(ideas)), 0);
  return ideaStore.list;
};

test('an effect is applied with its settings, in one step, and the other ideas stay', async () => {
  const [first] = await offer(fog, crop, warm);
  await app.runIdea(first);
  assert.equal(studio.filters.length, 1);
  assert.equal(studio.filters[0].tool, 'fog');
  assert.equal(studio.history.length, 2);
  assert.ok(studio.openuiResponse.includes('FilterTool("fog"') && studio.openuiResponse.includes('Warm it'));
  assert.deepEqual(
    ideaStore.list.map((i) => i.title),
    ['Crop', 'Warm it'],
  );
});

test('sliders move together, and a look or tool does its own thing', async () => {
  const [tone, look] = await offer(warm, { use: 'look:cine', title: 'Film', why: 'x' }, fog, crop);
  await app.runIdea(tone);
  assert.equal(studio.adjustments.warmth, 20);
  assert.equal(studio.adjustments.shadows, 10);
  assert.equal(studio.history.length, 2);
  await app.runIdea(look);
  assert.equal(studio.adjustments.presetId, 'cine');
  const steps = studio.history.length;
  await app.runIdea(parseIdeas([{ use: 'feature:pen', title: 'Pen', why: 'x' }])[0]);
  assert.equal(studio.activeTool, 'pen');
  assert.equal(studio.history.length, steps, 'opening a tool is not an edit');
});

test('requests go to the agent, and so do effects whose object is no longer selected', async () => {
  const asked = [];
  studio.runDirectEdit = async (t) => void asked.push(t);
  const [ask, blur] = await offer(
    { ask: 'Remove the lamp', title: 'Remove the lamp', why: 'x' },
    { use: 'gaussianBlur', title: 'Soft backdrop', why: 'x', values: { radius: 8 }, target: 'background' },
  );
  await app.runIdea(ask);
  await app.runIdea(blur);
  assert.deepEqual(asked, ['Remove the lamp'], 'without a key it asks the user to select something');
  studio.settings = { ...studio.settings, geminiKey: 'k' };
  await app.runIdea(blur);
  assert.match(asked[1], /"Gaussian Blur" to the background.*"radius":8/);
  assert.equal(studio.filters.length, 0);
});

test('new ideas join the open panel, and late ones for another panel are dropped', async () => {
  studio.histogram = photo({ clippedHighlightsPct: 5 });
  studio.settings = { ...studio.settings, geminiKey: 'k' };
  studio.getCanvasDataUrl = () => 'data:image/jpeg;base64,AA';
  const real = globalThis.fetch;
  let release;
  const answer = (ideas) =>
    new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ suggestions: ideas }) }] } }] }),
    );
  try {
    await app.streamProgram(BASE, 0);
    globalThis.fetch = async () => answer([fog, crop]);
    await app.bringIdeas('Test');
    assert.ok(studio.openuiResponse.includes('Morning mist') && !ideaStore.looking);

    globalThis.fetch = () => new Promise((r) => (release = () => r(answer([warm]))));
    const late = app.bringIdeas('Test');
    await app.streamProgram(BASE, 0);
    release();
    await late;
    assert.ok(!studio.openuiResponse.includes('Warm it') && !ideaStore.looking);

    globalThis.fetch = async () => new Response('no', { status: 500 });
    await app.bringIdeas('Test');
    assert.ok(studio.openuiResponse.includes('Rescue the highlights'), 'the AI is unreachable: from the histogram');
  } finally {
    globalThis.fetch = real;
  }
});
