// How the agent plans, remembers and works through a request, with a scripted model.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { chat, fixture, run } from './agentHarness.mjs';

const plan = (...items) => items.map(([text, status]) => ({ text, status }));
const act = (action, args = {}) => ({ action, args });
const asked = (n) => fixture.requests.at(n).userPrompt;

beforeEach(() => {
  Object.assign(fixture, {
    tools: [],
    requests: [],
    toasts: [],
    results: {},
    steps: [],
    picked: null,
    ideas: null,
    askedIdeas: null,
    questions: [],
    answers: [],
    openuiResponse: '',
    selectedObjectId: null,
    hasImageModelConfigured: true,
    parts: { layers: [], masks: [], texts: [] },
  });
  chat.forget(null);
  chat.shown = false;
});

test('several calls from one answer run in order without asking again', async () => {
  fixture.steps = [
    {
      thought: 'Title first',
      actions: [act('add_text_layer', { text: 'Hi' }), act('set_layer_opacity', { opacity: 60 })],
    },
    act('finish'),
    act('finish'),
  ];
  await run('Add a title Hi at 60%');
  assert.deepEqual(fixture.tools, ['add_text_layer', 'set_layer_opacity']);
  assert.equal(fixture.requests.length, 3, 'one for the work, one to finish, one to compare before and after');
});

test('calls after a failed one are not run, and the agent is told', async () => {
  fixture.results = { set_layer_blend: () => ({ ok: false, summary: 'No target layer found' }) };
  fixture.steps = [
    { actions: [act('add_text_layer'), act('set_layer_blend'), act('set_layer_opacity')] },
    act('finish'),
  ];
  await run('Add a title');
  assert.deepEqual(fixture.tools, ['add_text_layer', 'set_layer_blend']);
  assert.match(asked(1), /set_layer_blend \(FAILED\).*No target layer found.*Not run.*set_layer_opacity/);
});

test('nothing is built on a new mask before it was looked at', async () => {
  fixture.steps = [
    { actions: [act('mask_object', { target: 'van' }), act('edit_selected_mask', { hue: 40 })] },
    act('finish'),
  ];
  await run('Recolour the van');
  assert.deepEqual(fixture.tools, ['mask_object']);
  assert.match(asked(1), /has to be looked at first: edit_selected_mask/);
});

test('it is told its plan, its own reasoning and the results', async () => {
  fixture.steps = [
    {
      thought: 'The sky is flat, a gradient mask suits it',
      plan: plan(['Darken the sky', 'doing'], ['Add a title', 'todo']),
      actions: [act('manage_mask', { action: 'linear' })],
    },
    { plan: plan(['Darken the sky', 'done'], ['Add a title', 'doing']), actions: [act('add_text_layer')] },
    {
      plan: plan(['Darken the sky', 'done'], ['Add a title', 'done']),
      ...act('finish', { summary: 'Darker sky, new title.' }),
    },
  ];
  await run('Darken the sky and add a title');
  assert.match(asked(1), /\[>\] Darken the sky\n\[ \] Add a title/);
  assert.match(asked(1), /You thought: "The sky is flat, a gradient mask suits it"/);
  assert.match(asked(2), /\[x\] Darken the sky\n\[>\] Add a title/);
  assert.equal(fixture.toasts.at(-1), 'Darker sky, new title.');
});

test('it cannot finish while a part of the plan is open, once', async () => {
  const open = plan(['Darken the sky', 'done'], ['Add a title', 'todo']);
  fixture.steps = [
    { plan: open, actions: [act('manage_mask', { action: 'linear' })] },
    act('finish'),
    { plan: plan(['Darken the sky', 'done'], ['Add a title', 'done']), actions: [act('add_text_layer')] },
    act('finish'),
  ];
  await run('Darken the sky and add a title');
  assert.deepEqual(fixture.tools, ['manage_mask', 'add_text_layer']);
  assert.match(asked(2), /Still open in your plan: Add a title/);
});

