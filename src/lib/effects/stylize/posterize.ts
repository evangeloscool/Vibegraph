import { clamp, copyOf, n, num, type FilterDef } from '../_shared/kit';

/**
 * Posterize: Reduces each channel to a few tone levels; screen-print look.
 */
const effect: FilterDef = {
  id: 'posterize',
  name: 'Posterize',
  category: 'stylize',
  summary: 'Reduces each channel to a few tone levels; screen-print look.',
  keywords: ['posterize', 'posterise', 'screen print', 'flat colour', 'pop art', 'warhol', 'levels reduce'],
  related: ['cartoon', 'threshold', 'gradientMap'],
  params: [n('levels', 'Levels', 2, 32, 6)],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Screen prints, pop art and retro posters.',
  },
  run: (s, _w, _h, p) => {
    const L = clamp(Math.round(num(p, 'levels', 6)), 2, 255);
    const lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) lut[v] = (Math.round((v / 255) * (L - 1)) / (L - 1)) * 255;
    const out = copyOf(s);
    for (let i = 0; i < s.length; i += 4) {
      out[i] = lut[s[i]];
      out[i + 1] = lut[s[i + 1]];
      out[i + 2] = lut[s[i + 2]];
    }
    return out;
  },
};

export default effect;
