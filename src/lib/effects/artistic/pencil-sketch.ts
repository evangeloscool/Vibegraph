import { choice, gaussianPlane, luma, n, num, str, type FilterDef } from '../_shared/kit';

/**
 * Pencil Sketch: Colour-dodge pencil drawing, graphite or coloured pencil.
 */
const effect: FilterDef = {
  id: 'pencilSketch',
  name: 'Pencil Sketch',
  category: 'artistic',
  summary: 'Colour-dodge pencil drawing, graphite or coloured pencil.',
  keywords: ['sketch', 'pencil', 'drawing', 'draw', 'graphite', 'line art', 'charcoal'],
  related: ['findEdges', 'watercolor', 'cartoon'],
  params: [
    n('detail', 'Stroke Width', 1, 30, 8, { unit: 'px' }),
    n('darkness', 'Darkness', 0, 100, 45),
    choice(
      'mode',
      'Pencil',
      [
        ['gray', 'Graphite'],
        ['color', 'Coloured'],
      ],
      'gray',
    ),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Hand-drawn sketch looks for portraits and architecture.',
  },
  run: (s, w, h, p, e) => {
    const N = w * h;
    const G = new Float32Array(N);
    const inv = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      G[i] = luma(s[i * 4], s[i * 4 + 1], s[i * 4 + 2]);
      inv[i] = 255 - G[i];
    }
    const bl = gaussianPlane(inv, w, h, num(p, 'detail', 8) * e.scale);
    const gamma = 1 + num(p, 'darkness', 45) / 40;
    const colourful = str(p, 'mode', 'gray') === 'color';
    const out = new Uint8ClampedArray(s.length);
    for (let i = 0; i < N; i++) {
      const dodge = Math.min(255, (G[i] * 255) / Math.max(1, 255 - bl[i]));
      const v = Math.pow(dodge / 255, gamma);
      const o = i * 4;
      if (colourful) {
        const l = Math.max(1, G[i]);
        out[o] = Math.min(255, (s[o] / l) * 255) * v;
        out[o + 1] = Math.min(255, (s[o + 1] / l) * 255) * v;
        out[o + 2] = Math.min(255, (s[o + 2] / l) * 255) * v;
      } else {
        out[o] = out[o + 1] = out[o + 2] = v * 255;
      }
      out[o + 3] = s[o + 3];
    }
    return out;
  },
};

export default effect;
