import { cellSeeds, n, nearestSeed, num, type FilterDef } from '../_shared/kit';

/**
 * Crystallize: Polygon cells of averaged colour (stained glass).
 */
const effect: FilterDef = {
  id: 'crystallize',
  name: 'Crystallize',
  category: 'pixelate',
  summary: 'Polygon cells of averaged colour (stained glass).',
  keywords: ['crystallize', 'crystal', 'stained glass', 'polygon', 'low poly', 'shards'],
  related: ['mosaic', 'pointillize', 'oilPaint'],
  params: [n('cell', 'Cell Size', 3, 100, 16, { unit: 'px' })],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Stained-glass and low-poly style backgrounds.',
  },
  run: (s, w, h, p, e) => {
    const cs = Math.max(2, num(p, 'cell', 16) * e.scale);
    const g = cellSeeds(w, h, cs, e.seed);
    const label = new Int32Array(w * h);
    const acc = new Float64Array(g.gw * g.gh * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const [k] = nearestSeed(x + 0.5, y + 0.5, cs, g);
        const i = y * w + x;
        label[i] = k;
        acc[k * 4] += s[i * 4];
        acc[k * 4 + 1] += s[i * 4 + 1];
        acc[k * 4 + 2] += s[i * 4 + 2];
        acc[k * 4 + 3]++;
      }
    const out = new Uint8ClampedArray(s.length);
    for (let i = 0; i < w * h; i++) {
      const k = label[i] * 4;
      const c = Math.max(1, acc[k + 3]);
      out[i * 4] = acc[k] / c;
      out[i * 4 + 1] = acc[k + 1] / c;
      out[i * 4 + 2] = acc[k + 2] / c;
      out[i * 4 + 3] = s[i * 4 + 3];
    }
    return out;
  },
};

export default effect;
