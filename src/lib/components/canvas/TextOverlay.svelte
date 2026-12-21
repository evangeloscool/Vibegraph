<!--
  Type tool on the canvas (T):
  - click empty photo → new text, typing right away; click text → select; drag → move
  - click the selected text again (or double-click) → type into it, in place
  - corner handles → size, side handles → wrap width (paragraph text), top knob → rotate (Shift: 15° steps)
  - arrows nudge (Shift ×10), Delete removes, Esc stops typing / deselects, Ctrl+Enter finishes
  Text is drawn by the canvas renderer (text/textLayers.ts); while typing, a textarea styled to
  match takes its place so the caret and selection are native.
-->
<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio } from '../../studio.svelte';
  import { hitText, layoutText, textCorners, type TextLayer } from '../../text/textLayers';

  let svgEl = $state<SVGSVGElement | null>(null);
  let area = $state<HTMLTextAreaElement | null>(null);

  let rect = $derived({
    x: studio.contentRect.x * STAGE_W,
    y: studio.contentRect.y * STAGE_H,
    w: studio.contentRect.w * STAGE_W,
    h: studio.contentRect.h * STAGE_H,
  });
  let active = $derived(studio.activeText);
  let editing = $derived(
    studio.editingTextId ? (studio.textLayers.find((t) => t.id === studio.editingTextId) ?? null) : null,
  );
  let lay = $derived(active ? layoutText(active, rect) : null);
  let corners = $derived(active && lay ? textCorners(active, rect, lay) : null);
  // On-screen size of one stage pixel, so handles stay the same size at any zoom
  let unit = $state(1);

  function measureUnit() {
    if (!svgEl) return;
    const r = svgEl.getBoundingClientRect();
    unit = r.width > 0 ? STAGE_W / r.width : 1;
  }
  $effect(() => {
    void studio.zoom;
    void svgEl;
    measureUnit();
  });

  function stagePoint(e: PointerEvent | MouseEvent): [number, number] {
    const r = svgEl!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * STAGE_W, ((e.clientY - r.top) / r.height) * STAGE_H];
  }
  function topHit(px: number, py: number): TextLayer | null {
    for (let i = studio.textLayers.length - 1; i >= 0; i--) {
      const t = studio.textLayers[i];
      if (t.visible && hitText(t, rect, px, py, 6 * unit)) return t;
    }
    return null;
  }

  // --- Typing --------------------------------------------------------------------------
  let textBefore = '';
  async function startEditing(t: TextLayer) {
    studio.activeTextId = t.id;
    studio.editingTextId = t.id;
    textBefore = t.text;
    await tick();
    area?.focus();
    area?.select();
  }
  /** Leaves typing mode: one undo step if the text changed; empty text is removed. */
  function commitEditing() {
    const t = editing;
    if (!t) return;
    studio.editingTextId = null;
    if (!t.text.trim()) {
      studio.textLayers = studio.textLayers.filter((x) => x.id !== t.id);
      if (studio.activeTextId === t.id) studio.activeTextId = null;
      studio.pushSnapshot('Remove empty text');
    } else if (t.text !== textBefore) {
      studio.pushSnapshot('Edit text');
    }
  }
  // A layer added from the panel (or by addTextLayer) starts in typing mode: remember its text
  let lastEditId: string | null = null;
  $effect(() => {
    const id = studio.editingTextId;
    if (id && id !== lastEditId) {
      textBefore = studio.textLayers.find((t) => t.id === id)?.text ?? '';
      tick().then(() => {
        area?.focus();
        area?.select();
      });
    }
    lastEditId = id;
  });
  onDestroy(() => commitEditing());

  function onAreaKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      commitEditing();
    }
  }

  // --- Drag: move / size / wrap / rotate --------------------------------------------------
  type Drag =
    | { kind: 'move'; id: string; sx: number; sy: number; x0: number; y0: number; moved: boolean; wasActive: boolean }
    | { kind: 'size'; id: string; d0: number; size0: number }
    | { kind: 'wrap'; id: string; side: 1 | -1 }
    | { kind: 'rotate'; id: string; a0: number; rot0: number };
  let drag: Drag | null = null;

  function centre(t: TextLayer): [number, number] {
    return [rect.x + t.x * rect.w, rect.y + t.y * rect.h];
  }

  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    e.stopPropagation(); // the stage's own click tools stay out of it
    const [px, py] = stagePoint(e);
    if (editing) {
      // clicking inside the text being typed is handled by the textarea
      if (hitText(editing, rect, px, py, 4 * unit)) return;
      commitEditing();
      e.preventDefault();
      return;
    }
    const hit = topHit(px, py);
    if (hit) {
      e.preventDefault();
      const wasActive = studio.activeTextId === hit.id;
      studio.activeTextId = hit.id;
      drag = { kind: 'move', id: hit.id, sx: px, sy: py, x0: hit.x, y0: hit.y, moved: false, wasActive };
      svgEl?.setPointerCapture(e.pointerId);
      return;
    }
    // empty photo: new text there (outside the photo: just deselect)
    if (px < rect.x || px > rect.x + rect.w || py < rect.y || py > rect.y + rect.h) {
      studio.activeTextId = null;
      return;
    }
    if (studio.activeTextId) {
      studio.activeTextId = null; // first click on empty space only deselects
      return;
    }
    e.preventDefault();
    studio.addTextLayer((px - rect.x) / rect.w, (py - rect.y) / rect.h, lastStyle());
  }

  /** New text picks up the look of the last text you styled. */
  function lastStyle(): Partial<TextLayer> {
    const last = studio.textLayers.at(-1);
    if (!last) return {};
    const {
      id: _i,
      text: _t,
      x: _x,
      y: _y,
      width: _w,
      rotation: _r,
      visible: _v,
      ...look
    } = structuredClone($state.snapshot(last));
    return look;
  }

  function handleDown(e: PointerEvent, kind: 'size' | 'wrap' | 'rotate', side: 1 | -1 = 1) {
    if (!active || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const [px, py] = stagePoint(e);
    const [cx, cy] = centre(active);
    if (kind === 'size')
      drag = { kind, id: active.id, d0: Math.max(1, Math.hypot(px - cx, py - cy)), size0: active.size };
    else if (kind === 'wrap') drag = { kind, id: active.id, side };
    else drag = { kind, id: active.id, a0: (Math.atan2(py - cy, px - cx) * 180) / Math.PI, rot0: active.rotation };
    svgEl?.setPointerCapture(e.pointerId);
  }

  function move(e: PointerEvent) {
    if (!drag) return;
    const t = studio.textLayers.find((x) => x.id === drag!.id);
    if (!t) return;
    const [px, py] = stagePoint(e);
    const [cx, cy] = centre(t);
    if (drag.kind === 'move') {
      if (!drag.moved && Math.hypot(px - drag.sx, py - drag.sy) < 3 * unit) return;
      drag.moved = true;
      let x = drag.x0 + (px - drag.sx) / rect.w;
      let y = drag.y0 + (py - drag.sy) / rect.h;
      // snap the centre to the photo's middle lines
      if (!e.altKey) {
        if (Math.abs(x - 0.5) * rect.w < 6 * unit) x = 0.5;
        if (Math.abs(y - 0.5) * rect.h < 6 * unit) y = 0.5;
      }
      studio.updateTextLayer(t.id, { x, y });
    } else if (drag.kind === 'size') {
      const d = Math.hypot(px - cx, py - cy);
      studio.updateTextLayer(t.id, { size: Math.max(0.005, Math.min(1.2, (drag.size0 * d) / drag.d0)) });
    } else if (drag.kind === 'wrap') {
      const a = (-t.rotation * Math.PI) / 180;
      const lx = (px - cx) * Math.cos(a) - (py - cy) * Math.sin(a);
      const pad = t.box.on ? t.box.pad * t.size * rect.h : 0;
      const half = Math.max(t.size * rect.h * 0.6, Math.abs(lx) - pad);
      studio.updateTextLayer(t.id, { width: Math.min(3, (half * 2) / rect.w) });
    } else {
      let deg = drag.rot0 + (Math.atan2(py - cy, px - cx) * 180) / Math.PI - drag.a0;
      if (e.shiftKey) deg = Math.round(deg / 15) * 15;
      deg = ((deg + 540) % 360) - 180;
      if (Math.abs(deg) < 1.5 && !e.shiftKey) deg = 0;
      studio.updateTextLayer(t.id, { rotation: Math.round(deg * 10) / 10 });
    }
  }

  function up() {
    const d = drag;
    drag = null;
    if (!d) return;
    const t = studio.textLayers.find((x) => x.id === d.id);
    if (!t) return;
    if (d.kind === 'move') {
      if (d.moved) studio.pushSnapshot('Move text');
      else if (d.wasActive) void startEditing(t); // click on selected text: type into it
      return;
    }
    studio.pushSnapshot(d.kind === 'size' ? 'Resize text' : d.kind === 'wrap' ? 'Text box width' : 'Rotate text');
  }

  function dbl(e: MouseEvent) {
    if (editing) return;
    const [px, py] = stagePoint(e);
    const hit = topHit(px, py);
    if (hit) void startEditing(hit);
  }

  function onKey(e: KeyboardEvent) {
    if (editing) return;
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const t = active;
    if (!t) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      studio.removeTextLayer(t.id);
    } else if (e.key === 'Escape') {
      studio.activeTextId = null;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void startEditing(t);
    } else if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      e.stopPropagation();
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      studio.updateTextLayer(t.id, { x: t.x + dx / rect.w, y: t.y + dy / rect.h });
      nudgeSnapshot();
    }
  }
  let nudgeTimer: ReturnType<typeof setTimeout> | null = null;
  function nudgeSnapshot() {
    if (nudgeTimer) clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(() => studio.pushSnapshot('Nudge text'), 600);
  }

  // --- Editor geometry ---------------------------------------------------------------------
  let ed = $derived.by(() => {
    const t = editing;
    if (!t) return null;
    const l = layoutText(t, rect);
    const [cx, cy] = centre(t);
    // a little room for the caret at the end of the longest line
    const w = l.w + l.px * 0.6;
    const h = l.h;
    return { t, l, cx, cy, w, h };
  });

  function shadowCss(t: TextLayer, px: number): string {
    const parts: string[] = [];
    if (t.shadow.on) {
      const a = (t.shadow.angle * Math.PI) / 180;
      const d = t.shadow.distance * px;
      parts.push(
        `${(-Math.cos(a) * d).toFixed(1)}px ${(Math.sin(a) * d).toFixed(1)}px ${(t.shadow.blur * px).toFixed(1)}px ${hexA(t.shadow.color, t.shadow.opacity / 100)}`,
      );
    }
    if (t.glow.on) parts.push(`0 0 ${(t.glow.size * px).toFixed(1)}px ${hexA(t.glow.color, t.glow.opacity / 100)}`);
    return parts.join(', ') || 'none';
  }
  function hexA(hex: string, a: number) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  const H = 5; // handle half-size in screen px
