<script lang="ts">
  /** The open Wiki page: before/after preview, what it does, settings and related effects. */
  import { studio, type Adjustments } from '../../studio.svelte';
  import { getFilterDef, resolveParams } from '../../effects/filters';
  import {
    SAMPLES,
    sampleFor,
    closeUpCrop,
    previewBefore,
    renderPreview,
    sampleKit,
    madeByAi,
    wikiEntries,
    wikiEntry,
  } from '../../wiki';
  import { renderAdjustments } from '../../wiki/previewKit';
  import { layerScope } from '../../layers/layerScope.svelte';
  import BeforeAfter from './BeforeAfter.svelte';
  import WikiSettings from './WikiSettings.svelte';

  let entry = $derived(wikiEntry(studio.wikiEntryId));
  let index = $derived(entry ? wikiEntries().findIndex((e) => e.id === entry!.id) : -1);

  let sample = $state<ImageData | null>(null);
  let baseForPreview = $state<ImageData | null>(null);
  let after = $state<ImageData | null>(null);
  let busy = $state(false);
  let error = $state('');
  let renderSeq = 0;
  let customTimer: ReturnType<typeof setTimeout> | null = null;
  let bodyEl = $state<HTMLDivElement>();

  function handleSettingsChange(values: Record<string, number>) {
    const e = entry;
    const base = baseForPreview;
    if (!e || !base) return;
    if (customTimer) clearTimeout(customTimer);
    customTimer = setTimeout(() => {
      const seq = ++renderSeq;
      try {
        let out: ImageData | null = null;
        if (e.id.startsWith('tool:')) {
          const def = getFilterDef(e.id.slice(5));
          if (def) {
            const paramMap: Record<string, number | string> = { ...(def.wiki?.preview?.values ?? {}) };
            for (const p of def.params) {
              if (p.type === 'number' && values[p.label] !== undefined) {
                paramMap[p.key] = values[p.label];
              }
            }
            const buf = def.run(
              new Uint8ClampedArray(base.data),
              base.width,
              base.height,
              resolveParams(def, paramMap),
              {
                scale: 1,
                seed: 1337,
              },
            );
            out = new ImageData(new Uint8ClampedArray(buf), base.width, base.height);
          }
        } else if (e.id.startsWith('slider:')) {
          const key = e.id.slice(7) as keyof Adjustments;
          const firstVal = Object.values(values)[0];
          if (typeof firstVal === 'number') {
            out = renderAdjustments(base, { [key]: firstVal } as Partial<Adjustments>);
          }
        }
        if (seq === renderSeq && out) {
          after = e.closeUp ? closeUpCrop(out, sampleFor(e.id)) : out;
        }
      } catch (err) {
        if (seq === renderSeq) error = err instanceof Error ? err.message : String(err);
      }
    }, 35);
  }

  $effect(() => {
    const e = entry;
    if (!e) return;
    const seq = ++renderSeq;
    busy = true;
    error = '';
    after = null;
    bodyEl?.scrollTo({ top: 0 });
    void (async () => {
      try {
        const { image: src, kit } = await sampleKit(e.id);
        if (seq !== renderSeq) return;
        // Repair tools start from a damaged copy; fine-detail effects show a close-up of the face
        const base = previewBefore(e, src);
        baseForPreview = base;
        sample = e.closeUp ? closeUpCrop(base, sampleFor(e.id)) : base;
        // Let the page paint (title, text, spinner) before the heavier effects run
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
        if (seq !== renderSeq) return;
        const pending = renderPreview(e, base, kit);
        if (!pending) return; // no fixed preview (AI features)
        const out = await pending;
        if (seq !== renderSeq) return;
        after = e.closeUp ? closeUpCrop(out, sampleFor(e.id)) : out;
      } catch (err) {
        if (seq === renderSeq) error = err instanceof Error ? err.message : String(err);
      } finally {
        if (seq === renderSeq) busy = false;
      }
    })();
  });

  function go(delta: number) {
    const list = wikiEntries();
    if (index < 0) return;
    studio.wikiEntryId = list[(index + delta + list.length) % list.length].id;
  }

  function close() {
    studio.wikiEntryId = null;
  }

  function onWindowKey(e: KeyboardEvent) {
    if (!entry) return;
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (studio.settingsOpen || studio.exportOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === '[' || e.key === ']') {
      e.preventDefault();
      go(e.key === ']' ? 1 : -1);
    }
  }
