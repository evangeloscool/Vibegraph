/**
 * Soft-proofing: preview how the photo will look printed (or in another colour space) before
 * exporting, with an optional gamut warning.
 *
 * Proof targets:
 *  - built-in paper models (coated / uncoated / newsprint): a Yule–Nielsen modified Neugebauer
 *    model of a CMYK press from typical ISO 12647 ink and paper colours. Approximate by nature;
 *    for exact proofs import the printer's or lab's ICC profile;
 *  - imported ICC output profiles (CMYK, RGB, grey): lut8 / lut16 / lutAtoB / lutBtoA and
 *    matrix/TRC profiles, through the profile's own PCS round trip;
 *  - "unmanaged viewer": what a wide-gamut export looks like in an app that ignores profiles.
 *
 * Rendering intents: Perceptual (black point compensation + soft chroma compression) and
 * Relative colorimetric (black point compensation + nearest printable colour).
 * "Simulate paper & ink" shows the paper's white and the ink's black as they really are.
 *
 * Everything is baked into a 3D LUT over sRGB (with an out-of-gamut flag per node), so applying
 * the proof to the preview is one trilinear lookup per pixel.
 */

import { profileConversion, type ColorProfileId } from './iccProfiles';

// ---------------------------------------------------------------------------
// Colour maths (D50 PCS, like ICC)
// ---------------------------------------------------------------------------

type V3 = [number, number, number];
const D50: V3 = [0.9642, 1, 0.8249];
// linear sRGB → XYZ (D50, Bradford-adapted), and back
const M_RGB2XYZ = [0.4360747, 0.3850649, 0.1430804, 0.2225045, 0.7168786, 0.0606169, 0.0139322, 0.0971045, 0.7141733];
const M_XYZ2RGB = inv3(M_RGB2XYZ);

function inv3(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h,
    B = -(d * i - f * g),
    C = d * h - e * g;
  const det = a * A + b * B + c * C;
  const k = 1 / det;
  return [
    A * k,
    -(b * i - c * h) * k,
    (b * f - c * e) * k,
    B * k,
    (a * i - c * g) * k,
    -(a * f - c * d) * k,
    C * k,
    -(a * h - b * g) * k,
    (a * e - b * d) * k,
  ];
}
const mul3 = (m: number[], v: V3): V3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];
const toLin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLin = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055);

function xyzToLab(x: V3): V3 {
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const fx = f(x[0] / D50[0]),
    fy = f(x[1] / D50[1]),
    fz = f(x[2] / D50[2]);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
function labToXyz(l: V3): V3 {
  const fy = (l[0] + 16) / 116,
    fx = fy + l[1] / 500,
    fz = fy - l[2] / 200;
  const g = (t: number) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));
  return [g(fx) * D50[0], g(fy) * D50[1], g(fz) * D50[2]];
}
const dE = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// ---------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------

type ProofIntent = 'perceptual' | 'relative';

export interface ProofSettings {
  enabled: boolean;
  targetId: string;
  intent: ProofIntent;
  paper: boolean;
  gamut: boolean;
}

/** Lab (D50) of paper, single inks, two-ink overprints, three-ink and four-ink black. */
interface PressModel {
  paper: V3;
  C: V3;
  M: V3;
  Y: V3;
  MY: V3;
  CY: V3;
  CM: V3;
  CMY: V3;
  CMYK: V3;
  n: number;
}

// Typical characterisation values (approximate, after ISO 12647-2/-3 aims)
const PRESSES: Record<string, { label: string; hint: string; m: PressModel }> = {
  'press-coated': {
    label: 'Coated paper (approx.)',
    hint: 'Glossy / matte coated stock on an offset press or good photo-book printer.',
    m: {
      paper: [95, 0, -2],
      C: [55, -37, -50],
      M: [48, 74, -3],
      Y: [89, -5, 93],
      MY: [47, 68, 48],
      CY: [50, -65, 27],
      CM: [24, 22, -46],
      CMY: [23, 0, 0],
      CMYK: [10, 0, 0],
      n: 2,
    },
  },
  'press-uncoated': {
    label: 'Uncoated paper (approx.)',
    hint: 'Office / book paper: duller colours, lighter blacks.',
    m: {
      paper: [95, 0, -2],
      C: [58, -25, -43],
      M: [54, 58, -2],
      Y: [86, -3, 77],
      MY: [52, 55, 26],
      CY: [52, -34, 17],
      CM: [36, 12, -32],
      CMY: [37, 1, 0],
      CMYK: [27, 0, 1],
      n: 2.2,
    },
  },
  'press-news': {
    label: 'Newsprint (approx.)',
    hint: 'Newspaper stock: greyish paper, weak blacks, small gamut.',
    m: {
      paper: [82, 0, 3],
      C: [57, -23, -27],
      M: [54, 44, 0],
      Y: [78, -3, 58],
      MY: [52, 41, 25],
      CY: [53, -26, 12],
      CM: [41, 4, -19],
      CMY: [42, 0, 5],
      CMYK: [34, 0, 3],
      n: 2.4,
    },
  },
};

