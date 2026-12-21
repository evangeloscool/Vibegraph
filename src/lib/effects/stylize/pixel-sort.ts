import { choice, copyOf, luma, n, num, str, type FilterDef } from '../_shared/kit';
import { hueSat } from '../_shared/proKit';

/**
 * Pixel Sort: Glitch-art effect that sorts runs of pixels by brightness or hue, dragging colour into long streaks.
 */
const effect: FilterDef = {
  id: 'pixelSort',
  name: 'Pixel Sort',
  category: 'stylize',
  summary: 'Glitch-art effect that sorts runs of pixels by brightness or hue, dragging colour into long streaks.',
  keywords: ['pixel sort', 'pixel sorting', 'glitch', 'datamosh', 'streaks', 'glitch art', 'vaporwave'],
  related: ['glitch', 'wind', 'vhs'],
  params: [
    choice(
      'direction',
      'Direction',
      [
        ['vertical', 'Vertical'],
        ['horizontal', 'Horizontal'],
      ],
      'vertical',
    ),
    n('lower', 'Lower Threshold', 0, 100, 25, { unit: '%' }),
    n('upper', 'Upper Threshold', 0, 100, 80, { unit: '%' }),
    choice(
      'sortBy',
      'Sort By',
      [
        ['brightness', 'Brightness'],
        ['hue', 'Hue'],
        ['saturation', 'Saturation'],
      ],
      'brightness',
    ),
    choice(
      'order',
      'Order',
      [
        ['asc', 'Dark → Light'],
        ['desc', 'Light → Dark'],
      ],
      'asc',
    ),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Glitch art, album covers and music visuals.',
  },
  run: (s, w, h, p) => {
    const vertical = str(p, 'direction', 'vertical') === 'vertical';
    const lo = (num(p, 'lower', 25) / 100) * 255;
    const hi = (num(p, 'upper', 80) / 100) * 255;
    const by = str(p, 'sortBy', 'brightness');
    const desc = str(p, 'order', 'asc') === 'desc';
    const out = copyOf(s);
    const lines = vertical ? w : h;
    const len = vertical ? h : w;
    const keys = new Float64Array(len);
    const at = (line: number, k: number) => (vertical ? (k * w + line) * 4 : (line * w + k) * 4);
    for (let line = 0; line < lines; line++) {
      let k = 0;
      while (k < len) {
        const o = at(line, k);
        const Yv = luma(s[o], s[o + 1], s[o + 2]);
        if (Yv < lo || Yv > hi) {
          k++;
          continue;
        }
        let end = k;
        while (end < len) {
          const oe = at(line, end);
          const ye = luma(s[oe], s[oe + 1], s[oe + 2]);
          if (ye < lo || ye > hi) break;
          end++;
        }
        const n2 = end - k;
        if (n2 > 1) {
          for (let j = 0; j < n2; j++) {
            const oj = at(line, k + j);
            const r = s[oj],
              g = s[oj + 1],
              b = s[oj + 2];
            let key: number;
            if (by === 'hue') key = (hueSat(r, g, b)[0] / 360) * 255;
            else if (by === 'saturation') key = hueSat(r, g, b)[1] * 255;
            else key = luma(r, g, b);
            // Pack the sort key above the 24-bit colour so one numeric sort moves both
            keys[j] = Math.round(key) * 16777216 + ((r << 16) | (g << 8) | b);
          }
          const seg = keys.subarray(0, n2).sort();
          for (let j = 0; j < n2; j++) {
            const v = seg[desc ? n2 - 1 - j : j] % 16777216;
            const oj = at(line, k + j);
            out[oj] = (v >> 16) & 255;
            out[oj + 1] = (v >> 8) & 255;
            out[oj + 2] = v & 255;
          }
        }
        k = end;
      }
    }
    return out;
  },
};

export default effect;
