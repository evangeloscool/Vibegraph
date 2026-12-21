/**
 * Heal & Clone (Lightroom-style spot removal), non-destructive.
 *
 * A spot is a brush path (one point for a click) with a radius, plus an offset to the source
 * area it copies from. Geometry is normalised to the photo (content 0–1), so spots render the
 * same on the 960 px preview and on a 6000 px export. Spots apply in order, to the photo itself,
 * before layers and grading.
 *
 *  - Clone copies the source pixels, blended in through a soft edge.
 *  - Heal copies the source's *texture* and takes the brightness and colour from around the
 *    spot: result = source + (surroundings of dest − surroundings of source), where both
 *    "surroundings" are smooth fills computed from a ring around the spot (a normalised blur,
 *    which approximates the membrane fill used by healing brushes).
 */
import { makeCanvas } from '../util/canvas';

export type RetouchMode =
  'heal' | 'clone' | 'redeye' | 'dodge' | 'burn' | 'sponge' | 'smudge' | 'blur' | 'sharpen' | 'erase';

/** Brushes change the pixels under the stroke directly (no source, no spot marker). */
const BRUSH_MODES: RetouchMode[] = ['dodge', 'burn', 'sponge', 'smudge', 'blur', 'sharpen', 'erase'];
export const isBrushMode = (m: RetouchMode) => BRUSH_MODES.includes(m);
/** Modes that copy from a source area (and show the dashed source circle). */
export const hasSource = (m: RetouchMode) => m === 'heal' || m === 'clone';

export const MODE_LABEL: Record<RetouchMode, string> = {
  heal: 'Heal',
  clone: 'Clone',
  redeye: 'Red eye',
  dodge: 'Dodge',
  burn: 'Burn',
  sponge: 'Sponge',
  smudge: 'Smudge',
  blur: 'Blur brush',
  sharpen: 'Sharpen brush',
  erase: 'Eraser',
};

export interface RetouchSpot {
  id: string;
  mode: RetouchMode;
  /** x,y pairs, normalised to the photo. */
  points: number[];
  /** Radius as a fraction of the photo's shorter side. */
  radius: number;
  /** 0–100 edge softness. */
  feather: number;
  /** 0–100. */
  opacity: number;
  /** Source offset (normalised x / y). */
  dx: number;
  dy: number;
  /** Pen pressure per point (0–1), and what it changes. */
  pressure?: number[];
  pressureUse?: 'both' | 'size' | 'opacity';
  /** Dodge / burn: the tones it works on. */
  range?: 'shadows' | 'midtones' | 'highlights';
  /** Sponge: add or remove colour. */
  sponge?: 'saturate' | 'desaturate';
}

export function cloneSpots(list: RetouchSpot[] | undefined): RetouchSpot[] {
  return list
    ? list.map((s) => ({ ...s, points: [...s.points], ...(s.pressure ? { pressure: [...s.pressure] } : {}) }))
    : [];
}

interface Px {
  x: number;
  y: number;
}

function pathPx(s: RetouchSpot, rx: number, ry: number, w: number, h: number): Px[] {
  const out: Px[] = [];
  for (let i = 0; i + 1 < s.points.length; i += 2) out.push({ x: rx + s.points[i] * w, y: ry + s.points[i + 1] * h });
  return out;
}

/** Pen pressure turned into per-point size and opacity factors (null = not used). */
interface Press {
  size: number[] | null;
  alpha: number[] | null;
}

function pressOf(s: RetouchSpot): Press | undefined {
  const p = s.pressure;
  if (!p || !p.length) return undefined;
  const use = s.pressureUse ?? 'both';
  return {
    size: use === 'opacity' ? null : p.map((v) => 0.2 + 0.8 * v),
    alpha: use === 'size' ? null : p.map((v) => Math.max(0.05, v)),
  };
}

/** Calls `dab` at even steps along the path, with the pressure factors at that spot. */
function walk(
  pts: Px[],
  r: number,
  spacing: number,
  pr: Press | undefined,
  dab: (x: number, y: number, ks: number, ka: number) => void,
) {
  const ks = (i: number) => pr?.size?.[i] ?? 1;
  const ka = (i: number) => pr?.alpha?.[i] ?? 1;
  dab(pts[0].x, pts[0].y, ks(0), ka(0));
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const step = Math.max(0.75, r * spacing * Math.min(ks(i - 1), ks(i)));
    const n = Math.max(1, Math.ceil(d / step));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      dab(
        a.x + (b.x - a.x) * t,
        a.y + (b.y - a.y) * t,
        ks(i - 1) + (ks(i) - ks(i - 1)) * t,
        ka(i - 1) + (ka(i) - ka(i - 1)) * t,
      );
    }
  }
}

