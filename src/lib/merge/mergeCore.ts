/**
 * Photo merging (runs in merge.worker.ts, no DOM):
 *  - HDR: exposure fusion (Mertens et al.) of aligned brackets, blended through Laplacian pyramids.
 *  - Focus stack: the sharpest photo per area, blended through the same pyramids.
 *  - Panorama: Harris corners + patch descriptors, RANSAC homographies, gain compensation, feathered
 *    blend; perspective or cylindrical projection; optional crop to the fully covered rectangle.
 * Brackets and focus stacks are aligned with median threshold bitmaps (Ward), with a scale search for
 * focus stacks (focus breathing).
 */

export interface RGBA {
  w: number;
  h: number;
  d: Uint8ClampedArray;
}
export type Progress = (text: string, p: number) => void;

// ---------------------------------------------------------------------------
// basics
// ---------------------------------------------------------------------------

function toGray(img: RGBA): Float32Array {
  const n = img.w * img.h,
    g = new Float32Array(n),
    d = img.d;
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = (0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]) / 255;
  return g;
}

function resizeGray(src: Float32Array, w: number, h: number, W: number, H: number): Float32Array {
  const out = new Float32Array(W * H);
  // box-average when shrinking a lot, bilinear otherwise
  const fx = w / W,
    fy = h / H;
  if (fx >= 2 || fy >= 2) {
    for (let Y = 0; Y < H; Y++) {
      const y0 = Math.floor(Y * fy),
        y1 = Math.max(y0 + 1, Math.floor((Y + 1) * fy));
      for (let X = 0; X < W; X++) {
        const x0 = Math.floor(X * fx),
          x1 = Math.max(x0 + 1, Math.floor((X + 1) * fx));
        let s = 0,
          n = 0;
        for (let y = y0; y < y1 && y < h; y++) for (let x = x0; x < x1 && x < w; x++) ((s += src[y * w + x]), n++);
        out[Y * W + X] = n ? s / n : 0;
      }
    }
    return out;
  }
  for (let Y = 0; Y < H; Y++) {
    const sy = Math.min(h - 1, Math.max(0, (Y + 0.5) * fy - 0.5));
    const y0 = Math.floor(sy),
      y1 = Math.min(h - 1, y0 + 1),
      ty = sy - y0;
    for (let X = 0; X < W; X++) {
      const sx = Math.min(w - 1, Math.max(0, (X + 0.5) * fx - 0.5));
      const x0 = Math.floor(sx),
        x1 = Math.min(w - 1, x0 + 1),
        tx = sx - x0;
      const a = src[y0 * w + x0] + (src[y0 * w + x1] - src[y0 * w + x0]) * tx;
      const b = src[y1 * w + x0] + (src[y1 * w + x1] - src[y1 * w + x0]) * tx;
      out[Y * W + X] = a + (b - a) * ty;
    }
  }
  return out;
}

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r < 1) return src;
  const tmp = new Float32Array(w * h),
    out = new Float32Array(w * h);
  const k = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let s = 0;
    for (let x = -r; x <= r; x++) s += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = s * k;
      s += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s * k;
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

function absLaplacian(g: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const yu = y > 0 ? y - 1 : 0,
      yd = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const xl = x > 0 ? x - 1 : 0,
        xr = x < w - 1 ? x + 1 : w - 1;
      const c = g[y * w + x];
      out[y * w + x] = Math.abs(g[yu * w + x] + g[yd * w + x] + g[y * w + xl] + g[y * w + xr] - 4 * c);
    }
  }
  return out;
}

/** Bilinear RGB sample into out[0..2]; false when outside. */
function sample(img: RGBA, x: number, y: number, out: Float64Array): boolean {
  const { w, h, d } = img;
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return false;
  const x0 = Math.min(w - 2, Math.floor(x)),
    y0 = Math.min(h - 2, Math.floor(y));
  const tx = x - x0,
    ty = y - y0;
  const i00 = (y0 * w + x0) * 4,
    i01 = i00 + 4,
    i10 = i00 + w * 4,
    i11 = i10 + 4;
  for (let c = 0; c < 3; c++) {
    const a = d[i00 + c] + (d[i01 + c] - d[i00 + c]) * tx;
    const b = d[i10 + c] + (d[i11 + c] - d[i10 + c]) * tx;
    out[c] = a + (b - a) * ty;
  }
  return true;
}

// ---------------------------------------------------------------------------
// pyramids
// ---------------------------------------------------------------------------

interface Lvl {
  d: Float32Array;
  w: number;
  h: number;
}
const K5 = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16];

function down(l: Lvl): Lvl {
  const { d, w, h } = l;
  const W = Math.ceil(w / 2),
    H = Math.ceil(h / 2);
  const tmp = new Float32Array(W * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let X = 0; X < W; X++) {
      const x = 2 * X;
      let s = 0;
      for (let k = -2; k <= 2; k++) s += K5[k + 2] * d[row + Math.min(w - 1, Math.max(0, x + k))];
      tmp[y * W + X] = s;
    }
  }
  const out = new Float32Array(W * H);
  for (let Y = 0; Y < H; Y++) {
    const y = 2 * Y;
    for (let X = 0; X < W; X++) {
      let s = 0;
      for (let k = -2; k <= 2; k++) s += K5[k + 2] * tmp[Math.min(h - 1, Math.max(0, y + k)) * W + X];
      out[Y * W + X] = s;
    }
  }
  return { d: out, w: W, h: H };
}

/** Upsample l to w×h (bilinear on the coarse grid). */
function up(l: Lvl, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  const { d, w: W, h: H } = l;
  for (let y = 0; y < h; y++) {
    const sy = Math.min(H - 1, Math.max(0, y / 2));
    const y0 = Math.floor(sy),
      y1 = Math.min(H - 1, y0 + 1),
      ty = sy - y0;
    for (let x = 0; x < w; x++) {
      const sx = Math.min(W - 1, Math.max(0, x / 2));
      const x0 = Math.floor(sx),
        x1 = Math.min(W - 1, x0 + 1),
        tx = sx - x0;
      const a = d[y0 * W + x0] + (d[y0 * W + x1] - d[y0 * W + x0]) * tx;
      const b = d[y1 * W + x0] + (d[y1 * W + x1] - d[y1 * W + x0]) * tx;
      out[y * w + x] = a + (b - a) * ty;
    }
  }
  return out;
}

