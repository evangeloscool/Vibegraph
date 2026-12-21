import { copyOf, n, num, type FilterDef } from '../_shared/kit';

/**
 * Cross Process: Film cross-processing: punchy reds/greens, lifted blue shadows, yellow highlights.
 */
const effect: FilterDef = {
  id: 'crossProcess',
  name: 'Cross Process',
  category: 'color',
  summary: 'Film cross-processing: punchy reds/greens, lifted blue shadows, yellow highlights.',
  keywords: [
    'cross process',
    'cross-process',
    'lomo',
    'lomography',
    'film look',
    'analog film',
    'retro colour',
    'vintage',
    '70s',
    '80s',
  ],
  related: ['addNoise', 'levels', 'chromaticAberration'],
  params: [n('amount', 'Amount', 0, 100, 60, { unit: '%' })],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Punchy, retro film colour with strong contrast.',
  },
  run: (s, _w, _h, p) => {
    const a = num(p, 'amount', 60) / 100;
    const S = (v: number, k: number) => v + (v - v * v) * (2 * v - 1) * -k;
    const lr = new Uint8ClampedArray(256),
      lg = new Uint8ClampedArray(256),
      lb = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) {
      const t = v / 255;
      lr[v] = 255 * (t + (S(t, 1.6) - t) * a);
      lg[v] = 255 * (t + (S(t, 1.2) - t) * a);
      lb[v] = 255 * (t + (0.14 + t * 0.7 - t) * a);
    }
    const out = copyOf(s);
    for (let i = 0; i < s.length; i += 4) {
      out[i] = lr[s[i]];
      out[i + 1] = lg[s[i + 1]];
      out[i + 2] = lb[s[i + 2]];
    }
    return out;
  },
};

export default effect;
