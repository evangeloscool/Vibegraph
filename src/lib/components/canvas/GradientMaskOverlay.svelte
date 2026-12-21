<script lang="ts">
  /**
   * Gradient masks on the canvas (Select tool, Linear / Radial).
   * Drag on the photo to draw one; drag a gradient mask's pins to reshape or move it.
   * Shift adds, Alt subtracts, Shift+Alt intersects, like every other selection tool.
   */
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { currentViewGeometry } from '../../canvas/viewGeometry';
  import { studio } from '../../studio.svelte';
  import type { MaskGradient } from '../../selection/sceneObjects';
  import { displayToContent, pickSelectOp, type SelectOp } from '../../selection/classicSelect';
  import { commitGradient, gradientCanvas, maskGradient, updateGradient } from '../../selection/masks';

  type Pin = 'p0' | 'p1' | 'center' | 'rx' | 'ry';

  let svgEl = $state<SVGSVGElement | null>(null);
  let tint = $state<HTMLCanvasElement | null>(null);
  let draft = $state<MaskGradient | null>(null);
  let drag: {
    pin: Pin | null;
    u: number;
    v: number;
    orig: MaskGradient | null;
    op: SelectOp;
    id: string | null;
  } | null = null;

  const kind = $derived(studio.selectShape === 'radial' ? 'radial' : 'linear');
  const saved = $derived(maskGradient(studio.selectedObject));
  const g = $derived(draft ?? saved);
  const cr = $derived(studio.contentRect);

  function at(e: PointerEvent): { u: number; v: number } | null {
    const r = svgEl!.getBoundingClientRect();
    const p = displayToContent([
      [((e.clientX - r.left) / r.width) * STAGE_W, ((e.clientY - r.top) / r.height) * STAGE_H],
    ])[0];
    return p ? { u: p[0], v: p[1] } : null;
  }

  /** Photo 0–1 → where it is on screen, through lens / rotate / flip. */
  function show(u: number, v: number) {
    const geo = currentViewGeometry();
    const x = (cr.x + u * cr.w) * STAGE_W;
    const y = (cr.y + v * cr.h) * STAGE_H;
    const p = geo.identity ? [x, y] : geo.toDisplay(x, y);
    return { x: p[0], y: p[1] };
  }

  function down(e: PointerEvent, pin: Pin | null) {
    if (e.button !== 0 || !studio.hasImage) return;
    const p = at(e);
    if (!p) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      svgEl?.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    drag = { pin, ...p, orig: pin && saved ? { ...saved } : null, op: pickSelectOp(e), id: studio.selectedObjectId };
  }

  function move(e: PointerEvent) {
    if (!drag) return;
    const p = at(e);
    if (!p) return;
    const o = drag.orig;
    const du = p.u - drag.u;
    const dv = p.v - drag.v;
    if (!o) {
      draft =
        kind === 'linear'
          ? { kind, x0: drag.u, y0: drag.v, x1: p.u, y1: p.v }
          : {
              kind,
              cx: drag.u,
              cy: drag.v,
              rx: Math.max(0.01, Math.abs(du)),
              ry: Math.max(0.01, Math.abs(dv)),
              feather: 60,
            };
    } else if (o.kind === 'linear') {
      const a = drag.pin !== 'p1';
      const b = drag.pin !== 'p0';
      draft = {
        ...o,
        x0: o.x0 + (a ? du : 0),
        y0: o.y0 + (a ? dv : 0),
        x1: o.x1 + (b ? du : 0),
        y1: o.y1 + (b ? dv : 0),
      };
    } else if (drag.pin === 'center') draft = { ...o, cx: o.cx + du, cy: o.cy + dv };
    else if (drag.pin === 'rx') draft = { ...o, rx: Math.max(0.01, Math.abs(p.u - o.cx)) };
    else draft = { ...o, ry: Math.max(0.01, Math.abs(p.v - o.cy)) };
  }

  function up() {
    const d = drag;
    const next = draft;
    drag = null;
    draft = null;
    if (!d || !next) return;
    if (d.orig) return d.id ? updateGradient(d.id, next, 'Edit gradient mask') : undefined;
    // a plain click is not a gradient
    const size = next.kind === 'linear' ? Math.hypot(next.x1 - next.x0, next.y1 - next.y0) : Math.max(next.rx, next.ry);
    if (size > 0.015) commitGradient(next, d.op);
  }

  // While dragging, show the coverage being drawn (the canvas draws the finished mask)
  $effect(() => {
    const c = tint;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, STAGE_W, STAGE_H);
    if (!draft) return;
    const w = Math.max(1, Math.round(cr.w * STAGE_W));
    const h = Math.max(1, Math.round(cr.h * STAGE_H));
    const src = document.createElement('canvas');
    src.width = STAGE_W;
    src.height = STAGE_H;
    const s = src.getContext('2d', { willReadFrequently: true })!;
    s.drawImage(gradientCanvas(draft, w, h), Math.round(cr.x * STAGE_W), Math.round(cr.y * STAGE_H));
    s.globalCompositeOperation = 'source-in';
    s.fillStyle = studio.overlayColor;
    s.fillRect(0, 0, STAGE_W, STAGE_H);
    const geo = currentViewGeometry();
    if (geo.identity) ctx.drawImage(src, 0, 0);
    else geo.drawWarped(ctx, src);
  });

  const lin = $derived.by(() => {
    if (g?.kind !== 'linear') return null;
    const a = show(g.x0, g.y0);
    const b = show(g.x1, g.y1);
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = (-(b.y - a.y) / len) * 2000;
    const ny = ((b.x - a.x) / len) * 2000;
    const line = (p: { x: number; y: number }) => `M${p.x - nx},${p.y - ny} L${p.x + nx},${p.y + ny}`;
    return { a, b, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, la: line(a), lb: line(b) };
  });

  const rad = $derived.by(() => {
    if (g?.kind !== 'radial') return null;
    const ring = (k: number) =>
      Array.from({ length: 72 }, (_, i) => {
        const t = (i / 72) * Math.PI * 2;
        const p = show(g.cx + Math.cos(t) * g.rx * k, g.cy + Math.sin(t) * g.ry * k);
        return `${i ? 'L' : 'M'}${p.x},${p.y}`;
      }).join(' ') + ' Z';
    return {
      c: show(g.cx, g.cy),
      x: show(g.cx + g.rx, g.cy),
      y: show(g.cx, g.cy + g.ry),
      outer: ring(1),
      inner: ring(Math.max(0, 1 - g.feather / 100)),
    };
  });
