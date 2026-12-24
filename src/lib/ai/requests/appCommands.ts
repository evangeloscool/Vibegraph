/** Requests that run the app itself: export, save, undo, rotate, view. */
import { saveFile } from '../../io/saveFile';
import { layerScope } from '../../layers/layerScope.svelte';
import { requestsWholePhoto } from '../editScope';
import { studio } from '../../studio.svelte';
import { aiCursor } from '../aiCursor.svelte';
import { saveAsPsd } from '../../io/psd';
import { generateOpenUIConsole, streamProgram } from '../panels';
import type { ChatEntry } from '../chat.svelte';
import { parseShortcut, type ExportUse } from './shortcuts';

function exportAs(ext: 'png' | 'jpg' | 'webp') {
  const mime = ext === 'png' ? 'image/png' : ext === 'jpg' ? 'image/jpeg' : 'image/webp';
  return aiCursor.performCanvasAction(`Exporting ${ext.toUpperCase()}…`, async () => {
    const res = await studio.exportImage?.({ mime, quality: 0.92, scaleMode: 'native' });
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
}

/** Does what the request says when it is an app command and nothing else (shortcuts.ts). */
export async function handleAppCommand(rawInput: string, entry?: ChatEntry): Promise<boolean> {
  if (!studio.hasImage) return false;
  const c = parseShortcut(rawInput);
  if (!c) return false;
  // With a layer in hand, "flip it" means that layer: the agent knows how
  if ((c.do === 'rotate' || c.do === 'flip') && !c.named && layerScope.layer) return false;

  const say = (text: string) => entry?.answer(text);
  const press = (label: string, action: () => void) => aiCursor.performCanvasAction(label, action);

  switch (c.do) {
    case 'export':
      if (c.format === 'psd') await press('Exporting PSD…', () => void saveAsPsd());
      else if (c.format) await exportAs(c.format);
      else await press('Opening Export…', () => (studio.exportOpen = true));
      say(c.format ? `Exporting as ${c.format.toUpperCase()}.` : 'The export window is open.');
      break;
    case 'exportFor':
      openExportCard(c.use);
      say('Here is an export set up for that.');
      break;
    case 'save':
      await press('Saving project…', () => void studio.saveProject?.());
      say('Saving the project.');
      break;
    case 'undo':
    case 'redo': {
      const at = studio.activeHistoryIndex;
      const label = studio.history[c.do === 'undo' ? at : at + 1]?.label;
      if (c.do === 'undo') studio.undo();
      else studio.redo();
      if (studio.activeHistoryIndex === at) say(`There is nothing to ${c.do}.`);
      else say(`${c.do === 'undo' ? 'Undone' : 'Redone'}: ${label}.`);
      break;
    }
    case 'reset':
      await press('Resetting edits…', () => studio.resetAll());
      say('All edits are reset.');
      break;
    case 'autoTone':
      if (studio.selectedObjectId && !requestsWholePhoto(rawInput)) await generateOpenUIConsole(rawInput);
      else {
        await press('Auto Tone', () => studio.runAutoTone?.());
        say('Light and colour are balanced.');
      }
      break;
    case 'rotate':
      await press(c.degrees < 0 ? 'Rotate 90° CCW' : 'Rotate 90° CW', () => studio.rotate90(c.degrees));
      say(`Rotated 90° to the ${c.degrees < 0 ? 'left' : 'right'}.`);
      break;
    case 'flip':
      await press(c.vertical ? 'Flip Vertical' : 'Flip Horizontal', () => {
        if (c.vertical) studio.transform.flipV = !studio.transform.flipV;
        else studio.transform.flipH = !studio.transform.flipH;
        studio.pushSnapshot(c.vertical ? 'Flip vertical' : 'Flip horizontal');
      });
      say(c.vertical ? 'Flipped upside down.' : 'Flipped left to right.');
      break;
    case 'split':
      studio.splitEnabled = !studio.splitEnabled;
      say(studio.splitEnabled ? 'Before and after, side by side.' : 'The split view is off.');
      break;
    case 'zoomFit':
      studio.resetZoom();
      say('The photo fits the screen.');
      break;
    case 'rulers':
      studio.setRulers(c.show ?? !studio.showRulers);
      say(studio.showRulers ? 'Rulers are on.' : 'Rulers are off.');
      break;
  }
  return true;
}

/** Opens an export card set up for that use. */
function openExportCard(use: ExportUse) {
  let title = 'Web Delivery';
  let format: 'png' | 'jpeg' | 'webp' | 'psd' = 'webp';
  let quality = 88;
  let scale: 'native' | '4k' | '2k' | 'web' = '2k';
  let aspect: 'keep' | '4:5' | '1:1' | '16:9' | '9:16' = 'keep';
  let note = 'Optimized resolution and compression for fast web loading.';

  if (use === 'story') {
    title = 'Story / Reels Export';
    format = 'jpeg';
    quality = 92;
    scale = '2k';
    aspect = '9:16';
    note = 'Vertical 9:16 framing with crisp high-quality JPEG compression.';
  } else if (use === 'instagram') {
    title = 'Instagram Feed Export';
    format = 'jpeg';
    quality = 92;
    scale = '2k';
    aspect = '4:5';
    note = '4:5 portrait framing maximizes feed real estate without IG downscaling artifacts.';
  } else if (use === 'youtube') {
    title = 'YouTube Thumbnail Export';
    format = 'jpeg';
    quality = 94;
    scale = '2k';
    aspect = '16:9';
    note = 'Widescreen 16:9 framing ready for YouTube thumbnails.';
  } else if (use === 'print') {
    title = 'Print-Ready Master';
    format = 'png';
    quality = 100;
    scale = 'native';
    aspect = 'keep';
    note = 'Lossless full native resolution PNG for sharp prints.';
  } else if (use === 'options') {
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
}
