import { makeCanvas } from '../util/canvas';
import { saveFile } from './saveFile';
/**
 * Photoshop files (.psd / .psb), through ag-psd.
 *
 * Save as PSD: the photo (with retouching and liquify) as the Background, every Vibegraph layer as a
 * pixel layer with its name, opacity, blend mode, visibility, clipping, layer mask and group folders,
 * then the text layers on top. Vibegraph's colour look applies to the whole picture, which PSD layers
 * can't express, so when there is one it goes in as a flattened "Vibegraph look" layer above the layers
 * (hide it to see and edit them as they are). The file's composite image is the finished picture.
 *
 * Open PSD: the bottom layer becomes the photo if it covers the canvas (a Background), otherwise the
 * photo starts see-through; every other pixel layer, group, mask, clipping mask, opacity and blend
 * mode comes in as a Vibegraph layer. Adjustment layers and layer effects are listed as not carried over;
 * text, smart objects and shapes come in as their pictures.
 */
import { readPsd, writePsd, type BlendMode as PsdBlend, type Layer as PsdLayer, type Psd } from 'ag-psd';
import { studio, type BlendMode, type StudioLayer } from '../studio.svelte';
import { layoutText, type TextBlend, type TextLayer } from '../text/textLayers';
import {
  FROM_PSD,
  TO_PSD,
  otherColorRgb,
  psdGradKind,
  psdGradStops,
  psdToStyle,
  psdToText,
  styleToPsd,
  textFxFits,
  textToPsd,
} from './psdFx';
import { hasStyle } from '../layers/layerStyles';
import { addPatternRgba, getPattern, patternRgba } from '../layers/patternLibrary.svelte';
import { paintGradient } from '../layers/styleGradient';
import type { AdjustmentLayer, SelectiveColorAdjustment } from 'ag-psd';
import { addLut, cubeText, getLut, parse3dl, parseCube, parseLook, type CubeLut } from '../color/lut';
import {
  SEL_RANGES,
  adjustLabel,
  defaultAdjust,
  hexRgb,
  type AdjustSpec,
  type LevelsChannel,
} from '../layers/adjustLayers';

// ---------------------------------------------------------------------------
// adjustment layers ↔ Photoshop adjustment layers
// ---------------------------------------------------------------------------

