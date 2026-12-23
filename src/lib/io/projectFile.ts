import { projectBlob, readProject } from './projectPack';
import { saveFile } from './saveFile';
import { filmstrip, item, docSig } from '../batch/filmstrip.svelte';
import { readPhotoMeta, rememberPhotoMeta } from '../lens/exif';
import { isPsdFile, readPsdFile, type PsdImport } from './psd';
import { encodeField, decodeField, type SavedField, type LiquifyField } from '../retouch/liquify';
import { cloneSpots, type RetouchSpot } from '../retouch/retouch';
import { cloneTexts, type TextLayer } from '../text/textLayers';
import { cloneLocalAdjustments, type LocalAdjustment } from '../local/localAdjustments';
import { clearHiBitSource, setHiBitSource, type HiBitImage } from '../render/hiBitSource';
import { LUT_TOOL_ID, type FilterInstance } from '../effects/filters';
import { getLut, registerStoredLuts, serializeLut, type StoredLut } from '../color/lut';
import {
  patternIdsOf,
  registerStoredPatterns,
  serializePattern,
  type StoredPattern,
} from '../layers/patternLibrary.svelte';
import { streamProgram } from '../ai';
import { computeFittedRect } from '../render/canvasEngine';
import { decodeSegmentationMask } from '../selection/maskOverlay';
import { buildWholeSceneConsole } from '../openui/objectConsoles';
import { cloneSceneObjects, type SceneObject } from '../selection/sceneObjects';
import {
  cloneFilters,
  cloneColorWheels,
  cloneCurves,
  cloneHslMixer,
  defaultAdjustments,
  defaultAiLayer,
  defaultColorWheels,
  defaultCurves,
  defaultHslMixer,
  defaultPortraitBokeh,
  defaultTransform,
  defaultTypography,
  studio,
  type Adjustments,
  type AiLayerState,
  type ColorWheelsState,
  type CropTransformState,
  type CurvesState,
  type HslMixerState,
  type PortraitBokehState,
  type StudioLayer,
  type StudioSnapshot,
  type TypographyState,
} from '../studio.svelte';

export interface VibegraphProjectFile {
  app: 'vibegraph';
  /** 2: pictures are stored once (projectPack.ts). */
  version: 2;
  savedAt: string;
  documentName: string;
  sourceImageDataUrl: string;
  imageDimensions: { width: number; height: number };
  contentRect: { x: number; y: number; w: number; h: number };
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
  history: StudioSnapshot[];
  activeHistoryIndex: number;
  /** Named snapshots (optional: older files have none). */
  snapshots?: StudioSnapshot[];
  /** Masks with their own sliders (optional: older files have none). */
  localAdjustments?: LocalAdjustment[];
  /** Heal / clone spots (optional: older files have none). */
  retouchSpots?: RetouchSpot[];
  liquify?: SavedField | null;
  guides?: import('../canvas/snapping').Guide[];
  /** Type layers (optional: older files have none). */
  textLayers?: TextLayer[];
  /** .cube LUTs the edits use, so the project opens with its looks on another PC. */
  luts?: StoredLut[];
  /** Picture tiles the pattern overlays use. */
  patterns?: StoredPattern[];
}

/** Pattern tiles used by any layer style now or in history / snapshots. */
function usedPatterns(): StoredPattern[] | undefined {
  const styles = [
    studio.layers,
    ...studio.history.map((h) => h.layers),
    ...studio.snapshots.map((h) => h.layers),
  ].flatMap((list) => (list ?? []).map((l) => l.style));
  const out = [...patternIdsOf(styles)].map(serializePattern).filter((p) => !!p) as StoredPattern[];
  return out.length ? out : undefined;
}

/** LUTs used by the current edits or any history / snapshot step. */
function usedLuts(): StoredLut[] | undefined {
  const ids = new Set<string>();
  const scan = (list: FilterInstance[] | undefined) =>
    list?.forEach((f) => f.tool === LUT_TOOL_ID && f.lutId && !f.lutId.startsWith('builtin-') && ids.add(f.lutId));
  // Color Lookup adjustment layers
  const scanLayers = (list: StudioLayer[] | undefined) =>
    list?.forEach(
      (l) =>
        l.adjust?.kind === 'lookup' &&
        l.adjust.lutId &&
        !l.adjust.lutId.startsWith('builtin-') &&
        ids.add(l.adjust.lutId),
    );
  scan(studio.filters);
  scanLayers(studio.layers);
  studio.history.forEach((h) => (scan(h.filters), scanLayers(h.layers)));
  studio.snapshots.forEach((h) => (scan(h.filters), scanLayers(h.layers)));
  const out = [...ids]
    .map((id) => getLut(id))
    .filter((l) => !!l)
    .map((l) => serializeLut(l!));
  return out.length ? out : undefined;
}

