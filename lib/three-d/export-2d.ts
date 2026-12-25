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
  hardSegmentCount?: number;
  silhouetteSegmentCount?: number;
  hiddenSegmentCount?: number;
  width: number;
  height: number;
  exactScaleMm: boolean;
}

export interface VectorLayer2DInput {
  hardEdges: Float32Array;
  silhouetteEdges?: Float32Array;
  hiddenHardEdges?: Float32Array;
  hiddenSilhouetteEdges?: Float32Array;
}

export interface SilhouetteExtractionOptions {
  /** Spatial vertex weld tolerance in mm (default 0.05 mm) */
  weldToleranceMm?: number;
  /** Skip degenerate edges shorter than this threshold in mm (default 0.05 mm) */
  minEdgeLengthMm?: number;
  /** Safety cap on triangle count for interactive responsiveness */
  maxTriangles?: number;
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
 * Extracts view-dependent silhouette edges (where adjacent welded triangles flip
 * between front-facing and back-facing relative to the active camera).
 * Gives exact outer contours on curved bodies (column entasis, torus, cavetto, cyma)
 * with ZERO interior facet lines on smooth surfaces.
 */
export function extractSilhouetteEdges(
  tessResult: TessellationResult,
  camera: THREE.Camera,
  options?: SilhouetteExtractionOptions
): Float32Array {
  const { positions, indices } = tessResult;
  const vertCount = Math.floor(positions.length / 3);
  const triCount = Math.floor(indices.length / 3);
  const maxTriangles = options?.maxTriangles ?? 150_000;
  if (vertCount < 3 || triCount < 1 || triCount > maxTriangles) {
    return new Float32Array(0);
  }

  camera.updateMatrixWorld(true);
  const isOrtho = camera instanceof THREE.OrthographicCamera;
  const orthoViewDir = new THREE.Vector3();
  const camWorldPos = new THREE.Vector3();

  if (isOrtho) {
    // Camera local +Z points from scene toward the camera in world space
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();
    camera.matrixWorld.extractBasis(right, up, orthoViewDir);
    orthoViewDir.normalize();
  } else {
    camera.getWorldPosition(camWorldPos);
  }

  const weldInv = 1 / Math.max(1e-4, options?.weldToleranceMm ?? 0.05);
  const minEdgeLen = Math.max(1e-4, options?.minEdgeLengthMm ?? 0.05);

  // Assign deterministic welded vertex ids so split UV/normal seams merge cleanly
  const weldMap = new Map<string, number>();
  const weldedId = new Int32Array(vertCount);
  let nextWeldId = 0;

  for (let i = 0; i < vertCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const key = `${Math.round(x * weldInv)},${Math.round(y * weldInv)},${Math.round(z * weldInv)}`;
    let id = weldMap.get(key);
    if (id === undefined) {
      id = nextWeldId++;
      weldMap.set(key, id);
    }
    weldedId[i] = id;
  }

  // Track edge adjacency: store first face facing sign and exact endpoints
  const edgeMap = new Map<
    string,
    {
      frontCount: number;
      backCount: number;
      x1: number;
      y1: number;
      z1: number;
      x2: number;
      y2: number;
      z2: number;
    }
  >();

  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];

    const x0 = positions[i0 * 3];
    const y0 = positions[i0 * 3 + 1];
    const z0 = positions[i0 * 3 + 2];
    const x1 = positions[i1 * 3];
    const y1 = positions[i1 * 3 + 1];
    const z1 = positions[i1 * 3 + 2];
    const x2 = positions[i2 * 3];
    const y2 = positions[i2 * 3 + 1];
    const z2 = positions[i2 * 3 + 2];

    const e1x = x1 - x0;
    const e1y = y1 - y0;
    const e1z = z1 - z0;
    const e2x = x2 - x0;
    const e2y = y2 - y0;
    const e2z = z2 - z0;

    // Unnormalized geometric face normal
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const nLenSq = nx * nx + ny * ny + nz * nz;
    if (nLenSq < 1e-10) continue;

