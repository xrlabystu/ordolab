import type { Line2D, Point2D } from '@/lib/cad-engine';
import {
  computeArcSegments,
  computeExportArcSegments,
  computeMaxChordError,
  exportParamsToLodConfig,
  getLodConfig,
  type ExportQuality,
  type ExportTessellationParams,
  type LodConfig,
  type LodLevel,
} from './lod';
import {
  evaluateCompositionCurveSpecPoints,
  type CompositionPathCurveSpec,
} from '@/lib/composition';
import {
  trimProfileSegmentsAgainstMitreLine,
  validateProfile,
  type Profile2D,
  type ProfileSegment2D,
} from './profile';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type SemanticElementType =
  | 'horizontal_cornice'
  | 'window_sill'
  | 'raking_cornice_left'
  | 'raking_cornice_right'
  | 'mitre_joint'
  | 'tympanum'
  | 'window_frame'
  | 'profile_moldings'
  | 'caps';

export type MaterialZone = 'stone' | 'plaster' | 'metal';

export interface ElementTriangleRange {
  elementId: string;
  elementName: string;
  startIndex: number;
  count: number;
}

export interface SemanticTriangleRange {
  semanticType: SemanticElementType;
  materialZone: MaterialZone;
  tags: string[];
  startIndex: number;
  count: number;
  elementIds: string[];
}

export interface TessellationMeta {
  operator:
    | 'extrude'
    | 'sweep'
    | 'revolve'
    | 'loft'
    | 'hybrid'
    | 'square'
    | 'pediment'
    | 'opening';
  triangleCount: number;
  vertexCount: number;
  lodLevel: LodLevel;
  effectiveTargetSegmentPx: number;
  lodDowngraded: boolean;
  maxChordErrorMm: number;
  hasApproxSplines: boolean;
  elementRanges: ElementTriangleRange[];
  semanticRanges?: SemanticTriangleRange[];
  uvStrategy?: 'arc-length-parametric';
  texelDensityPxPerMeter?: number;
  uvReferenceTextureSizePx?: number;
  exportQuality?: ExportQuality;
  deterministic?: boolean;
  boundingBox: {
    min: Vec3;
    max: Vec3;
  };
  warnings: string[];
}

export interface TessellationResult {
  positions: Float32Array;
  normals: Float32Array;
  uvs?: Float32Array;
  uv1s?: Float32Array;
  tangents?: Float32Array;
  indices: Uint32Array;
  edgePositions?: Float32Array;
  meta: TessellationMeta;
}

export interface TessellationOptions {
  lodLevel?: LodLevel;
  pxPerMm?: number;
  mobileMode?: boolean;
  economyMode?: boolean;
  targetSegmentPxOverride?: number;
  exportParams?: ExportTessellationParams;
}

export interface ExtrudeParams extends TessellationOptions {
  depth_mm: number;
  direction?: 'positive' | 'negative' | 'both';
}

export interface SweepPathSpec {
  kind: 'line' | 'arc' | 'custom';
  length_mm?: number;
  radius_mm?: number;
  angleDeg?: number;
  points?: Vec3[];
  curveSpec?: CompositionPathCurveSpec;
  horizontal?: boolean;
  centered?: boolean;
  closed?: boolean;
}

export interface SweepParams extends TessellationOptions {
  path: SweepPathSpec;
  orient?: 'tangent' | 'fixed';
  alignPathToAnchor?: boolean;
  /** Local cross-section offset along frame right (X) axis in mm */
  profileOffsetXMm?: number;
  /** Local cross-section offset along frame up (Y) axis in mm */
  profileOffsetYMm?: number;
  /** Local cross-section rotation angle (degrees) in the (right, up) plane */
  profileAngleDeg?: number;
}

export interface MultiSweepPathItem {
  id: string;
  name: string;
  profile: Profile2D;
  points: Vec3[];
  curveSpec?: CompositionPathCurveSpec;
  closed?: boolean;
  orient?: 'tangent' | 'fixed';
  alignPathToAnchor?: boolean;
  offsetXMm?: number;
  offsetYMm?: number;
  angleDeg?: number;
}

export interface MultiSweepParams extends TessellationOptions {
  orient?: 'tangent' | 'fixed';
  alignPathToAnchor?: boolean;
}

export interface RevolveParams extends TessellationOptions {
  axisOrigin?: Vec3;
  axisDirection?: Vec3;
  angleDeg: number;
  closed?: boolean;
}

export interface LoftParams extends TessellationOptions {
  closed?: boolean;
  smooth?: boolean;
  axis?: 'z' | 'y';
  span_mm?: number;
}

export type HybridElementMode = 'revolve' | 'sweep' | 'square';

export interface HybridParams extends TessellationOptions {
  defaultMode?: HybridElementMode;
  elementModes: Record<string, HybridElementMode>;
  revolve: {
    axisOrigin?: Vec3;
    axisDirection?: Vec3;
    angleDeg: number;
    closed?: boolean;
  };
  sweep: {
    path: SweepPathSpec;
    orient?: 'tangent' | 'fixed';
  };
  square?: {
    axisOrigin?: Vec3;
    closed?: boolean;
  };
}

export interface SquareParams extends TessellationOptions {
  axisOrigin?: Vec3;
  closed?: boolean;
}

export type PedimentElementPlacement = 'both' | 'top' | 'bottom';

export interface Vec3Segment {
  a: Vec3;
  b: Vec3;
}

export interface PedimentTympanumSpec {
  id: string;
  edgeA: Vec3Segment;
  edgeB: Vec3Segment;
}

export type TympanumComputationResult =
  | {
      valid: true;
      polygon: Vec3[];
      normal: Vec3;
      uAxis: Vec3;
      vAxis: Vec3;
      origin: Vec3;
      areaMm2: number;
    }
  | {
      valid: false;
      reason: string;
    };

export interface PedimentSlopedDripSpec {
  id: string;
  edge: Vec3Segment;
  distanceMm: number;
  angleDeg: number;
  flipSide?: boolean;
}

export type SlopedDripComputationResult =
  | {
      valid: true;
      offsetEdge: Vec3Segment;
      polygon: [Vec3, Vec3, Vec3, Vec3];
      normal: Vec3;
      uAxis: Vec3;
      vAxis: Vec3;
      origin: Vec3;
      areaMm2: number;
    }
  | {
      valid: false;
      reason: string;
    };

export interface PedimentParams extends TessellationOptions {
  pedimentWidth: number;
  pedimentAngle: number;
  moldingMode?: 'denticular' | 'mutular';
  jointMode?: 'vignola' | 'mitre';
  returnDepthMm?: number;
  elementPlacements?: Record<string, PedimentElementPlacement>;
  tympanums?: PedimentTympanumSpec[];
  slopedDrips?: PedimentSlopedDripSpec[];
}

export type OpeningPathKind = 'u_vertical' | 'closed_rect' | 'arched' | 'custom';
export type OpeningAnchorMode = 'inner' | 'center' | 'outer';

export interface OpeningParams extends TessellationOptions {
  pathKind: OpeningPathKind;
  widthMm: number;
  heightMm: number;
  archRiseMm?: number;
  customPoints?: Vec3[];
  closedPath?: boolean;
  profileDepthMm?: number | null;
  profileWidthMm?: number | null;
  rotationDeg?: number;
  mirrorProfile?: boolean;
  anchorMode?: OpeningAnchorMode;
  alignPathToAnchor?: boolean;
  offsetOutwardMm?: number;
  offsetZMm?: number;
  sandrikElementIds?: string[];
  sillElementIds?: string[];
  sillOverhangMm?: number;
  sillOffsetYMm?: number;
}

export interface SweepMitreOptions extends TessellationOptions {
  operator?: TessellationMeta['operator'];
  closedPath?: boolean;
  orient?: 'tangent' | 'fixed';
  planarXY?: boolean;
  alignProfileSpineToPath?: boolean;
  frameSemantics?: SemanticElementType[];
  capSemantic?: SemanticElementType;
  uvVOffset?: number;
  customFrames?: Array<{
    origin: Vec3;
    right: Vec3;
    up: Vec3;
    tangent: Vec3;
    segRightOut?: Vec3;
    segUpOut?: Vec3;
  }>;
}

export interface UV2 {
  u: number;
  v: number;
}

export const DEFAULT_EXPORT_TEXEL_DENSITY = 2048;
export const UV_REFERENCE_TEXTURE_SIZE_PX = 1024;

export function getTexelDensityPxPerMeter(options?: TessellationOptions): number {
  const raw = options?.exportParams?.texelDensityPxPerMeter;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  return DEFAULT_EXPORT_TEXEL_DENSITY;
}

export function getUvScalePerMm(options?: TessellationOptions): number {
  const density = getTexelDensityPxPerMeter(options);
  return (density / UV_REFERENCE_TEXTURE_SIZE_PX) * 0.001;
}

export function inferMaterialZoneFromElement(
  semanticType: SemanticElementType,
  elementName: string
): MaterialZone {
  const lower = (elementName || '').toLowerCase();
  if (
    /металл|бронз|латунь|желез|козырек|козырёк|слив|отлив|metal|bronze|brass|copper|zinc|flashing/.test(
      lower
    )
  ) {
    return 'metal';
  }
  if (
    semanticType === 'tympanum' ||
    /тимпан|штукатур|стена|поле|plaster|stucco|tympan/.test(lower)
  ) {
    return 'plaster';
  }
  return 'stone';
}

export function inferSemanticTypeFromElement(
  elementId: string,
  elementName: string,
  operator: TessellationMeta['operator'],
  explicitSemantic?: SemanticElementType
): SemanticElementType {
  if (explicitSemantic) return explicitSemantic;
  if (elementId === '__cap__') return 'caps';
  if (elementId === '__pediment_roof__') return 'tympanum';
  const lower = (elementName || '').toLowerCase();
  if (/наличник|рама|окон|window|frame/.test(lower)) return 'window_frame';
  if (/тимпан|tympan/.test(lower)) return 'tympanum';
  if (operator === 'opening') return 'window_frame';
  if (operator === 'pediment') return 'horizontal_cornice';
  return 'profile_moldings';
}

export function buildSemanticTags(
  semanticType: SemanticElementType,
  materialZone: MaterialZone,
  operator: TessellationMeta['operator']
): string[] {
  const tags: string[] = [operator, semanticType, materialZone];
  if (
    semanticType === 'horizontal_cornice' ||
    semanticType === 'raking_cornice_left' ||
    semanticType === 'raking_cornice_right'
  ) {
    tags.push('cornice', 'classical_order');
  } else if (semanticType === 'mitre_joint') {
    tags.push('joint', 'miter_45');
  } else if (semanticType === 'tympanum') {
    tags.push('infill', 'gable');
  } else if (semanticType === 'window_frame') {
    tags.push('casing', 'opening', 'architectural_trim');
  } else if (semanticType === 'window_sill') {
    tags.push('sill', 'opening', 'architectural_trim');
  } else if (semanticType === 'caps') {
    tags.push('cap', 'uv_island');
  }
  return tags;
}

/**
 * Computes orthonormal MikkTSpace-compatible tangent frames (VEC4: tx, ty, tz, w = +-1)
 * from positions, normals, UVs, and triangle indices.
 */
export function computeGeometryTangents(
  positions: Float32Array,
  normals: Float32Array,
  uvs: Float32Array,
  indices: Uint32Array
): Float32Array {
  const vertexCount = Math.floor(positions.length / 3);
  const tangents = new Float32Array(vertexCount * 4);
  if (vertexCount === 0) return tangents;

  const tan1 = new Float64Array(vertexCount * 3);
  const tan2 = new Float64Array(vertexCount * 3);

  for (let t = 0; t + 2 < indices.length; t += 3) {
    const i0 = indices[t];
    const i1 = indices[t + 1];
    const i2 = indices[t + 2];
    if (i0 >= vertexCount || i1 >= vertexCount || i2 >= vertexCount) continue;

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

    const u0 = i0 * 2 + 1 < uvs.length ? uvs[i0 * 2] : 0;
    const v0 = i0 * 2 + 1 < uvs.length ? uvs[i0 * 2 + 1] : 0;
    const u1 = i1 * 2 + 1 < uvs.length ? uvs[i1 * 2] : 0;
    const v1 = i1 * 2 + 1 < uvs.length ? uvs[i1 * 2 + 1] : 0;
    const u2 = i2 * 2 + 1 < uvs.length ? uvs[i2 * 2] : 0;
    const v2 = i2 * 2 + 1 < uvs.length ? uvs[i2 * 2 + 1] : 0;

    const du1 = u1 - u0;
    const dv1 = v1 - v0;
    const du2 = u2 - u0;
    const dv2 = v2 - v0;

    const det = du1 * dv2 - du2 * dv1;
    if (Math.abs(det) < 1e-12) continue;

    const invDet = 1 / det;
    const sdirX = (dv2 * e1x - dv1 * e2x) * invDet;
    const sdirY = (dv2 * e1y - dv1 * e2y) * invDet;
    const sdirZ = (dv2 * e1z - dv1 * e2z) * invDet;

    const tdirX = (du1 * e2x - du2 * e1x) * invDet;
    const tdirY = (du1 * e2y - du2 * e1y) * invDet;
    const tdirZ = (du1 * e2z - du2 * e1z) * invDet;

    for (const vi of [i0, i1, i2]) {
      tan1[vi * 3] += sdirX;
      tan1[vi * 3 + 1] += sdirY;
      tan1[vi * 3 + 2] += sdirZ;
      tan2[vi * 3] += tdirX;
      tan2[vi * 3 + 1] += tdirY;
      tan2[vi * 3 + 2] += tdirZ;
    }
  }

  for (let v = 0; v < vertexCount; v++) {
    let nx = normals[v * 3];
    let ny = normals[v * 3 + 1];
    let nz = normals[v * 3 + 2];
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-8) {
      nx = 0;
      ny = 1;
      nz = 0;
    } else {
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;
    }

    const tx = tan1[v * 3];
    const ty = tan1[v * 3 + 1];
    const tz = tan1[v * 3 + 2];

    const dotNT = nx * tx + ny * ty + nz * tz;
    let ox = tx - nx * dotNT;
    let oy = ty - ny * dotNT;
    let oz = tz - nz * dotNT;
    let oLen = Math.hypot(ox, oy, oz);
    let w = 1;

    if (oLen < 1e-8) {
      // Fallback tangent strictly orthogonal to normal
      const refX = Math.abs(ny) < 0.9 ? 0 : 1;
      const refY = Math.abs(ny) < 0.9 ? 1 : 0;
      const refZ = 0;
      ox = refY * nz - refZ * ny;
      oy = refZ * nx - refX * nz;
      oz = refX * ny - refY * nx;
      oLen = Math.hypot(ox, oy, oz);
      if (oLen < 1e-8) {
        ox = 1;
        oy = 0;
        oz = 0;
        oLen = 1;
      }
      ox /= oLen;
      oy /= oLen;
      oz /= oLen;
      w = 1;
    } else {
      ox /= oLen;
      oy /= oLen;
      oz /= oLen;
      const cx = ny * oz - nz * oy;
      const cy = nz * ox - nx * oz;
      const cz = nx * oy - ny * ox;
      const bx = tan2[v * 3];
      const by = tan2[v * 3 + 1];
      const bz = tan2[v * 3 + 2];
      w = cx * bx + cy * by + cz * bz < 0 ? -1 : 1;
    }

    tangents[v * 4] = ox;
    tangents[v * 4 + 1] = oy;
    tangents[v * 4 + 2] = oz;
    tangents[v * 4 + 3] = w;
  }

  return tangents;
}

/**
 * Generates non-overlapping [0, 1] x [0, 1] UV1 lightmap/AO atlas coordinates
 * grouped by semantic ranges (or element ranges).
 */
export function buildNonOverlappingUv1Atlas(
  positions: Float32Array,
  uvs: Float32Array,
  indices: Uint32Array,
  ranges: Array<{ startIndex: number; count: number }>
): Float32Array {
  const vertexCount = Math.floor(positions.length / 3);
  const uv1s = new Float32Array(vertexCount * 2);
  if (vertexCount === 0) return uv1s;

  const activeRanges =
    ranges.length > 0
      ? ranges.filter((r) => r.count > 0)
      : [{ startIndex: 0, count: indices.length }];
  const nIslands = Math.max(1, activeRanges.length);
  const cols = Math.ceil(Math.sqrt(nIslands));
  const rows = Math.ceil(nIslands / cols);
  const pad = 0.04;

  for (let islandIdx = 0; islandIdx < activeRanges.length; islandIdx++) {
    const r = activeRanges[islandIdx];
    const verts = new Set<number>();
    const end = Math.min(indices.length, r.startIndex + r.count);
    for (let i = r.startIndex; i < end; i++) {
      const vi = indices[i];
      if (vi < vertexCount) verts.add(vi);
    }
    if (verts.size === 0) continue;

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const vi of verts) {
      const u = vi * 2 + 1 < uvs.length ? uvs[vi * 2] : positions[vi * 3];
      const v = vi * 2 + 1 < uvs.length ? uvs[vi * 2 + 1] : positions[vi * 3 + 1];
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }

    const spanU = Math.max(1e-5, maxU - minU);
    const spanV = Math.max(1e-5, maxV - minV);
    const col = islandIdx % cols;
    const row = Math.floor(islandIdx / cols);
    const cellW = 1 / cols;
    const cellH = 1 / rows;
    const u0 = col * cellW + cellW * pad;
    const v0 = row * cellH + cellH * pad;
    const innerW = cellW * (1 - 2 * pad);
    const innerH = cellH * (1 - 2 * pad);

    for (const vi of verts) {
      const u = vi * 2 + 1 < uvs.length ? uvs[vi * 2] : positions[vi * 3];
      const v = vi * 2 + 1 < uvs.length ? uvs[vi * 2 + 1] : positions[vi * 3 + 1];
      const normU = Math.max(0, Math.min(1, (u - minU) / spanU));
      const normV = Math.max(0, Math.min(1, (v - minV) / spanV));
      uv1s[vi * 2] = u0 + normU * innerW;
      uv1s[vi * 2 + 1] = v0 + normV * innerH;
    }
  }

  return uv1s;
}

interface SampledPolylineVertex {
  x: number;
  y: number;
  uMm: number;
  elementId: string;
  elementName: string;
  smoothWithNext: boolean;
  isClosing: boolean;
}

interface SampledProfileInfo {
  vertices: SampledPolylineVertex[];
  closedLoop: Point2D[];
  maxChordErrorMm: number;
}

function v3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

function v3Sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function v3Add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function v3Scale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

function v3Dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function v3Cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function v3Len(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

function v3Norm(a: Vec3, fallback: Vec3 = { x: 0, y: 1, z: 0 }): Vec3 {
  const l = v3Len(a);
  if (l < 1e-8) return { ...fallback };
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

function rotateVectorAroundAxis(v: Vec3, axisUnit: Vec3, angleRad: number): Vec3 {
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const dot = v3Dot(axisUnit, v);
  const cross = v3Cross(axisUnit, v);
  return {
    x: v.x * cosA + cross.x * sinA + axisUnit.x * dot * (1 - cosA),
    y: v.y * cosA + cross.y * sinA + axisUnit.y * dot * (1 - cosA),
    z: v.z * cosA + cross.z * sinA + axisUnit.z * dot * (1 - cosA),
  };
}

function rotatePointAroundAxis(
  point: Vec3,
  origin: Vec3,
  axisUnit: Vec3,
  angleRad: number
): Vec3 {
  const rel = v3Sub(point, origin);
  const rot = rotateVectorAroundAxis(rel, axisUnit, angleRad);
  return v3Add(origin, rot);
}

function evaluateSplineArcLengthTable(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  samples = 64
): number[] {
  const cum: number[] = [0];
  let prev = p0;
  let total = 0;
  for (let i = 1; i <= samples; i++) {
    const t = i / samples;
    const mt = 1 - t;
    const cur = {
      x:
        mt * mt * mt * p0.x +
        3 * mt * mt * t * p1.x +
        3 * mt * t * t * p2.x +
        t * t * t * p3.x,
      y:
        mt * mt * mt * p0.y +
        3 * mt * mt * t * p1.y +
        3 * mt * t * t * p2.y +
        t * t * t * p3.y,
    };
    total += Math.hypot(cur.x - prev.x, cur.y - prev.y);
    cum.push(total);
    prev = cur;
  }
  return cum;
}

function pointToSegmentDist2D(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-10) return Math.hypot(p.x - a.x, p.y - a.y);
  const cross = Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx);
  return cross / Math.sqrt(l2);
}

function interpolateLookup(table: number[], u: number): number {
  const n = table.length - 1;
  if (n <= 0) return 0;
  const clamped = Math.max(0, Math.min(1, u));
  const f = clamped * n;
  const i0 = Math.min(n, Math.floor(f));
  const i1 = Math.min(n, i0 + 1);
  const frac = f - i0;
  return table[i0] * (1 - frac) + table[i1] * frac;
}

function sampleSegmentAdaptive(
  seg: ProfileSegment2D,
  yOffset: number,
  pxPerMm: number,
  lod: LodConfig
): { points: Point2D[]; uLocalMm: number[]; totalArcLenMm: number; maxChordErrorMm: number } {
  const maxChordTarget = lod.deterministicExport
    ? lod.maxChordErrorOverrideMm
    : lod.level === 'near'
      ? 0.045
      : undefined;

  if (seg.kind === 'line') {
    const raw =
      seg.points && seg.points.length >= 2
        ? seg.points.map((p) => ({ x: p.x, y: p.y - yOffset }))
        : [
            { x: seg.start.x, y: seg.start.y - yOffset },
            { x: seg.end.x, y: seg.end.y - yOffset },
          ];
    const uLocalMm: number[] = [0];
    let total = 0;
    for (let i = 1; i < raw.length; i++) {
      total += Math.hypot(raw[i].x - raw[i - 1].x, raw[i].y - raw[i - 1].y);
      uLocalMm.push(total);
    }
    return {
      points: raw,
      uLocalMm,
      totalArcLenMm: total,
      maxChordErrorMm: 0,
    };
  }

  if (seg.kind === 'spline' && seg.controlPoints) {
    const [p0, p1, p2, p3] = seg.controlPoints;
    const approxLen =
      Math.hypot(p1.x - p0.x, p1.y - p0.y) +
      Math.hypot(p2.x - p1.x, p2.y - p1.y) +
      Math.hypot(p3.x - p2.x, p3.y - p2.y);

    let n: number;
    if (lod.deterministicExport && maxChordTarget && maxChordTarget > 0) {
      const flatness = Math.max(
        pointToSegmentDist2D(p1, p0, p3),
        pointToSegmentDist2D(p2, p0, p3)
      );
      const flatSegs = Math.ceil(
        Math.sqrt(Math.max(flatness, 1e-4) / (0.5 * maxChordTarget))
      );
      const lenSegs = Math.ceil(approxLen / Math.max(1, maxChordTarget * 10));
      n = Math.min(
        lod.maxArcSegments,
        Math.max(Math.max(6, lod.minArcSegments), Math.max(flatSegs, lenSegs))
      );
    } else {
      n = computeArcSegments(approxLen, pxPerMm, lod.targetSegmentPx, {
        min: Math.max(6, lod.minArcSegments),
        max: Math.max(lod.splineSubdivisions, lod.maxArcSegments),
      });
    }

    const arcTable = evaluateSplineArcLengthTable(p0, p1, p2, p3, 64);
    const bezierTotalLen = arcTable[arcTable.length - 1] ?? approxLen;
    const pts: Point2D[] = [];
    const uLocalMm: number[] = [];

    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const mt = 1 - t;
      pts.push({
        x:
          mt * mt * mt * p0.x +
          3 * mt * mt * t * p1.x +
          3 * mt * t * t * p2.x +
          t * t * t * p3.x,
        y:
          mt * mt * mt * p0.y +
          3 * mt * mt * t * p1.y +
          3 * mt * t * t * p2.y +
          t * t * t * p3.y -
          yOffset,
      });
      uLocalMm.push(interpolateLookup(arcTable, t));
    }

    let totalLen = bezierTotalLen;
    if (
      seg.lineEnd &&
      Math.hypot(seg.lineEnd.x - p3.x, seg.lineEnd.y - p3.y) > 1e-5
    ) {
      const tailLen = Math.hypot(seg.lineEnd.x - p3.x, seg.lineEnd.y - p3.y);
      totalLen += tailLen;
      pts.push({ x: seg.lineEnd.x, y: seg.lineEnd.y - yOffset });
      uLocalMm.push(totalLen);
    }
    return {
      points: pts,
      uLocalMm,
      totalArcLenMm: totalLen,
      maxChordErrorMm: 0,
    };
  }

  if (seg.center && (seg.radius !== undefined || (seg.rx && seg.ry))) {
    const cx = seg.center.x;
    const cy = seg.center.y;
    const rx = seg.rx ?? seg.radius ?? 0;
    const ry = seg.ry ?? seg.radius ?? 0;
    const rMax = Math.max(rx, ry);
    const a1 = seg.startAngleDeg ?? 0;
    const a2 = seg.endAngleDeg ?? 90;
    const spanDeg = ((a2 - a1 + 360) % 360) || 360;
    const totalAngleRad = (spanDeg * Math.PI) / 180;
    const degToRad = Math.PI / 180;

    const pStartA = {
      x: cx + rx * Math.cos(a1 * degToRad),
      y: cy + ry * Math.sin(a1 * degToRad),
    };
    const pStartB = {
      x: cx + rx * Math.cos((a1 + spanDeg) * degToRad),
      y: cy + ry * Math.sin((a1 + spanDeg) * degToRad),
    };
    const forward =
      Math.hypot(pStartA.x - seg.start.x, pStartA.y - seg.start.y) <=
      Math.hypot(pStartB.x - seg.start.x, pStartB.y - seg.start.y);

    const isCircular = Math.abs(rx - ry) < 1e-5;
    let arcLenMm: number;
    let ellipseTable: number[] | null = null;
    if (isCircular) {
      arcLenMm = rMax * totalAngleRad;
    } else {
      // Analytical 64-step quadrature table invariant to tessellation segment count
      const qSteps = 64;
      ellipseTable = [0];
      let acc = 0;
      const startDeg = forward ? a1 : a1 + spanDeg;
      const dirSign = forward ? 1 : -1;
      let prevX = cx + rx * Math.cos(startDeg * degToRad);
      let prevY = cy + ry * Math.sin(startDeg * degToRad);
      for (let q = 1; q <= qSteps; q++) {
        const rad = (startDeg + dirSign * (q / qSteps) * spanDeg) * degToRad;
        const curX = cx + rx * Math.cos(rad);
        const curY = cy + ry * Math.sin(rad);
        acc += Math.hypot(curX - prevX, curY - prevY);
        ellipseTable.push(acc);
        prevX = curX;
        prevY = curY;
      }
      arcLenMm = acc;
    }

    const segs = computeArcSegments(arcLenMm, pxPerMm, lod.targetSegmentPx, {
      min: lod.minArcSegments,
      max: lod.maxArcSegments,
      radiusMm: rMax,
      totalAngleRad,
      maxChordErrorMm: maxChordTarget,
      deterministicExport: lod.deterministicExport,
    });

    const pts: Point2D[] = [];
    const uLocalMm: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const arcPosMm = isCircular
        ? u * arcLenMm
        : interpolateLookup(ellipseTable!, u);
      uLocalMm.push(arcPosMm);

      if (i === 0) {
        pts.push({ x: seg.start.x, y: seg.start.y - yOffset });
        continue;
      }
      if (i === segs) {
        pts.push({ x: seg.end.x, y: seg.end.y - yOffset });
        continue;
      }
      const deg = forward ? a1 + u * spanDeg : a1 + (1 - u) * spanDeg;
      const rad = deg * degToRad;
      pts.push({
        x: cx + rx * Math.cos(rad),
        y: cy + ry * Math.sin(rad) - yOffset,
      });
    }

    const stepTheta = totalAngleRad / segs;
    const chordErr = computeMaxChordError(rMax, stepTheta);
    return { points: pts, uLocalMm, totalArcLenMm: arcLenMm, maxChordErrorMm: chordErr };
  }

  const len = Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y);
  return {
    points: [
      { x: seg.start.x, y: seg.start.y - yOffset },
      { x: seg.end.x, y: seg.end.y - yOffset },
    ],
    uLocalMm: [0, len],
    totalArcLenMm: len,
    maxChordErrorMm: 0,
  };
}

/**
 * Samples a single 2D profile segment into a polyline shifted by yOffset (for 3D overlay & mesh building).
 */
export function sampleSegmentPoints2D(
  seg: ProfileSegment2D,
  yOffset: number,
  pxPerMm = 3.5,
  lodLevel: LodLevel = 'mid'
): Point2D[] {
  const lod = getLodConfig(lodLevel);
  return sampleSegmentAdaptive(seg, yOffset, pxPerMm, lod).points;
}

function buildSampledProfile(
  profile: Profile2D,
  pxPerMm: number,
  lod: LodConfig,
  forceCloseToAxis = false
): SampledProfileInfo {
  const yOffset = profile.bounds.minY;
  const vertices: SampledPolylineVertex[] = [];
  let maxChordErrorMm = 0;
  let cumUMm = 0;

  const pushSegment = (seg: ProfileSegment2D, isClosing: boolean) => {
    const sampled = sampleSegmentAdaptive(seg, yOffset, pxPerMm, lod);
    maxChordErrorMm = Math.max(maxChordErrorMm, sampled.maxChordErrorMm);
    const pts = sampled.points;
    const uLocal = sampled.uLocalMm;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-6) continue;
      vertices.push({
        x: a.x,
        y: a.y,
        uMm: cumUMm + (uLocal[i] ?? 0),
        elementId: seg.elementId,
        elementName: seg.elementName,
        smoothWithNext: i < pts.length - 2 && seg.kind !== 'line',
        isClosing,
      });
    }
    cumUMm += sampled.totalArcLenMm;
  };

  for (const seg of profile.segments) {
    pushSegment(seg, false);
  }

  const lastSeg = profile.segments[profile.segments.length - 1];
  const firstSeg = profile.segments[0];

  if (profile.closingSegments.length > 0) {
    for (const seg of profile.closingSegments) {
      pushSegment(seg, true);
    }
  } else if (forceCloseToAxis && firstSeg && lastSeg) {
    const endPt = { x: lastSeg.end.x, y: lastSeg.end.y - yOffset };
    const startPt = { x: firstSeg.start.x, y: firstSeg.start.y - yOffset };
    const axisBottom = { x: 0, y: endPt.y };
    const axisTop = { x: 0, y: startPt.y };
    const synthetic: Array<[Point2D, Point2D]> = [
      [endPt, axisBottom],
      [axisBottom, axisTop],
      [axisTop, startPt],
    ];
    for (const [a, b] of synthetic) {
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      if (segLen > 1e-5) {
        vertices.push({
          x: a.x,
          y: a.y,
          uMm: cumUMm,
          elementId: '__closing__',
          elementName: 'Замыкание к оси',
          smoothWithNext: false,
          isClosing: true,
        });
        cumUMm += segLen;
      }
    }
  } else if (lastSeg) {
    vertices.push({
      x: lastSeg.end.x,
      y: lastSeg.end.y - yOffset,
      uMm: cumUMm,
      elementId: lastSeg.elementId,
      elementName: lastSeg.elementName,
      smoothWithNext: false,
      isClosing: false,
    });
  }

  const closedLoop = deduplicateLoopPoints(
    vertices.map((v) => ({ x: v.x, y: v.y }))
  );

  return {
    vertices,
    closedLoop,
    maxChordErrorMm,
  };
}

function deduplicateLoopPoints(pts: Point2D[]): Point2D[] {
  const out: Point2D[] = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-5) {
      out.push({ x: p.x, y: p.y });
    }
  }
  if (
    out.length > 2 &&
    Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) <
      1e-5
  ) {
    out.pop();
  }
  return out;
}

