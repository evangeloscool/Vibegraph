/**
 * Shift- and Alt-clicks: joining a new answer from the model to the selection the user already has.
 * Whatever the click is not about keeps exactly the pixels it had.
 */
import type { EdgeTamBaseMask, EdgeTamMaskCandidate } from './edgeTam';

/** Rasterizes a cropped payload (or the canvas' base mask) to a full w*h alpha plane. */
export function cropToFull(m: EdgeTamBaseMask, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const x0 = Math.max(0, Math.floor(m.nx * w));
  const y0 = Math.max(0, Math.floor(m.ny * h));
  const x1 = Math.min(w, Math.ceil((m.nx + m.nw) * w));
  const y1 = Math.min(h, Math.ceil((m.ny + m.nh) * h));
  if (m.nw <= 0 || m.nh <= 0) return out;
  const sx = m.width / (m.nw * w);
  const sy = m.height / (m.nh * h);
  for (let y = y0; y < y1; y++) {
    const ly = Math.floor((y + 0.5 - m.ny * h) * sy);
    if (ly < 0 || ly >= m.height) continue;
    const src = ly * m.width;
    const dst = y * w;
    for (let x = x0; x < x1; x++) {
      const lx = Math.floor((x + 0.5 - m.nx * w) * sx);
      if (lx >= 0 && lx < m.width) out[dst + x] = m.alpha[src + lx];
    }
  }
  return out;
}

/** Tight-crops a full alpha plane back into a payload (alpha >= 128 is inside). */
export function fullToPayload(a: Uint8Array, w: number, h: number, iou: number): EdgeTamMaskCandidate | null {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  let pixelCount = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const v = a[row + x];
      if (v === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (v >= 128) pixelCount++;
    }
  }
  if (pixelCount < 16) return null;
  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const alpha = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) alpha.set(a.subarray((minY + y) * w + minX, (minY + y) * w + minX + cw), y * cw);
  return { iou, pixelCount, nx: minX / w, ny: minY / h, nw: cw / w, nh: ch / h, width: cw, height: ch, alpha };
}

export function insideAt(a: Uint8Array, w: number, h: number, px: number, py: number, r: number): boolean {
  const cx = Math.round(px);
  const cy = Math.round(py);
  for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y++)
    for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++) if (a[y * w + x] >= 128) return true;
  return false;
}

export function countInside(a: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] >= 128) n++;
  return n;
}

/** |a ∩ b| / |b| over hard (>= 128) pixels. */
export function retained(a: Uint8Array, b: Uint8Array, bCount: number): number {
  if (bCount === 0) return 1;
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] >= 128 && b[i] >= 128) n++;
  return n / bCount;
}

/** Shift: the larger alpha of the two. Alt: the selection with the piece cut out (soft edges kept). */
export function mergeMasks(prev: Uint8Array, piece: Uint8Array, adding: boolean): Uint8Array {
  const out = new Uint8Array(prev.length);
  if (adding) for (let i = 0; i < out.length; i++) out[i] = prev[i] > piece[i] ? prev[i] : piece[i];
  else
    for (let i = 0; i < out.length; i++) {
      const keep = 255 - piece[i];
      out[i] = prev[i] < keep ? prev[i] : keep;
    }
  return out;
}

/** How far from a changed piece its soft edge may reach, in working pixels. */
const EDGE_REACH = 2;

/** Grows a 0/1 mask by r pixels in every direction. */
function grow(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const wide = new Uint8Array(src.length);
  const out = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i++) {
    if (!src[i]) continue;
    const x = i % w;
    wide.fill(1, i - Math.min(r, x), i + Math.min(r, w - 1 - x) + 1);
  }
  for (let i = 0; i < src.length; i++) {
    if (!wide[i]) continue;
    const y = (i / w) | 0;
    for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++) out[yy * w + (i % w)] = 1;
  }
  return out;
}

/**
 * Takes from the model's new answer only the piece the click is about. The model redraws the whole outline
 * every time, so the rest of its answer would slowly wear away a good selection.
 */
export function applyClickedPiece(
  prev: Uint8Array,
  answer: Uint8Array,
  w: number,
  h: number,
  px: number,
  py: number,
  adding: boolean,
): Uint8Array {
  const n = w * h;
  const differs = (i: number) => (adding ? answer[i] >= 128 && prev[i] < 128 : prev[i] >= 128 && answer[i] < 128);
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  const chosen = new Uint8Array(n);
  const cx = Math.round(px);
  const cy = Math.round(py);
  // A click inside the selection asks for more of the object: any solid new piece counts then
  const anywhere = adding && prev[Math.min(h - 1, cy) * w + Math.min(w - 1, cx)] >= 128;
  let tail = 0;
  const visit = (i: number) => {
    if (seen[i] || !differs(i)) return;
    seen[i] = 1;
    queue[tail++] = i;
  };
  for (let start = 0; start < n; start++) {
    if (seen[start] || !differs(start)) continue;
    tail = 0;
    visit(start);
    let clicked = false;
    let solid = false;
    for (let head = 0; head < tail; head++) {
      const i = queue[head];
      const x = i % w;
      const y = (i / w) | 0;
      if (Math.abs(x - cx) <= 2 && Math.abs(y - cy) <= 2) clicked = true;
      // 5 px thick somewhere: a real piece, not two outlines that disagree a little
      if (!solid && x > 1 && y > 1 && x < w - 2 && y < h - 2) {
        solid = true;
        for (let dy = -2; dy <= 2 && solid; dy++)
          for (let dx = -2; dx <= 2 && solid; dx++) if (!differs(i + dy * w + dx)) solid = false;
      }
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (y > 0) visit(i - w);
      if (y < h - 1) visit(i + w);
    }
    if (clicked || (anywhere && solid)) for (let k = 0; k < tail; k++) chosen[queue[k]] = 1;
  }
  const area = grow(chosen, w, h, EDGE_REACH);
  const out = prev.slice();
  for (let i = 0; i < n; i++) {
    if (area[i]) out[i] = adding ? Math.max(prev[i], answer[i]) : Math.min(prev[i], answer[i]);
  }
  return out;
}

/**
 * Puts the user's own pixels back wherever the combined mask did not change, after the edge passes redrew the
 * whole outline. `combined` and the change are at working size, the result at the size of the photo copy used
 * for the edges.
 */
export function keepUntouched(
  finished: EdgeTamMaskCandidate,
  combined: EdgeTamMaskCandidate,
  base: EdgeTamBaseMask,
  work: { w: number; h: number },
  target: { w: number; h: number },
): EdgeTamMaskCandidate {
  const before = cropToFull(base, work.w, work.h);
  const after = cropToFull(combined, work.w, work.h);
  const changed = new Uint8Array(before.length);
  for (let i = 0; i < changed.length; i++) if (Math.abs(before[i] - after[i]) > 8) changed[i] = 1;
  const area = grow(changed, work.w, work.h, EDGE_REACH);
  const out = cropToFull(base, target.w, target.h);
  const edges = cropToFull(finished, target.w, target.h);
  for (let y = 0; y < target.h; y++) {
    const row = Math.min(work.h - 1, Math.floor((y * work.h) / target.h)) * work.w;
    for (let x = 0; x < target.w; x++) {
      if (area[row + Math.min(work.w - 1, Math.floor((x * work.w) / target.w))])
        out[y * target.w + x] = edges[y * target.w + x];
    }
  }
  const result = fullToPayload(out, target.w, target.h, finished.iou);
  return result ? { ...result, pixelCount: finished.pixelCount, displayScale: finished.displayScale } : finished;
}
