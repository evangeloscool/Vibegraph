import { clamp, copyOf, hash01, n, num, sampleBilinear, smooth, type FilterDef } from '../_shared/kit';
import { noise1 } from '../_shared/proKit';

/**
 * VHS Tape: Worn videotape look: tracking wobble, smeared and offset colour, tape noise and scanlines.
 */
const effect: FilterDef = {
  id: 'vhs',
  name: 'VHS Tape',
  category: 'stylize',
  summary: 'Worn videotape look: tracking wobble, smeared and offset colour, tape noise and scanlines.',
  keywords: ['vhs', 'tape', 'retro', '80s', '90s', 'analog', 'camcorder', 'scanlines', 'crt', 'video'],
  related: ['glitch', 'chromaticAberration', 'pixelSort'],
  params: [
    n('tracking', 'Tracking Wobble', 0, 100, 35, { unit: '%' }),
    n('chroma', 'Colour Bleed', 0, 100, 50, { unit: '%' }),
    n('noise', 'Tape Noise', 0, 100, 30, { unit: '%' }),
    n('scanlines', 'Scanlines', 0, 100, 40, { unit: '%' }),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: '80s and 90s nostalgia, music videos and lo-fi aesthetics.',
  },
  run: (s, w, h, p, e) => {
    const tr = num(p, 'tracking', 35) / 100;
    const ch = num(p, 'chroma', 50) / 100;
    const nz = num(p, 'noise', 30) / 100;
    const sl = num(p, 'scanlines', 40) / 100;
    const sc = e.scale;
    const N = w * h;
    const Yp = new Float32Array(N);
    const Ip = new Float32Array(N);
    const Qp = new Float32Array(N);
    const px = new Float32Array(4);
    for (let y = 0; y < h; y++) {
      // Wobble: slow wave plus a torn band near the bottom of the frame
      const v = y / h;
      let shift = (noise1(v * 18, 0, e.seed) - 0.5) * 6 * tr * sc;
      if (v > 0.9) shift += (noise1(v * 160, 1, e.seed) - 0.3) * 24 * tr * sc * smooth((v - 0.9) / 0.05);
      for (let x = 0; x < w; x++) {
        sampleBilinear(s, w, h, x + 0.5 - shift, y + 0.5, px, 0);
        const i = y * w + x;
        Yp[i] = 0.299 * px[0] + 0.587 * px[1] + 0.114 * px[2];
        Ip[i] = 0.596 * px[0] - 0.274 * px[1] - 0.322 * px[2];
        Qp[i] = 0.211 * px[0] - 0.523 * px[1] + 0.312 * px[2];
      }
    }
    // Colour bleeds sideways and lags behind the brightness signal
    const cb = Math.max(1, Math.round(ch * 6 * sc));
    const lag = ch * 4 * sc;
    const smear = (pl: Float32Array, r: number) => {
      const outp = new Float32Array(N);
      for (let y = 0; y < h; y++) {
        let acc = 0;
        const row = y * w;
        for (let k = -r; k <= r; k++) acc += pl[row + clamp(k, 0, w - 1)];
        for (let x = 0; x < w; x++) {
          outp[row + x] = acc / (2 * r + 1);
          acc += pl[row + Math.min(w - 1, x + r + 1)] - pl[row + Math.max(0, x - r)];
        }
      }
      return outp;
    };
    const Is = smear(Ip, cb);
    const Qs = smear(Qp, cb);
    const Ys = smear(Yp, Math.max(1, Math.round(0.6 * sc)));
    const period = Math.max(2, Math.round(2 * sc));
    const out = copyOf(s);
    for (let y = 0; y < h; y++) {
      const dark = y % period < period / 2 ? 1 - sl * 0.35 : 1;
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const xi = clamp(Math.round(x - lag), 0, w - 1);
        const I = Is[y * w + xi] * 0.9;
        const Q = Qs[y * w + xi] * 0.9;
        let Yv = Ys[i] + (hash01(x, y, 3, e.seed) + hash01(x, y, 4, e.seed) - 1) * 40 * nz;
        // Rare white dropout streaks
        if (nz > 0 && hash01((x / (14 * sc)) | 0, y, 5, e.seed) > 1 - nz * 0.004) Yv += 120 * nz;
        Yv *= dark;
        const o = i * 4;
        out[o] = Yv + 0.956 * I + 0.621 * Q;
        out[o + 1] = Yv - 0.272 * I - 0.647 * Q;
        out[o + 2] = Yv - 1.106 * I + 1.703 * Q;
      }
    }
    return out;
  },
};

export default effect;
