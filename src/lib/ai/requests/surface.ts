/** Requests to put text or a graphic on a surface in the photo. */
import { traceSurface } from '../traceSurface';
import { defaultLayerTransform, studio } from '../../studio.svelte';
import { nanoBananaRaw } from '../imageModels';
import { aiCursor } from '../aiCursor.svelte';
import { locateSurfaceQuadWithVision } from '../visionLocate';
import { maskDims, type ContentMask } from '../../selection/classicSelect';
import { askUserStepViaOpenUI } from '../stepPlanner.svelte';
import { renderSurfaceTextLayer } from '../../text/surfaceText';
import { paintCandidateIntoMask, contentMaskToLayerMask } from './maskPixels';
import { streamSmartFollowUpUI } from './followUp';

/** Text on a surface (wall, road, shirt, car door): finds its four corners and warps the text onto it. */
export async function trySurfacePerspectiveText(rawInput: string): Promise<boolean> {
  if (!studio.hasImage || !studio.uploadedImageUrl) return false;
  if (!studio.hasGeminiConfigured && !studio.hasLlmConfigured) return false;

  const q = rawInput.trim();
  const visibleTexts = studio.textLayers.filter((t) => t.visible && t.text.trim());
  const quoted = q.match(/["'“”]([^"'“”]{1,40})["'“”]/);

  // Either existing text goes onto a surface, or quoted text does
  const surfMatch = q.match(
    /\b(?:in|on|onto|into)\s+(?:the\s+|his\s+|her\s+|their\s+|this\s+|that\s+)?([a-z][a-z\s]{1,22}?)(?=\s*(?:like\b|as\b|so\b|with\b|,|\.|$))/i,
  );
  if (!surfMatch?.[1]) return false;
  const surface = surfMatch[1].trim();
  if (/^(image|photo|picture|background|canvas|layer|new layer|extra layer)$/i.test(surface)) return false;

  const wantsSurfaceText =
    (visibleTexts.length > 0 &&
      /\b(natural|engrave|engraved|emboss|print|printed|logo|blend|integrate|stitch|embroider|perspective|warp|put it|place it|feel|text)\b/i.test(
        q,
      )) ||
    (Boolean(quoted?.[1]) && /\b(put|write|add|print|engrave|place|paint|stamp|perspective)\b/i.test(q));
  if (!wantsSurfaceText) return false;

  const activeText = visibleTexts[visibleTexts.length - 1] ?? null;
  const textContent = quoted?.[1]?.trim() || activeText?.text.trim() || '';
  if (!textContent) return false;

  const choice = await askUserStepViaOpenUI({
    consoleTitle: `SURFACE TEXT · ${surface.toUpperCase()}`,
    stepTitle: `Place "${textContent}" on ${surface}`,
    stepIndex: 1,
    totalSteps: 1,
    description: `Choose how to blend text onto ${surface}`,
    options: [
      {
        id: 'surface-perspective',
        label: 'Perspective + Warp',
        detail: 'Non-destructive ($0) — 3D quad warp, fabric/surface displacement, blend mode & surface mask',
        recommended: true,
      },
      {
        id: 'nano-banana',
        label: 'Nano Banana AI Gen',
        detail: 'Uses Gemini image generation to bake the text onto the surface',
      },
    ],
  });

  if (!choice) {
    studio.showToast('Cancelled', 'info', 1400);
    return true;
  }
  if (choice === 'nano-banana') {
    return false; // The image model does it
  }

  studio.isSegmenting = true;
  aiCursor.clearTrail();
  studio.showToast(`Mapping ${surface} perspective…`, 'info', 4000);
  try {
    const quad = await locateSurfaceQuadWithVision(surface);
    if (!quad) {
      studio.showToast(`Couldn't estimate perspective plane on ${surface}`, 'error', 2600);
      return true;
    }

    aiCursor.label = `Mapping ${surface} perspective…`;
    await traceSurface(quad);

    // A mask of the surface hides text behind things in front of it
    let surfaceMaskUrl: string | null = null;
    if (studio.segmentPrompt) {
      const cx = (quad.tl[0] + quad.tr[0] + quad.br[0] + quad.bl[0]) / 4;
      const cy = (quad.tl[1] + quad.tr[1] + quad.br[1] + quad.bl[1]) / 4;
      const cands = await studio.segmentPrompt({ points: [{ x: cx, y: cy, label: 1 }] });
      const best = cands?.filter((c) => c.pixelCount > 0 && c.nw * c.nh < 0.85).sort((a, b) => b.iou - a.iou)[0];
      if (best) {
        const { w, h } = maskDims();
        const m: ContentMask = { w, h, a: new Uint8Array(w * h) };
        paintCandidateIntoMask(best, m);
        // Unless it covers most of the area, it would clip the text
        const qMinX = Math.max(0, Math.floor(Math.min(quad.tl[0], quad.tr[0], quad.br[0], quad.bl[0]) * w));
        const qMaxX = Math.min(w - 1, Math.ceil(Math.max(quad.tl[0], quad.tr[0], quad.br[0], quad.bl[0]) * w));
        const qMinY = Math.max(0, Math.floor(Math.min(quad.tl[1], quad.tr[1], quad.br[1], quad.bl[1]) * h));
        const qMaxY = Math.min(h - 1, Math.ceil(Math.max(quad.tl[1], quad.tr[1], quad.br[1], quad.bl[1]) * h));
        let hits = 0;
        let total = 0;
        for (let y = qMinY; y <= qMaxY; y += 2) {
          const row = y * w;
          for (let x = qMinX; x <= qMaxX; x += 2) {
            total++;
            if (m.a[row + x] >= 128) hits++;
          }
        }
        if (total > 0 && hits / total >= 0.55) {
          const lm = contentMaskToLayerMask(m);
          if (lm) surfaceMaskUrl = lm.maskDataUrl;
        }
      }
    }

    const rendered = await renderSurfaceTextLayer({
      text: textContent,
      quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
      color: quad.inkColor,
      font: activeText?.font,
      weight: activeText?.weight ?? 800,
      caps: activeText?.caps ?? false,
      displaceStrength: quad.displaceStrength,
      shadingTransfer: 0.38,
      sourceImageUrl: studio.uploadedImageUrl,
    });

    if (!rendered) {
      studio.showToast('Failed to render perspective text layer', 'error', 2400);
      return true;
    }

    // The flat original would show twice
    if (activeText) {
      studio.updateTextLayer(activeText.id, { visible: false });
      studio.activeTextId = null;
    }

    studio.addLayer(
      {
        name: `"${textContent}" on ${surface}`,
        kind: 'cutout',
        imageUrl: rendered.imageUrl,
        maskDataUrl: surfaceMaskUrl,
        maskEnabled: Boolean(surfaceMaskUrl),
        bounds: rendered.bounds,
        transform: defaultLayerTransform(),
        visible: true,
        opacity: 88,
        blendMode: quad.blendMode,
        surfaceText: {
          text: textContent,
          quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
          color: quad.inkColor,
          font: activeText?.font,
          weight: activeText?.weight ?? 800,
          caps: activeText?.caps ?? false,
          displaceStrength: quad.displaceStrength,
        },
      },
      `Perspective text on ${surface}`,
    );

    studio.activeTool = 'move';
    studio.showToast(`Placed "${textContent}" onto ${surface} (${quad.blendMode} · non-destructive)`, 'success', 3000);
    await streamSmartFollowUpUI({
      editSummary: `Placed "${textContent}" onto ${surface} with ${quad.blendMode} perspective warp`,
      category: 'general',
      selectedObj: studio.selectedObject,
      usedLiveAi: false,
    });
    return true;
  } finally {
    studio.isSegmenting = false;
    aiCursor.clearTrail();
    aiCursor.visible = false;
    aiCursor.label = '';
  }
}

