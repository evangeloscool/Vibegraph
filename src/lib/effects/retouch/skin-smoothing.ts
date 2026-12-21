import {
  choice,
  copyOf,
  gaussianF,
  gaussianPlane,
  guidedRGBA,
  luma,
  n,
  num,
  smooth,
  str,
  type FilterDef,
} from '../_shared/kit';

/**
 * Skin Smoothing: Frequency-separation retouch: evens out skin tone and blemishes while keeping a chosen amount of pore texture. Only skin tones are touched.
 */
const effect: FilterDef = {
  id: 'skinSmoothing',
  name: 'Skin Smoothing',
  category: 'retouch',
  summary:
    'Frequency-separation retouch: evens out skin tone and blemishes while keeping a chosen amount of pore texture. Only skin tones are touched.',
  keywords: ['skin', 'smooth', 'retouch', 'beauty', 'portrait', 'blemish', 'frequency separation', 'airbrush', 'face'],
  related: ['surfaceBlur', 'reduceNoise', 'bloom'],
  params: [
    n('amount', 'Amount', 0, 100, 60, { unit: '%' }),
    n('radius', 'Smoothness', 2, 30, 8, { unit: 'px' }),
    n('texture', 'Keep Texture', 0, 100, 35, { unit: '%' }),
    choice(
      'area',
      'Apply To',
      [
        ['skin', 'Skin tones only'],
        ['all', 'Whole image'],
      ],
      'skin',
    ),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Portrait retouching that keeps skin looking like skin, not plastic.',
    preview: { values: { amount: 85 }, note: 'Amount 85%, texture 35%' },
    closeUp: true,
  },
  run: (s, w, h, p, e) => {
    const amount = num(p, 'amount', 60) / 100;
    if (amount <= 0) return copyOf(s);
    const r = Math.max(1, Math.round(num(p, 'radius', 8) * e.scale));
    const keep = num(p, 'texture', 35) / 100;
    const base = guidedRGBA(s, w, h, r, 600);
    const fine = gaussianF(s, w, h, Math.max(0.6, 0.9 * e.scale));
    const N = w * h;
    let mask: Float32Array | null = null;
    if (str(p, 'area', 'skin') === 'skin') {
      mask = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const o = i * 4;
        const R = s[o],
          G = s[o + 1],
          B = s[o + 2];
        const Yv = luma(R, G, B);
        const cb = 128 - 0.168736 * R - 0.331264 * G + 0.5 * B;
        const cr = 128 + 0.5 * R - 0.418688 * G - 0.081312 * B;
        mask[i] =
          smooth((cr - 128) / 10) *
          (1 - smooth((cr - 178) / 8)) *
          smooth((cb - 77) / 8) *
          (1 - smooth((cb - 130) / 8)) *
          smooth((Yv - 35) / 25);
      }
      mask = gaussianPlane(mask, w, h, 2 * e.scale);
    }
    const out = copyOf(s);
    for (let i = 0; i < N; i++) {
      const o = i * 4;
      const m = amount * (mask ? Math.min(1, mask[i] * 1.4) : 1);
      if (m <= 0.002) continue;
      for (let c = 0; c < 3; c++) {
        const v = base[o + c] + (s[o + c] - fine[o + c]) * keep;
        out[o + c] = s[o + c] + (v - s[o + c]) * m;
      }
    }
    return out;
  },
};

export default effect;
