<script lang="ts">
  /**
   * Rulers (Ctrl+R) along the top and left of the canvas area, in photo pixels from the photo's
   * top-left corner. They follow zoom and pan. Drag from a ruler onto the photo to make a guide
   * (top ruler: horizontal, left ruler: vertical); drop it off the photo to cancel.
   */
  import { studio } from '../../studio.svelte';

  const T = 18; // ruler thickness, px
  let host = $state<HTMLDivElement | null>(null);
  let topC = $state<HTMLCanvasElement | null>(null);
  let leftC = $state<HTMLCanvasElement | null>(null);
  let mouse = $state<{ x: number; y: number } | null>(null);
  let tick = $state(0);

  /** Where the photo is on screen, relative to the rulers' host. */
  function photoBox() {
    const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-main-canvas]');
    if (!canvas || !host) return null;
    const c = canvas.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    const cr = studio.contentRect;
    return {
      x: c.left - h.left + cr.x * c.width,
      y: c.top - h.top + cr.y * c.height,
      w: cr.w * c.width,
      h: cr.h * c.height,
      hostLeft: h.left,
      hostTop: h.top,
    };
  }

  const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000];

  function drawRuler(cv: HTMLCanvasElement, horizontal: boolean) {
    const b = photoBox();
    const len = horizontal ? cv.clientWidth : cv.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    const W = horizontal ? len : T,
      H = horizontal ? T : len;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    }
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#1e1e20';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#2f2f33';
    if (horizontal) ctx.fillRect(0, T - 1, W, 1);
    else ctx.fillRect(T - 1, 0, 1, H);
    if (!b) return;
    const imgPx = horizontal
      ? studio.imageDimensions.width * studio.transform.w
      : studio.imageDimensions.height * studio.transform.h;
    // each ruler canvas starts after the corner square, so its own 0 is T px into the host
    const origin = (horizontal ? b.x : b.y) - T;
    const scrPerPx = (horizontal ? b.w : b.h) / Math.max(1, imgPx);
    const step = STEPS.find((s) => s * scrPerPx >= 56) ?? STEPS[STEPS.length - 1];
    const minor = step / (step % 5 === 0 || step === 1 ? 5 : 4);
    ctx.strokeStyle = '#5a5a60';
    ctx.fillStyle = '#9a9aa2';
    ctx.font = '9px ui-monospace, monospace';
    ctx.lineWidth = 1;
    const first = Math.floor(-origin / scrPerPx / minor) * minor;
    const last = (len - origin) / scrPerPx;
    ctx.beginPath();
    for (let v = first; v <= last; v += minor) {
      const p = Math.round(origin + v * scrPerPx) + 0.5;
      const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
      const tl = major ? T - 2 : T * 0.3;
      if (horizontal) {
        ctx.moveTo(p, T - 1);
        ctx.lineTo(p, T - 1 - tl);
      } else {
        ctx.moveTo(T - 1, p);
        ctx.lineTo(T - 1 - tl, p);
      }
      if (major) {
        const label = String(Math.round(v));
        if (horizontal) ctx.fillText(label, p + 2, 9);
        else {
          ctx.save();
          ctx.translate(9, p + 2);
          ctx.rotate(Math.PI / 2);
          ctx.fillText(label, 0, 0);
          ctx.restore();
        }
      }
    }
    ctx.stroke();
    // photo extent and pointer position
    ctx.fillStyle = 'rgba(38,128,235,0.18)';
    if (horizontal) ctx.fillRect(b.x - T, 0, b.w, 3);
    else ctx.fillRect(0, b.y - T, 3, b.h);
    if (mouse) {
      ctx.fillStyle = '#38bdf8';
      if (horizontal) ctx.fillRect(Math.round(mouse.x - T), 0, 1, T);
      else ctx.fillRect(0, Math.round(mouse.y - T), T, 1);
    }
  }

  let raf = 0;
  function redraw() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (topC) drawRuler(topC, true);
      if (leftC) drawRuler(leftC, false);
    });
  }
  $effect(() => {
    void studio.zoom;
    void studio.panX;
    void studio.panY;
    void studio.contentRect;
    void studio.imageDimensions;
    void studio.transform;
    void mouse;
    void tick;
    redraw();
  });
  $effect(() => {
    if (!host) return;
    const ro = new ResizeObserver(() => tick++);
    ro.observe(host);
    // the canvas can settle a moment after zoom transitions
    const iv = setInterval(() => tick++, 500);
    return () => {
      ro.disconnect();
      clearInterval(iv);
    };
  });

  // ---- making guides ----
  let making: { id: string; axis: 'x' | 'y' } | null = null;
  function photoPos(e: PointerEvent, axis: 'x' | 'y') {
    const b = photoBox();
    if (!b) return 0;
    return axis === 'x' ? (e.clientX - b.hostLeft - b.x) / b.w : (e.clientY - b.hostTop - b.y) / b.h;
  }
  /** Rounds to whole photo pixels. */
  function px(pos: number, axis: 'x' | 'y') {
    const n = axis === 'x' ? studio.imageDimensions.width : studio.imageDimensions.height;
    return Math.round(pos * n) / n;
  }
  function startGuide(e: PointerEvent, axis: 'x' | 'y') {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    making = { id: studio.addGuide(axis, -1).id, axis };
  }
  function dragGuide(e: PointerEvent) {
    onMouse(e);
    if (!making) return;
    studio.moveGuide(making.id, px(photoPos(e, making.axis), making.axis));
    const raw = photoPos(e, making.axis);
    hiddenWhileOutside = raw < 0 || raw > 1;
  }
  let hiddenWhileOutside = $state(false);
  function endGuide(e: PointerEvent) {
    if (!making) return;
    const raw = photoPos(e, making.axis);
    if (raw < -0.002 || raw > 1.002) studio.removeGuide(making.id);
    making = null;
    hiddenWhileOutside = false;
  }
  function onMouse(e: PointerEvent) {
    if (!host) return;
    const h = host.getBoundingClientRect();
    mouse = { x: e.clientX - h.left, y: e.clientY - h.top };
  }
