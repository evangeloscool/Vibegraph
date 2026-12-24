/**
 * What the agent is told about the document. Only what is set: a long list of defaults hides what matters.
 * Layers, masks and texts go by their short names (agent/refs.ts), which are also drawn on the map it sees.
 */
import { filmstrip } from '../../batch/filmstrip.svelte';
import { defaultAdjustments, studio, type StudioLayer } from '../../studio.svelte';
import { layerScope } from '../../layers/layerScope.svelte';
import { defaultObjectEdit, type SceneObject } from '../../selection/sceneObjects';
import { availableControl } from '../aiCursor.svelte';
import { adjustmentCount, maskAdjustment, maskGradient } from '../../selection/masks';
import { maskDims, objectMask } from '../../selection/classicSelect';
import { savedPenPaths } from '../../selection/maskToPenPath';
import { shownAt } from '../agent/pictures';
import type { DocumentParts, RefBook } from '../agent/refs';

const r3 = (v: number) => +v.toFixed(3);
const box3 = (b: { x: number; y: number; w: number; h: number }) => ({
  x: r3(b.x),
  y: r3(b.y),
  w: r3(b.w),
  h: r3(b.h),
});

/** Everything that gets a short name. */
export const documentParts = (): DocumentParts => ({
  layers: [...studio.layers].reverse().map(({ id, name }) => ({ id, name })),
  masks: studio.sceneObjects.filter((o) => o.maskDataUrl).map((o) => ({ id: o.id, name: o.shortLabel })),
  texts: studio.textLayers.map((t) => ({ id: t.id, name: t.text })),
});

/** The entries that differ from "nothing done". */
function set<T extends object>(o: T): Partial<T> | undefined {
  const kept = Object.entries(o).filter(([, v]) => v !== 0 && v !== null && v !== undefined && v !== false && v !== '');
  return kept.length ? (Object.fromEntries(kept) as Partial<T>) : undefined;
}

/** The entries that are not at their starting value. */
function changed<T extends object>(now: T, start: T): Partial<T> | undefined {
  const kept = Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(start[k as keyof T]));
  return kept.length ? (Object.fromEntries(kept) as Partial<T>) : undefined;
}

const shares = new Map<string, number>();
/** How much of the photo a mask covers, in percent. */
function coverage(o: SceneObject): number | undefined {
  const key = `${o.id}|${o.maskDataUrl!.length}|${o.maskDataUrl!.slice(-32)}|${!!o.maskInverted}`;
  const known = shares.get(key);
  if (known !== undefined) return known;
  const { w, h } = maskDims();
  const m = objectMask(o, w, h);
  if (!m) return undefined;
  let n = 0;
  for (const v of m.a) if (v >= 128) n++;
  if (shares.size > 60) shares.clear();
  const share = +((100 * n) / m.a.length).toFixed(1);
  shares.set(key, share);
  return share;
}

function describeLayer(l: StudioLayer, refs: RefBook) {
  const at = shownAt(l);
  return {
    ref: refs.ref(l.id),
    name: l.name,
    kind: l.kind,
    ...(l.visible ? {} : { hidden: true }),
    ...(l.opacity === 100 ? {} : { opacity: l.opacity }),
    ...(l.blendMode === 'source-over' ? {} : { blendMode: l.blendMode }),
    shownAt: at ? box3(at) : 'whole photo',
    rotation: l.transform?.rotation || undefined,
    hasMask: l.maskDataUrl ? (l.maskEnabled ? true : 'switched off') : undefined,
    inGroup: refs.ref(l.groupId) ?? undefined,
    clippedToLayerBelow: l.clip || undefined,
    grabbed: l.grabbed || undefined,
    fill: l.fill,
    adjusts: l.adjust?.kind,
    shapeKind: l.shape?.kind,
    shape: l.shape?.geom,
    styleEffects: l.style ? Object.keys(l.style) : undefined,
    onSurface: l.surfaceText ? { quad: l.surfaceText.quad, wrap: l.surfaceText.wrap } : undefined,
    filters: l.smartFilters?.length
      ? l.smartFilters.map((f) => ({
          kind: f.kind,
          amount: f.amount,
          ...(f.on ? {} : { off: true }),
          effect: f.fx?.tool,
          params: f.fx?.params,
          adjustments: f.tone,
        }))
      : undefined,
  };
}

