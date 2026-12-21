/**
 * Photoshop blend modes the browser's canvas doesn't have (Linear Burn, Vivid / Linear / Pin Light,
 * Hard Mix, Subtract, Divide, Darker / Lighter Colour, Dissolve), done per pixel.
 * Only layers set to one of these pay for it; the rest use the canvas's own modes.
 */

const CUSTOM_BLENDS = [
  'linear-burn',
  'darker-color',
  'lighter-color',
  'vivid-light',
  'linear-light',
  'pin-light',
  'hard-mix',
  'subtract',
  'divide',
  'dissolve',
] as const;
export type CustomBlend = (typeof CUSTOM_BLENDS)[number];

const CUSTOM = new Set<string>(CUSTOM_BLENDS);
export const isCustomBlend = (m: string): m is CustomBlend => CUSTOM.has(m);

/** Closest built-in mode, where per-pixel isn't possible (adjustment layers). */
const NATIVE_NEAR: Record<CustomBlend, GlobalCompositeOperation> = {
  'linear-burn': 'color-burn',
  'darker-color': 'darken',
  'lighter-color': 'lighten',
  'vivid-light': 'hard-light',
  'linear-light': 'hard-light',
  'pin-light': 'hard-light',
  'hard-mix': 'hard-light',
  subtract: 'difference',
  divide: 'color-dodge',
  dissolve: 'source-over',
};

/** A canvas composite mode for drawing; custom modes give their nearest built-in one. */
export const canvasBlend = (m: string): GlobalCompositeOperation =>
  isCustomBlend(m) ? NATIVE_NEAR[m] : (m as GlobalCompositeOperation);

const burn = (b: number, s: number) => (b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s));
const dodge = (b: number, s: number) => (b <= 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s)));
const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** One channel, both 0–1. */
export function channel(mode: CustomBlend, b: number, s: number): number {
  switch (mode) {
    case 'linear-burn':
      return Math.max(0, b + s - 1);
    case 'vivid-light':
      return s <= 0.5 ? burn(b, 2 * s) : dodge(b, 2 * s - 1);
    case 'linear-light':
      return clamp(b + 2 * s - 1);
    case 'pin-light':
      return s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1);
    case 'hard-mix':
      return b + s >= 1 ? 1 : 0;
    case 'subtract':
      return Math.max(0, b - s);
    case 'divide':
      return s <= 0 ? (b <= 0 ? 0 : 1) : Math.min(1, b / s);
    default:
      return s;
  }
}

/** Stable per-pixel noise for Dissolve (the same speckle every redraw). */
const noise = (i: number) => {
  let x = (i * 2654435761) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 2246822519) >>> 0;
  x ^= x >>> 13;
  return (x >>> 0) / 4294967296;
};

/**
 * Blends `src` (same size as target's canvas) onto target with a custom mode, inside `rect`.
 * `alpha` = layer opacity 0–1.
 */
export function blendCustom(
  target: CanvasRenderingContext2D,
  src: HTMLCanvasElement,
  mode: CustomBlend,
  alpha: number,
  rect: { x: number; y: number; w: number; h: number },
) {
  const x0 = Math.max(0, Math.floor(rect.x)),
    y0 = Math.max(0, Math.floor(rect.y));
  const w = Math.min(target.canvas.width - x0, Math.ceil(rect.w)),
    h = Math.min(target.canvas.height - y0, Math.ceil(rect.h));
  if (w <= 0 || h <= 0 || alpha <= 0) return;
  const sd = src.getContext('2d', { willReadFrequently: true })!.getImageData(x0, y0, w, h).data;
  const img = target.getImageData(x0, y0, w, h);
  const d = img.data;
  const byColor = mode === 'darker-color' || mode === 'lighter-color';
  for (let i = 0; i < d.length; i += 4) {
    let as = (sd[i + 3] / 255) * alpha;
    if (as <= 0) continue;
    if (mode === 'dissolve') {
      if (noise(i >> 2) >= as) continue;
      as = 1;
    }
    const ab = d[i + 3] / 255;
    const sr = sd[i] / 255,
      sg = sd[i + 1] / 255,
      sb = sd[i + 2] / 255;
    const br = d[i] / 255,
      bg = d[i + 1] / 255,
      bb = d[i + 2] / 255;
    let mr: number, mg: number, mb: number;
    if (mode === 'dissolve') {
      mr = sr;
      mg = sg;
      mb = sb;
    } else if (byColor) {
      const ls = 0.3 * sr + 0.59 * sg + 0.11 * sb,
        lb = 0.3 * br + 0.59 * bg + 0.11 * bb;
      const pickSrc = mode === 'darker-color' ? ls < lb : ls > lb;
      [mr, mg, mb] = pickSrc ? [sr, sg, sb] : [br, bg, bb];
    } else {
      mr = channel(mode, br, sr);
      mg = channel(mode, bg, sg);
      mb = channel(mode, bb, sb);
    }
    // W3C compositing: the blend shows where there's a backdrop, the plain source where there isn't
    const cr = (1 - ab) * sr + ab * mr,
      cg = (1 - ab) * sg + ab * mg,
      cb = (1 - ab) * sb + ab * mb;
    const ao = as + ab * (1 - as);
    const k = ab * (1 - as);
    d[i] = ((as * cr + k * br) / ao) * 255;
    d[i + 1] = ((as * cg + k * bg) / ao) * 255;
    d[i + 2] = ((as * cb + k * bb) / ao) * 255;
    d[i + 3] = ao * 255;
  }
  target.putImageData(img, x0, y0);
}

/** Draws src onto target with any blend mode (built-in or custom) and opacity, inside rect. */
export function blendOnto(
  target: CanvasRenderingContext2D,
  src: HTMLCanvasElement,
  mode: string,
  alpha: number,
  rect: { x: number; y: number; w: number; h: number },
) {
  if (isCustomBlend(mode)) return blendCustom(target, src, mode, alpha, rect);
  target.save();
  target.globalAlpha = alpha;
  target.globalCompositeOperation = mode as GlobalCompositeOperation;
  target.drawImage(src, 0, 0);
  target.restore();
}
