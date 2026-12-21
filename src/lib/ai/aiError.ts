/** Turns a failed AI request into one sentence a person can act on. */
export function aiErrorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const status = Number(/(?:HTTP |error \(|failed \(|\()(\d{3})\b/.exec(raw)?.[1] ?? 0);
  if (
    /API[ _]?key[ _](?:not valid|invalid|expired)|API_KEY_INVALID|invalid[ _]api[ _]key/i.test(raw) ||
    status === 401 ||
    status === 403
  )
    return 'The AI refused your API key. Check it in Preferences.';
  if (/^Missing |Enter (?:a|an) .*API key|Missing vision provider/i.test(raw))
    return 'No API key yet. Add one in Preferences.';
  if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(raw))
    return 'The AI usage limit is reached. Wait a minute, or check your plan.';
  if (status === 404) return 'This AI model was not found. Check the model name in Preferences.';
  if (status >= 500) return 'The AI service is busy. Try again in a moment.';
  if (/timed? ?out|timeout/i.test(raw)) return 'The AI took too long to answer. Try again.';
  if (
    /failed to fetch|network ?error|error sending request|request failed: error|load failed|Stream read error/i.test(
      raw,
    )
  )
    return 'Could not reach the AI. Check your internet connection.';
  // anything else: the message itself, without a raw JSON dump
  return (
    raw
      .replace(/\s*[{[][\s\S]*$/, '')
      .replace(/:$/, '')
      .slice(0, 200) || 'The AI request failed.'
  );
}

/** True when the request itself failed (key, limit, model, network), not just the answer. */
export const isRequestFailure = (error: unknown) =>
  /Check|API key|limit|busy|too long/.test(aiErrorText(error)) &&
  aiErrorText(error) !== (error instanceof Error ? error.message : String(error));
