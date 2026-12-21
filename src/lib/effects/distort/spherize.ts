import { clamp, n, num, remap, type FilterDef } from '../_shared/kit';

/**
 * Spherize: Wraps the image around a sphere (fisheye bulge) or pulls it in.
 */
const effect: FilterDef = {
  id: 'spherize',
  name: 'Spherize',
  category: 'distort',
  summary: 'Wraps the image around a sphere (fisheye bulge) or pulls it in.',
  keywords: ['spherize', 'sphere', 'fisheye', 'fish eye', 'globe', 'bubble', 'magnify'],
  related: ['pinch', 'lensDistortion', 'twirl'],
  params: [
    n('amount', 'Amount', -100, 100, 60, { unit: '%' }),
    n('cx', 'Centre X', 0, 100, 50, { unit: '%' }),
    n('cy', 'Centre Y', 0, 100, 50, { unit: '%' }),
    n('radius', 'Size', 5, 100, 50, { unit: '%' }),
  ],
  handle: { x: 'cx', y: 'cy', size: 'radius', sizeBase: 'long' },
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Fisheye bulges and crystal-ball looks.',
  },
  run: (s, w, h, p) => {
    // centre and radius (% of the long side) can be dragged on the photo
    const cx = (w * num(p, 'cx', 50)) / 100,
      cy = (h * num(p, 'cy', 50)) / 100;
    const hx = (Math.max(w, h) * num(p, 'radius', 50)) / 100,
      hy = hx;
    const a = clamp(num(p, 'amount', 60) / 100, -1, 1);
    return remap(s, w, h, (x, y, pt) => {
      const u = (x - cx) / hx,
        v = (y - cy) / hy;
      const r = Math.sqrt(u * u + v * v);
      if (r >= 1 || r <= 0) {
        pt[0] = x;
        pt[1] = y;
        return;
      }
      const target = a >= 0 ? (Math.asin(r) * 2) / Math.PI : Math.sin(r * Math.PI * 0.5);
      const k = (r + Math.abs(a) * (target - r)) / r;
      pt[0] = cx + u * k * hx;
      pt[1] = cy + v * k * hy;
    });
  },
};

export default effect;
