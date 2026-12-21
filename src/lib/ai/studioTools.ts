import { photoToScreen, traceSurface } from './traceSurface';
import { saveFile } from '../io/saveFile';
import { editMaskPoints, pathCoverage } from '../selection/maskPoints';
import { editorCommand, editorManifest } from './editorCommands';
import { filmstrip } from '../batch/filmstrip.svelte';
import { gradientFill } from './gradient';
import { movedOffset } from '../text/surfaceMotion';
import { reviewSelectedMask } from './maskReview';
import { planPen, acceptsPen, combinePen } from './penSelection';
import { selectPanel } from './panelMask';
import { candidateContainsPoint, pickBestCandidate } from './maskCandidates';
/**
 * The tools the agent can use, and the state it sees. Each tool does what a person could do in the app
 * and reports what came of it.
 */
import {
  defaultLayerTransform,
  studio,
  type BlendMode,
  type CropTransformState,
  type StudioLayer,
  type ToneControlKey,
} from '../studio.svelte';
import { describeToolsForPrompt, getFilterDef, type ToolTarget } from '../effects/filters';
import { adjustmentLayer, fillColor } from './editTools';
import { layerScope } from '../layers/layerScope.svelte';
import {
  SMART_FILTERS,
  addLayerEffect,
  addSmartFilter,
  canFilter,
  layerEffect,
  layerTone,
  removeSmartFilter,
  setLayerTone,
  setSmartFilter,
  type SmartFilterKind,
} from '../layers/smartObjects';
import { aiCursor, availableControl } from './aiCursor.svelte';
import { executeModelPass, nanoBananaRaw } from './imageModels';
import { editLayerPixels, removePhotoBackground } from './layerPixels';
export { isolatedPreview } from './layerPixels';
import { copyObject } from './copyObject';
import { addObject, removeObject } from './objectEdits';
import { aiErrorText } from './aiError';
import { readBox } from './maskFrame';
import { insideOutline, locateSurfaceQuadWithVision, locateTargetWithVision } from './visionLocate';
import {
  commitSelection,
  objectMask,
  maskDims,
  selectionMaskUrl,
  maskToUrl,
  type ContentMask,
} from '../selection/classicSelect';
import type { SelectOp } from '../selection/maskMath';
import {
  activateMask,
  adjustmentCount,
  combineMasks,
  commitGradient,
  deleteMask,
  duplicateMask,
  maskAdjustment,
  maskGradient,
  saveMask,
  setMaskAdjustment,
} from '../selection/masks';
import { addAiMask } from '../local/aiMasks';
import { LOCAL_SLIDERS, type LocalAdj } from '../local/localAdjustments';
import { colorGuardedAddAtPoints, denoiseNeuralMask } from '../selection/smartMaskRefine';
import {
  applyPathsToSceneObject,
  cutBezierHoleFromSceneObject,
  maskToBezierPaths,
  objectPenPaths,
  savedPenPaths,
} from '../selection/maskToPenPath';
import { segmentPoint, splitSegment, type PathNode, type SubPath } from '../layers/shapes';
import { runMaskTool, snapMaskToEdges } from './maskTools';
import { reapplySurfaceTextLayer, renderSurfaceTextLayer, type SurfaceQuad } from '../text/surfaceText';
import { TEXT_STYLES } from '../text/textLayers';
import { streamBuiltinConsole, streamProgram } from './panels';
import { suppressAiAutoApplyForNextRun } from '../openui/aiApply';
import { saveAsPsd } from '../io/psd';
import type { BuiltinConsoleId } from '../openui/library';
import type { EdgeTamMaskCandidate } from '../selection/edgeTam';

export interface ToolExecContext {
  signal: { aborted: boolean };
  thought: string;
  checkpointId?: string;
  batchIds?: string[];
  panelTint?: string;
  deferPanelReview?: boolean;
}

export interface ToolExecResult {
  ok: boolean;
  summary: string;
  /** Which controls to show afterwards. */
  focusHint?: 'layer' | 'mask' | 'photo' | 'export' | 'panel' | 'none';
  /** The whole photo's light and colour were changed. */
  mutatedGlobalPhoto?: boolean;
  /** The layer made or changed. */
  layerId?: string;
}

const VALID_TONE_KEYS = new Set<ToneControlKey>([
  'exposure',
  'contrast',
  'highlights',
  'shadows',
  'whites',
  'blacks',
  'warmth',
  'tint',
  'vibrance',
  'saturation',
  'hue',
  'sharpen',
  'clarity',
  'dehaze',
  'denoise',
  'blur',
  'vignette',
  'grain',
  'fade',
]);

const VALID_BLEND_MODES = new Set<BlendMode>([
  'source-over',
  'dissolve',
  'darken',
  'multiply',
  'color-burn',
  'linear-burn',
  'darker-color',
  'lighten',
  'screen',
  'color-dodge',
  'lighter',
  'lighter-color',
  'overlay',
  'soft-light',
  'hard-light',
  'vivid-light',
  'linear-light',
  'pin-light',
  'hard-mix',
  'difference',
  'exclusion',
  'subtract',
  'divide',
  'hue',
  'saturation',
  'color',
  'luminosity',
]);

const VALID_SMART_FILTERS = new Set<SmartFilterKind>(SMART_FILTERS.map((f) => f.kind));

/** What the agent is told about the document. */
export function captureStudioState() {
  const nonZeroAdjustments: Record<string, number> = {};
  for (const [k, v] of Object.entries(studio.adjustments)) {
    if (typeof v === 'number' && v !== 0) nonZeroAdjustments[k] = v;
  }

  const sel = studio.selectedObject;
  const activeLayer = studio.activeLayer;

  return {
    hasImage: studio.hasImage,
    openUI: Array.from(document.querySelectorAll<HTMLInputElement>('input[type="range"][data-ai-control]'))
      .filter((el) => availableControl(el) && /^(tone|obj|layer):/.test(el.dataset.aiControl ?? ''))
      .slice(0, 32)
      .map((el) => ({
        id: el.dataset.aiControl,
        value: el.valueAsNumber,
        min: Number(el.min),
        max: Number(el.max),
      })),
    historySteps: studio.history.map(({ id, label }) => ({ id, label })).slice(-12),
    historyIndex: studio.activeHistoryIndex,
    activeTextId: studio.activeTextId,
    batch: {
      source: filmstrip.activeId,
      destinations: filmstrip.selected.filter((id) => id !== filmstrip.activeId),
      groups: filmstrip.syncGroups,
    },
    imageDimensions: { ...studio.imageDimensions },
    activeLayerId: activeLayer?.id ?? null,
    layerInHand: layerScope.layer ? { id: layerScope.layer.id, name: layerScope.layer.name } : null,
    layers: [...studio.layers].reverse().map((l) => ({
      id: l.id,
      name: l.name,
      kind: l.kind,
      fill: l.fill,
      styleEffects: l.style ? Object.keys(l.style) : [],
      shape: l.shape?.geom,
      shapeKind: l.shape?.kind,
      clip: l.clip,
      groupId: l.groupId,
      bounds: l.bounds,
      grabbed: !!l.grabbed,
      placement: l.transform
        ? {
            x: l.transform.x,
            y: l.transform.y,
            scaleX: l.transform.scaleX,
            scaleY: l.transform.scaleY,
            rotation: l.transform.rotation,
          }
        : undefined,
      perspective: l.surfaceText?.quad,
      wrap: l.surfaceText?.wrap,
      visible: l.visible,
      opacity: l.opacity,
      blendMode: l.blendMode,
      hasMask: Boolean(l.maskDataUrl),
      maskEnabled: l.maskEnabled,
      hasSurfacePerspective: Boolean(l.surfaceText),
      smartFilters: (l.smartFilters ?? []).map((f) => ({
        kind: f.kind,
        amount: f.amount,
        on: f.on,
        effect: f.fx?.tool,
        params: f.fx?.params,
        adjustments: f.tone,
      })),
    })),
    selectedMask: sel
      ? {
          id: sel.id,
          label: sel.label,
          penAnchors: savedPenPaths(sel)
            ?.slice(0, 8)
            .map((p, subPath) => ({
              subPath,
              nodes: p.nodes.slice(0, 64).map(({ x, y }, index) => ({ index, x: +x.toFixed(5), y: +y.toFixed(5) })),
            })),
          box: {
            x: Number(sel.box.x.toFixed(3)),
            y: Number(sel.box.y.toFixed(3)),
            w: Number(sel.box.w.toFixed(3)),
            h: Number(sel.box.h.toFixed(3)),
          },
          localEdit: {
            tintHex: sel.localEdit.tintHex,
            tintStrength: sel.localEdit.tintStrength,
            hue: sel.localEdit.hue,
            saturation: sel.localEdit.saturation,
            brightness: sel.localEdit.brightness,
            shadows: sel.localEdit.shadows ?? 0,
            skinSmoothing: sel.localEdit.skinSmoothing ?? 0,
            teethWhitening: sel.localEdit.teethWhitening ?? 0,
            blur: sel.localEdit.blur,
            opacity: sel.localEdit.opacity,
            removed: sel.localEdit.removed,
          },
        }
      : null,
    masks: studio.sceneObjects
      .filter((o) => o.maskDataUrl)
      .map((o) => ({
        id: o.id,
        name: o.shortLabel,
        saved: Boolean(o.savedMask),
        inverted: Boolean(o.maskInverted),
        gradient: maskGradient(o) ?? undefined,
        adjustments: adjustmentCount(o.id) ? maskAdjustment(o.id)?.adj : undefined,
      })),
    textLayers: studio.textLayers.map((t) => ({
      id: t.id,
      text: t.text,
      font: t.font,
      size: t.size,
      tracking: t.tracking,
      weight: t.weight,
      rotation: t.rotation,
      align: t.align,
      visible: t.visible,
      x: Number(t.x.toFixed(2)),
      y: Number(t.y.toFixed(2)),
      color: t.color,
    })),
    activeEffects: studio.filters.map((f) => ({
      tool: f.tool,
      enabled: f.enabled,
      target: f.target,
      params: f.params,
    })),
    nonZeroAdjustments,
    transform: {
      aspect: studio.transform.aspect,
      rotation90: studio.transform.rotation90,
      flipH: studio.transform.flipH,
      flipV: studio.transform.flipV,
    },
  };
}

