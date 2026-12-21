import { clamp, hash01, n, num, type FilterDef } from '../_shared/kit';

/**
 * Glitch: Digital glitch: displaced slices plus RGB channel split.
 */
const effect: FilterDef = {
  id: 'glitch',
  name: 'Glitch',
  category: 'distort',
  summary: 'Digital glitch: displaced slices plus RGB channel split.',
  keywords: ['glitch', 'digital error', 'datamosh', 'corrupted', 'cyberpunk', 'vhs glitch'],
  related: ['chromaticAberration', 'wind', 'addNoise'],
  params: [n('amount', 'Amount', 0, 100, 40), n('split', 'RGB Split', 0, 30, 6, { unit: 'px' })],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Vaporwave, cyberpunk and broken-screen looks.',
  },
  run: (s, w, h, p, e) => {
    const amt = num(p, 'amount', 40) / 100;
    const split = Math.round(num(p, 'split', 6) * e.scale);
    const out = new Uint8ClampedArray(s.length);
    const band = Math.max(2, Math.round(h / 40));
    for (let y = 0; y < h; y++) {
      const row = (y / band) | 0;
      const hit = hash01(row, 0, 9, e.seed) < amt * 0.45;
      const shift = hit ? Math.round((hash01(row, 1, 9, e.seed) - 0.5) * w * 0.18 * amt) : 0;
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const xs = clamp(x - shift, 0, w - 1);
        const r = (y * w + clamp(xs + split, 0, w - 1)) * 4,
          g = (y * w + xs) * 4,
          b = (y * w + clamp(xs - split, 0, w - 1)) * 4;
        out[o] = s[r];
        out[o + 1] = s[g + 1];
        out[o + 2] = s[b + 2];
        // a cutout moves with its slices instead of being clipped to its old outline
        out[o + 3] = Math.max(s[r + 3], s[g + 3], s[b + 3]);
      }
    }
    return out;
  },
};

export default effect;
