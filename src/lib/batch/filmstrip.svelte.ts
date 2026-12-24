/**
 * Filmstrip: many photos open at once, culling (stars, pick / reject) and copy / paste of edits.
 *
 * Only one photo is loaded in the editor at a time. When you switch, the current photo's full
 * edit state (sliders, curves, effects, crop, layers, objects, history) is saved on its filmstrip
 * item *without* the image itself, and the next photo is opened from its file. That keeps memory
 * to thumbnails + settings, however many photos are open.
 */
import { readPsd } from 'ag-psd';
import { isPsdFile } from '../io/psd';
import { untrack } from 'svelte';
import { invoke } from '@tauri-apps/api/core';
import { aiCursor } from '../ai/aiCursor.svelte';
import { chat } from '../ai/chat.svelte';
import { stepPlanner } from '../ai/stepPlanner.svelte';
import { isTauriRuntime } from '../ai/runtime';
import {
  closeActiveDocument,
  openImageFile,
  readProjectFile,
  restoreProject,
  snapshotProject,
  type OpenedProject,
  type VibegraphProjectFile,
} from '../io/projectFile';
import { placeLayersOnCanvas } from '../canvas/documentResize';
import type { AiTurn, StudioLayer } from '../studio.svelte';
import { developRawFile, isRawFile } from '../io/rawImport';
import { reviewControls } from '../ai/panels';
import { setHiBitSource, type HiBitImage } from '../render/hiBitSource';
import { studio } from '../studio.svelte';

export type Flag = 'pick' | 'reject' | null;
type FilmFilter = 'all' | 'picks' | 'unrejected' | 'rejected' | 'stars3' | 'stars4' | 'stars5' | 'edited';

interface FilmItem {
  id: string;
  name: string;
  file: File;
  raw: boolean;
  /** Original-photo thumbnail (object URL / data URL), null while loading. */
  thumb: string | null;
  /** Thumbnail with edits, refreshed when you leave the photo. */
  editedThumb: string | null;
  /** Edits were pasted after the thumbnail was made, so it doesn't show them yet. */
  thumbStale: boolean;
  rating: number;
  flag: Flag;
  /** Saved edit state (no image). Null: never edited. */
  doc: Partial<VibegraphProjectFile> | null;
  edited: boolean;
  error?: string;
  /** Zoom and pan when you last left it. */
  view?: { zoom: number; panX: number; panY: number };
  /** History position when it was last saved (or opened): differs = unsaved changes. */
  savedSig?: string | null;
  /** Settings pasted on while another photo was open, since it was last saved: no history step shows them. */
  pasted?: number;
  /** The sidebar as it was, for coming back to this tab. */
  source?: string;
  focus?: { object: string | null; layer: string | null; text: string | null };
  aiState?: { turns: AiTurn[]; turnId: number | null; response: string };
}

/** Groups of settings that Copy / Paste can carry. */
export const SETTING_GROUPS = [
  { id: 'light', label: 'Light & colour sliders' },
  { id: 'curves', label: 'Tone curves' },
  { id: 'hsl', label: 'HSL mixer' },
  { id: 'wheels', label: 'Colour wheels' },
  { id: 'effects', label: 'Effects (tool stack)' },
  { id: 'crop', label: 'Crop & rotation' },
  { id: 'text', label: 'Text' },
  { id: 'masks', label: 'Masks with adjustments' },
] as const;
export type SettingGroup = (typeof SETTING_GROUPS)[number]['id'];
export const DEFAULT_COPY_GROUPS: SettingGroup[] = ['light', 'curves', 'hsl', 'wheels', 'effects'];

export type Settings = Partial<
  Pick<
    VibegraphProjectFile,
    | 'adjustments'
    | 'curves'
    | 'hslMixer'
    | 'colorWheels'
    | 'filters'
    | 'transform'
    | 'typography'
    | 'textLayers'
    | 'localAdjustments'
  >
>;

