<script lang="ts">
  /** Settings of the active adjustment layer (layers/adjustLayers.ts). */
  import { studio, type StudioLayer, type CurvePoint } from '../../studio.svelte';
  import { addLut, builtInLuts, getLut, listLuts, parseLutFile } from '../../color/lut';
  import {
    SEL_RANGES,
    defaultHueRanges,
    psCurveLut,
    adjustLabel,
    defaultAdjust,
    type AdjustSpec,
    type ChannelMix,
    type Mix4,
    type Cmyk4,
    type LevelsChannel,
    type SelRange,
    type Tone3,
  } from '../../layers/adjustLayers';

  let { layer }: { layer: StudioLayer } = $props();
  let a = $derived(layer.adjust!);
  const set = (patch: Partial<AdjustSpec>) => studio.setAdjust(layer.id, patch);
  const num = (e: Event) => Number((e.currentTarget as HTMLInputElement).value);

  function reset() {
    studio.updateLayer(layer.id, { adjust: defaultAdjust(a.kind) });
    studio.pushSnapshot(`Reset ${adjustLabel(a.kind)}`);
  }

  // ---- levels ----
  let lvCh = $state(0);
  function setLevel(k: keyof LevelsChannel, v: number) {
    const L = a.levels!.map((c) => ({ ...c })) as NonNullable<AdjustSpec['levels']>;
    L[lvCh] = { ...L[lvCh], [k]: v };
    set({ levels: L });
  }

  // ---- curves ----
  type Ch = 'rgb' | 'r' | 'g' | 'b';
  let cvCh = $state<Ch>('rgb');
  let svg = $state<SVGSVGElement>();
  let drag = $state<number | null>(null);
  let pts = $derived(a.curves?.[cvCh] ?? []);
  let path = $derived.by(() => {
    const lut = psCurveLut(pts);
    let d = '';
    for (let i = 0; i < 256; i += 3) d += `${i ? 'L' : 'M'}${(i / 255) * 100},${100 - (lut[i] / 255) * 100}`;
    return d + `L100,${100 - (lut[255] / 255) * 100}`;
  });
  const CH_COL: Record<Ch, string> = { rgb: '#ddd', r: '#ff6b6b', g: '#5bd47a', b: '#5aa8ff' };
  function at(e: PointerEvent): CurvePoint {
    const r = svg!.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height)),
    };
  }
  function setPts(p: CurvePoint[]) {
    set({ curves: { ...a.curves!, [cvCh]: p } });
  }
  function down(e: PointerEvent) {
    const p = at(e);
    let i = pts.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.06);
    if (i < 0) {
      const next = [...pts, p].sort((u, v) => u.x - v.x);
      i = next.indexOf(p);
      setPts(next);
    }
    drag = i;
    svg!.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (drag === null) return;
    const p = at(e);
    const next = pts.map((q) => ({ ...q }));
    const lo = drag > 0 ? next[drag - 1].x + 0.01 : 0;
    const hi = drag < next.length - 1 ? next[drag + 1].x - 0.01 : 1;
    next[drag] = {
      x:
        drag === 0 ? Math.min(p.x, hi) : drag === next.length - 1 ? Math.max(p.x, lo) : Math.min(hi, Math.max(lo, p.x)),
      y: p.y,
    };
    setPts(next);
  }
  function dbl(e: MouseEvent) {
    const r = svg!.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width,
      y = 1 - (e.clientY - r.top) / r.height;
    const i = pts.findIndex((q) => Math.hypot(q.x - x, q.y - y) < 0.06);
    if (i > 0 && i < pts.length - 1) setPts(pts.filter((_, k) => k !== i));
  }

  // ---- hue / saturation ranges ----
  const HUE_NAMES = ['Master', 'Reds', 'Yellows', 'Greens', 'Cyans', 'Blues', 'Magentas'];
  const HUE_SWATCH = ['', '#e5484d', '#f5d90a', '#46a758', '#05a2c2', '#3e63dd', '#d6409f'];
  let hueRange = $state(0); // 0 = master, 1..6 = a colour range
  let hr = $derived(hueRange > 0 ? (a.hueRanges ?? defaultHueRanges())[hueRange - 1] : null);
  function setHue(k: 'hue' | 'saturation' | 'lightness', v: number) {
    if (!hueRange) return set({ [k]: v });
    const list = (a.hueRanges ?? defaultHueRanges()).map((q) => ({ ...q }));
    list[hueRange - 1][k] = v;
    set({ hueRanges: list });
  }
  const rangeUsed = (i: number) => {
    const q = a.hueRanges?.[i - 1];
    return !!q && (q.hue !== 0 || q.saturation !== 0 || q.lightness !== 0);
  };

  // ---- colour balance ----
  let tone = $state<'shadows' | 'midtones' | 'highlights'>('midtones');
  function setBal(i: number, v: number) {
    const b = {
      shadows: [...a.balance!.shadows] as Tone3,
      midtones: [...a.balance!.midtones] as Tone3,
      highlights: [...a.balance!.highlights] as Tone3,
    };
    b[tone][i] = v;
    set({ balance: b });
  }

  // ---- selective color ----
  let selRange = $state<SelRange>('reds');
  const SEL_NAMES: Record<SelRange, string> = {
    reds: 'Reds',
    yellows: 'Yellows',
    greens: 'Greens',
    cyans: 'Cyans',
    blues: 'Blues',
    magentas: 'Magentas',
    whites: 'Whites',
    neutrals: 'Neutrals',
    blacks: 'Blacks',
  };
  const SEL_SWATCH: Record<SelRange, string> = {
    reds: '#e5484d',
    yellows: '#f5d90a',
    greens: '#46a758',
    cyans: '#05a2c2',
    blues: '#3e63dd',
    magentas: '#d6409f',
    whites: '#ffffff',
    neutrals: '#8b8b8b',
    blacks: '#000000',
  };
  function setSel(i: number, v: number) {
    const cur = a.selective ?? defaultAdjust('selective').selective!;
    const next = Object.fromEntries(SEL_RANGES.map((r) => [r, [...cur[r]] as Cmyk4])) as Record<SelRange, Cmyk4>;
    next[selRange][i] = v;
    set({ selective: next });
  }
  const selUsed = (r: SelRange) => (a.selective?.[r] ?? [0, 0, 0, 0]).some((v) => v !== 0);

  // ---- channel mixer ----
  let mixOut = $state<'red' | 'green' | 'blue'>('red');
  let mixKey = $derived<keyof ChannelMix>(a.monochrome ? 'gray' : mixOut);
  let mixRow = $derived<Mix4>(a.mixer?.[mixKey] ?? [0, 0, 0, 0]);
  let mixTotal = $derived(mixRow[0] + mixRow[1] + mixRow[2]);
  function setMix(i: number, v: number) {
    const m = a.mixer ?? defaultAdjust('channelMixer').mixer!;
    const row = [...m[mixKey]] as Mix4;
    row[i] = v;
    set({
      mixer: {
        red: [...m.red] as Mix4,
        green: [...m.green] as Mix4,
        blue: [...m.blue] as Mix4,
        gray: [...m.gray] as Mix4,
        [mixKey]: row,
      },
    });
  }
  const MONO_PRESETS: [string, Mix4][] = [
    ['Neutral', [40, 40, 20, 0]],
    ['Red filter', [100, 0, 0, 0]],
    ['Green filter', [0, 100, 0, 0]],
    ['Blue filter', [0, 0, 100, 0]],
    ['Infrared', [-70, 200, -30, 0]],
  ];
  function monoPreset(v: Mix4) {
    const m = a.mixer ?? defaultAdjust('channelMixer').mixer!;
    set({ monochrome: true, mixer: { ...m, gray: [...v] as Mix4 } });
  }

  // ---- color lookup ----
  let lutInput = $state<HTMLInputElement>();
  let lutTick = $state(0); // the library isn't reactive: bump after loading one
  let lutLib = $derived.by(() => {
    void lutTick;
    return { builtIn: builtInLuts(), mine: listLuts() };
  });
  let lutMissing = $derived.by(() => {
    void lutTick;
    return a.kind === 'lookup' && !!a.lutId && !getLut(a.lutId);
  });
  function pickLut(id: string) {
    const l = getLut(id);
    set({ lutId: id || null, lutName: l?.name ?? '' });
  }
  async function loadLutFile(files: FileList | null) {
    const f = files?.[0];
    if (!f) return;
    try {
      const l = parseLutFile(await f.text(), f.name);
      if (!addLut(l)) studio.showToast(`${l.name}: storage full, kept until you close Vibegraph`, 'info', 2600);
      lutTick++;
      set({ lutId: l.id, lutName: l.name });
    } catch (err) {
      studio.showToast(err instanceof Error ? err.message : 'Could not read that LUT', 'error', 3000);
    }
  }

  // ---- gradient map ----
  function setStop(i: number, patch: Partial<{ pos: number; color: string }>) {
    set({ stops: a.stops!.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  }
  let gradCss = $derived(
    a.stops
      ? `linear-gradient(90deg, ${[...a.stops]
          .sort((p, q) => p.pos - q.pos)
          .map((s) => `${s.color} ${s.pos * 100}%`)
          .join(', ')})`
      : '',
  );
</script>

{#snippet slider(
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
  on: (v: number) => void,
  fmt?: (v: number) => string,
)}
  <label class="grid grid-cols-[72px_1fr_34px] items-center gap-1.5">
    <span class="truncate">{label}</span>
    <input
      type="range"
      {min}
      {max}
      {step}
      {value}
      oninput={(e) => on(num(e))}
      ondblclick={() => on(min < 0 ? 0 : value)}
      class="w-full accent-[#2680eb]"
    />
    <span class="text-right tabular-nums text-[#ddd]">{fmt ? fmt(value) : value}</span>
  </label>
{/snippet}

<div
  class="space-y-1.5 rounded-none border border-[#353535] bg-[#1a1a1a] p-2 text-[10px] text-[#a5a5a5]"
  aria-label="{adjustLabel(a.kind)} settings"
>
  <div class="flex items-center justify-between">
    <span class="font-medium text-[#ddd]">{adjustLabel(a.kind)}</span>
    <button type="button" onclick={reset} class="rounded-none px-1 hover:bg-[#333] hover:text-white cursor-pointer">
      Reset
    </button>
  </div>

  {#if a.kind === 'brightness'}
    {@render slider('Brightness', a.brightness ?? 0, -150, 150, 1, (v) => set({ brightness: v }))}
    {@render slider('Contrast', a.contrast ?? 0, -50, 100, 1, (v) => set({ contrast: v }))}
    <label class="flex items-center gap-1.5 cursor-pointer">
      <input
        type="checkbox"
        checked={!!a.legacy}
        onchange={(e) => set({ legacy: (e.currentTarget as HTMLInputElement).checked || undefined })}
      />Use legacy <span class="text-[10px] text-[#7a7a80]">(older, harsher maths)</span>
    </label>
  {:else if a.kind === 'levels' && a.levels}
    {@const c = a.levels[lvCh]}
    <div class="grid grid-cols-4 gap-0.5 rounded-none border border-[#2f2f2f] p-0.5" role="group" aria-label="Channel">
      {#each ['RGB', 'Red', 'Green', 'Blue'] as n, i (n)}
        <button
          type="button"
          aria-pressed={lvCh === i}
          onclick={() => (lvCh = i)}
          class="rounded-none py-0.5 cursor-pointer {lvCh === i ? 'bg-[#2680eb] text-white' : 'hover:text-white'}"
        >
          {n}
        </button>
      {/each}
    </div>
    {@render slider('Input black', c.inBlack, 0, 253, 1, (v) => setLevel('inBlack', Math.min(v, c.inWhite - 2)))}
    {@render slider(
      'Midtones',
      c.gamma,
      0.1,
      5,
      0.01,
      (v) => setLevel('gamma', v),
      (v) => v.toFixed(2),
    )}
    {@render slider('Input white', c.inWhite, 2, 255, 1, (v) => setLevel('inWhite', Math.max(v, c.inBlack + 2)))}
    {@render slider('Output black', c.outBlack, 0, 255, 1, (v) => setLevel('outBlack', v))}
    {@render slider('Output white', c.outWhite, 0, 255, 1, (v) => setLevel('outWhite', v))}
  {:else if a.kind === 'curves' && a.curves}
    <div class="grid grid-cols-4 gap-0.5 rounded-none border border-[#2f2f2f] p-0.5" role="group" aria-label="Channel">
      {#each [['rgb', 'RGB'], ['r', 'Red'], ['g', 'Green'], ['b', 'Blue']] as const as [k, n] (k)}
        <button
          type="button"
          aria-pressed={cvCh === k}
          onclick={() => (cvCh = k)}
          class="rounded-none py-0.5 cursor-pointer {cvCh === k ? 'bg-[#2680eb] text-white' : 'hover:text-white'}"
        >
          {n}
        </button>
      {/each}
    </div>
    <svg
      bind:this={svg}
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      role="application"
      aria-label="Curve: drag points, click to add, double-click to remove"
      class="mx-auto block aspect-square w-full max-w-[200px] touch-none cursor-crosshair rounded-none border border-[#333] bg-[#121214]"
      onpointerdown={down}
      onpointermove={move}
      onpointerup={() => {
        drag = null;
      }}
      ondblclick={dbl}
    >
      {#each [25, 50, 75] as g (g)}
        <line x1={g} y1="0" x2={g} y2="100" stroke="#2a2a2e" stroke-width="0.5" />
        <line x1="0" y1={g} x2="100" y2={g} stroke="#2a2a2e" stroke-width="0.5" />
      {/each}
      <line x1="0" y1="100" x2="100" y2="0" stroke="#333" stroke-width="0.5" />
      <path d={path} fill="none" stroke={CH_COL[cvCh]} stroke-width="1.2" vector-effect="non-scaling-stroke" />
      {#each pts as p, i (i)}
        <circle
          cx={p.x * 100}
          cy={100 - p.y * 100}
          r="2.2"
          fill={drag === i ? CH_COL[cvCh] : '#121214'}
          stroke={CH_COL[cvCh]}
          stroke-width="0.8"
        />
      {/each}
    </svg>
    <p class="text-[9px] text-[#777]">Click to add a point, drag to move, double-click to remove.</p>
  {:else if a.kind === 'exposure'}
    {@render slider(
      'Exposure',
      a.exposure ?? 0,
      -5,
      5,
      0.01,
      (v) => set({ exposure: v }),
      (v) => v.toFixed(2),
    )}
    {@render slider(
      'Offset',
      a.offset ?? 0,
      -0.5,
      0.5,
      0.001,
      (v) => set({ offset: v }),
      (v) => v.toFixed(3),
    )}
    {@render slider(
      'Gamma',
      a.gammaCorrection ?? 1,
      0.1,
      5,
      0.01,
      (v) => set({ gammaCorrection: v }),
      (v) => v.toFixed(2),
    )}
  {:else if a.kind === 'vibrance'}
    {@render slider('Vibrance', a.vibrance ?? 0, -100, 100, 1, (v) => set({ vibrance: v }))}
    {@render slider('Saturation', a.saturation ?? 0, -100, 100, 1, (v) => set({ saturation: v }))}
  {:else if a.kind === 'hueSat'}
    <label class="flex items-center gap-1.5">
      <input
        type="checkbox"
        checked={!!a.colorize}
        onchange={(e) =>
          set({
            colorize: (e.currentTarget as HTMLInputElement).checked,
            ...((e.currentTarget as HTMLInputElement).checked
              ? { hue: 30, saturation: 25 }
              : { hue: 0, saturation: 0 }),
          })}
      /> Colorize
    </label>
    {#if a.colorize}
      {@render slider('Hue', a.hue ?? 0, 0, 360, 1, (v) => set({ hue: v }))}
      {@render slider('Saturation', a.saturation ?? 25, 0, 100, 1, (v) => set({ saturation: v }))}
      {@render slider('Lightness', a.lightness ?? 0, -100, 100, 1, (v) => set({ lightness: v }))}
    {:else}
      <div class="flex gap-0.5" role="group" aria-label="Colour range">
        {#each HUE_NAMES as n, i (n)}
          <button
            type="button"
            title={n}
            aria-label={n}
            aria-pressed={hueRange === i}
            onclick={() => (hueRange = i)}
            class="relative h-4 rounded-none border cursor-pointer {i
              ? 'flex-1'
              : 'px-1 text-[9px] leading-none'} {hueRange === i
              ? 'border-[#2680eb] ring-1 ring-[#2680eb] text-white'
              : 'border-[#444]'}"
            style={i ? `background:${HUE_SWATCH[i]}` : ''}
          >
            {#if !i}All{/if}
            {#if i && rangeUsed(i)}<span class="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-[#2680eb]"
              ></span>{/if}
          </button>
        {/each}
      </div>
      {@render slider('Hue', hr ? hr.hue : (a.hue ?? 0), -180, 180, 1, (v) => setHue('hue', v))}
      {@render slider('Saturation', hr ? hr.saturation : (a.saturation ?? 0), -100, 100, 1, (v) =>
        setHue('saturation', v),
      )}
      {@render slider('Lightness', hr ? hr.lightness : (a.lightness ?? 0), -100, 100, 1, (v) => setHue('lightness', v))}
    {/if}
  {:else if a.kind === 'colorBalance' && a.balance}
    <div class="grid grid-cols-3 gap-0.5 rounded-none border border-[#2f2f2f] p-0.5" role="group" aria-label="Tones">
      {#each [['shadows', 'Shadows'], ['midtones', 'Midtones'], ['highlights', 'Highlights']] as const as [k, n] (k)}
        <button
          type="button"
          aria-pressed={tone === k}
          onclick={() => (tone = k)}
          class="rounded-none py-0.5 cursor-pointer {tone === k ? 'bg-[#2680eb] text-white' : 'hover:text-white'}"
        >
          {n}
        </button>
      {/each}
    </div>
    {@render slider('Cyan · Red', a.balance[tone][0], -100, 100, 1, (v) => setBal(0, v))}
    {@render slider('Magenta · Green', a.balance[tone][1], -100, 100, 1, (v) => setBal(1, v))}
    {@render slider('Yellow · Blue', a.balance[tone][2], -100, 100, 1, (v) => setBal(2, v))}
    <label class="flex items-center gap-1.5">
      <input
        type="checkbox"
        checked={a.preserveLuminosity !== false}
        onchange={(e) => set({ preserveLuminosity: (e.currentTarget as HTMLInputElement).checked })}
      /> Preserve luminosity
    </label>
  {:else if a.kind === 'blackWhite' && a.bw}
    {#each [['reds', 'Reds'], ['yellows', 'Yellows'], ['greens', 'Greens'], ['cyans', 'Cyans'], ['blues', 'Blues'], ['magentas', 'Magentas']] as const as [k, n] (k)}
      {@render slider(
        n,
        a.bw[k],
        -200,
        300,
        1,
        (v) => set({ bw: { ...a.bw!, [k]: v } }),
        (v) => `${v}%`,
      )}
    {/each}
    <div class="flex items-center gap-2">
      <label class="flex items-center gap-1.5">
        <input
          type="checkbox"
          checked={!!a.tint}
          onchange={(e) => set({ tint: (e.currentTarget as HTMLInputElement).checked ? '#e1d3b3' : null })}
        /> Tint
      </label>
      {#if a.tint}<input
          type="color"
          value={a.tint}
          oninput={(e) => set({ tint: (e.currentTarget as HTMLInputElement).value })}
          class="h-5 w-7 cursor-pointer rounded-none border border-[#444] bg-transparent"
        />{/if}
    </div>
  {:else if a.kind === 'photoFilter'}
    <label class="flex items-center gap-2">
      Colour <input
        type="color"
        value={a.color}
        oninput={(e) => set({ color: (e.currentTarget as HTMLInputElement).value })}
        class="h-5 w-7 cursor-pointer rounded-none border border-[#444] bg-transparent"
      />
      {#each [['#ec8a00', 'Warming'], ['#006dff', 'Cooling'], ['#19c919', 'Green']] as [c, n] (c)}
        <button
          type="button"
          title={n}
          onclick={() => set({ color: c })}
          class="h-4 w-4 rounded-full border border-[#555] cursor-pointer"
          style="background:{c}"
          aria-label="{n} filter"
        ></button>
      {/each}
    </label>
    {@render slider(
      'Density',
      a.density ?? 25,
      0,
      100,
      1,
      (v) => set({ density: v }),
      (v) => `${v}%`,
    )}
    <label class="flex items-center gap-1.5">
      <input
        type="checkbox"
        checked={a.preserveLuminosity !== false}
        onchange={(e) => set({ preserveLuminosity: (e.currentTarget as HTMLInputElement).checked })}
      /> Preserve luminosity
    </label>
  {:else if a.kind === 'invert'}
    <p class="text-[#777]">Inverts every colour below. Use the mask or opacity to limit it.</p>
  {:else if a.kind === 'posterize'}
    {@render slider('Levels', a.steps ?? 4, 2, 64, 1, (v) => set({ steps: v }))}
  {:else if a.kind === 'threshold'}
    {@render slider('Threshold', a.level ?? 128, 1, 255, 1, (v) => set({ level: v }))}
  {:else if a.kind === 'selective' && a.selective}
    <label class="grid grid-cols-[72px_1fr] items-center gap-1.5">
      <span>Colors</span>
      <select
        value={selRange}
        onchange={(e) => (selRange = (e.currentTarget as HTMLSelectElement).value as SelRange)}
        class="rounded-none border border-[#3a3a3a] bg-[#222] px-1 py-0.5 text-[#ddd] cursor-pointer"
      >
        {#each SEL_RANGES as r (r)}<option value={r}>{SEL_NAMES[r]}{selUsed(r) ? ' •' : ''}</option>{/each}
      </select>
    </label>
    <div class="flex gap-0.5" role="group" aria-label="Colour range">
      {#each SEL_RANGES as r (r)}
        <button
          type="button"
          title={SEL_NAMES[r]}
          aria-label={SEL_NAMES[r]}
          aria-pressed={selRange === r}
          onclick={() => (selRange = r)}
          class="relative h-4 flex-1 rounded-none border cursor-pointer {selRange === r
            ? 'border-[#2680eb] ring-1 ring-[#2680eb]'
            : 'border-[#444]'}"
          style="background:{SEL_SWATCH[r]}"
        >
          {#if selUsed(r)}<span class="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-[#2680eb]"></span>{/if}
        </button>
      {/each}
    </div>
    {#each ['Cyan', 'Magenta', 'Yellow', 'Black'] as n, i (n)}
      {@render slider(
        n,
        a.selective[selRange][i],
        -100,
        100,
        1,
        (v) => setSel(i, v),
        (v) => `${v}%`,
      )}
    {/each}
    <div class="grid grid-cols-2 gap-0.5 rounded-none border border-[#2f2f2f] p-0.5" role="group" aria-label="Method">
      {#each [[false, 'Relative'], [true, 'Absolute']] as const as [abs, n] (n)}
        <button
          type="button"
          aria-pressed={!!a.absolute === abs}
          onclick={() => set({ absolute: abs })}
          class="rounded-none py-0.5 cursor-pointer {!!a.absolute === abs
            ? 'bg-[#2680eb] text-white'
            : 'hover:text-white'}"
        >
          {n}
        </button>
      {/each}
    </div>
  {:else if a.kind === 'lookup'}
    <label class="grid grid-cols-[72px_1fr] items-center gap-1.5">
      <span>3D LUT</span>
      <select
        value={a.lutId ?? ''}
        onchange={(e) => pickLut((e.currentTarget as HTMLSelectElement).value)}
        class="min-w-0 rounded-none border border-[#3a3a3a] bg-[#222] px-1 py-0.5 text-[#ddd] cursor-pointer"
        aria-label="LUT"
      >
        <option value="">None</option>
        <optgroup label="Built-in">
          {#each lutLib.builtIn as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
        </optgroup>
        {#if lutLib.mine.length}
          <optgroup label="Your LUTs">
            {#each lutLib.mine as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
          </optgroup>
        {/if}
        {#if lutMissing}<option value={a.lutId}>{a.lutName || 'Missing LUT'} (missing)</option>{/if}
      </select>
    </label>
    <div class="flex items-center gap-2">
      <button
        type="button"
        onclick={() => lutInput?.click()}
        class="rounded-none border border-[#3a3a3a] px-1.5 py-0.5 hover:border-[#2680eb] cursor-pointer"
      >
        Load .cube / .3dl / .look…
      </button>
      <input
        bind:this={lutInput}
        type="file"
        accept=".cube,.3dl,.look"
        class="hidden"
        onchange={(e) => {
          void loadLutFile((e.currentTarget as HTMLInputElement).files);
          (e.currentTarget as HTMLInputElement).value = '';
        }}
      />
    </div>
    {#if lutMissing}<p class="text-[#f5a524]">
        “{a.lutName || 'This LUT'}” isn't on this computer. Load the file again to see it.
      </p>{/if}
    <p class="text-[#777]">Lower the layer's opacity to soften the look.</p>
  {:else if a.kind === 'channelMixer' && a.mixer}
    {#if !a.monochrome}
      <div
        class="grid grid-cols-3 gap-0.5 rounded-none border border-[#2f2f2f] p-0.5"
        role="group"
        aria-label="Output channel"
      >
        {#each [['red', 'Red'], ['green', 'Green'], ['blue', 'Blue']] as const as [k, n] (k)}
          <button
            type="button"
            aria-pressed={mixOut === k}
            onclick={() => (mixOut = k)}
            class="rounded-none py-0.5 cursor-pointer {mixOut === k ? 'bg-[#2680eb] text-white' : 'hover:text-white'}"
          >
            {n}
          </button>
        {/each}
      </div>
    {:else}
      <div class="text-[#ddd]">Output: Gray</div>
    {/if}
    {@render slider(
      'Red',
      mixRow[0],
      -200,
      200,
      1,
      (v) => setMix(0, v),
      (v) => `${v}%`,
    )}
    {@render slider(
      'Green',
      mixRow[1],
      -200,
      200,
      1,
      (v) => setMix(1, v),
      (v) => `${v}%`,
    )}
    {@render slider(
      'Blue',
      mixRow[2],
      -200,
      200,
      1,
      (v) => setMix(2, v),
      (v) => `${v}%`,
    )}
    <div class="grid grid-cols-[72px_1fr] gap-1.5">
      <span>Total</span><span
        class="tabular-nums {mixTotal > 100 ? 'text-[#f5a524]' : 'text-[#ddd]'}"
        title={mixTotal > 100 ? 'Over 100% can blow out highlights' : ''}
      >
        {mixTotal > 0 ? '+' : ''}{mixTotal}%{mixTotal > 100 ? ' ⚠' : ''}
      </span>
    </div>
    {@render slider(
      'Constant',
      mixRow[3],
      -200,
      200,
      1,
      (v) => setMix(3, v),
      (v) => `${v}%`,
    )}
    <label class="flex items-center gap-1.5">
      <input
        type="checkbox"
        checked={!!a.monochrome}
        onchange={(e) => set({ monochrome: (e.currentTarget as HTMLInputElement).checked })}
      /> Monochrome
    </label>
    {#if a.monochrome}
      <div class="flex flex-wrap gap-1">
        {#each MONO_PRESETS as [n, v] (n)}
          <button
            type="button"
            onclick={() => monoPreset(v)}
            class="rounded-none border border-[#3a3a3a] px-1.5 py-0.5 hover:border-[#2680eb] cursor-pointer"
          >
            {n}
          </button>
        {/each}
      </div>
    {/if}
  {:else if a.kind === 'gradientMap' && a.stops}
    <div class="h-4 rounded-none border border-[#444]" style="background:{gradCss}"></div>
    {#each a.stops as s, i (i)}
      <div class="flex items-center gap-1.5">
        <input
          type="color"
          value={s.color}
          oninput={(e) => setStop(i, { color: (e.currentTarget as HTMLInputElement).value })}
          class="h-5 w-7 cursor-pointer rounded-none border border-[#444] bg-transparent"
          aria-label="Stop {i + 1} colour"
        />
        <input
          type="range"
          min="0"
          max="1"
          step="0.01"
          value={s.pos}
          oninput={(e) => setStop(i, { pos: num(e) })}
          class="w-full accent-[#2680eb]"
          aria-label="Stop {i + 1} position"
        />
        <button
          type="button"
          disabled={a.stops.length <= 2}
          onclick={() => set({ stops: a.stops!.filter((_, k) => k !== i) })}
          class="rounded-none px-1 hover:bg-[#333] hover:text-white disabled:opacity-30 cursor-pointer"
          aria-label="Remove stop {i + 1}"
        >
          ✕
        </button>
      </div>
    {/each}
    <div class="flex items-center gap-2">
      <button
        type="button"
        onclick={() => set({ stops: [...a.stops!, { pos: 0.5, color: '#808080' }] })}
        class="rounded-none border border-[#3a3a3a] px-1.5 py-0.5 hover:border-[#2680eb] cursor-pointer"
      >
        + Stop
      </button>
      <label class="flex items-center gap-1.5">
        <input
          type="checkbox"
          checked={!!a.reverse}
          onchange={(e) => set({ reverse: (e.currentTarget as HTMLInputElement).checked })}
        /> Reverse
      </label>
    </div>
  {/if}
  <p class="text-[9px] leading-snug text-[#777]">
    Changes every layer below (inside its group). Turn on Clip (Ctrl+Alt+G) to change only the layer under it.
  </p>
</div>
