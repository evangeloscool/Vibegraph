import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { load } from './loadApp.mjs';

const app = await load(`
  export { studio } from './studio.svelte';
  export { wikiEntries, wikiEntry } from './wiki/catalog';
  export { WIKI_GROUPS } from './wiki/groups';
  export { catalogueText, lookUp } from './wiki/forAi';
  export { FILTER_LIST } from './effects/filters';
  export { toolGroups } from './ai/tools/manifest';
  export { editorTools } from './ai/editorCommands';
  export { loopTools } from './ai/agent/loopTools';
  export { agentSystemPrompt } from './ai/agent/prompt';
  export { executeStudioTool } from './ai/studioTools';
`);
const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const entries = app.wikiEntries();
const covered = new Set(entries.flatMap((e) => e.covers ?? []));
const quoted = (text) => [...text.matchAll(/'([^']+)'/g)].map((m) => m[1]);
/** The names in a type like: type X = 'a' | 'b'; */
const union = (source, name) => quoted(new RegExp(`type ${name} =([^;]+);`).exec(source)[1]);

test('every tool, panel and side panel of the app has a page in the catalogue', () => {
  const studio = read('src/lib/studio.svelte.ts');
  const tools = union(studio, 'ActiveTool').filter((t) => t !== 'hand'); // only moves the view
  assert.ok(tools.length > 12);
  for (const t of tools) assert.ok(covered.has(`tool:${t}`), `no page covers the tool "${t}"`);
  const panels = union(read('src/lib/openui/library.ts'), 'BuiltinConsoleId');
  assert.ok(panels.length > 7);
  for (const p of panels) assert.ok(covered.has(`panel:${p}`), `no page covers the panel "${p}"`);
  const sides = quoted(/openSidePanel: \(\(id: ([^)]+)\)/.exec(studio)[1]).filter((s) => s !== 'edit'); // the sidebar itself
  assert.ok(sides.length > 3);
  for (const s of sides) assert.ok(covered.has(`side:${s}`), `no page covers the side panel "${s}"`);
});

/** Menu commands that are not features: files, undo, the view, and the app itself. */
const PLAIN_COMMANDS = new Set(
  `New Document…|Open Photo or Project…|Save Project|Save Project As…|Close Document|Undo|Redo|Reset All Edits|Preferences…
  |Move Up|Move Down|Delete Layer|Deselect|Zoom In|Zoom Out|Zoom to Fit|Selection Outline|Rulers|Snap|Guides
  |Toggle Full Screen|Take the Tour|Reset Workspace`
    .split('|')
    .map((s) => s.trim()),
);
test('every menu command has a page, or is listed here as a plain command', () => {
  const menu = read('src/lib/components/shell/AppMenu.svelte');
  const labels = [...menu.matchAll(/<span>([^<]*(?:\{[^}]*\}[^<]*)*)<\/span>/g)]
    .map((m) =>
      m[1]
        .replace(/\{[^{}]*\? 'Release Clipping Mask' : 'Create Clipping Mask'\}/, 'Create Clipping Mask')
        .replace(/\{[^}]*\}/g, '')
        .replaceAll('&hellip;', '…')
        .trim(),
    )
    .filter(Boolean);
  assert.ok(labels.length > 45, `${labels.length} menu commands found`);
  const missing = labels.filter((l) => !PLAIN_COMMANDS.has(l) && !covered.has(`menu:${l}`));
  assert.deepEqual(missing, []);
});

test('pages are complete and lead somewhere', () => {
  const ids = new Set(entries.map((e) => e.id));
  assert.equal(ids.size, entries.length, 'ids are unique');
  const groups = new Set(app.WIKI_GROUPS.map((g) => g.id));
  for (const e of entries) {
    assert.ok(e.summary && e.name && e.goodFor, `${e.id} says what it is and what it is good for`);
    assert.ok(groups.has(e.group), `${e.id} is in a known group`);
    assert.ok(e.render || e.noPreview, `${e.id} has a preview or says why not`);
    for (const r of e.related) assert.ok(ids.has(r), `${e.id} points to ${r}`);
  }
});

test('the agent is told about every tool, effect and page', () => {
  const prompt = app.agentSystemPrompt();
  const all = { ...Object.assign({}, ...app.toolGroups().map((g) => g.tools)), ...app.editorTools, ...app.loopTools };
  assert.ok(Object.keys(all).length > 55);
  for (const [name, tool] of Object.entries(all)) {
    assert.ok(tool.about.length > 20 && tool.args.startsWith('{'), `${name} is described`);
    assert.match(prompt, new RegExp(`^${name}$`, 'm'), name);
    assert.ok(prompt.includes(tool.args), `${name} shows its arguments`);
  }
  for (const f of app.FILTER_LIST) assert.match(prompt, new RegExp(`^${f.id} \\[`, 'm'), f.id);
  for (const e of entries) if (!e.id.startsWith('tool:')) assert.ok(prompt.includes(`${e.id} ${e.name}: `), e.id);
  assert.ok(!/undefined|\[object/.test(prompt));
});

test('the agent can read, open and apply what is in the catalogue', async () => {
  const run = (name, args) => app.executeStudioTool(name, args, { signal: { aborted: false }, thought: '' });
  assert.match(
    (await run('look_up', { ids: ['gaussianBlur'] })).summary,
    /Parameters for apply_effect "gaussianBlur": radius/,
  );
  assert.match((await run('look_up', { query: 'panorama' })).summary, /feature:merge/);
  assert.match((await run('look_up', { query: 'straighten leaning buildings' })).summary, /feature:lens/);
  assert.equal((await run('look_up', { query: 'xyzzy' })).ok, false);

  assert.equal((await run('open_feature', { id: 'feature:nothing' })).ok, false);
  assert.match((await run('open_feature', { id: 'tool:median' })).summary, /apply_effect with "median"/);
  app.studio.uploadedImageUrl = 'photo';
  app.studio.pushSnapshot('Open');
  assert.ok((await run('open_feature', { id: 'feature:pen' })).ok);
  assert.equal(app.studio.activeTool, 'pen');
  assert.equal(app.studio.history.length, 1, 'opening a tool is not an edit');

  const look = entries.find((e) => e.id.startsWith('look:'));
  assert.ok((await run('apply_look', { id: look.id })).ok);
  assert.equal(app.studio.adjustments.presetId, look.id.slice(5));
  assert.equal(app.studio.history.length, 2);
  assert.equal((await run('apply_look', { id: 'feature:pen' })).ok, false);
});

test('a photo opens as it was taken: no setting starts anywhere but neutral', async () => {
  const { defaultAdjustments, LOOK_PRESETS } = await load(
    `export { defaultAdjustments } from './studio.svelte'; export { LOOK_PRESETS } from './presets/looks';`,
  );
  const { presetId, ...sliders } = defaultAdjustments();
  for (const [name, value] of Object.entries(sliders)) assert.ok(value === 0 || value === false, `${name}: ${value}`);
  // and the look it says it has changes nothing either
  const { id, name, about, ...natural } = LOOK_PRESETS.find((l) => l.id === presetId);
  for (const [key, value] of Object.entries(natural)) assert.ok(!value, `${name} sets ${key} to ${value}`);
});
