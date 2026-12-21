<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({ objectId: z.string() });
</script>

<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio } from '../studio.svelte';
  import { aiCursor } from '../ai/aiCursor.svelte';
  import { reviewSelectedMask } from '../ai/maskReview';

  let { props }: ComponentRenderProps<typeof schema> = $props();
  let selected = $derived(studio.selectedObject);
  let drawing = $state<'add' | 'subtract' | null>(null);
  let busy = $derived(aiCursor.active || studio.isRunningModel || studio.isSegmenting || studio.isStreamingUI);

  function trace(op: 'add' | 'subtract') {
    studio.splitEnabled = false;
    studio.activeTool = 'select';
    studio.showObjectOverlay = true;
    studio.selectShape = 'polygon';
    studio.selectOp = op;
    drawing = op;
  }

  function endTrace() {
    if (studio.selectShape === 'polygon' && studio.selectOp === drawing) {
      studio.selectShape = 'ai';
      studio.selectOp = 'new';
    }
    drawing = null;
  }

  onDestroy(() => {
    if (drawing) endTrace();
  });

  $effect(() => {
    if (!drawing) return;
    if (
      selected?.id !== props.objectId ||
      busy ||
      studio.activeTool !== 'select' ||
      studio.selectShape !== 'polygon' ||
      studio.selectOp !== drawing
    )
      endTrace();
  });

  async function review(mode: 'remove' | 'add' | 'seam') {
    if (busy || selected?.id !== props.objectId) return;
    const seq = aiCursor.stopSeq;
    const signal = {
      get aborted() {
        return aiCursor.stopSeq !== seq;
      },
    };
    try {
      await reviewSelectedMask({ manual: true, mode, signal });
    } finally {
      if (!signal.aborted) aiCursor.finishSession('', 100);
    }
  }
</script>

{#if selected?.maskDataUrl && selected.id === props.objectId}
  <div class="space-y-1.5 border-t border-white/10 pt-2">
    <div class="flex items-center justify-between text-[11px]">
      <span class="text-[#cdd2db]">Mask edges</span>
      <button
        type="button"
        disabled={busy}
        aria-pressed={studio.splitEnabled}
        class="text-blue-300 hover:text-blue-200 disabled:opacity-50"
        onclick={() => {
          studio.splitEnabled = !studio.splitEnabled;
        }}
      >
        {studio.splitEnabled ? 'Exit comparison' : 'Before / after'}
      </button>
    </div>
    {#if drawing}
      <p class="text-[11px] text-blue-200">
        Click around the area to {drawing === 'add' ? 'add' : 'cut out'}. Press Enter to close the polygon.
      </p>
      <button
        type="button"
        class="w-full rounded-none bg-blue-500/20 py-1 text-[11px] text-blue-200"
        onclick={endTrace}
      >
        Done tracing
      </button>
    {:else}
      <div class="grid grid-cols-2 gap-1">
        {#if selected.panelSelection}
          <button
            type="button"
            disabled={busy}
            title="Find long panel seams in the original pixels on this device"
            class="col-span-2 rounded-none border border-blue-400/30 bg-blue-500/10 py-1.5 text-[11px] text-blue-200 hover:border-blue-400 disabled:opacity-50"
            onclick={() => review('seam')}
          >
            Snap to seams
          </button>
        {/if}
        {#each ['remove', 'add'] as mode}
          <button
            type="button"
            disabled={busy}
            class="rounded-none border border-white/15 bg-[#22242c] px-2 py-1.5 text-[11px] text-slate-200 hover:border-blue-400 disabled:opacity-50"
            onclick={() => review(mode === 'remove' ? 'remove' : 'add')}
          >
            {mode === 'remove' ? 'Remove spill' : 'Fill gaps'}
          </button>
        {/each}
        {#each ['subtract', 'add'] as op}
          <button
            type="button"
            disabled={busy}
            class="rounded-none border border-white/10 py-1 text-[10px] text-slate-300 hover:border-blue-400 disabled:opacity-50"
            onclick={() => trace(op === 'add' ? 'add' : 'subtract')}
          >
            {op === 'add' ? 'Trace to add' : 'Trace to cut'}
          </button>
        {/each}
      </div>
    {/if}
    {#if studio.maskReview && studio.maskReviewObjectId === selected.id}
      <p class="text-[10px] leading-relaxed text-slate-400" role="status">{studio.maskReview}</p>
    {/if}
  </div>
{/if}
