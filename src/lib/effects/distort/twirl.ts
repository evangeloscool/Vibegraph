import { n, num, remap, type FilterDef } from '../_shared/kit';

/**
 * Twirl: Swirls the image around its centre (strongest at the middle).
 */
const effect: FilterDef = {
  id: 'twirl',
  name: 'Twirl',
  category: 'distort',
  summary: 'Swirls the image around its centre (strongest at the middle).',
  keywords: ['twirl', 'swirl', 'vortex', 'whirlpool', 'spiral'],
  related: ['pinch', 'spherize', 'radialBlur'],
  params: [
    n('angle', 'Angle', -720, 720, 120, { unit: '°' }),
    n('cx', 'Centre X', 0, 100, 50, { unit: '%' }),
    n('cy', 'Centre Y', 0, 100, 50, { unit: '%' }),
    n('radius', 'Size', 5, 100, 50, { unit: '%' }),
  ],
  handle: { x: 'cx', y: 'cy', size: 'radius', sizeBase: 'long' },
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Whirlpools, hypnotic swirls and fun distortions.',
  },
  run: (s, w, h, p) => {
    // centre and radius (% of the long side) can be dragged on the photo
    const cx = (w * num(p, 'cx', 50)) / 100,
      cy = (h * num(p, 'cy', 50)) / 100;
    const hx = (Math.max(w, h) * num(p, 'radius', 50)) / 100,
      hy = hx;
    const a = (num(p, 'angle', 120) * Math.PI) / 180;
    return remap(s, w, h, (x, y, pt) => {
      const u = (x - cx) / hx,
        v = (y - cy) / hy;
      const r = Math.sqrt(u * u + v * v);
      if (r >= 1) {
        pt[0] = x;
        pt[1] = y;
        return;
      }
      const t = a * (1 - r),
        si = Math.sin(t),
        co = Math.cos(t);
      pt[0] = cx + (u * co - v * si) * hx;
      pt[1] = cy + (u * si + v * co) * hy;
    });
  },
};

export default effect;
