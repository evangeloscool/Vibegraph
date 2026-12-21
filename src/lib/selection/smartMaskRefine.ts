/**
 * Cleans and extends masks by colour: drops specks, fills pinholes, and adds missed parts that have
 * the object's own colour. Also draws the close-up the agent checks masks with.
 */
import { studio } from '../studio.svelte';
import { maskDims, objectMask, photoPixels, type ContentMask } from './classicSelect';
import { savedPenPaths } from './maskToPenPath';
import type { SceneObject } from './sceneObjects';

interface ColorBucket {
  meanY: number;
  meanCb: number;
  meanCr: number;
  stdY: number;
  stdCb: number;
  stdCr: number;
  count: number;
}

interface ColorSample {
  y: number;
  cb: number;
  cr: number;
}

function rgbToYCbCr(r: number, g: number, b: number): [number, number, number] {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = -0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
  return [y, cb, cr];
}

/** Sobel edge strength of the photo's brightness (0-255). */
function computeSobelGradient(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const luma = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    luma[i] = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
  }
  const grad = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const tl = luma[row - w + x - 1];
      const t = luma[row - w + x];
      const tr = luma[row - w + x + 1];
      const l = luma[row + x - 1];
      const r = luma[row + x + 1];
      const bl = luma[row + w + x - 1];
      const b = luma[row + w + x];
      const br = luma[row + w + x + 1];
      const gx = -tl + tr - 2 * l + 2 * r - bl + br;
      const gy = -tl - 2 * t - tr + bl + 2 * b + br;
      const mag = Math.sqrt(gx * gx + gy * gy) * 0.25;
      grad[row + x] = mag > 255 ? 255 : Math.round(mag);
    }
  }
  return grad;
}

/** The object's colours in its dark, middle and bright parts, so lit and shaded paint both match. */
function learnMaskColorModel(mask: ContentMask, rgba: Uint8ClampedArray): ColorBucket[] {
  const { w, h, a } = mask;
  const sums = [
    { y: 0, cb: 0, cr: 0, y2: 0, cb2: 0, cr2: 0, n: 0 },
    { y: 0, cb: 0, cr: 0, y2: 0, cb2: 0, cr2: 0, n: 0 },
    { y: 0, cb: 0, cr: 0, y2: 0, cb2: 0, cr2: 0, n: 0 },
  ];

  const count = (i: number) => {
    const o = i * 4;
    const [cy, cb, cr] = rgbToYCbCr(rgba[o], rgba[o + 1], rgba[o + 2]);
    const b = sums[cy < 90 ? 0 : cy < 165 ? 1 : 2];
    b.y += cy;
    b.cb += cb;
    b.cr += cr;
    b.y2 += cy * cy;
    b.cb2 += cb * cb;
    b.cr2 += cr * cr;
    b.n++;
  };

  // Well inside the mask, where no background is mixed in
  for (let y = 3; y < h - 3; y += 2) {
    const row = y * w;
    for (let x = 3; x < w - 3; x += 2) {
      const idx = row + x;
      if (a[idx] < 200) continue;
      if (a[idx - 3] < 200 || a[idx + 3] < 200 || a[idx - 3 * w] < 200 || a[idx + 3 * w] < 200) continue;
      count(idx);
    }
  }

  // A thin mask has no inside: use all of it
  const total = sums[0].n + sums[1].n + sums[2].n;
  if (total < 20) {
    for (let i = 0; i < w * h; i += 2) {
      if (a[i] < 128) continue;
      count(i);
    }
  }

  const buckets: ColorBucket[] = [];
  for (const s of sums) {
    if (s.n < 8) continue;
    const meanY = s.y / s.n;
    const meanCb = s.cb / s.n;
    const meanCr = s.cr / s.n;
    const stdY = Math.sqrt(Math.max(1, s.y2 / s.n - meanY * meanY));
    const stdCb = Math.sqrt(Math.max(1, s.cb2 / s.n - meanCb * meanCb));
    const stdCr = Math.sqrt(Math.max(1, s.cr2 / s.n - meanCr * meanCr));
    buckets.push({ meanY, meanCb, meanCr, stdY, stdCb, stdCr, count: s.n });
  }
  return buckets;
}

