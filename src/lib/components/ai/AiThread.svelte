<script lang="ts">
  /**
   * The generative sidebar as a conversation: what you did or asked, the AI's live
   * progress while it looks at the photo, and the interface it generates, streamed in.
   */
  import { tick } from 'svelte';
  import { Renderer, type OpenUIError } from '@openuidev/svelte-lang';
  import { vibegraphLibrary } from '../../openui/library';
  import { studio } from '../../studio.svelte';
  import { generateOpenUIConsole, streamProgram, surfaceProgram, localLooks, quickToolsProgram } from '../../ai/panels';
  import VibeMark from '../controls/VibeMark.svelte';

  let choosing = $state(false);
  let activeQuick = $state<'tools' | 'mix' | 'check' | 'surface' | null>(null);
  let savedConsole = $state<string | null>(null);
  let quickRowEl: HTMLDivElement | undefined = $state();
  let quickIndicator = $state<{ left: number; width: number; visible: boolean }>({ left: 0, width: 0, visible: false });

  $effect(() => {
    const key = choosing ? 'direction' : activeQuick;
    void tick().then(() => {
      if (!key) {
        quickIndicator = { ...quickIndicator, visible: false };
        return;
      }
      const btn = quickRowEl?.querySelector<HTMLButtonElement>(`[data-quick-tab="${key}"]`);
      if (!btn) return;
      quickIndicator = { left: btn.offsetLeft, width: btn.offsetWidth, visible: true };
    });
  });

  function toggleQuick(kind: 'tools' | 'mix' | 'check' | 'surface') {
    if (activeQuick === kind) {
      activeQuick = null;
      if (savedConsole !== null) {
        studio.openuiResponse = savedConsole;
        savedConsole = null;
      }
      return;
    }
    if (activeQuick === null) savedConsole = studio.openuiResponse;
    activeQuick = kind;
    choosing = false;
    if (kind === 'tools') void streamProgram(quickToolsProgram(), 0);
    else if (kind === 'mix') void streamProgram(localLooks, 0);
    else if (kind === 'check') void checkPhoto();
    else void streamProgram(surfaceProgram, 0);
  }
  function checkPhoto() {
    const h = studio.histogram;
    if (!h) return studio.showToast('Waiting for photo data', 'info', 1600);
    const looks = [];
    if (h.clippedHighlightsPct > 1) looks.push({ name: 'Soften whites', values: { highlights: -24, exposure: -4 } });
    if (h.clippedShadowsPct > 1) looks.push({ name: 'Open shadows', values: { shadows: 26 } });
    if (h.stdDev < 48) looks.push({ name: 'Add depth', values: { contrast: 16, clarity: 8 } });
    if (h.mean < 100 || h.mean > 160)
      looks.push({ name: 'Balance light', values: { exposure: Math.round((128 - h.mean) * 0.25) } });
    const note =
      'Clipped highlights ' + h.clippedHighlightsPct.toFixed(1) + '% · Shadows ' + h.clippedShadowsPct.toFixed(1) + '%';
    const body = looks.length ? 'LookLab(' + JSON.stringify(looks) + ')' : 'HistogramCard(true)';
    return streamProgram('root = Console("Photo check", "' + note + '", [report])\nreport = ' + body, 0);
  }
  let scrollEl: HTMLDivElement;

  let current = $derived(studio.aiTurns.find((t) => t.id === studio.aiTurnId) ?? null);
  let busy = $derived(
    studio.isRunningModel ||
      studio.isSegmenting ||
      (current ? current.status === 'thinking' || current.status === 'streaming' : studio.isStreamingUI),
  );
  let locked = $derived(studio.isRunningModel || studio.isSegmenting);

  function onError(errors: OpenUIError[]) {
    studio.openuiErrors = errors.filter((e) => e.severity !== 'warning').map((e) => `${e.code}: ${e.message}`);
  }

  /** What the AI is doing to this panel, in a few words. Empty when it isn't. */
  let working = $derived(
    studio.isSegmenting
      ? 'Finding the edges'
      : studio.isRunningModel
        ? 'Making the picture'
        : busy && current?.source === 'ai'
          ? (current.steps[current.step] ?? 'Making your controls')
          : '',
  );

  // Keep the newest turn's top in view when a new one starts
  $effect(() => {
    const id = studio.aiTurnId;
    if (id == null) return;
    void tick().then(() => scrollEl?.scrollTo({ top: 0, behavior: 'smooth' }));
  });
</script>

<div
  bind:this={scrollEl}
  class="flex-1 min-h-0 overflow-y-auto pb-3 bg-[#141417] {studio.hasImage ? 'px-2.5 pt-0' : 'px-4 pt-5'}"
