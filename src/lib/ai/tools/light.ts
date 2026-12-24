/** Light, colour and effects, on the whole photo or one layer. */
import { studio, type ToneControlKey } from '../../studio.svelte';
import { getFilterDef, type ToolTarget } from '../../effects/filters';
import { layerScope } from '../../layers/layerScope.svelte';
import {
  addLayerEffect,
  canFilter,
  layerEffect,
  layerTone,
  removeSmartFilter,
  setLayerTone,
} from '../../layers/smartObjects';
import { aiCursor } from '../aiCursor.svelte';
import type { ToolGroup } from './types';
import { VALID_TONE_KEYS, resolveTargetLayer } from './shared';
import { ensureOpenUIToneControlsMounted } from './controls';

export const lightTools: ToolGroup = {
  set_photo_adjustments: {
    about: `Adjust global whole-photo tone/color sliders ONLY when the user asked to grade/brighten/darken/warm/cool/sharpen the whole photo.`,
    args: `{ adjustments: { exposure?, contrast?, highlights?, shadows?, whites?, blacks?, warmth?, tint?, vibrance?, saturation?, hue?, sharpen?, clarity?, dehaze?, denoise?, blur?, vignette?, grain?, fade? } }`,
    async run(args, ctx) {
      const { signal } = ctx;
      const adj = (args.adjustments ?? args) as Record<string, unknown>;
      const validEntries: Array<[ToneControlKey, number]> = [];
      for (const [k, rawVal] of Object.entries(adj)) {
        if (!VALID_TONE_KEYS.has(k as ToneControlKey)) continue;
        const val = Number(rawVal);
        if (!Number.isFinite(val)) continue;
        validEntries.push([k as ToneControlKey, val]);
      }
      if (validEntries.length === 0) {
        return { ok: false, summary: 'No valid adjustment keys provided' };
      }

      layerScope.use(null);
      aiCursor.setThought('Opening live OpenUI tone sliders…');
      await ensureOpenUIToneControlsMounted(
        validEntries.map(([k]) => k),
        'Live Tone Grading',
        signal,
      );

      const applied: string[] = [];
      for (const [key, val] of validEntries) {
        const min =
          key === 'hue' ? -180 : ['sharpen', 'denoise', 'blur', 'vignette', 'grain', 'fade'].includes(key) ? 0 : -100;
        const max = key === 'hue' ? 180 : 100;
        const target = Math.max(min, Math.min(max, Math.round(val)));
        const from = studio.adjustments[key] ?? 0;
        await aiCursor.dragElementSlider({
          selector: `[data-ai-control="tone:${key}"]`,
          label: key.charAt(0).toUpperCase() + key.slice(1),
          min,
          max,
          from,
          to: target,
          signal,
          useInput: true,
          onStep: (v) => studio.setAdjustment(key, v),
        });
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
        if (studio.adjustments[key] !== target) {
          return { ok: false, summary: 'Could not verify ' + key + '. Read the live values before retrying.' };
        }
        applied.push(`${key}=${target}`);
      }
      if (applied.length > 0) {
        studio.pushSnapshot(`AI Tone (${applied.slice(0, 3).join(', ')})`);
        return {
          ok: true,
          summary: `Verified photo adjustments: ${applied.join(', ')}`,
          focusHint: 'photo',
          mutatedGlobalPhoto: true,
        };
      }
      return { ok: false, summary: 'No valid adjustment keys provided' };
    },
  },

  apply_effect: {
    about: `Apply one of the built-in effects in EFFECTS below. Use its exact id and parameter names. With maskId it stays inside that mask.`,
    args: `{ tool: string, maskId?: string, params?: Record<string, number|string>, target?: "photo"|"object"|"background"|"layer", layerId?: string }`,
    notes: `target "layer" puts it on one layer only (a grabbed, pasted or added picture, a shape, a repair), and it moves with that layer.
target "photo" is the whole picture, "object" only the selected mask, "background" everything but it. Effects that move or blend neighbouring pixels (glitch, blur, waves, halftone) show little on a flat single-colour area.`,
    async run(args, ctx) {
      const { signal, thought } = ctx;
      const toolId = String(args.tool ?? '').trim();
      const def = getFilterDef(toolId);
      if (!def) {
        return { ok: false, summary: `Unknown effect "${toolId}". Choose a valid Vibegraph effect id.` };
      }
      const target = (
        ['photo', 'object', 'background'].includes(String(args.target)) ? String(args.target) : 'photo'
      ) as ToolTarget;
      const onLayer = args.target === 'layer' || typeof args.layerId === 'string';
      const params = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, unknown>;
      const known = def.params.map((s) => s.key);
      const unknown = Object.keys(params).filter((k) => !known.includes(k));
      if (unknown.length)
        return {
          ok: false,
          summary: `${toolId} has no ${unknown.join(', ')}. Its parameters: ${known.join(', ') || 'none'}.`,
        };
      aiCursor.setThought(thought || 'Applying ' + def.name);
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      if (onLayer) {
        const layer = resolveTargetLayer(typeof args.layerId === 'string' ? args.layerId : layerScope.layer?.id);
        if (!layer || !canFilter(layer))
          return { ok: false, summary: 'No layer here can take effects. Check layerId.' };
        studio.activeLayerId = layer.id;
        layerScope.use(layer.id);
        addLayerEffect(layer.id, toolId, params, `AI: ${def.name} on ${layer.name}`);
        const set = layerEffect(studio.activeLayer, toolId)?.fx?.params;
        return {
          ok: true,
          summary: `Applied "${def.name}" (${toolId}) to layer "${layer.name}" only, with ${JSON.stringify(set)}.`,
          focusHint: 'layer',
          layerId: layer.id,
        };
      }
      const existing = studio.getFilter(toolId);
      if (
        target !== 'photo' &&
        (!studio.selectedObjectId ||
          (existing && (existing.target !== target || existing.objectId !== studio.selectedObjectId)))
      ) {
        return {
          ok: false,
          summary: studio.selectedObjectId
            ? `${def.name} is already used on ${existing?.target ?? 'something else'}. Remove it with remove_effect first, or use target "${existing?.target ?? 'photo'}".`
            : `Nothing is selected for target "${target}". Use target "photo", or make a mask first.`,
        };
      }
      studio.applyTool(toolId, params, target, `AI: ${def.name}`);
      return {
        ok: true,
        summary: `Applied "${def.name}" (${toolId}) on ${target} with ${JSON.stringify(studio.getFilter(toolId)?.params ?? {})}.`,
        focusHint: target === 'object' ? 'mask' : 'photo',
        mutatedGlobalPhoto: target === 'photo',
      };
    },
  },

  adjust_layer: {
    about: `Light and colour sliders on one layer only: brighten, darken, warm, saturate, fade, blur... Values are absolute, 0 is unchanged. The photo around it stays as it is.`,
    args: `{ layerId?: string, adjustments: { exposure?, contrast?, highlights?, shadows?, whites?, blacks?, warmth?, tint?, vibrance?, saturation?, hue?, sharpen?, clarity?, dehaze?, denoise?, blur?, grain?, fade? } }`,
    async run(args, ctx) {
      const { signal, thought } = ctx;
      const layer = resolveTargetLayer(typeof args.layerId === 'string' ? args.layerId : layerScope.layer?.id);
      if (!layer || !canFilter(layer)) return { ok: false, summary: 'No layer here can be adjusted. Check layerId.' };
      const given = (args.adjustments ?? {}) as Record<string, unknown>;
      const values: Partial<Record<ToneControlKey, number>> = {};
      for (const [key, raw] of Object.entries(given)) {
        const v = Number(raw);
        if (!VALID_TONE_KEYS.has(key as ToneControlKey) || !Number.isFinite(v)) continue;
        const low = ['sharpen', 'denoise', 'blur', 'vignette', 'grain', 'fade'].includes(key) ? 0 : -100;
        values[key as ToneControlKey] = Math.round(
          key === 'hue' ? Math.max(-180, Math.min(180, v)) : Math.max(low, Math.min(100, v)),
        );
      }
      const keys = Object.keys(values) as ToneControlKey[];
      if (!keys.length) return { ok: false, summary: 'No valid adjustment keys provided' };
      studio.activeLayerId = layer.id;
      layerScope.use(layer.id);
      aiCursor.setThought(thought || `Adjusting ${layer.name}…`);
      await ensureOpenUIToneControlsMounted(keys, layer.name, signal);
      for (const key of keys) {
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
        await aiCursor.dragElementSlider({
          selector: `[data-ai-control="tone:${key}"]`,
          label: key.charAt(0).toUpperCase() + key.slice(1),
          min: key === 'hue' ? -180 : -100,
          max: key === 'hue' ? 180 : 100,
          from: layerTone(studio.activeLayer, key),
          to: values[key]!,
          signal,
          stillValid: () => layerScope.layer?.id === layer.id,
          onStep: (v) => setLayerTone(layer.id, { [key]: v }),
        });
      }
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      setLayerTone(layer.id, values, `AI: adjust ${layer.name}`);
      return {
        ok: true,
        summary: `Adjusted layer "${layer.name}" only: ${JSON.stringify(values)}.`,
        focusHint: 'layer',
        layerId: layer.id,
      };
    },
  },

  remove_effect: {
    about: `Remove an active effect by tool id, from the photo or, with layerId, from that layer.`,
    args: `{ tool: string, layerId?: string }`,
    async run(args) {
      const toolId = String(args.tool ?? '').trim();
      if (typeof args.layerId === 'string') {
        const on = layerEffect(
          studio.layers.find((l) => l.id === args.layerId),
          toolId,
        );
        if (!on) return { ok: false, summary: 'That layer does not have this effect.' };
        removeSmartFilter(args.layerId, on.id);
        return { ok: true, summary: `Removed effect "${toolId}" from the layer`, focusHint: 'layer' };
      }
      if (!toolId || !studio.filters.some((filter) => filter.tool === toolId)) {
        return { ok: false, summary: 'That effect is not active.' };
      }
      studio.removeTool(toolId);
      return { ok: true, summary: `Removed effect "${toolId}"`, focusHint: 'photo' };
    },
  },
};
