/**
 * Turns masks into pen paths and back. The mask is cleaned of specks, every outline (holes too) is
 * traced, simplified and fitted with Bézier curves; corners stay corners.
 */
import { alphaBox } from '../util/canvas';
import { studio } from '../studio.svelte';
import { urlTag } from './maskMath';
import { registerAlphaMask } from './maskOverlay';
import { maskDims, objectMask, photoPixels, type ContentMask } from './classicSelect';
import { shapeMask, type PathNode, type ShapeSpec, type SubPath } from '../layers/shapes';
import type { SceneObject } from './sceneObjects';
import { fitPath } from './penTrace';

/** Pen paths by object id. */
export const objectPenPaths = new Map<string, SubPath[]>();

/** Removes specks (below minFraction of the area) and closes 1 px pinholes. */
function denoiseBinaryGrid(src: Uint8Array, w: number, h: number, minFraction = 0.0018): Uint8Array {
  // 1px morphological closing (dilate -> erode) to bridge hairline gaps. At the photo's border the
  // pixel itself stands in for its missing neighbour, so a mask that reaches the border stays there.
  const spread = (from: Uint8Array, grow: boolean) => {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x,
          c = from[i];
        const l = x ? from[i - 1] : c,
          r = x < w - 1 ? from[i + 1] : c,
          t = y ? from[i - w] : c,
          b = y < h - 1 ? from[i + w] : c;
        out[i] = grow ? c | l | r | t | b : c & l & r & t & b;
      }
    return out;
  };
  const clean = spread(spread(src, true), false);

  const minPix = Math.max(12, Math.round(w * h * minFraction));
  const labels = new Int32Array(w * h);
  const qx = new Int32Array(w * h);
  const qy = new Int32Array(w * h);
  let nextLabel = 1;
  const sizes: number[] = [0];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (!clean[idx] || labels[idx]) continue;
      const lbl = nextLabel++;
      let head = 0;
      let tail = 0;
      labels[idx] = lbl;
      qx[tail] = x;
      qy[tail] = y;
      tail++;
      while (head < tail) {
        const cx = qx[head];
        const cy = qy[head];
        head++;
        const nb = [
          [cx - 1, cy],
          [cx + 1, cy],
          [cx, cy - 1],
          [cx, cy + 1],
        ];
        for (const [nx, ny] of nb) {
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const nidx = ny * w + nx;
          if (clean[nidx] && !labels[nidx]) {
            labels[nidx] = lbl;
            qx[tail] = nx;
            qy[tail] = ny;
            tail++;
          }
        }
      }
      sizes.push(tail);
    }
  }

  for (let i = 0; i < clean.length; i++) {
    if (labels[i] && sizes[labels[i]] < minPix) clean[i] = 0;
  }
  return clean;
}

