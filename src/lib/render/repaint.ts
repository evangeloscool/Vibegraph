/** Recolouring by light: see applyObjectTint in canvasEngine.ts. */

const luma = (r: number, g: number, b: number) => (0.299 * r + 0.587 * g + 0.114 * b) / 255;

/** Darker materials than this hold too little light and shadow to rebuild: they stay a bit dark. */
const DARKEST = 0.1;

/** The brightness (0..1) that `share` of the visible pixels stay under. */
export function brightnessAt(rgba: ArrayLike<number>, share: number): number {
  const bins = new Float64Array(256);
  let total = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (!rgba[i + 3]) continue;
    bins[Math.round(luma(rgba[i], rgba[i + 1], rgba[i + 2]) * 255)] += rgba[i + 3];
    total += rgba[i + 3];
  }
  let sum = 0;
  for (let v = 0; v < 256; v++) if ((sum += bins[v]) >= total * share && total) return v / 255;
  return 1;
}

/** `lit`: the brightness of the old surface where light falls on it. That becomes `color` itself. */
export function repaint(rgba: Uint8ClampedArray, color: [number, number, number], amount: number, lit: number) {
  const base = Math.max(DARKEST, lit);
  for (let i = 0; i < rgba.length; i += 4) {
    if (!rgba[i + 3]) continue;
    const light = luma(rgba[i], rgba[i + 1], rgba[i + 2]) / base;
    const shine = light > 1 ? (1 - 1 / light) * 0.7 : 0;
    for (let c = 0; c < 3; c++) {
      const painted = light > 1 ? color[c] + (255 - color[c]) * shine : color[c] * light;
      rgba[i + c] += (painted - rgba[i + c]) * amount;
    }
  }
}
