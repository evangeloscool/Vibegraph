/** The AI providers offered when adding a key. Any of them can run the app; none is the main one. */
import { studio } from '../studio.svelte';

import { PROVIDERS, type Provider } from './modelDefaults';
export { PROVIDERS, type Provider } from './modelDefaults';

/** Who gets the photos now, in words: "Google", "OpenAI", "your AI provider". */
export function currentProviderName(): string {
  const s = studio.settings;
  if (s.mainEngine === 'gemini') return 'Google';
  return PROVIDERS.find((p) => p.url === s.llmBaseUrl.trim().replace(/\/+$/, ''))?.name ?? 'your AI provider';
}

/** Asks the provider whether the key works. 'unknown' when there is no answer (offline). */
export async function checkKey(p: Provider, key: string): Promise<'ok' | 'refused' | 'unknown'> {
  try {
    const res = p.url
      ? await fetch(`${p.url}/models`, {
          headers: { Authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(8000),
        })
      : await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
          headers: { 'x-goog-api-key': key },
          signal: AbortSignal.timeout(8000),
        });
    return res.ok ? 'ok' : [400, 401, 403].includes(res.status) ? 'refused' : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Makes this provider and key the ones the app uses, for both the panels and, where it can, pictures. */
export function useProvider(p: Provider, key: string, pictures = true) {
  const s = { ...studio.settings };
  if (!p.url) {
    Object.assign(s, { mainEngine: 'gemini', geminiKey: key, imageEngine: pictures ? 'gemini' : 'off' });
    s.reuseGemini = true;
  } else {
    Object.assign(s, { mainEngine: 'compatible', llmKey: key, llmBaseUrl: p.url, llmModel: p.model });
    if (!pictures || !p.imageModel) s.imageEngine = 'off';
    else if (p.imageModel)
      Object.assign(s, { imageEngine: 'compatible', imageKey: key, imageBaseUrl: p.url, imageModel: p.imageModel });
  }
  studio.settings = s;
  studio.saveSettings();
}
