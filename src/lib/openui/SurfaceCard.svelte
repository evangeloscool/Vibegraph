<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({ surface: z.string().optional() });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio, defaultLayerTransform } from '../studio.svelte';
  import { renderSurfaceTextLayer, type SurfaceQuad } from '../text/surfaceText';
  import { locateSurfaceQuadWithVision } from '../ai/visionLocate';
  import ScrubValue from '../components/controls/ScrubValue.svelte';
  let { props }: ComponentRenderProps<typeof schema> = $props();
  let target = $state('');
  let caption = $state('');
  let ink = $state('#242124');
  let file = $state<File>();
  let picker: HTMLInputElement;
  let working = $state(false);
  let texture = $state(2);
  let available = $derived(studio.hasGeminiConfigured || studio.hasLlmConfigured);
  async function place(auto: boolean) {
    const photo = studio.uploadedImageUrl;
    if (!photo || working) return;
    working = true;
    studio.projectionJobs++;
    try {
      let graphicImageUrl: string | undefined;
      const text = file?.name || caption.trim();
      let ratio = 3;
      if (file) {
        const bitmap = await createImageBitmap(file);
        ratio = bitmap.width / bitmap.height;
        const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        graphicImageUrl = canvas.toDataURL();
      }
      if (photo !== studio.uploadedImageUrl) return;
      const plane = auto
        ? await locateSurfaceQuadWithVision(target.trim() || props.surface || 'largest flat surface')
        : null;
      const aspect = studio.imageDimensions.width / Math.max(1, studio.imageDimensions.height);
      const w = Math.min(0.32, (0.32 * ratio) / aspect),
        h = (w * aspect) / ratio;
      const quad: SurfaceQuad = plane
        ? { tl: plane.tl, tr: plane.tr, br: plane.br, bl: plane.bl }
        : { tl: [0.5 - w, 0.5 - h], tr: [0.5 + w, 0.5 - h], br: [0.5 + w, 0.5 + h], bl: [0.5 - w, 0.5 + h] };
      const surfaceText = { text, graphicImageUrl, quad, color: ink, displaceStrength: texture };
      const result = await renderSurfaceTextLayer({ ...surfaceText, sourceImageUrl: photo, shadingTransfer: 0.42 });
      if (photo !== studio.uploadedImageUrl) return;
      if (!result) throw new Error('Empty projection');
      studio.addLayer(
        {
          ...result,
          kind: 'cutout',
          name: text,
          maskDataUrl: null,
          maskEnabled: false,
          transform: defaultLayerTransform(),
          visible: true,
          opacity: 100,
          blendMode: 'source-over',
          surfaceText,
        },
        'Place on surface',
      );
      studio.activeTool = 'move';
      studio.showToast(
        auto && !plane ? 'Surface unclear. Drag corners to align manually.' : 'Drag any corner to adjust perspective.',
        'info',
        3200,
      );
    } catch {
      studio.showToast('Could not place this layer. Try a smaller PNG or JPEG.', 'error', 3000);
    } finally {
      studio.projectionJobs--;
      working = false;
    }
  }
</script>

<fieldset
  disabled={working || studio.isStreamingUI || studio.isRunningModel || studio.isSegmenting}
  class="min-w-0 space-y-3 pt-1 text-[11px] text-[#e2e2ea]"
