import { clamp, hash01, n, num, type FilterDef } from '../_shared/kit';

/**
 * Diffuse: Scatters pixels randomly for a frosted-glass look.
 */
const effect: FilterDef = {
  id: 'diffuse',
  name: 'Diffuse',
  category: 'stylize',
  summary: 'Scatters pixels randomly for a frosted-glass look.',
  keywords: ['diffuse', 'frosted', 'frosted glass', 'scatter', 'dreamy texture'],
  related: ['fragment', 'reduceNoise', 'gaussianBlur'],
  params: [n('amount', 'Amount', 1, 12, 3, { unit: 'px' })],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'A frosted-glass or dreamy, scattered look.',
  },
  run: (s, w, h, p, e) => {
    const r = Math.max(1, num(p, 'amount', 3) * e.scale);
    const out = new Uint8ClampedArray(s.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const xx = clamp(Math.round(x + (hash01(x, y, 1, e.seed) * 2 - 1) * r), 0, w - 1);
        const yy = clamp(Math.round(y + (hash01(x, y, 2, e.seed) * 2 - 1) * r), 0, h - 1);
        const i = (y * w + x) * 4,
          j = (yy * w + xx) * 4;
        out[i] = s[j];
        out[i + 1] = s[j + 1];
        out[i + 2] = s[j + 2];
        out[i + 3] = s[i + 3];
      }
    }
    return out;
  },
};

export default effect;
