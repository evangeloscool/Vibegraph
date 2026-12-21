<script lang="ts">
  /**
   * The selected mask's points, live with the Select tools and the pen.
   * Drag a point or a curve handle (Alt = break the pair), Alt+click or Delete removes a point,
   * double-click switches corner ↔ curve. With the pen, click the outline to add a point.
   * Drag inside an outline to move the selection. Shift/Alt pass through to selection tools.
   */
  import { onDestroy } from 'svelte';
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { clearSnapLines, snapPoint } from '../../canvas/snapping';
  import { photoSpace } from '../../canvas/photoSpace.svelte';
  import { segmentPoint, splitSegment, toSvgD, type PathNode, type SubPath } from '../../layers/shapes';
  import type { Pt } from '../../layers/freeTransform';
  import { displayToContent } from '../../selection/classicSelect';
  import { maskPoints, setMaskPoints } from '../../selection/maskPoints';
  import { moveOutline } from '../../selection/moveOutline';
  import { objectPenPaths } from '../../selection/maskToPenPath';
  import { studio } from '../../studio.svelte';

  type Ref = { sp: number; i: number };
  type Part = 'node' | 'in' | 'out' | 'body';

  let svgEl = $state<SVGSVGElement | null>(null);
  let draft = $state.raw<SubPath[] | null>(null);
  let sel = $state<Ref | null>(null);
  let drag: (Ref & { part: Part; start: Pt; from: SubPath[]; label: string; moved: boolean }) | null = null;

  const id = $derived(studio.selectedObjectId);
  let modifying = $state(false);
  const selected = $derived(studio.selectedObject);
  const movable = $derived(
    studio.activeTool === 'select' &&
      studio.selectOp === 'new' &&
      (['rect', 'ellipse', 'lasso', 'polygon'].includes(studio.selectShape) ||
        (studio.selectShape === 'ai' && selected?.grabMarquee)) &&
      selected &&
      !selected.edge &&
      !selected.gradient &&
      !selected.panelSelection &&
      !selected.maskInverted &&
      !modifying,
  );
  let translated: ReturnType<typeof moveOutline> = null;
  const paths = $derived(draft ?? maskPoints(studio.selectedObject) ?? []);
  const space = photoSpace();
  const imgW = $derived(Math.max(1, studio.imageDimensions.width));
  const imgH = $derived(Math.max(1, studio.imageDimensions.height));
  /** Stage units per screen pixel, so points stay the same size when zoomed. */
  let width = $state(STAGE_W);
  const s = $derived(STAGE_W / Math.max(1, width * studio.zoom));

  // another mask, or an undo: forget what was picked
  $effect(() => {
    void id;
    void selected;
    void studio.historyRevision;
    translated = null;
    sel = null;
    draft = null;
    drag = null;
  });

  const show = (p: Pt): Pt => space.toStage(p[0], p[1]);
  function at(e: MouseEvent): Pt | null {
    const r = svgEl!.getBoundingClientRect();
    return (
      displayToContent([[((e.clientX - r.left) / r.width) * STAGE_W, ((e.clientY - r.top) / r.height) * STAGE_H]])[0] ??
      null
    );
  }
  const withNode = (ps: SubPath[], r: Ref, f: (n: PathNode) => PathNode): SubPath[] =>
    ps.map((sp, a) => (a !== r.sp ? sp : { ...sp, nodes: sp.nodes.map((n, b) => (b === r.i ? f(n) : n)) }));

  function begin(
    e: PointerEvent,
    r: Ref,
    part: Part,
    from = paths,
    label = part === 'node' ? 'Move mask point' : 'Bend mask outline',
    moved = false,
  ) {
    const p = at(e);
    if (!p) return;
    try {
      svgEl?.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    sel = part === 'body' ? null : { sp: r.sp, i: r.i };
    drag = { ...r, part, start: p, from, label, moved };
  }

  function down(e: PointerEvent, r: Ref, part: Part) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (part === 'node' && e.altKey) return remove(r);
    begin(e, r, part);
  }

  function addPoint(e: PointerEvent) {
    if (e.button !== 0) return;
    const p = at(e);
    if (!p) return;
    const q = show(p);
    let best: { sp: number; i: number; t: number; d: number } | null = null;
    paths.forEach((sp, a) =>
      sp.nodes.forEach((_, i) => {
        if (!sp.closed && i === sp.nodes.length - 1) return;
        for (let j = 1; j < 32; j++) {
          const c = show(segmentPoint(sp, i, j / 32));
          const d = Math.hypot(c[0] - q[0], c[1] - q[1]);
          if (!best || d < best.d) best = { sp: a, i, t: j / 32, d };
        }
      }),
    );
    const b = best as { sp: number; i: number; t: number } | null;
    if (!b) return;
    e.stopPropagation();
    e.preventDefault();
    const next = paths.map((sp, a) => (a === b.sp ? splitSegment(sp, b.i, b.t) : sp));
    draft = next;
    begin(e, { sp: b.sp, i: b.i + 1 }, 'node', next, 'Add mask point', true);
  }

  function move(e: PointerEvent) {
    const d = drag;
    if (!d) return;
    e.stopPropagation();
    const p = at(e);
    if (!p) return;
    const dx = p[0] - d.start[0];
    const dy = p[1] - d.start[1];
    if (!d.moved && Math.hypot(dx * imgW, dy * imgH) < 1) return;
    d.moved = true;
    if (d.part === 'body') {
      translated = selected ? moveOutline(selected, d.from, studio.contentRect, dx, dy) : null;
      draft = translated?.penPaths ?? null;
      return;
    }
    if (d.part === 'node') {
      const n0 = d.from[d.sp].nodes[d.i];
      const to: Pt = [n0.x + dx, n0.y + dy];
      const [x, y] = studio.snapEnabled ? snapPoint(to[0], to[1], { off: e.ctrlKey }) : to;
      const mx = x - n0.x;
      const my = y - n0.y;
      draft = withNode(d.from, d, (n) => ({
        ...n,
        x,
        y,
        ...(n.ix != null ? { ix: n.ix + mx, iy: n.iy! + my } : {}),
        ...(n.ox != null ? { ox: n.ox + mx, oy: n.oy! + my } : {}),
      }));
      return;
    }
    const isIn = d.part === 'in';
    draft = withNode(d.from, d, (n) => {
      const out: PathNode = isIn ? { ...n, ix: p[0], iy: p[1] } : { ...n, ox: p[0], oy: p[1] };
      if (e.altKey) return { ...out, smooth: false };
      const ox = isIn ? n.ox : n.ix;
      const oy = isIn ? n.oy : n.iy;
      if (!n.smooth || ox == null || oy == null) return out;
      // keep the other handle in line, at its own length
      const len = Math.hypot((ox - n.x) * imgW, (oy - n.y) * imgH);
      const vx = (n.x - p[0]) * imgW;
      const vy = (n.y - p[1]) * imgH;
      const vl = Math.hypot(vx, vy) || 1;
      const x = n.x + ((vx / vl) * len) / imgW;
      const y = n.y + ((vy / vl) * len) / imgH;
      return isIn ? { ...out, ox: x, oy: y } : { ...out, ix: x, iy: y };
    });
  }

  function up(e: PointerEvent) {
    const d = drag;
    if (!d) return;
    e.stopPropagation();
    drag = null;
    clearSnapLines();
    if (d.part === 'body') {
      const next = translated;
      translated = draft = null;
      if (next && id === next.id) {
        objectPenPaths.delete(id);
        studio.sceneObjects = studio.sceneObjects.map((o) => (o.id === id ? next : o));
        studio.maskVersion++;
        studio.pushSnapshot('Move selection');
      }
      return;
    }
    if (d.moved && draft && id) void save(draft, d.label);
    else draft = null;
  }

  async function save(next: SubPath[], label: string) {
    if (id) await setMaskPoints(id, next, label);
    if (!drag) draft = null;
  }

  function remove(r: Ref) {
    const next = paths
      .map((sp, a) => (a === r.sp ? { ...sp, nodes: sp.nodes.filter((_, b) => b !== r.i) } : sp))
      .filter((sp) => sp.nodes.length >= 3);
    sel = null;
    if (!next.length) return studio.showToast('A mask needs at least 3 points', 'info', 1600);
    void save(next, 'Remove mask point');
  }

  function toggle(e: MouseEvent, r: Ref) {
    e.stopPropagation();
    const ns = paths[r.sp].nodes;
    const prev = ns[(r.i - 1 + ns.length) % ns.length];
    const after = ns[(r.i + 1) % ns.length];
    const vx = (after.x - prev.x) / 6;
    const vy = (after.y - prev.y) / 6;
    void save(
      withNode(paths, r, (n) =>
        n.ix != null || n.ox != null
          ? { x: n.x, y: n.y }
          : { x: n.x, y: n.y, ix: n.x - vx, iy: n.y - vy, ox: n.x + vx, oy: n.y + vy, smooth: true },
      ),
      'Mask corner or curve',
    );
  }

  // Runs before the app's own Delete / Esc, but only while a point is picked
  function cancelDrag() {
    drag = null;
    draft = null;
    translated = null;
    clearSnapLines();
  }
  function onKey(e: KeyboardEvent) {
    modifying = e.shiftKey || e.altKey;
    if (drag && e.key === 'Escape') {
      cancelDrag();
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    const t = e.target as HTMLElement | null;
    if (!sel || (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable))) return;
    if (e.key === 'Delete' || e.key === 'Backspace') remove(sel);
    else if (e.key === 'Escape') {
      sel = null;
      drag = null;
      draft = null;
      clearSnapLines();
    } else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  onDestroy(clearSnapLines);

  const d = $derived(toSvgD(paths, show));
  const nodes = $derived(
    paths.flatMap((sp, a) =>
      sp.nodes.map((n, i) => ({ sp: a, i, p: show([n.x, n.y]), curve: n.ix != null || n.ox != null })),
    ),
  );
  const handles = $derived.by(() => {
    const ns = sel ? paths[sel.sp]?.nodes : undefined;
    if (!sel || !ns?.length) return [];
    const out: { sp: number; i: number; part: 'in' | 'out'; a: Pt; h: Pt }[] = [];
    for (const i of new Set([sel.i - 1, sel.i, sel.i + 1].map((x) => (x + ns.length) % ns.length))) {
      const n = ns[i];
      const a = show([n.x, n.y]);
      if (n.ix != null) out.push({ sp: sel.sp, i, part: 'in', a, h: show([n.ix, n.iy!]) });
      if (n.ox != null) out.push({ sp: sel.sp, i, part: 'out', a, h: show([n.ox, n.oy!]) });
    }
    return out;
  });
</script>

<svelte:window
  onkeydowncapture={onKey}
  onkeyup={(e) => (modifying = e.shiftKey || e.altKey)}
  onblur={() => {
    modifying = false;
    cancelDrag();
  }}
/>

<div class="pointer-events-none absolute inset-0 z-[21]" bind:clientWidth={width}>
  <svg
    bind:this={svgEl}
    viewBox="0 0 {STAGE_W} {STAGE_H}"
    preserveAspectRatio="none"
    role="group"
    aria-label="Mask points"
    class="h-full w-full overflow-visible"
    onpointermove={move}
    onpointerup={up}
    onpointercancel={cancelDrag}
    onlostpointercapture={() => {
      if (drag) cancelDrag();
    }}
  >
    {#if d}
      <path {d} fill="none" stroke="#000" stroke-opacity="0.5" stroke-width={3 * s} />
      <path {d} fill="none" stroke="#2fd0ff" stroke-width={1.2 * s} />
      {#if movable}
        <path
          {d}
          fill="transparent"
          fill-rule="evenodd"
          class="grab"
          role="presentation"
          data-move-mask
          onpointerdown={(e) => {
            if (e.button !== 0 || e.shiftKey || e.altKey) return;
            e.preventDefault();
            e.stopPropagation();
            begin(e, { sp: 0, i: 0 }, 'body', paths, 'Move selection');
          }}
        >
          <title>Drag to move selection</title>
        </path>
      {/if}
      {#if studio.activeTool === 'pen'}
        <path
          {d}
          data-mask-outline
          fill="none"
          stroke="transparent"
          stroke-width={10 * s}
          class="edge"
          role="presentation"
          onpointerdown={addPoint}
        />
      {/if}
    {/if}
    {#each handles as h (h.i + h.part)}
      <line x1={h.a[0]} y1={h.a[1]} x2={h.h[0]} y2={h.h[1]} stroke="#2fd0ff" stroke-width={s} />
      <circle
        cx={h.h[0]}
        cy={h.h[1]}
        r={4 * s}
        fill="#2fd0ff"
        stroke="#000"
        stroke-width={0.8 * s}
        class="grab"
        role="presentation"
        onpointerdown={(e) => down(e, h, h.part)}
      />
    {/each}
    {#each nodes as n (n.sp + ':' + n.i)}
      {@const on = sel?.sp === n.sp && sel?.i === n.i}
      <g
        class="grab"
        role="presentation"
        data-mask-point="{n.sp}:{n.i}"
        onpointerdown={(e) => down(e, n, 'node')}
        ondblclick={(e) => toggle(e, n)}
      >
        <circle cx={n.p[0]} cy={n.p[1]} r={8 * s} fill="transparent" />
        {#if n.curve}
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
      </g>
    {/each}
  </svg>
</div>

<style>
  .grab {
    pointer-events: all;
    cursor: move;
  }
  .edge {
    pointer-events: stroke;
    cursor: copy;
  }
</style>
