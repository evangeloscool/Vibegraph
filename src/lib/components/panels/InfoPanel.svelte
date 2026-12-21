<script lang="ts">
  /** Info panel (F8): colour under the pointer and at each colour sampler, from the edited photo. */
  import { onDestroy } from 'svelte';
  import { studio } from '../../studio.svelte';
  import { displayToContent } from '../../selection/classicSelect';
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import {
    clearSamplers,
    currentSamplers,
    readAt,
    removeSampler,
    samplers,
    type Reading,
  } from '../../canvas/samplers.svelte';

  let tick = $state(0);
  // the photo re-renders as you edit: refresh a few times a second while open
  const timer = setInterval(() => samplers.open && (tick += 1), 250);
  onDestroy(() => clearInterval(timer));

  function onMove(e: PointerEvent) {
    if (!samplers.open) return;
    const stage = document.querySelector('canvas[data-main-canvas]') as HTMLCanvasElement | null;
    const r = stage?.getBoundingClientRect();
    if (!r || e.clientX < r.left || e.clientY < r.top || e.clientX > r.right || e.clientY > r.bottom) {
      samplers.hover = null;
      return;
    }
    const c = displayToContent([
      [((e.clientX - r.left) / r.width) * STAGE_W, ((e.clientY - r.top) / r.height) * STAGE_H],
    ])[0];
    samplers.hover = c && c[0] >= 0 && c[1] >= 0 && c[0] <= 1 && c[1] <= 1 ? { u: c[0], v: c[1] } : null;
    tick += 1;
  }

  let hover = $derived.by((): Reading | null => {
    void tick;
    return samplers.hover ? readAt(samplers.hover.u, samplers.hover.v) : null;
  });
  let rows = $derived.by(() => {
    void tick;
    return currentSamplers().map((p) => ({ p, r: readAt(p.u, p.v) }));
  });
  let pos = $state<{ x: number; y: number } | null>(null);
  let grab: { dx: number; dy: number } | null = null;
</script>

<svelte:window onpointermove={onMove} />

{#if samplers.open && studio.hasImage}
  <div
    style={pos ? `left:${pos.x}px;top:${pos.y}px` : ''}
    class="fixed {pos
      ? ''
      : 'left-4 bottom-12'} z-40 w-[250px] rounded-none border border-[#3a3a3a] bg-[#1f1f21]/95 p-2.5 text-[10.5px] text-[#d6d6d6] shadow-2xl"
    role="dialog"
    aria-label="Info"
  >
    <div
      class="mb-1.5 flex items-center justify-between cursor-move"
      role="presentation"
      onpointerdown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        const b = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect();
        grab = { dx: e.clientX - b.left, dy: e.clientY - b.top };
        try {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {
          /* gone */
        }
      }}
      onpointermove={(e) =>
        grab && (pos = { x: Math.max(0, e.clientX - grab.dx), y: Math.max(0, e.clientY - grab.dy) })}
      onpointerup={() => (grab = null)}
    >
      <span class="font-semibold text-white">Info</span>
      <button
        type="button"
        onclick={() => (samplers.open = false)}
        aria-label="Close Info"
        class="rounded-none px-1 text-[#aaa] hover:bg-[#333] cursor-pointer"
      >
        ✕
      </button>
    </div>
    <div class="mb-2 rounded-none border border-[#333] bg-[#181818] p-1.5 font-mono">
      {#if hover}
        <div class="flex items-center gap-1.5">
          <span class="h-4 w-4 shrink-0 rounded-none border border-[#555]" style="background:{hover.hex}"></span>
          <span class="text-white">{hover.hex}</span>
          <span class="ml-auto text-[#8a8a8a]">x {hover.x} · y {hover.y}</span>
        </div>
        <div class="mt-1 grid grid-cols-3 gap-x-2 text-[10px]">
          <span>R {hover.r}</span><span>G {hover.g}</span><span>B {hover.b}</span>
          <span>H {hover.hsb[0]}°</span><span>S {hover.hsb[1]}%</span><span>B {hover.hsb[2]}%</span>
          <span>L {hover.lab[0]}</span><span>a {hover.lab[1]}</span><span>b {hover.lab[2]}</span>
        </div>
      {:else}
        <span class="text-[#777]">Point at the photo</span>
      {/if}
    </div>
    {#each rows as { p, r }, i (p.id)}
      <div class="mb-1 flex items-center gap-1.5 font-mono text-[10px]">
        <span class="w-3 font-bold text-white">{i + 1}</span>
        <span
          class="h-3.5 w-3.5 shrink-0 rounded-none border border-[#555]"
          style="background:{r?.hex ?? 'transparent'}"
        ></span>
        {#if r}
          <span class="flex-1 truncate">RGB {r.r},{r.g},{r.b} · L {r.lab[0]} a {r.lab[1]} b {r.lab[2]}</span>
        {:else}
          <span class="flex-1 text-[#777]">off screen</span>
        {/if}
        <button
          type="button"
          onclick={() => removeSampler(p.id)}
          aria-label="Remove sampler {i + 1}"
          class="rounded-none px-1 text-[#888] hover:bg-[#333] hover:text-white cursor-pointer"
        >
          ✕
        </button>
      </div>
    {/each}
    <div class="mt-1.5 flex items-center justify-between text-[9.5px] text-[#8a8a8a]">
      <span>Shift+click with the eyedropper (I) pins a sampler</span>
      {#if rows.length}<button
          type="button"
          onclick={clearSamplers}
          class="rounded-none px-1 text-[#bbb] hover:bg-[#333] cursor-pointer"
        >
          Clear
        </button>{/if}
    </div>
  </div>
{/if}
