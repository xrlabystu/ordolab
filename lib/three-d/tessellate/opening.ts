import type { Point2D } from '@/lib/cad-engine';
import {
  computeExportArcSegments,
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
  type TessellationResult,
  type TessellationOptions,
  type OpeningAnchorMode,
  type OpeningParams,
  type SweepMitreOptions,
  getUvScalePerMm,
} from './types';
import {
  v3,
  v3Sub,
  v3Add,
  v3Scale,
  v3Dot,
  v3Len,
  v3Norm,
  buildSampledProfile,
  signedArea2D,
  triangulatePolygonStrict2D,
  buildSegmentCreaseTable,
  MeshAccumulator,
  buildAdaptiveLodWithBudget,
  buildEmptyResult,
} from './math-and-uv';
import {
  buildMitreSweepFramesFromPath,
  buildSubProfileForBlock,
  mergeTessellationResults,
  sweepMitreProfile,
} from './core-operators';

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