    let dot: number;
    if (isOrtho) {
      dot = nx * orthoViewDir.x + ny * orthoViewDir.y + nz * orthoViewDir.z;
    } else {
      const cx = (x0 + x1 + x2) / 3;
      const cy = (y0 + y1 + y2) / 3;
      const cz = (z0 + z1 + z2) / 3;
      dot =
        nx * (camWorldPos.x - cx) +
        ny * (camWorldPos.y - cy) +
        nz * (camWorldPos.z - cz);
    }
    const isFront = dot >= 0;

    const w0 = weldedId[i0];
    const w1 = weldedId[i1];
    const w2 = weldedId[i2];

    const triEdges: Array<[number, number, number, number, number, number, number, number]> = [
      [w0, w1, x0, y0, z0, x1, y1, z1],
      [w1, w2, x1, y1, z1, x2, y2, z2],
      [w2, w0, x2, y2, z2, x0, y0, z0],
    ];

    for (const [wa, wb, ax, ay, az, bx, by, bz] of triEdges) {
      if (wa === wb) continue;
      const key = wa < wb ? `${wa}|${wb}` : `${wb}|${wa}`;
      let rec = edgeMap.get(key);
      if (!rec) {
        rec = {
          frontCount: 0,
          backCount: 0,
          x1: ax,
          y1: ay,
          z1: az,
          x2: bx,
          y2: by,
          z2: bz,
        };
        edgeMap.set(key, rec);
      }
      if (isFront) rec.frontCount++;
      else rec.backCount++;
    }
  }

  const out: number[] = [];
  for (const rec of edgeMap.values()) {
    // True silhouette edge: strictly shared by both front-facing and back-facing surfaces
    if (rec.frontCount > 0 && rec.backCount > 0) {
      const len = Math.hypot(rec.x2 - rec.x1, rec.y2 - rec.y1, rec.z2 - rec.z1);
      if (len >= minEdgeLen) {
        out.push(rec.x1, rec.y1, rec.z1, rec.x2, rec.y2, rec.z2);
      }
    }
  }

  return new Float32Array(out);
}

/**
 * Software Z-buffer Hidden-Line Removal (HLR).
 * Splits 3D edge segments into visible and occluded buffers relative to camera.
 * Tightens near/far planes to the mesh bounding sphere so orthographic depth precision stays sharp.
 */
