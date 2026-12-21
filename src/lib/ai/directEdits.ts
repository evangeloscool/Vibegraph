import { traceSurface } from './traceSurface';
import { alphaToMask } from '../util/canvas';
import { saveFile } from '../io/saveFile';
import { requestsWholePhoto } from './editScope';
import { reviewSelectedMask } from './maskReview';
import { selectPanel } from './panelMask';
import { pickBestCandidate } from './maskCandidates';
/**
 * Typed requests ("make it moodier", "turn the jeans red"): works out what to change, applies it,
 * and streams follow-up controls. Also runs suggestion cards.
 */
import { buildContextualFollowUpConsole, type EditCategory } from '../openui/objectConsoles';
import type { SceneObject } from '../selection/sceneObjects';
import { defaultLayerTransform, studio, type SuggestionActionPayload } from '../studio.svelte';
import { matchToolIntent } from '../openui/toolConsoles';
import { executeModelPass, nanoBananaRaw } from './imageModels';
import { removeObject } from './objectEdits';
import { aiErrorText } from './aiError';
import { aiCursor } from './aiCursor.svelte';
import { addAiMask } from '../local/aiMasks';
import { setMaskAdjustment } from '../selection/masks';
import type { LocalSliderKey } from '../local/localAdjustments';
import { saveAsPsd } from '../io/psd';
import {
  locatePolygonWithVision,
  locateSurfaceQuadWithVision,
  locateTargetWithVision,
  reviewCompletedEditWithVision,
  verifyMaskWithVision,
} from './visionLocate';
import {
  commitSelection,
  magicWand,
  maskDims,
  objectMask,
  polygonMask,
  type ContentMask,
} from '../selection/classicSelect';
import { askUserStepViaOpenUI } from './stepPlanner.svelte';
import { renderSurfaceTextLayer } from '../text/surfaceText';
import type { EdgeTamMaskCandidate } from '../selection/edgeTam';
import { hasInstruction } from './intent';
import { surfaceProgram, generateOpenUIConsole, runPanelTurn, streamBuiltinConsole, streamProgram } from './panels';
import { TEXT_STYLES } from '../text/textLayers';
import { agentRequestError, runAutonomousStudioAgent } from './studioAgent';
import { executeStudioTool } from './studioTools';
import { suppressAiAutoApplyForNextRun } from '../openui/aiApply';

import { COLOR_KEYWORDS, gradientStops } from './gradient';

function findNamedColor(q: string): { name: string; hex: string } | null {
  for (const [name, hex] of Object.entries(COLOR_KEYWORDS)) {
    if (new RegExp(`\\b${name}\\b`, 'i').test(q)) {
      return { name, hex };
    }
  }
  return null;
}

