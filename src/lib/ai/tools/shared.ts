/** What several groups of tools need. */
import { studio, type BlendMode, type StudioLayer, type ToneControlKey } from '../../studio.svelte';
import { aiErrorText } from '../aiError';
import type { ContentMask } from '../../selection/classicSelect';
import type { EdgeTamMaskCandidate } from '../../selection/edgeTam';

export const VALID_TONE_KEYS = new Set<ToneControlKey>([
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

export const VALID_BLEND_MODES = new Set<BlendMode>([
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

/** The layer with this id, else the active one, else the topmost. */
export function resolveTargetLayer(layerId?: string): StudioLayer | null {
  if (layerId) {
    const exact = studio.layers.find((l) => l.id === layerId);
    return exact ?? null;
  }
  return studio.activeLayer ?? studio.layers.at(-1) ?? null;
}

/** A selection candidate as a whole-photo mask. */
export function candidateToContentMask(cand: EdgeTamMaskCandidate, w: number, h: number): ContentMask {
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

/** Told to the agent and, when it stops there, to the user. */
export const modelFailed = (err: unknown) => ({ ok: false, summary: aiErrorText(err) });
