<script lang="ts">
  /**
   * Liquify brush. While a stroke is going, it warps a copy of the canvas live (only the part
   * the stroke touched); on release the stroke joins the photo's liquify field and the real
   * render takes over. [ and ] change the brush size.
   */
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio } from '../../studio.svelte';
  import { photoSpace } from '../../canvas/photoSpace.svelte';
  import {
    applyDab,
    composeFields,
    emptyField,
    isEmptyField,
    warpPixels,
    type LiquifyField,
  } from '../../retouch/liquify';

  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let hover = $state<{ x: number; y: number } | null>(null);
  let cr = $derived(studio.contentRect);
  let aspect = $derived((cr.w * STAGE_W) / Math.max(1e-6, cr.h * STAGE_H));
  const space = photoSpace();

  let stroke: LiquifyField | null = null;
  let base: ImageData | null = null;
  let last: [number, number] | null = null;
  let holdTimer: ReturnType<typeof setInterval> | null = null;
  let reverse = false;
  let dirty = { u0: 1, v0: 1, u1: 0, v1: 0 };
  let raf = 0;
  let live = $state(false);

  const stagePt = (e: PointerEvent) => space.pointer(e, canvasEl!);
  const toPhoto = space.fromStage;
  /** Brush radius as a fraction of the photo width (size is in screen-stage pixels). */
  let radius = $derived(studio.liquifyTool.size / 2 / Math.max(1, cr.w * STAGE_W));

  /** Restore / smooth change the photo's field itself (live, through the real render). */
  const onField = () => studio.liquifyTool.mode === 'restore' || studio.liquifyTool.mode === 'smooth';

  function dab(u: number, v: number, du = 0, dv = 0) {
    if (!stroke) return;
    const t = studio.liquifyTool;
    if (onField()) {
      if (studio.liquify)
        studio.liquify = applyDab(studio.liquify, { mode: t.mode, u, v, radius, strength: t.strength / 100 }, aspect);
      return;
    }
    stroke = applyDab(stroke, { mode: t.mode, u, v, radius, strength: t.strength / 100, du, dv, reverse }, aspect);
    const rv = radius * aspect;
    dirty = {
      u0: Math.min(dirty.u0, u - radius * 1.6),
      v0: Math.min(dirty.v0, v - rv * 1.6),
      u1: Math.max(dirty.u1, u + radius * 1.6),
      v1: Math.max(dirty.v1, v + rv * 1.6),
    };
    if (!raf) raf = requestAnimationFrame(paint);
  }

  /** Live preview: the canvas copy, warped by this stroke, inside the photo area. */
  function paint() {
    raf = 0;
    if (!live || !stroke || !base || !canvasEl) return;
    const ctx = canvasEl.getContext('2d')!;
    const x = Math.round(cr.x * STAGE_W),
      y = Math.round(cr.y * STAGE_H);
    const w = Math.max(2, Math.round(cr.w * STAGE_W)),
      h = Math.max(2, Math.round(cr.h * STAGE_H));
    const out = new ImageData(w, h);
    warpPixels(base.data, out.data, w, h, stroke, {
      x0: dirty.u0 * w,
      y0: dirty.v0 * h,
      x1: dirty.u1 * w + 1,
      y1: dirty.v1 * h + 1,
    });
    ctx.putImageData(out, x, y);
  }

  function down(e: PointerEvent) {
    if (e.button !== 0 || !canvasEl) return;
    e.preventDefault();
    try {
      canvasEl.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    stroke = emptyField(aspect);
    reverse = e.altKey;
    dirty = { u0: 1, v0: 1, u1: 0, v1: 0 };
    // live preview only when the view is not rotated / cropped (the canvas then maps 1:1)
    live = space.identity && !onField();
    if (live) {
      const main = document.querySelector<HTMLCanvasElement>('canvas[data-main-canvas]');
      const x = Math.round(cr.x * STAGE_W),
        y = Math.round(cr.y * STAGE_H);
      const w = Math.max(2, Math.round(cr.w * STAGE_W)),
        h = Math.max(2, Math.round(cr.h * STAGE_H));
      base = main?.getContext('2d')?.getImageData(x, y, w, h) ?? null;
      const ctx = canvasEl.getContext('2d')!;
      ctx.clearRect(0, 0, STAGE_W, STAGE_H);
      if (base) ctx.putImageData(base, x, y);
      else live = false;
    }
    const p = toPhoto(stagePt(e));
    last = p;
    if (studio.liquifyTool.mode !== 'push') {
      dab(p[0], p[1]);
      // pucker / bloat / twirl keep working while the button is held still
      holdTimer = setInterval(() => last && dab(last[0], last[1]), 40);
    }
  }

  function move(e: PointerEvent) {
    const sp = stagePt(e);
    hover = { x: sp[0], y: sp[1] };
    if (!stroke || !last) return;
    const p = toPhoto(sp);
    const du = p[0] - last[0],
      dv = p[1] - last[1];
    const step = radius * 0.25;
    const dist = Math.hypot(du, dv / aspect);
    if (dist < step * 0.2) return;
    const n = Math.max(1, Math.ceil(dist / step));
    for (let i = 1; i <= n; i++) {
      const u = last[0] + (du * i) / n,
        v = last[1] + (dv * i) / n;
      if (studio.liquifyTool.mode === 'push') dab(u, v, du / n, dv / n);
      else dab(u, v);
    }
    last = p;
  }

  function up() {
    if (holdTimer) clearInterval(holdTimer);
    holdTimer = null;
    if (!stroke) return;
    const s = stroke;
    stroke = null;
    last = null;
    const label = {
      push: 'Liquify push',
      twirl: 'Liquify twirl',
      pucker: 'Liquify pucker',
      bloat: 'Liquify bloat',
      smooth: 'Liquify smooth',
      restore: 'Liquify restore',
    }[studio.liquifyTool.mode];
    if (!onField()) {
      // the stroke ran on what is showing (already liquified): put it on top of the field
      const cur = studio.liquify;
      studio.liquify = cur ? composeFields(cur, s) : s;
    }
    if (studio.liquify && isEmptyField(studio.liquify)) studio.liquify = null;
    studio.pushSnapshot(label);
    // keep the preview up until the real render has drawn
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!stroke && canvasEl) canvasEl.getContext('2d')!.clearRect(0, 0, STAGE_W, STAGE_H);
        live = false;
      }),
    );
  }

  function onKey(e: KeyboardEvent) {
    const tg = e.target as HTMLElement | null;
    if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.isContentEditable)) return;
    if (e.key === '[') studio.liquifyTool.size = Math.max(10, Math.round(studio.liquifyTool.size / 1.2));
    else if (e.key === ']') studio.liquifyTool.size = Math.min(600, Math.round(studio.liquifyTool.size * 1.2));
  }
