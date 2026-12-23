import { layerScope } from '../layers/layerScope.svelte';
import { addLayerEffect, layerEffect } from '../layers/smartObjects';
import { isLuna } from './modelDefaults';
import { geminiText, geminiUrl, visionConnection } from './connection';
import { fitsScope, requestsWholePhoto, type PanelScope } from './editScope';
import { suppressAiAutoApplyForNextRun } from '../openui/aiApply';
/**
 * The sidebar's generated panels: streaming them in, stopping them, going back to earlier ones, and
 * the built-in panels used without an AI.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { BUILTIN_OPENUI_PROGRAMS, getStudioSystemPrompt, type BuiltinConsoleId } from '../openui/library';
import {
  buildIntentSuggestionConsole,
  buildObjectConsole,
  buildWholeSceneConsole,
  withKeySetup,
} from '../openui/objectConsoles';
import { studio, type AiTurn } from '../studio.svelte';
import { buildCatalogConsole, buildToolConsole, buildToolIntentConsole, matchToolIntent } from '../openui/toolConsoles';
import { getFilterDef, type ToolTarget } from '../effects/filters';
import { isTauriRuntime, stripDataUrlPrefix, stripMarkdownFences } from './runtime';

import { createParser } from '@openuidev/svelte-lang';
import { vibegraphLibrary } from '../openui/library';
import { aiCursor } from './aiCursor.svelte';
import { aiErrorText, isRequestFailure } from './aiError';
import { backupIdeas, parseIdeas, withIdeas, type Idea } from './ideas';
import { ideaStore } from './ideaStore.svelte';
import { chat } from './chat.svelte';

let activeStreamSeq = 0;
let pending: AbortController | undefined;
function nextPanel(review = false) {
  pending?.abort();
  pending = new AbortController();
  studio.reviewingPanel = review;
  if (aiCursor.animating) aiCursor.reset();
  return ++activeStreamSeq;
}

export function validPanel(text: string, scope?: PanelScope) {
  try {
    const { root, meta } = createParser(vibegraphLibrary.toJSONSchema()).parse(text);
    return (
      (!scope || fitsScope(root, scope)) &&
      root?.typeName === 'Console' &&
      !meta.incomplete &&
      !meta.unresolved.length &&
      !meta.errors.length &&
      Array.isArray(root.props.children) &&
      root.props.children.some(Boolean)
    );
  } catch {
    return false;
  }
}

/** The ideas in a panel, wherever they are in it. */
function ideasIn(program: string): Idea[] {
  if (!program.includes('Recommendations(')) return [];
  const find = (node: unknown): unknown => {
    if (!node || typeof node !== 'object') return undefined;
    const { typeName, props } = node as { typeName?: string; props?: Record<string, unknown> };
    if (typeName === 'Recommendations') return props?.items;
    const children = props?.children;
    return Array.isArray(children) ? children.map(find).find((items) => items !== undefined) : undefined;
  };
  try {
    return parseIdeas(find(createParser(vibegraphLibrary.toJSONSchema()).parse(program).root));
  } catch {
    return [];
  }
}

/** A finished panel's ideas are the ones on offer from now on. One without any leaves the last ones. */
function offerIdeas() {
  const found = ideasIn(studio.openuiResponse);
  if (found.length) ideaStore.set(found, studio.selectedObjectId);
}

/** Puts ideas into the panel that is open, without making the rest of it again. */
export function showIdeas(ideas: Idea[]) {
  const program = withIdeas(studio.openuiResponse, ideas);
  if (studio.isStreamingUI || !validPanel(program)) return;
  studio.openuiResponse = program;
  const turn = studio.aiTurns.find((t) => t.id === studio.aiTurnId);
  if (turn?.status === 'done') turn.program = program;
  offerIdeas();
}

// ---------------- Generative sidebar turns ----------------

let turnCounter = 0;

function consoleTitle(program: string): string {
  return /root\s*=\s*Console\("([^"]*)"/.exec(program)?.[1] ?? '';
}

