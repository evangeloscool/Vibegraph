/**
 * Type layers: editable text over the photo (point text, or a paragraph that wraps in a box).
 *
 * Text sits on top of every photo edit (it is not graded), like a type layer above the photo in
 * Photoshop. Positions are stored relative to the photo (content rect), so the same layer lands
 * in the same place in the preview and in a full-size export:
 *   x, y   centre of the text block, 0..1 of the photo's width / height
 *   size   font size as a share of the photo's height
 *   width  wrap width as a share of the photo's width (0 = point text, lines break only at Enter)
 * Shadow, outline and glow sizes are in ems, so they scale with the type.
 */

export type TextAlign = 'left' | 'center' | 'right';
export type TextBlend = 'source-over' | 'multiply' | 'screen' | 'overlay' | 'soft-light' | 'difference';

export interface TextLayer {
  id: string;
  text: string;
  visible: boolean;
  x: number;
  y: number;
  width: number;
  rotation: number; // degrees, clockwise
  font: string; // CSS font family list
  weight: number; // 100..900
  italic: boolean;
  caps: boolean; // ALL CAPS
  underline: boolean;
  size: number;
  lineHeight: number; // multiple of the size
  tracking: number; // letter spacing, 1/1000 em (Photoshop units)
  align: TextAlign;
  color: string;
  opacity: number; // 0..100
  blend: TextBlend;
  stroke: { on: boolean; color: string; width: number }; // width in em
  shadow: { on: boolean; color: string; opacity: number; blur: number; angle: number; distance: number }; // em
  glow: { on: boolean; color: string; opacity: number; size: number }; // em
  box: { on: boolean; color: string; opacity: number; pad: number; radius: number }; // pad in em, radius 0..1 of pad
}

const TEXT_DEFAULTS: Omit<TextLayer, 'id' | 'x' | 'y'> = {
  text: 'Your text',
  visible: true,
  width: 0,
  rotation: 0,
  font: 'Inter, "Segoe UI", system-ui, sans-serif',
  weight: 700,
  italic: false,
  caps: false,
  underline: false,
  size: 0.08,
  lineHeight: 1.15,
  tracking: 0,
  align: 'center',
  color: '#ffffff',
  opacity: 100,
  blend: 'source-over',
  stroke: { on: false, color: '#000000', width: 0.04 },
  shadow: { on: true, color: '#000000', opacity: 45, blur: 0.12, angle: 120, distance: 0.04 },
  glow: { on: false, color: '#ffd76a', opacity: 70, size: 0.25 },
  box: { on: false, color: '#000000', opacity: 60, pad: 0.35, radius: 0.3 },
};

/** Fonts offered in the panel. Families that ship with Windows first, generic fallbacks after. */
export const FONT_CHOICES: { label: string; family: string }[] = [
  { label: 'Inter / Segoe UI', family: 'Inter, "Segoe UI", system-ui, sans-serif' },
  { label: 'Arial', family: 'Arial, Helvetica, sans-serif' },
  { label: 'Bahnschrift', family: 'Bahnschrift, "DIN Alternate", "Arial Narrow", sans-serif' },
  { label: 'Verdana', family: 'Verdana, Geneva, sans-serif' },
  { label: 'Trebuchet MS', family: '"Trebuchet MS", sans-serif' },
  { label: 'Impact', family: 'Impact, "Haettenschweiler", "Arial Black", sans-serif' },
  { label: 'Arial Black', family: '"Arial Black", "Arial Bold", sans-serif' },
  { label: 'Georgia', family: 'Georgia, "Times New Roman", serif' },
  { label: 'Times New Roman', family: '"Times New Roman", Times, serif' },
  { label: 'Palatino', family: '"Palatino Linotype", Palatino, "Book Antiqua", serif' },
  { label: 'Garamond', family: 'Garamond, "EB Garamond", "Times New Roman", serif' },
  { label: 'Cambria', family: 'Cambria, Georgia, serif' },
  { label: 'Courier New', family: '"Courier New", Courier, monospace' },
  { label: 'Consolas', family: 'Consolas, "Cascadia Mono", monospace' },
  { label: 'Segoe Script', family: '"Segoe Script", "Brush Script MT", cursive' },
  { label: 'Brush Script', family: '"Brush Script MT", "Segoe Script", cursive' },
  { label: 'Ink Free', family: '"Ink Free", "Segoe Print", cursive' },
  { label: 'Comic Sans', family: '"Comic Sans MS", "Comic Neue", cursive' },
];

