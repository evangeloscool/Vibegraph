<script lang="ts">
  /**
   * Classic selection tools on the canvas (Select tool, shape ≠ AI).
   *  - Rectangle / Ellipse: drag (Shift while dragging = square / circle).
   *  - Lasso: drag around it. Polygon: click corners, click the first point or double-click to close.
   *  - Magic wand: click a colour.
   *  - Shift at the start adds, Alt subtracts, Shift+Alt intersects. A plain click deselects.
   * Shapes are drawn where you see them and mapped back to the photo through lens / rotate / flip.
   */
  import { snapStage, clearSnapLines } from '../../canvas/snapping';
  import { onDestroy } from 'svelte';
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { shapePaths, type SubPath } from '../../layers/shapes';
  import { maskToBezierPaths } from '../../selection/maskToPenPath';
  import { studio } from '../../studio.svelte';
  import {
    commitSelection,
    densify,
    deselect,
    displayToContent,
    ellipsePoints,
    magicWand,
    pickSelectOp,
    maskDims,
    polygonMask,
    SHAPE_LABEL,
    type SelectOp,
  } from '../../selection/classicSelect';

  let svgEl = $state<SVGSVGElement | null>(null);
  let start = $state<[number, number] | null>(null);
  let end = $state<[number, number] | null>(null);
  let lasso = $state<[number, number][]>([]);
  let poly = $state<[number, number][]>([]);
  let hover = $state<[number, number] | null>(null);
  let op: SelectOp = 'new';
  let startShift = false;
  let constrain = $state(false);
  let busy = $state(false);

  let shape = $derived(studio.selectShape === 'ai' ? 'rect' : studio.selectShape);

  function toStage(e: PointerEvent | MouseEvent): [number, number] {
    const r = svgEl!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * STAGE_W, ((e.clientY - r.top) / r.height) * STAGE_H];
  }

  function rectCorners(a: [number, number], b: [number, number]): [number, number, number, number] {
    let [x1, y1] = b;
    if (constrain) {
      const d = Math.max(Math.abs(x1 - a[0]), Math.abs(y1 - a[1]));
      x1 = a[0] + Math.sign(x1 - a[0] || 1) * d;
      y1 = a[1] + Math.sign(y1 - a[1] || 1) * d;
    }
    return [Math.min(a[0], x1), Math.min(a[1], y1), Math.max(a[0], x1), Math.max(a[1], y1)];
  }

  /** Screen points and curve handles → photo 0–1. null = part of it is off the photo's warp. */
  function contentPath(sp: SubPath): SubPath[] | null {
    const map = (x: number, y: number) => displayToContent([[x, y]])[0];
    const nodes: SubPath['nodes'] = [];
    for (const n of sp.nodes) {
      const p = map(n.x, n.y);
      const i = n.ix == null ? null : map(n.ix, n.iy!);
      const o = n.ox == null ? null : map(n.ox, n.oy!);
      if (!p || i === undefined || o === undefined) return null;
      nodes.push({
        x: p[0],
        y: p[1],
        ...(i ? { ix: i[0], iy: i[1] } : {}),
        ...(o ? { ox: o[0], oy: o[1] } : {}),
        ...(n.smooth ? { smooth: true } : {}),
      });
    }
    return [{ closed: true, nodes }];
  }

  /** `points`: what stays draggable on the new mask. A lasso's are traced from its outline, loosely enough that moving one matters. */
  function finish(displayPoly: [number, number][], points?: SubPath) {
    const pts = displayToContent(displayPoly);
    if (pts.length < 3) return;
    const { w, h } = maskDims();
    const pixels = polygonMask(pts, w, h);
    const penPaths = op === 'new' ? (points ? contentPath(points) : maskToBezierPaths(pixels, 0.005)) : null;
    commitSelection(pixels, op, SHAPE_LABEL[shape].split(' ')[0], penPaths?.length ? { penPaths } : undefined);
  }
  const corners = (pts: [number, number][]): SubPath => ({ closed: true, nodes: pts.map(([x, y]) => ({ x, y })) });

  $effect(() => {
    studio.drawingOutline = !!start || poly.length > 0;
  });
  onDestroy(() => (studio.drawingOutline = false));

  async function down(e: PointerEvent) {
    if (e.button !== 0 || !studio.hasImage || busy) return;
    e.stopPropagation();
    e.preventDefault();
    const p =
      shape === 'rect' || shape === 'ellipse' || shape === 'polygon' ? snapStage(toStage(e), e.ctrlKey) : toStage(e);
    if (shape === 'polygon') {
      if (!poly.length) op = pickSelectOp(e);
      if (poly.length >= 3 && Math.hypot(p[0] - poly[0][0], p[1] - poly[0][1]) < 9) return closePoly();
      poly = [...poly, p];
      return;
    }
    op = pickSelectOp(e);
    if (shape === 'wand') {
      const c = displayToContent([p])[0];
      if (!c || c[0] < 0 || c[1] < 0 || c[0] > 1 || c[1] > 1) return;
      busy = true;
      try {
        const m = await magicWand(c[0], c[1], studio.wandTolerance, studio.wandContiguous);
        commitSelection(m, op, 'Wand');
      } finally {
        busy = false;
      }
      return;
    }
    try {
      svgEl?.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    startShift = e.shiftKey;
    constrain = false;
    start = p;
    end = p;
    lasso = [p];
  }

  function move(e: PointerEvent) {
    const p =
      (start && (shape === 'rect' || shape === 'ellipse')) || (shape === 'polygon' && poly.length)
        ? snapStage(toStage(e), e.ctrlKey)
        : toStage(e);
    hover = p;
    if (!start) return;
    end = p;
    constrain = e.shiftKey && !startShift;
    if (shape === 'lasso') {
      const last = lasso[lasso.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 2) lasso = [...lasso, p];
    }
  }

  function up() {
    if (shape !== 'polygon') clearSnapLines();
    if (!start || !end) return;
    const a = start;
    const b = end;
    start = null;
    end = null;
    const pts = lasso;
    lasso = [];
    const moved = Math.hypot(b[0] - a[0], b[1] - a[1]) > 3;
    if (!moved) {
      if (op === 'new') deselect();
      return;
    }
    if (shape === 'lasso') return finish(densify(pts, 12));
    const [x0, y0, x1, y1] = rectCorners(a, b);
    if (shape === 'ellipse') {
      const oval = shapePaths(
        {
          kind: 'ellipse',
          geom: { x0, y0, x1, y1 },
          fill: '',
          fillOn: true,
          stroke: '',
          strokeOn: false,
          strokeWidth: 0,
        },
        1,
        1,
      )[0];
      return finish(ellipsePoints(x0, y0, x1, y1), oval);
    }
    const box: [number, number][] = [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ];
    finish(densify(box, 12), corners(box));
  }

  function closePoly() {
    clearSnapLines();
    const pts = poly;
    poly = [];
    if (pts.length >= 3) finish(densify(pts, 12), corners(pts));
  }

  function onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (poly.length) {
      if (e.key === 'Enter') {
        e.preventDefault();
        closePoly();
      } else if (e.key === 'Escape') {
        poly = [];
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        poly = poly.slice(0, -1);
      }
    } else if (e.key === 'Escape') {
      deselect();
    }
  }

  const path = (pts: [number, number][], close: boolean) =>
    pts.length
      ? pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ') + (close ? ' Z' : '')
      : '';

  let preview = $derived.by(() => {
    if (shape === 'polygon' && poly.length) return { d: path(hover ? [...poly, hover] : poly, false), close: false };
    if (!start || !end) return null;
    if (shape === 'lasso') return { d: path(lasso, true), close: true };
    const [x0, y0, x1, y1] = rectCorners(start, end);
    if (shape === 'ellipse') return { d: path(ellipsePoints(x0, y0, x1, y1, 72), true), close: true };
    return { d: `M${x0},${y0} H${x1} V${y1} H${x0} Z`, close: true };
  });
