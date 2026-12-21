<script lang="ts">
  /** A Wiki page's settings list with interactive scrubbable/typable test values. */
  import type { WikiSetting } from '../../wiki';
  import ScrubValue from '../controls/ScrubValue.svelte';

  let {
    title,
    settings,
    onchange,
  }: {
    title: string;
    settings: WikiSetting[];
    onchange?: (values: Record<string, number>) => void;
  } = $props();

  let values = $state<Record<string, number>>({});

  // Reset local test values whenever switching to a different effect's settings
  $effect(() => {
    const next: Record<string, number> = {};
    for (const s of settings) {
      if (s.range) next[s.label] = s.range.def;
    }
    values = next;
  });

  function stepFor(r: NonNullable<WikiSetting['range']>): number {
    const span = Math.abs(r.max - r.min);
    if (span <= 2) return 0.05;
    if (span <= 10 && (!Number.isInteger(r.def) || !Number.isInteger(r.max))) return 0.1;
    return 1;
  }

  let hasChanges = $derived(
    settings.some((s) => s.range && values[s.label] !== undefined && values[s.label] !== s.range.def),
  );

  function updateValue(label: string, v: number) {
    values = { ...values, [label]: v };
    onchange?.(values);
  }

  function resetAll() {
    const next: Record<string, number> = {};
    for (const s of settings) {
      if (s.range) next[s.label] = s.range.def;
    }
    values = next;
    onchange?.(values);
  }
</script>

<section>
  <div class="mb-1.5 flex items-center justify-between">
    <h3 class="text-[10px] font-semibold uppercase tracking-[0.05em] text-[#787886]">{title}</h3>
    {#if hasChanges}
      <button
        type="button"
        onclick={resetAll}
        class="text-[10px] text-[#7ab8ff] hover:text-white transition-colors cursor-pointer"
      >
        Reset
      </button>
    {/if}
  </div>
  <dl class="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-0.5 py-1">
    {#each settings as s (s.label)}
      {#if s.range}
        {@const r = s.range}
        <div class="inline-flex items-center gap-1.5 text-[11.5px]">
          <dt class="shrink-0">
            <button
              type="button"
              onclick={() => updateValue(s.label, r.def)}
              title="Click to reset to {r.def}{r.unit ?? ''} (range {r.min}{r.unit ?? ''} – {r.max}{r.unit ?? ''})"
              class="text-[#c8c8d4] hover:text-white transition-colors cursor-pointer"
            >
              {s.label}
            </button>
          </dt>
          <dd>
            <ScrubValue
              value={values[s.label] ?? r.def}
              min={r.min}
              max={r.max}
              step={stepFor(r)}
              suffix={r.unit ?? ''}
              onchange={(v) => updateValue(s.label, v)}
            />
          </dd>
        </div>
      {:else}
        <div class="flex w-full items-baseline justify-between gap-3 text-[11.5px]">
          <dt class="shrink-0 text-[#c8c8d4]">{s.label}</dt>
          <dd class="text-right font-mono text-[10.5px] tabular-nums text-[#787886]">{s.value}</dd>
        </div>
      {/if}
    {/each}
  </dl>
</section>
