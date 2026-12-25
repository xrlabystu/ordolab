import * as THREE from 'three';
import type { TessellationResult } from './tessellate';

export type Export2DFormat = 'dxf' | 'svg' | 'png' | 'jpg';
export type RasterPresetId = 'viewport' | 'hd' | 'fhd' | 'qhd' | 'uhd' | 'custom';

export interface ProjectedSegment2D {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface ProjectEdges2DResult {
  segments: ProjectedSegment2D[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  /** true when projected from OrthographicCamera (exact 1:1 mm dimensions) */
  exactScaleMm: boolean;
}

export interface Export2DVectorOutput {
  content: string;
  mimeType: string;
  extension: 'dxf' | 'svg';
  segmentCount: number;
  width: number;
  height: number;
  exactScaleMm: boolean;
}

export interface RasterSizeEstimate {
  width: number;
  height: number;
  pixels: number;
  megapixels: number;
  estimatedBytes: number;
  estimatedMb: number;
}

export const RASTER_RESOLUTION_PRESETS: ReadonlyArray<{
  id: Exclude<RasterPresetId, 'viewport' | 'custom'>;
  label: string;
  width: number;
  height: number;
}> = [
  { id: 'hd', label: 'HD (1280×720)', width: 1280, height: 720 },
  { id: 'fhd', label: 'Full HD (1920×1080)', width: 1920, height: 1080 },
  { id: 'qhd', label: '2K (2560×1440)', width: 2560, height: 1440 },
  { id: 'uhd', label: '4K (3840×2160)', width: 3840, height: 2160 },
];

export function clampRasterDimension(value: number, fallback = 1280): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(128, Math.min(8192, Math.round(value)));
}

/**
 * Estimates output file size for JPG (workspace screenshot) and PNG (transparent object)
 * based on typical compression ratios of architectural CAD renders.
 */
export function estimateRasterFileSize(
  width: number,
  height: number,
  format: 'png' | 'jpg'
): RasterSizeEstimate {
  const w = clampRasterDimension(width);
  const h = clampRasterDimension(height);
  const pixels = w * h;
  const megapixels = pixels / 1_000_000;
  // Transparent PNG with crisp edges typically averages ~0.28 B/px; JPG q=0.92 ~0.18 B/px.
  const bytesPerPixel = format === 'png' ? 0.28 : 0.18;
  const headerOverhead = format === 'png' ? 16_384 : 12_288;
  const estimatedBytes = Math.min(
    pixels * 4,
    Math.max(headerOverhead, Math.round(pixels * bytesPerPixel + headerOverhead))
  );
  return {
    width: w,
    height: h,
    pixels,
    megapixels,
    estimatedBytes,
    estimatedMb: estimatedBytes / (1024 * 1024),
  };
}

export function formatEstimatedMb(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb < 0.01) return '< 0.01 МБ';
  return `~${mb.toFixed(2)} МБ`;
}

/**
 * Extracts crisp 3D edge segments from a TessellationResult.
 * Uses tessResult.edgePositions when available, otherwise falls back to EdgesGeometry.
 */
