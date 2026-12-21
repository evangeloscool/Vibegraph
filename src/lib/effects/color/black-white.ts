import { clamp, color, copyOf, hexToRgb, luma, n, num, str, type FilterDef } from '../_shared/kit';

/**
 * Black & White Mixer: Photoshop-style B&W conversion with per-colour brightness and optional tint.
 */
const effect: FilterDef = {
  id: 'blackWhite',
  name: 'Black & White Mixer',
  category: 'color',
  summary: 'Photoshop-style B&W conversion with per-colour brightness and optional tint.',
  keywords: ['black and white', 'black & white', 'b&w', 'bw', 'monochrome', 'mono', 'grayscale', 'greyscale', 'noir'],
  related: ['sepia', 'gradientMap', 'addNoise'],
  params: [
    n('reds', 'Reds', -200, 300, 40, { unit: '%' }),
    n('yellows', 'Yellows', -200, 300, 60, { unit: '%' }),
    n('greens', 'Greens', -200, 300, 40, { unit: '%' }),
    n('cyans', 'Cyans', -200, 300, 60, { unit: '%' }),
    n('blues', 'Blues', -200, 300, 20, { unit: '%' }),
    n('magentas', 'Magentas', -200, 300, 80, { unit: '%' }),
    color('tint', 'Tint Colour', '#b0916a'),
    n('tintAmount', 'Tint', 0, 100, 0, { unit: '%' }),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Fine-tuned black & white where you choose how bright each colour becomes.',
  },
  run: (s, _w, _h, p) => {
    const W = {
      r: num(p, 'reds', 40) / 100,
      y: num(p, 'yellows', 60) / 100,
      g: num(p, 'greens', 40) / 100,
      c: num(p, 'cyans', 60) / 100,
      b: num(p, 'blues', 20) / 100,
      m: num(p, 'magentas', 80) / 100,
    };
    const [tr, tg, tb] = hexToRgb(str(p, 'tint', '#b0916a'));
    const ta = num(p, 'tintAmount', 0) / 100;
    const tl = Math.max(1, luma(tr, tg, tb));
    const out = copyOf(s);
    for (let i = 0; i < s.length; i += 4) {
      const r = s[i],
        g = s[i + 1],
        b = s[i + 2];
      let gray: number;
      if (r >= g && g >= b) gray = b + (g - b) * W.y + (r - g) * W.r;
      else if (r >= b && b >= g) gray = g + (b - g) * W.m + (r - b) * W.r;
      else if (g >= r && r >= b) gray = b + (r - b) * W.y + (g - r) * W.g;
      else if (g >= b && b >= r) gray = r + (b - r) * W.c + (g - b) * W.g;
      else if (b >= r && r >= g) gray = g + (r - g) * W.m + (b - r) * W.b;
      else gray = r + (g - r) * W.c + (b - g) * W.b;
      gray = clamp(gray, 0, 255);
      out[i] = gray + ((gray * tr) / tl - gray) * ta;
      out[i + 1] = gray + ((gray * tg) / tl - gray) * ta;
      out[i + 2] = gray + ((gray * tb) / tl - gray) * ta;
    }
    return out;
  },
};

export default effect;