/** The tool list in the agent's prompt. */
export const STUDIO_TOOL_MANIFEST =
  editorManifest +
  '\n' +
  `
AVAILABLE VIBEGRAPH ENVIRONMENT TOOLS (choose ONE per step):

1. set_photo_adjustments
   Adjust global whole-photo tone/color sliders ONLY when the user asked to grade/brighten/darken/warm/cool/sharpen the whole photo.
   args: { adjustments: { exposure?, contrast?, highlights?, shadows?, whites?, blacks?, warmth?, tint?, vibrance?, saturation?, hue?, sharpen?, clarity?, dehaze?, denoise?, blur?, vignette?, grain?, fade? } }

2. apply_effect
   Apply one of the built-in effects in EFFECTS below. Use its exact id and parameter names.
   args: { tool: string, params?: Record<string, number|string>, target?: "photo"|"object"|"background"|"layer", layerId?: string }
   target "layer" puts it on one layer only (a grabbed, pasted or added picture, a shape, a repair), and it moves with that layer.
   target "photo" is the whole picture, "object" only the selected mask, "background" everything but it. Effects that move or blend neighbouring pixels (glitch, blur, waves, halftone) show little on a flat single-colour area.

3. remove_effect
   Remove an active effect by tool id, from the photo or, with layerId, from that layer.
   args: { tool: string, layerId?: string }

   adjust_layer
   Light and colour sliders on one layer only: brighten, darken, warm, saturate, fade, blur... Values are absolute, 0 is unchanged. The photo around it stays as it is.
   args: { layerId?: string, adjustments: { exposure?, contrast?, highlights?, shadows?, whites?, blacks?, warmth?, tint?, vibrance?, saturation?, hue?, sharpen?, clarity?, dehaze?, denoise?, blur?, grain?, fade? } }

4. MASKING TOOLS. All of them make or change the same kind of mask. "op" is "new" (default), "add", "subtract" or "intersect" with the selected mask, so any tool can repair what another one made.
   draw_mask
   The pen, and plain shapes. The pen follows the photo's real edge: put points roughly ON the outline, in order around it, and they are pulled onto the edge and joined with clean curves. The result keeps editable points.
   args: { shape: "pen"|"polygon"|"rectangle"|"ellipse", points?: [{ x, y, corner?: boolean }], holes?: [[{ x, y }]], box?: { x0, y0, x1, y1 }, snap?: boolean, op?, name?: string, frame?: "view" }
   pen: 8-40 points. One at every corner, one wherever a curve starts, ends or changes direction, and one about every 30 degrees along a curve. None are needed along a straight side. Corners are found automatically; set corner:true or false only to overrule that. Trace openings (windows, handles, gaps between arm and body) as holes. An outline that runs off the photo goes along the photo's border (0 or 1).
   polygon: straight lines exactly through the points. rectangle and ellipse: give box. snap:false keeps pen points exactly where you put them, for an edge that can't be seen.

   mask_object
   Click-select: names the target and a local model finds it. Best for hair, fur, people, animals, leaves, cloth and other organic shapes, for several things at once, and for a first version of something complex.
   args: { target: string, exclude?: string, method?: "pen"|"hybrid"|"sam", edit?: { shadows?: -100..100, skinSmoothing?: 0..100, teethWhitening?: 0..100 } }
   Omit method unless one clearly fits. hybrid combines click-select with a pen outline. Respect explicit requests in any language.

   mask_by_color
   Selects by colour or brightness. connected:true is the magic wand (the touching area only). Otherwise every matching pixel in the photo is taken, or only those inside "within".
   args: { points?: [{ x, y }], minus?: [{ x, y }], range?: "reds"|"yellows"|"greens"|"cyans"|"blues"|"magentas"|"highlights"|"midtones"|"shadows"|"skin", connected?: boolean, tolerance?: 1..100, within?: { x0, y0, x1, y1 }, op?, name?: string, frame?: "view" }
   Put points on the light and the dark parts of the colour, and minus on similar colours to leave out.

   paint_mask
   The mask brush: adds strokes to the selected mask, or erases them. For small leftovers, soft transitions and places with no edge.
   args: { strokes: [{ points: [{ x, y }], size: 0.002..0.5, softness?: 0..100 }], erase?: boolean, frame?: "view" }
   size is the brush RADIUS as a share of the shorter side.

   convert_mask_to_pen_path
   Turns the selected mask into pen points. snap:true also pulls its outline onto the photo's edges: the way to make a rough or wobbly click-select mask of something hard-edged exact.
   args: { snap?: boolean, openForUser?: boolean }
   edit_pen_mask_nodes
   Corrects single pen points, numbered "subPath:index" in IMAGE 2.
   args: { ops: [{ op: "move"|"insert"|"delete", subPath: number, index: number, x?, y?, corner?: boolean }], frame?: "view" }
   insert puts a new point after the given index. Later ops see the numbering left by earlier ones.

5. subtract_from_mask
   Click-select, taken away: removes the whole thing under each point (a wheel, a window, a hand) from the mask.
   args: { points: [{ x, y }], reason?: string, frame?: "view" }

6. add_to_mask
   Fills missed parts that look like the rest of the selection, starting from a point inside each and stopping at edges.
   args: { points: [{ x, y }], reason?: string, frame?: "view" }

7. cut_pen_hole
   Cuts a clean opening (window, windscreen, headlight, grille) out of the mask from 4-12 ordered outline points.
   args: { points: [{ x, y }], smooth?: boolean, reason?: string, frame?: "view" }

   look_closer
   Changes nothing. Shows that part of the photo enlarged as IMAGE 2 next turn. Use it before drawing anything that is small in the photo, and to inspect a doubtful edge.
   args: { x0, y0, x1, y1, frame?: "view" }

   fill_color
   The paint bucket, and Fill: solid colour on its own layer. Covers whatever is there, so it works on black, white and flat art where tints can't.
   args: { color: "#rrggbb", target?: "selection"|"outside"|"photo", points?: [{ x, y }], tolerance?: 0..255, connected?: boolean, blend?: "normal"|"screen"|"multiply"|"overlay"|"color"|"lighten"|"darken", opacity?: 1..100, layerId?: string, frame?: "view" }
   Without points it fills the whole target. With points it pours from each one over touching similar pixels (connected:false = similar pixels everywhere), inside the target. layerId changes an existing fill instead.
   blend decides what survives: normal = flat colour. screen or lighten = black becomes the colour, white lines and highlights stay. multiply or darken = white becomes the colour, black lines stay. color = hue only, brightness stays (nothing on black or white).

   adjustment_layer
   Photoshop-style adjustment on its own layer.
   args: { kind: "brightness"|"levels"|"exposure"|"vibrance"|"hueSat"|"colorBalance"|"blackWhite"|"photoFilter"|"invert"|"posterize"|"threshold"|"gradientMap"|"selective"|"channelMixer", settings?: object, target?: "selection"|"outside"|"photo" }
   settings by kind: brightness {brightness -150..150, contrast -50..100}; exposure {exposure -5..5 stops}; vibrance {vibrance, saturation}; hueSat {hue -180..180, saturation, lightness -100..100, colorize: boolean (hue 0..360)}; colorBalance {balance: {shadows|midtones|highlights: [cyan-red, magenta-green, yellow-blue]}}; photoFilter {color, density 0..100}; posterize {steps}; threshold {level 1..255}; gradientMap {stops: [{pos 0..1, color}]} maps dark to light; invert {}.

8. edit_selected_mask
   Edit the currently masked object non-destructively (recolor, brighten, saturate, blur, etc.). tintHex keeps the light and dark of what is there: right for photographed things, useless on pure black and pale on white art (use fill_color). Automatically mounts live OpenUI Object controls FIRST and physically drags each slider with the AI cursor in real time!
   args: { tintHex?: "#rrggbb", tintStrength?: 0..100, hue?: -180..180, saturation?: -100..100, brightness?: -60..60, shadows?: -100..100, skinSmoothing?: 0..100, teethWhitening?: 0..100, blur?: 0..20, opacity?: 0..100 }

   separate_mask_to_layer
   Turn the active mask into a real non-destructive Cutout layer with an editable Layer Mask.
   args: { name?: string }

   refine_mask_edges
   Grow, shrink or feather the selected mask. edgeRefine:true finds fine strands: use it once, last, on hair, fur and fuzzy edges, never on hard edges.
   args: { expandPx?: -20..20, featherPx?: 0..30, edgeRefine?: boolean }

manage_mask
   Work with the same masks the user sees in the Masks panel. Every mask is the same kind of object however it was made. "masks" in the state lists them.
   args: { action: "select"|"rename"|"duplicate"|"delete"|"invert"|"combine"|"adjust"|"linear"|"radial"|"subject"|"sky"|"background", maskId?: string, name?: string, otherId?: string, op?: "new"|"add"|"subtract"|"intersect", adjust?: { exposure?, contrast?, highlights?, shadows?, whites?, blacks?, warmth?, tint?, saturation?, clarity?, dehaze?: -100..100, sharpen?: 0..100 }, x0?, y0?, x1?, y1?: 0..1, cx?, cy?, rx?, ry?: 0..1, feather?: 0..100 }
   maskId defaults to the selected mask. combine merges otherId into maskId. linear is full at (x0,y0) and fades out at (x1,y1). linear, radial, subject, sky and background make a mask, or change the selected one when op is not "new". Delete only when the user asked.

gradient_recolor
   Apply two colours to existing pixels while retaining texture and luminance. Editable fill layer.
   Keeps the brightness underneath, so it can't show on pure black or white: solid:true covers instead.
   args: {color:"#rrggbb", color2:"#rrggbb", solid?:boolean, angle?:number, gradient?:"linear"|"radial", target:"base"|"selection"|"outside"}
   0 degrees is left to right, 90 top to bottom. base is the background photo under existing layers. selection uses the selected mask, outside protects a selected foreground.

9. set_layer_blend
   Change a layer's blendMode (crucial when a graphic/text/cutout looks too dark, muddy, or invisible — e.g. switch "multiply" to "source-over" (Normal) or "screen" on dark painted surfaces!).
   args: { layerId?: string, blendMode: "source-over"|"multiply"|"screen"|"overlay"|"soft-light"|"hard-light"|"color"|"luminosity"|"darken"|"lighten"|"lighter" }

10. set_layer_opacity
    Change a layer's opacity (0..100).
    args: { layerId?: string, opacity: number }

11. add_layer_smart_filter
    Add or tune a non-destructive per-layer Smart Filter (ONLY affects that layer, never mutates the whole photo!).
    args: { layerId?: string, kind: "blur"|"sharpen"|"noise"|"brightness"|"contrast"|"saturation"|"hue"|"grayscale"|"invert"|"pixelate", amount: number }

12. transform_layer
    Move (dx, dy in normalized -0.5..0.5 canvas fraction), scale (scaleX, scaleY), or rotate (rotation deg) a layer. Re-projects surface perspective automatically if it is a surface layer.
    args: { layerId?: string, dx?: number, dy?: number, scaleX?: number, scaleY?: number, rotation?: number }

13. manage_layer
    Show, hide, delete, reorder, or toggle mask on a layer.
    args: { layerId?: string, action: "show"|"hide"|"delete"|"move_up"|"move_down"|"toggle_mask"|"select" }

14. add_text_layer
    Add a clean 2D editable Text Layer (headline, title, caption, quote) floating over the image.
    args: { text: string, x?: 0.05..0.95, y?: 0.05..0.95, color?: "#rrggbb", style?: "title"|"caption"|"editorial" }

15. place_surface_text
    Project 3D perspective-warped text painted/printed onto a real surface in the photo (van side, wall, shirt, bottle, sign) with Sobel surface displacement & Blend-If shading.
    args: { text: string, surface: string, color?: "#rrggbb", curve?: -0.35..0.35, blendMode?: "source-over"|"multiply"|"screen"|"overlay"|"soft-light" }

16. place_surface_graphic
    Generate a clean standalone flat graphic/banner/poster/sticker/decal/logo and project it onto a 3D surface in the photo as a movable perspective layer.
    args: { graphicPrompt: string, surface: string, name?: string, blendMode?: "auto"|"source-over"|"multiply"|"screen"|"overlay"|"soft-light" }

   remove_object
   Takes something out of the photo for good and paints what would be behind it: a building, person, car, wire, sign, stain. Selects it first, then repaints only that area. One call per thing.
   args: { target?: string, exclude?: string }
   target names the thing and where it is ("the tall yellow house in the middle"). exclude names what stands in front of it or touches it and must stay. Leave target out to remove what is selected now.

   remove_photo_background
   Make the original photo background transparent. Use the selection if present, or find the foreground. Keeps all other layers intact.
   args: { subject?: string } Name the subject to KEEP only when no selection should be used.

   mask_layer_subject
   Make the background of an existing grabbed or pasted cutout transparent. Works on the isolated layer, preserves the original pixels, and adds an editable layer mask.
   args: { layerId: string, subject?: string }
   Omit subject for the main foreground. To keep a specific object, name it in subject, e.g. "the pot AND its entire plant". Never use remove_object to remove a layer background.

   copy_object
   Duplicate the original pixels as a movable layer. No image generation. Keep the original in place.
   args: { target?: string, exclude?: string, layerId?: string, box?: { x0, y0, x1, y1 } }
   For a cutout supply its layerId. For a photographed object describe the SOURCE and its location in target. Omit both to copy the active selection. Omit box for the opposite side at the same height. Otherwise box marks the destination in photo coordinates. Size stays the same.

   add_object
   Draws one new thing (bird, hat, plant, cloud, sticker, logo...) with a transparent background and adds it as its own movable layer. The photo itself is not touched or redrawn.
   args: { prompt: string, name: string, isGreen?: boolean, box?: { x0, y0, x1, y1 } }
   prompt describes only the thing: what it looks like, pose, viewing angle, light direction and style that fit this photo. Never mention the photo or a background in it. name is one to three words. isGreen:true when the thing is green or has green parts. box is where it goes, positions in the whole photo, sized as it would really appear there.

17. generative_image_edit
    Has the image model redraw the picture, or only the selected area. For changes that can't be a separate layer: new weather, season, light or style, a changed pose, a replaced background. NOT for taking something out (remove_object) or putting something in (add_object).
    args: { prompt: string, layerId?: string, subject?: string, mode?: "direct-edit"|"inpaint"|"replace-bg"|"relight" }
    Supply layerId for an existing cutout: only that layer is redrawn, within its existing transparency. Optional subject narrows the edit to that part inside the layer.

18. crop_or_transform
    Crop aspect ratio, rotate 90 deg, flip H/V, auto-tone, or reset all edits.
    args: { aspect?: "free"|"1:1"|"4:5"|"16:9"|"9:16"|"3:2"|"4:3", rotate90?: 90|-90, flipH?: boolean, flipV?: boolean, autoTone?: boolean, reset?: boolean }

19. open_openui_panel
    Open an interactive OpenUI console panel (curves, colorlab, crop, lens, typography, relight, layers, or smart export card).
    args: { panel: "curves"|"colorlab"|"crop"|"lens"|"typography"|"relight"|"layers"|"export", exportPreset?: "instagram"|"story"|"youtube"|"web"|"print"|"png"|"jpg" }

20. export_file
    Immediately download/export the image to disk.
    args: { format: "png"|"jpeg"|"webp"|"psd"|"cutout", quality?: 1..100 }

21. finish
    Call ONLY after visually inspecting the latest live canvas snapshot and confirming the user's request looks clean, visible, accurate, and complete!
    args: { summary: string, openuiFocus: "layer"|"mask"|"photo"|"export"|"panel"|"none" }
`.trim() +
  '\n\nEFFECTS (for apply_effect):\n' +
  describeToolsForPrompt();

