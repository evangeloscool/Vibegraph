/**
 * The agent's own hands for masking: the pen, shapes, colour selection and the mask brush.
 * Everything ends in `commitSelection`, so a mask made here is the same editable mask the user makes.
 */
import type { SubPath } from '../layers/shapes';
import type { SceneObject } from '../selection/sceneObjects';
import type { SelectOp } from '../selection/maskMath';
import {
  commitSelection,
  magicWand,
  maskDims,
  nextMaskName,
  objectMask,
  photoPixels,
  type ContentMask,
} from '../selection/classicSelect';
import { colorRangeMask, RANGE_MODES, type RangeMode } from '../selection/colorRange.svelte';
import { commitStroke } from '../selection/masks';
import { pathCoverage } from '../selection/maskPoints';
import { pathSupport, traceOutline, type Pixels, type WeakSpan } from '../selection/penTrace';
import { studio } from '../studio.svelte';
import { aiCursor } from './aiCursor.svelte';
import { readBox, readPoints } from './maskFrame';
import { candidateContainsPoint } from './maskCandidates';
import type { ToolExecContext, ToolExecResult } from './tools/types';
import type { EdgeTamMaskCandidate } from '../selection/edgeTam';

type Help = {
  toScreen: (u: number, v: number) => [number, number] | null;
  toMask: (c: EdgeTamMaskCandidate, w: number, h: number) => ContentMask;
};
const fail = (summary: string): ToolExecResult => ({ ok: false, summary });
const readOp = (v: unknown): SelectOp =>
  ['add', 'subtract', 'intersect'].includes(String(v)) ? (v as SelectOp) : 'new';
const DONE: Record<SelectOp, string> = { new: 'Made', add: 'Added to', subtract: 'Cut out of', intersect: 'Limited' };

/** Masks agree: shared pixels / all pixels. */
function agreement(a: Uint8Array, b: Uint8Array): number {
  let both = 0,
    any = 0;
  for (let i = 0; i < a.length; i++) {
    const p = a[i] >= 128,
      q = b[i] >= 128;
    if (p && q) both++;
    if (p || q) any++;
  }
  return any ? both / any : 0;
}

/** Commits, names the mask, and describes what is now selected so the agent can judge it without guessing. */
function commit(
  mask: ContentMask,
  op: SelectOp,
  what: string,
  args: Record<string, unknown>,
  paths?: SubPath[],
): ToolExecResult {
  const wanted = typeof args.name === 'string' ? args.name.trim().slice(0, 40) : '';
  const fresh = op === 'new' || !studio.selectedObject?.maskDataUrl;
  if (fresh && op !== 'new' && op !== 'add')
    return fail(`There is no selected mask to ${op} from. Make or select one first.`);
  const name = wanted || nextMaskName(what);
  if (
    !commitSelection(
      mask,
      fresh ? 'new' : op,
      what,
      fresh ? { label: name, shortLabel: name, savedMask: true, ...(paths ? { penPaths: paths } : {}) } : undefined,
    )
  )
    return fail(
      op === 'subtract' || op === 'intersect'
        ? 'That would leave nothing selected. The mask is unchanged.'
        : 'Nothing was selected there.',
    );
  return {
    ok: true,
    summary: `${DONE[fresh ? 'new' : op]} "${studio.selectedObject?.shortLabel}". ${coverageNote()}`,
    focusHint: 'mask',
  };
}

function coverageNote(): string {
  const o = studio.selectedObject;
  const { w, h } = maskDims();
  const m = o && objectMask(o, w, h);
  if (!m) return '';
  let on = 0;
  for (const v of m.a) if (v >= 128) on++;
  return `It now covers ${((on / m.a.length) * 100).toFixed(1)}% of the photo.`;
}

const spots = (weak: WeakSpan[]) =>
  weak
    .slice(0, 3)
    .map((s) => `(${s.x}, ${s.y})`)
    .join(', ');

