/** Does what an idea says, and leaves its controls and the other ideas in the sidebar. */
import { addLayerEffect, layerEffect, setLayerTone } from '../../layers/smartObjects';
import { layerScope } from '../../layers/layerScope.svelte';
import { suppressAiAutoApplyForNextRun } from '../../openui/aiApply';
import { toneConsole } from '../../openui/toneMeta';
import { buildToolConsole } from '../../openui/toolConsoles';
import { studio, type ToneControlKey } from '../../studio.svelte';
import { catalogueEntry } from '../../wiki/forAi';
import type { WikiEntry } from '../../wiki/types';
import { aiCursor } from '../aiCursor.svelte';
import { chat, type ChatEntry } from '../chat.svelte';
import { withIdeas, type Idea } from '../ideas';
import { ideaStore } from '../ideaStore.svelte';
import { streamProgram } from '../panels';
import { bringIdeas } from './moreIdeas';

/** Fewer than this left and new ones are looked for. */
const FEW = 2;

export async function runIdea(idea: Idea) {
  if (!studio.hasImage || studio.isRunningModel || studio.isSegmenting || aiCursor.run) return;
  if (idea.ask) return void (await studio.runDirectEdit?.(idea.ask));
  const entry = catalogueEntry(idea.use!);
  if (!entry) return;
  const target = idea.target ?? 'photo';

  // "The object" is the one the idea was made for. Without it, the agent finds the place itself.
  if (target !== 'photo' && (!studio.selectedObjectId || studio.selectedObjectId !== ideaStore.objectId)) {
    if (!studio.hasLlmConfigured) return studio.showToast('Click your subject on the photo first', 'info', 2600);
    const where = target === 'background' ? 'the background behind the main subject' : 'the main subject only';
    return void (await studio.runDirectEdit?.(
      `Apply the effect "${entry.name}" to ${where}, with ${JSON.stringify(idea.values ?? {})}.`,
    ));
  }

  await chat.during('idea', idea.title, (done) => apply(idea, entry, done));
}

async function apply(idea: Idea, entry: WikiEntry, done: ChatEntry) {
  const [kind, id] = entry.id.split(':');
  const target = idea.target ?? 'photo';
  const layer = target === 'photo' ? layerScope.layer : null;
  done.facts = [`${entry.id} ${JSON.stringify(idea.values ?? {})}${kind === 'tool' ? ` on the ${target}` : ''}`];
  const step = studio.historyRevision;
  let panel = '';
  const opened = kind === 'feature' || (kind === 'slider' && !idea.values);
  done.answer(opened ? `${entry.name} is open.` : `${entry.name} is on.`);
  if (kind === 'tool') {
    if (layer) addLayerEffect(layer.id, id, idea.values, `${entry.name} on ${layer.name}`);
    else studio.applyTool(id, idea.values, target, entry.name);
    const params = (layer ? layerEffect(studio.activeLayer, id)?.fx : studio.getFilter(id))?.params;
    panel = buildToolConsole(id, target, params as Record<string, number | string>, false);
  } else if (kind === 'slider' && idea.values) {
    const values = idea.values as Partial<Record<ToneControlKey, number>>;
    if (layer) setLayerTone(layer.id, values, idea.title);
    else {
      studio.adjustments = { ...studio.adjustments, ...values };
      studio.pushSnapshot(idea.title);
    }
    panel = toneConsole(idea.title, Object.keys(values) as ToneControlKey[]);
  } else {
    entry.use();
    // Tools and panels bring their own controls. Looks, curves and Auto Tone changed the photo.
    if (studio.historyRevision === step || kind === 'curve') return;
    panel = toneConsole(entry.name, ['exposure', 'contrast', 'highlights', 'shadows', 'warmth', 'vibrance']);
  }

  const rest = ideaStore.without(idea);
  ideaStore.set(rest, ideaStore.objectId);
  suppressAiAutoApplyForNextRun();
  await streamProgram(withIdeas(panel, rest), 0);
  if (rest.length < FEW) void bringIdeas(`The user applied "${idea.title}" (${entry.name}).`, rest);
}
