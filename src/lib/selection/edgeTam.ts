export interface EdgeTamPoint {
  x: number; // 0..1 in image content space
  y: number; // 0..1 in image content space
  label: 0 | 1; // 1 = include, 0 = exclude
}

export interface EdgeTamMaskCandidate {
  iou: number;
  pixelCount: number;
  nx: number;
  ny: number;
  nw: number;
  nh: number;
  width: number;
  height: number;
  alpha: Uint8Array;
  /** Present on full-detail masks: how much smaller the mask is drawn on screen. */
  displayScale?: number;
  /** A Tab alternative whose edges aren't refined yet: call refineCandidate when it's shown. */
  draft?: boolean;
}

/** Drag-box prompt: two opposite corners in image content space (0..1). */
export interface EdgeTamBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The selection being refined, cropped like a candidate (content-normalized box). */
export interface EdgeTamBaseMask {
  nx: number;
  ny: number;
  nw: number;
  nh: number;
  width: number;
  height: number;
  alpha: Uint8Array;
}

interface EdgeTamDecodeResult {
  candidates: EdgeTamMaskCandidate[];
  bestIndex: number;
  /** Identifies this answer for refineCandidate. */
  requestId: number;
}

export type EdgeTamPhase = 'idle' | 'loading' | 'encoding' | 'ready' | 'error';

interface EdgeTamStatusEvent {
  phase: EdgeTamPhase;
  message: string;
  progress?: number;
  device?: 'webgpu' | 'wasm';
}

type StatusListener = (ev: EdgeTamStatusEvent) => void;

class EdgeTamClient {
  private worker: Worker | null = null;
  private statusListeners = new Set<StatusListener>();
  private currentImageId: string | null = null;
  private readyImageId: string | null = null;
  private nextRequestId = 1;

  private pendingEncodes = new Map<string, { resolve: (ok: boolean) => void }>();
  private pendingDecodes = new Map<number, { resolve: (res: EdgeTamDecodeResult | null) => void }>();
  private pendingRefines = new Map<string, (c: EdgeTamMaskCandidate | null) => void>();

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('./edgeTam.worker.ts', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = (event: MessageEvent) => {
      if (this.worker !== worker) return;
      const data = event.data;
      if (data.type === 'status') {
        const ev: EdgeTamStatusEvent = {
          phase: data.phase,
          message: data.message,
          progress: data.progress,
          device: data.device,
        };
        for (const fn of this.statusListeners) fn(ev);
      } else if (data.type === 'encoded') {
        if (data.imageId === this.currentImageId) this.readyImageId = data.imageId;
        const waiter = this.pendingEncodes.get(data.imageId);
        if (waiter) {
          this.pendingEncodes.delete(data.imageId);
          waiter.resolve(true);
        }
      } else if (data.type === 'encode-error') {
        const waiter = this.pendingEncodes.get(data.imageId);
        if (waiter) {
          this.pendingEncodes.delete(data.imageId);
          waiter.resolve(false);
        }
      } else if (data.type === 'decoded') {
        if (data.error) {
          console.error('[EdgeTAM Client] Decode error:', data.error);
        }
        const waiter = this.pendingDecodes.get(data.requestId);
        if (waiter) {
          this.pendingDecodes.delete(data.requestId);
          if (data.candidates && data.candidates.length > 0) {
            waiter.resolve({
              candidates: data.candidates,
              bestIndex: data.bestIndex ?? 0,
              requestId: data.requestId,
            });
          } else {
            waiter.resolve(null);
          }
        }
      } else if (data.type === 'refined') {
        const key = `${data.requestId}:${data.index}`;
        const waiter = this.pendingRefines.get(key);
        if (waiter) {
          this.pendingRefines.delete(key);
          waiter(data.candidate ?? null);
        }
      }
    };

    worker.onerror = (err) => {
      console.error('[Object Select Client] Worker error:', err);
      for (const fn of this.statusListeners) {
        fn({ phase: 'error', message: 'Object Select worker crashed' });
      }
      for (const [, w] of this.pendingEncodes) w.resolve(false);
      this.pendingEncodes.clear();
      for (const [, w] of this.pendingDecodes) w.resolve(null);
      this.pendingDecodes.clear();
      for (const [, w] of this.pendingRefines) w(null);
      this.pendingRefines.clear();
      this.readyImageId = null;
      this.worker = null;
    };

    this.worker = worker;
    return worker;
  }

  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  isReadyFor(imageId: string | null): boolean {
    return Boolean(imageId && this.readyImageId === imageId);
  }

  async encodeImage(imageId: string, dataUrl: string): Promise<boolean> {
    if (imageId !== this.currentImageId) this.readyImageId = null;
    this.currentImageId = imageId;
    if (this.readyImageId === imageId) return true;
    const worker = this.ensureWorker();
    return await new Promise<boolean>((resolve) => {
      const previous = this.pendingEncodes.get(imageId);
      if (previous) {
        this.pendingEncodes.set(imageId, {
          resolve(ok) {
            previous.resolve(ok);
            resolve(ok);
          },
        });
        return;
      }
      this.pendingEncodes.set(imageId, { resolve });
      worker.postMessage({ type: 'encode', imageId, dataUrl });
    });
  }

  async decodePoints(
    imageId: string,
    points: EdgeTamPoint[],
    isHover = false,
    base?: EdgeTamBaseMask,
    opts?: { detailUrl?: string; box?: EdgeTamBox; boxOp?: 'add' | 'exclude' },
  ): Promise<EdgeTamDecodeResult | null> {
    const box = opts?.box;
    if (!this.worker || this.readyImageId !== imageId || (points.length === 0 && !box)) {
      return null;
    }
    const requestId = this.nextRequestId++;
    // State proxies can't be posted to a worker
    const plainPoints: EdgeTamPoint[] = points.map((p) => ({
      x: Number(p.x),
      y: Number(p.y),
      label: p.label === 0 ? 0 : 1,
    }));
    return await new Promise<EdgeTamDecodeResult | null>((resolve) => {
      this.pendingDecodes.set(requestId, { resolve });
      this.worker!.postMessage({
        type: 'decode',
        requestId,
        imageId,
        points: plainPoints,
        detailUrl: opts?.detailUrl,
        isHover,
        // Copied so the canvas keeps its own mask buffer
        base: base
          ? {
              nx: Number(base.nx),
              ny: Number(base.ny),
              nw: Number(base.nw),
              nh: Number(base.nh),
              width: base.width,
              height: base.height,
              alpha: base.alpha.slice(),
            }
          : undefined,
        box: box ? { x0: Number(box.x0), y0: Number(box.y0), x1: Number(box.x1), y1: Number(box.y1) } : undefined,
        boxOp: opts?.boxOp,
      });
    });
  }

  /** Edge-refines a draft Tab alternative from an earlier click; null if it's no longer cached. */
  async refineCandidate(imageId: string, requestId: number, index: number): Promise<EdgeTamMaskCandidate | null> {
    if (!this.worker || this.readyImageId !== imageId) return null;
    const key = `${requestId}:${index}`;
    const existing = this.pendingRefines.get(key);
    if (existing) existing(null);
    return await new Promise<EdgeTamMaskCandidate | null>((resolve) => {
      this.pendingRefines.set(key, resolve);
      this.worker!.postMessage({ type: 'refine', requestId, imageId, index });
    });
  }

  resetImage() {
    this.currentImageId = null;
    this.readyImageId = null;
  }

  get activeImageId(): string | null {
    return this.currentImageId;
  }
}

export const edgeTam = new EdgeTamClient();
