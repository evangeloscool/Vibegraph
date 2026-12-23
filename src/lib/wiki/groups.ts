/** Wiki sections (the tabs) and groups (the shelves), with their colour and intro text. */
import { CATEGORY_META, type ToolCategory } from '../effects/filters';
import type { WikiGroup, WikiSection } from './types';

export const WIKI_SECTIONS: { id: WikiSection; label: string }[] = [
  { id: 'sliders', label: 'Sliders' },
  { id: 'presets', label: 'Presets' },
  { id: 'features', label: 'Features' },
  { id: 'tools', label: 'Tools' },
];

const TOOL_INTROS: Record<ToolCategory, string> = {
  blur: 'Blurs soften detail. Use them on the whole photo, or on the background only for a fake shallow depth of field.',
  sharpen: 'Sharpening raises contrast along edges so detail looks crisper. A little goes a long way.',
  noise: 'Add grain for a film feel, or remove noise, dust and specks from high-ISO or scanned photos.',
  artistic: 'Turn the photo into a painting, drawing or cartoon.',
  stylize: 'Graphic looks built from edges, light and tone: emboss, neon edges, posters and more.',
  pixelate: 'Rebuild the photo from cells, dots or tiles.',
  distort: 'Bend, warp or break the image geometry.',
  color: 'Colour grading and conversion tools that go beyond the basic sliders.',
  light: 'Add light that was never there: glows, flares, rays, leaks, spotlights and fog.',
  retouch: 'Portrait retouching and lens fixes: smooth skin, remove colour fringes and straighten converging lines.',
};

export const WIKI_GROUPS: WikiGroup[] = [
  {
    id: 'light',
    section: 'sliders',
    label: 'Light & Tone',
    accent: '#e2e2e2',
    intro:
      'The basic exposure sliders in the Light & Tone panel. They work on brightness only and leave colours alone.',
  },
  {
    id: 'colour',
    section: 'sliders',
    label: 'Colour',
    accent: '#f59e0b',
    intro: 'White balance and colour-strength sliders, plus the black & white and invert switches.',
  },
  {
    id: 'finish',
    section: 'sliders',
    label: 'Detail & Finish',
    accent: '#38bdf8',
    intro: 'Detail, haze, noise and lens-style finishing touches.',
  },
  {
    id: 'looks',
    section: 'presets',
    label: 'Film & Studio Looks',
    accent: '#a855f7',
    intro: 'One-click looks that set several tone sliders at once. Fine-tune them afterwards with the sliders.',
  },
  {
    id: 'curves',
    section: 'presets',
    label: 'Tone Curves',
    accent: '#22c55e',
    intro:
      'Curve presets from the Curves panel. A curve remaps every brightness level, so it can add contrast, fade blacks or tint shadows.',
  },
  {
    id: 'grading',
    section: 'features',
    label: 'Colour Grading',
    accent: '#f472b6',
    intro: 'Fine colour control beyond the basic sliders: per-colour mixing, split toning and hand-drawn curves.',
  },
  {
    id: 'framing',
    section: 'features',
    label: 'Framing, Text & Scenes',
    accent: '#94a3b8',
    intro: 'Change the frame around the photo: crop and straighten it, add a title, or place it in a scene.',
  },
  {
    id: 'select',
    section: 'features',
    label: 'Selection',
    accent: '#2680eb',
    intro: 'Pick what to edit. Selections feed the object effects, cut-outs and removal tools.',
  },
  {
    id: 'objects',
    section: 'features',
    label: 'Object Effects',
    accent: '#14b8a6',
    intro: 'Edits that follow the outline of a selected object, so only that object changes.',
  },
  {
    id: 'cutremove',
    section: 'features',
    label: 'Cut-out & Remove',
    accent: '#f97316',
    intro: 'Lift objects out of the photo, move them, or remove them and fill the gap. These work offline.',
  },
  {
    id: 'layersai',
    section: 'features',
    label: 'Layers & AI',
    accent: '#c084fc',
    intro:
      'Stack edits as layers and blend them, or describe a change and let the AI make it (needs an API key in Settings).',
  },
  {
    id: 'paint',
    section: 'features',
    label: 'Paint & Retouch',
    accent: '#fb7185',
    intro: 'Work on the photo by hand: paint, erase, clone, reshape.',
  },
  {
    id: 'output',
    section: 'features',
    label: 'Document & Export',
    accent: '#34d399',
    intro: 'The size of the document, several photos at once, and getting the result out.',
  },
  ...(Object.keys(CATEGORY_META) as ToolCategory[]).map((c) => ({
    id: `tool-${c}`,
    section: 'tools' as const,
    label: CATEGORY_META[c].label,
    accent: CATEGORY_META[c].accent,
    intro: TOOL_INTROS[c],
  })),
];

export function groupOf(id: string): WikiGroup | undefined {
  return WIKI_GROUPS.find((g) => g.id === id);
}
