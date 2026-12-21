<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    showReset: z.boolean().optional(),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { defaultColorWheels, studio, type ColorWheelsState } from '../studio.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  type WheelKey = keyof ColorWheelsState;
  const wheels: { key: WheelKey; label: string }[] = [
    { key: 'shadows', label: 'Shadows' },
    { key: 'midtones', label: 'Midtones' },
    { key: 'highlights', label: 'Highlights' },
  ];

  let draggingKey = $state<WheelKey | null>(null);
  let dragEl: HTMLElement | null = null;

  let isModified = $derived(
    wheels.some(({ key }) => {
      const w = studio.colorWheels[key];
      return w.sat > 0 || w.lum !== 0;
    }),
  );

  function updateFromPointer(key: WheelKey, el: HTMLElement, clientX: number, clientY: number) {
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = Math.max(12, rect.width / 2 - 4);
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.min(maxR, Math.hypot(dx, dy));
    let angle = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    if (angle < 0) angle += 360;
    const sat = Math.round((dist / maxR) * 100);
    const hue = Math.round(angle) % 360;

    studio.colorWheels = {
      ...studio.colorWheels,
      [key]: { ...studio.colorWheels[key], hue, sat },
    };
  }

  function puckPos(hue: number, sat: number): { x: number; y: number } {
    const rad = ((hue - 90) * Math.PI) / 180;
    const r = (Math.min(100, Math.max(0, sat)) / 100) * 34;
    return {
      x: 40 + Math.cos(rad) * r,
      y: 40 + Math.sin(rad) * r,
    };
  }

  function resetWheel(key: WheelKey) {
    const def = defaultColorWheels()[key];
    studio.colorWheels = { ...studio.colorWheels, [key]: { ...def } };
    studio.pushSnapshot(`Reset ${key} wheel`);
  }

  function resetAll() {
    studio.colorWheels = defaultColorWheels();
    studio.pushSnapshot('Reset Color Wheels');
  }
</script>

<svelte:window
  onpointermove={(e) => {
    if (draggingKey && dragEl) {
      updateFromPointer(draggingKey, dragEl, e.clientX, e.clientY);
    }
  }}
  onpointerup={() => {
    if (draggingKey) {
      studio.pushSnapshot(`Grade ${draggingKey}`);
      draggingKey = null;
      dragEl = null;
    }
  }}
/>

<div class="space-y-2">
  <div class="grid grid-cols-3 gap-2">
    {#each wheels as w (w.key)}
      {@const val = studio.colorWheels[w.key]}
      {@const pos = puckPos(val.hue, val.sat)}
      <div class="flex flex-col items-center gap-1.5 py-1">
        <span class="text-[9px] font-semibold uppercase tracking-wider text-[#b4b4b4]">{w.label}</span>

        <!-- Wheel -->
        <div
          role="slider"
          tabindex="0"
          aria-label="{w.label} color wheel"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={val.sat}
          title="Drag to tint {w.label.toLowerCase()} · Double-click to reset"
          onpointerdown={(e) => {
            e.preventDefault();
            draggingKey = w.key;
            dragEl = e.currentTarget as HTMLElement;
            updateFromPointer(w.key, dragEl, e.clientX, e.clientY);
          }}
          ondblclick={() => resetWheel(w.key)}
          class="relative h-[74px] w-[74px] rounded-full cursor-crosshair select-none ring-1 ring-[#444] overflow-hidden"
          style="background: radial-gradient(circle, rgba(32,32,36,0.92) 0%, rgba(32,32,36,0.18) 58%, transparent 100%), conic-gradient(#ef4444, #f59e0b, #eab308, #22c55e, #06b6d4, #3b82f6, #a855f7, #ec4899, #ef4444);"
        >
          <svg class="absolute inset-0 h-full w-full pointer-events-none" viewBox="0 0 80 80">
            <line x1="40" y1="6" x2="40" y2="74" stroke="rgba(255,255,255,0.16)" stroke-width="0.8" />
            <line x1="6" y1="40" x2="74" y2="40" stroke="rgba(255,255,255,0.16)" stroke-width="0.8" />
            {#if val.sat > 0}
              <line x1="40" y1="40" x2={pos.x} y2={pos.y} stroke="rgba(255,255,255,0.75)" stroke-width="1.2" />
            {/if}
            <circle
              cx={pos.x}
              cy={pos.y}
              r="4.5"
              fill={val.sat > 0 ? `hsl(${val.hue}, 85%, 58%)` : '#e5e5e5'}
              stroke="#121212"
              stroke-width="1.6"
            />
          </svg>
        </div>

        <!-- Brightness -->
        <input
          type="range"
          min="-50"
          max="50"
          value={val.lum}
          title="{w.label} luminance"
          oninput={(e) => {
            studio.colorWheels = {
              ...studio.colorWheels,
              [w.key]: { ...studio.colorWheels[w.key], lum: Number((e.currentTarget as HTMLInputElement).value) },
            };
          }}
          onchange={() => studio.pushSnapshot(`${w.label} Lum`)}
          class="studio-range w-full"
        />
        <span class="font-mono text-[9px] text-[#8a8a8a]">
          {val.sat}% · {val.lum > 0 ? `+${val.lum}` : val.lum}
        </span>
      </div>
    {/each}
  </div>

  {#if props.showReset !== false && isModified}
    <div class="flex justify-end">
      <button
        type="button"
        onclick={resetAll}
        class="px-1.5 py-0.5 text-[10px] text-[#8a8a98] hover:text-white transition-colors cursor-pointer"
      >
        Reset all wheels
      </button>
    </div>
  {/if}
</div>
