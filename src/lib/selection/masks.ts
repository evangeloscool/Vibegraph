/**
 * The one mask system. Every mask is a SceneObject, whatever made it: AI, marquee, lasso, wand,
 * colour range, pen, brush or gradient. The Masks panel, the canvas and the AI tools all go
 * through this module and `commitSelection`.
 *
 *  - Tonal sliders are a LocalAdjustment linked by `objectId`. `syncMasks` keeps its stored
 *    coverage equal to the mask, so editing the mask moves the adjustment with it.
 *  - Adjustments without a mask (older projects, settings pasted from another photo) get one.
 *  - Gradients keep their geometry on the mask, so the handles stay editable.
 */
import { studio } from '../studio.svelte';
import {
  LOCAL_SLIDERS,
  cloneLocalAdjustments,
  localMaskReady,
  newLocalAdjustment,
  primeAiMask,
  renderMask,
  zeroLocalAdj,
  type BrushStroke,
  type LocalAdj,
  type LocalAdjustment,
} from '../local/localAdjustments';
import { decodeSegmentationMask, getDecodedMaskForObject } from './maskOverlay';
import { defaultObjectEdit, type MaskGradient, type SceneObject } from './sceneObjects';
import {
  commitSelection,
  isDisposable,
  maskDims,
  maskFields,
  nextMaskName,
  objectMask,
  selectionCanvas,
  type ContentMask,
  type SelectOp,
  type SelectShape,
} from './classicSelect';
import { urlTag as tail } from './maskMath';
import { reviewControls } from '../ai/panels';
import { BUILTIN_OPENUI_PROGRAMS } from '../openui/library';

// ---------------------------------------------------------------------------
// Picking a tool and a mask
// ---------------------------------------------------------------------------

/** Any way of making a mask with the Select tool. */
export function pickSelectShape(shape: 'ai' | SelectShape) {
  studio.activeTool = 'select';
  studio.showObjectOverlay = true;
  studio.selectShape = shape;
  // painting and gradients are soft: the outline alone doesn't show what they cover
  if (shape === 'brush' || shape === 'linear' || shape === 'radial') studio.showMaskOverlay = true;
}

export function activateMask(id: string) {
  const o = studio.sceneObjects.find((x) => x.id === id);
  if (!o) return;
  const g = maskGradient(o);
  const onGradient = studio.selectShape === 'linear' || studio.selectShape === 'radial';
  studio.activeTool = 'select';
  studio.showObjectOverlay = true;
  if (g) studio.selectShape = g.kind;
  else if (onGradient) studio.selectShape = 'ai';
  if (studio.selectedObjectId === id) return;
  studio.selectedObjectId = id;
  studio.refreshSelectionPanel?.();
}

// ---------------------------------------------------------------------------
// Coverage from strokes and gradients
// ---------------------------------------------------------------------------

function coverage(canvas: HTMLCanvasElement): ContentMask {
  const { width: w, height: h } = canvas;
  const d = canvas.getContext('2d')!.getImageData(0, 0, w, h).data;
  const a = new Uint8Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
  return { w, h, a };
}

/** A fixed id, so the render cache keeps one entry for the tools instead of one per stroke. */
function toolShape(kind: LocalAdjustment['kind'], patch: Partial<LocalAdjustment>): LocalAdjustment {
  return { ...newLocalAdjustment(kind, 1), id: 'mask-tool', ...patch };
}

export function gradientCanvas(g: MaskGradient, w: number, h: number): HTMLCanvasElement {
  return renderMask(toolShape(g.kind, g.kind === 'linear' ? { linear: g } : { radial: g }), w, h);
}

