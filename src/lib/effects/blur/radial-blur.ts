import { choice, clamp, copyOf, n, num, sampleBilinear, str, type FilterDef } from '../_shared/kit';

/**
 * Radial Blur: Zoom burst or spin blur around a centre point.
 */
const effect: FilterDef = {
  id: 'radialBlur',
  name: 'Radial Blur',
  category: 'blur',
  summary: 'Zoom burst or spin blur around a centre point.',
  keywords: ['radial', 'zoom', 'spin', 'burst', 'warp speed', 'rotate blur', 'focus pull'],
  related: ['motionBlur', 'sunRays', 'twirl'],
  params: [
    n('amount', 'Amount', 0, 100, 20),
    choice(
      'mode',
      'Method',
      [
        ['zoom', 'Zoom'],
        ['spin', 'Spin'],
      ],
      'zoom',
    ),
    n('centerX', 'Centre X', 0, 100, 50, { unit: '%' }),
    n('centerY', 'Centre Y', 0, 100, 50, { unit: '%' }),
  ],
  handle: { x: 'centerX', y: 'centerY' },
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Zoom-burst energy towards a subject, or spinning wheels.',
  },
  run: (s, w, h, p) => {
    const amount = clamp(num(p, 'amount', 20), 0, 100);
    if (amount <= 0) return copyOf(s);
    const cx = (w * num(p, 'centerX', 50)) / 100;
    const cy = (h * num(p, 'centerY', 50)) / 100;
    const spin = str(p, 'mode', 'zoom') === 'spin';
    const S = 14;
    const out = new Uint8ClampedArray(s.length);
    const tmp = new Float32Array(4);
    const arc = (amount * Math.PI) / 180;
    const span = amount / 200;
    const cosT: number[] = [],
      sinT: number[] = [],
      kZ: number[] = [];
    for (let i = 0; i < S; i++) {
      const t = (i / (S - 1) - 0.5) * arc;
      cosT.push(Math.cos(t));
      sinT.push(Math.sin(t));
      kZ.push(1 - (span * i) / (S - 1));
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x + 0.5 - cx,
          dy = y + 0.5 - cy;
        let r = 0,
          g = 0,
          b = 0;
        for (let i = 0; i < S; i++) {
          const sx = spin ? cx + dx * cosT[i] - dy * sinT[i] : cx + dx * kZ[i];
          const sy = spin ? cy + dx * sinT[i] + dy * cosT[i] : cy + dy * kZ[i];
          sampleBilinear(s, w, h, sx, sy, tmp, 0);
          r += tmp[0];
          g += tmp[1];
          b += tmp[2];
        }
        const o = (y * w + x) * 4;
        out[o] = r / S;
        out[o + 1] = g / S;
        out[o + 2] = b / S;
        out[o + 3] = s[o + 3];
      }
    }
    return out;
  },
};

export default effect;
