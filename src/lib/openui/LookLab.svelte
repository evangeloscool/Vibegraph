<script module lang="ts">
  import { z } from 'zod/v4';
  const look = z.object({
    name: z.string().min(1).max(48),
    values: z.record(z.string(), z.number().finite()),
  });
  export const schema = z.object({ looks: z.array(look).min(1).max(4) });
  const storage = 'vibegraph.looks.v1';
  type Look = z.infer<typeof look>;
  const keys = [
    'exposure',
    'warmth',
    'contrast',
    'saturation',
    'vibrance',
    'highlights',
    'shadows',
    'tint',
    'fade',
    'grain',
    'vignette',
    'clarity',
  ] as const;
  type Key = (typeof keys)[number];
  function load(): Look[] {
    try {
      return look
        .array()
        .max(12)
        .parse(JSON.parse(localStorage.getItem(storage) || '[]'));
    } catch {
      return [];
    }
  }
</script>

<script lang="ts">
  import { layerScope } from '../layers/layerScope.svelte';
  import { layerTone, setLayerTone } from '../layers/smartObjects';
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { untrack } from 'svelte';
  import { studio, defaultAdjustments, defaultCurves } from '../studio.svelte';
  import { applyPixelAdjustments } from '../render/canvasEngine';
  import ScrubValue from '../components/controls/ScrubValue.svelte';
  let { props }: ComponentRenderProps<typeof schema> = $props();
  let saved = $state<Look[]>(load());
  let mix = $state<number[]>([]);
  let name = $state('');
  let source = $state('');
  let base = $state({ ...studio.adjustments });
  const generated = $derived((props.looks ?? []).filter((l) => look.safeParse(l).success));
  const looks = $derived([...generated, ...saved]);
  const locked = $derived(studio.isStreamingUI || studio.isRunningModel || studio.isSegmenting);
  /** The sliders of the layer in scope, or of the photo. */
  function current() {
    const layer = layerScope.layer;
    if (!layer) return { ...studio.adjustments };
    const own = { ...defaultAdjustments() };
    for (const k of keys) own[k] = layerTone(layer, k);
    return own;
  }
  function capture() {
    base = current();
    mix = [];
    source = studio.getCanvasDataUrl?.('image/jpeg', 0.84, 0.16) ?? '';
  }
  $effect(() => {
    void studio.historyRevision;
    void studio.loadedImageUrl;
    untrack(capture);
  });
  function delta(key: Key) {
    return Math.round(looks.reduce((s, l, i) => s + ((l.values[key] ?? 0) * (mix[i] ?? 0)) / 100, 0));
  }
  function limit(k: Key, v: number) {
    return Math.round(Math.max(['fade', 'grain', 'vignette'].includes(k) ? 0 : -100, Math.min(100, v)));
  }
  function change(index: number, value: number) {
    if (locked) return;
    if (!mix.some(Boolean)) base = current();
    const layer = layerScope.layer;
    mix[index] = value;
    for (const k of keys) {
      if (looks.some((l, i) => l.values[k] && (mix[i] || index === i)))
        if (layer) setLayerTone(layer.id, { [k]: limit(k, base[k] + delta(k)) });
        else studio.setAdjustment(k, limit(k, base[k] + delta(k)));
    }
  }
  function preview(values: Look['values']) {
    return (canvas: HTMLCanvasElement) => {
      if (!source) return;
      const image = new Image();
      image.onload = () => {
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        canvas.width = 180;
        canvas.height = Math.max(1, Math.min(360, Math.round((180 * image.height) / image.width)));
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        const adj = defaultAdjustments();
        for (const k of keys) adj[k] = limit(k, values[k] ?? 0);
        applyPixelAdjustments(ctx, adj, defaultCurves());
      };
      image.src = source;
      return () => {
        image.onload = null;
      };
    };
  }
  function persist(next: Look[]) {
    try {
      localStorage.setItem(storage, JSON.stringify(next));
      saved = next;
      capture();
      name = '';
    } catch {
      studio.showToast('Recipe storage unavailable', 'error', 2200);
    }
  }
  function save() {
    const values = Object.fromEntries(keys.map((k) => [k, delta(k)]));
    persist([...saved, { name: name.trim(), values }]);
  }
</script>

