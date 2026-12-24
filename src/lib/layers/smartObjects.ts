/**
 * Smart objects and smart filters.
 *
 * Every layer here already keeps its original pixels (moves, scales and warps never resample them),
 * so what smart objects add is:
 *  - Smart filters: blur, sharpen, noise, colour and so on, kept as settings on the layer and
 *    applied when it's drawn, so they stay editable, can be switched off, and follow transforms.
 *  - Convert to Smart Object: several layers packed into one (transform, filter, mask and style it as
 *    a unit). Edit Contents unpacks them again.
 *  - Replace Contents: swap the layer's picture and keep its place, transform, mask, filters and style.
 *  - Rasterize: bake the filters into the pixels.
 */
import { makeCanvas } from '../util/canvas';
import { studio, type StudioLayer, type ToneControlKey } from '../studio.svelte';
import { getFilterDef, resolveParams, runEffect, type FilterInstance } from '../effects/filters';
import { runStackInWorker } from '../effects/stackWorker';
import { effectOnLayer, isDraft, toneOnLayer, type Steps, type ToneValues } from './layerEffects';
import { descendants } from './layerStack';

export type SmartFilterKind =
  'blur' | 'sharpen' | 'noise' | 'brightness' | 'contrast' | 'saturation' | 'hue' | 'grayscale' | 'invert' | 'pixelate';

export interface SmartFilter {
  id: string;
  /** 'effect' is any effect from the Effects browser, 'tone' the light and colour sliders. */
  kind: SmartFilterKind | 'effect' | 'tone';
  /** Strength in percent for 'effect' and 'tone'. */
  amount: number;
  on: boolean;
  fx?: FilterInstance;
  tone?: ToneValues;
}

export const SMART_FILTERS: {
  kind: SmartFilterKind;
  label: string;
  min: number;
  max: number;
  def: number;
  step?: number;
  unit: string;
}[] = [
  { kind: 'blur', label: 'Gaussian Blur', min: 0.5, max: 60, def: 6, step: 0.5, unit: '' },
  { kind: 'sharpen', label: 'Sharpen', min: 10, max: 300, def: 80, unit: '%' },
  { kind: 'noise', label: 'Add Noise', min: 1, max: 60, def: 12, unit: '' },
  { kind: 'brightness', label: 'Brightness', min: -100, max: 100, def: 20, unit: '' },
  { kind: 'contrast', label: 'Contrast', min: -100, max: 100, def: 20, unit: '' },
  { kind: 'saturation', label: 'Saturation', min: -100, max: 100, def: -50, unit: '' },
  { kind: 'hue', label: 'Hue Shift', min: -180, max: 180, def: 40, unit: '°' },
  { kind: 'grayscale', label: 'Black & White', min: 0, max: 100, def: 100, unit: '%' },
  { kind: 'invert', label: 'Invert', min: 0, max: 100, def: 100, unit: '%' },
  { kind: 'pixelate', label: 'Pixelate', min: 1, max: 60, def: 8, unit: '' },
];
export function filterInfo(f: Pick<SmartFilter, 'kind' | 'fx'>) {
  if (f.kind === 'effect' || f.kind === 'tone') {
    const label = f.kind === 'tone' ? 'Light & colour' : (getFilterDef(f.fx?.tool)?.name ?? 'Effect');
    return { label, min: 0, max: 100, def: 100, step: 1, unit: '%' };
  }
  return SMART_FILTERS.find((x) => x.kind === f.kind)!;
}

export const cloneFilters = (fs?: SmartFilter[]) => fs?.map((f) => ({ ...f }));
export const filtersKey = (fs?: SmartFilter[]) =>
  (fs ?? [])
    .filter((f) => f.on)
    .map((f) => {
      const plain = `${f.kind}:${f.amount}`;
      if (!f.fx && !f.tone) return plain;
      const fx = f.fx && [f.fx.tool, f.fx.params, f.fx.place, f.fx.lutId];
      return `${plain}:${JSON.stringify(fx ?? f.tone)}${isDraft() ? ':draft' : ''}`;
    })
    .join(';');

// ---------------------------------------------------------------------------
// applying
// ---------------------------------------------------------------------------

