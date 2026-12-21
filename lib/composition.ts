import type { Vec3 } from './three-d/tessellate';
import { sanitizeSourceInfo, type ElementSourceInfo } from './parts-library';

export type CompositionPlane = 'XY' | 'XZ' | 'ZY';

export type CompositionPrimitiveKind =
  | 'segment'
  | 'curve'
  | 'polyline'
  | 'circle'
  | 'anchor'
  | 'symmetry_line'
  | 'symmetry_plane'
  | 'construction_line'
  | 'dimension';

export type CompositionDimensionKind = 'length' | 'radius' | 'angle';

export interface SymmetryBinding {
  /** Shared key uniting the source primitive and all synchronized clones */
  groupKey: string;
  /** ID of the primary/source primitive in this symmetry family */
  sourceId: string;
  /** IDs of symmetry_plane primitives bound to this element */
  planeIds: string[];
  /** Ordered plane IDs applied from sourceId to obtain this clone (empty for sourceId) */
  appliedPlaneIds: string[];
}

export interface CompositionPrimitive {
  id: string;
  kind: CompositionPrimitiveKind;
  name: string;
  color: string;
  tag: string;
  groupId: string | null;
  plane: CompositionPlane;
  visible: boolean;
  locked: boolean;
  /** Live symmetry binding uniting an element and its synchronized clone(s) */
  symmetryBinding?: SymmetryBinding;
  /** Used by segment, curve, symmetry_line, construction_line */
  p1?: Vec3;
  /** Used by segment, curve, symmetry_line, construction_line */
  p2?: Vec3;
  /** First Bezier control handle in 3D (curve) */
  c1?: Vec3;
  /** Optional second cubic Bezier control handle in 3D (curve) */
  c2?: Vec3;
  /** Polyline vertices or Dimension points (length=2, radius=2 [center, rim], angle=3 [a, vertex, b]) */
  points?: Vec3[];
  /** Polyline closed flag */
  closed?: boolean;
  /** Circle / arc center or Symmetry plane origin or Anchor position */
  position?: Vec3;
  /** Circle / arc radius (mm) */
  radiusMm?: number;
  /** Circle / arc start & end angles in degrees */
  startAngleDeg?: number;
  endAngleDeg?: number;
  /** Symmetry plane normal axis / vector */
  planeNormal?: Vec3;
  /** Symmetry plane orientation preset */
  symmetryPlaneAxis?: CompositionPlane | 'custom';
  /** Symmetry plane visual extent (mm) */
  sizeMm?: number;
  /** Dimension kind */
  dimensionKind?: CompositionDimensionKind;
}

export interface CompositionGroup {
  id: string;
  name: string;
  color: string;
  tag: string;
  visible: boolean;
  collapsed?: boolean;
}

export interface SavedComposition {
  id: string;
  name: string;
  description?: string;
  section?: string;
  differentiatingFeature?: string;
  author?: string;
  source?: ElementSourceInfo;
  tag: string;
  color: string;
  partMm: number;
  moduleParts: 12 | 18;
  primitives: CompositionPrimitive[];
  groups: CompositionGroup[];
  createdAt: string;
  updatedAt: string;
}

export interface CompositionExportEnvelope {
  schemaVersion: '1.0.0';
  type: 'ordolab_composition' | 'ordolab_composition_bundle';
  exportedAt: string;
  composition?: SavedComposition;
  compositions?: SavedComposition[];
}

export interface PlaneAxisConfig {
  id: CompositionPlane;
  label: string;
  shortTitle: string;
  fullTitle: string;
  hAxis: 'x' | 'y' | 'z';
  vAxis: 'x' | 'y' | 'z';
  thirdAxis: 'x' | 'y' | 'z';
  hLabel: 'X' | 'Y' | 'Z';
  vLabel: 'X' | 'Y' | 'Z';
  thirdLabel: 'X' | 'Y' | 'Z';
  vIncreasesDown: boolean;
  hColor: string;
  vColor: string;
}

export const COMPOSITION_PLANE_CONFIG: Record<CompositionPlane, PlaneAxisConfig> = {
  XY: {
    id: 'XY',
    label: 'XY',
    shortTitle: 'Спереди',
    fullTitle: 'XY (спереди)',
    hAxis: 'x',
    vAxis: 'y',
    thirdAxis: 'z',
    hLabel: 'X',
    vLabel: 'Y',
    thirdLabel: 'Z',
    vIncreasesDown: false,
    hColor: '#dc2626',
    vColor: '#2563eb',
  },
  XZ: {
    id: 'XZ',
    label: 'XZ',
    shortTitle: 'Сверху',
    fullTitle: 'XZ (сверху)',
    hAxis: 'x',
    vAxis: 'z',
    thirdAxis: 'y',
    hLabel: 'X',
    vLabel: 'Z',
    thirdLabel: 'Y',
    vIncreasesDown: true,
    hColor: '#dc2626',
    vColor: '#16a34a',
  },
  ZY: {
    id: 'ZY',
    label: 'ZY',
    shortTitle: 'Сбоку',
    fullTitle: 'ZY (сбоку)',
    hAxis: 'z',
    vAxis: 'y',
    thirdAxis: 'x',
    hLabel: 'Z',
    vLabel: 'Y',
    thirdLabel: 'X',
    vIncreasesDown: false,
    hColor: '#16a34a',
    vColor: '#2563eb',
  },
};

export const COMPOSITION_COLORS = [
  '#f59e0b',
  '#0ea5e9',
  '#10b981',
  '#ef4444',
  '#8b5cf6',
  '#ec4899',
  '#14b8a6',
  '#64748b',
] as const;

export const PRIMITIVE_KIND_LABELS: Record<CompositionPrimitiveKind, string> = {
  segment: 'Отрезок',
  curve: 'Кривая',
  polyline: 'Полилиния',
  circle: 'Окружность / дуга',
  anchor: 'Точка привязки',
  symmetry_line: 'Линия симметрии',
  symmetry_plane: 'Плоскость симметрии',
  construction_line: 'Вспомогательная линия',
  dimension: 'Размерная линия',
};

export const DEFAULT_PRIMITIVE_COLORS: Record<CompositionPrimitiveKind, string> = {
  segment: '#0ea5e9',
  curve: '#f59e0b',
  polyline: '#10b981',
  circle: '#8b5cf6',
  anchor: '#ef4444',
  symmetry_line: '#ec4899',
  symmetry_plane: '#a855f7',
  construction_line: '#64748b',
  dimension: '#14b8a6',
};

export function makeCompositionId(prefix = 'comp'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function roundCompCoord(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const r = Math.round(n * 100) / 100;
  return Math.abs(r) < 1e-6 ? 0 : r;
}

export function clampVec3(v: Vec3): Vec3 {
  return {
    x: roundCompCoord(v.x),
    y: roundCompCoord(v.y),
    z: roundCompCoord(v.z),
  };
}

export function projectVec3ToPlane(
  pt: Vec3,
  plane: CompositionPlane
): { u: number; v: number; third: number } {
  const cfg = COMPOSITION_PLANE_CONFIG[plane];
  return {
    u: pt[cfg.hAxis],
    v: pt[cfg.vAxis],
    third: pt[cfg.thirdAxis],
  };
}

export function unprojectPlaneToVec3(
  plane: CompositionPlane,
  u: number,
  v: number,
  third = 0
): Vec3 {
  const cfg = COMPOSITION_PLANE_CONFIG[plane];
  const out: Vec3 = { x: 0, y: 0, z: 0 };
  out[cfg.hAxis] = roundCompCoord(u);
  out[cfg.vAxis] = roundCompCoord(v);
  out[cfg.thirdAxis] = roundCompCoord(third);
  return out;
}

export function dist3D(a: Vec3, b: Vec3): number {
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
}

export function sampleCompositionCurvePoints(
  prim: CompositionPrimitive,
  segments = 24
): Vec3[] {
  if (prim.kind !== 'curve' || !prim.p1 || !prim.p2) return [];
  const p0 = prim.p1;
  const p3 = prim.p2;
  const c1 = prim.c1 ?? {
    x: (p0.x + p3.x) * 0.5,
    y: (p0.y + p3.y) * 0.5,
    z: (p0.z + p3.z) * 0.5,
  };
  const steps = Math.max(4, Math.min(1024, Math.round(segments)));
  const out: Vec3[] = [];
  if (prim.c2) {
    const c2 = prim.c2;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      out.push({
        x:
          mt * mt * mt * p0.x +
          3 * mt * mt * t * c1.x +
          3 * mt * t * t * c2.x +
          t * t * t * p3.x,
        y:
          mt * mt * mt * p0.y +
          3 * mt * mt * t * c1.y +
          3 * mt * t * t * c2.y +
          t * t * t * p3.y,
        z:
          mt * mt * mt * p0.z +
          3 * mt * mt * t * c1.z +
          3 * mt * t * t * c2.z +
          t * t * t * p3.z,
      });
    }
  } else {
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      out.push({
        x: mt * mt * p0.x + 2 * mt * t * c1.x + t * t * p3.x,
        y: mt * mt * p0.y + 2 * mt * t * c1.y + t * t * p3.y,
        z: mt * mt * p0.z + 2 * mt * t * c1.z + t * t * p3.z,
      });
    }
  }
  return out;
}

