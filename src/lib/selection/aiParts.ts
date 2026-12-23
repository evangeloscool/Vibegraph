/**
 * AI-assisted click selection: EdgeTAM only returns the connected blob that was clicked.
 * Nano Banana paints the whole object the click belongs to (every separated piece, e.g. the
 * far ear cup of headphones), and each new piece is then cut with EdgeTAM for exact edges.
 */
import { loadImage, makeCanvas } from '../util/canvas';
import type { EdgeTamMaskCandidate } from './edgeTam';

const MAX = 1024;

interface AiParts {
  /** Interior points (content space 0..1) of pieces the click selection missed. */
  points: { x: number; y: number }[];
  /** The AI's own outline of each of those pieces (same order), used when EdgeTAM can't cut it. */
  pieces: EdgeTamMaskCandidate[];
  /** The AI's whole-object mask at w×h over the content area, for checking EdgeTAM's answers. */
  mask: Uint8Array;
  w: number;
  h: number;
}

/** Paints a candidate into a w×h content-space buffer. */
function candidateAt(c: EdgeTamMaskCandidate, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const x0 = Math.floor(c.nx * w);
  const y0 = Math.floor(c.ny * h);
  const x1 = Math.ceil((c.nx + c.nw) * w);
  const y1 = Math.ceil((c.ny + c.nh) * h);
  for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) {
    const my = Math.min(c.height - 1, Math.floor((((y + 0.5) / h - c.ny) / c.nh) * c.height));
    if (my < 0) continue;
    for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
      const mx = Math.min(c.width - 1, Math.floor((((x + 0.5) / w - c.nx) / c.nw) * c.width));
      if (mx >= 0 && c.alpha[my * c.width + mx] > 127) out[y * w + x] = 1;
    }
  }
  return out;
}

export async function aiFindParts(
  src: HTMLImageElement | HTMLCanvasElement,
  clicked: EdgeTamMaskCandidate,
  label: string,
): Promise<AiParts> {
  const sw = src instanceof HTMLImageElement ? src.naturalWidth : src.width;
  const sh = src instanceof HTMLImageElement ? src.naturalHeight : src.height;
  const s = Math.min(1, MAX / Math.max(sw, sh));
  const w = Math.max(8, Math.round(sw * s));
  const h = Math.max(8, Math.round(sh * s));
  const photo = makeCanvas(w, h);
  const pctx = photo.getContext('2d', { willReadFrequently: true })!;
  pctx.imageSmoothingQuality = 'high';
  pctx.drawImage(src, 0, 0, w, h);
  const orig = pctx.getImageData(0, 0, w, h).data;

  const sel = candidateAt(clicked, w, h);
  const m = makeCanvas(w, h);
  const mctx = m.getContext('2d')!;
  const md = mctx.createImageData(w, h);
  for (let i = 0; i < sel.length; i++) {
    const v = sel[i] ? 255 : 0;
    md.data[i * 4] = md.data[i * 4 + 1] = md.data[i * 4 + 2] = v;
    md.data[i * 4 + 3] = 255;
  }
  mctx.putImageData(md, 0, 0);

  const what = /^object \d+$/i.test(label) ? 'object' : label;
  const prompt = [
    `Image 2 marks in white one part of an ${what} that the user clicked in image 1.`,
    'Find the WHOLE object it belongs to and paint every visible piece of it in solid pure magenta #FF00FF,',
    'including pieces separated by hair, the head, the body or anything in front of it (for example both ear cups and the band of headphones).',
    'Paint only that one object, follow its exact outline, do not paint anything else, and keep the rest of the photo identical. Return only the image.',
  ].join(' ');
  const { nanoBananaRaw } = await import('../ai');
  const out = await loadImage(
    await nanoBananaRaw(prompt, photo.toDataURL('image/jpeg', 0.92), m.toDataURL('image/png')),
  );
  const r = makeCanvas(w, h);
  const rctx = r.getContext('2d', { willReadFrequently: true })!;
  rctx.drawImage(out, 0, 0, w, h);
  const ai = rctx.getImageData(0, 0, w, h).data;

  const isMagenta = (d: ArrayLike<number>, o: number) =>
    d[o] > 170 && d[o + 2] > 170 && d[o + 1] < 110 && d[o] - d[o + 1] > 90 && d[o + 2] - d[o + 1] > 90;
  const mask = new Uint8Array(w * h);
  let total = 0;
  let onSel = 0;
  let selArea = 0;
  for (let i = 0; i < mask.length; i++) {
    if (sel[i]) selArea++;
    if (isMagenta(ai, i * 4) && !isMagenta(orig, i * 4)) {
      mask[i] = 1;
      total++;
      if (sel[i]) onSel++;
    }
  }
  // The AI must have painted (most of) what was clicked, else it picked something else
  if (!total || onSel < selArea * 0.35) return { points: [], pieces: [], mask, w, h };

  // Pieces of the AI mask the click selection doesn't already cover
  const seen = new Uint8Array(w * h);
  const minArea = Math.max(25, Math.min(selArea * 0.04, w * h * 0.0004));
  const points: { x: number; y: number }[] = [];
  const pieces: EdgeTamMaskCandidate[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const comp: number[] = [];
    let covered = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      comp.push(i);
      if (sel[i]) covered++;
      const x = i % w;
      const y = (i / w) | 0;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx;
        if (mask[j] && !seen[j]) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    const uncovered = comp.filter((i) => !sel[i]);
    if (uncovered.length < minArea) continue;
    // Deepest uncovered pixel (most neighbours in the piece) as EdgeTAM's point
    let best = uncovered[0];
    let bestScore = -1;
    const step = Math.max(1, Math.floor(uncovered.length / 400));
    for (let k = 0; k < uncovered.length; k += step) {
      const i = uncovered[k];
      const x = i % w;
      const y = (i / w) | 0;
      let sc = 0;
      for (let rr = 1; rr <= 6; rr++) {
        const ok =
          x - rr >= 0 &&
          x + rr < w &&
          y - rr >= 0 &&
          y + rr < h &&
          mask[i - rr] &&
          mask[i + rr] &&
          mask[i - rr * w] &&
          mask[i + rr * w] &&
          !sel[i];
        if (!ok) break;
        sc = rr;
      }
      if (sc > bestScore) {
        bestScore = sc;
        best = i;
      }
    }
    points.push({ x: ((best % w) + 0.5) / w, y: (((best / w) | 0) + 0.5) / h });
    // The piece itself, as a tight candidate
    let px0 = w,
      py0 = h,
      px1 = -1,
      py1 = -1;
    for (const i of comp) {
      const x = i % w;
      const y = (i / w) | 0;
      if (x < px0) px0 = x;
      if (x > px1) px1 = x;
      if (y < py0) py0 = y;
      if (y > py1) py1 = y;
    }
    const cw = px1 - px0 + 1;
    const chh = py1 - py0 + 1;
    const a = new Uint8Array(cw * chh);
    for (const i of comp) a[(((i / w) | 0) - py0) * cw + (i % w) - px0] = 255;
    pieces.push({
      iou: 0.8,
      pixelCount: comp.length,
      nx: px0 / w,
      ny: py0 / h,
      nw: cw / w,
      nh: chh / h,
      width: cw,
      height: chh,
      alpha: a,
    });
    if (points.length >= 4) break;
    void covered;
  }
  return { points, pieces, mask, w, h };
}

