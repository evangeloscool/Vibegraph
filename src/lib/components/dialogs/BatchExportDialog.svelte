<script lang="ts">
  import { windowGrip } from '../windowGrip';
  /** Export many filmstrip photos at once: which photos, format, size, name, folder; then progress. */
  import { filmstrip, visibleItems } from '../../batch/filmstrip.svelte';
  import {
    batchExport,
    cancelBatchExport,
    canPickFolder,
    pickExportFolder,
    runBatchExport,
    type ExportFormat,
    type ExportSize,
  } from '../../batch/batchExport.svelte';
  import { COLOR_PROFILES, formatSupportsProfile, type ColorProfileId } from '../../color/iccProfiles';

  let { onclose }: { onclose: () => void } = $props();

  type Scope = 'selected' | 'picks' | 'visible' | 'all';
  const desktop = canPickFolder();

  let scope = $state<Scope>(filmstrip.selected.length > 1 ? 'selected' : 'visible');
  let format = $state<ExportFormat>('image/jpeg');
  let quality = $state(92);
  let size = $state<ExportSize>('native');
  let suffix = $state('');
  let profile = $state<ColorProfileId>((localStorage.getItem('vibegraph.exportProfile') as ColorProfileId) || 'srgb');
  let dir = $state<string | null>(batchExport.lastDir);
  let started = $state(false);

  let ids = $derived(
    scope === 'selected'
      ? filmstrip.items.filter((x) => filmstrip.selected.includes(x.id)).map((x) => x.id)
      : scope === 'picks'
        ? filmstrip.items.filter((x) => x.flag === 'pick').map((x) => x.id)
        : scope === 'visible'
          ? visibleItems().map((x) => x.id)
          : filmstrip.items.map((x) => x.id),
  );
  let counts = $derived({
    selected: filmstrip.selected.length,
    picks: filmstrip.items.filter((x) => x.flag === 'pick').length,
    visible: visibleItems().length,
    all: filmstrip.items.length,
  });
  let canStart = $derived(ids.length > 0 && (!desktop || !!dir) && !batchExport.running);
  let pct = $derived(batchExport.total ? Math.round((batchExport.done / batchExport.total) * 100) : 0);
  let finished = $derived(started && !batchExport.running);

  async function chooseFolder() {
    const d = await pickExportFolder();
    if (d) dir = d;
  }

  async function start() {
    started = true;
    await runBatchExport(ids, { format, quality: quality / 100, size, suffix, profile, dir: desktop ? dir : null });
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && !batchExport.running) onclose();
  }

  const SCOPES: { id: Scope; label: string }[] = [
    { id: 'selected', label: 'Selected' },
    { id: 'picks', label: 'Picks' },
    { id: 'visible', label: 'Shown by filter' },
    { id: 'all', label: 'All' },
  ];
</script>

<svelte:window onkeydown={onKey} />

<div
  class="fixed inset-0 z-50 grid place-items-center bg-transparent p-4"
  role="dialog"
  aria-modal="true"
  aria-label="Export photos"