function gaussPyr(base: Lvl, n: number): Lvl[] {
  const p = [base];
  for (let i = 0; i < n; i++) p.push(down(p[i]));
  return p;
}
function lapPyr(base: Lvl, n: number): Lvl[] {
  const g = gaussPyr(base, n);
  const out: Lvl[] = [];
  for (let i = 0; i < n; i++) {
    const u = up(g[i + 1], g[i].w, g[i].h);
    const d = new Float32Array(g[i].d.length);
    for (let j = 0; j < d.length; j++) d[j] = g[i].d[j] - u[j];
    out.push({ d, w: g[i].w, h: g[i].h });
  }
  out.push(g[n]);
  return out;
}
function collapse(p: Lvl[]): Float32Array {
  let r = p[p.length - 1];
  for (let i = p.length - 2; i >= 0; i--) {
    const u = up(r, p[i].w, p[i].h);
    const d = p[i].d;
    for (let j = 0; j < u.length; j++) u[j] += d[j];
    r = { d: u, w: p[i].w, h: p[i].h };
  }
  return r.d;
}

/** Blend same-size images with per-pixel weights (normalized here) through Laplacian pyramids. */
function pyramidBlend(imgs: RGBA[], weights: Float32Array[], onP: Progress, p0: number, p1: number): RGBA {
  const { w, h } = imgs[0];
  const n = w * h;
  // normalize
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const wt of weights) s += wt[i];
    if (s > 1e-20) for (const wt of weights) wt[i] /= s;
    else for (const wt of weights) wt[i] = 1 / weights.length;
  }
  const levels = Math.max(1, Math.min(8, Math.floor(Math.log2(Math.min(w, h))) - 3));
  let acc: Lvl[][] | null = null;
  for (let k = 0; k < imgs.length; k++) {
    onP(`Blending photo ${k + 1} of ${imgs.length}`, p0 + ((p1 - p0) * k) / imgs.length);
    const gw = gaussPyr({ d: weights[k], w, h }, levels);
    const d = imgs[k].d;
    for (let c = 0; c < 3; c++) {
      const ch = new Float32Array(n);
      for (let i = 0, j = c; i < n; i++, j += 4) ch[i] = d[j];
      const lp = lapPyr({ d: ch, w, h }, levels);
      if (!acc) acc = [[], [], []];
      if (!acc[c].length) for (const l of lp) acc[c].push({ d: new Float32Array(l.d.length), w: l.w, h: l.h });
      for (let l = 0; l <= levels; l++) {
        const a = acc[c][l].d,
          ld = lp[l].d,
          wd = gw[l].d;
        for (let i = 0; i < a.length; i++) a[i] += wd[i] * ld[i];
      }
    }
  }
  const out = new Uint8ClampedArray(n * 4);
  for (let c = 0; c < 3; c++) {
    const r = collapse(acc![c]);
    for (let i = 0, j = c; i < n; i++, j += 4) out[j] = r[i];
  }
  for (let j = 3; j < out.length; j += 4) out[j] = 255;
  return { w, h, d: out };
}

// ---------------------------------------------------------------------------
// alignment: median threshold bitmaps find roughly how the photos sit, then a least-squares fit
// places them to a fraction of a pixel, with the slight rotation and zoom of a handheld shot
// ---------------------------------------------------------------------------

interface Sim {
  s: number;
  tx: number;
  ty: number;
}

/** Around the middle of the photo: u = a·x − b·y + tx, v = b·x + a·y + ty. */
interface Place {
  a: number;
  b: number;
  tx: number;
  ty: number;
}

function mtb(g: Float32Array) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.length; i++) hist[Math.min(255, Math.max(0, Math.round(g[i] * 255)))]++;
  let c = 0,
    med = 0;
  for (; med < 256; med++) if ((c += hist[med]) >= g.length / 2) break;
  const m = med / 255,
    b = new Uint8Array(g.length),
    e = new Uint8Array(g.length);
  for (let i = 0; i < g.length; i++) {
    b[i] = g[i] > m ? 1 : 0;
    e[i] = Math.abs(g[i] - m) > 4 / 255 ? 1 : 0;
  }
  return { b, e };
}

function mtbCost(r: ReturnType<typeof mtb>, m: ReturnType<typeof mtb>, w: number, h: number, t: Sim): number {
  const cx = w / 2,
    cy = h / 2;
  let bad = 0,
    n = 0;
  const step = w * h > 40000 ? 2 : 1;
  for (let y = 0; y < h; y += step) {
    const my = Math.round(t.s * (y - cy) + cy + t.ty);
    if (my < 0 || my >= h) continue;
    for (let x = 0; x < w; x += step) {
      const mx = Math.round(t.s * (x - cx) + cx + t.tx);
      if (mx < 0 || mx >= w) continue;
      const i = y * w + x,
        j = my * w + mx;
      if (r.e[i] && m.e[j]) {
        n++;
        if (r.b[i] !== m.b[j]) bad++;
      }
    }
  }
  return n > 50 ? bad / n : 1;
}

/** Where to read the moving image from, for each reference pixel (in alignment-grid pixels). */
function alignPair(ref: Float32Array, mov: Float32Array, w: number, h: number, scaleSearch: boolean): Sim {
  const pr: Lvl[] = [{ d: ref, w, h }],
    pm: Lvl[] = [{ d: mov, w, h }];
  while (Math.min(pr[pr.length - 1].w, pr[pr.length - 1].h) > 48) {
    pr.push(down(pr[pr.length - 1]));
    pm.push(down(pm[pm.length - 1]));
  }
  const top = pr.length - 1;
  const bitsR = pr.map((l) => mtb(l.d)),
    bitsM = pm.map((l) => mtb(l.d));
  let best: Sim = { s: 1, tx: 0, ty: 0 };
  let bestC = Infinity;
  const scales = scaleSearch ? Array.from({ length: 17 }, (_, i) => 0.96 + i * 0.005) : [1];
  const L = pr[top];
  for (const s of scales)
    for (let ty = -5; ty <= 5; ty++)
      for (let tx = -5; tx <= 5; tx++) {
        const c = mtbCost(bitsR[top], bitsM[top], L.w, L.h, { s, tx, ty });
        if (c < bestC) ((bestC = c), (best = { s, tx, ty }));
      }
  for (let l = top - 1; l >= 0; l--) {
    const { w: lw, h: lh } = pr[l];
    const fx = lw / pr[l + 1].w,
      fy = lh / pr[l + 1].h;
    const base: Sim = { s: best.s, tx: best.tx * fx, ty: best.ty * fy };
    bestC = Infinity;
    const ds = scaleSearch ? [-0.0025, 0, 0.0025] : [0];
    for (const d of ds)
      for (let ty = -1; ty <= 1; ty++)
        for (let tx = -1; tx <= 1; tx++) {
          const t = { s: base.s + d, tx: Math.round(base.tx) + tx, ty: Math.round(base.ty) + ty };
          const c = mtbCost(bitsR[l], bitsM[l], lw, lh, t);
          if (c < bestC) ((bestC = c), (best = t));
        }
  }
  return best;
}

