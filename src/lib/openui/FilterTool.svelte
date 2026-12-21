<script module lang="ts">
  import MatchColorSource from './MatchColorSource.svelte';
  import { z } from 'zod/v4';
  export const schema = z.object({
    tool: z.string(),
    values: z.record(z.string(), z.union([z.number(), z.string()])).optional(),
    target: z.enum(['photo', 'object', 'background']).optional(),
    apply: z.boolean().optional(),
  });
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import { slide } from 'svelte/transition';
  import { cubicInOut } from 'svelte/easing';
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio } from '../studio.svelte';
  import { getFilterDef, resolveParams, type ToolTarget } from '../effects/filters';
  import { claimAiApply, scheduleAiSnapshot } from './aiApply';
  import { BLEND_MODES, placementOf, type Placement } from '../effects/_shared/placement';
  import { layerScope } from '../layers/layerScope.svelte';
  import {
    addLayerEffect,
    layerEffect,
    patchLayerEffect,
    removeSmartFilter,
    setSmartFilter,
  } from '../layers/smartObjects';
  import ScrubValue from '../components/controls/ScrubValue.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  let def = $derived(getFilterDef(props.tool));
  let manualTarget = $state<{ run: number; tool: string; target: ToolTarget } | null>(null);
  let wanted = $derived<ToolTarget>(
    manualTarget?.run === studio.openuiRunId && manualTarget.tool === props.tool
      ? manualTarget.target
      : (props.target ?? 'photo'),
  );
  /** With a layer in scope, a card meant for the photo works on that layer instead. */
  let layer = $derived(wanted === 'photo' ? layerScope.layer : null);
  let onLayer = $derived(layerEffect(layer, props.tool));
  let existing = $derived(layer ? undefined : studio.filters.find((f) => f.tool === props.tool));
  let inst = $derived(
    layer
      ? onLayer?.fx && { ...onLayer.fx, enabled: onLayer.on, opacity: onLayer.amount }
      : existing?.target === wanted && (wanted === 'photo' || existing.objectId === studio.selectedObjectId)
        ? existing
        : undefined,
  );
  let needsObject = $derived(wanted !== 'photo' && !studio.selectedObjectId);
  let aiParams = $derived(def ? resolveParams(def, props.values ?? {}) : {});

  // Apply the AI's values once, after the console finished streaming.
  $effect(() => {
    const d = def;
    const values = props.values;
    const target = wanted;
    if (!d || (existing && !inst) || studio.isStreamingUI || props.apply === false) return;
    untrack(() => {
      if (target !== 'photo' && !studio.selectedObjectId) return;
      if (!claimAiApply(`tool:${d.id}`)) return;
      if (layer) {
        addLayerEffect(layer.id, d.id, values ?? {});
        return;
      }
      studio.applyTool(d.id, values ?? {}, target, `AI · ${d.name}`, null, false);
      scheduleAiSnapshot(`AI · ${d.name}`);
    });
  });

  function applyNow() {
    if (!def) return;
    if (wanted !== 'photo' && !studio.selectedObjectId) {
      studio.showToast('Click the subject on the photo first, then apply', 'info', 2200);
      return;
    }
    if (layer) addLayerEffect(layer.id, def.id, props.values ?? {});
    else studio.applyTool(def.id, props.values ?? {}, wanted, def.name);
  }

  function resetToAi() {
    if (!def || !inst) return;
    if (layer) addLayerEffect(layer.id, def.id, props.values ?? {}, `Reset ${def.name}`);
    else studio.applyTool(def.id, props.values ?? {}, inst.target, `Reset ${def.name}`, inst.objectId);
  }

  // Layer effects record their history step on their own shortly after the last change
  function setParams(patch: Record<string, number | string>) {
    if (layer && inst) patchLayerEffect(layer.id, props.tool, { params: { ...inst.params, ...patch } });
    else studio.updateToolParams(props.tool, patch);
  }
  function change(patch: { enabled?: boolean; opacity?: number; place?: Partial<Placement> }, label?: string) {
    if (!layer || !onLayer) return studio.updateTool(props.tool, patch, label);
    if ('place' in patch) patchLayerEffect(layer.id, props.tool, { place: patch.place });
    if (patch.enabled !== undefined) setSmartFilter(layer.id, onLayer.id, { on: patch.enabled });
    if (patch.opacity !== undefined) setSmartFilter(layer.id, onLayer.id, { amount: patch.opacity });
  }
  function commit() {
    if (!layer) studio.commitTool(props.tool);
  }
  function remove() {
    if (layer && onLayer) removeSmartFilter(layer.id, onLayer.id);
    else studio.removeTool(props.tool);
  }
  /** Its pins on the photo belong to the photo's own copy of the effect. */
  function activate() {
    if (def && inst && !layer) studio.activeEffectTool = def.id;
  }

  function onNumber(key: string, e: Event) {
    if (!def) return;
    setParams({ [key]: Number((e.currentTarget as HTMLInputElement).value) });
  }

  function setChoice(key: string, value: string) {
    if (!def) return;
    setParams({ [key]: value });
    commit();
  }

  function setTarget(t: ToolTarget) {
    if (!def || !inst) return;
    if (t !== 'photo' && !studio.selectedObjectId && !inst.objectId) {
      studio.showToast('Click the subject on the photo first', 'info', 1800);
      return;
    }
    manualTarget = { run: studio.openuiRunId, tool: def.id, target: t };
    studio.updateTool(def.id, { target: t, objectId: studio.selectedObjectId ?? inst.objectId }, `${def.name} → ${t}`);
  }

  let place = $derived(placementOf(inst?.place));
  let showPlace = $state(false);

  function setPlace(patch: Partial<Placement>, done = false) {
    if (!def || !inst) return;
    activate();
    change({ place: { ...place, ...patch } });
    if (done) commit();
  }

  const placeSliders: {
    key: 'size' | 'aspect' | 'angle' | 'feather';
    label: string;
    min: number;
    max: number;
    step: number;
    scale: number;
    unit: string;
    for: Placement['shape'][];
  }[] = [
    { key: 'size', label: 'Size', min: 2, max: 150, step: 1, scale: 100, unit: '%', for: ['radial', 'linear'] },
    { key: 'aspect', label: 'Stretch', min: 20, max: 500, step: 5, scale: 100, unit: '%', for: ['radial'] },
    { key: 'angle', label: 'Angle', min: -180, max: 180, step: 1, scale: 1, unit: '°', for: ['radial', 'linear'] },
    { key: 'feather', label: 'Feather', min: 0, max: 100, step: 1, scale: 1, unit: '', for: ['radial', 'linear'] },
  ];

  const targets: { id: ToolTarget; label: string }[] = [
    { id: 'photo', label: 'Photo' },
    { id: 'object', label: 'Subject' },
    { id: 'background', label: 'Bg' },
  ];

  // Leave out the hint meant for the AI
  function cleanSummary(text: string): string {
    return text.replace(/\s*Use target "[^"]*"[^.]*\./g, '').trim();
  }
