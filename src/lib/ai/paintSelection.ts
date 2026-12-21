import type { EdgeTamPoint } from '../selection/edgeTam';

type PaintResult = {
  connected: Uint8Array;
  seams: Uint8Array;
  refined: Uint8Array | null;
  expected: Uint8Array;
};

// One job owns its input buffers and cannot change the active EdgeTAM session.
export async function selectPaint(
  w: number,
  h: number,
  rgba: Uint8ClampedArray,
  prior: Uint8Array,
  outline: Uint8Array | null,
  points: EdgeTamPoint[],
  cancelled: () => boolean,
): Promise<PaintResult | null> {
  const worker = new Worker(new URL('../selection/panelCut.worker.ts', import.meta.url), { type: 'module' });
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    return await new Promise<PaintResult | null>((resolve, reject) => {
      const start = performance.now();
      timer = setInterval(() => {
        if (cancelled() || performance.now() - start > 12000) resolve(null);
      }, 120);
      worker.onmessage = (event) => resolve(event.data);
      worker.onerror = (event) => reject(new Error(event.message));
      worker.onmessageerror = () => resolve(null);
      worker.postMessage({ w, h, rgba, prior, outline, points }, [prior.buffer]);
    });
  } finally {
    clearInterval(timer);
    worker.terminate();
  }
}
