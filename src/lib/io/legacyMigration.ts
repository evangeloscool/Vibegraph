/**
 * One-off move of settings saved under the old "Vibergraph" name to the Vibegraph names.
 * Imported first in main.ts so it runs before any module reads localStorage. Old keys are removed once copied.
 */
const OLD_TO_NEW: Record<string, string> = {
  vibergraph_settings_v1: 'vibegraph_settings_v1',
  'vibergraph.actions': 'vibegraph.actions',
  'vibergraph.luts': 'vibegraph.luts',
  'vibergraph.proofProfiles': 'vibegraph.proofProfiles',
  'vibergraph.exportProfile': 'vibegraph.exportProfile',
  'vibergraph.exportPngBits': 'vibegraph.exportPngBits',
  'vibergraph.softProof': 'vibegraph.softProof',
  'vibergraph.presets': 'vibegraph.presets',
  'vibergraph.penPressure': 'vibegraph.penPressure',
  'vibergraph.gpu': 'vibegraph.gpu',
  'vibergraph.rulers': 'vibegraph.rulers',
  'vibergraph.snap': 'vibegraph.snap',
  'vibergraph.copiedLayerStyle': 'vibegraph.copiedLayerStyle',
};

try {
  for (const [from, to] of Object.entries(OLD_TO_NEW)) {
    const v = localStorage.getItem(from);
    if (v === null) continue;
    if (localStorage.getItem(to) === null) localStorage.setItem(to, v);
    localStorage.removeItem(from);
  }
} catch {
  /* storage unavailable: nothing to move */
}

/** Copies "My patterns" from the old IndexedDB ('vibergraph-patterns') into the new one, then deletes the old one. */
export async function migrateOldPatternTiles(openNew: () => Promise<IDBDatabase>): Promise<void> {
  try {
    const list = (await indexedDB.databases?.()) ?? [];
    if (!list.some((d) => d.name === 'vibergraph-patterns')) return;
    const oldDb = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('vibergraph-patterns');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    let rows: unknown[] = [];
    if (oldDb.objectStoreNames.contains('tiles')) {
      rows = await new Promise<unknown[]>((res, rej) => {
        const r = oldDb.transaction('tiles', 'readonly').objectStore('tiles').getAll();
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    }
    oldDb.close();
    const nu = await openNew();
    await new Promise<void>((res, rej) => {
      const t = nu.transaction('tiles', 'readwrite');
      for (const row of rows) t.objectStore('tiles').put(row);
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    });
    nu.close();
    indexedDB.deleteDatabase('vibergraph-patterns');
  } catch {
    /* leave the old data where it is */
  }
}
