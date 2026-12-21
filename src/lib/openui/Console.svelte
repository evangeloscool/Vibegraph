<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    title: z.string(),
    diagnosis: z.string().optional(),
    children: z.array(z.unknown()),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import HalftoneText from '../components/controls/HalftoneText.svelte';
  let { props, renderNode }: ComponentRenderProps<typeof schema> = $props();
</script>

<div class="space-y-2.5">
  <div class="px-0.5 space-y-1">
    <h2 class="text-[14px] font-semibold tracking-tight text-white min-h-[20px]">
      {#if props.title}
        <HalftoneText text={props.title} staggerMs={70} />
      {/if}
    </h2>
    {#if props.diagnosis}
      <p class="text-[11.5px] leading-relaxed text-[#9494a2] min-h-[18px]">
        <HalftoneText text={props.diagnosis} staggerMs={28} />
      </p>
    {/if}
  </div>

  <div class="ou-console-body space-y-0">
    {@render renderNode(props.children)}
  </div>
</div>
