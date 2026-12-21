<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    defaultChannel: z.enum(['rgb', 'r', 'g', 'b']).optional(),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio, type CurveChannel } from '../studio.svelte';
  import { buildCurveLut } from '../render/canvasEngine';

  let { props }: ComponentRenderProps<typeof schema> = $props();
  let channel = $state<CurveChannel>('rgb');
  let draggingIdx = $state<number | null>(null);
  let svgEl: SVGSVGElement;

  $effect(() => {
    if (props.defaultChannel) channel = props.defaultChannel;
  });

  const channelColors: Record<CurveChannel, string> = {
    rgb: '#e8e8e8',
    r: '#ef4444',
    g: '#22c55e',
    b: '#3b82f6',
  };

  let points = $derived(studio.curves[channel]);

  let curvePath = $derived.by(() => {
    const lut = buildCurveLut(points);
    const cmds: string[] = [];
    for (let i = 0; i < 256; i += 4) {
      const sx = (i / 255) * 200;
      const sy = (1 - lut[i] / 255) * 200;
      cmds.push(`${i === 0 ? 'M' : 'L'}${sx.toFixed(1)},${sy.toFixed(1)}`);
    }
    const lastY = (1 - lut[255] / 255) * 200;
    cmds.push(`L200,${lastY.toFixed(1)}`);
    return cmds.join(' ');
  });

  let histPath = $derived.by(() => {
    const h = studio.histogram;
    if (!h) return '';
    const bins = channel === 'rgb' ? h.luma : h[channel];
    const parts = ['M0,200'];
    for (let i = 0; i < 256; i += 4) {
      const x = (i / 255) * 200;
      const y = 200 - Math.min(1, bins[i] / Math.max(1, h.maxCount)) * 185;
      parts.push(`L${x.toFixed(1)},${y.toFixed(1)}`);
    }
    parts.push('L200,200 Z');
    return parts.join(' ');
  });

  function clientToNorm(clientX: number, clientY: number) {
    const rect = svgEl.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    return { x, y };
  }

  function onSvgPointerDown(e: PointerEvent) {
    const { x, y } = clientToNorm(e.clientX, e.clientY);
    const pts = studio.curves[channel];

    let hit = -1;
    let bestDist = 0.075;
    for (let i = 0; i < pts.length; i++) {
      const dist = Math.hypot(pts[i].x - x, pts[i].y - y);
      if (dist < bestDist) {
        bestDist = dist;
        hit = i;
      }
    }

    if (hit >= 0) {
      draggingIdx = hit;
    } else if (pts.length < 10) {
      const next = [...pts, { x, y }].sort((a, b) => a.x - b.x);
      studio.curves[channel] = next;
      draggingIdx = next.findIndex((p) => p.x === x && p.y === y);
    }
    svgEl.setPointerCapture(e.pointerId);
  }

  function onSvgPointerMove(e: PointerEvent) {
    if (draggingIdx === null) return;
    const { x, y } = clientToNorm(e.clientX, e.clientY);
    const pts = [...studio.curves[channel]];
    const idx = draggingIdx;
    if (idx === 0) {
      pts[0] = { x: 0, y };
    } else if (idx === pts.length - 1) {
      pts[idx] = { x: 1, y };
    } else {
      const minX = pts[idx - 1].x + 0.03;
      const maxX = pts[idx + 1].x - 0.03;
      pts[idx] = { x: Math.max(minX, Math.min(maxX, x)), y };
    }
    studio.curves[channel] = pts;
  }

  function onSvgPointerUp() {
    if (draggingIdx !== null) {
      draggingIdx = null;
      studio.pushSnapshot(`Curve (${channel.toUpperCase()})`);
    }
  }

  function removePoint(index: number) {
    const pts = studio.curves[channel];
    if (index === 0 || index === pts.length - 1) return;
    studio.curves[channel] = pts.filter((_, i) => i !== index);
    studio.pushSnapshot(`Curve (${channel.toUpperCase()})`);
  }
</script>

<div class="space-y-2">
  <div class="flex items-center justify-between gap-2">
    <div class="inline-flex rounded-none border border-[#383838] bg-[#1a1a1a] p-0.5">
      {#each [['rgb', 'RGB'], ['r', 'Red'], ['g', 'Green'], ['b', 'Blue']] as const as [id, label]}
        <button
          type="button"
          onclick={() => (channel = id)}
          class="rounded-none px-2 py-0.5 text-[10px] font-medium cursor-pointer transition-colors {channel === id
            ? 'bg-[#363636] text-white'
            : 'text-[#8e8e8e] hover:text-[#d0d0d0]'}"
        >
          {label}
        </button>
      {/each}
    </div>
    <button
      type="button"
      onclick={() => {
        studio.curves[channel] = [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ];
        studio.pushSnapshot('Reset Curve');
      }}
      class="text-[10px] text-[#8e8e8e] hover:text-white cursor-pointer"
    >
      Reset
    </button>
  </div>

  <svg
    bind:this={svgEl}
    viewBox="0 0 200 200"
    role="application"
    aria-label="Interactive tone curves editor"
    onpointerdown={onSvgPointerDown}
    onpointermove={onSvgPointerMove}
    onpointerup={onSvgPointerUp}
    class="w-full aspect-square max-h-[196px] rounded-none border border-[#343434] bg-[#171717] select-none touch-none cursor-crosshair"
  >
    {#each [50, 100, 150] as pos}
      <line x1={pos} y1="0" x2={pos} y2="200" stroke="rgba(255,255,255,0.06)" stroke-width="1" />
      <line x1="0" y1={pos} x2="200" y2={pos} stroke="rgba(255,255,255,0.06)" stroke-width="1" />
    {/each}
    <line x1="0" y1="200" x2="200" y2="0" stroke="rgba(255,255,255,0.12)" stroke-dasharray="3,3" />

    {#if histPath}
      <path d={histPath} fill={channelColors[channel]} fill-opacity="0.14" />
    {/if}

    <path d={curvePath} fill="none" stroke={channelColors[channel]} stroke-width="2" />

    {#each points as pt, i}
      <circle
        role="button"
        tabindex="0"
        aria-label={`Curve point ${i + 1}`}
        cx={pt.x * 200}
        cy={(1 - pt.y) * 200}
        r={draggingIdx === i ? 5.5 : 4.2}
        fill="#161616"
        stroke={channelColors[channel]}
        stroke-width="2"
        ondblclick={() => removePoint(i)}
      />
    {/each}
  </svg>

  <div class="flex flex-wrap gap-1">
    {#each [['linear', 'Linear'], ['s-curve', 'S-Curve'], ['matte', 'Matte'], ['high-key', 'High Key'], ['cross', 'Cross']] as const as [id, label]}
      <button
        type="button"
        onclick={() => studio.applyCurvePreset(id)}
        class="rounded-none border border-[#363636] bg-[#1d1d1d] px-2 py-0.5 text-[10px] text-[#bdbdbd] hover:border-[#2680eb] hover:text-white cursor-pointer"
      >
        {label}
      </button>
    {/each}
  </div>
</div>