>
  {#if studio.hasImage}
    <div
      bind:this={quickRowEl}
      data-tour="quick"
      class="relative mb-2.5 flex h-8 items-center gap-0.5 text-[11px] overflow-x-auto [scrollbar-width:none]"
    >
      <span
        aria-hidden="true"
        class="pointer-events-none absolute top-1 bottom-1 left-0 rounded-none bg-[#2680eb]/20 {quickIndicator.visible
          ? 'opacity-100'
          : 'opacity-0'}"
        style="transform: translateX({quickIndicator.left}px); width: {quickIndicator.width}px; transition: transform 420ms ease-in-out, width 420ms ease-in-out, opacity 200ms ease;"
      ></span>
      <button
        type="button"
        data-quick-tab="tools"
        disabled={locked}
        onclick={() => toggleQuick('tools')}
        class="relative z-10 shrink-0 rounded-none px-1.5 py-1 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap {activeQuick ===
        'tools'
          ? 'text-white font-medium'
          : 'text-[#9e9ea8] hover:text-white'}"
      >
        Quick tools
      </button>
      <button
        type="button"
        data-quick-tab="mix"
        disabled={locked}
        onclick={() => toggleQuick('mix')}
        class="relative z-10 shrink-0 rounded-none px-1.5 py-1 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap {activeQuick ===
        'mix'
          ? 'text-white font-medium'
          : 'text-[#9e9ea8] hover:text-white'}"
      >
        Mix looks
      </button>
      <button
        type="button"
        data-quick-tab="check"
        disabled={locked}
        onclick={() => toggleQuick('check')}
        class="relative z-10 shrink-0 rounded-none px-1.5 py-1 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap {activeQuick ===
        'check'
          ? 'text-white font-medium'
          : 'text-[#9e9ea8] hover:text-white'}"
      >
        Photo check
      </button>
      <button
        type="button"
        data-quick-tab="surface"
        disabled={locked}
        onclick={() => toggleQuick('surface')}
        class="relative z-10 shrink-0 rounded-none px-1.5 py-1 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap {activeQuick ===
        'surface'
          ? 'text-white font-medium'
          : 'text-[#9e9ea8] hover:text-white'}"
      >
        Surface
      </button>
      <button
        type="button"
        data-quick-tab="direction"
        disabled={locked}
        onclick={() => (choosing = !choosing)}
        class="relative z-10 shrink-0 rounded-none px-1.5 py-1 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap {choosing
          ? 'text-white font-medium'
          : 'text-[#9e9ea8] hover:text-white'}"
      >
        Choose direction
      </button>
    </div>
    {#if choosing}
      <div class="mb-3 grid grid-cols-2 gap-1.5">
        {#each ['Editorial portrait', 'Product studio', 'Cinema still', 'Analog film'] as brief}
          <button
            disabled={locked}
            class="rounded-none bg-[#263348] p-2 text-xs text-[#b5d7ff] hover:bg-[#334a69]"
            onclick={() => {
              choosing = false;
              void generateOpenUIConsole(brief + ' look');
            }}
          >
            {brief}
          </button>
        {/each}
      </div>
    {/if}
    {#if studio.reviewingPanel}<p class="mb-2 text-xs text-blue-300">
        Reviewing controls · Your edits are unchanged
      </p>{/if}
  {/if}
  {#if current}
    {#key current.id}
      <div class="ai-turn space-y-2.5">
        <!-- Only show the user prompt bubble when the user actually asked the AI something -->
        {#if current.kind === 'ask'}
          <div class="flex justify-end">
            <div
              class="max-w-[88%] rounded-none border border-[#2a2a34] bg-[#1d1d24] px-2.5 py-1.5 text-[11.5px] leading-snug text-[#ececf2]"
            >
              {current.label}
            </div>
          </div>
        {/if}

        {#if current.note}
          <p class="rounded-none bg-[#241f12] px-2.5 py-1.5 text-[10.5px] text-[#e7cf8b]">{current.note}</p>
        {/if}

        <div
          class="ai-stream transition-opacity {current.status === 'streaming' || studio.isStreamingUI
            ? 'is-streaming'
            : ''} {locked ? 'opacity-45 pointer-events-none select-none' : ''}"
          aria-busy={locked}
        >
          <Renderer
            library={vibegraphLibrary}
            response={studio.openuiResponse}
            isStreaming={studio.isStreamingUI}
            {onError}
          />
        </div>

        {#if working}
          <div class="flex items-center gap-2 py-1 text-[11.5px] text-[#b4b4c0]" role="status">
            <VibeMark size={18} spin />
            {#key working}<span class="ai-step">{working}…</span>{/key}
          </div>
        {/if}
      </div>
    {/key}
  {:else}
    {#key studio.openuiRunId}
      <div class="ai-stream">
        <Renderer
          library={vibegraphLibrary}
          response={studio.openuiResponse}
          isStreaming={studio.isStreamingUI}
          {onError}
        />
      </div>
    {/key}
  {/if}
</div>

<style>
  .ai-step {
    animation: ou-fade 0.35s ease-out both;
  }
  .ai-stream.is-streaming :global(h2),
  .ai-stream.is-streaming :global(p) {
    animation: ou-fade 0.8s cubic-bezier(0.22, 1, 0.36, 1) both;
  }
  @keyframes ou-fade {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ai-step,
    .ai-stream :global(h2) {
      animation: none;
    }
  }
</style>
