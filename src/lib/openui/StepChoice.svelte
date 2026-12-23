<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    stepTitle: z.string(),
    stepIndex: z.number().optional(),
    totalSteps: z.number().optional(),
    description: z.string().optional(),
    planId: z.string(),
    options: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        tag: z.string().optional(),
        detail: z.string().optional(),
        recommended: z.boolean().optional(),
      }),
    ),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { stepPlanner } from '../ai/stepPlanner.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  let chosenId = $derived(stepPlanner.chosenByPlan[props.planId] ?? null);
  let isCancelled = $derived(Boolean(stepPlanner.cancelledByPlan[props.planId]));
  let isActive = $derived(stepPlanner.activePlanId === props.planId && !chosenId && !isCancelled);

  function pick(id: string) {
    if (!isActive) return;
    stepPlanner.choose(props.planId, id);
  }

  function cancel() {
    if (!isActive) return;
    stepPlanner.cancel(props.planId);
  }
</script>

<div
  class="w-full max-w-[350px] rounded-none border border-[#2c2c38] bg-[#141418]/96 px-2.5 py-2 shadow-xl backdrop-blur-sm"
>
  <div class="flex items-center justify-between gap-3 mb-1.5">
    <div class="flex items-center gap-1.5 min-w-0">
      <span class="h-1.5 w-1.5 rounded-full bg-[#2680eb] shrink-0"></span>
      <span class="text-[11px] font-medium leading-snug text-[#ececf4] [overflow-wrap:anywhere]">
        {props.stepTitle}
      </span>
    </div>
    {#if isActive}
      <button
        type="button"
        onclick={cancel}
        title="Cancel (Esc)"
        aria-label="Cancel"
        class="text-[11px] leading-none text-[#787886] hover:text-white px-1 py-0.5 rounded-none hover:bg-white/[0.06] cursor-pointer shrink-0"
      >
        ✕
      </button>
    {:else if isCancelled}
      <span class="text-[10px] text-[#787886] shrink-0">Cancelled</span>
    {/if}
  </div>

  <div class="flex flex-wrap gap-1">
    {#each props.options as opt (opt.id)}
      {@const isChosen = chosenId === opt.id}
      <button
        type="button"
        disabled={!isActive}
        title={opt.detail}
        onclick={() => pick(opt.id)}
        class="flex items-center gap-1 rounded-none border px-2 py-1 text-[11px] font-medium transition-colors {isChosen
          ? 'border-[#2680eb] bg-[#2680eb]/25 text-[#f0f5ff]'
          : isActive
            ? opt.recommended
              ? 'border-[#2680eb] bg-[#2680eb]/20 text-[#e8f1ff] hover:bg-[#2680eb]/35 cursor-pointer'
              : 'border-[#2b2b34] bg-[#1b1b20] text-[#c8c8d4] hover:border-[#444452] hover:bg-[#23232a] hover:text-white cursor-pointer'
            : 'border-[#222229] bg-[#16161b] text-[#6d6d78] opacity-55'}"
      >
        <span>{opt.label}</span>
        {#if isChosen}
          <span class="text-[9px] font-mono uppercase text-[#7ab4ff]">✓</span>
        {:else if opt.recommended}
          <span class="text-[9px] font-mono uppercase text-[#7ab4ff]">default</span>
        {/if}
      </button>
    {/each}
  </div>
</div>
