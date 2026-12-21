<script lang="ts">
  /** History brush (Y): paint an earlier step back in; Alt paints it away; [ and ] change the size. */
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio } from '../../studio.svelte';
  import { displayToContent } from '../../selection/classicSelect';
  import {
    historyBrush,
    startHistoryStroke,
    continueHistoryStroke,
    endHistoryStroke,
  } from '../../retouch/historyBrush.svelte';

  let svgEl = $state<SVGSVGElement | null>(null);
  let cursor = $state<[number, number] | null>(null);
  let down = false;
  let starting: Promise<void> | null = null;
  let released = false;

  function stage(e: PointerEvent): [number, number] {
    const r = svgEl!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * STAGE_W, ((e.clientY - r.top) / r.height) * STAGE_H];
  }
  const photo = (p: [number, number]) => displayToContent([p])[0] ?? null;

  function onDown(e: PointerEvent) {
    if (e.button !== 0 || !studio.hasImage) return;
    e.stopPropagation();
    e.preventDefault();
    const c = photo(stage(e));
    if (!c) return;
    try {
      svgEl?.setPointerCapture(e.pointerId);
    } catch {
      /* gone */
    }
    down = true;
    released = false;
    starting = startHistoryStroke(c[0], c[1], e.altKey).then(() => {
      starting = null;
      if (released) endHistoryStroke();
    });
  }
  function onMove(e: PointerEvent) {
    const p = stage(e);
    cursor = p;
    if (!down || starting) return;
    const c = photo(p);
    if (c) continueHistoryStroke(c[0], c[1]);
  }
  function onUp() {
    if (!down) return;
    down = false;
    if (starting) released = true;
    else endHistoryStroke();
  }
  function onKey(e: KeyboardEvent) {
    const tg = e.target as HTMLElement | null;
    if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.tagName === 'SELECT')) return;
    if (e.key === '[' || e.key === ']')
      historyBrush.size = Math.max(0.003, Math.min(0.3, historyBrush.size * (e.key === ']' ? 1.15 : 1 / 1.15)));
  }
  // brush radius on screen
  let r = $derived(historyBrush.size * Math.min(studio.contentRect.w * STAGE_W, studio.contentRect.h * STAGE_H));
</script>

<svelte:window onkeydown={onKey} />

<svg
  bind:this={svgEl}
  viewBox="0 0 {STAGE_W} {STAGE_H}"
  preserveAspectRatio="none"
  role="application"
  aria-label="History brush"
  class="absolute inset-0 z-[20] h-full w-full {historyBrush.busy ? 'cursor-wait' : 'cursor-none'}"
  onpointerdown={onDown}
  onpointermove={onMove}
  onpointerup={onUp}
  onpointercancel={onUp}
  onpointerleave={() => (cursor = null)}
>
  {#if cursor}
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
    <circle
      cx={cursor[0]}
      cy={cursor[1]}
      r={r * (1 - historyBrush.softness / 100)}
      fill="none"
      stroke="#fff"
      stroke-opacity="0.5"
      stroke-dasharray="3 3"
      stroke-width="1"
      vector-effect="non-scaling-stroke"
    />
  {/if}
</svg>