/** Share of a candidate's pixels that fall inside the AI mask. */
export function agreement(c: EdgeTamMaskCandidate, parts: AiParts): number {
  const a = candidateAt(c, parts.w, parts.h);
  let n = 0;
  let inside = 0;
  for (let i = 0; i < a.length; i++) {
    if (!a[i]) continue;
    n++;
    if (parts.mask[i]) inside++;
  }
  return n ? inside / n : 0;
}

/** Union of candidates as one candidate (same detail as the finest one). */
export function unionCandidates(cands: EdgeTamMaskCandidate[]): EdgeTamMaskCandidate {
  let x0 = 1,
    y0 = 1,
    x1 = 0,
    y1 = 0;
  let density = 0;
  for (const c of cands) {
    x0 = Math.min(x0, c.nx);
    y0 = Math.min(y0, c.ny);
    x1 = Math.max(x1, c.nx + c.nw);
    y1 = Math.max(y1, c.ny + c.nh);
    density = Math.max(density, c.width / Math.max(1e-4, c.nw));
  }
  const nw = Math.max(1e-4, x1 - x0);
  const nh = Math.max(1e-4, y1 - y0);
  const width = Math.max(4, Math.min(4096, Math.round(nw * density)));
  const height = Math.max(
    4,
    Math.min(4096, Math.round(nh * ((density * (cands[0].height / cands[0].nh)) / (cands[0].width / cands[0].nw)))),
  );
  const alpha = new Uint8Array(width * height);
  for (const c of cands) {
    for (let y = 0; y < height; y++) {
      const ny = y0 + ((y + 0.5) / height) * nh;
      const my = Math.floor(((ny - c.ny) / c.nh) * c.height);
      if (my < 0 || my >= c.height) continue;
      for (let x = 0; x < width; x++) {
        const nx = x0 + ((x + 0.5) / width) * nw;
        const mx = Math.floor(((nx - c.nx) / c.nw) * c.width);
        if (mx < 0 || mx >= c.width) continue;
        const v = c.alpha[my * c.width + mx];
        if (v > alpha[y * width + x]) alpha[y * width + x] = v;
      }
    }
  }
  let pixelCount = 0;
  for (let i = 0; i < alpha.length; i++) if (alpha[i] >= 128) pixelCount++;
  return {
    iou: Math.min(...cands.map((c) => c.iou)),
    pixelCount,
    nx: x0,
    ny: y0,
    nw,
    nh,
    width,
    height,
    alpha,
    displayScale: Math.max(...cands.map((c) => c.displayScale ?? 1)),
  };
}
