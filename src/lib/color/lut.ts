/**
 * .cube colour LUTs (Adobe/Resolve format): parse, store, apply.
 * - 3D LUTs (LUT_3D_SIZE 2..65) with trilinear interpolation, and 1D LUTs (LUT_1D_SIZE).
 * - DOMAIN_MIN / DOMAIN_MAX are honoured.
 * - Imported LUTs are kept in localStorage (quantised to 16 bits) and embedded in .vibegraph
 *   projects that use them, so a project opens with its looks on another PC.
 * The LUT is applied as the hidden 'lut' effect (filters.ts), so it gets Strength,
 * Placement and blend modes like every other effect.
 */

export interface CubeLut {
  id: string;
  name: string;
  /** 3 = 3D cube, 1 = per-channel curves. */
  dim: 1 | 3;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  /** RGB triples, 0..1; 3D order: r fastest, then g, then b (the .cube order). */
  data: Float32Array;
}

export function parseCube(text: string, name = 'LUT'): CubeLut {
  let size = 0;
  let dim: 1 | 3 = 3;
  let title = '';
  const dmin: [number, number, number] = [0, 0, 0];
  const dmax: [number, number, number] = [1, 1, 1];
  const vals: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const up = line.toUpperCase();
    if (up.startsWith('TITLE')) {
      title = line.replace(/^TITLE\s*/i, '').replace(/^"|"$/g, '');
    } else if (up.startsWith('LUT_3D_SIZE')) {
      size = parseInt(line.split(/\s+/)[1], 10);
      dim = 3;
    } else if (up.startsWith('LUT_1D_SIZE')) {
      size = parseInt(line.split(/\s+/)[1], 10);
      dim = 1;
    } else if (up.startsWith('DOMAIN_MIN')) {
      line
        .split(/\s+/)
        .slice(1, 4)
        .forEach((v, i) => (dmin[i] = parseFloat(v)));
    } else if (up.startsWith('DOMAIN_MAX')) {
      line
        .split(/\s+/)
        .slice(1, 4)
        .forEach((v, i) => (dmax[i] = parseFloat(v)));
    } else if (/^[-+.\d]/.test(line)) {
      const p = line.split(/\s+/);
      if (p.length >= 3) vals.push(parseFloat(p[0]), parseFloat(p[1]), parseFloat(p[2]));
    }
    // LUT_1D_INPUT_RANGE / LUT_3D_INPUT_RANGE and other keywords are ignored
  }
  if (!size || size < 2 || size > 256) throw new Error('Not a valid .cube file (missing LUT size)');
  if (dim === 3 && size > 65) throw new Error('3D LUT is too big (max 65)');
  const need = dim === 3 ? size * size * size * 3 : size * 3;
  if (vals.length < need) throw new Error(`The .cube file is incomplete (${vals.length / 3} of ${need / 3} entries)`);
  const data = new Float32Array(vals.slice(0, need));
  for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i])) data[i] = 0;
  return {
    id: `lut-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: (title || name).replace(/\.cube$/i, '').slice(0, 40),
    dim,
    size,
    domainMin: dmin,
    domainMax: dmax,
    data,
  };
}

/**
 * Autodesk / Lustre .3dl: an optional first row of input positions (one per grid step), then N³ rows of
 * integer RGB (blue changes fastest), scaled to the file's bit depth (10, 12 or 16 bit).
 */
export function parse3dl(text: string, name = 'LUT'): CubeLut {
  const rows: number[][] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || !/^[-+.\d]/.test(line)) continue;
    const p = line.split(/\s+/).map(Number);
    if (p.some((v) => !Number.isFinite(v))) continue;
    rows.push(p);
  }
  // the input positions row has one number per grid step (more than 3)
  let N = 0;
  if (rows.length && rows[0].length > 3) N = rows.shift()!.length;
  const triples = rows.filter((r) => r.length >= 3);
  if (!N) N = Math.round(Math.cbrt(triples.length));
  if (N < 2 || N > 65 || triples.length < N * N * N) throw new Error('Not a valid .3dl file');
  let mx = 0;
  for (const t of triples) mx = Math.max(mx, t[0], t[1], t[2]);
  const scale = mx <= 1.0001 ? 1 : mx <= 1023 ? 1023 : mx <= 4095 ? 4095 : 65535;
  const data = new Float32Array(N * N * N * 3);
  let k = 0;
  for (let r = 0; r < N; r++)
    for (let g = 0; g < N; g++)
      for (let b = 0; b < N; b++, k++) {
        const t = triples[k];
        const o = (b * N * N + g * N + r) * 3; // .cube order: r fastest
        data[o] = t[0] / scale;
        data[o + 1] = t[1] / scale;
        data[o + 2] = t[2] / scale;
      }
  return {
    id: `lut-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.replace(/\.3dl$/i, '').slice(0, 40),
    dim: 3,
    size: N,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
    data,
  };
}