/** The click-select model's view of the same thing, if it broadly agrees. It settles which of two parallel edges is meant. */
async function secondOpinion(rough: ContentMask, signal: { aborted: boolean }, help: Help): Promise<Uint8Array | null> {
  if (!studio.segmentPrompt) return null;
  const { w, h, a } = rough;
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1,
    best = -1,
    seed = { x: 0.5, y: 0.5 };
  // the click goes where the shape is widest, not at its middle, which may be a hole
  for (let y = 0; y < h; y += 2)
    for (let x = 0, run = 0; x <= w; x++) {
      if (x < w && a[y * w + x] >= 128) {
        run++;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      } else {
        if (run > best) {
          best = run;
          seed = { x: (x - run / 2) / w, y: (y + 0.5) / h };
        }
        run = 0;
      }
    }
  if (x1 < x0) return null;
  try {
    const found = await studio.segmentPrompt({
      box: { x0: x0 / w, y0: y0 / h, x1: (x1 + 1) / w, y1: (y1 + 1) / h },
      points: [{ ...seed, label: 1 }],
    });
    if (signal.aborted) return null;
    let pick: Uint8Array | null = null,
      score = 0.72;
    for (const c of found ?? []) {
      if (!candidateContainsPoint(c, seed)) continue;
      const m = help.toMask(c, w, h).a,
        s = agreement(m, a);
      if (s > score) {
        score = s;
        pick = m;
      }
    }
    return pick;
  } catch {
    return null; // the photo's own edges are enough
  }
}

async function showPen(paths: SubPath[], signal: { aborted: boolean }, toScreen: Help['toScreen'], note: string) {
  await aiCursor.clickElement('[data-ai-tool="pen"]', note, 145, signal, true);
  const count = paths.reduce((n, p) => n + p.nodes.length, 0);
  for (const path of paths) {
    aiCursor.clearTrail();
    for (const node of path.nodes) {
      if (signal.aborted) return;
      const p = toScreen(node.x, node.y);
      if (!p) continue;
      if (count < 60) await aiCursor.moveTo(p[0], p[1], Math.min(40, 700 / count), signal);
      aiCursor.addPolyVertex(p[0], p[1]);
    }
  }
}

const K = 0.5522847;
function ellipse(x0: number, y0: number, x1: number, y1: number): SubPath {
  const cx = (x0 + x1) / 2,
    cy = (y0 + y1) / 2,
    rx = (x1 - x0) / 2,
    ry = (y1 - y0) / 2;
  const at = (dx: number, dy: number): SubPath['nodes'][number] => ({
    x: cx + dx * rx,
    y: cy + dy * ry,
    smooth: true,
    ix: cx + dx * rx + dy * rx * K,
    iy: cy + dy * ry - dx * ry * K,
    ox: cx + dx * rx - dy * rx * K,
    oy: cy + dy * ry + dx * ry * K,
  });
  return { closed: true, nodes: [at(0, -1), at(1, 0), at(0, 1), at(-1, 0)] };
}

/** Follows the photo's edges near the given points. Falls back to the plain points where that goes wrong. */
async function tracePaths(rings: ReturnType<typeof readPoints>[], plain: SubPath[], ctx: ToolExecContext, help: Help) {
  const { w, h } = maskDims();
  const img: Pixels = await photoPixels(w, h);
  const rough = pathCoverage(plain, w, h);
  const prior = await secondOpinion(pathCoverage([plain[0]], w, h), ctx.signal, help);
  const traced = rings.map((r, i) => traceOutline(r, img, { prior: i ? null : prior }));
  const weak: WeakSpan[] = [];
  let support = 0;
  const paths = traced.map((t, i) => {
    // a result that barely resembles what was drawn followed something else
    const good = t && agreement(pathCoverage([t.path], w, h).a, pathCoverage([plain[i]], w, h).a) > 0.6;
    const r = good ? t : { path: plain[i], ...pathSupport(plain[i], img) };
    support += r.support / traced.length;
    weak.push(...r.weak);
    return r.path;
  });
  return { paths, support, weak: weak.sort((a, b) => b.length - a.length), mask: pathCoverage(paths, w, h), rough };
}

const penReport = (paths: SubPath[], support: number, weak: WeakSpan[]) => {
  const n = paths.reduce((s, p) => s + p.nodes.length, 0);
  const edge = Math.round(support * 100);
  return (
    `${n} points, ${edge}% of the outline lies on a visible edge.` +
    (weak.length
      ? ` No clear edge near ${spots(weak)} (photo coordinates): check those spots and move points there with edit_pen_mask_nodes only if they look wrong.`
      : '')
  );
};

