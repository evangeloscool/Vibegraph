import { copyOf, n, num, type FilterDef } from '../_shared/kit';

/**
 * Channel Mixer: Builds each output channel from a mix of the red, green and blue inputs, like Photoshop’s Channel Mixer.
 */
const effect: FilterDef = {
  id: 'channelMixer',
  name: 'Channel Mixer',
  category: 'color',
  summary: 'Builds each output channel from a mix of the red, green and blue inputs, like Photoshop’s Channel Mixer.',
  keywords: ['channel mixer', 'channels', 'swap channels', 'infrared', 'false color', 'mix'],
  related: ['blackWhite', 'selectiveColor', 'colorBalance'],
  params: [
    n('rr', 'Red ← Red', -200, 200, 100, { unit: '%' }),
    n('rg', 'Red ← Green', -200, 200, 0, { unit: '%' }),
    n('rb', 'Red ← Blue', -200, 200, 0, { unit: '%' }),
    n('gr', 'Green ← Red', -200, 200, 0, { unit: '%' }),
    n('gg', 'Green ← Green', -200, 200, 100, { unit: '%' }),
    n('gb', 'Green ← Blue', -200, 200, 0, { unit: '%' }),
    n('br', 'Blue ← Red', -200, 200, 0, { unit: '%' }),
    n('bg', 'Blue ← Green', -200, 200, 0, { unit: '%' }),
    n('bb', 'Blue ← Blue', -200, 200, 100, { unit: '%' }),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'False-colour and infrared looks, and fixing a photo with one weak colour channel.',
    preview: { values: { rr: 0, rb: 100, br: 100, bb: 0 }, note: 'Red and blue channels swapped' },
  },
  run: (s, _w, _h, p) => {
    const m = ['rr', 'rg', 'rb', 'gr', 'gg', 'gb', 'br', 'bg', 'bb'].map(
      (k, i) => num(p, k, i % 4 === 0 ? 100 : 0) / 100,
    );
    const out = copyOf(s);
    for (let o = 0; o < s.length; o += 4) {
      const r = s[o],
        g = s[o + 1],
        b = s[o + 2];
      out[o] = r * m[0] + g * m[1] + b * m[2];
      out[o + 1] = r * m[3] + g * m[4] + b * m[5];
      out[o + 2] = r * m[6] + g * m[7] + b * m[8];
    }
    return out;
  },
};

export default effect;
