/**
 * Layer styles (Photoshop's "fx"): drop shadow, outer glow, stroke, bevel & emboss, inner shadow,
 * inner glow, satin, and colour / gradient / pattern overlays, on any layer or group.
 *
 * Everything is built from the layer's alpha (its silhouette): shifted, grown or shrunk, blurred
 * and coloured, then drawn behind the layer (shadow, glow) or on it, clipped to its shape (the
 * rest). Sizes are in photo pixels and scaled to the size being rendered, so the preview and a
 * full-size export look the same.
 */
import { blendCustom, isCustomBlend, type CustomBlend } from './customBlend';
import { renderFill, type PatternId } from './layerStack';
import { getPattern } from './patternLibrary.svelte';
import { alphaBox, paintGradient, type GradKind, type GradSpec, type GradStop } from './styleGradient';

/** An effect's blend: the canvas's own modes, or one of Photoshop's that Vibegraph mixes per pixel. */
type Blend = GlobalCompositeOperation | CustomBlend;

interface ShadowFx {
  on: boolean;
  color: string;
  opacity: number;
  angle: number;
  distance: number;
  size: number;
  spread: number;
  blend: Blend;
}
interface GlowFx {
  on: boolean;
  color: string;
  opacity: number;
  size: number;
  spread: number;
  blend: Blend;
}
interface InnerGlowFx {
  on: boolean;
  color: string;
  opacity: number;
  size: number;
  choke: number;
  source: 'edge' | 'center';
  blend: Blend;
}
interface StrokeFx {
  on: boolean;
  color: string;
  opacity: number;
  size: number;
  position: 'outside' | 'inside' | 'center';
  /** Fill the stroke with a gradient instead of the colour. */
  gradient?: GradSpec;
  blend?: Blend;
}
interface BevelFx {
  on: boolean;
  style: 'inner' | 'emboss' | 'outer';
  depth: number; // 0–300 %
  size: number;
  soften: number;
  angle: number;
  altitude: number;
  direction: 'up' | 'down';
  highlight: string;
  highlightOpacity: number;
  shadow: string;
  shadowOpacity: number;
  /** Default screen / multiply. */
  highlightBlend?: Blend;
  shadowBlend?: Blend;
}
interface SatinFx {
  on: boolean;
  color: string;
  opacity: number;
  angle: number;
  distance: number;
  size: number;
  invert: boolean;
  blend: Blend;
}
interface ColorOverlayFx {
  on: boolean;
  color: string;
  opacity: number;
  blend: Blend;
}
interface GradientOverlayFx {
  on: boolean;
  color: string;
  color2: string;
  opacity: number;
  angle: number;
  kind: GradKind;
  blend: Blend;
  /** More than two colours, or see-through parts (from Photoshop): used instead of color / color2. */
  stops?: GradStop[];
  scale?: number;
  align?: boolean;
  offsetX?: number;
  offsetY?: number;
}
interface PatternOverlayFx {
  on: boolean;
  pattern: PatternId;
  color: string;
  color2: string;
  scale: number;
  opacity: number;
  blend: Blend;
  /** A picture tile from the pattern library (Photoshop pattern or the user's image) instead of a drawn pattern. */
  imageId?: string;
  imageName?: string;
  /** Tile size, % of its own pixels (Photoshop's Scale). */
  tileScale?: number;
  /** Tile rotation, degrees (Photoshop's pattern Angle). */
  tileAngle?: number;
  /** Where the tiling starts, photo pixels from the photo's top-left corner. */
  phaseX?: number;
  phaseY?: number;
}

export interface LayerStyle {
  /** Opacity of the layer's own pixels only (effects stay at full strength). */
  fillOpacity?: number;
  /** Photoshop's "Blend Interior Effects as Group": fill opacity also fades the overlays, satin and inner glow. */
  interiorAsGroup?: boolean;
  dropShadow?: ShadowFx;
  outerGlow?: GlowFx;
  stroke?: StrokeFx;
  bevel?: BevelFx;
  innerShadow?: ShadowFx;
  innerGlow?: InnerGlowFx;
  satin?: SatinFx;
  colorOverlay?: ColorOverlayFx;
  gradientOverlay?: GradientOverlayFx;
  patternOverlay?: PatternOverlayFx;
  /** Extra copies of an effect, drawn under the main one, top first (Photoshop's "+" effects). */
  more?: ExtraFx;
}
interface ExtraFx {
  stroke?: StrokeFx[];
  dropShadow?: ShadowFx[];
  innerShadow?: ShadowFx[];
  colorOverlay?: ColorOverlayFx[];
  gradientOverlay?: GradientOverlayFx[];
}

