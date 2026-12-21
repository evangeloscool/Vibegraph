/**
 * Output colour management: convert the (sRGB) render to a destination colour space and embed
 * a matching ICC profile in the exported JPEG / PNG, so Photoshop, print labs and colour-managed
 * viewers show the colours as intended.
 *
 * The ICC profiles are small matrix/TRC (v2.1) profiles built here in code, so no profile files
 * ship with the app. WebP exports stay untagged sRGB (the browser encoder can't carry ICC).
 */

export type ColorProfileId = 'srgb' | 'display-p3' | 'adobe-rgb';

export const COLOR_PROFILES: { id: ColorProfileId; label: string; hint: string }[] = [
  { id: 'srgb', label: 'sRGB', hint: 'Web, phones, most printing services. The safe choice.' },
  { id: 'display-p3', label: 'Display P3', hint: 'Apple and modern wide-gamut screens.' },
  { id: 'adobe-rgb', label: 'Adobe RGB (1998)', hint: 'Print labs and pro print workflows that ask for it.' },
];

interface ProfileDef {
  desc: string;
  /** Primaries as D50 XYZ columns (what ICC rXYZ/gXYZ/bXYZ store). */
  r: [number, number, number];
  g: [number, number, number];
  b: [number, number, number];
  /** 'srgb' = the sRGB piecewise curve; a number = pure gamma. */
  trc: 'srgb' | number;
  /** Linear sRGB → linear destination (D65), row-major. Null for sRGB itself. */
  fromSrgb: number[] | null;
}

const PROFILES: Record<ColorProfileId, ProfileDef> = {
  srgb: {
    desc: 'sRGB IEC61966-2.1',
    r: [0.4360747, 0.2225045, 0.0139322],
    g: [0.3850649, 0.7168786, 0.0971045],
    b: [0.1430804, 0.0606169, 0.7141733],
    trc: 'srgb',
    fromSrgb: null,
  },
  'display-p3': {
    desc: 'Display P3',
    r: [0.515102, 0.241182, -0.001049],
    g: [0.291965, 0.692236, 0.041882],
    b: [0.157153, 0.066582, 0.784378],
    trc: 'srgb',
    fromSrgb: [0.8224621, 0.177538, 0, 0.0331941, 0.9668058, 0, 0.0170827, 0.0723974, 0.9105199],
  },
  'adobe-rgb': {
    desc: 'Adobe RGB (1998)',
    r: [0.6097559, 0.3111242, 0.0194811],
    g: [0.2052401, 0.625656, 0.0608902],
    b: [0.149224, 0.0632197, 0.7448387],
    trc: 563 / 256, // 2.19921875, exactly as Adobe specifies
    fromSrgb: [0.7151627, 0.2848373, 0, 0, 1, 0, 0, 0.0411705, 0.9588295],
  },
};

// ---------------------------------------------------------------------------
// Transfer curves
// ---------------------------------------------------------------------------

const srgbToLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const linearToSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

function encodeFn(trc: ProfileDef['trc']): (v: number) => number {
  return trc === 'srgb' ? linearToSrgb : (v: number) => v ** (1 / trc);
}

// ---------------------------------------------------------------------------
// Pixel conversion
// ---------------------------------------------------------------------------

const DECODE = new Float32Array(256).map((_, i) => srgbToLinear(i / 255));

/** Converts the canvas's sRGB pixels to the destination space, in place. */
function convertCanvasToProfile(canvas: HTMLCanvasElement, id: ColorProfileId) {
  const def = PROFILES[id];
  if (!def.fromSrgb) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = def.fromSrgb;
  // 4096-step encode table: fine enough that the 8-bit rounding is the only error
  const N = 4096;
  const enc = new Uint8ClampedArray(N + 1);
  const f = encodeFn(def.trc);
  for (let i = 0; i <= N; i++) enc[i] = Math.round(f(i / N) * 255);
  for (let i = 0; i < d.length; i += 4) {
    const r = DECODE[d[i]];
    const g = DECODE[d[i + 1]];
    const b = DECODE[d[i + 2]];
    const R = m0 * r + m1 * g + m2 * b;
    const G = m3 * r + m4 * g + m5 * b;
    const B = m6 * r + m7 * g + m8 * b;
    d[i] = enc[Math.max(0, Math.min(N, Math.round(R * N)))];
    d[i + 1] = enc[Math.max(0, Math.min(N, Math.round(G * N)))];
    d[i + 2] = enc[Math.max(0, Math.min(N, Math.round(B * N)))];
  }
  ctx.putImageData(img, 0, 0);
}

