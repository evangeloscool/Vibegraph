import { choice, copyOf, hash01, n, num, str, type FilterDef } from '../_shared/kit';

/**
 * Add Noise: Film-like grain: uniform or gaussian, mono or colour.
 */
const effect: FilterDef = {
  id: 'addNoise',
  name: 'Add Noise',
  category: 'noise',
  summary: 'Film-like grain: uniform or gaussian, mono or colour.',
  keywords: ['noise', 'grain', 'grainy', 'film grain', 'analog', 'gritty'],
  related: ['reduceNoise', 'crossProcess', 'sepia'],
  params: [
    n('amount', 'Amount', 0, 100, 12, { unit: '%' }),
    choice(
      'distribution',
      'Distribution',
      [
        ['gaussian', 'Gaussian'],
        ['uniform', 'Uniform'],
      ],
      'gaussian',
    ),
    choice(
      'mono',
      'Colour',
      [
        ['mono', 'Mono'],
        ['color', 'Colour'],
      ],
      'mono',
    ),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Film grain, gritty textures, and hiding banding in smooth gradients.',
    closeUp: true,
  },
  run: (s, w, h, p, e) => {
    const a = (num(p, 'amount', 12) / 100) * 0.5 * 255;
    const gauss = str(p, 'distribution', 'gaussian') === 'gaussian';
    const mono = str(p, 'mono', 'mono') === 'mono';
    const out = copyOf(s);
    const value = (x: number, y: number, ch: number) => {
      if (!gauss) return (hash01(x, y, ch, e.seed) - 0.5) * 2 * a;
      const u1 = Math.max(1e-7, hash01(x, y, ch * 2 + 101, e.seed));
      const u2 = hash01(x, y, ch * 2 + 102, e.seed);
      return Math.sqrt(-2 * Math.log(u1)) * Math.cos(Math.PI * 2 * u2) * a * 0.5;
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (mono) {
          const v = value(x, y, 0);
          out[i] = s[i] + v;
          out[i + 1] = s[i + 1] + v;
          out[i + 2] = s[i + 2] + v;
        } else {
          out[i] = s[i] + value(x, y, 0);
          out[i + 1] = s[i + 1] + value(x, y, 1);
          out[i + 2] = s[i + 2] + value(x, y, 2);
        }
      }
    }
    return out;
  },
};

export default effect;
