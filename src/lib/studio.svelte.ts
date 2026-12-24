import { GEMINI_IMAGE, upgradeModelDefaults } from './ai/modelDefaults';
import { descendants, FILL_LABEL } from './layers/layerStack';
import { cloneStyle, type LayerStyle } from './layers/layerStyles';
import { gridPts, meshMapper } from './layers/freeTransform';
import { adjustLabel, cloneAdjust, defaultAdjust, type AdjustSpec } from './layers/adjustLayers';
import { cloneSpots, MODE_LABEL, type RetouchMode, type RetouchSpot } from './retouch/retouch';
import {
  cloneShape,
  shapeBounds,
  bakeShapeLayer,
  SHAPE_LABEL,
  type ShapeSpec,
  type ShapeStyle,
  type LiveShapeKind,
} from './layers/shapes';
import { cloneText, cloneTexts, newTextLayer, textLabel, titleToTextLayers, type TextLayer } from './text/textLayers';
import { cloneLocalAdjustments, type LocalAdjustment } from './local/localAdjustments';
import { isWornClothing } from './grab/grabPolicy';
import { type EdgeTamPhase } from './selection/edgeTam';
import { getFilterDef, resolveParams, type FilterInstance, type ToolTarget } from './effects/filters';
import { cloneSceneObjects, defaultObjectEdit, type ObjectLocalEdit, type SceneObject } from './selection/sceneObjects';

export type ActiveTool =
  | 'select'
  | 'move'
  | 'crop'
  | 'eyedropper'
  | 'hand'
  | 'retouch'
  | 'text'
  | 'gradient'
  | 'bucket'
  | 'transform'
  | 'liquify'
  | 'shape'
  | 'pen'
  | 'historyBrush'
  | 'puppet'
  | 'paint';
export type BlendMode =
  | 'source-over'
  | 'soft-light'
  | 'overlay'
  | 'multiply'
  | 'screen'
  | 'color'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'luminosity'
  | 'lighter'
  // Photoshop modes the canvas lacks: drawn per pixel (layers/customBlend.ts)
  | 'linear-burn'
  | 'darker-color'
  | 'lighter-color'
  | 'vivid-light'
  | 'linear-light'
  | 'pin-light'
  | 'hard-mix'
  | 'subtract'
  | 'divide'
  | 'dissolve'
  // cuts its shape out of everything below
  | 'destination-out';
export type CurveChannel = 'rgb' | 'r' | 'g' | 'b';

export type ToneControlKey =
  | 'exposure'
  | 'contrast'
  | 'highlights'
  | 'shadows'
  | 'whites'
  | 'blacks'
  | 'warmth'
  | 'tint'
  | 'vibrance'
  | 'saturation'
  | 'hue'
  | 'sharpen'
  | 'clarity'
  | 'dehaze'
  | 'denoise'
  | 'blur'
  | 'vignette'
  | 'grain'
  | 'fade';

export type HslBandKey = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple';

interface HslBandAdjustment {
  hue: number; // -60..60 deg
  sat: number; // -100..100
  lum: number; // -100..100
}

export type HslMixerState = Record<HslBandKey, HslBandAdjustment>;

interface ColorWheelValue {
  hue: number; // 0..360 deg
  sat: number; // 0..100
  lum: number; // -50..50
}

export interface ColorWheelsState {
  shadows: ColorWheelValue;
  midtones: ColorWheelValue;
  highlights: ColorWheelValue;
}

export interface PortraitBokehState {
  enabled: boolean;
  blurPx: number; // 0..24 px
  subjectObjectId: string | null;
}

export interface CurvePoint {
  x: number;
  y: number;
}

export interface CurvesState {
  rgb: CurvePoint[];
  r: CurvePoint[];
  g: CurvePoint[];
  b: CurvePoint[];
}

export interface CropTransformState {
  x: number;
  y: number;
  w: number;
  h: number;
  aspect: 'free' | '1:1' | '4:5' | '16:9' | '3:2' | '9:16';
  rotation90: 0 | 90 | 180 | 270;
  straighten: number;
  flipH: boolean;
  flipV: boolean;
}

export interface Adjustments {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  warmth: number;
  tint: number;
  vibrance: number;
  saturation: number;
  hue: number;
  sharpen: number;
  clarity: number;
  dehaze: number;
  denoise: number;
  blur: number;
  vignette: number;
  grain: number;
  fade: number;
  grayscale: boolean;
  invert: boolean;
  presetId: string;
}

export interface TypographyState {
  enabled: boolean;
  title: string;
  subtitle: string;
  position: 'top' | 'center' | 'bottom';
  style: 'editorial' | 'swiss' | 'mono';
  color: string;
}

export interface LayerTransform {
  x: number; // normalized offset in contentRect width (-1..1)
  y: number; // normalized offset in contentRect height (-1..1)
  scaleX: number; // 0.1..4
  scaleY: number; // 0.1..4
  rotation: number; // degrees (-180..180)
  flipH: boolean;
  flipV: boolean;
  /** 3D-ish turn left/right and tilt toward/away, degrees (-60..60). */
  tiltY?: number;
  tiltX?: number;
  /** Free Transform skew, degrees (-80..80). */
  skewX?: number;
  skewY?: number;
  /** Free Transform distort / perspective / warp: replaces move / scale / rotate / skew (layers/freeTransform.ts). */
  mesh?: import('./layers/freeTransform').LayerMesh;
  /** Puppet warp: its pins (rest x, y → now x, y, photo 0–1), reach, and the shape it bends (layers/puppet.svelte.ts). */
  puppet?: {
    pins: [number, number, number, number][];
    alpha: number;
    base: import('./layers/freeTransform').LayerMesh;
  };
}

export function defaultLayerTransform(): LayerTransform {
  return { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, flipH: false, flipV: false };
}

/** One step of the generative sidebar: what the user did or asked, and the panel the AI built for it. */
export interface AiTurn {
  objectId?: string | null;
  id: number;
  /** What the user asked or clicked, shown as their message. */
  label: string;
  kind: 'ask' | 'click' | 'update';
  /** 'ai' = written by the model; 'offline' = the built-in panel (no key, or the model failed). */
  source: 'ai' | 'offline';
  status: 'thinking' | 'streaming' | 'done' | 'stopped';
  /** Progress lines shown while generating; `step` is the one in progress. */
  steps: string[];
  step: number;
  /** The finished OpenUI program, so earlier turns can be reopened. */
  program: string;
  /** Panel title once known. */
  title: string;
  note?: string;
  startedAt: number;
  ms?: number;
}

export interface StudioLayer {
  id: string;
  name: string;
  kind: 'ai-edit' | 'inpaint' | 'cutout' | 'backdrop' | 'fill' | 'group' | 'shape' | 'adjust';
  /** Adjustment layers: what they do to everything below (layers/adjustLayers.ts). */
  adjust?: import('./layers/adjustLayers').AdjustSpec;
  /** History brush layer: the history step its pixels come from (retouch/historyBrush.svelte.ts). */
  paintSource?: string;
  paintedByHand?: boolean;
  /** Smart filters, applied when drawn (layers/smartObjects.ts). */
  smartFilters?: import('./layers/smartObjects').SmartFilter[];
  /** Smart object: the layers packed into it (Edit Contents unpacks them). */
  smart?: { layers: StudioLayer[] };
  /** Shape layers: vector shape or pen path (layers/shapes.ts). */
  shape?: import('./layers/shapes').ShapeSpec;
  /** Fill layers: drawn from these settings instead of an image (layers/layerStack.ts). */
  fill?: import('./layers/layerStack').FillSpec;
  /** Inside this group (layers/layerStack.ts). */
  groupId?: string | null;
  /** Clipping mask: only shows where the layer below has pixels. */
  clip?: boolean;
  /** Group folded shut in the Layers list. */
  collapsed?: boolean;
  /** Groups: Photoshop's Pass Through (adjustments inside also change the layers below the group). */
  passThrough?: boolean;
  /** Layer style (fx): shadows, glows, stroke, bevel, overlays (layers/layerStyles.ts). */
  style?: import('./layers/layerStyles').LayerStyle;
  imageUrl: string;
  /** Optional contentRect-aligned soft alpha mask (strict mask-protected compositing) */
  maskDataUrl?: string | null;
  maskEnabled: boolean;
  /** Optional subject bounding box in contentRect 0..1 space (for Magic Grab gizmo pivot) */
  bounds?: { x: number; y: number; w: number; h: number };
  /** Optional non-destructive Magic Grab transform (move, scale, rotate, flip) */
  transform?: LayerTransform;
  visible: boolean;
  opacity: number; // 0..100
  blendMode: BlendMode;
  /** Magic Grab: what covered the object's hidden parts (hair, head), drawn over it while it is in place. */
  occluderUrl?: string | null;
  /** Raised shape for Turn and Tilt in real 3D (object3d/). `of` is the picture it was made from; it is ignored for any other. */
  relief?: import('./object3d/relief').Relief & { of: string; on: boolean };
  /** Magic Grab object: gets a soft contact shadow and the snap-back behaviour. */
  grabbed?: boolean;
  /** The untouched original, kept once the AI has redrawn or rotated the object, and its bounds. */
  baseImageUrl?: string;
  baseBounds?: { x: number; y: number; w: number; h: number };
  /** The original's own 3D shape, while a redrawn picture is shown. */
  baseRelief?: StudioLayer['relief'];
  /** Rotate Object: the angle the current image was generated at (degrees). */
  aiYaw?: number;
  aiPitch?: number;
  /** Harmonize: colour transfer for the object, and its cast shadow for the spot it was harmonized at. */
  tone?: { gain: [number, number, number]; offset: [number, number, number] } | null;
  shadowUrl?: string | null;
  /** Harmonize: what sits in front of the object at that spot (fingers holding it). */
  frontUrl?: string | null;
  harmonizedAt?: LayerTransform | null;
  /** Live Surface / Perspective Text metadata so dragging or adjusting corners re-displaces onto the surface underneath. */
  surfaceText?: import('./text/surfaceMotion').Placement & {
    text: string;
    quad: { tl: [number, number]; tr: [number, number]; br: [number, number]; bl: [number, number] };
    color: string;
    font?: string;
    weight?: number;
    caps?: boolean;
    displaceStrength: number;
    /** Optional cylindrical/arch bend (-0.35..0.35) for curved surfaces like bottles or curved panels. */
    curve?: number;
    /** Optional standalone graphic/poster data URL projected onto the surface instead of flat text. */
    graphicImageUrl?: string;
  };
}

