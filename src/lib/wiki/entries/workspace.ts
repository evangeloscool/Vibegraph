/**
 * Pages for the tools, panels and commands around the photo: painting, retouching, masks, layers and
 * files. They have no before/after picture: what they do depends on where you use them.
 *
 * `covers` says which tool, panel or menu command a page is about. tests/catalogue.test.mjs fails when
 * the app has one that no page covers, so nothing stays unknown to the AI.
 */
import { startPerspectiveCrop } from '../../canvas/perspectiveCrop.svelte';
import { samplers } from '../../canvas/samplers.svelte';
import { sizeDialog } from '../../canvas/sizeDialog.svelte';
import { startPuppet } from '../../layers/puppet.svelte';
import { convertToSmartObject } from '../../layers/smartObjects';
import { paint } from '../../paint/paintBrush.svelte';
import { pickSelectShape } from '../../selection/masks';
import { openColorRange } from '../../selection/colorRange.svelte';
import { studio, type ActiveTool } from '../../studio.svelte';
import { needImage } from '../previewKit';
import type { WikiEntry } from '../types';

interface Page {
  id: string;
  name: string;
  group: string;
  summary: string;
  goodFor: string;
  keywords: string[];
  covers: string[];
  related?: string[];
  where: string;
  /** Works without an open photo. */
  always?: boolean;
  open: () => unknown;
}

const tool = (t: ActiveTool) => () => (studio.activeTool = t);
const hint = (text: string) => studio.showToast(text, 'info', 2600);
/** Opens something that needs a layer to work on. */
const withLayer = (run: () => unknown, need: string) => () => (studio.activeLayer ? run() : hint(need));
const layersPanel = () => studio.openPanel?.('layers');

