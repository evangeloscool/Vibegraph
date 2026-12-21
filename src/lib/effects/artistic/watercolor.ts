import { clamp, hash01, kuwahara, n, num, sobelLuma, type FilterDef } from '../_shared/kit';

/**
 * Watercolor: Soft washes with pooled pigment at the edges and a light paper texture.
 */
const effect: FilterDef = {
  id: 'watercolor',
  name: 'Watercolor',
  category: 'artistic',
  summary: 'Soft washes with pooled pigment at the edges and a light paper texture.',
  keywords: ['watercolor', 'watercolour', 'aquarelle', 'wash', 'paper', 'illustration'],
  related: ['oilPaint', 'pencilSketch', 'cartoon'],
  params: [
    n('smooth', 'Wash Size', 1, 10, 4, { unit: 'px' }),
    n('edges', 'Edge Pigment', 0, 100, 45),
    n('paper', 'Paper Texture', 0, 100, 30),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Soft painted looks for cards, posters and travel photos.',
  },
  run: (s, w, h, p, e) => {
    const k = kuwahara(s, w, h, clamp(Math.round(num(p, 'smooth', 4) * e.scale), 1, 24));
    const E = sobelLuma(k, w, h);
    const ek = num(p, 'edges', 45) / 100;
    const pk = num(p, 'paper', 30) / 100;
    const cell = Math.max(2, Math.round(3 * e.scale));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const dark = 1 - Math.min(0.55, (E[y * w + x] / 255) * 2.2 * ek);
        const paper = 1 - pk * 0.08 * hash01((x / cell) | 0, (y / cell) | 0, 3, e.seed);
        const lift = 18 * pk;
        k[i] = (k[i] * dark + lift) * paper;
        k[i + 1] = (k[i + 1] * dark + lift) * paper;
        k[i + 2] = (k[i + 2] * dark + lift) * paper;
      }
    }
    return k;
  },
};

export default effect;
