<script lang="ts">
  /**
   * Shape tool (U) and pen tool (P).
   *  Shape: drag to draw (Shift = square / circle / 45° line, Alt = from the centre). Click a shape
   *         layer to pick it, drag it to move it.
   *  Pen:   click for corners, drag for curves; click the first point to close, Enter / Esc to stop,
   *         Backspace removes the last point. Shift starts another outline in the selected shape
   *         (holes). In Selection mode the closed path becomes a selection instead of a layer.
   *  Both:  the selected shape's points can be dragged; drag a handle to bend (Alt = break the
   *         pair); click a line between points (pen) to add one; Alt+click a point to remove it;
   *         double-click a point to switch corner ↔ smooth; Delete removes the selected point.
   */
  import { onDestroy, untrack } from 'svelte';
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio, type StudioLayer } from '../../studio.svelte';
  import { photoSpace } from '../../canvas/photoSpace.svelte';
  import { snapPoint, snapBox, clearSnapLines } from '../../canvas/snapping';
  import {
    cloneShape,
    hitShape,
    mapPaths,
    segmentPoint,
    shapeBounds,
    shapePaths,
    splitSegment,
    toPathShape,
    toSvgD,
    SHAPE_LABEL,
    type PathNode,
    type ShapeSpec,
    type SubPath,
  } from '../../layers/shapes';
  import type { Pt } from '../../layers/freeTransform';
  import { pathCoverage } from '../../selection/maskPoints';
  import { commitSelection, maskDims, nextMaskName } from '../../selection/classicSelect';

  let svgEl = $state<SVGSVGElement | null>(null);
  let tool = $derived(studio.activeTool as 'shape' | 'pen');
  let layer = $derived(studio.activeLayer?.kind === 'shape' && studio.activeLayer.shape ? studio.activeLayer : null);
  let cr = $derived(studio.contentRect);
  let imgW = $derived(Math.max(1, studio.imageDimensions.width));
  let imgH = $derived(Math.max(1, studio.imageDimensions.height));

  const space = photoSpace();
  const disp = (p: Pt): Pt => space.toStage(p[0], p[1]);
  const stagePt = (e: PointerEvent | MouseEvent) => space.pointer(e, svgEl!);
  const toPhoto = (e: PointerEvent | MouseEvent) => space.pointerOnPhoto(e, svgEl!);
  /** Stage pixels per screen pixel (hit sizes stay the same when zoomed). */
  function k(): number {
    const r = svgEl?.getBoundingClientRect();
    return r && r.width > 0 ? STAGE_W / r.width : 1;
  }
  const snap = (p: Pt, e: PointerEvent, skip: string[] = []): Pt =>
    studio.snapEnabled ? snapPoint(p[0], p[1], { off: e.ctrlKey, skip }) : p;

  // A moved / rotated shape gets its transform put into its points, so its points show where it is.
  $effect(() => {
    const l = layer;
    if (l?.transform) untrack(() => studio.settleShapeLayer(l.id));
  });

  // ---- the path being drawn with the pen ----
  /** Shape mode: layer + outline index. Selection mode: the path lives here (`selPath`). */
  let drawing = $state<{ id: string | null; sp: number; fresh: boolean } | null>(null);
  let selPath = $state<SubPath | null>(null);
  let hover = $state<Pt | null>(null);
  let sel = $state<{ sp: number; i: number } | null>(null);

  type Drag =
    | { type: 'new'; id: string; start: Pt; moved: boolean }
    | { type: 'move'; id: string; start: Pt; s0: ShapeSpec; moved: boolean }
    | { type: 'anchor'; id: string; sp: number; i: number; start: Pt; s0: ShapeSpec; moved: boolean }
    | { type: 'handle'; id: string; sp: number; i: number; which: 'in' | 'out'; s0: ShapeSpec; moved: boolean }
    | { type: 'pen'; start: Pt; moved: boolean };
  let drag: Drag | null = null;

  function current(id: string): StudioLayer | undefined {
    return studio.layers.find((l) => l.id === id);
  }
  function setShape(id: string, s: ShapeSpec) {
    studio.setLayerShape(id, s);
  }
  /** The selected shape as editable paths (a live shape becomes a path the moment a point moves). */
  function editablePaths(s: ShapeSpec): ShapeSpec {
    return toPathShape(s, imgW, imgH);
  }

  function styleSpec(): Omit<ShapeSpec, 'kind'> {
    const t = studio.shapeTool;
    return {
      fill: t.fill,
      fillOn: t.fillOn,
      stroke: t.stroke,
      strokeOn: t.strokeOn,
      strokeWidth: t.strokeWidth,
      dash: t.dash,
      radius: t.radius,
      sides: t.sides,
      inner: t.inner,
    };
  }

  // ---- what's under the pointer ----
  let shownPaths = $derived.by((): SubPath[] => {
    if (drawing && drawing.id === null) return selPath ? [selPath] : [];
    return layer?.shape ? shapePaths(layer.shape, imgW, imgH) : [];
  });
  function hitNode(p: Pt, paths: SubPath[]): { sp: number; i: number } | null {
    const tol = 7 * k();
    for (let s = 0; s < paths.length; s++)
      for (let i = 0; i < paths[s].nodes.length; i++) {
        const n = paths[s].nodes[i];
        const d = disp([n.x, n.y]);
        if (Math.hypot(d[0] - p[0], d[1] - p[1]) <= tol) return { sp: s, i };
      }
    return null;
  }
  function hitHandle(p: Pt, paths: SubPath[]): { sp: number; i: number; which: 'in' | 'out' } | null {
    if (!sel) return null;
    const tol = 6 * k();
    // handles of the selected point and its neighbours
    const sp = paths[sel.sp];
    if (!sp) return null;
    const near = [sel.i - 1, sel.i, sel.i + 1]
      .map((i) => (sp.closed ? (i + sp.nodes.length) % sp.nodes.length : i))
      .filter((i) => i >= 0 && i < sp.nodes.length);
    for (const i of near) {
      const n = sp.nodes[i];
      for (const which of ['in', 'out'] as const) {
        const hx = which === 'in' ? n.ix : n.ox;
        const hy = which === 'in' ? n.iy : n.oy;
        if (hx == null || hy == null) continue;
        const d = disp([hx, hy]);
        if (Math.hypot(d[0] - p[0], d[1] - p[1]) <= tol) return { sp: sel.sp, i, which };
      }
    }
    return null;
  }
  function hitSegment(p: Pt, paths: SubPath[]): { sp: number; i: number; t: number } | null {
    const tol = 6 * k();
    let best: { sp: number; i: number; t: number; d: number } | null = null;
    for (let s = 0; s < paths.length; s++) {
      const sp = paths[s];
      const segs = sp.closed ? sp.nodes.length : sp.nodes.length - 1;
      for (let i = 0; i < segs; i++)
        for (let j = 1; j < 24; j++) {
          const t = j / 24;
          const d0 = disp(segmentPoint(sp, i, t));
          const d = Math.hypot(d0[0] - p[0], d0[1] - p[1]);
          if (d <= tol && (!best || d < best.d)) best = { sp: s, i, t, d };
        }
    }
    return best;
  }
  /** Topmost visible shape layer under the photo point. */
  function hitLayer(u: number, v: number): StudioLayer | null {
    for (let i = studio.layers.length - 1; i >= 0; i--) {
      const l = studio.layers[i];
      if (l.kind !== 'shape' || !l.shape || l.visible === false || l.transform?.mesh) continue;
      const s = l.transform ? (studio.settleShapeLayer(l.id), current(l.id)?.shape) : l.shape;
      if (s && hitShape(s, u, v, imgW, imgH, 5 * k() * (imgW / Math.max(1, cr.w * STAGE_W))))
        return current(l.id) ?? null;
    }
    return null;
  }

  function capture(e: PointerEvent) {
    try {
      svgEl?.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or gone */
    }
  }

  // ---- pointer ----
  function down(e: PointerEvent) {
    if (e.button !== 0 || !studio.hasImage) return;
    e.stopPropagation();
    e.preventDefault();
    const sp = stagePt(e);
    const raw = toPhoto(e);
    capture(e);

    if (tool === 'pen' && drawing) return penAdd(e, raw);

    // editing the selected shape's points
    if (layer?.shape && !drawing) {
      const paths = shapePaths(layer.shape, imgW, imgH);
      const h = hitHandle(sp, paths);
      if (h) {
        drag = {
          type: 'handle',
          id: layer.id,
          sp: h.sp,
          i: h.i,
          which: h.which,
          s0: editablePaths(layer.shape),
          moved: false,
        };
        return;
      }
      const n = hitNode(sp, paths);
      if (n) {
        if (e.altKey) return removeNode(layer, n.sp, n.i);
        sel = n;
        drag = {
          type: 'anchor',
          id: layer.id,
          sp: n.sp,
          i: n.i,
          start: raw,
          s0: editablePaths(layer.shape),
          moved: false,
        };
        return;
      }
      if (tool === 'pen') {
        const seg = hitSegment(sp, paths);
        if (seg) {
          const s = editablePaths(layer.shape);
          const ps = (s.paths ?? []).map((x, idx) => (idx === seg.sp ? splitSegment(x, seg.i, seg.t) : x));
          setShape(layer.id, { ...s, paths: ps });
          studio.pushSnapshot('Add point');
          sel = { sp: seg.sp, i: seg.i + 1 };
          drag = {
            type: 'anchor',
            id: layer.id,
            sp: seg.sp,
            i: seg.i + 1,
            start: raw,
            s0: { ...s, paths: ps },
            moved: false,
          };
          return;
        }
        if (e.shiftKey) {
          // another outline in this shape (a hole, with the even-odd fill)
          const s = editablePaths(layer.shape);
          const p = snap(raw, e, [layer.id]);
          const ps = [...(s.paths ?? []), { closed: false, nodes: [{ x: p[0], y: p[1] }] }];
          setShape(layer.id, { ...s, paths: ps });
          drawing = { id: layer.id, sp: ps.length - 1, fresh: false };
          sel = { sp: ps.length - 1, i: 0 };
          drag = { type: 'pen', start: p, moved: false };
          return;
        }
      }
    }

    if (tool === 'pen') return penStart(e, raw);

    // shape tool: pick / move a shape, or draw a new one
    const hit = hitLayer(raw[0], raw[1]);
    if (hit?.shape) {
      studio.activeLayerId = hit.id;
      studio.selectedLayerIds = [hit.id];
      sel = null;
      drag = { type: 'move', id: hit.id, start: raw, s0: cloneShape(hit.shape), moved: false };
      return;
    }
    const p = snap(raw, e);
    const t = studio.shapeTool;
    const spec: ShapeSpec = { ...styleSpec(), kind: t.kind, geom: { x0: p[0], y0: p[1], x1: p[0], y1: p[1] } };
    const created = studio.addShapeLayer(spec, { snapshot: false });
    sel = null;
    drag = { type: 'new', id: created.id, start: p, moved: false };
  }

  function move(e: PointerEvent) {
    const raw = toPhoto(e);
    if (!drag) {
      hover = tool === 'pen' && drawing ? (e.shiftKey ? angleStep(raw) : raw) : null;
      return;
    }
    drag.moved = true;
    if (drag.type === 'new') {
      const l = current(drag.id);
      if (!l?.shape?.geom) return;
      let p = snap(raw, e, [drag.id]);
      const a = drag.start;
      const kind = l.shape.kind;
      if (e.shiftKey) {
        if (kind === 'line' || kind === 'arrow') p = angleFrom(a, p);
        else {
          // square / circle in pixels
          const dx = (p[0] - a[0]) * imgW,
            dy = (p[1] - a[1]) * imgH;
          const m = Math.max(Math.abs(dx), Math.abs(dy));
          p = [a[0] + ((Math.sign(dx) || 1) * m) / imgW, a[1] + ((Math.sign(dy) || 1) * m) / imgH];
        }
      }
      const g =
        e.altKey && kind !== 'line' && kind !== 'arrow'
          ? { x0: 2 * a[0] - p[0], y0: 2 * a[1] - p[1], x1: p[0], y1: p[1] }
          : { x0: a[0], y0: a[1], x1: p[0], y1: p[1] };
      setShape(drag.id, { ...l.shape, geom: g });
    } else if (drag.type === 'move') {
      let dx = raw[0] - drag.start[0],
        dy = raw[1] - drag.start[1];
      if (e.shiftKey) Math.abs(dx * imgW) > Math.abs(dy * imgH) ? (dy = 0) : (dx = 0);
      const b0 = shapeBounds(drag.s0, imgW, imgH);
      if (studio.snapEnabled && !e.ctrlKey) {
        const [sx, sy] = snapBox({ ...b0, x: b0.x + dx, y: b0.y + dy }, { skip: [drag.id] });
        dx += sx;
        dy += sy;
      }
      setShape(drag.id, translate(drag.s0, dx, dy));
    } else if (drag.type === 'anchor') {
      const s0 = drag.s0;
      const n0 = s0.paths![drag.sp].nodes[drag.i];
      // snap the point itself, not the place it was grabbed
      const p = snap([n0.x + raw[0] - drag.start[0], n0.y + raw[1] - drag.start[1]], e, [drag.id]);
      const dx = p[0] - n0.x,
        dy = p[1] - n0.y;
      const { sp: dsp, i: di } = drag;
      const ps = s0.paths!.map((sp, si) =>
        si !== dsp ? sp : { closed: sp.closed, nodes: sp.nodes.map((n, i) => (i === di ? shiftNode(n, dx, dy) : n)) },
      );
      setShape(drag.id, { ...s0, paths: ps });
    } else if (drag.type === 'handle') {
      const s0 = drag.s0;
      const p = raw;
      const { sp: si, i, which } = drag;
      const ps = s0.paths!.map((sp, idx) => {
        if (idx !== si) return sp;
        return {
          closed: sp.closed,
          nodes: sp.nodes.map((n, j) => {
            if (j !== i) return n;
            const out: PathNode = { ...n };
            if (which === 'in') {
              out.ix = p[0];
              out.iy = p[1];
            } else {
              out.ox = p[0];
              out.oy = p[1];
            }
            if (e.altKey) out.smooth = false;
            else if (n.smooth) {
              // keep the other handle in line, at its own length (in pixels)
              const ox = which === 'in' ? n.ox : n.ix,
                oy = which === 'in' ? n.oy : n.iy;
              if (ox != null && oy != null) {
                const len = Math.hypot((ox - n.x) * imgW, (oy - n.y) * imgH);
                const vx = (n.x - p[0]) * imgW,
                  vy = (n.y - p[1]) * imgH;
                const vl = Math.hypot(vx, vy) || 1;
                const nx = n.x + ((vx / vl) * len) / imgW,
                  ny = n.y + ((vy / vl) * len) / imgH;
                if (which === 'in') {
                  out.ox = nx;
                  out.oy = ny;
                } else {
                  out.ix = nx;
                  out.iy = ny;
                }
              }
            }
            return out;
          }),
        };
      });
      setShape(drag.id, { ...s0, paths: ps });
    } else if (drag.type === 'pen') {
      // dragging out the curve of the point just placed
      const p = raw;
      const a = drag.start;
      const far = Math.hypot((p[0] - a[0]) * imgW, (p[1] - a[1]) * imgH) > 2;
      editDrawn(
        (n) => (far ? { ...n, ox: p[0], oy: p[1], ix: 2 * n.x - p[0], iy: 2 * n.y - p[1], smooth: true } : n),
        'last',
      );
      hover = null;
    }
  }

  function up() {
    clearSnapLines();
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.type === 'new') {
      const l = current(d.id);
      const g = l?.shape?.geom;
      const tiny = !g || (Math.abs(g.x1 - g.x0) * imgW < 3 && Math.abs(g.y1 - g.y0) * imgH < 3);
      if (tiny) {
        // a click, not a drag: nothing to keep
        studio.layers = studio.layers.filter((x) => x.id !== d.id);
        studio.activeLayerId = studio.layers[studio.layers.length - 1]?.id ?? null;
        studio.selectedLayerIds = [];
        return;
      }
      studio.pushSnapshot(`New ${SHAPE_LABEL[l!.shape!.kind].toLowerCase()}`);
    } else if (d.type === 'move') {
      if (d.moved) studio.pushSnapshot('Move shape');
    } else if (d.type === 'anchor' || d.type === 'handle') {
      if (d.moved) studio.pushSnapshot('Edit path');
    }
  }

  function dbl(e: MouseEvent) {
    if (!layer?.shape || drawing) return;
    const n = hitNode(stagePt(e), shapePaths(layer.shape, imgW, imgH));
    if (!n) return;
    // corner ↔ smooth
    const s = editablePaths(layer.shape);
    const sp = s.paths![n.sp];
    const node = sp.nodes[n.i];
    let next: PathNode;
    if (node.ix != null || node.ox != null) next = { x: node.x, y: node.y };
    else {
      const len = sp.nodes.length;
      const prev = sp.nodes[(n.i - 1 + len) % len];
      const nxt = sp.nodes[(n.i + 1) % len];
      const vx = (nxt.x - prev.x) / 6,
        vy = (nxt.y - prev.y) / 6;
      next = { x: node.x, y: node.y, ix: node.x - vx, iy: node.y - vy, ox: node.x + vx, oy: node.y + vy, smooth: true };
    }
    const ps = s.paths!.map((x, i) =>
      i !== n.sp ? x : { closed: x.closed, nodes: x.nodes.map((m, j) => (j === n.i ? next : m)) },
    );
    setShape(layer.id, { ...s, paths: ps });
    studio.pushSnapshot(next.smooth ? 'Smooth point' : 'Corner point');
  }

  // ---- pen ----
  function penStart(e: PointerEvent, raw: Pt) {
    const p = snap(raw, e);
    const first: SubPath = { closed: false, nodes: [{ x: p[0], y: p[1] }] };
    if (studio.shapeTool.penMode === 'selection') {
      selPath = first;
      drawing = { id: null, sp: 0, fresh: true };
    } else {
      const created = studio.addShapeLayer(
        { ...styleSpec(), kind: 'path', paths: [first] },
        { snapshot: false, name: `Path ${studio.layers.filter((l) => l.kind === 'shape').length + 1}` },
      );
      drawing = { id: created.id, sp: 0, fresh: true };
    }
    sel = { sp: 0, i: 0 };
    drag = { type: 'pen', start: p, moved: false };
  }

  function drawnPath(): SubPath | null {
    if (!drawing) return null;
    if (drawing.id === null) return selPath;
    return current(drawing.id)?.shape?.paths?.[drawing.sp] ?? null;
  }
  function setDrawn(sp: SubPath) {
    if (!drawing) return;
    if (drawing.id === null) {
      selPath = sp;
      return;
    }
    const l = current(drawing.id);
    if (!l?.shape) return;
    const ps = (l.shape.paths ?? []).map((x, i) => (i === drawing!.sp ? sp : x));
    setShape(l.id, { ...l.shape, paths: ps });
  }
  function editDrawn(f: (n: PathNode) => PathNode, which: 'last') {
    const sp = drawnPath();
    if (!sp?.nodes.length || which !== 'last') return;
    const nodes = sp.nodes.map((n, i) => (i === sp.nodes.length - 1 ? f(n) : n));
    setDrawn({ ...sp, nodes });
  }

  function penAdd(e: PointerEvent, raw: Pt) {
    const sp = drawnPath();
    if (!sp) return;
    const f = sp.nodes[0];
    const fd = disp([f.x, f.y]);
    const at = stagePt(e);
    if (sp.nodes.length >= 2 && Math.hypot(fd[0] - at[0], fd[1] - at[1]) <= 8 * k()) {
      setDrawn({ ...sp, closed: true });
      return finishPen();
    }
    const p = e.shiftKey ? angleStep(raw) : snap(raw, e, drawing?.id ? [drawing.id] : []);
    setDrawn({ ...sp, nodes: [...sp.nodes, { x: p[0], y: p[1] }] });
    sel = { sp: drawing!.sp, i: sp.nodes.length };
    drag = { type: 'pen', start: p, moved: false };
  }

  /** Shift with the pen: the next point in 45° steps from the last one. */
  function angleStep(raw: Pt): Pt {
    const sp = drawnPath();
    const last = sp?.nodes[sp.nodes.length - 1];
    return last ? angleFrom([last.x, last.y], raw) : raw;
  }
  function angleFrom(a: Pt, p: Pt): Pt {
    const dx = (p[0] - a[0]) * imgW,
      dy = (p[1] - a[1]) * imgH;
    const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const d = Math.hypot(dx, dy);
    return [a[0] + (Math.cos(ang) * d) / imgW, a[1] + (Math.sin(ang) * d) / imgH];
  }

  function finishPen() {
    const dr = drawing;
    if (!dr) return;
    drawing = null;
    hover = null;
    const sp = dr.id === null ? selPath : current(dr.id)?.shape?.paths?.[dr.sp];
    if (dr.id === null) {
      selPath = null;
      if (sp && sp.nodes.length >= 3) pathToSelection({ ...sp, closed: true });
      else if (sp && sp.nodes.length) studio.showToast('A selection needs at least 3 points', 'info', 1400);
      return;
    }
    const l = current(dr.id);
    if (!l?.shape) return;
    if (!sp || sp.nodes.length < 2) {
      // a single point draws nothing
      const rest = (l.shape.paths ?? []).filter((_, i) => i !== dr.sp);
      if (!rest.length) {
        studio.layers = studio.layers.filter((x) => x.id !== l.id);
        studio.activeLayerId = studio.layers[studio.layers.length - 1]?.id ?? null;
        studio.selectedLayerIds = [];
      } else setShape(l.id, { ...l.shape, paths: rest });
      sel = null;
      return;
    }
    studio.pushSnapshot(dr.fresh ? 'Pen path' : 'Add outline');
  }

  function pathToSelection(sp: SubPath) {
    const { w, h } = maskDims();
    const fresh = studio.selectOp === 'new' || !studio.selectedObject?.maskDataUrl;
    const name = nextMaskName('Pen');
    commitSelection(
      pathCoverage([sp], w, h),
      fresh ? 'new' : studio.selectOp,
      'Pen',
      fresh ? { penPaths: [sp], savedMask: true, label: name, shortLabel: name } : undefined,
    );
  }

  function removeNode(l: StudioLayer, si: number, i: number) {
    const s = editablePaths(l.shape!);
    const paths = (s.paths ?? [])
      .map((sp, idx) => (idx !== si ? sp : { ...sp, nodes: sp.nodes.filter((_, j) => j !== i) }))
      .filter((sp) => sp.nodes.length >= 2);
    sel = null;
    if (!paths.length) {
      studio.deleteLayer(l.id);
      return;
    }
    paths.forEach((sp) => {
      if (sp.nodes.length < 3) sp.closed = false;
    });
    setShape(l.id, { ...s, paths });
    studio.pushSnapshot('Delete point');
  }

  // ---- helpers ----
  function shiftNode(n: PathNode, dx: number, dy: number): PathNode {
    const out: PathNode = { ...n, x: n.x + dx, y: n.y + dy };
    if (n.ix != null) {
      out.ix = n.ix + dx;
      out.iy = n.iy! + dy;
    }
    if (n.ox != null) {
      out.ox = n.ox + dx;
      out.oy = n.oy! + dy;
    }
    return out;
  }
  function translate(s: ShapeSpec, dx: number, dy: number): ShapeSpec {
    if (s.geom)
      return {
        ...cloneShape(s),
        geom: { x0: s.geom.x0 + dx, y0: s.geom.y0 + dy, x1: s.geom.x1 + dx, y1: s.geom.y1 + dy },
      };
    return { ...cloneShape(s), paths: mapPaths(s.paths ?? [], ([u, v]) => [u + dx, v + dy]) };
  }

  function onKey(e: KeyboardEvent) {
    const tg = e.target as HTMLElement | null;
    if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.tagName === 'SELECT' || tg.isContentEditable))
      return;
    if (e.key === 'Enter' || e.key === 'Escape') {
      if (drawing) {
        e.preventDefault();
        finishPen();
      } else if (e.key === 'Escape') sel = null;
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      if (drawing) {
        e.preventDefault();
        const sp = drawnPath();
        if (!sp) return;
        if (sp.nodes.length <= 1) {
          setDrawn({ ...sp, nodes: [] });
          finishPen();
        } else setDrawn({ ...sp, nodes: sp.nodes.slice(0, -1) });
      } else if (sel && layer) {
        e.preventDefault();
        removeNode(layer, sel.sp, sel.i);
      }
    }
  }

  /** Toolbar "Make selection" for a pen path still being drawn (selection mode closes it). */
  studio.finishPenPath = () => finishPen();
  $effect(() => {
    studio.drawingOutline = !!drawing;
  });
  onDestroy(() => {
    if (drawing) finishPen();
    studio.drawingOutline = false;
    studio.finishPenPath = null;
    clearSnapLines();
  });

  // ---- what to draw ----
  let d = $derived(toSvgD(shownPaths, disp));
  let rubber = $derived.by(() => {
    if (!drawing || !hover) return '';
    const sp = drawnPath();
    const last = sp?.nodes[sp.nodes.length - 1];
    if (!last) return '';
    const a = disp([last.x, last.y]);
    const b = disp(hover);
    if (last.ox != null) {
      const c = disp([last.ox, last.oy!]);
      return `M${a[0]} ${a[1]}C${c[0]} ${c[1]} ${b[0]} ${b[1]} ${b[0]} ${b[1]}`;
    }
    return `M${a[0]} ${a[1]}L${b[0]} ${b[1]}`;
  });
  let nodesShown = $derived.by(() => {
    const out: { sp: number; i: number; p: Pt; smooth: boolean; first: boolean }[] = [];
    shownPaths.forEach((sp, s) =>
      sp.nodes.forEach((n, i) =>
        out.push({ sp: s, i, p: disp([n.x, n.y]), smooth: n.ix != null || n.ox != null, first: i === 0 && !sp.closed }),
      ),
    );
    return out;
  });
  let handlesShown = $derived.by(() => {
    const out: { a: Pt; h: Pt }[] = [];
    const focus = sel ?? (drawing ? { sp: drawing.sp, i: (drawnPath()?.nodes.length ?? 1) - 1 } : null);
    if (!focus) return out;
    const sp = shownPaths[focus.sp];
    if (!sp) return out;
    for (const di of [-1, 0, 1]) {
      let i = focus.i + di;
      if (sp.closed) i = (i + sp.nodes.length) % sp.nodes.length;
      const n = sp.nodes[i];
      if (!n) continue;
      const a = disp([n.x, n.y]);
      if (n.ix != null) out.push({ a, h: disp([n.ix, n.iy!]) });
      if (n.ox != null) out.push({ a, h: disp([n.ox, n.oy!]) });
    }
    return out;
  });
  let s = $derived(k());
