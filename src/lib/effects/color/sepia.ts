import { copyOf, n, num, type FilterDef } from '../_shared/kit';

/**
 * Sepia: Warm brown antique toning.
 */
const effect: FilterDef = {
  id: 'sepia',
  name: 'Sepia',
  category: 'color',
  summary: 'Warm brown antique toning.',
  keywords: ['sepia', 'antique', 'old photo', 'vintage brown', 'old-timey', '1920s', 'aged'],
  related: ['addNoise', 'blackWhite', 'photoFilter'],
  params: [n('amount', 'Amount', 0, 100, 80, { unit: '%' })],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Antique, old-photo looks.',
  },
  run: (s, _w, _h, p) => {
    const a = num(p, 'amount', 80) / 100;
    const out = copyOf(s);
    for (let i = 0; i < s.length; i += 4) {
      const r = s[i],
        g = s[i + 1],
        b = s[i + 2];
      out[i] = r + (0.393 * r + 0.769 * g + 0.189 * b - r) * a;
      out[i + 1] = g + (0.349 * r + 0.686 * g + 0.168 * b - g) * a;
      out[i + 2] = b + (0.272 * r + 0.534 * g + 0.131 * b - b) * a;
    }
    return out;
  },
};

export default effect;