// ---------------------------------------------------------------------------
// ICC v2.1 matrix/TRC profile
// ---------------------------------------------------------------------------

const iccCache = new Map<ColorProfileId, Uint8Array>();

export function buildIccProfile(id: ColorProfileId): Uint8Array {
  const hit = iccCache.get(id);
  if (hit) return hit;
  const def = PROFILES[id];

  const s15 = (v: number) => {
    const n = Math.round(v * 65536);
    return [(n >> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const u16 = (n: number) => [(n >> 8) & 255, n & 255];
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0) & 127);
  const pad4 = (a: number[]) => {
    while (a.length % 4) a.push(0);
    return a;
  };

  const xyz = (v: [number, number, number]) => [...ascii('XYZ '), 0, 0, 0, 0, ...s15(v[0]), ...s15(v[1]), ...s15(v[2])];
  const desc = (s: string) => {
    // textDescriptionType: ASCII + empty Unicode + empty ScriptCode
    const a = [...ascii(s), 0];
    return pad4([
      ...ascii('desc'),
      0,
      0,
      0,
      0,
      ...u32(a.length),
      ...a,
      ...u32(0),
      ...u32(0),
      0,
      0,
      0,
      ...new Array(67).fill(0),
    ]);
  };
  const text = (s: string) => pad4([...ascii('text'), 0, 0, 0, 0, ...ascii(s), 0]);
  const curv = (trc: ProfileDef['trc']) => {
    if (typeof trc === 'number') {
      // single gamma as u8Fixed8
      return pad4([...ascii('curv'), 0, 0, 0, 0, ...u32(1), ...u16(Math.round(trc * 256))]);
    }
    const n = 1024;
    const pts: number[] = [];
    for (let i = 0; i < n; i++) pts.push(...u16(Math.round(srgbToLinear(i / (n - 1)) * 65535)));
    return pad4([...ascii('curv'), 0, 0, 0, 0, ...u32(n), ...pts]);
  };

  const trcTag = curv(def.trc);
  const tags: [string, number[]][] = [
    ['desc', desc(def.desc)],
    ['cprt', text('No copyright, use freely')],
    ['wtpt', xyz([0.9642, 1.0, 0.8249])],
    ['rXYZ', xyz(def.r)],
    ['gXYZ', xyz(def.g)],
    ['bXYZ', xyz(def.b)],
    ['rTRC', trcTag],
    ['gTRC', trcTag],
    ['bTRC', trcTag],
  ];

  // Layout: 128 header, tag table, then data (the three TRC tags share one block)
  const tableSize = 4 + tags.length * 12;
  let offset = 128 + tableSize;
  const table: number[] = [...u32(tags.length)];
  const data: number[] = [];
  let trcOffset = -1;
  for (const [sig, body] of tags) {
    let at = offset;
    if (sig.endsWith('TRC') && trcOffset >= 0) {
      at = trcOffset;
    } else {
      if (sig.endsWith('TRC')) trcOffset = offset;
      data.push(...body);
      offset += body.length;
    }
    table.push(...ascii(sig), ...u32(at), ...u32(body.length));
  }
  const size = 128 + tableSize + data.length;
  const header = [
    ...u32(size),
    ...ascii('lcms'), // preferred CMM (informational)
    2,
    0x10,
    0,
    0, // version 2.1
    ...ascii('mntr'),
    ...ascii('RGB '),
    ...ascii('XYZ '),
    ...u16(2026),
    ...u16(1),
    ...u16(1),
    0,
    0,
    0,
    0,
    0,
    0, // date
    ...ascii('acsp'),
    ...ascii('MSFT'),
    ...u32(0), // flags
    0,
    0,
    0,
    0, // manufacturer
    0,
    0,
    0,
    0, // model
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0, // attributes
    ...u32(0), // rendering intent: perceptual
    ...s15(0.9642),
    ...s15(1.0),
    ...s15(0.8249), // PCS illuminant D50
    0,
    0,
    0,
    0, // creator
  ];
  while (header.length < 128) header.push(0);
  const out = new Uint8Array([...header, ...table, ...data]);
  iccCache.set(id, out);
  return out;
}

// ---------------------------------------------------------------------------
// Embedding
// ---------------------------------------------------------------------------

function b64ToBytes(dataUrl: string): Uint8Array {
  const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode(...bytes.subarray(i, i + CH));
  return `data:${mime};base64,${btoa(bin)}`;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function embedJpeg(jpg: Uint8Array, icc: Uint8Array): Uint8Array {
  // Insert APP2 ICC_PROFILE after SOI and any APP0 (JFIF) segment
  let at = 2;
  if (jpg[2] === 0xff && jpg[3] === 0xe0) at = 4 + ((jpg[4] << 8) | jpg[5]);
  const head = new TextEncoder().encode('ICC_PROFILE\0');
  const len = 2 + head.length + 2 + icc.length;
  const seg = concat([new Uint8Array([0xff, 0xe2, len >> 8, len & 255]), head, new Uint8Array([1, 1]), icc]);
  return concat([jpg.subarray(0, at), seg, jpg.subarray(at)]);
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** zlib stream using uncompressed ("stored") blocks: valid everywhere, and the profile is tiny. */
function zlibStored(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array([0x78, 0x01])];
  for (let i = 0; i < data.length || i === 0; i += 65535) {
    const chunk = data.subarray(i, Math.min(data.length, i + 65535));
    const last = i + 65535 >= data.length ? 1 : 0;
    const n = chunk.length;
    parts.push(new Uint8Array([last, n & 255, n >> 8, ~n & 255, (~n >> 8) & 255]), chunk);
    if (last) break;
  }
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; i++) {
    a = (a + data[i]) % 65521;
    b = (b + a) % 65521;
  }
  const ad = ((b << 16) | a) >>> 0;
  parts.push(new Uint8Array([ad >>> 24, (ad >>> 16) & 255, (ad >>> 8) & 255, ad & 255]));
  return concat(parts);
}

function embedPng(png: Uint8Array, icc: Uint8Array, name: string): Uint8Array {
  // iCCP must come before PLTE/IDAT: put it straight after IHDR (8 sig + 25 IHDR bytes)
  const at = 8 + 25;
  const body = concat([new TextEncoder().encode(name.slice(0, 79)), new Uint8Array([0, 0]), zlibStored(icc)]);
  const typeAndBody = concat([new TextEncoder().encode('iCCP'), body]);
  const crc = crc32(typeAndBody);
  const n = body.length;
  const chunk = concat([
    new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]),
    typeAndBody,
    new Uint8Array([crc >>> 24, (crc >>> 16) & 255, (crc >>> 8) & 255, crc & 255]),
  ]);
  return concat([png.subarray(0, at), chunk, png.subarray(at)]);
}