const UNMANAGED: Record<string, { profile: ColorProfileId; label: string; hint: string }> = {
  'unmanaged-adobe': {
    profile: 'adobe-rgb',
    label: 'Adobe RGB file, unmanaged app',
    hint: 'How an Adobe RGB export looks in an app or website that ignores colour profiles (dull, flat).',
  },
  'unmanaged-p3': {
    profile: 'display-p3',
    label: 'Display P3 file, unmanaged app',
    hint: 'How a P3 export looks where colour profiles are ignored.',
  },
};

// Imported ICC profiles (kept in memory; small ones also saved in localStorage)
const STORE_KEY = 'vibegraph.proofProfiles';
interface StoredIcc {
  id: string;
  name: string;
  b64: string;
}
const imported = new Map<string, { name: string; icc: IccProfile }>();
let loaded = false;

function loadStored() {
  if (loaded) return;
  loaded = true;
  try {
    const list = JSON.parse(localStorage.getItem(STORE_KEY) || '[]') as StoredIcc[];
    for (const s of list) {
      const bin = atob(s.b64);
      const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const icc = parseIcc(u.buffer);
      if (icc) imported.set(s.id, { name: s.name, icc });
    }
  } catch {
    /* ignore a broken store */
  }
}

// ---------------------------------------------------------------------------
// Press model: CMY (+ automatic K) → XYZ, and its inverse
// ---------------------------------------------------------------------------

class Press {
  private P: number[][]; // 9 primaries, XYZ^(1/n)
  private Kf: V3; // CMYK / CMY ratio in ^(1/n) space
  readonly n: number;
  readonly paperXyz: V3;
  readonly blackXyz: V3;
  constructor(m: PressModel) {
    this.n = m.n;
    const e = (lab: V3) => labToXyz(lab).map((v) => Math.max(1e-5, v) ** (1 / m.n));
    this.P = [m.paper, m.C, m.M, m.Y, m.MY, m.CY, m.CM, m.CMY].map(e);
    const k4 = e(m.CMYK),
      k3 = e(m.CMY);
    this.Kf = [k4[0] / k3[0], k4[1] / k3[1], k4[2] / k3[2]];
    this.paperXyz = labToXyz(m.paper);
    this.blackXyz = labToXyz(m.CMYK);
  }
  /** Ink amounts (0..1) → XYZ (D50). Black is added automatically in dark neutrals (GCR-like). */
  xyz(c: number, m: number, y: number): V3 {
    const w = [
      (1 - c) * (1 - m) * (1 - y),
      c * (1 - m) * (1 - y),
      (1 - c) * m * (1 - y),
      (1 - c) * (1 - m) * y,
      (1 - c) * m * y,
      c * (1 - m) * y,
      c * m * (1 - y),
      c * m * y,
    ];
    const mn = Math.min(c, m, y);
    const k = mn > 0.4 ? ((mn - 0.4) / 0.6) ** 1.3 : 0;
    const out: V3 = [0, 0, 0];
    for (let ch = 0; ch < 3; ch++) {
      let s = 0;
      for (let i = 0; i < 8; i++) s += w[i] * this.P[i][ch];
      s *= 1 - k + k * this.Kf[ch];
      out[ch] = s ** this.n;
    }
    return out;
  }
  /** Nearest printable colour to a Lab target (damped Gauss–Newton on CMY in a box). */
  solve(target: V3, start?: V3): { lab: V3; cmy: V3; err: number } {
    let p: V3 = start ? [...start] : this.guess(target);
    let cur = xyzToLab(this.xyz(p[0], p[1], p[2]));
    let err = dE(cur, target);
    let lambda = 1e-3;
    for (let it = 0; it < 18 && err > 0.05; it++) {
      const J: number[][] = [];
      const h = 1e-3;
      for (let j = 0; j < 3; j++) {
        const q: V3 = [...p];
        q[j] = q[j] + h <= 1 ? q[j] + h : q[j] - h;
        const sgn = q[j] > p[j] ? 1 : -1;
        const lab = xyzToLab(this.xyz(q[0], q[1], q[2]));
        J.push([(lab[0] - cur[0]) / (h * sgn), (lab[1] - cur[1]) / (h * sgn), (lab[2] - cur[2]) / (h * sgn)]);
      }
      // normal equations (JᵀJ + λ diag) δ = Jᵀ r
      const r: V3 = [target[0] - cur[0], target[1] - cur[1], target[2] - cur[2]];
      const A = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      const g: V3 = [0, 0, 0];
      for (let a = 0; a < 3; a++) {
        for (let b = 0; b < 3; b++) A[a * 3 + b] = J[a][0] * J[b][0] + J[a][1] * J[b][1] + J[a][2] * J[b][2];
        g[a] = J[a][0] * r[0] + J[a][1] * r[1] + J[a][2] * r[2];
      }
      let improved = false;
      for (let tries = 0; tries < 5 && !improved; tries++) {
        const AA = A.slice();
        for (let a = 0; a < 3; a++) AA[a * 4] += lambda * (A[a * 4] + 1e-6);
        const d = mul3(inv3(AA), g);
        const q: V3 = [
          Math.min(1, Math.max(0, p[0] + d[0])),
          Math.min(1, Math.max(0, p[1] + d[1])),
          Math.min(1, Math.max(0, p[2] + d[2])),
        ];
        const lab = xyzToLab(this.xyz(q[0], q[1], q[2]));
        const e = dE(lab, target);
        if (e < err) {
          p = q;
          cur = lab;
          err = e;
          lambda = Math.max(1e-6, lambda / 4);
          improved = true;
        } else lambda *= 8;
      }
      if (!improved) break;
    }
    return { lab: cur, cmy: p, err };
  }
  private guess(target: V3): V3 {
    // via sRGB-ish values: ink ≈ 1 − (relative reflectance)^(1/2.2)
    const x = labToXyz(target);
    const rgb = mul3(M_XYZ2RGB, [
      (x[0] / this.paperXyz[0]) * D50[0],
      x[1] / this.paperXyz[1],
      (x[2] / this.paperXyz[2]) * D50[2],
    ]);
    return rgb.map((v) => Math.min(0.98, Math.max(0.02, 1 - Math.max(0, Math.min(1, v)) ** (1 / 2.2)))) as V3;
  }
}

