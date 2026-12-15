import {
  DXFBuilder,
  type CompiledItemResult,
  type CompiledProfileResult,
  type ConstructorElement,
  type GeometryPrimitive,
  type Line2D,
  type Point2D,
} from '@/lib/cad-engine';
import type { ParamExpr, PartsDataset } from '@/lib/parts-library';

export type { Line2D };

export type ProfileSegmentKind =
  | 'line'
  | 'arc'
  | 'compound_arc'
  | 'ellipse_arc'
  | 'relo_arc'
  | 'chord_arc'
  | 'spline';

export interface ProfileSegment2D {
  kind: ProfileSegmentKind;
  isApprox: boolean;
  start: Point2D;
  end: Point2D;
  elementId: string;
  elementName: string;
  center?: Point2D;
  radius?: number;
  rx?: number;
  ry?: number;
  startAngleDeg?: number;
  endAngleDeg?: number;
  controlPoints?: [Point2D, Point2D, Point2D, Point2D];
  lineEnd?: Point2D;
  points?: Point2D[];
  isRaking?: boolean;
  rakeAngle?: number;
  mitrePlane?: Line2D;
}

export interface ProfileValidationIssue {
  severity: 'error' | 'warning';
  code:
    | 'empty'
    | 'gap'
    | 'self_intersection'
    | 'degenerate'
    | 'negative_x_revolve'
    | 'approx_spline';
  message: string;
  segmentIndex?: number;
}

export interface ProfileValidationResult {
  isValid: boolean;
  errors: ProfileValidationIssue[];
  warnings: ProfileValidationIssue[];
}

export interface Profile2D {
  id: string;
  name: string;
  segments: ProfileSegment2D[];
  closingSegments: ProfileSegment2D[];
  closed: boolean;
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    widthMm: number;
    heightMm: number;
  };
  partMm: number;
  moduleParts: 12 | 18;
  scaleMmPerModule: number;
  hasApproxSplines: boolean;
  validation: ProfileValidationResult;
  anchorOffsetXMm?: number;
  anchorPointMm?: Point2D;
  isRaking?: boolean;
  rakeAngle?: number;
  mitrePlane?: Line2D;
}

export interface CompileProfileOptions {
  id?: string;
  name?: string;
  partMm: number;
  moduleParts: 12 | 18;
  startXParts: number;
  close: boolean;
  anchor?: { elementId: string; edge: 'start' | 'end' } | null;
}

function classifyPrimitiveKind(
  prim: GeometryPrimitive,
  itemPrimCount: number
): ProfileSegmentKind {
  if (prim.kind === 'spline') return 'spline';
  if (prim.kind === 'ellipse') return 'ellipse_arc';
  if (prim.kind === 'line' || prim.kind === 'polyline') return 'line';
  if (prim.op === 'relo_part') return 'relo_arc';
  if (prim.op === 'chord_arc' || prim.op === 'spec_arc') return 'chord_arc';
  if (itemPrimCount > 1 && prim.kind === 'arc') return 'compound_arc';
  return 'arc';
}

function primitiveToSegment(
  prim: GeometryPrimitive,
  elementId: string,
  elementName: string,
  itemPrimCount: number
): ProfileSegment2D {
  const kind = classifyPrimitiveKind(prim, itemPrimCount);
  return {
    kind,
    isApprox: kind === 'spline',
    start: { ...prim.start },
    end: { ...prim.end },
    elementId,
    elementName,
    ...(prim.center ? { center: { ...prim.center } } : {}),
    ...(prim.radius !== undefined ? { radius: prim.radius } : {}),
    ...(prim.rx !== undefined ? { rx: prim.rx } : {}),
    ...(prim.ry !== undefined ? { ry: prim.ry } : {}),
    ...(prim.startAngleDeg !== undefined
      ? { startAngleDeg: prim.startAngleDeg }
      : {}),
    ...(prim.endAngleDeg !== undefined ? { endAngleDeg: prim.endAngleDeg } : {}),
    ...(prim.controlPoints
      ? {
          controlPoints: [
            { ...prim.controlPoints[0] },
            { ...prim.controlPoints[1] },
            { ...prim.controlPoints[2] },
            { ...prim.controlPoints[3] },
          ] as [Point2D, Point2D, Point2D, Point2D],
        }
      : {}),
    ...(prim.lineEnd ? { lineEnd: { ...prim.lineEnd } } : {}),
    ...(prim.points ? { points: prim.points.map((p) => ({ ...p })) } : {}),
    ...(prim.isRaking !== undefined ? { isRaking: prim.isRaking } : {}),
    ...(prim.rakeAngle !== undefined ? { rakeAngle: prim.rakeAngle } : {}),
    ...(prim.mitrePlane
      ? {
          mitrePlane: {
            start: { ...prim.mitrePlane.start },
            end: { ...prim.mitrePlane.end },
          },
        }
      : {}),
  };
}

