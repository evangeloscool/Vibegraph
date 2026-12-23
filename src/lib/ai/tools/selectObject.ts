/** Finding something in the photo by name and masking it. */
import { photoToScreen } from '../traceSurface';
import { pathCoverage } from '../../selection/maskPoints';
import { reviewSelectedMask } from '../maskReview';
import { planPen, acceptsPen, combinePen } from '../penSelection';
import { selectPanel } from '../panelMask';
import { pickBestCandidate, pickInBox } from '../maskCandidates';
import { studio } from '../../studio.svelte';
import { aiCursor } from '../aiCursor.svelte';
import { locateTargetWithVision, type VisionLocateResult } from '../visionLocate';
import { commitSelection, maskDims, photoPixels, polygonMask, type ContentMask } from '../../selection/classicSelect';
import { dropStrays, paintInside } from '../../selection/paintArea';
import { denoiseNeuralMask } from '../../selection/smartMaskRefine';
import { objectPenPaths } from '../../selection/maskToPenPath';
import type { ToolGroup } from './types';
import { candidateToContentMask } from './shared';
import { ensureOpenUIObjectControlsMounted } from './controls';

/** The located things as rough areas: their outline if there is one, else their boxes. */
function roughArea({ boundary, boxes }: VisionLocateResult, w: number, h: number): ContentMask | null {
  if (boundary)
    return polygonMask(
      boundary.map((p) => [p.x, p.y]),
      w,
      h,
    );
  if (!boxes?.length) return null;
  const a = new Uint8Array(w * h);
  for (const b of boxes)
    for (let y = Math.floor(b.y0 * h); y < Math.ceil(b.y1 * h); y++)
      a.fill(255, y * w + Math.floor(b.x0 * w), y * w + Math.min(w, Math.ceil(b.x1 * w)));
  return { w, h, a };
}

/** What the click-select model finds in each box, together. One thing at a time, whole: a box says far more than a few clicks. */
async function segmentBoxes(
  { boxes, points, negativePoints }: VisionLocateResult,
  w: number,
  h: number,
  signal: { readonly aborted: boolean },
): Promise<ContentMask | null> {
  if (!studio.segmentPrompt) return null;
  const a = new Uint8Array(w * h);
  let hits = 0;
  for (const box of boxes ?? []) {
    const within = (p: { x: number; y: number }) => p.x > box.x0 && p.x < box.x1 && p.y > box.y0 && p.y < box.y1;
    const pos = points.filter(within),
      neg = negativePoints.filter(within);
    const cands = await studio.segmentPrompt({
      box,
      points: [...pos.map((p) => ({ ...p, label: 1 as const })), ...neg.map((p) => ({ ...p, label: 0 as const }))],
    });
    if (signal.aborted) return null;
    const best = pickInBox(cands, box, pos, neg);
    if (!best) continue;
    const m = candidateToContentMask(best, w, h);
    for (let i = 0; i < a.length; i++) if (m.a[i] > a[i]) a[i] = m.a[i];
    hits++;
  }
  return hits ? { w, h, a } : null;
}

