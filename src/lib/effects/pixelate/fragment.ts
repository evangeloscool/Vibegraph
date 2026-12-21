import { clamp, n, num, type FilterDef } from '../_shared/kit';

/**
 * Fragment: Four offset copies averaged: a shaky double-exposure.
 */
const effect: FilterDef = {
  id: 'fragment',
  name: 'Fragment',
  category: 'pixelate',
  summary: 'Four offset copies averaged: a shaky double-exposure.',
  keywords: ['fragment', 'double vision', 'shaky', 'ghosting', 'drunk'],
  related: ['glitch', 'diffuse', 'motionBlur'],
  params: [n('offset', 'Offset', 1, 20, 4, { unit: 'px' })],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Shaky, double-vision or earthquake effects.',
  },
  run: (s, w, h, p, e) => {
    const d = Math.max(1, Math.round(num(p, 'offset', 4) * e.scale));
    const out = new Uint8ClampedArray(s.length);
    const offs = [
      [-d, -d],
      [d, -d],
      [-d, d],
      [d, d],
    ];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        let r = 0,
          g = 0,
          b = 0;
        for (const [dx, dy] of offs) {
          const j = (clamp(y + dy, 0, h - 1) * w + clamp(x + dx, 0, w - 1)) * 4;
          r += s[j];
          g += s[j + 1];
          b += s[j + 2];
        }
        out[o] = r / 4;
        out[o + 1] = g / 4;
        out[o + 2] = b / 4;
        out[o + 3] = s[o + 3];
      }
    return out;
  },
};

export default effect;