const hex = (r: number, g: number, b: number) =>
  '#' +
  [r, g, b]
    .map((v) =>
      Math.round(Math.max(0, Math.min(255, v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');
function colorHex(c: unknown, fallback: string): string {
  const o = c as Record<string, number> | undefined;
  if (!o) return fallback;
  if (typeof o.r === 'number') return hex(o.r, o.g, o.b);
  if (typeof o.fr === 'number') return hex(o.fr * 255, o.fg * 255, o.fb * 255);
  if (typeof o.c === 'number' && typeof o.k === 'number')
    return hex(
      255 * (1 - o.c / 100) * (1 - o.k / 100),
      255 * (1 - o.m / 100) * (1 - o.k / 100),
      255 * (1 - o.y / 100) * (1 - o.k / 100),
    );
  const rgb = otherColorRgb(o);
  return rgb ? hex(rgb[0], rgb[1], rgb[2]) : fallback;
}
const rgbOf = (h: string) => {
  const [r, g, b] = hexRgb(h);
  return { r, g, b };
};

/** Vibegraph adjustment → ag-psd adjustment. */
function toPsdAdjust(a: AdjustSpec): AdjustmentLayer {
  switch (a.kind) {
    case 'brightness':
      return {
        type: 'brightness/contrast',
        brightness: a.brightness ?? 0,
        contrast: a.contrast ?? 0,
        useLegacy: !!a.legacy,
      };
    case 'levels':
      return {
        type: 'levels',
        channels: (a.levels ?? defaultAdjust('levels').levels!).map((c) => ({
          shadowInput: c.inBlack,
          highlightInput: c.inWhite,
          shadowOutput: c.outBlack,
          highlightOutput: c.outWhite,
          midtoneInput: c.gamma,
        })),
      };
    case 'curves': {
      const cv = a.curves ?? defaultAdjust('curves').curves!;
      return {
        type: 'curves',
        channels: [cv.rgb, cv.r, cv.g, cv.b].map((ps) =>
          ps.map((p) => ({ input: Math.round(p.x * 255), output: Math.round(p.y * 255) })),
        ),
      };
    }
    case 'exposure':
      return { type: 'exposure', exposure: a.exposure ?? 0, offset: a.offset ?? 0, gamma: a.gammaCorrection ?? 1 };
    case 'vibrance':
      return { type: 'vibrance', vibrance: a.vibrance ?? 0, saturation: a.saturation ?? 0 };
    case 'hueSat':
      return a.colorize
        ? {
            type: 'hue/saturation',
            colorize: true,
            colorization: { hue: a.hue ?? 0, saturation: a.saturation ?? 25, lightness: a.lightness ?? 0 },
            master: { hue: 0, saturation: 0, lightness: 0 },
          }
        : {
            type: 'hue/saturation',
            colorize: false,
            master: { hue: a.hue ?? 0, saturation: a.saturation ?? 0, lightness: a.lightness ?? 0 },
            ...(a.hueRanges?.length === 6
              ? Object.fromEntries(HUE_RANGE_KEYS.map((k, i) => [k, { ...a.hueRanges![i] }]))
              : {}),
          };
    case 'colorBalance': {
      const b = a.balance ?? defaultAdjust('colorBalance').balance!;
      const v = (t: [number, number, number]) => ({ cyanRed: t[0], magentaGreen: t[1], yellowBlue: t[2] });
      return {
        type: 'color balance',
        shadows: v(b.shadows),
        midtones: v(b.midtones),
        highlights: v(b.highlights),
        preserveLuminosity: a.preserveLuminosity !== false,
      };
    }
    case 'blackWhite': {
      const w = a.bw ?? defaultAdjust('blackWhite').bw!;
      return { type: 'black & white', ...w, useTint: !!a.tint, tintColor: rgbOf(a.tint ?? '#e1d3b3') };
    }
    case 'lookup': {
      const lut = getLut(a.lutId);
      if (!lut) return { type: 'color lookup', lookupType: '3dlut', name: a.lutName ?? '' };
      // Photoshop keeps the whole .cube file inside the layer
      return {
        type: 'color lookup',
        lookupType: '3dlut',
        name: lut.name,
        dither: true,
        lutFormat: 'cube',
        dataOrder: 'rgb',
        tableOrder: 'rgb',
        lut3DFileData: new TextEncoder().encode(cubeText(lut)),
        lut3DFileName: `${lut.name}.cube`,
      };
    }
    case 'channelMixer': {
      const m = a.mixer ?? defaultAdjust('channelMixer').mixer!;
      const ch = (v: [number, number, number, number]) => ({ red: v[0], green: v[1], blue: v[2], constant: v[3] });
      return {
        type: 'channel mixer',
        monochrome: !!a.monochrome,
        red: ch(m.red),
        green: ch(m.green),
        blue: ch(m.blue),
        gray: ch(m.gray),
      };
    }
    case 'selective': {
      const sel = a.selective ?? defaultAdjust('selective').selective!;
      const out: SelectiveColorAdjustment = { type: 'selective color', mode: a.absolute ? 'absolute' : 'relative' };
      for (const r of SEL_RANGES) {
        const [c, m, y, k] = sel[r];
        if (c || m || y || k) out[r] = { c, m, y, k };
      }
      return out;
    }
    case 'photoFilter':
      return {
        type: 'photo filter',
        color: rgbOf(a.color ?? '#ec8a00'),
        density: (a.density ?? 25) / 100,
        preserveLuminosity: a.preserveLuminosity !== false,
      };
    case 'invert':
      return { type: 'invert' };
    case 'posterize':
      return { type: 'posterize', levels: a.steps ?? 4 };
    case 'threshold':
      return { type: 'threshold', level: a.level ?? 128 };
    case 'gradientMap': {
      const stops = [...(a.stops ?? [])].sort((p, q) => p.pos - q.pos);
      return {
        type: 'gradient map',
        name: 'Vibegraph',
        gradientType: 'solid',
        reverse: !!a.reverse,
        smoothness: 1,
        colorStops: stops.map((st) => ({ color: rgbOf(st.color), location: st.pos, midpoint: 0.5 })),
        opacityStops: [
          { opacity: 1, location: 0, midpoint: 0.5 },
          { opacity: 1, location: 1, midpoint: 0.5 },
        ],
      };
    }
  }
}

/** ag-psd adjustment → Vibegraph adjustment (null for kinds Vibegraph doesn't have). */
const HUE_RANGE_KEYS = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'] as const;

/** A short hash of a LUT file's bytes (FNV-1a). */
function lutHash(b: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193);
  return (h >>> 0).toString(36) + b.length.toString(36);
}

function fromPsdAdjust(x: AdjustmentLayer): AdjustSpec | null {
  switch (x.type) {
    case 'brightness/contrast':
      return {
        kind: 'brightness',
        brightness: x.brightness ?? 0,
        contrast: x.contrast ?? 0,
        ...(x.useLegacy ? { legacy: true } : {}),
      };
    case 'levels': {
      const d = defaultAdjust('levels').levels!;
      const ch = (i: number): LevelsChannel => {
        const c = x.channels?.[i];
        return c
          ? {
              inBlack: c.shadowInput ?? 0,
              inWhite: c.highlightInput ?? 255,
              outBlack: c.shadowOutput ?? 0,
              outWhite: c.highlightOutput ?? 255,
              gamma: c.midtoneInput || 1,
            }
          : d[i];
      };
      return { kind: 'levels', levels: [ch(0), ch(1), ch(2), ch(3)] };
    }
    case 'curves': {
      const line = [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ];
      const ch = (i: number) => {
        if (x.values?.[i]?.length === 256) {
          // drawn with the pencil: sample the table into points
          const v = x.values[i];
          return Array.from({ length: 9 }, (_, k) => ({
            x: k / 8,
            y: (v[Math.round((k / 8) * 255)] ?? (k / 8) * 255) / 255,
          }));
        }
        const c = x.channels?.[i];
        return c && c.length >= 2 ? c.map((p) => ({ x: p.input / 255, y: p.output / 255 })) : line;
      };
      return { kind: 'curves', curves: { rgb: ch(0), r: ch(1), g: ch(2), b: ch(3) } };
    }
    case 'exposure':
      return { kind: 'exposure', exposure: x.exposure ?? 0, offset: x.offset ?? 0, gammaCorrection: x.gamma || 1 };
    case 'vibrance':
      return { kind: 'vibrance', vibrance: x.vibrance ?? 0, saturation: x.saturation ?? 0 };
    case 'hue/saturation':
      return x.colorize
        ? {
            kind: 'hueSat',
            colorize: true,
            hue: x.colorization?.hue ?? 0,
            saturation: x.colorization?.saturation ?? 25,
            lightness: x.colorization?.lightness ?? 0,
          }
        : {
            kind: 'hueSat',
            colorize: false,
            hue: x.master?.hue ?? 0,
            saturation: x.master?.saturation ?? 0,
            lightness: x.master?.lightness ?? 0,
            ...(HUE_RANGE_KEYS.every((k) => x[k])
              ? {
                  hueRanges: HUE_RANGE_KEYS.map((k) => {
                    const q = x[k]!;
                    return {
                      a: q.a,
                      b: q.b,
                      c: q.c,
                      d: q.d,
                      hue: q.hue ?? 0,
                      saturation: q.saturation ?? 0,
                      lightness: q.lightness ?? 0,
                    };
                  }),
                }
              : {}),
          };
    case 'color balance': {
      const v = (t?: { cyanRed: number; magentaGreen: number; yellowBlue: number }): [number, number, number] =>
        t ? [t.cyanRed ?? 0, t.magentaGreen ?? 0, t.yellowBlue ?? 0] : [0, 0, 0];
      return {
        kind: 'colorBalance',
        balance: { shadows: v(x.shadows), midtones: v(x.midtones), highlights: v(x.highlights) },
        preserveLuminosity: x.preserveLuminosity !== false,
      };
    }
    case 'black & white': {
      const d = defaultAdjust('blackWhite').bw!;
      return {
        kind: 'blackWhite',
        bw: {
          reds: x.reds ?? d.reds,
          yellows: x.yellows ?? d.yellows,
          greens: x.greens ?? d.greens,
          cyans: x.cyans ?? d.cyans,
          blues: x.blues ?? d.blues,
          magentas: x.magentas ?? d.magentas,
        },
        tint: x.useTint ? colorHex(x.tintColor, '#e1d3b3') : null,
      };
    }
    case 'color lookup': {
      if (x.lookupType && x.lookupType !== '3dlut') return null; // colour profiles: not supported
      // no LUT picked in Photoshop: changes nothing, comes in empty (pick one in Vibegraph)
      if (!x.lut3DFileData) return { kind: 'lookup' };
      const fileName = x.lut3DFileName || x.name || 'LUT';
      const text = new TextDecoder().decode(x.lut3DFileData);
      let lut: CubeLut;
      try {
        lut =
          x.lutFormat === '3dl'
            ? parse3dl(text, fileName)
            : x.lutFormat === 'look'
              ? parseLook(text, fileName)
              : parseCube(text, fileName);
      } catch {
        return null;
      }
      // the same LUT opened twice keeps one copy in the library
      lut.id = `lut-psd-${lutHash(x.lut3DFileData)}`;
      if (x.name) lut.name = x.name.replace(/\.(cube|3dl|look)$/i, '').slice(0, 40);
      if (!getLut(lut.id)) addLut(lut);
      return { kind: 'lookup', lutId: lut.id, lutName: lut.name };
    }
    case 'channel mixer': {
      const d = defaultAdjust('channelMixer');
      const ch = (
        v: { red: number; green: number; blue: number; constant: number } | undefined,
        f: [number, number, number, number],
      ): [number, number, number, number] => (v ? [v.red ?? 0, v.green ?? 0, v.blue ?? 0, v.constant ?? 0] : f);
      const m = d.mixer!;
      // Photoshop keeps the grey mix in the red slot for monochrome files without a gray entry
      const gray = x.gray ? ch(x.gray, m.gray) : x.monochrome && x.red ? ch(x.red, m.gray) : m.gray;
      return {
        kind: 'channelMixer',
        monochrome: !!x.monochrome,
        mixer: { red: ch(x.red, m.red), green: ch(x.green, m.green), blue: ch(x.blue, m.blue), gray },
      };
    }
    case 'selective color': {
      const spec = defaultAdjust('selective');
      for (const r of SEL_RANGES) {
        const v = x[r];
        if (v) spec.selective![r] = [v.c ?? 0, v.m ?? 0, v.y ?? 0, v.k ?? 0];
      }
      spec.absolute = x.mode === 'absolute';
      return spec;
    }
    case 'photo filter':
      return {
        kind: 'photoFilter',
        color: colorHex(x.color, '#ec8a00'),
        density: Math.round((x.density ?? 0.25) * 100),
        preserveLuminosity: x.preserveLuminosity !== false,
      };
    case 'invert':
      return { kind: 'invert' };
    case 'posterize':
      return { kind: 'posterize', steps: x.levels ?? 4 };
    case 'threshold':
      return { kind: 'threshold', level: x.level ?? 128 };
    case 'gradient map': {
      const stops = (x.colorStops ?? []).map((st) => ({ pos: st.location, color: colorHex(st.color, '#808080') }));
      return {
        kind: 'gradientMap',
        stops: stops.length >= 2 ? stops : defaultAdjust('gradientMap').stops,
        reverse: !!x.reverse,
      };
    }
    default:
      return null;
  }
}

export const isPsdFile = (f: File) => /\.(psd|psb)$/i.test(f.name);

/** The part of a canvas that has any pixels, or null when it's empty. */
function trim(c: HTMLCanvasElement): { canvas: HTMLCanvasElement; left: number; top: number } | null {
  const { width: W, height: H } = c;
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, W, H).data;
  let x0 = W,
    y0 = H,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < H; y++) {
    const row = y * W * 4;
    let any = false;
    for (let x = 0; x < W; x++)
      if (d[row + x * 4 + 3]) {
        any = true;
        if (x < x0) x0 = x;
        break;
      }
    if (!any) continue;
    for (let x = W - 1; x >= 0; x--)
      if (d[row + x * 4 + 3]) {
        if (x > x1) x1 = x;
        break;
      }
    if (y < y0) y0 = y;
    y1 = y;
  }
  if (x1 < 0) return null;
  if (x0 === 0 && y0 === 0 && x1 === W - 1 && y1 === H - 1) return { canvas: c, left: 0, top: 0 };
  const out = makeCanvas(x1 - x0 + 1, y1 - y0 + 1);
  out.getContext('2d')!.drawImage(c, -x0, -y0);
  return { canvas: out, left: x0, top: y0 };
}

async function loadImg(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

/** Vibegraph mask (its alpha is what shows) → PSD mask (grey: white shows). */
async function psdMask(l: StudioLayer, W: number, H: number): Promise<PsdLayer['mask'] | undefined> {
  if (!l.maskDataUrl) return undefined;
  const img = await loadImg(l.maskDataUrl);
  const c = makeCanvas(W, H);
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(img, 0, 0, W, H);
  const id = x.getImageData(0, 0, W, H);
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    d[i] = d[i + 1] = d[i + 2] = a;
    d[i + 3] = 255;
  }
  x.putImageData(id, 0, 0);
  return { canvas: c, left: 0, top: 0, right: W, bottom: H, defaultColor: 0, disabled: !l.maskEnabled };
}

function changedCrop() {
  const t = studio.transform;
  const cr = studio.contentRect;
  return (
    t.w < cr.w - 1e-3 || t.h < cr.h - 1e-3 || Math.abs(t.straighten) > 1e-3 || t.rotation90 !== 0 || t.flipH || t.flipV
  );
}

/** Mean difference between two same-size canvases, on a small copy (0–255). */
function difference(a: HTMLCanvasElement, b: HTMLCanvasElement): number {
  const w = 96,
    h = Math.max(1, Math.round((96 * a.height) / a.width));
  const read = (c: HTMLCanvasElement) => {
    const s = makeCanvas(w, h);
    const x = s.getContext('2d', { willReadFrequently: true })!;
    x.fillStyle = '#808080';
    x.fillRect(0, 0, w, h);
    x.drawImage(c, 0, 0, w, h);
    return x.getImageData(0, 0, w, h).data;
  };
  const da = read(a),
    db = read(b);
  let s = 0;
  for (let i = 0; i < da.length; i += 4)
    s += Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]);
  return s / ((da.length / 4) * 3);
}

