import { choice, copyOf, n, num, str, type FilterDef } from '../_shared/kit';
import { valueNoise } from '../_shared/proKit';

/**
 * Paper Texture: Prints the photo onto paper: fibrous grain, gentle emboss and a white, cream or kraft paper tone.
 */
const effect: FilterDef = {
  id: 'paperTexture',
  name: 'Paper Texture',
  category: 'artistic',
  summary: 'Prints the photo onto paper: fibrous grain, gentle emboss and a white, cream or kraft paper tone.',
  keywords: ['paper', 'texture', 'print', 'canvas', 'kraft', 'grain', 'fiber', 'art print', 'vintage'],
  related: ['watercolor', 'pencilSketch', 'filmDamage'],
  params: [
    n('strength', 'Strength', 0, 100, 45, { unit: '%' }),
    n('grain', 'Grain Size', 1, 10, 4),
    choice(
      'tone',
      'Paper',
      [
        ['white', 'White'],
        ['cream', 'Cream'],
        ['kraft', 'Kraft'],
      ],
      'cream',
    ),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Art prints, scrapbook and vintage looks, and giving illustrations a tactile feel.',
  },
  run: (s, w, h, p, e) => {
    const k = num(p, 'strength', 45) / 100;
    if (k <= 0) return copyOf(s);
    const cell = num(p, 'grain', 4) * 2.2 * e.scale;
    const tone = str(p, 'tone', 'cream');
    const paper: [number, number, number] =
      tone === 'white' ? [250, 249, 246] : tone === 'kraft' ? [208, 176, 132] : [244, 236, 216];
    const N = w * h;
    const o1 = valueNoise(w, h, cell, e.seed);
    const o2 = valueNoise(w, h, cell * 0.45, e.seed + 1);
    const o3 = valueNoise(w, h, cell * 0.7, e.seed + 2, 4);
    const hgt = new Float32Array(N);
    for (let i = 0; i < N; i++) hgt[i] = o1[i] * 0.5 + o2[i] * 0.3 + o3[i] * 0.35;
    const out = copyOf(s);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const xa = x > 0 ? i - 1 : i,
          xb = x < w - 1 ? i + 1 : i;
        const ya = y > 0 ? i - w : i,
          yb = y < h - 1 ? i + w : i;
        // Light from the top-left raises one side of each fibre
        const shade = 1 + (hgt[xa] - hgt[xb] + (hgt[ya] - hgt[yb])) * 2.2 + (hgt[i] - 0.55) * 0.25;
        const o = i * 4;
        for (let c = 0; c < 3; c++) {
          const printed = (s[o + c] * paper[c]) / 255;
          out[o + c] = (s[o + c] + (printed - s[o + c]) * k) * (1 + (shade - 1) * k);
        }
      }
    }
    return out;
  },
};

export default effect;
