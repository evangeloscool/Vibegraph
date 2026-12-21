/**
 * Effects Wiki pages for Vibegraph's panels and object features (colour grading, framing, selection,
 * object effects, removal, layers and AI). Previews run the editor's own code on the sample photo
 * and its subject mask; AI features that depend on a prompt have no fixed preview.
 */
import { titleToTextLayers } from '../../text/textLayers';
import {
  applyObjectLocalEdits,
  applyPortraitBokeh,
  autoToneAdjustments,
  computeHistogram,
  drawBackdropLayer,
  STAGE_W,
} from '../../render/canvasEngine';
import { contentAwareFill, refineAlphaBuffer } from '../../selection/maskOps';
import type { DecodedMask } from '../../selection/maskOverlay';
import { defaultObjectEdit, type ObjectLocalEdit, type SceneObject } from '../../selection/sceneObjects';
import { defaultAdjustments, defaultColorWheels, defaultCurves, defaultHslMixer, studio } from '../../studio.svelte';
import type { WikiEntry, WikiGroup } from '../types';
import {
  canvasFor,
  contextFrom,
  cutoutCanvas,
  imageOf,
  needImage,
  renderAdjustments,
  type PreviewKit,
} from '../previewKit';

export const FEATURE_GROUPS: WikiGroup[] = [
  {
    id: 'grading',
    section: 'features',
    label: 'Colour Grading',
    accent: '#f472b6',
    intro: 'Fine colour control beyond the basic sliders: per-colour mixing, split toning and hand-drawn curves.',
  },
  {
    id: 'framing',
    section: 'features',
    label: 'Framing, Text & Scenes',
    accent: '#94a3b8',
    intro: 'Change the frame around the photo: crop and straighten it, add a title, or place it in a scene.',
  },
  {
    id: 'select',
    section: 'features',
    label: 'Selection',
    accent: '#2680eb',
    intro: 'Pick what to edit. Selections feed the object effects, cut-outs and removal tools.',
  },
  {
    id: 'objects',
    section: 'features',
    label: 'Object Effects',
    accent: '#14b8a6',
    intro: 'Edits that follow the outline of a selected object, so only that object changes.',
  },
  {
    id: 'cutremove',
    section: 'features',
    label: 'Cut-out & Remove',
    accent: '#f97316',
    intro: 'Lift objects out of the photo, move them, or remove them and fill the gap. These work offline.',
  },
  {
    id: 'layersai',
    section: 'features',
    label: 'Layers & AI',
    accent: '#c084fc',
    intro:
      'Stack edits as layers and blend them, or describe a change and let the AI make it (needs an API key in Settings).',
  },
];

// ---------------------------------------------------------------------------
// Preview helpers
// ---------------------------------------------------------------------------

/** Stand-in scene object covering the whole sample, masked to the person. */
function subjectObject(edit: Partial<ObjectLocalEdit> = {}): SceneObject {
  return {
    id: 'wiki-subject',
    label: 'Person',
    shortLabel: 'Person',
    category: 'person',
    box: { x: 0, y: 0, w: 1, h: 1 },
    maskDataUrl: 'sample-mask',
    localEdit: { ...defaultObjectEdit(), ...edit },
  } as SceneObject;
}

function subjectMask(kit: PreviewKit): DecodedMask {
  // The object renderers only draw binaryCanvas
  return { binaryCanvas: kit.mask } as DecodedMask;
}

function renderObjectEdit(src: ImageData, kit: PreviewKit, edit: Partial<ObjectLocalEdit>): ImageData {
  const ctx = contextFrom(src);
  applyObjectLocalEdits(ctx, [subjectObject(edit)], () => subjectMask(kit));
  return imageOf(ctx);
}

/** Offline content-aware fill of the person (the code behind Remove Object and Magic Grab). */
let removedPromise: Promise<ImageData> | null = null;
function removeSubject(src: ImageData, kit: PreviewKit): Promise<ImageData> {
  if (!removedPromise) {
    const { width: w, height: h } = src;
    const rgb = new Uint8Array(w * h * 3);
    for (let i = 0, j = 0; i < src.data.length; i += 4, j += 3) {
      rgb[j] = src.data[i];
      rgb[j + 1] = src.data[i + 1];
      rgb[j + 2] = src.data[i + 2];
    }
    // Grow the selection a little (as you would with Expand) so no edge colour bleeds into the fill
    const hole = refineAlphaBuffer(kit.maskAlpha, w, h, 3, 0, false);
    removedPromise = contentAwareFill(rgb, hole, w, h)
      .then((out) => {
        const img = new ImageData(w, h);
        for (let i = 0, j = 0; j < img.data.length; i += 3, j += 4) {
          img.data[j] = out[i];
          img.data[j + 1] = out[i + 1];
          img.data[j + 2] = out[i + 2];
          img.data[j + 3] = 255;
        }
        return img;
      })
      .catch((err) => {
        removedPromise = null;
        throw err;
      });
  }
  return removedPromise;
}

