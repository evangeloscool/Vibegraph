/** Wiki pages for the tone sliders (Light & Tone, Colour, Detail & Finish). */
import { studio, type Adjustments } from '../../studio.svelte';
import { needImage, renderAdjustments } from '../previewKit';
import type { WikiEntry } from '../types';

type SliderKey = Exclude<keyof Adjustments, 'presetId'>;

interface SliderDoc {
  key: SliderKey;
  name: string;
  group: 'light' | 'colour' | 'finish';
  panel: string;
  range: string;
  /** Value shown in the preview (true for switches). */
  show: number | boolean;
  showLabel: string;
  summary: string;
  goodFor: string;
  related: SliderKey[];
  tools?: string[];
}

const SLIDERS: SliderDoc[] = [
  {
    key: 'exposure',
    name: 'Exposure',
    group: 'light',
    panel: 'relight',
    range: '−100 to +100',
    show: 45,
    showLabel: '+45',
    summary: 'Brightens or darkens the whole photo evenly, like opening or closing the camera aperture.',
    goodFor: 'Fixing photos that came out too dark or too bright overall.',
    related: ['contrast', 'highlights', 'shadows'],
    tools: ['levels'],
  },
  {
    key: 'contrast',
    name: 'Contrast',
    group: 'light',
    panel: 'relight',
    range: '−100 to +100',
    show: 60,
    showLabel: '+60',
    summary: 'Pushes darks darker and lights lighter (+), or flattens them towards grey (−).',
    goodFor: 'Adding punch to flat, hazy photos, or a softer look when you go negative.',
    related: ['exposure', 'whites', 'blacks', 'clarity'],
    tools: ['levels'],
  },
  {
    key: 'highlights',
    name: 'Highlights',
    group: 'light',
    panel: 'relight',
    range: '−100 to +100',
    show: -80,
    showLabel: '−80',
    summary: 'Adjusts only the bright parts. Negative values recover detail in skies, windows and white clothes.',
    goodFor: 'Bringing back a blown-out sky or bright wall without darkening the rest.',
    related: ['shadows', 'whites', 'exposure'],
    tools: ['hdrToning'],
  },
  {
    key: 'shadows',
    name: 'Shadows',
    group: 'light',
    panel: 'relight',
    range: '−100 to +100',
    show: 80,
    showLabel: '+80',
    summary: 'Adjusts only the dark parts. Positive values open up shadows and show hidden detail.',
    goodFor: 'Backlit portraits and faces in shade.',
    related: ['highlights', 'blacks', 'exposure'],
    tools: ['hdrToning'],
  },
  {
    key: 'whites',
    name: 'Whites',
    group: 'light',
    panel: 'relight',
    range: '−100 to +100',
    show: 60,
    showLabel: '+60',
    summary: 'Sets how bright the very brightest tones get, the white point of the photo.',
    goodFor: 'Making a dull photo feel clean and bright without raising the midtones.',
    related: ['blacks', 'highlights', 'contrast'],
  },
  {
    key: 'blacks',
    name: 'Blacks',
    group: 'light',
    panel: 'relight',
    range: '−100 to +100',
    show: -60,
    showLabel: '−60',
    summary: 'Sets how dark the very darkest tones get, the black point of the photo.',
    goodFor: 'Deeper, richer blacks (−), or a faded matte look (+).',
    related: ['whites', 'shadows', 'fade'],
  },
  {
    key: 'warmth',
    name: 'Temperature',
    group: 'colour',
    panel: 'relight',
    range: '−100 (cool) to +100 (warm)',
    show: 60,
    showLabel: '+60',
    summary: 'Shifts colours between blue (cool) and amber (warm), like changing the white balance.',
    goodFor: 'Fixing blue indoor or shade shots, or adding a golden-hour feel.',
    related: ['tint', 'vibrance'],
    tools: ['photoFilter'],
  },
  {
    key: 'tint',
    name: 'Tint',
    group: 'colour',
    panel: 'relight',
    range: '−100 (green) to +100 (magenta)',
    show: 50,
    showLabel: '+50',
    summary: 'Shifts colours between green and magenta, the second white-balance axis.',
    goodFor: 'Removing the green cast from fluorescent or LED lighting.',
    related: ['warmth', 'hue'],
  },
  {
    key: 'hue',
    name: 'Hue Shift',
    group: 'colour',
    panel: 'curves',
    range: '−180° to +180°',
    show: 60,
    showLabel: '+60°',
    summary: 'Rotates every colour around the colour wheel at once: reds become yellows, blues become purples.',
    goodFor: 'Surreal or psychedelic colour; small amounts for subtle grading.',
    related: ['saturation', 'tint'],
    tools: ['gradientMap'],
  },
  {
    key: 'vibrance',
    name: 'Vibrance',
    group: 'colour',
    panel: 'relight',
    range: '−100 to +100',
    show: 80,
    showLabel: '+80',
    summary: 'Boosts muted colours more than already-strong ones, so skin and bright colours stay natural.',
    goodFor: 'Adding life to landscapes and portraits without the cartoon look of Saturation.',
    related: ['saturation', 'warmth'],
    tools: ['vibranceBoost'],
  },
  {
    key: 'saturation',
    name: 'Saturation',
    group: 'colour',
    panel: 'relight',
    range: '−100 to +100',
    show: 70,
    showLabel: '+70',
    summary: 'Makes every colour equally stronger (+) or weaker (−). At −100 the photo is grey.',
    goodFor: 'Bold, poster-like colour, or muted and desaturated looks.',
    related: ['vibrance', 'grayscale'],
  },
  {
    key: 'grayscale',
    name: 'Black & White',
    group: 'colour',
    panel: 'relight',
    range: 'On / Off',
    show: true,
    showLabel: 'On',
    summary: 'Converts the photo to black and white. The tone sliders still work on top.',
    goodFor:
      'Timeless portraits and street photos. For control over how each colour turns grey, use the Black & White tool.',
    related: ['saturation', 'contrast'],
    tools: ['blackWhite', 'sepia'],
  },
  {
    key: 'invert',
    name: 'Invert',
    group: 'colour',
    panel: 'relight',
    range: 'On / Off',
    show: true,
    showLabel: 'On',
    summary: 'Turns the photo into its negative: black becomes white and every colour flips to its opposite.',
    goodFor: 'Scanning film negatives, or a graphic X-ray look.',
    related: ['grayscale'],
    tools: ['solarize'],
  },
  {
    key: 'sharpen',
    name: 'Sharpen',
    group: 'finish',
    panel: 'colorlab',
    range: '0 to 100%',
    show: 80,
    showLabel: '80%',
    summary: 'A quick unsharp mask that crisps edges and fine texture.',
    goodFor: 'A final touch on slightly soft photos. Use the Unsharp Mask tool for full control.',
    related: ['clarity', 'denoise'],
    tools: ['unsharpMask', 'smartSharpen'],
  },
  {
    key: 'clarity',
    name: 'Clarity',
    group: 'finish',
    panel: 'colorlab',
    range: '−100 to +100',
    show: 70,
    showLabel: '+70',
    summary: 'Adds contrast to midtone detail (texture, wrinkles, fabric) without touching overall brightness.',
    goodFor: 'Gritty, detailed looks (+), or a soft, dreamy glow (−).',
    related: ['sharpen', 'dehaze', 'contrast'],
    tools: ['highPass', 'hdrToning'],
  },
  {
    key: 'dehaze',
    name: 'Dehaze',
    group: 'finish',
    panel: 'colorlab',
    range: '−100 to +100',
    show: 60,
    showLabel: '+60',
    summary: 'Removes atmospheric haze by restoring contrast and colour in washed-out areas, or adds haze (−).',
    goodFor: 'Landscapes, cityscapes and photos taken through a window.',
    related: ['clarity', 'contrast'],
    tools: ['fog'],
  },
  {
    key: 'denoise',
    name: 'Denoise',
    group: 'finish',
    panel: 'colorlab',
    range: '0 to 100%',
    show: 80,
    showLabel: '80%',
    summary: 'Smooths out grain and colour speckles while protecting edges.',
    goodFor: 'Night and indoor photos shot at high ISO.',
    related: ['sharpen', 'blur'],
    tools: ['reduceNoise', 'median'],
  },
  {
    key: 'blur',
    name: 'Blur',
    group: 'finish',
    panel: 'crop',
    range: '0 to 16 px',
    show: 4,
    showLabel: '4 px',
    summary: 'Softens the whole photo evenly.',
    goodFor:
      'Backgrounds for text or slides. For blur on part of the photo, use the Gaussian Blur tool on the background.',
    related: ['denoise', 'vignette'],
    tools: ['gaussianBlur', 'tiltShift'],
  },
  {
    key: 'vignette',
    name: 'Vignette',
    group: 'finish',
    panel: 'curves',
    range: '0 to 100%',
    show: 70,
    showLabel: '70%',
    summary: 'Darkens the corners and edges to pull the eye to the centre.',
    goodFor: 'Portraits and moody shots. Keep it subtle for a natural lens look.',
    related: ['grain', 'fade'],
    tools: ['spotlight'],
  },
  {
    key: 'grain',
    name: 'Film Grain',
    group: 'finish',
    panel: 'curves',
    range: '0 to 80%',
    show: 70,
    showLabel: '70%',
    summary: 'Sprinkles fine light specks over the photo, like film grain.',
    goodFor: 'Analogue looks, and hiding banding in skies and gradients.',
    related: ['fade', 'vignette'],
    tools: ['addNoise'],
  },
  {
    key: 'fade',
    name: 'Matte Fade',
    group: 'finish',
    panel: 'curves',
    range: '0 to 60%',
    show: 50,
    showLabel: '50%',
    summary: 'Lays a soft cream wash over the photo, lifting the blacks for a faded print look.',
    goodFor: 'Vintage, film and lifestyle looks.',
    related: ['blacks', 'grain'],
  },
];

