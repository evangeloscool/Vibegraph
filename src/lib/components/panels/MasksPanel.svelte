<script lang="ts">
  /**
   * Masks: one list for every mask, whatever made it, and everything you can do with one.
   * The tools at the top are the same ones as in the toolbar (selection/masks.ts).
   */
  import ToolGrid from '../controls/ToolGrid.svelte';
  import PanelSwitch from '../controls/PanelSwitch.svelte';
  import { studio } from '../../studio.svelte';
  function rememberOverlay() {
    studio.settings.overlayColor = studio.overlayColor;
    studio.settings.overlayOpacity = studio.overlayOpacity;
    studio.saveSettings();
  }
  import { LOCAL_SLIDERS, zeroLocalAdj, type LocalSliderKey } from '../../local/localAdjustments';
  import { addAiMask } from '../../local/aiMasks';
  import type { SelectOp, SelectShape } from '../../selection/classicSelect';
  import { openColorRange } from '../../selection/colorRange.svelte';
  import { editMaskPoints } from '../../selection/maskPoints';
  import { reviewObject } from '../../ai/panels';
  import {
    activateMask,
    adjustmentCount,
    combineMasks,
    deleteMask,
    duplicateMask,
    fillMask,
    maskAdjustment,
    maskGradient,
    pickSelectShape,
    saveMask,
    setMaskAdjustment,
    updateGradient,
  } from '../../selection/masks';

  let renaming = $state<string | null>(null);
  let otherId = $state('');

  const list = $derived(studio.sceneObjects.filter((o) => o.maskDataUrl).reverse());
  const sel = $derived(studio.selectedObject?.maskDataUrl ? studio.selectedObject : null);
  const adj = $derived(maskAdjustment(sel?.id));
  const gradient = $derived(maskGradient(sel));
  const others = $derived(list.filter((o) => o.id !== sel?.id));
  const other = $derived(others.find((o) => o.id === otherId) ?? others[0] ?? null);
  const layerMasks = $derived(studio.layers.filter((l) => l.maskDataUrl));

  type Way = { label: string; hint: string; on?: () => boolean; run: () => void };
  const shape = (id: 'ai' | SelectShape, label: string, hint: string): Way => ({
    label,
    hint,
    on: () => studio.activeTool === 'select' && studio.selectShape === id,
    run: () => pickSelectShape(id),
  });
  const find = (source: 'subject' | 'sky' | 'background', label: string, hint: string): Way => ({
    label,
    hint,
    run: () => void addAiMask(source, studio.selectOp),
  });
  const WAYS: { name: string; ways: Way[] }[] = [
    {
      name: 'AI',
      ways: [
        shape('ai', 'Object', 'Click an object, or drag a box around it (W)'),
        find('subject', 'Subject', 'The main subject: people, animals, products'),
        find('sky', 'Sky', 'The sky, including clouds'),
        find('background', 'Background', 'Everything except the subject'),
      ],
    },
    {
      name: 'Select',
      ways: [
        shape('rect', 'Rectangle', 'Drag a box (L)'),
        shape('ellipse', 'Ellipse', 'Drag an ellipse (L)'),
        shape('lasso', 'Lasso', 'Draw around it (L)'),
        shape('polygon', 'Polygon', 'Click corners (L)'),
        shape('wand', 'Wand', 'Click a colour (L)'),
        { label: 'Colour', hint: 'Every pixel of a colour, skin tones, highlights…', run: () => openColorRange() },
      ],
    },
    {
      name: 'Draw',
      ways: [
        {
          label: 'Pen',
          hint: 'Precise curves with anchors you can edit later (P)',
          on: () => studio.activeTool === 'pen' && studio.shapeTool.penMode === 'selection',
          run: () => {
            studio.shapeTool.penMode = 'selection';
            studio.activeTool = 'pen';
          },
        },
        shape('brush', 'Brush', 'Paint a mask, or touch up the selected one (M, Alt erases)'),
        shape('linear', 'Linear', 'A soft fade across the photo: skies, foregrounds'),
        shape('radial', 'Radial', 'A soft ellipse: faces, subjects'),
      ],
    },
  ];

  const icons: Record<string, string> = {
    Object: 'M7 2H2v5m11-5h5v5M2 13v5h5M8 8l9 4-4 1-1 4z',
    Subject: 'M13.5 6a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M3 17q1-6 7-6t7 6z',
    Sky: 'M5 16a3.5 3.5 0 0 1 0-7 5 5 0 0 1 10 0 3.5 3.5 0 0 1 0 7z',
    Background: 'M2 3h16v14H2zM2 14l5-6 4 5 3-3 4 5M14 6h.1',
    Rectangle: 'M2 4h16v12H2z',
    Ellipse: 'M18 10a8 6 0 1 1-16 0 8 6 0 1 1 16 0',
    Lasso: 'M6 14C-8 7 12-1 17 7c3 6-5 8-10 6-4-1-2-4 1-3 4 2-1 6-3 7',
    Polygon: 'M10 2l8 6-3 9H5L2 8z',
    Wand: 'M2 16L13 5l2 2L4 18zM10 8l2 2M6 3v4M4 5h4M16 11v4m-2-2h4',
    Colour: 'M10 2Q4 9 4 12a6 6 0 0 0 12 0Q16 9 10 2M7 12q0 2 2 2',
    Pen: 'M2 18l3-11 7-3 4 4-3 7zM2 18l6-6M11 10a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0M14 2l4 4',
    Brush: 'M7 12L16 2q3-1 2 2L9 14M2 18c4-3 0-7 5-6 4 1 3 6-5 6z',
    Linear: 'M2 4h16v12H2zM5 4v12M8 4v12m4-12v12',
    Radial: 'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M14 10a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  };
  const groups = WAYS.map((g) => ({ ...g, tools: g.ways.map((w) => ({ ...w, icon: icons[w.label] })) }));

  const OPS: [SelectOp, string, string][] = [
    ['new', 'New', 'Make a new mask'],
    ['add', 'Add', 'Add to the selected mask (Shift)'],
    ['subtract', 'Subtract', 'Cut from the selected mask (Alt)'],
    ['intersect', 'Intersect', 'Keep only the overlap (Shift+Alt)'],
  ];

  function setSlider(key: LocalSliderKey, value: number) {
    if (!sel) return;
    // the tint would hide the change being made
    studio.showMaskOverlay = false;
    setMaskAdjustment(sel.id, { [key]: value });
  }
  const commit = (label: string) => sel && studio.pushSnapshot(`${sel.shortLabel}: ${label}`);
  const valueOf = (key: LocalSliderKey) => adj?.adj[key] ?? 0;
  const num = (e: Event) => +(e.currentTarget as HTMLInputElement).value;
</script>

<div class="tool-inspector flex min-h-0 flex-1 flex-col overflow-y-auto" role="region" aria-label="Masks">
  <section class="block">
    {#each groups as group (group.name)}
      <h3 class="tool-heading">{group.name === 'AI' ? 'AI selection' : group.name}</h3>
      <ToolGrid
        label={group.name}
        tools={group.tools}
        columns={group.name === 'Select' ? 3 : 4}
        disabled={!studio.hasImage || (group.name === 'AI' && studio.isSegmenting)}
      />
    {/each}
    <PanelSwitch
      label="Combine masks"
      options={OPS}
      value={studio.selectOp}
      disabled={(id) => id !== 'new' && !sel}
      choose={(id) => (studio.selectOp = id)}
    />
    {#if studio.isSegmenting}
      <p class="animate-pulse text-[11px] text-[#9cc8ff]">Finding the area…</p>
    {/if}
  </section>

  <section class="block">
    <div class="flex items-center gap-2 text-[11px] text-[#cfcfd4]">
      <label
        class="flex items-center gap-1.5 cursor-pointer"
        title="Tint what the selected mask covers (O). It is never exported."
      >
        <input type="checkbox" bind:checked={studio.showMaskOverlay} />Overlay
      </label>
      <input
        type="color"
        aria-label="Overlay colour"
        class="h-5 w-6 cursor-pointer bg-transparent"
        bind:value={studio.overlayColor}
        onchange={rememberOverlay}
      />
      <input
        type="range"
        aria-label="Overlay opacity"
        class="studio-range min-w-0 flex-1"
        min="10"
        max="100"
        bind:value={studio.overlayOpacity}
        onchange={rememberOverlay}
      />
      <span class="w-8 text-right font-mono text-[10px]">{studio.overlayOpacity}%</span>
    </div>
  </section>

  <section class="block">
    <h3 class="tool-heading">Masks <span>{list.length}</span></h3>
    {#if list.length}
      <ul class="max-h-44 overflow-y-auto">
        {#each list as o (o.id)}
          {@const active = sel?.id === o.id}
          {@const a = maskAdjustment(o.id)}
          <li class="flex items-center gap-1 {active ? 'bg-[#2680eb]/20' : 'hover:bg-[#1f1f23]'}">
            {#if renaming === o.id}
              <!-- svelte-ignore a11y_autofocus -->
              <input
                value={o.shortLabel}
                autofocus
                maxlength="64"
                aria-label="Mask name"
                onblur={(e) => {
                  if (renaming === o.id) saveMask(o.id, e.currentTarget.value);
                  renaming = null;
                }}
                onkeydown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                  else if (e.key === 'Escape') renaming = null;
                }}
                class="my-1 ml-1 min-w-0 flex-1 border border-[#3a3a40] bg-[#1a1a1d] px-1.5 py-1 text-white"
              />
            {:else}
              <button
                type="button"
                aria-pressed={active}
                title="Double-click to rename"
                onclick={() => activateMask(o.id)}
                ondblclick={() => (renaming = o.id)}
                class="flex min-w-0 flex-1 items-center gap-2 py-1 pl-1 text-left cursor-pointer {active
                  ? 'text-white'
                  : 'text-[#cfcfd4]'}"
              >
                <img class="h-7 w-10 shrink-0 bg-black object-contain" src={o.maskDataUrl} alt="" />
                <span class="truncate">{o.shortLabel}</span>
              </button>
            {/if}
            {#if a && adjustmentCount(o.id)}
              <button
                type="button"
                class="act"
                aria-pressed={a.visible}
                title="{a.visible ? 'Hide' : 'Show'} this mask's adjustments"
                onclick={() =>
                  studio.updateLocalAdjustment(
                    a.id,
                    { visible: !a.visible },
                    `${a.visible ? 'Hide' : 'Show'} ${o.shortLabel} adjustments`,
                  )}
              >
                {a.visible ? 'On' : 'Off'}
              </button>
            {/if}
            {#if !o.savedMask}
              <button
                type="button"
                class="act"
                title="Keep this mask. Unsaved, unedited selections are replaced by the next one."
                onclick={() => saveMask(o.id)}
              >
                Save
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  {#if sel}
    <section class="block">
      <h3 class="truncate text-[11.5px] font-semibold text-white">{sel.shortLabel}</h3>
      <div class="grid grid-cols-2 gap-1">
        <button
          type="button"
          class="chip"
          aria-pressed={Boolean(sel.maskInverted)}
          title="Swap inside and outside (Ctrl+Shift+I)"
          onclick={() => studio.invertSelectedMask?.()}
        >
          Invert
        </button>
        <button
          type="button"
          class="chip"
          title="Find hair and fine detail along the edge"
          onclick={() => {
            studio.activeTool = 'select';
            studio.edgeRefineOpen = true;
          }}
        >
          Refine edge
        </button>
        <button
          type="button"
          class="chip"
          title="Show this mask's points with the pen: drag them, click the outline to add one, Alt+click to remove one"
          onclick={() => editMaskPoints(sel)}
        >
          Edit points
        </button>
        <button
          type="button"
          class="chip"
          title="Colour, blur, glow and every effect, only inside this mask"
          onclick={() => {
            reviewObject(sel!.id);
            studio.openSidePanel?.('edit');
          }}
        >
          Effects
        </button>
        <button
          type="button"
          class="chip"
          title="Replace what's inside with AI, or heal it offline"
          onclick={() => fillMask(sel!.id)}
        >
          Generative fill
        </button>
        <button type="button" class="chip" onclick={() => (renaming = sel!.id)}>Rename</button>
        <button type="button" class="chip" onclick={() => duplicateMask(sel!.id)}>Duplicate</button>
        <button type="button" class="chip danger" onclick={() => deleteMask(sel!.id)}>Delete</button>
      </div>

      {#if gradient?.kind === 'radial'}
        <label class="slider">
          <span>Feather <b>{gradient.feather}</b></span>
          <input
            type="range"
            min="0"
            max="100"
            value={gradient.feather}
            class="studio-range w-full"
            onchange={(e) =>
              gradient?.kind === 'radial' &&
              updateGradient(sel!.id, { ...gradient, feather: num(e) }, 'Gradient feather')}
          />
        </label>
      {:else if !gradient}
        <label class="slider">
          <span>Feather <b>{sel.maskFeather ?? 0} px</b></span>
          <input
            type="range"
            min="0"
            max="20"
            value={sel.maskFeather ?? 0}
            class="studio-range w-full"
            onchange={(e) => void studio.refineSelectedMask?.({ featherPx: num(e) }, 'Feather mask')}
          />
        </label>
        <label class="slider">
          <span>Grow or shrink <b>{sel.maskExpand ?? 0} px</b></span>
          <input
            type="range"
            min="-12"
            max="12"
            value={sel.maskExpand ?? 0}
            class="studio-range w-full"
            onchange={(e) => void studio.refineSelectedMask?.({ expandPx: num(e) }, 'Grow mask')}
          />
        </label>
      {/if}

      {#if other}
        <select
          aria-label="Combine with another mask"
          value={other.id}
          onchange={(e) => (otherId = e.currentTarget.value)}
          class="w-full border border-[#2c2c30] bg-[#1a1a1d] px-1 py-1 text-[11px] text-[#cfcfd4]"
        >
          {#each others as o (o.id)}<option value={o.id}>Combine with {o.shortLabel}</option>{/each}
        </select>
        <div class="flex gap-1">
          {#each ['add', 'subtract', 'intersect'] as const as op (op)}
            <button type="button" class="chip flex-1 capitalize" onclick={() => combineMasks(sel!.id, other!.id, op)}>
              {op}
            </button>
          {/each}
        </div>
      {/if}
    </section>

    <section class="block">
      <div class="flex items-center justify-between">
        <h3 class="text-[11.5px] font-semibold text-white">Adjustments</h3>
        <button
          type="button"
          class="chip"
          disabled={!adjustmentCount(sel.id)}
          onclick={() => {
            setMaskAdjustment(sel!.id, zeroLocalAdj());
            commit('reset');
          }}
        >
          Reset
        </button>
      </div>
      {#each LOCAL_SLIDERS as s (s.key)}
        {@const v = valueOf(s.key)}
        <label
          class="slider"
          title="Double-click to reset"
          ondblclick={() => {
            setSlider(s.key, 0);
            commit(`${s.label} reset`);
          }}
        >
          <span>{s.label} <b class:set={v !== 0}>{v > 0 && s.min < 0 ? '+' : ''}{v}</b></span>
          <input
            type="range"
            data-ai-control="local:{s.key}"
            min={s.min}
            max={s.max}
            value={v}
            class="studio-range w-full"
            oninput={(e) => setSlider(s.key, num(e))}
            onchange={() => commit(`${s.label} ${valueOf(s.key)}`)}
          />
        </label>
      {/each}
      <label class="slider">
        <span>Amount <b>{adj?.amount ?? 100}</b></span>
        <input
          type="range"
          min="0"
          max="100"
          value={adj?.amount ?? 100}
          disabled={!adj}
          class="studio-range w-full"
          oninput={(e) => setMaskAdjustment(sel!.id, {}, { amount: num(e) })}
          onchange={() => commit('Amount')}
        />
      </label>
    </section>
  {/if}

  {#if layerMasks.length}
    <section class="block">
      <h3 class="text-[10.5px] text-[#8a8a90]">On layers</h3>
      {#each layerMasks as layer (layer.id)}
        <div class="flex items-center gap-2">
          <img class="h-7 w-10 shrink-0 bg-black object-contain" src={layer.maskDataUrl} alt="" />
          <span class="min-w-0 flex-1 truncate text-[#cfcfd4]">{layer.name}</span>
          <button
            type="button"
            class="act"
            aria-pressed={layer.maskEnabled}
            title="Turn this layer's mask on or off"
            onclick={() => {
              const on = !layer.maskEnabled;
              studio.updateLayer(layer.id, { maskEnabled: on });
              studio.pushSnapshot(on ? 'Layer mask on' : 'Layer mask off');
            }}
          >
            {layer.maskEnabled ? 'On' : 'Off'}
          </button>
        </div>
      {/each}
    </section>
  {/if}
</div>

<style>
  .block {
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-bottom: 1px solid #28282d;
  }
  .chip {
    padding: 4px 7px;
    border: 1px solid #2c2c30;
    font-size: 11px;
    color: #cfcfd4;
    cursor: pointer;
  }
  .chip:hover:not(:disabled) {
    border-color: #4a4a50;
    color: #fff;
  }
  .chip[aria-pressed='true'] {
    border-color: #2680eb;
    background: rgba(38, 128, 235, 0.2);
    color: #fff;
  }
  .chip.danger:hover {
    border-color: #7f1d1d;
    color: #fca5a5;
  }
  .chip:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .act {
    flex-shrink: 0;
    padding: 4px 8px;
    font-size: 11px;
    color: #9cc8ff;
    cursor: pointer;
  }
  .act[aria-pressed='false'] {
    color: #8a8a90;
  }
  .act:hover {
    color: #fff;
  }
  button:focus-visible {
    outline: 1px solid #2680eb;
    outline-offset: 1px;
  }
</style>
