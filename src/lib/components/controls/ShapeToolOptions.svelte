<script lang="ts">
  /** Options strip for the shape tool (U) and the pen (P). Changes also apply to the selected shape layer. */
  import { studio } from '../../studio.svelte';
  import { SHAPE_KINDS, isOpenShape, shapePaths } from '../../layers/shapes';
  import { selectionFromShape } from '../../layers/shapeActions';
  import { applyPenPathLayerToMask } from '../../selection/maskToPenPath';

  let t = $derived(studio.shapeTool);
  let shape = $derived(studio.activeLayer?.kind === 'shape' ? (studio.activeLayer.shape ?? null) : null);
  // with a shape layer selected, show its own settings
  let v = $derived(
    shape
      ? {
          ...t,
          ...shape,
          radius: shape.radius ?? t.radius,
          sides: shape.sides ?? t.sides,
          inner: shape.inner ?? t.inner,
          dash: shape.dash ?? 'solid',
        }
      : t,
  );
  let kind = $derived(shape ? shape.kind : studio.activeTool === 'pen' ? 'path' : t.kind);
  let paths = $derived(
    shape ? shapePaths(shape, studio.imageDimensions.width || 1, studio.imageDimensions.height || 1) : [],
  );
  /** Stroke always shows (lines, paths with no closed outline). */
  let open = $derived(shape ? isOpenShape(shape, paths) : kind === 'line' || kind === 'arrow');
  /** Has an end an arrowhead can sit on. */
  let hasEnds = $derived(!!shape && paths.some((p) => !p.closed && p.nodes.length >= 2));
  const set = studio.setShapeStyle.bind(studio);
</script>

