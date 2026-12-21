<script lang="ts">
  /** Settings of the active fill layer: colour, gradient or pattern. */
  import { studio, type StudioLayer } from '../../studio.svelte';
  import { defaultFill, PATTERNS, type FillSpec, type FillType, type PatternId } from '../../layers/layerStack';

  let { layer }: { layer: StudioLayer } = $props();
  let f = $derived(layer.fill!);

  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Live change; one history step once the user pauses. */
  function set(patch: Partial<FillSpec>, label = 'Edit fill') {
    studio.updateLayer(layer.id, { fill: { ...f, ...patch } });
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => studio.pushSnapshot(label), 400);
  }
  function setType(t: FillType) {
    if (t === f.type) return;
    studio.updateLayer(layer.id, { fill: { ...defaultFill(t, f.color, f.color2) } });
    studio.pushSnapshot('Change fill type');
  }
</script>

<div class="space-y-1.5 rounded-none border border-[#353535] bg-[#1a1a1a] p-2 text-[10px] text-[#a5a5a5]">
  <div class="grid grid-cols-3 gap-0.5 rounded-none border border-[#2f2f2f] p-0.5" role="group" aria-label="Fill type">
    {#each [['solid', 'Colour'], ['gradient', 'Gradient'], ['pattern', 'Pattern']] as const as [t, label] (t)}
      <button
        type="button"
        aria-pressed={f.type === t}
        onclick={() => setType(t)}
        class="rounded-none py-0.5 cursor-pointer {f.type === t
          ? 'bg-[#2680eb] text-white font-medium'
          : 'hover:text-white'}"
      >
        {label}
      </button>
    {/each}
  </div>
  <div class="flex items-center gap-2">
    <label class="flex items-center gap-1">
      {f.type === 'pattern' ? 'Ink' : f.type === 'gradient' ? 'From' : 'Colour'}
      <input
        type="color"
        value={f.color}
        oninput={(e) => set({ color: (e.currentTarget as HTMLInputElement).value })}
        class="h-5 w-7 cursor-pointer rounded-none border border-[#444] bg-transparent"
      />
    </label>
    {#if f.type !== 'solid'}
      <label class="flex items-center gap-1">
        {f.type === 'pattern' ? 'Paper' : 'To'}
        <input
          type="color"
          value={f.color2}
          oninput={(e) => set({ color2: (e.currentTarget as HTMLInputElement).value })}
          class="h-5 w-7 cursor-pointer rounded-none border border-[#444] bg-transparent"
        />
      </label>
      <button
        type="button"
        title="Swap colours"
        onclick={() => set({ color: f.color2, color2: f.color, alpha: f.alpha2, alpha2: f.alpha }, 'Swap fill colours')}
        class="rounded-none px-1 hover:bg-[#333] hover:text-white cursor-pointer"
      >
        ⇄
      </button>
    {/if}
  </div>
  {#if f.type === 'gradient'}
    <div class="flex items-center gap-2">
      <select
        value={f.gradient ?? 'linear'}
        onchange={(e) =>
          set({ gradient: (e.currentTarget as HTMLSelectElement).value as 'linear' | 'radial' }, 'Gradient shape')}
        class="rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[10px] text-[#e2e2e2]"
      >
        <option value="linear">Linear</option>
        <option value="radial">Radial</option>
      </select>
      <label class="flex items-center gap-1 cursor-pointer" title="The end fades out instead of ending in a colour">
        <input
          type="checkbox"
          checked={(f.alpha2 ?? 1) < 0.5}
          onchange={(e) => set({ alpha2: (e.currentTarget as HTMLInputElement).checked ? 0 : 1 }, 'Gradient fade')}
        />Fade out
      </label>
    </div>
    <p class="text-[9.5px] text-[#7a7a7a]">Drag on the photo with the Gradient tool to set its direction.</p>
  {:else if f.type === 'pattern'}
    <select
      value={f.pattern ?? 'stripes'}
      onchange={(e) => set({ pattern: (e.currentTarget as HTMLSelectElement).value as PatternId }, 'Pattern')}
      class="w-full rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[10px] text-[#e2e2e2]"
    >
      {#each PATTERNS as [id, label] (id)}<option value={id}>{label}</option>{/each}
    </select>
    <label class="block">
      Scale <span class="float-right font-mono text-[#e2e2e2]">{Math.round((f.scale ?? 0.04) * 1000) / 10}%</span>
      <input
        type="range"
        min="0.5"
        max="30"
        step="0.5"
        value={(f.scale ?? 0.04) * 100}
        oninput={(e) => set({ scale: +(e.currentTarget as HTMLInputElement).value / 100 })}
        class="studio-range w-full"
      />
    </label>
    <label class="block">
      Angle <span class="float-right font-mono text-[#e2e2e2]">{f.angle ?? 0}°</span>
      <input
        type="range"
        min="-90"
        max="90"
        step="1"
        value={f.angle ?? 0}
        oninput={(e) => set({ angle: +(e.currentTarget as HTMLInputElement).value })}
        class="studio-range w-full"
      />
    </label>
  {/if}
</div>
