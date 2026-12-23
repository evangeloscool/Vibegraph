/** Asks the AI for ideas alone and adds them to the panel that is open. For when no answer brought any along. */
import { describeToolsForPrompt } from '../../effects/filters';
import { studio } from '../../studio.svelte';
import { catalogueText } from '../../wiki/forAi';
import { parseObject } from '../agent/decision';
import { askVision } from '../askVision';
import { backupIdeas, IDEA_RULES, parseIdeas, type Idea } from '../ideas';
import { ideaStore } from '../ideaStore.svelte';
import { describeEditState, showIdeas, whatHappened } from '../panels';

const system =
  () => `You suggest what to do next in Vibegraph, a photo editor. Look at the photo and answer with STRICT JSON only: {"suggestions": [three to five ideas]}.
${IDEA_RULES}

EFFECTS (id [category] summary. Params):
${describeToolsForPrompt()}

CATALOGUE of everything else (id Name: what it is good for):
${catalogueText()}`;

/** Null when there is no AI, or it gave no usable answer. */
async function askForIdeas(what: string): Promise<Idea[] | null> {
  const image = studio.getCanvasDataUrl?.('image/jpeg', 0.85, 0.6);
  if (!studio.hasLlmConfigured || !image) return null;
  const selected = studio.selectedObject;
  const user = [
    what,
    selected ? `Selected: "${selected.label}".` : 'Nothing is selected.',
    describeEditState(),
    ideaStore.shownText(),
    whatHappened(),
  ];
  try {
    const answer = await askVision({ system: system(), user: user.join('\n'), imageDataUrl: image, maxTokens: 1500 });
    const ideas = parseIdeas(parseObject(answer ?? '')?.suggestions);
    return ideas.length ? ideas : null;
  } catch {
    return null;
  }
}

let latest = 0;
/** The controls are usable meanwhile. Ideas that come too late, for another panel or photo, are dropped. */
export async function bringIdeas(what: string, rest: Idea[] = []) {
  const mine = ++latest;
  const photo = studio.uploadedImageUrl;
  const panel = studio.openuiRunId;
  const selection = studio.selectedObjectId;
  ideaStore.looking = true;
  showIdeas(rest);
  const found = await askForIdeas(what);
  if (mine !== latest) return;
  ideaStore.looking = false;
  if (photo !== studio.uploadedImageUrl || panel !== studio.openuiRunId || selection !== studio.selectedObjectId)
    return;
  showIdeas(found ?? parseIdeas([...rest, ...backupIdeas(studio.histogram, studio.selectedObject)]));
}