export const filmstrip = $state({
  items: [] as FilmItem[],
  activeId: null as string | null,
  /** Multi-selection for paste / rating (always includes the active photo when it is shown). */
  selected: [] as string[],
  filter: 'all' as FilmFilter,
  clipboard: null as { from: string; groups: SettingGroup[]; settings: Settings } | null,
  switching: false,
  /** A document with unsaved changes waiting for Save / Don't save / Cancel. */
  closePrompt: null as string | null,
  /** The New document dialog (Ctrl+N). */
  newOpen: false,
  /** The batch export dialog (many photos at once). */
  batchExportOpen: false,
  /** Live sync: edits on the open photo follow onto the other selected photos. */
  sync: false,
  syncGroups: [...DEFAULT_COPY_GROUPS] as SettingGroup[],
});

let nextId = 1;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

// ---------------------------------------------------------------------------
// Adding photos and thumbnails
// ---------------------------------------------------------------------------

/** Adds photos to the filmstrip and opens the first new one. */
export async function addPhotos(files: File[]): Promise<void> {
  const fresh = files.map<FilmItem>((file) => ({
    id: `p${nextId++}`,
    name: file.name,
    file,
    raw: isRawFile(file),
    thumb: null,
    editedThumb: null,
    thumbStale: false,
    rating: 0,
    flag: null,
    doc: null,
    edited: false,
  }));
  if (fresh.length === 0) return;
  filmstrip.items.push(...fresh);
  for (const it of fresh) thumbQueue.push(it.id);
  void pumpThumbs();
  await openPhoto(fresh[0].id);
}

// ---------------------------------------------------------------------------
// Documents: unsaved changes, closing, projects, new documents, copying layers
// ---------------------------------------------------------------------------

const sigOf = (h: { id?: string }[] | undefined, idx: number | undefined) =>
  `${h?.length ?? 0}|${idx ?? -1}|${h?.at(-1)?.id ?? ''}`;
/** The open document's history position. */
export const docSig = () => sigOf(studio.history, studio.activeHistoryIndex);

/** Unsaved changes since it was opened or last saved. */
export function isDirty(it: FilmItem): boolean {
  if (it.pasted) return true;
  if (it.savedSig == null) return false;
  if (it.id === filmstrip.activeId) {
    if (studio.history.length <= 1 && studio.activeHistoryIndex <= 0) return false;
    return docSig() !== it.savedSig;
  }
  return it.doc ? sigOf(it.doc.history, it.doc.activeHistoryIndex) !== it.savedSig : false;
}

export const unsavedDocuments = () => filmstrip.items.filter(isDirty);

/** Changes whenever there is something new to save in a document. */
export const documentSig = (it: FilmItem) =>
  `${it.id === filmstrip.activeId ? docSig() : sigOf(it.doc?.history, it.doc?.activeHistoryIndex)}|${it.pasted ?? 0}`;

/** Settings were put on a photo that isn't open. */
export function markPasted(it: FilmItem) {
  it.pasted = (it.pasted ?? 0) + 1;
  it.thumbStale = true;
  it.edited = true;
}

/** The open document was just saved (.vibegraph or .psd). */
function markActiveSaved() {
  const it = item(filmstrip.activeId);
  if (it) {
    it.savedSig = docSig();
    it.pasted = 0;
  }
}
studio.markDocSaved = markActiveSaved;

/** Close a document: asks first when it has unsaved changes (unless `force`). */
export function closeDocument(id: string, force = false) {
  const it = item(id);
  if (!it) return;
  if (filmstrip.switching) {
    void switchTail.then(() => closeDocument(id, force));
    return;
  }
  if (!force && isDirty(it)) {
    filmstrip.closePrompt = id;
    return;
  }
  filmstrip.closePrompt = null;
  const wasLast = filmstrip.items.length === 1;
  removePhoto(id);
  if (wasLast) closeActiveDocument();
}

/** Next / previous document tab. */
export async function cycleDocument(delta: number) {
  const n = filmstrip.items.length;
  if (n < 2) return;
  const i = filmstrip.items.findIndex((x) => x.id === filmstrip.activeId);
  await openPhoto(filmstrip.items[(i + delta + n) % n].id);
}

function dataUrlToFile(url: string, name: string): File {
  const [head, body] = url.split(',');
  const mime = /data:([^;]+)/.exec(head)?.[1] ?? 'image/png';
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const ext = mime.includes('jpeg') ? 'jpg' : (mime.split('/')[1] ?? 'png');
  return new File([bytes], `${name.replace(/\.[a-z0-9]+$/i, '')}.${ext}`, { type: mime });
}

