/**
 * Layer organisation: fill layers, groups, clipping masks, align and distribute.
 *
 * Layers stay one flat list (bottom first). A layer with `groupId` belongs to that group and is
 * drawn where the group is, in list order among its siblings. A layer with `clip` is clipped to
 * the nearest sibling below it that isn't clipped (Photoshop's clipping mask): it only shows where
 * that base layer has pixels, and the base's opacity and blend mode apply to the whole set.
 *
 * Fill layers have no image: they are drawn from their settings (solid colour, gradient between
 * two points, or a repeating pattern) at whatever size is being rendered, so exports stay sharp.
 */
import { blendCustom, blendOnto, isCustomBlend } from './customBlend';
import type { StudioLayer, BlendMode } from '../studio.svelte';
import { drawStyled, hasStyle } from './layerStyles';
import { meshBox, translateMesh } from './freeTransform';

export type FillType = 'solid' | 'gradient' | 'pattern';
export type PatternId = 'checker' | 'stripes' | 'dots' | 'grid' | 'diagonal' | 'noise';

export const PATTERNS: [PatternId, string][] = [
  ['checker', 'Checker'],
  ['stripes', 'Stripes'],
  ['diagonal', 'Diagonal'],
  ['dots', 'Dots'],
  ['grid', 'Grid'],
  ['noise', 'Noise'],
];

export interface FillSpec {
  type: FillType;
  /** Solid colour / gradient start / pattern ink. */
  color: string;
  /** Gradient end / pattern background. */
  color2: string;
  /** Gradient: opacity at the start and the end (0–1). */
  alpha?: number;
  alpha2?: number;
  gradient?: 'linear' | 'radial';
  /** Gradient line (radial: centre → edge), photo 0–1. */
  x0?: number;
  y0?: number;
  x1?: number;
  y1?: number;
  pattern?: PatternId;
  /** Pattern tile size as a share of the photo's shorter side. */
  scale?: number;
  /** Pattern rotation in degrees. */
  angle?: number;
}

export function defaultFill(type: FillType, color = '#2680eb', color2 = '#ffffff'): FillSpec {
  if (type === 'gradient')
    return { type, color, color2, alpha: 1, alpha2: 1, gradient: 'linear', x0: 0.5, y0: 0, x1: 0.5, y1: 1 };
  if (type === 'pattern') return { type, color, color2, pattern: 'stripes', scale: 0.04, angle: 0 };
  return { type, color, color2 };
}

export const FILL_LABEL: Record<FillType, string> = {
  solid: 'Colour fill',
  gradient: 'Gradient fill',
  pattern: 'Pattern fill',
};

function rgba(hex: string, a: number) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, (c) => c + c) : h.padEnd(6, '0').slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}

function patternTile(f: FillSpec, px: number): HTMLCanvasElement {
  const s = Math.max(2, Math.round(px));
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const x = c.getContext('2d')!;
  x.fillStyle = f.color2;
  x.fillRect(0, 0, s, s);
  x.fillStyle = f.color;
  x.strokeStyle = f.color;
  switch (f.pattern ?? 'stripes') {
    case 'checker':
      x.fillRect(0, 0, s / 2, s / 2);
      x.fillRect(s / 2, s / 2, s / 2, s / 2);
      break;
    case 'stripes':
      x.fillRect(0, 0, s / 2, s);
      break;
    case 'diagonal':
      x.lineWidth = s * 0.35;
      x.beginPath();
      for (const o of [-s, 0, s]) {
        x.moveTo(o, s);
        x.lineTo(o + s, 0);
      }
      x.stroke();
      break;
    case 'dots':
      x.beginPath();
      x.arc(s / 2, s / 2, s * 0.28, 0, Math.PI * 2);
      x.fill();
      break;
    case 'grid':
      x.fillRect(0, 0, s, Math.max(1, s * 0.08));
      x.fillRect(0, 0, Math.max(1, s * 0.08), s);
      break;
    case 'noise': {
      // fixed seed, so the pattern is the same every render
      let seed = 1234567;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const cells = Math.max(4, Math.min(64, Math.round(s / 2)));
      const k = s / cells;
      for (let yy = 0; yy < cells; yy++)
        for (let xx = 0; xx < cells; xx++) if (rnd() < 0.5) x.fillRect(xx * k, yy * k, k + 0.5, k + 0.5);
      break;
    }
  }
  return c;
}