function signedArea2D(poly: Point2D[]): number {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

function pointInTriangle2D(p: Point2D, a: Point2D, b: Point2D, c: Point2D): boolean {
  const cross1 = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  const cross2 = (c.x - b.x) * (p.y - b.y) - (c.y - b.y) * (p.x - b.x);
  const cross3 = (a.x - c.x) * (p.y - c.y) - (a.y - c.y) * (p.x - c.x);
  return cross1 >= -1e-7 && cross2 >= -1e-7 && cross3 >= -1e-7;
}

/**
 * Ear-clipping triangulation of a simple 2D polygon.
 * Returns triangle indices into a normalized CCW polygon copy.
 */
export function triangulatePolygon2D(rawPoly: Point2D[]): {
  points: Point2D[];
  triangles: number[];
  wasReversed: boolean;
} {
  const clean = deduplicateLoopPoints(rawPoly);
  if (clean.length < 3) {
    return { points: clean, triangles: [], wasReversed: false };
  }

  // Remove near-collinear intermediate vertices so ear-clipping stays crisp
  const poly: Point2D[] = [];
  for (let i = 0; i < clean.length; i++) {
    const prev = clean[(i - 1 + clean.length) % clean.length];
    const curr = clean[i];
    const next = clean[(i + 1) % clean.length];
    const cross =
      (curr.x - prev.x) * (next.y - curr.y) -
      (curr.y - prev.y) * (next.x - curr.x);
    const len1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const len2 = Math.hypot(next.x - curr.x, next.y - curr.y);
    if (Math.abs(cross) > 1e-6 * Math.max(1, len1 * len2)) {
      poly.push(curr);
    }
  }

  const working = poly.length >= 3 ? poly : clean;
  const area = signedArea2D(working);
  if (Math.abs(area) < 1e-6) {
    return { points: working, triangles: [], wasReversed: false };
  }

  const wasReversed = area < 0;
  const pts = wasReversed ? [...working].reverse() : [...working];

  const remaining = pts.map((_, idx) => idx);
  const triangles: number[] = [];
  let guard = 0;
  const maxIter = pts.length * pts.length + 16;

  while (remaining.length > 3 && guard < maxIter) {
    guard++;
    let clipped = false;
    const len = remaining.length;

    for (let i = 0; i < len; i++) {
      const iPrev = remaining[(i - 1 + len) % len];
      const iCurr = remaining[i];
      const iNext = remaining[(i + 1) % len];

      const a = pts[iPrev];
      const b = pts[iCurr];
      const c = pts[iNext];
      const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (cross <= 1e-8) continue; // Reflex or collinear vertex

      let containsAny = false;
      for (let j = 0; j < len; j++) {
        const idx = remaining[j];
        if (idx === iPrev || idx === iCurr || idx === iNext) continue;
        if (pointInTriangle2D(pts[idx], a, b, c)) {
          containsAny = true;
          break;
        }
      }

      if (!containsAny) {
        triangles.push(iPrev, iCurr, iNext);
        remaining.splice(i, 1);
        clipped = true;
        break;
      }
    }

    if (!clipped) {
      // Fallback: clip smallest positive angle to avoid hanging on degenerate micro-slivers
      for (let i = 0; i < remaining.length; i++) {
        const iPrev = remaining[(i - 1 + remaining.length) % remaining.length];
        const iCurr = remaining[i];
        const iNext = remaining[(i + 1) % remaining.length];
        const a = pts[iPrev];
        const b = pts[iCurr];
        const c = pts[iNext];
        const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
        if (cross > 0) {
          triangles.push(iPrev, iCurr, iNext);
          remaining.splice(i, 1);
          clipped = true;
          break;
        }
      }
      if (!clipped) break;
    }
  }

  if (remaining.length === 3) {
    triangles.push(remaining[0], remaining[1], remaining[2]);
  }

  return { points: pts, triangles, wasReversed };
}

/**
 * Ear-clipping triangulation that preserves every deduplicated boundary vertex (including
 * collinear tangent points between adjacent moldings) so triangulated caps match side walls
 * 1-to-1 with zero T-junction boundary edges.
 */
export function triangulatePolygonStrict2D(rawPoly: Point2D[]): {
  points: Point2D[];
  triangles: number[];
  wasReversed: boolean;
} {
  const clean = deduplicateLoopPoints(rawPoly);
  if (clean.length < 3) {
    return { points: clean, triangles: [], wasReversed: false };
  }

  const area = signedArea2D(clean);
  if (Math.abs(area) < 1e-6) {
    return { points: clean, triangles: [], wasReversed: false };
  }

  const wasReversed = area < 0;
  const basePts = wasReversed ? [...clean].reverse() : [...clean];
  const n = basePts.length;

  const keptIndices: number[] = [];
  for (let i = 0; i < n; i++) {
    const prev = basePts[(i - 1 + n) % n];
    const curr = basePts[i];
    const next = basePts[(i + 1) % n];
    const cross =
      (curr.x - prev.x) * (next.y - curr.y) -
      (curr.y - prev.y) * (next.x - curr.x);
    const len1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const len2 = Math.hypot(next.x - curr.x, next.y - curr.y);
    if (Math.abs(cross) > 1e-6 * Math.max(1, len1 * len2)) {
      keptIndices.push(i);
    }
  }

  if (keptIndices.length === n || keptIndices.length < 3) {
    const fallback = triangulatePolygon2D(basePts);
    return { ...fallback, wasReversed };
  }

  const simplified = keptIndices.map((idx) => basePts[idx]);
  const tri = triangulatePolygon2D(simplified);
  if (tri.triangles.length < 3 || tri.points.length !== keptIndices.length) {
    return { ...tri, wasReversed };
  }

  // Note: simplified is already CCW, so tri.wasReversed is false and indices map directly via keptIndices.
  let outTris: number[] = [];
  for (let i = 0; i < tri.triangles.length; i += 3) {
    outTris.push(
      keptIndices[tri.triangles[i]],
      keptIndices[tri.triangles[i + 1]],
      keptIndices[tri.triangles[i + 2]]
    );
  }

  // Re-split any boundary triangle edge (iA -> iB) that skipped intermediate collinear vertices
  const kLen = keptIndices.length;
  for (let k = 0; k < kLen; k++) {
    const iA = keptIndices[k];
    const iB = keptIndices[(k + 1) % kLen];
    const mids: number[] = [];
    let cur = (iA + 1) % n;
    while (cur !== iB) {
      mids.push(cur);
      cur = (cur + 1) % n;
    }
    if (mids.length === 0) continue;

    const nextTris: number[] = [];
    for (let t = 0; t < outTris.length; t += 3) {
      const a = outTris[t];
      const b = outTris[t + 1];
      const c = outTris[t + 2];

      let opp = -1;
      let chain: number[] | null = null;
      if (a === iA && b === iB) {
        opp = c;
        chain = [iA, ...mids, iB];
      } else if (b === iA && c === iB) {
        opp = a;
        chain = [iA, ...mids, iB];
      } else if (c === iA && a === iB) {
        opp = b;
        chain = [iA, ...mids, iB];
      } else if (a === iB && b === iA) {
        opp = c;
        chain = [iB, ...[...mids].reverse(), iA];
      } else if (b === iB && c === iA) {
        opp = a;
        chain = [iB, ...[...mids].reverse(), iA];
      } else if (c === iB && a === iA) {
        opp = b;
        chain = [iB, ...[...mids].reverse(), iA];
      }

      if (chain !== null) {
        for (let m = 0; m < chain.length - 1; m++) {
          nextTris.push(chain[m], chain[m + 1], opp);
        }
      } else {
        nextTris.push(a, b, c);
      }
    }
    outTris = nextTris;
  }

  return { points: basePts, triangles: outTris, wasReversed };
}

interface SegmentCreaseEntry {
  seg: ProfileSegment2D;
  pts: Point2D[];
  uMm: number[];
  isCrease: boolean[];
  startT: { x: number; y: number };
  endT: { x: number; y: number };
}

function unitTangent2D(a: Point2D, b: Point2D): { x: number; y: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = Math.hypot(dx, dy);
  if (l < 1e-8) return { x: 0, y: 0 };
  return { x: dx / l, y: dy / l };
}

function analyticalSegmentEndTangents(
  seg: ProfileSegment2D,
  pts: Point2D[]
): { startT: { x: number; y: number }; endT: { x: number; y: number } } {
  if (seg.center && (seg.radius !== undefined || (seg.rx && seg.ry))) {
    const cx = seg.center.x;
    const cy = seg.center.y;
    const rx = seg.rx ?? seg.radius ?? 0;
    const ry = seg.ry ?? seg.radius ?? 0;
    const a1 = seg.startAngleDeg ?? 0;
    const a2 = seg.endAngleDeg ?? 90;
    const spanDeg = ((a2 - a1 + 360) % 360) || 360;
    const degToRad = Math.PI / 180;
    const pStartA = {
      x: cx + rx * Math.cos(a1 * degToRad),
      y: cy + ry * Math.sin(a1 * degToRad),
    };
    const pStartB = {
      x: cx + rx * Math.cos((a1 + spanDeg) * degToRad),
      y: cy + ry * Math.sin((a1 + spanDeg) * degToRad),
    };
    const forward =
      Math.hypot(pStartA.x - seg.start.x, pStartA.y - seg.start.y) <=
      Math.hypot(pStartB.x - seg.start.x, pStartB.y - seg.start.y);
    const dirSign = forward ? 1 : -1;
    const thetaStart = (forward ? a1 : a1 + spanDeg) * degToRad;
    const thetaEnd = (forward ? a1 + spanDeg : a1) * degToRad;
    const normVec = (vx: number, vy: number) => {
      const l = Math.hypot(vx, vy);
      return l > 1e-8 ? { x: vx / l, y: vy / l } : { x: 0, y: 0 };
    };
    return {
      startT: normVec(
        -rx * Math.sin(thetaStart) * dirSign,
        ry * Math.cos(thetaStart) * dirSign
      ),
      endT: normVec(
        -rx * Math.sin(thetaEnd) * dirSign,
        ry * Math.cos(thetaEnd) * dirSign
      ),
    };
  }

  if (seg.kind === 'spline' && seg.controlPoints) {
    const [p0, p1, p2, p3] = seg.controlPoints;
    const startT = unitTangent2D(p0, p1);
    const endT = unitTangent2D(p2, p3);
    if ((startT.x !== 0 || startT.y !== 0) && (endT.x !== 0 || endT.y !== 0)) {
      return { startT, endT };
    }
  }

  let startT = { x: 0, y: 0 };
  for (let p = 1; p < pts.length; p++) {
    const t = unitTangent2D(pts[0], pts[p]);
    if (t.x !== 0 || t.y !== 0) {
      startT = t;
      break;
    }
  }
  let endT = { x: 0, y: 0 };
  for (let p = pts.length - 2; p >= 0; p--) {
    const t = unitTangent2D(pts[p], pts[pts.length - 1]);
    if (t.x !== 0 || t.y !== 0) {
      endT = t;
      break;
    }
  }
  return { startT, endT };
}

function buildSegmentCreaseTable(
  segs: ProfileSegment2D[],
  yOffset: number,
  pxPerMm: number,
  lod: LodConfig,
  isClosedLoop: boolean
): SegmentCreaseEntry[] {
  const entries: SegmentCreaseEntry[] = [];
  let cumUMm = 0;
  for (const seg of segs) {
    const sampled = sampleSegmentAdaptive(seg, yOffset, pxPerMm, lod);
    const pts = sampled.points;
    const uMm = sampled.uLocalMm.map((u) => cumUMm + u);
    cumUMm += sampled.totalArcLenMm;
    const isCrease = new Array<boolean>(pts.length).fill(false);

    // Interior vertices: curve approximations never get outlined; polylines only on sharp turns (>10 deg)
    if (seg.kind === 'line' && pts.length > 2) {
      for (let p = 1; p < pts.length - 1; p++) {
        const tPrev = unitTangent2D(pts[p - 1], pts[p]);
        const tNext = unitTangent2D(pts[p], pts[p + 1]);
        const dot = tPrev.x * tNext.x + tPrev.y * tNext.y;
        if ((tPrev.x !== 0 || tPrev.y !== 0) && (tNext.x !== 0 || tNext.y !== 0) && dot < 0.985) {
          isCrease[p] = true;
        }
      }
    }

    const { startT, endT } = analyticalSegmentEndTangents(seg, pts);
    entries.push({ seg, pts, uMm, isCrease, startT, endT });
  }

  const n = entries.length;
  for (let i = 0; i < n; i++) {
    const curr = entries[i];
    if (curr.pts.length === 0) continue;

    if (i === 0 && !isClosedLoop) {
      curr.isCrease[0] = true;
    }
    if (i === n - 1 && !isClosedLoop) {
      curr.isCrease[curr.pts.length - 1] = true;
    }

    if (isClosedLoop || i > 0) {
      const prev = entries[(i - 1 + n) % n];
      if (prev.pts.length === 0) continue;
      const isDifferentElement = prev.seg.elementId !== curr.seg.elementId;
      const bothCurves =
        prev.seg.kind !== 'line' && curr.seg.kind !== 'line';
      const dot =
        prev.endT.x * curr.startT.x + prev.endT.y * curr.startT.y;

      const isSharp = isDifferentElement
        ? true
        : bothCurves
          ? dot < 0.985
          : dot < 0.996;

      if (isSharp) {
        curr.isCrease[0] = true;
        prev.isCrease[prev.pts.length - 1] = true;
      }
    }
  }

  return entries;
}

class MeshAccumulator {
  public positions: number[] = [];
  public normals: number[] = [];
  public uvs: number[] = [];
  public indices: number[] = [];
  public edgePositions: number[] = [];
  private edgeKeys = new Set<string>();
  private seenFaces = new Set<string>();
  private rangeMap = new Map<
    string,
    { elementName: string; triangles: number[] }
  >();
  private semanticMap = new Map<
    string,
    {
      semanticType: SemanticElementType;
      materialZone: MaterialZone;
      elementIds: Set<string>;
      triangles: Array<[number, number, number]>;
    }
  >();
  private ungroupedTriangles: number[] = [];
  private min: Vec3 = { x: Infinity, y: Infinity, z: Infinity };
  private max: Vec3 = { x: -Infinity, y: -Infinity, z: -Infinity };
  private operator: TessellationMeta['operator'];
  private exportParams?: ExportTessellationParams;

  constructor(
    operator: TessellationMeta['operator'] = 'extrude',
    exportParams?: ExportTessellationParams
  ) {
    this.operator = operator;
    this.exportParams = exportParams;
  }

  public addVertex(pos: Vec3, norm: Vec3, uv?: UV2): number {
    const idx = this.positions.length / 3;
    this.positions.push(pos.x, pos.y, pos.z);
    const n = v3Norm(norm);
    this.normals.push(n.x, n.y, n.z);
    this.uvs.push(uv?.u ?? 0, uv?.v ?? 0);

    if (pos.x < this.min.x) this.min.x = pos.x;
    if (pos.y < this.min.y) this.min.y = pos.y;
    if (pos.z < this.min.z) this.min.z = pos.z;
    if (pos.x > this.max.x) this.max.x = pos.x;
    if (pos.y > this.max.y) this.max.y = pos.y;
    if (pos.z > this.max.z) this.max.z = pos.z;
    return idx;
  }

  public addEdge(a: Vec3, b: Vec3): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    if (dx * dx + dy * dy + dz * dz < 1e-8) return;
    const ka = `${Math.round(a.x * 100)},${Math.round(a.y * 100)},${Math.round(a.z * 100)}`;
    const kb = `${Math.round(b.x * 100)},${Math.round(b.y * 100)},${Math.round(b.z * 100)}`;
    const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    if (this.edgeKeys.has(key)) return;
    this.edgeKeys.add(key);
    this.edgePositions.push(a.x, a.y, a.z, b.x, b.y, b.z);
  }

  public triangleArea(a: number, b: number, c: number): number {
    const ax = this.positions[a * 3];
    const ay = this.positions[a * 3 + 1];
    const az = this.positions[a * 3 + 2];
    const bx = this.positions[b * 3] - ax;
    const by = this.positions[b * 3 + 1] - ay;
    const bz = this.positions[b * 3 + 2] - az;
    const cx = this.positions[c * 3] - ax;
    const cy = this.positions[c * 3 + 1] - ay;
    const cz = this.positions[c * 3 + 2] - az;
    const rx = by * cz - bz * cy;
    const ry = bz * cx - bx * cz;
    const rz = bx * cy - by * cx;
    return 0.5 * Math.hypot(rx, ry, rz);
  }

  private posKeyAt(vi: number): string {
    const x = Math.round(this.positions[vi * 3] * 1000);
    const y = Math.round(this.positions[vi * 3 + 1] * 1000);
    const z = Math.round(this.positions[vi * 3 + 2] * 1000);
    return `${x},${y},${z}`;
  }

  private directedFaceKey(a: number, b: number, c: number): string {
    const ka = this.posKeyAt(a);
    const kb = this.posKeyAt(b);
    const kc = this.posKeyAt(c);
    if (ka <= kb && ka <= kc) return `${ka}|${kb}|${kc}`;
    if (kb <= ka && kb <= kc) return `${kb}|${kc}|${ka}`;
    return `${kc}|${ka}|${kb}`;
  }

  public addTriangle(
    a: number,
    b: number,
    c: number,
    elementId?: string,
    elementName?: string,
    minArea = 1e-6,
    explicitSemantic?: SemanticElementType
  ): void {
    if (a === b || b === c || c === a) return;
    if (minArea > 0 && this.triangleArea(a, b, c) < minArea) return;
    const fKey = this.directedFaceKey(a, b, c);
    if (this.seenFaces.has(fKey)) return;
    this.seenFaces.add(fKey);

    const eid = elementId || '__ungrouped__';
    const ename = elementName || eid;
    const semType = inferSemanticTypeFromElement(
      eid,
      ename,
      this.operator,
      explicitSemantic
    );
    const matZone = inferMaterialZoneFromElement(semType, ename);
    const semKey = `${semType}|${matZone}`;
    let semBucket = this.semanticMap.get(semKey);
    if (!semBucket) {
      semBucket = {
        semanticType: semType,
        materialZone: matZone,
        elementIds: new Set<string>(),
        triangles: [],
      };
      this.semanticMap.set(semKey, semBucket);
    }
    semBucket.elementIds.add(eid);
    semBucket.triangles.push([a, b, c]);

    if (elementId) {
      let entry = this.rangeMap.get(elementId);
      if (!entry) {
        entry = { elementName: elementName || elementId, triangles: [] };
        this.rangeMap.set(elementId, entry);
      }
      entry.triangles.push(a, b, c);
    } else {
      this.ungroupedTriangles.push(a, b, c);
    }
  }

  public addQuad(
    v00: number,
    v10: number,
    v11: number,
    v01: number,
    elementId?: string,
    elementName?: string,
    explicitSemantic?: SemanticElementType
  ): void {
    this.addTriangle(v00, v10, v11, elementId, elementName, 1e-6, explicitSemantic);
    this.addTriangle(v00, v11, v01, elementId, elementName, 1e-6, explicitSemantic);
  }

  public finalize(
    metaBase: Omit<
      TessellationMeta,
      'triangleCount' | 'vertexCount' | 'elementRanges' | 'boundingBox'
    >
  ): TessellationResult {
    const finalIndices: number[] = [];
    const elementRanges: ElementTriangleRange[] = [];

    for (const [elementId, entry] of this.rangeMap.entries()) {
      if (entry.triangles.length === 0) continue;
      const startIndex = finalIndices.length;
      for (let i = 0; i < entry.triangles.length; i += 3) {
        finalIndices.push(
          entry.triangles[i],
          entry.triangles[i + 1],
          entry.triangles[i + 2]
        );
      }
      elementRanges.push({
        elementId,
        elementName: entry.elementName,
        startIndex,
        count: entry.triangles.length,
      });
    }

    if (this.ungroupedTriangles.length > 0) {
      for (let i = 0; i < this.ungroupedTriangles.length; i += 3) {
        finalIndices.push(
          this.ungroupedTriangles[i],
          this.ungroupedTriangles[i + 1],
          this.ungroupedTriangles[i + 2]
        );
      }
    }

    const posArr = new Float32Array(this.positions);
    const normArr = new Float32Array(this.normals);
    const uvArr = new Float32Array(this.uvs);
    const idxArr = new Uint32Array(finalIndices);

    const builtSemanticRanges = computeContiguousOrGroupedSemanticRanges(
      this.semanticMap,
      idxArr,
      this.operator
    );

    const includeUV = this.exportParams ? this.exportParams.includeUV !== false : true;
    const includeTangents = this.exportParams
      ? this.exportParams.includeTangents !== false
      : false;
    const includeAO = Boolean(this.exportParams?.includeAO);

    const uv1Arr = includeAO
      ? buildNonOverlappingUv1Atlas(
          posArr,
          uvArr,
          idxArr,
          builtSemanticRanges.length > 0 ? builtSemanticRanges : elementRanges
        )
      : undefined;
    const tanArr =
      includeTangents || this.exportParams
        ? computeGeometryTangents(posArr, normArr, uvArr, idxArr)
        : undefined;

    const hasBounds = Number.isFinite(this.min.x);
    return {
      positions: posArr,
      normals: normArr,
      ...(includeUV ? { uvs: uvArr } : {}),
      ...(uv1Arr ? { uv1s: uv1Arr } : {}),
      ...(tanArr ? { tangents: tanArr } : {}),
      indices: idxArr,
      edgePositions: new Float32Array(this.edgePositions),
      meta: {
        ...metaBase,
        triangleCount: Math.floor(idxArr.length / 3),
        vertexCount: Math.floor(posArr.length / 3),
        elementRanges,
        semanticRanges: builtSemanticRanges,
        uvStrategy: 'arc-length-parametric',
        texelDensityPxPerMeter: getTexelDensityPxPerMeter({
          exportParams: this.exportParams,
        }),
        uvReferenceTextureSizePx: UV_REFERENCE_TEXTURE_SIZE_PX,
        ...(this.exportParams
          ? {
              exportQuality: this.exportParams.exportQuality,
              deterministic: this.exportParams.deterministic,
            }
          : {}),
        boundingBox: hasBounds
          ? { min: { ...this.min }, max: { ...this.max } }
          : { min: v3(0, 0, 0), max: v3(0, 0, 0) },
      },
    };
  }
}

function computeContiguousOrGroupedSemanticRanges(
  semanticMap: Map<
    string,
    {
      semanticType: SemanticElementType;
      materialZone: MaterialZone;
      elementIds: Set<string>;
      triangles: Array<[number, number, number]>;
    }
  >,
  indices: Uint32Array,
  operator: TessellationMeta['operator']
): SemanticTriangleRange[] {
  const triToSem = new Map<
    string,
    { semanticType: SemanticElementType; materialZone: MaterialZone; elementIds: Set<string> }
  >();
  for (const [, sem] of semanticMap.entries()) {
    for (const [a, b, c] of sem.triangles) {
      triToSem.set(`${a},${b},${c}`, {
        semanticType: sem.semanticType,
        materialZone: sem.materialZone,
        elementIds: sem.elementIds,
      });
    }
  }

  const out: SemanticTriangleRange[] = [];
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const info = triToSem.get(`${indices[i]},${indices[i + 1]},${indices[i + 2]}`);
    const semanticType = info?.semanticType ?? 'profile_moldings';
    const materialZone = info?.materialZone ?? 'stone';
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.semanticType === semanticType &&
      prev.materialZone === materialZone &&
      prev.startIndex + prev.count === i
    ) {
      prev.count += 3;
    } else {
      out.push({
        semanticType,
        materialZone,
        tags: buildSemanticTags(semanticType, materialZone, operator),
        startIndex: i,
        count: 3,
        elementIds: info ? Array.from(info.elementIds) : [],
      });
    }
  }
  return out;
}

function buildAdaptiveLodWithBudget(
  options: TessellationOptions,
  estimateTriangles: (lod: LodConfig) => number
): { lod: LodConfig; downgraded: boolean } {
  if (options.exportParams && options.exportParams.mode === 'export') {
    return {
      lod: exportParamsToLodConfig(options.exportParams),
      downgraded: false,
    };
  }

  const baseLodLevel: LodLevel = options.lodLevel ?? 'mid';
  const base = getLodConfig(baseLodLevel, {
    mobileMode: options.mobileMode,
    economyMode: options.economyMode,
    targetSegmentPxOverride: options.targetSegmentPxOverride,
  });

  let est = estimateTriangles(base);
  if (est <= base.triangleBudget) {
    return { lod: base, downgraded: false };
  }

  let currentPx = base.targetSegmentPx;
  let current = base;
  for (let attempt = 0; attempt < 8; attempt++) {
    const ratio = Math.sqrt(est / Math.max(1, base.triangleBudget));
    currentPx = Math.max(currentPx + 2, currentPx * Math.max(1.25, ratio));
    current = {
      ...base,
      targetSegmentPx: currentPx,
      revolveSegments: Math.max(
        10,
        Math.round(base.revolveSegments / Math.max(1.2, ratio))
      ),
      loftStepsPerSpan: Math.max(
        3,
        Math.round(base.loftStepsPerSpan / Math.max(1.2, ratio))
      ),
      sweepPathSegmentsPerArc: Math.max(
        6,
        Math.round(base.sweepPathSegmentsPerArc / Math.max(1.2, ratio))
      ),
      splineSubdivisions: Math.max(
        6,
        Math.round(base.splineSubdivisions / Math.max(1.2, ratio))
      ),
    };
    est = estimateTriangles(current);
    if (est <= base.triangleBudget) break;
  }

  return { lod: current, downgraded: true };
}

function buildEmptyResult(
  operator: TessellationMeta['operator'],
  profile: Profile2D,
  lod: LodConfig,
  warnings: string[],
  options?: TessellationOptions
): TessellationResult {
  return {
    positions: new Float32Array(0),
    normals: new Float32Array(0),
    uvs: new Float32Array(0),
    uv1s: options?.exportParams?.includeAO ? new Float32Array(0) : undefined,
    tangents: options?.exportParams ? new Float32Array(0) : undefined,
    indices: new Uint32Array(0),
    edgePositions: new Float32Array(0),
    meta: {
      operator,
      triangleCount: 0,
      vertexCount: 0,
      lodLevel: lod.level,
      effectiveTargetSegmentPx: lod.targetSegmentPx,
      lodDowngraded: false,
      maxChordErrorMm: 0,
      hasApproxSplines: profile.hasApproxSplines,
      elementRanges: [],
      semanticRanges: [],
      uvStrategy: 'arc-length-parametric',
      texelDensityPxPerMeter: getTexelDensityPxPerMeter(options),
      uvReferenceTextureSizePx: UV_REFERENCE_TEXTURE_SIZE_PX,
      ...(options?.exportParams
        ? {
            exportQuality: options.exportParams.exportQuality,
            deterministic: options.exportParams.deterministic,
          }
        : {}),
      boundingBox: { min: v3(0, 0, 0), max: v3(0, 0, 0) },
      warnings,
    },
  };
}

/**
 * Extrudes a 2D profile along Z (+Z, -Z, or symmetric both).
 */
export function extrudeProfile(
  profile: Profile2D,
  params: ExtrudeParams
): TessellationResult {
  const pxPerMm = params.pxPerMm ?? 4;
  const uvScale = getUvScalePerMm(params);
  const depth = Math.max(0.1, Math.abs(params.depth_mm || 100));
  const dir = params.direction ?? 'positive';
  const zMin = dir === 'positive' ? 0 : dir === 'negative' ? -depth : -depth / 2;
  const zMax = dir === 'positive' ? depth : dir === 'negative' ? 0 : depth / 2;

  const { lod, downgraded } = buildAdaptiveLodWithBudget(params, (candidate) => {
    const s = buildSampledProfile(profile, pxPerMm, candidate, false);
    return s.vertices.length * 4;
  });

  const warnings = profile.validation.warnings.map((w) => w.message);
  if (!profile.validation.isValid) {
    return buildEmptyResult(
      'extrude',
      profile,
      lod,
      [...profile.validation.errors.map((e) => e.message), ...warnings],
      params
    );
  }

  const sampled = buildSampledProfile(profile, pxPerMm, lod, false);
  const mesh = new MeshAccumulator('extrude', params.exportParams);
  const yOffset = profile.bounds.minY;

  // Build side walls per segment for crisp crease normals & accurate element highlights
  const isClosed = profile.closed && sampled.closedLoop.length >= 3;
  const loopArea = isClosed ? signedArea2D(sampled.closedLoop) : -1;
  // Determine outward normal orientation: if loopArea > 0 (CCW), outward is right of (dx, dy) = (dy, -dx)
  const normalSign = loopArea >= 0 ? 1 : -1;

  const allSegs = [...profile.segments, ...profile.closingSegments];
  const creaseTable = buildSegmentCreaseTable(
    allSegs,
    yOffset,
    pxPerMm,
    lod,
    isClosed
  );

  const depthUv = depth * uvScale;
  const backWallOffsetV = depthUv + 0.05;
  let maxWallUMm = 0;

  for (const entry of creaseTable) {
    const { seg, pts, uMm, isCrease } = entry;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      const nx = (normalSign * dy) / len;
      const ny = (-normalSign * dx) / len;
      const n = v3(nx, ny, 0);

      const uA = (uMm[i] ?? 0) * uvScale;
      const uB = (uMm[i + 1] ?? uMm[i] ?? 0) * uvScale;
      if ((uMm[i + 1] ?? 0) > maxWallUMm) maxWallUMm = uMm[i + 1] ?? 0;

      const v00 = mesh.addVertex(v3(a.x, a.y, zMin), n, { u: uA, v: 0 });
      const v10 = mesh.addVertex(v3(b.x, b.y, zMin), n, { u: uB, v: 0 });
      const v11 = mesh.addVertex(v3(b.x, b.y, zMax), n, { u: uB, v: depthUv });
      const v01 = mesh.addVertex(v3(a.x, a.y, zMax), n, { u: uA, v: depthUv });

      if (normalSign >= 0) {
        mesh.addQuad(v00, v10, v11, v01, seg.elementId, seg.elementName);
      } else {
        mesh.addQuad(v00, v01, v11, v10, seg.elementId, seg.elementName);
      }

      if (!isClosed) {
        // Double-sided back wall when contour is open
        const nb = v3(-nx, -ny, 0);
        const b00 = mesh.addVertex(v3(a.x, a.y, zMin), nb, { u: uA, v: backWallOffsetV });
        const b10 = mesh.addVertex(v3(b.x, b.y, zMin), nb, { u: uB, v: backWallOffsetV });
        const b11 = mesh.addVertex(v3(b.x, b.y, zMax), nb, { u: uB, v: backWallOffsetV + depthUv });
        const b01 = mesh.addVertex(v3(a.x, a.y, zMax), nb, { u: uA, v: backWallOffsetV + depthUv });
        if (normalSign >= 0) {
          mesh.addQuad(b00, b01, b11, b10, seg.elementId, seg.elementName);
        } else {
          mesh.addQuad(b00, b10, b11, b01, seg.elementId, seg.elementName);
        }
      }

      // Front & back cap perimeter contours (sharp 90 deg corner between cap and wall)
      mesh.addEdge(v3(a.x, a.y, zMax), v3(b.x, b.y, zMax));
      mesh.addEdge(v3(a.x, a.y, zMin), v3(b.x, b.y, zMin));
    }

    // Longitudinal Z-edges only on element boundaries and sharp corners (skip curve approximations)
    for (let p = 0; p < pts.length; p++) {
      if (isCrease[p]) {
        mesh.addEdge(v3(pts[p].x, pts[p].y, zMin), v3(pts[p].x, pts[p].y, zMax));
      }
    }
  }

  // Front & back triangulated caps (placed in separate non-overlapping UV islands)
  if (isClosed) {
    const tri = triangulatePolygonStrict2D(sampled.closedLoop);
    if (tri.triangles.length >= 3) {
      let minCapX = Infinity;
      let maxCapX = -Infinity;
      let minCapY = Infinity;
      for (const p of tri.points) {
        if (p.x < minCapX) minCapX = p.x;
        if (p.x > maxCapX) maxCapX = p.x;
        if (p.y < minCapY) minCapY = p.y;
      }
      const capSpanU = Math.max(0.01, (maxCapX - minCapX) * uvScale);
      const frontCapOffsetU = maxWallUMm * uvScale + 0.05;
      const backCapOffsetU = frontCapOffsetU + capSpanU + 0.05;

      const frontNorm = v3(0, 0, 1);
      const backNorm = v3(0, 0, -1);
      const frontBase = tri.points.map((p) =>
        mesh.addVertex(v3(p.x, p.y, zMax), frontNorm, {
          u: frontCapOffsetU + (p.x - minCapX) * uvScale,
          v: (p.y - minCapY) * uvScale,
        })
      );
      const backBase = tri.points.map((p) =>
        mesh.addVertex(v3(p.x, p.y, zMin), backNorm, {
          u: backCapOffsetU + (maxCapX - p.x) * uvScale,
          v: (p.y - minCapY) * uvScale,
        })
      );
      for (let i = 0; i < tri.triangles.length; i += 3) {
        const i0 = tri.triangles[i];
        const i1 = tri.triangles[i + 1];
        const i2 = tri.triangles[i + 2];
        mesh.addTriangle(
          frontBase[i0],
          frontBase[i1],
          frontBase[i2],
          '__cap__',
          'Торцевая грань'
        );
        mesh.addTriangle(
          backBase[i0],
          backBase[i2],
          backBase[i1],
          '__cap__',
          'Торцевая грань'
        );
      }
    }
  }

  return mesh.finalize({
    operator: 'extrude',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: downgraded,
    maxChordErrorMm: sampled.maxChordErrorMm,
    hasApproxSplines: profile.hasApproxSplines,
    warnings,
  });
}

export function buildSweepPathPoints(
  spec: SweepPathSpec,
  lod: LodConfig,
  exportParams?: ExportTessellationParams
): Vec3[] {
  const forceHorizontal = Boolean(spec.horizontal);
  if (spec.curveSpec) {
    const chordErrMm = exportParams
      ? Math.max(0.02, exportParams.chordErrorMm ?? 0.08)
      : lod.level === 'near'
        ? 0.05
        : lod.level === 'mid'
          ? 0.1
          : 0.25;
    const minSegs = exportParams
      ? 64
      : Math.max(32, lod.sweepPathSegmentsPerArc * 3);
    const sampled = evaluateCompositionCurveSpecPoints(spec.curveSpec, {
      maxChordErrorMm: chordErrMm,
      minSegments: minSegs,
      maxSegments: exportParams ? 512 : 256,
    });
    const pts: Vec3[] = [];
    for (const raw of sampled) {
      const p: Vec3 = forceHorizontal ? { x: raw.x, y: 0, z: raw.z } : { ...raw };
      const prev = pts[pts.length - 1];
      if (!prev || v3Len(v3Sub(p, prev)) > 1e-4) {
        pts.push(p);
      }
    }
    if (spec.closed && pts.length >= 3 && v3Len(v3Sub(pts[0], pts[pts.length - 1])) > 0.05) {
      pts.push({ ...pts[0] });
    }
    if (pts.length >= 2) return pts;
  }

  if (spec.kind === 'custom' && spec.points && spec.points.length >= 2) {
    const pts: Vec3[] = [];
    for (const raw of spec.points) {
      const p: Vec3 = forceHorizontal ? { x: raw.x, y: 0, z: raw.z } : { ...raw };
      const prev = pts[pts.length - 1];
      if (!prev || v3Len(v3Sub(p, prev)) > 1e-4) {
        pts.push(p);
      }
    }
    if (pts.length < 2) return [v3(0, 0, 0), v3(0, 0, 100)];
    if (spec.closed && pts.length >= 3) {
      if (v3Len(v3Sub(pts[0], pts[pts.length - 1])) > 0.05) {
        pts.push({ ...pts[0] });
      }
    }
    return pts;
  }

  if (spec.kind === 'arc') {
    const radius = Math.max(5, Math.abs(spec.radius_mm ?? 180));
    const angleDeg = Math.max(5, Math.min(350, Math.abs(spec.angleDeg ?? 90)));
    const totalRad = (angleDeg * Math.PI) / 180;
    const steps = exportParams
      ? computeExportArcSegments(radius * totalRad, radius, totalRad, exportParams)
      : Math.max(8, Math.round((lod.sweepPathSegmentsPerArc * angleDeg) / 90));
    const pts: Vec3[] = [];
    for (let i = 0; i <= steps; i++) {
      const theta = (i / steps) * totalRad;
      // Tangent at theta=0 is (0, 0, +1), curving toward +X in horizontal XZ plane (y = 0)
      pts.push({
        x: radius * (1 - Math.cos(theta)),
        y: 0,
        z: radius * Math.sin(theta),
      });
    }
    return pts;
  }

  const len = Math.max(1, Math.abs(spec.length_mm ?? 220));
  if (spec.centered) {
    return [v3(0, 0, -len * 0.5), v3(0, 0, len * 0.5)];
  }
  return [v3(0, 0, 0), v3(0, 0, len)];
}

export interface SweepFrame {
  origin: Vec3;
  right: Vec3;
  up: Vec3;
  unitRight?: Vec3;
  unitUp?: Vec3;
  segRightOut?: Vec3;
  segUpOut?: Vec3;
  tangent: Vec3;
}