export function sampleCompositionCirclePoints(
  prim: CompositionPrimitive,
  segments = 36
): Vec3[] {
  if (prim.kind !== 'circle' || !prim.position) return [];
  const center = prim.position;
  const radius = Math.max(0.5, prim.radiusMm ?? 50);
  const startDeg = prim.startAngleDeg ?? 0;
  const endDeg = prim.endAngleDeg ?? 360;
  const spanDeg = endDeg - startDeg;
  const steps = Math.max(
    6,
    Math.min(1024, Math.round((Math.abs(spanDeg) / 360) * segments))
  );
  const cProj = projectVec3ToPlane(center, prim.plane);
  const pts: Vec3[] = [];
  for (let i = 0; i <= steps; i++) {
    const deg = startDeg + (spanDeg * i) / steps;
    const rad = (deg * Math.PI) / 180;
    pts.push(
      unprojectPlaneToVec3(
        prim.plane,
        cProj.u + Math.cos(rad) * radius,
        cProj.v + Math.sin(rad) * radius,
        cProj.third
      )
    );
  }
  return pts;
}

/**
 * Exact analytical curve definition carried from a Composition primitive into
 * 3D guides and sweep tessellation so curves never degenerate into coarse chords.
 */
export type CompositionPathCurveSpec =
  | {
      type: 'quadratic';
      p0: Vec3;
      c1: Vec3;
      p1: Vec3;
    }
  | {
      type: 'cubic';
      p0: Vec3;
      c1: Vec3;
      c2: Vec3;
      p1: Vec3;
    }
  | {
      type: 'circle_arc';
      center: Vec3;
      plane: CompositionPlane;
      radiusMm: number;
      startAngleDeg: number;
      endAngleDeg: number;
    };

function pointToSegmentDist3D(p: Vec3, a: Vec3, b: Vec3): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  if (abLenSq < 1e-10) return dist3D(p, a);
  const t = Math.max(
    0,
    Math.min(
      1,
      ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / abLenSq
    )
  );
  const cx = a.x + abx * t;
  const cy = a.y + aby * t;
  const cz = a.z + abz * t;
  return Math.hypot(p.x - cx, p.y - cy, p.z - cz);
}

function midVec3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: (a.x + b.x) * 0.5,
    y: (a.y + b.y) * 0.5,
    z: (a.z + b.z) * 0.5,
  };
}

function shiftVec3(p: Vec3, origin: Vec3 | null): Vec3 {
  if (!origin) return { x: p.x, y: p.y, z: p.z };
  return clampVec3({
    x: p.x - origin.x,
    y: p.y - origin.y,
    z: p.z - origin.z,
  });
}

function buildCurveSpecFromPrimitive(
  prim: CompositionPrimitive,
  origin: Vec3 | null
): CompositionPathCurveSpec | undefined {
  if (prim.kind === 'curve' && prim.p1 && prim.p2) {
    const p0 = shiftVec3(prim.p1, origin);
    const p1 = shiftVec3(prim.p2, origin);
    const c1 = shiftVec3(prim.c1 ?? midVec3(prim.p1, prim.p2), origin);
    if (prim.c2) {
      return {
        type: 'cubic',
        p0,
        c1,
        c2: shiftVec3(prim.c2, origin),
        p1,
      };
    }
    return {
      type: 'quadratic',
      p0,
      c1,
      p1,
    };
  }
  if (prim.kind === 'circle' && prim.position) {
    return {
      type: 'circle_arc',
      center: shiftVec3(prim.position, origin),
      plane: prim.plane,
      radiusMm: Math.max(0.5, prim.radiusMm ?? 50),
      startAngleDeg: prim.startAngleDeg ?? 0,
      endAngleDeg: prim.endAngleDeg ?? 360,
    };
  }
  return undefined;
}

/**
 * Evaluates an exact analytical curve spec into smoothly distributed 3D points
 * using chord-error tolerance (adaptive de Casteljau for Bezier curves, exact
 * sagitta angle bound for circular arcs).
 */
export function evaluateCompositionCurveSpecPoints(
  spec: CompositionPathCurveSpec,
  options: {
    maxChordErrorMm?: number;
    minSegments?: number;
    maxSegments?: number;
    excludeClosingDuplicate?: boolean;
  } = {}
): Vec3[] {
  const maxErr = Math.max(0.01, options.maxChordErrorMm ?? 0.12);
  const minSegs = Math.max(4, Math.round(options.minSegments ?? 32));
  const maxSegs = Math.max(minSegs, Math.min(1024, Math.round(options.maxSegments ?? 512)));

  if (spec.type === 'circle_arc') {
    const radius = Math.max(0.5, spec.radiusMm);
    const spanDeg = spec.endAngleDeg - spec.startAngleDeg;
    const absSpanRad = (Math.abs(spanDeg) * Math.PI) / 180;
    const ratio = Math.max(-1, Math.min(1, 1 - maxErr / radius));
    const maxStepRad = Math.max(0.005, 2 * Math.acos(ratio));
    const segByErr = Math.ceil(absSpanRad / maxStepRad);
    const isFull = Math.abs(spanDeg) >= 359.5;
    const scaledMin = Math.max(
      isFull ? minSegs : 16,
      Math.round((Math.abs(spanDeg) / 360) * minSegs)
    );
    const steps = Math.max(scaledMin, Math.min(maxSegs, segByErr));
    const cProj = projectVec3ToPlane(spec.center, spec.plane);
    const cfg = COMPOSITION_PLANE_CONFIG[spec.plane];
    const out: Vec3[] = [];
    const endIdx = isFull && options.excludeClosingDuplicate ? steps - 1 : steps;
    for (let i = 0; i <= endIdx; i++) {
      const deg = spec.startAngleDeg + (spanDeg * i) / steps;
      const rad = (deg * Math.PI) / 180;
      const pt: Vec3 = { x: 0, y: 0, z: 0 };
      pt[cfg.hAxis] = cProj.u + Math.cos(rad) * radius;
      pt[cfg.vAxis] = cProj.v + Math.sin(rad) * radius;
      pt[cfg.thirdAxis] = cProj.third;
      out.push(pt);
    }
    return out;
  }

  // Adaptive flatness check using de Casteljau for quadratic/cubic Bezier
  const maxDepth = Math.min(10, Math.ceil(Math.log2(maxSegs)));
  const out: Vec3[] = [spec.p0];

  if (spec.type === 'quadratic') {
    const subdivideQuad = (p0: Vec3, c: Vec3, p1: Vec3, depth: number) => {
      const err = 0.5 * pointToSegmentDist3D(c, p0, p1);
      if ((err <= maxErr && depth >= 3) || depth >= maxDepth || out.length >= maxSegs) {
        out.push(p1);
        return;
      }
      const p01 = midVec3(p0, c);
      const p12 = midVec3(c, p1);
      const p012 = midVec3(p01, p12);
      subdivideQuad(p0, p01, p012, depth + 1);
      subdivideQuad(p012, p12, p1, depth + 1);
    };
    subdivideQuad(spec.p0, spec.c1, spec.p1, 0);
  } else {
    const subdivideCubic = (p0: Vec3, c1: Vec3, c2: Vec3, p1: Vec3, depth: number) => {
      const err =
        0.75 *
        Math.max(
          pointToSegmentDist3D(c1, p0, p1),
          pointToSegmentDist3D(c2, p0, p1)
        );
      if ((err <= maxErr && depth >= 3) || depth >= maxDepth || out.length >= maxSegs) {
        out.push(p1);
        return;
      }
      const p01 = midVec3(p0, c1);
      const p12 = midVec3(c1, c2);
      const p23 = midVec3(c2, p1);
      const p012 = midVec3(p01, p12);
      const p123 = midVec3(p12, p23);
      const p0123 = midVec3(p012, p123);
      subdivideCubic(p0, p01, p012, p0123, depth + 1);
      subdivideCubic(p0123, p123, p23, p1, depth + 1);
    };
    subdivideCubic(spec.p0, spec.c1, spec.c2, spec.p1, 0);
  }

  // Ensure smooth minimum density even for gentle curves
  if (out.length - 1 < minSegs) {
    const uniform: Vec3[] = [];
    for (let i = 0; i <= minSegs; i++) {
      const t = i / minSegs;
      const mt = 1 - t;
      if (spec.type === 'quadratic') {
        uniform.push({
          x: mt * mt * spec.p0.x + 2 * mt * t * spec.c1.x + t * t * spec.p1.x,
          y: mt * mt * spec.p0.y + 2 * mt * t * spec.c1.y + t * t * spec.p1.y,
          z: mt * mt * spec.p0.z + 2 * mt * t * spec.c1.z + t * t * spec.p1.z,
        });
      } else {
        uniform.push({
          x:
            mt * mt * mt * spec.p0.x +
            3 * mt * mt * t * spec.c1.x +
            3 * mt * t * t * spec.c2.x +
            t * t * t * spec.p1.x,
          y:
            mt * mt * mt * spec.p0.y +
            3 * mt * mt * t * spec.c1.y +
            3 * mt * t * t * spec.c2.y +
            t * t * t * spec.p1.y,
          z:
            mt * mt * mt * spec.p0.z +
            3 * mt * mt * t * spec.c1.z +
            3 * mt * t * t * spec.c2.z +
            t * t * t * spec.p1.z,
        });
      }
    }
    return uniform;
  }
  return out;
}

