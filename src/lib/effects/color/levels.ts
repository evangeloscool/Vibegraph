import { clamp, copyOf, n, num, type FilterDef } from '../_shared/kit';

/**
 * Levels: Input black/white points, midtone gamma and output range.
 */
const effect: FilterDef = {
  id: 'levels',
  name: 'Levels',
  category: 'color',
  summary: 'Input black/white points, midtone gamma and output range.',
  keywords: ['levels', 'black point', 'white point', 'gamma', 'flat', 'washed out', 'dull'],
  related: ['hdrToning', 'crossProcess', 'photoFilter'],
  params: [
    n('inBlack', 'Input Black', 0, 250, 0),
    n('gamma', 'Midtones', 0.1, 4, 1, { step: 0.01 }),
    n('inWhite', 'Input White', 5, 255, 255),
    n('outBlack', 'Output Black', 0, 255, 0),
    n('outWhite', 'Output White', 0, 255, 255),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Precise exposure fixes: set the black point, white point and midtones by hand.',
    preview: { values: { inBlack: 40, gamma: 1.3, inWhite: 225 }, note: 'Levels: black 40, midtones 1.30, white 225' },
  },
  run: (s, _w, _h, p) => {
    const ib = num(p, 'inBlack', 0),
      iw = Math.max(ib + 1, num(p, 'inWhite', 255));
    const g = Math.max(0.05, num(p, 'gamma', 1));
    const ob = num(p, 'outBlack', 0),
      ow = num(p, 'outWhite', 255);
    const lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) lut[v] = ob + (ow - ob) * Math.pow(clamp((v - ib) / (iw - ib), 0, 1), 1 / g);
    const out = copyOf(s);
    for (let i = 0; i < s.length; i += 4) {
      out[i] = lut[s[i]];
      out[i + 1] = lut[s[i + 1]];
      out[i + 2] = lut[s[i + 2]];
    }
    return out;
  },
};

export default effect;
