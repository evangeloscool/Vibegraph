<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    options: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        subtitle: z.string(),
        prompt: z.string(),
      }),
    ),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio } from '../studio.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  function selectBackdrop(opt: { id: string; prompt: string }) {
    studio.backdropId = opt.id;
    studio.backdropPrompt = opt.prompt;
  }
</script>

<div class="space-y-1.5">
  {#each props.options ?? [] as opt (opt.id)}
    {@const active = studio.backdropId === opt.id}
    <button
      type="button"
      onclick={() => selectBackdrop(opt)}
      class="w-full rounded-none border px-2.5 py-1.5 text-left transition-colors cursor-pointer flex items-center justify-between gap-2 {active
        ? 'border-[#2680eb] bg-[#2680eb]/18'
        : 'border-[#353535] bg-[#1d1d1d] hover:border-[#484848] hover:bg-[#272727]'}"
    >
      <div class="min-w-0">
        <div class="text-[11px] font-medium {active ? 'text-white' : 'text-[#d8d8d8]'}">{opt.title}</div>
        <div class="text-[10px] text-[#8a8a8a] truncate">{opt.subtitle}</div>
      </div>
      <span class="text-[10px] shrink-0 {active ? 'text-[#7ab8ff] font-medium' : 'text-[#6e6e6e]'}">
        {active ? 'Active' : 'Select'}
      </span>
    </button>
  {/each}
</div>
