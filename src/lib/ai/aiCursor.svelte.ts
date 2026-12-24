/**
 * The AI's cursor. It drags the same sliders and presses the same buttons as the user, so every step
 * can be watched and stopped.
 */

import type { PlanItem } from './agent/plan';

interface AiCursorTask {
  run: (signal: { aborted: boolean }) => Promise<void>;
  /** Called when it is stopped before its turn came. */
  dropped?: () => void;
}

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

type StopSignal = { readonly aborted: boolean };

interface SliderMove {
  selector: string;
  label: string;
  min: number;
  max: number;
  from: number;
  to: number;
  unit?: string;
  step?: number;
  signal?: StopSignal;
  onStep: (value: number) => void;
  onDone?: () => void;
  useInput?: boolean;
  stillValid?: () => boolean;
}

export function availableControl(el: HTMLElement): boolean {
  return (
    !el.matches(':disabled') &&
    !el.closest('[inert], [hidden], [aria-disabled="true"]') &&
    el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility === 'visible'
  );
}

function locate(selector: string) {
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).find(availableControl);
}

function hit(el: HTMLElement, x: number, y: number) {
  const top = document.elementFromPoint(x, y);
  return top !== null && el.contains(top);
}

/** Something the user wrote while the AI was at work. */
export interface FollowUp {
  id: string;
  text: string;
}
let written = 0;
export const followUp = (text: string): FollowUp => ({ id: `F${++written}`, text: text.trim() });

class AgentRun {
  step = $state(1);
  phase = $state('Inspecting photo');
  /** Not read by the AI yet. Always a new array when it changes. */
  inbox = $state.raw<FollowUp[]>([]);
  keepEdges = $state(false);
  /** The agent's to-do list, shown while it works. */
  plan = $state.raw<PlanItem[]>([]);

  readonly limit: number;
  constructor(limit: number) {
    this.limit = limit;
  }

  /** What is waiting to be read, or '' for nothing. */
  get pending(): string {
    return this.inbox.map((m) => m.text).join('\n');
  }

  say(text: string) {
    if (!text.trim()) return;
    this.inbox = [...this.inbox, followUp(text)];
    if (/\b(?:preserve|keep|lock) (?:the |current |existing )*(?:mask|edges|selection)\b/i.test(text))
      this.keepEdges = true;
  }

  take(): FollowUp[] {
    const all = this.inbox;
    if (all.length) this.inbox = [];
    return all;
  }

  drop(id: string) {
    this.inbox = this.inbox.filter((m) => m.id !== id);
  }
}

/** The next animation frame, or soon after when the window is hidden and gets none. */
const nextFrame = () =>
  new Promise<number>((resolve) => {
    let timer: ReturnType<typeof setTimeout>;
    const id = requestAnimationFrame((now) => {
      clearTimeout(timer);
      resolve(now);
    });
    timer = setTimeout(() => {
      cancelAnimationFrame(id);
      resolve(performance.now());
    }, 120);
  });

class AiCursorController {
  run = $state.raw<AgentRun | null>(null);

  startRun(limit: number) {
    if (this.active || this.run) this.reset();
    const run = new AgentRun(limit);
    this.run = run;
    return run;
  }

  endRun(run: AgentRun) {
    if (this.run === run) this.run = null;
  }

  visible = $state(false);
  active = $state(false);
  dragging = $state(false);
  clicking = $state(false);
  /** Moving or clicking right now. Between actions, while the AI thinks, the pointer fades away. */
  acting = $state(false);
  private actTimer: ReturnType<typeof setTimeout> | null = null;

  private act(done = false) {
    if (this.actTimer) clearTimeout(this.actTimer);
    this.actTimer = null;
    if (!done) this.acting = true;
    else this.actTimer = setTimeout(() => (this.acting = false), 1100);
  }

  x = $state(0);
  y = $state(0);
  label = $state('');
  clickMarks = $state<Array<{ x: number; y: number; kind: 'pos' | 'neg' }>>([]);
  polyTrail = $state<Array<{ x: number; y: number }>>([]);

  addClickMark(x: number, y: number, kind: 'pos' | 'neg' = 'pos') {
    this.clickMarks = [...this.clickMarks, { x, y, kind }];
  }

  addPolyVertex(x: number, y: number) {
    this.polyTrail = [...this.polyTrail, { x, y }];
  }

  clearTrail() {
    this.clickMarks = [];
    this.polyTrail = [];
  }

  private queue: AiCursorTask[] = [];
  private running = $state(false);
  private currentSignal: { aborted: boolean } | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private abortSeq = 0;

  /** Goes up every time the user presses Esc or Stop. */
  get animating() {
    return this.running;
  }

  get stopSeq(): number {
    return this.abortSeq;
  }