export type FxKey = Exclude<keyof LayerStyle, 'fillOpacity' | 'interiorAsGroup' | 'more'>;

export const FX_DEFAULTS: { [K in FxKey]: NonNullable<LayerStyle[K]> } = {
  dropShadow: {
    on: true,
    color: '#000000',
    opacity: 60,
    angle: 120,
    distance: 12,
    size: 18,
    spread: 0,
    blend: 'multiply',
  },
  outerGlow: { on: true, color: '#fff3a0', opacity: 75, size: 24, spread: 0, blend: 'screen' },
  stroke: { on: true, color: '#ffffff', opacity: 100, size: 6, position: 'outside' },
  bevel: {
    on: true,
    style: 'inner',
    depth: 100,
    size: 12,
    soften: 2,
    angle: 120,
    altitude: 30,
    direction: 'up',
    highlight: '#ffffff',
    highlightOpacity: 75,
    shadow: '#000000',
    shadowOpacity: 60,
  },
  innerShadow: {
    on: true,
    color: '#000000',
    opacity: 60,
    angle: 120,
    distance: 8,
    size: 12,
    spread: 0,
    blend: 'multiply',
  },
  innerGlow: { on: true, color: '#fff3a0', opacity: 75, size: 16, choke: 0, source: 'edge', blend: 'screen' },
  satin: {
    on: true,
    color: '#000000',
    opacity: 45,
    angle: 20,
    distance: 14,
    size: 18,
    invert: true,
    blend: 'multiply',
  },
  colorOverlay: { on: true, color: '#e11d48', opacity: 100, blend: 'source-over' },
  gradientOverlay: {
    on: true,
    color: '#000000',
    color2: '#ffffff',
    opacity: 100,
    angle: 90,
    kind: 'linear',
    blend: 'source-over',
    scale: 100,
  },
  patternOverlay: {
    on: true,
    pattern: 'diagonal',
    color: '#000000',
    color2: '#ffffff',
    scale: 0.03,
    opacity: 50,
    blend: 'multiply',
    tileScale: 100,
    tileAngle: 0,
  },
};

export const FX_LABEL: Record<FxKey, string> = {
  dropShadow: 'Drop shadow',
  outerGlow: 'Outer glow',
  stroke: 'Stroke',
  bevel: 'Bevel & emboss',
  innerShadow: 'Inner shadow',
  innerGlow: 'Inner glow',
  satin: 'Satin',
  colorOverlay: 'Colour overlay',
  gradientOverlay: 'Gradient overlay',
  patternOverlay: 'Pattern overlay',
};

/** Effects in the order the editor lists them (Photoshop's). */
export const FX_ORDER: FxKey[] = [
  'bevel',
  'stroke',
  'innerShadow',
  'innerGlow',
  'satin',
  'colorOverlay',
  'gradientOverlay',
  'patternOverlay',
  'outerGlow',
  'dropShadow',
];

export function hasStyle(st: LayerStyle | undefined): st is LayerStyle {
  if (!st) return false;
  if ((st.fillOpacity ?? 100) < 100) return true;
  return (
    FX_ORDER.some((k) => st[k]?.on) ||
    Object.values(st.more ?? {}).some((l) => (l as { on: boolean }[] | undefined)?.some((f) => f.on))
  );
}

export function cloneStyle(st: LayerStyle | undefined): LayerStyle | undefined {
  return st ? JSON.parse(JSON.stringify(st)) : undefined;
}

