/**
 * Batch export: renders each chosen filmstrip photo at full quality, with its own edits, and
 * writes it to a folder (desktop app) or downloads it (browser).
 *
 * The editor has one render pipeline, so photos are exported one after another by opening each
 * in turn (quietly: no AI calls, no EdgeTAM encoding). The photo you were on is reopened at the end.
 */
import { invoke } from '@tauri-apps/api/core';
import type { ColorProfileId } from '../color/iccProfiles';
import { convertRgb16, encodePng16, encodeTiff16 } from '../color/encode16';
import { isTauriRuntime } from '../ai/runtime';
import { studio } from '../studio.svelte';
import { filmstrip, item, openPhoto } from './filmstrip.svelte';

/** 'image/png16' = 16-bit PNG; TIFF is always 16-bit. */
export type ExportFormat = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/png16' | 'image/tiff';
export type ExportSize = 'native' | 'half' | '2k';

interface BatchExportOptions {
  format: ExportFormat;
  /** 0–1, JPEG / WebP only. */
  quality: number;
  size: ExportSize;
  /** Added to each original name: DSC_0010 + "-edit" → DSC_0010-edit.jpg */
  suffix: string;
  /** Output colour space (JPEG / PNG embed it). */
  profile?: ColorProfileId;
  /** Folder (desktop app). Null: browser downloads. */
  dir: string | null;
}

export const batchExport = $state({
  running: false,
  cancelRequested: false,
  total: 0,
  done: 0,
  current: '',
  errors: [] as string[],
  written: [] as string[],
  lastDir: null as string | null,
  finishedAt: 0,
});

const EXT: Record<ExportFormat, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/png16': 'png',
  'image/tiff': 'tif',
};

export function canPickFolder(): boolean {
  return isTauriRuntime();
}

/** Native folder dialog (desktop app). Null when cancelled. */
export async function pickExportFolder(): Promise<string | null> {
  if (!canPickFolder()) return null;
  const dir = await invoke<string | null>('pick_export_folder');
  if (dir) batchExport.lastDir = dir;
  return dir;
}

export function cancelBatchExport() {
  if (batchExport.running) batchExport.cancelRequested = true;
}

/** Waits until the canvas has loaded the photo that is now open (it loads asynchronously). */
async function canvasReady(timeoutMs = 30000) {
  const t0 = performance.now();
  while (studio.loadedImageUrl !== studio.uploadedImageUrl) {
    if (performance.now() - t0 > timeoutMs) throw new Error('Timed out loading the photo');
    await new Promise((r) => setTimeout(r, 30));
  }
  // Layer images (Magic Grab, AI edits) load a moment later; give them a few frames
  for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(() => r(null)));
  await new Promise((r) => setTimeout(r, studio.layers.length ? 250 : 0));
}

function exportName(original: string, suffix: string, format: ExportFormat): string {
  const base = original.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '_');
  return `${base}${suffix}.${EXT[format]}`;
}

async function save(data: string | Blob, name: string, dir: string | null): Promise<string> {
  const blob = typeof data === 'string' ? await (await fetch(data)).blob() : data;
  if (dir && isTauriRuntime()) {
    return invoke<string>('write_export_file', new Uint8Array(await blob.arrayBuffer()), {
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-dir': encodeURIComponent(dir),
        'x-name': encodeURIComponent(name),
      },
    });
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.download = name;
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return name;
}

/** Exports the given photos in order. Resolves when finished or cancelled. */
export async function runBatchExport(ids: string[], opts: BatchExportOptions): Promise<void> {
  if (batchExport.running || ids.length === 0) return;
  const back = filmstrip.activeId;
  Object.assign(batchExport, {
    running: true,
    cancelRequested: false,
    total: ids.length,
    done: 0,
    current: '',
    errors: [],
    written: [],
  });
  studio.batchBusy = true;
  try {
    for (const id of ids) {
      if (batchExport.cancelRequested) break;
      const it = item(id);
      if (!it) continue;
      batchExport.current = it.name;
      try {
        await openPhoto(id);
        if (filmstrip.activeId !== id) throw new Error(it.error ?? 'could not open');
        await canvasReady();
        const name = exportName(it.name, opts.suffix, opts.format);
        if (opts.format === 'image/png16' || opts.format === 'image/tiff') {
          const r = studio.getNativeExportDataUrl?.({ scaleMode: opts.size, profile: opts.profile, bits16: true });
          if (!r?.rgb16) throw new Error('render failed');
          convertRgb16(r.rgb16, opts.profile ?? 'srgb');
          const blob =
            opts.format === 'image/tiff'
              ? await encodeTiff16(r.rgb16, r.width, r.height, opts.profile ?? 'srgb', true)
              : await encodePng16(r.rgb16, r.width, r.height, opts.profile ?? 'srgb');
          batchExport.written.push(await save(blob, name, opts.dir));
        } else {
          const r = studio.getNativeExportDataUrl?.({
            mime: opts.format,
            quality: opts.quality,
            scaleMode: opts.size,
            profile: opts.profile,
          });
          if (!r?.dataUrl) throw new Error('render failed');
          batchExport.written.push(await save(r.dataUrl, name, opts.dir));
        }
      } catch (err) {
        batchExport.errors.push(`${it.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
      batchExport.done += 1;
    }
  } finally {
    studio.batchBusy = false;
    batchExport.running = false;
    batchExport.current = '';
    batchExport.finishedAt = Date.now();
    if (back && filmstrip.activeId !== back) await openPhoto(back);
  }
}
