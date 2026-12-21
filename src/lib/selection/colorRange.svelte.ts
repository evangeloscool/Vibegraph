/**
 * Colour Range: select every pixel of a colour across the whole photo.
 *  - Sampled colours: click the photo (Shift+click adds a colour, Alt+click takes one away).
 *    Fuzziness = how far (in Lab) a colour may be from a sample and still count.
 *  - Presets: reds … magentas (by hue), highlights / midtones / shadows (by lightness), skin tones.
 * The dialog shows the result as a black-and-white preview; OK applies it with the usual
 * New / Add / Subtract / Intersect choice.
 */
import { studio } from '../studio.svelte';
import { rgbToLab } from '../effects/color/match-color';
import { commitSelection, maskDims, photoPixels } from './classicSelect';

export type RangeMode =
  | 'sampled'
  | 'reds'
  | 'yellows'
  | 'greens'
  | 'cyans'
  | 'blues'
  | 'magentas'
  | 'highlights'
  | 'midtones'
  | 'shadows'
  | 'skin';

export const RANGE_MODES: [RangeMode, string][] = [
  ['sampled', 'Sampled colours'],
  ['reds', 'Reds'],
  ['yellows', 'Yellows'],
  ['greens', 'Greens'],
  ['cyans', 'Cyans'],
  ['blues', 'Blues'],
  ['magentas', 'Magentas'],
  ['highlights', 'Highlights'],
  ['midtones', 'Midtones'],
  ['shadows', 'Shadows'],
  ['skin', 'Skin tones'],
];

export const colorRange = $state({
  open: false,
  mode: 'sampled' as RangeMode,
  /** Lab colours clicked on the photo. */
  samples: [] as [number, number, number][],
  /** Colours taken away (Alt+click). */
  minus: [] as [number, number, number][],
  fuzziness: 40,
  invert: false,
  /** Black-and-white preview (data URL) and how much of the photo is selected. */
  preview: '' as string,
  /** Over the photo: what isn't selected is dimmed. */
  tint: '' as string,
  coverage: 0,
  busy: false,
});

interface LabCache {
  url: string;
  w: number;
  h: number;
  L: Float32Array;
  A: Float32Array;
  B: Float32Array;
  hue: Float32Array;
  sat: Float32Array;
  /** See-through pixels: they hold a hidden colour that must not be matched. */
  clear: Uint8Array;
}
let lab: LabCache | null = null;
let lutCache: Float32Array | null = null;
/** Lab for every colour at 6 bits per channel (the centre of each bucket). */
function buildLut(): Float32Array {
  const t = new Float32Array(64 * 64 * 64 * 3);
  for (let r = 0; r < 64; r++)
    for (let g = 0; g < 64; g++)
      for (let b = 0; b < 64; b++) {
        const [l, a, bb] = rgbToLab((r << 2) | 2, (g << 2) | 2, (b << 2) | 2);
        const k = ((r << 12) | (g << 6) | b) * 3;
        t[k] = l;
        t[k + 1] = a;
        t[k + 2] = bb;
      }
  return t;
}

