import { rgbToLab } from '../../selection/lab';
import { choice, n, num, str, type FilterDef } from '../_shared/kit';
export { rgbToLab };

/**
 * Match Color: gives this photo the colour and brightness of another (Reinhard transfer in Lab).
 * The other photo's colour statistics are kept as hidden params (set by the panel's Source
 * picker, see openui/MatchColorSource.svelte), so the effect saves, undoes and exports like any
 * other. With no source, Neutralize alone removes a colour cast.
 */

// ---- sRGB ⇄ CIELAB (D65) ----
const fi = (t: number) => (t > 0.206893 ? t * t * t : (t - 16 / 116) / 7.787);
const gamma = (c: number) => {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(Math.max(0, c), 1 / 2.4) - 0.055;
  return v * 255;
};

function labToRgb(L: number, a: number, b: number): [number, number, number] {
  const y = (L + 16) / 116;
  const X = fi(y + a / 500) * 0.95047,
    Y = fi(y),
    Z = fi(y - b / 200) * 1.08883;
  return [
    gamma(X * 3.2406 + Y * -1.5372 + Z * -0.4986),
    gamma(X * -0.9689 + Y * 1.8758 + Z * 0.0415),
    gamma(X * 0.0557 + Y * -0.204 + Z * 1.057),
  ];
}

interface LabStats {
  L: number;
  Ls: number;
  a: number;
  as: number;
  b: number;
  bs: number;
}

/** Mean and spread of L, a, b over RGBA pixels (every `step`-th pixel; transparent ones skipped). */
export function labStats(px: Uint8ClampedArray, step = 1): LabStats {
  let n = 0,
    sL = 0,
    sa = 0,
    sb = 0,
    qL = 0,
    qa = 0,
    qb = 0;
  for (let i = 0; i < px.length; i += 4 * step) {
    if (px[i + 3] < 128) continue;
    const [L, a, b] = rgbToLab(px[i], px[i + 1], px[i + 2]);
    sL += L;
    sa += a;
    sb += b;
    qL += L * L;
    qa += a * a;
    qb += b * b;
    n++;
  }
  n = Math.max(1, n);
  const m = (s: number) => s / n;
  const sd = (q: number, s: number) => Math.sqrt(Math.max(1e-6, q / n - (s / n) ** 2));
  return { L: m(sL), Ls: sd(qL, sL), a: m(sa), as: sd(qa, sa), b: m(sb), bs: sd(qb, sb) };
}

const hidden = { hidden: true, step: 0.01 } as const;

const effect: FilterDef = {
  id: 'matchColor',
  name: 'Match Color',
  category: 'color',
  summary:
    'Gives the photo the colours and brightness of another photo (pick it as the Source). Neutralize removes a colour cast.',
  keywords: [
    'match color',
    'match colour',
    'colour transfer',
    'color grade',
    'consistent',
    'series',
    'cast',
    'neutralize',
    'look of',
  ],
  related: ['colorBalance', 'photoFilter', 'autoWhiteBalance'],
  params: [
    n('luminance', 'Luminance', 0, 200, 100, { unit: '%' }),
    n('intensity', 'Colour Intensity', 0, 200, 100, { unit: '%' }),
    n('fade', 'Fade', 0, 100, 0, { unit: '%' }),
    choice(
      'neutralize',
      'Neutralize',
      [
        ['off', 'Off'],
        ['on', 'On'],
      ],
      'off',
    ),
    // the source photo's colours (set by the Source picker)
    n('hasSrc', 'Has source', 0, 1, 0, { hidden: true }),
    n('srcL', 'Source L', 0, 100, 50, hidden),
    n('srcLs', 'Source L spread', 0, 100, 20, hidden),
    n('srcA', 'Source a', -128, 128, 0, hidden),
    n('srcAs', 'Source a spread', 0, 128, 10, hidden),
    n('srcB', 'Source b', -128, 128, 0, hidden),
    n('srcBs', 'Source b spread', 0, 128, 10, hidden),
  ],
  wiki: {
    goodFor:
      'Making a series of photos (shot at different times or on different cameras) look like they belong together.',
  },
  run: (s, w, h, p) => {
    const has = num(p, 'hasSrc', 0) >= 0.5;
    const neutral = str(p, 'neutralize', 'off') === 'on';
    if (!has && !neutral) return s;
    const t = labStats(s, Math.max(1, Math.floor((w * h) / 250_000)));
    const src: LabStats = has
      ? {
          L: num(p, 'srcL', 50),
          Ls: num(p, 'srcLs', 20),
          a: num(p, 'srcA', 0),
          as: num(p, 'srcAs', 10),
          b: num(p, 'srcB', 0),
          bs: num(p, 'srcBs', 10),
        }
      : { ...t };
    if (neutral) {
      src.a = 0;
      src.b = 0;
    }
    const lum = num(p, 'luminance', 100) / 100;
    const ci = num(p, 'intensity', 100) / 100;
    const keep = num(p, 'fade', 0) / 100;
    // the brightness match follows Luminance: 0 keeps this photo's own, 100 % the source's, 200 % beyond
    const goalL = t.L + (src.L - t.L) * lum;
    const kL = 1 + (src.Ls / Math.max(1, t.Ls) - 1) * Math.min(1, lum);
    const ka = (src.as / Math.max(0.5, t.as)) * ci;
    const kb = (src.bs / Math.max(0.5, t.bs)) * ci;
    // a and b: shift towards the source mean, then scale the spread around it
    const out = new Uint8ClampedArray(s.length);
    for (let i = 0; i < s.length; i += 4) {
      const [L, a, b] = rgbToLab(s[i], s[i + 1], s[i + 2]);
      const L2 = goalL + (L - t.L) * kL;
      const a2 = src.a * Math.min(1, ci) + t.a * (1 - Math.min(1, ci)) + (a - t.a) * ka;
      const b2 = src.b * Math.min(1, ci) + t.b * (1 - Math.min(1, ci)) + (b - t.b) * kb;
      const [r, g, bl] = labToRgb(L2, a2, b2);
      out[i] = r + (s[i] - r) * keep;
      out[i + 1] = g + (s[i + 1] - g) * keep;
      out[i + 2] = bl + (s[i + 2] - bl) * keep;
      out[i + 3] = s[i + 3];
    }
    return out;
  },
};

export default effect;