test('"done" on one part does not end a plan with more in it', async () => {
  fixture.steps = [
    {
      plan: plan(['Undo the blur', 'doing'], ['Add a title', 'todo']),
      actions: [act('history_action', { op: 'undo' })],
      done: true,
    },
    { plan: plan(['Undo the blur', 'done'], ['Add a title', 'done']), actions: [act('add_text_layer')] },
    act('finish'),
  ];
  await run('Undo the blur and add a title');
  assert.deepEqual(fixture.tools, ['history_action', 'add_text_layer']);
});

test('each part of a plan can have one generated picture, and rewording buys no more', async () => {
  const items = (a, b) => plan(['Add a hat', a], ['Add a bird', b]);
  fixture.steps = [
    { plan: items('doing', 'todo'), ...act('add_object', { prompt: 'a hat' }) },
    { plan: items('doing', 'todo'), ...act('add_object', { prompt: 'a nicer hat' }) },
    { plan: items('done', 'doing'), ...act('add_object', { prompt: 'a bird' }) },
    { plan: items('done', 'doing'), ...act('add_object', { prompt: 'a better bird' }) },
  ];
  await run('Add a hat and a bird');
  assert.deepEqual(fixture.tools, ['add_object', 'add_object']);
  assert.match(asked(2), /this item already had its generated picture/);
});

test('one part that fails does not stop the others', async () => {
  fixture.results = { add_object: () => ({ ok: false, summary: 'The image model refused' }) };
  fixture.steps = [
    { plan: plan(['Add a hat', 'doing'], ['Add a title', 'todo']), ...act('add_object', { prompt: 'a hat' }) },
    { plan: plan(['Add a hat', 'skipped'], ['Add a title', 'doing']), ...act('add_text_layer') },
    {
      plan: plan(['Add a hat', 'skipped'], ['Add a title', 'done']),
      ...act('finish', { summary: 'Title added, no hat.' }),
    },
  ];
  await run('Add a hat and a title');
  assert.deepEqual(fixture.tools, ['add_object', 'add_text_layer']);
  assert.equal(fixture.toasts.at(-1), 'Title added, no hat.');
});

test('short names reach the tools as real ids, and unknown ones are explained', async () => {
  fixture.parts = {
    layers: [
      { id: 'layer-9f2', name: 'Bird' },
      { id: 'layer-77a', name: 'Cloud' },
    ],
    masks: [{ id: 'sam-1', name: 'Sky' }],
    texts: [],
  };
  fixture.steps = [
    act('set_layer_opacity', { layerId: 'L2', opacity: 40 }),
    act('set_layer_opacity', { layerId: 'L7', opacity: 40 }),
    act('apply_effect', { tool: 'fog', maskId: 'M1' }),
    act('set_layer_opacity', { layerId: 'bird', opacity: 40 }),
  ];
  fixture.results = { set_layer_opacity: (a) => ({ ok: true, summary: `Changed ${a.layerId}` }) };
  const seen = [];
  const execute = fixture.tools.push.bind(fixture.tools);
  fixture.tools.push = (name) => (seen.push({ name, ...fixture.lastArgs }), execute(name));
  await run('Fade the cloud');
  assert.equal(seen[0].layerId, 'layer-77a');
  assert.match(asked(1), /Changed L2/);
  assert.match(asked(2), /there is no L7 now\. There is: L1 "Bird", L2 "Cloud", M1 "Sky"/);
  assert.deepEqual([seen[1].tool, seen[1].target, seen[1].maskId], ['fog', 'object', undefined]);
  assert.equal(fixture.selectedObjectId, 'sam-1');
  assert.equal(seen[2].layerId, 'layer-9f2', 'a name works too');
});

test('the next request knows what the last one did', async () => {
  fixture.steps = [act('add_text_layer', { text: 'Kyoto' }), act('finish', { summary: 'Added Kyoto at the top.' })];
  await run('Add the title Kyoto');
  fixture.requests = [];
  fixture.steps = [act('edit_text', {}), act('finish')];
  await run('Make it bigger');
  assert.match(asked(0), /EARLIER REQUESTS[^]*"Add the title Kyoto" -> Added Kyoto at the top\./);
});

