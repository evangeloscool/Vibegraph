/**
 * Autosave: unsaved documents are kept in the app's own storage, so a crash or a power cut costs
 * seconds of work, not all of it. A copy is deleted as soon as its document is saved or closed.
 *
 * Pictures are stored apart from the edits, and only new ones are written: moving a slider doesn't
 * write the whole photo to disk again.
 *
 * Every running window holds a lock named after its session. A copy whose session holds no lock was
 * left behind by a window that never closed properly, and is offered back at the next start.
 */
import { addDocument, documentSig, filmstrip, isDirty, item, openPhoto } from '../batch/filmstrip.svelte';
import { studio } from '../studio.svelte';
import { snapshotProject, type VibegraphProjectFile } from './projectFile';
import { packProject, unpackProject } from './projectPack';

interface Copy {
  key: string;
  session: string;
  name: string;
  savedAt: number;
  head: string;
  /** Keys into the pictures store, in the order `head` counts them. */
  pictures: string[];
}

const CHECK_MS = 5_000;
/** At most one copy per document in this time, however busy the editing is. */
const EVERY_MS = 30_000;
const LOCK = 'vibegraph-session-';
const session = crypto.randomUUID();

/** Copies left behind by a crash, waiting for an answer (dialogs/RecoveryDialog.svelte). */
export const recovery = $state({ found: [] as { key: string; name: string; savedAt: number }[], busy: false });

/** What is stored for each open document. */
const stored = new Map<string, { key: string; sig: string; at: number; next: number; pictures: Map<string, string> }>();

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('vibegraph-autosave', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('copies', { keyPath: 'key' });
      req.result.createObjectStore('pictures');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Everything `work` asks for happens together or not at all. */
async function write(work: (copies: IDBObjectStore, pictures: IDBObjectStore) => void): Promise<void> {
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(['copies', 'pictures'], 'readwrite', { durability: 'strict' });
      t.oncomplete = () => resolve();
      t.onerror = t.onabort = () => reject(t.error);
      work(t.objectStore('copies'), t.objectStore('pictures'));
    });
  } finally {
    db.close();
  }
}

async function read<T>(ask: (copies: IDBObjectStore, pictures: IDBObjectStore) => IDBRequest<T>[]): Promise<T[]> {
  const db = await open();
  try {
    const t = db.transaction(['copies', 'pictures'], 'readonly');
    const asked = ask(t.objectStore('copies'), t.objectStore('pictures'));
    return await Promise.all(
      asked.map(
        (r) =>
          new Promise<T>((resolve, reject) => {
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
          }),
      ),
    );
  } finally {
    db.close();
  }
}

/** A copy's pictures are named after it: `key/0`, `key/1`… */
const picturesOf = (key: string) => IDBKeyRange.bound(`${key}/`, `${key}/\uffff`);

const drop = (key: string) =>
  write((copies, pictures) => {
    copies.delete(key);
    pictures.delete(picturesOf(key));
  });

// ---------------------------------------------------------------------------
// Keeping copies
// ---------------------------------------------------------------------------

async function keep(id: string): Promise<void> {
  const it = item(id);
  if (!it) return;
  // Photos that only had settings pasted on have not been opened yet: nothing to store them with
  const project =
    id === filmstrip.activeId ? snapshotProject() : it.doc && it.source && { ...it.doc, sourceImageDataUrl: it.source };
  if (!project) return;
  const sig = documentSig(it);
  const packed = packProject(project);
  const was = stored.get(id) ?? { key: crypto.randomUUID(), sig: '', at: 0, next: 0, pictures: new Map() };
  let next = was.next;
  const pictures = new Map(packed.pictures.map((p) => [p, was.pictures.get(p) ?? `${was.key}/${next++}`]));
  const copy: Copy = {
    key: was.key,
    session,
    name: it.name,
    savedAt: Date.now(),
    head: packed.head,
    pictures: [...pictures.values()],
  };
  await write((copies, store) => {
    for (const [p, key] of pictures) if (!was.pictures.has(p)) store.put(p, key);
    for (const [p, key] of was.pictures) if (!pictures.has(p)) store.delete(key);
    copies.put(copy);
  });
  stored.set(id, { key: was.key, sig, at: Date.now(), next, pictures });
}

