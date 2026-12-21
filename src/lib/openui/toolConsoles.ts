/**
 * Tool consoles: every tool is an OpenUI card. These builders produce the consoles for
 * a single tool, the full catalog, and keyless "AI" intent matching (look recipes +
 * keyword scoring) so prompts like "make it vintage" or "blur the background" become
 * tool cards with chosen values even without an LLM key.
 */
import { escapeText } from './escapeText';
import { FILTER_LIST, getFilterDef, type ToolTarget } from '../effects/filters';
import type { SceneObject } from '../selection/sceneObjects';
import type { ToneControlKey } from '../studio.svelte';

type ToolStep = { tool: string; values?: Record<string, number | string>; apply?: boolean };
type ToneStep = { key: ToneControlKey; value: number };

interface ToolIntent {
  title: string;
  tools: ToolStep[];
  tones: ToneStep[];
  target: ToolTarget;
  related: string[];
  /** Background/subject target requested but no object exists to anchor it. */
  needsSubject: boolean;
}

const TONE_META: Record<ToneControlKey, { label: string; min: number; max: number; unit?: string }> = {
  exposure: { label: 'Exposure', min: -100, max: 100 },
  contrast: { label: 'Contrast', min: -100, max: 100 },
  highlights: { label: 'Highlights', min: -100, max: 100 },
  shadows: { label: 'Shadows', min: -100, max: 100 },
  whites: { label: 'Whites', min: -100, max: 100 },
  blacks: { label: 'Blacks', min: -100, max: 100 },
  warmth: { label: 'Temperature', min: -100, max: 100 },
  tint: { label: 'Tint', min: -100, max: 100 },
  vibrance: { label: 'Vibrance', min: -100, max: 100 },
  saturation: { label: 'Saturation', min: -100, max: 100 },
  hue: { label: 'Hue', min: -180, max: 180, unit: '°' },
  sharpen: { label: 'Sharpen', min: 0, max: 100 },
  clarity: { label: 'Clarity', min: -100, max: 100 },
  dehaze: { label: 'Dehaze', min: -100, max: 100 },
  denoise: { label: 'Denoise', min: 0, max: 100 },
  blur: { label: 'Blur', min: 0, max: 20, unit: 'px' },
  vignette: { label: 'Vignette', min: 0, max: 100, unit: '%' },
  grain: { label: 'Grain', min: 0, max: 100, unit: '%' },
  fade: { label: 'Fade', min: 0, max: 100, unit: '%' },
};

