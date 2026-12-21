import { clamp, gaussianF, n, num, type FilterDef } from '../_shared/kit';

/**
 * Smart Sharpen: Sharpening that leaves noise-level detail alone.
 */
const effect: FilterDef = {
  id: 'smartSharpen',
  name: 'Smart Sharpen',
  category: 'sharpen',
  summary: 'Sharpening that leaves noise-level detail alone.',
  keywords: ['smart sharpen', 'sharpen noise', 'enhance detail', 'clarity', 'texture'],
  related: ['unsharpMask', 'reduceNoise', 'highPass'],
  params: [
    n('amount', 'Amount', 0, 300, 120, { unit: '%' }),
    n('radius', 'Radius', 0.5, 10, 1, { step: 0.1, unit: 'px' }),
    n('reduceNoise', 'Reduce Noise', 0, 100, 30, { unit: '%' }),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Sharpening noisy or high-ISO photos without making the noise worse.',
    closeUp: true,
  },
  run: (s, w, h, p, e) => {
    const k = num(p, 'amount', 120) / 100;
    const nr = clamp(num(p, 'reduceNoise', 30) / 100, 0, 1);
    const floor2 = (nr * 9) ** 2; // noise floor up to ~9 levels of 255
    const bl = gaussianF(s, w, h, num(p, 'radius', 1) * e.scale);
    const out = new Uint8ClampedArray(s.length);
    for (let i = 0; i < s.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        const d = s[i + c] - bl[i + c];
        // Wiener-style shrink: differences far below the noise floor are dropped.
        const keep = nr > 0 ? (d * d) / (d * d + floor2) : 1;
        out[i + c] = s[i + c] + k * d * keep;
      }
      out[i + 3] = s[i + 3];
    }
    return out;
  },
};

export default effect;
