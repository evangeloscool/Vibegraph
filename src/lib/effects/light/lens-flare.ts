import { color, copyOf, hexToRgb, n, num, screenBlend, smooth, str, type FilterDef } from '../_shared/kit';

/**
 * Lens Flare: Sun flare with glow, star streak, halo and ghost discs.
 */
const effect: FilterDef = {
  id: 'lensFlare',
  name: 'Lens Flare',
  category: 'light',
  summary: 'Sun flare with glow, star streak, halo and ghost discs.',
  keywords: ['lens flare', 'flare', 'sun flare', 'sunburst', 'abrams', 'backlit sun'],
  related: ['sunRays', 'lightLeak', 'bloom'],
  params: [
    n('x', 'Position X', 0, 100, 28, { unit: '%' }),
    n('y', 'Position Y', 0, 100, 22, { unit: '%' }),
    n('brightness', 'Brightness', 10, 300, 100, { unit: '%' }),
    color('color', 'Colour', '#ffd9a0'),
  ],
  handle: { x: 'x', y: 'y' },
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Sunny, cinematic flares in outdoor shots.',
  },
  run: (s, w, h, p) => {
    const fx = (w * num(p, 'x', 28)) / 100,
      fy = (h * num(p, 'y', 22)) / 100;
    const br = num(p, 'brightness', 100) / 100;
    const [cr, cg, cb] = hexToRgb(str(p, 'color', '#ffd9a0'));
    const D = Math.hypot(w, h);
    const cx = w / 2,
      cy = h / 2;
    const ghosts = [0.35, 0.6, 0.85, 1.25, 1.55].map((t, i) => ({
      x: fx + (cx - fx) * t * 2,
      y: fy + (cy - fy) * t * 2,
      r: D * [0.025, 0.05, 0.018, 0.07, 0.035][i],
      a: [0.22, 0.12, 0.3, 0.08, 0.15][i],
      hue: [
        [120, 200, 255],
        [255, 180, 120],
        [180, 255, 200],
        [255, 140, 200],
        [140, 180, 255],
      ][i],
    }));
    const out = copyOf(s);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const dx = x - fx,
          dy = y - fy;
        const d = Math.sqrt(dx * dx + dy * dy) / D;
        let add = Math.exp(-d * d * 260) * 1.1 + Math.exp(-d * 9) * 0.35;
        add += Math.exp(-Math.abs(dy) / (D * 0.0035)) * Math.exp(-Math.abs(dx) / (D * 0.35)) * 0.45;
        const ring = Math.exp(-(((d - 0.16) / 0.012) ** 2)) * 0.12;
        let r = (add + ring) * cr,
          g = (add + ring) * cg,
          b = (add + ring) * cb;
        for (const gh of ghosts) {
          const gd = Math.hypot(x - gh.x, y - gh.y) / gh.r;
          if (gd < 1.2) {
            const k = gh.a * (1 - smooth((gd - 0.85) / 0.35));
            r += k * gh.hue[0];
            g += k * gh.hue[1];
            b += k * gh.hue[2];
          }
        }
        const o = (y * w + x) * 4;
        out[o] = screenBlend(s[o], Math.min(255, r * br));
        out[o + 1] = screenBlend(s[o + 1], Math.min(255, g * br));
        out[o + 2] = screenBlend(s[o + 2], Math.min(255, b * br));
      }
    return out;
  },
};

export default effect;
