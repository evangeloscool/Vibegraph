<script lang="ts">
  /** Floating AI prompt bar centered at the bottom of the canvas workspace. */
  import { Renderer } from '@openuidev/svelte-lang';
  import { vibegraphLibrary } from '../../openui/library';
  import VibeMark from '../controls/VibeMark.svelte';
  import { stopPanel } from '../../ai';
  import { stepPlanner } from '../../ai/stepPlanner.svelte';
  import { studio } from '../../studio.svelte';
  import { aiCursor } from '../../ai/aiCursor.svelte';
  import { chat } from '../../ai/chat.svelte';
  import { ideaKey } from '../../ai/ideas';
  import { ideaStore } from '../../ai/ideaStore.svelte';

  let followUp = $state('');
  let inputEl: HTMLInputElement | undefined = $state();

  let current = $derived(studio.aiTurns.find((t) => t.id === studio.aiTurnId) ?? null);
  let busy = $derived(
    studio.isRunningModel ||
      studio.isSegmenting ||
      aiCursor.active ||
      (current ? current.status === 'thinking' || current.status === 'streaming' : studio.isStreamingUI),
  );
  /** Nothing is at work on the photo, so a request can start. Controls still being made are no reason to wait. */
  let free = $derived(
    !studio.isRunningModel && !studio.isSegmenting && !aiCursor.active && !aiCursor.run && !chat.here.open,
  );
  let unread = $derived(aiCursor.run?.inbox ?? []);
  let waiting = $derived(chat.here.waiting);
  let paused = $derived(chat.here.paused);
  // A short pause, so the result of the last one can be seen
  $effect(() => {
    if (!free || paused || !waiting.length) return;
    const timer = setTimeout(() => chat.next(), 700);
    return () => clearTimeout(timer);
  });
  /** The agent waits for an answer: click one, or type your own. */
  let question = $derived(stepPlanner.activePrompt?.inChat ? stepPlanner.activeProgram : '');
  let plan = $derived(aiCursor.run?.plan ?? []);
  const PLAN_MARK = { todo: '○', doing: '›', done: '✓', skipped: '–' };
  /** What the AI is doing now, shown where you type. */
  let busyLabel = $derived(
    aiCursor.run?.pending
      ? 'Reading your message…'
      : aiCursor.run || aiCursor.active
        ? aiCursor.label || aiCursor.run?.phase || 'Working…'
        : studio.isSegmenting
          ? 'Finding the edges…'
          : studio.isRunningModel
            ? 'Making the picture…'
            : 'Making your controls…',
  );
  /** A cut-out or picture in progress can't be called back unless the agent asked for it. */
  let canStop = $derived(!!aiCursor.run || aiCursor.active || (busy && !studio.isSegmenting && !studio.isRunningModel));
  let stopping = $derived((busy || !free) && !followUp.trim());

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
      : question
        ? 'Or type your own answer…'
        : busy
          ? busyLabel
          : studio.selectedObject
            ? `Edit ${studio.selectedObject.shortLabel} or ask for ideas…`
            : 'Tell Vibegraph what to edit, add or improve…',
  );

  /** The best of the sidebar's ideas. The ones about an object only while that object is selected. */
  const ideas = $derived(
    ideaStore.list
      .filter((i) => !i.target || i.target === 'photo' || studio.selectedObjectId === ideaStore.objectId)
      .slice(0, 3),
  );
  const chip =
    'shrink-0 rounded-none border border-[#24242c] bg-[#16161a]/90 px-2 py-0.5 text-[10px] text-[#8e8e9c] transition-colors hover:border-[#3a3a46] hover:bg-[#1e1e25] hover:text-white cursor-pointer';

  function send(text: string) {
    const t = text.trim();
    if (!t || !studio.hasImage) return;
    if (needsKey) return;
    followUp = '';
    if (inputEl) inputEl.value = '';
    if (question) stepPlanner.type(t);
    else if (aiCursor.run) aiCursor.run.say(t);
    else if (!free) chat.later(t);
    else {
      stopPanel();
      chat.goOn();
      void studio.runDirectEdit?.(t);
    }
  }