const fillCache = new Map<string, HTMLCanvasElement>();

/** The fill drawn at w×h (the photo area at the size being rendered). Cached. */
export function renderFill(f: FillSpec, w: number, h: number): HTMLCanvasElement {
  w = Math.max(1, Math.round(w));
  h = Math.max(1, Math.round(h));
  const key = `${w}x${h}|${JSON.stringify(f)}`;
  const hit = fillCache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d')!;
  if (f.type === 'solid') {
    x.fillStyle = f.color;
    x.fillRect(0, 0, w, h);
  } else if (f.type === 'gradient') {
    const x0 = (f.x0 ?? 0.5) * w,
      y0 = (f.y0 ?? 0) * h,
      x1 = (f.x1 ?? 0.5) * w,
      y1 = (f.y1 ?? 1) * h;
    const g =
      f.gradient === 'radial'
        ? x.createRadialGradient(x0, y0, 0, x0, y0, Math.max(1, Math.hypot(x1 - x0, y1 - y0)))
        : x.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, rgba(f.color, f.alpha ?? 1));
    g.addColorStop(1, rgba(f.color2, f.alpha2 ?? 1));
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
  } else {
    const tile = patternTile(f, (f.scale ?? 0.04) * Math.min(w, h));
    const p = x.createPattern(tile, 'repeat')!;
    const a = ((f.angle ?? 0) * Math.PI) / 180;
    if (a) p.setTransform(new DOMMatrix().rotate((a * 180) / Math.PI));
    x.fillStyle = p;
    x.fillRect(0, 0, w, h);
  }
  fillCache.set(key, c);
  if (fillCache.size > 16) fillCache.delete(fillCache.keys().next().value!);
  return c;
}

/** CSS for a small preview of the fill (layer thumbnails). */
export function fillCss(f: FillSpec): string {
  if (f.type === 'solid') return f.color;
  if (f.type === 'gradient') {
    const a = rgba(f.color, f.alpha ?? 1);
    const b = rgba(f.color2, f.alpha2 ?? 1);
    if (f.gradient === 'radial') return `radial-gradient(circle, ${a}, ${b})`;
    const deg = (Math.atan2((f.x1 ?? 0.5) - (f.x0 ?? 0.5), -((f.y1 ?? 1) - (f.y0 ?? 0))) * 180) / Math.PI;
    return `linear-gradient(${deg.toFixed(0)}deg, ${a}, ${b})`;
  }
  return `url(${renderFill({ ...f, scale: 0.25 }, 36, 28).toDataURL()})`;
}

// ---------------------------------------------------------------------------
// Drawing the stack (groups and clipping)
// ---------------------------------------------------------------------------

type DrawOne = (
  ctx: CanvasRenderingContext2D,
  layer: StudioLayer,
  opacity: number,
  blend: GlobalCompositeOperation,
) => void;

const scratchPool: HTMLCanvasElement[] = [];
function scratch(w: number, h: number, slot: number): CanvasRenderingContext2D {
  let c = scratchPool[slot];
  if (!c) c = scratchPool[slot] = document.createElement('canvas');
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  const x = c.getContext('2d')!;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.globalAlpha = 1;
  x.globalCompositeOperation = 'source-over';
  x.clearRect(0, 0, w, h);
  return x;
}

const isOn = (l: StudioLayer) => l.visible && l.opacity > 0;

/**
 * Draws every layer onto ctx, honouring groups, clipping masks and layer styles.
 * `pxScale` = render pixels per photo pixel (layer style sizes are in photo pixels); `rect` is the
 * photo area (shadows and glows don't spill past it).
 */