function modelLabel(): string {
  const m = studio.settings.mainEngine === 'compatible' ? studio.settings.llmModel : studio.settings.geminiVisionModel;
  const name = (m || 'gemini-3.8-flash').replace(/^models\//, '');
  return name.replace(/^gemini-/i, 'Gemini ').replace(/-/g, ' ');
}

function beginTurn(label: string, kind: AiTurn['kind'], source: AiTurn['source'], steps: string[]): AiTurn {
  for (const t of studio.aiTurns) {
    if (t.status === 'thinking' || t.status === 'streaming') t.status = 'stopped';
  }
  studio.aiTurns.push({
    id: ++turnCounter,
    objectId: studio.selectedObjectId,
    label,
    kind,
    source,
    status: 'thinking',
    steps,
    step: 0,
    program: '',
    title: '',
    startedAt: performance.now(),
  });
  if (studio.aiTurns.length > 30) studio.aiTurns.splice(0, studio.aiTurns.length - 30);
  const turn = studio.aiTurns[studio.aiTurns.length - 1];
  studio.aiTurnId = turn.id;
  return turn;
}

function finishTurn(turn: AiTurn) {
  if (turn.status === 'stopped') return;
  turn.status = 'done';
  turn.step = turn.steps.length;
  turn.program = studio.openuiResponse;
  turn.title = consoleTitle(turn.program) || turn.title;
  turn.ms = Math.round(performance.now() - turn.startedAt);
}

/** The user pressed stop while controls were being made: keep what is usable. */
export function stopPanel() {
  const turn = studio.aiTurns.find((t) => t.id === studio.aiTurnId);
  if (!studio.isStreamingUI && turn?.status !== 'thinking' && turn?.status !== 'streaming') return;
  nextPanel();
  if (turn) turn.status = 'stopped';
  studio.isStreamingUI = false;
  if (!validPanel(studio.openuiResponse)) refreshSelectionPanel();
}

/** Open saved controls without re-running AI or re-applying its starting values. */
export function reviewControls(program: string, objectId: string | null = null) {
  nextPanel(true);
  studio.selectedObjectId = objectId;
  studio.activeTool = 'select';
  studio.isStreamingUI = false;
  studio.openuiErrors = [];
  studio.aiTurnId = null;
  studio.openuiRunId++;
  studio.openuiResponse = program;
  if (!program) ideaStore.clear();
  else offerIdeas();
}

export function reviewObject(id: string) {
  const obj = studio.sceneObjects.find((o) => o.id === id);
  if (obj) reviewControls(buildObjectConsole(obj), id);
}

/** Re-shows an earlier turn's panel without generating again. */
export function showTurn(id: number) {
  const turn = studio.aiTurns.find((t) => t.id === id);
  if (!turn || !turn.program) return;
  if (turn.objectId && !studio.sceneObjects.some((o) => o.id === turn.objectId)) {
    studio.showToast('This selection no longer exists', 'info', 2000);
    return;
  }
  studio.selectedObjectId = turn.objectId ?? null;
  studio.activeTool = 'select';
  nextPanel(true);
  studio.isStreamingUI = false;
  studio.openuiErrors = [];
  studio.openuiResponse = turn.program;
  studio.aiTurnId = id;
  offerIdeas();
}

/**
 * Streams a ready-made (offline) OpenUI program into the sidebar. `turn` ties it to a
 * conversation turn; when omitted a turn is created from the panel's title, and
 * `false` streams without touching the conversation.
 */
export async function streamProgram(program: string, delayMs = 18, turn?: AiTurn | false) {
  if (turn === undefined) {
    turn = beginTurn(consoleTitle(program) || 'Update', 'update', 'offline', ['Building the panel']);
  }
  const seq = nextPanel();
  studio.openuiRunId += 1;
  studio.isStreamingUI = true;
  studio.openuiErrors = [];
  studio.openuiResponse = '';

  const lines = program.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (seq !== activeStreamSeq) return;
    studio.openuiResponse += (i > 0 ? '\n' : '') + lines[i];
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
      if (seq !== activeStreamSeq) return;
    }
  }
  if (seq === activeStreamSeq) {
    studio.isStreamingUI = false;
    if (turn) finishTurn(turn);
    offerIdeas();
  }
}

/**
 * Streams the model's OpenUI answer into the sidebar as it arrives (Tauri, Gemini or any
 * OpenAI-compatible endpoint). Returns the full text; throws when the model can't be reached.
 */
