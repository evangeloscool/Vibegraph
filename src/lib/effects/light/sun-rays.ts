import { clamp, color, copyOf, hexToRgb, luma, n, num, screenBlend, smooth, str, type FilterDef } from '../_shared/kit';

/**
 * Sun Rays: Volumetric god rays streaming from a light source.
 */
const effect: FilterDef = {
  id: 'sunRays',
  name: 'Sun Rays',
  category: 'light',
  summary: 'Volumetric god rays streaming from a light source.',
  keywords: ['sun rays', 'god rays', 'light rays', 'crepuscular', 'volumetric', 'beams', 'sunbeams', 'heavenly'],
  related: ['lensFlare', 'bloom', 'fog'],
  params: [
    n('x', 'Source X', 0, 100, 70, { unit: '%' }),
    n('y', 'Source Y', 0, 100, 12, { unit: '%' }),
    n('strength', 'Strength', 0, 100, 55),
    n('length', 'Ray Length', 5, 100, 45),
    color('color', 'Colour', '#ffe2a8'),
  ],
  handle: { x: 'x', y: 'y' },
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'God rays through trees, windows or clouds.',
  },
  run: (s, w, h, p) => {
    const sx = (w * num(p, 'x', 70)) / 100,
      sy = (h * num(p, 'y', 12)) / 100;
    const st = num(p, 'strength', 55) / 100;
    const len = num(p, 'length', 45) / 100;
    const [cr, cg, cb] = hexToRgb(str(p, 'color', '#ffe2a8'));
    const N = w * h;
    const B = new Float32Array(N);
    for (let i = 0; i < N; i++) B[i] = smooth((luma(s[i * 4], s[i * 4 + 1], s[i * 4 + 2]) - 150) / 90);
    const S = 16;
    const out = copyOf(s);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let acc = 0,
          wsum = 0;
        for (let i = 0; i < S; i++) {
          const t = (i / S) * len;
          const px = clamp(Math.round(x + (sx - x) * t), 0, w - 1),
            py = clamp(Math.round(y + (sy - y) * t), 0, h - 1);
          const wt = 1 - i / S;
          acc += B[py * w + px] * wt;
          wsum += wt;
        }
        const ray = (acc / wsum) * st * 1.4;
        const o = (y * w + x) * 4;
        out[o] = screenBlend(s[o], Math.min(255, ray * cr));
        out[o + 1] = screenBlend(s[o + 1], Math.min(255, ray * cg));
        out[o + 2] = screenBlend(s[o + 2], Math.min(255, ray * cb));
      }
    return out;
  },
};

export default effect;
