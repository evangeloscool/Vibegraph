<script lang="ts">
  /**
   * Retouch on the canvas.
   *  - Heal / Clone: click a blemish (or drag along a hair, wire, crease): a spot with an automatic source.
   *  - Brushes (dodge, burn, sponge, smudge, blur, sharpen, eraser) paint straight onto the photo,
   *    shown live while painting. Red eye: click each eye.
   *  - Pen pressure changes size and/or opacity (studio.penPressure).
   *  - Alt+click first to choose the source yourself (Photoshop habit).
   *  - Drag a spot to move it, drag its dashed source circle to copy from elsewhere.
   *  - Delete removes the selected spot; [ and ] change the size.
   */
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio } from '../../studio.svelte';
  import { findSource, hasSource, isBrushMode, MODE_LABEL, type RetouchSpot } from '../../retouch/retouch';
  import { photoSpace } from '../../canvas/photoSpace.svelte';

  let svgEl = $state<SVGSVGElement | null>(null);
  let cursor = $state<{ x: number; y: number } | null>(null);
  let drawing = $state<number[] | null>(null);

  type Drag =
    | { kind: 'paint' }
    | { kind: 'brush'; id: string }
    | { kind: 'move'; id: string; u0: number; v0: number; orig: RetouchSpot; moved: boolean }
    | { kind: 'source'; id: string; u0: number; v0: number; orig: RetouchSpot; moved: boolean };
  let drag = $state<Drag | null>(null);

  let cr = $derived(studio.contentRect);
  // Spots live on the photo as opened; lens / rotate / flip move where they show on screen
  const space = photoSpace();
  const disp = space.toStage;
  const minSidePx = $derived(Math.min(cr.w * STAGE_W, cr.h * STAGE_H));
  const rPx = (radius: number) => radius * minSidePx;

  function toNorm(e: PointerEvent) {
    const [px, py] = space.pointer(e, svgEl!);
    const [u, v] = space.fromStage([px, py]);
    return { u, v, px, py };
  }

  /** Pen pressure of this event (null for mouse / touch, or when turned off). */
  function pressureOf(e: PointerEvent): number | null {
    if (e.pointerType !== 'pen' || studio.penPressure === 'off') return null;
    return e.pressure > 0 ? e.pressure : 0.5;
  }
  let drawingPressure: number[] | null = null;

  // Live brush strokes: the stroke is in the spot list while painting (no history step yet)
  let liveRaf = 0;
  let livePoints: number[] = [];
  let livePressure: number[] | null = null;
  function pushLive(id: string) {
    if (liveRaf) return;
    liveRaf = requestAnimationFrame(() => {
      liveRaf = 0;
      studio.retouchSpots = studio.retouchSpots.map((s) =>
        s.id === id ? { ...s, points: [...livePoints], ...(livePressure ? { pressure: [...livePressure] } : {}) } : s,
      );
    });
  }
  const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

  // Small copy of the photo for picking sources
  let pixels: { url: string; w: number; h: number; data: Uint8ClampedArray } | null = null;
  async function photoPixels() {
    const url = studio.uploadedImageUrl!;
    if (pixels?.url === url) return pixels;
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = 1024 / Math.max(img.naturalWidth, img.naturalHeight);
    const w = Math.max(8, Math.round(img.naturalWidth * k));
    const h = Math.max(8, Math.round(img.naturalHeight * k));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(img, 0, 0, w, h);
    pixels = { url, w, h, data: x.getImageData(0, 0, w, h).data };
    return pixels;
  }

  function hitSpot(px: number, py: number, which: 'dest' | 'source'): RetouchSpot | null {
    for (let i = studio.retouchSpots.length - 1; i >= 0; i--) {
      const s = studio.retouchSpots[i];
      if (which === 'source' && s.id !== studio.activeRetouchId) continue;
      if (isBrushMode(s.mode)) continue;
      const r = Math.max(6, rPx(s.radius));
      const ou = which === 'source' ? s.dx : 0;
      const ov = which === 'source' ? s.dy : 0;
      for (let k = 0; k + 1 < s.points.length; k += 2) {
        const [qx, qy] = disp(s.points[k] + ou, s.points[k + 1] + ov);
        if (Math.hypot(qx - px, qy - py) <= r) return s;
      }
    }
    return null;
  }

  function down(e: PointerEvent) {
    if (e.button !== 0 || !studio.hasImage) return;
    e.stopPropagation();
    e.preventDefault();
    svgEl?.setPointerCapture?.(e.pointerId);
    const { u, v, px, py } = toNorm(e);
    if (u < 0 || v < 0 || u > 1 || v > 1) return;
    const b = studio.retouchBrush;
    if (b.mode === 'heal' && studio.selectedObjectId) {
      studio.selectedObjectId = null;
      studio.maskVersion++;
    }
    const p0 = pressureOf(e);
    if (isBrushMode(b.mode)) {
      const id = newId();
      livePoints = [u, v];
      livePressure = p0 === null ? null : [p0];
      studio.retouchSpots = [
        ...studio.retouchSpots,
        {
          id,
          mode: b.mode,
          points: [u, v],
          radius: b.size,
          feather: b.feather,
          opacity: b.opacity,
          dx: 0,
          dy: 0,
          ...(p0 === null ? {} : { pressure: [p0], pressureUse: studio.penPressure as 'both' | 'size' | 'opacity' }),
          ...(b.mode === 'dodge' || b.mode === 'burn' ? { range: b.range } : {}),
          ...(b.mode === 'sponge' ? { sponge: b.sponge } : {}),
        },
      ];
      studio.activeRetouchId = null;
      drag = { kind: 'brush', id };
      return;
    }
    if (e.altKey && hasSource(b.mode)) {
      studio.retouchSourcePin = { u, v };
      studio.showToast('Source set: now click or paint what to cover', 'info', 1600);
      return;
    }
    if (studio.showRetouchSpots) {
      const src = hitSpot(px, py, 'source');
      if (src) {
        drag = { kind: 'source', id: src.id, u0: u, v0: v, orig: { ...src }, moved: false };
        return;
      }
      const dst = hitSpot(px, py, 'dest');
      if (dst) {
        studio.activeRetouchId = dst.id;
        drag = { kind: 'move', id: dst.id, u0: u, v0: v, orig: { ...dst, points: [...dst.points] }, moved: false };
        return;
      }
    }
    drawing = [u, v];
    drawingPressure = p0 === null ? null : [p0];
    drag = { kind: 'paint' };
  }

  function move(e: PointerEvent) {
    const { u, v, px, py } = toNorm(e);
    cursor = { x: px, y: py };
    if (!drag) return;
    if (drag.kind === 'brush') {
      // pointer events can be coalesced; use them all for smooth pen strokes
      const evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
      for (const ev of evs.length ? evs : [e]) {
        const q = toNorm(ev);
        const lu = livePoints[livePoints.length - 2];
        const lv = livePoints[livePoints.length - 1];
        if (Math.hypot((q.u - lu) * cr.w * STAGE_W, (q.v - lv) * cr.h * STAGE_H) < 1.5) continue;
        livePoints.push(q.u, q.v);
        if (livePressure) livePressure.push(pressureOf(ev) ?? 0.5);
      }
      pushLive(drag.id);
      return;
    }
    if (drag.kind === 'paint' && drawing) {
      const lu = drawing[drawing.length - 2];
      const lv = drawing[drawing.length - 1];
      if (Math.hypot((u - lu) * cr.w * STAGE_W, (v - lv) * cr.h * STAGE_H) > 2) {
        drawing = [...drawing, u, v];
        if (drawingPressure) drawingPressure.push(pressureOf(e) ?? 0.5);
      }
      return;
    }
    if (drag.kind === 'source') {
      drag.moved = true;
      studio.updateRetouchSpot(drag.id, { dx: drag.orig.dx + (u - drag.u0), dy: drag.orig.dy + (v - drag.v0) });
    } else if (drag.kind === 'move') {
      drag.moved = true;
      const du = u - drag.u0;
      const dv = v - drag.v0;
      // the source stays where it is
      studio.updateRetouchSpot(drag.id, {
        points: drag.orig.points.map((p, i) => p + (i % 2 ? dv : du)),
        dx: drag.orig.dx - du,
        dy: drag.orig.dy - dv,
      });
    }
  }

  async function up() {
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.kind === 'brush') {
      if (liveRaf) cancelAnimationFrame(liveRaf);
      liveRaf = 0;
      const id = d.id;
      studio.retouchSpots = studio.retouchSpots.map((s) =>
        s.id === id ? { ...s, points: [...livePoints], ...(livePressure ? { pressure: [...livePressure] } : {}) } : s,
      );
      const mode = studio.retouchSpots.find((s) => s.id === id)?.mode;
      return studio.pushSnapshot(mode ? MODE_LABEL[mode] : 'Brush');
    }
    if (d.kind === 'source' && d.moved) return studio.pushSnapshot('Move source');
    if (d.kind === 'move' && d.moved) return studio.pushSnapshot('Move spot');
    if (d.kind !== 'paint' || !drawing) return;
    const points = drawing;
    const pressure = drawingPressure;
    drawing = null;
    drawingPressure = null;
    const b = studio.retouchBrush;
    let off: { dx: number; dy: number };
    const pin = studio.retouchSourcePin;
    if (b.mode === 'redeye') {
      off = { dx: 0, dy: 0 };
    } else if (pin) {
      off = { dx: pin.u - points[0], dy: pin.v - points[1] };
      studio.retouchSourcePin = null;
    } else {
      const p = await photoPixels();
      off = findSource(points, b.size, p.data, p.w, p.h);
    }
    studio.addRetouchSpot({
      id: newId(),
      mode: b.mode,
      points,
      radius: b.size,
      feather: b.feather,
      opacity: b.opacity,
      dx: off.dx,
      dy: off.dy,
      ...(pressure ? { pressure, pressureUse: studio.penPressure as 'both' | 'size' | 'opacity' } : {}),
    });
  }

  function onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && studio.activeRetouchId) {
      e.preventDefault();
      studio.removeRetouchSpot(studio.activeRetouchId);
    } else if (e.key === 'Escape') {
      studio.activeRetouchId = null;
      studio.retouchSourcePin = null;
    } else if (e.key === '[' || e.key === ']') {
      const f = e.key === ']' ? 1.15 : 1 / 1.15;
      studio.retouchBrush.size = Math.max(0.003, Math.min(0.2, studio.retouchBrush.size * f));
    }
  }

  const pathD = (pts: number[], ou = 0, ov = 0) => {
    let d = '';
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const [x, y] = disp(pts[i] + ou, pts[i + 1] + ov);
      d += `${i ? 'L' : 'M'}${x},${y} `;
    }
    if (pts.length === 2) {
      const [x, y] = disp(pts[0] + ou, pts[1] + ov);
      d += `L${x + 0.01},${y}`;
    }
    return d;
  };
