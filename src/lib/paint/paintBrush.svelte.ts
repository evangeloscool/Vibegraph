/**
 * Painting brush (B / E): Brush, Pencil, Eraser and Smudge on pixel layers.
 *
 * Paint goes into the selected pixel layer at full photo resolution. A layer that can't take paint
 * directly (a fill, shape, group, adjustment, smart object or a moved / warped layer), or no layer,
 * gets a new "Paint" layer above it. Each stroke builds up in its own buffer at the brush's Flow, and the
 * buffer goes onto the layer at the brush's Opacity (like Photoshop: a stroke never goes past its opacity).
 * A selection on the photo limits the paint. While painting, the layer's live canvas replaces its picture
 * in the normal render (studio.livePaint), so blend modes, masks and the layers above show as they will.
 */
import { loadImage, makeCanvas } from '../util/canvas';
import { studio, type StudioLayer } from '../studio.svelte';
import { selectionMaskUrl } from '../selection/classicSelect';

type PaintMode = 'brush' | 'pencil' | 'eraser' | 'smudge';
type PaintTip = 'round' | 'chalk' | 'spray' | 'flat';

export const paint = $state({
  mode: 'brush' as PaintMode,
  tip: 'round' as PaintTip,
  /** Diameter in photo pixels. */
  size: 40,
  /** 0–100: how sharp the edge is. */
  hardness: 70,
  /** 0–100: most a stroke covers. */
  opacity: 100,
  /** 0–100: how much each dab adds. */
  flow: 100,
  /** Gap between dabs, % of the diameter. */
  spacing: 12,
  /** 0–100: steadies the line (it trails the pointer). */
  smoothing: 15,
  /** Flat tip angle, degrees. */
  angle: 35,
  /** Smudge strength 0–100. */
  strength: 55,
  /** Pen pressure changes the size / the opacity. */
  pressureSize: true,
  pressureOpacity: false,
  busy: false,
});

export const PAINT_MODES: [PaintMode, string, string][] = [
  ['brush', 'Brush', 'Soft painting brush (B)'],
  ['pencil', 'Pencil', 'Hard-edged, no soft edge'],
  ['eraser', 'Eraser', 'Erase the layer to transparency (E)'],
  ['smudge', 'Smudge', 'Push and blend colours'],
];
export const PAINT_TIPS: [PaintTip, string][] = [
  ['round', 'Round'],
  ['chalk', 'Chalk'],
  ['spray', 'Spray'],
  ['flat', 'Flat'],
];

const PIXEL_KINDS = new Set<StudioLayer['kind']>(['ai-edit', 'inpaint', 'cutout', 'backdrop']);

function moved(l: StudioLayer): boolean {
  const t = l.transform;
  if (!t) return false;
  return (
    !!t.mesh ||
    !!t.puppet ||
    Math.abs(t.x) > 1e-4 ||
    Math.abs(t.y) > 1e-4 ||
    Math.abs(t.scaleX - 1) > 1e-4 ||
    Math.abs(t.scaleY - 1) > 1e-4 ||
    Math.abs(t.rotation) > 0.05 ||
    t.flipH ||
    t.flipV ||
    Math.abs(t.skewX ?? 0) > 0.05 ||
    Math.abs(t.skewY ?? 0) > 0.05 ||
    Math.abs(t.tiltX ?? 0) > 0.05 ||
    Math.abs(t.tiltY ?? 0) > 0.05
  );
}

/** Whether paint can go straight into this layer. */
export function paintable(l: StudioLayer | null | undefined): l is StudioLayer {
  return !!l && PIXEL_KINDS.has(l.kind) && !l.smart && !l.smartFilters?.length && !l.tone && !moved(l) && !!l.imageUrl;
}

const ctx2d = (c: HTMLCanvasElement) => c.getContext('2d')!;

// ---------------------------------------------------------------------------
// the brush tip: drawn once per stroke at full size, stamped (scaled) for every dab
// ---------------------------------------------------------------------------