export interface AiLayerState {
  imageUrl: string | null;
  label: string;
  visible: boolean;
  opacity: number;
  blendMode: BlendMode;
}

export interface HistogramData {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  luma: Uint32Array;
  maxCount: number;
  mean: number;
  median: number;
  stdDev: number;
  clippedShadowsPct: number;
  clippedHighlightsPct: number;
}

interface SampledColor {
  hex: string;
  r: number;
  g: number;
  b: number;
  h: number;
  s: number;
  l: number;
  x: number;
  y: number;
}

export interface ExportOptions {
  /** Skip the crop (full photo, layer coordinates). */
  noCrop?: boolean;
  /** Leave the text layers out. */
  noText?: boolean;
  mime?: string;
  quality?: number;
  scaleMode?: 'native' | 'half' | '2k' | '4k' | 'web';
  cutoutObjectId?: string | null;
  /** Output colour space (embedded as an ICC profile in JPEG / PNG). Default sRGB. */
  profile?: import('./color/iccProfiles').ColorProfileId;
  /** 16-bit export: return 16-bit RGB pixels (sRGB) in rgb16 instead of an encoded file. */
  bits16?: boolean;
}
export interface ExportedImage {
  dataUrl: string;
  width: number;
  height: number;
  /** bits16 only: RGB, 3 values per pixel, 0..65535. */
  rgb16?: Uint16Array;
  /** bits16 only: true when the colour grade really was computed above 8 bits. */
  precise?: boolean;
}

/** Undo steps kept per photo. Steps share unchanged objects, so this stays light. */
export const HISTORY_LIMIT = 50;

export interface StudioSnapshot {
  id: string;
  label: string;
  adjustments: Adjustments;
  curves: CurvesState;
  hslMixer?: HslMixerState;
  colorWheels?: ColorWheelsState;
  portraitBokeh?: PortraitBokehState;
  transform: CropTransformState;
  typography: TypographyState;
  backdropId: string;
  aiLayer: AiLayerState;
  layers?: StudioLayer[];
  inpaintRemoved: boolean;
  sceneObjects: SceneObject[];
  filters?: FilterInstance[];
  localAdjustments?: LocalAdjustment[];
  retouchSpots?: RetouchSpot[];
  textLayers?: TextLayer[];
  /** Liquify offsets (retouch/liquify.ts); shared between snapshots, never changed in place. */
  liquify?: import('./retouch/liquify').LiquifyField | null;
  /** The base photo (changes with Canvas Size / Image Size / Perspective Crop). */
  base?: { url: string; w: number; h: number };
}

/** 'off': no picture-making at all, so nothing is charged for an image model. */
type ImageEngine = 'gemini' | 'ideogram' | 'compatible' | 'off';

export interface ApiSettings {
  mainEngine: 'gemini' | 'compatible';
  imageKey: string;
  imageBaseUrl: string;
  imageModel: string;
  reuseGemini: boolean;
  shortcuts: Record<string, string>;
  overlayColor: string;
  overlayOpacity: number;
  imageEngine: ImageEngine;
  reviewPanelMasks: boolean;
  /** Keep the keys on this PC (encrypted by Windows). Otherwise they last until the app closes. */
  rememberKeys: boolean;
  /** Also use keys set in Windows itself (GEMINI_API_KEY and so on). Off unless the user turns it on. */
  useWindowKeys: boolean;
  geminiKey: string;
  geminiImageModel: string;
  geminiVisionModel: string;
  ideogramKey: string;
  llmKey: string;
  llmBaseUrl: string;
  llmModel: string;
  ideogramModel: string;
}

export function defaultCurves(): CurvesState {
  const line = (): CurvePoint[] => [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ];
  return { rgb: line(), r: line(), g: line(), b: line() };
}

export function cloneCurves(c: CurvesState): CurvesState {
  return {
    rgb: c.rgb.map((p) => ({ ...p })),
    r: c.r.map((p) => ({ ...p })),
    g: c.g.map((p) => ({ ...p })),
    b: c.b.map((p) => ({ ...p })),
  };
}

export type CurvePresetName = 'linear' | 's-curve' | 'matte' | 'high-key' | 'cross';

/** Tone-curve presets (Curves panel and Effects Wiki). */
export function curvePreset(name: CurvePresetName): CurvesState {
  const next = defaultCurves();
  if (name === 's-curve') {
    next.rgb = [
      { x: 0, y: 0 },
      { x: 0.25, y: 0.18 },
      { x: 0.5, y: 0.5 },
      { x: 0.75, y: 0.83 },
      { x: 1, y: 1 },
    ];
  } else if (name === 'matte') {
    next.rgb = [
      { x: 0, y: 0.08 },
      { x: 0.28, y: 0.24 },
      { x: 0.75, y: 0.78 },
      { x: 1, y: 0.94 },
    ];
  } else if (name === 'high-key') {
    next.rgb = [
      { x: 0, y: 0.03 },
      { x: 0.35, y: 0.48 },
      { x: 0.7, y: 0.82 },
      { x: 1, y: 1 },
    ];
  } else if (name === 'cross') {
    next.r = [
      { x: 0, y: 0.03 },
      { x: 0.5, y: 0.56 },
      { x: 1, y: 1 },
    ];
    next.b = [
      { x: 0, y: 0.08 },
      { x: 0.5, y: 0.44 },
      { x: 1, y: 0.9 },
    ];
  }
  return next;
}

export function defaultTransform(): CropTransformState {
  return {
    x: 0,
    y: 0,
    w: 1,
    h: 1,
    aspect: 'free',
    rotation90: 0,
    straighten: 0,
    flipH: false,
    flipV: false,
  };
}

export function defaultHslMixer(): HslMixerState {
  return {
    red: { hue: 0, sat: 0, lum: 0 },
    orange: { hue: 0, sat: 0, lum: 0 },
    yellow: { hue: 0, sat: 0, lum: 0 },
    green: { hue: 0, sat: 0, lum: 0 },
    blue: { hue: 0, sat: 0, lum: 0 },
    purple: { hue: 0, sat: 0, lum: 0 },
  };
}

export function cloneHslMixer(m: HslMixerState): HslMixerState {
  return {
    red: { ...m.red },
    orange: { ...m.orange },
    yellow: { ...m.yellow },
    green: { ...m.green },
    blue: { ...m.blue },
    purple: { ...m.purple },
  };
}

export function defaultColorWheels(): ColorWheelsState {
  return {
    shadows: { hue: 220, sat: 0, lum: 0 },
    midtones: { hue: 35, sat: 0, lum: 0 },
    highlights: { hue: 45, sat: 0, lum: 0 },
  };
}

export function cloneColorWheels(w: ColorWheelsState): ColorWheelsState {
  return {
    shadows: { ...w.shadows },
    midtones: { ...w.midtones },
    highlights: { ...w.highlights },
  };
}

export function defaultPortraitBokeh(): PortraitBokehState {
  return { enabled: false, blurPx: 10, subjectObjectId: null };
}

export function defaultAdjustments(): Adjustments {
  return {
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    warmth: 0,
    tint: 0,
    vibrance: 0,
    saturation: 0,
    hue: 0,
    sharpen: 0,
    clarity: 0,
    dehaze: 0,
    denoise: 0,
    blur: 0,
    vignette: 0,
    grain: 0,
    fade: 0,
    grayscale: false,
    invert: false,
    presetId: 'natural',
  };
}

export function defaultTypography(): TypographyState {
  return {
    enabled: false,
    title: 'VIBEGRAPH',
    subtitle: 'EDITORIAL EDITION',
    position: 'top',
    style: 'editorial',
    color: '#ffffff',
  };
}

export function defaultAiLayer(): AiLayerState {
  return {
    imageUrl: null,
    label: 'AI Pass',
    visible: true,
    opacity: 100,
    blendMode: 'source-over',
  };
}

const STORAGE_KEY = 'vibegraph_settings_v1';

function loadSavedSettings(): ApiSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      upgradeModelDefaults(parsed);
      return {
        mainEngine:
          parsed.mainEngine ??
          (parsed.llmKey || (parsed.llmBaseUrl && !parsed.llmBaseUrl.includes('generativelanguage.googleapis.com'))
            ? 'compatible'
            : 'gemini'),
        imageKey: '',
        imageBaseUrl: parsed.imageBaseUrl ?? 'https://api.openai.com/v1',
        imageModel: parsed.imageModel ?? 'gpt-image-2.6-flare',
        reuseGemini: parsed.reuseGemini ?? true,
        shortcuts: parsed.shortcuts ?? {},
        overlayColor: parsed.overlayColor ?? '#389cff',
        overlayOpacity: parsed.overlayOpacity ?? 38,
        imageEngine:
          parsed.imageEngine === 'compatible' || parsed.imageEngine === 'off'
            ? parsed.imageEngine
            : parsed.imageEngine === 'ideogram'
              ? 'ideogram'
              : 'gemini',
        reviewPanelMasks: parsed.reviewPanelMasks !== false,
        rememberKeys: parsed.rememberKeys === true,
        useWindowKeys: parsed.useWindowKeys === true,
        geminiKey: '',
        geminiImageModel: parsed.geminiImageModel ?? GEMINI_IMAGE,
        geminiVisionModel: parsed.geminiVisionModel ?? 'gemini-3.8-flash',
        ideogramKey: '',
        llmKey: '',
        llmBaseUrl: parsed.llmBaseUrl ?? 'https://generativelanguage.googleapis.com/v1beta/openai',
        llmModel: parsed.llmModel ?? 'gemini-3.8-flash',
        ideogramModel: parsed.ideogramModel ?? 'ideogram-3',
      };
    }
  } catch {
    // ignore storage failures
  }
  return {
    mainEngine: 'gemini',
    imageKey: '',
    imageBaseUrl: 'https://api.openai.com/v1',
    imageModel: 'gpt-image-2.6-flare',
    reuseGemini: true,
    shortcuts: {},
    overlayColor: '#389cff',
    overlayOpacity: 38,
    imageEngine: 'gemini',
    reviewPanelMasks: true,
    rememberKeys: false,
    useWindowKeys: false,
    geminiKey: '',
    geminiImageModel: GEMINI_IMAGE,
    geminiVisionModel: 'gemini-3.8-flash',
    ideogramKey: '',
    llmKey: '',
    llmBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    llmModel: 'gemini-3.8-flash',
    ideogramModel: 'ideogram-3',
  };
}