/** A Photoshop file: its bottom layer (or a see-through canvas) as the photo, the rest as layers. */
async function openPsd(file: File, opts: { quiet?: boolean; silent?: boolean }): Promise<void> {
  const imp: PsdImport = readPsdFile(await file.arrayBuffer());
  const blob = await new Promise<Blob | null>((r) => imp.base.toBlob(r, 'image/png'));
  if (!blob) throw new Error('Could not decode PSD base');
  await openImageFile(
    new File([blob], file.name.replace(/\.ps[db]$/i, '.png'), { type: 'image/png' }),
    undefined,
    opts,
  );
  studio.documentName = file.name;
  studio.layers = imp.layers;
  studio.textLayers = imp.texts;
  const topLayer = [...imp.layers].reverse().find((l) => l.kind !== 'group');
  studio.activeLayerId = topLayer?.id ?? null;
  studio.selectedLayerIds = topLayer ? [topLayer.id] : [];
  studio.history = [];
  studio.activeHistoryIndex = -1;
  studio.pushSnapshot('Open PSD');
  const n = imp.layers.filter((l) => l.kind !== 'group').length;
  const g = imp.layers.length - n;
  if (!opts.silent)
    studio.showToast(
      `Opened ${file.name}: ${n} layer${n === 1 ? '' : 's'}${g ? `, ${g} group${g === 1 ? '' : 's'}` : ''}${imp.notes.length ? ` · ${imp.notes.join(' · ')}` : ''}`,
      imp.notes.length ? 'info' : 'success',
      imp.notes.length ? 6000 : 3000,
    );
}

export function isVibegraphProjectFile(file: File): boolean {
  return file.name.toLowerCase().endsWith('.vibegraph') || file.name.toLowerCase().endsWith('.vibergraph');
}

export function isSupportedImageFile(file: File): boolean {
  if (file.type && file.type.startsWith('image/')) return true;
  return /\.(png|jpe?g|jfif|webp|gif|bmp|avif|psd|psb)$/i.test(file.name);
}

function decodeImageDataUrl(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () =>
      resolve({
        width: Math.max(1, img.naturalWidth || img.width),
        height: Math.max(1, img.naturalHeight || img.height),
      });
    img.onerror = () => reject(new Error('Could not decode image file'));
    img.src = dataUrl;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed reading file'));
    reader.readAsDataURL(file);
  });
}

/** Opens a photo. `hiBit`: the same photo's 16-bit pixels (developed RAW), for full-precision grading. */
export async function openImageFile(
  file: File,
  hiBit?: HiBitImage,
  opts: { quiet?: boolean; silent?: boolean } = {},
): Promise<void> {
  if (isPsdFile(file)) return openPsd(file, opts);
  setHiBitSource(hiBit ?? null); // never inherit the previous photo's 16-bit pixels
  const dataUrl = await readFileAsDataUrl(file);
  if (!dataUrl) throw new Error('Empty image file');
  // Camera / lens / focal length for Lens Corrections
  try {
    rememberPhotoMeta(dataUrl, readPhotoMeta(await file.slice(0, 512 * 1024).arrayBuffer()));
  } catch {
    /* no EXIF */
  }
  const dims = await decodeImageDataUrl(dataUrl);
  const fitted = computeFittedRect(dims.width, dims.height);

  studio.adjustments = defaultAdjustments();
  studio.curves = defaultCurves();
  studio.hslMixer = defaultHslMixer();
  studio.colorWheels = defaultColorWheels();
  studio.portraitBokeh = defaultPortraitBokeh();
  studio.transform = defaultTransform();
  studio.typography = defaultTypography();
  studio.aiLayer = defaultAiLayer();
  studio.filters = [];
  studio.layers = [];
  studio.selectedLayerIds = [];
  studio.activeLayerId = null;
  studio.textLayers = [];
  studio.activeTextId = null;
  studio.editingTextId = null;
  studio.localAdjustments = [];
  studio.retouchSpots = [];
  studio.activeRetouchId = null;
  studio.liquify = null;
  studio.guides = [];
  studio.snapLines = [];
  studio.backdropId = 'original';
  studio.inpaintRemoved = false;
  studio.selectedObjectId = null;
  studio.hoveredObjectId = null;
  studio.activeTool = 'select';
  studio.resetZoom();

  studio.imageDimensions = dims;
  studio.contentRect = fitted.norm;
  studio.histogram = null; // of the photo before
  studio.documentName = file.name;
  studio.uploadedImageUrl = dataUrl;
  studio.sceneObjects = [];
  studio.history = [];
  studio.snapshots = [];
  studio.pushSnapshot('Open Photo');

  if (!opts.silent) {
    if (opts.quiet) await showDocumentPanel(true);
    else void showDocumentPanel().catch(() => studio.showToast('Could not load suggestions', 'info', 2000));
  }
  if (!opts.quiet) studio.showToast(`Opened ${file.name} — click any part to mask it`, 'success', 2600);
}