export type ScreenPoint2D = { sx: number; sy: number };

/**
 * Builds an exact, segmentless SVG path (`Q` or `C` Bezier command) for a
 * composition curve primitive under any affine 2D or 3D projection.
 */
export function buildCurveSvgPath(
  prim: CompositionPrimitive,
  projectFn: (pt: Vec3) => ScreenPoint2D
): string | null {
  if (prim.kind !== 'curve' || !prim.p1 || !prim.p2) return null;
  const s1 = projectFn(prim.p1);
  const s2 = projectFn(prim.p2);
  const c1World = prim.c1 ?? {
    x: (prim.p1.x + prim.p2.x) * 0.5,
    y: (prim.p1.y + prim.p2.y) * 0.5,
    z: (prim.p1.z + prim.p2.z) * 0.5,
  };
  const sc1 = projectFn(c1World);
  const f = (n: number) => n.toFixed(2);
  if (prim.c2) {
    const sc2 = projectFn(prim.c2);
    return `M ${f(s1.sx)} ${f(s1.sy)} C ${f(sc1.sx)} ${f(sc1.sy)} ${f(sc2.sx)} ${f(sc2.sy)} ${f(s2.sx)} ${f(s2.sy)}`;
  }
  return `M ${f(s1.sx)} ${f(s1.sy)} Q ${f(sc1.sx)} ${f(sc1.sy)} ${f(s2.sx)} ${f(s2.sy)}`;
}

/**
 * Builds an exact, segmentless SVG elliptical/circular arc path (`A` command)
 * for a composition circle/arc primitive under any affine 2D or 3D projection.
 * Uses exact covariance eigendecomposition of the projected conjugate radii.
 */
export function buildCircleArcSvgPath(
  prim: CompositionPrimitive,
  projectFn: (pt: Vec3) => ScreenPoint2D
): string | null {
  if (prim.kind !== 'circle' || !prim.position) return null;
  const center = prim.position;
  const radius = Math.max(0.5, prim.radiusMm ?? 50);
  const startDeg = prim.startAngleDeg ?? 0;
  const endDeg = prim.endAngleDeg ?? 360;
  const spanDeg = endDeg - startDeg;
  if (Math.abs(spanDeg) < 1e-4) return null;

  const cProj = projectVec3ToPlane(center, prim.plane);
  const uWorld = unprojectPlaneToVec3(prim.plane, cProj.u + radius, cProj.v, cProj.third);
  const vWorld = unprojectPlaneToVec3(prim.plane, cProj.u, cProj.v + radius, cProj.third);

  const sc = projectFn(center);
  const su = projectFn(uWorld);
  const sv = projectFn(vWorld);

  // Projected conjugate radius vectors in screen coordinates
  const ax = su.sx - sc.sx;
  const ay = su.sy - sc.sy;
  const bx = sv.sx - sc.sx;
  const by = sv.sy - sc.sy;

  const f = (n: number) => n.toFixed(2);
  const ptAtDeg = (deg: number): ScreenPoint2D => {
    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return {
      sx: sc.sx + cos * ax + sin * bx,
      sy: sc.sy + cos * ay + sin * by,
    };
  };

  // Edge-on projection degenerates cleanly to a single line segment
  const det = ax * by - ay * bx;
  if (Math.abs(det) < 1e-3) {
    if (Math.abs(spanDeg) >= 359.99) {
      // Exact extreme point along the projected degenerate line
      const dotAB = ax * bx + ay * by;
      const lenASq = ax * ax + ay * ay;
      const lenBSq = bx * bx + by * by;
      const tMax = 0.5 * Math.atan2(2 * dotAB, lenASq - lenBSq);
      const pPos = ptAtDeg((tMax * 180) / Math.PI);
      const pNeg = { sx: 2 * sc.sx - pPos.sx, sy: 2 * sc.sy - pPos.sy };
      return `M ${f(pNeg.sx)} ${f(pNeg.sy)} L ${f(pPos.sx)} ${f(pPos.sy)}`;
    }
    const p0 = ptAtDeg(startDeg);
    const p1 = ptAtDeg(endDeg);
    return `M ${f(p0.sx)} ${f(p0.sy)} L ${f(p1.sx)} ${f(p1.sy)}`;
  }

  // Eigendecomposition of M * M^T where M = [[ax, bx], [ay, by]]
  const mxx = ax * ax + bx * bx;
  const myy = ay * ay + by * by;
  const mxy = ax * ay + bx * by;
  const tr = mxx + myy;
  const diff = mxx - myy;
  const disc = Math.hypot(diff, 2 * mxy);
  const lambda1 = Math.max(0, (tr + disc) * 0.5);
  const lambda2 = Math.max(0, (tr - disc) * 0.5);
  const rx = Math.sqrt(lambda1);
  const ry = Math.sqrt(lambda2);
  // Keep rotation cleanly 0 for true circles (avoids noisy angles)
  const isTrueCircle = Math.abs(rx - ry) < 1e-3;
  const rotDeg = isTrueCircle ? 0 : (0.5 * Math.atan2(2 * mxy, diff) * 180) / Math.PI;

  const sweepFlag = det * spanDeg >= 0 ? 1 : 0;

  if (Math.abs(spanDeg) >= 359.99) {
    // Closed full ellipse/circle: two exact 180-degree SVG elliptical arcs
    const p0 = ptAtDeg(0);
    const pHalf = ptAtDeg(180);
    return (
      `M ${f(p0.sx)} ${f(p0.sy)} ` +
      `A ${f(rx)} ${f(ry)} ${f(rotDeg)} 1 ${sweepFlag} ${f(pHalf.sx)} ${f(pHalf.sy)} ` +
      `A ${f(rx)} ${f(ry)} ${f(rotDeg)} 1 ${sweepFlag} ${f(p0.sx)} ${f(p0.sy)} Z`
    );
  }

  const p0 = ptAtDeg(startDeg);
  const p1 = ptAtDeg(endDeg);
  const largeArcFlag = Math.abs(spanDeg) > 180 ? 1 : 0;
  return (
    `M ${f(p0.sx)} ${f(p0.sy)} ` +
    `A ${f(rx)} ${f(ry)} ${f(rotDeg)} ${largeArcFlag} ${sweepFlag} ${f(p1.sx)} ${f(p1.sy)}`
  );
}

export interface DimensionMeasurement {
  kind: CompositionDimensionKind;
  value: number;
  labelMm: string;
  anchorCenter: Vec3;
}

export function computeDimensionMeasurement(
  prim: CompositionPrimitive
): DimensionMeasurement | null {
  if (prim.kind !== 'dimension') return null;
  const kind: CompositionDimensionKind = prim.dimensionKind ?? 'length';
  const pts = prim.points ?? [];

  if (kind === 'length') {
    const a = pts[0] ?? prim.p1;
    const b = pts[1] ?? prim.p2;
    if (!a || !b) return null;
    const val = dist3D(a, b);
    return {
      kind: 'length',
      value: val,
      labelMm: `${roundCompCoord(val)} мм`,
      anchorCenter: {
        x: (a.x + b.x) * 0.5,
        y: (a.y + b.y) * 0.5,
        z: (a.z + b.z) * 0.5,
      },
    };
  }

  if (kind === 'radius') {
    const center = pts[0] ?? prim.position;
    const rim = pts[1] ?? prim.p2;
    const r =
      center && rim ? dist3D(center, rim) : Math.max(0, prim.radiusMm ?? 0);
    if (!center) return null;
    const mid = rim
      ? {
          x: (center.x + rim.x) * 0.5,
          y: (center.y + rim.y) * 0.5,
          z: (center.z + rim.z) * 0.5,
        }
      : center;
    return {
      kind: 'radius',
      value: r,
      labelMm: `R ${roundCompCoord(r)} мм`,
      anchorCenter: mid,
    };
  }

  // Angle: points = [armA, vertex, armB]
  if (pts.length < 3) return null;
  const a = pts[0];
  const v = pts[1];
  const b = pts[2];
  const va = { x: a.x - v.x, y: a.y - v.y, z: a.z - v.z };
  const vb = { x: b.x - v.x, y: b.y - v.y, z: b.z - v.z };
  const la = Math.hypot(va.x, va.y, va.z);
  const lb = Math.hypot(vb.x, vb.y, vb.z);
  if (la < 1e-6 || lb < 1e-6) {
    return {
      kind: 'angle',
      value: 0,
      labelMm: '0°',
      anchorCenter: v,
    };
  }
  const dot = Math.max(-1, Math.min(1, (va.x * vb.x + va.y * vb.y + va.z * vb.z) / (la * lb)));
  const deg = (Math.acos(dot) * 180) / Math.PI;
  return {
    kind: 'angle',
    value: deg,
    labelMm: `${roundCompCoord(deg)}°`,
    anchorCenter: v,
  };
}