function findMentionedObject(q: string): SceneObject | null {
  const lower = q.toLowerCase();
  let best: { obj: SceneObject; score: number } | null = null;
  for (const obj of studio.sceneObjects) {
    if (obj.localEdit.removed) continue;
    const words = `${obj.label} ${obj.shortLabel} ${obj.category}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3);
    for (const w of words) {
      if (new RegExp(`\\b${w}\\b`, 'i').test(lower)) {
        const score = w.length + (obj.category === 'part' ? 10 : 0);
        if (!best || score > best.score) {
          best = { obj, score };
        }
      }
    }
  }
  return best?.obj ?? null;
}

function inferEditCategory(instruction: string): {
  category: EditCategory;
  color?: { name: string; hex: string };
} {
  const q = instruction.toLowerCase();
  const color = findNamedColor(q);
  if (color && !/\b(sky|sunset|character|hat|person|wall|marble|tokyo|background)\b/i.test(q)) {
    return { category: 'color', color };
  }
  if (color && /\b(change|turn|make|tint|paint|recolor)\b/i.test(q) && !/\b(wear|add|put on)\b/i.test(q)) {
    return { category: 'color', color };
  }
  if (/\b(instead of|label|subtitle|headline|text|wording)\b/i.test(q)) {
    return { category: 'label' };
  }
  if (/\b(remove|erase|delete|clean up)\b/i.test(q)) {
    return { category: 'removal' };
  }
  if (/\b(background|backdrop|marble|tokyo|cyclorama|plaster|terracotta)\b/i.test(q)) {
    return { category: 'backdrop' };
  }
  if (/\b(add|wear|put|character|hat|person|sunglasses|shadow|rays|haze|droplets|flowers|tree)\b/i.test(q)) {
    return { category: 'addition' };
  }
  if (/\b(light|relight|bright|dark|moody|warm|cool|blur|bokeh|contrast|cinematic)\b/i.test(q)) {
    return { category: 'atmosphere' };
  }
  return { category: 'general' };
}

/** Streams the controls and ideas that follow an edit: from the AI when there is a key, built in otherwise. */
async function streamSmartFollowUpUI(opts: {
  editSummary: string;
  category: EditCategory;
  colorName?: string;
  colorHex?: string;
  selectedObj: SceneObject | null;
  usedLiveAi: boolean;
  editedImageUrl?: string | null;
}) {
  const fallbackProgram = buildContextualFollowUpConsole({
    editSummary: opts.editSummary,
    category: opts.category,
    colorName: opts.colorName,
    colorHex: opts.colorHex,
    selectedObj: opts.selectedObj,
    usedLiveAi: opts.usedLiveAi,
  });

  const imageDataUrl =
    opts.editedImageUrl ?? (studio.getCanvasDataUrl ? studio.getCanvasDataUrl('image/jpeg', 0.85, 1) : null);

  const followUpPrompt = [
    `The user just applied this photo edit: "${opts.editSummary}" (category: ${opts.category}${
      opts.colorName ? `, color: ${opts.colorName}` : ''
    }${opts.selectedObj ? `, target: ${opts.selectedObj.label}` : ''}).`,
    'Inspect the updated photo and generate a ZERO-TEXT OpenUI Lang Console with, in order:',
    opts.category === 'color'
      ? '1) Section "Recommended": ColorSwatchGrid of 6 shades in that color family + ObjectSlider tintStrength, hue, saturation, brightness (OMIT the last value argument on sliders so you do NOT overwrite current values).'
      : opts.category === 'atmosphere'
        ? '1) Section "Recommended": only the 2-4 ToneSlider controls that matter for this edit (OMIT value argument to display live current values without double-applying; NEVER emit LayerBlendControl).'
        : '1) DO NOT emit any ToneSlider with a value argument (do NOT mutate global Exposure/Contrast/Warmth when the user only edited a specific element!). Instead emit Section("Quick Tools", "", [ToolCatalog(["panel:layers", "panel:crop", "panel:relight", "util:split"], "photo")]).',
    `2) Section "AI Presets": one SmartPresets(${opts.selectedObj && opts.category === 'color' ? '"object"' : '"photo"'}, [...]) with 3-4 optional 1-click presets.`,
    '3) A SuggestionDeck(2, [...]) with 2-4 scene-specific next steps that improve THIS updated scene.',
    'NEVER output prose, explanations, or text input boxes.',
  ].join(' ');

  if (opts.category !== 'atmosphere') {
    suppressAiAutoApplyForNextRun();
  }

  await runPanelTurn({
    label: opts.editSummary,
    kind: 'update',
    ask: followUpPrompt,
    baseline: fallbackProgram,
    imageDataUrl,
  });
}

/**
 * Masking requests ("mask the subject", "darken the background"): selects the area on this computer,
 * opens the Masks panel and sets the sliders that were asked for.
 */
function handleAiMaskRequest(rawInput: string): boolean {
  const q = rawInput.trim().toLowerCase();
  if (!studio.hasImage) return false;
  // Don't hijack generative replacements like "change the background to Tokyo" or "remove the person"
  if (
    /\b(replace|swap|instead of|remove|erase|delete|change (the )?(background|sky) to|turn .* into|put|add)\b/i.test(q)
  ) {
    return false;
  }

  let source: 'subject' | 'sky' | 'background' | null = null;
  if (/\bsky\b/i.test(q)) source = 'sky';
  else if (/\b(background|bg|backdrop)\b/i.test(q)) source = 'background';
  else if (/\b(subject|person|foreground|model|portrait|woman|man|girl|boy|people)\b/i.test(q)) source = 'subject';
  if (!source) return false;

  const wantsMaskOnly = /\b(mask|select|isolate|highlight|find)\b/i.test(q);
  const localSteps: Array<{ key: LocalSliderKey; label: string; min: number; to: number }> = [];
  if (/\b(darken|darker|dim|moody|moodier)\b/i.test(q))
    localSteps.push({ key: 'exposure', label: 'Exposure', min: -100, to: -32 });
  if (/\b(brighten|brighter|lighter|lift|pop)\b/i.test(q))
    localSteps.push({ key: 'exposure', label: 'Exposure', min: -100, to: 26 });
  if (/\b(warm|warmer|golden|sunset)\b/i.test(q)) localSteps.push({ key: 'warmth', label: 'Temp', min: -100, to: 28 });
  if (/\b(cool|cooler|cold|blue|bluer)\b/i.test(q))
    localSteps.push({ key: 'warmth', label: 'Temp', min: -100, to: -26 });
  if (/\b(desaturate|black and white|b&w|monochrome|muted)\b/i.test(q))
    localSteps.push({ key: 'saturation', label: 'Saturation', min: -100, to: -85 });
  else if (/\b(vibrant|saturate|saturated|pop|rich|vivid)\b/i.test(q))
    localSteps.push({ key: 'saturation', label: 'Saturation', min: -100, to: 30 });
  if (/\b(contrast|punchy|dramatic)\b/i.test(q))
    localSteps.push({ key: 'contrast', label: 'Contrast', min: -100, to: 28 });
  if (/\b(sharp|sharpen|crisp|clarity|detail)\b/i.test(q))
    localSteps.push({ key: 'clarity', label: 'Clarity', min: -100, to: 26 });

  if (!wantsMaskOnly && localSteps.length === 0) return false;

  const targetSource = source;
  const labelName = targetSource === 'sky' ? 'Sky' : targetSource === 'background' ? 'Background' : 'Subject';
  const targetPoint: [number, number] =
    targetSource === 'sky' ? [0.5, 0.2] : targetSource === 'background' ? [0.15, 0.3] : [0.5, 0.5];

  aiCursor.enqueue(async (signal) => {
    aiCursor.label = `Masking ${labelName}…`;
    const canvas = document.querySelector<HTMLElement>('[data-main-canvas]');
    if (canvas) {
      const r = canvas.getBoundingClientRect();
      await aiCursor.moveTo(r.left + r.width * targetPoint[0], r.top + r.height * targetPoint[1], 280, signal);
    }
    if (signal.aborted) return;
    await aiCursor.pulseClick(signal);
    if (signal.aborted) return;

    const mask = await addAiMask(targetSource);
    if (!mask || signal.aborted) return;

    studio.openSidePanel?.('masks');
    studio.showMaskOverlay = localSteps.length === 0;

    if (localSteps.length > 0) {
      // The Masks panel has to be there before its sliders can be dragged
      await aiCursor.wait(120, signal);
      for (let i = 0; i < localSteps.length; i++) {
        if (signal.aborted) return;
        const s = localSteps[i];
        aiCursor.animateSlider({
          selector: `[data-ai-control="local:${s.key}"]`,
          label: `${labelName} ${s.label}`,
          min: s.min,
          max: 100,
          from: 0,
          to: s.to,
          onStep: (val) => {
            setMaskAdjustment(mask.id, { [s.key]: val });
          },
          onDone:
            i === localSteps.length - 1 ? () => studio.pushSnapshot(`${labelName}: ${rawInput.trim()}`) : undefined,
        });
      }
    }
  });

  return true;
}

/**
 * App commands ("export to png", "undo", "rotate 90", "auto tone"), run directly so they never reach
 * an image model.
 */
function handleAppCommand(rawInput: string): boolean {
  const q = rawInput.trim().toLowerCase();
  if (!studio.hasImage) return false;

  if (/\b(export|download|save\s+as)\b/i.test(q)) {
    if (/\bpsd\b/i.test(q)) {
      aiCursor.performCanvasAction('Exporting PSD…', () => void saveAsPsd());
      return true;
    }
    const fmtMatch = q.match(/\b(png|jpe?g|webp)\b/i);
    if (fmtMatch) {
      const ext = fmtMatch[1].toLowerCase() === 'jpeg' ? 'jpg' : fmtMatch[1].toLowerCase();
      const mime = ext === 'png' ? 'image/png' : ext === 'jpg' ? 'image/jpeg' : 'image/webp';
      aiCursor.performCanvasAction(`Exporting ${ext.toUpperCase()}…`, () => {
        const res = studio.getNativeExportDataUrl?.({ mime, quality: 0.92, scaleMode: 'native' });
        if (!res?.dataUrl) {
          studio.exportOpen = true;
          return;
        }
        const stem =
          (studio.documentName ?? 'vibegraph-edit')
            .replace(/\.(vibegraph|png|jpe?g|webp|gif|bmp|avif|psd|psb)$/i, '')
            .trim() || 'vibegraph-edit';
        void saveFile(`${stem}.${ext}`, res.dataUrl)
          .then((saved) => {
            if (saved) studio.showToast('Exported ' + saved, 'success', 2000);
          })
          .catch((e) => studio.showToast('Export failed: ' + String(e), 'error'));
      });
      return true;
    }
    aiCursor.performCanvasAction('Opening Export…', () => {
      studio.exportOpen = true;
    });
    return true;
  }

  if (/^(save|save project|save file)$/i.test(q)) {
    aiCursor.performCanvasAction('Saving project…', () => void studio.saveProject?.());
    return true;
  }
  if (/^undo\b/i.test(q)) {
    studio.undo();
    return true;
  }
  if (/^redo\b/i.test(q)) {
    studio.redo();
    return true;
  }
  if (/^(reset|reset all|reset photo|reset edits)$/i.test(q)) {
    aiCursor.performCanvasAction('Resetting edits…', () => studio.resetAll());
    return true;
  }
  if (/\b(auto tone|auto enhance|auto fix)\b/i.test(q)) {
    if (studio.selectedObjectId && !requestsWholePhoto(q)) {
      void generateOpenUIConsole(rawInput);
      return true;
    }
    aiCursor.performCanvasAction('Auto Tone', () => studio.runAutoTone?.());
    return true;
  }
  if (/\brotate\b/i.test(q)) {
    const ccw = /\b(left|counter|ccw|-90)\b/i.test(q);
    aiCursor.performCanvasAction(ccw ? 'Rotate 90° CCW' : 'Rotate 90° CW', () => studio.rotate90(ccw ? -90 : 90));
    return true;
  }
  if (/\bflip\b/i.test(q)) {
    const vert = /\b(vertical|vertically|up|down)\b/i.test(q);
    aiCursor.performCanvasAction(vert ? 'Flip Vertical' : 'Flip Horizontal', () => {
      if (vert) studio.transform.flipV = !studio.transform.flipV;
      else studio.transform.flipH = !studio.transform.flipH;
      studio.pushSnapshot(vert ? 'Flip vertical' : 'Flip horizontal');
    });
    return true;
  }
  if (/\b(split view|before and after|toggle split)\b/i.test(q)) {
    studio.splitEnabled = !studio.splitEnabled;
    return true;
  }
  if (/\b(reset zoom|fit to screen|zoom fit)\b/i.test(q)) {
    studio.resetZoom();
    return true;
  }
  if (/\b(show|hide|toggle)?\s*rulers\b/i.test(q)) {
    const off = /\bhide\b/i.test(q);
    const on = /\bshow\b/i.test(q);
    studio.setRulers(off ? false : on ? true : !studio.showRulers);
    return true;
  }
  return false;
}

/** Adds a selection candidate to a whole-photo mask. */
function paintCandidateIntoMask(cand: EdgeTamMaskCandidate, out: ContentMask) {
  const { w, h, a } = out;
  const x0 = Math.max(0, Math.floor(cand.nx * w));
  const y0 = Math.max(0, Math.floor(cand.ny * h));
  const x1 = Math.min(w, Math.ceil((cand.nx + cand.nw) * w));
  const y1 = Math.min(h, Math.ceil((cand.ny + cand.nh) * h));
  const spanX = Math.max(1, x1 - x0);
  const spanY = Math.max(1, y1 - y0);
  for (let y = y0; y < y1; y++) {
    const sy = Math.min(cand.height - 1, Math.floor(((y - y0) / spanY) * cand.height));
    const sRow = sy * cand.width;
    const dRow = y * w;
    for (let x = x0; x < x1; x++) {
      const sx = Math.min(cand.width - 1, Math.floor(((x - x0) / spanX) * cand.width));
      if (cand.alpha[sRow + sx] >= 128) a[dRow + x] = 255;
    }
  }
}

const contentMaskToLayerMask = ({ a, w, h }: ContentMask) => alphaToMask(a, w, h, 0.75, 16);

/** Outline of a mask (Moore neighbour tracing), simplified with Douglas-Peucker. */
function extractMaskContour(mask: ContentMask, epsilonPx = 2.2): Array<[number, number]> {
  const { w, h, a } = mask;
  const isOn = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && a[y * w + x] >= 128;

  let sx = -1;
  let sy = -1;
  outer: for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (a[row + x] >= 128) {
        sx = x;
        sy = y;
        break outer;
      }
    }
  }
  if (sx < 0) return [];

  // 8-connected clockwise offsets
  const dx = [0, 1, 1, 1, 0, -1, -1, -1];
  const dy = [-1, -1, 0, 1, 1, 1, 0, -1];
  const raw: Array<[number, number]> = [[sx, sy]];
  let cx = sx;
  let cy = sy;
  let dir = 7; // came from west/north-west
  const maxSteps = Math.min(w * h, 16000);

  for (let step = 0; step < maxSteps; step++) {
    let found = false;
    const startDir = (dir + 6) & 7; // turn left 90° to hug boundary
    for (let k = 0; k < 8; k++) {
      const nd = (startDir + k) & 7;
      const nx = cx + dx[nd];
      const ny = cy + dy[nd];
      if (isOn(nx, ny)) {
        cx = nx;
        cy = ny;
        dir = nd;
        found = true;
        break;
      }
    }
    if (!found || (cx === sx && cy === sy && raw.length > 4)) break;
    raw.push([cx, cy]);
  }
  if (raw.length < 4) return [];

  const keep = new Uint8Array(raw.length);
  keep[0] = 1;
  keep[raw.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, raw.length - 1]];
  const epsSq = epsilonPx * epsilonPx;

  while (stack.length > 0) {
    const [i0, i1] = stack.pop()!;
    if (i1 - i0 <= 1) continue;
    const [x0, y0] = raw[i0];
    const [x1, y1] = raw[i1];
    const vx = x1 - x0;
    const vy = y1 - y0;
    const lenSq = vx * vx + vy * vy;
    let bestIdx = -1;
    let bestDistSq = -1;
    for (let i = i0 + 1; i < i1; i++) {
      const [px, py] = raw[i];
      let dSq: number;
      if (lenSq < 1e-6) {
        dSq = (px - x0) * (px - x0) + (py - y0) * (py - y0);
      } else {
        const t = Math.max(0, Math.min(1, ((px - x0) * vx + (py - y0) * vy) / lenSq));
        const projX = x0 + t * vx;
        const projY = y0 + t * vy;
        dSq = (px - projX) * (px - projX) + (py - projY) * (py - projY);
      }
      if (dSq > bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && bestDistSq > epsSq) {
      keep[bestIdx] = 1;
      stack.push([i0, bestIdx], [bestIdx, i1]);
    }
  }

  const out: Array<[number, number]> = [];
  for (let i = 0; i < raw.length; i++) {
    if (keep[i]) out.push([raw[i][0] / w, raw[i][1] / h]);
  }
  return out.length >= 3
    ? out
    : raw.filter((_, i) => i % Math.max(1, Math.floor(raw.length / 24)) === 0).map(([x, y]) => [x / w, y / h]);
}

/** The photo with the mask in magenta, for the AI to check. */
async function renderMaskCheckPreview(mask: ContentMask): Promise<string | null> {
  const url = studio.uploadedImageUrl;
  if (!url) return null;
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const maxSide = 768;
    const k = Math.min(1, maxSide / Math.max(1, img.naturalWidth, img.naturalHeight));
    const pw = Math.max(64, Math.round(img.naturalWidth * k));
    const ph = Math.max(64, Math.round(img.naturalHeight * k));

    const c = document.createElement('canvas');
    c.width = pw;
    c.height = ph;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, pw, ph);

    const mc = document.createElement('canvas');
    mc.width = mask.w;
    mc.height = mask.h;
    const mctx = mc.getContext('2d')!;
    const id = mctx.createImageData(mask.w, mask.h);
    const { w, h, a } = mask;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const p = row + x;
        if (a[p] < 128) continue;
        const isEdge =
          x === 0 ||
          y === 0 ||
          x === w - 1 ||
          y === h - 1 ||
          a[p - 1] < 128 ||
          a[p + 1] < 128 ||
          a[p - w] < 128 ||
          a[p + w] < 128;
        const o = p * 4;
        id.data[o] = 255;
        id.data[o + 1] = isEdge ? 20 : 0;
        id.data[o + 2] = 190;
        id.data[o + 3] = isEdge ? 245 : 115;
      }
    }
    mctx.putImageData(id, 0, 0);
    ctx.drawImage(mc, 0, 0, pw, ph);
    return c.toDataURL('image/jpeg', 0.82);
  } catch {
    return null;
  }
}

/**
 * The target, and what to leave out, in requests like "make the petals green" or "separate the hair
 * from the head".
 */
function extractTargetAndExclude(raw: string, colorName?: string): { target: string | null; exclude: string | null } {
  let s = raw.trim().toLowerCase();
  // Capture optional "from (the) <exclude>" clause before stripping
  let exclude: string | null = null;
  const fromMatch = s.match(
    /\bfrom\s+(?:the\s+|her\s+|his\s+|their\s+)?([a-z][a-z\s]{1,24}?)(?=\s*(?:\/|,|as\b|into\b|onto\b|to\b|and\b|mask\b|$))/i,
  );
  if (fromMatch?.[1]) {
    exclude = fromMatch[1].trim();
  }
  // Cut at slash or trailing layer/mask clauses
  s = s.split('/')[0].trim();
  s = s.replace(/\s+\b(from|as|into|onto|on|to)\s+.*$/i, '');
  // Leading verbs ("seperate" is a common typo)
  s = s.replace(
    /^(please\s+)?(make|turn|change|recolor|color|colour|tint|paint|mask|select|isolate|separate|seperate|cut\s*out|extract|lift|detach|highlight|darken|brighten|lighten|blur|sharpen|desaturate|saturate)\s+/i,
    '',
  );
  // Strip trailing color / tone adjectives
  if (colorName) {
    s = s.replace(new RegExp(`\\s+(to\\s+|into\\s+)?${colorName}\\b.*$`, 'i'), '');
  }
  s = s.replace(
    /\s+(darker|brighter|lighter|warmer|cooler|blurry|blurred|blur|sharper|desaturated|saturated|vibrant|black and white|b&w|monochrome|green|red|blue|yellow|pink|purple|orange|gold|white|black|grey|gray|cyan|teal|violet|crimson|navy|emerald|amber|rose|magenta|brown|silver|around|out)\b.*$/i,
    '',
  );
  s = s.replace(/^(the|her|his|their|my|this|that|all|every)\s+/i, '').trim();
  // Reject vague pronouns or whole-photo words
  if (!s || s.length < 2 || /^(it|this|that|photo|image|picture|everything|all|whole photo)$/i.test(s)) {
    return { target: null, exclude };
  }
  return { target: s, exclude };
}

/**
 * Finds the target with a vision model, masks it on this computer and recolours or adjusts it there.
 * Much cheaper than having an image model redraw the photo.
 */
async function tryVisionLocalEdit(rawInput: string): Promise<boolean> {
  if (!studio.hasImage || !studio.segmentPrompt) return false;
  if (!studio.hasGeminiConfigured && !studio.hasLlmConfigured) return false;

  const q = rawInput.trim().toLowerCase();
  // Adding or removing things needs an image model
  if (/\b(add|insert|put|place|remove|erase|delete|replace|swap|instead of|wear|turn .* into)\b/i.test(q)) {
    return false;
  }

  const color = findNamedColor(q);
  const wantsLayer =
    /\b(seperat\w*|separat\w*|extra layer|new layer|own layer|separate layer|cut\s*out|layer mask|as a layer|as an extra|to a layer|onto a layer|detach)\b/i.test(
      q,
    );
  const wantsMask = wantsLayer || /\b(mask|select|isolate)\b/i.test(q);
  const wantsDarken = /\b(darken|darker|dim)\b/i.test(q);
  const wantsBrighten = /\b(brighten|brighter|lighter|lift)\b/i.test(q);
  const wantsBlur = /\b(blur|blurry|soften)\b/i.test(q);
  const wantsDesat = /\b(desaturate|black and white|b&w|monochrome)\b/i.test(q);
  const wantsVibrant = /\b(vibrant|pop|saturate|vivid)\b/i.test(q);

  if (
    !color &&
    !wantsMask &&
    !wantsLayer &&
    !wantsDarken &&
    !wantsBrighten &&
    !wantsBlur &&
    !wantsDesat &&
    !wantsVibrant
  ) {
    return false;
  }

  const { target: targetNoun, exclude: excludeHint } = extractTargetAndExclude(rawInput, color?.name);
  if (!targetNoun || /^(?:the|a|an|it|this|that)$/i.test(targetNoun.trim())) return false;

  const labelDefault = targetNoun.replace(/\b\w/g, (c) => c.toUpperCase());
  const hasActionAfterMask = Boolean(
    color || wantsLayer || wantsDarken || wantsBrighten || wantsBlur || wantsDesat || wantsVibrant,
  );
  const totalSteps = hasActionAfterMask ? 2 : 1;

  const maskMethod = await askUserStepViaOpenUI({
    consoleTitle: `STEP 1 · MASK ${targetNoun.toUpperCase()}`,
    stepTitle: `Mask ${targetNoun}`,
    stepIndex: 1,
    totalSteps,
    description: `Choose how to mask ${targetNoun}`,
    options: [
      {
        id: 'ai-auto',
        label: 'Auto',
        detail: 'Choose Pen, segmentation or hybrid from the photo',
        recommended: true,
      },
      {
        id: 'ai-polygon',
        label: 'Polygon',
        detail: 'Traces a tight polygon contour around the target',
      },
      {
        id: 'wand',
        label: 'Magic Wand',
        detail: 'Flood-selects matching color pixels from Vision click points',
      },
      {
        id: 'manual-polygon',
        label: 'Draw',
        detail: 'Switches to Polygon Lasso so you trace the mask by hand',
      },
    ],
  });

  if (!maskMethod) {
    studio.showToast('Cancelled', 'info', 1400);
    return true;
  }

  let label = labelDefault;
  let finalMask: ContentMask | null = null;

  const cr = studio.backdropId === 'original' ? studio.contentRect : { x: 0, y: 0, w: 1, h: 1 };
  const canvas = document.querySelector<HTMLElement>('[data-main-canvas]');

  const toScreen = (pt: { x: number; y: number }) => {
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    return {
      sx: r.left + (cr.x + pt.x * cr.w) * r.width,
      sy: r.top + (cr.y + pt.y * cr.h) * r.height,
    };
  };

  const glideAndClick = async (
    pt: { x: number; y: number },
    text: string,
    durationMs = 175,
    mark: 'pos' | 'neg' | 'poly' = 'pos',
  ) => {
    aiCursor.label = text;
    const pos = toScreen(pt);
    if (!pos) return;
    await aiCursor.moveTo(pos.sx, pos.sy, durationMs);
    if (mark === 'poly') aiCursor.addPolyVertex(pos.sx, pos.sy);
    else aiCursor.addClickMark(pos.sx, pos.sy, mark);
    await aiCursor.pulseClick();
  };

  let panelLocation: import('./visionLocate').VisionLocateResult | undefined;
  let lastPosPts: Array<{ x: number; y: number }> = [];
  let lastNegPts: Array<{ x: number; y: number }> = [];

  /** Mask from the points the vision model gave. */
  const maskFromPoints = async (
    showClicks: boolean,
  ): Promise<{ mask: ContentMask; label: string; count: number } | null> => {
    const located = await locateTargetWithVision(targetNoun, excludeHint);
    if (!located || located.points.length === 0) return null;
    panelLocation = located;
    lastPosPts = [...located.points];
    lastNegPts = [...located.negativePoints];

    const lbl = located.label || labelDefault;
    if (located.panel) {
      if (showClicks) {
        for (const pt of located.points) await glideAndClick(pt, 'Locating ' + lbl, 150, 'pos');
        for (const pt of located.negativePoints) await glideAndClick(pt, 'Excluding nearby surfaces', 110, 'neg');
      }
      const mask = await selectPanel(located);
      return mask ? { mask, label: lbl, count: located.points.length } : null;
    }
    studio.maskMethod = 'General object selection';
    studio.maskPreviews = [];
    const scale = Math.min(1, 1024 / Math.max(1, studio.imageDimensions.width, studio.imageDimensions.height));
    const mw = Math.max(32, Math.round(studio.imageDimensions.width * scale));
    const mh = Math.max(32, Math.round(studio.imageDimensions.height * scale));
    const combined: ContentMask = { w: mw, h: mh, a: new Uint8Array(mw * mh) };
    let anyMask = false;
    const negSamPts = located.negativePoints.map((p) => ({ x: p.x, y: p.y, label: 0 as const }));

    if (located.grouped && located.points.length > 1) {
      if (showClicks) {
        const shownPos = Math.min(located.points.length, 5);
        for (let i = 0; i < shownPos; i++) {
          await glideAndClick(located.points[i], `Masking ${lbl} (${i + 1}/${shownPos})…`, 175, 'pos');
        }
        const shownNeg = Math.min(located.negativePoints.length, 2);
        for (let i = 0; i < shownNeg; i++) {
          await glideAndClick(
            located.negativePoints[i],
            `Excluding ${excludeHint || 'surrounding area'} (${i + 1}/${shownNeg})…`,
            175,
            'neg',
          );
        }
      }
      const multiCands = await studio.segmentPrompt!({
        points: [...located.points.map((p) => ({ x: p.x, y: p.y, label: 1 as const })), ...negSamPts],
      });
      const bestMulti = pickBestCandidate(multiCands, located.points, located.negativePoints, 0.92);
      if (bestMulti) {
        paintCandidateIntoMask(bestMulti, combined);
        anyMask = true;
      }
      for (const pt of located.points) {
        const ix = Math.max(0, Math.min(mw - 1, Math.floor(pt.x * mw)));
        const iy = Math.max(0, Math.min(mh - 1, Math.floor(pt.y * mh)));
        if (combined.a[iy * mw + ix] >= 128) continue;
        const cands = await studio.segmentPrompt!({
          points: [{ x: pt.x, y: pt.y, label: 1 }, ...negSamPts],
        });
        const best = pickBestCandidate(cands, [pt], located.negativePoints, 0.65);
        if (best) {
          paintCandidateIntoMask(best, combined);
          anyMask = true;
        }
      }
    } else {
      for (let i = 0; i < located.points.length; i++) {
        const pt = located.points[i];
        if (showClicks) {
          await glideAndClick(
            pt,
            `Masking ${lbl}${located.points.length > 1 ? ` (${i + 1}/${located.points.length})` : ''}…`,
            175,
            'pos',
          );
        }
        const cands = await studio.segmentPrompt!({
          points: [{ x: pt.x, y: pt.y, label: 1 }, ...negSamPts],
        });
        const best = pickBestCandidate(cands, [pt], located.negativePoints, 0.55);
        if (best) {
          paintCandidateIntoMask(best, combined);
          anyMask = true;
        }
      }
    }

    if (!anyMask) return null;

    if (!located.grouped) {
      const dilated = new Uint8Array(combined.a);
      for (let y = 1; y < mh - 1; y++) {
        const row = y * mw;
        for (let x = 1; x < mw - 1; x++) {
          const p = row + x;
          if (combined.a[p]) continue;
          if (combined.a[p - 1] || combined.a[p + 1] || combined.a[p - mw] || combined.a[p + mw]) {
            dilated[p] = 255;
          }
        }
      }
      combined.a = dilated;
    }

    return { mask: combined, label: lbl, count: located.points.length };
  };

  if (maskMethod === 'ai-auto') {
    const source = studio.uploadedImageUrl,
      stop = aiCursor.stopSeq;
    const signal = {
      get aborted() {
        return stop !== aiCursor.stopSeq || studio.uploadedImageUrl !== source;
      },
    };
    const selection = await executeStudioTool(
      'mask_object',
      { target: targetNoun, exclude: excludeHint },
      { signal, thought: 'Selecting ' + targetNoun },
    );
    if (signal.aborted) return true;
    const obj = studio.selectedObject;
    if (!selection.ok || !obj) {
      studio.showToast(selection.summary, 'info', 3000);
      return true;
    }
    const dims = maskDims();
    finalMask = objectMask(obj, dims.w, dims.h, true);
    label = obj.shortLabel;
    if (!finalMask) return true;
  } else if (maskMethod === 'manual-polygon') {
    studio.activeTool = 'select';
    studio.selectShape = 'polygon';
    studio.showObjectOverlay = true;
    studio.showToast(`Trace ${targetNoun} with Polygon Lasso, then click Done`, 'info', 4500);

    const ready = await askUserStepViaOpenUI({
      consoleTitle: `STEP 1 · DRAW POLYGON`,
      stepTitle: `Trace ${targetNoun} on canvas`,
      stepIndex: 1,
      totalSteps,
      description: 'Close your polygon, then click Done',
      options: [
        {
          id: 'continue',
          label: 'Done — Continue',
          detail: 'Uses the polygon selection you just drew',
          recommended: true,
        },
      ],
    });
    if (!ready || !studio.selectedObject) {
      if (ready && !studio.selectedObject) {
        studio.showToast('No selection drawn yet — draw a polygon first', 'info', 2600);
      }
      return true;
    }
    label = studio.selectedObject.label || labelDefault;
    const { w, h } = maskDims();
    finalMask = objectMask(studio.selectedObject, w, h);
  } else {
    studio.isSegmenting = true;
    aiCursor.clearTrail();
    studio.showToast(`Masking ${targetNoun}…`, 'info', 4000);
    try {
      if (maskMethod === 'ai-polygon') {
        // Trace the outline with the cursor, so it is clear what was selected
        aiCursor.label = `Finding ${targetNoun} contour…`;
        const sam = await maskFromPoints(false);
        let contour: Array<[number, number]> = [];
        if (sam) {
          label = sam.label;
          contour = extractMaskContour(sam.mask, 2.4);
        } else {
          const fallbackPoly = await locatePolygonWithVision(targetNoun, excludeHint);
          if (fallbackPoly) {
            label = fallbackPoly.label || labelDefault;
            contour = fallbackPoly.polygon;
          }
        }
        if (contour.length < 3) {
          studio.showToast(`Couldn't trace polygon for ${targetNoun}`, 'error', 2600);
          return true;
        }
        // 24 points are enough to read as the shape
        const maxSteps = 24;
        const stride = Math.max(1, Math.floor(contour.length / maxSteps));
        for (let i = 0; i < contour.length; i += stride) {
          const [px, py] = contour[i];
          await glideAndClick({ x: px, y: py }, `Tracing ${label} polygon…`, 85, 'poly');
        }
        await glideAndClick({ x: contour[0][0], y: contour[0][1] }, `Closing ${label} polygon…`, 95, 'poly');
        if (sam) {
          // The mask itself keeps its holes and separate parts
          finalMask = sam.mask;
        } else {
          const { w, h } = maskDims();
          finalMask = polygonMask(contour, w, h);
        }
      } else if (maskMethod === 'wand') {
        const located = await locateTargetWithVision(targetNoun, excludeHint);
        if (!located || located.points.length === 0) {
          studio.showToast(`Couldn't locate ${targetNoun}`, 'error', 2600);
          return true;
        }
        label = located.label || labelDefault;
        const { w, h } = maskDims();
        const combined: ContentMask = { w, h, a: new Uint8Array(w * h) };
        const pts = located.points.slice(0, 6);
        for (let i = 0; i < pts.length; i++) {
          await glideAndClick(pts[i], `Magic Wand ${label} (${i + 1}/${pts.length})…`, 160, 'pos');
          const m = await magicWand(pts[i].x, pts[i].y, 34, true);
          for (let k = 0; k < combined.a.length; k++) {
            if (m.a[k] > combined.a[k]) combined.a[k] = m.a[k];
          }
        }
        finalMask = combined;
      } else {
        const sam = await maskFromPoints(true);
        if (!sam) {
          studio.showToast(`Couldn't locate ${targetNoun}`, 'error', 2600);
          return true;
        }
        label = sam.label;
        finalMask = sam.mask;
      }

      if (!finalMask) return false;

      studio.activeTool = 'select';
      studio.showObjectOverlay = true;
      const ok = commitSelection(finalMask, 'new', label);
      if (!ok) return false;

      // Let the vision model check the mask and correct clipped or spilled parts
      aiCursor.clearTrail();
      aiCursor.label = `Checking ${label} mask…`;
      const previewUrl = panelLocation?.panel ? null : await renderMaskCheckPreview(finalMask);
      if (previewUrl) {
        const qa = await verifyMaskWithVision(previewUrl, targetNoun, excludeHint);
        if (qa && !qa.ok && (qa.addPoints.length > 0 || qa.removePoints.length > 0)) {
          const fixMsg = qa.issue || 'refining missed edges';
          studio.showToast(`Auto-fixing mask: ${fixMsg}…`, 'info', 3000);
          for (let i = 0; i < qa.addPoints.length; i++) {
            await glideAndClick(
              qa.addPoints[i],
              `Fixing: adding missed part (${i + 1}/${qa.addPoints.length})…`,
              150,
              'pos',
            );
          }
          for (let i = 0; i < qa.removePoints.length; i++) {
            await glideAndClick(
              qa.removePoints[i],
              `Fixing: excluding bleed (${i + 1}/${qa.removePoints.length})…`,
              150,
              'neg',
            );
          }

          const allPos = [...lastPosPts, ...qa.addPoints];
          const allNeg = [...lastNegPts, ...qa.removePoints];
          const allSamPts = [
            ...allPos.map((p) => ({ x: p.x, y: p.y, label: 1 as const })),
            ...allNeg.map((p) => ({ x: p.x, y: p.y, label: 0 as const })),
          ];
          const fixedCands = await studio.segmentPrompt!({ points: allSamPts });
          const fixedBest = pickBestCandidate(fixedCands, allPos, allNeg, 0.92);
          if (fixedBest) {
            const fixedMask: ContentMask = {
              w: finalMask.w,
              h: finalMask.h,
              a: new Uint8Array(finalMask.w * finalMask.h),
            };
            paintCandidateIntoMask(fixedBest, fixedMask);
            // Parts still missed are added one by one
            for (const pt of qa.addPoints) {
              const ix = Math.max(0, Math.min(fixedMask.w - 1, Math.floor(pt.x * fixedMask.w)));
              const iy = Math.max(0, Math.min(fixedMask.h - 1, Math.floor(pt.y * fixedMask.h)));
              if (fixedMask.a[iy * fixedMask.w + ix] >= 128) continue;
              const cands = await studio.segmentPrompt!({
                points: [{ x: pt.x, y: pt.y, label: 1 }, ...allNeg.map((p) => ({ x: p.x, y: p.y, label: 0 as const }))],
              });
              const b = pickBestCandidate(cands, [pt], allNeg, 0.55);
              if (b) paintCandidateIntoMask(b, fixedMask);
            }
            finalMask = fixedMask;
            commitSelection(finalMask, 'new', label);
            studio.showToast(`Auto-fixed mask (${fixMsg})`, 'success', 2400);
          }
        }
      }

      studio.refineSelectedMask?.({ featherPx: 1 }, `Feather ${label}`);
    } finally {
      studio.isSegmenting = false;
      aiCursor.clearTrail();
      aiCursor.label = '';
    }
  }

  if (!hasActionAfterMask) {
    aiCursor.visible = false;
    studio.showToast(`Masked ${label} — ready to edit`, 'success', 2600);
    await streamSmartFollowUpUI({
      editSummary: rawInput.trim(),
      category: 'general',
      selectedObj: studio.selectedObject,
      usedLiveAi: false,
    });
    return true;
  }

  const actionLabel = wantsLayer
    ? `Separate ${label} to layer`
    : color
      ? `Recolor ${label} ${color.name}`
      : rawInput.trim();

  const applyChoice = await askUserStepViaOpenUI({
    consoleTitle: `STEP 2 · APPLY TO ${label.toUpperCase()}`,
    stepTitle: actionLabel,
    stepIndex: 2,
    totalSteps: 2,
    description: 'Choose how to apply',
    options: [
      {
        id: 'local-edit',
        label: 'Local Edit',
        detail: 'Non-destructive ($0) — AI cursor drags live sliders',
        recommended: !wantsLayer,
      },
      {
        id: 'masked-layer',
        label: 'Masked Layer',
        detail: 'Creates a new layer with an editable Layer Mask',
        recommended: wantsLayer,
      },
      {
        id: 'refine-and-edit',
        label: 'Refine + Apply',
        detail: 'Refines hair/soft mask edges first, then applies locally',
      },
      {
        id: 'nano-banana',
        label: 'AI Gen',
        detail: 'Uses Nano Banana image generation on the masked area',
      },
    ],
  });

  if (!applyChoice) {
    studio.showToast('Kept mask — edit cancelled', 'info', 1800);
    return true;
  }

  if (applyChoice === 'nano-banana') {
    studio.showObjectOverlay = false;
    return false; // The image model takes over, with this mask selected
  }

  if (applyChoice === 'refine-and-edit') {
    studio.showToast(`Refining ${label} edges…`, 'info', 2500);
    await studio.refineSelectedEdge?.(
      { radius: 8, smooth: 1, strokes: [], shift: 0, decontaminate: true },
      `Refine ${label} edges`,
    );
  }

  if (applyChoice === 'masked-layer' && finalMask) {
    const layerMask = contentMaskToLayerMask(finalMask);
    const baseUrl = studio.getCleanImageDataUrl?.('image/png', 1) ?? studio.getCanvasDataUrl?.('image/png', 1, 1) ?? '';
    if (layerMask && baseUrl) {
      studio.addLayer({
        name: `${label} (Masked)`,
        kind: 'cutout',
        imageUrl: baseUrl,
        maskDataUrl: layerMask.maskDataUrl,
        maskEnabled: true,
        bounds: layerMask.bounds,
        transform: defaultLayerTransform(),
        visible: true,
        opacity: 100,
        blendMode: 'source-over',
      });
      studio.pushSnapshot(`Separated ${label} to masked layer`);
    }
  }

  studio.showObjectOverlay = false;

  const desired: Partial<SceneObject['localEdit']> = {};
  if (color && applyChoice !== 'masked-layer') {
    studio.updateSelectedObjectEdit({ tintHex: color.hex, tintStrength: 0 });
    desired.tintStrength = /\b(door|panel|hood|fender|bonnet)\b/i.test(targetNoun) ? 96 : 82;
    desired.saturation = 18;
  }
  if (wantsDarken) desired.brightness = -26;
  if (wantsBrighten) desired.brightness = 24;
  if (wantsBlur) desired.blur = 8;
  if (wantsDesat) desired.saturation = -90;
  if (wantsVibrant) desired.saturation = 32;

  if (Object.keys(desired).length === 0) {
    studio.showToast(
      applyChoice === 'masked-layer' ? `Separated ${label} onto its own masked layer` : `Updated ${label}`,
      'success',
      2600,
    );
  }

  // Controls first, so the cursor has sliders to drag
  await streamSmartFollowUpUI({
    editSummary: rawInput.trim(),
    category: color ? 'color' : 'general',
    colorName: color?.name,
    colorHex: color?.hex,
    selectedObj: studio.selectedObject,
    usedLiveAi: false,
  });

  // Give the new sliders time to claim the cursor
  await new Promise((r) => setTimeout(r, 80));

  // Without AI values in the panel, move the sliders from here
  const curEdit = studio.selectedObject?.localEdit;
  if (curEdit && !aiCursor.active) {
    const sliderMeta: Array<{
      key: 'tintStrength' | 'saturation' | 'brightness' | 'blur';
      label: string;
      min: number;
      max: number;
    }> = [
      { key: 'tintStrength', label: 'Tint Strength', min: 0, max: 100 },
      { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
      { key: 'brightness', label: 'Brightness', min: -60, max: 60 },
      { key: 'blur', label: 'Blur', min: 0, max: 20 },
    ];
    const pending = sliderMeta.filter(
      (m) => typeof desired[m.key] === 'number' && Math.abs((curEdit[m.key] ?? 0) - desired[m.key]!) >= 2,
    );
    pending.forEach((m, idx) => {
      aiCursor.animateSlider({
        selector: `[data-ai-control="obj:${m.key}"]`,
        label: m.label,
        min: m.min,
        max: m.max,
        from: curEdit[m.key] ?? 0,
        to: desired[m.key]!,
        onStep: (val) => studio.updateSelectedObjectEdit({ [m.key]: val }),
        onDone: idx === pending.length - 1 ? () => studio.pushSnapshot(`${label}: ${rawInput.trim()}`) : undefined,
      });
    });
  }
  // Once the sliders stop, have the vision model look for missed spots and spills
  if (
    maskMethod !== 'ai-auto' &&
    !panelLocation?.panel &&
    applyChoice !== 'masked-layer' &&
    finalMask &&
    studio.segmentPrompt
  ) {
    const runPostReview = async () => {
      for (let i = 0; i < 40 && aiCursor.active; i++) {
        await new Promise((r) => setTimeout(r, 150));
      }
      await new Promise((r) => setTimeout(r, 250));
      const afterUrl = studio.getCanvasDataUrl?.('image/jpeg', 0.85, 0.65);
      if (!afterUrl || !studio.selectedObject || !finalMask) return;

      aiCursor.visible = true;
      aiCursor.label = 'Inspecting finished result…';
      const review = await reviewCompletedEditWithVision(afterUrl, rawInput.trim());
      if (!review) {
        aiCursor.visible = false;
        aiCursor.label = '';
        return;
      }

      if (review.looksGood) {
        aiCursor.label = 'Looks clean ✓';
        await new Promise((r) => setTimeout(r, 900));
        aiCursor.visible = false;
        aiCursor.label = '';
        return;
      }

      const reason = review.verdict || 'bleed / missed spots';
      aiCursor.label = `Spotted: ${reason} — fixing…`;
      studio.showToast(`Self-review spotted: ${reason} — auto-fixing…`, 'info', 3000);
      studio.isSegmenting = true;
      try {
        for (let i = 0; i < review.addPoints.length; i++) {
          await glideAndClick(
            review.addPoints[i],
            `Adding missed area (${i + 1}/${review.addPoints.length})…`,
            150,
            'pos',
          );
        }
        for (let i = 0; i < review.removePoints.length; i++) {
          await glideAndClick(
            review.removePoints[i],
            `Removing bleed (${i + 1}/${review.removePoints.length})…`,
            150,
            'neg',
          );
        }

        const allPos = [...lastPosPts, ...review.addPoints];
        const allNeg = [...lastNegPts, ...review.removePoints];
        const allSamPts = [
          ...allPos.map((p) => ({ x: p.x, y: p.y, label: 1 as const })),
          ...allNeg.map((p) => ({ x: p.x, y: p.y, label: 0 as const })),
        ];
        const cands = await studio.segmentPrompt!({ points: allSamPts });
        const best = pickBestCandidate(cands, allPos, allNeg, 0.92);
        if (best) {
          const prevEdit = { ...studio.selectedObject.localEdit };
          const fixedMask: ContentMask = {
            w: finalMask.w,
            h: finalMask.h,
            a: new Uint8Array(finalMask.w * finalMask.h),
          };
          paintCandidateIntoMask(best, fixedMask);
          for (const pt of review.addPoints) {
            const ix = Math.max(0, Math.min(fixedMask.w - 1, Math.floor(pt.x * fixedMask.w)));
            const iy = Math.max(0, Math.min(fixedMask.h - 1, Math.floor(pt.y * fixedMask.h)));
            if (fixedMask.a[iy * fixedMask.w + ix] >= 128) continue;
            const sc = await studio.segmentPrompt!({
              points: [{ x: pt.x, y: pt.y, label: 1 }, ...allNeg.map((p) => ({ x: p.x, y: p.y, label: 0 as const }))],
            });
            const sb = pickBestCandidate(sc, [pt], allNeg, 0.55);
            if (sb) paintCandidateIntoMask(sb, fixedMask);
          }
          commitSelection(fixedMask, 'new', label);
          studio.updateSelectedObjectEdit(prevEdit);
          studio.refineSelectedMask?.({ featherPx: 1 }, `Auto-fixed ${label}`);
          studio.pushSnapshot(`Auto-fixed ${label}: ${reason}`);
          studio.showToast(`Auto-fixed (${reason})`, 'success', 2600);
        }
      } finally {
        studio.isSegmenting = false;
        aiCursor.clearTrail();
        aiCursor.visible = false;
        aiCursor.label = '';
      }
    };
    void runPostReview();
  }
  return true;
}

