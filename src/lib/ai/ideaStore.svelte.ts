/** The ideas on offer for the open photo. The sidebar shows them as cards, the chat bar as chips. */
import { ideaKey, type Idea } from './ideas';

class IdeaStore {
  list = $state.raw<Idea[]>([]);
  /** The selection they were made with. An idea about "the object" means this one. */
  objectId = $state<string | null>(null);
  /** The AI is looking for new ones. */
  looking = $state(false);
  /** Titles shown lately, so the AI brings something else. */
  private shown: string[] = [];

  set(list: Idea[], objectId: string | null) {
    this.list = list;
    this.objectId = objectId;
    const titles = list.map((i) => i.title);
    this.shown = [...this.shown.filter((t) => !titles.includes(t)), ...titles].slice(-15);
  }

  /** Another photo. */
  clear() {
    this.list = [];
    this.objectId = null;
    this.looking = false;
    this.shown = [];
  }

  without(used: Idea): Idea[] {
    return this.list.filter((i) => ideaKey(i) !== ideaKey(used));
  }

  shownText(): string {
    return this.shown.length
      ? `Ideas shown before (bring others unless one still fits best): ${this.shown.join('; ')}.`
      : '';
  }
}
export const ideaStore = new IdeaStore();