/** One brush stroke. Paints into the selected mask, or starts a mask when nothing is selected. */
export function commitStroke(stroke: BrushStroke): boolean {
  const target = studio.selectedObject?.maskDataUrl ? studio.selectedObject : null;
  if (!target && stroke.erase) {
    studio.showToast('Nothing to erase: select a mask first', 'info', 1600);
    return false;
  }
  const { w, h } = maskDims();
  const pixels = coverage(renderMask(toolShape('brush', { strokes: [{ ...stroke, erase: false }] }), w, h));
  if (target) return commitSelection(pixels, stroke.erase ? 'subtract' : 'add', 'Brush');
  const name = nextMaskName('Brush');
  return commitSelection(pixels, 'new', 'Brush', { label: name, shortLabel: name, savedMask: true });
}

// ---------------------------------------------------------------------------
// Gradients
// ---------------------------------------------------------------------------

/** The mask's gradient handles, unless its pixels were changed some other way since. */
export function maskGradient(o: SceneObject | null | undefined): MaskGradient | null {
  return o?.gradient && o.gradientOf === tail(o.baseMaskDataUrl) ? o.gradient : null;
}

export function commitGradient(g: MaskGradient, op: SelectOp): boolean {
  const { w, h } = maskDims();
  const pixels = coverage(gradientCanvas(g, w, h));
  const name = nextMaskName(g.kind === 'linear' ? 'Linear gradient' : 'Radial gradient');
  const fresh = op === 'new' || !studio.selectedObject?.maskDataUrl;
  return commitSelection(
    pixels,
    fresh ? 'new' : op,
    name,
    fresh ? { label: name, shortLabel: name, savedMask: true, gradient: { ...g } } : undefined,
  );
}

/** Moves a gradient mask's handles (keeps Invert). */
export function updateGradient(id: string, g: MaskGradient, label?: string) {
  const o = studio.sceneObjects.find((x) => x.id === id);
  if (!o) return;
  const { w, h } = maskDims();
  const pixels = coverage(gradientCanvas(g, w, h));
  const base = maskFields(pixels);
  if (!base) return studio.showToast('That gradient covers none of the photo', 'info', 1600);
  const shown = o.maskInverted ? maskFields({ w, h, a: pixels.a.map((v) => 255 - v) }) : base;
  if (!shown) return studio.showToast('That gradient covers the whole photo', 'info', 1600);
  studio.sceneObjects = studio.sceneObjects.map((x) =>
    x.id === id
      ? {
          ...x,
          ...base,
          box: shown.box,
          maskDataUrl: shown.maskDataUrl,
          maskExpand: 0,
          maskFeather: 0,
          gradient: { ...g },
          gradientOf: tail(base.baseMaskDataUrl),
        }
      : x,
  );
  studio.maskVersion += 1;
  if (label) studio.pushSnapshot(label);
}

// ---------------------------------------------------------------------------
// Adjustments on a mask
// ---------------------------------------------------------------------------

export function maskAdjustment(id: string | null | undefined): LocalAdjustment | null {
  return id ? (studio.localAdjustments.find((a) => a.objectId === id) ?? null) : null;
}

/** Slider changes for one mask; its adjustment is made the first time it is needed. */
export function setMaskAdjustment(
  id: string,
  adj: Partial<LocalAdj>,
  patch: Partial<Pick<LocalAdjustment, 'amount' | 'visible'>> = {},
) {
  const o = studio.sceneObjects.find((x) => x.id === id);
  if (!o?.maskDataUrl) return;
  const cur = maskAdjustment(id);
  if (cur) {
    studio.updateLocalAdjustment(cur.id, { ...patch, adj: { ...cur.adj, ...adj } });
    return;
  }
  const made: LocalAdjustment = {
    ...newLocalAdjustment('ai', 1),
    name: o.shortLabel,
    objectId: id,
    ...patch,
    adj: { ...zeroLocalAdj(), ...adj },
  };
  studio.localAdjustments = [...studio.localAdjustments, linked(made, o)];
}

/** How many sliders are set on a mask. */
export function adjustmentCount(id: string): number {
  const a = maskAdjustment(id);
  return a ? LOCAL_SLIDERS.filter((s) => a.adj[s.key] !== 0).length : 0;
}