/** Give a restored or pasted canvas the same document controls as an imported photo. */
export function registerCanvas() {
  const url = studio.uploadedImageUrl;
  if (!url || filmstrip.switching || filmstrip.items.length || !url.startsWith('data:')) return;
  const name = studio.documentName || 'Untitled.png';
  const id = 'p' + nextId++;
  filmstrip.items.push({
    id,
    name,
    file: dataUrlToFile(url, name),
    source: url,
    raw: false,
    thumb: url,
    editedThumb: null,
    thumbStale: false,
    rating: 0,
    flag: null,
    doc: null,
    edited: studio.history.length > 1,
    savedSig: studio.history.length > 1 ? '' : docSig(),
  });
  filmstrip.activeId = id;
  filmstrip.selected = [id];
}

/** Adds a project as one more document, without opening it. Returns its id. */
export function addDocument(project: OpenedProject, name: string, opts: { unsaved?: boolean } = {}): string {
  const { sourceImageDataUrl, ...doc } = project;
  const id = `p${nextId++}`;
  filmstrip.items.push({
    id,
    name,
    file: dataUrlToFile(sourceImageDataUrl, name),
    raw: false,
    thumb: null,
    editedThumb: null,
    thumbStale: false,
    rating: 0,
    flag: null,
    doc,
    source: sourceImageDataUrl,
    edited: true,
    savedSig: opts.unsaved ? '' : sigOf(doc.history, doc.activeHistoryIndex),
    pasted: opts.unsaved ? 1 : 0,
  });
  thumbQueue.push(id);
  void pumpThumbs();
  return id;
}

/** Opens a .vibegraph project as one more document (the others stay open). */
export async function addProject(file: File): Promise<void> {
  try {
    const project = await readProjectFile(file);
    await openPhoto(addDocument(project, file.name || project.documentName || 'Untitled.vibegraph'));
  } catch (err) {
    studio.showToast(`Failed opening project: ${err instanceof Error ? err.message : String(err)}`, 'error', 3200);
  }
}

/** A new blank document (Ctrl+N). `fill`: a CSS colour, or null for see-through. */
export async function newDocument(name: string, W: number, H: number, fill: string | null): Promise<void> {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(W));
  c.height = Math.max(1, Math.round(H));
  if (fill) {
    const x = c.getContext('2d')!;
    x.fillStyle = fill;
    x.fillRect(0, 0, c.width, c.height);
  }
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  if (!blob) {
    studio.showToast("Couldn't make a document that big", 'error', 2600);
    return;
  }
  const base = (name.trim() || 'Untitled').replace(/\.[a-z0-9]+$/i, '');
  await addPhotos([new File([blob], `${base}.png`, { type: 'image/png' })]);
}

/** Copies layers (groups bring their members) into another open document, centred at the same pixel size. */
export async function copyLayersTo(targetId: string, ids: string[]): Promise<number> {
  const target = item(targetId);
  if (!target || targetId === filmstrip.activeId || !ids.length) return 0;
  const all = studio.layers;
  const want = new Set(ids);
  // a group brings everything inside it
  let grew = true;
  while (grew) {
    grew = false;
    for (const l of all) if (l.groupId && want.has(l.groupId) && !want.has(l.id)) (want.add(l.id), (grew = true));
  }
  const picked = clone(all.filter((l) => want.has(l.id))) as StudioLayer[];
  if (!picked.length) return 0;
  const { width: ow, height: oh } = studio.imageDimensions;
  const from = studio.documentName ?? 'another document';
  await openPhoto(targetId);
  if (filmstrip.activeId !== targetId) return 0;
  const { width: W, height: H } = studio.imageDimensions;
  const placed = await placeLayersOnCanvas(picked, ow, oh, W, H);
  // fresh ids; groups keep their members; a layer whose group didn't come goes to the top level
  const stamp = Date.now().toString(36);
  const idMap = new Map(placed.map((l, i) => [l.id, `layer-copy-${stamp}-${i}`]));
  const fresh = placed.map((l) => ({
    ...l,
    id: idMap.get(l.id)!,
    groupId: l.groupId ? (idMap.get(l.groupId) ?? null) : null,
  }));
  studio.layers = [...studio.layers, ...fresh];
  const top = [...fresh].reverse().find((l) => !l.groupId) ?? fresh.at(-1)!;
  studio.activeLayerId = top.id;
  studio.selectedLayerIds = fresh.filter((l) => !l.groupId || !idMap.has(l.groupId)).map((l) => l.id);
  studio.pushSnapshot(`Paste ${fresh.length === 1 ? fresh[0].name : `${fresh.length} layers`} from ${from}`);
  studio.showToast(`Copied ${fresh.length} layer${fresh.length === 1 ? '' : 's'} from ${from}`, 'success', 2200);
  return fresh.length;
}

