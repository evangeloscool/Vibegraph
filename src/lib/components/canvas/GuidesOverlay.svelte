<script lang="ts">
  /**
   * Guides (cyan) and the lines a drag snapped to (magenta), drawn over the photo. With the
   * Move or Select tool (or the Hand), drag a guide to move it, off the photo or double-click
   * to delete it.
   */
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio } from '../../studio.svelte';
  import { photoSpace } from '../../canvas/photoSpace.svelte';

  let svgEl = $state<SVGSVGElement | null>(null);
  const space = photoSpace();
  let interactive = $derived(
    studio.activeTool === 'move' || studio.activeTool === 'select' || studio.activeTool === 'hand',
  );

  const disp = space.toStage;
  function seg(axis: 'x' | 'y', pos: number) {
    const a = axis === 'x' ? disp(pos, -0.2) : disp(-0.2, pos);
    const b = axis === 'x' ? disp(pos, 1.2) : disp(1.2, pos);
    return { x1: a[0], y1: a[1], x2: b[0], y2: b[1] };
  }
  const toPhoto = (e: PointerEvent) => space.pointerOnPhoto(e, svgEl!);

  let dragging = $state<{ id: string; axis: 'x' | 'y' } | null>(null);
  function down(e: PointerEvent, id: string, axis: 'x' | 'y') {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      svgEl?.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    dragging = { id, axis };
  }
  function move(e: PointerEvent) {
    if (!dragging) return;
    const p = toPhoto(e);
    const raw = dragging.axis === 'x' ? p[0] : p[1];
    const n = dragging.axis === 'x' ? studio.imageDimensions.width : studio.imageDimensions.height;
    studio.moveGuide(dragging.id, Math.round(raw * n) / n);
    offPhoto = raw < -0.01 || raw > 1.01;
  }
  let offPhoto = $state(false);
  function up() {
    if (dragging && offPhoto) studio.removeGuide(dragging.id);
    dragging = null;
    offPhoto = false;
  }
</script>

<svg
  bind:this={svgEl}
  viewBox="0 0 {STAGE_W} {STAGE_H}"
  preserveAspectRatio="none"
  class="pointer-events-none absolute inset-0 z-[23] h-full w-full"
  role="presentation"
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
>
  {#if studio.showGuides}
    {#each studio.guides as g (g.id)}
      {#if g.pos >= 0}
        {@const s = seg(g.axis, g.pos)}
        <line
          {...s}
          stroke="#22d3ee"
          stroke-width="1"
          vector-effect="non-scaling-stroke"
          opacity={dragging?.id === g.id && offPhoto ? 0.3 : 0.9}
        />
        {#if interactive}
          <line
            {...s}
            stroke="transparent"
            stroke-width="7"
            vector-effect="non-scaling-stroke"
            role="presentation"
            class="pointer-events-auto {g.axis === 'x' ? 'cursor-col-resize' : 'cursor-row-resize'}"
            onpointerdown={(e) => down(e, g.id, g.axis)}
            ondblclick={() => studio.removeGuide(g.id)}
          />
        {/if}
      {/if}
    {/each}
  {/if}
  {#each studio.snapLines as l, i (i)}
    <line
      {...seg(l.axis, l.pos)}
      stroke="#f0abfc"
      stroke-width="1"
      stroke-dasharray="4 3"
      vector-effect="non-scaling-stroke"
    />
  {/each}
</svg>
