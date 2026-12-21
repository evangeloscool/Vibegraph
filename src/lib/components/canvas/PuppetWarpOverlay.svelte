<script lang="ts">
  /** Puppet Warp: click the layer to pin it, drag a pin to bend it; Alt+click or Delete removes a pin. */
  import { onDestroy } from 'svelte';
  import { STAGE_W, STAGE_H } from '../../render/canvasEngine';
  import { studio } from '../../studio.svelte';
  import { photoSpace } from '../../canvas/photoSpace.svelte';
  import { meshMapper } from '../../layers/freeTransform';
  import {
    puppet,
    addPin,
    movePin,
    removePin,
    finishPuppet,
    cancelPuppet,
    PUPPET_GRID,
  } from '../../layers/puppet.svelte';

  type Pt = [number, number];
  let svgEl = $state<SVGSVGElement | null>(null);
  const space = photoSpace();
  const disp = (p: Pt): Pt => space.toStage(p[0], p[1]);
  const toPhoto = (e: PointerEvent) => space.pointerOnPhoto(e, svgEl!);
  let k = $derived.by(() => {
    void studio.zoom;
    const r = svgEl?.getBoundingClientRect();
    return r && r.width ? STAGE_W / r.width : 1;
  });

  let drag: { i: number; off: Pt } | null = null;

  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const p = toPhoto(e);
    const r = svgEl!.getBoundingClientRect();
    const sp: Pt = [((e.clientX - r.left) / r.width) * STAGE_W, ((e.clientY - r.top) / r.height) * STAGE_H];
    let hit = -1;
    puppet.pins.forEach((q, i) => {
      const d = disp([q[2], q[3]]);
      if (Math.hypot(d[0] - sp[0], d[1] - sp[1]) <= 9 * k) hit = i;
    });
    if (hit >= 0 && e.altKey) return removePin(hit);
    if (hit < 0) {
      hit = addPin(p[0], p[1]);
      if (hit < 0) {
        studio.showToast('Click on the layer to pin it', 'info', 1200);
        return;
      }
    }
    puppet.selected = hit;
    const q = puppet.pins[hit];
    drag = { i: hit, off: [q[2] - p[0], q[3] - p[1]] };
    try {
      svgEl?.setPointerCapture(e.pointerId);
    } catch {
      /* gone */
    }
  }
  function move(e: PointerEvent) {
    if (!drag) return;
    const p = toPhoto(e);
    movePin(drag.i, p[0] + drag.off[0], p[1] + drag.off[1]);
  }
  function up() {
    drag = null;
  }
  function onKey(e: KeyboardEvent) {
    const tg = e.target as HTMLElement | null;
    if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.tagName === 'SELECT')) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      finishPuppet();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelPuppet();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && puppet.selected >= 0) {
      e.preventDefault();
      removePin(puppet.selected);
    }
  }
  // leaving the tool keeps the warp
  onDestroy(() => {
    if (puppet.active) finishPuppet();
  });

  let layer = $derived(studio.layers.find((l) => l.id === puppet.layerId));
  // mesh lines, through the layer's current shape
  let lines = $derived.by(() => {
    const m = layer?.transform?.mesh;
    if (!puppet.showMesh || !m) return [] as string[];
    const f = meshMapper(m);
    const N = PUPPET_GRID / 2;
    const out: string[] = [];
    const path = (pts: Pt[]) =>
      pts
        .map((p) => disp(p))
        .map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`)
        .join(' ');
    for (let i = 0; i <= N; i++) {
      const a: Pt[] = [],
        b: Pt[] = [];
      for (let j = 0; j <= 24; j++) {
        a.push(f(i / N, j / 24));
        b.push(f(j / 24, i / N));
      }
      out.push(path(a), path(b));
    }
    return out;
  });
</script>

<svelte:window onkeydown={onKey} />

<svg
  bind:this={svgEl}
  viewBox="0 0 {STAGE_W} {STAGE_H}"
  preserveAspectRatio="none"
  role="application"
  aria-label="Puppet warp"
  class="absolute inset-0 z-[24] h-full w-full cursor-crosshair"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
>
  {#each lines as pl, i (i)}
    <polyline points={pl} fill="none" stroke="rgba(255,255,255,0.35)" stroke-width={0.8 * k} pointer-events="none" />
  {/each}
  {#each puppet.pins as p, i (i)}
    {@const d = disp([p[2], p[3]])}
    <circle
      cx={d[0]}
      cy={d[1]}
      r={6 * k}
      fill={i === puppet.selected ? '#ffd23f' : '#fff'}
      stroke="#000"
      stroke-width={2 * k}
    />
    <circle cx={d[0]} cy={d[1]} r={1.8 * k} fill="#000" pointer-events="none" />
  {/each}
</svg>
