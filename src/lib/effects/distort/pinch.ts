import { clamp, n, num, remap, type FilterDef } from '../_shared/kit';

/**
 * Pinch: Squeezes the centre inward (+) or bulges it out (−).
 */
const effect: FilterDef = {
  id: 'pinch',
  name: 'Pinch',
  category: 'distort',
  summary: 'Squeezes the centre inward (+) or bulges it out (−).',
  keywords: ['pinch', 'squeeze', 'bulge', 'bloat'],
  related: ['spherize', 'twirl', 'lensDistortion'],
  params: [
    n('amount', 'Amount', -100, 100, 50, { unit: '%' }),
    n('cx', 'Centre X', 0, 100, 50, { unit: '%' }),
    n('cy', 'Centre Y', 0, 100, 50, { unit: '%' }),
    n('radius', 'Size', 5, 100, 50, { unit: '%' }),
  ],
  handle: { x: 'cx', y: 'cy', size: 'radius', sizeBase: 'long' },
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Caricature-style squeezes and bulges.',
  },
  run: (s, w, h, p) => {
    // centre and radius (% of the long side) can be dragged on the photo
    const cx = (w * num(p, 'cx', 50)) / 100,
      cy = (h * num(p, 'cy', 50)) / 100;
    const hx = (Math.max(w, h) * num(p, 'radius', 50)) / 100,
      hy = hx;
    const a = clamp(num(p, 'amount', 50) / 100, -1, 1);
    return remap(s, w, h, (x, y, pt) => {
      const u = (x - cx) / hx,
        v = (y - cy) / hy;
      const r = Math.sqrt(u * u + v * v);
      if (r >= 1 || r <= 0) {
        pt[0] = x;
        pt[1] = y;
        return;
      }
      const k = Math.pow(r, 1 - a * 0.5) / r;
      pt[0] = cx + u * k * hx;
      pt[1] = cy + v * k * hy;
    });
  },
};

export default effect;
