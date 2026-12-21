import { clamp, n, num, type FilterDef } from '../_shared/kit';

/**
 * Color Halftone: CMY print dots on rotated screens (comic / newspaper print).
 */
const effect: FilterDef = {
  id: 'colorHalftone',
  name: 'Color Halftone',
  category: 'pixelate',
  summary: 'CMY print dots on rotated screens (comic / newspaper print).',
  keywords: ['halftone', 'print', 'newspaper', 'ben-day', 'comic dots', 'risograph'],
  related: ['pointillize', 'posterize', 'cartoon'],
  params: [n('radius', 'Max Dot Radius', 2, 30, 6, { unit: 'px' })],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Comic-book and vintage newspaper print looks.',
  },
  run: (s, w, h, p, e) => {
    const cell = Math.max(3, num(p, 'radius', 6) * 2 * e.scale);
    const angles = [108, 162, 90].map((a) => (a * Math.PI) / 180);
    const COS = angles.map(Math.cos),
      SIN = angles.map(Math.sin);
    const inv = 1 / cell;
    const out = new Uint8ClampedArray(s.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        for (let c = 0; c < 3; c++) {
          const ca = COS[c],
            sa = SIN[c];
          const u = x * ca + y * sa,
            v = -x * sa + y * ca;
          const cu = (Math.floor(u * inv) + 0.5) * cell,
            cv = (Math.floor(v * inv) + 0.5) * cell;
          const sx = clamp(Math.round(cu * ca - cv * sa), 0, w - 1),
            sy = clamp(Math.round(cu * sa + cv * ca), 0, h - 1);
          const ink = 1 - s[(sy * w + sx) * 4 + c] / 255;
          const rad = Math.sqrt(ink) * cell * 0.71;
          const du = u - cu,
            dv = v - cv;
          const d = Math.sqrt(du * du + dv * dv);
          const t = d - rad + 0.5;
          const cov = t <= 0 ? 1 : t >= 1 ? 0 : 1 - t * t * (3 - 2 * t);
          out[o + c] = 255 * (1 - cov);
        }
        out[o + 3] = s[o + 3];
      }
    return out;
  },
};

export default effect;