test('moving layers counts as an edit to compare with the original', async () => {
  fixture.steps = [
    { actions: [act('transform_layer', { dx: 0.1 }), act('manage_layer', { action: 'hide' })] },
    act('finish'),
    act('finish'),
  ];
  await run('Move the bird and hide the cloud');
  assert.equal(fixture.requests.length, 3);
  assert.match(asked(2), /Compare BEFORE and NOW/);
});

test('failing again and again ends the run', async () => {
  fixture.results = { set_layer_blend: () => ({ ok: false, summary: 'No target layer found' }) };
  fixture.steps = Array.from({ length: 12 }, (_, i) => act('set_layer_blend', { blendMode: 'mode' + i }));
  await run('Blend it');
  assert.equal(fixture.tools.length, 5);
  assert.equal(fixture.toasts.at(-1), 'No target layer found');
});

test('ideas come with the answer that ends the work, without another request', async () => {
  const idea = { use: 'tool:fog', title: 'Morning mist', why: 'The valley is flat behind the trees' };
  fixture.steps = [
    { actions: [act('add_text_layer')] },
    { actions: [act('finish', { summary: 'Title added.' })], suggestions: [idea] },
  ];
  await run('Add a title');
  assert.deepEqual(fixture.ideas, [idea]);
  assert.equal(fixture.askedIdeas, null);
  assert.equal(fixture.requests.length, 2);
});

test('when the work ends without ideas, they are asked for on their own', async () => {
  fixture.steps = [{ actions: [act('add_text_layer')] }, act('finish', { summary: 'Title added.' })];
  await run('Add a title');
  assert.equal(fixture.ideas, null);
  assert.match(fixture.askedIdeas, /"Add a title".*Title added\./);
});

test('a panel opened for the user keeps only what it is for', async () => {
  fixture.steps = [{ actions: [act('open_feature', { id: 'feature:lens' })], suggestions: [{ use: 'tool:fog' }] }];
  await run('Where are the lens corrections?');
  assert.equal(fixture.ideas, null);
  assert.equal(fixture.askedIdeas, null);
});

test('"now the windows too" comes with what was done to the door, and how', async () => {
  fixture.steps = [
    { actions: [act('mask_object', { target: 'door', paint: true })] },
    {
      actions: [act('edit_selected_mask', { tintHex: '#f2c500', tintStrength: 95 })],
      done: false,
    },
    { ...act('finish'), reply: 'The door is yellow now.' },
    { ...act('finish'), reply: 'The door is yellow now.' },
  ];
  await run('Make the door yellow');
  assert.equal(chat.here.entries.at(-1).reply, 'The door is yellow now.');
  fixture.requests = [];
  fixture.steps = [{ actions: [act('mask_object', { target: 'windows', paint: true })] }, act('finish')];
  await run('Now the windows too');
  assert.match(
    asked(0),
    /EARLIER REQUESTS[^]*"Make the door yellow" -> The door is yellow now\.[^]*mask_object [^]*"paint":true[^]*edit_selected_mask [^]*"tintHex":"#f2c500","tintStrength":95/,
  );
  assert.ok(!asked(0).includes('"Now the windows too" ->'), 'the running request is not listed as an earlier one');
});

test('an unclear request is asked about once, and the answer is used', async () => {
  fixture.answers = ['The left door'];
  fixture.steps = [
    act('ask_user', { question: 'Which door?', options: ['The left door', 'The right door', 'Both'] }),
    { ...act('edit_selected_mask', { hue: 20 }), done: true, reply: 'The left door is orange.' },
    act('finish'),
  ];
  await run('Make the door orange');
  assert.deepEqual(fixture.questions, [['Which door?', 'The left door', 'The right door', 'Both']]);
  assert.match(asked(1), /The user answered: "The left door"/);
  assert.deepEqual(fixture.tools, ['edit_selected_mask']);
  assert.deepEqual(
    chat.here.entries.at(-1).lines.map((l) => `${l.from}: ${l.text}`),
    ['ai: Which door?', 'user: The left door'],
  );
});

