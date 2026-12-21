import { clamp, luma, n, num, type FilterDef } from '../_shared/kit';

/**
 * Emboss: Raised metal-like relief lit from one direction.
 */
const effect: FilterDef = {
  id: 'emboss',
  name: 'Emboss',
  category: 'stylize',
  summary: 'Raised metal-like relief lit from one direction.',
  keywords: ['emboss', 'relief', 'stamped', 'engraved', 'metal'],
  related: ['findEdges', 'oilPaint', 'highPass'],
  params: [
    n('angle', 'Angle', -180, 180, 135, { unit: '°' }),
    n('height', 'Height', 1, 10, 3, { unit: 'px' }),
    n('amount', 'Amount', 1, 500, 100, { unit: '%' }),
  ],
  handle: { kind: 'dial', angle: 'angle', angleUp: true },
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Metal, coin and stamped-relief textures.',
  },
  run: (s, w, h, p, e) => {
    const a = (num(p, 'angle', 135) * Math.PI) / 180;
    const hh = Math.max(1, num(p, 'height', 3) * e.scale);
    const dx = Math.round(Math.cos(a) * hh),
      dy = Math.round(-Math.sin(a) * hh);
    const k = num(p, 'amount', 100) / 100;
    const out = new Uint8ClampedArray(s.length);
    const L = (x: number, y: number) => {
      const i = (clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)) * 4;
      return luma(s[i], s[i + 1], s[i + 2]);
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const g = 128 + k * (L(x + dx, y + dy) - L(x - dx, y - dy));
        const o = (y * w + x) * 4;
        out[o] = out[o + 1] = out[o + 2] = g;
        out[o + 3] = s[o + 3];
      }
    }
    return out;
  },
};

export default effect;