export function closeActiveDocument(): void {
  clearHiBitSource(); // a new document never inherits the previous photo's 16-bit pixels
  studio.uploadedImageUrl = null;
  studio.documentName = null;
  studio.imageDimensions = { width: 960, height: 640 };
  studio.contentRect = { x: 0, y: 0, w: 1, h: 1 };
  studio.sceneObjects = [];
  studio.selectedObjectId = null;
  studio.hoveredObjectId = null;
  studio.histogram = null;
  studio.splitEnabled = false;
  studio.snapshots = [];
  studio.resetAll();
  studio.aiTurns = [];
  studio.aiTurnId = null;
  void streamProgram(buildWholeSceneConsole(false, studio.hasLlmConfigured), 8);
}

/**
 * Sidebar panel for a freshly opened document. Quiet (filmstrip switching): the built-in panel
 * only, so stepping through hundreds of photos never calls the AI.
 */
async function showDocumentPanel(quiet = false) {
  const source = studio.uploadedImageUrl;
  const run = studio.openuiRunId;
  await new Promise((r) => setTimeout(r, quiet ? 0 : 350));
  // Without the AI, the ideas come from the photo's histogram
  for (let i = 0; i < 20 && !studio.histogram; i++) await new Promise((r) => setTimeout(r, 50));
  if (source !== studio.uploadedImageUrl || run !== studio.openuiRunId) return;
  if (!quiet && studio.selectObjectAndStreamUI) await studio.selectObjectAndStreamUI(null);
  else await streamProgram(buildWholeSceneConsole(true, studio.hasGeminiConfigured), quiet ? 0 : 10);
}

/** The open document's full state. Without the source image when `includeSource` is false. */
export function snapshotProject(includeSource = true): VibegraphProjectFile {
  const project: VibegraphProjectFile = {
    app: 'vibegraph',
    version: 2,
    savedAt: new Date().toISOString(),
    documentName: studio.documentName ?? 'Untitled.png',
    sourceImageDataUrl: includeSource ? (studio.uploadedImageUrl ?? '') : '',
    imageDimensions: { ...studio.imageDimensions },
    contentRect: { ...studio.contentRect },
    adjustments: { ...studio.adjustments },
    curves: cloneCurves(studio.curves),
    hslMixer: cloneHslMixer(studio.hslMixer),
    colorWheels: cloneColorWheels(studio.colorWheels),
    portraitBokeh: { ...studio.portraitBokeh },
    transform: { ...studio.transform },
    typography: { ...studio.typography },
    backdropId: studio.backdropId,
    aiLayer: { ...studio.aiLayer },
    layers: studio.layers.map((l) => ({
      ...l,
      bounds: l.bounds ? { ...l.bounds } : undefined,
      transform: l.transform ? { ...l.transform } : undefined,
    })),
    inpaintRemoved: studio.inpaintRemoved,
    sceneObjects: cloneSceneObjects(studio.sceneObjects),
    filters: cloneFilters(studio.filters),
    history: studio.history.map((s) => ({
      ...s,
      // the base photo is usually the saved source: don't store it again
      base: s.base ? { ...s.base, url: s.base.url === studio.uploadedImageUrl ? '@source' : s.base.url } : undefined,
      adjustments: { ...s.adjustments },
      curves: cloneCurves(s.curves),
      transform: { ...s.transform },
      typography: { ...s.typography },
      aiLayer: { ...s.aiLayer },
      sceneObjects: cloneSceneObjects(s.sceneObjects),
      filters: cloneFilters(s.filters ?? []),
      liquify: encodeField(s.liquify) as unknown as LiquifyField | null,
    })),
    activeHistoryIndex: studio.activeHistoryIndex,
    localAdjustments: cloneLocalAdjustments(studio.localAdjustments),
    retouchSpots: cloneSpots(studio.retouchSpots),
    liquify: encodeField(studio.liquify),
    guides: studio.guides.map((g) => ({ ...g })),
    textLayers: cloneTexts(studio.textLayers),
    luts: usedLuts(),
    patterns: usedPatterns(),
    snapshots: studio.snapshots.map((s) => ({
      ...s,
      base: s.base ? { ...s.base, url: s.base.url === studio.uploadedImageUrl ? '@source' : s.base.url } : undefined,
      adjustments: { ...s.adjustments },
      curves: cloneCurves(s.curves),
      transform: { ...s.transform },
      typography: { ...s.typography },
      aiLayer: { ...s.aiLayer },
      sceneObjects: cloneSceneObjects(s.sceneObjects),
      filters: cloneFilters(s.filters ?? []),
      localAdjustments: cloneLocalAdjustments(s.localAdjustments),
      retouchSpots: cloneSpots(s.retouchSpots),
      liquify: encodeField(s.liquify) as unknown as LiquifyField | null,
      textLayers: cloneTexts(s.textLayers),
    })),
  };
  return project;
}

