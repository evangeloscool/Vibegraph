<script lang="ts">
  import { makeCanvas, loadImage } from '../../util/canvas';
  import { MB, PictureCache, pictureBytes } from '../../util/pictureCache';
  import { saveFile } from '../../io/saveFile';

  import { validSurface } from '../../util/geometry';
  import { patternLib } from '../../layers/patternLibrary.svelte';
  import { canvasBlend } from '../../layers/customBlend';
  import { encodeWithProfile } from '../../color/iccProfiles';
  import { applyRetouch, applyRetouchCached } from '../../retouch/retouch';
  import { applyLiquify } from '../../retouch/liquify';
  import RetouchOverlay from './RetouchOverlay.svelte';
  import AiScanOverlay from '../ai/AiScanOverlay.svelte';
  import { aiCursor } from '../../ai/aiCursor.svelte';
  import { applyLocalAdjustments } from '../../local/localAdjustments';
  import GradientMaskOverlay from './GradientMaskOverlay.svelte';
  import MaskBrushOverlay from './MaskBrushOverlay.svelte';
  import { maskStageCanvas, releaseMask, syncMasks } from '../../selection/masks';
  import EffectHandles from './EffectHandles.svelte';
  import EdgeRefineOverlay from './EdgeRefineOverlay.svelte';
  import { applyProof, gamutShare, getProofLut, peekProofLut } from '../../color/softProof';
  import { onMount, untrack } from 'svelte';
  import {
    defaultLayerTransform,
    studio,
    type ExportedImage,
    type ExportOptions,
    type LayerTransform,
    type StudioLayer,
  } from '../../studio.svelte';
  import { movedOffset } from '../../text/surfaceMotion';
  import { prepareProjection, reapplySurfaceTextLayer, type SurfaceQuad } from '../../text/surfaceText';
  import { autoLabelClickedObject } from '../../ai';
  import {
    defaultObjectEdit,
    type ObjectLocalEdit,
    type EdgeTamMaskOption,
    type SceneObject,
  } from '../../selection/sceneObjects';
  import {
    decodeSegmentationMask,
    drawObjectMaskOverlay,
    getDecodedMaskForObject,
    registerAlphaMask,
    releaseMasks,
  } from '../../selection/maskOverlay';
  import {
    buildNativeCutoutPng,
    buildRefinedObjectMask,
    contentAwareFill,
    refineAlphaBuffer,
    runContentAwareRemove,
  } from '../../selection/maskOps';
  import { snapHome } from '../../grab/magicGrab';
  import { hasHiBitSource, hiBitInput } from '../../render/hiBitSource';
  import { createGrabDrawing } from '../../grab/grabDrawing';
  import { installGrabActions } from '../../grab/grabActions';
  import { aiCompleteSelection as runAiSelection } from '../../selection/aiSelection';
  import { movableLayer } from '../../grab/grabTool';
  import { activeRelief } from '../../object3d/solidLayer';
  import {
    edgeTam,
    type EdgeTamPoint,
    type EdgeTamBaseMask,
    type EdgeTamBox,
    type EdgeTamMaskCandidate,
  } from '../../selection/edgeTam';
  import {
    STAGE_W,
    STAGE_H,
    applyObjectLocalEdits,
    applyPixelAdjustments,
    hasActiveObjectEdits,
    applyPortraitBokeh,
    compositeStudioLayer,
    computeFittedRect,
    computeHistogram,
    drawBackdropLayer,
    autoToneAdjustments,
    drawPostEffects,
    drawTransformedSource,
    rgbToHsl,
  } from '../../render/canvasEngine';
  import {
    applyFilterStack,
    stackKey,
    stackSignature,
    pixelHash,
    activeFilters,
    LENS_TOOL_ID,
    type FilterCache,
    type FilterInstance,
  } from '../../effects/filters';
  import { isGeometric } from '../../lens/lensCorrection';
  import { drawTextLayers } from '../../text/textLayers';
  import TextOverlay from './TextOverlay.svelte';
  import GrabPreview from './GrabPreview.svelte';
  import SelectShapeOverlay from './SelectShapeOverlay.svelte';
  import MaskPointsOverlay from './MaskPointsOverlay.svelte';
  import { maskPoints } from '../../selection/maskPoints';
  import FillToolOverlay from './FillToolOverlay.svelte';
  import FreeTransformOverlay from './FreeTransformOverlay.svelte';
  import LiquifyOverlay from './LiquifyOverlay.svelte';
  import GuidesOverlay from './GuidesOverlay.svelte';
  import { snapBox, clearSnapLines } from '../../canvas/snapping';
  import Rulers from './Rulers.svelte';
  import { drawLayerStack, layerBox, renderFill } from '../../layers/layerStack';
  import { renderShape, shapeKey } from '../../layers/shapes';
  import ShapeOverlay from './ShapeOverlay.svelte';
  import ColorRangeOverlay from './ColorRangeOverlay.svelte';
  import PerspectiveCropOverlay from './PerspectiveCropOverlay.svelte';
  import { perspectiveCrop } from '../../canvas/perspectiveCrop.svelte';
  import { addSampler } from '../../canvas/samplers.svelte';
  import { displayToContent, commitSelection, isDisposable, objectMask, maskDims } from '../../selection/classicSelect';
  import SamplersOverlay from './SamplersOverlay.svelte';
  import HistoryBrushOverlay from './HistoryBrushOverlay.svelte';
  import PaintOverlay from './PaintOverlay.svelte';
  import PuppetWarpOverlay from './PuppetWarpOverlay.svelte';
  import { puppet } from '../../layers/puppet.svelte';
  import { applySmartFilters, filtersKey, layerEffectsDone, smartFiltersForScreen } from '../../layers/smartObjects';
  import { runStackInWorker } from '../../effects/stackWorker';
  import { applyAdjustLayer } from '../../layers/adjustLayers';
  import { colorRange } from '../../selection/colorRange.svelte';
  import { currentViewGeometry, activeLens, lensWarpMask } from '../../canvas/viewGeometry';
  import { devicePixelRatio } from 'svelte/reactivity/window';
  import { sharpPicture } from '../../render/sharpPicture.svelte';
  import { MAX_ZOOM, fitWidth, visiblePart } from '../../render/sharpSize';

  let mainCanvas = $state<HTMLCanvasElement | null>(null);
  let overlayCanvas = $state<HTMLCanvasElement | null>(null);

  let rawCanvas: HTMLCanvasElement | null = null;
  let baseCanvas: HTMLCanvasElement | null = null;
  let editedCanvas: HTMLCanvasElement | null = null;

  let uploadedImgEl = $state<HTMLImageElement | null>(null);
  let aiImgEl = $state<HTMLImageElement | null>(null);
  const layerImgCache = new PictureCache<HTMLImageElement>(256 * MB, pictureBytes);
  let layerImgVersion = $state<number>(0);
  let isRunningInpaint = $state<boolean>(false);
  let activeImageId: string | null = null;
  let objectCounter = 1;

  let hoverPreview = $state<{
    canvas: HTMLCanvasElement;
    box: { x: number; y: number; w: number; h: number };
  } | null>(null);
  let hoverDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let hoverSeq = 0;
  let hoverInFlight = false;
  let samClickSeq = 0;

  let isDraggingSplit = false;
  let isPanning = $state(false);
  /** Painting and gradients keep the photo clear; a shape layer has points of its own. */
  const showMaskPoints = $derived(
    !studio.grabJob &&
      studio.hasImage &&
      !studio.peekOriginal &&
      !studio.edgeRefineOpen &&
      !studio.drawingOutline &&
      !colorRange.open &&
      ((studio.activeTool === 'select' &&
        studio.showObjectOverlay &&
        !['brush', 'linear', 'radial'].includes(studio.selectShape)) ||
        (studio.activeTool === 'pen' &&
          studio.shapeTool.penMode === 'selection' &&
          studio.activeLayer?.kind !== 'shape')) &&
      !!maskPoints(studio.selectedObject),
  );
  let pasteboardEl = $state<HTMLDivElement | null>(null);
  let pasteboardW = $state(0);
  let pasteboardH = $state(0);
  /** The stage at zoom 1. Largest that fits inside the pasteboard padding (p-6 pt-12 pb-22) without changing shape: every overlay and pointer position assumes it is exactly STAGE_W:STAGE_H. */
  const dpr = $derived(devicePixelRatio.current ?? 1);
  const stageCssWidth = $derived(
    fitWidth(pasteboardW - 48, pasteboardH - 136, studio.imageDimensions.width, studio.contentRect.w, dpr),
  );
  /** Where the zoomed and moved stage starts in the pasteboard. The padding is 24 px at the sides, 48 above, 88 below. */
  const stageAt = $derived.by(() => {
    const w = stageCssWidth * studio.zoom,
      h = (w * STAGE_H) / STAGE_W;
    const left = (pasteboardW - w) / 2 + studio.panX,
      top = 48 + (pasteboardH - 136 - h) / 2 + studio.panY;
    // On whole screen pixels, or the screen blurs what was drawn sharp
    const whole = (v: number) => Math.round(v * dpr) / dpr;
    return { left: whole(left), top: whole(top), w, h, dx: whole(left) - left, dy: whole(top) - top };
  });
  const seen = $derived(visiblePart(stageAt.left, stageAt.top, stageAt.w, stageAt.h, pasteboardW, pasteboardH));
  // Click markers are only drawn while Shift/Alt is held, i.e. while refining a selection
  let showClickPins = $state(false);
  // Click Select: a press that moves a few px becomes a drag-box prompt instead of a click
  const BOX_DRAG_START_PX = 5;
  let selectPress: {
    clientX: number;
    clientY: number;
    start: [number, number];
    mode: 'select' | 'add' | 'exclude' | 'new';
    dragging: boolean;
  } | null = null;
  let dragBox = $state<EdgeTamBox | null>(null);
  let panStart = { x: 0, y: 0, panX: 0, panY: 0 };

  type CropDragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | null;
  let cropDragMode: CropDragMode = null;
  let cropStart = { clientX: 0, clientY: 0, x: 0, y: 0, w: 1, h: 1 };

  // Moving a layer with its handles
  type LayerDragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'rotate' | null;
  let layerDragMode = $state<LayerDragMode>(null);
  let surfaceCornerDrag = $state<{ layerId: string; corner: 'tl' | 'tr' | 'br' | 'bl'; quad: SurfaceQuad } | null>(
    null,
  );
  let layerDragStart = {
    clientX: 0,
    clientY: 0,
    centerClientX: 0,
    centerClientY: 0,
    startDist: 1,
    startAngle: 0,
    tx: 0,
    ty: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
  };

  let activeMovableLayer = $derived(movableLayer());

  let activeGizmoRect = $derived.by(() => {
    const layer = activeMovableLayer;
    // distorted / warped layers are moved with Free Transform (Ctrl+T)
    if (
      !layer ||
      layer.transform?.mesh ||
      studio.activeTool === 'transform' ||
      studio.activeTool === 'shape' ||
      studio.activeTool === 'pen'
    )
      return null;
    const cr = studio.contentRect;
    const b = layer.bounds ?? { x: 0.15, y: 0.15, w: 0.7, h: 0.7 };
    const t = layer.transform ?? defaultLayerTransform();
    const cx = cr.x + (b.x + b.w * 0.5 + t.x) * cr.w;
    const cy = cr.y + (b.y + b.h * 0.5 + t.y) * cr.h;
    const w = b.w * cr.w * t.scaleX;
    const h = b.h * cr.h * t.scaleY;
    return {
      leftPct: (cx - w / 2) * 100,
      topPct: (cy - h / 2) * 100,
      widthPct: w * 100,
      heightPct: h * 100,
      cxNorm: cx,
      cyNorm: cy,
      rotation: t.rotation,
      layer,
      transform: t,
    };
  });

  let renderRaf: number | null = null;

  // Magic Grab extras (Harmonize colour, shadow, grip, hair over it): see lib/grab/grabDrawing.ts
  const { layerSource, drawGrabShadow, drawGrabFront, drawGrabOccluder } = createGrabDrawing(layerImgCache);

  let hoveredObj = $derived(
    studio.hoveredObjectId
      ? (studio.sceneObjects.find((o) => o.id === studio.hoveredObjectId && !o.localEdit.removed) ?? null)
      : null,
  );

  let selectedObj = $derived(
    studio.selectedObjectId
      ? (studio.sceneObjects.find((o) => o.id === studio.selectedObjectId && !o.localEdit.removed) ?? null)
      : null,
  );
  // Refine Edge belongs to one selection: close it when the selection changes or goes away
  let edgePanelFor: string | null = null;
  $effect(() => {
    const id = selectedObj?.id ?? null;
    if (!studio.edgeRefineOpen) {
      edgePanelFor = id;
      return;
    }
    if (edgePanelFor === null) edgePanelFor = id;
    else if (id !== edgePanelFor) {
      studio.edgeRefineOpen = false;
      edgePanelFor = id;
    }
  });

  function hasLocalEdits(edit: ObjectLocalEdit): boolean {
    return (
      edit.removed ||
      Boolean(edit.shadows || edit.skinSmoothing || edit.teethWhitening) ||
      Boolean(edit.tintHex && edit.tintStrength > 0) ||
      edit.hue !== 0 ||
      edit.brightness !== 0 ||
      edit.saturation !== 0 ||
      edit.blur > 0 ||
      edit.opacity < 100 ||
      Boolean(edit.labelTextOverride)
    );
  }

  function buildHoverCanvas(width: number, height: number, alpha: Uint8Array): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(width, height);
    const isMask = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && alpha[y * width + x] > 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (alpha[idx] === 0) continue;
        const p = idx * 4;
        const isEdge =
          !isMask(x - 1, y) ||
          !isMask(x + 1, y) ||
          !isMask(x, y - 1) ||
          !isMask(x, y + 1) ||
          !isMask(x - 2, y) ||
          !isMask(x + 2, y) ||
          !isMask(x, y - 2) ||
          !isMask(x, y + 2);
        if (isEdge) {
          img.data[p] = 56;
          img.data[p + 1] = 189;
          img.data[p + 2] = 248;
          img.data[p + 3] = 240;
        } else {
          img.data[p] = 56;
          img.data[p + 1] = 189;
          img.data[p + 2] = 248;
          img.data[p + 3] = 58;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  function clearHoverPreview() {
    hoverSeq += 1;
    if (hoverDebounceTimer) {
      clearTimeout(hoverDebounceTimer);
      hoverDebounceTimer = null;
    }
    hoverPreview = null;
  }

  $effect(() => {
    const job = studio.grabJob;
    if (job?.stale()) untrack(() => job.cancel());
  });

  function getMaskLookup(obj: SceneObject) {
    return getDecodedMaskForObject(obj);
  }

  // ---------------- Tool stack (filters.ts) ----------------
  const filterCache: FilterCache = { key: '', out: null };
  const toolMaskCache = new Map<string, Float32Array>();
  let draftTimer: ReturnType<typeof setTimeout> | null = null;

  /** Region-sized 0..1 mask for a tool targeted at an object (or everything but it). */
  function toolMaskFor(inst: FilterInstance, w: number, h: number): Float32Array | null {
    const obj = studio.sceneObjects.find((o) => o.id === inst.objectId);
    if (!obj) return null;
    const decoded = getMaskLookup(obj);
    if (!decoded) return null;
    const b = obj.box;
    // effects run after Lens Corrections, so the mask has to move the way the lens moved the photo
    const lens = inst.tool === LENS_TOOL_ID ? null : activeLens(studio.filters);
    const lensMoves = lens && isGeometric(lens) ? lens : null;
    const key = `${obj.id}|${obj.maskDataUrl?.length ?? 0}|${b.x},${b.y},${b.w},${b.h}|${w}x${h}|${inst.target}|${lensMoves ? JSON.stringify(lensMoves) : ''}`;
    const hit = toolMaskCache.get(key);
    if (hit) return hit;
    const cr = studio.contentRect;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const cx = c.getContext('2d', { willReadFrequently: true })!;
    cx.filter = `blur(${Math.max(0.8, w / 640).toFixed(1)}px)`;
    cx.drawImage(
      decoded.binaryCanvas,
      ((b.x - cr.x) / Math.max(1e-4, cr.w)) * w,
      ((b.y - cr.y) / Math.max(1e-4, cr.h)) * h,
      (b.w / Math.max(1e-4, cr.w)) * w,
      (b.h / Math.max(1e-4, cr.h)) * h,
    );
    const d = cx.getImageData(0, 0, w, h).data;
    let m: Float32Array = new Float32Array(w * h);
    const inv = inst.target === 'background';
    for (let i = 0; i < m.length; i++) {
      const a = d[i * 4 + 3] / 255;
      m[i] = inv ? 1 - a : a;
    }
    if (lensMoves) m = lensWarpMask(m, w, h, lensMoves);
    if (toolMaskCache.size > 8) toolMaskCache.clear();
    if (w * h < 3e6) toolMaskCache.set(key, m);
    return m;
  }

  function toolMaskSig(): string {
    return activeFilters(studio.filters)
      .filter((f) => f.target !== 'photo')
      .map((f) => {
        const o = studio.sceneObjects.find((x) => x.id === f.objectId);
        return o ? `${o.id}:${o.maskDataUrl?.length ?? 0}:${o.box.x},${o.box.y},${o.box.w},${o.box.h}` : 'none';
      })
      .join(';');
  }

  /** Preview: tools run on the photo's content rect; a fast half-res draft while a tool slider moves. */
  function applyToolStackPreview(rawCtx: CanvasRenderingContext2D) {
    if (studio.filters.length === 0) return;
    const cr = studio.contentRect;
    const draft = performance.now() - studio.filterInteractionAt < 260;
    applyFilterStack(
      rawCtx,
      { x: cr.x * STAGE_W, y: cr.y * STAGE_H, w: cr.w * STAGE_W, h: cr.h * STAGE_H },
      studio.filters,
      { scale: 1, maskFor: toolMaskFor, maskSig: toolMaskSig(), cache: filterCache, draft },
    );
    if (draft) {
      if (draftTimer) clearTimeout(draftTimer);
      draftTimer = setTimeout(() => {
        draftTimer = null;
        scheduleRender();
      }, 280);
    }
  }

  $effect(() => {
    const url = studio.uploadedImageUrl;
    if (!url) {
      uploadedImgEl = null;
      activeImageId = null;
      clearHoverPreview();
      edgeTam.resetImage();
      studio.samStatus = 'idle';
      studio.samMessage = '';
      studio.maskMethod = '';
      studio.maskTimings = '';
      studio.maskReview = '';
      studio.maskPreviews = [];
      studio.samProgress = 0;
      objectCounter = 1;
      studio.contentRect = { x: 0, y: 0, w: 1, h: 1 };
      return;
    }
    const imgId = `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    activeImageId = imgId;
    clearHoverPreview();

    const img = new Image();
    img.onload = () => {
      if (activeImageId !== imgId) return;
      uploadedImgEl = img;
      studio.loadedImageUrl = url;
      studio.imageDimensions = { width: img.naturalWidth, height: img.naturalHeight };
      studio.contentRect = computeFittedRect(img.naturalWidth, img.naturalHeight).norm;

      // Prepare the photo for selecting right away, so the first click is quick
      if (!studio.batchBusy)
        setTimeout(() => {
          if (activeImageId === imgId && !studio.batchBusy && studio.uploadedImageUrl === url)
            void edgeTam.encodeImage(imgId, url);
        }, 350);
    };
    img.src = url;
  });

  const layerUrls = (l: StudioLayer) => [l.imageUrl, l.maskDataUrl, l.occluderUrl, l.shadowUrl, l.frontUrl];

  // Layer images and masks, loaded once
  $effect(() => {
    const layers = studio.layers;
    layerImgCache.release(layers.flatMap(layerUrls), studio.hasImage);
    for (const layer of layers) {
      for (const url of layerUrls(layer)) {
        if (!url || layerImgCache.has(url)) continue;
        const img = new Image();
        img.onload = () => {
          layerImgCache.set(url, img);
          layerImgVersion += 1;
        };
        img.src = url;
      }
    }
  });

  $effect(() => {
    const url = studio.aiLayer.imageUrl;
    if (!url) {
      aiImgEl = null;
      return;
    }
    const img = new Image();
    img.onload = () => {
      aiImgEl = img;
    };
    img.src = url;
  });

  // Masks: undo can bring back one that was freed
  $effect(() => {
    const objects = studio.sceneObjects;
    releaseMasks(objects, studio.hasImage);
    for (const obj of objects)
      if (obj.maskDataUrl && !getDecodedMaskForObject(obj))
        void decodeSegmentationMask(obj.maskDataUrl).then((d) => d && (studio.localMaskLoads += 1));
  });

  // Adjustments follow their masks: after undo, edits, opening a project or pasting settings
  $effect(() => {
    void studio.sceneObjects;
    void studio.localAdjustments;
    void studio.localMaskLoads;
    void studio.contentRect;
    if (studio.hasImage) untrack(syncMasks);
  });

  /** Every layer (fills, groups, clipping masks: layers/layerStack.ts) onto ctx within the photo rect. */
  function drawLayers(
    ctx: CanvasRenderingContext2D,
    rect: { x: number; y: number; w: number; h: number },
    only?: StudioLayer[],
    onScreen = false,
  ) {
    const filtered = (src: HTMLImageElement | HTMLCanvasElement, layer: StudioLayer) =>
      onScreen
        ? smartFiltersForScreen(src, layer.smartFilters)
        : { picture: applySmartFilters(src, layer.smartFilters), key: filtersKey(layer.smartFilters) };
    drawLayerStack(
      ctx,
      only ?? studio.layers,
      (c, layer, opacity, blend) => {
        const maskImg = layer.maskEnabled && layer.maskDataUrl ? (layerImgCache.get(layer.maskDataUrl) ?? null) : null;
        if (layer.kind === 'adjust') {
          if (layer.adjust) applyAdjustLayer(c, layer.adjust, maskImg, rect, opacity, blend);
          return;
        }
        if (layer.kind === 'fill') {
          if (!layer.fill) return;
          compositeStudioLayer(c, renderFill(layer.fill, rect.w, rect.h), maskImg, rect, opacity, blend);
          return;
        }
        if (layer.kind === 'shape') {
          if (!layer.shape) return;
          const { width, height } = studio.imageDimensions;
          const { picture, key } = filtered(renderShape(layer.shape, rect.w, rect.h, width, height), layer);
          compositeStudioLayer(c, picture, maskImg, rect, opacity, blend, layer.transform, layer.bounds, {
            key: `${layer.id}|shape|${shapeKey(layer.shape)}|${key}`,
          });
          return;
        }
        if (inkPreview?.id === layer.id) {
          compositeStudioLayer(c, inkPreview.canvas, maskImg, rect, opacity, blend);
          return;
        }
        const lp = studio.livePaint;
        if (lp && lp.layerId === layer.id && lp.url === layer.imageUrl) {
          // being painted: the live canvas (paint/paintBrush.svelte.ts)
          compositeStudioLayer(c, lp.canvas, maskImg, rect, opacity, blend, layer.transform, layer.bounds);
          return;
        }
        const img = layerImgCache.get(layer.imageUrl);
        if (!img) return;
        drawGrabShadow(c, layer, rect);
        const { picture, key } = filtered(layerSource(layer, img), layer);
        compositeStudioLayer(c, picture, maskImg, rect, opacity, blend, layer.transform, layer.bounds, {
          shadow: layer.grabbed,
          relief: activeRelief(layer),
          key: `${layer.id}|${layer.imageUrl.length}|${layer.maskEnabled ? (layer.maskDataUrl?.length ?? 0) : 0}|${layer.tone ? JSON.stringify(layer.tone) : ''}|${key}`,
        });
        drawGrabOccluder(c, layer, rect);
        drawGrabFront(c, layer, rect);
      },
      {
        pxScale: rect.w / Math.max(1, studio.imageDimensions.width),
        rect,
        maskOf: (l) => (l.maskEnabled && l.maskDataUrl ? (layerImgCache.get(l.maskDataUrl) ?? null) : null),
      },
    );
  }

  /**
   * Layers that repaint the photo itself (removals, AI fills, backdrops). Mask edits such as a recoloured
   * door apply to them too; movable layers above them (grabbed objects, pasted pictures, shapes) do not.
   */
  function photoLayerCount(): number {
    const i = studio.layers.findIndex((l) => !['inpaint', 'ai-edit', 'backdrop'].includes(l.kind) || l.groupId);
    return i < 0 ? studio.layers.length : i;
  }

  /** The photo on a sheet of STAGE_W * k by STAGE_H * k, moved by `at` when only a part of that is drawn. */
  function photoRect(k = 1, at = { x: 0, y: 0 }) {
    const { dx, dy, dw, dh } = computeFittedRect(uploadedImgEl!.width, uploadedImgEl!.height);
    return { x: dx * k - at.x, y: dy * k - at.y, w: dw * k, h: dh * k };
  }
  /** The same for contentRect. */
  function contentAt(k = 1, at = { x: 0, y: 0 }) {
    const cr = studio.contentRect;
    return { x: cr.x * STAGE_W * k - at.x, y: cr.y * STAGE_H * k - at.y, w: cr.w * STAGE_W * k, h: cr.h * STAGE_H * k };
  }

  /** The photo, its repairs, then `onPhoto` (mask edits), then the movable layers on top. */
  function drawSource(
    ctx: CanvasRenderingContext2D,
    backdropOverride: string,
    includeLayers: boolean,
    onPhoto?: (ctx: CanvasRenderingContext2D) => void,
    /** Pixels for one stage unit: the canvas is a sheet of STAGE_W * k by STAGE_H * k. */
    k = 1,
  ) {
    ctx.clearRect(0, 0, STAGE_W * k, STAGE_H * k);
    if (!uploadedImgEl) return;

    const fitted = photoRect(k);

    if (backdropOverride !== 'original') {
      drawBackdropLayer(ctx, backdropOverride);
      const scale = Math.min((STAGE_W - 72) / uploadedImgEl.width, (STAGE_H - 48) / uploadedImgEl.height) * k;
      const dw = uploadedImgEl.width * scale;
      const dh = uploadedImgEl.height * scale;
      const dx = (STAGE_W * k - dw) / 2;
      const dy = (STAGE_H * k - dh) / 2;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 32 * k;
      ctx.drawImage(uploadedImgEl, dx, dy, dw, dh);
      ctx.restore();
    } else {
      ctx.drawImage(uploadedImgEl, fitted.x, fitted.y, fitted.w, fitted.h);
      // The remembered result is for the preview, which draws again and again
      if (includeLayers && k === 1) applyRetouchCached(ctx, studio.retouchSpots, fitted, studio.uploadedImageUrl ?? '');
      else if (includeLayers) applyRetouch(ctx, studio.retouchSpots, fitted);
      if (includeLayers) applyLiquify(ctx, studio.liquify, fitted);
    }

    if (!includeLayers) return;

    const contentDrawRect = fitted;

    if (studio.layers.length > 0) {
      const split = photoLayerCount();
      if (split > 0) drawLayers(ctx, contentDrawRect, studio.layers.slice(0, split), true);
      onPhoto?.(ctx);
      if (split < studio.layers.length) drawLayers(ctx, contentDrawRect, studio.layers.slice(split), true);
      return;
    }
    onPhoto?.(ctx);
    if (aiImgEl && studio.aiLayer.visible && studio.aiLayer.opacity > 0) {
      compositeStudioLayer(
        ctx,
        aiImgEl,
        null,
        contentDrawRect,
        studio.aiLayer.opacity,
        canvasBlend(studio.aiLayer.blendMode),
      );
    }
  }

  /**
   * The 16-bit source can be graded directly only when nothing before the colour pass changed the
   * photo's pixels. (The GPU also checks each pixel, so this is a fast, conservative pre-check.)
   */
  /**
   * 16-bit export pixels: the float colour grade plus whatever later 8-bit steps (masks,
   * vignette, grain, text, sharpening) changed on top of it. Without a float grade, the 8-bit
   * result scaled up to 16 bits.
   */
  function compose16(
    final8: Uint8ClampedArray,
    graded: Float32Array | null,
    graded8: Uint8ClampedArray | null,
    fullW: number,
    ox: number,
    oy: number,
    ow: number,
    oh: number,
  ): Uint16Array {
    const out = new Uint16Array(ow * oh * 3);
    let o = 0;
    for (let y = 0; y < oh; y++) {
      for (let x = 0; x < ow; x++) {
        const i8 = (y * ow + x) * 4;
        if (graded && graded8) {
          const gi = ((oy + y) * fullW + ox + x) * 4;
          for (let c = 0; c < 3; c++) {
            const g = graded[gi + c];
            const v = (g <= 0 ? 0 : g >= 1 ? 1 : g) * 65535 + (final8[i8 + c] - graded8[gi + c]) * 257;
            out[o++] = v <= 0 ? 0 : v >= 65535 ? 65535 : Math.round(v);
          }
        } else {
          out[o++] = final8[i8] * 257;
          out[o++] = final8[i8 + 1] * 257;
          out[o++] = final8[i8 + 2] * 257;
        }
      }
    }
    return out;
  }

  /**
   * ~2000 sampled pixels: the float grade, rounded-none to 8 bits, within a couple of levels of the
   * canvas. A GPU readback that silently came back empty (seen after the page had hung) would
   * otherwise export a black 16-bit file.
   */
  function floatGradeAgrees(graded: Float32Array, graded8: Uint8ClampedArray): boolean {
    const px = Math.min(graded.length, graded8.length) >> 2;
    if (px === 0) return false;
    const step = Math.max(1, Math.floor(px / 2000));
    let err = 0,
      n = 0;
    for (let p = 0; p < px; p += step) {
      const i = p << 2;
      for (let c = 0; c < 3; c++) {
        const g = graded[i + c];
        if (!Number.isFinite(g)) return false;
        err += Math.abs((g <= 0 ? 0 : g >= 1 ? 1 : g) * 255 - graded8[i + c]);
        n++;
      }
    }
    return err / n < 3;
  }

  function hiBitUsable(): boolean {
    return (
      hasHiBitSource() &&
      studio.backdropId === 'original' &&
      !studio.inpaintRemoved &&
      studio.filters.length === 0 &&
      studio.adjustments.blur <= 0 &&
      !studio.portraitBokeh.enabled &&
      !studio.layers.some((l) => l.visible && l.opacity > 0) &&
      !(aiImgEl && studio.aiLayer.visible && studio.aiLayer.opacity > 0) &&
      !hasActiveObjectEdits(studio.sceneObjects) &&
      studio.retouchSpots.length === 0 &&
      !studio.liquify
    );
  }

  function renderPipeline() {
    if (!studio.hasImage || !uploadedImgEl || !mainCanvas || !rawCanvas || !baseCanvas || !editedCanvas) return;
    const rawCtx = rawCanvas.getContext('2d');
    const baseCtx = baseCanvas.getContext('2d');
    const editedCtx = editedCanvas.getContext('2d', { willReadFrequently: true });
    const mainCtx = mainCanvas.getContext('2d', { willReadFrequently: true });
    if (!rawCtx || !baseCtx || !editedCtx || !mainCtx) return;

    drawSource(baseCtx, 'original', false);
    paintSource(rawCtx, 1);
    applyToolStackPreview(rawCtx);
    const coverage = paintLook(editedCtx, rawCanvas, 1, { x: 0, y: 0 }, true);
    studio.histogram = computeHistogram(editedCtx, coverage);
    paintShown(mainCtx, editedCanvas, 1);

    // The sharp picture is still right when nothing on the photo looks different, e.g. after picking a tool
    const now = pixelHash(mainCtx.getImageData(0, 0, STAGE_W, STAGE_H).data);
    const changed = now !== looksLike;
    looksLike = now;
    sharp.update(changed);
  }
  let looksLike = 0;

  /** The photo with its repairs, layers and mask edits, up to where the effects start. */
  function paintSource(ctx: CanvasRenderingContext2D, k: number) {
    drawSource(
      ctx,
      studio.backdropId,
      true,
      (c) => {
        applyPortraitBokeh(c, studio.portraitBokeh, studio.sceneObjects, getMaskLookup);
        applyObjectLocalEdits(c, studio.sceneObjects, getMaskLookup);
      },
      k,
    );
  }

  /**
   * Everything after the effects: turning, light and colour, masks, text. `at` is where the canvas starts on the
   * sheet. With `measure` it returns the pixels before the colour pass, which show what the photo covers.
   */
  function paintLook(
    ctx: CanvasRenderingContext2D,
    source: HTMLCanvasElement,
    k: number,
    at: { x: number; y: number },
    measure = false,
  ): Uint8ClampedArray | undefined {
    const { width, height } = ctx.canvas;
    const sheet = { w: STAGE_W * k, h: STAGE_H * k };
    const original = studio.backdropId === 'original';
    const photo = photoRect(k, at);
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    if (original && studio.transform.rotation90 % 180 === 0) {
      ctx.beginPath();
      ctx.rect(photo.x, photo.y, photo.w, photo.h);
      ctx.clip();
    }
    if (studio.adjustments.blur > 0) ctx.filter = `blur(${studio.adjustments.blur * k}px)`;
    ctx.translate(-at.x, -at.y);
    drawTransformedSource(ctx, source, studio.transform, sheet.w, sheet.h);
    ctx.restore();

    // GPU colour passes may populate RGB or alpha outside a transparent subject.
    const coverage =
      measure && original && studio.textLayers.length === 0 ? ctx.getImageData(0, 0, width, height).data : undefined;
    applyPixelAdjustments(
      ctx,
      studio.adjustments,
      studio.curves,
      studio.hslMixer,
      studio.colorWheels,
      hiBitUsable() ? hiBitInput(sheet.w, sheet.h, photoRect(k), studio.transform, at) : undefined,
      undefined,
      sheet.w,
    );
    const content = contentAt(k, at);
    applyLocalAdjustments(ctx, studio.localAdjustments, content);
    drawPostEffects(ctx, studio.adjustments, original ? photo : { x: -at.x, y: -at.y, ...sheet }, k);
    // Type layers sit on top of every photo edit (the one being typed into is drawn by its editor)
    drawTextLayers(ctx, studio.textLayers, content, studio.editingTextId);
    return coverage;
  }

  /** What of the edited photo is shown: before / after, soft proof, clipping warning and the crop. */
  function paintShown(ctx: CanvasRenderingContext2D, edited: HTMLCanvasElement, k: number, at = { x: 0, y: 0 }) {
    const { width, height } = ctx.canvas;
    const original = () => {
      if (k === 1) return ctx.drawImage(baseCanvas!, 0, 0);
      const p = photoRect(k, at);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(uploadedImgEl!, p.x, p.y, p.w, p.h);
    };
    ctx.clearRect(0, 0, width, height);
    if (studio.peekOriginal) {
      original();
    } else if (studio.splitEnabled) {
      const splitX = Math.max(0, Math.min(width, Math.round(STAGE_W * k * studio.splitPos - at.x)));
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, height);
      ctx.clip();
      original();
      ctx.restore();
      if (splitX < width) ctx.drawImage(edited, splitX, 0, width - splitX, height, splitX, 0, width - splitX, height);
    } else {
      ctx.drawImage(edited, 0, 0);
    }
    if (studio.softProof.enabled && !studio.peekOriginal) drawSoftProof(ctx, k, at);
    if (studio.showClipping && !studio.peekOriginal) drawClippingWarning(ctx, k, at);

    const isCropped =
      studio.transform.x > 0.001 ||
      studio.transform.y > 0.001 ||
      studio.transform.w < 0.999 ||
      studio.transform.h < 0.999;

    if (isCropped && studio.activeTool !== 'crop' && !studio.peekOriginal) {
      const b =
        studio.backdropId === 'original' ? contentAt(k, at) : { x: -at.x, y: -at.y, w: STAGE_W * k, h: STAGE_H * k };
      const cx = b.x + studio.transform.x * b.w;
      const cy = b.y + studio.transform.y * b.h;
      const cw = studio.transform.w * b.w;
      const ch = studio.transform.h * b.h;
      // Outside the crop is only cleared here: the pixels are still there when Crop is opened again
      ctx.clearRect(0, 0, width, Math.max(0, cy));
      ctx.clearRect(0, cy + ch, width, Math.max(0, height - (cy + ch)));
      ctx.clearRect(0, cy, Math.max(0, cx), ch);
      ctx.clearRect(cx + cw, cy, Math.max(0, width - (cx + cw)), ch);
    }
  }

  /** The part of the canvas that has the photo on it, on whole pixels. */
  function photoPixels(ctx: CanvasRenderingContext2D, k: number, at: { x: number; y: number }) {
    const c = contentAt(k, at);
    const x = Math.max(0, Math.floor(c.x)),
      y = Math.max(0, Math.floor(c.y));
    const w = Math.min(ctx.canvas.width - x, Math.ceil(k === 1 ? c.w : c.x + c.w - x)),
      h = Math.min(ctx.canvas.height - y, Math.ceil(k === 1 ? c.h : c.y + c.h - y));
    return { x, y, w, h };
  }

  /**
   * Soft proof: shows the photo as the chosen paper / profile will reproduce it (right of the
   * split line when Split is on). The LUT is built once per target and cached; the first build
   * happens just after this frame so the UI never freezes mid-render.
   */
  let proofBuildKey: string | null = null;
  function drawSoftProof(ctx: CanvasRenderingContext2D, k = 1, at = { x: 0, y: 0 }) {
    const sp = studio.softProof;
    const key = `${sp.targetId}|${sp.intent}|${sp.paper}`;
    const lut = peekProofLut(sp.targetId, sp.intent, sp.paper);
    if (!lut) {
      if (proofBuildKey !== key) {
        proofBuildKey = key;
        studio.proofStatus = { building: true, oog: null };
        setTimeout(() => {
          getProofLut(sp.targetId, sp.intent, sp.paper);
          proofBuildKey = null;
          studio.proofStatus = { building: false, oog: null };
          scheduleRender();
        }, 30);
      }
      return;
    }
    const c = contentAt(k, at);
    const { y, h, ...photo } = photoPixels(ctx, k, at);
    let { x } = photo;
    const x1 = Math.min(ctx.canvas.width, Math.ceil(c.x + c.w));
    if (studio.splitEnabled) x = Math.max(x, Math.round(STAGE_W * k * studio.splitPos - at.x));
    const w = x1 - x;
    if (w <= 0 || h <= 0) return;
    const img = ctx.getImageData(x, y, w, h);
    const oog = gamutShare(img.data, lut);
    applyProof(img.data, lut, sp.gamut);
    ctx.putImageData(img, x, y);
    if (k !== 1) return;
    if (
      studio.proofStatus.building ||
      studio.proofStatus.oog === null ||
      Math.abs((studio.proofStatus.oog ?? 0) - oog) > 0.002
    )
      studio.proofStatus = { building: false, oog };
  }

  /** Pure white (any channel at 255) shows red, pure black (all at 0) blue, like Lightroom's J. */
  function drawClippingWarning(ctx: CanvasRenderingContext2D, k = 1, at = { x: 0, y: 0 }) {
    const { x, y, w, h } = photoPixels(ctx, k, at);
    if (w <= 0 || h <= 0) return;
    const img = ctx.getImageData(x, y, w, h);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      if (d[i] >= 255 || d[i + 1] >= 255 || d[i + 2] >= 255) {
        d[i] = 255;
        d[i + 1] = 40;
        d[i + 2] = 40;
      } else if (d[i] <= 0 && d[i + 1] <= 0 && d[i + 2] <= 0) {
        d[i] = 40;
        d[i + 1] = 110;
        d[i + 2] = 255;
      }
    }
    ctx.putImageData(img, x, y);
  }

  function scheduleRender() {
    if (renderRaf !== null) return;
    renderRaf = requestAnimationFrame(() => {
      renderRaf = null;
      renderPipeline();
    });
  }

  // Render the click-select hover preview, selected mask contour/overlay and refinement pins
  let overlaySrc: HTMLCanvasElement | null = null;
  $effect(() => {
    if (!overlayCanvas) return;
    const outCtx = overlayCanvas.getContext('2d');
    if (!outCtx) return;
    outCtx.clearRect(0, 0, STAGE_W, STAGE_H);

    void studio.maskVersion;
    void studio.localMaskLoads;
    const viewMode = studio.maskView;
    const liveHover = hoverPreview;
    const geo = currentViewGeometry();

    if (studio.grabJob || !studio.hasImage || !studio.showObjectOverlay || studio.peekOriginal) return;
    // the pen also makes masks, so it shows the selected one; not while that mask's own path is open
    const penMask =
      studio.activeTool === 'pen' && studio.shapeTool.penMode === 'selection' && studio.activeLayer?.kind !== 'shape';
    if (studio.activeTool !== 'select' && !penMask) return;

    // Draw on the photo as opened; when lens / rotate / flip move the picture, warp it to match
    let ctx = outCtx;
    if (!geo.identity) {
      overlaySrc ??= document.createElement('canvas');
      overlaySrc.width = STAGE_W;
      overlaySrc.height = STAGE_H;
      ctx = overlaySrc.getContext('2d', { willReadFrequently: true })!;
    }
    drawSelectionOverlay(ctx, viewMode, liveHover);
    if (!geo.identity && overlaySrc) geo.drawWarped(outCtx, overlaySrc);
  });

  function drawSelectionOverlay(
    ctx: CanvasRenderingContext2D,
    viewMode: typeof studio.maskView,
    liveHover: typeof hoverPreview,
  ) {
    // Hover preview
    if (liveHover) {
      ctx.drawImage(
        liveHover.canvas,
        liveHover.box.x * STAGE_W,
        liveHover.box.y * STAGE_H,
        liveHover.box.w * STAGE_W,
        liveHover.box.h * STAGE_H,
      );
    } else if (hoveredObj && hoveredObj.id !== selectedObj?.id) {
      drawObjectMaskOverlay(ctx, hoveredObj, getMaskLookup(hoveredObj), 'hover', STAGE_W, STAGE_H, viewMode);
    }

    // The selection
    if (selectedObj) {
      const decoded = getMaskLookup(selectedObj);
      if (decoded && viewMode === 'overlay') {
        const tint = document.createElement('canvas');
        tint.width = STAGE_W;
        tint.height = STAGE_H;
        const t = tint.getContext('2d')!,
          b = selectedObj.box;
        t.drawImage(decoded.binaryCanvas, b.x * STAGE_W, b.y * STAGE_H, b.w * STAGE_W, b.h * STAGE_H);
        t.globalCompositeOperation = 'source-in';
        t.fillStyle = studio.overlayColor;
        t.fillRect(0, 0, STAGE_W, STAGE_H);
        ctx.save();
        ctx.globalAlpha = studio.overlayOpacity / 100;
        ctx.drawImage(tint, 0, 0);
        ctx.restore();
      }
      drawObjectMaskOverlay(ctx, selectedObj, decoded, 'selected', STAGE_W, STAGE_H, 'outline');

      // + / - click markers, only while Shift (add) or Alt (exclude) is held
      if (showClickPins && selectedObj.samPoints && selectedObj.samPoints.length > 0) {
        const cr = studio.contentRect;
        ctx.save();
        for (const pt of selectedObj.samPoints) {
          const sx = (cr.x + pt.x * cr.w) * STAGE_W;
          const sy = (cr.y + pt.y * cr.h) * STAGE_H;
          ctx.beginPath();
          ctx.arc(sx, sy, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = pt.label === 1 ? '#22c55e' : '#ef4444';
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // The box being dragged
    if (dragBox) {
      const cr = studio.contentRect;
      const x0 = (cr.x + Math.min(dragBox.x0, dragBox.x1) * cr.w) * STAGE_W;
      const y0 = (cr.y + Math.min(dragBox.y0, dragBox.y1) * cr.h) * STAGE_H;
      const bw = Math.abs(dragBox.x1 - dragBox.x0) * cr.w * STAGE_W;
      const bh = Math.abs(dragBox.y1 - dragBox.y0) * cr.h * STAGE_H;
      const tint = selectPress?.mode === 'exclude' ? '239, 68, 68' : '38, 128, 235';
      ctx.save();
      ctx.fillStyle = `rgba(${tint}, 0.12)`;
      ctx.fillRect(x0, y0, bw, bh);
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = `rgb(${tint})`;
      ctx.strokeRect(x0 + 0.5, y0 + 0.5, bw, bh);
      ctx.restore();
    }
  }

  /** Everything paintSource() draws from. */
  function watchSource() {
    void studio.maskVersion;
    void studio.backdropId;
    void studio.sceneObjects;
    void studio.contentRect;
    void uploadedImgEl;
    void aiImgEl;
    void layerImgVersion;
    void patternLib.version;
    void inkPreview;
    void studio.livePaintVersion;
    void studio.livePaint;
    void JSON.stringify(
      studio.layers.map((l) => [
        l.adjust,
        l.smartFilters,
        l.fill,
        l.shape,
        l.bounds,
        l.clip,
        l.groupId,
        l.style,
        l.transform?.mesh,
        l.transform?.skewX,
        l.transform?.skewY,
      ]),
    );
    for (const l of studio.layers) {
      void l.visible;
      void l.opacity;
      void l.blendMode;
      void l.maskEnabled;
      void l.imageUrl;
      void l.maskDataUrl;
      void l.transform?.x;
      void l.transform?.y;
      void l.transform?.scaleX;
      void l.transform?.scaleY;
      void l.transform?.rotation;
      void l.transform?.flipH;
      void l.transform?.flipV;
    }
    void studio.aiLayer.visible;
    void studio.aiLayer.opacity;
    void studio.aiLayer.blendMode;
    void studio.portraitBokeh.enabled;
    void studio.portraitBokeh.blurPx;
    void studio.portraitBokeh.subjectObjectId;
    void studio.localMaskLoads;
    void studio.layerEffectsReady;
    void JSON.stringify(studio.retouchSpots);
    void studio.liquify;
  }
  let sourceVersion = 0;
  $effect(() => {
    watchSource();
    sourceVersion++;
  });

  $effect(() => {
    watchSource();
    void mainCanvas;
    void studio.hasImage;
    void studio.inpaintRemoved;
    void studio.splitEnabled;
    void studio.splitPos;
    void studio.peekOriginal;
    void studio.activeTool;
    void studio.filters;
    void studio.filterInteractionAt;
    void studio.adjustments.exposure;
    void studio.adjustments.contrast;
    void studio.adjustments.highlights;
    void studio.adjustments.shadows;
    void studio.adjustments.whites;
    void studio.adjustments.blacks;
    void studio.adjustments.warmth;
    void studio.adjustments.tint;
    void studio.adjustments.vibrance;
    void studio.adjustments.saturation;
    void studio.adjustments.hue;
    void studio.adjustments.sharpen;
    void studio.adjustments.clarity;
    void studio.adjustments.dehaze;
    void studio.adjustments.denoise;
    void studio.adjustments.blur;
    void studio.hslMixer;
    void studio.colorWheels;
    void studio.adjustments.vignette;
    void studio.adjustments.grain;
    void studio.adjustments.fade;
    void studio.adjustments.grayscale;
    void studio.adjustments.invert;
    void studio.curves.rgb;
    void studio.curves.r;
    void studio.curves.g;
    void studio.curves.b;
    void studio.transform.x;
    void studio.transform.y;
    void studio.transform.w;
    void studio.transform.h;
    void studio.transform.rotation90;
    void studio.transform.straighten;
    void studio.transform.flipH;
    void studio.transform.flipV;
    void JSON.stringify(studio.textLayers);
    void studio.editingTextId;
    void JSON.stringify(studio.localAdjustments);
    void studio.showClipping;
    void studio.softProof;
    scheduleRender();
  });

  // ---------------- The sharp picture over the preview (render/sharpPicture.svelte.ts) ----------------
  const sharp = sharpPicture({
    view: () =>
      !seen ||
      !uploadedImgEl ||
      studio.loadedImageUrl !== studio.uploadedImageUrl ||
      studio.batchBusy ||
      studio.grabJob ||
      studio.layerEffectsWaiting
        ? null
        : { onScreen: stageAt.w * dpr, seen, photoW: uploadedImgEl.naturalWidth, photoShare: studio.contentRect.w },
    sourceKey: () => `${sourceVersion}`,
    source: (ctx, k) => {
      ctx.imageSmoothingQuality = 'high';
      paintSource(ctx, k);
    },
    effects: (k) => {
      const stack = activeFilters(studio.filters);
      if (!stack.length) return null;
      const c = contentAt(k);
      const x = Math.max(0, Math.round(c.x)),
        y = Math.max(0, Math.round(c.y));
      const at = {
        x,
        y,
        w: Math.min(Math.round(STAGE_W * k) - x, Math.round(c.w)),
        h: Math.min(Math.round(STAGE_H * k) - y, Math.round(c.h)),
      };
      const masks = () => stack.map((f) => (f.target === 'photo' ? null : toolMaskFor(f, at.w, at.h)));
      return { key: `${stackSignature(stack)}|${toolMaskSig()}`, at, stack, masks };
    },
    look: (ctx, from, k, at) => void paintLook(ctx, from, k, at),
    show: paintShown,
    slow: () =>
      studio.adjustments.denoise > 0 ||
      studio.adjustments.clarity !== 0 ||
      studio.adjustments.sharpen > 0 ||
      studio.localAdjustments.length > 0 ||
      studio.softProof.enabled ||
      studio.showClipping,
  });
  $effect(() => {
    // Zoomed, moved, or the window or screen changed
    void seen;
    void stageAt;
    untrack(() => sharp.update(false));
  });
  $effect(() => {
    if (!studio.hasImage) untrack(() => sharp.clear());
  });

  onMount(() => {
    rawCanvas = document.createElement('canvas');
    rawCanvas.width = STAGE_W;
    rawCanvas.height = STAGE_H;

    baseCanvas = document.createElement('canvas');
    baseCanvas.width = STAGE_W;
    baseCanvas.height = STAGE_H;

    editedCanvas = document.createElement('canvas');
    editedCanvas.width = STAGE_W;
    editedCanvas.height = STAGE_H;

    studio.getCanvasDataUrl = (mime = 'image/png', quality = 0.92, scale = 1) => {
      if (!studio.hasImage || !mainCanvas) return '';
      renderPipeline();
      const src = editedCanvas ?? mainCanvas;
      const cr = studio.backdropId === 'original' ? studio.contentRect : { x: 0, y: 0, w: 1, h: 1 };
      const sx = Math.round((cr.x + studio.transform.x * cr.w) * STAGE_W);
      const sy = Math.round((cr.y + studio.transform.y * cr.h) * STAGE_H);
      const sw = Math.max(16, Math.round(studio.transform.w * cr.w * STAGE_W));
      const sh = Math.max(16, Math.round(studio.transform.h * cr.h * STAGE_H));
      const outW = Math.max(16, Math.round(sw * scale));
      const outH = Math.max(16, Math.round(sh * scale));

      const out = document.createElement('canvas');
      out.width = outW;
      out.height = outH;
      const octx = out.getContext('2d')!;
      octx.drawImage(src, sx, sy, sw, sh, 0, 0, outW, outH);
      return out.toDataURL(mime, quality);
    };

    /** Raw EdgeTAM masks for a prompt (content space). Used by AI masks (local/aiMasks.ts). */
    studio.segmentPrompt = async (prompt) => {
      if (!activeImageId || !studio.uploadedImageUrl) return null;
      const imgId = activeImageId;
      if (!edgeTam.isReadyFor(imgId)) {
        const ok = await edgeTam.encodeImage(imgId, studio.uploadedImageUrl);
        if (!ok || activeImageId !== imgId) return null;
      }
      const res = await edgeTam.decodePoints(imgId, prompt.points ?? [], false, undefined, {
        box: prompt.box,
        detailUrl: prompt.detailUrl,
      });
      if (activeImageId !== imgId) return null;
      return res ? res.candidates : null;
    };

    studio.renderLayersImage = (ids) => {
      const { width: W, height: H } = studio.imageDimensions;
      if (!W || !H) return null;
      const want = new Set(ids);
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      drawLayers(
        c.getContext('2d')!,
        { x: 0, y: 0, w: W, h: H },
        studio.layers.filter((l) => want.has(l.id)),
      );
      return c;
    };
    /** The photo with its retouching and liquify, before layers and looks. */
    const basePhoto = (w: number, h: number) => {
      if (!uploadedImgEl) return null;
      const c = makeCanvas(w, h);
      const ctx = c.getContext('2d')!;
      const rect = { x: 0, y: 0, w, h };
      ctx.drawImage(uploadedImgEl, 0, 0, w, h);
      applyRetouch(ctx, studio.retouchSpots, rect);
      applyLiquify(ctx, studio.liquify, rect);
      return c;
    };
    const onSheet = (
      draw: (ctx: CanvasRenderingContext2D, rect: { x: number; y: number; w: number; h: number }) => void,
    ) => {
      const { width: w, height: h } = studio.imageDimensions;
      const c = makeCanvas(w, h);
      draw(c.getContext('2d')!, { x: 0, y: 0, w, h });
      return c;
    };
    // Save as PSD (io/psd.ts): the pieces of the document, each at the photo's full size
    studio.psdRender = {
      base: () => {
        const { width, height } = studio.imageDimensions;
        return basePhoto(width, height);
      },
      layer: (l) => onSheet((ctx, rect) => drawLayers(ctx, rect, [l])),
      text: (t) => onSheet((ctx, rect) => drawTextLayers(ctx, [t], rect)),
    };
    // History brush: the photo with retouch, liquify and layers (no global looks) at up to maxEdge px
    studio.renderPixelLayer = (maxEdge = 4096) => {
      if (!uploadedImgEl) return null;
      const natW = Math.max(16, uploadedImgEl.naturalWidth || uploadedImgEl.width);
      const natH = Math.max(16, uploadedImgEl.naturalHeight || uploadedImgEl.height);
      const k = Math.min(1, maxEdge / Math.max(natW, natH));
      const W = Math.max(16, Math.round(natW * k));
      const H = Math.max(16, Math.round(natH * k));
      const c = basePhoto(W, H)!;
      if (studio.layers.length) drawLayers(c.getContext('2d')!, { x: 0, y: 0, w: W, h: H });
      return c;
    };

    studio.exportReady = () => {
      void layerImgVersion;
      if (
        studio.layerEffectsWaiting ||
        studio.grabJob ||
        studio.projectionJobs ||
        !studio.loadedImageUrl ||
        studio.loadedImageUrl !== studio.uploadedImageUrl
      )
        return false;
      return studio.layers.every(
        (layer) =>
          !layer.visible ||
          [
            layer.imageUrl,
            layer.maskEnabled ? layer.maskDataUrl : null,
            layer.occluderUrl,
            layer.shadowUrl,
            layer.frontUrl,
          ].every((url) => !url || layerImgCache.has(url)),
      );
    };
    /** The full-size photo with its layers, up to where the effects start. */
    const exportSource = (photo: HTMLImageElement, opts: ExportOptions) => {
      const scaleMode = opts.scaleMode ?? 'native';
      // "Native" is the photo's real size. The limit is what a canvas can hold (16384 px a side, about 120 MP)
      const natW = Math.max(16, photo.naturalWidth || photo.width);
      const natH = Math.max(16, photo.naturalHeight || photo.height);
      const MAX_EDGE = 16384;
      const MAX_AREA = 120_000_000;
      const maxEdge =
        scaleMode === 'web'
          ? 1600
          : scaleMode === '4k'
            ? 3840
            : scaleMode === '2k'
              ? 2048
              : scaleMode === 'half'
                ? Math.round(Math.max(natW, natH) * 0.5)
                : MAX_EDGE;
      const cropLong = opts.noCrop
        ? Math.max(natW, natH)
        : Math.max(natW * studio.transform.w, natH * studio.transform.h, 1);
      const targetLong = scaleMode === 'half' ? Math.max(natW, natH) : cropLong;
      const cap = Math.min(
        1,
        maxEdge / targetLong,
        MAX_EDGE / Math.max(natW, natH),
        Math.sqrt(MAX_AREA / (natW * natH)),
      );
      const fullW = Math.max(16, Math.round(natW * cap));
      const fullH = Math.max(16, Math.round(natH * cap));

      const rawFull = document.createElement('canvas');
      rawFull.width = fullW;
      rawFull.height = fullH;
      const rctx = rawFull.getContext('2d')!;

      if (studio.backdropId !== 'original') {
        drawBackdropLayer(rctx, studio.backdropId, fullW, fullH);
        const padX = Math.round(fullW * 0.04);
        const padY = Math.round(fullH * 0.04);
        rctx.save();
        rctx.shadowColor = 'rgba(0,0,0,0.45)';
        rctx.shadowBlur = Math.round(32 * (fullW / STAGE_W));
        rctx.drawImage(photo, padX, padY, fullW - padX * 2, fullH - padY * 2);
        rctx.restore();
      } else {
        rctx.drawImage(photo, 0, 0, fullW, fullH);
        applyRetouch(rctx, studio.retouchSpots, { x: 0, y: 0, w: fullW, h: fullH });
        applyLiquify(rctx, studio.liquify, { x: 0, y: 0, w: fullW, h: fullH });
      }

      const fullRect = { x: 0, y: 0, w: fullW, h: fullH };
      const onPhoto = () => {
        applyPortraitBokeh(rctx, studio.portraitBokeh, studio.sceneObjects, getMaskLookup, studio.contentRect);
        applyObjectLocalEdits(rctx, studio.sceneObjects, getMaskLookup, studio.contentRect);
      };
      if (studio.layers.length > 0) {
        // same order as on screen: photo and repairs, mask edits, movable layers
        const split = photoLayerCount();
        if (split > 0) drawLayers(rctx, fullRect, studio.layers.slice(0, split));
        onPhoto();
        if (split < studio.layers.length) drawLayers(rctx, fullRect, studio.layers.slice(split));
      } else {
        onPhoto();
      }
      if (!studio.layers.length && aiImgEl && studio.aiLayer.visible && studio.aiLayer.opacity > 0) {
        compositeStudioLayer(
          rctx,
          aiImgEl,
          null,
          fullRect,
          studio.aiLayer.opacity,
          canvasBlend(studio.aiLayer.blendMode),
        );
      }

      return { rawFull, rctx, fullW, fullH, scale: fullW / Math.max(1, studio.contentRect.w * STAGE_W) };
    };

    /** Everything after the effects: colour, masks, text, crop, and the file. */
    const finishExport = (
      { rawFull, fullW, fullH }: ReturnType<typeof exportSource>,
      opts: ExportOptions,
    ): ExportedImage => {
      const mime = opts.mime ?? 'image/png';
      const quality = opts.quality ?? 0.92;
      const fullRect = { x: 0, y: 0, w: fullW, h: fullH };

      const editFull = document.createElement('canvas');
      editFull.width = fullW;
      editFull.height = fullH;
      const ectx = editFull.getContext('2d', { willReadFrequently: true })!;
      ectx.save();
      if (studio.adjustments.blur > 0) {
        ectx.filter = `blur(${(studio.adjustments.blur * (fullW / STAGE_W)).toFixed(1)}px)`;
      }
      drawTransformedSource(ectx, rawFull, studio.transform);
      ectx.restore();

      const floatOut = opts.bits16 ? { data: null as Float32Array | null } : undefined;
      applyPixelAdjustments(
        ectx,
        studio.adjustments,
        studio.curves,
        studio.hslMixer,
        studio.colorWheels,
        hiBitUsable() ? hiBitInput(fullW, fullH, fullRect, studio.transform) : undefined,
        floatOut,
      );
      // 16-bit: the 8-bit colour pass as it left the GPU, to measure what later steps change
      const graded8 = floatOut?.data ? ectx.getImageData(0, 0, fullW, fullH).data : null;
      applyLocalAdjustments(ectx, studio.localAdjustments, { x: 0, y: 0, w: fullW, h: fullH });
      drawPostEffects(ectx, studio.adjustments);
      if (!opts.noText) drawTextLayers(ectx, studio.textLayers, { x: 0, y: 0, w: fullW, h: fullH });

      // Apply normalized photo crop (0..1 of the photo itself)
      const cropX = Math.max(0, Math.min(1, studio.transform.x));
      const cropY = Math.max(0, Math.min(1, studio.transform.y));
      const cropW = Math.max(0.05, Math.min(1 - cropX, studio.transform.w));
      const cropH = Math.max(0.05, Math.min(1 - cropY, studio.transform.h));

      const sx = Math.round(cropX * fullW);
      const sy = Math.round(cropY * fullH);
      const sw = Math.max(16, Math.round(cropW * fullW));
      const sh = Math.max(16, Math.round(cropH * fullH));

      if (opts.bits16) {
        const full = opts.noCrop || (sx === 0 && sy === 0 && sw === fullW && sh === fullH);
        const [ox, oy, ow, oh] = full
          ? [0, 0, fullW, fullH]
          : [sx, sy, Math.min(sw, fullW - sx), Math.min(sh, fullH - sy)];
        const graded = floatOut?.data && graded8 && floatGradeAgrees(floatOut.data, graded8) ? floatOut.data : null;
        if (floatOut?.data && !graded)
          console.warn('[export16] float colour grade did not match the 8-bit grade; using the 8-bit result');
        return {
          dataUrl: '',
          width: ow,
          height: oh,
          rgb16: compose16(ectx.getImageData(ox, oy, ow, oh).data, graded, graded8, fullW, ox, oy, ow, oh),
          precise: Boolean(graded),
        };
      }

      if (opts.noCrop || (sx === 0 && sy === 0 && sw === fullW && sh === fullH)) {
        return { dataUrl: encodeWithProfile(editFull, mime, quality, opts.profile), width: fullW, height: fullH };
      }

      const finalC = document.createElement('canvas');
      finalC.width = sw;
      finalC.height = sh;
      finalC.getContext('2d')!.drawImage(editFull, sx, sy, sw, sh, 0, 0, sw, sh);
      return { dataUrl: encodeWithProfile(finalC, mime, quality, opts.profile), width: sw, height: sh };
    };

    studio.getNativeExportDataUrl = (opts = {}) => {
      if (!studio.exportReady()) return { dataUrl: '', width: 0, height: 0 };
      if (!studio.hasImage || !uploadedImgEl) {
        return { dataUrl: '', width: 0, height: 0 };
      }

      // Cut-out
      if (opts.cutoutObjectId) {
        const obj = studio.sceneObjects.find((o) => o.id === opts.cutoutObjectId);
        const decoded = obj ? getMaskLookup(obj) : undefined;
        if (obj && decoded) {
          return buildNativeCutoutPng(uploadedImgEl, obj, decoded, studio.contentRect, true);
        }
        return { dataUrl: '', width: 0, height: 0 };
      }

      const source = exportSource(uploadedImgEl, opts);
      const { rctx, fullW, fullH, scale } = source;
      applyFilterStack(rctx, { x: 0, y: 0, w: fullW, h: fullH }, studio.filters, { scale, maskFor: toolMaskFor });
      return finishExport(source, opts);
    };

    /** The last effects result, for trying file formats and qualities in the Export window. */
    let exported: { key: string; out: ImageData } | null = null;
    let forgetExported: ReturnType<typeof setTimeout> | undefined;
    studio.exportImage = async (opts = {}) => {
      await layerEffectsDone();
      // Work out the effects for the photo as it is now, then draw it again: if it was changed
      // meanwhile the key is another one, and the effects are worked out for that.
      for (let attempt = 0; attempt < 4; attempt++) {
        const active = activeFilters(studio.filters);
        if (opts.cutoutObjectId || !active.length || !uploadedImgEl || !studio.exportReady()) break;
        const source = exportSource(uploadedImgEl, opts);
        const { rctx, fullW: w, fullH: h, scale } = source;
        const pixels = rctx.getImageData(0, 0, w, h);
        const key = `${stackKey(pixels.data, w, h, active, toolMaskSig())}|${scale}`;
        if (exported?.key === key) {
          rctx.putImageData(exported.out, 0, 0);
          clearTimeout(forgetExported);
          forgetExported = setTimeout(() => (exported = null), 30_000);
          return finishExport(source, opts);
        }
        const masks = active.map((f) => (f.target === 'photo' ? null : toolMaskFor(f, w, h)));
        try {
          exported = { key, out: new ImageData(await runStackInWorker(pixels.data, w, h, active, scale, masks), w, h) };
        } catch (err) {
          console.warn('Effects in the background failed', err);
          break;
        }
      }
      return studio.getNativeExportDataUrl!(opts);
    };

    studio.refineSelectedEdge = async (edge, label) => {
      const obj = selectedObj;
      if (!obj || !uploadedImgEl) return false;
      const srcUrl = obj.edgeSourceMaskDataUrl ?? obj.baseMaskDataUrl ?? obj.maskDataUrl;
      const srcBox = obj.edgeSourceBox ?? obj.baseBox ?? obj.box;
      if (!srcUrl) return false;
      const cr = studio.contentRect;
      const toStage = (b: { x: number; y: number; w: number; h: number }) => ({
        x: cr.x + b.x * cr.w,
        y: cr.y + b.y * cr.h,
        w: b.w * cr.w,
        h: b.h * cr.h,
      });
      let base = { url: srcUrl, box: { ...srcBox } };
      if (edge) {
        const dec = getMaskLookup({ ...obj, maskDataUrl: srcUrl }) ?? (await decodeSegmentationMask(srcUrl));
        if (!dec) return false;
        studio.edgeRefining = true;
        await new Promise((r) => setTimeout(r, 16)); // let the "Refining…" state paint
        try {
          const { refineEdge } = await import('../../selection/edgeRefine');
          const contentBox = {
            x: (srcBox.x - cr.x) / Math.max(1e-4, cr.w),
            y: (srcBox.y - cr.y) / Math.max(1e-4, cr.h),
            w: srcBox.w / Math.max(1e-4, cr.w),
            h: srcBox.h / Math.max(1e-4, cr.h),
          };
          const res = refineEdge(uploadedImgEl, dec.binaryCanvas, contentBox, edge, 2048);
          if (!res) return false;
          // Trim to what is selected
          let x0 = res.w,
            y0 = res.h,
            x1 = -1,
            y1 = -1;
          for (let y = 0; y < res.h; y++)
            for (let x = 0; x < res.w; x++)
              if (res.alpha[y * res.w + x] > 2) {
                if (x < x0) x0 = x;
                if (x > x1) x1 = x;
                if (y < y0) y0 = y;
                if (y > y1) y1 = y;
              }
          if (x1 < x0) return false;
          const cw = x1 - x0 + 1;
          const chh = y1 - y0 + 1;
          const cropped = new Uint8Array(cw * chh);
          for (let y = 0; y < chh; y++)
            cropped.set(res.alpha.subarray((y0 + y) * res.w + x0, (y0 + y) * res.w + x0 + cw), y * cw);
          const disp = Math.min(1, (cr.w * STAGE_W) / Math.max(1, res.w / res.box.w));
          const { maskDataUrl } = registerAlphaMask(cw, chh, cropped, disp);
          base = {
            url: maskDataUrl,
            box: toStage({
              x: res.box.x + (x0 / res.w) * res.box.w,
              y: res.box.y + (y0 / res.h) * res.box.h,
              w: (cw / res.w) * res.box.w,
              h: (chh / res.h) * res.box.h,
            }),
          };
        } finally {
          studio.edgeRefining = false;
        }
      }
      const id = obj.id;
      studio.sceneObjects = studio.sceneObjects.map((o) =>
        o.id === id
          ? {
              ...o,
              edge: edge ?? undefined,
              edgeSourceMaskDataUrl: edge ? srcUrl : undefined,
              edgeSourceBox: edge ? { ...srcBox } : undefined,
              baseMaskDataUrl: base.url,
              baseBox: { ...base.box },
              maskDataUrl: base.url,
              box: { ...base.box },
            }
          : o,
      );
      studio.maskVersion += 1;
      const cur = studio.sceneObjects.find((o) => o.id === id);
      // Grow / Feather / Invert apply on top of the refined edge
      if (cur && ((cur.maskExpand ?? 0) !== 0 || (cur.maskFeather ?? 0) !== 0 || cur.maskInverted)) {
        await applyMaskRefineToSelected({});
      }
      if (label) studio.pushSnapshot(label);
      return true;
    };

    studio.refineSelectedMask = (patch, label) => applyMaskRefineToSelected(patch, label);
    studio.invertSelectedMask = () => {
      if (!selectedObj) {
        studio.showToast('Click an object first to invert its selection', 'info', 1800);
        return;
      }
      void applyMaskRefineToSelected({ inverted: !Boolean(selectedObj.maskInverted) }, 'Invert Mask');
    };

    studio.exportSelectedCutout = () => {
      if (!uploadedImgEl || !selectedObj) {
        studio.showToast('Click an object first to export a transparent cutout', 'info', 1800);
        return;
      }
      const decoded = getMaskLookup(selectedObj);
      if (!decoded) return;
      const res = buildNativeCutoutPng(uploadedImgEl, selectedObj, decoded, studio.contentRect, true);
      const stem = (studio.documentName ?? 'vibegraph')
        .replace(/\.(vibegraph|png|jpe?g|webp|gif|bmp|avif)$/i, '')
        .trim();
      void saveFile(
        `${stem || 'vibegraph'}-${selectedObj.shortLabel.toLowerCase().replace(/\s+/g, '-')}-cutout.png`,
        res.dataUrl,
      )
        .then((saved) => {
          if (saved) studio.showToast('Exported ' + saved, 'success', 2000);
        })
        .catch((e) => studio.showToast('Export failed: ' + String(e), 'error'));
    };

    studio.liftSelectedAsLayer = () => {
      if (!uploadedImgEl || !selectedObj) {
        studio.showToast('Click an object first to lift it as a layer', 'info', 1800);
        return;
      }
      const decoded = getMaskLookup(selectedObj);
      if (!decoded) return;
      const cr = studio.contentRect;
      const bounds = {
        x: Math.max(0, Math.min(1, (selectedObj.box.x - cr.x) / Math.max(1e-4, cr.w))),
        y: Math.max(0, Math.min(1, (selectedObj.box.y - cr.y) / Math.max(1e-4, cr.h))),
        w: Math.max(0.02, Math.min(1, selectedObj.box.w / Math.max(1e-4, cr.w))),
        h: Math.max(0.02, Math.min(1, selectedObj.box.h / Math.max(1e-4, cr.h))),
      };
      const res = buildNativeCutoutPng(uploadedImgEl, selectedObj, decoded, studio.contentRect, false);
      studio.addLayer(
        {
          name: `${selectedObj.shortLabel} Cutout`,
          kind: 'cutout',
          imageUrl: res.dataUrl,
          maskDataUrl: null,
          maskEnabled: false,
          bounds,
          transform: defaultLayerTransform(),
          visible: true,
          opacity: 100,
          blendMode: 'source-over',
        },
        `Lift ${selectedObj.shortLabel}`,
      );
      studio.showToast(`Lifted ${selectedObj.shortLabel} to Layer Stack`, 'success', 2000);
    };

    // Magic Grab, Rotate with AI, Harmonize: see lib/grab/grabActions.ts
    installGrabActions({
      source: () => uploadedImgEl,
      selected: () => selectedObj,
      movableLayer: () => activeMovableLayer,
      maskOf: (obj) => getMaskLookup(obj),
      layerImage: (url) => layerImgCache.get(url),
      prime: async (urls, stale) => {
        const fresh = urls.filter((url) => !layerImgCache.has(url));
        const images = await Promise.all(fresh.map((url) => loadImage(url)));
        if (!stale()) fresh.forEach((url, i) => layerImgCache.set(url, images[i]));
      },
      busy: () => isRunningInpaint,
      setBusy: (on) => (isRunningInpaint = on),
      setAiState: (st) => (studio.grabAiState = st),
    });

    /**
     * Spot Healing: fills the selected mask from its surroundings
     * (content-aware fill, offline), at full resolution around the painted spot. All heals
     * go into one "Spot Heal" layer, so repeated heals build on each other.
     */
    studio.healMaskedArea = async () => {
      if (!uploadedImgEl || isRunningInpaint) return;
      const target = studio.selectedObject;
      const maskCanvas = target && maskStageCanvas(target, STAGE_W, STAGE_H);
      if (!target || !maskCanvas) {
        studio.showToast('Paint over the spot with the mask brush (M) first', 'info', 2000);
        return;
      }
      const cr = studio.contentRect;
      const cx0 = cr.x * STAGE_W;
      const cy0 = cr.y * STAGE_H;
      const cw = Math.max(1, cr.w * STAGE_W);
      const ch = Math.max(1, cr.h * STAGE_H);
      const md = maskCanvas.getContext('2d')!.getImageData(0, 0, STAGE_W, STAGE_H).data;
      let bx0 = STAGE_W,
        by0 = STAGE_H,
        bx1 = -1,
        by1 = -1;
      for (let y = Math.max(0, Math.floor(cy0)); y < Math.min(STAGE_H, Math.ceil(cy0 + ch)); y++) {
        for (let x = Math.max(0, Math.floor(cx0)); x < Math.min(STAGE_W, Math.ceil(cx0 + cw)); x++) {
          if (md[(y * STAGE_W + x) * 4 + 3] > 10) {
            if (x < bx0) bx0 = x;
            if (x > bx1) bx1 = x;
            if (y < by0) by0 = y;
            if (y > by1) by1 = y;
          }
        }
      }
      if (bx1 < 0) {
        studio.showToast('The mask is outside the photo', 'info', 2000);
        return;
      }
      const natW = uploadedImgEl.naturalWidth || uploadedImgEl.width;
      const natH = uploadedImgEl.naturalHeight || uploadedImgEl.height;
      const kx = natW / cw;
      const ky = natH / ch;
      // Work on the painted area plus a margin of surrounding texture to copy from
      const pad = Math.max(24, Math.round(Math.max((bx1 - bx0 + 1) * kx, (by1 - by0 + 1) * ky) * 0.75));
      const nx0 = Math.max(0, Math.floor((bx0 - cx0) * kx) - pad);
      const ny0 = Math.max(0, Math.floor((by0 - cy0) * ky) - pad);
      const nx1 = Math.min(natW, Math.ceil((bx1 + 1 - cx0) * kx) + pad);
      const ny1 = Math.min(natH, Math.ceil((by1 + 1 - cy0) * ky) + pad);
      const rw = Math.max(1, nx1 - nx0);
      const rh = Math.max(1, ny1 - ny0);
      const ps = Math.min(1, 1200 / Math.max(rw, rh));
      const pw = Math.max(8, Math.round(rw * ps));
      const ph = Math.max(8, Math.round(rh * ps));

      const prevHeal = [...studio.layers].reverse().find((l) => l.kind === 'inpaint' && l.name === 'Spot Heal');
      const prevImg = prevHeal ? (layerImgCache.get(prevHeal.imageUrl) ?? null) : null;

      const srcC = document.createElement('canvas');
      srcC.width = pw;
      srcC.height = ph;
      const sctx = srcC.getContext('2d', { willReadFrequently: true })!;
      sctx.drawImage(uploadedImgEl, nx0, ny0, rw, rh, 0, 0, pw, ph);
      if (prevImg) {
        const lx = prevImg.width / natW;
        const ly = prevImg.height / natH;
        sctx.drawImage(prevImg, nx0 * lx, ny0 * ly, rw * lx, rh * ly, 0, 0, pw, ph);
      }
      const rgba = sctx.getImageData(0, 0, pw, ph).data;
      const rgb = new Uint8Array(pw * ph * 3);
      for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
        rgb[j] = rgba[i];
        rgb[j + 1] = rgba[i + 1];
        rgb[j + 2] = rgba[i + 2];
      }
      const mC = document.createElement('canvas');
      mC.width = pw;
      mC.height = ph;
      const mctx = mC.getContext('2d', { willReadFrequently: true })!;
      mctx.drawImage(maskCanvas, cx0 + nx0 / kx, cy0 + ny0 / ky, rw / kx, rh / ky, 0, 0, pw, ph);
      const mData = mctx.getImageData(0, 0, pw, ph).data;
      const maskBytes = new Uint8Array(pw * ph);
      for (let i = 0; i < maskBytes.length; i++) maskBytes[i] = mData[i * 4 + 3] > 10 ? 255 : 0;

      isRunningInpaint = true;
      try {
        const source = studio.uploadedImageUrl;
        const version = studio.maskVersion;
        const filled = await contentAwareFill(rgb, maskBytes, pw, ph);
        if (studio.uploadedImageUrl !== source || version !== studio.maskVersion) return;
        const soft = refineAlphaBuffer(maskBytes, pw, ph, 2, 2, false);
        const patch = document.createElement('canvas');
        patch.width = pw;
        patch.height = ph;
        const pctx = patch.getContext('2d')!;
        const pImg = pctx.createImageData(pw, ph);
        for (let i = 0, j = 0; i < pImg.data.length; i += 4, j += 3) {
          pImg.data[i] = filled[j];
          pImg.data[i + 1] = filled[j + 1];
          pImg.data[i + 2] = filled[j + 2];
          pImg.data[i + 3] = Math.min(soft[i >> 2], mData[i + 3]);
        }
        pctx.putImageData(pImg, 0, 0);

        // Full-frame, mostly transparent layer (PNG keeps that small), capped at 4096 px
        const ls = Math.min(1, 4096 / Math.max(natW, natH));
        const layer = document.createElement('canvas');
        layer.width = Math.max(1, Math.round(natW * ls));
        layer.height = Math.max(1, Math.round(natH * ls));
        const lctx = layer.getContext('2d')!;
        if (prevImg) lctx.drawImage(prevImg, 0, 0, layer.width, layer.height);
        lctx.imageSmoothingQuality = 'high';
        lctx.drawImage(patch, nx0 * ls, ny0 * ls, rw * ls, rh * ls);
        const url = layer.toDataURL('image/png');
        if (prevHeal) {
          studio.updateLayer(prevHeal.id, { imageUrl: url });
          studio.pushSnapshot('Spot Heal');
        } else {
          studio.addLayer(
            {
              name: 'Spot Heal',
              kind: 'inpaint',
              imageUrl: url,
              maskDataUrl: null,
              maskEnabled: false,
              visible: true,
              opacity: 100,
              blendMode: 'source-over',
            },
            'Spot Heal',
          );
        }
        releaseMask(target.id);
        studio.showToast('Spot healed', 'success', 1400);
      } catch (err) {
        console.warn('[Spot Heal] failed:', err);
        studio.showToast('Spot healing failed', 'error', 2200);
      } finally {
        isRunningInpaint = false;
      }
    };

    studio.runOfflineRemoveSelected = async () => {
      if (!uploadedImgEl || !selectedObj || isRunningInpaint) {
        if (!selectedObj) studio.showToast('Click an object first to remove it offline', 'info', 1800);
        return;
      }
      const decoded = getMaskLookup(selectedObj);
      if (!decoded) return;
      isRunningInpaint = true;
      studio.showToast(`Removing ${selectedObj.shortLabel} offline (PatchMatch)…`, 'info', 6000);
      try {
        const res = await runContentAwareRemove({
          sourceImg: uploadedImgEl,
          obj: selectedObj,
          decoded,
          contentRect: studio.contentRect,
        });
        if (!res) return;
        studio.addLayer(
          {
            name: `Remove ${selectedObj.shortLabel}`,
            kind: 'inpaint',
            imageUrl: res.imageDataUrl,
            maskDataUrl: res.maskDataUrl,
            maskEnabled: Boolean(res.maskDataUrl),
            visible: true,
            opacity: 100,
            blendMode: 'source-over',
          },
          `Offline Remove ${selectedObj.shortLabel}`,
        );
        studio.showToast(`Removed ${selectedObj.shortLabel} cleanly (non-destructive layer)`, 'success', 2200);
      } catch (err) {
        studio.showToast(`Offline remove failed: ${err instanceof Error ? err.message : String(err)}`, 'error', 2800);
      } finally {
        isRunningInpaint = false;
      }
    };

    studio.getCleanImageDataUrl = (mime = 'image/png', quality = 0.94) => {
      if (!studio.hasImage || !mainCanvas) return '';
      renderPipeline();
      const src = editedCanvas ?? mainCanvas;
      const cr = studio.contentRect;
      const sx = Math.round(cr.x * STAGE_W);
      const sy = Math.round(cr.y * STAGE_H);
      const sw = Math.max(16, Math.round(cr.w * STAGE_W));
      const sh = Math.max(16, Math.round(cr.h * STAGE_H));
      const out = document.createElement('canvas');
      out.width = sw;
      out.height = sh;
      out.getContext('2d')!.drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);
      return out.toDataURL(mime, quality);
    };

    studio.runAutoTone = () => {
      const h = studio.histogram;
      if (!h) return;
      studio.adjustments = autoToneAdjustments(studio.adjustments, h);
      studio.pushSnapshot('Auto Tone');
      studio.showToast('Auto Tone applied from live histogram', 'success', 1600);
    };

    studio.cycleSelectedGranularity = () => {
      if (!selectedObj?.samCandidates || selectedObj.samCandidates.length <= 1) return;
      const cur = selectedObj.samCandidateIndex ?? 0;
      const next = (cur + 1) % selectedObj.samCandidates.length;
      setSelectedCandidateLevel(next);
    };

    const unsubSam = edgeTam.onStatus((ev) => {
      studio.samStatus = ev.phase;
      studio.samMessage = ev.message;
      if (typeof ev.progress === 'number') studio.samProgress = ev.progress;
      if (ev.device) studio.samDevice = ev.device;
    });

    renderPipeline();
    return () => {
      studio.grabJob?.cancel();
      unsubSam();
      clearHoverPreview();
    };
  });

  // Colour samplers / Info panel (canvas/samplers.svelte.ts)
  studio.readEditedPixel = (u, v) => {
    if (!editedCanvas || !studio.hasImage) return null;
    const cr = studio.contentRect;
    const geo = currentViewGeometry();
    const sx = (cr.x + u * cr.w) * STAGE_W;
    const sy = (cr.y + v * cr.h) * STAGE_H;
    const [dx, dy] = geo.identity ? [sx, sy] : geo.toDisplay(sx, sy);
    const x = Math.round(dx),
      y = Math.round(dy);
    if (x < 1 || y < 1 || x >= STAGE_W - 1 || y >= STAGE_H - 1) return null;
    const d = editedCanvas.getContext('2d', { willReadFrequently: true })!.getImageData(x - 1, y - 1, 3, 3).data;
    let r = 0,
      g = 0,
      b = 0;
    for (let i = 0; i < 36; i += 4) {
      r += d[i];
      g += d[i + 1];
      b += d[i + 2];
    }
    return [Math.round(r / 9), Math.round(g / 9), Math.round(b / 9)];
  };

  function sampleColorAt(clientX: number, clientY: number, copyHex = false) {
    if (!editedCanvas || !mainCanvas) return;
    const rect = mainCanvas.getBoundingClientRect();
    const px = Math.max(0, Math.min(STAGE_W - 1, Math.floor(((clientX - rect.left) / rect.width) * STAGE_W)));
    const py = Math.max(0, Math.min(STAGE_H - 1, Math.floor(((clientY - rect.top) / rect.height) * STAGE_H)));
    const pixel = editedCanvas.getContext('2d', { willReadFrequently: true })!.getImageData(px, py, 1, 1).data;
    const r = pixel[0];
    const g = pixel[1];
    const b = pixel[2];
    const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
    const [h, s, l] = rgbToHsl(r, g, b);
    studio.sampledColor = { hex, r, g, b, h, s, l, x: px, y: py };
    if (copyHex) {
      navigator.clipboard?.writeText(hex).catch(() => {});
      studio.showToast(`Copied ${hex} (RGB ${r}, ${g}, ${b})`, 'success', 1800);
    }
  }

  function clientToNormCoords(clientX: number, clientY: number): { nx: number; ny: number } | null {
    if (!mainCanvas) return null;
    const rect = mainCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const nx = (clientX - rect.left) / rect.width;
    const ny = (clientY - rect.top) / rect.height;
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
    // the screen shows the photo after lens / rotate / flip: go back to where that point is on the photo
    const g = currentViewGeometry();
    if (g.identity) return { nx, ny };
    const p = g.toSource(nx * STAGE_W, ny * STAGE_H);
    return p ? { nx: p[0] / STAGE_W, ny: p[1] / STAGE_H } : null;
  }

  /** Pointer position in image content space, clamped to the image (for drag boxes). */
  function clientToContentClamped(clientX: number, clientY: number): [number, number] | null {
    if (!mainCanvas) return null;
    const rect = mainCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const cr = studio.contentRect;
    let sx = (clientX - rect.left) / rect.width;
    let sy = (clientY - rect.top) / rect.height;
    const g = currentViewGeometry();
    const p = g.identity ? null : g.toSource(sx * STAGE_W, sy * STAGE_H);
    if (p) {
      sx = p[0] / STAGE_W;
      sy = p[1] / STAGE_H;
    }
    const nx = (sx - cr.x) / Math.max(1e-4, cr.w);
    const ny = (sy - cr.y) / Math.max(1e-4, cr.h);
    return [Math.max(0, Math.min(1, nx)), Math.max(0, Math.min(1, ny))];
  }

  function stageToContentCoords(nx: number, ny: number): [number, number] | null {
    const cr = studio.contentRect;
    if (nx < cr.x || nx > cr.x + cr.w || ny < cr.y || ny > cr.y + cr.h) return null;
    return [
      Math.max(0, Math.min(1, (nx - cr.x) / Math.max(1e-4, cr.w))),
      Math.max(0, Math.min(1, (ny - cr.y) / Math.max(1e-4, cr.h))),
    ];
  }

  const GRANULARITY_LABELS = ['Part', 'Object', 'Whole'] as const;

  async function applyMaskRefineToSelected(
    patch: { expandPx?: number; featherPx?: number; inverted?: boolean },
    snapshotLabel?: string,
  ) {
    const obj = selectedObj;
    if (!obj || !obj.maskDataUrl) return;

    const baseUrl = obj.baseMaskDataUrl ?? obj.maskDataUrl;
    const baseBox = obj.baseBox ?? obj.box;
    const nextExpand = patch.expandPx ?? obj.maskExpand ?? 0;
    const nextFeather = patch.featherPx ?? obj.maskFeather ?? 0;
    const nextInverted = patch.inverted ?? obj.maskInverted ?? false;

    const baseDecoded = getMaskLookup({ ...obj, maskDataUrl: baseUrl }) ?? (await decodeSegmentationMask(baseUrl));
    if (!baseDecoded) return;

    let nextMaskUrl = baseUrl;
    let nextBox = { ...baseBox };

    if (Math.abs(nextExpand) >= 0.25 || nextFeather >= 0.25 || nextInverted) {
      // Work at the base mask's own resolution (full-detail masks stay sharp), within limits
      const crw = Math.max(1e-4, studio.contentRect.w);
      const crh = Math.max(1e-4, studio.contentRect.h);
      const nativeDim = Math.max(
        baseDecoded.width / Math.max(1e-4, baseBox.w / crw),
        baseDecoded.height / Math.max(1e-4, baseBox.h / crh),
      );
      const refined = buildRefinedObjectMask(
        baseDecoded,
        baseBox,
        studio.contentRect,
        { expandPx: nextExpand, featherPx: nextFeather, inverted: nextInverted },
        Math.round(Math.min(1600, Math.max(512, nativeDim))),
      );
      if (!refined) {
        studio.showToast('Mask shrank completely — reduce Contract amount', 'info', 1600);
        return;
      }
      nextMaskUrl = refined.maskDataUrl;
      nextBox = refined.box;
    }

    const targetId = obj.id;
    studio.sceneObjects = studio.sceneObjects.map((o) =>
      o.id === targetId
        ? {
            ...o,
            baseMaskDataUrl: baseUrl,
            baseBox: { ...baseBox },
            maskDataUrl: nextMaskUrl,
            box: nextBox,
            maskExpand: nextExpand,
            maskFeather: nextFeather,
            maskInverted: nextInverted,
          }
        : o,
    );
    studio.maskVersion += 1;
    if (snapshotLabel) {
      studio.pushSnapshot(snapshotLabel);
      studio.showToast(
        nextInverted ? `Inverted mask (${obj.shortLabel})` : `${snapshotLabel} applied`,
        'success',
        1400,
      );
    }
  }

  /** Swaps a draft Tab alternative for its edge-refined version once the worker has it. */
  async function refineCandidateEdges(objId: string, index: number, draft: EdgeTamMaskOption) {
    const r = draft.refine;
    if (!r) return;
    const c = await edgeTam.refineCandidate(r.imageId, r.requestId, r.index);
    if (!c || activeImageId !== r.imageId) return;
    const obj = studio.sceneObjects.find((o) => o.id === objId);
    if (!obj?.samCandidates || obj.samCandidates[index]?.maskDataUrl !== draft.maskDataUrl) return;
    const cr = studio.contentRect;
    const { maskDataUrl } = registerAlphaMask(c.width, c.height, c.alpha, c.displayScale);
    const refined: EdgeTamMaskOption = {
      maskDataUrl,
      box: { x: cr.x + c.nx * cr.w, y: cr.y + c.ny * cr.h, w: c.nw * cr.w, h: c.nh * cr.h },
      pixelCount: c.pixelCount,
      iou: c.iou,
    };
    // Only replace the shown mask if the user hasn't moved on or edited it meanwhile
    const showing =
      obj.samCandidateIndex === index &&
      obj.maskDataUrl === draft.maskDataUrl &&
      !obj.maskExpand &&
      !obj.maskFeather &&
      !obj.maskInverted;
    studio.sceneObjects = studio.sceneObjects.map((o) =>
      o.id === objId
        ? {
            ...o,
            samCandidates: o.samCandidates!.map((opt, k) => (k === index ? refined : opt)),
            ...(showing
              ? {
                  box: { ...refined.box },
                  baseBox: { ...refined.box },
                  maskDataUrl,
                  baseMaskDataUrl: maskDataUrl,
                }
              : {}),
          }
        : o,
    );
    studio.maskVersion += 1;
  }

  function setSelectedCandidateLevel(index: number) {
    if (!selectedObj?.samCandidates || !selectedObj.samCandidates[index]) return;
    const chosen = selectedObj.samCandidates[index];
    const targetId = selectedObj.id;
    studio.sceneObjects = studio.sceneObjects.map((o) =>
      o.id === targetId
        ? {
            ...o,
            box: { ...chosen.box },
            baseBox: { ...chosen.box },
            maskDataUrl: chosen.maskDataUrl,
            baseMaskDataUrl: chosen.maskDataUrl,
            penPaths: undefined,
            maskExpand: 0,
            maskFeather: 0,
            maskInverted: false,
            samCandidateIndex: index,
          }
        : o,
    );
    studio.maskVersion += 1;
    if (chosen.refine) void refineCandidateEdges(targetId, index, chosen);
    const lbl = GRANULARITY_LABELS[index] ?? `Level ${index + 1}`;
    studio.showToast(`${selectedObj.shortLabel} → ${lbl} mask`, 'info', 1100);
  }

  function scheduleSamHoverPreview(pt: [number, number]) {
    if (!studio.samHoverPreview || studio.samStatus !== 'ready' || !activeImageId) return;
    const imgId = activeImageId;
    const seq = ++hoverSeq;
    if (hoverDebounceTimer) clearTimeout(hoverDebounceTimer);
    hoverDebounceTimer = setTimeout(async () => {
      if (seq !== hoverSeq || hoverInFlight || activeImageId !== imgId) return;
      hoverInFlight = true;
      try {
        const res = await edgeTam.decodePoints(imgId, [{ x: pt[0], y: pt[1], label: 1 }], true);
        if (seq !== hoverSeq || activeImageId !== imgId || !res || res.candidates.length === 0) return;
        const best = res.candidates[res.bestIndex] ?? res.candidates[0];
        const cr = studio.contentRect;
        hoverPreview = {
          canvas: buildHoverCanvas(best.width, best.height, best.alpha),
          box: {
            x: cr.x + best.nx * cr.w,
            y: cr.y + best.ny * cr.h,
            w: best.nw * cr.w,
            h: best.nh * cr.h,
          },
        };
      } finally {
        hoverInFlight = false;
      }
    }, 85);
  }

  /** Click (a point) or drag (a box) in Click Select. Shift adds to the selection, Alt cuts from it. */
  // AI selection (finds split-off pieces of what you clicked): see lib/selection/aiSelection.ts
  function aiCompleteSelection(objId: string, imgId: string, clicked: EdgeTamMaskCandidate) {
    return runAiSelection({ source: () => uploadedImgEl, imageId: () => activeImageId }, objId, imgId, clicked);
  }

  async function handleSamClick(prompt: [number, number] | EdgeTamBox, mode: 'select' | 'add' | 'exclude' | 'new') {
    const pt = Array.isArray(prompt) ? prompt : null;
    const boxPrompt = Array.isArray(prompt) ? null : prompt;
    if (!activeImageId || !studio.uploadedImageUrl) return;
    clearHoverPreview();
    const imgId = activeImageId;
    const seq = ++samClickSeq;
    const targetObj = selectedObj;

    studio.isSegmenting = true;
    try {
      if (!edgeTam.isReadyFor(imgId)) {
        studio.showToast('Preparing EdgeTAM for 1-click selection…', 'info', 2600);
        const ok = await edgeTam.encodeImage(imgId, studio.uploadedImageUrl);
        if (!ok || seq !== samClickSeq || activeImageId !== imgId) {
          if (!ok) {
            studio.showToast('EdgeTAM could not start — check your connection and try again', 'error', 2800);
          }
          return;
        }
      }

      let isRefine = Boolean(targetObj) && (mode === 'add' || mode === 'exclude');

      // Send the selection as it is now, so a drifting multi-point answer can be caught
      let base: EdgeTamBaseMask | undefined;
      if (isRefine && targetObj && !targetObj.maskInverted) {
        const dec = getMaskLookup(targetObj);
        const crNow = studio.contentRect;
        if (dec && crNow.w > 0 && crNow.h > 0) {
          base = {
            nx: (targetObj.box.x - crNow.x) / crNow.w,
            ny: (targetObj.box.y - crNow.y) / crNow.h,
            nw: targetObj.box.w / crNow.w,
            nh: targetObj.box.h / crNow.h,
            width: dec.width,
            height: dec.height,
            alpha: dec.alpha,
          };
        }
      }

      // A box can only be added/cut against a mask we can read; otherwise it starts a new selection
      if (boxPrompt && isRefine && !base) isRefine = false;

      const prevPts = isRefine && targetObj?.samPoints ? targetObj.samPoints : [];
      let points: EdgeTamPoint[];
      let samBox: EdgeTamBox | undefined;
      let res;
      if (pt) {
        const newPt: EdgeTamPoint = { x: pt[0], y: pt[1], label: mode === 'exclude' ? 0 : 1 };
        points = isRefine ? [...prevPts, newPt] : [newPt];
        samBox = isRefine ? targetObj?.samBox : undefined;
        res = await edgeTam.decodePoints(imgId, points, false, isRefine ? base : undefined, { box: samBox });
      } else {
        // After a Shift/Alt-drag the clicks and box no longer describe the mask, so later
        // refinements build on the mask itself rather than re-asking the old prompts
        points = [];
        samBox = isRefine ? undefined : boxPrompt!;
        res = await edgeTam.decodePoints(imgId, [], false, isRefine ? base : undefined, {
          box: boxPrompt!,
          boxOp: isRefine ? (mode === 'exclude' ? 'exclude' : 'add') : undefined,
        });
      }
      if (seq !== samClickSeq || activeImageId !== imgId) return;

      if (!res || res.candidates.length === 0) {
        studio.showToast(
          pt ? 'No object found at that point — try clicking inside the part' : 'No object found in that box',
          'info',
          1800,
        );
        return;
      }

      const cr = studio.contentRect;
      const samCandidates: EdgeTamMaskOption[] = res.candidates.map((c, i) => {
        const { maskDataUrl } = registerAlphaMask(c.width, c.height, c.alpha, c.displayScale);
        return {
          refine: c.draft ? { imageId: imgId, requestId: res.requestId, index: i } : undefined,
          maskDataUrl,
          box: {
            x: cr.x + c.nx * cr.w,
            y: cr.y + c.ny * cr.h,
            w: c.nw * cr.w,
            h: c.nh * cr.h,
          },
          pixelCount: c.pixelCount,
          iou: c.iou,
        };
      });

      const bestIdx = Math.max(0, Math.min(samCandidates.length - 1, res.bestIndex));
      const chosen = samCandidates[bestIdx];

      if (studio.selectOp === 'intersect' && targetObj && !isRefine) {
        const { w, h } = maskDims();
        const mask = objectMask({ ...targetObj, ...chosen }, w, h, true);
        if (mask) commitSelection(mask, 'intersect', 'Object');
        return;
      }
      // A plain click replaces a selection nothing was done to; an edited one stays
      const shouldReplaceUnedited =
        mode === 'select' && Boolean(targetObj) && isDisposable(targetObj!) && !hasLocalEdits(targetObj!.localEdit);

      if ((isRefine || shouldReplaceUnedited) && targetObj) {
        studio.sceneObjects = studio.sceneObjects.map((o) =>
          o.id === targetObj.id
            ? {
                ...o,
                // A new click is a new thing: drop the old name until the AI names it again
                ...(isRefine
                  ? {}
                  : { label: 'Object', shortLabel: 'Object', category: 'subject' as const, wornClothing: undefined }),
                // The selection changed: an old Refine Edge result no longer applies
                edge: undefined,
                edgeSourceMaskDataUrl: undefined,
                edgeSourceBox: undefined,
                // ...nor do saved pen anchors
                penPaths: undefined,
                box: { ...chosen.box },
                baseBox: { ...chosen.box },
                maskDataUrl: chosen.maskDataUrl,
                baseMaskDataUrl: chosen.maskDataUrl,
                maskExpand: 0,
                maskFeather: 0,
                maskInverted: false,
                samPoints: points,
                samBox: samBox ? { ...samBox } : undefined,
                samCandidates,
                samCandidateIndex: bestIdx,
              }
            : o,
        );
        studio.maskVersion += 1;
        studio.clickAction = 'select';
        studio.pushSnapshot(
          isRefine ? `${mode === 'exclude' ? 'Exclude' : 'Add'} on ${targetObj.shortLabel}` : 'Select object',
        );
        studio.showToast(
          isRefine
            ? mode === 'exclude'
              ? `Excluded part from ${targetObj.shortLabel}`
              : `Added part to ${targetObj.shortLabel}`
            : `Selected — Shift+Click add · Alt+Click exclude · Tab size`,
          'success',
          1600,
        );
        if (!isRefine && pt) void aiCompleteSelection(targetObj.id, imgId, res.candidates[bestIdx]);
        if (!isRefine && uploadedImgEl) {
          const dec = getMaskLookup({ ...targetObj, maskDataUrl: chosen.maskDataUrl });
          if (dec) {
            void autoLabelClickedObject(uploadedImgEl, targetObj.id, chosen.box, dec, cr);
          }
        }
      } else {
        const idx = objectCounter++;
        const label = `Object ${idx}`;
        const newObj: SceneObject = {
          id: `sam-${Date.now()}-${idx}`,
          label,
          shortLabel: label,
          category: 'subject',
          box: { ...chosen.box },
          baseBox: { ...chosen.box },
          maskDataUrl: chosen.maskDataUrl,
          baseMaskDataUrl: chosen.maskDataUrl,
          maskExpand: 0,
          maskFeather: 0,
          maskInverted: false,
          samPoints: points,
          samBox: samBox ? { ...samBox } : undefined,
          samCandidates,
          samCandidateIndex: bestIdx,
          shape: 'rect',
          localEdit: defaultObjectEdit(),
        };
        studio.sceneObjects = [...studio.sceneObjects, newObj];
        studio.maskVersion += 1;
        studio.clickAction = 'select';
        studio.pushSnapshot(`Select ${label}`);
        if (pt) void aiCompleteSelection(newObj.id, imgId, res.candidates[bestIdx]);
        void studio.selectObjectAndStreamUI?.(newObj.id);
        studio.showToast(`${label} masked — Tab cycles Part/Object/Whole · Alt+Click excludes`, 'success', 2000);
        if (uploadedImgEl) {
          const dec = getMaskLookup(newObj);
          if (dec) {
            void autoLabelClickedObject(uploadedImgEl, newObj.id, chosen.box, dec, cr);
          }
        }
      }
    } finally {
      if (seq === samClickSeq) {
        studio.isSegmenting = false;
      }
    }
  }

  function clampPan(nextX: number, nextY: number): [number, number] {
    if (!pasteboardEl || !mainCanvas) return [nextX, nextY];
    const vw = pasteboardEl.clientWidth;
    const vh = pasteboardEl.clientHeight;
    const photoW = mainCanvas.offsetWidth * studio.contentRect.w * studio.zoom;
    const photoH = mainCanvas.offsetHeight * studio.contentRect.h * studio.zoom;
    const keepX = Math.min(80, photoW * 0.5);
    const keepY = Math.min(80, photoH * 0.5);
    const maxX = Math.max(0, (vw + photoW) / 2 - keepX);
    const maxY = Math.max(0, (vh + photoH) / 2 - keepY);
    return [Math.max(-maxX, Math.min(maxX, nextX)), Math.max(-maxY, Math.min(maxY, nextY))];
  }

  function startPan(e: PointerEvent) {
    e.preventDefault();
    isPanning = true;
    panStart = { x: e.clientX, y: e.clientY, panX: studio.panX, panY: studio.panY };
  }

  function onStagePointerDown(e: PointerEvent) {
    if (studio.activeTool === 'hand' || e.button === 1) {
      startPan(e);
      return;
    }
    if (studio.activeTool === 'eyedropper') {
      if (e.shiftKey) {
        // Shift: pin a colour sampler (Info panel, F8)
        const r = mainCanvas?.getBoundingClientRect();
        const c = r
          ? displayToContent([
              [((e.clientX - r.left) / r.width) * STAGE_W, ((e.clientY - r.top) / r.height) * STAGE_H],
            ])[0]
          : null;
        if (c) addSampler(c[0], c[1]);
        return;
      }
      sampleColorAt(e.clientX, e.clientY, true);
      return;
    }
    if (studio.activeTool === 'select' && studio.showObjectOverlay) {
      const coords = clientToNormCoords(e.clientX, e.clientY);
      if (coords) {
        const pt = stageToContentCoords(coords.nx, coords.ny);
        if (!pt) return;

        // Decided on release: a click is a point, a drag is a box
        let mode: 'select' | 'add' | 'exclude' | 'new' = studio.clickAction;
        if (mode === 'select' && studio.selectOp === 'add') mode = 'add';
        if (mode === 'select' && studio.selectOp === 'subtract') mode = 'exclude';
        if (e.button === 2 || e.altKey) {
          mode = 'exclude';
        } else if (e.shiftKey) {
          mode = 'add';
        }
        if ((mode === 'add' || mode === 'exclude') && !selectedObj) {
          mode = 'select';
        }
        if (e.button === 2) {
          void handleSamClick(pt, mode);
          return;
        }
        selectPress = { clientX: e.clientX, clientY: e.clientY, start: pt, mode, dragging: false };
        try {
          // Keep receiving move/up events if the drag leaves the image
          (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
        } catch {
          /* pointer already released */
        }
      }
    }
  }

  function onStagePointerMove(e: PointerEvent) {
    if (isPanning) return;
    if (selectPress) {
      if (
        !selectPress.dragging &&
        Math.hypot(e.clientX - selectPress.clientX, e.clientY - selectPress.clientY) >= BOX_DRAG_START_PX
      ) {
        selectPress.dragging = true;
        clearHoverPreview();
      }
      if (selectPress.dragging) {
        const cur = clientToContentClamped(e.clientX, e.clientY);
        if (cur) dragBox = { x0: selectPress.start[0], y0: selectPress.start[1], x1: cur[0], y1: cur[1] };
      }
      return;
    }
    if (studio.activeTool === 'eyedropper') {
      sampleColorAt(e.clientX, e.clientY, false);
      return;
    }
    if (studio.activeTool === 'select' && studio.showObjectOverlay) {
      const coords = clientToNormCoords(e.clientX, e.clientY);
      if (coords) {
        const pt = stageToContentCoords(coords.nx, coords.ny);
        if (pt) {
          scheduleSamHoverPreview(pt);
        } else {
          clearHoverPreview();
        }
      } else {
        clearHoverPreview();
      }
    }
  }

  function onStagePointerUp() {
    const press = selectPress;
    if (!press) return;
    selectPress = null;
    const box = dragBox;
    dragBox = null;
    if (press.dragging && box) {
      // Ignore slivers: a box narrower than ~6 screen px either way is treated as a click
      const rect = mainCanvas?.getBoundingClientRect();
      const cr = studio.contentRect;
      const wPx = Math.abs(box.x1 - box.x0) * cr.w * (rect?.width ?? 0);
      const hPx = Math.abs(box.y1 - box.y0) * cr.h * (rect?.height ?? 0);
      if (wPx >= 6 && hPx >= 6) {
        void handleSamClick(
          {
            x0: Math.min(box.x0, box.x1),
            y0: Math.min(box.y0, box.y1),
            x1: Math.max(box.x0, box.x1),
            y1: Math.max(box.y0, box.y1),
          },
          press.mode,
        );
        return;
      }
    }
    void handleSamClick(press.start, press.mode);
  }

  function cancelSelectPress() {
    selectPress = null;
    dragBox = null;
  }

  function startCropDrag(mode: CropDragMode, e: PointerEvent) {
    e.stopPropagation();
    cropDragMode = mode;
    cropStart = {
      clientX: e.clientX,
      clientY: e.clientY,
      x: studio.transform.x,
      y: studio.transform.y,
      w: studio.transform.w,
      h: studio.transform.h,
    };
  }

  function updateCropDrag(clientX: number, clientY: number) {
    if (!cropDragMode || !mainCanvas) return;
    const rect = mainCanvas.getBoundingClientRect();
    const cr = studio.backdropId === 'original' ? studio.contentRect : { x: 0, y: 0, w: 1, h: 1 };
    const dx = (clientX - cropStart.clientX) / Math.max(1, rect.width * cr.w);
    const dy = (clientY - cropStart.clientY) / Math.max(1, rect.height * cr.h);
    const minSize = 0.14;

    if (cropDragMode === 'move') {
      studio.transform.x = Math.max(0, Math.min(1 - cropStart.w, cropStart.x + dx));
      studio.transform.y = Math.max(0, Math.min(1 - cropStart.h, cropStart.y + dy));
      return;
    }

    let { x, y, w, h } = cropStart;
    if (cropDragMode === 'se') {
      w = Math.max(minSize, Math.min(1 - x, w + dx));
      h = Math.max(minSize, Math.min(1 - y, h + dy));
    } else if (cropDragMode === 'sw') {
      const nextX = Math.max(0, Math.min(x + w - minSize, x + dx));
      w = x + w - nextX;
      x = nextX;
      h = Math.max(minSize, Math.min(1 - y, h + dy));
    } else if (cropDragMode === 'ne') {
      const nextY = Math.max(0, Math.min(y + h - minSize, y + dy));
      h = y + h - nextY;
      y = nextY;
      w = Math.max(minSize, Math.min(1 - x, w + dx));
    } else if (cropDragMode === 'nw') {
      const nextX = Math.max(0, Math.min(x + w - minSize, x + dx));
      const nextY = Math.max(0, Math.min(y + h - minSize, y + dy));
      w = x + w - nextX;
      h = y + h - nextY;
      x = nextX;
      y = nextY;
    }
    studio.transform.x = x;
    studio.transform.y = y;
    studio.transform.w = w;
    studio.transform.h = h;
    studio.transform.aspect = 'free';
  }

  type SurfaceMove = {
    layer: StudioLayer;
    start: [number, number];
    offset?: [number, number];
    project?: Awaited<ReturnType<typeof prepareProjection>>;
    frame?: number;
  };
  let surfaceMove: SurfaceMove | null = null;
  let inkPreview = $state.raw<{ id: string; canvas: HTMLCanvasElement } | null>(null);

  function photoPoint(e: PointerEvent): [number, number] {
    const rect = mainCanvas!.getBoundingClientRect();
    const cr = studio.backdropId === 'original' ? studio.contentRect : { x: 0, y: 0, w: 1, h: 1 };
    return [((e.clientX - rect.left) / rect.width - cr.x) / cr.w, ((e.clientY - rect.top) / rect.height - cr.y) / cr.h];
  }

  function previewInk(drag: SurfaceMove) {
    if (!drag.project || !drag.offset || drag.frame !== undefined) return;
    drag.frame = requestAnimationFrame(() => {
      drag.frame = undefined;
      if (drag !== surfaceMove || !drag.project || !drag.offset) return;
      inkPreview = { id: drag.layer.id, canvas: drag.project(drag.offset).canvas };
    });
  }

  function finishInk(commit: boolean) {
    const drag = surfaceMove;
    surfaceMove = null;
    if (!drag) return;
    if (drag.frame !== undefined) cancelAnimationFrame(drag.frame);
    if (!commit || !drag.offset || !studio.layers.includes(drag.layer)) {
      inkPreview = null;
      return;
    }
    const last = inkPreview;
    void reapplySurfaceTextLayer(drag.layer.id, undefined, { offset: drag.offset })
      .catch(() => studio.showToast('Could not project the artwork', 'error'))
      .finally(() => {
        if (inkPreview === last) inkPreview = null;
      });
  }

  function startLayerDrag(mode: LayerDragMode, e: PointerEvent) {
    if (!activeGizmoRect || !mainCanvas) return;
    e.stopPropagation();
    e.preventDefault();
    const rect = mainCanvas.getBoundingClientRect();
    const layer = activeGizmoRect.layer;
    if (mode === 'move' && layer.surfaceText && studio.uploadedImageUrl) {
      const drag: SurfaceMove = { layer, start: photoPoint(e) };
      surfaceMove = drag;
      void prepareProjection({ ...layer.surfaceText, sourceImageUrl: studio.uploadedImageUrl }, 850)
        .then((project) => {
          if (surfaceMove === drag) {
            drag.project = project;
            previewInk(drag);
          }
        })
        .catch(() => {
          /* The full resolution projection still runs on drop. */
        });
      return;
    }
    const centerClientX = rect.left + activeGizmoRect.cxNorm * rect.width;
    const centerClientY = rect.top + activeGizmoRect.cyNorm * rect.height;
    const t = activeGizmoRect.transform;
    layerDragMode = mode;
    layerDragStart = {
      clientX: e.clientX,
      clientY: e.clientY,
      centerClientX,
      centerClientY,
      startDist: Math.max(12, Math.hypot(e.clientX - centerClientX, e.clientY - centerClientY)),
      startAngle: Math.atan2(e.clientY - centerClientY, e.clientX - centerClientX),
      tx: t.x,
      ty: t.y,
      scaleX: t.scaleX,
      scaleY: t.scaleY,
      rotation: t.rotation,
    };
  }

  function updateLayerDrag(e: PointerEvent) {
    if (!layerDragMode || !activeGizmoRect || !mainCanvas) return;
    const rect = mainCanvas.getBoundingClientRect();
    const cr = studio.contentRect;
    const contentW = Math.max(20, rect.width * cr.w);
    const contentH = Math.max(20, rect.height * cr.h);
    const layer = activeGizmoRect.layer;
    const cur = layer.transform ?? defaultLayerTransform();

    if (layerDragMode === 'move') {
      const dx = (e.clientX - layerDragStart.clientX) / contentW;
      const dy = (e.clientY - layerDragStart.clientY) / contentH;
      const next: LayerTransform = {
        ...cur,
        x: Math.max(-1.2, Math.min(1.2, layerDragStart.tx + dx)),
        y: Math.max(-1.2, Math.min(1.2, layerDragStart.ty + dy)),
      };
      // snap the layer's box to guides, the photo and other layers (Ctrl: don't snap)
      const aspect = studio.imageDimensions.width / Math.max(1, studio.imageDimensions.height);
      const [sx, sy] = snapBox(layerBox({ ...layer, transform: next }, aspect), { skip: [layer.id], off: e.ctrlKey });
      next.x += sx;
      next.y += sy;
      studio.updateLayer(layer.id, { transform: next });
      return;
    }

    if (layerDragMode === 'rotate') {
      const curAngle = Math.atan2(e.clientY - layerDragStart.centerClientY, e.clientX - layerDragStart.centerClientX);
      let deg = layerDragStart.rotation + ((curAngle - layerDragStart.startAngle) * 180) / Math.PI;
      if (e.shiftKey) deg = Math.round(deg / 15) * 15;
      while (deg > 180) deg -= 360;
      while (deg < -180) deg += 360;
      studio.updateLayer(layer.id, { transform: { ...cur, rotation: Math.round(deg) } });
      return;
    }

    // Corner scale (aspect-locked by default, Shift for independent X/Y stretch)
    const curDist = Math.max(
      8,
      Math.hypot(e.clientX - layerDragStart.centerClientX, e.clientY - layerDragStart.centerClientY),
    );
    const ratio = curDist / layerDragStart.startDist;
    const nextSX = Math.max(0.15, Math.min(4, Number((layerDragStart.scaleX * ratio).toFixed(3))));
    const nextSY = Math.max(0.15, Math.min(4, Number((layerDragStart.scaleY * ratio).toFixed(3))));
    studio.updateLayer(layer.id, {
      transform: { ...cur, scaleX: nextSX, scaleY: nextSY },
    });
  }

  function updateSplitPos(clientX: number) {
    if (!mainCanvas) return;
    const rect = mainCanvas.getBoundingClientRect();
    studio.splitPos = Math.max(0.05, Math.min(0.95, (clientX - rect.left) / rect.width));
  }

  function onWheelZoom(e: WheelEvent) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    studio.zoom = Math.max(0.25, Math.min(MAX_ZOOM, Number((studio.zoom * factor).toFixed(2))));
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === 'Escape') finishInk(false);
    if (e.key === 'Escape' && selectPress) cancelSelectPress();
    const on = e.shiftKey || e.altKey;
    if (on !== showClickPins) showClickPins = on;
  }}
  onkeyup={(e) => {
    const on = e.shiftKey || e.altKey;
    if (on !== showClickPins) showClickPins = on;
  }}
  onblur={() => {
    showClickPins = false;
    finishInk(false);
  }}
  onpointercancel={() => finishInk(false)}
  onpointermove={(e) => {
    if (isPanning) {
      const [cx, cy] = clampPan(panStart.panX + (e.clientX - panStart.x), panStart.panY + (e.clientY - panStart.y));
      studio.panX = cx;
      studio.panY = cy;
      return;
    }
    if (isDraggingSplit) updateSplitPos(e.clientX);
    if (cropDragMode) updateCropDrag(e.clientX, e.clientY);
    if (surfaceMove && mainCanvas && surfaceMove.layer.surfaceText) {
      surfaceMove.offset = movedOffset(surfaceMove.layer.surfaceText, surfaceMove.start, photoPoint(e));
      previewInk(surfaceMove);
      return;
    }
    if (layerDragMode) updateLayerDrag(e);
    if (surfaceCornerDrag && mainCanvas) {
      const rect = mainCanvas.getBoundingClientRect();
      const cr = studio.backdropId === 'original' ? studio.contentRect : { x: 0, y: 0, w: 1, h: 1 };
      const u = Math.max(0.01, Math.min(0.99, ((e.clientX - rect.left) / rect.width - cr.x) / Math.max(1e-4, cr.w)));
      const v = Math.max(0.01, Math.min(0.99, ((e.clientY - rect.top) / rect.height - cr.y) / Math.max(1e-4, cr.h)));
      const quad: SurfaceQuad = { ...surfaceCornerDrag.quad, [surfaceCornerDrag.corner]: [u, v] };
      if (validSurface(quad)) surfaceCornerDrag = { ...surfaceCornerDrag, quad };
    }
  }}
  onpointerup={() => {
    finishInk(true);
    isDraggingSplit = false;
    isPanning = false;
    if (surfaceCornerDrag) {
      const done = surfaceCornerDrag;
      surfaceCornerDrag = null;
      void reapplySurfaceTextLayer(done.layerId, done.quad);
    }
    if (cropDragMode) {
      cropDragMode = null;
      studio.pushSnapshot('Crop');
    }
    if (layerDragMode) {
      const layer = activeMovableLayer;
      const name = layer?.name ?? 'Layer';
      layerDragMode = null;
      clearSnapLines();
      // Dropped close to where it came from: snap back into place
      const snapped = layer?.grabbed && layer.transform ? snapHome(layer.transform) : null;
      if (layer && snapped) {
        studio.updateLayer(layer.id, { transform: snapped });
        studio.showToast(layer.occluderUrl ? 'Snapped back on' : 'Snapped back into place', 'success', 1200);
      }
      if (layer?.shape) studio.settleShapeLayer(layer.id);
      if (layer?.surfaceText) {
        void reapplySurfaceTextLayer(layer.id);
      } else {
        studio.pushSnapshot(`Transform ${name}`);
      }
    }
  }}
/>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  data-editor-canvas
  bind:this={pasteboardEl}
  bind:clientWidth={pasteboardW}
  bind:clientHeight={pasteboardH}
  role="region"
  aria-label="Photo editing canvas"
  onwheel={(e) => {
    onWheelZoom(e);
    const [cx, cy] = clampPan(studio.panX, studio.panY);
    studio.panX = cx;
    studio.panY = cy;
  }}
  onmousedown={(e) => {
    if (e.button === 1) e.preventDefault();
  }}
  onpointerdown={(e) => {
    if (studio.hasImage && (e.button === 1 || (studio.activeTool === 'hand' && e.target === e.currentTarget))) {
      startPan(e);
    }
  }}
  class="relative flex-1 min-h-0 bg-[#111113] flex items-center justify-center p-6 pt-12 pb-22 overflow-hidden select-none {isPanning
    ? 'cursor-grabbing'
    : ''}"
>
  {#if !studio.hasImage}
    <div class="flex flex-col items-center gap-2 text-center">
      <div class="text-xl font-normal tracking-tight text-white/65">Drop to vibe</div>
      <button
        type="button"
        onclick={() => studio.openFilePicker?.()}
        class="text-xs text-[#6f6f79]/80 transition-colors hover:text-[#c8c8d2] cursor-pointer"
      >
        or open photo or project
      </button>
    </div>
  {/if}

  {#if studio.hasImage && studio.showRulers}
    <Rulers />
  {/if}

  <div
    role="presentation"
    onpointerdown={onStagePointerDown}
    onpointermove={onStagePointerMove}
    onpointerup={onStagePointerUp}
    onpointercancel={cancelSelectPress}
    oncontextmenu={(e) => {
      if (studio.activeTool === 'select' && studio.showObjectOverlay) e.preventDefault();
    }}
    onpointerleave={() => {
      studio.hoveredObjectId = null;
      clearHoverPreview();
    }}
    class="relative {studio.hasImage ? 'block' : 'hidden'} shrink-0 {studio.backdropId !== 'original'
      ? 'overflow-hidden shadow-[0_14px_48px_rgba(0,0,0,0.75)] ring-1 ring-[#2e2e2e] canvas-checker'
      : ''} {isPanning
      ? 'cursor-grabbing'
      : studio.activeTool === 'hand'
        ? 'cursor-grab active:cursor-grabbing'
        : studio.activeTool === 'eyedropper' || (studio.activeTool === 'select' && studio.showObjectOverlay)
          ? 'cursor-crosshair'
          : studio.showObjectOverlay && hoveredObj
            ? 'cursor-pointer'
            : ''}"
    style="width: {stageCssWidth}px; transform: translate3d({studio.panX + stageAt.dx}px, {studio.panY +
      stageAt.dy}px, 0) scale({studio.zoom}); transform-origin: center; will-change: transform;"
  >
    {#if studio.backdropId === 'original'}
      {@const rot90 = Math.abs(studio.transform.rotation90) % 180 === 90}
      {@const rotRect = (() => {
        if (!rot90) return studio.contentRect;
        const dw = Math.max(1, studio.imageDimensions.height);
        const dh = Math.max(1, studio.imageDimensions.width);
        const k = Math.min(STAGE_W / dw, STAGE_H / dh);
        const rw = (dw * k) / STAGE_W;
        const rh = (dh * k) / STAGE_H;
        return { x: (1 - rw) / 2, y: (1 - rh) / 2, w: rw, h: rh };
      })()}
      {@const showCroppedFrame = studio.activeTool !== 'crop' && !studio.peekOriginal}
      {@const fx = showCroppedFrame ? rotRect.x + studio.transform.x * rotRect.w : rotRect.x}
      {@const fy = showCroppedFrame ? rotRect.y + studio.transform.y * rotRect.h : rotRect.y}
      {@const fw = showCroppedFrame ? studio.transform.w * rotRect.w : rotRect.w}
      {@const fh = showCroppedFrame ? studio.transform.h * rotRect.h : rotRect.h}
      <div
        class="pointer-events-none absolute canvas-checker ring-1 ring-white/10 shadow-[0_12px_40px_rgba(0,0,0,0.65)]"
        style="left: {fx * 100}%; top: {fy * 100}%; width: {fw * 100}%; height: {fh * 100}%;"
      ></div>
      <div
        class="pointer-events-none absolute z-20 overflow-hidden"
        style="left: {fx * 100}%; top: {fy * 100}%; width: {fw * 100}%; height: {fh * 100}%;"
      >
        <AiScanOverlay
          active={aiCursor.run !== null ||
            studio.isRunningModel ||
            studio.isSegmenting ||
            studio.isStreamingUI ||
            studio.aiTurns.find((t) => t.id === studio.aiTurnId)?.status === 'thinking' ||
            studio.aiTurns.find((t) => t.id === studio.aiTurnId)?.status === 'streaming'}
        />
      </div>
    {/if}

    <canvas
      bind:this={mainCanvas}
      data-main-canvas
      width={STAGE_W}
      height={STAGE_H}
      class="relative block w-full h-auto {sharp.visible && sharp.covers(seen) ? 'opacity-0' : ''}"
    ></canvas>
    <!-- The same picture at screen resolution, as soon as it is ready. The preview below still takes the clicks -->
    <canvas
      {@attach (c) => {
        sharp.screen = c;
        return () => (sharp.screen = null);
      }}
      data-sharp={sharp.visible ? sharp.width : undefined}
      class="pointer-events-none absolute {sharp.visible ? '' : 'invisible'}"
      style={sharp.style}
      aria-hidden="true"
    ></canvas>

    {#if studio.activeTool === 'retouch' && !studio.peekOriginal}
      <RetouchOverlay />
    {/if}
    {#if studio.activeTool === 'text' && !studio.peekOriginal}
      <TextOverlay />
    {/if}
    {#if studio.grabJob && mainCanvas}
      <GrabPreview job={studio.grabJob} source={mainCanvas} />
    {:else if studio.activeTool === 'select' && studio.selectShape !== 'ai' && studio.showObjectOverlay && !studio.peekOriginal && !studio.edgeRefineOpen}
      {#if studio.selectShape === 'brush'}
        <MaskBrushOverlay />
      {:else if studio.selectShape === 'linear' || studio.selectShape === 'radial'}
        <GradientMaskOverlay />
      {:else}
        <SelectShapeOverlay />
      {/if}
    {/if}
    {#if (studio.activeTool === 'gradient' || studio.activeTool === 'bucket') && !studio.peekOriginal}
      <FillToolOverlay />
    {/if}
    {#if studio.activeTool === 'transform' && studio.activeLayer && !studio.peekOriginal}
      {#key studio.activeLayerId}
        <FreeTransformOverlay />
      {/key}
    {/if}
    {#if studio.activeTool === 'puppet' && puppet.active && studio.hasImage && !studio.peekOriginal}
      <PuppetWarpOverlay />
    {/if}
    {#if studio.activeTool === 'paint' && studio.hasImage && !studio.peekOriginal}
      <PaintOverlay />
    {/if}
    {#if studio.activeTool === 'historyBrush' && studio.hasImage && !studio.peekOriginal}
      <HistoryBrushOverlay />
    {/if}
    {#if studio.hasImage && !studio.peekOriginal}
      <SamplersOverlay />
    {/if}
    {#if perspectiveCrop.active && studio.activeTool === 'crop' && studio.hasImage}
      <PerspectiveCropOverlay />
    {/if}
    {#if colorRange.open && studio.hasImage && !studio.peekOriginal}
      <ColorRangeOverlay />
    {/if}
    {#if (studio.activeTool === 'shape' || studio.activeTool === 'pen') && !studio.peekOriginal}
      <ShapeOverlay />
    {/if}
    {#if showMaskPoints}
      <MaskPointsOverlay />
    {/if}
    {#if studio.activeTool === 'liquify' && !studio.peekOriginal}
      <LiquifyOverlay />
    {/if}
    {#if studio.hasImage && !studio.peekOriginal && ((studio.showGuides && studio.guides.length) || studio.snapLines.length)}
      <GuidesOverlay />
    {/if}
    {#if studio.activeEffectTool && studio.activeTool !== 'retouch' && !studio.peekOriginal}
      <EffectHandles />
    {/if}
    {#if studio.lensGrid && studio.hasImage && !studio.peekOriginal}
      {@const g = studio.contentRect}
      <!-- Lens Corrections straightening grid -->
      <svg
        viewBox="0 0 {STAGE_W} {STAGE_H}"
        class="pointer-events-none absolute inset-0 z-[15] h-full w-full"
        aria-hidden="true"
      >
        {#each Array.from({ length: 11 }, (_, i) => (i + 1) / 12) as t (t)}
          <line
            x1={(g.x + t * g.w) * STAGE_W}
            y1={g.y * STAGE_H}
            x2={(g.x + t * g.w) * STAGE_W}
            y2={(g.y + g.h) * STAGE_H}
            stroke="rgba(255,255,255,{t === 0.5 ? 0.55 : 0.28})"
            stroke-width="1"
            vector-effect="non-scaling-stroke"
          />
        {/each}
        {#each Array.from({ length: 7 }, (_, i) => (i + 1) / 8) as t (t)}
          <line
            x1={g.x * STAGE_W}
            y1={(g.y + t * g.h) * STAGE_H}
            x2={(g.x + g.w) * STAGE_W}
            y2={(g.y + t * g.h) * STAGE_H}
            stroke="rgba(255,255,255,{t === 0.5 ? 0.55 : 0.28})"
            stroke-width="1"
            vector-effect="non-scaling-stroke"
          />
        {/each}
      </svg>
    {/if}

    <!-- Selection outlines -->
    <canvas
      bind:this={overlayCanvas}
      width={STAGE_W}
      height={STAGE_H}
      class="absolute inset-0 w-full h-full pointer-events-none z-10"
    ></canvas>

    {#if studio.edgeRefineOpen && selectedObj && !studio.peekOriginal}
      {#key selectedObj.id}
        <EdgeRefineOverlay obj={selectedObj} />
      {/key}
    {/if}
    <!-- Corners of text on a surface -->
    {#if studio.activeTool === 'move' && activeMovableLayer?.surfaceText && !studio.peekOriginal}
      {@const stLayer = activeMovableLayer}
      {@const q = surfaceCornerDrag?.layerId === stLayer.id ? surfaceCornerDrag.quad : stLayer.surfaceText!.quad}
      {@const cr = studio.backdropId === 'original' ? studio.contentRect : { x: 0, y: 0, w: 1, h: 1 }}
      {@const toPct = ([u, v]: [number, number]) => [(cr.x + u * cr.w) * 100, (cr.y + v * cr.h) * 100]}
      {@const pTL = toPct(q.tl)}
      {@const pTR = toPct(q.tr)}
      {@const pBR = toPct(q.br)}
      {@const pBL = toPct(q.bl)}
      <svg
        class="pointer-events-none absolute inset-0 z-30 h-full w-full"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <polygon
          points="{pTL[0]},{pTL[1]} {pTR[0]},{pTR[1]} {pBR[0]},{pBR[1]} {pBL[0]},{pBL[1]}"
          fill="rgba(38, 128, 235, 0.08)"
          stroke="#3b8ff5"
          stroke-width="0.25"
          stroke-dasharray="1 0.8"
        />
        {#each [1 / 3, 2 / 3] as t}
          {#each [[pTL, pTR, pBL, pBR], [pTL, pBL, pTR, pBR]] as [a, b, c, d]}
            <line
              x1={a[0] * (1 - t) + b[0] * t}
              y1={a[1] * (1 - t) + b[1] * t}
              x2={c[0] * (1 - t) + d[0] * t}
              y2={c[1] * (1 - t) + d[1] * t}
              stroke="white"
              opacity=".65"
              vector-effect="non-scaling-stroke"
            />
          {/each}
        {/each}
      </svg>
      {#each [['tl', pTL], ['tr', pTR], ['br', pBR], ['bl', pBL]] as const as [corner, pt] (corner)}
        <button
          type="button"
          aria-label="Perspective corner {corner}"
          title="Drag corner to adjust 3D perspective"
          onpointerdown={(e) => {
            e.stopPropagation();
            surfaceCornerDrag = { layerId: stLayer.id, corner, quad: { ...q } };
          }}
          class="absolute z-30 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border-2 border-white bg-[#2680eb] shadow cursor-grab active:cursor-grabbing"
          style="left: {pt[0]}%; top: {pt[1]}%;"
        ></button>
      {/each}
    {/if}

    <!-- Move, scale and rotate handles -->
    {#if studio.activeTool === 'move' && activeGizmoRect && !studio.peekOriginal}
      <div
        role="presentation"
        onpointerdown={(e) => startLayerDrag('move', e)}
        class="absolute border-[1.5px] border-[#38bdf8] shadow-[0_0_0_1px_rgba(0,0,0,0.65)] cursor-move z-20"
        style="left: {activeGizmoRect.leftPct}%; top: {activeGizmoRect.topPct}%; width: {activeGizmoRect.widthPct}%; height: {activeGizmoRect.heightPct}%; transform: rotate({activeGizmoRect.rotation}deg); transform-origin: center;"
      >
        {#if layerDragMode && layerDragMode !== 'move'}
          <span
            class="pointer-events-none absolute -bottom-7 left-1/2 bg-black/80 px-1.5 py-0.5 font-mono text-[10px] text-white whitespace-nowrap"
            style="transform: translateX(-50%) rotate({-activeGizmoRect.rotation}deg);"
          >
            {layerDragMode === 'rotate'
              ? `${Math.round(activeGizmoRect.rotation)}°`
              : `${Math.round(activeGizmoRect.transform.scaleX * 100)}%`}
          </span>
        {/if}
        <!-- Rotation handle -->
        <div class="absolute -top-6 left-1/2 -translate-x-1/2 flex flex-col items-center">
          <button
            type="button"
            aria-label="Rotate grabbed subject"
            title="Drag to rotate (Shift snaps 15°)"
            onpointerdown={(e) => startLayerDrag('rotate', e)}
            class="h-3.5 w-3.5 rounded-full border-2 border-white bg-[#2680eb] shadow cursor-grab active:cursor-grabbing"
          ></button>
          <div class="h-2.5 w-[1.5px] bg-[#38bdf8]"></div>
        </div>

        {#if !activeMovableLayer?.surfaceText}
          <button
            type="button"
            aria-label="Scale top left"
            onpointerdown={(e) => startLayerDrag('nw', e)}
            class="absolute -top-1.5 -left-1.5 h-3 w-3 rounded-none border border-[#121212] bg-white shadow cursor-nwse-resize"
          ></button>
          <button
            type="button"
            aria-label="Scale top right"
            onpointerdown={(e) => startLayerDrag('ne', e)}
            class="absolute -top-1.5 -right-1.5 h-3 w-3 rounded-none border border-[#121212] bg-white shadow cursor-nesw-resize"
          ></button>
          <button
            type="button"
            aria-label="Scale bottom left"
            onpointerdown={(e) => startLayerDrag('sw', e)}
            class="absolute -bottom-1.5 -left-1.5 h-3 w-3 rounded-none border border-[#121212] bg-white shadow cursor-nesw-resize"
          ></button>
          <button
            type="button"
            aria-label="Scale bottom right"
            onpointerdown={(e) => startLayerDrag('se', e)}
            class="absolute -bottom-1.5 -right-1.5 h-3 w-3 rounded-none border border-[#121212] bg-white shadow cursor-nwse-resize"
          ></button>
        {/if}
      </div>
    {/if}

    <!-- Crop box -->
    {#if studio.activeTool === 'crop'}
      {@const cr = studio.backdropId === 'original' ? studio.contentRect : { x: 0, y: 0, w: 1, h: 1 }}
      <div
        class="pointer-events-none absolute overflow-hidden z-10"
        style="left: {cr.x * 100}%; top: {cr.y * 100}%; width: {cr.w * 100}%; height: {cr.h * 100}%;"
      >
        <div
          role="presentation"
          onpointerdown={(e) => startCropDrag('move', e)}
          class="pointer-events-auto absolute border border-white/90 shadow-[0_0_0_9999px_rgba(12,12,12,0.68)] cursor-move"
          style="left: {studio.transform.x * 100}%; top: {studio.transform.y * 100}%; width: {studio.transform.w *
            100}%; height: {studio.transform.h * 100}%;"
        >
          <div class="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3">
            {#each Array(9) as _}
              <div class="border border-white/25"></div>
            {/each}
          </div>
          <button
            type="button"
            aria-label="Resize top left"
            onpointerdown={(e) => startCropDrag('nw', e)}
            class="absolute -top-0.5 -left-0.5 h-3.5 w-3.5 border-t-[3px] border-l-[3px] border-white cursor-nwse-resize"
          ></button>
          <button
            type="button"
            aria-label="Resize top right"
            onpointerdown={(e) => startCropDrag('ne', e)}
            class="absolute -top-0.5 -right-0.5 h-3.5 w-3.5 border-t-[3px] border-r-[3px] border-white cursor-nesw-resize"
          ></button>
          <button
            type="button"
            aria-label="Resize bottom left"
            onpointerdown={(e) => startCropDrag('sw', e)}
            class="absolute -bottom-0.5 -left-0.5 h-3.5 w-3.5 border-b-[3px] border-l-[3px] border-white cursor-nesw-resize"
          ></button>
          <button
            type="button"
            aria-label="Resize bottom right"
            onpointerdown={(e) => startCropDrag('se', e)}
            class="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 border-b-[3px] border-r-[3px] border-white cursor-nwse-resize"
          ></button>
        </div>
      </div>
    {/if}

    {#if studio.splitEnabled && !studio.peekOriginal}
      <div
        role="slider"
        tabindex="0"
        aria-label="Before and after split divider"
        aria-valuemin={5}
        aria-valuemax={95}
        aria-valuenow={Math.round(studio.splitPos * 100)}
        onpointerdown={(e) => {
          e.stopPropagation();
          isDraggingSplit = true;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        class="absolute top-0 bottom-0 w-px bg-white/90 shadow-[0_0_6px_rgba(0,0,0,0.8)] cursor-ew-resize z-20"
        style="left: {studio.splitPos * 100}%;"
      >
        <div
          class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-6 h-6 rounded-full bg-[#232323] border border-white/80 text-white flex items-center justify-center text-[10px] font-bold shadow"
        >
          ↔
        </div>
        <span
          class="absolute top-2 right-2 rounded-none bg-[#181818]/85 border border-[#3a3a3a] px-1.5 py-0.5 text-[10px] font-medium text-[#d8d8d8] whitespace-nowrap"
        >
          Original
        </span>
        <span
          class="absolute top-2 left-2 rounded-none bg-[#181818]/85 border border-[#2680eb]/60 px-1.5 py-0.5 text-[10px] font-medium text-[#8ec2ff] whitespace-nowrap"
        >
          Edited
        </span>
      </div>
    {/if}
  </div>

  {#if studio.peekOriginal}
    <div
      class="absolute top-3 left-3 rounded-none bg-[#232323]/95 border border-[#444444] px-2.5 py-1 text-[11px] font-medium text-white shadow"
    >
      Original Preview
    </div>
  {/if}

  {#if studio.activeTool === 'eyedropper' && studio.sampledColor}
    <div
      class="absolute top-3 right-3 flex items-center gap-2.5 rounded-none border border-[#3c3c3c] bg-[#232323]/95 px-2.5 py-1.5 shadow-xl"
    >
      <div
        class="h-6 w-6 rounded-none border border-white/25 shrink-0"
        style="background: {studio.sampledColor.hex};"
      ></div>
      <div class="font-mono text-[10px] leading-tight">
        <div class="text-white font-semibold">{studio.sampledColor.hex}</div>
        <div class="text-[#9a9a9a]">
          RGB {studio.sampledColor.r},{studio.sampledColor.g},{studio.sampledColor.b} · HSL {studio.sampledColor.h}° {studio
            .sampledColor.s}% {studio.sampledColor.l}%
        </div>
      </div>
    </div>
  {/if}

  {#if studio.toastMessage}
    <div
      class="absolute bottom-22 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 rounded-none border px-3 py-1 text-[11px] shadow-xl whitespace-nowrap {studio.toastTone ===
      'error'
        ? 'border-red-500/50 bg-[#2d1a1a] text-red-200'
        : studio.toastTone === 'success'
          ? 'border-[#2680eb]/50 bg-[#1e2633] text-[#c7e0ff]'
          : 'border-[#404040] bg-[#252525] text-[#e5e5e5]'}"
    >
      <span
        class="h-1.5 w-1.5 rounded-full {studio.toastTone === 'error'
          ? 'bg-red-400'
          : studio.toastTone === 'success'
            ? 'bg-[#3b8ff5]'
            : 'bg-[#9a9a9a] animate-pulse'}"
      ></span>
      <span>{studio.toastMessage}</span>
    </div>
  {/if}
</div>
