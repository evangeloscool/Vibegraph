/**
 * Colour samplers and the Info panel (F8): up to four pinned points whose colour is read from
 * the edited photo as you work, plus a readout of whatever is under the pointer.
 * Shift+click with the eyedropper (I) pins a sampler; drag a pin to move it, Alt+click removes it.
 */
import { studio } from '../studio.svelte';
import { rgbToLab } from '../effects/color/match-color';

export interface Sampler {
  id: string;
  /** Photo 0–1. */
  u: number;
  v: number;
  /** The document it belongs to. */
  doc: string;
}

export const samplers = $state({
  open: false,
  points: [] as Sampler[],
  /** Under the pointer (photo 0–1), while it is over the photo. */
  hover: null as { u: number; v: number } | null,
});

const MAX_SAMPLERS = 4;
const docKey = () => studio.documentName ?? '';

export function currentSamplers(): Sampler[] {
  const k = docKey();
  return samplers.points.filter((p) => p.doc === k);
}

export function addSampler(u: number, v: number): boolean {
  if (u < 0 || v < 0 || u > 1 || v > 1) return false;
  const mine = currentSamplers();
  if (mine.length >= MAX_SAMPLERS) {
    studio.showToast(`Up to ${MAX_SAMPLERS} colour samplers (Alt+click one to remove it)`, 'info', 1600);
    return false;
  }
  samplers.points = [
    ...samplers.points,
    { id: `smp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`, u, v, doc: docKey() },
  ];
  samplers.open = true;
  return true;
}
export function moveSampler(id: string, u: number, v: number) {
  samplers.points = samplers.points.map((p) =>
    p.id === id ? { ...p, u: Math.max(0, Math.min(1, u)), v: Math.max(0, Math.min(1, v)) } : p,
  );
}
export function removeSampler(id: string) {
  samplers.points = samplers.points.filter((p) => p.id !== id);
}
export function clearSamplers() {
  const k = docKey();
  samplers.points = samplers.points.filter((p) => p.doc !== k);
}

export interface Reading {
  r: number;
  g: number;
  b: number;
  hex: string;
  hsb: [number, number, number];
  lab: [number, number, number];
  /** Photo pixels. */
  x: number;
  y: number;
}

/** The edited photo's colour at (u, v), or null if it isn't on screen. */
export function readAt(u: number, v: number): Reading | null {
  const px = studio.readEditedPixel?.(u, v);
  if (!px) return null;
  const [r, g, b] = px;
  const mx = Math.max(r, g, b),
    mn = Math.min(r, g, b),
    d = mx - mn;
  let h = 0;
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = Math.round(h * 60);
    if (h < 0) h += 360;
  }
  const lab = rgbToLab(r, g, b).map((x) => Math.round(x)) as [number, number, number];
  return {
    r,
    g,
    b,
    hex: `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`.toUpperCase(),
    hsb: [h, mx ? Math.round((d / mx) * 100) : 0, Math.round((mx / 255) * 100)],
    lab,
    x: Math.round(u * studio.imageDimensions.width),
    y: Math.round(v * studio.imageDimensions.height),
  };
}