/** Every closed outline, holes included, by chaining boundary edges. */
function traceAllClosedLoops(bin: Uint8Array, w: number, h: number, minArea: number): Array<Array<[number, number]>> {
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && bin[y * w + x] === 1;
  const edgeKey = (x: number, y: number) => y * (w + 1) + x;

  // Edges by start point, with the mask on their right
  const adj = new Map<number, number[]>();
  const addEdge = (x0: number, y0: number, x1: number, y1: number) => {
    const a = edgeKey(x0, y0);
    const b = edgeKey(x1, y1);
    const list = adj.get(a);
    if (list) list.push(b);
    else adj.set(a, [b]);
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!on(x, y)) continue;
      if (!on(x, y - 1)) addEdge(x, y, x + 1, y); // top edge -> right
      if (!on(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1); // right edge -> down
      if (!on(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1); // bottom edge -> left
      if (!on(x - 1, y)) addEdge(x, y + 1, x, y); // left edge -> up
    }
  }

  const loops: Array<Array<[number, number]>> = [];
  const stride = w + 1;

  for (const [startV, targets] of adj.entries()) {
    while (targets.length > 0) {
      const loop: Array<[number, number]> = [];
      let cur = startV;
      let prevDirX = 0;
      let prevDirY = 0;
      let guard = 0;

      while (guard++ < w * h * 4) {
        const outs = adj.get(cur);
        if (!outs || outs.length === 0) break;
        const cx = cur % stride;
        const cy = (cur - cx) / stride;
        // Where two outlines touch, turning right keeps them apart
        let pickIdx = 0;
        if (outs.length > 1 && (prevDirX !== 0 || prevDirY !== 0)) {
          let bestScore = -999;
          for (let i = 0; i < outs.length; i++) {
            const nx = outs[i] % stride;
            const ny = (outs[i] - nx) / stride;
            const dx = nx - cx;
            const dy = ny - cy;
            const cross = prevDirX * dy - prevDirY * dx; // +1 right turn in screen coords
            if (cross > bestScore) {
              bestScore = cross;
              pickIdx = i;
            }
          }
        }
        const next = outs.splice(pickIdx, 1)[0];
        const nx = next % stride;
        const ny = (next - nx) / stride;
        loop.push([cx / w, cy / h]);
        prevDirX = nx - cx;
        prevDirY = ny - cy;
        cur = next;
        if (cur === startV) break;
      }

      if (loop.length >= 10) loops.push(loop);
    }
  }

  // Largest first, so the outer outline leads
  const polyArea = (pts: Array<[number, number]>) => {
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[(i + 1) % pts.length];
      a += x0 * y1 - x1 * y0;
    }
    return Math.abs(a) * 0.5;
  };

  return loops
    .filter((l) => polyArea(l) >= minArea)
    .sort((a, b) => polyArea(b) - polyArea(a))
    .slice(0, 24);
}

/**
 * Fits curves to a simplified outline. Sharp bends and nearly straight runs stay corners (a curve
 * would bow long straight edges); only real curves get handles.
 */
export function fitCubicBezierNodes(
  pts: Array<[number, number]>,
  cornerDeg = 142,
  straightDeg = 175,
  tension = 0.16,
): PathNode[] {
  const n = pts.length;
  const nodes: PathNode[] = [];
  const cosCorner = Math.cos((cornerDeg * Math.PI) / 180);
  const cosStraight = Math.cos((straightDeg * Math.PI) / 180);

  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const cur = pts[i];
    const next = pts[(i + 1) % n];

    const v1x = prev[0] - cur[0];
    const v1y = prev[1] - cur[1];
    const v2x = next[0] - cur[0];
    const v2y = next[1] - cur[1];
    const d1 = Math.hypot(v1x, v1y);
    const d2 = Math.hypot(v2x, v2y);

    if (d1 < 1e-5 || d2 < 1e-5) {
      nodes.push({ x: cur[0], y: cur[1] });
      continue;
    }

    const dot = (v1x * v2x + v1y * v2y) / (d1 * d2);
    if (dot > cosCorner || dot < cosStraight) {
      nodes.push({ x: cur[0], y: cur[1] });
    } else {
      // Catmull-Rom tangent, limited to the neighbouring segments
      const tx = next[0] - prev[0];
      const ty = next[1] - prev[1];
      const tLen = Math.hypot(tx, ty) || 1;
      const ux = tx / tLen;
      const uy = ty / tLen;
      const maxHandle = Math.min(d1, d2) * 0.28;
      const hIn = Math.min(maxHandle, d1 * tension);
      const hOut = Math.min(maxHandle, d2 * tension);
      nodes.push({
        x: cur[0],
        y: cur[1],
        ix: cur[0] - ux * hIn,
        iy: cur[1] - uy * hIn,
        ox: cur[0] + ux * hOut,
        oy: cur[1] + uy * hOut,
        smooth: true,
      });
    }
  }
  return nodes;
}

/**
 * Converts any mask into draggable Bézier paths (outer outlines + holes) that follow it closely with few points.
 * `epsilon`: how far a path may stray, as a share of the photo. Bigger = fewer points.
 */
