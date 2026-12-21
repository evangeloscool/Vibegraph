import { clamp, copyOf, gaussianPix, n, num, type FilterDef } from '../_shared/kit';

/**
 * Motion Blur: Directional streak blur, like a moving camera or subject.
 */
const effect: FilterDef = {
  id: 'motionBlur',
  name: 'Motion Blur',
  category: 'blur',
  summary: 'Directional streak blur, like a moving camera or subject.',
  keywords: ['motion', 'speed', 'movement', 'moving', 'fast', 'streak', 'panning', 'dynamic'],
  related: ['radialBlur', 'wind', 'gaussianBlur'],
  params: [n('angle', 'Angle', -180, 180, 0, { unit: '°' }), n('distance', 'Distance', 0, 150, 30, { unit: 'px' })],
  handle: { kind: 'dial', angle: 'angle', length: 'distance', angleUp: true },
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'A sense of speed on cars, runners and sports shots.',
  },
  run: (s, w, h, p, e) => {
    const d = num(p, 'distance', 30) * e.scale;
    if (d < 1) return copyOf(s);
    const a = (num(p, 'angle', 0) * Math.PI) / 180;
    const samples = Math.min(24, Math.max(3, Math.ceil(d)));
    const spacing = d / (samples - 1);
    const pre = spacing > 1.2 ? gaussianPix(s, w, h, spacing * 0.45) : s;
    const ux = Math.cos(a),
      uy = -Math.sin(a);
    const offs: number[] = [];
    for (let i = 0; i < samples; i++) {
      const t = (i / (samples - 1) - 0.5) * d;
      offs.push(Math.round(t * ux), Math.round(t * uy));
    }
    const out = new Uint8ClampedArray(s.length);
    const inv = 1 / samples;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0,
          g = 0,
          b = 0;
        for (let k = 0; k < offs.length; k += 2) {
          const xx = clamp(x + offs[k], 0, w - 1);
          const yy = clamp(y + offs[k + 1], 0, h - 1);
          const j = (yy * w + xx) * 4;
          r += pre[j];
          g += pre[j + 1];
          b += pre[j + 2];
        }
        const i = (y * w + x) * 4;
        out[i] = r * inv;
        out[i + 1] = g * inv;
        out[i + 2] = b * inv;
        out[i + 3] = s[i + 3];
      }
    }
    return out;
  },
};

export default effect;
