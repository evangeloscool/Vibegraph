import type { ObjectLocalEdit } from '../selection/sceneObjects';
import smoothing from '../effects/retouch/skin-smoothing';

export function hasPortrait(e: Partial<ObjectLocalEdit>) {
  return !!(e.shadows || e.skinSmoothing || e.teethWhitening);
}

// Process the object's bounding box before compositing through its alpha mask.
export function applyPortrait(
  { data, width, height }: Pick<ImageData, 'data' | 'width' | 'height'>,
  edit: Partial<ObjectLocalEdit>,
  scale: number,
) {
  if (edit.skinSmoothing) {
    const soft = smoothing.run(
      data,
      width,
      height,
      { amount: edit.skinSmoothing, texture: 90, radius: 5, area: 'skin' },
      { scale, seed: 0 },
    );
    for (let i = 0; i < data.length; i += 4) {
      // Retain high-contrast detail (lashes, freckles and lip edges).
      const diff = Math.max(
        Math.abs(soft[i] - data[i]),
        Math.abs(soft[i + 1] - data[i + 1]),
        Math.abs(soft[i + 2] - data[i + 2]),
      );
      if (data[i + 3] && diff <= 10) for (let c = 0; c < 3; c++) data[i + c] = soft[i + c];
    }
  }
  const tone = (edit.shadows ?? 0) / 100;
  const white = (edit.teethWhitening ?? 0) / 100;
  if (!tone && !white) return;
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2];
    const y = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    const lift = 400 * tone * y * Math.pow(Math.max(0, 1 - y / 0.8), 2);
    // Reduce yellow chroma toward neutral, never add blue beyond neutral.
    const yellow = Math.max(0, Math.min(r, g) - b);
    const mix =
      white *
      Math.min(1, yellow / 12) *
      Math.max(0, Math.min(1, (y - 0.35) * 4)) *
      Math.max(0, Math.min(1, (48 - Math.abs(r - g)) / 30));
    for (let c = 0; c < 3; c++) data[i + c] += lift + mix * (255 * y - data[i + c]);
  }
}