type Src = HTMLImageElement | HTMLCanvasElement;
const cache = new Map<string, { canvas: HTMLCanvasElement; used: number }>();
const ids = new WeakMap<object, number>();
let nextId = 1;
const srcId = (s: Src) => {
  let v = ids.get(s);
  if (!v) ids.set(s, (v = nextId++));
  return v;
};

function cached(key: string): HTMLCanvasElement | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  hit.used = performance.now();
  cache.delete(key);
  cache.set(key, hit);
  return hit.canvas;
}
function keep(key: string, canvas: HTMLCanvasElement) {
  cache.set(key, { canvas, used: performance.now() });
  // Never one that is being drawn: with many filtered layers they would push each other out forever
  for (const [k, v] of cache) {
    if (cache.size <= 8 || performance.now() - v.used < 3000) break;
    cache.delete(k);
  }
}

const sizeOf = (src: Src) => ({
  w: (src as HTMLImageElement).naturalWidth || src.width,
  h: (src as HTMLImageElement).naturalHeight || src.height,
});
const keyOf = (src: Src, on: SmartFilter[]) => {
  const { w, h } = sizeOf(src);
  return `${srcId(src)}|${w}x${h}|${filtersKey(on)}`;
};

/** The layer picture with its smart filters applied (cached), or the picture itself if none are on. */
export function applySmartFilters(src: Src, fs: SmartFilter[] | undefined): Src {
  const on = (fs ?? []).filter((f) => f.on);
  const { w, h } = sizeOf(src);
  if (!on.length || !w || !h) return src;
  const key = keyOf(src, on);
  const hit = cached(key);
  if (hit) return hit;
  const steps = filterSteps(src, on, isDraft());
  let step = steps.next();
  while (!step.done) {
    const { data, w, h, fx, scale } = step.value;
    step = steps.next(runEffect(data, w, h, fx, scale));
  }
  keep(key, step.value);
  return step.value;
}

// On screen, effects on a big layer run in a worker. Until one is done, the layer shows its last result.

/** Smaller layers are done before anyone notices. */
const BIG = 600_000;
/** What is being worked out for a picture, and what to do next: only the newest wish counts. */
const working = new WeakMap<Src, { key: string; next: { key: string; on: SmartFilter[] } | null }>();
const last = new WeakMap<Src, HTMLCanvasElement>();
let idle: (() => void)[] = [];

/** Resolves when no layer is waiting for its effects. */
export const layerEffectsDone = () =>
  studio.layerEffectsWaiting ? new Promise<void>((r) => idle.push(r)) : Promise.resolve();

/**
 * Like applySmartFilters, but never holds up the screen for a slow effect. `key` says what the picture
 * shows, for caches further on. The canvas is drawn again when the real one is ready.
 */
export function smartFiltersForScreen(src: Src, fs: SmartFilter[] | undefined): { picture: Src; key: string } {
  const on = (fs ?? []).filter((f) => f.on);
  const { w, h } = sizeOf(src);
  const slow = on.some((f) => f.kind === 'effect') && w * h > BIG && !isDraft();
  if (!slow) {
    const picture = applySmartFilters(src, fs);
    if (picture instanceof HTMLCanvasElement && picture !== src) last.set(src, picture);
    return { picture, key: filtersKey(fs) };
  }
  const key = keyOf(src, on);
  const hit = cached(key);
  if (hit) {
    last.set(src, hit);
    return { picture: hit, key: filtersKey(fs) };
  }
  const now = working.get(src);
  if (now) now.next = now.key === key ? null : { key, on };
  else void work(src, key, on);
  return { picture: last.get(src) ?? src, key: `${filtersKey(fs)}|waiting${studio.layerEffectsReady}` };
}

async function work(src: Src, key: string, on: SmartFilter[]) {
  const state = { key, next: null as { key: string; on: SmartFilter[] } | null };
  working.set(src, state);
  studio.layerEffectsWaiting += 1;
  await new Promise((r) => setTimeout(r)); // let this frame finish first
  const steps = filterSteps(src, on, false);
  try {
    let step = steps.next();
    while (!step.done) {
      const { data, w, h, fx, scale } = step.value;
      const whole: FilterInstance = { ...fx, target: 'photo', objectId: null };
      step = steps.next(await runStackInWorker(data, w, h, [whole], scale));
    }
    keep(key, step.value);
  } catch (err) {
    // Without a worker it still works, only slower
    console.warn('Effect in the background failed', err);
    applySmartFilters(src, on);
  }
  const canvas = cached(key);
  if (canvas) last.set(src, canvas);
  working.delete(src);
  if (state.next) void work(src, state.next.key, state.next.on);
  studio.layerEffectsWaiting -= 1;
  studio.layerEffectsReady += 1;
  if (!studio.layerEffectsWaiting) {
    for (const r of idle) r();
    idle = [];
  }
}