// ---------------------------------------------------------------------------
// ICC profiles (output direction)
// ---------------------------------------------------------------------------

type Curve = (v: number) => number;
interface Lut {
  /** normalized in (0..1, nIn) → normalized out (0..1, nOut) */
  eval: (input: number[]) => number[];
  nIn: number;
  nOut: number;
}
interface IccProfile {
  desc: string;
  space: string; // 'CMYK' | 'RGB' | 'GRAY' | ...
  pcs: 'Lab' | 'XYZ';
  white: V3; // media white (D50-relative XYZ)
  /** PCS (XYZ D50, relative) → device, by intent (0 perceptual, 1 relative). */
  toDevice: ((xyz: V3, intent: 0 | 1) => number[]) | null;
  /** device → PCS (XYZ D50, relative colorimetric). */
  toPcs: ((dev: number[]) => V3) | null;
  /** The profile's own gamut tag ('gamt'): PCS → true when out of gamut. */
  gamut: ((xyz: V3) => boolean) | null;
}

function s15(v: DataView, o: number) {
  return v.getInt32(o) / 65536;
}

function readCurve(v: DataView, o: number): { f: Curve; len: number } {
  const sig = String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (sig === 'curv') {
    const n = v.getUint32(o + 8);
    const len = (12 + n * 2 + 3) & ~3;
    if (n === 0) return { f: (x) => x, len };
    if (n === 1) {
      const g = v.getUint16(o + 12) / 256;
      return { f: (x) => Math.max(0, x) ** g, len };
    }
    const t = new Float32Array(n);
    for (let i = 0; i < n; i++) t[i] = v.getUint16(o + 12 + i * 2) / 65535;
    return { f: table(t), len };
  }
  if (sig === 'para') {
    const type = v.getUint16(o + 8);
    const np = [1, 3, 4, 5, 7][type] ?? 1;
    const p = Array.from({ length: np }, (_, i) => s15(v, o + 12 + i * 4));
    const [g, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = p;
    const len = (12 + np * 4 + 3) & ~3;
    const pw = (x: number) => (x > 0 ? x ** g : 0);
    const fns: Curve[] = [
      (x) => pw(x),
      (x) => (x >= -b / a ? pw(a * x + b) : 0),
      (x) => (x >= -b / a ? pw(a * x + b) + c : c),
      (x) => (x >= d ? pw(a * x + b) : c * x),
      (x) => (x >= d ? pw(a * x + b) + e : c * x + f),
    ];
    // type 2 uses its params as (g, a, b, c); type 4 as (g, a, b, c, d, e, f)
    return { f: fns[type] ?? fns[0], len };
  }
  return { f: (x) => x, len: 12 };
}

function table(t: Float32Array): Curve {
  const n = t.length - 1;
  return (x) => {
    const p = Math.min(n, Math.max(0, x * n));
    const i = Math.min(n - 1, p | 0);
    return t[i] + (t[i + 1] - t[i]) * (p - i);
  };
}

/**
 * CLUT interpolation; data is normalized, last input varies fastest.
 * Simplex (tetrahedral in 3D, its n-D form for CMYK): exact along the grey
 * diagonal, which multilinear smears on coarse print tables. Colour management modules do the same.
 */
function clut(grid: number[], nOut: number, data: Float32Array): (inp: number[]) => number[] {
  const nIn = grid.length;
  const stride = new Array(nIn);
  let s = nOut;
  for (let d = nIn - 1; d >= 0; d--) {
    stride[d] = s;
    s *= grid[d];
  }
  const order = new Array<number>(nIn);
  return (inp) => {
    const frac = new Array<number>(nIn);
    let idx = 0;
    for (let d = 0; d < nIn; d++) {
      if (grid[d] < 2) {
        frac[d] = 0;
        continue;
      }
      const p = Math.min(grid[d] - 1, Math.max(0, inp[d] * (grid[d] - 1)));
      const i = Math.min(grid[d] - 2, p | 0);
      frac[d] = p - i;
      idx += i * stride[d];
      order[d] = d;
    }
    for (let d = 0; d < nIn; d++) order[d] = d;
    order.sort((x, y) => frac[y] - frac[x]);
    const out = new Array<number>(nOut);
    let prev = 1;
    for (let k = 0; k < nOut; k++) out[k] = 0;
    // walk base corner → far corner, adding the dimensions in order of fraction
    for (let step = 0; step <= nIn; step++) {
      const f = step < nIn ? frac[order[step]] : 0;
      const w = prev - f;
      if (w) for (let k = 0; k < nOut; k++) out[k] += w * data[idx + k];
      if (step < nIn && grid[order[step]] > 1) idx += stride[order[step]];
      prev = f;
    }
    return out;
  };
}

type PcsEnc = 'v2-16' | 'v2-8' | 'v4';

function readLut(v: DataView, o: number): { lut: Lut; enc: PcsEnc } | null {
  const sig = String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (sig === 'mft2' || sig === 'mft1') {
    const sixteen = sig === 'mft2';
    const nIn = v.getUint8(o + 8),
      nOut = v.getUint8(o + 9),
      g = v.getUint8(o + 10);
    const mtx = Array.from({ length: 9 }, (_, i) => s15(v, o + 12 + i * 4));
    let p = o + 48;
    let nInT = 256,
      nOutT = 256;
    if (sixteen) {
      nInT = v.getUint16(p);
      nOutT = v.getUint16(p + 2);
      p += 4;
    }
    const rd = (q: number) => (sixteen ? v.getUint16(q) / 65535 : v.getUint8(q) / 255);
    const bytes = sixteen ? 2 : 1;
    const inT: Curve[] = [];
    for (let c = 0; c < nIn; c++) {
      const t = new Float32Array(nInT);
      for (let i = 0; i < nInT; i++) t[i] = rd(p + (c * nInT + i) * bytes);
      inT.push(table(t));
    }
    p += nIn * nInT * bytes;
    const cells = g ** nIn * nOut;
    const data = new Float32Array(cells);
    for (let i = 0; i < cells; i++) data[i] = rd(p + i * bytes);
    p += cells * bytes;
    const outT: Curve[] = [];
    for (let c = 0; c < nOut; c++) {
      const t = new Float32Array(nOutT);
      for (let i = 0; i < nOutT; i++) t[i] = rd(p + (c * nOutT + i) * bytes);
      outT.push(table(t));
    }
    const cl = clut(new Array(nIn).fill(g), nOut, data);
    const identity =
      mtx[0] === 1 &&
      mtx[4] === 1 &&
      mtx[8] === 1 &&
      mtx[1] === 0 &&
      mtx[2] === 0 &&
      mtx[3] === 0 &&
      mtx[5] === 0 &&
      mtx[6] === 0 &&
      mtx[7] === 0;
    return {
      enc: sixteen ? 'v2-16' : 'v2-8',
      lut: {
        nIn,
        nOut,
        eval: (input) => {
          let x = input;
          if (nIn === 3 && !identity) x = mul3(mtx, x as V3).map((t) => Math.min(1, Math.max(0, t)));
          const a = x.map((t, i) => inT[i](t));
          return cl(a).map((t, i) => outT[i](t));
        },
      },
    };
  }
  if (sig === 'mAB ' || sig === 'mBA ') {
    const AtoB = sig === 'mAB ';
    const nIn = v.getUint8(o + 8),
      nOut = v.getUint8(o + 9);
    const [offB, offM3, offM, offC, offA] = [12, 16, 20, 24, 28].map((k) => v.getUint32(o + k));
    const curves = (off: number, n: number): Curve[] | null => {
      if (!off) return null;
      const out: Curve[] = [];
      let q = o + off;
      for (let i = 0; i < n; i++) {
        const c = readCurve(v, q);
        out.push(c.f);
        q += c.len;
      }
      return out;
    };
    // channel counts at each stage: A side = device, B side = PCS (3)
    const nA = AtoB ? nIn : nOut;
    const A = curves(offA, nA),
      B = curves(offB, 3),
      M = curves(offM, 3);
    const mtx = offM3 ? Array.from({ length: 12 }, (_, i) => s15(v, o + offM3 + i * 4)) : null;
    let cl: ((x: number[]) => number[]) | null = null;
    if (offC) {
      const q = o + offC;
      const inDims = AtoB ? nIn : 3;
      const outDims = AtoB ? 3 : nOut;
      const grid = Array.from({ length: inDims }, (_, i) => v.getUint8(q + i));
      const prec = v.getUint8(q + 16);
      const cells = grid.reduce((a, b) => a * b, 1) * outDims;
      const data = new Float32Array(cells);
      for (let i = 0; i < cells; i++)
        data[i] = prec === 1 ? v.getUint8(q + 20 + i) / 255 : v.getUint16(q + 20 + i * 2) / 65535;
      cl = clut(grid, outDims, data);
    }
    const ap = (cs: Curve[] | null, x: number[]) => (cs ? x.map((t, i) => cs[i](Math.min(1, Math.max(0, t)))) : x);
    const mx = (x: number[]) =>
      mtx
        ? [0, 1, 2].map((r) =>
            Math.min(1, Math.max(0, mtx[r * 3] * x[0] + mtx[r * 3 + 1] * x[1] + mtx[r * 3 + 2] * x[2] + mtx[9 + r])),
          )
        : x;
    return {
      enc: 'v4',
      lut: {
        nIn,
        nOut,
        eval: AtoB
          ? (x) => ap(B, mx(ap(M, cl ? cl(ap(A, x)) : ap(A, x))))
          : (x) => {
              const y = ap(M, mx(ap(B, x)));
              return ap(A, cl ? cl(y) : y);
            },
      },
    };
  }
  return null;
}

// PCS encode / decode (normalized 0..1)
function pcsDecode(n: number[], pcs: 'Lab' | 'XYZ', enc: PcsEnc): V3 {
  if (pcs === 'XYZ') return [n[0] * (65535 / 32768), n[1] * (65535 / 32768), n[2] * (65535 / 32768)];
  const lab: V3 =
    enc === 'v2-16'
      ? [((n[0] * 65535) / 65280) * 100, (n[1] * 65535) / 256 - 128, (n[2] * 65535) / 256 - 128]
      : [n[0] * 100, n[1] * 255 - 128, n[2] * 255 - 128];
  return labToXyz(lab);
}
function pcsEncode(x: V3, pcs: 'Lab' | 'XYZ', enc: PcsEnc): number[] {
  const c = (t: number) => Math.min(1, Math.max(0, t));
  if (pcs === 'XYZ') return x.map((t) => c(t / (65535 / 32768)));
  const l = xyzToLab(x);
  return enc === 'v2-16'
    ? [c(((l[0] / 100) * 65280) / 65535), c(((l[1] + 128) * 256) / 65535), c(((l[2] + 128) * 256) / 65535)]
    : [c(l[0] / 100), c((l[1] + 128) / 255), c((l[2] + 128) / 255)];
}

function parseIcc(buf: ArrayBuffer): IccProfile | null {
  try {
    const v = new DataView(buf);
    if (
      v.byteLength < 132 ||
      String.fromCharCode(v.getUint8(36), v.getUint8(37), v.getUint8(38), v.getUint8(39)) !== 'acsp'
    )
      return null;
    const str4 = (o: number) =>
      String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3)).trim();
    const space = str4(16);
    const pcs = str4(20) === 'Lab' ? 'Lab' : 'XYZ';
    const n = v.getUint32(128);
    const tags = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      const b = 132 + i * 12;
      tags.set(str4(b), v.getUint32(b + 4));
    }
    let desc = '';
    const d = tags.get('desc');
    if (d !== undefined) {
      const t = str4(d);
      if (t === 'desc') {
        const len = v.getUint32(d + 8);
        for (let i = 0; i < len - 1 && i < 120; i++) desc += String.fromCharCode(v.getUint8(d + 12 + i));
      } else if (t === 'mluc') {
        const sz = v.getUint32(d + 20),
          off = v.getUint32(d + 24);
        for (let i = 0; i < sz / 2 && i < 120; i++) desc += String.fromCharCode(v.getUint16(d + off + i * 2));
      }
      desc = desc.replace(/\0/g, '').trim();
    }
    const xyzTag = (sig: string): V3 | null => {
      const o = tags.get(sig);
      return o !== undefined ? [s15(v, o + 8), s15(v, o + 12), s15(v, o + 16)] : null;
    };
    const white = xyzTag('wtpt') ?? D50;

    const lut = (sig: string) => {
      const o = tags.get(sig);
      return o !== undefined ? readLut(v, o) : null;
    };
    const b2a = [lut('B2A0'), lut('B2A1')];
    const gamt = lut('gamt');
    // 0 = in gamut; anything above ~half a step is out (the tag is meant to be read with a threshold)
    let gamut: IccProfile['gamut'] =
      gamt && gamt.lut.nIn === 3 ? (xyz) => gamt.lut.eval(pcsEncode(xyz, pcs, gamt.enc))[0] > 0.5 : null;
    if (gamut) {
      // some profiles ship a placeholder tag that is all zeros: probe saturated colours
      let flagged = 0;
      for (const h of [0, 1, 2, 3, 4, 5]) {
        const a = Math.cos(h * 1.047) * 110,
          b = Math.sin(h * 1.047) * 110;
        if (gamut(labToXyz([55, a, b]))) flagged++;
      }
      if (!flagged) gamut = null;
    }
    const a2b1 = lut('A2B1') ?? lut('A2B0');
    let toDevice: IccProfile['toDevice'] = null;
    let toPcs: IccProfile['toPcs'] = null;
    if ((b2a[0] || b2a[1]) && a2b1) {
      toDevice = (xyz, intent) => {
        const t = b2a[intent] ?? b2a[1] ?? b2a[0]!;
        return t.lut.eval(pcsEncode(xyz, pcs, t.enc));
      };
      toPcs = (dev) => pcsDecode(a2b1.lut.eval(dev), pcs, a2b1.enc);
    } else if (space === 'RGB' && tags.has('rXYZ') && tags.has('rTRC')) {
      // matrix / TRC
      const r = xyzTag('rXYZ')!,
        g = xyzTag('gXYZ')!,
        b = xyzTag('bXYZ')!;
      const M = [r[0], g[0], b[0], r[1], g[1], b[1], r[2], g[2], b[2]];
      const Mi = inv3(M);
      const trc = ['rTRC', 'gTRC', 'bTRC'].map((s) => readCurve(v, tags.get(s)!).f);
      // inverse curves by table
      const inv = trc.map((f) => {
        const N = 1024,
          t = new Float32Array(N + 1);
        for (let i = 0; i <= N; i++) t[i] = f(i / N);
        return (y: number) => {
          let lo = 0,
            hi = N;
          if (y <= t[0]) return 0;
          if (y >= t[N]) return 1;
          while (hi - lo > 1) {
            const m = (lo + hi) >> 1;
            if (t[m] < y) lo = m;
            else hi = m;
          }
          return (lo + (y - t[lo]) / Math.max(1e-9, t[hi] - t[lo])) / N;
        };
      });
      toPcs = (dev) => mul3(M, [trc[0](dev[0]), trc[1](dev[1]), trc[2](dev[2])]);
      toDevice = (xyz) => mul3(Mi, xyz).map((t, i) => inv[i](Math.min(1, Math.max(0, t))));
    } else if (space === 'GRAY' && tags.has('kTRC')) {
      const f = readCurve(v, tags.get('kTRC')!).f;
      const N = 1024,
        t = new Float32Array(N + 1);
      for (let i = 0; i <= N; i++) t[i] = f(i / N);
      toPcs = (dev) => {
        const y = f(dev[0]);
        return [D50[0] * y, y, D50[2] * y];
      };
      toDevice = (xyz) => {
        const y = Math.min(1, Math.max(0, xyz[1]));
        let i = 0;
        while (i < N && t[i + 1] < y) i++;
        return [i / N];
      };
    }
    return { desc, space, pcs, white, toDevice, toPcs, gamut };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Proof LUT