function flattenCompiledItems(
  items: CompiledItemResult[],
  out: ProfileSegment2D[]
): void {
  for (const item of items) {
    if (item.isGroup && item.children && item.children.length > 0) {
      flattenCompiledItems(item.children, out);
      continue;
    }
    const count = item.primitives.length;
    for (const prim of item.primitives) {
      out.push(primitiveToSegment(prim, item.instanceId, item.name, count));
    }
  }
}

function sampleSegmentForValidation(seg: ProfileSegment2D): Point2D[] {
  if (seg.kind === 'line') {
    if (seg.points && seg.points.length >= 2) {
      return seg.points;
    }
    return [seg.start, seg.end];
  }

  if (seg.kind === 'spline' && seg.controlPoints) {
    const [p0, p1, p2, p3] = seg.controlPoints;
    const pts: Point2D[] = [];
    const n = 12;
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
          t * t * t * p3.y,
      });
    }
    if (
      seg.lineEnd &&
      Math.hypot(seg.lineEnd.x - p3.x, seg.lineEnd.y - p3.y) > 1e-6
    ) {
      pts.push({ ...seg.lineEnd });
    }
    return pts;
  }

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

    const steps = seg.mitrePlane ? 28 : 12;
    const pts: Point2D[] = [];
    for (let i = 0; i <= steps; i++) {
      if (i === 0) {
        pts.push({ ...seg.start });
        continue;
      }
      if (i === steps) {
        pts.push({ ...seg.end });
        continue;
      }
      const u = i / steps;
      const deg = forward ? a1 + u * spanDeg : a1 + (1 - u) * spanDeg;
      const rad = deg * degToRad;
      pts.push({
        x: cx + rx * Math.cos(rad),
        y: cy + ry * Math.sin(rad),
      });
    }
    return pts;
  }

  return [seg.start, seg.end];
}

export interface BoundingBox2D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function normDeg360(deg: number): number {
  let d = deg % 360;
  if (d < 0) d += 360;
  return d;
}

function signedDistanceToLine2D(p: Point2D, line: Line2D): number {
  const dx = line.end.x - line.start.x;
  const dy = line.end.y - line.start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-12) return 0;
  // Positive on left side of directed vector start -> end
  return ((p.x - line.start.x) * -dy + (p.y - line.start.y) * dx) / len;
}

/**
 * Computes the analytical 2D mitre line at the junction between a horizontal cornice
 * and a raking (sloped) cornice inclined by `rakeAngleDeg`.
 *
 * When raking height H_r equals horizontal height H_h, every molding at height h
 * intersects along x = corner.x + sign * h * tan(rakeAngle / 2) (exact angle bisector).
 * When Vignola vertical-projection scaling applies (H_r = H_h * cos(rakeAngle)),
 * the mitre cut reduces seamlessly to a plumb cut at the corner (or bisector if requested).
 */
export function computeMitreLine(
  horizontal: Profile2D | BoundingBox2D,
  raking: Profile2D | BoundingBox2D,
  rakeAngleDeg: number,
  options?: {
    corner?: Point2D;
    side?: 'right' | 'left';
    mode?: 'bisector' | 'vignola';
  }
): Line2D {
  const hBounds = 'bounds' in horizontal ? horizontal.bounds : horizontal;
  const rBounds = 'bounds' in raking ? raking.bounds : raking;
  const side = options?.side ?? 'right';
  const mode = options?.mode ?? 'bisector';
  const clampedAngle = Math.max(1, Math.min(85, Math.abs(rakeAngleDeg)));
  const alpha = (clampedAngle * Math.PI) / 180;

  const hHeight = Math.max(1e-3, hBounds.maxY - hBounds.minY);
  const rHeight = Math.max(1e-3, rBounds.maxY - rBounds.minY);

  const cornerX = options?.corner?.x ?? (side === 'right' ? hBounds.maxX : hBounds.minX);
  const cornerY = options?.corner?.y ?? hBounds.minY;

  const dirSign = side === 'right' ? 1 : -1;
  const dxTop =
    mode === 'vignola'
      ? dirSign * ((rHeight - hHeight * Math.cos(alpha)) / Math.max(1e-6, Math.sin(alpha)))
      : dirSign * hHeight * Math.tan(alpha * 0.5);

  return {
    start: { x: cornerX, y: cornerY },
    end: { x: cornerX + dxTop, y: cornerY + hHeight },
  };
}

