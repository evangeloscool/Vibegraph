<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    label: z.string(),
    target: z.enum(['object', 'label']).optional(),
    swatches: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        hex: z.string(),
        strength: z.number().optional(),
      }),
    ),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio } from '../studio.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  let activeHex = $derived.by(() => {
    const obj = studio.selectedObject;
    if (!obj) return null;
    return props.target === 'label' ? (obj.localEdit.labelBgHex ?? null) : obj.localEdit.tintHex;
  });

  function applySwatch(swatch: { name: string; hex: string; strength?: number }) {
    if (!studio.selectedObject) return;
    if (props.target === 'label') {
      studio.updateSelectedObjectEdit(
        { labelBgHex: swatch.hex, removed: false },
        `${studio.selectedObject.shortLabel}: ${swatch.name}`,
      );
    } else {
      studio.updateSelectedObjectEdit(
        { tintHex: swatch.hex, tintStrength: swatch.strength ?? 78, removed: false },
        `${studio.selectedObject.shortLabel}: ${swatch.name}`,
      );
    }
  }

  function resetColor() {
    if (!studio.selectedObject) return;
    if (props.target === 'label') {
      studio.updateSelectedObjectEdit({ labelBgHex: undefined }, 'Reset Label Color');
    } else {
      studio.updateSelectedObjectEdit({ tintHex: null, tintStrength: 0, hue: 0 }, 'Reset Color');
    }
  }
</script>

<div class="space-y-2">
  <div class="flex items-center justify-between text-[11px]">
    <span class="text-[#a5a5a5]">{props.label}</span>
    <button type="button" onclick={resetColor} class="text-[10px] text-[#848484] hover:text-white cursor-pointer">
      Reset
    </button>
  </div>

  <div class="grid grid-cols-3 gap-1.5">
    {#each props.swatches ?? [] as sw (sw.id)}
      {@const isSelected = activeHex === sw.hex}
      <button
        type="button"
        data-ai-swatch={sw.id}
        data-swatch-target={props.target ?? 'object'}
        data-object-id={studio.selectedObjectId}
        data-hex={sw.hex}
        onclick={(event) => {
          // A cursor pick and its strength drag share one history entry.
          if (!event.isTrusted && sw.id === 'ai-pick' && props.target === 'object') {
            studio.updateSelectedObjectEdit({ tintHex: sw.hex, removed: false });
          } else applySwatch(sw);
        }}
        class="flex items-center gap-1.5 rounded-none border px-2 py-1.5 text-left cursor-pointer transition-colors {isSelected
          ? 'border-[#2680eb] bg-[#2680eb]/18 text-white'
          : 'border-[#363636] bg-[#1d1d1d] text-[#c8c8c8] hover:border-[#4c4c4c]'}"
      >
        <span class="h-3.5 w-3.5 rounded-none border border-white/25 shrink-0" style="background: {sw.hex};"></span>
        <span class="text-[10px] truncate">{sw.name}</span>
      </button>
    {/each}
  </div>
</div>
