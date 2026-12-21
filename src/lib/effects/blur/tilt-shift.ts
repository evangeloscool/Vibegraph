import { gaussianPix, luma, n, num, smooth, type FilterDef } from '../_shared/kit';

/**
 * Tilt-Shift: Sharp horizontal focus band with blur above and below; the miniature/toy look.
 */
const effect: FilterDef = {
  id: 'tiltShift',
  name: 'Tilt-Shift',
  category: 'blur',
  summary: 'Sharp horizontal focus band with blur above and below; the miniature/toy look.',
  keywords: ['tilt', 'tilt-shift', 'miniature', 'toy', 'diorama', 'focus band'],
  related: ['gaussianBlur', 'vibranceBoost', 'radialBlur'],
  params: [
    n('focus', 'Focus Line', 0, 100, 55, { unit: '%' }),
    n('band', 'Sharp Band', 5, 80, 22, { unit: '%' }),
    n('blur', 'Blur', 0, 40, 10, { unit: 'px' }),
    n('saturation', 'Toy Colour', 0, 100, 25),
    n('angle', 'Angle', -90, 90, 0, { unit: '°' }),
  ],
  handle: { kind: 'line', y: 'focus', angle: 'angle', band: 'band' },
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Making real cities and landscapes look like tiny models.',
  },
  run: (s, w, h, p, e) => {
    const bl = gaussianPix(s, w, h, num(p, 'blur', 10) * e.scale);
    const fy = (h * num(p, 'focus', 55)) / 100;
    const half = (h * num(p, 'band', 22)) / 200;
    const ramp = Math.max(1, h * 0.22);
    const sat = num(p, 'saturation', 25) / 100;
    const out = new Uint8ClampedArray(s.length);
    // the focus line runs through (centre, focus) at `angle`; distance is measured across it
    const an = (num(p, 'angle', 0) * Math.PI) / 180;
    const nx = -Math.sin(an),
      ny = Math.cos(an),
      mx = w / 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const t = smooth((Math.abs((x - mx) * nx + (y - fy) * ny) - half) / ramp);
        const i = (y * w + x) * 4;
        let r = s[i] + (bl[i] - s[i]) * t;
        let g = s[i + 1] + (bl[i + 1] - s[i + 1]) * t;
        let b = s[i + 2] + (bl[i + 2] - s[i + 2]) * t;
        if (sat > 0) {
          const l = luma(r, g, b);
          r = l + (r - l) * (1 + sat);
          g = l + (g - l) * (1 + sat);
          b = l + (b - l) * (1 + sat);
        }
        out[i] = r;
        out[i + 1] = g;
        out[i + 2] = b;
        out[i + 3] = s[i + 3];
      }
    }
    return out;
  },
};

export default effect;