function makeTip(d: number, color: string): HTMLCanvasElement {
  const D = Math.max(2, Math.ceil(d));
  const c = makeCanvas(D, D);
  const x = ctx2d(c);
  const r = D / 2;
  const hard = paint.mode === 'pencil' ? 1 : paint.hardness / 100;
  const solid = (a = 1) => `rgba(${hexA(color)},${a})`;
  if (paint.tip === 'spray' && paint.mode !== 'pencil') {
    // scattered droplets
    const n = Math.round(Math.max(12, D * 0.9));
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    x.fillStyle = solid();
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2,
        rr = Math.sqrt(rnd()) * r * 0.95;
      const s = Math.max(0.6, D * 0.018 * (0.5 + rnd()));
      x.globalAlpha = 0.5 + rnd() * 0.5;
      x.beginPath();
      x.arc(r + Math.cos(a) * rr, r + Math.sin(a) * rr, s, 0, Math.PI * 2);
      x.fill();
    }
    return c;
  }
  x.save();
  if (paint.tip === 'flat' && paint.mode !== 'pencil') {
    x.translate(r, r);
    x.rotate((paint.angle * Math.PI) / 180);
    x.scale(1, 0.28);
    x.translate(-r, -r);
  }
  if (hard >= 0.999) {
    x.fillStyle = solid();
  } else {
    const g = x.createRadialGradient(r, r, 0, r, r, r);
    // smooth falloff from the hard core to the edge
    const k = Math.max(0, Math.min(0.98, hard));
    g.addColorStop(0, solid(1));
    g.addColorStop(k, solid(1));
    for (let i = 1; i <= 4; i++) {
      const t = i / 4;
      g.addColorStop(k + (1 - k) * t, solid(Math.pow(1 - t, 1.6) * (1 - t * 0.0)));
    }
    x.fillStyle = g;
  }
  x.beginPath();
  x.arc(r, r, r, 0, Math.PI * 2);
  x.fill();
  x.restore();
  return c;
}

