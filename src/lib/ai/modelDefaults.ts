export interface Provider {
  id: string;
  name: string;
  /** OpenAI-compatible address. Gemini has its own API. */
  url?: string;
  /** Model that looks at the photo and builds the panels. */
  model?: string;
  /** Where a key is made. */
  keyPage?: string;
  /** Can make pictures too, with this model. Others leave the picture tools off. */
  imageModel?: string;
}

export const PROVIDERS: Provider[] = [
  { id: 'gemini', name: 'Google Gemini', keyPage: 'https://aistudio.google.com/apikey', imageModel: 'gemini' },
  {
    id: 'OpenAI',
    name: 'OpenAI',
    url: 'https://api.openai.com/v1',
    model: 'gpt-6-luna',
    keyPage: 'https://platform.openai.com/api-keys',
    imageModel: 'gpt-image-2.6-flare',
  },
  {
    id: 'OpenRouter',
    name: 'OpenRouter',
    url: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-6-luna',
    keyPage: 'https://openrouter.ai/settings/keys',
    imageModel: 'google/gemini-3.1-flash-image',
  },
  {
    id: 'Groq',
    name: 'Groq',
    url: 'https://api.groq.com/openai/v1',
    model: 'qwen/qwen3.8-27b',
    keyPage: 'https://console.groq.com/keys',
  },
  {
    id: 'Mistral AI',
    name: 'Mistral AI',
    url: 'https://api.mistral.ai/openai/v1',
    model: 'mistral-small-latest',
    keyPage: 'https://console.mistral.ai/api-keys',
  },
  { id: 'Nebius', name: 'Nebius', url: 'https://api.tokenfactory.nebius.com/v1', model: 'zai-org/GLM-5.3-Flash' },
];

export const GEMINI_IMAGE = 'gemini-3.1-flash-image';

// Only upgrade exact first-release presets. A user can still explicitly choose an old ID.
export function upgradeModelDefaults(s: Record<string, unknown>) {
  if (s.modelDefaultsVersion) return;
  const endpoint = (url: unknown) =>
    String(url ?? '')
      .trim()
      .replace(/\/+$/, '');
  const main = endpoint(s.llmBaseUrl);
  const preset = PROVIDERS.find((p) => p.url === main);
  if (
    (preset?.id === 'OpenAI' && s.llmModel === 'gpt-4o-mini') ||
    (preset?.id === 'OpenRouter' && s.llmModel === 'openai/gpt-4o-mini')
  )
    s.llmModel = preset.model;
  if (main === 'https://api.studio.nebius.com/v1' && s.llmModel === 'Qwen/Qwen2.5-VL-72B-Instruct') {
    const nebius = PROVIDERS.find((p) => p.id === 'Nebius')!;
    s.llmBaseUrl = nebius.url;
    s.llmModel = nebius.model;
  }
  if (s.geminiImageModel === 'gemini-2.5-flash-image') s.geminiImageModel = GEMINI_IMAGE;
  const router = PROVIDERS.find((p) => p.id === 'OpenRouter')!;
  if (endpoint(s.imageBaseUrl) === router.url && s.imageModel === 'google/gemini-2.5-flash-image')
    s.imageModel = router.imageModel;
  s.modelDefaultsVersion = 2;
}

export const isLuna = (model: string) => model === 'gpt-6-luna' || model === 'openai/gpt-6-luna';
