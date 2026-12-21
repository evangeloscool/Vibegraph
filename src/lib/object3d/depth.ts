/** Asks the depth worker about a picture. The model (27–50 MB) downloads once, the first time it is used. */
type DepthMap = { depth: Float32Array; w: number; h: number };

let worker: Worker | null = null;
let next = 1;
const waiting = new Map<
  number,
  { resolve: (d: DepthMap) => void; reject: (e: Error) => void; progress?: (percent: number) => void }
>();

function start(): Worker {
  const w = new Worker(new URL('./depth.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = ({ data }) => {
    if (data.type === 'progress') return waiting.forEach((x) => x.progress?.(data.percent));
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.type === 'done') job?.resolve(data);
    else job?.reject(new Error(data.message));
  };
  w.onerror = () => {
    worker = null;
    waiting.forEach((x) => x.reject(new Error('The depth model stopped')));
    waiting.clear();
  };
  return w;
}

export function estimateDepth(
  rgb: Uint8ClampedArray,
  w: number,
  h: number,
  progress?: (percent: number) => void,
): Promise<DepthMap> {
  worker ??= start();
  const id = next++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject, progress });
    worker!.postMessage({ id, rgb, w, h }, [rgb.buffer]);
  });
}
