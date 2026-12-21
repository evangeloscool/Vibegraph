/** Editor tools the agent shares with the toolbar: solid fills (paint bucket) and adjustment layers. */
import { ADJUST_KINDS, adjustLabel, defaultAdjust, type AdjustKind, type AdjustSpec } from '../layers/adjustLayers';
import { defaultFill } from '../layers/layerStack';
import { magicWand, maskDims, maskToUrl, objectMask, type ContentMask } from '../selection/classicSelect';
import { combine } from '../selection/maskMath';
import { studio, type BlendMode } from '../studio.svelte';
import { readPoints } from './maskFrame';
import type { ToolExecResult } from './studioTools';

const fail = (summary: string): ToolExecResult => ({ ok: false, summary });
const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const BLENDS: Record<string, BlendMode> = {
  normal: 'source-over',
  screen: 'screen',
  multiply: 'multiply',
  overlay: 'overlay',
  color: 'color',
  lighten: 'lighten',
  darken: 'darken',
};

/** The selected mask, or everything but it, at mask size with its soft edge. */
function area(target: unknown): ContentMask | null | 'none' {
  if (target === 'photo') return null;
  const { w, h } = maskDims();
  const sel = studio.selectedObject?.maskDataUrl ? objectMask(studio.selectedObject, w, h, true) : null;
  if (!sel) return 'none';
  return target === 'outside' ? { w, h, a: sel.a.map((v) => 255 - v) } : sel;
}

/** The paint bucket and Edit > Fill: flat colour on its own layer. */
export async function fillColor(args: Record<string, unknown>): Promise<ToolExecResult> {
  if (!isHex(args.color)) return fail('Give color as #rrggbb');
  const blendMode = BLENDS[String(args.blend ?? 'normal')];
  if (!blendMode) return fail('blend must be one of ' + Object.keys(BLENDS).join(', '));
  const given = Number(args.opacity ?? 100);
  const opacity = Math.max(1, Math.min(100, Number.isFinite(given) ? given : 100));

  if (typeof args.layerId === 'string' && args.layerId) {
    const old = studio.layers.find((l) => l.id === args.layerId);
    if (!old?.fill) return fail('layerId is not a fill layer');
    studio.updateLayer(old.id, { fill: { ...old.fill, type: 'solid', color: args.color }, blendMode, opacity });
    studio.pushSnapshot('Change fill colour');
    return { ok: true, summary: `"${old.name}" is now ${args.color}`, layerId: old.id, focusHint: 'layer' };
  }

  const points = readPoints(args.points, 12);
  const target =
    args.target ?? (studio.selectedObject?.maskDataUrl ? 'selection' : points.length ? 'photo' : undefined);
  if (!['selection', 'outside', 'photo'].includes(String(target)))
    return fail('Nothing is selected. Make a mask first, give points to click with the bucket, or target "photo".');
  const limit = area(target);
  if (limit === 'none') return fail('Nothing is selected. Make a mask first, or use target "photo".');
  let mask = limit;
  if (points.length) {
    const t = Number(args.tolerance);
    const tolerance =
      Number.isFinite(t) && args.tolerance != null ? Math.max(0, Math.min(255, t)) : studio.bucketTool.tolerance;
    let poured: ContentMask | null = null;
    for (const p of points)
      poured = combine(poured, await magicWand(p.x, p.y, tolerance, args.connected !== false), 'add');
    mask = limit ? combine(limit, poured!, 'intersect') : poured;
  }
  if (mask && !mask.a.some(Boolean)) return fail('There is nothing to fill there.');
  const name = points.length ? 'Paint bucket' : 'Colour fill';
  const layer = studio.addFillLayer(defaultFill('solid', args.color), {
    name,
    maskDataUrl: mask ? maskToUrl(mask) : null,
    label: name,
    snapshot: false,
  });
  studio.updateLayer(layer.id, { blendMode, opacity });
  studio.pushSnapshot(name);
  return {
    ok: true,
    summary: `Filled with ${args.color} on its own layer (${args.blend ?? 'normal'}, ${opacity}%).`,
    layerId: layer.id,
    focusHint: 'layer',
  };
}

