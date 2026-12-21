/** Depth Anything V2 Small (Apache-2.0): how near each part of a picture is. Runs on this device. */
import {
  AutoProcessor,
  DepthAnythingForDepthEstimation,
  RawImage,
  env,
  type PreTrainedModel,
  type Processor,
  type Tensor,
} from '@huggingface/transformers';

env.allowLocalModels = false;
env.useBrowserCache = true;
const REPO = 'onnx-community/depth-anything-v2-small';

let ready: Promise<{ model: PreTrainedModel; processor: Processor }> | null = null;

async function load() {
  const files = new Map<string, [number, number]>();
  const progress_callback = (info: object) => {
    const p = info as { file?: string; loaded?: number; total?: number };
    if (!p.file || !p.total) return;
    files.set(p.file, [p.loaded ?? 0, p.total]);
    const all = [...files.values()].reduce((s, [a, b]) => [s[0] + a, s[1] + b], [0, 0]);
    self.postMessage({ type: 'progress', percent: Math.min(99, Math.round((all[0] / all[1]) * 100)) });
  };
  const processor = await AutoProcessor.from_pretrained(REPO, {});
  const gpu = await (
    navigator as unknown as { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }
  ).gpu
    ?.requestAdapter()
    .catch(() => null);
  if (gpu?.features.has('shader-f16')) {
    try {
      return {
        processor,
        model: await DepthAnythingForDepthEstimation.from_pretrained(REPO, {
          device: 'webgpu',
          dtype: 'fp16',
          progress_callback,
        }),
      };
    } catch (e) {
      console.warn('[Depth] graphics card not usable, using the processor', e);
      files.clear();
    }
  }
  return {
    processor,
    model: await DepthAnythingForDepthEstimation.from_pretrained(REPO, {
      device: 'wasm',
      dtype: 'q8',
      progress_callback,
    }),
  };
}

self.onmessage = async ({ data }: MessageEvent<{ id: number; rgb: Uint8ClampedArray; w: number; h: number }>) => {
  try {
    ready ??= load();
    const { model, processor } = await ready;
    const inputs = await processor(new RawImage(data.rgb, data.w, data.h, 3));
    const { predicted_depth } = (await model(inputs)) as { predicted_depth: Tensor };
    const [h, w] = predicted_depth.dims.slice(-2);
    const depth = Float32Array.from(predicted_depth.data as Float32Array);
    (self as unknown as Worker).postMessage({ type: 'done', id: data.id, depth, w, h }, [depth.buffer]);
  } catch (e) {
    ready = null;
    self.postMessage({ type: 'error', id: data.id, message: e instanceof Error ? e.message : String(e) });
  }
};