/** Named looks: several tools + tone values chosen together. */
const RECIPES: { re: RegExp; title: string; tools: ToolStep[]; tones: ToneStep[]; related: string[] }[] = [
  {
    re: /\b(vintage|retro|old film|film look|analog|analogue|70s|80s|nostalgic|lomo)\b/,
    title: 'Vintage Film',
    tools: [
      { tool: 'crossProcess', values: { amount: 45 } },
      { tool: 'addNoise', values: { amount: 10, mono: 'mono' } },
    ],
    tones: [
      { key: 'fade', value: 18 },
      { key: 'vignette', value: 30 },
      { key: 'contrast', value: -6 },
    ],
    related: ['lightLeak', 'sepia', 'chromaticAberration', 'photoFilter'],
  },
  {
    re: /\b(cinematic|movie|film still|teal and orange|blockbuster|hollywood)\b/,
    title: 'Cinematic Grade',
    tools: [{ tool: 'bloom', values: { threshold: 200, radius: 18, strength: 35 } }],
    tones: [
      { key: 'contrast', value: 18 },
      { key: 'highlights', value: -14 },
      { key: 'shadows', value: -6 },
      { key: 'warmth', value: -8 },
      { key: 'tint', value: -4 },
      { key: 'vignette', value: 28 },
    ],
    related: ['tiltShift', 'lensFlare', 'addNoise', 'panel:curves'],
  },
  {
    re: /\b(dreamy|ethereal|soft glow|angelic|magical|fairytale|fairy tale|orton)\b/,
    title: 'Dreamy Glow',
    tools: [{ tool: 'bloom', values: { threshold: 150, radius: 30, strength: 85 } }],
    tones: [
      { key: 'fade', value: 10 },
      { key: 'highlights', value: 8 },
      { key: 'contrast', value: -10 },
    ],
    related: ['lightLeak', 'surfaceBlur', 'sunRays', 'fog'],
  },
  {
    re: /\b(dramatic|moody|dark and moody|epic|intense|gritty)\b/,
    title: 'Dramatic & Moody',
    tools: [{ tool: 'hdrToning', values: { strength: 40, radius: 20, detail: 55 } }],
    tones: [
      { key: 'exposure', value: -8 },
      { key: 'contrast', value: 20 },
      { key: 'saturation', value: -14 },
      { key: 'vignette', value: 36 },
    ],
    related: ['highPass', 'spotlight', 'blackWhite', 'fog'],
  },
  {
    re: /\b(noir|black and white|black & white|b&w|monochrome|grayscale|greyscale)\b/,
    title: 'Black & White',
    tools: [{ tool: 'blackWhite' }, { tool: 'addNoise', values: { amount: 8, mono: 'mono' } }],
    tones: [
      { key: 'contrast', value: 22 },
      { key: 'vignette', value: 26 },
    ],
    related: ['sepia', 'gradientMap', 'threshold', 'hdrToning'],
  },
  {
    re: /\b(cyberpunk|neon|synthwave|vaporwave)\b/,
    title: 'Neon Night',
    tools: [
      { tool: 'gradientMap', values: { shadow: '#1a0b3d', highlight: '#ff4fd8', contrast: 20 }, apply: false },
      { tool: 'bloom', values: { threshold: 170, radius: 24, strength: 90 } },
      { tool: 'chromaticAberration', values: { amount: 4 } },
    ],
    tones: [
      { key: 'tint', value: 22 },
      { key: 'warmth', value: -24 },
      { key: 'contrast', value: 18 },
      { key: 'vibrance', value: 30 },
    ],
    related: ['glitch', 'glowingEdges', 'lensFlare', 'gradientMap'],
  },
  {
    re: /\b(golden hour|sunset look|warm glow|sunny)\b/,
    title: 'Golden Hour',
    tools: [
      { tool: 'photoFilter', values: { color: '#ec8a00', density: 30, preserve: 'on' } },
      { tool: 'sunRays', values: { strength: 40 }, apply: false },
    ],
    tones: [
      { key: 'warmth', value: 24 },
      { key: 'highlights', value: -12 },
      { key: 'shadows', value: 12 },
      { key: 'vibrance', value: 16 },
    ],
    related: ['lensFlare', 'lightLeak', 'bloom', 'sunRays'],
  },
  {
    re: /\b(miniature|toy|diorama)\b/,
    title: 'Miniature',
    tools: [{ tool: 'tiltShift' }],
    tones: [
      { key: 'contrast', value: 12 },
      { key: 'vibrance', value: 25 },
    ],
    related: ['vibranceBoost', 'gaussianBlur', 'levels'],
  },
];

const TONE_WORDS: { re: RegExp; key: ToneControlKey; value: number }[] = [
  { re: /\bwarm(er)?\b/, key: 'warmth', value: 22 },
  { re: /\b(cool(er)?|cold(er)?)\b/, key: 'warmth', value: -22 },
  { re: /\b(bright(er|en)?|lighter|lighten)\b/, key: 'exposure', value: 18 },
  { re: /\b(dark(er|en)?)\b/, key: 'exposure', value: -16 },
  { re: /\b(more contrast|contrast|punchy)\b/, key: 'contrast', value: 22 },
  { re: /\b(vibrant|vivid|saturat(e|ed)|more colou?r)\b/, key: 'vibrance', value: 28 },
  { re: /\b(desaturat(e|ed)|muted|washed|less colou?r)\b/, key: 'saturation', value: -35 },
  { re: /\b(faded|matte)\b/, key: 'fade', value: 22 },
  { re: /\b(vignette)\b/, key: 'vignette', value: 35 },
  { re: /\b(recover highlights|blown out|too bright sky)\b/, key: 'highlights', value: -35 },
  { re: /\b(lift shadows|too dark shadows|open shadows)\b/, key: 'shadows', value: 30 },
  { re: /\b(dehaze|haze removal|remove haze)\b/, key: 'dehaze', value: 30 },
];

