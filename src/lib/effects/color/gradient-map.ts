import { clamp, color, copyOf, hexToRgb, luma, n, num, str, type FilterDef } from '../_shared/kit';

/**
 * Gradient Map / Duotone: Maps shadows→highlights onto two colours (duotone poster look).
 */
const effect: FilterDef = {
  id: 'gradientMap',
  name: 'Gradient Map / Duotone',
  category: 'color',
  summary: 'Maps shadows→highlights onto two colours (duotone poster look).',
  keywords: ['duotone', 'gradient map', 'two tone', 'spotify', 'poster colours'],
  related: ['blackWhite', 'posterize', 'photoFilter'],
  params: [
    color('shadow', 'Shadows', '#1d1145'),
    color('highlight', 'Highlights', '#ffcf8a'),
    n('contrast', 'Contrast', -50, 100, 10),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Duotone posters and bold two-colour graphics.',
  },
  run: (s, _w, _h, p) => {
    const a = hexToRgb(str(p, 'shadow', '#1d1145'));
    const b = hexToRgb(str(p, 'highlight', '#ffcf8a'));
    const ct = 1 + num(p, 'contrast', 10) / 100;
    const out = copyOf(s);
    for (let i = 0; i < s.length; i += 4) {
      const t = clamp((luma(s[i], s[i + 1], s[i + 2]) / 255 - 0.5) * ct + 0.5, 0, 1);
      out[i] = a[0] + (b[0] - a[0]) * t;
      out[i + 1] = a[1] + (b[1] - a[1]) * t;
      out[i + 2] = a[2] + (b[2] - a[2]) * t;
    }
    return out;
  },
};

export default effect;