function removePhoto(id: string) {
  const i = filmstrip.items.findIndex((x) => x.id === id);
  if (i < 0) return;
  const [it] = filmstrip.items.splice(i, 1);
  for (const u of [it.thumb, it.editedThumb]) if (u?.startsWith('blob:')) URL.revokeObjectURL(u);
  filmstrip.selected = filmstrip.selected.filter((s) => s !== id);
  developed.delete(id);
  chat.forget(id);
  if (filmstrip.activeId === id) {
    filmstrip.activeId = null;
    const next = filmstrip.items[Math.min(i, filmstrip.items.length - 1)];
    if (next) void openPhoto(next.id);
  }
}

export function clearFilmstrip() {
  for (const it of [...filmstrip.items])
    for (const u of [it.thumb, it.editedThumb]) if (u?.startsWith('blob:')) URL.revokeObjectURL(u);
  filmstrip.items = [];
  filmstrip.activeId = null;
  filmstrip.selected = [];
  developed.clear();
}

const thumbQueue: string[] = [];
let thumbsRunning = false;

async function pumpThumbs() {
  if (thumbsRunning) return;
  thumbsRunning = true;
  try {
    while (thumbQueue.length) {
      const it = item(thumbQueue.shift()!);
      if (!it || it.thumb) continue;
      try {
        it.thumb = await makeThumb(it);
      } catch (err) {
        it.error = err instanceof Error ? err.message : String(err);
      }
    }
  } finally {
    thumbsRunning = false;
  }
}

async function makeThumb(it: FilmItem): Promise<string> {
  if (it.raw) {
    if (!isTauriRuntime()) throw new Error('RAW needs the desktop app');
    const jpg = await invoke<ArrayBuffer>('raw_thumbnail', new Uint8Array(await it.file.arrayBuffer()), {
      headers: { 'Content-Type': 'application/octet-stream' },
    });
    return URL.createObjectURL(new Blob([jpg], { type: 'image/jpeg' }));
  }
  if (isPsdFile(it.file)) {
    // the file's own composite (no layer pixels decoded)
    const psd = readPsd(await it.file.arrayBuffer(), { skipLayerImageData: true });
    const src = psd.canvas ?? psd.imageResources?.thumbnail;
    if (!src) throw new Error('No preview in this PSD');
    return bitmapToUrl(src);
  }
  const bmp = await createImageBitmap(it.file, { resizeHeight: 240, resizeQuality: 'medium' });
  return bitmapToUrl(bmp);
}

async function bitmapToUrl(src: CanvasImageSource & { width: number; height: number }): Promise<string> {
  const c = document.createElement('canvas');
  const s = Math.min(1, 240 / src.height);
  c.width = Math.max(1, Math.round(src.width * s));
  c.height = Math.max(1, Math.round(src.height * s));
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.82));
  if (!blob) throw new Error('Thumbnail failed');
  return URL.createObjectURL(blob);
}

// ---------------------------------------------------------------------------
// Switching photos
// ---------------------------------------------------------------------------

export function item(id: string | null | undefined): FilmItem | undefined {
  return id ? filmstrip.items.find((x) => x.id === id) : undefined;
}

/** Last two developed RAWs stay in memory, so flipping back and forth is instant. */
const developed = new Map<string, { file: File; hiBit: HiBitImage }>();