export function getPrimitiveEditablePoints(prim: CompositionPrimitive): Vec3[] {
  switch (prim.kind) {
    case 'segment':
    case 'symmetry_line':
    case 'construction_line':
      return [prim.p1, prim.p2].filter((p): p is Vec3 => Boolean(p));
    case 'curve':
      return [prim.p1, prim.c1, prim.c2, prim.p2].filter((p): p is Vec3 =>
        Boolean(p)
      );
    case 'polyline':
    case 'dimension':
      return prim.points ?? [];
    case 'circle':
    case 'anchor':
    case 'symmetry_plane':
      return prim.position ? [prim.position] : [];
  }
}

export function translatePrimitive(
  prim: CompositionPrimitive,
  delta: Vec3
): CompositionPrimitive {
  const shift = (p?: Vec3): Vec3 | undefined =>
    p
      ? clampVec3({
          x: p.x + delta.x,
          y: p.y + delta.y,
          z: p.z + delta.z,
        })
      : undefined;
  return {
    ...prim,
    p1: shift(prim.p1),
    p2: shift(prim.p2),
    c1: shift(prim.c1),
    c2: shift(prim.c2),
    position: shift(prim.position),
    points: prim.points?.map((pt) => clampVec3({
      x: pt.x + delta.x,
      y: pt.y + delta.y,
      z: pt.z + delta.z,
    })),
  };
}

export function mirrorPointAcrossSymmetry(
  pt: Vec3,
  sym: CompositionPrimitive
): Vec3 {
  if (sym.kind === 'symmetry_plane' && sym.position) {
    let n = sym.planeNormal;
    if (!n) {
      const axis = sym.symmetryPlaneAxis ?? sym.plane;
      n =
        axis === 'XY'
          ? { x: 0, y: 0, z: 1 }
          : axis === 'XZ'
            ? { x: 0, y: 1, z: 0 }
            : { x: 1, y: 0, z: 0 };
    }
    const len = Math.hypot(n.x, n.y, n.z);
    if (len < 1e-6) return pt;
    const nx = n.x / len;
    const ny = n.y / len;
    const nz = n.z / len;
    const d =
      (pt.x - sym.position.x) * nx +
      (pt.y - sym.position.y) * ny +
      (pt.z - sym.position.z) * nz;
    return clampVec3({
      x: pt.x - 2 * d * nx,
      y: pt.y - 2 * d * ny,
      z: pt.z - 2 * d * nz,
    });
  }

  if (sym.kind === 'symmetry_line' && sym.p1 && sym.p2) {
    // Reflect 3D point across the 3D axis line passing through p1 -> p2
    const dx = sym.p2.x - sym.p1.x;
    const dy = sym.p2.y - sym.p1.y;
    const dz = sym.p2.z - sym.p1.z;
    const len2 = dx * dx + dy * dy + dz * dz;
    if (len2 < 1e-6) return pt;
    const t =
      ((pt.x - sym.p1.x) * dx +
        (pt.y - sym.p1.y) * dy +
        (pt.z - sym.p1.z) * dz) /
      len2;
    const proj = {
      x: sym.p1.x + dx * t,
      y: sym.p1.y + dy * t,
      z: sym.p1.z + dz * t,
    };
    return clampVec3({
      x: 2 * proj.x - pt.x,
      y: 2 * proj.y - pt.y,
      z: 2 * proj.z - pt.z,
    });
  }

  return pt;
}

function normalizeAngleDeg(deg: number): number {
  let a = deg % 360;
  if (a < 0) a += 360;
  return a;
}

function reflectArcAnglesAcrossSymmetry(
  prim: CompositionPrimitive,
  sym: CompositionPrimitive,
  mirroredCenter: Vec3
): { startAngleDeg?: number; endAngleDeg?: number } {
  if (prim.kind !== 'circle' || !prim.position) {
    return { startAngleDeg: prim.startAngleDeg, endAngleDeg: prim.endAngleDeg };
  }
  const startDeg = prim.startAngleDeg ?? 0;
  const endDeg = prim.endAngleDeg ?? 360;
  const spanDeg = endDeg - startDeg;
  if (Math.abs(spanDeg) >= 359.5) {
    return { startAngleDeg: startDeg, endAngleDeg: endDeg };
  }
  const r = Math.max(0.5, prim.radiusMm ?? 50);
  const cProj = projectVec3ToPlane(prim.position, prim.plane);
  const mcProj = projectVec3ToPlane(mirroredCenter, prim.plane);
  const ptAt = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    return unprojectPlaneToVec3(
      prim.plane,
      cProj.u + Math.cos(rad) * r,
      cProj.v + Math.sin(rad) * r,
      cProj.third
    );
  };
  const m0 = projectVec3ToPlane(mirrorPointAcrossSymmetry(ptAt(startDeg), sym), prim.plane);
  const mm = projectVec3ToPlane(mirrorPointAcrossSymmetry(ptAt(startDeg + spanDeg * 0.5), sym), prim.plane);
  const m1 = projectVec3ToPlane(mirrorPointAcrossSymmetry(ptAt(endDeg), sym), prim.plane);

  const a0 = normalizeAngleDeg((Math.atan2(m0.v - mcProj.v, m0.u - mcProj.u) * 180) / Math.PI);
  const am = normalizeAngleDeg((Math.atan2(mm.v - mcProj.v, mm.u - mcProj.u) * 180) / Math.PI);
  const a1 = normalizeAngleDeg((Math.atan2(m1.v - mcProj.v, m1.u - mcProj.u) * 180) / Math.PI);

  const ccwDeltaToM = normalizeAngleDeg(am - a0);
  const ccwDeltaTo1 = normalizeAngleDeg(a1 - a0);
  const isCcw = ccwDeltaToM > 0 && ccwDeltaToM < ccwDeltaTo1;

  const endAdjusted = isCcw ? a0 + ccwDeltaTo1 : a0 - normalizeAngleDeg(a0 - a1);
  return {
    startAngleDeg: roundCompCoord(a0),
    endAngleDeg: roundCompCoord(endAdjusted),
  };
}

export function mirrorPrimitiveAcrossSymmetry(
  prim: CompositionPrimitive,
  sym: CompositionPrimitive,
  newId: string,
  customName?: string
): CompositionPrimitive {
  const m = (p?: Vec3): Vec3 | undefined =>
    p ? mirrorPointAcrossSymmetry(p, sym) : undefined;
  const mirroredPos = m(prim.position);
  const arcAngles =
    prim.kind === 'circle' && mirroredPos
      ? reflectArcAnglesAcrossSymmetry(prim, sym, mirroredPos)
      : { startAngleDeg: prim.startAngleDeg, endAngleDeg: prim.endAngleDeg };
  return {
    ...prim,
    id: newId,
    name: customName ?? `${prim.name} (сим.)`,
    symmetryBinding: undefined,
    p1: m(prim.p1),
    p2: m(prim.p2),
    c1: m(prim.c1),
    c2: m(prim.c2),
    position: mirroredPos,
    startAngleDeg: arcAngles.startAngleDeg,
    endAngleDeg: arcAngles.endAngleDeg,
    points: prim.points?.map((pt) => mirrorPointAcrossSymmetry(pt, sym)),
  };
}

function reflectGeometryThroughPlanes(
  prim: CompositionPrimitive,
  planeIds: readonly string[],
  primById: ReadonlyMap<string, CompositionPrimitive>
): CompositionPrimitive {
  let acc: CompositionPrimitive = {
    ...prim,
    p1: prim.p1 ? { ...prim.p1 } : undefined,
    p2: prim.p2 ? { ...prim.p2 } : undefined,
    c1: prim.c1 ? { ...prim.c1 } : undefined,
    c2: prim.c2 ? { ...prim.c2 } : undefined,
    position: prim.position ? { ...prim.position } : undefined,
    points: prim.points ? prim.points.map((pt) => ({ ...pt })) : undefined,
  };
  for (const pid of planeIds) {
    const plane = primById.get(pid);
    if (!plane || plane.kind !== 'symmetry_plane') continue;
    acc = mirrorPrimitiveAcrossSymmetry(acc, plane, acc.id, acc.name);
  }
  return acc;
}

export function getSymmetryPlaneSubsets(planeIds: readonly string[]): string[][] {
  const unique = Array.from(new Set(planeIds)).slice(0, 4);
  const subsets: string[][] = [];
  const total = 1 << unique.length;
  for (let mask = 1; mask < total; mask++) {
    const s: string[] = [];
    for (let bit = 0; bit < unique.length; bit++) {
      if (mask & (1 << bit)) s.push(unique[bit]);
    }
    subsets.push(s);
  }
  subsets.sort((a, b) => a.length - b.length);
  return subsets;
}

function stripCloneSuffix(name: string): string {
  return name.replace(/\s*\(сим\.[^)]*\)\s*$/, '').trim();
}

function formatSubsetLabel(
  subset: readonly string[],
  primById: ReadonlyMap<string, CompositionPrimitive>
): string {
  return subset
    .map((pid) => {
      const p = primById.get(pid);
      if (!p) return pid;
      return p.symmetryPlaneAxis && p.symmetryPlaneAxis !== 'custom'
        ? p.symmetryPlaneAxis
        : p.name;
    })
    .join('+');
}

