import { choice, copyOf, luma, n, num, smooth, str, type FilterDef } from '../_shared/kit';
import { bokehPlane, downsampleChannel, downsamplePlanes, planeAt } from '../_shared/proKit';

/**
 * Lens Blur: Realistic camera-lens blur: bright points bloom into round or hexagonal bokeh discs. Optionally keep a spot in focus (iris), placed by dragging.
 */
const effect: FilterDef = {
  id: 'lensBlur',
  name: 'Lens Blur',
  category: 'blur',
  summary:
    'Realistic camera-lens blur: bright points bloom into round or hexagonal bokeh discs. Optionally keep a spot in focus (iris), placed by dragging.',
  keywords: ['lens blur', 'bokeh', 'depth of field', 'aperture', 'iris blur', 'field blur', 'defocus', 'dslr'],
  related: ['gaussianBlur', 'tiltShift', 'radialBlur'],
  params: [
    n('radius', 'Radius', 0, 60, 14, { unit: 'px' }),
    n('highlights', 'Bokeh Highlights', 0, 100, 50, { unit: '%' }),
    choice(
      'shape',
      'Shape',
      [
        ['disc', 'Circle'],
        ['hex', 'Hexagon'],
      ],
      'disc',
    ),
    choice(
      'focus',
      'Focus',
      [
        ['none', 'Blur everything'],
        ['center', 'Sharp spot (iris)'],
      ],
      'none',
    ),
    n('focusSize', 'Focus Size', 5, 90, 35, { unit: '%' }),
    n('focusX', 'Focus X', 0, 100, 50, { unit: '%' }),
    n('focusY', 'Focus Y', 0, 100, 50, { unit: '%' }),
  ],
  handle: { x: 'focusX', y: 'focusY', size: 'focusSize', when: (p) => p.focus === 'center' },
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Fake shallow depth of field with real-looking bokeh balls from lights and highlights.',
    preview: { values: { radius: 16, focus: 'center', focusSize: 40 }, note: 'Radius 16 px, sharp centre' },
  },
  run: (s, w, h, p, e) => {
    const R = num(p, 'radius', 14) * e.scale;
    if (R < 0.6) return copyOf(s);
    const boost = (num(p, 'highlights', 50) / 100) * 6;
    const hex = str(p, 'shape', 'disc') === 'hex';
    const toLin = new Float32Array(256);
    for (let v = 0; v < 256; v++) toLin[v] = Math.pow(v / 255, 2.2);
    // Bright pixels get more weight, so small highlights spread into visible bokeh discs;
    // dividing by the blurred weight keeps large bright areas from washing out.
    const lin = new Float32Array(s.length);
    for (let o = 0; o < s.length; o += 4) {
      const bright = smooth((luma(s[o], s[o + 1], s[o + 2]) / 255 - 0.72) / 0.28);
      const m = 1 + boost * bright * bright;
      lin[o] = toLin[s[o]] * m;
      lin[o + 1] = toLin[s[o + 1]] * m;
      lin[o + 2] = toLin[s[o + 2]] * m;
      lin[o + 3] = m;
    }
    const f = Math.max(1, Math.ceil(R / 10));
    const { planes, sw, sh } = downsamplePlanes(s, w, h, f, lin);
    const weight = downsampleChannel(lin, w, h, f, 3, sw, sh);
    const wBlur = bokehPlane(weight, sw, sh, R / f, hex);
    const blurred = planes.map((pl) => {
      const b = bokehPlane(pl, sw, sh, R / f, hex);
      // Highlights still glow a little brighter than a plain average, like a real lens
      for (let i = 0; i < b.length; i++) b[i] = (b[i] / wBlur[i]) * (1 + (wBlur[i] - 1) * 0.15);
      return b;
    });
    const focus = str(p, 'focus', 'none') === 'center';
    const fs = num(p, 'focusSize', 35) / 100;
    // sharp circle: centre and radius (% of the short side) can be dragged on the photo
    const fx = (w * num(p, 'focusX', 50)) / 100,
      fy = (h * num(p, 'focusY', 50)) / 100;
    const fr = Math.max(1, fs * Math.min(w, h));
    const out = copyOf(s);
    for (let y = 0; y < h; y++) {
      const sy = (y + 0.5) / f;
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        let m = 1;
        if (focus) {
          const d = Math.hypot(x + 0.5 - fx, y + 0.5 - fy) / fr;
          m = smooth((d - 1) / 0.8);
          if (m <= 0) continue;
        }
        const sx = (x + 0.5) / f;
        for (let c = 0; c < 3; c++) {
          const v = 255 * Math.pow(Math.min(1, planeAt(blurred[c], sw, sh, sx, sy)), 1 / 2.2);
          out[o + c] = s[o + c] + (v - s[o + c]) * m;
        }
      }
    }
    return out;
  },
};

export default effect;
