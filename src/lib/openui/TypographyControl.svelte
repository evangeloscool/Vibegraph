<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    defaultTitle: z.string(),
    defaultSubtitle: z.string().optional(),
    defaultPosition: z.enum(['top', 'center', 'bottom']).optional(),
    defaultStyle: z.enum(['editorial', 'swiss', 'mono']).optional(),
  });
</script>

<script lang="ts">
  /**
   * AI-suggested headline card. Adds the headline (and subhead) as ordinary text layers that the
   * Text panel (T) edits; nothing is placed until the user clicks "Add to photo".
   */
  import { untrack } from 'svelte';
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio } from '../studio.svelte';
  import { titleToTextLayers, type LegacyTitle } from '../text/textLayers';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  let title = $state(untrack(() => props.defaultTitle ?? ''));
  let subtitle = $state(untrack(() => props.defaultSubtitle ?? ''));
  let position = $state<LegacyTitle['position']>(untrack(() => props.defaultPosition ?? 'top'));
  let style = $state<LegacyTitle['style']>(untrack(() => props.defaultStyle ?? 'editorial'));
  let color = $state('#ffffff');
  const swatches = ['#ffffff', '#f5e6c8', '#141416', '#2680eb', '#ef4444'];

  function add() {
    if (!studio.hasImage || !title.trim()) return;
    const layers = titleToTextLayers({ title, subtitle, position, style, color });
    studio.textLayers = [...studio.textLayers, ...layers];
    studio.activeTextId = layers[0].id;
    studio.pushSnapshot('Add headline');
    studio.openSidePanel?.('text');
  }
</script>

<div class="space-y-2.5">
  <div>
    <label class="text-[10px] text-[#909090] block" for="typo-headline">Headline</label>
    <input
      id="typo-headline"
      bind:value={title}
      class="mt-1 w-full rounded-none border border-[#3a3a3a] bg-[#1c1c1c] px-2 py-1 text-[12px] text-white outline-none focus:border-[#2680eb]"
    />
  </div>
  <div>
    <label class="text-[10px] text-[#909090] block" for="typo-sub">Subhead</label>
    <input
      id="typo-sub"
      bind:value={subtitle}
      class="mt-1 w-full rounded-none border border-[#3a3a3a] bg-[#1c1c1c] px-2 py-1 text-[12px] text-white outline-none focus:border-[#2680eb]"
    />
  </div>
  <div class="grid grid-cols-3 gap-1">
    {#each ['top', 'center', 'bottom'] as const as pos (pos)}
      <button
        type="button"
        onclick={() => (position = pos)}
        class="rounded-none border py-1 text-[11px] capitalize cursor-pointer {position === pos
          ? 'border-[#2680eb] bg-[#2680eb]/20 text-white'
          : 'border-[#3a3a3a] text-[#b0b0b0] hover:text-white'}"
      >
        {pos}
      </button>
    {/each}
  </div>
  <div class="grid grid-cols-3 gap-1">
    {#each [['editorial', 'Editorial', 'Georgia, serif'], ['swiss', 'Swiss', 'Inter, "Segoe UI", sans-serif'], ['mono', 'Mono', 'Consolas, monospace']] as const as [id, label, family] (id)}
      <button
        type="button"
        onclick={() => (style = id)}
        style="font-family: {family}"
        class="rounded-none border py-1 text-[11px] cursor-pointer {style === id
          ? 'border-[#2680eb] bg-[#2680eb]/20 text-white'
          : 'border-[#3a3a3a] text-[#b0b0b0] hover:text-white'}"
      >
        {label}
      </button>
    {/each}
  </div>
  <div class="flex items-center gap-1.5">
    {#each swatches as c (c)}
      <button
        type="button"
        aria-label="Colour {c}"
        onclick={() => (color = c)}
        class="h-4 w-4 rounded-none border cursor-pointer {color === c ? 'border-white scale-110' : 'border-[#555]'}"
        style="background: {c}"
      ></button>
    {/each}
  </div>
  <div class="flex gap-1.5">
    <button
      type="button"
      disabled={!studio.hasImage || !title.trim()}
      onclick={add}
      class="flex-1 rounded-none bg-[#2680eb] py-1.5 text-[11px] font-medium text-white hover:bg-[#3b8ff5] disabled:opacity-40 cursor-pointer"
    >
      Add to photo
    </button>
    <button
      type="button"
      onclick={() => studio.openSidePanel?.('text')}
      class="rounded-none border border-[#3a3a3a] px-2 text-[11px] text-[#cfcfcf] hover:text-white cursor-pointer"
    >
      Text panel
    </button>
  </div>
</div>
