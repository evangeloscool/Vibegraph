/**
 * Image models can't return a see-through picture. They are asked to draw on flat green (or magenta,
 * for green things) and the backdrop is cut away here.
 */

/** How much of the picture has a colour the green backdrop would be mistaken for. */
export function greenShare(d: Uint8ClampedArray): number {
  let green = 0,
    all = 0;
  for (let o = 0; o < d.length; o += 4) {
    if (d[o + 3] < 128) continue;
    all++;
    if (d[o + 1] - Math.max(d[o], d[o + 2]) > 24) green++;
  }
  return all ? green / all : 0;
}

/** How strongly a pixel has the backdrop's colour. */
const excess = (d: Uint8ClampedArray, o: number, magenta: boolean) =>
  magenta ? Math.min(d[o], d[o + 2]) - d[o + 1] : d[o + 1] - Math.max(d[o], d[o + 2]);

/** Makes the backdrop see-through and takes its glow off the edges. `full` is the excess that counts as pure backdrop. */
export function keyBackdrop(d: Uint8ClampedArray, magenta: boolean, full = 98) {
  for (let o = 0; o < d.length; o += 4) {
    const e = excess(d, o, magenta);
    if (magenta) {
      if (e > 6) {
        d[o] = Math.min(d[o], d[o + 1] + 6);
        d[o + 2] = Math.min(d[o + 2], d[o + 1] + 6);
      }
    } else {
      d[o + 1] = Math.min(d[o + 1], Math.max(d[o], d[o + 2]) + 6);
    }
    d[o + 3] = Math.round(255 * Math.max(0, Math.min(1, 1 - (e - full * 0.28) / (full * 0.72))));
  }
}

/**
 * The backdrop's strength along the picture's border, or null when the border isn't one flat backdrop:
 * then the model painted a scene instead of a single thing.
 */
export function backdropStrength(d: Uint8ClampedArray, w: number, h: number, magenta: boolean): number | null {
  const found: number[] = [];
  const look = (x: number, y: number) => found.push(excess(d, (y * w + x) * 4, magenta));
  for (let x = 0; x < w; x++) {
    look(x, 1);
    look(x, h - 2);
  }
  for (let y = 0; y < h; y++) {
    look(1, y);
    look(w - 2, y);
  }
  found.sort((a, b) => a - b);
  const typical = found[found.length >> 1];
  // Part of the thing may touch the border, most of it has to be backdrop
  return typical >= 50 && found[Math.floor(found.length * 0.3)] > typical * 0.7 ? typical : null;
}