</script>

<svelte:window onkeydown={onKey} />

<canvas
  bind:this={canvasEl}
  width={STAGE_W}
  height={STAGE_H}
  class="absolute inset-0 z-[21] h-full w-full cursor-none touch-none"
  aria-label="Liquify"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onpointerleave={() => (hover = null)}
></canvas>
{#if hover}
  <svg
    viewBox="0 0 {STAGE_W} {STAGE_H}"
    preserveAspectRatio="none"
    class="pointer-events-none absolute inset-0 z-[22] h-full w-full"
    aria-hidden="true"
  >
    <ellipse
      cx={hover.x}
      cy={hover.y}
      rx={studio.liquifyTool.size / 2}
      ry={studio.liquifyTool.size / 2}
      fill="none"
      stroke="#000"
      stroke-width="2.5"
      vector-effect="non-scaling-stroke"
      opacity="0.6"
    />
    <ellipse
      cx={hover.x}
      cy={hover.y}
      rx={studio.liquifyTool.size / 2}
      ry={studio.liquifyTool.size / 2}
      fill="none"
      stroke="#fff"
      stroke-width="1"
      vector-effect="non-scaling-stroke"
    />
    <circle cx={hover.x} cy={hover.y} r="1.5" fill="#fff" />
  </svg>
{/if}
