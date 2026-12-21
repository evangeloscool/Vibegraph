import { choice, clamp, luma, n, num, str, type FilterDef } from '../_shared/kit';
import { applyLumaDelta } from '../_shared/proKit';

/**
 * Equalize: Spreads the brightness levels evenly. Local mode (CLAHE) lifts detail region by region without blowing out the photo.
 */
const effect: FilterDef = {
  id: 'equalize',
  name: 'Equalize',
  category: 'color',
  summary:
    'Spreads the brightness levels evenly. Local mode (CLAHE) lifts detail region by region without blowing out the photo.',
  keywords: ['equalize', 'histogram', 'clahe', 'local contrast', 'detail', 'flat', 'dull', 'hdr'],
  related: ['levels', 'hdrToning', 'autoWhiteBalance'],
  params: [
    choice(
      'mode',
      'Mode',
      [
        ['local', 'Local (CLAHE)'],
        ['global', 'Global'],
      ],
      'local',
    ),
    n('strength', 'Strength', 0, 100, 60, { unit: '%' }),
    n('clip', 'Contrast Limit', 1, 10, 3, { step: 0.5 }),
    n('tiles', 'Tiles', 2, 16, 8),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Pulling detail out of flat, hazy or underexposed photos, region by region.',
  },
  run: (s, w, h, p) => {
    const k = num(p, 'strength', 60) / 100;
    const N = w * h;
    const Y = new Uint8Array(N);
    for (let i = 0; i < N; i++) Y[i] = Math.round(luma(s[i * 4], s[i * 4 + 1], s[i * 4 + 2]));
    const before = new Float32Array(N);
    const after = new Float32Array(N);
    for (let i = 0; i < N; i++) before[i] = Y[i];

    const makeLut = (hist: Float64Array, total: number, clipLimit: number) => {
      if (clipLimit > 0) {
        let excess = 0;
        for (let v = 0; v < 256; v++) {
          if (hist[v] > clipLimit) {
            excess += hist[v] - clipLimit;
            hist[v] = clipLimit;
          }
        }
        const add = excess / 256;
        for (let v = 0; v < 256; v++) hist[v] += add;
      }
      const lut = new Float32Array(256);
      let acc = 0;
      for (let v = 0; v < 256; v++) {
        acc += hist[v];
        lut[v] = (acc / Math.max(1, total)) * 255;
      }
      return lut;
    };

    if (str(p, 'mode', 'local') === 'global') {
      const hist = new Float64Array(256);
      for (let i = 0; i < N; i++) hist[Y[i]]++;
      const lut = makeLut(hist, N, 0);
      for (let i = 0; i < N; i++) after[i] = lut[Y[i]];
    } else {
      const tx = Math.round(num(p, 'tiles', 8));
      const ty = Math.max(2, Math.round((tx * h) / Math.max(1, w)));
      const tw = w / tx;
      const th = h / ty;
      const luts: Float32Array[] = [];
      for (let j = 0; j < ty; j++) {
        for (let i = 0; i < tx; i++) {
          const x0 = Math.floor(i * tw),
            x1 = Math.min(w, Math.floor((i + 1) * tw));
          const y0 = Math.floor(j * th),
            y1 = Math.min(h, Math.floor((j + 1) * th));
          const hist = new Float64Array(256);
          for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) hist[Y[y * w + x]]++;
          const total = Math.max(1, (x1 - x0) * (y1 - y0));
          luts.push(makeLut(hist, total, (num(p, 'clip', 3) * total) / 256));
        }
      }
      for (let y = 0; y < h; y++) {
        const gy = clamp((y + 0.5) / th - 0.5, 0, ty - 1);
        const j0 = Math.floor(gy),
          j1 = Math.min(ty - 1, j0 + 1),
          fy = gy - j0;
        for (let x = 0; x < w; x++) {
          const gx = clamp((x + 0.5) / tw - 0.5, 0, tx - 1);
          const i0 = Math.floor(gx),
            i1 = Math.min(tx - 1, i0 + 1),
            fx = gx - i0;
          const v = Y[y * w + x];
          const a = luts[j0 * tx + i0][v] * (1 - fx) + luts[j0 * tx + i1][v] * fx;
          const b = luts[j1 * tx + i0][v] * (1 - fx) + luts[j1 * tx + i1][v] * fx;
          after[y * w + x] = a * (1 - fy) + b * fy;
        }
      }
    }
    for (let i = 0; i < N; i++) after[i] = before[i] + (after[i] - before[i]) * k;
    return applyLumaDelta(s, before, after);
  },
};

export default effect;