>
  <div class="space-y-1.5">
    <div class="flex items-center justify-between gap-2">
      <span class="text-[10.5px] font-medium text-[#9e9ea8]">Artwork</span>
      {#if file}
        <button
          type="button"
          onclick={() => {
            file = undefined;
            if (picker) picker.value = '';
          }}
          class="text-[10px] text-[#7ab8ff] hover:text-white transition-colors cursor-pointer"
        >
          Use text instead
        </button>
      {/if}
    </div>
    <input
      bind:this={picker}
      type="file"
      accept="image/png,image/jpeg,image/webp"
      class="sr-only"
      onchange={(e) => (file = e.currentTarget.files?.[0])}
    />
    <button
      type="button"
      onclick={() => picker?.click()}
      class="flex w-full items-center justify-between gap-2 rounded-none bg-[#1c1c22] px-2.5 py-2 text-left text-[11px] transition-colors hover:bg-[#23232b] cursor-pointer"
    >
      <span class="truncate {file ? 'text-white' : 'text-[#7e7e8c]'}">
        {file ? file.name : 'Choose image, logo, or artwork…'}
      </span>
      <span class="shrink-0 text-[10px] text-[#9cc8ff]">Browse</span>
    </button>
  </div>

  {#if !file}
    <div class="flex items-center gap-1.5">
      <input
        class="min-w-0 flex-1 rounded-none bg-[#1c1c22] px-2.5 py-1.5 text-[11px] text-white placeholder-[#626270] focus:bg-[#23232b] outline-none transition-colors"
        placeholder="Or enter text…"
        aria-label="Surface text"
        bind:value={caption}
      />
      <label
        class="relative flex h-[30px] w-[30px] shrink-0 cursor-pointer items-center justify-center rounded-none bg-[#1c1c22] hover:bg-[#23232b] transition-colors"
        title="Ink colour"
      >
        <span class="h-4 w-4 rounded-none" style="background: {ink};"></span>
        <input type="color" aria-label="Ink colour" bind:value={ink} class="sr-only" />
      </label>
    </div>
  {/if}

  <div class="space-y-1">
    <div class="flex items-center justify-between gap-2 text-[10.5px]">
      <span class="text-white/80">Surface texture</span>
      <ScrubValue value={texture} min={0} max={10} step={1} onchange={(next) => (texture = next)} />
    </div>
    <div class="relative flex items-center h-2.5">
      <div class="pointer-events-none absolute inset-x-0 h-[2px] rounded-full bg-white/20 overflow-hidden">
        <div class="absolute top-0 bottom-0 left-0 bg-white/85" style="width: {(texture / 10) * 100}%;"></div>
      </div>
      <input class="surface-range relative z-10 w-full" type="range" min="0" max="10" step="1" bind:value={texture} />
    </div>
  </div>

  {#if available}
    <div class="space-y-1">
      <span class="block text-[10.5px] font-medium text-[#9e9ea8]">Target surface</span>
      <input
        class="w-full rounded-none bg-[#1c1c22] px-2.5 py-1.5 text-[11px] text-white placeholder-[#626270] focus:bg-[#23232b] outline-none transition-colors"
        aria-label="Target surface"
        placeholder={props.surface || 'wall, floor or sign…'}
        bind:value={target}
      />
    </div>
  {/if}

  <div class="flex gap-1.5 pt-1">
    <button
      type="button"
      class="flex-1 rounded-none bg-[#1c1c22] px-2.5 py-2 text-[11px] font-medium text-[#d4d4de] hover:bg-[#25252e] hover:text-white disabled:opacity-35 disabled:hover:bg-[#1c1c22] transition-colors cursor-pointer"
      disabled={!file && !caption.trim()}
      onclick={() => place(false)}
    >
      Place manually
    </button>
    {#if available}
      <button
        type="button"
        class="flex-1 rounded-none bg-[#2680eb]/22 px-2.5 py-2 text-[11px] font-medium text-[#9cc8ff] hover:bg-[#2680eb]/34 hover:text-white disabled:opacity-35 disabled:hover:bg-[#2680eb]/22 transition-colors cursor-pointer"
        disabled={!file && !caption.trim()}
        onclick={() => place(true)}
      >
        Align with AI
      </button>
    {/if}
  </div>

  {#if working}
    <p role="status" class="text-[10.5px] text-[#9cc8ff]">Projecting layer…</p>
  {/if}
</fieldset>

<style>
  .surface-range {
    -webkit-appearance: none;
    appearance: none;
    background: transparent;
    cursor: pointer;
    height: 10px;
  }
  .surface-range::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 8px;
    height: 8px;
    border-radius: 9999px;
    background: #ffffff;
    box-shadow: 0 0 6px rgba(0, 0, 0, 0.7);
  }
  .surface-range::-moz-range-thumb {
    width: 8px;
    height: 8px;
    border: none;
    border-radius: 9999px;
    background: #ffffff;
    box-shadow: 0 0 6px rgba(0, 0, 0, 0.7);
  }
</style>