async function urlToCanvas(url: string): Promise<HTMLCanvasElement> {
  const img = await loadImg(url);
  const c = makeCanvas(img.naturalWidth, img.naturalHeight);
  c.getContext('2d')!.drawImage(img, 0, 0);
  return c;
}

/** Builds the PSD file for the open document. */
async function buildPsd(): Promise<{ buffer: ArrayBuffer; layers: number; look: boolean; fxNotes: string[] }> {
  const R = studio.psdRender;
  if (!R || !studio.hasImage) throw new Error('Open a photo first');
  const { width: W, height: H } = studio.imageDimensions;
  const base = R.base();
  if (!base) throw new Error('The photo is still loading');
  const renderLayer = R.layer;
  let count = 0;
  const baked = new Set<string>(); // effects PSD can't hold: baked into the layer's pixels
  const skipped = new Set<string>(); // ...on groups: left out

  const all = studio.layers;
  const ids = new Set(all.map((l) => l.id));
  const parentOf = (l: StudioLayer) => (l.groupId && ids.has(l.groupId) ? l.groupId : null);

  async function groupMaskOut(l: StudioLayer): Promise<Partial<PsdLayer>> {
    const mask = l.maskEnabled && l.maskDataUrl ? await psdMask(l, W, H) : null;
    return mask ? { mask } : {};
  }

  async function level(gid: string | null): Promise<PsdLayer[]> {
    const out: PsdLayer[] = [];
    for (const l of all.filter((x) => parentOf(x) === gid)) {
      const common: PsdLayer = {
        name: l.name || 'Layer',
        opacity: l.opacity / 100,
        hidden: l.visible === false,
        clipping: !!l.clip,
      };
      if (l.kind === 'group') {
        const fx = hasStyle(l.style) ? styleToPsd(l.style) : null;
        for (const k of fx?.skip ?? []) skipped.add(k);
        out.push({
          ...common,
          blendMode: l.passThrough && l.blendMode === 'source-over' ? 'pass through' : TO_PSD[l.blendMode],
          opened: !l.collapsed,
          ...(fx?.effects ? { effects: fx.effects } : {}),
          ...(fx?.fillOpacity !== undefined ? { fillOpacity: fx.fillOpacity } : {}),
          ...(fx?.interiorAsGroup ? { blendInteriorElements: true } : {}),
          ...(await groupMaskOut(l)),
          children: await level(l.id),
        });
        continue;
      }
      if (l.kind === 'adjust') {
        if (!l.adjust) continue;
        const layer: PsdLayer = {
          ...common,
          blendMode: TO_PSD[l.blendMode] ?? 'normal',
          adjustment: toPsdAdjust(l.adjust),
        };
        const mask = await psdMask(l, W, H);
        if (mask) layer.mask = mask;
        out.push(layer);
        count++;
        continue;
      }
      // the layer on its own: full strength, normal, unmasked (those go in as PSD settings);
      // its style goes in as live PSD effects, unless it has one PSD can't hold (then it's baked in)
      const fx = hasStyle(l.style) ? styleToPsd(l.style) : null;
      const bake = !!fx?.skip.length;
      if (bake) for (const k of fx!.skip) baked.add(k);
      const solo: StudioLayer = {
        ...l,
        visible: true,
        opacity: 100,
        blendMode: 'source-over',
        clip: false,
        groupId: null,
        maskEnabled: false,
        ...(bake ? {} : { style: undefined }),
      };
      const t = trim(renderLayer(solo));
      const layer: PsdLayer = { ...common, blendMode: TO_PSD[l.blendMode] ?? 'normal' };
      // Photoshop has no such blend mode: kept, but hidden, so it can't show as a black shape
      if (l.blendMode === 'destination-out') layer.hidden = true;
      if (fx && !bake) {
        if (fx.effects) layer.effects = fx.effects;
        if (fx.fillOpacity !== undefined) layer.fillOpacity = fx.fillOpacity;
        if (fx.interiorAsGroup) layer.blendInteriorElements = true;
      }
      if (t) Object.assign(layer, { canvas: t.canvas, left: t.left, top: t.top });
      const mask = await psdMask(l, W, H);
      if (mask) layer.mask = mask;
      out.push(layer);
      count++;
    }
    return out;
  }

  const children: PsdLayer[] = [{ name: 'Background', canvas: base, left: 0, top: 0 }];
  children.push(...(await level(null)));

  // the colour look, flattened, when there is one
  let look = false;
  const final = studio.getNativeExportDataUrl?.({ noCrop: true });
  const noText = studio.getNativeExportDataUrl?.({ noCrop: true, noText: true });
  if (noText?.dataUrl && noText.width === W && noText.height === H) {
    const looked = await urlToCanvas(noText.dataUrl);
    const plain = studio.renderPixelLayer?.(Math.max(W, H));
    if (plain && difference(looked, plain) > 1.2) {
      children.push({
        name: 'Vibegraph look (flattened, hide to edit the layers below)',
        canvas: looked,
        left: 0,
        top: 0,
      });
      look = true;
    }
  }

  // text on top, as Vibegraph draws it: editable type layers (stroke, shadow, glow as layer effects)
  for (const t of studio.textLayers as TextLayer[]) {
    if (!t.text.trim()) continue;
    const name = `${t.text.replace(/\s+/g, ' ').trim().slice(0, 48) || 'Text'}`;
    if (t.box.on) {
      // Photoshop type has no backing box: it goes in as its own layer under the text
      const boxOnly: TextLayer = {
        ...t,
        visible: true,
        opacity: 100,
        color: 'rgba(0,0,0,0)',
        underline: false,
        stroke: { ...t.stroke, on: false },
        shadow: { ...t.shadow, on: false },
        glow: { ...t.glow, on: false },
      };
      const bt = trim(R.text(boxOnly));
      if (bt)
        children.push({
          name: `${name} (box)`,
          opacity: t.opacity / 100,
          hidden: !t.visible,
          blendMode: TO_PSD[t.blend as BlendMode] ?? 'normal',
          canvas: bt.canvas,
          left: bt.left,
          top: bt.top,
        });
    }
    const glyphsOnly: TextLayer = {
      ...t,
      visible: true,
      opacity: 100,
      box: { ...t.box, on: false },
      stroke: { ...t.stroke, on: false },
      shadow: { ...t.shadow, on: false },
      glow: { ...t.glow, on: false },
    };
    const tr = trim(R.text(glyphsOnly));
    const lay = layoutText(t, { x: 0, y: 0, w: W, h: H });
    const data = textToPsd(t, W, H, lay);
    const layer: PsdLayer = {
      name,
      opacity: t.opacity / 100,
      hidden: !t.visible,
      blendMode: TO_PSD[t.blend as BlendMode] ?? 'normal',
      text: data.text,
    };
    if (data.effects) layer.effects = data.effects;
    if (tr) Object.assign(layer, { canvas: tr.canvas, left: tr.left, top: tr.top });
    children.push(layer);
    count++;
  }

  const psd: Psd = { width: W, height: H, children };
  // picture tiles the pattern overlays use, saved once in the file
  const patIds = new Set<string>();
  const findPats = (list: PsdLayer[] | undefined) =>
    list?.forEach((l) => {
      const id = l.effects?.patternOverlay?.pattern?.id;
      if (id) patIds.add(id);
      findPats(l.children);
    });
  findPats(children);
  const patterns = [...patIds].flatMap((id) => {
    const p = patternRgba(id);
    return p ? [{ name: p.name, id, x: p.h, y: p.w, bounds: { x: 0, y: 0, w: p.w, h: p.h }, data: p.data }] : [];
  });
  if (patterns.length) psd.patterns = patterns;
  if (final?.dataUrl && final.width === W && final.height === H) psd.canvas = await urlToCanvas(final.dataUrl);
  const buffer = writePsd(psd, { generateThumbnail: true, psb: W > 30000 || H > 30000 });
  const fxNotes = [
    ...[...baked].map((k) => `${k} baked into the pixels`),
    ...[...skipped].map((k) => `${k} on groups left out`),
  ];
  return { buffer, layers: count, look, fxNotes };
}

