import { z } from 'zod/v4';
import { studio, defaultLayerTransform } from '../studio.svelte';
import { paint, paintable, startPaintStroke, continuePaintStroke, endPaintStroke } from '../paint/paintBrush.svelte';
import {
  historyBrush,
  startHistoryStroke,
  continueHistoryStroke,
  endHistoryStroke,
} from '../retouch/historyBrush.svelte';
import { applyDab, emptyField } from '../retouch/liquify';
import { defaultAdjust } from '../layers/adjustLayers';
import { FX_DEFAULTS } from '../layers/layerStyles';
import { puppet, startPuppet, addPin, movePin, finishPuppet, cancelPuppet } from '../layers/puppet.svelte';
import { filmstrip, syncToSelected } from '../batch/filmstrip.svelte';
import { validSurface } from '../util/geometry';
import { reapplySurfaceTextLayer } from '../text/surfaceText';
import { selectionMaskUrl } from '../selection/classicSelect';
import type { RunTool, ToolExecContext, ToolExecResult, ToolGroup } from './tools/types';

const unit = z.number().min(0).max(1),
  percent = z.number().min(0).max(100);
const point = z.tuple([unit, unit]),
  path = z.array(point).min(1).max(512);
const hex = z.string().regex(/^#[0-9a-f]{6}$/i),
  radius = z.number().min(0.001).max(0.5);
const id = z.string().min(1);
function layer(key: string) {
  const found = studio.layers.find((l) => l.id === key);
  if (!found) throw Error('Layer unavailable. Check current layer IDs.');
  return found;
}
function requireEdit(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message);
}
function ok(summary: string, layerId?: string): ToolExecResult {
  return { ok: true, summary, layerId, focusHint: layerId ? 'layer' : 'none' };
}

/** None of these builds on another tool. */
const noOther: RunTool = async (name) => ({ ok: false, summary: `Unknown tool "${name}"` });