</script>

<svelte:window onkeydown={onKey} />

<svg
  bind:this={svgEl}
  viewBox="0 0 {STAGE_W} {STAGE_H}"
  preserveAspectRatio="none"
  role="application"
  aria-label="{SHAPE_LABEL[shape]} selection"
  class="absolute inset-0 z-[19] h-full w-full {busy ? 'cursor-wait' : 'cursor-crosshair'}"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  ondblclick={(e) => {
    if (shape !== 'polygon') return;
    e.stopPropagation();
    // the double-click's own clicks added two points at the same spot
    poly = poly.slice(0, -1);
    closePoly();
  }}
  onpointerleave={() => (hover = null)}
>
  {#if preview}
    <path
      d={preview.d}
      fill={preview.close ? 'rgba(255,255,255,0.08)' : 'none'}
      stroke="#000"
      stroke-width="1.4"
      vector-effect="non-scaling-stroke"
    />
    <path
      d={preview.d}
      fill="none"
      stroke="#fff"
      stroke-width="1.4"
      stroke-dasharray="5 4"
      vector-effect="non-scaling-stroke"
      class="ants"
    />
  {/if}
  {#if shape === 'polygon' && poly.length}
    {#each poly as [x, y], i (i)}
      <circle
        cx={x}
        cy={y}
        r={i === 0 && poly.length >= 3 ? 4.5 : 2.5}
        fill={i === 0 ? '#fff' : '#000'}
        stroke={i === 0 ? '#000' : '#fff'}
        stroke-width="1"
      />
    {/each}
  {/if}
</svg>

<style>
  .ants {
    animation: ants 0.6s linear infinite;
  }
  @keyframes ants {
    to {
      stroke-dashoffset: -9;
    }
  }
</style>
