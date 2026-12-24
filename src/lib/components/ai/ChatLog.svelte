<script lang="ts">
  /** The conversation about the open photo: the last request and its answer, and the earlier ones on demand. */
  import { onMount, tick } from 'svelte';
  import { chat, type ChatEntry } from '../../ai/chat.svelte';
  import { reviewControls } from '../../ai/panels';
  import { studio } from '../../studio.svelte';

  let all = $state(false);
  let list: HTMLDivElement | undefined = $state();

  let entries = $derived(chat.here.entries);
  let byHand = $derived(chat.here.byHand);
  let last = $derived(entries.map((e) => e.kind !== 'hand').lastIndexOf(true));
  let shown = $derived(all ? entries : entries.slice(last, last + 1));
  let earlier = $derived(entries.length - (last < 0 ? 0 : 1));

  onMount(() => {
    chat.shown = true;
    return () => (chat.shown = false);
  });

  // The newest is at the bottom
  $effect(() => {
    void shown.length;
    void shown.at(-1)?.reply;
    if (all) void tick().then(() => list?.scrollTo({ top: list.scrollHeight }));
  });

  function openControls({ panel }: ChatEntry) {
    if (!panel) return;
    if (panel.objectId && !studio.sceneObjects.some((o) => o.id === panel.objectId))
      return studio.showToast('This selection no longer exists', 'info', 2000);
    reviewControls(panel.program, panel.objectId);
  }
</script>

{#if last >= 0 || (all && entries.length)}
  <section class="mb-3 border-b border-[#202026] pb-2.5" aria-label="Conversation">
    {#if earlier > 0}
      <button
        type="button"
        aria-expanded={all}
        onclick={() => (all = !all)}
        class="mb-1.5 text-[10.5px] text-[#7a7a88] transition-colors hover:text-white cursor-pointer"
      >
        {all ? 'Hide earlier' : `Earlier (${earlier})`}
      </button>
    {/if}
    <div bind:this={list} role="log" class="space-y-2 {all ? 'max-h-[260px] overflow-y-auto pr-1' : ''}">
      {#each shown as e (e.id)}
        {#if e.kind === 'hand'}
          <p class="text-[10.5px] text-[#7a7a88] {e.undone ? 'line-through' : ''}">By hand: {e.said}</p>
        {:else}
          <div class="space-y-1.5 {e.undone ? 'opacity-55' : ''}">
            <div class="flex justify-end">
              <p
                class="max-w-[88%] border border-[#2a2a34] bg-[#1d1d24] px-2.5 py-1.5 text-[11.5px] leading-snug text-[#ececf2] [overflow-wrap:anywhere]"
              >
                {e.said}
              </p>
            </div>
            {#each e.lines as line, i (i)}
              {#if line.from === 'ai'}
                <p class="text-[11.5px] leading-snug text-[#c4c4d0]">{line.text}</p>
              {:else}
                <div class="flex justify-end">
                  <p
                    class="max-w-[88%] border border-[#2a2a34] bg-[#1d1d24] px-2.5 py-1 text-[11.5px] leading-snug text-[#ececf2] [overflow-wrap:anywhere]"
                  >
                    {line.text}
                  </p>
                </div>
              {/if}
            {/each}
            {#if e.state === 'working'}
              <p class="text-[11.5px] text-[#7a7a88]">
                {e.lines.at(-1)?.from === 'ai' ? 'Waiting for your answer' : 'Working…'}
              </p>
            {:else if e.reply}
              <p
                class="text-[11.5px] leading-snug [overflow-wrap:anywhere] {e.state === 'failed'
                  ? 'text-[#e7cf8b]'
                  : e.state === 'stopped'
                    ? 'text-[#8e8e9c]'
                    : 'text-[#c4c4d0]'}"
              >
                {e.reply}
                {#if e.undone}<span class="text-[#8e8e9c]">(undone)</span>{/if}
                {#if e.panel && all && e.panel.program !== studio.openuiResponse}
                  <button
                    type="button"
                    onclick={() => openControls(e)}
                    class="ml-1 text-[10.5px] text-[#8ab4f8] hover:text-white cursor-pointer"
                  >
                    Show controls
                  </button>
                {/if}
              </p>
            {/if}
          </div>
        {/if}
      {/each}
      {#if all && byHand.length}
        <p class="text-[10.5px] text-[#7a7a88]">By hand: {byHand.join(', ')}</p>
      {/if}
    </div>
  </section>
{/if}
