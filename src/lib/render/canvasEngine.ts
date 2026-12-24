import { applyPortrait, hasPortrait } from '../retouch/portrait';
import { hexToRgb } from '../effects/_shared/kit';
import { gpuColorPass } from './gpuColorPass';
import { brightnessAt, repaint } from './repaint';
import { warpedLayer } from '../layers/freeTransform';
import type { HiBitInput } from './hiBitSource';
import type {
  Adjustments,
  ColorWheelsState,
  CropTransformState,
  CurvePoint,
  CurvesState,
  HistogramData,
  HslBandKey,
  HslMixerState,
  LayerTransform,
  PortraitBokehState,
} from '../studio.svelte';
import type { SceneObject } from '../selection/sceneObjects';
import { getDecodedMaskForObject, type DecodedMask } from '../selection/maskOverlay';
import { tiltedRegion } from '../grab/tiltWarp';
import { SOLID_PAD, solidView } from '../object3d/solidView';
import type { Relief } from '../object3d/relief';

export const STAGE_W = 960;
export const STAGE_H = 640;

export function drawBackdropLayer(
  ctx: CanvasRenderingContext2D,
  backdropId: string,
  W = ctx.canvas.width || STAGE_W,
  H = ctx.canvas.height || STAGE_H,
) {
  if (backdropId === 'studio') {
    const g = ctx.createRadialGradient(W * 0.5, H * 0.35, 40, W * 0.5, H * 0.5, W * 0.72);
    g.addColorStop(0, '#f3efe8');
    g.addColorStop(0.55, '#d6cfc4');
    g.addColorStop(1, '#9c9387');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    ctx.fillRect(0, H * 0.68, W, H * 0.32);
    return;
  }

  if (backdropId === 'marble') {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#e8e2d9');
    g.addColorStop(0.5, '#f6f2ec');
    g.addColorStop(1, '#cfc5b8');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.fillStyle = 'rgba(255, 240, 210, 0.34)';
    ctx.beginPath();
    ctx.moveTo(W * 0.15, 0);
    ctx.lineTo(W * 0.55, 0);
    ctx.lineTo(W * 0.85, H);
    ctx.lineTo(W * 0.45, H);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(120, 108, 96, 0.18)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.moveTo(0, H * (0.68 + i * 0.06));
      ctx.bezierCurveTo(W * 0.3, H * (0.62 + i * 0.05), W * 0.7, H * (0.76 + i * 0.03), W, H * (0.66 + i * 0.05));
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (backdropId === 'tokyo') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0b1026');
    g.addColorStop(0.6, '#1c1638');
    g.addColorStop(1, '#0d0c18');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    const orbs: [number, number, number, string][] = [
      [140, 150, 48, 'rgba(255, 72, 130, 0.34)'],
      [260, 210, 32, 'rgba(56, 200, 255, 0.30)'],
      [780, 170, 56, 'rgba(255, 185, 65, 0.30)'],
      [690, 290, 36, 'rgba(255, 80, 120, 0.28)'],
      [840, 320, 42, 'rgba(70, 220, 255, 0.25)'],
      [190, 340, 28, 'rgba(255, 200, 90, 0.25)'],
    ];
    for (const [x, y, r, col] of orbs) {
      const og = ctx.createRadialGradient(x, y, 2, x, y, r);
      og.addColorStop(0, col);
      og.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = og;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(10, 10, 20, 0.65)';
    ctx.fillRect(0, H * 0.7, W, H * 0.3);
    return;
  }

  if (backdropId === 'plaster') {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#c99374');
    g.addColorStop(0.55, '#b87d5e');
    g.addColorStop(1, '#8c5a42');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(55, 28, 16, 0.16)';
    ctx.beginPath();
    ctx.arc(W * 0.5, H * 0.42, 230, Math.PI, 0);
    ctx.lineTo(W * 0.5 + 230, H);
    ctx.lineTo(W * 0.5 - 230, H);
    ctx.closePath();
    ctx.fill();
    return;
  }

  ctx.fillStyle = '#0f0f12';
  ctx.fillRect(0, 0, W, H);
}

/** Draws one layer, with its mask and transform. */
export function compositeStudioLayer(
  ctx: CanvasRenderingContext2D,
  layerImg: HTMLImageElement | HTMLCanvasElement,
  maskImg: HTMLImageElement | null,
  rect: { x: number; y: number; w: number; h: number },
  opacityPct: number,
  blendMode: GlobalCompositeOperation,
  transform?: LayerTransform,
  bounds?: { x: number; y: number; w: number; h: number },
  extra?: { shadow?: boolean; key?: string; relief?: Relief | null },
) {
  if (opacityPct <= 0) return;

  let drawSource: CanvasImageSource = layerImg;
  if (maskImg) {
    const tw = Math.max(1, Math.round(rect.w));
    const th = Math.max(1, Math.round(rect.h));
    const scratch = document.createElement('canvas');
    scratch.width = tw;
    scratch.height = th;
    const sctx = scratch.getContext('2d')!;
    sctx.drawImage(layerImg, 0, 0, tw, th);
    sctx.globalCompositeOperation = 'destination-in';
    sctx.drawImage(maskImg, 0, 0, tw, th);
    drawSource = scratch;
  }

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, opacityPct / 100));
  ctx.globalCompositeOperation = blendMode;

  if (transform?.mesh) {
    // Free Transform distort / perspective / warp (layers/freeTransform.ts)
    const warped = warpedLayer(
      drawSource as HTMLImageElement | HTMLCanvasElement,
      bounds ?? { x: 0, y: 0, w: 1, h: 1 },
      transform.mesh,
      rect,
      extra?.key ?? 'layer',
    );
    if (extra?.shadow) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.3)';
      ctx.shadowBlur = Math.max(2, rect.w * 0.012);
      ctx.shadowOffsetY = Math.max(1, rect.h * 0.005);
    }
    ctx.drawImage(warped, rect.x, rect.y, rect.w, rect.h);
    ctx.restore();
    return;
  }

  const hasTransform =
    transform &&
    (Math.abs(transform.x) > 1e-4 ||
      Math.abs(transform.y) > 1e-4 ||
      Math.abs(transform.scaleX - 1) > 1e-4 ||
      Math.abs(transform.scaleY - 1) > 1e-4 ||
      Math.abs(transform.rotation) > 0.05 ||
      transform.flipH ||
      transform.flipV ||
      Math.abs(transform.skewX ?? 0) > 0.05 ||
      Math.abs(transform.skewY ?? 0) > 0.05 ||
      Math.abs(transform.tiltX ?? 0) > 0.4 ||
      Math.abs(transform.tiltY ?? 0) > 0.4);

  if (extra?.shadow) {
    // Soft contact shadow under grabbed objects
    ctx.shadowColor = 'rgba(0, 0, 0, 0.3)';
    ctx.shadowBlur = Math.max(2, rect.w * 0.012);
    ctx.shadowOffsetY = Math.max(1, rect.h * 0.005);
  }

  if (hasTransform && transform) {
    const bx = bounds ? bounds.x + bounds.w * 0.5 : 0.5;
    const by = bounds ? bounds.y + bounds.h * 0.5 : 0.5;
    const pivotX = rect.x + bx * rect.w;
    const pivotY = rect.y + by * rect.h;
    ctx.translate(pivotX + transform.x * rect.w, pivotY + transform.y * rect.h);
    ctx.rotate((transform.rotation * Math.PI) / 180);
    if (transform.skewX || transform.skewY) {
      ctx.transform(
        1,
        Math.tan(((transform.skewY ?? 0) * Math.PI) / 180),
        Math.tan(((transform.skewX ?? 0) * Math.PI) / 180),
        1,
        0,
        0,
      );
    }
    ctx.scale((transform.flipH ? -1 : 1) * transform.scaleX, (transform.flipV ? -1 : 1) * transform.scaleY);
    const tilted = Math.abs(transform.tiltX ?? 0) > 0.4 || Math.abs(transform.tiltY ?? 0) > 0.4;
    if (tilted && bounds && 'width' in drawSource) {
      // Turn only the object's own region in perspective (cheap and cached)
      const src = drawSource as HTMLImageElement | HTMLCanvasElement;
      const sw = (src as HTMLImageElement).naturalWidth || src.width;
      const sh = (src as HTMLImageElement).naturalHeight || src.height;
      if (extra?.relief) {
        const box = {
          x: bounds.x * sw,
          y: bounds.y * sh,
          w: Math.max(2, bounds.w * sw),
          h: Math.max(2, bounds.h * sh),
        };
        const detail = (rect.w / sw) * Math.max(Math.abs(transform.scaleX), Math.abs(transform.scaleY));
        const solid = solidView(
          src,
          extra.key ?? 'layer',
          box,
          extra.relief,
          Math.round(transform.tiltY ?? 0),
          Math.round(transform.tiltX ?? 0),
          detail,
        );
        if (solid) {
          const w = bounds.w * rect.w * (1 + SOLID_PAD * 2),
            h = bounds.h * rect.h * (1 + SOLID_PAD * 2);
          ctx.drawImage(solid, -w / 2, -h / 2, w, h);
          ctx.restore();
          return;
        }
      }
      const m = 0.04;
      const bx0 = Math.max(0, bounds.x - m);
      const by0 = Math.max(0, bounds.y - m);
      const bx1 = Math.min(1, bounds.x + bounds.w + m);
      const by1 = Math.min(1, bounds.y + bounds.h + m);
      const region = {
        x: Math.round(bx0 * sw),
        y: Math.round(by0 * sh),
        w: Math.max(2, Math.round((bx1 - bx0) * sw)),
        h: Math.max(2, Math.round((by1 - by0) * sh)),
      };
      const warped = tiltedRegion(
        src,
        extra?.key ?? 'layer',
        region,
        Math.round(transform.tiltY ?? 0),
        Math.round(transform.tiltX ?? 0),
      );
      ctx.drawImage(
        warped,
        rect.x + bx0 * rect.w - pivotX,
        rect.y + by0 * rect.h - pivotY,
        (bx1 - bx0) * rect.w,
        (by1 - by0) * rect.h,
      );
    } else {
      ctx.drawImage(drawSource, rect.x - pivotX, rect.y - pivotY, rect.w, rect.h);
    }
  } else {
    ctx.drawImage(drawSource, rect.x, rect.y, rect.w, rect.h);
  }
  ctx.restore();
}

