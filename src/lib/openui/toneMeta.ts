import type { ToneControlKey } from '../studio.svelte';
import { escapeText } from './escapeText';

/** The whole-photo sliders as they appear in a panel. */
export const TONE_META: Record<ToneControlKey, { label: string; min: number; max: number; unit?: string }> = {
  exposure: { label: 'Exposure', min: -100, max: 100 },
  contrast: { label: 'Contrast', min: -100, max: 100 },
  highlights: { label: 'Highlights', min: -100, max: 100 },
  shadows: { label: 'Shadows', min: -100, max: 100 },
  whites: { label: 'Whites', min: -100, max: 100 },
  blacks: { label: 'Blacks', min: -100, max: 100 },
  warmth: { label: 'Temperature', min: -100, max: 100 },
  tint: { label: 'Tint', min: -100, max: 100 },
  vibrance: { label: 'Vibrance', min: -100, max: 100 },
  saturation: { label: 'Saturation', min: -100, max: 100 },
  hue: { label: 'Hue', min: -180, max: 180, unit: '°' },
  sharpen: { label: 'Sharpen', min: 0, max: 100 },
  clarity: { label: 'Clarity', min: -100, max: 100 },
  dehaze: { label: 'Dehaze', min: -100, max: 100 },
  denoise: { label: 'Denoise', min: 0, max: 100 },
  blur: { label: 'Blur', min: 0, max: 20, unit: 'px' },
  vignette: { label: 'Vignette', min: 0, max: 100, unit: '%' },
  grain: { label: 'Grain', min: 0, max: 100, unit: '%' },
  fade: { label: 'Fade', min: 0, max: 100, unit: '%' },
};

/** A slider for a panel. Without a value it shows what is set now and changes nothing. */
export function toneLine(id: string, key: ToneControlKey, value?: number): string {
  const m = TONE_META[key];
  const v = value === undefined ? '' : `, ${Math.max(m.min, Math.min(m.max, value))}`;
  return `${id} = ToneSlider("${key}", "${m.label}", ${m.min}, ${m.max}, "${m.unit ?? ''}"${v})`;
}

/** A panel with these sliders at their current values. */
export function toneConsole(title: string, keys: ToneControlKey[]): string {
  return [
    `root = Console("${escapeText(title)}", "", [tuneSec])`,
    `tuneSec = Section("Fine-Tune", "Live", [${keys.map((_, i) => `s${i}`).join(', ')}])`,
    ...keys.map((k, i) => toneLine(`s${i}`, k)),
  ].join('\n');
}
