/** Runs effects away from the interface, so a full-size photo doesn't freeze it (stackWorker.ts). */
import { addLut, type CubeLut } from '../color/lut';
import { runStack, type FilterInstance } from './filters';

export interface StackJob {
  id: number;
  data: Uint8ClampedArray<ArrayBuffer>;
  w: number;
  h: number;
  stack: FilterInstance[];
  scale: number;
  /** One per effect: where it applies, or null (whole photo, or its object is gone). */
  masks: (Float32Array | null)[];
  luts: CubeLut[];
}
export type StackAnswer = { id: number; data?: Uint8ClampedArray<ArrayBuffer>; error?: string };

self.onmessage = ({ data: job }: MessageEvent<StackJob>) => {
  const { id, data, w, h, stack, scale, masks } = job;
  let answer: StackAnswer;
  try {
    for (const lut of job.luts) addLut(lut);
    const out = runStack(data, w, h, stack, { scale, maskFor: (inst) => masks[stack.indexOf(inst)] }, scale);
    answer = { id, data: out as Uint8ClampedArray<ArrayBuffer> };
  } catch (err) {
    answer = { id, error: err instanceof Error ? err.message : String(err) };
  }
  self.postMessage(answer, { transfer: answer.data ? [answer.data.buffer] : [] });
};