const spriteCache = new Map<string, HTMLCanvasElement>();
/** A round brush tip: white fading to clear, or with `grey` set, grey fading to black (opaque). */
function tip(R: number, feather: number, grey?: number): HTMLCanvasElement {
  const key = `${R}|${feather}|${grey ?? 'a'}`;
  let sprite = spriteCache.get(key);
  if (sprite) return sprite;
  if (spriteCache.size > 64) spriteCache.clear();
  sprite = document.createElement('canvas');
  sprite.width = sprite.height = R * 2;
  const sx = sprite.getContext('2d')!;
  const g = sx.createRadialGradient(R, R, 0, R, R, R);
  const hard = Math.max(0, Math.min(0.99, 1 - feather / 100));
  const v = Math.round((grey ?? 1) * 255);
  const on = grey === undefined ? '#fff' : `rgb(${v},${v},${v})`;
  const off = grey === undefined ? 'rgba(255,255,255,0)' : '#000';
  if (grey !== undefined) {
    sx.fillStyle = '#000';
    sx.fillRect(0, 0, R * 2, R * 2);
  }
  g.addColorStop(0, on);
  g.addColorStop(hard, on);
  g.addColorStop(1, feather > 0 ? off : on);
  sx.fillStyle = g;
  sx.beginPath();
  sx.arc(R, R, R, 0, Math.PI * 2);
  sx.fill();
  spriteCache.set(key, sprite);
  return sprite;
}

/**
 * Paints the stroke (dabs along the path) into ctx at an offset, as alpha. feather 0 = hard edge.
 * With pen opacity the dabs are max-blended (a light stroke stays light where dabs overlap).
 */
function strokeMask(
  ctx: CanvasRenderingContext2D,
  pts: Px[],
  r: number,
  feather: number,
  ox: number,
  oy: number,
  pr?: Press,
) {
  const R = Math.max(1, Math.ceil(r));
  if (!pr?.alpha) {
    const sprite = tip(R, feather);
    walk(pts, r, 0.2, pr, (x, y, ks) => {
      const rr = R * ks;
      ctx.drawImage(sprite, x - ox - rr, y - oy - rr, rr * 2, rr * 2);
    });
    return;
  }
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.save();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'lighten';
  walk(pts, r, 0.2, pr, (x, y, ks, ka) => {
    const rr = R * ks;
    const level = Math.max(1, Math.round(ka * 16)) / 16;
    ctx.drawImage(tip(R, feather, level), x - ox - rr, y - oy - rr, rr * 2, rr * 2);
  });
  ctx.restore();
  // grey → alpha
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i + 3] = d[i];
    d[i] = d[i + 1] = d[i + 2] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

/** The smooth fill of `patch` from its ring (outside `hole`), via a premultiplied blur. */
function ringFill(patch: HTMLCanvasElement, hole: HTMLCanvasElement, blur: number): Uint8ClampedArray {
  const w = patch.width;
  const h = patch.height;
  const ring = makeCanvas(w, h);
  const rx = ring.getContext('2d')!;
  rx.drawImage(patch, 0, 0);
  rx.globalCompositeOperation = 'destination-out';
  rx.drawImage(hole, 0, 0);
  const out = makeCanvas(w, h);
  const ox = out.getContext('2d', { willReadFrequently: true })!;
  // A blur wide enough that the ring reaches the middle of the hole
  ox.filter = `blur(${blur.toFixed(1)}px)`;
  ox.drawImage(ring, 0, 0);
  ox.filter = 'none';
  // getImageData un-premultiplies: rgb = blur(rgb·ring) / blur(ring), the normalised blur
  return ox.getImageData(0, 0, w, h).data;
}

/** A copy of part of the canvas (for the eraser, which paints the photo back). */
interface Snapshot {
  c: HTMLCanvasElement;
  x: number;
  y: number;
}