async function loadSource(it: FilmItem): Promise<{ file: File; hiBit?: HiBitImage }> {
  if (!it.raw) return { file: it.file };
  let d = developed.get(it.id);
  if (!d) {
    d = await developRawFile(it.file);
    developed.set(it.id, d);
    while (developed.size > 2) developed.delete(developed.keys().next().value!);
  }
  return d;
}

/** Saves the open photo's edits onto its filmstrip item. */
async function saveActivePhoto(): Promise<void> {
  const it = item(filmstrip.activeId);
  if (!it || !studio.hasImage) return;
  studio.endHistoryPreview();
  // Snapshot reactive arrays without serialising every embedded image in undo history.
  it.doc = $state.snapshot(snapshotProject(false)) as VibegraphProjectFile;
  it.source = studio.uploadedImageUrl ?? undefined;
  it.focus = { object: studio.selectedObjectId, layer: studio.activeLayerId, text: studio.activeTextId };
  it.view = { zoom: studio.zoom, panX: studio.panX, panY: studio.panY };
  it.aiState = {
    turns: studio.aiTurns.map((t) => ({
      ...t,
      steps: [...t.steps],
      status: t.status === 'streaming' || t.status === 'thinking' ? 'stopped' : t.status,
    })),
    turnId: studio.aiTurnId,
    response: studio.isStreamingUI ? '' : studio.openuiResponse,
  };
  it.edited = studio.history.length > 1 || studio.activeHistoryIndex > 0;
  // Keep the original file thumbnail. Native export and JPEG decoding block tab changes.
  it.thumbStale = it.edited;
}

let switchTail = Promise.resolve();
/** Resolves once no photo is being opened. */
export const settled = () => switchTail;
export function openPhoto(id: string): Promise<void> {
  const operation = switchTail.then(() => switchPhoto(id));
  switchTail = operation.catch(() => {});
  return operation;
}

async function switchPhoto(id: string): Promise<void> {
  const it = item(id);
  if (!it || filmstrip.activeId === id) return;
  aiCursor.stop();
  stepPlanner.cancelAll();
  filmstrip.switching = true;
  // The first photo opens normally (AI panel); switching between photos stays quiet and offline
  const previous = filmstrip.activeId;
  const quiet = previous !== null || !!it.doc || studio.hasImage;
  try {
    await saveActivePhoto();
    reviewControls('', null);
    studio.aiTurns = [];
    studio.aiTurnId = null;
    filmstrip.activeId = id;
    if (!filmstrip.selected.includes(id)) filmstrip.selected = [id];
    it.error = undefined;
    if (it.raw) studio.showToast(`Developing ${it.name}…`, 'info', 60000);
    const src = await loadSource(it);
    if (it.source && it.doc) setHiBitSource(src.hiBit ?? null);
    else await openImageFile(src.file, src.hiBit, { quiet, silent: !!it.doc });
    if (it.doc) {
      await restoreProject(
        { ...it.doc, app: 'vibegraph', sourceImageDataUrl: it.source ?? studio.uploadedImageUrl ?? '' },
        { quiet: true, fallbackName: it.name, silent: !!it.aiState?.response },
      );
      // Pasted-only settings have no history yet: start one so Undo works
      if (!it.doc.history?.length) {
        studio.history = [];
        studio.pushSnapshot('Pasted Settings');
      }
    }
    studio.documentName = it.name;
    if (it.view) {
      studio.zoom = it.view.zoom;
      studio.panX = it.view.panX;
      studio.panY = it.view.panY;
    }
    if (it.aiState?.response) {
      reviewControls(it.aiState.response, it.focus?.object ?? null);
      studio.aiTurns = clone(it.aiState.turns);
      studio.aiTurnId = it.aiState.turnId;
    }
    if (it.focus) {
      studio.selectedObjectId = it.focus.object;
      studio.activeLayerId = it.focus.layer;
      studio.activeTextId = it.focus.text;
    }
    // just opened: nothing to save yet
    if (it.savedSig === undefined) it.savedSig = docSig();
    if (filmstrip.items.length > 1) studio.showToast(it.name, 'info', 900);
  } catch (err) {
    filmstrip.activeId = previous;
    if (previous) filmstrip.selected = [previous];
    const prior = item(previous);
    if (prior?.aiState) {
      reviewControls(prior.aiState.response, prior.focus?.object ?? null);
      studio.aiTurns = clone(prior.aiState.turns);
      studio.aiTurnId = prior.aiState.turnId;
    }
    it.error = err instanceof Error ? err.message : String(err);
    studio.showToast(`Couldn't open ${it.name}: ${it.error}`, 'error', 3600);
  } finally {
    filmstrip.switching = false;
  }
}

