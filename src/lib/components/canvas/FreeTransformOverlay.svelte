<script lang="ts">
  /**
   * Free Transform (Ctrl+T) on the active layer.
   *  - Free: drag inside to move, corners to scale (Shift = free aspect, Alt = from the centre),
   *    sides to stretch, outside a corner (or the knob) to rotate (Shift = 15° steps).
   *  - Skew: drag a side along itself. Distort: drag any corner. Perspective: a corner and its
   *    partner move apart / together. Warp: drag any of the 16 grid points, or pick a preset.
   *  - Enter / Done keeps it, Esc puts the layer back as it was.
   */
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio, defaultLayerTransform, type LayerTransform } from '../../studio.svelte';
  import { photoSpace } from '../../canvas/photoSpace.svelte';
  import {
    affinePoint,
    bakeMesh,
    meshMapper,
    translateMesh,
    warpPreset,
    type LayerMesh,
    type Pt,
    type WarpPreset,
  } from '../../layers/freeTransform';
  import { onDestroy, untrack } from 'svelte';
  import { snapBox, snapPoint, clearSnapLines } from '../../canvas/snapping';
  import { layerBox } from '../../layers/layerStack';

  let svgEl = $state<SVGSVGElement | null>(null);
  let layer = $derived(studio.activeLayer);
  let b = $derived(layer?.bounds ?? { x: 0, y: 0, w: 1, h: 1 });
  let t = $derived<LayerTransform>(layer?.transform ?? defaultLayerTransform());
  let cr = $derived(studio.contentRect);
  /** Photo width / height (stage pixels), so maths in photo units keeps right angles. */
  let A = $derived((cr.w * STAGE_W) / Math.max(1e-6, cr.h * STAGE_H));
  let mode = $derived(studio.transformMode);

  const startT = studio.activeLayer?.transform
    ? structuredClone($state.snapshot(studio.activeLayer.transform))
    : undefined;
  const startId = studio.activeLayer?.id;

  const space = photoSpace();
  const disp = (p: Pt): Pt => space.toStage(p[0], p[1]);
  const toPhoto = (e: PointerEvent) => space.pointerOnPhoto(e, svgEl!);

  function setT(next: LayerTransform) {
    if (layer) studio.updateLayer(layer.id, { transform: next });
  }

  // ---- geometry of the box ----
  const HANDLES: [number, number][] = [
    [-1, -1],
    [0, -1],
    [1, -1],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
  ];
  /** Affine: handle (sx, sy ∈ -1,0,1) → photo point. */
  const affH = (sx: number, sy: number): Pt =>
    affinePoint(t, b, A, b.x + ((sx + 1) / 2) * b.w, b.y + ((sy + 1) / 2) * b.h);
  let mapper = $derived(
    t.mesh ? meshMapper(t.mesh) : (u: number, v: number) => affinePoint(t, b, A, b.x + u * b.w, b.y + v * b.h),
  );
  let outline = $derived.by(() => {
    const pts: Pt[] = [];
    const n = 24;
    for (let i = 0; i < n; i++) pts.push(mapper(i / n, 0));
    for (let i = 0; i < n; i++) pts.push(mapper(1, i / n));
    for (let i = 0; i < n; i++) pts.push(mapper(1 - i / n, 1));
    for (let i = 0; i < n; i++) pts.push(mapper(0, 1 - i / n));
    return pts
      .map(disp)
      .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`)
      .join(' ');
  });
  let gridLines = $derived.by(() => {
    if (!t.mesh || t.mesh.n !== 3) return [] as string[];
    const out: string[] = [];
    for (const k of [1 / 3, 2 / 3]) {
      const a: Pt[] = [];
      const c: Pt[] = [];
      for (let i = 0; i <= 24; i++) {
        a.push(mapper(i / 24, k));
        c.push(mapper(k, i / 24));
      }
      out.push(
        a
          .map(disp)
          .map((p) => p.join(','))
          .join(' '),
        c
          .map(disp)
          .map((p) => p.join(','))
          .join(' '),
      );
    }
    return out;
  });
  /** Handles to draw: [id, photo point]. */
  let handles = $derived.by((): [string, Pt][] => {
    const m = t.mesh;
    if (m && (mode === 'distort' || mode === 'perspective' || mode === 'warp')) {
      const out: [string, Pt][] = [];
      for (let i = 0; i < m.pts.length / 2; i++) out.push([`m${i}`, [m.pts[i * 2], m.pts[i * 2 + 1]]]);
      return out;
    }
    if (m) return [];
    return HANDLES.map(([sx, sy]) => [`h${sx},${sy}`, affH(sx, sy)] as [string, Pt]);
  });
  let knob = $derived.by(() => {
    if (t.mesh || mode !== 'free') return null;
    const top = affH(0, -1);
    const c = affH(0, 0);
    const d = disp(top);
    const dc = disp(c);
    const len = Math.hypot(d[0] - dc[0], d[1] - dc[1]) || 1;
    return { from: d, to: [d[0] + ((d[0] - dc[0]) / len) * 24, d[1] + ((d[1] - dc[1]) / len) * 24] as Pt };
  });

  // ---- dragging ----
  type Drag =
    | { kind: 'move'; p0: Pt; t0: LayerTransform }
    | { kind: 'rotate'; a0: number; t0: LayerTransform; c: Pt }
    | { kind: 'scale'; sx: number; sy: number; t0: LayerTransform }
    | { kind: 'skew'; sx: number; sy: number; p0: Pt; t0: LayerTransform }
    | { kind: 'mesh'; i: number; p0: Pt; m0: LayerMesh; t0: LayerTransform };
  let drag: Drag | null = null;
  let changed = false;

  /** Affine frame: centre (photo units with aspect), rotation·skew matrix and its inverse. */
  function frame(tt: LayerTransform) {
    const C: Pt = [(b.x + b.w / 2 + tt.x) * A, b.y + b.h / 2 + tt.y];
    const a = (tt.rotation * Math.PI) / 180;
    const kx = Math.tan(((tt.skewX ?? 0) * Math.PI) / 180);
    const ky = Math.tan(((tt.skewY ?? 0) * Math.PI) / 180);
    const cos = Math.cos(a),
      sin = Math.sin(a);
    // M = R · K
    const M = [cos - sin * ky, cos * kx - sin, sin + cos * ky, sin * kx + cos];
    const det = M[0] * M[3] - M[1] * M[2] || 1e-9;
    const inv = [M[3] / det, -M[1] / det, -M[2] / det, M[0] / det];
    return { C, M, inv, cos, sin, kx, ky };
  }
  const mul = (m: number[], p: Pt): Pt => [m[0] * p[0] + m[1] * p[1], m[2] * p[0] + m[3] * p[1]];

  function down(e: PointerEvent, handle?: string) {
    if (e.button !== 0 || !layer) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      svgEl?.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    const p = toPhoto(e);
    changed = false;
    const t0 = structuredClone($state.snapshot(t)) as LayerTransform;
    if (handle?.startsWith('m') && t.mesh) {
      drag = { kind: 'mesh', i: +handle.slice(1), p0: p, m0: { n: t.mesh.n, pts: [...t.mesh.pts] }, t0 };
      return;
    }
    if (handle === 'rot') {
      const f = frame(t0);
      drag = { kind: 'rotate', a0: Math.atan2(p[1] - f.C[1], p[0] * A - f.C[0]), t0, c: f.C };
      return;
    }
    if (handle?.startsWith('h')) {
      const [sx, sy] = handle.slice(1).split(',').map(Number);
      if (mode === 'skew' && (sx === 0 || sy === 0)) drag = { kind: 'skew', sx, sy, p0: p, t0 };
      else drag = { kind: 'scale', sx, sy, t0 };
      return;
    }
    // inside the box moves; outside (free mode) rotates
    if (!t.mesh && mode === 'free' && !insideBox(p)) {
      const f = frame(t0);
      drag = { kind: 'rotate', a0: Math.atan2(p[1] - f.C[1], p[0] * A - f.C[0]), t0, c: f.C };
      return;
    }
    drag = { kind: 'move', p0: p, t0 };
  }

  function insideBox(p: Pt) {
    // point in the (convex-ish) outline: sample the mapped quad
    const q: Pt[] = [mapper(0, 0), mapper(1, 0), mapper(1, 1), mapper(0, 1)];
    let inside = false;
    for (let i = 0, j = 3; i < 4; j = i++) {
      const [xi, yi] = q[i],
        [xj, yj] = q[j];
      if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi || 1e-9) + xi) inside = !inside;
    }
    return inside;
  }

  function move(e: PointerEvent) {
    if (!drag || !layer) return;
    let p = toPhoto(e);
    changed = true;
    const d = drag;
    const skip = { skip: [layer.id], off: e.ctrlKey };
    // handles and grid points snap by the pointer; moving snaps the whole box
    if (d.kind !== 'move' && d.kind !== 'rotate') p = snapPoint(p[0], p[1], skip);
    if (d.kind === 'move') {
      let dx = p[0] - d.p0[0];
      let dy = p[1] - d.p0[1];
      const moved: LayerTransform = d.t0.mesh
        ? { ...d.t0, mesh: translateMesh(d.t0.mesh, dx, dy) }
        : { ...d.t0, x: d.t0.x + dx, y: d.t0.y + dy };
      const [sx, sy] = snapBox(layerBox({ ...layer, transform: moved }, A), skip);
      dx += sx;
      dy += sy;
      if (d.t0.mesh) setT({ ...d.t0, mesh: translateMesh(d.t0.mesh, dx, dy) });
      else setT({ ...d.t0, x: d.t0.x + dx, y: d.t0.y + dy });
    } else if (d.kind === 'rotate') {
      const a = Math.atan2(p[1] - d.c[1], p[0] * A - d.c[0]);
      let deg = d.t0.rotation + ((a - d.a0) * 180) / Math.PI;
      if (e.shiftKey) deg = Math.round(deg / 15) * 15;
      deg = ((((deg + 180) % 360) + 360) % 360) - 180;
      setT({ ...d.t0, rotation: deg });
    } else if (d.kind === 'scale') {
      const f = frame(d.t0);
      const hw = (b.w * A) / 2;
      const hh = b.h / 2;
      const q = mul(f.inv, [p[0] * A - f.C[0], p[1] - f.C[1]]);
      const cur: Pt = [d.sx * hw * d.t0.scaleX, d.sy * hh * d.t0.scaleY];
      const anchor: Pt = e.altKey ? [0, 0] : [-cur[0], -cur[1]];
      let nh: Pt;
      if (d.sx && d.sy && !e.shiftKey) {
        // corner: keep the aspect (project onto the diagonal)
        const D: Pt = [cur[0] - anchor[0], cur[1] - anchor[1]];
        const r = ((q[0] - anchor[0]) * D[0] + (q[1] - anchor[1]) * D[1]) / (D[0] * D[0] + D[1] * D[1] || 1e-9);
        nh = [anchor[0] + D[0] * r, anchor[1] + D[1] * r];
      } else {
        nh = [d.sx ? q[0] : cur[0], d.sy ? q[1] : cur[1]];
      }
      const span = (k: 0 | 1, s: number, half: number) => {
        if (!s) return d.t0[k === 0 ? 'scaleX' : 'scaleY'];
        const ext = ((nh[k] - anchor[k]) * s) / (e.altKey ? 1 : 2);
        return Math.max(0.02, Math.min(8, ext / half));
      };
      const scaleX = span(0, d.sx, hw);
      const scaleY = span(1, d.sy, hh);
      // new centre: halfway between the anchor and the new handle (in the box's own frame)
      const nc: Pt = e.altKey
        ? [0, 0]
        : [d.sx ? anchor[0] + d.sx * hw * scaleX : 0, d.sy ? anchor[1] + d.sy * hh * scaleY : 0];
      const w = mul(f.M, nc);
      setT({ ...d.t0, scaleX, scaleY, x: (f.C[0] + w[0]) / A - (b.x + b.w / 2), y: f.C[1] + w[1] - (b.y + b.h / 2) });
    } else if (d.kind === 'skew') {
      const f = frame(d.t0);
      // pointer movement in the rotated (not skewed) frame
      const dxw = (p[0] - d.p0[0]) * A;
      const dyw = p[1] - d.p0[1];
      const dR: Pt = [f.cos * dxw + f.sin * dyw, -f.sin * dxw + f.cos * dyw];
      const hw = ((b.w * A) / 2) * d.t0.scaleX;
      const hh = (b.h / 2) * d.t0.scaleY;
      let kx = f.kx,
        ky = f.ky;
      let c: Pt = [0, 0];
      if (d.sy) {
        kx = f.kx + (d.sy * dR[0]) / (2 * hh);
        c = [dR[0] / 2, 0];
      } else {
        ky = f.ky + (d.sx * dR[1]) / (2 * hw);
        c = [0, dR[1] / 2];
      }
      const clampDeg = (v: number) => Math.max(-80, Math.min(80, (Math.atan(v) * 180) / Math.PI));
      const w: Pt = [f.cos * c[0] - f.sin * c[1], f.sin * c[0] + f.cos * c[1]];
      setT({ ...d.t0, skewX: clampDeg(kx), skewY: clampDeg(ky), x: d.t0.x + w[0] / A, y: d.t0.y + w[1] });
    } else if (d.kind === 'mesh') {
      const pts = [...d.m0.pts];
      const dx = p[0] - d.p0[0];
      const dy = p[1] - d.p0[1];
      if (mode === 'perspective' && d.m0.n === 1) {
        // corners: 0 TL, 1 TR, 2 BL, 3 BR; the partner on the same edge moves the other way
        const horiz = Math.abs(dx * A) >= Math.abs(dy);
        const partner = horiz ? [1, 0, 3, 2][d.i] : [2, 3, 0, 1][d.i];
        if (horiz) {
          pts[d.i * 2] += dx;
          pts[partner * 2] -= dx;
        } else {
          pts[d.i * 2 + 1] += dy;
          pts[partner * 2 + 1] -= dy;
        }
      } else {
        pts[d.i * 2] += dx;
        pts[d.i * 2 + 1] += dy;
      }
      setT({ ...d.t0, mesh: { n: d.m0.n, pts } });
    }
  }

  function up() {
    clearSnapLines();
    if (drag && changed) {
      studio.pushSnapshot('Transform');
      presetBase = null;
    }
    drag = null;
  }

  // ---- modes, presets, finish ----
  function enterMeshMode(n: 1 | 3) {
    if (!layer) return;
    if (t.mesh?.n === n) return;
    setT({ ...t, mesh: bakeMesh(t, b, A, n) });
  }
  $effect(() => {
    const m = mode;
    untrack(() => {
      if (m === 'distort' || m === 'perspective') enterMeshMode(1);
      else if (m === 'warp') enterMeshMode(3);
    });
  });

  let presetBase: Pt[] | null = null;
  function applyPreset(kind: WarpPreset | 'custom', bend: number) {
    if (!layer || kind === 'custom') return;
    if (!presetBase) {
      const m = t.mesh ?? bakeMesh(t, b, A, 1);
      const f = meshMapper(m);
      presetBase = [f(0, 0), f(1, 0), f(1, 1), f(0, 1)];
    }
    setT({ ...t, mesh: warpPreset(kind, presetBase, bend) });
    if (presetTimer) clearTimeout(presetTimer);
    presetTimer = setTimeout(() => studio.pushSnapshot('Warp preset'), 450);
  }
  let presetTimer: ReturnType<typeof setTimeout> | null = null;
  // the toolbar (App.svelte) asks for presets through the store
  $effect(() => {
    const w = studio.warpPresetRequest;
    if (w) untrack(() => applyPreset(w.kind, w.bend));
  });

  function cancel() {
    if (!startId) return;
    studio.updateLayer(startId, { transform: startT });
    studio.pushSnapshot('Cancel transform');
    studio.activeTool = 'select';
  }
  function finish() {
    studio.activeTool = 'select';
  }
  function onKey(e: KeyboardEvent) {
    const tg = e.target as HTMLElement | null;
    if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.tagName === 'SELECT' || tg.isContentEditable))
      return;
    if (e.key === 'Enter') {
      e.preventDefault();
      finish();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
    }
  }
  studio.transformCancel = cancel;
  onDestroy(() => {
    // shapes: the new size / angle goes into their points, so they stay sharp (warps stay as they are)
    const l = studio.layers.find((x) => x.id === startId);
    if (l?.shape && !l.transform?.mesh) studio.settleShapeLayer(l.id);
    studio.transformCancel = null;
    studio.warpPresetRequest = null;
  });
</script>

<svelte:window onkeydown={onKey} />

<svg
  bind:this={svgEl}
  viewBox="0 0 {STAGE_W} {STAGE_H}"
  preserveAspectRatio="none"
  role="application"
  aria-label="Free transform"
  class="absolute inset-0 z-[21] h-full w-full {mode === 'free' && !t.mesh ? 'cursor-alias' : 'cursor-default'}"
  onpointerdown={(e) => down(e)}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
>
  {#if layer}
    <polygon
      points={outline}
      fill="rgba(255,255,255,0.02)"
      stroke="#000"
      stroke-width="2.5"
      vector-effect="non-scaling-stroke"
      class="cursor-move"
    />
    <polygon
      points={outline}
      fill="none"
      stroke="#38bdf8"
      stroke-width="1.2"
      vector-effect="non-scaling-stroke"
      class="pointer-events-none"
    />
    {#each gridLines as l, i (i)}
      <polyline
        points={l}
        fill="none"
        stroke="#38bdf8"
        stroke-width="0.8"
        stroke-dasharray="3 3"
        vector-effect="non-scaling-stroke"
        class="pointer-events-none"
      />
    {/each}
    {#if knob}
      <line
        x1={knob.from[0]}
        y1={knob.from[1]}
        x2={knob.to[0]}
        y2={knob.to[1]}
        stroke="#38bdf8"
        stroke-width="1.2"
        vector-effect="non-scaling-stroke"
      />
      <circle
        cx={knob.to[0]}
        cy={knob.to[1]}
        r="5"
        fill="#fff"
        stroke="#0284c7"
        stroke-width="1.5"
        role="presentation"
        class="cursor-grab"
        onpointerdown={(e) => down(e, 'rot')}
      />
    {/if}
    {#each handles as [id, p] (id)}
      {@const d = disp(p)}
      <rect
        x={d[0] - 4.5}
        y={d[1] - 4.5}
        width="9"
        height="9"
        fill="#fff"
        stroke="#0284c7"
        stroke-width="1.5"
        vector-effect="non-scaling-stroke"
        role="presentation"
        class="cursor-pointer"
        onpointerdown={(e) => down(e, id)}
      />
    {/each}
  {/if}
</svg>
