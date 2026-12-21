<script lang="ts">
  /**
   * On-canvas pins for the effect being edited (studio.activeEffectTool):
   *  - the effect's own position pin (lens flare, light leak, spotlight…), with a size ring and
   *    a direction knob when it has them;
   *  - line pins (tilt-shift focus line: move, turn, band width), direction dials (motion blur,
   *    emboss) and mirror lines;
   *  - its Placement spot / gradient: centre pin, size knob, angle knob.
   * Drag to change; one history step per drag.
   */
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio } from '../../studio.svelte';
  import { getFilterDef, resolveParams } from '../../effects/filters';
  import { placementOf } from '../../effects/_shared/placement';

  let svgEl = $state<SVGSVGElement | null>(null);
  let cr = $derived(studio.contentRect);
  let inst = $derived(studio.filters.find((f) => f.tool === studio.activeEffectTool && f.enabled));
  let def = $derived(inst ? getFilterDef(inst.tool) : undefined);
  let place = $derived(placementOf(inst?.place));

  const cw = $derived(cr.w * STAGE_W);
  const ch = $derived(cr.h * STAGE_H);
  const short = $derived(Math.min(cw, ch));
  const sx = (u: number) => cr.x * STAGE_W + u * cw;
  const sy = (v: number) => cr.y * STAGE_H + v * ch;

  type Kind =
    'h-pos' | 'h-size' | 'h-angle' | 'h-band' | 'h-len' | 'h-axis-v' | 'h-axis-h' | 'p-pos' | 'p-size' | 'p-angle';
  let drag = $state<Kind | null>(null);

  function norm(e: PointerEvent) {
    const r = svgEl!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * STAGE_W;
    const py = ((e.clientY - r.top) / r.height) * STAGE_H;
    return { px, py, u: (px - cr.x * STAGE_W) / cw, v: (py - cr.y * STAGE_H) / ch };
  }

  // Effect pin geometry
  let h = $derived.by(() => {
    const hd = def?.handle;
    if (!hd || !inst || !def) return null;
    if (hd.when && !hd.when(resolveParams(def, inst.params))) return null;
    const num = (k: string | undefined, d: number) => {
      if (!k) return d;
      const v = inst!.params[k];
      return typeof v === 'number' ? v : d;
    };
    const base = hd.sizeBase === 'long' ? Math.max(cw, ch) : short;
    const x = sx(num(hd.x, 50) / 100);
    const y = sy(num(hd.y, 50) / 100);
    const r = hd.size ? (num(hd.size, 30) / 100) * base : 0;
    const a = ((hd.angleUp ? -1 : 1) * num(hd.angle, 0) * Math.PI) / 180;
    const kind = hd.kind ?? 'point';
    // line: half band width across the line; dial: arrow length (param px = stage px in preview)
    const band = hd.band ? ((num(hd.band, 20) / 100) * ch) / 2 : 0;
    const len = hd.length ? Math.max(24, num(hd.length, 30) / 2) : 60;
    const axes = hd.axes ? hd.axes(resolveParams(def, inst.params)) : { v: false, h: false };
    return { x, y, r, a, base, kind, band, len, axes };
  });

  // Placement geometry
  let pg = $derived.by(() => {
    if (!inst || place.shape === 'all') return null;
    const x = sx(place.x);
    const y = sy(place.y);
    const a = (place.angle * Math.PI) / 180;
    const asp = Math.max(0.2, Math.min(5, place.aspect));
    const rx = place.size * short * (place.shape === 'radial' ? Math.sqrt(asp) : 1);
    const ry = (place.size * short) / Math.sqrt(asp);
    return { x, y, a, rx, ry };
  });

  function spec(key: string) {
    return def?.params.find((p) => p.key === key);
  }
  /** Screen angle (deg) → the param's range and convention. */
  function angleParam(key: string, deg: number) {
    const s = spec(key);
    if (!s || s.type !== 'number') return deg;
    let a = def?.handle?.angleUp ? -deg : deg;
    while (a > s.max) a -= 360;
    while (a < s.min) a += 360;
    // half-turn ranges (a line has no direction): fold by 180°
    if (s.max - s.min <= 180) {
      while (a > s.max) a -= 180;
      while (a < s.min) a += 180;
    }
    return a;
  }
  function setParam(key: string | undefined, value: number) {
    if (!key || !def) return;
    const s = spec(key);
    if (!s || s.type !== 'number') return;
    studio.updateToolParams(def.id, { [key]: Math.round(Math.max(s.min, Math.min(s.max, value)) * 10) / 10 });
  }

  function down(e: PointerEvent, kind: Kind) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag = kind;
  }
  function move(e: PointerEvent) {
    if (!drag || !def || !inst) return;
    const { px, py, u, v } = norm(e);
    const hd = def.handle;
    if (drag === 'h-pos' && hd) {
      setParam(hd.x, u * 100);
      setParam(hd.y, v * 100);
    } else if (drag === 'h-size' && hd && h) {
      setParam(hd.size, (Math.hypot(px - h.x, py - h.y) / h.base) * 100);
    } else if (drag === 'h-angle' && hd?.angle && h) {
      setParam(hd.angle, angleParam(hd.angle, (Math.atan2(py - h.y, px - h.x) * 180) / Math.PI));
    } else if (drag === 'h-band' && hd?.band && h) {
      // distance across the line → full band width as % of the height
      const d = Math.abs((px - h.x) * -Math.sin(h.a) + (py - h.y) * Math.cos(h.a));
      setParam(hd.band, ((2 * d) / ch) * 100);
    } else if (drag === 'h-len' && hd && h) {
      if (hd.angle) setParam(hd.angle, angleParam(hd.angle, (Math.atan2(py - h.y, px - h.x) * 180) / Math.PI));
      if (hd.length) setParam(hd.length, Math.hypot(px - h.x, py - h.y) * 2);
    } else if (drag === 'h-axis-v' && hd) {
      setParam(hd.x, u * 100);
    } else if (drag === 'h-axis-h' && hd) {
      setParam(hd.y, v * 100);
    } else if (drag === 'p-pos') {
      studio.updateTool(def.id, { place: { ...place, x: u, y: v } });
    } else if (drag === 'p-size' && pg) {
      const d = Math.hypot(px - pg.x, py - pg.y);
      const asp = place.shape === 'radial' ? Math.sqrt(Math.max(0.2, Math.min(5, place.aspect))) : 1;
      studio.updateTool(def.id, { place: { ...place, size: Math.max(0.02, Math.min(1.5, d / asp / short)) } });
    } else if (drag === 'p-angle' && pg) {
      const ang = (Math.atan2(py - pg.y, px - pg.x) * 180) / Math.PI;
      studio.updateTool(def.id, { place: { ...place, angle: Math.round(ang) } });
    }
  }
  function up() {
    if (drag && def) studio.commitTool(def.id);
    drag = null;
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === 'Escape' && studio.activeEffectTool && !(e.target instanceof HTMLInputElement))
      studio.activeEffectTool = null;
  }}
