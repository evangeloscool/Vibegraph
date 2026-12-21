import type { NormBox } from '../selection/sceneObjects';

export interface GrabJob {
  message: string;
  preview: { mask: HTMLCanvasElement; box: NormBox } | null;
  x: number;
  y: number;
  dragging: boolean;
  onDrop: (() => void) | null;
  cancel: () => void;
  stale: () => boolean;
}

/** Cheap screen-only interpolation. Sweep in from the boundary once, never touch document pixels. */
export function previewFill(image: Uint8ClampedArray, mask: Uint8ClampedArray, w: number, h: number) {
  const n = w * h,
    queue = new Uint32Array(n),
    dist = new Uint16Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (mask[4 * i + 3] < 8) continue;
    dist[i] = 65535;
    const x = i % w;
    if (
      (x > 0 && mask[4 * i - 1] < 8) ||
      (x < w - 1 && mask[4 * i + 7] < 8) ||
      (i >= w && mask[4 * (i - w) + 3] < 8) ||
      (i < n - w && mask[4 * (i + w) + 3] < 8)
    ) {
      dist[i] = 1;
      queue[count++] = i;
    }
  }
  const offsets = [-1, 1, -w, w];
  for (let k = 0; k < count; k++) {
    const i = queue[k],
      x = i % w;
    let r = 0,
      g = 0,
      b = 0,
      a = 0,
      num = 0;
    for (let d = 0; d < 4; d++) {
      if ((d === 0 && !x) || (d === 1 && x === w - 1)) continue;
      const j = i + offsets[d];
      if (j < 0 || j >= n) continue;
      if (dist[j] === 65535) {
        dist[j] = dist[i] + 1;
        queue[count++] = j;
      }
      if (dist[j] >= dist[i]) continue;
      const p = 4 * j;
      r += image[p];
      g += image[p + 1];
      b += image[p + 2];
      a += image[p + 3];
      num++;
    }
    const p = 4 * i;
    if (num) {
      image[p] = r / num;
      image[p + 1] = g / num;
      image[p + 2] = b / num;
      image[p + 3] = a / num;
    }
  }
}
