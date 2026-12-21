/**
 * Classic selections: rectangle / ellipse marquee, lasso, polygon lasso and magic wand.
 *
 * Every tool produces a mask over the whole photo ("content" space, w×h at up to 2048 px),
 * combined with the current selection (new / add / subtract / intersect), then cropped to its
 * box and stored as an ordinary selection (a SceneObject). So a box or lasso selection gets
 * everything an AI selection has: Grow, Feather, Invert, Refine Edge, effects, Magic Grab.
 */
import { STAGE_H, STAGE_W } from '../render/canvasEngine';
import { defaultObjectEdit, type NormBox, type SceneObject } from './sceneObjects';
import { getDecodedMaskForObject, registerAlphaMask } from './maskOverlay';
import { currentViewGeometry } from '../canvas/viewGeometry';
import { studio } from '../studio.svelte';
import { combine, nextName, urlTag, type ContentMask, type SelectOp } from './maskMath';

export type SelectShape = 'rect' | 'ellipse' | 'lasso' | 'polygon' | 'wand' | 'brush' | 'linear' | 'radial';
export { combine };
export type { SelectOp, ContentMask };

export const SHAPE_LABEL: Record<SelectShape, string> = {
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  lasso: 'Lasso',
  polygon: 'Polygon lasso',
  wand: 'Magic wand',
  brush: 'Mask brush',
  linear: 'Linear gradient',
  radial: 'Radial gradient',
};

const MAX_DIM = 2048;

/** Mask size for the open photo: its own size, capped at 2048 px on the long side. */
export function maskDims(): { w: number; h: number } {
  const { width, height } = studio.imageDimensions;
  const k = Math.min(1, MAX_DIM / Math.max(1, width, height));
  return { w: Math.max(8, Math.round(width * k)), h: Math.max(8, Math.round(height * k)) };
}

/** Screen (display stage px) points → photo 0–1, through lens / rotate / flip. */
export function displayToContent(pts: [number, number][]): [number, number][] {
  const geo = currentViewGeometry();
  const cr = studio.contentRect;
  const out: [number, number][] = [];
  for (const [x, y] of pts) {
    const s = geo.identity ? [x, y] : geo.toSource(x, y);
    if (!s) continue;
    out.push([(s[0] / STAGE_W - cr.x) / cr.w, (s[1] / STAGE_H - cr.y) / cr.h]);
  }
  return out;
}

/** Adds points along each edge so lens warping bends straight sides correctly. */
export function densify(pts: [number, number][], stepPx = 12, closed = true): [number, number][] {
  const out: [number, number][] = [];
  const n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / stepPx));
    for (let j = 0; j < k; j++) out.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
  }
  if (!closed && n) out.push(pts[n - 1]);
  return out;
}

export function ellipsePoints(x0: number, y0: number, x1: number, y1: number, n = 96): [number, number][] {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const rx = Math.abs(x1 - x0) / 2;
  const ry = Math.abs(y1 - y0) / 2;
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * Math.PI * 2;
    return [cx + Math.cos(t) * rx, cy + Math.sin(t) * ry] as [number, number];
  });
}

/** Fills a polygon given in photo 0–1 coordinates. */
export function polygonMask(poly: [number, number][], w: number, h: number): ContentMask {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true })!;
  if (poly.length >= 3) {
    x.fillStyle = '#fff';
    x.beginPath();
    poly.forEach(([u, v], i) => (i ? x.lineTo(u * w, v * h) : x.moveTo(u * w, v * h)));
    x.closePath();
    x.fill();
  }
  const d = x.getImageData(0, 0, w, h).data;
  const a = new Uint8Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] >= 128 ? 255 : 0;
  return { w, h, a };
}

// ---------------------------------------------------------------------------
// Magic wand
// ---------------------------------------------------------------------------

let wandPixels: { url: string; w: number; h: number; data: Uint8ClampedArray } | null = null;

export async function photoPixels(w: number, h: number) {
  const url = studio.uploadedImageUrl!;
  if (wandPixels && wandPixels.url === url && wandPixels.w === w && wandPixels.h === h) return wandPixels;
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(img, 0, 0, w, h);
  wandPixels = { url, w, h, data: x.getImageData(0, 0, w, h).data };
  return wandPixels;
}

