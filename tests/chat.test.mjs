// One conversation for each photo: requests, shortcuts, clicked ideas and what was done by hand.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { load } from './loadApp.mjs';

const app = await load(`
  export { studio } from './studio.svelte';
  export { chat } from './ai/chat.svelte';
  export { aiCursor } from './ai/aiCursor.svelte';
  export { filmstrip } from './batch/filmstrip.svelte';
  export { handleUserIntent } from './ai/directEdits';
  export { runIdea } from './ai/requests/idea';
  export { parseIdeas } from './ai/ideas';
  export { whatHappened } from './ai/panels';
  export { flushSync } from 'svelte';
  export { derived, effect_root, get, render_effect } from 'svelte/internal/client';
  export { askUser, stepPlanner, askUserStepViaOpenUI } from './ai/stepPlanner.svelte';
`);
const { studio, chat, filmstrip, handleUserIntent } = app;
globalThis.document ??= { querySelector: () => null, querySelectorAll: () => [] };
globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 1);
globalThis.cancelAnimationFrame ??= clearTimeout;
globalThis.innerWidth ??= 1400;
globalThis.innerHeight ??= 900;

beforeEach(() => {
  filmstrip.activeId = 'one';
  chat.forget('one');
  chat.forget('two');
  studio.uploadedImageUrl = 'photo';
  studio.selectedObjectId = null;
  studio.resetAll();
  studio.history = [];
  studio.pushSnapshot('Open Photo');
  studio.settings = { ...studio.settings, mainEngine: 'gemini', geminiKey: '' };
});
const said = () => chat.here.entries.map((e) => `${e.kind}: ${e.said} -> ${e.reply}`);

