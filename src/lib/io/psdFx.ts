/**
 * PSD layer effects ↔ Vibegraph layer styles, and PSD type layers ↔ Vibegraph text layers (io/psd.ts uses these).
 *
 * Sizes: Vibegraph styles are in photo pixels, so are PSD effects (at 72 ppi, 1 pt = 1 px).
 * Text: Vibegraph sizes are fractions of the photo height; PSD font sizes are points = pixels here.
 */
import type { BlendMode as PsdBlend, Color, LayerEffectsInfo, LayerTextData, Justification } from 'ag-psd';
import type { BlendMode } from '../studio.svelte';
import { FX_DEFAULTS, type LayerStyle } from '../layers/layerStyles';
import { getPattern } from '../layers/patternLibrary.svelte';
import type { GradKind, GradSpec, GradStop } from '../layers/styleGradient';
import type { EffectSolidGradient, EffectNoiseGradient } from 'ag-psd';
import { drawTextLayer, layoutText, newTextLayer, type TextLayer } from '../text/textLayers';
import { FONT_CHOICES } from '../text/textLayers';

/** Photoshop colour + opacity stops (with midpoints) → one list of stops. */
export function psdGradStops(g: EffectSolidGradient | EffectNoiseGradient | undefined, reverse?: boolean): GradStop[] {
  if (g?.type === 'noise') return noiseStops(g, reverse);
  if (!g || g.type !== 'solid' || !g.colorStops?.length) return [];
  const cs = [...g.colorStops].sort((a, b) => a.location - b.location);
  const os = [...(g.opacityStops?.length ? g.opacityStops : [{ opacity: 1, location: 0, midpoint: 0.5 }])].sort(
    (a, b) => a.location - b.location,
  );
  const rgbAt = (t: number) => {
    if (t <= cs[0].location) return rgbOf(hexOf(cs[0].color));
    for (let i = 1; i < cs.length; i++)
      if (t <= cs[i].location) {
        const a = rgbOf(hexOf(cs[i - 1].color)),
          b = rgbOf(hexOf(cs[i].color));
        const u = linearAt(cs[i - 1].location, cs[i].location, cs[i].midpoint ?? 0.5, t);
        return { r: a.r + (b.r - a.r) * u, g: a.g + (b.g - a.g) * u, b: a.b + (b.b - a.b) * u };
      }
    return rgbOf(hexOf(cs.at(-1)!.color));
  };
  const alphaAt = (t: number) => {
    if (t <= os[0].location) return os[0].opacity;
    for (let i = 1; i < os.length; i++)
      if (t <= os[i].location)
        return (
          os[i - 1].opacity +
          (os[i].opacity - os[i - 1].opacity) * linearAt(os[i - 1].location, os[i].location, os[i].midpoint ?? 0.5, t)
        );
    return os.at(-1)!.opacity;
  };
  // every stop, plus the midpoints (where the blend is half-way), so the shape of the ramp survives
  const at = new Set<number>([0, 1]);
  const add = (list: { location: number; midpoint?: number }[]) =>
    list.forEach((s, i) => {
      at.add(s.location);
      if (i > 0 && Math.abs((s.midpoint ?? 0.5) - 0.5) > 0.01)
        at.add(list[i - 1].location + (s.location - list[i - 1].location) * (s.midpoint ?? 0.5));
    });
  add(cs);
  add(os);
  const out = [...at]
    .sort((a, b) => a - b)
    .map((t) => {
      const c = rgbAt(t);
      return { pos: t, color: hexOf(c as Color), alpha: Math.round(alphaAt(t) * 1000) / 1000 };
    });
  return reverse ? out.map((s) => ({ ...s, pos: 1 - s.pos })).reverse() : out;
}
/**
 * A noise gradient is random colour bands from a seed (Photoshop's own generator can't be matched):
 * seeded random colours inside its channel limits, banded by its roughness.
 */
