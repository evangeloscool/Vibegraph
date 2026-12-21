import { clamp, medianRGBA, n, num, type FilterDef } from '../_shared/kit';

/**
 * Median: Median filter: removes speckles and flattens texture.
 */
const effect: FilterDef = {
  id: 'median',
  name: 'Median',
  category: 'noise',
  summary: 'Median filter: removes speckles and flattens texture.',
  keywords: ['median', 'speckle', 'salt and pepper', 'flatten'],
  related: ['dustScratches', 'reduceNoise', 'watercolor'],
  params: [n('radius', 'Radius', 1, 10, 2, { unit: 'px' })],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Removing salt-and-pepper speckles and flattening fine texture.',
    closeUp: true,
  },
  run: (s, w, h, p, e) => medianRGBA(s, w, h, clamp(Math.round(num(p, 'radius', 2) * e.scale), 1, 24)),
};

export default effect;