const PAGES: Page[] = [
  // --- Paint & retouch ---
  {
    id: 'brush',
    name: 'Brush & Pencil',
    group: 'paint',
    summary: 'Paints colour on its own layer, with a soft brush or a hard pencil. Follows pen pressure.',
    goodFor: 'Drawing, colouring in, painted light and shadow, touch-ups by hand.',
    keywords: ['brush', 'pencil', 'paint', 'draw', 'smudge', 'pen pressure'],
    covers: ['tool:paint'],
    related: ['feature:eraser', 'feature:bucket'],
    where: 'Tool rail (B)',
    open: () => {
      paint.mode = 'brush';
      studio.activeTool = 'paint';
    },
  },
  {
    id: 'eraser',
    name: 'Eraser',
    group: 'paint',
    summary: 'Rubs out parts of a painted or picture layer. The photo underneath stays.',
    goodFor: 'Cleaning up painted layers and pasted pictures.',
    keywords: ['eraser', 'erase', 'rub out'],
    covers: [],
    related: ['feature:brush', 'feature:historybrush'],
    where: 'Tool rail (E)',
    open: () => {
      paint.mode = 'eraser';
      studio.activeTool = 'paint';
    },
  },
  {
    id: 'historybrush',
    name: 'History Brush',
    group: 'paint',
    summary: 'Paints an earlier step of your edits back in, only where you brush.',
    goodFor: 'Taking an edit back in one place, such as an effect that went over a face.',
    keywords: ['history brush', 'paint back', 'restore'],
    covers: ['tool:historyBrush'],
    related: ['feature:history'],
    where: 'Tool rail (Y)',
    open: tool('historyBrush'),
  },
  {
    id: 'clone',
    name: 'Heal & Clone',
    group: 'paint',
    summary:
      'Covers a spot with pixels from another place. Heal blends in their light and colour, Clone copies them exactly.',
    goodFor: 'Blemishes, dust, wires, and repeating a texture.',
    keywords: ['clone', 'stamp', 'heal', 'retouch', 'blemish', 'spot', 'dust'],
    covers: ['tool:retouch', 'side:retouch', 'menu:Retouch'],
    related: ['feature:spotheal', 'tool:skinSmoothing'],
    where: 'Tool rail (Q)',
    open: () => {
      studio.activeTool = 'retouch';
      studio.openSidePanel?.('retouch');
    },
  },
  {
    id: 'liquify',
    name: 'Liquify',
    group: 'paint',
    summary: 'Pushes, twirls, shrinks or grows parts of the photo as if it were wet paint.',
    goodFor: 'Shaping clothes and hair, small corrections of outlines, surreal bends.',
    keywords: ['liquify', 'push', 'warp', 'bloat', 'pucker', 'twirl', 'reshape'],
    covers: ['tool:liquify'],
    related: ['feature:puppet', 'feature:transform'],
    where: 'Tool rail (Ctrl+Shift+X)',
    open: tool('liquify'),
  },
  {
    id: 'gradient',
    name: 'Gradient',
    group: 'paint',
    summary: 'Drags out a smooth blend between two colours, or from a colour to nothing, on its own layer.',
    goodFor: 'Tinted skies, soft colour washes, backgrounds for text.',
    keywords: ['gradient', 'blend', 'fade', 'linear', 'radial'],
    covers: ['tool:gradient'],
    related: ['feature:bucket', 'tool:gradientMap', 'feature:gradientmask'],
    where: 'Tool rail (Shift+G)',
    open: tool('gradient'),
  },
  {
    id: 'bucket',
    name: 'Paint Bucket',
    group: 'paint',
    summary: 'Pours a colour over the area you click, as far as similar pixels go.',
    goodFor: 'Flat areas, line art, logos and plain backgrounds.',
    keywords: ['bucket', 'fill', 'pour', 'solid colour'],
    covers: ['tool:bucket'],
    related: ['feature:gradient', 'feature:wand'],
    where: 'Tool rail (K)',
    open: tool('bucket'),
  },
  {
    id: 'shapes',
    name: 'Shapes',
    group: 'paint',
    summary: 'Draws rectangles, ellipses, polygons, stars, lines and arrows that stay editable.',
    goodFor: 'Frames, banners behind text, arrows and callouts.',
    keywords: ['shape', 'rectangle', 'circle', 'ellipse', 'star', 'line', 'arrow', 'polygon', 'vector'],
    covers: ['tool:shape'],
    related: ['feature:pen', 'feature:title'],
    where: 'Tool rail (U)',
    open: tool('shape'),
  },

  // --- Selecting ---
  {
    id: 'marquee',
    name: 'Marquee & Lasso',
    group: 'select',
    summary: 'Selects by drawing: a rectangle, an ellipse, freehand, or corner by corner.',
    goodFor: 'Plain shapes, and areas without an object to click.',
    keywords: ['marquee', 'lasso', 'polygon', 'rectangle select', 'ellipse select', 'select all'],
    covers: ['menu:Select All'],
    related: ['feature:select', 'feature:wand'],
    where: 'Select tool (L)',
    open: () => pickSelectShape('rect'),
  },
  {
    id: 'wand',
    name: 'Magic Wand',
    group: 'select',
    summary: 'Selects the area you click, as far as its colour goes.',
    goodFor: 'Clear skies, plain walls and flat colours.',
    keywords: ['magic wand', 'wand', 'similar colour'],
    covers: [],
    related: ['feature:colorrange', 'feature:bucket'],
    where: 'Select tool (L)',
    open: () => pickSelectShape('wand'),
  },
  {
    id: 'colorrange',
    name: 'Colour Range',
    group: 'select',
    summary:
      'Selects a colour or brightness range across the whole photo: reds, highlights, skin tones or colours you click.',
    goodFor: 'Many scattered areas at once: leaves, lights, a sky seen through branches.',
    keywords: ['color range', 'colour range', 'select colour', 'highlights', 'skin tones'],
    covers: ['menu:Colour Range…'],
    related: ['feature:wand', 'feature:hsl'],
    where: 'Select menu',
    open: () => openColorRange(),
  },
  {
    id: 'refineedge',
    name: 'Refine Edge',
    group: 'select',
    summary: "Finds fine strands along a selection's edge and removes old background colour from them.",
    goodFor: 'Hair, fur, fabric and grass in cut-outs.',
    keywords: ['refine edge', 'hair', 'fur', 'matting', 'feather'],
    covers: ['menu:Refine Edge…'],
    related: ['feature:select', 'feature:cutout'],
    where: 'Select menu, with something selected',
    open: () => {
      if (studio.selectedObject?.maskDataUrl) studio.edgeRefineOpen = true;
      else hint('Select something first, then refine its edge');
    },
  },
  {
    id: 'pen',
    name: 'Pen',
    group: 'select',
    summary: 'Draws exact outlines with curves, as a mask or as a shape. Points stay editable.',
    goodFor: 'Hard, clean edges: products, cars, buildings, logos.',
    keywords: ['pen', 'path', 'bezier', 'vector mask', 'outline'],
    covers: ['tool:pen'],
    related: ['feature:shapes', 'feature:marquee'],
    where: 'Tool rail (P)',
    open: tool('pen'),
  },
  {
    id: 'masks',
    name: 'Masks Panel',
    group: 'select',
    summary:
      'Every mask in one place, each with its own light and colour sliders. Combine, invert, rename and reuse them. Finds the subject, sky or background by itself.',
    goodFor: 'Different light for different parts: a darker sky, a brighter face.',
    keywords: ['masks', 'local adjustment', 'subject', 'sky', 'background', 'dodge', 'burn'],
    covers: ['side:masks', 'menu:Masks', 'menu:Invert Selection'],
    related: ['feature:gradientmask', 'feature:select'],
    where: 'Tool rail (Shift+M)',
    open: () => studio.openSidePanel?.('masks'),
  },
  {
    id: 'gradientmask',
    name: 'Gradient Masks',
    group: 'select',
    summary: 'A mask that fades out: in one direction, or from a centre. Its sliders then act gradually.',
    goodFor: 'Darkening a bright sky, light from one side, drawing the eye to a subject.',
    keywords: ['graduated filter', 'linear gradient', 'radial', 'vignette', 'sky'],
    covers: [],
    related: ['feature:masks', 'slider:vignette'],
    where: 'Select tool, Linear or Radial',
    open: () => pickSelectShape('linear'),
  },
  {
    id: 'samplers',
    name: 'Info & Colour Samplers',
    group: 'select',
    summary: 'Pins that keep showing the colour values at chosen spots while you edit.',
    goodFor: 'Matching colours and keeping skin or greys neutral.',
    keywords: ['info', 'sampler', 'rgb values', 'measure'],
    covers: ['menu:Info / Colour Samplers'],
    related: ['feature:eyedropper'],
    where: 'Window menu (F8)',
    open: () => (samplers.open = true),
  },

  // --- Layers ---
  {
    id: 'layers',
    name: 'Layers',
    group: 'layersai',
    summary: 'The stack of everything on top of the photo. Reorder, hide, group, clip, duplicate or merge layers.',
    goodFor: 'Keeping edits separate, and composites of several pictures.',
    keywords: ['layers', 'group', 'clipping mask', 'duplicate', 'merge', 'reorder'],
    covers: [
      'panel:layers',
      'menu:Duplicate Layer',
      'menu:Group Layers',
      'menu:Ungroup',
      'menu:Create Clipping Mask',
      'menu:Merge Selected Layers',
    ],
    related: ['feature:blend', 'feature:layerstyles'],
    where: 'Layers panel',
    open: layersPanel,
  },
  {
    id: 'move',
    name: 'Move',
    group: 'layersai',
    summary: 'Drags layers around, with guides that snap to edges and centres.',
    goodFor: 'Placing pasted pictures, text and cut-outs.',
    keywords: ['move', 'drag', 'align', 'snap', 'position'],
    covers: ['tool:move'],
    related: ['feature:transform'],
    where: 'Tool rail (V)',
    open: tool('move'),
  },
  {
    id: 'transform',
    name: 'Free Transform & Warp',
    group: 'layersai',
    summary: 'Scales, rotates, skews and distorts a layer, puts it in perspective or bends it on a grid.',
    goodFor: 'Fitting a picture onto a screen, wall, page or label.',
    keywords: ['transform', 'scale', 'rotate', 'skew', 'distort', 'perspective', 'warp'],
    covers: ['tool:transform', 'menu:Free Transform'],
    related: ['feature:puppet', 'feature:move'],
    where: 'Layer menu (Ctrl+T)',
    open: withLayer(() => studio.startFreeTransform(), 'Pick a layer to transform first'),
  },
  {
    id: 'puppet',
    name: 'Puppet Warp',
    group: 'layersai',
    summary: 'Pins a layer at its joints, then bends it by moving a pin.',
    goodFor: 'Arms, legs, tails, ribbons and stems on a cut-out.',
    keywords: ['puppet warp', 'pins', 'bend', 'pose'],
    covers: ['tool:puppet', 'menu:Puppet Warp'],
    related: ['feature:transform', 'feature:liquify'],
    where: 'Layer menu, on a picture layer',
    open: withLayer(() => startPuppet(), 'Pick a cut-out or picture layer first'),
  },
  {
    id: 'layerstyles',
    name: 'Layer Styles',
    group: 'layersai',
    summary: 'Shadows, glows, outlines, bevels and colour or pattern overlays that follow a layer.',
    goodFor: 'Text that stands out, stickers, buttons and product cut-outs.',
    keywords: ['layer style', 'drop shadow', 'bevel', 'emboss', 'stroke', 'pattern', 'overlay', 'fx'],
    covers: [],
    related: ['feature:shadow', 'feature:outline'],
    where: 'Layers panel, fx on a layer',
    open: layersPanel,
  },
  {
    id: 'adjustmentlayers',
    name: 'Adjustment Layers',
    group: 'layersai',
    summary:
      'Levels, curves, colour balance, hue, photo filter, gradient map and more as layers of their own, each with a mask.',
    goodFor: 'Colour work you want to switch off, fade or limit to one area later.',
    keywords: ['adjustment layer', 'levels', 'color balance', 'hue saturation', 'photo filter', 'channel mixer'],
    covers: [],
    related: ['feature:curves', 'feature:masks'],
    where: 'Layers panel, New',
    open: layersPanel,
  },
  {
    id: 'smartobject',
    name: 'Smart Objects & Filters',
    group: 'layersai',
    summary:
      'Packs layers into one that keeps its originals. Effects on it stay editable, and its contents can be swapped.',
    goodFor: 'Mock-ups, and effects on one layer that you want to tune later.',
    keywords: ['smart object', 'smart filter', 'replace contents', 'rasterize', 'non-destructive'],
    covers: ['menu:Convert to Smart Object', 'menu:Rasterize Layer'],
    related: ['feature:layers', 'feature:adjustmentlayers'],
    where: 'Layer menu',
    open: withLayer(() => convertToSmartObject(), 'Pick a layer to convert first'),
  },

  // --- Colour and framing ---
  {
    id: 'relight',
    name: 'Light & Tone Panel',
    group: 'grading',
    summary: 'All light and colour sliders with the histogram and the film looks in one panel.',
    goodFor: 'The basic grade of a photo.',
    keywords: ['light', 'tone', 'exposure', 'basic', 'histogram'],
    covers: ['panel:relight'],
    related: ['feature:autotone', 'feature:curves'],
    where: 'Sidebar',
    open: () => studio.openPanel?.('relight'),
  },
  {
    id: 'presets',
    name: 'Presets & LUTs',
    group: 'grading',
    summary: 'Your saved looks, previewed on the open photo. Also imports .cube LUTs.',
    goodFor: 'The same look on many photos.',
    keywords: ['preset', 'lut', 'cube', 'look', 'save look'],
    covers: ['side:presets', 'menu:Presets'],
    related: ['feature:copysettings', 'look:cine'],
    where: 'Window menu (Shift+P)',
    open: () => studio.openSidePanel?.('presets'),
  },
  {
    id: 'lens',
    name: 'Lens Corrections',
    group: 'framing',
    summary:
      'Straightens leaning buildings and curved lines, and removes colour fringes and dark corners. Upright does it by itself.',
    goodFor: 'Architecture, wide-angle shots and fringed edges.',
    keywords: ['lens', 'upright', 'perspective', 'distortion', 'keystone', 'chromatic aberration', 'fringe'],
    covers: ['panel:lens'],
    related: ['feature:perspectivecrop', 'feature:crop'],
    where: 'Crop & Optics panel',
    open: () => studio.openPanel?.('lens'),
  },
  {
    id: 'perspectivecrop',
    name: 'Perspective Crop',
    group: 'framing',
    summary: 'Crops to four corners you place, and squares them up.',
    goodFor: 'Documents, posters, paintings and screens photographed at an angle.',
    keywords: ['perspective crop', 'document', 'scan', 'square up', 'deskew'],
    covers: [],
    related: ['feature:crop', 'feature:lens'],
    where: 'Crop tool',
    open: () => startPerspectiveCrop(),
  },

  // --- Document and export ---
  {
    id: 'imagesize',
    name: 'Image Size',
    group: 'output',
    summary: 'Makes the photo larger or smaller in pixels. Edits keep their place.',
    goodFor: 'Fixed sizes for web, print or upload limits.',
    keywords: ['image size', 'resize', 'resample', 'pixels', 'resolution'],
    covers: ['menu:Image Size…'],
    related: ['feature:canvassize', 'feature:export'],
    where: 'Image menu (Ctrl+Alt+I)',
    open: () => (sizeDialog.open = 'image'),
  },
  {
    id: 'canvassize',
    name: 'Canvas Size',
    group: 'output',
    summary: 'Adds space around the photo, or cuts some away, without scaling it.',
    goodFor: 'Borders, room for text, and changing the format without cropping.',
    keywords: ['canvas size', 'border', 'extend', 'padding', 'margin'],
    covers: ['menu:Canvas Size…'],
    related: ['feature:imagesize', 'feature:crop'],
    where: 'Image menu (Ctrl+Alt+C)',
    open: () => (sizeDialog.open = 'canvas'),
  },
  {
    id: 'merge',
    name: 'Panorama, HDR & Focus Stack',
    group: 'output',
    summary:
      'Joins several open photos: side by side into a panorama, different exposures into HDR, or different focus into one sharp picture.',
    goodFor: 'Landscapes, high contrast scenes and close-ups.',
    keywords: ['panorama', 'stitch', 'hdr', 'bracketing', 'focus stacking', 'merge photos'],
    covers: ['menu:Merge Photos…'],
    related: ['tool:hdrToning'],
    where: 'File menu, with several photos open',
    always: true,
    open: async () => (await import('../../merge/mergePhotos.svelte')).openMerge(),
  },
  {
    id: 'copysettings',
    name: 'Copy & Sync Settings',
    group: 'output',
    summary: 'Copies the edits of one photo onto others, once or live while you work.',
    goodFor: 'A series from the same shoot.',
    keywords: ['copy settings', 'paste settings', 'sync', 'batch', 'series'],
    covers: ['menu:Copy Settings', 'menu:Paste Settings'],
    related: ['feature:presets', 'feature:batchexport'],
    where: 'Edit menu (Ctrl+Shift+C / V), filmstrip',
    open: async () => (await import('../../batch/filmstrip.svelte')).copySettings(),
  },
  {
    id: 'actions',
    name: 'Actions',
    group: 'output',
    summary: 'Records your steps and plays them back on other photos.',
    goodFor: 'Repeating the same edits again and again.',
    keywords: ['action', 'macro', 'record', 'automate'],
    covers: ['menu:Actions'],
    related: ['feature:copysettings'],
    where: 'Window menu (Alt+F9)',
    always: true,
    open: async () => ((await import('../../actions/actions.svelte')).actions.open = true),
  },
  {
    id: 'history',
    name: 'History & Snapshots',
    group: 'output',
    summary: 'Every step you took. Go back to any of them, or save named versions to compare.',
    goodFor: 'Trying variations and undoing far back.',
    keywords: ['history', 'undo', 'snapshot', 'versions', 'compare'],
    covers: ['side:history', 'menu:History'],
    related: ['feature:historybrush', 'feature:split'],
    where: 'History tab',
    always: true,
    open: () => studio.openSidePanel?.('history'),
  },
  {
    id: 'split',
    name: 'Before / After',
    group: 'output',
    summary: 'Shows the original next to your edit with a line you can drag.',
    goodFor: 'Judging whether an edit went too far.',
    keywords: ['before after', 'compare', 'split', 'original'],
    covers: ['menu:Split Before / After'],
    related: ['feature:history'],
    where: 'View menu',
    open: () => (studio.splitEnabled = true),
  },
  {
    id: 'softproof',
    name: 'Soft Proof & Warnings',
    group: 'output',
    summary:
      'Shows how the photo will look on paper or in another colour profile, which colours will not print, and where it is pure black or white.',
    goodFor: 'Checking a photo before it is printed.',
    keywords: ['soft proof', 'gamut', 'cmyk', 'print', 'icc', 'clipping'],
    covers: ['menu:Soft Proof', 'menu:Gamut Warning', 'menu:Clipping Warning'],
    related: ['feature:export'],
    where: 'View menu (S)',
    open: () => studio.setSoftProof({ enabled: true }),
  },
  {
    id: 'export',
    name: 'Export',
    group: 'output',
    summary:
      'Saves the finished photo as JPEG, PNG, WebP or 16-bit TIFF, with size, quality and colour profile. Also saves layered PSD files.',
    goodFor: 'Sharing, printing, or going on in Photoshop.',
    keywords: ['export', 'save', 'jpeg', 'png', 'tiff', 'webp', 'psd', 'download'],
    covers: ['menu:Export…', 'menu:Save as PSD…'],
    related: ['feature:batchexport', 'feature:imagesize'],
    where: 'File menu (Ctrl+E)',
    open: () => (studio.exportOpen = true),
  },
  {
    id: 'batchexport',
    name: 'Batch Export',
    group: 'output',
    summary: 'Exports many open photos into a folder in one go, each with its own edits.',
    goodFor: 'Delivering a whole shoot.',
    keywords: ['batch', 'export all', 'folder', 'many photos'],
    covers: ['menu:Batch Export…'],
    related: ['feature:export', 'feature:copysettings'],
    where: 'File menu, with several photos open',
    open: async () => ((await import('../../batch/filmstrip.svelte')).filmstrip.batchExportOpen = true),
  },
];

export function workspaceEntries(): WikiEntry[] {
  return PAGES.map((p) => ({
    id: `feature:${p.id}`,
    name: p.name,
    group: p.group,
    summary: p.summary,
    goodFor: p.goodFor,
    settingsTitle: 'Where',
    settings: [{ label: 'Find it in', value: p.where }],
    keywords: p.keywords,
    related: p.related ?? [],
    covers: p.covers,
    byHand: true,
    previewNote: '',
    noPreview: 'What this does depends on where you use it, so there is no fixed preview.',
    useLabel: `Open ${p.name}`,
    use: () => {
      if (p.always || needImage()) void p.open();
    },
  }));
}
