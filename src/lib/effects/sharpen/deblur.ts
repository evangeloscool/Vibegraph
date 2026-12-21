import { clamp, gaussianPix, gaussianPlane, n, num, type FilterDef } from '../_shared/kit';
import { applyLumaDelta, lumaPlane } from '../_shared/proKit';

/**
 * Deblur: Recovers detail from slightly out-of-focus photos by undoing a blur (Richardson-Lucy deconvolution), rather than just adding edge contrast.
 */
const effect: FilterDef = {
  id: 'deblur',
  name: 'Deblur',
  category: 'sharpen',
  summary:
    'Recovers detail from slightly out-of-focus photos by undoing a blur (Richardson-Lucy deconvolution), rather than just adding edge contrast.',
  keywords: ['deblur', 'unblur', 'out of focus', 'blurry', 'shake reduction', 'deconvolution', 'sharpen', 'soft focus'],
  related: ['smartSharpen', 'unsharpMask', 'highPass'],
  params: [
    n('radius', 'Blur Radius', 0.5, 6, 1.5, { step: 0.1, unit: 'px' }),
    n('iterations', 'Iterations', 1, 30, 10),
    n('noise', 'Noise Suppression', 0, 100, 30, { unit: '%' }),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Slightly missed focus or a little camera shake, where sharpening alone looks crunchy.',
    preview: { values: { radius: 1.6, iterations: 12, noise: 20 }, note: 'Undoing a 1.6 px blur' },
    previewBefore: (src) => {
      // The same 1.6 px Gaussian blur the Gaussian Blur effect applies
      const out = gaussianPix(new Uint8ClampedArray(src.data), src.width, src.height, 1.6);
      return new ImageData(new Uint8ClampedArray(out), src.width, src.height);
    },
    closeUp: true,
  },
  run: (s, w, h, p, e) => {
    const sigma = num(p, 'radius', 1.5) * e.scale;
    const iters = Math.round(num(p, 'iterations', 10));
    const noise = num(p, 'noise', 30) / 100;
    const N = w * h;
    const Y = lumaPlane(s, N);
    const obs = noise > 0 ? gaussianPlane(Y, w, h, 0.3 + noise * 0.8) : Y;
    let est: Float32Array = new Float32Array(obs);
    const ratio = new Float32Array(N);
    for (let it = 0; it < iters; it++) {
      const c = gaussianPlane(est, w, h, sigma);
      for (let i = 0; i < N; i++) ratio[i] = (obs[i] + 1) / (c[i] + 1);
      const corr = gaussianPlane(ratio, w, h, sigma);
      const next = new Float32Array(N);
      for (let i = 0; i < N; i++) next[i] = clamp(est[i] * clamp(corr[i], 0.5, 2), 0, 255);
      est = next;
    }
    // Noise suppression also lets the original's finest grain through untouched
    for (let i = 0; i < N; i++) est[i] += (Y[i] - obs[i]) * (1 - noise);
    return applyLumaDelta(s, Y, est, 90);
  },
};

export default effect;