/** Chalk: a paper grain fixed to the photo, so going over a spot doesn't fill the gaps in. */
let grainCache: HTMLCanvasElement | null = null;
function grain(): HTMLCanvasElement {
  if (grainCache) return grainCache;
  const N = 256;
  const c = makeCanvas(N, N);
  const x = ctx2d(c);
  const id = x.createImageData(N, N);
  // smooth value noise at two scales, thresholded softly
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const grid = (g: number) => Array.from({ length: (g + 1) * (g + 1) }, rnd);
  const g1 = 32,
    g2 = 96;
  const a1 = grid(g1),
    a2 = grid(g2);
  const sample = (a: number[], g: number, u: number, v: number) => {
    const X = u * g,
      Y = v * g,
      i = Math.floor(X) % g,
      j = Math.floor(Y) % g,
      fx = X - Math.floor(X),
      fy = Y - Math.floor(Y);
    const at = (p: number, q: number) => a[(q % g) * (g + 1) + (p % g)];
    return (
      (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy
    );
  };
  for (let y = 0; y < N; y++)
    for (let xx = 0; xx < N; xx++) {
      const n = 0.55 * sample(a1, g1, xx / N, y / N) + 0.45 * sample(a2, g2, xx / N, y / N);
      const a = Math.max(0, Math.min(1, (n - 0.38) * 4));
      const k = (y * N + xx) * 4;
      id.data[k] = id.data[k + 1] = id.data[k + 2] = 255;
      id.data[k + 3] = Math.round(a * 255);
    }
  x.putImageData(id, 0, 0);
  grainCache = c;
  return c;
}
function hexA(hex: string) {
  const h = hex.replace('#', '');
  const v =
    h.length === 3
      ? h
          .split('')
          .map((c) => c + c)
          .join('')
      : h.padEnd(6, '0');
  return `${parseInt(v.slice(0, 2), 16)},${parseInt(v.slice(2, 4), 16)},${parseInt(v.slice(4, 6), 16)}`;
}

// ---------------------------------------------------------------------------
// state of the layer being painted
// ---------------------------------------------------------------------------

interface Surface {
  layerId: string;
  url: string; // the layer picture this canvas holds
  canvas: HTMLCanvasElement; // the layer, live
}
let surface: Surface | null = null;

interface Stroke {
  layerId: string;
  base: HTMLCanvasElement | null; // layer before the stroke (brush / eraser)
  buf: HTMLCanvasElement | null; // the stroke's own coverage
  sel: HTMLCanvasElement | null; // selection limit
  tip: HTMLCanvasElement;
  tipD: number;
  finger: HTMLCanvasElement | null; // smudge: the colour being carried
  seen: HTMLCanvasElement | null; // smudge: everything visible at the start (it samples all layers)
  last: [number, number]; // photo px
  smooth: [number, number];
  lastP: number;
  carry: number; // distance left over to the next dab
  dirty: [number, number, number, number] | null; // since the last screen update
  touched: [number, number, number, number] | null; // whole stroke
  created: boolean;
}
let stroke: Stroke | null = null;
let pending: Promise<void> | null = null; // strokes' saves, one after another
let frame = 0;
/** Where the last stroke ended (Shift+click draws a straight line from it). */
let lastEnd: { layerId: string; at: [number, number] } | null = null;

const grow = (
  r: [number, number, number, number] | null,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): [number, number, number, number] =>
  r ? [Math.min(r[0], x0), Math.min(r[1], y0), Math.max(r[2], x1), Math.max(r[3], y1)] : [x0, y0, x1, y1];

async function surfaceFor(l: StudioLayer, W: number, H: number): Promise<HTMLCanvasElement> {
  if (
    surface &&
    surface.layerId === l.id &&
    surface.url === l.imageUrl &&
    surface.canvas.width === W &&
    surface.canvas.height === H
  )
    return surface.canvas;
  const c = makeCanvas(W, H);
  if (l.imageUrl) ctx2d(c).drawImage(await loadImage(l.imageUrl, 'Could not read the layer'), 0, 0, W, H);
  surface = { layerId: l.id, url: l.imageUrl, canvas: c };
  return c;
}

let paintCount = 0;
/** The layer this stroke paints into (null: nothing to paint on, the user was told why). */
async function targetLayer(W: number, H: number): Promise<{ layer: StudioLayer; created: boolean } | null> {
  const cur = studio.activeLayer;
  if (paintable(cur) && cur.visible !== false) return { layer: cur, created: false };
  if (paint.mode === 'eraser') {
    studio.showToast(
      cur
        ? `${cur.name} can't be erased directly: pick a pixel layer, or use a mask`
        : 'Pick a layer to erase (the photo itself stays: add a layer mask to hide parts)',
      'info',
      2800,
    );
    return null;
  }
  const group = cur?.kind === 'group' ? cur.id : (cur?.groupId ?? null);
  const imageUrl = makeCanvas(W, H).toDataURL('image/png');
  const name = paint.mode === 'smudge' ? 'Smudge' : `Paint ${++paintCount}`;
  const created = studio.addLayer({
    name,
    kind: 'ai-edit',
    paintedByHand: true,
    imageUrl,
    maskDataUrl: null,
    maskEnabled: false,
    visible: true,
    opacity: 100,
    blendMode: 'source-over',
    groupId: group,
  });
  studio.selectedLayerIds = [created.id];
  return { layer: created, created: true };
}

async function selectionCanvas(W: number, H: number): Promise<HTMLCanvasElement | null> {
  const obj = studio.selectedObject;
  if (!obj?.maskDataUrl) return null;
  const url = selectionMaskUrl(obj);
  if (!url) return null;
  const c = makeCanvas(W, H);
  ctx2d(c).drawImage(await loadImage(url, 'Could not read the layer'), 0, 0, W, H);
  return c;
}

// ---------------------------------------------------------------------------
// dabs
// ---------------------------------------------------------------------------

function diameterAt(p: number) {
  return Math.max(1, paint.size * (paint.pressureSize ? 0.15 + 0.85 * p : 1));
}

function dab(s: Stroke, x: number, y: number, p: number) {
  const d = diameterAt(p);
  const r = d / 2;
  const x0 = Math.floor(x - r - 1),
    y0 = Math.floor(y - r - 1),
    x1 = Math.ceil(x + r + 1),
    y1 = Math.ceil(y + r + 1);
  if (paint.mode === 'smudge') {
    smudgeDab(s, x, y, d);
  } else {
    const b = ctx2d(s.buf!);
    b.save();
    b.globalAlpha = (paint.flow / 100) * (paint.pressureOpacity ? Math.max(0.05, p) : 1);
    let cx = x,
      cy = y;
    if (paint.mode === 'pencil') {
      cx = Math.round(x - r) + r;
      cy = Math.round(y - r) + r;
      b.imageSmoothingEnabled = false;
    }
    if (paint.tip === 'spray') {
      // turn the grain with every dab so it doesn't repeat
      b.translate(cx, cy);
      b.rotate(Math.random() * Math.PI * 2);
      b.drawImage(s.tip, -r, -r, d, d);
    } else b.drawImage(s.tip, cx - r, cy - r, d, d);
    b.restore();
  }
  s.dirty = grow(s.dirty, x0, y0, x1, y1);
  s.touched = grow(s.touched, x0, y0, x1, y1);
}

function smudgeDab(s: Stroke, x: number, y: number, d: number) {
  const layer = surface!.canvas;
  const D = s.tipD;
  const f = s.finger!;
  const fx = ctx2d(f);
  const L = ctx2d(layer);
  // the carried colour, shaped by the tip, laid down here
  const tmp = makeCanvas(D, D);
  const t = ctx2d(tmp);
  t.drawImage(f, 0, 0);
  t.globalCompositeOperation = 'destination-in';
  t.drawImage(s.tip, 0, 0);
  L.save();
  L.globalAlpha = paint.strength / 100;
  if (s.sel) {
    // keep inside the selection
    t.globalCompositeOperation = 'destination-in';
    t.drawImage(s.sel, x - d / 2, y - d / 2, d, d, 0, 0, D, D);
  }
  L.drawImage(tmp, 0, 0, D, D, x - d / 2, y - d / 2, d, d);
  L.restore();
  // pick up some of what's here: what you see, with this stroke's smudging on top
  const here = makeCanvas(D, D);
  const hx = ctx2d(here);
  if (s.seen) hx.drawImage(s.seen, x - d / 2, y - d / 2, d, d, 0, 0, D, D);
  hx.drawImage(layer, x - d / 2, y - d / 2, d, d, 0, 0, D, D);
  fx.save();
  fx.globalAlpha = 1 - (paint.strength / 100) * 0.92;
  fx.globalCompositeOperation = 'source-over';
  fx.drawImage(here, 0, 0);
  fx.restore();
}

function lineTo(s: Stroke, x: number, y: number, p: number) {
  const [lx, ly] = s.last;
  const dist = Math.hypot(x - lx, y - ly);
  const step = Math.max(0.5, diameterAt(p) * Math.max(0.01, paint.spacing / 100));
  let t = step - s.carry;
  while (t <= dist) {
    const k = t / Math.max(1e-6, dist);
    const pp = s.lastP + (p - s.lastP) * k;
    dab(s, lx + (x - lx) * k, ly + (y - ly) * k, pp);
    t += step;
  }
  s.carry = dist - (t - step);
  s.last = [x, y];
  s.lastP = p;
}

/** Redraws the dirty part of the live layer: before-stroke + stroke × opacity, inside the selection. */
function compose(s: Stroke) {
  const r = s.dirty;
  if (!r || !surface) return;
  s.dirty = null;
  if (paint.mode === 'smudge') return;
  const W = surface.canvas.width,
    H = surface.canvas.height;
  const x0 = Math.max(0, r[0]),
    y0 = Math.max(0, r[1]),
    x1 = Math.min(W, r[2]),
    y1 = Math.min(H, r[3]);
  const w = x1 - x0,
    h = y1 - y0;
  if (w <= 0 || h <= 0) return;
  if (s.sel) {
    const b = ctx2d(s.buf!);
    b.save();
    b.globalCompositeOperation = 'destination-in';
    b.beginPath();
    b.rect(x0, y0, w, h);
    b.clip();
    b.drawImage(s.sel, 0, 0);
    b.restore();
  }
  let src: HTMLCanvasElement = s.buf!;
  let sx = x0,
    sy = y0;
  if (paint.tip === 'chalk' && paint.mode !== 'pencil') {
    const t = makeCanvas(w, h);
    const tx = ctx2d(t);
    tx.drawImage(s.buf!, x0, y0, w, h, 0, 0, w, h);
    tx.globalCompositeOperation = 'destination-in';
    tx.translate(-x0, -y0);
    tx.fillStyle = tx.createPattern(grain(), 'repeat')!;
    tx.fillRect(x0, y0, w, h);
    src = t;
    sx = 0;
    sy = 0;
  }
  const L = ctx2d(surface.canvas);
  L.save();
  L.clearRect(x0, y0, w, h);
  L.drawImage(s.base!, x0, y0, w, h, x0, y0, w, h);
  L.globalAlpha = paint.opacity / 100;
  L.globalCompositeOperation = paint.mode === 'eraser' ? 'destination-out' : 'source-over';
  L.drawImage(src, sx, sy, w, h, x0, y0, w, h);
  L.restore();
}

function show() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    if (!stroke || !surface) return;
    compose(stroke);
    studio.livePaint = { layerId: surface.layerId, canvas: surface.canvas, url: surface.url };
    studio.livePaintVersion++;
  });
}

