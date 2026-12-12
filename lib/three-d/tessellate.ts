import type { Line2D, Point2D } from '@/lib/cad-engine';
import {
  computeArcSegments,
  computeMaxChordError,
  getLodConfig,
  type LodConfig,
  type LodLevel,
} from './lod';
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

export interface ElementTriangleRange {
  elementId: string;
  elementName: string;
  startIndex: number;
  count: number;
}

export interface TessellationMeta {
  operator:
    | 'extrude'
    | 'sweep'
    | 'revolve'
    | 'loft'
    | 'hybrid'
    | 'square'
    | 'pediment';
  triangleCount: number;
  vertexCount: number;
  lodLevel: LodLevel;
  effectiveTargetSegmentPx: number;
  lodDowngraded: boolean;
  maxChordErrorMm: number;
  hasApproxSplines: boolean;
  elementRanges: ElementTriangleRange[];
  boundingBox: {
    min: Vec3;
    max: Vec3;
  };
  warnings: string[];
}

export interface TessellationResult {
  positions: Float32Array;
  normals: Float32Array;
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
  horizontal?: boolean;
  centered?: boolean;
}

export interface SweepParams extends TessellationOptions {
  path: SweepPathSpec;
  orient?: 'tangent' | 'fixed';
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

export interface PedimentParams extends TessellationOptions {
  pedimentWidth: number;
  pedimentAngle: number;
  moldingMode?: 'denticular' | 'mutular';
  jointMode?: 'vignola' | 'mitre';
  returnDepthMm?: number;
  elementPlacements?: Record<string, PedimentElementPlacement>;
}

export interface SweepMitreOptions extends TessellationOptions {
  closedPath?: boolean;
  orient?: 'tangent' | 'fixed';
  planarXY?: boolean;
  alignProfileSpineToPath?: boolean;
  customFrames?: Array<{
    origin: Vec3;
    right: Vec3;
    up: Vec3;
    tangent: Vec3;
    segRightOut?: Vec3;
    segUpOut?: Vec3;
  }>;
}

interface SampledPolylineVertex {
  x: number;
  y: number;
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

function sampleSegmentAdaptive(
  seg: ProfileSegment2D,
  yOffset: number,
  pxPerMm: number,
  lod: LodConfig
): { points: Point2D[]; maxChordErrorMm: number } {
  const maxChordTarget = lod.level === 'near' ? 0.045 : undefined;

  if (seg.kind === 'line') {
    if (seg.points && seg.points.length >= 2) {
      return {
        points: seg.points.map((p) => ({ x: p.x, y: p.y - yOffset })),
        maxChordErrorMm: 0,
      };
    }
    return {
      points: [
        { x: seg.start.x, y: seg.start.y - yOffset },
        { x: seg.end.x, y: seg.end.y - yOffset },
      ],
      maxChordErrorMm: 0,
    };
  }

  if (seg.kind === 'spline' && seg.controlPoints) {
    const [p0, p1, p2, p3] = seg.controlPoints;
    const approxLen =
      Math.hypot(p1.x - p0.x, p1.y - p0.y) +
      Math.hypot(p2.x - p1.x, p2.y - p1.y) +
      Math.hypot(p3.x - p2.x, p3.y - p2.y);
    const n = computeArcSegments(approxLen, pxPerMm, lod.targetSegmentPx, {
      min: Math.max(6, lod.minArcSegments),
      max: Math.max(lod.splineSubdivisions, lod.maxArcSegments),
    });
    const pts: Point2D[] = [];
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
    }
    if (
      seg.lineEnd &&
      Math.hypot(seg.lineEnd.x - p3.x, seg.lineEnd.y - p3.y) > 1e-5
    ) {
      pts.push({ x: seg.lineEnd.x, y: seg.lineEnd.y - yOffset });
    }
    return { points: pts, maxChordErrorMm: 0 };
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
    // Ramanujan-like arc perimeter approximation scaled by span/(2pi)
    const fullEllipseLen =
      Math.PI * (3 * (rx + ry) - Math.sqrt(Math.max(0, (3 * rx + ry) * (rx + 3 * ry))));
    const arcLenMm =
      Math.abs(rx - ry) < 1e-5
        ? rMax * totalAngleRad
        : (fullEllipseLen * spanDeg) / 360;

    const segs = computeArcSegments(arcLenMm, pxPerMm, lod.targetSegmentPx, {
      min: lod.minArcSegments,
      max: lod.maxArcSegments,
      radiusMm: rMax,
      totalAngleRad,
      maxChordErrorMm: maxChordTarget,
    });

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

    const pts: Point2D[] = [];
    for (let i = 0; i <= segs; i++) {
      if (i === 0) {
        pts.push({ x: seg.start.x, y: seg.start.y - yOffset });
        continue;
      }
      if (i === segs) {
        pts.push({ x: seg.end.x, y: seg.end.y - yOffset });
        continue;
      }
      const u = i / segs;
      const deg = forward ? a1 + u * spanDeg : a1 + (1 - u) * spanDeg;
      const rad = deg * degToRad;
      pts.push({
        x: cx + rx * Math.cos(rad),
        y: cy + ry * Math.sin(rad) - yOffset,
      });
    }

    const stepTheta = totalAngleRad / segs;
    const chordErr = computeMaxChordError(rMax, stepTheta);
    return { points: pts, maxChordErrorMm: chordErr };
  }