/** The editor's own operations. Positions are 0..1 on the uncropped photo; ids come from the document state. */
export const editorTools: ToolGroup = {
  history_action: {
    about: 'Undo, redo, or go back to the start of this agent run.',
    args: '{op:undo|redo|rollback}',
    notes:
      'Rollback restores the start of this agent run. Use for failed edits before retrying. Undo earlier user edits only on request.',
    async run(input, ctx) {
      const { op } = z.object({ op: z.enum(['undo', 'redo', 'rollback']) }).parse(input);
      const index =
        op === 'rollback'
          ? studio.history.findIndex((s) => s.id === ctx.checkpointId)
          : studio.activeHistoryIndex + (op === 'undo' ? -1 : 1);
      requireEdit(studio.history[index] && index !== studio.activeHistoryIndex, 'History step unavailable');
      studio.restoreSnapshot(index);
      return ok('Restored ' + studio.history[index].label);
    },
  },
  batch_sync: {
    about: 'Copies the settings of the open photo to the other selected photos.',
    args: '{ids:[exact selected destination IDs]}',
    notes:
      'Only on explicit batch request. Copies current sync groups from active document to selected others. Not part of single-document undo.',
    async run(input, ctx) {
      const { ids } = z.object({ ids: z.array(id).min(1) }).parse(input);
      const selected = filmstrip.items.filter((t) => t.id !== filmstrip.activeId && filmstrip.selected.includes(t.id));
      requireEdit(
        selected.length === ids.length &&
          selected.every((t) => ids.includes(t.id)) &&
          filmstrip.syncGroups.length &&
          ctx.batchIds?.length === ids.length &&
          ctx.batchIds.every((k) => ids.includes(k)),
        'Select the exact destination photos and sync groups before starting.',
      );
      const count = syncToSelected();
      requireEdit(count === ids.length, 'No active source photo');
      return ok('Synced settings to ' + count + ' selected photos');
    },
  },
  sample_pixel: {
    about: 'Reads the colour of one spot. Changes nothing.',
    args: '{point:[x,y]}',
    notes: 'The point is on the visible cropped preview. Returns RGBA and hex without changing document.',
    async run(input) {
      const {
        point: [x, y],
      } = z.object({ point }).parse(input);
      const url = studio.getCanvasDataUrl?.('image/png', 1, 1);
      requireEdit(url, 'Preview unavailable');
      const img = new Image();
      img.src = url;
      await img.decode();
      const c = document.createElement('canvas').getContext('2d')!;
      c.drawImage(
        img,
        Math.min(img.width - 1, Math.floor(x * img.width)),
        Math.min(img.height - 1, Math.floor(y * img.height)),
        1,
        1,
        0,
        0,
        1,
        1,
      );
      const rgba = [...c.getImageData(0, 0, 1, 1).data];
      return ok(
        '#' +
          rgba
            .slice(0, 3)
            .map((v) => v.toString(16).padStart(2, '0'))
            .join('') +
          ' RGBA ' +
          rgba.join(','),
      );
    },
  },
  edit_text: {
    about: 'Changes an existing text layer: wording, font, size, colour, place, outline, shadow, glow.',
    args: '{id,patch:{text?,font?,weight?,size?:fraction,tracking?:thousandths em,italic?,caps?,underline?,align?,color?,x?,y?,rotation?,opacity?,shadow?,glow?,stroke?}}',
    notes: 'shadow, glow and stroke are booleans.',
    async run(input) {
      const { id: key, patch } = z
        .object({
          id,
          patch: z
            .strictObject({
              text: z.string().max(4000),
              font: z.string().max(150),
              weight: z.number().min(100).max(900),
              tracking: z.number().min(-200).max(2000),
              size: unit.positive(),
              x: unit,
              y: unit,
              rotation: z.number().min(-360).max(360),
              align: z.enum(['left', 'center', 'right']),
              italic: z.boolean(),
              caps: z.boolean(),
              underline: z.boolean(),
              color: hex,
              opacity: percent,
              stroke: z.boolean(),
              shadow: z.boolean(),
              glow: z.boolean(),
            })
            .partial(),
        })
        .parse(input);
      const t = studio.textLayers.find((t) => t.id === key);
      requireEdit(t && Object.keys(patch).length, 'Select an existing text layer and specify changes');
      const { stroke, shadow, glow, ...props } = patch;
      studio.updateTextLayer(
        key,
        {
          ...props,
          stroke: { ...t.stroke, on: stroke ?? t.stroke.on },
          shadow: { ...t.shadow, on: shadow ?? t.shadow.on },
          glow: { ...t.glow, on: glow ?? t.glow.on },
        },
        'Edit text',
      );
      studio.activeTextId = key;
      return ok('Updated text ' + key);
    },
  },
  vector_shape: {
    about: 'Draws or changes an editable shape: rectangle, ellipse, polygon, star, line or arrow.',
    args: '{layerId?:existing shape,kind:rect|ellipse|polygon|star|line|arrow,from:[x,y],to:[x,y],fill?:hex,stroke?:hex,strokeWidth?:px,sides?:integer}',
    notes: 'Omit layerId to create.',
    async run(input) {
      const a = z
        .object({
          layerId: id.optional(),
          kind: z.enum(['rect', 'ellipse', 'polygon', 'star', 'line', 'arrow']),
          from: point,
          to: point,
          fill: hex.optional(),
          stroke: hex.optional(),
          strokeWidth: z.number().min(0).max(500).optional(),
          sides: z.number().int().min(3).max(64).optional(),
        })
        .parse(input);
      const [x0, y0] = a.from,
        [x1, y1] = a.to;
      const line = a.kind === 'line' || a.kind === 'arrow';
      requireEdit(line ? x0 !== x1 || y0 !== y1 : x0 !== x1 && y0 !== y1, 'Empty shape');
      const old = a.layerId ? layer(a.layerId).shape : undefined;
      requireEdit(!a.layerId || old, 'Expected a shape layer');
      const shape = {
        kind: a.kind,
        geom: { x0, y0, x1, y1 },
        fill: a.fill ?? old?.fill ?? studio.fgColor,
        fillOn: !line,
        stroke: a.stroke ?? old?.stroke ?? studio.fgColor,
        strokeOn: line || !!a.stroke || !!old?.strokeOn,
        strokeWidth: a.strokeWidth ?? old?.strokeWidth ?? 4,
        sides: a.sides ?? old?.sides ?? 5,
        arrowEnd: a.kind === 'arrow',
      };
      if (a.layerId) {
        studio.setLayerShape(a.layerId, shape);
        studio.pushSnapshot('Edit shape');
      } else studio.addShapeLayer(shape);
      return ok('Updated ' + a.kind, a.layerId ?? studio.activeLayerId ?? undefined);
    },
  },
  channel_curve: {
    about: 'A tone curve for all channels or for red, green or blue alone, on its own layer.',
    args: '{channel:rgb|r|g|b, points:[[x,y],...]}',
    notes: 'Strictly increasing normalized points. Adds adjustment layer respecting selection.',
    async run(input) {
      const a = z
        .object({ channel: z.enum(['rgb', 'r', 'g', 'b']), points: z.array(point).min(2).max(32) })
        .parse(input);
      requireEdit(
        a.points.every(([x], i) => !i || x > a.points[i - 1][0]),
        'Curve x values must increase',
      );
      const mask = studio.selectedObject ? selectionMaskUrl(studio.selectedObject) : null;
      requireEdit(!studio.selectedObjectId || mask, 'Selection unavailable');
      const spec = defaultAdjust('curves');
      spec.curves![a.channel] = a.points.map(([x, y]) => ({ x, y }));
      studio.addAdjustLayer('curves', { spec, maskDataUrl: mask });
      return ok('Added ' + a.channel + ' curve', studio.activeLayerId ?? undefined);
    },
  },
  edit_gradient: {
    about: 'Changes the colours, direction or kind of an existing gradient fill.',
    args: '{layerId,color?:hex,color2?:hex,from?:[x,y],to?:[x,y],gradient?:linear|radial,alpha?:0..1,alpha2?:0..1}',
    notes: 'Updates existing fill.',
    async run(input) {
      const { layerId, from, to, ...patch } = z
        .strictObject({
          layerId: id,
          color: hex.optional(),
          color2: hex.optional(),
          alpha: unit.optional(),
          alpha2: unit.optional(),
          from: point.optional(),
          to: point.optional(),
          gradient: z.enum(['linear', 'radial']).optional(),
        })
        .parse(input);
      const f = layer(layerId).fill;
      requireEdit(f?.type === 'gradient', 'Expected a gradient fill');
      const fill = { ...f, ...patch, ...(from && { x0: from[0], y0: from[1] }), ...(to && { x1: to[0], y1: to[1] }) };
      requireEdit(
        (fill.x0 ?? 0.5) !== (fill.x1 ?? 0.5) || (fill.y0 ?? 0) !== (fill.y1 ?? 1),
        'Gradient endpoints must differ',
      );
      studio.updateLayer(layerId, { fill });
      studio.pushSnapshot('Edit gradient');
      return ok('Updated gradient stops', layerId);
    },
  },
  layer_style: {
    about: 'Drop shadow, outer glow or outline around a layer.',
    args: '{layerId,effect:dropShadow|outerGlow|stroke,color?:hex,opacity?:0..100,size?:px,on?:boolean}',
    async run(input) {
      const { layerId, effect, ...patch } = z
        .strictObject({
          layerId: id,
          effect: z.enum(['dropShadow', 'outerGlow', 'stroke']),
          color: hex.optional(),
          opacity: percent.optional(),
          size: z.number().min(0).max(400).optional(),
          on: z.boolean().default(true),
        })
        .parse(input);
      const style = layer(layerId).style;
      studio.setLayerStyle(
        layerId,
        { ...style, [effect]: { ...FX_DEFAULTS[effect], ...style?.[effect], ...patch } },
        'Edit ' + effect,
      );
      return ok('Updated ' + effect, layerId);
    },
  },
  layer_structure: {
    about: 'Duplicates, groups, ungroups or clips layers.',
    args: '{op:duplicate|group|ungroup|clip|unclip,ids:[layer ids]}',
    notes: 'Only group takes multiple IDs.',
    async run(input) {
      const { op, ids } = z
        .object({ op: z.enum(['duplicate', 'group', 'ungroup', 'clip', 'unclip']), ids: z.array(id).min(1) })
        .parse(input);
      const ls = ids.map(layer),
        l = ls[0];
      if (op === 'clip')
        requireEdit(
          studio.layers.slice(0, studio.layers.indexOf(l)).some((x) => x.groupId === l.groupId && !x.clip),
          'Clipping requires a base layer below',
        );
      requireEdit(
        new Set(ids).size === ids.length &&
          (op === 'group' || ids.length === 1) &&
          ls.every((x) => x.groupId === l.groupId),
        'Use distinct sibling layers',
      );
      if (op === 'duplicate') studio.duplicateLayer(l.id);
      else if (op === 'group') studio.groupLayers(ids);
      else if (op === 'ungroup') {
        requireEdit(l.kind === 'group', 'Expected group');
        studio.ungroupLayer(l.id);
      } else if (!!l.clip !== (op === 'clip')) studio.toggleClip(l.id);
      return ok('Layer operation ' + op, studio.activeLayerId ?? undefined);
    },
  },
  retouch_path: {
    about: 'Heals or clones along a path: blemishes, dust, wires, small marks.',
    args: '{mode:heal|clone,points:[[x,y],...],source:[x,y],radius:0.001..0.5,opacity?:0..100}',
    notes: 'Source is the matching clean spot for the first point.',
    async run(input) {
      const a = z
        .object({
          mode: z.enum(['heal', 'clone']),
          points: path,
          source: point,
          radius,
          opacity: percent.default(100),
        })
        .parse(input);
      const dx = a.source[0] - a.points[0][0],
        dy = a.source[1] - a.points[0][1];
      requireEdit(
        (dx || dy) && a.points.every(([x, y]) => x + dx >= 0 && x + dx <= 1 && y + dy >= 0 && y + dy <= 1),
        'Choose a separate source inside the photo',
      );
      studio.addRetouchSpot({
        id: crypto.randomUUID(),
        mode: a.mode,
        points: a.points.flat(),
        dx,
        dy,
        radius: a.radius,
        opacity: a.opacity,
        feather: 55,
      });
      return ok('Applied ' + a.mode);
    },
  },
  liquify_path: {
    about: 'Pushes, twirls, shrinks, grows or smooths parts of the photo itself.',
    args: '{mode:push|twirl|pucker|bloat|smooth|restore,points:[[x,y],...],radius:0.001..0.5,strength:0..1}',
    async run(input) {
      requireEdit(!studio.selectedObjectId, 'Liquify works on the base photo. Use a warped cutout for a selection.');
      const a = z
        .object({
          mode: z.enum(['push', 'twirl', 'pucker', 'bloat', 'smooth', 'restore']),
          points: path.max(96),
          radius,
          strength: unit,
        })
        .parse(input);
      const aspect = studio.imageDimensions.width / Math.max(1, studio.imageDimensions.height);
      let field = studio.liquify ?? emptyField(aspect);
      requireEdit(a.mode !== 'push' || a.points.length > 1, 'Push needs a direction');
      for (const [i, [u, v]] of a.points.entries()) {
        const prev = a.points[Math.max(0, i - 1)];
        field = applyDab(
          field,
          { mode: a.mode, u, v, du: u - prev[0], dv: v - prev[1], radius: a.radius, strength: a.strength },
          aspect,
        );
      }
      studio.liquify = field;
      studio.pushSnapshot('Liquify ' + a.mode);
      return ok('Applied ' + a.mode);
    },
  },
  puppet_warp: {
    about: 'Bends a layer at pins, like joints.',
    args: '{layerId,pins:[[startX,startY,endX,endY],...]}',
    notes: 'Include stationary anchors.',
    async run(input) {
      const { layerId, pins } = z
        .object({
          layerId: id,
          pins: z
            .array(z.tuple([unit, unit, unit, unit]))
            .min(2)
            .max(16),
        })
        .parse(input);
      const l = layer(layerId);
      requireEdit(
        !puppet.active && l.visible && !l.surfaceText && ['cutout', 'ai-edit', 'inpaint'].includes(l.kind),
        'Choose a visible raster layer',
      );
      studio.activeLayerId = l.id;
      requireEdit(studio.transformableLayer()?.id === l.id && startPuppet(), 'Cannot warp this layer');
      try {
        const indices = pins.map(([x, y]) => addPin(x, y));
        requireEdit(
          indices.every((n) => n >= 0),
          'Pin lies outside the layer',
        );
        pins.forEach(([, , x, y], i) => movePin(indices[i], x, y));
        finishPuppet();
      } catch (e) {
        cancelPuppet();
        throw e;
      }
      return ok('Applied puppet pins', l.id);
    },
  },
  warp_layer: {
    about: 'Puts a layer into perspective or warps it on a mesh.',
    args: '{layerId,points:[[x,y],...],wrap?:0..1.48}',
    notes: 'Four corners TL TR BR BL or 16 row-major mesh nodes. Projected art takes four corners.',
    async run(input) {
      const {
        layerId,
        points: p,
        wrap,
      } = z.object({ layerId: id, points: path, wrap: z.number().min(0).max(1.48).optional() }).parse(input);
      const l = layer(layerId);
      requireEdit(
        (p.length === 4 || p.length === 16) && !['adjust', 'fill', 'group'].includes(l.kind),
        'Use four corners or sixteen mesh points on artwork',
      );
      const q = { tl: p[0], tr: p[1], br: p[2], bl: p[3] };
      if (p.length === 4) requireEdit(validSurface(q), 'Invalid corners');
      if (l.surfaceText) {
        requireEdit(p.length === 4, 'Surface artwork needs four corners');
        await reapplySurfaceTextLayer(l.id, q, wrap === undefined ? {} : { wrap });
        requireEdit(layer(l.id) !== l, 'Projection was cancelled');
      } else {
        if (p.length === 16)
          for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 10]) {
            requireEdit(validSurface({ tl: p[i], tr: p[i + 1], br: p[i + 5], bl: p[i + 4] }), 'Folded mesh cell');
          }
        const pts = p.length === 4 ? [p[0], p[1], p[3], p[2]] : p;
        studio.updateLayer(l.id, {
          transform: { ...defaultLayerTransform(), mesh: { n: p.length === 4 ? 1 : 3, pts: pts.flat() } },
        });
        studio.pushSnapshot('Warp layer');
      }
      return ok('Applied perspective', l.id);
    },
  },
  brush_stroke: {
    about: 'Paints with a brush or pencil, erases, smudges, or paints an earlier history step back in.',
    args: '{mode:brush|pencil|eraser|smudge|history,points:[[x,y],...],size:diameter px,color?:#rrggbb,opacity?:0..100,sourceId?:history id}',
    notes: 'Uses active layer.',
    async run(input, ctx) {
      const a = z
        .object({
          mode: z.enum(['brush', 'pencil', 'eraser', 'smudge', 'history']),
          points: path,
          size: z.number().min(1).max(800),
          color: hex.optional(),
          opacity: percent.default(100),
          sourceId: id.optional(),
        })
        .parse(input);
      requireEdit(!paint.busy && !historyBrush.busy, 'Brush busy');
      const [first, ...rest] = a.points;
      const before = studio.history;
      if (a.mode === 'history') {
        requireEdit(!a.sourceId || studio.history.some((s) => s.id === a.sourceId), 'Unknown history source');
        const old = { size: historyBrush.size, source: historyBrush.source, opacity: historyBrush.opacity };
        try {
          const { width, height } = studio.imageDimensions;
          historyBrush.size = Math.min(0.5, a.size / (2 * Math.max(1, Math.min(width, height))));
          historyBrush.source = a.sourceId ?? null;
          historyBrush.opacity = a.opacity;
          await startHistoryStroke(...first, false);
          if (!ctx.signal.aborted) for (const pt of rest) continueHistoryStroke(...pt);
        } finally {
          endHistoryStroke();
          Object.assign(historyBrush, old);
        }
      } else {
        requireEdit(
          a.mode !== 'eraser' || (paintable(studio.activeLayer) && studio.activeLayer.visible),
          'Choose a visible paint layer to erase',
        );
        const old = { size: paint.size, mode: paint.mode, opacity: paint.opacity },
          fg = studio.fgColor;
        try {
          paint.mode = a.mode;
          paint.size = a.size;
          paint.opacity = a.opacity;
          if (a.color) studio.fgColor = a.color;
          await startPaintStroke(...first, 1);
          if (!ctx.signal.aborted) for (const pt of rest) continuePaintStroke(...pt, 1);
        } finally {
          const saved = endPaintStroke(...a.points[a.points.length - 1]);
          Object.assign(paint, old);
          studio.fgColor = fg;
          await saved;
        }
      }
      requireEdit(studio.history !== before, 'Stroke could not be committed');
      return ok('Applied ' + a.mode, studio.activeLayerId ?? undefined);
    },
  },
};

/** Runs one of them, or returns nothing when it has no such name. Wrong arguments come back as a message. */
export async function editorCommand(
  name: string,
  input: unknown,
  ctx: ToolExecContext,
): Promise<ToolExecResult | undefined> {
  if (ctx.signal.aborted) return { ok: false, summary: 'Aborted' };
  if (!Object.hasOwn(editorTools, name)) return undefined;
  try {
    return await editorTools[name].run(input as Record<string, unknown>, ctx, noOther);
  } catch (e) {
    return {
      ok: false,
      summary:
        e instanceof z.ZodError
          ? 'Invalid arguments: ' +
            e.issues
              .map((i) => i.path.join('.') + ' ' + i.message)
              .join(', ')
              .slice(0, 320)
          : e instanceof Error
            ? e.message
            : 'Editor operation failed',
    };
  }
}
