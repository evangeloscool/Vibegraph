import type { EdgeTamBaseMask, EdgeTamMaskCandidate } from './edgeTam';
import {
  AutoProcessor,
  EdgeTamModel,
  RawImage,
  Sam2Model,
  Sam2Processor,
  Tensor,
  env,
} from '@huggingface/transformers';
import { MinCut } from './mincut';
import { fitGmm, gmmCost } from './colorGmm';

env.allowLocalModels = false;
env.useBrowserCache = true;

const MODEL_REPO = 'onnx-community/EdgeTAM-ONNX';

interface PointPrompt {
  x: number; // 0..1 in image content space
  y: number; // 0..1 in image content space
  label: 0 | 1; // 1 = include, 0 = exclude
}

import { promptScore } from '../util/geometry';
/** Drag-box prompt, content-normalized corners. */
interface BoxPrompt {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

type IncomingMsg =
  | { type: 'encode'; imageId: string; dataUrl: string }
  | {
      type: 'decode';
      requestId: number;
      imageId: string;
      points: PointPrompt[];
      isHover?: boolean;
      detailUrl?: string;
      base?: EdgeTamBaseMask;
      box?: BoxPrompt;
      /** With a base mask: add the boxed object to it, or cut it out of it. */
      boxOp?: 'add' | 'exclude';
    }
  | { type: 'refine'; requestId: number; imageId: string; index: number };

let processor: Sam2Processor | null = null;
let model: Sam2Model | null = null;
let activeDevice: 'webgpu' | 'wasm' = 'wasm';
let loadPromise: Promise<void> | null = null;

let cachedImageId: string | null = null;
let cachedEmbeddings: Record<string, Tensor> | null = null;
let cachedOriginalSizes: [number, number][] | null = null;
let cachedReshapedSizes: [number, number][] | null = null;
let cachedWidth = 0;
let cachedHeight = 0;

// Cached luminance guide (0..1) + precomputed box-filter stats for O(W*H) Guided Filter edge snapping
let cachedGuideLuma: Float32Array | null = null;
// Interleaved RGB guide (0..1) for the click-only band graph cut + colour guided filter
let cachedGuideRgb: Float32Array | null = null;
let cachedGuideRgbHalf: Float32Array | null = null;
/** Source alpha at working resolution; null when the image is fully opaque. */
let cachedSourceAlpha: Uint8Array | null = null;
/**
 * Larger copy of the photo (<= DETAIL_MAX px) used only to re-snap selection edges after the
 * working-resolution cut, so masks stay sharp when applied to the full-size photo.
 */
interface DetailGuide {
  w: number;
  h: number;
  rgb: Uint8Array; // 3 bytes per pixel
  alpha: Uint8Array | null; // source transparency, if any
}
let cachedDetail: DetailGuide | null = null;
/** Working-resolution copy in the same form as the detail guide (used when there's no detail copy). */
let cachedWorkGuide: DetailGuide | null = null;

// Reusable node-index scratch for the band graph cut (kept at -1 between calls)
let scratchNodeIdx: Int32Array | null = null;
let cachedGuideStatsClick: { r: number; meanI: Float32Array; varI: Float32Array } | null = null;
let cachedGuideStatsHover: { r: number; meanI: Float32Array; varI: Float32Array } | null = null;

function postStatus(phase: 'loading' | 'encoding' | 'ready' | 'error', message: string, progress?: number) {
  self.postMessage({
    type: 'status',
    phase,
    message,
    progress,
    device: activeDevice,
  });
}

async function detectWebGpuF16(): Promise<{ webgpu: boolean; f16: boolean }> {
  try {
    const nav = navigator as Navigator & {
      gpu?: { requestAdapter: () => Promise<{ features?: Set<string> } | null> };
    };
    if (!nav.gpu) return { webgpu: false, f16: false };
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) return { webgpu: false, f16: false };
    return {
      webgpu: true,
      f16: Boolean(adapter.features?.has('shader-f16')),
    };
  } catch {
    return { webgpu: false, f16: false };
  }
}

async function loadModel(
  caps: { webgpu: boolean; f16: boolean },
  onProgress: (info: { status?: string; file?: string; loaded?: number; total?: number; progress?: number }) => void,
  fileProgress: Map<string, { loaded: number; total: number }>,
): Promise<{ proc: Sam2Processor; mdl: Sam2Model; device: 'webgpu' | 'wasm' }> {
  postStatus('loading', 'Loading EdgeTAM…', 1);

  const proc = (await AutoProcessor.from_pretrained(MODEL_REPO, {
    progress_callback: onProgress,
  })) as unknown as Sam2Processor;

  if (caps.webgpu) {
    try {
      const mdl = (await EdgeTamModel.from_pretrained(MODEL_REPO, {
        device: 'webgpu',
        dtype: 'fp32',
        progress_callback: onProgress,
      })) as Sam2Model;
      return { proc, mdl, device: 'webgpu' };
    } catch (err) {
      console.warn('[EdgeTAM] WebGPU init failed, falling back to WASM:', err);
      fileProgress.clear();
    }
  }
  const mdl = (await EdgeTamModel.from_pretrained(MODEL_REPO, {
    device: 'wasm',
    dtype: 'q8',
    progress_callback: onProgress,
  })) as Sam2Model;
  return { proc, mdl, device: 'wasm' };
}

async function ensureLoaded(): Promise<void> {
  if (model && processor) return;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    const fileProgress = new Map<string, { loaded: number; total: number }>();

    const onProgress = (info: {
      status?: string;
      file?: string;
      loaded?: number;
      total?: number;
      progress?: number;
    }) => {
      if (info.file && typeof info.loaded === 'number' && typeof info.total === 'number' && info.total > 0) {
        fileProgress.set(info.file, { loaded: info.loaded, total: info.total });
        let loadedSum = 0;
        let totalSum = 0;
        for (const v of fileProgress.values()) {
          loadedSum += v.loaded;
          totalSum += v.total;
        }
        const pct = Math.min(99, Math.round((loadedSum / Math.max(1, totalSum)) * 100));
        postStatus('loading', `Downloading EdgeTAM (${pct}%)…`, pct);
      } else if (info.status === 'initiate') {
        postStatus('loading', 'Initializing EdgeTAM…', 2);
      }
    };

    const caps = await detectWebGpuF16();
    const res = await loadModel(caps, onProgress, fileProgress);
    processor = res.proc;
    model = res.mdl;
    activeDevice = res.device;
  })();

  try {
    await loadPromise;
  } catch (err) {
    loadPromise = null;
    model = null;
    processor = null;
    throw err;
  }
}

async function capImage(img: RawImage, maxDim: number): Promise<RawImage> {
  const longest = Math.max(img.width, img.height);
  if (longest <= maxDim) return img;
  const scale = maxDim / longest;
  const nw = Math.max(16, Math.round(img.width * scale));
  const nh = Math.max(16, Math.round(img.height * scale));
  return await img.resize(nw, nh);
}

/**
 * Transparent images (cut-outs, stickers, PNG exports) usually hide black behind their
 * transparency. EdgeTAM and the colour models only see RGB, so black hair or outlines melt
 * into a "black" background. This composites the image over a solid backdrop chosen to
 * contrast with the artwork's own colours, and returns the alpha so transparent pixels can be
 * forced to background later.
 */
const BACKDROP_CANDIDATES: ReadonlyArray<readonly [number, number, number]> = [
  [0, 177, 64], // chroma green
  [36, 92, 230], // blue
  [220, 40, 200], // magenta
  [128, 128, 128], // mid grey
  [250, 140, 20], // orange
];

type Rgb = readonly [number, number, number];

function flattenTransparency(
  img: RawImage,
  forced?: Rgb,
): { img: RawImage; alpha: Uint8Array | null; backdrop: Rgb | null } {
  if (img.channels !== 4) return { img, alpha: null, backdrop: null };
  const n = img.width * img.height;
  const data = img.data as Uint8Array;
  let seeThrough = 0;
  for (let i = 0, p = 3; i < n; i++, p += 4) if (data[p] < 250) seeThrough++;
  if (seeThrough < n * 0.002) return { img, alpha: null, backdrop: null };

  // Colour histogram (16 levels per channel) of the opaque artwork.
  const hist = new Uint32Array(4096);
  let opaque = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (data[p + 3] < 200) continue;
    hist[((data[p] >> 4) << 8) | ((data[p + 1] >> 4) << 4) | (data[p + 2] >> 4)]++;
    opaque++;
  }
  // Pick the backdrop that the fewest artwork pixels are close to.
  let best: Rgb = forced ?? BACKDROP_CANDIDATES[0];
  let bestScore = Infinity;
  for (const cand of forced ? [] : BACKDROP_CANDIDATES) {
    let near = 0;
    for (let b = 0; b < 4096; b++) {
      const c = hist[b];
      if (c === 0) continue;
      const dr = ((b >> 8) << 4) + 8 - cand[0];
      const dg = (((b >> 4) & 15) << 4) + 8 - cand[1];
      const db = ((b & 15) << 4) + 8 - cand[2];
      const d2 = dr * dr + dg * dg + db * db;
      if (d2 < 110 * 110) near += c * (1 - Math.sqrt(d2) / 110);
    }
    const score = near / Math.max(1, opaque);
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  const out = new Uint8ClampedArray(n * 3);
  const alpha = new Uint8Array(n);
  for (let i = 0, p = 0, o = 0; i < n; i++, p += 4, o += 3) {
    const a = data[p + 3];
    alpha[i] = a;
    const t = a / 255;
    out[o] = data[p] * t + best[0] * (1 - t);
    out[o + 1] = data[p + 1] * t + best[1] * (1 - t);
    out[o + 2] = data[p + 2] * t + best[2] * (1 - t);
  }
  return { img: new RawImage(out, img.width, img.height, 3), alpha, backdrop: best };
}

/** Box filter in linear time. Windows are cut at the border, so it doesn't darken. */
function boxFilter(src: Float32Array, dst: Float32Array, tmp: Float32Array, w: number, h: number, r: number): void {
  // Horizontal pass: src -> tmp
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    const initEnd = Math.min(w - 1, r);
    for (let x = 0; x <= initEnd; x++) sum += src[row + x];
    for (let x = 0; x < w; x++) {
      const left = x - r;
      const right = x + r;
      if (x > 0) {
        if (right < w) sum += src[row + right];
        if (left - 1 >= 0) sum -= src[row + left - 1];
      }
      const x0 = left > 0 ? left : 0;
      const x1 = right < w ? right : w - 1;
      tmp[row + x] = sum / (x1 - x0 + 1);
    }
  }

  // Vertical pass: tmp -> dst, row-major with running column sums (cache-friendly)
  if (!boxColSum || boxColSum.length < w) boxColSum = new Float64Array(w);
  const col = boxColSum;
  col.fill(0, 0, w);
  const initEnd = Math.min(h - 1, r);
  for (let y = 0; y <= initEnd; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) col[x] += tmp[row + x];
  }
  for (let y = 0; y < h; y++) {
    const top = y - r;
    const bottom = y + r;
    if (y > 0) {
      if (bottom < h) {
        const add = bottom * w;
        for (let x = 0; x < w; x++) col[x] += tmp[add + x];
      }
      if (top - 1 >= 0) {
        const sub = (top - 1) * w;
        for (let x = 0; x < w; x++) col[x] -= tmp[sub + x];
      }
    }
    const y0 = top > 0 ? top : 0;
    const y1 = bottom < h ? bottom : h - 1;
    const inv = 1 / (y1 - y0 + 1);
    const row = y * w;
    for (let x = 0; x < w; x++) dst[row + x] = col[x] * inv;
  }
}
let boxColSum: Float64Array | null = null;

function buildGuideLuma(img: RawImage): Float32Array {
  const n = img.width * img.height;
  const luma = new Float32Array(n);
  const data = img.data as Uint8Array;
  const ch = img.channels;
  if (ch >= 3) {
    for (let i = 0, p = 0; i < n; i++, p += ch) {
      luma[i] = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) * (1 / 255);
    }
  } else {
    for (let i = 0; i < n; i++) {
      luma[i] = data[i] * (1 / 255);
    }
  }
  return luma;
}

function precomputeGuideStats(
  guide: Float32Array,
  w: number,
  h: number,
  r: number,
): { r: number; meanI: Float32Array; varI: Float32Array } {
  const n = w * h;
  const tmp = new Float32Array(n);
  const meanI = new Float32Array(n);
  const ii = new Float32Array(n);
  const meanII = new Float32Array(n);
  for (let i = 0; i < n; i++) ii[i] = guide[i] * guide[i];
  boxFilter(guide, meanI, tmp, w, h, r);
  boxFilter(ii, meanII, tmp, w, h, r);
  const varI = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = meanII[i] - meanI[i] * meanI[i];
    varI[i] = v > 0 ? v : 0;
  }
  return { r, meanI, varI };
}

/** Guided filter (He et al. 2010): fits the model's soft mask to the edges in the photo. */
function guidedFilterProb(
  guide: Float32Array,
  stats: { r: number; meanI: Float32Array; varI: Float32Array },
  prob: Float32Array,
  w: number,
  h: number,
  eps: number,
): Float32Array {
  const n = w * h;
  const { r, meanI, varI } = stats;
  const tmp = new Float32Array(n);
  const meanP = new Float32Array(n);
  const ip = new Float32Array(n);
  const meanIP = new Float32Array(n);

  boxFilter(prob, meanP, tmp, w, h, r);
  for (let i = 0; i < n; i++) ip[i] = guide[i] * prob[i];
  boxFilter(ip, meanIP, tmp, w, h, r);

  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const covIP = meanIP[i] - meanI[i] * meanP[i];
    const ai = covIP / (varI[i] + eps);
    a[i] = ai;
    b[i] = meanP[i] - ai * meanI[i];
  }

  const meanA = new Float32Array(n);
  const meanB = new Float32Array(n);
  boxFilter(a, meanA, tmp, w, h, r);
  boxFilter(b, meanB, tmp, w, h, r);

  const q = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const val = meanA[i] * guide[i] + meanB[i];
    q[i] = val < 0 ? 0 : val > 1 ? 1 : val;
  }
  return q;
}

/**
 * Click-anchored 8-connected component cleanup + tiny pinhole fill:
 * 1. Keeps every foreground component touched by a positive click point (within ±4px)
 *    plus any major sibling component (>= 15% of largest kept component & >= 120px) so
 *    split objects stay intact while 100% of stray wall/floor speckles are eliminated.
 * 2. Fills tiny enclosed background pinholes (< 0.4% of mask area) not touched by a negative click.
 */
