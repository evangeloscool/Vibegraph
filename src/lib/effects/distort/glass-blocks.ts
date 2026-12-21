import { n, num, remap, type FilterDef } from '../_shared/kit';

/**
 * Glass Blocks: Seen through a grid of glass bricks.
 */
const effect: FilterDef = {
  id: 'glassBlocks',
  name: 'Glass Blocks',
  category: 'distort',
  summary: 'Seen through a grid of glass bricks.',
  keywords: ['glass', 'glass blocks', 'reeded glass', 'frosted window', 'refraction', 'shower glass'],
  related: ['ripple', 'diffuse', 'crystallize'],
  params: [n('size', 'Block Size', 6, 120, 32, { unit: 'px' }), n('refraction', 'Refraction', 0, 100, 50)],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Bathroom-window and privacy-glass looks.',
  },
  run: (s, w, h, p, e) => {
    const size = Math.max(3, num(p, 'size', 32) * e.scale);
    const k = (num(p, 'refraction', 50) / 100) * 0.9;
    return remap(s, w, h, (x, y, pt) => {
      const fx = (x % size) / size - 0.5,
        fy = (y % size) / size - 0.5;
      pt[0] = x - fx * size * k;
      pt[1] = y - fy * size * k;
    });
  },
};

export default effect;
