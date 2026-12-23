/** Text, and text or graphics that follow a surface in the photo. */
import { photoToScreen, traceSurface } from '../traceSurface';
import { defaultLayerTransform, studio, type BlendMode } from '../../studio.svelte';
import { aiCursor } from '../aiCursor.svelte';
import { nanoBananaRaw } from '../imageModels';
import { locateSurfaceQuadWithVision } from '../visionLocate';
import { renderSurfaceTextLayer, type SurfaceQuad } from '../../text/surfaceText';
import { TEXT_STYLES } from '../../text/textLayers';
import type { ToolGroup } from './types';
import { VALID_BLEND_MODES } from './shared';

/** Average brightness (0-255) of the photo inside a quad. */
async function sampleQuadSurfaceLuminance(sourceUrl: string, quad: SurfaceQuad): Promise<number> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = sourceUrl;
    await img.decode();
    const w = 256;
    const h = Math.max(64, Math.round((img.naturalHeight / Math.max(1, img.naturalWidth)) * w));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;

    const xs = [quad.tl[0], quad.tr[0], quad.br[0], quad.bl[0]];
    const ys = [quad.tl[1], quad.tr[1], quad.br[1], quad.bl[1]];
    const x0 = Math.max(0, Math.floor(Math.min(...xs) * w));
    const x1 = Math.min(w - 1, Math.ceil(Math.max(...xs) * w));
    const y0 = Math.max(0, Math.floor(Math.min(...ys) * h));
    const y1 = Math.min(h - 1, Math.ceil(Math.max(...ys) * h));

    let sum = 0;
    let count = 0;
    for (let y = y0; y <= y1; y += 2) {
      for (let x = x0; x <= x1; x += 2) {
        const o = (y * w + x) * 4;
        sum += 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
        count++;
      }
    }
    return count > 0 ? sum / count : 128;
  } catch {
    return 128;
  }
}

