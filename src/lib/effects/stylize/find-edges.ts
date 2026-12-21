import { sobelRGB, type FilterDef } from '../_shared/kit';

/**
 * Find Edges: Sobel edges per channel, dark lines on white.
 */
const effect: FilterDef = {
  id: 'findEdges',
  name: 'Find Edges',
  category: 'stylize',
  summary: 'Sobel edges per channel, dark lines on white.',
  keywords: ['edges', 'outline', 'contour', 'line drawing', 'find edges'],
  related: ['pencilSketch', 'glowingEdges', 'threshold'],
  params: [],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Line-art outlines and colouring-page looks.',
  },
  run: (s, w, h) => {
    const out = new Uint8ClampedArray(s.length);
    sobelRGB(s, w, h, (o, c, mag) => {
      out[o + c] = 255 - mag;
      if (c === 2) out[o + 3] = s[o + 3];
    });
    return out;
  },
};

export default effect;
