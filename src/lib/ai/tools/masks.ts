/** Drawing, correcting, editing and managing masks. */
import { photoToScreen } from '../traceSurface';
import { candidateContainsPoint } from '../maskCandidates';
import { defaultLayerTransform, studio } from '../../studio.svelte';
import { aiCursor } from '../aiCursor.svelte';
import { insideOutline } from '../visionLocate';
import { commitSelection, objectMask, maskDims, selectionMaskUrl } from '../../selection/classicSelect';
import type { SelectOp } from '../../selection/maskMath';
import {
  activateMask,
  combineMasks,
  commitGradient,
  deleteMask,
  duplicateMask,
  saveMask,
  setMaskAdjustment,
} from '../../selection/masks';
import { addAiMask } from '../../local/aiMasks';
import { LOCAL_SLIDERS, type LocalAdj } from '../../local/localAdjustments';
import { colorGuardedAddAtPoints } from '../../selection/smartMaskRefine';
import { maskToBezierPaths, objectPenPaths } from '../../selection/maskToPenPath';
import { runMaskTool } from '../maskTools';
import type { ToolGroup } from './types';
import { candidateToContentMask } from './shared';
import { ensureOpenUIObjectControlsMounted } from './controls';

const onScreen = { toScreen: photoToScreen, toMask: candidateToContentMask };