function matchesColorModel(
  y: number,
  cb: number,
  cr: number,
  buckets: ColorBucket[],
  negSamples: ColorSample[],
  strictness = 1.0,
): boolean {
  let bestScore = Infinity;
  for (const b of buckets) {
    const isHighlightBucket = b.meanY >= 165;
    const tolY =
      Math.max(26, Math.min(isHighlightBucket ? 68 : 54, b.stdY * (isHighlightBucket ? 2.6 : 2.2))) * strictness;
    const tolCb = Math.max(9, Math.min(20, b.stdCb * 2.1)) * strictness;
    const tolCr = Math.max(9, Math.min(20, b.stdCr * 2.1)) * strictness;
    const dy = Math.abs(y - b.meanY) / tolY;
    const dcb = Math.abs(cb - b.meanCb) / tolCb;
    const dcr = Math.abs(cr - b.meanCr) / tolCr;
    const score = Math.sqrt(dy * dy * 0.75 + dcb * dcb + dcr * dcr);
    if (score < bestScore) bestScore = score;
  }
  if (bestScore > 1.25) return false;

  // Closer to something the user excluded
  for (const neg of negSamples) {
    const nd = Math.hypot((y - neg.y) / 28, (cb - neg.cb) / 10, (cr - neg.cr) / 10);
    if (nd < 0.72 && nd < bestScore * 0.85) return false;
  }
  return true;
}

/** Drops specks and fills pinholes without growing the mask. */
export function denoiseNeuralMask(
  mask: ContentMask,
  positive: { x: number; y: number }[] = [],
  negative: { x: number; y: number }[] = [],
): ContentMask {
  const { w, h, a } = mask;
  // Preserve existing exclusions during cleanup. Never fake an exclusion
  // by punching a single-pixel hole into a solid prediction.
  const index = ({ x, y }: { x: number; y: number }) =>
    Math.min(h - 1, Math.max(0, Math.floor(y * h))) * w + Math.min(w - 1, Math.max(0, Math.floor(x * w)));
  const excluded = new Set(negative.map(index));
  const out = new Uint8Array(a);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      if (a[i] < 128) {
        let nb = 0;
        if (a[i - 1] >= 128) nb++;
        if (a[i + 1] >= 128) nb++;
        if (a[i - w] >= 128) nb++;
        if (a[i + w] >= 128) nb++;
        if (nb >= 3 && !excluded.has(i)) out[i] = 255;
      }
    }
  }

  // Specks below 2 % of the largest piece
  const labels = new Int32Array(w * h);
  const qx = new Int32Array(w * h);
  const qy = new Int32Array(w * h);
  let nextLabel = 1;
  const sizes: number[] = [0];
  let maxComp = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (out[idx] < 128 || labels[idx]) continue;
      const lbl = nextLabel++;
      let head = 0;
      let tail = 0;
      labels[idx] = lbl;
      qx[tail] = x;
      qy[tail] = y;
      tail++;
      while (head < tail) {
        const cx = qx[head];
        const cy = qy[head];
        head++;
        if (cx > 0 && out[cy * w + cx - 1] >= 128 && !labels[cy * w + cx - 1]) {
          labels[cy * w + cx - 1] = lbl;
          qx[tail] = cx - 1;
          qy[tail] = cy;
          tail++;
        }
        if (cx + 1 < w && out[cy * w + cx + 1] >= 128 && !labels[cy * w + cx + 1]) {
          labels[cy * w + cx + 1] = lbl;
          qx[tail] = cx + 1;
          qy[tail] = cy;
          tail++;
        }
        if (cy > 0 && out[(cy - 1) * w + cx] >= 128 && !labels[(cy - 1) * w + cx]) {
          labels[(cy - 1) * w + cx] = lbl;
          qx[tail] = cx;
          qy[tail] = cy - 1;
          tail++;
        }
        if (cy + 1 < h && out[(cy + 1) * w + cx] >= 128 && !labels[(cy + 1) * w + cx]) {
          labels[(cy + 1) * w + cx] = lbl;
          qx[tail] = cx;
          qy[tail] = cy + 1;
          tail++;
        }
      }
      sizes.push(tail);
      if (tail > maxComp) maxComp = tail;
    }
  }

  // A small disconnected letter, spoke or petal can be an intentional foreground click.
  const anchored = new Set(positive.map((pt) => labels[index(pt)]));
  const minKeep = Math.min(maxComp, 48, Math.max(3, Math.round(maxComp * 0.001)));
  for (let i = 0; i < out.length; i++) {
    if (labels[i] && !anchored.has(labels[i]) && sizes[labels[i]] < minKeep) out[i] = 0;
  }
  return { w, h, a: out };
}