/** Detail only, at an even strength: the same for a dark and a bright shot, sharp or slightly out of focus. */
function detail(g: Float32Array, w: number, h: number) {
  const soft = boxBlur(boxBlur(g, w, h, 1), w, h, 1);
  const mean = boxBlur(soft, w, h, 12);
  const sq = new Float32Array(soft.length);
  for (let i = 0; i < sq.length; i++) sq[i] = (soft[i] - mean[i]) ** 2;
  const dev = boxBlur(sq, w, h, 12);
  const d = new Float32Array(soft.length);
  // burnt out and black parts say nothing about where the photo sits
  for (let i = 0; i < d.length; i++)
    d[i] = soft[i] > 0.985 || soft[i] < 0.012 ? NaN : (soft[i] - mean[i]) / Math.sqrt(dev[i] + 1e-4);
  return d;
}

/** Improves `from` until the two photos' detail lies on top of each other. `cost`: what still differs. */
function fitPlace(ref: Float32Array, mov: Float32Array, w: number, h: number, from: Place) {
  const cx = w / 2,
    cy = h / 2,
    half = Math.max(w, h) / 2;
  const step = w * h > 200000 ? 2 : 1;
  const wanted = (w * h) / (step * step);

  /** One look at the photos: the cost, and the normal equations for the next move. */
  const look = (p: Place) => {
    const A = new Float64Array(16),
      g = new Float64Array(4),
      J = new Float64Array(4);
    let sum = 0,
      n = 0;
    for (let y = 1; y < h - 1; y += step)
      for (let x = 1; x < w - 1; x += step) {
        const r = ref[y * w + x];
        if (r !== r) continue;
        const X = x - cx,
          Y = y - cy;
        const u = p.a * X - p.b * Y + cx + p.tx,
          v = p.b * X + p.a * Y + cy + p.ty;
        if (u < 0 || v < 0 || u >= w - 1 || v >= h - 1) continue;
        const x0 = Math.floor(u),
          y0 = Math.floor(v),
          fx = u - x0,
          fy = v - y0,
          i = y0 * w + x0;
        const m00 = mov[i],
          m01 = mov[i + 1],
          m10 = mov[i + w],
          m11 = mov[i + w + 1];
        const top = m00 + (m01 - m00) * fx,
          bottom = m10 + (m11 - m10) * fx;
        const e = top + (bottom - top) * fy - r;
        if (e !== e) continue;
        const gx = (m01 - m00) * (1 - fy) + (m11 - m10) * fy,
          gy = bottom - top;
        const q = 1 / (1 + 4 * e * e); // things that moved count for little
        sum += e * e * q;
        n++;
        J[0] = (gx * X + gy * Y) / half;
        J[1] = (gy * X - gx * Y) / half;
        J[2] = gx;
        J[3] = gy;
        for (let k = 0; k < 4; k++) {
          g[k] += q * J[k] * e;
          for (let l = k; l < 4; l++) A[k * 4 + l] += q * J[k] * J[l];
        }
      }
    return { A, g, cost: n > wanted * 0.2 ? sum / n : Infinity };
  };

  let place = from,
    at = look(place),
    damp = 1e-3;
  for (let round = 0; round < 25 && at.cost < Infinity; round++) {
    const move = solve4(at.A, at.g, damp);
    if (!move) break;
    const next: Place = {
      a: place.a - move[0] / half,
      b: place.b - move[1] / half,
      tx: place.tx - move[2],
      ty: place.ty - move[3],
    };
    const there = look(next);
    if (there.cost < at.cost) {
      ((place = next), (at = there), (damp = Math.max(1e-6, damp / 5)));
      if (Math.max(...move.map(Math.abs)) < 0.005) break;
    } else if ((damp *= 10) > 1e3) break;
  }
  return { place, cost: at.cost };
}

/** (A + damping) · x = g for a symmetric 4×4 given by its upper half; null when it has no answer. */
function solve4(A: Float64Array, g: Float64Array, damp: number): number[] | null {
  const m = [0, 1, 2, 3].map((r) => [
    ...[0, 1, 2, 3].map((c) => A[Math.min(r, c) * 4 + Math.max(r, c)] * (r === c ? 1 + damp : 1)),
    g[r],
  ]);
  for (let c = 0; c < 4; c++) {
    let p = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-9) return null;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < 4; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let k = c; k < 5; k++) m[r][k] -= f * m[c][k];
    }
  }
  return m.map((row, r) => row[4] / row[r]);
}

/** The four corners of a photo, as this place moves them. */
const cornersAt = (p: Place, w: number, h: number) =>
  [-1, 1].flatMap((sx) =>
    [-1, 1].map((sy) => {
      const X = (sx * w) / 2,
        Y = (sy * h) / 2;
      return { X, Y, u: p.a * X - p.b * Y + p.tx, v: p.b * X + p.a * Y + p.ty };
    }),
  );

function warpPlace(img: RGBA, p: Place): RGBA {
  const { w, h } = img;
  const out = new Uint8ClampedArray(w * h * 4);
  const px = new Float64Array(3);
  const cx = w / 2,
    cy = h / 2;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const X = x - cx,
        Y = y - cy;
      sample(
        img,
        Math.min(w - 1, Math.max(0, p.a * X - p.b * Y + cx + p.tx)),
        Math.min(h - 1, Math.max(0, p.b * X + p.a * Y + cy + p.ty)),
        px,
      );
      const o = (y * w + x) * 4;
      out[o] = px[0];
      out[o + 1] = px[1];
      out[o + 2] = px[2];
      out[o + 3] = 255;
    }
  return { w, h, d: out };
}

