<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    emptyHint: z.string().optional(),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio } from '../studio.svelte';
  import { CATEGORY_META, getFilterDef } from '../effects/filters';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  const TARGET_LABEL = { photo: 'Photo', object: 'Subject', background: 'Background' } as const;
</script>

{#if studio.filters.length === 0}
  <p class="text-[10px] text-[#7a7a7a]">
    {props.emptyHint || 'No tools applied yet. Ask Vibegraph for a look or pick a tool.'}
  </p>
{:else}
  <div class="space-y-1">
    {#each studio.filters as f (f.uid)}
      {@const def = getFilterDef(f.tool)}
      {#if def}
        <div class="flex items-center gap-1.5 rounded-none border border-[#333] bg-[#1e1e1e] px-1.5 py-1">
          <button
            type="button"
            title={f.enabled ? 'Hide' : 'Show'}
            onclick={() =>
              studio.updateTool(f.tool, { enabled: !f.enabled }, `${f.enabled ? 'Hide' : 'Show'} ${def.name}`)}
            class="h-4 w-4 shrink-0 rounded-none border cursor-pointer {f.enabled
              ? 'border-[#2680eb] bg-[#2680eb]/30'
              : 'border-[#4a4a4a] bg-transparent'}"
          ></button>
          <button
            type="button"
            onclick={() => void studio.openTool?.(f.tool, f.target)}
            class="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
          >
            <span class="h-1.5 w-1.5 rounded-full shrink-0" style="background: {CATEGORY_META[def.category].accent}"
            ></span>
            <span class="truncate text-[11px] {f.enabled ? 'text-[#e4e4e4]' : 'text-[#7a7a7a] line-through'}">
              {def.name}
            </span>
            <span class="text-[9px] text-[#7a7a7a] shrink-0">
              {TARGET_LABEL[f.target]}{f.opacity < 100 ? ` · ${Math.round(f.opacity)}%` : ''}
            </span>
          </button>
          <button
            type="button"
            title="Remove"
            onclick={() => studio.removeTool(f.tool)}
            class="rounded-none px-1 text-[10px] text-[#8a8a8a] hover:bg-[#3a2323] hover:text-red-200 cursor-pointer"
          >
            ✕
          </button>
        </div>
      {/if}
    {/each}
  </div>
{/if}
