import { choice, clamp, color, copyOf, hexToRgb, n, num, str, type FilterDef } from '../_shared/kit';

/**
 * Fog / Haze: Atmospheric haze that lifts blacks and fades towards a fog colour.
 */
const effect: FilterDef = {
  id: 'fog',
  name: 'Fog / Haze',
  category: 'light',
  summary: 'Atmospheric haze that lifts blacks and fades towards a fog colour.',
  keywords: ['fog', 'foggy', 'mist', 'misty', 'haze', 'hazy', 'atmosphere', 'atmospheric', 'smoke', 'moody fog'],
  related: ['sunRays', 'bloom', 'levels'],
  params: [
    n('amount', 'Density', 0, 100, 35),
    color('color', 'Fog Colour', '#dfe5ec'),
    choice(
      'from',
      'Thickest',
      [
        ['bottom', 'Bottom'],
        ['top', 'Top'],
        ['even', 'Even'],
      ],
      'bottom',
    ),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Moody mist, haze and atmosphere.',
  },
  run: (s, w, h, p) => {
    const a = num(p, 'amount', 35) / 100;
    const [fr, fg, fb] = hexToRgb(str(p, 'color', '#dfe5ec'));
    const from = str(p, 'from', 'bottom');
    const out = copyOf(s);
    for (let y = 0; y < h; y++) {
      const v = y / Math.max(1, h - 1);
      const grad = from === 'bottom' ? 0.35 + 0.65 * v : from === 'top' ? 1 - 0.65 * v : 1;
      const k = clamp(a * grad, 0, 0.95);
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        out[o] = s[o] + (fr - s[o]) * k;
        out[o + 1] = s[o + 1] + (fg - s[o + 1]) * k;
        out[o + 2] = s[o + 2] + (fb - s[o + 2]) * k;
      }
    }
    return out;
  },
};

export default effect;