async function streamAiOpenUI(
  userPrompt: string,
  seq: number,
  imageDataUrl: string | null,
  onFirstChunk: () => void,
  systemPrompt = getStudioSystemPrompt(),
  defer = false,
): Promise<string> {
  const { gemini, key, model, baseUrl } = visionConnection();
  let acc = '';
  let started = false;
  const push = (delta: string) => {
    if (seq !== activeStreamSeq) return;
    if (!started) {
      started = true;
      onFirstChunk();
    }
    acc += delta;
    if (!defer) studio.openuiResponse = stripMarkdownFences(acc);
  };

  if (isTauriRuntime()) {
    let unlisten: UnlistenFn | null = null;
    try {
      unlisten = await listen<string>(`openui:chunk:${seq}`, (ev) => push(ev.payload));
      const finalText = await invoke<string>('stream_openui_panel', {
        req: {
          systemPrompt,
          userPrompt,
          imageDataUrl,
          apiKey: key,
          baseUrl,
          model,
          streamId: seq,
        },
      });
      return stripMarkdownFences(finalText);
    } finally {
      unlisten?.();
    }
  }

  if (gemini) {
    await streamGeminiNativeOpenUI(key ?? '', model, systemPrompt, userPrompt, imageDataUrl, seq, push);
    return stripMarkdownFences(acc);
  }

  const endpoint = `${studio.settings.llmBaseUrl.replace(/\/$/, '')}/chat/completions`;
  const res = await fetch(endpoint, {
    signal: pending?.signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      stream: true,
      ...(isLuna(model) ? { reasoning_effort: 'none' } : { temperature: 0.2 }),
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: imageDataUrl
            ? [
                { type: 'text', text: userPrompt },
                { type: 'image_url', image_url: { url: imageDataUrl, detail: 'low' } },
              ]
            : userPrompt,
        },
      ],
    }),
  });
  await readEvents(res, (data) => {
    const delta = (data as { choices?: { delta?: { content?: unknown } }[] }).choices?.[0]?.delta?.content;
    if (typeof delta === 'string') push(delta);
    return seq === activeStreamSeq;
  });
  return stripMarkdownFences(acc);
}

const PANEL_RULES =
  'Rules: output ONLY OpenUI Lang starting with root = Console(...). Give the Console a short title and a diagnosis: one plain sentence about what you see in THIS photo and why these controls. Use plain words for section titles. Never use ActiveTools or LayerBlendControl (the app already shows applied edits and layers in their own fixed panels). Put secondary sections last and collapsed.';

/**
 * One generative turn: the AI looks at the photo and writes the panel for what the user
 * did or asked, streamed in live. Without a model (or if it fails) the built-in panel is used.
 */
const selectedAreaProgram =
  'root = Console("Selected area", "", [b,s,h,d,sh,sk,te])\nsh = ObjectSlider("shadows","Shadows",-100,100)\nsk = ObjectSlider("skinSmoothing","Skin smoothing",0,100)\nte = ObjectSlider("teethWhitening","Reduce tooth yellow",0,100)\nb = ObjectSlider("brightness","Brightness",-50,50)\ns = ObjectSlider("saturation","Saturation",-100,100)\nh = ObjectSlider("hue","Hue",-180,180)\nd = ObjectSlider("blur","Blur",0,18)';

// Manual selections must replace stale global controls even without a model call.
/** Generative Fill is open and its brush is active: painting must not swap the panel away. */
const fillPanelOpen = () => studio.maskMode && studio.openuiResponse.includes('MaskTool(');

export function refreshSelectionPanel() {
  if (fillPanelOpen()) return;
  suppressAiAutoApplyForNextRun();
  const program = studio.selectedObjectId
    ? selectedAreaProgram
    : buildWholeSceneConsole(studio.hasImage, studio.hasGeminiConfigured);
  void streamProgram(program, 0);
}

