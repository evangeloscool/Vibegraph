import { choice, color, copyOf, hexToRgb, luma, n, num, str, type FilterDef } from '../_shared/kit';

/**
 * Photo Filter: Lens colour filter (warming, cooling or any colour) with preserved luminosity.
 */
const effect: FilterDef = {
  id: 'photoFilter',
  name: 'Photo Filter',
  category: 'color',
  summary: 'Lens colour filter (warming, cooling or any colour) with preserved luminosity.',
  keywords: [
    'photo filter',
    'warming filter',
    'cooling filter',
    'color filter',
    'colour cast',
    'tint whole',
    'golden filter',
  ],
  related: ['gradientMap', 'sepia', 'crossProcess'],
  params: [
    color('color', 'Filter Colour', '#ec8a00'),
    n('density', 'Density', 0, 100, 25, { unit: '%' }),
    choice(
      'preserve',
      'Luminosity',
      [
        ['on', 'Preserve'],
        ['off', 'Free'],
      ],
      'on',
    ),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Warming or cooling the whole photo like a coloured lens filter.',
  },
  run: (s, _w, _h, p) => {
    const [fr, fg, fb] = hexToRgb(str(p, 'color', '#ec8a00'));
    const d = num(p, 'density', 25) / 100;
    const keep = str(p, 'preserve', 'on') === 'on';
    const out = copyOf(s);
    for (let i = 0; i < s.length; i += 4) {
      const r = s[i],
        g = s[i + 1],
        b = s[i + 2];
      let nr = r + ((r * fr) / 255 - r) * d + (fr - r) * d * 0.35;
      let ng = g + ((g * fg) / 255 - g) * d + (fg - g) * d * 0.35;
      let nb = b + ((b * fb) / 255 - b) * d + (fb - b) * d * 0.35;
      if (keep) {
        const k = luma(r, g, b) / Math.max(1, luma(nr, ng, nb));
        nr *= k;
        ng *= k;
        nb *= k;
      }
      out[i] = nr;
      out[i + 1] = ng;
      out[i + 2] = nb;
    }
    return out;
  },
};

export default effect;