</script>

<svelte:window onkeydown={onWindowKey} />

{#if entry}
  <div
    class="page fixed bottom-6 top-10 z-40 flex w-[360px] flex-col overflow-hidden border-l border-[#222228] bg-[#161619]"
    style="right: calc(var(--sidebar-w, 380px) + 288px); max-width: calc(100vw - var(--sidebar-w, 380px) - 328px);"
    role="dialog"
    aria-label="{entry.name} — Effects Wiki"
  >
    <!-- Body (title bar lives in the top bar) -->
    <div bind:this={bodyEl} class="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-3 py-3 [scrollbar-width:thin]">
      {#if error}
        <div class="rounded-none border border-red-500/30 bg-[#2d1a1a] px-3 py-2 text-[11px] text-red-200">
          Preview failed: {error}
        </div>
      {:else if entry.noPreview}
        <div
          class="relative mx-auto overflow-hidden rounded-none border border-[#242429] bg-[#0c0c0d]"
          style="height: min(32vh, 320px); aspect-ratio: {sample ? `${sample.width} / ${sample.height}` : '2 / 3'};"
        >
          {#if sample}<img
              src={SAMPLES[sampleFor(entry.id)].url}
              alt=""
              class="h-full w-full object-cover opacity-40"
            />{/if}
          <div
            class="absolute inset-x-2.5 bottom-2.5 rounded-none border border-[#2c2c34] bg-[#141417]/95 px-2.5 py-2 text-[11px] leading-relaxed text-[#cfcfd8]"
          >
            <span class="mb-0.5 block text-[9px] font-semibold uppercase tracking-wider text-[#7ab8ff]">
              {madeByAi(entry) ? 'AI · no fixed preview' : 'No fixed preview'}
            </span>
            {entry.noPreview}
          </div>
        </div>
      {:else}
        <BeforeAfter
          before={sample}
          {after}
          busy={busy || !after}
          caption={`${entry.illustration ? 'Illustration · ' : ''}${entry.previewNote}${entry.closeUp ? ' · close-up' : ''}`}
        />
      {/if}

      <p class="text-[12px] leading-relaxed text-[#d4d4dc]">{entry.summary}</p>

      {#if entry.settings.length > 0}
        <WikiSettings title={entry.settingsTitle} settings={entry.settings} onchange={handleSettingsChange} />
      {/if}
    </div>

    <!-- Footer -->
    <footer class="shrink-0 flex items-center justify-between gap-2 bg-[#161619] px-3 py-2.5">
      <span class="truncate text-[10px] text-[#666672]">
        {studio.hasImage ? 'Sample preview' : 'Open a photo to use this'}
      </span>
      <button
        type="button"
        disabled={!studio.hasImage}
        onclick={() => entry?.use()}
        class="shrink-0 rounded-none bg-[#2680eb] px-3 py-1 text-[11px] font-medium text-white transition-colors hover:bg-[#3b8ff5] active:bg-[#1e6fd1] disabled:cursor-not-allowed disabled:opacity-35 cursor-pointer"
      >
        {layerScope.layer && entry.id.startsWith('tool:') ? 'Add to layer' : entry.useLabel}
      </button>
    </footer>
  </div>
{/if}

<style>
  .page {
    animation: page-in 0.14s ease-out;
  }
  @keyframes page-in {
    from {
      opacity: 0;
      transform: translateX(6px);
    }
  }
</style>
