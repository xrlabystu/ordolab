import type { TessellationResult } from './tessellate';
import {
  executeTessellationRequest,
  type WorkerTessellateRequest,
  type WorkerTessellateResponse,
} from './tessellate-runner';

export type TessellateJobPayload =
  | Omit<Extract<WorkerTessellateRequest, { operator: 'extrude' }>, 'requestId'>
  | Omit<Extract<WorkerTessellateRequest, { operator: 'sweep' }>, 'requestId'>
  | Omit<Extract<WorkerTessellateRequest, { operator: 'revolve' }>, 'requestId'>
  | Omit<Extract<WorkerTessellateRequest, { operator: 'loft' }>, 'requestId'>
  | Omit<Extract<WorkerTessellateRequest, { operator: 'hybrid' }>, 'requestId'>
  | Omit<Extract<WorkerTessellateRequest, { operator: 'square' }>, 'requestId'>
  | Omit<Extract<WorkerTessellateRequest, { operator: 'pediment' }>, 'requestId'>
  | Omit<Extract<WorkerTessellateRequest, { operator: 'opening' }>, 'requestId'>
  | Omit<Extract<WorkerTessellateRequest, { operator: 'multi_sweep' }>, 'requestId'>;

export interface TessellationJobOutcome {
  result: TessellationResult;
  durationMs: number;
  usedWorker: boolean;
}

class WorkerTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkerTransportError';
  }
}

class WorkerDisposedError extends Error {
  constructor() {
    super('Tessellation worker disposed');
    this.name = 'WorkerDisposedError';
  }
}

interface PendingJob {
  resolve: (value: TessellationJobOutcome) => void;
  reject: (err: Error) => void;
  timeoutId: ReturnType<typeof setTimeout> | null;
}

const DEFAULT_WORKER_TIMEOUT_MS = 2500;

export class TessellationWorkerClient {
  private worker: Worker | null = null;
  private workerBroken = false;
  private disposed = false;
  private nextRequestId = 1;
  private pending = new Map<number, PendingJob>();
  private readonly timeoutMs: number;

  constructor(options?: { timeoutMs?: number }) {
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_WORKER_TIMEOUT_MS;
  }

  private failAllPendingAsTransport(reason: string): void {
    this.workerBroken = true;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const [, job] of this.pending.entries()) {
      if (job.timeoutId !== null) clearTimeout(job.timeoutId);
      job.reject(new WorkerTransportError(reason));
    }
    this.pending.clear();
  }

  private ensureWorker(): Worker | null {
    if (this.disposed || this.workerBroken) return null;
    if (typeof Worker === 'undefined') return null;
    if (this.worker) return this.worker;

    try {
      const w = new Worker(
        new URL('./tessellate.worker.ts', import.meta.url)
      );
      w.onmessage = (event: MessageEvent<WorkerTessellateResponse>) => {
        const msg = event.data;
        if (!msg || typeof msg.requestId !== 'number') return;
        const job = this.pending.get(msg.requestId);
        if (!job) return;
        if (job.timeoutId !== null) clearTimeout(job.timeoutId);
        this.pending.delete(msg.requestId);
        if (msg.ok) {
          job.resolve({
            result: {
              positions: new Float32Array(msg.positionsBuffer),
              normals: new Float32Array(msg.normalsBuffer),
              ...(msg.uvsBuffer ? { uvs: new Float32Array(msg.uvsBuffer) } : {}),
              ...(msg.uv1sBuffer ? { uv1s: new Float32Array(msg.uv1sBuffer) } : {}),
              ...(msg.tangentsBuffer
                ? { tangents: new Float32Array(msg.tangentsBuffer) }
                : {}),
              indices: new Uint32Array(msg.indicesBuffer),
              edgePositions: new Float32Array(msg.edgePositionsBuffer),
              meta: msg.meta,
            },
            durationMs: msg.durationMs,
            usedWorker: true,
          });
        } else {
          job.reject(new Error(msg.error));
        }
      };
      w.onerror = () => {
        this.failAllPendingAsTransport('Web Worker failed, falling back to main thread');
      };
      w.onmessageerror = () => {
        this.failAllPendingAsTransport('Web Worker message error, falling back to main thread');
      };
      this.worker = w;
      return w;
    } catch {
      this.workerBroken = true;
      return null;
    }
  }

  public async run(payload: TessellateJobPayload): Promise<TessellationJobOutcome> {
    if (this.disposed) {
      throw new WorkerDisposedError();
    }
    const requestId = this.nextRequestId++;
    const req = { ...payload, requestId } as WorkerTessellateRequest;

    const worker = this.ensureWorker();
    if (worker) {
      try {
        return await new Promise<TessellationJobOutcome>((resolve, reject) => {
          const timeoutId = setTimeout(() => {
            if (!this.pending.has(requestId)) return;
            this.failAllPendingAsTransport('Web Worker timed out, falling back to main thread');
          }, this.timeoutMs);

          this.pending.set(requestId, { resolve, reject, timeoutId });
          try {
            worker.postMessage(req);
          } catch (postErr) {
            clearTimeout(timeoutId);
            this.pending.delete(requestId);
            this.workerBroken = true;
            reject(
              new WorkerTransportError(
                postErr instanceof Error ? postErr.message : 'postMessage failed'
              )
            );
          }
        });
      } catch (err) {
        if (err instanceof WorkerDisposedError) {
          throw err;
        }
        if (!(err instanceof WorkerTransportError)) {
          throw err;
        }
        // Transport failure/timeout -> fall through to main-thread fallback
      }
    }

    if (this.disposed) {
      throw new WorkerDisposedError();
    }

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const result = executeTessellationRequest(req);
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      result,
      durationMs: Math.max(0, t1 - t0),
      usedWorker: false,
    };
  }

  public dispose(): void {
    this.disposed = true;
    for (const [, job] of this.pending.entries()) {
      if (job.timeoutId !== null) clearTimeout(job.timeoutId);
      job.reject(new WorkerDisposedError());
    }
    this.pending.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