export function splitEdgesByVisibilityHlr(options: {
  edges: Float32Array;
  tessResult: TessellationResult;
  camera: THREE.Camera;
  bufferWidth?: number;
  bufferHeight?: number;
  samplesPerSegment?: number;
}): { visible: Float32Array; hidden: Float32Array } {
  const {
    edges,
    tessResult,
    camera,
    bufferWidth = 640,
    bufferHeight = 400,
    samplesPerSegment = 5,
  } = options;
  const { positions, indices } = tessResult;
  const triCount = Math.floor(indices.length / 3);
  if (edges.length < 6 || triCount < 1) {
    return { visible: edges, hidden: new Float32Array(0) };
  }

  camera.updateMatrixWorld(true);
  const evalCam = camera.clone();
  evalCam.updateMatrixWorld(true);

  const bb = tessResult.meta.boundingBox;
  const minX = bb.min.x;
  const minY = bb.min.y;
  const minZ = bb.min.z;
  const maxX = bb.max.x;
  const maxY = bb.max.y;
  const maxZ = bb.max.z;
  const diag = Math.max(20, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ));

  // For OrthographicCamera, tighten near/far around the object in camera space for crisp depth precision
  if (evalCam instanceof THREE.OrthographicCamera) {
    const corners = [
      new THREE.Vector3(minX, minY, minZ),
      new THREE.Vector3(maxX, minY, minZ),
      new THREE.Vector3(minX, maxY, minZ),
      new THREE.Vector3(maxX, maxY, minZ),
      new THREE.Vector3(minX, minY, maxZ),
      new THREE.Vector3(maxX, minY, maxZ),
      new THREE.Vector3(minX, maxY, maxZ),
      new THREE.Vector3(maxX, maxY, maxZ),
    ];
    let cMinZ = Infinity;
    let cMaxZ = -Infinity;
    for (const c of corners) {
      c.applyMatrix4(evalCam.matrixWorldInverse);
      if (c.z < cMinZ) cMinZ = c.z;
      if (c.z > cMaxZ) cMaxZ = c.z;
    }
    const pad = diag * 0.1 + 5;
    evalCam.near = -cMaxZ - pad;
    evalCam.far = -cMinZ + pad;
    evalCam.updateProjectionMatrix();
  } else if (evalCam instanceof THREE.PerspectiveCamera) {
    evalCam.updateProjectionMatrix();
  }

  const vpMatrix = new THREE.Matrix4().multiplyMatrices(
    evalCam.projectionMatrix,
    evalCam.matrixWorldInverse
  );

  const W = Math.max(128, Math.min(1024, Math.round(bufferWidth)));
  const H = Math.max(128, Math.min(1024, Math.round(bufferHeight)));
  const zBuf = new Float32Array(W * H);
  zBuf.fill(1.0);

  const p0 = new THREE.Vector4();
  const p1 = new THREE.Vector4();
  const p2 = new THREE.Vector4();

  // Rasterize depth buffer for all triangles
  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];

    p0.set(positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2], 1).applyMatrix4(vpMatrix);
    p1.set(positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2], 1).applyMatrix4(vpMatrix);
    p2.set(positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2], 1).applyMatrix4(vpMatrix);

    if (p0.w <= 1e-5 || p1.w <= 1e-5 || p2.w <= 1e-5) continue;

    const sx0 = (p0.x / p0.w * 0.5 + 0.5) * W;
    const sy0 = (p0.y / p0.w * 0.5 + 0.5) * H;
    const sz0 = p0.z / p0.w * 0.5 + 0.5;

    const sx1 = (p1.x / p1.w * 0.5 + 0.5) * W;
    const sy1 = (p1.y / p1.w * 0.5 + 0.5) * H;
    const sz1 = p1.z / p1.w * 0.5 + 0.5;

    const sx2 = (p2.x / p2.w * 0.5 + 0.5) * W;
    const sy2 = (p2.y / p2.w * 0.5 + 0.5) * H;
    const sz2 = p2.z / p2.w * 0.5 + 0.5;

    const bx0 = Math.max(0, Math.floor(Math.min(sx0, sx1, sx2)));
    const bx1 = Math.min(W - 1, Math.ceil(Math.max(sx0, sx1, sx2)));
    const by0 = Math.max(0, Math.floor(Math.min(sy0, sy1, sy2)));
    const by1 = Math.min(H - 1, Math.ceil(Math.max(sy0, sy1, sy2)));
    if (bx0 > bx1 || by0 > by1) continue;

    const area = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0);
    if (Math.abs(area) < 1e-6) continue;
    const invArea = 1 / area;

    for (let y = by0; y <= by1; y++) {
      const py = y + 0.5;
      const rowOffset = y * W;
      for (let x = bx0; x <= bx1; x++) {
        const px = x + 0.5;
        const w0 = ((sx1 - px) * (sy2 - py) - (sx2 - px) * (sy1 - py)) * invArea;
        const w1 = ((sx2 - px) * (sy0 - py) - (sx0 - px) * (sy2 - py)) * invArea;
        const w2 = 1 - w0 - w1;
        if (w0 >= -1e-4 && w1 >= -1e-4 && w2 >= -1e-4) {
          const z = w0 * sz0 + w1 * sz1 + w2 * sz2;
          if (z >= 0 && z < zBuf[rowOffset + x]) {
            zBuf[rowOffset + x] = z;
          }
        }
      }
    }
  }

  const visibleOut: number[] = [];
  const hiddenOut: number[] = [];
  const depthBias = evalCam instanceof THREE.OrthographicCamera ? 0.008 : 0.0025;
  const vA = new THREE.Vector4();
  const vB = new THREE.Vector4();
  const samples = Math.max(3, Math.round(samplesPerSegment));

  for (let i = 0; i + 5 < edges.length; i += 6) {
    const ax = edges[i];
    const ay = edges[i + 1];
    const az = edges[i + 2];
    const bx = edges[i + 3];
    const by = edges[i + 4];
    const bz = edges[i + 5];

    vA.set(ax, ay, az, 1).applyMatrix4(vpMatrix);
    vB.set(bx, by, bz, 1).applyMatrix4(vpMatrix);
    const clipped = clipHomogeneousSegment(vA, vB);
    if (!clipped) continue;
    const [c0, c1] = clipped;

    let visibleHits = 0;
    let totalChecks = 0;
    for (let s = 0; s < samples; s++) {
      // Avoid exact endpoints where adjacent crease normals may jitter slightly
      const t = 0.1 + (0.8 * s) / (samples - 1);
      const wx = c0.x + (c1.x - c0.x) * t;
      const wy = c0.y + (c1.y - c0.y) * t;
      const wz = c0.z + (c1.z - c0.z) * t;
      const ww = c0.w + (c1.w - c0.w) * t;
      if (ww <= 1e-6) continue;

      const px = Math.min(W - 1, Math.max(0, Math.floor(((wx / ww) * 0.5 + 0.5) * W)));
      const py = Math.min(H - 1, Math.max(0, Math.floor(((wy / ww) * 0.5 + 0.5) * H)));
      const sz = (wz / ww) * 0.5 + 0.5;

      // Sample 3x3 minimum neighborhood depth so grazing silhouette lines sitting on curved rims stay visible
      let minZ = zBuf[py * W + px];
      if (px > 0 && zBuf[py * W + px - 1] < minZ) minZ = zBuf[py * W + px - 1];
      if (px < W - 1 && zBuf[py * W + px + 1] < minZ) minZ = zBuf[py * W + px + 1];
      if (py > 0 && zBuf[(py - 1) * W + px] < minZ) minZ = zBuf[(py - 1) * W + px];
      if (py < H - 1 && zBuf[(py + 1) * W + px] < minZ) minZ = zBuf[(py + 1) * W + px];

      totalChecks++;
      if (sz <= minZ + depthBias) {
        visibleHits++;
      }
    }

    if (totalChecks > 0 && visibleHits * 2 >= totalChecks) {
      visibleOut.push(ax, ay, az, bx, by, bz);
    } else {
      hiddenOut.push(ax, ay, az, bx, by, bz);
    }
  }

  return {
    visible: new Float32Array(visibleOut),
    hidden: new Float32Array(hiddenOut),
  };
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

