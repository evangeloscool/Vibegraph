<script module lang="ts">
  import { z } from 'zod/v4';
  import type { PreviewKit } from '../wiki/previewKit';
  import { urlTag } from '../selection/maskMath';

  export const schema = z.object({
    tools: z.array(z.string()).optional(),
    target: z.enum(['photo', 'object', 'background']).optional(),
  });

  type BaseThumb = { image: ImageData; dataUrl: string; kit: PreviewKit };
  /** Both by the photo's fingerprint: its URL is the whole photo. */
  const thumbBaseCache = new Map<string, Promise<BaseThumb>>();
  const effectThumbCache = new Map<string, Promise<string | null>>();
  const THUMB_MAX_W = 360;

  function loadBaseThumb(url: string): Promise<BaseThumb> {
    const photo = urlTag(url);
    let p = thumbBaseCache.get(photo);
    if (p) return p;
    p = new Promise<BaseThumb>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const scale = Math.min(1, THUMB_MAX_W / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const w = Math.max(1, Math.round((img.naturalWidth || THUMB_MAX_W) * scale));
        const h = Math.max(1, Math.round((img.naturalHeight || THUMB_MAX_W) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(img, 0, 0, w, h);
        const image = ctx.getImageData(0, 0, w, h);
        const mask = document.createElement('canvas');
        mask.width = w;
        mask.height = h;
        const mctx = mask.getContext('2d')!;
        mctx.fillStyle = '#fff';
        mctx.fillRect(0, 0, w, h);
        const maskAlpha = new Uint8Array(w * h).fill(255);
        resolve({ image, dataUrl: canvas.toDataURL('image/png'), kit: { mask, maskAlpha } });
      };
      img.onerror = () => reject(new Error('Failed to load thumbnail image'));
      img.src = url;
    });
    p.catch(() => thumbBaseCache.delete(photo));
    if (thumbBaseCache.size > 12) thumbBaseCache.clear();
    thumbBaseCache.set(photo, p);
    return p;
  }

  function imageDataToUrl(data: ImageData): string {
    const c = document.createElement('canvas');
    c.width = data.width;
    c.height = data.height;
    c.getContext('2d')!.putImageData(data, 0, 0);
    return c.toDataURL('image/png');
  }
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { useMagicGrab } from '../grab/grabTool';
  import { studio } from '../studio.svelte';
  import { CATEGORY_META, FILTER_LIST, getFilterDef, type ToolCategory } from '../effects/filters';
  import { groupOf, madeByAi, wikiEntries, wikiEntry, type WikiEntry } from '../wiki';
  import { catalogueEntry } from '../wiki/forAi';
  import HalftoneText from '../components/controls/HalftoneText.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  /** Studio panels and canvas utilities live in the same catalog as the filter tools. */
  const PANELS: { id: string; name: string; hint: string }[] = [
    { id: 'panel:relight', name: 'Light & Tone', hint: 'Exposure, contrast, white balance' },
    { id: 'panel:curves', name: 'Curves', hint: 'RGB and channel tone curves' },
    { id: 'panel:colorlab', name: 'Color Lab', hint: 'HSL mixer, colour wheels, optics' },
    { id: 'panel:crop', name: 'Crop & Straighten', hint: 'Aspect, rotate, flip' },
    { id: 'panel:layers', name: 'Layers', hint: 'Blend modes, opacity, masks' },
    { id: 'panel:backdrop', name: 'Replace Background', hint: 'AI scenes behind the subject' },
    { id: 'panel:typography', name: 'Text', hint: 'Titles, captions, type layers (T)' },
    { id: 'panel:inpaint', name: 'Mask & Fill', hint: 'Brush a mask, generative fill' },
  ];
  const UTILS: { id: string; name: string; hint: string }[] = [
    { id: 'util:autotone', name: 'Auto Tone', hint: 'One-click balance (A)' },
    { id: 'util:marquee', name: 'Marquee & Lasso', hint: 'Box, ellipse, lasso, magic wand (L)' },
    { id: 'util:eyedropper', name: 'Eyedropper', hint: 'Sample a colour (I)' },
    { id: 'util:grab', name: 'Magic Grab', hint: 'Lift and move the subject (G)' },
    { id: 'util:split', name: 'Before / After', hint: 'Split compare' },
    { id: 'util:fit', name: 'Fit to Screen', hint: 'Reset zoom (0)' },
  ];

  const categories = Object.keys(CATEGORY_META) as ToolCategory[];
  let activeCat = $state<ToolCategory | 'studio'>('blur');

  let recommended = $derived(
    (props.tools ?? []).filter((id) => catalogueEntry(id) || id.startsWith('panel:') || id.startsWith('util:')),
  );
  let isFull = $derived(recommended.length === 0);
  let inStack = $derived(new Set(studio.filters.map((f) => f.tool)));

  // Small previews on the open photo, cached by photo and tool
  let imageUrl = $derived(studio.loadedImageUrl ?? studio.uploadedImageUrl);
  let baseThumbUrl = $state<string | null>(null);
  let thumbUrls = $state<Record<string, string | null>>({});

  function findWikiEntryForTool(id: string): WikiEntry | undefined {
    const direct = catalogueEntry(id);
    if (direct) return direct;
    const raw = id.replace(/^panel:|^util:/, '');
    const feat = wikiEntry(`feature:${raw}`);
    if (feat) return feat;
    const label = labelFor(id).name.toLowerCase();
    return wikiEntries().find((e) => e.name.toLowerCase() === label);
  }

  function isAiOnly(id: string): boolean {
    if (/^(panel|util):/.test(id)) return id === 'panel:backdrop' || id === 'panel:inpaint';
    const entry = findWikiEntryForTool(id);
    return !!entry && madeByAi(entry);
  }

  async function renderEffectThumb(url: string, id: string): Promise<string | null> {
    const cacheKey = `${urlTag(url)}|${id}`;
    let p = effectThumbCache.get(cacheKey);
    if (!p) {
      p = (async () => {
        const entry = findWikiEntryForTool(id);
        if (!entry?.render) return null;
        const base = await loadBaseThumb(url);
        const out = await entry.render(base.image, base.kit);
        return imageDataToUrl(out);
      })();
      p.catch(() => effectThumbCache.delete(cacheKey));
      if (effectThumbCache.size > 300) effectThumbCache.clear();
      effectThumbCache.set(cacheKey, p);
    }
    return p;
  }

  $effect(() => {
    const url = imageUrl;
    const ids = recommended;
    if (!url || ids.length === 0) {
      baseThumbUrl = null;
      thumbUrls = {};
      return;
    }
    let cancelled = false;
    void loadBaseThumb(url)
      .then((base) => {
        if (!cancelled) baseThumbUrl = base.dataUrl;
      })
      .catch(() => {
        if (!cancelled) baseThumbUrl = null;
      });
    for (const id of ids) {
      void renderEffectThumb(url, id)
        .then((res) => {
          if (!cancelled && res) thumbUrls = { ...thumbUrls, [id]: res };
        })
        .catch(() => {
          /* fall back to base thumbnail */
        });
    }
    return () => {
      cancelled = true;
    };
  });

  function bentoClass(index: number, count: number): { span: string; aspect: string; hero: boolean; compact: boolean } {
    if (count === 1) return { span: 'col-span-6', aspect: 'aspect-[16/9]', hero: true, compact: false };
    if (count === 2) return { span: 'col-span-3', aspect: 'aspect-[4/3]', hero: false, compact: false };
    if (count === 3) {
      if (index === 0) return { span: 'col-span-4 row-span-2', aspect: 'min-h-[176px]', hero: true, compact: false };
      return { span: 'col-span-2', aspect: 'aspect-[4/3]', hero: false, compact: true };
    }
    if (count === 4) {
      if (index === 0) return { span: 'col-span-4 row-span-2', aspect: 'min-h-[176px]', hero: true, compact: false };
      if (index === 3) return { span: 'col-span-6', aspect: 'aspect-[21/7]', hero: false, compact: false };
      return { span: 'col-span-2', aspect: 'aspect-[4/3]', hero: false, compact: true };
    }
    if (count === 5) {
      if (index === 0) return { span: 'col-span-4 row-span-2', aspect: 'min-h-[176px]', hero: true, compact: false };
      if (index === 1 || index === 2) return { span: 'col-span-2', aspect: 'aspect-[4/3]', hero: false, compact: true };
      return { span: 'col-span-3', aspect: 'aspect-[16/9]', hero: false, compact: false };
    }
    if (count === 6) {
      if (index === 0) return { span: 'col-span-4 row-span-2', aspect: 'min-h-[176px]', hero: true, compact: false };
      if (index === 1 || index === 2) return { span: 'col-span-2', aspect: 'aspect-[4/3]', hero: false, compact: true };
      return { span: 'col-span-2', aspect: 'aspect-[4/3]', hero: false, compact: true };
    }
    return { span: 'col-span-3', aspect: 'aspect-[4/3]', hero: false, compact: false };
  }

  function labelFor(id: string): { name: string; hint: string; accent: string } {
    const def = getFilterDef(id);
    if (def) return { name: def.name, hint: def.summary, accent: CATEGORY_META[def.category].accent };
    const page = catalogueEntry(id);
    if (page)
      return { name: page.name, hint: page.goodFor || page.summary, accent: groupOf(page.group)?.accent ?? '#8a8a8a' };
    const extra = [...PANELS, ...UTILS].find((p) => p.id === id);
    return { name: extra?.name ?? id, hint: extra?.hint ?? '', accent: '#8a8a8a' };
  }

  function open(id: string) {
    if (id.startsWith('panel:')) {
      void studio.openPanel?.(id.slice(6));
      return;
    }
    if (id.startsWith('util:')) {
      const u = id.slice(5);
      if (u === 'autotone') studio.runAutoTone?.();
      else if (u === 'eyedropper') studio.activeTool = 'eyedropper';
      else if (u === 'marquee') {
        studio.activeTool = 'select';
        studio.showObjectOverlay = true;
        studio.selectShape = 'rect';
      } else if (u === 'split') studio.splitEnabled = !studio.splitEnabled;
      else if (u === 'fit') studio.resetZoom();
      else if (u === 'grab') useMagicGrab();
      return;
    }
    const effect = getFilterDef(id.replace(/^tool:/, ''));
    if (effect) void studio.openTool?.(effect.id, props.target ?? 'photo');
    else catalogueEntry(id)?.use();
  }
