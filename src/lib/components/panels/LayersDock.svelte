<script lang="ts">
  /**
   * Layers panel, docked under the AI sidebar and always visible while the photo has
   * layers. It is drawn with OpenUI components from a fixed program (never AI-generated),
   * so it stays put while the AI rewrites the sidebar above it.
   */
  import { Renderer } from '@openuidev/svelte-lang';
  import { vibegraphLibrary } from '../../openui/library';
  import { studio } from '../../studio.svelte';

  const PROGRAM = 'root = LayerBlendControl(true)';
  let { open = $bindable(true) }: { open?: boolean } = $props();
</script>

{#if studio.hasImage}
  <section
    class="shrink-0 flex flex-col min-h-0 max-h-[45%] border-t border-[#222228] bg-[#161619]"
    aria-label="Layers"
  >
    <div class="flex shrink-0 items-center bg-[#1a1a1f]">
      <button
        type="button"
        aria-expanded={open}
        onclick={() => {
          open = !open;
        }}
        class="flex-1 flex h-8 items-center gap-1.5 bg-[#1a1a1f] px-2.5 text-left cursor-pointer transition-colors hover:bg-[#202026] {open
          ? 'border-b border-[#222228]'
          : ''}"
      >
        <svg
          class="h-2.5 w-2.5 shrink-0 text-[#7e7e8c] transition-transform duration-150 {open ? '' : '-rotate-90'}"
          viewBox="0 0 10 10"
          fill="currentColor"
        >
          <path d="M2 3l3 4 3-4H2z" />
        </svg>
        <span class="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#dcdce4]">Layers</span>
        <span class="ml-auto font-mono text-[9.5px] tabular-nums text-[#8a8a98]">
          {studio.layers.length + studio.textLayers.length + 1}
        </span>
      </button>
      <button
        type="button"
        class="h-8 px-3 text-[11px] hover:bg-white/10 cursor-pointer"
        onclick={() => studio.openSidePanel?.('masks')}
      >
        Masks
      </button>
    </div>
    {#if open}
      <div class="flex-1 min-h-0 overflow-y-auto px-2.5 pt-2 pb-3">
        <Renderer library={vibegraphLibrary} response={PROGRAM} isStreaming={false} />
      </div>
    {/if}
  </section>
{/if}