/** Align every photo to the middle one (brackets: the middle exposure). Same sizes required. */
function alignStack(imgs: RGBA[], scaleSearch: boolean, onP: Progress): { out: RGBA[]; crop: number } {
  const { w, h } = imgs[0];
  const k = Math.min(1, 900 / Math.max(w, h));
  const aw = Math.max(8, Math.round(w * k)),
    ah = Math.max(8, Math.round(h * k));
  const grays = imgs.map((im) => resizeGray(toGray(im), w, h, aw, ah));
  const refI = Math.floor(imgs.length / 2);
  const refDetail = detail(grays[refI], aw, ah);
  let crop = 0;
  const out = imgs.map((im, i) => {
    if (i === refI) return im;
    onP(`Lining up photo ${i + 1}`, 0.05 + (0.25 * i) / imgs.length);
    const rough = alignPair(grays[refI], grays[i], aw, ah, scaleSearch);
    const mov = detail(grays[i], aw, ah);
    // from the rough answer and from "not moved at all": whichever ends up closer
    const fits = [
      { a: rough.s, b: 0, tx: rough.tx, ty: rough.ty },
      { a: 1, b: 0, tx: 0, ty: 0 },
    ].map((from) => fitPlace(refDetail, mov, aw, ah, from));
    const best = fits[0].cost < fits[1].cost ? fits[0] : fits[1];
    // too little in common to tell (nearly all burnt out): the rough answer is what there is
    const p = best.cost < Infinity ? best.place : { a: rough.s, b: 0, tx: rough.tx, ty: rough.ty };
    const full: Place = { a: p.a, b: p.b, tx: p.tx * (w / aw), ty: p.ty * (h / ah) };
    const corners = cornersAt(full, w, h);
    if (corners.every((c) => Math.hypot(c.u - c.X, c.v - c.Y) < 0.3)) return im;
    // how much of the border is filled by stretching edge pixels
    for (const c of corners) crop = Math.max(crop, Math.abs(c.u) / w - 0.5, Math.abs(c.v) / h - 0.5);
    return warpPlace(im, full);
  });
  return { out, crop };
}

function cropRGBA(img: RGBA, x0: number, y0: number, W: number, H: number): RGBA {
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    out.set(img.d.subarray(((y + y0) * img.w + x0) * 4, ((y + y0) * img.w + x0 + W) * 4), y * W * 4);
  return { w: W, h: H, d: out };
}
function trimBorder(img: RGBA, frac: number): RGBA {
  if (frac <= 0.001) return img;
  const fx = Math.min(0.2, frac + 0.002);
  const x0 = Math.ceil(img.w * fx),
    y0 = Math.ceil(img.h * fx);
  return cropRGBA(img, x0, y0, img.w - 2 * x0, img.h - 2 * y0);
}

function sameSize(imgs: RGBA[]) {
  const { w, h } = imgs[0];
  if (imgs.some((i) => i.w !== w || i.h !== h))
    throw new Error(
      'These photos have different sizes or orientations; brackets and focus stacks must be shot the same way',
    );
}

// ---------------------------------------------------------------------------
// HDR (exposure fusion) and focus stacking
// ---------------------------------------------------------------------------

export function mergeHdr(imgs: RGBA[], opts: { align: boolean }, onP: Progress): RGBA {
  sameSize(imgs);
  const { out: al, crop } = opts.align ? alignStack(imgs, false, onP) : { out: imgs, crop: 0 };
  onP('Weighing exposures', 0.32);
  const { w, h } = al[0];
  const n = w * h;
  const sig2 = 2 * 0.2 * 0.2;
  const weights = al.map((im) => {
    const g = toGray(im);
    const C = absLaplacian(g, w, h);
    const W = new Float32Array(n);
    const d = im.d;
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const r = d[j] / 255,
        gg = d[j + 1] / 255,
        b = d[j + 2] / 255;
      const mu = (r + gg + b) / 3;
      const S = Math.sqrt(((r - mu) ** 2 + (gg - mu) ** 2 + (b - mu) ** 2) / 3);
      const E =
        Math.exp(-((r - 0.5) ** 2) / sig2) * Math.exp(-((gg - 0.5) ** 2) / sig2) * Math.exp(-((b - 0.5) ** 2) / sig2);
      W[i] = (C[i] + 0.02) * (S + 0.05) * E + 1e-12;
    }
    return W;
  });
  const out = pyramidBlend(al, weights, onP, 0.4, 0.98);
  return trimBorder(out, crop);
}

export function mergeFocus(imgs: RGBA[], opts: { align: boolean }, onP: Progress): RGBA {
  sameSize(imgs);
  const { out: al, crop } = opts.align ? alignStack(imgs, true, onP) : { out: imgs, crop: 0 };
  onP('Finding the sharpest parts', 0.32);
  const { w, h } = al[0];
  const n = w * h;
  const r = Math.max(2, Math.round(Math.min(w, h) / 300));
  const sharp = al.map((im) => boxBlur(absLaplacian(boxBlur(toGray(im), w, h, 1), w, h), w, h, r));
  const weights = al.map(() => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    let bi = 0,
      bv = -1;
    for (let k = 0; k < sharp.length; k++) if (sharp[k][i] > bv) ((bv = sharp[k][i]), (bi = k));
    if (bv < 1e-4) for (const wt of weights) wt[i] = 1;
    else weights[bi][i] = 1;
  }
  const out = pyramidBlend(al, weights, onP, 0.4, 0.98);
  return trimBorder(out, crop);
}

// ---------------------------------------------------------------------------
// panorama
// ---------------------------------------------------------------------------

interface Feat {
  x: number;
  y: number;
  desc: Float32Array;
}