/** Ready-made looks for the style editor. */
export const STYLE_PRESETS: { name: string; style: LayerStyle }[] = [
  { name: 'Soft shadow', style: { dropShadow: { ...FX_DEFAULTS.dropShadow, opacity: 45, distance: 10, size: 28 } } },
  {
    name: 'Sticker',
    style: {
      stroke: { ...FX_DEFAULTS.stroke, size: 10 },
      dropShadow: { ...FX_DEFAULTS.dropShadow, opacity: 40, distance: 6, size: 10 },
    },
  },
  {
    name: 'Neon',
    style: {
      colorOverlay: { ...FX_DEFAULTS.colorOverlay, color: '#f0abfc' },
      outerGlow: { ...FX_DEFAULTS.outerGlow, color: '#e879f9', size: 30, spread: 10, opacity: 90 },
      innerGlow: { ...FX_DEFAULTS.innerGlow, color: '#ffffff', size: 8 },
    },
  },
  { name: 'Embossed', style: { bevel: { ...FX_DEFAULTS.bevel, style: 'emboss', size: 10, depth: 140 } } },
  {
    name: 'Chrome',
    style: {
      gradientOverlay: { ...FX_DEFAULTS.gradientOverlay, color: '#4b5563', color2: '#f9fafb', angle: 100 },
      bevel: { ...FX_DEFAULTS.bevel, size: 8, depth: 200 },
      satin: { ...FX_DEFAULTS.satin, opacity: 35 },
    },
  },
  {
    name: 'Cut-in',
    style: { innerShadow: { ...FX_DEFAULTS.innerShadow, opacity: 75, distance: 6, size: 10 }, fillOpacity: 85 },
  },
];

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** A gradient overlay as a gradient (two colours unless it has its own stops). */
function overlaySpec(g: GradientOverlayFx): GradSpec {
  return {
    stops: g.stops?.length
      ? g.stops
      : [
          { pos: 0, color: g.color, alpha: 1 },
          { pos: 1, color: g.color2, alpha: 1 },
        ],
    kind: g.kind,
    angle: g.angle,
    scale: g.scale,
    align: g.align,
    offsetX: g.offsetX,
    offsetY: g.offsetY,
  };
}

const pool: HTMLCanvasElement[] = [];
function buf(i: number, w: number, h: number): CanvasRenderingContext2D {
  let c = pool[i];
  if (!c) c = pool[i] = document.createElement('canvas');
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  const x = c.getContext('2d', { willReadFrequently: i === 9 })!;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.globalAlpha = 1;
  x.globalCompositeOperation = 'source-over';
  x.filter = 'none';
  x.clearRect(0, 0, w, h);
  return x;
}

/** Paints `src`'s alpha in one colour. */
function tint(x: CanvasRenderingContext2D, src: CanvasImageSource, color: string, dx = 0, dy = 0) {
  x.drawImage(src, dx, dy);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = color;
  x.fillRect(0, 0, x.canvas.width, x.canvas.height);
  x.globalCompositeOperation = 'source-over';
}

/** Grows a silhouette by r px (union of copies around a circle, plus inner rings for thin shapes). */
function dilate(x: CanvasRenderingContext2D, src: HTMLCanvasElement, r: number) {
  x.drawImage(src, 0, 0);
  if (r < 0.5) return;
  for (const f of r > 3 ? [1, 0.66, 0.33] : [1]) {
    const rr = r * f;
    const n = Math.max(8, Math.min(72, Math.ceil((2 * Math.PI * rr) / 1.5)));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      x.drawImage(src, Math.cos(a) * rr, Math.sin(a) * rr);
    }
  }
}

/** The outside of a silhouette (opaque where it is clear). */
function invert(x: CanvasRenderingContext2D, src: HTMLCanvasElement, dx = 0, dy = 0) {
  x.fillStyle = '#fff';
  x.fillRect(0, 0, x.canvas.width, x.canvas.height);
  x.globalCompositeOperation = 'destination-out';
  x.drawImage(src, dx, dy);
  x.globalCompositeOperation = 'source-over';
}

/** Shrinks a silhouette by r px. Uses slots s and s+1. */
function erode(x: CanvasRenderingContext2D, sil: HTMLCanvasElement, r: number, s: number) {
  const W = sil.width,
    H = sil.height;
  if (r < 0.5) return x.drawImage(sil, 0, 0);
  const inv = buf(s, W, H);
  invert(inv, sil);
  const grown = buf(s + 1, W, H);
  dilate(grown, inv.canvas, r);
  x.drawImage(sil, 0, 0);
  x.globalCompositeOperation = 'destination-out';
  x.drawImage(grown.canvas, 0, 0);
  x.globalCompositeOperation = 'source-over';
}

function blurred(x: CanvasRenderingContext2D, src: CanvasImageSource, px: number, dx = 0, dy = 0) {
  x.filter = px >= 0.3 ? `blur(${px.toFixed(2)}px)` : 'none';
  x.drawImage(src, dx, dy);
  x.filter = 'none';
}

