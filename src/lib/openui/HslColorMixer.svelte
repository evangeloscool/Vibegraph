<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    initialBand: z.enum(['red', 'orange', 'yellow', 'green', 'blue', 'purple']).optional(),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { defaultHslMixer, studio, type HslBandKey } from '../studio.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  const bands: { key: HslBandKey; label: string; dot: string }[] = [
    { key: 'red', label: 'Red', dot: '#ef4444' },
    { key: 'orange', label: 'Skin', dot: '#f97316' },
    { key: 'yellow', label: 'Yellow', dot: '#eab308' },
    { key: 'green', label: 'Green', dot: '#22c55e' },
    { key: 'blue', label: 'Sky', dot: '#3b82f6' },
    { key: 'purple', label: 'Purple', dot: '#a855f7' },
  ];

  let activeBand = $state<HslBandKey>('blue');

  $effect(() => {
    if (props.initialBand) activeBand = props.initialBand;
  });

  let current = $derived(studio.hslMixer[activeBand]);
  let hasAnyEdit = $derived(
    bands.some(({ key }) => {
      const b = studio.hslMixer[key];
      return b.hue !== 0 || b.sat !== 0 || b.lum !== 0;
    }),
  );

  function updateBand(field: 'hue' | 'sat' | 'lum', value: number) {
    studio.hslMixer = {
      ...studio.hslMixer,
      [activeBand]: { ...studio.hslMixer[activeBand], [field]: value },
    };
  }

  function resetBand() {
    studio.hslMixer = {
      ...studio.hslMixer,
      [activeBand]: { hue: 0, sat: 0, lum: 0 },
    };
    studio.pushSnapshot(`Reset HSL ${activeBand}`);
  }

  function resetAll() {
    studio.hslMixer = defaultHslMixer();
    studio.pushSnapshot('Reset HSL Mixer');
  }
</script>

<div class="space-y-2.5">
  <!-- Colour bands -->
  <div class="grid grid-cols-6 gap-1">
    {#each bands as b (b.key)}
      {@const val = studio.hslMixer[b.key]}
      {@const modified = val.hue !== 0 || val.sat !== 0 || val.lum !== 0}
      <button
        type="button"
        onclick={() => (activeBand = b.key)}
        class="relative rounded-none border py-1 flex flex-col items-center gap-0.5 cursor-pointer transition-colors {activeBand ===
        b.key
          ? 'border-[#2680eb] bg-[#2680eb]/20 text-white'
          : 'border-[#333333] bg-[#1a1a1a] text-[#a0a0a0] hover:border-[#4c4c4c] hover:text-white'}"
      >
        <span class="h-2.5 w-2.5 rounded-full ring-1 ring-white/20" style="background: {b.dot};"></span>
        <span class="text-[9px] leading-none">{b.label}</span>
        {#if modified}
          <span class="absolute top-0.5 right-0.5 h-1 w-1 rounded-full bg-[#38bdf8]"></span>
        {/if}
      </button>
    {/each}
  </div>

  <div class="rounded-none border border-[#323232] bg-[#191919] p-2 space-y-2">
    <div class="flex items-center justify-between text-[10px]">
      <span class="font-semibold text-[#dcdcdc] capitalize">{activeBand} Range</span>
      <div class="flex items-center gap-2">
        {#if current.hue !== 0 || current.sat !== 0 || current.lum !== 0}
          <button type="button" onclick={resetBand} class="text-[#8a8a8a] hover:text-white cursor-pointer">
            Reset Band
          </button>
        {/if}
        {#if hasAnyEdit}
          <button type="button" onclick={resetAll} class="text-[#7ab8ff] hover:text-white cursor-pointer">
            Reset All
          </button>
        {/if}
      </div>
    </div>

    <div class="space-y-1">
      <div class="flex justify-between text-[10px]">
        <span class="text-[#a5a5a5]">Hue</span>
        <span class="font-mono text-[#e2e2e2]">{current.hue > 0 ? `+${current.hue}` : current.hue}°</span>
      </div>
      <input
        type="range"
        min="-60"
        max="60"
        value={current.hue}
        oninput={(e) => updateBand('hue', Number((e.currentTarget as HTMLInputElement).value))}
        onchange={() => studio.pushSnapshot(`HSL ${activeBand} Hue`)}
        class="studio-range w-full"
      />
    </div>

    <div class="space-y-1">
      <div class="flex justify-between text-[10px]">
        <span class="text-[#a5a5a5]">Saturation</span>
        <span class="font-mono text-[#e2e2e2]">{current.sat > 0 ? `+${current.sat}` : current.sat}</span>
      </div>
      <input
        type="range"
        min="-100"
        max="100"
        value={current.sat}
        oninput={(e) => updateBand('sat', Number((e.currentTarget as HTMLInputElement).value))}
        onchange={() => studio.pushSnapshot(`HSL ${activeBand} Sat`)}
        class="studio-range w-full"
      />
    </div>

    <div class="space-y-1">
      <div class="flex justify-between text-[10px]">
        <span class="text-[#a5a5a5]">Luminance</span>
        <span class="font-mono text-[#e2e2e2]">{current.lum > 0 ? `+${current.lum}` : current.lum}</span>
      </div>
      <input
        type="range"
        min="-100"
        max="100"
        value={current.lum}
        oninput={(e) => updateBand('lum', Number((e.currentTarget as HTMLInputElement).value))}
        onchange={() => studio.pushSnapshot(`HSL ${activeBand} Lum`)}
        class="studio-range w-full"
      />
    </div>
  </div>
</div>