function harris(g: Float32Array, w: number, h: number, max: number): { x: number; y: number }[] {
  const ix = new Float32Array(w * h),
    iy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      ix[i] = (g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1]) / 8;
      iy[i] = (g[i + w - 1] + 2 * g[i + w] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - w] - g[i - w + 1]) / 8;
    }
  const xx = new Float32Array(w * h),
    yy = new Float32Array(w * h),
    xy = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) ((xx[i] = ix[i] * ix[i]), (yy[i] = iy[i] * iy[i]), (xy[i] = ix[i] * iy[i]));
  const a = boxBlur(boxBlur(xx, w, h, 2), w, h, 1),
    b = boxBlur(boxBlur(yy, w, h, 2), w, h, 1),
    c = boxBlur(boxBlur(xy, w, h, 2), w, h, 1);
  const R = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) R[i] = a[i] * b[i] - c[i] * c[i] - 0.04 * (a[i] + b[i]) ** 2;
  // local maxima away from the border, spread over a grid
  const border = 22,
    gx = 12,
    gy = 9,
    per = Math.ceil(max / (gx * gy)) + 2;
  const cells: { x: number; y: number; r: number }[][] = Array.from({ length: gx * gy }, () => []);
  for (let y = border; y < h - border; y++)
    for (let x = border; x < w - border; x++) {
      const v = R[y * w + x];
      if (v < 1e-7) continue;
      let ok = true;
      for (let dy = -3; dy <= 3 && ok; dy++)
        for (let dx = -3; dx <= 3; dx++)
          if ((dx || dy) && R[(y + dy) * w + x + dx] > v) {
            ok = false;
            break;
          }
      if (!ok) continue;
      const ci = Math.min(gy - 1, Math.floor((y / h) * gy)) * gx + Math.min(gx - 1, Math.floor((x / w) * gx));
      cells[ci].push({ x, y, r: v });
    }
  const pts: { x: number; y: number }[] = [];
  for (const cl of cells) {
    cl.sort((p, q) => q.r - p.r);
    for (const p of cl.slice(0, per)) pts.push(p);
  }
  return pts;
}

function describe(g: Float32Array, w: number, h: number, pts: { x: number; y: number }[]): Feat[] {
  const bl = boxBlur(boxBlur(g, w, h, 2), w, h, 2);
  const out: Feat[] = [];
  for (const p of pts) {
    const desc = new Float32Array(64);
    let m = 0;
    for (let j = 0; j < 8; j++)
      for (let i = 0; i < 8; i++) {
        const x = Math.round(p.x + (i - 3.5) * 5),
          y = Math.round(p.y + (j - 3.5) * 5);
        const v = bl[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
        desc[j * 8 + i] = v;
        m += v;
      }
    m /= 64;
    let s = 0;
    for (let i = 0; i < 64; i++) ((desc[i] -= m), (s += desc[i] * desc[i]));
    s = Math.sqrt(s);
    if (s < 0.02) continue; // flat patch
    for (let i = 0; i < 64; i++) desc[i] /= s;
    out.push({ x: p.x, y: p.y, desc });
  }
  return out;
}

function matchFeats(a: Feat[], b: Feat[]): [number, number][] {
  const best = (f: Feat, set: Feat[]) => {
    let b1 = Infinity,
      b2 = Infinity,
      bi = -1;
    for (let j = 0; j < set.length; j++) {
      const d2 = set[j].desc;
      let s = 0;
      for (let k = 0; k < 64; k++) {
        const t = f.desc[k] - d2[k];
        s += t * t;
        if (s > b2) break;
      }
      if (s < b1) ((b2 = b1), (b1 = s), (bi = j));
      else if (s < b2) b2 = s;
    }
    return b1 < 0.49 * b2 ? bi : -1;
  };
  const ab = a.map((f) => best(f, b));
  const out: [number, number][] = [];
  ab.forEach((j, i) => {
    if (j >= 0 && best(b[j], a) === i) out.push([i, j]);
  });
  return out;
}

type H3 = number[];
const hApply = (H: H3, x: number, y: number): [number, number, number] => {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w, w];
};
function hMul(A: H3, B: H3): H3 {
  const o = new Array(9).fill(0);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += A[r * 3 + k] * B[k * 3 + c];
  return o;
}
function hInv(m: H3): H3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h,
    B = -(d * i - f * g),
    C = d * h - e * g;
  const det = a * A + b * B + c * C || 1e-12;
  return [
    A / det,
    -(b * i - c * h) / det,
    (b * f - c * e) / det,
    B / det,
    (a * i - c * g) / det,
    -(a * f - c * d) / det,
    C / det,
    -(a * h - b * g) / det,
    (a * e - b * d) / det,
  ];
}
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** Homography mapping src → dst (DLT, Hartley normalized, least squares). */
function fitH(src: [number, number][], dst: [number, number][]): H3 | null {
  const norm = (p: [number, number][]) => {
    let mx = 0,
      my = 0;
    for (const q of p) ((mx += q[0]), (my += q[1]));
    mx /= p.length;
    my /= p.length;
    let d = 0;
    for (const q of p) d += Math.hypot(q[0] - mx, q[1] - my);
    const s = Math.SQRT2 / Math.max(1e-9, d / p.length);
    return {
      T: [s, 0, -s * mx, 0, s, -s * my, 0, 0, 1],
      p: p.map((q) => [s * (q[0] - mx), s * (q[1] - my)] as [number, number]),
    };
  };
  const ns = norm(src),
    nd = norm(dst);
  const A: number[][] = Array.from({ length: 8 }, () => new Array(8).fill(0));
  const b = new Array(8).fill(0);
  for (let i = 0; i < src.length; i++) {
    const [x, y] = ns.p[i],
      [u, v] = nd.p[i];
    const rows: [number[], number][] = [
      [[x, y, 1, 0, 0, 0, -u * x, -u * y], u],
      [[0, 0, 0, x, y, 1, -v * x, -v * y], v],
    ];
    for (const [r, t] of rows)
      for (let j = 0; j < 8; j++) {
        b[j] += r[j] * t;
        for (let k = 0; k < 8; k++) A[j][k] += r[j] * r[k];
      }
  }
  const h = solve(A, b);
  if (!h) return null;
  const Hn = [...h, 1];
  const H = hMul(hInv(nd.T), hMul(Hn, ns.T));
  const s = H[8] || 1e-12;
  return H.map((v) => v / s);
}