/** Blurs everything outside the subject's mask. */
export function applyPortraitBokeh(
  ctx: CanvasRenderingContext2D,
  bokeh: PortraitBokehState,
  sceneObjects: SceneObject[],
  maskLookup: (obj: SceneObject) => DecodedMask | undefined = (o) => getDecodedMaskForObject(o),
  contentRect?: { x: number; y: number; w: number; h: number },
) {
  if (!bokeh.enabled || bokeh.blurPx <= 0.2) return;
  const target =
    (bokeh.subjectObjectId ? sceneObjects.find((o) => o.id === bokeh.subjectObjectId && !o.localEdit.removed) : null) ??
    sceneObjects.find((o) => !o.localEdit.removed && Boolean(o.maskDataUrl));
  if (!target) return;
  const decoded = maskLookup(target);
  if (!decoded) return;

  const W = ctx.canvas.width || STAGE_W;
  const H = ctx.canvas.height || STAGE_H;
  const blurScale = W / STAGE_W;

  const sharp = document.createElement('canvas');
  sharp.width = W;
  sharp.height = H;
  sharp.getContext('2d')!.drawImage(ctx.canvas, 0, 0);

  ctx.save();
  ctx.filter = `blur(${(bokeh.blurPx * blurScale).toFixed(1)}px)`;
  ctx.drawImage(sharp, 0, 0);
  ctx.filter = 'none';
  ctx.restore();

  const x = contentRect ? ((target.box.x - contentRect.x) / Math.max(1e-4, contentRect.w)) * W : target.box.x * W;
  const y = contentRect ? ((target.box.y - contentRect.y) / Math.max(1e-4, contentRect.h)) * H : target.box.y * H;
  const w = contentRect ? (target.box.w / Math.max(1e-4, contentRect.w)) * W : target.box.w * W;
  const h = contentRect ? (target.box.h / Math.max(1e-4, contentRect.h)) * H : target.box.h * H;

  const fg = document.createElement('canvas');
  fg.width = W;
  fg.height = H;
  const fctx = fg.getContext('2d')!;
  fctx.drawImage(sharp, 0, 0);
  fctx.globalCompositeOperation = 'destination-in';
  fctx.drawImage(decoded.binaryCanvas, x, y, w, h);

  ctx.drawImage(fg, 0, 0);
}

/** True when any object has a local edit (tint, removal, blur, effects…). */
export const hasActiveObjectEdits = (objects: SceneObject[]) => objects.some(hasLocalEdit);

function hasLocalEdit({ localEdit: e }: SceneObject): boolean {
  return (
    e.removed ||
    e.tintHex !== null ||
    e.hue !== 0 ||
    hasPortrait(e) ||
    e.brightness !== 0 ||
    e.saturation !== 0 ||
    e.blur > 0 ||
    e.opacity < 100 ||
    (e.fxShadowOpacity ?? 0) > 0 ||
    (e.fxGlowStrength ?? 0) > 0 ||
    (e.fxStrokeWidth ?? 0) > 0
  );
}

