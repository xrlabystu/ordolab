import * as THREE from 'three';
import type { TessellationResult } from './tessellate';

export interface WebGpuPathTracerSession {
  setPaused: (paused: boolean) => void;
  updateCamera: () => void;
  reset: () => void;
  dispose: () => void;
}

export interface StartWebGpuPathTracerOptions {
  canvas: HTMLCanvasElement;
  container: HTMLElement;
  camera: THREE.Camera;
  tessResult: TessellationResult;
  isDarkUi: boolean;
  lightPosition?: THREE.Vector3;
  maxSamples: number;
  initialPaused: boolean;
  onStatus: (status: string) => void;
  onSamples: (samples: number) => void;
  onCameraChangeSubscribe?: (listener: () => void) => () => void;
  isCancelled: () => boolean;
}

interface InternalTracer {
  setScene: (s: THREE.Scene, c: THREE.Camera) => Promise<void>;
  renderSample: () => void;
  updateCamera: () => void;
  reset: () => void;
  pause: boolean;
  maxSamples: number;
  getSampleCountsAsync: () => Promise<{ avg: number }>;
  dispose: () => void;
}

interface InternalGpuRenderer {
  init: () => Promise<void>;
  setSize: (w: number, h: number, updateStyle?: boolean) => void;
  dispose: () => void;
}

/**
 * Dynamically imports `three/webgpu` and `three-gpu-pathtracer/webgpu` only when
 * the user explicitly launches WebGPU Path Tracing from /3d.
 */
export async function startWebGpuPathTracer(
  options: StartWebGpuPathTracerOptions
): Promise<WebGpuPathTracerSession | null> {
  const {
    canvas,
    container,
    camera,
    tessResult,
    isDarkUi,
    lightPosition,
    maxSamples,
    initialPaused,
    onStatus,
    onSamples,
    onCameraChangeSubscribe,
    isCancelled,
  } = options;

  let disposed = false;
  let ptRaf = 0;
  let tracer: InternalTracer | null = null;
  let gpuRenderer: InternalGpuRenderer | null = null;
  let cloneGeo: THREE.BufferGeometry | null = null;
  let ptMat: THREE.MeshStandardMaterial | null = null;
  let unsubscribeCam: (() => void) | null = null;

  const disposeAll = () => {
    if (disposed) return;
    disposed = true;
    if (ptRaf) {
      window.cancelAnimationFrame(ptRaf);
      ptRaf = 0;
    }
    unsubscribeCam?.();
    unsubscribeCam = null;
    try {
      tracer?.dispose();
    } catch {
      // ignore dispose errors on teardown
    }
    tracer = null;
    try {
      gpuRenderer?.dispose();
    } catch {
      // ignore dispose errors on teardown
    }
    gpuRenderer = null;
    cloneGeo?.dispose();
    cloneGeo = null;
    ptMat?.dispose();
    ptMat = null;
  };

  try {
    onStatus('Загрузка WebGPU трассировщика…');
    const threeWebGpu = (await import('three/webgpu')) as unknown as {
      WebGPURenderer: new (opts: {
        canvas: HTMLCanvasElement;
        antialias?: boolean;
      }) => InternalGpuRenderer;
    };
    const { WebGPUPathTracer } = await import('three-gpu-pathtracer/webgpu');

    if (isCancelled() || disposed) {
      disposeAll();
      return null;
    }

    onStatus('Инициализация WebGPU трассировщика…');
    const w = Math.max(120, container.clientWidth);
    const h = Math.max(120, container.clientHeight);
    canvas.width = w;
    canvas.height = h;

    const webgpuRenderer = new threeWebGpu.WebGPURenderer({
      canvas,
      antialias: true,
    });
    if (!webgpuRenderer) {
      throw new Error('WebGPURenderer unavailable');
    }
    await webgpuRenderer.init();
    if (isCancelled() || disposed) {
      webgpuRenderer.dispose();
      disposeAll();
      return null;
    }
    webgpuRenderer.setSize(w, h, false);
    gpuRenderer = webgpuRenderer;

    const ptScene = new THREE.Scene();
    ptScene.background = new THREE.Color(isDarkUi ? '#0f1115' : '#f1f5f9');

    cloneGeo = new THREE.BufferGeometry();
    cloneGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(tessResult.positions, 3)
    );
    cloneGeo.setAttribute(
      'normal',
      new THREE.BufferAttribute(tessResult.normals, 3)
    );
    cloneGeo.setIndex(new THREE.BufferAttribute(tessResult.indices, 1));

    ptMat = new THREE.MeshStandardMaterial({
      color: '#e7e0d2',
      roughness: 0.65,
      metalness: 0.05,
    });
    const ptMesh = new THREE.Mesh(cloneGeo, ptMat);
    ptScene.add(ptMesh);

    const ptLight = new THREE.DirectionalLight('#fff9ef', 2.4);
    if (lightPosition) {
      ptLight.position.copy(lightPosition);
    } else {
      ptLight.position.set(300, 450, 300);
    }
    ptScene.add(ptLight);
    ptScene.add(new THREE.AmbientLight('#ffffff', 0.4));

    const pt = new WebGPUPathTracer(
      webgpuRenderer as unknown as ConstructorParameters<
        typeof WebGPUPathTracer
      >[0]
    ) as unknown as InternalTracer;
    pt.maxSamples = maxSamples;
    pt.pause = initialPaused;
    await pt.setScene(ptScene, camera);

    if (isCancelled() || disposed) {
      pt.dispose();
      disposeAll();
      return null;
    }
    tracer = pt;
    onStatus(initialPaused ? 'Пауза' : 'Активно');

    const handleCameraMove = () => {
      if (!tracer || disposed) return;
      tracer.updateCamera();
      tracer.reset();
    };
    if (onCameraChangeSubscribe) {
      unsubscribeCam = onCameraChangeSubscribe(handleCameraMove);
    }

    let sampleTick = 0;
    const step = async () => {
      if (isCancelled() || disposed || !tracer) return;
      if (!document.hidden && !tracer.pause) {
        tracer.renderSample();
        sampleTick++;
        if (sampleTick % 4 === 0) {
          try {
            const counts = await tracer.getSampleCountsAsync();
            if (!isCancelled() && !disposed) {
              onSamples(Math.round(counts.avg));
            }
          } catch {
            // ignore sample polling error
          }
        }
      }
      ptRaf = window.requestAnimationFrame(() => {
        void step();
      });
    };
    void step();

    return {
      setPaused(paused: boolean) {
        if (!tracer || disposed) return;
        tracer.pause = paused;
        onStatus(paused ? 'Пауза' : 'Активно');
      },
      updateCamera() {
        if (!tracer || disposed) return;
        tracer.updateCamera();
      },
      reset() {
        if (!tracer || disposed) return;
        tracer.reset();
      },
      dispose: disposeAll,
    };
  } catch (err) {
    disposeAll();
    throw err;
  }
}
