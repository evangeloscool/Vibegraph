/** The sidebar after the agent is done: controls for what it changed. Its ideas are added below them (showIdeas in panels.ts). */
import { layerScope } from '../../layers/layerScope.svelte';
import { layerEffect } from '../../layers/smartObjects';
import { suppressAiAutoApplyForNextRun } from '../../openui/aiApply';
import { escapeText } from '../../openui/escapeText';
import { TONE_META, toneConsole } from '../../openui/toneMeta';
import { buildToolConsole } from '../../openui/toolConsoles';
import { studio, type ToneControlKey } from '../../studio.svelte';
import { streamProgram } from '../panels';
import { NO_EDIT } from './loopTools';
import type { AgentStep } from './memory';

export type AgentFocus = 'layer' | 'mask' | 'photo' | 'export' | 'panel' | 'none';

/** The sliders of a selected object: name, range and unit. */
const OBJECT_SLIDERS: Record<string, [string, number, number, string?]> = {
  tintStrength: ['Tint Strength', 0, 100, '%'],
  hue: ['Hue Shift', -180, 180, '°'],
  saturation: ['Saturation', -100, 100],
  brightness: ['Brightness', -50, 50],
  shadows: ['Shadows', -100, 100],
  skinSmoothing: ['Skin smoothing', 0, 100, '%'],
  teethWhitening: ['Reduce tooth yellow', 0, 100, '%'],
  blur: ['Blur', 0, 18, 'px'],
};

/** The settings the agent used, latest first, then the usual ones. */
function sliders<T extends string>(steps: AgentStep[], known: Record<T, unknown>, usual: T[], most: number): T[] {
  const used = [...steps]
    .reverse()
    .flatMap((s) => [s.args, s.args.adjustments, s.args.edit])
    .flatMap((v) => (v && typeof v === 'object' ? Object.keys(v) : []))
    .filter((k): k is T => Object.hasOwn(known, k));
  return [...new Set([...used, ...usual])].slice(0, most);
}

/** Controls for what the agent changed. They only show values, never set them. */
function controls(userGoal: string, focus: AgentFocus, steps: AgentStep[]): string {
  const title = userGoal.slice(0, 32);
  const sel = studio.selectedObject;
  if (focus === 'mask' && sel) {
    const usual = ['tintStrength', 'hue', 'saturation', 'brightness'];
    const keys = sliders(
      steps.filter((s) => ['edit_selected_mask', 'mask_object'].includes(s.action)),
      OBJECT_SLIDERS,
      usual,
      5,
    );
    const lines = keys.map((k, i) => {
      const [label, min, max, unit] = OBJECT_SLIDERS[k];
      return `s${i} = ObjectSlider("${k}", "${label}", ${min}, ${max}${unit ? `, "${unit}"` : ''})`;
    });
    return `root = Console("${escapeText(title)}", "", [tuneSec])
tuneSec = Section("Adjust ${escapeText(sel.shortLabel || sel.label)}", "Live", [${keys.map((_, i) => `s${i}`).join(', ')}])
${lines.join('\n')}`;
  }
  const usual: ToneControlKey[] = ['exposure', 'contrast', 'warmth', 'vibrance'];
  return toneConsole(
    title,
    sliders(
      steps.filter((s) => ['set_photo_adjustments', 'adjust_layer'].includes(s.action)),
      TONE_META,
      usual,
      5,
    ),
  );
}

/**
 * The controls for what was just done. Built here, so they appear at once and need no AI request:
 * an effect gets its own sliders, everything else the matching set of controls.
 */
export async function showFinishedControls(userGoal: string, focus: AgentFocus, history: AgentStep[]) {
  // the agent already opened an export card or a studio panel
  if (focus === 'export' || focus === 'panel') return;
  const steps = history.filter((h) => h.ok && !h.repeat && !NO_EDIT.has(h.action));
  const last = steps.at(-1);
  const onLayer = last?.args.layerId || last?.args.target === 'layer' ? layerScope.layer : null;
  const layerFx = last?.action === 'apply_effect' ? layerEffect(onLayer, String(last.args.tool))?.fx : undefined;
  const effect = layerFx ?? (last?.action === 'apply_effect' ? studio.getFilter(String(last.args.tool)) : undefined);
  // every edit is already applied: the controls must not apply anything again
  suppressAiAutoApplyForNextRun();
  await streamProgram(
    effect
      ? buildToolConsole(effect.tool, effect.target, effect.params as Record<string, number | string>, false)
      : controls(userGoal, focus, steps),
    0,
  );
}
