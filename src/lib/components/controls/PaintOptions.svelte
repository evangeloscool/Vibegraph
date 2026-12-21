<script lang="ts">
  /** Options bar of the painting brush (paint/paintBrush.svelte.ts). */
  import { studio } from '../../studio.svelte';
  import { paint, paintable, PAINT_MODES, PAINT_TIPS } from '../../paint/paintBrush.svelte';

  let more = $state(false);
  const num = (e: Event) => Number((e.currentTarget as HTMLInputElement).value);
  let target = $derived.by(() => {
    const l = studio.activeLayer;
    if (paintable(l) && l.visible !== false) return `on ${l.name}`;
    if (paint.mode === 'eraser') return 'pick a pixel layer to erase';
    return paint.mode === 'smudge' ? 'on a new layer (it picks up colour from everything you see)' : 'on a new layer';
  });
</script>

<div
  class="flex items-center gap-1 shrink-0"
  title="Foreground and background colours (Alt+click the photo picks a colour)"
>
  <input
    type="color"
    bind:value={studio.fgColor}
    aria-label="Brush colour"
    class="h-5 w-6 cursor-pointer rounded-none border border-[#555] bg-transparent"
  />
  <button
    type="button"
    title="Swap colours (X)"
    aria-label="Swap colours"
    onclick={() => ([studio.fgColor, studio.bgColor] = [studio.bgColor, studio.fgColor])}
    class="rounded-none px-1 text-[#ccc] hover:bg-[#3a3a3a] cursor-pointer"
  >
    ⇄
  </button>
  <input
    type="color"
    bind:value={studio.bgColor}
    aria-label="Background colour"
    class="h-5 w-6 cursor-pointer rounded-none border border-[#555] bg-transparent"
  />
</div>
<div
  class="flex items-center rounded-none border border-[#3a3a3a] overflow-hidden shrink-0"
  role="group"
  aria-label="Brush mode"
>
  {#each PAINT_MODES as [k, label, tip] (k)}
    <button
      type="button"
      title={tip}
      aria-pressed={paint.mode === k}
      onclick={() => (paint.mode = k)}
      class="px-1.5 py-0.5 cursor-pointer {paint.mode === k
        ? 'bg-[#2680eb] text-white font-medium'
        : 'text-[#bdbdbd] hover:bg-[#3a3a3a]'}"
    >
      {label}
    </button>
  {/each}
</div>
{#if paint.mode !== 'pencil'}
  <label class="flex items-center gap-1 text-[#a8a8a8] shrink-0">
    Tip
    <select
      bind:value={paint.tip}
      class="rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[10.5px] text-[#e2e2e2]"
    >
      {#each PAINT_TIPS as [k, label] (k)}<option value={k}>{label}</option>{/each}
    </select>
  </label>
{/if}
<label class="flex items-center gap-1.5 text-[#a8a8a8] shrink-0" title="[ and ] change it">
  Size
  <input
    type="range"
    min="1"
    max="500"
    step="1"
    value={Math.min(500, paint.size)}
    oninput={(e) => (paint.size = num(e))}
    class="studio-range w-20"
  />
  <input
    type="number"
    min="1"
    max="2000"
    value={paint.size}
    onchange={(e) => (paint.size = Math.max(1, Math.min(2000, num(e) || 1)))}
    aria-label="Size in pixels"
    class="w-11 rounded-none border border-[#3a3a3a] bg-[#262626] px-1 text-[10.5px] text-[#e2e2e2]"
  />
</label>
{#if paint.mode !== 'pencil'}
  <label class="flex items-center gap-1.5 text-[#a8a8a8] shrink-0" title="Shift+[ and Shift+] change it">
    Hardness
    <input type="range" min="0" max="100" bind:value={paint.hardness} class="studio-range w-14" />
  </label>
{/if}
{#if paint.mode === 'smudge'}
  <label class="flex items-center gap-1.5 text-[#a8a8a8] shrink-0">
    Strength
    <input type="range" min="1" max="100" bind:value={paint.strength} class="studio-range w-16" />
  </label>
{:else}
  <label class="flex items-center gap-1.5 text-[#a8a8a8] shrink-0" title="Most a stroke covers (keys 1–0)">
    Opacity
    <input type="range" min="1" max="100" bind:value={paint.opacity} class="studio-range w-14" /><span
      class="w-7 tabular-nums text-[#ddd]"
    >
      {paint.opacity}%
    </span>
  </label>
  <label
    class="flex items-center gap-1.5 text-[#a8a8a8] shrink-0"
    title="How much each dab adds; low flow builds up as you go over (Shift+1–0)"
  >
    Flow
    <input type="range" min="1" max="100" bind:value={paint.flow} class="studio-range w-14" /><span
      class="w-7 tabular-nums text-[#ddd]"
    >
      {paint.flow}%
    </span>
  </label>
{/if}
<div class="relative shrink-0">
  <button
    type="button"
    onclick={() => (more = !more)}
    aria-expanded={more}
    title="More brush settings"
    class="rounded-none px-1.5 py-0.5 text-[#ccc] hover:bg-[#3a3a3a] cursor-pointer"
  >
    More ▾
  </button>
  {#if more}
    <div
      class="absolute left-0 top-full z-40 mt-1 w-56 space-y-1.5 rounded-none border border-[#3a3a3a] bg-[#1d1d1f] p-2 text-[10.5px] text-[#a8a8a8] shadow-xl"
    >
      <label class="grid grid-cols-[64px_1fr_28px] items-center gap-1.5">
        Spacing
        <input type="range" min="1" max="200" bind:value={paint.spacing} class="studio-range" /><span
          class="text-right text-[#ddd]"
        >
          {paint.spacing}%
        </span>
      </label>
      <label
        class="grid grid-cols-[64px_1fr_28px] items-center gap-1.5"
        title="Steadies the line: it trails the pointer a little"
      >
        Smoothing
        <input type="range" min="0" max="100" bind:value={paint.smoothing} class="studio-range" /><span
          class="text-right text-[#ddd]"
        >
          {paint.smoothing}%
        </span>
      </label>
      {#if paint.tip === 'flat' && paint.mode !== 'pencil'}
        <label class="grid grid-cols-[64px_1fr_28px] items-center gap-1.5">
          Angle
          <input type="range" min="-90" max="90" bind:value={paint.angle} class="studio-range" /><span
            class="text-right text-[#ddd]"
          >
            {paint.angle}°
          </span>
        </label>
      {/if}
      <p class="pt-1 text-[#888]">Pen pressure changes</p>
      <label class="flex items-center gap-1.5"><input type="checkbox" bind:checked={paint.pressureSize} /> Size</label>
      {#if paint.mode !== 'smudge'}<label class="flex items-center gap-1.5">
          <input type="checkbox" bind:checked={paint.pressureOpacity} /> Opacity
        </label>{/if}
    </div>
  {/if}
</div>
<span
  class="text-[#a8a8a8] truncate"
  title="Painting {target} · Shift+click draws a straight line · an active selection limits the paint"
>
  Painting {target} · Shift+click: line
</span>