function linked(a: LocalAdjustment, o: SceneObject): LocalAdjustment {
  const from = `${tail(o.maskDataUrl)}|${o.box.x},${o.box.y},${o.box.w},${o.box.h}`;
  if (a.ai?.from === from) return a.name === o.shortLabel ? a : { ...a, name: o.shortLabel };
  const c = selectionCanvas(o);
  if (!c) {
    // not decoded yet (a project just opened): try again when it is
    void decodeSegmentationMask(o.maskDataUrl!).then((d) => d && (studio.localMaskLoads += 1));
    return a;
  }
  const maskUrl = c.toDataURL('image/png');
  primeAiMask(maskUrl, c);
  return { ...a, name: o.shortLabel, ai: { source: 'object', maskUrl, feather: 0, from } };
}

/** A mask for an adjustment that has none. null = its picture is still loading. */
function adopt(a: LocalAdjustment): SceneObject | 'empty' | null {
  if (!localMaskReady(a)) return null;
  const { w, h } = maskDims();
  const g: MaskGradient | null =
    a.kind === 'linear' && a.linear
      ? { kind: 'linear', ...a.linear }
      : a.kind === 'radial' && a.radial
        ? { kind: 'radial', ...a.radial }
        : null;
  const plain = coverage(renderMask({ ...a, invert: false }, w, h));
  const shownPixels = a.invert ? { w, h, a: plain.a.map((v) => 255 - v) } : plain;
  const shown = maskFields(shownPixels);
  if (!shown) return 'empty';
  // a gradient keeps its handles and its Invert switch; anything else is stored as it looks
  const base = g ? maskFields(plain) : shown;
  const from = a.objectId ?? a.id;
  return {
    id: from.startsWith('mask-') ? from : `mask-${from}`,
    label: a.name,
    shortLabel: a.name,
    category: a.ai?.source === 'sky' ? 'sky' : a.ai?.source === 'background' ? 'background' : 'subject',
    shape: 'rect',
    localEdit: defaultObjectEdit(),
    savedMask: true,
    ...shown,
    ...(g && base
      ? {
          baseBox: base.baseBox,
          baseMaskDataUrl: base.baseMaskDataUrl,
          maskInverted: a.invert,
          gradient: g,
          gradientOf: tail(base.baseMaskDataUrl),
        }
      : {}),
  };
}

/** Brings every adjustment in line with its mask. Cheap when nothing changed. */
export function syncMasks() {
  if (!studio.hasImage || !studio.localAdjustments.length) return;
  let objects = studio.sceneObjects;
  let changed = false;
  const next: LocalAdjustment[] = [];
  for (const a of studio.localAdjustments) {
    let owner = a.objectId ? objects.find((o) => o.id === a.objectId && o.maskDataUrl) : undefined;
    let cur = a;
    if (!owner) {
      const made = adopt(a);
      if (!made) {
        next.push(a);
        continue;
      }
      changed = true;
      if (made === 'empty') continue;
      owner = made;
      objects = [...objects.filter((o) => o.id !== made.id), made];
      cur = { ...a, kind: 'ai', objectId: made.id, invert: false, strokes: [], linear: undefined, radial: undefined };
    }
    const l = linked(cur, owner);
    if (l !== a) changed = true;
    next.push(l);
  }
  if (!changed) return;
  if (objects !== studio.sceneObjects) {
    studio.sceneObjects = objects;
    studio.maskVersion += 1;
  }
  studio.localAdjustments = next;
}
studio.syncMasks = syncMasks;

// ---------------------------------------------------------------------------
// Managing masks
// ---------------------------------------------------------------------------