/** Quick looks for new text (title, caption, quote, …). */
export const TEXT_STYLES: { id: string; label: string; patch: Partial<TextLayer> }[] = [
  {
    id: 'title',
    label: 'Title',
    patch: {
      font: FONT_CHOICES[0].family,
      weight: 800,
      size: 0.1,
      tracking: -10,
      caps: false,
      box: { ...TEXT_DEFAULTS.box, on: false },
    },
  },
  {
    id: 'poster',
    label: 'Poster',
    patch: { font: FONT_CHOICES[5].family, weight: 400, size: 0.16, tracking: 20, caps: true, lineHeight: 0.95 },
  },
  {
    id: 'editorial',
    label: 'Editorial',
    patch: { font: FONT_CHOICES[7].family, weight: 400, italic: true, size: 0.09, tracking: 0, caps: false },
  },
  {
    id: 'caption',
    label: 'Caption',
    patch: {
      font: FONT_CHOICES[0].family,
      weight: 500,
      size: 0.035,
      tracking: 40,
      caps: true,
      shadow: { ...TEXT_DEFAULTS.shadow, on: false },
      box: { ...TEXT_DEFAULTS.box, on: true },
    },
  },
  {
    id: 'script',
    label: 'Script',
    patch: { font: FONT_CHOICES[14].family, weight: 400, size: 0.1, tracking: 0, caps: false },
  },
  {
    id: 'stamp',
    label: 'Outline',
    patch: {
      font: FONT_CHOICES[6].family,
      weight: 900,
      size: 0.12,
      caps: true,
      color: '#ffffff',
      stroke: { on: true, color: '#111111', width: 0.06 },
    },
  },
];

let seq = 0;
export function newTextLayer(x: number, y: number, patch: Partial<TextLayer> = {}): TextLayer {
  return {
    ...cloneText({ ...TEXT_DEFAULTS, id: '', x, y } as TextLayer),
    ...patch,
    id: `txt-${Date.now().toString(36)}-${(seq++).toString(36)}`,
    x,
    y,
  };
}

export function cloneText(t: TextLayer): TextLayer {
  return { ...t, stroke: { ...t.stroke }, shadow: { ...t.shadow }, glow: { ...t.glow }, box: { ...t.box } };
}
export function cloneTexts(list: TextLayer[] | undefined | null): TextLayer[] {
  return Array.isArray(list) ? list.map((t) => cloneText(normalizeText(t))) : [];
}
/** Fills in anything an older project file is missing. */
function normalizeText(t: Partial<TextLayer>): TextLayer {
  const d = TEXT_DEFAULTS;
  return {
    ...d,
    ...t,
    id: t.id ?? `txt-${Math.random().toString(36).slice(2, 8)}`,
    x: Number.isFinite(t.x) ? (t.x as number) : 0.5,
    y: Number.isFinite(t.y) ? (t.y as number) : 0.5,
    stroke: { ...d.stroke, ...(t.stroke ?? {}) },
    shadow: { ...d.shadow, ...(t.shadow ?? {}) },
    glow: { ...d.glow, ...(t.glow ?? {}) },
    box: { ...d.box, ...(t.box ?? {}) },
  } as TextLayer;
}

export function textLabel(t: TextLayer): string {
  const s = t.text.replace(/\s+/g, ' ').trim();
  return s ? (s.length > 28 ? s.slice(0, 27) + '…' : s) : 'Empty text';
}

// --- Layout ------------------------------------------------------------------------------

type Rect = { x: number; y: number; w: number; h: number };

interface TextLayout {
  lines: { text: string; width: number }[];
  /** Font size in canvas px. */
  px: number;
  /** Block size (unrotated) in canvas px. */
  w: number;
  h: number;
  lineH: number;
  font: string;
  spacing: number; // letter spacing, px
}

function cssFont(t: TextLayer, px: number): string {
  return `${t.italic ? 'italic ' : ''}${t.weight} ${px.toFixed(2)}px ${t.font}`;
}

let measureCtx: CanvasRenderingContext2D | null = null;
function mctx(): CanvasRenderingContext2D {
  measureCtx ??= document.createElement('canvas').getContext('2d')!;
  return measureCtx;
}

