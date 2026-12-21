<script lang="ts">
  /** Says and switches what the sliders and effects change. Only there while a layer is active. */
  import { layerScope } from '../../layers/layerScope.svelte';

  let candidate = $derived(layerScope.candidate);
</script>

{#if candidate}
  <div
    class="flex shrink-0 items-center gap-2 border-b border-[#28282d] px-2.5 py-1.5 text-[10.5px]"
    role="group"
    aria-label="What sliders and effects change"
  >
    <span class="shrink-0 text-[#9e9ea8]">Edit</span>
    {#each [{ id: candidate.id, label: candidate.name }, { id: null, label: 'Whole photo' }] as option (option.id)}
      {@const on = (layerScope.layer?.id ?? null) === option.id}
      <button
        type="button"
        aria-pressed={on}
        title={option.id
          ? `Sliders and effects change only "${option.label}"`
          : 'Sliders and effects change everything'}
        onclick={() => layerScope.use(option.id)}
        class="min-w-0 flex-1 truncate rounded-none px-2 py-1 cursor-pointer transition-colors {on
          ? 'bg-[#2680eb]/25 text-white'
          : 'bg-[#1c1c21] text-[#9a9aa8] hover:text-white'}"
      >
        {option.label}
      </button>
    {/each}
  </div>
{/if}
