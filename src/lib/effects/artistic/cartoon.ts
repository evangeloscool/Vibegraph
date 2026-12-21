import { guidedRGBA, n, num, smooth, sobelLuma, type FilterDef } from '../_shared/kit';

/**
 * Cartoon: Flat posterised colour with inked outlines (comic / cel-shaded look).
 */
const effect: FilterDef = {
  id: 'cartoon',
  name: 'Cartoon',
  category: 'artistic',
  summary: 'Flat posterised colour with inked outlines (comic / cel-shaded look).',
  keywords: ['cartoon', 'comic', 'anime', 'cel', 'toon', 'illustrated', 'pop art', 'animated'],
  related: ['posterize', 'oilPaint', 'pencilSketch'],
  params: [
    n('levels', 'Colour Levels', 2, 12, 6),
    n('edges', 'Ink Lines', 0, 100, 60),
    n('smooth', 'Smoothing', 1, 8, 3, { unit: 'px' }),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Comic-book and cel-shaded looks.',
  },
  run: (s, w, h, p, e) => {
    const r = Math.max(1, Math.round(num(p, 'smooth', 3) * e.scale));
    const sm = guidedRGBA(s, w, h, r, 900);
    const L = Math.max(2, Math.round(num(p, 'levels', 6)));
    const E = sobelLuma(sm, w, h);
    const ek = num(p, 'edges', 60) / 100;
    const thr = 40 - ek * 28;
    const out = new Uint8ClampedArray(s.length);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      const ink = ek > 0 ? 1 - smooth((E[i] - thr) / 18) * Math.min(1, ek * 1.4) : 1;
      for (let c = 0; c < 3; c++) out[o + c] = (Math.round((sm[o + c] / 255) * (L - 1)) / (L - 1)) * 255 * ink;
      out[o + 3] = s[o + 3];
    }
    return out;
  },
};

export default effect;
