/**
 * Refine Edge: turns a hard AI selection edge into a soft matte that follows hair, fur and
 * other fine detail, using the photo's own colours.
 *
 * 1. Trimap: pixels within `radius` of the selection edge are "unknown"; brush strokes widen
 *    that band (refine), or force pixels in (keep) or out (remove).
 * 2. Local colour model: for every unknown pixel, the nearby foreground colour F and background
 *    colour B are estimated as normalised blurs of the known-in / known-out pixels.
 * 3. Alpha = projection of the pixel colour onto the line B→F (where F and B differ enough;
 *    otherwise the original soft edge is kept).
 * 4. A self-guided filter cleans colour noise out of the matte without blurring strands.
 * 5. Optional colour decontamination: edge colours are rebuilt from F so the old background
 *    doesn't fringe a cutout.
 *
 * All coordinates are content-normalised (0–1 of the photo).
 */

export interface EdgeStroke {
  mode: 'refine' | 'keep' | 'remove';
  /** Brush radius, fraction of the photo's shorter side. */
  r: number;
  points: [number, number][];
}

interface EdgeRefineOptions {
  /** Width of the automatic band each side of the edge, px at the work resolution. */
  radius: number;
  /** Extra smoothing 0..100 (guided filter strength). */
  smooth: number;
  /** Shift the result in (−) or out (+), −50..50. */
  shift: number;
  strokes: EdgeStroke[];
}

