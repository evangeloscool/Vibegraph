/**
 * Small square card images for the Wiki browser. Rendered lazily (as cards scroll into view),
 * one at a time so the editor stays responsive, and shared with the page's "See also" cards.
 * They reuse the preview cache, so opening a card afterwards is instant.
 */
import { wikiEntry } from './catalog';
import { sampleFor, type SampleId } from './samples';
import { closeUpCrop, loadSampleKit, previewBefore, renderPreview } from './previews';
import type { WikiEntry } from './types';

const SIZE = 168;

/** Rendered thumbnails by entry id, plus the plain samples used as placeholders. */
export const wikiThumbs = $state<{ byId: Record<string, string>; base: Partial<Record<SampleId, string>> }>({
  byId: {},
  base: {},
});

/** The sample photo an entry is shown on. */
export function sampleKit(entryId: string) {
  return loadSampleKit(sampleFor(entryId));
}

function toThumb(img: ImageData): string {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  c.getContext('2d')!.putImageData(img, 0, 0);
  const out = document.createElement('canvas');
  out.width = SIZE;
  out.height = SIZE;
  const ctx = out.getContext('2d')!;
  const s = Math.min(img.width, img.height);
  // Square crop from the upper part of the photo, where the subject's face is
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(c, (img.width - s) / 2, Math.min(img.height - s, img.height * 0.08), s, s, 0, 0, SIZE, SIZE);
  return out.toDataURL('image/jpeg', 0.82);
}

const queue: WikiEntry[] = [];
const queued = new Set<string>();
let pumping = false;

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (queue.length) {
      const e = queue.shift()!;
      const sample = sampleFor(e.id);
      try {
        const { image: src, kit } = await loadSampleKit(sample);
        wikiThumbs.base[sample] ??= toThumb(src);
        const before = previewBefore(e, src);
        const pending = renderPreview(e, before, kit);
        const after = pending ? await pending : before;
        wikiThumbs.byId[e.id] = toThumb(e.closeUp ? closeUpCrop(after, sample) : after);
      } catch {
        const plain = wikiThumbs.base[sample];
        if (plain) wikiThumbs.byId[e.id] = plain;
      }
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    pumping = false;
  }
}

/** Ask for an entry's thumbnail; it appears in `wikiThumbs.byId` when ready. */
function requestThumb(id: string) {
  const e = wikiEntry(id);
  if (!e || queued.has(id)) return;
  queued.add(id);
  queue.push(e);
  void pump();
}

const observer =
  typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver(
        (items) => {
          for (const it of items) {
            if (!it.isIntersecting) continue;
            const id = (it.target as HTMLElement).dataset.entry;
            if (id) requestThumb(id);
            observer?.unobserve(it.target);
          }
        },
        { rootMargin: '200px 0px' },
      )
    : null;

/** Svelte action: render the thumbnail for `data-entry` once the element scrolls near view. */
export function lazyThumb(node: HTMLElement) {
  if (observer) observer.observe(node);
  else if (node.dataset.entry) requestThumb(node.dataset.entry);
  return { destroy: () => observer?.unobserve(node) };
}