function evalCurveSegmentPoint(
  seg: ProfileSegment2D,
  t: number,
  forward: boolean,
  a1: number,
  spanDeg: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number
): Point2D {
  const degToRad = Math.PI / 180;
  const deg = forward ? a1 + t * spanDeg : a1 + (1 - t) * spanDeg;
  const rad = deg * degToRad;
  return {
    x: cx + rx * Math.cos(rad),
    y: cy + ry * Math.sin(rad),
  };
}

/**
 * Analytically trims any ProfileSegment2D (`line`, `arc`, `compound_arc`, `ellipse_arc`,
 * `relo_arc`, `chord_arc`, `spline`) against a half-plane defined by `mitrePlane`.
 * Keep region is `signedDistanceToLine2D(p, mitrePlane) >= -eps` when `keepSide === 'left'`
 * (or `<= eps` when `keepSide === 'right'`).
 */
export function trimSegmentAgainstMitreLine(
  seg: ProfileSegment2D,
  mitrePlane: Line2D,
  keepSide: 'left' | 'right' = 'left'
): ProfileSegment2D[] {
  const sideSign = keepSide === 'left' ? 1 : -1;
  const eps = 1e-6;
  const signedDist = (p: Point2D) => sideSign * signedDistanceToLine2D(p, mitrePlane);

  const attachMeta = (out: ProfileSegment2D): ProfileSegment2D => ({
    ...out,
    mitrePlane: {
      start: { ...mitrePlane.start },
      end: { ...mitrePlane.end },
    },
  });

  if (seg.kind === 'line') {
    const pts = seg.points && seg.points.length >= 2 ? seg.points : [seg.start, seg.end];
    const kept: Point2D[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const da = signedDist(a);
      const db = signedDist(b);
      const aIn = da >= -eps;
      const bIn = db >= -eps;
      if (aIn && bIn) {
        if (kept.length === 0) kept.push({ ...a });
        kept.push({ ...b });
      } else if (aIn && !bIn) {
        const denom = da - db;
        const t = Math.abs(denom) > 1e-12 ? Math.max(0, Math.min(1, da / denom)) : 0;
        const hit = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        if (kept.length === 0) kept.push({ ...a });
        kept.push(hit);
      } else if (!aIn && bIn) {
        const denom = da - db;
        const t = Math.abs(denom) > 1e-12 ? Math.max(0, Math.min(1, da / denom)) : 1;
        const hit = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        kept.push(hit, { ...b });
      }
    }
    const cleanPts: Point2D[] = [];
    for (const p of kept) {
      const prev = cleanPts[cleanPts.length - 1];
      if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-5) {
        cleanPts.push(p);
      }
    }
    if (cleanPts.length < 2) return [];
    const totalLen = Math.hypot(
      cleanPts[cleanPts.length - 1].x - cleanPts[0].x,
      cleanPts[cleanPts.length - 1].y - cleanPts[0].y
    );
    if (cleanPts.length === 2 && totalLen < 1e-4) return [];
    return [
      attachMeta({
        ...seg,
        start: cleanPts[0],
        end: cleanPts[cleanPts.length - 1],
        points: seg.points && cleanPts.length > 2 ? cleanPts : undefined,
      }),
    ];
  }

  // Exact analytical line-circle / line-ellipse clipping for all curved arc primitives
  if (
    (seg.kind === 'arc' ||
      seg.kind === 'compound_arc' ||
      seg.kind === 'ellipse_arc' ||
      seg.kind === 'relo_arc' ||
      seg.kind === 'chord_arc') &&
    seg.center &&
    (seg.radius !== undefined || (seg.rx && seg.ry))
  ) {
    const cx = seg.center.x;
    const cy = seg.center.y;
    const rx = seg.rx ?? seg.radius ?? 0;
    const ry = seg.ry ?? seg.radius ?? 0;
    if (rx < 1e-6 || ry < 1e-6) return [];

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

    // Transform mitre line into unit circle space (u = (x - cx)/rx, v = (y - cy)/ry)
    const ldx = mitrePlane.end.x - mitrePlane.start.x;
    const ldy = mitrePlane.end.y - mitrePlane.start.y;
    const lineLen = Math.hypot(ldx, ldy);
    if (lineLen < 1e-12) return [attachMeta(seg)];

    // Implicit line equation in world: A*x + B*y + C = 0
    const A = -ldy / lineLen;
    const B = ldx / lineLen;
    const C = -(A * mitrePlane.start.x + B * mitrePlane.start.y);
    // On unit circle (cos theta, sin theta): (A*rx)*cos(theta) + (B*ry)*sin(theta) + (A*cx + B*cy + C) = 0
    const U = A * rx;
    const V = B * ry;
    const W = A * cx + B * cy + C;
    const uvLen = Math.hypot(U, V);

    const cutParams: number[] = [0, 1];
    if (uvLen > 1e-12) {
      const ratio = -W / uvLen;
      if (Math.abs(ratio) <= 1 + 1e-7) {
        const clampedRatio = Math.max(-1, Math.min(1, ratio));
        const basePhi = Math.atan2(V, U);
        const deltaPhi = Math.acos(clampedRatio);
        const candidateThetas = [basePhi + deltaPhi, basePhi - deltaPhi];

        for (const thetaRad of candidateThetas) {
          const thetaDeg = normDeg360((thetaRad * 180) / Math.PI);
          const relDeg = normDeg360(thetaDeg - normDeg360(a1));
          if (relDeg > 1e-5 && relDeg < spanDeg - 1e-5) {
            const frac = relDeg / spanDeg;
            const tParam = forward ? frac : 1 - frac;
            if (tParam > 1e-5 && tParam < 1 - 1e-5) {
              cutParams.push(tParam);
            }
          }
        }
      }
    }

    cutParams.sort((p, q) => p - q);
    const uniqueParams: number[] = [];
    for (const tp of cutParams) {
      if (uniqueParams.length === 0 || tp - uniqueParams[uniqueParams.length - 1] > 1e-5) {
        uniqueParams.push(tp);
      }
    }

    const outSegs: ProfileSegment2D[] = [];
    for (let i = 0; i < uniqueParams.length - 1; i++) {
      const t0 = uniqueParams[i];
      const t1 = uniqueParams[i + 1];
      if (t1 - t0 < 1e-5) continue;
      const tMid = 0.5 * (t0 + t1);
      const midPt = evalCurveSegmentPoint(seg, tMid, forward, a1, spanDeg, cx, cy, rx, ry);
      if (signedDist(midPt) < -eps) continue;

      const pt0 =
        t0 === 0
          ? { ...seg.start }
          : evalCurveSegmentPoint(seg, t0, forward, a1, spanDeg, cx, cy, rx, ry);
      const pt1 =
        t1 === 1
          ? { ...seg.end }
          : evalCurveSegmentPoint(seg, t1, forward, a1, spanDeg, cx, cy, rx, ry);

      if (Math.hypot(pt1.x - pt0.x, pt1.y - pt0.y) < 1e-4) continue;

      const degA = forward ? a1 + t0 * spanDeg : a1 + (1 - t1) * spanDeg;
      const degB = forward ? a1 + t1 * spanDeg : a1 + (1 - t0) * spanDeg;
      const subSpan = degB - degA;
      if (subSpan < 1e-4) continue;

      outSegs.push(
        attachMeta({
          ...seg,
          start: pt0,
          end: pt1,
          center: { x: cx, y: cy },
          radius: seg.radius,
          rx: seg.rx,
          ry: seg.ry,
          startAngleDeg: normDeg360(degA),
          endAngleDeg: normDeg360(degB),
        })
      );
    }

    return outSegs;
  }

  // Cubic Bezier spline exact root-finding subdivision
  if (seg.kind === 'spline' && seg.controlPoints) {
    const [p0, p1, p2, p3] = seg.controlPoints;
    const evalBez = (t: number): Point2D => {
      const mt = 1 - t;
      return {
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
    };

    const steps = 48;
    const sampled: Point2D[] = [];
    for (let i = 0; i <= steps; i++) {
      sampled.push(evalBez(i / steps));
    }
    if (seg.lineEnd && Math.hypot(seg.lineEnd.x - p3.x, seg.lineEnd.y - p3.y) > 1e-5) {
      sampled.push({ ...seg.lineEnd });
    }
    const asPoly: ProfileSegment2D = {
      ...seg,
      kind: 'line',
      isApprox: true,
      points: sampled,
    };
    return trimSegmentAgainstMitreLine(asPoly, mitrePlane, keepSide);
  }

  return signedDist(seg.start) >= -eps && signedDist(seg.end) >= -eps
    ? [attachMeta(seg)]
    : [];
}