const LIMITS: Record<string, [number, number]> = {
  brightness: [-150, 150],
  contrast: [-50, 100],
  exposure: [-5, 5],
  offset: [-0.5, 0.5],
  gammaCorrection: [0.1, 9.99],
  vibrance: [-100, 100],
  saturation: [-100, 100],
  hue: [-180, 360],
  lightness: [-100, 100],
  density: [0, 100],
  steps: [2, 255],
  level: [1, 255],
  inBlack: [0, 255],
  inWhite: [0, 255],
  gamma: [0.1, 9.99],
  outBlack: [0, 255],
  outWhite: [0, 255],
  balance: [-100, 100],
  bw: [-200, 300],
  selective: [-100, 100],
  mixer: [-200, 200],
  pos: [0, 1],
};

/** `given` over `base`, keeping base's shape: wrong names and types are reported, never stored. */
export function mergeSettings(
  base: unknown,
  given: unknown,
  key: string,
  wrong: string[],
  range = LIMITS[key],
): unknown {
  if (given === undefined) return base;
  if (Array.isArray(base)) {
    if (!Array.isArray(given) || given.length !== base.length) {
      wrong.push(`${key} needs ${base.length} values`);
      return base;
    }
    return base.map((b, i) => mergeSettings(b, given[i], key, wrong, range));
  }
  if (base && typeof base === 'object') {
    if (!given || typeof given !== 'object' || Array.isArray(given)) {
      wrong.push(key);
      return base;
    }
    const out: Record<string, unknown> = { ...base };
    for (const [k, v] of Object.entries(given)) {
      if (k === 'kind') continue;
      if (!Object.hasOwn(base, k)) wrong.push(k);
      else out[k] = mergeSettings(out[k], v, k, wrong, LIMITS[k] ?? range);
    }
    return out;
  }
  if (typeof base === 'number') {
    const n = typeof given === 'number' ? given : NaN;
    if (!Number.isFinite(n)) {
      wrong.push(key);
      return base;
    }
    return range ? Math.max(range[0], Math.min(range[1], n)) : n;
  }
  if (typeof base === 'boolean') {
    if (typeof given !== 'boolean') wrong.push(key);
    return typeof given === 'boolean' ? given : base;
  }
  // colours
  if (!isHex(given)) {
    wrong.push(`${key} (#rrggbb)`);
    return base;
  }
  return given;
}

export function adjustmentLayer(args: Record<string, unknown>): ToolExecResult {
  const kinds = ADJUST_KINDS.map((k) => k.kind).filter((k) => k !== 'lookup' && k !== 'curves');
  const kind = String(args.kind) as AdjustKind;
  if (!(kinds as string[]).includes(kind)) return fail('kind must be one of ' + kinds.join(', '));
  const { stops, ...given } = (args.settings && typeof args.settings === 'object' ? args.settings : {}) as Record<
    string,
    unknown
  >;
  const wrong: string[] = [];
  const spec = mergeSettings(defaultAdjust(kind), given, 'settings', wrong) as AdjustSpec;
  if (stops !== undefined) {
    const list = Array.isArray(stops) ? stops.filter((s) => isHex(s?.color) && Number.isFinite(s?.pos)) : [];
    if (kind !== 'gradientMap' || list.length < 2) wrong.push('stops');
    else
      spec.stops = list
        .map((s) => ({ pos: Math.max(0, Math.min(1, s.pos)), color: s.color }))
        .sort((a, b) => a.pos - b.pos);
  }
  if (wrong.length)
    return fail(
      `These settings do not fit ${kind}: ${wrong.join(', ')}. It takes ${JSON.stringify(defaultAdjust(kind))}`,
    );
  const target = args.target ?? (studio.selectedObject?.maskDataUrl ? 'selection' : 'photo');
  const limit = area(target);
  if (limit === 'none') return fail('Nothing is selected. Make a mask first, or use target "photo".');
  const layer = studio.addAdjustLayer(kind, { spec, maskDataUrl: limit ? maskToUrl(limit) : null });
  return {
    ok: true,
    summary: `Added ${adjustLabel(kind)} on ${target}: ${JSON.stringify(spec).slice(0, 300)}`,
    layerId: layer.id,
    focusHint: 'layer',
  };
}
