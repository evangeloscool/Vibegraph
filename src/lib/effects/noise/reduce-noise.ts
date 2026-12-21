import { copyOf, guidedRGBA, n, num, type FilterDef } from '../_shared/kit';

/**
 * Reduce Noise: Edge-aware denoise for high-ISO or low-light photos.
 */
const effect: FilterDef = {
  id: 'reduceNoise',
  name: 'Reduce Noise',
  category: 'noise',
  summary: 'Edge-aware denoise for high-ISO or low-light photos.',
  keywords: ['denoise', 'noise reduction', 'reduce noise', 'noisy', 'iso', 'low light', 'clean up grain'],
  related: ['surfaceBlur', 'smartSharpen', 'median'],
  params: [n('strength', 'Strength', 0, 100, 40), n('detail', 'Preserve Detail', 0, 100, 40, { unit: '%' })],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Cleaning up dark, grainy phone and night photos.',
    closeUp: true,
  },
  run: (s, w, h, p, e) => {
    const st = num(p, 'strength', 40);
    if (st <= 0) return copyOf(s);
    const r = Math.max(1, Math.round((1.5 + st / 40) * e.scale));
    const f = guidedRGBA(s, w, h, r, (st * 0.9) ** 2);
    const keep = (num(p, 'detail', 40) / 100) * 0.6;
    for (let i = 0; i < f.length; i += 4) {
      f[i] = f[i] + (s[i] - f[i]) * keep;
      f[i + 1] = f[i + 1] + (s[i + 1] - f[i + 1]) * keep;
      f[i + 2] = f[i + 2] + (s[i + 2] - f[i + 2]) * keep;
    }
    return f;
  },
};

export default effect;