async function labPixels(): Promise<LabCache> {
  const { w, h } = maskDims();
  const url = studio.uploadedImageUrl ?? '';
  if (lab && lab.url === url && lab.w === w && lab.h === h) return lab;
  const { data } = await photoPixels(w, h);
  const n = w * h;
  const L = new Float32Array(n),
    A = new Float32Array(n),
    B = new Float32Array(n);
  const hue = new Float32Array(n),
    sat = new Float32Array(n),
    clear = new Uint8Array(n);
  // the same colour shows up many times: convert each 6-bit-per-channel colour once
  const memo = lutCache ?? (lutCache = buildLut());
  for (let p = 0; p < n; p++) {
    if (data[p * 4 + 3] < 16) clear[p] = 1;
    const r = data[p * 4],
      g = data[p * 4 + 1],
      b = data[p * 4 + 2];
    const key = (((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2)) * 3;
    L[p] = memo[key];
    A[p] = memo[key + 1];
    B[p] = memo[key + 2];
    const mx = Math.max(r, g, b),
      mn = Math.min(r, g, b),
      d = mx - mn;
    sat[p] = mx ? d / mx : 0;
    let hh = 0;
    if (d) {
      if (mx === r) hh = ((g - b) / d) % 6;
      else if (mx === g) hh = (b - r) / d + 2;
      else hh = (r - g) / d + 4;
      hh *= 60;
      if (hh < 0) hh += 360;
    }
    hue[p] = hh;
  }
  lab = { url, w, h, L, A, B, hue, sat, clear };
  return lab;
}

const HUE_CENTER: Partial<Record<RangeMode, number>> = {
  reds: 0,
  yellows: 60,
  greens: 120,
  cyans: 180,
  blues: 240,
  magentas: 300,
};
const smooth = (x: number) => Math.max(0, Math.min(1, x));

type Range = Pick<typeof colorRange, 'mode' | 'samples' | 'minus' | 'fuzziness' | 'invert'>;

/** Soft weights 0–1 for every pixel. */
async function weights(q: Range = colorRange): Promise<{ w: number; h: number; v: Float32Array }> {
  const px = await labPixels();
  const n = px.w * px.h;
  const v = new Float32Array(n);
  const m = q.mode;
  const fz = Math.max(1, q.fuzziness);
  if (m === 'sampled') {
    // plain numbers: reading the reactive lists per pixel is slow
    const S = Float64Array.from($state.snapshot(q.samples).flat());
    const M = Float64Array.from($state.snapshot(q.minus).flat());
    if (!S.length) return { w: px.w, h: px.h, v };
    const PL = px.L,
      PA = px.A,
      PB = px.B;
    const half = fz / 2;
    // full within fuzziness / 2, fading out to nothing at fuzziness
    const near = (list: Float64Array, p: number) => {
      let best = Infinity;
      const l0 = PL[p],
        a0 = PA[p],
        b0 = PB[p];
      for (let i = 0; i < list.length; i += 3) {
        const dl = l0 - list[i],
          da = a0 - list[i + 1],
          db = b0 - list[i + 2];
        const d = dl * dl + da * da + db * db;
        if (d < best) best = d;
      }
      const d = Math.sqrt(best);
      return d <= half ? 1 : d >= fz ? 0 : 1 - (d - half) / half;
    };
    for (let p = 0; p < n; p++) {
      let x = near(S, p);
      if (x > 0 && M.length) x *= 1 - near(M, p);
      v[p] = x;
    }
  } else if (m in HUE_CENTER) {
    // hue within ±30° fully, fading to ±(30 + fuzziness/2)°; greys never count
    const c = HUE_CENTER[m]!;
    const soft = Math.max(4, fz / 2);
    for (let p = 0; p < n; p++) {
      let d = Math.abs(px.hue[p] - c);
      if (d > 180) d = 360 - d;
      const hw = smooth(1 - (d - 30) / soft);
      v[p] = hw * smooth((px.sat[p] - 0.12) / 0.15) * smooth((px.L[p] - 4) / 8);
    }
  } else if (m === 'highlights' || m === 'midtones' || m === 'shadows') {
    const soft = Math.max(3, fz / 3);
    for (let p = 0; p < n; p++) {
      const L = px.L[p];
      v[p] =
        m === 'highlights'
          ? smooth((L - 70) / soft + 0.5)
          : m === 'shadows'
            ? smooth((30 - L) / soft + 0.5)
            : smooth(1 - (Math.abs(L - 50) - 15) / soft);
    }
  } else {
    // skin: warm hues, moderate saturation, not too dark (works across skin colours)
    const soft = Math.max(4, fz / 3);
    for (let p = 0; p < n; p++) {
      const hh = px.hue[p] > 300 ? px.hue[p] - 360 : px.hue[p];
      const hw = smooth(1 - (Math.abs(hh - 22) - 18) / soft);
      const sw = smooth((px.sat[p] - 0.1) / 0.1) * smooth((0.75 - px.sat[p]) / 0.1);
      const lw = smooth((px.L[p] - 15) / 8) * smooth((97 - px.L[p]) / 4);
      // skin is a little red-yellow in Lab
      const ab = smooth((px.A[p] - 2) / 4) * smooth((px.B[p] - 4) / 4);
      v[p] = hw * sw * lw * ab;
    }
  }
  if (q.invert) for (let p = 0; p < n; p++) v[p] = 1 - v[p];
  for (let p = 0; p < n; p++) if (px.clear[p]) v[p] = 0;

  return { w: px.w, h: px.h, v };
}

let seq = 0;
/** Recomputes the preview (latest call wins). */
export async function updateColorRange() {
  if (!colorRange.open || !studio.uploadedImageUrl) return;
  const my = ++seq;
  colorRange.busy = true;
  try {
    const { w, h, v } = await weights();
    if (my !== seq) return;
    // preview at ≤ 360 px wide
    const k = Math.min(1, 360 / w);
    const pw = Math.max(1, Math.round(w * k)),
      ph = Math.max(1, Math.round(h * k));
    const c = document.createElement('canvas');
    c.width = pw;
    c.height = ph;
    const x = c.getContext('2d')!;
    const img = x.createImageData(pw, ph);
    let on = 0;
    for (let p = 0; p < v.length; p++) if (v[p] >= 0.5) on++;
    for (let yy = 0; yy < ph; yy++)
      for (let xx = 0; xx < pw; xx++) {
        const s = v[Math.min(h - 1, Math.floor(yy / k)) * w + Math.min(w - 1, Math.floor(xx / k))];
        const i = (yy * pw + xx) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(s * 255);
        img.data[i + 3] = 255;
      }
    x.putImageData(img, 0, 0);
    colorRange.preview = c.toDataURL();
    for (let i = 0; i < img.data.length; i += 4) {
      const s = img.data[i] / 255;
      img.data[i] = 20;
      img.data[i + 1] = 0;
      img.data[i + 2] = 40;
      img.data[i + 3] = Math.round((1 - s) * 170);
    }
    x.putImageData(img, 0, 0);
    colorRange.tint = c.toDataURL();
    colorRange.coverage = on / Math.max(1, v.length);
  } finally {
    if (my === seq) colorRange.busy = false;
  }
}

export function openColorRange() {
  if (!studio.hasImage) return;
  colorRange.open = true;
  void updateColorRange();
}

export function closeColorRange() {
  colorRange.open = false;
  colorRange.preview = '';
  colorRange.tint = '';
}

/** The colour at a place on the photo: a 3×3 average, so one noisy pixel doesn't decide. */
function labAt(px: LabCache, u: number, v: number): [number, number, number] {
  const x = Math.min(px.w - 1, Math.floor(u * px.w));
  const y = Math.min(px.h - 1, Math.floor(v * px.h));
  let l = 0,
    a = 0,
    b = 0,
    n = 0;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx,
        yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= px.w || yy >= px.h) continue;
      const p = yy * px.w + xx;
      l += px.L[p];
      a += px.A[p];
      b += px.B[p];
      n++;
    }
  return [l / n, a / n, b / n];
}