</script>

{#if studio.hasImage}
  <div class="pointer-events-none absolute inset-x-0 bottom-4 z-[35] flex justify-center px-4">
    <div class="pointer-events-auto w-full max-w-[460px] space-y-1.5">
      {#if !busy && !needsKey}
        <div class="flex justify-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {#if studio.selectedObject?.maskDataUrl}
            <button type="button" onclick={() => send('Review mask')} class={chip}>Review mask</button>
          {/if}
          {#each ideas as idea (ideaKey(idea))}
            <button type="button" title={idea.why} onclick={() => void studio.runIdea?.(idea)} class={chip}>
              {idea.title}
            </button>
          {/each}
        </div>
      {/if}

      {#if question}
        <div class="flex justify-center" role="dialog" aria-label={stepPlanner.activePrompt?.stepTitle}>
          <Renderer library={vibegraphLibrary} response={question} isStreaming={false} />
        </div>
      {/if}

      {#if plan.length > 1}
        <ol
          class="border border-[#24242c] bg-[#16161a]/95 px-2.5 py-1.5 text-[11px] leading-relaxed"
          aria-label="AI plan"
        >
          {#each plan as item, i (i)}
            <li
              class="flex gap-1.5 {item.status === 'doing'
                ? 'text-white'
                : item.status === 'todo'
                  ? 'text-[#8e8e9c]'
                  : 'text-[#666674]'}"
              aria-current={item.status === 'doing' ? 'step' : undefined}
            >
              <span class="w-3 shrink-0 text-center" aria-hidden="true">{PLAN_MARK[item.status]}</span>
              <span class="min-w-0 truncate {item.status === 'skipped' ? 'line-through' : ''}">{item.text}</span>
            </li>
          {/each}
        </ol>
      {/if}

      {#if unread.length || waiting.length}
        <ul class="border border-[#24242c] bg-[#16161a]/95 px-2.5 py-1 text-[11px]" aria-label="Your next requests">
          {#each [...unread, ...waiting] as item, i (item.id)}
            {@const read = i >= unread.length}
            <li class="flex items-center gap-2 py-0.5">
              <span class="min-w-0 flex-1 truncate text-[#c4c4d0]" title={item.text}>{item.text}</span>
              {#if !read}
                <span class="shrink-0 text-[10px] text-[#8ab4f8]">Sent</span>
              {:else if paused && free}
                <button
                  type="button"
                  onclick={() => chat.next(item.id)}
                  aria-label="Start: {item.text}"
                  class="shrink-0 text-[10px] text-[#8ab4f8] hover:text-white cursor-pointer"
                >
                  Start
                </button>
              {:else}
                <span class="shrink-0 text-[10px] text-[#7a7a88]">{i === unread.length ? 'Next' : 'Later'}</span>
              {/if}
              <button
                type="button"
                onclick={() => chat.drop(item.id)}
                title="Remove"
                aria-label="Remove: {item.text}"
                class="grid h-4 w-4 shrink-0 place-items-center text-[10px] leading-none text-[#7a7a88] hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </li>
          {/each}
        </ul>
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
          title={busy ? 'Type to change it, add to it, or ask for something after it' : undefined}
          class="flex items-center gap-1.5 rounded-none border pl-2.5 pr-1 py-1 transition-all border-[#2c2c36] bg-[#16161a]/95 focus-within:border-[#2680eb]"
        >
          <VibeMark size={17} spin={busy} />
          <input
            bind:this={inputEl}
            bind:value={followUp}
            type="text"
            disabled={!studio.hasImage}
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
              disabled={!studio.hasImage || !followUp.trim()}
              aria-label="Send"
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
