/**
 * Vibegraph effect engine: the registry and the stack runner. The effects themselves live in
 * src/lib/effects/<category>/<name>.ts (one file each). Originally ~70 image tools (blur, sharpen, noise, artistic, stylize, pixelate,
 * distort, colour, light, retouch & lens) for 8-bit RGBA in the browser, built on standard published
 * image-processing methods (box-approximated Gaussian, guided filter, Kuwahara, Huang median,
 * Sobel, inverse-mapped warps, Box-Muller noise).
 *
 * Performance rules (mid-range PCs):
 * - every tool is O(pixels) or O(pixels x small constant): blurs are 3 running-box
 *   passes, Kuwahara/guided filters use box sums, median uses Huang's sliding histogram;
 * - the stack result is cached by an input hash, so tone sliders never re-run tools;
 * - while a tool slider is being dragged the stack can run at half resolution (draft).
 */
import { n, choice, clamp, type Params, type FilterDef, type FilterInstance } from './_shared/kit';
export { CATEGORY_META, hexToRgb, hash01 } from './_shared/kit';
export type {
  ParamValue,
  NumberParam,
  ChoiceParam,
  ColorParam,
  ParamSpec,
  ToolCategory,
  FilterEnv,
  FilterDef,
  ToolTarget,
  FilterInstance,
} from './_shared/kit';

import { ALL_EFFECTS } from './index';
import { applyLut, getLut } from '../color/lut';
import { blendInto, isPlain, placementMask, placementOf } from './_shared/placement';
import { applyLens, isIdentity, lensFrom } from '../lens/lensCorrection';
import defringeEffect from './retouch/defringe';

const ALL_DEFS: FilterDef[] = ALL_EFFECTS;

/** Hidden effect that applies an imported .cube LUT (not in the effects list or the AI's tools). */
export const LUT_TOOL_ID = 'lut';
const LUT_DEF: FilterDef = {
  id: LUT_TOOL_ID,
  name: 'LUT',
  category: 'color',
  summary: 'Applies an imported .cube colour LUT.',
  keywords: ['lut', 'cube', 'look'],
  related: [],
  params: [],
  run: (s, _w, _h, _p, env) => {
    const lut = getLut(env.lut);
    return lut ? applyLut(s, lut) : new Uint8ClampedArray(s);
  },
};

/**
 * Hidden effect for Lens Corrections (Crop & Optics panel): distortion, perspective, CA,
 * vignetting, defringe. Always runs first, on the whole un-cropped photo.
 */
export const LENS_TOOL_ID = 'lensCorrection';
const LENS_DEF: FilterDef = {
  id: LENS_TOOL_ID,
  name: 'Lens Corrections',
  category: 'retouch',
  summary: 'Lens distortion, perspective (upright), chromatic aberration and vignetting correction.',
  keywords: ['lens', 'distortion', 'upright', 'perspective', 'vignetting', 'chromatic aberration'],
  related: [],
  params: [
    n('distortion', 'Distortion', -100, 100, 0),
    n('vignette', 'Vignetting', -100, 100, 0),
    n('vigMid', 'Vignetting midpoint', 0, 100, 50),
    n('caRed', 'Red / Cyan fringe', -100, 100, 0),
    n('caBlue', 'Blue / Yellow fringe', -100, 100, 0),
    n('purple', 'Defringe purple', 0, 100, 0),
    n('green', 'Defringe green', 0, 100, 0),
    n('vertical', 'Vertical', -100, 100, 0),
    n('horizontal', 'Horizontal', -100, 100, 0),
    n('rotate', 'Rotate', -10, 10, 0, { step: 0.1, unit: '°' }),
    n('scale', 'Scale', 50, 150, 100, { unit: '%' }),
    n('aspect', 'Aspect', -100, 100, 0),
    n('offX', 'X offset', -100, 100, 0),
    n('offY', 'Y offset', -100, 100, 0),
    n('focal', 'Focal length (35 mm eq.)', 10, 200, 28, { unit: 'mm' }),
    choice(
      'constrain',
      'Constrain crop',
      [
        ['on', 'On'],
        ['off', 'Off'],
      ],
      'on',
    ),
  ],
  run: (s, w, h, p) => {
    const lp = lensFrom(p);
    if (isIdentity(lp)) return new Uint8ClampedArray(s);
    let out = applyLens(s, w, h, lp);
    if (lp.purple > 0 || lp.green > 0)
      out = defringeEffect.run(out, w, h, { purple: lp.purple, green: lp.green, radius: 3 }, { scale: 1, seed: 1 });
    return out;
  },
};