function cleanMaskComponents(
  binary: Uint8Array,
  w: number,
  h: number,
  posPoints: Array<[number, number]>,
  negPoints: Array<[number, number]>,
): Uint8Array {
  const n = w * h;
  const labels = new Int32Array(n);
  const queue = new Int32Array(n);
  const compSizes: number[] = [0]; // 1-indexed component sizes
  let nextLabel = 1;

  // 8-connected component labeling for foreground
  for (let start = 0; start < n; start++) {
    if (binary[start] === 0 || labels[start] !== 0) continue;
    const id = nextLabel++;
    let head = 0;
    let tail = 0;
    labels[start] = id;
    queue[tail++] = start;

    while (head < tail) {
      const idx = queue[head++];
      const x = idx % w;
      const y = (idx - x) / w;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        const row = ny * w;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const nIdx = row + nx;
          if (binary[nIdx] !== 0 && labels[nIdx] === 0) {
            labels[nIdx] = id;
            queue[tail++] = nIdx;
          }
        }
      }
    }
    compSizes.push(tail);
  }

  const kept = new Uint8Array(n);
  if (nextLabel === 1) return kept;

  const keepComp = new Uint8Array(nextLabel);
  let hasAnchored = false;

  // Every clicked piece stays (4 px around the click count too)
  for (const [px, py] of posPoints) {
    const cx = Math.max(0, Math.min(w - 1, Math.round(px)));
    const cy = Math.max(0, Math.min(h - 1, Math.round(py)));
    let hit = labels[cy * w + cx];
    if (hit === 0) {
      for (let rad = 1; rad <= 4 && hit === 0; rad++) {
        const y0 = Math.max(0, cy - rad);
        const y1 = Math.min(h - 1, cy + rad);
        const x0 = Math.max(0, cx - rad);
        const x1 = Math.min(w - 1, cx + rad);
        for (let y = y0; y <= y1 && hit === 0; y++) {
          for (let x = x0; x <= x1 && hit === 0; x++) {
            const lbl = labels[y * w + x];
            if (lbl > 0) hit = lbl;
          }
        }
      }
    }
    if (hit > 0) {
      keepComp[hit] = 1;
      hasAnchored = true;
    }
  }

  // No piece near a click: take the closest
  if (!hasAnchored && posPoints.length > 0) {
    const [px, py] = posPoints[0];
    let bestComp = 0;
    let bestDistSq = Infinity;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const dy = y - py;
      for (let x = 0; x < w; x++) {
        const lbl = labels[row + x];
        if (lbl === 0) continue;
        const dx = x - px;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestComp = lbl;
        }
      }
    }
    if (bestComp > 0) keepComp[bestComp] = 1;
  }

  // Keep major sibling components (>= 15% of largest kept component & >= 120px) so split objects stay whole
  let maxKeptSize = 0;
  for (let id = 1; id < nextLabel; id++) {
    if (keepComp[id] && compSizes[id] > maxKeptSize) {
      maxKeptSize = compSizes[id];
    }
  }
  const minSiblingSize = Math.max(120, Math.round(maxKeptSize * 0.15));
  for (let id = 1; id < nextLabel; id++) {
    if (!keepComp[id] && compSizes[id] >= minSiblingSize) {
      keepComp[id] = 1;
    }
  }

  let keptCount = 0;
  for (let i = 0; i < n; i++) {
    if (labels[i] > 0 && keepComp[labels[i]]) {
      kept[i] = 1;
      keptCount++;
    }
  }

  if (keptCount < 16) return kept;

  // Fill tiny enclosed background pinholes (< 0.4% of mask area) not touched by any negative click
  const bgVisited = new Uint8Array(n);
  let head = 0;
  let tail = 0;

  const reach = (i: number) => {
    if (kept[i] !== 0 || bgVisited[i] !== 0) return;
    bgVisited[i] = 1;
    queue[tail++] = i;
  };
  const spread = () => {
    while (head < tail) {
      const i = queue[head++];
      const x = i % w;
      if (x > 0) reach(i - 1);
      if (x < w - 1) reach(i + 1);
      if (i >= w) reach(i - w);
      if (i < n - w) reach(i + w);
    }
  };

  // Background connected to the border is outside, whatever is left is a hole
  for (let x = 0; x < w; x++) {
    reach(x);
    reach((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    reach(y * w);
    reach(y * w + w - 1);
  }
  spread();

  const maxHoleSize = Math.min(12, Math.round(keptCount * 0.0002));
  for (let start = 0; start < n; start++) {
    if (kept[start] !== 0 || bgVisited[start] !== 0) continue;
    head = 0;
    tail = 0;
    reach(start);
    spread();

    if (tail > maxHoleSize) continue;

    // A hole the user clicked out stays
    let hasNegClick = false;
    if (negPoints.length > 0) {
      for (let i = 0; i < tail && !hasNegClick; i++) {
        const idx = queue[i];
        const x = idx % w;
        const y = (idx - x) / w;
        for (const [nx, ny] of negPoints) {
          if (Math.abs(x - nx) <= 2 && Math.abs(y - ny) <= 2) {
            hasNegClick = true;
            break;
          }
        }
      }
    }

    if (!hasNegClick) {
      for (let i = 0; i < tail; i++) {
        kept[queue[i]] = 1;
      }
    }
  }

  return kept;
}

function buildGuideRgb(img: RawImage): Float32Array {
  const n = img.width * img.height;
  const rgb = new Float32Array(n * 3);
  const data = img.data as Uint8Array;
  const ch = img.channels;
  const k = 1 / 255;
  if (ch >= 3) {
    for (let i = 0, p = 0, o = 0; i < n; i++, p += ch, o += 3) {
      rgb[o] = data[p] * k;
      rgb[o + 1] = data[p + 1] * k;
      rgb[o + 2] = data[p + 2] * k;
    }
  } else {
    for (let i = 0, o = 0; i < n; i++, o += 3) {
      const v = data[i] * k;
      rgb[o] = v;
      rgb[o + 1] = v;
      rgb[o + 2] = v;
    }
  }
  return rgb;
}

/** Stage 1 (hover + click): sigmoid -> luma guided filter -> threshold -> click-anchored cleanup. */
function coarseMask(
  logits: Float32Array,
  offset: number,
  w: number,
  h: number,
  posPoints: Array<[number, number]>,
  negPoints: Array<[number, number]>,
  isHover: boolean,
): { logit: Float32Array; refined: Float32Array; kept: Uint8Array } | null {
  const n = w * h;
  const logit = logits.subarray(offset, offset + n);
  if (!isHover) {
    // Click: p >= 0.5 <=> logit >= 0, so threshold directly; the band cut evaluates the
    // sigmoid only on band pixels.
    const binary = new Uint8Array(n);
    let fg = 0;
    for (let i = 0; i < n; i++) {
      if (logit[i] >= 0) {
        binary[i] = 1;
        fg++;
      }
    }
    if (fg < 16) return null;
    const kept = cleanMaskComponents(binary, w, h, posPoints, negPoints);
    return { logit, refined: logit, kept };
  }
  const prob = new Float32Array(n);
  let roughFg = 0;
  for (let i = 0; i < n; i++) {
    const p = 1 / (1 + Math.exp(-logit[i]));
    prob[i] = p;
    if (p >= 0.5) roughFg++;
  }
  if (roughFg < 16) return null;

  const stats = cachedGuideStatsHover;
  const refined =
    cachedGuideLuma && stats && cachedWidth === w && cachedHeight === h
      ? guidedFilterProb(cachedGuideLuma, stats, prob, w, h, 0.0015)
      : prob;

  const binary = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    // Do not blur a confidently excluded opening back into the object.
    if (logit[i] > -2 && (refined[i] >= 0.5 || logit[i] >= 2)) binary[i] = 1;
  }
  const kept = cleanMaskComponents(binary, w, h, posPoints, negPoints);
  return { logit, refined, kept };
}

interface Band {
  mask: Uint8Array; // 1 = pixel lies within R px of the coarse boundary
  nodes: Int32Array; // pixel indices of band pixels
  count: number;
  radius: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Narrow band (Chebyshev distance <= R) on both sides of the mask boundary, via multi-source BFS. */
function buildBand(kept: Uint8Array, w: number, h: number, R: number): Band | null {
  const n = w * h;
  const dist = new Uint8Array(n).fill(255);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const v = kept[i];
      if (
        (x > 0 && kept[i - 1] !== v) ||
        (x < w - 1 && kept[i + 1] !== v) ||
        (y > 0 && kept[i - w] !== v) ||
        (y < h - 1 && kept[i + w] !== v)
      ) {
        dist[i] = 0;
        queue[tail++] = i;
      }
    }
  }
  if (tail === 0) return null;

  while (head < tail) {
    const i = queue[head++];
    const d = dist[i];
    if (d >= R) continue;
    const x = i % w;
    const y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= w) continue;
        const j = ny * w + nx;
        if (dist[j] === 255) {
          dist[j] = d + 1;
          queue[tail++] = j;
        }
      }
    }
  }

  // Every visited pixel is a band pixel; queue[0..tail) lists them.
  const mask = new Uint8Array(n);
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let k = 0; k < tail; k++) {
    const i = queue[k];
    mask[i] = 1;
    const x = i % w;
    const y = (i - x) / w;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return { mask, nodes: queue.subarray(0, tail), count: tail, radius: R, x0, y0, x1, y1 };
}

const CUT_SCALE = 16;
const CUT_GAMMA = 24; // contrast-sensitive smoothness (pulls the cut onto colour edges)
// Minimum smoothness even across colour steps: stops the cut tracing JPEG 8x8 block edges
// along faint boundaries (wall/floor) as a staircase
const CUT_SMOOTH_FLOOR = 0.25;
const CUT_LAMBDA = 4; // weight of the EdgeTAM probability (keeps thin parts / corners)
const CUT_COLOUR = 3; // weight of the local fg/bg colour model (GrabCut-style colour term)
const HALF_RES_MIN_PIXELS = 500_000; // never halve small images (outline would step)
const CUT_NODE_BUDGET = 40_000; // per-mask band size target (keeps clicks fast on mid-range CPUs)
const CUT_MAX_NODES = 120_000;
const CUT_EIGHT_MAX = 30_000; // above this many band pixels, use 4-connectivity // safety cap for very large masks on slow machines
const CUT_INF = 1e11;

/**
 * Local colour model for band pixels: compares each pixel's colour with the mean colour of
 * nearby *confident* foreground (inside the mask, outside the band) and background (outside
 * both), over a window of radius `rw`. Box filters on the band's bounding crop only, O(crop).
 * Returns P(fg | colour) per band node (0.5 where no confident sample is nearby).
 */
function localColourProb(
  kept: Uint8Array,
  band: Band,
  rgb: Float32Array,
  w: number,
  h: number,
  rw: number,
): Float32Array {
  const x0 = Math.max(0, band.x0 - rw);
  const y0 = Math.max(0, band.y0 - rw);
  const x1 = Math.min(w - 1, band.x1 + rw);
  const y1 = Math.min(h - 1, band.y1 + rw);
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;

  // Smooth local statistic: accumulate on a 4x coarser grid (1/16 the box-filter work)
  const S = 4;
  const gw = Math.ceil(cw / S);
  const gh = Math.ceil(ch / S);
  const gn = gw * gh;
  const acc = [0, 1, 2, 3, 4, 5, 6, 7].map(() => new Float32Array(gn));
  const [fN, fR, fG, fB, bN, bR, bG, bB] = acc;
  for (let y = 0; y < ch; y++) {
    const g = (y0 + y) * w + x0;
    const grow = ((y / S) | 0) * gw;
    for (let x = 0; x < cw; x++) {
      const gi = g + x;
      if (band.mask[gi] !== 0) continue;
      const p3 = gi * 3;
      const li = grow + ((x / S) | 0);
      if (kept[gi] !== 0) {
        fN[li] += 1;
        fR[li] += rgb[p3];
        fG[li] += rgb[p3 + 1];
        fB[li] += rgb[p3 + 2];
      } else {
        bN[li] += 1;
        bR[li] += rgb[p3];
        bG[li] += rgb[p3 + 1];
        bB[li] += rgb[p3 + 2];
      }
    }
  }
  const rg = Math.max(1, Math.round(rw / S));
  const tmp = new Float32Array(gn);
  const sm = new Float32Array(gn);
  // Box means in place (normalisation cancels in the per-channel mean ratios)
  for (const arr of acc) {
    boxFilter(arr, sm, tmp, gw, gh, rg);
    arr.set(sm);
  }

  const out = new Float32Array(band.count);
  const nodes = band.nodes;
  for (let k = 0; k < band.count; k++) {
    const gi = nodes[k];
    const gx = gi % w;
    const gy = (gi - gx) / w;
    const li = (((gy - y0) / S) | 0) * gw + (((gx - x0) / S) | 0);
    const nf = fN[li];
    const nb = bN[li];
    if (nf < 1e-6 || nb < 1e-6) {
      out[k] = 0.5;
      continue;
    }
    const p3 = gi * 3;
    const r = rgb[p3];
    const g = rgb[p3 + 1];
    const b = rgb[p3 + 2];
    let dr = r - fR[li] / nf;
    let dg = g - fG[li] / nf;
    let db = b - fB[li] / nf;
    const dF = dr * dr + dg * dg + db * db;
    dr = r - bR[li] / nb;
    dg = g - bG[li] / nb;
    db = b - bB[li] / nb;
    const dB = dr * dr + dg * dg + db * db;
    out[k] = (dB + 1e-4) / (dF + dB + 2e-4);
  }
  return out;
}

/**
 * Stage 2 (click only): Boykov–Kolmogorov min-cut restricted to the narrow band.
 * Unary = EdgeTAM probability (-log p), pairwise = contrast-sensitive colour edges, so the
 * boundary moves to the strongest real colour edge near the model's guess. Pixels just
 * outside the band are tied to their coarse label; clicks are hard constraints.
 */
