/**
 * Camera RAW import. The desktop app's Rust side (`decode_raw` in src-tauri/src/lib.rs) develops
 * the RAW file (demosaic, white balance, camera colour → sRGB) and returns a lossless PNG,
 * which then opens like any other photo. The browser build can't decode RAW.
 */
import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../ai/runtime';
import type { HiBitImage } from '../render/hiBitSource';

const RAW_EXTENSIONS = [
  'cr2',
  'cr3',
  'crw', // Canon
  'nef',
  'nrw', // Nikon
  'arw',
  'srf',
  'sr2', // Sony
  'dng', // Adobe / phones / Leica / Pentax
  'raf', // Fujifilm
  'orf', // Olympus / OM System
  'rw2',
  'raw',
  'rwl', // Panasonic / Leica
  'pef', // Pentax
  'srw', // Samsung
  '3fr',
  'fff',
  'iiq',
  'erf',
  'mef',
  'mos',
  'kdc',
  'dcr',
  'dcs',
  'mrw',
  'ari',
];

/** For the file picker's `accept` attribute. */
export const RAW_ACCEPT = RAW_EXTENSIONS.map((e) => `.${e}`).join(',');

export function isRawFile(file: File): boolean {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return RAW_EXTENSIONS.includes(ext);
}

export function canDecodeRaw(): boolean {
  return isTauriRuntime();
}

/**
 * Develops a RAW file: a PNG `File` named after the original (IMG_0042.CR3 → IMG_0042.png) for the
 * editor, plus the same photo's 16-bit pixels for full-precision grading.
 */
export async function developRawFile(file: File): Promise<{ file: File; hiBit: HiBitImage }> {
  if (!canDecodeRaw()) throw new Error('RAW files can only be opened in the Vibegraph desktop app');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const png = await invoke<ArrayBuffer>('decode_raw', bytes, {
    headers: { 'Content-Type': 'application/octet-stream' },
  });
  // Layout (little-endian): "LRAW" | png_len | data_offset | width | height | PNG | pad | RGB u16
  const view = new DataView(png);
  if (png.byteLength < 20 || String.fromCharCode(...new Uint8Array(png, 0, 4)) !== 'LRAW') {
    throw new Error('Unexpected reply from the RAW decoder');
  }
  const pngLen = view.getUint32(4, true);
  const dataOffset = view.getUint32(8, true);
  const width = view.getUint32(12, true);
  const height = view.getUint32(16, true);
  const base = file.name.replace(/\.[^.]+$/, '');
  return {
    file: new File([new Uint8Array(png, 20, pngLen)], `${base}.png`, { type: 'image/png' }),
    hiBit: { width, height, data: new Uint16Array(png, dataOffset, width * height * 3) },
  };
}
