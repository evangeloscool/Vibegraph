<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    title: z.string(),
    badge: z.string().optional(),
    children: z.array(z.unknown()),
    collapsed: z.boolean().optional(),
  });
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import HalftoneText from '../components/controls/HalftoneText.svelte';
  let { props, renderNode }: ComponentRenderProps<typeof schema> = $props();
  let isPlainTitle = $derived(/^(effects that suit it|goes well with)$/i.test(props.title.trim()));
  let collapsed = $state(untrack(() => props.collapsed === true));
</script>

{#if isPlainTitle}
  <div class="space-y-2 pt-2">
    <h3 class="px-0.5 text-[14.5px] font-semibold tracking-tight">
      <HalftoneText text={props.title} staggerMs={65} prism={true} />
    </h3>
    <div class="ou-items space-y-2">
      {@render renderNode(props.children)}
    </div>
  </div>
{:else}
  <div class="-mx-2.5 border-b border-[#202026]">
    <button
      type="button"
      onclick={() => (collapsed = !collapsed)}
      aria-expanded={!collapsed}
      class="flex w-full items-center gap-1.5 bg-[#141417] px-2.5 py-2 text-left transition-colors hover:bg-[#222228] cursor-pointer"
    >
      <span class="text-[12px] font-semibold uppercase tracking-[0.06em] truncate">
        <HalftoneText text={props.title} staggerMs={65} prism={true} />
      </span>
      <svg
        class="h-2.5 w-2.5 shrink-0 text-[#9aa0b4] transition-transform duration-150 {collapsed ? '-rotate-90' : ''}"
        viewBox="0 0 10 10"
        fill="currentColor"
      >
        <path d="M2 3l3 4 3-4H2z" />
      </svg>
      {#if props.badge && /^\d+$/.test(props.badge)}
        <span class="ml-auto font-mono text-[9.5px] tabular-nums text-[#62626e] shrink-0">{props.badge}</span>
      {/if}
    </button>

    {#if !collapsed}
      <div class="ou-items px-2.5 pt-2 pb-2.5 space-y-2.5">
        {@render renderNode(props.children)}
      </div>
    {/if}
  </div>
{/if}
