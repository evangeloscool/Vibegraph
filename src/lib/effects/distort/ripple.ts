import { choice, n, num, remap, str, type FilterDef } from '../_shared/kit';

/**
 * Ripple: Small regular ripples, like a reflection on water.
 */
const effect: FilterDef = {
  id: 'ripple',
  name: 'Ripple',
  category: 'distort',
  summary: 'Small regular ripples, like a reflection on water.',
  keywords: ['ripple', 'water', 'reflection', 'pond', 'rippled glass'],
  related: ['wave', 'glassBlocks', 'twirl'],
  params: [
    n('amount', 'Amount', -999, 999, 150, { unit: '%' }),
    choice(
      'size',
      'Size',
      [
        ['small', 'Small'],
        ['medium', 'Medium'],
        ['large', 'Large'],
      ],
      'medium',
    ),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Water reflections and puddle ripples.',
  },
  run: (s, w, h, p, e) => {
    const len = ({ small: 8, medium: 16, large: 32 } as Record<string, number>)[str(p, 'size', 'medium')] * e.scale;
    const amp = ((num(p, 'amount', 150) / 100) * len) / 8;
    return remap(s, w, h, (x, y, pt) => {
      pt[0] = x + amp * Math.sin((Math.PI * 2 * y) / len);
      pt[1] = y + amp * Math.sin((Math.PI * 2 * x) / len);
    });
  },
};

export default effect;
