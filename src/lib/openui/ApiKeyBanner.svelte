<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    message: z.string(),
    buttonLabel: z.string().optional(),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio } from '../studio.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();
</script>

<div class="rounded-none border border-[#2680eb]/45 bg-[#1e2733] p-2.5 flex items-center justify-between gap-2.5">
  <div class="flex items-center gap-2 min-w-0">
    <span class="h-2 w-2 rounded-full bg-[#3b8ff5] shrink-0"></span>
    <span class="text-[11px] leading-snug font-medium text-[#d6e7ff]">{props.message}</span>
  </div>
  <button
    type="button"
    onclick={() => (studio.settingsOpen = true)}
    class="rounded-none bg-[#2680eb] px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-[#3b8ff5] cursor-pointer shrink-0"
  >
    {props.buttonLabel ?? 'Add an AI key'}
  </button>
</div>