/** The param a "subtle"/"strong" modifier scales. */
function strengthKey(tool: string): string | null {
  const def = getFilterDef(tool);
  if (!def) return null;
  const keys = ['amount', 'strength', 'radius', 'distance', 'density', 'blur', 'cell', 'edges', 'tintAmount'];
  for (const k of keys) if (def.params.some((p) => p.key === k && p.type === 'number')) return k;
  return null;
}

function intensity(q: string): number {
  if (/\b(slight(ly)?|subtle|a (little )?bit|little|gentle|soft(ly)?|touch of|hint of)\b/.test(q)) return 0.55;
  if (/\b(very|strong(ly)?|heavy|heavily|extreme(ly)?|a lot|lots|max|intense|really|super)\b/.test(q)) return 1.6;
  return 1;
}

function scaleTool(step: ToolStep, k: number): ToolStep {
  if (k === 1) return step;
  const def = getFilterDef(step.tool);
  const key = strengthKey(step.tool);
  if (!def || !key) return step;
  const spec = def.params.find((p) => p.key === key);
  if (!spec || spec.type !== 'number') return step;
  const base = typeof step.values?.[key] === 'number' ? (step.values![key] as number) : spec.def;
  const v = Math.max(spec.min, Math.min(spec.max, base * k));
  return { ...step, values: { ...(step.values ?? {}), [key]: Math.round(v * 10) / 10 } };
}

/** Keyless intent → tools + values. Returns null when nothing in the prompt maps to a tool. */
export function matchToolIntent(text: string, objects: SceneObject[], selected: SceneObject | null): ToolIntent | null {
  const q = ` ${text.toLowerCase()} `;
  const k = intensity(q);
  const wantsBg = /\b(background|backdrop|behind|bg|surroundings|everything else)\b/.test(q);
  const wantsSubject =
    !wantsBg && !!selected && /\b(subject|object|selected|skin|face|him|her|person|product)\b/.test(q);
  const anchor = selected ?? objects.find((o) => ['subject', 'person', 'part'].includes(o.category)) ?? null;
  const target: ToolTarget = wantsBg ? 'background' : wantsSubject ? 'object' : 'photo';

  const recipe = RECIPES.find((r) => r.re.test(q));
  let tools: ToolStep[] = [];
  let tones: ToneStep[] = [];
  let title = '';
  let related: string[] = [];

  if (recipe) {
    title = recipe.title;
    tools = recipe.tools.map((t) => scaleTool(t, k));
    tones = recipe.tones.map((t) => ({ ...t, value: Math.round(t.value * k) }));
    related = recipe.related;
  } else {
    // Keyword scoring over the tool registry: longer keyword matches win.
    const scored = FILTER_LIST.map((d) => {
      let score = 0;
      for (const kw of d.keywords)
        if (q.includes(` ${kw} `) || (q.includes(` ${kw}`) && kw.length > 4)) score += kw.length;
      if (q.includes(d.name.toLowerCase())) score += 20;
      return { d, score };
    })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    if (scored.length > 0) {
      const top = scored[0].d;
      title = top.name;
      tools = [scaleTool({ tool: top.id }, k)];
      // "blur the background" reads better as a strong depth-of-field blur
      if (top.id === 'gaussianBlur' && target === 'background')
        tools = [scaleTool({ tool: 'gaussianBlur', values: { radius: 10 } }, k)];
      if (top.id === 'surfaceBlur' && /\b(skin|face|portrait)\b/.test(q))
        tools = [scaleTool({ tool: 'surfaceBlur', values: { radius: 5, threshold: 16 } }, k)];
      const second = scored[1]?.d;
      if (second && second.category !== top.category && scored[1].score >= scored[0].score * 0.8) {
        tools.push({ tool: second.id, apply: false });
      }
      related = top.related;
    }
    for (const t of TONE_WORDS) if (t.re.test(q)) tones.push({ key: t.key, value: Math.round(t.value * k) });
    if (!title && tones.length > 0) {
      title = 'Light & Colour';
      related = ['levels', 'hdrToning', 'vibranceBoost', 'panel:curves'];
    }
  }
  if (tools.length === 0 && tones.length === 0) return null;
  const dedup = new Map<ToneControlKey, ToneStep>();
  for (const t of tones) dedup.set(t.key, t);
  return {
    title,
    tools,
    tones: [...dedup.values()],
    target,
    related: related.filter((id) => !tools.some((t) => t.tool === id)).slice(0, 6),
    needsSubject: target !== 'photo' && !anchor,
  };
}

