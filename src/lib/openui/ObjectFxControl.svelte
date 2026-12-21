<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    showBokeh: z.boolean().optional(),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio } from '../studio.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  let targetObj = $derived(
    studio.selectedObject ?? studio.sceneObjects.find((o) => !o.localEdit.removed && Boolean(o.maskDataUrl)) ?? null,
  );

  const glowColors = ['#38bdf8', '#ff40b4', '#f59e0b', '#22c55e', '#a855f7', '#ffffff'];
  const strokeColors = ['#ffffff', '#121212', '#ff40b4', '#facc15', '#38bdf8'];

  function patchFx(patch: Record<string, unknown>, label?: string) {
    if (!targetObj) {
      studio.showToast('Click any subject on the photo first to apply Object FX', 'info', 2000);
      return;
    }
    studio.updateObjectEdit(targetObj.id, patch, label);
  }

  function applyPreset(kind: 'shadow' | 'rim' | 'sticker' | 'bokeh' | 'clear') {
    if (!targetObj) {
      studio.showToast('Click any subject on the photo first to apply FX', 'info', 2000);
      return;
    }
    if (kind === 'shadow') {
      patchFx({ fxShadowOpacity: 70, fxShadowBlur: 22, fxShadowOffsetY: 12 }, 'Studio Drop Shadow');
    } else if (kind === 'rim') {
      patchFx({ fxGlowStrength: 85, fxGlowBlur: 20, fxGlowColor: '#38bdf8' }, 'Neon Rim Glow');
    } else if (kind === 'sticker') {
      patchFx(
        { fxStrokeWidth: 6, fxStrokeColor: '#ffffff', fxShadowOpacity: 55, fxShadowBlur: 14 },
        'White Sticker FX',
      );
    } else if (kind === 'bokeh') {
      studio.portraitBokeh = {
        enabled: true,
        blurPx: 12,
        subjectObjectId: targetObj.id,
      };
      studio.pushSnapshot('Portrait Bokeh');
      studio.showToast(`Portrait Bokeh enabled behind ${targetObj.shortLabel}`, 'success', 1800);
    } else {
      patchFx(
        { fxShadowOpacity: 0, fxShadowBlur: 0, fxGlowStrength: 0, fxGlowBlur: 0, fxStrokeWidth: 0 },
        'Clear Object FX',
      );
      studio.portraitBokeh = { ...studio.portraitBokeh, enabled: false };
    }
  }
</script>

