import type { Point2D } from '@/lib/cad-engine';
import {
  computeArcSegments,
  computeMaxChordError,
  exportParamsToLodConfig,
  getLodConfig,
  type ExportTessellationParams,
  type LodConfig,
  type LodLevel,
} from '../lod';
import {
  type Profile2D,
  type ProfileSegment2D,
} from '../profile';
import {
  type Vec3,
  type SemanticElementType,
  type MaterialZone,
  type ElementTriangleRange,
  type SemanticTriangleRange,
  type TessellationMeta,
  type TessellationResult,
  type TessellationOptions,
  type UV2,
  UV_REFERENCE_TEXTURE_SIZE_PX,
  getTexelDensityPxPerMeter,
} from './types';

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

export interface SampledPolylineVertex {
  x: number;
  y: number;
  uMm: number;
  elementId: string;
  elementName: string;
  smoothWithNext: boolean;
  isClosing: boolean;
}

export interface SampledProfileInfo {
  vertices: SampledPolylineVertex[];
  closedLoop: Point2D[];
  maxChordErrorMm: number;
}

export function v3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function v3Sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function v3Add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function v3Scale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function v3Dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function v3Cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function v3Len(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

export function v3Norm(a: Vec3, fallback: Vec3 = { x: 0, y: 1, z: 0 }): Vec3 {
  const l = v3Len(a);
  if (l < 1e-8) return { ...fallback };
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

export function rotateVectorAroundAxis(v: Vec3, axisUnit: Vec3, angleRad: number): Vec3 {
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

export function rotatePointAroundAxis(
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

export function buildSampledProfile(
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

export function signedArea2D(poly: Point2D[]): number {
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

export function buildSegmentCreaseTable(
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

export class MeshAccumulator {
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

export function buildAdaptiveLodWithBudget(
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

export function buildEmptyResult(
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
