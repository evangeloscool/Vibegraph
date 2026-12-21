<script lang="ts">
  /** Label, number and slider in one row. ToneSlider and ObjectSlider share it. */
  import ScrubValue from '../components/controls/ScrubValue.svelte';

  let {
    control,
    label,
    value,
    min,
    max,
    unit = '',
    onchange,
  }: {
    /** What the AI cursor looks for, like "tone:exposure". */
    control: string;
    label: string;
    value: number;
    min: number;
    max: number;
    unit?: string;
    onchange: (value: number) => void;
  } = $props();

  let bipolar = $derived(min < 0 && max > 0);
  let pct = $derived(((value - min) / Math.max(1, max - min)) * 100);
</script>

<div class="space-y-1 min-w-0" data-ai-control={control}>
  <div class="flex items-center justify-between gap-2 text-[10.5px]">
    <button
      type="button"
      onclick={() => onchange(0)}
      title="Click to reset to 0"
      class="truncate text-left transition-colors cursor-pointer {value !== 0
        ? 'text-white'
        : 'text-white/80 hover:text-white'}"
    >
      {label}
    </button>
    <ScrubValue {value} {min} {max} step={1} suffix={unit} {onchange} />
  </div>
  <div class="relative flex items-center h-2.5">
    <div class="pointer-events-none absolute inset-x-0 h-[2px] rounded-full bg-white/20 overflow-hidden">
      {#if bipolar}
        <div
          class="absolute top-0 bottom-0 bg-white/85"
          style="left: {Math.min(50, pct)}%; width: {Math.abs(pct - 50)}%;"
        ></div>
      {:else}
        <div class="absolute top-0 bottom-0 left-0 bg-white/85" style="width: {pct}%;"></div>
      {/if}
    </div>
    {#if bipolar}
      <div class="pointer-events-none absolute left-1/2 -translate-x-1/2 h-2 w-px bg-white/25"></div>
    {/if}
    <input
      type="range"
      class="clean-range relative z-10 w-full"
      {min}
      {max}
      {value}
      oninput={(e) => onchange(Number(e.currentTarget.value))}
    />
  </div>
</div>

<style>
  .clean-range {
    -webkit-appearance: none;
    appearance: none;
    background: transparent;
    cursor: pointer;
    height: 10px;
  }
  .clean-range::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 8px;
    height: 8px;
    border-radius: 9999px;
    background: #ffffff;
    box-shadow: 0 0 6px rgba(0, 0, 0, 0.7);
  }
  .clean-range::-moz-range-thumb {
    width: 8px;
    height: 8px;
    border: none;
    border-radius: 9999px;
    background: #ffffff;
    box-shadow: 0 0 6px rgba(0, 0, 0, 0.7);
  }
</style>