export function getExportableEdges(tessResult: TessellationResult): Float32Array {
  if (tessResult.edgePositions && tessResult.edgePositions.length >= 6) {
    return tessResult.edgePositions;
  }
  if (tessResult.positions.length < 9 || tessResult.indices.length < 3) {
    return new Float32Array(0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(tessResult.positions, 3));
  geo.setIndex(new THREE.BufferAttribute(tessResult.indices, 1));
  const edgesGeo = new THREE.EdgesGeometry(geo, 18);
  const posAttr = edgesGeo.getAttribute('position');
  const out =
    posAttr && posAttr.array instanceof Float32Array
      ? new Float32Array(posAttr.array)
      : new Float32Array(0);
  edgesGeo.dispose();
  geo.dispose();
  return out;
}

/**
 * Clips a homogeneous 4D segment (x, y, z, w) against the canonical clip cube
 * (-w <= x, y, z <= w) using Liang-Barsky parameterization in clip space.
 */
function clipHomogeneousSegment(
  p0: THREE.Vector4,
  p1: THREE.Vector4
): [THREE.Vector4, THREE.Vector4] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const dz = p1.z - p0.z;
  const dw = p1.w - p0.w;

  // Inequality: p(t) >= 0 -> q + t * d >= 0
  const planes: Array<[number, number]> = [
    [p0.x + p0.w, dx + dw], // x >= -w
    [p0.w - p0.x, dw - dx], // x <=  w
    [p0.y + p0.w, dy + dw], // y >= -w
    [p0.w - p0.y, dw - dy], // y <=  w
    [p0.z + p0.w, dz + dw], // z >= -w
    [p0.w - p0.z, dw - dz], // z <=  w
  ];

  for (const [q, d] of planes) {
    if (Math.abs(d) < 1e-12) {
      if (q < 0) return null;
      continue;
    }
    const r = -q / d;
    if (d > 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }

  if (t0 > t1) return null;

  const out0 = new THREE.Vector4(
    p0.x + dx * t0,
    p0.y + dy * t0,
    p0.z + dz * t0,
    p0.w + dw * t0
  );
  const out1 = new THREE.Vector4(
    p0.x + dx * t1,
    p0.y + dy * t1,
    p0.z + dz * t1,
    p0.w + dw * t1
  );
  if (out0.w <= 1e-6 || out1.w <= 1e-6) return null;
  return [out0, out1];
}

function quantKey(x1: number, y1: number, x2: number, y2: number, scale: number): string {
  const ax = Math.round(x1 * scale);
  const ay = Math.round(y1 * scale);
  const bx = Math.round(x2 * scale);
  const by = Math.round(y2 * scale);
  if (ax < bx || (ax === bx && ay <= by)) {
    return `${ax},${ay}|${bx},${by}`;
  }
  return `${bx},${by}|${ax},${ay}`;
}

/**
 * Projects 3D line segments using the exact active camera:
 * - OrthographicCamera: projects onto camera (right, up) basis in **exact 1:1 mm** (Y-up).
 * - PerspectiveCamera: clips lines to viewport frustum in screen pixels (Y-up, unitless/no scale).
 */
export function projectEdgeSegmentsTo2D(options: {
  edges: Float32Array;
  camera: THREE.Camera;
  viewportWidth: number;
  viewportHeight: number;
  deduplicate?: boolean;
}): ProjectEdges2DResult {
  const {
    edges,
    camera,
    viewportWidth,
    viewportHeight,
    deduplicate = true,
  } = options;
  const vpW = Math.max(1, viewportWidth);
  const vpH = Math.max(1, viewportHeight);

  camera.updateMatrixWorld(true);
  if (
    camera instanceof THREE.PerspectiveCamera ||
    camera instanceof THREE.OrthographicCamera
  ) {
    camera.updateProjectionMatrix();
  }

  const isOrtho = camera instanceof THREE.OrthographicCamera;
  const seen = deduplicate ? new Set<string>() : null;
  const raw: ProjectedSegment2D[] = [];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  if (isOrtho) {
    // True orthographic projection in millimeters (rigid camera basis preserves exact lengths)
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();
    const forward = new THREE.Vector3();
    camera.matrixWorld.extractBasis(right, up, forward);
    right.normalize();
    up.normalize();

    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();

    for (let i = 0; i + 5 < edges.length; i += 6) {
      pA.set(edges[i], edges[i + 1], edges[i + 2]);
      pB.set(edges[i + 3], edges[i + 4], edges[i + 5]);

      const x1 = pA.dot(right);
      const y1 = pA.dot(up);
      const x2 = pB.dot(right);
      const y2 = pB.dot(up);

      if (Math.hypot(x2 - x1, y2 - y1) < 1e-3) continue;

      if (seen) {
        const key = quantKey(x1, y1, x2, y2, 100);
        if (seen.has(key)) continue;
        seen.add(key);
      }

      raw.push({ x1, y1, x2, y2 });
      if (x1 < minX) minX = x1;
      if (x2 < minX) minX = x2;
      if (x1 > maxX) maxX = x1;
      if (x2 > maxX) maxX = x2;
      if (y1 < minY) minY = y1;
      if (y2 < minY) minY = y2;
      if (y1 > maxY) maxY = y1;
      if (y2 > maxY) maxY = y2;
    }

    if (raw.length === 0) {
      return {
        segments: [],
        minX: 0,
        minY: 0,
        maxX: 0,
        maxY: 0,
        width: 0,
        height: 0,
        exactScaleMm: true,
      };
    }

    // Shift rigidly to origin (0, 0) while preserving exact 1:1 mm dimensions
    const segments = raw.map((s) => ({
      x1: s.x1 - minX,
      y1: s.y1 - minY,
      x2: s.x2 - minX,
      y2: s.y2 - minY,
    }));

    return {
      segments,
      minX: 0,
      minY: 0,
      maxX: maxX - minX,
      maxY: maxY - minY,
      width: maxX - minX,
      height: maxY - minY,
      exactScaleMm: true,
    };
  }

  // PerspectiveCamera: clip all lines against the current viewport frustum (no real-world scale)
  const vpMatrix = new THREE.Matrix4().multiplyMatrices(
    camera.projectionMatrix,
    camera.matrixWorldInverse
  );
  const v0 = new THREE.Vector4();
  const v1 = new THREE.Vector4();

  for (let i = 0; i + 5 < edges.length; i += 6) {
    v0.set(edges[i], edges[i + 1], edges[i + 2], 1).applyMatrix4(vpMatrix);
    v1.set(edges[i + 3], edges[i + 4], edges[i + 5], 1).applyMatrix4(vpMatrix);

    const clipped = clipHomogeneousSegment(v0, v1);
    if (!clipped) continue;
    const [c0, c1] = clipped;

    const ndcX1 = c0.x / c0.w;
    const ndcY1 = c0.y / c0.w;
    const ndcX2 = c1.x / c1.w;
    const ndcY2 = c1.y / c1.w;

    const x1 = (ndcX1 * 0.5 + 0.5) * vpW;
    const y1 = (ndcY1 * 0.5 + 0.5) * vpH; // Y-up in viewport space
    const x2 = (ndcX2 * 0.5 + 0.5) * vpW;
    const y2 = (ndcY2 * 0.5 + 0.5) * vpH;

    if (Math.hypot(x2 - x1, y2 - y1) < 0.15) continue;

    if (seen) {
      const key = quantKey(x1, y1, x2, y2, 10);
      if (seen.has(key)) continue;
      seen.add(key);
    }

    raw.push({ x1, y1, x2, y2 });
    if (x1 < minX) minX = x1;
    if (x2 < minX) minX = x2;
    if (x1 > maxX) maxX = x1;
    if (x2 > maxX) maxX = x2;
    if (y1 < minY) minY = y1;
    if (y2 < minY) minY = y2;
    if (y1 > maxY) maxY = y1;
    if (y2 > maxY) maxY = y2;
  }

  return {
    segments: raw,
    minX: raw.length > 0 ? minX : 0,
    minY: raw.length > 0 ? minY : 0,
    maxX: raw.length > 0 ? maxX : vpW,
    maxY: raw.length > 0 ? maxY : vpH,
    width: vpW,
    height: vpH,
    exactScaleMm: false,
  };
}

/**
 * Serializes projected 2D segments into clean SVG:
 * - exactScaleMm = true  -> width/height in "mm", 1:1 CAD dimensions
 * - exactScaleMm = false -> viewport pixel viewBox (unitless screen projection)
 */
export function serializeSegmentsToSvg(
  projected: ProjectEdges2DResult,
  options?: { strokeColor?: string; backgroundColor?: string | null }
): Export2DVectorOutput {
  const strokeColor = options?.strokeColor ?? '#111827';
  const w = Math.max(1, projected.width);
  const h = Math.max(1, projected.height);
  const pad = projected.exactScaleMm ? 0 : 0;
  const vbW = w + pad * 2;
  const vbH = h + pad * 2;

  const widthAttr = projected.exactScaleMm
    ? `${w.toFixed(3)}mm`
    : `${Math.round(w)}`;
  const heightAttr = projected.exactScaleMm
    ? `${h.toFixed(3)}mm`
    : `${Math.round(h)}`;
  const strokeWidth = projected.exactScaleMm
    ? Math.max(0.25, Math.min(1.5, Math.max(w, h) * 0.0012)).toFixed(3)
    : '1.15';

  // Flip Y from Y-up math space into SVG Y-down space
  const pathParts: string[] = [];
  for (const s of projected.segments) {
    const sy1 = vbH - s.y1;
    const sy2 = vbH - s.y2;
    pathParts.push(
      `M${s.x1.toFixed(projected.exactScaleMm ? 3 : 2)},${sy1.toFixed(projected.exactScaleMm ? 3 : 2)}L${s.x2.toFixed(projected.exactScaleMm ? 3 : 2)},${sy2.toFixed(projected.exactScaleMm ? 3 : 2)}`
    );
  }

  const bgRect = options?.backgroundColor
    ? `<rect width="${vbW.toFixed(2)}" height="${vbH.toFixed(2)}" fill="${options.backgroundColor}"/>`
    : '';

  const content = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthAttr}" height="${heightAttr}" viewBox="0 0 ${vbW.toFixed(projected.exactScaleMm ? 3 : 2)} ${vbH.toFixed(projected.exactScaleMm ? 3 : 2)}">`,
    bgRect,
    `  <g fill="none" stroke="${strokeColor}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">`,
    pathParts.length > 0 ? `    <path d="${pathParts.join('')}"/>` : '',
    '  </g>',
    '</svg>',
  ]
    .filter(Boolean)
    .join('\n');

  return {
    content,
    mimeType: 'image/svg+xml;charset=utf-8',
    extension: 'svg',
    segmentCount: projected.segments.length,
    width: w,
    height: h,
    exactScaleMm: projected.exactScaleMm,
  };
}

