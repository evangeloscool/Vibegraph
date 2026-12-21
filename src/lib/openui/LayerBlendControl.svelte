<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    showQuickToggles: z.boolean().optional(),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio, type BlendMode, type StudioLayer } from '../studio.svelte';
  import {
    alignLayers,
    defaultFill,
    distributeLayers,
    fillCss,
    movable,
    type AlignEdge,
    type FillType,
  } from '../layers/layerStack';
  import { selectionMaskUrl } from '../selection/classicSelect';
  import FillLayerSettings from '../components/panels/FillLayerSettings.svelte';
  import AdjustLayerSettings from '../components/panels/AdjustLayerSettings.svelte';
  import { filmstrip, copyLayersTo } from '../batch/filmstrip.svelte';
  import { ADJUST_KINDS, type AdjustKind } from '../layers/adjustLayers';
  import { shapePaths, toSvgD } from '../layers/shapes';
  import { selectionFromShape, pickShapeTool } from '../layers/shapeActions';
  import LayerStyleDialog from '../components/dialogs/LayerStyleDialog.svelte';
  import { hasStyle } from '../layers/layerStyles';
  import {
    SMART_FILTERS,
    filterInfo,
    canFilter,
    addSmartFilter,
    setSmartFilter,
    removeSmartFilter,
    moveSmartFilter,
    convertToSmartObject,
    unpackSmartObject,
    replaceContents,
    rasterizeLayer,
    type SmartFilterKind,
  } from '../layers/smartObjects';
  import { layerScope } from '../layers/layerScope.svelte';
  import { CATEGORY_META, FILTER_LIST } from '../effects/filters';
  import { startPuppet } from '../layers/puppet.svelte';
  let replaceEl = $state<HTMLInputElement | null>(null);

  let { props }: ComponentRenderProps<typeof schema> = $props();

  const modes: [BlendMode, string][] = [
    ['source-over', 'Normal'],
    ['dissolve', 'Dissolve'],
    ['darken', 'Darken'],
    ['multiply', 'Multiply'],
    ['color-burn', 'Color Burn'],
    ['linear-burn', 'Linear Burn'],
    ['darker-color', 'Darker Color'],
    ['lighten', 'Lighten'],
    ['screen', 'Screen'],
    ['color-dodge', 'Color Dodge'],
    ['lighter', 'Linear Dodge (Add)'],
    ['lighter-color', 'Lighter Color'],
    ['overlay', 'Overlay'],
    ['soft-light', 'Soft Light'],
    ['hard-light', 'Hard Light'],
    ['vivid-light', 'Vivid Light'],
    ['linear-light', 'Linear Light'],
    ['pin-light', 'Pin Light'],
    ['hard-mix', 'Hard Mix'],
    ['difference', 'Difference'],
    ['exclusion', 'Exclusion'],
    ['subtract', 'Subtract'],
    ['divide', 'Divide'],
    ['hue', 'Hue'],
    ['saturation', 'Saturation'],
    ['color', 'Color'],
    ['luminosity', 'Luminosity'],
    ['destination-out', 'Erase below'],
  ];

  // Top-most layer rendered first (Photoshop order), groups with their layers indented under them
  let selectedLayer = $derived(studio.activeLayer);
  let rows = $derived.by(() => {
    const ids = new Set(studio.layers.map((l) => l.id));
    const parent = (l: StudioLayer) => (l.groupId && ids.has(l.groupId) ? l.groupId : null);
    const out: { layer: StudioLayer; depth: number; first: boolean; last: boolean }[] = [];
    const walk = (gid: string | null, depth: number) => {
      const kids = studio.layers.filter((l) => parent(l) === gid).reverse();
      kids.forEach((l, i) => {
        out.push({ layer: l, depth, first: i === 0, last: i === kids.length - 1 });
        if (l.kind === 'group' && !l.collapsed) walk(l.id, depth + 1);
      });
    };
    walk(null, 0);
    return out;
  });
  let picked = $derived(
    new Set(studio.selectedLayerIds.length ? studio.selectedLayerIds : selectedLayer ? [selectedLayer.id] : []),
  );

  function pick(e: MouseEvent | KeyboardEvent, id: string) {
    if (e.ctrlKey || e.metaKey) {
      const cur = studio.selectedLayerIds.length
        ? studio.selectedLayerIds
        : studio.activeLayerId
          ? [studio.activeLayerId]
          : [];
      studio.selectedLayerIds = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    } else if (e.shiftKey && studio.activeLayerId) {
      const order = rows.map((r) => r.layer.id);
      const a = order.indexOf(studio.activeLayerId);
      const b = order.indexOf(id);
      studio.selectedLayerIds = order.slice(Math.min(a, b), Math.max(a, b) + 1);
      return;
    } else {
      studio.selectedLayerIds = [id];
    }
    studio.activeLayerId = id;
    layerScope.use(id);
  }

  /** Black & white and invert: on the layer in scope as a filter, otherwise on the photo. */
  let scoped = $derived(layerScope.layer);
  const layerToggle = (kind: 'grayscale' | 'invert') => scoped?.smartFilters?.find((f) => f.kind === kind);
  let mono = $derived(scoped ? !!layerToggle('grayscale')?.on : studio.adjustments.grayscale);
  let inverted = $derived(scoped ? !!layerToggle('invert')?.on : studio.adjustments.invert);
  function toggle(kind: 'grayscale' | 'invert', label: string) {
    if (scoped) {
      const f = layerToggle(kind);
      if (f) removeSmartFilter(scoped.id, f.id);
      else addSmartFilter(scoped.id, kind);
      return;
    }
    studio.adjustments[kind] = !studio.adjustments[kind];
    studio.pushSnapshot(studio.adjustments[kind] ? label : `No ${label.toLowerCase()}`);
  }

  let aspect = $derived(studio.imageDimensions.width / Math.max(1, studio.imageDimensions.height));
  let pickedIds = $derived([...picked]);
  function align(edge: AlignEdge) {
    studio.applyLayerMoves(
      alignLayers(studio.layers, pickedIds, edge, aspect),
      pickedIds.length > 1 ? 'Align layers' : 'Align to photo',
    );
  }
  function distribute(axis: 'h' | 'v') {
    studio.applyLayerMoves(distributeLayers(studio.layers, pickedIds, axis, aspect), 'Distribute layers');
  }
  let canMove = $derived(
    pickedIds.some((id) => {
      const l = studio.layers.find((x) => x.id === id);
      return l && (l.kind === 'group' || movable(l));
    }),
  );

  let newOpen = $state(false);
  /** The layer whose Layer Style editor is open. */
  let styleFor = $state<string | null>(null);
  let adjOpen = $state(false);
  let copyOpen = $state(false);
  function copyTo(id: string) {
    copyOpen = false;
    const ids = studio.selectedLayerIds.length
      ? [...studio.selectedLayerIds]
      : studio.activeLayerId
        ? [studio.activeLayerId]
        : [];
    if (!ids.length) return studio.showToast('Select the layers to copy first', 'info', 1800);
    void copyLayersTo(id, ids);
  }
  function newAdjust(kind: AdjustKind) {
    newOpen = false;
    adjOpen = false;
    // with a selection on the photo, the adjustment only covers the selection
    const mask = studio.selectedObject?.maskDataUrl ? selectionMaskUrl(studio.selectedObject) : null;
    studio.addAdjustLayer(kind, { maskDataUrl: mask });
  }
  async function newFill(type: FillType) {
    newOpen = false;
    // with a selection on the photo, the fill only covers the selection
    const mask = studio.selectedObject?.maskDataUrl ? selectionMaskUrl(studio.selectedObject) : null;
    studio.addFillLayer(
      defaultFill(type, studio.fgColor === '#000000' && type === 'solid' ? '#2680eb' : studio.fgColor, studio.bgColor),
      { maskDataUrl: mask },
    );
  }