export function maskToBezierPaths(mask: ContentMask, epsilon = 0.0018): SubPath[] {
  const scale = Math.min(1, 1024 / Math.max(1, mask.w, mask.h));
  const gw = Math.max(16, Math.round(mask.w * scale));
  const gh = Math.max(16, Math.round(mask.h * scale));
  const bin = new Uint8Array(gw * gh);
  let on = 0;
  for (let y = 0; y < gh; y++) {
    const srow = Math.min(mask.h - 1, Math.floor(((y + 0.5) / gh) * mask.h)) * mask.w;
    for (let x = 0; x < gw; x++)
      if (mask.a[srow + Math.min(mask.w - 1, Math.floor(((x + 0.5) / gw) * mask.w))] >= 128) {
        bin[y * gw + x] = 1;
        on++;
      }
  }
  if (!on) return [];
  // crumbs are judged against the mask itself, so a small mask (an eye, a button) keeps its parts
  const share = on / (gw * gh);
  const loops = traceAllClosedLoops(denoiseBinaryGrid(bin, gw, gh, share * 0.004), gw, gh, share * 0.003);
  const paths: SubPath[] = [];
  loops.forEach((loop, i) => {
    const px = loop.map(([x, y]): [number, number] => [x * gw, y * gh]);
    let tol = Math.max(0.5, epsilon * 0.5 * Math.max(gw, gh));
    let path = fitPath(px, gw, gh, tol);
    // very intricate outlines (leaves, fur): looser until the points can still be handled
    for (let k = 0; k < 6 && path && path.nodes.length > (i ? 40 : 90); k++) path = fitPath(px, gw, gh, (tol *= 1.4));
    if (path) paths.push(path);
  });
  return paths;
}

/**
 * Cuts a hole (a window, a headlight) out of an object's mask. The rough outline from the AI is
 * snapped to the real edge by selecting inside it; if that fails, pixels near the outline that have
 * the object's own colour are kept.
 */
