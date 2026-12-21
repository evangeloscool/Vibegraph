<script lang="ts">
  /** Compact scrubbable numeric value: drag left/right to adjust, click to type an exact value. */
  import { tick } from 'svelte';

  let {
    label = '',
    value = $bindable(),
    min = 0,
    max = 100,
    step = 1,
    suffix = '',
    decimals,
    title = 'Drag left/right to adjust · click to type · hold Shift for fine control',
    onchange,
  }: {
    label?: string;
    value: number;
    min?: number;
    max?: number;
    step?: number;
    suffix?: string;
    decimals?: number;
    title?: string;
    onchange?: (v: number) => void;
  } = $props();

  let editing = $state(false);
  let draft = $state('');
  let inputEl: HTMLInputElement | undefined = $state();
  let dragging = $state(false);
  let startX = 0;
  let startVal = 0;
  let moved = false;

  let precision = $derived(decimals ?? (step >= 1 ? 0 : Math.max(0, Math.ceil(-Math.log10(step)))));

  function clamp(v: number): number {
    const stepped = Math.round(v / step) * step;
    const clamped = Math.max(min, Math.min(max, stepped));
    return Number(clamped.toFixed(precision));
  }

  function apply(v: number) {
    const next = clamp(v);
    if (next !== value) {
      value = next;
      onchange?.(next);
    }
  }

  function onPointerDown(e: PointerEvent) {
    if (editing || e.button !== 0) return;
    e.preventDefault();
    dragging = true;
    moved = false;
    startX = e.clientX;
    startVal = value;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging) return;
    const dx = e.clientX - startX;
    if (Math.abs(dx) > 2) moved = true;
    if (!moved) return;
    const range = Math.max(1, max - min);
    const sensitivity = e.shiftKey ? 0.15 : 1;
    const delta = (dx / 180) * range * sensitivity;
    apply(startVal + delta);
  }

  async function onPointerUp(e: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (!moved) {
      draft = String(Number(value.toFixed(precision)));
      editing = true;
      await tick();
      inputEl?.focus();
      inputEl?.select();
    }
  }

  function commit() {
    if (!editing) return;
    const parsed = Number(draft);
    if (Number.isFinite(parsed)) apply(parsed);
    editing = false;
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      editing = false;
    }
  }
</script>

<span class="inline-flex items-center gap-1.5 shrink-0 select-none" {title}>
  {#if label}
    <span
      role="spinbutton"
      tabindex="-1"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      class="text-[#9e9ea8] hover:text-white cursor-ew-resize transition-colors"
    >
      {label}
    </span>
  {/if}
  {#if editing}
    <input
      bind:this={inputEl}
      type="text"
      inputmode="decimal"
      bind:value={draft}
      onblur={commit}
      onkeydown={onKeyDown}
      class="w-12 rounded-none bg-[#2680eb]/20 px-1.5 py-0.5 text-center font-mono text-[10.5px] tabular-nums text-white outline-none ring-1 ring-[#2680eb]/60"
    />
  {:else}
    <button
      type="button"
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      class="min-w-[44px] rounded-none px-1.5 py-0.5 text-center font-mono text-[10.5px] tabular-nums ring-1 transition-colors cursor-ew-resize {dragging
        ? 'bg-[#2680eb]/20 text-white ring-[#2680eb]/70'
        : 'bg-[#101014] text-[#dcdce6] ring-[#26262f] hover:text-white hover:ring-[#3a3a48]'}"
    >
      {value.toFixed(precision)}{suffix}
    </button>
  {/if}
</span>
