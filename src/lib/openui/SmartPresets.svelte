<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    scope: z.enum(['photo', 'object']),
    presets: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        values: z.record(z.string(), z.union([z.number(), z.string()])),
      }),
    ),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { layerScope } from '../layers/layerScope.svelte';
  import { layerTone, setLayerTone } from '../layers/smartObjects';
  import { studio, defaultAdjustments, type ToneControlKey } from '../studio.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  const PHOTO_KEYS = new Set(
    Object.entries(defaultAdjustments())
      .filter(([, v]) => typeof v === 'number')
      .map(([k]) => k),
  );
  const OBJECT_NUM_KEYS = new Set([
    'tintStrength',
    'hue',
    'brightness',
    'saturation',
    'blur',
    'opacity',
    'fxShadowBlur',
    'fxShadowOffsetY',
    'fxShadowOpacity',
    'fxGlowBlur',
    'fxGlowStrength',
    'fxStrokeWidth',
  ]);
  const OBJECT_HEX_KEYS = new Set(['tintHex', 'fxGlowColor', 'fxStrokeColor']);
  const LABELS: Record<string, string> = {
    tintStrength: 'Tint',
    fxShadowOpacity: 'Shadow',
    fxGlowStrength: 'Glow',
    warmth: 'Warmth',
  };

  type Preset = { id: string; name: string; values: Record<string, number | string> };

  /** Keep only keys this scope understands; numbers clamped to the slider ranges. */
  function patchFor(p: Preset): Record<string, number | string> {
    const out: Record<string, number | string> = {};
    for (const [k, v] of Object.entries(p.values ?? {})) {
      if (props.scope === 'photo') {
        if (PHOTO_KEYS.has(k) && typeof v === 'number' && Number.isFinite(v)) out[k] = Math.max(-180, Math.min(180, v));
      } else if (OBJECT_NUM_KEYS.has(k) && typeof v === 'number' && Number.isFinite(v)) {
        out[k] = Math.max(-180, Math.min(180, v));
      } else if (OBJECT_HEX_KEYS.has(k) && typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) {
        out[k] = v;
      }
    }
    return out;
  }

  function current(k: string): number | string | null | undefined {
    if (props.scope === 'photo' && layerScope.layer) return layerTone(layerScope.layer, k as ToneControlKey);
    if (props.scope === 'photo') return (studio.adjustments as unknown as Record<string, number>)[k];
    return (studio.selectedObject?.localEdit as unknown as Record<string, number | string | null> | undefined)?.[k];
  }

  function isActive(p: Preset): boolean {
    const patch = patchFor(p);
    const keys = Object.keys(patch);
    return keys.length > 0 && keys.every((k) => current(k) === patch[k]);
  }

  function apply(p: Preset) {
    const patch = patchFor(p);
    if (Object.keys(patch).length === 0) return;
    if (props.scope === 'photo' && layerScope.layer) {
      setLayerTone(layerScope.layer.id, patch);
    } else if (props.scope === 'photo') {
      studio.adjustments = { ...studio.adjustments, ...patch, presetId: `ai-${p.id}` };
      studio.pushSnapshot(p.name);
    } else {
      if (!studio.selectedObject) {
        studio.showToast?.('Select an object first to apply this preset', 'info', 1800);
        return;
      }
      studio.updateSelectedObjectEdit(patch, p.name);
    }
  }

  /** Two biggest changes, shown under the name so the user sees what the preset does. */
  function hint(p: Preset): string {
    return Object.entries(patchFor(p))
      .filter(([, v]) => typeof v === 'number' && v !== 0)
      .sort((a, b) => Math.abs(b[1] as number) - Math.abs(a[1] as number))
      .slice(0, 2)
      .map(([k, v]) => {
        const n = v as number;
        const name = LABELS[k] ?? k.charAt(0).toUpperCase() + k.slice(1);
        return `${name} ${n > 0 ? '+' : ''}${Math.round(n)}`;
      })
      .join(' · ');
  }
</script>

<div class="ou-items grid grid-cols-2 gap-1.5">
  {#each props.presets ?? [] as preset (preset.id)}
    {@const active = isActive(preset)}
    <button
      type="button"
      onclick={() => apply(preset)}
      class="rounded-none border px-2 py-1.5 text-left transition-colors cursor-pointer {active
        ? 'border-[#2680eb] bg-[#2680eb]/18 text-[#e8f2ff]'
        : 'border-[#353535] bg-[#1e1e1e] text-[#c4c4c4] hover:border-[#4a4a4a] hover:bg-[#2a2a2a] hover:text-white'}"
    >
      <div class="truncate text-[11px] {active ? 'font-medium' : ''}">{preset.name}</div>
      {#if hint(preset)}
        <div class="truncate font-mono text-[9px] text-[#8a8a8a]">{hint(preset)}</div>
      {/if}
    </button>
  {/each}
</div>
