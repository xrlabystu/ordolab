import {
  executeTessellationRequest,
  type WorkerTessellateFailure,
  type WorkerTessellateRequest,
  type WorkerTessellateResponse,
  type WorkerTessellateSuccess,
} from './tessellate-runner';

export {
  executeTessellationRequest,
  type WorkerTessellateFailure,
  type WorkerTessellateRequest,
  type WorkerTessellateResponse,
  type WorkerTessellateSuccess,
};

interface WorkerGlobalLike {
  onmessage?: ((ev: MessageEvent<WorkerTessellateRequest>) => void) | null;
  postMessage?: (msg: WorkerTessellateResponse, transfer?: Transferable[]) => void;
}

const workerGlobalCtor = (
  globalThis as unknown as { WorkerGlobalScope?: new () => object }
).WorkerGlobalScope;

const isWorkerContext =
  typeof workerGlobalCtor === 'function' &&
  typeof self !== 'undefined' &&
  self instanceof workerGlobalCtor;

if (isWorkerContext) {
  const workerScope = self as unknown as WorkerGlobalLike;
  workerScope.onmessage = (event: MessageEvent<WorkerTessellateRequest>) => {
    const req = event.data;
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const result = executeTessellationRequest(req);
      const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

      // Copy into dedicated ArrayBuffers in case slices share larger buffers
      const posCopy = new Float32Array(result.positions);
      const normCopy = new Float32Array(result.normals);
      const uvCopy = result.uvs ? new Float32Array(result.uvs) : null;
      const uv1Copy = result.uv1s ? new Float32Array(result.uv1s) : null;
      const tanCopy = result.tangents ? new Float32Array(result.tangents) : null;
      const idxCopy = new Uint32Array(result.indices);
      const edgeCopy = new Float32Array(result.edgePositions ?? []);

      const payload: WorkerTessellateSuccess = {
        requestId: req.requestId,
        ok: true,
        positionsBuffer: posCopy.buffer,
        normalsBuffer: normCopy.buffer,
        ...(uvCopy ? { uvsBuffer: uvCopy.buffer } : {}),
        ...(uv1Copy ? { uv1sBuffer: uv1Copy.buffer } : {}),
        ...(tanCopy ? { tangentsBuffer: tanCopy.buffer } : {}),
        indicesBuffer: idxCopy.buffer,
        edgePositionsBuffer: edgeCopy.buffer,
        meta: result.meta,
        durationMs: Math.max(0, t1 - t0),
      };

      const transfer: Transferable[] = [
        posCopy.buffer,
        normCopy.buffer,
        idxCopy.buffer,
        edgeCopy.buffer,
      ];
      if (uvCopy) transfer.push(uvCopy.buffer);
      if (uv1Copy) transfer.push(uv1Copy.buffer);
      if (tanCopy) transfer.push(tanCopy.buffer);

      workerScope.postMessage?.(payload, transfer);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Ошибка тесселяции 3D-профиля';
      const failure: WorkerTessellateFailure = {
        requestId: req.requestId,
        ok: false,
        error: message,
      };
      workerScope.postMessage?.(failure);
    }
  };
}