export function buildSweepFrames(
  pathPts: Vec3[],
  orient: 'tangent' | 'fixed'
): SweepFrame[] {
  if (pathPts.length < 2) {
    return [];
  }

  const segT: Vec3[] = [];
  for (let k = 0; k < pathPts.length - 1; k++) {
    segT.push(v3Norm(v3Sub(pathPts[k + 1], pathPts[k]), v3(0, 0, 1)));
  }

  const tangents: Vec3[] = [];
  for (let i = 0; i < pathPts.length; i++) {
    if (i === 0) {
      tangents.push(segT[0]);
    } else if (i === pathPts.length - 1) {
      tangents.push(segT[segT.length - 1]);
    } else {
      const sum = v3Add(segT[i - 1], segT[i]);
      tangents.push(v3Len(sum) > 1e-5 ? v3Norm(sum) : segT[i]);
    }
  }

  const frames: SweepFrame[] = [];
  if (orient === 'fixed') {
    const fixedRight = v3(1, 0, 0);
    const fixedUp = v3(0, 1, 0);
    for (let i = 0; i < pathPts.length; i++) {
      frames.push({
        origin: pathPts[i],
        right: fixedRight,
        up: fixedUp,
        unitRight: fixedRight,
        unitUp: fixedUp,
        segRightOut: i < pathPts.length - 1 ? fixedRight : undefined,
        segUpOut: i < pathPts.length - 1 ? fixedUp : undefined,
        tangent: tangents[i],
      });
    }
    return frames;
  }

  // Rotation-Minimizing Bishop Frame per path segment, starting with up=(0,1,0) orthogonal to segT[0]
  const segRight: Vec3[] = [];
  const segUp: Vec3[] = [];

  let up0 = v3(0, 1, 0);
  const t0 = segT[0];
  if (Math.abs(v3Dot(up0, t0)) > 0.96) {
    up0 = v3(0, 0, -1);
  }
  const r0 = v3Norm(v3Cross(up0, t0), v3(1, 0, 0));
  up0 = v3Norm(v3Cross(t0, r0), v3(0, 1, 0));
  segRight.push(r0);
  segUp.push(up0);

  for (let k = 1; k < segT.length; k++) {
    const prevT = segT[k - 1];
    const currT = segT[k];
    const rotAxis = v3Cross(prevT, currT);
    const sinA = v3Len(rotAxis);
    const cosA = Math.max(-1, Math.min(1, v3Dot(prevT, currT)));
    let rk = segRight[k - 1];
    let uk = segUp[k - 1];
    if (sinA > 1e-6) {
      const axisUnit = v3Scale(rotAxis, 1 / sinA);
      const angle = Math.atan2(sinA, cosA);
      rk = v3Norm(rotateVectorAroundAxis(rk, axisUnit, angle), rk);
      uk = v3Norm(rotateVectorAroundAxis(uk, axisUnit, angle), uk);
    } else if (cosA < -0.999) {
      rk = v3Scale(rk, -1);
    }
    segRight.push(rk);
    segUp.push(uk);
  }

  for (let i = 0; i < pathPts.length; i++) {
    if (i === 0) {
      frames.push({
        origin: pathPts[0],
        right: segRight[0],
        up: segUp[0],
        unitRight: segRight[0],
        unitUp: segUp[0],
        segRightOut: segRight[0],
        segUpOut: segUp[0],
        tangent: tangents[0],
      });
      continue;
    }

    if (i === pathPts.length - 1) {
      const last = segT.length - 1;
      frames.push({
        origin: pathPts[i],
        right: segRight[last],
        up: segUp[last],
        unitRight: segRight[last],
        unitUp: segUp[last],
        tangent: tangents[i],
      });
      continue;
    }

    const tPrev = segT[i - 1];
    const tNext = segT[i];
    const rIn = segRight[i - 1];
    const uIn = segUp[i - 1];
    const sum = v3Add(tPrev, tNext);

    if (v3Len(sum) <= 1e-5) {
      frames.push({
        origin: pathPts[i],
        right: rIn,
        up: uIn,
        unitRight: rIn,
        unitUp: uIn,
        segRightOut: segRight[i],
        segUpOut: segUp[i],
        tangent: tNext,
      });
      continue;
    }

    const miterNormal = v3Norm(sum);
    // Unit orthogonal frame aligned to bisector tangent (used for smooth arc normals)
    const halfAxis = v3Cross(tPrev, miterNormal);
    const sinHalf = v3Len(halfAxis);
    const cosHalf = Math.max(-1, Math.min(1, v3Dot(tPrev, miterNormal)));
    let unitR = rIn;
    let unitU = uIn;
    if (sinHalf > 1e-6) {
      const axisUnit = v3Scale(halfAxis, 1 / sinHalf);
      const halfAngle = Math.atan2(sinHalf, cosHalf);
      unitR = v3Norm(rotateVectorAroundAxis(rIn, axisUnit, halfAngle), rIn);
      unitU = v3Norm(rotateVectorAroundAxis(uIn, axisUnit, halfAngle), uIn);
    }

    // Project incoming (rIn, uIn) along tPrev onto miter plane (dot(X - G, miterNormal) = 0)
    // so every swept edge stays strictly parallel to its path segment (AB // FG, BD // GH)
    const denom = Math.max(0.12, v3Dot(tPrev, miterNormal));
    const miterRight = v3Sub(
      rIn,
      v3Scale(tPrev, v3Dot(rIn, miterNormal) / denom)
    );
    const miterUp = v3Sub(
      uIn,
      v3Scale(tPrev, v3Dot(uIn, miterNormal) / denom)
    );

    frames.push({
      origin: pathPts[i],
      right: miterRight,
      up: miterUp,
      unitRight: unitR,
      unitUp: unitU,
      segRightOut: segRight[i],
      segUpOut: segUp[i],
      tangent: miterNormal,
    });
  }

  return frames;
}

/**
 * Sweeps a 2D profile along a 3D line, arc, or custom polyline path.
 */
export function sweepProfile(
  profile: Profile2D,
  params: SweepParams
): TessellationResult {
  const pxPerMm = params.pxPerMm ?? 4;
  const uvScale = getUvScalePerMm(params);
  const orient = params.orient ?? 'tangent';

  const { lod, downgraded } = buildAdaptiveLodWithBudget(params, (candidate) => {
    const s = buildSampledProfile(profile, pxPerMm, candidate, false);
    const pathPts = buildSweepPathPoints(params.path, candidate, params.exportParams);
    return s.vertices.length * pathPts.length * 2;
  });

  const warnings = profile.validation.warnings.map((w) => w.message);
  if (!profile.validation.isValid) {
    return buildEmptyResult(
      'sweep',
      profile,
      lod,
      [...profile.validation.errors.map((e) => e.message), ...warnings],
      params
    );
  }

  const pathPts = buildSweepPathPoints(params.path, lod, params.exportParams);
  if (
    params.path.kind === 'arc' &&
    orient === 'tangent' &&
    Math.abs(params.path.radius_mm ?? 180) <= profile.bounds.maxX
  ) {
    warnings.push(
      'Радиус дуги протяжки меньше или равен ширине профиля — возможно внутреннее сжатие складок.'
    );
  }

  const sampled = buildSampledProfile(profile, pxPerMm, lod, false);
  const yOffset = profile.bounds.minY;
  const isClosed = profile.closed && sampled.closedLoop.length >= 3;
  const allSegs = [...profile.segments, ...profile.closingSegments];
  const creaseTable = buildSegmentCreaseTable(
    allSegs,
    yOffset,
    pxPerMm,
    lod,
    isClosed
  );

  // Analytical path arc-length cumulative array (mm)
  const pathCumMm: number[] = [0];
  if (params.path.kind === 'arc' && pathPts.length >= 2) {
    const radius = Math.max(5, Math.abs(params.path.radius_mm ?? 180));
    const angleDeg = Math.max(5, Math.min(350, Math.abs(params.path.angleDeg ?? 90)));
    const totalArcMm = radius * ((angleDeg * Math.PI) / 180);
    const steps = pathPts.length - 1;
    for (let i = 1; i <= steps; i++) {
      pathCumMm.push((i / steps) * totalArcMm);
    }
  } else {
    for (let i = 1; i < pathPts.length; i++) {
      pathCumMm.push(pathCumMm[i - 1] + v3Len(v3Sub(pathPts[i], pathPts[i - 1])));
    }
  }

  const frames = buildSweepFrames(pathPts, orient);
  const mesh = new MeshAccumulator('sweep', params.exportParams);
  const loopArea = isClosed ? signedArea2D(sampled.closedLoop) : -1;
  const normalSign = loopArea >= 0 ? 1 : -1;

  const anchorXShift =
    params.alignPathToAnchor && profile.anchorPointMm
      ? profile.anchorPointMm.x
      : 0;
  const anchorYShift =
    params.alignPathToAnchor && profile.anchorPointMm
      ? profile.anchorPointMm.y - yOffset
      : 0;
  const profOffX = Number.isFinite(params.profileOffsetXMm)
    ? (params.profileOffsetXMm as number)
    : 0;
  const profOffY = Number.isFinite(params.profileOffsetYMm)
    ? (params.profileOffsetYMm as number)
    : 0;
  const profRad =
    ((Number.isFinite(params.profileAngleDeg)
      ? (params.profileAngleDeg as number)
      : 0) *
      Math.PI) /
    180;
  const cosP = Math.cos(profRad);
  const sinP = Math.sin(profRad);

  const mapPoint = (frame: SweepFrame, px: number, py: number): Vec3 => {
    const rawX = px - anchorXShift;
    const rawY = py - anchorYShift;
    const lx = rawX * cosP - rawY * sinP + profOffX;
    const ly = rawX * sinP + rawY * cosP + profOffY;
    return {
      x: frame.origin.x + frame.right.x * lx + frame.up.x * ly,
      y: frame.origin.y + frame.right.y * lx + frame.up.y * ly,
      z: frame.origin.z + frame.right.z * lx + frame.up.z * ly,
    };
  };

  const mapUnitNormal = (
    rightVec: Vec3,
    upVec: Vec3,
    nx: number,
    ny: number
  ): Vec3 => {
    const rnx = nx * cosP - ny * sinP;
    const rny = nx * sinP + ny * cosP;
    return v3Norm({
      x: rightVec.x * rnx + upVec.x * rny,
      y: rightVec.y * rnx + upVec.y * rny,
      z: rightVec.z * rnx + upVec.z * rny,
    });
  };

  const frameIsCrease = frames.map((_, fIdx) => {
    if (fIdx === 0 || fIdx === frames.length - 1) return true;
    if (params.path.kind === 'arc' || Boolean(params.path.curveSpec)) return false;
    const tPrev = v3Norm(v3Sub(pathPts[fIdx], pathPts[fIdx - 1]));
    const tNext = v3Norm(v3Sub(pathPts[fIdx + 1], pathPts[fIdx]));
    return v3Dot(tPrev, tNext) < 0.978;
  });

  let maxWallUMm = 0;
  const totalPathUv = (pathCumMm[pathCumMm.length - 1] ?? 0) * uvScale;
  const backWallOffsetV = totalPathUv + 0.05;

  for (const entry of creaseTable) {
    const { seg, pts, uMm, isCrease } = entry;
    for (let p = 0; p < pts.length - 1; p++) {
      const a = pts[p];
      const b = pts[p + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      const nx = (normalSign * dy) / len;
      const ny = (-normalSign * dx) / len;

      const uA = (uMm[p] ?? 0) * uvScale;
      const uB = (uMm[p + 1] ?? uMm[p] ?? 0) * uvScale;
      if ((uMm[p + 1] ?? 0) > maxWallUMm) maxWallUMm = uMm[p + 1] ?? 0;

      for (let f = 0; f < frames.length - 1; f++) {
        const f0 = frames[f];
        const f1 = frames[f + 1];
        const segR = f0.segRightOut ?? f0.unitRight ?? f0.right;
        const segU = f0.segUpOut ?? f0.unitUp ?? f0.up;
        const segNorm = mapUnitNormal(segR, segU, nx, ny);
        const n0 = frameIsCrease[f]
          ? segNorm
          : mapUnitNormal(
              f0.unitRight ?? f0.right,
              f0.unitUp ?? f0.up,
              nx,
              ny
            );
        const n1 = frameIsCrease[f + 1]
          ? segNorm
          : mapUnitNormal(
              f1.unitRight ?? f1.right,
              f1.unitUp ?? f1.up,
              nx,
              ny
            );

        const v0 = (pathCumMm[f] ?? 0) * uvScale;
        const v1 = (pathCumMm[f + 1] ?? 0) * uvScale;

        const v00 = mesh.addVertex(mapPoint(f0, a.x, a.y), n0, { u: uA, v: v0 });
        const v10 = mesh.addVertex(mapPoint(f0, b.x, b.y), n0, { u: uB, v: v0 });
        const v11 = mesh.addVertex(mapPoint(f1, b.x, b.y), n1, { u: uB, v: v1 });
        const v01 = mesh.addVertex(mapPoint(f1, a.x, a.y), n1, { u: uA, v: v1 });

        if (normalSign >= 0) {
          mesh.addQuad(v00, v10, v11, v01, seg.elementId, seg.elementName);
        } else {
          mesh.addQuad(v00, v01, v11, v10, seg.elementId, seg.elementName);
        }

        if (!isClosed) {
          const b00 = mesh.addVertex(mapPoint(f0, a.x, a.y), v3Scale(n0, -1), {
            u: uA,
            v: backWallOffsetV + v0,
          });
          const b10 = mesh.addVertex(mapPoint(f0, b.x, b.y), v3Scale(n0, -1), {
            u: uB,
            v: backWallOffsetV + v0,
          });
          const b11 = mesh.addVertex(mapPoint(f1, b.x, b.y), v3Scale(n1, -1), {
            u: uB,
            v: backWallOffsetV + v1,
          });
          const b01 = mesh.addVertex(mapPoint(f1, a.x, a.y), v3Scale(n1, -1), {
            u: uA,
            v: backWallOffsetV + v1,
          });
          if (normalSign >= 0) {
            mesh.addQuad(b00, b01, b11, b10, seg.elementId, seg.elementName);
          } else {
            mesh.addQuad(b00, b10, b11, b01, seg.elementId, seg.elementName);
          }
        }
      }
    }

    // Cross-section contours only at cap frames or sharp path corners (skip arc curve steps)
    for (let f = 0; f < frames.length; f++) {
      if (!frameIsCrease[f]) continue;
      for (let p = 0; p < pts.length - 1; p++) {
        mesh.addEdge(
          mapPoint(frames[f], pts[p].x, pts[p].y),
          mapPoint(frames[f], pts[p + 1].x, pts[p + 1].y)
        );
      }
    }

    // Longitudinal rail edges only at element boundaries and sharp profile corners
    for (let p = 0; p < pts.length; p++) {
      if (!isCrease[p]) continue;
      for (let f = 0; f < frames.length - 1; f++) {
        mesh.addEdge(
          mapPoint(frames[f], pts[p].x, pts[p].y),
          mapPoint(frames[f + 1], pts[p].x, pts[p].y)
        );
      }
    }
  }

  const isPathClosed =
    Boolean(params.path.closed) &&
    pathPts.length >= 4 &&
    v3Len(v3Sub(pathPts[0], pathPts[pathPts.length - 1])) < 0.1;

  if (isClosed && !isPathClosed) {
    const tri = triangulatePolygonStrict2D(sampled.closedLoop);
    if (tri.triangles.length >= 3) {
      const fStart = frames[0];
      const fEnd = frames[frames.length - 1];
      const startNorm = v3Scale(fStart.tangent, -1);
      const endNorm = fEnd.tangent;

      let minCapX = Infinity;
      let maxCapX = -Infinity;
      let minCapY = Infinity;
      for (const pt of tri.points) {
        if (pt.x < minCapX) minCapX = pt.x;
        if (pt.x > maxCapX) maxCapX = pt.x;
        if (pt.y < minCapY) minCapY = pt.y;
      }
      const capSpanU = Math.max(0.01, (maxCapX - minCapX) * uvScale);
      const startCapOffsetU = maxWallUMm * uvScale + 0.05;
      const endCapOffsetU = startCapOffsetU + capSpanU + 0.05;

      const startIdx = tri.points.map((pt) =>
        mesh.addVertex(mapPoint(fStart, pt.x, pt.y), startNorm, {
          u: startCapOffsetU + (maxCapX - pt.x) * uvScale,
          v: (pt.y - minCapY) * uvScale,
        })
      );
      const endIdx = tri.points.map((pt) =>
        mesh.addVertex(mapPoint(fEnd, pt.x, pt.y), endNorm, {
          u: endCapOffsetU + (pt.x - minCapX) * uvScale,
          v: (pt.y - minCapY) * uvScale,
        })
      );

      for (let i = 0; i < tri.triangles.length; i += 3) {
        const i0 = tri.triangles[i];
        const i1 = tri.triangles[i + 1];
        const i2 = tri.triangles[i + 2];
        mesh.addTriangle(
          endIdx[i0],
          endIdx[i1],
          endIdx[i2],
          '__cap__',
          'Торцевая грань'
        );
        mesh.addTriangle(
          startIdx[i0],
          startIdx[i2],
          startIdx[i1],
          '__cap__',
          'Торцевая грань'
        );
      }
    }
  }

  return mesh.finalize({
    operator: 'sweep',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: downgraded,
    maxChordErrorMm: sampled.maxChordErrorMm,
    hasApproxSplines: profile.hasApproxSplines,
    warnings,
  });
}

/**
 * Sweeps multiple independent 3D paths, each with its own profile and local
 * cross-section transform (offsetX, offsetY, rotation angle), merging them
 * into a single renderable TessellationResult while preserving per-path
 * element ranges (`path::<pathId>::<elementId>`) for interactive selection.
 */
export function multiSweepProfiles(
  items: MultiSweepPathItem[],
  params: MultiSweepParams = {}
): TessellationResult {
  const lodCfg =
    params.exportParams && params.exportParams.mode === 'export'
      ? exportParamsToLodConfig(params.exportParams)
      : getLodConfig(params.lodLevel ?? 'mid', {
          mobileMode: params.mobileMode,
          economyMode: params.economyMode,
          targetSegmentPxOverride: params.targetSegmentPxOverride,
        });
  const parts: TessellationResult[] = [];
  const warnings: string[] = [];
  let anyApprox = false;
  let anyDowngraded = false;

  for (const item of items) {
    if (!item.points || item.points.length < 2) continue;
    if (!item.profile.validation.isValid) {
      warnings.push(
        `Путь «${item.name}»: профиль «${item.profile.name}» содержит ошибки и пропущен.`
      );
      continue;
    }
    const swept = sweepProfile(item.profile, {
      ...params,
      path: {
        kind: 'custom',
        points: item.points,
        curveSpec: item.curveSpec,
        closed: item.closed,
      },
      orient: item.orient ?? params.orient ?? 'tangent',
      alignPathToAnchor: item.alignPathToAnchor ?? params.alignPathToAnchor ?? false,
      profileOffsetXMm: item.offsetXMm ?? 0,
      profileOffsetYMm: item.offsetYMm ?? 0,
      profileAngleDeg: item.angleDeg ?? 0,
    });
    if (swept.indices.length === 0) continue;

    anyApprox = anyApprox || swept.meta.hasApproxSplines;
    anyDowngraded = anyDowngraded || swept.meta.lodDowngraded;
    const taggedRanges = swept.meta.elementRanges.map((r) => ({
      ...r,
      elementId: `path::${item.id}::${r.elementId}`,
      elementName: `${item.name} · ${r.elementName}`,
    }));
    parts.push({
      ...swept,
      meta: {
        ...swept.meta,
        elementRanges: taggedRanges,
      },
    });
  }

  if (parts.length === 0) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      indices: new Uint32Array(0),
      edgePositions: new Float32Array(0),
      meta: {
        operator: 'sweep',
        lodLevel: lodCfg.level,
        effectiveTargetSegmentPx: lodCfg.targetSegmentPx,
        lodDowngraded: false,
        vertexCount: 0,
        triangleCount: 0,
        boundingBox: { min: v3(0, 0, 0), max: v3(0, 0, 0) },
        maxChordErrorMm: 0,
        hasApproxSplines: false,
        warnings: warnings.length > 0 ? warnings : ['Нет активных путей для протяжки.'],
        elementRanges: [],
      },
    };
  }

  return mergeTessellationResults(parts, {
    operator: 'sweep',
    lodLevel: lodCfg.level,
    effectiveTargetSegmentPx: lodCfg.targetSegmentPx,
    lodDowngraded: anyDowngraded,
    hasApproxSplines: anyApprox,
    warnings,
    exportParams: params.exportParams,
  });
}

/**
 * Revolves a 2D profile around an arbitrary 3D axis (default Y axis through origin).
 * At angleDeg = 360 and closed = true, builds a watertight closed manifold without boundary edges.
 */
export function revolveProfile(
  profile: Profile2D,
  params: RevolveParams
): TessellationResult {
  const pxPerMm = params.pxPerMm ?? 4;
  const uvScale = getUvScalePerMm(params);
  const angleDeg = Math.max(1, Math.min(360, params.angleDeg || 360));
  const isFullCircle = angleDeg >= 359.999;
  const closed = params.closed ?? true;
  const axisOrigin = params.axisOrigin ?? v3(0, 0, 0);
  const axisDir = v3Norm(params.axisDirection ?? v3(0, 1, 0), v3(0, 1, 0));
  const totalRad = (angleDeg * Math.PI) / 180;
  const maxRadiusMm = Math.max(
    10,
    Math.abs(profile.bounds.maxX - axisOrigin.x),
    Math.abs(profile.bounds.minX - axisOrigin.x)
  );

  const computeRadialSteps = (candidate: LodConfig): number => {
    if (candidate.deterministicExport && params.exportParams) {
      return Math.max(
        6,
        computeExportArcSegments(
          maxRadiusMm * totalRad,
          maxRadiusMm,
          totalRad,
          params.exportParams
        )
      );
    }
    return Math.max(6, Math.round((candidate.revolveSegments * angleDeg) / 360));
  };

  const { lod, downgraded } = buildAdaptiveLodWithBudget(params, (candidate) => {
    const s = buildSampledProfile(profile, pxPerMm, candidate, closed);
    const radSteps = computeRadialSteps(candidate);
    return s.vertices.length * radSteps * 2;
  });

  const warnings = profile.validation.warnings.map((w) => w.message);
  if (!profile.validation.isValid) {
    return buildEmptyResult(
      'revolve',
      profile,
      lod,
      [...profile.validation.errors.map((e) => e.message), ...warnings],
      params
    );
  }

  const radialSteps = computeRadialSteps(lod);
  // Use negative rotation angle around +Y so (x, y, 0) sweeps toward -Z with outward normal
  const signAngle = -1;

  // For full 360 closed manifold, ensure loop closes cleanly to axis
  const sampled = buildSampledProfile(
    profile,
    pxPerMm,
    lod,
    isFullCircle && closed
  );
  const revolveChordErr = computeMaxChordError(maxRadiusMm, totalRad / radialSteps);
  const maxChordErrorMm = Math.max(sampled.maxChordErrorMm, revolveChordErr);
  const mesh = new MeshAccumulator('revolve', params.exportParams);
  const yOffset = profile.bounds.minY;

  const isClosedPoly =
    (profile.closed || (isFullCircle && closed)) && sampled.closedLoop.length >= 3;
  const loopArea = isClosedPoly ? signedArea2D(sampled.closedLoop) : -1;
  const normalSign = loopArea >= 0 ? 1 : -1;

  // Build revolved side walls for each segment; seam ring (r === radialSteps) reuses exact r=0 pos for zero boundary edges
  const allRevolveSegs: ProfileSegment2D[] = [...profile.segments];
  if (profile.closingSegments.length > 0) {
    allRevolveSegs.push(...profile.closingSegments);
  } else if (isFullCircle && closed && profile.segments.length > 0) {
    const first = profile.segments[0];
    const last = profile.segments[profile.segments.length - 1];
    const endPt = { x: last.end.x, y: last.end.y };
    const startPt = { x: first.start.x, y: first.start.y };
    const axisBottom = { x: axisOrigin.x, y: endPt.y };
    const axisTop = { x: axisOrigin.x, y: startPt.y };
    allRevolveSegs.push(
      {
        kind: 'line',
        isApprox: false,
        start: endPt,
        end: axisBottom,
        elementId: '__closing__',
        elementName: 'Нижний торец',
      },
      {
        kind: 'line',
        isApprox: false,
        start: axisBottom,
        end: axisTop,
        elementId: '__closing__',
        elementName: 'Ось вращения',
      },
      {
        kind: 'line',
        isApprox: false,
        start: axisTop,
        end: startPt,
        elementId: '__closing__',
        elementName: 'Верхний торец',
      }
    );
  }

  const creaseTable = buildSegmentCreaseTable(
    allRevolveSegs,
    yOffset,
    pxPerMm,
    lod,
    isClosedPoly
  );

  let maxWallUMm = 0;

  for (const entry of creaseTable) {
    const { seg, pts, uMm, isCrease } = entry;

    for (let p = 0; p < pts.length - 1; p++) {
      const a = pts[p];
      const b = pts[p + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;

      const uA = (uMm[p] ?? 0) * uvScale;
      const uB = (uMm[p + 1] ?? uMm[p] ?? 0) * uvScale;
      if ((uMm[p + 1] ?? 0) > maxWallUMm) maxWallUMm = uMm[p + 1] ?? 0;

      const nx0 = (normalSign * dy) / len;
      const ny0 = (-normalSign * dx) / len;
      const baseNormal = v3(nx0, ny0, 0);

      const distA = v3Len(
        v3Cross(v3Sub(v3(a.x, a.y, 0), axisOrigin), axisDir)
      );
      const distB = v3Len(
        v3Cross(v3Sub(v3(b.x, b.y, 0), axisOrigin), axisDir)
      );
      const aOnAxis = distA < 1e-4;
      const bOnAxis = distB < 1e-4;
      if (aOnAxis && bOnAxis) {
        continue;
      }

      const ringCount = radialSteps + 1;
      const ringA: number[] = [];
      const ringB: number[] = [];

      const basePosA = v3(a.x, a.y, 0);
      const basePosB = v3(b.x, b.y, 0);

      for (let r = 0; r < ringCount; r++) {
        const theta = (r / radialSteps) * totalRad;
        const seamExactZero = isFullCircle && r === radialSteps;
        const phi = signAngle * (seamExactZero ? 0 : theta);
        const rotN = rotateVectorAroundAxis(baseNormal, axisDir, phi);

        if (!aOnAxis) {
          const pA = rotatePointAroundAxis(basePosA, axisOrigin, axisDir, phi);
          ringA.push(mesh.addVertex(pA, rotN, { u: uA, v: distA * theta * uvScale }));
        }
        if (!bOnAxis) {
          const pB = rotatePointAroundAxis(basePosB, axisOrigin, axisDir, phi);
          ringB.push(mesh.addVertex(pB, rotN, { u: uB, v: distB * theta * uvScale }));
        }
      }

      for (let r = 0; r < radialSteps; r++) {
        const thetaMid = ((r + 0.5) / radialSteps) * totalRad;
        const nextR = r + 1;

        if (aOnAxis) {
          const poleA = mesh.addVertex(basePosA, baseNormal, {
            u: uA,
            v: distB * thetaMid * uvScale,
          });
          const b0 = ringB[r];
          const b1 = ringB[nextR];
          if (normalSign >= 0) {
            mesh.addTriangle(poleA, b0, b1, seg.elementId, seg.elementName);
          } else {
            mesh.addTriangle(poleA, b1, b0, seg.elementId, seg.elementName);
          }
        } else if (bOnAxis) {
          const poleB = mesh.addVertex(basePosB, baseNormal, {
            u: uB,
            v: distA * thetaMid * uvScale,
          });
          const a0 = ringA[r];
          const a1 = ringA[nextR];
          if (normalSign >= 0) {
            mesh.addTriangle(a0, poleB, a1, seg.elementId, seg.elementName);
          } else {
            mesh.addTriangle(a0, a1, poleB, seg.elementId, seg.elementName);
          }
        } else {
          const a0 = ringA[r];
          const b0 = ringB[r];
          const b1 = ringB[nextR];
          const a1 = ringA[nextR];
          if (normalSign >= 0) {
            mesh.addQuad(a0, b0, b1, a1, seg.elementId, seg.elementName);
          } else {
            mesh.addQuad(a0, a1, b1, b0, seg.elementId, seg.elementName);
          }
        }
      }

      if (!isFullCircle) {
        mesh.addEdge(basePosA, basePosB);
        const endPhi = signAngle * totalRad;
        mesh.addEdge(
          rotatePointAroundAxis(basePosA, axisOrigin, axisDir, endPhi),
          rotatePointAroundAxis(basePosB, axisOrigin, axisDir, endPhi)
        );
      }
    }

    for (let p = 0; p < pts.length; p++) {
      if (!isCrease[p]) continue;
      const pt = pts[p];
      const dist = v3Len(
        v3Cross(v3Sub(v3(pt.x, pt.y, 0), axisOrigin), axisDir)
      );
      if (dist < 1e-4) continue;
      for (let r = 0; r < radialSteps; r++) {
        const phi0 = signAngle * ((r / radialSteps) * totalRad);
        const phi1 = signAngle * (((r + 1) / radialSteps) * totalRad);
        mesh.addEdge(
          rotatePointAroundAxis(v3(pt.x, pt.y, 0), axisOrigin, axisDir, phi0),
          rotatePointAroundAxis(v3(pt.x, pt.y, 0), axisOrigin, axisDir, phi1)
        );
      }
    }
  }

  // Open angle end caps (< 360 deg)
  if (!isFullCircle && closed && sampled.closedLoop.length >= 3) {
    const tri = triangulatePolygon2D(sampled.closedLoop);
    if (tri.triangles.length >= 3) {
      const startCapNorm = v3(0, 0, 1);
      const endPhi = signAngle * totalRad;
      const endCapNorm = rotateVectorAroundAxis(v3(0, 0, -1), axisDir, endPhi);

      let minCapX = Infinity;
      let maxCapX = -Infinity;
      let minCapY = Infinity;
      for (const pt of tri.points) {
        if (pt.x < minCapX) minCapX = pt.x;
        if (pt.x > maxCapX) maxCapX = pt.x;
        if (pt.y < minCapY) minCapY = pt.y;
      }
      const capSpanU = Math.max(0.01, (maxCapX - minCapX) * uvScale);
      const startCapOffsetU = maxWallUMm * uvScale + 0.05;
      const endCapOffsetU = startCapOffsetU + capSpanU + 0.05;

      const startIdx = tri.points.map((pt) =>
        mesh.addVertex(v3(pt.x, pt.y, 0), startCapNorm, {
          u: startCapOffsetU + (maxCapX - pt.x) * uvScale,
          v: (pt.y - minCapY) * uvScale,
        })
      );
      const endIdx = tri.points.map((pt) =>
        mesh.addVertex(
          rotatePointAroundAxis(v3(pt.x, pt.y, 0), axisOrigin, axisDir, endPhi),
          endCapNorm,
          {
            u: endCapOffsetU + (pt.x - minCapX) * uvScale,
            v: (pt.y - minCapY) * uvScale,
          }
        )
      );

      for (let i = 0; i < tri.triangles.length; i += 3) {
        const i0 = tri.triangles[i];
        const i1 = tri.triangles[i + 1];
        const i2 = tri.triangles[i + 2];
        mesh.addTriangle(
          startIdx[i0],
          startIdx[i1],
          startIdx[i2],
          '__cap__',
          'Торцевой разрез'
        );
        mesh.addTriangle(
          endIdx[i0],
          endIdx[i2],
          endIdx[i1],
          '__cap__',
          'Торцевой разрез'
        );
      }
    }
  }

  return mesh.finalize({
    operator: 'revolve',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: downgraded,
    maxChordErrorMm,
    hasApproxSplines: profile.hasApproxSplines,
    warnings,
  });
}

function resampleClosedPolygonUniform(
  pts: SampledPolylineVertex[],
  targetCount: number
): SampledPolylineVertex[] {
  if (pts.length === 0) return [];
  if (pts.length === 1) {
    return Array.from({ length: targetCount }, () => ({ ...pts[0] }));
  }

  // Compute cumulative perimeter distances around loop
  const cumDist: number[] = [0];
  let totalLen = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    totalLen += Math.hypot(b.x - a.x, b.y - a.y);
    cumDist.push(totalLen);
  }
  if (totalLen < 1e-6) {
    return Array.from({ length: targetCount }, () => ({ ...pts[0] }));
  }

  const out: SampledPolylineVertex[] = [];
  let segIdx = 0;
  for (let k = 0; k < targetCount; k++) {
    const d = (k / targetCount) * totalLen;
    while (segIdx < pts.length - 1 && cumDist[segIdx + 1] < d) {
      segIdx++;
    }
    const segStart = cumDist[segIdx];
    const segEnd = cumDist[segIdx + 1];
    const segLen = Math.max(1e-8, segEnd - segStart);
    const t = Math.max(0, Math.min(1, (d - segStart) / segLen));
    const a = pts[segIdx];
    const b = pts[(segIdx + 1) % pts.length];
    out.push({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      uMm: d,
      elementId: a.elementId,
      elementName: a.elementName,
      smoothWithNext: true,
      isClosing: a.isClosing,
    });
  }
  return out;
}

function catmullRom1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Lofts between 2 or more 2D profiles along Z (e.g. раскреповки) or Y (e.g. entasis stations).
 */