let pass: Promise<void> | null = null;
let stopped = false;
let warned = false;

async function check(): Promise<void> {
  // The open document is not itself right now: another one is loading
  if (filmstrip.switching || studio.batchBusy) return;
  try {
    for (const [id, copy] of [...stored]) {
      const it = item(id);
      if (it && isDirty(it)) continue;
      await drop(copy.key);
      stored.delete(id);
    }
    for (const { id } of [...filmstrip.items]) {
      // The same again after every wait; also while an old step is on show or a grab is half done
      if (stopped || filmstrip.switching || studio.batchBusy || studio.historyPreviewing || studio.grabJob) return;
      const it = item(id);
      const copy = stored.get(id);
      if (!it || !isDirty(it) || (copy && (copy.sig === documentSig(it) || Date.now() - copy.at < EVERY_MS))) continue;
      await keep(id);
    }
  } catch (err) {
    console.warn('Autosave failed', err);
    if (!warned) studio.showToast("Autosave isn't working. Save your project yourself.", 'error', 6000);
    warned = true;
  }
}

/** Deletes this window's copies: everything was saved, or thrown away on purpose. */
export async function endAutosave(): Promise<void> {
  stopped = true;
  await pass;
  for (const [id, { key }] of [...stored]) {
    await drop(key);
    stored.delete(id);
  }
}

export async function startAutosave(): Promise<void> {
  void navigator.locks?.request(LOCK + session, () => new Promise(() => {}));
  setInterval(() => {
    if (!pass && !stopped) pass = check().finally(() => (pass = null));
  }, CHECK_MS);
  try {
    const [copies] = await read((c) => [c.getAll() as IDBRequest<Copy[]>]);
    const running = new Set((await navigator.locks?.query())?.held?.map((l) => l.name));
    recovery.found = copies
      .filter((c) => !running.has(LOCK + c.session))
      .sort((a, b) => b.savedAt - a.savedAt)
      .map(({ key, name, savedAt }) => ({ key, name, savedAt }));
  } catch (err) {
    console.warn('Could not look for unsaved work', err);
  }
}

// ---------------------------------------------------------------------------
// After a crash
// ---------------------------------------------------------------------------

async function recoverOne(key: string): Promise<string | null> {
  const [copy] = await read((c) => [c.get(key) as IDBRequest<Copy | undefined>]);
  if (!copy) return null;
  const pictures = await read((_, p) => copy.pictures.map((k) => p.get(k) as IDBRequest<string>));
  const project = unpackProject<VibegraphProjectFile>({ head: copy.head, pictures });
  const id = addDocument(project, copy.name, { unsaved: true });
  // This window looks after the copy from here on
  await write((copies) => copies.put({ ...copy, session }));
  stored.set(id, {
    key,
    sig: documentSig(item(id)!),
    at: Date.now(),
    next: Math.max(-1, ...copy.pictures.map((k) => Number(k.split('/')[1]))) + 1,
    pictures: new Map(pictures.map((p, i) => [p, copy.pictures[i]])),
  });
  return id;
}

/** Opens the copies as unsaved documents. One that can't be read stays stored. */
export async function recoverAll(): Promise<void> {
  recovery.busy = true;
  let first: string | null = null;
  let failed = 0;
  for (const { key } of recovery.found) {
    try {
      const id = await recoverOne(key);
      first ??= id;
    } catch (err) {
      console.warn('Could not recover', err);
      failed++;
    }
  }
  recovery.found = [];
  recovery.busy = false;
  if (first) await openPhoto(first);
  if (failed) studio.showToast(`${failed} document${failed === 1 ? '' : 's'} could not be recovered`, 'error', 4000);
}

export async function discardAll(): Promise<void> {
  const keys = recovery.found.map((f) => f.key);
  recovery.found = [];
  for (const key of keys) await drop(key).catch((err) => console.warn('Could not delete an autosave', err));
}