</script>

<canvas
  bind:this={tint}
  width={STAGE_W}
  height={STAGE_H}
  style:opacity={studio.overlayOpacity / 100}
  class="pointer-events-none absolute inset-0 z-10 h-full w-full"
></canvas>

<svg
  bind:this={svgEl}
  viewBox="0 0 {STAGE_W} {STAGE_H}"
  preserveAspectRatio="none"
  role="application"
  aria-label="{kind === 'linear' ? 'Linear' : 'Radial'} gradient mask"
  class="absolute inset-0 z-20 h-full w-full cursor-crosshair"
  onpointerdown={(e) => down(e, null)}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
>
  {#if lin}
    <g fill="none" stroke-linecap="round">
      <path d={lin.la} stroke="rgba(0,0,0,0.6)" stroke-width="3" />
      <path d={lin.la} stroke="#fff" stroke-width="1.2" />
      <path d={lin.lb} stroke="rgba(0,0,0,0.6)" stroke-width="3" />
      <path d={lin.lb} stroke="#fff" stroke-width="1.2" stroke-dasharray="7 4" />
    </g>
    <circle cx={lin.a.x} cy={lin.a.y} r="6" class="pin" role="presentation" onpointerdown={(e) => down(e, 'p0')} />
    <circle cx={lin.b.x} cy={lin.b.y} r="6" class="pin" role="presentation" onpointerdown={(e) => down(e, 'p1')} />
    <circle
      cx={lin.mid.x}
      cy={lin.mid.y}
      r="7.5"
      class="pin center"
      role="presentation"
      onpointerdown={(e) => down(e, 'center')}
    />
  {:else if rad}
    <g fill="none">
      <path d={rad.outer} stroke="rgba(0,0,0,0.6)" stroke-width="3" />
      <path d={rad.outer} stroke="#fff" stroke-width="1.2" />
      <path d={rad.inner} stroke="rgba(255,255,255,0.55)" stroke-width="1" stroke-dasharray="5 5" />
    </g>
    <circle
      cx={rad.c.x}
      cy={rad.c.y}
      r="7.5"
      class="pin center"
      role="presentation"
      onpointerdown={(e) => down(e, 'center')}
    />
    <circle cx={rad.x.x} cy={rad.x.y} r="5.5" class="pin" role="presentation" onpointerdown={(e) => down(e, 'rx')} />
    <circle cx={rad.y.x} cy={rad.y.y} r="5.5" class="pin" role="presentation" onpointerdown={(e) => down(e, 'ry')} />
  {/if}
</svg>

<style>
  .pin {
    fill: #fff;
    stroke: rgba(0, 0, 0, 0.7);
    stroke-width: 1.5;
    cursor: grab;
  }
  .pin.center {
    fill: #fff3b0;
    cursor: move;
  }
</style>
