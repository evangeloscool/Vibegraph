/** 3D-ish perspective turn for Magic Grab layers (no imports: used by the compositor). */
import { makeCanvas } from '../util/canvas';

const tiltCache = new Map<string, HTMLCanvasElement>();

/**
 * Perspective-turns the part of `src` inside `region` (source pixels) around its centre:
 * yaw (turn left/right) and pitch (tilt toward/away), drawn as thin strips that shrink
 * with depth. Cached per image + angles, so dragging stays smooth.
 */
export function tiltedRegion(
  src: CanvasImageSource & { width: number; height: number },
  key: string,
  region: { x: number; y: number; w: number; h: number },
  yawDeg: number,
  pitchDeg: number,
): HTMLCanvasElement {
  const ck = `${key}|${region.x}|${region.y}|${region.w}|${region.h}|${yawDeg}|${pitchDeg}`;
  const hit = tiltCache.get(ck);
  if (hit) return hit;

  const w = Math.max(2, Math.round(region.w));
  const h = Math.max(2, Math.round(region.h));
  const base = makeCanvas(w, h);
  base.getContext('2d')!.drawImage(src, region.x, region.y, region.w, region.h, 0, 0, w, h);

  const yawed = stripWarp(base, yawDeg, 'x');
  const out = stripWarp(yawed, pitchDeg, 'y');

  tiltCache.set(ck, out);
  if (tiltCache.size > 12) tiltCache.delete(tiltCache.keys().next().value!);
  return out;
}

function stripWarp(src: HTMLCanvasElement, deg: number, axis: 'x' | 'y'): HTMLCanvasElement {
  if (Math.abs(deg) < 0.5) return src;
  const w = src.width;
  const h = src.height;
  const out = makeCanvas(w, h);
  const ctx = out.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  const th = (deg * Math.PI) / 180;
  const len = axis === 'x' ? w : h;
  const across = axis === 'x' ? h : w;
  const D = 2.4 * Math.max(w, h);
  const N = Math.min(96, Math.max(24, Math.round(len / 8)));
  const pos = (u: number) => {
    const p = u * len;
    const z = p * Math.sin(th);
    const f = D / (D + z);
    return { x: p * Math.cos(th) * f, f };
  };
  for (let i = 0; i < N; i++) {
    const u0 = i / N - 0.5;
    const u1 = (i + 1) / N - 0.5;
    const a = pos(u0);
    const b = pos(u1);
    const f = (a.f + b.f) / 2;
    const s0 = (i / N) * len;
    const sLen = len / N;
    const d0 = len / 2 + Math.min(a.x, b.x);
    const dLen = Math.abs(b.x - a.x) + 0.6; // slight overlap hides seams
    const dAcross = across * f;
    const off = (across - dAcross) / 2;
    if (axis === 'x') ctx.drawImage(src, s0, 0, sLen, h, d0, off, dLen, dAcross);
    else ctx.drawImage(src, 0, s0, w, sLen, off, d0, dAcross, dLen);
  }
  return out;
}
