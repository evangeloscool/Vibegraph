import { choice, copyOf, n, num, str, type FilterDef } from '../_shared/kit';

/**
 * Mirror: Reflects one half of the photo onto the other for perfect symmetry, or all four quarters at once.
 */
const effect: FilterDef = {
  id: 'mirror',
  name: 'Mirror',
  category: 'distort',
  summary: 'Reflects one half of the photo onto the other for perfect symmetry, or all four quarters at once.',
  keywords: ['mirror', 'symmetry', 'reflect', 'flip half', 'symmetrical'],
  related: ['kaleidoscope', 'polar'],
  params: [
    choice(
      'mode',
      'Mode',
      [
        ['left', 'Left → Right'],
        ['right', 'Right → Left'],
        ['top', 'Top → Bottom'],
        ['bottom', 'Bottom → Top'],
        ['quad', 'Four-way'],
      ],
      'left',
    ),
    n('pos', 'Mirror line X', 5, 95, 50, { unit: '%' }),
    n('posY', 'Mirror line Y', 5, 95, 50, { unit: '%' }),
  ],
  handle: {
    kind: 'axis',
    x: 'pos',
    y: 'posY',
    axes: (p) => {
      const m = String(p.mode ?? 'left');
      return { v: m === 'left' || m === 'right' || m === 'quad', h: m === 'top' || m === 'bottom' || m === 'quad' };
    },
  },
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Symmetrical faces and architecture, surreal reflections and pattern art.',
  },
  run: (s, w, h, p) => {
    const mode = str(p, 'mode', 'left');
    // mirror lines (draggable): pixel edges at ax / ay
    const ax = Math.round((w * num(p, 'pos', 50)) / 100);
    const ay = Math.round((h * num(p, 'posY', 50)) / 100);
    const out = copyOf(s);
    const reflect = (v: number, axis: number, n: number) => {
      const r = 2 * axis - 1 - v;
      return r < 0 ? 0 : r > n - 1 ? n - 1 : r;
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sx = x,
          sy = y;
        if ((mode === 'left' || mode === 'quad') && x >= ax) sx = reflect(x, ax, w);
        if (mode === 'right' && x < ax) sx = reflect(x, ax, w);
        if ((mode === 'top' || mode === 'quad') && y >= ay) sy = reflect(y, ay, h);
        if (mode === 'bottom' && y < ay) sy = reflect(y, ay, h);
        if (sx === x && sy === y) continue;
        const o = (y * w + x) * 4,
          so = (sy * w + sx) * 4;
        out[o] = s[so];
        out[o + 1] = s[so + 1];
        out[o + 2] = s[so + 2];
      }
    }
    return out;
  },
};

export default effect;
