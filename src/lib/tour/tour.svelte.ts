/**
 * The guided tour. Each step lights up one real part of the app; doing what it says moves on by
 * itself. The card is an OpenUI program like every other panel (openui/TourStep.svelte).
 */
import { studio } from '../studio.svelte';
import { openSample } from '../wiki/samples';

interface Step {
  /** What to light up. */
  target: string;
  title: string;
  text: () => string;
  next?: string;
  /** An extra OpenUI component in the card. */
  extra?: string;
  /** Leave the step out when it has nothing to show. */
  when?: () => boolean;
  /** A value that changes when the user did it themselves. */
  watch?: () => unknown;
  /** Runs when Next is pressed without doing it. */
  skip?: () => void | Promise<void>;
}

const STEPS: Step[] = [
  {
    target: '[data-tour=photos]',
    title: 'Open a photo',
    text: () => 'Click one of these, or drop your own anywhere in the window.',
    next: 'Pick one for me',
    when: () => !studio.hasImage,
    watch: () => studio.hasImage,
    skip: () => openSample('building'),
  },
  {
    target: '[data-tour=prompt]',
    title: 'Turn on the AI',
    text: () =>
      'With a key, each photo gets controls made for it, and you can edit by asking. Everything else works without one.',
    next: 'Skip',
    extra: 'ApiKeySetup("Your AI key")',
    when: () => !studio.hasLlmConfigured,
    watch: () => studio.hasLlmConfigured,
  },
  {
    target: '[data-tour=panel]',
    title: 'Controls for this photo',
    text: () =>
      studio.hasLlmConfigured
        ? 'The AI looked at your photo and made this panel for it. Drag a slider.'
        : 'Drag a slider. With an AI key, this panel is made to fit each photo.',
    watch: () => JSON.stringify(studio.adjustments),
  },
  {
    target: 'photo',
    title: 'Click something in the photo',
    text: () =>
      'It gets selected, and your edits then change only that. The first click downloads a small model, so give it a moment.',
    watch: () => studio.selectedObjectId,
  },
  {
    target: '[data-tour=prompt]',
    title: 'Or just ask',
    text: () =>
      `Type an edit in any language. You can stop it or change direction while it works.${studio.hasLlmConfigured ? '' : ' This one needs an AI key.'}`,
  },
  {
    target: '[data-tour=quick]',
    title: 'Quick tools',
    text: () => 'Shortcuts that are always here: one-click tools, looks to mix, and a check of your photo.',
  },
  {
    target: '[aria-label=Layers]',
    title: 'Nothing is permanent',
    text: () => 'New pieces land here as layers you can hide, move or delete. Ctrl+Z undoes any step.',
  },
  {
    target: '[data-tour=file]',
    title: 'Save your work',
    text: () => 'Export to PNG, JPEG or PSD from the File menu. That was the tour!',
    next: 'Done',
  },
];

class Tour {
  active = $state(false);
  private steps = $state.raw<Step[]>([]);
  private index = $state(0);
  private busy = false;

  get step(): Step | undefined {
    return this.active ? this.steps[this.index] : undefined;
  }

  get program(): string {
    const s = this.step;
    if (!s) return '';
    const args = [this.index + 1, this.steps.length, s.title, s.text(), s.next ?? 'Next']
      .map((v) => JSON.stringify(v))
      .join(', ');
    return s.extra ? `root = TourStep(${args}, [extra])\nextra = ${s.extra}` : `root = TourStep(${args})`;
  }

  start() {
    studio.wikiOpen = false;
    studio.openSidePanel?.('edit');
    studio.activeTool = 'select';
    this.steps = STEPS.filter((s) => s.when?.() ?? true);
    this.index = 0;
    this.active = true;
  }

  end() {
    this.active = false;
  }

  /** Next was pressed: does the step for the user if it can't be left undone. */
  async next() {
    if (this.busy) return;
    const skip = this.step?.skip;
    if (!skip) return this.advance();
    this.busy = true;
    try {
      await skip(); // the watcher sees the change and moves on
    } catch {
      studio.showToast('Could not open the sample photo', 'error');
    } finally {
      this.busy = false;
    }
  }

  advance() {
    if (this.index + 1 >= this.steps.length) this.end();
    else this.index += 1;
  }
}

export const tour = new Tour();