// ---------------------------------------------------------------------------
// public: start / continue / end
// ---------------------------------------------------------------------------

/** u, v: photo 0–1. pressure 0–1. line: Shift (straight line from the last stroke's end). */
export async function startPaintStroke(u: number, v: number, pressure: number, line = false) {
  if (paint.busy) return;
  paint.busy = true;
  try {
    const { width: W, height: H } = studio.imageDimensions;
    if (!W || !H) return;
    const t = await targetLayer(W, H);
    if (!t) return;
    const canvas = await surfaceFor(t.layer, W, H);
    const tipD = Math.max(2, Math.ceil(paint.size));
    const tip = makeTip(tipD, paint.mode === 'eraser' ? '#000000' : studio.fgColor);
    const x = u * W,
      y = v * H;
    const smudge = paint.mode === 'smudge';
    let base: HTMLCanvasElement | null = null,
      buf: HTMLCanvasElement | null = null,
      finger: HTMLCanvasElement | null = null,
      seen: HTMLCanvasElement | null = null;
    if (smudge) {
      seen = studio.renderPixelLayer?.(Math.max(W, H)) ?? null;
      if (seen && (seen.width !== W || seen.height !== H)) {
        const fit = makeCanvas(W, H);
        ctx2d(fit).drawImage(seen, 0, 0, W, H);
        seen = fit;
      }
      finger = makeCanvas(tipD, tipD);
      const fx = ctx2d(finger);
      if (seen) fx.drawImage(seen, x - paint.size / 2, y - paint.size / 2, paint.size, paint.size, 0, 0, tipD, tipD);
      fx.drawImage(canvas, x - paint.size / 2, y - paint.size / 2, paint.size, paint.size, 0, 0, tipD, tipD);
    } else {
      base = makeCanvas(W, H);
      ctx2d(base).drawImage(canvas, 0, 0);
      buf = makeCanvas(W, H);
    }
    const from = line && lastEnd?.layerId === t.layer.id ? lastEnd.at : null;
    stroke = {
      layerId: t.layer.id,
      base,
      buf,
      sel: await selectionCanvas(W, H),
      tip,
      tipD,
      finger,
      seen,
      last: from ?? [x, y],
      smooth: [x, y],
      lastP: pressure,
      carry: 0,
      dirty: null,
      touched: null,
      created: t.created,
    };
    if (from) lineTo(stroke, x, y, pressure);
    else dab(stroke, x, y, pressure);
    show();
  } finally {
    paint.busy = false;
  }
}

