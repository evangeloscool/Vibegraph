/** The same effects as runStack, off the main thread. */
import { getLut } from '../color/lut';
import type { FilterInstance } from './filters';
import type { StackAnswer, StackJob } from './stack.worker';

/** A background worker of its own. `cancel` drops what it is busy with, so a newer job needn't wait. */
export function createStackWorker() {
  let worker: Worker | null = null;
  let nextId = 1;
  const waiting = new Map<
    number,
    { resolve: (d: Uint8ClampedArray<ArrayBuffer>) => void; reject: (e: Error) => void }
  >();

  function end(why: string) {
    worker?.terminate();
    worker = null;
    for (const job of waiting.values()) job.reject(new Error(why));
    waiting.clear();
  }

  function start(): Worker {
    const w = new Worker(new URL('./stack.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }: MessageEvent<StackAnswer>) => {
      const job = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.data) job?.resolve(data.data);
      else job?.reject(new Error(data.error ?? 'Effect failed'));
    };
    // It couldn't load or ran out of memory: the next job starts a new one
    w.onerror = (e) => end(e.message || 'The effects worker stopped');
    return w;
  }

  /** `data` is handed over: it is empty afterwards. */
  function run(
    data: Uint8ClampedArray<ArrayBuffer>,
    w: number,
    h: number,
    stack: FilterInstance[],
    scale: number,
    masks: (Float32Array | null)[] = stack.map(() => null),
  ): Promise<Uint8ClampedArray<ArrayBuffer>> {
    worker ??= start();
    const id = nextId++;
    const job: StackJob = {
      id,
      data,
      w,
      h,
      stack: JSON.parse(JSON.stringify(stack)), // reactive objects can't be sent
      scale,
      masks,
      luts: stack.flatMap((f) => (f.lutId?.startsWith('builtin-') ? [] : (getLut(f.lutId) ?? []))),
    };
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      worker!.postMessage(job, [data.buffer]);
    });
  }

  return { run, cancel: () => void (waiting.size && end('Cancelled')) };
}

/** For exports and layers. */
export const runStackInWorker = createStackWorker().run;
