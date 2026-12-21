/** Wiki pages for the tone-curve presets. */
import { curvePreset, studio, type CurvePresetName } from '../../studio.svelte';
import { needImage, renderAdjustments } from '../previewKit';
import type { WikiEntry, WikiSetting } from '../types';

const CURVES: { id: CurvePresetName; name: string; summary: string; goodFor: string; settings: WikiSetting[] }[] = [
  {
    id: 's-curve',
    name: 'S-Curve',
    summary: 'Darkens the shadows and brightens the highlights along a gentle S shape: the classic contrast curve.',
    goodFor: 'Smooth, film-like contrast that keeps the darkest and brightest points in place.',
    settings: [
      { label: 'Shadows (25%)', value: '→ 18%' },
      { label: 'Highlights (75%)', value: '→ 83%' },
    ],
  },
  {
    id: 'matte',
    name: 'Matte',
    summary: 'Lifts pure black to dark grey and pulls pure white down a touch, so nothing is fully black or white.',
    goodFor: 'Faded film, lifestyle and Instagram-style looks.',
    settings: [
      { label: 'Black point', value: '→ 8%' },
      { label: 'White point', value: '→ 94%' },
    ],
  },
  {
    id: 'high-key',
    name: 'High-Key',
    summary: 'Brightens the midtones strongly and lifts the shadows: an airy, light-filled look.',
    goodFor: 'Bright portraits, weddings, food and product shots on white.',
    settings: [
      { label: 'Shadows (35%)', value: '→ 48%' },
      { label: 'Highlights (70%)', value: '→ 82%' },
    ],
  },
  {
    id: 'cross',
    name: 'Cross Curve',
    summary: 'Separate red and blue curves: warmer midtones, blue-lifted shadows and creamier highlights.',
    goodFor: 'A gentle cross-processed colour grade. The Cross Process tool goes further.',
    settings: [
      { label: 'Red midtones', value: '→ 56%' },
      { label: 'Blue shadows', value: '→ 8%' },
      { label: 'Blue highlights', value: '→ 90%' },
    ],
  },
  {
    id: 'linear',
    name: 'Linear (Reset)',
    summary: 'A straight line: every tone stays as it is. Use it to reset the curves.',
    goodFor: 'Undoing a curve without touching your other edits.',
    settings: [{ label: 'Curve', value: 'Straight, no change' }],
  },
];

export function curveEntries(): WikiEntry[] {
  return CURVES.map((c) => ({
    id: `curve:${c.id}`,
    name: c.name,
    group: 'curves',
    summary: c.summary,
    goodFor: c.goodFor,
    settingsTitle: 'Curve points',
    settings: c.settings,
    keywords: ['curve', 'curves', 'tone curve', c.id],
    related: [
      ...CURVES.filter((o) => o.id !== c.id && o.id !== 'linear')
        .slice(0, 2)
        .map((o) => `curve:${o.id}`),
      c.id === 'cross' ? 'tool:crossProcess' : 'slider:contrast',
    ],
    previewNote: `${c.name} curve`,
    render: (src) => renderAdjustments(src, {}, { curves: curvePreset(c.id) }),
    useLabel: 'Apply curve',
    use: () => {
      if (!needImage()) return;
      studio.applyCurvePreset(c.id);
      void studio.openPanel?.('curves');
    },
  }));
}
