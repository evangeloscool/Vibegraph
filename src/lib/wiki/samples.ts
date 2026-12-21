/**
 * The bundled sample photos, and which one shows each effect best: a face for retouching and
 * cut-outs, city lights for glows and glitches, a straight house front for bends, and so on.
 * Image provenance: see src/assets/samples/CREDITS.md.
 */
export type SampleId = 'portrait' | 'landscape' | 'city' | 'still' | 'building';

export interface Sample {
  url: string;
  /** Cut-out of the subject. Without one the whole photo counts as the subject. */
  maskUrl?: string;
  /** Where a close-up looks, 0–1 of the photo. */
  closeUp: { x: number; y: number; w: number };
}

export const SAMPLES: Record<SampleId, Sample> = {
  portrait: {
    url: new URL('../../assets/samples/portrait.jpg', import.meta.url).href,
    maskUrl: new URL('../../assets/samples/portrait-mask.png', import.meta.url).href,
    closeUp: { x: 0.25, y: 0.3, w: 0.46 },
  },
  landscape: {
    url: new URL('../../assets/samples/landscape.jpg', import.meta.url).href,
    closeUp: { x: 0.5, y: 0.28, w: 0.4 },
  },
  city: { url: new URL('../../assets/samples/city.jpg', import.meta.url).href, closeUp: { x: 0.36, y: 0.42, w: 0.42 } },
  still: { url: new URL('../../assets/samples/still.jpg', import.meta.url).href, closeUp: { x: 0.55, y: 0.0, w: 0.4 } },
  building: {
    url: new URL('../../assets/samples/building.jpg', import.meta.url).href,
    closeUp: { x: 0.15, y: 0.6, w: 0.4 },
  },
};

const BY_ENTRY: Record<SampleId, string> = {
  portrait: `slider:denoise slider:blur
    tool:gaussianBlur tool:lensBlur tool:surfaceBlur tool:cartoon tool:pencilSketch tool:autoWhiteBalance tool:gradientMap
    tool:colorHalftone tool:posterize tool:threshold tool:lightLeak tool:spotlight tool:skinSmoothing tool:reduceNoise
    feature:select feature:objectadjust feature:shadow feature:glow feature:outline feature:bokeh feature:cutout look:portra look:bw
    feature:magicgrab feature:aibackground feature:backdrop feature:aienhance`,
  landscape: `slider:exposure slider:highlights slider:shadows slider:whites slider:blacks slider:warmth slider:dehaze
    slider:vignette slider:fade slider:grayscale
    tool:tiltShift tool:watercolor tool:paperTexture tool:hdrToning tool:photoFilter tool:sepia tool:blackWhite tool:equalize
    tool:ripple tool:mirror tool:polar tool:fog tool:lensFlare tool:sunRays tool:frame tool:solarize tool:dustScratches
    feature:autotone feature:crop feature:title feature:maskbrush feature:spotheal feature:remove look:natural feature:blend feature:genfill feature:wheels`,
  city: `look:cine slider:grain slider:tint
    tool:motionBlur tool:radialBlur tool:glowingEdges tool:crossProcess tool:channelMixer tool:chromaticAberration tool:glitch
    tool:glassBlocks tool:bloom tool:filmDamage tool:addNoise tool:vhs tool:pixelSort tool:wind tool:diffuse feature:aiedit`,
  still: `look:vivid slider:contrast slider:hue slider:vibrance slider:saturation slider:sharpen slider:clarity slider:invert
    tool:oilPaint tool:colorBalance tool:levels tool:matchColor tool:vibranceBoost tool:kaleidoscope tool:pinch tool:spherize
    tool:twirl tool:median tool:crystallize tool:dither tool:fragment tool:mosaic tool:pointillize
    tool:deblur tool:highPass tool:smartSharpen tool:unsharpMask feature:hsl feature:curves feature:eyedropper`,
  building: `look:studio tool:replaceColor tool:selectiveColor tool:lensDistortion tool:wave tool:defringe tool:perspective
    tool:emboss tool:findEdges`,
};

const byEntry = new Map<string, SampleId>(
  (Object.entries(BY_ENTRY) as [SampleId, string][]).flatMap(([sample, ids]) =>
    ids.split(/\s+/).map((id) => [id, sample] as const),
  ),
);

/** Anything else takes turns, so a row of cards isn't the same picture again and again. */
const TURNS: SampleId[] = ['landscape', 'portrait', 'city', 'still', 'building'];

export function sampleFor(entryId: string): SampleId {
  const fixed = byEntry.get(entryId);
  if (fixed) return fixed;
  let n = 0;
  for (const ch of entryId) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return TURNS[n % TURNS.length];
}

const FULL: Record<SampleId, string> = {
  portrait: new URL('../../assets/samples/full/portrait.jpg', import.meta.url).href,
  landscape: new URL('../../assets/samples/full/landscape.jpg', import.meta.url).href,
  city: new URL('../../assets/samples/full/city.jpg', import.meta.url).href,
  still: new URL('../../assets/samples/full/still.jpg', import.meta.url).href,
  building: new URL('../../assets/samples/full/building.jpg', import.meta.url).href,
};

/** Opens a sample as a photo to edit, for anyone without one at hand. */
export async function openSample(id: SampleId): Promise<void> {
  const blob = await (await fetch(FULL[id])).blob();
  const { addPhotos } = await import('../batch/filmstrip.svelte');
  await addPhotos([new File([blob], `${id}.jpg`, { type: 'image/jpeg' })]);
}