/**
 * Adds what the points mark. Points from a model can be 15-25 px off, so each is first moved to the
 * nearest pixel of the object's colour, then grown up to the next strong edge.
 */
export async function colorGuardedAddAtPoints(
  sel: SceneObject,
  pts: Array<{ x: number; y: number }>,
  w: number,
  h: number,
): Promise<{ mask: ContentMask; addedParts: number }> {
  const existing = objectMask(sel, w, h);
  if (!existing) return { mask: { w, h, a: new Uint8Array(w * h) }, addedParts: 0 };
  const { data: rgba } = await photoPixels(w, h);
  const buckets = learnMaskColorModel(existing, rgba);
  const grad = computeSobelGradient(rgba, w, h);

  const addA = new Uint8Array(w * h);
  let addedParts = 0;
  const searchRadiusPx = Math.max(12, Math.min(48, Math.round(Math.min(w, h) * 0.038)));
  const maxRegionPixels = Math.round(w * h * 0.08);
  const edgeBarrier = 26;

  for (const pt of pts) {
    const cx = Math.max(1, Math.min(w - 2, Math.floor(pt.x * w)));
    const cy = Math.max(1, Math.min(h - 2, Math.floor(pt.y * h)));

    let seedX = -1;
    let seedY = -1;
    let bestDistSq = Infinity;

    if (buckets.length > 0) {
      for (let dy = -searchRadiusPx; dy <= searchRadiusPx; dy += 2) {
        const yy = cy + dy;
        if (yy <= 1 || yy >= h - 2) continue;
        for (let dx = -searchRadiusPx; dx <= searchRadiusPx; dx += 2) {
          const xx = cx + dx;
          if (xx <= 1 || xx >= w - 2) continue;
          const d2 = dx * dx + dy * dy;
          if (d2 >= bestDistSq || d2 > searchRadiusPx * searchRadiusPx) continue;
          const idx = yy * w + xx;
          if (existing.a[idx] >= 128 || addA[idx] >= 128) continue;
          if (grad[idx] >= edgeBarrier) continue;
          const o = idx * 4;
          const [yVal, cb, cr] = rgbToYCbCr(rgba[o], rgba[o + 1], rgba[o + 2]);
          if (matchesColorModel(yVal, cb, cr, buckets, [], 1.12)) {
            bestDistSq = d2;
            seedX = xx;
            seedY = yy;
          }
        }
      }
    }

    // Nothing of that colour nearby: leave it alone
    if (seedX < 0) continue;

    const seen = new Uint8Array(w * h);
    const qx = new Int32Array(maxRegionPixels + 8);
    const qy = new Int32Array(maxRegionPixels + 8);
    let head = 0;
    let tail = 0;
    const seedIdx = seedY * w + seedX;
    const so = seedIdx * 4;
    const [syVal, scb, scr] = rgbToYCbCr(rgba[so], rgba[so + 1], rgba[so + 2]);

    seen[seedIdx] = 1;
    qx[tail] = seedX;
    qy[tail] = seedY;
    tail++;

    const region: number[] = [];
    const dirs = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ];

    while (head < tail && region.length < maxRegionPixels) {
      const x = qx[head];
      const y = qy[head];
      head++;
      const idx = y * w + x;
      region.push(idx);

      const po = idx * 4;
      const [py, pcb, pcr] = rgbToYCbCr(rgba[po], rgba[po + 1], rgba[po + 2]);

      for (const [dx, dy] of dirs) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx <= 0 || ny <= 0 || nx >= w - 1 || ny >= h - 1) continue;
        const nidx = ny * w + nx;
        if (seen[nidx] || existing.a[nidx] >= 128) continue;
        if (grad[nidx] >= edgeBarrier) continue;

        const no = nidx * 4;
        const [nyVal, ncb, ncr] = rgbToYCbCr(rgba[no], rgba[no + 1], rgba[no + 2]);
        if (Math.abs(nyVal - py) > 15 || Math.abs(ncb - pcb) > 9 || Math.abs(ncr - pcr) > 9) continue;
        if (Math.abs(nyVal - syVal) > 42 || Math.abs(ncb - scb) > 16 || Math.abs(ncr - scr) > 16) continue;
        if (!matchesColorModel(nyVal, ncb, ncr, buckets, [], 1.12)) continue;

        seen[nidx] = 1;
        qx[tail] = nx;
        qy[tail] = ny;
        tail++;
        if (tail >= maxRegionPixels) break;
      }
    }

    if (region.length >= 16 && region.length < maxRegionPixels) {
      for (const idx of region) addA[idx] = 255;
      addedParts++;
    }
  }

  return { mask: { w, h, a: addA }, addedParts };
}

