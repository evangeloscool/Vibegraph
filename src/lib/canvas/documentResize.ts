/**
 * Canvas Size and Image Size: a new base photo, with every edit moved so it stays where it was.
 *
 * Everything in Vibegraph is stored in photo 0–1 coordinates, so Image Size (resampling) changes
 * almost nothing, while Canvas Size (adding or cutting away space) moves every point:
 *   new = old · s + t   (per axis; s = old size / new size, t = offset / new size)
 * Layer images and AI masks cover the whole photo, so they are padded the same way.
 * The base photo goes into history, so undo brings back the old size.
 */
import { loadImage } from '../util/canvas';
import { studio, type StudioLayer } from '../studio.svelte';
import { clearHiBitSource } from '../render/hiBitSource';
import { emptyField, sampleField, isEmptyField, type LiquifyField } from '../retouch/liquify';
import { mapPaths, toPathShape } from '../layers/shapes';
import { squareToQuad } from '../layers/freeTransform';

/**
 * How the old photo maps onto the new one (photo 0–1 both sides). Canvas Size and Image Size are
 * affine (`affine` set: new = old · s + t); Perspective Crop is a homography.
 */
interface DocMap {
  pt: (u: number, v: number) => Pt;
  inv: (u: number, v: number) => Pt;
  /** Rough scale of lengths along x / y and against the shorter side (brush sizes, widths). */
  sx: number;
  sy: number;
  short: number;
  affine?: { sx: number; sy: number; tx: number; ty: number };
}
type Pt = [number, number];

function affineMap(sx: number, sy: number, tx: number, ty: number, short: number): DocMap {
  return {
    pt: (u, v) => [u * sx + tx, v * sy + ty],
    inv: (u, v) => [(u - tx) / sx, (v - ty) / sy],
    sx,
    sy,
    short,
    affine: { sx, sy, tx, ty },
  };
}

const isIdentity = (m: DocMap) =>
  !!m.affine && m.affine.sx === 1 && m.affine.sy === 1 && m.affine.tx === 0 && m.affine.ty === 0;

/** Pixels of `src` (sw×sh) pulled through m.inv onto a W×H canvas (bilinear). */
function warpPixels(
  src: CanvasImageSource,
  sw: number,
  sh: number,
  W: number,
  H: number,
  m: DocMap,
): HTMLCanvasElement {
  const sc = document.createElement('canvas');
  sc.width = sw;
  sc.height = sh;
  const sx = sc.getContext('2d', { willReadFrequently: true })!;
  sx.drawImage(src, 0, 0, sw, sh);
  const sd = sx.getImageData(0, 0, sw, sh).data;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  const out = x.createImageData(W, H);
  const od = out.data;
  for (let Y = 0; Y < H; Y++)
    for (let X = 0; X < W; X++) {
      const [u, v] = m.inv((X + 0.5) / W, (Y + 0.5) / H);
      const fx = u * sw - 0.5,
        fy = v * sh - 0.5;
      if (fx < -0.5 || fy < -0.5 || fx > sw - 0.5 || fy > sh - 0.5) continue;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(fx))),
        y0 = Math.max(0, Math.min(sh - 1, Math.floor(fy)));
      const x1 = Math.min(sw - 1, x0 + 1),
        y1 = Math.min(sh - 1, y0 + 1);
      const tx = Math.max(0, Math.min(1, fx - x0)),
        ty = Math.max(0, Math.min(1, fy - y0));
      const i00 = (y0 * sw + x0) * 4,
        i10 = (y0 * sw + x1) * 4,
        i01 = (y1 * sw + x0) * 4,
        i11 = (y1 * sw + x1) * 4;
      const o = (Y * W + X) * 4;
      for (let k = 0; k < 4; k++)
        od[o + k] =
          (sd[i00 + k] * (1 - tx) + sd[i10 + k] * tx) * (1 - ty) + (sd[i01 + k] * (1 - tx) + sd[i11 + k] * tx) * ty;
    }
  x.putImageData(out, 0, 0);
  return c;
}

/** A whole-photo image (layer, mask) moved onto the new canvas, at its own resolution. */
async function repad(url: string, m: DocMap): Promise<string> {
  if (isIdentity(m)) return url;
  const img = await loadImage(url);
  const W = Math.max(1, Math.round(img.naturalWidth / m.sx));
  const H = Math.max(1, Math.round(img.naturalHeight / m.sy));
  if (m.affine) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    c.getContext('2d')!.drawImage(img, m.affine.tx * W, m.affine.ty * H, W * m.affine.sx, H * m.affine.sy);
    return c.toDataURL('image/png');
  }
  return warpPixels(img, img.naturalWidth, img.naturalHeight, W, H, m).toDataURL('image/png');
}

