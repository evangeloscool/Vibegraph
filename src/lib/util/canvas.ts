export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function loadImage(url: string, failure = 'Could not read an image'): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(failure));
    img.src = url;
  });
}

/** A whole-photo alpha plane as a white PNG with soft edges, plus where it has anything (0–1). */
export function alphaToMask(alpha: Uint8Array, w: number, h: number, feather: number, threshold = 1) {
  const box = alphaBox(alpha, w, h, threshold);
  if (!box) return null;
  const hard = makeCanvas(w, h);
  const hctx = hard.getContext('2d')!;
  const img = hctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
    img.data[o + 3] = alpha[i];
  }
  hctx.putImageData(img, 0, 0);

  const soft = makeCanvas(w, h);
  const sctx = soft.getContext('2d')!;
  sctx.filter = `blur(${feather}px)`;
  sctx.drawImage(hard, 0, 0);
  return {
    maskDataUrl: soft.toDataURL('image/png'),
    bounds: {
      x: box.x0 / w,
      y: box.y0 / h,
      w: Math.max(0.02, (box.x1 - box.x0 + 1) / w),
      h: Math.max(0.02, (box.y1 - box.y0 + 1) / h),
    },
  };
}

/** Smallest box around every pixel at or above `threshold` (inclusive edges). */
export function alphaBox(alpha: Uint8Array, w: number, h: number, threshold = 1) {
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (alpha[row + x] < threshold) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}