function bandGraphCut(
  kept: Uint8Array,
  logit: Float32Array,
  rgb: Float32Array,
  w: number,
  h: number,
  band: Band,
  posPoints: Array<[number, number]>,
  negPoints: Array<[number, number]>,
): Uint8Array {
  const out = new Uint8Array(kept);
  const count = band.count;
  if (count === 0 || count > CUT_MAX_NODES) return out;

  const n = w * h;
  if (!scratchNodeIdx || scratchNodeIdx.length < n) {
    scratchNodeIdx = new Int32Array(n).fill(-1);
  }
  const idx = scratchNodeIdx;
  const nodes = band.nodes;
  for (let k = 0; k < count; k++) idx[nodes[k]] = k;

  try {
    const colourP = localColourProb(kept, band, rgb, w, h, band.radius + 6);
    // beta = 1 / (2 <|dI|^2>) over band 4-neighbour pairs
    let sumD2 = 0;
    let ec = 0;
    for (let k = 0; k < count; k++) {
      const i = nodes[k];
      const x = i % w;
      const p3 = i * 3;
      if (x + 1 < w && idx[i + 1] !== -1) {
        const q3 = p3 + 3;
        const dr = rgb[p3] - rgb[q3];
        const dg = rgb[p3 + 1] - rgb[q3 + 1];
        const db = rgb[p3 + 2] - rgb[q3 + 2];
        sumD2 += dr * dr + dg * dg + db * db;
        ec++;
      }
      if (i + w < n && idx[i + w] !== -1) {
        const q3 = p3 + w * 3;
        const dr = rgb[p3] - rgb[q3];
        const dg = rgb[p3 + 1] - rgb[q3 + 1];
        const db = rgb[p3 + 2] - rgb[q3 + 2];
        sumD2 += dr * dr + dg * dg + db * db;
        ec++;
      }
    }
    const beta = sumD2 <= 1e-12 ? 1.0 : ec / (2.0 * sumD2);

    // Long outlines: 4-connectivity halves the graph (and max-flow time) with little edge loss
    const eight = count <= CUT_EIGHT_MAX;
    const graph = new MinCut(count, count * (eight ? 4 : 2));
    for (let k = 0; k < count; k++) {
      const i = nodes[k];
      const x = i % w;
      const y = (i - x) / w;

      let p = 1 / (1 + Math.exp(-logit[i]));
      if (p < 0.01) p = 0.01;
      else if (p > 0.99) p = 0.99;
      let pc = colourP[k];
      if (pc < 0.02) pc = 0.02;
      else if (pc > 0.98) pc = 0.98;
      // Give local colour contrast a real voice along boundaries (instead of squashing by unsure^2)
      const unsure = 4 * p * (1 - p);
      const wc = CUT_COLOUR * (0.35 + 0.65 * unsure);
      const costFg = -Math.log(p) * CUT_LAMBDA - Math.log(pc) * wc;
      const costBg = -Math.log(1 - p) * CUT_LAMBDA - Math.log(1 - pc) * wc;
      const m = costFg < costBg ? costFg : costBg;
      graph.addTerminal(k, Math.round((costBg - m) * CUT_SCALE), Math.round((costFg - m) * CUT_SCALE));

      const p3 = i * 3;
      const r = rgb[p3];
      const g = rgb[p3 + 1];
      const b = rgb[p3 + 2];
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (!eight && dx !== 0 && dy !== 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const j = ny * w + nx;
          const jk = idx[j];
          // Each in-band pair is added once (from the lower index); out-of-band neighbours become terminal links
          if (jk !== -1 && jk < k) continue;
          const q3 = j * 3;
          const dr = r - rgb[q3];
          const dg = g - rgb[q3 + 1];
          const db = b - rgb[q3 + 2];
          const d2 = dr * dr + dg * dg + db * db;
          const dist = dx !== 0 && dy !== 0 ? Math.SQRT2 : 1;
          const wt = Math.round(
            (CUT_GAMMA / dist) * (CUT_SMOOTH_FLOOR + (1 - CUT_SMOOTH_FLOOR) * Math.exp(-beta * d2)) * CUT_SCALE,
          );
          if (wt <= 0) continue;
          if (jk === -1) {
            if (kept[j] !== 0) graph.addTerminal(k, wt, 0);
            else graph.addTerminal(k, 0, wt);
          } else {
            graph.addEdge(k, jk, wt, wt);
          }
        }
      }
    }

    // Clicks are hard constraints (2px disc)
    const pin = (pts: Array<[number, number]>, fg: boolean) => {
      for (const [px, py] of pts) {
        const cx = Math.round(px);
        const cy = Math.round(py);
        for (let y = cy - 2; y <= cy + 2; y++) {
          if (y < 0 || y >= h) continue;
          for (let x = cx - 2; x <= cx + 2; x++) {
            if (x < 0 || x >= w) continue;
            const k = idx[y * w + x];
            if (k === -1) continue;
            if (fg) graph.addTerminal(k, CUT_INF, 0);
            else graph.addTerminal(k, 0, CUT_INF);
          }
        }
      }
    };
    pin(posPoints, true);
    pin(negPoints, false);

    graph.solve();
    for (let k = 0; k < count; k++) {
      out[nodes[k]] = graph.isSource(k) ? 1 : 0;
    }
  } finally {
    for (let k = 0; k < count; k++) idx[nodes[k]] = -1;
  }
  return out;
}

let scratchMark: Uint8Array | null = null;
let scratchA: Float32Array | null = null; // 4 floats per pixel: aR, aG, aB, b

/**
 * Stage 3 (click only): colour guided filter (He et al. 2010) of the hard cut, evaluated
 * only on band pixels and their r-neighbourhood, so cost follows the outline length rather
 * than the image size. Returns a full-frame alpha (hard value outside the band).
 */
function colourGuidedAlphaBand(
  rgb: Float32Array,
  hard: Uint8Array,
  band: Band,
  w: number,
  h: number,
  r: number,
  eps: number,
): Float32Array {
  const n = w * h;
  const q = new Float32Array(n);
  for (let i = 0; i < n; i++) q[i] = hard[i];

  if (!scratchMark || scratchMark.length !== n) {
    scratchMark = new Uint8Array(n);
    scratchA = new Float32Array(n * 4);
  }
  const mark = scratchMark;
  const A = scratchA!;
  const nodes = band.nodes;
  const S: number[] = [];

  // S = band dilated by r: every pixel whose (a, b) coefficients a band pixel needs
  for (let k = 0; k < band.count; k++) {
    const i = nodes[k];
    const x = i % w;
    const y = (i - x) / w;
    const ya = y - r < 0 ? 0 : y - r;
    const yb = y + r >= h ? h - 1 : y + r;
    const xa = x - r < 0 ? 0 : x - r;
    const xb = x + r >= w ? w - 1 : x + r;
    for (let yy = ya; yy <= yb; yy++) {
      const row = yy * w;
      for (let xx = xa; xx <= xb; xx++) {
        const j = row + xx;
        if (mark[j] === 0) {
          mark[j] = 1;
          S.push(j);
        }
      }
    }
  }

  // Per-pixel linear coefficients a = (Sigma + eps I)^-1 cov(I, p), b = mean(p) - a . mean(I)
  for (let s = 0; s < S.length; s++) {
    const i = S[s];
    const x = i % w;
    const y = (i - x) / w;
    const ya = y - r < 0 ? 0 : y - r;
    const yb = y + r >= h ? h - 1 : y + r;
    const xa = x - r < 0 ? 0 : x - r;
    const xb = x + r >= w ? w - 1 : x + r;
    let sR = 0,
      sG = 0,
      sB = 0,
      sP = 0,
      sRP = 0,
      sGP = 0,
      sBP = 0;
    let sRR = 0,
      sRG = 0,
      sRB = 0,
      sGG = 0,
      sGB = 0,
      sBB = 0;
    for (let yy = ya; yy <= yb; yy++) {
      const row = yy * w;
      for (let xx = xa; xx <= xb; xx++) {
        const j = row + xx;
        const j3 = j * 3;
        const R = rgb[j3];
        const G = rgb[j3 + 1];
        const B = rgb[j3 + 2];
        sR += R;
        sG += G;
        sB += B;
        sRR += R * R;
        sRG += R * G;
        sRB += R * B;
        sGG += G * G;
        sGB += G * B;
        sBB += B * B;
        if (hard[j] !== 0) {
          sP += 1;
          sRP += R;
          sGP += G;
          sBP += B;
        }
      }
    }
    const inv = 1 / ((yb - ya + 1) * (xb - xa + 1));
    const mR = sR * inv,
      mG = sG * inv,
      mB = sB * inv,
      mP = sP * inv;
    const a = sRR * inv - mR * mR + eps;
    const bq = sRG * inv - mR * mG;
    const c = sRB * inv - mR * mB;
    const d = sGG * inv - mG * mG + eps;
    const e = sGB * inv - mG * mB;
    const f = sBB * inv - mB * mB + eps;
    const cRR = d * f - e * e;
    const cRG = c * e - bq * f;
    const cRB = bq * e - c * d;
    const cGG = a * f - c * c;
    const cGB = bq * c - a * e;
    const cBB = a * d - bq * bq;
    const det = a * cRR + bq * cRG + c * cRB;
    const id = det > 1e-20 ? 1 / det : 0;
    const cr = sRP * inv - mR * mP;
    const cg = sGP * inv - mG * mP;
    const cb = sBP * inv - mB * mP;
    const ar = (cRR * cr + cRG * cg + cRB * cb) * id;
    const ag = (cRG * cr + cGG * cg + cGB * cb) * id;
    const ab = (cRB * cr + cGB * cg + cBB * cb) * id;
    const o = i * 4;
    A[o] = ar;
    A[o + 1] = ag;
    A[o + 2] = ab;
    A[o + 3] = mP - ar * mR - ag * mG - ab * mB;
  }

  // q = mean(a) . I + mean(b) at band pixels only
  for (let k = 0; k < band.count; k++) {
    const i = nodes[k];
    const x = i % w;
    const y = (i - x) / w;
    const ya = y - r < 0 ? 0 : y - r;
    const yb = y + r >= h ? h - 1 : y + r;
    const xa = x - r < 0 ? 0 : x - r;
    const xb = x + r >= w ? w - 1 : x + r;
    let s0 = 0,
      s1 = 0,
      s2 = 0,
      s3 = 0;
    for (let yy = ya; yy <= yb; yy++) {
      const row = yy * w;
      for (let xx = xa; xx <= xb; xx++) {
        const o = (row + xx) * 4;
        s0 += A[o];
        s1 += A[o + 1];
        s2 += A[o + 2];
        s3 += A[o + 3];
      }
    }
    const inv = 1 / ((yb - ya + 1) * (xb - xa + 1));
    const i3 = i * 3;
    const v = (s0 * rgb[i3] + s1 * rgb[i3 + 1] + s2 * rgb[i3 + 2] + s3) * inv;
    q[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }

  for (let s = 0; s < S.length; s++) mark[S[s]] = 0;
  return q;
}

/**
 * Tight-crops the final hard mask into a payload. Alpha >= 128 exactly on `kept`, so the
 * drawn outline is the hard cut; soft alpha comes from `soft` (laid out at sx0/sy0 with
 * stride sw). Outside the mask, fade is allowed inside `band` (click) or a 1px ring (hover).
 */
function buildPayload(
  kept: Uint8Array,
  w: number,
  h: number,
  iou: number,
  soft: Float32Array,
  sx0: number,
  sy0: number,
  sw: number,
  sh: number,
  band: Uint8Array | null,
  pad: number,
): EdgeTamMaskCandidate | null {
  // Fully transparent source pixels can never belong to an object.
  const sa = cachedSourceAlpha && cachedSourceAlpha.length === w * h ? cachedSourceAlpha : null;
  if (sa) {
    const clipped = new Uint8Array(kept.length);
    for (let i = 0; i < kept.length; i++) clipped[i] = kept[i] !== 0 && sa[i] > 16 ? 1 : 0;
    kept = clipped;
  }
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  let pixelCount = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (kept[row + x] !== 0) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        pixelCount++;
      }
    }
  }
  if (pixelCount < 16 || maxX < minX || maxY < minY) return null;

  const cx0 = Math.max(0, minX - pad);
  const cy0 = Math.max(0, minY - pad);
  const cx1 = Math.min(w - 1, maxX + pad);
  const cy1 = Math.min(h - 1, maxY + pad);
  const cw = cx1 - cx0 + 1;
  const ch = cy1 - cy0 + 1;

  const softAt = (gx: number, gy: number): number => {
    const lx = gx - sx0;
    const ly = gy - sy0;
    if (lx < 0 || ly < 0 || lx >= sw || ly >= sh) return kept[gy * w + gx] !== 0 ? 1 : 0;
    return soft[ly * sw + lx];
  };

  const alpha = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    const gy = cy0 + y;
    const gRow = gy * w;
    const dstRow = y * cw;
    for (let x = 0; x < cw; x++) {
      const gx = cx0 + x;
      const gIdx = gRow + gx;
      if (kept[gIdx] !== 0) {
        const a = Math.round(softAt(gx, gy) * 255);
        alpha[dstRow + x] = a < 128 ? 128 : a > 255 ? 255 : a;
      } else {
        const allowFade = band
          ? band[gIdx] !== 0
          : (gx > 0 && kept[gIdx - 1] !== 0) ||
            (gx < w - 1 && kept[gIdx + 1] !== 0) ||
            (gy > 0 && kept[gIdx - w] !== 0) ||
            (gy < h - 1 && kept[gIdx + w] !== 0);
        if (allowFade) {
          const a = Math.round(softAt(gx, gy) * 255);
          alpha[dstRow + x] = a <= 0 ? 0 : a > 127 ? 127 : a;
        }
      }
      // The cut-out's own anti-aliased edge is the best soft edge there is.
      if (sa && sa[gIdx] < 255) alpha[dstRow + x] = (alpha[dstRow + x] * sa[gIdx] + 127) / 255;
    }
  }

  return {
    iou,
    pixelCount,
    nx: cx0 / w,
    ny: cy0 / h,
    nw: cw / w,
    nh: ch / h,
    width: cw,
    height: ch,
    alpha,
  };
}

const COLOUR_GF_R = 2;
const COLOUR_GF_EPS = 1e-3;

/** Band radius scales gently with working resolution (4..9 px). */
function bandRadiusFor(w: number, h: number): number {
  return Math.max(4, Math.min(9, Math.round(Math.max(w, h) / 110)));
}

// ---------------------------------------------------------------------------------------
// Whole-image GrabCut pass (Rother, Kolmogorov & Blake 2004), seeded from EdgeTAM.
// The band refine can only move the outline a few px; this pass runs on a small working copy
// where every pixel near the model's outline is free, so large model mistakes (a wobbly
// wall/floor line, a white shoe merged into a white floor) can be corrected.
// ---------------------------------------------------------------------------------------

const GC_WORK_PX = 90_000; // working-resolution budget
const GC_K = 5; // GMM components per side
const GC_ITERS = 1;
const GC_GAMMA = 50;
const GC_PRIOR = 1.0; // weight of EdgeTAM's opinion next to the colour models
const GC_SCALE = 16;
const GC_SMOOTH_FLOOR = 0.05;

/**
 * Whole-image GrabCut on a working copy (<= GC_WORK_PX pixels), seeded from EdgeTAM:
 * pixels farther than `freeR` working px from the model's outline keep its label (fixed),
 * everything nearer is free. Returns a full-resolution mask (free area replaced, the rest kept).
 */
