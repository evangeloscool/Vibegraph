import { choice, clamp, gaussianF, n, num, str, type FilterDef } from '../_shared/kit';

/**
 * High Pass Detail: High-pass detail layer blended in Overlay for punchy micro-contrast.
 */
const effect: FilterDef = {
  id: 'highPass',
  name: 'High Pass Detail',
  category: 'sharpen',
  summary: 'High-pass detail layer blended in Overlay for punchy micro-contrast.',
  keywords: ['high pass', 'micro contrast', 'punchy', 'texture', 'gritty', 'pop'],
  related: ['unsharpMask', 'hdrToning', 'smartSharpen'],
  params: [
    n('radius', 'Radius', 0.5, 60, 6, { step: 0.5, unit: 'px' }),
    choice(
      'blend',
      'Blend',
      [
        ['overlay', 'Overlay'],
        ['softLight', 'Soft Light'],
        ['gray', 'Gray Map'],
      ],
      'overlay',
    ),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Crisp, punchy micro-contrast on architecture, products and textures.',
    closeUp: true,
  },
  run: (s, w, h, p, e) => {
    const bl = gaussianF(s, w, h, num(p, 'radius', 6) * e.scale);
    const mode = str(p, 'blend', 'overlay');
    const out = new Uint8ClampedArray(s.length);
    for (let i = 0; i < s.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        const hp = clamp(128 + (s[i + c] - bl[i + c]), 0, 255) / 255;
        const a = s[i + c] / 255;
        let v: number;
        if (mode === 'gray') v = hp;
        else if (mode === 'softLight')
          v = hp < 0.5 ? a - (1 - 2 * hp) * a * (1 - a) : a + (2 * hp - 1) * (Math.sqrt(a) - a);
        else v = a < 0.5 ? 2 * a * hp : 1 - 2 * (1 - a) * (1 - hp);
        out[i + c] = v * 255;
      }
      out[i + 3] = s[i + 3];
    }
    return out;
  },
};

export default effect;
