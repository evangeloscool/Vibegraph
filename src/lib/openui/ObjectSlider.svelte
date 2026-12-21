<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    control: z.enum([
      'shadows',
      'skinSmoothing',
      'teethWhitening',
      'brightness',
      'saturation',
      'hue',
      'blur',
      'tintStrength',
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
  import { studio } from '../studio.svelte';
  import SliderRow from './SliderRow.svelte';
  import { claimAiApply, scheduleAiSnapshot } from './aiApply';
  import { aiCursor } from '../ai/aiCursor.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  // A value the AI chose is applied once per panel, by the AI cursor
  $effect(() => {
    const v = props.value;
    const key = props.control;
    if (typeof v !== 'number' || !Number.isFinite(v) || studio.isStreamingUI) return;
    untrack(() => {
      if (!studio.selectedObjectId || !claimAiApply(`obj:${studio.selectedObjectId}:${key}`)) return;
      const target = Math.max(props.min, Math.min(props.max, Math.round(v)));
      const objectId = studio.selectedObjectId;
      const from = studio.selectedObject?.localEdit[key] ?? 0;
      aiCursor.animateSlider({
        selector: `[data-ai-control="obj:${key}"]`,
        label: props.label,
        min: props.min,
        max: props.max,
        from,
        to: target,
        unit: props.unit,
        stillValid: () => studio.selectedObjectId === objectId,
        useInput: true,
        onStep: (val) => studio.updateObjectEdit(objectId, { [key]: val }),
        onDone: () => scheduleAiSnapshot(),
      });
    });
  });

  const set = (value: number) =>
    studio.updateSelectedObjectEdit(value === 0 ? { [props.control]: 0 } : { [props.control]: value, removed: false });
</script>

<SliderRow
  control="obj:{props.control}"
  label={props.label}
  value={studio.selectedObject?.localEdit[props.control] ?? 0}
  min={props.min}
  max={props.max}
  unit={props.unit}
  onchange={set}
/>
