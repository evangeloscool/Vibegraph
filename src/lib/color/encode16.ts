/**
 * 16-bit-per-channel image files: PNG (RGB 16) and TIFF (RGB 16, Deflate + predictor or
 * uncompressed), both with an embedded ICC profile. Compression uses the browser's
 * CompressionStream (zlib), so these encoders are async.
 */
import { buildIccProfile, profileConversion, type ColorProfileId } from './iccProfiles';

async function zlib(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate');
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Converts 16-bit sRGB pixels to the profile's space, in place (float maths, no 8-bit step). */
export function convertRgb16(rgb: Uint16Array, id: ColorProfileId) {
  const { m, encode } = profileConversion(id);
  if (!m) return;
  const dec = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) {
    const v = i / 65535;
    dec[i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }
  const N = 65536;
  const enc = new Uint16Array(N + 1);
  for (let i = 0; i <= N; i++) enc[i] = Math.round(Math.min(1, Math.max(0, encode(i / N))) * 65535);
  for (let i = 0; i < rgb.length; i += 3) {
    const r = dec[rgb[i]],
      g = dec[rgb[i + 1]],
      b = dec[rgb[i + 2]];
    const R = m[0] * r + m[1] * g + m[2] * b;
    const G = m[3] * r + m[4] * g + m[5] * b;
    const B = m[6] * r + m[7] * g + m[8] * b;
    rgb[i] = enc[Math.max(0, Math.min(N, Math.round(R * N)))];
    rgb[i + 1] = enc[Math.max(0, Math.min(N, Math.round(G * N)))];
    rgb[i + 2] = enc[Math.max(0, Math.min(N, Math.round(B * N)))];
  }
}

// --- PNG ---------------------------------------------------------------------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(parts: Uint8Array[]): number {
  let c = 0xffffffff;
  for (const b of parts) for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, body: Uint8Array): Uint8Array[] {
  const t = new TextEncoder().encode(type);
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, body.length);
  const crc = new Uint8Array(4);
  new DataView(crc.buffer).setUint32(0, crc32([t, body]));
  return [len, t, body, crc];
}

export async function encodePng16(
  rgb: Uint16Array,
  w: number,
  h: number,
  profile: ColorProfileId = 'srgb',
): Promise<Blob> {
  // Rows with the "Sub" filter (big-endian samples): compresses smooth 16-bit data well
  const stride = w * 6;
  const raw = new Uint8Array(h * (stride + 1));
  for (let y = 0; y < h; y++) {
    const o = y * (stride + 1);
    raw[o] = 1; // Sub
    const row = new Uint8Array(stride);
    for (let x = 0, i = y * w * 3; x < w * 3; x++, i++) {
      row[x * 2] = rgb[i] >> 8;
      row[x * 2 + 1] = rgb[i] & 255;
    }
    for (let x = 0; x < stride; x++) raw[o + 1 + x] = (row[x] - (x >= 6 ? row[x - 6] : 0)) & 255;
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr.set([16, 2, 0, 0, 0], 8);
  const { desc } = profileConversion(profile);
  const icc = await zlib(buildIccProfile(profile));
  const iccp = new Uint8Array(desc.length + 2 + icc.length);
  iccp.set(new TextEncoder().encode(desc.slice(0, 79)), 0);
  iccp.set(icc, desc.length + 2);
  const parts: Uint8Array[] = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    ...chunk('IHDR', ihdr),
    ...chunk('iCCP', iccp),
    ...chunk('IDAT', await zlib(raw)),
    ...chunk('IEND', new Uint8Array(0)),
  ];
  return new Blob(parts as Uint8Array<ArrayBuffer>[], { type: 'image/png' });
}

// --- TIFF --------------------------------------------------------------------

