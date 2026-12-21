import { migrateOldPatternTiles } from '../io/legacyMigration';
/**
 * Picture patterns (Photoshop's .pat tiles): a tile image repeated across a layer by the Pattern
 * overlay layer style. Tiles live here once and styles refer to them by id, so a style (and every
 * history step) stays small. They travel inside .vibegraph projects and PSD files.
 */

interface ImagePattern {
  id: string;
  name: string;
  w: number;
  h: number;
  canvas: HTMLCanvasElement;
}

/** As stored in a project file. */
export interface StoredPattern {
  id: string;
  name: string;
  url: string;
}

const lib = new Map<string, ImagePattern>();
const loading = new Set<string>();

/** Bumped whenever a tile arrives, so the canvas redraws and pickers refresh. */
export const patternLib = $state({ version: 0 });

export const getPattern = (id: string | undefined) => (id ? lib.get(id) : undefined);
export const listPatterns = () => [...lib.values()];

/** Photoshop names look like "$$$/Patterns/Defaults/Water=Water": keep what's after the '='. */
function patternName(name: string) {
  const i = name.lastIndexOf('=');
  return (name.startsWith('$$$') && i >= 0 ? name.slice(i + 1) : name).replace(/\0/g, '').trim() || 'Pattern';
}

/** Adds a tile from RGBA pixels (as read from a PSD). Keeps an existing tile with the same id. */
export function addPatternRgba(id: string, name: string, w: number, h: number, data: Uint8Array | Uint8ClampedArray) {
  if (lib.has(id) || w < 1 || h < 1 || data.length < w * h * 4) return lib.get(id);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas
    .getContext('2d')!
    .putImageData(new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, w * h * 4).slice(), w, h), 0, 0);
  const p = { id, name: patternName(name), w, h, canvas };
  lib.set(id, p);
  patternLib.version++;
  return p;
}

/** Adds a tile from an image (a file the user picked, or one saved in a project). */
async function addPatternImage(id: string, name: string, src: string | Blob): Promise<ImagePattern | undefined> {
  if (lib.has(id)) return lib.get(id);
  if (loading.has(id)) return undefined;
  loading.add(id);
  try {
    const bmp = await createImageBitmap(typeof src === 'string' ? await (await fetch(src)).blob() : src);
    // big pictures are shrunk: a tile is repeated, so 1024 px is plenty and keeps projects small
    const k = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k)),
      h = Math.max(1, Math.round(bmp.height * k));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const p = { id, name: patternName(name), w, h, canvas };
    lib.set(id, p);
    patternLib.version++;
    return p;
  } catch {
    return undefined;
  } finally {
    loading.delete(id);
  }
}

/** Any picture file as a new pattern (kept in My patterns for next time). */
export async function importPatternFile(file: File) {
  const id = `pat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const p = await addPatternImage(id, file.name.replace(/\.[^.]+$/, ''), file);
  if (!p) throw new Error(`Couldn't read “${file.name}” as a picture`);
  await keepPattern(p.id);
  return p;
}

// ---------------------------------------------------------------------------
// My patterns: tiles kept between sessions (IndexedDB; documents carry their own tiles anyway)
// ---------------------------------------------------------------------------

const kept = new Set<string>();
export const isKept = (id: string | undefined) => !!id && kept.has(id);

function openNew(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('vibegraph-patterns', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('tiles', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
let migrated: Promise<void> | null = null;
async function db(): Promise<IDBDatabase> {
  migrated ??= migrateOldPatternTiles(openNew);
  await migrated;
  return openNew();
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  try {
    return await new Promise<T>((resolve, reject) => {
      const r = fn(d.transaction('tiles', mode).objectStore('tiles'));
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  } finally {
    d.close();
  }
}

/** Keeps a pattern in My patterns. */
export async function keepPattern(id: string) {
  const p = lib.get(id);
  if (!p || kept.has(id)) return;
  const blob = await new Promise<Blob | null>((r) => p.canvas.toBlob(r, 'image/png'));
  if (!blob) return;
  try {
    await tx('readwrite', (s) => s.put({ id: p.id, name: p.name, blob }));
    kept.add(id);
    patternLib.version++;
  } catch {
    /* storage full or blocked: it still works for this session */
  }
}

/** Takes a pattern out of My patterns (documents already using it keep working). */
export async function forgetPattern(id: string) {
  try {
    await tx('readwrite', (s) => s.delete(id));
  } catch {
    /* nothing stored */
  }
  kept.delete(id);
  patternLib.version++;
}

/** Loads My patterns at start. */
async function loadKept() {
  try {
    const all = await tx<{ id: string; name: string; blob: Blob }[]>('readonly', (s) => s.getAll());
    for (const r of all) {
      kept.add(r.id);
      await addPatternImage(r.id, r.name, r.blob);
    }
    if (all.length) patternLib.version++;
  } catch {
    /* no storage */
  }
}
if (typeof indexedDB !== 'undefined') void loadKept();

export function serializePattern(id: string): StoredPattern | undefined {
  const p = lib.get(id);
  return p ? { id: p.id, name: p.name, url: p.canvas.toDataURL('image/png') } : undefined;
}

export function registerStoredPatterns(list: StoredPattern[] | undefined) {
  for (const s of list ?? [])
    if (s?.id && typeof s.url === 'string' && s.url.startsWith('data:image/'))
      void addPatternImage(s.id, s.name ?? 'Pattern', s.url);
}

/** RGBA pixels of a tile (for writing a PSD). */
export function patternRgba(id: string) {
  const p = lib.get(id);
  if (!p) return undefined;
  const d = p.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, p.w, p.h).data;
  return { name: p.name, w: p.w, h: p.h, data: new Uint8Array(d.buffer, d.byteOffset, d.length) };
}

/** Pattern ids a layer style list uses (for saving them along). */
export function patternIdsOf(styles: ({ patternOverlay?: { imageId?: string } } | undefined)[]) {
  const ids = new Set<string>();
  for (const s of styles) if (s?.patternOverlay?.imageId) ids.add(s.patternOverlay.imageId);
  return ids;
}