const DETAIL_SLIDERS = new Set<SliderKey>(['sharpen', 'clarity', 'denoise', 'grain']);

export function sliderEntries(): WikiEntry[] {
  return SLIDERS.map((s) => ({
    id: `slider:${s.key}`,
    name: s.name,
    group: s.group,
    summary: s.summary,
    goodFor: s.goodFor,
    settingsTitle: 'Slider',
    settings: [
      { label: 'Range', value: s.range },
      { label: 'Where', value: panelName(s.panel) },
    ],
    keywords: [s.key, s.name.toLowerCase()],
    related: [...s.related.map((k) => `slider:${k}`), ...(s.tools ?? []).map((t) => `tool:${t}`)],
    previewNote: `${s.name} ${s.showLabel}`,
    closeUp: DETAIL_SLIDERS.has(s.key),
    render: (src) => renderAdjustments(src, { [s.key]: s.show } as Partial<Adjustments>),
    useLabel: `Open ${panelName(s.panel)}`,
    use: () => {
      if (!needImage()) return;
      void studio.openPanel?.(s.panel);
    },
  }));
}

function panelName(id: string): string {
  return (
    (
      {
        relight: 'Light & Tone panel',
        curves: 'Curves & Color panel',
        colorlab: 'Color & Optics Lab',
        crop: 'Crop & Optics panel',
      } as Record<string, string>
    )[id] ?? 'panel'
  );
}