/** The layer with this id, else the active one, else the topmost. */
function resolveTargetLayer(layerId?: string): StudioLayer | null {
  if (layerId) {
    const exact = studio.layers.find((l) => l.id === layerId);
    return exact ?? null;
  }
  return studio.activeLayer ?? studio.layers.at(-1) ?? null;
}

/** Average brightness (0-255) of the photo inside a quad. */
async function sampleQuadSurfaceLuminance(sourceUrl: string, quad: SurfaceQuad): Promise<number> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = sourceUrl;
    await img.decode();
    const w = 256;
    const h = Math.max(64, Math.round((img.naturalHeight / Math.max(1, img.naturalWidth)) * w));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;

    const xs = [quad.tl[0], quad.tr[0], quad.br[0], quad.bl[0]];
    const ys = [quad.tl[1], quad.tr[1], quad.br[1], quad.bl[1]];
    const x0 = Math.max(0, Math.floor(Math.min(...xs) * w));
    const x1 = Math.min(w - 1, Math.ceil(Math.max(...xs) * w));
    const y0 = Math.max(0, Math.floor(Math.min(...ys) * h));
    const y1 = Math.min(h - 1, Math.ceil(Math.max(...ys) * h));

    let sum = 0;
    let count = 0;
    for (let y = y0; y <= y1; y += 2) {
      for (let x = x0; x <= x1; x += 2) {
        const o = (y * w + x) * 4;
        sum += 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
        count++;
      }
    }
    return count > 0 ? sum / count : 128;
  } catch {
    return 128;
  }
}

/** A selection candidate as a whole-photo mask. */
function candidateToContentMask(cand: EdgeTamMaskCandidate, w: number, h: number): ContentMask {
  const a = new Uint8Array(w * h);
  const srcW = cand.width;
  const srcH = cand.height;
  const bx0 = Math.max(0, Math.floor(cand.nx * w));
  const by0 = Math.max(0, Math.floor(cand.ny * h));
  const bx1 = Math.min(w - 1, Math.ceil((cand.nx + cand.nw) * w));
  const by1 = Math.min(h - 1, Math.ceil((cand.ny + cand.nh) * h));
  const bw = Math.max(1, bx1 - bx0);
  const bh = Math.max(1, by1 - by0);
  for (let y = by0; y <= by1; y++) {
    const sy = Math.min(srcH - 1, Math.max(0, Math.floor(((y - by0) / bh) * srcH)));
    const row = y * w;
    const srow = sy * srcW;
    for (let x = bx0; x <= bx1; x++) {
      const sx = Math.min(srcW - 1, Math.max(0, Math.floor(((x - bx0) / bw) * srcW)));
      a[row + x] = cand.alpha[srow + sx];
    }
  }
  return { w, h, a };
}

function buildExportCardProgram(preset: string): string {
  const p = preset.toLowerCase();
  if (p === 'instagram') {
    return `root = Console("Delivery · Instagram 4:5", "", [expCard])
expCard = ExportCard("Instagram Feed (4:5)", "jpeg", 90, "2k", "4:5", "Optimized 4:5 portrait framing with crisp JPEG compression.")`;
  }
  if (p === 'story') {
    return `root = Console("Delivery · Story / Reel 9:16", "", [expCard])
expCard = ExportCard("Instagram Story / Reel", "jpeg", 90, "2k", "9:16", "Vertical 9:16 social export ready for mobile.")`;
  }
  if (p === 'youtube') {
    return `root = Console("Delivery · YouTube 16:9", "", [expCard])
expCard = ExportCard("YouTube Thumbnail (16:9)", "jpeg", 92, "2k", "16:9", "Widescreen 16:9 delivery under 2MB.")`;
  }
  if (p === 'web') {
    return `root = Console("Delivery · Web WebP", "", [expCard])
expCard = ExportCard("Fast Web Export", "webp", 85, "web", "keep", "Lightweight WebP capped at 1600px for fast page loads.")`;
  }
  if (p === 'print') {
    return `root = Console("Delivery · Print Master", "", [expCard])
expCard = ExportCard("Full-Res Print Master", "png", 100, "native", "keep", "Lossless full-resolution PNG master for print.")`;
  }
  const fmt = p === 'jpg' || p === 'jpeg' ? 'jpeg' : 'png';
  return `root = Console("Export & Delivery", "", [expCard])
expCard = ExportCard("Export ${fmt.toUpperCase()}", "${fmt}", ${fmt === 'png' ? 100 : 92}, "native", "keep", "Ready for instant download.")`;
}

/** Told to the agent and, when it stops there, to the user. */
const modelFailed = (err: unknown) => ({ ok: false, summary: aiErrorText(err) });

