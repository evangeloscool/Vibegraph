<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    columns: z.number().optional(),
    items: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        tag: z.string(),
        accent: z.string().optional(),
        actionType: z.enum([
          'remove-object',
          'recolor-object',
          'restyle-ai',
          'replace-bg',
          'blur-object',
          'relight-ai',
          'open-curves',
          'open-crop',
          'open-typo',
          'auto-tone',
          'label-style',
          'restore-object',
        ]),
        prompt: z.string(),
        colorHex: z.string().optional(),
        blurPx: z.number().optional(),
        labelText: z.string().optional(),
        labelBgHex: z.string().optional(),
      }),
    ),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio, type SuggestionActionPayload } from '../studio.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();
  let busyId = $state<string | null>(null);

  let locked = $derived(studio.isRunningModel || studio.isSegmenting || studio.isStreamingUI);

  async function trigger(item: SuggestionActionPayload) {
    if (locked) return;
    busyId = item.id;
    try {
      await studio.runSuggestionCard?.(item);
    } finally {
      busyId = null;
    }
  }
</script>

<div class="grid gap-1.5 {props.columns === 1 ? 'grid-cols-1' : 'grid-cols-2'}">
  {#each props.items ?? [] as item (item.id)}
    {@const isBusy = busyId === item.id && studio.isRunningModel}
    {@const isDanger = item.actionType === 'remove-object'}
    <button
      type="button"
      disabled={locked}
      title={locked ? 'Disabled while AI is working…' : undefined}
      onclick={() => trigger(item)}
      class="group rounded-none px-2.5 py-2 text-left transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none flex flex-col justify-between gap-1.5 {isDanger
        ? 'bg-[#2a1c1c] hover:bg-[#382020]'
        : 'bg-[#1a1a1f] hover:bg-[#23232a]'}"
    >
      <div class="flex items-center justify-between gap-1.5 w-full">
        <span
          class="text-[11px] font-medium leading-tight {isDanger
            ? 'text-red-200'
            : 'text-[#e8e8e8] group-hover:text-white'}"
        >
          {isBusy ? 'Applying…' : item.title}
        </span>
        {#if item.colorHex || item.accent}
          <span
            class="h-2.5 w-2.5 rounded-full border border-white/25 shrink-0"
            style="background: {item.colorHex ?? item.accent};"
          ></span>
        {/if}
      </div>
      <div class="flex items-center justify-between gap-1">
        <span
          class="rounded-none px-1.5 py-0.5 text-[9px] font-mono uppercase tracking-wider {isDanger
            ? 'bg-[#3c1f1f] text-red-300'
            : 'bg-[#151515] text-[#8ab4f8]'}"
        >
          {item.tag}
        </span>
        <span class="text-[10px] text-[#6d6d6d] group-hover:text-[#7ab8ff]">→</span>
      </div>
    </button>
  {/each}
</div>
