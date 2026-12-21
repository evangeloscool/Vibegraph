/** AI keys: checking one, and remembering them on this PC when the user wants that. */
import { invoke } from '@tauri-apps/api/core';
import { studio } from '../studio.svelte';
import { isTauriRuntime } from './runtime';

const KEYS = ['geminiKey', 'imageKey', 'ideogramKey', 'llmKey'] as const;

export const canRememberKeys = () => isTauriRuntime() && /win/i.test(navigator.platform);

/** Fills in the keys remembered earlier. Anything typed this session wins. */
export async function restoreKeys() {
  if (!canRememberKeys()) return;
  studio.keepKeys = () => {
    const kept = Object.fromEntries(KEYS.map((k) => [k, studio.settings[k].trim()]).filter(([, v]) => v));
    const keep = studio.settings.rememberKeys && Object.keys(kept).length > 0;
    void invoke('save_keys', { keys: keep ? JSON.stringify(kept) : null }).catch(() =>
      studio.showToast('Could not remember the key on this PC. It works until you close the app.', 'error', 4000),
    );
  };
  if (!studio.settings.rememberKeys) return;
  try {
    const saved = JSON.parse((await invoke<string | null>('load_keys')) ?? '{}');
    if (!studio.settings.rememberKeys) return;
    for (const k of KEYS) if (!studio.settings[k] && typeof saved[k] === 'string') studio.settings[k] = saved[k];
  } catch {
    // nothing usable saved
  }
}

/** Opens the page where a key for this provider is made, in the user's own browser. */
export function openKeyPage(url: string) {
  if (isTauriRuntime())
    void invoke('open_link', { url }).catch(() => studio.showToast(`Open ${url} in your browser`, 'info', 6000));
  else window.open(url, '_blank', 'noopener');
}
