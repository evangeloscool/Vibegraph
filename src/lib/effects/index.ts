/**
 * Every effect in Vibegraph, one file each, grouped by category folder.
 * To add an effect: create src/lib/effects/<category>/<name>.ts (copy any existing one),
 * then add one import line and one list entry below. The order here is the order in the UI.
 */
import type { FilterDef } from './_shared/kit';

import gaussianBlur from './blur/gaussian-blur';
import motionBlur from './blur/motion-blur';
import radialBlur from './blur/radial-blur';
import tiltShift from './blur/tilt-shift';
import surfaceBlur from './blur/surface-blur';
import unsharpMask from './sharpen/unsharp-mask';
import smartSharpen from './sharpen/smart-sharpen';
import highPass from './sharpen/high-pass';
import addNoise from './noise/add-noise';
import reduceNoise from './noise/reduce-noise';
import median from './noise/median';
import dustScratches from './noise/dust-scratches';
import oilPaint from './artistic/oil-paint';
import watercolor from './artistic/watercolor';
import pencilSketch from './artistic/pencil-sketch';
import cartoon from './artistic/cartoon';
import glowingEdges from './artistic/glowing-edges';
import emboss from './stylize/emboss';
import findEdges from './stylize/find-edges';
import solarize from './stylize/solarize';
import posterize from './stylize/posterize';
import threshold from './stylize/threshold';
import wind from './stylize/wind';
import diffuse from './stylize/diffuse';
import mosaic from './pixelate/mosaic';
import crystallize from './pixelate/crystallize';
import pointillize from './pixelate/pointillize';
import colorHalftone from './pixelate/color-halftone';
import fragment from './pixelate/fragment';
import twirl from './distort/twirl';
import pinch from './distort/pinch';
import spherize from './distort/spherize';
import wave from './distort/wave';
import ripple from './distort/ripple';
import polar from './distort/polar';
import lensDistortion from './distort/lens-distortion';
import chromaticAberration from './distort/chromatic-aberration';
import glitch from './distort/glitch';
import glassBlocks from './distort/glass-blocks';
import levels from './color/levels';
import photoFilter from './color/photo-filter';
import blackWhite from './color/black-white';
import gradientMap from './color/gradient-map';
import sepia from './color/sepia';
import crossProcess from './color/cross-process';
import hdrToning from './color/hdr-toning';
import vibranceBoost from './color/vibrance-boost';
import bloom from './light/bloom';
import lensFlare from './light/lens-flare';
import sunRays from './light/sun-rays';
import lightLeak from './light/light-leak';
import spotlight from './light/spotlight';
import fog from './light/fog';
import channelMixer from './color/channel-mixer';
import selectiveColor from './color/selective-color';
import colorBalance from './color/color-balance';
import autoWhiteBalance from './color/auto-white-balance';
import equalize from './color/equalize';
import replaceColor from './color/replace-color';
import matchColor from './color/match-color';
import skinSmoothing from './retouch/skin-smoothing';
import defringe from './retouch/defringe';
import perspective from './retouch/perspective';
import deblur from './sharpen/deblur';
import lensBlur from './blur/lens-blur';
import dither from './pixelate/dither';
import pixelSort from './stylize/pixel-sort';
import vhs from './stylize/vhs';
import kaleidoscope from './distort/kaleidoscope';
import mirror from './distort/mirror';
import filmDamage from './noise/film-damage';
import paperTexture from './artistic/paper-texture';
import frame from './stylize/frame';

/** In the original order (the UI lists effects in this order). */
export const ALL_EFFECTS: FilterDef[] = [
  // blur
  gaussianBlur,
  motionBlur,
  radialBlur,
  tiltShift,
  surfaceBlur,
  // sharpen
  unsharpMask,
  smartSharpen,
  highPass,
  // noise
  addNoise,
  reduceNoise,
  median,
  dustScratches,
  // artistic
  oilPaint,
  watercolor,
  pencilSketch,
  cartoon,
  glowingEdges,
  // stylize
  emboss,
  findEdges,
  solarize,
  posterize,
  threshold,
  wind,
  diffuse,
  // pixelate
  mosaic,
  crystallize,
  pointillize,
  colorHalftone,
  fragment,
  // distort
  twirl,
  pinch,
  spherize,
  wave,
  ripple,
  polar,
  lensDistortion,
  chromaticAberration,
  glitch,
  glassBlocks,
  // color
  levels,
  photoFilter,
  blackWhite,
  gradientMap,
  sepia,
  crossProcess,
  hdrToning,
  vibranceBoost,
  // light
  bloom,
  lensFlare,
  sunRays,
  lightLeak,
  spotlight,
  fog,
  // color
  channelMixer,
  selectiveColor,
  colorBalance,
  autoWhiteBalance,
  equalize,
  replaceColor,
  matchColor,
  // retouch
  skinSmoothing,
  defringe,
  perspective,
  // sharpen
  deblur,
  // blur
  lensBlur,
  // pixelate
  dither,
  // stylize
  pixelSort,
  vhs,
  // distort
  kaleidoscope,
  mirror,
  // noise
  filmDamage,
  // artistic
  paperTexture,
  // stylize
  frame,
];
