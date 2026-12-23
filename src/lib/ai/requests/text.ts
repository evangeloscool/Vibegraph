/** Requests to add text. */
import { studio } from '../../studio.svelte';
import { TEXT_STYLES } from '../../text/textLayers';

/**
 * "add a caption saying Kyoto, 2026", "put the title 'GOLDEN HOUR' at the top", "write “hello”":
 * placed straight away as a text layer (styled by the word used), no AI round trip.
 */
export function addTextFromRequest(q: string): boolean {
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
