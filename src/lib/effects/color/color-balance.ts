import { choice, clamp, copyOf, n, num, str, type FilterDef } from '../_shared/kit';
import { hslToRgb, rgbToHsl } from '../_shared/proKit';

/**
 * Color Balance: Pushes the shadows, midtones or highlights towards cyan/red, magenta/green or yellow/blue, keeping brightness if you want.
 */
const effect: FilterDef = {
  id: 'colorBalance',
  name: 'Color Balance',
  category: 'color',
  summary:
    'Pushes the shadows, midtones or highlights towards cyan/red, magenta/green or yellow/blue, keeping brightness if you want.',
  keywords: ['color balance', 'colour balance', 'cast', 'white balance', 'tint shadows', 'grade'],
  related: ['photoFilter', 'selectiveColor', 'crossProcess'],
  params: [
    choice(
      'tone',
      'Tones',
      [
        ['shadows', 'Shadows'],
        ['midtones', 'Midtones'],
        ['highlights', 'Highlights'],
      ],
      'midtones',
    ),
    n('cyanRed', 'Cyan ↔ Red', -100, 100, 0),
    n('magentaGreen', 'Magenta ↔ Green', -100, 100, 0),
    n('yellowBlue', 'Yellow ↔ Blue', -100, 100, 0),
    choice(
      'preserve',
      'Preserve Luminosity',
      [
        ['yes', 'On'],
        ['no', 'Off'],
      ],
      'yes',
    ),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Warming or cooling just the shadows, midtones or highlights, and correcting mixed-light casts.',
    preview: { values: { tone: 'midtones', cyanRed: 35, yellowBlue: -45 }, note: 'Midtones: +35 red, +45 yellow' },
  },
  run: (s, _w, _h, p) => {
    const tone = str(p, 'tone', 'midtones');
    const shift = [num(p, 'cyanRed', 0) / 100, num(p, 'magentaGreen', 0) / 100, num(p, 'yellowBlue', 0) / 100];
    const keep = str(p, 'preserve', 'yes') === 'yes';
    if (!shift[0] && !shift[1] && !shift[2]) return copyOf(s);
    // GIMP's transfer weights (a = 0.25, b = 0.333, scale = 0.7)
    const A = 0.25,
      B = 0.333,
      SC = 0.7;
    const lut = new Float32Array(256);
    for (let v = 0; v < 256; v++) {
      const l = v / 255;
      lut[v] =
        tone === 'shadows'
          ? clamp((l - B) / -A + 0.5, 0, 1) * SC
          : tone === 'highlights'
            ? clamp((l + B - 1) / A + 0.5, 0, 1) * SC
            : clamp((l - B) / A + 0.5, 0, 1) * clamp((l + B - 1) / -A + 0.5, 0, 1) * SC;
    }
    const out = copyOf(s);
    const hsl = new Float64Array(3);
    const tmp = new Float64Array(3);
    for (let o = 0; o < s.length; o += 4) {
      const r = s[o],
        g = s[o + 1],
        b = s[o + 2];
      const l = Math.round((Math.max(r, g, b) + Math.min(r, g, b)) / 2);
      // Half of GIMP's transfer strength, which matches Photoshop's Color Balance more closely
      const wgt = lut[l] * 128;
      const nr = clamp(r + shift[0] * wgt, 0, 255);
      const ng = clamp(g + shift[1] * wgt, 0, 255);
      const nb = clamp(b + shift[2] * wgt, 0, 255);
      if (keep) {
        rgbToHsl(r, g, b, hsl);
        rgbToHsl(nr, ng, nb, tmp);
        hslToRgb(tmp[0], tmp[1], hsl[2], out, o);
      } else {
        out[o] = nr;
        out[o + 1] = ng;
        out[o + 2] = nb;
      }
    }
    return out;
  },
};

export default effect;
