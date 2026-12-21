<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    defaultBrushSize: z.number().optional(),
    tip: z.string(),
    intents: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        description: z.string(),
        prompt: z.string(),
      }),
    ),
  });
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio } from '../studio.svelte';
  import { deselect } from '../selection/classicSelect';

  let { props }: ComponentRenderProps<typeof schema> = $props();
  let selectedId = $state<string>('');
  const selected = $derived(studio.selectedObject?.maskDataUrl ? studio.selectedObject : null);

  onMount(() => {
    // A delayed panel must not steal focus from the newly selected tool.
    if (props.defaultBrushSize) studio.localBrush.size = props.defaultBrushSize / 640;
    if (props.intents?.length) {
      selectedId = props.intents[0].id;
      studio.inpaintPrompt = props.intents[0].prompt;
    }
    return () => (studio.inpaintPrompt = '');
  });
</script>

<div class="space-y-2.5">
  <div class="flex items-center justify-between">
    <button
      type="button"
      onclick={() => (studio.maskMode = !studio.maskMode)}
      class="rounded-none border px-2 py-1 text-[11px] cursor-pointer {studio.maskMode
        ? 'border-[#2680eb] bg-[#2680eb]/20 text-white font-medium'
        : 'border-[#3a3a3a] bg-[#1d1d1d] text-[#c4c4c4]'}"
    >
      {studio.maskMode ? 'Mask Brush Active' : 'Paint with Mask Brush'}
    </button>
    <button
      type="button"
      onclick={() => deselect()}
      disabled={!selected}
      class="text-[11px] text-[#8f8f8f] hover:text-white cursor-pointer disabled:opacity-40"
    >
      Deselect
    </button>
  </div>

  <p class="text-[11px] {selected ? 'text-[#b7d8ff]' : 'text-[#8f8f8f]'}">
    {selected ? `Filling: ${selected.shortLabel}` : 'Select something with any tool, or paint over it.'}
  </p>

  <div class="space-y-1">
    <div class="flex justify-between text-[11px]">
      <span class="text-[#a5a5a5]">Brush Size</span>
      <span class="font-mono text-[10px] text-[#e2e2e2]">{Math.round(studio.localBrush.size * 100)}</span>
    </div>
    <input
      type="range"
      min="0.01"
      max="0.3"
      step="0.005"
      bind:value={studio.localBrush.size}
      class="studio-range w-full"
    />
  </div>

  <button
    type="button"
    onclick={() => void studio.healMaskedArea?.()}
    disabled={!selected}
    title="Fill the selected mask from its surroundings, offline (Spot Healing)"
    class="flex w-full items-center justify-between rounded-none border border-[#2f6f52] bg-[#123326] px-2.5 py-1.5 text-left cursor-pointer hover:border-[#34d399] disabled:cursor-default disabled:opacity-45"
  >
    <span>
      <span class="block text-[11px] font-medium text-[#d1fae5]">Heal Mask Area</span>
      <span class="block text-[10px] text-[#86b8a2]">Offline spot healing: blends the spot into its surroundings</span>
    </span>
    <span class="font-mono text-[9px] text-[#6ee7b7]">J</span>
  </button>

  <div class="space-y-1">
    {#each props.intents ?? [] as item (item.id)}
      {@const active = selectedId === item.id}
      <button
        type="button"
        onclick={() => {
          selectedId = item.id;
          studio.inpaintPrompt = item.prompt;
        }}
        class="w-full rounded-none border px-2.5 py-1.5 text-left cursor-pointer {active
          ? 'border-[#2680eb] bg-[#2680eb]/18'
          : 'border-[#353535] bg-[#1d1d1d] hover:border-[#484848]'}"
      >
        <div class="text-[11px] font-medium {active ? 'text-white' : 'text-[#dcdcdc]'}">{item.label}</div>
        <div class="text-[10px] text-[#8a8a8a]">{item.description}</div>
      </button>
    {/each}
  </div>
</div>