export function loftProfiles(
  rawProfiles: Profile2D[],
  params: LoftParams
): TessellationResult {
  const pxPerMm = params.pxPerMm ?? 4;
  const uvScale = getUvScalePerMm(params);
  const closed = Boolean(params.closed);
  const smooth = Boolean(params.smooth);
  const axis = params.axis ?? 'z';
  const spanMm = Math.max(1, Math.abs(params.span_mm ?? 260));

  const validProfiles = rawProfiles.filter((p) => p.segments.length > 0);
  const fallbackProfile = rawProfiles[0];
  const baseProfile = validProfiles[0] ?? fallbackProfile;

  const { lod, downgraded } = buildAdaptiveLodWithBudget(params, (candidate) => {
    const stations =
      Math.max(2, validProfiles.length) * (smooth ? candidate.loftStepsPerSpan : 1);
    const ringPts = validProfiles.reduce(
      (acc, pr) =>
        Math.max(acc, buildSampledProfile(pr, pxPerMm, candidate, true).vertices.length),
      16
    );
    return stations * ringPts * 2;
  });

  if (!baseProfile || validProfiles.length === 0) {
    return buildEmptyResult(
      'loft',
      baseProfile,
      lod,
      ['Для лофта необходим хотя бы один непустой профиль.'],
      params
    );
  }

  const warnings: string[] = [];
  for (const p of validProfiles) {
    if (!p.validation.isValid) {
      return buildEmptyResult(
        'loft',
        p,
        lod,
        [...p.validation.errors.map((e) => e.message)],
        params
      );
    }
    for (const w of p.validation.warnings) {
      if (!warnings.includes(w.message)) warnings.push(w.message);
    }
  }

  const profiles =
    validProfiles.length >= 2 ? validProfiles : [validProfiles[0], validProfiles[0]];

  const sampledList = profiles.map((p) =>
    buildSampledProfile(p, pxPerMm, lod, true)
  );
  const maxChordErrorMm = sampledList.reduce(
    (m, s) => Math.max(m, s.maxChordErrorMm),
    0
  );
  const hasApproxSplines = profiles.some((p) => p.hasApproxSplines);
  const targetRingCount = Math.max(
    12,
    ...sampledList.map((s) => s.vertices.length)
  );

  const stationRings = sampledList.map((s) =>
    resampleClosedPolygonUniform(s.vertices, targetRingCount)
  );

  // Assign station coordinates along axis
  const keyCoords: Vec3[][] = stationRings.map((ring, idx) => {
    const u = profiles.length > 1 ? idx / (profiles.length - 1) : 0;
    const offset = u * spanMm;
    return ring.map((pt) =>
      axis === 'y' ? v3(pt.x, offset, pt.y) : v3(pt.x, pt.y, offset)
    );
  });

  // Interpolate intermediate stations if smooth (Catmull-Rom)
  const interpolatedRings: Vec3[][] = [];
  if (smooth && keyCoords.length >= 2) {
    const stepsPerSpan = Math.max(3, lod.loftStepsPerSpan);
    const nKey = keyCoords.length;
    for (let s = 0; s < nKey - 1; s++) {
      const r0 = keyCoords[closed ? (s - 1 + nKey) % nKey : Math.max(0, s - 1)];
      const r1 = keyCoords[s];
      const r2 = keyCoords[s + 1];
      const r3 = keyCoords[closed ? (s + 2) % nKey : Math.min(nKey - 1, s + 2)];
      for (let step = 0; step < stepsPerSpan; step++) {
        const t = step / stepsPerSpan;
        interpolatedRings.push(
          r1.map((_, vi) => ({
            x: catmullRom1D(r0[vi].x, r1[vi].x, r2[vi].x, r3[vi].x, t),
            y: catmullRom1D(r0[vi].y, r1[vi].y, r2[vi].y, r3[vi].y, t),
            z: catmullRom1D(r0[vi].z, r1[vi].z, r2[vi].z, r3[vi].z, t),
          }))
        );
      }
    }
    interpolatedRings.push(keyCoords[nKey - 1]);
  } else {
    for (const ring of keyCoords) {
      interpolatedRings.push(ring);
    }
  }

  const mesh = new MeshAccumulator('loft', params.exportParams);
  const baseMetaRing = stationRings[0];
  const ringCount = interpolatedRings.length;
  const spanLoopCount = closed && ringCount >= 3 ? ringCount : ringCount - 1;

  // Cumulative axial distance per station & perimeter U per ring segment
  const stationAxialMm: number[] = [0];
  for (let s = 0; s < spanLoopCount; s++) {
    const rA = interpolatedRings[s];
    const rB = interpolatedRings[(s + 1) % ringCount];
    let avgDist = 0;
    for (let i = 0; i < rA.length; i++) {
      avgDist += v3Len(v3Sub(rB[i], rA[i]));
    }
    stationAxialMm.push(
      stationAxialMm[s] + avgDist / Math.max(1, rA.length)
    );
  }

  const area2D = signedArea2D(
    baseMetaRing.map((v) => ({ x: v.x, y: v.y }))
  );
  const normalSign = (area2D >= 0 ? 1 : -1) * (axis === 'y' ? -1 : 1);

  const baseRing3D = interpolatedRings[0];
  const isSharpLoftCorner = new Array<boolean>(targetRingCount).fill(false);
  const ringPerimMm: number[] = [0];
  if (baseRing3D && targetRingCount >= 3) {
    for (let i = 0; i < targetRingCount; i++) {
      const nextI = (i + 1) % targetRingCount;
      ringPerimMm.push(
        ringPerimMm[i] + v3Len(v3Sub(baseRing3D[nextI], baseRing3D[i]))
      );
      const prevI = (i - 1 + targetRingCount) % targetRingCount;
      const tPrev = v3Norm(v3Sub(baseRing3D[i], baseRing3D[prevI]), v3(0, 0, 0));
      const tNext = v3Norm(v3Sub(baseRing3D[nextI], baseRing3D[i]), v3(0, 0, 0));
      if (v3Dot(tPrev, tNext) < 0.978) {
        isSharpLoftCorner[i] = true;
      }
    }
  }
  const maxPerimUv = (ringPerimMm[ringPerimMm.length - 1] ?? 0) * uvScale;

  for (let s = 0; s < spanLoopCount; s++) {
    const rA = interpolatedRings[s];
    const rB = interpolatedRings[(s + 1) % ringCount];
    const emitStationRing =
      (!closed && s === 0) || (!smooth && s > 0 && s < ringCount - 1);
    const v0 = (stationAxialMm[s] ?? 0) * uvScale;
    const v1 = (stationAxialMm[s + 1] ?? stationAxialMm[s] ?? 0) * uvScale;

    for (let i = 0; i < targetRingCount; i++) {
      const nextI = (i + 1) % targetRingCount;
      const p00 = rA[i];
      const p10 = rA[nextI];
      const p11 = rB[nextI];
      const p01 = rB[i];

      const e1 = v3Sub(p10, p00);
      const e2 = v3Sub(p01, p00);
      let faceNormal = v3Cross(e1, e2);
      if (normalSign < 0) faceNormal = v3Scale(faceNormal, -1);
      if (v3Len(faceNormal) < 1e-8) faceNormal = v3(0, 0, 1);

      const u0 = (ringPerimMm[i] ?? 0) * uvScale;
      const u1 = (ringPerimMm[i + 1] ?? u0) * uvScale;

      const v00 = mesh.addVertex(p00, faceNormal, { u: u0, v: v0 });
      const v10 = mesh.addVertex(p10, faceNormal, { u: u1, v: v0 });
      const v11 = mesh.addVertex(p11, faceNormal, { u: u1, v: v1 });
      const v01 = mesh.addVertex(p01, faceNormal, { u: u0, v: v1 });

      const metaPt = baseMetaRing[i];
      if (normalSign >= 0) {
        mesh.addQuad(v00, v10, v11, v01, metaPt.elementId, metaPt.elementName);
      } else {
        mesh.addQuad(v00, v01, v11, v10, metaPt.elementId, metaPt.elementName);
      }

      if (emitStationRing) {
        mesh.addEdge(p00, p10);
      }
      if (isSharpLoftCorner[i]) {
        mesh.addEdge(p00, p01);
      }
    }
  }

  if (!closed && ringCount >= 2) {
    const endRing = interpolatedRings[ringCount - 1];
    for (let i = 0; i < targetRingCount; i++) {
      mesh.addEdge(endRing[i], endRing[(i + 1) % targetRingCount]);
    }
  }

  // Start & end caps when not closed loop
  if (!closed && interpolatedRings.length >= 2) {
    let capCursorU = maxPerimUv + 0.05;
    const addCap = (ring3D: Vec3[], flipNormal: boolean) => {
      const poly2D = ring3D.map((p) =>
        axis === 'y' ? { x: p.x, y: p.z } : { x: p.x, y: p.y }
      );
      const tri = triangulatePolygon2D(poly2D);
      if (tri.triangles.length < 3) return;
      const coordVal = axis === 'y' ? ring3D[0].y : ring3D[0].z;
      const norm =
        axis === 'y'
          ? v3(0, flipNormal ? -1 : 1, 0)
          : v3(0, 0, flipNormal ? -1 : 1);

      let minCapX = Infinity;
      let maxCapX = -Infinity;
      let minCapY = Infinity;
      for (const pt of tri.points) {
        if (pt.x < minCapX) minCapX = pt.x;
        if (pt.x > maxCapX) maxCapX = pt.x;
        if (pt.y < minCapY) minCapY = pt.y;
      }
      const spanCapU = Math.max(0.01, (maxCapX - minCapX) * uvScale);
      const offsetU = capCursorU;
      capCursorU += spanCapU + 0.05;

      const idxMap = tri.points.map((pt) =>
        mesh.addVertex(
          axis === 'y' ? v3(pt.x, coordVal, pt.y) : v3(pt.x, pt.y, coordVal),
          norm,
          {
            u:
              offsetU +
              (flipNormal ? maxCapX - pt.x : pt.x - minCapX) * uvScale,
            v: (pt.y - minCapY) * uvScale,
          }
        )
      );
      const invertWind = axis === 'y' ? !flipNormal : flipNormal;
      for (let i = 0; i < tri.triangles.length; i += 3) {
        const i0 = tri.triangles[i];
        const i1 = tri.triangles[i + 1];
        const i2 = tri.triangles[i + 2];
        if (!invertWind) {
          mesh.addTriangle(
            idxMap[i0],
            idxMap[i1],
            idxMap[i2],
            '__cap__',
            'Торцевая грань'
          );
        } else {
          mesh.addTriangle(
            idxMap[i0],
            idxMap[i2],
            idxMap[i1],
            '__cap__',
            'Торцевая грань'
          );
        }
      }
    };

    addCap(interpolatedRings[0], true);
    addCap(interpolatedRings[interpolatedRings.length - 1], false);
  }

  return mesh.finalize({
    operator: 'loft',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: downgraded,
    maxChordErrorMm,
    hasApproxSplines,
    warnings,
  });
}

function buildSubProfileForBlock(
  baseProfile: Profile2D,
  blockSegments: ProfileSegment2D[],
  spineX: number,
  closed: boolean
): Profile2D {
  const first = blockSegments[0];
  const last = blockSegments[blockSegments.length - 1];
  const closingSegments: ProfileSegment2D[] = [];

  if (closed && first && last) {
    const endPt = { ...last.end };
    const startPt = { ...first.start };
    const spineBottom = { x: spineX, y: endPt.y };
    const spineTop = { x: spineX, y: startPt.y };

    if (Math.hypot(spineBottom.x - endPt.x, spineBottom.y - endPt.y) > 1e-5) {
      closingSegments.push({
        kind: 'line',
        isApprox: false,
        start: endPt,
        end: spineBottom,
        elementId: '__closing__',
        elementName: 'Нижний торец',
      });
    }
    if (Math.hypot(spineTop.x - spineBottom.x, spineTop.y - spineBottom.y) > 1e-5) {
      closingSegments.push({
        kind: 'line',
        isApprox: false,
        start: spineBottom,
        end: spineTop,
        elementId: '__closing__',
        elementName: 'Ось замыкания',
      });
    }
    if (Math.hypot(startPt.x - spineTop.x, startPt.y - spineTop.y) > 1e-5) {
      closingSegments.push({
        kind: 'line',
        isApprox: false,
        start: spineTop,
        end: startPt,
        elementId: '__closing__',
        elementName: 'Верхний торец',
      });
    }
  }

  // Keep full profile.bounds so yOffset = profile.bounds.minY stays identical across all blocks!
  return {
    ...baseProfile,
    segments: blockSegments,
    closingSegments,
    closed: closed && closingSegments.length > 0,
    hasApproxSplines: blockSegments.some((s) => s.isApprox),
    validation: {
      isValid: true,
      errors: [],
      warnings: [],
    },
  };
}

export function mergeTessellationResults(
  parts: TessellationResult[],
  metaOverride: {
    operator: TessellationMeta['operator'];
    lodLevel: LodLevel;
    effectiveTargetSegmentPx: number;
    lodDowngraded: boolean;
    hasApproxSplines: boolean;
    warnings: string[];
    exportParams?: ExportTessellationParams;
  }
): TessellationResult {
  let totalVertices = 0;
  let totalIndices = 0;
  let maxChordErrorMm = 0;
  let lodDowngraded = metaOverride.lodDowngraded;
  const warnings = [...metaOverride.warnings];

  const min: Vec3 = { x: Infinity, y: Infinity, z: Infinity };
  const max: Vec3 = { x: -Infinity, y: -Infinity, z: -Infinity };

  for (const part of parts) {
    totalVertices += Math.floor(part.positions.length / 3);
    totalIndices += part.indices.length;
    maxChordErrorMm = Math.max(maxChordErrorMm, part.meta.maxChordErrorMm);
    lodDowngraded = lodDowngraded || part.meta.lodDowngraded;
    for (const w of part.meta.warnings) {
      if (!warnings.includes(w)) warnings.push(w);
    }
    if (part.indices.length > 0) {
      min.x = Math.min(min.x, part.meta.boundingBox.min.x);
      min.y = Math.min(min.y, part.meta.boundingBox.min.y);
      min.z = Math.min(min.z, part.meta.boundingBox.min.z);
      max.x = Math.max(max.x, part.meta.boundingBox.max.x);
      max.y = Math.max(max.y, part.meta.boundingBox.max.y);
      max.z = Math.max(max.z, part.meta.boundingBox.max.z);
    }
  }

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  const uvs = new Float32Array(totalVertices * 2);
  const rangeBuckets = new Map<string, { elementName: string; indices: number[] }>();
  const ungrouped: number[] = [];

  // Map merged vertex-shifted triangle triple key -> semantic metadata from source part
  const triSemanticLookup = new Map<
    string,
    { semanticType: SemanticElementType; materialZone: MaterialZone; elementId: string }
  >();

  let vertexOffset = 0;
  for (const part of parts) {
    positions.set(part.positions, vertexOffset * 3);
    normals.set(part.normals, vertexOffset * 3);
    if (part.uvs && part.uvs.length >= Math.floor(part.positions.length / 3) * 2) {
      uvs.set(part.uvs, vertexOffset * 2);
    }

    // Build index position -> semantic range lookup within this part
    const triSemByIndex = new Map<
      number,
      { semanticType: SemanticElementType; materialZone: MaterialZone }
    >();
    for (const sr of part.meta.semanticRanges ?? []) {
      const sEnd = Math.min(part.indices.length, sr.startIndex + sr.count);
      for (let i = sr.startIndex; i < sEnd; i += 3) {
        triSemByIndex.set(i, {
          semanticType: sr.semanticType,
          materialZone: sr.materialZone,
        });
      }
    }

    const triElByIndex = new Map<number, { elementId: string; elementName: string }>();
    const covered = new Uint8Array(part.indices.length);
    for (const r of part.meta.elementRanges) {
      let bucket = rangeBuckets.get(r.elementId);
      if (!bucket) {
        bucket = { elementName: r.elementName, indices: [] };
        rangeBuckets.set(r.elementId, bucket);
      }
      const end = Math.min(part.indices.length, r.startIndex + r.count);
      for (let i = r.startIndex; i < end; i++) {
        bucket.indices.push(part.indices[i] + vertexOffset);
        covered[i] = 1;
        if (i % 3 === 0) {
          triElByIndex.set(i, { elementId: r.elementId, elementName: r.elementName });
        }
      }
    }
    for (let i = 0; i < part.indices.length; i++) {
      if (!covered[i]) {
        ungrouped.push(part.indices[i] + vertexOffset);
      }
    }

    for (let i = 0; i + 2 < part.indices.length; i += 3) {
      const a = part.indices[i] + vertexOffset;
      const b = part.indices[i + 1] + vertexOffset;
      const c = part.indices[i + 2] + vertexOffset;
      const elInfo = triElByIndex.get(i);
      const eid = elInfo?.elementId ?? '__ungrouped__';
      const ename = elInfo?.elementName ?? eid;
      const explicitSem = triSemByIndex.get(i);
      const semanticType =
        explicitSem?.semanticType ??
        inferSemanticTypeFromElement(eid, ename, metaOverride.operator);
      const materialZone =
        explicitSem?.materialZone ?? inferMaterialZoneFromElement(semanticType, ename);
      triSemanticLookup.set(`${a},${b},${c}`, {
        semanticType,
        materialZone,
        elementId: eid,
      });
    }

    vertexOffset += Math.floor(part.positions.length / 3);
  }

  const finalIndices = new Uint32Array(totalIndices);
  const elementRanges: ElementTriangleRange[] = [];
  let cursor = 0;
  for (const [elementId, bucket] of rangeBuckets.entries()) {
    if (bucket.indices.length === 0) continue;
    const startIndex = cursor;
    for (let i = 0; i < bucket.indices.length; i++) {
      finalIndices[cursor++] = bucket.indices[i];
    }
    elementRanges.push({
      elementId,
      elementName: bucket.elementName,
      startIndex,
      count: bucket.indices.length,
    });
  }
  for (let i = 0; i < ungrouped.length; i++) {
    finalIndices[cursor++] = ungrouped[i];
  }

  const trimmedIndices = finalIndices.subarray(0, cursor);
  const semanticRanges: SemanticTriangleRange[] = [];
  for (let i = 0; i + 2 < trimmedIndices.length; i += 3) {
    const info = triSemanticLookup.get(
      `${trimmedIndices[i]},${trimmedIndices[i + 1]},${trimmedIndices[i + 2]}`
    );
    const semanticType = info?.semanticType ?? 'profile_moldings';
    const materialZone = info?.materialZone ?? 'stone';
    const eid = info?.elementId ?? '__ungrouped__';
    const prev = semanticRanges[semanticRanges.length - 1];
    if (
      prev &&
      prev.semanticType === semanticType &&
      prev.materialZone === materialZone &&
      prev.startIndex + prev.count === i
    ) {
      prev.count += 3;
      if (!prev.elementIds.includes(eid)) prev.elementIds.push(eid);
    } else {
      semanticRanges.push({
        semanticType,
        materialZone,
        tags: buildSemanticTags(semanticType, materialZone, metaOverride.operator),
        startIndex: i,
        count: 3,
        elementIds: [eid],
      });
    }
  }

  let totalEdgeFloats = 0;
  for (const part of parts) {
    totalEdgeFloats += part.edgePositions?.length ?? 0;
  }
  const edgePositions = new Float32Array(totalEdgeFloats);
  let edgeOffset = 0;
  for (const part of parts) {
    if (part.edgePositions && part.edgePositions.length > 0) {
      edgePositions.set(part.edgePositions, edgeOffset);
      edgeOffset += part.edgePositions.length;
    }
  }

  const exportParams = metaOverride.exportParams;
  const includeUV = exportParams ? exportParams.includeUV !== false : true;
  const includeTangents = exportParams
    ? exportParams.includeTangents !== false
    : parts.some((p) => Boolean(p.tangents));
  const includeAO = Boolean(
    exportParams?.includeAO ?? parts.some((p) => Boolean(p.uv1s))
  );

  const uv1s = includeAO
    ? buildNonOverlappingUv1Atlas(
        positions,
        uvs,
        trimmedIndices,
        semanticRanges.length > 0 ? semanticRanges : elementRanges
      )
    : undefined;
  const tangents = includeTangents
    ? computeGeometryTangents(positions, normals, uvs, trimmedIndices)
    : undefined;

  const hasBounds = Number.isFinite(min.x);
  return {
    positions,
    normals,
    ...(includeUV ? { uvs } : {}),
    ...(uv1s ? { uv1s } : {}),
    ...(tangents ? { tangents } : {}),
    indices: trimmedIndices,
    edgePositions,
    meta: {
      operator: metaOverride.operator,
      triangleCount: Math.floor(cursor / 3),
      vertexCount: totalVertices,
      lodLevel: metaOverride.lodLevel,
      effectiveTargetSegmentPx: metaOverride.effectiveTargetSegmentPx,
      lodDowngraded,
      maxChordErrorMm,
      hasApproxSplines: metaOverride.hasApproxSplines,
      elementRanges,
      semanticRanges,
      uvStrategy: 'arc-length-parametric',
      texelDensityPxPerMeter: getTexelDensityPxPerMeter({ exportParams }),
      uvReferenceTextureSizePx: UV_REFERENCE_TEXTURE_SIZE_PX,
      ...(exportParams
        ? {
            exportQuality: exportParams.exportQuality,
            deterministic: exportParams.deterministic,
          }
        : {}),
      boundingBox: hasBounds
        ? { min, max }
        : { min: v3(0, 0, 0), max: v3(0, 0, 0) },
      warnings,
    },
  };
}

/**
 * Combines Revolve and Horizontal-Plane Sweep on chosen element blocks of the same 2D profile.
 * All blocks share profile.bounds.minY so vertical elevations align seamlessly.
 */
export function hybridRevolveSweepProfile(
  profile: Profile2D,
  params: HybridParams
): TessellationResult {
  const pxPerMm = params.pxPerMm ?? 4;
  const defaultMode: HybridElementMode = params.defaultMode ?? 'revolve';

  const horizontalSweepPath: SweepPathSpec = {
    ...params.sweep.path,
    horizontal: params.sweep.path.horizontal ?? true,
  };

  const pathPtsLength = (candidate: LodConfig) =>
    buildSweepPathPoints(horizontalSweepPath, candidate, params.exportParams).length;

  const { lod, downgraded } = buildAdaptiveLodWithBudget(params, (candidate) => {
    const s = buildSampledProfile(profile, pxPerMm, candidate, true);
    const radSteps = Math.max(
      8,
      Math.round((candidate.revolveSegments * (params.revolve.angleDeg || 360)) / 360)
    );
    return s.vertices.length * Math.max(radSteps, pathPtsLength(candidate)) * 2;
  });

  const warnings = profile.validation.warnings.map((w) => w.message);
  if (!profile.validation.isValid) {
    return buildEmptyResult(
      'hybrid',
      profile,
      lod,
      [...profile.validation.errors.map((e) => e.message), ...warnings],
      params
    );
  }

  // Partition profile segments into contiguous mode blocks
  const blocks: Array<{
    mode: HybridElementMode;
    segments: ProfileSegment2D[];
  }> = [];

  for (const seg of profile.segments) {
    const mode = params.elementModes[seg.elementId] ?? defaultMode;
    const prev = blocks[blocks.length - 1];
    if (prev && prev.mode === mode) {
      prev.segments.push(seg);
    } else {
      blocks.push({ mode, segments: [seg] });
    }
  }

  const axisOriginX = params.revolve.axisOrigin?.x ?? 0;
  const sweepSpineX = Math.min(0, profile.bounds.minX);
  const generatedParts: TessellationResult[] = [];

  const commonSubOpts: TessellationOptions = {
    lodLevel: lod.level,
    pxPerMm,
    mobileMode: params.mobileMode,
    economyMode: params.economyMode,
    targetSegmentPxOverride: lod.targetSegmentPx,
    exportParams: params.exportParams,
  };

  for (const block of blocks) {
    // Skip degenerate zero-height horizontal transition blocks
    let minBlockY = Infinity;
    let maxBlockY = -Infinity;
    for (const s of block.segments) {
      minBlockY = Math.min(minBlockY, s.start.y, s.end.y);
      maxBlockY = Math.max(maxBlockY, s.start.y, s.end.y);
    }
    if (maxBlockY - minBlockY < 1e-4) {
      continue;
    }

    if (block.mode === 'revolve') {
      const sub = buildSubProfileForBlock(
        profile,
        block.segments,
        axisOriginX,
        params.revolve.closed ?? true
      );
      generatedParts.push(
        revolveProfile(sub, {
          ...commonSubOpts,
          angleDeg: params.revolve.angleDeg,
          closed: params.revolve.closed ?? true,
          axisOrigin: { x: axisOriginX, y: 0, z: 0 },
          axisDirection: params.revolve.axisDirection ?? { x: 0, y: 1, z: 0 },
        })
      );
    } else if (block.mode === 'square') {
      const squareAxisX = params.square?.axisOrigin?.x ?? 0;
      const squareClosed = params.square?.closed ?? true;
      const sub = buildSubProfileForBlock(
        profile,
        block.segments,
        squareAxisX,
        squareClosed
      );
      generatedParts.push(
        squareProfile(sub, {
          ...commonSubOpts,
          axisOrigin: { x: squareAxisX, y: 0, z: 0 },
          closed: squareClosed,
        })
      );
    } else {
      const sub = buildSubProfileForBlock(
        profile,
        block.segments,
        sweepSpineX,
        true
      );
      generatedParts.push(
        sweepProfile(sub, {
          ...commonSubOpts,
          path: horizontalSweepPath,
          orient: params.sweep.orient ?? 'tangent',
        })
      );
    }
  }

  if (generatedParts.length === 0) {
    return buildEmptyResult(
      'hybrid',
      profile,
      lod,
      [
        'Ни один блок профиля не имеет ненулевой высоты для 3D-построения.',
        ...warnings,
      ],
      params
    );
  }

  return mergeTessellationResults(generatedParts, {
    operator: 'hybrid',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: downgraded,
    hasApproxSplines: profile.hasApproxSplines,
    warnings,
    exportParams: params.exportParams,
  });
}

/**
 * Builds a 3D solid whose horizontal cross-section at every elevation Y is a square
 * centered at the vertical zero axis (axisX = axisOrigin.x ?? 0, z = 0) with half-side r = x - axisX.
 */
export function squareProfile(
  profile: Profile2D,
  params: SquareParams = {}
): TessellationResult {
  const pxPerMm = params.pxPerMm ?? 4;
  const uvScale = getUvScalePerMm(params);
  const closed = params.closed ?? true;
  const axisX = params.axisOrigin?.x ?? 0;

  const { lod, downgraded } = buildAdaptiveLodWithBudget(params, (candidate) => {
    const s = buildSampledProfile(profile, pxPerMm, candidate, closed);
    return s.vertices.length * 8;
  });

  const warnings = profile.validation.warnings.map((w) => w.message);
  if (!profile.validation.isValid) {
    return buildEmptyResult(
      'square',
      profile,
      lod,
      [...profile.validation.errors.map((e) => e.message), ...warnings],
      params
    );
  }

  const sampled = buildSampledProfile(profile, pxPerMm, lod, closed);
  const mesh = new MeshAccumulator('square', params.exportParams);
  const yOffset = profile.bounds.minY;

  const isClosedPoly = (profile.closed || closed) && sampled.closedLoop.length >= 3;
  const loopArea = isClosedPoly ? signedArea2D(sampled.closedLoop) : -1;
  const normalSign = loopArea >= 0 ? 1 : -1;
  const maxHalfSideMm = Math.max(
    1,
    Math.abs(profile.bounds.maxX - axisX),
    Math.abs(profile.bounds.minX - axisX)
  );
  const sideSpanUv = (maxHalfSideMm * 2 + 10) * uvScale;

  // Four sides around +Y matching negative 90-deg steps: +X, +Z, -X, -Z
  const squareCornersAt = (
    x: number,
    y: number,
    sideIdx: 0 | 1 | 2 | 3
  ): [Vec3, Vec3] => {
    const r = x - axisX;
    switch (sideIdx) {
      case 0:
        return [v3(axisX + r, y, -r), v3(axisX + r, y, r)];
      case 1:
        return [v3(axisX + r, y, r), v3(axisX - r, y, r)];
      case 2:
        return [v3(axisX - r, y, r), v3(axisX - r, y, -r)];
      case 3:
        return [v3(axisX - r, y, -r), v3(axisX + r, y, -r)];
    }
  };

  const sideNormal = (nx0: number, ny0: number, sideIdx: 0 | 1 | 2 | 3): Vec3 => {
    switch (sideIdx) {
      case 0:
        return v3(nx0, ny0, 0);
      case 1:
        return v3(0, ny0, nx0);
      case 2:
        return v3(-nx0, ny0, 0);
      case 3:
        return v3(0, ny0, -nx0);
    }
  };

  const allSquareSegs: ProfileSegment2D[] = [...profile.segments];
  if (profile.closingSegments.length > 0) {
    allSquareSegs.push(...profile.closingSegments);
  } else if (closed && profile.segments.length > 0) {
    const first = profile.segments[0];
    const last = profile.segments[profile.segments.length - 1];
    const endPt = { x: last.end.x, y: last.end.y };
    const startPt = { x: first.start.x, y: first.start.y };
    const axisBottom = { x: axisX, y: endPt.y };
    const axisTop = { x: axisX, y: startPt.y };
    allSquareSegs.push(
      {
        kind: 'line',
        isApprox: false,
        start: endPt,
        end: axisBottom,
        elementId: '__closing__',
        elementName: 'Нижний торец',
      },
      {
        kind: 'line',
        isApprox: false,
        start: axisBottom,
        end: axisTop,
        elementId: '__closing__',
        elementName: 'Ось квадрата',
      },
      {
        kind: 'line',
        isApprox: false,
        start: axisTop,
        end: startPt,
        elementId: '__closing__',
        elementName: 'Верхний торец',
      }
    );
  }

  const creaseTable = buildSegmentCreaseTable(
    allSquareSegs,
    yOffset,
    pxPerMm,
    lod,
    isClosedPoly
  );

  for (const entry of creaseTable) {
    const { seg, pts, uMm, isCrease } = entry;

    for (let p = 0; p < pts.length - 1; p++) {
      const a = pts[p];
      const b = pts[p + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;

      const uA = (uMm[p] ?? 0) * uvScale;
      const uB = (uMm[p + 1] ?? uMm[p] ?? 0) * uvScale;
      const nx0 = (normalSign * dy) / len;
      const ny0 = (-normalSign * dx) / len;

      const rA = Math.abs(a.x - axisX);
      const rB = Math.abs(b.x - axisX);
      const aOnAxis = rA < 1e-4;
      const bOnAxis = rB < 1e-4;
      if (aOnAxis && bOnAxis) continue;

      for (const sideIdx of [0, 1, 2, 3] as const) {
        const n = sideNormal(nx0, ny0, sideIdx);
        const [pA0, pA1] = squareCornersAt(a.x, a.y, sideIdx);
        const [pB0, pB1] = squareCornersAt(b.x, b.y, sideIdx);
        const vBase = sideIdx * sideSpanUv;
        const vA0Coord = vBase + (maxHalfSideMm - rA) * uvScale;
        const vA1Coord = vBase + (maxHalfSideMm + rA) * uvScale;
        const vB0Coord = vBase + (maxHalfSideMm - rB) * uvScale;
        const vB1Coord = vBase + (maxHalfSideMm + rB) * uvScale;

        if (aOnAxis) {
          const poleA = mesh.addVertex(v3(axisX, a.y, 0), n, {
            u: uA,
            v: vBase + maxHalfSideMm * uvScale,
          });
          const vB0 = mesh.addVertex(pB0, n, { u: uB, v: vB0Coord });
          const vB1 = mesh.addVertex(pB1, n, { u: uB, v: vB1Coord });
          if (normalSign >= 0) {
            mesh.addTriangle(poleA, vB0, vB1, seg.elementId, seg.elementName);
          } else {
            mesh.addTriangle(poleA, vB1, vB0, seg.elementId, seg.elementName);
          }
          mesh.addEdge(v3(axisX, a.y, 0), pB0);
        } else if (bOnAxis) {
          const poleB = mesh.addVertex(v3(axisX, b.y, 0), n, {
            u: uB,
            v: vBase + maxHalfSideMm * uvScale,
          });
          const vA0 = mesh.addVertex(pA0, n, { u: uA, v: vA0Coord });
          const vA1 = mesh.addVertex(pA1, n, { u: uA, v: vA1Coord });
          if (normalSign >= 0) {
            mesh.addTriangle(vA0, poleB, vA1, seg.elementId, seg.elementName);
          } else {
            mesh.addTriangle(vA0, vA1, poleB, seg.elementId, seg.elementName);
          }
          mesh.addEdge(pA0, v3(axisX, b.y, 0));
        } else {
          const vA0 = mesh.addVertex(pA0, n, { u: uA, v: vA0Coord });
          const vA1 = mesh.addVertex(pA1, n, { u: uA, v: vA1Coord });
          const vB1 = mesh.addVertex(pB1, n, { u: uB, v: vB1Coord });
          const vB0 = mesh.addVertex(pB0, n, { u: uB, v: vB0Coord });
          if (normalSign >= 0) {
            mesh.addQuad(vA0, vB0, vB1, vA1, seg.elementId, seg.elementName);
          } else {
            mesh.addQuad(vA0, vA1, vB1, vB0, seg.elementId, seg.elementName);
          }
          mesh.addEdge(pA0, pB0);
        }
      }
    }

    for (let p = 0; p < pts.length; p++) {
      if (!isCrease[p]) continue;
      const pt = pts[p];
      if (Math.abs(pt.x - axisX) < 1e-4) continue;
      for (const sideIdx of [0, 1, 2, 3] as const) {
        const [c0, c1] = squareCornersAt(pt.x, pt.y, sideIdx);
        mesh.addEdge(c0, c1);
      }
    }
  }

  return mesh.finalize({
    operator: 'square',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: downgraded,
    maxChordErrorMm: sampled.maxChordErrorMm,
    hasApproxSplines: profile.hasApproxSplines,
    warnings,
  });
}

function buildMitreSweepFramesFromPath(
  path: Vec3[],
  mitreCorners: Vec3[],
  options: {
    closedPath: boolean;
    orient: 'tangent' | 'fixed';
    planarXY: boolean;
  }
): SweepFrame[] {
  if (path.length < 2) return [];
  const n = path.length;
  const segCount = options.closedPath ? n : n - 1;
  const segT: Vec3[] = [];
  for (let k = 0; k < segCount; k++) {
    const a = path[k];
    const b = path[(k + 1) % n];
    segT.push(v3Norm(v3Sub(b, a), v3(1, 0, 0)));
  }

  const isMitreVertex = (p: Vec3): boolean => {
    if (mitreCorners.length === 0) return true;
    return mitreCorners.some(
      (c) => Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) < 1e-2
    );
  };

  if (options.orient === 'fixed') {
    return path.map((origin, idx) => ({
      origin,
      right: v3(1, 0, 0),
      up: v3(0, 1, 0),
      unitRight: v3(1, 0, 0),
      unitUp: v3(0, 1, 0),
      segRightOut: v3(1, 0, 0),
      segUpOut: v3(0, 1, 0),
      tangent: segT[Math.min(idx, segT.length - 1)],
    }));
  }

  const segRight: Vec3[] = [];
  const segUp: Vec3[] = [];

  if (options.planarXY) {
    // Facade XY sweep: profile projection X always faces +Z toward viewer;
    // profile height Y always stays orthogonal to segment tangent in XY plane.
    for (let k = 0; k < segCount; k++) {
      const t = segT[k];
      const r = v3(0, 0, 1);
      let u = v3Norm(v3(-t.y, t.x, 0), v3(0, 1, 0));
      if (u.y < -1e-4) {
        u = v3Scale(u, -1);
      }
      segRight.push(r);
      segUp.push(u);
    }
  } else {
    let up0 = v3(0, 1, 0);
    const t0 = segT[0];
    if (Math.abs(v3Dot(up0, t0)) > 0.96) {
      up0 = v3(0, 0, -1);
    }
    const r0 = v3Norm(v3Cross(up0, t0), v3(1, 0, 0));
    up0 = v3Norm(v3Cross(t0, r0), v3(0, 1, 0));
    segRight.push(r0);
    segUp.push(up0);

    for (let k = 1; k < segCount; k++) {
      const prevT = segT[k - 1];
      const currT = segT[k];
      const rotAxis = v3Cross(prevT, currT);
      const sinA = v3Len(rotAxis);
      const cosA = Math.max(-1, Math.min(1, v3Dot(prevT, currT)));
      let rk = segRight[k - 1];
      let uk = segUp[k - 1];
      if (sinA > 1e-6) {
        const axisUnit = v3Scale(rotAxis, 1 / sinA);
        const angle = Math.atan2(sinA, cosA);
        rk = v3Norm(rotateVectorAroundAxis(rk, axisUnit, angle), rk);
        uk = v3Norm(rotateVectorAroundAxis(uk, axisUnit, angle), uk);
      } else if (cosA < -0.999) {
        rk = v3Scale(rk, -1);
      }
      segRight.push(rk);
      segUp.push(uk);
    }
  }

  const frames: SweepFrame[] = [];
  for (let i = 0; i < n; i++) {
    const hasPrev = options.closedPath || i > 0;
    const hasNext = options.closedPath || i < n - 1;

    if (!hasPrev) {
      frames.push({
        origin: path[0],
        right: segRight[0],
        up: segUp[0],
        unitRight: segRight[0],
        unitUp: segUp[0],
        segRightOut: segRight[0],
        segUpOut: segUp[0],
        tangent: segT[0],
      });
      continue;
    }
    if (!hasNext) {
      const last = segT.length - 1;
      frames.push({
        origin: path[i],
        right: segRight[last],
        up: segUp[last],
        unitRight: segRight[last],
        unitUp: segUp[last],
        tangent: segT[last],
      });
      continue;
    }

    const prevIdx = (i - 1 + segCount) % segCount;
    const nextIdx = i % segCount;
    const tPrev = segT[prevIdx];
    const tNext = segT[nextIdx];
    const rIn = segRight[prevIdx];
    const uIn = segUp[prevIdx];
    const rOut = segRight[nextIdx];
    const uOut = segUp[nextIdx];

    if (!isMitreVertex(path[i])) {
      frames.push({
        origin: path[i],
        right: rIn,
        up: uIn,
        unitRight: rIn,
        unitUp: uIn,
        segRightOut: rOut,
        segUpOut: uOut,
        tangent: tNext,
      });
      continue;
    }

    if (options.planarXY) {
      // Intersect incoming molding line P + py*uIn + s*tPrev with outgoing P + py*uOut + q*tNext
      // Solve s*tPrev - q*tNext = uOut - uIn in XY plane
      const det = tPrev.x * -tNext.y - tPrev.y * -tNext.x;
      if (Math.abs(det) > 1e-4) {
        const diff = v3Sub(uOut, uIn);
        const s = (diff.x * -tNext.y - diff.y * -tNext.x) / det;
        const miterUp = v3Add(uIn, v3Scale(tPrev, s));
        const unitU = v3Norm(miterUp, uIn);
        frames.push({
          origin: path[i],
          right: rIn,
          up: miterUp,
          unitRight: rIn,
          unitUp: unitU,
          segRightOut: rOut,
          segUpOut: uOut,
          tangent: v3Norm(v3Add(tPrev, tNext), tNext),
        });
        continue;
      }
    }

    const sum = v3Add(tPrev, tNext);
    if (v3Len(sum) <= 1e-5) {
      frames.push({
        origin: path[i],
        right: rIn,
        up: uIn,
        unitRight: rIn,
        unitUp: uIn,
        segRightOut: rOut,
        segUpOut: uOut,
        tangent: tNext,
      });
      continue;
    }

    const miterNormal = v3Norm(sum);
    const halfAxis = v3Cross(tPrev, miterNormal);
    const sinHalf = v3Len(halfAxis);
    const cosHalf = Math.max(-1, Math.min(1, v3Dot(tPrev, miterNormal)));
    let unitR = rIn;
    let unitU = uIn;
    if (sinHalf > 1e-6) {
      const axisUnit = v3Scale(halfAxis, 1 / sinHalf);
      const halfAngle = Math.atan2(sinHalf, cosHalf);
      unitR = v3Norm(rotateVectorAroundAxis(rIn, axisUnit, halfAngle), rIn);
      unitU = v3Norm(rotateVectorAroundAxis(uIn, axisUnit, halfAngle), uIn);
    }

    const denom = Math.max(0.12, v3Dot(tPrev, miterNormal));
    const miterRight = v3Sub(rIn, v3Scale(tPrev, v3Dot(rIn, miterNormal) / denom));
    const miterUp = v3Sub(uIn, v3Scale(tPrev, v3Dot(uIn, miterNormal) / denom));

    frames.push({
      origin: path[i],
      right: miterRight,
      up: miterUp,
      unitRight: unitR,
      unitUp: unitU,
      segRightOut: rOut,
      segUpOut: uOut,
      tangent: miterNormal,
    });
  }

  return frames;
}

