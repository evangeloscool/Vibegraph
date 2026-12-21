import { invert3x3, arcCoordinate, type Placement } from './surfaceMotion';
/**
 * Text and graphics on a surface in the photo. The text is warped onto the surface's four corners,
 * bent along its folds, and takes on its shading and texture. All on this computer, and it can be
 * moved afterwards.
 */
import { validSurface } from '../util/geometry';
import { squareToQuad, type Pt } from '../layers/freeTransform';
import { defaultLayerTransform, studio } from '../studio.svelte';
const revisions = new WeakMap<object, number>();

export interface SurfaceQuad {
  tl: [number, number];
  tr: [number, number];
  br: [number, number];
  bl: [number, number];
}

interface SurfaceTextOptions extends Placement {
  text: string;
  quad: SurfaceQuad;
  color: string;
  font?: string;
  weight?: number;
  caps?: boolean;
  /** Pixel displacement strength from underlying surface normals (0..10). */
  displaceStrength?: number;
  /** 0..1: how strongly underlying surface shadows darken the text. */
  shadingTransfer?: number;
  /** Bend for bottles and other curved surfaces (-0.35 to 0.35). */
  curve?: number;
  /** A picture to use instead of text. */
  graphicImageUrl?: string;
  sourceImageUrl: string;
}

/** Blur of a brightness plane (two box passes, close to Gaussian). */
function blurLuma(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.max(1, Math.round(radius));
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const inv = 1 / (2 * r + 1);

  const horiz = (input: Float32Array, output: Float32Array) => {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = input[row] * (r + 1);
      for (let x = 1; x <= r; x++) sum += input[row + Math.min(w - 1, x)];
      for (let x = 0; x < w; x++) {
        output[row + x] = sum * inv;
        const addIdx = Math.min(w - 1, x + r + 1);
        const subIdx = Math.max(0, x - r);
        sum += input[row + addIdx] - input[row + subIdx];
      }
    }
  };

  const vert = (input: Float32Array, output: Float32Array) => {
    for (let x = 0; x < w; x++) {
      let sum = input[x] * (r + 1);
      for (let y = 1; y <= r; y++) sum += input[Math.min(h - 1, y) * w + x];
      for (let y = 0; y < h; y++) {
        output[y * w + x] = sum * inv;
        const addIdx = Math.min(h - 1, y + r + 1) * w + x;
        const subIdx = Math.max(0, y - r) * w + x;
        sum += input[addIdx] - input[subIdx];
      }
    }
  };

  horiz(src, tmp);
  vert(tmp, dst);
  horiz(dst, tmp);
  vert(tmp, dst);
  return dst;
}

/** Slope of the surface at (x, y). */
function sobelGrad(buf: Float32Array, w: number, x: number, y: number): [number, number] {
  const r0 = (y - 1) * w;
  const r1 = y * w;
  const r2 = (y + 1) * w;
  const gx =
    -buf[r0 + x - 1] + buf[r0 + x + 1] - 2 * buf[r1 + x - 1] + 2 * buf[r1 + x + 1] - buf[r2 + x - 1] + buf[r2 + x + 1];
  const gy = -buf[r0 + x - 1] - 2 * buf[r0 + x] - buf[r0 + x + 1] + buf[r2 + x - 1] + 2 * buf[r2 + x] + buf[r2 + x + 1];
  return [gx * 0.25, gy * 0.25];
}

/** The text at twice the size it is needed. */
function renderFlatTextBuffer(
  opts: SurfaceTextOptions,
  aspect: number,
): { w: number; h: number; data: Uint8ClampedArray } {
  const w = 2048;
  const h = Math.round(Math.min(2048, Math.max(128, w / aspect)));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const label = opts.caps ? opts.text.toUpperCase() : opts.text;
  const weight = opts.weight ?? 800;
  const font = opts.font ?? 'Inter, "Segoe UI", system-ui, sans-serif';

  let fontSize = Math.round(h * 0.78);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  while (fontSize > 48) {
    ctx.font = `${weight} ${fontSize}px ${font}`;
    const m = ctx.measureText(label);
    if (m.width <= w * 0.88) break;
    fontSize = Math.floor(fontSize * 0.88);
  }

  ctx.fillStyle = opts.color;
  ctx.fillText(label, w / 2, h / 2);
  return { w, h, data: ctx.getImageData(0, 0, w, h).data };
}

