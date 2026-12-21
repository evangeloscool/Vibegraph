<script lang="ts">
  /**
   * The mask brush (Select tool, Brush). Paints into the selected mask, whatever made it, or
   * starts a new one. Alt (or Erase) paints out. [ and ] change the size.
   */
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio } from '../../studio.svelte';
  import type { BrushStroke } from '../../local/localAdjustments';
  import { deselect, displayToContent } from '../../selection/classicSelect';
  import { commitStroke } from '../../selection/masks';

  let svgEl = $state<SVGSVGElement | null>(null);
  let cursor = $state<[number, number] | null>(null);
  let pts = $state<[number, number][]>([]);
  let erasing = $state(false);
  let pressure: number[] = [];
  let pen = false;
  let painting = $state(false);

  const radius = $derived(
    studio.localBrush.size * Math.min(studio.contentRect.w * STAGE_W, studio.contentRect.h * STAGE_H),
  );

  const toStage = (e: PointerEvent): [number, number] => {
    const r = svgEl!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * STAGE_W, ((e.clientY - r.top) / r.height) * STAGE_H];
  };

  function down(e: PointerEvent) {
    if (e.button !== 0 || !studio.hasImage) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      svgEl?.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    erasing = studio.localBrush.erase || e.altKey;
    pen = e.pointerType === 'pen' && studio.penPressure !== 'off';
    pressure = [e.pressure || 0.5];
    pts = [toStage(e)];
    painting = true;
  }

  function move(e: PointerEvent) {
    const p = toStage(e);
    cursor = p;
    if (!painting) return;
    const last = pts[pts.length - 1];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 1) return;
    pts.push(p);
    pressure.push(e.pressure || 0.5);
  }

  function up() {
    if (!painting) return;
    painting = false;
    const { size, feather, flow } = studio.localBrush;
    const mapped = pts.map((p) => displayToContent([p])[0]);
    const keep = mapped.map((p, i) => ({ p, k: pressure[i] })).filter((x) => x.p);
    pts = [];
    if (!keep.length) return;
    const stroke: BrushStroke = { erase: erasing, size, feather, flow, points: keep.flatMap((x) => x.p) };
    if (pen) {
      stroke.pressure = keep.map((x) => x.k);
      stroke.pressureUse = studio.penPressure as 'both' | 'size' | 'opacity';
    }
    commitStroke(stroke);
  }

  function onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (e.key !== 'Escape') return;
    if (painting) {
      painting = false;
      pts = [];
    } else deselect();
  }

  const d = $derived(
    pts.length ? `M${pts.map((p) => p.join(',')).join(' L')}${pts.length === 1 ? ` l0.01,0` : ''}` : '',
  );
</script>

<svelte:window onkeydown={onKey} />

<svg
  bind:this={svgEl}
  viewBox="0 0 {STAGE_W} {STAGE_H}"
  preserveAspectRatio="none"
  role="application"
  aria-label="Mask brush"
  class="absolute inset-0 z-20 h-full w-full cursor-crosshair"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onpointerleave={() => (cursor = null)}
>
  {#if d}
    <path
      {d}
      fill="none"
      stroke={erasing ? '#111' : studio.overlayColor}
      stroke-opacity={Math.max(0.25, studio.overlayOpacity / 100)}
      stroke-width={radius * 2}
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  {/if}
  {#if cursor}
    <g fill="none" class="pointer-events-none">
      <circle cx={cursor[0]} cy={cursor[1]} r={radius} stroke="rgba(0,0,0,0.6)" stroke-width="2.5" />
      <circle
        cx={cursor[0]}
        cy={cursor[1]}
        r={radius}
        stroke={studio.localBrush.erase || (erasing && painting) ? '#fca5a5' : '#fff'}
        stroke-width="1"
      />
      <circle
        cx={cursor[0]}
        cy={cursor[1]}
        r={radius * (1 - studio.localBrush.feather / 100)}
        stroke="rgba(255,255,255,0.4)"
        stroke-width="1"
        stroke-dasharray="3 3"
      />
    </g>
  {/if}
</svg>
