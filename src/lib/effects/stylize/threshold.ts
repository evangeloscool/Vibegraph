import { copyOf, luma, n, num, type FilterDef } from '../_shared/kit';

/**
 * Threshold: Pure black and white at a luminance cut-off.
 */
const effect: FilterDef = {
  id: 'threshold',
  name: 'Threshold',
  category: 'stylize',
  summary: 'Pure black and white at a luminance cut-off.',
  keywords: ['threshold', 'stencil', 'pure black and white', 'bitmap', 'xerox', 'photocopy'],
  related: ['posterize', 'findEdges', 'blackWhite'],
  params: [n('level', 'Level', 1, 255, 128)],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Stark black-and-white graphics, stencils and stamps.',
  },
  run: (s, _w, _h, p) => {
    const t = num(p, 'level', 128);
    const out = copyOf(s);
    for (let i = 0; i < s.length; i += 4) {
      const v = luma(s[i], s[i + 1], s[i + 2]) >= t ? 255 : 0;
      out[i] = out[i + 1] = out[i + 2] = v;
    }
    return out;
  },
};

export default effect;