/**
 * Pixels whose colour is within `tolerance` (0–255, per channel like Photoshop) of the clicked
 * colour (a 3×3 average, so one noisy pixel doesn't decide). Contiguous = only the connected area.
 */
export async function magicWand(u: number, v: number, tolerance: number, contiguous: boolean): Promise<ContentMask> {
  const { w, h } = maskDims();
  const { data } = await photoPixels(w, h);
  const sx = Math.max(0, Math.min(w - 1, Math.floor(u * w)));
  const sy = Math.max(0, Math.min(h - 1, Math.floor(v * h)));
  let r = 0,
    g = 0,
    b = 0,
    n = 0;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const x = sx + dx;
      const y = sy + dy;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const i = (y * w + x) * 4;
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      n++;
    }
  r /= n;
  g /= n;
  b /= n;
  // Perceptual YCbCr distance: slightly more forgiving of shading/folds (luma) while staying strict on colour (chroma)
  const sY = 0.299 * r + 0.587 * g + 0.114 * b;
  const sCb = -0.168736 * r - 0.331264 * g + 0.5 * b;
  const sCr = 0.5 * r - 0.418688 * g - 0.081312 * b;
  const t = Math.max(0, tolerance);
  const tY = t * 1.45;
  const tC = t * 0.95;
  // See-through pixels hold a hidden colour (often black): only a click on them selects them
  const clear = data[(sy * w + sx) * 4 + 3] < 16;
  const near = (p: number) => {
    const i = p * 4;
    if (data[i + 3] < 16 !== clear) return false;
    if (clear) return true;
    const pr = data[i],
      pg = data[i + 1],
      pb = data[i + 2];
    const dY = Math.abs(0.299 * pr + 0.587 * pg + 0.114 * pb - sY);
    if (dY > tY) return false;
    const dCb = Math.abs(-0.168736 * pr - 0.331264 * pg + 0.5 * pb - sCb);
    const dCr = Math.abs(0.5 * pr - 0.418688 * pg - 0.081312 * pb - sCr);
    return Math.hypot(dCb, dCr) <= tC;
  };
  const a = new Uint8Array(w * h);
  if (!contiguous) {
    for (let p = 0; p < a.length; p++) if (near(p)) a[p] = 255;
  } else {
    // Flood fill (4-connected)
    const seen = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    let top = 0;
    stack[top++] = sy * w + sx;
    seen[sy * w + sx] = 1;
    while (top) {
      const p = stack[--top];
      if (!near(p)) continue;
      a[p] = 255;
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0 && !seen[p - 1]) {
        seen[p - 1] = 1;
        stack[top++] = p - 1;
      }
      if (x < w - 1 && !seen[p + 1]) {
        seen[p + 1] = 1;
        stack[top++] = p + 1;
      }
      if (y > 0 && !seen[p - w]) {
        seen[p - w] = 1;
        stack[top++] = p - w;
      }
      if (y < h - 1 && !seen[p + w]) {
        seen[p + w] = 1;
        stack[top++] = p + w;
      }
    }
  }
  // Light pinhole close (3x3 majority): fills noisy 1px fabric/texture holes without blurring real edges
  const out = new Uint8Array(a);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const p = row + x;
      if (a[p]) continue;
      let count = 0;
      if (a[p - 1]) count++;
      if (a[p + 1]) count++;
      if (a[p - w]) count++;
      if (a[p + w]) count++;
      if (a[p - w - 1]) count++;
      if (a[p - w + 1]) count++;
      if (a[p + w - 1]) count++;
      if (a[p + w + 1]) count++;
      if (count >= 5) out[p] = 255;
    }
  }
  return { w, h, a: out };
}

// ---------------------------------------------------------------------------
// Combining with the current selection and storing it
// ---------------------------------------------------------------------------

/** The selection's mask over the whole photo. */
export function objectMask(obj: SceneObject, w: number, h: number, preserveAlpha = false): ContentMask | null {
  const dec = getDecodedMaskForObject(obj);
  if (!dec) return null;
  const cr = studio.contentRect;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.imageSmoothingEnabled = true;
  x.drawImage(
    dec.binaryCanvas,
    ((obj.box.x - cr.x) / cr.w) * w,
    ((obj.box.y - cr.y) / cr.h) * h,
    (obj.box.w / cr.w) * w,
    (obj.box.h / cr.h) * h,
  );
  const d = x.getImageData(0, 0, w, h).data;
  const a = new Uint8Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = preserveAlpha ? d[i * 4 + 3] : d[i * 4 + 3] >= 128 ? 255 : 0;
  return { w, h, a };
}

