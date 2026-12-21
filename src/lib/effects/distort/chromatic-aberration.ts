import { n, num, sampleBilinear, type FilterDef } from '../_shared/kit';

/**
 * Chromatic Aberration: Red/blue colour fringing towards the corners, like a cheap lens.
 */
const effect: FilterDef = {
  id: 'chromaticAberration',
  name: 'Chromatic Aberration',
  category: 'distort',
  summary: 'Red/blue colour fringing towards the corners, like a cheap lens.',
  keywords: ['chromatic aberration', 'color fringe', 'colour fringe', 'rgb split', 'lens fringe', 'vhs', 'retro lens'],
  related: ['glitch', 'lensDistortion', 'addNoise'],
  params: [n('amount', 'Amount', 0, 30, 5, { unit: 'px' })],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Lo-fi lens and analogue camera looks.',
  },
  run: (s, w, h, p, e) => {
    const amt = num(p, 'amount', 5) * e.scale;
    const cx = w / 2,
      cy = h / 2,
      R = Math.hypot(cx, cy);
    const k = amt / R;
    const out = new Uint8ClampedArray(s.length);
    const tmp = new Float32Array(4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const dx = x + 0.5 - cx,
          dy = y + 0.5 - cy;
        sampleBilinear(s, w, h, cx + dx * (1 - k), cy + dy * (1 - k), tmp, 0);
        out[o] = tmp[0];
        out[o + 1] = s[o + 1];
        sampleBilinear(s, w, h, cx + dx * (1 + k), cy + dy * (1 + k), tmp, 0);
        out[o + 2] = tmp[2];
        out[o + 3] = s[o + 3];
      }
    return out;
  },
};

export default effect;