/**
 * Watertight edge-to-edge mitered 3D sweep along a polyline or closed pediment loop.
 * Uses exact shared miter vertices between consecutive segments so zero Z-fighting,
 * zero boundary gaps, and zero degenerate micro-triangles occur.
 */
export function sweepMitreProfile(
  profile: Profile2D,
  rawPath: Vec3[],
  mitreCorners: Vec3[] = [],
  options: SweepMitreOptions = {}
): TessellationResult {
  const pxPerMm = options.pxPerMm ?? 4;
  const uvScale = getUvScalePerMm(options);
  const orient = options.orient ?? 'tangent';

  // Deduplicate closing endpoint if rawPath repeats path[0] at the end
  let path = rawPath.slice();
  let closedPath = Boolean(options.closedPath);
  if (
    path.length >= 3 &&
    Math.hypot(
      path[0].x - path[path.length - 1].x,
      path[0].y - path[path.length - 1].y,
      path[0].z - path[path.length - 1].z
    ) < 1e-3
  ) {
    closedPath = true;
    path = path.slice(0, -1);
  }

  const isPlanarXY =
    options.planarXY ??
    (path.length >= 2 &&
      path.every((p) => Math.abs(p.z - path[0].z) < 1e-3));

  const { lod, downgraded } = buildAdaptiveLodWithBudget(options, (candidate) => {
    const s = buildSampledProfile(profile, pxPerMm, candidate, false);
    return s.vertices.length * Math.max(2, path.length) * 2;
  });

  const op = options.operator ?? 'pediment';
  const warnings = profile.validation.warnings.map((w) => w.message);
  if (!profile.validation.isValid || path.length < 2) {
    return buildEmptyResult(
      op,
      profile,
      lod,
      [...profile.validation.errors.map((e) => e.message), ...warnings],
      options
    );
  }

  const sampled = buildSampledProfile(profile, pxPerMm, lod, false);
  const yOffset = profile.bounds.minY;
  const xOffset =
    isPlanarXY || options.alignProfileSpineToPath ? profile.bounds.minX : 0;
  const isClosed = profile.closed && sampled.closedLoop.length >= 3;
  const allSegs = [...profile.segments, ...profile.closingSegments];
  const creaseTable = buildSegmentCreaseTable(
    allSegs,
    yOffset,
    pxPerMm,
    lod,
    isClosed
  );

  const frames: SweepFrame[] = options.customFrames
    ? options.customFrames.map((cf, idx) => {
        const hasNextFrame = closedPath || idx < options.customFrames!.length - 1;
        const nextIdx = (idx + 1) % options.customFrames!.length;
        const tSeg = hasNextFrame
          ? v3Norm(
              v3Sub(options.customFrames![nextIdx].origin, cf.origin),
              cf.tangent
            )
          : cf.tangent;
        let uSeg = v3Norm(v3(-tSeg.y, tSeg.x, 0), v3(0, 1, 0));
        if (uSeg.y < -1e-4) uSeg = v3Scale(uSeg, -1);
        return {
          origin: cf.origin,
          right: cf.right,
          up: cf.up,
          unitRight: v3Norm(cf.right),
          unitUp: v3Norm(cf.up),
          segRightOut: cf.segRightOut ?? cf.right,
          segUpOut: cf.segUpOut ?? (isPlanarXY ? uSeg : v3Norm(cf.up)),
          tangent: cf.tangent,
        };
      })
    : buildMitreSweepFramesFromPath(path, mitreCorners, {
        closedPath,
        orient,
        planarXY: isPlanarXY,
      });

  const mesh = new MeshAccumulator(op, options.exportParams);
  const loopArea = isClosed ? signedArea2D(sampled.closedLoop) : -1;
  const normalSign = loopArea >= 0 ? 1 : -1;

  const mapPoint = (frame: SweepFrame, px: number, py: number): Vec3 => {
    const localX = px - xOffset;
    return {
      x: frame.origin.x + frame.right.x * localX + frame.up.x * py,
      y: frame.origin.y + frame.right.y * localX + frame.up.y * py,
      z: frame.origin.z + frame.right.z * localX + frame.up.z * py,
    };
  };

  const mapUnitNormal = (
    rightVec: Vec3,
    upVec: Vec3,
    nx: number,
    ny: number
  ): Vec3 =>
    v3Norm({
      x: rightVec.x * nx + upVec.x * ny,
      y: rightVec.y * nx + upVec.y * ny,
      z: rightVec.z * nx + upVec.z * ny,
    });

  const segSpanCount = closedPath ? frames.length : frames.length - 1;
  const profHeightPad =
    Math.max(10, profile.bounds.heightMm + profile.bounds.widthMm) * uvScale;
  const spanVStart: number[] = [];
  let cursorV = options.uvVOffset ?? 0;
  for (let f = 0; f < segSpanCount; f++) {
    const f0 = frames[f];
    const f1 = frames[(f + 1) % frames.length];
    const spanLenMm = v3Len(v3Sub(f1.origin, f0.origin));
    spanVStart.push(cursorV);
    cursorV += spanLenMm * uvScale + profHeightPad * 2 + 0.05;
  }

  let maxWallUMm = 0;

  for (const entry of creaseTable) {
    const { seg, pts, uMm, isCrease } = entry;
    for (let p = 0; p < pts.length - 1; p++) {
      const a = pts[p];
      const b = pts[p + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;

      const uA = (uMm[p] ?? 0) * uvScale;
      const uB = (uMm[p + 1] ?? uMm[p] ?? 0) * uvScale;
      if ((uMm[p + 1] ?? 0) > maxWallUMm) maxWallUMm = uMm[p + 1] ?? 0;

      const nx = (normalSign * dy) / len;
      const ny = (-normalSign * dx) / len;

      for (let f = 0; f < segSpanCount; f++) {
        const f0 = frames[f];
        const f1 = frames[(f + 1) % frames.length];
        const segT = v3Norm(v3Sub(f1.origin, f0.origin), f0.tangent);
        const segR = v3Norm(f0.segRightOut ?? f0.unitRight ?? f0.right);
        const segU = v3Norm(f0.segUpOut ?? f0.unitUp ?? f0.up);
        const segNorm = mapUnitNormal(segR, segU, nx, ny);
        const handedness = v3Dot(v3Cross(segR, segU), segT);
        const flipWinding = handedness < 0;
        const explicitSem = options.frameSemantics?.[f];

        const p00 = mapPoint(f0, a.x, a.y);
        const p10 = mapPoint(f0, b.x, b.y);
        const p11 = mapPoint(f1, b.x, b.y);
        const p01 = mapPoint(f1, a.x, a.y);

        const spanBaseV = (spanVStart[f] ?? 0) + profHeightPad;
        const v00Coord = spanBaseV + v3Dot(v3Sub(p00, f0.origin), segT) * uvScale;
        const v10Coord = spanBaseV + v3Dot(v3Sub(p10, f0.origin), segT) * uvScale;
        const v11Coord = spanBaseV + v3Dot(v3Sub(p11, f0.origin), segT) * uvScale;
        const v01Coord = spanBaseV + v3Dot(v3Sub(p01, f0.origin), segT) * uvScale;

        const v00 = mesh.addVertex(p00, segNorm, { u: uA, v: v00Coord });
        const v10 = mesh.addVertex(p10, segNorm, { u: uB, v: v10Coord });
        const v11 = mesh.addVertex(p11, segNorm, { u: uB, v: v11Coord });
        const v01 = mesh.addVertex(p01, segNorm, { u: uA, v: v01Coord });

        const forwardQuad = normalSign >= 0 ? !flipWinding : flipWinding;
        if (forwardQuad) {
          mesh.addQuad(v00, v10, v11, v01, seg.elementId, seg.elementName, explicitSem);
        } else {
          mesh.addQuad(v00, v01, v11, v10, seg.elementId, seg.elementName, explicitSem);
        }

        if (!isClosed) {
          const backVOff = cursorV + 0.05;
          const b00 = mesh.addVertex(p00, v3Scale(segNorm, -1), {
            u: uA,
            v: backVOff + v00Coord,
          });
          const b10 = mesh.addVertex(p10, v3Scale(segNorm, -1), {
            u: uB,
            v: backVOff + v10Coord,
          });
          const b11 = mesh.addVertex(p11, v3Scale(segNorm, -1), {
            u: uB,
            v: backVOff + v11Coord,
          });
          const b01 = mesh.addVertex(p01, v3Scale(segNorm, -1), {
            u: uA,
            v: backVOff + v01Coord,
          });
          if (forwardQuad) {
            mesh.addQuad(b00, b01, b11, b10, seg.elementId, seg.elementName, explicitSem);
          } else {
            mesh.addQuad(b00, b10, b11, b01, seg.elementId, seg.elementName, explicitSem);
          }
        }
      }
    }

    for (let f = 0; f < frames.length; f++) {
      for (let p = 0; p < pts.length - 1; p++) {
        mesh.addEdge(
          mapPoint(frames[f], pts[p].x, pts[p].y),
          mapPoint(frames[f], pts[p + 1].x, pts[p + 1].y)
        );
      }
    }

    for (let p = 0; p < pts.length; p++) {
      if (!isCrease[p]) continue;
      for (let f = 0; f < segSpanCount; f++) {
        const fNext = (f + 1) % frames.length;
        mesh.addEdge(
          mapPoint(frames[f], pts[p].x, pts[p].y),
          mapPoint(frames[fNext], pts[p].x, pts[p].y)
        );
      }
    }
  }

  if (isClosed && !closedPath) {
    const tri = triangulatePolygonStrict2D(sampled.closedLoop);
    if (tri.triangles.length >= 3) {
      const fStart = frames[0];
      const fEnd = frames[frames.length - 1];
      const tStart = v3Norm(v3Sub(frames[1].origin, fStart.origin), fStart.tangent);
      const tEnd = v3Norm(
        v3Sub(fEnd.origin, frames[frames.length - 2].origin),
        fEnd.tangent
      );
      const planeStartNorm = v3Norm(
        v3Cross(v3Norm(fStart.right), v3Norm(fStart.up)),
        v3Scale(tStart, -1)
      );
      const planeEndNorm = v3Norm(
        v3Cross(v3Norm(fEnd.right), v3Norm(fEnd.up)),
        tEnd
      );
      const startHand = v3Dot(planeStartNorm, tStart);
      const endHand = v3Dot(planeEndNorm, tEnd);

      const startNorm =
        startHand >= 0 ? v3Scale(planeStartNorm, -1) : planeStartNorm;
      const endNorm =
        endHand >= 0 ? planeEndNorm : v3Scale(planeEndNorm, -1);

      let minCapX = Infinity;
      let maxCapX = -Infinity;
      let minCapY = Infinity;
      for (const pt of tri.points) {
        if (pt.x < minCapX) minCapX = pt.x;
        if (pt.x > maxCapX) maxCapX = pt.x;
        if (pt.y < minCapY) minCapY = pt.y;
      }
      const capSpanU = Math.max(0.01, (maxCapX - minCapX) * uvScale);
      const startCapU = maxWallUMm * uvScale + 0.05;
      const endCapU = startCapU + capSpanU + 0.05;
      const capSem = options.capSemantic;

      const startIdx = tri.points.map((pt) =>
        mesh.addVertex(mapPoint(fStart, pt.x, pt.y), startNorm, {
          u: startCapU + (maxCapX - pt.x) * uvScale,
          v: (pt.y - minCapY) * uvScale,
        })
      );
      const endIdx = tri.points.map((pt) =>
        mesh.addVertex(mapPoint(fEnd, pt.x, pt.y), endNorm, {
          u: endCapU + (pt.x - minCapX) * uvScale,
          v: (pt.y - minCapY) * uvScale,
        })
      );

      for (let i = 0; i < tri.triangles.length; i += 3) {
        const i0 = tri.triangles[i];
        const i1 = tri.triangles[i + 1];
        const i2 = tri.triangles[i + 2];
        if (endHand >= 0) {
          mesh.addTriangle(endIdx[i0], endIdx[i1], endIdx[i2], '__cap__', 'Торцевая грань', 1e-6, capSem);
        } else {
          mesh.addTriangle(endIdx[i0], endIdx[i2], endIdx[i1], '__cap__', 'Торцевая грань', 1e-6, capSem);
        }
        if (startHand >= 0) {
          mesh.addTriangle(
            startIdx[i0],
            startIdx[i2],
            startIdx[i1],
            '__cap__',
            'Торцевая грань',
            1e-6,
            capSem
          );
        } else {
          mesh.addTriangle(
            startIdx[i0],
            startIdx[i1],
            startIdx[i2],
            '__cap__',
            'Торцевая грань',
            1e-6,
            capSem
          );
        }
      }
    }
  }

  return mesh.finalize({
    operator: op,
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: downgraded,
    maxChordErrorMm: sampled.maxChordErrorMm,
    hasApproxSplines: profile.hasApproxSplines,
    warnings,
  });
}

function buildPedimentRoofWithWedges(
  halfW: number,
  actualProfWidth: number,
  yEave: number,
  alphaRad: number,
  returnDepth: number,
  lod: LodConfig,
  hasApproxSplines: boolean,
  warnings: string[],
  exportParams?: ExportTessellationParams
): TessellationResult {
  const mesh = new MeshAccumulator('pediment', exportParams);
  const uvScale = getUvScalePerMm({ exportParams });
  const halfWOuter = halfW + actualProfWidth;
  const tanA = Math.tan(alphaRad);
  const yApex = yEave + halfWOuter * tanA;
  const yShoulder = yEave + actualProfWidth * tanA;

  const blOut = v3(-halfWOuter, yEave, -returnDepth);
  const brOut = v3(halfWOuter, yEave, -returnDepth);
  const bApex = v3(0, yApex, -returnDepth);
  const flOut = v3(-halfWOuter, yEave, actualProfWidth);
  const frOut = v3(halfWOuter, yEave, actualProfWidth);
  const flIn = v3(-halfW, yEave, 0);
  const flTop = v3(-halfW, yShoulder, 0);
  const frIn = v3(halfW, yEave, 0);
  const frTop = v3(halfW, yShoulder, 0);
  const fApex = v3(0, yApex, 0);

  const id = '__pediment_roof__';
  const name = 'Скат крыши фронтона';

  const emitTri = (
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    n: Vec3,
    uv0: UV2,
    uv1: UV2,
    uv2: UV2,
    semantic: SemanticElementType = 'tympanum'
  ) => {
    mesh.addTriangle(
      mesh.addVertex(p0, n, uv0),
      mesh.addVertex(p1, n, uv1),
      mesh.addVertex(p2, n, uv2),
      id,
      name,
      1e-6,
      semantic
    );
  };

  const frontUv = (p: Vec3, offsetU: number): UV2 => ({
    u: offsetU + (p.x + halfWOuter) * uvScale,
    v: (p.y - yEave) * uvScale,
  });
  const spanWUv = (halfWOuter * 2 + 20) * uvScale;

  // Front tympanum face at z = 0 (+Z)
  const nFront = v3(0, 0, 1);
  emitTri(flIn, frIn, frTop, nFront, frontUv(flIn, 0), frontUv(frIn, 0), frontUv(frTop, 0));
  emitTri(flIn, frTop, flTop, nFront, frontUv(flIn, 0), frontUv(frTop, 0), frontUv(flTop, 0));
  emitTri(flTop, frTop, fApex, nFront, frontUv(flTop, 0), frontUv(frTop, 0), frontUv(fApex, 0));

  // Back tympanum face at z = -returnDepth (-Z)
  const nBack = v3(0, 0, -1);
  emitTri(
    brOut,
    blOut,
    bApex,
    nBack,
    frontUv(brOut, spanWUv),
    frontUv(blOut, spanWUv),
    frontUv(bApex, spanWUv)
  );

  // Left roof slope
  const nLeftSlope = v3(-Math.sin(alphaRad), Math.cos(alphaRad), 0);
  const cosA = Math.cos(alphaRad);
  const sinA = Math.sin(alphaRad);
  const slopeUv = (p: Vec3, slopeSign: number, offsetU: number): UV2 => ({
    u: offsetU + (p.z + returnDepth) * uvScale,
    v:
      ((p.x * slopeSign * cosA + (p.y - yEave) * sinA) + halfWOuter) * uvScale,
  });
  const leftSlopeU = spanWUv * 2;
  emitTri(
    flTop,
    fApex,
    bApex,
    nLeftSlope,
    slopeUv(flTop, 1, leftSlopeU),
    slopeUv(fApex, 1, leftSlopeU),
    slopeUv(bApex, 1, leftSlopeU)
  );
  emitTri(
    flTop,
    bApex,
    blOut,
    nLeftSlope,
    slopeUv(flTop, 1, leftSlopeU),
    slopeUv(bApex, 1, leftSlopeU),
    slopeUv(blOut, 1, leftSlopeU)
  );
  emitTri(
    flTop,
    blOut,
    flOut,
    nLeftSlope,
    slopeUv(flTop, 1, leftSlopeU),
    slopeUv(blOut, 1, leftSlopeU),
    slopeUv(flOut, 1, leftSlopeU)
  );

  // Right roof slope
  const nRightSlope = v3(Math.sin(alphaRad), Math.cos(alphaRad), 0);
  const rightSlopeU = leftSlopeU + (returnDepth + actualProfWidth + 20) * uvScale;
  emitTri(
    frTop,
    bApex,
    fApex,
    nRightSlope,
    slopeUv(frTop, -1, rightSlopeU),
    slopeUv(bApex, -1, rightSlopeU),
    slopeUv(fApex, -1, rightSlopeU)
  );
  emitTri(
    frTop,
    brOut,
    bApex,
    nRightSlope,
    slopeUv(frTop, -1, rightSlopeU),
    slopeUv(brOut, -1, rightSlopeU),
    slopeUv(bApex, -1, rightSlopeU)
  );
  emitTri(
    frTop,
    frOut,
    brOut,
    nRightSlope,
    slopeUv(frTop, -1, rightSlopeU),
    slopeUv(frOut, -1, rightSlopeU),
    slopeUv(brOut, -1, rightSlopeU)
  );

  // Bottom soffit at y = yEave (-Y)
  const nBottom = v3(0, -1, 0);
  const soffitU = rightSlopeU + (returnDepth + actualProfWidth + 20) * uvScale;
  const soffitUv = (p: Vec3): UV2 => ({
    u: soffitU + (p.x + halfWOuter) * uvScale,
    v: (p.z + returnDepth) * uvScale,
  });
  emitTri(flOut, blOut, flIn, nBottom, soffitUv(flOut), soffitUv(blOut), soffitUv(flIn));
  emitTri(flIn, blOut, brOut, nBottom, soffitUv(flIn), soffitUv(blOut), soffitUv(brOut));
  emitTri(flIn, brOut, frIn, nBottom, soffitUv(flIn), soffitUv(brOut), soffitUv(frIn));
  emitTri(frIn, brOut, frOut, nBottom, soffitUv(frIn), soffitUv(brOut), soffitUv(frOut));

  // Left & right 45-degree corner wedge miter caps
  const invSqrt2 = 1 / Math.SQRT2;
  const wedgeU = soffitU + spanWUv;
  const wedgeUvL = (p: Vec3): UV2 => ({
    u: wedgeU + (p.z - 0) * Math.SQRT2 * uvScale,
    v: (p.y - yEave) * uvScale,
  });
  const wedgeU2 = wedgeU + (actualProfWidth * 2 + 20) * uvScale;
  const wedgeUvR = (p: Vec3): UV2 => ({
    u: wedgeU2 + (p.z - 0) * Math.SQRT2 * uvScale,
    v: (p.y - yEave) * uvScale,
  });
  emitTri(
    flOut,
    flIn,
    flTop,
    v3(invSqrt2, 0, invSqrt2),
    wedgeUvL(flOut),
    wedgeUvL(flIn),
    wedgeUvL(flTop),
    'mitre_joint'
  );
  emitTri(
    frIn,
    frOut,
    frTop,
    v3(-invSqrt2, 0, invSqrt2),
    wedgeUvR(frIn),
    wedgeUvR(frOut),
    wedgeUvR(frTop),
    'mitre_joint'
  );

  mesh.addEdge(fApex, bApex);
  mesh.addEdge(flOut, blOut);
  mesh.addEdge(frOut, brOut);
  mesh.addEdge(flOut, flTop);
  mesh.addEdge(flTop, fApex);
  mesh.addEdge(fApex, frTop);
  mesh.addEdge(frTop, frOut);
  mesh.addEdge(blOut, bApex);
  mesh.addEdge(bApex, brOut);
  mesh.addEdge(blOut, brOut);
  mesh.addEdge(flOut, flIn);
  mesh.addEdge(flIn, frIn);
  mesh.addEdge(frIn, frOut);

  return mesh.finalize({
    operator: 'pediment',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: false,
    maxChordErrorMm: 0,
    hasApproxSplines,
    warnings,
  });
}

interface RawMeshTri {
  a: Vec3;
  b: Vec3;
  c: Vec3;
  uva: UV2;
  uvb: UV2;
  uvc: UV2;
  n: Vec3;
  elementId: string;
  elementName: string;
  semanticType?: SemanticElementType;
}

function quantKey3D(p: Vec3): string {
  return `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)},${Math.round(p.z * 1000)}`;
}

function intersectEdgeAtY(p: Vec3, q: Vec3, targetY: number): Vec3 {
  const low = p.y <= q.y ? p : q;
  const high = p.y <= q.y ? q : p;
  const dy = high.y - low.y;
  if (dy < 1e-9) return { x: low.x, y: targetY, z: low.z };
  const t = (targetY - low.y) / dy;
  return {
    x: low.x + (high.x - low.x) * t,
    y: targetY,
    z: low.z + (high.z - low.z) * t,
  };
}

function intersectVertexAtY(
  p: Vec3,
  uvP: UV2,
  q: Vec3,
  uvQ: UV2,
  targetY: number
): { pos: Vec3; uv: UV2 } {
  const lowFirst = p.y <= q.y;
  const low = lowFirst ? p : q;
  const high = lowFirst ? q : p;
  const uvLow = lowFirst ? uvP : uvQ;
  const uvHigh = lowFirst ? uvQ : uvP;
  const dy = high.y - low.y;
  if (dy < 1e-9) return { pos: { x: low.x, y: targetY, z: low.z }, uv: uvLow };
  const t = (targetY - low.y) / dy;
  return {
    pos: {
      x: low.x + (high.x - low.x) * t,
      y: targetY,
      z: low.z + (high.z - low.z) * t,
    },
    uv: {
      u: uvLow.u + (uvHigh.u - uvLow.u) * t,
      v: uvLow.v + (uvHigh.v - uvLow.v) * t,
    },
  };
}

function clipClosedTrisAboveY(
  tris: RawMeshTri[],
  clipY: number,
  uvScale: number
): RawMeshTri[] {
  const snapY = (p: Vec3): Vec3 =>
    Math.abs(p.y - clipY) < 1e-3 ? { x: p.x, y: clipY, z: p.z } : p;

  let hasAnyBelow = false;
  for (const t of tris) {
    if (
      t.a.y < clipY - 1e-3 ||
      t.b.y < clipY - 1e-3 ||
      t.c.y < clipY - 1e-3
    ) {
      hasAnyBelow = true;
      break;
    }
  }
  if (!hasAnyBelow) {
    return tris;
  }

  const candidateTris: RawMeshTri[] = [];
  for (const t of tris) {
    const a = snapY(t.a);
    const b = snapY(t.b);
    const c = snapY(t.c);

    const verts: Array<{ pos: Vec3; uv: UV2 }> = [
      { pos: a, uv: t.uva },
      { pos: b, uv: t.uvb },
      { pos: c, uv: t.uvc },
    ];
    const aboveCount =
      (a.y > clipY ? 1 : 0) + (b.y > clipY ? 1 : 0) + (c.y > clipY ? 1 : 0);

    if (aboveCount === 0) continue;

    if (a.y >= clipY && b.y >= clipY && c.y >= clipY) {
      candidateTris.push({ ...t, a, b, c });
      continue;
    }

    const polyOut: Array<{ pos: Vec3; uv: UV2 }> = [];
    for (let i = 0; i < 3; i++) {
      const curr = verts[i];
      const next = verts[(i + 1) % 3];
      const currIn = curr.pos.y >= clipY;
      const nextIn = next.pos.y >= clipY;
      if (currIn && nextIn) {
        polyOut.push(next);
      } else if (currIn && !nextIn) {
        polyOut.push(intersectVertexAtY(curr.pos, curr.uv, next.pos, next.uv, clipY));
      } else if (!currIn && nextIn) {
        polyOut.push(intersectVertexAtY(curr.pos, curr.uv, next.pos, next.uv, clipY));
        polyOut.push(next);
      }
    }

    if (polyOut.length === 3) {
      candidateTris.push({
        ...t,
        a: polyOut[0].pos,
        b: polyOut[1].pos,
        c: polyOut[2].pos,
        uva: polyOut[0].uv,
        uvb: polyOut[1].uv,
        uvc: polyOut[2].uv,
      });
    } else if (polyOut.length === 4) {
      candidateTris.push({
        ...t,
        a: polyOut[0].pos,
        b: polyOut[1].pos,
        c: polyOut[2].pos,
        uva: polyOut[0].uv,
        uvb: polyOut[1].uv,
        uvc: polyOut[2].uv,
      });
      candidateTris.push({
        ...t,
        a: polyOut[0].pos,
        b: polyOut[2].pos,
        c: polyOut[3].pos,
        uva: polyOut[0].uv,
        uvb: polyOut[2].uv,
        uvc: polyOut[3].uv,
      });
    }
  }

  const keyToVec = new Map<string, Vec3>();
  const canon = (p: Vec3): { key: string; vec: Vec3 } => {
    const key = quantKey3D(p);
    let vec = keyToVec.get(key);
    if (!vec) {
      vec = p;
      keyToVec.set(key, vec);
    }
    return { key, vec };
  };

  let maxKeptU = 0;
  let minKeptX = Infinity;
  let minKeptZ = Infinity;
  const keptTris: RawMeshTri[] = [];
  const directedEdges = new Map<string, { u: string; v: string; count: number }>();

  const addDirected = (u: string, v: string) => {
    const ek = `${u}->${v}`;
    const existing = directedEdges.get(ek);
    if (existing) {
      existing.count++;
    } else {
      directedEdges.set(ek, { u, v, count: 1 });
    }
  };

  for (const t of candidateTris) {
    const ca = canon(t.a);
    const cb = canon(t.b);
    const cc = canon(t.c);
    if (ca.key === cb.key || cb.key === cc.key || cc.key === ca.key) continue;

    const ux = cb.vec.x - ca.vec.x;
    const uy = cb.vec.y - ca.vec.y;
    const uz = cb.vec.z - ca.vec.z;
    const vx = cc.vec.x - ca.vec.x;
    const vy = cc.vec.y - ca.vec.y;
    const vz = cc.vec.z - ca.vec.z;
    const area =
      0.5 *
      Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    if (area < 1e-6) continue;

    if (t.uva.u > maxKeptU) maxKeptU = t.uva.u;
    if (t.uvb.u > maxKeptU) maxKeptU = t.uvb.u;
    if (t.uvc.u > maxKeptU) maxKeptU = t.uvc.u;
    minKeptX = Math.min(minKeptX, ca.vec.x, cb.vec.x, cc.vec.x);
    minKeptZ = Math.min(minKeptZ, ca.vec.z, cb.vec.z, cc.vec.z);

    keptTris.push({ ...t, a: ca.vec, b: cb.vec, c: cc.vec });
    addDirected(ca.key, cb.key);
    addDirected(cb.key, cc.key);
    addDirected(cc.key, ca.key);
  }

  if (keptTris.length === 0) return [];

  const revAdj = new Map<string, string[]>();
  for (const entry of directedEdges.values()) {
    const opp = directedEdges.get(`${entry.v}->${entry.u}`);
    const oppCount = opp ? opp.count : 0;
    const diff = entry.count - oppCount;
    for (let k = 0; k < diff; k++) {
      const list = revAdj.get(entry.v) ?? [];
      list.push(entry.u);
      revAdj.set(entry.v, list);
    }
  }

  const nBottom = v3(0, -1, 0);
  const capOffsetU = maxKeptU + 0.05;
  const baseMinX = Number.isFinite(minKeptX) ? minKeptX : 0;
  const baseMinZ = Number.isFinite(minKeptZ) ? minKeptZ : 0;
  const capUvOf = (p: Vec3): UV2 => ({
    u: capOffsetU + (p.x - baseMinX) * uvScale,
    v: (p.z - baseMinZ) * uvScale,
  });

  while (true) {
    let startNode: string | null = null;
    for (const [k, nexts] of revAdj.entries()) {
      if (nexts.length > 0) {
        startNode = k;
        break;
      }
    }
    if (!startNode) break;

    const loopKeys: string[] = [startNode];
    let curr = startNode;
    while (true) {
      const nexts = revAdj.get(curr);
      if (!nexts || nexts.length === 0) break;
      const next = nexts.pop()!;
      if (next === startNode) break;
      loopKeys.push(next);
      curr = next;
      if (loopKeys.length > 20000) break;
    }

    if (loopKeys.length < 3) continue;
    const pts2D: Point2D[] = loopKeys.map((k) => {
      const pv = keyToVec.get(k)!;
      return { x: pv.x, y: pv.z };
    });
    const tri2D = triangulatePolygonStrict2D(pts2D);
    if (tri2D.triangles.length < 3) continue;

    const ptByKey = new Map<string, Vec3>();
    for (const k of loopKeys) {
      ptByKey.set(k, keyToVec.get(k)!);
    }
    const resolve3D = (pt: Point2D): Vec3 => {
      const exactKey = `${Math.round(pt.x * 1000)},${Math.round(clipY * 1000)},${Math.round(pt.y * 1000)}`;
      return ptByKey.get(exactKey) ?? v3(pt.x, clipY, pt.y);
    };

    const pts3D = tri2D.points.map(resolve3D);
    for (let i = 0; i < tri2D.triangles.length; i += 3) {
      const p0 = pts3D[tri2D.triangles[i]];
      const p1 = pts3D[tri2D.triangles[i + 1]];
      const p2 = pts3D[tri2D.triangles[i + 2]];
      const uv0 = capUvOf(p0);
      const uv1 = capUvOf(p1);
      const uv2 = capUvOf(p2);
      const crY =
        (p1.z - p0.z) * (p2.x - p0.x) - (p1.x - p0.x) * (p2.z - p0.z);
      if (crY <= 0) {
        keptTris.push({
          a: p0,
          b: p1,
          c: p2,
          uva: uv0,
          uvb: uv1,
          uvc: uv2,
          n: nBottom,
          elementId: '__cap__',
          elementName: 'Торцевая грань',
          semanticType: 'caps',
        });
      } else {
        keptTris.push({
          a: p0,
          b: p2,
          c: p1,
          uva: uv0,
          uvb: uv2,
          uvc: uv1,
          n: nBottom,
          elementId: '__cap__',
          elementName: 'Торцевая грань',
          semanticType: 'caps',
        });
      }
    }
  }

  return keptTris;
}

function buildSlopedGableArmMesh(
  sub: Profile2D,
  side: 'left' | 'right',
  halfW: number,
  axisMinX: number,
  actualProfWidth: number,
  fullHeight: number,
  rakingMaxPy: number,
  topSlopeYAtApex: number,
  alphaRad: number,
  clipY: number,
  lod: LodConfig,
  pxPerMm: number,
  downgraded: boolean,
  warnings: string[],
  exportParams?: ExportTessellationParams
): TessellationResult {
  const uvScale = getUvScalePerMm({ exportParams });
  const signX = side === 'left' ? -1 : 1;
  const tanA = Math.tan(alphaRad);
  const cosA = Math.cos(alphaRad);
  const sinA = Math.sin(alphaRad);
  const slopeUpDir = v3(signX * -cosA, sinA, 0);
  const armSemantic: SemanticElementType =
    side === 'left' ? 'raking_cornice_left' : 'raking_cornice_right';
  const armVOffset = (side === 'left' ? 0 : (halfW + actualProfWidth) * 1.5 + 100) * uvScale;

  const sampled = buildSampledProfile(sub, pxPerMm, lod, false);
  const isClosed = sub.closed && sampled.closedLoop.length >= 3;
  const loopArea = isClosed ? signedArea2D(sampled.closedLoop) : -1;
  const normalSign = loopArea >= 0 ? 1 : -1;

  const mapCorner = (rawX: number, localPy: number): Vec3 => {
    const localX = rawX - axisMinX;
    const y =
      localPy >= rakingMaxPy - 1e-4
        ? fullHeight + Math.max(0, actualProfWidth - localX) * tanA
        : localPy;
    return v3(signX * (halfW + localX), y, localX);
  };

  const mapApex = (rawX: number, localPy: number): Vec3 => {
    const localX = rawX - axisMinX;
    const y =
      localPy >= rakingMaxPy - 1e-4
        ? topSlopeYAtApex
        : localPy + (halfW + localX) * tanA;
    return v3(0, y, localX);
  };

  const mapLeftEnd = side === 'left' ? mapCorner : mapApex;
  const mapRightEnd = side === 'left' ? mapApex : mapCorner;

  const slopeVOf = (p: Vec3): number =>
    armVOffset +
    (v3Dot(v3Sub(p, v3(signX * (halfW + actualProfWidth), 0, 0)), slopeUpDir) +
      actualProfWidth * 2) *
      uvScale;

  const rawTris: RawMeshTri[] = [];
  const allSegs = [...sub.segments, ...sub.closingSegments];
  const creaseTable = buildSegmentCreaseTable(
    allSegs,
    sub.bounds.minY,
    pxPerMm,
    lod,
    isClosed
  );

  let maxWallUMm = 0;
  for (const entry of creaseTable) {
    const { seg, pts, uMm } = entry;
    for (let p = 0; p < pts.length - 1; p++) {
      const a = pts[p];
      const b = pts[p + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-6) continue;

      const uA = (uMm[p] ?? 0) * uvScale;
      const uB = (uMm[p + 1] ?? uMm[p] ?? 0) * uvScale;
      if ((uMm[p + 1] ?? 0) > maxWallUMm) maxWallUMm = uMm[p + 1] ?? 0;

      const p00 = mapLeftEnd(a.x, a.y);
      const p10 = mapLeftEnd(b.x, b.y);
      const p11 = mapRightEnd(b.x, b.y);
      const p01 = mapRightEnd(a.x, a.y);

      const uv00: UV2 = { u: uA, v: slopeVOf(p00) };
      const uv10: UV2 = { u: uB, v: slopeVOf(p10) };
      const uv11: UV2 = { u: uB, v: slopeVOf(p11) };
      const uv01: UV2 = { u: uA, v: slopeVOf(p01) };

      const q00 = p00;
      const q10 = normalSign >= 0 ? p01 : p10;
      const q11 = p11;
      const q01 = normalSign >= 0 ? p10 : p01;

      const quv00 = uv00;
      const quv10 = normalSign >= 0 ? uv01 : uv10;
      const quv11 = uv11;
      const quv01 = normalSign >= 0 ? uv10 : uv01;

      const addQuadFace = (
        v0: Vec3,
        v1: Vec3,
        v2: Vec3,
        v3p: Vec3,
        q0: UV2,
        q1: UV2,
        q2: UV2,
        q3: UV2
      ) => {
        const computeTriN = (t0: Vec3, t1: Vec3, t2: Vec3) =>
          v3Norm(v3Cross(v3Sub(t1, t0), v3Sub(t2, t0)));
        rawTris.push({
          a: v0,
          b: v1,
          c: v2,
          uva: q0,
          uvb: q1,
          uvc: q2,
          n: computeTriN(v0, v1, v2),
          elementId: seg.elementId,
          elementName: seg.elementName,
          semanticType: armSemantic,
        });
        rawTris.push({
          a: v0,
          b: v2,
          c: v3p,
          uva: q0,
          uvb: q2,
          uvc: q3,
          n: computeTriN(v0, v2, v3p),
          elementId: seg.elementId,
          elementName: seg.elementName,
          semanticType: armSemantic,
        });
      };

      addQuadFace(q00, q10, q11, q01, quv00, quv10, quv11, quv01);
    }
  }

  if (isClosed) {
    let capCursorU = maxWallUMm * uvScale + 0.05;
    const emitCap = (
      mapFn: (rawX: number, localPy: number) => Vec3,
      desiredNorm: Vec3,
      capSemantic: SemanticElementType
    ) => {
      const cap2D = sampled.closedLoop.map((pt) => {
        const p3 = mapFn(pt.x, pt.y);
        return { x: pt.x - axisMinX, y: p3.y, p3 };
      });
      const tri = triangulatePolygonStrict2D(
        cap2D.map((d) => ({ x: d.x, y: d.y }))
      );
      if (tri.triangles.length < 3) return;
      const pts3D = tri.points.map((pt) => {
        const found = cap2D.find(
          (d) => Math.hypot(d.x - pt.x, d.y - pt.y) < 1e-4
        );
        return found ? found.p3 : mapFn(pt.x + axisMinX, pt.y);
      });
      let minCX = Infinity;
      let maxCX = -Infinity;
      let minCY = Infinity;
      for (const pt of tri.points) {
        if (pt.x < minCX) minCX = pt.x;
        if (pt.x > maxCX) maxCX = pt.x;
        if (pt.y < minCY) minCY = pt.y;
      }
      const capUOff = capCursorU;
      capCursorU += Math.max(0.01, (maxCX - minCX) * uvScale) + 0.05;
      const capUvAt = (idxPt: Point2D): UV2 => ({
        u: capUOff + (idxPt.x - minCX) * uvScale,
        v: (idxPt.y - minCY) * uvScale,
      });

      const nCap = v3Norm(desiredNorm);
      for (let i = 0; i < tri.triangles.length; i += 3) {
        const idx0 = tri.triangles[i];
        const idx1 = tri.triangles[i + 1];
        const idx2 = tri.triangles[i + 2];
        const p0 = pts3D[idx0];
        const p1 = pts3D[idx1];
        const p2 = pts3D[idx2];
        const u0 = capUvAt(tri.points[idx0]);
        const u1 = capUvAt(tri.points[idx1]);
        const u2 = capUvAt(tri.points[idx2]);
        const cr = v3Cross(v3Sub(p1, p0), v3Sub(p2, p0));
        if (v3Dot(cr, nCap) >= 0) {
          rawTris.push({
            a: p0,
            b: p1,
            c: p2,
            uva: u0,
            uvb: u1,
            uvc: u2,
            n: nCap,
            elementId: '__cap__',
            elementName: 'Торцевая грань',
            semanticType: capSemantic,
          });
        } else {
          rawTris.push({
            a: p0,
            b: p2,
            c: p1,
            uva: u0,
            uvb: u2,
            uvc: u1,
            n: nCap,
            elementId: '__cap__',
            elementName: 'Торцевая грань',
            semanticType: capSemantic,
          });
        }
      }
    };

    const invSqrt2 = 1 / Math.SQRT2;
    if (side === 'left') {
      emitCap(mapCorner, v3(-invSqrt2, 0, -invSqrt2), 'mitre_joint');
      emitCap(mapApex, v3(1, 0, 0), 'caps');
    } else {
      emitCap(mapApex, v3(-1, 0, 0), 'caps');
      emitCap(mapCorner, v3(invSqrt2, 0, -invSqrt2), 'mitre_joint');
    }
  }

  const clippedTris = clipClosedTrisAboveY(rawTris, clipY, uvScale);
  const mesh = new MeshAccumulator('pediment', exportParams);
  for (const t of clippedTris) {
    mesh.addTriangle(
      mesh.addVertex(t.a, t.n, t.uva),
      mesh.addVertex(t.b, t.n, t.uvb),
      mesh.addVertex(t.c, t.n, t.uvc),
      t.elementId,
      t.elementName,
      1e-6,
      t.semanticType
    );
  }

  const clipLineAboveY = (p0: Vec3, p1: Vec3) => {
    const a = Math.abs(p0.y - clipY) < 1e-3 ? v3(p0.x, clipY, p0.z) : p0;
    const b = Math.abs(p1.y - clipY) < 1e-3 ? v3(p1.x, clipY, p1.z) : p1;
    if (a.y < clipY && b.y < clipY) return;
    if (a.y >= clipY && b.y >= clipY) {
      mesh.addEdge(a, b);
      return;
    }
    const mid = intersectEdgeAtY(a, b, clipY);
    if (a.y >= clipY) mesh.addEdge(a, mid);
    else mesh.addEdge(mid, b);
  };

  for (const entry of creaseTable) {
    const { pts, isCrease } = entry;
    for (let p = 0; p < pts.length - 1; p++) {
      clipLineAboveY(
        mapLeftEnd(pts[p].x, pts[p].y),
        mapLeftEnd(pts[p + 1].x, pts[p + 1].y)
      );
      clipLineAboveY(
        mapRightEnd(pts[p].x, pts[p].y),
        mapRightEnd(pts[p + 1].x, pts[p + 1].y)
      );
    }
    for (let p = 0; p < pts.length; p++) {
      if (!isCrease[p]) continue;
      clipLineAboveY(
        mapLeftEnd(pts[p].x, pts[p].y),
        mapRightEnd(pts[p].x, pts[p].y)
      );
    }
  }

  return mesh.finalize({
    operator: 'pediment',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: downgraded,
    maxChordErrorMm: sampled.maxChordErrorMm,
    hasApproxSplines: sub.hasApproxSplines,
    warnings,
  });
}

function cross2D(a: Point2D, b: Point2D, c: Point2D): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function dist2D(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function segmentsProperlyIntersect2D(
  a: Point2D,
  b: Point2D,
  c: Point2D,
  d: Point2D
): boolean {
  const eps = 1e-4;
  const d1 = cross2D(c, d, a);
  const d2 = cross2D(c, d, b);
  const d3 = cross2D(a, b, c);
  const d4 = cross2D(a, b, d);
  return (
    ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) &&
    ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))
  );
}