export const FILTER_DEFS: Record<string, FilterDef> = Object.fromEntries(
  [...ALL_DEFS, LUT_DEF, LENS_DEF].map((d) => [d.id, d]),
);
export const FILTER_LIST: FilterDef[] = ALL_DEFS;

export function getFilterDef(id: string | undefined | null): FilterDef | undefined {
  return id ? FILTER_DEFS[id] : undefined;
}

/** Default values merged with (validated, clamped) overrides. */
export function resolveParams(def: FilterDef, values?: Record<string, unknown> | null): Params {
  const out: Params = {};
  for (const spec of def.params) {
    const v = values?.[spec.key];
    if (spec.type === 'number') {
      const x = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
      out[spec.key] = Number.isFinite(x) ? clamp(x, spec.min, spec.max) : spec.def;
    } else if (spec.type === 'choice') {
      out[spec.key] = typeof v === 'string' && spec.options.some((o) => o.value === v) ? v : spec.def;
    } else {
      out[spec.key] = typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : spec.def;
    }
  }
  return out;
}

/** Compact one-line tool docs for the AI system prompt. */
export function describeToolsForPrompt(): string {
  return ALL_DEFS.map((d) => {
    const ps = d.params
      .filter((s) => !(s.type === 'number' && s.hidden))
      .map((s) =>
        s.type === 'number'
          ? `${s.key} ${s.min}..${s.max} (default ${s.def})`
          : s.type === 'choice'
            ? `${s.key} ${s.options.map((o) => `"${o.value}"`).join('|')}`
            : `${s.key} "#rrggbb"`,
      )
      .join('; ');
    return `${d.id} [${d.category}] ${d.summary}${ps ? ` Params: ${ps}.` : ''}`;
  }).join('\n');
}

// ---------------------------------------------------------------------------
// Stack application
// ---------------------------------------------------------------------------

export interface FilterCache {
  key: string;
  out: ImageData | null;
}

export function activeFilters(stack: FilterInstance[]): FilterInstance[] {
  const on = stack.filter((f) => f.enabled && f.opacity > 0 && FILTER_DEFS[f.tool]);
  // Lens corrections fix the photo itself, so they always come before any effect
  const lens = on.filter((f) => f.tool === LENS_TOOL_ID);
  return lens.length ? [...lens, ...on.filter((f) => f.tool !== LENS_TOOL_ID)] : on;
}

export function stackSignature(stack: FilterInstance[]): string {
  return JSON.stringify(
    activeFilters(stack).map((f) => [
      f.tool,
      f.params,
      f.opacity,
      f.target,
      f.objectId,
      f.place ?? null,
      f.lutId ?? null,
    ]),
  );
}

/** Every pixel counts: a small retouch must not get the result from before it. */
export function pixelHash(d: Uint8ClampedArray): number {
  let h = 2166136261 >>> 0;
  const px = new Uint32Array(d.buffer, d.byteOffset, d.length >> 2);
  for (let i = 0; i < px.length; i++) {
    h = Math.imul(h ^ px[i], 16777619);
    h ^= h >>> 15; // high bytes reach the low bits
  }
  return h >>> 0;
}

/** Same key, same result of the stack. */
export function stackKey(data: Uint8ClampedArray, w: number, h: number, stack: FilterInstance[], maskSig = ''): string {
  return `${stackSignature(stack)}|${maskSig}|${w}x${h}|${pixelHash(data)}`;
}

interface ApplyStackOptions {
  /** Pixel-param multiplier: region width / preview content width. */
  scale: number;
  /** Region-sized 0..1 mask for object / background targeted tools, or null. */
  maskFor: (inst: FilterInstance, w: number, h: number) => Float32Array | null;
  /** Changes when masks change (part of the cache key). */
  maskSig?: string;
  cache?: FilterCache;
  /** Run at half resolution (used while a tool slider is dragged). */
  draft?: boolean;
}

