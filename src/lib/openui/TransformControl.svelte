<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    defaultAspect: z.enum(['free', '1:1', '4:5', '16:9', '3:2', '9:16']).optional(),
  });
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import { defaultTransform, studio } from '../studio.svelte';
  import ScrubValue from '../components/controls/ScrubValue.svelte';
  import AngleDial from '../components/controls/AngleDial.svelte';

  onMount(() => {
    studio.activeTool = 'crop';
  });
</script>

<div class="space-y-2.5">
  <div class="space-y-1.5">
    <div class="flex items-center justify-between">
      <span class="text-[11px] text-[#9e9ea8]">Aspect Ratio</span>
      <button
        type="button"
        onclick={() => {
          studio.transform = defaultTransform();
          studio.pushSnapshot('Reset Crop');
        }}
        class="text-[10.5px] text-[#8e8e9c] hover:text-white transition-colors cursor-pointer"
      >
        Reset
      </button>
    </div>
    <div class="grid grid-cols-6 gap-1">
      {#each ['free', '1:1', '4:5', '16:9', '3:2', '9:16'] as const as ratio}
        <button
          type="button"
          onclick={() => {
            studio.activeTool = 'crop';
            studio.setCropAspect(ratio);
            studio.pushSnapshot(`Crop ${ratio}`);
          }}
          class="rounded-none py-1 text-[10.5px] uppercase transition-colors cursor-pointer {studio.transform.aspect ===
          ratio
            ? 'bg-[#2680eb]/20 text-white font-medium'
            : 'bg-[#1a1a1f] text-[#9e9ea8] hover:text-white'}"
        >
          {ratio}
        </button>
      {/each}
    </div>
  </div>

  <div class="flex items-center gap-1.5">
    <div class="flex flex-1 items-center justify-between gap-2 rounded-none bg-[#1a1a1f] px-2.5 py-1 text-[11px]">
      <button
        type="button"
        onclick={() => (studio.transform.straighten = 0)}
        title="Click to reset to 0°"
        class="text-[#9e9ea8] hover:text-white transition-colors cursor-pointer"
      >
        Rotate
      </button>
      <ScrubValue bind:value={studio.transform.straighten} min={-45} max={45} step={0.5} suffix="°" />
    </div>
    <AngleDial bind:value={studio.transform.straighten} min={-45} max={45} step={0.5} />
    <div class="flex items-center gap-1 shrink-0">
      <button
        type="button"
        title="Rotate 90° left"
        aria-label="Rotate 90 degrees left"
        onclick={() => studio.rotate90(-90)}
        class="grid h-7 w-7 place-items-center rounded-none bg-[#1a1a1f] text-[#b4b4c0] hover:bg-[#24242c] hover:text-white transition-colors cursor-pointer"
      >
        <svg
          class="h-3.5 w-3.5"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M4 6.5A4.5 4.5 0 1 1 5.3 11.2" /><path d="M4 3.5v3h3" />
        </svg>
      </button>
      <button
        type="button"
        title="Rotate 90° right"
        aria-label="Rotate 90 degrees right"
        onclick={() => studio.rotate90(90)}
        class="grid h-7 w-7 place-items-center rounded-none bg-[#1a1a1f] text-[#b4b4c0] hover:bg-[#24242c] hover:text-white transition-colors cursor-pointer"
      >
        <svg
          class="h-3.5 w-3.5"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M12 6.5A4.5 4.5 0 1 0 10.7 11.2" /><path d="M12 3.5v3H9" />
        </svg>
      </button>
      <button
        type="button"
        title="Flip horizontal"
        aria-label="Flip horizontal"
        onclick={() => {
          studio.transform.flipH = !studio.transform.flipH;
          studio.pushSnapshot('Flip H');
        }}
        class="grid h-7 w-7 place-items-center rounded-none transition-colors cursor-pointer {studio.transform.flipH
          ? 'bg-[#2680eb]/20 text-white'
          : 'bg-[#1a1a1f] text-[#b4b4c0] hover:bg-[#24242c] hover:text-white'}"
      >
        <svg
          class="h-3.5 w-3.5"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M8 2.5v11" stroke-dasharray="1.5 1.5" /><path d="M5.5 4.5L2.5 8l3 3.5z" /><path
            d="M10.5 4.5l3 3.5-3 3.5z"
          />
        </svg>
      </button>
      <button
        type="button"
        title="Flip vertical"
        aria-label="Flip vertical"
        onclick={() => {
          studio.transform.flipV = !studio.transform.flipV;
          studio.pushSnapshot('Flip V');
        }}
        class="grid h-7 w-7 place-items-center rounded-none transition-colors cursor-pointer {studio.transform.flipV
          ? 'bg-[#2680eb]/20 text-white'
          : 'bg-[#1a1a1f] text-[#b4b4c0] hover:bg-[#24242c] hover:text-white'}"
      >
        <svg
          class="h-3.5 w-3.5"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M2.5 8h11" stroke-dasharray="1.5 1.5" /><path d="M4.5 5.5L8 2.5l3.5 3z" /><path
            d="M4.5 10.5L8 13.5l3.5-3z"
          />
        </svg>
      </button>
    </div>
  </div>
</div>
