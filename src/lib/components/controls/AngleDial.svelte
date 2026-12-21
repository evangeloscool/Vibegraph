<script lang="ts">
  /** CapCut-style compact rotary angle dial: drag in a circle to rotate, double-click to reset to 0°. */
  let {
    value = $bindable(0),
    min = -45,
    max = 45,
    step = 0.5,
    onchange,
  }: {
    value: number;
    min?: number;
    max?: number;
    step?: number;
    onchange?: (v: number) => void;
  } = $props();

  let dragging = $state(false);
  let dialEl: HTMLButtonElement | undefined = $state();

  function updateFromPointer(e: PointerEvent) {
    if (!dialEl) return;
    const r = dialEl.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let deg = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
    const stepped = Math.round(deg / step) * step;
    const clamped = Math.max(min, Math.min(max, stepped));
    const next = Number(clamped.toFixed(1));
    if (next !== value) {
      value = next;
      onchange?.(next);
    }
  }

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    dragging = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    updateFromPointer(e);
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging) return;
    updateFromPointer(e);
  }

  function onPointerUp(e: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }

  function reset() {
    value = 0;
    onchange?.(0);
  }
</script>

<button
  bind:this={dialEl}
  type="button"
  title="Drag to rotate · double-click to reset to 0°"
  aria-label="Rotate angle dial"
  onpointerdown={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  ondblclick={reset}
  class="relative grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#1a1a1f] ring-1 transition-colors cursor-grab active:cursor-grabbing {dragging
    ? 'ring-[#2680eb]'
    : 'ring-white/10 hover:ring-white/25'}"
>
  <span
    class="pointer-events-none absolute inset-0 flex items-center justify-end pr-1"
    style="transform: rotate({value}deg);"
  >
    <span class="h-[2px] w-2.5 rounded-full {value !== 0 ? 'bg-[#7ab8ff]' : 'bg-[#8e8e9c]'}"></span>
  </span>
  <span class="h-1 w-1 rounded-full bg-white/30"></span>
</button>