/**
 * Trims an ordered list of segments against a mitre half-plane and closes the cut face
 * along `mitrePlane` so the resulting contour stays C0-closed and non-degenerate.
 */
export function trimProfileSegmentsAgainstMitreLine(
  segments: ProfileSegment2D[],
  mitrePlane: Line2D,
  keepSide: 'left' | 'right' = 'left'
): ProfileSegment2D[] {
  const trimmed: ProfileSegment2D[] = [];
  for (const seg of segments) {
    const pieces = trimSegmentAgainstMitreLine(seg, mitrePlane, keepSide);
    for (const p of pieces) {
      const prev = trimmed[trimmed.length - 1];
      if (prev) {
        const gap = Math.hypot(p.start.x - prev.end.x, p.start.y - prev.end.y);
        if (gap > 1e-4) {
          trimmed.push({
            kind: 'line',
            isApprox: false,
            start: { ...prev.end },
            end: { ...p.start },
            elementId: '__mitre_cut__',
            elementName: 'Срез митра',
            isRaking: p.isRaking ?? prev.isRaking,
            rakeAngle: p.rakeAngle ?? prev.rakeAngle,
            mitrePlane: {
              start: { ...mitrePlane.start },
              end: { ...mitrePlane.end },
            },
          });
        }
      }
      trimmed.push(p);
    }
  }
  return trimmed;
}

