import { copyOf, type FilterDef } from '../_shared/kit';

/**
 * Solarize: Inverts the highlights, like an over-exposed darkroom print.
 */
const effect: FilterDef = {
  id: 'solarize',
  name: 'Solarize',
  category: 'stylize',
  summary: 'Inverts the highlights, like an over-exposed darkroom print.',
  keywords: ['solarize', 'solarise', 'sabattier', 'psychedelic', 'darkroom'],
  related: ['posterize', 'gradientMap', 'glowingEdges'],
  params: [],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Surreal darkroom (Man Ray) style images.',
  },
  run: (s) => {
    const out = copyOf(s);
    for (let i = 0; i < s.length; i += 4) for (let c = 0; c < 3; c++) if (s[i + c] > 127) out[i + c] = 255 - s[i + c];
    return out;
  },
};

export default effect;