function* filterSteps(src: Src, on: SmartFilter[], draft: boolean): Steps<HTMLCanvasElement> {
  const { w, h } = sizeOf(src);
  const short = Math.min(w, h);
  let cur = makeCanvas(w, h);
  cur.getContext('2d')!.drawImage(src, 0, 0, w, h);
  for (const f of on) {
    if (f.kind === 'effect' || f.kind === 'tone') {
      if (f.fx) cur = yield* effectOnLayer(cur, { ...f.fx, opacity: f.amount }, draft);
      else if (f.tone) cur = yield* toneOnLayer(cur, f.tone, f.amount, draft);
      continue;
    }
    const next = makeCanvas(w, h);
    const x = next.getContext('2d', { willReadFrequently: f.kind === 'sharpen' || f.kind === 'noise' })!;
    const a = f.amount;
    switch (f.kind) {
      case 'blur':
        // radius in thousandths of the short side, so it looks the same at any size
        x.filter = `blur(${((a / 1000) * short).toFixed(2)}px)`;
        x.drawImage(cur, 0, 0);
        break;
      case 'brightness':
        x.filter = `brightness(${(1 + a / 100).toFixed(3)})`;
        x.drawImage(cur, 0, 0);
        break;
      case 'contrast':
        x.filter = `contrast(${(1 + a / 100).toFixed(3)})`;
        x.drawImage(cur, 0, 0);
        break;
      case 'saturation':
        x.filter = `saturate(${(1 + a / 100).toFixed(3)})`;
        x.drawImage(cur, 0, 0);
        break;
      case 'hue':
        x.filter = `hue-rotate(${a}deg)`;
        x.drawImage(cur, 0, 0);
        break;
      case 'grayscale':
        x.filter = `grayscale(${a / 100})`;
        x.drawImage(cur, 0, 0);
        break;
      case 'invert':
        x.filter = `invert(${a / 100})`;
        x.drawImage(cur, 0, 0);
        break;
      case 'pixelate': {
        const cell = Math.max(1, (a / 1000) * short);
        const sw = Math.max(1, Math.round(w / cell)),
          sh = Math.max(1, Math.round(h / cell));
        const small = makeCanvas(sw, sh);
        small.getContext('2d')!.drawImage(cur, 0, 0, sw, sh);
        x.imageSmoothingEnabled = false;
        x.drawImage(small, 0, 0, w, h);
        break;
      }
      case 'sharpen': {
        // unsharp mask: src + amount × (src − blurred)
        const r = Math.max(1, short * 0.0015);
        const bl = makeCanvas(w, h);
        const bx = bl.getContext('2d', { willReadFrequently: true })!;
        bx.filter = `blur(${r.toFixed(2)}px)`;
        bx.drawImage(cur, 0, 0);
        x.drawImage(cur, 0, 0);
        const d = x.getImageData(0, 0, w, h);
        const b = bx.getImageData(0, 0, w, h).data;
        const k = a / 100;
        for (let i = 0; i < d.data.length; i += 4)
          for (let c = 0; c < 3; c++) d.data[i + c] = d.data[i + c] + k * (d.data[i + c] - b[i + c]);
        x.putImageData(d, 0, 0);
        break;
      }
      case 'noise': {
        x.drawImage(cur, 0, 0);
        const d = x.getImageData(0, 0, w, h);
        let s = 0x9e3779b9;
        for (let i = 0; i < d.data.length; i += 4) {
          // repeatable noise: same layer + amount → same grain
          s ^= s << 13;
          s ^= s >>> 17;
          s ^= s << 5;
          const n = (((s >>> 0) / 4294967296) * 2 - 1) * a * 1.7;
          d.data[i] += n;
          d.data[i + 1] += n;
          d.data[i + 2] += n;
        }
        x.putImageData(d, 0, 0);
        break;
      }
    }
    cur = next;
  }
  return cur;
}

