import { cellSeeds, clamp, color, hexToRgb, n, nearestSeed, num, smooth, str, type FilterDef } from '../_shared/kit';

/**
 * Pointillize: Round dots of colour on a paper background (Seurat).
 */
const effect: FilterDef = {
  id: 'pointillize',
  name: 'Pointillize',
  category: 'pixelate',
  summary: 'Round dots of colour on a paper background (Seurat).',
  keywords: ['pointillize', 'pointillism', 'dots', 'seurat', 'dotted'],
  related: ['colorHalftone', 'crystallize', 'watercolor'],
  params: [n('cell', 'Dot Size', 3, 60, 10, { unit: 'px' }), color('paper', 'Background', '#f4efe6')],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Seurat-style dot paintings.',
  },
  run: (s, w, h, p, e) => {
    const cs = Math.max(2, num(p, 'cell', 10) * e.scale);
    const g = cellSeeds(w, h, cs, e.seed);
    const [pr, pg, pb] = hexToRgb(str(p, 'paper', '#f4efe6'));
    const rad = cs * 0.62;
    const out = new Uint8ClampedArray(s.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const [k, d2] = nearestSeed(x + 0.5, y + 0.5, cs, g);
        const o = (y * w + x) * 4;
        const t = 1 - smooth((Math.sqrt(d2) - rad + 1) / 1.5);
        const sx = clamp(Math.floor(g.sx[k]), 0, w - 1),
          sy = clamp(Math.floor(g.sy[k]), 0, h - 1);
        const j = (sy * w + sx) * 4;
        out[o] = pr + (s[j] - pr) * t;
        out[o + 1] = pg + (s[j + 1] - pg) * t;
        out[o + 2] = pb + (s[j + 2] - pb) * t;
        out[o + 3] = s[o + 3];
      }
    return out;
  },
};

export default effect;
