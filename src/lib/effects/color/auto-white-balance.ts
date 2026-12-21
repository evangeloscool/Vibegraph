import { choice, clamp, copyOf, n, num, str, type FilterDef } from '../_shared/kit';

/**
 * Auto White Balance: Removes colour casts automatically by making greys neutral (gray-world and white-patch estimates).
 */
const effect: FilterDef = {
  id: 'autoWhiteBalance',
  name: 'Auto White Balance',
  category: 'color',
  summary: 'Removes colour casts automatically by making greys neutral (gray-world and white-patch estimates).',
  keywords: ['white balance', 'auto color', 'color cast', 'neutral', 'yellow', 'blue cast', 'fix color', 'wb'],
  related: ['colorBalance', 'photoFilter', 'equalize'],
  params: [
    choice(
      'method',
      'Method',
      [
        ['auto', 'Auto'],
        ['grayWorld', 'Gray World'],
        ['whitePatch', 'White Patch'],
      ],
      'auto',
    ),
    n('strength', 'Strength', 0, 100, 100, { unit: '%' }),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'One-click fixes for yellow indoor, blue shade and green fluorescent colour casts.',
    preview: { values: {}, note: 'Removing a warm indoor cast' },
    previewBefore: (src) => {
      const out = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
      for (let i = 0; i < out.data.length; i += 4) {
        out.data[i] = Math.min(255, src.data[i] * 1.08 + 6);
        out.data[i + 1] = src.data[i + 1] * 0.97;
        out.data[i + 2] = src.data[i + 2] * 0.74;
      }
      return out;
    },
  },
  run: (s, _w, _h, p) => {
    const method = str(p, 'method', 'auto');
    const k = num(p, 'strength', 100) / 100;
    const N = s.length >> 2;
    const step = Math.max(1, Math.floor(N / 200000));
    const sum = [0, 0, 0];
    const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
    let cnt = 0;
    for (let i = 0; i < N; i += step) {
      const o = i * 4;
      for (let c = 0; c < 3; c++) {
        sum[c] += s[o + c];
        hist[c][s[o + c]]++;
      }
      cnt++;
    }
    const gray = sum.map((v) => v / Math.max(1, cnt));
    const grayMean = (gray[0] + gray[1] + gray[2]) / 3;
    const gw = gray.map((m) => grayMean / Math.max(1, m));
    const pct = hist.map((h) => {
      let acc = 0;
      const target = cnt * 0.995;
      for (let v = 0; v < 256; v++) {
        acc += h[v];
        if (acc >= target) return Math.max(1, v);
      }
      return 255;
    });
    const pMax = Math.max(...pct);
    const wp = pct.map((v) => pMax / v);
    const gains = [0, 1, 2].map((c) =>
      clamp(method === 'grayWorld' ? gw[c] : method === 'whitePatch' ? wp[c] : Math.sqrt(gw[c] * wp[c]), 0.5, 2),
    );
    // Keep overall brightness: normalise gains around their luma-weighted mean
    const norm = 0.299 * gains[0] + 0.587 * gains[1] + 0.114 * gains[2];
    const gfin = gains.map((g) => 1 + (g / norm - 1) * k);
    const out = copyOf(s);
    for (let o = 0; o < s.length; o += 4) {
      out[o] = s[o] * gfin[0];
      out[o + 1] = s[o + 1] * gfin[1];
      out[o + 2] = s[o + 2] * gfin[2];
    }
    return out;
  },
};

export default effect;
