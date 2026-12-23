/** Closing the whole window: asks first when documents have unsaved changes (dialogs/UnsavedDialog.svelte). */
import { isTauriRuntime } from '../ai/runtime';
import { filmstrip, openPhoto, settled, unsavedDocuments } from '../batch/filmstrip.svelte';
import { endAutosave } from './autosave.svelte';
import { saveProjectToDisk } from './projectFile';

export const closing = $state({ asking: false, saving: false });

const atMost = (ms: number, work: Promise<unknown>) =>
  Promise.race([work.catch(() => {}), new Promise((r) => setTimeout(r, ms))]);

export async function guardClosing(): Promise<void> {
  if (!isTauriRuntime()) {
    // A web page can only show the browser's own question
    window.addEventListener('beforeunload', (e) => {
      if (unsavedDocuments().length) e.preventDefault();
    });
    return;
  }
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  // Also Alt+F4 and the taskbar. The window closes by itself unless this prevents it.
  await getCurrentWindow().onCloseRequested(async (e) => {
    if (closing.saving) return e.preventDefault();
    // While a photo is opening, nobody can tell yet what is unsaved in it
    await atMost(10_000, settled());
    if (unsavedDocuments().length) {
      e.preventDefault();
      closing.asking = true;
    } else await atMost(5_000, endAutosave());
  });
}

/** Closes without asking again; unsaved changes are gone. */
export async function closeNow(): Promise<void> {
  closing.asking = false;
  await atMost(5_000, endAutosave());
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().destroy();
}

/** Saves every unsaved document, then closes. Stops, with the window open, when one isn't saved. */
export async function saveAllAndClose(): Promise<void> {
  if (closing.saving) return;
  closing.saving = true;
  try {
    for (const { id } of unsavedDocuments()) {
      await openPhoto(id);
      if (filmstrip.activeId !== id || !(await saveProjectToDisk())) return;
    }
    if (!unsavedDocuments().length) await closeNow();
  } finally {
    closing.saving = false;
    closing.asking = false;
  }
}
