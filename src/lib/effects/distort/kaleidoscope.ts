import { n, num, remap, type FilterDef } from '../_shared/kit';
import { reflect } from '../_shared/proKit';

/**
 * Kaleidoscope: Mirrors a wedge of the photo around the centre into a symmetrical kaleidoscope pattern.
 */
const effect: FilterDef = {
  id: 'kaleidoscope',
  name: 'Kaleidoscope',
  category: 'distort',
  summary: 'Mirrors a wedge of the photo around the centre into a symmetrical kaleidoscope pattern.',
  keywords: ['kaleidoscope', 'mandala', 'symmetry', 'mirror', 'psychedelic', 'pattern'],
  related: ['mirror', 'twirl', 'polar'],
  params: [
    n('segments', 'Segments', 3, 16, 6),
    n('angle', 'Angle', 0, 360, 0, { unit: '°' }),
    n('zoom', 'Zoom', 50, 200, 100, { unit: '%' }),
    n('cx', 'Centre X', 0, 100, 50, { unit: '%' }),
    n('cy', 'Centre Y', 0, 100, 50, { unit: '%' }),
  ],
  handle: { x: 'cx', y: 'cy', angle: 'angle' },
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Mandalas, abstract patterns and psychedelic backgrounds.',
    preview: { values: { segments: 6, angle: 75 }, note: '6 segments' },
  },
  run: (s, w, h, p) => {
    const segs = Math.round(num(p, 'segments', 6));
    const ang = (num(p, 'angle', 0) * Math.PI) / 180;
    const zoom = num(p, 'zoom', 100) / 100;
    const wedge = (Math.PI * 2) / segs;
    const cx = (w * num(p, 'cx', 50)) / 100,
      cy = (h * num(p, 'cy', 50)) / 100;
    return remap(s, w, h, (x, y, pt) => {
      const dx = x - cx,
        dy = y - cy;
      const r = Math.hypot(dx, dy) / zoom;
      let t = Math.atan2(dy, dx) - ang;
      t = ((t % wedge) + wedge) % wedge;
      if (t > wedge / 2) t = wedge - t;
      const a = t + ang;
      pt[0] = reflect(cx + r * Math.cos(a), w);
      pt[1] = reflect(cy + r * Math.sin(a), h);
    });
  },
};

export default effect;