/** Save as PSD: downloads <name>.psd. */
export async function saveAsPsd(): Promise<boolean> {
  if (!studio.hasImage) {
    studio.showToast('Open a photo before saving a PSD', 'info', 2000);
    return false;
  }
  studio.showToast('Saving PSD…', 'info', 60000);
  await new Promise((r) => setTimeout(r, 30));
  try {
    const { buffer, layers, look, fxNotes } = await buildPsd();
    const big = studio.imageDimensions.width > 30000 || studio.imageDimensions.height > 30000;
    const name = `${(studio.documentName ?? 'vibegraph').replace(/\.(vibegraph|vibergraph|psd|psb|png|jpe?g|jfif|webp|gif|bmp|avif|tiff?)$/i, '').trim() || 'vibegraph'}.${big ? 'psb' : 'psd'}`;
    const saved = await saveFile(name, new Blob([buffer], { type: 'image/vnd.adobe.photoshop' }));
    if (!saved) {
      studio.toastMessage = null;
      return false;
    }
    const notes = [`${layers} layer${layers === 1 ? '' : 's'}`, ...fxNotes];
    if (look) notes.push('colour look as a flattened top layer');
    if (changedCrop()) notes.push('uncropped (the crop stays in Vibegraph)');
    studio.showToast(`Saved ${saved}: ${notes.join(' · ')}`, 'success', 4200);
    return true;
  } catch (e) {
    studio.showToast(`PSD save failed: ${e instanceof Error ? e.message : String(e)}`, 'error', 3600);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Open
// ---------------------------------------------------------------------------

/** A PSD layer as a full-size canvas (Vibegraph layers cover the whole photo). */
function placed(l: PsdLayer, W: number, H: number): HTMLCanvasElement | null {
  if (!l.canvas) return null;
  const c = makeCanvas(W, H);
  c.getContext('2d')!.drawImage(l.canvas, l.left ?? 0, l.top ?? 0);
  return c;
}

/** A layer's vector path (shape or vector mask) as canvas paths: what adds and what cuts away. */
function vectorPaths(l: PsdLayer): { add: Path2D; cut: Path2D; rule: CanvasFillRule; cuts: boolean } | null {
  const vm = l.vectorMask;
  if (!vm?.paths?.length || vm.disable) return null;
  const add = new Path2D(),
    cut = new Path2D();
  let any = false,
    cuts = false;
  let rule: CanvasFillRule = 'nonzero';
  for (const p of vm.paths) {
    const k = p.knots;
    if (!k?.length) continue;
    // points: [in x, in y, anchor x, anchor y, out x, out y], in pixels
    const path = p.operation === 'subtract' ? cut : add;
    path.moveTo(k[0].points[2], k[0].points[3]);
    const n = p.open ? k.length - 1 : k.length;
    for (let i = 0; i < n; i++) {
      const a = k[i].points,
        b = k[(i + 1) % k.length].points;
      path.bezierCurveTo(a[4], a[5], b[0], b[1], b[2], b[3]);
    }
    path.closePath();
    if (p.fillRule === 'even-odd') rule = 'evenodd';
    if (p.operation === 'subtract') cuts = true;
    else any = true;
  }
  return any ? { add, cut, rule, cuts } : null;
}

/** 32-bit documents keep shape colours as linear light; shown on screen they're gamma-encoded. */
let linearColours = false;
function shapeColour(c: unknown): string {
  const h = colorHex(c, '#808080');
  if (!linearColours) return h;
  const enc = (v: number) => {
    const x = v / 255;
    return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055));
  };
  const n = parseInt(h.slice(1), 16);
  return hex(enc((n >> 16) & 255), enc((n >> 8) & 255), enc(n & 255));
}