/** Text on a surface (wall, road, shirt, car door): finds its four corners and warps the text onto it. */
async function trySurfacePerspectiveText(rawInput: string): Promise<boolean> {
  if (!studio.hasImage || !studio.uploadedImageUrl) return false;
  if (!studio.hasGeminiConfigured && !studio.hasLlmConfigured) return false;

  const q = rawInput.trim();
  const visibleTexts = studio.textLayers.filter((t) => t.visible && t.text.trim());
  const quoted = q.match(/["'“”]([^"'“”]{1,40})["'“”]/);

  // Either existing text goes onto a surface, or quoted text does
  const surfMatch = q.match(
    /\b(?:in|on|onto|into)\s+(?:the\s+|his\s+|her\s+|their\s+|this\s+|that\s+)?([a-z][a-z\s]{1,22}?)(?=\s*(?:like\b|as\b|so\b|with\b|,|\.|$))/i,
  );
  if (!surfMatch?.[1]) return false;
  const surface = surfMatch[1].trim();
  if (/^(image|photo|picture|background|canvas|layer|new layer|extra layer)$/i.test(surface)) return false;

  const wantsSurfaceText =
    (visibleTexts.length > 0 &&
      /\b(natural|engrave|engraved|emboss|print|printed|logo|blend|integrate|stitch|embroider|perspective|warp|put it|place it|feel|text)\b/i.test(
        q,
      )) ||
    (Boolean(quoted?.[1]) && /\b(put|write|add|print|engrave|place|paint|stamp|perspective)\b/i.test(q));
  if (!wantsSurfaceText) return false;

  const activeText = visibleTexts[visibleTexts.length - 1] ?? null;
  const textContent = quoted?.[1]?.trim() || activeText?.text.trim() || '';
  if (!textContent) return false;

  const choice = await askUserStepViaOpenUI({
    consoleTitle: `SURFACE TEXT · ${surface.toUpperCase()}`,
    stepTitle: `Place "${textContent}" on ${surface}`,
    stepIndex: 1,
    totalSteps: 1,
    description: `Choose how to blend text onto ${surface}`,
    options: [
      {
        id: 'surface-perspective',
        label: 'Perspective + Warp',
        detail: 'Non-destructive ($0) — 3D quad warp, fabric/surface displacement, blend mode & surface mask',
        recommended: true,
      },
      {
        id: 'nano-banana',
        label: 'Nano Banana AI Gen',
        detail: 'Uses Gemini image generation to bake the text onto the surface',
      },
    ],
  });

  if (!choice) {
    studio.showToast('Cancelled', 'info', 1400);
    return true;
  }
  if (choice === 'nano-banana') {
    return false; // The image model does it
  }

  studio.isSegmenting = true;
  aiCursor.clearTrail();
  studio.showToast(`Mapping ${surface} perspective…`, 'info', 4000);
  try {
    const quad = await locateSurfaceQuadWithVision(surface);
    if (!quad) {
      studio.showToast(`Couldn't estimate perspective plane on ${surface}`, 'error', 2600);
      return true;
    }

    aiCursor.label = `Mapping ${surface} perspective…`;
    await traceSurface(quad);

    // A mask of the surface hides text behind things in front of it
    let surfaceMaskUrl: string | null = null;
    if (studio.segmentPrompt) {
      const cx = (quad.tl[0] + quad.tr[0] + quad.br[0] + quad.bl[0]) / 4;
      const cy = (quad.tl[1] + quad.tr[1] + quad.br[1] + quad.bl[1]) / 4;
      const cands = await studio.segmentPrompt({ points: [{ x: cx, y: cy, label: 1 }] });
      const best = cands?.filter((c) => c.pixelCount > 0 && c.nw * c.nh < 0.85).sort((a, b) => b.iou - a.iou)[0];
      if (best) {
        const { w, h } = maskDims();
        const m: ContentMask = { w, h, a: new Uint8Array(w * h) };
        paintCandidateIntoMask(best, m);
        // Unless it covers most of the area, it would clip the text
        const qMinX = Math.max(0, Math.floor(Math.min(quad.tl[0], quad.tr[0], quad.br[0], quad.bl[0]) * w));
        const qMaxX = Math.min(w - 1, Math.ceil(Math.max(quad.tl[0], quad.tr[0], quad.br[0], quad.bl[0]) * w));
        const qMinY = Math.max(0, Math.floor(Math.min(quad.tl[1], quad.tr[1], quad.br[1], quad.bl[1]) * h));
        const qMaxY = Math.min(h - 1, Math.ceil(Math.max(quad.tl[1], quad.tr[1], quad.br[1], quad.bl[1]) * h));
        let hits = 0;
        let total = 0;
        for (let y = qMinY; y <= qMaxY; y += 2) {
          const row = y * w;
          for (let x = qMinX; x <= qMaxX; x += 2) {
            total++;
            if (m.a[row + x] >= 128) hits++;
          }
        }
        if (total > 0 && hits / total >= 0.55) {
          const lm = contentMaskToLayerMask(m);
          if (lm) surfaceMaskUrl = lm.maskDataUrl;
        }
      }
    }

    const rendered = await renderSurfaceTextLayer({
      text: textContent,
      quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
      color: quad.inkColor,
      font: activeText?.font,
      weight: activeText?.weight ?? 800,
      caps: activeText?.caps ?? false,
      displaceStrength: quad.displaceStrength,
      shadingTransfer: 0.38,
      sourceImageUrl: studio.uploadedImageUrl,
    });

    if (!rendered) {
      studio.showToast('Failed to render perspective text layer', 'error', 2400);
      return true;
    }

    // The flat original would show twice
    if (activeText) {
      studio.updateTextLayer(activeText.id, { visible: false });
      studio.activeTextId = null;
    }

    studio.addLayer(
      {
        name: `"${textContent}" on ${surface}`,
        kind: 'cutout',
        imageUrl: rendered.imageUrl,
        maskDataUrl: surfaceMaskUrl,
        maskEnabled: Boolean(surfaceMaskUrl),
        bounds: rendered.bounds,
        transform: defaultLayerTransform(),
        visible: true,
        opacity: 88,
        blendMode: quad.blendMode,
        surfaceText: {
          text: textContent,
          quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
          color: quad.inkColor,
          font: activeText?.font,
          weight: activeText?.weight ?? 800,
          caps: activeText?.caps ?? false,
          displaceStrength: quad.displaceStrength,
        },
      },
      `Perspective text on ${surface}`,
    );

    studio.activeTool = 'move';
    studio.showToast(`Placed "${textContent}" onto ${surface} (${quad.blendMode} · non-destructive)`, 'success', 3000);
    await streamSmartFollowUpUI({
      editSummary: `Placed "${textContent}" onto ${surface} with ${quad.blendMode} perspective warp`,
      category: 'general',
      selectedObj: studio.selectedObject,
      usedLiveAi: false,
    });
    return true;
  } finally {
    studio.isSegmenting = false;
    aiCursor.clearTrail();
    aiCursor.visible = false;
    aiCursor.label = '';
  }
}