function ransacH(src: [number, number][], dst: [number, number][], thr: number): { H: H3; inl: number[] } | null {
  if (src.length < 8) return null;
  let best: number[] = [];
  let rnd = 12345;
  const rand = (n: number) => (rnd = (rnd * 1103515245 + 12345) >>> 0) % n;
  const t2 = thr * thr;
  for (let it = 0; it < 900; it++) {
    const ids = new Set<number>();
    while (ids.size < 4) ids.add(rand(src.length));
    const s = [...ids];
    const H = fitH(
      s.map((i) => src[i]),
      s.map((i) => dst[i]),
    );
    if (!H) continue;
    const inl: number[] = [];
    for (let i = 0; i < src.length; i++) {
      const [u, v, w] = hApply(H, src[i][0], src[i][1]);
      if (w > 0 && (u - dst[i][0]) ** 2 + (v - dst[i][1]) ** 2 < t2) inl.push(i);
    }
    if (inl.length > best.length) best = inl;
  }
  if (best.length < 10) return null;
  let H = fitH(
    best.map((i) => src[i]),
    best.map((i) => dst[i]),
  );
  if (!H) return null;
  const inl: number[] = [];
  for (let i = 0; i < src.length; i++) {
    const [u, v, w] = hApply(H, src[i][0], src[i][1]);
    if (w > 0 && (u - dst[i][0]) ** 2 + (v - dst[i][1]) ** 2 < t2 * 2) inl.push(i);
  }
  H =
    fitH(
      inl.map((i) => src[i]),
      inl.map((i) => dst[i]),
    ) ?? H;
  return { H, inl };
}

/** Affine (6 params) least squares, src → dst. */
function fitAffine(src: [number, number][], dst: [number, number][]): H3 | null {
  const A: number[][] = Array.from({ length: 3 }, () => [0, 0, 0]);
  const bx = [0, 0, 0],
    by = [0, 0, 0];
  for (let i = 0; i < src.length; i++) {
    const r = [src[i][0], src[i][1], 1];
    for (let j = 0; j < 3; j++) {
      bx[j] += r[j] * dst[i][0];
      by[j] += r[j] * dst[i][1];
      for (let k = 0; k < 3; k++) A[j][k] += r[j] * r[k];
    }
  }
  const px = solve(
      A.map((r) => [...r]),
      bx,
    ),
    py = solve(
      A.map((r) => [...r]),
      by,
    );
  return px && py ? [px[0], px[1], px[2], py[0], py[1], py[2], 0, 0, 1] : null;
}

function focalFromH(H: H3): number | null {
  const h = H.map((v) => v / H[8]);
  let f0 = 0,
    f1 = 0,
    ok0 = true,
    ok1 = true;
  let d1 = h[6] * h[7],
    d2 = (h[7] - h[6]) * (h[7] + h[6]);
  let v1 = -(h[0] * h[1] + h[3] * h[4]) / d1,
    v2 = (h[0] * h[0] + h[3] * h[3] - h[1] * h[1] - h[4] * h[4]) / d2;
  if (v1 < v2) [v1, v2] = [v2, v1];
  if (v1 > 0 && v2 > 0) f1 = Math.sqrt(Math.abs(d1) > Math.abs(d2) ? v1 : v2);
  else if (v1 > 0) f1 = Math.sqrt(v1);
  else ok1 = false;
  d1 = h[0] * h[3] + h[1] * h[4];
  d2 = h[0] * h[0] + h[1] * h[1] - h[3] * h[3] - h[4] * h[4];
  v1 = (-h[2] * h[5]) / d1;
  v2 = (h[5] * h[5] - h[2] * h[2]) / d2;
  if (v1 < v2) [v1, v2] = [v2, v1];
  if (v1 > 0 && v2 > 0) f0 = Math.sqrt(Math.abs(d1) > Math.abs(d2) ? v1 : v2);
  else if (v1 > 0) f0 = Math.sqrt(v1);
  else ok0 = false;
  return ok0 && ok1 && isFinite(f0 * f1) ? Math.sqrt(f0 * f1) : null;
}

export type Projection = 'auto' | 'perspective' | 'cylindrical';

