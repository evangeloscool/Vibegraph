<script lang="ts">
  /** Before/after comparison: drag (or use the arrow keys) to move the divider. */
  let {
    before,
    after,
    busy = false,
    caption = '',
  }: { before: ImageData | null; after: ImageData | null; busy?: boolean; caption?: string } = $props();

  let pos = $state(0.5);
  let dragging = $state(false);
  let box: HTMLDivElement;
  let beforeCanvas: HTMLCanvasElement;
  let afterCanvas: HTMLCanvasElement;

  function paint(canvas: HTMLCanvasElement | undefined, img: ImageData | null) {
    if (!canvas || !img) return;
    if (canvas.width !== img.width) canvas.width = img.width;
    if (canvas.height !== img.height) canvas.height = img.height;
    canvas.getContext('2d')!.putImageData(img, 0, 0);
  }

  $effect(() => paint(beforeCanvas, before));
  $effect(() => paint(afterCanvas, after));

  let aspect = $derived(before ? `${before.width} / ${before.height}` : '2 / 3');

  function setFromClient(clientX: number) {
    const r = box.getBoundingClientRect();
    pos = Math.min(1, Math.max(0, (clientX - r.left) / Math.max(1, r.width)));
  }

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    dragging = true;
    try {
      box.setPointerCapture(e.pointerId);
    } catch {
      /* capture is best-effort */
    }
    setFromClient(e.clientX);
  }

  function onPointerMove(e: PointerEvent) {
    if (dragging) setFromClient(e.clientX);
  }

  function onPointerUp() {
    dragging = false;
  }

  function onKey(e: KeyboardEvent) {
    const step = e.shiftKey ? 0.2 : 0.05;
    if (e.key === 'ArrowLeft') pos = Math.max(0, pos - step);
    else if (e.key === 'ArrowRight') pos = Math.min(1, pos + step);
    else if (e.key === 'Home') pos = 0;
    else if (e.key === 'End') pos = 1;
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
</script>

<div class="space-y-1.5">
  <div
    bind:this={box}
    class="ba relative mx-auto overflow-hidden rounded-none border border-[#242429] bg-[#0c0c0d] touch-none {dragging
      ? 'cursor-grabbing'
      : 'cursor-ew-resize'}"
    style="aspect-ratio: {aspect};"
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
    role="presentation"
  >
    <canvas bind:this={afterCanvas} class="absolute inset-0 h-full w-full {after ? '' : 'opacity-0'}"></canvas>
    <canvas
      bind:this={beforeCanvas}
      class="absolute inset-0 h-full w-full"
      style="clip-path: inset(0 {(1 - pos) * 100}% 0 0);"
    ></canvas>

    <span
      class="pointer-events-none absolute left-2 top-2 rounded-none bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white"
    >
      Before
    </span>
    <span
      class="pointer-events-none absolute right-2 top-2 rounded-none bg-[#2680eb]/85 px-1.5 py-0.5 text-[10px] font-medium text-white"
    >
      After
    </span>

    <!-- Divider + handle -->
    <div
      class="pointer-events-none absolute inset-y-0 w-px bg-white/90 shadow-[0_0_0_1px_rgba(0,0,0,0.35)]"
      style="left: {pos * 100}%;"
    ></div>
    <button
      type="button"
      class="absolute top-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/80 bg-[#1e1e1e]/90 text-white shadow-lg outline-none focus-visible:ring-2 focus-visible:ring-[#2680eb] cursor-ew-resize"
      style="left: {pos * 100}%;"
      role="slider"
      aria-label="Before/after divider"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pos * 100)}
      onkeydown={onKey}
    >
      <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6">
        <path d="M6 4L2.5 8L6 12M10 4l3.5 4L10 12" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </button>

    {#if busy}
      <div class="absolute inset-0 flex items-center justify-center bg-black/35">
        <span class="rounded-none bg-[#1e1e1e]/90 px-2 py-1 text-[10px] text-[#d0d0d0]">Rendering preview…</span>
      </div>
    {/if}
  </div>
  {#if caption}
    <div class="text-center text-[10px] text-[#8a8a8a]">{caption}</div>
  {/if}
</div>

<style>
  /* Height-led so portrait and landscape samples both fit the window */
  .ba {
    height: min(46vh, 520px);
    width: auto;
    max-width: 100%;
  }
</style>