function spotBox(s: RetouchSpot, region: Rect, extra = 0) {
  const W = region.w;
  const H = region.h;
  const r = Math.max(1, s.radius * Math.min(W, H));
  const pts = pathPx(s, region.x, region.y, W, H);
  const pad = r + extra;
  let x0 = Math.min(...pts.map((p) => p.x)) - pad;
  let y0 = Math.min(...pts.map((p) => p.y)) - pad;
  let x1 = Math.max(...pts.map((p) => p.x)) + pad;
  let y1 = Math.max(...pts.map((p) => p.y)) + pad;
  x0 = Math.max(Math.floor(region.x), Math.floor(x0));
  y0 = Math.max(Math.floor(region.y), Math.floor(y0));
  x1 = Math.min(Math.ceil(region.x + W), Math.ceil(x1));
  y1 = Math.min(Math.ceil(region.y + H), Math.ceil(y1));
  return { r, pts, x0, y0, bw: x1 - x0, bh: y1 - y0 };
}

type Rect = { x: number; y: number; w: number; h: number };

/** Copies what the eraser may need to paint back (the area under every eraser stroke). */
function snapshotFor(ctx: CanvasRenderingContext2D, spots: RetouchSpot[], region: Rect): Snapshot | null {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const s of spots) {
    if (s.mode !== 'erase' || s.points.length < 2) continue;
    const b = spotBox(s, region, 2);
    x0 = Math.min(x0, b.x0);
    y0 = Math.min(y0, b.y0);
    x1 = Math.max(x1, b.x0 + b.bw);
    y1 = Math.max(y1, b.y0 + b.bh);
  }
  if (!(x1 > x0 && y1 > y0)) return null;
  const c = makeCanvas(x1 - x0, y1 - y0);
  c.getContext('2d')!.drawImage(ctx.canvas, x0, y0, x1 - x0, y1 - y0, 0, 0, x1 - x0, y1 - y0);
  return { c, x: x0, y: y0 };
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Dodge, burn, sponge, blur, sharpen, eraser, red eye: change the pixels under the mask. */
function applyBrush(ctx: CanvasRenderingContext2D, s: RetouchSpot, region: Rect, original: Snapshot | null) {
  const minSide = Math.min(region.w, region.h);
  const k = Math.min(1, s.opacity / 100);
  const rBase = Math.max(1, s.radius * minSide);
  const blurPx =
    s.mode === 'blur' ? Math.max(1, rBase * 0.3) : s.mode === 'sharpen' ? Math.max(0.7, minSide * 0.0015) : 0;
  const { r, pts, x0, y0, bw, bh } = spotBox(s, region, blurPx * 2 + 2);
  if (bw < 2 || bh < 2) return;
  const pr = pressOf(s);

  if (s.mode === 'smudge') return smudge(ctx, s, pts, r, x0, y0, bw, bh, k, pr);

  const maskC = makeCanvas(bw, bh);
  const mctx = maskC.getContext('2d', { willReadFrequently: true })!;
  strokeMask(mctx, pts, r, s.feather, x0, y0, pr);
  const m = mctx.getImageData(0, 0, bw, bh).data;
  const img = ctx.getImageData(x0, y0, bw, bh);
  const d = img.data;

  let other: Uint8ClampedArray | null = null;
  if (s.mode === 'blur' || s.mode === 'sharpen') {
    const b = makeCanvas(bw, bh);
    const bx = b.getContext('2d', { willReadFrequently: true })!;
    bx.filter = `blur(${blurPx.toFixed(2)}px)`;
    bx.drawImage(ctx.canvas, x0, y0, bw, bh, 0, 0, bw, bh);
    other = bx.getImageData(0, 0, bw, bh).data;
  } else if (s.mode === 'erase') {
    if (!original) return;
    const o = makeCanvas(bw, bh);
    const ox = o.getContext('2d', { willReadFrequently: true })!;
    ox.drawImage(original.c, original.x - x0, original.y - y0);
    other = ox.getImageData(0, 0, bw, bh).data;
  }

  const range = s.range ?? 'midtones';
  for (let i = 0; i < d.length; i += 4) {
    const a = m[i + 3] / 255;
    if (a <= 0) continue;
    const w = a * k;
    const R = d[i],
      G = d[i + 1],
      B = d[i + 2];
    switch (s.mode) {
      case 'dodge':
      case 'burn': {
        const L = (0.299 * R + 0.587 * G + 0.114 * B) / 255;
        const t =
          range === 'shadows' ? (1 - L) * (1 - L) : range === 'highlights' ? L * L : 1 - (2 * L - 1) * (2 * L - 1);
        const f = 0.45 * w * t;
        if (s.mode === 'dodge') {
          d[i] = R + (255 - R) * f;
          d[i + 1] = G + (255 - G) * f;
          d[i + 2] = B + (255 - B) * f;
        } else {
          d[i] = R * (1 - f);
          d[i + 1] = G * (1 - f);
          d[i + 2] = B * (1 - f);
        }
        break;
      }
      case 'sponge': {
        const Y = 0.299 * R + 0.587 * G + 0.114 * B;
        const f = s.sponge === 'desaturate' ? 1 - w : 1 + 0.9 * w;
        d[i] = Y + (R - Y) * f;
        d[i + 1] = Y + (G - Y) * f;
        d[i + 2] = Y + (B - Y) * f;
        break;
      }
      case 'blur':
      case 'erase': {
        if (!other || other[i + 3] === 0) break;
        d[i] = R + (other[i] - R) * w;
        d[i + 1] = G + (other[i + 1] - G) * w;
        d[i + 2] = B + (other[i + 2] - B) * w;
        break;
      }
      case 'sharpen': {
        if (!other || other[i + 3] === 0) break;
        const f = 1.6 * w;
        d[i] = R + (R - other[i]) * f;
        d[i + 1] = G + (G - other[i + 1]) * f;
        d[i + 2] = B + (B - other[i + 2]) * f;
        break;
      }
      case 'redeye': {
        // Only strongly red pixels (the pupil), not skin or lips around it
        const q = R / ((G + B) / 2 + 1);
        const red = smooth(1.5, 2.2, q) * smooth(45, 90, R);
        if (red <= 0) break;
        const f = w * red;
        const dark = 1 - 0.25 * f;
        d[i] = (R + ((G + B) / 2 - R) * f) * dark;
        d[i + 1] = G * dark;
        d[i + 2] = B * dark;
        break;
      }
    }
  }
  ctx.putImageData(img, x0, y0);
}

