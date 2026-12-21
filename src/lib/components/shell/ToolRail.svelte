<script lang="ts">
  /** The tools down the left side, with the foreground and background colours. */
  import { studio, type ActiveTool } from '../../studio.svelte';
  import { useMagicGrab } from '../../grab/grabTool';
  import { paint } from '../../paint/paintBrush.svelte';
  import type { SelectShape } from '../../selection/classicSelect';

  let {
    onSelectTool,
    onSelectShape,
    onOpenSidePanel,
    masksOpen = false,
  }: {
    masksOpen?: boolean;
    onSelectTool: (tool: ActiveTool) => void;
    onSelectShape: (shape: 'ai' | SelectShape) => void;
    onOpenSidePanel: (panel: 'edit' | 'history' | 'masks' | 'retouch' | 'presets' | 'text') => void;
  } = $props();

  let fgInputEl = $state<HTMLInputElement | null>(null);
  let bgInputEl = $state<HTMLInputElement | null>(null);

  let isAiSelect = $derived(studio.activeTool === 'select' && studio.selectShape === 'ai');
  let isClassicSelect = $derived(studio.activeTool === 'select' && studio.selectShape !== 'ai');
  let isBrush = $derived(studio.activeTool === 'paint' && paint.mode !== 'eraser');
  let isEraser = $derived(studio.activeTool === 'paint' && paint.mode === 'eraser');

  function pickBrush() {
    if (studio.activeTool === 'paint' && paint.mode === 'brush') paint.mode = 'pencil';
    else paint.mode = 'brush';
    studio.activeTool = 'paint';
  }

  function pickEraser() {
    paint.mode = 'eraser';
    studio.activeTool = 'paint';
  }
</script>

<aside
  class="shrink-0 w-10 border-r border-[#242429] bg-[#141417] flex flex-col items-center py-2 gap-0.5 select-none overflow-y-auto [scrollbar-width:none]"
  aria-label="Tools"