{#if studio.activeTool === 'shape'}
  <div
    class="flex items-center rounded-none border border-[#3a3a3a] overflow-hidden shrink-0"
    role="group"
    aria-label="Shape"
  >
    {#each SHAPE_KINDS as [k, label] (k)}
      <button
        type="button"
        aria-pressed={t.kind === k}
        onclick={() => (studio.shapeTool.kind = k)}
        class="px-1.5 py-0.5 cursor-pointer {t.kind === k
          ? 'bg-[#2680eb] text-white font-medium'
          : 'text-[#bdbdbd] hover:bg-[#3a3a3a]'}"
      >
        {label}
      </button>
    {/each}
  </div>
{:else}
  <div
    class="flex items-center rounded-none border border-[#3a3a3a] overflow-hidden shrink-0"
    role="group"
    aria-label="Pen makes"
  >
    {#each [['selection', 'Mask', 'The closed path becomes a mask'], ['shape', 'Shape', 'The path becomes a shape layer']] as const as [k, label, tip] (k)}
      <button
        type="button"
        title={tip}
        aria-pressed={t.penMode === k}
        onclick={() => (studio.shapeTool.penMode = k)}
        class="px-1.5 py-0.5 cursor-pointer {t.penMode === k
          ? 'bg-[#2680eb] text-white font-medium'
          : 'text-[#bdbdbd] hover:bg-[#3a3a3a]'}"
      >
        {label}
      </button>
    {/each}
  </div>
{/if}

{#if studio.activeTool === 'shape' || t.penMode === 'shape' || shape}
  {#if kind !== 'line' && kind !== 'arrow'}
    <label class="flex items-center gap-1 text-[#a8a8a8] cursor-pointer shrink-0" title="Fill closed shapes">
      <input
        type="checkbox"
        checked={v.fillOn}
        onchange={(e) => set({ fillOn: (e.currentTarget as HTMLInputElement).checked }, 'Shape fill')}
      />Fill
      <input
        type="color"
        value={v.fill}
        oninput={(e) => set({ fill: (e.currentTarget as HTMLInputElement).value, fillOn: true }, 'Shape fill')}
        aria-label="Fill colour"
        class="h-5 w-6 cursor-pointer rounded-none border border-[#555] bg-transparent"
      />
    </label>
  {/if}
  <label
    class="flex items-center gap-1 text-[#a8a8a8] cursor-pointer shrink-0"
    title={open ? 'Lines and open paths always show their stroke' : 'Outline'}
  >
    <input
      type="checkbox"
      checked={v.strokeOn || open}
      disabled={open}
      onchange={(e) => set({ strokeOn: (e.currentTarget as HTMLInputElement).checked }, 'Shape stroke')}
    />Stroke
    <input
      type="color"
      value={v.stroke}
      oninput={(e) => set({ stroke: (e.currentTarget as HTMLInputElement).value, strokeOn: true }, 'Shape stroke')}
      aria-label="Stroke colour"
      class="h-5 w-6 cursor-pointer rounded-none border border-[#555] bg-transparent"
    />
  </label>
  <label class="flex items-center gap-1 text-[#a8a8a8] shrink-0" title="Stroke width in photo pixels">
    <input
      type="number"
      min="0.5"
      max="500"
      step="0.5"
      value={v.strokeWidth}
      oninput={(e) => {
        const n = +(e.currentTarget as HTMLInputElement).value;
        if (n > 0) set({ strokeWidth: n }, 'Stroke width');
      }}
      class="w-12 rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[10.5px] text-[#e2e2e2]"
    />px
  </label>
  <select
    aria-label="Stroke style"
    value={v.dash}
    onchange={(e) =>
      set({ dash: (e.currentTarget as HTMLSelectElement).value as 'solid' | 'dash' | 'dot' }, 'Stroke style')}
    class="rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[10.5px] text-[#e2e2e2] shrink-0"
  >
    <option value="solid">Solid</option><option value="dash">Dashed</option><option value="dot">Dotted</option>
  </select>
  {#if kind === 'rect'}
    <label class="flex items-center gap-1 text-[#a8a8a8] shrink-0" title="Corner radius in photo pixels">
      Radius
      <input
        type="number"
        min="0"
        max="5000"
        step="1"
        value={v.radius}
        oninput={(e) => set({ radius: Math.max(0, +(e.currentTarget as HTMLInputElement).value) }, 'Corner radius')}
        class="w-12 rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[10.5px] text-[#e2e2e2]"
      />
    </label>
  {:else if kind === 'polygon' || kind === 'star'}
    <label class="flex items-center gap-1 text-[#a8a8a8] shrink-0">
      {kind === 'star' ? 'Points' : 'Sides'}
      <input
        type="number"
        min="3"
        max="64"
        step="1"
        value={v.sides}
        oninput={(e) =>
          set(
            { sides: Math.max(3, Math.min(64, Math.round(+(e.currentTarget as HTMLInputElement).value))) },
            kind === 'star' ? 'Star points' : 'Polygon sides',
          )}
        class="w-10 rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[10.5px] text-[#e2e2e2]"
      />
    </label>
    {#if kind === 'star'}
      <label
        class="flex items-center gap-1.5 text-[#a8a8a8] shrink-0"
        title="Inner points, as a share of the outer ones"
      >
        Inner
        <input
          type="range"
          min="10"
          max="95"
          value={Math.round(v.inner * 100)}
          oninput={(e) => set({ inner: +(e.currentTarget as HTMLInputElement).value / 100 }, 'Star inner radius')}
          class="studio-range w-16"
        />
      </label>
    {/if}
  {/if}
  {#if shape && hasEnds}
    <label class="flex items-center gap-1 text-[#a8a8a8] cursor-pointer shrink-0">
      <input
        type="checkbox"
        checked={!!shape.arrowStart}
        onchange={(e) => set({ arrowStart: (e.currentTarget as HTMLInputElement).checked }, 'Arrowhead')}
      />◂ Start
    </label>
    <label class="flex items-center gap-1 text-[#a8a8a8] cursor-pointer shrink-0">
      <input
        type="checkbox"
        checked={shape.arrowEnd ?? shape.kind === 'arrow'}
        onchange={(e) => set({ arrowEnd: (e.currentTarget as HTMLInputElement).checked }, 'Arrowhead')}
      />End ▸
    </label>
  {/if}
{/if}
{#if shape}
  {#if studio.activeLayer && studio.selectedObjectId}
    <button
      type="button"
      onclick={() => applyPenPathLayerToMask()}
      title="Update the active selection mask from this Bezier Pen path (keeps your local color edits)"
      class="rounded-none bg-[#2680eb] px-2 py-0.5 font-medium text-white hover:bg-[#3b8ff5] cursor-pointer shrink-0"
    >
      ✓ Apply Path to Mask
    </button>
  {/if}
  <button
    type="button"
    onclick={() => selectionFromShape()}
    title="Select the shape's area"
    class="rounded-none px-1.5 py-0.5 text-[#ccc] hover:bg-[#3a3a3a] cursor-pointer shrink-0"
  >
    Make selection
  </button>
{/if}
<span class="text-[#a8a8a8] truncate">
  {#if studio.activeTool === 'shape'}
    Drag to draw · Shift = even · Alt = from the centre · click a shape to pick it, drag to move · drag its points to
    reshape
  {:else}
    Click for corners, drag for curves · drag a finished mask's points to reshape it, click its outline to add one ·
    click the first point to close · Enter ends · Backspace undoes a point · Shift+click adds a hole · Alt+click removes
    a point
  {/if}
</span>