function globalGrabCut(
  kept: Uint8Array,
  logit: Float32Array,
  rgb: Float32Array,
  w: number,
  h: number,
  posPoints: Array<[number, number]>,
  negPoints: Array<[number, number]>,
): Uint8Array {
  const step = Math.max(1, Math.ceil(Math.sqrt((w * h) / GC_WORK_PX)));
  const lw = Math.ceil(w / step);
  const lh = Math.ceil(h / step);
  const ln = lw * lh;

  // Box-downsample colour / logits, majority-vote the mask
  const lrgb = new Float32Array(ln * 3);
  const llog = new Float32Array(ln);
  const lk = new Uint8Array(ln);
  for (let y = 0; y < lh; y++) {
    const y0 = y * step,
      y1 = Math.min(h, y0 + step);
    for (let x = 0; x < lw; x++) {
      const x0 = x * step,
        x1 = Math.min(w, x0 + step);
      let r = 0,
        g = 0,
        b = 0,
        lo = 0,
        on = 0,
        cnt = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = yy * w + xx;
          r += rgb[i * 3];
          g += rgb[i * 3 + 1];
          b += rgb[i * 3 + 2];
          lo += logit[i];
          on += kept[i];
          cnt++;
        }
      }
      const j = y * lw + x;
      lrgb[j * 3] = r / cnt;
      lrgb[j * 3 + 1] = g / cnt;
      lrgb[j * 3 + 2] = b / cnt;
      llog[j] = lo / cnt;
      lk[j] = on * 2 >= cnt ? 1 : 0;
    }
  }

  // Free zone: within freeR of the model's outline (catches 15-20 px full-res mistakes)
  const freeR = Math.max(6, Math.round(Math.max(lw, lh) * 0.04));
  const band = buildBand(lk, lw, lh, Math.min(freeR, 250));
  if (!band || band.count < 32) return kept;
  const free = band.mask;
  const fixedFg = new Uint8Array(ln);
  const fixedBg = new Uint8Array(ln);
  const pin = (pts: Array<[number, number]>, fg: boolean) => {
    for (const [px, py] of pts) {
      const cx = Math.min(lw - 1, Math.floor(px / step));
      const cy = Math.min(lh - 1, Math.floor(py / step));
      for (let y = Math.max(0, cy - 1); y <= Math.min(lh - 1, cy + 1); y++)
        for (let x = Math.max(0, cx - 1); x <= Math.min(lw - 1, cx + 1); x++) {
          const j = y * lw + x;
          if (fg) {
            fixedFg[j] = 1;
            fixedBg[j] = 0;
          } else {
            fixedBg[j] = 1;
            fixedFg[j] = 0;
          }
        }
    }
  };
  pin(posPoints, true);
  pin(negPoints, false);

  // contrast beta over the working image
  let sd = 0,
    ne = 0;
  for (let y = 0; y < lh; y++)
    for (let x = 0; x < lw; x++) {
      const j = y * lw + x;
      if (x + 1 < lw) {
        const a = j * 3,
          c = a + 3;
        const dr = lrgb[a] - lrgb[c],
          dg = lrgb[a + 1] - lrgb[c + 1],
          db = lrgb[a + 2] - lrgb[c + 2];
        sd += dr * dr + dg * dg + db * db;
        ne++;
      }
      if (y + 1 < lh) {
        const a = j * 3,
          c = a + lw * 3;
        const dr = lrgb[a] - lrgb[c],
          dg = lrgb[a + 1] - lrgb[c + 1],
          db = lrgb[a + 2] - lrgb[c + 2];
        sd += dr * dr + dg * dg + db * db;
        ne++;
      }
    }
  const beta = sd <= 1e-12 ? 1 : ne / (2 * sd);

  const label = Uint8Array.from(lk);
  for (let j = 0; j < ln; j++) {
    if (fixedFg[j]) label[j] = 1;
    else if (fixedBg[j]) label[j] = 0;
  }

  // node index for free pixels
  const node = new Int32Array(ln).fill(-1);
  const nodes = band.nodes;
  const count = band.count;
  for (let t = 0; t < count; t++) node[nodes[t]] = t;

  const fgIdx = new Int32Array(ln);
  const bgIdx = new Int32Array(ln);
  for (let iter = 0; iter < GC_ITERS; iter++) {
    let nf = 0,
      nb = 0;
    for (let j = 0; j < ln; j++) {
      if (label[j]) fgIdx[nf++] = j;
      else bgIdx[nb++] = j;
    }
    const fg = fitGmm(lrgb, fgIdx, nf, GC_K);
    const bg = fitGmm(lrgb, bgIdx, nb, GC_K);
    if (!fg || !bg) return kept;

    const graph = new MinCut(count, count * 4);
    for (let t = 0; t < count; t++) {
      const j = nodes[t];
      const x = j % lw;
      const y = (j - x) / lw;
      const o = j * 3;
      const r = lrgb[o],
        g = lrgb[o + 1],
        b = lrgb[o + 2];
      let p = 1 / (1 + Math.exp(-llog[j]));
      p = p < 0.02 ? 0.02 : p > 0.98 ? 0.98 : p;
      let costFg = gmmCost(fg, r, g, b) - Math.log(p) * GC_PRIOR;
      let costBg = gmmCost(bg, r, g, b) - Math.log(1 - p) * GC_PRIOR;
      if (fixedFg[j]) costBg = 1e6;
      if (fixedBg[j]) costFg = 1e6;
      const m = costFg < costBg ? costFg : costBg;
      graph.addTerminal(t, Math.round((costBg - m) * GC_SCALE), Math.round((costFg - m) * GC_SCALE));

      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= lh) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= lw) continue;
          const q = ny * lw + nx;
          const tq = node[q];
          if (tq !== -1 && tq < t) continue;
          const q3 = q * 3;
          const dr = r - lrgb[q3],
            dg = g - lrgb[q3 + 1],
            db = b - lrgb[q3 + 2];
          const dist = dx !== 0 && dy !== 0 ? Math.SQRT2 : 1;
          const wt = Math.round(
            (GC_GAMMA / dist) *
              (GC_SMOOTH_FLOOR + (1 - GC_SMOOTH_FLOOR) * Math.exp(-beta * (dr * dr + dg * dg + db * db))) *
              GC_SCALE,
          );
          if (wt <= 0) continue;
          if (tq === -1) {
            if (label[q]) graph.addTerminal(t, wt, 0);
            else graph.addTerminal(t, 0, wt);
          } else graph.addEdge(t, tq, wt, wt);
        }
      }
    }
    graph.solve();
    let changed = 0;
    for (let t = 0; t < count; t++) {
      const v = graph.isSource(t) ? 1 : 0;
      if (label[nodes[t]] !== v) changed++;
      label[nodes[t]] = v;
    }
    if (changed < count * 0.002) break;
  }

  // Back to full resolution: free working pixels take the new label, the rest keep EdgeTAM's
  const out = new Uint8Array(kept);
  for (let y = 0; y < h; y++) {
    const ly = ((y / step) | 0) * lw;
    for (let x = 0; x < w; x++) {
      const j = ly + ((x / step) | 0);
      if (free[j] && Math.abs(logit[y * w + x]) < 2) out[y * w + x] = label[j];
    }
  }
  return cleanMaskComponents(out, w, h, posPoints, negPoints);
}

/**
 * Full click refinement for all candidates: band graph cut -> cleanup -> colour guided
 * filter soft edge (image stats computed once on the union crop). Hover never runs this.
 */
function refineCandidatesForClick(
  coarse: Array<{ iou: number; logit: Float32Array; kept: Uint8Array }>,
  w: number,
  h: number,
  posPoints: Array<[number, number]>,
  negPoints: Array<[number, number]>,
): EdgeTamMaskCandidate[] {
  const rgb = cachedGuideRgb;
  const out: EdgeTamMaskCandidate[] = [];
  if (!rgb || cachedWidth !== w || cachedHeight !== h) {
    for (const c of coarse) {
      const prob = new Float32Array(c.logit.length);
      for (let i = 0; i < prob.length; i++) prob[i] = 1 / (1 + Math.exp(-c.logit[i]));
      const pl = buildPayload(c.kept, w, h, c.iou, prob, 0, 0, w, h, null, 2);
      if (pl) out.push(pl);
    }
    return out;
  }

  // Whole-image GrabCut for the candidate shown by default (best IoU) only: fixes large model
  // mistakes the band cannot reach. The other candidates keep the fast band-only path.
  let bestC = -1;
  for (let k = 0; k < coarse.length; k++) if (bestC < 0 || coarse[k].iou > coarse[bestC].iou) bestC = k;
  if (bestC >= 0) {
    const c = coarse[bestC];
    coarse = coarse.slice();
    coarse[bestC] = { ...c, kept: globalGrabCut(c.kept, c.logit, rgb, w, h, posPoints, negPoints) };
  }

  const R = bandRadiusFor(w, h);

  const cut: Array<{ iou: number; hard: Uint8Array; band: Band }> = [];
  const sources: Uint8Array[] = [];
  for (const c of coarse) {
    // Part/Object/Whole are often near-identical: reuse the refined result (saves a full cut)
    let reused = -1;
    for (let s = 0; s < sources.length && reused < 0; s++) {
      if (masksNearlyEqual(sources[s], c.kept, 0.99)) reused = s;
    }
    if (reused >= 0) {
      cut.push({ iou: c.iou, hard: cut[reused].hard, band: cut[reused].band });
      sources.push(c.kept);
      continue;
    }
    let band = buildBand(c.kept, w, h, R);
    if (!band) continue;
    let hard: Uint8Array;
    if (band.count > CUT_NODE_BUDGET && w * h >= HALF_RES_MIN_PIXELS && cachedGuideRgbHalf) {
      // Long outlines (background / whole-frame masks): cut at half resolution, then a thin
      // full-resolution band around the result for the soft edge. Keeps big clicks fast.
      hard = halfResCut(c.kept, c.logit, w, h, R, posPoints, negPoints);
      band = buildBand(hard, w, h, 2) ?? band;
    } else {
      const snapped = bandGraphCut(c.kept, c.logit, rgb, w, h, band, posPoints, negPoints);
      hard = cleanMaskComponents(snapped, w, h, posPoints, negPoints);
    }
    cut.push({ iou: c.iou, hard, band });
    sources.push(c.kept);
  }
  if (cut.length === 0) return out;

  const softCache = new Map<Uint8Array, Float32Array>();
  for (const c of cut) {
    let soft = softCache.get(c.hard);
    if (!soft) {
      soft = colourGuidedAlphaBand(rgb, c.hard, c.band, w, h, COLOUR_GF_R, COLOUR_GF_EPS);
      softCache.set(c.hard, soft);
    }
    const pl = buildPayload(c.hard, w, h, c.iou, soft, 0, 0, w, h, c.band.mask, R + 1);
    if (pl) out.push(pl);
  }
  return out;
}

/** Graph cut on a 2x-downsampled copy of the mask, upsampled back (nearest). */
function halfResCut(
  kept: Uint8Array,
  logit: Float32Array,
  w: number,
  h: number,
  R: number,
  posPoints: Array<[number, number]>,
  negPoints: Array<[number, number]>,
): Uint8Array {
  const hw = Math.ceil(w / 2);
  const hh = Math.ceil(h / 2);
  const keptH = new Uint8Array(hw * hh);
  const logitH = new Float32Array(hw * hh);
  for (let y = 0; y < hh; y++) {
    const y0 = y * 2;
    const y1 = y0 + 1 < h ? y0 + 1 : y0;
    for (let x = 0; x < hw; x++) {
      const x0 = x * 2;
      const x1 = x0 + 1 < w ? x0 + 1 : x0;
      const a = y0 * w + x0;
      const b = y0 * w + x1;
      const c = y1 * w + x0;
      const d = y1 * w + x1;
      const j = y * hw + x;
      logitH[j] = (logit[a] + logit[b] + logit[c] + logit[d]) * 0.25;
      keptH[j] = kept[a] + kept[b] + kept[c] + kept[d] >= 2 ? 1 : 0;
    }
  }
  const half = (pts: Array<[number, number]>) => pts.map(([px, py]) => [px / 2, py / 2] as [number, number]);
  const posH = half(posPoints);
  const negH = half(negPoints);
  const bandH = buildBand(keptH, hw, hh, Math.max(2, Math.round(R / 2)));
  if (!bandH) return kept;
  const snappedH = bandGraphCut(keptH, logitH, cachedGuideRgbHalf!, hw, hh, bandH, posH, negH);
  const hardH = cleanMaskComponents(snappedH, hw, hh, posH, negH);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const src = (y >> 1) * hw;
    const dst = y * w;
    for (let x = 0; x < w; x++) out[dst + x] = hardH[src + (x >> 1)];
  }
  return out;
}

function downsampleRgbHalf(rgb: Float32Array, w: number, h: number): Float32Array {
  const hw = Math.ceil(w / 2);
  const hh = Math.ceil(h / 2);
  const out = new Float32Array(hw * hh * 3);
  for (let y = 0; y < hh; y++) {
    const y0 = y * 2;
    const y1 = y0 + 1 < h ? y0 + 1 : y0;
    for (let x = 0; x < hw; x++) {
      const x0 = x * 2;
      const x1 = x0 + 1 < w ? x0 + 1 : x0;
      const a = (y0 * w + x0) * 3;
      const b = (y0 * w + x1) * 3;
      const c = (y1 * w + x0) * 3;
      const d = (y1 * w + x1) * 3;
      const o = (y * hw + x) * 3;
      for (let k = 0; k < 3; k++) out[o + k] = (rgb[a + k] + rgb[b + k] + rgb[c + k] + rgb[d + k]) * 0.25;
    }
  }
  return out;
}

/** IoU(a, b) >= threshold, with early exit once it can no longer be reached. */
function masksNearlyEqual(a: Uint8Array, b: Uint8Array, threshold: number): boolean {
  let inter = 0;
  let union = 0;
  let diff = 0;
  let total = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== 0) total++;
  const maxDiff = Math.max(0, Math.floor(total * (1 - threshold)));
  for (let i = 0; i < a.length; i++) {
    const x = a[i] !== 0;
    const y = b[i] !== 0;
    if (x || y) {
      union++;
      if (x && y) inter++;
      else if (++diff > maxDiff + 1) return false;
    }
  }
  return union > 0 && inter / union >= threshold;
}

async function handleEncode(imageId: string, dataUrl: string) {
  await ensureLoaded();
  if (!model || !processor) throw new Error('Object Select model not loaded');

  if (cachedImageId === imageId && cachedEmbeddings) {
    postStatus('ready', `EdgeTAM Ready (${activeDevice.toUpperCase()})`);
    self.postMessage({ type: 'encoded', imageId, width: cachedWidth, height: cachedHeight });
    return;
  }

  postStatus('encoding', 'Indexing image for 1-click selection…');
  const decodedImg = await RawImage.fromURL(dataUrl);
  const flat = flattenTransparency(await capImage(decodedImg, 960));
  const rawImage = flat.img;
  cachedSourceAlpha = flat.alpha;
  cachedDetail = null;
  cachedWorkGuide = { w: rawImage.width, h: rawImage.height, rgb: packRgb(rawImage), alpha: flat.alpha };
  if (Math.max(decodedImg.width, decodedImg.height) >= Math.max(rawImage.width, rawImage.height) * DETAIL_MIN_GAIN) {
    const big = await capImage(decodedImg, DETAIL_MAX);
    const flatBig = flat.backdrop ? flattenTransparency(big, flat.backdrop) : { img: big, alpha: null };
    cachedDetail = {
      w: flatBig.img.width,
      h: flatBig.img.height,
      rgb: packRgb(flatBig.img),
      alpha: flatBig.alpha,
    };
  }
  const processed = await processor(rawImage);
  const embeddings = await model.get_image_embeddings({
    pixel_values: processed.pixel_values,
  });

  cachedImageId = imageId;
  cachedEmbeddings = embeddings;
  cachedOriginalSizes = processed.original_sizes;
  cachedReshapedSizes = processed.reshaped_input_sizes;
  cachedWidth = rawImage.width;
  cachedHeight = rawImage.height;

  // Precompute luminance guide & tighter r=2 Guided Filter stats (preserves sharp corners, fingertips & hair crevices)
  cachedGuideLuma = buildGuideLuma(rawImage);
  cachedGuideRgb = buildGuideRgb(rawImage);
  cachedGuideRgbHalf = downsampleRgbHalf(cachedGuideRgb, rawImage.width, rawImage.height);
  scratchNodeIdx = null;
  cachedGuideStatsClick = precomputeGuideStats(cachedGuideLuma, cachedWidth, cachedHeight, 2);
  cachedGuideStatsHover = cachedGuideStatsClick;

  postStatus('ready', `EdgeTAM Ready (${activeDevice.toUpperCase()})`);
  self.postMessage({ type: 'encoded', imageId, width: cachedWidth, height: cachedHeight });
}