</script>

<svelte:window onkeydown={onKey} />

<svg
  bind:this={svgEl}
  viewBox="0 0 {STAGE_W} {STAGE_H}"
  class="absolute inset-0 z-[18] h-full w-full touch-none cursor-text"
  role="application"
  aria-label="Type tool: click to add text"
  oncontextmenu={(e) => {
    const hit = topHit(...stagePoint(e));
    if (hit && !editing) {
      e.preventDefault();
      window.dispatchEvent(new CustomEvent('text-context', {detail: {id: hit.id, event:e}}));
    }
  }}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  ondblclick={dbl}
>
  <!-- faint outlines of the other text layers, so they are easy to find -->
  {#each studio.textLayers as t (t.id)}
    {#if t.visible && t.id !== studio.activeTextId}
      {@const c = textCorners(t, rect)}
      <polygon
        points={c.map((p) => p.join(',')).join(' ')}
        fill="none"
        stroke="rgba(255,255,255,0.35)"
        stroke-width={unit}
        stroke-dasharray="{3 * unit} {3 * unit}"
      />
    {/if}
  {/each}

  {#if active && corners && !editing}
    {@const [cx, cy] = centre(active)}
    {@const top = [(corners[0][0] + corners[1][0]) / 2, (corners[0][1] + corners[1][1]) / 2]}
    {@const a = (active.rotation * Math.PI) / 180}
    {@const up = [top[0] + Math.sin(a) * 22 * unit, top[1] - Math.cos(a) * 22 * unit]}
    {@const bottom = [(corners[2][0] + corners[3][0]) / 2, (corners[2][1] + corners[3][1]) / 2]}
    {@const flip = up[1] < 8 * unit || up[0] < 8 * unit || up[0] > STAGE_W - 8 * unit}
    {@const top2 = flip ? bottom : top}
    {@const knob = flip ? [bottom[0] - Math.sin(a) * 22 * unit, bottom[1] + Math.cos(a) * 22 * unit] : up}
    <polygon
      points={corners.map((p) => p.join(',')).join(' ')}
      fill="none"
      stroke="#2680eb"
      stroke-width={1.5 * unit}
    />
    <line x1={top2[0]} y1={top2[1]} x2={knob[0]} y2={knob[1]} stroke="#2680eb" stroke-width={1.2 * unit} />
    <!-- rotate -->
    <circle
      cx={knob[0]}
      cy={knob[1]}
      r={H * unit * 1.1}
      fill="#fff"
      stroke="#2680eb"
      stroke-width={1.5 * unit}
      class="cursor-grab"
      role="button"
      tabindex="-1"
      aria-label="Rotate text"
      onpointerdown={(e) => handleDown(e, 'rotate')}
    />
    <!-- size (corners) -->
    {#each corners as p, i (i)}
      <rect
        x={p[0] - H * unit}
        y={p[1] - H * unit}
        width={H * 2 * unit}
        height={H * 2 * unit}
        fill="#fff"
        stroke="#2680eb"
        stroke-width={1.5 * unit}
        class={i % 2 === 0 ? 'cursor-nwse-resize' : 'cursor-nesw-resize'}
        role="button"
        tabindex="-1"
        aria-label="Resize text"
        onpointerdown={(e) => handleDown(e, 'size')}
      />
    {/each}
    <!-- wrap width (sides) -->
    {#each [[corners[1], corners[2], 1], [corners[3], corners[0], -1]] as [p, q, side], i (i)}
      {@const mx = ((p as number[])[0] + (q as number[])[0]) / 2}
      {@const my = ((p as number[])[1] + (q as number[])[1]) / 2}
      <rect
        x={mx - H * 0.7 * unit}
        y={my - H * 1.6 * unit}
        width={H * 1.4 * unit}
        height={H * 3.2 * unit}
        rx={H * 0.5 * unit}
        fill="#fff"
        stroke="#2680eb"
        stroke-width={1.5 * unit}
        transform="rotate({active.rotation} {mx} {my})"
        class="cursor-ew-resize"
        role="button"
        tabindex="-1"
        aria-label="Text box width"
        onpointerdown={(e) => handleDown(e, 'wrap', side as 1 | -1)}
      />
    {/each}
    <circle {cx} {cy} r={1.5 * unit} fill="#2680eb" />
  {/if}

  {#if ed}
    {@const t = ed.t}
    <g transform="translate({ed.cx} {ed.cy}) rotate({t.rotation})">
      <rect
        x={-ed.w / 2 - 4}
        y={-ed.h / 2 - 3}
        width={ed.w + 8}
        height={ed.h + 6}
        fill="none"
        stroke="#2680eb"
        stroke-width={unit}
        stroke-dasharray="{4 * unit} {3 * unit}"
      />
      <foreignObject x={-ed.w / 2} y={-ed.h / 2} width={ed.w} height={ed.h + ed.l.px * 0.1} style="overflow: visible">
        <textarea
          bind:this={area}
          value={t.text}
          oninput={(e) => studio.updateTextLayer(t.id, { text: (e.currentTarget as HTMLTextAreaElement).value })}
          onkeydown={onAreaKey}
          onpointerdown={(e) => e.stopPropagation()}
          spellcheck="false"
          wrap={t.width > 0 ? 'soft' : 'off'}
          aria-label="Text"
          style="
            display: block; box-sizing: border-box; width: {ed.w}px; height: {ed.h + ed.l.px * 0.1}px;
            margin: 0; padding: 0 {t.align === 'left'
            ? ed.l.px * 0.6
            : t.align === 'right'
              ? 0
              : ed.l.px * 0.3}px 0 {t.align === 'right' ? ed.l.px * 0.6 : t.align === 'left' ? 0 : ed.l.px * 0.3}px;
            border: 0; outline: none; resize: none; overflow: hidden; background: transparent;
            font: {ed.l.font}; line-height: {ed.l.lineH}px; letter-spacing: {ed.l.spacing}px;
            text-align: {t.align}; text-transform: {t.caps ? 'uppercase' : 'none'};
            text-decoration: {t.underline ? 'underline' : 'none'};
            white-space: {t.width > 0 ? 'pre-wrap' : 'pre'}; color: {t.color}; caret-color: {t.color};
            opacity: {t.opacity / 100}; text-shadow: {shadowCss(t, ed.l.px)};
            -webkit-text-stroke: {t.stroke.on ? `${(t.stroke.width * ed.l.px).toFixed(2)}px ${t.stroke.color}` : '0'};
            paint-order: stroke fill;
            {t.box.on
            ? `background: ${hexA(t.box.color, t.box.opacity / 100)}; box-shadow: 0 0 0 ${t.box.pad * ed.l.px}px ${hexA(t.box.color, t.box.opacity / 100)}; border-radius: ${t.box.radius * t.box.pad * ed.l.px}px;`
            : ''}
          "></textarea>
      </foreignObject>
    </g>
  {/if}
</svg>
