<script lang="ts">
  /**
   * Gradient and paint bucket tools.
   *  - Gradient: drag across the photo. Re-aims the active gradient fill layer, or makes a new one
   *    (foreground → background colour, or → transparent), limited to the selection if there is one.
   *  - Paint bucket: click an area; a colour fill layer covers the similar colours there
   *    (tolerance, contiguous), and only inside the selection if there is one.
   * Both make fill layers, so the result stays editable in the Layers panel.
   */
  import { snapStage, clearSnapLines } from '../../canvas/snapping';
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio } from '../../studio.svelte';
  import { defaultFill } from '../../layers/layerStack';
  import {
    combine,
    displayToContent,
    magicWand,
    maskToUrl,
    objectMask,
    selectionMaskUrl,
  } from '../../selection/classicSelect';

  let svgEl = $state<SVGSVGElement | null>(null);
  let line = $state<{ a: [number, number]; b: [number, number] } | null>(null);
  let layerId: string | null = null;
  let busy = $state(false);

  function toStage(e: PointerEvent): [number, number] {
    const r = svgEl!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * STAGE_W, ((e.clientY - r.top) / r.height) * STAGE_H];
  }
  const content = (p: [number, number]) => displayToContent([p])[0] ?? null;

  async function down(e: PointerEvent) {
    if (e.button !== 0 || !studio.hasImage || busy) return;
    e.stopPropagation();
    e.preventDefault();
    const p = studio.activeTool === 'gradient' ? snapStage(toStage(e), e.ctrlKey) : toStage(e);
    const c = content(p);
    if (!c) return;
    if (studio.activeTool === 'bucket') return bucket(c);
    try {
      svgEl?.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    line = { a: p, b: p };
    const cur = studio.activeLayer;
    if (cur?.kind === 'fill' && cur.fill?.type === 'gradient') {
      layerId = cur.id;
    } else {
      const g = studio.gradientTool;
      const fill = {
        ...defaultFill('gradient', studio.fgColor, g.toTransparent ? studio.fgColor : studio.bgColor),
        gradient: g.kind,
        alpha2: g.toTransparent ? 0 : 1,
        x0: c[0],
        y0: c[1],
        x1: c[0],
        y1: c[1] + 0.001,
      };
      const mask = studio.selectedObject?.maskDataUrl ? selectionMaskUrl(studio.selectedObject) : null;
      layerId = studio.addFillLayer(fill, { maskDataUrl: mask, snapshot: false }).id;
    }
  }

  function move(e: PointerEvent) {
    if (!line || !layerId) return;
    let p = toStage(e);
    if (e.shiftKey) {
      // Shift: snap the direction to 45° steps
      const dx = p[0] - line.a[0];
      const dy = p[1] - line.a[1];
      const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      const d = Math.hypot(dx, dy);
      p = [line.a[0] + Math.cos(a) * d, line.a[1] + Math.sin(a) * d];
    } else p = snapStage(p, e.ctrlKey);
    line = { a: line.a, b: p };
    const a = content(line.a);
    const b = content(p);
    const l = studio.layers.find((x) => x.id === layerId);
    if (!a || !b || !l?.fill) return;
    studio.updateLayer(layerId, { fill: { ...l.fill, x0: a[0], y0: a[1], x1: b[0], y1: b[1] } });
  }

  function up() {
    clearSnapLines();
    if (!line) return;
    line = null;
    if (layerId) studio.pushSnapshot('Gradient');
    layerId = null;
  }

  async function bucket(c: [number, number]) {
    if (c[0] < 0 || c[1] < 0 || c[0] > 1 || c[1] > 1) return;
    busy = true;
    try {
      let m = await magicWand(c[0], c[1], studio.bucketTool.tolerance, studio.bucketTool.contiguous);
      const sel = studio.selectedObject;
      if (sel?.maskDataUrl) {
        const sm = objectMask(sel, m.w, m.h);
        if (sm) m = combine(sm, m, 'intersect');
      }
      if (!m.a.some((v) => v)) {
        studio.showToast('Nothing to fill there (outside the selection?)', 'info', 1600);
        return;
      }
      studio.addFillLayer(defaultFill('solid', studio.fgColor), {
        name: 'Paint bucket',
        maskDataUrl: maskToUrl(m),
        label: 'Paint bucket',
      });
    } finally {
      busy = false;
    }
  }
</script>

<svg
  bind:this={svgEl}
  viewBox="0 0 {STAGE_W} {STAGE_H}"
  preserveAspectRatio="none"
  role="application"
  aria-label={studio.activeTool === 'bucket' ? 'Paint bucket' : 'Gradient'}
  class="absolute inset-0 z-[19] h-full w-full {busy ? 'cursor-wait' : 'cursor-crosshair'}"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
>
  {#if line}
    <line
      x1={line.a[0]}
      y1={line.a[1]}
      x2={line.b[0]}
      y2={line.b[1]}
      stroke="#000"
      stroke-width="3"
      vector-effect="non-scaling-stroke"
    />
    <line
      x1={line.a[0]}
      y1={line.a[1]}
      x2={line.b[0]}
      y2={line.b[1]}
      stroke="#fff"
      stroke-width="1.4"
      vector-effect="non-scaling-stroke"
    />
    <circle cx={line.a[0]} cy={line.a[1]} r="4" fill="#fff" stroke="#000" />
    <circle cx={line.b[0]} cy={line.b[1]} r="4" fill="#000" stroke="#fff" />
  {/if}
</svg>