interface RefineResult {
  /** Alpha of the region, 0..255. */
  alpha: Uint8Array;
  w: number;
  h: number;
  /** Region in content-normalised coordinates. */
  box: { x: number; y: number; w: number; h: number };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Box blur (running sums), separable, in place via a temp buffer. Radius in px. */
function boxBlur(src: Float32Array, w: number, h: number, r: number, out = new Float32Array(w * h)): Float32Array {
  r = Math.max(1, Math.round(r));
  const tmp = new Float32Array(w * h);
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += src[row + Math.min(w - 1, Math.max(0, k))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc * inv;
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += tmp[Math.min(h - 1, Math.max(0, k)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc * inv;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/** Near-Gaussian blur: three box passes. */
function blur3(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const a = Math.max(1, Math.round(r * 0.58));
  return boxBlur(boxBlur(boxBlur(src, w, h, a), w, h, a), w, h, a);
}

/** Exact Euclidean distance transform (Felzenszwalb) to the nearest `true` pixel. */
function edt(mask: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e12;
  const f = new Float32Array(Math.max(w, h));
  const d = new Float32Array(Math.max(w, h));
  const v = new Int32Array(Math.max(w, h));
  const z = new Float32Array(Math.max(w, h) + 1);
  const g = new Float32Array(w * h);
  const pass = (n: number) => {
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  };
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = mask[y * w + x] ? 0 : INF;
    pass(h);
    for (let y = 0; y < h; y++) g[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = g[y * w + x];
    pass(w);
    for (let x = 0; x < w; x++) g[y * w + x] = Math.sqrt(d[x]);
  }
  return g;
}

/** Grey-guide guided filter (He et al.) of p with guide I. */
function guided(I: Float32Array, p: Float32Array, w: number, h: number, r: number, eps: number): Float32Array {
  const n = w * h;
  const Ip = new Float32Array(n);
  const II = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    Ip[i] = I[i] * p[i];
    II[i] = I[i] * I[i];
  }
  const mI = boxBlur(I, w, h, r);
  const mp = boxBlur(p, w, h, r);
  const mIp = boxBlur(Ip, w, h, r);
  const mII = boxBlur(II, w, h, r);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const cov = mIp[i] - mI[i] * mp[i];
    const varI = mII[i] - mI[i] * mI[i];
    a[i] = cov / (varI + eps);
    b[i] = mp[i] - a[i] * mI[i];
  }
  const ma = boxBlur(a, w, h, r);
  const mb = boxBlur(b, w, h, r);
  const q = new Float32Array(n);
  for (let i = 0; i < n; i++) q[i] = ma[i] * I[i] + mb[i];
  return q;
}

function paintStrokes(
  target: Uint8Array,
  w: number,
  h: number,
  strokes: EdgeStroke[],
  mode: EdgeStroke['mode'],
  region: { x: number; y: number; w: number; h: number },
  shortPx: number,
) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  let any = false;
  for (const s of strokes) {
    if (s.mode !== mode || !s.points.length) continue;
    any = true;
    const toX = (u: number) => ((u - region.x) / region.w) * w;
    const toY = (v: number) => ((v - region.y) / region.h) * h;
    const rad = Math.max(1, s.r * shortPx);
    ctx.lineWidth = rad * 2;
    ctx.beginPath();
    ctx.moveTo(toX(s.points[0][0]), toY(s.points[0][1]));
    for (const [u, v] of s.points.slice(1)) ctx.lineTo(toX(u), toY(v));
    if (s.points.length === 1) {
      ctx.arc(toX(s.points[0][0]), toY(s.points[0][1]), rad, 0, Math.PI * 2);
      ctx.fill();
    } else ctx.stroke();
  }
  if (!any) return;
  const d = ctx.getImageData(0, 0, w, h).data;
  for (let i = 0; i < w * h; i++) if (d[i * 4 + 3] > 127) target[i] = 1;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * Refines a selection.
 * @param photo   the full photo
 * @param mask    the selection as a canvas (white with alpha) placed at `maskBox` (content coords)
 * @param maxDim  work resolution of the whole photo's long side
 */
export function refineEdge(
  photo: HTMLImageElement | HTMLCanvasElement,
  mask: HTMLCanvasElement,
  maskBox: { x: number; y: number; w: number; h: number },
  opts: EdgeRefineOptions,
  maxDim = 2048,
): RefineResult | null {
  const natW = (photo as HTMLImageElement).naturalWidth || photo.width;
  const natH = (photo as HTMLImageElement).naturalHeight || photo.height;
  const k = Math.min(1, maxDim / Math.max(natW, natH));
  const PW = Math.max(16, Math.round(natW * k));
  const PH = Math.max(16, Math.round(natH * k));
  const shortPx = Math.min(PW, PH);

  // Region: the mask box plus the band, plus any strokes
  const R = Math.max(2, opts.radius);
  let x0 = maskBox.x,
    y0 = maskBox.y,
    x1 = maskBox.x + maskBox.w,
    y1 = maskBox.y + maskBox.h;
  for (const s of opts.strokes) {
    for (const [u, v] of s.points) {
      x0 = Math.min(x0, u - s.r * (shortPx / PW));
      x1 = Math.max(x1, u + s.r * (shortPx / PW));
      y0 = Math.min(y0, v - s.r * (shortPx / PH));
      y1 = Math.max(y1, v + s.r * (shortPx / PH));
    }
  }
  const padU = (R * 2.5) / PW;
  const padV = (R * 2.5) / PH;
  x0 = Math.max(0, x0 - padU);
  y0 = Math.max(0, y0 - padV);
  x1 = Math.min(1, x1 + padU);
  y1 = Math.min(1, y1 + padV);
  const region = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const w = Math.max(8, Math.round(region.w * PW));
  const h = Math.max(8, Math.round(region.h * PH));
  const n = w * h;

  // Photo pixels of the region
  const pc = document.createElement('canvas');
  pc.width = w;
  pc.height = h;
  const pctx = pc.getContext('2d', { willReadFrequently: true })!;
  pctx.drawImage(photo, region.x * natW, region.y * natH, region.w * natW, region.h * natH, 0, 0, w, h);
  const px = pctx.getImageData(0, 0, w, h).data;

  // Base alpha in the region
  const mc = document.createElement('canvas');
  mc.width = w;
  mc.height = h;
  const mctx = mc.getContext('2d', { willReadFrequently: true })!;
  mctx.imageSmoothingQuality = 'high';
  mctx.drawImage(
    mask,
    ((maskBox.x - region.x) / region.w) * w,
    ((maskBox.y - region.y) / region.h) * h,
    (maskBox.w / region.w) * w,
    (maskBox.h / region.h) * h,
  );
  const md = mctx.getImageData(0, 0, w, h).data;
  const a0 = new Float32Array(n);
  const fgHard = new Uint8Array(n);
  const bgHard = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    a0[i] = md[i * 4 + 3] / 255;
    if (a0[i] >= 0.5) fgHard[i] = 1;
    else bgHard[i] = 1;
  }

  // Trimap
  const dIn = edt(bgHard, w, h); // distance from inside pixels to the outside
  const dOut = edt(fgHard, w, h);
  const unknown = new Uint8Array(n);
  const shift = (opts.shift / 50) * R; // + grows
  for (let i = 0; i < n; i++) {
    const sd = fgHard[i] ? dIn[i] : -dOut[i]; // signed distance, + inside
    if (Math.abs(sd + shift * 0.5) < R) unknown[i] = 1;
  }
  const brushRefine = new Uint8Array(n);
  const brushKeep = new Uint8Array(n);
  const brushRemove = new Uint8Array(n);
  paintStrokes(brushRefine, w, h, opts.strokes, 'refine', region, shortPx);
  paintStrokes(brushKeep, w, h, opts.strokes, 'keep', region, shortPx);
  paintStrokes(brushRemove, w, h, opts.strokes, 'remove', region, shortPx);
  for (let i = 0; i < n; i++) if (brushRefine[i]) unknown[i] = 1;

  // Known in / out (outside the band)
  const kf = new Float32Array(n);
  const kb = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (unknown[i]) continue;
    if (fgHard[i]) kf[i] = 1;
    else kb[i] = 1;
  }
  for (let i = 0; i < n; i++) {
    if (brushKeep[i]) {
      kf[i] = 1;
      kb[i] = 0;
      unknown[i] = 0;
    } else if (brushRemove[i]) {
      kb[i] = 1;
      kf[i] = 0;
      unknown[i] = 0;
    }
  }

  // Local F / B colours: normalised blurs, at two scales (near first, far as fallback)
  const ch = (c: number, weight: Float32Array) => {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = (px[i * 4 + c] / 255) * weight[i];
    return a;
  };
  const est = (weight: Float32Array, rad: number) => {
    const wb = blur3(weight, w, h, rad);
    return {
      wb,
      r: blur3(ch(0, weight), w, h, rad),
      g: blur3(ch(1, weight), w, h, rad),
      b: blur3(ch(2, weight), w, h, rad),
    };
  };
  const Fn = est(kf, R * 1.2);
  const Bn = est(kb, R * 1.2);
  const Ff = est(kf, R * 4);
  const Bf = est(kb, R * 4);

  // Last resort for brushed areas far from any solid pixel: the region's average colours
  const globalMean = (weight: Float32Array): [number, number, number] | null => {
    let sw = 0,
      sr = 0,
      sg = 0,
      sb = 0;
    for (let i = 0; i < n; i += 3) {
      if (!weight[i]) continue;
      sw++;
      sr += px[i * 4];
      sg += px[i * 4 + 1];
      sb += px[i * 4 + 2];
    }
    return sw > 20 ? [sr / sw / 255, sg / sw / 255, sb / sw / 255] : null;
  };
  const gF = globalMean(kf);
  const gB = globalMean(kb);

  const alpha = new Float32Array(n);
  const conf = new Float32Array(n);
  const Fr = new Float32Array(n),
    Fg = new Float32Array(n),
    Fb = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const I0 = px[i * 4] / 255,
      I1 = px[i * 4 + 1] / 255,
      I2 = px[i * 4 + 2] / 255;
    const pick = (
      near: typeof Fn,
      far: typeof Fn,
      global: [number, number, number] | null,
    ): [number, number, number] | null => {
      if (near.wb[i] > 0.02) return [near.r[i] / near.wb[i], near.g[i] / near.wb[i], near.b[i] / near.wb[i]];
      if (far.wb[i] > 0.005) return [far.r[i] / far.wb[i], far.g[i] / far.wb[i], far.b[i] / far.wb[i]];
      return global;
    };
    const Fp = pick(Fn, Ff, gF);
    const Bp = pick(Bn, Bf, gB);
    const F = Fp ?? [I0, I1, I2];
    const B = Bp ?? [I0, I1, I2];
    Fr[i] = F[0];
    Fg[i] = F[1];
    Fb[i] = F[2];
    if (!unknown[i]) {
      alpha[i] = kf[i] ? 1 : kb[i] ? 0 : a0[i];
      conf[i] = 1;
      continue;
    }
    // No solid subject (or background) colour anywhere near: colour can't decide, keep the AI edge
    if (!Fp || !Bp) {
      alpha[i] = a0[i];
      conf[i] = 0;
      continue;
    }
    const d0 = F[0] - B[0],
      d1 = F[1] - B[1],
      d2 = F[2] - B[2];
    const dd = d0 * d0 + d1 * d1 + d2 * d2;
    const t = ((I0 - B[0]) * d0 + (I1 - B[1]) * d1 + (I2 - B[2]) * d2) / Math.max(1e-6, dd);
    const aMat = t < 0 ? 0 : t > 1 ? 1 : t;
    // How much to trust colour: F and B must differ; fall back to the AI edge otherwise
    // ...and the pixel must lie near the B→F line (far off it = a third colour, not a mix)
    const offX = I0 - (B[0] + aMat * d0),
      offY = I1 - (B[1] + aMat * d1),
      offZ = I2 - (B[2] + aMat * d2);
    const off = Math.sqrt(offX * offX + offY * offY + offZ * offZ);
    const c = Math.min(1, Math.sqrt(dd) / 0.25) * Math.max(0, 1 - off / 0.35);
    conf[i] = c;
    alpha[i] = aMat * c + a0[i] * (1 - c);
  }

