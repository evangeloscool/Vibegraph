/** The question the agent gets each turn. */
import { isFull, type View } from '../maskFrame';
import { stepsText, type AgentStep } from './memory';
import { planText, type PlanItem } from './plan';

export function closeUpText(view: View, hasMask: boolean): string {
  return (
    'IMAGE 2 is the close-up of the original photo' +
    (hasMask
      ? ' with the actual selection (magenta, cyan outline). Check coverage and bleed only for the requested region. If it is correct, go on with the edit or finish.'
      : '.') +
    (isFull(view)
      ? ' It shows the whole photo.'
      : ` It shows only x ${view.x0.toFixed(3)} to ${view.x1.toFixed(3)} and y ${view.y0.toFixed(3)} to ${view.y1.toFixed(3)} of the photo. Positions read from its ruler need "frame":"view".`)
  );
}

export function turnText(t: {
  goal: string;
  turn: number;
  of: number;
  state: object;
  plan: PlanItem[];
  steps: AgentStep[];
  /** Earlier requests on this photo. */
  earlier: string;
  /** What IMAGE 2 is. */
  second: string;
  /** Written by the user since the last answer. */
  messages: { id: string; text: string }[];
  /** Requests that wait until this one is done. */
  waiting: string[];
  /** Ideas the user has seen already. */
  shown: string;
  hideIds: (text: string) => string;
}): string {
  return [
    t.earlier && `EARLIER REQUESTS AND EDITS ON THIS PHOTO, all finished (oldest first):\n${t.earlier}`,
    `USER GOAL: "${t.goal}"`,
    `TURN ${t.turn} of ${t.of}`,
    t.waiting.length
      ? `WAITING FOR LATER, the app starts them after this request (don't do them now): ${t.waiting.map((w) => `"${w}"`).join(', ')}`
      : '',
    t.messages.length
      ? `THE USER WROTE THIS WHILE YOU WORKED (oldest first). Say what each one is in "followUps", then go on:\n${t.messages.map((m) => `${m.id}: "${m.text}"`).join('\n')}`
      : '',
    t.plan.length
      ? `YOUR PLAN ([x] done, [>] doing, [ ] to do, [-] skipped):\n${planText(t.plan)}`
      : t.steps.length
        ? ''
        : 'You have no plan yet. If the request has more than one part, make one now.',
    `THE DOCUMENT: ${JSON.stringify(t.state)}`,
    t.second,
    t.steps.length
      ? `WHAT YOU DID SO FAR (positions in args are photo coordinates):\n${stepsText(t.steps, t.hideIds)}\nIMAGE 1 already shows all of this. Check it before you go on.`
      : 'Nothing was done for this request yet.',
    t.shown,
    'Answer with STRICT JSON only: {"thought":"...","plan":[...],"actions":[{"action":"...","args":{...}}],"done":false,"reply":"","suggestions":[],"followUps":[]}',
  ]
    .filter(Boolean)
    .join('\n\n');
}
