import { clamp, kuwahara, luma, n, num, type FilterDef } from '../_shared/kit';

/**
 * Oil Paint: Painterly brush clumps (Kuwahara) with optional brush-relief lighting.
 */
const effect: FilterDef = {
  id: 'oilPaint',
  name: 'Oil Paint',
  category: 'artistic',
  summary: 'Painterly brush clumps (Kuwahara) with optional brush-relief lighting.',
  keywords: ['oil', 'paint', 'painting', 'painterly', 'canvas', 'brush', 'artwork', 'impressionist'],
  related: ['watercolor', 'cartoon', 'emboss'],
  params: [n('radius', 'Brush Size', 1, 12, 4, { unit: 'px' }), n('relief', 'Brush Relief', 0, 100, 25)],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Turning portraits and landscapes into oil paintings.',
  },
  run: (s, w, h, p, e) => {
    const r = clamp(Math.round(num(p, 'radius', 4) * e.scale), 1, 30);
    const k = kuwahara(s, w, h, r);
    const rel = num(p, 'relief', 25) / 100;
    if (rel <= 0) return k;
    const E = new Float32Array(w * h);
    for (let i = 0; i < E.length; i++) E[i] = luma(k[i * 4], k[i * 4 + 1], k[i * 4 + 2]);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const a = E[clamp(y - 1, 0, h - 1) * w + clamp(x - 1, 0, w - 1)];
        const b = E[clamp(y + 1, 0, h - 1) * w + clamp(x + 1, 0, w - 1)];
        const d = (a - b) * rel * 0.6;
        const i = (y * w + x) * 4;
        k[i] += d;
        k[i + 1] += d;
        k[i + 2] += d;
      }
    }
    return k;
  },
};

export default effect;