/** Shift adds, Alt subtracts, both intersect; otherwise the mode picked in the options bar. */
export function pickSelectOp(e: { shiftKey: boolean; altKey: boolean }): SelectOp {
  const op = e.shiftKey && e.altKey ? 'intersect' : e.shiftKey ? 'add' : e.altKey ? 'subtract' : studio.selectOp;
  return studio.selectedObject?.maskDataUrl ? op : 'new';
}

/** The next free "Brush 2" style name. */
export const nextMaskName = (what: string) =>
  nextName(
    what,
    studio.sceneObjects.map((o) => o.shortLabel),
  );

/** Crops to the set pixels: the alpha plane plus its box in stage 0–1 (null = empty). */
function cropMask(m: ContentMask): { alpha: Uint8Array; width: number; height: number; box: NormBox } | null {
  let x0 = m.w,
    y0 = m.h,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < m.h; y++) {
    const row = y * m.w;
    for (let x = 0; x < m.w; x++) {
      if (!m.a[row + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const width = x1 - x0 + 1;
  const height = y1 - y0 + 1;
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) alpha.set(m.a.subarray((y0 + y) * m.w + x0, (y0 + y) * m.w + x0 + width), y * width);
  const cr = studio.contentRect;
  const box = {
    x: cr.x + (x0 / m.w) * cr.w,
    y: cr.y + (y0 / m.h) * cr.h,
    w: (width / m.w) * cr.w,
    h: (height / m.h) * cr.h,
  };
  return { alpha, width, height, box };
}

let counter = 1;

/** Nothing would be lost if the next selection replaced this one. */
export function isDisposable(o: SceneObject): boolean {
  return (
    !o.savedMask &&
    JSON.stringify(o.localEdit) === JSON.stringify(defaultObjectEdit()) &&
    !studio.filters.some((f) => f.objectId === o.id) &&
    studio.portraitBokeh.subjectObjectId !== o.id &&
    !studio.localAdjustments.some((a) => a.objectId === o.id && Object.values(a.adj).some((v) => v !== 0))
  );
}

/** The stored fields for a photo-wide mask (null = nothing is covered). */
export function maskFields(m: ContentMask) {
  const crop = cropMask(m);
  if (!crop) return null;
  const { maskDataUrl } = registerAlphaMask(crop.width, crop.height, crop.alpha);
  return { box: { ...crop.box }, baseBox: { ...crop.box }, maskDataUrl, baseMaskDataUrl: maskDataUrl };
}

/**
 * Applies a new shape to the selection. `op` new replaces the selected selection if nothing
 * has been done to it yet (like a fresh click), otherwise starts another one.
 */
export function commitSelection(
  next: ContentMask,
  op: SelectOp | 'replace',
  what: string,
  meta?: Pick<
    Partial<SceneObject>,
    | 'savedMask'
    | 'penPaths'
    | 'panelSelection'
    | 'panelAnchors'
    | 'panelBoundary'
    | 'panelTarget'
    | 'label'
    | 'shortLabel'
    | 'gradient'
  >,
): boolean {
  const sel = studio.selectedObject;
  const editing = op !== 'new' && sel?.maskDataUrl ? sel : null;
  if (op === 'replace' && !editing) return false;
  // A small correction should leave the rest of a panel's soft edge intact.
  let merged = next;
  if (editing && op !== 'replace') {
    const base = objectMask(editing, next.w, next.h, true);
    if (!base) return false;
    if (editing.panelSelection && (op === 'add' || op === 'subtract')) {
      for (let i = 0; i < base.a.length; i++) {
        if (!next.a[i]) continue;
        base.a[i] = op === 'add' ? Math.max(base.a[i], next.a[i]) : Math.round(base.a[i] * (1 - next.a[i] / 255));
      }
      merged = base;
    } else {
      merged = combine(base, next, op);
    }
  }
  const fields = maskFields(merged);
  if (!fields) {
    if (op === 'replace' || editing?.panelSelection) return false;
    if (editing && isDisposable(editing)) {
      studio.sceneObjects = studio.sceneObjects.filter((o) => o.id !== editing.id);
      studio.selectedObjectId = null;
      studio.refreshSelectionPanel?.();
      studio.maskVersion += 1;
      studio.pushSnapshot('Deselect');
    } else {
      studio.showToast('Nothing left selected', 'info', 1400);
    }
    return false;
  }
  const fresh = {
    ...fields,
    grabMarquee: !editing && what === 'Rectangle',
    maskExpand: 0,
    maskFeather: 0,
    maskInverted: false,
    penPaths: undefined,
    penPathsOf: meta?.penPaths ? urlTag(fields.baseMaskDataUrl) : undefined,
    gradient: undefined,
    gradientOf: meta?.gradient ? urlTag(fields.baseMaskDataUrl) : undefined,
    panelSelection: editing?.panelSelection,
    panelTarget: editing?.panelTarget,
    panelAnchors: op === 'replace' ? editing?.panelAnchors : undefined,
    panelBoundary: editing?.panelBoundary,
    samPoints: undefined,
    samBox: undefined,
    samCandidates: undefined,
    samCandidateIndex: undefined,
    edge: undefined,
    edgeSourceMaskDataUrl: undefined,
    edgeSourceBox: undefined,
  };
  const replace = editing ?? (sel && op === 'new' && isDisposable(sel) ? sel : null);
  if (replace) {
    studio.sceneObjects = studio.sceneObjects.map((o) =>
      o.id === replace.id
        ? {
            ...o,
            ...fresh,
            ...(editing ? {} : { label: `${what} selection`, shortLabel: nextMaskName(what), wornClothing: undefined }),
            ...meta,
          }
        : o,
    );
    studio.selectedObjectId = replace.id;
  } else {
    const id = `sel-${Date.now().toString(36)}-${counter++}`;
    const obj: SceneObject = {
      id,
      label: `${what} selection`,
      shortLabel: nextMaskName(what),
      category: 'subject',
      shape: 'rect',
      localEdit: defaultObjectEdit(),
      ...fresh,
      ...meta,
    };
    studio.sceneObjects = [...studio.sceneObjects, obj];
    studio.selectedObjectId = id;
  }
  studio.maskVersion += 1;
  const verb =
    op === 'replace'
      ? what
      : op === 'add'
        ? 'Add to selection'
        : op === 'subtract'
          ? 'Subtract from selection'
          : op === 'intersect'
            ? 'Intersect selection'
            : `${what} select`;
  studio.pushSnapshot(verb);
  if (op === 'new' || !editing) studio.refreshSelectionPanel?.();
  return true;
}

/** Ctrl+A: the whole photo as a selection. */
export function selectAll() {
  const { w, h } = maskDims();
  commitSelection({ w, h, a: new Uint8Array(w * h).fill(255) }, 'new', 'All');
}

export function deselect() {
  if (!studio.selectedObjectId) return;
  studio.selectedObjectId = null;
  studio.maskVersion += 1;
  studio.refreshSelectionPanel?.();
}

/** The selection as a photo-sized alpha PNG (soft edges kept), e.g. as a fill layer's mask. */
export function selectionMaskUrl(obj: SceneObject): string | null {
  return selectionCanvas(obj)?.toDataURL('image/png') ?? null;
}

/** The selection's coverage over the whole photo (null = its picture isn't decoded yet). */
export function selectionCanvas(obj: SceneObject): HTMLCanvasElement | null {
  const dec = getDecodedMaskForObject(obj);
  if (!dec) return null;
  const { w, h } = maskDims();
  const cr = studio.contentRect;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.drawImage(
    dec.binaryCanvas,
    ((obj.box.x - cr.x) / cr.w) * w,
    ((obj.box.y - cr.y) / cr.h) * h,
    (obj.box.w / cr.w) * w,
    (obj.box.h / cr.h) * h,
  );
  return c;
}

/** A photo-wide mask as an alpha PNG. */
export function maskToUrl(m: ContentMask): string {
  const c = document.createElement('canvas');
  c.width = m.w;
  c.height = m.h;
  const x = c.getContext('2d')!;
  const img = x.createImageData(m.w, m.h);
  for (let i = 0; i < m.a.length; i++) {
    const o = i * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
    img.data[o + 3] = m.a[i];
  }
  x.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}