export const selectObjectTools: ToolGroup = {
  mask_object: {
    about: `Click-select: names the target and a local model finds it. Best for hair, fur, people, animals, leaves, cloth and other organic shapes, for several things at once, and for a first version of something complex.`,
    args: `{ target: string, paint?: boolean, exclude?: string, method?: "pen"|"hybrid"|"sam", edit?: { shadows?: -100..100, skinSmoothing?: 0..100, teethWhitening?: 0..100 } }`,
    notes: `paint:true selects only the painted or coloured material of the target, by its own colour: a door without its handle, window frames and shutters without the glass or flowers in front. Use it ALWAYS when a coloured thing gets a new colour. Several things go in one call ("both windows with their shutters").
Omit method unless one clearly fits. hybrid combines click-select with a pen outline. Respect explicit requests in any language.`,
    async run(args, ctx, run) {
      const { signal } = ctx;
      const target = String(args.target ?? '').trim();
      const exclude = typeof args.exclude === 'string' && args.exclude.trim() ? args.exclude.trim() : null;
      if (!target) return { ok: false, summary: 'Missing target object name' };
      const source = studio.uploadedImageUrl;
      const preferred =
        args.method === 'pen' || args.method === 'hybrid' || args.method === 'sam' ? args.method : undefined;

      studio.isSegmenting = true;
      aiCursor.clearTrail();
      const started = performance.now();
      let locatedAt = 0;
      let maskedAt = 0;
      studio.maskMethod = '';
      studio.maskTimings = '';
      studio.maskReview = '';
      studio.maskPreviews = [];
      try {
        studio.activeTool = 'select';
        aiCursor.setThought(`Locating ${target}.`);
        const repaint = args.paint === true || !!ctx.panelTint;
        const located = await locateTargetWithVision(target, exclude, preferred, repaint);
        locatedAt = performance.now();
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
        if (!located || located.points.length === 0) {
          studio.maskMethod = 'Location unavailable';
          return { ok: false, summary: `Could not locate "${target}". Try selecting it on the canvas.` };
        }

        if (preferred) located.method = preferred;
        // To be repainted: the paint itself, without handles, glass or whatever stands in front
        const { w, h } = maskDims();
        const area = repaint ? roughArea(located, w, h) : null;
        const pixels = repaint ? (await photoPixels(w, h)).data : null;
        const onlyPaint = (rough: ContentMask, object: ContentMask | null) =>
          paintInside(rough, pixels!, located.points, located.negativePoints, object);
        // Where the same paint goes on outside, a rough outline won't do: find the edges first
        let painted: ContentMask | null = null;
        let known: ContentMask | null = null;
        if (area && onlyPaint(area, null)?.alone) {
          aiCursor.setThought('Finding the paint on this device.');
          known = await segmentBoxes(located, w, h, signal);
          painted = onlyPaint(area, known);
        }
        const plan = painted
          ? null
          : located.method === 'pen' || located.method === 'hybrid'
            ? await planPen(located)
            : null;
        const direct = plan && acceptsPen(plan, located) ? plan : null;
        let vector = located.method === 'pen' ? direct : null;
        if (signal.aborted || source !== studio.uploadedImageUrl) return { ok: false, summary: 'Selection cancelled' };
        if (!painted && !vector && !studio.segmentPrompt && !direct)
          return { ok: false, summary: 'No reliable Pen path and segmentation is unavailable.' };
        if (!studio.segmentPrompt) vector = direct;
        // Show seed markers only when actually running segmentation.
        const first = photoToScreen(located.points[0].x, located.points[0].y);
        for (const [pts, kind] of [
          [located.points, 'pos'],
          [located.negativePoints, 'neg'],
        ] as const) {
          if (vector) break;
          for (const pt of pts) {
            const sp = photoToScreen(pt.x, pt.y);
            if (sp) aiCursor.addClickMark(sp[0], sp[1], kind);
          }
        }
        if (!vector) aiCursor.setThought('Finding edges on this device.');
        let cleanedMask: ContentMask | null;
        if (painted) {
          cleanedMask = painted;
          studio.maskMethod = 'Paint colour';
          if (first) await aiCursor.moveTo(first[0], first[1], 140, signal);
        } else if (vector) {
          cleanedMask = vector.mask;
        } else if (located.panel) {
          const [mask] = await Promise.all([
            selectPanel(located, signal),
            first ? aiCursor.moveTo(first[0], first[1], 140, signal) : Promise.resolve(),
          ]);
          cleanedMask = mask;
        } else {
          const combined = new Uint8Array(w * h);
          let hits = 0;

          const boxed = known ?? (await segmentBoxes(located, w, h, signal));
          if (signal.aborted) return { ok: false, summary: 'Aborted' };
          if (boxed) {
            combined.set(boxed.a);
            hits = 1;
          } else if (located.grouped || located.points.length === 1) {
            const samPts = [
              ...located.points.map((p) => ({ x: p.x, y: p.y, label: 1 as const })),
              ...located.negativePoints.map((p) => ({ x: p.x, y: p.y, label: 0 as const })),
            ];
            const cands = await studio.segmentPrompt!({ points: samPts });
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            const best = pickBestCandidate(cands, located.points, located.negativePoints, 0.9);
            if (best) {
              const cm = candidateToContentMask(best, w, h);
              combined.set(cm.a);
              hits = 1;
            }
          } else {
            for (const pt of located.points) {
              const samPts = [
                { x: pt.x, y: pt.y, label: 1 as const },
                ...located.negativePoints.slice(0, 4).map((p) => ({ x: p.x, y: p.y, label: 0 as const })),
              ];
              const cands = await studio.segmentPrompt!({ points: samPts });
              if (signal.aborted) return { ok: false, summary: 'Aborted' };
              const best = pickBestCandidate(cands, [pt], located.negativePoints, 0.45);
              if (best) {
                const cm = candidateToContentMask(best, w, h);
                for (let i = 0; i < combined.length; i++) if (cm.a[i] > combined[i]) combined[i] = cm.a[i];
                hits++;
              }
            }
          }

          if (hits === 0 && !direct) {
            return { ok: false, summary: `The selection came back empty for "${target}"` };
          }

          cleanedMask = !hits ? null : denoiseNeuralMask({ w, h, a: combined }, located.points, located.negativePoints);
          studio.maskMethod = 'General object selection';
          studio.maskPreviews = [];
        }
        if (!painted && !vector && (located.method === 'hybrid' || located.method === 'pen')) {
          vector = cleanedMask ? combinePen(cleanedMask, plan, located) : direct;
        }
        if (vector) {
          cleanedMask = pathCoverage(vector.paths, w, h);
          studio.maskMethod = vector === direct ? 'Pen path' : 'Hybrid segmentation + Pen';
          const paths = vector.paths;
          aiCursor.clearTrail();
          await aiCursor.clickElement('[data-ai-tool="pen"]', 'Tracing editable edges', 145, signal, true);
          const count = paths.reduce((n, p) => n + p.nodes.length, 0);
          try {
            for (const path of paths) {
              aiCursor.clearTrail();
              for (const node of path.nodes) {
                if (signal.aborted || source !== studio.uploadedImageUrl)
                  return { ok: false, summary: 'Selection cancelled' };
                const pt = photoToScreen(node.x, node.y);
                if (!pt) continue;
                if (count < 60) await aiCursor.moveTo(pt[0], pt[1], Math.min(55, 900 / count), signal);
                aiCursor.addPolyVertex(pt[0], pt[1]);
              }
            }
          } finally {
            if (source === studio.uploadedImageUrl) studio.activeTool = 'select';
          }
        }
        if (repaint && !painted && cleanedMask && !located.panel) {
          const sure = located.boxes?.length ? cleanedMask : dropStrays(cleanedMask, located.points);
          painted = onlyPaint(sure, sure);
          if (painted) {
            cleanedMask = painted;
            vector = null;
            studio.maskMethod = 'Paint colour';
          }
        }
        maskedAt = performance.now();
        const label = located.label || target;
        // Drop specks and fill pinholes, without growing into look-alike surroundings
        if (signal.aborted) return { ok: false, summary: 'Selection cancelled' };
        if (!cleanedMask)
          return { ok: false, summary: "I couldn't isolate the panel cleanly. Select it on the canvas to refine it." };
        if (source !== studio.uploadedImageUrl) return { ok: false, summary: 'Photo changed' };
        if (
          !commitSelection(cleanedMask, 'new', label, {
            label,
            shortLabel: label,
            penPaths: vector?.paths,
            panelSelection: located.panel && !painted,
            panelTarget: located.panel ? target.toLowerCase() : undefined,
            panelBoundary: located.boundary,
            panelAnchors: located.panel ? [...located.points, ...located.negativePoints] : undefined,
          })
        )
          return { ok: false, summary: 'No usable foreground remained' };
        if (studio.selectedObjectId) objectPenPaths.delete(studio.selectedObjectId);
        const id = studio.selectedObjectId;
        await ensureOpenUIObjectControlsMounted(label, ctx.panelTint, signal);
        if (args.edit && typeof args.edit === 'object' && !located.panel) {
          if (signal.aborted || !id || studio.selectedObjectId !== id)
            return { ok: false, summary: 'Selection or request changed' };
          const { shadows, skinSmoothing, teethWhitening } = args.edit as Record<string, unknown>;
          return run('edit_selected_mask', { shadows, skinSmoothing, teethWhitening }, ctx);
        }
        if (!ctx.deferPanelReview && located.panel && !painted && !signal.aborted && !aiCursor.run?.keepEdges) {
          await reviewSelectedMask({
            signal: {
              get aborted() {
                return signal.aborted || !!aiCursor.run?.keepEdges;
              },
            },
          });
        }
        return {
          ok: true,
          summary: painted
            ? `Selected the paint of "${label}": every pixel of that colour there. Handles, glass and things in front are left out. Recolour it with edit_selected_mask.`
            : vector
              ? 'Selected ' +
                label +
                ' using ' +
                studio.maskMethod +
                '. Use edit_selected_mask to edit the selection. Inspect the mask before making corrections.'
              : located.panel
                ? 'Panel selected using image edges and point prompts. Apply the requested edit with edit_selected_mask. Do not automatically redraw, expand or cut this selection. Leave uncertain edges for the user to refine.'
                : `Selected "${label}" (${located.points.length} pos, ${located.negativePoints.length} neg points) and opened live OpenUI Object sliders. Apply the requested local adjustments using edit_selected_mask.`,
          focusHint: 'mask',
        };
      } finally {
        if (!signal.aborted) {
          const seconds = (ms: number) => (ms / 1000).toFixed(1) + 's';
          studio.maskTimings =
            'Location ' +
            seconds((locatedAt || performance.now()) - started) +
            (maskedAt ? ' / Local mask ' + seconds(maskedAt - locatedAt) : '');
        }
        studio.isSegmenting = false;
        aiCursor.clearTrail();
      }
    },
  },
};