  return {
    points: [
      { x: seg.start.x, y: seg.start.y - yOffset },
      { x: seg.end.x, y: seg.end.y - yOffset },
    ],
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

  const pushSegment = (seg: ProfileSegment2D, isClosing: boolean) => {
    const sampled = sampleSegmentAdaptive(seg, yOffset, pxPerMm, lod);
    maxChordErrorMm = Math.max(maxChordErrorMm, sampled.maxChordErrorMm);
    const pts = sampled.points;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-6) continue;
      vertices.push({
        x: a.x,
        y: a.y,
        elementId: seg.elementId,
        elementName: seg.elementName,
        smoothWithNext: i < pts.length - 2 && seg.kind !== 'line',
        isClosing,
      });
    }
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
      if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-5) {
        vertices.push({
          x: a.x,
          y: a.y,
          elementId: '__closing__',
          elementName: 'Замыкание к оси',
          smoothWithNext: false,
          isClosing: true,
        });
      }
    }
  } else if (lastSeg) {
    vertices.push({
      x: lastSeg.end.x,
      y: lastSeg.end.y - yOffset,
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
  for (const seg of segs) {
    const pts = sampleSegmentAdaptive(seg, yOffset, pxPerMm, lod).points;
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
    entries.push({ seg, pts, isCrease, startT, endT });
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
  public indices: number[] = [];
  public edgePositions: number[] = [];
  private edgeKeys = new Set<string>();
  private rangeMap = new Map<
    string,
    { elementName: string; triangles: number[] }
  >();
  private ungroupedTriangles: number[] = [];
  private min: Vec3 = { x: Infinity, y: Infinity, z: Infinity };
  private max: Vec3 = { x: -Infinity, y: -Infinity, z: -Infinity };

  public addVertex(pos: Vec3, norm: Vec3): number {
    const idx = this.positions.length / 3;
    this.positions.push(pos.x, pos.y, pos.z);
    const n = v3Norm(norm);
    this.normals.push(n.x, n.y, n.z);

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

  public addTriangle(
    a: number,
    b: number,
    c: number,
    elementId?: string,
    elementName?: string,
    minArea = 1e-6
  ): void {
    if (a === b || b === c || c === a) return;
    if (minArea > 0 && this.triangleArea(a, b, c) < minArea) return;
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
    elementName?: string
  ): void {
    this.addTriangle(v00, v10, v11, elementId, elementName);
    this.addTriangle(v00, v11, v01, elementId, elementName);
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
      for (const idx of entry.triangles) {
        finalIndices.push(idx);
      }
      elementRanges.push({
        elementId,
        elementName: entry.elementName,
        startIndex,
        count: entry.triangles.length,
      });
    }

    if (this.ungroupedTriangles.length > 0) {
      for (const idx of this.ungroupedTriangles) {
        finalIndices.push(idx);
      }
    }

    const hasBounds = Number.isFinite(this.min.x);
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      indices: new Uint32Array(finalIndices),
      edgePositions: new Float32Array(this.edgePositions),
      meta: {
        ...metaBase,
        triangleCount: Math.floor(finalIndices.length / 3),
        vertexCount: Math.floor(this.positions.length / 3),
        elementRanges,
        boundingBox: hasBounds
          ? { min: { ...this.min }, max: { ...this.max } }
          : { min: v3(0, 0, 0), max: v3(0, 0, 0) },
      },
    };
  }
}

function buildAdaptiveLodWithBudget(
  options: TessellationOptions,
  estimateTriangles: (lod: LodConfig) => number
): { lod: LodConfig; downgraded: boolean } {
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
  warnings: string[]
): TessellationResult {
  return {
    positions: new Float32Array(0),
    normals: new Float32Array(0),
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
    return buildEmptyResult('extrude', profile, lod, [
      ...profile.validation.errors.map((e) => e.message),
      ...warnings,
    ]);
  }

  const sampled = buildSampledProfile(profile, pxPerMm, lod, false);
  const mesh = new MeshAccumulator();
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

  for (const entry of creaseTable) {
    const { seg, pts, isCrease } = entry;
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

      const v00 = mesh.addVertex(v3(a.x, a.y, zMin), n);
      const v10 = mesh.addVertex(v3(b.x, b.y, zMin), n);
      const v11 = mesh.addVertex(v3(b.x, b.y, zMax), n);
      const v01 = mesh.addVertex(v3(a.x, a.y, zMax), n);

      if (normalSign >= 0) {
        mesh.addQuad(v00, v10, v11, v01, seg.elementId, seg.elementName);
      } else {
        mesh.addQuad(v00, v01, v11, v10, seg.elementId, seg.elementName);
      }

      if (!isClosed) {
        // Double-sided back wall when contour is open
        const nb = v3(-nx, -ny, 0);
        const b00 = mesh.addVertex(v3(a.x, a.y, zMin), nb);
        const b10 = mesh.addVertex(v3(b.x, b.y, zMin), nb);
        const b11 = mesh.addVertex(v3(b.x, b.y, zMax), nb);
        const b01 = mesh.addVertex(v3(a.x, a.y, zMax), nb);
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

  // Front & back triangulated caps
  if (isClosed) {
    const tri = triangulatePolygon2D(sampled.closedLoop);
    if (tri.triangles.length >= 3) {
      const frontNorm = v3(0, 0, 1);
      const backNorm = v3(0, 0, -1);
      const frontBase = tri.points.map((p) =>
        mesh.addVertex(v3(p.x, p.y, zMax), frontNorm)
      );
      const backBase = tri.points.map((p) =>
        mesh.addVertex(v3(p.x, p.y, zMin), backNorm)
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
  lod: LodConfig
): Vec3[] {
  const forceHorizontal = Boolean(spec.horizontal);
  if (spec.kind === 'custom' && spec.points && spec.points.length >= 2) {
    const pts: Vec3[] = [];
    for (const raw of spec.points) {
      const p: Vec3 = forceHorizontal ? { x: raw.x, y: 0, z: raw.z } : { ...raw };
      const prev = pts[pts.length - 1];
      if (!prev || v3Len(v3Sub(p, prev)) > 1e-4) {
        pts.push(p);
      }
    }
    return pts.length >= 2 ? pts : [v3(0, 0, 0), v3(0, 0, 100)];
  }

  if (spec.kind === 'arc') {
    const radius = Math.max(5, Math.abs(spec.radius_mm ?? 180));
    const angleDeg = Math.max(5, Math.min(350, Math.abs(spec.angleDeg ?? 90)));
    const totalRad = (angleDeg * Math.PI) / 180;
    const steps = Math.max(
      8,
      Math.round((lod.sweepPathSegmentsPerArc * angleDeg) / 90)
    );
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
  const orient = params.orient ?? 'tangent';

  const { lod, downgraded } = buildAdaptiveLodWithBudget(params, (candidate) => {
    const s = buildSampledProfile(profile, pxPerMm, candidate, false);
    const pathPts = buildSweepPathPoints(params.path, candidate);
    return s.vertices.length * pathPts.length * 2;
  });

  const warnings = profile.validation.warnings.map((w) => w.message);
  if (!profile.validation.isValid) {
    return buildEmptyResult('sweep', profile, lod, [
      ...profile.validation.errors.map((e) => e.message),
      ...warnings,
    ]);
  }

  const pathPts = buildSweepPathPoints(params.path, lod);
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

  const frames = buildSweepFrames(pathPts, orient);
  const mesh = new MeshAccumulator();
  const loopArea = isClosed ? signedArea2D(sampled.closedLoop) : -1;
  const normalSign = loopArea >= 0 ? 1 : -1;

  const mapPoint = (frame: SweepFrame, px: number, py: number): Vec3 => ({
    x: frame.origin.x + frame.right.x * px + frame.up.x * py,
    y: frame.origin.y + frame.right.y * px + frame.up.y * py,
    z: frame.origin.z + frame.right.z * px + frame.up.z * py,
  });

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

  const frameIsCrease = frames.map((_, fIdx) => {
    if (fIdx === 0 || fIdx === frames.length - 1) return true;
    if (params.path.kind === 'arc') return false;
    const tPrev = v3Norm(v3Sub(pathPts[fIdx], pathPts[fIdx - 1]));
    const tNext = v3Norm(v3Sub(pathPts[fIdx + 1], pathPts[fIdx]));
    return v3Dot(tPrev, tNext) < 0.978;
  });

  for (const entry of creaseTable) {
    const { seg, pts, isCrease } = entry;
    for (let p = 0; p < pts.length - 1; p++) {
      const a = pts[p];
      const b = pts[p + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      const nx = (normalSign * dy) / len;
      const ny = (-normalSign * dx) / len;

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

        const v00 = mesh.addVertex(mapPoint(f0, a.x, a.y), n0);
        const v10 = mesh.addVertex(mapPoint(f0, b.x, b.y), n0);
        const v11 = mesh.addVertex(mapPoint(f1, b.x, b.y), n1);
        const v01 = mesh.addVertex(mapPoint(f1, a.x, a.y), n1);

        if (normalSign >= 0) {
          mesh.addQuad(v00, v10, v11, v01, seg.elementId, seg.elementName);
        } else {
          mesh.addQuad(v00, v01, v11, v10, seg.elementId, seg.elementName);
        }

        if (!isClosed) {
          const b00 = mesh.addVertex(mapPoint(f0, a.x, a.y), v3Scale(n0, -1));
          const b10 = mesh.addVertex(mapPoint(f0, b.x, b.y), v3Scale(n0, -1));
          const b11 = mesh.addVertex(mapPoint(f1, b.x, b.y), v3Scale(n1, -1));
          const b01 = mesh.addVertex(mapPoint(f1, a.x, a.y), v3Scale(n1, -1));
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

  if (isClosed) {
    const tri = triangulatePolygon2D(sampled.closedLoop);
    if (tri.triangles.length >= 3) {
      const fStart = frames[0];
      const fEnd = frames[frames.length - 1];
      const startNorm = v3Scale(fStart.tangent, -1);
      const endNorm = fEnd.tangent;

      const startIdx = tri.points.map((pt) =>
        mesh.addVertex(mapPoint(fStart, pt.x, pt.y), startNorm)
      );
      const endIdx = tri.points.map((pt) =>
        mesh.addVertex(mapPoint(fEnd, pt.x, pt.y), endNorm)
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
 * Revolves a 2D profile around an arbitrary 3D axis (default Y axis through origin).
 * At angleDeg = 360 and closed = true, builds a watertight closed manifold without boundary edges.
 */
export function revolveProfile(
  profile: Profile2D,
  params: RevolveParams
): TessellationResult {
  const pxPerMm = params.pxPerMm ?? 4;
  const angleDeg = Math.max(1, Math.min(360, params.angleDeg || 360));
  const isFullCircle = angleDeg >= 359.999;
  const closed = params.closed ?? true;
  const axisOrigin = params.axisOrigin ?? v3(0, 0, 0);
  const axisDir = v3Norm(params.axisDirection ?? v3(0, 1, 0), v3(0, 1, 0));

  const { lod, downgraded } = buildAdaptiveLodWithBudget(params, (candidate) => {
    const s = buildSampledProfile(profile, pxPerMm, candidate, closed);
    const radSteps = Math.max(8, Math.round((candidate.revolveSegments * angleDeg) / 360));
    return s.vertices.length * radSteps * 2;
  });

  const warnings = profile.validation.warnings.map((w) => w.message);
  if (!profile.validation.isValid) {
    return buildEmptyResult('revolve', profile, lod, [
      ...profile.validation.errors.map((e) => e.message),
      ...warnings,
    ]);
  }

  const radialSteps = Math.max(
    6,
    Math.round((lod.revolveSegments * angleDeg) / 360)
  );
  const totalRad = (angleDeg * Math.PI) / 180;
  // Use negative rotation angle around +Y so (x, y, 0) sweeps toward -Z with outward normal
  const signAngle = -1;

  // For full 360 closed manifold, ensure loop closes cleanly to axis
  const sampled = buildSampledProfile(
    profile,
    pxPerMm,
    lod,
    isFullCircle && closed
  );
  const mesh = new MeshAccumulator();
  const yOffset = profile.bounds.minY;

  const isClosedPoly = (profile.closed || (isFullCircle && closed)) && sampled.closedLoop.length >= 3;
  const loopArea = isClosedPoly ? signedArea2D(sampled.closedLoop) : -1;
  const normalSign = loopArea >= 0 ? 1 : -1;

  // Build revolved side walls for each segment; reuse seam ring when isFullCircle && closed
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

  for (const entry of creaseTable) {
    const { seg, pts, isCrease } = entry;

    for (let p = 0; p < pts.length - 1; p++) {
      const a = pts[p];
      const b = pts[p + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;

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
        // Segment lies directly on the revolution axis -> zero surface area
        continue;
      }

      const ringCount = isFullCircle ? radialSteps : radialSteps + 1;
      const ringA: number[] = [];
      const ringB: number[] = [];

      let poleA: number | null = null;
      let poleB: number | null = null;
      if (aOnAxis) {
        poleA = mesh.addVertex(v3(a.x, a.y, 0), baseNormal);
      }
      if (bOnAxis) {
        poleB = mesh.addVertex(v3(b.x, b.y, 0), baseNormal);
      }

      for (let r = 0; r < ringCount; r++) {
        const phi = signAngle * ((r / radialSteps) * totalRad);
        const rotN = rotateVectorAroundAxis(baseNormal, axisDir, phi);

        if (poleA !== null) {
          ringA.push(poleA);
        } else {
          const pA = rotatePointAroundAxis(
            v3(a.x, a.y, 0),
            axisOrigin,
            axisDir,
            phi
          );
          ringA.push(mesh.addVertex(pA, rotN));
        }

        if (poleB !== null) {
          ringB.push(poleB);
        } else {
          const pB = rotatePointAroundAxis(
            v3(b.x, b.y, 0),
            axisOrigin,
            axisDir,
            phi
          );
          ringB.push(mesh.addVertex(pB, rotN));
        }
      }

      for (let r = 0; r < radialSteps; r++) {
        const nextR = isFullCircle ? (r + 1) % radialSteps : r + 1;
        const a0 = ringA[r];
        const b0 = ringB[r];
        const b1 = ringB[nextR];
        const a1 = ringA[nextR];

        if (aOnAxis) {
          if (normalSign >= 0) {
            mesh.addTriangle(a0, b0, b1, seg.elementId, seg.elementName);
          } else {
            mesh.addTriangle(a0, b1, b0, seg.elementId, seg.elementName);
          }
        } else if (bOnAxis) {
          if (normalSign >= 0) {
            mesh.addTriangle(a0, b0, a1, seg.elementId, seg.elementName);
          } else {
            mesh.addTriangle(a0, a1, b0, seg.elementId, seg.elementName);
          }
        } else {
          if (normalSign >= 0) {
            mesh.addQuad(a0, b0, b1, a1, seg.elementId, seg.elementName);
          } else {
            mesh.addQuad(a0, a1, b1, b0, seg.elementId, seg.elementName);
          }
        }
      }

      // If angleDeg < 360, outline the cut cross-section contours at phi = 0 and phi = endPhi
      if (!isFullCircle) {
        const startA = v3(a.x, a.y, 0);
        const startB = v3(b.x, b.y, 0);
        mesh.addEdge(startA, startB);
        const endPhi = signAngle * totalRad;
        mesh.addEdge(
          rotatePointAroundAxis(startA, axisOrigin, axisDir, endPhi),
          rotatePointAroundAxis(startB, axisOrigin, axisDir, endPhi)
        );
      }
    }

    // Emit horizontal revolution rings ONLY at element boundaries & sharp profile corners (never curve sample rings or radial meridians)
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

      const startIdx = tri.points.map((pt) =>
        mesh.addVertex(v3(pt.x, pt.y, 0), startCapNorm)
      );
      const endIdx = tri.points.map((pt) =>
        mesh.addVertex(
          rotatePointAroundAxis(v3(pt.x, pt.y, 0), axisOrigin, axisDir, endPhi),
          endCapNorm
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
    maxChordErrorMm: sampled.maxChordErrorMm,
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
  const closed = Boolean(params.closed);
  const smooth = Boolean(params.smooth);
  const axis = params.axis ?? 'z';
  const spanMm = Math.max(1, Math.abs(params.span_mm ?? 260));

  const validProfiles = rawProfiles.filter((p) => p.segments.length > 0);
  const fallbackProfile = rawProfiles[0];
  const baseProfile = validProfiles[0] ?? fallbackProfile;

  const { lod, downgraded } = buildAdaptiveLodWithBudget(params, (candidate) => {
    const stations = Math.max(2, validProfiles.length) * (smooth ? candidate.loftStepsPerSpan : 1);
    const ringPts = validProfiles.reduce(
      (acc, pr) =>
        Math.max(acc, buildSampledProfile(pr, pxPerMm, candidate, true).vertices.length),
      16
    );
    return stations * ringPts * 2;
  });

  if (!baseProfile || validProfiles.length === 0) {
    return buildEmptyResult('loft', baseProfile, lod, [
      'Для лофта необходим хотя бы один непустой профиль.',
    ]);
  }

  const warnings: string[] = [];
  for (const p of validProfiles) {
    if (!p.validation.isValid) {
      return buildEmptyResult('loft', p, lod, [
        ...p.validation.errors.map((e) => e.message),
      ]);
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

  const mesh = new MeshAccumulator();
  const baseMetaRing = stationRings[0];
  const ringCount = interpolatedRings.length;
  const spanLoopCount = closed && ringCount >= 3 ? ringCount : ringCount - 1;

  // Check outward orientation from first ring
  const area2D = signedArea2D(
    baseMetaRing.map((v) => ({ x: v.x, y: v.y }))
  );
  const normalSign = (area2D >= 0 ? 1 : -1) * (axis === 'y' ? -1 : 1);

  // Detect sharp corners in base ring so smooth curve-approximation rails aren't outlined
  const baseRing3D = interpolatedRings[0];
  const isSharpLoftCorner = new Array<boolean>(targetRingCount).fill(false);
  if (baseRing3D && targetRingCount >= 3) {
    for (let i = 0; i < targetRingCount; i++) {
      const prevI = (i - 1 + targetRingCount) % targetRingCount;
      const nextI = (i + 1) % targetRingCount;
      const tPrev = v3Norm(v3Sub(baseRing3D[i], baseRing3D[prevI]), v3(0, 0, 0));
      const tNext = v3Norm(v3Sub(baseRing3D[nextI], baseRing3D[i]), v3(0, 0, 0));
      if (v3Dot(tPrev, tNext) < 0.978) {
        isSharpLoftCorner[i] = true;
      }
    }
  }

  for (let s = 0; s < spanLoopCount; s++) {
    const rA = interpolatedRings[s];
    const rB = interpolatedRings[(s + 1) % ringCount];
    const emitStationRing =
      (!closed && s === 0) || (!smooth && s > 0 && s < ringCount - 1);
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

      const v00 = mesh.addVertex(p00, faceNormal);
      const v10 = mesh.addVertex(p10, faceNormal);
      const v11 = mesh.addVertex(p11, faceNormal);
      const v01 = mesh.addVertex(p01, faceNormal);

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
    const addCap = (ring3D: Vec3[], flipNormal: boolean) => {
      const poly2D = ring3D.map((p) =>
        axis === 'y' ? { x: p.x, y: p.z } : { x: p.x, y: p.y }
      );
      const tri = triangulatePolygon2D(poly2D);
      if (tri.triangles.length < 3) return;
      const coordVal =
        axis === 'y' ? ring3D[0].y : ring3D[0].z;
      const norm =
        axis === 'y'
          ? v3(0, flipNormal ? -1 : 1, 0)
          : v3(0, 0, flipNormal ? -1 : 1);
      const idxMap = tri.points.map((pt) =>
        mesh.addVertex(
          axis === 'y' ? v3(pt.x, coordVal, pt.y) : v3(pt.x, pt.y, coordVal),
          norm
        )
      );
      // Note: for axis='y', (x, z) CCW around +Y points downward (-Y), so invert flip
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
  const rangeBuckets = new Map<string, { elementName: string; indices: number[] }>();
  const ungrouped: number[] = [];

  let vertexOffset = 0;
  for (const part of parts) {
    positions.set(part.positions, vertexOffset * 3);
    normals.set(part.normals, vertexOffset * 3);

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
      }
    }
    for (let i = 0; i < part.indices.length; i++) {
      if (!covered[i]) {
        ungrouped.push(part.indices[i] + vertexOffset);
      }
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

  const hasBounds = Number.isFinite(min.x);
  return {
    positions,
    normals,
    indices: finalIndices.subarray(0, cursor),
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

  const { lod, downgraded } = buildAdaptiveLodWithBudget(params, (candidate) => {
    const s = buildSampledProfile(profile, pxPerMm, candidate, true);
    const radSteps = Math.max(
      8,
      Math.round((candidate.revolveSegments * (params.revolve.angleDeg || 360)) / 360)
    );
    const pathPts = buildSweepPathPoints(horizontalSweepPath, candidate);
    return s.vertices.length * Math.max(radSteps, pathPts.length) * 2;
  });

  const warnings = profile.validation.warnings.map((w) => w.message);
  if (!profile.validation.isValid) {
    return buildEmptyResult('hybrid', profile, lod, [
      ...profile.validation.errors.map((e) => e.message),
      ...warnings,
    ]);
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
    return buildEmptyResult('hybrid', profile, lod, [
      'Ни один блок профиля не имеет ненулевой высоты для 3D-построения.',
      ...warnings,
    ]);
  }

  return mergeTessellationResults(generatedParts, {
    operator: 'hybrid',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: downgraded,
    hasApproxSplines: profile.hasApproxSplines,
    warnings,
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
  const closed = params.closed ?? true;
  const axisX = params.axisOrigin?.x ?? 0;

  const { lod, downgraded } = buildAdaptiveLodWithBudget(params, (candidate) => {
    const s = buildSampledProfile(profile, pxPerMm, candidate, closed);
    return s.vertices.length * 8;
  });

  const warnings = profile.validation.warnings.map((w) => w.message);
  if (!profile.validation.isValid) {
    return buildEmptyResult('square', profile, lod, [
      ...profile.validation.errors.map((e) => e.message),
      ...warnings,
    ]);
  }

  const sampled = buildSampledProfile(profile, pxPerMm, lod, closed);
  const mesh = new MeshAccumulator();
  const yOffset = profile.bounds.minY;

  const isClosedPoly = (profile.closed || closed) && sampled.closedLoop.length >= 3;
  const loopArea = isClosedPoly ? signedArea2D(sampled.closedLoop) : -1;
  const normalSign = loopArea >= 0 ? 1 : -1;

  // Four sides around +Y matching negative 90-deg steps: +X, +Z, -X, -Z
  const squareCornersAt = (
    x: number,
    y: number,
    sideIdx: 0 | 1 | 2 | 3
  ): [Vec3, Vec3] => {
    const r = x - axisX;
    switch (sideIdx) {
      case 0: // +X face: Z goes -r -> +r
        return [v3(axisX + r, y, -r), v3(axisX + r, y, r)];
      case 1: // +Z face: X goes +r -> -r
        return [v3(axisX + r, y, r), v3(axisX - r, y, r)];
      case 2: // -X face: Z goes +r -> -r
        return [v3(axisX - r, y, r), v3(axisX - r, y, -r)];
      case 3: // -Z face: X goes -r -> +r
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
    const { seg, pts, isCrease } = entry;

    for (let p = 0; p < pts.length - 1; p++) {
      const a = pts[p];
      const b = pts[p + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;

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

        if (aOnAxis) {
          const poleA = mesh.addVertex(v3(axisX, a.y, 0), n);
          const vB0 = mesh.addVertex(pB0, n);
          const vB1 = mesh.addVertex(pB1, n);
          if (normalSign >= 0) {
            mesh.addTriangle(poleA, vB0, vB1, seg.elementId, seg.elementName);
          } else {
            mesh.addTriangle(poleA, vB1, vB0, seg.elementId, seg.elementName);
          }
          mesh.addEdge(v3(axisX, a.y, 0), pB0);
        } else if (bOnAxis) {
          const poleB = mesh.addVertex(v3(axisX, b.y, 0), n);
          const vA0 = mesh.addVertex(pA0, n);
          const vA1 = mesh.addVertex(pA1, n);
          if (normalSign >= 0) {
            mesh.addTriangle(vA0, poleB, vA1, seg.elementId, seg.elementName);
          } else {
            mesh.addTriangle(vA0, vA1, poleB, seg.elementId, seg.elementName);
          }
          mesh.addEdge(pA0, v3(axisX, b.y, 0));
        } else {
          const vA0 = mesh.addVertex(pA0, n);
          const vA1 = mesh.addVertex(pA1, n);
          const vB1 = mesh.addVertex(pB1, n);
          const vB0 = mesh.addVertex(pB0, n);
          if (normalSign >= 0) {
            mesh.addQuad(vA0, vB0, vB1, vA1, seg.elementId, seg.elementName);
          } else {
            mesh.addQuad(vA0, vA1, vB1, vB0, seg.elementId, seg.elementName);
          }
          // The 4 diagonal miter ridges are real 90-deg square corners
          mesh.addEdge(pA0, pB0);
        }
      }
    }

    // Horizontal square boundary rings only at element boundaries & sharp profile corners (never curve sample rings)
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

  const warnings = profile.validation.warnings.map((w) => w.message);
  if (!profile.validation.isValid || path.length < 2) {
    return buildEmptyResult('pediment', profile, lod, [
      ...profile.validation.errors.map((e) => e.message),
      ...warnings,
    ]);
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

  const mesh = new MeshAccumulator();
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

  for (const entry of creaseTable) {
    const { seg, pts, isCrease } = entry;
    for (let p = 0; p < pts.length - 1; p++) {
      const a = pts[p];
      const b = pts[p + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;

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

        const p00 = mapPoint(f0, a.x, a.y);
        const p10 = mapPoint(f0, b.x, b.y);
        const p11 = mapPoint(f1, b.x, b.y);
        const p01 = mapPoint(f1, a.x, a.y);

        const v00 = mesh.addVertex(p00, segNorm);
        const v10 = mesh.addVertex(p10, segNorm);
        const v11 = mesh.addVertex(p11, segNorm);
        const v01 = mesh.addVertex(p01, segNorm);

        const forwardQuad = normalSign >= 0 ? !flipWinding : flipWinding;
        if (forwardQuad) {
          mesh.addQuad(v00, v10, v11, v01, seg.elementId, seg.elementName);
        } else {
          mesh.addQuad(v00, v01, v11, v10, seg.elementId, seg.elementName);
        }

        if (!isClosed) {
          const b00 = mesh.addVertex(p00, v3Scale(segNorm, -1));
          const b10 = mesh.addVertex(p10, v3Scale(segNorm, -1));
          const b11 = mesh.addVertex(p11, v3Scale(segNorm, -1));
          const b01 = mesh.addVertex(p01, v3Scale(segNorm, -1));
          if (forwardQuad) {
            mesh.addQuad(b00, b01, b11, b10, seg.elementId, seg.elementName);
          } else {
            mesh.addQuad(b00, b10, b11, b01, seg.elementId, seg.elementName);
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

      const startIdx = tri.points.map((pt) =>
        mesh.addVertex(mapPoint(fStart, pt.x, pt.y), startNorm)
      );
      const endIdx = tri.points.map((pt) =>
        mesh.addVertex(mapPoint(fEnd, pt.x, pt.y), endNorm)
      );

      for (let i = 0; i < tri.triangles.length; i += 3) {
        const i0 = tri.triangles[i];
        const i1 = tri.triangles[i + 1];
        const i2 = tri.triangles[i + 2];
        if (endHand >= 0) {
          mesh.addTriangle(endIdx[i0], endIdx[i1], endIdx[i2], '__cap__', 'Торцевая грань');
        } else {
          mesh.addTriangle(endIdx[i0], endIdx[i2], endIdx[i1], '__cap__', 'Торцевая грань');
        }
        if (startHand >= 0) {
          mesh.addTriangle(
            startIdx[i0],
            startIdx[i2],
            startIdx[i1],
            '__cap__',
            'Торцевая грань'
          );
        } else {
          mesh.addTriangle(
            startIdx[i0],
            startIdx[i1],
            startIdx[i2],
            '__cap__',
            'Торцевая грань'
          );
        }
      }
    }
  }

  return mesh.finalize({
    operator: 'pediment',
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
  warnings: string[]
): TessellationResult {
  const mesh = new MeshAccumulator();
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

  const emitTri = (p0: Vec3, p1: Vec3, p2: Vec3, n: Vec3) => {
    mesh.addTriangle(
      mesh.addVertex(p0, n),
      mesh.addVertex(p1, n),
      mesh.addVertex(p2, n),
      id,
      name
    );
  };

  // Front face at z = 0 (+Z)
  const nFront = v3(0, 0, 1);
  emitTri(flIn, frIn, frTop, nFront);
  emitTri(flIn, frTop, flTop, nFront);
  emitTri(flTop, frTop, fApex, nFront);

  // Back face at z = -returnDepth (-Z)
  const nBack = v3(0, 0, -1);
  emitTri(brOut, blOut, bApex, nBack);

  // Left roof slope 5-gon fanned from reflex vertex flTop (-sinA, +cosA, 0)
  const nLeftSlope = v3(-Math.sin(alphaRad), Math.cos(alphaRad), 0);
  emitTri(flTop, fApex, bApex, nLeftSlope);
  emitTri(flTop, bApex, blOut, nLeftSlope);
  emitTri(flTop, blOut, flOut, nLeftSlope);

  // Right roof slope 5-gon fanned from reflex vertex frTop (+sinA, +cosA, 0)
  const nRightSlope = v3(Math.sin(alphaRad), Math.cos(alphaRad), 0);
  emitTri(frTop, bApex, fApex, nRightSlope);
  emitTri(frTop, brOut, bApex, nRightSlope);
  emitTri(frTop, frOut, brOut, nRightSlope);

  // Bottom horizontal soffit 6-gon at y = yEave (-Y)
  const nBottom = v3(0, -1, 0);
  emitTri(flOut, blOut, flIn, nBottom);
  emitTri(flIn, blOut, brOut, nBottom);
  emitTri(flIn, brOut, frIn, nBottom);
  emitTri(frIn, brOut, frOut, nBottom);

  // Left & right 45-degree corner wedge caps
  const invSqrt2 = 1 / Math.SQRT2;
  emitTri(flOut, flIn, flTop, v3(invSqrt2, 0, invSqrt2));
  emitTri(frIn, frOut, frTop, v3(-invSqrt2, 0, invSqrt2));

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
  n: Vec3;
  elementId: string;
  elementName: string;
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

function clipClosedTrisAboveY(
  tris: RawMeshTri[],
  clipY: number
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

    const verts = [a, b, c];
    const aboveFlags = verts.map((v) => v.y > clipY);
    const aboveCount =
      (aboveFlags[0] ? 1 : 0) +
      (aboveFlags[1] ? 1 : 0) +
      (aboveFlags[2] ? 1 : 0);

    if (aboveCount === 0) continue;

    if (
      a.y >= clipY &&
      b.y >= clipY &&
      c.y >= clipY
    ) {
      candidateTris.push({ ...t, a, b, c });
      continue;
    }

    // Standard Sutherland-Hodgman polygon clip against half-space y >= clipY
    const polyOut: Vec3[] = [];
    for (let i = 0; i < 3; i++) {
      const curr = verts[i];
      const next = verts[(i + 1) % 3];
      const currIn = curr.y >= clipY;
      const nextIn = next.y >= clipY;
      if (currIn && nextIn) {
        polyOut.push(next);
      } else if (currIn && !nextIn) {
        polyOut.push(intersectEdgeAtY(curr, next, clipY));
      } else if (!currIn && nextIn) {
        polyOut.push(intersectEdgeAtY(curr, next, clipY));
        polyOut.push(next);
      }
    }

    if (polyOut.length === 3) {
      candidateTris.push({ ...t, a: polyOut[0], b: polyOut[1], c: polyOut[2] });
    } else if (polyOut.length === 4) {
      candidateTris.push({ ...t, a: polyOut[0], b: polyOut[1], c: polyOut[2] });
      candidateTris.push({ ...t, a: polyOut[0], b: polyOut[2], c: polyOut[3] });
    }
  }

  // Canonicalize vertices by 1e-3 mm key so kept triangles & bottom cap match 1-to-1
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

    // Also skip true zero-area collinear slivers while keeping edge counts consistent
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

    keptTris.push({ ...t, a: ca.vec, b: cb.vec, c: cc.vec });
    addDirected(ca.key, cb.key);
    addDirected(cb.key, cc.key);
    addDirected(cc.key, ca.key);
  }

  if (keptTris.length === 0) return [];

  // Collect unmatched boundary half-edges (u -> v) and reverse to (v -> u) for bottom cap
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
      // Ensure normal faces -Y (CCW in (x, z) has (p1-p0)x(p2-p0) along -Y)
      const crY =
        (p1.z - p0.z) * (p2.x - p0.x) - (p1.x - p0.x) * (p2.z - p0.z);
      if (crY <= 0) {
        keptTris.push({
          a: p0,
          b: p1,
          c: p2,
          n: nBottom,
          elementId: '__cap__',
          elementName: 'Торцевая грань',
        });
      } else {
        keptTris.push({
          a: p0,
          b: p2,
          c: p1,
          n: nBottom,
          elementId: '__cap__',
          elementName: 'Торцевая грань',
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
  warnings: string[]
): TessellationResult {
  const signX = side === 'left' ? -1 : 1;
  const tanA = Math.tan(alphaRad);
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

  const rawTris: RawMeshTri[] = [];
  const allSegs = [...sub.segments, ...sub.closingSegments];
  const creaseTable = buildSegmentCreaseTable(
    allSegs,
    sub.bounds.minY,
    pxPerMm,
    lod,
    isClosed
  );

  for (const entry of creaseTable) {
    const { seg, pts } = entry;
    for (let p = 0; p < pts.length - 1; p++) {
      const a = pts[p];
      const b = pts[p + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-6) continue;

      const p00 = mapLeftEnd(a.x, a.y);
      const p10 = mapLeftEnd(b.x, b.y);
      const p11 = mapRightEnd(b.x, b.y);
      const p01 = mapRightEnd(a.x, a.y);

      const q00 = normalSign >= 0 ? p00 : p00;
      const q10 = normalSign >= 0 ? p01 : p10;
      const q11 = normalSign >= 0 ? p11 : p11;
      const q01 = normalSign >= 0 ? p10 : p01;

      const addQuadFace = (v0: Vec3, v1: Vec3, v2: Vec3, v3p: Vec3) => {
        const computeTriN = (t0: Vec3, t1: Vec3, t2: Vec3) =>
          v3Norm(v3Cross(v3Sub(t1, t0), v3Sub(t2, t0)));
        rawTris.push({
          a: v0,
          b: v1,
          c: v2,
          n: computeTriN(v0, v1, v2),
          elementId: seg.elementId,
          elementName: seg.elementName,
        });
        rawTris.push({
          a: v0,
          b: v2,
          c: v3p,
          n: computeTriN(v0, v2, v3p),
          elementId: seg.elementId,
          elementName: seg.elementName,
        });
      };

      addQuadFace(q00, q10, q11, q01);
    }
  }

  if (isClosed) {
    const emitCap = (
      mapFn: (rawX: number, localPy: number) => Vec3,
      desiredNorm: Vec3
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
      const nCap = v3Norm(desiredNorm);
      for (let i = 0; i < tri.triangles.length; i += 3) {
        const p0 = pts3D[tri.triangles[i]];
        const p1 = pts3D[tri.triangles[i + 1]];
        const p2 = pts3D[tri.triangles[i + 2]];
        const cr = v3Cross(v3Sub(p1, p0), v3Sub(p2, p0));
        if (v3Dot(cr, nCap) >= 0) {
          rawTris.push({
            a: p0,
            b: p1,
            c: p2,
            n: nCap,
            elementId: '__cap__',
            elementName: 'Торцевая грань',
          });
        } else {
          rawTris.push({
            a: p0,
            b: p2,
            c: p1,
            n: nCap,
            elementId: '__cap__',
            elementName: 'Торцевая грань',
          });
        }
      }
    };

    const invSqrt2 = 1 / Math.SQRT2;
    if (side === 'left') {
      emitCap(mapCorner, v3(-invSqrt2, 0, -invSqrt2));
      emitCap(mapApex, v3(1, 0, 0));
    } else {
      emitCap(mapApex, v3(-1, 0, 0));
      emitCap(mapCorner, v3(invSqrt2, 0, -invSqrt2));
    }
  }

  const clippedTris = clipClosedTrisAboveY(rawTris, clipY);
  const mesh = new MeshAccumulator();
  for (const t of clippedTris) {
    mesh.addTriangle(
      mesh.addVertex(t.a, t.n),
      mesh.addVertex(t.b, t.n),
      mesh.addVertex(t.c, t.n),
      t.elementId,
      t.elementName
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

  const returnDepth = Math.max(0, params.returnDepthMm ?? 0);
  const hasReturn = returnDepth > 1e-3;
  const explicitPlacements = params.elementPlacements ?? {};
  const hasCustomPlacement = workingProfile.segments.some((s) => {
    const p = explicitPlacements[s.elementId];
    return p === 'top' || p === 'bottom';
  });

  if (!hasCustomPlacement && !hasReturn) {
    return sweepMitreProfile(
      workingProfile,
      [pLeft, pRight, pApex],
      [pLeft, pRight, pApex],
      {
        ...params,
        closedPath: true,
        planarXY: true,
        orient: 'tangent',
        customFrames: [fLeft, fRight, fApex],
      }
    );
  }

  const pxPerMm = params.pxPerMm ?? 4;
  const { lod, downgraded } = buildAdaptiveLodWithBudget(params, (candidate) => {
    const s = buildSampledProfile(workingProfile, pxPerMm, candidate, false);
    return s.vertices.length * (hasReturn ? 8 : 6);
  });

  const warnings = workingProfile.validation.warnings.map((w) => w.message);
  if (!workingProfile.validation.isValid) {
    return buildEmptyResult('pediment', workingProfile, lod, [
      ...workingProfile.validation.errors.map((e) => e.message),
      ...warnings,
    ]);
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
          warnings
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
            customFrames: [fLeft, fRight, fApex],
          })
        );
      } else {
        // 1) Horizontal U-shaped ("П-образный") sweep across middle + both 90° returns
        parts.push(
          sweepMitreProfile(sub, uPath, [pLeft, pRight], {
            ...commonSubOpts,
            closedPath: false,
            planarXY: false,
            alignProfileSpineToPath: true,
            orient: 'tangent',
            customFrames: uFrames,
          })
        );

        // 2) Raking slope arms meeting exact 45° corner miters & clipped cleanly to horizontal cornice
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
            customFrames: [fRight, fApex, fLeft],
          })
        );
      } else {
        // 1) 90° corner returns turn the ENTIRE profile unconditionally up to the 45° miter planes
        parts.push(
          sweepMitreProfile(sub, [pLeftBack, pLeft], [], {
            ...commonSubOpts,
            closedPath: false,
            planarXY: false,
            alignProfileSpineToPath: true,
            orient: 'tangent',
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
            customFrames: rightReturnMiterFrames,
          })
        );

        // 2) Middle section omits 'top' horizontally and uses 'top' on the raking slope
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
            customFrames: uFrames,
          })
        );
      }
    }
  }

  // When 90° returns and raking slopes are active, close the sloped gable roof surface over
  // both the back footprint and the 45° corner wedges so Top View is completely covered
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
        warnings
      )
    );
  }

  if (parts.length === 0) {
    return buildEmptyResult('pediment', workingProfile, lod, [
      'Ни один элемент профиля не имеет ненулевой высоты для построения фронтона.',
      ...warnings,
    ]);
  }

  return mergeTessellationResults(parts, {
    operator: 'pediment',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: downgraded,
    hasApproxSplines: workingProfile.hasApproxSplines,
    warnings,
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