/**
 * Serializes projected 2D segments into spec-compliant AutoCAD R2000 (AC1015) DXF:
 * - exactScaleMm = true  -> $INSUNITS = 4 (millimeters), exact 1:1 mm LINE coordinates
 * - exactScaleMm = false -> $INSUNITS = 0 (unitless perspective screen projection)
 */
export function serializeSegmentsToDxf(
  projected: ProjectEdges2DResult
): Export2DVectorOutput {
  const lines: string[] = [];
  const pushPair = (code: number | string, value: number | string) => {
    lines.push(String(code), String(value));
  };

  let handle = 0x10;
  const entityLines: string[] = [];
  for (const s of projected.segments) {
    const h = (handle++).toString(16).toUpperCase();
    entityLines.push(
      '0',
      'LINE',
      '5',
      h,
      '330',
      '1F',
      '100',
      'AcDbEntity',
      '8',
      'VIEW_2D',
      '100',
      'AcDbLine',
      '10',
      s.x1.toFixed(6),
      '20',
      s.y1.toFixed(6),
      '30',
      '0.0',
      '11',
      s.x2.toFixed(6),
      '21',
      s.y2.toFixed(6),
      '31',
      '0.0'
    );
  }

  const minX = projected.segments.length > 0 ? projected.minX : 0;
  const minY = projected.segments.length > 0 ? projected.minY : 0;
  const maxX = projected.segments.length > 0 ? projected.maxX : Math.max(100, projected.width);
  const maxY = projected.segments.length > 0 ? projected.maxY : Math.max(100, projected.height);

  pushPair(0, 'SECTION');
  pushPair(2, 'HEADER');
  pushPair(9, '$ACADVER');
  pushPair(1, 'AC1015');
  pushPair(9, '$INSUNITS');
  pushPair(70, projected.exactScaleMm ? 4 : 0); // 4 = millimeters, 0 = unitless
  pushPair(9, '$EXTMIN');
  pushPair(10, minX.toFixed(6));
  pushPair(20, minY.toFixed(6));
  pushPair(30, '0.0');
  pushPair(9, '$EXTMAX');
  pushPair(10, maxX.toFixed(6));
  pushPair(20, maxY.toFixed(6));
  pushPair(30, '0.0');
  pushPair(9, '$HANDSEED');
  pushPair(5, (handle + 1).toString(16).toUpperCase());
  pushPair(0, 'ENDSEC');

  pushPair(0, 'SECTION');
  pushPair(2, 'TABLES');
  pushPair(0, 'TABLE');
  pushPair(2, 'LAYER');
  pushPair(5, '7');
  pushPair(330, '0');
  pushPair(100, 'AcDbSymbolTable');
  pushPair(70, 2);
  for (const [h, name, color] of [
    ['8', '0', 7],
    ['9', 'VIEW_2D', 7],
  ] as const) {
    pushPair(0, 'LAYER');
    pushPair(5, h);
    pushPair(330, '7');
    pushPair(100, 'AcDbSymbolTableRecord');
    pushPair(100, 'AcDbLayerTableRecord');
    pushPair(2, name);
    pushPair(70, 0);
    pushPair(62, color);
    pushPair(6, 'Continuous');
  }
  pushPair(0, 'ENDTAB');
  pushPair(0, 'ENDSEC');

  pushPair(0, 'SECTION');
  pushPair(2, 'ENTITIES');
  lines.push(...entityLines);
  pushPair(0, 'ENDSEC');
  pushPair(0, 'EOF');

  return {
    content: lines.join('\n') + '\n',
    mimeType: 'application/dxf',
    extension: 'dxf',
    segmentCount: projected.segments.length,
    width: projected.width,
    height: projected.height,
    exactScaleMm: projected.exactScaleMm,
  };
}