/** Light direction: Photoshop angle (where the light comes from) → shadow offset. */
const offset = (angle: number, dist: number): [number, number] => {
  const a = (angle * Math.PI) / 180;
  return [-Math.cos(a) * dist, Math.sin(a) * dist];
};

/**
 * Draws `content` with its style onto `target`. `k` = render pixels per photo pixel.
 * The caller sets the layer's opacity / blend mode on target: the layer and the effects on it use
 * that blend mode; shadows and glows behind it use their own.
 */
export function drawStyled(
  target: CanvasRenderingContext2D,
  content: HTMLCanvasElement,
  st: LayerStyle,
  k: number,
  origin: { x: number; y: number; w?: number; h?: number } = { x: 0, y: 0 },
) {
  const W = content.width;
  const H = content.height;
  const s = (v: number) => Math.max(0, v * k);

  // the silhouette (white, alpha = coverage)
  const silX = buf(0, W, H);
  tint(silX, content, '#fff');
  const sil = silX.canvas;
  const out = buf(1, W, H);

  const behind = (fx: ShadowFx | GlowFx, isShadow: boolean) => {
    const spreadPx = s(fx.size) * (fx.spread / 100);
    const grown = buf(2, W, H);
    dilate(grown, sil, spreadPx);
    const col = buf(3, W, H);
    tint(col, grown.canvas, fx.color);
    const [dx, dy] = isShadow ? offset((fx as ShadowFx).angle, s((fx as ShadowFx).distance)) : [0, 0];
    // straight onto what is below, with the effect's own blend mode (multiply, screen…)
    if (isCustomBlend(fx.blend)) {
      const soft = buf(14, W, H);
      blurred(soft, col.canvas, s(fx.size) * (1 - fx.spread / 100) * 0.5, dx, dy);
      paint(target, soft.canvas, fx.blend, baseAlpha * (fx.opacity / 100));
      return;
    }
    target.save();
    target.globalAlpha = baseAlpha * (fx.opacity / 100);
    target.globalCompositeOperation = fx.blend;
    blurred(target, col.canvas, s(fx.size) * (1 - fx.spread / 100) * 0.5, dx, dy);
    target.restore();
  };
  const baseAlpha = target.globalAlpha;
  // extra copies of an effect (Photoshop allows several strokes, shadows, overlays) sit under the main one
  const all = <T extends { on: boolean }>(main: T | undefined, extra: T[] | undefined): T[] =>
    [...[...(extra ?? [])].reverse(), ...(main ? [main] : [])].filter((f) => f.on);
  for (const d of all(st.dropShadow, st.more?.dropShadow)) behind(d, true);
  if (st.outerGlow?.on) behind(st.outerGlow, false);

  // the layer's own pixels (as a group with the interior effects: at full strength, faded below)
  const fill = (st.fillOpacity ?? 100) / 100;
  const asGroup = !!st.interiorAsGroup && fill < 1;
  out.save();
  out.globalAlpha = asGroup ? 1 : fill;
  out.drawImage(content, 0, 0);
  out.restore();

  const fillFull = fill >= 1 || asGroup;
  // where a gradient spreads: the layer's own shape, or the whole photo
  let shapeBox: { x: number; y: number; w: number; h: number } | null | undefined;
  const photoBox = { x: origin.x, y: origin.y, w: origin.w ?? W, h: origin.h ?? H };
  const areaFor = (align: boolean | undefined) =>
    align ? ((shapeBox === undefined ? (shapeBox = alphaBox(sil)) : shapeBox) ?? photoBox) : photoBox;
  /** Draws `c` onto out, clipped to the shape. */
  const inside = (c: HTMLCanvasElement, opacity: number, blend: Blend) => {
    const clip = buf(4, W, H);
    clip.drawImage(c, 0, 0);
    clip.globalCompositeOperation = 'destination-in';
    clip.drawImage(sil, 0, 0);
    // Normal keeps to the layer's own pixels' edges; with fill opacity lowered there may be no pixels
    // left to sit on, and Photoshop still shows overlays there, so paint onto the shape itself
    paint(out, clip.canvas, blend, opacity / 100, fillFull);
  };

  if (st.patternOverlay?.on) {
    const p = st.patternOverlay;
    if (p.imageId) {
      // a picture tile, repeated from the photo's corner (a missing tile draws nothing until it loads)
      const tile = getPattern(p.imageId);
      if (tile) {
        const fill = buf(5, W, H);
        fill.clearRect(0, 0, W, H);
        const pat = fill.createPattern(tile.canvas, 'repeat');
        if (pat) {
          const t = k * Math.max(0.01, (p.tileScale ?? 100) / 100);
          const r = (-(p.tileAngle ?? 0) * Math.PI) / 180; // anticlockwise, as Photoshop
          const c = Math.cos(r) * t,
            sn = Math.sin(r) * t;
          pat.setTransform(
            new DOMMatrix([c, sn, -sn, c, origin.x + (p.phaseX ?? 0) * k, origin.y + (p.phaseY ?? 0) * k]),
          );
          fill.imageSmoothingQuality = 'high';
          fill.fillStyle = pat;
          fill.fillRect(0, 0, W, H);
          inside(fill.canvas, p.opacity, p.blend);
        }
      }
    } else
      inside(
        renderFill({ type: 'pattern', color: p.color, color2: p.color2, pattern: p.pattern, scale: p.scale }, W, H),
        p.opacity,
        p.blend,
      );
  }
  for (const g of all(st.gradientOverlay, st.more?.gradientOverlay)) {
    const fill = buf(5, W, H);
    paintGradient(fill, W, H, overlaySpec(g), areaFor(g.align));
    inside(fill.canvas, g.opacity, g.blend);
  }
  for (const c of all(st.colorOverlay, st.more?.colorOverlay)) {
    const fill = buf(5, W, H);
    fill.fillStyle = c.color;
    fill.fillRect(0, 0, W, H);
    inside(fill.canvas, c.opacity, c.blend);
  }
  if (st.satin?.on) {
    const t = st.satin;
    const [dx, dy] = offset(t.angle, s(t.distance));
    const a = buf(5, W, H);
    a.drawImage(sil, dx, dy);
    a.globalCompositeOperation = 'xor';
    a.drawImage(sil, -dx, -dy);
    a.globalCompositeOperation = 'source-over';
    const soft = buf(6, W, H);
    if (t.invert) {
      invert(soft, a.canvas);
    } else soft.drawImage(a.canvas, 0, 0);
    const col = buf(7, W, H);
    tint(col, soft.canvas, t.color);
    const bl = buf(8, W, H);
    blurred(bl, col.canvas, s(t.size) * 0.5);
    inside(bl.canvas, t.opacity, t.blend);
  }
  if (st.innerGlow?.on) {
    const g = st.innerGlow;
    const src = buf(5, W, H);
    if (g.source === 'edge') {
      const inv = buf(6, W, H);
      invert(inv, sil);
      dilate(src, inv.canvas, s(g.size) * (g.choke / 100));
    } else {
      erode(src, sil, s(g.size) * (1 - g.choke / 100), 6);
    }
    const col = buf(8, W, H);
    tint(col, src.canvas, g.color);
    const bl = buf(5, W, H);
    blurred(bl, col.canvas, s(g.size) * (1 - g.choke / 100) * 0.5);
    inside(bl.canvas, g.opacity, g.blend);
  }
  if (asGroup) {
    out.save();
    out.globalCompositeOperation = 'destination-in';
    out.globalAlpha = fill;
    out.fillRect(0, 0, W, H);
    out.restore();
  }
  for (const t of all(st.innerShadow, st.more?.innerShadow)) {
    const [dx, dy] = offset(t.angle, s(t.distance));
    const inv = buf(5, W, H);
    invert(inv, sil, dx, dy);
    const grown = buf(6, W, H);
    dilate(grown, inv.canvas, s(t.size) * (t.spread / 100));
    const col = buf(7, W, H);
    tint(col, grown.canvas, t.color);
    const bl = buf(8, W, H);
    blurred(bl, col.canvas, s(t.size) * (1 - t.spread / 100) * 0.5);
    inside(bl.canvas, t.opacity, t.blend);
  }
  if (st.bevel?.on) bevel(out, sil, st.bevel, s);
  for (const t of all(st.stroke, st.more?.stroke)) {
    const size = s(t.size);
    const outer = buf(5, W, H);
    const inner = buf(7, W, H);
    if (t.position === 'outside') {
      dilate(outer, sil, size);
      inner.drawImage(sil, 0, 0);
    } else if (t.position === 'inside') {
      outer.drawImage(sil, 0, 0);
      erode(inner, sil, size, 2);
    } else {
      dilate(outer, sil, size / 2);
      erode(inner, sil, size / 2, 2);
    }
    outer.globalCompositeOperation = 'destination-out';
    outer.drawImage(inner.canvas, 0, 0);
    const col = buf(6, W, H);
    if (t.gradient) {
      // the ring filled with the gradient
      paintGradient(col, W, H, t.gradient, areaFor(t.gradient.align));
      col.globalCompositeOperation = 'destination-in';
      col.drawImage(outer.canvas, 0, 0);
      col.globalCompositeOperation = 'source-over';
    } else tint(col, outer.canvas, t.color);
    paint(out, col.canvas, t.blend ?? 'source-over', t.opacity / 100);
  }

  target.drawImage(out.canvas, 0, 0);
}

