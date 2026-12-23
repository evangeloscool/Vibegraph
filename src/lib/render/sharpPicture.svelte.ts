/**
 * The photo at the sharpness of the screen, laid over the quick 960 × 640 preview.
 *
 * The preview answers every move of a slider at once, and masks, samplers and the AI measure on it. Its pixels are
 * too coarse for a big or zoomed-in view, so as soon as there is time the same drawing code paints the part that is on
 * screen again, at screen resolution. Light changes are quick enough to do that along with every move. Effects take
 * longer: a worker computes them, and the preview shows until they are done.
 */
import type { FilterInstance } from '../effects/filters';
import { createStackWorker } from '../effects/stackWorker';
import { makeCanvas } from '../util/canvas';
import { covers, regionFor, sharpWidth, sheetHeight, type Box } from './sharpSize';

export interface Painter {
  /** What the user sees now, or null when the preview has to do (nothing open, a layer still loading...). */
  view(): { onScreen: number; seen: Box; photoW: number; photoShare: number } | null;
  /** Changes with everything source() draws. */
  sourceKey(): string;
  /** The photo with its repairs, layers and mask edits, on a sheet of this scale. */
  source(ctx: CanvasRenderingContext2D, k: number): void;
  /** The effects to run and where, or null for none. `key` changes with them and their masks. */
  effects(k: number): { key: string; at: Box; stack: FilterInstance[]; masks: () => (Float32Array | null)[] } | null;
  /** Light, colour, masks, text and the rest, for the part of the sheet that starts at `at`. */
  look(ctx: CanvasRenderingContext2D, from: HTMLCanvasElement, k: number, at: Box): void;
  /** What of it is shown: crop, before / after, warnings. */
  show(ctx: CanvasRenderingContext2D, look: HTMLCanvasElement, k: number, at: Box): void;
  /** The next look() works on the pixels one by one. */
  slow(): boolean;
}

/** Along with a slider only if it takes no longer than this. */
const AT_ONCE_MS = 12;
/** Takes this long at any size, so it says nothing about bigger ones. */
const STARTING_MS = 15;

export function sharpPicture(paint: Painter) {
  let screen: HTMLCanvasElement | null = null;
  let shown = $state.raw<{ width: number; region: Box } | null>(null);
  let visible = $state(false);

  const source = makeCanvas(1, 1);
  const effected = makeCanvas(1, 1);
  const look = makeCanvas(1, 1);
  let sourceIs = '';
  let effectedIs = '';
  const worker = createStackWorker();

  let job = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Milliseconds for each megapixel: of the last whole pictures, and of look() alone. The middle one of three counts,
   * as one can be slow by chance, like the first, which has to unpack the photo.
   */
  let paces = [4, 4, 4];
  let lookPaces = [8, 8];
  let chosen = { of: '', width: 0 };

  const size = (c: HTMLCanvasElement, w: number, h: number) => {
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
  };

  function plan() {
    const v = paint.view();
    if (!v) return null;
    // Settled once for each size on screen: a slower or faster last picture must not change it back and forth
    const of = `${v.onScreen}|${v.photoW}|${v.photoShare}`;
    if (chosen.of !== of)
      chosen = { of, width: sharpWidth(v.onScreen, v.photoW, v.photoShare, [...paces].sort((a, b) => a - b)[1]) };
    const { width } = chosen;
    return { width, seen: v.seen, region: regionFor(v.seen, width) };
  }

  const sourceKey = (width: number) => `${paint.sourceKey()}|${width}`;

  /** Everything slow is there already, and the rest takes no time. */
  function atOnce(p: NonNullable<ReturnType<typeof plan>>): boolean {
    if (paint.slow() || sourceIs !== sourceKey(p.width)) return false;
    const fx = paint.effects(p.width / 960);
    if (fx && effectedIs !== `${sourceIs}|${fx.key}`) return false;
    return (p.region.w * p.region.h * Math.min(...lookPaces)) / 1e6 < AT_ONCE_MS;
  }

  function hide() {
    if (visible) visible = false;
  }

  /** After the preview was drawn (`changed`: it looks different now), and after zooming or moving the view. */
  function update(changed: boolean) {
    const p = plan();
    if (!p || !screen) {
      job++;
      clearTimeout(timer);
      hide();
      return;
    }
    if (!changed && visible && shown && shown.width === p.width && covers(shown.region, p.width, p.seen)) return;
    job++;
    clearTimeout(timer);
    if (changed && atOnce(p)) return void draw(job);
    // The old picture stays while only the view moves: it is still right, just not sharp or complete
    if (changed) hide();
    const mine = job;
    timer = setTimeout(() => void draw(mine), changed ? 200 : 90);
  }

  async function draw(mine: number) {
    const p = plan();
    if (!p || !screen || mine !== job) return;
    const { width, region } = p;
    const height = sheetHeight(width);
    const k = width / 960;
    try {
      let spent = 0;
      let t = performance.now();
      const key = sourceKey(width);
      const again = sourceIs !== key;
      if (again) {
        size(source, width, height);
        paint.source(source.getContext('2d')!, k);
        sourceIs = key;
      }
      let from = source;
      const fx = paint.effects(k);
      if (fx) {
        const want = `${key}|${fx.key}`;
        if (effectedIs !== want) {
          const { x, y, w, h } = fx.at;
          const pixels = source.getContext('2d')!.getImageData(x, y, w, h);
          const masks = fx.masks();
          spent += performance.now() - t;
          worker.cancel(); // what it is still busy with is out of date
          const done = await worker.run(pixels.data, w, h, fx.stack, k, masks);
          if (mine !== job) return;
          t = performance.now();
          size(effected, width, height);
          const ctx = effected.getContext('2d')!;
          ctx.clearRect(0, 0, width, height);
          ctx.drawImage(source, 0, 0);
          ctx.putImageData(new ImageData(done, w, h), x, y);
          effectedIs = want;
        }
        from = effected;
      }
      const before = performance.now();
      size(look, region.w, region.h);
      paint.look(look.getContext('2d')!, from, k, region);
      size(screen, region.w, region.h);
      paint.show(screen.getContext('2d')!, look, k, region);
      const end = performance.now();
      lookPaces = [lookPaces[1], ((end - before) / (region.w * region.h)) * 1e6];
      const all = spent + end - t - STARTING_MS;
      if (again) paces = [...paces.slice(1), (Math.max(0, all) / (width * height)) * 1e6];
      shown = { width, region };
      visible = true;
    } catch (err) {
      // Stopped for a newer one, or the graphics card has no room: the preview is still there
      if (mine === job) {
        console.warn('Sharp preview failed', err);
        sourceIs = effectedIs = '';
        hide();
      }
    }
  }

  return {
    update,
    hide,
    /** Frees the memory when no photo is open. */
    clear() {
      job++;
      clearTimeout(timer);
      worker.cancel();
      hide();
      shown = null;
      sourceIs = effectedIs = chosen.of = '';
      for (const c of [source, effected, look]) size(c, 1, 1);
    },
    set screen(c: HTMLCanvasElement | null) {
      screen = c;
    },
    get visible() {
      return visible;
    },
    /** Where the picture sits on the stage, in percent. */
    get style(): string {
      if (!shown) return '';
      const { width, region: r } = shown;
      const height = sheetHeight(width);
      return `left: ${(r.x / width) * 100}%; top: ${(r.y / height) * 100}%; width: ${(r.w / width) * 100}%; height: ${(r.h / height) * 100}%;`;
    },
    covers: (seen: Box | null) => !!shown && !!seen && covers(shown.region, shown.width, seen),
    get width() {
      return shown?.width ?? 0;
    },
  };
}
