import type * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import {
  createExportTessellationParams,
  type ExportQuality,
  type ExportTessellationParams,
} from './lod';
import {
  DEFAULT_EXPORT_TEXEL_DENSITY,
  UV_REFERENCE_TEXTURE_SIZE_PX,
  buildSemanticTags,
  computeGeometryTangents,
  inferMaterialZoneFromElement,
  inferSemanticTypeFromElement,
  type MaterialZone,
  type SemanticElementType,
  type TessellationOptions,
  type TessellationResult,
} from './tessellate';
import { executeTessellationRequest, type WorkerTessellateRequest } from './tessellate-runner';
import type { TessellateJobPayload, TessellationWorkerClient } from './worker-client';

export interface ExportContextMetadata {
  source?: {
    presetId?: string;
    presetTitle?: string;
    order?: string;
    unit?: string;
    operator?: string;
  };
  moduleScale?: number;
  partScale?: number;
  rakeAngle?: number;
  anchorPoint?: [number, number, number];
}

export interface GlbExportOptions {
  exportParams?: ExportTessellationParams;
  exportQuality?: ExportQuality;
  chordErrorMm?: number;
  texelDensityPxPerMeter?: number;
  includeAO?: boolean;
  includeLods?: boolean;
  metadata?: ExportContextMetadata;
  workerClient?: TessellationWorkerClient;
}

export interface StlExportOptions {
  exportParams?: ExportTessellationParams;
  exportQuality?: ExportQuality;
  chordErrorMm?: number;
  metadata?: ExportContextMetadata;
  workerClient?: TessellationWorkerClient;
}

export interface GlbExportResult {
  bytes: Uint8Array;
  tessellation: TessellationResult;
  lodTessellations?: TessellationResult[];
  gltfJson: Record<string, unknown>;
  triangleCount: number;
  vertexCount: number;
  byteLength: number;
  primitiveCount: number;
}

export interface StlExportResult {
  bytes: Uint8Array;
  tessellation: TessellationResult;
  triangleCount: number;
  byteLength: number;
}

export interface ExportSizeEstimate {
  triangleCount: number;
  vertexCount: number;
  estimatedBytes: number;
  maxChordErrorMm: number;
}

export interface GlbValidationReport {
  valid: boolean;
  errors: string[];
  primitiveCount: number;
  triangleCount: number;
  hasMsftLod: boolean;
  lodNodeCount: number;
  assetExtras: Record<string, unknown> | null;
}

const SEMANTIC_ORDER: SemanticElementType[] = [
  'horizontal_cornice',
  'window_sill',
  'raking_cornice_left',
  'raking_cornice_right',
  'mitre_joint',
  'tympanum',
  'window_frame',
  'profile_moldings',
  'caps',
];

const MATERIAL_ORDER: MaterialZone[] = ['stone', 'plaster', 'metal'];

export function resolveExportParams(options: {
  exportParams?: ExportTessellationParams;
  exportQuality?: ExportQuality;
  chordErrorMm?: number;
  texelDensityPxPerMeter?: number;
  includeAO?: boolean;
}): ExportTessellationParams {
  if (options.exportParams) {
    return createExportTessellationParams(options.exportParams.exportQuality, {
      chordErrorMm: options.chordErrorMm ?? options.exportParams.chordErrorMm,
      minArcSegments: options.exportParams.minArcSegments,
      maxArcSegments: options.exportParams.maxArcSegments,
      texelDensityPxPerMeter:
        options.texelDensityPxPerMeter ??
        options.exportParams.texelDensityPxPerMeter ??
        DEFAULT_EXPORT_TEXEL_DENSITY,
      includeUV: true,
      includeTangents: true,
      includeAO: options.includeAO ?? options.exportParams.includeAO ?? false,
    });
  }
  return createExportTessellationParams(options.exportQuality ?? 'high', {
    ...(typeof options.chordErrorMm === 'number'
      ? { chordErrorMm: options.chordErrorMm }
      : {}),
    texelDensityPxPerMeter:
      options.texelDensityPxPerMeter ?? DEFAULT_EXPORT_TEXEL_DENSITY,
    includeUV: true,
    includeTangents: true,
    includeAO: options.includeAO ?? false,
  });
}

/**
 * Explicitly removes all Viewer LOD / camera / mobile / economy hints and injects
 * deterministic exportParams so exports NEVER depend on current viewport state.
 */
export function buildExportJobPayload(
  job: TessellateJobPayload,
  exportParams: ExportTessellationParams
): TessellateJobPayload {
  const cleanOptions = (
    rawParams: TessellationOptions & Record<string, unknown>
  ): TessellationOptions & Record<string, unknown> => {
    const cleaned = { ...rawParams };
    delete cleaned.lodLevel;
    delete cleaned.pxPerMm;
    delete cleaned.mobileMode;
    delete cleaned.economyMode;
    delete cleaned.targetSegmentPxOverride;
    cleaned.exportParams = exportParams;
    return cleaned;
  };

  return {
    ...job,
    params: cleanOptions(
      job.params as unknown as TessellationOptions & Record<string, unknown>
    ) as unknown as typeof job.params,
  } as TessellateJobPayload;
}

