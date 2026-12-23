/** Asks the user's vision model for the agent's next step. */
import { invoke } from '@tauri-apps/api/core';
import { studio } from '../../studio.svelte';
import { aiErrorText } from '../aiError';
import { geminiText, geminiUrl, visionConnection } from '../connection';
import { isLuna } from '../modelDefaults';
import { isTauriRuntime, stripDataUrlPrefix } from '../runtime';
import { parseDecision, type AgentDecision } from './decision';
import { agentSystemPrompt } from './prompt';

/** Why the last request got no answer, in plain words. */
let requestError = '';
let late = false;
/** The last request took too long, so a quicker one may still work. */
export const agentWasLate = () => late;
export const agentRequestError = () => requestError;
export const clearRequestError = () => void (requestError = '');
const refused = async (res: Response) => {
  requestError = aiErrorText(new Error(`HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`));
  return null;
};

export interface AgentQuestion {
  text: string;
  canvas: string;
  /** IMAGE 2. */
  second: string | null;
  /** Judging a close-up or a failed step needs thought. Picking the first tool doesn't. */
  careful: boolean;
}

/** One turn: the question, the pictures, and the model's decision. Null when there was no usable answer. */
export async function askAgent({ text, canvas, second, careful }: AgentQuestion): Promise<AgentDecision | null> {
  requestError = '';
  late = false;
  const { gemini, key, model, baseUrl } = visionConnection();

  try {
    if (isTauriRuntime()) {
      const finalText = await invoke<string>('stream_openui_panel', {
        req: {
          systemPrompt: agentSystemPrompt(),
          effort: careful ? 'medium' : 'low',
          userPrompt: text,
          imageDataUrl: canvas,
          imageDetail: 'high',
          auditImageDataUrl: second,
          apiKey: key,
          baseUrl,
          model,
          streamId: Math.floor(Math.random() * 1_000_000) + 500_000,
        },
      });
      return parseDecision(finalText);
    }

    if (gemini && key) {
      const parts: Array<{ inlineData?: { mimeType: string; data: string }; text?: string }> = [
        { inlineData: { mimeType: 'image/jpeg', data: stripDataUrlPrefix(canvas) } },
      ];
      if (second) {
        parts.push({ inlineData: { mimeType: 'image/jpeg', data: stripDataUrlPrefix(second) } });
      }
      parts.push({ text });

      const res = await fetch(geminiUrl(model), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: agentSystemPrompt() }] },
          contents: [{ parts }],
          generationConfig: {
            temperature: 0.15,
            maxOutputTokens: 6144,
            responseMimeType: 'application/json',
            thinkingConfig: { thinkingBudget: careful ? 1536 : 512 },
          },
        }),
      });
      if (!res.ok) return refused(res);
      return parseDecision(geminiText(await res.json()));
    }

    if (key) {
      const endpoint = `${studio.settings.llmBaseUrl.replace(/\/$/, '')}/chat/completions`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          ...(isLuna(model)
            ? { reasoning_effort: 'none', max_completion_tokens: 4096 }
            : { temperature: 0.15, max_tokens: 4096 }),
          messages: [
            { role: 'system', content: agentSystemPrompt() },
            {
              role: 'user',
              content: [
                { type: 'text', text },
                { type: 'image_url', image_url: { url: canvas } },
                ...(second ? [{ type: 'image_url', image_url: { url: second } }] : []),
              ],
            },
          ],
        }),
      });
      if (!res.ok) return refused(res);
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return parseDecision(data.choices?.[0]?.message?.content ?? '');
    }

    return null;
  } catch (error) {
    requestError = aiErrorText(error);
    late = /timed out/i.test(String(error));
    return null;
  }
}