// ---------------------------------------------------------------------------
// Culling
// ---------------------------------------------------------------------------

export function visibleItems(): FilmItem[] {
  const f = filmstrip.filter;
  return filmstrip.items.filter((it) =>
    f === 'picks'
      ? it.flag === 'pick'
      : f === 'unrejected'
        ? it.flag !== 'reject'
        : f === 'rejected'
          ? it.flag === 'reject'
          : f === 'stars3'
            ? it.rating >= 3
            : f === 'stars4'
              ? it.rating >= 4
              : f === 'stars5'
                ? it.rating >= 5
                : f === 'edited'
                  ? it.edited || !!it.doc
                  : true,
  );
}

/** The photos a rating / flag / paste applies to: the selection, or just the open photo. */
export function targets(): FilmItem[] {
  const sel = filmstrip.items.filter((x) => filmstrip.selected.includes(x.id));
  if (sel.length) return sel;
  const a = item(filmstrip.activeId);
  return a ? [a] : [];
}

export function setRating(n: number) {
  const ts = targets();
  // Pressing the same rating again clears it (on a single photo)
  const v = ts.length === 1 && ts[0].rating === n ? 0 : n;
  for (const t of ts) t.rating = v;
}

export function setFlag(flag: Flag) {
  const ts = targets();
  const v = ts.length === 1 && ts[0].flag === flag ? null : flag;
  for (const t of ts) t.flag = v;
}

/** Step through the visible photos. Culling (flag / rate, then move on) stays on the keyboard. */
export async function step(delta: number) {
  const list = visibleItems();
  if (!list.length) return;
  const i = list.findIndex((x) => x.id === filmstrip.activeId);
  const next = list[Math.max(0, Math.min(list.length - 1, i < 0 ? 0 : i + delta))];
  filmstrip.selected = [next.id];
  await openPhoto(next.id);
}

/** Click handling: plain = open, Ctrl = toggle in selection, Shift = range. */
export async function clickItem(id: string, e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) {
  if (e.shiftKey && filmstrip.selected.length) {
    const list = visibleItems();
    const anchor = list.findIndex((x) => x.id === (filmstrip.activeId ?? filmstrip.selected[0]));
    const to = list.findIndex((x) => x.id === id);
    if (anchor >= 0 && to >= 0) {
      const [a, b] = anchor < to ? [anchor, to] : [to, anchor];
      filmstrip.selected = list.slice(a, b + 1).map((x) => x.id);
      return;
    }
  }
  if (e.ctrlKey || e.metaKey) {
    filmstrip.selected = filmstrip.selected.includes(id)
      ? filmstrip.selected.filter((s) => s !== id)
      : [...filmstrip.selected, id];
    return;
  }
  filmstrip.selected = [id];
  await openPhoto(id);
}

// ---------------------------------------------------------------------------
// Copy / paste edits
// ---------------------------------------------------------------------------

export function pick(groups: SettingGroup[], from: Partial<VibegraphProjectFile>): Settings {
  const s: Settings = {};
  if (groups.includes('light') && from.adjustments) s.adjustments = clone(from.adjustments);
  if (groups.includes('curves') && from.curves) s.curves = clone(from.curves);
  if (groups.includes('hsl') && from.hslMixer) s.hslMixer = clone(from.hslMixer);
  if (groups.includes('wheels') && from.colorWheels) s.colorWheels = clone(from.colorWheels);
  if (groups.includes('effects') && from.filters) s.filters = clone(from.filters);
  if (groups.includes('crop') && from.transform) s.transform = clone(from.transform);
  if (groups.includes('text') && from.typography) s.typography = clone(from.typography);
  if (groups.includes('text') && from.textLayers) s.textLayers = clone(from.textLayers);
  if (groups.includes('masks') && from.localAdjustments) s.localAdjustments = clone(from.localAdjustments);
  return s;
}

