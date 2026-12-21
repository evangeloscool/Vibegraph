<script lang="ts">
  import { photoSpace } from '../../canvas/photoSpace.svelte';
  import { currentViewGeometry } from '../../canvas/viewGeometry';
  import { previewFill, type GrabJob } from '../../grab/grabPreview';
  import { STAGE_W as W, STAGE_H as H } from '../../render/canvasEngine';
  import { makeCanvas } from '../../util/canvas';
  import { studio } from '../../studio.svelte';

  let { job, source }: { job: GrabJob; source: HTMLCanvasElement } = $props();
  const space = photoSpace();
  let stage: HTMLDivElement;
  let front: HTMLCanvasElement;
  let back: HTMLCanvasElement;
  let start: { id: number; x: number; y: number } | null = null;
  const moved = $derived(Math.abs(job.x) + Math.abs(job.y) > 0.00001);
  const position = $derived.by(() => {
    const b = job.preview?.box ?? studio.selectedObject?.box;
    if (!b) return null;
    const c = studio.contentRect;
    const left = (b.x - c.x) / c.w,
      top = (b.y - c.y) / c.h;
    const right = left + b.w / c.w,
      bottom = top + b.h / c.h;
    const points = [
      space.toStage(left, top),
      space.toStage(right, top),
      space.toStage(left, bottom),
      space.toStage(right, bottom),
    ];
    const xs = points.map((p) => p[0]),
      ys = points.map((p) => p[1]);
    const shifted = space.toStage(left + job.x, top + job.y);
    const dx = shifted[0] - points[0][0],
      dy = shifted[1] - points[0][1];
    return {
      dx,
      dy,
      x: Math.min(...xs) + dx,
      y: Math.min(...ys) + dy,
      w: Math.max(...xs) - Math.min(...xs),
      h: Math.max(...ys) - Math.min(...ys),
    };
  });

  // Rebuild only when the mask changes. Pointer motion only translates the top canvas.
  $effect(() => {
    const preview = job.preview;
    if (!preview || !moved || !front || !back) return;
    const { box: b, mask } = preview;
    const shape = makeCanvas(W, H);
    shape.getContext('2d')!.drawImage(mask, b.x * W, b.y * H, b.w * W, b.h * H);
    const fg = front.getContext('2d', { willReadFrequently: true })!;
    fg.globalCompositeOperation = 'source-over';
    fg.clearRect(0, 0, W, H);
    const view = currentViewGeometry();
    if (view.identity) fg.drawImage(shape, 0, 0);
    else view.drawWarped(fg, shape);
    const alpha = fg.getImageData(0, 0, W, H).data;
    fg.globalCompositeOperation = 'source-in';
    fg.drawImage(source, 0, 0);
    const bg = back.getContext('2d', { willReadFrequently: true })!;
    bg.clearRect(0, 0, W, H);
    bg.drawImage(source, 0, 0);
    const img = bg.getImageData(0, 0, W, H);
    previewFill(img.data, alpha, W, H);
    bg.putImageData(img, 0, 0);
  });

  function begin(e: PointerEvent) {
    if (!job.preview || e.button !== 0 || start) return;
    const [u, v] = space.pointerOnPhoto(e, stage);
    stage.setPointerCapture(e.pointerId);
    start = { id: e.pointerId, x: u - job.x, y: v - job.y };
    job.dragging = true;
  }
  function move(e: PointerEvent) {
    if (!start || start.id !== e.pointerId) return;
    const [u, v] = space.pointerOnPhoto(e, stage);
    job.x = Math.max(-1.2, Math.min(1.2, u - start.x));
    job.y = Math.max(-1.2, Math.min(1.2, v - start.y));
  }
  function release(e?: PointerEvent) {
    if (!start || (e && start.id !== e.pointerId)) return;
    start = null;
    job.dragging = false;
    job.onDrop?.();
    job.onDrop = null;
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      job.cancel();
    }
  }
</script>

<svelte:window onkeydowncapture={key} onblur={() => release()} />
<div
  bind:this={stage}
  role="presentation"
  class="absolute inset-0 z-[45] overflow-hidden touch-none"
  class:cursor-wait={!job.preview}
  onpointerdown={(e) => e.stopPropagation()}
  onpointermove={(e) => {
    e.stopPropagation();
    move(e);
  }}
  onpointerup={(e) => {
    e.stopPropagation();
    release(e);
  }}
  onpointercancel={release}
  onlostpointercapture={release}
>
  <canvas bind:this={back} width={W} height={H} class="absolute inset-0 h-full w-full" class:invisible={!moved}
  ></canvas>
  <canvas
    bind:this={front}
    width={W}
    height={H}
    class="absolute inset-0 h-full w-full"
    class:invisible={!moved}
    style:transform={'translate(' + (100 * (position?.dx ?? 0)) / W + '%,' + (100 * (position?.dy ?? 0)) / H + '%)'}
  ></canvas>
  {#if position}
    <div
      role="presentation"
      onpointerdown={begin}
      class="absolute border border-[#38bdf8] shadow-[0_0_0_1px_#0006]"
      class:cursor-move={!!job.preview}
      style:left={(position.x / W) * 100 + '%'}
      style:top={(position.y / H) * 100 + '%'}
      style:width={(position.w / W) * 100 + '%'}
      style:height={(position.h / H) * 100 + '%'}
    ></div>
  {/if}
  <div
    class="absolute left-1/2 top-2 -translate-x-1/2 flex items-center gap-2 bg-[#18181c] border border-[#39393f] text-[11px] text-white px-2 py-1 whitespace-nowrap"
  >
    <span class="h-2.5 w-2.5 rounded-full border border-[#2680eb] border-t-transparent motion-safe:animate-spin"></span>
    <span role="status">{job.message}{job.preview && !moved ? ' / Drag to move' : ''}</span>
    <button
      type="button"
      class="text-[#aaaab2] hover:text-white cursor-pointer"
      title="Cancel Magic Grab (Esc)"
      onclick={() => job.cancel()}
    >
      Cancel
    </button>
  </div>
</div>
