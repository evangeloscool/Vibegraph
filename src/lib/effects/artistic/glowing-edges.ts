import { gaussianPix, n, num, sobelRGB, type FilterDef } from '../_shared/kit';

/**
 * Glowing Edges: Neon-lit coloured edges on black.
 */
const effect: FilterDef = {
  id: 'glowingEdges',
  name: 'Glowing Edges',
  category: 'artistic',
  summary: 'Neon-lit coloured edges on black.',
  keywords: ['neon', 'glowing edges', 'glow edges', 'tron', 'cyberpunk lines', 'electric'],
  related: ['findEdges', 'bloom', 'solarize'],
  params: [n('width', 'Edge Width', 1, 6, 2, { unit: 'px' }), n('brightness', 'Brightness', 0, 100, 70)],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Neon outlines and sci-fi posters.',
  },
  run: (s, w, h, p, e) => {
    const sm = gaussianPix(s, w, h, num(p, 'width', 2) * 0.6 * e.scale);
    const out = new Uint8ClampedArray(s.length);
    const gain = (0.5 + num(p, 'brightness', 70) / 25) / 4;
    sobelRGB(sm, w, h, (o, c, mag) => {
      out[o + c] = mag * gain;
      if (c === 2) out[o + 3] = s[o + 3];
    });
    return out;
  },
};

export default effect;