/** Smudge: drags the colour under the brush along the stroke, picking up new colour as it goes. */
function smudge(
  ctx: CanvasRenderingContext2D,
  s: RetouchSpot,
  pts: Px[],
  r: number,
  x0: number,
  y0: number,
  bw: number,
  bh: number,
  k: number,
  pr: Press | undefined,
) {
  const img = ctx.getImageData(x0, y0, bw, bh);
  const d = img.data;
  const f = Float32Array.from(d);
  const Rm = Math.ceil(r);
  const side = Rm * 2 + 1;
  const buf = new Float32Array(side * side * 3);
  const has = new Uint8Array(side * side);
  const hard = Math.max(0, Math.min(0.99, 1 - s.feather / 100));
  const fall = (t: number) => (t <= hard ? 1 : t >= 1 ? 0 : 1 - smooth(hard, 1, t));
  const pick = 1 - 0.92 * k; // how fast the brush takes up new colour
  walk(pts, r, 0.12, pr, (cx, cy, ks, ka) => {
    const rr = r * ks;
    const R = Math.ceil(rr);
    for (let dy = -R; dy <= R; dy++) {
      const py = Math.round(cy - y0 + dy);
      if (py < 0 || py >= bh) continue;
      for (let dx = -R; dx <= R; dx++) {
        const px = Math.round(cx - x0 + dx);
        if (px < 0 || px >= bw) continue;
        const dist = Math.hypot(dx, dy) / Math.max(0.5, rr);
        if (dist > 1) continue;
        const j = (dy + Rm) * side + (dx + Rm);
        const bi = j * 3;
        const idx = (py * bw + px) * 4;
        if (!has[j]) {
          has[j] = 1;
          buf[bi] = f[idx];
          buf[bi + 1] = f[idx + 1];
          buf[bi + 2] = f[idx + 2];
          continue;
        }
        const w = fall(dist) * ka;
        for (let c = 0; c < 3; c++) {
          const cur = f[idx + c];
          const next = cur + (buf[bi + c] - cur) * w * k;
          f[idx + c] = next;
          buf[bi + c] += (next - buf[bi + c]) * pick;
        }
      }
    }
  });
  for (let i = 0; i < d.length; i++) if ((i & 3) !== 3) d[i] = f[i];
  ctx.putImageData(img, x0, y0);
}

/**
 * Applies every spot to the photo area of ctx (region in canvas pixels).
 * `original` (optional) is the photo before any spot, for the eraser; it is copied when needed.
 */
