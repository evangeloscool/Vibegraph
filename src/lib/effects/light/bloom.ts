import { copyOf, gaussianF, luma, n, num, screenBlend, smooth, type FilterDef } from '../_shared/kit';

/**
 * Bloom / Glow: Bright areas bleed soft light (dreamy, ethereal glow).
 */
const effect: FilterDef = {
  id: 'bloom',
  name: 'Bloom / Glow',
  category: 'light',
  summary: 'Bright areas bleed soft light (dreamy, ethereal glow).',
  keywords: ['bloom', 'glow', 'glowing', 'dreamy', 'ethereal', 'soft glow', 'orton', 'angelic', 'magical'],
  related: ['lightLeak', 'sunRays', 'surfaceBlur'],
  params: [
    n('threshold', 'Threshold', 0, 250, 170),
    n('radius', 'Radius', 2, 80, 22, { unit: 'px' }),
    n('strength', 'Strength', 0, 200, 70, { unit: '%' }),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Dreamy, ethereal glows around lights and bright skin.',
  },
  run: (s, w, h, p, e) => {
    const th = num(p, 'threshold', 170);
    const st = num(p, 'strength', 70) / 100;
    const bright = new Float32Array(s.length);
    for (let i = 0; i < s.length; i += 4) {
      const l = luma(s[i], s[i + 1], s[i + 2]);
      const k = smooth((l - th) / Math.max(8, 255 - th));
      bright[i] = s[i] * k;
      bright[i + 1] = s[i + 1] * k;
      bright[i + 2] = s[i + 2] * k;
    }
    const bl = gaussianF(bright, w, h, num(p, 'radius', 22) * e.scale);
    const out = copyOf(s);
    for (let i = 0; i < s.length; i += 4) {
      out[i] = screenBlend(s[i], Math.min(255, bl[i] * st));
      out[i + 1] = screenBlend(s[i + 1], Math.min(255, bl[i + 1] * st));
      out[i + 2] = screenBlend(s[i + 2], Math.min(255, bl[i + 2] * st));
    }
    return out;
  },
};

export default effect;