</script>

<svelte:window onkeydown={onKey} />

<svg
  bind:this={svgEl}
  viewBox="0 0 {STAGE_W} {STAGE_H}"
  preserveAspectRatio="none"
  role="application"
  aria-label="Retouch"
  class="absolute inset-0 z-20 h-full w-full cursor-crosshair"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onpointerleave={() => (cursor = null)}
>
  {#if studio.showRetouchSpots}
    {#each studio.retouchSpots.filter((s) => !isBrushMode(s.mode)) as s (s.id)}
      {@const active = s.id === studio.activeRetouchId}
      {@const P = disp(s.points[0], s.points[1])}
      {@const Q = disp(s.points[0] + s.dx, s.points[1] + s.dy)}
      {@const r = rPx(s.radius)}
      {#if active && hasSource(s.mode)}
        <!-- source area and the link to it -->
        <path
          d={pathD(s.points, s.dx, s.dy)}
          fill="none"
          stroke="rgba(0,0,0,0.55)"
          stroke-width={r * 2 + 3}
          stroke-linecap="round"
          stroke-linejoin="round"
          opacity="0.35"
        />
        <path d={pathD(s.points, s.dx, s.dy)} fill="none" stroke="#fff3b0" stroke-width="1.2" stroke-dasharray="4 4" />
        <circle
          cx={Q[0]}
          cy={Q[1]}
          {r}
          fill="none"
          stroke="#fff3b0"
          stroke-width="1.4"
          stroke-dasharray="4 3"
          class="cursor-move"
        />
        <line x1={P[0]} y1={P[1]} x2={Q[0]} y2={Q[1]} stroke="#fff3b0" stroke-width="1" opacity="0.8" />
      {/if}
      <path
        d={pathD(s.points)}
        fill="none"
        stroke="#fff"
        stroke-width={r * 2}
        stroke-linecap="round"
        stroke-linejoin="round"
        opacity={active ? 0.22 : 0.1}
      />
      <circle
        cx={P[0]}
        cy={P[1]}
        {r}
        fill="none"
        stroke={active ? '#fff' : 'rgba(255,255,255,0.65)'}
        stroke-width={active ? 1.6 : 1}
      />
      <circle
        cx={P[0]}
        cy={P[1]}
        r="2.2"
        fill={s.mode === 'heal' ? '#fff' : s.mode === 'redeye' ? '#f87171' : '#7dd3fc'}
        stroke="rgba(0,0,0,0.6)"
        stroke-width="0.8"
      />
    {/each}
  {/if}

  {#if drawing}
    <path
      d={pathD(drawing)}
      fill="none"
      stroke="#fff"
      stroke-width={rPx(studio.retouchBrush.size) * 2}
      stroke-linecap="round"
      stroke-linejoin="round"
      opacity="0.35"
    />
  {/if}

  {#if studio.retouchSourcePin}
    {@const S = disp(studio.retouchSourcePin.u, studio.retouchSourcePin.v)}
    <circle
      cx={S[0]}
      cy={S[1]}
      r={rPx(studio.retouchBrush.size)}
      fill="none"
      stroke="#fff3b0"
      stroke-width="1.4"
      stroke-dasharray="4 3"
    />
    <path d="M{S[0] - 5},{S[1]} h10 M{S[0]},{S[1] - 5} v10" stroke="#fff3b0" stroke-width="1.2" />
  {/if}

  {#if cursor && (!drag || drag.kind === 'brush')}
    <circle
      cx={cursor.x}
      cy={cursor.y}
      r={rPx(studio.retouchBrush.size)}
      fill="none"
      stroke="rgba(0,0,0,0.6)"
      stroke-width="2.5"
      class="pointer-events-none"
    />
    <circle
      cx={cursor.x}
      cy={cursor.y}
      r={rPx(studio.retouchBrush.size)}
      fill="none"
      stroke="#fff"
      stroke-width="1"
      class="pointer-events-none"
    />
  {/if}
</svg>