export function continuePaintStroke(u: number, v: number, pressure: number) {
  const s = stroke;
  if (!s || !surface) return;
  const W = surface.canvas.width,
    H = surface.canvas.height;
  const k = 1 - Math.min(0.9, (paint.smoothing / 100) * 0.9);
  s.smooth = [s.smooth[0] + (u * W - s.smooth[0]) * k, s.smooth[1] + (v * H - s.smooth[1]) * k];
  lineTo(s, s.smooth[0], s.smooth[1], pressure);
  show();
}

export function endPaintStroke(u?: number, v?: number) {
  const s = stroke;
  if (!s || !surface) return;
  // catch up with the pointer (smoothing trails it)
  if (u !== undefined && v !== undefined) lineTo(s, u * surface.canvas.width, v * surface.canvas.height, s.lastP);
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  compose(s);
  stroke = null;
  lastEnd = { layerId: s.layerId, at: s.last };
  const surf = surface;
  studio.livePaint = { layerId: surf.layerId, canvas: surf.canvas, url: surf.url };
  studio.livePaintVersion++;
  // saving runs in the background (toBlob copies the picture now), so the next stroke can start at once
  const blob = new Promise<Blob | null>((r) => surf.canvas.toBlob(r, 'image/png'));
  const mode = paint.mode;
  const mine = (pending ?? Promise.resolve()).then(() => commit(s, surf, blob, mode)).catch(() => {});
  pending = mine;
  void mine.finally(() => {
    if (pending === mine) pending = null;
  });
  return mine;
}