>
  <!-- Selection & Crop -->
  <button
    type="button"
    data-ai-tool="ai-select"
    disabled={!studio.hasImage}
    onclick={() => onSelectShape('ai')}
    title="Select ({(
      studio.settings.shortcuts.w ?? 'W'
    ).toUpperCase()}) · AI, marquee, lasso, wand, mask brush and gradients"
    aria-label="Object Select"
    aria-pressed={isAiSelect || isClassicSelect}
    class="rail-btn {isAiSelect || isClassicSelect ? 'is-active' : ''}"
  >
    <svg
      class="h-4 w-4"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M3 2.5l4.2 11 1.7-4.1 4.1-1.7L3 2.5z" />
    </svg>
  </button>

  <button
    type="button"
    data-ai-tool="grab"
    disabled={!studio.hasImage || studio.isRunningModel || !!studio.grabJob}
    onclick={() => (studio.activeTool === 'move' ? (studio.activeTool = 'select') : useMagicGrab())}
    title="Magic Grab ({(
      studio.settings.shortcuts.g ?? 'G'
    ).toUpperCase()}) · lift what you selected and move it, or move a layer"
    aria-label="Magic Grab"
    aria-pressed={studio.activeTool === 'move' || !!studio.grabJob}
    aria-busy={!!studio.grabJob}
    class="rail-btn {studio.activeTool === 'move' || studio.grabJob ? 'is-active' : ''}"
  >
    <svg
      class="h-4 w-4"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M8 2v12M2 8h12M6.3 3.7L8 2l1.7 1.7M6.3 12.3L8 14l1.7-1.7M3.7 6.3L2 8l1.7 1.7M12.3 6.3L14 8l-1.7 1.7" />
    </svg>
  </button>

  <button
    type="button"
    data-ai-tool="crop"
    disabled={!studio.hasImage}
    onclick={() => onSelectTool('crop')}
    title="Crop & Straighten ({(studio.settings.shortcuts.c ?? 'C').toUpperCase()})"
    aria-label="Crop"
    aria-pressed={studio.activeTool === 'crop'}
    class="rail-btn {studio.activeTool === 'crop' ? 'is-active' : ''}"
  >
    <svg
      class="h-4 w-4"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M4.5 2v9.5H14M2 4.5h9.5V14" />
    </svg>
  </button>

  <div class="my-1 h-px w-5 bg-[#24242c] shrink-0"></div>

  <!-- Retouch & Paint -->
  <button
    type="button"
    data-ai-tool="retouch"
    disabled={!studio.hasImage}
    onclick={() => {
      studio.activeTool = 'retouch';
      onOpenSidePanel('retouch');
    }}
    title="Spot Heal & Clone ({(studio.settings.shortcuts.q ?? 'Q').toUpperCase()})"
    aria-label="Retouch"
    aria-pressed={studio.activeTool === 'retouch'}
    class="rail-btn {studio.activeTool === 'retouch' ? 'is-active' : ''}"
  >
    <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
      <rect x="2.5" y="5.5" width="11" height="5" rx="2.5" transform="rotate(-45 8 8)" />
      <path d="M7 7l2 2M8.6 6.4l1 1M6.4 8.6l1 1" stroke-linecap="round" />
    </svg>
  </button>

  <button
    type="button"
    data-ai-tool="brush"
    disabled={!studio.hasImage}
    onclick={pickBrush}
    title="Brush / Pencil ({(studio.settings.shortcuts.b ?? 'B').toUpperCase()}) · paints colour on a layer"
    aria-label="Brush"
    aria-pressed={isBrush}
    class="rail-btn {isBrush ? 'is-active' : ''}"
  >
    <svg
      class="h-4 w-4"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M12.8 2.4a1.4 1.4 0 0 1 2 2L8 11.2 5.4 8.6l7.4-6.2z" />
      <path d="M5.4 8.6c-1.8.4-2.2 1.8-2.6 3.4 1.7-.2 3.2-.6 3.8-2.2" />
    </svg>
  </button>

  <button
    type="button"
    data-ai-tool="eraser"
    disabled={!studio.hasImage}
    onclick={pickEraser}
    title="Eraser ({(studio.settings.shortcuts.e ?? 'E').toUpperCase()})"
    aria-label="Eraser"
    aria-pressed={isEraser}
    class="rail-btn {isEraser ? 'is-active' : ''}"
  >
    <svg
      class="h-4 w-4"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path
        d="M6.5 13h7M3 10.2l5.6-5.6a1.4 1.4 0 0 1 2 0l2.8 2.8a1.4 1.4 0 0 1 0 2L10 13H5.5L3 10.5a.2.2 0 0 1 0-.3z"
      />
    </svg>
  </button>

  <button
    type="button"
    disabled={!studio.hasImage}
    onclick={() => (studio.activeTool = 'historyBrush')}
    title="History Brush ({(studio.settings.shortcuts.y ?? 'Y').toUpperCase()})"
    aria-label="History Brush"
    aria-pressed={studio.activeTool === 'historyBrush'}
    class="rail-btn {studio.activeTool === 'historyBrush' ? 'is-active' : ''}"
  >
    <svg
      class="h-4 w-4"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9" />
      <path d="M2.5 2.5v2.4h2.4M8 5.2V8l2 1.2" />
    </svg>
  </button>

  <button
    type="button"
    disabled={!studio.hasImage}
    onclick={() => (studio.activeTool = 'gradient')}
    title="Gradient (Shift+G)"
    aria-label="Gradient"
    aria-pressed={studio.activeTool === 'gradient'}
    class="rail-btn {studio.activeTool === 'gradient' ? 'is-active' : ''}"
  >
    <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
      <rect x="2.5" y="3" width="11" height="10" rx="1" />
      <path d="M6 3v10M9.5 3v10" opacity="0.45" />
    </svg>
  </button>

  <button
    type="button"
    disabled={!studio.hasImage}
    onclick={() => (studio.activeTool = 'bucket')}
    title="Paint Bucket ({(studio.settings.shortcuts.k ?? 'K').toUpperCase()})"
    aria-label="Paint Bucket"
    aria-pressed={studio.activeTool === 'bucket'}
    class="rail-btn {studio.activeTool === 'bucket' ? 'is-active' : ''}"
  >
    <svg
      class="h-4 w-4"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path
        d="M3 8.5L8.2 3.3a1 1 0 0 1 1.4 0l3.1 3.1a1 1 0 0 1 0 1.4L7.5 13a1.4 1.4 0 0 1-2 0L3 10.5a1.4 1.4 0 0 1 0-2z"
      />
      <path d="M13 10.5s1.2 1.4 1.2 2.2a1.2 1.2 0 0 1-2.4 0c0-.8 1.2-2.2 1.2-2.2z" />
    </svg>
  </button>

  <div class="my-1 h-px w-5 bg-[#24242c] shrink-0"></div>

  <!-- Vector, Type, Mask & Liquify -->
  <button
    type="button"
    data-ai-tool="pen"
    disabled={!studio.hasImage}
    onclick={() => (studio.activeTool = 'pen')}
    title="Pen ({(studio.settings.shortcuts.p ?? 'P').toUpperCase()}) · precise masks, or shapes"
    aria-label="Pen"
    aria-pressed={studio.activeTool === 'pen'}
    class="rail-btn {studio.activeTool === 'pen' ? 'is-active' : ''}"
  >
    <svg
      class="h-4 w-4"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M8 2l4 5.5-2.2 5.5H6.2L4 7.5 8 2z" />
      <path d="M8 2v5.2" />
      <circle cx="8" cy="8.2" r="1" fill="currentColor" stroke="none" />
    </svg>
  </button>

  <button
    type="button"
    data-ai-tool="text"
    disabled={!studio.hasImage}
    onclick={() => {
      studio.activeTool = 'text';
      onOpenSidePanel('text');
    }}
    title="Type Tool ({(studio.settings.shortcuts.t ?? 'T').toUpperCase()})"
    aria-label="Type"
    aria-pressed={studio.activeTool === 'text'}
    class="rail-btn {studio.activeTool === 'text' ? 'is-active' : ''}"
  >
    <svg
      class="h-4 w-4"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
    >
      <path d="M3.5 4V2.8h9V4M8 2.8v10.4M6 13.2h4" />
    </svg>
  </button>

  <button
    type="button"
    data-ai-tool="shape"
    disabled={!studio.hasImage}
    onclick={() => (studio.activeTool = 'shape')}
    title="Shapes (U — press again to cycle)"
    aria-label="Shape"
    aria-pressed={studio.activeTool === 'shape'}
    class="rail-btn {studio.activeTool === 'shape' ? 'is-active' : ''}"
  >
    <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
      <rect x="2.5" y="2.5" width="7" height="7" rx="1" />
      <circle cx="10.2" cy="10.2" r="3.3" />
    </svg>
  </button>

  <button
    type="button"
    data-ai-tool="mask"
    disabled={!studio.hasImage}
    onclick={() => onOpenSidePanel('masks')}
    title="Masks (Shift+M) · every mask in one place"
    aria-label="Masks"
    aria-pressed={masksOpen}
    class="rail-btn {masksOpen ? 'is-active' : ''}"
  >
    <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" stroke="none" />
    </svg>
  </button>

  <button
    type="button"
    data-ai-tool="liquify"
    disabled={!studio.hasImage}
    onclick={() => (studio.activeTool = studio.activeTool === 'liquify' ? 'select' : 'liquify')}
    title="Liquify (Ctrl+Shift+X)"
    aria-label="Liquify"
    aria-pressed={studio.activeTool === 'liquify'}
    class="rail-btn {studio.activeTool === 'liquify' ? 'is-active' : ''}"
  >
    <svg
      class="h-4 w-4"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
    >
      <path d="M2.5 5.5c2-1.8 4-1.8 5.5 0s3.5 1.8 5.5 0M2.5 10.5c2-1.8 4-1.8 5.5 0s3.5 1.8 5.5 0" />
    </svg>
  </button>

  <div class="my-1 h-px w-5 bg-[#24242c] shrink-0"></div>

  <!-- Inspect & Navigate -->
  <button
    type="button"
    data-ai-tool="eyedropper"
    disabled={!studio.hasImage}
    onclick={() => (studio.activeTool = 'eyedropper')}
    title="Eyedropper - sample foreground colour ({(studio.settings.shortcuts.i ?? 'I').toUpperCase()})"
    aria-label="Eyedropper"
    aria-pressed={studio.activeTool === 'eyedropper'}
    class="rail-btn {studio.activeTool === 'eyedropper' ? 'is-active' : ''}"
  >
    <svg
      class="h-4 w-4"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M11.6 2.4a1.6 1.6 0 0 1 2.2 2.2L11.5 7l-2.3-2.3 2.4-2.3zM9.2 4.7L3.5 10.4 2.5 13.5l3.1-1 5.7-5.7" />
    </svg>
  </button>

  <button
    type="button"
    disabled={!studio.hasImage}
    onclick={() => (studio.activeTool = 'hand')}
    title="Hand / Pan (H — or middle-click drag)"
    aria-label="Hand"
    aria-pressed={studio.activeTool === 'hand'}
    class="rail-btn {studio.activeTool === 'hand' ? 'is-active' : ''}"
  >
    <svg
      class="h-4 w-4"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.35"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path
        d="M6.5 8V3.5a.8.8 0 0 1 1.6 0V7M8.1 7V2.8a.8.8 0 0 1 1.6 0V7M9.7 7V3.8a.8.8 0 0 1 1.6 0V8.5M11.3 5.5a.8.8 0 0 1 1.5 0V10a4 4 0 0 1-4 4H7.5a3.5 3.5 0 0 1-3-1.7L3 9.7a.9.9 0 0 1 1.4-1.1L6.5 10"
      />
    </svg>
  </button>

  <!-- Photoshop FG / BG Colour Swatches at the bottom -->
  <div class="mt-auto pt-3 flex flex-col items-center gap-1.5">
    <div class="relative h-7 w-7">
      <input
        bind:this={fgInputEl}
        type="color"
        bind:value={studio.fgColor}
        class="sr-only"
        aria-label="Foreground colour"
      />
      <input
        bind:this={bgInputEl}
        type="color"
        bind:value={studio.bgColor}
        class="sr-only"
        aria-label="Background colour"
      />
      <button
        type="button"
        onclick={() => bgInputEl?.click()}
        title="Background colour"
        aria-label="Background colour"
        class="absolute bottom-0 right-0 h-4 w-4 rounded-none border border-[#3a3a44] cursor-pointer"
        style="background: {studio.bgColor}"
      ></button>
      <button
        type="button"
        onclick={() => fgInputEl?.click()}
        title="Foreground colour"
        aria-label="Foreground colour"
        class="absolute left-0 top-0 h-4 w-4 rounded-none border border-white/60 shadow-sm cursor-pointer"
        style="background: {studio.fgColor}"
      ></button>
    </div>
    <button
      type="button"
      onclick={() => ([studio.fgColor, studio.bgColor] = [studio.bgColor, studio.fgColor])}
      title="Swap foreground / background (X)"
      aria-label="Swap colours"
      class="text-[9.5px] leading-none text-[#787886] transition-colors hover:text-white cursor-pointer"
    >
      ⇄
    </button>
  </div>
</aside>

<style>
  .rail-btn {
    position: relative;
    display: grid;
    place-items: center;
    height: 28px;
    width: 28px;
    flex-shrink: 0;
    border-radius: 0;
    color: #8c8c9a;
    cursor: pointer;
    transition:
      background-color 0.1s ease,
      color 0.1s ease;
  }
  .rail-btn:hover:not(:disabled) {
    background-color: #222229;
    color: #ffffff;
  }
  .rail-btn.is-active {
    background-color: rgba(38, 128, 235, 0.18);
    color: #ffffff;
  }
  .rail-btn.is-active::before {
    content: '';
    position: absolute;
    left: -6px;
    top: 5px;
    bottom: 5px;
    width: 2px;
    border-radius: 0;
    background-color: #2680eb;
  }
  .rail-btn:disabled {
    opacity: 0.28;
    cursor: default;
  }
</style>
