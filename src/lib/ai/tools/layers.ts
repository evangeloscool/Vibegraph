/** Making layers and changing how they look and where they sit. */
import { gradientFill } from '../gradient';
import { movedOffset } from '../../text/surfaceMotion';
import { defaultLayerTransform, studio, type BlendMode } from '../../studio.svelte';
import { adjustmentLayer, fillColor } from '../editTools';
import { SMART_FILTERS, addSmartFilter, setSmartFilter, type SmartFilterKind } from '../../layers/smartObjects';
import { aiCursor } from '../aiCursor.svelte';
import { objectMask, maskDims, maskToUrl } from '../../selection/classicSelect';
import { reapplySurfaceTextLayer } from '../../text/surfaceText';
import type { ToolGroup } from './types';
import { VALID_BLEND_MODES, resolveTargetLayer } from './shared';

const VALID_SMART_FILTERS = new Set<SmartFilterKind>(SMART_FILTERS.map((f) => f.kind));

export const layerTools: ToolGroup = {
  fill_color: {
    about: `The paint bucket, and Fill: solid colour on its own layer. Covers whatever is there, so it works on black, white and flat art where tints can't.`,
    args: `{ color: "#rrggbb", target?: "selection"|"outside"|"photo", points?: [{ x, y }], tolerance?: 0..255, connected?: boolean, blend?: "normal"|"screen"|"multiply"|"overlay"|"color"|"lighten"|"darken", opacity?: 1..100, layerId?: string, frame?: "view" }`,
    notes: `Without points it fills the whole target. With points it pours from each one over touching similar pixels (connected:false = similar pixels everywhere), inside the target. layerId changes an existing fill instead.
blend decides what survives: normal = flat colour. screen or lighten = black becomes the colour, white lines and highlights stay. multiply or darken = white becomes the colour, black lines stay. color = hue only, brightness stays (nothing on black or white).`,
    run: async (args) => fillColor(args),
  },

  adjustment_layer: {
    about: `Photoshop-style adjustment on its own layer.`,
    args: `{ kind: "brightness"|"levels"|"exposure"|"vibrance"|"hueSat"|"colorBalance"|"blackWhite"|"photoFilter"|"invert"|"posterize"|"threshold"|"gradientMap"|"selective"|"channelMixer", settings?: object, target?: "selection"|"outside"|"photo" }`,
    notes: `settings by kind: brightness {brightness -150..150, contrast -50..100}; exposure {exposure -5..5 stops}; vibrance {vibrance, saturation}; hueSat {hue -180..180, saturation, lightness -100..100, colorize: boolean (hue 0..360)}; colorBalance {balance: {shadows|midtones|highlights: [cyan-red, magenta-green, yellow-blue]}}; photoFilter {color, density 0..100}; posterize {steps}; threshold {level 1..255}; gradientMap {stops: [{pos 0..1, color}]} maps dark to light; invert {}.`,
    run: async (args) => adjustmentLayer(args),
  },

  gradient_recolor: {
    about: `Apply two colours to existing pixels while retaining texture and luminance. Editable fill layer.
Keeps the brightness underneath, so it can't show on pure black or white: solid:true covers instead.`,
    args: `{color:"#rrggbb", color2:"#rrggbb", solid?:boolean, angle?:number, gradient?:"linear"|"radial", target:"base"|"selection"|"outside"}`,
    notes: `0 degrees is left to right, 90 top to bottom. base is the background photo under existing layers. selection uses the selected mask, outside protects a selected foreground.`,
    async run(args) {
      const fill = gradientFill(args);
      const target = args.target;
      if (!fill || !studio.hasImage || !['base', 'selection', 'outside'].includes(String(target)))
        return { ok: false, summary: 'Provide two hex colours and a valid gradient target.' };
      let maskDataUrl: string | null = null;
      if (target !== 'base') {
        const { w, h } = maskDims();
        const mask = studio.selectedObject && objectMask(studio.selectedObject, w, h, true);
        if (!mask || !mask.a.some(Boolean)) return { ok: false, summary: 'Select the subject or background first.' };
        if (target === 'outside') for (let i = 0; i < mask.a.length; i++) mask.a[i] = 255 - mask.a[i];
        if (!mask.a.some(Boolean)) return { ok: false, summary: 'No pixels outside the selection.' };
        maskDataUrl = maskToUrl(mask);
      }
      const name = target === 'selection' ? 'Selection gradient' : 'Background gradient';
      const layer = studio.addLayer(
        {
          name,
          kind: 'fill',
          fill,
          imageUrl: '',
          visible: true,
          opacity: 100,
          blendMode: args.solid === true ? 'source-over' : 'color',
          maskDataUrl,
          maskEnabled: !!maskDataUrl,
        },
        name,
        0,
      );
      return {
        ok: true,
        layerId: layer.id,
        focusHint: 'layer',
        summary:
          name + (args.solid === true ? ' applied as solid colour.' : ' applied with original texture preserved.'),
      };
    },
  },

  set_layer_blend: {
    about: `Change a layer's blendMode (crucial when a graphic/text/cutout looks too dark, muddy, or invisible — e.g. switch "multiply" to "source-over" (Normal) or "screen" on dark painted surfaces!).`,
    args: `{ layerId?: string, blendMode: "source-over"|"multiply"|"screen"|"overlay"|"soft-light"|"hard-light"|"color"|"luminosity"|"darken"|"lighten"|"lighter" }`,
    async run(args, ctx) {
      const { signal } = ctx;
      const layer = resolveTargetLayer(typeof args.layerId === 'string' ? args.layerId : undefined);
      if (!layer) return { ok: false, summary: 'No target layer found' };
      const blendMode = String(args.blendMode ?? 'source-over') as BlendMode;
      if (!VALID_BLEND_MODES.has(blendMode)) {
        return { ok: false, summary: `Invalid blend mode "${blendMode}"` };
      }
      studio.activeLayerId = layer.id;
      await aiCursor.wait(20, signal);
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      await aiCursor.clickElement(
        '[data-ai-control="layer:blend"]',
        `Blend → ${blendMode === 'source-over' ? 'Normal' : blendMode}`,
        260,
        signal,
      );
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      if (studio.activeLayerId !== layer.id) return { ok: false, summary: 'Active layer changed' };
      studio.updateLayer(layer.id, { blendMode });
      if (studio.layers.find((l) => l.id === layer.id)?.blendMode !== blendMode) {
        return { ok: false, summary: 'Could not verify blend mode.' };
      }
      studio.pushSnapshot(`Blend: ${layer.name} (${blendMode})`);
      return {
        ok: true,
        summary: `Changed layer "${layer.name}" blendMode to "${blendMode}"`,
        focusHint: 'layer',
        layerId: layer.id,
      };
    },
  },

  set_layer_opacity: {
    about: `Change a layer's opacity (0..100).`,
    args: `{ layerId?: string, opacity: number }`,
    async run(args, ctx) {
      const { signal } = ctx;
      const layer = resolveTargetLayer(typeof args.layerId === 'string' ? args.layerId : undefined);
      if (!layer) return { ok: false, summary: 'No target layer found' };
      const opacity = Math.max(0, Math.min(100, Math.round(Number(args.opacity ?? 100))));
      if (!Number.isFinite(opacity)) return { ok: false, summary: 'Invalid layer opacity' };
      studio.activeLayerId = layer.id;
      await aiCursor.wait(20, signal);
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      await aiCursor.dragElementSlider({
        selector: '[data-ai-control="layer:opacity"]',
        label: `${layer.name} Opacity`,
        min: 0,
        max: 100,
        from: layer.opacity,
        to: opacity,
        unit: '%',
        signal,
        useInput: true,
        stillValid: () => studio.activeLayerId === layer.id,
        onStep: (v) => studio.updateLayer(layer.id, { opacity: v }),
      });
      if (signal.aborted || studio.layers.find((l) => l.id === layer.id)?.opacity !== opacity) {
        return { ok: false, summary: 'Layer opacity change was interrupted.' };
      }
      studio.pushSnapshot(`Opacity: ${layer.name} (${opacity}%)`);
      return {
        ok: true,
        summary: `Set layer "${layer.name}" opacity to ${opacity}%`,
        focusHint: 'layer',
        layerId: layer.id,
      };
    },
  },

  add_layer_smart_filter: {
    about: `Add or tune a non-destructive per-layer Smart Filter (ONLY affects that layer, never mutates the whole photo!).`,
    args: `{ layerId?: string, kind: "blur"|"sharpen"|"noise"|"brightness"|"contrast"|"saturation"|"hue"|"grayscale"|"invert"|"pixelate", amount: number }`,
    async run(args, ctx) {
      const { signal } = ctx;
      const layer = resolveTargetLayer(typeof args.layerId === 'string' ? args.layerId : undefined);
      if (!layer) return { ok: false, summary: 'No target layer found' };
      const kind = String(args.kind ?? '') as SmartFilterKind;
      if (!VALID_SMART_FILTERS.has(kind)) {
        return { ok: false, summary: `Unknown smart filter "${kind}". Valid: ${[...VALID_SMART_FILTERS].join(', ')}` };
      }
      const info = SMART_FILTERS.find((f) => f.kind === kind)!;
      const rawAmount = Number(args.amount ?? info.def);
      if (!Number.isFinite(rawAmount)) return { ok: false, summary: 'Invalid smart filter value' };
      const increment = info.step ?? 1;
      const amount = Math.max(info.min, Math.min(info.max, Math.round(rawAmount / increment) * increment));
      studio.activeLayerId = layer.id;
      await aiCursor.wait(20, signal);
      if (signal.aborted) return { ok: false, summary: 'Aborted' };

      const existing = (layer.smartFilters ?? []).find((f) => f.kind === kind);
      if (existing) {
        await aiCursor.dragElementSlider({
          selector: `[data-ai-control="layer:filter:${kind}"]`,
          label: `${info.label}`,
          min: info.min,
          max: info.max,
          from: existing.amount,
          to: amount,
          unit: info.unit,
          step: increment,
          stillValid: () => studio.activeLayerId === layer.id,
          signal,
          onStep: (v) => setSmartFilter(layer.id, existing.id, { amount: v, on: true }),
        });
      } else {
        await aiCursor.clickElement(
          '[data-ai-control="layer:add-filter"]',
          `+ Smart Filter: ${info.label}`,
          240,
          signal,
        );
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
        addSmartFilter(layer.id, kind);
        const updatedLayer = studio.layers.find((l) => l.id === layer.id);
        const created = updatedLayer?.smartFilters?.find((f) => f.kind === kind);
        if (created) setSmartFilter(layer.id, created.id, { amount, on: true });
      }
      const current = studio.layers.find((l) => l.id === layer.id)?.smartFilters?.find((f) => f.kind === kind);
      if (signal.aborted || !current?.on || current.amount !== amount) {
        return { ok: false, summary: 'Could not verify the layer filter.' };
      }
      return {
        ok: true,
        summary: `Applied per-layer Smart Filter ${info.label} (${amount}${info.unit}) to "${layer.name}"`,
        focusHint: 'layer',
        layerId: layer.id,
      };
    },
  },

  transform_layer: {
    about: `Move (dx, dy in normalized -0.5..0.5 canvas fraction), scale (scaleX, scaleY), or rotate (rotation deg) a layer. Re-projects surface perspective automatically if it is a surface layer.`,
    args: `{ layerId?: string, dx?: number, dy?: number, scaleX?: number, scaleY?: number, rotation?: number }`,
    async run(args, ctx) {
      const { signal } = ctx;
      const layer = resolveTargetLayer(typeof args.layerId === 'string' ? args.layerId : undefined);
      if (!layer) return { ok: false, summary: 'No target layer found' };
      const transform = layer.transform ?? defaultLayerTransform();
      const dx = Number.isFinite(Number(args.dx)) ? Number(args.dx) : 0;
      const dy = Number.isFinite(Number(args.dy)) ? Number(args.dy) : 0;
      const scaleX = Number.isFinite(Number(args.scaleX))
        ? Math.max(0.1, Math.min(4, Number(args.scaleX)))
        : transform.scaleX;
      const scaleY = Number.isFinite(Number(args.scaleY))
        ? Math.max(0.1, Math.min(4, Number(args.scaleY)))
        : transform.scaleY;
      const rotation = Number.isFinite(Number(args.rotation)) ? Number(args.rotation) : transform.rotation;

      aiCursor.setThought(`Adjusting ${layer.name} position…`);
      if (signal.aborted) return { ok: false, summary: 'Aborted' };

      if (layer.surfaceText && (dx !== 0 || dy !== 0)) {
        const q = layer.surfaceText.quad;
        const x = (q.tl[0] + q.tr[0] + q.bl[0] + q.br[0]) / 4;
        const y = (q.tl[1] + q.tr[1] + q.bl[1] + q.br[1]) / 4;
        const offset = movedOffset(layer.surfaceText, [x, y], [x + dx, y + dy]);
        await reapplySurfaceTextLayer(layer.id, undefined, { offset });
      } else {
        studio.updateLayer(layer.id, {
          transform: {
            ...transform,
            x: transform.x + dx,
            y: transform.y + dy,
            scaleX,
            scaleY,
            rotation,
          },
        });
      }
      studio.pushSnapshot(`Transform ${layer.name}`);
      return {
        ok: true,
        summary: `Transformed layer "${layer.name}"`,
        focusHint: 'layer',
        layerId: layer.id,
      };
    },
  },

  manage_layer: {
    about: `Show, hide, delete, reorder, or toggle mask on a layer.`,
    args: `{ layerId?: string, action: "show"|"hide"|"delete"|"move_up"|"move_down"|"toggle_mask"|"select" }`,
    async run(args) {
      const layer = resolveTargetLayer(typeof args.layerId === 'string' ? args.layerId : undefined);
      if (!layer) return { ok: false, summary: 'No target layer found' };
      const action = String(args.action ?? '');
      if (action === 'show') studio.updateLayer(layer.id, { visible: true });
      else if (action === 'hide') studio.updateLayer(layer.id, { visible: false });
      else if (action === 'delete') studio.deleteLayer(layer.id);
      else if (action === 'move_up') studio.moveLayer(layer.id, 'up');
      else if (action === 'move_down') studio.moveLayer(layer.id, 'down');
      else if (action === 'toggle_mask') studio.updateLayer(layer.id, { maskEnabled: !layer.maskEnabled });
      else if (action === 'select') studio.activeLayerId = layer.id;
      else return { ok: false, summary: `Unknown manage_layer action "${action}"` };
      studio.pushSnapshot(`Layer ${action}: ${layer.name}`);
      return { ok: true, summary: `Layer "${layer.name}": ${action}`, focusHint: 'layer', layerId: layer.id };
    },
  },
};
