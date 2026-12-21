<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    step: z.number(),
    total: z.number(),
    title: z.string(),
    text: z.string(),
    nextLabel: z.string(),
    children: z.array(z.unknown()).optional(),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { tour } from '../tour/tour.svelte';
  let { props, renderNode }: ComponentRenderProps<typeof schema> = $props();
</script>

<div class="border border-[#34343e] bg-[#17171b] p-3.5 shadow-[0_10px_30px_rgba(0,0,0,0.5)]">
  <h2 class="text-[14px] font-semibold text-white">{props.title}</h2>
  <p class="mt-1 text-[12px] leading-relaxed text-[#b9b9c6]">{props.text}</p>
  {#if props.children?.length}<div class="mt-1">{@render renderNode(props.children)}</div>{/if}
  <div class="mt-3 flex items-center gap-1.5 text-[11.5px]">
    <span class="mr-auto tabular-nums text-[#8a8a96]">{props.step} of {props.total}</span>
    {#if props.step < props.total}
      <button
        type="button"
        onclick={() => tour.end()}
        class="rounded-none px-2 py-1 text-[#9e9ea8] hover:text-white cursor-pointer"
      >
        End tour
      </button>
    {/if}
    <button
      type="button"
      data-tour-next
      onclick={() => tour.next()}
      class="rounded-none bg-[#2680eb] px-3 py-1 font-medium text-white hover:bg-[#3b8ff5] cursor-pointer"
    >
      {props.nextLabel}
    </button>
  </div>
</div>
