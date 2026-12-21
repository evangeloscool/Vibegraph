import { clamp, color, copyOf, hexToRgb, n, num, smooth, str, type FilterDef } from '../_shared/kit';
import { hslToRgb, hueDist, hueSat, rgbToHsl } from '../_shared/proKit';

/**
 * Replace Color: Picks one colour (with a tolerance) and changes its hue, saturation and lightness everywhere it appears.
 */
const effect: FilterDef = {
  id: 'replaceColor',
  name: 'Replace Color',
  category: 'color',
  summary: 'Picks one colour (with a tolerance) and changes its hue, saturation and lightness everywhere it appears.',
  keywords: ['replace color', 'change color', 'recolor', 'recolour', 'hue', 'swap color', 'color range'],
  related: ['selectiveColor', 'channelMixer', 'gradientMap'],
  params: [
    color('target', 'Color', '#3c6a9a'),
    n('tolerance', 'Tolerance', 1, 100, 30),
    n('hue', 'Hue', -180, 180, 0, { unit: '°' }),
    n('saturation', 'Saturation', -100, 100, 0),
    n('lightness', 'Lightness', -100, 100, 0),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Changing the colour of one thing (a shirt, a car, a wall) everywhere it appears.',
    preview: { values: { target: '#8f2a1a', tolerance: 16, hue: 130, saturation: 0 }, note: 'Red wall → hue +130°' },
  },
  run: (s, _w, _h, p) => {
    const [tr, tg, tb] = hexToRgb(str(p, 'target', '#3c6a9a'));
    const [th, ts, tv] = hueSat(tr, tg, tb);
    const tol = num(p, 'tolerance', 30) / 100;
    const dh = num(p, 'hue', 0);
    const dsat = num(p, 'saturation', 0) / 100;
    const dl = num(p, 'lightness', 0) / 100;
    if (!dh && !dsat && !dl) return copyOf(s);
    const out = copyOf(s);
    const hsl = new Float64Array(3);
    for (let o = 0; o < s.length; o += 4) {
      const r = s[o],
        g = s[o + 1],
        b = s[o + 2];
      const [h, sat, v] = hueSat(r, g, b);
      const hueW = Math.min(1, Math.min(sat, ts) * 4);
      const dist = (hueDist(h, th) / 180) * 0.6 * hueW + Math.abs(sat - ts) * 0.25 + Math.abs(v - tv) * 0.15;
      const wgt = 1 - smooth((dist - tol * 0.5) / (tol * 0.5 + 1e-3));
      if (wgt <= 0.002) continue;
      rgbToHsl(r, g, b, hsl);
      const ns = clamp(hsl[1] * (1 + dsat), 0, 1);
      const nl = clamp(dl >= 0 ? hsl[2] + (1 - hsl[2]) * dl : hsl[2] * (1 + dl), 0, 1);
      hslToRgb(hsl[0] + dh, ns, nl, out, o);
      out[o] = r + (out[o] - r) * wgt;
      out[o + 1] = g + (out[o + 1] - g) * wgt;
      out[o + 2] = b + (out[o + 2] - b) * wgt;
    }
    return out;
  },
};

export default effect;
