/** Requests about a named thing in the photo, masked and edited on this computer. */
import { selectPanel } from '../panelMask';
import { pickBestCandidate } from '../maskCandidates';
import type { SceneObject } from '../../selection/sceneObjects';
import { defaultLayerTransform, studio } from '../../studio.svelte';
import { aiCursor } from '../aiCursor.svelte';
import {
  locatePolygonWithVision,
  locateTargetWithVision,
  reviewCompletedEditWithVision,
  verifyMaskWithVision,
} from '../visionLocate';
import {
  commitSelection,
  magicWand,
  maskDims,
  objectMask,
  polygonMask,
  type ContentMask,
} from '../../selection/classicSelect';
import { askUserStepViaOpenUI } from '../stepPlanner.svelte';
import { executeStudioTool } from '../studioTools';
import { findNamedColor, extractTargetAndExclude } from './understand';
import {
  paintCandidateIntoMask,
  extractMaskContour,
  renderMaskCheckPreview,
  contentMaskToLayerMask,
} from './maskPixels';
import { streamSmartFollowUpUI } from './followUp';

/**
 * Finds the target with a vision model, masks it on this computer and recolours or adjusts it there.
 * Much cheaper than having an image model redraw the photo.
 */
export async function tryVisionLocalEdit(rawInput: string): Promise<boolean> {
  if (!studio.hasImage || !studio.segmentPrompt) return false;
  if (!studio.hasGeminiConfigured && !studio.hasLlmConfigured) return false;

  const q = rawInput.trim().toLowerCase();
  // Adding or removing things needs an image model
  if (/\b(add|insert|put|place|remove|erase|delete|replace|swap|instead of|wear|turn .* into)\b/i.test(q)) {
    return false;
  }

  const color = findNamedColor(q);
  const wantsLayer =
    /\b(seperat\w*|separat\w*|extra layer|new layer|own layer|separate layer|cut\s*out|layer mask|as a layer|as an extra|to a layer|onto a layer|detach)\b/i.test(
      q,
    );
  const wantsMask = wantsLayer || /\b(mask|select|isolate)\b/i.test(q);
  const wantsDarken = /\b(darken|darker|dim)\b/i.test(q);
  const wantsBrighten = /\b(brighten|brighter|lighter|lift)\b/i.test(q);
  const wantsBlur = /\b(blur|blurry|soften)\b/i.test(q);
  const wantsDesat = /\b(desaturate|black and white|b&w|monochrome)\b/i.test(q);
  const wantsVibrant = /\b(vibrant|pop|saturate|vivid)\b/i.test(q);

  if (
    !color &&
    !wantsMask &&
    !wantsLayer &&
    !wantsDarken &&
    !wantsBrighten &&
    !wantsBlur &&
    !wantsDesat &&
    !wantsVibrant
  ) {
    return false;
  }

  const { target: targetNoun, exclude: excludeHint } = extractTargetAndExclude(rawInput, color?.name);
  if (!targetNoun || /^(?:the|a|an|it|this|that)$/i.test(targetNoun.trim())) return false;

  const labelDefault = targetNoun.replace(/\b\w/g, (c) => c.toUpperCase());
  const hasActionAfterMask = Boolean(
    color || wantsLayer || wantsDarken || wantsBrighten || wantsBlur || wantsDesat || wantsVibrant,
  );
  const totalSteps = hasActionAfterMask ? 2 : 1;

  const maskMethod = await askUserStepViaOpenUI({
    consoleTitle: `STEP 1 · MASK ${targetNoun.toUpperCase()}`,
    stepTitle: `Mask ${targetNoun}`,
    stepIndex: 1,
    totalSteps,
    description: `Choose how to mask ${targetNoun}`,
    options: [
      {
        id: 'ai-auto',
        label: 'Auto',
        detail: 'Choose Pen, segmentation or hybrid from the photo',
        recommended: true,
      },
      {
        id: 'ai-polygon',
        label: 'Polygon',
        detail: 'Traces a tight polygon contour around the target',
      },
      {
        id: 'wand',
        label: 'Magic Wand',
        detail: 'Flood-selects matching color pixels from Vision click points',
      },
      {
        id: 'manual-polygon',
        label: 'Draw',
        detail: 'Switches to Polygon Lasso so you trace the mask by hand',
      },
    ],
  });

  if (!maskMethod) {
    studio.showToast('Cancelled', 'info', 1400);
    return true;
  }

  let label = labelDefault;
  let finalMask: ContentMask | null = null;

  const cr = studio.backdropId === 'original' ? studio.contentRect : { x: 0, y: 0, w: 1, h: 1 };
  const canvas = document.querySelector<HTMLElement>('[data-main-canvas]');

  const toScreen = (pt: { x: number; y: number }) => {
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    return {
      sx: r.left + (cr.x + pt.x * cr.w) * r.width,
      sy: r.top + (cr.y + pt.y * cr.h) * r.height,
    };
  };

  const glideAndClick = async (
    pt: { x: number; y: number },
    text: string,
    durationMs = 175,
    mark: 'pos' | 'neg' | 'poly' = 'pos',
  ) => {
    aiCursor.label = text;
    const pos = toScreen(pt);
    if (!pos) return;
    await aiCursor.moveTo(pos.sx, pos.sy, durationMs);
    if (mark === 'poly') aiCursor.addPolyVertex(pos.sx, pos.sy);
    else aiCursor.addClickMark(pos.sx, pos.sy, mark);
    await aiCursor.pulseClick();
  };

  let panelLocation: import('../visionLocate').VisionLocateResult | undefined;
  let lastPosPts: Array<{ x: number; y: number }> = [];
  let lastNegPts: Array<{ x: number; y: number }> = [];

  /** Mask from the points the vision model gave. */
  const maskFromPoints = async (
    showClicks: boolean,
  ): Promise<{ mask: ContentMask; label: string; count: number } | null> => {
    const located = await locateTargetWithVision(targetNoun, excludeHint);
    if (!located || located.points.length === 0) return null;
    panelLocation = located;
    lastPosPts = [...located.points];
    lastNegPts = [...located.negativePoints];

    const lbl = located.label || labelDefault;
    if (located.panel) {
      if (showClicks) {
        for (const pt of located.points) await glideAndClick(pt, 'Locating ' + lbl, 150, 'pos');
        for (const pt of located.negativePoints) await glideAndClick(pt, 'Excluding nearby surfaces', 110, 'neg');
      }
      const mask = await selectPanel(located);
      return mask ? { mask, label: lbl, count: located.points.length } : null;
    }
    studio.maskMethod = 'General object selection';
    studio.maskPreviews = [];
    const scale = Math.min(1, 1024 / Math.max(1, studio.imageDimensions.width, studio.imageDimensions.height));
    const mw = Math.max(32, Math.round(studio.imageDimensions.width * scale));
    const mh = Math.max(32, Math.round(studio.imageDimensions.height * scale));
    const combined: ContentMask = { w: mw, h: mh, a: new Uint8Array(mw * mh) };
    let anyMask = false;
    const negSamPts = located.negativePoints.map((p) => ({ x: p.x, y: p.y, label: 0 as const }));

    if (located.grouped && located.points.length > 1) {
      if (showClicks) {
        const shownPos = Math.min(located.points.length, 5);
        for (let i = 0; i < shownPos; i++) {
          await glideAndClick(located.points[i], `Masking ${lbl} (${i + 1}/${shownPos})…`, 175, 'pos');
        }
        const shownNeg = Math.min(located.negativePoints.length, 2);
        for (let i = 0; i < shownNeg; i++) {
          await glideAndClick(
            located.negativePoints[i],
            `Excluding ${excludeHint || 'surrounding area'} (${i + 1}/${shownNeg})…`,
            175,
            'neg',
          );
        }
      }
      const multiCands = await studio.segmentPrompt!({
        points: [...located.points.map((p) => ({ x: p.x, y: p.y, label: 1 as const })), ...negSamPts],
      });
      const bestMulti = pickBestCandidate(multiCands, located.points, located.negativePoints, 0.92);
      if (bestMulti) {
        paintCandidateIntoMask(bestMulti, combined);
        anyMask = true;
      }
      for (const pt of located.points) {
        const ix = Math.max(0, Math.min(mw - 1, Math.floor(pt.x * mw)));
        const iy = Math.max(0, Math.min(mh - 1, Math.floor(pt.y * mh)));
        if (combined.a[iy * mw + ix] >= 128) continue;
        const cands = await studio.segmentPrompt!({
          points: [{ x: pt.x, y: pt.y, label: 1 }, ...negSamPts],
        });
        const best = pickBestCandidate(cands, [pt], located.negativePoints, 0.65);
        if (best) {
          paintCandidateIntoMask(best, combined);
          anyMask = true;
        }
      }
    } else {
      for (let i = 0; i < located.points.length; i++) {
        const pt = located.points[i];
        if (showClicks) {
          await glideAndClick(
            pt,
            `Masking ${lbl}${located.points.length > 1 ? ` (${i + 1}/${located.points.length})` : ''}…`,
            175,
            'pos',
          );
        }
        const cands = await studio.segmentPrompt!({
          points: [{ x: pt.x, y: pt.y, label: 1 }, ...negSamPts],
        });
        const best = pickBestCandidate(cands, [pt], located.negativePoints, 0.55);
        if (best) {
          paintCandidateIntoMask(best, combined);
          anyMask = true;
        }
      }
    }

    if (!anyMask) return null;

    if (!located.grouped) {
      const dilated = new Uint8Array(combined.a);
      for (let y = 1; y < mh - 1; y++) {
        const row = y * mw;
        for (let x = 1; x < mw - 1; x++) {
          const p = row + x;
          if (combined.a[p]) continue;
          if (combined.a[p - 1] || combined.a[p + 1] || combined.a[p - mw] || combined.a[p + mw]) {
            dilated[p] = 255;
          }
        }
      }
      combined.a = dilated;
    }

    return { mask: combined, label: lbl, count: located.points.length };
  };

  if (maskMethod === 'ai-auto') {
    const source = studio.uploadedImageUrl,
      stop = aiCursor.stopSeq;
    const signal = {
      get aborted() {
        return stop !== aiCursor.stopSeq || studio.uploadedImageUrl !== source;
      },
    };
    const selection = await executeStudioTool(
      'mask_object',
      { target: targetNoun, exclude: excludeHint },
      { signal, thought: 'Selecting ' + targetNoun },
    );
    if (signal.aborted) return true;
    const obj = studio.selectedObject;
    if (!selection.ok || !obj) {
      studio.showToast(selection.summary, 'info', 3000);
      return true;
    }
    const dims = maskDims();
    finalMask = objectMask(obj, dims.w, dims.h, true);
    label = obj.shortLabel;
    if (!finalMask) return true;
  } else if (maskMethod === 'manual-polygon') {
    studio.activeTool = 'select';
    studio.selectShape = 'polygon';
    studio.showObjectOverlay = true;
    studio.showToast(`Trace ${targetNoun} with Polygon Lasso, then click Done`, 'info', 4500);

    const ready = await askUserStepViaOpenUI({
      consoleTitle: `STEP 1 · DRAW POLYGON`,
      stepTitle: `Trace ${targetNoun} on canvas`,
      stepIndex: 1,
      totalSteps,
      description: 'Close your polygon, then click Done',
      options: [
        {
          id: 'continue',
          label: 'Done — Continue',
          detail: 'Uses the polygon selection you just drew',
          recommended: true,
        },
      ],
    });
    if (!ready || !studio.selectedObject) {
      if (ready && !studio.selectedObject) {
        studio.showToast('No selection drawn yet — draw a polygon first', 'info', 2600);
      }
      return true;
    }
    label = studio.selectedObject.label || labelDefault;
    const { w, h } = maskDims();
    finalMask = objectMask(studio.selectedObject, w, h);
  } else {
    studio.isSegmenting = true;
    aiCursor.clearTrail();
    studio.showToast(`Masking ${targetNoun}…`, 'info', 4000);
    try {
      if (maskMethod === 'ai-polygon') {
        // Trace the outline with the cursor, so it is clear what was selected
        aiCursor.label = `Finding ${targetNoun} contour…`;
        const sam = await maskFromPoints(false);
        let contour: Array<[number, number]> = [];
        if (sam) {
          label = sam.label;
          contour = extractMaskContour(sam.mask, 2.4);
        } else {
          const fallbackPoly = await locatePolygonWithVision(targetNoun, excludeHint);
          if (fallbackPoly) {
            label = fallbackPoly.label || labelDefault;
            contour = fallbackPoly.polygon;
          }
        }
        if (contour.length < 3) {
          studio.showToast(`Couldn't trace polygon for ${targetNoun}`, 'error', 2600);
          return true;
        }
        // 24 points are enough to read as the shape
        const maxSteps = 24;
        const stride = Math.max(1, Math.floor(contour.length / maxSteps));
        for (let i = 0; i < contour.length; i += stride) {
          const [px, py] = contour[i];
          await glideAndClick({ x: px, y: py }, `Tracing ${label} polygon…`, 85, 'poly');
        }
        await glideAndClick({ x: contour[0][0], y: contour[0][1] }, `Closing ${label} polygon…`, 95, 'poly');
        if (sam) {
          // The mask itself keeps its holes and separate parts
          finalMask = sam.mask;
        } else {
          const { w, h } = maskDims();
          finalMask = polygonMask(contour, w, h);
        }
      } else if (maskMethod === 'wand') {
        const located = await locateTargetWithVision(targetNoun, excludeHint);
        if (!located || located.points.length === 0) {
          studio.showToast(`Couldn't locate ${targetNoun}`, 'error', 2600);
          return true;
        }
        label = located.label || labelDefault;
        const { w, h } = maskDims();
        const combined: ContentMask = { w, h, a: new Uint8Array(w * h) };
        const pts = located.points.slice(0, 6);
        for (let i = 0; i < pts.length; i++) {
          await glideAndClick(pts[i], `Magic Wand ${label} (${i + 1}/${pts.length})…`, 160, 'pos');
          const m = await magicWand(pts[i].x, pts[i].y, 34, true);
          for (let k = 0; k < combined.a.length; k++) {
            if (m.a[k] > combined.a[k]) combined.a[k] = m.a[k];
          }
        }
        finalMask = combined;
      } else {
        const sam = await maskFromPoints(true);
        if (!sam) {
          studio.showToast(`Couldn't locate ${targetNoun}`, 'error', 2600);
          return true;
        }
        label = sam.label;
        finalMask = sam.mask;
      }

      if (!finalMask) return false;

      studio.activeTool = 'select';
      studio.showObjectOverlay = true;
      const ok = commitSelection(finalMask, 'new', label);
      if (!ok) return false;

      // Let the vision model check the mask and correct clipped or spilled parts
      aiCursor.clearTrail();
      aiCursor.label = `Checking ${label} mask…`;
      const previewUrl = panelLocation?.panel ? null : await renderMaskCheckPreview(finalMask);
      if (previewUrl) {
        const qa = await verifyMaskWithVision(previewUrl, targetNoun, excludeHint);
        if (qa && !qa.ok && (qa.addPoints.length > 0 || qa.removePoints.length > 0)) {
          const fixMsg = qa.issue || 'refining missed edges';
          studio.showToast(`Auto-fixing mask: ${fixMsg}…`, 'info', 3000);
          for (let i = 0; i < qa.addPoints.length; i++) {
            await glideAndClick(
              qa.addPoints[i],
              `Fixing: adding missed part (${i + 1}/${qa.addPoints.length})…`,
              150,
              'pos',
            );
          }
          for (let i = 0; i < qa.removePoints.length; i++) {
            await glideAndClick(
              qa.removePoints[i],
              `Fixing: excluding bleed (${i + 1}/${qa.removePoints.length})…`,
              150,
              'neg',
            );
          }

          const allPos = [...lastPosPts, ...qa.addPoints];
          const allNeg = [...lastNegPts, ...qa.removePoints];
          const allSamPts = [
            ...allPos.map((p) => ({ x: p.x, y: p.y, label: 1 as const })),
            ...allNeg.map((p) => ({ x: p.x, y: p.y, label: 0 as const })),
          ];
          const fixedCands = await studio.segmentPrompt!({ points: allSamPts });
          const fixedBest = pickBestCandidate(fixedCands, allPos, allNeg, 0.92);
          if (fixedBest) {
            const fixedMask: ContentMask = {
              w: finalMask.w,
              h: finalMask.h,
              a: new Uint8Array(finalMask.w * finalMask.h),
            };
            paintCandidateIntoMask(fixedBest, fixedMask);
            // Parts still missed are added one by one
            for (const pt of qa.addPoints) {
              const ix = Math.max(0, Math.min(fixedMask.w - 1, Math.floor(pt.x * fixedMask.w)));
              const iy = Math.max(0, Math.min(fixedMask.h - 1, Math.floor(pt.y * fixedMask.h)));
              if (fixedMask.a[iy * fixedMask.w + ix] >= 128) continue;
              const cands = await studio.segmentPrompt!({
                points: [{ x: pt.x, y: pt.y, label: 1 }, ...allNeg.map((p) => ({ x: p.x, y: p.y, label: 0 as const }))],
              });
              const b = pickBestCandidate(cands, [pt], allNeg, 0.55);
              if (b) paintCandidateIntoMask(b, fixedMask);
            }
            finalMask = fixedMask;
            commitSelection(finalMask, 'new', label);
            studio.showToast(`Auto-fixed mask (${fixMsg})`, 'success', 2400);
          }
        }
      }

      studio.refineSelectedMask?.({ featherPx: 1 }, `Feather ${label}`);
    } finally {
      studio.isSegmenting = false;
      aiCursor.clearTrail();
      aiCursor.label = '';
    }
  }

  if (!hasActionAfterMask) {
    aiCursor.visible = false;
    studio.showToast(`Masked ${label} — ready to edit`, 'success', 2600);
    await streamSmartFollowUpUI({
      editSummary: rawInput.trim(),
      category: 'general',
      selectedObj: studio.selectedObject,
      usedLiveAi: false,
    });
    return true;
  }

  const actionLabel = wantsLayer
    ? `Separate ${label} to layer`
    : color
      ? `Recolor ${label} ${color.name}`
      : rawInput.trim();

  const applyChoice = await askUserStepViaOpenUI({
    consoleTitle: `STEP 2 · APPLY TO ${label.toUpperCase()}`,
    stepTitle: actionLabel,
    stepIndex: 2,
    totalSteps: 2,
    description: 'Choose how to apply',
    options: [
      {
        id: 'local-edit',
        label: 'Local Edit',
        detail: 'Non-destructive ($0) — AI cursor drags live sliders',
        recommended: !wantsLayer,
      },
      {
        id: 'masked-layer',
        label: 'Masked Layer',
        detail: 'Creates a new layer with an editable Layer Mask',
        recommended: wantsLayer,
      },
      {
        id: 'refine-and-edit',
        label: 'Refine + Apply',
        detail: 'Refines hair/soft mask edges first, then applies locally',
      },
      {
        id: 'nano-banana',
        label: 'AI Gen',
        detail: 'Uses Nano Banana image generation on the masked area',
      },
    ],
  });

  if (!applyChoice) {
    studio.showToast('Kept mask — edit cancelled', 'info', 1800);
    return true;
  }

  if (applyChoice === 'nano-banana') {
    studio.showObjectOverlay = false;
    return false; // The image model takes over, with this mask selected
  }

  if (applyChoice === 'refine-and-edit') {
    studio.showToast(`Refining ${label} edges…`, 'info', 2500);
    await studio.refineSelectedEdge?.(
      { radius: 8, smooth: 1, strokes: [], shift: 0, decontaminate: true },
      `Refine ${label} edges`,
    );
  }

  if (applyChoice === 'masked-layer' && finalMask) {
    const layerMask = contentMaskToLayerMask(finalMask);
    const baseUrl = studio.getCleanImageDataUrl?.('image/png', 1) ?? studio.getCanvasDataUrl?.('image/png', 1, 1) ?? '';
    if (layerMask && baseUrl) {
      studio.addLayer({
        name: `${label} (Masked)`,
        kind: 'cutout',
        imageUrl: baseUrl,
        maskDataUrl: layerMask.maskDataUrl,
        maskEnabled: true,
        bounds: layerMask.bounds,
        transform: defaultLayerTransform(),
        visible: true,
        opacity: 100,
        blendMode: 'source-over',
      });
      studio.pushSnapshot(`Separated ${label} to masked layer`);
    }
  }

  studio.showObjectOverlay = false;

  const desired: Partial<SceneObject['localEdit']> = {};
  if (color && applyChoice !== 'masked-layer') {
    studio.updateSelectedObjectEdit({ tintHex: color.hex, tintStrength: 0 });
    desired.tintStrength = /\b(door|panel|hood|fender|bonnet)\b/i.test(targetNoun) ? 96 : 82;
    desired.saturation = 18;
  }
  if (wantsDarken) desired.brightness = -26;
  if (wantsBrighten) desired.brightness = 24;
  if (wantsBlur) desired.blur = 8;
  if (wantsDesat) desired.saturation = -90;
  if (wantsVibrant) desired.saturation = 32;

  if (Object.keys(desired).length === 0) {
    studio.showToast(
      applyChoice === 'masked-layer' ? `Separated ${label} onto its own masked layer` : `Updated ${label}`,
      'success',
      2600,
    );
  }

  // Controls first, so the cursor has sliders to drag
  await streamSmartFollowUpUI({
    editSummary: rawInput.trim(),
    category: color ? 'color' : 'general',
    colorName: color?.name,
    colorHex: color?.hex,
    selectedObj: studio.selectedObject,
    usedLiveAi: false,
  });

  // Give the new sliders time to claim the cursor
  await new Promise((r) => setTimeout(r, 80));

  // Without AI values in the panel, move the sliders from here
  const curEdit = studio.selectedObject?.localEdit;
  if (curEdit && !aiCursor.active) {
    const sliderMeta: Array<{
      key: 'tintStrength' | 'saturation' | 'brightness' | 'blur';
      label: string;
      min: number;
      max: number;
    }> = [
      { key: 'tintStrength', label: 'Tint Strength', min: 0, max: 100 },
      { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
      { key: 'brightness', label: 'Brightness', min: -60, max: 60 },
      { key: 'blur', label: 'Blur', min: 0, max: 20 },
    ];
    const pending = sliderMeta.filter(
      (m) => typeof desired[m.key] === 'number' && Math.abs((curEdit[m.key] ?? 0) - desired[m.key]!) >= 2,
    );
    pending.forEach((m, idx) => {
      aiCursor.animateSlider({
        selector: `[data-ai-control="obj:${m.key}"]`,
        label: m.label,
        min: m.min,
        max: m.max,
        from: curEdit[m.key] ?? 0,
        to: desired[m.key]!,
        onStep: (val) => studio.updateSelectedObjectEdit({ [m.key]: val }),
        onDone: idx === pending.length - 1 ? () => studio.pushSnapshot(`${label}: ${rawInput.trim()}`) : undefined,
      });
    });
  }
  // Once the sliders stop, have the vision model look for missed spots and spills
  if (
    maskMethod !== 'ai-auto' &&
    !panelLocation?.panel &&
    applyChoice !== 'masked-layer' &&
    finalMask &&
    studio.segmentPrompt
  ) {
    const runPostReview = async () => {
      for (let i = 0; i < 40 && aiCursor.active; i++) {
        await new Promise((r) => setTimeout(r, 150));
      }
      await new Promise((r) => setTimeout(r, 250));
      const afterUrl = studio.getCanvasDataUrl?.('image/jpeg', 0.85, 0.65);
      if (!afterUrl || !studio.selectedObject || !finalMask) return;

      aiCursor.visible = true;
      aiCursor.label = 'Inspecting finished result…';
      const review = await reviewCompletedEditWithVision(afterUrl, rawInput.trim());
      if (!review) {
        aiCursor.visible = false;
        aiCursor.label = '';
        return;
      }

      if (review.looksGood) {
        aiCursor.label = 'Looks clean ✓';
        await new Promise((r) => setTimeout(r, 900));
        aiCursor.visible = false;
        aiCursor.label = '';
        return;
      }

      const reason = review.verdict || 'bleed / missed spots';
      aiCursor.label = `Spotted: ${reason} — fixing…`;
      studio.showToast(`Self-review spotted: ${reason} — auto-fixing…`, 'info', 3000);
      studio.isSegmenting = true;
      try {
        for (let i = 0; i < review.addPoints.length; i++) {
          await glideAndClick(
            review.addPoints[i],
            `Adding missed area (${i + 1}/${review.addPoints.length})…`,
            150,
            'pos',
          );
        }
        for (let i = 0; i < review.removePoints.length; i++) {
          await glideAndClick(
            review.removePoints[i],
            `Removing bleed (${i + 1}/${review.removePoints.length})…`,
            150,
            'neg',
          );
        }

        const allPos = [...lastPosPts, ...review.addPoints];
        const allNeg = [...lastNegPts, ...review.removePoints];
        const allSamPts = [
          ...allPos.map((p) => ({ x: p.x, y: p.y, label: 1 as const })),
          ...allNeg.map((p) => ({ x: p.x, y: p.y, label: 0 as const })),
        ];
        const cands = await studio.segmentPrompt!({ points: allSamPts });
        const best = pickBestCandidate(cands, allPos, allNeg, 0.92);
        if (best) {
          const prevEdit = { ...studio.selectedObject.localEdit };
          const fixedMask: ContentMask = {
            w: finalMask.w,
            h: finalMask.h,
            a: new Uint8Array(finalMask.w * finalMask.h),
          };
          paintCandidateIntoMask(best, fixedMask);
          for (const pt of review.addPoints) {
            const ix = Math.max(0, Math.min(fixedMask.w - 1, Math.floor(pt.x * fixedMask.w)));
            const iy = Math.max(0, Math.min(fixedMask.h - 1, Math.floor(pt.y * fixedMask.h)));
            if (fixedMask.a[iy * fixedMask.w + ix] >= 128) continue;
            const sc = await studio.segmentPrompt!({
              points: [{ x: pt.x, y: pt.y, label: 1 }, ...allNeg.map((p) => ({ x: p.x, y: p.y, label: 0 as const }))],
            });
            const sb = pickBestCandidate(sc, [pt], allNeg, 0.55);
            if (sb) paintCandidateIntoMask(sb, fixedMask);
          }
          commitSelection(fixedMask, 'new', label);
          studio.updateSelectedObjectEdit(prevEdit);
          studio.refineSelectedMask?.({ featherPx: 1 }, `Auto-fixed ${label}`);
          studio.pushSnapshot(`Auto-fixed ${label}: ${reason}`);
          studio.showToast(`Auto-fixed (${reason})`, 'success', 2600);
        }
      } finally {
        studio.isSegmenting = false;
        aiCursor.clearTrail();
        aiCursor.visible = false;
        aiCursor.label = '';
      }
    };
    void runPostReview();
  }
  return true;
}
