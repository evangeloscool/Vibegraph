/** Masks as pen paths. */
import { photoToScreen } from '../traceSurface';
import { editMaskPoints } from '../../selection/maskPoints';
import { studio } from '../../studio.svelte';
import { aiCursor } from '../aiCursor.svelte';
import { objectMask, maskDims } from '../../selection/classicSelect';
import {
  applyPathsToSceneObject,
  cutBezierHoleFromSceneObject,
  maskToBezierPaths,
  savedPenPaths,
} from '../../selection/maskToPenPath';
import { segmentPoint, splitSegment, type PathNode, type SubPath } from '../../layers/shapes';
import { snapMaskToEdges } from '../maskTools';
import type { ToolGroup } from './types';

export const penTools: ToolGroup = {
  convert_mask_to_pen_path: {
    about: `Turns the selected mask into pen points. snap:true also pulls its outline onto the photo's edges: the way to make a rough or wobbly click-select mask of something hard-edged exact.`,
    args: `{ snap?: boolean, openForUser?: boolean }`,
    async run(args, ctx) {
      const { signal } = ctx;
      const sel = studio.selectedObject;
      if (!sel || !sel.maskDataUrl) {
        return { ok: false, summary: 'No active mask selection to convert to Pen Path' };
      }
      await aiCursor.clickElement(
        '[data-ai-tool="pen"]',
        'Converting mask to Cubic Bezier Pen Path…',
        240,
        signal,
        true,
      );
      if (signal.aborted) return { ok: false, summary: 'Aborted' };

      const { w, h } = maskDims();
      const currentMask = objectMask(sel, w, h);
      if (!currentMask) return { ok: false, summary: 'Selection pixels unavailable' };
      let paths = savedPenPaths(sel) ?? maskToBezierPaths(currentMask);
      let note = '';
      if (args.snap && paths.length) {
        const snapped = await snapMaskToEdges(sel, paths);
        if (signal.aborted || studio.selectedObjectId !== sel.id) return { ok: false, summary: 'Selection changed' };
        if (snapped) ({ paths, note } = snapped);
        else note = 'Its outline was not pulled onto the edges: they are too unclear or too far away.';
      }
      if (paths.length === 0) return { ok: false, summary: 'Could not vectorize mask contour' };

      aiCursor.clearTrail();
      for (const node of paths[0].nodes.slice(0, 14)) {
        if (signal.aborted) break;
        const sp = photoToScreen(node.x, node.y);
        if (sp) aiCursor.addPolyVertex(sp[0], sp[1]);
      }
      await aiCursor.wait(100, signal);
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      aiCursor.clearTrail();

      applyPathsToSceneObject(sel, paths, `Vector Pen Mask · ${sel.shortLabel}`);
      if (args.openForUser) {
        editMaskPoints(studio.selectedObject);
      } else {
        studio.activeTool = 'select';
      }
      const totalNodes = paths.reduce((acc, p) => acc + p.nodes.length, 0);
      return {
        ok: true,
        summary: `"${sel.shortLabel}" now has ${totalNodes} pen points on ${paths.length} outline(s). ${note}`.trim(),
        focusHint: 'mask',
      };
    },
  },

  edit_pen_mask_nodes: {
    about: `Corrects single pen points, numbered "subPath:index" in IMAGE 2.`,
    args: `{ ops: [{ op: "move"|"insert"|"delete", subPath: number, index: number, x?, y?, corner?: boolean }], frame?: "view" }`,
    notes: `insert puts a new point after the given index. Later ops see the numbering left by earlier ones.`,
    async run(args, ctx) {
      const { signal } = ctx;
      const sel = studio.selectedObject;
      if (!sel || !sel.maskDataUrl) {
        return { ok: false, summary: 'No active mask selection to edit Pen nodes on' };
      }
      const rawOps = Array.isArray(args.ops) ? args.ops : [];
      if (rawOps.length === 0) return { ok: false, summary: 'Provide ops: [{ op, subPath, index, x?, y? }]' };

      const { w, h } = maskDims();
      const currentMask = objectMask(sel, w, h);
      if (!currentMask) return { ok: false, summary: 'Selection pixels unavailable' };
      const basePaths = savedPenPaths(sel) ?? maskToBezierPaths(currentMask);
      if (basePaths.length === 0) return { ok: false, summary: 'No vector Pen Path available for active mask' };

      await aiCursor.clickElement(
        '[data-ai-tool="pen"]',
        String(args.reason || 'Sculpting Bezier Pen nodes…'),
        230,
        signal,
        true,
      );
      if (signal.aborted) return { ok: false, summary: 'Aborted' };

      const paths: SubPath[] = basePaths.map((sp) => ({
        closed: sp.closed,
        nodes: sp.nodes.map((n) => ({ ...n })),
      }));

      aiCursor.clearTrail();
      for (const n of paths[0].nodes) {
        const sp = photoToScreen(n.x, n.y);
        if (sp) aiCursor.addPolyVertex(sp[0], sp[1]);
      }

      let appliedOps = 0;
      const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

      // Handles for one point, from its neighbours. The neighbours keep theirs: they already fit the edge.
      const recomputeHandles = (nodes: PathNode[], idx: number) => {
        const n = nodes.length;
        const cur = nodes[idx],
          prev = nodes[(idx - 1 + n) % n],
          next = nodes[(idx + 1) % n];
        const len = Math.hypot(next.x - prev.x, next.y - prev.y) || 1;
        const ux = (next.x - prev.x) / len,
          uy = (next.y - prev.y) / len;
        const d1 = Math.hypot(prev.x - cur.x, prev.y - cur.y) / 3,
          d2 = Math.hypot(next.x - cur.x, next.y - cur.y) / 3;
        Object.assign(cur, {
          smooth: true,
          ix: cur.x - ux * d1,
          iy: cur.y - uy * d1,
          ox: cur.x + ux * d2,
          oy: cur.y + uy * d2,
        });
      };
      /** `corner` (or the older `smooth`) when the op gives it. */
      const bend = (o: object): boolean | undefined => {
        const { corner, smooth } = o as { corner?: unknown; smooth?: unknown };
        return corner !== undefined ? !corner : smooth !== undefined ? Boolean(smooth) : undefined;
      };
      const sharpen = (n: PathNode) => {
        delete n.ix;
        delete n.iy;
        delete n.ox;
        delete n.oy;
        delete n.smooth;
      };

      for (const rawOp of rawOps.slice(0, 8)) {
        if (signal.aborted) break;
        if (!rawOp || typeof rawOp !== 'object') continue;
        const op = String((rawOp as { op?: unknown }).op ?? '');
        const spIdx = Number((rawOp as { subPath?: unknown }).subPath ?? 0);
        if (!Number.isInteger(spIdx) || !paths[spIdx]) continue;
        const nodes = paths[spIdx].nodes;
        const idx = Math.round(Number((rawOp as { index?: unknown }).index ?? -1));

        if (op === 'move' && idx >= 0 && idx < nodes.length) {
          const nx = clamp01(Number((rawOp as { x?: unknown }).x));
          const ny = clamp01(Number((rawOp as { y?: unknown }).y));
          if (!Number.isFinite(nx) || !Number.isFinite(ny)) continue;
          const fromPt = photoToScreen(nodes[idx].x, nodes[idx].y);
          const toPt = photoToScreen(nx, ny);
          if (fromPt && toPt) {
            await aiCursor.moveTo(fromPt[0], fromPt[1], 160, signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            aiCursor.dragging = true;
            aiCursor.setThought(`Dragging Pen node ${spIdx}:${idx}…`);
            await aiCursor.moveTo(toPt[0], toPt[1], 240, signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            aiCursor.dragging = false;
          }
          const dx = nx - nodes[idx].x;
          const dy = ny - nodes[idx].y;
          nodes[idx].x = nx;
          nodes[idx].y = ny;
          if (nodes[idx].ix !== undefined) nodes[idx].ix! += dx;
          if (nodes[idx].iy !== undefined) nodes[idx].iy! += dy;
          if (nodes[idx].ox !== undefined) nodes[idx].ox! += dx;
          if (nodes[idx].oy !== undefined) nodes[idx].oy! += dy;
          if (bend(rawOp) === false) sharpen(nodes[idx]);
          else if (bend(rawOp) && !nodes[idx].smooth) recomputeHandles(nodes, idx);
          applyPathsToSceneObject(sel, paths, `Pen Move ${spIdx}:${idx}`);
          appliedOps++;
        } else if (op === 'insert' && idx >= 0 && idx < nodes.length) {
          const nx = clamp01(Number((rawOp as { x?: unknown }).x));
          const ny = clamp01(Number((rawOp as { y?: unknown }).y));
          if (!Number.isFinite(nx) || !Number.isFinite(ny)) continue;
          const toPt = photoToScreen(nx, ny);
          if (toPt) {
            await aiCursor.moveTo(toPt[0], toPt[1], 180, signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            aiCursor.addClickMark(toPt[0], toPt[1], 'pos');
            await aiCursor.pulseClick(signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
          }
          // split where the curve passes closest, then drag the new point into place: the rest keeps its shape
          let t = 0.5,
            near = Infinity;
          for (let k = 1; k < 40; k++) {
            const [px, py] = segmentPoint(paths[spIdx], idx, k / 40);
            const d = Math.hypot(px - nx, py - ny);
            if (d < near) {
              near = d;
              t = k / 40;
            }
          }
          paths[spIdx] = splitSegment(paths[spIdx], idx, t);
          const added = paths[spIdx].nodes[idx + 1];
          const mx = nx - added.x,
            my = ny - added.y;
          added.x = nx;
          added.y = ny;
          if (bend(rawOp) === false) sharpen(added);
          else if (added.ix == null) {
            if (bend(rawOp)) recomputeHandles(paths[spIdx].nodes, idx + 1);
          } else {
            added.ix += mx;
            added.iy! += my;
            added.ox! += mx;
            added.oy! += my;
          }
          applyPathsToSceneObject(sel, paths, `Pen Insert ${spIdx}:${idx}`);
          appliedOps++;
        } else if (op === 'delete' && idx >= 0 && idx < nodes.length && nodes.length > 3) {
          const fromPt = photoToScreen(nodes[idx].x, nodes[idx].y);
          if (fromPt) {
            await aiCursor.moveTo(fromPt[0], fromPt[1], 160, signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            aiCursor.addClickMark(fromPt[0], fromPt[1], 'neg');
            await aiCursor.pulseClick(signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
          }
          nodes.splice(idx, 1);
          // the two neighbours now share one longer curve: stretch their handles to match
          const a = nodes[(idx - 1 + nodes.length) % nodes.length],
            b = nodes[idx % nodes.length];
          const third = Math.hypot(a.x - b.x, a.y - b.y) / 3;
          const reach = (hx: number, hy: number) => third / (Math.hypot(hx, hy) || third);
          if (a.ox != null && a.oy != null) {
            const k = reach(a.ox - a.x, a.oy - a.y);
            a.ox = a.x + (a.ox - a.x) * k;
            a.oy = a.y + (a.oy - a.y) * k;
          }
          if (b.ix != null && b.iy != null) {
            const k = reach(b.ix - b.x, b.iy - b.y);
            b.ix = b.x + (b.ix - b.x) * k;
            b.iy = b.y + (b.iy - b.y) * k;
          }
          applyPathsToSceneObject(sel, paths, `Pen Delete ${spIdx}:${idx}`);
          appliedOps++;
        }
      }

      aiCursor.clearTrail();
      studio.activeTool = 'select';
      if (appliedOps === 0) {
        return { ok: false, summary: 'No valid Pen node edits were applied' };
      }
      return {
        ok: true,
        summary: `Refined ${appliedOps} Bezier Pen node(s) live on "${sel.label}" and updated vector mask cleanly`,
        focusHint: 'mask',
      };
    },
  },

  cut_pen_hole: {
    about: `Cuts a clean opening (window, windscreen, headlight, grille) out of the mask from 4-12 ordered outline points.`,
    args: `{ points: [{ x, y }], smooth?: boolean, reason?: string, frame?: "view" }`,
    async run(args, ctx) {
      const { signal } = ctx;
      const sel = studio.selectedObject;
      if (!sel || !sel.maskDataUrl) {
        return { ok: false, summary: 'No active mask selection to cut a Pen hole from' };
      }
      const rawPts = Array.isArray(args.points) ? args.points : [];
      const pts = rawPts
        .map((p) => ({
          x: Math.max(0.005, Math.min(0.995, Number((p as { x?: unknown }).x))),
          y: Math.max(0.005, Math.min(0.995, Number((p as { y?: unknown }).y))),
        }))
        .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
        .slice(0, 12);
      if (pts.length < 3) {
        return { ok: false, summary: 'Provide at least 3 ordered {x, y} corner points tracing the hole to cut' };
      }

      await aiCursor.clickElement(
        '[data-ai-tool="pen"]',
        String(args.reason || 'Cutting clean Pen hole…'),
        220,
        signal,
        true,
      );
      if (signal.aborted) return { ok: false, summary: 'Aborted' };

      aiCursor.clearTrail();
      for (const pt of [...pts, pts[0]]) {
        if (signal.aborted) break;
        const sp = photoToScreen(pt.x, pt.y);
        if (sp) {
          await aiCursor.moveTo(sp[0], sp[1], 110, signal);
          if (signal.aborted) return { ok: false, summary: 'Aborted' };
          aiCursor.addPolyVertex(sp[0], sp[1]);
          await aiCursor.pulseClick(signal);
          if (signal.aborted) return { ok: false, summary: 'Aborted' };
        }
      }
      aiCursor.clearTrail();
      studio.activeTool = 'select';
      if (signal.aborted) return { ok: false, summary: 'Aborted' };

      const ok = await cutBezierHoleFromSceneObject(
        sel,
        pts,
        args.smooth !== false,
        String(args.reason || 'Pen cutout hole'),
      );
      if (!ok) {
        return { ok: false, summary: 'No masked pixels inside that polygon to cut out' };
      }
      return {
        ok: true,
        summary: `Cut pixel-snapped rounded Pen cutout ("${String(args.reason || 'bleed')}") from "${sel.label}" mask`,
        focusHint: 'mask',
      };
    },
  },
};
