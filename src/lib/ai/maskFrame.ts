/**
 * The magnified view the agent gets of a mask, and the way back from it.
 * A model places points far more exactly on an enlarged part than on the whole photo, so it works
 * in the view's own 0–1 coordinates (`frame: "view"`) and they are turned into photo coordinates here.
 */
export interface View {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export const FULL_VIEW: View = { x0: 0, y0: 0, x1: 1, y1: 1 };
export const isFull = (v: View) => v.x1 - v.x0 > 0.995 && v.y1 - v.y0 > 0.995;

/** Tools whose args hold places on the photo. */
export const PLACED = new Set([
  'draw_mask',
  'mask_by_color',
  'paint_mask',
  'cut_pen_hole',
  'edit_pen_mask_nodes',
  'add_to_mask',
  'subtract_from_mask',
  'copy_object',
  'add_object',
  'look_closer',
  'fill_color',
]);

const num = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && v.trim()) ? Number(v) : NaN);
const at01 = (v: number) => Math.max(0, Math.min(1, v));

/** Models also write points as [x, y], and as 0–1000. One scale for the whole list, or a shape would tear. */
export function readPoints(raw: unknown, max = 60): { x: number; y: number; corner?: boolean }[] {
  if (!Array.isArray(raw)) return [];
  const found = raw
    .slice(0, max)
    .map((p) => {
      const o = (Array.isArray(p) ? { x: p[0], y: p[1] } : p && typeof p === 'object' ? p : {}) as Record<
        string,
        unknown
      >;
      return { x: num(o.x), y: num(o.y), ...(typeof o.corner === 'boolean' ? { corner: o.corner } : {}) };
    })
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const top = Math.max(0, ...found.flatMap((p) => [p.x, p.y]));
  const unit = top <= 1.5 ? 1 : top <= 100 ? 100 : 1000;
  return found.map((p) => ({ ...p, x: at01(p.x / unit), y: at01(p.y / unit) }));
}

/** A rectangle from {x0,y0,x1,y1}, corners in any order. */
export function readBox(raw: unknown): View | null {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pts = readPoints([
    [o.x0, o.y0],
    [o.x1, o.y1],
  ]);
  if (pts.length < 2) return null;
  const [a, b] = pts;
  const box = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
  return box.x1 - box.x0 > 0.002 && box.y1 - box.y0 > 0.002 ? box : null;
}

/** The view's coordinates → the photo's, everywhere a masking tool takes a place. */
export function viewToPhoto(action: string, args: Record<string, unknown>, view: View): Record<string, unknown> {
  const w = view.x1 - view.x0,
    h = view.y1 - view.y0;
  const move = (p: { x: number; y: number }) => ({ ...p, x: view.x0 + p.x * w, y: view.y0 + p.y * h });
  const list = (v: unknown) => readPoints(v).map(move);
  const { frame: _, ...out } = args;
  for (const k of ['points', 'minus']) if (Array.isArray(out[k])) out[k] = list(out[k]);
  if (Array.isArray(out.holes)) out.holes = out.holes.map(list);
  if (Array.isArray(out.strokes))
    out.strokes = out.strokes.map((s) =>
      s && typeof s === 'object'
        ? {
            ...s,
            points: list((s as { points?: unknown }).points),
            size: num((s as { size?: unknown }).size) * Math.min(w, h) || undefined,
          }
        : s,
    );
  if (Array.isArray(out.ops))
    out.ops = out.ops.map((o) => {
      const p = readPoints([o])[0];
      return p ? { ...o, ...move(p) } : o;
    });
  const box = (b: View) => ({
    x0: view.x0 + b.x0 * w,
    y0: view.y0 + b.y0 * h,
    x1: view.x0 + b.x1 * w,
    y1: view.y0 + b.y1 * h,
  });
  for (const k of ['box', 'within']) {
    const b = readBox(out[k]);
    if (b) out[k] = box(b);
  }
  if (action === 'look_closer') {
    const b = readBox(out);
    if (b) Object.assign(out, box(b));
  }
  return out;
}

/** A view around a box with some surroundings, never so tight that context is lost. */
export function viewAround(b: View, margin = 0.14): View {
  const grow = (lo: number, hi: number): [number, number] => {
    const pad = Math.max((hi - lo) * margin, (0.12 - (hi - lo)) / 2, 0.015);
    return [Math.max(0, lo - pad), Math.min(1, hi + pad)];
  };
  const [x0, x1] = grow(b.x0, b.x1),
    [y0, y1] = grow(b.y0, b.y1);
  return (x1 - x0) * (y1 - y0) > 0.72 ? FULL_VIEW : { x0, y0, x1, y1 };
}