let savingProject = false;

export async function saveProjectToDisk(saveAs = false): Promise<boolean> {
  if (studio.grabJob) {
    studio.showToast('Finish or cancel Magic Grab before saving.', 'info');
    return false;
  }
  if (!studio.uploadedImageUrl || savingProject || filmstrip.switching) return false;
  studio.endHistoryPreview(); // save the photo as it is, not the old step on show
  const tab = item(filmstrip.activeId);
  const signature = docSig();
  const pasted = tab?.pasted;
  savingProject = true;
  try {
    const base = (studio.documentName ?? '').replace(/\.[a-z0-9]+$/i, '').trim() || 'Untitled';
    const saved = await saveFile(base + '.vibegraph', projectBlob(snapshotProject()), tab, saveAs);
    if (!saved) return false;
    if (tab) {
      tab.savedSig = signature;
      if (tab.pasted === pasted) tab.pasted = 0;
      tab.name = saved;
      if (filmstrip.activeId === tab.id) studio.documentName = saved;
    }
    studio.showToast('Saved ' + saved, 'success', 1800);
    return true;
  } catch (err) {
    studio.showToast('Save failed: ' + (err instanceof Error ? err.message : String(err)), 'error', 3000);
    return false;
  } finally {
    savingProject = false;
  }
}

export type OpenedProject = Partial<VibegraphProjectFile> & { sourceImageDataUrl: string };

export async function readProjectFile(file: File): Promise<OpenedProject> {
  const parsed = await readProject<OpenedProject>(file);
  if (
    ((parsed?.app as string) !== 'vibegraph' && (parsed?.app as string) !== 'vibergraph') ||
    typeof parsed.sourceImageDataUrl !== 'string'
  )
    throw new Error('Invalid .vibegraph project file');
  return parsed;
}

export async function loadProjectFromFile(file: File): Promise<void> {
  clearHiBitSource(); // a new document never inherits the previous photo's 16-bit pixels
  try {
    await restoreProject(await readProjectFile(file), { fallbackName: file.name });
    studio.showToast(`Opened project ${studio.documentName}`, 'success', 2200);
  } catch (err) {
    studio.showToast(`Failed opening project: ${err instanceof Error ? err.message : String(err)}`, 'error', 3200);
  }
}

/**
 * Loads a saved document state into the editor. `parsed.sourceImageDataUrl` must be set
 * (the filmstrip fills it in from the photo file it re-opened).
 */
