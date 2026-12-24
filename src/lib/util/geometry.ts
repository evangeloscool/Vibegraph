type Point = [number, number];
type Quad = Record<'tl' | 'tr' | 'br' | 'bl', Point>;

// Screen coordinates increase downwards. Reject folded or nearly singular projections.
export function validSurface({ tl, tr, br, bl }: Quad) {
  const vertices = [tl, tr, br, bl];
  return vertices.every(([x, y], i) => {
    const [u, v] = vertices[(i + 1) % 4];
    const [a, b] = vertices[(i + 2) % 4];
    return (u - x) * (b - y) - (v - y) * (a - x) > 0.00001;
  });
}

type Mask = { nx: number; ny: number; width: number; height: number; alpha: Uint8Array; iou: number };
export function promptScore(mask: Mask, w: number, h: number, include: Point[], exclude: Point[]) {
  function coverage([x, y]: Point) {
    const col = Math.round(x - mask.nx * w);
    const row = Math.round(y - mask.ny * h);
    if (col < 0 || row < 0 || col >= mask.width || row >= mask.height) return 0;
    return mask.alpha[row * mask.width + col] / 255;
  }
  // Prefer masks respecting explicit clicks. Keep model confidence as tie breaker.
  return (
    mask.iou -
    include.reduce((s, p) => s + Math.max(0, 0.75 - coverage(p)), 0) -
    exclude.reduce((s, p) => s + Math.max(0, coverage(p) - 0.25), 0)
  );
}

/** With several clicks, how much less sure the model may be of a larger mask that is still preferred. */
const WHOLE_MARGIN = 0.1;

/**
 * Which of the model's masks to show. Clicking several places means the thing that contains them all, but the
 * model is often a little surer of a mask that leaves a part out (the face and shirt without the hair).
 */
export function pickPrompted(
  masks: (Mask & { pixelCount: number })[],
  w: number,
  h: number,
  include: Point[],
  exclude: Point[],
): number {
  const scores = masks.map((m) => promptScore(m, w, h, include, exclude));
  const top = Math.max(...scores);
  let best = Math.max(0, scores.indexOf(top));
  if (include.length > 1)
    scores.forEach((s, i) => {
      if (s >= top - WHOLE_MARGIN && masks[i].pixelCount > masks[best].pixelCount) best = i;
    });
  return best;
}