export function runStack(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  stack: FilterInstance[],
  opts: Pick<ApplyStackOptions, 'scale' | 'maskFor'>,
  scale: number,
): Uint8ClampedArray {
  let cur = data;
  for (const inst of stack) {
    const def = FILTER_DEFS[inst.tool];
    const mask = inst.target === 'photo' ? null : opts.maskFor(inst, w, h);
    if (inst.target !== 'photo' && !mask) continue; // target object missing: skip safely
    const params = resolveParams(def, inst.params);
    const out = def.run(cur, w, h, params, { scale, seed: 1337, lut: inst.lutId });
    const op = clamp(inst.opacity, 0, 100) / 100;
    const place = placementOf(inst.place);
    if (!isPlain(place)) {
      let pm = placementMask(place, w, h);
      if (mask) {
        if (!pm) pm = Float32Array.from(mask);
        else for (let i = 0; i < pm.length; i++) pm[i] *= mask[i];
      }
      blendInto(cur, out, place.blend, pm, op);
    } else if (mask || op < 1) {
      for (let i = 0, p = 0; i < out.length; i += 4, p++) {
        const a = (mask ? mask[p] : 1) * op;
        if (a >= 1) continue;
        out[i] = cur[i] + (out[i] - cur[i]) * a;
        out[i + 1] = cur[i + 1] + (out[i + 1] - cur[i + 1]) * a;
        out[i + 2] = cur[i + 2] + (out[i + 2] - cur[i + 2]) * a;
        out[i + 3] = cur[i + 3];
      }
    }
    cur = out;
  }
  return cur;
}

/** One effect on a buffer without gaps (effects on a single layer, see layers/layerEffects.ts). */
export function runEffect(data: Uint8ClampedArray, w: number, h: number, inst: FilterInstance, scale: number) {
  return runStack(data, w, h, [{ ...inst, target: 'photo', objectId: null }], { scale, maskFor: () => null }, scale);
}

/**
 * Applies the tool stack to `region` of the canvas in place. Cached by an input
 * hash + stack signature, so re-renders that don't touch the tools cost one
 * getImageData/putImageData round-trip.
 */
export function applyFilterStack(
  ctx: CanvasRenderingContext2D,
  region: { x: number; y: number; w: number; h: number },
  stack: FilterInstance[],
  opts: ApplyStackOptions,
) {
  const active = activeFilters(stack);
  if (active.length === 0) return;
  const rx = Math.max(0, Math.round(region.x));
  const ry = Math.max(0, Math.round(region.y));
  const rw = Math.min(ctx.canvas.width - rx, Math.round(region.w));
  const rh = Math.min(ctx.canvas.height - ry, Math.round(region.h));
  if (rw < 4 || rh < 4) return;

  const img = ctx.getImageData(rx, ry, rw, rh);
  const draft = !!opts.draft && rw * rh > 160_000;
  let key = '';
  if (opts.cache) {
    key = `${stackKey(img.data, rw, rh, active, opts.maskSig)}${draft ? '|draft' : ''}`;
    if (opts.cache.key === key && opts.cache.out) {
      ctx.putImageData(opts.cache.out, rx, ry);
      return;
    }
  }

  let result: ImageData;
  if (draft) {
    const hw = Math.max(4, rw >> 1);
    const hh = Math.max(4, rh >> 1);
    const full = document.createElement('canvas');
    full.width = rw;
    full.height = rh;
    full.getContext('2d')!.putImageData(img, 0, 0);
    const half = document.createElement('canvas');
    half.width = hw;
    half.height = hh;
    const hctx = half.getContext('2d', { willReadFrequently: true })!;
    hctx.drawImage(full, 0, 0, hw, hh);
    const small = hctx.getImageData(0, 0, hw, hh);
    const out = runStack(small.data, hw, hh, active, opts, opts.scale * (hw / rw));
    hctx.putImageData(new ImageData(out as Uint8ClampedArray<ArrayBuffer>, hw, hh), 0, 0);
    const fctx = full.getContext('2d', { willReadFrequently: true })!;
    fctx.clearRect(0, 0, rw, rh);
    fctx.imageSmoothingQuality = 'high';
    fctx.drawImage(half, 0, 0, rw, rh);
    result = fctx.getImageData(0, 0, rw, rh);
  } else {
    const out = runStack(img.data, rw, rh, active, opts, opts.scale);
    result = new ImageData(out as Uint8ClampedArray<ArrayBuffer>, rw, rh);
  }
  ctx.putImageData(result, rx, ry);
  if (opts.cache) {
    opts.cache.key = key;
    opts.cache.out = result;
  }
}
