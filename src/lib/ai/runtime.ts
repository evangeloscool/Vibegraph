/**
 * Environment basics: are we in the desktop app (Tauri), loading keys from .env, small string helpers.
 */
import { invoke } from '@tauri-apps/api/core';
import { studio } from '../studio.svelte';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function hydrateEnvironment() {
  if (!isTauriRuntime()) return;
  try {
    const cfg = await invoke<{
      hasGeminiKey: boolean;
      hasIdeogramKey: boolean;
      hasLlmKey: boolean;
      llmBaseUrl: string;
      llmModel: string;
    }>('get_env_config');
    studio.envHasGemini = cfg.hasGeminiKey;
    studio.envHasIdeogram = cfg.hasIdeogramKey;
    studio.envHasLlm = cfg.hasLlmKey;
    if (!studio.settings.llmBaseUrl && cfg.llmBaseUrl) {
      studio.settings.llmBaseUrl = cfg.llmBaseUrl;
    }
    if (!studio.settings.llmModel && cfg.llmModel) {
      studio.settings.llmModel = cfg.llmModel;
    }
  } catch {
    // non-fatal
  }
}

export function stripDataUrlPrefix(dataUrl: string): string {
  const idx = dataUrl.indexOf('base64,');
  return idx >= 0 ? dataUrl.slice(idx + 7) : dataUrl;
}

export function stripMarkdownFences(raw: string): string {
  return raw
    .replace(/^```(?:openui|openui-lang|json|txt)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}