</script>

{#if !def}
  <div class="rounded-none border border-[#4a2a2a] bg-[#2a1d1d] px-2.5 py-1.5 text-[10px] text-red-200">
    Unknown tool "{props.tool}"
  </div>
{:else}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div onpointerdown={activate} onfocusin={activate} class="w-full">
    {#if !inst}
      <button
        type="button"
        onclick={applyNow}
        title={cleanSummary(def.summary)}
        class="group flex w-full items-start justify-between gap-2 rounded-none px-1.5 py-1.5 text-left transition-colors hover:bg-[#1c1c21] cursor-pointer"
      >
        <div class="min-w-0 flex-1 space-y-0.5">
          <div class="text-[11.5px] font-medium text-[#dcdce6] group-hover:text-white transition-colors truncate">
            {def.name}
          </div>
          <div class="line-clamp-1 text-[10px] text-[#7a7a88]">
            {cleanSummary(def.summary)}
          </div>
          {#if needsObject}
            <div class="text-[10px] text-[#f3cf82]">Select a subject first</div>
          {/if}
        </div>
        <span class="shrink-0 pt-0.5 text-[10px] text-[#6e6e7c] group-hover:text-[#9cc8ff] transition-colors">
          Apply
        </span>
      </button>
    {:else}
      <div class="space-y-2.5 py-1">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11.5px] font-medium text-white truncate">{def.name}</span>
          <div class="flex items-center gap-2 text-[10px] shrink-0">
            <button
              type="button"
              title={inst.enabled ? 'Hide this tool' : 'Show this tool'}
              onclick={() => change({ enabled: !inst!.enabled }, `${inst!.enabled ? 'Hide' : 'Show'} ${def!.name}`)}
              class="cursor-pointer transition-colors {inst.enabled
                ? 'text-[#7ab8ff] hover:text-white'
                : 'text-[#6e6e7c] hover:text-white'}"
            >
              {inst.enabled ? 'On' : 'Off'}
            </button>
            <button
              type="button"
              title="Back to the AI's values"
              onclick={resetToAi}
              class="cursor-pointer text-[#8a8a98] hover:text-white transition-colors"
            >
              Reset
            </button>
            <button
              type="button"
              title="Remove tool"
              onclick={() => remove()}
              class="cursor-pointer text-[#8a8a98] hover:text-red-300 transition-colors"
            >
              ✕
            </button>
          </div>
        </div>

        <div
          transition:slide={{ duration: 280, easing: cubicInOut }}
          class="space-y-2.5 {inst.enabled ? '' : 'opacity-50'}"
        >
          {#if def.id === 'matchColor'}
            <MatchColorSource params={inst.params} onchange={(patch) => (setParams(patch), commit())} />
          {/if}

          {#each def.params as spec (spec.key)}
            {#if spec.type === 'number' && spec.hidden}
              <!-- set by the effect's own control -->
            {:else if spec.type === 'number'}
              {@const v = typeof inst.params[spec.key] === 'number' ? (inst.params[spec.key] as number) : spec.def}
              {@const pct = ((v - spec.min) / Math.max(1e-6, spec.max - spec.min)) * 100}
              <div class="space-y-1">
                <div class="flex items-center justify-between gap-2 text-[10.5px]">
                  <button
                    type="button"
                    title="Back to the AI's value"
                    onclick={() => {
                      setParams({ [spec.key]: aiParams[spec.key] as number });
                      commit();
                    }}
                    class="truncate text-white/80 hover:text-white cursor-pointer"
                  >
                    {spec.label}
                  </button>
                  <ScrubValue
                    value={v}
                    min={spec.min}
                    max={spec.max}
                    step={spec.step ?? 1}
                    suffix={spec.unit ?? ''}
                    onchange={(next) => {
                      setParams({ [spec.key]: next });
                      commit();
                    }}
                  />
                </div>
                <div class="relative flex items-center h-2.5">
                  <div class="pointer-events-none absolute inset-x-0 h-[2px] rounded-full bg-white/20 overflow-hidden">
                    <div class="absolute top-0 bottom-0 left-0 bg-white/85" style="width: {pct}%;"></div>
                  </div>
                  <input
                    type="range"
                    class="splash-range relative z-10 w-full"
                    min={spec.min}
                    max={spec.max}
                    step={spec.step ?? 1}
                    value={v}
                    oninput={(e) => onNumber(spec.key, e)}
                    onchange={() => commit()}
                  />
                </div>
              </div>
            {:else if spec.type === 'choice'}
              <div class="space-y-1">
                <div class="text-[10.5px] text-white/80">{spec.label}</div>
                <div class="flex flex-wrap gap-1">
                  {#each spec.options as opt (opt.value)}
                    <button
                      type="button"
                      onclick={() => setChoice(spec.key, opt.value)}
                      class="rounded-none px-2 py-0.5 text-[10px] cursor-pointer transition-colors {inst.params[
                        spec.key
                      ] === opt.value
                        ? 'bg-[#2680eb]/20 text-white'
                        : 'bg-[#1c1c21] text-[#9a9aa8] hover:text-white'}"
                    >
                      {opt.label}
                    </button>
                  {/each}
                </div>
              </div>
            {:else}
              <label class="flex items-center justify-between text-[10.5px] text-white/80">
                <span>{spec.label}</span>
                <span class="flex items-center gap-1.5">
                  <span class="font-mono text-[9.5px] text-[#8a8a98]">{inst.params[spec.key]}</span>
                  <input
                    type="color"
                    value={String(inst.params[spec.key] ?? spec.def)}
                    oninput={(e) => setParams({ [spec.key]: (e.currentTarget as HTMLInputElement).value })}
                    onchange={() => commit()}
                    class="h-4 w-6 cursor-pointer rounded-none border border-[#34343e] bg-transparent"
                  />
                </span>
              </label>
            {/if}
          {/each}

          <div class="space-y-1 pt-2 border-t border-[#222229]">
            <div class="flex items-center justify-between gap-2 text-[10.5px]">
              <span class="text-white/80">Strength</span>
              <ScrubValue
                value={Math.round(inst.opacity)}
                min={0}
                max={100}
                step={1}
                suffix="%"
                onchange={(next) => {
                  change({ opacity: next });
                  commit();
                }}
              />
            </div>
            <div class="relative flex items-center h-2.5">
              <div class="pointer-events-none absolute inset-x-0 h-[2px] rounded-full bg-white/20 overflow-hidden">
                <div class="absolute top-0 bottom-0 left-0 bg-white/85" style="width: {inst.opacity}%;"></div>
              </div>
              <input
                type="range"
                class="splash-range relative z-10 w-full"
                min="0"
                max="100"
                value={inst.opacity}
                oninput={(e) => change({ opacity: Number((e.currentTarget as HTMLInputElement).value) })}
                onchange={() => commit()}
              />
            </div>
          </div>

          {#if layer}
            <div class="truncate pt-0.5 text-[10px] text-[#9cc8ff]">On layer: {layer.name}</div>
          {/if}
          <div class="flex gap-1 pt-0.5" hidden={!!layer}>
            {#each targets as t (t.id)}
              <button
                type="button"
                onclick={() => setTarget(t.id)}
                class="flex-1 rounded-none px-1 py-0.5 text-[10px] cursor-pointer transition-colors {inst.target ===
                t.id
                  ? 'bg-[#2680eb]/20 text-white'
                  : 'bg-[#1c1c21] text-[#8a8a98] hover:text-white'}"
              >
                {t.label}
              </button>
            {/each}
          </div>

          <div class="pt-1 border-t border-[#222229]">
            <button
              type="button"
              onclick={() => (showPlace = !showPlace)}
              class="flex items-center gap-1 text-[10px] text-[#9a9aa8] hover:text-white cursor-pointer"
            >
              <span>
                Placement & blend{place.shape !== 'all' || place.blend !== 'normal' || place.invert ? ' •' : ''}
              </span>
              <span class="text-[9px] text-[#6e6e7c]">{showPlace ? '▾' : '▸'}</span>
            </button>
            {#if showPlace}
              <div transition:slide={{ duration: 240, easing: cubicInOut }} class="mt-1.5 space-y-1.5">
                <div class="flex gap-1">
                  {#each [['all', 'All'], ['radial', 'Spot'], ['linear', 'Grad']] as [id, label] (id)}
                    <button
                      type="button"
                      onclick={() => setPlace({ shape: id as Placement['shape'] }, true)}
                      class="flex-1 rounded-none px-1 py-0.5 text-[10px] cursor-pointer transition-colors {place.shape ===
                      id
                        ? 'bg-[#2680eb]/20 text-white'
                        : 'bg-[#1c1c21] text-[#8a8a98] hover:text-white'}"
                    >
                      {label}
                    </button>
                  {/each}
                </div>
                {#if place.shape !== 'all'}
                  {#each placeSliders.filter((s) => s.for.includes(place.shape)) as ps (ps.key)}
                    <div class="flex items-center justify-between gap-1.5 text-[10px]">
                      <span class="text-[#9a9aa8]">{ps.label}</span>
                      <ScrubValue
                        value={Math.round(place[ps.key] * ps.scale)}
                        min={ps.min}
                        max={ps.max}
                        step={ps.step}
                        suffix={ps.unit}
                        onchange={(next) => setPlace({ [ps.key]: next / ps.scale }, true)}
                      />
                    </div>
                  {/each}
                {/if}
                <div class="flex items-center gap-1.5 text-[10px]">
                  <span class="text-[#9a9aa8]">Blend</span>
                  <select
                    value={place.blend}
                    onchange={(e) =>
                      setPlace({ blend: (e.currentTarget as HTMLSelectElement).value as Placement['blend'] }, true)}
                    class="flex-1 rounded-none bg-[#1c1c21] px-1.5 py-0.5 text-[10px] text-white outline-none"
                  >
                    {#each BLEND_MODES as b (b.id)}<option value={b.id} class="bg-[#18181c]">{b.label}</option>{/each}
                  </select>
                </div>
                <label class="flex items-center gap-1.5 text-[10px] text-[#9a9aa8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={place.invert}
                    onchange={(e) => setPlace({ invert: (e.currentTarget as HTMLInputElement).checked }, true)}
                  />
                  Invert
                </label>
                {#if place.shape !== 'all' || place.blend !== 'normal' || place.invert}
                  <button
                    type="button"
                    onclick={() => change({ place: undefined }, `Reset placement · ${def?.name}`)}
                    class="text-[10px] text-[#8a8a98] hover:text-white cursor-pointer"
                  >
                    Reset placement
                  </button>
                {/if}
              </div>
            {/if}
          </div>
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .splash-range {
    -webkit-appearance: none;
    appearance: none;
    background: transparent;
    cursor: pointer;
    height: 10px;
  }
  .splash-range::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 8px;
    height: 8px;
    border-radius: 9999px;
    background: #ffffff;
    box-shadow: 0 0 6px rgba(0, 0, 0, 0.7);
  }
</style>