// ---------------------------------------------------------------------------
// editing
// ---------------------------------------------------------------------------

const fid = () => `sf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
let snapTimer: ReturnType<typeof setTimeout> | null = null;
function later(label: string) {
  if (snapTimer) clearTimeout(snapTimer);
  snapTimer = setTimeout(() => {
    snapTimer = null;
    studio.filterInteractionAt = 0; // the drag is over: draw in full detail
    studio.pushSnapshot(label);
  }, 400);
}

export const canFilter = (l: StudioLayer | null | undefined) =>
  !!l && l.kind !== 'fill' && l.kind !== 'group' && l.kind !== 'adjust';

export function addSmartFilter(layerId: string, kind: SmartFilterKind) {
  const l = studio.layers.find((x) => x.id === layerId);
  if (!canFilter(l)) return;
  studio.updateLayer(layerId, {
    smartFilters: [...(l!.smartFilters ?? []), { id: fid(), kind, amount: filterInfo({ kind }).def, on: true }],
  });
  studio.pushSnapshot(`Smart filter: ${filterInfo({ kind }).label}`);
}
export function setSmartFilter(layerId: string, id: string, patch: Partial<SmartFilter>) {
  const l = studio.layers.find((x) => x.id === layerId);
  if (!l?.smartFilters) return;
  studio.filterInteractionAt = performance.now();
  studio.updateLayer(layerId, { smartFilters: l.smartFilters.map((f) => (f.id === id ? { ...f, ...patch } : f)) });
  later('Smart filter');
}
/** The effect with this id on a layer. A layer holds each effect once. */
export const layerEffect = (l: StudioLayer | null | undefined, tool: string) =>
  l?.smartFilters?.find((f) => f.fx?.tool === tool);

/** Puts an effect from the Effects browser on a layer, or sets it anew if the layer has it already. */
export function addLayerEffect(layerId: string, tool: string, values: Record<string, unknown> = {}, label?: string) {
  const l = studio.layers.find((x) => x.id === layerId);
  const def = getFilterDef(tool);
  if (!canFilter(l) || !def) return false;
  const params = resolveParams(def, values);
  const old = layerEffect(l, tool);
  const fx: FilterInstance = old?.fx
    ? { ...old.fx, params }
    : { uid: fid(), tool, enabled: true, params, opacity: 100, target: 'photo', objectId: null };
  const entry: SmartFilter = { id: old?.id ?? fid(), kind: 'effect', amount: old?.amount || 100, on: true, fx };
  const rest = l!.smartFilters ?? [];
  studio.updateLayer(layerId, { smartFilters: old ? rest.map((f) => (f === old ? entry : f)) : [...rest, entry] });
  studio.pushSnapshot(label ?? `${def.name} on ${l!.name}`);
  return true;
}

export function patchLayerEffect(layerId: string, tool: string, patch: Partial<FilterInstance>) {
  const f = layerEffect(
    studio.layers.find((x) => x.id === layerId),
    tool,
  );
  if (f?.fx) setSmartFilter(layerId, f.id, { fx: { ...f.fx, ...patch } });
}

const toneOf = (l: StudioLayer | null | undefined) => l?.smartFilters?.find((f) => f.kind === 'tone');

export const layerTone = (l: StudioLayer | null | undefined, key: ToneControlKey) => toneOf(l)?.tone?.[key] ?? 0;

/** Light and colour sliders of one layer. All back at zero removes them. `done` names the history step and records it now. */
export function setLayerTone(layerId: string, values: ToneValues, done?: string) {
  const l = studio.layers.find((x) => x.id === layerId);
  if (!canFilter(l)) return;
  const old = toneOf(l);
  const tone = Object.fromEntries(Object.entries({ ...old?.tone, ...values }).filter(([, v]) => v)) as ToneValues;
  const rest = l!.smartFilters ?? [];
  studio.filterInteractionAt = performance.now();
  const next = !Object.keys(tone).length
    ? rest.filter((f) => f !== old)
    : old
      ? rest.map((f) => (f === old ? { ...f, tone, on: true } : f))
      : [...rest, { id: fid(), kind: 'tone' as const, amount: 100, on: true, tone }];
  studio.updateLayer(layerId, { smartFilters: next.length ? next : undefined });
  if (!done) return later(`Adjust ${l!.name}`);
  if (snapTimer) clearTimeout(snapTimer);
  snapTimer = null;
  studio.filterInteractionAt = 0;
  studio.pushSnapshot(done);
}

export function removeSmartFilter(layerId: string, id: string) {
  const l = studio.layers.find((x) => x.id === layerId);
  if (!l?.smartFilters) return;
  const rest = l.smartFilters.filter((f) => f.id !== id);
  studio.updateLayer(layerId, { smartFilters: rest.length ? rest : undefined });
  studio.pushSnapshot('Delete smart filter');
}
export function moveSmartFilter(layerId: string, id: string, d: -1 | 1) {
  const l = studio.layers.find((x) => x.id === layerId);
  const fs = [...(l?.smartFilters ?? [])];
  const i = fs.findIndex((f) => f.id === id),
    j = i + d;
  if (i < 0 || j < 0 || j >= fs.length) return;
  [fs[i], fs[j]] = [fs[j], fs[i]];
  studio.updateLayer(layerId, { smartFilters: fs });
  studio.pushSnapshot('Reorder smart filters');
}

// ---------------------------------------------------------------------------
// smart objects
// ---------------------------------------------------------------------------

async function loadImg(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

function alphaBounds(c: HTMLCanvasElement): { x: number; y: number; w: number; h: number } | null {
  const k = Math.max(1, Math.ceil(Math.max(c.width, c.height) / 1000));
  const s = makeCanvas(Math.ceil(c.width / k), Math.ceil(c.height / k));
  const sx = s.getContext('2d', { willReadFrequently: true })!;
  sx.drawImage(c, 0, 0, s.width, s.height);
  const d = sx.getImageData(0, 0, s.width, s.height).data;
  let x0 = s.width,
    y0 = s.height,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < s.height; y++)
    for (let x = 0; x < s.width; x++)
      if (d[(y * s.width + x) * 4 + 3] > 2) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return null;
  const pad = 1;
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(s.width - 1, x1 + pad);
  y1 = Math.min(s.height - 1, y1 + pad);
  return { x: x0 / s.width, y: y0 / s.height, w: (x1 - x0 + 1) / s.width, h: (y1 - y0 + 1) / s.height };
}

/** Pack the selected layers (or the active one) into one smart object. */
export async function convertToSmartObject(): Promise<boolean> {
  return packLayers(false);
}

export function mergeSelectedLayers() {
  return packLayers(true);
}

function packLayers(merge: boolean): boolean {
  const sel = studio.selectedLayerIds.length
    ? studio.selectedLayerIds
    : studio.activeLayerId
      ? [studio.activeLayerId]
      : [];
  const want = new Set<string>();
  for (const id of sel) {
    want.add(id);
    for (const d of descendants(studio.layers, id)) want.add(d.id);
  }
  const picked = studio.layers.filter((l) => want.has(l.id));
  if (!picked.length) {
    studio.showToast('Pick the layers to pack first', 'info', 1600);
    return false;
  }
  if (
    merge &&
    (picked.length < 2 ||
      picked.some(
        (l) =>
          l.groupId ||
          l.kind === 'group' ||
          l.clip ||
          !l.visible ||
          l.blendMode !== 'source-over' ||
          l.kind === 'adjust',
      ) ||
      studio.layers.indexOf(picked.at(-1)!) - studio.layers.indexOf(picked[0]) + 1 !== picked.length)
  ) {
    studio.showToast('Select adjacent visible, ungrouped layers with Normal blending', 'info', 3000);
    return false;
  }
  const canvas = studio.renderLayersImage?.(picked.map((l) => l.id));
  if (!canvas) return false;
  const bounds = alphaBounds(canvas);
  if (!bounds) {
    studio.showToast('Those layers are empty', 'info', 1600);
    return false;
  }
  const top = Math.max(...picked.map((l) => studio.layers.indexOf(l)));
  const inner = JSON.parse(JSON.stringify(picked)) as StudioLayer[];
  const name = merge ? 'Merged layers' : picked.length === 1 ? picked[0].name : 'Smart Object';
  const so: StudioLayer = {
    id: `layer-smart-${Date.now().toString(36)}`,
    name,
    kind: 'ai-edit',
    imageUrl: canvas.toDataURL('image/png'),
    maskDataUrl: null,
    maskEnabled: false,
    bounds,
    visible: true,
    opacity: 100,
    blendMode: 'source-over',
    groupId: picked.find((l) => studio.layers.indexOf(l) === top)?.groupId ?? null,
    smart: merge ? undefined : { layers: inner },
  };
  const rest = studio.layers.filter((l) => !want.has(l.id));
  const at = studio.layers.slice(0, top + 1).filter((l) => !want.has(l.id)).length;
  rest.splice(at, 0, so);
  studio.layers = rest;
  studio.activeLayerId = so.id;
  studio.selectedLayerIds = [so.id];
  studio.pushSnapshot(merge ? 'Merge layers' : 'Convert to Smart Object');
  return true;
}

/** Edit Contents: unpack a smart object back into its layers. */
export function unpackSmartObject(id: string): boolean {
  const i = studio.layers.findIndex((l) => l.id === id);
  const so = studio.layers[i];
  if (!so?.smart) return false;
  const changed = !!(
    so.transform ||
    so.smartFilters?.length ||
    (so.maskEnabled && so.maskDataUrl) ||
    so.style ||
    so.opacity < 100 ||
    so.blendMode !== 'source-over'
  );
  const inner = so.smart.layers.map((l) => ({ ...l, groupId: l.groupId ?? so.groupId ?? null }));
  const next = [...studio.layers];
  next.splice(i, 1, ...inner);
  studio.layers = next;
  studio.selectedLayerIds = inner.map((l) => l.id);
  studio.activeLayerId = inner[inner.length - 1]?.id ?? null;
  studio.pushSnapshot('Edit Smart Object contents');
  if (changed)
    studio.showToast(
      "Unpacked. The object's own transform, filters and style were set aside: Undo brings them back",
      'info',
      3600,
    );
  return true;
}

/** Replace Contents: a new picture fitted into the layer's box, keeping everything else. */
export async function replaceContents(id: string, file: File): Promise<boolean> {
  const l = studio.layers.find((x) => x.id === id);
  if (!l || !canFilter(l) || l.kind === 'shape') return false;
  const { width: W, height: H } = studio.imageDimensions;
  const old = await loadImg(l.imageUrl);
  let box = l.bounds;
  if (!box) {
    const c = makeCanvas(old.naturalWidth, old.naturalHeight);
    c.getContext('2d')!.drawImage(old, 0, 0);
    box = alphaBounds(c) ?? { x: 0, y: 0, w: 1, h: 1 };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImg(url);
    const out = makeCanvas(W, H);
    const bx = box.x * W,
      by = box.y * H,
      bw = box.w * W,
      bh = box.h * H;
    const k = Math.min(bw / img.naturalWidth, bh / img.naturalHeight);
    const dw = img.naturalWidth * k,
      dh = img.naturalHeight * k;
    out.getContext('2d')!.drawImage(img, bx + (bw - dw) / 2, by + (bh - dh) / 2, dw, dh);
    studio.updateLayer(id, { imageUrl: out.toDataURL('image/png'), bounds: box, smart: undefined, tone: null });
    studio.pushSnapshot('Replace Contents');
    return true;
  } catch {
    studio.showToast("Couldn't read that picture", 'error', 2000);
    return false;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Bake the smart filters into the layer's pixels (and forget packed contents). */
export async function rasterizeLayer(id: string): Promise<boolean> {
  const l = studio.layers.find((x) => x.id === id);
  if (!l || l.kind === 'shape' || !canFilter(l)) return false;
  const img = await loadImg(l.imageUrl);
  const out = applySmartFilters(img, l.smartFilters);
  const c =
    out instanceof HTMLCanvasElement
      ? out
      : (() => {
          const cc = makeCanvas(img.naturalWidth, img.naturalHeight);
          cc.getContext('2d')!.drawImage(img, 0, 0);
          return cc;
        })();
  studio.updateLayer(id, { imageUrl: c.toDataURL('image/png'), smartFilters: undefined, smart: undefined });
  studio.pushSnapshot('Rasterize layer');
  return true;
}