function describeMask(o: SceneObject, refs: RefBook) {
  const cr = studio.contentRect;
  const selected = o.id === studio.selectedObjectId;
  return {
    ref: refs.ref(o.id),
    name: o.shortLabel,
    ...(selected ? { selected: true } : {}),
    // On the photo, like every other position. Masks keep theirs on the stage around it.
    box: box3({
      x: (o.box.x - cr.x) / cr.w,
      y: (o.box.y - cr.y) / cr.h,
      w: o.box.w / cr.w,
      h: o.box.h / cr.h,
    }),
    coversPercent: coverage(o),
    inverted: o.maskInverted || undefined,
    gradient: maskGradient(o) ?? undefined,
    edits: changed(o.localEdit, defaultObjectEdit()),
    adjustments: adjustmentCount(o.id) ? maskAdjustment(o.id)?.adj : undefined,
    penPoints: selected
      ? savedPenPaths(o)
          ?.slice(0, 8)
          .map((p, subPath) => ({
            subPath,
            nodes: p.nodes.slice(0, 64).map(({ x, y }, index) => ({ index, x: r3(x), y: r3(y) })),
          }))
      : undefined,
  };
}

export function captureStudioState(refs: RefBook) {
  const others = filmstrip.selected.filter((id) => id !== filmstrip.activeId);
  const { transform: t } = studio;
  return {
    photo: { ...studio.imageDimensions },
    crop: set({ aspect: t.aspect === 'free' ? '' : t.aspect, rotated: t.rotation90, flipH: t.flipH, flipV: t.flipV }),
    layerInHand: refs.ref(layerScope.layer?.id) ?? undefined,
    activeLayer: refs.ref(studio.activeLayer?.id) ?? undefined,
    layersTopToBottom: [...studio.layers].reverse().map((l) => describeLayer(l, refs)),
    masks: studio.sceneObjects.filter((o) => o.maskDataUrl).map((o) => describeMask(o, refs)),
    texts: studio.textLayers.map((x) => ({
      ref: refs.ref(x.id),
      text: x.text,
      font: x.font,
      size: x.size,
      tracking: x.tracking,
      weight: x.weight,
      rotation: x.rotation || undefined,
      align: x.align,
      color: x.color,
      x: r3(x.x),
      y: r3(x.y),
      ...(x.visible ? {} : { hidden: true }),
      ...(x.id === studio.activeTextId ? { active: true } : {}),
    })),
    effectsOnPhoto: studio.filters.map((f) => ({
      tool: f.tool,
      target: f.target,
      mask: refs.ref(f.objectId) ?? undefined,
      params: f.params,
      ...(f.enabled ? {} : { off: true }),
    })),
    photoAdjustments: changed({ ...studio.adjustments, presetId: '' }, { ...defaultAdjustments(), presetId: '' }),
    openSliders: Array.from(document.querySelectorAll<HTMLInputElement>('input[type="range"][data-ai-control]'))
      .filter((el) => availableControl(el) && /^(tone|obj|layer):/.test(el.dataset.aiControl ?? ''))
      .slice(0, 32)
      .map((el) => `${el.dataset.aiControl}=${el.valueAsNumber}`),
    history: studio.history.map(({ id, label }) => ({ id, label })).slice(-12),
    historyIndex: studio.activeHistoryIndex,
    ...(others.length
      ? { batch: { source: filmstrip.activeId, destinations: others, groups: filmstrip.syncGroups } }
      : {}),
  };
}
