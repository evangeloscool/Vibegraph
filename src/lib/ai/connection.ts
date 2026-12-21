/** Which vision model to talk to, from the user's settings. */
import { studio } from '../studio.svelte';

const GEMINI_OPENAI = 'https://generativelanguage.googleapis.com/v1beta/openai';
const DEFAULT_MODEL = 'gemini-3.8-flash';

export function visionConnection() {
  const { mainEngine, geminiKey, geminiVisionModel, llmKey, llmModel, llmBaseUrl } = studio.settings;
  const gemini = mainEngine === 'gemini';
  return {
    gemini,
    key: (gemini ? geminiKey : llmKey).trim() || null,
    model: (gemini ? geminiVisionModel : llmModel).trim() || DEFAULT_MODEL,
    /** The OpenAI-compatible address the desktop backend streams from. */
    baseUrl: gemini ? GEMINI_OPENAI : llmBaseUrl || null,
  };
}

export const geminiUrl = (model: string, method = 'generateContent') =>
  `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${method}`;

/** The text of a Gemini answer. */
export function geminiText(data: unknown): string {
  const answer = data as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  return answer.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
}
