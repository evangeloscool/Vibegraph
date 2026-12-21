<script lang="ts">
  /** Retouch: heal / clone / red eye spots and pixel brushes; settings for new strokes or the selected spot. */
  import ToolGrid from '../controls/ToolGrid.svelte';
  import PanelSwitch from '../controls/PanelSwitch.svelte';
  import { onDestroy, onMount } from 'svelte';
  import { studio } from '../../studio.svelte';
  import { hasSource, isBrushMode, MODE_LABEL, type RetouchMode } from '../../retouch/retouch';

  const SPOT_MODES: [RetouchMode, string][] = [
    ['heal', 'Copies texture, matches the colour around the spot. Best for skin, dust, blemishes.'],
    ['clone', 'Copies the source exactly. Best for patterns and hard edges.'],
    ['redeye', 'Click each red pupil: only the red is taken out.'],
  ];
  const BRUSHES: [RetouchMode, string, string][] = [
    ['dodge', 'Dodge', 'Paint to lighten'],
    ['burn', 'Burn', 'Paint to darken'],
    ['sponge', 'Sponge', 'Paint to add or remove colour'],
    ['smudge', 'Smudge', 'Drag the colour along, like a finger in wet paint'],
    ['blur', 'Blur', 'Paint to soften detail'],
    ['sharpen', 'Sharpen', 'Paint to crisp up detail'],
    ['erase', 'Eraser', 'Paints the photo back: wipes retouching under the brush'],
  ];

  const icons: Record<string, string> = {
    heal: 'M3 12l9-9q5-3 5 5l-9 9q-7 2-5-5zM7 8l5 5M8 11h.1M11 8h.1',
    clone: 'M3 14v-3h5V9C8 7 5 2 10 2s2 5 2 7v2h5v3zM4 17h12',
    redeye: 'M1 10Q10-2 19 10 10 22 1 10zM13 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    dodge: 'M16 7a5 5 0 1 1-10 0 5 5 0 1 1 10 0M8 11l-5 7',
    burn: 'M10 18c-6 0-8-7-4-10l1 3c3-2 4-6 3-9 7 5 10 15 0 16z',
    sponge: 'M3 7l4-4 9 2 2 7-5 5-10-2zM7 9h1m4-1h1m-3 5h1',
    smudge: 'M4 11l7-8q3-2 3 1l-4 6 6-1q4 1 0 5l-6 4-6-4z',
    blur: 'M10 2Q4 10 4 12a6 6 0 0 0 12 0Q16 10 10 2zM7 12q0 2 2 2',
    sharpen: 'M10 2l8 15H2zM10 2v15',
    erase: 'M2 12L12 2l6 6-9 9H7zM6 8l6 6m-4 3h10',
  };
  function tool(id: RetouchMode, label: string, hint: string) {
    return { label, hint, icon: icons[id], on: () => mode === id, run: () => setMode(id) };
  }
  const spotTools = SPOT_MODES.map(([id, hint]) => tool(id, MODE_LABEL[id], hint));
  const brushes = BRUSHES.map(([id, label, hint]) => tool(id, label, hint));

  onMount(() => {
    if (studio.hasImage) studio.activeTool = 'retouch';
  });
  onDestroy(() => {
    studio.retouchSourcePin = null;
    if (studio.activeTool === 'retouch') studio.activeTool = 'select';
  });

  let spot = $derived(studio.activeRetouch);
  let mode = $derived(spot ? spot.mode : studio.retouchBrush.mode);
  let size = $derived(spot ? spot.radius : studio.retouchBrush.size);
  let feather = $derived(spot ? spot.feather : studio.retouchBrush.feather);
  let opacity = $derived(spot ? spot.opacity : studio.retouchBrush.opacity);

  function setMode(m: RetouchMode) {
    studio.retouchBrush.mode = m;
    if (!hasSource(m)) studio.retouchSourcePin = null;
    if (spot && spot.mode !== m) {
      if (hasSource(m) && hasSource(spot.mode))
        studio.updateRetouchSpot(spot.id, { mode: m }, `Change to ${MODE_LABEL[m].toLowerCase()}`);
      else studio.activeRetouchId = null;
    }
  }
  let brush = $derived(isBrushMode(mode));
  let strokes = $derived(studio.retouchSpots.filter((s) => isBrushMode(s.mode)).length);
  let spots = $derived(studio.retouchSpots.length - strokes);

  function set(key: 'size' | 'feather' | 'opacity', value: number) {
    if (spot) studio.updateRetouchSpot(spot.id, key === 'size' ? { radius: value } : { [key]: value });
    else studio.retouchBrush[key] = value;
  }

  function commit(label: string) {
    if (spot) studio.pushSnapshot(label);
  }