export async function executeExportTessellation(
  job: TessellateJobPayload,
  exportParams: ExportTessellationParams,
  workerClient?: TessellationWorkerClient
): Promise<TessellationResult> {
  const exportPayload = buildExportJobPayload(job, exportParams);
  if (workerClient) {
    const outcome = await workerClient.run(exportPayload);
    return outcome.result;
  }
  const req = {
    ...exportPayload,
    requestId: 1,
  } as WorkerTessellateRequest;
  return executeTessellationRequest(req);
}

interface SemanticPrimitiveSlice {
  semanticType: SemanticElementType;
  materialZone: MaterialZone;
  tags: string[];
  elementIds: string[];
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  uv1s?: Float32Array;
  tangents: Float32Array;
  indices: Uint32Array;
}

function splitTessellationIntoSemanticPrimitives(
  mesh: TessellationResult
): SemanticPrimitiveSlice[] {
  const triCount = Math.floor(mesh.indices.length / 3);
  if (triCount === 0 || mesh.positions.length === 0) return [];

  // Map every triangle index i = 0, 3, 6... -> (semanticType, materialZone, elementId)
  const triSem = new Array<{
    semanticType: SemanticElementType;
    materialZone: MaterialZone;
    elementId: string;
  }>(triCount);

  if (mesh.meta.semanticRanges && mesh.meta.semanticRanges.length > 0) {
    for (const sr of mesh.meta.semanticRanges) {
      const startTri = Math.floor(sr.startIndex / 3);
      const countTris = Math.floor(sr.count / 3);
      const fallbackEl = sr.elementIds[0] ?? '__mesh__';
      for (let t = startTri; t < Math.min(triCount, startTri + countTris); t++) {
        triSem[t] = {
          semanticType: sr.semanticType,
          materialZone: sr.materialZone,
          elementId: fallbackEl,
        };
      }
    }
  }

  for (const er of mesh.meta.elementRanges) {
    const startTri = Math.floor(er.startIndex / 3);
    const countTris = Math.floor(er.count / 3);
    for (let t = startTri; t < Math.min(triCount, startTri + countTris); t++) {
      if (triSem[t]) {
        triSem[t] = { ...triSem[t], elementId: er.elementId };
      } else {
        const semType = inferSemanticTypeFromElement(
          er.elementId,
          er.elementName,
          mesh.meta.operator
        );
        const matZone = inferMaterialZoneFromElement(semType, er.elementName);
        triSem[t] = {
          semanticType: semType,
          materialZone: matZone,
          elementId: er.elementId,
        };
      }
    }
  }

  const buckets = new Map<
    string,
    {
      semanticType: SemanticElementType;
      materialZone: MaterialZone;
      elementIds: Set<string>;
      tris: number[];
    }
  >();

  for (let t = 0; t < triCount; t++) {
    const info = triSem[t] ?? {
      semanticType: inferSemanticTypeFromElement(
        '__mesh__',
        '',
        mesh.meta.operator
      ),
      materialZone: 'stone' as MaterialZone,
      elementId: '__mesh__',
    };
    const key = `${info.semanticType}|${info.materialZone}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        semanticType: info.semanticType,
        materialZone: info.materialZone,
        elementIds: new Set<string>(),
        tris: [],
      };
      buckets.set(key, bucket);
    }
    bucket.elementIds.add(info.elementId);
    bucket.tris.push(
      mesh.indices[t * 3],
      mesh.indices[t * 3 + 1],
      mesh.indices[t * 3 + 2]
    );
  }

  const orderedBuckets = Array.from(buckets.values()).sort((a, b) => {
    const sa = SEMANTIC_ORDER.indexOf(a.semanticType);
    const sb = SEMANTIC_ORDER.indexOf(b.semanticType);
    if (sa !== sb) return sa - sb;
    return (
      MATERIAL_ORDER.indexOf(a.materialZone) -
      MATERIAL_ORDER.indexOf(b.materialZone)
    );
  });

  const slices: SemanticPrimitiveSlice[] = [];
  let cursorU = 0;
  const includeUv1 = Boolean(mesh.uv1s);
  const nSlices = Math.max(1, orderedBuckets.length);
  const uv1Cols = Math.ceil(Math.sqrt(nSlices));
  const uv1Rows = Math.ceil(nSlices / uv1Cols);
  const uv1Pad = 0.04;

  for (let bIdx = 0; bIdx < orderedBuckets.length; bIdx++) {
    const b = orderedBuckets[bIdx];
    if (b.tris.length === 0) continue;

    const remap = new Map<number, number>();
    const origVerts: number[] = [];
    const localIndices = new Uint32Array(b.tris.length);

    for (let i = 0; i < b.tris.length; i++) {
      const oldIdx = b.tris[i];
      let newIdx = remap.get(oldIdx);
      if (newIdx === undefined) {
        newIdx = origVerts.length;
        remap.set(oldIdx, newIdx);
        origVerts.push(oldIdx);
      }
      localIndices[i] = newIdx;
    }

    const vCount = origVerts.length;
    const positions = new Float32Array(vCount * 3);
    const normals = new Float32Array(vCount * 3);
    const uvs = new Float32Array(vCount * 2);
    const uv1s = includeUv1 ? new Float32Array(vCount * 2) : undefined;
    const tangents = new Float32Array(vCount * 4);

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;

    for (let v = 0; v < vCount; v++) {
      const src = origVerts[v];
      positions[v * 3] = mesh.positions[src * 3] ?? 0;
      positions[v * 3 + 1] = mesh.positions[src * 3 + 1] ?? 0;
      positions[v * 3 + 2] = mesh.positions[src * 3 + 2] ?? 0;

      // Guarantee unit normal
      const nx = mesh.normals[src * 3] ?? 0;
      const ny = mesh.normals[src * 3 + 1] ?? 1;
      const nz = mesh.normals[src * 3 + 2] ?? 0;
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen > 1e-8) {
        normals[v * 3] = nx / nLen;
        normals[v * 3 + 1] = ny / nLen;
        normals[v * 3 + 2] = nz / nLen;
      } else {
        normals[v * 3] = 0;
        normals[v * 3 + 1] = 1;
        normals[v * 3 + 2] = 0;
      }

      const uVal =
        mesh.uvs && src * 2 + 1 < mesh.uvs.length ? mesh.uvs[src * 2] : 0;
      const vVal =
        mesh.uvs && src * 2 + 1 < mesh.uvs.length ? mesh.uvs[src * 2 + 1] : 0;
      uvs[v * 2] = Number.isFinite(uVal) ? uVal : 0;
      uvs[v * 2 + 1] = Number.isFinite(vVal) ? vVal : 0;
      if (uvs[v * 2] < minU) minU = uvs[v * 2];
      if (uvs[v * 2] > maxU) maxU = uvs[v * 2];
      if (uvs[v * 2 + 1] < minV) minV = uvs[v * 2 + 1];
      if (uvs[v * 2 + 1] > maxV) maxV = uvs[v * 2 + 1];
    }

    if (uv1s) {
      const spanU = Math.max(1e-5, maxU - minU);
      const spanV = Math.max(1e-5, maxV - minV);
      const col = bIdx % uv1Cols;
      const row = Math.floor(bIdx / uv1Cols);
      const cellW = 1 / uv1Cols;
      const cellH = 1 / uv1Rows;
      const u0 = col * cellW + cellW * uv1Pad;
      const v0 = row * cellH + cellH * uv1Pad;
      const innerW = cellW * (1 - 2 * uv1Pad);
      const innerH = cellH * (1 - 2 * uv1Pad);
      for (let v = 0; v < vCount; v++) {
        const normU = Math.max(0, Math.min(1, (uvs[v * 2] - minU) / spanU));
        const normV = Math.max(0, Math.min(1, (uvs[v * 2 + 1] - minV) / spanV));
        uv1s[v * 2] = u0 + normU * innerW;
        uv1s[v * 2 + 1] = v0 + normV * innerH;
      }
    }

    // Pure translation along U between separate semantic primitives so UV islands never overlap
    // while keeping texel density (dU/mm, dV/mm) 100% invariant!
    if (Number.isFinite(minU) && Number.isFinite(maxU)) {
      if (bIdx > 0 && minU < cursorU + 0.04) {
        const shiftU = cursorU + 0.04 - minU;
        for (let v = 0; v < vCount; v++) {
          uvs[v * 2] += shiftU;
        }
        maxU += shiftU;
      }
      cursorU = Math.max(cursorU, maxU);
    }

    const computedTan =
      mesh.tangents && mesh.tangents.length >= (mesh.positions.length / 3) * 4
        ? null
        : computeGeometryTangents(positions, normals, uvs, localIndices);

    for (let v = 0; v < vCount; v++) {
      if (computedTan) {
        tangents[v * 4] = computedTan[v * 4];
        tangents[v * 4 + 1] = computedTan[v * 4 + 1];
        tangents[v * 4 + 2] = computedTan[v * 4 + 2];
        tangents[v * 4 + 3] = computedTan[v * 4 + 3];
      } else if (mesh.tangents) {
        const src = origVerts[v];
        tangents[v * 4] = mesh.tangents[src * 4];
        tangents[v * 4 + 1] = mesh.tangents[src * 4 + 1];
        tangents[v * 4 + 2] = mesh.tangents[src * 4 + 2];
        tangents[v * 4 + 3] = mesh.tangents[src * 4 + 3];
      }
    }

    slices.push({
      semanticType: b.semanticType,
      materialZone: b.materialZone,
      tags: buildSemanticTags(b.semanticType, b.materialZone, mesh.meta.operator),
      elementIds: Array.from(b.elementIds),
      positions,
      normals,
      uvs,
      uv1s,
      tangents,
      indices: localIndices,
    });
  }

  return slices;
}

function computeVec3MinMax(arr: Float32Array): {
  min: [number, number, number];
  max: [number, number, number];
} {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i + 2 < arr.length; i += 3) {
    const x = arr[i];
    const y = arr[i + 1];
    const z = arr[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) {
    return { min: [0, 0, 0], max: [0, 0, 0] };
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
  };
}

class BinaryBufferBuilder {
  private chunks: Uint8Array[] = [];
  private byteLength = 0;
  public readonly bufferViews: Array<Record<string, unknown>> = [];
  public readonly accessors: Array<Record<string, unknown>> = [];

  private appendBytes(src: Uint8Array): { byteOffset: number; byteLength: number } {
    const pad = (4 - (this.byteLength % 4)) % 4;
    if (pad > 0) {
      this.chunks.push(new Uint8Array(pad));
      this.byteLength += pad;
    }
    const byteOffset = this.byteLength;
    this.chunks.push(src);
    this.byteLength += src.byteLength;
    return { byteOffset, byteLength: src.byteLength };
  }

  public addTypedArray(
    typed: Float32Array | Uint16Array | Uint32Array,
    target: number
  ): number {
    const bytes = new Uint8Array(
      typed.buffer,
      typed.byteOffset,
      typed.byteLength
    );
    // Copy slice to guarantee clean little-endian snapshot independent of caller mutation
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const { byteOffset, byteLength } = this.appendBytes(copy);
    const bvIdx = this.bufferViews.length;
    this.bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength,
      target,
    });
    return bvIdx;
  }

  public addAccessor(spec: Record<string, unknown>): number {
    const idx = this.accessors.length;
    this.accessors.push(spec);
    return idx;
  }

  public finishPaddedBin(): Uint8Array {
    const pad = (4 - (this.byteLength % 4)) % 4;
    const total = this.byteLength + pad;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }
}

function buildGlbFromMeshSet(
  lodEntries: Array<{
    lodLabel: string;
    exportParams: ExportTessellationParams;
    mesh: TessellationResult;
  }>,
  primaryExportParams: ExportTessellationParams,
  metadata: ExportContextMetadata,
  includeLods: boolean
): GlbExportResult {
  const bin = new BinaryBufferBuilder();

  const materials = [
    {
      name: 'stone',
      pbrMetallicRoughness: {
        baseColorFactor: [0.84, 0.81, 0.75, 1.0],
        metallicFactor: 0.0,
        roughnessFactor: 0.82,
      },
      extras: { materialZone: 'stone' },
    },
    {
      name: 'plaster',
      pbrMetallicRoughness: {
        baseColorFactor: [0.91, 0.89, 0.85, 1.0],
        metallicFactor: 0.0,
        roughnessFactor: 0.9,
      },
      extras: { materialZone: 'plaster' },
    },
    {
      name: 'metal',
      pbrMetallicRoughness: {
        baseColorFactor: [0.58, 0.52, 0.43, 1.0],
        metallicFactor: 0.85,
        roughnessFactor: 0.35,
      },
      extras: { materialZone: 'metal' },
    },
  ];

  const materialIndexOf = (zone: MaterialZone): number => {
    const idx = MATERIAL_ORDER.indexOf(zone);
    return idx >= 0 ? idx : 0;
  };

  const ARRAY_BUFFER = 34962;
  const ELEMENT_ARRAY_BUFFER = 34963;
  const FLOAT = 5126;
  const UNSIGNED_SHORT = 5123;
  const UNSIGNED_INT = 5125;

  const meshes: Array<Record<string, unknown>> = [];
  let totalPrimitivesFirstLod = 0;

  for (let lodIdx = 0; lodIdx < lodEntries.length; lodIdx++) {
    const entry = lodEntries[lodIdx];
    const slices = splitTessellationIntoSemanticPrimitives(entry.mesh);
    const primitives: Array<Record<string, unknown>> = [];

    for (const slice of slices) {
      const vCount = Math.floor(slice.positions.length / 3);
      const posBv = bin.addTypedArray(slice.positions, ARRAY_BUFFER);
      const { min, max } = computeVec3MinMax(slice.positions);
      const posAcc = bin.addAccessor({
        bufferView: posBv,
        componentType: FLOAT,
        count: vCount,
        type: 'VEC3',
        min,
        max,
      });

      const normBv = bin.addTypedArray(slice.normals, ARRAY_BUFFER);
      const normAcc = bin.addAccessor({
        bufferView: normBv,
        componentType: FLOAT,
        count: vCount,
        type: 'VEC3',
      });

      const uvBv = bin.addTypedArray(slice.uvs, ARRAY_BUFFER);
      const uvAcc = bin.addAccessor({
        bufferView: uvBv,
        componentType: FLOAT,
        count: vCount,
        type: 'VEC2',
      });

      const attributes: Record<string, number> = {
        POSITION: posAcc,
        NORMAL: normAcc,
        TEXCOORD_0: uvAcc,
      };

      if (slice.uv1s) {
        const uv1Bv = bin.addTypedArray(slice.uv1s, ARRAY_BUFFER);
        const uv1Acc = bin.addAccessor({
          bufferView: uv1Bv,
          componentType: FLOAT,
          count: vCount,
          type: 'VEC2',
        });
        attributes.TEXCOORD_1 = uv1Acc;
      }

      const tanBv = bin.addTypedArray(slice.tangents, ARRAY_BUFFER);
      const tanAcc = bin.addAccessor({
        bufferView: tanBv,
        componentType: FLOAT,
        count: vCount,
        type: 'VEC4',
      });
      attributes.TANGENT = tanAcc;

      let idxAcc: number;
      if (vCount < 65535) {
        const shortIdx = new Uint16Array(slice.indices.length);
        for (let i = 0; i < slice.indices.length; i++) {
          shortIdx[i] = slice.indices[i];
        }
        const idxBv = bin.addTypedArray(shortIdx, ELEMENT_ARRAY_BUFFER);
        idxAcc = bin.addAccessor({
          bufferView: idxBv,
          componentType: UNSIGNED_SHORT,
          count: shortIdx.length,
          type: 'SCALAR',
        });
      } else {
        const idxBv = bin.addTypedArray(slice.indices, ELEMENT_ARRAY_BUFFER);
        idxAcc = bin.addAccessor({
          bufferView: idxBv,
          componentType: UNSIGNED_INT,
          count: slice.indices.length,
          type: 'SCALAR',
        });
      }

      primitives.push({
        attributes,
        indices: idxAcc,
        material: materialIndexOf(slice.materialZone),
        mode: 4, // TRIANGLES
        extras: {
          elementType: slice.semanticType,
          materialZone: slice.materialZone,
          tags: slice.tags,
          elementIds: slice.elementIds,
          texelDensityPxPerMeter:
            entry.exportParams.texelDensityPxPerMeter ??
            DEFAULT_EXPORT_TEXEL_DENSITY,
          source: metadata.source ?? { operator: entry.mesh.meta.operator },
        },
      });
    }

    if (lodIdx === 0) {
      totalPrimitivesFirstLod = primitives.length;
    }

    meshes.push({
      name: includeLods ? `OrdoLab_Geometry_${entry.lodLabel}` : 'OrdoLab_Geometry',
      primitives,
    });
  }

  const primaryMesh = lodEntries[0].mesh;
  const rootExtras: Record<string, unknown> = {
    exportStrategy: 'deterministic-chord-error',
    viewerLodSeparate: true,
    tessellation: {
      mode: primaryExportParams.mode,
      exportQuality: primaryExportParams.exportQuality,
      chordErrorMm: primaryExportParams.chordErrorMm,
      minArcSegments: primaryExportParams.minArcSegments,
      maxArcSegments: primaryExportParams.maxArcSegments,
      deterministic: true,
      actualMaxChordErrorMm: Number(primaryMesh.meta.maxChordErrorMm.toFixed(4)),
    },
    uvStrategy: 'arc-length-parametric',
    texelDensityPxPerMeter:
      primaryExportParams.texelDensityPxPerMeter ?? DEFAULT_EXPORT_TEXEL_DENSITY,
    uvReferenceTextureSizePx: UV_REFERENCE_TEXTURE_SIZE_PX,
    units: 'mm',
    scaleToMeters: 0.001,
    ...(typeof metadata.moduleScale === 'number'
      ? { moduleScale: metadata.moduleScale }
      : {}),
    ...(typeof metadata.partScale === 'number'
      ? { partScale: metadata.partScale }
      : {}),
    ...(typeof metadata.rakeAngle === 'number'
      ? { rakeAngle: metadata.rakeAngle }
      : {}),
    source: metadata.source ?? { operator: primaryMesh.meta.operator },
    anchorPoint: metadata.anchorPoint ?? [0, 0, 0],
  };

  const nodes: Array<Record<string, unknown>> = [];
  if (includeLods && lodEntries.length > 1) {
    nodes.push({
      name: 'OrdoLab_Order_LOD0',
      mesh: 0,
      extensions: {
        MSFT_lod: {
          ids: lodEntries.slice(1).map((_, idx) => idx + 1),
        },
      },
      extras: {
        ...rootExtras,
        lod: 'LOD0',
        lodExportQuality: lodEntries[0].exportParams.exportQuality,
        lodChordErrorMm: lodEntries[0].exportParams.chordErrorMm,
      },
    });
    for (let i = 1; i < lodEntries.length; i++) {
      nodes.push({
        name: `OrdoLab_Order_${lodEntries[i].lodLabel}`,
        mesh: i,
        extras: {
          lod: lodEntries[i].lodLabel,
          exportQuality: lodEntries[i].exportParams.exportQuality,
          chordErrorMm: lodEntries[i].exportParams.chordErrorMm,
          texelDensityPxPerMeter:
            lodEntries[i].exportParams.texelDensityPxPerMeter ??
            DEFAULT_EXPORT_TEXEL_DENSITY,
          uvStrategy: 'arc-length-parametric',
        },
      });
    }
  } else {
    nodes.push({
      name: 'OrdoLab_Order',
      mesh: 0,
      extras: rootExtras,
    });
  }

  const binBytes = bin.finishPaddedBin();
  const gltfJson: Record<string, unknown> = {
    asset: {
      version: '2.0',
      generator: 'OrdoLab ArchOrder CAD',
      extras: rootExtras,
    },
    ...(includeLods && lodEntries.length > 1
      ? { extensionsUsed: ['MSFT_lod'] }
      : {}),
    scene: 0,
    scenes: [{ name: 'OrdoLab_Scene', nodes: [0] }],
    nodes,
    meshes,
    materials,
    buffers: [{ byteLength: binBytes.byteLength }],
    bufferViews: bin.bufferViews,
    accessors: bin.accessors,
  };

  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltfJson));
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonPaddedLen = jsonRaw.byteLength + jsonPad;
  const jsonChunk = new Uint8Array(jsonPaddedLen);
  jsonChunk.set(jsonRaw, 0);
  for (let i = jsonRaw.byteLength; i < jsonPaddedLen; i++) {
    jsonChunk[i] = 0x20; // ASCII space padding per glTF 2.0 spec
  }

  const totalByteLength = 12 + 8 + jsonPaddedLen + 8 + binBytes.byteLength;
  const out = new Uint8Array(totalByteLength);
  const view = new DataView(out.buffer);

  // Header
  view.setUint32(0, 0x46546c67, true); // 'glTF'
  view.setUint32(4, 2, true); // version 2
  view.setUint32(8, totalByteLength, true);

  // Chunk 0: JSON
  view.setUint32(12, jsonPaddedLen, true);
  view.setUint32(16, 0x4e4f534a, true); // 'JSON'
  out.set(jsonChunk, 20);

  // Chunk 1: BIN
  const binChunkStart = 20 + jsonPaddedLen;
  view.setUint32(binChunkStart, binBytes.byteLength, true);
  view.setUint32(binChunkStart + 4, 0x004e4942, true); // 'BIN\0'
  out.set(binBytes, binChunkStart + 8);

  return {
    bytes: out,
    tessellation: primaryMesh,
    ...(includeLods ? { lodTessellations: lodEntries.map((e) => e.mesh) } : {}),
    gltfJson,
    triangleCount: primaryMesh.meta.triangleCount,
    vertexCount: primaryMesh.meta.vertexCount,
    byteLength: out.byteLength,
    primitiveCount: totalPrimitivesFirstLod,
  };
}

/**
 * Exports a CAD job directly to deterministic binary glTF 2.0 (.glb) using ExportTessellationParams.
 * Completely independent of Viewer LOD, camera distance, pxPerMm, or AutoLodMonitor.
 */
export async function exportGLB(
  job: TessellateJobPayload,
  options: GlbExportOptions = {}
): Promise<GlbExportResult> {
  const exportParams = resolveExportParams(options);
  const includeLods = Boolean(options.includeLods);
  const metadata = options.metadata ?? {};

  if (includeLods) {
    const sharedOverrides = {
      texelDensityPxPerMeter: exportParams.texelDensityPxPerMeter,
      includeUV: true,
      includeTangents: true,
      includeAO: exportParams.includeAO,
    };
    const lod0Params = createExportTessellationParams('high', {
      ...sharedOverrides,
      ...(options.exportQuality === 'archival' || exportParams.chordErrorMm < 0.5
        ? {
            chordErrorMm: exportParams.chordErrorMm,
            minArcSegments: exportParams.minArcSegments,
            maxArcSegments: exportParams.maxArcSegments,
          }
        : {}),
    });
    const lod1Params = createExportTessellationParams('standard', sharedOverrides);
    const lod2Params = createExportTessellationParams('draft', sharedOverrides);

    const [m0, m1, m2] = await Promise.all([
      executeExportTessellation(job, lod0Params, options.workerClient),
      executeExportTessellation(job, lod1Params, options.workerClient),
      executeExportTessellation(job, lod2Params, options.workerClient),
    ]);

    return buildGlbFromMeshSet(
      [
        { lodLabel: 'LOD0', exportParams: lod0Params, mesh: m0 },
        { lodLabel: 'LOD1', exportParams: lod1Params, mesh: m1 },
        { lodLabel: 'LOD2', exportParams: lod2Params, mesh: m2 },
      ],
      lod0Params,
      metadata,
      true
    );
  }

  const mesh = await executeExportTessellation(
    job,
    exportParams,
    options.workerClient
  );
  return buildGlbFromMeshSet(
    [{ lodLabel: 'LOD0', exportParams, mesh }],
    exportParams,
    metadata,
    false
  );
}

/**
 * Exports a CAD job directly to binary STL using deterministic ExportTessellationParams.
 * Completely independent of Viewer LOD, camera distance, pxPerMm, or AutoLodMonitor.
 */
export async function exportSTL(
  job: TessellateJobPayload,
  options: StlExportOptions = {}
): Promise<StlExportResult> {
  const exportParams = resolveExportParams({
    ...options,
    includeAO: false,
  });
  const mesh = await executeExportTessellation(
    job,
    exportParams,
    options.workerClient
  );

  const triCount = Math.floor(mesh.indices.length / 3);
  const byteLength = 80 + 4 + triCount * 50;
  const out = new Uint8Array(byteLength);
  const view = new DataView(out.buffer);

  const headerText = `OrdoLab CAD Binary STL | quality=${exportParams.exportQuality} | chord=${exportParams.chordErrorMm}mm | units=mm`;
  const headerBytes = new TextEncoder().encode(headerText);
  out.set(headerBytes.subarray(0, 80), 0);
  view.setUint32(80, triCount, true);

  let offset = 84;
  for (let t = 0; t < triCount; t++) {
    const i0 = mesh.indices[t * 3];
    const i1 = mesh.indices[t * 3 + 1];
    const i2 = mesh.indices[t * 3 + 2];

    const x0 = mesh.positions[i0 * 3];
    const y0 = mesh.positions[i0 * 3 + 1];
    const z0 = mesh.positions[i0 * 3 + 2];
    const x1 = mesh.positions[i1 * 3];
    const y1 = mesh.positions[i1 * 3 + 1];
    const z1 = mesh.positions[i1 * 3 + 2];
    const x2 = mesh.positions[i2 * 3];
    const y2 = mesh.positions[i2 * 3 + 1];
    const z2 = mesh.positions[i2 * 3 + 2];

    const ux = x1 - x0;
    const uy = y1 - y0;
    const uz = z1 - z0;
    const vx = x2 - x0;
    const vy = y2 - y0;
    const vz = z2 - z0;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-8) {
      nx /= len;
      ny /= len;
      nz /= len;
    } else {
      nx = 0;
      ny = 0;
      nz = 1;
    }

    view.setFloat32(offset, nx, true);
    view.setFloat32(offset + 4, ny, true);
    view.setFloat32(offset + 8, nz, true);
    view.setFloat32(offset + 12, x0, true);
    view.setFloat32(offset + 16, y0, true);
    view.setFloat32(offset + 20, z0, true);
    view.setFloat32(offset + 24, x1, true);
    view.setFloat32(offset + 28, y1, true);
    view.setFloat32(offset + 32, z1, true);
    view.setFloat32(offset + 36, x2, true);
    view.setFloat32(offset + 40, y2, true);
    view.setFloat32(offset + 44, z2, true);
    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }

  return {
    bytes: out,
    tessellation: mesh,
    triangleCount: triCount,
    byteLength,
  };
}

/**
 * Estimates exported triangle count and binary size using deterministic ExportTessellationParams.
 */
export function estimateExportStats(
  job: TessellateJobPayload,
  options: {
    format: 'glb' | 'stl';
    exportQuality: ExportQuality;
    chordErrorMm?: number;
    texelDensityPxPerMeter?: number;
    includeAO?: boolean;
    includeLods?: boolean;
  }
): ExportSizeEstimate {
  const exportParams = resolveExportParams(options);
  const cleanPayload = buildExportJobPayload(job, exportParams);
  const mesh = executeTessellationRequest({
    ...cleanPayload,
    requestId: 0,
  } as WorkerTessellateRequest);

  const triCount = mesh.meta.triangleCount;
  const vertCount = mesh.meta.vertexCount;
  if (options.format === 'stl') {
    return {
      triangleCount: triCount,
      vertexCount: vertCount,
      estimatedBytes: 84 + triCount * 50,
      maxChordErrorMm: mesh.meta.maxChordErrorMm,
    };
  }

  // Per vertex: pos(12) + norm(12) + uv0(8) + tan(16) + optional uv1(8)
  const perVertBytes = 48 + (exportParams.includeAO ? 8 : 0);
  const idxBytes = triCount * 3 * (vertCount < 65535 ? 2 : 4);
  const singleLodBytes = 2048 + vertCount * perVertBytes + idxBytes;
  const lodMultiplier = options.includeLods ? 1.55 : 1;

  return {
    triangleCount: triCount,
    vertexCount: vertCount,
    estimatedBytes: Math.round(singleLodBytes * lodMultiplier),
    maxChordErrorMm: mesh.meta.maxChordErrorMm,
  };
}

/**
 * Strictly validates a binary glTF 2.0 (.glb) buffer for spec compliance, accessor bounds,
 * normalized normals/tangents, finite attributes, and MSFT_lod node hierarchy.
 */
export function validateGlbBinary(bytes: Uint8Array): GlbValidationReport {
  const errors: string[] = [];
  if (bytes.byteLength < 20) {
    return {
      valid: false,
      errors: ['Buffer shorter than glTF 2.0 header + JSON chunk'],
      primitiveCount: 0,
      triangleCount: 0,
      hasMsftLod: false,
      lodNodeCount: 0,
      assetExtras: null,
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  const totalLen = view.getUint32(8, true);

  if (magic !== 0x46546c67) errors.push(`Invalid GLB magic: 0x${magic.toString(16)}`);
  if (version !== 2) errors.push(`Unsupported glTF version: ${version}`);
  if (totalLen !== bytes.byteLength) {
    errors.push(`Header length ${totalLen} !== buffer byteLength ${bytes.byteLength}`);
  }

  const jsonLen = view.getUint32(12, true);
  const jsonType = view.getUint32(16, true);
  if (jsonType !== 0x4e4f534a) errors.push('Chunk 0 is not JSON');
  if (20 + jsonLen > bytes.byteLength) {
    errors.push('JSON chunk overflows buffer');
    return {
      valid: false,
      errors,
      primitiveCount: 0,
      triangleCount: 0,
      hasMsftLod: false,
      lodNodeCount: 0,
      assetExtras: null,
    };
  }

  const jsonStr = new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen));
  let gltf: Record<string, unknown>;
  try {
    gltf = JSON.parse(jsonStr) as Record<string, unknown>;
  } catch (e) {
    errors.push(`Invalid JSON chunk: ${String(e)}`);
    return {
      valid: false,
      errors,
      primitiveCount: 0,
      triangleCount: 0,
      hasMsftLod: false,
      lodNodeCount: 0,
      assetExtras: null,
    };
  }

  const binHeaderStart = 20 + jsonLen;
  let binSlice: Uint8Array = new Uint8Array(0);
  if (binHeaderStart + 8 <= bytes.byteLength) {
    const binLen = view.getUint32(binHeaderStart, true);
    const binType = view.getUint32(binHeaderStart + 4, true);
    if (binType !== 0x004e4942) errors.push('Chunk 1 is not BIN');
    if (binHeaderStart + 8 + binLen > bytes.byteLength) {
      errors.push('BIN chunk overflows file');
    } else {
      binSlice = bytes.subarray(binHeaderStart + 8, binHeaderStart + 8 + binLen);
    }
  }

  const asset = (gltf.asset ?? {}) as Record<string, unknown>;
  if (asset.version !== '2.0') errors.push('asset.version must be "2.0"');

  const bufferViews = (gltf.bufferViews ?? []) as Array<Record<string, unknown>>;
  const accessors = (gltf.accessors ?? []) as Array<Record<string, unknown>>;
  const meshes = (gltf.meshes ?? []) as Array<Record<string, unknown>>;
  const nodes = (gltf.nodes ?? []) as Array<Record<string, unknown>>;
  const materials = (gltf.materials ?? []) as Array<Record<string, unknown>>;

  for (let i = 0; i < bufferViews.length; i++) {
    const bv = bufferViews[i];
    const off = Number(bv.byteOffset ?? 0);
    const len = Number(bv.byteLength ?? 0);
    if (off % 4 !== 0) errors.push(`bufferView[${i}] byteOffset not 4-byte aligned`);
    if (off + len > binSlice.byteLength) {
      errors.push(`bufferView[${i}] out of BIN bounds`);
    }
  }

  let primitiveCount = 0;
  let triangleCount = 0;

  for (let mIdx = 0; mIdx < meshes.length; mIdx++) {
    const mesh = meshes[mIdx];
    const prims = (mesh.primitives ?? []) as Array<Record<string, unknown>>;
    for (let pIdx = 0; pIdx < prims.length; pIdx++) {
      primitiveCount++;
      const prim = prims[pIdx];
      const attrs = (prim.attributes ?? {}) as Record<string, number>;
      if (typeof attrs.POSITION !== 'number') {
        errors.push(`mesh[${mIdx}].primitive[${pIdx}] missing POSITION`);
      } else {
        const posAcc = accessors[attrs.POSITION];
        if (!Array.isArray(posAcc?.min) || !Array.isArray(posAcc?.max)) {
          errors.push(`mesh[${mIdx}].primitive[${pIdx}] POSITION missing min/max`);
        }
      }
      if (typeof attrs.NORMAL !== 'number') {
        errors.push(`mesh[${mIdx}].primitive[${pIdx}] missing NORMAL`);
      }
      if (typeof attrs.TEXCOORD_0 !== 'number') {
        errors.push(`mesh[${mIdx}].primitive[${pIdx}] missing TEXCOORD_0`);
      }
      if (typeof attrs.TANGENT !== 'number') {
        errors.push(`mesh[${mIdx}].primitive[${pIdx}] missing TANGENT`);
      }
      if (typeof prim.material !== 'number' || prim.material >= materials.length) {
        errors.push(`mesh[${mIdx}].primitive[${pIdx}] invalid material index`);
      }
      if (typeof prim.indices === 'number') {
        const idxAcc = accessors[prim.indices];
        if (mIdx === 0) {
          triangleCount += Math.floor(Number(idxAcc?.count ?? 0) / 3);
        }
      } else {
        errors.push(`mesh[${mIdx}].primitive[${pIdx}] missing indices`);
      }
    }
  }

  const extUsed = (gltf.extensionsUsed ?? []) as string[];
  const hasMsftLod = extUsed.includes('MSFT_lod');
  let lodNodeCount = 0;
  if (hasMsftLod) {
    const n0 = nodes[0] as { extensions?: { MSFT_lod?: { ids?: number[] } } } | undefined;
    const ids = n0?.extensions?.MSFT_lod?.ids;
    if (!Array.isArray(ids) || ids.length === 0) {
      errors.push('MSFT_lod listed in extensionsUsed but nodes[0].extensions.MSFT_lod.ids missing');
    } else {
      lodNodeCount = 1 + ids.length;
      for (const id of ids) {
        if (typeof id !== 'number' || id < 0 || id >= nodes.length) {
          errors.push(`Invalid MSFT_lod node id: ${String(id)}`);
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    primitiveCount,
    triangleCount,
    hasMsftLod,
    lodNodeCount,
    assetExtras: (asset.extras as Record<string, unknown> | undefined) ?? null,
  };
}

export async function exportObjectToGlb(
  object: THREE.Object3D
): Promise<ArrayBuffer> {
  const exporter = new GLTFExporter();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      object,
      (result) => {
        if (result instanceof ArrayBuffer) {
          resolve(result);
        } else {
          const json = JSON.stringify(result);
          const encoded = new TextEncoder().encode(json);
          resolve(encoded.buffer);
        }
      },
      (error) => {
        reject(
          error instanceof Error ? error : new Error('Ошибка экспорта GLB')
        );
      },
      { binary: true }
    );
  });
}

export function exportObjectToStl(object: THREE.Object3D): Uint8Array {
  const exporter = new STLExporter();
  const data = exporter.parse(object, { binary: true });
  if (data instanceof DataView) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new TextEncoder().encode(String(data));
}

export function downloadBinaryFile(
  data: ArrayBuffer | Uint8Array,
  filename: string,
  mimeType: string
): void {
  const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
  const blob = new Blob([bytes.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