/** The warped text as a transparent PNG the size of the photo. */
export async function renderSurfaceTextLayer(opts: SurfaceTextOptions): Promise<{
  imageUrl: string;
  bounds: { x: number; y: number; w: number; h: number };
} | null> {
  const project = await prepareProjection(opts);
  if (!project) return null;
  const { canvas, bounds } = project(opts.offset);
  return { imageUrl: canvas.toDataURL('image/png'), bounds };
}

// Reuse the same source texture, illumination and perspective for the entire drag.
export async function prepareProjection(opts: SurfaceTextOptions, maxSide = 1400) {
  const img = new Image();
  img.src = opts.sourceImageUrl;
  await img.decode();

  const k = Math.min(1, maxSide / Math.max(1, img.naturalWidth, img.naturalHeight));
  const W = Math.max(128, Math.round(img.naturalWidth * k));
  const H = Math.max(128, Math.round(img.naturalHeight * k));

  const surfCanvas = document.createElement('canvas');
  surfCanvas.width = W;
  surfCanvas.height = H;
  const sctx = surfCanvas.getContext('2d', { willReadFrequently: true })!;
  sctx.drawImage(img, 0, 0, W, H);
  const surfRgba = sctx.getImageData(0, 0, W, H).data;

  // Brightness at three scales: texture, folds, overall shape
  const lumaRaw = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    lumaRaw[i] = (0.299 * surfRgba[o] + 0.587 * surfRgba[o + 1] + 0.114 * surfRgba[o + 2]) / 255;
  }
  const lumaMid = blurLuma(lumaRaw, W, H, 4);
  const lumaBroad = blurLuma(lumaRaw, W, H, 13);

  const quadPx: Pt[] = [
    [opts.quad.tl[0] * W, opts.quad.tl[1] * H],
    [opts.quad.tr[0] * W, opts.quad.tr[1] * H],
    [opts.quad.br[0] * W, opts.quad.br[1] * H],
    [opts.quad.bl[0] * W, opts.quad.bl[1] * H],
  ];

  const Hmat = squareToQuad(quadPx);
  const Hinv = invert3x3(Hmat);
  if (!Hinv) return null;

  const length = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const [tl, tr, br, bl] = quadPx;
  const aspect = (length(tl, tr) + length(bl, br)) / Math.max(1, length(tl, bl) + length(tr, br));
  const textBuf = opts.graphicImageUrl
    ? await (async () => {
        const gImg = new Image();
        gImg.src = opts.graphicImageUrl!;
        await gImg.decode();
        const gw = Math.min(1400, Math.max(256, gImg.naturalWidth));
        const gh = Math.min(1400, Math.max(256, gImg.naturalHeight));
        const gc = document.createElement('canvas');
        gc.width = gw;
        gc.height = gh;
        const gctx = gc.getContext('2d', { willReadFrequently: true })!;
        gctx.drawImage(gImg, 0, 0, gw, gh);
        return { w: gw, h: gh, data: gctx.getImageData(0, 0, gw, gh).data };
      })()
    : renderFlatTextBuffer(opts, aspect);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = W;
  outCanvas.height = H;
  const octx = outCanvas.getContext('2d')!;
  const outImg = octx.createImageData(W, H);
  const outData = outImg.data;

  const disp = Math.max(0, Math.min(10, opts.displaceStrength ?? 5.0));
  const shadeAmt = Math.max(0, Math.min(1, opts.shadingTransfer ?? 0.42));
  const pad = Math.ceil(disp * 2 + 8);
  const minX = Math.max(2, Math.floor(Math.min(quadPx[0][0], quadPx[1][0], quadPx[2][0], quadPx[3][0])) - pad);
  const maxX = Math.min(W - 3, Math.ceil(Math.max(quadPx[0][0], quadPx[1][0], quadPx[2][0], quadPx[3][0])) + pad);
  const minY = Math.max(2, Math.floor(Math.min(quadPx[0][1], quadPx[1][1], quadPx[2][1], quadPx[3][1])) - pad);
  const maxY = Math.min(H - 3, Math.ceil(Math.max(quadPx[0][1], quadPx[1][1], quadPx[2][1], quadPx[3][1])) + pad);

  let lumaSum = 0;
  let lumaCount = 0;
  for (let y = minY; y <= maxY; y += 2) {
    const row = y * W;
    for (let x = minX; x <= maxX; x += 2) {
      lumaSum += lumaBroad[row + x];
      lumaCount++;
    }
  }
  const meanLuma = lumaCount > 0 ? Math.max(0.15, lumaSum / lumaCount) : 0.5;

  const tw = textBuf.w;
  const th = textBuf.h;
  const td = textBuf.data;

  return (offset: Pt = [0, 0]) => {
    const [ox, oy] = offset;
    outData.fill(0);
    for (let y = minY; y <= maxY; y++) {
      const row = y * W;
      for (let x = minX; x <= maxX; x++) {
        const p = row + x;

        // Slope from the folds and the overall shape
        const [gxMid, gyMid] = sobelGrad(lumaMid, W, x, y);
        const [gxBroad, gyBroad] = sobelGrad(lumaBroad, W, x, y);
        const sx = x + (gxBroad * 9.5 + gxMid * 4.2) * disp;
        const sy = y + (gyBroad * 9.5 + gyMid * 4.2) * disp;

        const denom = Hinv[6] * sx + Hinv[7] * sy + Hinv[8];
        if (Math.abs(denom) < 1e-8) continue;
        const u = (Hinv[0] * sx + Hinv[1] * sy + Hinv[2]) / denom;
        let v = (Hinv[3] * sx + Hinv[4] * sy + Hinv[5]) / denom;
        if (opts.curve) {
          v -= opts.curve * 4 * u * (1 - u);
        }
        if (u < 0 || u > 1 || v < 0 || v > 1) continue;

        const inkU = arcCoordinate(u, opts.wrap) - ox;
        const inkV = v - oy;
        if (inkU < 0 || inkU > 1 || inkV < 0 || inkV > 1) continue;
        const fx = inkU * (tw - 1);
        const fy = inkV * (th - 1);
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const x1 = Math.min(tw - 1, x0 + 1);
        const y1 = Math.min(th - 1, y0 + 1);
        const tx = fx - x0;
        const ty = fy - y0;

        const i00 = (y0 * tw + x0) * 4;
        const i10 = (y0 * tw + x1) * 4;
        const i01 = (y1 * tw + x0) * 4;
        const i11 = (y1 * tw + x1) * 4;

        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;

        let a = td[i00 + 3] * w00 + td[i10 + 3] * w10 + td[i01 + 3] * w01 + td[i11 + 3] * w11;
        if (a < 2) continue;

        // Interpolate premultiplied colours so transparent texels cannot darken edges.
        const k00 = (td[i00 + 3] * w00) / a,
          k10 = (td[i10 + 3] * w10) / a;
        const k01 = (td[i01 + 3] * w01) / a,
          k11 = (td[i11 + 3] * w11) / a;
        let r = td[i00] * k00 + td[i10] * k10 + td[i01] * k01 + td[i11] * k11;
        let g = td[i00 + 1] * k00 + td[i10 + 1] * k10 + td[i01 + 1] * k01 + td[i11 + 1] * k11;
        let b = td[i00 + 2] * k00 + td[i10 + 2] * k10 + td[i01 + 2] * k01 + td[i11 + 2] * k11;

        const rawL = lumaRaw[p];
        const broadL = lumaBroad[p];

        // The surface's shadows darken the ink
        const relShade = Math.max(0.45, Math.min(1.32, broadL / meanLuma));
        const mul = 1 - shadeAmt + shadeAmt * relShade;

        // Its texture shows through
        const microDetail = (rawL - broadL) * 145;

        // Bright reflections lie on top of the ink
        const specLift = Math.max(0, rawL - Math.max(0.8, broadL)) * 100;

        r = Math.max(0, Math.min(255, r * mul + microDetail + specLift));
        g = Math.max(0, Math.min(255, g * mul + microDetail + specLift));
        b = Math.max(0, Math.min(255, b * mul + microDetail + specLift));

        // Deep seams and glints break through
        let blendIf = 1;
        if (rawL < 0.14) blendIf *= Math.max(0.35, rawL / 0.14);
        if (rawL > 0.9) blendIf *= Math.max(0.65, 1 - Math.max(0, rawL - broadL) * 2);
        a *= blendIf;

        const oo = p * 4;
        outData[oo] = r;
        outData[oo + 1] = g;
        outData[oo + 2] = b;
        outData[oo + 3] = a;
      }
    }

    octx.putImageData(outImg, 0, 0);
    return {
      canvas: outCanvas,
      bounds: {
        x: minX / W,
        y: minY / H,
        w: Math.max(0.02, (maxX - minX) / W),
        h: Math.max(0.02, (maxY - minY) / H),
      },
    };
  };
}

