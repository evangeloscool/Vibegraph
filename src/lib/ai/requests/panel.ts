/** Requests to select or recolour a car panel or door. */
import { reviewSelectedMask } from '../maskReview';
import { studio } from '../../studio.svelte';
import { aiCursor } from '../aiCursor.svelte';
import { runAutonomousStudioAgent } from '../studioAgent';
import { bringIdeas } from './moreIdeas';
import { chat, type ChatEntry } from '../chat.svelte';
import { executeStudioTool } from '../studioTools';
import { COLOR_KEYWORDS } from '../gradient';

// A known selection and tint sequence needs no vision planner unless redirected.
export function panelCommand(input: string) {
  const clean = input
    .toLowerCase()
    .replace(/[.!]+$/, '')
    .replace(/\s+/g, ' ')
    .replace(/^(?:please |can you |could you )+/, '')
    .trim();
  const match = clean.match(/^(make|turn|paint|repaint|tint|colou?r|recolou?r|change|mask|select|isolate) (.+)$/);
  if (!match) return null;
  const maskOnly = /^(mask|select|isolate)$/.test(match[1]);
  let target = match[2].replace(/^(?:the )?colou?r of /, '');
  let hex: string | undefined;
  if (!maskOnly) {
    const color = target.match(/ (?:to |into |in )?(#[a-f0-9]{6}|[a-z]+)$/);
    if (!color) return null;
    hex = color[1].startsWith('#')
      ? color[1]
      : Object.hasOwn(COLOR_KEYWORDS, color[1])
        ? COLOR_KEYWORDS[color[1]]
        : undefined;
    if (!hex) return null;
    target = target.slice(0, color.index).replace(/ colou?r$/, '');
  }
  target = target.replace(/^(?:only |just )?(?:the |this |my )?/, '').trim();
  if (
    !/\b(?:door|hood|fender|bonnet|panel)\b/.test(target) ||
    !/^[a-z' -]{3,72}$/.test(target) ||
    /\b(?:gradient|and|or|except|without|not|don't|logo|text|poster|sign|image|handle|glass|mirror|window|trim|background|dark|light|bright|deep|pale)\b/.test(
      target,
    )
  )
    return null;
  return { target, hex };
}

type PanelCommand = NonNullable<ReturnType<typeof panelCommand>>;
export const applyPanelCommand = (command: PanelCommand) =>
  chat.during(
    'ask',
    command.hex ? `Make the ${command.target} ${command.hex}` : `Select the ${command.target}`,
    (entry) => apply(command, entry),
  );

async function apply({ target, hex }: PanelCommand, entry: ChatEntry) {
  const selected = studio.selectedObject;
  const reuse = Boolean(
    hex &&
    selected?.panelSelection &&
    selected.maskDataUrl &&
    (selected.panelTarget ?? selected.label.toLowerCase()) === target,
  );
  const review = !reuse && studio.settings.reviewPanelMasks;
  const run = aiCursor.startRun(Number(!reuse) + Number(Boolean(hex)) + Number(review));
  run.phase = reuse ? 'Applying color' : 'Selecting ' + target;
  const source = studio.uploadedImageUrl;
  const stop = aiCursor.stopSeq;
  const signal = {
    get aborted() {
      return stop !== aiCursor.stopSeq || source !== studio.uploadedImageUrl;
    },
  };
  let message = '';
  async function redirected() {
    if (signal.aborted) return true;
    if (!run.pending) return false;
    const original = hex ? 'Tint ' + target + ' ' + hex : 'Select ' + target;
    const instruction =
      original +
      '. The target is already selected. Reuse this mask.' +
      (run.keepEdges ? ' Keep the current mask exactly as it is.' : '');
    const messages = run.take();
    aiCursor.endRun(run);
    aiCursor.finishSession();
    const handled = await runAutonomousStudioAgent(instruction, messages);
    if (!handled && !signal.aborted)
      studio.showToast('Could not apply the new direction. Current selection kept.', 'info');
    return true;
  }
  try {
    if (reuse) {
      studio.maskMethod = 'Reused active mask';
      studio.maskTimings = 'No new location request';
    } else {
      const selection = await executeStudioTool(
        'mask_object',
        { target },
        {
          signal,
          thought: 'Locating ' + target,
          panelTint: hex,
          deferPanelReview: true,
        },
      );
      if (signal.aborted) return;
      if (!selection.ok || !studio.selectedObject?.maskDataUrl) {
        studio.showToast(selection.summary, 'info', 4800);
        return;
      }
    }
    if (await redirected()) return;
    if (hex) {
      run.step = reuse ? 1 : 2;
      run.phase = 'Applying color';
      const edit = await executeStudioTool(
        'edit_selected_mask',
        { tintHex: hex, tintStrength: 96 },
        { signal, thought: 'Applying color' },
      );
      if (signal.aborted) return;
      if (!edit.ok) {
        studio.showToast(edit.summary, 'error', 3600);
        return;
      }
    }
    if (await redirected()) return;
    if (review && !run.keepEdges && studio.selectedObject?.panelSelection) {
      run.step = run.limit;
      run.phase = 'Checking mask edges';
      await reviewSelectedMask({
        signal: {
          get aborted() {
            return signal.aborted || !!run.pending || run.keepEdges;
          },
        },
      });
      if (await redirected()) return;
    }
    message = hex ? 'Color applied' : 'Selection ready';
    entry.answer(hex ? `The ${target} has its new colour.` : `The ${target} is selected.`);
    entry.facts = [
      `${reuse ? 'Reused the mask of' : 'mask_object'} target "${target}"`,
      ...(hex ? [`edit_selected_mask {"tintHex":"${hex}","tintStrength":96} on it`] : []),
    ];
  } catch (error) {
    if (!signal.aborted) {
      console.error('Panel edit failed', error);
      studio.showToast('Panel edit interrupted. Check the selection before continuing.', 'error', 4200);
    }
  } finally {
    const ownsRun = aiCursor.run === run;
    if (ownsRun) {
      if (signal.aborted) aiCursor.stop();
      else aiCursor.endRun(run);
    }
    if (ownsRun && !signal.aborted) {
      aiCursor.clearTrail();
      aiCursor.finishSession(message || 'Selection needs attention', 550);
      if (message && hex) void bringIdeas(`The user had "${target}" recoloured to ${hex}.`);
    }
  }
}