/**
 * IRIDAS / SpeedGrade / Photoshop .look (XML): the baked 3D LUT is in <LUT><size>"N"</size><data>"hex"</data>,
 * N³ little-endian float32 RGB triples, red changing fastest (as in .cube). Looks that only name an outside
 * .cube file (older Lumetri looks) can't be read on their own.
 */
export function parseLook(text: string, name = 'LUT'): CubeLut {
  const m = /<size>\s*"?\s*(\d+)\s*"?\s*<\/size>\s*<data>\s*"?([0-9A-Fa-f\s]+)"?\s*<\/data>/.exec(text);
  if (!m) {
    const ref = /<LUT>\s*"([^"<]+\.(?:cube|3dl))"\s*<\/LUT>/i.exec(text)?.[1];
    throw new Error(
      ref ? `This .look only points to “${ref}”. Load that file instead.` : 'This .look has no LUT inside',
    );
  }
  const N = parseInt(m[1], 10);
  const hex = m[2].replace(/\s+/g, '');
  if (N < 2 || N > 65 || hex.length < N * N * N * 24) throw new Error('The .look file is incomplete');
  const bytes = new Uint8Array(N * N * N * 12);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  const dv = new DataView(bytes.buffer);
  const data = new Float32Array(N * N * N * 3);
  for (let i = 0; i < data.length; i++) {
    const v = dv.getFloat32(i * 4, true);
    data[i] = Number.isFinite(v) ? v : 0;
  }
  return {
    id: `lut-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.replace(/\.look$/i, '').slice(0, 40),
    dim: 3,
    size: N,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
    data,
  };
}

/** Reads a .cube, .3dl or .look file by its name. */
export function parseLutFile(text: string, fileName: string): CubeLut {
  if (/\.3dl$/i.test(fileName)) return parse3dl(text, fileName);
  if (/\.look$/i.test(fileName)) return parseLook(text, fileName);
  return parseCube(text, fileName);
}

/** One colour through the LUT: r, g, b 0..255 in, 0..1 out (trilinear for 3D LUTs). */
export function sampleLut(lut: CubeLut, r: number, g: number, b: number, out: Float64Array | number[]) {
  const N = lut.size,
    d = lut.data;
  const mn = lut.domainMin,
    mx = lut.domainMax;
  const f = (v: number, c: number) => {
    const t = (v / 255 - mn[c]) / Math.max(1e-6, mx[c] - mn[c]);
    return (t <= 0 ? 0 : t >= 1 ? 1 : t) * (N - 1);
  };
  if (lut.dim === 1) {
    const v = [r, g, b];
    for (let c = 0; c < 3; c++) {
      const x = f(v[c], c),
        i0 = Math.floor(x),
        i1 = Math.min(N - 1, i0 + 1),
        t = x - i0;
      out[c] = d[i0 * 3 + c] * (1 - t) + d[i1 * 3 + c] * t;
    }
    return;
  }
  const fr = f(r, 0),
    fg = f(g, 1),
    fb = f(b, 2);
  const r0 = Math.floor(fr),
    g0 = Math.floor(fg),
    b0 = Math.floor(fb);
  const r1 = Math.min(N - 1, r0 + 1),
    g1 = Math.min(N - 1, g0 + 1),
    b1 = Math.min(N - 1, b0 + 1);
  const tr = fr - r0,
    tg = fg - g0,
    tb = fb - b0;
  const N2 = N * N;
  const i000 = (b0 * N2 + g0 * N + r0) * 3,
    i100 = (b0 * N2 + g0 * N + r1) * 3,
    i010 = (b0 * N2 + g1 * N + r0) * 3,
    i110 = (b0 * N2 + g1 * N + r1) * 3;
  const i001 = (b1 * N2 + g0 * N + r0) * 3,
    i101 = (b1 * N2 + g0 * N + r1) * 3,
    i011 = (b1 * N2 + g1 * N + r0) * 3,
    i111 = (b1 * N2 + g1 * N + r1) * 3;
  for (let c = 0; c < 3; c++) {
    const c00 = d[i000 + c] + (d[i100 + c] - d[i000 + c]) * tr;
    const c10 = d[i010 + c] + (d[i110 + c] - d[i010 + c]) * tr;
    const c01 = d[i001 + c] + (d[i101 + c] - d[i001 + c]) * tr;
    const c11 = d[i011 + c] + (d[i111 + c] - d[i011 + c]) * tr;
    const lo = c00 + (c10 - c00) * tg,
      hi = c01 + (c11 - c01) * tg;
    out[c] = lo + (hi - lo) * tb;
  }
}

/** Applies the LUT to RGBA pixels (alpha kept). Returns a new array. */
export function applyLut(src: Uint8ClampedArray, lut: CubeLut): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  const N = lut.size;
  const d = lut.data;
  const [mn0, mn1, mn2] = lut.domainMin;
  const sc0 = 1 / Math.max(1e-6, lut.domainMax[0] - mn0);
  const sc1 = 1 / Math.max(1e-6, lut.domainMax[1] - mn1);
  const sc2 = 1 / Math.max(1e-6, lut.domainMax[2] - mn2);
  const toIdx = (v: number, mn: number, sc: number) => {
    const t = (v / 255 - mn) * sc;
    return (t <= 0 ? 0 : t >= 1 ? 1 : t) * (N - 1);
  };
  if (lut.dim === 1) {
    for (let i = 0; i < src.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        const f = toIdx(src[i + c], c === 0 ? mn0 : c === 1 ? mn1 : mn2, c === 0 ? sc0 : c === 1 ? sc1 : sc2);
        const i0 = Math.floor(f);
        const i1 = Math.min(N - 1, i0 + 1);
        const t = f - i0;
        out[i + c] = (d[i0 * 3 + c] * (1 - t) + d[i1 * 3 + c] * t) * 255 + 0.5;
      }
      out[i + 3] = src[i + 3];
    }
    return out;
  }
  const N2 = N * N;
  // Small cache: photos repeat colours a lot
  const cache = new Map<number, number>();
  for (let i = 0; i < src.length; i += 4) {
    const key = (src[i] << 16) | (src[i + 1] << 8) | src[i + 2];
    const hit = cache.get(key);
    if (hit !== undefined) {
      out[i] = hit >> 16;
      out[i + 1] = (hit >> 8) & 255;
      out[i + 2] = hit & 255;
      out[i + 3] = src[i + 3];
      continue;
    }
    const fr = toIdx(src[i], mn0, sc0);
    const fg = toIdx(src[i + 1], mn1, sc1);
    const fb = toIdx(src[i + 2], mn2, sc2);
    const r0 = Math.floor(fr),
      g0 = Math.floor(fg),
      b0 = Math.floor(fb);
    const r1 = Math.min(N - 1, r0 + 1),
      g1 = Math.min(N - 1, g0 + 1),
      b1 = Math.min(N - 1, b0 + 1);
    const tr = fr - r0,
      tg = fg - g0,
      tb = fb - b0;
    const res = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const at = (r: number, g: number, b: number) => d[(b * N2 + g * N + r) * 3 + c];
      const c00 = at(r0, g0, b0) * (1 - tr) + at(r1, g0, b0) * tr;
      const c10 = at(r0, g1, b0) * (1 - tr) + at(r1, g1, b0) * tr;
      const c01 = at(r0, g0, b1) * (1 - tr) + at(r1, g0, b1) * tr;
      const c11 = at(r0, g1, b1) * (1 - tr) + at(r1, g1, b1) * tr;
      const v = (c00 * (1 - tg) + c10 * tg) * (1 - tb) + (c01 * (1 - tg) + c11 * tg) * tb;
      res[c] = Math.max(0, Math.min(255, Math.round(v * 255)));
    }
    out[i] = res[0];
    out[i + 1] = res[1];
    out[i + 2] = res[2];
    out[i + 3] = src[i + 3];
    if (cache.size < 200_000) cache.set(key, (res[0] << 16) | (res[1] << 8) | res[2]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

/** Compact JSON form (16-bit values, base64) used in localStorage and .vibegraph files. */
export interface StoredLut {
  id: string;
  name: string;
  dim: 1 | 3;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  /** Uint16 little-endian of value/2 (so 0..2 range survives), base64. */
  b64: string;
}

export function serializeLut(l: CubeLut): StoredLut {
  const u = new Uint16Array(l.data.length);
  for (let i = 0; i < u.length; i++) u[i] = Math.max(0, Math.min(65535, Math.round((l.data[i] / 2) * 65535)));
  const bytes = new Uint8Array(u.buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return {
    id: l.id,
    name: l.name,
    dim: l.dim,
    size: l.size,
    domainMin: l.domainMin,
    domainMax: l.domainMax,
    b64: btoa(s),
  };
}

function deserializeLut(s: StoredLut): CubeLut {
  const bin = atob(s.b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const u = new Uint16Array(bytes.buffer);
  const data = new Float32Array(u.length);
  for (let i = 0; i < u.length; i++) data[i] = (u[i] / 65535) * 2;
  return { id: s.id, name: s.name, dim: s.dim, size: s.size, domainMin: s.domainMin, domainMax: s.domainMax, data };
}

const KEY = 'vibegraph.luts';
const luts = new Map<string, CubeLut>();
let loaded = false;

function load() {
  if (loaded) return;
  loaded = true;
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as StoredLut[];
    for (const s of list) luts.set(s.id, deserializeLut(s));
  } catch {
    /* ignore a damaged store */
  }
}

function persist(): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify([...luts.values()].map(serializeLut)));
    return true;
  } catch {
    return false; // quota: kept for this session only
  }
}

export function getLut(id: string | undefined | null): CubeLut | undefined {
  if (!id) return undefined;
  if (id.startsWith('builtin-')) return builtInLuts().find((l) => l.id === id);
  load();
  return luts.get(id);
}

export function listLuts(): CubeLut[] {
  load();
  return [...luts.values()];
}

/** Adds a LUT; returns false when it could not be saved for next time (storage full). */
export function addLut(l: CubeLut): boolean {
  load();
  luts.set(l.id, l);
  return persist();
}

export function removeLut(id: string) {
  load();
  luts.delete(id);
  persist();
}

/** Registers LUTs embedded in a project (without overwriting ones already here). */
export function registerStoredLuts(list: StoredLut[] | undefined) {
  if (!list?.length) return;
  load();
  let added = false;
  for (const s of list) {
    if (luts.has(s.id)) continue;
    try {
      luts.set(s.id, deserializeLut(s));
      added = true;
    } catch {
      /* skip */
    }
  }
  if (added) persist();
}

// ---------------------------------------------------------------------------
// Built-in LUT looks (made in code, 25³)
// ---------------------------------------------------------------------------

type Grade = (r: number, g: number, b: number) => [number, number, number];
const cl = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const sCurve = (v: number, k: number) => cl(v + k * (v - 0.5) * (1 - Math.abs(2 * v - 1)) * 2);
const mixc = (a: number, b: number, t: number) => a + (b - a) * t;

const BUILTIN_GRADES: { id: string; name: string; fn: Grade }[] = [
  {
    id: 'builtin-teal-orange',
    name: 'Teal & Orange',
    fn: (r, g, b) => {
      const l = luma(r, g, b);
      const sh = 1 - l;
      return [
        cl(sCurve(r, 0.15) + 0.08 * l - 0.06 * sh),
        cl(sCurve(g, 0.15) + 0.02 * l + 0.02 * sh),
        cl(sCurve(b, 0.15) - 0.08 * l + 0.1 * sh),
      ];
    },
  },
  {
    id: 'builtin-bleach',
    name: 'Bleach Bypass',
    fn: (r, g, b) => {
      const l = luma(r, g, b);
      return [sCurve(mixc(r, l, 0.55), 0.35), sCurve(mixc(g, l, 0.55), 0.35), sCurve(mixc(b, l, 0.55), 0.35)];
    },
  },
  {
    id: 'builtin-faded-film',
    name: 'Faded Film',
    fn: (r, g, b) => [cl(0.08 + r * 0.86 + 0.03), cl(0.07 + g * 0.84), cl(0.1 + b * 0.78)],
  },
  {
    id: 'builtin-cold-night',
    name: 'Cold Night',
    fn: (r, g, b) => {
      const l = luma(r, g, b);
      return [cl(mixc(r, l, 0.4) * 0.85), cl(mixc(g, l, 0.4) * 0.95), cl(mixc(b, l, 0.4) * 1.05 + 0.05)];
    },
  },
  {
    id: 'builtin-golden',
    name: 'Golden Hour',
    fn: (r, g, b) => [cl(r * 1.06 + 0.04), cl(g * 1.0 + 0.015), cl(b * 0.86)],
  },
  {
    id: 'builtin-mono-rich',
    name: 'Rich Mono',
    fn: (r, g, b) => {
      const l = sCurve(0.3 * r + 0.59 * g + 0.11 * b, 0.25);
      return [l, l, l];
    },
  },
  {
    id: 'builtin-cross',
    name: 'Cross Process',
    fn: (r, g, b) => [sCurve(r, 0.3), cl(sCurve(g, 0.2) * 1.04), cl(b * 0.8 + 0.12)],
  },
];

let builtins: CubeLut[] | null = null;
export function builtInLuts(): CubeLut[] {
  if (builtins) return builtins;
  const N = 25;
  builtins = BUILTIN_GRADES.map(({ id, name, fn }) => {
    const data = new Float32Array(N * N * N * 3);
    let o = 0;
    for (let b = 0; b < N; b++)
      for (let g = 0; g < N; g++)
        for (let r = 0; r < N; r++) {
          const [R, G, B] = fn(r / (N - 1), g / (N - 1), b / (N - 1));
          data[o++] = R;
          data[o++] = G;
          data[o++] = B;
        }
    return {
      id,
      name,
      dim: 3 as const,
      size: N,
      domainMin: [0, 0, 0] as [number, number, number],
      domainMax: [1, 1, 1] as [number, number, number],
      data,
    };
  });
  return builtins;
}

/** Writes a LUT as .cube text (for sharing). */
export function cubeText(l: CubeLut): string {
  const lines = [
    `TITLE "${l.name}"`,
    `${l.dim === 3 ? 'LUT_3D_SIZE' : 'LUT_1D_SIZE'} ${l.size}`,
    `DOMAIN_MIN ${l.domainMin.join(' ')}`,
    `DOMAIN_MAX ${l.domainMax.join(' ')}`,
  ];
  for (let i = 0; i < l.data.length; i += 3)
    lines.push(`${l.data[i].toFixed(6)} ${l.data[i + 1].toFixed(6)} ${l.data[i + 2].toFixed(6)}`);
  return lines.join('\n') + '\n';
}