/** Copies the open photo's settings (only the chosen groups). */
export function copySettings(groups: SettingGroup[] = DEFAULT_COPY_GROUPS) {
  const a = item(filmstrip.activeId);
  if (!studio.hasImage) return;
  filmstrip.clipboard = {
    from: a?.name ?? studio.documentName ?? 'photo',
    groups: [...groups],
    settings: pick(groups, snapshotProject(false)),
  };
  studio.showToast(`Copied settings from ${filmstrip.clipboard.from}`, 'success', 1600);
}

/** Pastes copied settings onto the selected photos (or the open one). */
export function pasteSettings(): number {
  const clip = filmstrip.clipboard;
  if (!clip) {
    studio.showToast('Copy settings from a photo first (Ctrl+Shift+C)', 'info', 2000);
    return 0;
  }
  const n = applySettings(clip.settings, 'Paste Settings');
  studio.showToast(`Pasted settings onto ${n} photo${n === 1 ? '' : 's'}`, 'success', 1800);
  return n;
}

/** Puts settings onto the selected photos (or just the open one); returns how many. */
export function applySettings(settings: Settings, label: string): number {
  const ts = targets();
  if (!ts.length && studio.hasImage) {
    applyToOpen(clone(settings), label);
    return 1;
  }
  for (const t of ts) {
    const s = clone(settings);
    if (t.id === filmstrip.activeId && studio.hasImage) {
      applyToOpen(s, label);
    } else {
      t.doc = { ...(t.doc ?? { app: 'vibegraph' }), ...s };
      markPasted(t);
    }
    t.edited = true;
  }
  return ts.length;
}

function applyToOpen(s: Settings, label: string) {
  if (s.adjustments) studio.adjustments = { ...studio.adjustments, ...s.adjustments };
  if (s.curves) studio.curves = s.curves;
  if (s.hslMixer) studio.hslMixer = s.hslMixer;
  if (s.colorWheels) studio.colorWheels = s.colorWheels;
  if (s.filters) studio.filters = s.filters;
  if (s.transform) studio.transform = s.transform;
  if (s.typography) studio.typography = s.typography;
  if (s.textLayers) {
    studio.textLayers = s.textLayers;
    studio.activeTextId = null;
    studio.editingTextId = null;
  }
  if (s.localAdjustments) studio.localAdjustments = s.localAdjustments;
  studio.migrateLegacyTitle();
  studio.pushSnapshot(label);
}

// ---------------------------------------------------------------------------
// Live sync
// ---------------------------------------------------------------------------

let syncTimer: ReturnType<typeof setTimeout> | null = null;
/** The photo the last settings change was seen on: a change caused by *opening* a photo is not an edit. */
let syncSeenOn: string | null = null;

/** Copies the open photo's sync groups onto every other selected photo. */
export function syncToSelected(): number {
  const active = filmstrip.activeId;
  if (!active || !studio.hasImage) return 0;
  const others = filmstrip.items.filter((x) => x.id !== active && filmstrip.selected.includes(x.id));
  if (!others.length) return 0;
  const settings = pick(filmstrip.syncGroups, snapshotProject(false));
  for (const t of others) {
    t.doc = { ...(t.doc ?? { app: 'vibegraph' }), ...clone(settings) };
    markPasted(t);
  }
  return others.length;
}

// Watches the open photo's settings while Sync is on (module-level, lives as long as the app).
$effect.root(() => {
  $effect(() => {
    // Read everything Sync can carry so the effect re-runs on any change
    JSON.stringify([
      studio.adjustments,
      studio.curves,
      studio.hslMixer,
      studio.colorWheels,
      studio.filters,
      studio.transform,
      studio.typography,
      studio.textLayers,
      studio.localAdjustments,
      filmstrip.syncGroups,
    ]);
    const active = filmstrip.activeId;
    if (!filmstrip.sync || filmstrip.switching || studio.batchBusy || studio.historyPreviewing) return;
    untrack(() => {
      if (active !== syncSeenOn) {
        syncSeenOn = active; // just switched photos: its own settings, not an edit
        return;
      }
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(syncToSelected, 200);
    });
  });
});