export async function restoreProject(
  parsed: OpenedProject,
  opts: { fallbackName?: string; quiet?: boolean; silent?: boolean } = {},
): Promise<void> {
  {
    const file = { name: opts.fallbackName ?? 'Untitled.png' };
    const dims = parsed.imageDimensions ?? (await decodeImageDataUrl(parsed.sourceImageDataUrl));
    const fitted = parsed.contentRect ?? computeFittedRect(dims.width, dims.height).norm;

    studio.imageDimensions = { ...dims };
    studio.contentRect = { ...fitted };
    studio.documentName = parsed.documentName || file.name;
    studio.uploadedImageUrl = parsed.sourceImageDataUrl;
    studio.adjustments = { ...defaultAdjustments(), ...(parsed.adjustments ?? {}) };
    studio.curves = parsed.curves ? cloneCurves(parsed.curves) : defaultCurves();
    studio.hslMixer = parsed.hslMixer ? cloneHslMixer(parsed.hslMixer) : defaultHslMixer();
    studio.colorWheels = parsed.colorWheels ? cloneColorWheels(parsed.colorWheels) : defaultColorWheels();
    studio.portraitBokeh = parsed.portraitBokeh
      ? { ...defaultPortraitBokeh(), ...parsed.portraitBokeh }
      : defaultPortraitBokeh();
    studio.transform = { ...defaultTransform(), ...(parsed.transform ?? {}) };
    studio.typography = { ...defaultTypography(), ...(parsed.typography ?? {}) };
    studio.backdropId = parsed.backdropId ?? 'original';
    studio.aiLayer = parsed.aiLayer ? { ...defaultAiLayer(), ...parsed.aiLayer } : defaultAiLayer();
    registerStoredLuts(Array.isArray(parsed.luts) ? parsed.luts : undefined);
    registerStoredPatterns(Array.isArray(parsed.patterns) ? parsed.patterns : undefined);
    studio.filters = Array.isArray(parsed.filters) ? cloneFilters(parsed.filters) : [];
    studio.layers = Array.isArray(parsed.layers)
      ? parsed.layers.map((l) => ({
          ...l,
          bounds: l.bounds ? { ...l.bounds } : undefined,
          transform: l.transform ? { ...l.transform } : undefined,
        }))
      : studio.aiLayer.imageUrl
        ? [
            {
              id: 'layer-legacy-ai',
              name: studio.aiLayer.label || 'AI Pass',
              kind: 'ai-edit',
              imageUrl: studio.aiLayer.imageUrl,
              maskDataUrl: null,
              maskEnabled: false,
              visible: studio.aiLayer.visible,
              opacity: studio.aiLayer.opacity,
              blendMode: studio.aiLayer.blendMode,
            },
          ]
        : [];
    studio.activeLayerId = studio.layers[studio.layers.length - 1]?.id ?? null;
    studio.inpaintRemoved = Boolean(parsed.inpaintRemoved);

    const restoredObjects = Array.isArray(parsed.sceneObjects) ? cloneSceneObjects(parsed.sceneObjects) : [];

    await Promise.all(
      restoredObjects.map((obj) => (obj.maskDataUrl ? decodeSegmentationMask(obj.maskDataUrl) : Promise.resolve(null))),
    );

    studio.sceneObjects = restoredObjects;
    studio.maskVersion += 1;
    // Steps with the same liquify share one field, as they did before saving
    const fields = new Map<unknown, LiquifyField | null>();
    const fieldOf = (saved: unknown) => {
      const key = (saved as SavedField | null)?.dx;
      if (!fields.has(key)) fields.set(key, decodeField(saved));
      return fields.get(key)!;
    };
    studio.history = (Array.isArray(parsed.history) ? parsed.history : []).map((h) => ({
      ...h,
      liquify: fieldOf(h.liquify),
      base: h.base?.url === '@source' ? { ...h.base, url: parsed.sourceImageDataUrl } : h.base,
    }));
    studio.snapshots = (Array.isArray(parsed.snapshots) ? parsed.snapshots : []).map((sn) => ({
      ...sn,
      liquify: fieldOf(sn.liquify),
      base: sn.base?.url === '@source' ? { ...sn.base, url: parsed.sourceImageDataUrl } : sn.base,
    }));
    studio.liquify = decodeField(parsed.liquify);
    studio.guides = Array.isArray(parsed.guides)
      ? parsed.guides
          .filter((g) => g && (g.axis === 'x' || g.axis === 'y') && typeof g.pos === 'number')
          .map((g) => ({ id: String(g.id), axis: g.axis, pos: g.pos }))
      : [];
    studio.localAdjustments = cloneLocalAdjustments(
      Array.isArray(parsed.localAdjustments) ? parsed.localAdjustments : [],
    );
    studio.retouchSpots = cloneSpots(Array.isArray(parsed.retouchSpots) ? parsed.retouchSpots : []);
    studio.activeRetouchId = null;
    studio.textLayers = cloneTexts(Array.isArray(parsed.textLayers) ? parsed.textLayers : []);
    studio.migrateLegacyTitle();
    studio.activeTextId = null;
    studio.editingTextId = null;
    studio.activeHistoryIndex =
      typeof parsed.activeHistoryIndex === 'number'
        ? Math.max(0, Math.min(Math.max(0, studio.history.length - 1), parsed.activeHistoryIndex))
        : Math.max(0, studio.history.length - 1);

    studio.selectedObjectId = null;
    studio.hoveredObjectId = null;
    studio.activeTool = 'select';
    studio.resetZoom();

    studio.selectedLayerIds = [];
    studio.snapLines = [];
    if (!opts.silent) await showDocumentPanel(opts.quiet);
  }
}
