<!--
  Refine Edge (hair / fine detail) for the selected object: a floating panel plus an on-canvas
  brush and preview.
  - Views: red overlay, on black, on white, on a checkerboard — judge the edge against any colour.
  - Sliders: Edge radius (the automatic band), Smooth, Shift edge.
  - Brushes: Refine (paint over hair to include it), Keep (always selected), Remove (never).
  - Decontaminate colours: cutouts / lifted layers lose the old background's colour fringe.
  Changes re-run the refine shortly after you stop; Done keeps it (one undo step), Cancel restores.
-->
<script lang="ts">
  import { windowGrip } from '../windowGrip';
  import { untrack } from 'svelte';
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio } from '../../studio.svelte';
  import { getDecodedMaskForObject, decodeSegmentationMask } from '../../selection/maskOverlay';
  import type { ObjectEdgeRefine, SceneObject } from '../../selection/sceneObjects';
  import type { EdgeStroke } from '../../selection/edgeRefine';
  import { currentViewGeometry } from '../../canvas/viewGeometry';

  let { obj }: { obj: SceneObject } = $props();

  const DEFAULTS: ObjectEdgeRefine = { radius: 24, smooth: 20, shift: 0, strokes: [], decontaminate: true };
  type View = 'overlay' | 'black' | 'white' | 'checker';

  // Captured once when the panel opens (Cancel goes back to it)
  const initial = untrack(() => (obj.edge ? structuredClone($state.snapshot(obj.edge)) : null));
  let draft = $state<ObjectEdgeRefine>(
    untrack(() => (obj.edge ? structuredClone($state.snapshot(obj.edge)) : { ...DEFAULTS, strokes: [] })),
  );
  let view = $state<View>('black');
  let brush = $state<EdgeStroke['mode']>('refine');
  let brushSize = $state(0.03);
  let svgEl = $state<SVGSVGElement | null>(null);
  let previewEl = $state<HTMLCanvasElement | null>(null);
  let live = $state<EdgeStroke | null>(null);
  let cursor = $state<{ x: number; y: number } | null>(null);
  let photo = $state<HTMLImageElement | null>(null);

  let cr = $derived(studio.contentRect);
  const sx = (u: number) => (cr.x + u * cr.w) * STAGE_W;
  const sy = (v: number) => (cr.y + v * cr.h) * STAGE_H;
  const shortStage = $derived(Math.min(cr.w * STAGE_W, cr.h * STAGE_H));
  // the photo on screen may be moved by lens / rotate / flip; strokes and the preview follow it
  let geo = $derived(currentViewGeometry());

  // --- Re-run the refine (debounced) ------------------------------------
  let timer: ReturnType<typeof setTimeout> | null = null;
  let runSeq = 0;
  function schedule(ms = 280) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      const seq = ++runSeq;
      const ok = await studio.refineSelectedEdge?.($state.snapshot(draft) as ObjectEdgeRefine);
      if (seq === runSeq && ok === false) studio.showToast('Refine Edge could not run on this selection', 'info', 1800);
    }, ms);
  }
  // First run when the panel opens
  $effect(() => {
    untrack(() => schedule(30));
  });

  function setDraft(patch: Partial<ObjectEdgeRefine>, rerun = true) {
    draft = { ...draft, ...patch };
    if (rerun) schedule();
  }

  async function done() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
      await studio.refineSelectedEdge?.($state.snapshot(draft) as ObjectEdgeRefine);
    }
    studio.pushSnapshot(`Refine Edge · ${obj.shortLabel}`);
    studio.edgeRefineOpen = false;
  }
  async function cancel() {
    if (timer) clearTimeout(timer);
    runSeq++;
    await studio.refineSelectedEdge?.(initial);
    studio.edgeRefineOpen = false;
  }
  async function resetAll() {
    if (timer) clearTimeout(timer);
    runSeq++;
    draft = { ...DEFAULTS, strokes: [] };
    await studio.refineSelectedEdge?.(null);
    studio.showToast('Edge back to the original selection', 'info', 1400);
  }

  // --- Preview ----------------------------------------------------------
  $effect(() => {
    const url = studio.uploadedImageUrl;
    if (!url) return;
    const img = new Image();
    img.onload = () => (photo = img);
    img.src = url;
  });

  $effect(() => {
    const c = previewEl;
    const p = photo;
    void studio.maskVersion;
    void view;
    void obj.maskDataUrl;
    void cr;
    const g = geo;
    if (!c) return;
    const draw = async () => {
      const outCtx = c.getContext('2d')!;
      outCtx.clearRect(0, 0, STAGE_W, STAGE_H);
      const src = g.identity ? c : document.createElement('canvas');
      src.width = STAGE_W;
      src.height = STAGE_H;
      const ctx = src.getContext('2d', { willReadFrequently: true })!;
      await paint(ctx);
      if (!g.identity) g.drawWarped(outCtx, src);
    };
    const paint = async (ctx: CanvasRenderingContext2D) => {
      if (!obj.maskDataUrl) return;
      const dec = getDecodedMaskForObject(obj) ?? (await decodeSegmentationMask(obj.maskDataUrl));
      if (!dec) return;
      const X = cr.x * STAGE_W,
        Y = cr.y * STAGE_H,
        W = cr.w * STAGE_W,
        H = cr.h * STAGE_H;
      const bx = obj.box.x * STAGE_W,
        by = obj.box.y * STAGE_H,
        bw = obj.box.w * STAGE_W,
        bh = obj.box.h * STAGE_H;
      if (view === 'overlay') {
        // red over what is not selected
        ctx.fillStyle = 'rgba(239, 68, 68, 0.55)';
        ctx.fillRect(X, Y, W, H);
        ctx.globalCompositeOperation = 'destination-out';
        ctx.drawImage(dec.binaryCanvas, bx, by, bw, bh);
        ctx.globalCompositeOperation = 'source-over';
        return;
      }
      if (!p) return;
      // subject cut out over a solid / checker background
      const tmp = document.createElement('canvas');
      tmp.width = STAGE_W;
      tmp.height = STAGE_H;
      const t = tmp.getContext('2d')!;
      t.imageSmoothingQuality = 'high';
      t.drawImage(p, X, Y, W, H);
      t.globalCompositeOperation = 'destination-in';
      t.drawImage(dec.binaryCanvas, bx, by, bw, bh);
      if (view === 'checker') {
        const s = 10;
        for (let yy = 0; yy < H; yy += s)
          for (let xx = 0; xx < W; xx += s) {
            ctx.fillStyle = ((xx / s + yy / s) & 1) === 0 ? '#3a3a3a' : '#555';
            ctx.fillRect(X + xx, Y + yy, s, s);
          }
      } else {
        ctx.fillStyle = view === 'black' ? '#000' : '#fff';
        ctx.fillRect(X, Y, W, H);
      }
      ctx.drawImage(tmp, 0, 0);
    };
    void draw();
  });

  // --- Brush -------------------------------------------------------------
  function norm(e: PointerEvent): { u: number; v: number; px: number; py: number } {
    const r = svgEl!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * STAGE_W;
    const py = ((e.clientY - r.top) / r.height) * STAGE_H;
    const [qx, qy] = geo.identity ? [px, py] : (geo.toSource(px, py) ?? [px, py]);
    return { u: (qx / STAGE_W - cr.x) / cr.w, v: (qy / STAGE_H - cr.y) / cr.h, px, py };
  }
  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    svgEl?.setPointerCapture(e.pointerId);
    const { u, v } = norm(e);
    const mode: EdgeStroke['mode'] = e.altKey ? (brush === 'remove' ? 'keep' : 'remove') : brush;
    live = { mode, r: brushSize, points: [[u, v]] };
  }
  function move(e: PointerEvent) {
    const { u, v, px, py } = norm(e);
    cursor = { x: px, y: py };
    if (!live) return;
    const last = live.points[live.points.length - 1];
    // keep points ~a quarter brush apart
    if (Math.hypot(u - last[0], v - last[1]) * shortStage > Math.max(2, brushSize * shortStage * 0.25)) {
      live = { ...live, points: [...live.points, [u, v]] };
    }
  }
  function up() {
    if (!live) return;
    const s = live;
    live = null;
    setDraft({ strokes: [...draft.strokes, s] }, true);
  }
  function undoStroke() {
    if (!draft.strokes.length) return;
    setDraft({ strokes: draft.strokes.slice(0, -1) });
  }

  function onKey(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === '[') brushSize = Math.max(0.005, brushSize / 1.2);
    else if (e.key === ']') brushSize = Math.min(0.25, brushSize * 1.2);
    else if (e.key === 'Escape') void cancel();
    else if (e.key === 'Enter') void done();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      e.stopPropagation();
      undoStroke();
    } else return;
    e.preventDefault();
  }

  const strokeColour = (m: EdgeStroke['mode']) =>
    m === 'refine'
      ? 'rgba(74, 222, 128, 0.35)'
      : m === 'keep'
        ? 'rgba(96, 165, 250, 0.35)'
        : 'rgba(248, 113, 113, 0.35)';
  const pathOf = (s: EdgeStroke) =>
    s.points
      .map(([u, v], i) => {
        const [x, y] = geo.identity ? [sx(u), sy(v)] : geo.toDisplay(sx(u), sy(v));
        return `${i ? 'L' : 'M'}${x},${y}`;
      })
      .join(' ');

  const sliders: { key: 'radius' | 'smooth' | 'shift'; label: string; min: number; max: number; hint: string }[] = [
    {
      key: 'radius',
      label: 'Edge radius',
      min: 2,
      max: 120,
      hint: 'How far from the edge to look for hair and fine detail',
    },
    { key: 'smooth', label: 'Smooth', min: 0, max: 100, hint: 'Cleans speckles; too much softens fine strands' },
    { key: 'shift', label: 'Shift edge', min: -50, max: 50, hint: 'Pull the soft edge in (−) or push it out (+)' },
  ];
