<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    control: z.enum([
      'exposure',
      'contrast',
      'highlights',
      'shadows',
      'whites',
      'blacks',
      'warmth',
      'tint',
      'vibrance',
      'saturation',
      'hue',
      'sharpen',
      'clarity',
      'dehaze',
      'denoise',
      'blur',
      'vignette',
      'grain',
      'fade',
    ]),
    label: z.string(),
    min: z.number(),
    max: z.number(),
    unit: z.string().optional(),
    value: z.number().optional(),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { untrack } from 'svelte';
  import SliderRow from './SliderRow.svelte';
  import { studio } from '../studio.svelte';
  import { layerScope } from '../layers/layerScope.svelte';
  import { layerTone, setLayerTone } from '../layers/smartObjects';
  import { claimAiApply, scheduleAiSnapshot } from './aiApply';
  import { aiCursor } from '../ai/aiCursor.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  /** Sliders work on the picked layer, or on the whole photo. */
  let value = $derived(
    layerScope.layer ? layerTone(layerScope.layer, props.control) : (studio.adjustments[props.control] ?? 0),
  );
  function set(next: number) {
    const layer = layerScope.layer;
    if (layer) setLayerTone(layer.id, { [props.control]: next });
    else studio.setAdjustment(props.control, next);
  }

  // A value the AI chose is applied once per panel, by the AI cursor
  $effect(() => {
    const v = props.value;
    const key = props.control;
    if (typeof v !== 'number' || !Number.isFinite(v) || studio.isStreamingUI) return;
    untrack(() => {
      if (!claimAiApply(`tone:${key}`)) return;
      const target = Math.max(props.min, Math.min(props.max, Math.round(v)));
      const from = value;
      aiCursor.animateSlider({
        selector: `[data-ai-control="tone:${key}"]`,
        label: props.label,
        min: props.min,
        max: props.max,
        from,
        to: target,
        unit: props.unit,
        useInput: true,
        onStep: set,
        onDone: () => scheduleAiSnapshot(),
      });
    });
  });
</script>

<SliderRow
  control="tone:{props.control}"
  label={props.label}
  {value}
  min={props.min}
  max={props.max}
  unit={props.unit}
  onchange={set}
/>