>
  <div
    class="w-full max-w-md overflow-hidden rounded-none border border-[#2a2a2f] bg-[#141416] shadow-[0_24px_60px_rgba(0,0,0,0.6)]"
  >
    <header use:windowGrip class="flex items-center justify-between px-4 pt-3.5 pb-2">
      <div>
        <h2 class="text-[15px] font-semibold text-white">Export photos</h2>
        <p class="text-[11px] text-[#8a8a90]">Each photo is rendered at full quality with its own edits.</p>
      </div>
      {#if !batchExport.running}
        <button
          type="button"
          onclick={onclose}
          aria-label="Close"
          class="grid h-7 w-7 place-items-center rounded-none text-[#8e8e8e] hover:bg-[#1d1d20] hover:text-white cursor-pointer"
        >
          ✕
        </button>
      {/if}
    </header>

    {#if !started}
      <div class="space-y-3.5 px-4 pb-4 text-[12px]">
        <section>
          <div class="mb-1.5 text-[10px] font-semibold text-[#9a9aa0]">Photos</div>
          <div class="grid grid-cols-4 gap-1">
            {#each SCOPES as s (s.id)}
              <button
                type="button"
                disabled={counts[s.id] === 0}
                onclick={() => (scope = s.id)}
                class="rounded-none border px-1 py-1.5 text-[11px] leading-tight cursor-pointer disabled:cursor-not-allowed disabled:opacity-35 {scope ===
                s.id
                  ? 'border-[#fff3b0] bg-[#fff3b0]/10 text-white'
                  : 'border-[#2a2a2f] text-[#a8a8ae] hover:text-white'}"
              >
                {s.label}<br /><span class="font-mono text-[10px] text-[#8a8a90]">{counts[s.id]}</span>
              </button>
            {/each}
          </div>
        </section>

        <section class="grid grid-cols-2 gap-3">
          <label class="block">
            <span class="mb-1 block text-[10px] font-semibold text-[#9a9aa0]">Format</span>
            <select
              bind:value={format}
              class="w-full rounded-none border border-[#2a2a2f] bg-[#1a1a1d] px-2 py-1.5 text-[12px] text-white"
            >
              <option value="image/jpeg">JPEG</option>
              <option value="image/png">PNG (lossless)</option>
              <option value="image/webp">WebP</option>
              <option value="image/png16">PNG 16-bit</option>
              <option value="image/tiff">TIFF 16-bit</option>
            </select>
          </label>
          <label class="block">
            <span class="mb-1 block text-[10px] font-semibold text-[#9a9aa0]">Size</span>
            <select
              bind:value={size}
              class="w-full rounded-none border border-[#2a2a2f] bg-[#1a1a1d] px-2 py-1.5 text-[12px] text-white"
            >
              <option value="native">Full size</option>
              <option value="half">Half size</option>
              <option value="2k">2048 px long edge</option>
            </select>
          </label>
        </section>

        <label class="block">
          <span class="mb-1 block text-[10px] font-semibold text-[#9a9aa0]">Colour profile</span>
          {#if formatSupportsProfile(format) || format === 'image/png16' || format === 'image/tiff'}
            <select
              bind:value={profile}
              class="w-full rounded-none border border-[#2a2a2f] bg-[#1a1a1d] px-2 py-1.5 text-[12px] text-white"
            >
              {#each COLOR_PROFILES as p (p.id)}<option value={p.id}>{p.label}</option>{/each}
            </select>
          {:else}
            <span class="block text-[11px] text-[#8a8a90]">WebP is saved as sRGB.</span>
          {/if}
        </label>

        {#if format === 'image/jpeg' || format === 'image/webp'}
          <label class="block">
            <span class="mb-1 flex justify-between text-[10px] font-semibold text-[#9a9aa0]">
              Quality <span class="font-mono text-white">{quality}</span>
            </span>
            <input type="range" min="50" max="100" bind:value={quality} class="studio-range w-full" />
          </label>
        {/if}

        <label class="block">
          <span class="mb-1 block text-[10px] font-semibold text-[#9a9aa0]">File names</span>
          <div class="flex items-center gap-1.5 text-[11px] text-[#8a8a90]">
            <span>original name +</span>
            <input
              bind:value={suffix}
              placeholder="e.g. -edit"
              class="w-28 rounded-none border border-[#2a2a2f] bg-[#1a1a1d] px-2 py-1 text-[12px] text-white placeholder:text-[#55555b]"
            />
          </div>
          <span class="mt-1 block text-[10px] text-[#6f6f75]">Existing files are never overwritten.</span>
        </label>

        <section>
          <div class="mb-1 text-[10px] font-semibold text-[#9a9aa0]">Save to</div>
          {#if desktop}
            <div class="flex items-center gap-2">
              <span
                class="min-w-0 flex-1 truncate rounded-none border border-[#2a2a2f] bg-[#1a1a1d] px-2 py-1.5 font-mono text-[10.5px] {dir
                  ? 'text-[#d4d4d8]'
                  : 'text-[#6f6f75]'}"
                title={dir ?? ''}
              >
                {dir ?? 'No folder chosen'}
              </span>
              <button
                type="button"
                onclick={chooseFolder}
                class="rounded-none border border-[#2c2c30] px-2.5 py-1.5 text-[11px] text-[#e4e4e7] hover:border-[#4a4a50] cursor-pointer"
              >
                Choose…
              </button>
            </div>
          {:else}
            <p class="text-[11px] text-[#8a8a90]">Your browser's downloads (it may ask to allow multiple downloads).</p>
          {/if}
        </section>

        <button
          type="button"
          disabled={!canStart}
          onclick={start}
          class="w-full rounded-none bg-[#fff3b0] py-2 text-[12px] font-semibold text-[#141414] hover:bg-[#fff8d0] disabled:cursor-not-allowed disabled:opacity-35 cursor-pointer"
        >
          Export {ids.length} photo{ids.length === 1 ? '' : 's'}
        </button>
      </div>
    {:else}
      <div class="space-y-3 px-4 pb-4">
        <div class="flex items-baseline justify-between text-[12px]">
          <span class="text-white">{finished ? (batchExport.cancelRequested ? 'Stopped' : 'Done') : 'Exporting…'}</span>
          <span class="font-mono text-[11px] text-[#9a9aa0]">{batchExport.done} / {batchExport.total}</span>
        </div>
        <div class="h-1.5 overflow-hidden rounded-full bg-[#2a2a2f]">
          <div class="h-full rounded-full bg-[#fff3b0] transition-[width] duration-200" style="width: {pct}%"></div>
        </div>
        {#if batchExport.running}
          <p class="truncate text-[11px] text-[#8a8a90]">{batchExport.current}</p>
        {:else}
          <p class="text-[11px] text-[#bdbdc2]">
            {batchExport.written.length} saved{dir && desktop ? ` to ${dir}` : ''}.
            {#if batchExport.errors.length}<span class="text-[#fca5a5]">{batchExport.errors.length} failed.</span>{/if}
          </p>
        {/if}
        {#if batchExport.errors.length}
          <ul class="max-h-24 overflow-y-auto rounded-none bg-[#1f1416] px-2 py-1.5 text-[10.5px] text-[#fca5a5]">
            {#each batchExport.errors as e (e)}<li>{e}</li>{/each}
          </ul>
        {/if}
        {#if batchExport.running}
          <button
            type="button"
            onclick={cancelBatchExport}
            disabled={batchExport.cancelRequested}
            class="w-full rounded-none border border-[#3a3a40] py-1.5 text-[12px] text-[#e4e4e7] hover:border-[#dc2626] hover:text-white disabled:opacity-40 cursor-pointer"
          >
            {batchExport.cancelRequested ? 'Stopping after this photo…' : 'Stop'}
          </button>
        {:else}
          <button
            type="button"
            onclick={onclose}
            class="w-full rounded-none bg-[#fff3b0] py-1.5 text-[12px] font-semibold text-[#141414] hover:bg-[#fff8d0] cursor-pointer"
          >
            Close
          </button>
        {/if}
      </div>
    {/if}
  </div>
</div>