/**
 * Projects and serializes multi-layer vector output (`OUTLINE_HARD`, `SILHOUETTE`, `HIDDEN`)
 * into DXF (AutoCAD R2000) or SVG using the exact same shared origin/bounds.
 */
export function buildLayeredVectorExport2D(options: {
  layers: VectorLayer2DInput;
  camera: THREE.Camera;
  viewportWidth: number;
  viewportHeight: number;
  format: 'dxf' | 'svg';
}): Export2DVectorOutput {
  const { layers, camera, viewportWidth, viewportHeight, format } = options;

  const projHard = projectEdgeSegmentsTo2D({
    edges: layers.hardEdges,
    camera,
    viewportWidth,
    viewportHeight,
    deduplicate: true,
  });
  const projSil =
    layers.silhouetteEdges && layers.silhouetteEdges.length >= 6
      ? projectEdgeSegmentsTo2D({
          edges: layers.silhouetteEdges,
          camera,
          viewportWidth,
          viewportHeight,
          deduplicate: true,
        })
      : null;
  const projHidHard =
    layers.hiddenHardEdges && layers.hiddenHardEdges.length >= 6
      ? projectEdgeSegmentsTo2D({
          edges: layers.hiddenHardEdges,
          camera,
          viewportWidth,
          viewportHeight,
          deduplicate: true,
        })
      : null;
  const projHidSil =
    layers.hiddenSilhouetteEdges && layers.hiddenSilhouetteEdges.length >= 6
      ? projectEdgeSegmentsTo2D({
          edges: layers.hiddenSilhouetteEdges,
          camera,
          viewportWidth,
          viewportHeight,
          deduplicate: true,
        })
      : null;

  const exactScaleMm = projHard.exactScaleMm;

  // In orthographic mode, re-compute a single shared origin across ALL layers so SILHOUETTE aligns pixel-for-pixel with OUTLINE_HARD!
  let sharedMinX = 0;
  let sharedMinY = 0;
  let sharedMaxX = viewportWidth;
  let sharedMaxY = viewportHeight;

  const rebaseOrtho = (rawEdges: Float32Array): ProjectedSegment2D[] => {
    const out: ProjectedSegment2D[] = [];
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();
    const fwd = new THREE.Vector3();
    camera.matrixWorld.extractBasis(right, up, fwd);
    right.normalize();
    up.normalize();
    const seen = new Set<string>();
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    for (let i = 0; i + 5 < rawEdges.length; i += 6) {
      pA.set(rawEdges[i], rawEdges[i + 1], rawEdges[i + 2]);
      pB.set(rawEdges[i + 3], rawEdges[i + 4], rawEdges[i + 5]);
      const x1 = pA.dot(right);
      const y1 = pA.dot(up);
      const x2 = pB.dot(right);
      const y2 = pB.dot(up);
      if (Math.hypot(x2 - x1, y2 - y1) < 1e-3) continue;
      const key = quantKey(x1, y1, x2, y2, 100);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ x1, y1, x2, y2 });
      if (x1 < sharedMinX) sharedMinX = x1;
      if (x2 < sharedMinX) sharedMinX = x2;
      if (x1 > sharedMaxX) sharedMaxX = x1;
      if (x2 > sharedMaxX) sharedMaxX = x2;
      if (y1 < sharedMinY) sharedMinY = y1;
      if (y2 < sharedMinY) sharedMinY = y2;
      if (y1 > sharedMaxY) sharedMaxY = y1;
      if (y2 > sharedMaxY) sharedMaxY = y2;
    }
    return out;
  };

  let hardSegs: ProjectedSegment2D[];
  let silSegs: ProjectedSegment2D[];
  let hiddenSegs: ProjectedSegment2D[];

  if (exactScaleMm) {
    sharedMinX = Infinity;
    sharedMinY = Infinity;
    sharedMaxX = -Infinity;
    sharedMaxY = -Infinity;
    hardSegs = rebaseOrtho(layers.hardEdges);
    silSegs =
      layers.silhouetteEdges && layers.silhouetteEdges.length >= 6
        ? rebaseOrtho(layers.silhouetteEdges)
        : [];
    const hh =
      layers.hiddenHardEdges && layers.hiddenHardEdges.length >= 6
        ? rebaseOrtho(layers.hiddenHardEdges)
        : [];
    const hs =
      layers.hiddenSilhouetteEdges && layers.hiddenSilhouetteEdges.length >= 6
        ? rebaseOrtho(layers.hiddenSilhouetteEdges)
        : [];
    hiddenSegs = [...hh, ...hs];

    if (!Number.isFinite(sharedMinX)) {
      sharedMinX = 0;
      sharedMinY = 0;
      sharedMaxX = 0;
      sharedMaxY = 0;
    }
    const shift = (arr: ProjectedSegment2D[]) =>
      arr.map((s) => ({
        x1: s.x1 - sharedMinX,
        y1: s.y1 - sharedMinY,
        x2: s.x2 - sharedMinX,
        y2: s.y2 - sharedMinY,
      }));
    hardSegs = shift(hardSegs);
    silSegs = shift(silSegs);
    hiddenSegs = shift(hiddenSegs);
    sharedMaxX -= sharedMinX;
    sharedMaxY -= sharedMinY;
    sharedMinX = 0;
    sharedMinY = 0;
  } else {
    hardSegs = projHard.segments;
    silSegs = projSil?.segments ?? [];
    hiddenSegs = [...(projHidHard?.segments ?? []), ...(projHidSil?.segments ?? [])];
    sharedMinX = 0;
    sharedMinY = 0;
    sharedMaxX = viewportWidth;
    sharedMaxY = viewportHeight;
  }

  const outW = Math.max(1, sharedMaxX - sharedMinX);
  const outH = Math.max(1, sharedMaxY - sharedMinY);
  const totalCount = hardSegs.length + silSegs.length + hiddenSegs.length;

  if (format === 'svg') {
    const widthAttr = exactScaleMm ? `${outW.toFixed(3)}mm` : `${Math.round(outW)}`;
    const heightAttr = exactScaleMm ? `${outH.toFixed(3)}mm` : `${Math.round(outH)}`;
    const dec = exactScaleMm ? 3 : 2;
    const strokeW = exactScaleMm
      ? Math.max(0.25, Math.min(1.5, Math.max(outW, outH) * 0.0012)).toFixed(3)
      : '1.15';
    const dash = exactScaleMm
      ? `${(Number(strokeW) * 3.5).toFixed(2)} ${(Number(strokeW) * 2.5).toFixed(2)}`
      : '4 3';

    const toPath = (segs: ProjectedSegment2D[]) =>
      segs
        .map(
          (s) =>
            `M${s.x1.toFixed(dec)},${(outH - s.y1).toFixed(dec)}L${s.x2.toFixed(dec)},${(outH - s.y2).toFixed(dec)}`
        )
        .join('');

    const svgLines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<svg xmlns="http://www.w3.org/2000/svg" width="${widthAttr}" height="${heightAttr}" viewBox="0 0 ${outW.toFixed(dec)} ${outH.toFixed(dec)}">`,
      hiddenSegs.length > 0
        ? `  <g id="HIDDEN" fill="none" stroke="#94a3b8" stroke-width="${(Number(strokeW) * 0.75).toFixed(3)}" stroke-dasharray="${dash}" stroke-linecap="round"><path d="${toPath(hiddenSegs)}"/></g>`
        : '',
      hardSegs.length > 0
        ? `  <g id="OUTLINE_HARD" fill="none" stroke="#111827" stroke-width="${strokeW}" stroke-linecap="round" stroke-linejoin="round"><path d="${toPath(hardSegs)}"/></g>`
        : '',
      silSegs.length > 0
        ? `  <g id="SILHOUETTE" fill="none" stroke="#0f172a" stroke-width="${(Number(strokeW) * 1.15).toFixed(3)}" stroke-linecap="round" stroke-linejoin="round"><path d="${toPath(silSegs)}"/></g>`
        : '',
      '</svg>',
    ].filter(Boolean);

    return {
      content: svgLines.join('\n'),
      mimeType: 'image/svg+xml;charset=utf-8',
      extension: 'svg',
      segmentCount: totalCount,
      hardSegmentCount: hardSegs.length,
      silhouetteSegmentCount: silSegs.length,
      hiddenSegmentCount: hiddenSegs.length,
      width: outW,
      height: outH,
      exactScaleMm,
    };
  }

  // DXF (AutoCAD R2000 / AC1015) with separate OUTLINE_HARD, SILHOUETTE, HIDDEN layers
  const lines: string[] = [];
  const pushPair = (code: number | string, value: number | string) => {
    lines.push(String(code), String(value));
  };

  let handle = 0x20;
  const entityLines: string[] = [];
  const pushSegs = (segs: ProjectedSegment2D[], layerName: string) => {
    for (const s of segs) {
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
        layerName,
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
  };
  pushSegs(hardSegs, 'OUTLINE_HARD');
  pushSegs(silSegs, 'SILHOUETTE');
  pushSegs(hiddenSegs, 'HIDDEN');

  pushPair(0, 'SECTION');
  pushPair(2, 'HEADER');
  pushPair(9, '$ACADVER');
  pushPair(1, 'AC1015');
  pushPair(9, '$INSUNITS');
  pushPair(70, exactScaleMm ? 4 : 0);
  pushPair(9, '$EXTMIN');
  pushPair(10, sharedMinX.toFixed(6));
  pushPair(20, sharedMinY.toFixed(6));
  pushPair(30, '0.0');
  pushPair(9, '$EXTMAX');
  pushPair(10, sharedMaxX.toFixed(6));
  pushPair(20, sharedMaxY.toFixed(6));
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
  pushPair(70, 4);
  for (const [h, name, color] of [
    ['8', '0', 7],
    ['9', 'OUTLINE_HARD', 7],
    ['A', 'SILHOUETTE', 5],
    ['B', 'HIDDEN', 8],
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
    segmentCount: totalCount,
    hardSegmentCount: hardSegs.length,
    silhouetteSegmentCount: silSegs.length,
    hiddenSegmentCount: hiddenSegs.length,
    width: outW,
    height: outH,
    exactScaleMm,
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