const pts = (m: DocMap, a: number[]) => {
  const out = new Array<number>(a.length);
  for (let i = 0; i + 1 < a.length; i += 2) {
    const [u, v] = m.pt(a[i], a[i + 1]);
    out[i] = u;
    out[i + 1] = v;
  }
  return out;
};
const box = (m: DocMap, b: { x: number; y: number; w: number; h: number }) => {
  const c = [m.pt(b.x, b.y), m.pt(b.x + b.w, b.y), m.pt(b.x, b.y + b.h), m.pt(b.x + b.w, b.y + b.h)];
  const x0 = Math.min(...c.map((p) => p[0])),
    x1 = Math.max(...c.map((p) => p[0]));
  const y0 = Math.min(...c.map((p) => p[1])),
    y1 = Math.max(...c.map((p) => p[1]));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};

async function remapLayer(l: StudioLayer, m: DocMap): Promise<StudioLayer> {
  const out: StudioLayer = { ...l };
  const pad = async (u?: string | null) => (u ? await repad(u, m) : u);
  if (l.kind !== 'fill' && l.kind !== 'shape' && l.kind !== 'group' && l.kind !== 'adjust' && l.imageUrl)
    out.imageUrl = (await pad(l.imageUrl)) as string;
  out.maskDataUrl = await pad(l.maskDataUrl);
  if (l.occluderUrl) out.occluderUrl = await pad(l.occluderUrl);
  if (l.shadowUrl) out.shadowUrl = await pad(l.shadowUrl);
  if (l.frontUrl) out.frontUrl = await pad(l.frontUrl);
  if (l.baseImageUrl) out.baseImageUrl = (await pad(l.baseImageUrl)) as string;
  if (l.bounds) out.bounds = box(m, l.bounds);
  if (l.baseBounds) out.baseBounds = box(m, l.baseBounds);
  const t = l.transform;
  if (t) {
    out.transform = { ...t, x: t.x * m.sx, y: t.y * m.sy };
    if (t.mesh) out.transform.mesh = { n: t.mesh.n, pts: pts(m, t.mesh.pts) };
    if (t.puppet)
      out.transform.puppet = {
        ...t.puppet,
        base: { n: t.puppet.base.n, pts: pts(m, t.puppet.base.pts) },
        pins: t.puppet.pins.map(([a, b, c, d]) => [...m.pt(a, b), ...m.pt(c, d)] as [number, number, number, number]),
      };
  }
  if (l.smart) out.smart = { layers: await Promise.all(l.smart.layers.map((x) => remapLayer(x, m))) };
  if (l.harmonizedAt) out.harmonizedAt = { ...l.harmonizedAt, x: l.harmonizedAt.x * m.sx, y: l.harmonizedAt.y * m.sy };
  if (l.fill) {
    const f = { ...l.fill };
    if (f.x0 != null && f.y0 != null) [f.x0, f.y0] = m.pt(f.x0, f.y0);
    if (f.x1 != null && f.y1 != null) [f.x1, f.y1] = m.pt(f.x1, f.y1);
    if (f.scale != null) f.scale *= m.short;
    out.fill = f;
  }
  if (l.shape) {
    const s = l.shape;
    if (s.geom && m.affine) {
      const a = m.pt(s.geom.x0, s.geom.y0),
        b = m.pt(s.geom.x1, s.geom.y1);
      out.shape = { ...s, geom: { x0: a[0], y0: a[1], x1: b[0], y1: b[1] } };
    } else {
      // perspective: a live shape becomes a path
      const base = toPathShape(s, studio.imageDimensions.width, studio.imageDimensions.height);
      out.shape = { ...base, paths: mapPaths(base.paths ?? [], ([u, v]) => m.pt(u, v)) };
    }
  }
  return out;
}

function remapLiquify(f: LiquifyField | null, m: DocMap, aspect: number): LiquifyField | null {
  if (!f || isEmptyField(f)) return null;
  const n = emptyField(aspect);
  for (let r = 0; r < n.rows; r++)
    for (let c = 0; c < n.cols; c++) {
      const [u, v] = m.inv(c / (n.cols - 1), r / (n.rows - 1));
      if (u < 0 || v < 0 || u > 1 || v > 1) continue;
      const [dx, dy] = sampleField(f, u, v);
      // the offset's end point, mapped the same way
      const [qu, qv] = m.pt(u + dx, v + dy);
      n.dx[r * n.cols + c] = qu - c / (n.cols - 1);
      n.dy[r * n.cols + c] = qv - r / (n.rows - 1);
    }
  return n;
}

