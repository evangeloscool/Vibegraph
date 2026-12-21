import { registerAlphaMask } from './maskOverlay';
import { edgeTam, type EdgeTamMaskCandidate } from './edgeTam';
import { studio } from '../studio.svelte';

/**
 * AI selection: after a plain click, Nano Banana finds the whole object (also pieces split
 * off by hair or the head) and EdgeTAM cuts each extra piece; all are merged into one mask.
 */
export async function aiCompleteSelection(
  ctx: { source(): HTMLImageElement | null; imageId(): string | null },
  objId: string,
  imgId: string,
  clicked: EdgeTamMaskCandidate,
) {
  const uploadedImgEl = ctx.source();
  const startObj = studio.sceneObjects.find((o) => o.id === objId);
  if (!startObj || !uploadedImgEl || !studio.canMakePictures) return;
  const startMask = startObj.maskDataUrl;
  studio.showToast('AI is finding every part of what you clicked…', 'info', 8000);
  try {
    const { aiFindParts, agreement, unionCandidates } = await import('./aiParts');
    const parts = await aiFindParts(uploadedImgEl, clicked, startObj.label);
    const extra: EdgeTamMaskCandidate[] = [];
    for (const [k, p] of parts.points.entries()) {
      if (ctx.imageId() !== imgId) return;
      const r = await edgeTam.decodePoints(imgId, [{ x: p.x, y: p.y, label: 1 }]);
      // Smallest-to-largest: take the first EdgeTAM answer that agrees with the AI,
      // else the AI's own outline of the piece (small pieces behind hair often need it)
      const ok = r?.candidates.length
        ? [...r.candidates]
            .sort((a, b) => a.pixelCount - b.pixelCount)
            .find((c) => !c.draft && agreement(c, parts) >= 0.6)
        : undefined;
      extra.push(ok ?? parts.pieces[k]);
    }
    console.info('[AI select] pieces found:', parts.points.length);
    const cur = studio.sceneObjects.find((o) => o.id === objId);
    // The user changed the selection meanwhile: leave it alone
    if (!cur || cur.maskDataUrl !== startMask || ctx.imageId() !== imgId) return;
    if (!extra.length) {
      studio.showToast(`AI checked: ${cur.shortLabel} is already fully selected`, 'success', 1400);
      return;
    }
    const u = unionCandidates([clicked, ...extra]);
    const { maskDataUrl } = registerAlphaMask(u.width, u.height, u.alpha, u.displayScale);
    const cr = studio.contentRect;
    const box = { x: cr.x + u.nx * cr.w, y: cr.y + u.ny * cr.h, w: u.nw * cr.w, h: u.nh * cr.h };
    studio.sceneObjects = studio.sceneObjects.map((o) =>
      o.id === objId
        ? {
            ...o,
            box: { ...box },
            baseBox: { ...box },
            maskDataUrl,
            baseMaskDataUrl: maskDataUrl,
            // Later Shift/Alt-clicks build on this mask, not the single first click
            samPoints: [],
            edge: undefined,
            edgeSourceMaskDataUrl: undefined,
            edgeSourceBox: undefined,
            samBox: undefined,
            samCandidates: [{ maskDataUrl, box: { ...box }, pixelCount: u.pixelCount, iou: u.iou }],
            samCandidateIndex: 0,
          }
        : o,
    );
    studio.maskVersion += 1;
    studio.pushSnapshot(`AI select ${cur.shortLabel}`);
    studio.showToast(
      `AI found ${extra.length} more part${extra.length > 1 ? 's' : ''} of ${cur.shortLabel} and added ${extra.length > 1 ? 'them' : 'it'}`,
      'success',
      2200,
    );
  } catch (err) {
    console.warn('[AI select] failed:', err);
    studio.showToast('AI selection could not run, kept the click selection', 'info', 2000);
  }
}