function orient2D(a: Point2D, b: Point2D, c: Point2D): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment2D(p: Point2D, q: Point2D, r: Point2D, eps = 1e-6): boolean {
  return (
    q.x <= Math.max(p.x, r.x) + eps &&
    q.x >= Math.min(p.x, r.x) - eps &&
    q.y <= Math.max(p.y, r.y) + eps &&
    q.y >= Math.min(p.y, r.y) - eps
  );
}

function segmentsProperlyIntersect2D(
  a1: Point2D,
  a2: Point2D,
  b1: Point2D,
  b2: Point2D
): boolean {
  const minAx = Math.min(a1.x, a2.x);
  const maxAx = Math.max(a1.x, a2.x);
  const minBx = Math.min(b1.x, b2.x);
  const maxBx = Math.max(b1.x, b2.x);
  if (maxAx < minBx - 1e-6 || maxBx < minAx - 1e-6) return false;

  const minAy = Math.min(a1.y, a2.y);
  const maxAy = Math.max(a1.y, a2.y);
  const minBy = Math.min(b1.y, b2.y);
  const maxBy = Math.max(b1.y, b2.y);
  if (maxAy < minBy - 1e-6 || maxBy < minAy - 1e-6) return false;

  const eps = 1e-5;
  const o1 = orient2D(a1, a2, b1);
  const o2 = orient2D(a1, a2, b2);
  const o3 = orient2D(b1, b2, a1);
  const o4 = orient2D(b1, b2, a2);

  if (
    ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) &&
    ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))
  ) {
    return true;
  }

  // Strictly overlapping collinear interior check (ignore pure endpoint touches)
  if (
    Math.abs(o1) <= eps &&
    Math.abs(o2) <= eps &&
    Math.abs(o3) <= eps &&
    Math.abs(o4) <= eps
  ) {
    const lenA = Math.hypot(a2.x - a1.x, a2.y - a1.y);
    const lenB = Math.hypot(b2.x - b1.x, b2.y - b1.y);
    if (lenA < 1e-5 || lenB < 1e-5) return false;
    // Project onto dominant axis and test interior overlap > 1e-3
    const useX = Math.abs(a2.x - a1.x) >= Math.abs(a2.y - a1.y);
    const aMin = useX ? Math.min(a1.x, a2.x) : Math.min(a1.y, a2.y);
    const aMax = useX ? Math.max(a1.x, a2.x) : Math.max(a1.y, a2.y);
    const bMin = useX ? Math.min(b1.x, b2.x) : Math.min(b1.y, b2.y);
    const bMax = useX ? Math.max(b1.x, b2.x) : Math.max(b1.y, b2.y);
    return Math.min(aMax, bMax) - Math.max(aMin, bMin) > 1e-3;
  }

  // Vertex of B touching interior of A (excluding shared endpoints)
  if (Math.abs(o1) <= eps && onSegment2D(a1, b1, a2, eps)) {
    if (
      Math.hypot(b1.x - a1.x, b1.y - a1.y) > 1e-3 &&
      Math.hypot(b1.x - a2.x, b1.y - a2.y) > 1e-3
    ) {
      return true;
    }
  }
  if (Math.abs(o2) <= eps && onSegment2D(a1, b2, a2, eps)) {
    if (
      Math.hypot(b2.x - a1.x, b2.y - a1.y) > 1e-3 &&
      Math.hypot(b2.x - a2.x, b2.y - a2.y) > 1e-3
    ) {
      return true;
    }
  }

  return false;
}

