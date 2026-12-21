<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({ title: z.string(), note: z.string().optional() });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { tour } from '../tour/tour.svelte';
  import VibeMark from '../components/controls/VibeMark.svelte';
  let { props }: ComponentRenderProps<typeof schema> = $props();
</script>

<button
  type="button"
  onclick={() => tour.start()}
  class="group flex w-full items-center gap-3 rounded-none bg-[#1b1b21] px-3 py-2.5 text-left transition-colors hover:bg-[#24242c] cursor-pointer"
>
  <VibeMark size={24} />
  <span class="min-w-0 flex-1">
    <span class="block text-[12px] font-medium text-[#ececf2]">{props.title}</span>
    {#if props.note}<span class="block text-[11px] text-[#9494a2]">{props.note}</span>{/if}
  </span>
  <svg
    class="h-3.5 w-3.5 shrink-0 text-[#9494a2] transition-transform group-hover:translate-x-0.5"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M3 8h10M9 4l4 4-4 4" />
  </svg>
</button>
