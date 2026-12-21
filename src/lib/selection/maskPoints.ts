/**
 * The points a mask was made from (pen, polygon, rectangle, ellipse, lasso, or a traced outline).
 * They live on the mask, so they can be moved at any time: MaskPointsOverlay shows them and
 * every change goes straight into the mask, keeping its Grow, Feather and Invert settings.
 */
import { toPath2D, type SubPath } from '../layers/shapes';
import type { SceneObject } from './sceneObjects';
import { studio } from '../studio.svelte';
import { maskDims, maskFields, objectMask, type ContentMask } from './classicSelect';
import { maskGradient } from './masks';
import { urlTag } from './maskMath';
import { maskToBezierPaths, objectPenPaths, savedPenPaths } from './maskToPenPath';

/** The mask's points, unless its pixels were changed some other way since (painted, combined…). */
export function maskPoints(o: SceneObject | null | undefined): SubPath[] | null {
  if (!o?.maskDataUrl || !o.penPaths?.length || o.edge || maskGradient(o)) return null;
  if (!o.penPathsOf) return savedPenPaths(o) ?? null; // saved before masks recorded this
  return o.penPathsOf === urlTag(o.baseMaskDataUrl) ? o.penPaths : null;
}

/** Pixels a path covers, with partly covered ones along its edge in between, so edits blend in smoothly. */
export function pathCoverage(paths: SubPath[], w: number, h: number): ContentMask {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.fillStyle = '#fff';
  x.fill(toPath2D(paths, w, h), 'evenodd');
  const d = x.getImageData(0, 0, w, h).data;
  const a = new Uint8Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
  return { w, h, a };
}

/** Rebuilds the selected mask from moved, added or removed points. */
export async function setMaskPoints(id: string, paths: SubPath[], label: string): Promise<boolean> {
  const o = studio.sceneObjects.find((x) => x.id === id);
  if (!o || studio.selectedObjectId !== id) return false;
  const { w, h } = maskDims();
  const fields = maskFields(pathCoverage(paths, w, h));
  if (!fields) {
    studio.showToast('Those points cover none of the photo', 'info', 1600);
    return false;
  }
  objectPenPaths.delete(id);
  studio.sceneObjects = studio.sceneObjects.map((x) =>
    x.id === id
      ? {
          ...x,
          ...fields,
          savedMask: true,
          grabMarquee: false,
          penPaths: paths,
          penPathsOf: urlTag(fields.baseMaskDataUrl),
          samPoints: undefined,
          samBox: undefined,
          samCandidates: undefined,
          samCandidateIndex: undefined,
        }
      : x,
  );
  studio.maskVersion += 1;
  if (o.maskExpand || o.maskFeather || o.maskInverted) await studio.refineSelectedMask?.({});
  studio.pushSnapshot(label);
  return true;
}

/** Opens a mask's points with the pen, tracing its outline when it has none. */
export function editMaskPoints(sel?: SceneObject | null): boolean {
  const o = sel ?? studio.selectedObject;
  if (!o?.maskDataUrl) {
    studio.showToast('Select a mask first', 'info', 1600);
    return false;
  }
  if (!maskPoints(o)) {
    const { w, h } = maskDims();
    const base = o.baseMaskDataUrl ?? o.maskDataUrl;
    const pixels = objectMask({ ...o, maskDataUrl: base, box: o.baseBox ?? o.box }, w, h);
    const paths = pixels ? maskToBezierPaths(pixels) : [];
    if (!paths.length) {
      studio.showToast('This mask has no clear outline to trace', 'info', 1800);
      return false;
    }
    // the mask itself only changes once a point is moved
    studio.sceneObjects = studio.sceneObjects.map((x) =>
      x.id === o.id
        ? {
            ...x,
            baseMaskDataUrl: base,
            baseBox: { ...(o.baseBox ?? o.box) },
            penPaths: paths,
            penPathsOf: urlTag(base),
            gradient: undefined,
            gradientOf: undefined,
            edge: undefined,
            edgeSourceMaskDataUrl: undefined,
            edgeSourceBox: undefined,
          }
        : x,
    );
    studio.pushSnapshot('Trace mask points');
  }
  studio.selectedObjectId = o.id;
  if (studio.activeLayer?.kind === 'shape') studio.activeLayerId = null;
  studio.shapeTool.penMode = 'selection';
  studio.showObjectOverlay = true;
  studio.activeTool = 'pen';
  return true;
}