export function bindPrimitivesToSymmetryPlanes(
  primitives: readonly CompositionPrimitive[],
  targetIds: readonly string[],
  planeIds: readonly string[]
): {
  primitives: CompositionPrimitive[];
  createdClones: number;
  boundSources: number;
} {
  const primById = new Map(primitives.map((p) => [p.id, p]));
  const validPlaneIds = Array.from(new Set(planeIds))
    .filter((id) => primById.get(id)?.kind === 'symmetry_plane')
    .slice(0, 4);

  if (validPlaneIds.length === 0) {
    return {
      primitives: [...primitives],
      createdClones: 0,
      boundSources: 0,
    };
  }

  // Resolve any selected clone back to its canonical source primitive
  const sourceIds: string[] = [];
  const seenSource = new Set<string>();
  for (const tid of targetIds) {
    const p = primById.get(tid);
    if (!p || p.kind === 'symmetry_line' || p.kind === 'symmetry_plane') continue;
    const sid = p.symmetryBinding?.sourceId ?? p.id;
    const src = primById.get(sid);
    if (!src || src.kind === 'symmetry_line' || src.kind === 'symmetry_plane') continue;
    if (!seenSource.has(sid)) {
      seenSource.add(sid);
      sourceIds.push(sid);
    }
  }

  if (sourceIds.length === 0) {
    return {
      primitives: [...primitives],
      createdClones: 0,
      boundSources: 0,
    };
  }

  const groupKeysToReplace = new Set<string>();
  const sourceGroupKey = new Map<string, string>();
  for (const sid of sourceIds) {
    const src = primById.get(sid)!;
    const gKey = src.symmetryBinding?.groupKey ?? makeCompositionId('sym');
    groupKeysToReplace.add(gKey);
    sourceGroupKey.set(sid, gKey);
  }

  // Keep non-clone primitives and clones from unrelated symmetry groups
  const kept: CompositionPrimitive[] = [];
  for (const p of primitives) {
    const b = p.symmetryBinding;
    if (b && groupKeysToReplace.has(b.groupKey) && b.appliedPlaneIds.length > 0) {
      continue;
    }
    if (seenSource.has(p.id)) {
      kept.push({
        ...p,
        symmetryBinding: {
          groupKey: sourceGroupKey.get(p.id)!,
          sourceId: p.id,
          planeIds: [...validPlaneIds],
          appliedPlaneIds: [],
        },
      });
    } else {
      kept.push(p);
    }
  }

  const subsets = getSymmetryPlaneSubsets(validPlaneIds);
  const nextClones: CompositionPrimitive[] = [];
  for (const sid of sourceIds) {
    const src = kept.find((p) => p.id === sid);
    if (!src) continue;
    const gKey = sourceGroupKey.get(sid)!;
    const baseName = stripCloneSuffix(src.name) || src.name;
    for (const subset of subsets) {
      const reflected = reflectGeometryThroughPlanes(src, subset, primById);
      const label = formatSubsetLabel(subset, primById);
      nextClones.push({
        ...reflected,
        id: makeCompositionId('prim'),
        name: `${baseName} (сим. ${label})`,
        color: src.color,
        tag: src.tag,
        groupId: src.groupId,
        visible: src.visible,
        locked: src.locked,
        symmetryBinding: {
          groupKey: gKey,
          sourceId: src.id,
          planeIds: [...validPlaneIds],
          appliedPlaneIds: [...subset],
        },
      });
    }
  }

  return {
    primitives: [...kept, ...nextClones],
    createdClones: nextClones.length,
    boundSources: sourceIds.length,
  };
}

export function unbindPrimitivesFromSymmetry(
  primitives: readonly CompositionPrimitive[],
  targetIds: readonly string[],
  mode: 'keep_clones' | 'remove_clones' = 'keep_clones'
): CompositionPrimitive[] {
  const primById = new Map(primitives.map((p) => [p.id, p]));
  const groupKeys = new Set<string>();
  for (const id of targetIds) {
    const b = primById.get(id)?.symmetryBinding;
    if (b) groupKeys.add(b.groupKey);
  }
  if (groupKeys.size === 0) return [...primitives];

  const out: CompositionPrimitive[] = [];
  for (const p of primitives) {
    const b = p.symmetryBinding;
    if (!b || !groupKeys.has(b.groupKey)) {
      out.push(p);
      continue;
    }
    if (mode === 'remove_clones' && b.appliedPlaneIds.length > 0) {
      continue;
    }
    out.push({
      ...p,
      symmetryBinding: undefined,
    });
  }
  return out;
}

/**
 * Synchronizes all linked symmetry families after any edit to a source primitive,
 * any of its clones (inverse reflection back to source), or a symmetry plane.
 */
export function synchronizeCompositionSymmetry(
  primitives: readonly CompositionPrimitive[],
  changedPrimId?: string
): CompositionPrimitive[] {
  const hasBindings = primitives.some((p) => Boolean(p.symmetryBinding));
  if (!hasBindings) return [...primitives];

  const working = primitives.map((p) => ({ ...p }));
  const byId = new Map(working.map((p) => [p.id, p]));

  // If a clone itself was edited, invert its applied planes back onto its source first
  if (changedPrimId) {
    const changed = byId.get(changedPrimId);
    if (
      changed?.symmetryBinding &&
      changed.symmetryBinding.appliedPlaneIds.length > 0
    ) {
      const sourceId = changed.symmetryBinding.sourceId;
      const sourceIdx = working.findIndex((p) => p.id === sourceId);
      if (sourceIdx >= 0) {
        const currentSource = working[sourceIdx];
        const invPlanes = [...changed.symmetryBinding.appliedPlaneIds].reverse();
        const inverted = reflectGeometryThroughPlanes(changed, invPlanes, byId);
        const updatedSource: CompositionPrimitive = {
          ...currentSource,
          plane: changed.plane,
          color: changed.color,
          tag: changed.tag,
          visible: changed.visible,
          locked: changed.locked,
          closed: changed.closed,
          radiusMm: changed.radiusMm,
          sizeMm: changed.sizeMm,
          dimensionKind: changed.dimensionKind,
          p1: inverted.p1,
          p2: inverted.p2,
          c1: inverted.c1,
          c2: inverted.c2,
          position: inverted.position,
          startAngleDeg: inverted.startAngleDeg,
          endAngleDeg: inverted.endAngleDeg,
          points: inverted.points,
          symmetryBinding: currentSource.symmetryBinding,
        };
        working[sourceIdx] = updatedSource;
        byId.set(updatedSource.id, updatedSource);
      }
    }
  }

  // Now re-project every clone from its canonical source across its applied planes
  for (let i = 0; i < working.length; i++) {
    const p = working[i];
    const b = p.symmetryBinding;
    if (!b || b.appliedPlaneIds.length === 0) continue;
    const src = byId.get(b.sourceId);
    if (!src) {
      working[i] = { ...p, symmetryBinding: undefined };
      continue;
    }
    const reflected = reflectGeometryThroughPlanes(src, b.appliedPlaneIds, byId);
    const synced: CompositionPrimitive = {
      ...p,
      plane: src.plane,
      color: src.color,
      tag: src.tag,
      visible: src.visible,
      locked: src.locked,
      closed: src.closed,
      radiusMm: src.radiusMm,
      sizeMm: src.sizeMm,
      dimensionKind: src.dimensionKind,
      p1: reflected.p1,
      p2: reflected.p2,
      c1: reflected.c1,
      c2: reflected.c2,
      position: reflected.position,
      startAngleDeg: reflected.startAngleDeg,
      endAngleDeg: reflected.endAngleDeg,
      points: reflected.points,
    };
    working[i] = synced;
    byId.set(synced.id, synced);
  }

  return working;
}

export function removePrimitiveWithSymmetryCleanup(
  primitives: readonly CompositionPrimitive[],
  deletedId: string
): { primitives: CompositionPrimitive[]; removedCount: number } {
  const target = primitives.find((p) => p.id === deletedId);
  if (!target) {
    return { primitives: [...primitives], removedCount: 0 };
  }

  if (target.kind === 'symmetry_plane') {
    const next: CompositionPrimitive[] = [];
    for (const p of primitives) {
      if (p.id === deletedId) continue;
      const b = p.symmetryBinding;
      if (!b || !b.planeIds.includes(deletedId)) {
        next.push(p);
        continue;
      }
      if (b.appliedPlaneIds.includes(deletedId)) {
        // Clone depended on the removed plane — drop it
        continue;
      }
      const remainingPlanes = b.planeIds.filter((pid) => pid !== deletedId);
      next.push({
        ...p,
        symmetryBinding:
          remainingPlanes.length > 0
            ? { ...b, planeIds: remainingPlanes }
            : undefined,
      });
    }
    return {
      primitives: synchronizeCompositionSymmetry(next),
      removedCount: primitives.length - next.length,
    };
  }

  // If deleting a bound element (source or clone), delete the entire linked family
  if (target.symmetryBinding) {
    const gKey = target.symmetryBinding.groupKey;
    const next = primitives.filter((p) => p.symmetryBinding?.groupKey !== gKey);
    return {
      primitives: next,
      removedCount: primitives.length - next.length,
    };
  }

  const next = primitives.filter((p) => p.id !== deletedId);
  return {
    primitives: next,
    removedCount: primitives.length - next.length,
  };
}

