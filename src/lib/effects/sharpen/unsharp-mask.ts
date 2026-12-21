import { gaussianF, n, num, type FilterDef } from '../_shared/kit';

/**
 * Unsharp Mask: Classic sharpening: amount, radius and a threshold that protects smooth areas.
 */
const effect: FilterDef = {
  id: 'unsharpMask',
  name: 'Unsharp Mask',
  category: 'sharpen',
  summary: 'Classic sharpening: amount, radius and a threshold that protects smooth areas.',
  keywords: ['sharpen', 'sharp', 'crisp', 'crispy', 'detail', 'unsharp', 'clear', 'focus'],
  related: ['smartSharpen', 'highPass', 'hdrToning'],
  params: [
    n('amount', 'Amount', 0, 300, 80, { unit: '%' }),
    n('radius', 'Radius', 0.5, 20, 1.5, { step: 0.1, unit: 'px' }),
    n('threshold', 'Threshold', 0, 50, 2),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Precise sharpening for print or web, with control over halo size.',
    closeUp: true,
  },
  run: (s, w, h, p, e) => {
    const k = num(p, 'amount', 80) / 100;
    const th = num(p, 'threshold', 2);
    const bl = gaussianF(s, w, h, num(p, 'radius', 1.5) * e.scale);
    const out = new Uint8ClampedArray(s.length);
    for (let i = 0; i < s.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        const d = s[i + c] - bl[i + c];
        out[i + c] = Math.abs(d) > th ? s[i + c] + k * d : s[i + c];
      }
      out[i + 3] = s[i + 3];
    }
    return out;
  },
};

export default effect;
