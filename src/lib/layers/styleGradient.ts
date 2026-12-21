/**
 * Gradients for layer styles (gradient overlay, gradient stroke): any number of colour stops with
 * their own transparency, Photoshop's shapes (linear, radial, angle, reflected, diamond), scale, and
 * "align with layer" (spread across the layer's own shape instead of the whole photo).
 */

export interface GradStop {
  /** 0–1 along the gradient. */
  pos: number;
  color: string;
  /** 0–1 */
  alpha: number;
}
export type GradKind = 'linear' | 'radial' | 'angle' | 'reflected' | 'diamond';
export interface GradSpec {
  stops: GradStop[];
  kind: GradKind;
  angle: number;
  /** % (Photoshop's Scale), 100 = fits the area. */
  scale?: number;
  /** Fit to the layer's shape (Photoshop's "Align with layer") instead of the whole photo. */
  align?: boolean;
  /** Centre shift, % of the area. */
  offsetX?: number;
  offsetY?: number;
}

export const GRAD_KINDS: [GradKind, string][] = [
  ['linear', 'Linear'],
  ['radial', 'Radial'],
  ['angle', 'Angle'],
  ['reflected', 'Reflected'],
  ['diamond', 'Diamond'],
];

const rgba = (hex: string, a: number) => {
  const v = hex.replace('#', '').padEnd(6, '0');
  return `rgba(${parseInt(v.slice(0, 2), 16)},${parseInt(v.slice(2, 4), 16)},${parseInt(v.slice(4, 6), 16)},${Math.max(0, Math.min(1, a))})`;
};

const sortStops = (s: GradStop[]) => [...s].sort((a, b) => a.pos - b.pos);

/** CSS for a preview strip. */
export function gradCss(stops: GradStop[]) {
  const s = sortStops(stops);
  return `linear-gradient(90deg, ${s.map((x) => `${rgba(x.color, x.alpha)} ${(x.pos * 100).toFixed(1)}%`).join(', ')})`;
}

/** Bounding box of a silhouette's visible pixels (read from a small copy: quick, to within a pixel or two). */
export function alphaBox(sil: HTMLCanvasElement): { x: number; y: number; w: number; h: number } | null {
  const W = sil.width,
    H = sil.height;
  const k = Math.min(1, 256 / Math.max(W, H));
  const w = Math.max(1, Math.round(W * k)),
    h = Math.max(1, Math.round(H * k));
  const c = smallCanvas(w, h);
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.clearRect(0, 0, w, h);
  x.drawImage(sil, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < h; y++)
    for (let i = 0; i < w; i++)
      if (d[(y * w + i) * 4 + 3] > 8) {
        if (i < x0) x0 = i;
        if (i > x1) x1 = i;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return null;
  return { x: x0 / k, y: y0 / k, w: (x1 - x0 + 1) / k, h: (y1 - y0 + 1) / k };
}
let small: HTMLCanvasElement | null = null;
function smallCanvas(w: number, h: number) {
  if (!small) small = document.createElement('canvas');
  if (small.width !== w || small.height !== h) {
    small.width = w;
    small.height = h;
  }
  return small;
}

/** Fills ctx (W × H) with the gradient laid over `box`. */
export function paintGradient(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  g: GradSpec,
  box: { x: number; y: number; w: number; h: number },
) {
  const stops = sortStops(
    g.stops.length
      ? g.stops
      : [
          { pos: 0, color: '#000000', alpha: 1 },
          { pos: 1, color: '#ffffff', alpha: 1 },
        ],
  );
  const sc = Math.max(0.01, (g.scale ?? 100) / 100);
  const a = (g.angle * Math.PI) / 180;
  const ux = Math.cos(a),
    uy = -Math.sin(a);
  const cx = box.x + box.w / 2 + ((g.offsetX ?? 0) / 100) * box.w;
  const cy = box.y + box.h / 2 + ((g.offsetY ?? 0) / 100) * box.h;
  // Photoshop's gradient length: the box measured along the angle
  const L = (Math.abs(box.w * ux) + Math.abs(box.h * uy)) * sc;
  ctx.clearRect(0, 0, W, H);
  if (g.kind === 'diamond') {
    paintDiamond(ctx, W, H, stops, cx, cy, a, L / 2);
    return;
  }
  let grad: CanvasGradient;
  let list = stops;
  if (g.kind === 'radial') grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(1e-3, L / 2));
  else if (g.kind === 'angle') {
    // sweeps anticlockwise from the angle, as Photoshop does
    grad = ctx.createConicGradient(-a, cx, cy);
    list = stops.map((s) => ({ ...s, pos: 1 - s.pos })).reverse();
  } else if (g.kind === 'reflected') {
    grad = ctx.createLinearGradient(cx - (ux * L) / 2, cy - (uy * L) / 2, cx + (ux * L) / 2, cy + (uy * L) / 2);
    list = [
      ...stops.map((s) => ({ ...s, pos: 0.5 - s.pos / 2 })).reverse(),
      ...stops.map((s) => ({ ...s, pos: 0.5 + s.pos / 2 })),
    ];
  } else grad = ctx.createLinearGradient(cx - (ux * L) / 2, cy - (uy * L) / 2, cx + (ux * L) / 2, cy + (uy * L) / 2);
  for (const s of list) grad.addColorStop(Math.max(0, Math.min(1, s.pos)), rgba(s.color, s.alpha));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
}

/** Diamond: distance measured as |dx| + |dy| in the rotated frame (drawn per pixel on a small grid, then scaled up). */
function paintDiamond(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  stops: GradStop[],
  cx: number,
  cy: number,
  a: number,
  r: number,
) {
  const k = Math.min(1, 512 / Math.max(W, H));
  const w = Math.max(1, Math.round(W * k)),
    h = Math.max(1, Math.round(H * k));
  // colour table along the gradient
  const lut = document.createElement('canvas');
  lut.width = 256;
  lut.height = 1;
  const lx = lut.getContext('2d', { willReadFrequently: true })!;
  const lg = lx.createLinearGradient(0, 0, 256, 0);
  for (const s of stops) lg.addColorStop(Math.max(0, Math.min(1, s.pos)), rgba(s.color, s.alpha));
  lx.fillStyle = lg;
  lx.fillRect(0, 0, 256, 1);
  const T = lx.getImageData(0, 0, 256, 1).data;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d')!;
  const img = x.createImageData(w, h);
  const d = img.data;
  const ca = Math.cos(a),
    sa = Math.sin(a);
  for (let y = 0; y < h; y++)
    for (let i = 0; i < w; i++) {
      const px = (i + 0.5) / k - cx,
        py = (y + 0.5) / k - cy;
      const u = px * ca - py * sa,
        v = px * sa + py * ca;
      const t = Math.min(255, Math.round(((Math.abs(u) + Math.abs(v)) / Math.max(1e-3, r)) * 255));
      const o = (y * w + i) * 4;
      d[o] = T[t * 4];
      d[o + 1] = T[t * 4 + 1];
      d[o + 2] = T[t * 4 + 2];
      d[o + 3] = T[t * 4 + 3];
    }
  x.putImageData(img, 0, 0);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(c, 0, 0, W, H);
}
