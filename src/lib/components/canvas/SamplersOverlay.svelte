<script lang="ts">
  /** Numbered colour sampler pins. With the eyedropper: drag to move, Alt+click to remove. */
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio } from '../../studio.svelte';
  import { photoSpace } from '../../canvas/photoSpace.svelte';
  import { displayToContent } from '../../selection/classicSelect';
  import { currentSamplers, moveSampler, removeSampler, samplers } from '../../canvas/samplers.svelte';

  let svgEl = $state<SVGSVGElement | null>(null);
  const space = photoSpace();
  const disp = space.toStage;
  let pts = $derived(currentSamplers());
  let editable = $derived(studio.activeTool === 'eyedropper');
  let dragId: string | null = null;
  let k = $derived.by(() => {
    void studio.zoom;
    const r = svgEl?.getBoundingClientRect();
    return r && r.width ? STAGE_W / r.width : 1;
  });

  function down(e: PointerEvent, id: string) {
    if (!editable || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.altKey) return removeSampler(id);
    dragId = id;
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {
      /* gone */
    }
  }
  function move(e: PointerEvent) {
    if (!dragId || !svgEl) return;
    const r = svgEl.getBoundingClientRect();
    const c = displayToContent([
      [((e.clientX - r.left) / r.width) * STAGE_W, ((e.clientY - r.top) / r.height) * STAGE_H],
    ])[0];
    if (c) moveSampler(dragId, c[0], c[1]);
  }
</script>

{#if pts.length && (samplers.open || editable)}
  <svg
    bind:this={svgEl}
    viewBox="0 0 {STAGE_W} {STAGE_H}"
    preserveAspectRatio="none"
    aria-hidden="true"
    class="pointer-events-none absolute inset-0 z-[25] h-full w-full"
  >
    {#each pts as p, i (p.id)}
      {@const d = disp(p.u, p.v)}
      <g
        role="presentation"
        class={editable ? 'pointer-events-auto cursor-move' : ''}
        onpointerdown={(e) => down(e, p.id)}
        onpointermove={move}
        onpointerup={() => (dragId = null)}
      >
        <circle cx={d[0]} cy={d[1]} r={9 * k} fill="transparent" />
        <circle cx={d[0]} cy={d[1]} r={5 * k} fill="none" stroke="#000" stroke-width={2.5 * k} />
        <circle cx={d[0]} cy={d[1]} r={5 * k} fill="none" stroke="#fff" stroke-width={1.2 * k} />
        <line x1={d[0] - 9 * k} y1={d[1]} x2={d[0] + 9 * k} y2={d[1]} stroke="#fff" stroke-width={1 * k} />
        <line x1={d[0]} y1={d[1] - 9 * k} x2={d[0]} y2={d[1] + 9 * k} stroke="#fff" stroke-width={1 * k} />
        <text
          x={d[0] + 8 * k}
          y={d[1] + 16 * k}
          font-size={11 * k}
          font-weight="700"
          fill="#fff"
          stroke="#000"
          stroke-width={3 * k}
          paint-order="stroke"
        >
          {i + 1}
        </text>
      </g>
    {/each}
  </svg>
{/if}