test('shortcuts are part of the conversation, with an answer in plain words', async () => {
  await handleUserIntent('rotate left');
  await handleUserIntent('undo');
  await handleUserIntent('undo');
  assert.deepEqual(said(), [
    'ask: rotate left -> Rotated 90° to the left.',
    'ask: undo -> Undone: Rotate 270°.',
    'ask: undo -> There is nothing to undo.',
  ]);
  assert.ok(chat.here.entries[0].undone);
  assert.match(chat.here.text(), /"rotate left" -> Rotated 90° to the left\. \[UNDONE since/);
  await handleUserIntent('redo');
  assert.ok(!chat.here.entries[0].undone, 'redone counts again');
});

test('edits by hand are noticed, but not the ones a request made', async () => {
  studio.pushSnapshot('Exposure');
  studio.pushSnapshot('Exposure');
  studio.pushSnapshot('Crop');
  assert.deepEqual(chat.here.byHand, ['Exposure', 'Crop']);
  assert.match(chat.here.text(), /by hand, just now: Exposure, Crop/);
  await handleUserIntent('flip it');
  assert.deepEqual(said(), ['hand: Exposure, Crop -> ', 'ask: flip it -> Flipped left to right.']);
  assert.deepEqual(chat.here.byHand, []);
  studio.pushSnapshot('AI settings');
  assert.deepEqual(chat.here.byHand, [], 'values an AI panel brought along');
  studio.pushSnapshot('Vignette');
  assert.deepEqual(chat.here.byHand, ['Vignette']);
  studio.undo();
  assert.deepEqual(chat.here.byHand, [], 'taken back again');
});

test('a clicked idea is remembered with its settings', async () => {
  const [idea] = app.parseIdeas([{ use: 'slider:warmth', title: 'Warm it', why: 'x', values: { warmth: 20 } }]);
  await app.runIdea(idea);
  assert.deepEqual(said(), ['idea: Warm it -> Temperature is on.']);
  assert.match(chat.here.text(), /clicked your idea "Warm it"[^]*slider:warmth \{"warmth":20\}/);
  assert.match(app.whatHappened(), /Earlier on this photo[^]*Warm it/, 'the sidebar AI knows too');
  assert.deepEqual(chat.here.byHand, []);
});

test('each photo has its own', async () => {
  await handleUserIntent('rotate left');
  const history = studio.history;
  filmstrip.activeId = 'two';
  studio.history = [];
  studio.pushSnapshot('Open Photo');
  assert.equal(chat.here.entries.length, 0);
  filmstrip.activeId = 'one';
  studio.history = history;
  studio.activeHistoryIndex = history.length - 1;
  assert.equal(chat.here.entries.length, 1);
  assert.deepEqual(chat.here.byHand, []);
});

test('the request that runs is not told to itself, and one inside another is one', async () => {
  await chat.during('ask', 'Outer', async (entry) => {
    await chat.during('ask', 'Inner', async (same) => assert.equal(same, entry));
    studio.pushSnapshot('Step');
    assert.equal(chat.here.text(), '');
  });
  assert.deepEqual(said(), ['ask: Outer -> Done: Step.']);
  assert.equal(chat.here.entries[0].steps.length, 1);
});

test('a full history that dropped old steps does not make them undone', async () => {
  await handleUserIntent('rotate left');
  for (let i = 0; i < 70; i++) studio.pushSnapshot(`Step ${i}`);
  assert.ok(!chat.here.entries[0].undone);
});

test('a question can be clicked, typed or dismissed', async () => {
  const { askUser, stepPlanner } = app;
  const clicked = askUser('Which "door"?', ['Left', 'Right']);
  assert.match(stepPlanner.activeProgram, /^root = StepChoice\("Which \\"door\\"\?"/);
  stepPlanner.choose(stepPlanner.activePlanId, 'Right');
  assert.equal(await clicked, 'Right');
  const typed = askUser('Which door?', ['Left', 'Right']);
  stepPlanner.type('the small one behind');
  assert.equal(await typed, 'the small one behind');
  const dismissed = askUser('Which door?', ['Left', 'Right']);
  stepPlanner.cancel(stepPlanner.activePlanId);
  assert.equal(await dismissed, null);
  assert.equal(stepPlanner.activeProgram, '');
});

test('what is on screen follows from the first request on', async () => {
  // The way a component reads it: the first to look, through a derived value
  let seen;
  const stop = app.effect_root(() => {
    const replies = app.derived(() => chat.here.entries.map((e) => e.reply).join());
    app.render_effect(() => void (seen = app.get(replies)));
  });
  app.flushSync();
  assert.equal(seen, '');
  await handleUserIntent('rotate left');
  app.flushSync();
  stop();
  assert.equal(seen, 'Rotated 90° to the left.');
});

test('requests for later wait in line, can be taken back, and start one by one', async () => {
  const started = [];
  studio.runDirectEdit = async (text) => void started.push(text);
  await chat.during('ask', 'Working', async () => {
    for (const t of ['Add a title', 'Crop it', 'Warm it']) chat.later(t);
    chat.next();
    assert.deepEqual(started, [], 'not while something runs');
    chat.drop(chat.here.waiting[1].id);
  });
  chat.next();
  chat.next();
  chat.next();
  assert.deepEqual(started, ['Add a title', 'Warm it']);
  studio.runDirectEdit = null;
});

test('after a stop they wait for the user, who can start any of them', async () => {
  const started = [];
  studio.runDirectEdit = async (text) => void started.push(text);
  await chat.during('ask', 'Working', async () => {
    chat.later('Add a title');
    chat.later('Crop it');
    app.aiCursor.stop();
  });
  assert.equal(chat.here.entries.at(-1).state, 'stopped');
  assert.equal(chat.here.entries.at(-1).reply, 'Stopped.');
  chat.next();
  assert.deepEqual(started, []);
  chat.next(chat.here.waiting[1].id);
  assert.deepEqual(started, ['Crop it']);
  chat.next();
  assert.deepEqual(started, ['Crop it', 'Add a title'], 'and the rest follows');
  studio.runDirectEdit = null;
});

test('one run making way for the next is not a stop by the user', async () => {
  await chat.during('ask', 'Working', async () => {
    app.aiCursor.startRun(1);
    const second = app.aiCursor.startRun(1);
    second.say('and a title');
    assert.equal(second.pending, 'and a title');
    app.aiCursor.endRun(second);
  });
  assert.equal(chat.here.entries.at(-1).state, 'done');
  assert.equal(chat.here.paused, false);
});

test('what waits for one photo never runs on another', async () => {
  const started = [];
  studio.runDirectEdit = async (text) => void started.push(text);
  await chat.during('ask', 'Working', async () => chat.later('Add a title'));
  filmstrip.activeId = 'two';
  chat.next();
  assert.deepEqual(started, []);
  filmstrip.activeId = 'one';
  chat.next();
  assert.deepEqual(started, ['Add a title']);
  studio.runDirectEdit = null;
});