/** sRGB → destination conversion for 16-bit exports: matrix (null for sRGB) and encode curve. */
export function profileConversion(id: ColorProfileId): {
  m: number[] | null;
  encode: (v: number) => number;
  desc: string;
} {
  const def = PROFILES[id];
  return { m: def.fromSrgb, encode: encodeFn(def.trc), desc: def.desc };
}

/** Whether a format can carry an embedded profile. */
export function formatSupportsProfile(mime: string): boolean {
  return mime === 'image/jpeg' || mime === 'image/png';
}

/**
 * Encodes the canvas in the given format and colour profile (converting its pixels first).
 * Mutates the canvas when converting. WebP always comes out untagged sRGB.
 */
export function encodeWithProfile(
  canvas: HTMLCanvasElement,
  mime: string,
  quality: number,
  id: ColorProfileId = 'srgb',
): string {
  if (!formatSupportsProfile(mime)) return canvas.toDataURL(mime, quality);
  if (id !== 'srgb') convertCanvasToProfile(canvas, id);
  const raw = b64ToBytes(canvas.toDataURL(mime, quality));
  const icc = buildIccProfile(id);
  const tagged = mime === 'image/jpeg' ? embedJpeg(raw, icc) : embedPng(raw, icc, PROFILES[id].desc);
  return bytesToDataUrl(tagged, mime);
}
