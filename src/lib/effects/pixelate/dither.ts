import { choice, clamp, copyOf, luma, n, num, str, type FilterDef } from '../_shared/kit';
import { BAYER8, PALETTES, downsamplePlanes } from '../_shared/proKit';

/**
 * Dither: Rebuilds the photo from a tiny palette with dithering patterns: 1-bit Mac, Game Boy greens, CGA, 8-colour and more.
 */
const effect: FilterDef = {
  id: 'dither',
  name: 'Dither',
  category: 'pixelate',
  summary:
    'Rebuilds the photo from a tiny palette with dithering patterns: 1-bit Mac, Game Boy greens, CGA, 8-colour and more.',
  keywords: [
    'dither',
    'dithering',
    '1-bit',
    'retro',
    'game boy',
    'cga',
    'pixel art',
    'bayer',
    'floyd steinberg',
    'atkinson',
    '8-bit',
  ],
  related: ['posterize', 'mosaic', 'threshold'],
  params: [
    choice(
      'palette',
      'Palette',
      [
        ['bw', '1-bit Black & White'],
        ['gray4', '4 Greys'],
        ['gameboy', 'Game Boy'],
        ['cga', 'CGA'],
        ['rgb8', '8 Colours'],
        ['levels4', '64 Colours'],
      ],
      'gameboy',
    ),
    choice(
      'method',
      'Pattern',
      [
        ['floyd', 'Floyd–Steinberg'],
        ['atkinson', 'Atkinson'],
        ['bayer', 'Ordered (Bayer)'],
      ],
      'atkinson',
    ),
    n('pixel', 'Pixel Size', 1, 12, 2, { unit: 'px' }),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Retro game, zine and 1-bit art looks, and printing on thermal or e-ink displays.',
  },
  run: (s, w, h, p, e) => {
    const pal = str(p, 'palette', 'gameboy');
    const method = str(p, 'method', 'atkinson');
    const f = Math.max(1, Math.round(num(p, 'pixel', 2) * e.scale));
    const { planes, sw, sh } = downsamplePlanes(s, w, h, f);
    const gray = pal === 'bw' || pal === 'gray4' || pal === 'gameboy';
    const N = sw * sh;
    const buf = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      if (gray) {
        const Yv = luma(planes[0][i], planes[1][i], planes[2][i]);
        buf[i * 3] = buf[i * 3 + 1] = buf[i * 3 + 2] = Yv;
      } else {
        buf[i * 3] = planes[0][i];
        buf[i * 3 + 1] = planes[1][i];
        buf[i * 3 + 2] = planes[2][i];
      }
    }
    const colors = pal === 'levels4' ? null : (PALETTES[pal] ?? PALETTES.bw);
    // Gray palettes are matched on brightness so the Game Boy greens map by tone
    const keys = colors ? colors.map(([r, g, b]) => luma(r, g, b)) : [];
    const idx = new Uint8Array(N);
    const quant = (i: number, out: Float32Array) => {
      const r = buf[i * 3],
        g = buf[i * 3 + 1],
        b = buf[i * 3 + 2];
      if (!colors) {
        out[0] = Math.round(clamp(r, 0, 255) / 85) * 85;
        out[1] = Math.round(clamp(g, 0, 255) / 85) * 85;
        out[2] = Math.round(clamp(b, 0, 255) / 85) * 85;
        return;
      }
      let best = 0,
        bd = Infinity;
      for (let k = 0; k < colors.length; k++) {
        const d = gray
          ? Math.abs(r - keys[k])
          : (r - colors[k][0]) ** 2 + (g - colors[k][1]) ** 2 + (b - colors[k][2]) ** 2;
        if (d < bd) {
          bd = d;
          best = k;
        }
      }
      idx[i] = best;
      out[0] = gray ? keys[best] : colors[best][0];
      out[1] = gray ? keys[best] : colors[best][1];
      out[2] = gray ? keys[best] : colors[best][2];
    };
    const q = new Float32Array(3);
    const res = new Float32Array(N * 3);
    const spread = colors ? 255 / Math.max(1, colors.length - 1) : 85;
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const i = y * sw + x;
        if (method === 'bayer') {
          const t = (BAYER8[y & 7][x & 7] + 0.5) / 64 - 0.5;
          for (let c = 0; c < 3; c++) buf[i * 3 + c] += t * spread;
        }
        quant(i, q);
        res[i * 3] = q[0];
        res[i * 3 + 1] = q[1];
        res[i * 3 + 2] = q[2];
        if (method === 'bayer') continue;
        for (let c = 0; c < 3; c++) {
          const err = buf[i * 3 + c] - q[c];
          const add = (dx: number, dy: number, wgt: number) => {
            const xx = x + dx,
              yy = y + dy;
            if (xx < 0 || xx >= sw || yy >= sh) return;
            buf[(yy * sw + xx) * 3 + c] += err * wgt;
          };
          if (method === 'atkinson') {
            const a = 1 / 8;
            add(1, 0, a);
            add(2, 0, a);
            add(-1, 1, a);
            add(0, 1, a);
            add(1, 1, a);
            add(0, 2, a);
          } else {
            add(1, 0, 7 / 16);
            add(-1, 1, 3 / 16);
            add(0, 1, 5 / 16);
            add(1, 1, 1 / 16);
          }
        }
      }
    }
    const out = copyOf(s);
    for (let y = 0; y < h; y++) {
      const sy = Math.min(sh - 1, (y / f) | 0);
      for (let x = 0; x < w; x++) {
        const i = sy * sw + Math.min(sw - 1, (x / f) | 0);
        const o = (y * w + x) * 4;
        if (colors && gray) {
          const col = colors[idx[i]];
          out[o] = col[0];
          out[o + 1] = col[1];
          out[o + 2] = col[2];
        } else {
          out[o] = res[i * 3];
          out[o + 1] = res[i * 3 + 1];
          out[o + 2] = res[i * 3 + 2];
        }
      }
    }
    return out;
  },
};

export default effect;
