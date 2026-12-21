import { guidedRGBA, n, num, type FilterDef } from '../_shared/kit';

/**
 * Surface Blur: Edge-preserving smoothing: smooths skin and flat surfaces, keeps edges sharp.
 */
const effect: FilterDef = {
  id: 'surfaceBlur',
  name: 'Surface Blur',
  category: 'blur',
  summary: 'Edge-preserving smoothing: smooths skin and flat surfaces, keeps edges sharp.',
  keywords: ['skin', 'smooth', 'smoothing', 'retouch', 'airbrush', 'beauty', 'flawless', 'surface', 'plastic'],
  related: ['reduceNoise', 'unsharpMask', 'bloom'],
  params: [n('radius', 'Radius', 1, 20, 5, { unit: 'px' }), n('threshold', 'Threshold', 1, 100, 18)],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Smoothing skin, walls and skies while keeping edges and eyes sharp.',
    closeUp: true,
  },
  run: (s, w, h, p, e) => {
    const r = Math.max(1, Math.round(num(p, 'radius', 5) * e.scale));
    const t = num(p, 'threshold', 18) * 1.6;
    return guidedRGBA(s, w, h, r, t * t);
  },
};

export default effect;
