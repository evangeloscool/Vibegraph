/**
 * Local adjustments: the tonal sliders of a mask. Each belongs to a mask (`objectId`) and stores
 * that mask's coverage in `ai.maskUrl`, kept current by selection/masks.ts. The linear, radial
 * and brush kinds render the mask tools, and adjustments saved by older versions.
 *
 * Geometry is stored normalised to the photo (0–1 of the content area), so a mask drawn on the
 * 960 px preview renders identically on a 6000 px export. Brush strokes are vectors (points +
 * size) for the same reason.
 *
 * Rendering: after the global colour pass, each visible mask's sliders are applied to a copy of
 * the result, which is blended back through the mask. Local sliders therefore act on top of the
 * global grade, like Lightroom's masks.
 */
import { MB, PictureCache, pictureBytes } from '../util/pictureCache';
import { applyPixelAdjustments } from '../render/canvasEngine';
import { defaultAdjustments, defaultCurves, studio, type Adjustments } from '../studio.svelte';

type LocalMaskKind = 'linear' | 'radial' | 'brush' | 'ai';
export type AiMaskSource = 'subject' | 'sky' | 'background' | 'object';

/** The sliders a mask can carry (all 0 = no change). */
export const LOCAL_SLIDERS = [
  { key: 'exposure', label: 'Exposure', min: -100, max: 100 },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100 },
  { key: 'highlights', label: 'Highlights', min: -100, max: 100 },
  { key: 'shadows', label: 'Shadows', min: -100, max: 100 },
  { key: 'whites', label: 'Whites', min: -100, max: 100 },
  { key: 'blacks', label: 'Blacks', min: -100, max: 100 },
  { key: 'warmth', label: 'Temp', min: -100, max: 100 },
  { key: 'tint', label: 'Tint', min: -100, max: 100 },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
  { key: 'clarity', label: 'Clarity', min: -100, max: 100 },
  { key: 'dehaze', label: 'Dehaze', min: -100, max: 100 },
  { key: 'sharpen', label: 'Sharpness', min: 0, max: 100 },
] as const;
export type LocalSliderKey = (typeof LOCAL_SLIDERS)[number]['key'];
export type LocalAdj = Record<LocalSliderKey, number>;

export interface BrushStroke {
  erase: boolean;
  /** Radius as a fraction of the photo's shorter side. */
  size: number;
  /** 0–100: how soft the edge is. */
  feather: number;
  /** 0–100: how much each pass adds. */
  flow: number;
  /** x,y pairs, normalised. */
  points: number[];
  /** Pen pressure per point (0–1), and what it changes. */
  pressure?: number[];
  pressureUse?: 'both' | 'size' | 'opacity';
}

export interface LocalAdjustment {
  id: string;
  name: string;
  /** The mask (SceneObject) these sliders belong to. */
  objectId?: string;
  kind: LocalMaskKind;
  visible: boolean;
  invert: boolean;
  /** 0–100: overall strength of this mask's sliders. */
  amount: number;
  /** Linear: full effect at (x0,y0), fading to none at (x1,y1). */
  linear?: { x0: number; y0: number; x1: number; y1: number };
  /** Radial: ellipse centre and radii (normalised to width / height), feather 0–100. */
  radial?: { cx: number; cy: number; rx: number; ry: number; feather: number };
  /** AI / brush refinement strokes (brush masks: the whole mask; AI masks: added on top). */
  strokes?: BrushStroke[];
  /** AI masks: a content-space alpha PNG from the selection model, plus edge softness 0–100. */
  ai?: {
    source: AiMaskSource;
    maskUrl: string;
    feather: number;
    /** Fingerprint of the mask it was taken from. */ from?: string;
  };
  adj: LocalAdj;
}

const KIND_LABEL: Record<LocalMaskKind, string> = {
  linear: 'Linear gradient',
  radial: 'Radial gradient',
  brush: 'Brush',
  ai: 'AI mask',
};

export function zeroLocalAdj(): LocalAdj {
  return Object.fromEntries(LOCAL_SLIDERS.map((s) => [s.key, 0])) as LocalAdj;
}

export function newLocalAdjustment(kind: LocalMaskKind, index: number): LocalAdjustment {
  return {
    id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    name: `${KIND_LABEL[kind]} ${index}`,
    kind,
    visible: true,
    invert: false,
    amount: 100,
    // Sensible starting shapes: a sky gradient from the top; a centred subject ellipse
    linear: kind === 'linear' ? { x0: 0.5, y0: 0, x1: 0.5, y1: 0.45 } : undefined,
    radial: kind === 'radial' ? { cx: 0.5, cy: 0.5, rx: 0.28, ry: 0.32, feather: 60 } : undefined,
    strokes: kind === 'brush' || kind === 'ai' ? [] : undefined,
    adj: zeroLocalAdj(),
  };
}

export function cloneLocalAdjustments(list: LocalAdjustment[] | undefined): LocalAdjustment[] {
  return list ? JSON.parse(JSON.stringify(list)) : [];
}