/** Export requests ("prep for instagram", "export for print"): opens an export card set up for that use. */
function handleSmartExportIntent(rawInput: string): boolean {
  if (!studio.hasImage) return false;
  const q = rawInput.trim().toLowerCase();
  const wantsSmartExport =
    /\b(prep|prepare|export|format|deliver|ready)\b.*\b(instagram|ig|insta|story|stories|tiktok|reels|youtube|yt|web|print|poster|social|twitter|x|linkedin)\b/i.test(
      q,
    ) || /\b(export options|export settings|export menu|export card)\b/i.test(q);
  if (!wantsSmartExport) return false;

  let title = 'Web Delivery';
  let format: 'png' | 'jpeg' | 'webp' | 'psd' = 'webp';
  let quality = 88;
  let scale: 'native' | '4k' | '2k' | 'web' = '2k';
  let aspect: 'keep' | '4:5' | '1:1' | '16:9' | '9:16' = 'keep';
  let note = 'Optimized resolution and compression for fast web loading.';

  if (/\b(story|stories|tiktok|reels)\b/i.test(q)) {
    title = 'Story / Reels Export';
    format = 'jpeg';
    quality = 92;
    scale = '2k';
    aspect = '9:16';
    note = 'Vertical 9:16 framing with crisp high-quality JPEG compression.';
  } else if (/\b(instagram|ig|insta)\b/i.test(q)) {
    title = 'Instagram Feed Export';
    format = 'jpeg';
    quality = 92;
    scale = '2k';
    aspect = '4:5';
    note = '4:5 portrait framing maximizes feed real estate without IG downscaling artifacts.';
  } else if (/\b(youtube|yt)\b/i.test(q)) {
    title = 'YouTube Thumbnail Export';
    format = 'jpeg';
    quality = 94;
    scale = '2k';
    aspect = '16:9';
    note = 'Widescreen 16:9 framing ready for YouTube thumbnails.';
  } else if (/\b(print|poster)\b/i.test(q)) {
    title = 'Print-Ready Master';
    format = 'png';
    quality = 100;
    scale = 'native';
    aspect = 'keep';
    note = 'Lossless full native resolution PNG for sharp prints.';
  } else if (/\b(export options|export settings|export menu|export card)\b/i.test(q)) {
    title = 'Export & Delivery';
    format = 'png';
    quality = 92;
    scale = 'native';
    aspect = 'keep';
    note = 'Choose format, quality, and resolution to download directly.';
  }

  const program = [
    `root = Console(${JSON.stringify(title.toUpperCase())}, "", [sec])`,
    `sec = Section("Delivery", "", [card], false)`,
    `card = ExportCard(${JSON.stringify(title)}, ${JSON.stringify(format)}, ${quality}, ${JSON.stringify(scale)}, ${JSON.stringify(aspect)}, ${JSON.stringify(note)})`,
  ].join('\n');

  void streamProgram(program, 8);
  return true;
}

