/**
 * History brush (Y): paint an earlier history step back into part of the photo.
 *
 * The first stroke renders the chosen step's pixels (photo, retouching, liquify and layers; the
 * global look stays as it is now) into a new layer, hidden behind an empty mask; painting reveals
 * it, Alt-painting hides it again. The layer stays editable: paint more, lower its opacity, delete it.
 */
import { loadImage } from '../util/canvas';
import { studio, type StudioLayer } from '../studio.svelte';
import { maskDims } from '../selection/classicSelect';

export const historyBrush = $state({
  /** History step id to paint from (null = the first step). */
  source: null as string | null,
  /** Radius as a fraction of the photo's shorter side. */
  size: 0.04,
  /** 0–100 edge softness. */
  softness: 50,
  /** 0–100 how much each stroke reveals. */
  opacity: 100,
  busy: false,
});

export function sourceStep() {
  const h = studio.history;
  return (historyBrush.source && h.find((s) => s.id === historyBrush.source)) || h[0] || null;
}

// the mask being painted, kept between strokes
let mask: { layerId: string; canvas: HTMLCanvasElement; url: string } | null = null;
let stroke: { layerId: string; last: [number, number] | null; erase: boolean; dirty: boolean } | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

async function maskFor(l: StudioLayer): Promise<HTMLCanvasElement> {
  if (mask && mask.layerId === l.id && mask.url === l.maskDataUrl) return mask.canvas;
  const { w, h } = maskDims();
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  if (l.maskDataUrl)
    c.getContext('2d')!.drawImage(await loadImage(l.maskDataUrl, 'Could not read the mask'), 0, 0, w, h);
  mask = { layerId: l.id, canvas: c, url: l.maskDataUrl ?? '' };
  return c;
}

/** The layer to paint into: the selected history-brush layer for this step, or a new one. */
async function layerToPaint(): Promise<StudioLayer | null> {
  const src = sourceStep();
  if (!src) return null;
  const cur = studio.activeLayer;
  if (cur?.paintSource === src.id && cur.visible !== false) return cur;
  if (src.base?.url && src.base.url !== '@source' && src.base.url !== studio.uploadedImageUrl) {
    studio.showToast('That step has a different canvas size; pick a later one', 'info', 2200);
    return null;
  }
  // render the step's pixels: switch to it, draw, switch back (all before the screen updates)
  const now = studio.captureState('history brush');
  let canvas: HTMLCanvasElement | null = null;
  try {
    studio.applyState(src);
    canvas = studio.renderPixelLayer?.() ?? null;
  } finally {
    studio.applyState(now);
  }
  if (!canvas) return null;
  const { w, h } = maskDims();
  const m = document.createElement('canvas');
  m.width = w;
  m.height = h;
  const png = studio.uploadedImageUrl?.startsWith('data:image/png');
  const created = studio.addLayer({
    name: `History brush · ${src.label}`,
    kind: 'ai-edit',
    imageUrl: png ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.95),
    maskDataUrl: m.toDataURL('image/png'),
    maskEnabled: true,
    visible: true,
    opacity: 100,
    blendMode: 'source-over',
    paintSource: src.id,
    groupId: null,
  });
  studio.selectedLayerIds = [created.id];
  mask = { layerId: created.id, canvas: m, url: created.maskDataUrl ?? '' };
  return created;
}

function dab(c: HTMLCanvasElement, u: number, v: number, erase: boolean) {
  const x = c.getContext('2d')!;
  const r = Math.max(1, historyBrush.size * Math.min(c.width, c.height));
  const cx = u * c.width,
    cy = v * c.height;
  const hard = 1 - historyBrush.softness / 100;
  const a = (historyBrush.opacity / 100) * 0.35; // each dab adds a little: strokes build up smoothly
  const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
  g.addColorStop(0, `rgba(255,255,255,${a})`);
  g.addColorStop(Math.max(0, Math.min(0.99, hard)), `rgba(255,255,255,${a})`);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.save();
  x.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
  x.fillStyle = g;
  x.beginPath();
  x.arc(cx, cy, r, 0, Math.PI * 2);
  x.fill();
  x.restore();
}

function flush(final = false) {
  if (!mask || !stroke) return;
  const run = () => {
    flushTimer = null;
    if (!mask) return;
    const url = mask.canvas.toDataURL('image/png');
    mask.url = url;
    studio.updateLayer(mask.layerId, { maskDataUrl: url, maskEnabled: true });
  };
  if (final) {
    if (flushTimer) clearTimeout(flushTimer);
    run();
  } else if (!flushTimer) flushTimer = setTimeout(run, 90);
}

export async function startHistoryStroke(u: number, v: number, erase: boolean) {
  if (historyBrush.busy) return;
  historyBrush.busy = true;
  try {
    const l = await layerToPaint();
    if (!l) return;
    const c = await maskFor(l);
    stroke = { layerId: l.id, last: [u, v], erase, dirty: true };
    dab(c, u, v, erase);
    flush();
  } finally {
    historyBrush.busy = false;
  }
}

export function continueHistoryStroke(u: number, v: number) {
  if (!stroke || !mask) return;
  const [lu, lv] = stroke.last ?? [u, v];
  const c = mask.canvas;
  const step = Math.max(1, historyBrush.size * Math.min(c.width, c.height) * 0.25);
  const dist = Math.hypot((u - lu) * c.width, (v - lv) * c.height);
  const n = Math.max(1, Math.ceil(dist / step));
  for (let i = 1; i <= n; i++) dab(c, lu + ((u - lu) * i) / n, lv + ((v - lv) * i) / n, stroke.erase);
  stroke.last = [u, v];
  flush();
}

export function endHistoryStroke() {
  if (!stroke) return;
  flush(true);
  stroke = null;
  studio.pushSnapshot('History brush');
}
