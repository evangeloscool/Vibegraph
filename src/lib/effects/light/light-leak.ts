import { choice, color, copyOf, hexToRgb, n, num, screenBlend, str, type FilterDef } from '../_shared/kit';

const rnd = (x: number) => {
  const v = Math.sin(x * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};

/**
 * Light Leak: film light bleeding into the frame. Drag its pin on the photo to place it;
 * choose the shape (edge wash, glow, beam), direction, reach, width, waviness and two colours.
 */
const effect: FilterDef = {
  id: 'lightLeak',
  name: 'Light Leak',
  category: 'light',
  summary:
    'Film light leak bleeding into the frame: placeable, with shape, direction, reach, width, waviness and a two-colour gradient.',
  keywords: ['light leak', 'leak', 'film burn', 'instax', 'polaroid', 'analog glow', 'nostalgic'],
  related: ['bloom', 'crossProcess', 'addNoise'],
  params: [
    choice(
      'shape',
      'Shape',
      [
        ['edge', 'Edge wash'],
        ['glow', 'Glow'],
        ['beam', 'Beam'],
      ],
      'edge',
    ),
    n('x', 'Source X', -20, 120, 0, { unit: '%' }),
    n('y', 'Source Y', -20, 120, 50, { unit: '%' }),
    n('angle', 'Direction', -180, 180, 0, { unit: '°' }),
    n('size', 'Reach', 5, 150, 45, { unit: '%' }),
    n('spread', 'Width', 5, 300, 100, { unit: '%' }),
    n('softness', 'Softness', 0, 100, 50),
    n('strength', 'Strength', 0, 150, 55),
    n('warp', 'Waviness', 0, 100, 30),
    n('variation', 'Variation', 0, 99, 0),
    color('color', 'Hot colour', '#ff6a2b'),
    color('color2', 'Outer colour', '#ffb347'),
  ],
  handle: { x: 'x', y: 'y', size: 'size', angle: 'angle' },
  wiki: {
    goodFor: 'Warm, nostalgic film-camera light leaks, placed exactly where you want them.',
  },
  run: (s, w, h, p) => {
    const [r1, g1, b1] = hexToRgb(str(p, 'color', '#ff6a2b'));
    const [r2, g2, b2] = hexToRgb(str(p, 'color2', '#ffb347'));
    const shape = str(p, 'shape', 'edge');
    const short = Math.min(w, h);
    const sx = (num(p, 'x', 0) / 100) * w;
    const sy = (num(p, 'y', 50) / 100) * h;
    const a = (num(p, 'angle', 0) * Math.PI) / 180;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const R = Math.max(2, (num(p, 'size', 45) / 100) * short);
    const W = Math.max(1, R * (num(p, 'spread', 100) / 100));
    const fall = 2.2 / (0.4 + (num(p, 'softness', 50) / 100) * 1.6);
    const st = num(p, 'strength', 55) / 100;
    const warp = num(p, 'warp', 30) / 100;
    const seed = num(p, 'variation', 0);
    const ph1 = rnd(seed + 1) * Math.PI * 2;
    const ph2 = rnd(seed + 2) * Math.PI * 2;
    const f1 = 4 + rnd(seed + 3) * 3;
    const f2 = 9 + rnd(seed + 4) * 5;
    const out = copyOf(s);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - sx;
        const dy = y - sy;
        const t = (dx * ca + dy * sa) / R; // along the direction, in reaches
        const qPx = -dx * sa + dy * ca; // across, in pixels
        const q = qPx / short;
        const wob = warp * (0.16 * Math.sin(q * f1 + ph1) + 0.06 * Math.sin(q * f2 + ph2));
        let d: number;
        if (shape === 'glow') {
          d = Math.hypot(t, qPx / W) + wob * 0.5;
        } else if (shape === 'beam') {
          d = t < -0.1 ? 9 : Math.max(0, t) * 0.5 + Math.abs(qPx / (W * 0.3)) + wob;
        } else {
          const across = qPx / (W * 1.6);
          d = Math.hypot(Math.max(0, t + wob), across * across);
        }
        const k = Math.exp(-d * d * fall) * st;
        if (k < 0.002) continue;
        const mix = Math.min(1, Math.max(0, d) / 1.1);
        const o = (y * w + x) * 4;
        out[o] = screenBlend(s[o], Math.min(255, (r1 + (r2 - r1) * mix) * k));
        out[o + 1] = screenBlend(s[o + 1], Math.min(255, (g1 + (g2 - g1) * mix) * k));
        out[o + 2] = screenBlend(s[o + 2], Math.min(255, (b1 + (b2 - b1) * mix) * k));
      }
    }
    return out;
  },
};

export default effect;
