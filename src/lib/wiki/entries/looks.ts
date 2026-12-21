/** Wiki pages for the one-click film & studio looks. */
import { studio, type Adjustments } from '../../studio.svelte';
import { LOOK_PRESETS, type LookPreset } from '../../presets/looks';
import { needImage, renderAdjustments } from '../previewKit';
import type { WikiEntry, WikiSetting } from '../types';

const LOOK_FIELDS: [keyof LookPreset, string][] = [
  ['exposure', 'Exposure'],
  ['contrast', 'Contrast'],
  ['highlights', 'Highlights'],
  ['shadows', 'Shadows'],
  ['warmth', 'Temperature'],
  ['tint', 'Tint'],
  ['vibrance', 'Vibrance'],
  ['saturation', 'Saturation'],
  ['vignette', 'Vignette'],
  ['grain', 'Grain'],
  ['fade', 'Fade'],
];

function signed(v: number): string {
  return v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0';
}

export function lookEntries(): WikiEntry[] {
  return LOOK_PRESETS.map((p) => {
    const patch: Partial<Adjustments> = {
      exposure: p.exposure,
      contrast: p.contrast,
      highlights: p.highlights ?? 0,
      shadows: p.shadows ?? 0,
      warmth: p.warmth,
      tint: p.tint ?? 0,
      vibrance: p.vibrance ?? 0,
      saturation: p.saturation,
      vignette: p.vignette,
      grain: p.grain,
      fade: p.fade ?? 0,
      grayscale: p.grayscale ?? false,
    };
    const settings: WikiSetting[] = LOOK_FIELDS.filter(([k]) => typeof p[k] === 'number' && p[k] !== 0).map(
      ([k, label]) => ({ label, value: signed(p[k] as number) }),
    );
    if (p.grayscale) settings.push({ label: 'Black & White', value: 'On' });
    return {
      id: `look:${p.id}`,
      name: p.name,
      group: 'looks',
      summary: p.about,
      goodFor: 'A fast starting point. Every value stays editable in the Light & Tone panel.',
      settingsTitle: 'What it sets',
      settings,
      keywords: ['look', 'preset', 'film', 'filter'],
      related: LOOK_PRESETS.filter((o) => o.id !== p.id)
        .slice(0, 3)
        .map((o) => `look:${o.id}`),
      previewNote: `${p.name} look`,
      render: (src) => renderAdjustments(src, patch),
      useLabel: 'Apply look',
      use: () => {
        if (!needImage()) return;
        studio.applyPreset(p);
      },
    };
  });
}
