/** What the agent remembers of the request it works on: every step. Earlier ones are in chat.svelte.ts. */
import { NO_EDIT } from './loopTools';

export interface AgentStep {
  step: number;
  thought: string;
  action: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  /** Not run again: it was the same call as the one before. */
  repeat?: boolean;
}

/** Recent steps are told in full, older ones only by their outcome. */
const IN_FULL = 8;

export function stepsText(steps: AgentStep[], hideIds: (text: string) => string = (t) => t): string {
  let lastThought = '';
  return steps
    .map((s, i) => {
      const recent = i >= steps.length - IN_FULL;
      const args = JSON.stringify(s.args);
      const why = recent && s.thought !== lastThought ? ` You thought: "${s.thought}"` : '';
      lastThought = s.thought;
      return hideIds(
        `- Turn ${s.step}: ${s.action} (${s.ok ? 'OK' : 'FAILED'})${why}` +
          (recent && args !== '{}' ? ` args ${args.slice(0, 500)}` : '') +
          ` -> ${recent ? s.summary : s.summary.slice(0, 140)}`,
      );
    })
    .join('\n');
}

/** What a finished request did, for the conversation (chat.svelte.ts) and so for the requests after it. */
export const factsOf = (steps: AgentStep[]): string[] =>
  steps
    .filter((s) => s.ok && !s.repeat && !NO_EDIT.has(s.action))
    .map((s) => {
      const args = JSON.stringify(s.args);
      return `${s.action}${args === '{}' ? '' : ` ${args.slice(0, 220)}`}: ${s.summary.slice(0, 160)}`;
    })
    .slice(-6);
