/** A question next to the AI cursor, drawn as an OpenUI `StepChoice`. */
import { aiCursor } from './aiCursor.svelte';

interface StepOption {
  id: string;
  label: string;
  tag?: string;
  detail?: string;
  recommended?: boolean;
}

interface ActiveStepPrompt {
  planId: string;
  stepTitle: string;
  stepIndex?: number;
  totalSteps?: number;
  description?: string;
  options: StepOption[];
  /** Asked in the chat: shown above the chat bar, and a typed answer counts too. */
  inChat?: boolean;
}

interface PendingResolver {
  resolve: (optionId: string | null) => void;
}

const resolvers = new Map<string, PendingResolver>();
let planCounter = 0;

class StepPlannerState {
  activePlanId = $state<string | null>(null);
  activePrompt = $state<ActiveStepPrompt | null>(null);
  activeProgram = $state<string>('');
  chosenByPlan = $state<Record<string, string>>({});
  cancelledByPlan = $state<Record<string, boolean>>({});

  choose(planId: string, optionId: string) {
    const entry = resolvers.get(planId);
    if (!entry) return;
    resolvers.delete(planId);
    this.chosenByPlan = { ...this.chosenByPlan, [planId]: optionId };
    if (this.activePlanId === planId) {
      this.activePlanId = null;
      this.activePrompt = null;
      this.activeProgram = '';
    }
    entry.resolve(optionId);
  }

  /** An answer in the user's own words, to a question of the chat. */
  type(text: string) {
    if (this.activePrompt?.inChat) this.choose(this.activePrompt.planId, text);
  }

  cancel(planId: string) {
    const entry = resolvers.get(planId);
    if (!entry) return;
    resolvers.delete(planId);
    this.cancelledByPlan = { ...this.cancelledByPlan, [planId]: true };
    if (this.activePlanId === planId) {
      this.activePlanId = null;
      this.activePrompt = null;
      this.activeProgram = '';
    }
    aiCursor.visible = false;
    aiCursor.label = '';
    aiCursor.clearTrail();
    entry.resolve(null);
  }

  cancelAll() {
    for (const [id, entry] of resolvers.entries()) {
      this.cancelledByPlan = { ...this.cancelledByPlan, [id]: true };
      entry.resolve(null);
    }
    resolvers.clear();
    this.activePlanId = null;
    this.activePrompt = null;
    this.activeProgram = '';
  }
}

export const stepPlanner = new StepPlannerState();

const esc = (s: string) => JSON.stringify(s);

const card = (p: ActiveStepPrompt) =>
  `root = StepChoice(${esc(p.stepTitle)}, ${p.stepIndex ?? 1}, ${p.totalSteps ?? 2}, ${esc(p.description ?? '')}, ${esc(p.planId)}, ${JSON.stringify(p.options)})`;

/** The agent's own question. Resolves with the answer, clicked or typed, or null when it is dismissed. */
export function askUser(question: string, options: string[]): Promise<string | null> {
  stepPlanner.cancelAll();
  const planId = `ask-${++planCounter}-${Date.now()}`;
  const labels = options.map((o) => o.trim().slice(0, 60));
  stepPlanner.activePlanId = planId;
  stepPlanner.activePrompt = {
    planId,
    stepTitle: question.slice(0, 200),
    options: labels.map((label) => ({ id: label, label })),
    inChat: true,
  };
  stepPlanner.activeProgram = card(stepPlanner.activePrompt);
  return new Promise((resolve) => resolvers.set(planId, { resolve }));
}

/** Asks, and resolves with the choice, or null when it is cancelled. */
export async function askUserStepViaOpenUI(opts: {
  consoleTitle: string;
  stepTitle: string;
  stepIndex?: number;
  totalSteps?: number;
  description?: string;
  options: StepOption[];
}): Promise<string | null> {
  stepPlanner.cancelAll();
  const planId = `plan-${++planCounter}-${Date.now()}`;

  const canvas = document.querySelector<HTMLElement>('[data-main-canvas]');
  if (canvas) {
    const r = canvas.getBoundingClientRect();
    const targetX = Math.round(r.left + r.width * 0.5);
    const targetY = Math.round(r.top + Math.min(r.height * 0.38, 220));
    if (
      !aiCursor.visible ||
      aiCursor.x < r.left ||
      aiCursor.x > r.right ||
      aiCursor.y < r.top ||
      aiCursor.y > r.bottom
    ) {
      await aiCursor.moveTo(targetX, targetY, 220);
    }
  } else {
    aiCursor.visible = true;
  }
  aiCursor.label = '';

  stepPlanner.activePlanId = planId;
  stepPlanner.activePrompt = {
    planId,
    stepTitle: opts.stepTitle,
    stepIndex: opts.stepIndex,
    totalSteps: opts.totalSteps,
    description: opts.description,
    options: opts.options,
  };
  stepPlanner.activeProgram = card(stepPlanner.activePrompt);

  return new Promise<string | null>((resolve) => {
    resolvers.set(planId, { resolve });
  });
}
