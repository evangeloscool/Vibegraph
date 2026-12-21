<script lang="ts">
  /** Dims the app around the part a tour step is about. That part stays live, so you can try it. */
  import { tick, untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import { Renderer } from '@openuidev/svelte-lang';
  import { vibegraphLibrary } from '../openui/library';
  import { studio } from '../studio.svelte';
  import { aiCursor } from '../ai/aiCursor.svelte';
  import { tour } from '../tour/tour.svelte';

  type Box = { x: number; y: number; w: number; h: number };
  const CARD_W = 300,
    GAP = 14,
    PAD = 5;
  let hole = $state<Box | null>(null);
  let vw = $state(innerWidth),
    vh = $state(innerHeight);
  let cardH = $state(150);
  let cardEl: HTMLDivElement | undefined = $state();
  let pointerDown = false;

  /** Steps aside while the AI works, so you can watch it. */
  let shown = $derived(tour.active && !aiCursor.run && !aiCursor.active);

  function find(target: string): Box | null {
    const el = document.querySelector<HTMLElement>(target === 'photo' ? '[data-main-canvas]' : target);
    const r = el?.getBoundingClientRect();
    if (!r?.width || !r.height) return null;
    const c = target === 'photo' ? studio.contentRect : { x: 0, y: 0, w: 1, h: 1 };
    const x = Math.max(0, r.left + c.x * r.width - PAD),
      y = Math.max(0, r.top + c.y * r.height - PAD);
    return {
      x,
      y,
      w: Math.min(innerWidth, r.left + (c.x + c.w) * r.width + PAD) - x,
      h: Math.min(innerHeight, r.top + (c.y + c.h) * r.height + PAD) - y,
    };
  }

  // Follow the lit part: panels grow, windows resize, steps glide
  $effect(() => {
    const target = shown ? tour.step?.target : undefined;
    if (!target) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let id = 0,
      last = performance.now();
    const follow = () => {
      const time = performance.now(),
        pull = 1 - Math.exp((last - time) / 80);
      last = time;
      const to = find(target),
        from = untrack(() => hole);
      if (!to || !from || calm) {
        if (to || from) hole = to;
      } else {
        const near = (a: number, b: number) => (Math.abs(b - a) < 0.6 ? b : a + (b - a) * pull);
        const now = { x: near(from.x, to.x), y: near(from.y, to.y), w: near(from.w, to.w), h: near(from.h, to.h) };
        if (now.x !== from.x || now.y !== from.y || now.w !== from.w || now.h !== from.h) hole = now;
      }
      id = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(id);
  });

  // Did it yourself? Move on, once the pointer is let go
  $effect(() => {
    const step = tour.step;
    if (!step?.watch) return;
    const before = untrack(step.watch);
    let timer: ReturnType<typeof setTimeout>;
    const stop = $effect.root(() => {
      $effect(() => {
        const now = step.watch!();
        if (now === before || now === null) return;
        clearTimeout(timer);
        const go = () => {
          if (pointerDown) timer = setTimeout(go, 200);
          else if (tour.step === step) tour.advance();
        };
        timer = setTimeout(go, 700);
      });
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  });

  $effect(() => {
    if (!shown || !tour.step) return;
    void tick().then(() => cardEl?.querySelector<HTMLElement>('[data-tour-next]')?.focus({ preventScroll: true }));
  });

  /** Beside the lit part where there is room, or over its lower edge when it fills the window. */
  let card = $derived.by(() => {
    const keep = (v: number, max: number) => Math.max(12, Math.min(max - 12, v));
    if (!hole) return { left: (vw - CARD_W) / 2, top: (vh - cardH) / 2 };
    const { x, y, w, h } = hole;
    const midY = keep(y + Math.min(h, 360) / 2 - cardH / 2, vh - cardH);
    if (y - GAP - cardH > 12 && w > h) return { left: keep(x + w / 2 - CARD_W / 2, vw - CARD_W), top: y - GAP - cardH };
    if (x - GAP - CARD_W > 12) return { left: x - GAP - CARD_W, top: midY };
    if (x + w + GAP + CARD_W < vw - 12) return { left: x + w + GAP, top: midY };
    if (y + h + GAP + cardH < vh - 12) return { left: keep(x, vw - CARD_W), top: y + h + GAP };
    return { left: keep(x + w / 2 - CARD_W / 2, vw - CARD_W), top: keep(y + h - cardH - GAP, vh - cardH) };
  });

  let shade = $derived(
    hole
      ? `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${hole.x}px ${hole.y}px, ${hole.x}px ${hole.y + hole.h}px, ${hole.x + hole.w}px ${hole.y + hole.h}px, ${hole.x + hole.w}px ${hole.y}px, ${hole.x}px ${hole.y}px)`
      : 'none',
  );
</script>

<svelte:window
  bind:innerWidth={vw}
  bind:innerHeight={vh}
  onpointerdowncapture={() => (pointerDown = true)}
  onpointerupcapture={() => (pointerDown = false)}
  onpointercancelcapture={() => (pointerDown = false)}
  onkeydowncapture={(e) => {
    if (e.key === 'Escape' && shown && !studio.settingsOpen) {
      e.preventDefault();
      e.stopPropagation();
      tour.end();
    }
  }}
/>

{#if shown}
  <div
    class="fixed inset-0 z-[130] bg-black/65"
    style:clip-path={shade}
    aria-hidden="true"
    transition:fade={{ duration: 180 }}
  ></div>
  {#if hole}
    <div
      class="ring"
      style="left:{hole.x}px;top:{hole.y}px;width:{hole.w}px;height:{hole.h}px"
      aria-hidden="true"
      transition:fade={{ duration: 180 }}
    ></div>
  {/if}
  <div
    bind:this={cardEl}
    bind:clientHeight={cardH}
    role="dialog"
    aria-label="Tour"
    aria-live="polite"
    class="fixed z-[132] w-[300px]"
    style="left:{card.left}px;top:{card.top}px"
    transition:fade={{ duration: 180 }}
  >
    <Renderer library={vibegraphLibrary} response={tour.program} isStreaming={false} />
  </div>
{/if}

<style>
  .ring {
    position: fixed;
    z-index: 131;
    pointer-events: none;
    border: 2px solid;
    border-image: linear-gradient(120deg, #2078e1, #1cb8be, #facc28, #fa543e, #e8388c, #7848f6) 1;
  }
</style>
