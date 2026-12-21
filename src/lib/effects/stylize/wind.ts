import { choice, copyOf, hash01, n, num, str, type FilterDef } from '../_shared/kit';

/**
 * Wind: Horizontal streaks trailing from bright edges.
 */
const effect: FilterDef = {
  id: 'wind',
  name: 'Wind',
  category: 'stylize',
  summary: 'Horizontal streaks trailing from bright edges.',
  keywords: ['wind', 'windy', 'streaks', 'blown', 'stretched'],
  related: ['motionBlur', 'diffuse', 'glitch'],
  params: [
    n('strength', 'Strength', 1, 100, 40),
    choice(
      'direction',
      'From',
      [
        ['left', 'Left'],
        ['right', 'Right'],
      ],
      'left',
    ),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Speed streaks and windswept, dramatic looks.',
  },
  run: (s, w, h, p, e) => {
    const st = num(p, 'strength', 40) * e.scale;
    const fromLeft = str(p, 'direction', 'left') === 'left';
    const out = copyOf(s);
    for (let y = 0; y < h; y++) {
      const decay = 1 - 1 / (2 + st * (0.4 + 0.6 * hash01(0, y, 5, e.seed)));
      let cr = 0,
        cg = 0,
        cb = 0;
      for (let k = 0; k < w; k++) {
        const x = fromLeft ? k : w - 1 - k;
        const i = (y * w + x) * 4;
        cr = Math.max(s[i], cr * decay);
        cg = Math.max(s[i + 1], cg * decay);
        cb = Math.max(s[i + 2], cb * decay);
        out[i] = cr;
        out[i + 1] = cg;
        out[i + 2] = cb;
      }
    }
    return out;
  },
};

export default effect;