</script>

{#if props.showQuickToggles}
  <div class="space-y-2.5">
    {#if selectedLayer}
      <!-- Opacity and blend of the active layer -->
      <div class="rounded-none border border-[#353535] bg-[#1a1a1a] p-2 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[10px] font-semibold uppercase tracking-wider text-[#9cc8ff] truncate">
            {selectedLayer.name}
          </span>
          <select
            data-ai-control="layer:blend"
            value={selectedLayer.blendMode}
            onchange={(e) =>
              studio.updateLayer(selectedLayer.id, {
                blendMode: (e.currentTarget as HTMLSelectElement).value as BlendMode,
              })}
            class="rounded-none border border-[#3a3a3a] bg-[#262626] px-1.5 py-0.5 text-[10px] text-[#e2e2e2] focus:border-[#2680eb] focus:outline-none"
          >
            {#each modes as [val, label]}
              <option value={val}>{label}</option>
            {/each}
          </select>
        </div>

        <div class="space-y-1">
          <div class="flex justify-between text-[10px]">
            <span class="text-[#a5a5a5]">Opacity</span>
            <span class="font-mono text-[#e2e2e2]">{selectedLayer.opacity}%</span>
          </div>
          <input
            type="range"
            data-ai-control="layer:opacity"
            min="0"
            max="100"
            value={selectedLayer.opacity}
            oninput={(e) =>
              studio.updateLayer(selectedLayer.id, {
                opacity: Number((e.currentTarget as HTMLInputElement).value),
              })}
            class="studio-range w-full"
          />
        </div>
      </div>
    {/if}

    {#if selectedLayer?.kind === 'fill' && selectedLayer.fill}
      <FillLayerSettings layer={selectedLayer} />
    {/if}
    {#if selectedLayer?.kind === 'adjust' && selectedLayer.adjust}
      <AdjustLayerSettings layer={selectedLayer} />
    {/if}
    {#if selectedLayer?.kind === 'shape' && selectedLayer.shape}
      {@const sh = selectedLayer.shape}
      {@const lineLike = sh.kind === 'line' || sh.kind === 'arrow'}
      <div
        class="flex flex-wrap items-center gap-1.5 rounded-none border border-[#353535] bg-[#1a1a1a] p-2 text-[10px] text-[#a5a5a5]"
      >
        {#if !lineLike}
          <label class="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={sh.fillOn}
              onchange={(e) =>
                studio.setShapeStyle({ fillOn: (e.currentTarget as HTMLInputElement).checked }, 'Shape fill')}
            />Fill
            <input
              type="color"
              value={sh.fill}
              oninput={(e) =>
                studio.setShapeStyle({ fill: (e.currentTarget as HTMLInputElement).value, fillOn: true }, 'Shape fill')}
              class="h-5 w-7 cursor-pointer rounded-none border border-[#444] bg-transparent"
            />
          </label>
        {/if}
        <label class="flex items-center gap-1 cursor-pointer">
          <input
            type="checkbox"
            checked={sh.strokeOn || lineLike}
            disabled={lineLike}
            onchange={(e) =>
              studio.setShapeStyle({ strokeOn: (e.currentTarget as HTMLInputElement).checked }, 'Shape stroke')}
          />Stroke
          <input
            type="color"
            value={sh.stroke}
            oninput={(e) =>
              studio.setShapeStyle(
                { stroke: (e.currentTarget as HTMLInputElement).value, strokeOn: true },
                'Shape stroke',
              )}
            class="h-5 w-7 cursor-pointer rounded-none border border-[#444] bg-transparent"
          />
        </label>
        <label class="flex items-center gap-1">
          <input
            type="number"
            min="0.5"
            max="500"
            step="0.5"
            value={sh.strokeWidth}
            oninput={(e) => {
              const n = +(e.currentTarget as HTMLInputElement).value;
              if (n > 0) studio.setShapeStyle({ strokeWidth: n }, 'Stroke width');
            }}
            class="w-12 rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[10px] text-[#e2e2e2]"
          />px
        </label>
        <button
          type="button"
          onclick={() => pickShapeTool(sh.kind === 'path' ? 'pen' : undefined)}
          title="Drag the shape's points (U / P)"
          class="rounded-none px-1.5 py-0.5 text-[#ccc] hover:bg-[#333] cursor-pointer"
        >
          Edit points
        </button>
        <button
          type="button"
          onclick={() => selectionFromShape(selectedLayer.id)}
          title="Select the shape's area"
          class="rounded-none px-1.5 py-0.5 text-[#ccc] hover:bg-[#333] cursor-pointer"
        >
          Make selection
        </button>
      </div>
    {/if}

    {#if selectedLayer && canFilter(selectedLayer)}
      {@const sl = selectedLayer}
      <div class="space-y-1.5 rounded-none border border-[#353535] bg-[#1a1a1a] p-2 text-[10px] text-[#a5a5a5]">
        <div class="flex items-center justify-between gap-2">
          <span class="font-medium text-[#d0d0d0]">{sl.smart ? 'Smart object' : 'Smart filters'}</span>
          <select
            data-ai-control="layer:add-filter"
            aria-label="Add a smart filter"
            value=""
            onchange={(e) => {
              const v = (e.currentTarget as HTMLSelectElement).value;
              (e.currentTarget as HTMLSelectElement).value = '';
              if (!v) return;
              layerScope.use(sl.id);
              if (v.startsWith('fx:')) void studio.openTool?.(v.slice(3), 'photo');
              else if (v === 'tone') void studio.openPanel?.('relight');
              else addSmartFilter(sl.id, v as SmartFilterKind);
            }}
            class="rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[10px] text-[#e2e2e2]"
          >
            <option value="">+ Filter…</option>
            <option value="tone">Light & colour sliders…</option>
            {#each SMART_FILTERS as f (f.kind)}<option value={f.kind}>{f.label}</option>{/each}
            {#each Object.entries(CATEGORY_META) as [id, meta] (id)}
              <optgroup label={meta.label}>
                {#each FILTER_LIST.filter((d) => d.category === id) as d (d.id)}
                  <option value="fx:{d.id}">{d.name}</option>
                {/each}
              </optgroup>
            {/each}
          </select>
        </div>
        {#each sl.smartFilters ?? [] as f, i (f.id)}
          {@const info = filterInfo(f)}
          <div class="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={f.on}
              title="Show this filter"
              onchange={(e) => setSmartFilter(sl.id, f.id, { on: (e.currentTarget as HTMLInputElement).checked })}
            />
            {#if f.fx || f.tone}
              <button
                type="button"
                title="Show the settings of {info.label}"
                onclick={() => {
                  layerScope.use(sl.id);
                  if (f.fx) void studio.openTool?.(f.fx.tool, 'photo');
                  else void studio.openPanel?.('relight');
                }}
                class="w-[72px] truncate text-left underline decoration-dotted underline-offset-2 cursor-pointer hover:text-white {f.on
                  ? 'text-[#9cc8ff]'
                  : 'text-[#6f6f6f]'}"
              >
                {info.label}
              </button>
            {:else}
              <span class="w-[72px] truncate {f.on ? 'text-[#d6d6d6]' : 'text-[#6f6f6f]'}">{info.label}</span>
            {/if}
            <input
              type="range"
              data-ai-control="layer:filter:{f.kind}"
              min={info.min}
              max={info.max}
              step={info.step ?? 1}
              value={f.amount}
              aria-label="{info.label} amount"
              oninput={(e) => setSmartFilter(sl.id, f.id, { amount: +(e.currentTarget as HTMLInputElement).value })}
              class="studio-range min-w-0 flex-1"
            />
            <span class="w-8 text-right font-mono text-[#cfcfcf]">{f.amount}{info.unit}</span>
            <button
              type="button"
              disabled={i === 0}
              onclick={() => moveSmartFilter(sl.id, f.id, -1)}
              aria-label="Apply earlier"
              class="rounded-none px-0.5 text-[#999] hover:text-white disabled:opacity-30 cursor-pointer"
            >
              ↑
            </button>
            <button
              type="button"
              disabled={i === (sl.smartFilters?.length ?? 0) - 1}
              onclick={() => moveSmartFilter(sl.id, f.id, 1)}
              aria-label="Apply later"
              class="rounded-none px-0.5 text-[#999] hover:text-white disabled:opacity-30 cursor-pointer"
            >
              ↓
            </button>
            <button
              type="button"
              onclick={() => removeSmartFilter(sl.id, f.id)}
              aria-label="Delete {info.label}"
              class="rounded-none px-0.5 text-[#999] hover:text-white cursor-pointer"
            >
              ✕
            </button>
          </div>
        {/each}
        <div class="flex flex-wrap gap-1 pt-0.5">
          <button
            type="button"
            onclick={() => void convertToSmartObject()}
            title="Pack the selected layers into one object you can transform, filter and mask as a unit"
            class="rounded-none border border-[#3a3a3a] px-1.5 py-0.5 text-[#ccc] hover:bg-[#333] cursor-pointer"
          >
            {studio.selectedLayerIds.length > 1
              ? `Pack ${studio.selectedLayerIds.length} into smart object`
              : 'Convert to smart object'}
          </button>
          {#if sl.smart?.layers.length}
            <button
              type="button"
              onclick={() => unpackSmartObject(sl.id)}
              title="Unpack the layers inside"
              class="rounded-none border border-[#3a3a3a] px-1.5 py-0.5 text-[#ccc] hover:bg-[#333] cursor-pointer"
            >
              Edit contents
            </button>
          {/if}
          {#if sl.kind !== 'shape'}
            <button
              type="button"
              onclick={() => replaceEl?.click()}
              title="Swap in another picture, keeping the place, transform, mask, filters and style"
              class="rounded-none border border-[#3a3a3a] px-1.5 py-0.5 text-[#ccc] hover:bg-[#333] cursor-pointer"
            >
              Replace contents…
            </button>
            <input
              bind:this={replaceEl}
              type="file"
              accept="image/*"
              class="hidden"
              onchange={(e) => {
                const f = (e.currentTarget as HTMLInputElement).files?.[0];
                (e.currentTarget as HTMLInputElement).value = '';
                if (f) void replaceContents(sl.id, f);
              }}
            />
            <button
              type="button"
              onclick={() => startPuppet()}
              title="Pin the layer and bend it"
              class="rounded-none border border-[#3a3a3a] px-1.5 py-0.5 text-[#ccc] hover:bg-[#333] cursor-pointer"
            >
              Puppet warp
            </button>
            {#if sl.smartFilters?.length || sl.smart}
              <button
                type="button"
                onclick={() => void rasterizeLayer(sl.id)}
                title="Bake the filters into the pixels"
                class="rounded-none border border-[#3a3a3a] px-1.5 py-0.5 text-[#ccc] hover:bg-[#333] cursor-pointer"
              >
                Rasterize
              </button>
            {/if}
          {/if}
        </div>
      </div>
    {/if}

    <!-- New layer / group / clip / align -->
    {#if studio.uploadedImageUrl}
      <div class="flex flex-wrap items-center gap-1 text-[10px]">
        <div class="relative">
          <button
            type="button"
            onclick={() => (newOpen = !newOpen)}
            aria-expanded={newOpen}
            title="New fill layer or group"
            class="rounded-none border border-[#3a3a3a] bg-[#222] px-1.5 py-0.5 text-[#e2e2e2] hover:border-[#2680eb] cursor-pointer"
          >
            + New
          </button>
          {#if newOpen}
            <div
              class="absolute left-0 top-full z-30 mt-1 w-44 rounded-none border border-[#3a3a3a] bg-[#1d1d1f] p-1 shadow-xl"
              role="menu"
            >
              {#each [['solid', 'Colour fill'], ['gradient', 'Gradient fill'], ['pattern', 'Pattern fill']] as const as [t, label] (t)}
                <button
                  type="button"
                  role="menuitem"
                  onclick={() => newFill(t)}
                  class="block w-full rounded-none px-2 py-1 text-left text-[#ddd] hover:bg-[#2680eb]/30 cursor-pointer"
                >
                  {label}
                </button>
              {/each}
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={adjOpen}
                onclick={() => (adjOpen = !adjOpen)}
                class="flex w-full items-center justify-between rounded-none px-2 py-1 text-left text-[#ddd] hover:bg-[#2680eb]/30 cursor-pointer"
              >
                Adjustment layer <span class="text-[#888]">{adjOpen ? '▾' : '▸'}</span>
              </button>
              {#if adjOpen}
                <div class="ml-2 border-l border-[#333] pl-1" role="menu" aria-label="Adjustment layers">
                  {#each ADJUST_KINDS as k (k.kind)}
                    <button
                      type="button"
                      role="menuitem"
                      onclick={() => newAdjust(k.kind)}
                      class="block w-full rounded-none px-2 py-0.5 text-left text-[#ddd] hover:bg-[#2680eb]/30 cursor-pointer"
                    >
                      {k.label}
                    </button>
                  {/each}
                </div>
              {/if}
              <button
                type="button"
                role="menuitem"
                onclick={() => {
                  newOpen = false;
                  studio.groupLayers();
                }}
                disabled={!studio.layers.length}
                class="block w-full rounded-none px-2 py-1 text-left text-[#ddd] hover:bg-[#2680eb]/30 disabled:opacity-40 cursor-pointer"
              >
                Group selected (Ctrl+G)
              </button>
              <p class="px-2 pt-1 text-[9px] leading-snug text-[#777]">
                With a selection on the photo, a fill or adjustment covers only the selection.
              </p>
            </div>
          {/if}
        </div>
        {#if filmstrip.items.length > 1 && studio.layers.length}
          <div class="relative">
            <button
              type="button"
              onclick={() => (copyOpen = !copyOpen)}
              aria-expanded={copyOpen}
              title="Copy the selected layers into another open document"
              class="rounded-none px-1.5 py-0.5 text-[#ccc] hover:bg-[#333] cursor-pointer"
            >
              Copy to ▾
            </button>
            {#if copyOpen}
              <div
                class="absolute left-0 top-full z-30 mt-1 w-48 rounded-none border border-[#3a3a3a] bg-[#1d1d1f] p-1 shadow-xl"
                role="menu"
                aria-label="Copy layers to"
              >
                {#each filmstrip.items.filter((x) => x.id !== filmstrip.activeId) as d (d.id)}
                  <button
                    type="button"
                    role="menuitem"
                    onclick={() => copyTo(d.id)}
                    class="block w-full truncate rounded-none px-2 py-1 text-left text-[#ddd] hover:bg-[#2680eb]/30 cursor-pointer"
                  >
                    {d.name}
                  </button>
                {/each}
                <p class="px-2 pt-1 text-[9px] leading-snug text-[#777]">
                  The layers keep their pixel size, centred. Vibegraph switches to that document.
                </p>
              </div>
            {/if}
          </div>
        {/if}
        <button
          type="button"
          onclick={() => (studio.activeTool = studio.activeTool === 'gradient' ? 'select' : 'gradient')}
          aria-pressed={studio.activeTool === 'gradient'}
          title="Gradient tool: drag across the photo (Shift+G)"
          class="rounded-none px-1.5 py-0.5 cursor-pointer {studio.activeTool === 'gradient'
            ? 'bg-[#2680eb]/25 text-white'
            : 'text-[#ccc] hover:bg-[#333]'}"
        >
          Gradient
        </button>
        <button
          type="button"
          onclick={() => (studio.activeTool = studio.activeTool === 'bucket' ? 'select' : 'bucket')}
          aria-pressed={studio.activeTool === 'bucket'}
          title="Paint bucket: click an area to fill it (K)"
          class="rounded-none px-1.5 py-0.5 cursor-pointer {studio.activeTool === 'bucket'
            ? 'bg-[#2680eb]/25 text-white'
            : 'text-[#ccc] hover:bg-[#333]'}"
        >
          Bucket
        </button>
        <button
          type="button"
          onclick={() => (studio.activeTool = studio.activeTool === 'shape' ? 'select' : 'shape')}
          aria-pressed={studio.activeTool === 'shape'}
          title="Shape tool: rectangles, ellipses, polygons, stars, lines, arrows (U)"
          class="rounded-none px-1.5 py-0.5 cursor-pointer {studio.activeTool === 'shape'
            ? 'bg-[#2680eb]/25 text-white'
            : 'text-[#ccc] hover:bg-[#333]'}"
        >
          Shape
        </button>
        <button
          type="button"
          onclick={() => (studio.activeTool = studio.activeTool === 'pen' ? 'select' : 'pen')}
          aria-pressed={studio.activeTool === 'pen'}
          title="Pen: draw paths with curves, as a shape or a selection (P)"
          class="rounded-none px-1.5 py-0.5 cursor-pointer {studio.activeTool === 'pen'
            ? 'bg-[#2680eb]/25 text-white'
            : 'text-[#ccc] hover:bg-[#333]'}"
        >
          Pen
        </button>
        {#if selectedLayer}
          {#if selectedLayer.kind === 'group'}
            <button
              type="button"
              onclick={() => studio.ungroupLayer(selectedLayer.id)}
              title="Ungroup (Ctrl+Shift+G)"
              class="rounded-none px-1.5 py-0.5 text-[#ccc] hover:bg-[#333] cursor-pointer"
            >
              Ungroup
            </button>
          {/if}
          <button
            type="button"
            onclick={() => studio.toggleClip(selectedLayer.id)}
            aria-pressed={!!selectedLayer.clip}
            title="Clipping mask: show this layer only where the layer below has pixels (Ctrl+Alt+G)"
            class="rounded-none px-1.5 py-0.5 cursor-pointer {selectedLayer.clip
              ? 'bg-[#2680eb]/25 text-white'
              : 'text-[#ccc] hover:bg-[#333]'}"
          >
            Clip ↴
          </button>
        {/if}
        {#if studio.copiedLayerStyle && pickedIds.length}
          <button
            type="button"
            onclick={() => studio.pasteLayerStyle(pickedIds)}
            title="Paste the copied layer style onto the picked layers"
            class="rounded-none px-1.5 py-0.5 text-[#ccc] hover:bg-[#333] cursor-pointer"
          >
            Paste fx
          </button>
        {/if}
        {#if canMove}
          <div class="ml-auto flex items-center gap-0.5" role="group" aria-label="Align and distribute">
            {#each [['left', '⇤', 'Align left edges'], ['hcenter', '↔', 'Align centres (horizontal)'], ['right', '⇥', 'Align right edges'], ['top', '⤒', 'Align top edges'], ['vmiddle', '↕', 'Align middles (vertical)'], ['bottom', '⤓', 'Align bottom edges']] as const as [edge, icon, hint] (edge)}
              <button
                type="button"
                title="{hint}{pickedIds.length < 2 ? ' (to the photo)' : ''}"
                aria-label={hint}
                onclick={() => align(edge)}
                class="rounded-none px-1 text-[11px] text-[#bbb] hover:bg-[#333] hover:text-white cursor-pointer"
              >
                {icon}
              </button>
            {/each}
            {#if pickedIds.length >= 3}
              <button
                type="button"
                title="Distribute horizontally (equal gaps)"
                aria-label="Distribute horizontally"
                onclick={() => distribute('h')}
                class="rounded-none px-1 text-[11px] text-[#bbb] hover:bg-[#333] hover:text-white cursor-pointer"
              >
                ⋯
              </button>
              <button
                type="button"
                title="Distribute vertically (equal gaps)"
                aria-label="Distribute vertically"
                onclick={() => distribute('v')}
                class="rounded-none px-1 text-[11px] text-[#bbb] hover:bg-[#333] hover:text-white cursor-pointer"
              >
                ⋮
              </button>
            {/if}
          </div>
        {/if}
      </div>
    {/if}

    <!-- Layers, top first -->
    <div class="space-y-1">
      {#each [...studio.textLayers].reverse() as t, pos (t.id)}
        {@const isSelectedText = studio.activeTextId === t.id}
        <div data-text-id={t.id}
          role="button"
          tabindex="0"
          onclick={() => {
            studio.activeTextId = t.id;
            studio.activeTool = 'text';
            studio.openSidePanel?.('text');
          }}
          onkeydown={(e) => {
            if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
              studio.activeTextId = t.id;
              studio.activeTool = 'text';
              studio.openSidePanel?.('text');
            }
          }}
          class="rounded-none border px-2 py-1.5 flex items-center gap-2 cursor-pointer transition-colors {isSelectedText
            ? 'border-[#2680eb]/70 bg-[#2680eb]/15'
            : 'border-[#333333] bg-[#1c1c1c] hover:border-[#484848]'}"
        >
          <button
            type="button"
            title={t.visible ? 'Hide text layer' : 'Show text layer'}
            onclick={(e) => {
              e.stopPropagation();
              studio.updateTextLayer(t.id, { visible: !t.visible });
            }}
            class="h-5 w-5 rounded-none flex items-center justify-center text-[11px] shrink-0 cursor-pointer {t.visible
              ? 'text-[#9cc8ff] hover:bg-[#323232]'
              : 'text-[#555555] hover:bg-[#323232]'}"
          >
            {t.visible ? '◉' : '○'}
          </button>
          <div
            class="grid h-7 w-9 shrink-0 place-items-center rounded-none border border-[#3a3a44] bg-[#141418] font-serif text-[13px] font-bold text-[#e6e6f0]"
          >
            T
          </div>
          <div class="min-w-0 flex-1">
            <div class="truncate text-[11px] font-medium text-[#e4e4ec]">{t.text || 'Text'}</div>
            <div class="text-[9.5px] font-mono uppercase text-[#8a8a98]">TYPE · {t.opacity}%</div>
          </div>
          {#each ['up', 'down'] as direction}
            <button
              type="button"
              title="Move text layer {direction}"
              aria-label="Move text layer {direction}"
              disabled={direction === 'up' ? pos === 0 : pos === studio.textLayers.length - 1}
              class="h-6 w-6 text-[14px] hover:bg-[#333] disabled:opacity-25 cursor-pointer"
              onclick={(e) => {
                e.stopPropagation();
                studio.reorderTextLayer(t.id, direction === 'up' ? 1 : -1);
              }}
            >
              {direction === 'up' ? '↑' : '↓'}
            </button>
          {/each}
          <button
            type="button"
            title="Delete text layer"
            aria-label="Delete text layer"
            onclick={(e) => {
              e.stopPropagation();
              studio.removeTextLayer(t.id);
            }}
            class="h-5 w-5 rounded-none grid place-items-center text-[10px] text-[#888] hover:bg-[#323232] hover:text-white cursor-pointer shrink-0"
          >
            ✕
          </button>
        </div>
      {/each}
      {#each rows as { layer, depth, first, last } (layer.id)}
        {@const isSelected = picked.has(layer.id)}
        {@const isTop = first}
        {@const isBottom = last}
        <div data-layer-id={layer.id}
          role="button"
          tabindex="0"
          onclick={(e) => pick(e, layer.id)}
          onkeydown={(e) => {
            if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) pick(e, layer.id);
          }}
          style="margin-left: {depth * 14 + (layer.clip ? 10 : 0)}px"
          class="rounded-none border px-2 py-1.5 flex items-center gap-2 cursor-pointer transition-colors {isSelected
            ? 'border-[#2680eb]/70 bg-[#2680eb]/15'
            : 'border-[#333333] bg-[#1c1c1c] hover:border-[#484848]'}"
        >
          {#if layer.clip}<span class="-ml-1 text-[11px] text-[#9cc8ff]" title="Clipped to the layer below">
              ↳
            </span>{/if}
          <button
            type="button"
            title={layer.visible ? 'Hide layer' : 'Show layer'}
            onclick={(e) => {
              e.stopPropagation();
              studio.updateLayer(layer.id, { visible: !layer.visible });
            }}
            class="h-5 w-5 rounded-none flex items-center justify-center text-[11px] shrink-0 cursor-pointer {layer.visible
              ? 'text-[#9cc8ff] hover:bg-[#323232]'
              : 'text-[#5a5a5a] hover:bg-[#323232]'}"
          >
            {layer.visible ? '◉' : '○'}
          </button>

          {#if layer.kind === 'group'}
            <button
              type="button"
              title={layer.collapsed ? 'Open group' : 'Close group'}
              aria-label={layer.collapsed ? 'Open group' : 'Close group'}
              onclick={(e) => {
                e.stopPropagation();
                studio.updateLayer(layer.id, { collapsed: !layer.collapsed });
              }}
              class="h-7 w-9 rounded-none border border-[#444] bg-[#26262a] grid place-items-center text-[12px] text-[#c4b5fd] shrink-0 cursor-pointer"
            >
              {layer.collapsed ? '▸' : '▾'} 📁
            </button>
          {:else if layer.kind === 'shape' && layer.shape}
            {@const sh = layer.shape}
            <div class="h-7 w-9 rounded-none border border-[#444] canvas-checker overflow-hidden shrink-0">
              <svg viewBox="0 0 36 28" class="h-full w-full" aria-hidden="true">
                <path
                  d={toSvgD(
                    shapePaths(sh, studio.imageDimensions.width || 1, studio.imageDimensions.height || 1),
                    ([u, v]) => [u * 36, v * 28],
                  )}
                  fill={sh.fillOn ? sh.fill : 'none'}
                  fill-rule="evenodd"
                  stroke={sh.strokeOn || sh.kind === 'line' || sh.kind === 'arrow' || sh.kind === 'path'
                    ? sh.stroke
                    : 'none'}
                  stroke-width="1.2"
                />
              </svg>
            </div>
          {:else if layer.kind === 'adjust'}
            <div
              class="h-7 w-9 rounded-none border border-[#444] bg-[#26262a] grid place-items-center shrink-0"
              title={layer.adjust ? ADJUST_KINDS.find((k) => k.kind === layer.adjust?.kind)?.label : ''}
            >
              <svg viewBox="0 0 16 16" class="h-4 w-4" aria-hidden="true">
                <circle cx="8" cy="8" r="6" fill="none" stroke="#bbb" stroke-width="1.3" /><path
                  d="M8 2a6 6 0 0 1 0 12z"
                  fill="#bbb"
                />
              </svg>
            </div>
          {:else if layer.kind === 'fill' && layer.fill}
            <div class="h-7 w-9 rounded-none border border-[#444] canvas-checker overflow-hidden shrink-0">
              <div class="h-full w-full" style="background: {fillCss(layer.fill)}; background-size: cover"></div>
            </div>
          {:else}
            <div class="h-7 w-9 rounded-none border border-[#444] canvas-checker overflow-hidden shrink-0">
              <img src={layer.imageUrl} alt={layer.name} class="h-full w-full object-cover" />
            </div>
          {/if}

          <div class="min-w-0 flex-1">
            <div class="text-[11px] font-medium text-[#ececec] truncate">{layer.name}</div>
            <div class="flex items-center gap-1.5 text-[9px] text-[#8a8a8a]">
              <span class="uppercase">
                {layer.smart
                  ? 'smart object'
                  : layer.kind === 'adjust'
                    ? 'adjustment'
                    : layer.paintedByHand
                      ? 'paint'
                      : layer.kind}
              </span>
              {#if layer.smartFilters?.some((f) => f.on)}<span
                  class="rounded-none border border-[#2680eb]/50 px-1 text-[#8fc1ff]"
                  title="Smart filters"
                >
                  filters
                </span>{/if}
              <span>·</span>
              <span>{layer.opacity}%</span>
              {#if layer.maskDataUrl}
                <button
                  type="button"
                  title="Toggle strict mask protection (keeps pixels outside mask 100% original)"
                  onclick={(e) => {
                    e.stopPropagation();
                    studio.updateLayer(layer.id, { maskEnabled: !layer.maskEnabled });
                  }}
                  class="rounded-none px-1 py-0.2 border cursor-pointer {layer.maskEnabled
                    ? 'border-[#ff40b4]/60 bg-[#ff40b4]/15 text-[#ff9cd6]'
                    : 'border-[#444] bg-[#222] text-[#7c7c7c]'}"
                >
                  {layer.maskEnabled ? 'Masked' : 'Unmasked'}
                </button>
              {/if}
            </div>
          </div>

          <div class="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              hidden={layer.kind === 'adjust'}
              title="Layer style: shadow, glow, stroke, bevel, overlays"
              aria-label="Layer style"
              aria-pressed={styleFor === layer.id}
              onclick={(e) => {
                e.stopPropagation();
                studio.activeLayerId = layer.id;
                styleFor = styleFor === layer.id ? null : layer.id;
              }}
              class="rounded-none px-1 py-0.5 text-[10px] italic font-semibold cursor-pointer {hasStyle(layer.style)
                ? 'text-[#fbbf24]'
                : 'text-[#7a7a7a]'} hover:bg-[#333] hover:text-white"
            >
              fx
            </button>
            {#if layer.kind === 'cutout'}
              <button
                type="button"
                title="Move / Scale / Rotate layer (Magic Grab)"
                onclick={(e) => {
                  e.stopPropagation();
                  studio.activeLayerId = layer.id;
                  studio.activeTool = 'move';
                }}
                class="rounded-none px-1 py-0.5 text-[10px] text-[#7dd3fc] hover:bg-[#333] hover:text-white cursor-pointer"
              >
                ✥
              </button>
            {/if}
            <button
              type="button"
              disabled={isTop}
              title="Move layer up"
              onclick={(e) => {
                e.stopPropagation();
                studio.moveLayer(layer.id, 'up');
              }}
              class="h-6 w-6 text-[14px] text-[#ddd] hover:bg-[#333] hover:text-white disabled:opacity-25 cursor-pointer"
            >
              ↑
            </button>
            <button
              type="button"
              disabled={isBottom}
              title="Move layer down"
              onclick={(e) => {
                e.stopPropagation();
                studio.moveLayer(layer.id, 'down');
              }}
              class="h-6 w-6 text-[14px] text-[#ddd] hover:bg-[#333] hover:text-white disabled:opacity-25 cursor-pointer"
            >
              ↓
            </button>
            <button
              type="button"
              title="Duplicate layer"
              onclick={(e) => {
                e.stopPropagation();
                studio.duplicateLayer(layer.id);
              }}
              class="rounded-none px-1 py-0.5 text-[10px] text-[#9a9a9a] hover:bg-[#333] hover:text-white cursor-pointer"
            >
              ⧉
            </button>
            <button
              type="button"
              title="Delete layer"
              onclick={(e) => {
                e.stopPropagation();
                studio.deleteLayer(layer.id);
              }}
              class="rounded-none px-1 py-0.5 text-[10px] text-[#9a9a9a] hover:bg-red-900/50 hover:text-red-200 cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>
      {/each}

      <!-- The photo itself -->
      {#if studio.uploadedImageUrl}
        <button
          type="button"
          title="Sliders and effects change the whole photo"
          onclick={() => layerScope.use(null)}
          class="w-full rounded-none border border-[#2c2c2c] bg-[#181818] px-2 py-1.5 flex items-center gap-2 text-left opacity-90 hover:border-[#444] cursor-pointer"
        >
          <span class="h-5 w-5 flex items-center justify-center text-[10px] text-[#787878] shrink-0">🔒</span>
          <div class="h-7 w-9 rounded-none border border-[#3a3a3a] overflow-hidden shrink-0">
            <img src={studio.uploadedImageUrl} alt="Original" class="h-full w-full object-cover" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="text-[11px] font-medium text-[#cfcfcf] truncate">
              {studio.documentName ?? 'Original Photo'}
            </div>
            <div class="text-[9px] text-[#777]">
              BASE · {Math.abs(studio.transform.rotation90) % 180 === 90
                ? `${Math.round(studio.imageDimensions.height * studio.transform.h)} × ${Math.round(studio.imageDimensions.width * studio.transform.w)}`
                : `${Math.round(studio.imageDimensions.width * studio.transform.w)} × ${Math.round(studio.imageDimensions.height * studio.transform.h)}`}
              px
            </div>
          </div>
        </button>
      {:else}
        <p class="text-[11px] text-[#848484]">
          Run an AI edit, Offline Remove, or Lift Cutout to build your non-destructive layer stack here.
        </p>
      {/if}
    </div>

    {#if studio.selectedObject || props.showQuickToggles}
      <div class="sticky bottom-0 z-10 -mx-2.5 bg-[#161619]/96 px-2.5 pt-2 pb-1 border-t border-[#222228] space-y-1.5">
        {#if studio.selectedObject}
          <div class="grid grid-cols-2 gap-1.5">
            {#if studio.canMagicGrabSelected}
              <button
                type="button"
                onclick={() => void studio.magicGrabSelected?.()}
                class="rounded-none border border-[#38bdf8]/50 bg-[#38bdf8]/10 py-1 text-[10px] text-[#9ce0ff] hover:bg-[#38bdf8]/20 cursor-pointer font-medium"
              >
                ✥ Magic Grab
              </button>
            {/if}
            <button
              type="button"
              onclick={() => studio.exportSelectedCutout?.()}
              class="rounded-none border border-[#ff40b4]/50 bg-[#ff40b4]/10 py-1 text-[10px] text-[#ff9cd6] hover:bg-[#ff40b4]/20 cursor-pointer"
            >
              Export Cutout PNG
            </button>
          </div>
        {/if}

        {#if props.showQuickToggles && !studio.selectedObjectId}
          <div class="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onclick={() => {
                toggle('grayscale', 'Black & white');
              }}
              class="rounded-none border py-1 text-[11px] cursor-pointer {mono
                ? 'border-[#2680eb] bg-[#2680eb]/20 text-white font-medium'
                : 'border-[#353535] bg-[#1d1d1d] text-[#c4c4c4] hover:text-white'}"
            >
              Black &amp; White
            </button>
            <button
              type="button"
              onclick={() => {
                toggle('invert', 'Invert');
              }}
              class="rounded-none border py-1 text-[11px] cursor-pointer {inverted
                ? 'border-[#2680eb] bg-[#2680eb]/20 text-white font-medium'
                : 'border-[#353535] bg-[#1d1d1d] text-[#c4c4c4] hover:text-white'}"
            >
              Invert Colors
            </button>
          </div>
        {/if}
      </div>
    {/if}
    {#if styleFor && studio.layers.some((l) => l.id === styleFor)}
      <LayerStyleDialog layerId={styleFor} onclose={() => (styleFor = null)} />
    {/if}
  </div>
{/if}