async function drawMask(args: Record<string, unknown>, ctx: ToolExecContext, help: Help): Promise<ToolExecResult> {
  const shape = String(args.shape ?? 'pen');
  const op = readOp(args.op);
  const { w, h } = maskDims();
  if (shape === 'rectangle' || shape === 'ellipse') {
    const b = readBox(args.box);
    if (!b) return fail('Give box {x0, y0, x1, y1}');
    const path =
      shape === 'ellipse'
        ? ellipse(b.x0, b.y0, b.x1, b.y1)
        : {
            closed: true,
            nodes: [
              { x: b.x0, y: b.y0 },
              { x: b.x1, y: b.y0 },
              { x: b.x1, y: b.y1 },
              { x: b.x0, y: b.y1 },
            ],
          };
    await showPen(
      [path],
      ctx.signal,
      help.toScreen,
      shape === 'ellipse' ? 'Drawing an ellipse' : 'Drawing a rectangle',
    );
    if (ctx.signal.aborted) return fail('Aborted');
    return commit(pathCoverage([path], w, h), op, shape === 'ellipse' ? 'Ellipse' : 'Rectangle', args, [path]);
  }
  if (shape !== 'pen' && shape !== 'polygon') return fail('shape must be pen, polygon, rectangle or ellipse');
  const outer = readPoints(args.points);
  if (outer.length < 3) return fail('Give at least 3 ordered points around the outline');
  const holes = (Array.isArray(args.holes) ? args.holes : [])
    .map((r) => readPoints(r))
    .filter((r) => r.length >= 3)
    .slice(0, 12);
  const rings = [outer, ...holes];
  const plain: SubPath[] = rings.map((r) => ({ closed: true, nodes: r.map(({ x, y }) => ({ x, y })) }));
  const exact = args.snap === false || (shape === 'polygon' && args.snap !== true);
  const source = studio.uploadedImageUrl;
  aiCursor.setThought('Following the edge');
  const out = exact ? null : await tracePaths(rings, plain, ctx, help);
  if (ctx.signal.aborted || source !== studio.uploadedImageUrl) return fail('Selection cancelled');
  const paths = out?.paths ?? plain;
  await showPen(paths, ctx.signal, help.toScreen, 'Drawing with the pen');
  if (ctx.signal.aborted || source !== studio.uploadedImageUrl) return fail('Selection cancelled');
  const res = commit(out?.mask ?? pathCoverage(paths, w, h), op, 'Pen', args, paths);
  return res.ok && out ? { ...res, summary: `${res.summary} ${penReport(paths, out.support, out.weak)}` } : res;
}

/** Pulls the selected mask's outline onto the photo's edges and gives it clean pen points. */
export async function snapMaskToEdges(
  sel: SceneObject,
  base: SubPath[],
): Promise<{ paths: SubPath[]; note: string } | null> {
  const { w, h } = maskDims();
  const img = await photoPixels(w, h);
  const before = objectMask(sel, w, h);
  if (!before) return null;
  const traced = base.map((p) => {
    // enough points to keep the shape, with its sharp ones marked
    const ring = p.nodes.flatMap((a, i) => {
      const b = p.nodes[(i + 1) % p.nodes.length];
      const here = { x: a.x, y: a.y, ...(a.smooth ? {} : { corner: true }) };
      if (a.ox == null && b.ix == null) return [here];
      const at = (t: number) => {
        const s = 1 - t,
          f = (p0: number, p1: number, p2: number, p3: number) =>
            s ** 3 * p0 + 3 * s * s * t * p1 + 3 * s * t * t * p2 + t ** 3 * p3;
        return { x: f(a.x, a.ox ?? a.x, b.ix ?? b.x, b.x), y: f(a.y, a.oy ?? a.y, b.iy ?? b.y, b.y), corner: false };
      };
      return [here, at(1 / 3), at(2 / 3)];
    });
    const longest = Math.max(w, h);
    // the mask is already close, so only look nearby
    return (
      traceOutline(ring, img, { prior: before.a, radius: Math.max(3, Math.round(longest * 0.006)) }) ?? {
        path: p,
        ...pathSupport(p, img),
      }
    );
  });
  const paths = traced.map((t) => t.path);
  if (agreement(pathCoverage(paths, w, h).a, before.a) < 0.85) return null;
  return {
    paths,
    note: penReport(
      paths,
      traced.reduce((s, t) => s + t.support, 0) / traced.length,
      traced.flatMap((t) => t.weak),
    ),
  };
}