// ---------------------------------------------------------------------------

interface ProofLut {
  size: number;
  rgb: Uint8ClampedArray; // size³ × 3, sRGB out
  oog: Uint8Array; // size³, 1 = out of the target's gamut
  ms: number;
}

const cache = new Map<string, ProofLut>();

/** The cached LUT, without building one. */
export function peekProofLut(targetId: string, intent: ProofIntent, paper: boolean): ProofLut | null {
  return cache.get(`${targetId}|${intent}|${paper ? 1 : 0}`) ?? null;
}

/** Builds (or reuses) the LUT for a target / intent / paper simulation. */
export function getProofLut(targetId: string, intent: ProofIntent, paper: boolean): ProofLut | null {
  loadStored();
  const key = `${targetId}|${intent}|${paper ? 1 : 0}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const t0 = performance.now();
  let lut: ProofLut | null = null;
  if (PRESSES[targetId]) lut = buildPress(PRESSES[targetId].m, intent, paper);
  else if (UNMANAGED[targetId]) lut = buildUnmanaged(UNMANAGED[targetId].profile);
  else if (imported.has(targetId)) lut = buildIcc(imported.get(targetId)!.icc, intent, paper);
  if (!lut) return null;
  lut.ms = Math.round(performance.now() - t0);
  if (cache.size > 12) cache.delete(cache.keys().next().value!);
  cache.set(key, lut);
  return lut;
}

function nodeXyz(r: number, g: number, b: number, size: number): V3 {
  return mul3(M_RGB2XYZ, [toLin(r / (size - 1)), toLin(g / (size - 1)), toLin(b / (size - 1))]);
}
function writeNode(lut: ProofLut, i: number, xyz: V3) {
  const rgb = mul3(M_XYZ2RGB, xyz);
  lut.rgb[i * 3] = Math.round(fromLin(Math.min(1, Math.max(0, rgb[0]))) * 255);
  lut.rgb[i * 3 + 1] = Math.round(fromLin(Math.min(1, Math.max(0, rgb[1]))) * 255);
  lut.rgb[i * 3 + 2] = Math.round(fromLin(Math.min(1, Math.max(0, rgb[2]))) * 255);
}
const newLut = (size: number): ProofLut => ({
  size,
  rgb: new Uint8ClampedArray(size ** 3 * 3),
  oog: new Uint8Array(size ** 3),
  ms: 0,
});

/**
 * Display white → media white (per channel), with black point compensation mapping display black
 * to the target's black.
 */
function toMedia(x: V3, paper: V3, black: V3): V3 {
  const s = black[1] / paper[1];
  return [0, 1, 2].map((c) => (x[c] / D50[c]) * paper[c] * (1 - s) + black[c]) as V3;
}
/** Inverse of toMedia (paper sim off): the target's white and black become the screen's. */
function fromMedia(x: V3, paper: V3, black: V3): V3 {
  const s = black[1] / paper[1];
  return [0, 1, 2].map((c) => ((x[c] - black[c]) / Math.max(1e-6, paper[c] * (1 - s))) * D50[c]) as V3;
}

function buildPress(m: PressModel, intent: ProofIntent, paperSim: boolean): ProofLut {
  const press = new Press(m);
  const size = 25;
  const lut = newLut(size);
  const paper = press.paperXyz,
    black = press.blackXyz;
  const bound = intent === 'perceptual' ? gamutBoundary(press) : null;
  let warm: V3 | undefined;
  for (let r = 0, i = 0; r < size; r++)
    for (let g = 0; g < size; g++) {
      warm = undefined;
      for (let b = 0; b < size; b++, i++) {
        const target = xyzToLab(toMedia(nodeXyz(r, g, b, size), paper, black));
        let res = press.solve(target, warm);
        lut.oog[i] = res.err > 2.5 ? 1 : 0;
        if (intent === 'perceptual' && res.err > 1) {
          // compress towards the hue's cusp lightness (keeps vivid colours vivid, like a
          // perceptual intent): along the line from (cuspL, 0) through the colour
          const L = target[0],
            C = Math.hypot(target[1], target[2]),
            h = Math.atan2(target[2], target[1]);
          const cl = bound!.cuspL(h);
          const dl = L - cl,
            dc = C;
          const dist = Math.hypot(dl, dc);
          if (dist > 1e-3) {
            const ux = dl / dist,
              uy = dc / dist;
            // boundary along the line (bisection on the table)
            let lo = 0,
              hi = dist;
            for (let k = 0; k < 18; k++) {
              const m = (lo + hi) / 2;
              if (m * uy <= bound!.at(cl + m * ux, h)) lo = m;
              else hi = m;
            }
            const dmax = lo,
              knee = dmax * 0.7;
            const d2 =
              dist <= knee ? dist : knee + (dmax - knee) * Math.tanh((dist - knee) / Math.max(1e-3, dmax - knee));
            const L2 = cl + d2 * ux,
              C2 = d2 * uy;
            res = press.solve([L2, C2 * Math.cos(h), C2 * Math.sin(h)], res.cmy);
          }
        }
        warm = res.cmy;
        const printed = labToXyz(res.lab);
        writeNode(lut, i, paperSim ? printed : fromMedia(printed, paper, black));
      }
    }
  return lut;
}

/** Largest printable chroma by lightness and hue (table, bilinear; hue wraps). */
function gamutBoundary(press: Press): { at: (L: number, h: number) => number; cuspL: (h: number) => number } {
  const NL = 22,
    NH = 36;
  const t = new Float32Array(NL * NH);
  for (let li = 0; li < NL; li++) {
    const L = 2 + (li / (NL - 1)) * 96;
    let start: V3 | undefined;
    for (let hi = 0; hi < NH; hi++) {
      const h = (hi / NH) * Math.PI * 2;
      let lo = 0,
        up = 130;
      for (let k = 0; k < 8; k++) {
        const mid = (lo + up) / 2;
        const sres = press.solve([L, mid * Math.cos(h), mid * Math.sin(h)], start);
        if (sres.err < 1.2) {
          lo = mid;
          start = sres.cmy;
        } else up = mid;
      }
      t[li * NH + hi] = lo;
    }
  }
  // lightness of the most saturated printable colour, per hue
  const cusp = new Float32Array(NH);
  for (let hi = 0; hi < NH; hi++) {
    let best = 0,
      bl = 50;
    for (let li = 0; li < NL; li++)
      if (t[li * NH + hi] > best) {
        best = t[li * NH + hi];
        bl = 2 + (li / (NL - 1)) * 96;
      }
    cusp[hi] = bl;
  }
  const at = (L: number, h: number) => {
    if (L <= 2 || L >= 98) return 0;
    const lf = Math.min(NL - 1, Math.max(0, ((L - 2) / 96) * (NL - 1)));
    const l0 = Math.min(NL - 2, lf | 0),
      dl = lf - l0;
    const hf = ((((h / (Math.PI * 2)) % 1) + 1) % 1) * NH;
    const h0 = hf | 0,
      dh = hf - h0,
      h1 = (h0 + 1) % NH;
    const a = t[l0 * NH + h0] + (t[l0 * NH + h1] - t[l0 * NH + h0]) * dh;
    const b = t[(l0 + 1) * NH + h0] + (t[(l0 + 1) * NH + h1] - t[(l0 + 1) * NH + h0]) * dh;
    return a + (b - a) * dl;
  };
  const cuspL = (h: number) => {
    const hf = ((((h / (Math.PI * 2)) % 1) + 1) % 1) * NH;
    const h0 = hf | 0,
      dh = hf - h0;
    return cusp[h0] + (cusp[(h0 + 1) % NH] - cusp[h0]) * dh;
  };
  return { at, cuspL };
}

/**
 * Out of gamut by the profile's own gamut tag when it has one; otherwise by a
 * relative round trip, judged against the profile's own round-trip noise the way
 * LittleCMS does (real profiles with coarse tables drift a few ΔE even on greys).
 */
function iccOutOfGamut(icc: IccProfile, xin: V3): boolean {
  if (icc.gamut) return icc.gamut(xin);
  const rt = (x: V3) => icc.toPcs!(icc.toDevice!(x, 1));
  const lin = xyzToLab(xin),
    r1 = rt(xin),
    l1 = xyzToLab(r1),
    l2 = xyzToLab(rt(r1));
  const e1 = dE(lin, l1),
    e2 = dE(l1, l2),
    T = 5;
  if (e1 <= T) return false;
  if (e2 < T) return true;
  return (e2 < e1 ? e1 / e2 : e2 / e1) > T;
}

function buildIcc(icc: IccProfile, intent: ProofIntent, paperSim: boolean): ProofLut | null {
  if (!icc.toDevice || !icc.toPcs) return null;
  const size = 33;
  const lut = newLut(size);
  const it: 0 | 1 = intent === 'perceptual' ? 0 : 1;
  // the profile's black: deepest colour it can print (relative PCS)
  const black = icc.toPcs(icc.toDevice([0, 0, 0], 1));
  const relWhite = D50;
  for (let r = 0, i = 0; r < size; r++)
    for (let g = 0; g < size; g++)
      for (let b = 0; b < size; b++, i++) {
        const x = nodeXyz(r, g, b, size);
        // relative PCS (media white = D50); black point compensation for both intents
        const s = black[1];
        const xin: V3 = [x[0] * (1 - s) + black[0], x[1] * (1 - s) + black[1], x[2] * (1 - s) + black[2]];
        const dev = icc.toDevice(xin, it);
        const back = icc.toPcs(dev);
        lut.oog[i] = iccOutOfGamut(icc, xin) ? 1 : 0;
        let disp: V3;
        if (paperSim) {
          // absolute: the paper's real white (and the ink's real black stay as printed)
          disp = [
            back[0] * (icc.white[0] / relWhite[0]),
            back[1] * (icc.white[1] / relWhite[1]),
            back[2] * (icc.white[2] / relWhite[2]),
          ];
        } else {
          disp = [(back[0] - black[0]) / (1 - s), (back[1] - black[1]) / (1 - s), (back[2] - black[2]) / (1 - s)];
        }
        writeNode(lut, i, disp);
      }
  return lut;
}

function buildUnmanaged(id: ColorProfileId): ProofLut {
  const size = 33;
  const lut = newLut(size);
  const { m, encode } = profileConversion(id);
  for (let r = 0, i = 0; r < size; r++)
    for (let g = 0; g < size; g++)
      for (let b = 0; b < size; b++, i++) {
        const lin: V3 = [toLin(r / (size - 1)), toLin(g / (size - 1)), toLin(b / (size - 1))];
        const t = m ? mul3(m, lin) : lin;
        // the file's numbers, shown as if they were sRGB
        lut.rgb[i * 3] = Math.round(encode(Math.min(1, Math.max(0, t[0]))) * 255);
        lut.rgb[i * 3 + 1] = Math.round(encode(Math.min(1, Math.max(0, t[1]))) * 255);
        lut.rgb[i * 3 + 2] = Math.round(encode(Math.min(1, Math.max(0, t[2]))) * 255);
      }
  return lut;
}

/**
 * Applies the proof to RGBA pixels in place. With `warn`, out-of-gamut pixels are painted
 * in `warnRgb`.
 */
export function applyProof(d: Uint8ClampedArray, lut: ProofLut, warn: boolean, warnRgb: V3 = [255, 64, 170]) {
  const S = lut.size,
    S1 = S - 1,
    k = S1 / 255;
  const T = lut.rgb,
    O = lut.oog;
  for (let p = 0; p < d.length; p += 4) {
    if (d[p + 3] === 0) continue;
    const fr = d[p] * k,
      fg = d[p + 1] * k,
      fb = d[p + 2] * k;
    const r0 = Math.min(S1 - 1, fr | 0),
      g0 = Math.min(S1 - 1, fg | 0),
      b0 = Math.min(S1 - 1, fb | 0);
    const dr = fr - r0,
      dg = fg - g0,
      db = fb - b0;
    const i000 = (r0 * S + g0) * S + b0;
    const iR = S * S,
      iG = S;
    if (warn) {
      // nearest node decides the warning (no halo)
      const n = ((r0 + (dr > 0.5 ? 1 : 0)) * S + g0 + (dg > 0.5 ? 1 : 0)) * S + b0 + (db > 0.5 ? 1 : 0);
      if (O[n]) {
        d[p] = warnRgb[0];
        d[p + 1] = warnRgb[1];
        d[p + 2] = warnRgb[2];
        continue;
      }
    }
    for (let c = 0; c < 3; c++) {
      const v000 = T[i000 * 3 + c],
        v001 = T[(i000 + 1) * 3 + c];
      const v010 = T[(i000 + iG) * 3 + c],
        v011 = T[(i000 + iG + 1) * 3 + c];
      const v100 = T[(i000 + iR) * 3 + c],
        v101 = T[(i000 + iR + 1) * 3 + c];
      const v110 = T[(i000 + iR + iG) * 3 + c],
        v111 = T[(i000 + iR + iG + 1) * 3 + c];
      const a = v000 + (v001 - v000) * db,
        b = v010 + (v011 - v010) * db;
      const e = v100 + (v101 - v100) * db,
        f = v110 + (v111 - v110) * db;
      const x = a + (b - a) * dg,
        y = e + (f - e) * dg;
      d[p + c] = x + (y - x) * dr;
    }
  }
}

/** Share of non-transparent pixels outside the target's gamut (0..1). */
export function gamutShare(d: Uint8ClampedArray, lut: ProofLut): number {
  const S = lut.size,
    S1 = S - 1,
    k = S1 / 255;
  let n = 0,
    out = 0;
  for (let p = 0; p < d.length; p += 16) {
    if (d[p + 3] === 0) continue;
    n++;
    const i = (Math.round(d[p] * k) * S + Math.round(d[p + 1] * k)) * S + Math.round(d[p + 2] * k);
    if (lut.oog[i]) out++;
  }
  return n ? out / n : 0;
}