export function applyRetouch(
  ctx: CanvasRenderingContext2D,
  spots: RetouchSpot[],
  region: Rect,
  original?: Snapshot | null,
) {
  if (!spots.length) return;
  const orig = original !== undefined ? original : snapshotFor(ctx, spots, region);
  const W = region.w;
  const H = region.h;
  const minSide = Math.min(W, H);
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;

  for (const s of spots) {
    if (s.points.length < 2 || s.opacity <= 0) continue;
    if (!hasSource(s.mode)) {
      applyBrush(ctx, s, region, orig);
      continue;
    }
    const r = Math.max(1, s.radius * minSide);
    const pts = pathPx(s, region.x, region.y, W, H);
    const pad = s.mode === 'heal' ? r * 0.9 : 2;
    let x0 = Math.min(...pts.map((p) => p.x)) - r - pad;
    let y0 = Math.min(...pts.map((p) => p.y)) - r - pad;
    let x1 = Math.max(...pts.map((p) => p.x)) + r + pad;
    let y1 = Math.max(...pts.map((p) => p.y)) + r + pad;
    x0 = Math.max(region.x, Math.floor(x0));
    y0 = Math.max(region.y, Math.floor(y0));
    x1 = Math.min(region.x + W, Math.ceil(x1));
    y1 = Math.min(region.y + H, Math.ceil(y1));
    const bw = x1 - x0;
    const bh = y1 - y0;
    if (bw < 2 || bh < 2) continue;

    // Source box: the same box shifted, kept inside the photo
    let sx0 = Math.round(x0 + s.dx * W);
    let sy0 = Math.round(y0 + s.dy * H);
    sx0 = Math.max(region.x, Math.min(region.x + W - bw, sx0));
    sy0 = Math.max(region.y, Math.min(region.y + H - bh, sy0));
    if (sx0 < 0 || sy0 < 0 || sx0 + bw > cw || sy0 + bh > ch) continue;

    const src = makeCanvas(bw, bh);
    const sctx = src.getContext('2d', { willReadFrequently: true })!;
    sctx.drawImage(ctx.canvas, sx0, sy0, bw, bh, 0, 0, bw, bh);

    const pr = pressOf(s);
    const soft = makeCanvas(bw, bh);
    strokeMask(soft.getContext('2d', { willReadFrequently: true })!, pts, r, s.feather, x0, y0, pr);

    let patch: HTMLCanvasElement = src;
    if (s.mode === 'heal') {
      const dst = makeCanvas(bw, bh);
      dst.getContext('2d')!.drawImage(ctx.canvas, x0, y0, bw, bh, 0, 0, bw, bh);
      const hole = makeCanvas(bw, bh);
      strokeMask(hole.getContext('2d')!, pts, r * 1.05, 0, x0, y0, pr ? { size: pr.size, alpha: null } : undefined);
      const blur = Math.max(1.5, r * 0.8);
      const lD = ringFill(dst, hole, blur);
      const lS = ringFill(src, hole, blur);
      const img = sctx.getImageData(0, 0, bw, bh);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        if (lD[i + 3] === 0 || lS[i + 3] === 0) continue;
        d[i] = d[i] + lD[i] - lS[i];
        d[i + 1] = d[i + 1] + lD[i + 1] - lS[i + 1];
        d[i + 2] = d[i + 2] + lD[i + 2] - lS[i + 2];
      }
      sctx.putImageData(img, 0, 0);
      patch = src;
    }

    const pc = patch.getContext('2d')!;
    pc.globalCompositeOperation = 'destination-in';
    pc.drawImage(soft, 0, 0);
    pc.globalCompositeOperation = 'source-over';
    ctx.save();
    ctx.globalAlpha = Math.min(1, s.opacity / 100);
    ctx.drawImage(patch, x0, y0);
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// Preview cache: the photo with every spot applied, so painting only redraws the newest stroke
// ---------------------------------------------------------------------------

let cache: { key: string; c: HTMLCanvasElement }[] = [];

/**
 * Same as applyRetouch, but remembers the result: unchanged spots cost one draw, and while a
 * stroke is being painted only that stroke is applied on top of the rest.
 */
export function applyRetouchCached(ctx: CanvasRenderingContext2D, spots: RetouchSpot[], region: Rect, baseKey: string) {
  if (!spots.length) return;
  const ix = Math.max(0, Math.floor(region.x));
  const iy = Math.max(0, Math.floor(region.y));
  const iw = Math.min(ctx.canvas.width, Math.ceil(region.x + region.w)) - ix;
  const ih = Math.min(ctx.canvas.height, Math.ceil(region.y + region.h)) - iy;
  if (iw < 2 || ih < 2) return;
  const rk = `${baseKey}|${region.x},${region.y},${region.w},${region.h}|`;
  const full = rk + JSON.stringify(spots);
  const hit = cache.find((e) => e.key === full);
  const put = (c: HTMLCanvasElement) => {
    ctx.clearRect(ix, iy, iw, ih);
    ctx.drawImage(c, ix, iy);
  };
  if (hit) return put(hit.c);
  const keep = (key: string) => {
    const c = makeCanvas(iw, ih);
    c.getContext('2d')!.drawImage(ctx.canvas, ix, iy, iw, ih, 0, 0, iw, ih);
    return { key, c };
  };
  const pre = cache.find((e) => e.key === rk + JSON.stringify(spots.slice(0, -1)));
  if (pre) {
    const last = spots[spots.length - 1];
    // the canvas still holds the plain photo here: copy what the eraser needs first
    const orig = last.mode === 'erase' ? snapshotFor(ctx, spots, region) : null;
    put(pre.c);
    applyRetouch(ctx, [last], region, orig);
    cache = [pre, keep(full)];
    return;
  }
  applyRetouch(ctx, spots, region);
  cache = [keep(full), ...cache].slice(0, 2);
}

// ---------------------------------------------------------------------------
// Automatic source
// ---------------------------------------------------------------------------

/**
 * Picks where to copy from: nearby areas (8 directions, 2 distances) whose surroundings match
 * the spot's surroundings best, never overlapping the spot itself.
 * `px` is the photo at w×h (RGBA).
 */
export function findSource(
  points: number[],
  radius: number,
  px: Uint8ClampedArray,
  w: number,
  h: number,
): { dx: number; dy: number } {
  const minSide = Math.min(w, h);
  const r = Math.max(1, radius * minSide);
  const pts: Px[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) pts.push({ x: points[i] * w, y: points[i + 1] * h });
  const bx0 = Math.min(...pts.map((p) => p.x)) - r;
  const by0 = Math.min(...pts.map((p) => p.y)) - r;
  const bx1 = Math.max(...pts.map((p) => p.x)) + r;
  const by1 = Math.max(...pts.map((p) => p.y)) + r;
  const spanX = bx1 - bx0;
  const spanY = by1 - by0;

  // Sample positions: a ring just outside the stroke (what must match)
  const samples: Px[] = [];
  const ringR = r * 1.35;
  const every = Math.max(1, Math.floor(pts.length / 12));
  for (let i = 0; i < pts.length; i += every) {
    for (let a = 0; a < 16; a++) {
      const t = (a / 16) * Math.PI * 2;
      const p = { x: pts[i].x + Math.cos(t) * ringR, y: pts[i].y + Math.sin(t) * ringR };
      // keep only ring points outside the stroke
      if (pts.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > r * 1.2)) samples.push(p);
    }
  }
  const at = (x: number, y: number, c: number) => {
    const xi = Math.max(0, Math.min(w - 1, Math.round(x)));
    const yi = Math.max(0, Math.min(h - 1, Math.round(y)));
    return px[(yi * w + xi) * 4 + c];
  };

  let best = { dx: 0, dy: -(spanY + r) / h, cost: Infinity };
  for (const dist of [1.0, 1.6, 2.4]) {
    for (let a = 0; a < 8; a++) {
      const t = (a / 8) * Math.PI * 2;
      const ox = Math.cos(t) * (spanX * 0.5 + r * 1.2) * dist;
      const oy = Math.sin(t) * (spanY * 0.5 + r * 1.2) * dist;
      // stay inside the photo
      if (bx0 + ox < 0 || by0 + oy < 0 || bx1 + ox > w || by1 + oy > h) continue;
      let cost = 0;
      for (const p of samples) {
        for (let c = 0; c < 3; c++) {
          const d = at(p.x, p.y, c) - at(p.x + ox, p.y + oy, c);
          cost += d * d;
        }
      }
      cost = cost / Math.max(1, samples.length) + dist * 40; // prefer close sources
      if (cost < best.cost) best = { dx: ox / w, dy: oy / h, cost };
    }
  }
  return { dx: best.dx, dy: best.dy };
}
