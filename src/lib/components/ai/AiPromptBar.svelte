<script lang="ts">
  /** Floating AI prompt bar centered at the bottom of the canvas workspace. */
  import VibeMark from '../controls/VibeMark.svelte';
  import { stopPanel } from '../../ai';
  import { stepPlanner } from '../../ai/stepPlanner.svelte';
  import { studio } from '../../studio.svelte';
  import { aiCursor } from '../../ai/aiCursor.svelte';

  let followUp = $state('');
  let inputEl: HTMLInputElement | undefined = $state();

  let current = $derived(studio.aiTurns.find((t) => t.id === studio.aiTurnId) ?? null);
  let busy = $derived(
    studio.isRunningModel ||
      studio.isSegmenting ||
      aiCursor.active ||
      (current ? current.status === 'thinking' || current.status === 'streaming' : studio.isStreamingUI),
  );
  let steering = $derived(aiCursor.run !== null);
  /** What the AI is doing now, shown where you type. */
  let busyLabel = $derived(
    aiCursor.run?.pending
      ? 'Got it, changing direction…'
      : aiCursor.run || aiCursor.active
        ? aiCursor.label || aiCursor.run?.phase || 'Working…'
        : studio.isSegmenting
          ? 'Finding the edges…'
          : studio.isRunningModel
            ? 'Making the picture…'
            : 'Making your controls…',
  );
  /** A cut-out or picture in progress can't be called back unless the agent asked for it. */
  let canStop = $derived(steering || aiCursor.active || (busy && !studio.isSegmenting && !studio.isRunningModel));
  let stopping = $derived(busy && !(steering && followUp.trim()));

  function stop() {
    if (stepPlanner.activePlanId) stepPlanner.cancel(stepPlanner.activePlanId);
    if (aiCursor.run || aiCursor.active) {
      aiCursor.stop();
      studio.isRunningModel = false;
    }
    stopPanel();
  }
  /** Without a key, the bar is where you add one. */
  let needsKey = $derived(!studio.hasLlmConfigured);
  let placeholder = $derived(
    !studio.hasImage
      ? 'Open a photo to edit with AI…'
      : busy
        ? busyLabel
        : studio.selectedObject
          ? `Edit ${studio.selectedObject.shortLabel} or ask for ideas…`
          : 'Tell Vibegraph what to edit, add or improve…',
  );

  const replies = $derived(
    studio.selectedObject
      ? [
          ...(studio.selectedObject.maskDataUrl ? ['Review mask'] : []),
          `Make the ${studio.selectedObject.shortLabel.toLowerCase()} pop`,
          'Softer, more natural',
          'Remove it',
        ]
      : ['Make it moodier', 'Bright and airy', 'Give it a film look'],
  );

  function send(text: string) {
    const t = text.trim();
    if (!t || (busy && !steering) || !studio.hasImage) return;
    if (needsKey) return;
    followUp = '';
    if (inputEl) inputEl.value = '';
    if (aiCursor.run) aiCursor.run.continue(t);
    else void studio.runDirectEdit?.(t);
  }
</script>

{#if studio.hasImage}
  <div class="pointer-events-none absolute inset-x-0 bottom-4 z-[35] flex justify-center px-4">
    <div class="pointer-events-auto w-full max-w-[460px] space-y-1.5">
      {#if !busy && !needsKey}
        <div class="flex justify-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {#each replies as r (r)}
            <button
              type="button"
              onclick={() => send(r)}
              class="shrink-0 rounded-none border border-[#24242c] bg-[#16161a]/90 px-2 py-0.5 text-[10px] text-[#8e8e9c] transition-colors hover:border-[#3a3a46] hover:bg-[#1e1e25] hover:text-white cursor-pointer"
            >
              {r}
            </button>
          {/each}
        </div>
      {/if}

      {#if needsKey}
        <!-- Without a key the bar only offers to add one. Everything else works without it. -->
        <button
          type="button"
          data-tour="prompt"
          onclick={() => (studio.settingsOpen = true)}
          class="flex w-full items-center gap-1.5 rounded-none border border-[#2c2c36] bg-[#16161a]/95 px-2.5 py-2 text-left text-[12px] text-[#8e8e9c] transition-colors hover:border-[#3a3a46] hover:text-white cursor-pointer"
        >
          <VibeMark size={17} />
          <span class="min-w-0 flex-1 truncate">Add an AI key to edit by asking</span>
          <span class="shrink-0 text-[10.5px] text-[#666674]">Optional</span>
        </button>
      {:else}
        <form
          data-tour="prompt"
          onsubmit={(e) => {
            e.preventDefault();
            send(followUp);
          }}
          title={steering ? 'Type to change direction, or press stop' : undefined}
          class="flex items-center gap-1.5 rounded-none border pl-2.5 pr-1 py-1 transition-all {busy && !steering
            ? 'border-[#2c2c36] bg-[#16161a]/95'
            : 'border-[#2c2c36] bg-[#16161a]/95 focus-within:border-[#2680eb]'}"
        >
          <VibeMark size={17} spin={busy} />
          <input
            bind:this={inputEl}
            bind:value={followUp}
            type="text"
            disabled={(busy && !steering) || !studio.hasImage}
            {placeholder}
            aria-label="Ask Vibegraph AI"
            class="min-w-0 flex-1 bg-transparent py-1 text-[12px] leading-snug text-[#ececf2] placeholder:text-[#666674] focus:outline-none disabled:cursor-default"
          />
          {#if stopping}
            <button
              type="button"
              disabled={!canStop}
              onclick={stop}
              title="Stop (Esc)"
              aria-label="Stop"
              class="grid h-7 w-7 shrink-0 place-items-center rounded-none bg-[#ececf2] text-[#16161a] transition-colors hover:bg-white disabled:bg-[#222228] disabled:text-[#5c5c66] cursor-pointer disabled:cursor-default"
            >
              <span class="h-[9px] w-[9px] bg-current" aria-hidden="true"></span>
            </button>
          {:else}
            <button
              type="submit"
              disabled={(busy && !steering) || !studio.hasImage || !followUp.trim()}
              aria-label={steering ? 'Redirect agent' : 'Send'}
              class="grid h-7 w-7 shrink-0 place-items-center rounded-none bg-[#2680eb] text-white transition-colors hover:bg-[#3b8ff5] disabled:bg-[#222228] disabled:text-[#5c5c66] cursor-pointer disabled:cursor-not-allowed"
            >
              <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8">
                <path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </button>
          {/if}
        </form>
      {/if}
    </div>
  </div>
{/if}