/**
 * The close-up the Vision Agent judges masks by: the original photo enlarged to the given view, the
 * selection tinted lightly with a thin outline so the real edge stays visible, pen points with their
 * numbers, and a ruler in the view's own 0–1 coordinates (see ai/maskFrame.ts).
 */
export async function renderRubylithMaskAuditUrl(
  sel: SceneObject | null,
  view = { x0: 0, y0: 0, x1: 1, y1: 1 },
): Promise<string | null> {
  const srcUrl = studio.uploadedImageUrl;
  if (!srcUrl) return null;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = srcUrl;
    await img.decode();
    const sw = (view.x1 - view.x0) * img.naturalWidth,
      sh = (view.y1 - view.y0) * img.naturalHeight;
    if (!(sw >= 1) || !(sh >= 1)) return null;
    // enlarge small parts: the model can't place a point more finely than it can see
    const scale = Math.min(6, 1280 / Math.max(sw, sh));
    const W = Math.max(64, Math.round(sw * scale)),
      H = Math.max(64, Math.round(sh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#808080'; // behind see-through parts
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(img, view.x0 * img.naturalWidth, view.y0 * img.naturalHeight, sw, sh, 0, 0, W, H);
    const X = (u: number) => ((u - view.x0) / (view.x1 - view.x0)) * W;
    const Y = (v: number) => ((v - view.y0) / (view.y1 - view.y0)) * H;

    const { w, h } = maskDims();
    const mask = sel?.maskDataUrl ? objectMask(sel, w, h) : null;
    if (mask) {
      // the mask at the view's own size, so the outline stays thin however far it is enlarged
      const on = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) {
        const my = Math.min(h - 1, Math.floor((view.y0 + ((y + 0.5) / H) * (view.y1 - view.y0)) * h)) * w;
        for (let x = 0; x < W; x++)
          on[y * W + x] =
            mask.a[my + Math.min(w - 1, Math.floor((view.x0 + ((x + 0.5) / W) * (view.x1 - view.x0)) * w))] >= 128
              ? 1
              : 0;
      }
      const px = ctx.getImageData(0, 0, W, H),
        d = px.data;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x,
            o = i * 4,
            m = on[i];
          const line = (x + 1 < W && on[i + 1] !== m) || (y + 1 < H && on[i + W] !== m);
          if (line) {
            d[o] = 0;
            d[o + 1] = 245;
            d[o + 2] = 255;
          } else if (m) {
            d[o] += (255 - d[o]) * 0.32;
            d[o + 1] *= 0.68;
            d[o + 2] += (170 - d[o + 2]) * 0.32;
          }
        }
      ctx.putImageData(px, 0, 0);
    }

    const tag = (text: string, x: number, y: number, color: string) => {
      const tw = ctx.measureText(text).width + 6;
      const bx = Math.max(0, Math.min(W - tw, x)),
        by = Math.max(0, Math.min(H - 14, y));
      ctx.fillStyle = 'rgba(0,0,0,0.72)';
      ctx.fillRect(bx, by, tw, 14);
      ctx.fillStyle = color;
      ctx.fillText(text, bx + 3, by + 11);
    };
    ctx.font = 'bold 11px monospace';
    for (let t = 1; t <= 9; t++) {
      const x = Math.round((t / 10) * W) + 0.5,
        y = Math.round((t / 10) * H) + 0.5;
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
      tag((t / 10).toFixed(1), x - 13, 2, '#fef08a');
      tag((t / 10).toFixed(1), 2, y - 7, '#fef08a');
    }
    const paths = sel ? savedPenPaths(sel) : undefined;
    if (paths && paths.reduce((n, p) => n + p.nodes.length, 0) <= 90)
      paths.forEach((p, a) =>
        p.nodes.forEach((n, i) => {
          const x = X(n.x),
            y = Y(n.y);
          if (x < -2 || y < -2 || x > W + 2 || y > H + 2) return;
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = '#0b1020';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(x, y, 3.5, 0, 7);
          ctx.fill();
          ctx.stroke();
          tag(`${a}:${i}`, x + 6, y - 18, '#ffffff');
        }),
      );
    return canvas.toDataURL('image/jpeg', 0.92);
  } catch {
    return null;
  }
}
