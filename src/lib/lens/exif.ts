/**
 * Minimal EXIF reader for lens corrections: camera, lens and focal length from JPEG (APP1)
 * and TIFF files. Never throws; returns null when there's nothing useful.
 */
import { urlTag } from '../selection/maskMath';
interface PhotoMeta {
  make?: string;
  model?: string;
  lens?: string;
  focal?: number; // mm
  focal35?: number; // 35 mm equivalent
  fNumber?: number;
}

function readTiff(v: DataView, base: number): PhotoMeta | null {
  const le = v.getUint16(base) === 0x4949;
  const u16 = (o: number) => v.getUint16(base + o, le);
  const u32 = (o: number) => v.getUint32(base + o, le);
  if (u16(2) !== 42) return null;
  const meta: PhotoMeta = {};
  const ascii = (cnt: number, valOff: number) => {
    const off = cnt <= 4 ? valOff : u32(valOff);
    let s = '';
    for (let i = 0; i < cnt - 1 && base + off + i < v.byteLength; i++) {
      const c = v.getUint8(base + off + i);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s.trim() || undefined;
  };
  const rational = (valOff: number) => {
    const off = u32(valOff);
    if (base + off + 8 > v.byteLength) return undefined;
    const d = u32(off + 4);
    return d ? u32(off) / d : undefined;
  };
  const ifd = (off: number, exif: boolean) => {
    if (base + off + 2 > v.byteLength) return;
    const n = u16(off);
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      if (base + e + 12 > v.byteLength) return;
      const tag = u16(e),
        type = u16(e + 2),
        cnt = u32(e + 4),
        val = e + 8;
      if (!exif) {
        if (tag === 0x010f) meta.make = ascii(cnt, val);
        else if (tag === 0x0110) meta.model = ascii(cnt, val);
        else if (tag === 0x8769) ifd(u32(val), true);
      } else {
        if (tag === 0x920a && type === 5) meta.focal = rational(val);
        else if (tag === 0xa405) meta.focal35 = type === 3 ? u16(val) : u32(val);
        else if (tag === 0x829d && type === 5) meta.fNumber = rational(val);
        else if (tag === 0xa434) meta.lens = ascii(cnt, val);
      }
    }
  };
  ifd(u32(4), false);
  return meta.make || meta.model || meta.lens || meta.focal ? meta : null;
}

const metaByImage = new Map<string, PhotoMeta | null>();
/** Remembers a photo's EXIF by its image URL's fingerprint, not the whole picture (survives switching documents). */
export function rememberPhotoMeta(imageUrl: string, meta: PhotoMeta | null) {
  if (metaByImage.size > 50) metaByImage.delete(metaByImage.keys().next().value!);
  metaByImage.set(urlTag(imageUrl), meta);
}
export function photoMetaFor(imageUrl: string | null | undefined): PhotoMeta | null {
  return imageUrl ? (metaByImage.get(urlTag(imageUrl)) ?? null) : null;
}

export function readPhotoMeta(buf: ArrayBuffer): PhotoMeta | null {
  try {
    const v = new DataView(buf);
    if (v.byteLength < 12) return null;
    // TIFF (also many RAW containers)
    const bo = v.getUint16(0);
    if (bo === 0x4949 || bo === 0x4d4d) return readTiff(v, 0);
    if (bo !== 0xffd8) return null;
    let o = 2;
    while (o + 4 < v.byteLength) {
      if (v.getUint8(o) !== 0xff) return null;
      const marker = v.getUint8(o + 1);
      const len = v.getUint16(o + 2);
      if (marker === 0xe1 && v.getUint32(o + 4) === 0x45786966) return readTiff(v, o + 10);
      if (marker === 0xda) return null;
      o += 2 + len;
    }
  } catch {
    /* corrupt or unusual file */
  }
  return null;
}

/** 35 mm-equivalent focal length if known (or derivable), else null. */
export function focal35(meta: PhotoMeta | null): number | null {
  if (!meta) return null;
  if (meta.focal35 && meta.focal35 > 0) return meta.focal35;
  return null;
}

export function describeLens(meta: PhotoMeta | null): string {
  if (!meta) return '';
  const cam = [meta.make, meta.model]
    .filter(Boolean)
    .join(' ')
    .replace(/^(\w+) \1 /i, '$1 ');
  const bits = [meta.lens || cam];
  if (meta.focal)
    bits.push(
      `${Math.round(meta.focal)} mm${meta.focal35 && Math.round(meta.focal35) !== Math.round(meta.focal) ? ` (${meta.focal35} mm eq.)` : ''}`,
    );
  if (meta.fNumber) bits.push(`f/${meta.fNumber.toFixed(1).replace(/\.0$/, '')}`);
  return bits.filter(Boolean).join(' · ');
}
