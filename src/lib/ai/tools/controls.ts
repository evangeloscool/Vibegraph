/** Puts the sliders a tool is about to move in the sidebar. */
import { studio, type ToneControlKey } from '../../studio.svelte';
import { streamProgram } from '../panels';
import { suppressAiAutoApplyForNextRun } from '../../openui/aiApply';

function escStr(s: string): string {
  return s
    .replace(/[\r\n]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
}

/** Makes sure these sliders are in the sidebar, so the cursor can drag them. */
export async function ensureOpenUIToneControlsMounted(
  keys: ToneControlKey[],
  title: string,
  signal: { aborted: boolean },
) {
  if (keys.length === 0 || signal.aborted) return;
  const allMounted = keys.every((k) => Boolean(document.querySelector(`[data-ai-control="tone:${k}"]`)));
  if (allMounted) return;

  const sliderDefs: Record<ToneControlKey, [string, number, number, string]> = {
    exposure: ['Exposure', -100, 100, ''],
    contrast: ['Contrast', -100, 100, ''],
    highlights: ['Highlights', -100, 100, ''],
    shadows: ['Shadows', -100, 100, ''],
    whites: ['Whites', -100, 100, ''],
    blacks: ['Blacks', -100, 100, ''],
    warmth: ['Temperature', -100, 100, ''],
    tint: ['Tint', -100, 100, ''],
    vibrance: ['Vibrance', -100, 100, ''],
    saturation: ['Saturation', -100, 100, ''],
    hue: ['Hue', -180, 180, '°'],
    sharpen: ['Sharpen', 0, 100, '%'],
    clarity: ['Clarity', -100, 100, ''],
    dehaze: ['Dehaze', -100, 100, ''],
    denoise: ['Denoise', 0, 100, '%'],
    blur: ['Blur', 0, 100, ''],
    vignette: ['Vignette', 0, 100, ''],
    grain: ['Film Grain', 0, 100, ''],
    fade: ['Fade', 0, 100, ''],
  };

  const refs: string[] = [];
  const lines: string[] = [];
  keys.forEach((k, i) => {
    const [label, min, max, unit] = sliderDefs[k];
    const id = `t${i}`;
    refs.push(id);
    lines.push(`${id} = ToneSlider("${k}", "${label}", ${min}, ${max}${unit ? `, "${unit}"` : ''})`);
  });

  const prog = [
    `root = Console("${escStr(title)}", "", [tuneSec])`,
    `tuneSec = Section("Live Adjustments", "AI", [${refs.join(', ')}])`,
    ...lines,
  ].join('\n');

  suppressAiAutoApplyForNextRun();
  await streamProgram(prog, 4, false);
}

/** The same for a selected object: colour swatches and its sliders, at their current values. */
export async function ensureOpenUIObjectControlsMounted(
  label: string,
  tintHex: string | undefined,
  signal: { aborted: boolean },
) {
  if (signal.aborted) return;
  const alreadyMounted =
    Boolean(document.querySelector('[data-ai-control="obj:tintStrength"]')) &&
    Boolean(document.querySelector('[data-ai-control="obj:brightness"]')) &&
    Boolean(document.querySelector('[data-ai-control="obj:saturation"]'));
  const pick = document.querySelector<HTMLElement>('[data-ai-swatch="ai-pick"][data-swatch-target="object"]');
  const review = 'MaskReviewCard(' + JSON.stringify(studio.selectedObjectId) + ')';
  if (alreadyMounted && pick && studio.openuiResponse.includes(review) && (!tintHex || pick.dataset.hex === tintHex))
    return;

  const safeLabel = escStr(label.slice(0, 24));
  const pickedHex = tintHex && /^#[0-9a-f]{6}$/i.test(tintHex) ? tintHex : '#1e3a8a';
  const prog = `root = Console("Fine-Tune · ${safeLabel}", "", [tuneSec])
tuneSec = Section("Object Fine-Tune", "Live", [swatches, oStr, review, oHue, oSat, oBri, oShadows, oSkin, oTeeth, oBlur])
oShadows = ObjectSlider("shadows", "Shadows", -100, 100)
oSkin = ObjectSlider("skinSmoothing", "Skin smoothing", 0, 100, "%")
oTeeth = ObjectSlider("teethWhitening", "Reduce tooth yellow", 0, 100, "%")
review = ${review}
swatches = ColorSwatchGrid("Tint ${safeLabel}", "object", [
  { id: "ai-pick", name: "AI Pick", hex: "${pickedHex}", strength: 84 },
  { id: "crimson", name: "Crimson", hex: "#dc2626", strength: 82 },
  { id: "navy", name: "Deep Navy", hex: "#1e3a8a", strength: 88 },
  { id: "emerald", name: "Emerald", hex: "#10b981", strength: 82 },
  { id: "amber", name: "Warm Gold", hex: "#d97706", strength: 78 },
  { id: "slate", name: "Charcoal", hex: "#334155", strength: 86 }
])
oStr = ObjectSlider("tintStrength", "Tint Strength", 0, 100, "%")
oHue = ObjectSlider("hue", "Hue Adjust", -180, 180, "°")
oSat = ObjectSlider("saturation", "Saturation", -100, 100)
oBri = ObjectSlider("brightness", "Brightness", -60, 60)
oBlur = ObjectSlider("blur", "Blur", 0, 20, "px")`;

  suppressAiAutoApplyForNextRun();
  await streamProgram(prog, 4, false);
}
