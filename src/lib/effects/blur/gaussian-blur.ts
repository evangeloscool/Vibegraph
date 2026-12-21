import { gaussianPix, n, num, type FilterDef } from '../_shared/kit';

/**
 * Gaussian Blur: Smooth, even blur. Use target "background" for a fake shallow depth of field.
 */
const effect: FilterDef = {
  id: 'gaussianBlur',
  name: 'Gaussian Blur',
  category: 'blur',
  summary: 'Smooth, even blur. Use target "background" for a fake shallow depth of field.',
  keywords: ['blur', 'soften', 'soft', 'defocus', 'gaussian', 'blurry', 'bokeh', 'depth of field', 'dof'],
  related: ['tiltShift', 'motionBlur', 'radialBlur', 'surfaceBlur'],
  params: [n('radius', 'Radius', 0, 60, 6, { step: 0.5, unit: 'px' })],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor: 'Soft backgrounds behind a subject (apply it to the background only), or privacy blur.',
  },
  run: (s, w, h, p, e) => gaussianPix(s, w, h, num(p, 'radius', 6) * e.scale),
};

export default effect;
