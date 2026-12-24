/** What the model answers each turn, read from its JSON. */
import { stripMarkdownFences } from '../runtime';
import { parseIdeas, type Idea } from '../ideas';
import { readPlan, type PlanItem } from './plan';

export interface AgentCall {
  action: string;
  args: Record<string, unknown>;
}

export interface AgentDecision {
  thought: string;
  /** The to-do list as the model now sees it, when it sent one. */
  plan: PlanItem[] | null;
  /** Run in this order, without asking again in between. Never empty. */
  calls: AgentCall[];
  /** If these edits work, the request is fulfilled. */
  done: boolean;
  /** What the AI makes of each message that came in while it worked, by its name (F1). */
  followUps: Record<string, 'correct' | 'add' | 'after'>;
  /** What the user is told. Sent with the answer that ends the request. */
  reply: string;
  /** What could come next. Sent with the answer that ends the request. */
  suggestions: Idea[];
}

const MAX_CALLS = 5;

/** Quotes bare keys and drops trailing commas. */
function repairJson(raw: string): string {
  return raw
    .replace(/([{,]\s*)([a-zA-Z_][a-zA-Z0-9_]*)("\s*:)/g, '$1"$2$3')
    .replace(/([{,]\s*)([a-zA-Z_][a-zA-Z0-9_]*)\s*:/g, '$1"$2":')
    .replace(/,\s*([}\]])/g, '$1');
}

export function parseObject(raw: string): Record<string, unknown> | null {
  const match = stripMarkdownFences(raw)
    .trim()
    .match(/\{[\s\S]*\}/);
  if (!match) return null;
  // Repairing can damage text that happens to look like a key, so only when it is needed
  for (const text of [match[0], repairJson(match[0])]) {
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      /* try the repaired text */
    }
  }
  return null;
}

function readCall(raw: unknown): AgentCall | null {
  if (!raw || typeof raw !== 'object') return null;
  const { action, args } = raw as { action?: unknown; args?: unknown };
  if (typeof action !== 'string' || !action.trim()) return null;
  return {
    action: action.trim(),
    args: args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {},
  };
}

function readFollowUps(raw: unknown): AgentDecision['followUps'] {
  const out: AgentDecision['followUps'] = {};
  for (const item of Array.isArray(raw) ? raw : []) {
    const { id, as } = (item ?? {}) as { id?: unknown; as?: unknown };
    if (typeof id === 'string' && (as === 'correct' || as === 'add' || as === 'after')) out[id.toUpperCase()] = as;
  }
  return out;
}

export function parseDecision(raw: string): AgentDecision | null {
  const parsed = parseObject(raw);
  if (!parsed) return null;
  // One action on its own is fine too: many models answer that way whatever they are told
  const list = Array.isArray(parsed.actions) && parsed.actions.length ? parsed.actions : [parsed];
  const read = list
    .map(readCall)
    .filter((c) => c !== null)
    .slice(0, MAX_CALLS);
  // "Done" or a reply with no action to go with it is an answer too
  const said = typeof parsed.reply === 'string' ? parsed.reply.trim() : '';
  if (!read.length && parsed.done === true) read.push({ action: 'finish', args: {} });
  else if (!read.length && said) read.push({ action: 'answer', args: { text: said } });
  if (!read.length) return null;
  // "Do this and finish" is the same as saying that this will be all: the result is still checked
  const calls = read.length > 1 ? read.filter((c) => c.action !== 'finish') : read;
  if (!calls.length) calls.push(read[0]);
  const andFinish = read.length > 1 && read.at(-1)!.action === 'finish';
  return {
    thought:
      typeof parsed.thought === 'string' && parsed.thought.trim()
        ? parsed.thought.trim().slice(0, 240)
        : `Running ${calls[0].action}…`,
    plan: readPlan(parsed.plan),
    calls,
    done: parsed.done === true || andFinish,
    followUps: readFollowUps(parsed.followUps),
    reply: said.slice(0, 300),
    suggestions: parseIdeas(parsed.suggestions),
  };
}