function noiseStops(g: EffectNoiseGradient, reverse?: boolean): GradStop[] {
  let seed = (g.randomSeed ?? 1) >>> 0 || 1;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const min = g.min ?? [0, 0, 0, 0],
    max = g.max ?? [1, 1, 1, 1];
  const n = Math.round(4 + (g.roughness ?? 0.5) * 16);
  const out: GradStop[] = [];
  for (let i = 0; i <= n; i++) {
    const ch = (c: number) => 255 * (min[c] + (max[c] - min[c]) * rnd());
    const c =
      g.colorModel === 'hsb' || g.colorModel === 'hsl'
        ? hsvRgb(ch(0) / 255, ch(1) / 255, ch(2) / 255)
        : { r: ch(0), g: ch(1), b: ch(2) };
    const alpha = g.addTransparency ? min[3] + (max[3] - min[3]) * rnd() : 1;
    out.push({ pos: i / n, color: hexOf(c as Color), alpha });
  }
  return reverse ? out.map((s) => ({ ...s, pos: 1 - s.pos })).reverse() : out;
}
function hsvRgb(h: number, s: number, v: number) {
  const f = (n: number) => {
    const k = (n + h * 6) % 6;
    return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return { r: f(5), g: f(3), b: f(1) };
}
/** 0–1 between stops a and b, with Photoshop's midpoint (where it's half-way). */
function linearAt(a: number, b: number, mid: number, t: number) {
  if (b <= a) return 1;
  const u = (t - a) / (b - a);
  const m = Math.max(0.01, Math.min(0.99, mid));
  return u <= m ? (u / m) * 0.5 : 0.5 + ((u - m) / (1 - m)) * 0.5;
}
function stopsToPsd(stops: GradStop[]): EffectSolidGradient {
  const s = [...stops].sort((a, b) => a.pos - b.pos);
  return {
    name: 'Vibegraph',
    type: 'solid',
    smoothness: 1,
    colorStops: s.map((x) => ({ color: rgbOf(x.color), location: x.pos, midpoint: 0.5 })),
    opacityStops: s.map((x) => ({ opacity: x.alpha, location: x.pos, midpoint: 0.5 })),
  };
}
export const psdGradKind = (t: string | undefined): GradKind =>
  t === 'radial' || t === 'angle' || t === 'reflected' || t === 'diamond' ? t : 'linear';

export const TO_PSD: Partial<Record<BlendMode, PsdBlend>> = {
  'source-over': 'normal',
  darken: 'darken',
  multiply: 'multiply',
  'color-burn': 'color burn',
  lighten: 'lighten',
  screen: 'screen',
  'color-dodge': 'color dodge',
  lighter: 'linear dodge',
  overlay: 'overlay',
  'soft-light': 'soft light',
  'hard-light': 'hard light',
  difference: 'difference',
  exclusion: 'exclusion',
  hue: 'hue',
  saturation: 'saturation',
  color: 'color',
  luminosity: 'luminosity',
  'linear-burn': 'linear burn',
  'darker-color': 'darker color',
  'lighter-color': 'lighter color',
  'vivid-light': 'vivid light',
  'linear-light': 'linear light',
  'pin-light': 'pin light',
  'hard-mix': 'hard mix',
  subtract: 'subtract',
  divide: 'divide',
  dissolve: 'dissolve',
};
export const FROM_PSD = new Map<PsdBlend, BlendMode>([
  ...Object.entries(TO_PSD).map(([k, v]) => [v, k as BlendMode] as [PsdBlend, BlendMode]),
  ['pass through', 'source-over'],
]);
const blendOut = (b: string | undefined): PsdBlend => TO_PSD[(b ?? 'source-over') as BlendMode] ?? 'normal';
// effects draw with the canvas's own modes: Photoshop-only ones get the nearest
// effects keep Photoshop's own mode (the ones the canvas lacks are mixed per pixel when drawn)
const blendIn = (b: string | undefined) =>
  ((b ? FROM_PSD.get(b as PsdBlend) : undefined) ?? 'source-over') as GlobalCompositeOperation;

// colours
function hexOf(c: Color | undefined, fallback = '#000000'): string {
  const o = c as Record<string, number> | undefined;
  if (!o) return fallback;
  const h = (r: number, g: number, b: number) =>
    '#' +
    [r, g, b]
      .map((v) =>
        Math.round(Math.max(0, Math.min(255, v)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('');
  if (typeof o.r === 'number') return h(o.r, o.g, o.b);
  if (typeof o.fr === 'number') return h(o.fr * 255, o.fg * 255, o.fb * 255);
  if (typeof o.k === 'number' && typeof o.c === 'number')
    return h(
      255 * (1 - o.c / 100) * (1 - o.k / 100),
      255 * (1 - o.m / 100) * (1 - o.k / 100),
      255 * (1 - o.y / 100) * (1 - o.k / 100),
    );
  const rgb = otherColorRgb(o);
  return rgb ? h(rgb[0], rgb[1], rgb[2]) : fallback;
}

/** Lab, HSB and grey colours as ag-psd gives them → sRGB 0–255 (null for anything else). */
export function otherColorRgb(o: Record<string, number>): [number, number, number] | null {
  if (typeof o.l === 'number' && typeof o.a === 'number' && typeof o.b === 'number') {
    // ag-psd: l 0–1, a / b −1…1 (of ±128)
    const L = o.l * 100,
      A = o.a * 128,
      B = o.b * 128;
    const fy = (L + 16) / 116,
      fx = fy + A / 500,
      fz = fy - B / 200;
    const inv = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
    // D50 (Photoshop's Lab) → linear sRGB via Bradford-adapted matrix
    const X = 0.96422 * inv(fx),
      Y = inv(fy),
      Z = 0.82521 * inv(fz);
    const r = 3.1338561 * X - 1.6168667 * Y - 0.4906146 * Z;
    const g = -0.9787684 * X + 1.9161415 * Y + 0.033454 * Z;
    const bl = 0.0719453 * X - 0.2289914 * Y + 1.4052427 * Z;
    const enc = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(Math.max(0, v), 1 / 2.4) - 0.055);
    return [enc(r), enc(g), enc(bl)];
  }
  if (typeof o.h === 'number' && typeof o.s === 'number' && typeof o.b === 'number') {
    // HSB: h 0–1 (or degrees), s / b 0–1
    const hh = o.h > 1 ? o.h / 360 : o.h;
    const f = (n: number) => {
      const k = (n + hh * 6) % 6;
      return 255 * (o.b - o.b * o.s * Math.max(0, Math.min(k, 4 - k, 1)));
    };
    return [f(5), f(3), f(1)];
  }
  if (typeof o.k === 'number') return [255 * (1 - o.k), 255 * (1 - o.k), 255 * (1 - o.k)];
  return null;
}
export function rgbOf(hex: string): { r: number; g: number; b: number } {
  const v = hex.replace('#', '').padEnd(6, '0');
  return { r: parseInt(v.slice(0, 2), 16), g: parseInt(v.slice(2, 4), 16), b: parseInt(v.slice(4, 6), 16) };
}
const px = (v: number) => ({ units: 'Pixels' as const, value: Math.round(v * 10) / 10 });
const unit = (u: { value: number } | undefined, d = 0) => (u && Number.isFinite(u.value) ? u.value : d);
const pct = (o: number | undefined, d = 1) => Math.round((o ?? d) * 100);

// ---------------------------------------------------------------------------
// layer styles → PSD effects
// ---------------------------------------------------------------------------

/** Vibegraph style → PSD effects. `skip`: effects PSD files can't hold (the caller bakes the style into the pixels instead). */
export function styleToPsd(st: LayerStyle | undefined): {
  effects?: LayerEffectsInfo;
  fillOpacity?: number;
  interiorAsGroup?: boolean;
  skip: string[];
} {
  if (!st) return { skip: [] };
  const fx: LayerEffectsInfo = {};
  const skip: string[] = [];
  const shadow = (s: NonNullable<LayerStyle['dropShadow']>) => ({
    enabled: true,
    present: true,
    showInDialog: true,
    color: rgbOf(s.color),
    opacity: s.opacity / 100,
    angle: s.angle,
    distance: px(s.distance),
    size: px(s.size),
    // Photoshop's Spread / Choke is a percentage (stored as a plain number)
    choke: px(s.spread),
    blendMode: blendOut(s.blend),
    useGlobalLight: false,
  });
  /** The main effect then its extra copies, as Photoshop lists them (top first). */
  const list = <T extends { on: boolean }>(main: T | undefined, extra: T[] | undefined) =>
    [...(main ? [main] : []), ...(extra ?? [])].filter((f) => f.on);
  const ds = list(st.dropShadow, st.more?.dropShadow).map(shadow);
  if (ds.length) fx.dropShadow = ds;
  const is = list(st.innerShadow, st.more?.innerShadow).map(shadow);
  if (is.length) fx.innerShadow = is;
  if (st.outerGlow?.on) {
    const g = st.outerGlow;
    fx.outerGlow = {
      enabled: true,
      present: true,
      showInDialog: true,
      color: rgbOf(g.color),
      opacity: g.opacity / 100,
      size: px(g.size),
      choke: px(g.spread),
      blendMode: blendOut(g.blend),
    };
  }
  if (st.innerGlow?.on) {
    const g = st.innerGlow;
    fx.innerGlow = {
      enabled: true,
      present: true,
      showInDialog: true,
      color: rgbOf(g.color),
      opacity: g.opacity / 100,
      size: px(g.size),
      choke: px(g.choke),
      source: g.source,
      blendMode: blendOut(g.blend),
    };
  }
  const sks = list(st.stroke, st.more?.stroke).map((s) => ({
    enabled: true,
    present: true,
    showInDialog: true,
    size: px(s.size),
    position: s.position,
    fillType: s.gradient ? ('gradient' as const) : ('color' as const),
    color: rgbOf(s.color),
    ...(s.gradient
      ? {
          gradient: {
            ...stopsToPsd(s.gradient.stops),
            style: s.gradient.kind,
            angle: s.gradient.angle,
            scale: (s.gradient.scale ?? 100) / 100,
            align: !!s.gradient.align,
            offset: { x: s.gradient.offsetX ?? 0, y: s.gradient.offsetY ?? 0 },
          },
        }
      : {}),
    opacity: s.opacity / 100,
    blendMode: blendOut(s.blend),
  }));
  if (sks.length) fx.stroke = sks;
  if (st.bevel?.on) {
    const b = st.bevel;
    fx.bevel = {
      enabled: true,
      present: true,
      showInDialog: true,
      style: b.style === 'emboss' ? 'emboss' : b.style === 'outer' ? 'outer bevel' : 'inner bevel',
      technique: 'smooth',
      strength: b.depth / 100,
      direction: b.direction,
      size: px(b.size),
      soften: px(b.soften),
      angle: b.angle,
      altitude: b.altitude,
      useGlobalLight: false,
      highlightColor: rgbOf(b.highlight),
      highlightOpacity: b.highlightOpacity / 100,
      highlightBlendMode: blendOut(b.highlightBlend ?? 'screen'),
      shadowColor: rgbOf(b.shadow),
      shadowOpacity: b.shadowOpacity / 100,
      shadowBlendMode: blendOut(b.shadowBlend ?? 'multiply'),
    };
  }
  if (st.satin?.on) {
    const s = st.satin;
    fx.satin = {
      enabled: true,
      present: true,
      showInDialog: true,
      color: rgbOf(s.color),
      opacity: s.opacity / 100,
      angle: s.angle,
      distance: px(s.distance),
      size: px(s.size),
      invert: s.invert,
      blendMode: blendOut(s.blend),
    };
  }
  const sfs = list(st.colorOverlay, st.more?.colorOverlay).map((c) => ({
    enabled: true,
    present: true,
    showInDialog: true,
    color: rgbOf(c.color),
    opacity: c.opacity / 100,
    blendMode: blendOut(c.blend),
  }));
  if (sfs.length) fx.solidFill = sfs;
  const gos = list(st.gradientOverlay, st.more?.gradientOverlay);
  if (gos.length) {
    fx.gradientOverlay = gos.map((g) => ({
      enabled: true,
      present: true,
      showInDialog: true,
      opacity: g.opacity / 100,
      blendMode: blendOut(g.blend),
      type: g.kind,
      angle: g.angle,
      align: !!g.align,
      scale: (g.scale ?? 100) / 100,
      offset: { x: g.offsetX ?? 0, y: g.offsetY ?? 0 },
      gradient: stopsToPsd(
        g.stops?.length
          ? g.stops
          : [
              { pos: 0, color: g.color, alpha: 1 },
              { pos: 1, color: g.color2, alpha: 1 },
            ],
      ),
    }));
  }
  if (st.patternOverlay?.on) {
    const p = st.patternOverlay;
    const tile = getPattern(p.imageId);
    if (tile) {
      // a picture tile goes over as a real Photoshop pattern overlay (the tile is saved with the file)
      fx.patternOverlay = {
        enabled: true,
        present: true,
        showInDialog: true,
        blendMode: blendOut(p.blend),
        opacity: p.opacity / 100,
        scale: (p.tileScale ?? 100) / 100,
        angle: p.tileAngle ?? 0,
        pattern: { name: tile.name, id: tile.id },
        // Vibegraph tiles from the document corner plus the phase: save it that way, so Photoshop draws the same
        phase: { x: p.phaseX ?? 0, y: p.phaseY ?? 0 },
        align: false,
      };
    } else skip.push('pattern overlay');
  }
  const fillOpacity = (st.fillOpacity ?? 100) < 100 ? (st.fillOpacity ?? 100) / 100 : undefined;
  return {
    effects: Object.keys(fx).length ? fx : undefined,
    fillOpacity,
    interiorAsGroup: st.interiorAsGroup || undefined,
    skip,
  };
}

// ---------------------------------------------------------------------------
// PSD effects → layer styles
// ---------------------------------------------------------------------------

/** PSD effects → Vibegraph style. `dropped`: effects (or parts) Vibegraph can't show. */
export function psdToStyle(
  fx: LayerEffectsInfo | undefined,
  fillOpacity?: number,
  interiorAsGroup?: boolean,
  /** The layer's effects reference point (where a pattern linked with the layer starts). */
  refPoint?: { x: number; y: number },
): { style?: LayerStyle; dropped: string[] } {
  const dropped: string[] = [];
  const st: LayerStyle = {};
  if (fillOpacity !== undefined && fillOpacity < 0.999) {
    st.fillOpacity = Math.round(fillOpacity * 100);
    if (interiorAsGroup) st.interiorAsGroup = true;
  }
  if (!fx || fx.disabled) return { style: Object.keys(st).length ? st : undefined, dropped };
  const on = (e: { enabled?: boolean } | undefined) => !!e && e.enabled !== false;
  /** Every enabled copy: the first is the main effect, the rest go to style.more. */
  const live = <T extends { enabled?: boolean }>(list: T[] | undefined): T[] => (list ?? []).filter(on);
  const more: NonNullable<LayerStyle['more']> = {};
  const shadowOf = (s: NonNullable<LayerEffectsInfo['dropShadow']>[number], d: typeof FX_DEFAULTS.dropShadow) => {
    const size = unit(s.size, d.size);
    return {
      on: true,
      color: hexOf(s.color, d.color),
      opacity: pct(s.opacity, d.opacity / 100),
      angle: s.angle ?? d.angle,
      distance: unit(s.distance, d.distance),
      size,
      spread: Math.round(Math.max(0, Math.min(100, unit(s.choke)))),
      blend: blendIn(s.blendMode),
    };
  };
  const [ds, ...dsMore] = live(fx.dropShadow).map((s) => shadowOf(s, FX_DEFAULTS.dropShadow));
  if (ds) st.dropShadow = ds;
  if (dsMore.length) more.dropShadow = dsMore;
  const [is, ...isMore] = live(fx.innerShadow).map((s) => shadowOf(s, FX_DEFAULTS.innerShadow));
  if (is) st.innerShadow = is;
  if (isMore.length) more.innerShadow = isMore;
  if (on(fx.outerGlow)) {
    const g = fx.outerGlow!;
    const size = unit(g.size, 20);
    if (g.gradient && !g.color) dropped.push('gradient glow');
    st.outerGlow = {
      on: true,
      color: hexOf(g.color, FX_DEFAULTS.outerGlow.color),
      opacity: pct(g.opacity, 0.75),
      size,
      spread: Math.round(Math.max(0, Math.min(100, unit(g.choke)))),
      blend: blendIn(g.blendMode),
    };
  }
  if (on(fx.innerGlow)) {
    const g = fx.innerGlow!;
    const size = unit(g.size, 16);
    st.innerGlow = {
      on: true,
      color: hexOf(g.color, FX_DEFAULTS.innerGlow.color),
      opacity: pct(g.opacity, 0.75),
      size,
      choke: Math.round(Math.max(0, Math.min(100, unit(g.choke)))),
      source: g.source === 'center' ? 'center' : 'edge',
      blend: blendIn(g.blendMode),
    };
  }
  const strokes = live(fx.stroke).map((sk) => {
    if (sk.fillType === 'pattern') dropped.push('pattern stroke (shown as a colour)');
    if (sk.fillType === 'gradient' && sk.gradient?.type === 'noise')
      dropped.push('noise gradient (colours approximated)');
    const g = sk.fillType === 'gradient' ? sk.gradient : undefined;
    const stops = g ? psdGradStops(g, g.reverse) : [];
    const gradient: GradSpec | undefined = stops.length
      ? {
          stops,
          kind: psdGradKind(g!.style),
          angle: g!.angle ?? 90,
          scale: Math.round((g!.scale ?? 1) * 100),
          align: g!.align !== false,
          offsetX: g!.offset?.x ?? 0,
          offsetY: g!.offset?.y ?? 0,
        }
      : undefined;
    return {
      on: true,
      color: hexOf(sk.color ?? (stops[0] ? rgbOf(stops[0].color) : undefined), '#000000'),
      ...(gradient ? { gradient } : {}),
      opacity: pct(sk.opacity),
      size: unit(sk.size, 3),
      position: sk.position ?? 'outside',
      ...(sk.blendMode && sk.blendMode !== 'normal' ? { blend: blendIn(sk.blendMode) } : {}),
    };
  });
  if (strokes[0]) st.stroke = strokes[0];
  if (strokes.length > 1) more.stroke = strokes.slice(1);
  if (on(fx.bevel)) {
    const b = fx.bevel!;
    if (b.style === 'pillow emboss' || b.style === 'stroke emboss')
      dropped.push(`${b.style} (shown as ${b.style === 'pillow emboss' ? 'emboss' : 'inner bevel'})`);
    st.bevel = {
      on: true,
      style:
        b.style === 'emboss' || b.style === 'pillow emboss' ? 'emboss' : b.style === 'outer bevel' ? 'outer' : 'inner',
      // ag-psd gives depth as a fraction (1 = 100 %)
      depth: Math.round(Math.max(0.01, Math.min(10, b.strength ?? 1)) * 100),
      size: unit(b.size, 5),
      soften: unit(b.soften, 0),
      angle: b.angle ?? 120,
      altitude: b.altitude ?? 30,
      direction: b.direction === 'down' ? 'down' : 'up',
      highlight: hexOf(b.highlightColor, '#ffffff'),
      highlightOpacity: pct(b.highlightOpacity, 0.75),
      shadow: hexOf(b.shadowColor, '#000000'),
      shadowOpacity: pct(b.shadowOpacity, 0.75),
      ...(b.highlightBlendMode && b.highlightBlendMode !== 'screen'
        ? { highlightBlend: blendIn(b.highlightBlendMode) }
        : {}),
      ...(b.shadowBlendMode && b.shadowBlendMode !== 'multiply' ? { shadowBlend: blendIn(b.shadowBlendMode) } : {}),
    };
  }
  if (on(fx.satin)) {
    const s = fx.satin!;
    st.satin = {
      on: true,
      color: hexOf(s.color, '#000000'),
      opacity: pct(s.opacity, 0.5),
      angle: s.angle ?? 19,
      distance: unit(s.distance, 11),
      size: unit(s.size, 14),
      invert: s.invert !== false,
      blend: blendIn(s.blendMode),
    };
  }
  const [sf, ...sfMore] = live(fx.solidFill).map((sf) => ({
    on: true,
    color: hexOf(sf.color, '#000000'),
    opacity: pct(sf.opacity),
    blend: blendIn(sf.blendMode),
  }));
  if (sf) st.colorOverlay = sf;
  if (sfMore.length) more.colorOverlay = sfMore;
  const gradOf = (
    go: NonNullable<LayerEffectsInfo['gradientOverlay']>[number],
  ): NonNullable<LayerStyle['gradientOverlay']> => {
    const stops = psdGradStops(go.gradient, go.reverse);
    if (go.gradient?.type === 'noise') dropped.push('noise gradient (colours approximated)');
    const simple =
      stops.length === 2 && stops.every((s) => s.alpha >= 0.999) && stops[0].pos === 0 && stops[1].pos === 1;
    return {
      on: true,
      color: stops[0]?.color ?? '#000000',
      color2: stops.at(-1)?.color ?? '#ffffff',
      ...(simple || !stops.length ? {} : { stops }),
      opacity: pct(go.opacity),
      angle: go.angle ?? 90,
      kind: psdGradKind(go.type),
      scale: Math.round((go.scale ?? 1) * 100),
      align: go.align !== false,
      offsetX: go.offset?.x ?? 0,
      offsetY: go.offset?.y ?? 0,
      blend: blendIn(go.blendMode),
    };
  };
  const [go, ...goMore] = live(fx.gradientOverlay).map(gradOf);
  if (go) st.gradientOverlay = go;
  if (goMore.length) more.gradientOverlay = goMore;
  if (Object.keys(more).length) st.more = more;
  if (on(fx.patternOverlay)) {
    const po = fx.patternOverlay!;
    const tile = getPattern(po.pattern?.id);
    if (tile) {
      st.patternOverlay = {
        ...FX_DEFAULTS.patternOverlay,
        on: true,
        imageId: tile.id,
        imageName: tile.name,
        tileScale: Math.round((po.scale ?? 1) * 1000) / 10,
        // linked with the layer: Photoshop starts the tiling at the layer's reference point, plus the phase
        phaseX: (po.align !== false ? (refPoint?.x ?? 0) : 0) + (po.phase?.x ?? 0),
        phaseY: (po.align !== false ? (refPoint?.y ?? 0) : 0) + (po.phase?.y ?? 0),
        opacity: pct(po.opacity),
        blend: blendIn(po.blendMode),
      };
      if (po.angle) st.patternOverlay.tileAngle = po.angle;
    } else dropped.push('pattern overlay (its pattern is missing from the file)');
  }
  return { style: Object.keys(st).length ? st : undefined, dropped };
}

// ---------------------------------------------------------------------------
// text
// ---------------------------------------------------------------------------

/** First family of a CSS font list, unquoted. */
const firstFamily = (css: string) =>
  css
    .split(',')[0]
    .trim()
    .replace(/^["']|["']$/g, '');

/** PostScript names of fonts Vibegraph offers (regular, bold, italic, bold italic). */
const PS_NAMES: Record<string, [string, string, string, string]> = {
  Arial: ['ArialMT', 'Arial-BoldMT', 'Arial-ItalicMT', 'Arial-BoldItalicMT'],
  'Times New Roman': [
    'TimesNewRomanPSMT',
    'TimesNewRomanPS-BoldMT',
    'TimesNewRomanPS-ItalicMT',
    'TimesNewRomanPS-BoldItalicMT',
  ],
  Georgia: ['Georgia', 'Georgia-Bold', 'Georgia-Italic', 'Georgia-BoldItalic'],
  Verdana: ['Verdana', 'Verdana-Bold', 'Verdana-Italic', 'Verdana-BoldItalic'],
  'Trebuchet MS': ['TrebuchetMS', 'TrebuchetMS-Bold', 'TrebuchetMS-Italic', 'Trebuchet-BoldItalic'],
  Impact: ['Impact', 'Impact', 'Impact', 'Impact'],
  'Arial Black': ['Arial-Black', 'Arial-Black', 'Arial-Black', 'Arial-Black'],
  'Segoe UI': ['SegoeUI', 'SegoeUI-Bold', 'SegoeUI-Italic', 'SegoeUI-BoldItalic'],
  Inter: ['Inter-Regular', 'Inter-Bold', 'Inter-Italic', 'Inter-BoldItalic'],
  'Palatino Linotype': [
    'PalatinoLinotype-Roman',
    'PalatinoLinotype-Bold',
    'PalatinoLinotype-Italic',
    'PalatinoLinotype-BoldItalic',
  ],
  'Courier New': ['CourierNewPSMT', 'CourierNewPS-BoldMT', 'CourierNewPS-ItalicMT', 'CourierNewPS-BoldItalicMT'],
  Consolas: ['Consolas', 'Consolas-Bold', 'Consolas-Italic', 'Consolas-BoldItalic'],
  Bahnschrift: ['Bahnschrift', 'Bahnschrift-Bold', 'Bahnschrift', 'Bahnschrift-Bold'],
  'Comic Sans MS': ['ComicSansMS', 'ComicSansMS-Bold', 'ComicSansMS', 'ComicSansMS-Bold'],
};

function psFontName(t: TextLayer): { name: string; fauxBold: boolean; fauxItalic: boolean } {
  const fam = firstFamily(t.font);
  const bold = t.weight >= 600;
  const known = PS_NAMES[fam];
  if (known) return { name: known[(bold ? 1 : 0) + (t.italic ? 2 : 0)], fauxBold: false, fauxItalic: false };
  const base = fam.replace(/\s+/g, '');
  return {
    name: `${base}-${bold && t.italic ? 'BoldItalic' : bold ? 'Bold' : t.italic ? 'Italic' : 'Regular'}`,
    fauxBold: false,
    fauxItalic: false,
  };
}

/** A PostScript font name → a CSS family list Vibegraph can draw, weight and italic. */
function cssFontOf(ps: string): { font: string; weight: number; italic: boolean } {
  for (const [fam, names] of Object.entries(PS_NAMES)) {
    const i = names.indexOf(ps);
    if (i >= 0) {
      const choice = FONT_CHOICES.find((c) => firstFamily(c.family) === fam);
      return { font: choice?.family ?? `"${fam}", sans-serif`, weight: i % 2 ? 700 : 400, italic: i >= 2 };
    }
  }
  const [rawFam, rawStyle = ''] = ps.split('-');
  // "MyriadPro" → "Myriad Pro"
  const fam = rawFam
    .replace(/(MT|PS|PSMT|Std|Pro)$/, (m) => ` ${m}`)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
  const style = rawStyle.toLowerCase();
  const weight = /black|heavy/.test(style)
    ? 900
    : /extrabold|ultrabold/.test(style)
      ? 800
      : /semibold|demibold|demi/.test(style)
        ? 600
        : /bold/.test(style)
          ? 700
          : /medium/.test(style)
            ? 500
            : /extralight|ultralight|thin|hairline/.test(style)
              ? 200
              : /light/.test(style)
                ? 300
                : 400;
  const serif = /times|georgia|garamond|serif|book|minion|caslon|baskerville|palatino/i.test(fam);
  return {
    font: `"${fam}", ${serif ? 'Georgia, serif' : 'Arial, sans-serif'}`,
    weight,
    italic: /italic|oblique/.test(style),
  };
}

/** Vibegraph text → PSD type layer data (+ the text's stroke / shadow / glow as layer effects). */
export function textToPsd(
  t: TextLayer,
  W: number,
  H: number,
  block: { w: number; h: number; lineH: number; px: number },
): { text: LayerTextData; effects?: LayerEffectsInfo } {
  const size = block.px;
  const font = psFontName(t);
  const rad = (t.rotation * Math.PI) / 180;
  const cos = Math.cos(rad),
    sin = Math.sin(rad);
  const cx = t.x * W,
    cy = t.y * H;
  // the type's origin, relative to the block centre (before rotation)
  const box = t.width > 0;
  const firstBase = -block.h / 2 + block.lineH * 0.5 + size * 0.35;
  const ox = box ? -block.w / 2 : t.align === 'left' ? -block.w / 2 : t.align === 'right' ? block.w / 2 : 0;
  const oy = box ? -block.h / 2 : firstBase;
  const tx = cx + ox * cos - oy * sin,
    ty = cy + ox * sin + oy * cos;
  const justification: Justification = t.align === 'left' ? 'left' : t.align === 'right' ? 'right' : 'center';
  const text: LayerTextData = {
    text: t.text.replace(/\n/g, '\r'),
    transform: [cos, sin, -sin, cos, tx, ty],
    antiAlias: 'smooth',
    shapeType: box ? 'box' : 'point',
    ...(box ? { boxBounds: [0, 0, block.w, block.h] } : {}),
    style: {
      font: { name: font.name },
      fontSize: Math.round(size * 100) / 100,
      autoLeading: false,
      leading: Math.round(size * t.lineHeight * 100) / 100,
      tracking: Math.round(t.tracking),
      fauxBold: font.fauxBold,
      fauxItalic: font.fauxItalic,
      fontCaps: t.caps ? 2 : 0,
      underline: t.underline,
      fillColor: rgbOf(t.color),
    },
    paragraphStyle: { justification },
  };
  const fx: LayerEffectsInfo = {};
  if (t.stroke.on && t.stroke.width > 0)
    fx.stroke = [
      {
        enabled: true,
        present: true,
        showInDialog: true,
        size: px(t.stroke.width * size),
        position: 'outside',
        fillType: 'color',
        color: rgbOf(t.stroke.color),
        opacity: 1,
        blendMode: 'normal',
      },
    ];
  if (t.shadow.on)
    fx.dropShadow = [
      {
        enabled: true,
        present: true,
        showInDialog: true,
        color: rgbOf(t.shadow.color),
        opacity: t.shadow.opacity / 100,
        angle: t.shadow.angle,
        distance: px(t.shadow.distance * size),
        size: px(t.shadow.blur * size),
        choke: px(0),
        blendMode: 'normal',
        useGlobalLight: false,
      },
    ];
  if (t.glow.on)
    fx.outerGlow = {
      enabled: true,
      present: true,
      showInDialog: true,
      color: rgbOf(t.glow.color),
      opacity: t.glow.opacity / 100,
      size: px(t.glow.size * size),
      choke: px(0),
      blendMode: 'normal',
    };
  return { text, effects: Object.keys(fx).length ? fx : undefined };
}

/**
 * Whether Vibegraph text can draw a PSD type layer's look: its effects are only one colour stroke (outside or
 * centre), one drop shadow and a colour outer glow, and its fill is fully opaque. Otherwise it comes in as a
 * picture with a live layer style, so it looks the same.
 */
export function textFxFits(fx: LayerEffectsInfo | undefined, fillOpacity: number | undefined): boolean {
  if ((fillOpacity ?? 1) < 0.999) return false;
  if (!fx || fx.disabled) return true;
  const live = <T extends { enabled?: boolean }>(v: T | T[] | undefined): T[] =>
    (Array.isArray(v) ? v : v ? [v] : []).filter((e) => e.enabled !== false);
  if (
    ['innerShadow', 'innerGlow', 'bevel', 'satin', 'solidFill', 'gradientOverlay', 'patternOverlay'].some(
      (k) => live(fx[k as keyof LayerEffectsInfo] as { enabled?: boolean }[]).length,
    )
  )
    return false;
  const st = live(fx.stroke),
    ds = live(fx.dropShadow),
    og = live(fx.outerGlow);
  if (st.length > 1 || ds.length > 1) return false;
  if (
    st[0] &&
    ((st[0].fillType && st[0].fillType !== 'color') || st[0].position === 'inside' || (st[0].opacity ?? 1) < 0.999)
  )
    return false;
  if (og[0] && og[0].gradient && !og[0].color) return false;
  return true;
}

/**
 * PSD type layer → Vibegraph text layer. `ink`: where its pixels are (photo px), to place the text where
 * Photoshop drew it. Null when it can't be read.
 */
/**
 * Font metrics differ between Photoshop and the browser, so the baseline guess can sit a few pixels off:
 * draw the text once and move it so its letters' box centres on where Photoshop drew them.
 */
function alignToInk(
  t: TextLayer,
  ink: { left: number; top: number; width: number; height: number },
  W: number,
  H: number,
  sizePx: number,
) {
  if (typeof document === 'undefined') return;
  const pad = Math.ceil(Math.max(ink.width, ink.height) / 2 + sizePx * 2);
  const rx = Math.floor(ink.left - pad),
    ry = Math.floor(ink.top - pad);
  const cw = Math.min(4096, Math.ceil(ink.width + pad * 2)),
    ch = Math.min(4096, Math.ceil(ink.height + pad * 2));
  const c = document.createElement('canvas');
  c.width = cw;
  c.height = ch;
  const x = c.getContext('2d', { willReadFrequently: true });
  if (!x) return;
  drawTextLayer(x, { ...t, opacity: 100, visible: true }, { x: -rx, y: -ry, w: W, h: H });
  const d = x.getImageData(0, 0, cw, ch).data;
  let x0 = cw,
    y0 = ch,
    x1 = -1,
    y1 = -1;
  for (let yy = 0; yy < ch; yy++)
    for (let xx = 0; xx < cw; xx++)
      if (d[(yy * cw + xx) * 4 + 3] > 64) {
        if (xx < x0) x0 = xx;
        if (xx > x1) x1 = xx;
        if (yy < y0) y0 = yy;
        if (yy > y1) y1 = yy;
      }
  if (x1 < 0) return;
  const dx = ink.left + ink.width / 2 - (rx + (x0 + x1 + 1) / 2);
  const dy = ink.top + ink.height / 2 - (ry + (y0 + y1 + 1) / 2);
  // a different font (missing on this computer) can't be lined up: leave it on the baseline then
  if (Math.hypot(dx, dy) > sizePx) return;
  t.x += dx / W;
  t.y += dy / H;
}

export function psdToText(
  data: LayerTextData,
  W: number,
  H: number,
  ink: { left: number; top: number; width: number; height: number } | null,
  effects: LayerEffectsInfo | undefined,
  dropped: string[],
): TextLayer | null {
  const raw = (data.text ?? '').replace(/\r\n?/g, '\n').replace(/\n$/, '');
  if (!raw.trim()) return null;
  const st = data.style ?? data.styleRuns?.[0]?.style ?? {};
  if ((data.styleRuns?.length ?? 0) > 1) {
    const sizes = new Set(
      data.styleRuns!.map((r) => `${r.style.font?.name}|${r.style.fontSize}|${hexOf(r.style.fillColor)}`),
    );
    if (sizes.size > 1) dropped.push('mixed text styles (the first is used)');
  }
  const m = data.transform ?? [1, 0, 0, 1, W / 2, H / 2];
  const scale = Math.hypot(m[0], m[1]) || 1;
  const sizePx = (st.fontSize ?? 24) * scale;
  const f = cssFontOf(st.font?.name ?? 'ArialMT');
  const just = data.paragraphStyle?.justification ?? data.paragraphStyleRuns?.[0]?.style?.justification ?? 'left';
  const align = just === 'right' ? 'right' : just === 'center' ? 'center' : 'left';
  const rotation = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
  const box = data.shapeType === 'box' && data.boxBounds;
  const width = box ? ((data.boxBounds![2] - data.boxBounds![0]) * scale) / W : 0;
  // centre: where Photoshop drew the text; else from the type origin
  let x: number, y: number;
  const pointFromBaseline = !box && !!data.transform;
  if (!box && !data.transform && ink && ink.width > 0 && ink.height > 0) {
    x = (ink.left + ink.width / 2) / W;
    y = (ink.top + ink.height / 2) / H;
  } else if (box) {
    const bx = (data.boxBounds![0] + data.boxBounds![2]) / 2,
      by = (data.boxBounds![1] + data.boxBounds![3]) / 2;
    x = (m[4] + bx * m[0] + by * m[2]) / W;
    y = (m[5] + bx * m[1] + by * m[3]) / H;
  } else {
    x = m[4] / W;
    y = (m[5] - sizePx * 0.35) / H;
  }
  if (data.warp && data.warp.style && data.warp.style !== 'none') dropped.push('warped text (shown straight)');
  // every type layer carries a text path record; it's only on a path when its range is set (not −1 / −2)
  const range = (data.textPath as { data?: { textRange?: number[] } } | undefined)?.data?.textRange;
  if (data.textOnPath || (range && range[0] >= 0)) dropped.push('text on a path');
  const t = newTextLayer(x, y, {
    text: raw,
    font: f.font,
    weight: st.fauxBold ? Math.max(700, f.weight) : f.weight,
    italic: f.italic || !!st.fauxItalic,
    caps: st.fontCaps === 2,
    underline: !!st.underline,
    size: sizePx / H,
    lineHeight: st.autoLeading === false && st.leading ? st.leading / (st.fontSize || 1) : 1.2,
    tracking: st.tracking ?? 0,
    align,
    rotation,
    width,
    color: hexOf(st.fillColor, '#000000'),
  });
  t.shadow = { ...t.shadow, on: false };
  if (pointFromBaseline) {
    // the type's origin is the first line's baseline (at its left / centre / right): back to the block centre
    const lay = layoutText(t, { x: 0, y: 0, w: W, h: H });
    const ox = align === 'left' ? -lay.w / 2 : align === 'right' ? lay.w / 2 : 0;
    const oy = -lay.h / 2 + lay.lineH * 0.5 + lay.px * 0.35;
    const a = (rotation * Math.PI) / 180,
      cos = Math.cos(a),
      sin = Math.sin(a);
    t.x = (m[4] - (ox * cos - oy * sin)) / W;
    t.y = (m[5] - (ox * sin + oy * cos)) / H;
  }
  if (ink && ink.width > 0 && ink.height > 0) alignToInk(t, ink, W, H, sizePx);
  // the effects Vibegraph text has: stroke, drop shadow, outer glow
  if (effects && !effects.disabled) {
    const size = sizePx || 1;
    const sk = effects.stroke?.find((e) => e.enabled !== false);
    if (sk) t.stroke = { on: true, color: hexOf(sk.color, '#000000'), width: unit(sk.size, 2) / size };
    const ds = effects.dropShadow?.find((e) => e.enabled !== false);
    if (ds)
      t.shadow = {
        on: true,
        color: hexOf(ds.color, '#000000'),
        opacity: pct(ds.opacity, 0.75),
        blur: unit(ds.size, 5) / size,
        angle: ds.angle ?? 120,
        distance: unit(ds.distance, 5) / size,
      };
    const og = effects.outerGlow;
    if (og && og.enabled !== false)
      t.glow = {
        on: true,
        color: hexOf(og.color, '#ffff99'),
        opacity: pct(og.opacity, 0.75),
        size: unit(og.size, 10) / size,
      };
    const others = (
      ['innerShadow', 'innerGlow', 'bevel', 'satin', 'solidFill', 'gradientOverlay', 'patternOverlay'] as const
    ).filter((k) => {
      const v = effects[k] as unknown;
      return Array.isArray(v)
        ? v.some((e) => e.enabled !== false)
        : !!v && (v as { enabled?: boolean }).enabled !== false;
    });
    if (others.length) dropped.push('text effects other than stroke, shadow and glow');
  }
  return t;
}