function isLocalActive(la: LocalAdjustment): boolean {
  return la.visible && la.amount > 0 && LOCAL_SLIDERS.some((s) => la.adj[s.key] !== 0) && hasShape(la);
}

function hasShape(la: LocalAdjustment): boolean {
  if (la.kind === 'brush') return !!la.strokes?.some((s) => !s.erase && s.points.length >= 2);
  if (la.kind === 'ai') return !!la.ai?.maskUrl;
  return la.kind === 'linear' ? !!la.linear : !!la.radial;
}

// ---------------------------------------------------------------------------
// Mask rendering
// ---------------------------------------------------------------------------

const maskCache = new Map<string, HTMLCanvasElement>();

/** Decoded AI mask images. Decoding is async: the first frame renders without, then redraws. */
const aiImages = new PictureCache<HTMLImageElement | HTMLCanvasElement>(128 * MB, pictureBytes);
const aiLoading = new Set<string>();
function keepAiImage(url: string, picture: HTMLImageElement | HTMLCanvasElement) {
  aiImages.release(studio.localAdjustments.map((a) => a.ai?.maskUrl));
  aiImages.set(url, picture);
}
/** Coverage that is already drawn: no decoding, so the adjustment never blinks off. */
export function primeAiMask(url: string, canvas: HTMLCanvasElement) {
  keepAiImage(url, canvas);
}
/** Can this mask be drawn now? Starts loading its picture if not. */
export function localMaskReady(la: LocalAdjustment): boolean {
  return la.kind !== 'ai' || !la.ai?.maskUrl || Boolean(aiImage(la.ai.maskUrl));
}
function aiImage(url: string): HTMLImageElement | HTMLCanvasElement | null {
  const hit = aiImages.get(url);
  if (hit) return hit;
  if (!aiLoading.has(url)) {
    aiLoading.add(url);
    const img = new Image();
    img.onload = () => {
      aiLoading.delete(url);
      keepAiImage(url, img);
      studio.localMaskLoads += 1;
    };
    img.onerror = () => aiLoading.delete(url);
    img.src = url;
  }
  return null;
}

/** A white-on-transparent dab with a soft edge, reused for every point of a stroke. */
function dabSprite(radiusPx: number, feather: number, flow: number): HTMLCanvasElement {
  const r = Math.max(1, Math.ceil(radiusPx));
  const c = document.createElement('canvas');
  c.width = c.height = r * 2;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(r, r, 0, r, r, r);
  const a = Math.max(0.02, flow / 100);
  const hard = Math.max(0, Math.min(0.98, 1 - feather / 100));
  g.addColorStop(0, `rgba(255,255,255,${a})`);
  g.addColorStop(hard, `rgba(255,255,255,${a})`);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, r * 2, r * 2);
  return c;
}

function drawStroke(ctx: CanvasRenderingContext2D, s: BrushStroke, w: number, h: number) {
  const radius = Math.max(0.5, s.size * Math.min(w, h));
  const sprite = dabSprite(radius, s.feather, s.flow);
  const half = sprite.width / 2;
  const step = Math.max(0.75, radius * 0.25);
  ctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
  if (s.pressure?.length) {
    // Pen: size and/or flow follow the pressure along the stroke
    const use = s.pressureUse ?? 'both';
    const pk = (i: number) => s.pressure![Math.min(s.pressure!.length - 1, i)] ?? 0.5;
    const dab = (x: number, y: number, p: number) => {
      const k = use === 'opacity' ? 1 : 0.2 + 0.8 * p;
      ctx.globalAlpha = use === 'size' ? 1 : Math.max(0.05, p);
      ctx.drawImage(sprite, x - half * k, y - half * k, half * 2 * k, half * 2 * k);
    };
    dab(s.points[0] * w, s.points[1] * h, pk(0));
    for (let i = 2; i + 1 < s.points.length; i += 2) {
      const ax = s.points[i - 2] * w,
        ay = s.points[i - 1] * h;
      const bx = s.points[i] * w,
        by = s.points[i + 1] * h;
      const pa = pk(i / 2 - 1),
        pb = pk(i / 2);
      const n = Math.max(
        1,
        Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(0.75, step * (0.2 + 0.8 * Math.min(pa, pb)))),
      );
      for (let k = 1; k <= n; k++) dab(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n, pa + ((pb - pa) * k) / n);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    return;
  }
  let px = s.points[0] * w;
  let py = s.points[1] * h;
  ctx.drawImage(sprite, px - half, py - half);
  for (let i = 2; i + 1 < s.points.length; i += 2) {
    const nx = s.points[i] * w;
    const ny = s.points[i + 1] * h;
    const d = Math.hypot(nx - px, ny - py);
    if (d < step) continue;
    const n = Math.floor(d / step);
    for (let k = 1; k <= n; k++) {
      const t = (k * step) / d;
      ctx.drawImage(sprite, px + (nx - px) * t - half, py + (ny - py) * t - half);
    }
    const t = (n * step) / d;
    px += (nx - px) * t;
    py += (ny - py) * t;
  }
  ctx.globalCompositeOperation = 'source-over';
}

