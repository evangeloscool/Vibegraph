import { n, num, type FilterDef } from '../_shared/kit';

/**
 * Mosaic: Square pixel blocks (pixel-art / censor look).
 */
const effect: FilterDef = {
  id: 'mosaic',
  name: 'Mosaic',
  category: 'pixelate',
  summary: 'Square pixel blocks (pixel-art / censor look).',
  keywords: ['pixelate', 'pixel', 'pixels', 'mosaic', '8-bit', '8 bit', 'retro game', 'censor', 'blocky'],
  related: ['crystallize', 'posterize', 'colorHalftone'],
  params: [n('cell', 'Cell Size', 2, 80, 12, { unit: 'px' })],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Pixel art, retro game looks, and censoring faces or plates.',
  },
  run: (s, w, h, p, e) => {
    const cs = Math.max(1, Math.round(num(p, 'cell', 12) * e.scale));
    const out = new Uint8ClampedArray(s.length);
    for (let cy = 0; cy < h; cy += cs) {
      for (let cx = 0; cx < w; cx += cs) {
        const x1 = Math.min(w, cx + cs),
          y1 = Math.min(h, cy + cs);
        let r = 0,
          g = 0,
          b = 0,
          cnt = 0;
        for (let y = cy; y < y1; y++)
          for (let x = cx; x < x1; x++) {
            const i = (y * w + x) * 4;
            r += s[i];
            g += s[i + 1];
            b += s[i + 2];
            cnt++;
          }
        r /= cnt;
        g /= cnt;
        b /= cnt;
        for (let y = cy; y < y1; y++)
          for (let x = cx; x < x1; x++) {
            const i = (y * w + x) * 4;
            out[i] = r;
            out[i + 1] = g;
            out[i + 2] = b;
            out[i + 3] = s[i + 3];
          }
      }
    }
    return out;
  },
};

export default effect;