/** The same selection without the dialog, for the AI's tools. */
export async function colorRangeMask(q: {
  mode: RangeMode;
  points: { x: number; y: number }[];
  minus: { x: number; y: number }[];
  fuzziness: number;
}) {
  const px = await labPixels();
  const at = (p: { x: number; y: number }) => labAt(px, p.x, p.y);
  const { w, h, v } = await weights({
    mode: q.mode,
    samples: q.points.map(at),
    minus: q.minus.map(at),
    fuzziness: q.fuzziness,
    invert: false,
  });
  return { w, h, a: Uint8Array.from(v, (x) => (x >= 0.5 ? 255 : 0)) };
}

/** A click on the photo (photo 0–1): replace, add (Shift) or take away (Alt) a colour. */
export async function sampleColorRange(u: number, v: number, how: 'set' | 'add' | 'minus') {
  if (u < 0 || v < 0 || u > 1 || v > 1) return;
  const c = labAt(await labPixels(), u, v);
  colorRange.mode = 'sampled';
  if (how === 'set') {
    colorRange.samples = [c];
    colorRange.minus = [];
  } else if (how === 'add') colorRange.samples = [...colorRange.samples, c];
  else colorRange.minus = [...colorRange.minus, c];
  await updateColorRange();
}

/** OK: makes the selection. */
export async function applyColorRange(): Promise<boolean> {
  const { w, h, v } = await weights();
  const a = new Uint8Array(v.length);
  let any = false;
  for (let p = 0; p < v.length; p++)
    if (v[p] >= 0.5) {
      a[p] = 255;
      any = true;
    }
  if (!any) {
    studio.showToast(
      colorRange.mode === 'sampled' && !colorRange.samples.length
        ? 'Click a colour on the photo first'
        : 'Nothing in the photo matches',
      'info',
      1600,
    );
    return false;
  }
  studio.activeTool = 'select';
  studio.showObjectOverlay = true;
  const ok = commitSelection({ w, h, a }, studio.selectOp, 'Colour Range');
  if (ok) closeColorRange();
  return ok;
}