/**
 * "Put a coffee shop poster on the side of the van": either makes a flat graphic and projects it onto
 * the surface as a layer, or lets the image model paint it in. The user picks.
 */
async function trySurfaceGraphicPlacement(rawInput: string): Promise<boolean> {
  if (!studio.hasImage || !studio.uploadedImageUrl) return false;
  if (!studio.hasImageModelConfigured || studio.settings.imageEngine === 'ideogram') return false;

  const q = rawInput.trim();
  const wantsGraphic =
    /\b(put|place|add|stick|paste|apply)\b.*\b(poster|ad|advertisement|decal|sticker|sign|logo|banner|graphic|artwork|flyer|mural)\b/i.test(
      q,
    );
  if (!wantsGraphic) return false;

  const surfMatch = q.match(
    /\b(?:on|onto|in|into)\s+(?:the\s+(?:side\s+of\s+)?|his\s+|her\s+|their\s+|this\s+|that\s+)?([a-z][a-z\s]{1,22}?)(?=\s*(?:like\b|as\b|so\b|with\b|,|\.|$))/i,
  );
  const surface = surfMatch?.[1]?.trim() || 'surface';
  if (/^(image|photo|picture|canvas)$/i.test(surface)) return false;

  const choice = await askUserStepViaOpenUI({
    consoleTitle: `SURFACE GRAPHIC · ${surface.toUpperCase()}`,
    stepTitle: `Place graphic on ${surface}`,
    stepIndex: 1,
    totalSteps: 1,
    description: 'Choose how to place the graphic',
    options: [
      {
        id: 'standalone-perspective',
        label: 'Standalone Graphic + Perspective',
        detail: 'Generates a clean poster asset & projects it onto the surface with 4-corner perspective handles',
        recommended: true,
      },
      {
        id: 'nano-inplace',
        label: 'Nano Banana In-Place',
        detail: 'Generates directly onto the photo & auto-extracts as a movable cutout',
      },
    ],
  });

  if (!choice) {
    studio.showToast('Cancelled', 'info', 1400);
    return true;
  }
  if (choice === 'nano-inplace') return false;

  studio.isSegmenting = true;
  aiCursor.clearTrail();
  aiCursor.visible = true;
  aiCursor.label = 'Generating standalone graphic…';
  studio.showToast('Generating standalone poster graphic…', 'info', 12000);
  try {
    const cleanBase = studio.getCanvasDataUrl?.('image/jpeg', 0.75, 0.4) ?? '';
    const genPrompt = `Generate ONLY a clean, flat, front-facing, full-bleed graphic design for: "${q}". No van, no wall, no background scene, no perspective tilt — just the flat poster/decal artwork filling the entire rectangular frame cleanly.`;
    const graphicUrl = await nanoBananaRaw(genPrompt, cleanBase, null);
    if (!graphicUrl) {
      studio.showToast('Could not generate standalone graphic', 'error', 2600);
      return true;
    }

    aiCursor.label = `Mapping ${surface} perspective…`;
    const quad = await locateSurfaceQuadWithVision(surface);
    if (!quad) {
      studio.showToast(`Couldn't estimate perspective plane on ${surface}`, 'error', 2600);
      return true;
    }

    await traceSurface(quad);

    const rendered = await renderSurfaceTextLayer({
      text: 'Poster',
      graphicImageUrl: graphicUrl,
      quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
      color: '#ffffff',
      displaceStrength: quad.displaceStrength,
      shadingTransfer: 0.42,
      sourceImageUrl: studio.uploadedImageUrl,
    });
    if (!rendered) {
      studio.showToast('Failed to project graphic onto surface', 'error', 2400);
      return true;
    }

    studio.addLayer(
      {
        name: `Poster on ${surface}`,
        kind: 'cutout',
        imageUrl: rendered.imageUrl,
        maskDataUrl: null,
        maskEnabled: false,
        bounds: rendered.bounds,
        transform: defaultLayerTransform(),
        visible: true,
        opacity: 94,
        blendMode: 'multiply',
        surfaceText: {
          text: 'Poster',
          graphicImageUrl: graphicUrl,
          quad: { tl: quad.tl, tr: quad.tr, br: quad.br, bl: quad.bl },
          color: '#ffffff',
          displaceStrength: quad.displaceStrength,
        },
      },
      `Poster on ${surface}`,
    );

    studio.activeTool = 'move';
    studio.showToast(`Placed movable poster on ${surface} — drag ✥ or 4 corners to adjust`, 'success', 3200);
    await streamSmartFollowUpUI({
      editSummary: `Placed standalone poster graphic onto ${surface} with 4-corner perspective warp`,
      category: 'general',
      selectedObj: studio.selectedObject,
      usedLiveAi: false,
    });
    return true;
  } finally {
    studio.isSegmenting = false;
    aiCursor.clearTrail();
    aiCursor.visible = false;
    aiCursor.label = '';
  }
}