</script>

<div class="tool-inspector flex min-h-0 flex-1 flex-col overflow-y-auto" role="region" aria-label="Retouch">
  <section class="grid gap-2">
    <h3 class="tool-heading">Spots</h3>
    <ToolGrid label="Spots" tools={spotTools} columns={3} />
    <h3 class="tool-heading">Brushes</h3>
    <ToolGrid label="Tone and colour" tools={brushes.slice(0, 4)} columns={4} />
    <ToolGrid label="Detail" tools={brushes.slice(4)} columns={3} />
  </section>
  <section class="grid gap-2">
    <h3 class="tool-heading">
      {MODE_LABEL[mode]}{#if spot}<span>Selected spot</span>{/if}
    </h3>
    {#if mode === 'dodge' || mode === 'burn'}
      <PanelSwitch
        label="Tones"
        value={studio.retouchBrush.range}
        options={[
          ['shadows', 'Shadows'],
          ['midtones', 'Midtones'],
          ['highlights', 'Highlights'],
        ] as const}
        choose={(r) => (studio.retouchBrush.range = r)}
      />
    {:else if mode === 'sponge'}
      <PanelSwitch
        label="Sponge"
        value={studio.retouchBrush.sponge}
        options={[
          ['saturate', 'Saturate'],
          ['desaturate', 'Desaturate'],
        ] as const}
        choose={(v) => (studio.retouchBrush.sponge = v)}
      />
    {/if}
    <div class="space-y-2">
      <label class="slider">
        <span>Size <b>{(size * 100).toFixed(1)}%</b></span>
        <input
          type="range"
          min="0.3"
          max="20"
          step="0.1"
          value={size * 100}
          oninput={(e) => set('size', +(e.currentTarget as HTMLInputElement).value / 100)}
          onchange={() => commit('Spot size')}
          class="studio-range w-full"
        />
      </label>
      <label class="slider">
        <span>Feather <b>{feather}%</b></span>
        <input
          type="range"
          min="0"
          max="100"
          value={feather}
          oninput={(e) => set('feather', +(e.currentTarget as HTMLInputElement).value)}
          onchange={() => commit('Spot feather')}
          class="studio-range w-full"
        />
      </label>
      <label class="slider">
        <span>{brush || mode === 'redeye' ? 'Strength' : 'Opacity'} <b>{opacity}%</b></span>
        <input
          type="range"
          min="0"
          max="100"
          value={opacity}
          oninput={(e) => set('opacity', +(e.currentTarget as HTMLInputElement).value)}
          onchange={() => commit('Spot opacity')}
          class="studio-range w-full"
        />
      </label>
    </div>

    {#if spot}
      <div class="mt-2 flex gap-1.5">
        <button
          type="button"
          onclick={() => (studio.activeRetouchId = null)}
          class="flex-1 rounded-none border border-[#2c2c30] py-1 text-[11px] text-[#cfcfd4] hover:text-white cursor-pointer"
        >
          Deselect
        </button>
        <button
          type="button"
          onclick={() => studio.removeRetouchSpot(spot!.id)}
          class="flex-1 rounded-none border border-[#3a2a2c] py-1 text-[11px] text-[#fca5a5] hover:border-[#dc2626] cursor-pointer"
        >
          Delete
        </button>
      </div>
    {/if}
  </section>
  <section class="flex items-center justify-between gap-1 flex-wrap">
    <span class="text-[11px] text-[#a8a8ae]">
      {spots} spot{spots === 1 ? '' : 's'}{strokes ? ` · ${strokes} stroke${strokes === 1 ? '' : 's'}` : ''}
    </span>
    <div class="flex items-center gap-2">
      <label class="flex items-center gap-1.5 text-[10.5px] text-[#a8a8ae] cursor-pointer">
        <input type="checkbox" bind:checked={studio.showRetouchSpots} />
        Show spots
      </label>
      {#if studio.retouchSpots.length}
        <button
          type="button"
          onclick={() => {
            studio.retouchSpots = [];
            studio.activeRetouchId = null;
            studio.pushSnapshot('Clear all retouching');
          }}
          class="text-[10.5px] text-[#8a8a90] underline hover:text-white cursor-pointer"
        >
          Clear all
        </button>
      {/if}
    </div>
  </section>
</div>

<style>
  section {
    flex-shrink: 0;
    padding: 10px;
    border-bottom: 1px solid #28282d;
  }
</style>