// The RF-DETR engine is gone: free the 123 MB its download took, for anyone who used it.
void globalThis.caches?.delete('rfdetr-seg-nano-v1').catch(() => {});

class StudioStore {
  uploadedImageUrl = $state<string | null>(null);
  /** The image URL the canvas has finished loading (equals uploadedImageUrl once it can render). */
  loadedImageUrl = $state<string | null>(null);
  /** Batch export is stepping through photos: skip per-photo background work (EdgeTAM encoding). */
  batchBusy = $state(false);
  documentName = $state<string | null>(null);
  imageDimensions = $state<{ width: number; height: number }>({ width: 960, height: 640 });
  /** Normalized content rectangle inside 960x640 stage (excludes letterbox bars) */
  contentRect = $state<{ x: number; y: number; w: number; h: number }>({ x: 0, y: 0, w: 1, h: 1 });
  maskVersion = $state<number>(0);

  // Active editing state (non-destructive)
  adjustments = $state<Adjustments>(defaultAdjustments());
  curves = $state<CurvesState>(defaultCurves());
  hslMixer = $state<HslMixerState>(defaultHslMixer());
  colorWheels = $state<ColorWheelsState>(defaultColorWheels());
  portraitBokeh = $state<PortraitBokehState>(defaultPortraitBokeh());
  transform = $state<CropTransformState>(defaultTransform());
  typography = $state<TypographyState>(defaultTypography());
  aiLayer = $state<AiLayerState>(defaultAiLayer());
  layers = $state<StudioLayer[]>([]);
  activeLayerId = $state<string | null>(null);
  /** Layers picked together in the Layers list (Ctrl / Shift+click), for group / align / distribute. */
  selectedLayerIds = $state<string[]>([]);
  /** Foreground / background colours (gradient and paint bucket tools). */
  fgColor = $state('#000000');
  bgColor = $state('#ffffff');
  /** Set by PhotoCanvas: the edited photo's colour at photo (u, v), a 3×3 average of the preview. */
  readEditedPixel: ((u: number, v: number) => [number, number, number] | null) | null = null;
  /** Painting: the layer's live canvas, drawn instead of its picture while it matches (paint/paintBrush.svelte.ts). */
  livePaint = $state.raw<{ layerId: string; canvas: HTMLCanvasElement; url: string } | null>(null);
  livePaintVersion = $state(0);
  /** The open document was saved (batch/filmstrip.svelte.ts tracks unsaved changes). */
  markDocSaved: (() => void) | null = null;
  /** Set by PhotoCanvas: pieces of the document at the photo's full size, for Save as PSD (io/psd.ts). */
  psdRender: {
    base: () => HTMLCanvasElement | null;
    layer: (l: StudioLayer) => HTMLCanvasElement;
    text: (t: import('./text/textLayers').TextLayer) => HTMLCanvasElement;
  } | null = null;
  /** Set by PhotoCanvas: just these layers, composited on a see-through canvas at the photo's size. */
  renderLayersImage: ((ids: string[]) => HTMLCanvasElement | null) | null = null;
  /** Set by PhotoCanvas: photo + retouch + liquify + layers (no global looks), for the history brush. */
  renderPixelLayer: ((maxEdge?: number) => HTMLCanvasElement | null) | null = null;
  /** Set by the shape overlay: ends the pen path being drawn. */
  finishPenPath: (() => void) | null = null;
  /** A pen path or selection shape is being drawn: the selected mask's points step aside. */
  drawingOutline = $state(false);
  /** Shape tool (U) and pen (P) settings; a selected shape layer follows them too. */
  shapeTool = $state<ShapeStyle & { kind: LiveShapeKind; penMode: 'shape' | 'selection' }>({
    kind: 'rect',
    penMode: 'selection',
    fill: '#2680eb',
    fillOn: true,
    stroke: '#ffffff',
    strokeOn: false,
    strokeWidth: 6,
    dash: 'solid',
    radius: 0,
    sides: 6,
    inner: 0.5,
  });
  gradientTool = $state({ kind: 'linear' as 'linear' | 'radial', toTransparent: false });
  bucketTool = $state({ tolerance: 32, contiguous: true });
  /** Non-destructive tool stack (blur, sharpen, stylize, distort, ...), see effects/filters.ts */
  filters = $state<FilterInstance[]>([]);
  /** Bumped whenever a tool slider moves, so the canvas can render a fast draft while dragging. */
  filterInteractionAt = $state<number>(0);

  // Object selection
  sceneObjects = $state<SceneObject[]>([]);
  selectedObjectId = $state<string | null>(null);
  hoveredObjectId = $state<string | null>(null);
  showObjectOverlay = $state<boolean>(true);
  clickAction = $state<'select' | 'add' | 'exclude' | 'new'>('select');
  samStatus = $state<EdgeTamPhase>('idle');
  maskMethod = $state('');
  maskTimings = $state('');
  maskReview = $state('');
  maskReviewObjectId = $state<string | null>(null);
  maskDiagnostics = $state(false);
  maskPreviews = $state<Array<{ label: string; url: string }>>([]);
  samMessage = $state<string>('');
  samProgress = $state<number>(0);
  samDevice = $state<'webgpu' | 'wasm'>('wasm');
  samHoverPreview = $state<boolean>(false); // hover preview disabled: selection is click-only
  maskView = $state<'outline' | 'overlay'>('outline');
  /** Select tool: AI click-select, or a classic shape (selection/classicSelect.ts). */
  selectShape = $state<'ai' | import('./selection/classicSelect').SelectShape>('ai');
  /** Classic selections: how a new shape combines with the selection (Shift adds, Alt subtracts). */
  selectOp = $state<import('./selection/classicSelect').SelectOp>('new');
  wandTolerance = $state(32);
  wandContiguous = $state(true);
  /** Pen tablets: what pen pressure changes on brushes. */
  penPressure = $state<'both' | 'size' | 'opacity' | 'off'>(
    (() => {
      try {
        const v = localStorage.getItem('vibegraph.penPressure');
        return v === 'size' || v === 'opacity' || v === 'off' ? v : 'both';
      } catch {
        return 'both';
      }
    })(),
  );
  setPenPressure(v: 'both' | 'size' | 'opacity' | 'off') {
    this.penPressure = v;
    try {
      localStorage.setItem('vibegraph.penPressure', v);
    } catch {
      /* storage full */
    }
  }
  isSegmenting = $state<boolean>(false);

  // Preview states for offline / instant visual feedback
  backdropId = $state<string>('original');
  backdropPrompt = $state<string>('Soft seamless studio cyclorama lighting');
  inpaintRemoved = $state<boolean>(false);
  inpaintPrompt = $state<string>('');

  // Canvas tool & viewport controls
  activeTool = $state<ActiveTool>('select');
  splitEnabled = $state<boolean>(false);
  splitPos = $state<number>(0.5);
  peekOriginal = $state<boolean>(false);
  zoom = $state<number>(1);
  panX = $state<number>(0);
  panY = $state<number>(0);

  sampledColor = $state<SampledColor | null>(null);

  // Live histogram computed from edited canvas
  histogram = $state<HistogramData | null>(null);

  // OpenUI live program state
  openuiResponse = $state<string>('');
  isStreamingUI = $state<boolean>(false);
  openuiErrors = $state<string[]>([]);
  showLangDrawer = $state<boolean>(false);
  /** Increments for every new generated console; AI-chosen values apply once per run. */
  reviewingPanel = $state(false);
  historyRevision = $state(0);
  projectionJobs = $state(0);
  exportReady: () => boolean = () => false;
  openuiRunId = $state<number>(0);
  /** The generative sidebar's conversation, oldest first. */
  aiTurns = $state<AiTurn[]>([]);
  aiTurnId = $state<number | null>(null);

  // Modals & UI chrome
  settingsOpen = $state<boolean>(false);
  /** Privacy & Licences window. */
  legalOpen = $state<boolean>(false);
  exportOpen = $state<boolean>(false);
  /** Effects Wiki: left sidebar list, and the effect whose page is open (null = none). */
  wikiOpen = $state<boolean>(false);
  wikiEntryId = $state<string | null>(null);

  // AI image pass status
  isRunningModel = $state<boolean>(false);
  toastMessage = $state<string | null>(null);
  toastTone = $state<'info' | 'success' | 'error'>('info');

  // Settings & environment
  settings = $state<ApiSettings>(loadSavedSettings());
  envHasGemini = $state<boolean>(false);
  envHasIdeogram = $state<boolean>(false);
  envHasLlm = $state<boolean>(false);

  // Non-destructive snapshot history (Undo / Redo)
  history = $state<StudioSnapshot[]>([]);
  activeHistoryIndex = $state<number>(0);
  /** Named versions the user saved; they survive undo, reset and further edits. */
  snapshots = $state<StudioSnapshot[]>([]);