/** Moves every edit by `m` and puts in the new base photo. One history step. */
async function swapBase(url: string, W: number, H: number, m: DocMap, label: string) {
  const layers = await Promise.all(studio.layers.map((l) => remapLayer(l, m)));
  const local = await Promise.all(
    studio.localAdjustments.map(async (a) => {
      const lin = a.linear ? [m.pt(a.linear.x0, a.linear.y0), m.pt(a.linear.x1, a.linear.y1)] : null;
      const c = a.radial ? m.pt(a.radial.cx, a.radial.cy) : null;
      return {
        ...a,
        linear: lin ? { x0: lin[0][0], y0: lin[0][1], x1: lin[1][0], y1: lin[1][1] } : undefined,
        radial:
          a.radial && c
            ? { ...a.radial, cx: c[0], cy: c[1], rx: a.radial.rx * m.sx, ry: a.radial.ry * m.sy }
            : undefined,
        strokes: a.strokes?.map((s) => ({
          ...s,
          size: s.size * m.short,
          points: pts(m, s.points),
          pressure: s.pressure ? [...s.pressure] : undefined,
        })),
        ai: a.ai ? { ...a.ai, maskUrl: await repad(a.ai.maskUrl, m) } : undefined,
        adj: { ...a.adj },
      };
    }),
  );
  const spots = studio.retouchSpots.map((s) => ({
    ...s,
    points: pts(m, s.points),
    radius: s.radius * m.short,
    dx: s.dx * m.sx,
    dy: s.dy * m.sy,
    pressure: s.pressure ? [...s.pressure] : undefined,
  }));
  const texts = studio.textLayers.map((t) => {
    const [x, y] = m.pt(t.x, t.y);
    return { ...t, x, y, width: t.width * m.sx, size: t.size * m.sy };
  });
  const tr = studio.transform;
  const cropped = tr.x > 1e-4 || tr.y > 1e-4 || tr.w < 1 - 1e-4 || tr.h < 1 - 1e-4;

  // the 16-bit RAW pixels no longer match the photo
  clearHiBitSource();
  studio.layers = layers;
  studio.localAdjustments = local;
  studio.retouchSpots = spots;
  studio.textLayers = texts;
  studio.liquify = remapLiquify(studio.liquify, m, W / Math.max(1, H));
  if (cropped && m.affine) studio.transform = { ...tr, ...box(m, { x: tr.x, y: tr.y, w: tr.w, h: tr.h }) };
  else if (cropped) studio.transform = { ...tr, x: 0, y: 0, w: 1, h: 1 };
  studio.guides = m.affine
    ? studio.guides
        .map((g) => ({ ...g, pos: g.axis === 'x' ? m.pt(g.pos, 0)[0] : m.pt(0, g.pos)[1] }))
        .filter((g) => g.pos >= 0 && g.pos <= 1)
    : [];
  // selections and detected objects belong to the old canvas
  studio.sceneObjects = [];
  studio.selectedObjectId = null;
  studio.uploadedImageUrl = url;
  studio.imageDimensions = { width: W, height: H };
  studio.pushSnapshot(label);
}

export type Anchor = [0 | 0.5 | 1, 0 | 0.5 | 1];

/**
 * Canvas Size: the photo at `anchor` inside a W×H canvas (bigger adds space in `fill`, or
 * see-through with null; smaller cuts the photo).
 */
export async function applyCanvasSize(W: number, H: number, anchor: Anchor, fill: string | null): Promise<boolean> {
  const url = studio.uploadedImageUrl;
  if (!url) return false;
  const ow = studio.imageDimensions.width;
  const oh = studio.imageDimensions.height;
  W = Math.max(1, Math.round(W));
  H = Math.max(1, Math.round(H));
  if (W === ow && H === oh) return false;
  const ox = Math.round((W - ow) * anchor[0]);
  const oy = Math.round((H - oh) * anchor[1]);
  const img = await loadImage(url);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  if (fill) {
    x.fillStyle = fill;
    x.fillRect(0, 0, W, H);
  }
  x.drawImage(img, ox, oy, ow, oh);
  const m = affineMap(ow / W, oh / H, ox / W, oy / H, Math.min(ow, oh) / Math.min(W, H));
  // a see-through edge needs PNG; otherwise keep a JPEG-sized file
  const out = fill ? c.toDataURL('image/jpeg', 0.95) : c.toDataURL('image/png');
  await swapBase(out, W, H, m, `Canvas Size ${W}×${H}`);
  return true;
}