function escStr(s: string): string {
  return s
    .replace(/[\r\n]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
}

/** Makes sure these sliders are in the sidebar, so the cursor can drag them. */
async function ensureOpenUIToneControlsMounted(keys: ToneControlKey[], title: string, signal: { aborted: boolean }) {
  if (keys.length === 0 || signal.aborted) return;
  const allMounted = keys.every((k) => Boolean(document.querySelector(`[data-ai-control="tone:${k}"]`)));
  if (allMounted) return;

  const sliderDefs: Record<ToneControlKey, [string, number, number, string]> = {
    exposure: ['Exposure', -100, 100, ''],
    contrast: ['Contrast', -100, 100, ''],
    highlights: ['Highlights', -100, 100, ''],
    shadows: ['Shadows', -100, 100, ''],
    whites: ['Whites', -100, 100, ''],
    blacks: ['Blacks', -100, 100, ''],
    warmth: ['Temperature', -100, 100, ''],
    tint: ['Tint', -100, 100, ''],
    vibrance: ['Vibrance', -100, 100, ''],
    saturation: ['Saturation', -100, 100, ''],
    hue: ['Hue', -180, 180, '°'],
    sharpen: ['Sharpen', 0, 100, '%'],
    clarity: ['Clarity', -100, 100, ''],
    dehaze: ['Dehaze', -100, 100, ''],
    denoise: ['Denoise', 0, 100, '%'],
    blur: ['Blur', 0, 100, ''],
    vignette: ['Vignette', 0, 100, ''],
    grain: ['Film Grain', 0, 100, ''],
    fade: ['Fade', 0, 100, ''],
  };

  const refs: string[] = [];
  const lines: string[] = [];
  keys.forEach((k, i) => {
    const [label, min, max, unit] = sliderDefs[k];
    const id = `t${i}`;
    refs.push(id);
    lines.push(`${id} = ToneSlider("${k}", "${label}", ${min}, ${max}${unit ? `, "${unit}"` : ''})`);
  });

  const prog = [
    `root = Console("${escStr(title)}", "", [tuneSec])`,
    `tuneSec = Section("Live Adjustments", "AI", [${refs.join(', ')}])`,
    ...lines,
  ].join('\n');

  suppressAiAutoApplyForNextRun();
  await streamProgram(prog, 4, false);
}

/** The same for a selected object: colour swatches and its sliders, at their current values. */
async function ensureOpenUIObjectControlsMounted(
  label: string,
  tintHex: string | undefined,
  signal: { aborted: boolean },
) {
  if (signal.aborted) return;
  const alreadyMounted =
    Boolean(document.querySelector('[data-ai-control="obj:tintStrength"]')) &&
    Boolean(document.querySelector('[data-ai-control="obj:brightness"]')) &&
    Boolean(document.querySelector('[data-ai-control="obj:saturation"]'));
  const pick = document.querySelector<HTMLElement>('[data-ai-swatch="ai-pick"][data-swatch-target="object"]');
  const review = 'MaskReviewCard(' + JSON.stringify(studio.selectedObjectId) + ')';
  if (alreadyMounted && pick && studio.openuiResponse.includes(review) && (!tintHex || pick.dataset.hex === tintHex))
    return;

  const safeLabel = escStr(label.slice(0, 24));
  const pickedHex = tintHex && /^#[0-9a-f]{6}$/i.test(tintHex) ? tintHex : '#1e3a8a';
  const prog = `root = Console("Fine-Tune · ${safeLabel}", "", [tuneSec])
tuneSec = Section("Object Fine-Tune", "Live", [swatches, oStr, review, oHue, oSat, oBri, oShadows, oSkin, oTeeth, oBlur])
oShadows = ObjectSlider("shadows", "Shadows", -100, 100)
oSkin = ObjectSlider("skinSmoothing", "Skin smoothing", 0, 100, "%")
oTeeth = ObjectSlider("teethWhitening", "Reduce tooth yellow", 0, 100, "%")
review = ${review}
swatches = ColorSwatchGrid("Tint ${safeLabel}", "object", [
  { id: "ai-pick", name: "AI Pick", hex: "${pickedHex}", strength: 84 },
  { id: "crimson", name: "Crimson", hex: "#dc2626", strength: 82 },
  { id: "navy", name: "Deep Navy", hex: "#1e3a8a", strength: 88 },
  { id: "emerald", name: "Emerald", hex: "#10b981", strength: 82 },
  { id: "amber", name: "Warm Gold", hex: "#d97706", strength: 78 },
  { id: "slate", name: "Charcoal", hex: "#334155", strength: 86 }
])
oStr = ObjectSlider("tintStrength", "Tint Strength", 0, 100, "%")
oHue = ObjectSlider("hue", "Hue Adjust", -180, 180, "°")
oSat = ObjectSlider("saturation", "Saturation", -100, 100)
oBri = ObjectSlider("brightness", "Brightness", -60, 60)
oBlur = ObjectSlider("blur", "Blur", 0, 20, "px")`;

  suppressAiAutoApplyForNextRun();
  await streamProgram(prog, 4, false);
}

/** Runs one tool the agent chose. */
export async function executeStudioTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  ctx: ToolExecContext,
): Promise<ToolExecResult> {
  const args = rawArgs ?? {};
  const { signal, thought } = ctx;
  if (signal.aborted) return { ok: false, summary: 'Aborted' };
  aiCursor.setThought(thought);

  const native = await editorCommand(toolName, args, ctx);
  if (native) return native;
  if (signal.aborted) return { ok: false, summary: 'Aborted' };
  switch (toolName) {
    case 'set_photo_adjustments': {
      const adj = (args.adjustments ?? args) as Record<string, unknown>;
      const validEntries: Array<[ToneControlKey, number]> = [];
      for (const [k, rawVal] of Object.entries(adj)) {
        if (!VALID_TONE_KEYS.has(k as ToneControlKey)) continue;
        const val = Number(rawVal);
        if (!Number.isFinite(val)) continue;
        validEntries.push([k as ToneControlKey, val]);
      }
      if (validEntries.length === 0) {
        return { ok: false, summary: 'No valid adjustment keys provided' };
      }

      layerScope.use(null);
      aiCursor.setThought('Opening live OpenUI tone sliders…');
      await ensureOpenUIToneControlsMounted(
        validEntries.map(([k]) => k),
        'Live Tone Grading',
        signal,
      );

      const applied: string[] = [];
      for (const [key, val] of validEntries) {
        const min =
          key === 'hue' ? -180 : ['sharpen', 'denoise', 'blur', 'vignette', 'grain', 'fade'].includes(key) ? 0 : -100;
        const max = key === 'hue' ? 180 : 100;
        const target = Math.max(min, Math.min(max, Math.round(val)));
        const from = studio.adjustments[key] ?? 0;
        await aiCursor.dragElementSlider({
          selector: `[data-ai-control="tone:${key}"]`,
          label: key.charAt(0).toUpperCase() + key.slice(1),
          min,
          max,
          from,
          to: target,
          signal,
          useInput: true,
          onStep: (v) => studio.setAdjustment(key, v),
        });
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
        if (studio.adjustments[key] !== target) {
          return { ok: false, summary: 'Could not verify ' + key + '. Read the live values before retrying.' };
        }
        applied.push(`${key}=${target}`);
      }
      if (applied.length > 0) {
        studio.pushSnapshot(`AI Tone (${applied.slice(0, 3).join(', ')})`);
        return {
          ok: true,
          summary: `Verified photo adjustments: ${applied.join(', ')}`,
          focusHint: 'photo',
          mutatedGlobalPhoto: true,
        };
      }
      return { ok: false, summary: 'No valid adjustment keys provided' };
    }

    case 'apply_effect': {
      const toolId = String(args.tool ?? '').trim();
      const def = getFilterDef(toolId);
      if (!def) {
        return { ok: false, summary: `Unknown effect "${toolId}". Choose a valid Vibegraph effect id.` };
      }
      const target = (
        ['photo', 'object', 'background'].includes(String(args.target)) ? String(args.target) : 'photo'
      ) as ToolTarget;
      const onLayer = args.target === 'layer' || typeof args.layerId === 'string';
      const params = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, unknown>;
      const known = def.params.map((s) => s.key);
      const unknown = Object.keys(params).filter((k) => !known.includes(k));
      if (unknown.length)
        return {
          ok: false,
          summary: `${toolId} has no ${unknown.join(', ')}. Its parameters: ${known.join(', ') || 'none'}.`,
        };
      aiCursor.setThought(thought || 'Applying ' + def.name);
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      if (onLayer) {
        const layer = resolveTargetLayer(typeof args.layerId === 'string' ? args.layerId : layerScope.layer?.id);
        if (!layer || !canFilter(layer))
          return { ok: false, summary: 'No layer here can take effects. Check layerId.' };
        studio.activeLayerId = layer.id;
        layerScope.use(layer.id);
        addLayerEffect(layer.id, toolId, params, `AI: ${def.name} on ${layer.name}`);
        const set = layerEffect(studio.activeLayer, toolId)?.fx?.params;
        return {
          ok: true,
          summary: `Applied "${def.name}" (${toolId}) to layer "${layer.name}" only, with ${JSON.stringify(set)}.`,
          focusHint: 'layer',
          layerId: layer.id,
        };
      }
      const existing = studio.getFilter(toolId);
      if (
        target !== 'photo' &&
        (!studio.selectedObjectId ||
          (existing && (existing.target !== target || existing.objectId !== studio.selectedObjectId)))
      ) {
        return {
          ok: false,
          summary: studio.selectedObjectId
            ? `${def.name} is already used on ${existing?.target ?? 'something else'}. Remove it with remove_effect first, or use target "${existing?.target ?? 'photo'}".`
            : `Nothing is selected for target "${target}". Use target "photo", or make a mask first.`,
        };
      }
      studio.applyTool(toolId, params, target, `AI: ${def.name}`);
      return {
        ok: true,
        summary: `Applied "${def.name}" (${toolId}) on ${target} with ${JSON.stringify(studio.getFilter(toolId)?.params ?? {})}.`,
        focusHint: target === 'object' ? 'mask' : 'photo',
        mutatedGlobalPhoto: target === 'photo',
      };
    }

    case 'adjust_layer': {
      const layer = resolveTargetLayer(typeof args.layerId === 'string' ? args.layerId : layerScope.layer?.id);
      if (!layer || !canFilter(layer)) return { ok: false, summary: 'No layer here can be adjusted. Check layerId.' };
      const given = (args.adjustments ?? {}) as Record<string, unknown>;
      const values: Partial<Record<ToneControlKey, number>> = {};
      for (const [key, raw] of Object.entries(given)) {
        const v = Number(raw);
        if (!VALID_TONE_KEYS.has(key as ToneControlKey) || !Number.isFinite(v)) continue;
        const low = ['sharpen', 'denoise', 'blur', 'vignette', 'grain', 'fade'].includes(key) ? 0 : -100;
        values[key as ToneControlKey] = Math.round(
          key === 'hue' ? Math.max(-180, Math.min(180, v)) : Math.max(low, Math.min(100, v)),
        );
      }
      const keys = Object.keys(values) as ToneControlKey[];
      if (!keys.length) return { ok: false, summary: 'No valid adjustment keys provided' };
      studio.activeLayerId = layer.id;
      layerScope.use(layer.id);
      aiCursor.setThought(thought || `Adjusting ${layer.name}…`);
      await ensureOpenUIToneControlsMounted(keys, layer.name, signal);
      for (const key of keys) {
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
        await aiCursor.dragElementSlider({
          selector: `[data-ai-control="tone:${key}"]`,
          label: key.charAt(0).toUpperCase() + key.slice(1),
          min: key === 'hue' ? -180 : -100,
          max: key === 'hue' ? 180 : 100,
          from: layerTone(studio.activeLayer, key),
          to: values[key]!,
          signal,
          stillValid: () => layerScope.layer?.id === layer.id,
          onStep: (v) => setLayerTone(layer.id, { [key]: v }),
        });
      }
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      setLayerTone(layer.id, values, `AI: adjust ${layer.name}`);
      return {
        ok: true,
        summary: `Adjusted layer "${layer.name}" only: ${JSON.stringify(values)}.`,
        focusHint: 'layer',
        layerId: layer.id,
      };
    }

    case 'remove_effect': {
      const toolId = String(args.tool ?? '').trim();
      if (typeof args.layerId === 'string') {
        const on = layerEffect(
          studio.layers.find((l) => l.id === args.layerId),
          toolId,
        );
        if (!on) return { ok: false, summary: 'That layer does not have this effect.' };
        removeSmartFilter(args.layerId, on.id);
        return { ok: true, summary: `Removed effect "${toolId}" from the layer`, focusHint: 'layer' };
      }
      if (!toolId || !studio.filters.some((filter) => filter.tool === toolId)) {
        return { ok: false, summary: 'That effect is not active.' };
      }
      studio.removeTool(toolId);
      return { ok: true, summary: `Removed effect "${toolId}"`, focusHint: 'photo' };
    }

    case 'mask_object': {
      const target = String(args.target ?? '').trim();
      const exclude = typeof args.exclude === 'string' && args.exclude.trim() ? args.exclude.trim() : null;
      if (!target) return { ok: false, summary: 'Missing target object name' };
      const source = studio.uploadedImageUrl;
      const preferred =
        args.method === 'pen' || args.method === 'hybrid' || args.method === 'sam' ? args.method : undefined;

      studio.isSegmenting = true;
      aiCursor.clearTrail();
      const started = performance.now();
      let locatedAt = 0;
      let maskedAt = 0;
      studio.maskMethod = '';
      studio.maskTimings = '';
      studio.maskReview = '';
      studio.maskPreviews = [];
      try {
        studio.activeTool = 'select';
        aiCursor.setThought(`Locating ${target}.`);
        const context = ctx.deferPanelReview
          ? ctx.panelTint
            ? 'Recolor ' + target + ' ' + ctx.panelTint
            : 'Select ' + target
          : undefined;
        const located = await locateTargetWithVision(target, exclude, context, preferred);
        locatedAt = performance.now();
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
        if (!located || located.points.length === 0) {
          studio.maskMethod = 'Location unavailable';
          return { ok: false, summary: `Could not locate "${target}". Try selecting it on the canvas.` };
        }

        if (preferred) located.method = preferred;
        const plan = located.method === 'pen' || located.method === 'hybrid' ? await planPen(located) : null;
        const direct = plan && acceptsPen(plan, located) ? plan : null;
        let vector = located.method === 'pen' ? direct : null;
        if (signal.aborted || source !== studio.uploadedImageUrl) return { ok: false, summary: 'Selection cancelled' };
        if (!vector && !studio.segmentPrompt && !direct)
          return { ok: false, summary: 'No reliable Pen path and segmentation is unavailable.' };
        if (!studio.segmentPrompt) vector = direct;
        // Show seed markers only when actually running segmentation.
        const first = photoToScreen(located.points[0].x, located.points[0].y);
        for (const [pts, kind] of [
          [located.points, 'pos'],
          [located.negativePoints, 'neg'],
        ] as const) {
          if (vector) break;
          for (const pt of pts) {
            const sp = photoToScreen(pt.x, pt.y);
            if (sp) aiCursor.addClickMark(sp[0], sp[1], kind);
          }
        }
        if (!vector) aiCursor.setThought('Finding edges on this device.');
        const { w, h } = maskDims();
        let cleanedMask: ContentMask | null;
        if (vector) {
          cleanedMask = vector.mask;
        } else if (located.panel) {
          const [mask] = await Promise.all([
            selectPanel(located, signal),
            first ? aiCursor.moveTo(first[0], first[1], 140, signal) : Promise.resolve(),
          ]);
          cleanedMask = mask;
        } else {
          const combined = new Uint8Array(w * h);
          let hits = 0;

          if (located.grouped || located.points.length === 1) {
            const samPts = [
              ...located.points.map((p) => ({ x: p.x, y: p.y, label: 1 as const })),
              ...located.negativePoints.map((p) => ({ x: p.x, y: p.y, label: 0 as const })),
            ];
            const cands = await studio.segmentPrompt!({ points: samPts });
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            const best = pickBestCandidate(cands, located.points, located.negativePoints, 0.9);
            if (best) {
              const cm = candidateToContentMask(best, w, h);
              combined.set(cm.a);
              hits = 1;
            }
          } else {
            for (const pt of located.points) {
              const samPts = [
                { x: pt.x, y: pt.y, label: 1 as const },
                ...located.negativePoints.slice(0, 4).map((p) => ({ x: p.x, y: p.y, label: 0 as const })),
              ];
              const cands = await studio.segmentPrompt!({ points: samPts });
              if (signal.aborted) return { ok: false, summary: 'Aborted' };
              const best = pickBestCandidate(cands, [pt], located.negativePoints, 0.45);
              if (best) {
                const cm = candidateToContentMask(best, w, h);
                for (let i = 0; i < combined.length; i++) if (cm.a[i] > combined[i]) combined[i] = cm.a[i];
                hits++;
              }
            }
          }

          if (hits === 0 && !direct) {
            return { ok: false, summary: `The selection came back empty for "${target}"` };
          }

          cleanedMask = !hits ? null : denoiseNeuralMask({ w, h, a: combined }, located.points, located.negativePoints);
          studio.maskMethod = 'General object selection';
          studio.maskPreviews = [];
        }
        if (!vector && (located.method === 'hybrid' || located.method === 'pen')) {
          vector = cleanedMask ? combinePen(cleanedMask, plan, located) : direct;
        }
        if (vector) {
          cleanedMask = pathCoverage(vector.paths, w, h);
          studio.maskMethod = vector === direct ? 'Pen path' : 'Hybrid segmentation + Pen';
          const paths = vector.paths;
          aiCursor.clearTrail();
          await aiCursor.clickElement('[data-ai-tool="pen"]', 'Tracing editable edges', 145, signal, true);
          const count = paths.reduce((n, p) => n + p.nodes.length, 0);
          try {
            for (const path of paths) {
              aiCursor.clearTrail();
              for (const node of path.nodes) {
                if (signal.aborted || source !== studio.uploadedImageUrl)
                  return { ok: false, summary: 'Selection cancelled' };
                const pt = photoToScreen(node.x, node.y);
                if (!pt) continue;
                if (count < 60) await aiCursor.moveTo(pt[0], pt[1], Math.min(55, 900 / count), signal);
                aiCursor.addPolyVertex(pt[0], pt[1]);
              }
            }
          } finally {
            if (source === studio.uploadedImageUrl) studio.activeTool = 'select';
          }
        }
        maskedAt = performance.now();
        const label = located.label || target;
        // Drop specks and fill pinholes, without growing into look-alike surroundings
        if (signal.aborted) return { ok: false, summary: 'Selection cancelled' };
        if (!cleanedMask)
          return { ok: false, summary: "I couldn't isolate the panel cleanly. Select it on the canvas to refine it." };
        if (source !== studio.uploadedImageUrl) return { ok: false, summary: 'Photo changed' };
        if (
          !commitSelection(cleanedMask, 'new', label, {
            label,
            shortLabel: label,
            penPaths: vector?.paths,
            panelSelection: located.panel,
            panelTarget: located.panel ? target.toLowerCase() : undefined,
            panelBoundary: located.boundary,
            panelAnchors: located.panel ? [...located.points, ...located.negativePoints] : undefined,
          })
        )
          return { ok: false, summary: 'No usable foreground remained' };
        if (studio.selectedObjectId) objectPenPaths.delete(studio.selectedObjectId);
        const id = studio.selectedObjectId;
        await ensureOpenUIObjectControlsMounted(label, ctx.panelTint, signal);
        if (args.edit && typeof args.edit === 'object' && !located.panel) {
          if (signal.aborted || !id || studio.selectedObjectId !== id || aiCursor.run?.pending)
            return { ok: false, summary: 'Selection or request changed' };
          const { shadows, skinSmoothing, teethWhitening } = args.edit as Record<string, unknown>;
          return executeStudioTool('edit_selected_mask', { shadows, skinSmoothing, teethWhitening }, ctx);
        }
        if (!ctx.deferPanelReview && located.panel && !signal.aborted && !aiCursor.run?.keepEdges) {
          await reviewSelectedMask({
            signal: {
              get aborted() {
                return signal.aborted || !!aiCursor.run?.keepEdges;
              },
            },
          });
        }
        return {
          ok: true,
          summary: vector
            ? 'Selected ' +
              label +
              ' using ' +
              studio.maskMethod +
              '. Use edit_selected_mask to edit the selection. Inspect the mask before making corrections.'
            : located.panel
              ? 'Panel selected using image edges and point prompts. Apply the requested edit with edit_selected_mask. Do not automatically redraw, expand or cut this selection. Leave uncertain edges for the user to refine.'
              : `Selected "${label}" (${located.points.length} pos, ${located.negativePoints.length} neg points) and opened live OpenUI Object sliders. Apply the requested local adjustments using edit_selected_mask.`,
          focusHint: 'mask',
        };
      } finally {
        if (!signal.aborted) {
          const seconds = (ms: number) => (ms / 1000).toFixed(1) + 's';
          studio.maskTimings =
            'Location ' +
            seconds((locatedAt || performance.now()) - started) +
            (maskedAt ? ' / Local mask ' + seconds(maskedAt - locatedAt) : '');
        }
        studio.isSegmenting = false;
        aiCursor.clearTrail();
      }
    }

    case 'draw_mask':
    case 'mask_by_color':
    case 'paint_mask':
      return runMaskTool(toolName, args, ctx, { toScreen: photoToScreen, toMask: candidateToContentMask });

    case 'subtract_from_mask': {
      const sel = studio.selectedObject;
      if (!sel || !sel.maskDataUrl) {
        return { ok: false, summary: 'No active mask selection to subtract from' };
      }
      if (!studio.segmentPrompt) {
        return { ok: false, summary: 'Object selection is still loading' };
      }
      const rawPts = Array.isArray(args.points) ? args.points : [];
      const pts = rawPts
        .map((p) => ({
          x: Math.max(0.01, Math.min(0.99, Number((p as { x?: unknown }).x))),
          y: Math.max(0.01, Math.min(0.99, Number((p as { y?: unknown }).y))),
        }))
        .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
        .slice(0, 6);
      if (pts.length === 0) return { ok: false, summary: 'Provide normalized {x, y} points inside bleed regions' };

      studio.isSegmenting = true;
      aiCursor.clearTrail();
      try {
        await aiCursor.clickElement('[data-ai-tool="mask"]', 'Picking Mask tool to erase bleed…', 220, signal, true);
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        const { w, h } = maskDims();
        const eraseMask = new Uint8Array(w * h);
        let erasedParts = 0;

        for (const pt of pts) {
          if (signal.aborted) break;
          const sp = photoToScreen(pt.x, pt.y);
          if (sp) {
            await aiCursor.moveTo(sp[0], sp[1], 130, signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            aiCursor.addClickMark(sp[0], sp[1], 'neg');
            await aiCursor.pulseClick(signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
          }
          // Select the spilled part itself and take the smallest match
          const cands = await studio.segmentPrompt({ points: [{ x: pt.x, y: pt.y, label: 1 }] });
          if (signal.aborted) return { ok: false, summary: 'Aborted' };
          const tight = (cands ?? [])
            .filter((c) => c.pixelCount > 0 && c.nw * c.nh < 0.35 && candidateContainsPoint(c, pt))
            .sort((a, b) => a.nw * a.nh - b.nw * b.nh)[0];
          if (tight) {
            const cm = candidateToContentMask(tight, w, h);
            // 2 px wider, so no halo stays behind
            for (let y = 0; y < h; y++) {
              const row = y * w;
              for (let x = 0; x < w; x++) {
                if (cm.a[row + x] >= 128) {
                  eraseMask[row + x] = 255;
                  if (x + 1 < w) eraseMask[row + x + 1] = 255;
                  if (x > 0) eraseMask[row + x - 1] = 255;
                  if (y + 1 < h) eraseMask[(y + 1) * w + x] = 255;
                  if (y > 0) eraseMask[(y - 1) * w + x] = 255;
                }
              }
            }
            erasedParts++;
          }
        }

        if (signal.aborted || studio.selectedObjectId !== sel.id) return { ok: false, summary: 'Selection changed' };
        if (erasedParts === 0) {
          return { ok: false, summary: 'Could not isolate small bleed sub-parts at those points' };
        }
        if (!commitSelection({ w, h, a: eraseMask }, 'subtract', String(args.reason || 'Bleed cleanup'))) {
          return { ok: false, summary: 'Mask correction could not be applied.' };
        }
        const updatedSel = studio.selectedObject;
        if (updatedSel) {
          objectPenPaths.delete(updatedSel.id);
          const currentMask = objectMask(updatedSel, w, h);
          const freshPaths = currentMask ? maskToBezierPaths(currentMask) : [];
          if (freshPaths.length > 0) objectPenPaths.set(updatedSel.id, freshPaths);
        }
        studio.activeTool = 'select';
        return {
          ok: true,
          summary: `Subtracted ${erasedParts} bleed region(s) from "${sel.label}" mask`,
          focusHint: 'mask',
        };
      } finally {
        studio.isSegmenting = false;
        aiCursor.clearTrail();
      }
    }

    case 'add_to_mask': {
      const sel = studio.selectedObject;
      if (!sel || !sel.maskDataUrl) {
        return { ok: false, summary: 'No active mask selection to add to' };
      }
      const boundary = sel.panelBoundary;
      const rawPts = Array.isArray(args.points) ? args.points : [];
      const pts = rawPts
        .map((p) => ({
          x: Math.max(0.01, Math.min(0.99, Number((p as { x?: unknown }).x))),
          y: Math.max(0.01, Math.min(0.99, Number((p as { y?: unknown }).y))),
        }))
        .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
        .filter((pt) => !boundary || insideOutline(pt, boundary))
        .slice(0, 6);
      if (pts.length === 0)
        return { ok: false, summary: 'Provide normalized {x, y} points strictly inside missed regions' };

      studio.isSegmenting = true;
      aiCursor.clearTrail();
      try {
        await aiCursor.clickElement(
          '[data-ai-tool="mask"]',
          'Picking Mask tool to add missed area…',
          220,
          signal,
          true,
        );
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        for (const pt of pts) {
          if (signal.aborted) break;
          const sp = photoToScreen(pt.x, pt.y);
          if (sp) {
            await aiCursor.moveTo(sp[0], sp[1], 130, signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            aiCursor.addClickMark(sp[0], sp[1], 'pos');
            await aiCursor.pulseClick(signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
          }
        }
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        // Points from the model can be a little off: move each to the nearest pixel of the object's colour and
        // grow from there, stopping at strong edges.
        const { w, h } = maskDims();
        const guarded = await colorGuardedAddAtPoints(sel, pts, w, h);
        if (signal.aborted || studio.selectedObjectId !== sel.id) return { ok: false, summary: 'Selection changed' };
        studio.activeTool = 'select';
        if (guarded.addedParts > 0) {
          if (!commitSelection(guarded.mask, 'add', String(args.reason || 'Color-guarded fill'))) {
            return { ok: false, summary: 'Mask correction could not be applied.' };
          }
          const updatedSel = studio.selectedObject;
          if (updatedSel) {
            objectPenPaths.delete(updatedSel.id);
            const currentMask = objectMask(updatedSel, w, h);
            const freshPaths = currentMask ? maskToBezierPaths(currentMask) : [];
            if (freshPaths.length > 0) objectPenPaths.set(updatedSel.id, freshPaths);
          }
          return {
            ok: true,
            summary: `Added ${guarded.addedParts} color-matched region(s) onto "${sel.label}" mask (edge-barrier guarded)`,
            focusHint: 'mask',
          };
        }

        // Nothing nearby has the object's colour (it may have several): select around the point instead
        if (studio.segmentPrompt && !boundary) {
          const addMask = new Uint8Array(w * h);
          let addedParts = 0;
          for (const pt of pts) {
            const cands = await studio.segmentPrompt({ points: [{ x: pt.x, y: pt.y, label: 1 }] });
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            const tight = (cands ?? [])
              .filter((c) => c.pixelCount > 0 && c.nw * c.nh < 0.15 && candidateContainsPoint(c, pt))
              .sort((a, b) => a.nw * a.nh - b.nw * b.nh)[0];
            if (tight) {
              const cm = candidateToContentMask(tight, w, h);
              for (let i = 0; i < addMask.length; i++) if (cm.a[i] > addMask[i]) addMask[i] = cm.a[i];
              addedParts++;
            }
          }
          if (signal.aborted || studio.selectedObjectId !== sel.id) return { ok: false, summary: 'Selection changed' };
          if (addedParts > 0) {
            if (!commitSelection({ w, h, a: addMask }, 'add', String(args.reason || 'Fill missed mask area'))) {
              return { ok: false, summary: 'Mask correction could not be applied.' };
            }
            return {
              ok: true,
              summary: `Added ${addedParts} tight sub-part(s) onto "${sel.label}" mask`,
              focusHint: 'mask',
            };
          }
        }

        return {
          ok: false,
          summary: 'No matching unmasked object pixels found near those coordinates (prevented glass/background leak)',
        };
      } finally {
        studio.isSegmenting = false;
        aiCursor.clearTrail();
      }
    }

    case 'convert_mask_to_pen_path': {
      const sel = studio.selectedObject;
      if (!sel || !sel.maskDataUrl) {
        return { ok: false, summary: 'No active mask selection to convert to Pen Path' };
      }
      await aiCursor.clickElement(
        '[data-ai-tool="pen"]',
        'Converting mask to Cubic Bezier Pen Path…',
        240,
        signal,
        true,
      );
      if (signal.aborted) return { ok: false, summary: 'Aborted' };

      const { w, h } = maskDims();
      const currentMask = objectMask(sel, w, h);
      if (!currentMask) return { ok: false, summary: 'Selection pixels unavailable' };
      let paths = savedPenPaths(sel) ?? maskToBezierPaths(currentMask);
      let note = '';
      if (args.snap && paths.length) {
        const snapped = await snapMaskToEdges(sel, paths);
        if (signal.aborted || studio.selectedObjectId !== sel.id) return { ok: false, summary: 'Selection changed' };
        if (snapped) ({ paths, note } = snapped);
        else note = 'Its outline was not pulled onto the edges: they are too unclear or too far away.';
      }
      if (paths.length === 0) return { ok: false, summary: 'Could not vectorize mask contour' };

      aiCursor.clearTrail();
      for (const node of paths[0].nodes.slice(0, 14)) {
        if (signal.aborted) break;
        const sp = photoToScreen(node.x, node.y);
        if (sp) aiCursor.addPolyVertex(sp[0], sp[1]);
      }
      await aiCursor.wait(100, signal);
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      aiCursor.clearTrail();

      applyPathsToSceneObject(sel, paths, `Vector Pen Mask · ${sel.shortLabel}`);
      if (args.openForUser) {
        editMaskPoints(studio.selectedObject);
      } else {
        studio.activeTool = 'select';
      }
      const totalNodes = paths.reduce((acc, p) => acc + p.nodes.length, 0);
      return {
        ok: true,
        summary: `"${sel.shortLabel}" now has ${totalNodes} pen points on ${paths.length} outline(s). ${note}`.trim(),
        focusHint: 'mask',
      };
    }

    case 'edit_pen_mask_nodes': {
      const sel = studio.selectedObject;
      if (!sel || !sel.maskDataUrl) {
        return { ok: false, summary: 'No active mask selection to edit Pen nodes on' };
      }
      const rawOps = Array.isArray(args.ops) ? args.ops : [];
      if (rawOps.length === 0) return { ok: false, summary: 'Provide ops: [{ op, subPath, index, x?, y? }]' };

      const { w, h } = maskDims();
      const currentMask = objectMask(sel, w, h);
      if (!currentMask) return { ok: false, summary: 'Selection pixels unavailable' };
      const basePaths = savedPenPaths(sel) ?? maskToBezierPaths(currentMask);
      if (basePaths.length === 0) return { ok: false, summary: 'No vector Pen Path available for active mask' };

      await aiCursor.clickElement(
        '[data-ai-tool="pen"]',
        String(args.reason || 'Sculpting Bezier Pen nodes…'),
        230,
        signal,
        true,
      );
      if (signal.aborted) return { ok: false, summary: 'Aborted' };

      const paths: SubPath[] = basePaths.map((sp) => ({
        closed: sp.closed,
        nodes: sp.nodes.map((n) => ({ ...n })),
      }));

      aiCursor.clearTrail();
      for (const n of paths[0].nodes) {
        const sp = photoToScreen(n.x, n.y);
        if (sp) aiCursor.addPolyVertex(sp[0], sp[1]);
      }

      let appliedOps = 0;
      const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

      // Handles for one point, from its neighbours. The neighbours keep theirs: they already fit the edge.
      const recomputeHandles = (nodes: PathNode[], idx: number) => {
        const n = nodes.length;
        const cur = nodes[idx],
          prev = nodes[(idx - 1 + n) % n],
          next = nodes[(idx + 1) % n];
        const len = Math.hypot(next.x - prev.x, next.y - prev.y) || 1;
        const ux = (next.x - prev.x) / len,
          uy = (next.y - prev.y) / len;
        const d1 = Math.hypot(prev.x - cur.x, prev.y - cur.y) / 3,
          d2 = Math.hypot(next.x - cur.x, next.y - cur.y) / 3;
        Object.assign(cur, {
          smooth: true,
          ix: cur.x - ux * d1,
          iy: cur.y - uy * d1,
          ox: cur.x + ux * d2,
          oy: cur.y + uy * d2,
        });
      };
      /** `corner` (or the older `smooth`) when the op gives it. */
      const bend = (o: object): boolean | undefined => {
        const { corner, smooth } = o as { corner?: unknown; smooth?: unknown };
        return corner !== undefined ? !corner : smooth !== undefined ? Boolean(smooth) : undefined;
      };
      const sharpen = (n: PathNode) => {
        delete n.ix;
        delete n.iy;
        delete n.ox;
        delete n.oy;
        delete n.smooth;
      };

      for (const rawOp of rawOps.slice(0, 8)) {
        if (signal.aborted) break;
        if (!rawOp || typeof rawOp !== 'object') continue;
        const op = String((rawOp as { op?: unknown }).op ?? '');
        const spIdx = Number((rawOp as { subPath?: unknown }).subPath ?? 0);
        if (!Number.isInteger(spIdx) || !paths[spIdx]) continue;
        const nodes = paths[spIdx].nodes;
        const idx = Math.round(Number((rawOp as { index?: unknown }).index ?? -1));

        if (op === 'move' && idx >= 0 && idx < nodes.length) {
          const nx = clamp01(Number((rawOp as { x?: unknown }).x));
          const ny = clamp01(Number((rawOp as { y?: unknown }).y));
          if (!Number.isFinite(nx) || !Number.isFinite(ny)) continue;
          const fromPt = photoToScreen(nodes[idx].x, nodes[idx].y);
          const toPt = photoToScreen(nx, ny);
          if (fromPt && toPt) {
            await aiCursor.moveTo(fromPt[0], fromPt[1], 160, signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            aiCursor.dragging = true;
            aiCursor.setThought(`Dragging Pen node ${spIdx}:${idx}…`);
            await aiCursor.moveTo(toPt[0], toPt[1], 240, signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            aiCursor.dragging = false;
          }
          const dx = nx - nodes[idx].x;
          const dy = ny - nodes[idx].y;
          nodes[idx].x = nx;
          nodes[idx].y = ny;
          if (nodes[idx].ix !== undefined) nodes[idx].ix! += dx;
          if (nodes[idx].iy !== undefined) nodes[idx].iy! += dy;
          if (nodes[idx].ox !== undefined) nodes[idx].ox! += dx;
          if (nodes[idx].oy !== undefined) nodes[idx].oy! += dy;
          if (bend(rawOp) === false) sharpen(nodes[idx]);
          else if (bend(rawOp) && !nodes[idx].smooth) recomputeHandles(nodes, idx);
          applyPathsToSceneObject(sel, paths, `Pen Move ${spIdx}:${idx}`);
          appliedOps++;
        } else if (op === 'insert' && idx >= 0 && idx < nodes.length) {
          const nx = clamp01(Number((rawOp as { x?: unknown }).x));
          const ny = clamp01(Number((rawOp as { y?: unknown }).y));
          if (!Number.isFinite(nx) || !Number.isFinite(ny)) continue;
          const toPt = photoToScreen(nx, ny);
          if (toPt) {
            await aiCursor.moveTo(toPt[0], toPt[1], 180, signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            aiCursor.addClickMark(toPt[0], toPt[1], 'pos');
            await aiCursor.pulseClick(signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
          }
          // split where the curve passes closest, then drag the new point into place: the rest keeps its shape
          let t = 0.5,
            near = Infinity;
          for (let k = 1; k < 40; k++) {
            const [px, py] = segmentPoint(paths[spIdx], idx, k / 40);
            const d = Math.hypot(px - nx, py - ny);
            if (d < near) {
              near = d;
              t = k / 40;
            }
          }
          paths[spIdx] = splitSegment(paths[spIdx], idx, t);
          const added = paths[spIdx].nodes[idx + 1];
          const mx = nx - added.x,
            my = ny - added.y;
          added.x = nx;
          added.y = ny;
          if (bend(rawOp) === false) sharpen(added);
          else if (added.ix == null) {
            if (bend(rawOp)) recomputeHandles(paths[spIdx].nodes, idx + 1);
          } else {
            added.ix += mx;
            added.iy! += my;
            added.ox! += mx;
            added.oy! += my;
          }
          applyPathsToSceneObject(sel, paths, `Pen Insert ${spIdx}:${idx}`);
          appliedOps++;
        } else if (op === 'delete' && idx >= 0 && idx < nodes.length && nodes.length > 3) {
          const fromPt = photoToScreen(nodes[idx].x, nodes[idx].y);
          if (fromPt) {
            await aiCursor.moveTo(fromPt[0], fromPt[1], 160, signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
            aiCursor.addClickMark(fromPt[0], fromPt[1], 'neg');
            await aiCursor.pulseClick(signal);
            if (signal.aborted) return { ok: false, summary: 'Aborted' };
          }
          nodes.splice(idx, 1);
          // the two neighbours now share one longer curve: stretch their handles to match
          const a = nodes[(idx - 1 + nodes.length) % nodes.length],
            b = nodes[idx % nodes.length];
          const third = Math.hypot(a.x - b.x, a.y - b.y) / 3;
          const reach = (hx: number, hy: number) => third / (Math.hypot(hx, hy) || third);
          if (a.ox != null && a.oy != null) {
            const k = reach(a.ox - a.x, a.oy - a.y);
            a.ox = a.x + (a.ox - a.x) * k;
            a.oy = a.y + (a.oy - a.y) * k;
          }
          if (b.ix != null && b.iy != null) {
            const k = reach(b.ix - b.x, b.iy - b.y);
            b.ix = b.x + (b.ix - b.x) * k;
            b.iy = b.y + (b.iy - b.y) * k;
          }
          applyPathsToSceneObject(sel, paths, `Pen Delete ${spIdx}:${idx}`);
          appliedOps++;
        }
      }

      aiCursor.clearTrail();
      studio.activeTool = 'select';
      if (appliedOps === 0) {
        return { ok: false, summary: 'No valid Pen node edits were applied' };
      }
      return {
        ok: true,
        summary: `Refined ${appliedOps} Bezier Pen node(s) live on "${sel.label}" and updated vector mask cleanly`,
        focusHint: 'mask',
      };
    }

    case 'cut_pen_hole': {
      const sel = studio.selectedObject;
      if (!sel || !sel.maskDataUrl) {
        return { ok: false, summary: 'No active mask selection to cut a Pen hole from' };
      }
      const rawPts = Array.isArray(args.points) ? args.points : [];
      const pts = rawPts
        .map((p) => ({
          x: Math.max(0.005, Math.min(0.995, Number((p as { x?: unknown }).x))),
          y: Math.max(0.005, Math.min(0.995, Number((p as { y?: unknown }).y))),
        }))
        .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
        .slice(0, 12);
      if (pts.length < 3) {
        return { ok: false, summary: 'Provide at least 3 ordered {x, y} corner points tracing the hole to cut' };
      }

      await aiCursor.clickElement(
        '[data-ai-tool="pen"]',
        String(args.reason || 'Cutting clean Pen hole…'),
        220,
        signal,
        true,
      );
      if (signal.aborted) return { ok: false, summary: 'Aborted' };

      aiCursor.clearTrail();
      for (const pt of [...pts, pts[0]]) {
        if (signal.aborted) break;
        const sp = photoToScreen(pt.x, pt.y);
        if (sp) {
          await aiCursor.moveTo(sp[0], sp[1], 110, signal);
          if (signal.aborted) return { ok: false, summary: 'Aborted' };
          aiCursor.addPolyVertex(sp[0], sp[1]);
          await aiCursor.pulseClick(signal);
          if (signal.aborted) return { ok: false, summary: 'Aborted' };
        }
      }
      aiCursor.clearTrail();
      studio.activeTool = 'select';
      if (signal.aborted) return { ok: false, summary: 'Aborted' };

      const ok = await cutBezierHoleFromSceneObject(
        sel,
        pts,
        args.smooth !== false,
        String(args.reason || 'Pen cutout hole'),
      );
      if (!ok) {
        return { ok: false, summary: 'No masked pixels inside that polygon to cut out' };
      }
      return {
        ok: true,
        summary: `Cut pixel-snapped rounded Pen cutout ("${String(args.reason || 'bleed')}") from "${sel.label}" mask`,
        focusHint: 'mask',
      };
    }

    case 'edit_selected_mask': {
      const sel = studio.selectedObject;
      if (!sel) return { ok: false, summary: 'No active mask selected. Call mask_object first.' };

      const tintHex =
        typeof args.tintHex === 'string' && /^#[0-9a-f]{6}$/i.test(args.tintHex.trim())
          ? args.tintHex.trim()
          : undefined;

      // The controls come first, so the cursor has sliders to drag
      await ensureOpenUIObjectControlsMounted(sel.shortLabel || sel.label, tintHex, signal);
      if (signal.aborted || studio.selectedObjectId !== sel.id) return { ok: false, summary: 'Selection changed' };

      // Pick the swatch, then let the strength slider fade the colour in
      if (tintHex) {
        const clicked = await aiCursor.clickElement(
          '[data-ai-swatch="ai-pick"][data-swatch-target="object"][data-hex="' +
            tintHex +
            '"][data-object-id="' +
            CSS.escape(sel.id) +
            '"]',
          'Picking ' + tintHex,
          220,
          signal,
          true,
        );
        if (signal.aborted || studio.selectedObjectId !== sel.id) return { ok: false, summary: 'Selection changed' };
        if (!clicked) studio.updateObjectEdit(sel.id, { tintHex, removed: false });
        if (studio.selectedObject?.localEdit.tintHex !== tintHex) {
          return { ok: false, summary: 'Swatch did not apply to the active selection.' };
        }
      } else if (typeof args.removed === 'boolean') {
        studio.updateObjectEdit(sel.id, { removed: args.removed });
      }

      const sliderPlan: Array<{
        key:
          | 'shadows'
          | 'skinSmoothing'
          | 'teethWhitening'
          | 'tintStrength'
          | 'hue'
          | 'saturation'
          | 'brightness'
          | 'blur';
        label: string;
        min: number;
        max: number;
        unit?: string;
        target: number;
      }> = [];

      const requestedStrength =
        args.tintStrength !== undefined && Number.isFinite(Number(args.tintStrength))
          ? Math.max(0, Math.min(100, Math.round(Number(args.tintStrength))))
          : tintHex && sel.localEdit.tintStrength === 0
            ? /\b(door|panel|hood|fender|bonnet)\b/i.test(sel.label)
              ? 96
              : 84
            : null;
      if (requestedStrength !== null) {
        sliderPlan.push({
          key: 'tintStrength',
          label: 'Tint Strength',
          min: 0,
          max: 100,
          unit: '%',
          target: requestedStrength,
        });
      }
      if (args.hue !== undefined && Number.isFinite(Number(args.hue))) {
        sliderPlan.push({
          key: 'hue',
          label: 'Hue',
          min: -180,
          max: 180,
          unit: '°',
          target: Math.max(-180, Math.min(180, Math.round(Number(args.hue)))),
        });
      }
      if (args.saturation !== undefined && Number.isFinite(Number(args.saturation))) {
        sliderPlan.push({
          key: 'saturation',
          label: 'Saturation',
          min: -100,
          max: 100,
          target: Math.max(-100, Math.min(100, Math.round(Number(args.saturation)))),
        });
      }
      if (args.brightness !== undefined && Number.isFinite(Number(args.brightness))) {
        sliderPlan.push({
          key: 'brightness',
          label: 'Brightness',
          min: -60,
          max: 60,
          target: Math.max(-60, Math.min(60, Math.round(Number(args.brightness)))),
        });
      }
      for (const [key, label, min] of [
        ['shadows', 'Shadows', -100],
        ['skinSmoothing', 'Skin smoothing', 0],
        ['teethWhitening', 'Reduce tooth yellow', 0],
      ] as const) {
        const value = args[key];
        if (typeof value === 'number' && Number.isFinite(value)) {
          sliderPlan.push({ key, label, min, max: 100, target: Math.max(min, Math.min(100, Math.round(value))) });
        }
      }
      if (args.blur !== undefined && Number.isFinite(Number(args.blur))) {
        sliderPlan.push({
          key: 'blur',
          label: 'Blur',
          min: 0,
          max: 20,
          unit: 'px',
          target: Math.max(0, Math.min(20, Math.round(Number(args.blur)))),
        });
      }

      const appliedSummary: string[] = [];
      if (tintHex) appliedSummary.push(`tintHex=${tintHex}`);
      for (const s of sliderPlan) {
        if (signal.aborted) break;
        const from = studio.selectedObject?.localEdit[s.key] ?? 0;
        await aiCursor.dragElementSlider({
          selector: `[data-ai-control="obj:${s.key}"]`,
          label: s.label,
          min: s.min,
          max: s.max,
          from,
          to: s.target,
          unit: s.unit,
          signal,
          useInput: true,
          stillValid: () => studio.selectedObjectId === sel.id,
          onStep: (v) => studio.updateObjectEdit(sel.id, { [s.key]: v, removed: false }),
        });
        if (signal.aborted || studio.selectedObjectId !== sel.id) return { ok: false, summary: 'Selection changed' };
        if (studio.selectedObject?.localEdit[s.key] !== s.target) {
          return { ok: false, summary: 'Could not verify ' + s.key + ' on the selected mask.' };
        }
        appliedSummary.push(`${s.key}=${s.target}`);
      }

      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      if (typeof args.removed === 'boolean' && !tintHex) {
        if (studio.selectedObject?.localEdit.removed !== args.removed) {
          return { ok: false, summary: 'Mask visibility change did not apply.' };
        }
        appliedSummary.push('removed=' + args.removed);
      }
      if (args.opacity !== undefined && Number.isFinite(Number(args.opacity))) {
        const op = Math.max(0, Math.min(100, Math.round(Number(args.opacity))));
        studio.updateObjectEdit(sel.id, { opacity: op });
        if (studio.selectedObject?.localEdit.opacity !== op) {
          return { ok: false, summary: 'Mask opacity change did not apply.' };
        }
        appliedSummary.push(`opacity=${op}`);
      }

      if (!appliedSummary.length) return { ok: false, summary: 'No valid mask adjustments supplied.' };
      studio.pushSnapshot(`AI edit ${sel.shortLabel}`);
      return {
        ok: true,
        summary: sel.panelSelection
          ? 'Verified panel settings ' + appliedSummary.join(', ') + '. Keep the existing selection unchanged.'
          : `Verified settings for "${sel.label}": ${appliedSummary.join(', ')}. Inspect the edited area and finish if the request is satisfied.`,
        focusHint: 'mask',
      };
    }

    case 'separate_mask_to_layer': {
      const sel = studio.selectedObject;
      if (!sel || !sel.maskDataUrl || !studio.uploadedImageUrl) {
        return { ok: false, summary: 'No active mask selection to separate into a layer' };
      }
      const maskUrl = selectionMaskUrl(sel);
      if (!maskUrl) return { ok: false, summary: 'Could not extract selection mask PNG' };
      const name = String(args.name || `${sel.label} layer`).trim();
      aiCursor.setThought(`Creating "${name}" layer…`);
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      const cr = studio.contentRect;
      const layer = studio.addLayer(
        {
          name,
          kind: 'cutout',
          imageUrl: studio.uploadedImageUrl,
          maskDataUrl: maskUrl,
          maskEnabled: true,
          bounds: {
            x: Math.max(0, (sel.box.x - cr.x) / Math.max(1e-5, cr.w)),
            y: Math.max(0, (sel.box.y - cr.y) / Math.max(1e-5, cr.h)),
            w: Math.min(1, sel.box.w / Math.max(1e-5, cr.w)),
            h: Math.min(1, sel.box.h / Math.max(1e-5, cr.h)),
          },
          transform: defaultLayerTransform(),
          visible: true,
          opacity: 100,
          blendMode: 'source-over',
        },
        `Separate ${name}`,
      );
      return {
        ok: true,
        summary: `Created separate non-destructive layer "${name}" (id: ${layer.id}) with editable Layer Mask`,
        focusHint: 'layer',
        layerId: layer.id,
      };
    }

    case 'refine_mask_edges': {
      const sel = studio.selectedObject;
      if (!sel) return { ok: false, summary: 'No active mask to refine' };
      if (args.edgeRefine && studio.refineSelectedEdge) {
        await studio.refineSelectedEdge(
          { radius: 10, smooth: 3, strokes: [], shift: 0, decontaminate: true },
          'AI Refine Edge',
        );
        return { ok: true, summary: `Refined edges of "${sel.label}"`, focusHint: 'mask' };
      }
      if (studio.refineSelectedMask) {
        const expandPx = Number.isFinite(Number(args.expandPx)) ? Number(args.expandPx) : undefined;
        const featherPx = Number.isFinite(Number(args.featherPx)) ? Number(args.featherPx) : undefined;
        await studio.refineSelectedMask({ expandPx, featherPx }, 'AI Refine Mask');
        return {
          ok: true,
          summary: `Adjusted mask expand=${expandPx ?? 0}px, feather=${featherPx ?? 0}px`,
          focusHint: 'mask',
        };
      }
      return { ok: false, summary: 'Mask refinement handler unavailable' };
    }

    case 'manage_mask': {
      const action = String(args.action ?? '');
      const op: SelectOp = ['add', 'subtract', 'intersect'].includes(String(args.op)) ? (args.op as SelectOp) : 'new';
      if (action === 'subject' || action === 'sky' || action === 'background') {
        const made = await addAiMask(action, op);
        return made
          ? { ok: true, summary: `Mask "${made.shortLabel}" is selected`, focusHint: 'mask' }
          : { ok: false, summary: `No ${action} mask could be made` };
      }
      if (action === 'linear' || action === 'radial') {
        const n = (v: unknown, d: number) => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : d);
        const at = (v: unknown, d: number) => Math.max(0, Math.min(1, n(v, d)));
        const ok = commitGradient(
          action === 'linear'
            ? { kind: 'linear', x0: at(args.x0, 0.5), y0: at(args.y0, 0), x1: at(args.x1, 0.5), y1: at(args.y1, 0.45) }
            : {
                kind: 'radial',
                cx: at(args.cx, 0.5),
                cy: at(args.cy, 0.5),
                rx: Math.max(0.01, at(args.rx, 0.28)),
                ry: Math.max(0.01, at(args.ry, 0.32)),
                feather: Math.max(0, Math.min(100, n(args.feather, 60))),
              },
          op,
        );
        if (ok && studio.selectedObjectId) activateMask(studio.selectedObjectId);
        return ok
          ? { ok, summary: `Mask "${studio.selectedObject?.shortLabel}" is selected`, focusHint: 'mask' }
          : { ok, summary: 'The gradient left nothing selected' };
      }
      const mask = studio.sceneObjects.find((o) => o.id === (args.maskId ?? studio.selectedObjectId) && o.maskDataUrl);
      if (!mask) return { ok: false, summary: 'No such mask. Use an id from "masks", or select one first.' };
      const name = mask.shortLabel;
      if (action === 'delete')
        return deleteMask(mask.id)
          ? { ok: true, summary: `Deleted mask "${name}"` }
          : { ok: false, summary: 'Effects still use this mask. Remove them first.' };
      activateMask(mask.id);
      if (action === 'select') return { ok: true, summary: `Selected "${name}"`, focusHint: 'mask' };
      if (action === 'rename') {
        if (!String(args.name ?? '').trim()) return { ok: false, summary: 'Give the new name' };
        saveMask(mask.id, String(args.name));
        return { ok: true, summary: `Renamed "${name}" to "${studio.selectedObject?.shortLabel}"`, focusHint: 'mask' };
      }
      if (action === 'duplicate') {
        duplicateMask(mask.id);
        return { ok: true, summary: `Duplicated "${name}". The copy is selected.`, focusHint: 'mask' };
      }
      if (action === 'invert') {
        if (!studio.refineSelectedMask) return { ok: false, summary: 'Mask refinement handler unavailable' };
        await studio.refineSelectedMask({ inverted: !mask.maskInverted }, 'Invert Mask');
        return { ok: true, summary: `Inverted "${name}"`, focusHint: 'mask' };
      }
      if (action === 'combine') {
        if (op === 'new') return { ok: false, summary: 'Combine needs op add, subtract or intersect' };
        return combineMasks(mask.id, String(args.otherId ?? ''), op)
          ? { ok: true, summary: `Combined into "${name}" (${op})`, focusHint: 'mask' }
          : { ok: false, summary: 'Nothing left, or no such otherId' };
      }
      if (action === 'adjust') {
        const adj: Partial<LocalAdj> = {};
        for (const s of LOCAL_SLIDERS) {
          const v = Number((args.adjust as Record<string, unknown> | undefined)?.[s.key] ?? NaN);
          if (Number.isFinite(v)) adj[s.key] = Math.round(Math.max(s.min, Math.min(s.max, v)));
        }
        if (!Object.keys(adj).length) return { ok: false, summary: 'No valid adjustments given' };
        setMaskAdjustment(mask.id, adj);
        studio.pushSnapshot(`${name}: AI adjustment`);
        return { ok: true, summary: `Adjusted "${name}": ${JSON.stringify(adj)}`, focusHint: 'mask' };
      }
      return { ok: false, summary: `Unknown mask action "${action}"` };
    }

    case 'fill_color':
      return fillColor(args);

    case 'adjustment_layer':
      return adjustmentLayer(args);

    case 'gradient_recolor': {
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
    }

    case 'set_layer_blend': {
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
    }

    case 'set_layer_opacity': {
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
    }

    case 'add_layer_smart_filter': {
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
    }

    case 'transform_layer': {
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
    }

    case 'manage_layer': {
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
    }

    case 'add_text_layer': {
      const text = String(args.text ?? '').trim();
      if (!text) return { ok: false, summary: 'Missing text content' };
      const x = Number.isFinite(Number(args.x)) ? Math.max(0.05, Math.min(0.95, Number(args.x))) : 0.5;
      const y = Number.isFinite(Number(args.y)) ? Math.max(0.05, Math.min(0.95, Number(args.y))) : 0.16;
      const styleId = String(args.style ?? 'title');
      const style = TEXT_STYLES.find((s) => s.id === styleId) ?? TEXT_STYLES[0];
      const patch: Record<string, unknown> = { ...structuredClone(style?.patch ?? {}), text };
      if (typeof args.color === 'string' && /^#[0-9a-f]{6}$/i.test(args.color)) patch.color = args.color;

      await aiCursor.clickElement('[data-ai-tool="text"]', 'Picking Type tool…', 230, signal, true);
      if (signal.aborted) return { ok: false, summary: 'Aborted' };

      const sp = photoToScreen(x, y);
      if (sp) {
        await aiCursor.moveTo(sp[0], sp[1], 240, signal);
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
        await aiCursor.pulseClick(signal);
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
      }
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      studio.addTextLayer(x, y, patch, false);
      return { ok: true, summary: `Added editable 2D text layer "${text}"`, focusHint: 'layer' };
    }

    case 'place_surface_text': {
      if (!studio.uploadedImageUrl) return { ok: false, summary: 'No photo open' };
      const text = String(args.text ?? '').trim();
      const surface = String(args.surface ?? 'surface').trim();
      if (!text) return { ok: false, summary: 'Missing text to project' };

      studio.isSegmenting = true;
      aiCursor.clearTrail();
      try {
        await aiCursor.clickElement('[data-ai-tool="text"]', 'Picking Type tool…', 230, signal, true);
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        aiCursor.setThought(`Mapping ${surface} 3D perspective…`);
        const quad = await locateSurfaceQuadWithVision(surface);
        if (!quad) return { ok: false, summary: `Could not locate 3D plane on "${surface}"` };
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        await traceSurface(quad, signal);
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        const luma = await sampleQuadSurfaceLuminance(studio.uploadedImageUrl, quad);
        const autoColor = luma < 115 ? '#f5f5f5' : '#18181b';
        const color = typeof args.color === 'string' && /^#[0-9a-f]{6}$/i.test(args.color) ? args.color : autoColor;
        const curve = Number.isFinite(Number(args.curve)) ? Math.max(-0.35, Math.min(0.35, Number(args.curve))) : 0;

        const rendered = await renderSurfaceTextLayer({
          text,
          quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
          color,
          displaceStrength: quad.displaceStrength,
          shadingTransfer: luma < 115 ? 0.22 : 0.45,
          curve,
          sourceImageUrl: studio.uploadedImageUrl,
        });
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
        if (!rendered) return { ok: false, summary: 'Failed to project surface text' };

        const defaultBlend: BlendMode = luma < 115 ? 'source-over' : 'multiply';
        const blendMode: BlendMode =
          typeof args.blendMode === 'string' && VALID_BLEND_MODES.has(args.blendMode as BlendMode)
            ? (args.blendMode as BlendMode)
            : defaultBlend;

        const layer = studio.addLayer(
          {
            name: `"${text.slice(0, 18)}" on ${surface}`,
            kind: 'cutout',
            imageUrl: rendered.imageUrl,
            maskDataUrl: null,
            maskEnabled: false,
            bounds: rendered.bounds,
            transform: defaultLayerTransform(),
            visible: true,
            opacity: luma < 115 ? 92 : 88,
            blendMode,
            surfaceText: {
              text,
              quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
              color,
              displaceStrength: quad.displaceStrength,
              curve,
            },
          },
          `Surface Text: "${text}"`,
        );
        studio.activeTool = 'move';
        return {
          ok: true,
          summary: `Projected "${text}" onto ${surface} (surface luma=${Math.round(luma)}, blend=${blendMode}, layerId=${layer.id}). Inspect canvas to verify contrast & placement!`,
          focusHint: 'layer',
          layerId: layer.id,
        };
      } finally {
        studio.isSegmenting = false;
        aiCursor.clearTrail();
      }
    }

    case 'place_surface_graphic': {
      if (!studio.uploadedImageUrl) return { ok: false, summary: 'No photo open' };
      const graphicPrompt = String(args.graphicPrompt ?? args.prompt ?? '').trim();
      const surface = String(args.surface ?? 'surface').trim();
      if (!graphicPrompt) return { ok: false, summary: 'Missing graphicPrompt' };

      studio.isSegmenting = true;
      aiCursor.clearTrail();
      try {
        aiCursor.setThought(`Designing standalone graphic…`);
        const cleanBase = studio.getCanvasDataUrl?.('image/jpeg', 0.75, 0.4) ?? '';
        const genPrompt = `Generate ONLY a clean, flat, front-facing, full-bleed, vivid graphic artwork/banner/poster for: "${graphicPrompt}". No vehicle, no wall, no background photo, no perspective tilt — just the flat graphic design filling the entire rectangular frame cleanly with crisp contrast and vibrant colors.`;
        const graphicUrl = await nanoBananaRaw(genPrompt, cleanBase, null);
        if (!graphicUrl) return { ok: false, summary: 'Failed to generate standalone graphic' };
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        await aiCursor.clickElement('[data-ai-tool="pen"]', `Mapping ${surface} 3D plane…`, 230, signal, true);
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        aiCursor.setThought(`Mapping ${surface} 3D perspective…`);
        const quad = await locateSurfaceQuadWithVision(surface);
        if (!quad) return { ok: false, summary: `Could not locate 3D plane on "${surface}"` };
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        await traceSurface(quad, signal);
        if (signal.aborted) return { ok: false, summary: 'Aborted' };

        const luma = await sampleQuadSurfaceLuminance(studio.uploadedImageUrl, quad);
        // Multiply turns everything black on dark paint: use Normal there, with some of the surface's shading
        const autoBlend: BlendMode = luma < 120 ? 'source-over' : 'multiply';
        const requestedBlend = String(args.blendMode ?? 'auto');
        const blendMode: BlendMode =
          requestedBlend !== 'auto' && VALID_BLEND_MODES.has(requestedBlend as BlendMode)
            ? (requestedBlend as BlendMode)
            : autoBlend;

        const rendered = await renderSurfaceTextLayer({
          text: String(args.name || 'Graphic'),
          graphicImageUrl: graphicUrl,
          quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
          color: '#ffffff',
          displaceStrength: quad.displaceStrength,
          shadingTransfer: luma < 120 ? 0.18 : 0.4,
          sourceImageUrl: studio.uploadedImageUrl,
        });
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
        if (!rendered) return { ok: false, summary: 'Failed to project graphic onto surface' };

        const layerName = String(args.name || `Graphic on ${surface}`).slice(0, 32);
        const layer = studio.addLayer(
          {
            name: layerName,
            kind: 'cutout',
            imageUrl: rendered.imageUrl,
            maskDataUrl: null,
            maskEnabled: false,
            bounds: rendered.bounds,
            transform: defaultLayerTransform(),
            visible: true,
            opacity: luma < 120 ? 94 : 92,
            blendMode,
            surfaceText: {
              text: layerName,
              graphicImageUrl: graphicUrl,
              quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
              color: '#ffffff',
              displaceStrength: quad.displaceStrength,
            },
          },
          `Place ${layerName}`,
        );
        studio.activeTool = 'move';
        return {
          ok: true,
          summary: `Placed movable perspective layer "${layerName}" (layerId=${layer.id}, surface luma=${Math.round(luma)}, blend=${blendMode}). Inspect live canvas to verify visibility, contrast, and alignment!`,
          focusHint: 'layer',
          layerId: layer.id,
        };
      } finally {
        studio.isSegmenting = false;
        aiCursor.clearTrail();
      }
    }

    case 'remove_object': {
      const target = String(args.target ?? '').trim();
      if (target) {
        const found = await executeStudioTool('mask_object', { target, exclude: args.exclude }, ctx);
        if (!found.ok) return found;
      }
      const obj = studio.selectedObject;
      if (!obj?.maskDataUrl) return { ok: false, summary: 'Name the target, or select it first' };
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      aiCursor.setThought(thought || `Removing ${obj.shortLabel}…`);
      return { ...(await removeObject(obj, signal).catch(modelFailed)), focusHint: 'layer' };
    }

    case 'copy_object': {
      const layerId = String(args.layerId ?? '').trim();
      const target = String(args.target ?? '').trim();
      const box = readBox(args.box);
      if (args.box != null && !box) return { ok: false, summary: 'Invalid copy destination.' };
      if (!layerId && target) {
        const found = await executeStudioTool('mask_object', { target, exclude: args.exclude }, ctx);
        if (!found.ok) return found;
      }
      if (signal.aborted || aiCursor.run?.pending) return { ok: false, summary: 'Cancelled' };
      return { ...(await copyObject(layerId, box, signal)), focusHint: 'layer' };
    }

    case 'add_object': {
      const prompt = String(args.prompt ?? '').trim();
      if (!prompt) return { ok: false, summary: 'Describe the new thing in prompt' };
      const name =
        String(args.name ?? '')
          .trim()
          .slice(0, 40) || 'New object';
      const box = readBox(args.box) ?? { x0: 0.3, y0: 0.3, x1: 0.7, y1: 0.7 };
      const at = photoToScreen((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2);
      if (at) await aiCursor.moveTo(at[0], at[1], 240, signal);
      aiCursor.setThought(thought || `Drawing ${name}…`);
      const room = { w: box.x1 - box.x0, h: box.y1 - box.y0 };
      const spot = { at: at ? { x: at[0], y: at[1] } : undefined, room };
      const added = addObject(prompt, name, args.isGreen === true, spot, signal).catch(modelFailed);
      return { ...(await added), focusHint: 'layer' };
    }

    case 'remove_photo_background': {
      aiCursor.setThought('Isolating the photo subject.');
      return removePhotoBackground(String(args.subject ?? '').trim(), signal).catch(modelFailed);
    }

    case 'mask_layer_subject': {
      const id = String(args.layerId ?? layerScope.layer?.id ?? '');
      aiCursor.setThought('Isolating the layer subject.');
      const result = await editLayerPixels(id, String(args.subject ?? '').trim(), null, signal).catch(modelFailed);
      return { ...result, focusHint: 'layer' };
    }

    case 'generative_image_edit': {
      const prompt = String(args.prompt ?? '').trim();
      if (!prompt) return { ok: false, summary: 'Missing generative prompt' };
      if (args.layerId != null || args.target === 'layer') {
        const id = String(args.layerId ?? layerScope.layer?.id ?? '');
        aiCursor.setThought('Editing the isolated layer.');
        const result = await editLayerPixels(id, String(args.subject ?? '').trim(), prompt, signal).catch(modelFailed);
        return { ...result, focusHint: 'layer' };
      }
      const mode = String(args.mode ?? (studio.selectedObject?.maskDataUrl ? 'inpaint' : 'direct-edit'));
      const provider =
        mode === 'replace-bg'
          ? 'ideogram-replace-bg'
          : mode === 'relight'
            ? 'ai-relight'
            : mode === 'inpaint'
              ? 'ideogram-inpaint'
              : 'direct-edit';
      aiCursor.setThought(thought || 'Redrawing with AI…');
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      const out = await executeModelPass({
        provider,
        prompt,
        targetObjectId: studio.selectedObject?.id,
        signal,
      });
      if (!out) return { ok: false, summary: 'Generative pass returned no image' };
      return {
        ok: true,
        summary: `The image model redrew ${mode === 'inpaint' ? 'the selected area' : 'the picture'} as a new layer. Check that nothing else in the photo changed`,
        focusHint: 'layer',
      };
    }

    case 'crop_or_transform': {
      const done: string[] = [];
      if (args.reset) {
        studio.resetAll();
        return { ok: true, summary: 'Reset all adjustments & edits', focusHint: 'photo' };
      }
      if (args.autoTone && studio.runAutoTone) {
        studio.runAutoTone();
        done.push('autoTone');
      }
      if (
        typeof args.aspect === 'string' &&
        ['free', '1:1', '4:5', '16:9', '9:16', '3:2', '4:3'].includes(args.aspect)
      ) {
        await aiCursor.clickElement('[data-ai-tool="crop"]', `Picking Crop tool (${args.aspect})…`, 230, signal, true);
        if (signal.aborted) return { ok: false, summary: 'Aborted' };
        studio.setCropAspect(args.aspect as CropTransformState['aspect']);
        done.push(`aspect=${args.aspect}`);
      }
      if (args.rotate90 === 90 || args.rotate90 === -90) {
        studio.rotate90(args.rotate90);
        done.push(`rotate=${args.rotate90}`);
      }
      if (typeof args.flipH === 'boolean' && args.flipH !== studio.transform.flipH) {
        studio.transform = { ...studio.transform, flipH: args.flipH };
        studio.pushSnapshot('Flip Horizontal');
        done.push('flipH');
      }
      if (typeof args.flipV === 'boolean' && args.flipV !== studio.transform.flipV) {
        studio.transform = { ...studio.transform, flipV: args.flipV };
        studio.pushSnapshot('Flip Vertical');
        done.push('flipV');
      }
      return done.length > 0
        ? { ok: true, summary: `Applied transform: ${done.join(', ')}`, focusHint: 'photo' }
        : { ok: false, summary: 'No transform parameters provided' };
    }

    case 'open_openui_panel': {
      const panel = String(args.panel ?? '').toLowerCase();
      if (panel === 'export') {
        const preset = String(args.exportPreset ?? 'png');
        await streamProgram(buildExportCardProgram(preset), 8);
        return { ok: true, summary: `Opened interactive OpenUI ExportCard (${preset})`, focusHint: 'export' };
      }
      const validPanels: BuiltinConsoleId[] = [
        'curves',
        'colorlab',
        'crop',
        'lens',
        'typography',
        'relight',
        'layers',
        'backdrop',
        'inpaint',
      ];
      if (validPanels.includes(panel as BuiltinConsoleId)) {
        await streamBuiltinConsole(panel as BuiltinConsoleId);
        return { ok: true, summary: `Opened OpenUI ${panel} console`, focusHint: 'panel' };
      }
      return { ok: false, summary: `Unknown OpenUI panel "${panel}"` };
    }

    case 'export_file': {
      const fmt = String(args.format ?? 'png').toLowerCase();
      const quality = Number.isFinite(Number(args.quality))
        ? Math.max(0.1, Math.min(1, Number(args.quality) / 100))
        : 0.92;
      if (!studio.exportReady()) return { ok: false, summary: 'Waiting for layers to render' };
      if (fmt === 'cutout') {
        const obj = studio.selectedObject;
        if (!obj?.maskDataUrl) return { ok: false, summary: 'Select the subject before exporting a cutout.' };
        const png = studio.getNativeExportDataUrl?.({ mime: 'image/png', cutoutObjectId: obj.id });
        if (!png?.dataUrl) return { ok: false, summary: 'Cutout mask unavailable. Do not export the full photo.' };
        if (!(await saveFile('vibegraph-cutout.png', png.dataUrl))) return { ok: false, summary: 'Export cancelled' };
        studio.showToast('Exported transparent PNG', 'success', 2000);
        return { ok: true, summary: 'Exported transparent PNG', focusHint: 'export' };
      }
      if (fmt === 'psd') {
        if (!(await saveAsPsd())) return { ok: false, summary: 'PSD not saved' };
        return { ok: true, summary: 'Exported layered PSD file', focusHint: 'export' };
      }
      const mime = fmt === 'jpg' || fmt === 'jpeg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png';
      const ext = fmt === 'jpg' || fmt === 'jpeg' ? 'jpg' : fmt === 'webp' ? 'webp' : 'png';
      const dataUrl = studio.getNativeExportDataUrl?.({ mime, quality, scaleMode: 'native' })?.dataUrl;
      if (!dataUrl) return { ok: false, summary: 'Canvas export unavailable' };
      if (!(await saveFile('vibegraph-export.' + ext, dataUrl))) return { ok: false, summary: 'Export cancelled' };
      studio.showToast(`Exported ${ext.toUpperCase()}`, 'success', 2000);
      return { ok: true, summary: `Downloaded ${ext.toUpperCase()} export`, focusHint: 'export' };
    }

    default:
      return { ok: false, summary: `Unknown tool "${toolName}"` };
  }
}
