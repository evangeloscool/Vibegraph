<script lang="ts">
  /** Floating visual AI virtual cursor, live click/polygon trail, and cursor-attached step choices. */
  import { Renderer } from '@openuidev/svelte-lang';
  import { vibegraphLibrary } from '../../openui/library';
  import { aiCursor } from '../../ai/aiCursor.svelte';
  import { stepPlanner } from '../../ai/stepPlanner.svelte';

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      if (stepPlanner.activePlanId) {
        stepPlanner.cancel(stepPlanner.activePlanId);
        return;
      }
      if (aiCursor.active) {
        aiCursor.stop();
      }
    }
  }

  let polyPointsAttr = $derived(aiCursor.polyTrail.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
  let lastPoly = $derived(aiCursor.polyTrail.length > 0 ? aiCursor.polyTrail[aiCursor.polyTrail.length - 1] : null);

  // Keep the choice inside the window
  let popoverPos = $derived.by(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const estW = 340;
    const estH = 74;
    const left = Math.max(12, Math.min(vw - estW - 12, aiCursor.x + 18));
    const top = Math.max(48, Math.min(vh - estH - 16, aiCursor.y + 14));
    return { left, top };
  });
</script>

<svelte:window
  onkeydown={onKey}
  onpointerdowncapture={(e) => {
    if (
      e.isTrusted &&
      aiCursor.active &&
      e.target instanceof Element &&
      e.target.closest(
        'input[type=range], [data-ai-control], [data-ai-tool], [data-ai-swatch], [data-main-canvas], .ou-console-body button',
      )
    )
      aiCursor.stop();
  }}
/>

<!-- Live Polygon Trace Trail & Positive/Exclude Click Markers -->
{#if aiCursor.polyTrail.length > 0 || aiCursor.clickMarks.length > 0}
  <svg class="pointer-events-none fixed inset-0 z-[119] h-full w-full" aria-hidden="true">
    {#if aiCursor.polyTrail.length >= 2}
      <polyline
        points={polyPointsAttr}
        fill="rgba(38, 128, 235, 0.14)"
        stroke="#3b8ff5"
        stroke-width="1.6"
        stroke-linejoin="round"
        stroke-linecap="round"
      />
    {/if}
    {#if lastPoly && aiCursor.visible}
      <line
        x1={lastPoly.x}
        y1={lastPoly.y}
        x2={aiCursor.x}
        y2={aiCursor.y}
        stroke="#7ab8ff"
        stroke-width="1.2"
        stroke-dasharray="4 3"
      />
    {/if}
    {#each aiCursor.polyTrail as pt, i (`poly-${i}`)}
      <rect
        x={pt.x - 3}
        y={pt.y - 3}
        width="6"
        height="6"
        fill={i === 0 ? '#3b8ff5' : '#ffffff'}
        stroke="#101014"
        stroke-width="1"
      />
    {/each}
    {#each aiCursor.clickMarks as m, i (`mark-${i}`)}
      <circle
        cx={m.x}
        cy={m.y}
        r="5.5"
        fill={m.kind === 'pos' ? 'rgba(34, 197, 94, 0.28)' : 'rgba(239, 68, 68, 0.28)'}
        stroke={m.kind === 'pos' ? '#4ade80' : '#f87171'}
        stroke-width="1.5"
      />
      <line x1={m.x - 2.5} y1={m.y} x2={m.x + 2.5} y2={m.y} stroke="#ffffff" stroke-width="1.3" />
      {#if m.kind === 'pos'}
        <line x1={m.x} y1={m.y - 2.5} x2={m.x} y2={m.y + 2.5} stroke="#ffffff" stroke-width="1.3" />
      {/if}
    {/each}
  </svg>
{/if}

{#if aiCursor.visible}
  <div
    class="pointer-events-none fixed left-0 top-0 z-[120] will-change-transform transition-opacity duration-300 {aiCursor.acting
      ? 'opacity-100'
      : 'opacity-0'}"
    style="transform: translate3d({aiCursor.x}px, {aiCursor.y}px, 0);"
    aria-hidden="true"
  >
    {#if aiCursor.clicking}<span class="ripple"></span>{/if}

    <svg
      class="h-[22px] w-[22px] drop-shadow-[0_2px_5px_rgba(0,0,0,0.6)] transition-transform duration-100 {aiCursor.dragging
        ? 'scale-90'
        : ''}"
      viewBox="0 0 20 20"
    >
      <defs>
        <linearGradient id="ai-pointer" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#ff9624" /><stop offset="0.45" stop-color="#e8388c" /><stop
            offset="1"
            stop-color="#7848f6"
          />
        </linearGradient>
      </defs>
      <path
        d="M3.2 2.2 16.8 8.9 10.6 11 8.3 17.3Z"
        fill="url(#ai-pointer)"
        stroke="#fff"
        stroke-width="1.3"
        stroke-linejoin="round"
      />
    </svg>

    <!-- What it is doing here (hidden while a choice is open) -->
    {#if aiCursor.label && !stepPlanner.activePrompt}
      <div
        style:transform={aiCursor.x > window.innerWidth - 260 ? 'translateX(calc(-100% - 28px))' : undefined}
        class="absolute left-[18px] top-[17px] max-w-[220px] truncate border border-[#34343e] bg-[#17171b] px-2 py-[3px] text-[11px] text-[#ececf2] shadow-[0_3px_12px_rgba(0,0,0,0.45)]"
      >
        {aiCursor.label}
      </div>
    {/if}
  </div>
{/if}

<!-- Compact Cursor-Attached OpenUI Step Choice Bar -->
{#if stepPlanner.activeProgram && !stepPlanner.activePrompt?.inChat}
  <div
    class="pointer-events-auto fixed z-[122]"
    style="left: {popoverPos.left}px; top: {popoverPos.top}px;"
    role="dialog"
    aria-label={stepPlanner.activePrompt?.stepTitle ?? 'Step choice'}
  >
    <Renderer library={vibegraphLibrary} response={stepPlanner.activeProgram} isStreaming={false} />
  </div>
{/if}

<style>
  .ripple {
    position: absolute;
    left: -11px;
    top: -11px;
    width: 26px;
    height: 26px;
    border: 2px solid #e8388c;
    border-radius: 50%;
    animation: ripple 0.35s ease-out both;
  }
  @keyframes ripple {
    from {
      transform: scale(0.3);
      opacity: 1;
    }
    to {
      transform: scale(1.25);
      opacity: 0;
    }
  }
</style>