// Local encodings never replace the full-photo embeddings used by manual selection.
async function predictMasks(
  points: PointPrompt[],
  box: BoxPrompt | undefined,
  cachedWidth: number,
  cachedHeight: number,
  cachedEmbeddings: Record<string, Tensor>,
  cachedOriginalSizes: [number, number][],
  cachedReshapedSizes: [number, number][],
) {
  if (!model || !processor) throw new Error('Missing segmentation engine');
  // Convert normalized 0..1 coordinates to original image pixel space
  const pxPoints = points.map((p) => [
    Math.max(0, Math.min(cachedWidth - 1, p.x * cachedWidth)),
    Math.max(0, Math.min(cachedHeight - 1, p.y * cachedHeight)),
  ]);
  const labels = points.map((p) => BigInt(p.label));

  const prompt: Record<string, unknown> = {};
  if (points.length > 0) {
    prompt.input_points = processor.reshape_input_points([[pxPoints]], cachedOriginalSizes, cachedReshapedSizes);
    prompt.input_labels = new Tensor('int64', BigInt64Array.from(labels), [1, 1, labels.length]);
  }
  // Box corners in image pixels, ordered so x0 < x1 and y0 < y1
  let pxBox: [number, number, number, number] | null = null;
  if (box) {
    const bx0 = Math.max(0, Math.min(1, Math.min(box.x0, box.x1))) * cachedWidth;
    const by0 = Math.max(0, Math.min(1, Math.min(box.y0, box.y1))) * cachedHeight;
    const bx1 = Math.max(0, Math.min(1, Math.max(box.x0, box.x1))) * cachedWidth;
    const by1 = Math.max(0, Math.min(1, Math.max(box.y0, box.y1))) * cachedHeight;
    pxBox = [bx0, by0, bx1, by1];
    prompt.input_boxes = processor.reshape_input_points([[pxBox]], cachedOriginalSizes, cachedReshapedSizes, true);
  }

  const outputs = await model({
    ...cachedEmbeddings,
    ...prompt,
  });

  const postMasks = await processor.post_process_masks(outputs.pred_masks, cachedOriginalSizes, cachedReshapedSizes, {
    binarize: false,
  });

  const maskTensor = postMasks[0]; // [1, 3, H, W] float32 upscaled logits
  const maskLogits = maskTensor.data as Float32Array;
  const dims = maskTensor.dims;
  const numMasks = dims[dims.length - 3] ?? 3;
  const mh = dims[dims.length - 2] ?? cachedHeight;
  const mw = dims[dims.length - 1] ?? cachedWidth;
  const planeSize = mw * mh;

  return { outputs, pxPoints, pxBox, maskLogits, mw, mh, numMasks, planeSize };
}

async function predictDetail(url: string, points: PointPrompt[], box?: BoxPrompt) {
  if (!model || !processor) return [];
  const { img, alpha } = flattenTransparency(await RawImage.fromURL(url));
  const input = await processor(img);
  const local = await model.get_image_embeddings({ pixel_values: input.pixel_values });
  try {
    const { outputs, maskLogits, mw, mh, numMasks, planeSize } = await predictMasks(
      points,
      box,
      img.width,
      img.height,
      local,
      input.original_sizes,
      input.reshaped_input_sizes,
    );
    const scores = outputs.iou_scores.data as Float32Array;
    const candidates = [];
    for (let m = 0; m < numMasks; m++) {
      let left = mw,
        top = mh,
        right = -1,
        bottom = -1,
        pixelCount = 0;
      const offset = m * planeSize;
      for (let j = 0; j < planeSize; j++) {
        if (maskLogits[offset + j] <= 0 || (alpha && alpha[j] < 8)) continue;
        const x = j % mw,
          y = Math.floor(j / mw);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
        pixelCount++;
      }
      if (!pixelCount) continue;
      const width = right - left + 1,
        height = bottom - top + 1;
      const data = new Uint8Array(width * height);
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const j = (top + y) * mw + left + x;
          const coverage = Math.max(0, Math.min(1, 0.5 + maskLogits[offset + j]));
          data[y * width + x] = Math.round(coverage * (alpha?.[j] ?? 255));
        }
      candidates.push({
        nx: left / mw,
        ny: top / mh,
        nw: width / mw,
        nh: height / mh,
        width,
        height,
        pixelCount,
        alpha: data,
        iou: Number(scores[m] ?? 0),
      });
    }
    return candidates;
  } finally {
    for (const tensor of Object.values(local)) tensor.dispose();
  }
}

async function runDecode(
  points: PointPrompt[],
  isHover: boolean,
  box?: BoxPrompt,
): Promise<{ candidates: EdgeTamMaskCandidate[]; bestIndex: number; w: number; h: number }> {
  if (!model || !processor || !cachedEmbeddings || !cachedOriginalSizes || !cachedReshapedSizes) {
    return { candidates: [], bestIndex: 0, w: cachedWidth, h: cachedHeight };
  }
  const { outputs, pxPoints, pxBox, maskLogits, mw, mh, numMasks, planeSize } = await predictMasks(
    points,
    box,
    cachedWidth,
    cachedHeight,
    cachedEmbeddings,
    cachedOriginalSizes,
    cachedReshapedSizes,
  );

  // A box on its own means "the object inside this box": nothing far outside it may be selected.
  if (pxBox && points.length === 0) {
    const sx = mw / cachedWidth;
    const sy = mh / cachedHeight;
    const margin = Math.max(4, 0.04 * Math.max((pxBox[2] - pxBox[0]) * sx, (pxBox[3] - pxBox[1]) * sy));
    const x0 = Math.floor(pxBox[0] * sx - margin);
    const y0 = Math.floor(pxBox[1] * sy - margin);
    const x1 = Math.ceil(pxBox[2] * sx + margin);
    const y1 = Math.ceil(pxBox[3] * sy + margin);
    for (let m = 0; m < numMasks; m++) {
      const off = m * planeSize;
      for (let y = 0; y < mh; y++) {
        const inY = y >= y0 && y <= y1;
        const row = off + y * mw;
        for (let x = 0; x < mw; x++) {
          if (inY && x >= x0 && x <= x1) continue;
          if (maskLogits[row + x] > -20) maskLogits[row + x] = -20;
        }
      }
    }
  }

  const posPoints: Array<[number, number]> = [];
  const negPoints: Array<[number, number]> = [];
  for (let i = 0; i < points.length; i++) {
    const pt: [number, number] = [pxPoints[i][0], pxPoints[i][1]];
    if (points[i].label === 1) posPoints.push(pt);
    else negPoints.push(pt);
  }

  const iouData = outputs.iou_scores.data as Float32Array;
  let rawCandidates: EdgeTamMaskCandidate[] = [];
  const t0 = performance.now();

  const coarse: Array<{ iou: number; logit: Float32Array; refined: Float32Array; kept: Uint8Array }> = [];
  for (let m = 0; m < numMasks; m++) {
    const iou = Number(iouData[m] ?? 0);
    const c = coarseMask(maskLogits, m * planeSize, mw, mh, posPoints, negPoints, isHover);
    if (c) coarse.push({ iou, ...c });
  }

  if (isHover) {
    // Hover: fast path only (luma guided filter + cleanup), keeps the preview at full frame rate
    for (const c of coarse) {
      const pl = buildPayload(c.kept, mw, mh, c.iou, c.refined, 0, 0, mw, mh, null, 2);
      if (pl) rawCandidates.push(pl);
    }
  } else {
    // Click: narrow-band graph cut edge snap + colour guided filter soft edge
    rawCandidates = refineCandidatesForClick(coarse, mw, mh, posPoints, negPoints);
    console.debug(
      `[EdgeTAM] click refine ${(performance.now() - t0).toFixed(1)}ms for ${coarse.length} masks @ ${mw}x${mh}`,
    );
  }

  // Sort from smallest area (Fine Part) -> medium (Object) -> largest (Whole)
  rawCandidates.sort((a, b) => a.pixelCount - b.pixelCount);

  let bestIndex = 0;
  let bestIou = -Infinity;
  for (let i = 0; i < rawCandidates.length; i++) {
    const score = promptScore(rawCandidates[i], mw, mh, posPoints, negPoints);
    if (score > bestIou) {
      bestIou = score;
      bestIndex = i;
    }
  }

  return { candidates: rawCandidates, bestIndex, w: mw, h: mh };
}

// ---------------------------------------------------------------------------------------
// Full-resolution edge pass. The selection is computed at <= 960 px; scaling that mask up to
// a 24 MP photo blurs the edge over several pixels and loses hair. Here the finished mask is
// upsampled to the detail copy (<= DETAIL_MAX px) and a colour guided filter (He et al.)
// re-fits it to the detail image, only in tiles that touch the edge strip, so the cost
// follows the outline length rather than the photo size.
// ---------------------------------------------------------------------------------------

const DETAIL_MAX = 2560;
/** Only worth it when the photo is at least this much larger than the working copy. */
const DETAIL_MIN_GAIN = 1.5;
const DETAIL_TILE = 64;
const DETAIL_EPS = 6e-4;

function packRgb(img: RawImage): Uint8Array {
  const n = img.width * img.height;
  const ch = img.channels;
  const data = img.data as Uint8Array;
  const out = new Uint8Array(n * 3);
  if (ch === 3) {
    out.set(data.subarray(0, n * 3));
  } else if (ch >= 3) {
    for (let i = 0, p = 0, o = 0; i < n; i++, p += ch, o += 3) {
      out[o] = data[p];
      out[o + 1] = data[p + 1];
      out[o + 2] = data[p + 2];
    }
  } else {
    for (let i = 0, o = 0; i < n; i++, o += 3) out[o] = out[o + 1] = out[o + 2] = data[i];
  }
  return out;
}

let detailScratch: Float64Array | null = null;