  // Clean-up: self-guided filter (the matte guides itself), which removes colour noise in flat
  // areas but keeps strands, even where hair and background are equally bright
  const gr = Math.max(1, Math.round(1 + opts.smooth / 30));
  const e = 0.03 + (opts.smooth / 100) * 0.12;
  const q = opts.smooth > 0 ? guided(alpha, alpha, w, h, gr, e * e) : alpha;

  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let v = alpha[i];
    // Snap the last few percent at each end (colour noise), keep everything in between
    if (unknown[i]) v = (q[i] - 0.04) / 0.92;
    if (unknown[i] && opts.shift) v += (opts.shift / 50) * 0.25 * (1 - Math.abs(2 * v - 1));
    out[i] = Math.max(0, Math.min(255, Math.round(v * 255)));
  }
  return { alpha: out, w, h, box: region };
}

/**
 * Pull-push fill: spreads the colours of weighted pixels (weight 1 = known) into the unknown
 * ones, nearest colours winning, over any distance. Returns RGB floats (3 per pixel).
 */
function pullPush(rgb: Float32Array, wt: Float32Array, w: number, h: number): Float32Array {
  type Level = { w: number; h: number; c: Float32Array; a: Float32Array };
  const levels: Level[] = [];
  // premultiplied level 0
  const c0 = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) for (let k = 0; k < 3; k++) c0[i * 3 + k] = rgb[i * 3 + k] * wt[i];
  levels.push({ w, h, c: c0, a: Float32Array.from(wt) });
  while (levels[levels.length - 1].w > 1 || levels[levels.length - 1].h > 1) {
    const L = levels[levels.length - 1];
    const nw = Math.max(1, Math.ceil(L.w / 2)),
      nh = Math.max(1, Math.ceil(L.h / 2));
    const c = new Float32Array(nw * nh * 3),
      a = new Float32Array(nw * nh);
    for (let y = 0; y < L.h; y++)
      for (let x = 0; x < L.w; x++) {
        const s = y * L.w + x,
          d = (y >> 1) * nw + (x >> 1);
        a[d] += L.a[s];
        c[d * 3] += L.c[s * 3];
        c[d * 3 + 1] += L.c[s * 3 + 1];
        c[d * 3 + 2] += L.c[s * 3 + 2];
      }
    // normalise so a stays in 0..1 (a pixel with any known child counts as known)
    for (let i = 0; i < nw * nh; i++) {
      if (a[i] > 1) {
        const k = 1 / a[i];
        c[i * 3] *= k;
        c[i * 3 + 1] *= k;
        c[i * 3 + 2] *= k;
        a[i] = 1;
      }
    }
    levels.push({ w: nw, h: nh, c, a });
  }
  // push: fill each level's missing weight from the coarser level
  for (let l = levels.length - 2; l >= 0; l--) {
    const L = levels[l],
      P = levels[l + 1];
    for (let y = 0; y < L.h; y++)
      for (let x = 0; x < L.w; x++) {
        const i = y * L.w + x,
          p = (y >> 1) * P.w + (x >> 1);
        const miss = 1 - L.a[i];
        if (miss <= 0 || P.a[p] <= 0) continue;
        const k = miss / P.a[p];
        L.c[i * 3] += P.c[p * 3] * k;
        L.c[i * 3 + 1] += P.c[p * 3 + 1] * k;
        L.c[i * 3 + 2] += P.c[p * 3 + 2] * k;
        L.a[i] = 1;
      }
  }
  const L0 = levels[0];
  const out = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const a = Math.max(1e-6, L0.a[i]);
    out[i * 3] = L0.c[i * 3] / a;
    out[i * 3 + 1] = L0.c[i * 3 + 1] / a;
    out[i * 3 + 2] = L0.c[i * 3 + 2] / a;
  }
  return out;
}

/**
 * Colour decontamination for a cutout: a see-through edge pixel is a mix of the subject and
 * the old background, so its colour is rebuilt from the nearest solid subject colour.
 * `rgba` is the cutout (straight alpha), changed in place.
 */
export function decontaminate(rgba: Uint8ClampedArray, w: number, h: number, strength = 1) {
  const n = w * h;
  const wt = new Float32Array(n);
  const rgb = new Float32Array(n * 3);
  let any = false;
  for (let i = 0; i < n; i++) {
    rgb[i * 3] = rgba[i * 4];
    rgb[i * 3 + 1] = rgba[i * 4 + 1];
    rgb[i * 3 + 2] = rgba[i * 4 + 2];
    if (rgba[i * 4 + 3] >= 242) {
      wt[i] = 1;
      any = true;
    }
  }
  if (!any) return;
  const F = pullPush(rgb, wt, w, h);
  for (let i = 0; i < n; i++) {
    const a = rgba[i * 4 + 3];
    if (a === 0 || a >= 242) continue;
    const t = strength * Math.min(1, (255 - a) / 40);
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = rgba[i * 4 + c] * (1 - t) + F[i * 3 + c] * t;
  }
}
