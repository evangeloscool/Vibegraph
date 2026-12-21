<script lang="ts">
  /**
   * Perspective Crop: drag the four corners onto the corners of something slanted (a document,
   * a sign, a painting); drag inside to move all four. Enter squares it up, Esc cancels.
   */
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio } from '../../studio.svelte';
  import { photoSpace } from '../../canvas/photoSpace.svelte';
  import { snapPoint, clearSnapLines } from '../../canvas/snapping';
  import { perspectiveSize } from '../../canvas/documentResize';
  import { perspectiveCrop, cancelPerspectiveCrop, finishPerspectiveCrop } from '../../canvas/perspectiveCrop.svelte';

  import { onDestroy } from 'svelte';

  type Pt = [number, number];
  // leaving the crop tool closes it
  onDestroy(() => {
    if (!perspectiveCrop.busy) perspectiveCrop.active = false;
  });
  let svgEl = $state<SVGSVGElement | null>(null);
  const space = photoSpace();
  const disp = (p: Pt): Pt => space.toStage(p[0], p[1]);
  const toPhoto = (e: PointerEvent) => space.pointerOnPhoto(e, svgEl!);
  const k = () => {
    const r = svgEl?.getBoundingClientRect();
    return r && r.width ? STAGE_W / r.width : 1;
  };

  let drag: { i: number; start: Pt; q0: Pt[] } | null = null;
  const clamp = (p: Pt): Pt => [Math.max(0, Math.min(1, p[0])), Math.max(0, Math.min(1, p[1]))];

  function inside(p: Pt, q: Pt[]) {
    let c = false;
    for (let i = 0, j = 3; i < 4; j = i++) {
      const [xi, yi] = q[i],
        [xj, yj] = q[j];
      if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  }

  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const p = toPhoto(e);
    const q = perspectiveCrop.quad;
    const r = svgEl!.getBoundingClientRect();
    const sp: Pt = [((e.clientX - r.left) / r.width) * STAGE_W, ((e.clientY - r.top) / r.height) * STAGE_H];
    let hit = -1;
    q.forEach((c, i) => {
      const d = disp(c);
      if (Math.hypot(d[0] - sp[0], d[1] - sp[1]) <= 10 * k()) hit = i;
    });
    if (hit < 0 && !inside(p, q)) return;
    try {
      svgEl?.setPointerCapture(e.pointerId);
    } catch {
      /* gone */
    }
    drag = { i: hit, start: p, q0: q.map((c) => [c[0], c[1]] as Pt) };
  }
  function move(e: PointerEvent) {
    if (!drag) return;
    const p = toPhoto(e);
    if (drag.i >= 0) {
      const c = clamp(studio.snapEnabled ? snapPoint(p[0], p[1], { off: e.ctrlKey }) : p);
      perspectiveCrop.quad = perspectiveCrop.quad.map((x, i) => (i === drag!.i ? c : x));
    } else {
      let dx = p[0] - drag.start[0],
        dy = p[1] - drag.start[1];
      // keep all four on the photo
      for (const c of drag.q0) {
        dx = Math.max(-c[0], Math.min(1 - c[0], dx));
        dy = Math.max(-c[1], Math.min(1 - c[1], dy));
      }
      perspectiveCrop.quad = drag.q0.map((c) => [c[0] + dx, c[1] + dy] as Pt);
    }
  }
  function up() {
    drag = null;
    clearSnapLines();
  }
  function onKey(e: KeyboardEvent) {
    const tg = e.target as HTMLElement | null;
    if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.tagName === 'SELECT')) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      void finishPerspectiveCrop();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelPerspectiveCrop();
    }
  }

  let dq = $derived(perspectiveCrop.quad.map(disp));
  // edges drawn with a few points each, so lens warping bends them like the photo
  let outline = $derived.by(() => {
    const q = perspectiveCrop.quad;
    const out: Pt[] = [];
    for (let i = 0; i < 4; i++) {
      const a = q[i],
        b = q[(i + 1) % 4];
      for (let t = 0; t < 8; t++) out.push(disp([a[0] + ((b[0] - a[0]) * t) / 8, a[1] + ((b[1] - a[1]) * t) / 8]));
    }
    return out.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  });
  // a 3×3 grid inside, following the perspective
  let grid = $derived.by(() => {
    const q = perspectiveCrop.quad;
    const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const lines: [Pt, Pt][] = [];
    for (const t of [1 / 3, 2 / 3]) {
      lines.push([disp(lerp(q[0], q[1], t)), disp(lerp(q[3], q[2], t))]);
      lines.push([disp(lerp(q[0], q[3], t)), disp(lerp(q[1], q[2], t))]);
    }
    return lines;
  });
  let size = $derived(
    perspectiveSize(perspectiveCrop.quad, studio.imageDimensions.width, studio.imageDimensions.height),
  );
  let s = $derived(k());
  let photo = $derived(
    [disp([0, 0]), disp([1, 0]), disp([1, 1]), disp([0, 1])].map((p) => `${p[0]},${p[1]}`).join(' '),
  );
</script>

<svelte:window onkeydown={onKey} />

<svg
  bind:this={svgEl}
  viewBox="0 0 {STAGE_W} {STAGE_H}"
  preserveAspectRatio="none"
  role="application"
  aria-label="Perspective crop"
  class="absolute inset-0 z-[24] h-full w-full cursor-move"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
>
  <defs>
    <mask id="pc-hole">
      <rect x="0" y="0" width={STAGE_W} height={STAGE_H} fill="white" />
      <polygon points={outline} fill="black" />
    </mask>
  </defs>
  <polygon points={photo} fill="rgba(0,0,0,0.55)" mask="url(#pc-hole)" pointer-events="none" />
  {#each grid as [a, b], i (i)}
    <line
      x1={a[0]}
      y1={a[1]}
      x2={b[0]}
      y2={b[1]}
      stroke="rgba(255,255,255,0.45)"
      stroke-width={1 * s}
      pointer-events="none"
    />
  {/each}
  <polygon points={outline} fill="none" stroke="#000" stroke-width={3 * s} pointer-events="none" />
  <polygon points={outline} fill="none" stroke="#fff" stroke-width={1.4 * s} pointer-events="none" />
  {#each dq as p, i (i)}
    <circle cx={p[0]} cy={p[1]} r={6 * s} fill="#fff" stroke="#2680eb" stroke-width={2 * s} class="cursor-crosshair" />
  {/each}
  {#if dq.length === 4}
    <text
      x={(dq[0][0] + dq[2][0]) / 2}
      y={(dq[0][1] + dq[2][1]) / 2}
      text-anchor="middle"
      font-size={12 * s}
      fill="#fff"
      stroke="#000"
      stroke-width={3 * s}
      paint-order="stroke"
      pointer-events="none"
    >
      {size.W} × {size.H}
    </text>
  {/if}
  {#if perspectiveCrop.busy}
    <text
      x={STAGE_W / 2}
      y={30 * s}
      text-anchor="middle"
      font-size={14 * s}
      fill="#fff"
      stroke="#000"
      stroke-width={3 * s}
      paint-order="stroke"
    >
      Squaring up…
    </text>
  {/if}
</svg>