</script>

<svelte:window onpointermove={onMouse} />

<div bind:this={host} class="pointer-events-none absolute inset-0 z-[20]" aria-hidden={!studio.showRulers}>
  <canvas
    bind:this={topC}
    class="pointer-events-auto absolute top-0 cursor-row-resize"
    style="left: {T}px; right: 0; height: {T}px; width: calc(100% - {T}px)"
    title="Drag down onto the photo to add a horizontal guide"
    onpointerdown={(e) => startGuide(e, 'y')}
    onpointermove={dragGuide}
    onpointerup={endGuide}
    onpointercancel={endGuide}
  ></canvas>
  <canvas
    bind:this={leftC}
    class="pointer-events-auto absolute left-0 cursor-col-resize"
    style="top: {T}px; bottom: 0; width: {T}px; height: calc(100% - {T}px)"
    title="Drag right onto the photo to add a vertical guide"
    onpointerdown={(e) => startGuide(e, 'x')}
    onpointermove={dragGuide}
    onpointerup={endGuide}
    onpointercancel={endGuide}
  ></canvas>
  <button
    type="button"
    class="pointer-events-auto absolute left-0 top-0 flex items-center justify-center border-b border-r border-[#2f2f33] bg-[#1e1e20] text-[8px] text-[#7a7a80] hover:text-white cursor-pointer"
    style="width: {T}px; height: {T}px"
    title="Rulers are in pixels · click to hide (Ctrl+R)"
    onclick={() => studio.setRulers(false)}
  >
    px
  </button>
  {#if hiddenWhileOutside}
    <div class="absolute left-1/2 top-6 -translate-x-1/2 rounded-none bg-black/70 px-2 py-0.5 text-[10px] text-white">
      Drop on the photo to add the guide
    </div>
  {/if}
</div>
