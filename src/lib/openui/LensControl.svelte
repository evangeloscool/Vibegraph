<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    /** Section to open first. */
    focus: z.enum(['lens', 'upright', 'fringe']).optional(),
  });
</script>

<script lang="ts">
  /**
   * Lens Corrections: lens distortion & vignetting, chromatic aberration (auto-measured or by
   * hand) with defringe, and Upright / manual perspective. Everything lives in one hidden
   * `lensCorrection` effect that runs first, on the whole photo.
   */
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { onDestroy, untrack } from 'svelte';
  import ScrubValue from '../components/controls/ScrubValue.svelte';
  import AngleDial from '../components/controls/AngleDial.svelte';
  import { studio } from '../studio.svelte';
  import {
    LENS_DEFAULTS,
    lensFrom,
    measureCA,
    detectLines,
    solveUpright,
    applyLens,
    type UprightMode,
    type LensParams,
  } from '../lens/lensCorrection';
  import { describeLens, focal35, photoMetaFor } from '../lens/exif';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  let lens = $derived(lensFrom(studio.getFilter('lensCorrection')?.params ?? {}));
  let meta = $derived(photoMetaFor(studio.uploadedImageUrl));
  let lensName = $derived(describeLens(meta));
  let busy = $state<string | null>(null);
  // Which sections start open (from the panel's `focus`, read once)
  const focus = untrack(() => props.focus);
  let open = $state<Record<string, boolean>>({
    lens: true,
    fringe: focus === 'fringe',
    upright: focus === 'upright' || focus === undefined,
  });

  // The perspective model needs the focal length: take it from EXIF once per photo
  $effect(() => {
    const f = focal35(meta);
    const cur = studio.getFilter('lensCorrection');
    if (f && (!cur || cur.params.focal === undefined)) {
      // stored with the next real change (setLens drops an instance that is only "focal")
      pendingFocal = Math.max(10, Math.min(200, f));
    }
  });
  let pendingFocal: number | null = null;

  function set(patch: Partial<LensParams>, label?: string) {
    const p = { ...patch } as Record<string, number | string>;
    if (pendingFocal && studio.getFilter('lensCorrection')?.params.focal === undefined) p.focal = pendingFocal;
    studio.setLens(p, label);
  }

  type S = {
    key: keyof LensParams;
    label: string;
    min: number;
    max: number;
    step?: number;
    unit?: string;
    hint: string;
  };
  const LENS: S[] = [
    {
      key: 'distortion',
      label: 'Distortion',
      min: -100,
      max: 100,
      hint: '+ straightens barrel (bulging) lines, − straightens pincushion',
    },
    { key: 'vignette', label: 'Vignetting', min: -100, max: 100, hint: '+ brightens dark lens corners' },
    { key: 'vigMid', label: 'Midpoint', min: 0, max: 100, hint: 'Higher = only the far corners' },
  ];
  const FRINGE: S[] = [
    { key: 'caRed', label: 'Red / Cyan', min: -100, max: 100, hint: 'Lines up the red channel with green' },
    { key: 'caBlue', label: 'Blue / Yellow', min: -100, max: 100, hint: 'Lines up the blue channel with green' },
    {
      key: 'purple',
      label: 'Defringe purple',
      min: 0,
      max: 100,
      hint: 'Removes purple outlines on high-contrast edges',
    },
    { key: 'green', label: 'Defringe green', min: 0, max: 100, hint: 'Removes green outlines on high-contrast edges' },
  ];
  const GEO: S[] = [
    { key: 'vertical', label: 'Vertical', min: -100, max: 100, hint: 'Fixes leaning buildings (+ widens the top)' },
    { key: 'horizontal', label: 'Horizontal', min: -100, max: 100, hint: 'Squares up a wall shot from the side' },
    { key: 'rotate', label: 'Rotate', min: -10, max: 10, step: 0.1, unit: '°', hint: 'Levels the horizon' },
    { key: 'aspect', label: 'Aspect', min: -100, max: 100, hint: 'Undo the stretch perspective fixes can leave' },
    { key: 'scale', label: 'Scale', min: 50, max: 150, unit: '%', hint: 'Zoom in or out' },
    { key: 'offX', label: 'X offset', min: -100, max: 100, hint: 'Move left / right' },
    { key: 'offY', label: 'Y offset', min: -100, max: 100, hint: 'Move up / down' },
    {
      key: 'focal',
      label: 'Focal length',
      min: 10,
      max: 200,
      unit: 'mm',
      hint: '35 mm-equivalent; read from the photo when it has EXIF. Wider lenses need less correction per step.',
    },
  ];

  async function photoPixels(maxDim: number): Promise<{ d: Uint8ClampedArray; w: number; h: number } | null> {
    const url = studio.uploadedImageUrl;
    if (!url) return null;
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(8, Math.round(img.naturalWidth * k)),
      h = Math.max(8, Math.round(img.naturalHeight * k));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    return { d: ctx.getImageData(0, 0, w, h).data, w, h };
  }

  const tick = () => new Promise((r) => setTimeout(r, 20));

  async function autoCA() {
    busy = 'ca';
    await tick();
    try {
      const px = await photoPixels(2400);
      if (!px) return;
      const m = measureCA(px.d, px.w, px.h);
      if (m.edges < 200) {
        studio.showToast('Not enough sharp edges to measure colour fringing', 'info', 2200);
        return;
      }
      set({ caRed: m.caRed, caBlue: m.caBlue }, 'Lens · Auto chromatic aberration');
      studio.showToast(
        m.caRed || m.caBlue ? `Colour fringing fixed (red ${m.caRed}, blue ${m.caBlue})` : 'No colour fringing found',
        'success',
        1800,
      );
    } finally {
      busy = null;
    }
  }

  async function upright(mode: UprightMode | 'off') {
    if (mode === 'off') {
      set({ vertical: 0, horizontal: 0, rotate: 0 }, 'Lens · Upright off');
      return;
    }
    busy = mode;
    await tick();
    try {
      const px = await photoPixels(1200);
      if (!px) return;
      // find lines in the distortion-corrected photo
      const base = lensFrom({
        ...lens,
        ...(pendingFocal && studio.getFilter('lensCorrection')?.params.focal === undefined
          ? { focal: pendingFocal }
          : {}),
      });
      const src = lens.distortion
        ? applyLens(px.d, px.w, px.h, { ...LENS_DEFAULTS, distortion: lens.distortion, constrain: 'off' })
        : px.d;
      const segs = detectLines(src, px.w, px.h);
      const res = solveUpright(segs, base, mode, px.w, px.h);
      if (!res) {
        studio.showToast(
          mode === 'level' ? 'No straight lines found to level' : 'Not enough upright lines found (needs 2 or more)',
          'info',
          2400,
        );
        return;
      }
      const names = { auto: 'Auto', level: 'Level', vertical: 'Vertical', full: 'Full' } as const;
      set(res, `Lens · Upright ${names[mode]}`);
      studio.showToast(`Upright ${names[mode]}: ${segs.length} lines used`, 'success', 1600);
    } finally {
      busy = null;
    }
  }

  function resetAll() {
    studio.setLens({ ...LENS_DEFAULTS } as unknown as Record<string, number | string>, 'Reset lens corrections');
  }

  onDestroy(() => (studio.lensGrid = false));