/** A fill layer's or shape's content (colour, gradient or pattern) painted over the whole canvas, laid out on `box`. */
function contentCanvas(
  c: NonNullable<PsdLayer['vectorFill']>,
  W: number,
  H: number,
  box: { x: number; y: number; w: number; h: number },
  ref?: { x: number; y: number },
): HTMLCanvasElement {
  const out = makeCanvas(W, H);
  const x = out.getContext('2d')!;
  if (c.type === 'color') {
    x.fillStyle = shapeColour(c.color);
    x.fillRect(0, 0, W, H);
  } else if (c.type === 'pattern') {
    const tile = getPattern(c.id);
    const pat = tile ? x.createPattern(tile.canvas, 'repeat') : null;
    if (pat) {
      const sc = c.scale ?? 1,
        r = (-(c.angle ?? 0) * Math.PI) / 180;
      // linked with the layer (the default): the tiling starts at the layer's reference point, plus the phase
      const linked = c.align !== false;
      const ox = (linked ? (ref?.x ?? 0) : 0) + (c.phase?.x ?? 0),
        oy = (linked ? (ref?.y ?? 0) : 0) + (c.phase?.y ?? 0);
      pat.setTransform(
        new DOMMatrix([Math.cos(r) * sc, Math.sin(r) * sc, -Math.sin(r) * sc, Math.cos(r) * sc, ox, oy]),
      );
      x.fillStyle = pat;
    } else x.fillStyle = '#808080';
    x.fillRect(0, 0, W, H);
  } else {
    const stops = psdGradStops(c, c.reverse).map((s) =>
      linearColours ? { ...s, color: shapeColour(rgbOf(s.color)) } : s,
    );
    paintGradient(
      x,
      W,
      H,
      {
        stops,
        kind: psdGradKind(c.style),
        angle: c.angle ?? 90,
        scale: Math.round((c.scale ?? 1) * 100),
        align: c.align !== false,
        offsetX: c.offset?.x ?? 0,
        offsetY: c.offset?.y ?? 0,
      },
      c.align !== false ? box : { x: 0, y: 0, w: W, h: H },
    );
  }
  return out;
}