  // Local adjustments (masks with their own sliders): local/localAdjustments.ts
  localAdjustments = $state<LocalAdjustment[]>([]);
  /** The effect whose on-canvas pins are shown (set when its panel is used). */
  activeEffectTool = $state<string | null>(null);
  /** Tint showing what the selected mask covers (O). Never part of the photo or an export. */
  overlayColor = $state(this.settings.overlayColor);
  overlayOpacity = $state(this.settings.overlayOpacity);
  get showMaskOverlay() {
    return this.maskView === 'overlay';
  }
  set showMaskOverlay(value: boolean) {
    this.maskView = value ? 'overlay' : 'outline';
  }
  localBrush = $state({ size: 0.05, feather: 60, flow: 70, erase: false });
  // Heal & Clone spots: retouch/retouch.ts
  retouchSpots = $state<RetouchSpot[]>([]);
  /** Liquify (retouch/liquify.ts): a new field object per stroke. */
  liquify = $state.raw<import('./retouch/liquify').LiquifyField | null>(null);
  liquifyTool = $state({ mode: 'push' as import('./retouch/liquify').LiquifyMode, size: 90, strength: 50 });
  activeRetouchId = $state<string | null>(null);
  // Type layers: text/textLayers.ts (bottom first)
  textLayers = $state<TextLayer[]>([]);
  activeTextId = $state<string | null>(null);
  /** The text layer being typed into on the canvas (drawn by the editor, not the renderer). */
  editingTextId = $state<string | null>(null);
  retouchBrush = $state({
    mode: 'heal' as RetouchMode,
    size: 0.025,
    feather: 50,
    opacity: 100,
    range: 'midtones' as 'shadows' | 'midtones' | 'highlights',
    sponge: 'saturate' as 'saturate' | 'desaturate',
  });
  showRetouchSpots = $state(true);
  /** Alt+click with the retouch tool: the next spot copies from here. */
  retouchSourcePin = $state<{ u: number; v: number } | null>(null);

  /** Clipping warning on the canvas: pure white in red, pure black in blue (Shift+J). */
  showClipping = $state(false);
  /** Soft proof (print / profile preview). Everything but `enabled` is remembered. */
  softProof = $state<import('./color/softProof').ProofSettings>(
    (() => {
      const base = {
        enabled: false,
        targetId: 'press-coated',
        intent: 'perceptual' as const,
        paper: true,
        gamut: false,
      };
      try {
        return { ...base, ...JSON.parse(localStorage.getItem('vibegraph.softProof') || '{}'), enabled: false };
      } catch {
        return base;
      }
    })(),
  );
  /** What the proof preview is showing (for the badge): building, or the out-of-gamut share. */
  proofStatus = $state<{ building: boolean; oog: number | null }>({ building: false, oog: null });
  setSoftProof(patch: Partial<import('./color/softProof').ProofSettings>) {
    this.softProof = { ...this.softProof, ...patch };
    try {
      const { enabled: _e, ...keep } = this.softProof;
      localStorage.setItem('vibegraph.softProof', JSON.stringify(keep));
    } catch {
      /* storage full */
    }
  }
  /** True while hovering a history step / snapshot shows it temporarily (not an edit). */
  historyPreviewing = $state(false);
  #previewStash: StudioSnapshot | null = null;

  // Callbacks registered by Canvas / App
  getCanvasDataUrl: ((mime?: string, quality?: number, scale?: number) => string) | null = null;
  /** The finished picture at full size, at once. Slow effects freeze the app meanwhile: use exportImage where you can wait. */
  getNativeExportDataUrl: ((opts?: ExportOptions) => ExportedImage) | null = null;
  /** The same picture, with the effects worked out in the background. */
  exportImage: ((opts?: ExportOptions) => Promise<ExportedImage>) | null = null;
  getCleanImageDataUrl: ((mime?: string, quality?: number) => string) | null = null;
  segmentPrompt:
    | ((prompt: {
        points?: import('./selection/edgeTam').EdgeTamPoint[];
        box?: import('./selection/edgeTam').EdgeTamBox;
        detailUrl?: string;
      }) => Promise<import('./selection/edgeTam').EdgeTamMaskCandidate[] | null>)
    | null = null;
  /** Bumped when an AI mask image finishes decoding, so the canvas redraws with it. */
  localMaskLoads = $state(0);
  /** Bumped when effects on a big layer are ready (layers/smartObjects.ts), so the canvas redraws with them. */
  layerEffectsReady = $state(0);
  /** Big layers whose effects are still being worked out. */
  layerEffectsWaiting = $state(0);

  runAutoTone: (() => void) | null = null;
  /** Streams the OpenUI console for one tool (catalog clicks, applied-tool rows). */
  openTool: ((tool: string, target?: ToolTarget) => Promise<void>) | null = null;
  /** Streams a studio panel console (crop, curves, colorlab, ...) or the full tool catalog. */
  openPanel: ((id: string) => Promise<void>) | null = null;
  /** Switches the sidebar to one of its own panels ('text', 'retouch', 'masks', …); set by App. */
  openSidePanel: ((id: 'edit' | 'history' | 'masks' | 'retouch' | 'presets' | 'text') => void) | null = null;
  refreshSelectionPanel: (() => void) | null = null;
  selectObjectAndStreamUI: ((objectId: string | null) => Promise<void>) | null = null;
  /** Does what a recommendation says (ai/requests/idea.ts). */
  runIdea: ((idea: import('./ai/ideas').Idea) => Promise<void>) | null = null;
  runDirectEdit: ((instruction: string) => Promise<void>) | null = null;
  cycleSelectedGranularity: (() => void) | null = null;
  invertSelectedMask: (() => void) | null = null;
  /** Grow (negative = shrink) and feather the selected selection, in px; set by the canvas. */
  refineSelectedMask:
    ((patch: { expandPx?: number; featherPx?: number; inverted?: boolean }, label?: string) => Promise<void>) | null =
    null;
  /** Refine Edge on the selected object (null resets it). Resolves false if it couldn't run. */
  refineSelectedEdge:
    ((edge: import('./selection/sceneObjects').ObjectEdgeRefine | null, label?: string) => Promise<boolean>) | null =
    null;
  /** The Refine Edge panel is open (for the selected object). */
  edgeRefineOpen = $state(false);
  /** Refine Edge is computing. */
  edgeRefining = $state(false);
  exportSelectedCutout: (() => void) | null = null;
  liftSelectedAsLayer: (() => void) | null = null;
  /** What the 3D shape is busy with (object3d/solidLayer.ts). */
  solidState = $state<string | null>(null);
  /** Which AI action on a moved layer is running, for its busy label. */
  grabAiState = $state<'rotate' | 'harmonize' | null>(null);
  grabJob = $state<import('./grab/grabPreview').GrabJob | null>(null);
  magicGrabSelected: (() => Promise<void>) | null = null;
  runOfflineRemoveSelected: (() => Promise<void>) | null = null;
  /** Rotate Object (AI): re-draws the grabbed object from the angle set with Turn/Tilt. */
  rotateGrabbedWithAi: (() => Promise<void>) | null = null;
  /** Harmonize (AI): matches the grabbed object's light and colour to the scene and adds its shadow. */
  harmonizeGrabbed: (() => Promise<void>) | null = null;
  /** Spot Healing: content-aware fill of the selected mask (offline). */
  healMaskedArea: (() => Promise<void>) | null = null;
  openFilePicker: (() => void) | null = null;
  saveProject: (() => Promise<boolean>) | null = null;
  runModelAction:
    | ((payload: {
        provider: string;
        prompt: string;
        imageWeight?: number;
        targetObjectId?: string;
      }) => Promise<string | null | void>)
    | null = null;

  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  get hasImage(): boolean {
    return Boolean(this.uploadedImageUrl);
  }

  /** The mask brush is the active tool. */
  get maskMode(): boolean {
    return this.activeTool === 'select' && this.selectShape === 'brush';
  }

  set maskMode(enabled: boolean) {
    this.activeTool = 'select';
    this.selectShape = enabled ? 'brush' : 'ai';
    if (enabled) {
      this.showObjectOverlay = true;
      this.showMaskOverlay = true;
    }
  }

  get aiImageUrl(): string | null {
    return this.aiLayer.imageUrl;
  }

  set aiImageUrl(url: string | null) {
    this.aiLayer.imageUrl = url;
    if (url) {
      this.aiLayer.visible = true;
    }
  }

  get activeLayer(): StudioLayer | null {
    if (this.layers.length === 0) return null;
    if (this.activeLayerId) {
      const found = this.layers.find((l) => l.id === this.activeLayerId);
      if (found) return found;
    }
    return this.layers[this.layers.length - 1] ?? null;
  }

