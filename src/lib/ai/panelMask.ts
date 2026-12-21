import { alignPanelSeams } from '../selection/panelSeams';
import { selectPaint } from './paintSelection';
import { coveredRegion, excludeMaterials } from './panelExclusions';
import { studio } from '../studio.svelte';
import { maskDims, photoPixels, polygonMask, type ContentMask } from '../selection/classicSelect';
import { denoiseNeuralMask } from '../selection/smartMaskRefine';
import type { EdgeTamMaskCandidate, EdgeTamPoint } from '../selection/edgeTam';
import type { VisionLocateResult } from './visionLocate';
import { candidateContainsPoint, panelBox } from './maskCandidates';

type Point = { x: number; y: number };

function cropRange(values: number[]) {
  const min = Math.min(...values),
    max = Math.max(...values);
  const pad = Math.max(0.06, (max - min) * 0.26);
  const start = Math.max(0, min - pad);
  return { start, size: Math.min(1, max + pad) - start };
}

// Evaluate contours in a common coordinate system. The estimated outline is
// a weak preference only. No polygon edge is ever painted into the result.
export async function selectPanel(
  loc: VisionLocateResult,
  signal?: { readonly aborted: boolean },
): Promise<ContentMask | null> {
  const url = studio.uploadedImageUrl;
  const segment = studio.segmentPrompt;
  if (!url || !segment || !loc.points.length) return null;
  const stale = () => signal?.aborted || url !== studio.uploadedImageUrl;
  studio.maskPreviews = [];
  studio.maskMethod = '';
  const photo = new Image();
  photo.src = url;
  await photo.decode();
  if (stale()) return null;

  const box = panelBox(loc);
  const anchors = [...loc.points, ...(loc.boundary ?? loc.negativePoints)];
  const x = cropRange(anchors.map((p) => p.x)),
    y = cropRange(anchors.map((p) => p.y));
  const local = (pt: Point) => ({ x: (pt.x - x.start) / x.size, y: (pt.y - y.start) / y.size });
  const sw = x.size * photo.naturalWidth,
    sh = y.size * photo.naturalHeight;
  const scale = Math.min(1, 1152 / Math.max(sw, sh));
  const crop = document.createElement('canvas');
  const w = (crop.width = Math.max(1, Math.round(sw * scale)));
  const h = (crop.height = Math.max(1, Math.round(sh * scale)));
  const ctx = crop.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(photo, x.start * photo.naturalWidth, y.start * photo.naturalHeight, sw, sh, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const points: EdgeTamPoint[] = [
    ...loc.points.map((p) => ({ ...p, label: 1 as const })),
    ...loc.negativePoints.map((p) => ({ ...p, label: 0 as const })),
  ];
  const limit = loc.boundary
    ? polygonMask(
        loc.boundary.map((p) => {
          const q = local(p);
          return [q.x, q.y] as [number, number];
        }),
        w,
        h,
      ).a
    : null;
  const prompts = points
    .map((p) => ({ ...local(p), label: p.label }))
    .filter((p) => p.x >= 0 && p.y >= 0 && p.x < 1 && p.y < 1);
  const localBox = box && {
    x0: (box.x0 - x.start) / x.size,
    x1: (box.x1 - x.start) / x.size,
    y0: (box.y0 - y.start) / y.size,
    y1: (box.y1 - y.start) / y.size,
  };

  function contrast(a: number, b: number) {
    return Math.max(
      Math.abs(pixels[a * 4] - pixels[b * 4]),
      Math.abs(pixels[a * 4 + 1] - pixels[b * 4 + 1]),
      Math.abs(pixels[a * 4 + 2] - pixels[b * 4 + 2]),
    );
  }

  const dims = maskDims();
  const radius = Math.max(3, Math.min(14, Math.round(Math.min(x.size * dims.w, y.size * dims.h) * 0.035)));
  function rank(c: EdgeTamMaskCandidate, detail: boolean) {
    const global = detail
      ? { ...c, nx: x.start + c.nx * x.size, ny: y.start + c.ny * y.size, nw: c.nw * x.size, nh: c.nh * y.size }
      : c;
    const hits = loc.points.filter((p) => candidateContainsPoint(global, p)).length;
    const misses = loc.negativePoints.filter((p) =>
      coveredRegion(p, radius / dims.w, radius / dims.h, (q) => candidateContainsPoint(global, q)),
    ).length;
    let area = 0,
      outside = 0,
      edges = 0,
      supported = 0;
    const at = (u: number, v: number) =>
      candidateContainsPoint(global, {
        x: x.start + ((u + 0.5) * x.size) / w,
        y: y.start + ((v + 0.5) * y.size) / h,
      });
    for (let v = 1; v < h - 1; v += 2)
      for (let u = 1; u < w - 1; u += 2) {
        const i = v * w + u;
        const inside = at(u, v);
        if (inside) {
          area++;
          if (limit && limit[i] < 128) outside++;
        }
        if (inside !== at(u + 1, v) || inside !== at(u, v + 1)) {
          edges++;
          supported += Math.min(1, Math.max(contrast(i - 1, i + 1), contrast(i - w, i + w)) / 32);
        }
      }
    const overflow = Math.max(0, global.nw / x.size - 1) + Math.max(0, global.nh / y.size - 1);
    const score =
      (3 * hits) / loc.points.length +
      c.iou +
      supported / Math.max(1, edges) -
      (2 * outside) / Math.max(1, area) -
      overflow -
      4 * misses;
    const usable = hits > 0 && area > 0 && outside < area * 0.55;
    return { global, score, usable, valid: usable && !misses, name: detail ? 'Close-up' : 'Full photo' };
  }

  let ranked: ReturnType<typeof rank>[] = [];
  async function getPredictions() {
    if (!segment || stale()) return;
    const full = await segment({ points, box });
    if (stale()) return;
    const close = await segment({ points: prompts, box: localBox, detailUrl: crop.toDataURL('image/png') });
    if (stale()) return;
    ranked = [...(full ?? []).map((c) => rank(c, false)), ...(close ?? []).map((c) => rank(c, true))].sort(
      (a, b) => b.score - a.score,
    );
  }

  function raster(c: EdgeTamMaskCandidate): ContentMask {
    const src = document.createElement('canvas');
    src.width = c.width;
    src.height = c.height;
    const source = src.getContext('2d')!;
    const rgba = source.createImageData(c.width, c.height);
    for (let i = 0; i < c.alpha.length; i++) rgba.data[i * 4 + 3] = c.alpha[i];
    source.putImageData(rgba, 0, 0);
    const canvas = document.createElement('canvas');
    canvas.width = dims.w;
    canvas.height = dims.h;
    const dest = canvas.getContext('2d')!;
    dest.drawImage(src, c.nx * dims.w, c.ny * dims.h, c.nw * dims.w, c.nh * dims.h);
    const data = dest.getImageData(0, 0, dims.w, dims.h).data;
    const a = new Uint8Array(dims.w * dims.h);
    for (let i = 0; i < a.length; i++) a[i] = data[i * 4 + 3];
    return { ...dims, a };
  }
  // Solve the local paint mask first when vision has given us an outline.
  // Expensive EdgeTAM encodings are needed only for a fallback or comparison.
  const prior = limit?.slice();
  const cuts = prior
    ? await selectPaint(w, h, pixels, prior, limit, prompts, stale).catch((error) => {
        console.warn('Panel selection worker unavailable', error);
        return null;
      })
    : null;
  if (stale()) return null;
  const asPhoto = (alpha: Uint8Array) =>
    raster({ nx: x.start, ny: y.start, nw: x.size, nh: y.size, width: w, height: h, alpha, iou: 0, pixelCount: 0 });
  // Compare every prediction in the same crop space. A smooth fragment
  // touching the clicks is not evidence that the whole panel was found.
  const inside = (a: Uint8Array, p: Point) =>
    p.x >= 0 && p.y >= 0 && p.x < 1 && p.y < 1 && a[Math.floor(p.y * h) * w + Math.floor(p.x * w)] >= 128;
  const rx = Math.max(3, (radius * w) / (dims.w * x.size)) / w;
  const ry = Math.max(3, (radius * h) / (dims.h * y.size)) / h;
  const expected = cuts?.expected;
  const choices: Array<{ name: string; score: number; coverage: number; mask: ContentMask }> = [];
  function consider(name: string, a: Uint8Array, photoMask?: ContentMask) {
    if (prompts.some((p) => !p.label && coveredRegion(p, rx, ry, (q) => inside(a, q)))) return;
    let area = 0,
      outside = 0,
      border = 0,
      matches = 0,
      target = 0,
      perimeter = 0,
      edgeSupport = 0;
    for (let i = 0; i < a.length; i++) {
      const on = a[i] >= 128;
      if (expected?.[i]) {
        target++;
        if (on) matches++;
      }
      if (!on) continue;
      area++;
      if (limit && limit[i] < 128) outside++;
      if (i < w || i >= a.length - w || i % w === 0 || i % w === w - 1) {
        border++;
        continue;
      }
      if (a[i - 1] < 128 || a[i + 1] < 128 || a[i - w] < 128 || a[i + w] < 128) {
        perimeter++;
        edgeSupport += Math.min(1, Math.max(contrast(i - 1, i + 1), contrast(i - w, i + w)) / 20);
      }
    }
    const coverage = target >= 32 ? matches / target : 0;
    if (area < 16 || outside > area * 0.18 || border > (w + h) * 0.12) return;
    if (target >= 32 && coverage < 0.7) return;
    const mask = photoMask ?? asPhoto(a);
    if (!coherentPaint(mask, loc.points)) return;
    const score =
      4 * coverage + edgeSupport / Math.max(1, perimeter) - (3 * outside) / area - (0.05 * perimeter) / Math.sqrt(area);
    choices.push({ name, score, coverage, mask });
  }
  if (cuts) {
    consider('Connected paint', cuts.connected);
    consider('Seam tracing', cuts.seams);
    if (cuts.refined) consider('Edge refinement', cuts.refined);
  }
  // The EdgeTAM variant must pass the same coverage and spill checks as the
  // locally grown mask. Do not silently substitute a small clean fragment.
  const needSam = !choices.length || !choices.some((c) => c.coverage >= 0.95);
  if (needSam || studio.maskDiagnostics) {
    await getPredictions();
    if (stale()) return null;
  }
  if (needSam && ranked.length) {
    const sourcePixels = (await photoPixels(dims.w, dims.h)).data;
    if (stale()) return null;
    const sampled = new Uint8Array(w * h);
    for (const item of ranked) {
      if (!item.usable) continue;
      const clean = denoiseNeuralMask(raster(item.global), loc.points, loc.negativePoints);
      const alternative = excludeMaterials(clean, sourcePixels, loc.points, loc.negativePoints, radius);
      if (!alternative) continue;
      for (let v = 0; v < h; v++) {
        const row = Math.floor((y.start + ((v + 0.5) * y.size) / h) * dims.h) * dims.w;
        for (let u = 0; u < w; u++) {
          const col = Math.floor((x.start + ((u + 0.5) * x.size) / w) * dims.w);
          sampled[v * w + u] = alternative.a[row + col];
        }
      }
      consider(item.name, sampled, alternative);
    }
  }
  const winner = choices.sort((a, b) => b.score - a.score)[0];
  let result = winner?.mask ?? null;
  let method = winner?.name ?? 'Panel rejected - no clean selection';
  if (result) {
    // Match the source grid after resampling. A seam narrower than a pixel
    // in the worker crop can still be resolved at the final mask resolution.
    const { data } = await photoPixels(result.w, result.h);
    if (stale()) return null;
    const snapped = alignPanelSeams(result, data, [...loc.points, ...loc.negativePoints]);
    if (snapped && coherentPaint(snapped, loc.points)) {
      result = snapped;
      method += ' + seam alignment';
    }
  }
  studio.maskMethod = method;
  if (studio.maskDiagnostics) {
    function preview(label: string, mask?: ContentMask) {
      const canvas = document.createElement('canvas');
      const ratio = Math.min(1, 512 / Math.max(w, h));
      const pw = (canvas.width = Math.max(1, Math.round(w * ratio)));
      const ph = (canvas.height = Math.max(1, Math.round(h * ratio)));
      const dest = canvas.getContext('2d')!;
      dest.drawImage(crop, 0, 0, pw, ph);
      if (mask) {
        const image = dest.getImageData(0, 0, pw, ph);
        for (let j = 0; j < ph; j++)
          for (let i = 0; i < pw; i++) {
            const index =
              Math.floor((y.start + (j / ph) * y.size) * mask.h) * mask.w +
              Math.floor((x.start + (i / pw) * x.size) * mask.w);
            const k = (j * pw + i) * 4,
              opacity = mask.a[index] / 510;
            image.data[k] += (255 - image.data[k]) * opacity;
            image.data[k + 1] *= 1 - opacity;
            image.data[k + 2] += (170 - image.data[k + 2]) * opacity;
          }
        dest.putImageData(image, 0, 0);
      } else
        for (const pt of prompts) {
          dest.beginPath();
          dest.arc(pt.x * pw, pt.y * ph, 5, 0, Math.PI * 2);
          dest.fillStyle = pt.label ? '#00c977' : '#f22f45';
          dest.fill();
          dest.strokeStyle = '#fff';
          dest.stroke();
        }
      return { label, url: canvas.toDataURL() };
    }
    const views = [preview('Vision points')];
    if (cuts) {
      views.push(preview('Connected paint', asPhoto(cuts.connected)));
      views.push(preview('Seam tracing', asPhoto(cuts.seams)));
      if (cuts.refined) views.push(preview('Edge refinement', asPhoto(cuts.refined)));
    }
    for (const name of ['Full photo', 'Close-up']) {
      const top = ranked.find((r) => r.name === name && r.usable) ?? ranked.find((r) => r.name === name);
      if (top) views.push(preview(name + (top.valid ? '' : ' (before exclusions)'), raster(top.global)));
    }
    if (result && winner) {
      if (result !== winner.mask) views.push(preview('Before seam alignment', winner.mask));
      const estimate =
        result === winner.mask && winner.coverage
          ? ' (' + Math.round(100 * winner.coverage) + '% of expected paint)'
          : '';
      views.push(preview('Selected - ' + method + estimate, result));
    }
    studio.maskPreviews = views;
  }
  return result;
}

// Measure the interior as well as the outline. Reject texture noise and
// tiny islands around a click before sending an edit to the canvas.
function coherentPaint({ w, h, a }: ContentMask, seeds: Point[]) {
  let area = 0,
    boundary = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] < 128) continue;
    area++;
    if (
      i < w ||
      i >= a.length - w ||
      i % w === 0 ||
      i % w === w - 1 ||
      a[i - 1] < 128 ||
      a[i + 1] < 128 ||
      a[i - w] < 128 ||
      a[i + w] < 128
    )
      boundary++;
  }
  const hits = seeds.filter((p) => a[Math.floor(p.y * h) * w + Math.floor(p.x * w)] >= 128).length;
  return area >= 16 && boundary < Math.min(area * 0.36, Math.sqrt(area) * 12) && hits >= Math.ceil(seeds.length * 0.7);
}