function selectionOverlay(src: ImageData, kit: PreviewKit): ImageData {
  const { width: w, height: h } = src;
  const out = new ImageData(new Uint8ClampedArray(src.data), w, h);
  const a = kit.maskAlpha;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && a[y * w + x] >= 128;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = i * 4;
      const isIn = a[i] >= 128;
      let edge = false;
      for (let dy = -1; dy <= 1 && !edge; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (inside(x + dx, y + dy) !== isIn) {
            edge = true;
            break;
          }
        }
      }
      if (edge && isIn) {
        out.data[p] = 255;
        out.data[p + 1] = 255;
        out.data[p + 2] = 255;
      } else if (edge) {
        out.data[p] = 38;
        out.data[p + 1] = 128;
        out.data[p + 2] = 235;
      } else if (isIn) {
        const t = 0.38;
        out.data[p] = out.data[p] * (1 - t) + 38 * t;
        out.data[p + 1] = out.data[p + 1] * (1 - t) + 128 * t;
        out.data[p + 2] = out.data[p + 2] * (1 - t) + 235 * t;
      }
    }
  }
  return out;
}

/** The demo brush stroke (over the driftwood), as an opaque red canvas. */
function brushStrokeCanvas(w: number, h: number): CanvasRenderingContext2D {
  const paint = canvasFor(w, h);
  paint.fillStyle = '#ef4444';
  const path: [number, number][] = [
    [0.12, 0.655],
    [0.24, 0.67],
    [0.4, 0.655],
    [0.57, 0.675],
    [0.53, 0.71],
    [0.32, 0.69],
    [0.12, 0.73],
    [0.3, 0.74],
    [0.42, 0.72],
    [0.28, 0.79],
    [0.27, 0.83],
  ];
  const r = w * 0.05;
  for (let k = 0; k < path.length - 1; k++) {
    const [x0, y0] = path[k];
    const [x1, y1] = path[k + 1];
    const steps = 24;
    for (let t = 0; t <= steps; t++) {
      const f = t / steps;
      paint.beginPath();
      paint.arc((x0 + (x1 - x0) * f) * w, (y0 + (y1 - y0) * f) * h, r, 0, Math.PI * 2);
      paint.fill();
    }
  }
  return paint;
}

function maskBrushStroke(src: ImageData): ImageData {
  const ctx = contextFrom(src);
  const paint = brushStrokeCanvas(src.width, src.height);
  // Same red the canvas paints with (rgba 239,68,68 at 46%)
  ctx.globalAlpha = 0.46;
  ctx.drawImage(paint.canvas, 0, 0);
  return imageOf(ctx);
}

/** Spot Healing on the demo stroke: the same offline fill and soft edge as the real tool. */
async function healStroke(src: ImageData): Promise<ImageData> {
  const { width: w, height: h } = src;
  const stroke = imageOf(brushStrokeCanvas(w, h)).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = stroke[i * 4 + 3] > 10 ? 255 : 0;
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0, j = 0; i < src.data.length; i += 4, j += 3) {
    rgb[j] = src.data[i];
    rgb[j + 1] = src.data[i + 1];
    rgb[j + 2] = src.data[i + 2];
  }
  const filled = await contentAwareFill(rgb, mask, w, h);
  const soft = refineAlphaBuffer(mask, w, h, 2, 2, false);
  const out = new ImageData(new Uint8ClampedArray(src.data), w, h);
  for (let i = 0, j = 0; i < out.data.length; i += 4, j += 3) {
    const a = soft[i >> 2] / 255;
    if (a <= 0) continue;
    out.data[i] += (filled[j] - out.data[i]) * a;
    out.data[i + 1] += (filled[j + 1] - out.data[i + 1]) * a;
    out.data[i + 2] += (filled[j + 2] - out.data[i + 2]) * a;
  }
  return out;
}

