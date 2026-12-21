import { color, copyOf, hexToRgb, n, num, str, type FilterDef } from '../_shared/kit';

/**
 * Spotlight: Lighting Effects spotlight: brightens a pool of light and darkens the rest.
 */
const effect: FilterDef = {
  id: 'spotlight',
  name: 'Spotlight',
  category: 'light',
  summary: 'Lighting Effects spotlight: brightens a pool of light and darkens the rest.',
  keywords: ['spotlight', 'spot light', 'lighting effects', 'stage light', 'focus light', 'dramatic light', 'theatre'],
  related: ['bloom', 'lensFlare', 'hdrToning'],
  params: [
    n('x', 'Centre X', 0, 100, 50, { unit: '%' }),
    n('y', 'Centre Y', 0, 100, 45, { unit: '%' }),
    n('radius', 'Radius', 5, 100, 40, { unit: '%' }),
    n('intensity', 'Intensity', 0, 100, 60),
    color('color', 'Light Colour', '#fff1db'),
  ],
  handle: { x: 'x', y: 'y', size: 'radius', sizeBase: 'long' },
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Stage lighting and drawing attention to a subject.',
  },
  run: (s, w, h, p) => {
    const cx = (w * num(p, 'x', 50)) / 100,
      cy = (h * num(p, 'y', 45)) / 100;
    const R = (Math.max(w, h) * num(p, 'radius', 40)) / 100;
    const it = num(p, 'intensity', 60) / 100;
    const [cr, cg, cb] = hexToRgb(str(p, 'color', '#fff1db'));
    const out = copyOf(s);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x - cx, y - cy) / Math.max(1, R);
        const light = Math.exp(-d * d * 1.6);
        const amb = 1 - it * 0.78;
        const k = amb + (1 - amb + it * 0.25) * light;
        const o = (y * w + x) * 4;
        out[o] = s[o] * k * ((cr / 255) * light + (1 - light));
        out[o + 1] = s[o + 1] * k * ((cg / 255) * light + (1 - light));
        out[o + 2] = s[o + 2] * k * ((cb / 255) * light + (1 - light));
      }
    return out;
  },
};

export default effect;
