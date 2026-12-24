/** The agent's to-do list for one request. The user sees it too. */
export type PlanStatus = 'todo' | 'doing' | 'done' | 'skipped';

export interface PlanItem {
  text: string;
  status: PlanStatus;
}

const MAX_ITEMS = 8;
const STATUS: Record<string, PlanStatus> = {
  todo: 'todo',
  pending: 'todo',
  doing: 'doing',
  in_progress: 'doing',
  done: 'done',
  completed: 'done',
  skipped: 'skipped',
  cancelled: 'skipped',
};

/** Null when the answer holds no usable plan: the one before stays then. */
export function readPlan(raw: unknown): PlanItem[] | null {
  if (!Array.isArray(raw)) return null;
  const items: PlanItem[] = [];
  for (const entry of raw.slice(0, MAX_ITEMS)) {
    const o = (typeof entry === 'string' ? { text: entry } : (entry ?? {})) as Record<string, unknown>;
    const text = String(o.text ?? o.step ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 90);
    if (text) items.push({ text, status: STATUS[String(o.status ?? 'todo').toLowerCase()] ?? 'todo' });
  }
  return items.length ? items : null;
}

export const openItems = (plan: PlanItem[]) => plan.filter((p) => p.status === 'todo' || p.status === 'doing');

/** The item being worked on. */
export const currentItem = (plan: PlanItem[]) =>
  plan.find((p) => p.status === 'doing') ?? plan.find((p) => p.status === 'todo') ?? null;

const MARK: Record<PlanStatus, string> = { todo: '[ ]', doing: '[>]', done: '[x]', skipped: '[-]' };
export const planText = (plan: PlanItem[]) => plan.map((p) => `${MARK[p.status]} ${p.text}`).join('\n');

/**
 * Pictures cost the user money. Each item of the plan may ask the image model once, and the first plan sets how
 * many there can be, so rewording a request never buys another try. Without a plan there is one.
 */
export class PictureBudget {
  private used = new Set<string>();
  private limit = 1;

  planned(plan: PlanItem[]) {
    if (!this.used.size) this.limit = Math.max(1, Math.min(3, plan.length));
  }
  allows(plan: PlanItem[]) {
    return this.used.size < this.limit && !this.used.has(currentItem(plan)?.text ?? '');
  }
  spend(plan: PlanItem[]) {
    this.used.add(currentItem(plan)?.text ?? '');
  }
  get spent() {
    return this.used.size > 0;
  }
  reset() {
    this.used.clear();
    this.limit = 1;
  }
}
