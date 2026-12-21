import { n, num, remap, type FilterDef } from '../_shared/kit';

/**
 * Lens Distortion: Barrel (+) or pincushion (−) lens distortion, auto-scaled so corners stay filled.
 */
const effect: FilterDef = {
  id: 'lensDistortion',
  name: 'Lens Distortion',
  category: 'distort',
  summary: 'Barrel (+) or pincushion (−) lens distortion, auto-scaled so corners stay filled.',
  keywords: ['lens distortion', 'barrel', 'pincushion', 'wide angle', 'gopro', 'action cam', 'lens correction'],
  related: ['chromaticAberration', 'spherize', 'pinch'],
  params: [n('amount', 'Amount', -100, 100, 25, { unit: '%' })],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Adding a fisheye bulge, or correcting a pinched wide-angle lens.',
  },
  run: (s, w, h, p) => {
    const k = (num(p, 'amount', 25) / 100) * 0.45;
    const cx = w / 2,
      cy = h / 2,
      R = Math.hypot(cx, cy);
    const norm = k >= 0 ? 1 / (1 + k) : 1;
    return remap(s, w, h, (x, y, pt) => {
      const dx = (x - cx) / R,
        dy = (y - cy) / R;
      const f = (1 + k * (dx * dx + dy * dy)) * norm;
      pt[0] = cx + dx * f * R;
      pt[1] = cy + dy * f * R;
    });
  },
};

export default effect;