/** How bright the lit parts of an area are (0..1). `mask` covers the area x, y, w, h of `src`. */
function litBrightness(
  src: HTMLCanvasElement,
  mask: HTMLCanvasElement | null,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  // A small copy is enough, and gives the preview and the full-size export the same answer
  const k = Math.min(1, 160 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const cx = c.getContext('2d', { willReadFrequently: true })!;
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
  if (mask) {
    cx.globalCompositeOperation = 'destination-in';
    cx.drawImage(mask, 0, 0, c.width, c.height);
  }
  return brightnessAt(cx.getImageData(0, 0, c.width, c.height).data, 0.8);
}

/**
 * Paints the area in a new colour. What was there decides only how the light falls on it: its lit
 * parts become the colour itself, darker parts its shades, and highlights go towards white. So dark
 * blue wood can become bright yellow, and white cloth dark red.
 */
function applyObjectTint(
  ctx: CanvasRenderingContext2D,
  color: string,
  strength: number,
  x: number,
  y: number,
  w: number,
  h: number,
  lit: number,
) {
  const left = Math.max(0, Math.floor(x)),
    top = Math.max(0, Math.floor(y));
  const width = Math.min(ctx.canvas.width, Math.ceil(x + w)) - left;
  const height = Math.min(ctx.canvas.height, Math.ceil(y + h)) - top;
  if (width <= 0 || height <= 0) return;
  const img = ctx.getImageData(left, top, width, height);
  repaint(img.data, hexToRgb(color), Math.min(1, strength / 100), lit);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  c.getContext('2d')!.putImageData(img, 0, 0);
  // Drawn, not put back, so that a clip on `ctx` still counts
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.drawImage(c, left, top);
  ctx.restore();
}

/** Draws each object's own edits and effects (shadow, glow, outline) inside its mask, at any canvas size. */
export function applyObjectLocalEdits(
  ctx: CanvasRenderingContext2D,
  sceneObjects: SceneObject[],
  maskLookup: (obj: SceneObject) => DecodedMask | undefined = (o) => getDecodedMaskForObject(o),
  contentRect?: { x: number; y: number; w: number; h: number },
) {
  const active = sceneObjects.filter(hasLocalEdit);
  if (active.length === 0) return;

  const W = ctx.canvas.width || STAGE_W;
  const H = ctx.canvas.height || STAGE_H;
  const blurScale = W / STAGE_W;

  const snap = document.createElement('canvas');
  snap.width = W;
  snap.height = H;
  snap.getContext('2d')!.drawImage(ctx.canvas, 0, 0);

  const layerCanvas = document.createElement('canvas');
  layerCanvas.width = W;
  layerCanvas.height = H;
  const lctx = layerCanvas.getContext('2d')!;

  const mapBox = (b: { x: number; y: number; w: number; h: number }) => {
    if (!contentRect) {
      return { x: b.x * W, y: b.y * H, w: b.w * W, h: b.h * H };
    }
    return {
      x: ((b.x - contentRect.x) / Math.max(1e-4, contentRect.w)) * W,
      y: ((b.y - contentRect.y) / Math.max(1e-4, contentRect.h)) * H,
      w: (b.w / Math.max(1e-4, contentRect.w)) * W,
      h: (b.h / Math.max(1e-4, contentRect.h)) * H,
    };
  };

  for (const [index, obj] of active.entries()) {
    // Later masks must preserve earlier edits where their silhouettes overlap.
    if (index > 0) {
      const current = snap.getContext('2d')!;
      current.clearRect(0, 0, W, H);
      current.drawImage(ctx.canvas, 0, 0);
    }
    const e = obj.localEdit;
    const { x, y, w, h } = mapBox(obj.box);
    const decoded = maskLookup(obj);

    if (decoded) {
      // Shadow, glow and outline go behind the object
      if (!e.removed) {
        const shOp = e.fxShadowOpacity ?? 0;
        const shBlur = Math.max(1, (e.fxShadowBlur ?? 18) * blurScale);
        const shOffY = (e.fxShadowOffsetY ?? 10) * blurScale;
        if (shOp > 0) {
          ctx.save();
          ctx.globalAlpha = Math.min(1, shOp / 100);
          ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
          ctx.shadowBlur = shBlur;
          ctx.shadowOffsetX = W * 2;
          ctx.shadowOffsetY = shOffY;
          // Drawn off the canvas, so only its shadow shows
          ctx.drawImage(decoded.binaryCanvas, x - W * 2, y, w, h);
          ctx.restore();
        }

        const glowStr = e.fxGlowStrength ?? 0;
        if (glowStr > 0) {
          const glowBlur = Math.max(2, (e.fxGlowBlur ?? 18) * blurScale);
          const glowCol = e.fxGlowColor ?? '#38bdf8';
          ctx.save();
          ctx.globalAlpha = Math.min(1, glowStr / 100);
          ctx.shadowColor = glowCol;
          ctx.shadowBlur = glowBlur;
          ctx.shadowOffsetX = W * 2;
          ctx.shadowOffsetY = 0;
          ctx.drawImage(decoded.binaryCanvas, x - W * 2, y, w, h);
          ctx.drawImage(decoded.binaryCanvas, x - W * 2, y, w, h);
          ctx.restore();
        }

        const strokeW = (e.fxStrokeWidth ?? 0) * blurScale;
        if (strokeW > 0.3) {
          const strokeCol = e.fxStrokeColor ?? '#ffffff';
          const pad = Math.ceil(strokeW + 4);
          const sc = document.createElement('canvas');
          sc.width = Math.max(4, Math.ceil(w + pad * 2));
          sc.height = Math.max(4, Math.ceil(h + pad * 2));
          const sctx = sc.getContext('2d')!;
          // The silhouette stamped all round makes the outline
          const steps = 16;
          for (let k = 0; k < steps; k++) {
            const ang = (k / steps) * Math.PI * 2;
            sctx.drawImage(decoded.binaryCanvas, pad + Math.cos(ang) * strokeW, pad + Math.sin(ang) * strokeW, w, h);
          }
          sctx.globalCompositeOperation = 'source-in';
          sctx.fillStyle = strokeCol;
          sctx.fillRect(0, 0, sc.width, sc.height);
          ctx.drawImage(sc, x - pad, y - pad);
        }
      }

      lctx.clearRect(0, 0, W, H);
      lctx.save();

      if (e.removed) {
        const pad = Math.round(32 * blurScale);
        lctx.filter = `blur(${Math.round(26 * blurScale)}px)`;
        lctx.drawImage(
          snap,
          Math.max(0, x - pad),
          Math.max(0, y - pad),
          Math.min(W, w + pad * 2),
          Math.min(H, h + pad * 2),
          x - 10 * blurScale,
          y - 10 * blurScale,
          w + 20 * blurScale,
          h + 20 * blurScale,
        );
        lctx.filter = 'none';
      } else {
        const filters: string[] = [];
        if (e.brightness !== 0) filters.push(`brightness(${Math.max(20, 100 + e.brightness)}%)`);
        if (e.saturation !== 0) filters.push(`saturate(${Math.max(0, 100 + e.saturation)}%)`);
        if (e.hue !== 0) filters.push(`hue-rotate(${e.hue}deg)`);
        if (e.blur > 0) filters.push(`blur(${(e.blur * blurScale).toFixed(1)}px)`);

        if (filters.length > 0) {
          lctx.filter = filters.join(' ');
          lctx.drawImage(snap, 0, 0);
          lctx.filter = 'none';
        } else {
          lctx.drawImage(snap, 0, 0);
        }

        if (e.tintHex && e.tintStrength > 0) {
          const lit = litBrightness(snap, decoded.binaryCanvas, x, y, w, h);
          applyObjectTint(lctx, e.tintHex, e.tintStrength, x, y, w, h, lit);
        }
      }

      if (!e.removed && hasPortrait(e)) {
        const left = Math.max(0, Math.floor(x)),
          top = Math.max(0, Math.floor(y));
        const width = Math.min(W, Math.ceil(x + w)) - left;
        const height = Math.min(H, Math.ceil(y + h)) - top;
        if (width > 0 && height > 0) {
          const pixels = lctx.getImageData(left, top, width, height);
          applyPortrait(pixels, e, blurScale);
          lctx.putImageData(pixels, left, top);
        }
      }
      lctx.globalCompositeOperation = 'destination-in';
      lctx.drawImage(decoded.binaryCanvas, x, y, w, h);
      lctx.restore();

      ctx.drawImage(layerCanvas, 0, 0);
      continue;
    }

    // A missing silhouette must never turn a portrait edit into a rectangular patch.
    if (hasPortrait(e)) continue;
    // The mask has not loaded yet: use the box
    ctx.save();
    ctx.beginPath();
    if (obj.shape === 'ellipse') {
      ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    } else if (obj.shape === 'rounded') {
      ctx.roundRect(x, y, w, h, 20 * blurScale);
    } else {
      ctx.rect(x, y, w, h);
    }
    if (obj.excludeBox) {
      const ex = mapBox(obj.excludeBox);
      ctx.rect(ex.x, ex.y, ex.w, ex.h);
    }
    ctx.clip('evenodd');

    if (e.removed) {
      const pad = Math.round(32 * blurScale);
      ctx.filter = `blur(${Math.round(26 * blurScale)}px)`;
      ctx.drawImage(
        snap,
        Math.max(0, x - pad),
        Math.max(0, y - pad),
        Math.min(W, w + pad * 2),
        Math.min(H, h + pad * 2),
        x - 10 * blurScale,
        y - 10 * blurScale,
        w + 20 * blurScale,
        h + 20 * blurScale,
      );
      ctx.filter = 'none';
      ctx.restore();
      continue;
    }

    const filters: string[] = [];
    if (e.brightness !== 0) filters.push(`brightness(${Math.max(20, 100 + e.brightness)}%)`);
    if (e.saturation !== 0) filters.push(`saturate(${Math.max(0, 100 + e.saturation)}%)`);
    if (e.hue !== 0) filters.push(`hue-rotate(${e.hue}deg)`);
    if (e.blur > 0) filters.push(`blur(${(e.blur * blurScale).toFixed(1)}px)`);

    if (filters.length > 0) {
      ctx.filter = filters.join(' ');
      ctx.drawImage(snap, 0, 0);
      ctx.filter = 'none';
    }

    if (e.tintHex && e.tintStrength > 0) {
      applyObjectTint(ctx, e.tintHex, e.tintStrength, x, y, w, h, litBrightness(snap, null, x, y, w, h));
    }

    ctx.restore();
  }
}

/** Black and white PNG of an object's mask, for image models. */
export function buildObjectBinaryMask(
  obj: SceneObject,
  decoded: DecodedMask | undefined = getDecodedMaskForObject(obj),
  contentRect: { x: number; y: number; w: number; h: number } = { x: 0, y: 0, w: 1, h: 1 },
): string {
  const full = document.createElement('canvas');
  full.width = STAGE_W;
  full.height = STAGE_H;
  const fctx = full.getContext('2d')!;
  fctx.fillStyle = '#000000';
  fctx.fillRect(0, 0, STAGE_W, STAGE_H);

  const x = obj.box.x * STAGE_W;
  const y = obj.box.y * STAGE_H;
  const w = obj.box.w * STAGE_W;
  const h = obj.box.h * STAGE_H;

  if (decoded) {
    fctx.drawImage(decoded.binaryCanvas, x, y, w, h);
  } else {
    fctx.fillStyle = '#ffffff';
    fctx.beginPath();
    if (obj.shape === 'ellipse') {
      fctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    } else if (obj.shape === 'rounded') {
      fctx.roundRect(x, y, w, h, 18);
    } else {
      fctx.rect(x, y, w, h);
    }
    fctx.fill();

    if (obj.excludeBox) {
      fctx.fillStyle = '#000000';
      fctx.fillRect(
        obj.excludeBox.x * STAGE_W,
        obj.excludeBox.y * STAGE_H,
        obj.excludeBox.w * STAGE_W,
        obj.excludeBox.h * STAGE_H,
      );
    }
  }

  const sx = Math.round(contentRect.x * STAGE_W);
  const sy = Math.round(contentRect.y * STAGE_H);
  const sw = Math.max(16, Math.round(contentRect.w * STAGE_W));
  const sh = Math.max(16, Math.round(contentRect.h * STAGE_H));
  if (sx === 0 && sy === 0 && sw === STAGE_W && sh === STAGE_H) {
    return full.toDataURL('image/png');
  }
  const cropped = document.createElement('canvas');
  cropped.width = sw;
  cropped.height = sh;
  cropped.getContext('2d')!.drawImage(full, sx, sy, sw, sh, 0, 0, sw, sh);
  return cropped.toDataURL('image/png');
}

export function computeFittedRect(imgW: number, imgH: number) {
  const scale = Math.min(STAGE_W / Math.max(1, imgW), STAGE_H / Math.max(1, imgH));
  const dw = imgW * scale;
  const dh = imgH * scale;
  const dx = (STAGE_W - dw) / 2;
  const dy = (STAGE_H - dh) / 2;
  return {
    dx,
    dy,
    dw,
    dh,
    norm: {
      x: dx / STAGE_W,
      y: dy / STAGE_H,
      w: dw / STAGE_W,
      h: dh / STAGE_H,
    },
  };
}

export function buildCurveLut(points: CurvePoint[]): Uint8Array {
  const lut = new Uint8Array(256);
  const pts = [...points].filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)).sort((a, b) => a.x - b.x);

  if (pts.length < 2) {
    for (let i = 0; i < 256; i++) lut[i] = i;
    return lut;
  }

  // Fritsch-Carlson monotone cubic interpolation
  const n = pts.length;
  const d: number[] = new Array(n - 1);
  const m: number[] = new Array(n);

  for (let i = 0; i < n - 1; i++) {
    const dx = Math.max(1e-5, pts[i + 1].x - pts[i].x);
    d[i] = (pts[i + 1].y - pts[i].y) / dx;
  }
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) * 0.5;
  }

  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(d[i]) < 1e-6) {
      m[i] = 0;
      m[i + 1] = 0;
    } else {
      const a = m[i] / d[i];
      const b = m[i + 1] / d[i];
      const h = Math.hypot(a, b);
      if (h > 3) {
        const t = 3 / h;
        m[i] = t * a * d[i];
        m[i + 1] = t * b * d[i];
      }
    }
  }

  for (let k = 0; k < 256; k++) {
    const x = k / 255;
    let y: number;
    if (x <= pts[0].x) {
      y = pts[0].y;
    } else if (x >= pts[n - 1].x) {
      y = pts[n - 1].y;
    } else {
      let seg = 0;
      while (seg < n - 2 && x > pts[seg + 1].x) seg++;
      const x0 = pts[seg].x;
      const x1 = pts[seg + 1].x;
      const h = Math.max(1e-5, x1 - x0);
      const t = (x - x0) / h;
      const t2 = t * t;
      const t3 = t2 * t;
      y =
        (2 * t3 - 3 * t2 + 1) * pts[seg].y +
        (t3 - 2 * t2 + t) * h * m[seg] +
        (-2 * t3 + 3 * t2) * pts[seg + 1].y +
        (t3 - t2) * h * m[seg + 1];
    }
    lut[k] = Math.max(0, Math.min(255, Math.round(y * 255)));
  }
  return lut;
}

