import {
  choice,
  clamp,
  color,
  gaussianPix,
  hexToRgb,
  n,
  num,
  sampleBilinear,
  str,
  type FilterDef,
} from '../_shared/kit';

/**
 * Frame: Puts the photo in a frame: a solid border, an instant-print (Polaroid-style) card, a 35 mm film strip or rounded corners.
 */
const effect: FilterDef = {
  id: 'frame',
  name: 'Frame',
  category: 'stylize',
  summary:
    'Puts the photo in a frame: a solid border, an instant-print (Polaroid-style) card, a 35 mm film strip or rounded corners.',
  keywords: ['frame', 'border', 'polaroid', 'instant', 'film strip', 'rounded corners', 'mat', 'print'],
  related: ['paperTexture', 'filmDamage'],
  params: [
    choice(
      'style',
      'Style',
      [
        ['solid', 'Solid Border'],
        ['instant', 'Instant Print'],
        ['film', '35 mm Film Strip'],
        ['rounded', 'Rounded Corners'],
      ],
      'instant',
    ),
    n('width', 'Width', 1, 30, 6, { unit: '%' }),
    color('color', 'Colour', '#f7f5f0'),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Instant-print memories, film-strip collages and finished-looking posts.',
  },
  run: (s, w, h, p) => {
    const style = str(p, 'style', 'instant');
    const t = Math.max(1, Math.round((num(p, 'width', 6) / 100) * Math.min(w, h)));
    const col = style === 'film' ? ([16, 16, 16] as [number, number, number]) : hexToRgb(str(p, 'color', '#f7f5f0'));
    let ix = t,
      iy = t,
      iw = w - 2 * t,
      ih = h - 2 * t;
    if (style === 'instant') ih = h - t - Math.round(t * 3.2);
    if (style === 'film') {
      ix = Math.round(t * 0.5);
      iw = w - 2 * ix;
      iy = Math.round(t * 1.8);
      ih = h - 2 * iy;
    }
    if (style === 'rounded') {
      ix = 0;
      iy = 0;
      iw = w;
      ih = h;
    }
    iw = Math.max(4, iw);
    ih = Math.max(4, ih);
    // Cover-fit the photo into the opening (a little is cropped, nothing is squashed)
    const fit = Math.max(iw / w, ih / h);
    const srcW = iw / fit,
      srcH = ih / fit;
    const sx0 = (w - srcW) / 2,
      sy0 = (h - srcH) / 2;
    const pre = fit < 0.8 ? gaussianPix(s, w, h, 0.5 * (1 / fit - 1)) : null;
    const out = new Uint8ClampedArray(s.length);
    const px = new Float32Array(4);
    const radius = style === 'rounded' ? t * 2 : 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        out[o + 3] = s[o + 3];
        const inside = x >= ix && x < ix + iw && y >= iy && y < iy + ih;
        let a = inside ? 1 : 0;
        if (inside && radius > 0) {
          const qx = Math.max(ix + radius - (x + 0.5), x + 0.5 - (ix + iw - radius), 0);
          const qy = Math.max(iy + radius - (y + 0.5), y + 0.5 - (iy + ih - radius), 0);
          a = clamp(radius - Math.hypot(qx, qy) + 0.5, 0, 1);
        }
        if (a > 0) {
          if (style === 'rounded') {
            px[0] = s[o];
            px[1] = s[o + 1];
            px[2] = s[o + 2];
          } else {
            sampleBilinear(pre ?? s, w, h, sx0 + (x + 0.5 - ix) / fit, sy0 + (y + 0.5 - iy) / fit, px, 0);
          }
        }
        out[o] = col[0] + (px[0] - col[0]) * a;
        out[o + 1] = col[1] + (px[1] - col[1]) * a;
        out[o + 2] = col[2] + (px[2] - col[2]) * a;
      }
    }
    if (style === 'film') {
      // Sprocket holes along the top and bottom bands
      const hw = Math.max(2, Math.round(t * 0.55));
      const hh = Math.max(2, Math.round(t * 0.75));
      const gap = Math.round(hw * 2.1);
      const yTop = Math.round((iy - hh) / 2);
      const yBot = iy + ih + yTop;
      for (let x0 = Math.round(gap / 2); x0 + hw < w; x0 += gap) {
        for (const y0 of [yTop, yBot]) {
          for (let y = Math.max(0, y0); y < Math.min(h, y0 + hh); y++) {
            for (let x = x0; x < x0 + hw; x++) {
              const o = (y * w + x) * 4;
              out[o] = 236;
              out[o + 1] = 232;
              out[o + 2] = 222;
            }
          }
        }
      }
    }
    return out;
  },
};

export default effect;
