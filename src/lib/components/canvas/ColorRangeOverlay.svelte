<script lang="ts">
  /** While Colour Range is open: clicks on the photo pick colours; what isn't selected is dimmed. */
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio } from '../../studio.svelte';
  import { displayToContent } from '../../selection/classicSelect';
  import { colorRange, sampleColorRange } from '../../selection/colorRange.svelte';

  let el = $state<HTMLDivElement | null>(null);
  let cr = $derived(studio.contentRect);

  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const r = el!.getBoundingClientRect();
    const p: [number, number] = [
      ((e.clientX - r.left) / r.width) * STAGE_W,
      ((e.clientY - r.top) / r.height) * STAGE_H,
    ];
    const c = displayToContent([p])[0];
    if (c) void sampleColorRange(c[0], c[1], e.altKey ? 'minus' : e.shiftKey ? 'add' : 'set');
  }
</script>

<div
  bind:this={el}
  role="application"
  aria-label="Colour Range: click a colour"
  class="absolute inset-0 z-[22] cursor-crosshair"
  onpointerdown={down}
>
  {#if colorRange.tint}
    <img
      src={colorRange.tint}
      alt=""
      draggable="false"
      class="pointer-events-none absolute select-none"
      style="left:{cr.x * 100}%;top:{cr.y * 100}%;width:{cr.w * 100}%;height:{cr.h * 100}%;image-rendering:auto"
    />
  {/if}
</div>