export async function encodeTiff16(
  rgb: Uint16Array,
  w: number,
  h: number,
  profile: ColorProfileId = 'srgb',
  compress = true,
): Promise<Blob> {
  const rowsPerStrip = Math.max(1, Math.min(h, Math.floor(262144 / (w * 6)) || 1));
  const strips: Uint8Array[] = [];
  for (let y0 = 0; y0 < h; y0 += rowsPerStrip) {
    const rows = Math.min(rowsPerStrip, h - y0);
    const buf = new Uint8Array(rows * w * 6);
    const dv = new DataView(buf.buffer);
    for (let y = 0; y < rows; y++) {
      const src = (y0 + y) * w * 3;
      const dst = y * w * 6;
      for (let x = 0; x < w * 3; x++) {
        // Predictor 2: difference from the same channel of the previous pixel (mod 2^16)
        const v = compress && x >= 3 ? (rgb[src + x] - rgb[src + x - 3]) & 0xffff : rgb[src + x];
        dv.setUint16(dst + x * 2, v, true);
      }
    }
    strips.push(compress ? await zlib(buf) : buf);
  }
  const icc = buildIccProfile(profile);

  // Layout: header(8) | IFD | extra values | ICC | strips
  type Tag = [number, number, number, number[] | Uint8Array]; // tag, type, count, values
  const SHORT = 3,
    LONG = 4,
    RATIONAL = 5,
    UNDEF = 7;
  const tags: Tag[] = [
    [256, LONG, 1, [w]],
    [257, LONG, 1, [h]],
    [258, SHORT, 3, [16, 16, 16]],
    [259, SHORT, 1, [compress ? 8 : 1]],
    [262, SHORT, 1, [2]],
    [273, LONG, strips.length, []], // filled below
    [277, SHORT, 1, [3]],
    [278, LONG, 1, [rowsPerStrip]],
    [279, LONG, strips.length, strips.map((s) => s.length)],
    [282, RATIONAL, 1, [300, 1]],
    [283, RATIONAL, 1, [300, 1]],
    [284, SHORT, 1, [1]],
    [296, SHORT, 1, [2]],
    ...(compress ? ([[317, SHORT, 1, [2]]] as Tag[]) : []),
    [34675, UNDEF, icc.length, icc],
  ];
  const size = (t: Tag) => (t[1] === SHORT ? 2 : t[1] === RATIONAL ? 8 : t[1] === UNDEF ? 1 : 4) * t[2];
  const ifdSize = 2 + tags.length * 12 + 4;
  let extra = 8 + ifdSize;
  const extraOffsets = new Map<number, number>();
  for (const t of tags) {
    if (t[0] === 34675) continue;
    if (size(t) > 4) {
      extraOffsets.set(t[0], extra);
      extra += size(t) + (size(t) & 1);
    }
  }
  const iccOff = extra;
  let stripOff = iccOff + icc.length + (icc.length & 1);
  const stripOffsets = strips.map((s) => {
    const o = stripOff;
    stripOff += s.length;
    return o;
  });
  tags.find((t) => t[0] === 273)![3] = stripOffsets;

  const head = new Uint8Array(stripOffsets[0] ?? iccOff + icc.length);
  const dv = new DataView(head.buffer);
  head.set([0x49, 0x49, 42, 0]);
  dv.setUint32(4, 8, true);
  dv.setUint16(8, tags.length, true);
  const writeVals = (t: Tag, at: number) => {
    const v = t[3];
    for (let i = 0; i < t[2]; i++) {
      if (t[1] === SHORT) dv.setUint16(at + i * 2, (v as number[])[i], true);
      else if (t[1] === LONG) dv.setUint32(at + i * 4, (v as number[])[i], true);
      else if (t[1] === RATIONAL) {
        dv.setUint32(at + i * 8, (v as number[])[i * 2], true);
        dv.setUint32(at + i * 8 + 4, (v as number[])[i * 2 + 1], true);
      }
    }
  };
  tags.forEach((t, k) => {
    const e = 10 + k * 12;
    dv.setUint16(e, t[0], true);
    dv.setUint16(e + 2, t[1], true);
    dv.setUint32(e + 4, t[2], true);
    if (t[0] === 34675) dv.setUint32(e + 8, iccOff, true);
    else if (size(t) > 4) {
      dv.setUint32(e + 8, extraOffsets.get(t[0])!, true);
      writeVals(t, extraOffsets.get(t[0])!);
    } else writeVals(t, e + 8);
  });
  dv.setUint32(10 + tags.length * 12, 0, true); // no next IFD
  head.set(icc, iccOff);
  return new Blob([head, ...strips] as Uint8Array<ArrayBuffer>[], { type: 'image/tiff' });
}