/>

{#if inst && (h || pg)}
  <svg
    bind:this={svgEl}
    viewBox="0 0 {STAGE_W} {STAGE_H}"
    class="absolute inset-0 w-full h-full z-[15] pointer-events-none"
    role="presentation"
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
  >
    {#if pg}
      {#if place.shape === 'radial'}
        <ellipse
          cx={pg.x}
          cy={pg.y}
          rx={pg.rx}
          ry={pg.ry}
          transform="rotate({place.angle} {pg.x} {pg.y})"
          class="ring"
        />
        <ellipse
          cx={pg.x}
          cy={pg.y}
          rx={pg.rx * (1 - place.feather / 100)}
          ry={pg.ry * (1 - place.feather / 100)}
          transform="rotate({place.angle} {pg.x} {pg.y})"
          class="ring dash"
        />
      {:else}
        {@const nx = -Math.sin(pg.a)}
        {@const ny = Math.cos(pg.a)}
        {@const L = Math.hypot(STAGE_W, STAGE_H)}
        {#each [-0.5, 0.5] as f (f)}
          {@const ox = Math.cos(pg.a) * pg.rx * (place.feather / 100) * f}
          {@const oy = Math.sin(pg.a) * pg.rx * (place.feather / 100) * f}
          <line
            x1={pg.x + ox - nx * L}
            y1={pg.y + oy - ny * L}
            x2={pg.x + ox + nx * L}
            y2={pg.y + oy + ny * L}
            class="ring {f < 0 ? '' : 'dash'}"
          />
        {/each}
      {/if}
      <!-- size knob along the angle, angle knob opposite -->
      {@const kx = pg.x + Math.cos(pg.a) * pg.rx}
      {@const ky = pg.y + Math.sin(pg.a) * pg.rx}
      {@const ax = pg.x - Math.cos(pg.a) * Math.max(40, pg.rx * 0.6)}
      {@const ay = pg.y - Math.sin(pg.a) * Math.max(40, pg.rx * 0.6)}
      <line x1={ax} y1={ay} x2={kx} y2={ky} class="ring thin" />
      <circle
        cx={kx}
        cy={ky}
        r="7"
        class="knob"
        role="slider"
        aria-valuenow={place.size}
        aria-label="Placement size"
        tabindex="-1"
        onpointerdown={(e) => down(e, 'p-size')}
      />
      <circle
        cx={ax}
        cy={ay}
        r="6"
        class="knob angle"
        role="slider"
        aria-valuenow={place.angle}
        aria-label="Placement angle"
        tabindex="-1"
        onpointerdown={(e) => down(e, 'p-angle')}
      />
      <circle
        cx={pg.x}
        cy={pg.y}
        r="9"
        class="pin place"
        role="button"
        aria-label="Move placement"
        tabindex="-1"
        onpointerdown={(e) => down(e, 'p-pos')}
      />
    {/if}

    {#if h && h.kind === 'line'}
      {@const L = Math.hypot(STAGE_W, STAGE_H)}
      {@const dx = Math.cos(h.a)}
      {@const dy = Math.sin(h.a)}
      {@const nx = -dy}
      {@const ny = dx}
      <line x1={h.x - dx * L} y1={h.y - dy * L} x2={h.x + dx * L} y2={h.y + dy * L} class="ring warm" />
      {#if h.band > 0}
        {#each [-1, 1] as sgn (sgn)}
          <line
            x1={h.x + nx * h.band * sgn - dx * L}
            y1={h.y + ny * h.band * sgn - dy * L}
            x2={h.x + nx * h.band * sgn + dx * L}
            y2={h.y + ny * h.band * sgn + dy * L}
            class="ring dash"
          />
        {/each}
        <circle
          cx={h.x + nx * h.band}
          cy={h.y + ny * h.band}
          r="7"
          class="knob warm"
          role="slider"
          aria-valuenow={h.band}
          aria-label="Sharp band width"
          tabindex="-1"
          onpointerdown={(e) => down(e, 'h-band')}
        />
      {/if}
      {#if def?.handle?.angle}
        {@const k = Math.min(cw, ch) * 0.35}
        <circle
          cx={h.x + dx * k}
          cy={h.y + dy * k}
          r="6"
          class="knob angle warm"
          role="slider"
          aria-valuenow={h.a}
          aria-label="Turn the line"
          tabindex="-1"
          onpointerdown={(e) => down(e, 'h-angle')}
        />
      {/if}
      <circle
        cx={h.x}
        cy={h.y}
        r="10"
        class="pin warm"
        role="button"
        aria-label="Move the line"
        tabindex="-1"
        onpointerdown={(e) => down(e, 'h-pos')}
      />
      <circle cx={h.x} cy={h.y} r="3" class="dot" />
    {:else if h && h.kind === 'dial'}
      {@const ex = h.x + Math.cos(h.a) * h.len}
      {@const ey = h.y + Math.sin(h.a) * h.len}
      <circle cx={h.x} cy={h.y} r={h.len} class="ring thin" />
      <line
        x1={h.x - Math.cos(h.a) * (def?.handle?.length ? h.len : 0)}
        y1={h.y - Math.sin(h.a) * (def?.handle?.length ? h.len : 0)}
        x2={ex}
        y2={ey}
        class="ring warm"
      />
      <!-- arrow head -->
      <path
        d="M{ex},{ey} L{ex - Math.cos(h.a - 0.45) * 12},{ey - Math.sin(h.a - 0.45) * 12} M{ex},{ey} L{ex -
          Math.cos(h.a + 0.45) * 12},{ey - Math.sin(h.a + 0.45) * 12}"
        class="ring warm"
      />
      <circle
        cx={ex}
        cy={ey}
        r="8"
        class="knob angle warm"
        role="slider"
        aria-valuenow={h.a}
        aria-label="{def?.name} direction"
        tabindex="-1"
        onpointerdown={(e) => down(e, 'h-len')}
      />
      <circle cx={h.x} cy={h.y} r="3" class="dot" />
    {:else if h && h.kind === 'axis'}
      {#if h.axes.v}
        <line x1={h.x} y1={sy(0)} x2={h.x} y2={sy(1)} class="ring warm" />
        <line
          x1={h.x}
          y1={sy(0)}
          x2={h.x}
          y2={sy(1)}
          class="hit"
          role="slider"
          aria-valuenow={h.x}
          aria-label="Move the mirror line"
          tabindex="-1"
          style="cursor: ew-resize"
          onpointerdown={(e) => down(e, 'h-axis-v')}
        />
        <circle
          cx={h.x}
          cy={sy(h.axes.h ? 0.25 : 0.5)}
          r="9"
          class="pin warm"
          role="button"
          aria-label="Move the mirror line"
          tabindex="-1"
          style="cursor: ew-resize"
          onpointerdown={(e) => down(e, 'h-axis-v')}
        />
      {/if}
      {#if h.axes.h}
        <line x1={sx(0)} y1={h.y} x2={sx(1)} y2={h.y} class="ring warm" />
        <line
          x1={sx(0)}
          y1={h.y}
          x2={sx(1)}
          y2={h.y}
          class="hit"
          role="slider"
          aria-valuenow={h.y}
          aria-label="Move the mirror line"
          tabindex="-1"
          style="cursor: ns-resize"
          onpointerdown={(e) => down(e, 'h-axis-h')}
        />
        <circle
          cx={sx(h.axes.v ? 0.25 : 0.5)}
          cy={h.y}
          r="9"
          class="pin warm"
          role="button"
          aria-label="Move the mirror line"
          tabindex="-1"
          style="cursor: ns-resize"
          onpointerdown={(e) => down(e, 'h-axis-h')}
        />
      {/if}
    {:else if h}
      {#if h.r > 0}
        <circle cx={h.x} cy={h.y} r={h.r} class="ring warm" />
        <circle
          cx={h.x + Math.cos(h.a) * h.r}
          cy={h.y + Math.sin(h.a) * h.r}
          r="7"
          class="knob warm"
          role="slider"
          aria-valuenow={h.r}
          aria-label="Effect size"
          tabindex="-1"
          onpointerdown={(e) => down(e, 'h-size')}
        />
      {/if}
      {#if def?.handle?.angle}
        {@const L = Math.max(60, h.r * 0.55)}
        <line
          x1={h.x}
          y1={h.y}
          x2={h.x + Math.cos(h.a) * L}
          y2={h.y + Math.sin(h.a) * L}
          class="ring warm"
          marker-end=""
        />
        <circle
          cx={h.x + Math.cos(h.a) * L}
          cy={h.y + Math.sin(h.a) * L}
          r="6"
          class="knob angle warm"
          role="slider"
          aria-valuenow={h.a}
          aria-label="Effect direction"
          tabindex="-1"
          onpointerdown={(e) => down(e, 'h-angle')}
        />
      {/if}
      {#if def?.handle?.x && def?.handle?.y}
        <circle
          cx={h.x}
          cy={h.y}
          r="10"
          class="pin warm"
          role="button"
          aria-label="Move {def?.name}"
          tabindex="-1"
          onpointerdown={(e) => down(e, 'h-pos')}
        />
      {/if}
      <circle cx={h.x} cy={h.y} r="3" class="dot" />
    {/if}
  </svg>
{/if}

<style>
  .ring {
    fill: none;
    stroke: rgba(255, 255, 255, 0.75);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
    filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.7));
  }
  .ring.dash {
    stroke-dasharray: 5 5;
    stroke: rgba(255, 255, 255, 0.5);
  }
  .ring.thin {
    stroke-width: 1;
    stroke: rgba(255, 255, 255, 0.4);
  }
  .ring.warm {
    stroke: rgba(255, 200, 120, 0.85);
  }
  .pin,
  .knob {
    pointer-events: auto;
    cursor: grab;
    fill: rgba(20, 24, 30, 0.75);
    stroke: #fff;
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
  }
  .pin:active,
  .knob:active {
    cursor: grabbing;
  }
  .pin.place {
    fill: rgba(38, 128, 235, 0.55);
  }
  .warm {
    stroke: #ffc878;
  }
  .knob.angle {
    fill: rgba(255, 255, 255, 0.85);
  }
  .hit {
    pointer-events: stroke;
    stroke: transparent;
    stroke-width: 14;
    vector-effect: non-scaling-stroke;
  }
  .dot {
    fill: #ffc878;
    pointer-events: none;
  }
</style>
