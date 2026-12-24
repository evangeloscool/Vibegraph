/**
 * The conversation about each open photo: what was asked, what the AI answered, which ideas were clicked and what was
 * changed by hand in between. The sidebar shows it, and the AI reads the same thing, so "now the windows too" or
 * "a bit less" mean something.
 */
import { SvelteMap } from 'svelte/reactivity';
import { filmstrip } from '../batch/filmstrip.svelte';
import { HISTORY_LIMIT, studio } from '../studio.svelte';
import { aiCursor, followUp, type FollowUp } from './aiCursor.svelte';

export interface ChatLine {
  from: 'ai' | 'user';
  text: string;
}
/** Asked in words, clicked on an idea, or done by hand. */
type Kind = 'ask' | 'idea' | 'hand';
type State = 'working' | 'done' | 'failed' | 'stopped';

const KEEP = 40;
/** This many of the latest are told to the AI with what was done, older ones only with their outcome. */
const IN_FULL = 5;
const TOLD = 12;

let count = 0;

export class ChatEntry {
  readonly id = ++count;
  readonly kind: Kind;
  readonly said: string;
  /** Questions, answers and changes of direction while it ran. */
  lines = $state.raw<ChatLine[]>([]);
  reply = $state('');
  state = $state<State>('working');
  /** The history steps it made. */
  steps = $state.raw<string[]>([]);
  /** The controls that came with it, to open again. */
  panel = $state.raw<{ program: string; objectId: string | null } | null>(null);
  /** What was done, in the tools' own words. For the AI, never shown. */
  facts: string[] = [];
  readonly before = { selection: studio.selectedObjectId, toast: studio.toastMessage, panel: studio.openuiResponse };

  constructor(kind: Kind, said: string) {
    this.kind = kind;
    this.said = said;
  }

  answer(text: string, state?: State) {
    if (text.trim()) this.reply = text.trim();
    if (state) this.state = state;
  }
  heard(text: string) {
    this.lines = [...this.lines, { from: 'user', text }];
  }
  asked(text: string) {
    this.lines = [...this.lines, { from: 'ai', text }];
  }

  /** Its steps were taken back since. */
  get undone(): boolean {
    if (!this.steps.length) return false;
    const { history, activeHistoryIndex: now } = studio;
    const at = this.steps.map((id) => history.findIndex((s) => s.id === id));
    if (at.some((i) => i >= 0 && i <= now)) return false;
    // A full history drops its oldest steps, and those still count
    return at.some((i) => i > now) || history.length < HISTORY_LIMIT;
  }
}

const label = (text: string) => text.replace(/^AI\s*[:·]\s*/, '');
/** "Exposure" twice in a row is told once. */
const inARow = (list: string[]) => list.filter((v, i) => v !== list[i - 1]);

class Conversation {
  entries = $state.raw<ChatEntry[]>([]);
  open = $state.raw<ChatEntry | null>(null);
  /** Requests for later, each started when the one before is done. */
  waiting = $state.raw<FollowUp[]>([]);
  /** Stopped, or the AI could not be reached: they wait until the user goes on. */
  paused = $state(false);
  /** Selected by the AI, and still so afterwards: says nothing about what the user wants next. */
  aiSelection: string | null = null;
  /** History steps that belong to an entry already. */
  private known = new Set<string>();

  /** The steps nobody has claimed yet. The first one is the photo as it was opened. */
  private fresh() {
    return studio.history.slice(0, studio.activeHistoryIndex + 1).filter((s, i) => i > 0 && !this.known.has(s.id));
  }

  /** What the user changed by hand since the last request. */
  get byHand(): string[] {
    void this.entries;
    if (this.open) return [];
    // Settings an AI panel brought along are not by hand
    return inARow(
      this.fresh()
        .map((s) => s.label)
        .filter((l) => !/^AI\b/.test(l)),
    ).slice(-8);
  }

  private add(entry: ChatEntry) {
    this.entries = [...this.entries, entry].slice(-KEEP);
  }

  /** Everything so far belongs to the request that is running, or else was done by hand. */
  private claim() {
    const steps = this.fresh();
    const byHand = this.byHand;
    const ids = steps.map((s) => s.id);
    if (this.open) this.open.steps = [...this.open.steps, ...ids];
    else if (byHand.length) {
      const hand = new ChatEntry('hand', byHand.join(', '));
      hand.steps = ids;
      hand.state = 'done';
      this.add(hand);
    }
    for (const id of ids) this.known.add(id);
    return steps;
  }

  begin(kind: Kind, said: string): ChatEntry {
    this.claim();
    const entry = new ChatEntry(kind, said.slice(0, 600));
    this.add(entry);
    this.open = entry;
    return entry;
  }