function refineToDetail(p: EdgeTamMaskCandidate, workW: number): EdgeTamMaskCandidate {
  const d = cachedDetail;
  if (!d || p.width < 2 || p.height < 2) return p;
  const s = d.w / workW; // detail px per working px
  const r = Math.max(2, Math.round(s * 1.25));

  // Detail crop, grown by one working pixel so the edge can move outward
  const x0 = Math.max(0, Math.floor((p.nx - 1 / workW) * d.w));
  const y0 = Math.max(0, Math.floor((p.ny - p.nh / p.height) * d.h));
  const x1 = Math.min(d.w, Math.ceil((p.nx + p.nw + 1 / workW) * d.w));
  const y1 = Math.min(d.h, Math.ceil((p.ny + p.nh + p.nh / p.height) * d.h));
  const cw = x1 - x0;
  const ch = y1 - y0;
  if (cw < 4 || ch < 4) return p;

  // Bilinear lookup of the working mask at detail pixels (clamped at the mask's crop)
  const A = p.alpha;
  const pw = p.width;
  const fx = pw / (p.nw * d.w);
  const fy = p.height / (p.nh * d.h);
  const offX = x0 + 0.5 - p.nx * d.w;
  const offY = y0 + 0.5 - p.ny * d.h;
  const sx0 = new Int32Array(cw);
  const sx1 = new Int32Array(cw);
  const swx = new Float32Array(cw);
  for (let x = 0; x < cw; x++) {
    const u = (x + offX) * fx - 0.5;
    const ui = Math.floor(u);
    sx0[x] = Math.max(0, Math.min(pw - 1, ui));
    sx1[x] = Math.max(0, Math.min(pw - 1, ui + 1));
    swx[x] = Math.max(0, Math.min(1, u - ui));
  }
  const sy0 = new Int32Array(ch);
  const sy1 = new Int32Array(ch);
  const swy = new Float32Array(ch);
  for (let y = 0; y < ch; y++) {
    const v = (y + offY) * fy - 0.5;
    const vi = Math.floor(v);
    sy0[y] = Math.max(0, Math.min(p.height - 1, vi)) * pw;
    sy1[y] = Math.max(0, Math.min(p.height - 1, vi + 1)) * pw;
    swy[y] = Math.max(0, Math.min(1, v - vi));
  }
  const qAt = (x: number, y: number): number => {
    const r0 = sy0[y];
    const r1 = sy1[y];
    const a = A[r0 + sx0[x]] + (A[r0 + sx1[x]] - A[r0 + sx0[x]]) * swx[x];
    const b = A[r1 + sx0[x]] + (A[r1 + sx1[x]] - A[r1 + sx0[x]]) * swx[x];
    return (a + (b - a) * swy[y]) / 255;
  };

  // Tiles near a soft or changing working pixel need the filter; the rest are flat
  const T = DETAIL_TILE;
  const tw = Math.ceil(cw / T);
  const th = Math.ceil(ch / T);
  const edgeTile = new Uint8Array(tw * th);
  const pad = r + 2;
  for (let v = 0; v < p.height; v++) {
    const row = v * pw;
    for (let u = 0; u < pw; u++) {
      const a = A[row + u];
      const inn = a >= 128;
      const soft = a > 2 && a < 253;
      const right = u + 1 < pw && inn !== A[row + u + 1] >= 128;
      const down = v + 1 < p.height && inn !== A[row + pw + u] >= 128;
      if (!soft && !right && !down) continue;
      // Detail pixels whose bilinear lookup touches working pixels u..u+1, v..v+1
      const xa = Math.floor((u - 0.5) / fx - offX) - pad;
      const xb = Math.ceil((u + 2.5) / fx - offX) + pad;
      const ya = Math.floor((v - 0.5) / fy - offY) - pad;
      const yb = Math.ceil((v + 2.5) / fy - offY) + pad;
      const ta = Math.max(0, Math.floor(xa / T));
      const tb = Math.min(tw - 1, Math.floor(xb / T));
      const tc = Math.max(0, Math.floor(ya / T));
      const td = Math.min(th - 1, Math.floor(yb / T));
      for (let ty = tc; ty <= td; ty++) for (let tx = ta; tx <= tb; tx++) edgeTile[ty * tw + tx] = 1;
    }
  }

  const a8 = new Uint8Array(cw * ch);
  const ext = T + 4 * r + 2;
  const plane = (ext + 1) * (ext + 1);
  if (!detailScratch || detailScratch.length < plane * 13) detailScratch = new Float64Array(plane * 13);
  const S = detailScratch;
  const coef = new Float32Array((T + 2 * r) * (T + 2 * r) * 4);
  const qE = new Float32Array(ext * ext);
  const edgeE = new Uint8Array(ext * ext);
  const stripE = new Uint8Array(ext * ext);
  const tmpE = new Uint8Array(ext * ext);
  const rgb = d.rgb;
  const k255 = 1 / 255;

  for (let ty = 0; ty < th; ty++) {
    const ty0 = ty * T;
    const ty1 = Math.min(ch, ty0 + T);
    for (let tx = 0; tx < tw; tx++) {
      const tx0 = tx * T;
      const tx1 = Math.min(cw, tx0 + T);
      if (!edgeTile[ty * tw + tx]) {
        const v = Math.round(qAt((tx0 + tx1) >> 1, (ty0 + ty1) >> 1) * 255);
        if (v > 2) for (let y = ty0; y < ty1; y++) a8.fill(v, y * cw + tx0, y * cw + tx1);
        continue;
      }

      // E: input region (tile +- 2r); the strip and filter coefficients need tile +- r
      const ex0 = Math.max(0, tx0 - 2 * r);
      const ey0 = Math.max(0, ty0 - 2 * r);
      const ex1 = Math.min(cw, tx1 + 2 * r);
      const ey1 = Math.min(ch, ty1 + 2 * r);
      const ew = ex1 - ex0;
      const eh = ey1 - ey0;
      let any = false;
      for (let y = 0; y < eh; y++) {
        for (let x = 0; x < ew; x++) {
          const q = qAt(ex0 + x, ey0 + y);
          qE[y * ew + x] = q;
          const e = q > 0.02 && q < 0.98 ? 1 : 0;
          edgeE[y * ew + x] = e;
          if (e) any = true;
        }
      }
      if (!any) {
        for (let y = ty0; y < ty1; y++) {
          const qrow = (y - ey0) * ew - ex0;
          for (let x = tx0; x < tx1; x++) a8[y * cw + x] = Math.round(qE[qrow + x] * 255);
        }
        continue;
      }
      dilateSquare(edgeE.subarray(0, ew * eh), ew, eh, r, tmpE.subarray(0, ew * eh), stripE.subarray(0, ew * eh));

      const iw = ew + 1;
      // Integral images of I, p, I*I (6), I*p (3) over E: 13 planes
      for (let c = 0; c < 13; c++) S.fill(0, c * plane, c * plane + iw);
      for (let y = 0; y < eh; y++) {
        const base = (y + 1) * iw;
        for (let c = 0; c < 13; c++) S[c * plane + base] = 0;
        let a0 = 0,
          a1 = 0,
          a2 = 0,
          a3 = 0,
          a4 = 0,
          a5 = 0,
          a6 = 0,
          a7 = 0,
          a8s = 0,
          a9 = 0,
          a10 = 0,
          a11 = 0,
          a12 = 0;
        const grow = (y0 + ey0 + y) * d.w + x0 + ex0;
        const qrow = y * ew;
        for (let x = 0; x < ew; x++) {
          const g = (grow + x) * 3;
          const R = rgb[g] * k255;
          const G = rgb[g + 1] * k255;
          const B = rgb[g + 2] * k255;
          const P = qE[qrow + x];
          a0 += R;
          a1 += G;
          a2 += B;
          a3 += P;
          a4 += R * R;
          a5 += R * G;
          a6 += R * B;
          a7 += G * G;
          a8s += G * B;
          a9 += B * B;
          a10 += R * P;
          a11 += G * P;
          a12 += B * P;
          const o = base + x + 1;
          const up = o - iw;
          S[o] = S[up] + a0;
          S[plane + o] = S[plane + up] + a1;
          S[2 * plane + o] = S[2 * plane + up] + a2;
          S[3 * plane + o] = S[3 * plane + up] + a3;
          S[4 * plane + o] = S[4 * plane + up] + a4;
          S[5 * plane + o] = S[5 * plane + up] + a5;
          S[6 * plane + o] = S[6 * plane + up] + a6;
          S[7 * plane + o] = S[7 * plane + up] + a7;
          S[8 * plane + o] = S[8 * plane + up] + a8s;
          S[9 * plane + o] = S[9 * plane + up] + a9;
          S[10 * plane + o] = S[10 * plane + up] + a10;
          S[11 * plane + o] = S[11 * plane + up] + a11;
          S[12 * plane + o] = S[12 * plane + up] + a12;
        }
      }
      const box = (c: number, xa: number, ya: number, xb: number, yb: number): number => {
        const o = c * plane;
        return S[o + yb * iw + xb] - S[o + ya * iw + xb] - S[o + yb * iw + xa] + S[o + ya * iw + xa];
      };

      const cx0 = Math.max(0, tx0 - r);
      const cy0 = Math.max(0, ty0 - r);
      const cx1 = Math.min(cw, tx1 + r);
      const cy1 = Math.min(ch, ty1 + r);
      const ccw = cx1 - cx0;
      for (let y = cy0; y < cy1; y++) {
        const ya = Math.max(ey0, y - r) - ey0;
        const yb = Math.min(ey1, y + r + 1) - ey0;
        for (let x = cx0; x < cx1; x++) {
          const xa = Math.max(ex0, x - r) - ex0;
          const xb = Math.min(ex1, x + r + 1) - ex0;
          const inv = 1 / ((yb - ya) * (xb - xa));
          const mR = box(0, xa, ya, xb, yb) * inv;
          const mG = box(1, xa, ya, xb, yb) * inv;
          const mB = box(2, xa, ya, xb, yb) * inv;
          const mP = box(3, xa, ya, xb, yb) * inv;
          const a = box(4, xa, ya, xb, yb) * inv - mR * mR + DETAIL_EPS;
          const bq = box(5, xa, ya, xb, yb) * inv - mR * mG;
          const c = box(6, xa, ya, xb, yb) * inv - mR * mB;
          const dd = box(7, xa, ya, xb, yb) * inv - mG * mG + DETAIL_EPS;
          const e = box(8, xa, ya, xb, yb) * inv - mG * mB;
          const f = box(9, xa, ya, xb, yb) * inv - mB * mB + DETAIL_EPS;
          const cr = box(10, xa, ya, xb, yb) * inv - mR * mP;
          const cg = box(11, xa, ya, xb, yb) * inv - mG * mP;
          const cb = box(12, xa, ya, xb, yb) * inv - mB * mP;
          const cRR = dd * f - e * e;
          const cRG = c * e - bq * f;
          const cRB = bq * e - c * dd;
          const cGG = a * f - c * c;
          const cGB = bq * c - a * e;
          const cBB = a * dd - bq * bq;
          const det = a * cRR + bq * cRG + c * cRB;
          const id = det > 1e-20 ? 1 / det : 0;
          const ar = (cRR * cr + cRG * cg + cRB * cb) * id;
          const ag = (cRG * cr + cGG * cg + cGB * cb) * id;
          const ab = (cRB * cr + cGB * cg + cBB * cb) * id;
          const o = ((y - cy0) * ccw + (x - cx0)) * 4;
          coef[o] = ar;
          coef[o + 1] = ag;
          coef[o + 2] = ab;
          coef[o + 3] = mP - ar * mR - ag * mG - ab * mB;
        }
      }

      // Output = window mean of the coefficients applied to the detail pixel (strip only)
      for (let y = ty0; y < ty1; y++) {
        const ya = Math.max(cy0, y - r);
        const yb = Math.min(cy1, y + r + 1);
        const erow = (y - ey0) * ew - ex0;
        for (let x = tx0; x < tx1; x++) {
          if (!stripE[erow + x]) {
            a8[y * cw + x] = Math.round(qE[erow + x] * 255);
            continue;
          }
          const xa = Math.max(cx0, x - r);
          const xb = Math.min(cx1, x + r + 1);
          let s0 = 0,
            s1 = 0,
            s2 = 0,
            s3 = 0;
          for (let yy = ya; yy < yb; yy++) {
            let o = ((yy - cy0) * ccw + (xa - cx0)) * 4;
            for (let xx = xa; xx < xb; xx++, o += 4) {
              s0 += coef[o];
              s1 += coef[o + 1];
              s2 += coef[o + 2];
              s3 += coef[o + 3];
            }
          }
          const inv = 1 / ((yb - ya) * (xb - xa));
          const g = ((y0 + y) * d.w + x0 + x) * 3;
          const v = (s0 * rgb[g] * k255 + s1 * rgb[g + 1] * k255 + s2 * rgb[g + 2] * k255) * inv + s3 * inv;
          a8[y * cw + x] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
        }
      }
    }
  }

  // Source transparency, drop faint pixels, tight crop
  const sa = d.alpha;
  let minX = cw,
    minY = ch,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < ch; y++) {
    const row = y * cw;
    const srow = (y0 + y) * d.w + x0;
    let first = -1;
    let last = -1;
    for (let x = 0; x < cw; x++) {
      let v = a8[row + x];
      if (!v) continue;
      if (sa) {
        v = Math.round((v * sa[srow + x]) / 255);
      }
      if (v <= 2) {
        a8[row + x] = 0;
        continue;
      }
      a8[row + x] = v;
      if (first < 0) first = x;
      last = x;
    }
    if (first < 0) continue;
    if (first < minX) minX = first;
    if (last > maxX) maxX = last;
    if (y < minY) minY = y;
    maxY = y;
  }
  if (maxX < 0) return p;
  const ow = maxX - minX + 1;
  const oh = maxY - minY + 1;
  const alpha = new Uint8Array(ow * oh);
  for (let y = 0; y < oh; y++) alpha.set(a8.subarray((minY + y) * cw + minX, (minY + y) * cw + minX + ow), y * ow);
  return {
    iou: p.iou,
    pixelCount: p.pixelCount,
    nx: (x0 + minX) / d.w,
    ny: (y0 + minY) / d.h,
    nw: ow / d.w,
    nh: oh / d.h,
    width: ow,
    height: oh,
    alpha,
    displayScale: 1 / s,
  };
}

// ---------------------------------------------------------------------------------------
// Edge matting (hair, fur, fuzzy edges). A band around the selection edge is treated as
// "unsure". Smooth foreground and background colour fields are filled in from the sure
// pixels on either side (pull-push), and each unsure pixel's alpha is where its colour sits
// between the two. Where the two colours are too alike to tell apart, the existing edge is
// kept. Specks not connected to the object are dropped, so textured backgrounds stay clean.
// ---------------------------------------------------------------------------------------

/** Unsure band half-width as a fraction of the object's size, in guide pixels. */
const MATTE_BAND_FRAC = 0.012;
const MATTE_BAND_MIN = 3;
const MATTE_BAND_MAX = 24;
/** Foreground/background colour distance (0..1 RGB) below which matting isn't trusted. */
const MATTE_MIN_SEP = 0.05;
const MATTE_FULL_SEP = 0.15;
/** Alpha below this (after matting) is treated as background; above 1 - this as solid. */
const MATTE_CLIP = 0.06;
/**
 * Colour variation within this many standard deviations of a side's local spread counts as that
 * side: stricter for the background (wall texture must not read as hair) than for the object.
 */
const MATTE_NOISE_BG = 2.0;
const MATTE_NOISE_FG = 1.0;

/** out = src dilated by a (2r+1) square; tmp is scratch of the same size. */
function dilateSquare(src: Uint8Array, w: number, h: number, r: number, tmp: Uint8Array, out: Uint8Array): void {
  tmp.fill(0);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let last = -1e9;
    for (let x = 0; x < w; x++) {
      if (src[row + x]) last = x;
      if (x - last <= r) tmp[row + x] = 1;
    }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) {
      if (src[row + x]) last = x;
      if (last - x <= r) tmp[row + x] = 1;
    }
  }
  out.fill(0);
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) {
      if (tmp[y * w + x]) last = y;
      if (y - last <= r) out[y * w + x] = 1;
    }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) {
      if (tmp[y * w + x]) last = y;
      if (last - y <= r) out[y * w + x] = 1;
    }
  }
}

/**
 * Pull-push fill: given colour sums (3ch) and sample counts on a grid, returns a smooth
 * colour everywhere, close to the nearest samples. Null if there are no samples at all.
 */
function pullPush(sum: Float32Array, cnt: Float32Array, w: number, h: number, nch = 3): Float32Array | null {
  const S: Float32Array[] = [sum];
  const W: Float32Array[] = [cnt];
  const dims: [number, number][] = [[w, h]];
  while (dims[dims.length - 1][0] > 1 || dims[dims.length - 1][1] > 1) {
    const [pw, ph] = dims[dims.length - 1];
    const ps = S[S.length - 1];
    const pc = W[W.length - 1];
    const nw = Math.max(1, (pw + 1) >> 1);
    const nh = Math.max(1, (ph + 1) >> 1);
    const ns = new Float32Array(nw * nh * nch);
    const nc = new Float32Array(nw * nh);
    for (let y = 0; y < ph; y++) {
      const nrow = (y >> 1) * nw;
      for (let x = 0; x < pw; x++) {
        const i = y * pw + x;
        const c = pc[i];
        if (!c) continue;
        const j = nrow + (x >> 1);
        nc[j] += c;
        for (let k = 0; k < nch; k++) ns[j * nch + k] += ps[i * nch + k];
      }
    }
    S.push(ns);
    W.push(nc);
    dims.push([nw, nh]);
  }
  const top = W.length - 1;
  if (!W[top][0]) return null;
  let col = new Float32Array(nch);
  for (let k = 0; k < nch; k++) col[k] = S[top][k] / W[top][0];
  const LAMBDA = 0.5;
  for (let k = top - 1; k >= 0; k--) {
    const [lw, lh] = dims[k];
    const [uw, uh] = dims[k + 1];
    const ls = S[k];
    const lc = W[k];
    const next = new Float32Array(lw * lh * nch);
    for (let y = 0; y < lh; y++) {
      const v = Math.max(0, Math.min(uh - 1, (y + 0.5) / 2 - 0.5));
      const v0 = Math.floor(v);
      const v1 = Math.min(uh - 1, v0 + 1);
      const fy = v - v0;
      for (let x = 0; x < lw; x++) {
        const u = Math.max(0, Math.min(uw - 1, (x + 0.5) / 2 - 0.5));
        const u0 = Math.floor(u);
        const u1 = Math.min(uw - 1, u0 + 1);
        const fx = u - u0;
        const i00 = (v0 * uw + u0) * nch;
        const i01 = (v0 * uw + u1) * nch;
        const i10 = (v1 * uw + u0) * nch;
        const i11 = (v1 * uw + u1) * nch;
        const i = y * lw + x;
        const c = lc[i];
        for (let ch = 0; ch < nch; ch++) {
          const a = col[i00 + ch] + (col[i01 + ch] - col[i00 + ch]) * fx;
          const b = col[i10 + ch] + (col[i11 + ch] - col[i10 + ch]) * fx;
          const parent = a + (b - a) * fy;
          next[i * nch + ch] = c ? (ls[i * nch + ch] + LAMBDA * parent) / (c + LAMBDA) : parent;
        }
      }
    }
    col = next;
  }
  return col;
}

