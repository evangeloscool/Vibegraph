<script module lang="ts">
  import { saveFile } from '../io/saveFile';

  import { z } from 'zod/v4';
  export const schema = z.object({
    title: z.string(),
    format: z.enum(['png', 'jpeg', 'webp', 'psd']).optional(),
    quality: z.number().optional(),
    scale: z.enum(['native', '4k', '2k', 'web']).optional(),
    aspect: z.enum(['keep', '4:5', '1:1', '16:9', '9:16']).optional(),
    note: z.string().optional(),
  });
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio } from '../studio.svelte';
  import { saveAsPsd } from '../io/psd';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  type Fmt = 'png' | 'jpeg' | 'webp' | 'psd';
  type Scale = 'native' | '4k' | '2k' | 'web';

  let format = $state<Fmt>(untrack(() => props.format ?? 'png'));
  let quality = $state<number>(untrack(() => props.quality ?? 92));
  let scale = $state<Scale>(untrack(() => props.scale ?? 'native'));
  let busy = $state(false);

  let baseW = $derived(
    Math.abs(studio.transform.rotation90) % 180 === 90
      ? Math.round(studio.imageDimensions.height * studio.transform.h)
      : Math.round(studio.imageDimensions.width * studio.transform.w),
  );
  let baseH = $derived(
    Math.abs(studio.transform.rotation90) % 180 === 90
      ? Math.round(studio.imageDimensions.width * studio.transform.w)
      : Math.round(studio.imageDimensions.height * studio.transform.h),
  );

  let estDims = $derived.by(() => {
    const cap = scale === '4k' ? 3840 : scale === '2k' ? 2048 : scale === 'web' ? 1600 : Infinity;
    const long = Math.max(1, baseW, baseH);
    const k = long > cap ? cap / long : 1;
    return { w: Math.max(1, Math.round(baseW * k)), h: Math.max(1, Math.round(baseH * k)) };
  });

  function applyAspect(ratio: '4:5' | '1:1' | '16:9' | '9:16') {
    studio.setCropAspect(ratio);
    // Preserve top mastheads (e.g. "VOGUE") and portrait heads when vertically cropping tall photos
    const hasTopText = studio.textLayers.some((t) => t.visible && t.y < 0.32);
    if (studio.transform.h < 0.99 && (ratio === '4:5' || hasTopText)) {
      studio.transform.y = hasTopText ? 0 : Math.min(studio.transform.y, 0.04);
    }
    studio.pushSnapshot(`Crop ${ratio}`);
    studio.showToast(`Framed to ${ratio}`, 'info', 1600);
  }

  async function download() {
    if (!studio.hasImage || busy || !studio.exportReady()) return;
    busy = true;
    try {
      if (format === 'psd') {
        await saveAsPsd();
        return;
      }
      const mime = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
      const scaleMode = scale;
      const res = studio.getNativeExportDataUrl?.({
        mime,
        quality: quality / 100,
        scaleMode,
      });
      if (!res?.dataUrl) {
        studio.showToast('Export failed', 'error', 2200);
        return;
      }
      const stem = (studio.documentName || 'vibegraph').replace(/\.[a-z0-9]+$/i, '');
      const ext = format === 'jpeg' ? 'jpg' : format;
      const saved = await saveFile(stem + '.' + ext, res.dataUrl);
      if (saved) studio.showToast('Exported ' + saved, 'success', 2000);
    } catch (e) {
      studio.showToast('Export failed: ' + String(e), 'error');
    } finally {
      busy = false;
    }
  }
</script>

<div class="space-y-2.5 rounded-none border border-[#282832] bg-[#18181d] p-2.5 text-[11px]">
  <div class="flex items-center justify-between gap-2">
    <span class="font-semibold text-[#ececf4]">{props.title}</span>
    <span class="font-mono text-[10px] tabular-nums text-[#8ab4f8]">
      {estDims.w} × {estDims.h} px
    </span>
  </div>

  {#if props.note}
    <p class="text-[10.5px] leading-snug text-[#9696a4]">{props.note}</p>
  {/if}

  {#if props.aspect && props.aspect !== 'keep'}
    <div
      class="flex items-center justify-between gap-2 rounded-none border border-[#2680eb]/35 bg-[#2680eb]/10 px-2 py-1"
    >
      <span class="text-[10.5px] text-[#b4d4ff]">Recommended frame: <strong>{props.aspect}</strong></span>
      <button
        type="button"
        onclick={() => applyAspect(props.aspect as '4:5' | '1:1' | '16:9' | '9:16')}
        class="rounded-none bg-[#2680eb] px-2 py-0.5 text-[10px] font-medium text-white hover:bg-[#3b8ff5] cursor-pointer"
      >
        Apply {props.aspect}
      </button>
    </div>
  {/if}

  <div class="space-y-1.5">
    <div class="flex items-center justify-between text-[10px] uppercase tracking-wider text-[#8e8e9c]">
      <span>Format</span>
    </div>
    <div class="grid grid-cols-4 gap-1">
      {#each ['png', 'jpeg', 'webp', 'psd'] as const as f (f)}
        <button
          type="button"
          onclick={() => (format = f)}
          class="rounded-none border py-1 text-[10.5px] font-mono uppercase transition-colors cursor-pointer {format ===
          f
            ? 'border-[#2680eb] bg-[#2680eb]/20 text-white font-medium'
            : 'border-[#2b2b34] bg-[#141418] text-[#9e9eac] hover:text-white'}"
        >
          {f === 'jpeg' ? 'JPG' : f}
        </button>
      {/each}
    </div>
  </div>

  {#if format === 'jpeg' || format === 'webp'}
    <div class="space-y-1">
      <div class="flex items-center justify-between text-[10.5px]">
        <span class="text-[#c8c8d4]">Quality</span>
        <span class="font-mono text-[10px] tabular-nums text-[#dcdce6]">{quality}%</span>
      </div>
      <input type="range" min="50" max="100" bind:value={quality} class="studio-range w-full" />
    </div>
  {/if}

  {#if format !== 'psd'}
    <div class="space-y-1.5">
      <div class="flex items-center justify-between text-[10px] uppercase tracking-wider text-[#8e8e9c]">
        <span>Resolution</span>
      </div>
      <div class="grid grid-cols-4 gap-1">
        {#each [['native', 'Native'], ['4k', '4K'], ['2k', '2K'], ['web', 'Web']] as const as [k, lbl] (k)}
          <button
            type="button"
            onclick={() => (scale = k)}
            class="rounded-none border py-1 text-[10.5px] transition-colors cursor-pointer {scale === k
              ? 'border-[#2680eb] bg-[#2680eb]/20 text-white font-medium'
              : 'border-[#2b2b34] bg-[#141418] text-[#9e9eac] hover:text-white'}"
          >
            {lbl}
          </button>
        {/each}
      </div>
    </div>
  {/if}

  <button
    type="button"
    disabled={!studio.hasImage || busy || !studio.exportReady()}
    onclick={() => void download()}
    class="w-full rounded-none bg-[#2680eb] py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#3b8ff5] disabled:opacity-45 cursor-pointer"
  >
    {busy ? 'Exporting…' : `Download ${format === 'jpeg' ? 'JPG' : format.toUpperCase()}`}
  </button>
</div>