/** Bounds of a vector path's anchors. */
function pathBox(l: PsdLayer, W: number, H: number) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const p of l.vectorMask?.paths ?? [])
    for (const k of p.knots ?? []) {
      x0 = Math.min(x0, k.points[2]);
      x1 = Math.max(x1, k.points[2]);
      y0 = Math.min(y0, k.points[3]);
      y1 = Math.max(y1, k.points[3]);
    }
  return Number.isFinite(x0)
    ? { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) }
    : { x: 0, y: 0, w: W, h: H };
}

/** A shape layer that came without pixels: its path drawn with its fill and stroke. */
function rasterShape(l: PsdLayer, W: number, H: number): HTMLCanvasElement | null {
  const vp = vectorPaths(l);
  // a fill layer without a path covers the whole canvas
  if (!vp) {
    if (!l.vectorFill || l.vectorMask?.paths?.length) return null;
    return contentCanvas(l.vectorFill, W, H, { x: 0, y: 0, w: W, h: H }, l.referencePoint);
  }
  if (!l.vectorFill && !l.vectorStroke) return null;
  const box = pathBox(l, W, H);
  const c = makeCanvas(W, H);
  const x = c.getContext('2d')!;
  const st = l.vectorStroke;
  if (l.vectorFill && st?.fillEnabled !== false) {
    // the content, kept to the shape
    const m = makeCanvas(W, H);
    const mx = m.getContext('2d')!;
    mx.fill(vp.add, vp.rule);
    mx.globalCompositeOperation = 'source-in';
    mx.drawImage(contentCanvas(l.vectorFill, W, H, box, l.referencePoint), 0, 0);
    x.drawImage(m, 0, 0);
  }
  if (st?.strokeEnabled && st.content && (st.lineWidth?.value ?? 0) > 0) {
    const lw = st.lineWidth!.value;
    const s = makeCanvas(W, H);
    const sx = s.getContext('2d')!;
    sx.strokeStyle = '#000';
    sx.lineJoin = st.lineJoinType === 'round' ? 'round' : st.lineJoinType === 'bevel' ? 'bevel' : 'miter';
    sx.lineCap = st.lineCapType === 'round' ? 'round' : st.lineCapType === 'square' ? 'square' : 'butt';
    sx.lineWidth = st.lineAlignment === 'center' ? lw : lw * 2;
    sx.stroke(vp.add);
    // inside / outside: keep the half on that side of the edge
    if (st.lineAlignment === 'inside' || st.lineAlignment === 'outside') {
      sx.globalCompositeOperation = st.lineAlignment === 'inside' ? 'destination-in' : 'destination-out';
      sx.fill(vp.add, vp.rule);
    }
    // the stroke's own content (colour, gradient or pattern) inside the stroke line
    sx.globalCompositeOperation = 'source-in';
    sx.drawImage(contentCanvas(st.content, W, H, box, l.referencePoint), 0, 0);
    x.globalAlpha = st.opacity ?? 1;
    x.drawImage(s, 0, 0);
    x.globalAlpha = 1;
  }
  if (vp.cuts) {
    x.globalCompositeOperation = 'destination-out';
    x.fill(vp.cut, vp.rule);
  }
  return c;
}

const hasVibegraphMask = (l: PsdLayer) =>
  (!!l.mask?.canvas && !l.mask.fromVectorData && !l.mask.disabled) ||
  (!l.vectorFill && !l.vectorStroke && !!l.vectorMask?.paths?.length && !l.vectorMask.disable);

/** PSD mask (grey, white shows) → Vibegraph mask (alpha shows); a vector mask on a picture layer is drawn in. */
function vibegraphMask(l: PsdLayer, W: number, H: number): string | null {
  const m = l.mask;
  const raster = !!m?.canvas && !m.fromVectorData && !m.disabled;
  // a pure vector mask (not a shape layer's own outline)
  const vp = !l.vectorFill && !l.vectorStroke ? vectorPaths(l) : null;
  if (!raster && !vp) return null;
  const c = makeCanvas(W, H);
  const x = c.getContext('2d', { willReadFrequently: true })!;
  if (raster) {
    const dc = m!.defaultColor ?? 0;
    x.fillStyle = `rgb(${dc},${dc},${dc})`;
    x.fillRect(0, 0, W, H);
    x.drawImage(m!.canvas!, m!.left ?? 0, m!.top ?? 0);
  } else {
    x.fillStyle = '#fff';
    x.fillRect(0, 0, W, H);
  }
  if (vp) {
    // only inside the path shows
    const v = makeCanvas(W, H);
    const vx = v.getContext('2d')!;
    vx.fillStyle = '#fff';
    vx.fill(vp.add, vp.rule);
    if (vp.cuts) {
      vx.globalCompositeOperation = 'destination-out';
      vx.fill(vp.cut, vp.rule);
    }
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(v, 0, 0);
    x.globalCompositeOperation = 'source-over';
    // transparent outside → black (hidden)
    x.globalCompositeOperation = 'destination-over';
    x.fillStyle = '#000';
    x.fillRect(0, 0, W, H);
    x.globalCompositeOperation = 'source-over';
  }
  const id = x.getImageData(0, 0, W, H);
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i + 3] = d[i];
    d[i] = d[i + 1] = d[i + 2] = 255;
  }
  x.putImageData(id, 0, 0);
  return c.toDataURL('image/png');
}