export function mergePanorama(
  imgs: RGBA[],
  opts: { projection: Projection; crop: boolean; maxPixels: number },
  onP: Progress,
): { img: RGBA; used: number; projection: 'perspective' | 'cylindrical'; dropped: number[] } {
  const N = imgs.length;
  // features at ~1000 px
  const feats: Feat[][] = [];
  const fscale: number[] = [];
  for (let i = 0; i < N; i++) {
    onP(`Finding details in photo ${i + 1}`, 0.02 + (0.2 * i) / N);
    const im = imgs[i];
    const k = Math.min(1, 1000 / Math.max(im.w, im.h));
    const fw = Math.round(im.w * k),
      fh = Math.round(im.h * k);
    const g = resizeGray(toGray(im), im.w, im.h, fw, fh);
    feats.push(describe(g, fw, fh, harris(g, fw, fh, 900)));
    fscale.push(1 / k);
  }
  // pairwise
  type Edge = { i: number; j: number; H: H3; n: number; src: [number, number][]; dst: [number, number][] };
  const edges: Edge[] = [];
  let pi = 0;
  const pairs = (N * (N - 1)) / 2;
  for (let i = 0; i < N; i++)
    for (let j = i + 1; j < N; j++) {
      onP('Matching overlaps', 0.22 + (0.2 * pi++) / pairs);
      const m = matchFeats(feats[i], feats[j]);
      // in working-image pixels; maps j → i
      const src = m.map(([, b]) => [feats[j][b].x * fscale[j], feats[j][b].y * fscale[j]] as [number, number]);
      const dst = m.map(([a]) => [feats[i][a].x * fscale[i], feats[i][a].y * fscale[i]] as [number, number]);
      const r = ransacH(src, dst, 3 * Math.max(fscale[i], fscale[j]));
      if (!r || r.inl.length < 12 || r.inl.length < 8 + 0.25 * m.length) continue;
      edges.push({ i, j, H: r.H, n: r.inl.length, src: r.inl.map((k) => src[k]), dst: r.inl.map((k) => dst[k]) });
    }
  if (!edges.length)
    throw new Error(
      "These photos don't seem to overlap. Panoramas need each photo to share about a third with the next",
    );
  // reference: most connected; spanning tree by strongest overlaps (Prim)
  const score = new Array(N).fill(0);
  for (const e of edges) ((score[e.i] += e.n), (score[e.j] += e.n));
  const ref = score.indexOf(Math.max(...score));
  const toRef: (H3 | null)[] = new Array(N).fill(null);
  toRef[ref] = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const parent: { p: number; e: Edge }[] = [];
  for (;;) {
    let best: { e: Edge; from: number; to: number } | null = null;
    for (const e of edges) {
      const a = toRef[e.i] != null,
        b = toRef[e.j] != null;
      if (a === b) continue;
      if (!best || e.n > best.e.n) best = { e, from: a ? e.i : e.j, to: a ? e.j : e.i };
    }
    if (!best) break;
    // H maps j → i; we need to → from
    const Hto = best.to === best.e.j ? best.e.H : hInv(best.e.H);
    toRef[best.to] = hMul(toRef[best.from]!, Hto);
    parent[best.to] = { p: best.from, e: best.e };
  }
  const dropped = toRef.map((h, i) => (h ? -1 : i)).filter((i) => i >= 0);
  const used = toRef.map((h, i) => (h ? i : -1)).filter((i) => i >= 0);
  if (used.length < 2) throw new Error("Couldn't line up these photos");

  // projection
  const R = imgs[ref];
  const perspBox = () => {
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity,
      bad = false;
    for (const i of used) {
      const im = imgs[i];
      for (const [x, y] of [
        [0, 0],
        [im.w, 0],
        [im.w, im.h],
        [0, im.h],
      ]) {
        const [u, v, w] = hApply(toRef[i]!, x, y);
        if (w <= 0.05) bad = true;
        x0 = Math.min(x0, u);
        y0 = Math.min(y0, v);
        x1 = Math.max(x1, u);
        y1 = Math.max(y1, v);
      }
    }
    return { x0, y0, x1, y1, bad };
  };
  let proj: 'perspective' | 'cylindrical' = opts.projection === 'cylindrical' ? 'cylindrical' : 'perspective';
  let pb = perspBox();
  if (opts.projection === 'auto' && (pb.bad || pb.x1 - pb.x0 > 2.6 * R.w || pb.y1 - pb.y0 > 2.6 * R.h))
    proj = 'cylindrical';
  if (proj === 'perspective' && pb.bad)
    throw new Error('These photos cover too wide a view for a flat panorama; try Cylindrical');

  // cylindrical: focal length from the homographies, then affine fits between cylinder coordinates
  let f = 0;
  const cylA: (H3 | null)[] = new Array(N).fill(null);
  const toCyl = (i: number, x: number, y: number): [number, number] => {
    const im = imgs[i];
    const xc = x - im.w / 2,
      yc = y - im.h / 2;
    return [f * Math.atan2(xc, f), (f * yc) / Math.hypot(xc, f)];
  };
  if (proj === 'cylindrical') {
    const fs = edges
      .map((e) => focalFromH(e.H))
      .filter((v): v is number => v != null && v > 0.3 * R.w && v < 6 * R.w)
      .sort((a, b) => a - b);
    f = fs.length ? fs[Math.floor(fs.length / 2)] : 0.9 * Math.max(R.w, R.h);
    cylA[ref] = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    // walk the tree in the order the nodes were added
    const order = [ref];
    for (let guard = 0; order.length < used.length && guard < N * N; guard++)
      for (const i of used) if (!order.includes(i) && parent[i] && order.includes(parent[i].p)) order.push(i);
    for (const i of order.slice(1)) {
      const { p, e } = parent[i];
      // e maps j → i (src in j, dst in i)
      const [from, fromPts, toPts] = e.j === i ? [e.j, e.src, e.dst] : [e.i, e.dst, e.src];
      const s = fromPts.map(([x, y]) => toCyl(from, x, y));
      const d = toPts.map(([x, y]) => toCyl(p, x, y));
      const A = fitAffine(s, d);
      if (!A) throw new Error("Couldn't line up these photos");
      cylA[i] = hMul(cylA[p]!, A);
    }
  }

  // gain compensation (exposure differences) from patches around matched points
  onP('Evening out exposure', 0.45);
  const lum = (im: RGBA, x: number, y: number) => {
    let s = 0,
      n = 0;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const xx = Math.round(x + dx),
          yy = Math.round(y + dy);
        if (xx < 0 || yy < 0 || xx >= im.w || yy >= im.h) continue;
        const o = (yy * im.w + xx) * 4;
        s += 0.299 * im.d[o] + 0.587 * im.d[o + 1] + 0.114 * im.d[o + 2];
        n++;
      }
    return n ? s / n : 0;
  };
  const gain = new Array(N).fill(1);
  {
    const idx = new Map(used.map((u, k) => [u, k]));
    const M = used.length;
    const A = Array.from({ length: M }, () => new Array(M).fill(0));
    const b = new Array(M).fill(0);
    const alpha = 1 / 100,
      beta = 1 / 0.01;
    for (const e of edges) {
      const a = idx.get(e.i),
        c = idx.get(e.j);
      if (a == null || c == null) continue;
      let Ii = 0,
        Ij = 0;
      for (let k = 0; k < e.src.length; k++)
        ((Ij += lum(imgs[e.j], e.src[k][0], e.src[k][1])), (Ii += lum(imgs[e.i], e.dst[k][0], e.dst[k][1])));
      const n = e.src.length;
      Ii /= n;
      Ij /= n;
      for (const [p, q, Ip, Iq] of [
        [a, c, Ii, Ij],
        [c, a, Ij, Ii],
      ] as const) {
        A[p][p] += n * (alpha * Ip * Ip + beta);
        A[p][q] -= n * alpha * Ip * Iq;
        b[p] += n * beta;
      }
    }
    const g = solve(A, b);
    if (g) used.forEach((u, k) => (gain[u] = Math.max(0.5, Math.min(2, g[k]))));
  }

  // canvas bounds
  let box: { x0: number; y0: number; x1: number; y1: number };
  if (proj === 'perspective') box = pb;
  else {
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const i of used) {
      const im = imgs[i];
      for (let t = 0; t <= 16; t++)
        for (const [x, y] of [
          [(im.w * t) / 16, 0],
          [(im.w * t) / 16, im.h],
          [0, (im.h * t) / 16],
          [im.w, (im.h * t) / 16],
        ]) {
          const c = toCyl(i, x, y);
          const [u, v] = hApply(cylA[i]!, c[0], c[1]);
          x0 = Math.min(x0, u);
          y0 = Math.min(y0, v);
          x1 = Math.max(x1, u);
          y1 = Math.max(y1, v);
        }
    }
    box = { x0, y0, x1, y1 };
  }
  let scale = 1;
  const bw = box.x1 - box.x0,
    bh = box.y1 - box.y0;
  if (!(bw > 0 && bh > 0) || bw > 40 * R.w || bh > 40 * R.h) throw new Error("Couldn't line up these photos");
  if (bw * bh > opts.maxPixels) scale = Math.sqrt(opts.maxPixels / (bw * bh));
  if (bw * scale > 16000 || bh * scale > 16000) scale = Math.min(scale, 16000 / bw, 16000 / bh);
  const W = Math.max(1, Math.round(bw * scale)),
    H = Math.max(1, Math.round(bh * scale));

  // per image: output → image mapping and its output bbox
  type Src = {
    i: number;
    bx0: number;
    by0: number;
    bx1: number;
    by1: number;
    map: (X: number, Y: number) => [number, number] | null;
  };
  const srcs: Src[] = used.map((i) => {
    const im = imgs[i];
    let map: Src['map'];
    let pts: [number, number][];
    if (proj === 'perspective') {
      const Hi = hInv(toRef[i]!);
      map = (X, Y) => {
        const [x, y, w] = hApply(Hi, X / scale + box.x0, Y / scale + box.y0);
        return w > 0 ? [x, y] : null;
      };
      pts = [
        [0, 0],
        [im.w, 0],
        [im.w, im.h],
        [0, im.h],
      ].map(([x, y]) => {
        const [u, v] = hApply(toRef[i]!, x, y);
        return [(u - box.x0) * scale, (v - box.y0) * scale];
      });
    } else {
      const Ai = hInv(cylA[i]!);
      const cx = im.w / 2,
        cy = im.h / 2;
      map = (X, Y) => {
        const [cu, cv] = hApply(Ai, X / scale + box.x0, Y / scale + box.y0);
        const th = cu / f;
        if (Math.abs(th) > 1.5) return null;
        const xc = f * Math.tan(th);
        return [xc + cx, (cv / f) * Math.hypot(xc, f) + cy];
      };
      pts = [];
      for (let t = 0; t <= 16; t++)
        for (const [x, y] of [
          [(im.w * t) / 16, 0],
          [(im.w * t) / 16, im.h],
          [0, (im.h * t) / 16],
          [im.w, (im.h * t) / 16],
        ]) {
          const c = toCyl(i, x, y);
          const [u, v] = hApply(cylA[i]!, c[0], c[1]);
          pts.push([(u - box.x0) * scale, (v - box.y0) * scale]);
        }
    }
    const xs = pts.map((p) => p[0]),
      ys = pts.map((p) => p[1]);
    return {
      i,
      map,
      bx0: Math.max(0, Math.floor(Math.min(...xs)) - 1),
      by0: Math.max(0, Math.floor(Math.min(...ys)) - 1),
      bx1: Math.min(W, Math.ceil(Math.max(...xs)) + 1),
      by1: Math.min(H, Math.ceil(Math.max(...ys)) + 1),
    };
  });

  // render: feathered blend (weights fall off towards each photo's edges)
  const out = new Uint8ClampedArray(W * H * 4);
  const px = new Float64Array(3);
  for (let Y = 0; Y < H; Y++) {
    if ((Y & 63) === 0) onP('Blending', 0.5 + (0.45 * Y) / H);
    for (let X = 0; X < W; X++) {
      let r = 0,
        g = 0,
        b = 0,
        ws = 0;
      for (const s of srcs) {
        if (X < s.bx0 || X >= s.bx1 || Y < s.by0 || Y >= s.by1) continue;
        const p = s.map(X + 0.5, Y + 0.5);
        if (!p) continue;
        const im = imgs[s.i];
        if (!sample(im, p[0], p[1], px)) continue;
        const ex = Math.min(p[0], im.w - 1 - p[0]) / (im.w / 2),
          ey = Math.min(p[1], im.h - 1 - p[1]) / (im.h / 2);
        let wt = Math.max(0, ex) * Math.max(0, ey);
        wt = wt * wt + 1e-6;
        const gk = gain[s.i];
        r += px[0] * gk * wt;
        g += px[1] * gk * wt;
        b += px[2] * gk * wt;
        ws += wt;
      }
      if (ws > 0) {
        const o = (Y * W + X) * 4;
        out[o] = r / ws;
        out[o + 1] = g / ws;
        out[o + 2] = b / ws;
        out[o + 3] = 255;
      }
    }
  }
  let img: RGBA = { w: W, h: H, d: out };
  if (opts.crop) {
    onP('Cropping the edges', 0.97);
    img = cropCovered(img);
  }
  return { img, used: used.length, projection: proj, dropped };
}