export async function cutBezierHoleFromSceneObject(
  obj: SceneObject,
  pts: Array<{ x: number; y: number }>,
  smooth = true,
  snapshotLabel = 'Pen cutout hole',
): Promise<boolean> {
  if (pts.length < 3) return false;
  const { w, h } = maskDims();
  const existing = objectMask(obj, w, h);
  if (!existing) return false;

  const rawPts: Array<[number, number]> = pts.map((p) => [p.x, p.y]);
  const holeNodes: PathNode[] =
    smooth && pts.length >= 5 ? fitCubicBezierNodes(rawPts, 110, 175, 0.16) : rawPts.map(([x, y]) => ({ x, y }));
  const holeSpec: ShapeSpec = {
    kind: 'path',
    paths: [{ closed: true, nodes: holeNodes }],
    fill: '#ffffff',
    fillOn: true,
    stroke: '#ff00aa',
    strokeOn: false,
    strokeWidth: 1,
  };
  const polyAlpha = shapeMask(holeSpec, w, h, studio.imageDimensions.width || w, studio.imageDimensions.height || h);

  let bx0 = w,
    by0 = h,
    bx1 = -1,
    by1 = -1;
  let polyCount = 0;
  let sumX = 0,
    sumY = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (polyAlpha[row + x] >= 128) {
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
        sumX += x;
        sumY += y;
        polyCount++;
      }
    }
  }
  if (polyCount < 16) return false;

  const cx = sumX / polyCount / w;
  const cy = sumY / polyCount / h;
  let cutAlpha: Uint8Array = polyAlpha;
  let edgeFound = false;

  // Select inside the outline's box
  if (studio.segmentPrompt) {
    try {
      const box = {
        x0: Math.max(0.005, bx0 / w),
        y0: Math.max(0.005, by0 / h),
        x1: Math.min(0.995, (bx1 + 1) / w),
        y1: Math.min(0.995, (by1 + 1) / h),
      };
      const cands = await studio.segmentPrompt({ box, points: [{ x: cx, y: cy, label: 1 }] });
      if (cands && cands.length > 0) {
        // It may not leave the outline by more than 6 px
        const env = new Uint8Array(w * h);
        const pad = 6;
        const ey0 = Math.max(0, by0 - pad);
        const ey1 = Math.min(h - 1, by1 + pad);
        const ex0 = Math.max(0, bx0 - pad);
        const ex1 = Math.min(w - 1, bx1 + pad);
        for (let y = by0; y <= by1; y++) {
          const row = y * w;
          for (let x = bx0; x <= bx1; x++) {
            if (polyAlpha[row + x] >= 128) {
              for (let dy = -pad; dy <= pad; dy += 2) {
                const yy = y + dy;
                if (yy < ey0 || yy > ey1) continue;
                const erow = yy * w;
                for (let dx = -pad; dx <= pad; dx += 2) {
                  const xx = x + dx;
                  if (xx >= ex0 && xx <= ex1) env[erow + xx] = 255;
                }
              }
              env[row + x] = 255;
            }
          }
        }

        let bestCandMask: Uint8Array | null = null;
        let bestIou = 0;

        for (const c of cands) {
          if (c.pixelCount <= 0 || c.nw * c.nh > 0.45) continue;
          const cm = new Uint8Array(w * h);
          const cx0 = Math.max(0, Math.floor(c.nx * w));
          const cy0 = Math.max(0, Math.floor(c.ny * h));
          const cx1 = Math.min(w - 1, Math.ceil((c.nx + c.nw) * w));
          const cy1 = Math.min(h - 1, Math.ceil((c.ny + c.nh) * h));
          const cw2 = Math.max(1, cx1 - cx0);
          const ch2 = Math.max(1, cy1 - cy0);
          let inter = 0;
          let samInEnv = 0;
          for (let y = cy0; y <= cy1; y++) {
            const sy = Math.min(c.height - 1, Math.max(0, Math.floor(((y - cy0) / ch2) * c.height)));
            const srow = sy * c.width;
            const drow = y * w;
            for (let x = cx0; x <= cx1; x++) {
              const sx = Math.min(c.width - 1, Math.max(0, Math.floor(((x - cx0) / cw2) * c.width)));
              if (c.alpha[srow + sx] >= 128 && env[drow + x] >= 128) {
                cm[drow + x] = 255;
                samInEnv++;
                if (polyAlpha[drow + x] >= 128) inter++;
              }
            }
          }
          const union = polyCount + samInEnv - inter;
          const iou = union > 0 ? inter / union : 0;
          if (iou > bestIou && samInEnv >= polyCount * 0.42) {
            bestIou = iou;
            bestCandMask = cm;
          }
        }

        if (bestCandMask && bestIou >= 0.45) {
          // 1 px wider, to take the rubber seal with it
          const snapped = new Uint8Array(bestCandMask);
          for (let y = ey0 + 1; y < ey1; y++) {
            const row = y * w;
            for (let x = ex0 + 1; x < ex1; x++) {
              const i = row + x;
              if (bestCandMask[i] >= 128) {
                snapped[i - 1] = 255;
                snapped[i + 1] = 255;
                snapped[i - w] = 255;
                snapped[i + w] = 255;
              }
            }
          }
          cutAlpha = snapped;
          edgeFound = true;
        }
      }
    } catch {
      /* use the colours instead */
    }
  }

  // That found nothing: keep painted pixels near the outline
  if (!edgeFound) {
    try {
      const { data: rgba } = await photoPixels(w, h);
      // Mean colour of the object against the middle of the hole
      let pY = 0,
        pCb = 0,
        pCr = 0,
        pN = 0;
      let iY = 0,
        iCb = 0,
        iCr = 0,
        iN = 0;
      const toYCbCr = (o: number) => [
        0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2],
        -0.168736 * rgba[o] - 0.331264 * rgba[o + 1] + 0.5 * rgba[o + 2],
        0.5 * rgba[o] - 0.418688 * rgba[o + 1] - 0.081312 * rgba[o + 2],
      ];
      for (let y = 0; y < h; y += 4) {
        const row = y * w;
        for (let x = 0; x < w; x += 4) {
          const idx = row + x;
          if (existing.a[idx] >= 128 && polyAlpha[idx] < 128) {
            const [yy, cb, cr] = toYCbCr(idx * 4);
            pY += yy;
            pCb += cb;
            pCr += cr;
            pN++;
          }
        }
      }
      const inX0 = Math.round(bx0 + (bx1 - bx0) * 0.25);
      const inX1 = Math.round(bx0 + (bx1 - bx0) * 0.75);
      const inY0 = Math.round(by0 + (by1 - by0) * 0.25);
      const inY1 = Math.round(by0 + (by1 - by0) * 0.75);
      for (let y = inY0; y <= inY1; y += 2) {
        const row = y * w;
        for (let x = inX0; x <= inX1; x += 2) {
          const idx = row + x;
          if (polyAlpha[idx] >= 128) {
            const [yy, cb, cr] = toYCbCr(idx * 4);
            iY += yy;
            iCb += cb;
            iCr += cr;
            iN++;
          }
        }
      }
      if (pN > 20 && iN > 20) {
        pY /= pN;
        pCb /= pN;
        pCr /= pN;
        iY /= iN;
        iCb /= iN;
        iCr /= iN;
        const paintVsGlassSep = Math.hypot((pY - iY) / 30, (pCb - iCb) / 12, (pCr - iCr) / 12);
        if (paintVsGlassSep > 0.85) {
          const guarded = new Uint8Array(polyAlpha);
          const margin = Math.max(8, Math.min(20, Math.round(Math.min(bx1 - bx0, by1 - by0) * 0.14)));
          for (let y = by0; y <= by1; y++) {
            const row = y * w;
            for (let x = bx0; x <= bx1; x++) {
              const idx = row + x;
              if (polyAlpha[idx] < 128) continue;
              // Only near the outline
              const nearEdge =
                polyAlpha[Math.max(0, y - margin) * w + x] < 128 ||
                polyAlpha[Math.min(h - 1, y + margin) * w + x] < 128 ||
                polyAlpha[row + Math.max(0, x - margin)] < 128 ||
                polyAlpha[row + Math.min(w - 1, x + margin)] < 128;
              if (!nearEdge) continue;
              const [yy, cb, cr] = toYCbCr(idx * 4);
              const dPaint = Math.hypot((yy - pY) / 28, (cb - pCb) / 11, (cr - pCr) / 11);
              const dGlass = Math.hypot((yy - iY) / 28, (cb - iCb) / 11, (cr - iCr) / 11);
              if (dPaint < 0.9 && dPaint < dGlass * 0.8) {
                guarded[idx] = 0;
              }
            }
          }
          cutAlpha = guarded;
        }
      }
    } catch {
      /* keep polyAlpha */
    }
  }

  const out = new Uint8Array(existing.a);
  let removed = 0;
  for (let i = 0; i < out.length; i++) {
    if (cutAlpha[i] >= 128 && out[i] >= 128) {
      out[i] = 0;
      removed++;
    }
  }
  if (removed < 8) return false;

  const cut = cropMask(out, w, h, 128);
  if (!cut) return false;
  const { box, maskDataUrl } = cut;
  objectPenPaths.delete(obj.id);
  studio.sceneObjects = studio.sceneObjects.map((o) =>
    o.id === obj.id
      ? { ...o, penPaths: undefined, box: { ...box }, baseBox: { ...box }, maskDataUrl, baseMaskDataUrl: maskDataUrl }
      : o,
  );
  studio.selectedObjectId = obj.id;
  studio.maskVersion += 1;
  studio.pushSnapshot(snapshotLabel);
  return true;
}

