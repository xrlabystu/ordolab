import {
  computeExportArcSegments,
  computeMaxChordError,
  exportParamsToLodConfig,
  getLodConfig,
  type ExportTessellationParams,
  type LodConfig,
  type LodLevel,
} from '../lod';
import {
  evaluateCompositionCurveSpecPoints,
} from '@/lib/composition';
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
  type ExtrudeParams,
  type SweepPathSpec,
  type SweepParams,
  type MultiSweepPathItem,
  type MultiSweepParams,
  type RevolveParams,
  type LoftParams,
  type HybridElementMode,
  type HybridParams,
  type SquareParams,
  type SweepMitreOptions,
  UV_REFERENCE_TEXTURE_SIZE_PX,
  getTexelDensityPxPerMeter,
  getUvScalePerMm,
} from './types';
import {
  inferMaterialZoneFromElement,
  inferSemanticTypeFromElement,
  buildSemanticTags,
  computeGeometryTangents,
  buildNonOverlappingUv1Atlas,
  type SampledPolylineVertex,
  v3,
  v3Sub,
  v3Add,
  v3Scale,
  v3Dot,
  v3Cross,
  v3Len,
  v3Norm,
  rotateVectorAroundAxis,
  rotatePointAroundAxis,
  buildSampledProfile,
  signedArea2D,
  triangulatePolygon2D,
  triangulatePolygonStrict2D,
  buildSegmentCreaseTable,
  MeshAccumulator,
  buildAdaptiveLodWithBudget,
  buildEmptyResult,
} from './math-and-uv';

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

export function buildSubProfileForBlock(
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
          profileOffsetXMm: params.sweep.profileOffsetXMm,
          profileOffsetYMm: params.sweep.profileOffsetYMm,
          profileAngleDeg: params.sweep.profileAngleDeg,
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

export function buildMitreSweepFramesFromPath(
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