/** Lines and block size for the layer drawn into `rect` (the photo's area on that canvas). */
export function layoutText(t: TextLayer, rect: Rect): TextLayout {
  const px = Math.max(1, t.size * rect.h);
  const ctx = mctx();
  ctx.font = cssFont(t, px);
  const spacing = (t.tracking / 1000) * px;
  ctx.letterSpacing = `${spacing}px`;
  const src = t.caps ? t.text.toUpperCase() : t.text;
  const maxW = t.width > 0 ? t.width * rect.w : Infinity;
  const lines: { text: string; width: number }[] = [];
  const measure = (s: string) => ctx.measureText(s).width;
  for (const para of src.split('\n')) {
    if (!Number.isFinite(maxW)) {
      lines.push({ text: para, width: measure(para) });
      continue;
    }
    const words = para.split(/(\s+)/);
    let cur = '';
    for (const w of words) {
      const next = cur + w;
      if (cur && measure(next.trimEnd()) > maxW) {
        lines.push({ text: cur.trimEnd(), width: measure(cur.trimEnd()) });
        cur = w.trimStart();
        // a single word longer than the box: break it by characters
        while (cur && measure(cur) > maxW && cur.length > 1) {
          let k = cur.length - 1;
          while (k > 1 && measure(cur.slice(0, k)) > maxW) k--;
          lines.push({ text: cur.slice(0, k), width: measure(cur.slice(0, k)) });
          cur = cur.slice(k);
        }
      } else cur = next;
    }
    lines.push({ text: cur.trimEnd(), width: measure(cur.trimEnd()) });
  }
  ctx.letterSpacing = '0px';
  const lineH = px * t.lineHeight;
  const w = Number.isFinite(maxW) ? maxW : Math.max(px * 0.3, ...lines.map((l) => l.width));
  const h = lineH * Math.max(1, lines.length);
  return { lines, px, w, h, lineH, font: cssFont(t, px), spacing };
}

