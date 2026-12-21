<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    showAutoTone: z.boolean().optional(),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio } from '../studio.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();
  let histCanvas: HTMLCanvasElement;

  $effect(() => {
    const h = studio.histogram;
    if (!h || !histCanvas) return;
    const ctx = histCanvas.getContext('2d');
    if (!ctx) return;

    const W = histCanvas.width;
    const H = histCanvas.height;
    ctx.clearRect(0, 0, W, H);

    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const gx = (W / 4) * i;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, H);
      ctx.stroke();
    }

    const drawChannel = (bins: Uint32Array, fill: string, stroke: string) => {
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * W;
        const norm = Math.min(1, bins[i] / Math.max(1, h.maxCount));
        const y = H - norm * (H - 4);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    ctx.globalCompositeOperation = 'screen';
    drawChannel(h.r, 'rgba(239, 68, 68, 0.28)', 'rgba(239, 68, 68, 0.72)');
    drawChannel(h.g, 'rgba(34, 197, 94, 0.28)', 'rgba(34, 197, 94, 0.72)');
    drawChannel(h.b, 'rgba(59, 130, 246, 0.28)', 'rgba(59, 130, 246, 0.72)');
    ctx.globalCompositeOperation = 'source-over';
    drawChannel(h.luma, 'rgba(235, 235, 235, 0.14)', 'rgba(235, 235, 235, 0.55)');
  });
</script>

<div class="rounded-none border border-[#22222a] bg-[#161619] overflow-hidden">
  <div class="flex items-center justify-between gap-2 bg-[#1a1a1f] px-2.5 py-1.5 border-b border-[#22222a]">
    <span class="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[#c8c8d2]">Histogram</span>
    {#if props.showAutoTone !== false}
      <button
        type="button"
        onclick={() => studio.runAutoTone?.()}
        class="rounded-none border border-[#2c2c34] bg-[#141417] px-2 py-0.5 text-[10px] font-medium text-[#c4c4d0] transition-colors hover:border-[#2680eb] hover:text-white cursor-pointer"
      >
        Auto Tone
      </button>
    {/if}
  </div>

  <div class="p-2.5 space-y-2">
    <canvas
      bind:this={histCanvas}
      width={280}
      height={68}
      class="w-full h-[68px] rounded-none bg-[#101013] border border-[#22222a] block"
    ></canvas>

    {#if studio.histogram}
      <div class="grid grid-cols-3 gap-1.5 text-[10px] font-mono tabular-nums">
        <div class="rounded-none bg-[#111114] px-2 py-1 border border-[#22222a] flex justify-between">
          <span class="text-[#6e6e7a]">Mean</span>
          <span class="text-[#dcdce4]">{studio.histogram.mean.toFixed(0)}</span>
        </div>
        <div class="rounded-none bg-[#111114] px-2 py-1 border border-[#22222a] flex justify-between">
          <span class="text-[#6e6e7a]">Med</span>
          <span class="text-[#dcdce4]">{studio.histogram.median}</span>
        </div>
        <div class="rounded-none bg-[#111114] px-2 py-1 border border-[#22222a] flex justify-between">
          <span class="text-[#6e6e7a]">Std</span>
          <span class="text-[#dcdce4]">{studio.histogram.stdDev.toFixed(0)}</span>
        </div>
      </div>
      {#if studio.histogram.clippedShadowsPct > 5 || studio.histogram.clippedHighlightsPct > 5}
        <div class="flex items-center justify-between text-[10px] font-mono tabular-nums text-[#7ab8ff]">
          <span>Clip Sh: {studio.histogram.clippedShadowsPct.toFixed(1)}%</span>
          <span>Clip Hi: {studio.histogram.clippedHighlightsPct.toFixed(1)}%</span>
        </div>
      {/if}
    {/if}
  </div>
</div>