export function validateProfile(
  segments: ProfileSegment2D[],
  closingSegments: ProfileSegment2D[] = []
): ProfileValidationResult {
  const errors: ProfileValidationIssue[] = [];
  const warnings: ProfileValidationIssue[] = [];

  if (segments.length === 0) {
    errors.push({
      severity: 'error',
      code: 'empty',
      message: 'Профиль пуст — добавьте хотя бы один элемент в стек.',
    });
    return { isValid: false, errors, warnings };
  }

  // Continuity check between consecutive segments
  const GAP_EPS_MM = 0.02;
  for (let i = 1; i < segments.length; i++) {
    const prev = segments[i - 1];
    const curr = segments[i];
    const gap = Math.hypot(curr.start.x - prev.end.x, curr.start.y - prev.end.y);
    if (gap > GAP_EPS_MM) {
      errors.push({
        severity: 'error',
        code: 'gap',
        segmentIndex: i,
        message: `Разрыв контура (${gap.toFixed(2)} мм) перед элементом «${curr.elementName}».`,
      });
      break;
    }
  }

  // Self-intersection check on sampled edges
  const allSegs =
    closingSegments.length > 0 ? [...segments, ...closingSegments] : segments;
  const edges: Array<{ a: Point2D; b: Point2D; segIndex: number }> = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let sIdx = 0; sIdx < allSegs.length; sIdx++) {
    const seg = allSegs[sIdx];
    // Guard against degenerate zero-length clipped arc slices / noise chords
    if (
      seg.kind === 'arc' ||
      seg.kind === 'compound_arc' ||
      seg.kind === 'ellipse_arc' ||
      seg.kind === 'relo_arc' ||
      seg.kind === 'chord_arc'
    ) {
      const chord = Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y);
      const rMax = Math.max(seg.radius ?? 0, seg.rx ?? 0, seg.ry ?? 0);
      if (rMax > 1e-3 && chord < 1e-4) {
        errors.push({
          severity: 'error',
          code: 'degenerate',
          segmentIndex: sIdx,
          message: `Вырожденная дуга после обрезки в элементе «${seg.elementName}».`,
        });
      }
    } else if (seg.mitrePlane) {
      const len = Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y);
      if (len < 1e-5 && (!seg.points || seg.points.length < 2)) {
        errors.push({
          severity: 'error',
          code: 'degenerate',
          segmentIndex: sIdx,
          message: `Вырожденный отрезок в зоне митра («${seg.elementName}»).`,
        });
      }
    }

    const pts = sampleSegmentForValidation(seg);
    for (let j = 0; j < pts.length; j++) {
      minX = Math.min(minX, pts[j].x);
      maxX = Math.max(maxX, pts[j].x);
      minY = Math.min(minY, pts[j].y);
      maxY = Math.max(maxY, pts[j].y);
      if (j > 0) {
        const a = pts[j - 1];
        const b = pts[j];
        if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-5) {
          edges.push({ a, b, segIndex: sIdx });
        }
      }
    }
  }

  if (maxX - minX < 1e-4 && maxY - minY < 1e-4) {
    errors.push({
      severity: 'error',
      code: 'degenerate',
      message: 'Профиль имеет нулевые габариты — 3D-построение невозможно.',
    });
  }

  // Coincident duplicate vertex check in mitre zones / closed loops (prevents Z-fighting & zero-area faces)
  const hasMitreOrRaking = allSegs.some((s) => Boolean(s.mitrePlane || s.isRaking));
  if (hasMitreOrRaking && edges.length >= 3) {
    for (let i = 0; i < edges.length; i++) {
      const vA = edges[i].a;
      for (let j = i + 2; j < edges.length; j++) {
        if (i === 0 && j === edges.length - 1 && closingSegments.length > 0) continue;
        const vB = edges[j].a;
        if (Math.hypot(vB.x - vA.x, vB.y - vA.y) < 1e-4) {
          errors.push({
            severity: 'error',
            code: 'degenerate',
            segmentIndex: edges[j].segIndex,
            message:
              'Обнаружены совпадающие дублирующиеся вершины в зоне сопряжения (риск Z-fighting).',
          });
          i = edges.length;
          break;
        }
      }
    }
  }

  // Adjacent 180-degree collinear backtracking check
  for (let i = 0; i < edges.length - 1; i++) {
    const e1 = edges[i];
    const e2 = edges[i + 1];
    const d1x = e1.b.x - e1.a.x;
    const d1y = e1.b.y - e1.a.y;
    const d2x = e2.b.x - e2.a.x;
    const d2y = e2.b.y - e2.a.y;
    const l1 = Math.hypot(d1x, d1y);
    const l2 = Math.hypot(d2x, d2y);
    if (l1 > 1e-4 && l2 > 1e-4) {
      const cosA = (d1x * d2x + d1y * d2y) / (l1 * l2);
      if (cosA < -0.9999) {
        errors.push({
          severity: 'error',
          code: 'self_intersection',
          segmentIndex: e2.segIndex,
          message:
            'Обнаружено наложение (обратный ход) контура профиля — проверьте выступы.',
        });
        break;
      }
    }
  }

  outer: for (let i = 0; i < edges.length; i++) {
    for (let j = i + 2; j < edges.length; j++) {
      // Skip wrap-around adjacent edge when closed
      if (i === 0 && j === edges.length - 1 && closingSegments.length > 0) {
        continue;
      }
      if (segmentsProperlyIntersect2D(edges[i].a, edges[i].b, edges[j].a, edges[j].b)) {
        errors.push({
          severity: 'error',
          code: 'self_intersection',
          segmentIndex: edges[j].segIndex,
          message:
            'Обнаружено самопересечение контура профиля — проверьте выступы и замыкание.',
        });
        break outer;
      }
    }
  }

  if (segments.some((s) => s.isApprox)) {
    warnings.push({
      severity: 'warning',
      code: 'approx_spline',
      message: 'Профиль содержит кривые энтазиса/сплайны (LOD помечен как approx).',
    });
  }

  if (minX < -0.02) {
    warnings.push({
      severity: 'warning',
      code: 'negative_x_revolve',
      message:
        'Часть контура заходит за ось колонны (X < 0); при вращении возможно самопересечение.',
    });
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
  };
}