function boundsOf(c: HTMLCanvasElement, W: number, H: number) {
  const t = trim(c);
  if (!t) return undefined;
  return { x: t.left / W, y: t.top / H, w: t.canvas.width / W, h: t.canvas.height / H };
}

const isOpaqueFull = (l: PsdLayer, W: number, H: number) => {
  if (!l.canvas || l.children || (l.left ?? 0) > 0 || (l.top ?? 0) > 0 || l.canvas.width < W || l.canvas.height < H)
    return false;
  const k = Math.max(1, Math.round(Math.max(W, H) / 200));
  const s = makeCanvas(Math.ceil(W / k), Math.ceil(H / k));
  const x = s.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(l.canvas, 0, 0, W, H, 0, 0, s.width, s.height);
  const d = x.getImageData(0, 0, s.width, s.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return false;
  return true;
};

export interface PsdImport {
  base: HTMLCanvasElement;
  layers: StudioLayer[];
  /** Type layers that came in editable (Vibegraph draws text above every layer). */
  texts: TextLayer[];
  notes: string[];
  W: number;
  H: number;
}

/** Lab pixels (stored like RGB: L 0–255 for 0–100, a / b offset by 128) → sRGB, in place. */
function labPixelsToRgb(c: HTMLCanvasElement) {
  if (!c.width || !c.height) return;
  const x = c.getContext('2d', { willReadFrequently: true })!;
  const im = x.getImageData(0, 0, c.width, c.height);
  const d = im.data;
  const cache = new Map<number, number>();
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    const key = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
    let v = cache.get(key);
    if (v === undefined) {
      const rgb = otherColorRgb({ l: d[i] / 255, a: (d[i + 1] - 128) / 128, b: (d[i + 2] - 128) / 128 })!;
      const q = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
      v = (q(rgb[0]) << 16) | (q(rgb[1]) << 8) | q(rgb[2]);
      cache.set(key, v);
    }
    d[i] = v >> 16;
    d[i + 1] = (v >> 8) & 255;
    d[i + 2] = v & 255;
  }
  x.putImageData(im, 0, 0);
}

/** Lab files: ag-psd only refuses them by the header; their pixels are laid out like RGB. */
function readLabPsd(buf: ArrayBuffer): ReturnType<typeof readPsd> {
  const copy = buf.slice(0);
  new DataView(copy).setUint16(24, 3); // colour mode → RGB
  const psd = readPsd(copy, { skipThumbnail: true });
  if (psd.canvas) labPixelsToRgb(psd.canvas as HTMLCanvasElement);
  const walk = (ls: PsdLayer[] | undefined) => {
    for (const l of ls ?? []) {
      if (l.canvas) labPixelsToRgb(l.canvas as HTMLCanvasElement);
      walk(l.children);
    }
  };
  walk(psd.children);
  return psd;
}