/** Redraws the text after its layer or corners were moved. */
export async function reapplySurfaceTextLayer(
  layerId: string,
  overrideQuad?: SurfaceQuad,
  placement: Placement = {},
): Promise<void> {
  const layer = studio.layers.find((l) => l.id === layerId);
  const st = layer?.surfaceText;
  if (!layer || !st || !studio.uploadedImageUrl) return;

  let q: SurfaceQuad = overrideQuad ?? st.quad;
  const t = layer.transform;
  if (!overrideQuad && t && (t.x !== 0 || t.y !== 0 || t.scaleX !== 1 || t.scaleY !== 1 || t.rotation !== 0)) {
    const cx = (q.tl[0] + q.tr[0] + q.br[0] + q.bl[0]) / 4;
    const cy = (q.tl[1] + q.tr[1] + q.br[1] + q.bl[1]) / 4;
    const aspect = studio.imageDimensions.width / Math.max(1, studio.imageDimensions.height);
    const rad = (t.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const mapPt = ([u, v]: [number, number]): [number, number] => {
      const dx = (u - cx) * aspect * t.scaleX;
      const dy = (v - cy) * t.scaleY;
      const rx = dx * cos - dy * sin;
      const ry = dx * sin + dy * cos;
      return [
        Math.max(0.005, Math.min(0.995, cx + t.x + rx / aspect)),
        Math.max(0.005, Math.min(0.995, cy + t.y + ry)),
      ];
    };
    q = { tl: mapPt(q.tl), tr: mapPt(q.tr), br: mapPt(q.br), bl: mapPt(q.bl) };
  }

  if (!validSurface(q)) {
    studio.showToast('Keep the four corners apart and inside the photo', 'info', 2200);
    return;
  }
  const revision = (revisions.get(layer) ?? 0) + 1;
  revisions.set(layer, revision);
  const photo = studio.uploadedImageUrl;
  studio.projectionJobs++;
  try {
    const rendered = await renderSurfaceTextLayer({
      offset: st.offset,
      wrap: st.wrap,
      ...placement,
      text: st.text,
      quad: q,
      color: st.color,
      font: st.font,
      weight: st.weight,
      caps: st.caps,
      displaceStrength: st.displaceStrength,
      shadingTransfer: 0.42,
      curve: st.curve,
      graphicImageUrl: st.graphicImageUrl,
      sourceImageUrl: studio.uploadedImageUrl,
    });
    if (
      !rendered ||
      revisions.get(layer) !== revision ||
      photo !== studio.uploadedImageUrl ||
      !studio.layers.includes(layer)
    )
      return;

    studio.updateLayer(layerId, {
      imageUrl: rendered.imageUrl,
      bounds: rendered.bounds,
      transform: defaultLayerTransform(),
      surfaceText: { ...st, ...placement, quad: q },
    });
    studio.pushSnapshot(`Adapt "${st.text}" to surface`);
  } finally {
    studio.projectionJobs--;
  }
}