function matteEdges(p: EdgeTamMaskCandidate, g: DetailGuide): EdgeTamMaskCandidate {
  if (p.width < 4 || p.height < 4) return p;
  const K = Math.max(
    MATTE_BAND_MIN,
    Math.min(MATTE_BAND_MAX, Math.round(Math.max(p.width, p.height) * MATTE_BAND_FRAC)),
  );
  const R = K + Math.max(2, Math.round(K / 2)); // band + ring of sure pixels sampled for colour
  const px0 = Math.round(p.nx * g.w);
  const py0 = Math.round(p.ny * g.h);
  const X0 = Math.max(0, px0 - R - 1);
  const Y0 = Math.max(0, py0 - R - 1);
  const X1 = Math.min(g.w, px0 + p.width + R + 1);
  const Y1 = Math.min(g.h, py0 + p.height + R + 1);
  const W = X1 - X0;
  const H = Y1 - Y0;
  const n = W * H;

  // The mask in the grown crop
  const a8 = new Uint8Array(n);
  const ox = px0 - X0;
  const oy = py0 - Y0;
  const copyW = Math.min(p.width, W - ox);
  for (let y = 0; y < p.height && oy + y < H; y++) {
    a8.set(p.alpha.subarray(y * p.width, y * p.width + copyW), (oy + y) * W + ox);
  }

  // Distance (8-connected steps) from the inside/outside boundary, out to R, by BFS
  const dist = new Uint8Array(n).fill(255);
  let queue = new Int32Array(Math.max(1024, (p.width + p.height) * 8));
  let qn = 0;
  const push = (i: number) => {
    if (qn === queue.length) {
      const bigger = new Int32Array(queue.length * 2);
      bigger.set(queue);
      queue = bigger;
    }
    queue[qn++] = i;
  };
  const ys = Math.max(0, oy - 1);
  const ye = Math.min(H - 1, oy + p.height);
  const xs = Math.max(0, ox - 1);
  const xe = Math.min(W - 1, ox + copyW);
  for (let y = ys; y <= ye; y++) {
    const row = y * W;
    for (let x = xs; x <= xe; x++) {
      const i = row + x;
      const inn = a8[i] >= 128;
      if (x < W - 1 && inn !== a8[i + 1] >= 128) {
        if (dist[i]) {
          dist[i] = 0;
          push(i);
        }
        if (dist[i + 1]) {
          dist[i + 1] = 0;
          push(i + 1);
        }
      }
      if (y < H - 1 && inn !== a8[i + W] >= 128) {
        if (dist[i]) {
          dist[i] = 0;
          push(i);
        }
        if (dist[i + W]) {
          dist[i + W] = 0;
          push(i + W);
        }
      }
    }
  }
  if (!qn) return p;
  for (let h = 0; h < qn; h++) {
    const i = queue[h];
    const d = dist[i] + 1;
    if (d > R) continue;
    const x = i % W;
    const y = (i - x) / W;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= H) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= W) continue;
        const j = yy * W + xx;
        if (dist[j] !== 255) continue;
        dist[j] = d;
        push(j);
      }
    }
  }
  // queue[0..qn) now lists every pixel within R, nearest first; those within K are unsure

  // Sure-colour samples from the ring (K, R], on a coarse grid, filled in by pull-push
  const G = K >= 12 ? 4 : K >= 6 ? 2 : 1;
  const gw = Math.ceil(W / G);
  const gh = Math.ceil(H / G);
  // Per cell: r, g, b and |rgb|^2 (for the local colour spread, i.e. texture/noise level)
  const fS = new Float32Array(gw * gh * 4);
  const fC = new Float32Array(gw * gh);
  const bS = new Float32Array(gw * gh * 4);
  const bC = new Float32Array(gw * gh);
  const rgb = g.rgb;
  const k255 = 1 / 255;
  let bandEnd = 0;
  for (let h = 0; h < qn; h++) {
    const i = queue[h];
    if (dist[i] <= K) {
      bandEnd = h + 1;
      continue;
    }
    const x = i % W;
    const y = (i - x) / W;
    const gi = ((Y0 + y) * g.w + X0 + x) * 3;
    const j = ((y / G) | 0) * gw + ((x / G) | 0);
    const cr = rgb[gi] * k255;
    const cg = rgb[gi + 1] * k255;
    const cb = rgb[gi + 2] * k255;
    const sum = a8[i] >= 128 ? fS : bS;
    (a8[i] >= 128 ? fC : bC)[j]++;
    sum[j * 4] += cr;
    sum[j * 4 + 1] += cg;
    sum[j * 4 + 2] += cb;
    sum[j * 4 + 3] += cr * cr + cg * cg + cb * cb;
  }
  const F = pullPush(fS, fC, gw, gh, 4);
  const B = pullPush(bS, bC, gw, gh, 4);
  if (!F || !B) return p;

  // Alpha from each unsure pixel's position between its local fg and bg colours. Variation
  // within the local spread of either side (wall texture, hair highlights) counts as that side.
  const prior = new Uint8Array(bandEnd);
  const sa = g.alpha;
  const sepSpan = 1 / (MATTE_FULL_SEP - MATTE_MIN_SEP);
  const clipSpan = 1 / (1 - 2 * MATTE_CLIP);
  const invG = 1 / G;
  for (let h = 0; h < bandEnd; h++) {
    const i = queue[h];
    prior[h] = a8[i];
    const x = i % W;
    const y = (i - x) / W;
    const u = Math.max(0, Math.min(gw - 1, (x + 0.5) * invG - 0.5));
    const v = Math.max(0, Math.min(gh - 1, (y + 0.5) * invG - 0.5));
    const u0 = u | 0;
    const v0 = v | 0;
    const u1 = Math.min(gw - 1, u0 + 1);
    const v1 = Math.min(gh - 1, v0 + 1);
    const fx = u - u0;
    const fy = v - v0;
    const w00 = (1 - fx) * (1 - fy);
    const w01 = fx * (1 - fy);
    const w10 = (1 - fx) * fy;
    const w11 = fx * fy;
    const c00 = (v0 * gw + u0) * 4;
    const c01 = (v0 * gw + u1) * 4;
    const c10 = (v1 * gw + u0) * 4;
    const c11 = (v1 * gw + u1) * 4;
    const br = B[c00] * w00 + B[c01] * w01 + B[c10] * w10 + B[c11] * w11;
    const bg = B[c00 + 1] * w00 + B[c01 + 1] * w01 + B[c10 + 1] * w10 + B[c11 + 1] * w11;
    const bb = B[c00 + 2] * w00 + B[c01 + 2] * w01 + B[c10 + 2] * w10 + B[c11 + 2] * w11;
    const fr = F[c00] * w00 + F[c01] * w01 + F[c10] * w10 + F[c11] * w11;
    const fg = F[c00 + 1] * w00 + F[c01 + 1] * w01 + F[c10 + 1] * w10 + F[c11 + 1] * w11;
    const fb = F[c00 + 2] * w00 + F[c01 + 2] * w01 + F[c10 + 2] * w10 + F[c11 + 2] * w11;
    const f2 = F[c00 + 3] * w00 + F[c01 + 3] * w01 + F[c10 + 3] * w10 + F[c11 + 3] * w11;
    const b2 = B[c00 + 3] * w00 + B[c01 + 3] * w01 + B[c10 + 3] * w10 + B[c11 + 3] * w11;
    const dr = fr - br;
    const dg = fg - bg;
    const db = fb - bb;
    const dd = dr * dr + dg * dg + db * db;
    const sep = Math.sqrt(dd);
    let conf = (sep - MATTE_MIN_SEP) * sepSpan;
    if (conf <= 0) continue;
    if (conf > 1) conf = 1;
    const gi = ((Y0 + y) * g.w + X0 + x) * 3;
    const cr = rgb[gi] * k255 - br;
    const cg = rgb[gi + 1] * k255 - bg;
    const cb = rgb[gi + 2] * k255 - bb;
    let am = (cr * dr + cg * dg + cb * db) / dd;
    am = am < 0 ? 0 : am > 1 ? 1 : am;
    const sigB = Math.sqrt(Math.max(0, b2 - br * br - bg * bg - bb * bb));
    const sigF = Math.sqrt(Math.max(0, f2 - fr * fr - fg * fg - fb * fb));
    const lo = Math.min(0.6, (MATTE_NOISE_BG * sigB) / sep);
    const hi = Math.max(lo + 0.1, 1 - Math.min(0.45, (MATTE_NOISE_FG * sigF) / sep));
    const amN = (am - lo) / (hi - lo);
    // Colours off the fg-bg line (a third colour, e.g. a shadow) aren't explained by mixing
    const er = cr - am * dr;
    const eg = cg - am * dg;
    const eb = cb - am * db;
    const off = Math.sqrt(er * er + eg * eg + eb * eb) / (sep + 0.03);
    conf *= Math.max(0, Math.min(1, 1 - (off - 0.3) * 2));
    if (conf <= 0) continue;
    const pr = prior[h] / 255;
    const at = amN < 0 ? 0 : amN > 1 ? 1 : amN;
    let a = (pr + conf * (at - pr) - MATTE_CLIP) * clipSpan;
    a = a < 0 ? 0 : a > 1 ? 1 : a;
    let b = Math.round(a * 255);
    if (sa) b = Math.round((b * sa[(Y0 + y) * g.w + X0 + x]) / 255);
    a8[i] = b;
  }

  // Outside pixels keep new alpha only when connected (through visible alpha) to the object
  const reached = new Uint8Array(n);
  const stack = new Int32Array(bandEnd);
  let sp = 0;
  for (let h = 0; h < bandEnd; h++) {
    if (prior[h] >= 128) {
      reached[queue[h]] = 1;
      stack[sp++] = queue[h];
    }
  }
  while (sp > 0) {
    const i = stack[--sp];
    const x = i % W;
    const y = (i - x) / W;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= H) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= W) continue;
        const j = yy * W + xx;
        if (reached[j] || dist[j] > K || a8[j] < 26) continue;
        reached[j] = 1;
        stack[sp++] = j;
      }
    }
  }
  // Likewise, inside pixels only open up (hair gaps) where the opening reaches the background;
  // isolated light spots inside (highlights in hair, glints) stay solid
  const opened = new Uint8Array(n);
  for (let h = 0; h < bandEnd; h++) {
    if (prior[h] < 128) {
      opened[queue[h]] = 1;
      stack[sp++] = queue[h];
    }
  }
  while (sp > 0) {
    const i = stack[--sp];
    const x = i % W;
    const y = (i - x) / W;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= H) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= W) continue;
        const j = yy * W + xx;
        if (opened[j] || dist[j] > K || a8[j] > 229) continue;
        opened[j] = 1;
        stack[sp++] = j;
      }
    }
  }

  let minX = ox,
    minY = oy,
    maxX = ox + copyW - 1,
    maxY = Math.min(H - 1, oy + p.height - 1);
  for (let h = 0; h < bandEnd; h++) {
    const i = queue[h];
    if (!reached[i] && a8[i] > prior[h]) a8[i] = prior[h];
    if (!opened[i] && a8[i] < prior[h]) a8[i] = prior[h];
    if (a8[i] <= 2) {
      a8[i] = 0;
      continue;
    }
    const x = i % W;
    const y = (i - x) / W;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const ow = maxX - minX + 1;
  const oh = maxY - minY + 1;
  const out = new Uint8Array(ow * oh);
  for (let y = 0; y < oh; y++) {
    out.set(a8.subarray((minY + y) * W + minX, (minY + y) * W + minX + ow), y * ow);
  }
  return {
    iou: p.iou,
    pixelCount: p.pixelCount,
    nx: (X0 + minX) / g.w,
    ny: (Y0 + minY) / g.h,
    nw: ow / g.w,
    nh: oh / g.h,
    width: ow,
    height: oh,
    alpha: out,
    displayScale: p.displayScale,
  };
}

/** The guide matching a payload's pixel grid (detail copy or working copy). */
function guideFor(p: EdgeTamMaskCandidate): DetailGuide | null {
  for (const g of [cachedDetail, cachedWorkGuide]) {
    if (g && Math.abs(p.nw * g.w - p.width) <= 1.5 && Math.abs(p.nh * g.h - p.height) <= 1.5) return g;
  }
  return null;
}

// ---------------------------------------------------------------------------------------
// Shift/Alt-click combining. EdgeTAM re-reads every click point at once, and with several
// points it sometimes drifts to another object or drops part of the selection. Each refined
// answer is checked against the selection the user had; when none holds up, the new click's
// own mask is added to (Shift) or cut out of (Alt) that selection directly.
// ---------------------------------------------------------------------------------------

/** Rasterizes a cropped payload (or the canvas' base mask) to a full w*h alpha plane. */
function cropToFull(m: EdgeTamBaseMask, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const x0 = Math.max(0, Math.floor(m.nx * w));
  const y0 = Math.max(0, Math.floor(m.ny * h));
  const x1 = Math.min(w, Math.ceil((m.nx + m.nw) * w));
  const y1 = Math.min(h, Math.ceil((m.ny + m.nh) * h));
  if (m.nw <= 0 || m.nh <= 0) return out;
  const sx = m.width / (m.nw * w);
  const sy = m.height / (m.nh * h);
  for (let y = y0; y < y1; y++) {
    const ly = Math.floor((y + 0.5 - m.ny * h) * sy);
    if (ly < 0 || ly >= m.height) continue;
    const src = ly * m.width;
    const dst = y * w;
    for (let x = x0; x < x1; x++) {
      const lx = Math.floor((x + 0.5 - m.nx * w) * sx);
      if (lx >= 0 && lx < m.width) out[dst + x] = m.alpha[src + lx];
    }
  }
  return out;
}

/** Tight-crops a full alpha plane back into a payload (alpha >= 128 is inside). */
function fullToPayload(a: Uint8Array, w: number, h: number, iou: number): EdgeTamMaskCandidate | null {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  let pixelCount = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const v = a[row + x];
      if (v === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (v >= 128) pixelCount++;
    }
  }
  if (pixelCount < 16) return null;
  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const alpha = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) alpha.set(a.subarray((minY + y) * w + minX, (minY + y) * w + minX + cw), y * cw);
  return { iou, pixelCount, nx: minX / w, ny: minY / h, nw: cw / w, nh: ch / h, width: cw, height: ch, alpha };
}

function insideAt(a: Uint8Array, w: number, h: number, px: number, py: number, r: number): boolean {
  const cx = Math.round(px);
  const cy = Math.round(py);
  for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y++)
    for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++) if (a[y * w + x] >= 128) return true;
  return false;
}

function countInside(a: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] >= 128) n++;
  return n;
}

/** |a ∩ b| / |b| over hard (>= 128) pixels. */
function retained(a: Uint8Array, b: Uint8Array, bCount: number): number {
  if (bCount === 0) return 1;
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] >= 128 && b[i] >= 128) n++;
  return n / bCount;
}

/** Shift: the larger alpha of the two. Alt: the selection with the piece cut out (soft edges kept). */
function mergeMasks(prev: Uint8Array, piece: Uint8Array, adding: boolean): Uint8Array {
  const out = new Uint8Array(prev.length);
  if (adding) for (let i = 0; i < out.length; i++) out[i] = prev[i] > piece[i] ? prev[i] : piece[i];
  else
    for (let i = 0; i < out.length; i++) {
      const keep = 255 - piece[i];
      out[i] = prev[i] < keep ? prev[i] : keep;
    }
  return out;
}