/** Keeps a mask (the next selection won't replace it) and optionally renames it. */
export function saveMask(id: string, name?: string) {
  const o = studio.sceneObjects.find((x) => x.id === id);
  if (!o) return;
  const label = name?.trim().slice(0, 64) || o.shortLabel;
  if (o.savedMask && label === o.shortLabel) return;
  studio.sceneObjects = studio.sceneObjects.map((x) =>
    x.id === id ? { ...x, label, shortLabel: label, savedMask: true } : x,
  );
  studio.pushSnapshot(o.savedMask ? 'Rename mask' : 'Save mask');
}

/** A copy with its edits and adjustments. */
export function duplicateMask(id: string) {
  const o = studio.sceneObjects.find((x) => x.id === id);
  if (!o) return;
  const name = `${o.shortLabel} copy`;
  const copy: SceneObject = {
    ...o,
    id: `mask-${crypto.randomUUID()}`,
    label: name,
    shortLabel: name,
    localEdit: { ...o.localEdit },
    savedMask: true,
  };
  studio.sceneObjects = [...studio.sceneObjects, copy];
  const a = maskAdjustment(id);
  if (a)
    studio.localAdjustments = [
      ...studio.localAdjustments,
      { ...cloneLocalAdjustments([a])[0], id: `m${crypto.randomUUID()}`, name, objectId: copy.id },
    ];
  activateMask(copy.id);
  studio.pushSnapshot('Duplicate mask');
}

/** Deletes a mask and its adjustment. Effects that follow it have to go first. */
export function deleteMask(id: string): boolean {
  if (studio.filters.some((f) => f.objectId === id) || studio.portraitBokeh.subjectObjectId === id) {
    studio.showToast('Remove the effects linked to this mask before deleting it', 'info', 3000);
    return false;
  }
  studio.sceneObjects = studio.sceneObjects.filter((o) => o.id !== id);
  studio.localAdjustments = studio.localAdjustments.filter((a) => a.objectId !== id);
  if (studio.selectedObjectId === id) {
    studio.selectedObjectId = null;
    studio.refreshSelectionPanel?.();
  }
  studio.maskVersion += 1;
  studio.pushSnapshot('Delete mask');
  return true;
}

/** Combines another mask into `id`; the other one stays as it is. */
export function combineMasks(id: string, otherId: string, op: Exclude<SelectOp, 'new'>): boolean {
  const other = studio.sceneObjects.find((o) => o.id === otherId);
  if (!other || id === otherId || !studio.sceneObjects.some((o) => o.id === id)) return false;
  const { w, h } = maskDims();
  const pixels = objectMask(other, w, h, true);
  if (!pixels) return false;
  activateMask(id);
  return commitSelection(pixels, op, other.shortLabel);
}

/** Opens Generative Fill for a mask. The mask itself says where to fill. */
export function fillMask(id: string) {
  reviewControls(BUILTIN_OPENUI_PROGRAMS.inpaint, id);
  studio.maskMode = true;
  studio.openSidePanel?.('edit');
}

/** After a fill or heal: a painted area with nothing else on it has done its job. */
export function releaseMask(id: string | null) {
  const o = studio.sceneObjects.find((x) => x.id === id);
  if (!o || !/^Brush \d+$/.test(o.shortLabel) || !isDisposable({ ...o, savedMask: false })) return;
  studio.sceneObjects = studio.sceneObjects.filter((x) => x.id !== id);
  studio.localAdjustments = studio.localAdjustments.filter((a) => a.objectId !== id);
  if (studio.selectedObjectId === id) studio.selectedObjectId = null;
  studio.maskVersion += 1;
}

/** Stage-sized coverage of a mask, for tools that work in canvas pixels. */
export function maskStageCanvas(o: SceneObject, w: number, h: number): HTMLCanvasElement | null {
  const dec = getDecodedMaskForObject(o);
  if (!dec) return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.drawImage(dec.binaryCanvas, o.box.x * w, o.box.y * h, o.box.w * w, o.box.h * h);
  return c;
}