</script>

{#if !isFull}
  <div class="ou-items grid grid-cols-6 gap-2">
    {#each recommended as id, i (id)}
      {@const l = labelFor(id)}
      {@const cell = bentoClass(i, recommended.length)}
      {@const previewSrc = thumbUrls[id] ?? baseThumbUrl}
      {@const def = getFilterDef(id)}
      <button
        type="button"
        onclick={() => open(id)}
        title={l.hint}
        class="group relative overflow-hidden rounded-none bg-[#18181d] ring-1 ring-inset text-left cursor-pointer transition-all duration-300 {cell.span} {cell.aspect} {inStack.has(
          id,
        )
          ? 'ring-[#2680eb]/80'
          : 'ring-white/[0.08] hover:ring-white/30'}"
      >
        {#if previewSrc}
          <img
            src={previewSrc}
            alt=""
            class="absolute inset-0 h-full w-full object-cover object-[50%_25%] transition-all duration-500 ease-out group-hover:scale-[1.04] {thumbUrls[
              id
            ]
              ? 'opacity-100'
              : 'opacity-40 blur-[1px]'}"
          />
        {/if}

        {#if isAiOnly(id)}
          <span
            class="absolute right-2 top-2 rounded-none border border-white/15 bg-black/55 px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-[0.08em] text-[#a8d1ff] backdrop-blur-sm"
          >
            AI
          </span>
        {:else if cell.hero && def}
          <span
            class="absolute left-2 top-2 rounded-none border border-white/15 bg-black/45 px-1.5 py-0.5 text-[8px] font-medium uppercase tracking-[0.08em] text-white/85 backdrop-blur-sm"
          >
            {CATEGORY_META[def.category].label}
          </span>
        {/if}

        <div
          class="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/88 via-black/45 to-transparent {cell.hero
            ? 'px-3 pb-2.5 pt-12'
            : cell.compact
              ? 'px-2 pb-1.5 pt-8'
              : 'px-2.5 pb-2 pt-9'}"
        >
          <div class="flex items-end justify-between gap-2">
            <div class="min-w-0">
              <div
                class="truncate font-semibold tracking-tight leading-snug {cell.hero
                  ? 'text-[13px]'
                  : cell.compact
                    ? 'text-[10.5px]'
                    : 'text-[11px]'} {inStack.has(id) ? 'text-[#8ac2ff]' : 'text-white'}"
              >
                <HalftoneText text={l.name} staggerMs={65} />
              </div>
              {#if !cell.compact}
                <div class="line-clamp-2 text-[9.5px] leading-snug text-white/70 mt-0.5">
                  <HalftoneText text={l.hint} staggerMs={26} />
                </div>
              {/if}
            </div>
            {#if cell.hero}
              <span
                class="shrink-0 text-[10px] font-medium text-white/0 transition-all duration-300 group-hover:translate-x-0.5 group-hover:text-white/90"
              >
                →
              </span>
            {/if}
          </div>
        </div>
      </button>
    {/each}
  </div>
{:else}
  <div class="space-y-2">
    <div class="flex flex-wrap gap-1">
      {#each categories as c (c)}
        <button
          type="button"
          onclick={() => (activeCat = c)}
          class="rounded-none px-1.5 py-0.5 text-[10px] cursor-pointer border {activeCat === c
            ? 'border-[#4a4a4a] bg-[#383838] text-white'
            : 'border-transparent text-[#9a9a9a] hover:text-white'}"
        >
          {CATEGORY_META[c].label}
        </button>
      {/each}
      <button
        type="button"
        onclick={() => (activeCat = 'studio')}
        class="rounded-none px-1.5 py-0.5 text-[10px] cursor-pointer border {activeCat === 'studio'
          ? 'border-[#4a4a4a] bg-[#383838] text-white'
          : 'border-transparent text-[#9a9a9a] hover:text-white'}"
      >
        Studio
      </button>
    </div>
    <div class="ou-items grid grid-cols-2 gap-1.5">
      {#if activeCat === 'studio'}
        {#each [...PANELS, ...UTILS] as item (item.id)}
          <button
            type="button"
            onclick={() => open(item.id)}
            class="rounded-none border border-[#353535] bg-[#1e1e1e] px-2 py-1.5 text-left hover:border-[#4a4a4a] hover:bg-[#2a2a2a] cursor-pointer"
          >
            <div class="truncate text-[11px] text-[#e4e4e4]">{item.name}</div>
            <div class="truncate text-[9px] text-[#8a8a8a]">{item.hint}</div>
          </button>
        {/each}
      {:else}
        {#each FILTER_LIST.filter((d) => d.category === activeCat) as d (d.id)}
          <button
            type="button"
            onclick={() => open(d.id)}
            title={d.summary}
            class="rounded-none border px-2 py-1.5 text-left cursor-pointer transition-colors {inStack.has(d.id)
              ? 'border-[#2680eb]/70 bg-[#2680eb]/12'
              : 'border-[#353535] bg-[#1e1e1e] hover:border-[#4a4a4a] hover:bg-[#2a2a2a]'}"
          >
            <div class="truncate text-[11px] text-[#e4e4e4]">{d.name}</div>
            <div class="truncate text-[9px] text-[#8a8a8a]">{d.summary}</div>
          </button>
        {/each}
      {/if}
    </div>
  </div>
{/if}
