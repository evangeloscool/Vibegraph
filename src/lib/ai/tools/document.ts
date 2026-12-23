/** The whole document: crop, sidebar panels and export. */
import { saveFile } from '../../io/saveFile';
import { studio, type CropTransformState } from '../../studio.svelte';
import { aiCursor } from '../aiCursor.svelte';
import { streamBuiltinConsole, streamProgram } from '../panels';
import { saveAsPsd } from '../../io/psd';
import type { BuiltinConsoleId } from '../../openui/library';
import type { ToolGroup } from './types';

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

export const documentTools: ToolGroup = {
  crop_or_transform: {
    about: `Crop aspect ratio, rotate 90 deg, flip H/V, auto-tone, or reset all edits.`,
    args: `{ aspect?: "free"|"1:1"|"4:5"|"16:9"|"9:16"|"3:2"|"4:3", rotate90?: 90|-90, flipH?: boolean, flipV?: boolean, autoTone?: boolean, reset?: boolean }`,
    async run(args, ctx) {
      const { signal } = ctx;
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
    },
  },

  open_openui_panel: {
    about: `Open an interactive OpenUI console panel (curves, colorlab, crop, lens, typography, relight, layers, or smart export card).`,
    args: `{ panel: "curves"|"colorlab"|"crop"|"lens"|"typography"|"relight"|"layers"|"export", exportPreset?: "instagram"|"story"|"youtube"|"web"|"print"|"png"|"jpg" }`,
    async run(args) {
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
    },
  },

  export_file: {
    about: `Immediately download/export the image to disk.`,
    args: `{ format: "png"|"jpeg"|"webp"|"psd"|"cutout", quality?: 1..100 }`,
    async run(args) {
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
      const dataUrl = (await studio.exportImage?.({ mime, quality, scaleMode: 'native' }))?.dataUrl;
      if (!dataUrl) return { ok: false, summary: 'Canvas export unavailable' };
      if (!(await saveFile('vibegraph-export.' + ext, dataUrl))) return { ok: false, summary: 'Export cancelled' };
      studio.showToast(`Exported ${ext.toUpperCase()}`, 'success', 2000);
      return { ok: true, summary: `Downloaded ${ext.toUpperCase()} export`, focusHint: 'export' };
    },
  },
};
