import { copyOf, gaussianPlane, luma, n, num, type FilterDef } from '../_shared/kit';

/**
 * HDR Toning: Local tone mapping: compresses big light differences, boosts local detail.
 */
const effect: FilterDef = {
  id: 'hdrToning',
  name: 'HDR Toning',
  category: 'color',
  summary: 'Local tone mapping: compresses big light differences, boosts local detail.',
  keywords: ['hdr', 'tone mapping', 'dramatic detail', 'recover shadows', 'high dynamic range', 'gritty hdr'],
  related: ['highPass', 'levels', 'smartSharpen'],
  params: [
    n('strength', 'Compression', 0, 100, 50),
    n('radius', 'Radius', 2, 80, 18, { unit: 'px' }),
    n('detail', 'Detail', 0, 100, 40),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Bringing out detail in both bright skies and dark shadows.',
  },
  run: (s, w, h, p, e) => {
    const N = w * h;
    const logL = new Float32Array(N);
    let mean = 0;
    for (let i = 0; i < N; i++) {
      const l = luma(s[i * 4], s[i * 4 + 1], s[i * 4 + 2]) / 255;
      logL[i] = Math.log(l + 0.004);
      mean += logL[i];
    }
    mean /= N;
    const base = gaussianPlane(logL, w, h, num(p, 'radius', 18) * e.scale);
    const comp = 1 - (num(p, 'strength', 50) / 100) * 0.65;
    const boost = 1 + (num(p, 'detail', 40) / 100) * 1.4;
    const out = copyOf(s);
    for (let i = 0; i < N; i++) {
      const nl = mean + (base[i] - mean) * comp + (logL[i] - base[i]) * boost;
      const ratio = Math.exp(nl - logL[i]);
      const o = i * 4;
      out[o] = s[o] * ratio;
      out[o + 1] = s[o + 1] * ratio;
      out[o + 2] = s[o + 2] * ratio;
    }
    return out;
  },
};

export default effect;