<div class="space-y-2.5">
  <!-- Presets -->
  <div class="grid grid-cols-2 gap-1.5">
    <button
      type="button"
      onclick={() => applyPreset('bokeh')}
      class="rounded-none border py-1 text-[10px] font-medium cursor-pointer transition-colors {studio.portraitBokeh
        .enabled
        ? 'border-[#2680eb] bg-[#2680eb]/25 text-white'
        : 'border-[#383838] bg-[#1c1c1c] text-[#9cc8ff] hover:border-[#2680eb]'}"
    >
      DSLR Portrait Bokeh
    </button>
    <button
      type="button"
      onclick={() => applyPreset('shadow')}
      class="rounded-none border border-[#383838] bg-[#1c1c1c] py-1 text-[10px] text-[#d4d4d4] hover:border-[#555] hover:text-white cursor-pointer"
    >
      Studio Drop Shadow
    </button>
    <button
      type="button"
      onclick={() => applyPreset('rim')}
      class="rounded-none border border-[#383838] bg-[#1c1c1c] py-1 text-[10px] text-[#7dd3fc] hover:border-[#38bdf8] cursor-pointer"
    >
      Neon Rim Glow
    </button>
    <button
      type="button"
      onclick={() => applyPreset('sticker')}
      class="rounded-none border border-[#383838] bg-[#1c1c1c] py-1 text-[10px] text-[#f0f0f0] hover:border-white/60 cursor-pointer"
    >
      Die-Cut Sticker
    </button>
  </div>

  <!-- Background blur -->
  {#if props.showBokeh !== false}
    <div class="rounded-none border border-[#323232] bg-[#191919] p-2 space-y-1.5">
      <div class="flex items-center justify-between text-[10px]">
        <span class="font-semibold text-[#dcdcdc]">Portrait Bokeh (BG Blur)</span>
        <button
          type="button"
          onclick={() => {
            if (!targetObj && !studio.portraitBokeh.enabled) {
              studio.showToast('Click your subject with Object Select first', 'info', 1800);
              return;
            }
            studio.portraitBokeh = {
              ...studio.portraitBokeh,
              enabled: !studio.portraitBokeh.enabled,
              subjectObjectId: targetObj?.id ?? studio.portraitBokeh.subjectObjectId,
            };
            studio.pushSnapshot(studio.portraitBokeh.enabled ? 'Enable Portrait Bokeh' : 'Disable Portrait Bokeh');
          }}
          class="rounded-none border px-1.5 py-0.5 text-[9px] cursor-pointer {studio.portraitBokeh.enabled
            ? 'border-[#2680eb] bg-[#2680eb]/25 text-white'
            : 'border-[#3a3a3a] text-[#8a8a8a] hover:text-white'}"
        >
          {studio.portraitBokeh.enabled ? 'On' : 'Off'}
        </button>
      </div>
      <div class="flex items-center gap-2">
        <input
          type="range"
          min="0"
          max="24"
          step="1"
          value={studio.portraitBokeh.blurPx}
          oninput={(e) => {
            const blurPx = Number((e.currentTarget as HTMLInputElement).value);
            studio.portraitBokeh = {
              enabled: blurPx > 0,
              blurPx,
              subjectObjectId: targetObj?.id ?? studio.portraitBokeh.subjectObjectId,
            };
          }}
          class="studio-range flex-1"
        />
        <span class="font-mono text-[10px] text-[#e2e2e2] w-8 text-right">{studio.portraitBokeh.blurPx}px</span>
      </div>
    </div>
  {/if}

  {#if targetObj}
    {@const fx = targetObj.localEdit}
    <div class="rounded-none border border-[#323232] bg-[#191919] p-2 space-y-2">
      <div class="flex items-center justify-between text-[10px]">
        <span class="font-semibold text-[#dcdcdc]">Object FX · {targetObj.shortLabel}</span>
        <button
          type="button"
          onclick={() => applyPreset('clear')}
          class="text-[#8a8a8a] hover:text-white cursor-pointer"
        >
          Clear FX
        </button>
      </div>

      <!-- Drop Shadow -->
      <div class="space-y-1">
        <div class="flex justify-between text-[10px]">
          <span class="text-[#a5a5a5]">Drop Shadow</span>
          <span class="font-mono text-[#e2e2e2]">{fx.fxShadowOpacity ?? 0}%</span>
        </div>
        <input
          type="range"
          min="0"
          max="100"
          value={fx.fxShadowOpacity ?? 0}
          oninput={(e) =>
            patchFx({
              fxShadowOpacity: Number((e.currentTarget as HTMLInputElement).value),
              fxShadowBlur: fx.fxShadowBlur || 18,
            })}
          class="studio-range w-full"
        />
      </div>

      <!-- Glow -->
      <div class="space-y-1">
        <div class="flex items-center justify-between text-[10px]">
          <span class="text-[#a5a5a5]">Outer Rim Glow</span>
          <div class="flex items-center gap-1">
            {#each glowColors as hex}
              <button
                type="button"
                aria-label="Glow color {hex}"
                onclick={() =>
                  patchFx({
                    fxGlowColor: hex,
                    fxGlowStrength: Math.max(65, fx.fxGlowStrength ?? 0),
                    fxGlowBlur: fx.fxGlowBlur || 18,
                  })}
                class="h-3 w-3 rounded-full cursor-pointer ring-1 {(fx.fxGlowColor ?? '#38bdf8') === hex
                  ? 'ring-white scale-110'
                  : 'ring-white/25'}"
                style="background: {hex};"
              ></button>
            {/each}
          </div>
        </div>
        <input
          type="range"
          min="0"
          max="100"
          value={fx.fxGlowStrength ?? 0}
          oninput={(e) =>
            patchFx({
              fxGlowStrength: Number((e.currentTarget as HTMLInputElement).value),
              fxGlowBlur: fx.fxGlowBlur || 18,
            })}
          class="studio-range w-full"
        />
      </div>

      <!-- Outline -->
      <div class="space-y-1">
        <div class="flex items-center justify-between text-[10px]">
          <span class="text-[#a5a5a5]">Sticker Outline</span>
          <div class="flex items-center gap-1">
            {#each strokeColors as hex}
              <button
                type="button"
                aria-label="Stroke color {hex}"
                onclick={() =>
                  patchFx({
                    fxStrokeColor: hex,
                    fxStrokeWidth: Math.max(4, fx.fxStrokeWidth ?? 0),
                  })}
                class="h-3 w-3 rounded-full cursor-pointer ring-1 {(fx.fxStrokeColor ?? '#ffffff') === hex
                  ? 'ring-[#2680eb] scale-110'
                  : 'ring-white/30'}"
                style="background: {hex};"
              ></button>
            {/each}
            <span class="font-mono text-[#e2e2e2] ml-1 w-6 text-right">{fx.fxStrokeWidth ?? 0}px</span>
          </div>
        </div>
        <input
          type="range"
          min="0"
          max="16"
          value={fx.fxStrokeWidth ?? 0}
          oninput={(e) => patchFx({ fxStrokeWidth: Number((e.currentTarget as HTMLInputElement).value) })}
          class="studio-range w-full"
        />
      </div>
    </div>
  {:else}
    <p class="text-[10px] text-[#7e7e7e]">
      Click any subject on the photo with Object Select to unlock Portrait Bokeh, Drop Shadow, Rim Glow, and Sticker
      Outline.
    </p>
  {/if}
</div>
