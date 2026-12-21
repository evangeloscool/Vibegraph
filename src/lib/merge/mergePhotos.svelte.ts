/** Merge photos (panorama, HDR, focus stack): dialog state and the worker round trip. */
import { studio } from '../studio.svelte';
import { filmstrip, addPhotos } from '../batch/filmstrip.svelte';
import { isRawFile, developRawFile } from '../io/rawImport';
import type { MergeMode, MergeRequest } from './merge.worker';
import type { Projection } from './mergeCore';

interface MergeSource {
  key: string;
  name: string;
  file: File;
  thumb: string | null;
  on: boolean;
}

export const MERGE_MODES: { id: MergeMode; label: string; hint: string }[] = [
  {
    id: 'panorama',
    label: 'Panorama',
    hint: 'Overlapping shots of a wide view, each sharing about a third with the next',
  },
  {
    id: 'hdr',
    label: 'HDR',
    hint: 'The same shot at different exposures (dark, normal, bright), ideally from a tripod',
  },
  {
    id: 'focus',
    label: 'Focus stack',
    hint: 'The same shot focused at different distances, for front-to-back sharpness',
  },
];

export const merge = $state({
  open: false,
  mode: 'panorama' as MergeMode,
  sources: [] as MergeSource[],
  align: true,
  projection: 'auto' as Projection,
  crop: true,
  /** Longest edge each photo is read at. */
  size: 3000,
  busy: false,
  status: '',
  progress: 0,
});

/** Opens the dialog with the filmstrip's photos (selected ones ticked, or all when none are). */
export function openMerge(mode?: MergeMode) {
  if (mode) merge.mode = mode;
  const sel = new Set(filmstrip.selected.length > 1 ? filmstrip.selected : filmstrip.items.map((i) => i.id));
  const fromStrip = filmstrip.items.map((it) => ({
    key: it.id,
    name: it.name,
    file: it.file,
    thumb: it.thumb,
    on: sel.has(it.id),
  }));
  const extra = merge.sources.filter((s) => s.key.startsWith('x') && !fromStrip.some((f) => f.file === s.file));
  merge.sources = [...fromStrip, ...extra];
  merge.status = '';
  merge.progress = 0;
  merge.open = true;
}

let n = 0;
export function addMergeFiles(files: File[]) {
  for (const f of files)
    merge.sources.push({
      key: `x${n++}`,
      name: f.name,
      file: f,
      thumb: isRawFile(f) ? null : URL.createObjectURL(f),
      on: true,
    });
}
export function removeMergeSource(key: string) {
  const s = merge.sources.find((x) => x.key === key);
  if (s?.key.startsWith('x') && s.thumb) URL.revokeObjectURL(s.thumb);
  merge.sources = merge.sources.filter((x) => x.key !== key);
}

async function decode(file: File, maxEdge: number): Promise<ImageBitmap> {
  const src = isRawFile(file) ? (await developRawFile(file)).file : file;
  const full = await createImageBitmap(src);
  const k = Math.min(1, maxEdge / Math.max(full.width, full.height));
  if (k >= 1) return full;
  const small = await createImageBitmap(full, {
    resizeWidth: Math.round(full.width * k),
    resizeHeight: Math.round(full.height * k),
    resizeQuality: 'high',
  });
  full.close();
  return small;
}

let worker: Worker | null = null;
export function cancelMerge() {
  worker?.terminate();
  worker = null;
  merge.busy = false;
  merge.status = '';
}

export async function runMerge(): Promise<boolean> {
  const picked = merge.sources.filter((s) => s.on);
  if (picked.length < 2) {
    merge.status = 'Pick at least two photos';
    return false;
  }
  if (picked.length > 12) {
    merge.status = 'Up to 12 photos at a time';
    return false;
  }
  merge.busy = true;
  merge.progress = 0;
  try {
    const bitmaps: ImageBitmap[] = [];
    for (let i = 0; i < picked.length; i++) {
      merge.status = `Reading ${picked[i].name}`;
      merge.progress = (0.1 * i) / picked.length;
      bitmaps.push(await decode(picked[i].file, merge.size));
    }
    if (!merge.busy) return false;
    const label = MERGE_MODES.find((m) => m.id === merge.mode)!.label;
    const res = await new Promise<{ blob: Blob; w: number; h: number; info: string; alpha: boolean }>(
      (resolve, reject) => {
        worker = new Worker(new URL('./merge.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'progress') {
            merge.status = m.text;
            merge.progress = 0.1 + 0.9 * m.p;
          } else if (m.type === 'done') resolve(m);
          else if (m.type === 'error') reject(new Error(m.message));
        };
        worker.onerror = (e) =>
          reject(
            new Error(
              e.message || 'The merge stopped unexpectedly (it may have run out of memory; try a smaller size)',
            ),
          );
        const req: MergeRequest = {
          mode: merge.mode,
          bitmaps,
          align: merge.align,
          projection: merge.projection,
          crop: merge.crop,
          maxPixels: 60_000_000,
        };
        worker.postMessage(req, bitmaps);
      },
    );
    worker?.terminate();
    worker = null;
    const base = picked[0].name.replace(/\.[^.]+$/, '');
    const name = `${base} ${label}.${res.alpha ? 'png' : 'jpg'}`;
    merge.open = false;
    merge.busy = false;
    await addPhotos([new File([res.blob], name, { type: res.blob.type })]);
    studio.showToast(`${label}: ${res.w}×${res.h}${res.info ? ` · ${res.info}` : ''}`, 'success', 3000);
    return true;
  } catch (e) {
    worker?.terminate();
    worker = null;
    merge.status = e instanceof Error ? e.message : String(e);
    return false;
  } finally {
    merge.busy = false;
  }
}