function isIdentityCurve(pts: CurvePoint[]): boolean {
  return (
    pts.length === 2 &&
    Math.abs(pts[0].x) < 0.001 &&
    Math.abs(pts[0].y) < 0.001 &&
    Math.abs(pts[1].x - 1) < 0.001 &&
    Math.abs(pts[1].y - 1) < 0.001
  );
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

// Weight of each colour range by hue, in degrees
const HSL_BAND_SPEC: { key: HslBandKey; center: number; width: number }[] = [
  { key: 'red', center: 0, width: 32 },
  { key: 'orange', center: 30, width: 28 },
  { key: 'yellow', center: 60, width: 32 },
  { key: 'green', center: 125, width: 55 },
  { key: 'blue', center: 215, width: 55 },
  { key: 'purple', center: 290, width: 48 },
];

function isHslMixerActive(mixer?: HslMixerState): boolean {
  if (!mixer) return false;
  for (const { key } of HSL_BAND_SPEC) {
    const b = mixer[key];
    if (b && (b.hue !== 0 || b.sat !== 0 || b.lum !== 0)) return true;
  }
  return false;
}

function buildHslRangeLuts(mixer: HslMixerState): {
  hueLut: Float32Array;
  satLut: Float32Array;
  lumLut: Float32Array;
} {
  const hueLut = new Float32Array(360);
  const satLut = new Float32Array(360);
  const lumLut = new Float32Array(360);
  for (let deg = 0; deg < 360; deg++) {
    let dh = 0;
    let ds = 0;
    let dl = 0;
    for (const { key, center, width } of HSL_BAND_SPEC) {
      const b = mixer[key];
      if (!b || (b.hue === 0 && b.sat === 0 && b.lum === 0)) continue;
      let dist = Math.abs(deg - center);
      if (dist > 180) dist = 360 - dist;
      if (dist < width) {
        // Cosine falloff, so gradients don't band
        const w = 0.5 * (1 + Math.cos((Math.PI * dist) / width));
        dh += w * b.hue;
        ds += w * (b.sat / 100);
        dl += w * (b.lum / 100);
      }
    }
    hueLut[deg] = dh;
    satLut[deg] = ds;
    lumLut[deg] = dl;
  }
  return { hueLut, satLut, lumLut };
}

function hslToRgb01(h: number, s: number, l: number): [number, number, number] {
  const hh = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [r + m, g + m, b + m];
}

function wheelTintRgb(hueDeg: number, satPct: number): [number, number, number] {
  if (satPct <= 0.1) return [0, 0, 0];
  const [r, g, b] = hslToRgb01(hueDeg, 1, 0.5);
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const amt = (satPct / 100) * 68;
  return [(r - l) * amt, (g - l) * amt, (b - l) * amt];
}

function isColorWheelsActive(wheels?: ColorWheelsState): boolean {
  if (!wheels) return false;
  return (
    wheels.shadows.sat > 0 ||
    wheels.shadows.lum !== 0 ||
    wheels.midtones.sat > 0 ||
    wheels.midtones.lum !== 0 ||
    wheels.highlights.sat > 0 ||
    wheels.highlights.lum !== 0
  );
}

/**
 * Light and colour, the way a raw developer orders them: tone, white balance, hue, colour mixer,
 * wheels, saturation, curves. Runs on the GPU when it can, with this as the fallback.
 */
export function applyPixelAdjustments(
  ctx: CanvasRenderingContext2D,
  adjIn: Adjustments,
  curves: CurvesState,
  hslMixer?: HslMixerState,
  colorWheels?: ColorWheelsState,
  /** 16-bit source for this canvas (RAW photos); used by the GPU path only. */
  hi?: HiBitInput,
  /** 16-bit export: receives the colour pass as floats (GPU only; stays null otherwise). */
  floatOut?: { data: Float32Array | null },
  /** How wide the whole sheet is, when this canvas is only a part of it. */
  sheetW = ctx.canvas.width || STAGE_W,
) {
  // The inputs are usually Svelte $state proxies; every property read on a proxy goes through
  // a trap, and the per-pixel loop below reads several settings per pixel. One plain copy per
  // frame keeps the hot loop on ordinary objects (~25x faster on a 960x640 preview).
  const adj: Adjustments = { ...adjIn };
  const hasHsl = isHslMixerActive(hslMixer);
  const hasWheels = isColorWheelsActive(colorWheels);
  const needsPixelPass =
    adj.exposure !== 0 ||
    adj.contrast !== 0 ||
    adj.highlights !== 0 ||
    adj.shadows !== 0 ||
    adj.whites !== 0 ||
    adj.blacks !== 0 ||
    adj.warmth !== 0 ||
    adj.tint !== 0 ||
    adj.vibrance !== 0 ||
    adj.saturation !== 0 ||
    adj.hue !== 0 ||
    adj.sharpen > 0 ||
    (adj.clarity ?? 0) !== 0 ||
    (adj.dehaze ?? 0) !== 0 ||
    (adj.denoise ?? 0) > 0 ||
    adj.grayscale ||
    adj.invert ||
    hasHsl ||
    hasWheels ||
    !isIdentityCurve(curves.rgb) ||
    !isIdentityCurve(curves.r) ||
    !isIdentityCurve(curves.g) ||
    !isIdentityCurve(curves.b);

  if (!needsPixelPass && !floatOut) return;

  const W = ctx.canvas.width || STAGE_W;
  const H = ctx.canvas.height || STAGE_H;

  const rgbLut = buildCurveLut(curves.rgb);
  const rLut = buildCurveLut(curves.r);
  const gLut = buildCurveLut(curves.g);
  const bLut = buildCurveLut(curves.b);
  const hslLuts = hasHsl && hslMixer ? buildHslRangeLuts(hslMixer) : null;

  const shTint = hasWheels && colorWheels ? wheelTintRgb(colorWheels.shadows.hue, colorWheels.shadows.sat) : [0, 0, 0];
  const midTint =
    hasWheels && colorWheels ? wheelTintRgb(colorWheels.midtones.hue, colorWheels.midtones.sat) : [0, 0, 0];
  const hiTint =
    hasWheels && colorWheels ? wheelTintRgb(colorWheels.highlights.hue, colorWheels.highlights.sat) : [0, 0, 0];
  const shLum = hasWheels && colorWheels ? colorWheels.shadows.lum * 0.85 : 0;
  const midLum = hasWheels && colorWheels ? colorWheels.midtones.lum * 0.85 : 0;
  const hiLum = hasWheels && colorWheels ? colorWheels.highlights.lum * 0.85 : 0;

  const expMul = Math.pow(2, adj.exposure / 55);
  const contrastFactor = Math.pow((adj.contrast + 100) / 100, 1.45);
  const hiAmt = adj.highlights / 100;
  const shAmt = adj.shadows / 100;
  const whiteShift = adj.whites * 0.65;
  const blackShift = adj.blacks * 0.65;
  const dehazeAmt = (adj.dehaze ?? 0) / 100;

  const tempR = adj.warmth * 0.55;
  const tempB = -adj.warmth * 0.55;
  const tintG = -adj.tint * 0.45;
  const tintRB = adj.tint * 0.22;

  const satMul = 1 + adj.saturation / 100;
  const vibAmt = adj.vibrance / 100;

  const hueRad = (adj.hue * Math.PI) / 180;
  const cosH = Math.cos(hueRad);
  const sinH = Math.sin(hueRad);
  const hasHue = Math.abs(adj.hue) > 0.5;

  // GPU first (see render/gpuColorPass.ts). Denoise must run before the colour pass and is
  // CPU-only, so it keeps the whole pass on the CPU; clarity and sharpen run afterwards.
  const gpuDone =
    !((adj.denoise ?? 0) > 0) &&
    gpuColorPass(ctx, {
      expMul,
      blackShift,
      dehazeAmt,
      hiAmt,
      shAmt,
      whiteShift,
      contrastFactor,
      tempR,
      tempB,
      tintG,
      tintRB,
      hasHue,
      cosH,
      sinH,
      satMul,
      vibAmt,
      gray: Boolean(adj.grayscale),
      sat: adj.saturation !== 0 || adj.vibrance !== 0,
      invert: Boolean(adj.invert),
      curves: [rLut, gLut, bLut, rgbLut],
      hsl: hslLuts,
      wheels: hasWheels ? { sh: shTint, mid: midTint, hi: hiTint, shLum, midLum, hiLum } : null,
      hi,
      floatOut,
    });
  if (gpuDone && (adj.clarity ?? 0) === 0 && !(adj.sharpen > 0)) return;

  const imgData = ctx.getImageData(0, 0, W, H);
  const data = imgData.data;

  // Noise reduction comes before anything that sharpens
  if ((adj.denoise ?? 0) > 0) {
    const strength = Math.min(1, adj.denoise / 100);
    const sigmaR = 14 + strength * 42;
    const inv2sr2 = 1 / (2 * sigmaR * sigmaR);
    const src = new Uint8ClampedArray(data);
    const w4 = W * 4;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const cIdx = y * w4 + x * 4;
        const cr = src[cIdx];
        const cg = src[cIdx + 1];
        const cb = src[cIdx + 2];
        let sr = cr;
        let sg = cg;
        let sb = cb;
        let wsum = 1.0;

        for (let dy = -1; dy <= 1; dy++) {
          const row = (y + dy) * w4;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nIdx = row + (x + dx) * 4;
            const nr = src[nIdx];
            const ng = src[nIdx + 1];
            const nb = src[nIdx + 2];
            const d2 = (nr - cr) * (nr - cr) + (ng - cg) * (ng - cg) + (nb - cb) * (nb - cb);
            const wt = Math.exp(-d2 * inv2sr2) * (dx !== 0 && dy !== 0 ? 0.65 : 1.0);
            sr += nr * wt;
            sg += ng * wt;
            sb += nb * wt;
            wsum += wt;
          }
        }
        const blend = strength * 0.92;
        data[cIdx] = clamp255(Math.round(cr + (sr / wsum - cr) * blend));
        data[cIdx + 1] = clamp255(Math.round(cg + (sg / wsum - cg) * blend));
        data[cIdx + 2] = clamp255(Math.round(cb + (sb / wsum - cb) * blend));
      }
    }
  }

  const doContrast = adj.contrast !== 0;
  const doTemp = adj.warmth !== 0 || adj.tint !== 0;
  const doGray = Boolean(adj.grayscale);
  const doSat = adj.saturation !== 0 || adj.vibrance !== 0;
  const doInvert = Boolean(adj.invert);
  const doTone = hiAmt !== 0 || shAmt !== 0 || whiteShift !== 0;

  if (!gpuDone)
    for (let i = 0; i < data.length; i += 4) {
      let r = data[i];
      let g = data[i + 1];
      let b = data[i + 2];

      // Exposure, blacks and whites
      r = r * expMul + blackShift;
      g = g * expMul + blackShift;
      b = b * expMul + blackShift;

      // Dehaze (dark channel)
      if (dehazeAmt !== 0) {
        const dark = Math.min(r, g, b) / 255;
        if (dehazeAmt > 0) {
          const trans = Math.max(0.28, 1 - dehazeAmt * 0.62 * dark);
          const air = 238;
          r = (r - air * (1 - trans)) / trans;
          g = (g - air * (1 - trans)) / trans;
          b = (b - air * (1 - trans)) / trans;
        } else {
          const veil = -dehazeAmt * 0.42;
          r = r * (1 - veil) + 228 * veil;
          g = g * (1 - veil) + 232 * veil;
          b = b * (1 - veil) + 238 * veil;
        }
      }

      // Highlights and shadows
      if (doTone) {
        const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        const shMask = Math.max(0, 1 - l * 1.8);
        const hiMask = Math.max(0, (l - 0.45) * 1.8);
        const delta = shAmt * 72 * shMask * shMask + hiAmt * 72 * hiMask * hiMask + whiteShift * hiMask;
        r += delta;
        g += delta;
        b += delta;
      }

      // Contrast
      if (doContrast) {
        r = (r - 128) * contrastFactor + 128;
        g = (g - 128) * contrastFactor + 128;
        b = (b - 128) * contrastFactor + 128;
      }

      // Temperature and tint
      if (doTemp) {
        r += tempR + tintRB;
        g += tintG;
        b += tempB + tintRB;
      }

      // Hue, keeping brightness
      if (hasHue) {
        const nr =
          r * (0.213 + cosH * 0.787 - sinH * 0.213) +
          g * (0.715 - cosH * 0.715 - sinH * 0.715) +
          b * (0.072 - cosH * 0.072 + sinH * 0.928);
        const ng =
          r * (0.213 - cosH * 0.213 + sinH * 0.143) +
          g * (0.715 + cosH * 0.285 + sinH * 0.14) +
          b * (0.072 - cosH * 0.072 - sinH * 0.283);
        const nb =
          r * (0.213 - cosH * 0.213 - sinH * 0.787) +
          g * (0.715 - cosH * 0.715 + sinH * 0.715) +
          b * (0.072 + cosH * 0.928 + sinH * 0.072);
        r = nr;
        g = ng;
        b = nb;
      }

      // Colour mixer
      if (hslLuts) {
        const rn = clamp255(r) / 255;
        const gn = clamp255(g) / 255;
        const bn = clamp255(b) / 255;
        const maxC = Math.max(rn, gn, bn);
        const minC = Math.min(rn, gn, bn);
        const d = maxC - minC;
        if (d > 0.015) {
          let hDeg = 0;
          if (maxC === rn) hDeg = 60 * (((gn - bn) / d) % 6);
          else if (maxC === gn) hDeg = 60 * ((bn - rn) / d + 2);
          else hDeg = 60 * ((rn - gn) / d + 4);
          if (hDeg < 0) hDeg += 360;
          const bin = Math.min(359, Math.floor(hDeg));
          const dh = hslLuts.hueLut[bin];
          const ds = hslLuts.satLut[bin];
          const dl = hslLuts.lumLut[bin];
          if (dh !== 0 || ds !== 0 || dl !== 0) {
            const l0 = (maxC + minC) * 0.5;
            const s0 = d / Math.max(1e-5, 1 - Math.abs(2 * l0 - 1));
            // Weighted by chroma, so near-greys don't pick up colour noise
            const chromaW = Math.min(1, d * 5.5);
            const nh = (hDeg + dh * chromaW + 360) % 360;
            const ns = Math.max(
              0,
              Math.min(1, ds > 0 ? s0 / Math.max(0.05, 1 - ds * 0.75 * chromaW) : s0 * (1 + ds * chromaW)),
            );
            let [or, og, ob] = hslToRgb01(nh, ns, l0);
            // Range lightness: pull toward the brightest/darkest channel so hue is kept
            if (dl !== 0) {
              const effL = dl * chromaW * 0.72;
              const target = effL > 0 ? Math.max(or, og, ob) : Math.min(or, og, ob);
              const t = Math.abs(effL);
              or = or + (target - or) * t;
              og = og + (target - og) * t;
              ob = ob + (target - ob) * t;
            }
            r = or * 255;
            g = og * 255;
            b = ob * 255;
          }
        }
      }

      // Colour wheels
      if (hasWheels) {
        const l = Math.max(0, Math.min(1, (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255));
        const sw = Math.pow(1 - l, 2.1);
        const mw = 4 * l * (1 - l);
        const hw = Math.pow(l, 2.1);
        const lumDelta = sw * shLum + mw * midLum + hw * hiLum;
        r += sw * shTint[0] + mw * midTint[0] + hw * hiTint[0] + lumDelta;
        g += sw * shTint[1] + mw * midTint[1] + hw * hiTint[1] + lumDelta;
        b += sw * shTint[2] + mw * midTint[2] + hw * hiTint[2] + lumDelta;
      }

      // Vibrance, saturation, black and white
      if (doGray) {
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        r = g = b = gray;
      } else if (doSat) {
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const curSat = maxC > 0 ? (maxC - minC) / 255 : 0;
        const effSat = Math.max(0, satMul + vibAmt * (1 - curSat));
        r = luma + (r - luma) * effSat;
        g = luma + (g - luma) * effSat;
        b = luma + (b - luma) * effSat;
      }

      // Curves
      r = rgbLut[rLut[clamp255(Math.round(r))]];
      g = rgbLut[gLut[clamp255(Math.round(g))]];
      b = rgbLut[bLut[clamp255(Math.round(b))]];

      if (doInvert) {
        r = 255 - r;
        g = 255 - g;
        b = 255 - b;
      }

      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
    }

  // Clarity: local contrast in the midtones
  if ((adj.clarity ?? 0) !== 0) {
    const amount = (adj.clarity / 100) * 0.85;
    const rad = Math.max(3, Math.round(7 * (sheetW / STAGE_W)));
    const luma = new Float32Array(W * H);
    for (let i = 0, p = 0; i < W * H; i++, p += 4) {
      luma[i] = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
    }
    const tmp = new Float32Array(W * H);
    const blurred = new Float32Array(W * H);
    const span = rad * 2 + 1;

    for (let y = 0; y < H; y++) {
      const row = y * W;
      let acc = 0;
      for (let k = -rad; k <= rad; k++) {
        acc += luma[row + Math.max(0, Math.min(W - 1, k))];
      }
      tmp[row] = acc / span;
      for (let x = 1; x < W; x++) {
        const sub = luma[row + Math.max(0, x - rad - 1)];
        const add = luma[row + Math.min(W - 1, x + rad)];
        acc += add - sub;
        tmp[row + x] = acc / span;
      }
    }
    for (let x = 0; x < W; x++) {
      let acc = 0;
      for (let k = -rad; k <= rad; k++) {
        acc += tmp[Math.max(0, Math.min(H - 1, k)) * W + x];
      }
      blurred[x] = acc / span;
      for (let y = 1; y < H; y++) {
        const sub = tmp[Math.max(0, y - rad - 1) * W + x];
        const add = tmp[Math.min(H - 1, y + rad) * W + x];
        acc += add - sub;
        blurred[y * W + x] = acc / span;
      }
    }

    for (let i = 0, p = 0; i < W * H; i++, p += 4) {
      const l = luma[i] / 255;
      const midW = 4 * l * (1 - l); // midtones only
      const delta = (luma[i] - blurred[i]) * amount * midW;
      data[p] = clamp255(Math.round(data[p] + delta));
      data[p + 1] = clamp255(Math.round(data[p + 1] + delta));
      data[p + 2] = clamp255(Math.round(data[p + 2] + delta));
    }
  }

  // Sharpen
  if (adj.sharpen > 0) {
    const amount = (adj.sharpen / 100) * 1.4;
    const copy = new Uint8ClampedArray(data);
    const w4 = W * 4;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const idx = y * w4 + x * 4;
        for (let c = 0; c < 3; c++) {
          const center = copy[idx + c];
          const avg = (copy[idx - 4 + c] + copy[idx + 4 + c] + copy[idx - w4 + c] + copy[idx + w4 + c]) * 0.25;
          data[idx + c] = clamp255(Math.round(center + (center - avg) * amount));
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

/** Draws the photo rotated, straightened and flipped. */
export function drawTransformedSource(
  ctx: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  transform: CropTransformState,
  W = ctx.canvas.width || STAGE_W,
  H = ctx.canvas.height || STAGE_H,
) {
  ctx.save();
  ctx.translate(W / 2, H / 2);
  const rad = ((transform.rotation90 + transform.straighten) * Math.PI) / 180;
  ctx.rotate(rad);
  // Zoom in a little, so straightening shows no empty corners
  const absStraight = Math.abs(transform.straighten);
  const autoScale = absStraight > 0.1 ? 1 + Math.sin((absStraight * Math.PI) / 180) * 0.72 : 1;
  ctx.scale((transform.flipH ? -1 : 1) * autoScale, (transform.flipV ? -1 : 1) * autoScale);
  ctx.drawImage(source, -W / 2, -H / 2, W, H);
  ctx.restore();
}

export function drawPostEffects(
  ctx: CanvasRenderingContext2D,
  adj: Adjustments,
  bounds?: { x: number; y: number; w: number; h: number },
  /** Pixels for one stage unit. */
  s = (ctx.canvas.width || STAGE_W) / STAGE_W,
) {
  const W = ctx.canvas.width || STAGE_W;
  const H = ctx.canvas.height || STAGE_H;
  const bx = bounds ? bounds.x : 0;
  const by = bounds ? bounds.y : 0;
  const bw = bounds ? bounds.w : W;
  const bh = bounds ? bounds.h : H;

  ctx.save();
  if (bounds) {
    ctx.beginPath();
    ctx.rect(bx, by, bw, bh);
    ctx.clip();
  }

  // Only where there is picture: see-through areas stay fully see-through
  ctx.globalCompositeOperation = 'source-atop';

  if (adj.fade > 0) {
    ctx.save();
    ctx.fillStyle = `rgba(235, 228, 220, ${adj.fade / 240})`;
    ctx.fillRect(bx, by, bw, bh);
    ctx.restore();
  }

  if (adj.vignette > 0) {
    const cx = bx + bw * 0.5;
    const cy = by + bh * 0.5;
    const r = Math.max(bw, bh);
    const vig = ctx.createRadialGradient(cx, cy, r * 0.24, cx, cy, r * 0.68);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, `rgba(0,0,0,${adj.vignette / 100})`);
    ctx.fillStyle = vig;
    ctx.fillRect(bx, by, bw, bh);
  }

  if (adj.grain > 0) {
    ctx.save();
    const alpha = adj.grain / 240;
    ctx.fillStyle = `rgba(255,255,255,${alpha})`;
    const count = Math.round(adj.grain * 38);
    const dot = Math.max(1, Math.round(2 * s));
    for (let i = 0; i < count; i++) {
      const x = bx + Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1) * bw;
      const y = by + Math.abs((Math.sin(i * 78.233) * 24634.6345) % 1) * bh;
      ctx.fillRect(x, y, dot, dot);
    }
    ctx.restore();
  }

  ctx.restore();
}

/** Auto Tone: exposure/contrast/shadow/highlight fixes worked out from the histogram. */
export function autoToneAdjustments(adj: Adjustments, h: HistogramData): Adjustments {
  const targetMean = 128;
  const expDelta = Math.max(-35, Math.min(35, Math.round((targetMean - h.mean) * 0.42)));
  const conDelta = h.stdDev < 48 ? Math.min(30, Math.round((56 - h.stdDev) * 0.7)) : 6;
  return {
    ...adj,
    exposure: Math.max(-100, Math.min(100, adj.exposure + expDelta)),
    contrast: Math.max(-100, Math.min(100, adj.contrast + conDelta)),
    shadows: h.clippedShadowsPct > 6 ? 22 : adj.shadows,
    highlights: h.clippedHighlightsPct > 6 ? -20 : adj.highlights,
    vibrance: Math.max(adj.vibrance, 12),
  };
}

/** Histogram and its mean, median, spread and clipping. */
export function computeHistogram(ctx: CanvasRenderingContext2D, coverage?: Uint8ClampedArray): HistogramData {
  const imgData = ctx.getImageData(0, 0, STAGE_W, STAGE_H).data;
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const luma = new Uint32Array(256);

  let total = 0;
  let sum = 0;
  let sumSq = 0;
  let clippedShadows = 0;
  let clippedHighlights = 0;

  // Every 4th pixel is enough. See-through margins don't count
  for (let i = 0; i < imgData.length; i += 16) {
    if (imgData[i + 3] < 8 || (coverage && coverage[i + 3] < 8)) continue;
    const rv = imgData[i];
    const gv = imgData[i + 1];
    const bv = imgData[i + 2];
    const lv = Math.round(0.2126 * rv + 0.7152 * gv + 0.0722 * bv);
    r[rv]++;
    g[gv]++;
    b[bv]++;
    luma[lv]++;
    total++;
    sum += lv;
    sumSq += lv * lv;
    if (lv <= 2) clippedShadows++;
    if (lv >= 253) clippedHighlights++;
  }

  let maxCount = 1;
  // The 0 and 255 spikes would flatten the rest
  for (let i = 2; i < 254; i++) {
    if (r[i] > maxCount) maxCount = r[i];
    if (g[i] > maxCount) maxCount = g[i];
    if (b[i] > maxCount) maxCount = b[i];
    if (luma[i] > maxCount) maxCount = luma[i];
  }

  const mean = total > 0 ? sum / total : 0;
  const variance = total > 0 ? Math.max(0, sumSq / total - mean * mean) : 0;
  const stdDev = Math.sqrt(variance);

  let median = 128;
  let acc = 0;
  const half = total / 2;
  for (let i = 0; i < 256; i++) {
    acc += luma[i];
    if (acc >= half) {
      median = i;
      break;
    }
  }

  return {
    r,
    g,
    b,
    luma,
    maxCount,
    mean,
    median,
    stdDev,
    clippedShadowsPct: total > 0 ? (clippedShadows / total) * 100 : 0,
    clippedHighlightsPct: total > 0 ? (clippedHighlights / total) * 100 : 0,
  };
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
  }
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)];
}