/** The mask's coverage as an alpha canvas of the given size (white = full effect). */
export function renderMask(la: LocalAdjustment, w: number, h: number): HTMLCanvasElement {
  const aiImg = la.kind === 'ai' && la.ai ? aiImage(la.ai.maskUrl) : null;
  const aiKey = la.ai ? `${la.ai.maskUrl.length}:${la.ai.maskUrl.slice(-40)}:${la.ai.feather}:${aiImg ? 1 : 0}` : '';
  const key = `${la.id}|${w}x${h}|${la.invert}|${aiKey}|${JSON.stringify(la.linear ?? la.radial ?? null)}|${JSON.stringify(la.strokes ?? null)}`;
  const hit = maskCache.get(key);
  if (hit) return hit;

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  if (la.kind === 'linear' && la.linear) {
    const { x0, y0, x1, y1 } = la.linear;
    const g = ctx.createLinearGradient(x0 * w, y0 * h, x1 * w, y1 * h);
    g.addColorStop(0, '#fff');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  } else if (la.kind === 'radial' && la.radial) {
    const { cx, cy, rx, ry, feather } = la.radial;
    ctx.save();
    ctx.translate(cx * w, cy * h);
    ctx.scale(Math.max(1e-3, rx * w), Math.max(1e-3, ry * h));
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, '#fff');
    g.addColorStop(Math.max(0, Math.min(0.99, 1 - feather / 100)), '#fff');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (la.kind === 'brush' && la.strokes) {
    for (const s of la.strokes) if (s.points.length >= 2) drawStroke(ctx, s, w, h);
  } else if (la.kind === 'ai' && la.ai) {
    if (aiImg) {
      // Soften the model's hard edge: feather 0–100 → up to ~1.5% of the shorter side
      const blur = (la.ai.feather / 100) * Math.min(w, h) * 0.015;
      if (blur > 0.3) ctx.filter = `blur(${blur.toFixed(2)}px)`;
      ctx.drawImage(aiImg, 0, 0, w, h);
      ctx.filter = 'none';
    }
    for (const s of la.strokes ?? []) if (s.points.length >= 2) drawStroke(ctx, s, w, h);
  }

  if (la.invert) {
    const inv = document.createElement('canvas');
    inv.width = w;
    inv.height = h;
    const ix = inv.getContext('2d')!;
    ix.fillStyle = '#fff';
    ix.fillRect(0, 0, w, h);
    ix.globalCompositeOperation = 'destination-out';
    ix.drawImage(c, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(inv, 0, 0);
  }

  // Masks of the same id at another size or shape are stale now
  for (const k of maskCache.keys()) if (k.startsWith(`${la.id}|${w}x${h}|`)) maskCache.delete(k);
  maskCache.set(key, c);
  // A full-size export draws these at the photo's own size: keep few of those
  let bytes = 0;
  for (const [k, kept] of [...maskCache].reverse())
    if ((bytes += pictureBytes(kept)) > 128 * MB && k !== key) maskCache.delete(k);
  return c;
}

function toAdjustments(adj: LocalAdj): Adjustments {
  return { ...defaultAdjustments(), ...adj };
}

/**
 * Applies every visible mask to the region of `ctx` that holds the photo (in canvas pixels).
 * Call after the global colour pass and before vignette / grain / text.
 */
export function applyLocalAdjustments(
  ctx: CanvasRenderingContext2D,
  list: LocalAdjustment[],
  region: { x: number; y: number; w: number; h: number },
) {
  const active = list.filter(isLocalActive);
  if (active.length === 0) return;
  const rx = Math.round(region.x);
  const ry = Math.round(region.y);
  const w = Math.max(1, Math.round(region.w));
  const h = Math.max(1, Math.round(region.h));
  const flatCurves = defaultCurves();
  // Only what is on the canvas has to be worked out
  const x0 = Math.max(0, rx),
    y0 = Math.max(0, ry);
  const cw = Math.min(ctx.canvas.width, rx + w) - x0,
    ch = Math.min(ctx.canvas.height, ry + h) - y0;
  if (cw <= 0 || ch <= 0) return;

  const tmp = document.createElement('canvas');
  tmp.width = cw;
  tmp.height = ch;
  const tctx = tmp.getContext('2d', { willReadFrequently: true })!;

  for (const la of active) {
    tctx.globalCompositeOperation = 'copy';
    tctx.drawImage(ctx.canvas, x0, y0, cw, ch, 0, 0, cw, ch);
    tctx.globalCompositeOperation = 'source-over';
    applyPixelAdjustments(tctx, toAdjustments(la.adj), flatCurves, undefined, undefined, undefined, undefined, w);
    tctx.globalCompositeOperation = 'destination-in';
    tctx.drawImage(renderMask(la, w, h), rx - x0, ry - y0);
    tctx.globalCompositeOperation = 'source-over';
    ctx.save();
    ctx.globalAlpha = Math.min(1, la.amount / 100);
    ctx.drawImage(tmp, x0, y0);
    ctx.restore();
  }
}