/** The block's four corners (canvas px), clockwise from top-left, after rotation. */
export function textCorners(t: TextLayer, rect: Rect, lay = layoutText(t, rect)): [number, number][] {
  const cx = rect.x + t.x * rect.w,
    cy = rect.y + t.y * rect.h;
  const pad = t.box.on ? t.box.pad * lay.px : 0;
  const hw = lay.w / 2 + pad,
    hh = lay.h / 2 + pad;
  const a = (t.rotation * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  return [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
}

/** Is canvas point (px, py) inside the layer's block (with a little slack)? */
export function hitText(t: TextLayer, rect: Rect, px: number, py: number, slack = 6): boolean {
  const lay = layoutText(t, rect);
  const cx = rect.x + t.x * rect.w,
    cy = rect.y + t.y * rect.h;
  const a = (-t.rotation * Math.PI) / 180;
  const dx = px - cx,
    dy = py - cy;
  const lx = dx * Math.cos(a) - dy * Math.sin(a),
    ly = dx * Math.sin(a) + dy * Math.cos(a);
  const pad = t.box.on ? t.box.pad * lay.px : 0;
  return Math.abs(lx) <= lay.w / 2 + pad + slack && Math.abs(ly) <= lay.h / 2 + pad + slack;
}

// --- Drawing -----------------------------------------------------------------------------

function rgba(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, alpha))})`;
}

/** Draws every visible layer (bottom first). `skipId` is left out (being edited on the canvas). */
export function drawTextLayers(
  ctx: CanvasRenderingContext2D,
  layers: TextLayer[],
  rect: Rect,
  skipId: string | null = null,
) {
  for (const t of layers)
    if (t.visible && t.id !== skipId && t.opacity > 0 && t.text.trim()) drawTextLayer(ctx, t, rect);
}

export function drawTextLayer(ctx: CanvasRenderingContext2D, t: TextLayer, rect: Rect) {
  const lay = layoutText(t, rect);
  const { px, lines, lineH, w, h } = lay;
  const cx = rect.x + t.x * rect.w,
    cy = rect.y + t.y * rect.h;

  // Draw the block on its own layer so opacity / blend apply to it as a whole
  const pad = Math.ceil(
    px *
      (1 +
        (t.glow.on ? t.glow.size * 2 : 0) +
        (t.shadow.on ? t.shadow.blur * 2 + t.shadow.distance : 0) +
        (t.box.on ? t.box.pad : 0)),
  );
  const bw = Math.ceil(w + pad * 2),
    bh = Math.ceil(h + pad * 2);
  if (bw * bh > 64e6) return;
  const off = document.createElement('canvas');
  off.width = bw;
  off.height = bh;
  const o = off.getContext('2d')!;
  o.font = lay.font;
  o.letterSpacing = `${lay.spacing}px`;
  o.textBaseline = 'middle';
  o.lineJoin = 'round';
  o.miterLimit = 2;

  const ox = pad,
    oy = pad; // block top-left inside `off`
  const lineX = (lw: number) => {
    // letter spacing adds a trailing gap after the last glyph: keep centred / right text balanced
    const ew = lw - lay.spacing;
    return t.align === 'left' ? ox : t.align === 'right' ? ox + w - ew : ox + (w - ew) / 2;
  };
  const eachLine = (fn: (s: string, x: number, y: number, lw: number) => void) =>
    lines.forEach((l, i) => fn(l.text, lineX(l.width), oy + lineH * (i + 0.5), l.width - lay.spacing));

  if (t.box.on) {
    const bp = t.box.pad * px;
    o.fillStyle = rgba(t.box.color, t.box.opacity / 100);
    o.beginPath();
    o.roundRect(ox - bp, oy - bp, w + bp * 2, h + bp * 2, Math.max(0, t.box.radius) * bp);
    o.fill();
  }

  const glyphs = (target: CanvasRenderingContext2D) => {
    if (t.stroke.on && t.stroke.width > 0) {
      target.lineWidth = t.stroke.width * px * 2; // half of it sits under the fill
      target.strokeStyle = t.stroke.color;
      eachLine((s, x, y) => target.strokeText(s, x, y));
    }
    target.fillStyle = t.color;
    eachLine((s, x, y) => target.fillText(s, x, y));
    if (t.underline) {
      target.fillStyle = t.color;
      const th = Math.max(1, px * 0.06);
      eachLine((s, x, y, lw) => s && target.fillRect(x, y + px * 0.38, lw, th));
    }
  };

  // Glow and drop shadow: draw the glyphs once with a shadow, offset far away so only the shadow lands
  const fx = (color: string, alpha: number, blur: number, dx: number, dy: number) => {
    const FAR = bw + bh + 1000;
    o.save();
    o.shadowColor = rgba(color, alpha);
    o.shadowBlur = blur;
    o.shadowOffsetX = dx + FAR;
    o.shadowOffsetY = dy;
    o.translate(-FAR, 0);
    glyphs(o);
    o.restore();
  };
  if (t.glow.on) fx(t.glow.color, t.glow.opacity / 100, t.glow.size * px, 0, 0);
  if (t.shadow.on) {
    const a = (t.shadow.angle * Math.PI) / 180;
    // Photoshop angle: direction the light comes from; the shadow falls the other way
    fx(
      t.shadow.color,
      t.shadow.opacity / 100,
      t.shadow.blur * px,
      -Math.cos(a) * t.shadow.distance * px,
      Math.sin(a) * t.shadow.distance * px,
    );
  }
  glyphs(o);

  ctx.save();
  ctx.globalAlpha = t.opacity / 100;
  ctx.globalCompositeOperation = t.blend;
  ctx.translate(cx, cy);
  ctx.rotate((t.rotation * Math.PI) / 180);
  ctx.drawImage(off, -w / 2 - pad, -h / 2 - pad);
  ctx.restore();
}

// --- The old one-line "Title text" (TypographyState) ----------------------------------------

/** Shape of the retired title overlay, still found in older projects, presets and history. */
export interface LegacyTitle {
  enabled: boolean;
  title: string;
  subtitle: string;
  position: 'top' | 'center' | 'bottom';
  style: 'editorial' | 'swiss' | 'mono';
  color: string;
}

const TITLE_FONTS: Record<LegacyTitle['style'], { family: string; weight: number }> = {
  editorial: { family: FONT_CHOICES[7].family, weight: 600 }, // Georgia
  swiss: { family: FONT_CHOICES[0].family, weight: 800 }, // Inter / Segoe UI
  mono: { family: FONT_CHOICES[13].family, weight: 700 }, // Consolas
};

/**
 * Title + subtitle as text layers, placed and styled like the old overlay drew them
 * (sizes and positions were in stage units: 54 / 640 px title, 14 px subtitle, 96 px from the top).
 */
export function titleToTextLayers(
  t: Pick<LegacyTitle, 'title' | 'subtitle' | 'position' | 'style' | 'color'>,
): TextLayer[] {
  const f = TITLE_FONTS[t.style] ?? TITLE_FONTS.editorial;
  const size = t.style === 'mono' ? 44 / 640 : t.style === 'swiss' ? 52 / 640 : 54 / 640;
  const baseline = t.position === 'center' ? 0.5 : t.position === 'bottom' ? 1 - 82 / 640 : 96 / 640;
  const shadow = { ...TEXT_DEFAULTS.shadow, on: true, opacity: 45, blur: 0.33, distance: 0 };
  const out: TextLayer[] = [
    newTextLayer(0.5, baseline - size * 0.32, {
      text: t.title || 'UNTITLED',
      font: f.family,
      weight: f.weight,
      size,
      color: t.color || '#ffffff',
      shadow,
    }),
  ];
  if (t.subtitle?.trim()) {
    const sub = 14 / 640;
    out.push(
      newTextLayer(0.5, baseline + 32 / 640 - sub * 0.32, {
        text: t.subtitle,
        font: FONT_CHOICES[13].family,
        weight: 500,
        size: sub,
        caps: true,
        tracking: 60,
        opacity: 85,
        color: t.color || '#ffffff',
        shadow: { ...shadow, blur: 1.2 },
      }),
    );
  }
  return out;
}
