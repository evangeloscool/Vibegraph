import { clamp, medianRGBA, n, num, type FilterDef } from '../_shared/kit';

/**
 * Dust & Scratches: Replaces only pixels that differ strongly from their neighbourhood median.
 */
const effect: FilterDef = {
  id: 'dustScratches',
  name: 'Dust & Scratches',
  category: 'noise',
  summary: 'Replaces only pixels that differ strongly from their neighbourhood median.',
  keywords: ['dust', 'scratches', 'specks', 'old photo repair', 'restore', 'spots'],
  related: ['median', 'reduceNoise', 'surfaceBlur'],
  params: [n('radius', 'Radius', 1, 10, 2, { unit: 'px' }), n('threshold', 'Threshold', 0, 128, 18)],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Cleaning dust and scratches from scanned prints and film.',
    closeUp: true,
  },
  run: (s, w, h, p, e) =>
    medianRGBA(s, w, h, clamp(Math.round(num(p, 'radius', 2) * e.scale), 1, 24), num(p, 'threshold', 18)),
};

export default effect;
