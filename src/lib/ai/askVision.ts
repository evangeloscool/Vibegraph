/** One question about one picture, answered as JSON text. */
import { compatibleVision } from './compatible';
import { geminiText, geminiUrl, visionConnection } from './connection';
import { isTauriRuntime, stripDataUrlPrefix } from './runtime';

interface VisionQuestion {
  system: string;
  user: string;
  imageDataUrl: string;
  /** Shape of the answer. Gemini only. */
  schema?: object;
  maxTokens?: number;
  /** Tell the desktop backend to send the picture in high detail. */
  isLocator?: boolean;
  isMaskReview?: boolean;
}

/** Null when there is no key or Gemini refuses the request. Throws when the network fails. */
export async function askVision(q: VisionQuestion): Promise<string | null> {
  const { gemini, key, model, baseUrl } = visionConnection();
  if (isTauriRuntime() || !gemini) {
    return compatibleVision({
      req: {
        systemPrompt: q.system,
        userPrompt: q.user,
        imageDataUrl: q.imageDataUrl,
        isLocator: q.isLocator,
        isMaskReview: q.isMaskReview,
        apiKey: key,
        baseUrl,
        model,
        streamId: Math.floor(Math.random() * 1_000_000) + 100_000,
      },
    });
  }
  if (!key) return null;
  const res = await fetch(geminiUrl(model), {
    method: 'POST',
    signal: q.isMaskReview ? AbortSignal.timeout(20000) : undefined,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: q.system }] },
      contents: [
        {
          parts: [
            { inlineData: { mimeType: 'image/jpeg', data: stripDataUrlPrefix(q.imageDataUrl) } },
            { text: q.user },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: q.maxTokens ?? 1024,
        responseMimeType: 'application/json',
        responseSchema: q.schema,
        thinkingConfig: { thinkingBudget: 0 },
      },
    }),
  });
  return res.ok ? geminiText(await res.json()) : null;
}