export function drawLayerStack(
  ctx: CanvasRenderingContext2D,
  layers: StudioLayer[],
  drawOne: DrawOne,
  opts: {
    pxScale: number;
    rect: { x: number; y: number; w: number; h: number };
    /** A group's mask (a whole-photo image; its alpha = where the group shows). */
    maskOf?: (l: StudioLayer) => CanvasImageSource | null;
  } = { pxScale: 1, rect: { x: 0, y: 0, w: ctx.canvas.width, h: ctx.canvas.height } },
) {
  const groupMask = (l: StudioLayer) => (l.kind === 'group' && opts.maskOf ? opts.maskOf(l) : null);
  const finish = (
    target: CanvasRenderingContext2D,
    content: HTMLCanvasElement,
    l: StudioLayer,
    opacity: number,
    blend: BlendMode,
  ) => {
    const m = groupMask(l);
    if (m) {
      const cx = content.getContext('2d')!;
      cx.save();
      cx.globalCompositeOperation = 'destination-in';
      cx.globalAlpha = 1;
      cx.drawImage(m, opts.rect.x, opts.rect.y, opts.rect.w, opts.rect.h);
      cx.restore();
    }
    if (isCustomBlend(blend)) {
      // Photoshop-only mode: the layer (with its effects) on its own, then mixed in per pixel
      let src = content;
      if (hasStyle(l.style)) {
        const t = scratch(content.width, content.height, 200);
        drawStyled(t, content, l.style, opts.pxScale, opts.rect);
        src = t.canvas;
      }
      blendCustom(target, src, blend, opacity / 100, opts.rect);
      return;
    }
    target.save();
    target.beginPath();
    target.rect(opts.rect.x, opts.rect.y, opts.rect.w, opts.rect.h);
    target.clip();
    target.globalAlpha = opacity / 100;
    target.globalCompositeOperation = blend;
    if (hasStyle(l.style)) drawStyled(target, content, l.style, opts.pxScale, opts.rect);
    else target.drawImage(content, 0, 0);
    target.restore();
  };
  /** One layer straight onto target (no group / clip / style handling), any blend mode. */
  const put = (target: CanvasRenderingContext2D, l: StudioLayer, opacity: number, blend: BlendMode) => {
    if (!isCustomBlend(blend)) return drawOne(target, l, opacity, blend);
    // an adjustment already blends per pixel (adjustLayers.ts), so it takes the mode as is
    if (l.kind === 'adjust') return drawOne(target, l, opacity, blend as GlobalCompositeOperation);
    const t = scratch(target.canvas.width, target.canvas.height, 201);
    drawOne(t, l, 100, 'source-over');
    blendCustom(target, t.canvas, blend, opacity / 100, opts.rect);
  };
  const ids = new Set(layers.map((l) => l.id));
  // a layer whose group is gone is drawn at the top level
  const parentOf = (l: StudioLayer) => (l.groupId && ids.has(l.groupId) ? l.groupId : null);
  level(ctx, null, 0);

  function level(target: CanvasRenderingContext2D, gid: string | null, depth: number) {
    const list = layers.filter((l) => parentOf(l) === gid);
    const W = target.canvas.width;
    const H = target.canvas.height;
    for (let i = 0; i < list.length; i++) {
      const base = list[i];
      const clipped: StudioLayer[] = [];
      while (i + 1 < list.length && list[i + 1].clip) clipped.push(list[++i]);
      if (!isOn(base)) continue;
      const on = clipped.filter(isOn);
      // an adjustment changes what's below it in place; layers clipped to it (as Photoshop allows) apply to
      // everything below too: its contents cover the whole canvas
      if (base.kind === 'adjust') {
        put(target, base, base.opacity, base.blendMode);
        for (const c of on) {
          if (c.kind === 'group') {
            const g = scratch(W, H, depth * 2);
            level(g, c.id, depth + 1);
            finish(target, g.canvas, c, c.opacity, c.blendMode);
          } else if (c.kind === 'adjust' || !hasStyle(c.style)) put(target, c, c.opacity, c.blendMode);
          else {
            const t = scratch(W, H, depth * 2);
            drawOne(t, c, 100, 'source-over');
            finish(target, t.canvas, c, c.opacity, c.blendMode);
          }
        }
        continue;
      }
      if (!on.length && base.kind !== 'group' && !hasStyle(base.style)) {
        put(target, base, base.opacity, base.blendMode);
        continue;
      }
      // Pass Through group at full strength, unmasked and unstyled: its layers act as if loose (adjustments
      // inside change what's below the group too)
      if (
        base.kind === 'group' &&
        base.passThrough &&
        base.blendMode === 'source-over' &&
        !on.length &&
        base.opacity >= 100 &&
        !hasStyle(base.style) &&
        !groupMask(base)
      ) {
        level(target, base.id, depth);
        continue;
      }
      // Pass Through group with a mask or below full opacity: its layers still act on what's below, and the
      // mask / opacity fade that change in (as Photoshop): work on a copy of what's below, then lay it over
      if (
        base.kind === 'group' &&
        base.passThrough &&
        base.blendMode === 'source-over' &&
        !on.length &&
        !hasStyle(base.style)
      ) {
        const work = scratch(W, H, depth * 2);
        work.drawImage(target.canvas, 0, 0);
        level(work, base.id, depth + 1);
        const m = groupMask(base);
        const k = base.opacity / 100;
        if (m) {
          work.save();
          work.globalCompositeOperation = 'destination-in';
          work.drawImage(m, opts.rect.x, opts.rect.y, opts.rect.w, opts.rect.h);
          work.restore();
        }
        // a mix, not a layer on top: below × (1 − mask·opacity) + worked copy × mask·opacity
        target.save();
        target.beginPath();
        target.rect(opts.rect.x, opts.rect.y, opts.rect.w, opts.rect.h);
        target.clip();
        target.globalAlpha = k;
        target.globalCompositeOperation = 'destination-out';
        if (m) target.drawImage(m, opts.rect.x, opts.rect.y, opts.rect.w, opts.rect.h);
        else target.fillRect(opts.rect.x, opts.rect.y, opts.rect.w, opts.rect.h);
        target.globalCompositeOperation = 'lighter';
        target.drawImage(work.canvas, 0, 0);
        target.restore();
        continue;
      }
      // A base with its fill opacity lowered: the fill fades only the base's own pixels. Layers clipped to it
      // still use its full shape and show at full strength (as Photoshop): base with its style first, then
      // each clipped layer kept to the base's shape, straight onto what's below
      if (base.kind !== 'group' && (base.style?.fillOpacity ?? 100) < 100 && on.every((c) => c.kind !== 'adjust')) {
        const off = scratch(W, H, depth * 2);
        drawOne(off, base, 100, 'source-over');
        finish(target, off.canvas, base, base.opacity, base.blendMode);
        for (const c of on) {
          const tmp = scratch(W, H, depth * 2 + 1);
          if (c.kind === 'group') level(tmp, c.id, depth + 1);
          else drawOne(tmp, c, 100, 'source-over');
          let piece = tmp;
          if (hasStyle(c.style)) {
            piece = scratch(W, H, 64 + depth);
            drawStyled(piece, tmp.canvas, c.style, opts.pxScale, opts.rect);
          }
          piece.globalCompositeOperation = 'destination-in';
          piece.globalAlpha = 1;
          piece.drawImage(off.canvas, 0, 0);
          blendOnto(target, piece.canvas, c.blendMode, ((c.opacity / 100) * base.opacity) / 100, opts.rect);
        }
        continue;
      }
      // The base (or the group's contents) on its own canvas, then clipped layers inside it
      const off = scratch(W, H, depth * 2);
      if (base.kind === 'group') level(off, base.id, depth + 1);
      else drawOne(off, base, 100, 'source-over');
      for (const c of on) {
        if (c.kind === 'adjust') {
          // clipped adjustment: changes only what's on the base, in place
          put(off, c, c.opacity, c.blendMode);
          continue;
        }
        const tmp = scratch(W, H, depth * 2 + 1);
        if (c.kind === 'group') {
          level(tmp, c.id, depth + 1);
          tmp.globalCompositeOperation = 'destination-in';
          tmp.globalAlpha = 1;
        } else drawOne(tmp, c, 100, 'source-over');
        let piece = tmp;
        if (hasStyle(c.style)) {
          piece = scratch(W, H, 64 + depth);
          drawStyled(piece, tmp.canvas, c.style, opts.pxScale, opts.rect);
        }
        piece.globalCompositeOperation = 'destination-in';
        piece.globalAlpha = 1;
        piece.drawImage(off.canvas, 0, 0);
        blendOnto(off, piece.canvas, c.blendMode, c.opacity / 100, opts.rect);
      }
      finish(target, off.canvas, base, base.opacity, base.blendMode);
    }
  }
}