  /** What the AI is doing, for the cursor's label and the prompt bar. */
  setThought(text: string) {
    this.cancelHide();
    this.ensureStartPosition();
    this.active = true;
    this.label = text;
  }

  /** The AI is done: hide the cursor after a moment. */
  finishSession(finalLabel?: string, hideDelay = 950) {
    if (finalLabel) {
      this.ensureStartPosition();
      this.label = finalLabel;
    }
    this.dragging = false;
    this.clicking = false;
    if (!this.running) {
      this.active = false;
      this.scheduleHide(hideDelay);
    }
  }

  private ensureStartPosition() {
    if (!this.visible) {
      this.x = Math.round(window.innerWidth * 0.5);
      this.y = Math.round(window.innerHeight - 90);
      this.visible = true;
    }
  }

  private cancelHide() {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private scheduleHide(delay = 900) {
    this.cancelHide();
    this.hideTimer = setTimeout(() => {
      if (!this.running) {
        this.visible = false;
        this.label = '';
      }
    }, delay);
  }

  /** Stops everything and gives control back. */
  /** How often somebody stopped it, as opposed to one piece of work making way for the next. */
  stops = 0;
  stop() {
    this.stops++;
    this.reset();
  }

  /** Ends whatever it is doing. */
  reset() {
    this.abortSeq += 1;
    if (this.run) this.endRun(this.run);
    for (const task of this.queue.splice(0)) task.dropped?.();
    if (this.currentSignal) this.currentSignal.aborted = true;
    this.running = false;
    this.active = false;
    this.dragging = false;
    this.clicking = false;
    this.label = '';
    this.visible = false;
    this.acting = false;
    this.clearTrail();
    this.cancelHide();
  }

  enqueue(run: AiCursorTask['run'], dropped?: () => void) {
    this.queue.push({ run, dropped });
    if (!this.running) void this.drain();
  }

  private async drain() {
    this.running = true;
    this.active = true;
    this.cancelHide();
    this.ensureStartPosition();

    while (this.queue.length > 0) {
      const task = this.queue.shift()!;
      const signal = { aborted: false };
      this.currentSignal = signal;
      try {
        await task.run(signal);
      } catch (error) {
        if (!signal.aborted) {
          console.warn('Cursor action interrupted', error);
          this.label = 'Action interrupted';
          this.queue.length = 0;
        }
      }
      if (signal.aborted) return;
    }

    this.currentSignal = null;
    this.running = false;
    this.active = false;
    this.dragging = false;
    this.clicking = false;
    this.scheduleHide(850);
  }

  /** Moves the cursor to a point on screen. */
  moveTo(tx: number, ty: number, durationMs = 280, signal?: { aborted: boolean }): Promise<void> {
    if (signal?.aborted) return Promise.resolve();
    this.ensureStartPosition();
    this.act();
    // a minimised window gets no animation frames: don't wait for them
    if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.x = tx;
      this.y = ty;
      this.act(true);
      return Promise.resolve();
    }
    const sx = this.x;
    const sy = this.y;
    const dist = Math.hypot(tx - sx, ty - sy);
    // quick enough to follow, never something to wait for
    const ms = Math.max(16, Math.round(Math.min(durationMs, dist * 0.55 + 110) * 0.55));

    return new Promise((resolve) => {
      const start = performance.now();
      const step = (now: number) => {
        if (signal?.aborted) {
          this.act(true);
          resolve();
          return;
        }
        const t = Math.min(1, (now - start) / ms);
        const e = easeOutCubic(t);
        this.x = sx + (tx - sx) * e;
        this.y = sy + (ty - sy) * e;
        if (t < 1) void nextFrame().then(step);
        else {
          this.act(true);
          resolve();
        }
      };
      void nextFrame().then(step);
    });
  }

  async pulseClick(signal?: { aborted: boolean }) {
    if (signal?.aborted) return;
    this.clicking = true;
    this.act();
    this.act(true);
    await this.wait(70, signal);
    if (!signal?.aborted) this.clicking = false;
  }

  async wait(ms: number, signal?: StopSignal) {
    const end = performance.now() + ms;
    while (!signal?.aborted && performance.now() < end) {
      await new Promise<void>((resolve) => setTimeout(resolve, Math.min(50, end - performance.now())));
    }
  }

  // OpenUI can stream a control after the tool starts, or replace its node mid-glide.
  private async target(selector: string, signal?: StopSignal) {
    const end = performance.now() + 300;
    while (!signal?.aborted) {
      const el = locate(selector);
      if (el) {
        if (!el.matches('[data-main-canvas]')) {
          el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        }
        return el;
      }
      if (performance.now() >= end) break;
      await this.wait(30, signal);
    }
    return undefined;
  }