export const maskTools: ToolGroup = {
  draw_mask: {
    about: `The pen, and plain shapes. The pen follows the photo's real edge: put points roughly ON the outline, in order around it, and they are pulled onto the edge and joined with clean curves. The result keeps editable points.`,
    args: `{ shape: "pen"|"polygon"|"rectangle"|"ellipse", points?: [{ x, y, corner?: boolean }], holes?: [[{ x, y }]], box?: { x0, y0, x1, y1 }, snap?: boolean, op?, name?: string, frame?: "view" }`,
    notes: `pen: 8-40 points. One at every corner, one wherever a curve starts, ends or changes direction, and one about every 30 degrees along a curve. None are needed along a straight side. Corners are found automatically; set corner:true or false only to overrule that. Trace openings (windows, handles, gaps between arm and body) as holes. An outline that runs off the photo goes along the photo's border (0 or 1).
polygon: straight lines exactly through the points. rectangle and ellipse: give box. snap:false keeps pen points exactly where you put them, for an edge that can't be seen.`,
    run: (args, ctx) => runMaskTool('draw_mask', args, ctx, onScreen),
  },

  mask_by_color: {
    about: `Selects by colour or brightness. connected:true is the magic wand (the touching area only). Otherwise every matching pixel in the photo is taken, or only those inside "within".`,
    args: `{ points?: [{ x, y }], minus?: [{ x, y }], range?: "reds"|"yellows"|"greens"|"cyans"|"blues"|"magentas"|"highlights"|"midtones"|"shadows"|"skin", connected?: boolean, tolerance?: 1..100, within?: { x0, y0, x1, y1 }, op?, name?: string, frame?: "view" }`,
    notes: `Put points on the light and the dark parts of the colour, and minus on similar colours to leave out.`,
    run: (args, ctx) => runMaskTool('mask_by_color', args, ctx, onScreen),
  },

  paint_mask: {
    about: `The mask brush: adds strokes to the selected mask, or erases them. For small leftovers, soft transitions and places with no edge.`,
    args: `{ strokes: [{ points: [{ x, y }], size: 0.002..0.5, softness?: 0..100 }], erase?: boolean, frame?: "view" }`,
    notes: `size is the brush RADIUS as a share of the shorter side.`,
    run: (args, ctx) => runMaskTool('paint_mask', args, ctx, onScreen),
  },

  subtract_from_mask: {
    about: `Click-select, taken away: removes the whole thing under each point (a wheel, a window, a hand) from the mask.`,
    args: `{ points: [{ x, y }], reason?: string, frame?: "view" }`,
    async run(args, ctx) {
      const { signal } = ctx;
      const sel = studio.selectedObject;
      if (!sel || !sel.maskDataUrl) {
        return { ok: false, summary: 'No active mask selection to subtract from' };
      }
      if (!studio.segmentPrompt) {
        return { ok: false, summary: 'Object selection is still loading' };
      }
      const rawPts = Array.isArray(args.points) ? args.points : [];
      const pts = rawPts
        .map((p) => ({
          x: Math.max(0.01, Math.min(0.99, Number((p as { x?: unknown }).x))),
          y: Math.max(0.01, Math.min(0.99, Number((p as { y?: unknown }).y))),
        }))
        .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
        .slice(0, 6);
      if (pts.length === 0) return { ok: false, summary: 'Provide normalized {x, y} points inside bleed regions' };

      studio.isSegmenting = true;
      aiCursor.clearTrail();
      try {
        await aiCursor.clickElement('[data-ai-tool="mask"]', 'Picking Mask tool to erase bleed…', 220, signal, true);
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        const { w, h } = maskDims();
        const eraseMask = new Uint8Array(w * h);
        let erasedParts = 0;

        for (const pt of pts) {
          if (signal.aborted) break;
          const sp = photoToScreen(pt.x, pt.y);
          if (sp) {
            await aiCursor.moveTo(sp[0], sp[1], 130, signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            aiCursor.addClickMark(sp[0], sp[1], 'neg');
            await aiCursor.pulseClick(signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
          }
          // Select the spilled part itself and take the smallest match
          const cands = await studio.segmentPrompt({ points: [{ x: pt.x, y: pt.y, label: 1 }] });
          if (signal.aborted) return { ok: false, summary: 'Aborted' };
          const tight = (cands ?? [])
            .filter((c) => c.pixelCount > 0 && c.nw * c.nh < 0.35 && candidateContainsPoint(c, pt))
            .sort((a, b) => a.nw * a.nh - b.nw * b.nh)[0];
          if (tight) {
            const cm = candidateToContentMask(tight, w, h);
            // 2 px wider, so no halo stays behind
            for (let y = 0; y < h; y++) {
              const row = y * w;
              for (let x = 0; x < w; x++) {
                if (cm.a[row + x] >= 128) {
                  eraseMask[row + x] = 255;
                  if (x + 1 < w) eraseMask[row + x + 1] = 255;
                  if (x > 0) eraseMask[row + x - 1] = 255;
                  if (y + 1 < h) eraseMask[(y + 1) * w + x] = 255;
                  if (y > 0) eraseMask[(y - 1) * w + x] = 255;
                }
              }
            }
            erasedParts++;
          }
        }

        if (signal.aborted || studio.selectedObjectId !== sel.id) return { ok: false, summary: 'Selection changed' };
        if (erasedParts === 0) {
          return { ok: false, summary: 'Could not isolate small bleed sub-parts at those points' };
        }
        if (!commitSelection({ w, h, a: eraseMask }, 'subtract', String(args.reason || 'Bleed cleanup'))) {
          return { ok: false, summary: 'Mask correction could not be applied.' };
        }
        const updatedSel = studio.selectedObject;
        if (updatedSel) {
          objectPenPaths.delete(updatedSel.id);
          const currentMask = objectMask(updatedSel, w, h);
          const freshPaths = currentMask ? maskToBezierPaths(currentMask) : [];
          if (freshPaths.length > 0) objectPenPaths.set(updatedSel.id, freshPaths);
        }
        studio.activeTool = 'select';
        return {
          ok: true,
          summary: `Subtracted ${erasedParts} bleed region(s) from "${sel.label}" mask`,
          focusHint: 'mask',
        };
      } finally {
        studio.isSegmenting = false;
        aiCursor.clearTrail();
      }
    },
  },

  add_to_mask: {
    about: `Fills missed parts that look like the rest of the selection, starting from a point inside each and stopping at edges.`,
    args: `{ points: [{ x, y }], reason?: string, frame?: "view" }`,
    async run(args, ctx) {
      const { signal } = ctx;
      const sel = studio.selectedObject;
      if (!sel || !sel.maskDataUrl) {
        return { ok: false, summary: 'No active mask selection to add to' };
      }
      const boundary = sel.panelBoundary;
      const rawPts = Array.isArray(args.points) ? args.points : [];
      const pts = rawPts
        .map((p) => ({
          x: Math.max(0.01, Math.min(0.99, Number((p as { x?: unknown }).x))),
          y: Math.max(0.01, Math.min(0.99, Number((p as { y?: unknown }).y))),
        }))
        .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
        .filter((pt) => !boundary || insideOutline(pt, boundary))
        .slice(0, 6);
      if (pts.length === 0)
        return { ok: false, summary: 'Provide normalized {x, y} points strictly inside missed regions' };

      studio.isSegmenting = true;
      aiCursor.clearTrail();
      try {
        await aiCursor.clickElement(
          '[data-ai-tool="mask"]',
          'Picking Mask tool to add missed area…',
          220,
          signal,
          true,
        );
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        for (const pt of pts) {
          if (signal.aborted) break;
          const sp = photoToScreen(pt.x, pt.y);
          if (sp) {
            await aiCursor.moveTo(sp[0], sp[1], 130, signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            aiCursor.addClickMark(sp[0], sp[1], 'pos');
            await aiCursor.pulseClick(signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
          }
        }
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        // Points from the model can be a little off: move each to the nearest pixel of the object's colour and
        // grow from there, stopping at strong edges.
        const { w, h } = maskDims();
        const guarded = await colorGuardedAddAtPoints(sel, pts, w, h);
        if (signal.aborted || studio.selectedObjectId !== sel.id) return { ok: false, summary: 'Selection changed' };
        studio.activeTool = 'select';
        if (guarded.addedParts > 0) {
          if (!commitSelection(guarded.mask, 'add', String(args.reason || 'Color-guarded fill'))) {
            return { ok: false, summary: 'Mask correction could not be applied.' };
          }
          const updatedSel = studio.selectedObject;
          if (updatedSel) {
            objectPenPaths.delete(updatedSel.id);
            const currentMask = objectMask(updatedSel, w, h);
            const freshPaths = currentMask ? maskToBezierPaths(currentMask) : [];
            if (freshPaths.length > 0) objectPenPaths.set(updatedSel.id, freshPaths);
          }
          return {
            ok: true,
            summary: `Added ${guarded.addedParts} color-matched region(s) onto "${sel.label}" mask (edge-barrier guarded)`,
            focusHint: 'mask',
          };
        }

        // Nothing nearby has the object's colour (it may have several): select around the point instead
        if (studio.segmentPrompt && !boundary) {
          const addMask = new Uint8Array(w * h);
          let addedParts = 0;
          for (const pt of pts) {
            const cands = await studio.segmentPrompt({ points: [{ x: pt.x, y: pt.y, label: 1 }] });
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            const tight = (cands ?? [])
              .filter((c) => c.pixelCount > 0 && c.nw * c.nh < 0.15 && candidateContainsPoint(c, pt))
              .sort((a, b) => a.nw * a.nh - b.nw * b.nh)[0];
            if (tight) {
              const cm = candidateToContentMask(tight, w, h);
              for (let i = 0; i < addMask.length; i++) if (cm.a[i] > addMask[i]) addMask[i] = cm.a[i];
              addedParts++;
            }
          }
          if (signal.aborted || studio.selectedObjectId !== sel.id) return { ok: false, summary: 'Selection changed' };
          if (addedParts > 0) {
            if (!commitSelection({ w, h, a: addMask }, 'add', String(args.reason || 'Fill missed mask area'))) {
              return { ok: false, summary: 'Mask correction could not be applied.' };
            }
            return {
              ok: true,
              summary: `Added ${addedParts} tight sub-part(s) onto "${sel.label}" mask`,
              focusHint: 'mask',
            };
          }
        }

        return {
          ok: false,
          summary: 'No matching unmasked object pixels found near those coordinates (prevented glass/background leak)',
        };
      } finally {
        studio.isSegmenting = false;
        aiCursor.clearTrail();
      }
    },
  },

  edit_selected_mask: {
    about: `Edit the currently masked object non-destructively (recolor, brighten, saturate, blur, etc.). tintHex keeps the light and dark of what is there: right for photographed things, useless on pure black and pale on white art (use fill_color). Automatically mounts live OpenUI Object controls FIRST and physically drags each slider with the AI cursor in real time!`,
    args: `{ tintHex?: "#rrggbb", tintStrength?: 0..100, hue?: -180..180, saturation?: -100..100, brightness?: -60..60, shadows?: -100..100, skinSmoothing?: 0..100, teethWhitening?: 0..100, blur?: 0..20, opacity?: 0..100 }`,
    async run(args, ctx) {
      const { signal } = ctx;
      const sel = studio.selectedObject;
      if (!sel) return { ok: false, summary: 'No active mask selected. Call mask_object first.' };

      const tintHex =
        typeof args.tintHex === 'string' && /^#[0-9a-f]{6}$/i.test(args.tintHex.trim())
          ? args.tintHex.trim()
          : undefined;

      // The controls come first, so the cursor has sliders to drag
      await ensureOpenUIObjectControlsMounted(sel.shortLabel || sel.label, tintHex, signal);
      if (signal.aborted || studio.selectedObjectId !== sel.id) return { ok: false, summary: 'Selection changed' };

      // Pick the swatch, then let the strength slider fade the colour in
      if (tintHex) {
        const clicked = await aiCursor.clickElement(
          '[data-ai-swatch="ai-pick"][data-swatch-target="object"][data-hex="' +
            tintHex +
            '"][data-object-id="' +
            CSS.escape(sel.id) +
            '"]',
          'Picking ' + tintHex,
          220,
          signal,
          true,
        );
        if (signal.aborted || studio.selectedObjectId !== sel.id) return { ok: false, summary: 'Selection changed' };
        if (!clicked) studio.updateObjectEdit(sel.id, { tintHex, removed: false });
        if (studio.selectedObject?.localEdit.tintHex !== tintHex) {
          return { ok: false, summary: 'Swatch did not apply to the active selection.' };
        }
      } else if (typeof args.removed === 'boolean') {
        studio.updateObjectEdit(sel.id, { removed: args.removed });
      }

      const sliderPlan: Array<{
        key:
          | 'shadows'
          | 'skinSmoothing'
          | 'teethWhitening'
          | 'tintStrength'
          | 'hue'
          | 'saturation'
          | 'brightness'
          | 'blur';
        label: string;
        min: number;
        max: number;
        unit?: string;
        target: number;
      }> = [];

      const requestedStrength =
        args.tintStrength !== undefined && Number.isFinite(Number(args.tintStrength))
          ? Math.max(0, Math.min(100, Math.round(Number(args.tintStrength))))
          : tintHex && sel.localEdit.tintStrength === 0
            ? /\b(door|panel|hood|fender|bonnet)\b/i.test(sel.label)
              ? 96
              : 84
            : null;
      if (requestedStrength !== null) {
        sliderPlan.push({
          key: 'tintStrength',
          label: 'Tint Strength',
          min: 0,
          max: 100,
          unit: '%',
          target: requestedStrength,
        });
      }
      if (args.hue !== undefined && Number.isFinite(Number(args.hue))) {
        sliderPlan.push({
          key: 'hue',
          label: 'Hue',
          min: -180,
          max: 180,
          unit: '°',
          target: Math.max(-180, Math.min(180, Math.round(Number(args.hue)))),
        });
      }
      if (args.saturation !== undefined && Number.isFinite(Number(args.saturation))) {
        sliderPlan.push({
          key: 'saturation',
          label: 'Saturation',
          min: -100,
          max: 100,
          target: Math.max(-100, Math.min(100, Math.round(Number(args.saturation)))),
        });
      }
      if (args.brightness !== undefined && Number.isFinite(Number(args.brightness))) {
        sliderPlan.push({
          key: 'brightness',
          label: 'Brightness',
          min: -60,
          max: 60,
          target: Math.max(-60, Math.min(60, Math.round(Number(args.brightness)))),
        });
      }
      for (const [key, label, min] of [
        ['shadows', 'Shadows', -100],
        ['skinSmoothing', 'Skin smoothing', 0],
        ['teethWhitening', 'Reduce tooth yellow', 0],
      ] as const) {
        const value = args[key];
        if (typeof value === 'number' && Number.isFinite(value)) {
          sliderPlan.push({ key, label, min, max: 100, target: Math.max(min, Math.min(100, Math.round(value))) });
        }
      }
      if (args.blur !== undefined && Number.isFinite(Number(args.blur))) {
        sliderPlan.push({
          key: 'blur',
          label: 'Blur',
          min: 0,
          max: 20,
          unit: 'px',
          target: Math.max(0, Math.min(20, Math.round(Number(args.blur)))),
        });
      }

      const appliedSummary: string[] = [];
      if (tintHex) appliedSummary.push(`tintHex=${tintHex}`);
      for (const s of sliderPlan) {
        if (signal.aborted) break;
        const from = studio.selectedObject?.localEdit[s.key] ?? 0;
        await aiCursor.dragElementSlider({
          selector: `[data-ai-control="obj:${s.key}"]`,
          label: s.label,
          min: s.min,
          max: s.max,
          from,
          to: s.target,
          unit: s.unit,
          signal,
          useInput: true,
          stillValid: () => studio.selectedObjectId === sel.id,
          onStep: (v) => studio.updateObjectEdit(sel.id, { [s.key]: v, removed: false }),
        });
        if (signal.aborted || studio.selectedObjectId !== sel.id) return { ok: false, summary: 'Selection changed' };
        if (studio.selectedObject?.localEdit[s.key] !== s.target) {
          return { ok: false, summary: 'Could not verify ' + s.key + ' on the selected mask.' };
        }
        appliedSummary.push(`${s.key}=${s.target}`);
      }

      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      if (typeof args.removed === 'boolean' && !tintHex) {
        if (studio.selectedObject?.localEdit.removed !== args.removed) {
          return { ok: false, summary: 'Mask visibility change did not apply.' };
        }
        appliedSummary.push('removed=' + args.removed);
      }
      if (args.opacity !== undefined && Number.isFinite(Number(args.opacity))) {
        const op = Math.max(0, Math.min(100, Math.round(Number(args.opacity))));
        studio.updateObjectEdit(sel.id, { opacity: op });
        if (studio.selectedObject?.localEdit.opacity !== op) {
          return { ok: false, summary: 'Mask opacity change did not apply.' };
        }
        appliedSummary.push(`opacity=${op}`);
      }

      if (!appliedSummary.length) return { ok: false, summary: 'No valid mask adjustments supplied.' };
      studio.pushSnapshot(`AI edit ${sel.shortLabel}`);
      return {
        ok: true,
        summary: sel.panelSelection
          ? 'Verified panel settings ' + appliedSummary.join(', ') + '. Keep the existing selection unchanged.'
          : `Verified settings for "${sel.label}": ${appliedSummary.join(', ')}. Inspect the edited area and finish if the request is satisfied.`,
        focusHint: 'mask',
      };
    },
  },

  separate_mask_to_layer: {
    about: `Turn the active mask into a real non-destructive Cutout layer with an editable Layer Mask.`,
    args: `{ name?: string }`,
    async run(args, ctx) {
      const { signal } = ctx;
      const sel = studio.selectedObject;
      if (!sel || !sel.maskDataUrl || !studio.uploadedImageUrl) {
        return { ok: false, summary: 'No active mask selection to separate into a layer' };
      }
      const maskUrl = selectionMaskUrl(sel);
      if (!maskUrl) return { ok: false, summary: 'Could not extract selection mask PNG' };
      const name = String(args.name || `${sel.label} layer`).trim();
      aiCursor.setThought(`Creating "${name}" layer…`);
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      const cr = studio.contentRect;
      const layer = studio.addLayer(
        {
          name,
          kind: 'cutout',
          imageUrl: studio.uploadedImageUrl,
          maskDataUrl: maskUrl,
          maskEnabled: true,
          bounds: {
            x: Math.max(0, (sel.box.x - cr.x) / Math.max(1e-5, cr.w)),
            y: Math.max(0, (sel.box.y - cr.y) / Math.max(1e-5, cr.h)),
            w: Math.min(1, sel.box.w / Math.max(1e-5, cr.w)),
            h: Math.min(1, sel.box.h / Math.max(1e-5, cr.h)),
          },
          transform: defaultLayerTransform(),
          visible: true,
          opacity: 100,
          blendMode: 'source-over',
        },
        `Separate ${name}`,
      );
      return {
        ok: true,
        summary: `Created separate non-destructive layer "${name}" (id: ${layer.id}) with editable Layer Mask`,
        focusHint: 'layer',
        layerId: layer.id,
      };
    },
  },

  refine_mask_edges: {
    about: `Grow, shrink or feather the selected mask. edgeRefine:true finds fine strands: use it once, last, on hair, fur and fuzzy edges, never on hard edges.`,
    args: `{ expandPx?: -20..20, featherPx?: 0..30, edgeRefine?: boolean }`,
    async run(args) {
      const sel = studio.selectedObject;
      if (!sel) return { ok: false, summary: 'No active mask to refine' };
      if (args.edgeRefine && studio.refineSelectedEdge) {
        await studio.refineSelectedEdge(
          { radius: 10, smooth: 3, strokes: [], shift: 0, decontaminate: true },
          'AI Refine Edge',
        );
        return { ok: true, summary: `Refined edges of "${sel.label}"`, focusHint: 'mask' };
      }
      if (studio.refineSelectedMask) {
        const expandPx = Number.isFinite(Number(args.expandPx)) ? Number(args.expandPx) : undefined;
        const featherPx = Number.isFinite(Number(args.featherPx)) ? Number(args.featherPx) : undefined;
        await studio.refineSelectedMask({ expandPx, featherPx }, 'AI Refine Mask');
        return {
          ok: true,
          summary: `Adjusted mask expand=${expandPx ?? 0}px, feather=${featherPx ?? 0}px`,
          focusHint: 'mask',
        };
      }
      return { ok: false, summary: 'Mask refinement handler unavailable' };
    },
  },

  manage_mask: {
    about: `Work with the same masks the user sees in the Masks panel. Every mask is the same kind of object however it was made. "masks" in the state lists them.`,
    args: `{ action: "select"|"rename"|"duplicate"|"delete"|"invert"|"combine"|"adjust"|"linear"|"radial"|"subject"|"sky"|"background", maskId?: string, name?: string, otherId?: string, op?: "new"|"add"|"subtract"|"intersect", adjust?: { exposure?, contrast?, highlights?, shadows?, whites?, blacks?, warmth?, tint?, saturation?, clarity?, dehaze?: -100..100, sharpen?: 0..100 }, x0?, y0?, x1?, y1?: 0..1, cx?, cy?, rx?, ry?: 0..1, feather?: 0..100 }`,
    notes: `maskId defaults to the selected mask. combine merges otherId into maskId. linear is full at (x0,y0) and fades out at (x1,y1). linear, radial, subject, sky and background make a mask, or change the selected one when op is not "new". Delete only when the user asked.`,
    async run(args) {
      const action = String(args.action ?? '');
      const op: SelectOp = ['add', 'subtract', 'intersect'].includes(String(args.op)) ? (args.op as SelectOp) : 'new';
      if (action === 'subject' || action === 'sky' || action === 'background') {
        const made = await addAiMask(action, op);
        return made
          ? { ok: true, summary: `Mask "${made.shortLabel}" is selected`, focusHint: 'mask' }
          : { ok: false, summary: `No ${action} mask could be made` };
      }
      if (action === 'linear' || action === 'radial') {
        const n = (v: unknown, d: number) => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : d);
        const at = (v: unknown, d: number) => Math.max(0, Math.min(1, n(v, d)));
        const ok = commitGradient(
          action === 'linear'
            ? { kind: 'linear', x0: at(args.x0, 0.5), y0: at(args.y0, 0), x1: at(args.x1, 0.5), y1: at(args.y1, 0.45) }
            : {
                kind: 'radial',
                cx: at(args.cx, 0.5),
                cy: at(args.cy, 0.5),
                rx: Math.max(0.01, at(args.rx, 0.28)),
                ry: Math.max(0.01, at(args.ry, 0.32)),
                feather: Math.max(0, Math.min(100, n(args.feather, 60))),
              },
          op,
        );
        if (ok && studio.selectedObjectId) activateMask(studio.selectedObjectId);
        return ok
          ? { ok, summary: `Mask "${studio.selectedObject?.shortLabel}" is selected`, focusHint: 'mask' }
          : { ok, summary: 'The gradient left nothing selected' };
      }
      const mask = studio.sceneObjects.find((o) => o.id === (args.maskId ?? studio.selectedObjectId) && o.maskDataUrl);
      if (!mask) return { ok: false, summary: 'No such mask. Use an id from "masks", or select one first.' };
      const name = mask.shortLabel;
      if (action === 'delete')
        return deleteMask(mask.id)
          ? { ok: true, summary: `Deleted mask "${name}"` }
          : { ok: false, summary: 'Effects still use this mask. Remove them first.' };
      activateMask(mask.id);
      if (action === 'select') return { ok: true, summary: `Selected "${name}"`, focusHint: 'mask' };
      if (action === 'rename') {
        if (!String(args.name ?? '').trim()) return { ok: false, summary: 'Give the new name' };
        saveMask(mask.id, String(args.name));
        return { ok: true, summary: `Renamed "${name}" to "${studio.selectedObject?.shortLabel}"`, focusHint: 'mask' };
      }
      if (action === 'duplicate') {
        duplicateMask(mask.id);
        return { ok: true, summary: `Duplicated "${name}". The copy is selected.`, focusHint: 'mask' };
      }
      if (action === 'invert') {
        if (!studio.refineSelectedMask) return { ok: false, summary: 'Mask refinement handler unavailable' };
        await studio.refineSelectedMask({ inverted: !mask.maskInverted }, 'Invert Mask');
        return { ok: true, summary: `Inverted "${name}"`, focusHint: 'mask' };
      }
      if (action === 'combine') {
        if (op === 'new') return { ok: false, summary: 'Combine needs op add, subtract or intersect' };
        return combineMasks(mask.id, String(args.otherId ?? ''), op)
          ? { ok: true, summary: `Combined into "${name}" (${op})`, focusHint: 'mask' }
          : { ok: false, summary: 'Nothing left, or no such otherId' };
      }
      if (action === 'adjust') {
        const adj: Partial<LocalAdj> = {};
        for (const s of LOCAL_SLIDERS) {
          const v = Number((args.adjust as Record<string, unknown> | undefined)?.[s.key] ?? NaN);
          if (Number.isFinite(v)) adj[s.key] = Math.round(Math.max(s.min, Math.min(s.max, v)));
        }
        if (!Object.keys(adj).length) return { ok: false, summary: 'No valid adjustments given' };
        setMaskAdjustment(mask.id, adj);
        studio.pushSnapshot(`${name}: AI adjustment`);
        return { ok: true, summary: `Adjusted "${name}": ${JSON.stringify(adj)}`, focusHint: 'mask' };
      }
      return { ok: false, summary: `Unknown mask action "${action}"` };
    },
  },
};
