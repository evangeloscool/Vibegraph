/** Requests about the subject, sky or background. */
import { studio } from '../../studio.svelte';
import { aiCursor } from '../aiCursor.svelte';
import { addAiMask } from '../../local/aiMasks';
import { setMaskAdjustment } from '../../selection/masks';
import type { LocalSliderKey } from '../../local/localAdjustments';

/**
 * Masking requests ("mask the subject", "darken the background"): selects the area on this computer,
 * opens the Masks panel and sets the sliders that were asked for.
 */
export function handleAiMaskRequest(rawInput: string): boolean {
  const q = rawInput.trim().toLowerCase();
  if (!studio.hasImage) return false;
  // Don't hijack generative replacements like "change the background to Tokyo" or "remove the person"
  if (
    /\b(replace|swap|instead of|remove|erase|delete|change (the )?(background|sky) to|turn .* into|put|add)\b/i.test(q)
  ) {
    return false;
  }

  let source: 'subject' | 'sky' | 'background' | null = null;
  if (/\bsky\b/i.test(q)) source = 'sky';
  else if (/\b(background|bg|backdrop)\b/i.test(q)) source = 'background';
  else if (/\b(subject|person|foreground|model|portrait|woman|man|girl|boy|people)\b/i.test(q)) source = 'subject';
  if (!source) return false;

  const wantsMaskOnly = /\b(mask|select|isolate|highlight|find)\b/i.test(q);
  const localSteps: Array<{ key: LocalSliderKey; label: string; min: number; to: number }> = [];
  if (/\b(darken|darker|dim|moody|moodier)\b/i.test(q))
    localSteps.push({ key: 'exposure', label: 'Exposure', min: -100, to: -32 });
  if (/\b(brighten|brighter|lighter|lift|pop)\b/i.test(q))
    localSteps.push({ key: 'exposure', label: 'Exposure', min: -100, to: 26 });
  if (/\b(warm|warmer|golden|sunset)\b/i.test(q)) localSteps.push({ key: 'warmth', label: 'Temp', min: -100, to: 28 });
  if (/\b(cool|cooler|cold|blue|bluer)\b/i.test(q))
    localSteps.push({ key: 'warmth', label: 'Temp', min: -100, to: -26 });
  if (/\b(desaturate|black and white|b&w|monochrome|muted)\b/i.test(q))
    localSteps.push({ key: 'saturation', label: 'Saturation', min: -100, to: -85 });
  else if (/\b(vibrant|saturate|saturated|pop|rich|vivid)\b/i.test(q))
    localSteps.push({ key: 'saturation', label: 'Saturation', min: -100, to: 30 });
  if (/\b(contrast|punchy|dramatic)\b/i.test(q))
    localSteps.push({ key: 'contrast', label: 'Contrast', min: -100, to: 28 });
  if (/\b(sharp|sharpen|crisp|clarity|detail)\b/i.test(q))
    localSteps.push({ key: 'clarity', label: 'Clarity', min: -100, to: 26 });

  if (!wantsMaskOnly && localSteps.length === 0) return false;

  const targetSource = source;
  const labelName = targetSource === 'sky' ? 'Sky' : targetSource === 'background' ? 'Background' : 'Subject';
  const targetPoint: [number, number] =
    targetSource === 'sky' ? [0.5, 0.2] : targetSource === 'background' ? [0.15, 0.3] : [0.5, 0.5];

  aiCursor.enqueue(async (signal) => {
    aiCursor.label = `Masking ${labelName}…`;
    const canvas = document.querySelector<HTMLElement>('[data-main-canvas]');
    if (canvas) {
      const r = canvas.getBoundingClientRect();
      await aiCursor.moveTo(r.left + r.width * targetPoint[0], r.top + r.height * targetPoint[1], 280, signal);
    }
    if (signal.aborted) return;
    await aiCursor.pulseClick(signal);
    if (signal.aborted) return;

    const mask = await addAiMask(targetSource);
    if (!mask || signal.aborted) return;

    studio.openSidePanel?.('masks');
    studio.showMaskOverlay = localSteps.length === 0;

    if (localSteps.length > 0) {
      // The Masks panel has to be there before its sliders can be dragged
      await aiCursor.wait(120, signal);
      for (let i = 0; i < localSteps.length; i++) {
        if (signal.aborted) return;
        const s = localSteps[i];
        aiCursor.animateSlider({
          selector: `[data-ai-control="local:${s.key}"]`,
          label: `${labelName} ${s.label}`,
          min: s.min,
          max: 100,
          from: 0,
          to: s.to,
          onStep: (val) => {
            setMaskAdjustment(mask.id, { [s.key]: val });
          },
          onDone:
            i === localSteps.length - 1 ? () => studio.pushSnapshot(`${labelName}: ${rawInput.trim()}`) : undefined,
        });
      }
    }
  });

  return true;
}