function valuesLiteral(values?: Record<string, number | string>): string {
  if (!values || Object.keys(values).length === 0) return '{}';
  return `{ ${Object.entries(values)
    .map(([k, v]) => `${k}: ${typeof v === 'number' ? v : `"${escapeText(v)}"`}`)
    .join(', ')} }`;
}

function toneLine(id: string, t: ToneStep): string {
  const m = TONE_META[t.key];
  const v = Math.max(m.min, Math.min(m.max, t.value));
  return `${id} = ToneSlider("${t.key}", "${m.label}", ${m.min}, ${m.max}, "${m.unit ?? ''}", ${v})`;
}

/** Recommended cards → console with presets, related tools and the applied stack. */
export function buildToolIntentConsole(intent: ToolIntent, prompt: string): string {
  const ids: string[] = [];
  const lines: string[] = [];
  intent.tools.forEach((t, i) => {
    const id = `t${i}`;
    ids.push(id);
    lines.push(
      `${id} = FilterTool("${t.tool}", ${valuesLiteral(t.values)}, "${intent.target}", ${t.apply === false || intent.needsSubject ? 'false' : 'true'})`,
    );
  });
  intent.tones.forEach((t, i) => {
    const id = `s${i}`;
    ids.push(id);
    lines.push(toneLine(id, t));
  });

  const sections = ['recSec'];
  const out = [`recSec = Section("Recommended", "AI", [${ids.join(', ')}])`, ...lines];

  if (intent.tones.length >= 2) {
    const preset = (id: string, name: string, k: number) =>
      `{ id: "${id}", name: "${name}", values: { ${intent.tones.map((t) => `${t.key}: ${Math.round(t.value * k)}`).join(', ')} } }`;
    sections.push('presetSec');
    out.push(`presetSec = Section("AI Presets", "1-Click", [presets])`);
    out.push(
      `presets = SmartPresets("photo", [\n  ${[preset('soft', 'Subtle', 0.5), preset('mid', 'Balanced', 1), preset('bold', 'Bold', 1.6)].join(',\n  ')}\n])`,
    );
  }
  if (intent.related.length > 0) {
    sections.push('nextSec');
    out.push(`nextSec = Section("Try Next", "1-Click", [next])`);
    out.push(`next = ToolCatalog([${intent.related.map((r) => `"${r}"`).join(', ')}], "${intent.target}")`);
  }

  const title = intent.needsSubject
    ? `${intent.title} · click your subject first`
    : intent.title || prompt.slice(0, 28);
  return `root = Console("${escapeText(title)}", "", [${sections.join(', ')}])\n${out.join('\n')}`;
}

/** Console for one tool: the card (applied with defaults or given values) + related tools + stack. */
export function buildToolConsole(
  tool: string,
  target: ToolTarget = 'photo',
  values?: Record<string, number | string>,
): string {
  const def = getFilterDef(tool);
  if (!def) return buildCatalogConsole();
  return `root = Console("${escapeText(def.name)}", "", [card, nextSec])
card = FilterTool("${def.id}", ${valuesLiteral(values)}, "${target}", true)
nextSec = Section("Goes well with", "", [next], true)
next = ToolCatalog([${def.related.map((r) => `"${r}"`).join(', ')}], "${target}")`;
}

export function buildCatalogConsole(): string {
  return `root = Console("All Tools", "", [allSec])
allSec = Section("Tools", "${FILTER_LIST.length}", [all])
all = ToolCatalog([])`;
}

/** Tools worth recommending up front for the current photo / selection (keyless heuristic). */
export function recommendToolsFor(
  selected: SceneObject | null,
  stats?: { mean?: number; stdDev?: number } | null,
): string[] {
  if (selected) return ['surfaceBlur', 'unsharpMask', 'bloom', 'spotlight'];
  const recs: string[] = [];
  const mean = stats?.mean ?? 128;
  const sd = stats?.stdDev ?? 60;
  if (sd < 45) recs.push('levels', 'hdrToning');
  if (mean < 90) recs.push('hdrToning', 'bloom');
  if (mean > 170) recs.push('levels');
  recs.push('unsharpMask', 'vibranceBoost', 'crossProcess', 'tiltShift', 'bloom', 'blackWhite');
  return [...new Set(recs)].slice(0, 6);
}