test('it cannot keep asking, and no answer changes nothing', async () => {
  const ask = (n) => act('ask_user', { question: `Question ${n}?`, options: ['Yes', 'No'] });
  fixture.answers = ['Yes', 'Yes', 'Yes'];
  fixture.steps = [ask(1), ask(2), ask(3), act('add_text_layer'), act('finish')];
  await run('Do something');
  assert.equal(fixture.questions.length, 2);
  assert.match(asked(3), /You asked enough/);
  assert.deepEqual(fixture.tools, ['add_text_layer']);

  fixture.tools = [];
  fixture.answers = [];
  fixture.steps = [ask(1)];
  await run('Do something else');
  assert.deepEqual(fixture.tools, []);
  assert.equal(chat.here.entries.at(-1).state, 'failed');
  assert.match(chat.here.entries.at(-1).reply, /nothing was changed/);
});

test('a question of the user is answered without touching the photo or the sidebar', async () => {
  chat.shown = true;
  fixture.panel = 'as it was';
  fixture.steps = [act('answer', { text: 'The sky is overexposed, so it has no detail left.' })];
  await run('Why is the sky white?');
  assert.deepEqual(fixture.tools, []);
  assert.equal(fixture.panel, 'as it was');
  assert.equal(chat.here.entries.at(-1).reply, 'The sky is overexposed, so it has no detail left.');
  assert.deepEqual(fixture.toasts, [], 'the conversation is on screen, so no message on top');
});

test('advice comes with ideas to click, and changes nothing', async () => {
  const idea = { use: 'slider:shadows', title: 'Open the shadows' };
  fixture.steps = [{ ...act('answer', { text: 'The face is a little dark.' }), suggestions: [idea] }];
  await run('What would you improve?');
  assert.deepEqual(fixture.tools, []);
  assert.equal(chat.here.entries.at(-1).reply, 'The face is a little dark.');
  assert.deepEqual(fixture.ideas, [idea]);
});

test('"done" without another action is an answer, not a problem', async () => {
  const done = { thought: 'Looks right', actions: [], done: true, reply: 'It has a film look now.' };
  fixture.steps = [act('apply_effect', { tool: 'grain' }), done, done];
  await run('Make it look like film');
  assert.equal(chat.here.entries.at(-1).reply, 'It has a film look now.');
  assert.notEqual(chat.here.entries.at(-1).state, 'failed');
});

test('an answer that makes no sense is asked for once more', async () => {
  const nonsense = { thought: 'Hm' };
  fixture.steps = [act('apply_effect', { tool: 'grain' }), nonsense, act('finish'), act('finish')];
  await run('Add grain');
  assert.notEqual(chat.here.entries.at(-1).state, 'failed');
  fixture.requests = [];
  fixture.steps = [act('apply_effect', { tool: 'grain' }), nonsense, nonsense, act('finish')];
  await run('Add grain');
  assert.equal(fixture.requests.length, 3, 'but not again and again');
  assert.equal(chat.here.entries.at(-1).state, 'failed');
  assert.match(chat.here.entries.at(-1).reply, /What was done so far stays/);
});

test('the last answer can bring the reply, and a failure says why', async () => {
  fixture.steps = [{ ...act('history_action', { op: 'undo' }), done: true, reply: 'The blur is gone.' }];
  await run('Take the blur away again');
  assert.equal(chat.here.entries.at(-1).reply, 'The blur is gone.');
  fixture.results = { set_layer_blend: () => ({ ok: false, summary: 'No target layer found' }) };
  fixture.steps = [act('set_layer_blend'), act('finish')];
  await run('Blend it');
  assert.equal(chat.here.entries.at(-1).state, 'failed');
  assert.match(chat.here.text(), /"Blend it" -> not finished: No target layer found/);
});

