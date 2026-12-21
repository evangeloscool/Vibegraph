import type { EdgeTamPoint, EdgeTamBox } from './edgeTam';

export interface EdgeTamMaskOption {
  maskDataUrl: string;
  box: NormBox;
  pixelCount: number;
  iou: number;
  /** Edges not refined yet; the worker can still refine it while this click is the latest. */
  refine?: { imageId: string; requestId: number; index: number };
}

export interface NormBox {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0..1
  h: number; // 0..1
}

export interface ObjectLocalEdit {
  removed: boolean;
  tintHex: string | null;
  tintStrength: number; // 0..100
  hue: number; // -180..180
  shadows?: number;
  skinSmoothing?: number;
  teethWhitening?: number;
  brightness: number; // -60..60
  saturation: number; // -100..100
  blur: number; // 0..20
  opacity: number; // 0..100
  // Object FX (rendered behind/around the Object Select silhouette)
  fxShadowBlur?: number; // 0..40 px
  fxShadowOffsetY?: number; // -20..40 px
  fxShadowOpacity?: number; // 0..100 %
  fxGlowColor?: string; // hex
  fxGlowBlur?: number; // 0..40 px
  fxGlowStrength?: number; // 0..100 %
  fxStrokeWidth?: number; // 0..16 px
  fxStrokeColor?: string; // hex
  labelTextOverride?: string;
  labelSubtitleOverride?: string;
  labelBgHex?: string;
}

/** A gradient mask's handles, 0–1 of the photo. Linear: full at 0, gone at 1. */
export type MaskGradient =
  | { kind: 'linear'; x0: number; y0: number; x1: number; y1: number }
  | { kind: 'radial'; cx: number; cy: number; rx: number; ry: number; feather: number };

/** A mask, whatever made it (selection/masks.ts), or an object the AI found in the photo. */
export interface SceneObject {
  /** Kept in the Masks panel: the next selection doesn't replace it. */
  savedMask?: boolean;
  /** True while an unmodified rectangular marquee can guide Magic Grab. */
  grabMarquee?: boolean;
  /** Made with the gradient tool; only valid while `gradientOf` still matches the base mask. */
  gradient?: MaskGradient;
  gradientOf?: string;
  id: string;
  label: string;
  shortLabel: string;
  category: 'subject' | 'part' | 'distraction' | 'background' | 'surface' | 'sky' | 'person';
  parentId?: string;
  box: NormBox;
  /** Optional inner region to exclude (e.g. "Bottle Glass (Without Label)" excludes the label box) */
  excludeBox?: NormBox;
  /** Pixel-level PNG segmentation mask inside box (data URL) */
  maskDataUrl?: string;
  /** Original un-refined mask + box so Expand/Feather/Invert are 100% non-destructive */
  baseMaskDataUrl?: string;
  baseBox?: NormBox;
  maskExpand?: number; // -12..12 px
  maskFeather?: number; // 0..20 px
  maskInverted?: boolean;
  /** Pen outline the mask was drawn with (photo 0..1) */
  penPaths?: import('../layers/shapes').SubPath[];
  /** Fingerprint of the base mask `penPaths` belong to (selection/maskPoints.ts). */
  penPathsOf?: string;
  panelSelection?: boolean;
  panelTarget?: string;
  panelAnchors?: Array<{ x: number; y: number }>;
  panelBoundary?: Array<{ x: number; y: number }>;
  samPoints?: EdgeTamPoint[];
  /** Drag-box prompt (content 0..1 corners) the selection was made from, if any */
  samBox?: EdgeTamBox;
  /** Object Select multi-granularity mask candidates (0=Part, 1=Object, 2=Whole) */
  samCandidates?: EdgeTamMaskOption[];
  samCandidateIndex?: number;
  shape?: 'rect' | 'rounded' | 'ellipse';
  localEdit: ObjectLocalEdit;
  /** AI answer: clothing a person is wearing (Magic Grab isn't offered for it). */
  wornClothing?: boolean;
  /** Refine Edge settings (hair / fine detail); the result becomes baseMaskDataUrl. */
  edge?: ObjectEdgeRefine;
  /** The selection before Refine Edge, so it can be redone or reset. */
  edgeSourceMaskDataUrl?: string;
  edgeSourceBox?: NormBox;
}

export interface ObjectEdgeRefine {
  /** Band width each side of the edge, px at 2048 px photo size. */
  radius: number;
  smooth: number;
  shift: number;
  strokes: import('./edgeRefine').EdgeStroke[];
  /** Cutouts / lifted layers: rebuild edge colours so the old background doesn't fringe. */
  decontaminate: boolean;
}

export function defaultObjectEdit(): ObjectLocalEdit {
  return {
    removed: false,
    tintHex: null,
    tintStrength: 0,
    hue: 0,
    shadows: 0,
    skinSmoothing: 0,
    teethWhitening: 0,
    brightness: 0,
    saturation: 0,
    blur: 0,
    opacity: 100,
    fxShadowBlur: 0,
    fxShadowOffsetY: 10,
    fxShadowOpacity: 0,
    fxGlowColor: '#38bdf8',
    fxGlowBlur: 0,
    fxGlowStrength: 0,
    fxStrokeWidth: 0,
    fxStrokeColor: '#ffffff',
  };
}

export function cloneSceneObjects(list: SceneObject[]): SceneObject[] {
  return list.map((o) => ({
    ...o,
    box: { ...o.box },
    baseBox: o.baseBox ? { ...o.baseBox } : undefined,
    edgeSourceBox: o.edgeSourceBox ? { ...o.edgeSourceBox } : undefined,
    edge: o.edge
      ? {
          ...o.edge,
          strokes: o.edge.strokes.map((s) => ({ ...s, points: s.points.map((p) => [p[0], p[1]] as [number, number]) })),
        }
      : undefined,
    excludeBox: o.excludeBox ? { ...o.excludeBox } : undefined,
    samPoints: o.samPoints ? o.samPoints.map((pt) => ({ ...pt })) : undefined,
    samBox: o.samBox ? { ...o.samBox } : undefined,
    samCandidates: o.samCandidates ? o.samCandidates.map((c) => ({ ...c, box: { ...c.box } })) : undefined,
    gradient: o.gradient ? { ...o.gradient } : undefined,
    localEdit: { ...o.localEdit },
  }));
}

/**
 * Returns sibling/parent/child objects in the same semantic group (e.g. Bottle + Label + Glass + Cap).
 */
export function getObjectFamily(objects: SceneObject[], selected: SceneObject): SceneObject[] {
  const rootId = selected.parentId ?? selected.id;
  const family = objects.filter((o) => o.id === rootId || o.parentId === rootId);
  return family.length > 1 ? family : [];
}
