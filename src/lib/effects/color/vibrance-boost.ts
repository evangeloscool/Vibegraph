import { copyOf, luma, n, num, type FilterDef } from '../_shared/kit';

/**
 * Selective Saturation: Boosts muted colours more than saturated ones, protecting skin tones.
 */
const effect: FilterDef = {
  id: 'vibranceBoost',
  name: 'Selective Saturation',
  category: 'color',
  summary: 'Boosts muted colours more than saturated ones, protecting skin tones.',
  keywords: ['saturate', 'colourful', 'colorful', 'vivid', 'punchy colour', 'pop colours', 'muted'],
  related: ['crossProcess', 'photoFilter', 'levels'],
  params: [n('amount', 'Amount', -100, 100, 40), n('skin', 'Protect Skin', 0, 100, 60, { unit: '%' })],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Colour pop that keeps skin tones natural.',
  },
  run: (s, _w, _h, p) => {
    const a = num(p, 'amount', 40) / 100;
    const skin = num(p, 'skin', 60) / 100;
    const out = copyOf(s);
    for (let i = 0; i < s.length; i += 4) {
      const r = s[i],
        g = s[i + 1],
        b = s[i + 2];
      const mx = Math.max(r, g, b),
        mn = Math.min(r, g, b);
      const sat = mx > 0 ? (mx - mn) / mx : 0;
      const isSkin = r > g && g > b && r - b > 20 && r - g < 90 ? skin : 0;
      const k = 1 + a * (1 - sat) * (1 - isSkin * 0.8);
      const l = luma(r, g, b);
      out[i] = l + (r - l) * k;
      out[i + 1] = l + (g - l) * k;
      out[i + 2] = l + (b - l) * k;
    }
    return out;
  },
};

export default effect;