/** Bevel & emboss: light a height map made from the blurred silhouette. */
/** `src` onto `ctx` with a blend (Photoshop-only modes are mixed per pixel). */
function paint(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement, blend: Blend, alpha = 1, atop = false) {
  if (isCustomBlend(blend)) {
    blendCustom(ctx, src, blend, alpha, { x: 0, y: 0, w: ctx.canvas.width, h: ctx.canvas.height });
    return;
  }
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = blend === 'source-over' && atop ? 'source-atop' : blend;
  ctx.drawImage(src, 0, 0);
  ctx.restore();
}

function bevel(out: CanvasRenderingContext2D, sil: HTMLCanvasElement, b: BevelFx, s: (v: number) => number) {
  const W = sil.width,
    H = sil.height;
  const size = Math.max(1, s(b.size));
  const hx = buf(9, W, H);
  blurred(hx, sil, size * 0.6);
  const hmap = hx.getImageData(0, 0, W, H).data;
  const silA = buf(2, W, H);
  silA.drawImage(sil, 0, 0);
  const sa = silA.getImageData(0, 0, W, H).data;
  const hi = hx.createImageData(W, H);
  const sh = hx.createImageData(W, H);
  const az = (b.angle * Math.PI) / 180;
  const alt = (b.altitude * Math.PI) / 180;
  const lx = Math.cos(az) * Math.cos(alt);
  const ly = -Math.sin(az) * Math.cos(alt);
  const lz = Math.sin(alt);
  // the slope follows Depth, not Size: a wide bevel shades as strongly as a narrow one, as in Photoshop
  // (1.5 fitted against Photoshop's renders of a 41 px bevel, a 41 px emboss and a 100 px bevel)
  const depth = (b.depth / 100) * (b.direction === 'down' ? -1 : 1) * 1.5 * 255;
  const hiA = b.highlightOpacity / 100;
  const shA = b.shadowOpacity / 100;
  const emboss = b.style === 'emboss';
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = (y * W + x) * 4;
      const inShape = sa[i + 3] > 0;
      const h0 = hmap[i + 3];
      const outerOnly = b.style === 'outer';
      if (!inShape && !((emboss || outerOnly) && h0 > 0)) continue;
      if (inShape && outerOnly && sa[i + 3] >= 255) continue;
      if (inShape && h0 >= 255 && !emboss && !outerOnly) continue;
      const gx = (hmap[i + 7] - hmap[i - 1]) / 510;
      const gy = (hmap[i + W * 4 + 3] - hmap[i - W * 4 + 3]) / 510;
      const nx = ((-gx * depth) / 255) * size;
      const ny = ((-gy * depth) / 255) * size;
      const len = Math.hypot(nx, ny, 1);
      const shade = (nx * lx + ny * ly + lz) / len - lz;
      // inner bevel: only inside the shape; emboss: both sides of the edge
      const cover = outerOnly ? 1 - sa[i + 3] / 255 : inShape ? sa[i + 3] / 255 : emboss ? 1 : 0;
      if (shade > 0) hi.data[i + 3] = Math.min(255, shade * 2.2 * 255 * hiA * cover);
      else sh.data[i + 3] = Math.min(255, -shade * 2.2 * 255 * shA * cover);
    }
  }
  const put = (img: ImageData, color: string, blend: Blend, slot: number) => {
    const c = buf(slot, W, H);
    c.putImageData(img, 0, 0);
    c.globalCompositeOperation = 'source-in';
    c.fillStyle = color;
    c.fillRect(0, 0, W, H);
    const soft = buf(slot + 1, W, H);
    blurred(soft, c.canvas, s(b.soften));
    paint(out, soft.canvas, blend);
  };
  put(hi, b.highlight, b.highlightBlend ?? 'screen', 5);
  put(sh, b.shadow, b.shadowBlend ?? 'multiply', 7);
}
