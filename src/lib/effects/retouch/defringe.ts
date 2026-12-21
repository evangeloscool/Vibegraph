import { copyOf, gaussianPlane, luma, n, num, smooth, sobelLuma, type FilterDef } from '../_shared/kit';
import { hueDist, hueSat } from '../_shared/proKit';

/**
 * Defringe: Removes purple and green colour fringes (chromatic aberration) along high-contrast edges, like Lightroom’s Defringe.
 */
const effect: FilterDef = {
  id: 'defringe',
  name: 'Defringe',
  category: 'retouch',
  summary:
    'Removes purple and green colour fringes (chromatic aberration) along high-contrast edges, like Lightroom’s Defringe.',
  keywords: ['defringe', 'fringe', 'purple fringe', 'chromatic aberration', 'lens correction', 'ca', 'halo'],
  related: ['chromaticAberration', 'lensDistortion', 'perspective'],
  params: [
    n('purple', 'Purple Amount', 0, 100, 70, { unit: '%' }),
    n('green', 'Green Amount', 0, 100, 40, { unit: '%' }),
    n('radius', 'Edge Reach', 1, 10, 3, { unit: 'px' }),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Cleaning purple or green outlines around branches, window frames and backlit hair.',
    preview: { values: { purple: 100 }, note: 'Removing purple fringes along the edges' },
    previewBefore: (src) => {
      // Purple halo on the dark side of strong edges, like a fast lens shot wide open
      const { width: w, height: h } = src;
      const out = new ImageData(new Uint8ClampedArray(src.data), w, h);
      const L = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++)
        L[i] = 0.299 * src.data[i * 4] + 0.587 * src.data[i * 4 + 1] + 0.114 * src.data[i * 4 + 2];
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          const g = Math.hypot(L[i + 1] - L[i - 1], L[i + w] - L[i - w]);
          const k = Math.min(0.75, Math.max(0, (g - 25) / 60)) * (L[i] < 200 ? 1 : 0.3);
          if (k <= 0) continue;
          const o = i * 4;
          out.data[o] += (175 - out.data[o]) * k;
          out.data[o + 1] += (70 - out.data[o + 1]) * k;
          out.data[o + 2] += (225 - out.data[o + 2]) * k;
        }
      }
      return out;
    },
    closeUp: true,
  },
  run: (s, w, h, p, e) => {
    const pa = num(p, 'purple', 70) / 100;
    const ga = num(p, 'green', 40) / 100;
    if (pa <= 0 && ga <= 0) return copyOf(s);
    const N = w * h;
    const E = sobelLuma(s, w, h);
    for (let i = 0; i < N; i++) E[i] = smooth((E[i] - 10) / 30);
    const near = gaussianPlane(E, w, h, num(p, 'radius', 3) * e.scale);
    const out = copyOf(s);
    for (let i = 0; i < N; i++) {
      const edge = Math.min(1, near[i] * 3);
      if (edge <= 0.01) continue;
      const o = i * 4;
      const r = s[o],
        g = s[o + 1],
        b = s[o + 2];
      const [hue, sat] = hueSat(r, g, b);
      const satW = smooth((sat - 0.08) / 0.2);
      const purpleW = 1 - smooth((hueDist(hue, 290) - 30) / 25);
      const greenW = 1 - smooth((hueDist(hue, 120) - 35) / 25);
      const k = edge * satW * Math.max(purpleW * pa, greenW * ga);
      if (k <= 0) continue;
      const Yv = luma(r, g, b);
      out[o] = r + (Yv - r) * k;
      out[o + 1] = g + (Yv - g) * k;
      out[o + 2] = b + (Yv - b) * k;
    }
    return out;
  },
};

export default effect;