export function triggerTextDownload(
  content: string,
  filename: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Renders the current Three.js scene & camera snapshot to a PNG (transparent background,
 * object + outlines only) or JPG (workspace screenshot) Blob at the requested pixel size.
 */
export async function renderSceneToRasterBlob(options: {
  scene: THREE.Scene;
  camera: THREE.Camera;
  format: 'png' | 'jpg';
  width: number;
  height: number;
  backgroundHex: string;
  includeHelpers?: boolean;
  helperObjects?: Array<THREE.Object3D | null | undefined>;
  toneMapping?: THREE.ToneMapping;
  toneMappingExposure?: number;
  fallbackCanvas?: HTMLCanvasElement | null;
}): Promise<Blob> {
  const {
    scene,
    camera,
    format,
    width,
    height,
    backgroundHex,
    includeHelpers = format === 'jpg',
    helperObjects = [],
    toneMapping = THREE.ACESFilmicToneMapping,
    toneMappingExposure = 1.0,
    fallbackCanvas,
  } = options;

  const targetW = clampRasterDimension(width);
  const targetH = clampRasterDimension(height);
  const targetAspect = targetW / targetH;

  // Clone camera so the live viewport camera is never mutated
  const exportCam = camera.clone();
  if (exportCam instanceof THREE.PerspectiveCamera) {
    exportCam.aspect = targetAspect;
    exportCam.updateProjectionMatrix();
  } else if (exportCam instanceof THREE.OrthographicCamera) {
    const halfH =
      ((exportCam.top - exportCam.bottom) * 0.5) / Math.max(0.01, exportCam.zoom);
    exportCam.left = -halfH * targetAspect;
    exportCam.right = halfH * targetAspect;
    exportCam.top = halfH;
    exportCam.bottom = -halfH;
    exportCam.zoom = 1;
    exportCam.updateProjectionMatrix();
  }
  exportCam.updateMatrixWorld(true);

  const prevBg = scene.background;
  const prevVis = helperObjects.map((obj) => (obj ? obj.visible : null));

  let offscreenRenderer: THREE.WebGLRenderer | null = null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;

    offscreenRenderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: format === 'png',
      preserveDrawingBuffer: true,
    });
    offscreenRenderer.setPixelRatio(1);
    offscreenRenderer.setSize(targetW, targetH, false);
    offscreenRenderer.shadowMap.enabled = true;
    offscreenRenderer.shadowMap.type = THREE.PCFSoftShadowMap;
    offscreenRenderer.toneMapping = toneMapping;
    offscreenRenderer.toneMappingExposure = toneMappingExposure;
    offscreenRenderer.outputColorSpace = THREE.SRGBColorSpace;

    if (format === 'png') {
      // Transparent background, object + structural outlines only
      scene.background = null;
      offscreenRenderer.setClearColor(0x000000, 0);
      helperObjects.forEach((obj) => {
        if (obj) obj.visible = false;
      });
    } else {
      scene.background = new THREE.Color(backgroundHex);
      offscreenRenderer.setClearColor(backgroundHex, 1);
      if (!includeHelpers) {
        helperObjects.forEach((obj) => {
          if (obj) obj.visible = false;
        });
      }
    }

    offscreenRenderer.render(scene, exportCam);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(
        resolve,
        format === 'png' ? 'image/png' : 'image/jpeg',
        format === 'jpg' ? 0.92 : undefined
      )
    );
    if (!blob) {
      throw new Error('Не удалось сформировать растровое изображение.');
    }
    return blob;
  } catch (err) {
    // Graceful fallback onto live canvas if browser limits extra WebGL contexts
    if (fallbackCanvas && format === 'jpg') {
      const out = document.createElement('canvas');
      out.width = targetW;
      out.height = targetH;
      const ctx = out.getContext('2d');
      if (ctx) {
        ctx.fillStyle = backgroundHex;
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(fallbackCanvas, 0, 0, targetW, targetH);
        const fbBlob = await new Promise<Blob | null>((resolve) =>
          out.toBlob(resolve, 'image/jpeg', 0.92)
        );
        if (fbBlob) return fbBlob;
      }
    }
    throw err;
  } finally {
    scene.background = prevBg;
    helperObjects.forEach((obj, idx) => {
      if (obj && prevVis[idx] !== null) {
        obj.visible = prevVis[idx] as boolean;
      }
    });
    if (offscreenRenderer) {
      try {
        offscreenRenderer.dispose();
        offscreenRenderer.forceContextLoss();
      } catch {
        // ignore teardown errors
      }
    }
  }
}