function onSegment2D(a: Point2D, b: Point2D, p: Point2D, tol = 1e-3): boolean {
  const len = dist2D(a, b);
  if (len < 1e-6) return dist2D(a, p) <= tol;
  const area2 = Math.abs(cross2D(a, b, p));
  if (area2 > tol * len) return false;
  const minX = Math.min(a.x, b.x) - tol;
  const maxX = Math.max(a.x, b.x) + tol;
  const minY = Math.min(a.y, b.y) - tol;
  const maxY = Math.max(a.y, b.y) + tol;
  return p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;
}

function segmentsIntersectInclusive2D(
  a: Point2D,
  b: Point2D,
  c: Point2D,
  d: Point2D
): boolean {
  if (segmentsProperlyIntersect2D(a, b, c, d)) return true;
  return (
    onSegment2D(c, d, a) ||
    onSegment2D(c, d, b) ||
    onSegment2D(a, b, c) ||
    onSegment2D(a, b, d)
  );
}

function signedPolyArea2D(pts: Point2D[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % pts.length];
    s += p0.x * p1.y - p1.x * p0.y;
  }
  return s * 0.5;
}

/**
 * Validates that two 3D line segments lie in a common plane and computes the simple
 * planar polygon (triangle or quadrilateral) bounded between them.
 */
export function computeTympanumFromEdges(
  edgeA: Vec3Segment,
  edgeB: Vec3Segment
): TympanumComputationResult {
  const d1 = v3Sub(edgeA.b, edgeA.a);
  const d2 = v3Sub(edgeB.b, edgeB.a);
  const len1 = v3Len(d1);
  const len2 = v3Len(d2);
  if (len1 < 1e-2 || len2 < 1e-2) {
    return { valid: false, reason: 'Выбранное ребро слишком короткое.' };
  }

  const sameDir =
    v3Len(v3Sub(edgeA.a, edgeB.a)) < 0.05 &&
    v3Len(v3Sub(edgeA.b, edgeB.b)) < 0.05;
  const revDir =
    v3Len(v3Sub(edgeA.a, edgeB.b)) < 0.05 &&
    v3Len(v3Sub(edgeA.b, edgeB.a)) < 0.05;
  if (sameDir || revDir) {
    return { valid: false, reason: 'Выберите два разных ребра.' };
  }

  const u1 = v3Scale(d1, 1 / len1);
  const u2 = v3Scale(d2, 1 / len2);
  const cross = v3Cross(u1, u2);
  const crossLen = v3Len(cross);
  const coplanarTol = Math.max(0.25, Math.min(1.0, 1e-3 * Math.max(len1, len2)));

  let normal: Vec3;
  let origin: Vec3;

  if (crossLen > 1e-3) {
    normal = v3Scale(cross, 1 / crossLen);
    const planeDist = Math.abs(v3Dot(v3Sub(edgeB.a, edgeA.a), normal));
    if (planeDist > coplanarTol) {
      return {
        valid: false,
        reason: 'Выбранные рёбра не лежат в одной плоскости.',
      };
    }
    origin = v3Scale(v3Add(edgeA.a, edgeB.a), 0.5);
  } else {
    const diff = v3Sub(edgeB.a, edgeA.a);
    const perp = v3Sub(diff, v3Scale(u1, v3Dot(diff, u1)));
    const perpLen = v3Len(perp);
    if (perpLen <= 0.1) {
      return {
        valid: false,
        reason: 'Выбранные рёбра лежат на одной прямой и не образуют плоскость.',
      };
    }
    normal = v3Norm(v3Cross(u1, perp));
    const endDist = Math.abs(v3Dot(v3Sub(edgeB.b, edgeA.a), normal));
    if (endDist > coplanarTol) {
      return {
        valid: false,
        reason: 'Выбранные рёбра не лежат в одной плоскости.',
      };
    }
    origin = edgeA.a;
  }

  // Canonicalize normal sign (+Z > +Y > +X preference)
  if (
    (Math.abs(normal.z) >= 0.4 && normal.z < 0) ||
    (Math.abs(normal.z) < 0.4 &&
      Math.abs(normal.y) >= 0.4 &&
      normal.y < 0) ||
    (Math.abs(normal.z) < 0.4 &&
      Math.abs(normal.y) < 0.4 &&
      normal.x < 0)
  ) {
    normal = v3Scale(normal, -1);
  }

  const uAxis = u1;
  const vAxis = v3Norm(v3Cross(normal, uAxis));

  const project2D = (p: Vec3): Point2D => {
    const rel = v3Sub(p, origin);
    return {
      x: v3Dot(rel, uAxis),
      y: v3Dot(rel, vAxis),
    };
  };
  const lift3D = (pt: Point2D): Vec3 =>
    v3Add(origin, v3Add(v3Scale(uAxis, pt.x), v3Scale(vAxis, pt.y)));

  const pA1 = project2D(edgeA.a);
  const pB1 = project2D(edgeA.b);
  const pA2 = project2D(edgeB.a);
  const pB2 = project2D(edgeB.b);

  if (segmentsProperlyIntersect2D(pA1, pB1, pA2, pB2)) {
    return {
      valid: false,
      reason: 'Выбранные рёбра пересекаются внутри отрезков.',
    };
  }

  const dedupLoop = (raw: Point2D[]): Point2D[] => {
    const out: Point2D[] = [];
    const mergeEps = 0.25;
    for (const p of raw) {
      if (out.length === 0 || dist2D(out[out.length - 1], p) > mergeEps) {
        out.push(p);
      }
    }
    if (out.length >= 2 && dist2D(out[0], out[out.length - 1]) <= mergeEps) {
      out.pop();
    }
    return out;
  };

  const isSimplePoly = (poly: Point2D[]): boolean => {
    if (poly.length < 3) return false;
    if (Math.abs(signedPolyArea2D(poly)) <= 1.0) return false;
    if (poly.length === 3) return true;
    // Opposite edges must not intersect
    if (
      segmentsIntersectInclusive2D(poly[0], poly[1], poly[2], poly[3]) ||
      segmentsIntersectInclusive2D(poly[1], poly[2], poly[3], poly[0])
    ) {
      return false;
    }
    // Reject 180-degree collinear foldbacks at any vertex
    for (let i = 0; i < poly.length; i++) {
      const prev = poly[(i - 1 + poly.length) % poly.length];
      const curr = poly[i];
      const next = poly[(i + 1) % poly.length];
      const e1x = prev.x - curr.x;
      const e1y = prev.y - curr.y;
      const e2x = next.x - curr.x;
      const e2y = next.y - curr.y;
      const l1 = Math.hypot(e1x, e1y);
      const l2 = Math.hypot(e2x, e2y);
      if (l1 < 1e-3 || l2 < 1e-3) return false;
      const c = Math.abs(e1x * e2y - e1y * e2x);
      if (c <= 1e-3 * l1 * l2 && e1x * e2x + e1y * e2y > 0) {
        return false;
      }
    }
    return true;
  };

  const candidates = [
    dedupLoop([pA1, pB1, pB2, pA2]),
    dedupLoop([pA1, pB1, pA2, pB2]),
  ]
    .filter(isSimplePoly)
    .map((poly) => {
      const area = Math.abs(signedPolyArea2D(poly));
      const perim = poly.reduce(
        (acc, p, idx) => acc + dist2D(p, poly[(idx + 1) % poly.length]),
        0
      );
      return { poly, area, perim };
    });

  if (candidates.length === 0) {
    return {
      valid: false,
      reason: 'Выбранные рёбра не образуют корректный замкнутый контур.',
    };
  }

  // Prefer simple loop with larger area (or shorter perimeter on equal area)
  candidates.sort((a, b) => b.area - a.area || a.perim - b.perim);
  const chosen = candidates[0];
  const ordered2D =
    signedPolyArea2D(chosen.poly) >= 0
      ? chosen.poly
      : [...chosen.poly].reverse();

  return {
    valid: true,
    polygon: ordered2D.map(lift3D),
    normal,
    uAxis,
    vAxis,
    origin,
    areaMm2: chosen.area,
  };
}

function buildCustomTympanumPart(
  spec: PedimentTympanumSpec,
  lod: LodConfig,
  hasApproxSplines: boolean,
  warnings: string[],
  exportParams?: ExportTessellationParams
): TessellationResult | null {
  const computed = computeTympanumFromEdges(spec.edgeA, spec.edgeB);
  if (!computed.valid) return null;

  const { polygon, normal, uAxis, vAxis, origin } = computed;
  const uvScale = getUvScalePerMm({ exportParams });

  const pts2D: Point2D[] = polygon.map((p) => {
    const rel = v3Sub(p, origin);
    return {
      x: v3Dot(rel, uAxis),
      y: v3Dot(rel, vAxis),
    };
  });

  const tri = triangulatePolygon2D(pts2D);
  if (tri.triangles.length < 3) return null;

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  for (const pt of tri.points) {
    if (pt.x < minU) minU = pt.x;
    if (pt.x > maxU) maxU = pt.x;
    if (pt.y < minV) minV = pt.y;
  }
  const spanUMm = Math.max(1, maxU - minU);
  const backOffsetU = (spanUMm + 20) * uvScale;

  const points3D = tri.points.map((pt) =>
    v3Add(origin, v3Add(v3Scale(uAxis, pt.x), v3Scale(vAxis, pt.y)))
  );

  const mesh = new MeshAccumulator('pediment', exportParams);
  const elementId = `__tympanum_${spec.id}`;
  const elementName = 'Тимпан';

  const frontVerts = tri.points.map((pt, i) =>
    mesh.addVertex(points3D[i], normal, {
      u: (pt.x - minU) * uvScale,
      v: (pt.y - minV) * uvScale,
    })
  );
  const negNormal = v3Scale(normal, -1);
  const backVerts = tri.points.map((pt, i) =>
    mesh.addVertex(points3D[i], negNormal, {
      u: backOffsetU + (maxU - pt.x) * uvScale,
      v: (pt.y - minV) * uvScale,
    })
  );

  for (let i = 0; i < tri.triangles.length; i += 3) {
    const i0 = tri.triangles[i];
    const i1 = tri.triangles[i + 1];
    const i2 = tri.triangles[i + 2];
    mesh.addTriangle(
      frontVerts[i0],
      frontVerts[i1],
      frontVerts[i2],
      elementId,
      elementName,
      1e-6,
      'tympanum'
    );
    mesh.addTriangle(
      backVerts[i0],
      backVerts[i2],
      backVerts[i1],
      elementId,
      elementName,
      1e-6,
      'tympanum'
    );
  }

  for (let i = 0; i < points3D.length; i++) {
    mesh.addEdge(points3D[i], points3D[(i + 1) % points3D.length]);
  }

  return mesh.finalize({
    operator: 'pediment',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: false,
    maxChordErrorMm: 0,
    hasApproxSplines,
    warnings,
  });
}

export function isHorizontalEdge3D(a: Vec3, b: Vec3): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-2) return false;
  return Math.abs(dy) <= Math.max(0.25, len * 1e-3);
}

/**
 * Computes a sloped drip ("Наклонный слезник") plane spanned between a selected horizontal 3D edge
 * and a parallel segment offset by `distanceMm` and tilted by `angleDeg` relative to the
 * horizontal XZ plane.
 */
export function computeSlopedDripFromEdge(
  edge: Vec3Segment,
  distanceMm: number,
  angleDeg: number,
  flipSide = false
): SlopedDripComputationResult {
  const d1 = v3Sub(edge.b, edge.a);
  const len = v3Len(d1);
  if (len < 1e-2) {
    return { valid: false, reason: 'Выбранное ребро слишком короткое.' };
  }
  if (!isHorizontalEdge3D(edge.a, edge.b)) {
    return {
      valid: false,
      reason: 'Для «Наклонного слезника» выберите горизонтальное ребро.',
    };
  }
  if (!Number.isFinite(distanceMm) || distanceMm < 0.5) {
    return {
      valid: false,
      reason: 'Расстояние между отрезком и ребром должно быть не менее 0,5 мм.',
    };
  }
  if (!Number.isFinite(angleDeg) || Math.abs(angleDeg) >= 89.9) {
    return {
      valid: false,
      reason: 'Угол наклона должен быть строго в пределах от -89° до +89°.',
    };
  }

  const u = v3Scale(d1, 1 / len);
  const horizLen = Math.hypot(u.x, u.z);
  const mid = v3Scale(v3Add(edge.a, edge.b), 0.5);

  let hx: number;
  let hz: number;
  if (horizLen > 1e-4) {
    hx = u.z / horizLen;
    hz = -u.x / horizLen;
    if (Math.abs(hz) >= Math.abs(hx)) {
      const wantNegZ = mid.z >= -1e-2;
      if ((wantNegZ && hz > 0) || (!wantNegZ && hz < 0)) {
        hx = -hx;
        hz = -hz;
      }
    } else {
      if (Math.abs(mid.x) > 1e-2) {
        if (hx * mid.x > 0) {
          hx = -hx;
          hz = -hz;
        }
      } else if (hx < 0) {
        hx = -hx;
        hz = -hz;
      }
    }
    if (flipSide) {
      hx = -hx;
      hz = -hz;
    }
  } else {
    hx = 0;
    hz = flipSide ? 1 : -1;
  }

  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const offsetDir = v3Norm(v3(hx * cosA, sinA, hz * cosA));

  const crossProd = v3Cross(u, offsetDir);
  const crossLen = v3Len(crossProd);
  if (crossLen < 1e-3) {
    return {
      valid: false,
      reason: 'Невозможно построить плоскость под этим углом для данного ребра.',
    };
  }

  const offsetVec = v3Scale(offsetDir, distanceMm / crossLen);
  const offsetEdge: Vec3Segment = {
    a: v3Add(edge.a, offsetVec),
    b: v3Add(edge.b, offsetVec),
  };

  let normal = v3Scale(crossProd, 1 / crossLen);
  if (
    (Math.abs(normal.y) >= 0.4 && normal.y < 0) ||
    (Math.abs(normal.y) < 0.4 &&
      Math.abs(normal.z) >= 0.4 &&
      normal.z < 0) ||
    (Math.abs(normal.y) < 0.4 &&
      Math.abs(normal.z) < 0.4 &&
      normal.x < 0)
  ) {
    normal = v3Scale(normal, -1);
  }

  const origin = edge.a;
  const uAxis = u;
  const vAxis = v3Norm(v3Cross(normal, uAxis));

  const raw3D: [Vec3, Vec3, Vec3, Vec3] = [
    edge.a,
    edge.b,
    offsetEdge.b,
    offsetEdge.a,
  ];
  const pts2D: Point2D[] = raw3D.map((p) => {
    const rel = v3Sub(p, origin);
    return {
      x: v3Dot(rel, uAxis),
      y: v3Dot(rel, vAxis),
    };
  });

  const signedArea = signedPolyArea2D(pts2D);
  const areaMm2 = Math.abs(signedArea);
  if (areaMm2 <= 1.0) {
    return {
      valid: false,
      reason: 'Площадь плоскости слишком мала для построения.',
    };
  }

  const ordered3D: [Vec3, Vec3, Vec3, Vec3] =
    signedArea >= 0
      ? raw3D
      : [raw3D[3], raw3D[2], raw3D[1], raw3D[0]];

  return {
    valid: true,
    offsetEdge,
    polygon: ordered3D,
    normal,
    uAxis,
    vAxis,
    origin,
    areaMm2,
  };
}

function buildSlopedDripPart(
  spec: PedimentSlopedDripSpec,
  lod: LodConfig,
  hasApproxSplines: boolean,
  warnings: string[],
  exportParams?: ExportTessellationParams
): TessellationResult | null {
  const computed = computeSlopedDripFromEdge(
    spec.edge,
    spec.distanceMm,
    spec.angleDeg,
    Boolean(spec.flipSide)
  );
  if (!computed.valid) return null;

  const { polygon, normal, uAxis, vAxis, origin } = computed;
  const uvScale = getUvScalePerMm({ exportParams });

  const pts2D: Point2D[] = polygon.map((p) => {
    const rel = v3Sub(p, origin);
    return {
      x: v3Dot(rel, uAxis),
      y: v3Dot(rel, vAxis),
    };
  });

  const tri = triangulatePolygon2D(pts2D);
  if (tri.triangles.length < 3) return null;

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  for (const pt of tri.points) {
    if (pt.x < minU) minU = pt.x;
    if (pt.x > maxU) maxU = pt.x;
    if (pt.y < minV) minV = pt.y;
  }
  const spanUMm = Math.max(1, maxU - minU);
  const backOffsetU = (spanUMm + 20) * uvScale;

  const points3D = tri.points.map((pt) =>
    v3Add(origin, v3Add(v3Scale(uAxis, pt.x), v3Scale(vAxis, pt.y)))
  );

  const mesh = new MeshAccumulator('pediment', exportParams);
  const elementId = `__sloped_drip_${spec.id}`;
  const elementName = 'Наклонный слезник';

  const frontVerts = tri.points.map((pt, i) =>
    mesh.addVertex(points3D[i], normal, {
      u: (pt.x - minU) * uvScale,
      v: (pt.y - minV) * uvScale,
    })
  );
  const negNormal = v3Scale(normal, -1);
  const backVerts = tri.points.map((pt, i) =>
    mesh.addVertex(points3D[i], negNormal, {
      u: backOffsetU + (maxU - pt.x) * uvScale,
      v: (pt.y - minV) * uvScale,
    })
  );

  for (let i = 0; i < tri.triangles.length; i += 3) {
    const i0 = tri.triangles[i];
    const i1 = tri.triangles[i + 1];
    const i2 = tri.triangles[i + 2];
    mesh.addTriangle(
      frontVerts[i0],
      frontVerts[i1],
      frontVerts[i2],
      elementId,
      elementName,
      1e-6,
      'horizontal_cornice'
    );
    mesh.addTriangle(
      backVerts[i0],
      backVerts[i2],
      backVerts[i1],
      elementId,
      elementName,
      1e-6,
      'horizontal_cornice'
    );
  }

  for (let i = 0; i < points3D.length; i++) {
    mesh.addEdge(points3D[i], points3D[(i + 1) % points3D.length]);
  }

  return mesh.finalize({
    operator: 'pediment',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: false,
    maxChordErrorMm: 0,
    hasApproxSplines,
    warnings,
  });
}

/**
 * Builds a complete watertight 3D Vignola classical pediment assembly (horizontal cornice +
 * left & right sloped raking cornices) supporting both exact bisector mitre joints (`'mitre'`)
 * and Vignola optical vertical-projection joints (`'vignola'`), as well as Denticular (Section RS)
 * and Mutular (Section VX) profiles.
 */
