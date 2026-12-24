/** The second picture the agent gets: a map of the layers and masks, or before and after side by side. */
import { maskDims, objectMask } from '../../selection/classicSelect';
import { studio, type StudioLayer } from '../../studio.svelte';
import { loadImage, makeCanvas } from '../../util/canvas';
import type { RefBook } from './refs';

const COLOURS = ['#ff4fd8', '#00e5ff', '#ffd400', '#7dff5a', '#ff7a3d', '#a78bfa'];
const MAP_SIDE = 900;
const THUMB = 190;
const MAX_THUMBS = 8;

/** Where a layer shows on the photo (0-1), after it was moved and scaled. */
export function shownAt(l: StudioLayer): { x: number; y: number; w: number; h: number } | null {
  if (!l.bounds) return null;
  const t = l.transform;
  const w = l.bounds.w * (t?.scaleX ?? 1),
    h = l.bounds.h * (t?.scaleY ?? 1);
  return {
    x: l.bounds.x + l.bounds.w / 2 + (t?.x ?? 0) - w / 2,
    y: l.bounds.y + l.bounds.h / 2 + (t?.y ?? 0) - h / 2,
    w,
    h,
  };
}

function tag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, colour: string) {
  ctx.font = 'bold 15px sans-serif';
  const w = ctx.measureText(text).width + 10;
  const bx = Math.max(0, Math.min(ctx.canvas.width - w, x)),
    by = Math.max(0, Math.min(ctx.canvas.height - 20, y));
  ctx.fillStyle = 'rgba(0,0,0,0.8)';
  ctx.fillRect(bx, by, w, 20);
  ctx.fillStyle = colour;
  ctx.fillText(text, bx + 5, by + 15);
}

/** Layers with pixels of their own. Fills and adjustments have nothing to recognise. */
const pictured = (l: StudioLayer) => !['fill', 'adjust', 'group'].includes(l.kind);

// Drawing a layer means drawing it at full size: only again when it changed
const thumbs = new Map<string, { key: string; canvas: HTMLCanvasElement }>();
function thumbnail(l: StudioLayer): HTMLCanvasElement | null {
  const key = [l.imageUrl.length, l.imageUrl.slice(-40), l.maskDataUrl?.slice(-40), JSON.stringify(l.transform)].join();
  const known = thumbs.get(l.id);
  if (known?.key === key) return known.canvas;
  const full = studio.renderLayersImage?.([l.id]);
  if (!full) return null;
  const at = shownAt(l) ?? { x: 0, y: 0, w: 1, h: 1 };
  const x = Math.max(0, at.x) * full.width,
    y = Math.max(0, at.y) * full.height;
  const w = Math.max(1, Math.min(full.width - x, at.w * full.width)),
    h = Math.max(1, Math.min(full.height - y, at.h * full.height));
  const canvas = makeCanvas(THUMB, THUMB);
  const ctx = canvas.getContext('2d')!;
  for (let cy = 0; cy < THUMB; cy += 12)
    for (let cx = 0; cx < THUMB; cx += 12) {
      ctx.fillStyle = (cx + cy) % 24 ? '#9a9a9a' : '#c4c4c4';
      ctx.fillRect(cx, cy, 12, 12);
    }
  const k = Math.min(THUMB / w, THUMB / h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(full, x, y, w, h, (THUMB - w * k) / 2, (THUMB - h * k) / 2, w * k, h * k);
  if (thumbs.size > 40) thumbs.clear();
  thumbs.set(l.id, { key, canvas });
  return canvas;
}

/** The uncropped photo with every mask outlined and every layer boxed, their short names, and each layer alone below. */
export async function workspaceMap(refs: RefBook): Promise<string | null> {
  try {
    const layers = [...studio.layers].reverse().filter((l) => l.visible && pictured(l));
    const masks = studio.sceneObjects.filter((o) => o.maskDataUrl);
    if ((!layers.length && !masks.length) || !studio.uploadedImageUrl) return null;
    const photo = await loadImage(studio.uploadedImageUrl);
    const k = Math.min(1, MAP_SIDE / Math.max(photo.naturalWidth, photo.naturalHeight));
    const W = Math.max(THUMB * 2, Math.round(photo.naturalWidth * k)),
      H = Math.max(120, Math.round(photo.naturalHeight * k));
    const cells = layers.slice(0, MAX_THUMBS).map((l) => ({ l, canvas: thumbnail(l) }));
    const perRow = Math.max(1, Math.floor(W / THUMB));
    const out = makeCanvas(W, H + Math.ceil(cells.length / perRow) * (THUMB + 22));
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = '#202024';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(photo, 0, 0, W, H);
    const all = studio.renderLayersImage?.(layers.map((l) => l.id));
    if (all) ctx.drawImage(all, 0, 0, W, H);

    const dims = maskDims();
    const px = ctx.getImageData(0, 0, W, H);
    const tags: [string, number, number, string][] = [];
    masks.forEach((o, n) => {
      const m = objectMask(o, dims.w, dims.h);
      if (!m) return;
      const colour = COLOURS[n % COLOURS.length];
      const rgb = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
      const on = (x: number, y: number) =>
        m.a[Math.floor(((y + 0.5) / H) * dims.h) * dims.w + Math.floor(((x + 0.5) / W) * dims.w)] >= 128;
      let sx = 0,
        sy = 0,
        count = 0;
      for (let y = 0; y < H - 2; y++)
        for (let x = 0; x < W - 2; x++) {
          const v = on(x, y);
          if (v) ((sx += x), (sy += y), count++);
          if (v !== on(x + 2, y) || v !== on(x, y + 2)) px.data.set(rgb, (y * W + x) * 4);
        }
      if (count)
        tags.push([`${refs.ref(o.id)} ${o.shortLabel}`.slice(0, 26), sx / count - 30, sy / count - 10, colour]);
    });
    ctx.putImageData(px, 0, 0);
    ctx.setLineDash([7, 5]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    for (const l of layers) {
      const b = shownAt(l);
      if (!b) continue;
      ctx.strokeRect(b.x * W, b.y * H, b.w * W, b.h * H);
      tags.push([`${refs.ref(l.id)}`, b.x * W, b.y * H, '#ffffff']);
    }
    for (const t of tags) tag(ctx, ...t);
    cells.forEach(({ l, canvas }, i) => {
      const x = (i % perRow) * THUMB,
        y = H + Math.floor(i / perRow) * (THUMB + 22);
      if (canvas) ctx.drawImage(canvas, x, y + 22);
      tag(ctx, `${refs.ref(l.id)} ${l.name}`.slice(0, 22), x, y + 1, '#ffffff');
    });
    return out.toDataURL('image/jpeg', 0.86);
  } catch {
    return null;
  }
}

/** The picture as it was when the request came in, next to how it is now. */
export async function beforeAndAfter(before: string, now: string): Promise<string | null> {
  try {
    const [a, b] = await Promise.all([loadImage(before), loadImage(now)]);
    const h = Math.min(760, Math.max(a.naturalHeight, b.naturalHeight));
    const wa = Math.round((a.naturalWidth / a.naturalHeight) * h),
      wb = Math.round((b.naturalWidth / b.naturalHeight) * h);
    const c = makeCanvas(wa + wb + 12, h);
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(a, 0, 0, wa, h);
    ctx.drawImage(b, wa + 12, 0, wb, h);
    tag(ctx, 'BEFORE', 4, 4, '#ffffff');
    tag(ctx, 'NOW', wa + 16, 4, '#ffffff');
    return c.toDataURL('image/jpeg', 0.88);
  } catch {
    return null;
  }
}