export function compiledResultToProfile2D(
  compiled: CompiledProfileResult,
  options: CompileProfileOptions
): Profile2D {
  const segments: ProfileSegment2D[] = [];
  flattenCompiledItems(compiled.items, segments);

  const closingSegments: ProfileSegment2D[] = options.close
    ? compiled.closingLines.map((l) => ({
        kind: 'line',
        isApprox: false,
        start: { ...l.start },
        end: { ...l.end },
        elementId: '__closing__',
        elementName: 'Замыкание контура',
      }))
    : [];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const seg of [...segments, ...closingSegments]) {
    for (const pt of sampleSegmentForValidation(seg)) {
      minX = Math.min(minX, pt.x);
      maxX = Math.max(maxX, pt.x);
      minY = Math.min(minY, pt.y);
      maxY = Math.max(maxY, pt.y);
    }
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    maxX = 0;
    minY = 0;
    maxY = 0;
  }

  const validation = validateProfile(segments, closingSegments);
  const partMm = Math.max(0.01, options.partMm || 10);
  const moduleParts = options.moduleParts === 18 ? 18 : 12;

  return {
    id: options.id || 'active-profile',
    name: options.name || 'Профиль',
    segments,
    closingSegments,
    closed: Boolean(options.close && closingSegments.length > 0),
    bounds: {
      minX,
      maxX,
      minY,
      maxY,
      widthMm: Math.max(0, maxX - minX),
      heightMm: Math.max(0, maxY - minY),
    },
    partMm,
    moduleParts,
    scaleMmPerModule: partMm * moduleParts,
    hasApproxSplines: segments.some((s) => s.isApprox),
    validation,
    anchorOffsetXMm: Math.max(0, compiled.anchorPoint.x - minX),
    anchorPointMm: { x: compiled.anchorPoint.x, y: compiled.anchorPoint.y },
  };
}

export function compileElementsToProfile2D(
  dataset: PartsDataset,
  elements: ConstructorElement[],
  options: CompileProfileOptions
): Profile2D {
  const builder = new DXFBuilder(dataset);
  const compiled = builder.compileProfile(elements, {
    partMm: options.partMm,
    startXParts: options.startXParts,
    close: options.close,
    anchor: options.anchor ?? null,
  });
  return compiledResultToProfile2D(compiled, options);
}