  end(entry: ChatEntry, active: boolean) {
    if (this.open === entry && active) {
      const steps = this.claim();
      if (studio.selectedObjectId !== entry.before.selection) this.aiSelection = studio.selectedObjectId;
      const { toast, panel } = entry.before;
      const newPanel = studio.openuiResponse !== panel;
      if (newPanel) entry.panel = { program: studio.openuiResponse, objectId: studio.selectedObjectId };
      if (!entry.reply)
        entry.answer(
          studio.toastMessage && studio.toastMessage !== toast
            ? studio.toastMessage
            : steps.length
              ? `Done: ${inARow(steps.map((s) => label(s.label))).join(', ')}.`
              : newPanel
                ? 'Here are controls for that.'
                : '',
        );
    }
    if (entry.state === 'working') entry.state = 'done';
    if (this.open === entry) this.open = null;
  }

  /** What happened, for the AI. Without the request that is running. */
  text(hideIds: (text: string) => string = (t) => t, most = TOLD): string {
    const past = this.entries.filter((e) => e !== this.open).slice(-most);
    const out = past.map((e, i) => {
      const undone = e.undone ? ' [UNDONE since: not on the photo any more]' : '';
      if (e.kind === 'hand') return `- The user, by hand: ${e.said}${undone}`;
      const what = e.kind === 'idea' ? `The user clicked your idea "${e.said}"` : `"${e.said.slice(0, 300)}"`;
      const talk = e.lines.map((l) => `\n  ${l.from === 'ai' ? 'You asked' : 'The user said'}: "${l.text}"`).join('');
      const outcome = e.state === 'stopped' ? 'stopped by the user' : e.state === 'failed' ? 'not finished' : '';
      const facts = i >= past.length - IN_FULL ? e.facts.map((f) => `\n  ${f}`).join('') : '';
      return `- ${what} -> ${[outcome, e.reply.slice(0, 220)].filter(Boolean).join(': ') || 'done'}${undone}${talk}${facts}`;
    });
    if (this.byHand.length) out.push(`- The user, by hand, just now: ${this.byHand.join(', ')}`);
    return hideIds(out.join('\n'));
  }
}

/** Only read, never added to. */
const NONE = new Conversation();

class Chat {
  /** The sidebar shows the conversation right now, so an answer needs no message on top of it. */
  shown = $state(false);
  private all = new SvelteMap<string, Conversation>();

  /** The open photo's conversation, to read. One nothing was said in yet is not kept. */
  get here(): Conversation {
    return this.all.get(filmstrip.activeId ?? '') ?? NONE;
  }

  /** The same, to add to. */
  private get mine(): Conversation {
    if (this.here !== NONE) return this.here;
    if (this.all.size > 40) this.all.delete(this.all.keys().next().value!);
    const c = new Conversation();
    this.all.set(filmstrip.activeId ?? '', c);
    return c;
  }

  /** Runs one request or idea as an entry of the conversation. One inside another is part of it. */
  async during<T>(kind: Kind, said: string, work: (entry: ChatEntry) => Promise<T>): Promise<T> {
    const talk = this.mine;
    if (talk.open) return work(talk.open);
    const entry = talk.begin(kind, said);
    const { stops } = aiCursor;
    try {
      return await work(entry);
    } finally {
      if (aiCursor.stops !== stops) {
        if (entry.state === 'working') entry.answer(entry.reply || 'Stopped.', 'stopped');
        talk.paused = true;
      }
      talk.end(entry, this.here === talk);
    }
  }

  /** Tells the user how it went: in the conversation if they can see it, else as a message. */
  tell(entry: ChatEntry, text: string, state: State = 'done') {
    entry.answer(text, state);
    if (!this.shown && text)
      studio.showToast(text, state === 'done' ? 'success' : 'info', state === 'done' ? 6000 : 4800);
  }

  /** Puts a request at the end of the line. */
  later(text: string) {
    this.mine.waiting = [...this.mine.waiting, followUp(text)];
    this.goOn();
  }

  /** Takes one back, read or not. */
  drop(id: string) {
    aiCursor.run?.drop(id);
    const talk = this.here;
    if (talk.waiting.some((w) => w.id === id)) talk.waiting = talk.waiting.filter((w) => w.id !== id);
  }

  /** Starts the next one in line, or the one that was picked. */
  next(id?: string) {
    const talk = this.here;
    const one = id ? talk.waiting.find((w) => w.id === id) : talk.paused ? undefined : talk.waiting[0];
    if (!one || talk.open) return;
    this.drop(one.id);
    this.goOn();
    void studio.runDirectEdit?.(one.text);
  }

  /** The user is back at it: what waits may start again. */
  goOn() {
    if (this.here.paused) this.here.paused = false;
  }

  /** The photo was closed. */
  forget(id: string | null) {
    this.all.delete(id ?? '');
  }
}
export const chat = new Chat();