function eyedropperPreview(src: ImageData): ImageData {
  const { width: w, height: h } = src;
  const px = Math.round(w * 0.47);
  const py = Math.round(h * 0.48);
  let r = 0,
    g = 0,
    b = 0,
    n = 0;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const p = ((py + dy) * w + (px + dx)) * 4;
      r += src.data[p];
      g += src.data[p + 1];
      b += src.data[p + 2];
      n++;
    }
  }
  r = Math.round(r / n);
  g = Math.round(g / n);
  b = Math.round(b / n);
  const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  const ctx = contextFrom(src);
  // Loupe ring in the sampled colour
  ctx.lineWidth = 7;
  ctx.strokeStyle = hex;
  ctx.beginPath();
  ctx.arc(px, py, 16, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(px, py, 20, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(px - 4, py);
  ctx.lineTo(px + 4, py);
  ctx.moveTo(px, py - 4);
  ctx.lineTo(px, py + 4);
  ctx.stroke();
  // Readout card
  const cx = px + 28;
  const cy = py - 14;
  ctx.fillStyle = 'rgba(20,20,20,0.88)';
  ctx.beginPath();
  ctx.roundRect(cx, cy, 128, 40, 6);
  ctx.fill();
  ctx.fillStyle = hex;
  ctx.fillRect(cx + 8, cy + 8, 24, 24);
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 12px ui-monospace, monospace';
  ctx.fillText(hex, cx + 40, cy + 18);
  ctx.fillStyle = '#b5b5b5';
  ctx.font = '10px ui-monospace, monospace';
  ctx.fillText(`RGB ${r} ${g} ${b}`, cx + 40, cy + 32);
  return imageOf(ctx);
}

function checkerboard(ctx: CanvasRenderingContext2D) {
  const { width: w, height: h } = ctx.canvas;
  const size = 12;
  for (let y = 0; y < h; y += size) {
    for (let x = 0; x < w; x += size) {
      ctx.fillStyle = (x / size + y / size) % 2 === 0 ? '#f2f2f2' : '#d4d4d4';
      ctx.fillRect(x, y, size, size);
    }
  }
}

function sceneCard(src: ImageData, backdrop: string): ImageData {
  const { width: w, height: h } = src;
  const ctx = canvasFor(w, h);
  drawBackdropLayer(ctx, backdrop, w, h);
  // Same framing as the editor: the photo floats on the scene with a soft shadow
  const s = w / STAGE_W;
  const scale = Math.min((w - 72 * s * 2.2) / w, (h - 48 * s * 2.2) / h);
  const dw = w * scale;
  const dh = h * scale;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 32 * s;
  ctx.drawImage(contextFrom(src).canvas, (w - dw) / 2, (h - dh) / 2, dw, dh);
  ctx.restore();
  return imageOf(ctx);
}

function toolHint(message: string) {
  studio.showToast(message, 'info', 2600);
}

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

type FeatureDraft = Omit<WikiEntry, 'keywords' | 'settingsTitle'> & {
  keywords?: string[];
  settingsTitle?: string;
};

function entry(d: FeatureDraft): WikiEntry {
  return { settingsTitle: 'Controls', keywords: [], ...d };
}

function openPanelUse(panel: string) {
  return () => {
    if (!needImage()) return;
    void studio.openPanel?.(panel);
  };
}

export function featureEntries(): WikiEntry[] {
  return [
    // --- Colour grading ---
    entry({
      id: 'feature:hsl',
      name: 'HSL Colour Mixer',
      group: 'grading',
      summary:
        'Changes one colour family at a time: shift its hue, make it stronger or weaker, brighter or darker. Six bands: red, orange, yellow, green, blue and purple.',
      goodFor: 'Bluer skies, richer foliage or brighter skin without touching the other colours.',
      settings: [
        { label: 'Hue', value: '−60° to +60° per band' },
        { label: 'Saturation', value: '−100 to +100 per band' },
        { label: 'Luminance', value: '−100 to +100 per band' },
        { label: 'Where', value: 'Color & Optics Lab' },
      ],
      keywords: ['hsl', 'mixer', 'colour mixer', 'color', 'hue', 'saturation', 'luminance', 'selective color'],
      related: ['feature:wheels', 'slider:vibrance', 'slider:hue'],
      previewNote: 'Blue +60 saturation, −15 hue · Orange +20 luminance',
      render: (src) => {
        const hsl = defaultHslMixer();
        hsl.blue = { hue: -15, sat: 60, lum: -15 };
        hsl.orange = { hue: 0, sat: -10, lum: 20 };
        return renderAdjustments(src, {}, { hsl });
      },
      useLabel: 'Open Color Lab',
      use: openPanelUse('colorlab'),
    }),
    entry({
      id: 'feature:wheels',
      name: 'Colour Wheels',
      group: 'grading',
      summary:
        'Three-way colour grading: tint the shadows, midtones and highlights separately, each with its own hue, strength and brightness.',
      goodFor: 'Cinematic split toning, such as teal shadows with warm highlights.',
      settings: [
        { label: 'Wheels', value: 'Shadows · Midtones · Highlights' },
        { label: 'Hue', value: '0° to 360°' },
        { label: 'Strength', value: '0 to 100' },
        { label: 'Brightness', value: '−50 to +50' },
        { label: 'Where', value: 'Color & Optics Lab' },
      ],
      keywords: ['color wheels', 'colour wheels', 'grading', 'split tone', 'teal orange', 'shadows', 'highlights'],
      related: ['feature:hsl', 'look:cine', 'tool:gradientMap'],
      previewNote: 'Teal shadows, warm highlights',
      render: (src) => {
        const wheels = defaultColorWheels();
        wheels.shadows = { hue: 195, sat: 45, lum: -6 };
        wheels.midtones = { hue: 35, sat: 12, lum: 0 };
        wheels.highlights = { hue: 40, sat: 35, lum: 4 };
        return renderAdjustments(src, {}, { wheels });
      },
      useLabel: 'Open Color Lab',
      use: openPanelUse('colorlab'),
    }),
    entry({
      id: 'feature:curves',
      name: 'Custom Curves',
      group: 'grading',
      summary:
        'Draw your own tone curve for all channels together or for red, green and blue separately. Drag points to remap any brightness level.',
      goodFor: 'Precise contrast, faded film blacks and colour casts in just the shadows or highlights.',
      settings: [
        { label: 'Channels', value: 'RGB · Red · Green · Blue' },
        { label: 'Points', value: 'Click to add, drag to move' },
        { label: 'Where', value: 'Curves & Color panel' },
      ],
      keywords: ['curves', 'tone curve', 'rgb curve', 'channel'],
      related: ['curve:s-curve', 'curve:matte', 'curve:cross'],
      previewNote: 'Soft S-curve with lifted, blue-tinted blacks',
      render: (src) => {
        const curves = defaultCurves();
        curves.rgb = [
          { x: 0, y: 0.06 },
          { x: 0.3, y: 0.22 },
          { x: 0.72, y: 0.82 },
          { x: 1, y: 0.97 },
        ];
        curves.b = [
          { x: 0, y: 0.14 },
          { x: 0.5, y: 0.5 },
          { x: 1, y: 0.92 },
        ];
        return renderAdjustments(src, {}, { curves });
      },
      useLabel: 'Open Curves',
      use: openPanelUse('curves'),
    }),
    entry({
      id: 'feature:autotone',
      name: 'Auto Tone',
      group: 'grading',
      summary: 'Reads the histogram and sets exposure, contrast, shadows and highlights for you in one click.',
      goodFor: 'A quick starting point for dark, bright or flat photos.',
      settingsTitle: 'What it sets',
      settings: [
        { label: 'Exposure', value: 'towards mid-grey (max ±35)' },
        { label: 'Contrast', value: 'more when the photo is flat' },
        { label: 'Shadows', value: '+22 if over 6% are clipped' },
        { label: 'Highlights', value: '−20 if over 6% are clipped' },
        { label: 'Vibrance', value: 'at least +12' },
        { label: 'Shortcut', value: 'A' },
      ],
      keywords: ['auto', 'auto tone', 'auto fix', 'histogram', 'one click'],
      related: ['slider:exposure', 'slider:contrast', 'tool:levels'],
      previewNote: 'Auto Tone on the sample',
      render: (src) => {
        const hist = computeHistogram(contextFrom(src));
        const adj = autoToneAdjustments({ ...defaultAdjustments(), vignette: 0 }, hist);
        return renderAdjustments(src, adj);
      },
      useLabel: 'Run Auto Tone',
      use: () => {
        if (!needImage()) return;
        studio.runAutoTone?.();
      },
    }),

    // --- Framing, text & scenes ---
    entry({
      id: 'feature:crop',
      name: 'Crop & Straighten',
      group: 'framing',
      summary:
        'Crop to a fixed or free aspect ratio, rotate in 90° steps, straighten a tilted horizon and flip the photo. Straightening zooms in slightly so no empty corners show.',
      goodFor: 'Fixing crooked horizons and cropping for Instagram (4:5), stories (9:16) or prints (3:2).',
      settings: [
        { label: 'Aspect', value: 'Free · 1:1 · 4:5 · 16:9 · 3:2 · 9:16' },
        { label: 'Rotate', value: '90° steps' },
        { label: 'Straighten', value: 'fine angle' },
        { label: 'Flip', value: 'Horizontal · Vertical' },
      ],
      keywords: ['crop', 'straighten', 'rotate', 'flip', 'mirror', 'aspect ratio', 'horizon', 'transform'],
      related: ['tool:lensDistortion', 'slider:vignette'],
      previewNote: 'Straightened 8° and flipped horizontally',
      render: (src) => {
        // Same rotate + flip as the editor, zoomed so a tall photo's corners stay filled too
        const { width: w, height: h } = src;
        const rad = (8 * Math.PI) / 180;
        const cover = Math.cos(rad) + Math.sin(rad) * Math.max(w / h, h / w);
        const ctx = canvasFor(w, h);
        ctx.translate(w / 2, h / 2);
        ctx.rotate(rad);
        ctx.scale(-cover, cover);
        ctx.drawImage(contextFrom(src).canvas, -w / 2, -h / 2, w, h);
        return imageOf(ctx);
      },
      useLabel: 'Open Crop',
      use: openPanelUse('crop'),
    }),
    entry({
      id: 'feature:title',
      name: 'Text',
      group: 'framing',
      summary:
        'Type layers over the photo: click to add, type right on the canvas, drag to move, resize, wrap into a paragraph box and rotate. Any installed font, with outline, shadow, glow and a background box. Saved in projects and in every export.',
      goodFor: 'Titles, captions, watermarks, posters, covers, thumbnails and social posts.',
      settings: [
        { label: 'Character', value: 'Font · weight · italic · caps · size · letter spacing · line height · colour' },
        { label: 'Paragraph', value: 'Align · wrap width · rotate · opacity · blend' },
        { label: 'Effects', value: 'Outline · drop shadow · outer glow · background box' },
      ],
      keywords: ['text', 'title', 'typography', 'type', 'poster', 'caption', 'font', 'cover', 'watermark', 'headline'],
      related: ['slider:fade', 'slider:grain', 'feature:backdrop'],
      previewNote: 'Editorial style, white text on the sky',
      render: (src) =>
        renderAdjustments(
          src,
          {},
          {
            textLayers: titleToTextLayers({
              title: 'STILLWATER',
              subtitle: 'FIELD NOTES · NO. 04',
              position: 'top',
              style: 'editorial',
              color: '#ffffff',
            }),
          },
        ),
      useLabel: 'Open Text panel',
      use: openPanelUse('typography'),
    }),
    entry({
      id: 'feature:backdrop',
      name: 'Backdrop Scenes',
      group: 'framing',
      summary:
        'Presents the whole photo as a floating print on a designed scene: a studio sweep, sunlit marble, neon city bokeh or a terracotta arch.',
      goodFor: 'Mock-ups, portfolio shots and product presentations.',
      settings: [
        { label: 'Scenes', value: 'Original · Soft Cyclorama · Sunlit Marble · Tokyo Night · Terracotta Arch' },
        { label: 'Match', value: 'Temperature · Exposure · Vignette' },
        { label: 'Where', value: 'Replace Background panel' },
      ],
      keywords: ['backdrop', 'background', 'scene', 'mockup', 'frame', 'studio'],
      related: ['feature:aibackground', 'feature:cutout'],
      previewNote: 'Tokyo Night scene',
      render: (src) => sceneCard(src, 'tokyo'),
      useLabel: 'Open Backdrops',
      use: openPanelUse('backdrop'),
    }),

    // --- Selection ---
    entry({
      id: 'feature:select',
      name: 'Click & Box Select',
      group: 'select',
      summary:
        'Click anything to select it with the on-device EdgeTAM model, which follows hair and fine edges. Drag a box to select an area, Shift-click to add, Alt-click to remove, and press Tab for a smaller or larger part.',
      goodFor: 'Picking a person, object or part to edit, cut out or remove.',
      settings: [
        { label: 'Click', value: 'select object' },
        { label: 'Drag', value: 'box select' },
        { label: 'Shift / Alt + click', value: 'add / remove' },
        { label: 'Tab', value: 'part · object · whole' },
        { label: 'Edges', value: 'Expand · Feather · Invert' },
      ],
      keywords: ['select', 'selection', 'mask', 'click', 'sam', 'edgetam', 'subject', 'object', 'hair'],
      related: ['feature:maskbrush', 'feature:objectadjust', 'feature:cutout'],
      previewNote: 'Selected subject, as shown on the canvas',
      render: (src, kit) => selectionOverlay(src, kit),
      useLabel: 'Use Select tool',
      use: () => {
        if (!needImage()) return;
        studio.activeTool = 'select';
        studio.showObjectOverlay = true;
        toolHint('Click anything in the photo to select it, or drag a box');
      },
    }),
    entry({
      id: 'feature:maskbrush',
      name: 'Mask Brush',
      group: 'select',
      summary:
        'Paint a mask by hand, or paint into the one you have selected. Use it for adjustments, effects, healing or Generative Fill.',
      goodFor: 'Areas that are not a clear object, such as shadows, reflections or a patch of texture.',
      settings: [
        { label: 'Brush size', value: 'adjustable' },
        { label: 'Shortcut', value: 'M' },
        { label: 'Alt', value: 'paint out' },
        { label: 'Where', value: 'Select tool, or the Masks panel' },
      ],
      keywords: ['mask', 'brush', 'paint', 'quick mask', 'manual'],
      related: ['feature:spotheal', 'feature:genfill', 'feature:select'],
      previewNote: 'Brush painted over the driftwood',
      render: (src) => maskBrushStroke(src),
      useLabel: 'Use Mask Brush',
      use: () => {
        if (!needImage()) return;
        void studio.openPanel?.('inpaint');
        studio.maskMode = true;
      },
    }),
    entry({
      id: 'feature:eyedropper',
      name: 'Eyedropper',
      group: 'select',
      summary: 'Click any pixel to read its colour as hex, RGB and HSL. The hex code is copied to the clipboard.',
      goodFor: 'Matching text, outline or glow colours to the photo.',
      settings: [
        { label: 'Shows', value: 'Hex · RGB · HSL' },
        { label: 'Click', value: 'copies hex' },
        { label: 'Shortcut', value: 'I' },
      ],
      keywords: ['eyedropper', 'color picker', 'colour picker', 'sample', 'hex'],
      related: ['feature:title', 'feature:outline'],
      previewNote: 'Sampling the peach',
      render: (src) => eyedropperPreview(src),
      useLabel: 'Use Eyedropper',
      use: () => {
        if (!needImage()) return;
        studio.activeTool = 'eyedropper';
        toolHint('Click the photo to sample a colour');
      },
    }),

    // --- Object effects ---
    entry({
      id: 'feature:objectadjust',
      name: 'Object Adjust',
      group: 'objects',
      summary:
        'Change just the selected object: recolour it with a tint, shift its hue, brighten, saturate, blur or fade it.',
      goodFor: 'Changing the colour of clothes, cars or products, or toning down a distracting object.',
      settings: [
        { label: 'Tint', value: 'any colour, 0 to 100%' },
        { label: 'Hue', value: '−180° to +180°' },
        { label: 'Brightness', value: '−60 to +60' },
        { label: 'Saturation', value: '−100 to +100' },
        { label: 'Blur', value: '0 to 20 px' },
        { label: 'Opacity', value: '0 to 100%' },
      ],
      keywords: ['object', 'recolor', 'recolour', 'tint', 'local', 'selective'],
      related: ['feature:select', 'feature:shadow', 'feature:hsl'],
      previewNote: 'Person tinted violet (55%)',
      render: (src, kit) => renderObjectEdit(src, kit, { tintHex: '#7c3aed', tintStrength: 55 }),
      useLabel: 'Use Select tool',
      use: () => {
        if (!needImage()) return;
        studio.activeTool = 'select';
        studio.showObjectOverlay = true;
        toolHint('Click an object to open its controls');
      },
    }),
    entry({
      id: 'feature:shadow',
      name: 'Drop Shadow',
      group: 'objects',
      summary: 'Casts a soft shadow behind the selected object that follows its exact outline.',
      goodFor: 'Making cut-outs and products pop off the background.',
      settings: [
        { label: 'Opacity', value: '0 to 100%' },
        { label: 'Blur', value: '0 to 40 px' },
        { label: 'Offset', value: '−20 to +40 px' },
      ],
      keywords: ['shadow', 'drop shadow', 'object fx', 'depth'],
      related: ['feature:glow', 'feature:outline', 'feature:cutout'],
      previewNote: 'Shadow 100%, blur 14 px, offset 40 px',
      render: (src, kit) => renderObjectEdit(src, kit, { fxShadowOpacity: 100, fxShadowBlur: 14, fxShadowOffsetY: 40 }),
      useLabel: 'Open Color Lab',
      use: openPanelUse('colorlab'),
    }),
    entry({
      id: 'feature:glow',
      name: 'Outer Glow',
      group: 'objects',
      summary: 'Adds a coloured glow around the selected object.',
      goodFor: 'Neon, gaming and thumbnail looks that make a subject stand out.',
      settings: [
        { label: 'Colour', value: 'any' },
        { label: 'Strength', value: '0 to 100%' },
        { label: 'Blur', value: '0 to 40 px' },
      ],
      keywords: ['glow', 'outer glow', 'rim', 'neon', 'object fx', 'halo'],
      related: ['feature:shadow', 'feature:outline', 'tool:glowingEdges'],
      previewNote: 'Cyan glow at full strength',
      render: (src, kit) => renderObjectEdit(src, kit, { fxGlowStrength: 100, fxGlowColor: '#38bdf8', fxGlowBlur: 22 }),
      useLabel: 'Open Color Lab',
      use: openPanelUse('colorlab'),
    }),
    entry({
      id: 'feature:outline',
      name: 'Sticker Outline',
      group: 'objects',
      summary: 'Draws a solid die-cut outline around the selected object, like a sticker.',
      goodFor: 'Stickers, thumbnails, memes and collage cut-outs.',
      settings: [
        { label: 'Width', value: '0 to 16 px' },
        { label: 'Colour', value: 'any (white by default)' },
      ],
      keywords: ['outline', 'stroke', 'sticker', 'border', 'die cut', 'object fx'],
      related: ['feature:cutout', 'feature:glow', 'feature:shadow'],
      previewNote: 'White 12 px outline',
      render: (src, kit) => renderObjectEdit(src, kit, { fxStrokeWidth: 12, fxStrokeColor: '#ffffff' }),
      useLabel: 'Open Color Lab',
      use: openPanelUse('colorlab'),
    }),
    entry({
      id: 'feature:bokeh',
      name: 'Portrait Bokeh',
      group: 'objects',
      summary:
        'Blurs everything behind the selected subject while keeping the subject sharp, like a wide-aperture lens.',
      goodFor: 'Portraits and product shots with a busy background.',
      settings: [
        { label: 'Blur', value: '0 to 24 px' },
        { label: 'Subject', value: 'the selected object' },
        { label: 'Where', value: 'Color & Optics Lab' },
      ],
      keywords: ['bokeh', 'portrait', 'depth of field', 'background blur', 'blur background'],
      related: ['tool:gaussianBlur', 'tool:tiltShift', 'feature:select'],
      previewNote: 'Background blur 24 px',
      render: (src, kit) => {
        const ctx = contextFrom(src);
        applyPortraitBokeh(ctx, { enabled: true, blurPx: 24, subjectObjectId: null }, [subjectObject()], () =>
          subjectMask(kit),
        );
        return imageOf(ctx);
      },
      useLabel: 'Open Color Lab',
      use: openPanelUse('colorlab'),
    }),

    // --- Cut-out & remove ---
    entry({
      id: 'feature:cutout',
      name: 'Cut-out',
      group: 'cutremove',
      summary:
        'Exports the selected object as a transparent PNG, or lifts it onto its own layer so you can move and edit it.',
      goodFor: 'Product shots, stickers, collages and new backgrounds.',
      settings: [
        { label: 'Export', value: 'transparent PNG at full resolution' },
        { label: 'Lift as layer', value: 'movable copy on a new layer' },
      ],
      keywords: ['cutout', 'cut out', 'remove background', 'transparent', 'png', 'lift', 'layer'],
      related: ['feature:magicgrab', 'feature:outline', 'feature:select'],
      previewNote: 'Person on a transparent background',
      render: (src, kit) => {
        const ctx = canvasFor(src.width, src.height);
        checkerboard(ctx);
        ctx.drawImage(cutoutCanvas(src, kit), 0, 0);
        return imageOf(ctx);
      },
      useLabel: 'Export cut-out',
      use: () => {
        if (!needImage()) return;
        studio.exportSelectedCutout?.();
      },
    }),
    entry({
      id: 'feature:remove',
      name: 'Remove Object',
      group: 'cutremove',
      summary:
        'Erases the selected object and fills the gap with matching background texture. Runs offline on your computer.',
      goodFor: 'Removing people, signs, bins and clutter in front of simple backgrounds.',
      settings: [
        { label: 'Engine', value: 'Content-aware fill (offline)' },
        { label: 'Result', value: 'new layer, undoable' },
      ],
      keywords: ['remove', 'erase', 'delete object', 'content aware', 'clean up', 'inpaint'],
      related: ['feature:genfill', 'feature:magicgrab', 'tool:dustScratches'],
      previewNote: 'Driftwood removed, water filled in',
      render: (src) => healStroke(src),
      useLabel: 'Remove selected',
      use: () => {
        if (!needImage()) return;
        void studio.runOfflineRemoveSelected?.();
      },
    }),
    entry({
      id: 'feature:spotheal',
      name: 'Spot Healing',
      group: 'cutremove',
      summary:
        'Paint over a blemish, sensor dust, a wire or a stray shadow with the Mask Brush, then heal it: the area is filled from its surroundings at full resolution, offline.',
      goodFor: 'Spots, dust, small distractions and skin blemishes. For whole objects, use Remove Object.',
      settings: [
        { label: 'Paint', value: 'Mask Brush (M)' },
        { label: 'Heal', value: 'J, or Heal Painted Area' },
        { label: 'Result', value: 'one "Spot Heal" layer, undoable' },
      ],
      keywords: [
        'spot healing',
        'heal',
        'healing brush',
        'blemish',
        'dust',
        'spot removal',
        'clone',
        'retouch',
        'remove spot',
      ],
      related: ['feature:maskbrush', 'feature:remove', 'tool:dustScratches'],
      previewNote: 'The Mask Brush stroke over the driftwood, healed',
      render: (src) => healStroke(src),
      useLabel: 'Use Mask Brush',
      use: () => {
        if (!needImage()) return;
        void studio.openPanel?.('inpaint');
        studio.maskMode = true;
        toolHint('Paint over the spot, then press J to heal it');
      },
    }),
    entry({
      id: 'feature:magicgrab',
      name: 'Magic Grab',
      group: 'cutremove',
      summary: 'Lifts the selected object, fills the hole it leaves, and lets you drag the object somewhere else.',
      goodFor: 'Re-composing a shot: moving a person, product or pet to a better spot.',
      settings: [
        { label: 'Steps', value: 'cut-out → fill the gap → move' },
        { label: 'Result', value: 'two layers you can still adjust' },
      ],
      keywords: ['magic grab', 'move object', 'reposition', 'recompose', 'move'],
      related: ['feature:remove', 'feature:cutout'],
      previewNote: 'Person moved to the right',
      render: async (src, kit) => {
        const filled = await removeSubject(src, kit);
        const ctx = contextFrom(filled);
        ctx.drawImage(cutoutCanvas(src, kit), Math.round(src.width * 0.09), 0);
        return imageOf(ctx);
      },
      useLabel: 'Grab selected',
      use: () => {
        if (!needImage()) return;
        void studio.magicGrabSelected?.();
      },
    }),

    // --- Layers & AI ---
    entry({
      id: 'feature:blend',
      name: 'Layer Blend Modes',
      group: 'layersai',
      summary: 'Every layer has an opacity and a blend mode that sets how it mixes with the layers below.',
      goodFor:
        'Colour washes (Soft Light, Overlay), darkening (Multiply), light effects (Screen) and recolouring (Color).',
      settings: [
        { label: 'Modes', value: 'Normal · Soft Light · Overlay · Multiply · Screen · Color' },
        { label: 'Opacity', value: '0 to 100%' },
        { label: 'Where', value: 'Layers panel' },
      ],
      keywords: ['layers', 'blend', 'blend mode', 'opacity', 'soft light', 'overlay', 'multiply', 'screen'],
      related: ['feature:cutout', 'tool:lightLeak'],
      previewNote: 'Sunset gradient layer in Soft Light',
      render: (src) => {
        const ctx = contextFrom(src);
        const g = ctx.createLinearGradient(0, 0, src.width, src.height);
        g.addColorStop(0, '#ff7a18');
        g.addColorStop(0.55, '#d6336c');
        g.addColorStop(1, '#5b21b6');
        ctx.globalCompositeOperation = 'soft-light';
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, src.width, src.height);
        return imageOf(ctx);
      },
      useLabel: 'Open Layers',
      use: openPanelUse('layers'),
    }),
    entry({
      id: 'feature:aibackground',
      name: 'AI New Background',
      group: 'layersai',
      summary:
        'Keeps your subject and asks the AI to paint a new background from a scene preset or your own description.',
      goodFor: 'Product photos, profile pictures and placing a subject somewhere new.',
      settings: [
        { label: 'Scenes', value: 'presets or your own prompt' },
        { label: 'Needs', value: 'an AI API key (Settings)' },
      ],
      keywords: ['ai', 'background', 'replace background', 'new background', 'generate'],
      related: ['feature:backdrop', 'feature:cutout'],
      previewNote: 'Illustration: cut-out over the Tokyo Night scene',
      illustration: true,
      render: (src, kit) => {
        const ctx = canvasFor(src.width, src.height);
        drawBackdropLayer(ctx, 'tokyo', src.width, src.height);
        ctx.drawImage(cutoutCanvas(src, kit), 0, 0);
        return imageOf(ctx);
      },
      useLabel: 'Open Backdrops',
      use: openPanelUse('backdrop'),
    }),
    entry({
      id: 'feature:genfill',
      name: 'Generative Fill',
      group: 'layersai',
      summary: 'The AI repaints a masked area from your description: remove something, add something, or relight it.',
      goodFor: 'Removals on complex backgrounds, and adding or changing details.',
      settings: [
        { label: 'Mask', value: 'Mask Brush or a selected object' },
        { label: 'Prompt', value: 'what should be there' },
        { label: 'Needs', value: 'an AI API key (Settings)' },
      ],
      keywords: ['ai', 'generative fill', 'inpaint', 'fill', 'replace', 'add'],
      related: ['feature:maskbrush', 'feature:remove', 'feature:aiedit'],
      previewNote: '',
      noPreview:
        'The result depends on your prompt, so there is no fixed preview. For a guaranteed offline removal, see Remove Object.',
      useLabel: 'Open Generative Fill',
      use: openPanelUse('inpaint'),
    }),
    entry({
      id: 'feature:aiedit',
      name: 'AI Edit',
      group: 'layersai',
      summary:
        'Describe any change in the Vibegraph AI bar under the photo ("make it golden hour", "remove the lamp post"). With an object selected, the edit stays inside it.',
      goodFor: 'Edits that no slider can do, and quick experiments.',
      settings: [
        { label: 'Where', value: 'Vibegraph AI bar' },
        { label: 'Scope', value: 'whole photo or the selected object' },
        { label: 'Needs', value: 'an AI API key (Settings)' },
      ],
      keywords: ['ai', 'prompt', 'edit', 'generate', 'vibegraph ai'],
      related: ['feature:genfill', 'feature:aibackground'],
      previewNote: '',
      noPreview: 'The result depends on what you ask for, so there is no fixed preview.',
      useLabel: 'How to use',
      use: () => toolHint('Type what you want in the Vibegraph AI bar under the photo'),
    }),
    entry({
      id: 'feature:aienhance',
      name: 'AI Enhance',
      group: 'layersai',
      summary: 'Asks the AI to subtly improve sharpness and micro-contrast while keeping the composition unchanged.',
      goodFor: 'Soft or slightly blurry photos when sharpening alone is not enough.',
      settings: [
        { label: 'Where', value: 'Crop & Optics panel' },
        { label: 'Needs', value: 'an AI API key (Settings)' },
      ],
      keywords: ['ai', 'enhance', 'sharpen', 'clarity', 'upscale', 'improve'],
      related: ['slider:sharpen', 'slider:clarity', 'tool:smartSharpen'],
      previewNote: '',
      noPreview: 'AI results vary from photo to photo, so there is no fixed preview.',
      useLabel: 'Open Crop & Optics',
      use: openPanelUse('crop'),
    }),
  ];
}