<fieldset disabled={locked} class="min-w-0 space-y-3 text-[11px] text-[#e2e2ea]">
  <div class="flex items-center justify-between gap-2">
    <span class="text-[11px] font-medium text-[#b8b8c6]">Mix looks</span>
    <button
      type="button"
      onclick={capture}
      title="Keep edits and use this image as the new starting point"
      class="text-[10px] text-[#7ab8ff] hover:text-white transition-colors cursor-pointer"
    >
      Set baseline
    </button>
  </div>

  <div class="grid grid-cols-3 gap-1.5">
    {#each looks.slice(0, 3) as l, i}
      {@const active = (mix[i] ?? 0) > 0}
      <button
        type="button"
        onclick={() => {
          change(i, 100);
          studio.pushSnapshot(l.name);
        }}
        class="group relative aspect-[4/3] overflow-hidden rounded-none bg-[#18181d] ring-1 ring-inset text-left cursor-pointer transition-all duration-300 {active
          ? 'ring-[#2680eb]/80'
          : 'ring-white/[0.08] hover:ring-white/30'}"
      >
        <canvas
          class="absolute inset-0 h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.05]"
          {@attach preview(l.values)}
        ></canvas>
        <div
          class="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/88 via-black/45 to-transparent px-1.5 pb-1.5 pt-6"
        >
          <span
            class="block truncate text-[10px] font-semibold tracking-tight leading-tight {active
              ? 'text-[#8ac2ff]'
              : 'text-white'}"
          >
            {l.name}
          </span>
        </div>
      </button>
    {/each}
  </div>

  <div class="space-y-2.5 pt-0.5">
    {#each looks as l, i}
      {@const v = mix[i] ?? 0}
      <div class="space-y-1 min-w-0">
        <div class="flex items-center justify-between gap-2 text-[10.5px]">
          <span class="flex items-center gap-1.5 min-w-0">
            <span class="truncate transition-colors {v > 0 ? 'text-white' : 'text-white/80'}">{l.name}</span>
            {#if i >= generated.length}
              <button
                type="button"
                aria-label={'Remove ' + l.name}
                onclick={() => persist(saved.filter((_, j) => j !== i - generated.length))}
                class="text-[10px] text-white/45 hover:text-red-300 cursor-pointer shrink-0"
              >
                ×
              </button>
            {/if}
          </span>
          <ScrubValue
            value={v}
            min={0}
            max={100}
            step={1}
            suffix="%"
            onchange={(next) => {
              change(i, next);
              studio.pushSnapshot(l.name);
            }}
          />
        </div>
        <div class="relative flex items-center h-2.5">
          <div class="pointer-events-none absolute inset-x-0 h-[2px] rounded-full bg-white/20 overflow-hidden">
            <div class="absolute top-0 bottom-0 left-0 bg-white/85" style="width: {v}%;"></div>
          </div>
          <input
            type="range"
            class="look-range relative z-10 w-full"
            aria-label={l.name}
            min="0"
            max="100"
            value={v}
            oninput={(e) => change(i, e.currentTarget.valueAsNumber)}
            onchange={() => studio.pushSnapshot(l.name)}
          />
        </div>
      </div>
    {/each}
  </div>

  <div class="flex items-center gap-1.5 pt-1">
    <input
      class="w-[170px] max-w-full rounded-none bg-[#1c1c22] px-2 py-1 text-[10.5px] text-white placeholder-[#5e5e6c] focus:bg-[#22222a] outline-none transition-colors"
      placeholder="Name this mix…"
      aria-label="Recipe name"
      maxlength="48"
      bind:value={name}
    />
    <button
      type="button"
      disabled={!name.trim() || !mix.some(Boolean) || saved.length >= 12}
      onclick={save}
      class="shrink-0 rounded-none bg-[#2680eb]/20 px-2.5 py-1 text-[10.5px] font-medium text-[#9cc8ff] hover:bg-[#2680eb]/30 hover:text-white disabled:opacity-35 disabled:hover:bg-[#2680eb]/20 transition-colors cursor-pointer"
    >
      Save
    </button>
  </div>
</fieldset>

<style>
  .look-range {
    -webkit-appearance: none;
    appearance: none;
    background: transparent;
    cursor: pointer;
    height: 10px;
  }
  .look-range::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 8px;
    height: 8px;
    border-radius: 9999px;
    background: #ffffff;
    box-shadow: 0 0 6px rgba(0, 0, 0, 0.7);
  }
  .look-range::-moz-range-thumb {
    width: 8px;
    height: 8px;
    border: none;
    border-radius: 9999px;
    background: #ffffff;
    box-shadow: 0 0 6px rgba(0, 0, 0, 0.7);
  }
</style>