  addLayer(layer: Omit<StudioLayer, 'id'>, snapshotLabel?: string, insertIndex?: number): StudioLayer {
    const created: StudioLayer = {
      ...layer,
      id: `layer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    };
    if (typeof insertIndex === 'number' && Number.isFinite(insertIndex)) {
      const idx = Math.max(0, Math.min(this.layers.length, Math.round(insertIndex)));
      const next = [...this.layers];
      next.splice(idx, 0, created);
      this.layers = next;
    } else {
      this.layers = [...this.layers, created];
    }
    this.activeLayerId = created.id;
    this.aiLayer = {
      imageUrl: created.imageUrl,
      label: created.name,
      visible: created.visible,
      opacity: created.opacity,
      blendMode: created.blendMode,
    };
    if (snapshotLabel) {
      this.pushSnapshot(snapshotLabel);
    }
    return created;
  }

  updateLayer(id: string, patch: Partial<Omit<StudioLayer, 'id'>>) {
    this.layers = this.layers.map((l) => (l.id === id ? { ...l, ...patch } : l));
  }

  moveLayer(id: string, dir: 'up' | 'down') {
    const idx = this.layers.findIndex((l) => l.id === id);
    if (idx < 0) return;
    const item = this.layers[idx];
    const g = item.groupId ?? null;
    // swap with the next layer at the same level (same group)
    let j = idx;
    do j += dir === 'up' ? 1 : -1;
    while (j >= 0 && j < this.layers.length && (this.layers[j].groupId ?? null) !== g);
    if (j < 0 || j >= this.layers.length) return;
    const copy = [...this.layers];
    copy[idx] = copy[j];
    copy[j] = item;
    this.layers = copy;
    this.pushSnapshot(`Reorder ${item.name}`);
  }

  duplicateLayer(id: string) {
    const src = this.layers.find((l) => l.id === id);
    if (!src) return;
    if (src.kind !== 'group') {
      this.addLayer(
        {
          ...src,
          fill: src.fill ? { ...src.fill } : undefined,
          shape: src.shape ? cloneShape(src.shape) : undefined,
          style: cloneStyle(src.style),
          name: `${src.name} Copy`,
        },
        `Duplicate ${src.name}`,
      );
      return;
    }
    // a group with everything in it, under new ids
    const map = new Map<string, string>();
    const fresh = () => `layer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const members = [src, ...descendants(this.layers, src.id)];
    for (const m of members) map.set(m.id, fresh());
    const copies = members.map((m) => ({
      ...m,
      id: map.get(m.id)!,
      groupId: m.id === src.id ? m.groupId : map.get(m.groupId!)!,
      name: m.id === src.id ? `${m.name} Copy` : m.name,
      fill: m.fill ? { ...m.fill } : undefined,
      shape: m.shape ? cloneShape(m.shape) : undefined,
      style: cloneStyle(m.style),
      transform: m.transform ? { ...m.transform } : undefined,
    }));
    this.layers = [...this.layers, ...copies.slice(1), copies[0]];
    this.activeLayerId = copies[0].id;
    this.pushSnapshot(`Duplicate ${src.name}`);
  }

  deleteLayer(id: string) {
    const target = this.layers.find((l) => l.id === id);
    if (!target) return;
    const gone = new Set([id, ...(target.kind === 'group' ? descendants(this.layers, id).map((l) => l.id) : [])]);
    this.layers = this.layers.filter((l) => !gone.has(l.id));
    this.selectedLayerIds = this.selectedLayerIds.filter((x) => !gone.has(x));
    if (this.activeLayerId && gone.has(this.activeLayerId)) {
      this.activeLayerId = this.layers[this.layers.length - 1]?.id ?? null;
    }
    if (this.layers.length === 0) {
      this.aiLayer = defaultAiLayer();
    }
    this.pushSnapshot(`Delete ${target.name}`);
  }

  /** A colour, gradient or pattern layer on top (inside the active layer's group). */
  addFillLayer(
    fill: import('./layers/layerStack').FillSpec,
    opts: { name?: string; maskDataUrl?: string | null; label?: string; snapshot?: boolean } = {},
  ) {
    // above the active layer's level (a selected group gets the new layer above it, not inside)
    const group = this.activeLayer?.groupId ?? null;
    const n = this.layers.filter((l) => l.kind === 'fill').length + 1;
    const created = this.addLayer({
      name: opts.name ?? `${FILL_LABEL[fill.type]} ${n}`,
      kind: 'fill',
      imageUrl: '',
      fill,
      maskDataUrl: opts.maskDataUrl ?? null,
      maskEnabled: Boolean(opts.maskDataUrl),
      visible: true,
      opacity: 100,
      blendMode: 'source-over',
      groupId: group,
    });
    this.selectedLayerIds = [created.id];
    if (opts.snapshot !== false) this.pushSnapshot(opts.label ?? `New ${FILL_LABEL[fill.type].toLowerCase()}`);
    return created;
  }

  /** An adjustment layer above the active layer (masked to the selection, if there is one). */
  addAdjustLayer(
    kind: import('./layers/adjustLayers').AdjustKind,
    opts: {
      maskDataUrl?: string | null;
      spec?: import('./layers/adjustLayers').AdjustSpec;
      name?: string;
      snapshot?: boolean;
    } = {},
  ) {
    const group =
      this.activeLayer?.kind === 'group' ? (this.activeLayer.groupId ?? null) : (this.activeLayer?.groupId ?? null);
    const label = adjustLabel(kind);
    const n = this.layers.filter((l) => l.kind === 'adjust' && l.adjust?.kind === kind).length + 1;
    const created = this.addLayer({
      name: opts.name ?? (n > 1 ? `${label} ${n}` : label),
      kind: 'adjust',
      imageUrl: '',
      adjust: opts.spec ?? defaultAdjust(kind),
      maskDataUrl: opts.maskDataUrl ?? null,
      maskEnabled: Boolean(opts.maskDataUrl),
      visible: true,
      opacity: 100,
      blendMode: 'source-over',
      groupId: group,
    });
    this.selectedLayerIds = [created.id];
    if (opts.snapshot !== false) this.pushSnapshot(`New ${label} layer`);
    return created;
  }

  private adjustTimer: ReturnType<typeof setTimeout> | null = null;
  /** Changes an adjustment layer's settings (one history step per pause). */
  setAdjust(id: string, patch: Partial<import('./layers/adjustLayers').AdjustSpec>) {
    const l = this.layers.find((x) => x.id === id);
    if (!l?.adjust) return;
    this.updateLayer(id, { adjust: { ...l.adjust, ...patch } });
    if (this.adjustTimer) clearTimeout(this.adjustTimer);
    this.adjustTimer = setTimeout(() => {
      this.adjustTimer = null;
      this.pushSnapshot(`Edit ${adjustLabel(l.adjust!.kind)}`);
    }, 400);
  }

  /** A shape or pen-path layer on top (inside the active layer's group). */
  addShapeLayer(shape: ShapeSpec, opts: { name?: string; label?: string; snapshot?: boolean } = {}) {
    const group = this.activeLayer?.groupId ?? null;
    const n = this.layers.filter((l) => l.kind === 'shape').length + 1;
    const { width, height } = this.imageDimensions;
    const created = this.addLayer({
      name: opts.name ?? `${SHAPE_LABEL[shape.kind]} ${n}`,
      kind: 'shape',
      imageUrl: '',
      shape,
      bounds: shapeBounds(shape, width, height),
      maskDataUrl: null,
      maskEnabled: false,
      visible: true,
      opacity: 100,
      blendMode: 'source-over',
      groupId: group,
    });
    this.selectedLayerIds = [created.id];
    if (opts.snapshot !== false) this.pushSnapshot(opts.label ?? `New ${SHAPE_LABEL[shape.kind].toLowerCase()}`);
    return created;
  }

  /** New shape (keeps the box up to date). */
  setLayerShape(id: string, shape: ShapeSpec) {
    const { width, height } = this.imageDimensions;
    this.updateLayer(id, { shape, bounds: shapeBounds(shape, width, height) });
  }

  private shapeStyleTimer: ReturnType<typeof setTimeout> | null = null;
  /** Shape style from the options strip / Layers panel: the tool's defaults and the selected shape layer. */
  setShapeStyle(patch: Partial<ShapeStyle> & { arrowStart?: boolean; arrowEnd?: boolean }, label = 'Shape style') {
    const { arrowStart, arrowEnd, ...toolPatch } = patch;
    Object.assign(this.shapeTool, toolPatch);
    const l = this.activeLayer;
    if (l?.kind !== 'shape' || !l.shape) return;
    const next: ShapeSpec = { ...cloneShape(l.shape), ...toolPatch };
    if (arrowStart !== undefined) next.arrowStart = arrowStart;
    if (arrowEnd !== undefined) next.arrowEnd = arrowEnd;
    this.setLayerShape(l.id, next);
    if (this.shapeStyleTimer) clearTimeout(this.shapeStyleTimer);
    this.shapeStyleTimer = setTimeout(() => this.pushSnapshot(label), 400);
  }

  /** Puts a shape layer's move / scale / rotate / warp into its points (stays sharp, points editable). */
  settleShapeLayer(id: string): boolean {
    const l = this.layers.find((x) => x.id === id);
    if (!l?.shape) return false;
    const patch = bakeShapeLayer(l, this.imageDimensions.width, this.imageDimensions.height);
    if (!patch) return false;
    this.updateLayer(id, patch);
    return true;
  }

  /** Puts the selected layers (or the active one) in a new group, where the topmost of them was. */
  groupLayers(ids?: string[]) {
    const pick = (
      ids?.length
        ? ids
        : this.selectedLayerIds.length
          ? this.selectedLayerIds
          : this.activeLayerId
            ? [this.activeLayerId]
            : []
    )
      .map((id) => this.layers.find((l) => l.id === id))
      .filter((l): l is StudioLayer => Boolean(l));
    if (!pick.length) return;
    // all at the level of the first one picked
    const parent = pick[0].groupId ?? null;
    const members = pick.filter((l) => (l.groupId ?? null) === parent);
    const memberIds = new Set(members.map((l) => l.id));
    const top = Math.max(...members.map((l) => this.layers.indexOf(l)));
    const n = this.layers.filter((l) => l.kind === 'group').length + 1;
    const group: StudioLayer = {
      id: `layer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: `Group ${n}`,
      kind: 'group',
      imageUrl: '',
      maskDataUrl: null,
      maskEnabled: false,
      visible: true,
      opacity: 100,
      blendMode: 'source-over',
      groupId: parent,
    };
    const list: StudioLayer[] = [];
    this.layers.forEach((l, i) => {
      if (!memberIds.has(l.id)) list.push(l);
      if (i === top) {
        // members keep their order, just below the group
        for (const m of this.layers) if (memberIds.has(m.id)) list.push({ ...m, groupId: group.id });
        list.push(group);
      }
    });
    this.layers = list;
    this.activeLayerId = group.id;
    this.selectedLayerIds = [group.id];
    this.pushSnapshot('Group layers');
  }

  /** Takes a group's layers out of it (they stay where they are) and removes the group. */
  ungroupLayer(id: string) {
    const g = this.layers.find((l) => l.id === id && l.kind === 'group');
    if (!g) return;
    this.layers = this.layers
      .filter((l) => l.id !== id)
      .map((l) => (l.groupId === id ? { ...l, groupId: g.groupId ?? null } : l));
    this.activeLayerId = this.layers[this.layers.length - 1]?.id ?? null;
    this.selectedLayerIds = [];
    this.pushSnapshot('Ungroup');
  }

  toggleClip(id: string) {
    const l = this.layers.find((x) => x.id === id);
    if (!l) return;
    this.updateLayer(id, { clip: !l.clip });
    this.pushSnapshot(l.clip ? 'Release clipping mask' : 'Create clipping mask');
  }

  /** Copy / paste layer style clipboard (kept between sessions). */
  // ---- Rulers, guides and snapping (canvas/snapping.ts, components/canvas/Rulers.svelte) ----
  showRulers = $state(typeof localStorage !== 'undefined' && localStorage.getItem('vibegraph.rulers') === '1');
  showGuides = $state(true);
  snapEnabled = $state(typeof localStorage === 'undefined' || localStorage.getItem('vibegraph.snap') !== '0');
  snapToLayers = $state(true);
  /** Guides of this photo (saved with the project, not part of undo). */
  guides = $state<import('./canvas/snapping').Guide[]>([]);
  /** Lines the current drag snapped to (shown while dragging). */
  snapLines = $state<import('./canvas/snapping').SnapLine[]>([]);

  setRulers(on: boolean) {
    this.showRulers = on;
    try {
      localStorage.setItem('vibegraph.rulers', on ? '1' : '0');
    } catch {
      /* private mode */
    }
  }
  setSnap(on: boolean) {
    this.snapEnabled = on;
    try {
      localStorage.setItem('vibegraph.snap', on ? '1' : '0');
    } catch {
      /* private mode */
    }
  }
  addGuide(axis: 'x' | 'y', pos: number) {
    const g = {
      id: `guide-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      axis,
      pos: Math.max(0, Math.min(1, pos)),
    };
    this.guides = [...this.guides, g];
    this.showGuides = true;
    return g;
  }
  moveGuide(id: string, pos: number) {
    this.guides = this.guides.map((g) => (g.id === id ? { ...g, pos: Math.max(0, Math.min(1, pos)) } : g));
  }
  removeGuide(id: string) {
    this.guides = this.guides.filter((g) => g.id !== id);
  }
  clearGuides() {
    this.guides = [];
  }

  /** Free Transform (Ctrl+T): which handles are live. */
  transformMode = $state<'free' | 'skew' | 'distort' | 'perspective' | 'warp'>('free');
  /** Toolbar → overlay: apply a warp preset (a new object each time). */
  warpPresetRequest = $state<{ kind: import('./layers/freeTransform').WarpPreset; bend: number } | null>(null);
  /** Set by the Free Transform overlay: puts the layer back as it was. */
  transformCancel: (() => void) | null = null;

  /** Layers Free Transform can work on (image layers: not fills or groups). */
  transformableLayer(): StudioLayer | null {
    const ok = (l: StudioLayer | null | undefined) =>
      !!l && l.kind !== 'fill' && l.kind !== 'group' && l.kind !== 'adjust' && l.visible !== false;
    if (ok(this.activeLayer)) return this.activeLayer;
    for (let i = this.layers.length - 1; i >= 0; i--) if (ok(this.layers[i])) return this.layers[i];
    return null;
  }

  /** Ctrl+T: Free Transform on the active (or top) image layer. */
  startFreeTransform(mode: 'free' | 'skew' | 'distort' | 'perspective' | 'warp' = 'free'): boolean {
    const l = this.transformableLayer();
    if (!l) return false;
    this.activeLayerId = l.id;
    const m = l.transform?.mesh;
    if (m && m.n > 3 && l.transform) {
      // a puppet grid is too fine to edit by hand: hand Free Transform a 4×4 warp of it
      const { puppet: _p, ...rest } = l.transform;
      this.updateLayer(l.id, { transform: { ...rest, mesh: { n: 3, pts: gridPts(3, meshMapper(m)) } } });
    }
    this.transformMode = m && mode === 'free' ? (m.n === 1 ? 'distort' : 'warp') : mode;
    this.activeTool = 'transform';
    return true;
  }

  /** Back to a plain box: drops distort / perspective / warp and skew. */
  resetLayerWarp(id: string) {
    const l = this.layers.find((x) => x.id === id);
    if (!l?.transform) return;
    const { mesh: _m, skewX: _x, skewY: _y, ...rest } = l.transform;
    this.updateLayer(id, { transform: rest });
    this.pushSnapshot('Reset transform');
  }

  copiedLayerStyle = $state<LayerStyle | null>(
    (() => {
      try {
        return JSON.parse(localStorage.getItem('vibegraph.copiedLayerStyle') || 'null');
      } catch {
        return null;
      }
    })(),
  );
  copyLayerStyle(id: string) {
    const l = this.layers.find((x) => x.id === id);
    if (!l?.style) return;
    this.copiedLayerStyle = cloneStyle(l.style)!;
    try {
      localStorage.setItem('vibegraph.copiedLayerStyle', JSON.stringify(this.copiedLayerStyle));
    } catch {
      /* storage full */
    }
    this.showToast('Layer style copied', 'success', 1200);
  }
  /** Pastes onto the given layers (or the picked ones). */
  pasteLayerStyle(ids?: string[]) {
    const st = this.copiedLayerStyle;
    const targets = ids?.length
      ? ids
      : this.selectedLayerIds.length
        ? this.selectedLayerIds
        : this.activeLayerId
          ? [this.activeLayerId]
          : [];
    if (!st || !targets.length) return;
    this.layers = this.layers.map((l) => (targets.includes(l.id) ? { ...l, style: cloneStyle(st) } : l));
    this.pushSnapshot(targets.length > 1 ? `Paste layer style (${targets.length})` : 'Paste layer style');
  }
  setLayerStyle(id: string, style: LayerStyle | undefined, label?: string) {
    this.layers = this.layers.map((l) => (l.id === id ? { ...l, style } : l));
    if (label) this.pushSnapshot(label);
  }

  /** Moves layers by the transforms align / distribute worked out. */
  applyLayerMoves(patch: Map<string, LayerTransform>, label: string) {
    if (!patch.size) return;
    this.layers = this.layers.map((l) => (patch.has(l.id) ? { ...l, transform: patch.get(l.id) } : l));
    this.pushSnapshot(label);
  }

  /** False for clothing someone is wearing (see grabPolicy). */
  get canMagicGrabSelected(): boolean {
    const o = this.selectedObject;
    if (!o || o.wornClothing === true) return false;
    return !isWornClothing(`${o.label} ${o.shortLabel}`);
  }

  get selectedObject(): SceneObject | null {
    if (!this.selectedObjectId) return null;
    return this.sceneObjects.find((o) => o.id === this.selectedObjectId) ?? null;
  }

  updateObjectEdit(objectId: string, patch: Partial<ObjectLocalEdit>, snapshotLabel?: string) {
    this.sceneObjects = this.sceneObjects.map((o) =>
      o.id === objectId ? { ...o, localEdit: { ...o.localEdit, ...patch } } : o,
    );
    if (snapshotLabel) {
      this.pushSnapshot(snapshotLabel);
    }
  }

  updateSelectedObjectEdit(patch: Partial<ObjectLocalEdit>, snapshotLabel?: string) {
    if (!this.selectedObjectId) return;
    this.updateObjectEdit(this.selectedObjectId, patch, snapshotLabel);
  }

  resetSceneObjectEdits() {
    this.sceneObjects = this.sceneObjects.map((o) => ({
      ...o,
      localEdit: defaultObjectEdit(),
    }));
  }

  showToast(message: string, tone: 'info' | 'success' | 'error' = 'info', ms = 2400) {
    this.toastMessage = message;
    this.toastTone = tone;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastMessage = null;
    }, ms);
  }

  saveSettings() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          ...this.settings,
          modelDefaultsVersion: 2,
          imageKey: '',
          geminiKey: '',
          ideogramKey: '',
          llmKey: '',
        }),
      );
    } catch {
      // ignore
    }
    this.keepKeys?.();
  }
  /** Desktop app: remembers or forgets the keys (see ai/keyStore.ts). */
  keepKeys?: () => void;

  /** Whether a key set in Windows stands in for this one (only when the user allowed it). */
  windowKeyFor(name: 'geminiKey' | 'imageKey' | 'ideogramKey' | 'llmKey'): boolean {
    if (!this.settings.useWindowKeys) return false;
    return name === 'geminiKey'
      ? this.envHasGemini
      : name === 'ideogramKey'
        ? this.envHasIdeogram
        : name === 'llmKey' && this.envHasLlm;
  }

  get hasGeminiConfigured(): boolean {
    return (
      this.settings.mainEngine === 'gemini' && (!!this.settings.geminiKey.trim() || this.windowKeyFor('geminiKey'))
    );
  }

  get hasIdeogramConfigured(): boolean {
    return this.settings.ideogramKey.trim().length > 0 || this.windowKeyFor('ideogramKey');
  }

  get hasImageModelConfigured(): boolean {
    if (this.settings.imageEngine === 'off') return false;
    if (this.settings.imageEngine === 'compatible') return !!this.settings.imageKey.trim();
    if (this.settings.imageEngine === 'gemini')
      return this.settings.reuseGemini
        ? !!this.settings.geminiKey.trim() || this.windowKeyFor('geminiKey')
        : !!this.settings.imageKey.trim();
    return this.hasIdeogramConfigured;
  }

  /** Image-model features that go through nanoBananaRaw (Gemini or an OpenAI-compatible provider). */
  get canMakePictures(): boolean {
    return this.hasImageModelConfigured && this.settings.imageEngine !== 'ideogram';
  }

  get imageApiKey() {
    return this.settings.imageEngine === 'gemini' && this.settings.reuseGemini
      ? this.settings.geminiKey
      : this.settings.imageKey;
  }
  get activeImageEngineLabel(): string {
    if (this.settings.imageEngine === 'compatible')
      return this.hasImageModelConfigured ? this.settings.imageModel : 'Preview Mode';
    if (this.settings.imageEngine === 'gemini') {
      return this.hasImageModelConfigured ? 'Nano Banana Live' : 'Preview Mode';
    }
    return this.hasIdeogramConfigured ? 'Ideogram Live' : 'Preview Mode';
  }

  get hasLlmConfigured(): boolean {
    return this.settings.mainEngine === 'gemini'
      ? this.hasGeminiConfigured
      : !!this.settings.llmKey.trim() || this.windowKeyFor('llmKey');
  }

  setAdjustment(key: ToneControlKey, value: number) {
    this.adjustments[key] = value;
  }

  applyPreset(preset: Omit<import('./presets/looks').LookPreset, 'about'>) {
    this.adjustments = {
      ...defaultAdjustments(),
      exposure: preset.exposure,
      contrast: preset.contrast,
      highlights: preset.highlights ?? 0,
      shadows: preset.shadows ?? 0,
      warmth: preset.warmth,
      tint: preset.tint ?? 0,
      vibrance: preset.vibrance ?? 0,
      saturation: preset.saturation,
      vignette: preset.vignette,
      grain: preset.grain,
      fade: preset.fade ?? 0,
      grayscale: preset.grayscale ?? false,
      presetId: preset.id,
    };
    this.pushSnapshot(preset.name);
  }

  applyCurvePreset(name: CurvePresetName) {
    this.curves = curvePreset(name);
    this.pushSnapshot(`Curve: ${name}`);
  }

  setCropAspect(aspect: CropTransformState['aspect']) {
    this.transform.aspect = aspect;
    if (aspect === 'free') return;
    const ratios: Record<Exclude<CropTransformState['aspect'], 'free'>, number> = {
      '1:1': 1,
      '4:5': 4 / 5,
      '16:9': 16 / 9,
      '3:2': 3 / 2,
      '9:16': 9 / 16,
    };
    const stageRatio = this.imageDimensions.width / Math.max(1, this.imageDimensions.height);
    const target = ratios[aspect];
    let w = 0.88;
    let h = (w * stageRatio) / target;
    if (h > 0.88) {
      h = 0.88;
      w = (h * target) / stageRatio;
    }
    this.transform.w = Math.min(1, Math.max(0.15, w));
    this.transform.h = Math.min(1, Math.max(0.15, h));
    this.transform.x = (1 - this.transform.w) / 2;
    this.transform.y = (1 - this.transform.h) / 2;
  }

  rotate90(delta: 90 | -90) {
    const next = (((this.transform.rotation90 + delta) % 360) + 360) % 360;
    this.transform.rotation90 = next as 0 | 90 | 180 | 270;
    if (this.textLayers.length) {
      this.textLayers = this.textLayers.map((t) => ({
        ...t,
        x: delta === 90 ? 1 - t.y : t.y,
        y: delta === 90 ? t.x : 1 - t.x,
        rotation: (((t.rotation + delta) % 360) + 360) % 360,
      }));
    }
    this.pushSnapshot(`Rotate ${next}°`);
  }

  resetZoom() {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
  }

  // ---------------- Tool stack ----------------

  getFilter(tool: string): FilterInstance | undefined {
    return this.filters.find((f) => f.tool === tool);
  }

  /** Resolves where a tool should apply; object/background need a selected (or named) object. */
  private resolveTarget(
    target: ToolTarget,
    objectId?: string | null,
  ): { target: ToolTarget; objectId: string | null } | null {
    if (target === 'photo') return { target, objectId: null };
    const id = objectId ?? this.selectedObjectId ?? null;
    if (id && this.sceneObjects.some((o) => o.id === id)) return { target, objectId: id };
    return null;
  }

  /**
   * Adds or updates a tool with the given values (AI-chosen or defaults) and records history.
   * One instance per tool id keeps the stack readable for users and the AI.
   */
  applyTool(
    tool: string,
    values: Record<string, unknown> = {},
    target: ToolTarget = 'photo',
    label?: string,
    objectId?: string | null,
    snapshot = true,
  ) {
    const def = getFilterDef(tool);
    if (!def) return;
    const where = this.resolveTarget(target, objectId);
    if (!where) {
      this.showToast('Select the target again to apply this effect.', 'info');
      return;
    }
    const params = resolveParams(def, values);
    const existing = this.getFilter(tool);
    if (existing) {
      this.filters = this.filters.map((f) =>
        f.tool === tool ? { ...f, params, enabled: true, opacity: f.opacity || 100, ...where } : f,
      );
    } else {
      this.filters = [
        ...this.filters,
        { uid: `${tool}-${Date.now().toString(36)}`, tool, enabled: true, params, opacity: 100, ...where },
      ];
    }
    if (snapshot) this.pushSnapshot(label ?? def.name);
  }

  /** Live slider update (no history entry; call commitTool when the drag ends). */
  updateToolParams(tool: string, patch: Record<string, number | string>) {
    this.filterInteractionAt = performance.now();
    this.filters = this.filters.map((f) => (f.tool === tool ? { ...f, params: { ...f.params, ...patch } } : f));
  }

  updateTool(
    tool: string,
    patch: Partial<Pick<FilterInstance, 'enabled' | 'opacity' | 'target' | 'objectId' | 'place'>>,
    snapshotLabel?: string,
  ) {
    if ('opacity' in patch || 'place' in patch) this.filterInteractionAt = performance.now();
    this.filters = this.filters.map((f) => {
      if (f.tool !== tool) return f;
      const next = { ...f, ...patch };
      if (patch.target) {
        const where = this.resolveTarget(patch.target, patch.objectId ?? f.objectId);
        if (!where) return f;
        Object.assign(next, where);
      }
      return next;
    });
    if (snapshotLabel) this.pushSnapshot(snapshotLabel);
  }

  /**
   * Lens corrections: merges `patch` into the one lens instance (created first in the stack,
   * removed when everything is back to default). Pass `label` to record a history step.
   */
  setLens(patch: Record<string, number | string>, label?: string) {
    const def = getFilterDef('lensCorrection');
    if (!def) return;
    this.filterInteractionAt = label ? 0 : performance.now();
    const cur = this.getFilter('lensCorrection');
    const params = { ...(cur?.params ?? {}), ...patch } as Record<string, number | string>;
    const isDefault = def.params.every(
      (sp) => sp.key === 'focal' || params[sp.key] === undefined || params[sp.key] === sp.def,
    );
    if (isDefault) {
      if (cur) this.filters = this.filters.filter((f) => f.tool !== 'lensCorrection');
    } else if (cur) {
      this.filters = this.filters.map((f) => (f.tool === 'lensCorrection' ? { ...f, params, enabled: true } : f));
    } else {
      this.filters = [
        {
          uid: `lens-${Date.now().toString(36)}`,
          tool: 'lensCorrection',
          enabled: true,
          params,
          opacity: 100,
          target: 'photo',
          objectId: null,
        },
        ...this.filters,
      ];
    }
    if (label) this.pushSnapshot(label);
  }

  /** Lens corrections panel shows a straightening grid over the photo. */
  lensGrid = $state(false);

  /** Puts a .cube LUT on the photo (or removes it with null). One LUT at a time. */
  setLut(lutId: string | null, name = 'LUT') {
    if (!lutId) {
      if (this.getFilter('lut')) this.removeTool('lut');
      return;
    }
    const existing = this.getFilter('lut');
    if (existing) this.filters = this.filters.map((f) => (f.tool === 'lut' ? { ...f, lutId, enabled: true } : f));
    else
      this.filters = [
        ...this.filters,
        {
          uid: `lut-${Date.now().toString(36)}`,
          tool: 'lut',
          enabled: true,
          params: {},
          opacity: 100,
          target: 'photo',
          objectId: null,
          lutId,
        },
      ];
    this.pushSnapshot(`LUT · ${name}`);
  }

  commitTool(tool: string) {
    const def = getFilterDef(tool);
    this.filterInteractionAt = 0;
    this.pushSnapshot(def ? def.name : 'Tool');
  }

  removeTool(tool: string) {
    const def = getFilterDef(tool);
    this.filters = this.filters.filter((f) => f.tool !== tool);
    this.pushSnapshot(`Remove ${def?.name ?? tool}`);
  }

  /** The current edit state as a snapshot object (not added anywhere). */
  captureState(label: string): StudioSnapshot {
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label,
      adjustments: { ...this.adjustments },
      curves: cloneCurves(this.curves),
      hslMixer: cloneHslMixer(this.hslMixer),
      colorWheels: cloneColorWheels(this.colorWheels),
      portraitBokeh: { ...this.portraitBokeh },
      transform: { ...this.transform },
      typography: { ...this.typography },
      backdropId: this.backdropId,
      aiLayer: { ...this.aiLayer },
      layers: this.layers.map((l) => ({
        ...l,
        fill: l.fill ? { ...l.fill } : undefined,
        adjust: cloneAdjust($state.snapshot(l.adjust) as AdjustSpec | undefined),
        shape: l.shape ? cloneShape(l.shape) : undefined,
        style: cloneStyle(l.style),
        bounds: l.bounds ? { ...l.bounds } : undefined,
        transform: l.transform
          ? {
              ...l.transform,
              ...(l.transform.mesh ? { mesh: { n: l.transform.mesh.n, pts: [...l.transform.mesh.pts] } } : {}),
            }
          : undefined,
      })),
      inpaintRemoved: this.inpaintRemoved,
      sceneObjects: cloneSceneObjects(this.sceneObjects),
      filters: cloneFilters(this.filters),
      localAdjustments: cloneLocalAdjustments(this.localAdjustments),
      retouchSpots: cloneSpots(this.retouchSpots),
      textLayers: cloneTexts(this.textLayers),
      liquify: this.liquify,
      base: this.uploadedImageUrl
        ? { url: this.uploadedImageUrl, w: this.imageDimensions.width, h: this.imageDimensions.height }
        : undefined,
    };
  }

  /** Set by selection/masks.ts: brings adjustments in line with their masks. */
  syncMasks: (() => void) | null = null;

  pushSnapshot(label: string) {
    this.endHistoryPreview();
    this.syncMasks?.();
    const snap = this.captureState(label);
    const next = [...this.history.slice(0, this.activeHistoryIndex + 1), snap].slice(-HISTORY_LIMIT);
    this.history = next;
    this.activeHistoryIndex = next.length - 1;
    this.onSnapshot?.(label);
  }
  /** Set by actions/actions.svelte.ts: records history steps while an action is being recorded. */
  onSnapshot: ((label: string) => void) | null = null;

  restoreSnapshot(index: number) {
    this.historyRevision++;
    const snap = this.history[index];
    if (!snap) return;
    this.endHistoryPreview();
    this.applyState(snap);
    this.activeHistoryIndex = index;
  }

  /** Puts a snapshot's edits on the photo (no history bookkeeping). */
  applyState(snap: StudioSnapshot) {
    this.adjustments = { ...snap.adjustments };
    this.curves = cloneCurves(snap.curves);
    this.hslMixer = snap.hslMixer ? cloneHslMixer(snap.hslMixer) : defaultHslMixer();
    this.colorWheels = snap.colorWheels ? cloneColorWheels(snap.colorWheels) : defaultColorWheels();
    this.portraitBokeh = snap.portraitBokeh ? { ...snap.portraitBokeh } : defaultPortraitBokeh();
    this.transform = { ...snap.transform };
    this.typography = { ...snap.typography };
    this.backdropId = snap.backdropId;
    this.aiLayer = { ...snap.aiLayer };
    this.layers = snap.layers
      ? snap.layers.map((l) => ({
          ...l,
          fill: l.fill ? { ...l.fill } : undefined,
          adjust: cloneAdjust(l.adjust),
          shape: l.shape ? cloneShape(l.shape) : undefined,
          style: cloneStyle(l.style),
          bounds: l.bounds ? { ...l.bounds } : undefined,
          transform: l.transform
            ? {
                ...l.transform,
                ...(l.transform.mesh ? { mesh: { n: l.transform.mesh.n, pts: [...l.transform.mesh.pts] } } : {}),
              }
            : undefined,
        }))
      : [];
    if (!this.layers.some((l) => l.id === this.activeLayerId))
      this.activeLayerId = this.layers[this.layers.length - 1]?.id ?? null;
    this.selectedLayerIds = this.selectedLayerIds.filter((id) => this.layers.some((l) => l.id === id));
    this.inpaintRemoved = snap.inpaintRemoved;
    this.sceneObjects = cloneSceneObjects(snap.sceneObjects);
    this.filters = cloneFilters(snap.filters ?? []);
    this.localAdjustments = cloneLocalAdjustments(snap.localAdjustments);
    this.retouchSpots = cloneSpots(snap.retouchSpots);
    if (!this.retouchSpots.some((s) => s.id === this.activeRetouchId)) this.activeRetouchId = null;
    this.liquify = snap.liquify ?? null;
    if (
      snap.base?.url &&
      this.uploadedImageUrl &&
      snap.base.url !== '@source' &&
      snap.base.url !== this.uploadedImageUrl
    ) {
      // a different base photo (Canvas Size and friends): the canvas reloads it. The step's own masks,
      // put back above, were made on that photo.
      this.uploadedImageUrl = snap.base.url;
      this.imageDimensions = { width: snap.base.w, height: snap.base.h };
      this.maskVersion += 1;
      this.selectedObjectId = null;
    }
    this.textLayers = cloneTexts(snap.textLayers);
    this.migrateLegacyTitle();
    if (!this.textLayers.some((t) => t.id === this.activeTextId)) this.activeTextId = null;
    if (!this.textLayers.some((t) => t.id === this.editingTextId)) this.editingTextId = null;
  }

  get activeRetouch(): RetouchSpot | null {
    return this.retouchSpots.find((s) => s.id === this.activeRetouchId) ?? null;
  }

  addRetouchSpot(spot: RetouchSpot) {
    this.retouchSpots = [...this.retouchSpots, spot];
    this.activeRetouchId = spot.id;
    this.pushSnapshot(MODE_LABEL[spot.mode]);
  }

  updateRetouchSpot(id: string, patch: Partial<RetouchSpot>, label?: string) {
    this.retouchSpots = this.retouchSpots.map((s) => (s.id === id ? { ...s, ...patch } : s));
    if (label) this.pushSnapshot(label);
  }

  removeRetouchSpot(id: string) {
    const s = this.retouchSpots.find((x) => x.id === id);
    if (!s) return;
    this.retouchSpots = this.retouchSpots.filter((x) => x.id !== id);
    if (this.activeRetouchId === id) this.activeRetouchId = null;
    this.pushSnapshot(`Delete ${MODE_LABEL[s.mode].toLowerCase()}`);
  }

  /**
   * The old one-line title overlay is gone: a title that is switched on (older projects, presets,
   * history, copied settings) becomes ordinary text layers, so nothing is lost.
   * Returns true when something was converted.
   */
  migrateLegacyTitle(): boolean {
    if (!this.typography.enabled) return false;
    this.textLayers = [...this.textLayers, ...titleToTextLayers(this.typography)];
    this.typography = { ...this.typography, enabled: false };
    return true;
  }

  get activeText(): TextLayer | null {
    return this.textLayers.find((t) => t.id === this.activeTextId) ?? null;
  }

  /** New text layer centred at (x, y) on the photo (0..1); starts in typing mode. */
  addTextLayer(x = 0.5, y = 0.5, patch: Partial<TextLayer> = {}, edit = true): TextLayer {
    const t = newTextLayer(x, y, patch);
    this.textLayers = [...this.textLayers, t];
    this.activeTextId = t.id;
    this.editingTextId = edit ? t.id : null;
    this.pushSnapshot('Add text');
    return t;
  }

  /** Changes a text layer; pass a label to make it one undo step. */
  updateTextLayer(id: string, patch: Partial<TextLayer>, label?: string) {
    this.textLayers = this.textLayers.map((t) => (t.id === id ? { ...t, ...patch } : t));
    if (label) this.pushSnapshot(label);
  }

  removeTextLayer(id: string) {
    const t = this.textLayers.find((x) => x.id === id);
    if (!t) return;
    this.textLayers = this.textLayers.filter((x) => x.id !== id);
    if (this.activeTextId === id) this.activeTextId = null;
    if (this.editingTextId === id) this.editingTextId = null;
    this.pushSnapshot(`Delete text “${textLabel(t)}”`);
  }

  duplicateTextLayer(id: string) {
    const t = this.textLayers.find((x) => x.id === id);
    if (!t) return;
    const copy = newTextLayer(Math.min(0.95, t.x + 0.03), Math.min(0.95, t.y + 0.04), { ...cloneText(t) });
    this.textLayers = [...this.textLayers, copy];
    this.activeTextId = copy.id;
    this.pushSnapshot('Duplicate text');
  }

  /** Moves a text layer up (+1) or down (−1) in the stack. */
  reorderTextLayer(id: string, dir: 1 | -1) {
    const i = this.textLayers.findIndex((x) => x.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= this.textLayers.length) return;
    const next = [...this.textLayers];
    [next[i], next[j]] = [next[j], next[i]];
    this.textLayers = next;
    this.pushSnapshot(dir > 0 ? 'Bring text forward' : 'Send text backward');
  }

  /** Live change (no history entry unless a label is given; sliders commit on release). */
  updateLocalAdjustment(id: string, patch: Partial<LocalAdjustment>, label?: string) {
    this.localAdjustments = this.localAdjustments.map((m) => (m.id === id ? { ...m, ...patch } : m));
    if (label) this.pushSnapshot(label);
  }

  /** Shows a history step or snapshot temporarily (hover); null puts the real state back. */
  previewHistoryState(snap: StudioSnapshot | null) {
    if (!snap) return this.endHistoryPreview();
    if (!this.#previewStash) this.#previewStash = this.captureState('preview');
    this.historyPreviewing = true;
    this.applyState(snap);
  }

  endHistoryPreview() {
    if (!this.#previewStash) return;
    const stash = this.#previewStash;
    this.#previewStash = null;
    this.applyState(stash);
    this.historyPreviewing = false;
  }

  /** Saves the current edits as a named snapshot. */
  saveNamedSnapshot(name?: string): StudioSnapshot {
    this.endHistoryPreview();
    const label = name?.trim() || `Snapshot ${this.snapshots.length + 1}`;
    const snap = this.captureState(label);
    this.snapshots = [...this.snapshots, snap];
    this.showToast(`Saved snapshot “${label}”`, 'success', 1400);
    return snap;
  }

  /** Puts a saved snapshot back on the photo, as a new (undoable) history step. */
  applyNamedSnapshot(id: string) {
    const snap = this.snapshots.find((x) => x.id === id);
    if (!snap) return;
    this.endHistoryPreview();
    this.applyState(snap);
    this.pushSnapshot(`Snapshot: ${snap.label}`);
  }

  renameNamedSnapshot(id: string, name: string) {
    const clean = name.trim();
    if (!clean) return;
    this.snapshots = this.snapshots.map((x) => (x.id === id ? { ...x, label: clean } : x));
  }

  deleteNamedSnapshot(id: string) {
    this.snapshots = this.snapshots.filter((x) => x.id !== id);
  }

  get canUndo(): boolean {
    return this.activeHistoryIndex > 0;
  }

  get canRedo(): boolean {
    return this.activeHistoryIndex < this.history.length - 1;
  }

  undo() {
    if (!this.canUndo) return;
    this.restoreSnapshot(this.activeHistoryIndex - 1);
    this.showToast(`Undo → ${this.history[this.activeHistoryIndex]?.label}`, 'info', 1200);
  }

  redo() {
    if (!this.canRedo) return;
    this.restoreSnapshot(this.activeHistoryIndex + 1);
    this.showToast(`Redo → ${this.history[this.activeHistoryIndex]?.label}`, 'info', 1200);
  }

  resetAll() {
    this.adjustments = defaultAdjustments();
    this.curves = defaultCurves();
    this.hslMixer = defaultHslMixer();
    this.colorWheels = defaultColorWheels();
    this.portraitBokeh = defaultPortraitBokeh();
    this.transform = defaultTransform();
    this.typography = defaultTypography();
    this.aiLayer = defaultAiLayer();
    this.layers = [];
    this.selectedLayerIds = [];
    this.activeLayerId = null;
    this.filters = [];
    this.localAdjustments = [];
    this.retouchSpots = [];
    this.activeRetouchId = null;
    this.liquify = null;
    this.guides = [];
    this.snapLines = [];
    this.textLayers = [];
    this.activeTextId = null;
    this.editingTextId = null;
    this.backdropId = 'original';
    this.inpaintRemoved = false;
    this.resetSceneObjectEdits();
    this.selectedObjectId = null;
    this.activeTool = 'select';
    this.resetZoom();
    this.history = [];
    if (this.hasImage) {
      this.pushSnapshot('Original');
      this.showToast('Reset photo to original', 'info', 1400);
    }
  }
}

export function cloneFilters(list: FilterInstance[]): FilterInstance[] {
  return list.map((f) => ({ ...f, params: { ...f.params }, ...(f.place ? { place: { ...f.place } } : {}) }));
}

export const studio = new StudioStore();