async function maskByColor(args: Record<string, unknown>, ctx: ToolExecContext, help: Help): Promise<ToolExecResult> {
  const points = readPoints(args.points, 12);
  const minus = readPoints(args.minus, 12);
  const range = RANGE_MODES.find(([id]) => id === args.range && id !== 'sampled')?.[0] as RangeMode | undefined;
  if (!points.length && !range) return fail('Give points on the colour, or a range such as "highlights" or "blues"');
  const n = Number(args.tolerance);
  const tolerance =
    Number.isFinite(n) && args.tolerance !== null ? Math.max(1, Math.min(100, n)) : args.connected ? 24 : 28;
  for (const [pts, kind] of [
    [points, 'pos'],
    [minus, 'neg'],
  ] as const)
    for (const p of pts) {
      const s = help.toScreen(p.x, p.y);
      if (!s) continue;
      await aiCursor.moveTo(s[0], s[1], 90, ctx.signal);
      aiCursor.addClickMark(s[0], s[1], kind);
    }
  if (ctx.signal.aborted) return fail('Aborted');
  let mask: ContentMask;
  if (args.connected && points.length) {
    mask = await magicWand(points[0].x, points[0].y, tolerance, true);
    for (const p of points.slice(1)) {
      const more = await magicWand(p.x, p.y, tolerance, true);
      for (let i = 0; i < mask.a.length; i++) mask.a[i] = Math.max(mask.a[i], more.a[i]);
    }
    for (const p of minus) {
      const less = await magicWand(p.x, p.y, tolerance, true);
      for (let i = 0; i < mask.a.length; i++) if (less.a[i]) mask.a[i] = 0;
    }
  } else mask = await colorRangeMask({ mode: range ?? 'sampled', points, minus, fuzziness: tolerance });
  const box = readBox(args.within);
  if (box)
    for (let y = 0; y < mask.h; y++)
      for (let x = 0; x < mask.w; x++) {
        const u = (x + 0.5) / mask.w,
          v = (y + 0.5) / mask.h;
        if (u < box.x0 || u > box.x1 || v < box.y0 || v > box.y1) mask.a[y * mask.w + x] = 0;
      }
  if (ctx.signal.aborted) return fail('Aborted');
  const res = commit(mask, readOp(args.op), args.connected ? 'Magic wand' : 'Colour range', args);
  return res.ok
    ? {
        ...res,
        summary: `${res.summary} Colour tolerance was ${tolerance}: lower it if it spread, raise it if it left gaps.`,
      }
    : res;
}

async function paintMask(args: Record<string, unknown>, ctx: ToolExecContext, help: Help): Promise<ToolExecResult> {
  const strokes = (Array.isArray(args.strokes) ? args.strokes : []).slice(0, 8);
  const erase = args.erase === true;
  if (erase && !studio.selectedObject?.maskDataUrl) return fail('Select a mask before erasing');
  let done = 0;
  for (const raw of strokes) {
    const s = (raw ?? {}) as Record<string, unknown>;
    const pts = readPoints(s.points, 80);
    if (!pts.length) continue;
    const size = Number(s.size),
      soft = Number(s.softness ?? 20);
    aiCursor.clearTrail();
    for (const p of pts.slice(0, 24)) {
      const at = help.toScreen(p.x, p.y);
      if (at) await aiCursor.moveTo(at[0], at[1], 45, ctx.signal);
      if (ctx.signal.aborted) return fail('Aborted');
    }
    if (
      commitStroke({
        erase,
        flow: 100,
        size: Math.max(0.002, Math.min(0.5, Number.isFinite(size) ? size : 0.03)),
        feather: Math.max(0, Math.min(100, Number.isFinite(soft) ? soft : 20)),
        points: pts.flatMap((p) => [p.x, p.y]),
      })
    )
      done++;
  }
  if (!done)
    return fail(strokes.length ? 'Those strokes changed nothing' : 'Give strokes: [{points, size, softness?}]');
  return {
    ok: true,
    summary: `${erase ? 'Erased' : 'Painted'} ${done} stroke(s) on "${studio.selectedObject?.shortLabel}". ${coverageNote()}`,
    focusHint: 'mask',
  };
}

const TOOLS: Record<
  string,
  (args: Record<string, unknown>, ctx: ToolExecContext, help: Help) => Promise<ToolExecResult>
> = {
  draw_mask: drawMask,
  mask_by_color: maskByColor,
  paint_mask: paintMask,
};

export async function runMaskTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolExecContext,
  help: Help,
): Promise<ToolExecResult> {
  if (!studio.hasImage) return fail('Open a photo first');
  studio.isSegmenting = true;
  aiCursor.clearTrail();
  try {
    return await TOOLS[name](args, ctx, help);
  } finally {
    studio.isSegmenting = false;
    studio.activeTool = 'select';
    studio.showObjectOverlay = true;
    aiCursor.clearTrail();
  }
}