/** Reads a PSD into a base picture and Vibegraph layers (doesn't touch the open document). */
export function readPsdFile(buf: ArrayBuffer): PsdImport {
  let psd: ReturnType<typeof readPsd>;
  const lab = buf.byteLength > 26 && new DataView(buf).getUint16(24) === 9;
  try {
    psd = lab ? readLabPsd(buf) : readPsd(buf, { skipThumbnail: true });
  } catch (e) {
    const mode = /Color mode not supported: (\w+)/i.exec(e instanceof Error ? e.message : '')?.[1];
    if (mode) {
      const name = mode.toLowerCase() === 'lab' ? 'Lab' : mode;
      throw new Error(
        `This PSD is in ${name} colour, which Vibegraph can't open yet. In Photoshop choose Image › Mode › RGB Color, then save it again.`,
      );
    }
    throw e;
  }
  const W = psd.width,
    H = psd.height;
  if (!W || !H) throw new Error('This PSD has no size');
  linearColours = psd.bitsPerChannel === 32;
  // the file's pattern tiles first, so pattern overlays can find them
  for (const p of psd.patterns ?? [])
    if (p?.data && p.bounds) addPatternRgba(p.id, p.name, p.bounds.w, p.bounds.h, p.data);
  let adjustments = 0,
    textPictures = 0,
    textStyled = 0,
    approxBlend = 0,
    smart = 0;
  const dropped = new Set<string>();
  const texts: TextLayer[] = [];
  const styleOf = (l: PsdLayer) => {
    const d: string[] = [];
    const r = psdToStyle(l.effects, l.fillOpacity, l.blendInteriorElements, l.referencePoint);
    for (const x of d.concat(r.dropped)) dropped.add(x);
    return r.style;
  };
  const top = psd.children ?? [];
  let base: HTMLCanvasElement | null = null;
  let rest = top;
  const first = top[0];
  if (
    first &&
    !first.hidden &&
    (first.opacity ?? 1) >= 0.999 &&
    (first.blendMode ?? 'normal') === 'normal' &&
    !first.mask &&
    !first.effects &&
    isOpaqueFull(first, W, H)
  ) {
    base = placed(first, W, H);
    rest = top.slice(1);
  }
  if (!base) {
    base = makeCanvas(W, H); // see-through photo
    if (!top.length && psd.canvas) base.getContext('2d')!.drawImage(psd.canvas, 0, 0);
  }

  const out: StudioLayer[] = [];
  let n = 0;
  const id = () => `layer-psd-${Date.now().toString(36)}-${(n++).toString(36)}`;
  const blendOf = (b?: PsdBlend): BlendMode => {
    const m = b ? FROM_PSD.get(b) : 'source-over';
    if (!m) approxBlend++;
    return m ?? 'source-over';
  };

  /** Whether layer `x` (above) can change how text layer `t` looks: it overlaps the text and its effects. */
  function covers(x: PsdLayer, t: PsdLayer): boolean {
    if (x.children || x.adjustment || !x.canvas) return true; // groups and adjustments: assume they do
    if (!t.canvas) return true;
    const fx = t.effects;
    let m = 4;
    const u = (v?: { value: number }) => (v && Number.isFinite(v.value) ? v.value : 0);
    for (const s of [...(fx?.dropShadow ?? []), ...(fx?.stroke ?? [])])
      m += u((s as { size?: { value: number } }).size) + u((s as { distance?: { value: number } }).distance);
    if (fx?.outerGlow) m += u(fx.outerGlow.size);
    const tx0 = (t.left ?? 0) - m,
      ty0 = (t.top ?? 0) - m,
      tx1 = (t.left ?? 0) + t.canvas.width + m,
      ty1 = (t.top ?? 0) + t.canvas.height + m;
    const xx0 = x.left ?? 0,
      xy0 = x.top ?? 0,
      xx1 = xx0 + x.canvas.width,
      xy1 = xy0 + x.canvas.height;
    return xx0 < tx1 && xx1 > tx0 && xy0 < ty1 && xy1 > ty0;
  }

  function walk(list: PsdLayer[], gid: string | null) {
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      if (l.children) {
        const gidNew = id();
        walk(l.children, gidNew);
        out.push({
          id: gidNew,
          name: l.name || 'Group',
          kind: 'group',
          imageUrl: '',
          maskDataUrl: vibegraphMask(l, W, H),
          maskEnabled: hasVibegraphMask(l),
          visible: !l.hidden,
          opacity: Math.round((l.opacity ?? 1) * 100),
          blendMode: blendOf(l.blendMode),
          passThrough: (l.blendMode ?? 'pass through') === 'pass through',
          groupId: gid,
          clip: !!l.clipping,
          collapsed: l.opened === false,
          style: styleOf(l),
        });
        continue;
      }
      if (l.adjustment) {
        const spec = fromPsdAdjust(l.adjustment);
        if (!spec) {
          adjustments++;
          continue;
        }
        out.push({
          id: id(),
          name: l.name || adjustLabel(spec.kind),
          kind: 'adjust',
          imageUrl: '',
          adjust: spec,
          maskDataUrl: vibegraphMask(l, W, H),
          maskEnabled: hasVibegraphMask(l),
          visible: !l.hidden,
          opacity: Math.round((l.opacity ?? 1) * 100),
          blendMode: blendOf(l.blendMode),
          groupId: gid,
          clip: !!l.clipping,
        });
        continue;
      }
      if (l.text) {
        // editable when nothing but text (or hidden layers) sits above it: Vibegraph draws text on top of every layer
        const onTop =
          gid === null &&
          !l.clipping &&
          !l.mask?.canvas &&
          list.slice(i + 1).every((x) => !!x.text || x.hidden || !covers(x, l));
        const tb = FROM_PSD.get(l.blendMode ?? 'normal');
        const textBlend = (
          ['source-over', 'multiply', 'screen', 'overlay', 'soft-light', 'difference'] as string[]
        ).includes(tb ?? '')
          ? (tb as TextBlend)
          : null;
        const fits = textFxFits(l.effects, l.fillOpacity);
        if (onTop && textBlend && fits) {
          const d: string[] = [];
          const ink = l.canvas
            ? { left: l.left ?? 0, top: l.top ?? 0, width: l.canvas.width, height: l.canvas.height }
            : null;
          const t = psdToText(l.text, W, H, ink, l.effects, d);
          if (t) {
            for (const x of d) dropped.add(x);
            t.opacity = Math.round((l.opacity ?? 1) * 100);
            t.visible = !l.hidden;
            t.blend = textBlend;
            texts.push(t);
            continue;
          }
        }
        if (!fits) textStyled++;
        else textPictures++;
      }
      if (l.placedLayer) smart++;
      const full = placed(l, W, H) ?? rasterShape(l, W, H) ?? makeCanvas(W, H);
      out.push({
        id: id(),
        name: l.name || 'Layer',
        kind: 'ai-edit',
        imageUrl: full.toDataURL('image/png'),
        maskDataUrl: vibegraphMask(l, W, H),
        maskEnabled: hasVibegraphMask(l),
        bounds: boundsOf(full, W, H),
        visible: !l.hidden,
        opacity: Math.round((l.opacity ?? 1) * 100),
        blendMode: blendOf(l.blendMode),
        groupId: gid,
        clip: !!l.clipping,
        style: styleOf(l),
      });
    }
  }
  walk(rest, null);

  const notes: string[] = [];
  if (adjustments)
    notes.push(
      `${adjustments} adjustment layer${adjustments > 1 ? 's' : ''} of a kind Vibegraph doesn't have left out`,
    );
  if (texts.length) notes.push(`${texts.length} editable text layer${texts.length > 1 ? 's' : ''}`);
  if (textStyled)
    notes.push(
      `${textStyled} text layer${textStyled > 1 ? 's' : ''} with effects Vibegraph text can't draw came in as picture${textStyled > 1 ? 's' : ''} with live layer styles`,
    );
  if (textPictures)
    notes.push(
      `${textPictures} text layer${textPictures > 1 ? 's' : ''} under other layers came in as pictures (to keep the look)`,
    );
  if (dropped.size) notes.push(`not carried over: ${[...dropped].join(', ')}`);
  if (smart) notes.push(`${smart} smart object${smart > 1 ? 's' : ''} came in as pictures`);
  if (approxBlend) notes.push(`${approxBlend} blend mode${approxBlend > 1 ? 's' : ''} shown as Normal`);
  if ((psd.bitsPerChannel ?? 8) > 8) notes.push(`${psd.bitsPerChannel}-bit reduced to 8-bit`);
  if (lab)
    notes.push(
      out.some((l) => l.kind === 'adjust')
        ? 'Lab colour converted to RGB (adjustment layers now work in RGB, so they may look a little different)'
        : 'Lab colour converted to RGB',
    );
  return { base, layers: out, texts, notes, W, H };
}