export function buildPedimentMesh(
  profile: Profile2D,
  params: PedimentParams
): TessellationResult {
  const width = Math.max(40, params.pedimentWidth || 1600);
  const angleDeg = Math.max(2, Math.min(60, params.pedimentAngle || 22.5));
  const moldingMode = params.moldingMode ?? 'denticular';
  const jointMode = params.jointMode ?? 'mitre';

  const alphaRad = (angleDeg * Math.PI) / 180;
  const halfW = width * 0.5;
  const apexY = halfW * Math.tan(alphaRad);

  const pLeft = v3(-halfW, 0, 0);
  const pRight = v3(halfW, 0, 0);
  const pApex = v3(0, apexY, 0);

  // Subtle architectural distinction for mutular Section VX:
  // widen profile overhang step slightly on top fillet if profile has >= 2 segments,
  // preserving exact segment count & continuity.
  let workingProfile = profile;
  if (moldingMode === 'mutular' && profile.segments.length >= 2) {
    const first = profile.segments[0];
    const isHorizTop =
      first.kind === 'line' && Math.abs(first.end.y - first.start.y) < 1e-4;
    if (isHorizTop) {
      const bonusOut = Math.min(6, Math.max(1, profile.partMm * 0.15));
      const newSegs = profile.segments.map((s, idx) => {
        if (idx === 0) {
          return {
            ...s,
            end: { x: s.end.x + bonusOut, y: s.end.y },
          };
        }
        if (idx === 1) {
          return {
            ...s,
            start: { x: s.start.x + bonusOut, y: s.start.y },
          };
        }
        return s;
      });
      let newMaxX = profile.bounds.maxX;
      for (const s of newSegs) {
        if (s.start.x > newMaxX) newMaxX = s.start.x;
        if (s.end.x > newMaxX) newMaxX = s.end.x;
      }
      const candidateProfile: Profile2D = {
        ...profile,
        segments: newSegs,
        bounds: {
          ...profile.bounds,
          maxX: newMaxX,
          widthMm: Math.max(0, newMaxX - profile.bounds.minX),
        },
      };
      if (validateProfile(newSegs, profile.closingSegments).isValid) {
        workingProfile = candidateProfile;
      }
    }
  }

  // In 'vignola' mode, raking normal thickness scales by cos(alpha) so plumb vertical cuts at
  // +/-W/2 and apex (x=0) match horizontal height H exactly (vertical up = (0, 1, 0)).
  // In 'mitre' mode, bisector cuts at +/-W/2 use up = (±tan(alpha/2), 1, 0) and apex vertical
  // cut uses up = (0, 1/cos(alpha), 0), keeping unscaled cornice thickness H on all three arms.
  const dxMitre = jointMode === 'vignola' ? 0 : Math.tan(alphaRad * 0.5);
  const apexScaleY =
    jointMode === 'vignola' ? 1 : 1 / Math.max(1e-4, Math.cos(alphaRad));

  const fLeft = {
    origin: pLeft,
    right: v3(0, 0, 1),
    up: v3(-dxMitre, 1, 0),
    tangent: v3(1, 0, 0),
  };
  const fRight = {
    origin: pRight,
    right: v3(0, 0, 1),
    up: v3(dxMitre, 1, 0),
    tangent: v3(-Math.cos(alphaRad), Math.sin(alphaRad), 0),
  };
  const fApex = {
    origin: pApex,
    right: v3(0, 0, 1),
    up: v3(0, apexScaleY, 0),
    tangent: v3(-Math.cos(alphaRad), -Math.sin(alphaRad), 0),
  };

  const pxPerMm = params.pxPerMm ?? 4;
  const returnDepth = Math.max(0, params.returnDepthMm ?? 0);
  const hasReturn = returnDepth > 1e-3;
  const explicitPlacements = params.elementPlacements ?? {};
  const hasCustomPlacement = workingProfile.segments.some((s) => {
    const p = explicitPlacements[s.elementId];
    return p === 'top' || p === 'bottom';
  });

  if (!hasCustomPlacement && !hasReturn) {
    const basePediment = sweepMitreProfile(
      workingProfile,
      [pLeft, pRight, pApex],
      [pLeft, pRight, pApex],
      {
        ...params,
        closedPath: true,
        planarXY: true,
        orient: 'tangent',
        frameSemantics: [
          'horizontal_cornice',
          'raking_cornice_right',
          'raking_cornice_left',
        ],
        customFrames: [fLeft, fRight, fApex],
      }
    );
    const customSpecs = params.tympanums ?? [];
    const dripSpecs = params.slopedDrips ?? [];
    if (customSpecs.length === 0 && dripSpecs.length === 0) {
      return basePediment;
    }
    const baseLod = getLodConfig(basePediment.meta.lodLevel);
    const customParts: TessellationResult[] = [];
    for (const spec of customSpecs) {
      const part = buildCustomTympanumPart(
        spec,
        baseLod,
        workingProfile.hasApproxSplines,
        [],
        params.exportParams
      );
      if (part) customParts.push(part);
    }
    for (const drip of dripSpecs) {
      const part = buildSlopedDripPart(
        drip,
        baseLod,
        workingProfile.hasApproxSplines,
        [],
        params.exportParams
      );
      if (part) customParts.push(part);
    }
    if (customParts.length === 0) {
      return basePediment;
    }
    return mergeTessellationResults([basePediment, ...customParts], {
      operator: 'pediment',
      lodLevel: basePediment.meta.lodLevel,
      effectiveTargetSegmentPx: basePediment.meta.effectiveTargetSegmentPx,
      lodDowngraded: basePediment.meta.lodDowngraded,
      hasApproxSplines: workingProfile.hasApproxSplines,
      warnings: basePediment.meta.warnings,
      exportParams: params.exportParams,
    });
  }

  const { lod, downgraded } = buildAdaptiveLodWithBudget(params, (candidate) => {
    const s = buildSampledProfile(workingProfile, pxPerMm, candidate, false);
    return s.vertices.length * (hasReturn ? 8 : 6);
  });

  const warnings = workingProfile.validation.warnings.map((w) => w.message);
  if (!workingProfile.validation.isValid) {
    return buildEmptyResult(
      'pediment',
      workingProfile,
      lod,
      [...workingProfile.validation.errors.map((e) => e.message), ...warnings],
      params
    );
  }

  // Resolve per-segment placement; bridge untouched zero-height steps between identical neighbors
  const segCount = workingProfile.segments.length;
  const resolvedPlacements: PedimentElementPlacement[] = new Array(segCount).fill('both');
  for (let i = 0; i < segCount; i++) {
    const s = workingProfile.segments[i];
    resolvedPlacements[i] = explicitPlacements[s.elementId] ?? 'both';
  }
  for (let i = 0; i < segCount; i++) {
    const s = workingProfile.segments[i];
    if (
      explicitPlacements[s.elementId] === undefined &&
      s.kind === 'line' &&
      Math.abs(s.end.y - s.start.y) < 1e-4
    ) {
      let prevP: PedimentElementPlacement | null = null;
      for (let j = i - 1; j >= 0; j--) {
        const sj = workingProfile.segments[j];
        if (Math.abs(sj.end.y - sj.start.y) >= 1e-4) {
          prevP = resolvedPlacements[j];
          break;
        }
      }
      let nextP: PedimentElementPlacement | null = null;
      for (let j = i + 1; j < segCount; j++) {
        const sj = workingProfile.segments[j];
        if (Math.abs(sj.end.y - sj.start.y) >= 1e-4) {
          nextP = resolvedPlacements[j];
          break;
        }
      }
      if (prevP && nextP && prevP === nextP) {
        resolvedPlacements[i] = prevP;
      }
    }
  }

  const blocks: Array<{
    placement: PedimentElementPlacement;
    segments: ProfileSegment2D[];
  }> = [];
  for (let i = 0; i < segCount; i++) {
    const seg = workingProfile.segments[i];
    const placement = resolvedPlacements[i];
    const prev = blocks[blocks.length - 1];
    if (prev && prev.placement === placement) {
      prev.segments.push(seg);
    } else {
      blocks.push({ placement, segments: [seg] });
    }
  }

  const axisMinX = workingProfile.bounds.minX;
  const axisMinY = workingProfile.bounds.minY;
  const parts: TessellationResult[] = [];
  const commonSubOpts: TessellationOptions = {
    lodLevel: lod.level,
    pxPerMm,
    mobileMode: params.mobileMode,
    economyMode: params.economyMode,
    targetSegmentPxOverride: lod.targetSegmentPx,
    exportParams: params.exportParams,
  };

  // U-shaped ("П-образный") horizontal sweep path when 90° corner returns are active
  const pLeftBack = v3(-halfW, 0, -returnDepth);
  const pRightBack = v3(halfW, 0, -returnDepth);
  const uFrames = [
    {
      origin: pLeftBack,
      right: v3(-1, 0, 0),
      up: v3(0, 1, 0),
      tangent: v3(0, 0, 1),
      segRightOut: v3(-1, 0, 0),
      segUpOut: v3(0, 1, 0),
    },
    {
      origin: pLeft,
      right: v3(-1, 0, 1),
      up: v3(0, 1, 0),
      tangent: v3(1, 0, 0),
      segRightOut: v3(0, 0, 1),
      segUpOut: v3(0, 1, 0),
    },
    {
      origin: pRight,
      right: v3(1, 0, 1),
      up: v3(0, 1, 0),
      tangent: v3(0, 0, -1),
      segRightOut: v3(1, 0, 0),
      segUpOut: v3(0, 1, 0),
    },
    {
      origin: pRightBack,
      right: v3(1, 0, 0),
      up: v3(0, 1, 0),
      tangent: v3(0, 0, -1),
      segRightOut: v3(1, 0, 0),
      segUpOut: v3(0, 1, 0),
    },
  ];
  const uPath = [pLeftBack, pLeft, pRight, pRightBack];

  const leftReturnMiterFrames = [uFrames[0], uFrames[1]];
  const rightReturnMiterFrames = [uFrames[2], uFrames[3]];

  const sinA = Math.max(1e-4, Math.sin(alphaRad));
  const cotA = Math.cos(alphaRad) / sinA;

  // Compute horizontal-cornice top elevation & raking top elevation across non-zero-height blocks
  let maxHorizPy = 0;
  let rakingMaxPy = 0;
  let hasRakingBlocks = false;
  let hasHorizBlocks = false;
  const activeBlocks: Array<{
    placement: PedimentElementPlacement;
    segments: ProfileSegment2D[];
    sub: Profile2D;
    relMinY: number;
    relMaxY: number;
  }> = [];

  for (const block of blocks) {
    let minBlockY = Infinity;
    let maxBlockY = -Infinity;
    for (const s of block.segments) {
      minBlockY = Math.min(minBlockY, s.start.y, s.end.y);
      maxBlockY = Math.max(maxBlockY, s.start.y, s.end.y);
    }
    if (maxBlockY - minBlockY < 1e-4) continue;

    const sub = buildSubProfileForBlock(
      workingProfile,
      block.segments,
      axisMinX,
      workingProfile.closed
    );
    const subSampled = buildSampledProfile(sub, pxPerMm, lod, false);
    let relMinY = Infinity;
    let relMaxY = -Infinity;
    for (const v of subSampled.vertices) {
      if (v.y < relMinY) relMinY = v.y;
      if (v.y > relMaxY) relMaxY = v.y;
    }
    if (!Number.isFinite(relMinY) || relMaxY - relMinY < 1e-4) continue;

    activeBlocks.push({
      placement: block.placement,
      segments: block.segments,
      sub,
      relMinY,
      relMaxY,
    });

    if (block.placement === 'both' || block.placement === 'bottom') {
      hasHorizBlocks = true;
      if (relMaxY > maxHorizPy) maxHorizPy = relMaxY;
    }
    if (block.placement === 'both' || block.placement === 'top') {
      hasRakingBlocks = true;
      if (relMaxY > rakingMaxPy) rakingMaxPy = relMaxY;
    }
  }

  let actualMaxX = workingProfile.bounds.maxX;
  for (const s of [...workingProfile.segments, ...workingProfile.closingSegments]) {
    if (s.start.x > actualMaxX) actualMaxX = s.start.x;
    if (s.end.x > actualMaxX) actualMaxX = s.end.x;
  }
  const actualProfWidth = Math.max(workingProfile.bounds.widthMm, actualMaxX - axisMinX);
  const fullHeight = workingProfile.bounds.heightMm;
  const halfWOuter = halfW + actualProfWidth;
  const topSlopeYAtApex = fullHeight + halfWOuter * Math.tan(alphaRad);
  const apexOriginYOuter = topSlopeYAtApex - apexScaleY * rakingMaxPy;
  const pApexOuter = v3(0, apexOriginYOuter, 0);
  const fApexOuter = {
    origin: pApexOuter,
    right: v3(0, 0, 1),
    up: v3(0, apexScaleY, 0),
    tangent: v3(-Math.cos(alphaRad), -Math.sin(alphaRad), 0),
  };

  const uvScale = getUvScalePerMm(params);
  const rakingVOffsetBase = (width + returnDepth * 2 + 200) * uvScale;

  const emitRakingArmWithOuterClamp = (
    armSub: Profile2D,
    armMinY: number,
    armMaxY: number,
    armSegments?: ProfileSegment2D[]
  ) => {
    if (hasReturn) {
      const clipY = maxHorizPy;
      for (const side of ['left', 'right'] as const) {
        const armMesh = buildSlopedGableArmMesh(
          armSub,
          side,
          halfW,
          axisMinX,
          actualProfWidth,
          fullHeight,
          rakingMaxPy,
          topSlopeYAtApex,
          alphaRad,
          clipY,
          lod,
          pxPerMm,
          downgraded,
          warnings,
          params.exportParams
        );
        if (armMesh.meta.triangleCount > 0) {
          parts.push(armMesh);
        }
      }
      return;
    }

    const clipY = maxHorizPy;
    const armYTopAtOuter = fullHeight - apexScaleY * (rakingMaxPy - armMaxY);
    const armYBotAtOuter = fullHeight - apexScaleY * (rakingMaxPy - armMinY);

    if (armYBotAtOuter >= clipY - 1e-3) {
      const outerOriginY = fullHeight - apexScaleY * rakingMaxPy;
      const pRightOuter = v3(halfWOuter, outerOriginY, 0);
      const pLeftOuter = v3(-halfWOuter, outerOriginY, 0);
      const fRightOuter = {
        origin: pRightOuter,
        right: v3(0, 0, 1),
        up: v3(0, apexScaleY, 0),
        tangent: v3(-Math.cos(alphaRad), Math.sin(alphaRad), 0),
      };
      const fLeftOuter = {
        origin: pLeftOuter,
        right: v3(0, 0, 1),
        up: v3(0, apexScaleY, 0),
        tangent: v3(-Math.cos(alphaRad), -Math.sin(alphaRad), 0),
      };
      parts.push(
        sweepMitreProfile(
          armSub,
          [pRightOuter, pApexOuter, pLeftOuter],
          [pRightOuter, pApexOuter, pLeftOuter],
          {
            ...commonSubOpts,
            closedPath: false,
            planarXY: true,
            orient: 'tangent',
            frameSemantics: ['raking_cornice_right', 'raking_cornice_left'],
            capSemantic: 'mitre_joint',
            uvVOffset: rakingVOffsetBase,
            customFrames: [fRightOuter, fApexOuter, fLeftOuter],
          }
        )
      );
      return;
    }

    if (armYTopAtOuter <= clipY + 1e-3) {
      const cutUpMag = apexScaleY * cotA;
      const cutOriginRightX = (apexOriginYOuter - clipY) * cotA;
      const maxClearX = cutOriginRightX + armMaxY * cutUpMag;
      if (maxClearX > 1.0) {
        const pRightCut = v3(cutOriginRightX, clipY, 0);
        const pLeftCut = v3(-cutOriginRightX, clipY, 0);
        const fRightCut = {
          origin: pRightCut,
          right: v3(0, 0, 1),
          up: v3(cutUpMag, 0, 0),
          tangent: v3(-Math.cos(alphaRad), Math.sin(alphaRad), 0),
        };
        const fLeftCut = {
          origin: pLeftCut,
          right: v3(0, 0, 1),
          up: v3(-cutUpMag, 0, 0),
          tangent: v3(-Math.cos(alphaRad), -Math.sin(alphaRad), 0),
        };
        parts.push(
          sweepMitreProfile(
            armSub,
            [pRightCut, pApexOuter, pLeftCut],
            [pRightCut, pApexOuter, pLeftCut],
            {
              ...commonSubOpts,
              closedPath: false,
              planarXY: true,
              orient: 'tangent',
              frameSemantics: ['raking_cornice_right', 'raking_cornice_left'],
              capSemantic: 'mitre_joint',
              uvVOffset: rakingVOffsetBase,
              customFrames: [fRightCut, fApexOuter, fLeftCut],
            }
          )
        );
      }
      return;
    }

    if (armSegments && armSegments.length > 0) {
      const splitLocalPy = rakingMaxPy - (fullHeight - clipY) / apexScaleY;
      const splitProfileY = axisMinY + splitLocalPy;
      const splitPlane: Line2D = {
        start: { x: axisMinX - 100, y: splitProfileY },
        end: { x: axisMinX + actualProfWidth + 100, y: splitProfileY },
      };

      const upperSegs = trimProfileSegmentsAgainstMitreLine(
        armSegments,
        splitPlane,
        'left'
      );
      if (upperSegs.length > 0 && armMaxY - splitLocalPy > 1e-2) {
        const upperSub = buildSubProfileForBlock(
          workingProfile,
          upperSegs,
          axisMinX,
          workingProfile.closed
        );
        if (validateProfile(upperSub.segments, upperSub.closingSegments).isValid) {
          emitRakingArmWithOuterClamp(upperSub, splitLocalPy, armMaxY);
        }
      }

      const lowerSegs = trimProfileSegmentsAgainstMitreLine(
        armSegments,
        splitPlane,
        'right'
      );
      if (lowerSegs.length > 0 && splitLocalPy - armMinY > 1e-2) {
        const lowerSub = buildSubProfileForBlock(
          workingProfile,
          lowerSegs,
          axisMinX,
          workingProfile.closed
        );
        if (validateProfile(lowerSub.segments, lowerSub.closingSegments).isValid) {
          emitRakingArmWithOuterClamp(lowerSub, armMinY, splitLocalPy);
        }
      }
    }
  };

  for (const item of activeBlocks) {
    const { placement, segments: blockSegments, sub, relMinY, relMaxY } = item;

    if (placement === 'both') {
      if (!hasReturn) {
        parts.push(
          sweepMitreProfile(sub, [pLeft, pRight, pApex], [pLeft, pRight, pApex], {
            ...commonSubOpts,
            closedPath: true,
            planarXY: true,
            orient: 'tangent',
            frameSemantics: [
              'horizontal_cornice',
              'raking_cornice_right',
              'raking_cornice_left',
            ],
            customFrames: [fLeft, fRight, fApex],
          })
        );
      } else {
        parts.push(
          sweepMitreProfile(sub, uPath, [pLeft, pRight], {
            ...commonSubOpts,
            closedPath: false,
            planarXY: false,
            alignProfileSpineToPath: true,
            orient: 'tangent',
            frameSemantics: [
              'horizontal_cornice',
              'horizontal_cornice',
              'horizontal_cornice',
            ],
            capSemantic: 'caps',
            customFrames: uFrames,
          })
        );

        emitRakingArmWithOuterClamp(sub, relMinY, relMaxY, blockSegments);
      }
    } else if (placement === 'top') {
      if (!hasReturn) {
        parts.push(
          sweepMitreProfile(sub, [pRight, pApex, pLeft], [pRight, pApex, pLeft], {
            ...commonSubOpts,
            closedPath: false,
            planarXY: true,
            orient: 'tangent',
            frameSemantics: ['raking_cornice_right', 'raking_cornice_left'],
            capSemantic: 'mitre_joint',
            uvVOffset: rakingVOffsetBase,
            customFrames: [fRight, fApex, fLeft],
          })
        );
      } else {
        parts.push(
          sweepMitreProfile(sub, [pLeftBack, pLeft], [], {
            ...commonSubOpts,
            closedPath: false,
            planarXY: false,
            alignProfileSpineToPath: true,
            orient: 'tangent',
            frameSemantics: ['horizontal_cornice'],
            capSemantic: 'mitre_joint',
            customFrames: leftReturnMiterFrames,
          })
        );
        parts.push(
          sweepMitreProfile(sub, [pRight, pRightBack], [], {
            ...commonSubOpts,
            closedPath: false,
            planarXY: false,
            alignProfileSpineToPath: true,
            orient: 'tangent',
            frameSemantics: ['horizontal_cornice'],
            capSemantic: 'mitre_joint',
            uvVOffset: (returnDepth + 80) * uvScale,
            customFrames: rightReturnMiterFrames,
          })
        );

        emitRakingArmWithOuterClamp(sub, relMinY, relMaxY, blockSegments);
      }
    } else {
      if (!hasReturn) {
        parts.push(
          sweepMitreProfile(sub, [pLeft, pRight], [pLeft, pRight], {
            ...commonSubOpts,
            closedPath: false,
            planarXY: true,
            orient: 'tangent',
            frameSemantics: ['horizontal_cornice'],
            capSemantic: 'mitre_joint',
            customFrames: [fLeft, fRight],
          })
        );
      } else {
        parts.push(
          sweepMitreProfile(sub, uPath, [pLeft, pRight], {
            ...commonSubOpts,
            closedPath: false,
            planarXY: false,
            alignProfileSpineToPath: true,
            orient: 'tangent',
            frameSemantics: [
              'horizontal_cornice',
              'horizontal_cornice',
              'horizontal_cornice',
            ],
            capSemantic: 'caps',
            customFrames: uFrames,
          })
        );
      }
    }
  }

  if (hasReturn && hasRakingBlocks) {
    const roofEaveY = hasHorizBlocks || fullHeight > 0 ? fullHeight : 0;
    parts.push(
      buildPedimentRoofWithWedges(
        halfW,
        actualProfWidth,
        roofEaveY,
        alphaRad,
        returnDepth,
        lod,
        workingProfile.hasApproxSplines,
        warnings,
        params.exportParams
      )
    );
  }

  for (const spec of params.tympanums ?? []) {
    const customPart = buildCustomTympanumPart(
      spec,
      lod,
      workingProfile.hasApproxSplines,
      warnings,
      params.exportParams
    );
    if (customPart) parts.push(customPart);
  }

  for (const drip of params.slopedDrips ?? []) {
    const dripPart = buildSlopedDripPart(
      drip,
      lod,
      workingProfile.hasApproxSplines,
      warnings,
      params.exportParams
    );
    if (dripPart) parts.push(dripPart);
  }

  if (parts.length === 0) {
    return buildEmptyResult(
      'pediment',
      workingProfile,
      lod,
      [
        'Ни один элемент профиля не имеет ненулевой высоты для построения фронтона.',
        ...warnings,
      ],
      params
    );
  }

  return mergeTessellationResults(parts, {
    operator: 'pediment',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: downgraded,
    hasApproxSplines: workingProfile.hasApproxSplines,
    warnings,
    exportParams: params.exportParams,
  });
}

/**
 * Utility for checking closed-manifold boundary edges by vertex position (rounded to 1e-3 mm).
 */
export function countBoundaryEdgesByPosition(mesh: TessellationResult): number {
  const edgeCounts = new Map<string, number>();
  const keyOf = (vi: number) => {
    const x = Math.round(mesh.positions[vi * 3] * 1000);
    const y = Math.round(mesh.positions[vi * 3 + 1] * 1000);
    const z = Math.round(mesh.positions[vi * 3 + 2] * 1000);
    return `${x},${y},${z}`;
  };
  const edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

  for (let i = 0; i < mesh.indices.length; i += 3) {
    const k0 = keyOf(mesh.indices[i]);
    const k1 = keyOf(mesh.indices[i + 1]);
    const k2 = keyOf(mesh.indices[i + 2]);
    if (k0 === k1 || k1 === k2 || k2 === k0) continue;
    for (const [a, b] of [
      [k0, k1],
      [k1, k2],
      [k2, k0],
    ]) {
      const ek = edgeKey(a, b);
      edgeCounts.set(ek, (edgeCounts.get(ek) ?? 0) + 1);
    }
  }

  let boundaryCount = 0;
  for (const count of edgeCounts.values()) {
    if (count % 2 !== 0) boundaryCount++;
  }
  return boundaryCount;
}

export function buildOpeningPathPoints(
  params: Pick<
    OpeningParams,
    'pathKind' | 'widthMm' | 'heightMm' | 'archRiseMm' | 'customPoints' | 'closedPath'
  >,
  lod: LodConfig,
  exportParams?: ExportTessellationParams
): { path: Vec3[]; closedPath: boolean; sharpCorners: Vec3[] } {
  const widthMm = Math.max(40, Math.abs(params.widthMm || 900));
  const heightMm = Math.max(40, Math.abs(params.heightMm || 1500));
  const halfW = widthMm * 0.5;

  if (params.pathKind === 'custom') {
    const raw = params.customPoints ?? [];
    const pts: Vec3[] = [];
    for (const p of raw) {
      const prev = pts[pts.length - 1];
      if (!prev || v3Len(v3Sub(p, prev)) > 1e-3) {
        pts.push({ x: p.x, y: p.y, z: p.z });
      }
    }
    let closedPath = Boolean(params.closedPath);
    if (
      pts.length >= 3 &&
      v3Len(v3Sub(pts[0], pts[pts.length - 1])) <= 1e-2
    ) {
      closedPath = true;
      pts.pop();
    }
    if (pts.length < 2) {
      return {
        path: [
          v3(-halfW, 0, 0),
          v3(-halfW, heightMm, 0),
          v3(halfW, heightMm, 0),
          v3(halfW, 0, 0),
        ],
        closedPath: false,
        sharpCorners: [v3(-halfW, heightMm, 0), v3(halfW, heightMm, 0)],
      };
    }
    const sharpCorners: Vec3[] = [];
    const segCount = closedPath ? pts.length : pts.length - 1;
    for (let i = 0; i < pts.length; i++) {
      if (!closedPath && (i === 0 || i === pts.length - 1)) continue;
      const pPrev = pts[(i - 1 + pts.length) % pts.length];
      const pCurr = pts[i];
      const pNext = pts[(i + 1) % pts.length];
      const t1 = v3Norm(v3Sub(pCurr, pPrev));
      const t2 = v3Norm(v3Sub(pNext, pCurr));
      if (v3Dot(t1, t2) < 0.995 && segCount >= 2) {
        sharpCorners.push(pCurr);
      }
    }
    return { path: pts, closedPath, sharpCorners };
  }

  if (params.pathKind === 'closed_rect') {
    const corners = [
      v3(-halfW, 0, 0),
      v3(-halfW, heightMm, 0),
      v3(halfW, heightMm, 0),
      v3(halfW, 0, 0),
    ];
    return {
      path: corners,
      closedPath: true,
      sharpCorners: corners,
    };
  }

  if (params.pathKind === 'arched') {
    const maxRise = Math.max(10, heightMm - 10);
    const rise = Math.max(
      10,
      Math.min(maxRise, Math.abs(params.archRiseMm ?? halfW))
    );
    const springY = Math.max(0, heightMm - rise);
    const rMax = Math.max(halfW, rise);
    const arcApproxLen =
      Math.PI * (3 * (halfW + rise) - Math.sqrt((3 * halfW + rise) * (halfW + 3 * rise)));
    const steps = exportParams
      ? computeExportArcSegments(arcApproxLen, rMax, Math.PI, exportParams)
      : Math.max(16, lod.sweepPathSegmentsPerArc * 2);

    const pts: Vec3[] = [];
    if (springY > 1e-2) {
      pts.push(v3(-halfW, 0, 0));
    }
    for (let i = 0; i <= steps; i++) {
      const theta = Math.PI * (1 - i / steps);
      pts.push(
        v3(
          halfW * Math.cos(theta),
          springY + rise * Math.sin(theta),
          0
        )
      );
    }
    if (springY > 1e-2) {
      pts.push(v3(halfW, 0, 0));
    }
    return { path: pts, closedPath: false, sharpCorners: [] };
  }

  // Default: 'u_vertical' — vertical Π-shaped frame standing on Y = 0 in XY plane
  return {
    path: [
      v3(-halfW, 0, 0),
      v3(-halfW, heightMm, 0),
      v3(halfW, heightMm, 0),
      v3(halfW, 0, 0),
    ],
    closedPath: false,
    sharpCorners: [v3(-halfW, heightMm, 0), v3(halfW, heightMm, 0)],
  };
}

export function transformProfile2DForOpening(
  profile: Profile2D,
  params: Pick<
    OpeningParams,
    'profileDepthMm' | 'profileWidthMm' | 'mirrorProfile'
  >
): Profile2D {
  const srcMinX = profile.bounds.minX;
  const srcMinY = profile.bounds.minY;
  const srcW = profile.bounds.widthMm;
  const srcH = profile.bounds.heightMm;

  const targetDepth =
    params.profileDepthMm && params.profileDepthMm > 0.1
      ? params.profileDepthMm
      : srcW;
  const targetWidth =
    params.profileWidthMm && params.profileWidthMm > 0.1
      ? params.profileWidthMm
      : srcH;

  const sx = srcW > 1e-3 ? targetDepth / srcW : 1;
  const sy = srcH > 1e-3 ? targetWidth / srcH : 1;
  const mirror = Boolean(params.mirrorProfile);
  const nonUniform = Math.abs(sx - sy) > 1e-5;

  const tx = (x: number) => (x - srcMinX) * sx;
  const ty = (y: number) =>
    mirror ? targetWidth - (y - srcMinY) * sy : (y - srcMinY) * sy;
  const tPt = (p: Point2D): Point2D => ({ x: tx(p.x), y: ty(p.y) });

  const transformSeg = (seg: ProfileSegment2D): ProfileSegment2D => {
    const hasArcCenter =
      seg.center !== undefined &&
      (seg.radius !== undefined || (seg.rx !== undefined && seg.ry !== undefined));

    let nextKind = seg.kind;
    let rx = seg.rx !== undefined ? seg.rx * sx : undefined;
    let ry = seg.ry !== undefined ? seg.ry * sy : undefined;
    let radius = seg.radius !== undefined ? seg.radius * sx : undefined;
    let startAngleDeg = seg.startAngleDeg;
    let endAngleDeg = seg.endAngleDeg;

    if (hasArcCenter) {
      const baseRx = seg.rx ?? seg.radius ?? 0;
      const baseRy = seg.ry ?? seg.radius ?? 0;
      const scaledRx = baseRx * sx;
      const scaledRy = baseRy * sy;
      if (nonUniform || Math.abs(scaledRx - scaledRy) > 1e-5) {
        nextKind = 'ellipse_arc';
        rx = scaledRx;
        ry = scaledRy;
        radius = undefined;
      } else if (radius !== undefined) {
        radius = scaledRx;
      } else {
        rx = scaledRx;
        ry = scaledRy;
      }

      if (mirror) {
        const a1 = seg.startAngleDeg ?? 0;
        const a2 = seg.endAngleDeg ?? 90;
        const spanDeg = ((a2 - a1 + 360) % 360) || 360;
        const normA1 = (((-(a1 + spanDeg)) % 360) + 360) % 360;
        startAngleDeg = normA1;
        endAngleDeg = (normA1 + spanDeg) % 360;
      }
    }

    return {
      ...seg,
      kind: nextKind,
      start: tPt(seg.start),
      end: tPt(seg.end),
      ...(seg.center ? { center: tPt(seg.center) } : {}),
      ...(radius !== undefined ? { radius } : { radius: undefined }),
      ...(rx !== undefined ? { rx } : {}),
      ...(ry !== undefined ? { ry } : {}),
      ...(startAngleDeg !== undefined ? { startAngleDeg } : {}),
      ...(endAngleDeg !== undefined ? { endAngleDeg } : {}),
      ...(seg.controlPoints
        ? {
            controlPoints: [
              tPt(seg.controlPoints[0]),
              tPt(seg.controlPoints[1]),
              tPt(seg.controlPoints[2]),
              tPt(seg.controlPoints[3]),
            ] as [Point2D, Point2D, Point2D, Point2D],
          }
        : {}),
      ...(seg.lineEnd ? { lineEnd: tPt(seg.lineEnd) } : {}),
      ...(seg.points ? { points: seg.points.map(tPt) } : {}),
    };
  };

  const segments = profile.segments.map(transformSeg);
  const closingSegments = profile.closingSegments.map(transformSeg);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const includePt = (pt: Point2D) => {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  };
  for (const seg of [...segments, ...closingSegments]) {
    if (seg.points && seg.points.length > 0) {
      for (const pt of seg.points) includePt(pt);
    } else {
      includePt(seg.start);
      includePt(seg.end);
    }
    if (seg.controlPoints) {
      const [p0, p1, p2, p3] = seg.controlPoints;
      for (let i = 0; i <= 16; i++) {
        const t = i / 16;
        const mt = 1 - t;
        includePt({
          x: mt ** 3 * p0.x + 3 * mt ** 2 * t * p1.x + 3 * mt * t ** 2 * p2.x + t ** 3 * p3.x,
          y: mt ** 3 * p0.y + 3 * mt ** 2 * t * p1.y + 3 * mt * t ** 2 * p2.y + t ** 3 * p3.y,
        });
      }
    } else if (seg.center && (seg.rx || seg.radius)) {
      const rxv = seg.rx ?? seg.radius ?? 0;
      const ryv = seg.ry ?? seg.radius ?? 0;
      const a1 = seg.startAngleDeg ?? 0;
      const a2 = seg.endAngleDeg ?? 90;
      const span = ((a2 - a1 + 360) % 360) || 360;
      for (let i = 0; i <= 16; i++) {
        const rad = ((a1 + (span * i) / 16) * Math.PI) / 180;
        includePt({
          x: seg.center.x + rxv * Math.cos(rad),
          y: seg.center.y + ryv * Math.sin(rad),
        });
      }
    }
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    maxX = targetDepth;
    minY = 0;
    maxY = targetWidth;
  }

  return {
    ...profile,
    segments,
    closingSegments,
    bounds: {
      minX,
      maxX,
      minY,
      maxY,
      widthMm: Math.max(0, maxX - minX),
      heightMm: Math.max(0, maxY - minY),
    },
    ...(profile.anchorOffsetXMm !== undefined
      ? { anchorOffsetXMm: Math.max(0, profile.anchorOffsetXMm * sx) }
      : {}),
    ...(profile.anchorPointMm
      ? { anchorPointMm: tPt(profile.anchorPointMm) }
      : {}),
  };
}

export function computeOpeningFrameShifts(
  scaledProfile: Profile2D,
  params: Pick<
    OpeningParams,
    | 'rotationDeg'
    | 'anchorMode'
    | 'alignPathToAnchor'
    | 'offsetOutwardMm'
    | 'offsetZMm'
  >,
  pxPerMm: number,
  lod: LodConfig
): {
  cosT: number;
  sinT: number;
  xMin: number;
  yMin: number;
  zShift: number;
  uShift: number;
} {
  const rotRad = ((params.rotationDeg ?? 0) * Math.PI) / 180;
  const cosT = Math.cos(rotRad);
  const sinT = Math.sin(rotRad);
  const xMin = scaledProfile.bounds.minX;
  const yMin = scaledProfile.bounds.minY;

  if (params.alignPathToAnchor) {
    const anchorPt = scaledProfile.anchorPointMm ?? {
      x: xMin + (scaledProfile.anchorOffsetXMm ?? 0),
      y: scaledProfile.bounds.maxY,
    };
    const pxAnchor = anchorPt.x - xMin;
    const pyAnchor = anchorPt.y - yMin;
    const dzAnchor = cosT * pxAnchor - sinT * pyAnchor;
    const duAnchor = sinT * pxAnchor + cosT * pyAnchor;
    return {
      cosT,
      sinT,
      xMin,
      yMin,
      zShift: -dzAnchor + (params.offsetZMm ?? 0),
      uShift: -duAnchor + (params.offsetOutwardMm ?? 0),
    };
  }

  // Evaluate exact rotated bounds of the scaled profile so anchorMode and wall flush Z=0 stay accurate
  const sampled = buildSampledProfile(scaledProfile, pxPerMm, lod, false);
  let minDz = Infinity;
  let minDu = Infinity;
  let maxDu = -Infinity;

  for (const v of sampled.vertices) {
    const px = v.x - xMin;
    const py = v.y;
    const dz = cosT * px - sinT * py;
    const du = sinT * px + cosT * py;
    if (dz < minDz) minDz = dz;
    if (du < minDu) minDu = du;
    if (du > maxDu) maxDu = du;
  }
  if (!Number.isFinite(minDz)) {
    minDz = 0;
    minDu = 0;
    maxDu = scaledProfile.bounds.heightMm;
  }

  const zShift = -minDz + (params.offsetZMm ?? 0);
  const anchorMode: OpeningAnchorMode = params.anchorMode ?? 'inner';
  const anchorBaseU =
    anchorMode === 'inner'
      ? -minDu
      : anchorMode === 'outer'
        ? -maxDu
        : -(minDu + maxDu) * 0.5;
  const uShift = anchorBaseU + (params.offsetOutwardMm ?? 0);

  return { cosT, sinT, xMin, yMin, zShift, uShift };
}

export function buildOpeningSweepFrames(
  scaledProfile: Profile2D,
  path: Vec3[],
  closedPath: boolean,
  sharpCorners: Vec3[],
  params: Pick<
    OpeningParams,
    | 'rotationDeg'
    | 'anchorMode'
    | 'alignPathToAnchor'
    | 'offsetOutwardMm'
    | 'offsetZMm'
  >,
  lod: LodConfig
): NonNullable<SweepMitreOptions['customFrames']> {
  if (path.length < 2) return [];

  const { cosT, sinT, zShift, uShift } = computeOpeningFrameShifts(
    scaledProfile,
    params,
    4,
    lod
  );

  const isPlanarXY = path.every((p) => Math.abs(p.z - path[0].z) < 1e-3);

  if (isPlanarXY) {
    const n = path.length;
    const segCount = closedPath ? n : n - 1;
    const segT: Vec3[] = [];
    for (let k = 0; k < segCount; k++) {
      segT.push(
        v3Norm(v3Sub(path[(k + 1) % n], path[k]), v3(0, 1, 0))
      );
    }

    // Determine winding in XY so outward normal (-ty, tx) points away from opening interior
    let signedA = 0;
    for (let i = 0; i < n; i++) {
      const a = path[i];
      const b = path[(i + 1) % n];
      signedA += a.x * b.y - b.x * a.y;
    }
    const outSign = signedA > 1e-2 ? -1 : 1;

    const baseU: Vec3[] = segT.map((t) =>
      v3Norm(
        v3(-t.y * outSign, t.x * outSign, 0),
        v3(0, 1, 0)
      )
    );
    const zAxis = v3(0, 0, 1);

    const outFrames: NonNullable<SweepMitreOptions['customFrames']> = [];
    for (let i = 0; i < n; i++) {
      const hasPrev = closedPath || i > 0;
      const hasNext = closedPath || i < n - 1;
      const prevIdx = (i - 1 + segCount) % segCount;
      const nextIdx = i % segCount;

      let miterU: Vec3;
      let segUOut: Vec3;
      let tangent: Vec3;

      if (!hasPrev) {
        miterU = baseU[0];
        segUOut = baseU[0];
        tangent = segT[0];
      } else if (!hasNext) {
        const lastIdx = segCount - 1;
        miterU = baseU[lastIdx];
        segUOut = baseU[lastIdx];
        tangent = segT[lastIdx];
      } else {
        const tPrev = segT[prevIdx];
        const tNext = segT[nextIdx];
        const uIn = baseU[prevIdx];
        const uOut = baseU[nextIdx];
        segUOut = uOut;
        tangent = v3Norm(v3Add(tPrev, tNext), tNext);

        const det = tPrev.x * -tNext.y - tPrev.y * -tNext.x;
        if (Math.abs(det) > 1e-4) {
          const diff = v3Sub(uOut, uIn);
          const s = (diff.x * -tNext.y - diff.y * -tNext.x) / det;
          const candidate = v3Add(uIn, v3Scale(tPrev, s));
          miterU =
            v3Len(candidate) <= 6
              ? candidate
              : v3Norm(v3Add(uIn, uOut), uOut);
        } else {
          miterU = uOut;
        }
      }

      const origin = v3Add(
        path[i],
        v3Add(v3Scale(zAxis, zShift), v3Scale(miterU, uShift))
      );
      const right = v3Add(v3Scale(zAxis, cosT), v3Scale(miterU, sinT));
      const up = v3Add(v3Scale(zAxis, -sinT), v3Scale(miterU, cosT));
      const segRightOut = v3Add(v3Scale(zAxis, cosT), v3Scale(segUOut, sinT));
      const segUpOut = v3Add(v3Scale(zAxis, -sinT), v3Scale(segUOut, cosT));

      outFrames.push({
        origin,
        right,
        up,
        segRightOut,
        segUpOut,
        tangent,
      });
    }
    return outFrames;
  }

  // Non-planar 3D custom path fallback using Bishop + miter frames
  const baseFrames = buildMitreSweepFramesFromPath(path, sharpCorners, {
    closedPath,
    orient: 'tangent',
    planarXY: false,
  });

  return baseFrames.map((bf) => {
    const r0 = bf.right;
    const u0 = bf.up;
    const sr0 = bf.segRightOut ?? bf.unitRight ?? bf.right;
    const su0 = bf.segUpOut ?? bf.unitUp ?? bf.up;
    return {
      origin: v3Add(
        bf.origin,
        v3Add(v3Scale(r0, zShift), v3Scale(u0, uShift))
      ),
      right: v3Add(v3Scale(r0, cosT), v3Scale(u0, sinT)),
      up: v3Add(v3Scale(r0, -sinT), v3Scale(u0, cosT)),
      segRightOut: v3Add(v3Scale(sr0, cosT), v3Scale(su0, sinT)),
      segUpOut: v3Add(v3Scale(sr0, -sinT), v3Scale(su0, cosT)),
      tangent: bf.tangent,
    };
  });
}

