<script lang="ts">
  /**
   * Layer Style editor (fx): tick an effect to turn it on, click its name to see its settings.
   * Changes show live; one history step per pause. Presets, copy / paste and clear at the bottom.
   */
  import { studio } from '../../studio.svelte';
  import { PATTERNS } from '../../layers/layerStack';
  import {
    forgetPattern,
    getPattern,
    importPatternFile,
    isKept,
    keepPattern,
    listPatterns,
    patternLib,
  } from '../../layers/patternLibrary.svelte';
  import { GRAD_KINDS, gradCss, type GradSpec, type GradStop } from '../../layers/styleGradient';
  import {
    FX_DEFAULTS,
    FX_LABEL,
    FX_ORDER,
    STYLE_PRESETS,
    cloneStyle,
    hasStyle,
    type FxKey,
    type LayerStyle,
  } from '../../layers/layerStyles';

  let { layerId, onclose }: { layerId: string; onclose: () => void } = $props();
  let layer = $derived(studio.layers.find((l) => l.id === layerId) ?? null);
  let style = $derived<LayerStyle>(layer?.style ?? {});
  let openKey = $state<FxKey | 'blending'>('dropShadow');

  // Drag the editor by its title bar (it starts at the left edge, clear of the photo's middle)
  let pos = $state({ x: 12, y: 64 });
  let dragFrom: { x: number; y: number; px: number; py: number } | null = null;
  function grab(e: PointerEvent) {
    if ((e.target as HTMLElement).closest('button')) return;
    dragFrom = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
  }
  function drag(e: PointerEvent) {
    if (!dragFrom) return;
    pos = {
      x: Math.max(0, Math.min(window.innerWidth - 120, dragFrom.px + e.clientX - dragFrom.x)),
      y: Math.max(0, Math.min(window.innerHeight - 40, dragFrom.py + e.clientY - dragFrom.y)),
    };
  }

  type Field =
    | { k: string; label: string; type: 'range'; min: number; max: number; step?: number; unit?: string }
    | { k: string; label: string; type: 'color' }
    | { k: string; label: string; type: 'select'; options: [string, string][] }
    | { k: string; label: string; type: 'check' };

  // Photoshop's modes, in its order (the ones the canvas lacks are mixed per pixel)
  const BLENDS: [string, string][] = [
    ['source-over', 'Normal'],
    ['dissolve', 'Dissolve'],
    ['darken', 'Darken'],
    ['multiply', 'Multiply'],
    ['color-burn', 'Colour burn'],
    ['linear-burn', 'Linear burn'],
    ['darker-color', 'Darker colour'],
    ['lighten', 'Lighten'],
    ['screen', 'Screen'],
    ['color-dodge', 'Colour dodge'],
    ['lighter', 'Linear dodge (add)'],
    ['lighter-color', 'Lighter colour'],
    ['overlay', 'Overlay'],
    ['soft-light', 'Soft light'],
    ['hard-light', 'Hard light'],
    ['vivid-light', 'Vivid light'],
    ['linear-light', 'Linear light'],
    ['pin-light', 'Pin light'],
    ['hard-mix', 'Hard mix'],
    ['difference', 'Difference'],
    ['exclusion', 'Exclusion'],
    ['subtract', 'Subtract'],
    ['divide', 'Divide'],
    ['hue', 'Hue'],
    ['saturation', 'Saturation'],
    ['color', 'Colour'],
    ['luminosity', 'Luminosity'],
  ];
  const op: Field = { k: 'opacity', label: 'Opacity', type: 'range', min: 0, max: 100, unit: '%' };
  const blend: Field = { k: 'blend', label: 'Blend', type: 'select', options: BLENDS };
  const angle: Field = { k: 'angle', label: 'Angle', type: 'range', min: -180, max: 180, unit: '°' };
  const dist: Field = { k: 'distance', label: 'Distance', type: 'range', min: 0, max: 200, unit: 'px' };
  const size = (max = 150): Field => ({ k: 'size', label: 'Size', type: 'range', min: 0, max, unit: 'px' });
  const color: Field = { k: 'color', label: 'Colour', type: 'color' };

  const FIELDS: Record<FxKey, Field[]> = {
    dropShadow: [
      color,
      blend,
      op,
      angle,
      dist,
      { k: 'spread', label: 'Spread', type: 'range', min: 0, max: 100, unit: '%' },
      size(),
    ],
    outerGlow: [color, blend, op, { k: 'spread', label: 'Spread', type: 'range', min: 0, max: 100, unit: '%' }, size()],
    stroke: [
      color,
      op,
      { k: 'size', label: 'Size', type: 'range', min: 1, max: 100, unit: 'px' },
      {
        k: 'position',
        label: 'Position',
        type: 'select',
        options: [
          ['outside', 'Outside'],
          ['inside', 'Inside'],
          ['center', 'Centre'],
        ],
      },
    ],
    bevel: [
      {
        k: 'style',
        label: 'Style',
        type: 'select',
        options: [
          ['inner', 'Inner bevel'],
          ['outer', 'Outer bevel'],
          ['emboss', 'Emboss'],
        ],
      },
      { k: 'depth', label: 'Depth', type: 'range', min: 1, max: 300, unit: '%' },
      {
        k: 'direction',
        label: 'Direction',
        type: 'select',
        options: [
          ['up', 'Up'],
          ['down', 'Down'],
        ],
      },
      { k: 'size', label: 'Size', type: 'range', min: 1, max: 100, unit: 'px' },
      { k: 'soften', label: 'Soften', type: 'range', min: 0, max: 16, unit: 'px' },
      angle,
      { k: 'altitude', label: 'Altitude', type: 'range', min: 0, max: 90, unit: '°' },
      { k: 'highlight', label: 'Highlight', type: 'color' },
      { k: 'highlightOpacity', label: 'Highlight opacity', type: 'range', min: 0, max: 100, unit: '%' },
      { k: 'shadow', label: 'Shadow', type: 'color' },
      { k: 'shadowOpacity', label: 'Shadow opacity', type: 'range', min: 0, max: 100, unit: '%' },
    ],
    innerShadow: [
      color,
      blend,
      op,
      angle,
      dist,
      { k: 'spread', label: 'Choke', type: 'range', min: 0, max: 100, unit: '%' },
      size(),
    ],
    innerGlow: [
      color,
      blend,
      op,
      {
        k: 'source',
        label: 'Source',
        type: 'select',
        options: [
          ['edge', 'Edge'],
          ['center', 'Centre'],
        ],
      },
      { k: 'choke', label: 'Choke', type: 'range', min: 0, max: 100, unit: '%' },
      size(),
    ],
    satin: [color, blend, op, angle, dist, size(), { k: 'invert', label: 'Invert', type: 'check' }],
    colorOverlay: [color, blend, op],
    gradientOverlay: [
      { k: 'color', label: 'From', type: 'color' },
      { k: 'color2', label: 'To', type: 'color' },
      blend,
      op,
      { k: 'kind', label: 'Shape', type: 'select', options: GRAD_KINDS },
      angle,
      { k: 'scale', label: 'Scale', type: 'range', min: 10, max: 150, unit: '%' },
      { k: 'align', label: 'Align with layer', type: 'check' },
    ],
    patternOverlay: [
      { k: 'color', label: 'Ink', type: 'color' },
      { k: 'color2', label: 'Paper', type: 'color' },
      blend,
      op,
      { k: 'scale', label: 'Scale', type: 'range', min: 0.005, max: 0.3, step: 0.005 },
    ],
  };

  /** Picture patterns get their own size slider; ink, paper and the drawn-pattern scale don't apply. */
  const PICTURE_FIELDS: Field[] = [
    blend,
    op,
    { k: 'tileScale', label: 'Scale', type: 'range', min: 1, max: 400, unit: '%' },
    { k: 'tileAngle', label: 'Angle', type: 'range', min: -180, max: 180, unit: '°' },
  ];
  function fieldsOf(key: FxKey, f: Record<string, unknown>): Field[] {
    if (key === 'patternOverlay' && f.imageId) return PICTURE_FIELDS;
    // many-colour gradients (from Photoshop) show as a strip instead of From / To
    if (key === 'gradientOverlay' && (f.stops as GradStop[] | undefined)?.length)
      return FIELDS.gradientOverlay.filter((x) => x.k !== 'color' && x.k !== 'color2');
    if (key === 'stroke' && f.gradient) return FIELDS.stroke.filter((x) => x.k !== 'color');
    return FIELDS[key];
  }
  const EXTRA_NAMES: Record<string, string> = {
    stroke: 'stroke',
    dropShadow: 'drop shadow',
    innerShadow: 'inner shadow',
    colorOverlay: 'colour overlay',
    gradientOverlay: 'gradient overlay',
  };
  function extrasOf(key: FxKey): number {
    return ((style.more as Record<string, unknown[]> | undefined)?.[key] ?? []).length;
  }
  function dropExtras(key: FxKey) {
    const next = cloneStyle(style)!;
    if (next.more) {
      delete (next.more as Record<string, unknown>)[key];
      if (!Object.keys(next.more).length) delete next.more;
    }
    studio.setLayerStyle(layer!.id, next, `Remove extra ${EXTRA_NAMES[key]}s`);
  }
  function strokeFill(kind: string) {
    const f = fx('stroke');
    if (kind === 'gradient') {
      const g: GradSpec = {
        stops: [
          { pos: 0, color: (f.color as string) ?? '#000000', alpha: 1 },
          { pos: 1, color: '#ffffff', alpha: 1 },
        ],
        kind: 'linear',
        angle: 90,
        align: true,
      };
      setFx('stroke', { gradient: g, on: true });
    } else setFx('stroke', { gradient: undefined, on: true });
  }
  function setStrokeGrad(patch: Partial<GradSpec>) {
    const g = fx('stroke').gradient as GradSpec | undefined;
    if (g) setFx('stroke', { gradient: { ...g, ...patch }, on: true });
  }
  function setEnd(which: 0 | 1, color: string) {
    const g = fx('stroke').gradient as GradSpec | undefined;
    if (!g) return;
    const stops = [...g.stops].sort((a, b) => a.pos - b.pos);
    const i = which === 0 ? 0 : stops.length - 1;
    stops[i] = { ...stops[i], color };
    setStrokeGrad({ stops });
  }
  let pictures = $derived.by(() => {
    void patternLib.version;
    return listPatterns();
  });
  const thumbs = new Map<string, string>();
  const thumbOf = (p: { id: string; canvas: HTMLCanvasElement }) =>
    thumbs.get(p.id) ?? (thumbs.set(p.id, p.canvas.toDataURL()), thumbs.get(p.id)!);
  let patternError = $state('');
  let patternInput: HTMLInputElement | undefined = $state();
  function pickPattern(v: string) {
    patternError = '';
    if (v === '__load') {
      patternInput?.click();
      return;
    }
    if (v.startsWith('img:')) {
      const p = getPattern(v.slice(4));
      if (p)
        setFx('patternOverlay', {
          imageId: p.id,
          imageName: p.name,
          tileScale: (fx('patternOverlay').tileScale as number) ?? 100,
          on: true,
        });
    } else setFx('patternOverlay', { pattern: v, imageId: undefined, imageName: undefined, on: true });
  }
  async function loadPattern(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const p = await importPatternFile(file);
      setFx('patternOverlay', { imageId: p.id, imageName: p.name, tileScale: 100, phaseX: 0, phaseY: 0, on: true });
    } catch (err) {
      patternError = err instanceof Error ? err.message : String(err);
    }
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  function commit(next: LayerStyle, label = 'Layer style') {
    if (!layer) return;
    studio.setLayerStyle(layer.id, next);
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => studio.pushSnapshot(label), 450);
  }
  function fx(key: FxKey): Record<string, unknown> {
    // defaults fill settings older styles don't have (scale, tile size…)
    const cur = style[key] as unknown as Record<string, unknown> | undefined;
    return cur ? { ...FX_DEFAULTS[key], ...cur } : { ...FX_DEFAULTS[key], on: false };
  }
  function setFx(key: FxKey, patch: Record<string, unknown>) {
    commit({ ...cloneStyle(style), [key]: { ...fx(key), ...patch } } as LayerStyle, FX_LABEL[key]);
  }
  function toggle(key: FxKey) {
    const cur = style[key];
    setFx(key, { on: !cur?.on });
    openKey = key;
  }
  function applyPreset(p: LayerStyle, name: string) {
    if (!layer) return;
    studio.setLayerStyle(layer.id, cloneStyle(p), `Style: ${name}`);
  }
