import { invoke } from '@tauri-apps/api/core';

type Handle = {
  name: string;
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void>; abort(): Promise<void> }>;
};
type Picker = (opts: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<Handle>;
const handles = new WeakMap<object, Handle>();
const ids = new WeakMap<object, string>();

/** Project destinations live only as long as their open tab. Exports always prompt. */
export async function saveFile(
  name: string,
  data: Blob | string,
  tab?: object,
  saveAs = false,
): Promise<string | null> {
  const suggestedName = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  const ext = suggestedName.split('.').pop()!;
  const blob = async () => (typeof data === 'string' ? (await fetch(data)).blob() : data);
  if ('__TAURI_INTERNALS__' in window) {
    if (tab && !ids.has(tab)) ids.set(tab, crypto.randomUUID());
    return invoke<string | null>('save_document', new Uint8Array(await (await blob()).arrayBuffer()), {
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-name': encodeURIComponent(suggestedName),
        'x-project': tab ? ids.get(tab)! : '',
        'x-save-as': saveAs ? '1' : '0',
      },
    });
  }
  const picker = (window as Window & { showSaveFilePicker?: Picker }).showSaveFilePicker;
  if (!picker) throw Error('Use the desktop app or a browser with a file picker');
  try {
    const handle =
      (!saveAs && tab && handles.get(tab)) ||
      (await picker.call(window, {
        suggestedName,
        types: [{ description: ext.toUpperCase(), accept: { 'application/octet-stream': ['.' + ext] } }],
      }));
    const output = await blob();
    const writer = await handle.createWritable();
    try {
      await writer.write(output);
      await writer.close();
    } catch (e) {
      await writer.abort().catch(() => {});
      throw e;
    }
    if (tab) handles.set(tab, handle);
    return handle.name;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return null;
    throw e;
  }
}