export interface TrajectoryExtractOptions {
  /** Only include primitives belonging to this group ID (null/undefined = all visible path primitives) */
  groupId?: string | null;
  /** Only include these specific primitive IDs when provided */
  primitiveIds?: string[];
  /** Shift extracted points so the first composition anchor point maps to (0, 0, 0) */
  normalizeToAnchor?: boolean;
  /** Number of samples per curve/circle */
  curveSamples?: number;
}

export interface TrajectoryExtractResult {
  points: Vec3[];
  totalLengthMm: number;
  usedPrimitiveCount: number;
  usedAnchor: boolean;
  warnings: string[];
}

const PATH_ELIGIBLE_KINDS = new Set<CompositionPrimitiveKind>([
  'segment',
  'polyline',
  'curve',
  'circle',
]);

function dedupeConsecutiveVec3(pts: Vec3[], tol = 0.25): Vec3[] {
  const out: Vec3[] = [];
  for (const pt of pts) {
    const prev = out[out.length - 1];
    if (!prev || dist3D(prev, pt) > tol) {
      out.push(clampVec3(pt));
    }
  }
  return out;
}

/**
 * Converts path primitives in a composition (segments, curves, polylines, arcs/circles)
 * into an ordered 3D polyline trajectory compatible with "Траектория протяжки" (Sweep / Hybrid / Opening).
 */
export function extractCompositionTrajectoryPoints(
  primitives: readonly CompositionPrimitive[],
  options: TrajectoryExtractOptions = {}
): TrajectoryExtractResult {
  const curveSamples = Math.max(8, Math.min(64, options.curveSamples ?? 20));
  const idFilter =
    options.primitiveIds && options.primitiveIds.length > 0
      ? new Set(options.primitiveIds)
      : null;

  const anchorPrim = primitives.find(
    (p) => p.kind === 'anchor' && p.visible && p.position
  );
  const pathPrims = primitives.filter((p) => {
    if (!p.visible || !PATH_ELIGIBLE_KINDS.has(p.kind)) return false;
    if (options.groupId && p.groupId !== options.groupId) return false;
    if (idFilter && !idFilter.has(p.id)) return false;
    return true;
  });

  const chunks: Vec3[][] = [];
  for (const prim of pathPrims) {
    if (prim.kind === 'segment' && prim.p1 && prim.p2) {
      const c = dedupeConsecutiveVec3([prim.p1, prim.p2], 0.05);
      if (c.length >= 2) chunks.push(c);
    } else if (prim.kind === 'polyline' && prim.points && prim.points.length >= 2) {
      const pts = prim.closed
        ? [...prim.points, prim.points[0]]
        : [...prim.points];
      const c = dedupeConsecutiveVec3(pts, 0.05);
      if (c.length >= 2) chunks.push(c);
    } else if (prim.kind === 'curve') {
      const c = dedupeConsecutiveVec3(
        sampleCompositionCurvePoints(prim, curveSamples),
        0.05
      );
      if (c.length >= 2) chunks.push(c);
    } else if (prim.kind === 'circle') {
      const c = dedupeConsecutiveVec3(
        sampleCompositionCirclePoints(prim, curveSamples),
        0.05
      );
      if (c.length >= 2) chunks.push(c);
    }
  }

  if (chunks.length === 0) {
    return {
      points: [],
      totalLengthMm: 0,
      usedPrimitiveCount: 0,
      usedAnchor: false,
      warnings: [
        'В композиции нет видимых линейных или криволинейных примитивов для построения траектории.',
      ],
    };
  }

  // Greedily chain chunks by closest endpoint (reversing a chunk if its end connects closer)
  const remaining = [...chunks];
  const ordered: Vec3[] = [...remaining.shift()!];
  let jumpCount = 0;

  while (remaining.length > 0) {
    const tail = ordered[ordered.length - 1];
    let bestIdx = 0;
    let bestReverse = false;
    let bestDist = Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const c = remaining[i];
      const dStart = dist3D(tail, c[0]);
      if (dStart < bestDist) {
        bestDist = dStart;
        bestIdx = i;
        bestReverse = false;
      }
      const dEnd = dist3D(tail, c[c.length - 1]);
      if (dEnd < bestDist) {
        bestDist = dEnd;
        bestIdx = i;
        bestReverse = true;
      }
    }

    const [chosen] = remaining.splice(bestIdx, 1);
    const seq = bestReverse ? [...chosen].reverse() : chosen;
    if (bestDist > 1.0) {
      jumpCount += 1;
    }
    ordered.push(...seq);
  }

  let finalPts = dedupeConsecutiveVec3(ordered, 0.2);
  let usedAnchor = false;
  if (options.normalizeToAnchor && anchorPrim?.position) {
    const origin = anchorPrim.position;
    finalPts = finalPts.map((pt) =>
      clampVec3({
        x: pt.x - origin.x,
        y: pt.y - origin.y,
        z: pt.z - origin.z,
      })
    );
    usedAnchor = true;
  }

  let totalLengthMm = 0;
  for (let i = 1; i < finalPts.length; i++) {
    totalLengthMm += dist3D(finalPts[i - 1], finalPts[i]);
  }

  const warnings: string[] = [];
  if (jumpCount > 0) {
    warnings.push(
      `Обнаружены несвязные участки (${jumpCount}); они соединены прямыми переходами.`
    );
  }

  return {
    points: finalPts,
    totalLengthMm: roundCompCoord(totalLengthMm),
    usedPrimitiveCount: pathPrims.length,
    usedAnchor,
    warnings,
  };
}

export interface CompositionPathItem {
  id: string;
  sourcePrimitiveId: string;
  name: string;
  kind: 'segment' | 'polyline' | 'curve' | 'circle';
  color: string;
  tag: string;
  points: Vec3[];
  /** Preserved exact analytical curve geometry for segmentless 3D guides & sweep */
  curveSpec?: CompositionPathCurveSpec;
  closed: boolean;
  lengthMm: number;
}

export interface CompositionPathsExtractResult {
  paths: CompositionPathItem[];
  totalPointsCount: number;
  totalLengthMm: number;
  usedAnchor: boolean;
  warnings: string[];
}

/**
 * Extracts visible path primitives (`segment`, `polyline`, `curve`, `circle`)
 * as independent 3D paths WITHOUT merging or chaining them into one polyline.
 * Exact curve specs are preserved for `curve` and `circle` primitives so the
 * 3D viewport and sweep engine render smooth geometry without coarse faceting.
 * When `normalizeToAnchor` is true and an anchor exists, every path is shifted
 * by the same vector so their mutual 3D positions stay intact.
 */
export function extractCompositionPaths(
  primitives: readonly CompositionPrimitive[],
  options: TrajectoryExtractOptions = {}
): CompositionPathsExtractResult {
  const curveSamples = Math.max(16, Math.min(512, options.curveSamples ?? 64));
  const idFilter =
    options.primitiveIds && options.primitiveIds.length > 0
      ? new Set(options.primitiveIds)
      : null;

  const anchorPrim = primitives.find(
    (p) => p.kind === 'anchor' && p.visible && p.position
  );
  const origin =
    options.normalizeToAnchor && anchorPrim?.position
      ? anchorPrim.position
      : null;

  const pathPrims = primitives.filter((p) => {
    if (!p.visible || !PATH_ELIGIBLE_KINDS.has(p.kind)) return false;
    if (options.groupId && p.groupId !== options.groupId) return false;
    if (idFilter && !idFilter.has(p.id)) return false;
    return true;
  });

  const paths: CompositionPathItem[] = [];
  let totalPointsCount = 0;
  let totalLengthMm = 0;

  for (const prim of pathPrims) {
    let rawPts: Vec3[] = [];
    let closed = false;
    const curveSpec = buildCurveSpecFromPrimitive(prim, origin);

    if (prim.kind === 'segment' && prim.p1 && prim.p2) {
      rawPts = dedupeConsecutiveVec3([prim.p1, prim.p2], 0.05);
    } else if (prim.kind === 'polyline' && prim.points && prim.points.length >= 2) {
      closed = Boolean(prim.closed && prim.points.length >= 3);
      rawPts = dedupeConsecutiveVec3(prim.points, 0.05);
    } else if (prim.kind === 'curve' && curveSpec) {
      rawPts = dedupeConsecutiveVec3(
        evaluateCompositionCurveSpecPoints(curveSpec, {
          maxChordErrorMm: 0.15,
          minSegments: Math.max(32, curveSamples),
          maxSegments: 256,
        }),
        0.02
      );
    } else if (prim.kind === 'circle' && curveSpec && curveSpec.type === 'circle_arc') {
      closed = Math.abs(curveSpec.endAngleDeg - curveSpec.startAngleDeg) >= 359.5;
      rawPts = dedupeConsecutiveVec3(
        evaluateCompositionCurveSpecPoints(curveSpec, {
          maxChordErrorMm: 0.15,
          minSegments: Math.max(48, curveSamples),
          maxSegments: 256,
          excludeClosingDuplicate: closed,
        }),
        0.02
      );
    }

    if (rawPts.length < 2) continue;

    // Curve specs were already shifted by `origin`, so only shift linear primitives here
    const shiftedPts =
      !curveSpec && origin
        ? rawPts.map((pt) =>
            clampVec3({
              x: pt.x - origin.x,
              y: pt.y - origin.y,
              z: pt.z - origin.z,
            })
          )
        : rawPts;

    let lengthMm = 0;
    for (let i = 1; i < shiftedPts.length; i++) {
      lengthMm += dist3D(shiftedPts[i - 1], shiftedPts[i]);
    }
    if (closed && shiftedPts.length >= 3) {
      lengthMm += dist3D(shiftedPts[shiftedPts.length - 1], shiftedPts[0]);
    }

    paths.push({
      id: `path-${prim.id}`,
      sourcePrimitiveId: prim.id,
      name: prim.name || prim.kind,
      kind: prim.kind as CompositionPathItem['kind'],
      color: prim.color || '#10b981',
      tag: prim.tag || '',
      points: shiftedPts,
      curveSpec,
      closed,
      lengthMm: roundCompCoord(lengthMm),
    });
    totalPointsCount += shiftedPts.length;
    totalLengthMm += lengthMm;
  }

  const warnings: string[] = [];
  if (paths.length === 0) {
    warnings.push(
      'В композиции нет видимых линейных или криволинейных примитивов для построения путей.'
    );
  }

  return {
    paths,
    totalPointsCount,
    totalLengthMm: roundCompCoord(totalLengthMm),
    usedAnchor: Boolean(origin),
    warnings,
  };
}