/** Image Size: resamples the photo; edits stay put (shape strokes and corners keep their look). */
export async function applyImageSize(W: number, H: number): Promise<boolean> {
  const url = studio.uploadedImageUrl;
  if (!url) return false;
  const ow = studio.imageDimensions.width;
  const oh = studio.imageDimensions.height;
  W = Math.max(1, Math.round(W));
  H = Math.max(1, Math.round(H));
  if (W === ow && H === oh) return false;
  const img = await loadImage(url);
  // step down in halves for a clean result when shrinking a lot
  let src: CanvasImageSource = img;
  let sw = ow,
    sh = oh;
  while (sw / 2 >= W && sh / 2 >= H) {
    const t = document.createElement('canvas');
    t.width = Math.round(sw / 2);
    t.height = Math.round(sh / 2);
    const tx = t.getContext('2d')!;
    tx.imageSmoothingQuality = 'high';
    tx.drawImage(src, 0, 0, t.width, t.height);
    src = t;
    sw = t.width;
    sh = t.height;
  }
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, W, H);
  const png = url.startsWith('data:image/png');
  const out = png ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.95);
  const k = W / ow;
  // shapes are measured in photo pixels
  studio.layers = studio.layers.map((l) =>
    l.shape
      ? {
          ...l,
          shape: {
            ...l.shape,
            strokeWidth: l.shape.strokeWidth * k,
            radius: l.shape.radius != null ? l.shape.radius * k : undefined,
          },
        }
      : l,
  );
  await swapBase(out, W, H, affineMap(1, 1, 0, 0, 1), `Image Size ${W}×${H}`);
  return true;
}

// ---------------------------------------------------------------------------
// Perspective Crop
// ---------------------------------------------------------------------------

/** 3×3 inverse (row-major). */
function inv3(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h,
    B = -(d * i - f * g),
    C = d * h - e * g;
  const det = a * A + b * B + c * C || 1e-12;
  return [
    A / det,
    -(b * i - c * h) / det,
    (b * f - c * e) / det,
    B / det,
    (a * i - c * g) / det,
    -(a * f - c * d) / det,
    C / det,
    -(a * h - b * g) / det,
    (a * e - b * d) / det,
  ];
}
const apply3 = (H: number[], u: number, v: number): Pt => {
  const w = H[6] * u + H[7] * v + H[8];
  return [(H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w];
};

/** Output size for a quad (photo 0–1, TL TR BR BL): its longest top/bottom and left/right edges in pixels. */
export function perspectiveSize(q: Pt[], ow: number, oh: number): { W: number; H: number } {
  const d = (a: Pt, b: Pt) => Math.hypot((a[0] - b[0]) * ow, (a[1] - b[1]) * oh);
  return {
    W: Math.max(1, Math.round(Math.max(d(q[0], q[1]), d(q[3], q[2])))),
    H: Math.max(1, Math.round(Math.max(d(q[0], q[3]), d(q[1], q[2])))),
  };
}

/**
 * Perspective Crop: the quad (photo 0–1, corners TL TR BR BL) becomes the whole photo, squared up.
 * Edits move with it (layer images and masks are warped the same way).
 */
export async function applyPerspectiveCrop(q: Pt[]): Promise<boolean> {
  const url = studio.uploadedImageUrl;
  if (!url || q.length !== 4) return false;
  const ow = studio.imageDimensions.width;
  const oh = studio.imageDimensions.height;
  const { W, H } = perspectiveSize(q, ow, oh);
  if (W < 8 || H < 8) return false;
  const Hm = squareToQuad(q);
  const Hi = inv3(Hm);
  const wq = (Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) + Math.hypot(q[2][0] - q[3][0], q[2][1] - q[3][1])) / 2;
  const hq = (Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]) + Math.hypot(q[2][0] - q[1][0], q[2][1] - q[1][1])) / 2;
  const k = (W / Math.max(1, wq * ow) + H / Math.max(1, hq * oh)) / 2;
  const m: DocMap = {
    pt: (u, v) => apply3(Hi, u, v),
    inv: (u, v) => apply3(Hm, u, v),
    sx: 1 / Math.max(1e-6, wq),
    sy: 1 / Math.max(1e-6, hq),
    short: (Math.min(ow, oh) * k) / Math.min(W, H),
  };
  const img = await loadImage(url);
  const out = warpPixels(img, ow, oh, W, H, m);
  const png = url.startsWith('data:image/png');
  await swapBase(
    png ? out.toDataURL('image/png') : out.toDataURL('image/jpeg', 0.95),
    W,
    H,
    m,
    `Perspective Crop ${W}×${H}`,
  );
  return true;
}

/**
 * Layers from an ow×oh document, placed at 1:1 pixel size in the middle of a W×H document
 * (copying layers between open documents). Pixel layers and masks are re-padded / cropped to W×H.
 */
export async function placeLayersOnCanvas(
  layers: StudioLayer[],
  ow: number,
  oh: number,
  W: number,
  H: number,
): Promise<StudioLayer[]> {
  const ox = Math.round((W - ow) / 2);
  const oy = Math.round((H - oh) / 2);
  const m = affineMap(ow / W, oh / H, ox / W, oy / H, Math.min(ow, oh) / Math.min(W, H));
  return Promise.all(layers.map((l) => remapLayer(l, m)));
}
