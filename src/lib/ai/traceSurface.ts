/** Shows the AI finding a surface: its cursor clicks round the four corners. */
import { studio } from '../studio.svelte';
import { aiCursor } from './aiCursor.svelte';

type Pt = [number, number];

/** A photo point (0–1) on screen. */
export function photoToScreen(u: number, v: number): Pt | null {
  const canvas = document.querySelector<HTMLElement>('[data-main-canvas]');
  if (!canvas) return null;
  const r = canvas.getBoundingClientRect();
  const cr = studio.backdropId === 'original' ? studio.contentRect : { x: 0, y: 0, w: 1, h: 1 };
  return [r.left + (cr.x + u * cr.w) * r.width, r.top + (cr.y + v * cr.h) * r.height];
}

export async function traceSurface(quad: { tl: Pt; tr: Pt; br: Pt; bl: Pt }, signal?: { aborted: boolean }) {
  for (const [u, v] of [quad.tl, quad.tr, quad.br, quad.bl, quad.tl]) {
    const at = photoToScreen(u, v);
    if (!at) return;
    await aiCursor.moveTo(at[0], at[1], 110, signal);
    if (signal?.aborted) return;
    aiCursor.addPolyVertex(at[0], at[1]);
    await aiCursor.pulseClick(signal);
    if (signal?.aborted) return;
  }
}