export function mergeCompositions(
  base: SavedComposition,
  incoming: SavedComposition,
  offset: Vec3 = { x: 0, y: 0, z: 0 }
): SavedComposition {
  const groupIdMap = new Map<string, string>();
  const nextGroups: CompositionGroup[] = [...base.groups];

  for (const g of incoming.groups) {
    const newGid = makeCompositionId('grp');
    groupIdMap.set(g.id, newGid);
    nextGroups.push({
      ...g,
      id: newGid,
      name: `${g.name}`,
    });
  }

  const primIdMap = new Map<string, string>();
  const symGroupKeyMap = new Map<string, string>();
  for (const p of incoming.primitives) {
    primIdMap.set(p.id, makeCompositionId('prim'));
    const gKey = p.symmetryBinding?.groupKey;
    if (gKey && !symGroupKeyMap.has(gKey)) {
      symGroupKeyMap.set(gKey, makeCompositionId('sym'));
    }
  }

  const shiftedPrimitives = incoming.primitives.map((p) => {
    const shifted =
      offset.x !== 0 || offset.y !== 0 || offset.z !== 0
        ? translatePrimitive(p, offset)
        : { ...p };
    const remappedBinding: SymmetryBinding | undefined = p.symmetryBinding
      ? {
          groupKey:
            symGroupKeyMap.get(p.symmetryBinding.groupKey) ??
            makeCompositionId('sym'),
          sourceId:
            primIdMap.get(p.symmetryBinding.sourceId) ??
            p.symmetryBinding.sourceId,
          planeIds: p.symmetryBinding.planeIds.map(
            (pid) => primIdMap.get(pid) ?? pid
          ),
          appliedPlaneIds: p.symmetryBinding.appliedPlaneIds.map(
            (pid) => primIdMap.get(pid) ?? pid
          ),
        }
      : undefined;
    return {
      ...shifted,
      id: primIdMap.get(p.id) ?? makeCompositionId('prim'),
      groupId: p.groupId ? groupIdMap.get(p.groupId) ?? null : null,
      symmetryBinding: remappedBinding,
    };
  });

  return {
    ...base,
    groups: nextGroups,
    primitives: [...base.primitives, ...shiftedPrimitives],
    updatedAt: new Date().toISOString(),
  };
}

export function serializeCompositionJson(comp: SavedComposition): string {
  const payload: CompositionExportEnvelope = {
    schemaVersion: '1.0.0',
    type: 'ordolab_composition',
    exportedAt: new Date().toISOString(),
    composition: comp,
  };
  return JSON.stringify(payload, null, 2);
}

export function serializeCompositionsBundleJson(
  compositions: readonly SavedComposition[]
): string {
  const payload: CompositionExportEnvelope = {
    schemaVersion: '1.0.0',
    type: 'ordolab_composition_bundle',
    exportedAt: new Date().toISOString(),
    compositions: [...compositions],
  };
  return JSON.stringify(payload, null, 2);
}

function normalizeVec3(raw: unknown): Vec3 | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const x = Number(r.x);
  const y = Number(r.y);
  const z = Number(r.z);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    return null;
  }
  return clampVec3({ x, y, z });
}

const VALID_KINDS = new Set<CompositionPrimitiveKind>([
  'segment',
  'curve',
  'polyline',
  'circle',
  'anchor',
  'symmetry_line',
  'symmetry_plane',
  'construction_line',
  'dimension',
]);

const VALID_PLANES = new Set<CompositionPlane>(['XY', 'XZ', 'ZY']);

function normalizePrimitive(raw: unknown): CompositionPrimitive | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const kind = r.kind as CompositionPrimitiveKind;
  if (!VALID_KINDS.has(kind)) return null;
  const plane: CompositionPlane = VALID_PLANES.has(r.plane as CompositionPlane)
    ? (r.plane as CompositionPlane)
    : 'XZ';
  const points = Array.isArray(r.points)
    ? r.points.map(normalizeVec3).filter((pt): pt is Vec3 => pt !== null)
    : undefined;

  return {
    id:
      typeof r.id === 'string' && r.id.trim().length > 0
        ? r.id
        : makeCompositionId('prim'),
    kind,
    name:
      typeof r.name === 'string' && r.name.trim().length > 0
        ? r.name.trim()
        : PRIMITIVE_KIND_LABELS[kind],
    color:
      typeof r.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(r.color)
        ? r.color
        : DEFAULT_PRIMITIVE_COLORS[kind],
    tag: typeof r.tag === 'string' ? r.tag : '',
    groupId: typeof r.groupId === 'string' && r.groupId ? r.groupId : null,
    plane,
    visible: typeof r.visible === 'boolean' ? r.visible : true,
    locked: typeof r.locked === 'boolean' ? r.locked : false,
    p1: normalizeVec3(r.p1) ?? undefined,
    p2: normalizeVec3(r.p2) ?? undefined,
    c1: normalizeVec3(r.c1) ?? undefined,
    c2: normalizeVec3(r.c2) ?? undefined,
    points,
    closed: typeof r.closed === 'boolean' ? r.closed : undefined,
    position: normalizeVec3(r.position) ?? undefined,
    radiusMm:
      typeof r.radiusMm === 'number' && Number.isFinite(r.radiusMm)
        ? r.radiusMm
        : undefined,
    startAngleDeg:
      typeof r.startAngleDeg === 'number' && Number.isFinite(r.startAngleDeg)
        ? r.startAngleDeg
        : undefined,
    endAngleDeg:
      typeof r.endAngleDeg === 'number' && Number.isFinite(r.endAngleDeg)
        ? r.endAngleDeg
        : undefined,
    planeNormal: normalizeVec3(r.planeNormal) ?? undefined,
    symmetryPlaneAxis:
      r.symmetryPlaneAxis === 'XY' ||
      r.symmetryPlaneAxis === 'XZ' ||
      r.symmetryPlaneAxis === 'ZY' ||
      r.symmetryPlaneAxis === 'custom'
        ? r.symmetryPlaneAxis
        : undefined,
    sizeMm:
      typeof r.sizeMm === 'number' && Number.isFinite(r.sizeMm)
        ? r.sizeMm
        : undefined,
    dimensionKind:
      r.dimensionKind === 'length' ||
      r.dimensionKind === 'radius' ||
      r.dimensionKind === 'angle'
        ? r.dimensionKind
        : undefined,
    symmetryBinding:
      r.symmetryBinding &&
      typeof r.symmetryBinding === 'object' &&
      typeof (r.symmetryBinding as Record<string, unknown>).groupKey === 'string' &&
      typeof (r.symmetryBinding as Record<string, unknown>).sourceId === 'string' &&
      Array.isArray((r.symmetryBinding as Record<string, unknown>).planeIds) &&
      Array.isArray((r.symmetryBinding as Record<string, unknown>).appliedPlaneIds)
        ? {
            groupKey: (r.symmetryBinding as Record<string, unknown>).groupKey as string,
            sourceId: (r.symmetryBinding as Record<string, unknown>).sourceId as string,
            planeIds: ((r.symmetryBinding as Record<string, unknown>).planeIds as unknown[]).filter(
              (id): id is string => typeof id === 'string'
            ),
            appliedPlaneIds: (
              (r.symmetryBinding as Record<string, unknown>).appliedPlaneIds as unknown[]
            ).filter((id): id is string => typeof id === 'string'),
          }
        : undefined,
  };
}