</script>

<svelte:window onkeydown={onKey} />

<svg
  bind:this={svgEl}
  viewBox="0 0 {STAGE_W} {STAGE_H}"
  preserveAspectRatio="none"
  role="application"
  aria-label={tool === 'pen' ? 'Pen tool' : 'Shape tool'}
  class="absolute inset-0 z-[20] h-full w-full {tool === 'pen' ? 'cursor-crosshair' : 'cursor-crosshair'}"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  ondblclick={dbl}
  onpointerleave={() => (hover = null)}
>
  {#if d}
    <path {d} fill="none" stroke="#000" stroke-opacity="0.5" stroke-width={3 * s} />
    <path {d} fill="none" stroke="#2fd0ff" stroke-width={1.2 * s} />
  {/if}
  {#if rubber}
    <path d={rubber} fill="none" stroke="#2fd0ff" stroke-width={1 * s} stroke-dasharray="{4 * s} {3 * s}" />
  {/if}
  {#each handlesShown as hl, i (i)}
    <line x1={hl.a[0]} y1={hl.a[1]} x2={hl.h[0]} y2={hl.h[1]} stroke="#2fd0ff" stroke-width={1 * s} />
    <circle cx={hl.h[0]} cy={hl.h[1]} r={3.5 * s} fill="#2fd0ff" stroke="#000" stroke-width={0.8 * s} />
  {/each}
  {#each nodesShown as n (n.sp + ':' + n.i)}
    {@const on = sel?.sp === n.sp && sel?.i === n.i}
    {#if n.smooth}
      <circle
        cx={n.p[0]}
        cy={n.p[1]}
        r={4 * s}
        fill={on ? '#2fd0ff' : '#fff'}
        stroke="#0b6f8a"
        stroke-width={1.2 * s}
      />
    {:else}
      <rect
        x={n.p[0] - 4 * s}
        y={n.p[1] - 4 * s}
        width={8 * s}
        height={8 * s}
        fill={on ? '#2fd0ff' : '#fff'}
        stroke="#0b6f8a"
        stroke-width={1.2 * s}
      />
    {/if}
    {#if n.first && drawing}
      <circle
        cx={n.p[0]}
        cy={n.p[1]}
        r={8 * s}
        fill="none"
        stroke="#2fd0ff"
        stroke-width={1 * s}
        stroke-dasharray="{2 * s} {2 * s}"
      />
    {/if}
  {/each}
</svg>