/** Registers the covered part of a whole-photo mask, with its box on the stage. Null when nothing is covered. */
function cropMask(a: Uint8Array, w: number, h: number, threshold = 1) {
  const b = alphaBox(a, w, h, threshold);
  if (!b) return null;
  const cw = b.x1 - b.x0 + 1;
  const ch = b.y1 - b.y0 + 1;
  const cropped = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    const from = (b.y0 + y) * w + b.x0;
    cropped.set(a.subarray(from, from + cw), y * cw);
  }
  const cr = studio.contentRect;
  return {
    maskDataUrl: registerAlphaMask(cw, ch, cropped).maskDataUrl,
    box: { x: cr.x + (b.x0 / w) * cr.w, y: cr.y + (b.y0 / h) * cr.h, w: (cw / w) * cr.w, h: (ch / h) * cr.h },
  };
}

/** Draws pen paths back into an object's mask. Its edits stay. */
export function applyPathsToSceneObject(obj: SceneObject, paths: SubPath[], snapshotLabel = 'Pen path mask'): boolean {
  if (paths.length === 0) return false;
  const { w, h } = maskDims();
  const spec: ShapeSpec = {
    kind: 'path',
    paths,
    fill: '#ffffff',
    fillOn: true,
    stroke: '#ff00aa',
    strokeOn: false,
    strokeWidth: 2,
  };
  const a = shapeMask(spec, w, h, studio.imageDimensions.width || w, studio.imageDimensions.height || h, true);

  const cut = cropMask(a, w, h);
  if (!cut) return false;
  const { box, maskDataUrl } = cut;
  objectPenPaths.set(
    obj.id,
    paths.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((n) => ({ ...n })) })),
  );

  studio.sceneObjects = studio.sceneObjects.map((o) =>
    o.id === obj.id
      ? {
          ...o,
          box: { ...box },
          baseBox: { ...box },
          maskDataUrl,
          baseMaskDataUrl: maskDataUrl,
          maskExpand: 0,
          maskFeather: 0,
          maskInverted: false,
          penPaths: paths.map((p) => ({ closed: p.closed, nodes: p.nodes.map((n) => ({ ...n })) })),
          penPathsOf: urlTag(maskDataUrl),
          edge: undefined,
          edgeSourceMaskDataUrl: undefined,
          edgeSourceBox: undefined,
        }
      : o,
  );
  studio.selectedObjectId = obj.id;
  studio.maskVersion += 1;
  studio.pushSnapshot(snapshotLabel);
  return true;
}

