import { choice, remap, str, type FilterDef } from '../_shared/kit';

/**
 * Polar Coordinates: Rectangular to polar (tiny planet) or back.
 */
const effect: FilterDef = {
  id: 'polar',
  name: 'Polar Coordinates',
  category: 'distort',
  summary: 'Rectangular to polar (tiny planet) or back.',
  keywords: ['polar', 'tiny planet', 'little planet', 'circular', 'globe panorama'],
  related: ['twirl', 'spherize', 'pinch'],
  params: [
    choice(
      'mode',
      'Mode',
      [
        ['toPolar', 'Rect → Polar (tiny planet)'],
        ['toRect', 'Polar → Rect'],
      ],
      'toPolar',
    ),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Tiny-planet images from landscapes and panoramas.',
  },
  run: (s, w, h, p) => {
    const toPolar = str(p, 'mode', 'toPolar') === 'toPolar';
    const cx = w / 2,
      cy = h / 2,
      rmax = Math.min(w, h) / 2;
    return remap(s, w, h, (x, y, pt) => {
      if (toPolar) {
        const dx = x - cx,
          dy = y - cy;
        let th = Math.atan2(-dx, -dy);
        if (th <= 0) th += Math.PI * 2;
        pt[0] = (th / (Math.PI * 2)) * w;
        pt[1] = h - (Math.sqrt(dx * dx + dy * dy) / rmax) * h;
      } else {
        const th = (x / w) * Math.PI * 2;
        const r = ((h - y) / h) * rmax;
        pt[0] = cx - r * Math.sin(th);
        pt[1] = cy - r * Math.cos(th);
      }
    });
  },
};

export default effect;