export const textTools: ToolGroup = {
  add_text_layer: {
    about: `Add a clean 2D editable Text Layer (headline, title, caption, quote) floating over the image.`,
    args: `{ text: string, x?: 0.05..0.95, y?: 0.05..0.95, color?: "#rrggbb", style?: "title"|"caption"|"editorial" }`,
    async run(args, ctx) {
      const { signal } = ctx;
      const text = String(args.text ?? '').trim();
      if (!text) return { ok: false, summary: 'Missing text content' };
      const x = Number.isFinite(Number(args.x)) ? Math.max(0.05, Math.min(0.95, Number(args.x))) : 0.5;
      const y = Number.isFinite(Number(args.y)) ? Math.max(0.05, Math.min(0.95, Number(args.y))) : 0.16;
      const styleId = String(args.style ?? 'title');
      const style = TEXT_STYLES.find((s) => s.id === styleId) ?? TEXT_STYLES[0];
      const patch: Record<string, unknown> = { ...structuredClone(style?.patch ?? {}), text };
      if (typeof args.color === 'string' && /^#[0-9a-f]{6}$/i.test(args.color)) patch.color = args.color;

      await aiCursor.clickElement('[data-ai-tool="text"]', 'Picking Type tool…', 230, signal, true);
      if (signal.aborted) return { ok: false, summary: 'Aborted' };

      const sp = photoToScreen(x, y);
      if (sp) {
        await aiCursor.moveTo(sp[0], sp[1], 240, signal);
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
        await aiCursor.pulseClick(signal);
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
      }
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      studio.addTextLayer(x, y, patch, false);
      return { ok: true, summary: `Added editable 2D text layer "${text}"`, focusHint: 'layer' };
    },
  },

  place_surface_text: {
    about: `Project 3D perspective-warped text painted/printed onto a real surface in the photo (van side, wall, shirt, bottle, sign) with Sobel surface displacement & Blend-If shading.`,
    args: `{ text: string, surface: string, color?: "#rrggbb", curve?: -0.35..0.35, blendMode?: "source-over"|"multiply"|"screen"|"overlay"|"soft-light" }`,
    async run(args, ctx) {
      const { signal } = ctx;
      if (!studio.uploadedImageUrl) return { ok: false, summary: 'No photo open' };
      const text = String(args.text ?? '').trim();
      const surface = String(args.surface ?? 'surface').trim();
      if (!text) return { ok: false, summary: 'Missing text to project' };

      studio.isSegmenting = true;
      aiCursor.clearTrail();
      try {
        await aiCursor.clickElement('[data-ai-tool="text"]', 'Picking Type tool…', 230, signal, true);
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        aiCursor.setThought(`Mapping ${surface} 3D perspective…`);
        const quad = await locateSurfaceQuadWithVision(surface);
        if (!quad) return { ok: false, summary: `Could not locate 3D plane on "${surface}"` };
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        await traceSurface(quad, signal);
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        const luma = await sampleQuadSurfaceLuminance(studio.uploadedImageUrl, quad);
        const autoColor = luma < 115 ? '#f5f5f5' : '#18181b';
        const color = typeof args.color === 'string' && /^#[0-9a-f]{6}$/i.test(args.color) ? args.color : autoColor;
        const curve = Number.isFinite(Number(args.curve)) ? Math.max(-0.35, Math.min(0.35, Number(args.curve))) : 0;

        const rendered = await renderSurfaceTextLayer({
          text,
          quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
          color,
          displaceStrength: quad.displaceStrength,
          shadingTransfer: luma < 115 ? 0.22 : 0.45,
          curve,
          sourceImageUrl: studio.uploadedImageUrl,
        });
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
        if (!rendered) return { ok: false, summary: 'Failed to project surface text' };

        const defaultBlend: BlendMode = luma < 115 ? 'source-over' : 'multiply';
        const blendMode: BlendMode =
          typeof args.blendMode === 'string' && VALID_BLEND_MODES.has(args.blendMode as BlendMode)
            ? (args.blendMode as BlendMode)
            : defaultBlend;

        const layer = studio.addLayer(
          {
            name: `"${text.slice(0, 18)}" on ${surface}`,
            kind: 'cutout',
            imageUrl: rendered.imageUrl,
            maskDataUrl: null,
            maskEnabled: false,
            bounds: rendered.bounds,
            transform: defaultLayerTransform(),
            visible: true,
            opacity: luma < 115 ? 92 : 88,
            blendMode,
            surfaceText: {
              text,
              quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
              color,
              displaceStrength: quad.displaceStrength,
              curve,
            },
          },
          `Surface Text: "${text}"`,
        );
        studio.activeTool = 'move';
        return {
          ok: true,
          summary: `Projected "${text}" onto ${surface} (surface luma=${Math.round(luma)}, blend=${blendMode}, layerId=${layer.id}). Inspect canvas to verify contrast & placement!`,
          focusHint: 'layer',
          layerId: layer.id,
        };
      } finally {
        studio.isSegmenting = false;
        aiCursor.clearTrail();
      }
    },
  },

  place_surface_graphic: {
    about: `Generate a clean standalone flat graphic/banner/poster/sticker/decal/logo and project it onto a 3D surface in the photo as a movable perspective layer.`,
    args: `{ graphicPrompt: string, surface: string, name?: string, blendMode?: "auto"|"source-over"|"multiply"|"screen"|"overlay"|"soft-light" }`,
    async run(args, ctx) {
      const { signal } = ctx;
      if (!studio.uploadedImageUrl) return { ok: false, summary: 'No photo open' };
      const graphicPrompt = String(args.graphicPrompt ?? args.prompt ?? '').trim();
      const surface = String(args.surface ?? 'surface').trim();
      if (!graphicPrompt) return { ok: false, summary: 'Missing graphicPrompt' };

      studio.isSegmenting = true;
      aiCursor.clearTrail();
      try {
        aiCursor.setThought(`Designing standalone graphic…`);
        const cleanBase = studio.getCanvasDataUrl?.('image/jpeg', 0.75, 0.4) ?? '';
        const genPrompt = `Generate ONLY a clean, flat, front-facing, full-bleed, vivid graphic artwork/banner/poster for: "${graphicPrompt}". No vehicle, no wall, no background photo, no perspective tilt — just the flat graphic design filling the entire rectangular frame cleanly with crisp contrast and vibrant colors.`;
        const graphicUrl = await nanoBananaRaw(genPrompt, cleanBase, null);
        if (!graphicUrl) return { ok: false, summary: 'Failed to generate standalone graphic' };
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        await aiCursor.clickElement('[data-ai-tool="pen"]', `Mapping ${surface} 3D plane…`, 230, signal, true);
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        aiCursor.setThought(`Mapping ${surface} 3D perspective…`);
        const quad = await locateSurfaceQuadWithVision(surface);
        if (!quad) return { ok: false, summary: `Could not locate 3D plane on "${surface}"` };
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        await traceSurface(quad, signal);
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        const luma = await sampleQuadSurfaceLuminance(studio.uploadedImageUrl, quad);
        // Multiply turns everything black on dark paint: use Normal there, with some of the surface's shading
        const autoBlend: BlendMode = luma < 120 ? 'source-over' : 'multiply';
        const requestedBlend = String(args.blendMode ?? 'auto');
        const blendMode: BlendMode =
          requestedBlend !== 'auto' && VALID_BLEND_MODES.has(requestedBlend as BlendMode)
            ? (requestedBlend as BlendMode)
            : autoBlend;

        const rendered = await renderSurfaceTextLayer({
          text: String(args.name || 'Graphic'),
          graphicImageUrl: graphicUrl,
          quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
          color: '#ffffff',
          displaceStrength: quad.displaceStrength,
          shadingTransfer: luma < 120 ? 0.18 : 0.4,
          sourceImageUrl: studio.uploadedImageUrl,
        });
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
        if (!rendered) return { ok: false, summary: 'Failed to project graphic onto surface' };

        const layerName = String(args.name || `Graphic on ${surface}`).slice(0, 32);
        const layer = studio.addLayer(
          {
            name: layerName,
            kind: 'cutout',
            imageUrl: rendered.imageUrl,
            maskDataUrl: null,
            maskEnabled: false,
            bounds: rendered.bounds,
            transform: defaultLayerTransform(),
            visible: true,
            opacity: luma < 120 ? 94 : 92,
            blendMode,
            surfaceText: {
              text: layerName,
              graphicImageUrl: graphicUrl,
              quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
              color: '#ffffff',
              displaceStrength: quad.displaceStrength,
            },
          },
          `Place ${layerName}`,
        );
        studio.activeTool = 'move';
        return {
          ok: true,
          summary: `Placed movable perspective layer "${layerName}" (layerId=${layer.id}, surface luma=${Math.round(luma)}, blend=${blendMode}). Inspect live canvas to verify visibility, contrast, and alignment!`,
          focusHint: 'layer',
          layerId: layer.id,
        };
      } finally {
        studio.isSegmenting = false;
        aiCursor.clearTrail();
      }
    },
  },
};
