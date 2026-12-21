import { copyOf, hash01, n, num, type FilterDef } from '../_shared/kit';
import { dab } from '../_shared/proKit';

/**
 * Film Damage: Old-film wear: dust specks, hairs, long scratches and an aged, faded tone.
 */
const effect: FilterDef = {
  id: 'filmDamage',
  name: 'Film Damage',
  category: 'noise',
  summary: 'Old-film wear: dust specks, hairs, long scratches and an aged, faded tone.',
  keywords: ['film', 'dust', 'scratches', 'old film', 'vintage', 'aged', 'damaged', 'grunge', 'analog'],
  related: ['addNoise', 'sepia', 'lightLeak'],
  params: [
    n('dust', 'Dust', 0, 100, 45, { unit: '%' }),
    n('scratches', 'Scratches', 0, 100, 35, { unit: '%' }),
    n('age', 'Age', 0, 100, 25, { unit: '%' }),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Making a digital photo look like an old print or a worn film frame.',
  },
  run: (s, w, h, p, e) => {
    const dust = num(p, 'dust', 45) / 100;
    const scr = num(p, 'scratches', 35) / 100;
    const age = num(p, 'age', 25) / 100;
    const out = copyOf(s);
    if (age > 0) {
      for (let o = 0; o < s.length; o += 4) {
        const r = s[o],
          g = s[o + 1],
          b = s[o + 2];
        const sr = Math.min(255, r * 0.393 + g * 0.769 + b * 0.189);
        const sg = Math.min(255, r * 0.349 + g * 0.686 + b * 0.168);
        const sb = Math.min(255, r * 0.272 + g * 0.534 + b * 0.131);
        const k = age * 0.45;
        out[o] = (r + (sr - r) * k) * (1 - age * 0.12) + age * 22;
        out[o + 1] = (g + (sg - g) * k) * (1 - age * 0.12) + age * 18;
        out[o + 2] = (b + (sb - b) * k) * (1 - age * 0.12) + age * 10;
      }
    }
    const sc = e.scale;
    const dark: [number, number, number] = [18, 16, 14];
    const light: [number, number, number] = [245, 242, 235];
    // Positions are fractions of the frame, so preview and export place them identically
    const specks = Math.round(dust * 140);
    for (let k = 0; k < specks; k++) {
      const x = hash01(k, 1, 0, e.seed) * w;
      const y = hash01(k, 2, 0, e.seed) * h;
      const isLight = hash01(k, 3, 0, e.seed) < 0.3;
      const col = isLight ? light : dark;
      const alpha = 0.45 + hash01(k, 4, 0, e.seed) * 0.45;
      if (hash01(k, 5, 0, e.seed) < 0.18) {
        // Hair: a short curling stroke of tiny dabs
        let a = hash01(k, 6, 0, e.seed) * Math.PI * 2;
        let cx = x,
          cy = y;
        const steps = 20 + Math.round(hash01(k, 7, 0, e.seed) * 30);
        for (let j = 0; j < steps; j++) {
          dab(out, w, h, cx, cy, 0.55 * sc, col, alpha * 0.8);
          a += (hash01(k, j, 8, e.seed) - 0.5) * 0.5;
          cx += Math.cos(a) * 1.4 * sc;
          cy += Math.sin(a) * 1.4 * sc;
        }
      } else {
        dab(out, w, h, x, y, (0.5 + hash01(k, 9, 0, e.seed) * 2.2) * sc, col, alpha);
      }
    }
    const lines = Math.round(scr * 8);
    for (let k = 0; k < lines; k++) {
      const x0 = hash01(k, 11, 1, e.seed) * w;
      const y0 = hash01(k, 12, 1, e.seed) * h * 0.5;
      const len = (0.35 + hash01(k, 13, 1, e.seed) * 0.65) * h;
      const isLight = hash01(k, 14, 1, e.seed) < 0.7;
      const width = (0.35 + hash01(k, 15, 1, e.seed) * 0.5) * sc;
      for (let y = y0; y < Math.min(h, y0 + len); y += 0.7) {
        const x = x0 + Math.sin(y / (h * 0.11) + k) * 2.5 * sc;
        dab(out, w, h, x, y, width, isLight ? light : dark, 0.32);
      }
    }
    return out;
  },
};

export default effect;