function normalizeCompositionObject(raw: unknown): SavedComposition | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.primitives)) return null;

  const groups: CompositionGroup[] = Array.isArray(r.groups)
    ? r.groups
        .filter((g): g is Record<string, unknown> => Boolean(g && typeof g === 'object'))
        .map((g, idx) => ({
          id:
            typeof g.id === 'string' && g.id.trim()
              ? g.id
              : makeCompositionId(`grp${idx}`),
          name:
            typeof g.name === 'string' && g.name.trim()
              ? g.name.trim()
              : `Группа ${idx + 1}`,
          color:
            typeof g.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(g.color)
              ? g.color
              : COMPOSITION_COLORS[idx % COMPOSITION_COLORS.length],
          tag: typeof g.tag === 'string' ? g.tag : '',
          visible: typeof g.visible === 'boolean' ? g.visible : true,
          collapsed: typeof g.collapsed === 'boolean' ? g.collapsed : false,
        }))
    : [];

  const primitives = r.primitives
    .map(normalizePrimitive)
    .filter((p): p is CompositionPrimitive => p !== null);

  const now = new Date().toISOString();
  const sanitizedSource = sanitizeSourceInfo(r.source);
  const section =
    typeof r.section === 'string' && r.section.trim()
      ? r.section.trim().slice(0, 80)
      : undefined;
  const differentiatingFeature =
    typeof r.differentiatingFeature === 'string' && r.differentiatingFeature.trim()
      ? r.differentiatingFeature.trim().slice(0, 240)
      : undefined;
  const author =
    typeof r.author === 'string' && r.author.trim()
      ? r.author.trim().slice(0, 120)
      : undefined;
  return {
    id:
      typeof r.id === 'string' && r.id.trim()
        ? r.id
        : makeCompositionId('comp'),
    name:
      typeof r.name === 'string' && r.name.trim()
        ? r.name.trim()
        : 'Импортированная композиция',
    description:
      typeof r.description === 'string' && r.description.trim()
        ? r.description.trim()
        : undefined,
    ...(section ? { section } : {}),
    ...(differentiatingFeature ? { differentiatingFeature } : {}),
    ...(author ? { author } : {}),
    ...(sanitizedSource ? { source: sanitizedSource } : {}),
    tag: typeof r.tag === 'string' ? r.tag : '',
    color:
      typeof r.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(r.color)
        ? r.color
        : '#f59e0b',
    partMm:
      typeof r.partMm === 'number' && Number.isFinite(r.partMm) && r.partMm > 0
        ? r.partMm
        : 10,
    moduleParts: r.moduleParts === 18 ? 18 : 12,
    primitives,
    groups,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : now,
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : now,
  };
}

export function parseCompositionJson(rawText: string): {
  compositions: SavedComposition[];
  error?: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      compositions: [],
      error: 'Некорректный синтаксис JSON. Проверьте формат файла.',
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      compositions: [],
      error: 'JSON должен содержать объект композиции или пакет композиций.',
    };
  }

  const obj = parsed as Record<string, unknown>;
  const results: SavedComposition[] = [];

  if (Array.isArray(obj.compositions)) {
    for (const item of obj.compositions) {
      const c = normalizeCompositionObject(item);
      if (c) results.push(c);
    }
  } else if (obj.composition) {
    const c = normalizeCompositionObject(obj.composition);
    if (c) results.push(c);
  } else if (Array.isArray(obj.primitives)) {
    const c = normalizeCompositionObject(obj);
    if (c) results.push(c);
  } else if (Array.isArray(parsed)) {
    for (const item of parsed) {
      const c = normalizeCompositionObject(item);
      if (c) results.push(c);
    }
  }

  if (results.length === 0) {
    return {
      compositions: [],
      error:
        'Не найдено валидных композиций (ожидается поле primitives или compositions).',
    };
  }

  return { compositions: results };
}

export const DEFAULT_COMPOSITION_TEMPLATES: SavedComposition[] = [
  {
    id: 'comp-tpl-portal-u',
    name: 'П-образная траектория с возвратом (3D)',
    description:
      'Пространственная траектория наличника с уходом к стене (XZ) и подъёмом по порталу (XY), точкой привязки, плоскостью симметрии и размерами.',
    tag: 'траектория',
    color: '#0ea5e9',
    partMm: 10,
    moduleParts: 12,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    groups: [
      {
        id: 'grp-portal-frame',
        name: 'Контур протяжки',
        color: '#0ea5e9',
        tag: 'контур',
        visible: true,
      },
      {
        id: 'grp-portal-guides',
        name: 'Построения и размеры',
        color: '#ec4899',
        tag: 'разметка',
        visible: true,
      },
    ],
    primitives: [
      {
        id: 'p-u-1',
        kind: 'segment',
        name: 'Левый отвод XZ',
        color: '#0ea5e9',
        tag: 'отвод',
        groupId: 'grp-portal-frame',
        plane: 'XZ',
        visible: true,
        locked: false,
        p1: { x: -240, y: 0, z: 0 },
        p2: { x: -240, y: 0, z: 160 },
      },
      {
        id: 'p-u-2',
        kind: 'segment',
        name: 'Фронтальный пролёт',
        color: '#0ea5e9',
        tag: 'карниз',
        groupId: 'grp-portal-frame',
        plane: 'XZ',
        visible: true,
        locked: false,
        p1: { x: -240, y: 0, z: 160 },
        p2: { x: 240, y: 0, z: 160 },
      },
      {
        id: 'p-u-3',
        kind: 'segment',
        name: 'Правый отвод XZ',
        color: '#0ea5e9',
        tag: 'отвод',
        groupId: 'grp-portal-frame',
        plane: 'XZ',
        visible: true,
        locked: false,
        p1: { x: 240, y: 0, z: 160 },
        p2: { x: 240, y: 0, z: 0 },
      },
      {
        id: 'p-u-anchor',
        kind: 'anchor',
        name: 'Точка начала пути',
        color: '#ef4444',
        tag: 'привязка',
        groupId: 'grp-portal-guides',
        plane: 'XZ',
        visible: true,
        locked: false,
        position: { x: -240, y: 0, z: 0 },
      },
      {
        id: 'p-u-sym-plane',
        kind: 'symmetry_plane',
        name: 'Плоскость симметрии YZ',
        color: '#a855f7',
        tag: 'симметрия',
        groupId: 'grp-portal-guides',
        plane: 'XZ',
        visible: true,
        locked: false,
        position: { x: 0, y: 0, z: 80 },
        symmetryPlaneAxis: 'ZY',
        planeNormal: { x: 1, y: 0, z: 0 },
        sizeMm: 240,
      },
      {
        id: 'p-u-dim-span',
        kind: 'dimension',
        name: 'Ширина пролёта',
        color: '#14b8a6',
        tag: 'размер',
        groupId: 'grp-portal-guides',
        plane: 'XZ',
        visible: true,
        locked: false,
        dimensionKind: 'length',
        points: [
          { x: -240, y: 0, z: 160 },
          { x: 240, y: 0, z: 160 },
        ],
      },
    ],
  },
  {
    id: 'comp-tpl-curved-arch',
    name: 'Криволинейный перелом с дугой (3D)',
    description:
      'Плавный переход траектории протяжки по кривой Безье с подъёмом по Y, вспомогательной линией и размерными обозначениями.',
    tag: 'кривая',
    color: '#f59e0b',
    partMm: 10,
    moduleParts: 12,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    groups: [
      {
        id: 'grp-curve-path',
        name: 'Плавный путь протяжки',
        color: '#f59e0b',
        tag: 'траектория',
        visible: true,
      },
    ],
    primitives: [
      {
        id: 'p-c-1',
        kind: 'segment',
        name: 'Входной участок Z',
        color: '#f59e0b',
        tag: 'старт',
        groupId: 'grp-curve-path',
        plane: 'XZ',
        visible: true,
        locked: false,
        p1: { x: 0, y: 0, z: 0 },
        p2: { x: 0, y: 0, z: 120 },
      },
      {
        id: 'p-c-2',
        kind: 'curve',
        name: 'Плавный поворот 90°',
        color: '#f59e0b',
        tag: 'кривая',
        groupId: 'grp-curve-path',
        plane: 'XZ',
        visible: true,
        locked: false,
        p1: { x: 0, y: 0, z: 120 },
        c1: { x: 0, y: 0, z: 220 },
        p2: { x: 100, y: 0, z: 220 },
      },
      {
        id: 'p-c-3',
        kind: 'segment',
        name: 'Подъём вверх (XY)',
        color: '#10b981',
        tag: 'подъём',
        groupId: 'grp-curve-path',
        plane: 'XY',
        visible: true,
        locked: false,
        p1: { x: 100, y: 0, z: 220 },
        p2: { x: 240, y: 120, z: 220 },
      },
      {
        id: 'p-c-anchor',
        kind: 'anchor',
        name: 'Точка привязки',
        color: '#ef4444',
        tag: 'привязка',
        groupId: null,
        plane: 'XZ',
        visible: true,
        locked: false,
        position: { x: 0, y: 0, z: 0 },
      },
      {
        id: 'p-c-guide',
        kind: 'construction_line',
        name: 'Вспомогательная ось',
        color: '#64748b',
        tag: 'построение',
        groupId: null,
        plane: 'XZ',
        visible: true,
        locked: false,
        p1: { x: 0, y: 0, z: 220 },
        p2: { x: 240, y: 0, z: 220 },
      },
      {
        id: 'p-c-sym',
        kind: 'symmetry_line',
        name: 'Ось симметрии X=120',
        color: '#ec4899',
        tag: 'симметрия',
        groupId: null,
        plane: 'XZ',
        visible: true,
        locked: false,
        p1: { x: 120, y: 0, z: -40 },
        p2: { x: 120, y: 0, z: 280 },
      },
    ],
  },
];