/** Every layer inside a group, at any depth. */
export function descendants(layers: StudioLayer[], gid: string): StudioLayer[] {
  const out: StudioLayer[] = [];
  const walk = (id: string) => {
    for (const l of layers)
      if (l.groupId === id) {
        out.push(l);
        if (l.kind === 'group') walk(l.id);
      }
  };
  walk(gid);
  return out;
}

// ---------------------------------------------------------------------------
// Align and distribute
// ---------------------------------------------------------------------------

export type Box = { x: number; y: number; w: number; h: number };
export type AlignEdge = 'left' | 'hcenter' | 'right' | 'top' | 'vmiddle' | 'bottom';

/** Can this layer be moved? (Fills and groups have no position of their own.) */
export const movable = (l: StudioLayer) => l.kind !== 'fill' && l.kind !== 'group' && l.kind !== 'adjust';

/** Where the layer's content shows, photo 0–1 (after move / scale / rotate). `aspect` = photo w/h. */
export function layerBox(l: StudioLayer, aspect: number): Box {
  const b = l.bounds ?? { x: 0, y: 0, w: 1, h: 1 };
  const t = l.transform;
  if (t?.mesh) return meshBox(t.mesh);
  const cx = b.x + b.w / 2 + (t?.x ?? 0);
  const cy = b.y + b.h / 2 + (t?.y ?? 0);
  const w = b.w * Math.abs(t?.scaleX ?? 1) * aspect;
  const h = b.h * Math.abs(t?.scaleY ?? 1);
  const a = ((t?.rotation ?? 0) * Math.PI) / 180;
  const bw = (Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a))) / aspect;
  const bh = Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a));
  return { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh };
}

