<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    presets: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        exposure: z.number(),
        contrast: z.number(),
        warmth: z.number(),
        saturation: z.number(),
        vignette: z.number(),
        grain: z.number(),
        fade: z.number().optional(),
        highlights: z.number().optional(),
        shadows: z.number().optional(),
        tint: z.number().optional(),
        vibrance: z.number().optional(),
        grayscale: z.boolean().optional(),
      }),
    ),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { layerScope } from '../layers/layerScope.svelte';
  import { setLayerTone } from '../layers/smartObjects';
  import { defaultAdjustments, studio } from '../studio.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  function apply(preset: NonNullable<typeof props.presets>[number]) {
    const layer = layerScope.layer;
    if (!layer) return studio.applyPreset(preset);
    // start from neutral, as on the photo. A single layer gets no vignette.
    const values: Record<string, number> = {};
    for (const [key, neutral] of Object.entries(defaultAdjustments())) {
      if (typeof neutral !== 'number') continue;
      const v = (preset as Record<string, unknown>)[key];
      values[key] = typeof v === 'number' && key !== 'vignette' ? v : 0;
    }
    if (preset.grayscale) values.saturation = -100;
    setLayerTone(layer.id, values);
  }
</script>

<div class="grid grid-cols-2 gap-1.5">
  {#each props.presets ?? [] as preset (preset.id)}
    {@const active = !layerScope.layer && studio.adjustments.presetId === preset.id}
    <button
      type="button"
      onclick={() => apply(preset)}
      class="rounded-none border px-2 py-1.5 text-left text-[11px] transition-colors cursor-pointer {active
        ? 'border-[#2680eb] bg-[#2680eb]/18 text-[#e8f2ff] font-medium'
        : 'border-[#353535] bg-[#1e1e1e] text-[#c4c4c4] hover:border-[#4a4a4a] hover:bg-[#2a2a2a] hover:text-white'}"
    >
      <div class="truncate">{preset.name}</div>
    </button>
  {/each}
</div>
