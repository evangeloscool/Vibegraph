/**
 * Typed requests ("make it moodier", "turn the jeans red"): decides what handles each one.
 * The handlers are in requests/, one file for each kind of request.
 */
import { requestsWholePhoto } from './editScope';
import { reviewSelectedMask } from './maskReview';
import { studio } from '../studio.svelte';
import { matchToolIntent } from '../openui/toolConsoles';
import { aiCursor } from './aiCursor.svelte';
import { chat, type ChatEntry } from './chat.svelte';
import { hasInstruction } from './intent';
import { surfaceProgram, generateOpenUIConsole, streamProgram } from './panels';
import { agentRequestError, runAutonomousStudioAgent } from './studioAgent';
import { executeStudioTool } from './studioTools';
import { gradientStops } from './gradient';
import { handleAppCommand } from './requests/appCommands';
import { placesOwnPicture } from './requests/shortcuts';
import { panelCommand, applyPanelCommand } from './requests/panel';
import { addTextFromRequest } from './requests/text';
import { trySurfacePerspectiveText, trySurfaceGraphicPlacement } from './requests/surface';
import { handleAiMaskRequest } from './requests/areaMask';
import { tryVisionLocalEdit } from './requests/localEdit';
import { executeDirectEdit } from './requests/directEdit';

export { executeDirectEdit } from './requests/directEdit';
export { runIdea } from './requests/idea';

export async function handleUserIntent(rawInput: string) {
  const trimmed = rawInput.trim();
  if (!trimmed) return;
  if (!hasInstruction(trimmed)) {
    studio.showToast('Describe an edit (e.g. "make it brighter", "mask the hair", "add text")', 'info', 2600);
    return;
  }
  if (studio.hasImage) await chat.during('ask', trimmed, (entry) => handle(trimmed, entry));
  else await handle(trimmed);
}

async function handle(trimmed: string, entry?: ChatEntry) {
  const review = trimmed.match(
    /^(?:please\s+)?(?:review|check|fix|correct|repair)\s+(?:(?:this|the|my|current|selected)\s+)?(?:mask|selection)\b(?:[.,:!\s-]+(.*))?$/i,
  );
  // "Check the mask and add a title" is more than a review
  if (
    review &&
    !/^(?:and|then)\b|\b(?:and|then) (?:then )?(?:add|make|put|change|darken|brighten|remove|blur)\b/i.test(
      review[1] ?? '',
    )
  ) {
    if (!studio.selectedObject?.maskDataUrl) {
      studio.showToast('Select a mask to review first.', 'info');
      return;
    }
    const stop = aiCursor.stopSeq;
    const signal = {
      get aborted() {
        return stop !== aiCursor.stopSeq;
      },
    };
    try {
      await reviewSelectedMask({ manual: true, signal, instruction: review[1] });
    } finally {
      if (!signal.aborted) aiCursor.finishSession('', 100);
    }
    return;
  }
  if (await handleAppCommand(trimmed, entry)) return;
  const panel = panelCommand(trimmed);
  if (panel && studio.hasImage && (studio.hasGeminiConfigured || studio.hasLlmConfigured)) {
    await applyPanelCommand(panel);
    return;
  }

  if (studio.hasImage && placesOwnPicture(trimmed)) {
    await streamProgram(surfaceProgram, 0);
    return;
  }
  // The planner understands editing intent across languages. English shortcuts below
  // are for offline use and must not intercept a request before planning.
  if (studio.hasImage && (await runAutonomousStudioAgent(trimmed))) return;
  // The request itself failed (key, limit, internet): no guessing from English words,
  // which would only start more requests. Show controls that work without the AI.
  if (studio.hasImage && agentRequestError()) {
    entry?.answer(agentRequestError(), 'failed');
    if (!addTextFromRequest(trimmed)) await generateOpenUIConsole(trimmed);
    return;
  }

  // Offline gradient shortcut.
  if (studio.hasImage && /\bgradient\b/i.test(trimmed) && !/\b(?:text|logo|type|font|explain|how)\b/i.test(trimmed)) {
    const stops = gradientStops(trimmed);
    if (stops) {
      const background = /\b(?:bg|background|backdrop)\b/i.test(trimmed);
      const selected = studio.selectedObject;
      const target = selected ? (background && selected.category !== 'background' ? 'outside' : 'selection') : 'base';
      if (
        !selected &&
        !background &&
        !requestsWholePhoto(trimmed) &&
        !/\b(?:photo|image|canvas|texture)\b/i.test(trimmed)
      ) {
        studio.showToast('Select the area to recolour first.', 'info');
        return;
      }
      const result = await executeStudioTool(
        'gradient_recolor',
        {
          ...stops,
          target,
          gradient: /\bradial\b/i.test(trimmed) ? 'radial' : 'linear',
          angle: /diagonal/i.test(trimmed)
            ? 45
            : /vertical|top to bottom/i.test(trimmed)
              ? 90
              : /right to left/i.test(trimmed)
                ? 180
                : 0,
        },
        { signal: { aborted: false }, thought: 'Recolouring with a gradient' },
      );
      studio.showToast(result.summary, result.ok ? 'success' : 'info', 3000);
      return;
    }
  }
  // Without an AI
  if (await trySurfacePerspectiveText(trimmed)) return;
  if (await trySurfaceGraphicPlacement(trimmed)) return;
  if (addTextFromRequest(trimmed)) return;
  // Without an AI only a plain selection can be done as asked
  if (
    (studio.hasLlmConfigured || /\b(?:mask|select|isolate|cut ?out)\b/i.test(trimmed)) &&
    handleAiMaskRequest(trimmed)
  )
    return;
  if (await tryVisionLocalEdit(trimmed)) return;

  const toolIntent = matchToolIntent(trimmed, studio.sceneObjects, studio.selectedObject);
  if (
    toolIntent ||
    !studio.hasImage ||
    !studio.hasImageModelConfigured ||
    studio.hasLlmConfigured ||
    studio.hasGeminiConfigured
  ) {
    await generateOpenUIConsole(trimmed);
    return;
  }
  // An image-only provider can still perform edits without a separate planner.
  await executeDirectEdit(trimmed);
}
