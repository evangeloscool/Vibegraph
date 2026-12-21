/**
 * Full-covariance RGB Gaussian mixture colour model for GrabCut-style segmentation
 * (Rother, Kolmogorov & Blake, SIGGRAPH 2004). Used by the EdgeTAM worker's GrabCut pass.
 */
interface Gmm {
  k: number;
  w: Float64Array; // weights
  m: Float64Array; // means, 3 per comp
  inv: Float64Array; // inverse covariance, 9 per comp
  norm: Float64Array; // log(w) - 0.5*logdet - 1.5*log(2pi)
}

/** Fits a k-component full-covariance GMM to the pixels `idx` (k-means init by luminance). */
export function fitGmm(rgb: Float32Array, idx: Int32Array, count: number, k: number, assign?: Uint8Array): Gmm | null {
  if (count < k * 4) return null;
  const lab = assign ?? new Uint8Array(count);
  if (!assign) {
    // init: split by luminance quantile, then 3 k-means passes on a subsample
    const lum = new Float32Array(count);
    for (let t = 0; t < count; t++) {
      const o = idx[t] * 3;
      lum[t] = rgb[o] + rgb[o + 1] + rgb[o + 2];
    }
    const sorted = Float32Array.from(lum).sort();
    const cuts: number[] = [];
    for (let c = 1; c < k; c++) cuts.push(sorted[Math.floor((count * c) / k)]);
    for (let t = 0; t < count; t++) {
      let c = 0;
      while (c < k - 1 && lum[t] > cuts[c]) c++;
      lab[t] = c;
    }
    const cm = new Float64Array(k * 3);
    for (let it = 0; it < 3; it++) {
      const cn = new Float64Array(k);
      cm.fill(0);
      for (let t = 0; t < count; t++) {
        const o = idx[t] * 3;
        const c = lab[t];
        cn[c]++;
        cm[c * 3] += rgb[o];
        cm[c * 3 + 1] += rgb[o + 1];
        cm[c * 3 + 2] += rgb[o + 2];
      }
      for (let c = 0; c < k; c++) if (cn[c] > 0) for (let d = 0; d < 3; d++) cm[c * 3 + d] /= cn[c];
      for (let t = 0; t < count; t++) {
        const o = idx[t] * 3;
        let best = 0;
        let bd = Infinity;
        for (let c = 0; c < k; c++) {
          if (cn[c] === 0) continue;
          const dr = rgb[o] - cm[c * 3];
          const dg = rgb[o + 1] - cm[c * 3 + 1];
          const db = rgb[o + 2] - cm[c * 3 + 2];
          const dd = dr * dr + dg * dg + db * db;
          if (dd < bd) {
            bd = dd;
            best = c;
          }
        }
        lab[t] = best;
      }
    }
  }
  // moments per component
  const n = new Float64Array(k);
  const s1 = new Float64Array(k * 3);
  const s2 = new Float64Array(k * 9);
  for (let t = 0; t < count; t++) {
    const o = idx[t] * 3;
    const c = lab[t];
    const r = rgb[o],
      g = rgb[o + 1],
      b = rgb[o + 2];
    n[c]++;
    s1[c * 3] += r;
    s1[c * 3 + 1] += g;
    s1[c * 3 + 2] += b;
    const q = c * 9;
    s2[q] += r * r;
    s2[q + 1] += r * g;
    s2[q + 2] += r * b;
    s2[q + 4] += g * g;
    s2[q + 5] += g * b;
    s2[q + 8] += b * b;
  }
  const gm: Gmm = {
    k,
    w: new Float64Array(k),
    m: new Float64Array(k * 3),
    inv: new Float64Array(k * 9),
    norm: new Float64Array(k),
  };
  for (let c = 0; c < k; c++) {
    if (n[c] < 2) {
      gm.w[c] = 0;
      gm.norm[c] = -Infinity;
      continue;
    }
    const mr = s1[c * 3] / n[c],
      mg = s1[c * 3 + 1] / n[c],
      mb = s1[c * 3 + 2] / n[c];
    const q = c * 9;
    const eps = 1e-4;
    const a = s2[q] / n[c] - mr * mr + eps;
    const bq = s2[q + 1] / n[c] - mr * mg;
    const cc = s2[q + 2] / n[c] - mr * mb;
    const d = s2[q + 4] / n[c] - mg * mg + eps;
    const e = s2[q + 5] / n[c] - mg * mb;
    const f = s2[q + 8] / n[c] - mb * mb + eps;
    const cRR = d * f - e * e,
      cRG = cc * e - bq * f,
      cRB = bq * e - cc * d;
    const cGG = a * f - cc * cc,
      cGB = bq * cc - a * e,
      cBB = a * d - bq * bq;
    let det = a * cRR + bq * cRG + cc * cRB;
    if (!(det > 1e-18)) det = 1e-18;
    const id = 1 / det;
    gm.w[c] = n[c] / count;
    gm.m[c * 3] = mr;
    gm.m[c * 3 + 1] = mg;
    gm.m[c * 3 + 2] = mb;
    gm.inv[q] = cRR * id;
    gm.inv[q + 1] = cRG * id;
    gm.inv[q + 2] = cRB * id;
    gm.inv[q + 3] = cRG * id;
    gm.inv[q + 4] = cGG * id;
    gm.inv[q + 5] = cGB * id;
    gm.inv[q + 6] = cRB * id;
    gm.inv[q + 7] = cGB * id;
    gm.inv[q + 8] = cBB * id;
    gm.norm[c] = Math.log(gm.w[c]) - 0.5 * Math.log(det) - 2.7568; // 1.5*ln(2pi)
  }
  return gm;
}

/** -log p(x) under the GMM, and (optionally) the most likely component. */
export function gmmCost(gm: Gmm, r: number, g: number, b: number): number {
  let sum = 0;
  let best = -Infinity;
  const ll = gmmScratch;
  for (let c = 0; c < gm.k; c++) {
    if (gm.w[c] === 0) {
      ll[c] = -Infinity;
      continue;
    }
    const dr = r - gm.m[c * 3],
      dg = g - gm.m[c * 3 + 1],
      db = b - gm.m[c * 3 + 2];
    const q = c * 9;
    const i = gm.inv;
    const mah =
      dr * (i[q] * dr + i[q + 1] * dg + i[q + 2] * db) +
      dg * (i[q + 3] * dr + i[q + 4] * dg + i[q + 5] * db) +
      db * (i[q + 6] * dr + i[q + 7] * dg + i[q + 8] * db);
    const v = gm.norm[c] - 0.5 * mah;
    ll[c] = v;
    if (v > best) {
      best = v;
    }
  }
  for (let c = 0; c < gm.k; c++) if (ll[c] > -Infinity) sum += Math.exp(ll[c] - best);
  const nl = -(best + Math.log(sum));
  return nl > 40 ? 40 : nl < -40 ? -40 : nl;
}
const gmmScratch = new Float64Array(8);