</script>

<svelte:window onkeydown={onKey} />

<!-- Preview + brush surface -->
<canvas
  bind:this={previewEl}
  width={STAGE_W}
  height={STAGE_H}
  class="absolute inset-0 w-full h-full z-[16] pointer-events-none"
></canvas>
<svg
  bind:this={svgEl}
  viewBox="0 0 {STAGE_W} {STAGE_H}"
  class="absolute inset-0 w-full h-full z-[17] cursor-none touch-none"
  role="application"
  aria-label="Refine edge brush"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onpointerleave={() => (cursor = null)}
>
  {#each draft.strokes as s, i (i)}
    <!-- finished strokes stay faint so the edge itself is easy to judge -->
    <path
      d={pathOf(s)}
      fill="none"
      opacity="0.4"
      stroke={strokeColour(s.mode)}
      stroke-width={s.r * shortStage * 2}
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  {/each}
  {#if live}
    <path
      d={pathOf(live)}
      fill="none"
      stroke={strokeColour(live.mode)}
      stroke-width={live.r * shortStage * 2}
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  {/if}
  {#if cursor}
    <circle
      cx={cursor.x}
      cy={cursor.y}
      r={brushSize * shortStage}
      fill="none"
      stroke="#fff"
      stroke-width="1.5"
      vector-effect="non-scaling-stroke"
      style="filter: drop-shadow(0 0 2px #000)"
    />
  {/if}
</svg>

<!-- Panel -->
<div
  class="absolute left-3 top-3 z-30 w-[244px] rounded-none border border-[#3a3a3a] bg-[#1c1c1f]/95 p-2.5 text-[11px] text-[#d6d6d6] shadow-2xl backdrop-blur"
  role="dialog"
  aria-label="Refine edge"
  tabindex="-1"
  onpointerdown={(e) => e.stopPropagation()}
>
  <div use:windowGrip class="mb-2 flex items-center gap-2">
    <span class="font-semibold text-white">Refine edge</span>
    <span class="truncate text-[10px] text-[#8a8a8a]">{obj.shortLabel}</span>
    {#if studio.edgeRefining}<span class="ml-auto text-[10px] text-[#fff3b0] animate-pulse">Refining…</span>{/if}
  </div>

  <div class="mb-2 grid grid-cols-4 gap-1">
    {#each [['overlay', 'Overlay'], ['black', 'Black'], ['white', 'White'], ['checker', 'Clear']] as const as [id, label]}
      <button
        type="button"
        onclick={() => (view = id)}
        class="rounded-none border px-1 py-0.5 text-[10px] cursor-pointer {view === id
          ? 'border-[#2680eb] bg-[#2680eb]/20 text-white'
          : 'border-[#333] bg-[#252528] text-[#a0a0a0] hover:text-white'}"
      >
        {label}
      </button>
    {/each}
  </div>

  {#each sliders as s (s.key)}
    <div class="mb-1.5" title={s.hint}>
      <div class="flex justify-between">
        <span class="text-[#b5b5b5]">{s.label}</span><span class="font-mono text-[10px]">
          {s.key === 'shift' && draft.shift > 0 ? '+' : ''}{draft[s.key]}{s.key === 'radius' ? ' px' : ''}
        </span>
      </div>
      <input
        type="range"
        class="studio-range w-full"
        min={s.min}
        max={s.max}
        value={draft[s.key]}
        oninput={(e) => setDraft({ [s.key]: Number((e.currentTarget as HTMLInputElement).value) }, false)}
        onchange={() => schedule(10)}
      />
    </div>
  {/each}

  <div class="mb-1 mt-2 text-[#b5b5b5]">
    Brush <span class="text-[10px] text-[#7a7a7a]">([ ] size · Alt = opposite)</span>
  </div>
  <div class="mb-1.5 grid grid-cols-3 gap-1">
    {#each [['refine', 'Refine hair', 'Paint over hair or fur to include its fine detail'], ['keep', 'Keep', 'Always part of the selection'], ['remove', 'Remove', 'Never part of the selection']] as const as [id, label, hint]}
      <button
        type="button"
        title={hint}
        onclick={() => (brush = id)}
        class="rounded-none border px-1 py-0.5 text-[10px] cursor-pointer {brush === id
          ? id === 'refine'
            ? 'border-green-400 bg-green-400/15 text-white'
            : id === 'keep'
              ? 'border-blue-400 bg-blue-400/15 text-white'
              : 'border-red-400 bg-red-400/15 text-white'
          : 'border-[#333] bg-[#252528] text-[#a0a0a0] hover:text-white'}"
      >
        {label}
      </button>
    {/each}
  </div>
  <div class="mb-2 flex items-center gap-2">
    <span class="w-9 text-[#9a9a9a]">Size</span>
    <input
      type="range"
      class="studio-range flex-1"
      min="5"
      max="250"
      value={Math.round(brushSize * 1000)}
      oninput={(e) => (brushSize = Number((e.currentTarget as HTMLInputElement).value) / 1000)}
    />
    <button
      type="button"
      disabled={!draft.strokes.length}
      onclick={undoStroke}
      title="Undo last stroke (Ctrl+Z)"
      class="rounded-none px-1 text-[10px] text-[#9a9a9a] hover:text-white disabled:opacity-30 cursor-pointer"
    >
      ↶ {draft.strokes.length || ''}
    </button>
  </div>

  <label
    class="mb-2 flex items-start gap-1.5 cursor-pointer"
    title="For cutouts and lifted layers: removes the old background's colour from see-through edges"
  >
    <input
      type="checkbox"
      class="mt-0.5"
      checked={draft.decontaminate}
      onchange={(e) => setDraft({ decontaminate: (e.currentTarget as HTMLInputElement).checked }, true)}
    />
    <span>Decontaminate colours <span class="text-[10px] text-[#7a7a7a]">(cutouts)</span></span>
  </label>

  <div class="flex gap-1">
    <button
      type="button"
      onclick={() => void done()}
      class="flex-1 rounded-none bg-[#2680eb] py-1 font-medium text-white hover:bg-[#3b8ff5] cursor-pointer"
    >
      Done
    </button>
    <button
      type="button"
      onclick={() => void cancel()}
      class="rounded-none bg-[#2a2a2e] px-2 py-1 hover:bg-[#333338] cursor-pointer"
    >
      Cancel
    </button>
    <button
      type="button"
      onclick={() => void resetAll()}
      title="Back to the original selection edge"
      class="rounded-none bg-[#2a2a2e] px-2 py-1 hover:bg-[#333338] cursor-pointer"
    >
      Reset
    </button>
  </div>
</div>