function union(boxes: Box[]): Box {
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** A selected layer as something to move: itself, or for a group everything in it. */
function units(layers: StudioLayer[], ids: string[], aspect: number) {
  const out: { members: StudioLayer[]; box: Box }[] = [];
  for (const id of ids) {
    const l = layers.find((x) => x.id === id);
    if (!l) continue;
    const members = (l.kind === 'group' ? descendants(layers, l.id) : [l]).filter(movable);
    if (!members.length) continue;
    out.push({ members, box: union(members.map((m) => layerBox(m, aspect))) });
  }
  return out;
}

/** New transforms (by layer id) that move each unit by (dx, dy). */
function moves(list: { members: StudioLayer[]; d: [number, number] }[]) {
  const patch = new Map<string, NonNullable<StudioLayer['transform']>>();
  for (const { members, d } of list) {
    for (const m of members) {
      const t = m.transform ?? { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, flipH: false, flipV: false };
      patch.set(
        m.id,
        t.mesh ? { ...t, mesh: translateMesh(t.mesh, d[0], d[1]) } : { ...t, x: t.x + d[0], y: t.y + d[1] },
      );
    }
  }
  return patch;
}

/**
 * Aligns the selected layers' edges or centres: to each other when two or more are selected,
 * otherwise (or with `toPhoto`) to the photo.
 */
export function alignLayers(layers: StudioLayer[], ids: string[], edge: AlignEdge, aspect: number, toPhoto = false) {
  const us = units(layers, ids, aspect);
  if (!us.length) return new Map();
  const ref = toPhoto || us.length < 2 ? { x: 0, y: 0, w: 1, h: 1 } : union(us.map((u) => u.box));
  return moves(
    us.map((u) => {
      const b = u.box;
      let dx = 0;
      let dy = 0;
      if (edge === 'left') dx = ref.x - b.x;
      else if (edge === 'right') dx = ref.x + ref.w - (b.x + b.w);
      else if (edge === 'hcenter') dx = ref.x + ref.w / 2 - (b.x + b.w / 2);
      else if (edge === 'top') dy = ref.y - b.y;
      else if (edge === 'bottom') dy = ref.y + ref.h - (b.y + b.h);
      else dy = ref.y + ref.h / 2 - (b.y + b.h / 2);
      return { members: u.members, d: [dx, dy] as [number, number] };
    }),
  );
}

/** Spreads three or more layers so the gaps between them are equal (the outer two stay put). */
export function distributeLayers(layers: StudioLayer[], ids: string[], axis: 'h' | 'v', aspect: number) {
  const us = units(layers, ids, aspect);
  if (us.length < 3) return new Map();
  const pos = (b: Box) => (axis === 'h' ? b.x : b.y);
  const len = (b: Box) => (axis === 'h' ? b.w : b.h);
  us.sort((a, b) => pos(a.box) - pos(b.box));
  const first = us[0].box;
  const last = us[us.length - 1].box;
  const span = pos(last) + len(last) - pos(first);
  const total = us.reduce((s, u) => s + len(u.box), 0);
  const gap = (span - total) / (us.length - 1);
  let at = pos(first);
  return moves(
    us.map((u) => {
      const d = at - pos(u.box);
      at += len(u.box) + gap;
      return { members: u.members, d: (axis === 'h' ? [d, 0] : [0, d]) as [number, number] };
    }),
  );
}

export type { BlendMode };