// A known selection and tint sequence needs no vision planner unless redirected.
function panelCommand(input: string) {
  const clean = input
    .toLowerCase()
    .replace(/[.!]+$/, '')
    .replace(/\s+/g, ' ')
    .replace(/^(?:please |can you |could you )+/, '')
    .trim();
  const match = clean.match(/^(make|turn|paint|repaint|tint|colou?r|recolou?r|change|mask|select|isolate) (.+)$/);
  if (!match) return null;
  const maskOnly = /^(mask|select|isolate)$/.test(match[1]);
  let target = match[2].replace(/^(?:the )?colou?r of /, '');
  let hex: string | undefined;
  if (!maskOnly) {
    const color = target.match(/ (?:to |into |in )?(#[a-f0-9]{6}|[a-z]+)$/);
    if (!color) return null;
    hex = color[1].startsWith('#')
      ? color[1]
      : Object.hasOwn(COLOR_KEYWORDS, color[1])
        ? COLOR_KEYWORDS[color[1]]
        : undefined;
    if (!hex) return null;
    target = target.slice(0, color.index).replace(/ colou?r$/, '');
  }
  target = target.replace(/^(?:only |just )?(?:the |this |my )?/, '').trim();
  if (
    !/\b(?:door|hood|fender|bonnet|panel)\b/.test(target) ||
    !/^[a-z' -]{3,72}$/.test(target) ||
    /\b(?:gradient|and|or|except|without|not|don't|logo|text|poster|sign|image|handle|glass|mirror|window|trim|background|dark|light|bright|deep|pale)\b/.test(
      target,
    )
  )
    return null;
  return { target, hex };
}

async function applyPanelCommand(command: NonNullable<ReturnType<typeof panelCommand>>) {
  const { target, hex } = command;
  const selected = studio.selectedObject;
  const reuse = Boolean(
    hex &&
    selected?.panelSelection &&
    selected.maskDataUrl &&
    (selected.panelTarget ?? selected.label.toLowerCase()) === target,
  );
  const review = !reuse && studio.settings.reviewPanelMasks;
  const run = aiCursor.startRun(Number(!reuse) + Number(Boolean(hex)) + Number(review));
  run.phase = reuse ? 'Applying color' : 'Selecting ' + target;
  const source = studio.uploadedImageUrl;
  const stop = aiCursor.stopSeq;
  const signal = {
    get aborted() {
      return stop !== aiCursor.stopSeq || source !== studio.uploadedImageUrl;
    },
  };
  let message = '';
  async function redirected() {
    if (signal.aborted) return true;
    if (!run.pending) return false;
    const original = hex ? 'Tint ' + target + ' ' + hex : 'Select ' + target;
    const instruction =
      original +
      '. The target is already selected. Reuse this mask. ' +
      (run.keepEdges ? 'Keep the current mask exactly as it is. ' : '') +
      'Updated user direction: ' +
      run.pending;
    aiCursor.endRun(run);
    aiCursor.finishSession();
    const handled = await runAutonomousStudioAgent(instruction);
    if (!handled && !signal.aborted)
      studio.showToast('Could not apply the new direction. Current selection kept.', 'info');
    return true;
  }
  try {
    if (reuse) {
      studio.maskMethod = 'Reused active mask';
      studio.maskTimings = 'No new location request';
    } else {
      const selection = await executeStudioTool(
        'mask_object',
        { target },
        {
          signal,
          thought: 'Locating ' + target,
          panelTint: hex,
          deferPanelReview: true,
        },
      );
      if (signal.aborted) return;
      if (!selection.ok || !studio.selectedObject?.maskDataUrl) {
        studio.showToast(selection.summary, 'info', 4800);
        return;
      }
    }
    if (await redirected()) return;
    if (hex) {
      run.step = reuse ? 1 : 2;
      run.phase = 'Applying color';
      const edit = await executeStudioTool(
        'edit_selected_mask',
        { tintHex: hex, tintStrength: 96 },
        { signal, thought: 'Applying color' },
      );
      if (signal.aborted) return;
      if (!edit.ok) {
        studio.showToast(edit.summary, 'error', 3600);
        return;
      }
    }
    if (await redirected()) return;
    if (review && !run.keepEdges && studio.selectedObject?.panelSelection) {
      run.step = run.limit;
      run.phase = 'Checking mask edges';
      await reviewSelectedMask({
        signal: {
          get aborted() {
            return signal.aborted || !!run.pending || run.keepEdges;
          },
        },
      });
      if (await redirected()) return;
    }
    message = hex ? 'Color applied' : 'Selection ready';
  } catch (error) {
    if (!signal.aborted) {
      console.error('Panel edit failed', error);
      studio.showToast('Panel edit interrupted. Check the selection before continuing.', 'error', 4200);
    }
  } finally {
    const ownsRun = aiCursor.run === run;
    if (ownsRun) {
      if (signal.aborted) aiCursor.stop();
      else aiCursor.endRun(run);
    }
    if (ownsRun && !signal.aborted) {
      aiCursor.clearTrail();
      aiCursor.finishSession(message || 'Selection needs attention', 550);
    }
  }
}

export async function handleUserIntent(rawInput: string) {
  const trimmed = rawInput.trim();
  if (!trimmed) return;
  if (!hasInstruction(trimmed)) {
    studio.showToast('Describe an edit (e.g. "make it brighter", "mask the hair", "add text")', 'info', 2600);
    return;
  }
  const review = trimmed.match(
    /^(?:please\s+)?(?:review|check|fix|correct|repair)\s+(?:(?:this|the|my|current|selected)\s+)?(?:mask|selection)\b(?:[.,:!\s-]+(.*))?$/i,
  );
  if (review) {
    if (!studio.selectedObject?.maskDataUrl) {
      studio.showToast('Select a mask to review first.', 'info');
      return;
    }
    const stop = aiCursor.stopSeq;
    const signal = {
      get aborted() {
        return stop !== aiCursor.stopSeq;
      },
    };
    try {
      await reviewSelectedMask({ manual: true, signal, instruction: review[1] });
    } finally {
      if (!signal.aborted) aiCursor.finishSession('', 100);
    }
    return;
  }
  if (handleSmartExportIntent(trimmed)) return;
  if (handleAppCommand(trimmed)) return;
  const panel = panelCommand(trimmed);
  if (panel && studio.hasImage && (studio.hasGeminiConfigured || studio.hasLlmConfigured)) {
    await applyPanelCommand(panel);
    return;
  }

  if (
    studio.hasImage &&
    /\b(place|project|put|paste|stick|add)\b.*\b(my|uploaded|own|local)\s+(photo|picture|image|logo|artwork|graphic|poster)\b/i.test(
      trimmed,
    )
  ) {
    await streamProgram(surfaceProgram, 0);
    return;
  }
  // The planner understands editing intent across languages. English shortcuts below
  // are for offline use and must not intercept a request before planning.
  if (studio.hasImage && (await runAutonomousStudioAgent(trimmed))) return;
  // The request itself failed (key, limit, internet): no guessing from English words,
  // which would only start more requests. Show controls that work without the AI.
  if (studio.hasImage && agentRequestError()) {
    if (!addTextFromRequest(trimmed)) await generateOpenUIConsole(trimmed);
    return;
  }

  // Offline gradient shortcut.
  if (studio.hasImage && /\bgradient\b/i.test(trimmed) && !/\b(?:text|logo|type|font|explain|how)\b/i.test(trimmed)) {
    const stops = gradientStops(trimmed);
    if (stops) {
      const background = /\b(?:bg|background|backdrop)\b/i.test(trimmed);
      const selected = studio.selectedObject;
      const target = selected ? (background && selected.category !== 'background' ? 'outside' : 'selection') : 'base';
      if (
        !selected &&
        !background &&
        !requestsWholePhoto(trimmed) &&
        !/\b(?:photo|image|canvas|texture)\b/i.test(trimmed)
      ) {
        studio.showToast('Select the area to recolour first.', 'info');
        return;
      }
      const result = await executeStudioTool(
        'gradient_recolor',
        {
          ...stops,
          target,
          gradient: /\bradial\b/i.test(trimmed) ? 'radial' : 'linear',
          angle: /diagonal/i.test(trimmed)
            ? 45
            : /vertical|top to bottom/i.test(trimmed)
              ? 90
              : /right to left/i.test(trimmed)
                ? 180
                : 0,
        },
        { signal: { aborted: false }, thought: 'Recolouring with a gradient' },
      );
      studio.showToast(result.summary, result.ok ? 'success' : 'info', 3000);
      return;
    }
  }
  // Without an AI
  if (await trySurfacePerspectiveText(trimmed)) return;
  if (await trySurfaceGraphicPlacement(trimmed)) return;
  if (addTextFromRequest(trimmed)) return;
  // Without an AI only a plain selection can be done as asked
  if (
    (studio.hasLlmConfigured || /\b(?:mask|select|isolate|cut ?out)\b/i.test(trimmed)) &&
    handleAiMaskRequest(trimmed)
  )
    return;
  if (await tryVisionLocalEdit(trimmed)) return;

  const toolIntent = matchToolIntent(trimmed, studio.sceneObjects, studio.selectedObject);
  if (
    toolIntent ||
    !studio.hasImage ||
    !studio.hasImageModelConfigured ||
    studio.hasLlmConfigured ||
    studio.hasGeminiConfigured
  ) {
    await generateOpenUIConsole(trimmed);
    return;
  }
  // An image-only provider can still perform edits without a separate planner.
  await executeDirectEdit(trimmed);
}

/** Makes an edit from a sentence ("add a person walking", "change it to red") and shows controls for it. */
export async function executeDirectEdit(rawInstruction: string) {
  const instruction = rawInstruction.trim();
  if (!instruction) return;

  const selectedObj = studio.selectedObject;
  const { category, color } = inferEditCategory(instruction);

  if (studio.hasImageModelConfigured) {
    let enrichedPrompt = instruction;
    if (selectedObj) {
      enrichedPrompt = selectedObj.excludeBox
        ? `Target ONLY the ${selectedObj.label} (keep the excluded inner region and rest of the scene completely unchanged). Edit instruction: ${instruction}`
        : `Focus on ${selectedObj.label} while preserving natural lighting, perspective, and the rest of the scene. Edit instruction: ${instruction}`;
    }

    const editedImageUrl = await executeModelPass({
      provider: 'direct-edit',
      prompt: enrichedPrompt,
      targetObjectId: selectedObj?.id,
    });

    await streamSmartFollowUpUI({
      editSummary: instruction,
      category,
      colorName: color?.name,
      colorHex: color?.hex,
      selectedObj,
      usedLiveAi: true,
      editedImageUrl,
    });
    return;
  }

  // Without a key: what can be done on this computer
  const q = instruction.toLowerCase();

  // Remove
  if (/\b(remove|erase|delete|hide)\b/i.test(q)) {
    const target = findMentionedObject(q) ?? selectedObj;
    if (target) {
      studio.updateObjectEdit(target.id, { removed: true }, `Remove ${target.shortLabel}`);
      if (studio.selectedObjectId === target.id) studio.selectedObjectId = null;
      studio.showToast(`Removed ${target.shortLabel}`, 'success', 1800);
      await streamSmartFollowUpUI({
        editSummary: instruction,
        category: 'removal',
        selectedObj: null,
        usedLiveAi: false,
      });
      return;
    }
  }

  // Recolour
  const namedColor = findNamedColor(q);
  if (namedColor) {
    const mentioned = findMentionedObject(q);
    const target =
      mentioned ??
      selectedObj ??
      studio.sceneObjects.find(
        (o) => !o.savedMask && (o.category === 'subject' || o.category === 'part' || o.category === 'person'),
      ) ??
      null;

    if (target) {
      studio.selectedObjectId = target.id;
      studio.updateObjectEdit(
        target.id,
        { tintHex: namedColor.hex, tintStrength: 82, removed: false },
        `${target.shortLabel}: ${namedColor.name}`,
      );
      studio.showToast(`Changed ${target.shortLabel} to ${namedColor.name}`, 'success', 1800);
      await streamSmartFollowUpUI({
        editSummary: instruction,
        category: 'color',
        colorName: namedColor.name,
        colorHex: namedColor.hex,
        selectedObj: target,
        usedLiveAi: false,
      });
      return;
    }
  }

  // Background
  if (/\b(marble|tokyo|neon|cyclorama|terracotta|plaster|studio)\b/i.test(q)) {
    if (q.includes('marble')) studio.backdropId = 'marble';
    else if (q.includes('tokyo') || q.includes('neon')) studio.backdropId = 'tokyo';
    else if (q.includes('terracotta') || q.includes('plaster')) studio.backdropId = 'plaster';
    else studio.backdropId = 'studio';
    studio.pushSnapshot(`BG: ${studio.backdropId}`);
    studio.showToast(`Swapped backdrop to ${studio.backdropId}`, 'success', 1800);
    await streamSmartFollowUpUI({
      editSummary: instruction,
      category: 'backdrop',
      selectedObj,
      usedLiveAi: false,
    });
    return;
  }

  // Blur
  if (/\b(blur|bokeh|soften)\b/i.test(q)) {
    const target =
      findMentionedObject(q) ?? selectedObj ?? studio.sceneObjects.find((o) => o.category === 'background');
    if (target) {
      studio.updateObjectEdit(target.id, { blur: 10, removed: false }, `Blur ${target.shortLabel}`);
      studio.showToast(`Blurred ${target.shortLabel}`, 'success', 1800);
      await streamSmartFollowUpUI({
        editSummary: instruction,
        category: 'atmosphere',
        selectedObj: target,
        usedLiveAi: false,
      });
      return;
    }
  }

  // Light and colour
  if (/\b(black and white|b&w|monochrome|grayscale)\b/i.test(q)) {
    aiCursor.performCanvasAction('Black & White', () => {
      studio.adjustments.grayscale = true;
      studio.pushSnapshot('Black & White');
    });
    studio.showToast('Converted to Black & White', 'success', 1600);
    await streamSmartFollowUpUI({
      editSummary: instruction,
      category: 'atmosphere',
      selectedObj,
      usedLiveAi: false,
    });
    return;
  }
  if (/\b(brighter|brighten|lighter)\b/i.test(q)) {
    const from = studio.adjustments.exposure;
    const to = Math.min(100, from + 20);
    aiCursor.animateSlider({
      selector: '[data-ai-control="tone:exposure"]',
      label: 'Exposure',
      min: -100,
      max: 100,
      from,
      to,
      onStep: (val) => studio.setAdjustment('exposure', val),
      onDone: () => studio.pushSnapshot('Brighter'),
    });
    await streamSmartFollowUpUI({
      editSummary: instruction,
      category: 'atmosphere',
      selectedObj,
      usedLiveAi: false,
    });
    return;
  }
  if (/\b(darker|darken)\b/i.test(q)) {
    const from = studio.adjustments.exposure;
    const to = Math.max(-100, from - 20);
    aiCursor.animateSlider({
      selector: '[data-ai-control="tone:exposure"]',
      label: 'Exposure',
      min: -100,
      max: 100,
      from,
      to,
      onStep: (val) => studio.setAdjustment('exposure', val),
      onDone: () => studio.pushSnapshot('Darker'),
    });
    await streamSmartFollowUpUI({
      editSummary: instruction,
      category: 'atmosphere',
      selectedObj,
      usedLiveAi: false,
    });
    return;
  }
  if (/\b(moodier|moody)\b/i.test(q)) {
    const steps: Array<{
      key: 'exposure' | 'contrast' | 'shadows' | 'warmth' | 'vignette';
      label: string;
      to: number;
    }> = [
      { key: 'exposure', label: 'Exposure', to: Math.max(-100, studio.adjustments.exposure - 16) },
      { key: 'contrast', label: 'Contrast', to: Math.min(100, studio.adjustments.contrast + 22) },
      { key: 'shadows', label: 'Shadows', to: Math.max(-100, studio.adjustments.shadows - 18) },
      { key: 'vignette', label: 'Vignette', to: Math.min(100, Math.max(studio.adjustments.vignette, 34)) },
    ];
    steps.forEach((s, i) => {
      aiCursor.animateSlider({
        selector: `[data-ai-control="tone:${s.key}"]`,
        label: s.label,
        min: s.key === 'vignette' ? 0 : -100,
        max: 100,
        from: studio.adjustments[s.key],
        to: s.to,
        onStep: (val) => studio.setAdjustment(s.key, val),
        onDone: i === steps.length - 1 ? () => studio.pushSnapshot('Moodier look') : undefined,
      });
    });
    await streamSmartFollowUpUI({
      editSummary: instruction,
      category: 'atmosphere',
      selectedObj,
      usedLiveAi: false,
    });
    return;
  }
  if (/\b(bright and airy|airy)\b/i.test(q)) {
    const steps: Array<{ key: 'exposure' | 'highlights' | 'shadows' | 'warmth'; label: string; to: number }> = [
      { key: 'exposure', label: 'Exposure', to: Math.min(100, studio.adjustments.exposure + 18) },
      { key: 'shadows', label: 'Shadows', to: Math.min(100, studio.adjustments.shadows + 24) },
      { key: 'highlights', label: 'Highlights', to: Math.max(-100, studio.adjustments.highlights - 12) },
      { key: 'warmth', label: 'Temperature', to: Math.min(100, studio.adjustments.warmth + 10) },
    ];
    steps.forEach((s, i) => {
      aiCursor.animateSlider({
        selector: `[data-ai-control="tone:${s.key}"]`,
        label: s.label,
        min: -100,
        max: 100,
        from: studio.adjustments[s.key],
        to: s.to,
        onStep: (val) => studio.setAdjustment(s.key, val),
        onDone: i === steps.length - 1 ? () => studio.pushSnapshot('Bright & airy') : undefined,
      });
    });
    await streamSmartFollowUpUI({
      editSummary: instruction,
      category: 'atmosphere',
      selectedObj,
      usedLiveAi: false,
    });
    return;
  }
  if (/\b(film look|analog|cinematic film)\b/i.test(q)) {
    const steps: Array<{ key: 'contrast' | 'warmth' | 'fade' | 'grain'; label: string; min: number; to: number }> = [
      { key: 'contrast', label: 'Contrast', min: -100, to: Math.min(100, studio.adjustments.contrast + 14) },
      { key: 'warmth', label: 'Temperature', min: -100, to: Math.min(100, studio.adjustments.warmth + 14) },
      { key: 'fade', label: 'Fade', min: 0, to: Math.min(100, Math.max(studio.adjustments.fade, 18)) },
      { key: 'grain', label: 'Grain', min: 0, to: Math.min(100, Math.max(studio.adjustments.grain, 22)) },
    ];
    steps.forEach((s, i) => {
      aiCursor.animateSlider({
        selector: `[data-ai-control="tone:${s.key}"]`,
        label: s.label,
        min: s.min,
        max: 100,
        from: studio.adjustments[s.key],
        to: s.to,
        onStep: (val) => studio.setAdjustment(s.key, val),
        onDone: i === steps.length - 1 ? () => studio.pushSnapshot('Film look') : undefined,
      });
    });
    await streamSmartFollowUpUI({
      editSummary: instruction,
      category: 'atmosphere',
      selectedObj,
      usedLiveAi: false,
    });
    return;
  }

  // Anything else needs an image model
  studio.showToast(`Add an AI key in Preferences to run edits like "${instruction.slice(0, 32)}"`, 'info', 4200);
  await streamProgram(
    buildContextualFollowUpConsole({
      editSummary: instruction,
      category,
      selectedObj,
      usedLiveAi: false,
      needsApiKey: true,
    }),
    12,
  );
}

/** Runs a suggestion card. */
export async function executeSuggestionCard(item: SuggestionActionPayload) {
  const obj = studio.selectedObject;

  switch (item.actionType) {
    case 'open-curves':
      await streamBuiltinConsole('curves');
      return;
    case 'open-crop':
      studio.activeTool = 'crop';
      await streamBuiltinConsole('crop');
      return;
    case 'open-typo':
      await streamBuiltinConsole('typography');
      return;
    case 'auto-tone':
      studio.runAutoTone?.();
      return;
    case 'blur-object':
      if (obj) {
        studio.updateObjectEdit(obj.id, { blur: item.blurPx ?? 10, removed: false }, `Blur ${obj.shortLabel}`);
        studio.showToast(`Applied soft focus to ${obj.shortLabel}`, 'success', 1600);
      }
      return;
    case 'recolor-object':
      if (obj && item.colorHex) {
        studio.updateObjectEdit(
          obj.id,
          { tintHex: item.colorHex, tintStrength: 78, removed: false },
          `Recolor ${obj.shortLabel}`,
        );
        studio.showToast(`Recolored ${obj.shortLabel}`, 'success', 1600);
      }
      return;
    case 'label-style':
      if (obj) {
        studio.updateObjectEdit(
          obj.id,
          {
            labelBgHex: item.labelBgHex ?? obj.localEdit.labelBgHex,
            labelTextOverride: item.labelText ?? obj.localEdit.labelTextOverride,
            removed: false,
          },
          item.title,
        );
        studio.showToast(`Updated ${obj.shortLabel}`, 'success', 1600);
      }
      return;
    case 'restore-object':
      if (obj) {
        studio.updateObjectEdit(obj.id, { removed: false }, `Restore ${obj.shortLabel}`);
      }
      return;
    case 'remove-object':
      if (obj) {
        try {
          const done = await removeObject(obj);
          if (!done.ok) {
            studio.showToast(done.summary, 'info', 3000);
            return;
          }
        } catch (err) {
          studio.showToast(aiErrorText(err), 'error', 4800);
          return;
        }
        await streamSmartFollowUpUI({
          editSummary: item.title,
          category: 'removal',
          selectedObj: null,
          usedLiveAi: studio.hasImageModelConfigured,
        });
      }
      return;
    case 'replace-bg': {
      const editedUrl = await executeModelPass({
        provider: 'ideogram-replace-bg',
        prompt: item.prompt,
      });
      await streamSmartFollowUpUI({
        editSummary: item.title,
        category: 'backdrop',
        selectedObj: obj,
        usedLiveAi: Boolean(editedUrl),
        editedImageUrl: editedUrl,
      });
      return;
    }
    case 'relight-ai': {
      const editedUrl = await executeModelPass({
        provider: 'ai-relight',
        prompt: item.prompt,
      });
      await streamSmartFollowUpUI({
        editSummary: item.title,
        category: 'atmosphere',
        selectedObj: obj,
        usedLiveAi: Boolean(editedUrl),
        editedImageUrl: editedUrl,
      });
      return;
    }
    case 'restyle-ai': {
      const editedUrl = await executeModelPass({
        provider: obj ? 'ideogram-inpaint' : 'ideogram-remix',
        prompt: item.prompt,
        targetObjectId: obj?.id,
      });
      const inferred = inferEditCategory(item.title + ' ' + item.prompt);
      await streamSmartFollowUpUI({
        editSummary: item.title,
        category: inferred.category,
        colorName: inferred.color?.name,
        colorHex: inferred.color?.hex,
        selectedObj: obj,
        usedLiveAi: Boolean(editedUrl),
        editedImageUrl: editedUrl,
      });
      return;
    }
  }
}

/**
 * "add a caption saying Kyoto, 2026", "put the title 'GOLDEN HOUR' at the top", "write “hello”":
 * placed straight away as a text layer (styled by the word used), no AI round trip.
 */
function addTextFromRequest(q: string): boolean {
  if (!studio.hasImage) return false;
  const VERB = String.raw`^(?:please\s+)?(?:add|put|write|place|type|insert)\b`;
  const KIND = String.raw`\b(text|title|headline|heading|caption|label|quote|words?)\b`;
  const SAYS = String.raw`(?:that\s+says|saying|says|reading|reads)`;
  const quoted = new RegExp(
    `${VERB}(.*?)${KIND}\\s*(?:${SAYS}|of|with)?\\s*[:\\-]?\\s*["“'‘](.+?)["”'’]\\s*(.*)$`,
    'i',
  );
  const plain = new RegExp(`${VERB}(.*?)${KIND}\\s*${SAYS}\\s*[:\\-]?\\s*(.+)$`, 'i');
  const bare = /^(?:please\s+)?(?:write|type)\s+["“'‘](.+?)["”'’]\s*(.*)$/i;

  let kind = 'text',
    text = '',
    where = '';
  const m = quoted.exec(q) ?? plain.exec(q);
  if (m) {
    where = `${m[1]} ${m[4] ?? ''}`;
    kind = m[2].toLowerCase();
    text = m[3];
  } else {
    const b = bare.exec(q);
    if (!b) return false;
    text = b[1];
    where = b[2];
  }
  text = text.trim();
  if (!text) return false;
  where = where.toLowerCase();
  const titleLike = kind === 'title' || kind === 'headline' || kind === 'heading';
  const y = /\b(bottom|lower|footer|below)\b/.test(where)
    ? 0.86
    : /\b(centre|center|middle)\b/.test(where)
      ? 0.5
      : /\b(top|upper|header|above)\b/.test(where)
        ? 0.14
        : kind === 'caption'
          ? 0.88
          : titleLike
            ? 0.14
            : 0.5;
  const styleId = kind === 'caption' || kind === 'label' ? 'caption' : kind === 'quote' ? 'editorial' : 'title';
  const style = TEXT_STYLES.find((s) => s.id === styleId);
  // step clear of text already there (upwards in the lower half, downwards in the upper half)
  const size = style?.patch.size ?? 0.08;
  let yy = y;
  for (let i = 0; i < 8; i++) {
    const clash = studio.textLayers.find((t) => t.visible && Math.abs(t.y - yy) < (t.size + size) * 0.6);
    if (!clash) break;
    yy = yy >= 0.5 ? clash.y - (clash.size + size) * 0.7 : clash.y + (clash.size + size) * 0.7;
  }
  studio.addTextLayer(0.5, Math.max(0.05, Math.min(0.95, yy)), { ...structuredClone(style?.patch ?? {}), text }, false);
  studio.openSidePanel?.('text');
  const what = kind.startsWith('word') ? 'text' : kind;
  studio.showToast(
    `Added ${what} “${text.length > 30 ? text.slice(0, 29) + '…' : text}”: drag it, or click it twice to edit`,
    'success',
    2600,
  );
  return true;
}