  animateSlider(opts: SliderMove) {
    if (opts.from === opts.to) {
      opts.onDone?.();
      return;
    }
    this.enqueue(async (signal) => {
      await this.dragElementSlider({ ...opts, signal });
      if (!signal.aborted && opts.stillValid?.() !== false) opts.onDone?.();
    });
  }

  async clickElement(
    selector: string,
    label: string,
    durationMs = 260,
    signal?: StopSignal,
    dispatchDomClick = false,
  ): Promise<boolean> {
    if (signal?.aborted) return false;
    this.setThought(label);
    const el = await this.target(selector, signal);
    if (!el || signal?.aborted) return false;
    const rect = el.getBoundingClientRect();
    await this.moveTo(rect.left + rect.width / 2, rect.top + rect.height / 2, durationMs, signal);
    if (signal?.aborted) return false;
    const live = locate(selector);
    if (!live) return false;
    const r = live.getBoundingClientRect();
    const x = r.left + r.width / 2,
      y = r.top + r.height / 2;
    if (!hit(live, x, y)) return false;
    this.x = x;
    this.y = y;
    if (dispatchDomClick) live.click();
    await this.pulseClick(signal);
    return !signal?.aborted;
  }

  async dragElementSlider(opts: SliderMove): Promise<void> {
    const { selector, min, max, signal } = opts;
    const cancelled = () => signal?.aborted || opts.stillValid?.() === false;
    if (cancelled() || ![min, max, opts.from, opts.to].every(Number.isFinite) || max <= min) return;
    const step = opts.step ?? 1;
    const clamp = (v: number) => Math.max(min, Math.min(max, min + step * Math.round((v - min) / step)));
    const from = clamp(opts.from),
      to = clamp(opts.to);
    const describe = (v: number) => opts.label + ' ' + (v > 0 && min < 0 ? '+' : '') + v + (opts.unit ?? '');
    if (from === to) {
      opts.onStep(to);
      return;
    }
    this.setThought(describe(to));
    const fallback = () => {
      if (cancelled()) return;
      this.label = 'Applying ' + describe(to);
      opts.onStep(to);
    };
    const position = (el: HTMLElement | undefined, value: number) => {
      if (!(el instanceof HTMLInputElement) || el.type !== 'range') return;
      const lo = Number(el.min || 0),
        hi = Number(el.max || 100);
      if (!(hi > lo) || Math.min(from, to) < lo || Math.max(from, to) > hi) return;
      const r = el.getBoundingClientRect();
      const inset = Math.min(6, r.width / 2);
      const x = r.left + inset + ((value - lo) / (hi - lo)) * (r.width - inset * 2);
      const y = r.top + r.height / 2;
      if (hit(el, x, y)) return { el, x, y };
    };
    const start = position(await this.target(selector, signal), from);
    if (!start) return fallback();
    if (cancelled()) return;
    await this.moveTo(start.x, start.y, 240, signal);
    if (cancelled()) return;
    const duration = document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150;
    this.dragging = true;
    this.act();
    try {
      const t0 = performance.now();
      while (!cancelled()) {
        const now = await nextFrame();
        if (cancelled()) break;
        const t = duration ? Math.min(1, Math.max(0, now - t0) / duration) : 1;
        const value = clamp(from + (to - from) * easeInOutCubic(t));
        const point = position(locate(selector), value);
        if (!point) return fallback();
        this.x = point.x;
        this.y = point.y;
        this.label = describe(value);
        if (opts.useInput) {
          point.el.value = String(value);
          point.el.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
          opts.onStep(value);
        }
        if (t >= 1) break;
      }
    } finally {
      this.act(true);
      if (!signal?.aborted) this.dragging = false;
    }
  }

  /** Moves the cursor over the photo, clicks, and runs the action. */
  /** Resolves when it was done, or stopped. */
  performCanvasAction(label: string, action: () => void, normPoint?: [number, number]): Promise<void> {
    return new Promise((resolve) => {
      this.enqueue(async (signal) => {
        try {
          await this.performNow(label, action, normPoint, signal);
        } finally {
          resolve();
        }
      }, resolve);
    });
  }
  private async performNow(
    label: string,
    action: () => void,
    normPoint: [number, number] | undefined,
    signal: { aborted: boolean },
  ) {
    this.label = label;
    const canvas = document.querySelector<HTMLElement>('[data-main-canvas]');
    if (canvas && normPoint) {
      const r = canvas.getBoundingClientRect();
      const [u, v] = normPoint;
      await this.moveTo(r.left + r.width * u, r.top + r.height * v, 280, signal);
    }
    if (signal.aborted) return;
    if (canvas && normPoint && hit(canvas, this.x, this.y)) await this.pulseClick(signal);
    if (!signal.aborted) action();
    await this.wait(120, signal);
  }
}

export const aiCursor = new AiCursorController();