/** Shift/Alt-drag: add the boxed object to the selection, or cut it out. */
function mergeBoxWithBase(
  boxed: { candidates: EdgeTamMaskCandidate[]; bestIndex: number; w: number; h: number },
  base: EdgeTamBaseMask,
  adding: boolean,
): { candidates: EdgeTamMaskCandidate[]; bestIndex: number } | null {
  const { w, h } = boxed;
  const prev = cropToFull(base, w, h);
  const prevCount = countInside(prev);
  if (prevCount < 16) return null;
  const out: EdgeTamMaskCandidate[] = [];
  let best: EdgeTamMaskCandidate | null = null;
  boxed.candidates.forEach((c, i) => {
    const p = fullToPayload(mergeMasks(prev, cropToFull(c, w, h), adding), w, h, c.iou);
    if (!p) return;
    if (!adding && p.pixelCount >= prevCount * 0.999) return; // cut nothing
    out.push(p);
    if (i === boxed.bestIndex) best = p;
  });
  if (out.length === 0) {
    const same = fullToPayload(prev, w, h, 1);
    return same ? { candidates: [same], bestIndex: 0 } : null;
  }
  out.sort((a, b) => a.pixelCount - b.pixelCount);
  return { candidates: out, bestIndex: best ? out.indexOf(best) : 0 };
}

async function combineWithBase(
  multi: { candidates: EdgeTamMaskCandidate[]; bestIndex: number; w: number; h: number },
  points: PointPrompt[],
  base: EdgeTamBaseMask,
  hasBox: boolean,
): Promise<{ candidates: EdgeTamMaskCandidate[]; bestIndex: number } | null> {
  if (points.length === 0) return null;
  // With no positive click or box, the model was given nothing to find: its answers can't be used.
  const promptUsable = hasBox || points.some((p) => p.label === 1);
  const { w, h } = multi;
  const last = points[points.length - 1];
  const adding = last.label === 1;
  const px = Math.max(0, Math.min(w - 1, last.x * w));
  const py = Math.max(0, Math.min(h - 1, last.y * h));

  const prev = cropToFull(base, w, h);
  const prevCount = countInside(prev);
  if (prevCount < 16) return null;

  // What the new click selects on its own (asked as a positive point, also for Alt-clicks).
  // The quick preview-quality decode is enough to judge the refined answers; the full edge
  // refinement only runs if those answers are rejected and the masks are combined directly.
  const clickAlone: PointPrompt = { x: last.x, y: last.y, label: 1 };
  const decodeAlone = async (quick: boolean) => {
    const r = await runDecode([clickAlone], quick);
    return { bestIndex: r.bestIndex, items: r.candidates.map((c) => ({ c, full: cropToFull(c, w, h) })) };
  };
  let single = await decodeAlone(true);

  const merge = (piece: Uint8Array): Uint8Array => mergeMasks(prev, piece, adding);

  // Reference result: the selection with the click's best own mask added / its smallest part removed.
  type Piece = { c: EdgeTamMaskCandidate; full: Uint8Array };
  const pickRef = (s: { bestIndex: number; items: Piece[] }): Piece | null => {
    if (adding) return s.items[s.bestIndex] ?? null;
    for (const it of s.items) {
      if (!insideAt(it.full, w, h, px, py, 0)) continue;
      const left = retained(merge(it.full), prev, prevCount);
      if (left > 0.05 && left < 0.999) return it; // sorted small -> large: smallest usable part
    }
    return null;
  };
  let refPiece = pickRef(single);
  const ref = refPiece ? merge(refPiece.full) : null;
  const refCount = ref ? countInside(ref) : prevCount;

  // Keep the model's refined answers that still respect the old selection.
  const valid: EdgeTamMaskCandidate[] = [];
  for (const c of promptUsable ? multi.candidates : []) {
    const full = cropToFull(c, w, h);
    const area = countInside(full);
    if (adding) {
      if (!insideAt(full, w, h, px, py, 2)) continue;
      if (retained(full, prev, prevCount) < 0.93) continue;
      if (area > refCount * 2.5) continue;
    } else {
      if (insideAt(full, w, h, px, py, 0)) continue;
      // Without a usable clicked part, the clicked spot wasn't selected: nothing should be lost.
      if (retained(full, ref ?? prev, refCount) < 0.93) continue;
      if (area > prevCount * 1.1) continue;
    }
    valid.push(c);
  }

  const out: EdgeTamMaskCandidate[] = [...valid];
  let best: EdgeTamMaskCandidate | null = null;
  if (valid.length > 0) {
    best = valid.reduce((a, b) => (b.iou > a.iou ? b : a));
  } else {
    // Nothing held up: offer the selection combined with each size of the clicked part,
    // using the fully edge-refined masks this time.
    single = await decodeAlone(false);
    refPiece = pickRef(single);
    for (const s of single.items) {
      if (!adding && !insideAt(s.full, w, h, px, py, 0)) continue;
      const p = fullToPayload(merge(s.full), w, h, s.c.iou);
      if (!p) continue;
      if (!adding && (p.pixelCount >= prevCount * 0.999 || p.pixelCount < prevCount * 0.05)) continue;
      out.push(p);
      if (s === refPiece) best = p;
    }
    if (out.length === 0) {
      // Nothing to add or cut here: keep the selection exactly as it was.
      const same = fullToPayload(prev, w, h, 1);
      return same ? { candidates: [same], bestIndex: 0 } : null;
    }
    if (!best) best = out[0];
  }

  out.sort((a, b) => a.pixelCount - b.pixelCount);
  if (adding) {
    // Shift means "add what I clicked": default to the smallest answer that really adds
    // something, so an area cut out earlier isn't pulled back in. Tab still offers the larger ones.
    const minGain = Math.max(16, prevCount * 0.003);
    for (const c of out) {
      const full = cropToFull(c, w, h);
      let gain = 0;
      for (let i = 0; i < full.length; i++) if (full[i] >= 128 && prev[i] < 128) gain++;
      if (gain >= minGain) {
        best = c;
        break;
      }
    }
  }
  console.debug(
    `[EdgeTAM] ${adding ? 'add' : 'exclude'}: ${valid.length}/${multi.candidates.length} refined answers kept` +
      (valid.length === 0 ? ', combined masks directly' : ''),
  );
  return { candidates: out, bestIndex: Math.max(0, out.indexOf(best)) };
}

/** Raw (working-resolution) masks of the last click, for refining Tab alternatives later. */
let lastClick: { requestId: number; imageId: string; workW: number; raw: EdgeTamMaskCandidate[] } | null = null;

/** Full-resolution edge snap (when there's a detail copy), then edge matting. */
function finishEdges(c: EdgeTamMaskCandidate, workW: number): EdgeTamMaskCandidate {
  const d = cachedDetail ? refineToDetail(c, workW) : c;
  const g = guideFor(d);
  return g ? matteEdges(d, g) : d;
}

function handleRefine(requestId: number, imageId: string, index: number) {
  const last = lastClick;
  const raw = last && last.requestId === requestId && last.imageId === imageId ? last.raw[index] : undefined;
  if (!raw || cachedImageId !== imageId) {
    self.postMessage({ type: 'refined', requestId, index, candidate: null });
    return;
  }
  const t0 = performance.now();
  const candidate = finishEdges({ ...raw, alpha: raw.alpha.slice() }, last!.workW);
  console.debug(`[EdgeTAM] Tab refine ${(performance.now() - t0).toFixed(1)}ms`);
  (self as unknown as { postMessage(msg: unknown, transfer?: Transferable[]): void }).postMessage(
    { type: 'refined', requestId, index, candidate },
    [candidate.alpha.buffer as ArrayBuffer],
  );
}

// Preserve the model mask as an alternative. For flat lettering, offer a second
// candidate with enclosed regions matching the exterior removed (e.g. Q or O).
function letteringAlternative(c: EdgeTamMaskCandidate, clicks: PointPrompt[]) {
  const g = cachedWorkGuide;
  const { width: w, height: h, alpha } = c;
  if (!g || w < 12 || h < 12 || w * h > 450000) return null;
  const ox = Math.round(c.nx * g.w),
    oy = Math.round(c.ny * g.h);
  const offset = (i: number) => 3 * ((oy + Math.floor(i / w)) * g.w + ox + (i % w));
  const bins = new Uint32Array(4096);
  const bin = (i: number) => {
    const k = offset(i);
    return ((g.rgb[k] >> 4) << 8) | ((g.rgb[k + 1] >> 4) << 4) | (g.rgb[k + 2] >> 4);
  };
  let solid = 0,
    neutral = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] < 12) bins[bin(i)]++;
    if (alpha[i] < 220) continue;
    solid++;
    const k = offset(i);
    const hi = Math.max(g.rgb[k], g.rgb[k + 1], g.rgb[k + 2]);
    const lo = Math.min(g.rgb[k], g.rgb[k + 1], g.rgb[k + 2]);
    if (hi - lo < 32 && lo > 150) neutral++;
  }
  if (solid < 60 || neutral < solid * 0.6) return null;
  const protectedPixels = new Set(
    clicks.filter((p) => p.label === 1).map((p) => (Math.floor(p.y * g.h) - oy) * w + Math.floor(p.x * g.w) - ox),
  );
  const seen = new Uint8Array(alpha.length),
    queue = new Int32Array(alpha.length);
  const out = alpha.slice();
  let removed = 0;
  const backgroundLike = (i: number) => {
    const k = offset(i);
    return (
      alpha[i] >= 128 &&
      Math.max(g.rgb[k], g.rgb[k + 1], g.rgb[k + 2]) - Math.min(g.rgb[k], g.rgb[k + 1], g.rgb[k + 2]) > 56
    );
  };
  for (let i = 0; i < alpha.length; i++) {
    if (seen[i] || !backgroundLike(i)) continue;
    let tail = 1,
      matches = 0,
      enclosed = true;
    queue[0] = i;
    seen[i] = 1;
    for (let head = 0; head < tail; head++) {
      const j = queue[head];
      if (bins[bin(j)] >= 2) matches++;
      if (protectedPixels.has(j) || j < w || j >= alpha.length - w || j % w === 0 || j % w === w - 1) {
        enclosed = false;
        continue;
      }
      for (const next of [j - 1, j + 1, j - w, j + w]) {
        if (alpha[next] < 128) enclosed = false;
        if (!seen[next] && backgroundLike(next)) {
          seen[next] = 1;
          queue[tail++] = next;
        }
      }
    }
    if (!enclosed || tail < 12 || tail > solid * 0.34 || matches < tail * 0.5) continue;
    for (let j = 0; j < tail; j++) out[queue[j]] = 0;
    removed += tail;
  }
  return removed ? { ...c, alpha: out, pixelCount: Math.max(1, c.pixelCount - removed) } : null;
}

async function handleDecode(
  requestId: number,
  imageId: string,
  points: PointPrompt[],
  isHover = false,
  base?: EdgeTamBaseMask,
  box?: BoxPrompt,
  boxOp?: 'add' | 'exclude',
) {
  if (
    !model ||
    !processor ||
    cachedImageId !== imageId ||
    !cachedEmbeddings ||
    !cachedOriginalSizes ||
    !cachedReshapedSizes
  ) {
    self.postMessage({
      type: 'decoded',
      requestId,
      imageId,
      isHover,
      candidates: [],
      bestIndex: 0,
    });
    return;
  }

  if (points.length === 0 && !box) {
    self.postMessage({
      type: 'decoded',
      requestId,
      imageId,
      isHover,
      candidates: [],
      bestIndex: 0,
    });
    return;
  }

  const decoded = await runDecode(points, isHover, box);
  let rawCandidates = decoded.candidates;
  let bestIndex = decoded.bestIndex;
  if (!isHover && base) {
    const combined =
      box && boxOp && points.length === 0
        ? mergeBoxWithBase(decoded, base, boxOp === 'add')
        : await combineWithBase(decoded, points, base, Boolean(box));
    if (combined) {
      rawCandidates = combined.candidates;
      bestIndex = combined.bestIndex;
    }
  }

  if (!isHover && !base && !box && rawCandidates[bestIndex]) {
    const alt = letteringAlternative(rawCandidates[bestIndex], points);
    if (alt) {
      rawCandidates.splice(bestIndex, 0, alt);
      // The original neural prediction remains the next Tab choice.
    }
  }
  if (!isHover) {
    // Only the shown mask gets the (slower) edge passes now; Tab alternatives are refined
    // when the user switches to them.
    lastClick = {
      requestId,
      imageId,
      workW: decoded.w,
      raw: rawCandidates.map((c) => ({ ...c, alpha: c.alpha.slice() })),
    };
    const t0 = performance.now();
    rawCandidates = rawCandidates.map((c, i) => (i === bestIndex ? finishEdges(c, decoded.w) : { ...c, draft: true }));
    console.debug(`[EdgeTAM] edge refine + matting ${(performance.now() - t0).toFixed(1)}ms`);
  }

  const transfer: Transferable[] = rawCandidates.map((c) => c.alpha.buffer as ArrayBuffer);
  (self as unknown as { postMessage(msg: unknown, transfer?: Transferable[]): void }).postMessage(
    {
      type: 'decoded',
      requestId,
      imageId,
      isHover,
      candidates: rawCandidates,
      bestIndex,
    },
    transfer,
  );
}

// The embeddings, guide pixels and candidate cache belong to one image at a time.
let pendingWork = Promise.resolve();
self.onmessage = (event: MessageEvent<IncomingMsg>) => {
  pendingWork = pendingWork.then(
    () => handleMessage(event),
    () => handleMessage(event),
  );
};
async function handleMessage(event: MessageEvent<IncomingMsg>) {
  const msg = event.data;
  try {
    if (msg.type === 'encode') {
      await handleEncode(msg.imageId, msg.dataUrl);
    } else if (msg.type === 'decode') {
      if (msg.detailUrl && msg.imageId === cachedImageId) {
        const candidates = await predictDetail(msg.detailUrl, msg.points, msg.box);
        self.postMessage({ type: 'decoded', imageId: msg.imageId, requestId: msg.requestId, candidates, bestIndex: 0 });
        return;
      }
      await handleDecode(msg.requestId, msg.imageId, msg.points, msg.isHover, msg.base, msg.box, msg.boxOp);
    } else if (msg.type === 'refine') {
      handleRefine(msg.requestId, msg.imageId, msg.index);
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error('[EdgeTAM Worker] Error:', err);
    if (msg.type === 'encode') {
      postStatus('error', `EdgeTAM unavailable: ${errMsg.slice(0, 90)}`);
    }
    if (msg.type === 'encode') {
      self.postMessage({ type: 'encode-error', imageId: msg.imageId, error: errMsg });
    } else if (msg.type === 'refine') {
      self.postMessage({ type: 'refined', requestId: msg.requestId, index: msg.index, candidate: null });
    } else if (msg.type === 'decode') {
      self.postMessage({
        type: 'decoded',
        requestId: msg.requestId,
        imageId: msg.imageId,
        isHover: msg.isHover,
        candidates: [],
        bestIndex: 0,
        error: errMsg,
      });
    }
  }
}