export function compileLibraryNodeToProfile2D(
  dataset: PartsDataset,
  nodeKey: string,
  fallbackSettings: {
    partMm: number;
    moduleParts: 12 | 18;
    startXParts: number;
    close: boolean;
  }
): Profile2D | null {
  const node = dataset[nodeKey];
  if (!node) return null;
  const ds = node.drawingSettings;
  const moduleParts = ds?.moduleParts === 18 ? 18 : ds?.moduleParts === 12 ? 12 : fallbackSettings.moduleParts;
  const partMm = ds?.partMm && ds.partMm > 0 ? ds.partMm : fallbackSettings.partMm;
  const startXParts =
    ds?.anchorPoint?.startXParts !== undefined
      ? ds.anchorPoint.startXParts
      : fallbackSettings.startXParts;

  const args: Record<string, ParamExpr | boolean> = {};
  for (const arg of node.args) {
    if (arg === 'part') args[arg] = 'part';
    else if (arg === 'length' || arg === 'height') args[arg] = ['part', '*', 2];
    else if (arg === 'width') args[arg] = ['part', '*', 2];
    else args[arg] = ['part', '*', 1];
  }

  const element: ConstructorElement = {
    id: `lib-${nodeKey}`,
    name: nodeKey,
    args,
    label: node.label || nodeKey,
  };

  return compileElementsToProfile2D(dataset, [element], {
    id: nodeKey,
    name: node.label || nodeKey,
    partMm,
    moduleParts,
    startXParts,
    close: fallbackSettings.close,
  });
}

export function formatMmInUnit(
  mm: number,
  unitMode: 'parts' | 'modules' | 'mm',
  partMm: number,
  moduleParts: 12 | 18
): string {
  if (unitMode === 'mm') {
    return `${mm.toFixed(1)} мм`;
  }
  const safePart = Math.max(0.01, partMm || 10);
  if (unitMode === 'modules') {
    const mod = mm / (safePart * moduleParts);
    return `${mod.toFixed(3)} M`;
  }
  const parts = mm / safePart;
  return `${parts.toFixed(2)} P`;
}

export interface ProfileElementInfo {
  elementId: string;
  elementName: string;
  segmentKinds: ProfileSegmentKind[];
  start: Point2D;
  end: Point2D;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  widthMm: number;
  heightMm: number;
  radiiMm: number[];
}

export function extractProfileElementsInfo(profile: Profile2D): ProfileElementInfo[] {
  const byId = new Map<string, ProfileElementInfo>();
  const ordered: ProfileElementInfo[] = [];

  for (const seg of profile.segments) {
    const pts = sampleSegmentForValidation(seg);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    const rList: number[] = [];
    if (seg.radius !== undefined && seg.radius > 0) rList.push(seg.radius);
    if (seg.rx !== undefined && seg.rx > 0) rList.push(seg.rx);
    if (seg.ry !== undefined && seg.ry > 0 && seg.ry !== seg.rx) rList.push(seg.ry);

    let entry = byId.get(seg.elementId);
    if (!entry) {
      entry = {
        elementId: seg.elementId,
        elementName: seg.elementName,
        segmentKinds: [seg.kind],
        start: { ...seg.start },
        end: { ...seg.end },
        minX,
        maxX,
        minY,
        maxY,
        widthMm: Math.max(0, maxX - minX),
        heightMm: Math.max(0, maxY - minY),
        radiiMm: [...rList],
      };
      byId.set(seg.elementId, entry);
      ordered.push(entry);
    } else {
      if (!entry.segmentKinds.includes(seg.kind)) {
        entry.segmentKinds.push(seg.kind);
      }
      entry.end = { ...seg.end };
      entry.minX = Math.min(entry.minX, minX);
      entry.maxX = Math.max(entry.maxX, maxX);
      entry.minY = Math.min(entry.minY, minY);
      entry.maxY = Math.max(entry.maxY, maxY);
      entry.widthMm = Math.max(0, entry.maxX - entry.minX);
      entry.heightMm = Math.max(0, entry.maxY - entry.minY);
      for (const r of rList) {
        if (!entry.radiiMm.some((existing) => Math.abs(existing - r) < 1e-3)) {
          entry.radiiMm.push(r);
        }
      }
    }
  }

  return ordered;
}