/** Anchors that still describe the visible mask exactly. Pixel edits invalidate them. */
export function savedPenPaths(obj: SceneObject) {
  return obj.maskDataUrl === obj.baseMaskDataUrl &&
    !obj.maskInverted &&
    !obj.maskExpand &&
    !obj.maskFeather &&
    !obj.edge &&
    obj.penPaths?.length
    ? obj.penPaths
    : undefined;
}

/** Turns the path being edited back into the selection it came from. */
export function applyPenPathLayerToMask(layerId?: string): boolean {
  const layer = studio.layers.find((l) => l.id === (layerId ?? studio.activeLayerId));
  if (!layer || layer.kind !== 'shape' || !layer.shape) {
    studio.showToast('Select a Pen Path layer first', 'info', 1600);
    return false;
  }

  studio.settleShapeLayer(layer.id);
  const settled = studio.layers.find((l) => l.id === layer.id);
  const paths = settled?.shape?.paths ?? [];
  if (paths.length === 0) return false;

  const linkedObjId = studio.selectedObjectId;
  const targetObj = linkedObjId ? studio.sceneObjects.find((o) => o.id === linkedObjId) : null;

  if (targetObj) {
    const ok = applyPathsToSceneObject(targetObj, paths, `Pen Mask · ${targetObj.shortLabel}`);
    if (ok) {
      studio.deleteLayer(layer.id);
      studio.activeTool = 'select';
      studio.showObjectOverlay = true;
      studio.showToast(`Updated "${targetObj.shortLabel}" mask from Pen Path`, 'success', 2000);
      return true;
    }
  }
  return false;
}
