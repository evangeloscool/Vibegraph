<script lang="ts">
  /** Painting brush (B / E): Brush, Pencil, Eraser, Smudge. [ ] size, Shift+[ ] hardness, Alt+click picks a colour, Shift+click draws a line. */
  import { onDestroy } from 'svelte';
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio } from '../../studio.svelte';
  import { displayToContent } from '../../selection/classicSelect';
  import {
    paint,
    startPaintStroke,
    continuePaintStroke,
    endPaintStroke,
    dropPaintSurface,
  } from '../../paint/paintBrush.svelte';

  let svgEl = $state<SVGSVGElement | null>(null);
  let cursor = $state<[number, number] | null>(null);
  let down = false;
  let starting: Promise<void> | null = null;
  let released: [number, number] | null | false = false;
  let queued: [number, number, number][] = [];

  function stage(e: { clientX: number; clientY: number }): [number, number] {
    const r = svgEl!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * STAGE_W, ((e.clientY - r.top) / r.height) * STAGE_H];
  }
  const photo = (p: [number, number]) => displayToContent([p])[0] ?? null;
  const pressureOf = (e: PointerEvent) => (e.pointerType === 'pen' ? Math.max(0.02, e.pressure || 0.5) : 1);
  const hex = (rgb: [number, number, number]) =>
    '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

  function onDown(e: PointerEvent) {
    if (e.button !== 0 || !studio.hasImage) return;
    e.stopPropagation();
    e.preventDefault();
    const c = photo(stage(e));
    if (!c) return;
    if (e.altKey && (paint.mode === 'brush' || paint.mode === 'pencil')) {
      // Alt+click: pick the colour under the pointer
      const rgb = studio.readEditedPixel?.(c[0], c[1]);
      if (rgb) studio.fgColor = hex(rgb);
      return;
    }
    try {
      svgEl?.setPointerCapture(e.pointerId);
    } catch {
      /* gone */
    }
    down = true;
    released = false;
    queued = [];
    starting = startPaintStroke(c[0], c[1], pressureOf(e), e.shiftKey).then(() => {
      starting = null;
      for (const q of queued) continuePaintStroke(q[0], q[1], q[2]);
      queued = [];
      if (released !== false) endPaintStroke(...((released ?? []) as [number, number]));
    });
  }
  function onMove(e: PointerEvent) {
    const p = stage(e);
    cursor = p;
    if (!down) return;
    // every point the pointer passed through since the last frame (smooth lines with a fast hand or a pen)
    const evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    for (const ev of evs.length ? evs : [e]) {
      const c = photo(stage(ev));
      if (!c) continue;
      if (starting) queued.push([c[0], c[1], pressureOf(ev)]);
      else continuePaintStroke(c[0], c[1], pressureOf(ev));
    }
  }
  function onUp(e: PointerEvent) {
    if (!down) return;
    down = false;
    const c = photo(stage(e));
    if (starting) released = c;
    else if (c) endPaintStroke(c[0], c[1]);
    else endPaintStroke();
  }
  function onKey(e: KeyboardEvent) {
    const tg = e.target as HTMLElement | null;
    if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.tagName === 'SELECT' || tg.isContentEditable))
      return;
    if (e.ctrlKey || e.metaKey) return;
    if (e.key === '[' || e.key === ']' || e.key === '{' || e.key === '}') {
      const up = e.key === ']' || e.key === '}';
      if (e.shiftKey) paint.hardness = Math.max(0, Math.min(100, paint.hardness + (up ? 25 : -25)));
      else paint.size = Math.max(1, Math.min(2000, Math.round(paint.size * (up ? 1.15 : 1 / 1.15)) + (up ? 1 : 0)));
    } else if (/^[0-9]$/.test(e.key) && !e.altKey) {
      // 1–9, 0: opacity 10–90 %, 100 % (flow with Shift)
      const v = e.key === '0' ? 100 : Number(e.key) * 10;
      if (e.shiftKey) paint.flow = v;
      else paint.opacity = v;
    }
  }
  onDestroy(() => dropPaintSurface());

  // brush outline on screen
  let r = $derived((paint.size / 2 / Math.max(1, studio.imageDimensions.width)) * studio.contentRect.w * STAGE_W);
</script>

<svelte:window onkeydown={onKey} />

<svg
  bind:this={svgEl}
  viewBox="0 0 {STAGE_W} {STAGE_H}"
  preserveAspectRatio="none"
  role="application"
  aria-label="Painting brush"
  class="absolute inset-0 z-[20] h-full w-full touch-none {paint.busy ? 'cursor-wait' : 'cursor-none'}"
  onpointerdown={onDown}
  onpointermove={onMove}
  onpointerup={onUp}
  onpointercancel={onUp}
  onpointerleave={() => (cursor = null)}
>
  {#if cursor}
    {#if r >= 3}
      <circle
        cx={cursor[0]}
        cy={cursor[1]}
        {r}
        fill="none"
        stroke="#000"
        stroke-width="2.5"
        vector-effect="non-scaling-stroke"
      />
      <circle
        cx={cursor[0]}
        cy={cursor[1]}
        {r}
        fill="none"
        stroke="#fff"
        stroke-width="1.2"
        vector-effect="non-scaling-stroke"
      />
    {/if}
    <path
      d="M{cursor[0] - 5} {cursor[1]}h10M{cursor[0]} {cursor[1] - 5}v10"
      stroke="#000"
      stroke-width="2.5"
      vector-effect="non-scaling-stroke"
    />
    <path
      d="M{cursor[0] - 5} {cursor[1]}h10M{cursor[0]} {cursor[1] - 5}v10"
      stroke="#fff"
      stroke-width="1"
      vector-effect="non-scaling-stroke"
    />
  {/if}
</svg>
