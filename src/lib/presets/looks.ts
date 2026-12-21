/**
 * One-click film & studio looks. Shared by the Light & Tone panel (as a PresetGrid in the
 * OpenUI program text) and the Effects Wiki, so both always show the same values.
 */
export interface LookPreset {
  id: string;
  name: string;
  /** Plain-language description for the Effects Wiki. */
  about: string;
  exposure: number;
  contrast: number;
  warmth: number;
  saturation: number;
  vignette: number;
  grain: number;
  fade?: number;
  highlights?: number;
  shadows?: number;
  tint?: number;
  vibrance?: number;
  grayscale?: boolean;
}

export const LOOK_PRESETS: LookPreset[] = [
  {
    id: 'natural',
    name: 'Natural',
    about: 'Resets the tone sliders to neutral with only a faint vignette. A clean starting point.',
    exposure: 0,
    contrast: 0,
    warmth: 0,
    saturation: 0,
    vignette: 8,
    grain: 0,
  },
  {
    id: 'studio',
    name: 'Clean Studio',
    about:
      'Bright and even: opens the shadows, tames the highlights and adds a little colour. Good for products and portraits.',
    exposure: 10,
    contrast: 14,
    highlights: -12,
    shadows: 16,
    warmth: 4,
    vibrance: 10,
    saturation: -4,
    vignette: 18,
    grain: 0,
  },
  {
    id: 'portra',
    name: 'Kodak Portra',
    about: 'Soft, warm colour-negative film: gentle contrast, warm skin, lifted blacks and fine grain.',
    exposure: 6,
    contrast: -6,
    highlights: -16,
    shadows: 18,
    warmth: 20,
    tint: 4,
    vibrance: 14,
    saturation: 6,
    vignette: 16,
    grain: 18,
    fade: 10,
  },
  {
    id: 'cine',
    name: 'Teal & Amber',
    about: 'Moody cinema grade: cooler tones, more contrast, a strong vignette and grain.',
    exposure: -6,
    contrast: 20,
    highlights: -10,
    shadows: -8,
    warmth: -14,
    tint: -8,
    vibrance: 18,
    saturation: -6,
    vignette: 34,
    grain: 22,
  },
  {
    id: 'vivid',
    name: 'Crisp Editorial',
    about: 'Magazine punch: brighter, contrasty and colourful, with recovered highlights and open shadows.',
    exposure: 8,
    contrast: 18,
    highlights: -14,
    shadows: 22,
    warmth: 6,
    vibrance: 24,
    saturation: 8,
    vignette: 14,
    grain: 0,
  },
  {
    id: 'bw',
    name: 'Leica Mono',
    about: 'Contrasty black & white with deep shadows, a heavy vignette and film grain.',
    exposure: 4,
    contrast: 28,
    highlights: -8,
    shadows: -12,
    warmth: 0,
    saturation: -100,
    vignette: 30,
    grain: 28,
    grayscale: true,
  },
];

const LOOK_KEYS = [
  'exposure',
  'contrast',
  'highlights',
  'shadows',
  'warmth',
  'tint',
  'vibrance',
  'saturation',
  'vignette',
  'grain',
  'fade',
  'grayscale',
] as const;

/** The looks as an OpenUI PresetGrid argument list (the "about" text is left out). */
export function presetGridLiteral(list: LookPreset[] = LOOK_PRESETS): string {
  const rows = list.map((p) => {
    const fields = [`id: "${p.id}"`, `name: "${p.name}"`];
    for (const k of LOOK_KEYS) {
      const v = p[k];
      if (v !== undefined) fields.push(`${k}: ${v}`);
    }
    return `  { ${fields.join(', ')} }`;
  });
  return `[\n${rows.join(',\n')}\n]`;
}