export function getOpeningOverlayData(
  profile: Profile2D,
  params: OpeningParams,
  lodLevel: LodLevel = 'mid'
): {
  path: Vec3[];
  closedPath: boolean;
  scaledProfile: Profile2D;
  startFrame: NonNullable<SweepMitreOptions['customFrames']>[number] | null;
} {
  const lod = params.exportParams
    ? exportParamsToLodConfig(params.exportParams)
    : getLodConfig(lodLevel);
  const { path, closedPath, sharpCorners } = buildOpeningPathPoints(
    params,
    lod,
    params.exportParams
  );
  const scaledProfile = transformProfile2DForOpening(profile, params);
  const frames = buildOpeningSweepFrames(
    scaledProfile,
    path,
    closedPath,
    sharpCorners,
    params,
    lod
  );
  return {
    path,
    closedPath,
    scaledProfile,
    startFrame: frames[0] ?? null,
  };
}

interface OpeningHorizontalRun {
  xLeft: number;
  xRight: number;
  y: number;
  z: number;
  hasLeftJamb: boolean;
  hasRightJamb: boolean;
}

function extractOpeningHorizontalTopRuns(
  path: Vec3[],
  closedPath: boolean
): OpeningHorizontalRun[] {
  if (path.length < 2) return [];
  const n = path.length;
  const segCount = closedPath ? n : n - 1;
  const horizSegs: Array<{
    segIdx: number;
    xLeft: number;
    xRight: number;
    y: number;
    z: number;
    leftEndPt: Vec3;
    rightEndPt: Vec3;
  }> = [];

  for (let k = 0; k < segCount; k++) {
    const a = path[k];
    const b = path[(k + 1) % n];
    if (
      Math.abs(b.y - a.y) < 1e-2 &&
      Math.abs(b.z - a.z) < 1e-2 &&
      Math.abs(b.x - a.x) > 1e-2
    ) {
      const xLeft = Math.min(a.x, b.x);
      const xRight = Math.max(a.x, b.x);
      horizSegs.push({
        segIdx: k,
        xLeft,
        xRight,
        y: (a.y + b.y) * 0.5,
        z: (a.z + b.z) * 0.5,
        leftEndPt: a.x <= b.x ? a : b,
        rightEndPt: a.x <= b.x ? b : a,
      });
    }
  }

  if (horizSegs.length === 0) return [];
  let maxHorizY = -Infinity;
  for (const s of horizSegs) {
    if (s.y > maxHorizY) maxHorizY = s.y;
  }

  // Only uppermost horizontal runs form a crowning sandrik (ignores bottom sill in closed_rect)
  const topSegs = horizSegs
    .filter((s) => Math.abs(s.y - maxHorizY) < 1e-2)
    .sort((a, b) => a.xLeft - b.xLeft);

  const hasNonHorizIncident = (pt: Vec3): boolean => {
    for (let k = 0; k < segCount; k++) {
      const a = path[k];
      const b = path[(k + 1) % n];
      const touchesA = v3Len(v3Sub(a, pt)) < 1e-2;
      const touchesB = v3Len(v3Sub(b, pt)) < 1e-2;
      if (!touchesA && !touchesB) continue;
      if (Math.abs(b.y - a.y) >= 1e-2 || Math.abs(b.z - a.z) >= 1e-2) {
        return true;
      }
    }
    return false;
  };

  // Merge collinear adjacent horizontal spans on the same (y, z)
  const runs: OpeningHorizontalRun[] = [];
  for (const seg of topSegs) {
    const last = runs[runs.length - 1];
    if (
      last &&
      Math.abs(last.y - seg.y) < 1e-2 &&
      Math.abs(last.z - seg.z) < 1e-2 &&
      Math.abs(last.xRight - seg.xLeft) < 1e-2
    ) {
      last.xRight = seg.xRight;
      last.hasRightJamb = hasNonHorizIncident(seg.rightEndPt);
    } else {
      runs.push({
        xLeft: seg.xLeft,
        xRight: seg.xRight,
        y: seg.y,
        z: seg.z,
        hasLeftJamb: hasNonHorizIncident(seg.leftEndPt),
        hasRightJamb: hasNonHorizIncident(seg.rightEndPt),
      });
    }
  }

  return runs;
}

function extractOpeningHorizontalBottomRuns(
  path: Vec3[],
  closedPath: boolean
): OpeningHorizontalRun[] {
  if (path.length < 2) return [];
  const n = path.length;
  const segCount = closedPath ? n : n - 1;
  let minPathY = Infinity;
  let maxPathY = -Infinity;
  for (const p of path) {
    if (p.y < minPathY) minPathY = p.y;
    if (p.y > maxPathY) maxPathY = p.y;
  }
  const hasVerticalSpan = maxPathY - minPathY > 1e-2;

  const horizSegs: Array<{
    segIdx: number;
    xLeft: number;
    xRight: number;
    y: number;
    z: number;
    leftEndPt: Vec3;
    rightEndPt: Vec3;
  }> = [];

  for (let k = 0; k < segCount; k++) {
    const a = path[k];
    const b = path[(k + 1) % n];
    if (
      Math.abs(b.y - a.y) < 1e-2 &&
      Math.abs(b.z - a.z) < 1e-2 &&
      Math.abs(b.x - a.x) > 1e-2
    ) {
      const midY = (a.y + b.y) * 0.5;
      if (hasVerticalSpan && midY > minPathY + 1e-2) continue;
      horizSegs.push({
        segIdx: k,
        xLeft: Math.min(a.x, b.x),
        xRight: Math.max(a.x, b.x),
        y: midY,
        z: (a.z + b.z) * 0.5,
        leftEndPt: a.x <= b.x ? a : b,
        rightEndPt: a.x <= b.x ? b : a,
      });
    }
  }

  const hasNonHorizIncident = (pt: Vec3): boolean => {
    for (let k = 0; k < segCount; k++) {
      const a = path[k];
      const b = path[(k + 1) % n];
      const touchesA = v3Len(v3Sub(a, pt)) < 1e-2;
      const touchesB = v3Len(v3Sub(b, pt)) < 1e-2;
      if (!touchesA && !touchesB) continue;
      if (Math.abs(b.y - a.y) >= 1e-2 || Math.abs(b.z - a.z) >= 1e-2) {
        return true;
      }
    }
    return false;
  };

  if (horizSegs.length > 0) {
    let minHorizY = Infinity;
    for (const s of horizSegs) {
      if (s.y < minHorizY) minHorizY = s.y;
    }
    const bottomSegs = horizSegs
      .filter((s) => Math.abs(s.y - minHorizY) < 1e-2)
      .sort((a, b) => a.xLeft - b.xLeft);

    const runs: OpeningHorizontalRun[] = [];
    for (const seg of bottomSegs) {
      const last = runs[runs.length - 1];
      if (
        last &&
        Math.abs(last.y - seg.y) < 1e-2 &&
        Math.abs(last.z - seg.z) < 1e-2 &&
        Math.abs(last.xRight - seg.xLeft) < 1e-2
      ) {
        last.xRight = seg.xRight;
        last.hasRightJamb = hasNonHorizIncident(seg.rightEndPt);
      } else {
        runs.push({
          xLeft: seg.xLeft,
          xRight: seg.xRight,
          y: seg.y,
          z: seg.z,
          hasLeftJamb: hasNonHorizIncident(seg.leftEndPt),
          hasRightJamb: hasNonHorizIncident(seg.rightEndPt),
        });
      }
    }
    return runs;
  }

  // Open U/arched paths terminate at two matching bottom jamb endpoints: span the sill between them
  if (!closedPath) {
    const pStart = path[0];
    const pEnd = path[n - 1];
    if (
      pStart.y <= minPathY + 1e-2 &&
      pEnd.y <= minPathY + 1e-2 &&
      Math.abs(pStart.z - pEnd.z) < 1e-2 &&
      Math.abs(pEnd.x - pStart.x) > 1e-2
    ) {
      const leftEnd = pStart.x <= pEnd.x ? pStart : pEnd;
      const rightEnd = pStart.x <= pEnd.x ? pEnd : pStart;
      return [
        {
          xLeft: leftEnd.x,
          xRight: rightEnd.x,
          y: (pStart.y + pEnd.y) * 0.5,
          z: (pStart.z + pEnd.z) * 0.5,
          hasLeftJamb: hasNonHorizIncident(leftEnd),
          hasRightJamb: hasNonHorizIncident(rightEnd),
        },
      ];
    }
  }

  return [];
}

function buildSandrikHorizontalReturnMesh(
  sub: Profile2D,
  run: OpeningHorizontalRun,
  transform: {
    xMin: number;
    yMin: number;
    uShift: number;
    uSign?: 1 | -1;
    zShift: number;
    zWall: number;
    cosT: number;
    sinT: number;
    pxPerMm: number;
    lod: LodConfig;
    downgraded: boolean;
    warnings: string[];
    params: OpeningParams;
    semanticType?: SemanticElementType;
    capLabelPrefix?: string;
  }
): TessellationResult | null {
  const {
    xMin,
    yMin,
    uShift,
    uSign = 1,
    zShift,
    zWall,
    cosT,
    sinT,
    pxPerMm,
    lod,
    downgraded,
    warnings,
    params,
    semanticType = 'horizontal_cornice',
    capLabelPrefix = 'Торцевая грань сандрика',
  } = transform;

  const allSegs = [...sub.segments, ...sub.closingSegments];
  if (allSegs.length === 0) return null;

  interface SandrikRingPt {
    dz: number;
    y3d: number;
    elementId: string;
    elementName: string;
    uStart: number;
    uEnd: number;
    isCrease: boolean;
  }

  const rawVerts: Array<{
    dz: number;
    y3d: number;
    elementId: string;
    elementName: string;
    uMm: number;
    isCrease: boolean;
  }> = [];

  const creaseTable = buildSegmentCreaseTable(allSegs, yMin, pxPerMm, lod, true);
  let cumUMm = 0;
  let carryCrease = false;
  for (const entry of creaseTable) {
    const { seg, pts, uMm, isCrease } = entry;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const stepCrease = Boolean(isCrease[i]);
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-5) {
        carryCrease = carryCrease || stepCrease;
        continue;
      }
      const pxRel = a.x - xMin;
      const pyRel = a.y;
      const y3d = run.y + uSign * (uShift + sinT * pxRel + cosT * pyRel);
      const zFront = run.z + zShift + cosT * pxRel - sinT * pyRel;
      const dz = Math.max(0, zFront - zWall);
      rawVerts.push({
        dz,
        y3d,
        elementId: seg.elementId,
        elementName: seg.elementName,
        uMm: uMm[i] ?? cumUMm,
        isCrease: carryCrease || stepCrease,
      });
      carryCrease = false;
    }
    if (pts.length > 0) {
      carryCrease = carryCrease || Boolean(isCrease[pts.length - 1]);
      cumUMm = uMm[uMm.length - 1] ?? cumUMm;
    }
  }
  if (carryCrease && rawVerts.length > 0) {
    rawVerts[0].isCrease = true;
  }

  if (rawVerts.length < 3) return null;

  // Deduplicate consecutive identical (dz, y3d) vertices cleanly so caps & side walls match 1-to-1
  const cleanVerts: typeof rawVerts = [];
  for (const rv of rawVerts) {
    const prev = cleanVerts[cleanVerts.length - 1];
    if (!prev || Math.hypot(rv.dz - prev.dz, rv.y3d - prev.y3d) > 1e-5) {
      cleanVerts.push({ ...rv });
    } else {
      prev.isCrease = prev.isCrease || rv.isCrease;
    }
  }
  if (
    cleanVerts.length > 2 &&
    Math.hypot(
      cleanVerts[0].dz - cleanVerts[cleanVerts.length - 1].dz,
      cleanVerts[0].y3d - cleanVerts[cleanVerts.length - 1].y3d
    ) < 1e-5
  ) {
    const popped = cleanVerts.pop()!;
    cleanVerts[0].isCrease = cleanVerts[0].isCrease || popped.isCrease;
  }
  if (cleanVerts.length < 3) return null;

  const basePoly: Point2D[] = cleanVerts.map((v) => ({ x: v.dz, y: v.y3d }));
  const area = signedArea2D(basePoly);
  if (Math.abs(area) < 1e-5) return null;

  const m = cleanVerts.length;
  let ring: SandrikRingPt[];
  if (area >= 0) {
    ring = cleanVerts.map((v, i) => {
      const next = cleanVerts[(i + 1) % m];
      return {
        dz: v.dz,
        y3d: v.y3d,
        elementId: v.elementId,
        elementName: v.elementName,
        uStart: v.uMm,
        uEnd: i + 1 < m ? next.uMm : cumUMm,
        isCrease: v.isCrease,
      };
    });
  } else {
    ring = [];
    for (let k = 0; k < m; k++) {
      const origCurr = m - 1 - k;
      const origNext = (origCurr - 1 + m) % m;
      const v = cleanVerts[origCurr];
      const edgeOwner = cleanVerts[origNext];
      ring.push({
        dz: v.dz,
        y3d: v.y3d,
        elementId: edgeOwner.elementId,
        elementName: edgeOwner.elementName,
        uStart: edgeOwner.uMm,
        uEnd: v.uMm,
        isCrease: v.isCrease,
      });
    }
  }

  const ringPoly: Point2D[] = ring.map((r) => ({ x: r.dz, y: r.y3d }));
  const tri = triangulatePolygonStrict2D(ringPoly);
  if (tri.triangles.length < 3 || tri.points.length !== m) return null;

  const uvScale = getUvScalePerMm(params);
  const mesh = new MeshAccumulator('opening', params.exportParams);

  const A = ring.map((r) => v3(run.xLeft - r.dz, r.y3d, zWall));
  const B = ring.map((r) => v3(run.xLeft - r.dz, r.y3d, zWall + r.dz));
  const C = ring.map((r) => v3(run.xRight + r.dz, r.y3d, zWall + r.dz));
  const D = ring.map((r) => v3(run.xRight + r.dz, r.y3d, zWall));

  const frontSpanMm = Math.max(1, run.xRight - run.xLeft);
  const maxDz = ring.reduce((acc, r) => Math.max(acc, r.dz), 0);

  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    const ri = ring[i];
    const rj = ring[j];
    const dDz = rj.dz - ri.dz;
    const dY = rj.y3d - ri.y3d;
    const segLen = Math.hypot(dDz, dY);
    if (segLen < 1e-6) continue;

    // Outward 2D normal in (z, y) CCW ring
    const nZ = dY / segLen;
    const nY = -dDz / segLen;
    const uA = ri.uStart * uvScale;
    const uB = ri.uEnd * uvScale;

    // Span 1: Left 90° horizontal return wing (A -> B), outward normal rotated +90° around Y
    const leftNorm = v3(-nZ, nY, 0);
    const hasDi = ri.dz > 1e-4;
    const hasDj = rj.dz > 1e-4;
    if (hasDi && hasDj) {
      const va0 = mesh.addVertex(A[i], leftNorm, { u: uA, v: 0 });
      const vb0 = mesh.addVertex(B[i], leftNorm, { u: uA, v: ri.dz * uvScale });
      const vb1 = mesh.addVertex(B[j], leftNorm, { u: uB, v: rj.dz * uvScale });
      const va1 = mesh.addVertex(A[j], leftNorm, { u: uB, v: 0 });
      mesh.addQuad(va0, vb0, vb1, va1, ri.elementId, ri.elementName, semanticType);
    } else if (!hasDi && hasDj) {
      const va0 = mesh.addVertex(A[i], leftNorm, { u: uA, v: 0 });
      const vb1 = mesh.addVertex(B[j], leftNorm, { u: uB, v: rj.dz * uvScale });
      const va1 = mesh.addVertex(A[j], leftNorm, { u: uB, v: 0 });
      mesh.addTriangle(va0, vb1, va1, ri.elementId, ri.elementName, 1e-6, semanticType);
    } else if (hasDi && !hasDj) {
      const va0 = mesh.addVertex(A[i], leftNorm, { u: uA, v: 0 });
      const vb0 = mesh.addVertex(B[i], leftNorm, { u: uA, v: ri.dz * uvScale });
      const va1 = mesh.addVertex(A[j], leftNorm, { u: uB, v: 0 });
      mesh.addTriangle(va0, vb0, va1, ri.elementId, ri.elementName, 1e-6, semanticType);
    }

    // Span 2: Center horizontal front beam (B -> C)
    const centerNorm = v3(0, nY, nZ);
    const vBase = (maxDz + 20) * uvScale;
    const vc00 = mesh.addVertex(B[i], centerNorm, {
      u: uA,
      v: vBase + (B[i].x - run.xLeft) * uvScale,
    });
    const vc10 = mesh.addVertex(C[i], centerNorm, {
      u: uA,
      v: vBase + (C[i].x - run.xLeft) * uvScale,
    });
    const vc11 = mesh.addVertex(C[j], centerNorm, {
      u: uB,
      v: vBase + (C[j].x - run.xLeft) * uvScale,
    });
    const vc01 = mesh.addVertex(B[j], centerNorm, {
      u: uB,
      v: vBase + (B[j].x - run.xLeft) * uvScale,
    });
    mesh.addQuad(vc00, vc10, vc11, vc01, ri.elementId, ri.elementName, semanticType);

    // Span 3: Right 90° horizontal return wing (C -> D), outward normal rotated -90° around Y
    const rightNorm = v3(nZ, nY, 0);
    const vRightBase = vBase + (frontSpanMm + maxDz * 2 + 40) * uvScale;
    if (hasDi && hasDj) {
      const vr00 = mesh.addVertex(C[i], rightNorm, { u: uA, v: vRightBase });
      const vr10 = mesh.addVertex(D[i], rightNorm, {
        u: uA,
        v: vRightBase + ri.dz * uvScale,
      });
      const vr11 = mesh.addVertex(D[j], rightNorm, {
        u: uB,
        v: vRightBase + rj.dz * uvScale,
      });
      const vr01 = mesh.addVertex(C[j], rightNorm, { u: uB, v: vRightBase });
      mesh.addQuad(vr00, vr10, vr11, vr01, ri.elementId, ri.elementName, semanticType);
    } else if (!hasDi && hasDj) {
      const vr00 = mesh.addVertex(C[i], rightNorm, { u: uA, v: vRightBase });
      const vr11 = mesh.addVertex(D[j], rightNorm, {
        u: uB,
        v: vRightBase + rj.dz * uvScale,
      });
      const vr01 = mesh.addVertex(C[j], rightNorm, { u: uB, v: vRightBase });
      mesh.addTriangle(vr00, vr11, vr01, ri.elementId, ri.elementName, 1e-6, semanticType);
    } else if (hasDi && !hasDj) {
      const vr00 = mesh.addVertex(C[i], rightNorm, { u: uA, v: vRightBase });
      const vr10 = mesh.addVertex(D[i], rightNorm, {
        u: uA,
        v: vRightBase + ri.dz * uvScale,
      });
      const vr11 = mesh.addVertex(D[j], rightNorm, {
        u: uB,
        v: vRightBase + rj.dz * uvScale,
      });
      mesh.addTriangle(vr00, vr10, vr11, ri.elementId, ri.elementName, 1e-6, semanticType);
    }

    // Crisp feature edges along miter/cap contours & crease rails only (never along interior curve tessellations)
    mesh.addEdge(B[i], B[j]);
    mesh.addEdge(C[i], C[j]);
    if (hasDi || hasDj) {
      mesh.addEdge(A[i], A[j]);
      mesh.addEdge(D[i], D[j]);
    }
    if (ri.isCrease) {
      if (hasDi) {
        mesh.addEdge(A[i], B[i]);
        mesh.addEdge(C[i], D[i]);
      }
      mesh.addEdge(B[i], C[i]);
    }
  }

  // Wall-plane back caps at Z = zWall closing left & right 90° return wings cleanly
  const capNorm = v3(0, 0, -1);
  const capUOffset = (cumUMm + 20) * uvScale;
  const leftCapVerts = A.map((pt, idx) =>
    mesh.addVertex(pt, capNorm, {
      u: capUOffset + ring[idx].dz * uvScale,
      v: ring[idx].y3d * uvScale,
    })
  );
  const rightCapVerts = D.map((pt, idx) =>
    mesh.addVertex(pt, capNorm, {
      u: capUOffset + (maxDz + 20 + ring[idx].dz) * uvScale,
      v: ring[idx].y3d * uvScale,
    })
  );

  for (let i = 0; i < tri.triangles.length; i += 3) {
    const i0 = tri.triangles[i];
    const i1 = tri.triangles[i + 1];
    const i2 = tri.triangles[i + 2];
    mesh.addTriangle(
      leftCapVerts[i0],
      leftCapVerts[i1],
      leftCapVerts[i2],
      '__cap__',
      `${capLabelPrefix} (лев.)`,
      1e-6,
      'caps'
    );
    mesh.addTriangle(
      rightCapVerts[i0],
      rightCapVerts[i2],
      rightCapVerts[i1],
      '__cap__',
      `${capLabelPrefix} (прав.)`,
      1e-6,
      'caps'
    );
  }

  return mesh.finalize({
    operator: 'opening',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: downgraded,
    maxChordErrorMm: 0,
    hasApproxSplines: sub.hasApproxSplines,
    warnings,
  });
}

/**
 * Builds a window/door casing ("Проем") by sweeping a scaled, rotated, offset 2D profile
 * along a vertical U-shaped, closed rectangular, arched, or custom opening path with
 * exact watertight mitered corners and optional crowning "Сандрик" horizontal returns.
 */
export function buildOpeningMesh(
  profile: Profile2D,
  params: OpeningParams
): TessellationResult {
  const { lod, downgraded } = buildAdaptiveLodWithBudget(params, (candidate) => {
    const s = buildSampledProfile(profile, params.pxPerMm ?? 4, candidate, false);
    const { path } = buildOpeningPathPoints(params, candidate, params.exportParams);
    return s.vertices.length * Math.max(2, path.length) * 2;
  });

  const warnings = profile.validation.warnings.map((w) => w.message);
  if (!profile.validation.isValid) {
    return buildEmptyResult(
      'opening',
      profile,
      lod,
      [...profile.validation.errors.map((e) => e.message), ...warnings],
      params
    );
  }

  const { path, closedPath, sharpCorners } = buildOpeningPathPoints(
    params,
    lod,
    params.exportParams
  );
  const scaledProfile = transformProfile2DForOpening(profile, params);

  const sandrikSet = new Set(params.sandrikElementIds ?? []);
  const sillSet = new Set(
    (params.sillElementIds ?? []).filter((id) => !sandrikSet.has(id))
  );
  const hasAnySpecial =
    (sandrikSet.size > 0 &&
      scaledProfile.segments.some((s) => sandrikSet.has(s.elementId))) ||
    (sillSet.size > 0 &&
      scaledProfile.segments.some((s) => sillSet.has(s.elementId)));

  if (!hasAnySpecial) {
    const frames = buildOpeningSweepFrames(
      scaledProfile,
      path,
      closedPath,
      sharpCorners,
      params,
      lod
    );
    const spanCount = closedPath ? frames.length : Math.max(1, frames.length - 1);
    const frameSemantics = new Array<SemanticElementType>(spanCount).fill(
      'window_frame'
    );

    return sweepMitreProfile(scaledProfile, path, sharpCorners, {
      ...params,
      operator: 'opening',
      closedPath,
      planarXY: false,
      alignProfileSpineToPath: true,
      frameSemantics,
      capSemantic: 'caps',
      customFrames: frames,
    });
  }

  type OpeningRole = 'normal' | 'sandrik' | 'sill';
  const pxPerMm = params.pxPerMm ?? 4;
  const segCount = scaledProfile.segments.length;
  const roles: OpeningRole[] = scaledProfile.segments.map((s) =>
    sandrikSet.has(s.elementId)
      ? 'sandrik'
      : sillSet.has(s.elementId)
        ? 'sill'
        : 'normal'
  );
  // Bridge zero-height horizontal connector segments between identical neighbor roles
  for (let i = 0; i < segCount; i++) {
    const s = scaledProfile.segments[i];
    if (
      roles[i] === 'normal' &&
      !sandrikSet.has(s.elementId) &&
      !sillSet.has(s.elementId) &&
      s.kind === 'line' &&
      Math.abs(s.end.y - s.start.y) < 1e-4
    ) {
      let prevRole: OpeningRole | null = null;
      for (let j = i - 1; j >= 0; j--) {
        if (Math.abs(scaledProfile.segments[j].end.y - scaledProfile.segments[j].start.y) >= 1e-4) {
          prevRole = roles[j];
          break;
        }
      }
      let nextRole: OpeningRole | null = null;
      for (let j = i + 1; j < segCount; j++) {
        if (Math.abs(scaledProfile.segments[j].end.y - scaledProfile.segments[j].start.y) >= 1e-4) {
          nextRole = roles[j];
          break;
        }
      }
      if (prevRole !== null && prevRole === nextRole) {
        roles[i] = prevRole;
      }
    }
  }

  const blocks: Array<{ role: OpeningRole; segments: ProfileSegment2D[] }> = [];
  for (let i = 0; i < segCount; i++) {
    const role = roles[i];
    const seg = scaledProfile.segments[i];
    const prev = blocks[blocks.length - 1];
    if (prev && prev.role === role) {
      prev.segments.push(seg);
    } else {
      blocks.push({ role, segments: [seg] });
    }
  }

  // Transform metrics matching buildOpeningSweepFrames on full scaledProfile
  const { cosT, sinT, xMin, yMin, zShift, uShift } = computeOpeningFrameShifts(
    scaledProfile,
    params,
    pxPerMm,
    lod
  );

  const frames = buildOpeningSweepFrames(
    scaledProfile,
    path,
    closedPath,
    sharpCorners,
    params,
    lod
  );
  const frameSpanCount = closedPath ? frames.length : Math.max(1, frames.length - 1);
  const frameSemantics = new Array<SemanticElementType>(frameSpanCount).fill(
    'window_frame'
  );

  const nonSandrikSubs: Profile2D[] = [];
  const sandrikSubs: Profile2D[] = [];
  const sillSubs: Profile2D[] = [];
  let maxOutwardNon = -Infinity;
  let hasNonSandrik = false;

  for (const block of blocks) {
    let minBY = Infinity;
    let maxBY = -Infinity;
    for (const s of block.segments) {
      minBY = Math.min(minBY, s.start.y, s.end.y);
      maxBY = Math.max(maxBY, s.start.y, s.end.y);
    }
    if (maxBY - minBY < 1e-4) continue;

    const sub = buildSubProfileForBlock(
      scaledProfile,
      block.segments,
      xMin,
      true
    );
    if (block.role === 'sandrik') {
      sandrikSubs.push(sub);
    } else if (block.role === 'sill') {
      sillSubs.push(sub);
    } else {
      hasNonSandrik = true;
      nonSandrikSubs.push(sub);
      const subSampled = buildSampledProfile(sub, pxPerMm, lod, false);
      for (const v of subSampled.vertices) {
        const px = v.x - xMin;
        const py = v.y;
        const outVal = uShift + sinT * px + cosT * py;
        if (outVal > maxOutwardNon) maxOutwardNon = outVal;
      }
    }
  }

  const parts: TessellationResult[] = [];
  const subCommonOpts: TessellationOptions = {
    lodLevel: lod.level,
    pxPerMm,
    mobileMode: params.mobileMode,
    economyMode: params.economyMode,
    targetSegmentPxOverride: lod.targetSegmentPx,
    exportParams: params.exportParams,
  };

  for (const sub of nonSandrikSubs) {
    parts.push(
      sweepMitreProfile(sub, path, sharpCorners, {
        ...subCommonOpts,
        operator: 'opening',
        closedPath,
        planarXY: false,
        alignProfileSpineToPath: true,
        frameSemantics,
        capSemantic: 'caps',
        customFrames: frames,
      })
    );
  }

  const buildAdjustedHorizontalRun = (
    rawRun: OpeningHorizontalRun,
    overhangMm: number
  ): OpeningHorizontalRun => {
    let xLeft = rawRun.xLeft;
    let xRight = rawRun.xRight;
    if (hasNonSandrik && Number.isFinite(maxOutwardNon)) {
      const candLeft = rawRun.hasLeftJamb ? xLeft - maxOutwardNon : xLeft;
      const candRight = rawRun.hasRightJamb ? xRight + maxOutwardNon : xRight;
      if (candRight - candLeft > 1) {
        xLeft = candLeft;
        xRight = candRight;
      }
    } else {
      const outMm = params.offsetOutwardMm ?? 0;
      const candLeft = rawRun.hasLeftJamb ? xLeft - outMm : xLeft;
      const candRight = rawRun.hasRightJamb ? xRight + outMm : xRight;
      if (candRight - candLeft > 1) {
        xLeft = candLeft;
        xRight = candRight;
      }
    }

    // Shift both edges inward toward symmetry axis (along X / red axis) by 2D anchor offset
    const rawAnchorShift = Math.max(0, scaledProfile.anchorOffsetXMm ?? 0);
    const maxSafeShift = Math.max(0, (xRight - xLeft) * 0.5 - 1);
    const anchorShift = Math.min(rawAnchorShift, maxSafeShift);
    xLeft += anchorShift;
    xRight -= anchorShift;

    // Expand symmetrically outward for sill side overhang
    const safeOverhang = Math.max(0, overhangMm);
    xLeft -= safeOverhang;
    xRight += safeOverhang;

    return { ...rawRun, xLeft, xRight };
  };

  const computeRunWallZ = (subs: Profile2D[], adjRun: OpeningHorizontalRun): number => {
    let minRunZFront = Infinity;
    for (const sub of subs) {
      const sSampled = buildSampledProfile(sub, pxPerMm, lod, false);
      for (const v of sSampled.vertices) {
        const zf = adjRun.z + zShift + cosT * (v.x - xMin) - sinT * v.y;
        if (zf < minRunZFront) minRunZFront = zf;
      }
    }
    return minRunZFront >= adjRun.z - 1e-4
      ? adjRun.z
      : Math.min(adjRun.z, minRunZFront);
  };

  const horizTopRuns = extractOpeningHorizontalTopRuns(path, closedPath);
  if (sandrikSubs.length > 0 && horizTopRuns.length === 0) {
    warnings.push(
      'Сандрик пропущен: в текущем пути нет горизонтального участка.'
    );
  } else if (sandrikSubs.length > 0) {
    for (const rawRun of horizTopRuns) {
      const adjRun = buildAdjustedHorizontalRun(rawRun, 0);
      const zWall = computeRunWallZ(sandrikSubs, adjRun);

      for (const sub of sandrikSubs) {
        const sandrikPart = buildSandrikHorizontalReturnMesh(sub, adjRun, {
          xMin,
          yMin,
          uShift,
          uSign: 1,
          zShift,
          zWall,
          cosT,
          sinT,
          pxPerMm,
          lod,
          downgraded,
          warnings,
          params,
          semanticType: 'horizontal_cornice',
          capLabelPrefix: 'Торцевая грань сандрика',
        });
        if (sandrikPart && sandrikPart.meta.triangleCount > 0) {
          parts.push(sandrikPart);
        }
      }
    }
  }

  const horizBottomRuns = extractOpeningHorizontalBottomRuns(path, closedPath);
  if (sillSubs.length > 0 && horizBottomRuns.length === 0) {
    warnings.push(
      'Подоконник пропущен: в текущем пути нет нижнего горизонтального участка.'
    );
  } else if (sillSubs.length > 0) {
    const sillOverhang = Math.max(0, params.sillOverhangMm ?? 0);
    const sillOffsetY = Number.isFinite(params.sillOffsetYMm)
      ? (params.sillOffsetYMm as number)
      : 0;
    // Preserve upright vertical order of profile elements (higher in 2D stays higher in 3D)
    // and ensure the base Подоконник volume sits at or below the bottom path line (maxY <= run.y),
    // shifted vertically across all sill elements by sillOffsetY (mm).
    let minRotU = Infinity;
    let maxRotU = -Infinity;
    for (const sub of sillSubs) {
      const sSampled = buildSampledProfile(sub, pxPerMm, lod, false);
      for (const v of sSampled.vertices) {
        const rotU = sinT * (v.x - xMin) + cosT * v.y;
        if (rotU < minRotU) minRotU = rotU;
        if (rotU > maxRotU) maxRotU = rotU;
      }
    }
    const minSillU = Number.isFinite(minRotU) ? uShift + minRotU : uShift;
    const sillTopOffset = -Math.max(0, minSillU) + sillOffsetY;
    const sillUShift = Number.isFinite(maxRotU)
      ? sillTopOffset - maxRotU
      : uShift + sillOffsetY;

    for (const rawRun of horizBottomRuns) {
      const adjRun = buildAdjustedHorizontalRun(rawRun, sillOverhang);
      const zWall = computeRunWallZ(sillSubs, adjRun);

      for (const sub of sillSubs) {
        const sillPart = buildSandrikHorizontalReturnMesh(sub, adjRun, {
          xMin,
          yMin,
          uShift: sillUShift,
          uSign: 1,
          zShift,
          zWall,
          cosT,
          sinT,
          pxPerMm,
          lod,
          downgraded,
          warnings,
          params,
          semanticType: 'window_sill',
          capLabelPrefix: 'Торцевая грань подоконника',
        });
        if (sillPart && sillPart.meta.triangleCount > 0) {
          parts.push(sillPart);
        }
      }
    }
  }

  if (parts.length === 0) {
    return buildEmptyResult('opening', scaledProfile, lod, warnings, params);
  }
  if (parts.length === 1) {
    return {
      ...parts[0],
      meta: {
        ...parts[0].meta,
        warnings: [...new Set([...warnings, ...parts[0].meta.warnings])],
      },
    };
  }

  return mergeTessellationResults(parts, {
    operator: 'opening',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: downgraded,
    hasApproxSplines: scaledProfile.hasApproxSplines,
    warnings: [...new Set(warnings)],
    exportParams: params.exportParams,
  });
}