</script>

{#if layer}
  <div
    style="left: {pos.x}px; top: {pos.y}px"
    class="fixed z-[60] flex max-h-[80vh] w-[300px] flex-col rounded-none border border-[#3a3a3e] bg-[#1b1b1e] text-[11px] text-[#cfcfd4] shadow-2xl"
    role="dialog"
    aria-label="Layer style"
  >
    <div
      class="flex cursor-move select-none items-center gap-2 border-b border-[#2a2a2e] px-3 py-2"
      role="presentation"
      onpointerdown={grab}
      onpointermove={drag}
      onpointerup={() => (dragFrom = null)}
    >
      <span class="font-semibold text-white">Layer style</span>
      <span class="truncate text-[#8a8a90]">{layer.name}</span>
      <button
        type="button"
        onclick={onclose}
        aria-label="Close"
        class="ml-auto rounded-none px-1.5 text-[#aaa] hover:bg-[#333] hover:text-white cursor-pointer"
      >
        ✕
      </button>
    </div>
    <div class="flex min-h-0 flex-1">
      <ul class="w-[118px] shrink-0 overflow-y-auto border-r border-[#2a2a2e] py-1">
        <li>
          <button
            type="button"
            onclick={() => (openKey = 'blending')}
            class="w-full px-2 py-1 text-left cursor-pointer {openKey === 'blending'
              ? 'bg-[#2680eb]/25 text-white'
              : 'hover:bg-[#26262a]'}"
          >
            Blending
          </button>
        </li>
        {#each FX_ORDER as key (key)}
          <li class="flex items-center {openKey === key ? 'bg-[#2680eb]/25 text-white' : 'hover:bg-[#26262a]'}">
            <input
              type="checkbox"
              class="ml-2 cursor-pointer"
              checked={!!style[key]?.on}
              onchange={() => toggle(key)}
              aria-label="Turn {FX_LABEL[key]} on or off"
            />
            <button type="button" onclick={() => (openKey = key)} class="flex-1 px-1.5 py-1 text-left cursor-pointer">
              {FX_LABEL[key]}
            </button>
          </li>
        {/each}
      </ul>
      <div class="min-w-0 flex-1 space-y-2 overflow-y-auto p-2.5">
        {#if openKey === 'blending'}
          <label class="block">
            Fill opacity <span class="float-right font-mono text-white">{style.fillOpacity ?? 100}%</span>
            <input
              type="range"
              min="0"
              max="100"
              value={style.fillOpacity ?? 100}
              oninput={(e) =>
                commit(
                  { ...cloneStyle(style), fillOpacity: +(e.currentTarget as HTMLInputElement).value },
                  'Fill opacity',
                )}
              class="studio-range w-full"
            />
          </label>
          <p class="text-[10px] leading-snug text-[#7a7a80]">
            Fades the layer's own pixels but not its effects: at 0% only the stroke, shadow or glow is left. Layer
            opacity (in the Layers panel) fades everything.
          </p>
          <label class="flex items-start gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              class="mt-0.5"
              checked={!!style.interiorAsGroup}
              onchange={(e) =>
                commit(
                  { ...cloneStyle(style), interiorAsGroup: (e.currentTarget as HTMLInputElement).checked || undefined },
                  'Blend interior effects',
                )}
            />
            <span>
              Fade overlays with the fill <span class="block text-[10px] text-[#7a7a80]">
                Colour, gradient and pattern overlays, satin and inner glow fade too (Photoshop's “Blend Interior
                Effects as Group”)
              </span>
            </span>
          </label>
        {:else}
          {@const f = fx(openKey)}
          {#if !f.on}
            <button
              type="button"
              onclick={() => toggle(openKey as FxKey)}
              class="w-full rounded-none border border-[#2680eb]/60 bg-[#2680eb]/15 py-1 text-white cursor-pointer"
            >
              Turn on {FX_LABEL[openKey].toLowerCase()}
            </button>
          {/if}
          {#if openKey === 'patternOverlay'}
            {@const imgId = f.imageId as string | undefined}
            {@const tile = imgId ? pictures.find((p) => p.id === imgId) : undefined}
            <label class="flex items-center justify-between gap-2">
              Pattern
              <select
                value={imgId ? `img:${imgId}` : (f.pattern as string)}
                onchange={(e) => pickPattern((e.currentTarget as HTMLSelectElement).value)}
                class="max-w-[120px] rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[10.5px] text-[#e2e2e2]"
              >
                <optgroup label="Drawn">
                  {#each PATTERNS as [v, label] (v)}<option value={v}>{label}</option>{/each}
                </optgroup>
                {#if pictures.some((p) => isKept(p.id))}
                  <optgroup label="My patterns">
                    {#each pictures.filter((p) => isKept(p.id)) as p (p.id)}<option value="img:{p.id}">
                        {p.name}
                      </option>{/each}
                  </optgroup>
                {/if}
                {#if pictures.some((p) => !isKept(p.id)) || (imgId && !tile)}
                  <optgroup label="From files this session">
                    {#each pictures.filter((p) => !isKept(p.id)) as p (p.id)}<option value="img:{p.id}">
                        {p.name}
                      </option>{/each}
                    {#if imgId && !tile}<option value="img:{imgId}">
                        {(f.imageName as string) ?? 'Pattern'} (missing)
                      </option>{/if}
                  </optgroup>
                {/if}
                <option value="__load">Load picture…</option>
              </select>
            </label>
            <input bind:this={patternInput} type="file" accept="image/*" class="hidden" onchange={loadPattern} />
            {#if tile}
              <div class="flex items-center gap-2 text-[10px] text-[#8a8a90]">
                <img
                  src={thumbOf(tile)}
                  alt=""
                  class="h-8 w-8 rounded-none border border-[#333] object-cover"
                  style="image-rendering: pixelated"
                />
                {tile.w} × {tile.h} px tile
                {#if isKept(tile.id)}
                  <button
                    type="button"
                    onclick={() => forgetPattern(tile.id)}
                    title="Take it out of My patterns (layers using it keep it)"
                    class="ml-auto underline hover:text-white cursor-pointer"
                  >
                    Remove from My patterns
                  </button>
                {:else}
                  <button
                    type="button"
                    onclick={() => keepPattern(tile.id)}
                    title="Keep this pattern for next time"
                    class="ml-auto underline hover:text-white cursor-pointer"
                  >
                    Keep in My patterns
                  </button>
                {/if}
              </div>
            {:else if imgId}
              <p class="text-[10px] leading-snug text-amber-400">
                This pattern's picture isn't loaded, so nothing shows. Pick another or load the picture again.
              </p>
            {/if}
            {#if patternError}<p class="text-[10px] text-red-400">{patternError}</p>{/if}
          {/if}
          {#if openKey === 'gradientOverlay' && (f.stops as GradStop[] | undefined)?.length}
            <div
              class="h-4 rounded-none border border-[#333]"
              style="background: {gradCss(
                f.stops as GradStop[],
              )}, repeating-conic-gradient(#555 0 25%, #333 0 50%) 0 0 / 8px 8px"
            ></div>
            <button
              type="button"
              onclick={() => setFx('gradientOverlay', { stops: undefined, on: true })}
              class="text-[10px] text-[#8a8a90] underline hover:text-white cursor-pointer"
            >
              Use two colours (From / To)
            </button>
          {/if}
          {#if openKey === 'stroke'}
            {@const g = f.gradient as GradSpec | undefined}
            <label class="flex items-center justify-between gap-2">
              Fill
              <select
                value={g ? 'gradient' : 'color'}
                onchange={(e) => strokeFill((e.currentTarget as HTMLSelectElement).value)}
                class="rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[10.5px] text-[#e2e2e2]"
              >
                <option value="color">Colour</option><option value="gradient">Gradient</option>
              </select>
            </label>
            {#if g}
              {@const sorted = [...g.stops].sort((a, b) => a.pos - b.pos)}
              <div
                class="h-4 rounded-none border border-[#333]"
                style="background: {gradCss(g.stops)}, repeating-conic-gradient(#555 0 25%, #333 0 50%) 0 0 / 8px 8px"
              ></div>
              <div class="flex items-center justify-between">
                Ends
                <span class="flex gap-1">
                  <input
                    type="color"
                    value={sorted[0].color}
                    oninput={(e) => setEnd(0, (e.currentTarget as HTMLInputElement).value)}
                    aria-label="Gradient start colour"
                    class="h-5 w-9 cursor-pointer rounded-none border border-[#444] bg-transparent"
                  />
                  <input
                    type="color"
                    value={sorted.at(-1)!.color}
                    oninput={(e) => setEnd(1, (e.currentTarget as HTMLInputElement).value)}
                    aria-label="Gradient end colour"
                    class="h-5 w-9 cursor-pointer rounded-none border border-[#444] bg-transparent"
                  />
                </span>
              </div>
              <label class="flex items-center justify-between gap-2">
                Shape
                <select
                  value={g.kind}
                  onchange={(e) =>
                    setStrokeGrad({ kind: (e.currentTarget as HTMLSelectElement).value as GradSpec['kind'] })}
                  class="rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[10.5px] text-[#e2e2e2]"
                >
                  {#each GRAD_KINDS as [v, label] (v)}<option value={v}>{label}</option>{/each}
                </select>
              </label>
              <label class="block">
                Angle <span class="float-right font-mono text-white">{g.angle}°</span>
                <input
                  type="range"
                  min="-180"
                  max="180"
                  value={g.angle}
                  oninput={(e) => setStrokeGrad({ angle: +(e.currentTarget as HTMLInputElement).value })}
                  class="studio-range w-full"
                />
              </label>
            {/if}
          {/if}
          {#each fieldsOf(openKey, f) as fd (fd.k)}
            {#if fd.type === 'range'}
              <label class="block">
                {fd.label}
                <span class="float-right font-mono text-white">
                  {fd.step && fd.step < 1
                    ? (+(f[fd.k] as number) * 100).toFixed(1) + '%'
                    : `${f[fd.k]}${fd.unit ?? ''}`}
                </span>
                <input
                  type="range"
                  min={fd.min}
                  max={fd.max}
                  step={fd.step ?? 1}
                  value={f[fd.k] as number}
                  oninput={(e) =>
                    setFx(openKey as FxKey, { [fd.k]: +(e.currentTarget as HTMLInputElement).value, on: true })}
                  class="studio-range w-full"
                />
              </label>
            {:else if fd.type === 'color'}
              <label class="flex items-center justify-between">
                {fd.label}
                <input
                  type="color"
                  value={f[fd.k] as string}
                  oninput={(e) =>
                    setFx(openKey as FxKey, { [fd.k]: (e.currentTarget as HTMLInputElement).value, on: true })}
                  class="h-5 w-9 cursor-pointer rounded-none border border-[#444] bg-transparent"
                />
              </label>
            {:else if fd.type === 'select'}
              <label class="flex items-center justify-between gap-2">
                {fd.label}
                <select
                  value={f[fd.k] as string}
                  onchange={(e) =>
                    setFx(openKey as FxKey, { [fd.k]: (e.currentTarget as HTMLSelectElement).value, on: true })}
                  class="rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[10.5px] text-[#e2e2e2]"
                >
                  {#each fd.options as [v, label] (v)}<option value={v}>{label}</option>{/each}
                </select>
              </label>
            {:else}
              <label class="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!f[fd.k]}
                  onchange={(e) =>
                    setFx(openKey as FxKey, { [fd.k]: (e.currentTarget as HTMLInputElement).checked, on: true })}
                />{fd.label}
              </label>
            {/if}
          {/each}
          {#if extrasOf(openKey)}
            <p class="text-[10px] leading-snug text-[#8a8a90]">
              + {extrasOf(openKey)} more {EXTRA_NAMES[openKey]}{extrasOf(openKey) > 1 ? 's' : ''} from Photoshop, drawn under
              this one.
              <button
                type="button"
                onclick={() => dropExtras(openKey as FxKey)}
                class="underline hover:text-white cursor-pointer"
              >
                Remove {extrasOf(openKey) > 1 ? 'them' : 'it'}
              </button>
            </p>
          {/if}
          {#if f.on}
            <button
              type="button"
              onclick={() => {
                const next = cloneStyle(style)!;
                delete next[openKey as FxKey];
                studio.setLayerStyle(layer!.id, next, `Remove ${FX_LABEL[openKey as FxKey].toLowerCase()}`);
              }}
              class="text-[10px] text-[#8a8a90] underline hover:text-white cursor-pointer"
            >
              Remove this effect
            </button>
          {/if}
        {/if}
      </div>
    </div>
    <div class="space-y-1.5 border-t border-[#2a2a2e] p-2">
      <div class="flex flex-wrap gap-1">
        {#each STYLE_PRESETS as p (p.name)}
          <button
            type="button"
            onclick={() => applyPreset(p.style, p.name)}
            class="rounded-none border border-[#333] bg-[#222] px-1.5 py-0.5 text-[10px] hover:border-[#2680eb] hover:text-white cursor-pointer"
          >
            {p.name}
          </button>
        {/each}
      </div>
      <div class="flex gap-1 text-[10.5px]">
        <button
          type="button"
          disabled={!hasStyle(style)}
          onclick={() => studio.copyLayerStyle(layer!.id)}
          class="flex-1 rounded-none border border-[#333] py-1 hover:text-white disabled:opacity-40 cursor-pointer"
        >
          Copy style
        </button>
        <button
          type="button"
          disabled={!studio.copiedLayerStyle}
          onclick={() => studio.pasteLayerStyle()}
          title="Pastes onto every picked layer"
          class="flex-1 rounded-none border border-[#333] py-1 hover:text-white disabled:opacity-40 cursor-pointer"
        >
          Paste style
        </button>
        <button
          type="button"
          disabled={!hasStyle(style)}
          onclick={() => studio.setLayerStyle(layer!.id, undefined, 'Clear layer style')}
          class="flex-1 rounded-none border border-[#333] py-1 hover:text-white disabled:opacity-40 cursor-pointer"
        >
          Clear
        </button>
      </div>
    </div>
  </div>
{/if}
