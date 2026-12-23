/** The controls and ideas shown after an edit. */
import { buildContextualFollowUpConsole, type EditCategory } from '../../openui/objectConsoles';
import type { SceneObject } from '../../selection/sceneObjects';
import { studio } from '../../studio.svelte';
import { runPanelTurn } from '../panels';
import { suppressAiAutoApplyForNextRun } from '../../openui/aiApply';

/** Streams the controls and ideas that follow an edit: from the AI when there is a key, built in otherwise. */
export async function streamSmartFollowUpUI(opts: {
  editSummary: string;
  category: EditCategory;
  colorName?: string;
  colorHex?: string;
  selectedObj: SceneObject | null;
  usedLiveAi: boolean;
  editedImageUrl?: string | null;
}) {
  const fallbackProgram = buildContextualFollowUpConsole({
    editSummary: opts.editSummary,
    category: opts.category,
    colorName: opts.colorName,
    colorHex: opts.colorHex,
    selectedObj: opts.selectedObj,
    usedLiveAi: opts.usedLiveAi,
  });

  const imageDataUrl =
    opts.editedImageUrl ?? (studio.getCanvasDataUrl ? studio.getCanvasDataUrl('image/jpeg', 0.85, 1) : null);

  const followUpPrompt = [
    `The user just applied this photo edit: "${opts.editSummary}" (category: ${opts.category}${
      opts.colorName ? `, color: ${opts.colorName}` : ''
    }${opts.selectedObj ? `, target: ${opts.selectedObj.label}` : ''}).`,
    'Inspect the updated photo and generate a ZERO-TEXT OpenUI Lang Console with, in order:',
    opts.category === 'color'
      ? '1) Section "Recommended": ColorSwatchGrid of 6 shades in that color family + ObjectSlider tintStrength, hue, saturation, brightness (OMIT the last value argument on sliders so you do NOT overwrite current values).'
      : opts.category === 'atmosphere'
        ? '1) Section "Recommended": only the 2-4 ToneSlider controls that matter for this edit (OMIT value argument to display live current values without double-applying; NEVER emit LayerBlendControl).'
        : '1) Section "Recommended": the 2-4 controls that matter for what was just changed. DO NOT emit any ToneSlider with a value argument (do NOT mutate global Exposure/Contrast/Warmth when the user only edited a specific element!).',
    `2) Section "AI Presets": one SmartPresets(${opts.selectedObj && opts.category === 'color' ? '"object"' : '"photo"'}, [...]) with 3-4 optional 1-click presets.`,
    '3) Section("Ideas for this photo", "", [Recommendations([3-5 ideas])]): what to do next with THIS updated scene.',
    'NEVER output prose, explanations, or text input boxes.',
  ].join(' ');

  if (opts.category !== 'atmosphere') {
    suppressAiAutoApplyForNextRun();
  }

  await runPanelTurn({
    label: opts.editSummary,
    kind: 'update',
    ask: followUpPrompt,
    baseline: fallbackProgram,
    imageDataUrl,
  });
}
