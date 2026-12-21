import { copyOf, n, num, remap, type FilterDef } from '../_shared/kit';
import { squareToQuad } from '../_shared/proKit';

/**
 * Perspective Correction: Straightens converging lines: makes leaning buildings stand upright (vertical) or squares up a wall shot from the side (horizontal).
 */
const effect: FilterDef = {
  id: 'perspective',
  name: 'Perspective Correction',
  category: 'retouch',
  summary:
    'Straightens converging lines: makes leaning buildings stand upright (vertical) or squares up a wall shot from the side (horizontal).',
  keywords: [
    'perspective',
    'keystone',
    'upright',
    'architecture',
    'buildings',
    'leaning',
    'converging lines',
    'transform',
    'lens correction',
  ],
  related: ['lensDistortion', 'defringe', 'spherize'],
  params: [n('vertical', 'Vertical', -100, 100, 0), n('horizontal', 'Horizontal', -100, 100, 0)],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Architecture and interiors: upright buildings and square walls, as if shot with a tilt-shift lens.',
    preview: { values: { vertical: 45 }, note: 'Vertical +45 (widens the top)' },
  },
  run: (s, w, h, p) => {
    const a = (num(p, 'vertical', 0) / 100) * 0.3;
    const b = (num(p, 'horizontal', 0) / 100) * 0.3;
    if (!a && !b) return copyOf(s);
    const ap = Math.max(a, 0),
      an = Math.max(-a, 0),
      bp = Math.max(b, 0),
      bn = Math.max(-b, 0);
    const f = squareToQuad([
      [w * ap, h * bp],
      [w - w * ap, h * bn],
      [w - w * an, h - h * bn],
      [w * an, h - h * bp],
    ]);
    return remap(s, w, h, (x, y, pt) => f(x / w, y / h, pt));
  },
};

export default effect;