async function commit(s: Stroke, surf: Surface, blobP: Promise<Blob | null>, mode: PaintMode) {
  const blob = await blobP;
  if (!blob) return;
  const url = await new Promise<string>((r, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(fr.error);
    fr.onabort = () => reject(new Error('Paint save cancelled'));
    fr.onload = () => r(fr.result as string);
    fr.readAsDataURL(blob);
  });
  const l = studio.layers.find((x) => x.id === s.layerId);
  if (!l) return;
  const W = surf.canvas.width,
    H = surf.canvas.height;
  let bounds = l.bounds;
  if (s.touched && paint.mode !== 'eraser') {
    const t = s.touched;
    const nb = {
      x: Math.max(0, t[0]) / W,
      y: Math.max(0, t[1]) / H,
      w: (Math.min(W, t[2]) - Math.max(0, t[0])) / W,
      h: (Math.min(H, t[3]) - Math.max(0, t[1])) / H,
    };
    if (s.created && paint.mode !== 'smudge') bounds = nb;
    else if (bounds) {
      const x0 = Math.min(bounds.x, nb.x),
        y0 = Math.min(bounds.y, nb.y);
      bounds = {
        x: x0,
        y: y0,
        w: Math.max(bounds.x + bounds.w, nb.x + nb.w) - x0,
        h: Math.max(bounds.y + bounds.h, nb.y + nb.h) - y0,
      };
    }
  }
  surf.url = url;
  // the live canvas stays on screen until this picture is the layer's (no flicker while it loads)
  studio.livePaint = { layerId: surf.layerId, canvas: surf.canvas, url };
  studio.livePaintVersion++;
  studio.updateLayer(s.layerId, { imageUrl: url, ...(bounds ? { bounds } : {}) });
  const label = mode === 'eraser' ? 'Eraser' : mode === 'smudge' ? 'Smudge' : mode === 'pencil' ? 'Pencil' : 'Brush';
  studio.pushSnapshot(label);
}

/** Forget the live canvas (tool change, document change). */
export function dropPaintSurface() {
  surface = null;
  stroke = null;
  lastEnd = null;
  studio.livePaint = null;
}
