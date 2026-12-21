<script lang="ts">
  /** Colour Range dialog (Select › Colour Range). */
  import { studio } from '../../studio.svelte';
  import {
    applyColorRange,
    closeColorRange,
    colorRange,
    RANGE_MODES,
    updateColorRange,
    type RangeMode,
  } from '../../selection/colorRange.svelte';

  let timer: ReturnType<typeof setTimeout> | null = null;
  // drag the dialog by its title
  let pos = $state<{ x: number; y: number } | null>(null);
  let grab: { dx: number; dy: number } | null = null;
  function grabDown(e: PointerEvent) {
    if ((e.target as HTMLElement).closest('button')) return;
    const box = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect();
    grab = { dx: e.clientX - box.left, dy: e.clientY - box.top };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* gone */
    }
  }
  function grabMove(e: PointerEvent) {
    if (!grab) return;
    pos = {
      x: Math.max(0, Math.min(window.innerWidth - 260, e.clientX - grab.dx)),
      y: Math.max(0, Math.min(window.innerHeight - 60, e.clientY - grab.dy)),
    };
  }
  function later() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void updateColorRange(), 60);
  }
  function onKey(e: KeyboardEvent) {
    if (!colorRange.open) return;
    const tg = e.target as HTMLElement | null;
    if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA') && (tg as HTMLInputElement).type !== 'range')
      return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeColorRange();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void applyColorRange();
    }
  }
</script>

<svelte:window onkeydown={onKey} />

{#if colorRange.open}
  <div
    style={pos ? `left:${pos.x}px;top:${pos.y}px` : ''}
    class="fixed {pos
      ? ''
      : 'right-[330px] top-20'} z-50 w-[260px] rounded-none border border-[#3a3a3a] bg-[#1f1f21] p-3 text-[11px] text-[#d6d6d6] shadow-2xl"
    role="dialog"
    aria-label="Colour Range"
  >
    <div
      class="mb-2 flex items-center justify-between cursor-move"
      role="presentation"
      onpointerdown={grabDown}
      onpointermove={grabMove}
      onpointerup={() => (grab = null)}
    >
      <span class="font-semibold text-white">Colour Range</span>
      <button
        type="button"
        onclick={closeColorRange}
        aria-label="Close"
        class="rounded-none px-1 text-[#aaa] hover:bg-[#333] cursor-pointer"
      >
        ✕
      </button>
    </div>
    <label class="mb-2 block">
      Select
      <select
        value={colorRange.mode}
        onchange={(e) => {
          colorRange.mode = (e.currentTarget as HTMLSelectElement).value as RangeMode;
          later();
        }}
        class="mt-0.5 w-full rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-1 text-[11px] text-[#e2e2e2]"
      >
        {#each RANGE_MODES as [id, label] (id)}<option value={id}>{label}</option>{/each}
      </select>
    </label>
    {#if colorRange.mode === 'sampled'}
      <p class="mb-2 text-[10px] leading-snug text-[#8a8a8a]">
        Click a colour on the photo · Shift+click adds one · Alt+click takes one away
      </p>
    {/if}
    <label class="mb-2 block">
      Fuzziness <span class="float-right font-mono text-white">{colorRange.fuzziness}</span>
      <input
        type="range"
        min="1"
        max="200"
        bind:value={colorRange.fuzziness}
        oninput={later}
        class="studio-range w-full"
      />
    </label>
    <div
      class="relative mb-2 grid min-h-24 place-items-center overflow-hidden rounded-none border border-[#333] bg-black"
    >
      {#if colorRange.preview}
        <img
          src={colorRange.preview}
          alt="Selection preview: white is selected"
          class="max-h-44 w-full object-contain"
        />
      {:else}
        <span class="p-4 text-[10px] text-[#777]">
          {colorRange.mode === 'sampled' ? 'Click the photo to pick a colour' : 'Working…'}
        </span>
      {/if}
      {#if colorRange.busy}<span class="absolute right-1 top-1 text-[9px] text-[#aaa]">…</span>{/if}
    </div>
    <div class="mb-2 flex items-center justify-between text-[10px] text-[#9a9a9a]">
      <label class="flex items-center gap-1 cursor-pointer">
        <input type="checkbox" bind:checked={colorRange.invert} onchange={later} />Invert
      </label>
      <span>{Math.round(colorRange.coverage * 100)}% of the photo</span>
    </div>
    <div class="mb-2 flex items-center gap-1 text-[10px]" role="group" aria-label="Combine with selection">
      {#each [['new', 'New'], ['add', 'Add'], ['subtract', 'Subtract'], ['intersect', 'Intersect']] as const as [id, label] (id)}
        <button
          type="button"
          aria-pressed={studio.selectOp === id}
          onclick={() => (studio.selectOp = id)}
          class="rounded-none px-1.5 py-0.5 cursor-pointer {studio.selectOp === id
            ? 'bg-[#454545] text-white'
            : 'text-[#bdbdbd] hover:bg-[#333]'}"
        >
          {label}
        </button>
      {/each}
    </div>
    <div class="flex justify-end gap-1.5">
      <button
        type="button"
        onclick={closeColorRange}
        class="rounded-none px-2 py-1 text-[#ccc] hover:bg-[#333] cursor-pointer"
      >
        Cancel
      </button>
      <button
        type="button"
        onclick={() => void applyColorRange()}
        class="rounded-none bg-[#2680eb] px-3 py-1 text-white cursor-pointer"
      >
        OK
      </button>
    </div>
  </div>
{/if}