export async function runPanelTurn(opts: {
  scope?: PanelScope;
  label: string;
  kind: AiTurn['kind'];
  ask: string;
  /** Built-in panel: shown offline, and given to the model as a starting point when `guide` is set. */
  baseline: string | (() => string);
  guide?: boolean;
  systemPrompt?: string;
  imageDataUrl?: string | null;
  delay?: number;
}) {
  const sourcePhoto = studio.uploadedImageUrl;
  const followSelection = opts.kind === 'update' && !requestsWholePhoto(opts.label);
  const scope =
    opts.scope ??
    (followSelection && fillPanelOpen()
      ? 'paint'
      : followSelection && studio.selectedObjectId
        ? { objectId: studio.selectedObjectId }
        : undefined);
  const stale = () =>
    studio.uploadedImageUrl !== sourcePhoto ||
    (scope && scope !== 'paint' && scope.objectId !== studio.selectedObjectId);
  if (stale()) return;
  if (opts.kind === 'click') suppressAiAutoApplyForNextRun();
  const baseline = () => {
    const program = typeof opts.baseline === 'function' ? opts.baseline() : opts.baseline;
    if (!scope || validPanel(program, scope)) return program;
    return scope === 'paint' ? BUILTIN_OPENUI_PROGRAMS.inpaint : selectedAreaProgram;
  };
  if (!studio.hasLlmConfigured || !studio.hasImage) {
    const turn = beginTurn(opts.label, opts.kind, 'offline', ['Building the panel']);
    const program = baseline();
    await streamProgram(
      opts.kind === 'ask' && studio.hasImage ? withKeySetup(program) : program,
      opts.delay ?? 8,
      turn,
    );
    return;
  }

  const turn = beginTurn(opts.label, opts.kind, 'ai', [
    'Looking at the photo',
    `Thinking with ${modelLabel()}`,
    'Generating the interface',
  ]);
  const seq = nextPanel();
  studio.openuiRunId += 1;
  studio.isStreamingUI = true;
  studio.openuiErrors = [];
  studio.openuiResponse = '';

  try {
    const image =
      opts.imageDataUrl !== undefined
        ? opts.imageDataUrl
        : studio.getCanvasDataUrl
          ? studio.getCanvasDataUrl('image/jpeg', 0.85, 0.6) || null
          : null;
    if (seq !== activeStreamSeq) return;
    turn.step = 1;
    const sel = studio.selectedObject;
    const prompt = [
      sel ? `[Selected: "${sel.label}" (id: ${sel.id}, category: ${sel.category})]` : '[Nothing selected: whole photo]',
      describeEditState(),
      ideaStore.shownText(),
      whatHappened(),
      scope && opts.kind === 'update' ? 'Provide local fine-tuning controls after this edit: ' + opts.label : opts.ask,
      PANEL_RULES,
      scope === 'paint'
        ? 'Use only Console, Section, MaskTool and ModelAction with ideogram-inpaint. No global sliders.'
        : scope
          ? 'Only edit the selected object. Use Console, Section, ObjectScope, ObjectSlider, Recommendations or FilterTool with explicit target object. Never use ToneSlider.'
          : '',
      opts.guide ? `Starting point (valid OpenUI you may reuse, trim, reorder and retitle):\n${baseline()}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    let text = await streamAiOpenUI(
      prompt,
      seq,
      image,
      () => {
        turn.step = 2;
        turn.status = 'streaming';
      },
      opts.systemPrompt,
      !!scope,
    );
    if (seq !== activeStreamSeq) return;
    if (stale()) {
      turn.status = 'stopped';
      studio.openuiResponse = '';
      return;
    }
    if (scope && validPanel(text) && !validPanel(text, scope)) {
      throw new Error('Controls exceeded the selected area');
    }
    if (!validPanel(text, scope)) {
      turn.note = 'Checking the generated controls…';
      studio.openuiResponse = '';
      text = await streamAiOpenUI(
        prompt +
          '\nRepair this invalid panel. Use defined components and resolve every reference.\n' +
          text.slice(0, 4000),
        seq,
        null,
        () => {},
        opts.systemPrompt,
        !!scope,
      );
      if (seq !== activeStreamSeq) return;
      if (stale()) {
        turn.status = 'stopped';
        studio.openuiResponse = '';
        return;
      }
      turn.note = '';
      if (!validPanel(text, scope)) throw new Error('Invalid controls');
    }
    studio.openuiResponse = text;
    studio.isStreamingUI = false;
    finishTurn(turn);
    offerIdeas();
  } catch (err) {
    if (seq !== activeStreamSeq) return;
    if (stale()) {
      turn.status = 'stopped';
      studio.openuiResponse = '';
      return;
    }
    console.warn('[Vibegraph AI] generation failed, using the built-in panel:', err);
    turn.source = 'offline';
    turn.note = `${isRequestFailure(err) ? aiErrorText(err) : 'The AI controls did not come out right.'} Showing the built-in controls.`;
    studio.isStreamingUI = false;
    await streamProgram(baseline(), 4, turn);
  } finally {
    if (seq === activeStreamSeq) studio.isStreamingUI = false;
  }
}

export async function streamBuiltinConsole(id: BuiltinConsoleId) {
  // Titles and captions are text layers now: the Text panel replaces the old poster console
  if (id === 'typography') {
    studio.openSidePanel?.('text');
    return;
  }
  if (id !== 'inpaint' && studio.maskMode) studio.maskMode = false;
  if (id !== 'crop' && studio.activeTool === 'crop') studio.activeTool = 'select';
  if (id === 'inpaint') studio.maskMode = true;
  const program = BUILTIN_OPENUI_PROGRAMS[id];
  const title = consoleTitle(program) || id;
  await runPanelTurn({
    label: `Open ${title}`,
    kind: 'click',
    ask: `The user opened the "${title}" panel. Adapt the starting point to THIS photo: keep its components (they drive the editor), drop the ones that do not matter here, rename sections in plain words, and set starting values only where the components already take one.`,
    scope: id === 'inpaint' ? 'paint' : undefined,
    baseline: program,
    guide: true,
  });
}

/** Streams the panel for one tool (catalog click / applied-edit row), written by the AI for this photo. */
export async function openToolConsole(tool: string, target: ToolTarget = 'photo') {
  if (studio.activeTool === 'crop') studio.activeTool = 'select';
  const layer = target === 'photo' ? layerScope.layer : null;
  if (layer) {
    const params = layerEffect(layer, tool)?.fx?.params;
    if (!params) addLayerEffect(layer.id, tool);
    suppressAiAutoApplyForNextRun();
    return streamProgram(buildToolConsole(tool, 'photo', params), 0);
  }
  const existing = studio.getFilter(tool);
  // Re-opening an applied tool keeps the user's values instead of resetting to defaults.
  if (existing && existing.target === target && (target === 'photo' || existing.objectId === studio.selectedObjectId))
    return streamProgram(
      buildToolConsole(tool, existing.target, existing.params as Record<string, number | string>),
      0,
    );
  const t = target;
  const def = getFilterDef(tool);
  if (!def) return;
  const params = def.params
    .map((p) =>
      p.type === 'number'
        ? `${p.key} ${p.min}..${p.max}`
        : p.type === 'choice'
          ? `${p.key} [${p.options.map((o) => o.value).join('|')}]`
          : `${p.key} colour`,
    )
    .join(', ');
  await runPanelTurn({
    label: `Add ${def.name}`,
    kind: 'click',
    ask: [
      `The user picked the "${def.name}" effect (${def.summary}). Parameters: ${params}.`,
      `The first child must be card = FilterTool("${def.id}", {...}, "${t}", true) with the values that look best on THIS photo (only list the ones you change).`,
      'Then one Section("Ideas for this photo", "", [Recommendations([...])]) with 3 things that go well with it on this photo. Nothing else.',
    ].join(' '),
    scope: t === 'object' && studio.selectedObjectId ? { objectId: studio.selectedObjectId } : undefined,
    baseline: () => buildToolConsole(tool, t),
  });
}

/** Streams a studio panel (crop, curves, ...) or the full catalog ("tools"). */
export async function openPanelConsole(id: string) {
  if (id === 'tools') {
    await streamProgram(buildCatalogConsole(), 6);
    return;
  }
  if (id in BUILTIN_OPENUI_PROGRAMS) {
    await streamBuiltinConsole(id as BuiltinConsoleId);
  }
}

/** The last of the conversation, so controls and ideas follow from it. */
export function whatHappened(): string {
  const past = chat.here.text(undefined, 6);
  return past && `[Earlier on this photo, oldest first:\n${past}]`;
}

/** Short description of the current edit state, so the AI adjusts rather than restarts. */
export function describeEditState(): string {
  const adj = studio.adjustments as unknown as Record<string, number | boolean | string>;
  const tone = Object.entries(adj)
    .filter(([k, v]) => typeof v === 'number' && v !== 0 && k !== 'presetId')
    .map(([k, v]) => `${k} ${v}`)
    .join(', ');
  const tools = studio.filters
    .map((f) => `${f.tool}(${JSON.stringify(f.params)}, ${f.target}${f.enabled ? '' : ', off'})`)
    .join('; ');
  return `[Current edit: tone {${tone || 'none'}}; tools [${tools || 'none'}]]`;
}

/** Selects an object (null: the whole photo) and makes a panel for it. */
export async function selectObjectAndStreamUI(objectId: string | null) {
  studio.selectedObjectId = objectId;
  if (!studio.hasImage) {
    await streamProgram(buildWholeSceneConsole(false, studio.hasLlmConfigured), 10);
    return;
  }
  const obj = objectId ? studio.sceneObjects.find((o) => o.id === objectId) : undefined;
  if (!obj) {
    studio.selectedObjectId = null;
    await runPanelTurn({
      label: 'Whole photo',
      kind: 'click',
      ask: [
        'The user just opened this photo. Look closely at the actual image and design a bespoke, focused editing console tailored specifically to THIS photo.',
        'Title: 2-4 words naming what this image benefits from most, plus a concise 1-sentence visual observation.',
        'You have full creative freedom to choose whichever OpenUI components and sections best fit THIS photo — e.g. ToneSlider, HslColorMixer, ColorWheels, CurvesEditor, LookLab, LensControl, TransformControl, FilterTool, etc. Do NOT repeat a fixed template and do NOT include HistogramCard unless the image genuinely has severe clipping or tonal issues.',
        'Always include Section("Ideas for this photo", "", [Recommendations([3-5 ideas])]), chosen from everything in the TOOLS and CATALOGUE lists for what you see here. Put it first when the ideas matter more than the sliders.',
        'Never change the photo on your own: omit the value argument on ToneSlider, and pass apply=false on any FilterTool. Keep the layout tight, varied, and genuinely specific to what you see.',
      ].join(' '),
      baseline: () => buildWholeSceneConsole(true, studio.hasGeminiConfigured),
    });
    return;
  }
  await runPanelTurn({
    label: `Selected ${obj.shortLabel}`,
    kind: 'click',
    ask: `The user clicked "${obj.label}" (${obj.category}) on the photo. Build the panel for editing it in THIS photo: keep the ObjectScope line first, then the 3-5 controls that matter most for this ${obj.category} here (ObjectSlider without a value), then Section("Ideas for this photo", "", [Recommendations([3-4 ideas for it])]), then the rest as collapsed sections. Any FilterTool must use apply false.`,
    scope: { objectId: obj.id },
    baseline: () => buildObjectConsole(obj),
    guide: true,
  });
}

function routeIntentToBuiltin(intent: string): BuiltinConsoleId | null {
  const q = intent.toLowerCase();
  if (/(curve|histogram|rgb)/.test(q)) return 'curves';
  if (/(lens correction|distortion|upright|keystone|chromatic|fringing|vignetting)/.test(q)) return 'lens';
  if (/(crop|straighten|aspect|rotate)/.test(q)) return 'crop';
  if (/(poster|headline|typography)/.test(q)) return 'typography';
  if (/(hsl|color wheel|split tone|clarity|dehaze|denoise|bokeh|drop shadow|rim glow|sticker)/.test(q))
    return 'colorlab';
  if (/(layer stack|show layers|manage layers)/.test(q)) return 'layers';
  return null;
}

/** Reads a server-sent event stream until it ends or `onData` returns false. */
async function readEvents(res: Response, onData: (data: unknown) => boolean) {
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      let data: unknown;
      try {
        data = JSON.parse(line.slice(5));
      } catch {
        continue; // "[DONE]" or a keep-alive
      }
      if (!onData(data)) {
        void reader.cancel();
        return;
      }
    }
  }
}

async function streamGeminiNativeOpenUI(
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  imageDataUrl: string | null,
  streamSeq: number,
  onChunk: (text: string) => void,
) {
  const parts: Record<string, unknown>[] = [{ text: userPrompt }];
  if (imageDataUrl) {
    parts.push({
      inlineData: {
        mimeType: 'image/png',
        data: stripDataUrlPrefix(imageDataUrl),
      },
    });
  }

  const endpoint = geminiUrl(model, 'streamGenerateContent?alt=sse');

  const res = await fetch(endpoint, {
    signal: pending?.signal,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts }],
      generationConfig: { temperature: 0.2 },
    }),
  });

  await readEvents(res, (data) => {
    if (streamSeq !== activeStreamSeq) return false;
    const text = geminiText(data);
    if (text) onChunk(text);
    return true;
  });
}

/** Answers a request with controls. */
export const surfaceProgram =
  'root = Console("Place on surface", "Use a photo, logo or text. Drag the four corners to match the plane.", [placement])\nplacement = SurfaceCard("wall, floor or sign")';
export const localLooks =
  'root = Console("Colour studio", "Blend multiple looks or reuse a saved recipe.", [mix])\nmix = LookLab([{name:"Amber film",values:{warmth:26,fade:14,grain:12,saturation:-8}},{name:"Blue hour",values:{warmth:-24,contrast:18,shadows:14}},{name:"Soft light",values:{exposure:12,contrast:-18,highlights:-17}}])';

/** One-click tools, grades and the ideas for the open photo. */
export const quickToolsProgram = (title = 'Quick tools') =>
  withIdeas(
    `root = Console("${title}", "", [toolsSec, presetSec])
toolsSec = Section("${title === 'Quick tools' ? 'Open' : 'Quick Tools'}", "", [tools])
tools = ToolCatalog(["panel:layers", "panel:crop", "panel:relight", "util:split"], "photo")
presetSec = Section("Optional Scene Grade", "1-Click", [presets])
presets = SmartPresets("photo", [
  { id: "opt-warm", name: "Warm Vintage", values: { warmth: 14, fade: 10, grain: 12 } },
  { id: "opt-crisp", name: "Crisp Commercial", values: { contrast: 12, clarity: 10, vibrance: 10 } },
  { id: "opt-moody", name: "Moody Film", values: { exposure: -8, contrast: 18, vignette: 20 } }
])`,
    ideaStore.list.length ? ideaStore.list : backupIdeas(studio.histogram, studio.selectedObject),
  );

export async function generateOpenUIConsole(userPrompt: string) {
  const trimmed = userPrompt.trim();
  if (!trimmed) return;
  const selectedObj = studio.selectedObject;
  if (!requestsWholePhoto(trimmed) && selectedObj) {
    return runPanelTurn({
      label: trimmed,
      kind: 'ask',
      ask: trimmed,
      scope: { objectId: selectedObj.id },
      baseline: selectedAreaProgram,
    });
  }
  if (
    !selectedObj &&
    !/\b(sliders?|exposure|contrast|warmth|brightness|opacity)\b/i.test(trimmed) &&
    /\b(look|looks|style|aesthetic|nostalgic|nostalgia|cinematic|film|vintage|dreamy|mood|professional|recipe|recipes|variations)\b/i.test(
      trimmed,
    )
  ) {
    return runPanelTurn({
      label: trimmed,
      kind: 'ask',
      ask:
        'Creative brief: ' +
        trimmed +
        '. Override the standard layout. Only return Console with one LookLab containing three complementary named looks for this image. No automatic edits.',
      baseline: localLooks,
      guide: true,
    });
  }

  // Built-in answer: used offline, and if the model can't be reached
  const offlineProgram = () => {
    const toolIntent = matchToolIntent(trimmed, studio.sceneObjects, selectedObj);
    if (toolIntent) {
      if (toolIntent.target !== 'photo' && !selectedObj) {
        const anchor = studio.sceneObjects.find((o) => ['subject', 'person', 'part'].includes(o.category));
        if (anchor) studio.selectedObjectId = anchor.id;
        else studio.showToast('Click your subject on the photo first, then apply', 'info', 2600);
      }
      return buildToolIntentConsole(toolIntent, trimmed);
    }
    const builtin = routeIntentToBuiltin(trimmed);
    return builtin ? BUILTIN_OPENUI_PROGRAMS[builtin] : buildIntentSuggestionConsole(trimmed, selectedObj);
  };

  await runPanelTurn({
    label: trimmed,
    kind: 'ask',
    ask: `User request: ${trimmed}`,
    baseline: offlineProgram,
    imageDataUrl: studio.getCanvasDataUrl ? studio.getCanvasDataUrl('image/jpeg', 0.82, 0.6) || null : null,
  });
}