/** Largest axis-aligned rectangle with no see-through pixels. */
function cropCovered(img: RGBA): RGBA {
  const { w, h, d } = img;
  const k = Math.max(1, Math.ceil(Math.max(w, h) / 1200));
  const mw = Math.floor(w / k),
    mh = Math.floor(h / k);
  const heights = new Int32Array(mw);
  let best = { a: 0, x: 0, y: 0, w: mw, h: mh };
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      // a cell is covered only if all its corners are
      const x0 = x * k,
        y0 = y * k,
        x1 = Math.min(w - 1, x0 + k - 1),
        y1 = Math.min(h - 1, y0 + k - 1);
      const ok =
        d[(y0 * w + x0) * 4 + 3] && d[(y0 * w + x1) * 4 + 3] && d[(y1 * w + x0) * 4 + 3] && d[(y1 * w + x1) * 4 + 3];
      heights[x] = ok ? heights[x] + 1 : 0;
    }
    const st: number[] = [];
    for (let x = 0; x <= mw; x++) {
      const hh = x < mw ? heights[x] : 0;
      while (st.length && heights[st[st.length - 1]] >= hh) {
        const top = st.pop()!;
        const ht = heights[top];
        const left = st.length ? st[st.length - 1] + 1 : 0;
        const a = ht * (x - left);
        if (a > best.a) best = { a, x: left, y: y - ht + 1, w: x - left, h: ht };
        if (x === mw && !st.length) break;
      }
      st.push(x);
    }
  }
  if (best.a <= 0) return img;
  const x0 = (best.x + 1) * k,
    y0 = (best.y + 1) * k;
  const W = Math.max(16, (best.w - 2) * k),
    H = Math.max(16, (best.h - 2) * k);
  return cropRGBA(img, Math.min(x0, w - W), Math.min(y0, h - H), Math.min(W, w), Math.min(H, h));
}