test('a late answer gets one quicker try; other failures end it at once', async () => {
  const late = () => new Error('Vision request timed out');
  const failed = () => ({ ok: false, summary: 'Not found' });
  fixture.results = { mask_object: failed };
  fixture.steps = [act('mask_object', { target: 'shutters' }), late(), act('add_text_layer'), act('finish')];
  await run('Make the shutters green');
  assert.deepEqual(
    fixture.requests.slice(1, 3).map((r) => r.effort),
    ['medium', 'low'],
    'a failed step is thought over, and the second try is quick',
  );
  assert.deepEqual(fixture.tools, ['mask_object', 'add_text_layer']);

  fixture.requests = [];
  fixture.steps = [act('add_text_layer'), late(), late(), act('finish')];
  await run('Add a title');
  assert.equal(fixture.requests.length, 3);
  assert.match(chat.here.entries.at(-1).reply, /too long/);

  fixture.requests = [];
  fixture.steps = [act('add_text_layer'), new Error('LLM API error (429): quota'), act('finish')];
  await run('Add a title');
  assert.equal(fixture.requests.length, 2, 'a used-up limit is not asked again');
});

/** The user writes while the first tool is at work. */
const writes = (...texts) => {
  const messages = texts.map((text, i) => ({ id: `F${i + 1}`, text }));
  fixture.results = {
    add_text_layer: () => {
      fixture.run.inbox = messages;
      fixture.results = {};
      return { ok: true, summary: 'Added' };
    },
  };
};
const waiting = () => chat.here.waiting.map((w) => w.text);

test('a message in between is read at once: calls that were planned do not run first', async () => {
  writes('and make it red');
  fixture.steps = [
    { actions: [act('add_text_layer'), act('set_layer_opacity', { opacity: 50 })] },
    { actions: [act('edit_text', { color: 'red' })], followUps: [{ id: 'F1', as: 'add' }] },
    act('finish'),
    act('finish'),
  ];
  await run('Add a title');
  assert.deepEqual(fixture.tools, ['add_text_layer', 'edit_text']);
  assert.match(asked(1), /THE USER WROTE THIS WHILE YOU WORKED[^]*F1: "and make it red"/);
  assert.match(asked(1), /because the user wrote something: set_layer_opacity/);
  assert.match(asked(2), /Updated user direction: and make it red/);
  assert.ok(!asked(2).includes('THE USER WROTE THIS'), 'told once');
  assert.deepEqual(
    chat.here.entries.at(-1).lines.map((l) => l.text),
    ['and make it red'],
  );
});

test('a separate job waits, and is not part of this one', async () => {
  writes('then crop it to a square', 'bigger please');
  fixture.steps = [
    act('add_text_layer'),
    {
      actions: [act('edit_text', { size: 0.2 })],
      followUps: [
        { id: 'F1', as: 'after' },
        { id: 'F2', as: 'correct' },
      ],
    },
    act('finish'),
    act('finish'),
  ];
  await run('Add a title');
  assert.deepEqual(waiting(), ['then crop it to a square']);
  assert.match(asked(2), /WAITING FOR LATER[^]*"then crop it to a square"/);
  assert.ok(!asked(2).includes('Updated user direction: then crop'));
  assert.match(asked(2), /Updated user direction: bigger please/);
});

test('when the AI does not say what a message is, it counts right away', async () => {
  writes('blue');
  fixture.steps = [act('add_text_layer'), act('edit_text', { color: 'blue' }), act('finish'), act('finish')];
  await run('Add a title');
  assert.deepEqual(waiting(), []);
  assert.match(asked(2), /Updated user direction: blue/);
});

test('"never mind" ends it without calling that a failure', async () => {
  fixture.results = {
    look_up: () => {
      fixture.run.inbox = [{ id: 'F1', text: 'never mind' }];
      return { ok: true, summary: 'Read' };
    },
  };
  fixture.steps = [
    act('look_up', { query: 'fog' }),
    { ...act('finish'), followUps: [{ id: 'F1', as: 'correct' }], reply: 'Fine, nothing was changed.' },
  ];
  await run('Add fog');
  assert.equal(chat.here.entries.at(-1).state, 'done');
  assert.equal(chat.here.entries.at(-1).reply, 'Fine, nothing was changed.');
});

test('what it could not read any more becomes the next request, and waits if the AI is gone', async () => {
  writes('and a frame');
  fixture.steps = [act('add_text_layer')];
  await run('Add a title');
  assert.deepEqual(waiting(), ['and a frame']);
});