</script>

{#snippet field(s: S, shortLabel?: string)}
  {@const v = lens[s.key] as number}
  <div
    class="flex items-center justify-between gap-1.5 rounded-none bg-[#1a1a1f] px-2 py-1 text-[11px] transition-colors hover:bg-[#202026] min-w-0"
    title={s.hint}
  >
    <button
      type="button"
      class="truncate text-[10.5px] text-[#8e8e9c] hover:text-white cursor-pointer"
      title="Double-click to reset"
      ondblclick={() => set({ [s.key]: LENS_DEFAULTS[s.key] } as Partial<LensParams>, `Lens · ${s.label}`)}
    >
      {shortLabel ?? s.label}
    </button>
    <ScrubValue
      value={v}
      min={s.min}
      max={s.max}
      step={s.step ?? 1}
      suffix={s.unit ?? ''}
      onchange={(val) => {
        set({ [s.key]: val } as Partial<LensParams>);
      }}
    />
  </div>
{/snippet}

{#snippet head(id: string, title: string, extra?: string)}
  <button
    type="button"
    class="group flex w-full items-center gap-1.5 py-1 text-left cursor-pointer"
    onclick={() => (open = { ...open, [id]: !open[id] })}
  >
    <span class="text-[11.5px] font-semibold text-[#e6e6ee] group-hover:text-white">{title}</span>
    <svg
      class="h-2.5 w-2.5 text-[#787886] group-hover:text-[#c8c8d4] transition-transform {open[id] ? '' : '-rotate-90'}"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
    >
      <path d="M4 6l4 4 4-4" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
    {#if extra}<span class="ml-auto text-[10px] text-[#7a7a7a]">{extra}</span>{/if}
  </button>
{/snippet}

<div class="space-y-3">
  <div class="flex items-center justify-between gap-2 text-[10.5px]">
    {#if lensName}
      <span class="min-w-0 truncate text-[#a8a8b4]" title={lensName}>{lensName}</span>
    {:else}
      <span class="text-[#6e6e7a]">Lens &amp; Geometry</span>
    {/if}
    <div class="flex items-center gap-2.5 shrink-0">
      <label
        class="flex items-center gap-1 text-[#9e9ea8] hover:text-white cursor-pointer transition-colors"
        title="Show a straightening grid over the photo"
      >
        <input
          type="checkbox"
          checked={studio.lensGrid}
          onchange={(e) => (studio.lensGrid = (e.currentTarget as HTMLInputElement).checked)}
        /> Grid
      </label>
      <button type="button" onclick={resetAll} class="text-[#9e9ea8] hover:text-white transition-colors cursor-pointer">
        Reset
      </button>
    </div>
  </div>

  <div class="space-y-2">
    {@render head('upright', 'Perspective')}
    {#if open.upright}
      <div class="grid grid-cols-5 gap-1">
        {#each [['off', 'Off', 'No perspective fix'], ['auto', 'Auto', 'Balanced: upright verticals, level horizon, gentle horizontal fix'], ['level', 'Level', 'Level the horizon only'], ['vertical', 'Vertical', 'Make vertical lines upright and level'], ['full', 'Full', 'Upright verticals and square horizontals']] as const as [id, label, hint]}
          <button
            type="button"
            title={hint}
            disabled={!!busy}
            onclick={() => void upright(id)}
            class="rounded-none bg-[#1a1a1f] py-1 text-[10.5px] text-[#a8a8b4] hover:bg-[#24242c] hover:text-white disabled:opacity-45 transition-colors cursor-pointer"
          >
            {busy === id ? '…' : label}
          </button>
        {/each}
      </div>
      <div class="grid grid-cols-2 gap-1.5">
        {@render field(GEO[0], 'V Tilt')}
        {@render field(GEO[1], 'H Tilt')}
        {@render field(GEO[5], 'X')}
        {@render field(GEO[6], 'Y')}
        <div class="flex items-center gap-1.5">
          <div class="flex-1 min-w-0">{@render field(GEO[2], 'Rotate')}</div>
          <AngleDial value={lens.rotate} min={-45} max={45} step={0.1} onchange={(val) => set({ rotate: val })} />
        </div>
        {@render field(GEO[3], 'Aspect')}
        {@render field(GEO[4], 'Scale')}
        {@render field(GEO[7], 'Focal')}
      </div>
      <label
        class="flex items-center gap-1.5 pt-0.5 text-[10.5px] text-[#9e9ea8] hover:text-white cursor-pointer transition-colors"
        title="Zoom just enough that no empty corners show"
      >
        <input
          type="checkbox"
          checked={lens.constrain === 'on'}
          onchange={(e) =>
            set({ constrain: (e.currentTarget as HTMLInputElement).checked ? 'on' : 'off' }, 'Lens · Constrain crop')}
        />
        Constrain crop
      </label>
    {/if}
  </div>

  <div class="space-y-1.5 border-t border-[#22222a] pt-2">
    {@render head('lens', 'Optics & Vignette')}
    {#if open.lens}
      <div class="grid grid-cols-3 gap-1.5">
        {#each LENS as s (s.key)}{@render field(s)}{/each}
      </div>
    {/if}
  </div>

  <div class="space-y-1.5 border-t border-[#22222a] pt-2">
    {@render head('fringe', 'Chromatic Aberration')}
    {#if open.fringe}
      <button
        type="button"
        disabled={!!busy}
        onclick={() => void autoCA()}
        class="w-full rounded-none bg-[#1a1a1f] py-1.5 text-[11px] text-[#d4d4de] hover:bg-[#24242c] hover:text-white disabled:opacity-45 transition-colors cursor-pointer"
        title="Measures the red and blue colour fringes along edges and lines them up"
      >
        {busy === 'ca' ? 'Measuring…' : 'Auto remove fringing'}
      </button>
      <div class="grid grid-cols-2 gap-1.5">
        {#each FRINGE as s (s.key)}{@render field(s)}{/each}
      </div>
    {/if}
  </div>
</div>
