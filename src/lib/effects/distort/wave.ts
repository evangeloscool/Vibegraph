import { choice, clamp, hash01, n, num, remap, str, type FilterDef } from '../_shared/kit';

/**
 * Wave: Seeded wave generators displace the image (sine, triangle or square).
 */
const effect: FilterDef = {
  id: 'wave',
  name: 'Wave',
  category: 'distort',
  summary: 'Seeded wave generators displace the image (sine, triangle or square).',
  keywords: ['wave', 'wavy', 'warp', 'liquid', 'underwater', 'heat haze', 'trippy'],
  related: ['ripple', 'twirl', 'glitch'],
  params: [
    n('wavelength', 'Wavelength', 4, 400, 90, { unit: 'px' }),
    n('amplitude', 'Amplitude', 0, 80, 8, { unit: 'px' }),
    n('generators', 'Generators', 1, 8, 3),
    choice(
      'type',
      'Type',
      [
        ['sine', 'Sine'],
        ['triangle', 'Triangle'],
        ['square', 'Square'],
      ],
      'sine',
    ),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Heat haze, underwater and psychedelic distortion.',
  },
  run: (s, w, h, p, e) => {
    const gens = clamp(Math.round(num(p, 'generators', 3)), 1, 8);
    const wl = Math.max(2, num(p, 'wavelength', 90) * e.scale);
    const amp = num(p, 'amplitude', 8) * e.scale;
    const type = str(p, 'type', 'sine');
    const shape = (ph: number) => {
      if (type === 'sine') return Math.sin(ph);
      const q = (((ph % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2);
      return type === 'triangle' ? 1 - 4 * Math.abs(q - 0.5) : q < 0.5 ? 1 : -1;
    };
    const G = Array.from({ length: gens }, (_, i) => [
      wl * (0.6 + 0.8 * hash01(i, 1, 7, e.seed)),
      amp * (0.5 + 0.5 * hash01(i, 2, 7, e.seed)),
      hash01(i, 3, 7, e.seed) * Math.PI * 2,
      hash01(i, 4, 7, e.seed) * Math.PI * 2,
    ]);
    // x-offset depends only on the row and y-offset only on the column: precompute both.
    const DX = new Float32Array(h),
      DY = new Float32Array(w);
    for (let y = 0; y < h; y++)
      for (const [len, a, p1] of G) DX[y] += (a * shape((Math.PI * 2 * (y + 0.5)) / len + p1)) / gens;
    for (let x = 0; x < w; x++)
      for (const [len, a, , p2] of G) DY[x] += (a * shape((Math.PI * 2 * (x + 0.5)) / len + p2)) / gens;
    return remap(s, w, h, (x, y, pt) => {
      pt[0] = x + DX[y | 0];
      pt[1] = y + DY[x | 0];
    });
  },
};

export default effect;