/**
 * "Put a coffee shop poster on the side of the van": either makes a flat graphic and projects it onto
 * the surface as a layer, or lets the image model paint it in. The user picks.
 */
export async function trySurfaceGraphicPlacement(rawInput: string): Promise<boolean> {
  if (!studio.hasImage || !studio.uploadedImageUrl) return false;
  if (!studio.hasImageModelConfigured || studio.settings.imageEngine === 'ideogram') return false;

  const q = rawInput.trim();
  const wantsGraphic =
    /\b(put|place|add|stick|paste|apply)\b.*\b(poster|ad|advertisement|decal|sticker|sign|logo|banner|graphic|artwork|flyer|mural)\b/i.test(
      q,
    );
  if (!wantsGraphic) return false;

  const surfMatch = q.match(
    /\b(?:on|onto|in|into)\s+(?:the\s+(?:side\s+of\s+)?|his\s+|her\s+|their\s+|this\s+|that\s+)?([a-z][a-z\s]{1,22}?)(?=\s*(?:like\b|as\b|so\b|with\b|,|\.|$))/i,
  );
  const surface = surfMatch?.[1]?.trim() || 'surface';
  if (/^(image|photo|picture|canvas)$/i.test(surface)) return false;

  const choice = await askUserStepViaOpenUI({
    consoleTitle: `SURFACE GRAPHIC · ${surface.toUpperCase()}`,
    stepTitle: `Place graphic on ${surface}`,
    stepIndex: 1,
    totalSteps: 1,
    description: 'Choose how to place the graphic',
    options: [
      {
        id: 'standalone-perspective',
        label: 'Standalone Graphic + Perspective',
        detail: 'Generates a clean poster asset & projects it onto the surface with 4-corner perspective handles',
        recommended: true,
      },
      {
        id: 'nano-inplace',
        label: 'Nano Banana In-Place',
        detail: 'Generates directly onto the photo & auto-extracts as a movable cutout',
      },
    ],
  });

  if (!choice) {
    studio.showToast('Cancelled', 'info', 1400);
    return true;
  }
  if (choice === 'nano-inplace') return false;

  studio.isSegmenting = true;
  aiCursor.clearTrail();
  aiCursor.visible = true;
  aiCursor.label = 'Generating standalone graphic…';
  studio.showToast('Generating standalone poster graphic…', 'info', 12000);
  try {
    const cleanBase = studio.getCanvasDataUrl?.('image/jpeg', 0.75, 0.4) ?? '';
    const genPrompt = `Generate ONLY a clean, flat, front-facing, full-bleed graphic design for: "${q}". No van, no wall, no background scene, no perspective tilt — just the flat poster/decal artwork filling the entire rectangular frame cleanly.`;
    const graphicUrl = await nanoBananaRaw(genPrompt, cleanBase, null);
    if (!graphicUrl) {
      studio.showToast('Could not generate standalone graphic', 'error', 2600);
      return true;
    }

    aiCursor.label = `Mapping ${surface} perspective…`;
    const quad = await locateSurfaceQuadWithVision(surface);
    if (!quad) {
      studio.showToast(`Couldn't estimate perspective plane on ${surface}`, 'error', 2600);
      return true;
    }

    await traceSurface(quad);

    const rendered = await renderSurfaceTextLayer({
      text: 'Poster',
      graphicImageUrl: graphicUrl,
      quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
      color: '#ffffff',
      displaceStrength: quad.displaceStrength,
      shadingTransfer: 0.42,
      sourceImageUrl: studio.uploadedImageUrl,
    });
    if (!rendered) {
      studio.showToast('Failed to project graphic onto surface', 'error', 2400);
      return true;
    }

    studio.addLayer(
      {
        name: `Poster on ${surface}`,
        kind: 'cutout',
        imageUrl: rendered.imageUrl,
        maskDataUrl: null,
        maskEnabled: false,
        bounds: rendered.bounds,
        transform: defaultLayerTransform(),
        visible: true,
        opacity: 94,
        blendMode: 'multiply',
        surfaceText: {
          text: 'Poster',
          graphicImageUrl: graphicUrl,
          quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
          color: '#ffffff',
          displaceStrength: quad.displaceStrength,
        },
      },
      `Poster on ${surface}`,
    );

    studio.activeTool = 'move';
    studio.showToast(`Placed movable poster on ${surface} — drag ✥ or 4 corners to adjust`, 'success', 3200);
    await streamSmartFollowUpUI({
      editSummary: `Placed standalone poster graphic onto ${surface} with 4-corner perspective warp`,
      category: 'general',
      selectedObj: studio.selectedObject,
      usedLiveAi: false,
    });
    return true;
  } finally {
    studio.isSegmenting = false;
    aiCursor.clearTrail();
    aiCursor.visible = false;
    aiCursor.label = '';
  }
}
