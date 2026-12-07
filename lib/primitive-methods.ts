import {
  Shape,
  type GeometryPrimitive,
  type Point2D,
} from './cad-engine';
import {
  sanitizeSourceInfo,
  type ElementSourceInfo,
  type ParamExpr,
  type PartCall,
} from './parts-library';

export type MethodStatus = 'ready' | 'incomplete_source';

export interface MethodParamSpec {
  key: string;
  label: string;
  type: 'number' | 'boolean';
  min: number;
  max: number;
  step: number;
  defaultValue: number | boolean;
  unitKind: 'ratio' | 'part' | 'deg' | 'flag';
  description: string;
}

export interface MethodDependentSpec {
  key: string;
  label: string;
  formula: string;
}

export interface DeclarativeMethodStep {
  op:
    | 'point_start'
    | 'point_end'
    | 'midpoint'
    | 'point_normal'
    | 'point_offset'
    | 'point_along'
    | 'point_polar'
    | 'project_point'
    | 'intersect_lines'
    | 'intersect_line_circle'
    | 'intersect_circles'
    | 'set_var'
    | 'measure_dist'
    | 'require'
    | 'aux_line'
    | 'aux_circle'
    | 'emit_line'
    | 'emit_chord_arc'
    | 'emit_quart_arc'
    | 'emit_relo_arc'
    | 'emit_center_arc';
  id?: string;
  var?: string;
  value?: number | string | boolean;
  from?: string;
  to?: string;
  a?: string;
  b?: string;
  a1?: string;
  a2?: string;
  b1?: string;
  b2?: string;
  point?: string;
  lineA?: string;
  lineB?: string;
  center?: string;
  c1?: string;
  c2?: string;
  ref?: string;
  t?: number | string;
  dist?: number | string;
  beyond?: boolean | string;
  angleDeg?: number | string;
  radius?: number | string;
  r1?: number | string;
  r2?: number | string;
  select?: 'along' | 'against' | 'near_A' | 'near_B' | 'near_ref' | 'far_ref' | 'left' | 'right';
  direction?: 'ccw' | 'cw' | 'minor' | 'major' | boolean | string;
  offset?: number | string;
  dx?: number | string;
  dy?: number | string;
  sagitta?: number | string;
  left?: boolean | string | number;
  cmp?: '>' | '>=' | '<' | '<=' | '==' | '!=';
  right?: number | string;
  reason?: string;
  kind?: 'center' | 'knot' | 'aux' | 'radius' | 'chord' | 'tangent' | 'construction';
  label?: string;
  description?: string;
}

export interface AuxiliaryPoint {
  label: string;
  point: Point2D;
  kind: 'center' | 'knot' | 'aux';
}

export interface AuxiliaryLine {
  from: Point2D;
  to: Point2D;
  kind: 'radius' | 'chord' | 'tangent' | 'construction';
  label?: string;
}

export interface AuxiliaryCircle {
  center: Point2D;
  radius: number;
  kind: 'construction';
}

export interface GeometryInspectorData {
  knots: Point2D[];
  centers: Array<{ label: string; point: Point2D; radius?: number }>;
  semiAxes: Array<{ label: string; rx: number; ry: number }>;
  segmentLengthsMm: number[];
  anglesDeg: number[];
  junctionAnglesDeg: number[];
  computedValues: Record<string, number | string>;
}

export interface ParametricExportResult {
  args: string[];
  parts: PartCall[];
  constructionDescription: string;
}

export interface EvaluatedConstruction {
  valid: boolean;
  reason?: string;
  primitives: GeometryPrimitive[];
  auxPoints: AuxiliaryPoint[];
  auxLines: AuxiliaryLine[];
  auxCircles: AuxiliaryCircle[];
  inspector: GeometryInspectorData;
  exportToPartCalls: (
    mode: 'proportional' | 'modular',
    partMm: number
  ) => ParametricExportResult;
}

export interface ConstructionMethodSpec {
  id: string;
  version: string;
  name: string;
  differentiatingFeature: string;
  geometricPrinciple: string;
  semanticTermId?: string;
  inputParams: MethodParamSpec[];
  dependentQuantities: MethodDependentSpec[];
  declarativeOps: string[];
  declarativeSteps?: DeclarativeMethodStep[];
  admissibilityRules: string[];
  source?: ElementSourceInfo;
  status: MethodStatus;
  missingConditions?: string[];
  documentedDimensions?: Array<{ label: string; value: string }>;
  handlerId?: string;
}

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

function normalizeDeg(deg: number): number {
  let d = deg % 360;
  if (d < 0) d += 360;
  return d;
}

function normVec(x: number, y: number): Point2D {
  const len = Math.hypot(x, y);
  if (len < 1e-9) return { x: 1, y: 0 };
  return { x: x / len, y: y / len };
}

function roundNum(val: number, decimals = 6): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

export function scaleExpr(argName: string, ratio: number): ParamExpr {
  const r = roundNum(ratio, 5);
  if (Math.abs(r) < 1e-7) return 0;
  if (Math.abs(r - 1) < 1e-7) return argName;
  return [argName, '*', r];
}

function buildProportionalStepParams(
  stepDx: number,
  stepDyDown: number,
  totalDx: number,
  totalDyDown: number,
  mode: 'proportional' | 'modular',
  partMm: number
): {
  argsList: string[];
  widthExpr: ParamExpr;
  heightExpr: ParamExpr;
  lengthScaleExpr: (valMm: number) => ParamExpr;
} {
  const safePart = Math.max(0.01, partMm);
  if (mode === 'modular') {
    return {
      argsList: ['part'],
      widthExpr: scaleExpr('part', stepDx / safePart),
      heightExpr: scaleExpr('part', stepDyDown / safePart),
      lengthScaleExpr: (valMm: number) => scaleExpr('part', valMm / safePart),
    };
  }

  const hasW = Math.abs(totalDx) > 1e-3;
  const hasH = Math.abs(totalDyDown) > 1e-3;

  if (hasW && hasH) {
    return {
      argsList: ['width', 'height'],
      widthExpr: scaleExpr('width', stepDx / totalDx),
      heightExpr: scaleExpr('height', stepDyDown / totalDyDown),
      lengthScaleExpr: (valMm: number) => scaleExpr('height', valMm / totalDyDown),
    };
  }
  if (hasH) {
    return {
      argsList: ['height'],
      widthExpr: scaleExpr('height', stepDx / totalDyDown),
      heightExpr: scaleExpr('height', stepDyDown / totalDyDown),
      lengthScaleExpr: (valMm: number) => scaleExpr('height', valMm / totalDyDown),
    };
  }
  if (hasW) {
    return {
      argsList: ['width'],
      widthExpr: scaleExpr('width', stepDx / totalDx),
      heightExpr: scaleExpr('width', stepDyDown / totalDx),
      lengthScaleExpr: (valMm: number) => scaleExpr('width', valMm / totalDx),
    };
  }

  return {
    argsList: ['part'],
    widthExpr: scaleExpr('part', stepDx / safePart),
    heightExpr: scaleExpr('part', stepDyDown / safePart),
    lengthScaleExpr: (valMm: number) => scaleExpr('part', valMm / safePart),
  };
}

interface CircleArcSolved {
  center: Point2D;
  radius: number;
  sagitta: number;
  left: boolean;
  startTangent: Point2D;
  endTangent: Point2D;
  sweepDeg: number;
  arcLengthMm: number;
}

function solveCircleArcFromChordCenter(
  p0: Point2D,
  p1: Point2D,
  center: Point2D,
  radius: number,
  isMinorPreferred = true
): CircleArcSolved | null {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-5 || radius < chord * 0.499 || radius > chord * 60) {
    return null;
  }

  const v0 = { x: p0.x - center.x, y: p0.y - center.y };
  const v1 = { x: p1.x - center.x, y: p1.y - center.y };
  const r0 = Math.hypot(v0.x, v0.y);
  const r1 = Math.hypot(v1.x, v1.y);
  if (Math.abs(r0 - radius) > 1e-2 || Math.abs(r1 - radius) > 1e-2) {
    return null;
  }

  const cross = v0.x * v1.y - v0.y * v1.x;
  // Unit bisector toward minor arc midpoint
  const sum = { x: v0.x + v1.x, y: v0.y + v1.y };
  const sumLen = Math.hypot(sum.x, sum.y);
  const mid = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
  const nChord = { x: -dy / chord, y: dx / chord };

  let arcMidDir: Point2D;
  if (sumLen < 1e-6) {
    // Exact semicircle
    arcMidDir = cross >= 0 ? { x: -nChord.x, y: -nChord.y } : nChord;
  } else {
    arcMidDir = isMinorPreferred
      ? { x: sum.x / sumLen, y: sum.y / sumLen }
      : { x: -sum.x / sumLen, y: -sum.y / sumLen };
  }

  const arcMid = {
    x: center.x + radius * arcMidDir.x,
    y: center.y + radius * arcMidDir.y,
  };
  const signedSag = (arcMid.x - mid.x) * nChord.x + (arcMid.y - mid.y) * nChord.y;
  const sagitta = Math.abs(signedSag);
  const left = signedSag >= 0;

  // For left=true (apex on +nChord), travel from p0 to p1 goes CW in CAD (+Y up)
  const ccw = !left;
  const startTangent = ccw
    ? normVec(-v0.y, v0.x)
    : normVec(v0.y, -v0.x);
  const endTangent = ccw
    ? normVec(-v1.y, v1.x)
    : normVec(v1.y, -v1.x);

  const cosHalf = Math.min(1, Math.max(-1, (chord / 2) / radius));
  const halfAngle = Math.acos(cosHalf);
  const sweepRad =
    sagitta > chord / 2 ? 2 * (Math.PI - halfAngle) : 2 * halfAngle;

  return {
    center,
    radius,
    sagitta,
    left,
    startTangent,
    endTangent,
    sweepDeg: sweepRad * RAD_TO_DEG,
    arcLengthMm: radius * sweepRad,
  };
}

/**
 * Unique circle through p0 and p1 with unit tangent `tEnd` at p1 (direction p0 -> p1).
 */
function circleFromEndTangent(
  p0: Point2D,
  p1: Point2D,
  tEnd: Point2D
): CircleArcSolved | null {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-4) return null;

  const dDotT = dx * tEnd.x + dy * tEnd.y;
  if (dDotT <= 0.04 * chord) return null; // Reject major/backward arcs

  const nx = -tEnd.y;
  const ny = tEnd.x;
  const dDotN = dx * nx + dy * ny;
  if (Math.abs(dDotN) < 1e-4 * chord) return null;

  const t = -(chord * chord) / (2 * dDotN);
  const radius = Math.abs(t);
  if (radius < chord * 0.5 || radius > chord * 35) return null;

  const center = { x: p1.x + t * nx, y: p1.y + t * ny };
  return solveCircleArcFromChordCenter(p0, p1, center, radius, true);
}

/**
 * Unique circle through p0 and p1 with unit tangent `tStart` at p0 (direction p0 -> p1).
 */
function circleFromStartTangent(
  p0: Point2D,
  p1: Point2D,
  tStart: Point2D
): CircleArcSolved | null {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-4) return null;

  const dDotT = dx * tStart.x + dy * tStart.y;
  if (dDotT <= 0.04 * chord) return null;

  const nx = -tStart.y;
  const ny = tStart.x;
  const dDotN = dx * nx + dy * ny;
  if (Math.abs(dDotN) < 1e-4 * chord) return null;

  const t = (chord * chord) / (2 * dDotN);
  const radius = Math.abs(t);
  if (radius < chord * 0.5 || radius > chord * 35) return null;

  const center = { x: p0.x + t * nx, y: p0.y + t * ny };
  return solveCircleArcFromChordCenter(p0, p1, center, radius, true);
}

function getArcPrimitiveLengthAndAngles(prim: GeometryPrimitive): {
  lengthMm: number;
  sweepDeg: number;
} {
  if (prim.kind === 'line') {
    return {
      lengthMm: Math.hypot(prim.end.x - prim.start.x, prim.end.y - prim.start.y),
      sweepDeg: 0,
    };
  }
  if (prim.kind === 'arc' && prim.radius !== undefined) {
    const a1 = prim.startAngleDeg ?? 0;
    const a2 = prim.endAngleDeg ?? 90;
    let span = (a2 - a1 + 360) % 360;
    if (span < 1e-5) span = 360;
    return {
      lengthMm: prim.radius * span * DEG_TO_RAD,
      sweepDeg: span,
    };
  }
  if (prim.kind === 'ellipse' && prim.rx !== undefined && prim.ry !== undefined) {
    const a1 = (prim.startAngleDeg ?? 0) * DEG_TO_RAD;
    const a2 = (prim.endAngleDeg ?? 90) * DEG_TO_RAD;
    let span = (a2 - a1 + Math.PI * 2) % (Math.PI * 2);
    if (span < 1e-5) span = Math.PI * 2;
    const h = ((prim.rx - prim.ry) / (prim.rx + prim.ry)) ** 2;
    const approxCirc =
      Math.PI *
      (prim.rx + prim.ry) *
      (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
    return {
      lengthMm: approxCirc * (span / (Math.PI * 2)),
      sweepDeg: span * RAD_TO_DEG,
    };
  }
  return {
    lengthMm: Math.hypot(prim.end.x - prim.start.x, prim.end.y - prim.start.y),
    sweepDeg: 0,
  };
}

function computePrimitiveTangentAtStart(prim: GeometryPrimitive): Point2D {
  if (prim.kind === 'line') {
    return normVec(prim.end.x - prim.start.x, prim.end.y - prim.start.y);
  }
  if (prim.center) {
    const vx = prim.start.x - prim.center.x;
    const vy = prim.start.y - prim.center.y;
    const cross =
      vx * (prim.end.y - prim.center.y) - vy * (prim.end.x - prim.center.x);
    return cross >= 0 ? normVec(-vy, vx) : normVec(vy, -vx);
  }
  return normVec(prim.end.x - prim.start.x, prim.end.y - prim.start.y);
}

function computePrimitiveTangentAtEnd(prim: GeometryPrimitive): Point2D {
  if (prim.kind === 'line') {
    return normVec(prim.end.x - prim.start.x, prim.end.y - prim.start.y);
  }
  if (prim.center) {
    const vsx = prim.start.x - prim.center.x;
    const vsy = prim.start.y - prim.center.y;
    const vex = prim.end.x - prim.center.x;
    const vey = prim.end.y - prim.center.y;
    const cross = vsx * vey - vsy * vex;
    return cross >= 0 ? normVec(-vey, vex) : normVec(vey, -vex);
  }
  return normVec(prim.end.x - prim.start.x, prim.end.y - prim.start.y);
}

function computeJunctionAngles(primitives: GeometryPrimitive[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < primitives.length - 1; i++) {
    const tOut = computePrimitiveTangentAtEnd(primitives[i]);
    const tIn = computePrimitiveTangentAtStart(primitives[i + 1]);
    const dot = Math.min(1, Math.max(-1, tOut.x * tIn.x + tOut.y * tIn.y));
    out.push(roundNum(Math.acos(dot) * RAD_TO_DEG, 2));
  }
  return out;
}

function invalidEvaluation(reason: string): EvaluatedConstruction {
  return {
    valid: false,
    reason,
    primitives: [],
    auxPoints: [],
    auxLines: [],
    auxCircles: [],
    inspector: {
      knots: [],
      centers: [],
      semiAxes: [],
      segmentLengthsMm: [],
      anglesDeg: [],
      junctionAnglesDeg: [],
      computedValues: {},
    },
    exportToPartCalls: () => ({
      args: ['part'],
      parts: [],
      constructionDescription: reason,
    }),
  };
}

type MethodEvaluator = (
  start: Point2D,
  end: Point2D,
  params: Record<string, number | boolean>
) => EvaluatedConstruction;

const METHOD_EVALUATOR_REGISTRY: Record<string, MethodEvaluator> = {
  line_segment: (start, end) => {
    const dx = end.x - start.x;
    const dyDown = start.y - end.y;
    const len = Math.hypot(dx, dyDown);
    if (len < 1e-4) {
      return invalidEvaluation('Начальная и конечная точки совпадают');
    }
    const shape = new Shape(start.x, start.y);
    const prim = shape.line(dx, dyDown);
    return {
      valid: true,
      primitives: [prim],
      auxPoints: [
        { label: 'A', point: start, kind: 'knot' },
        { label: 'B', point: end, kind: 'knot' },
      ],
      auxLines: [],
      auxCircles: [],
      inspector: {
        knots: [start, end],
        centers: [],
        semiAxes: [],
        segmentLengthsMm: [roundNum(len, 3)],
        anglesDeg: [roundNum(Math.atan2(end.y - start.y, dx) * RAD_TO_DEG, 2)],
        junctionAnglesDeg: [],
        computedValues: {
          chordMm: roundNum(len, 3),
          deltaXMm: roundNum(dx, 3),
          deltaYMm: roundNum(dyDown, 3),
        },
      },
      exportToPartCalls: (mode, partMm) => {
        const s = buildProportionalStepParams(dx, dyDown, dx, dyDown, mode, partMm);
        return {
          args: s.argsList,
          parts: [
            {
              name: 'line',
              args: { width: s.widthExpr, height: s.heightExpr },
            },
          ],
          constructionDescription: `Прямой отрезок (${roundNum(dx / partMm, 2)}п × ${roundNum(dyDown / partMm, 2)}п)`,
        };
      },
    };
  },

  circle_arc_one_center: (start, end, params) => {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dyDown = start.y - end.y;
    const chord = Math.hypot(dx, dy);
    if (chord < 1e-4) {
      return invalidEvaluation('Хорда между граничными точками вырождена');
    }
    const sagittaRatio = Number(params.sagittaRatio ?? 0.25);
    const left = Boolean(params.left ?? true);
    if (!Number.isFinite(sagittaRatio) || Math.abs(sagittaRatio) < 0.015 || Math.abs(sagittaRatio) > 1.15) {
      return invalidEvaluation('Отношение стрелы прогиба к хорде должно быть в диапазоне [0.015, 1.15]');
    }

    const s = Math.abs(sagittaRatio) * chord;
    const effectiveLeft = sagittaRatio < 0 ? !left : left;
    const shape = new Shape(start.x, start.y);
    const prim = shape.chordArc(dx, dyDown, s, effectiveLeft);
    if (prim.kind !== 'arc' || !prim.center || prim.radius === undefined) {
      return invalidEvaluation('Не удалось построить дугу окружности');
    }

    const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    const nx = -dy / chord;
    const ny = dx / chord;
    const apexSign = effectiveLeft ? 1 : -1;
    const apex = { x: mid.x + apexSign * s * nx, y: mid.y + apexSign * s * ny };
    const { lengthMm, sweepDeg } = getArcPrimitiveLengthAndAngles(prim);

    return {
      valid: true,
      primitives: [prim],
      auxPoints: [
        { label: 'A', point: start, kind: 'knot' },
        { label: 'B', point: end, kind: 'knot' },
        { label: 'O', point: prim.center, kind: 'center' },
        { label: 'M', point: apex, kind: 'aux' },
      ],
      auxLines: [
        { from: start, to: end, kind: 'chord', label: 'Хорда' },
        { from: prim.center, to: start, kind: 'radius', label: 'R' },
        { from: prim.center, to: end, kind: 'radius', label: 'R' },
        { from: mid, to: apex, kind: 'construction', label: 'f' },
      ],
      auxCircles: [{ center: prim.center, radius: prim.radius, kind: 'construction' }],
      inspector: {
        knots: [start, end],
        centers: [{ label: 'O', point: prim.center, radius: roundNum(prim.radius, 3) }],
        semiAxes: [],
        segmentLengthsMm: [roundNum(lengthMm, 3)],
        anglesDeg: [roundNum(sweepDeg, 2)],
        junctionAnglesDeg: [],
        computedValues: {
          chordMm: roundNum(chord, 3),
          sagittaMm: roundNum(s, 3),
          radiusMm: roundNum(prim.radius, 3),
          centralAngleDeg: roundNum(sweepDeg, 2),
        },
      },
      exportToPartCalls: (mode, partMm) => {
        const sc = buildProportionalStepParams(dx, dyDown, dx, dyDown, mode, partMm);
        return {
          args: sc.argsList,
          parts: [
            {
              name: 'chord_arc',
              args: {
                width: sc.widthExpr,
                height: sc.heightExpr,
                sagitta: sc.lengthScaleExpr(s),
                left: effectiveLeft,
              },
            },
          ],
          constructionDescription: `Дуга окружности 1 центром (R = ${roundNum(prim.radius! / partMm, 2)}п, стрела = ${roundNum(s / partMm, 2)}п)`,
        };
      },
    };
  },

  quart_circle_arc: (start, end, params) => {
    const dx = end.x - start.x;
    const dyDown = start.y - end.y;
    const rx = Math.abs(dx);
    const ry = Math.abs(dyDown);
    if (rx < 1e-4 || ry < 1e-4) {
      return invalidEvaluation('Четверть окружности требует ненулевых смещений по X и Y');
    }
    const aspectRelDiff = Math.abs(rx - ry) / Math.max(rx, ry);
    if (aspectRelDiff > 0.04) {
      return invalidEvaluation('Граничные точки не образуют квадрат (|ΔX| ≠ |ΔY| для четверти окружности)');
    }
    const left = Boolean(params.left ?? true);
    const quarter = dx >= 0 ? (left ? 1 : 3) : left ? 4 : 2;
    const shape = new Shape(start.x, start.y);
    const prim = shape.quartArc(dx, dyDown, quarter, left);
    if (!prim.center) {
      return invalidEvaluation('Не удалось построить четверть окружности');
    }
    const r = (rx + ry) / 2;
    const { lengthMm, sweepDeg } = getArcPrimitiveLengthAndAngles(prim);
    return {
      valid: true,
      primitives: [prim],
      auxPoints: [
        { label: 'A', point: start, kind: 'knot' },
        { label: 'B', point: end, kind: 'knot' },
        { label: 'O', point: prim.center, kind: 'center' },
      ],
      auxLines: [
        { from: prim.center, to: start, kind: 'radius', label: 'R' },
        { from: prim.center, to: end, kind: 'radius', label: 'R' },
      ],
      auxCircles: [{ center: prim.center, radius: r, kind: 'construction' }],
      inspector: {
        knots: [start, end],
        centers: [{ label: 'O', point: prim.center, radius: roundNum(r, 3) }],
        semiAxes: [],
        segmentLengthsMm: [roundNum(lengthMm, 3)],
        anglesDeg: [roundNum(sweepDeg, 2)],
        junctionAnglesDeg: [],
        computedValues: {
          radiusMm: roundNum(r, 3),
          quarter,
        },
      },
      exportToPartCalls: (mode, partMm) => {
        const sc = buildProportionalStepParams(dx, dyDown, dx, dyDown, mode, partMm);
        return {
          args: sc.argsList,
          parts: [
            {
              name: 'quart_arc',
              args: {
                width: sc.widthExpr,
                height: sc.heightExpr,
                quarter,
                left,
              },
            },
          ],
          constructionDescription: `Четверть окружности (четверть ${quarter}, R = ${roundNum(r / partMm, 2)}п)`,
        };
      },
    };
  },

  quart_ellipse_arc: (start, end, params) => {
    const dx = end.x - start.x;
    const dyDown = start.y - end.y;
    const rx = Math.abs(dx);
    const ry = Math.abs(dyDown);
    if (rx < 1e-4 || ry < 1e-4) {
      return invalidEvaluation('Четверть эллипса требует ненулевых полуосей |ΔX| и |ΔY|');
    }
    const left = Boolean(params.left ?? true);
    const quarter = dx >= 0 ? (left ? 1 : 3) : left ? 4 : 2;
    const shape = new Shape(start.x, start.y);
    const prim = shape.quartArc(dx, dyDown, quarter, left);
    if (!prim.center) {
      return invalidEvaluation('Ошибка построения четверти эллипса');
    }
    const { lengthMm, sweepDeg } = getArcPrimitiveLengthAndAngles(prim);
    return {
      valid: true,
      primitives: [prim],
      auxPoints: [
        { label: 'A', point: start, kind: 'knot' },
        { label: 'B', point: end, kind: 'knot' },
        { label: 'O', point: prim.center, kind: 'center' },
      ],
      auxLines: [
        { from: prim.center, to: start, kind: 'radius', label: 'a/b' },
        { from: prim.center, to: end, kind: 'radius', label: 'a/b' },
      ],
      auxCircles: [],
      inspector: {
        knots: [start, end],
        centers: [{ label: 'O', point: prim.center }],
        semiAxes: [{ label: 'Эллипс', rx: roundNum(rx, 3), ry: roundNum(ry, 3) }],
        segmentLengthsMm: [roundNum(lengthMm, 3)],
        anglesDeg: [roundNum(sweepDeg, 2)],
        junctionAnglesDeg: [],
        computedValues: {
          rxMm: roundNum(rx, 3),
          ryMm: roundNum(ry, 3),
          quarter,
        },
      },
      exportToPartCalls: (mode, partMm) => {
        const sc = buildProportionalStepParams(dx, dyDown, dx, dyDown, mode, partMm);
        return {
          args: sc.argsList,
          parts: [
            {
              name: 'quart_arc',
              args: {
                width: sc.widthExpr,
                height: sc.heightExpr,
                quarter,
                left,
              },
            },
          ],
          constructionDescription: `Четверть эллипса (Rx = ${roundNum(rx / partMm, 2)}п, Ry = ${roundNum(ry / partMm, 2)}п)`,
        };
      },
    };
  },

  relo_arc_60: (start, end, params) => {
    const dx = end.x - start.x;
    const dyDown = start.y - end.y;
    const chord = Math.hypot(dx, dyDown);
    if (chord < 1e-4) {
      return invalidEvaluation('Хорда между граничными точками вырождена');
    }
    const left = Boolean(params.left ?? true);
    const shape = new Shape(start.x, start.y);
    const prim = shape.specArc(dx, dyDown, left);
    if (!prim.center || prim.radius === undefined) {
      return invalidEvaluation('Не удалось построить дугу Рело');
    }
    const { lengthMm } = getArcPrimitiveLengthAndAngles(prim);
    return {
      valid: true,
      primitives: [prim],
      auxPoints: [
        { label: 'A', point: start, kind: 'knot' },
        { label: 'B', point: end, kind: 'knot' },
        { label: 'O', point: prim.center, kind: 'center' },
      ],
      auxLines: [
        { from: start, to: end, kind: 'chord', label: 'Хорда' },
        { from: prim.center, to: start, kind: 'radius', label: 'R = AB' },
        { from: prim.center, to: end, kind: 'radius', label: 'R = AB' },
      ],
      auxCircles: [{ center: prim.center, radius: prim.radius, kind: 'construction' }],
      inspector: {
        knots: [start, end],
        centers: [{ label: 'O', point: prim.center, radius: roundNum(prim.radius, 3) }],
        semiAxes: [],
        segmentLengthsMm: [roundNum(lengthMm, 3)],
        anglesDeg: [60],
        junctionAnglesDeg: [],
        computedValues: {
          chordMm: roundNum(chord, 3),
          radiusMm: roundNum(prim.radius, 3),
          centralAngleDeg: 60,
        },
      },
      exportToPartCalls: (mode, partMm) => {
        const sc = buildProportionalStepParams(dx, dyDown, dx, dyDown, mode, partMm);
        return {
          args: sc.argsList,
          parts: [
            {
              name: 'spec_arc',
              args: {
                width: sc.widthExpr,
                height: sc.heightExpr,
                left,
              },
            },
          ],
          constructionDescription: `Дуга треугольника Рело 60° (R = ${roundNum(chord / partMm, 2)}п)`,
        };
      },
    };
  },

  val_two_quarters: (start, end, params) => {
    const dx = end.x - start.x;
    const dyDown = start.y - end.y;
    if (Math.abs(dyDown) < 1e-4) {
      return invalidEvaluation('Высота вала по Y должна быть ненулевой');
    }
    const protrusionRatio = Number(params.protrusionRatio ?? 0.5);
    const apexSplit = Number(params.apexSplit ?? 0.5);
    const bulgeRight = Boolean(params.bulgeRight ?? true);
    if (
      !Number.isFinite(protrusionRatio) ||
      protrusionRatio < 0.08 ||
      protrusionRatio > 1.5 ||
      apexSplit < 0.15 ||
      apexSplit > 0.85
    ) {
      return invalidEvaluation('Недопустимые пропорции выступа или положения вершины вала');
    }

    const totalH = Math.abs(dyDown);
    const signedProtrusion = (bulgeRight ? 1 : -1) * protrusionRatio * totalH;
    const apexX = start.x + signedProtrusion;
    const apexY = start.y - dyDown * apexSplit;
    const apex = { x: apexX, y: apexY };

    const dx1 = apex.x - start.x;
    const dy1Down = start.y - apex.y;
    const dx2 = end.x - apex.x;
    const dy2Down = apex.y - end.y;

    if (Math.abs(dx1) < 1e-4 || Math.abs(dx2) < 1e-4) {
      return invalidEvaluation('Вершина вала совпадает по X с одной из граничных точек');
    }

    const shape = new Shape(start.x, start.y);
    const q1 = dx1 >= 0 ? 1 : 2;
    const left1 = dx1 >= 0;
    const p1 = shape.quartArc(dx1, dy1Down, q1, left1);

    const q2 = dx2 <= 0 ? 4 : 3;
    const left2 = dx2 <= 0;
    const p2 = shape.quartArc(dx2, dy2Down, q2, left2);

    const l1 = getArcPrimitiveLengthAndAngles(p1);
    const l2 = getArcPrimitiveLengthAndAngles(p2);
    const junctions = computeJunctionAngles([p1, p2]);

    const centers: Array<{ label: string; point: Point2D; radius?: number }> = [];
    if (p1.center) centers.push({ label: 'O₁', point: p1.center, radius: p1.radius });
    if (p2.center) centers.push({ label: 'O₂', point: p2.center, radius: p2.radius });

    return {
      valid: true,
      primitives: [p1, p2],
      auxPoints: [
        { label: 'A', point: start, kind: 'knot' },
        { label: 'V', point: apex, kind: 'knot' },
        { label: 'B', point: end, kind: 'knot' },
        ...(p1.center ? [{ label: 'O₁', point: p1.center, kind: 'center' as const }] : []),
        ...(p2.center ? [{ label: 'O₂', point: p2.center, kind: 'center' as const }] : []),
      ],
      auxLines: [
        ...(p1.center
          ? [
              { from: p1.center, to: start, kind: 'radius' as const },
              { from: p1.center, to: apex, kind: 'radius' as const },
            ]
          : []),
        ...(p2.center
          ? [
              { from: p2.center, to: apex, kind: 'radius' as const },
              { from: p2.center, to: end, kind: 'radius' as const },
            ]
          : []),
      ],
      auxCircles: [],
      inspector: {
        knots: [start, apex, end],
        centers,
        semiAxes: [
          { label: 'Верхняя дуга', rx: roundNum(Math.abs(dx1), 3), ry: roundNum(Math.abs(dy1Down), 3) },
          { label: 'Нижняя дуга', rx: roundNum(Math.abs(dx2), 3), ry: roundNum(Math.abs(dy2Down), 3) },
        ],
        segmentLengthsMm: [roundNum(l1.lengthMm, 3), roundNum(l2.lengthMm, 3)],
        anglesDeg: [roundNum(l1.sweepDeg, 2), roundNum(l2.sweepDeg, 2)],
        junctionAnglesDeg: junctions,
        computedValues: {
          protrusionMm: roundNum(Math.abs(signedProtrusion), 3),
          apexSplit,
        },
      },
      exportToPartCalls: (mode, partMm) => {
        const s1 = buildProportionalStepParams(dx1, dy1Down, dx, dyDown, mode, partMm);
        const s2 = buildProportionalStepParams(dx2, dy2Down, dx, dyDown, mode, partMm);
        return {
          args: s1.argsList,
          parts: [
            {
              name: 'quart_arc',
              args: { width: s1.widthExpr, height: s1.heightExpr, quarter: q1, left: left1 },
            },
            {
              name: 'quart_arc',
              args: { width: s2.widthExpr, height: s2.heightExpr, quarter: q2, left: left2 },
            },
          ],
          constructionDescription: `Вал из 2 четвертных дуг (выступ ${roundNum(Math.abs(signedProtrusion) / partMm, 2)}п)`,
        };
      },
    };
  },

  ogee_two_relo_arcs: (start, end, params) => {
    const dx = end.x - start.x;
    const dyDown = start.y - end.y;
    if (Math.hypot(dx, dyDown) < 1e-4) {
      return invalidEvaluation('Хорда между граничными точками вырождена');
    }
    const splitY = Number(params.splitY ?? 0.5);
    const splitX = Number(params.splitX ?? 0.5);
    const firstLeft = Boolean(params.firstLeft ?? true);
    if (splitY < 0.15 || splitY > 0.85 || splitX < 0.15 || splitX > 0.85) {
      return invalidEvaluation('Точка перегиба должна находиться в пределах [0.15, 0.85]');
    }

    const dx1 = dx * splitX;
    const dy1Down = dyDown * splitY;
    const dx2 = dx - dx1;
    const dy2Down = dyDown - dy1Down;
    const mid = { x: start.x + dx1, y: start.y - dy1Down };

    const shape = new Shape(start.x, start.y);
    const p1 = shape.specArc(dx1, dy1Down, firstLeft);
    const p2 = shape.specArc(dx2, dy2Down, !firstLeft);

    const l1 = getArcPrimitiveLengthAndAngles(p1);
    const l2 = getArcPrimitiveLengthAndAngles(p2);
    const junctions = computeJunctionAngles([p1, p2]);

    const centers: Array<{ label: string; point: Point2D; radius?: number }> = [];
    if (p1.center) centers.push({ label: 'O₁', point: p1.center, radius: p1.radius });
    if (p2.center) centers.push({ label: 'O₂', point: p2.center, radius: p2.radius });

    return {
      valid: true,
      primitives: [p1, p2],
      auxPoints: [
        { label: 'A', point: start, kind: 'knot' },
        { label: 'K', point: mid, kind: 'knot' },
        { label: 'B', point: end, kind: 'knot' },
        ...(p1.center ? [{ label: 'O₁', point: p1.center, kind: 'center' as const }] : []),
        ...(p2.center ? [{ label: 'O₂', point: p2.center, kind: 'center' as const }] : []),
      ],
      auxLines: [
        { from: start, to: mid, kind: 'chord' },
        { from: mid, to: end, kind: 'chord' },
        ...(p1.center
          ? [
              { from: p1.center, to: start, kind: 'radius' as const },
              { from: p1.center, to: mid, kind: 'radius' as const },
            ]
          : []),
        ...(p2.center
          ? [
              { from: p2.center, to: mid, kind: 'radius' as const },
              { from: p2.center, to: end, kind: 'radius' as const },
            ]
          : []),
      ],
      auxCircles: [],
      inspector: {
        knots: [start, mid, end],
        centers,
        semiAxes: [],
        segmentLengthsMm: [roundNum(l1.lengthMm, 3), roundNum(l2.lengthMm, 3)],
        anglesDeg: [60, 60],
        junctionAnglesDeg: junctions,
        computedValues: {
          splitX,
          splitY,
          variant: firstLeft ? 'Каблучок (верх выпуклый)' : 'Гусёк (верх вогнутый)',
        },
      },
      exportToPartCalls: (mode, partMm) => {
        const s1 = buildProportionalStepParams(dx1, dy1Down, dx, dyDown, mode, partMm);
        const s2 = buildProportionalStepParams(dx2, dy2Down, dx, dyDown, mode, partMm);
        return {
          args: s1.argsList,
          parts: [
            { name: 'spec_arc', args: { width: s1.widthExpr, height: s1.heightExpr, left: firstLeft } },
            { name: 'spec_arc', args: { width: s2.widthExpr, height: s2.heightExpr, left: !firstLeft } },
          ],
          constructionDescription: `Волнообразный облом из двух дуг Рело 60°`,
        };
      },
    };
  },

  ogee_two_tangent_arcs: (start, end, params) => {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dyDown = start.y - end.y;
    const chord = Math.hypot(dx, dy);
    if (chord < 1e-4) {
      return invalidEvaluation('Хорда между граничными точками вырождена');
    }

    const u = Number(params.inflectionU ?? 0.5);
    const v = Number(params.inflectionV ?? 0);
    const tangentOffsetDeg = Number(params.tangentOffsetDeg ?? 18);

    if (u < 0.15 || u > 0.85 || Math.abs(v) > 0.6 || Math.abs(tangentOffsetDeg) > 85) {
      return invalidEvaluation('Параметры точки перегиба выходят за допустимые пределы');
    }

    const ux = dx / chord;
    const uy = dy / chord;
    const nx = -uy;
    const ny = ux;

    const mid = {
      x: start.x + u * dx + v * chord * nx,
      y: start.y + u * dy + v * chord * ny,
    };

    const chordAngle = Math.atan2(dy, dx);
    const tanAngle = chordAngle + tangentOffsetDeg * DEG_TO_RAD;
    const tMid = { x: Math.cos(tanAngle), y: Math.sin(tanAngle) };

    const arc1 = circleFromEndTangent(start, mid, tMid);
    const arc2 = circleFromStartTangent(mid, end, tMid);
    if (!arc1 || !arc2) {
      return invalidEvaluation('Невозможно сопрячь две круговые дуги с заданной касательной');
    }

    // Require opposite curvature for S-curve OR let scotia handle same-side; checking opposite bulge or mild check:
    if (arc1.left === arc2.left) {
      return invalidEvaluation('Для S-кривой (гусёк/каблучок) дуги должны иметь разный знак кривизны');
    }

    const shape = new Shape(start.x, start.y);
    const p1 = shape.chordArc(mid.x - start.x, start.y - mid.y, arc1.sagitta, arc1.left);
    const p2 = shape.chordArc(end.x - mid.x, mid.y - end.y, arc2.sagitta, arc2.left);
    const junctions = computeJunctionAngles([p1, p2]);

    return {
      valid: true,
      primitives: [p1, p2],
      auxPoints: [
        { label: 'A', point: start, kind: 'knot' },
        { label: 'K', point: mid, kind: 'knot' },
        { label: 'B', point: end, kind: 'knot' },
        { label: 'O₁', point: arc1.center, kind: 'center' },
        { label: 'O₂', point: arc2.center, kind: 'center' },
      ],
      auxLines: [
        { from: arc1.center, to: start, kind: 'radius' },
        { from: arc1.center, to: mid, kind: 'radius' },
        { from: arc2.center, to: mid, kind: 'radius' },
        { from: arc2.center, to: end, kind: 'radius' },
        {
          from: { x: mid.x - tMid.x * chord * 0.2, y: mid.y - tMid.y * chord * 0.2 },
          to: { x: mid.x + tMid.x * chord * 0.2, y: mid.y + tMid.y * chord * 0.2 },
          kind: 'tangent',
          label: 'Касательная',
        },
      ],
      auxCircles: [
        { center: arc1.center, radius: arc1.radius, kind: 'construction' },
        { center: arc2.center, radius: arc2.radius, kind: 'construction' },
      ],
      inspector: {
        knots: [start, mid, end],
        centers: [
          { label: 'O₁', point: arc1.center, radius: roundNum(arc1.radius, 3) },
          { label: 'O₂', point: arc2.center, radius: roundNum(arc2.radius, 3) },
        ],
        semiAxes: [],
        segmentLengthsMm: [roundNum(arc1.arcLengthMm, 3), roundNum(arc2.arcLengthMm, 3)],
        anglesDeg: [roundNum(arc1.sweepDeg, 2), roundNum(arc2.sweepDeg, 2)],
        junctionAnglesDeg: junctions,
        computedValues: {
          r1Mm: roundNum(arc1.radius, 3),
          r2Mm: roundNum(arc2.radius, 3),
          tangentDeg: roundNum(tanAngle * RAD_TO_DEG, 2),
        },
      },
      exportToPartCalls: (mode, partMm) => {
        const dx1 = mid.x - start.x;
        const dy1Down = start.y - mid.y;
        const dx2 = end.x - mid.x;
        const dy2Down = mid.y - end.y;
        const s1 = buildProportionalStepParams(dx1, dy1Down, dx, dyDown, mode, partMm);
        const s2 = buildProportionalStepParams(dx2, dy2Down, dx, dyDown, mode, partMm);
        return {
          args: s1.argsList,
          parts: [
            {
              name: 'chord_arc',
              args: {
                width: s1.widthExpr,
                height: s1.heightExpr,
                sagitta: s1.lengthScaleExpr(arc1.sagitta),
                left: arc1.left,
              },
            },
            {
              name: 'chord_arc',
              args: {
                width: s2.widthExpr,
                height: s2.heightExpr,
                sagitta: s2.lengthScaleExpr(arc2.sagitta),
                left: arc2.left,
              },
            },
          ],
          constructionDescription: `S-кривая из двух C¹-сопряжённых дуг окружностей`,
        };
      },
    };
  },

  scotia_two_arcs: (start, end, params) => {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dyDown = start.y - end.y;
    const chord = Math.hypot(dx, dy);
    if (chord < 1e-4) {
      return invalidEvaluation('Хорда между граничными точками вырождена');
    }

    const u = Number(params.junctionU ?? 0.3333);
    const v = Number(params.junctionV ?? -0.25);
    const tangentOffsetDeg = Number(params.tangentOffsetDeg ?? 10);

    if (u < 0.15 || u > 0.85 || Math.abs(v) < 0.03 || Math.abs(v) > 0.9 || Math.abs(tangentOffsetDeg) > 85) {
      return invalidEvaluation('Параметры C-образного сопряжения вне допустимых границ');
    }

    const ux = dx / chord;
    const uy = dy / chord;
    const nx = -uy;
    const ny = ux;

    const mid = {
      x: start.x + u * dx + v * chord * nx,
      y: start.y + u * dy + v * chord * ny,
    };

    const chordAngle = Math.atan2(dy, dx);
    const tanAngle = chordAngle + tangentOffsetDeg * DEG_TO_RAD;
    const tMid = { x: Math.cos(tanAngle), y: Math.sin(tanAngle) };

    const arc1 = circleFromEndTangent(start, mid, tMid);
    const arc2 = circleFromStartTangent(mid, end, tMid);
    if (!arc1 || !arc2) {
      return invalidEvaluation('Невозможно построить C-образное сопряжение двух дуг');
    }
    if (arc1.left !== arc2.left) {
      return invalidEvaluation('Для скоции / C-кривой обе дуги должны изгибаться в одну сторону');
    }

    const shape = new Shape(start.x, start.y);
    const p1 = shape.chordArc(mid.x - start.x, start.y - mid.y, arc1.sagitta, arc1.left);
    const p2 = shape.chordArc(end.x - mid.x, mid.y - end.y, arc2.sagitta, arc2.left);
    const junctions = computeJunctionAngles([p1, p2]);

    return {
      valid: true,
      primitives: [p1, p2],
      auxPoints: [
        { label: 'A', point: start, kind: 'knot' },
        { label: 'K', point: mid, kind: 'knot' },
        { label: 'B', point: end, kind: 'knot' },
        { label: 'O₁', point: arc1.center, kind: 'center' },
        { label: 'O₂', point: arc2.center, kind: 'center' },
      ],
      auxLines: [
        { from: arc1.center, to: start, kind: 'radius' },
        { from: arc1.center, to: mid, kind: 'radius' },
        { from: arc2.center, to: mid, kind: 'radius' },
        { from: arc2.center, to: end, kind: 'radius' },
      ],
      auxCircles: [
        { center: arc1.center, radius: arc1.radius, kind: 'construction' },
        { center: arc2.center, radius: arc2.radius, kind: 'construction' },
      ],
      inspector: {
        knots: [start, mid, end],
        centers: [
          { label: 'O₁', point: arc1.center, radius: roundNum(arc1.radius, 3) },
          { label: 'O₂', point: arc2.center, radius: roundNum(arc2.radius, 3) },
        ],
        semiAxes: [],
        segmentLengthsMm: [roundNum(arc1.arcLengthMm, 3), roundNum(arc2.arcLengthMm, 3)],
        anglesDeg: [roundNum(arc1.sweepDeg, 2), roundNum(arc2.sweepDeg, 2)],
        junctionAnglesDeg: junctions,
        computedValues: {
          r1Mm: roundNum(arc1.radius, 3),
          r2Mm: roundNum(arc2.radius, 3),
          ratioR2R1: roundNum(arc2.radius / arc1.radius, 3),
        },
      },
      exportToPartCalls: (mode, partMm) => {
        const dx1 = mid.x - start.x;
        const dy1Down = start.y - mid.y;
        const dx2 = end.x - mid.x;
        const dy2Down = mid.y - end.y;
        const s1 = buildProportionalStepParams(dx1, dy1Down, dx, dyDown, mode, partMm);
        const s2 = buildProportionalStepParams(dx2, dy2Down, dx, dyDown, mode, partMm);
        return {
          args: s1.argsList,
          parts: [
            {
              name: 'chord_arc',
              args: {
                width: s1.widthExpr,
                height: s1.heightExpr,
                sagitta: s1.lengthScaleExpr(arc1.sagitta),
                left: arc1.left,
              },
            },
            {
              name: 'chord_arc',
              args: {
                width: s2.widthExpr,
                height: s2.heightExpr,
                sagitta: s2.lengthScaleExpr(arc2.sagitta),
                left: arc2.left,
              },
            },
          ],
          constructionDescription: `C-образная кривая (скоция) из двух сопряжённых дуг окружностей`,
        };
      },
    };
  },

  three_center_compound_arc: (start, end, params) => {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dyDown = start.y - end.y;
    const chord = Math.hypot(dx, dy);
    if (chord < 1e-4) {
      return invalidEvaluation('Хорда между граничными точками вырождена');
    }

    const u1 = Number(params.u1 ?? 0.28);
    const v1 = Number(params.v1 ?? 0.22);
    const u2 = Number(params.u2 ?? 0.72);
    const v2 = Number(params.v2 ?? 0.22);
    const tangent1OffsetDeg = Number(params.tangent1OffsetDeg ?? 18);

    if (
      u1 < 0.1 ||
      u2 > 0.9 ||
      u2 - u1 < 0.14 ||
      Math.abs(v1) > 0.75 ||
      Math.abs(v2) > 0.75 ||
      Math.abs(tangent1OffsetDeg) > 80
    ) {
      return invalidEvaluation('Узлы трёхцентровой кривой выходят за допустимый диапазон');
    }

    const ux = dx / chord;
    const uy = dy / chord;
    const nx = -uy;
    const ny = ux;

    const p1 = {
      x: start.x + u1 * dx + v1 * chord * nx,
      y: start.y + u1 * dy + v1 * chord * ny,
    };
    const p2 = {
      x: start.x + u2 * dx + v2 * chord * nx,
      y: start.y + u2 * dy + v2 * chord * ny,
    };

    const chordAngle = Math.atan2(dy, dx);
    const t1Angle = chordAngle + tangent1OffsetDeg * DEG_TO_RAD;
    const t1 = { x: Math.cos(t1Angle), y: Math.sin(t1Angle) };

    const arc1 = circleFromEndTangent(start, p1, t1);
    if (!arc1) return invalidEvaluation('Первая дуга трёхцентровой конструкции вырождена');

    const arc2 = circleFromStartTangent(p1, p2, t1);
    if (!arc2) return invalidEvaluation('Вторая дуга трёхцентровой конструкции вырождена');

    const arc3 = circleFromStartTangent(p2, end, arc2.endTangent);
    if (!arc3) return invalidEvaluation('Третья дуга трёхцентровой конструкции вырождена');

    const shape = new Shape(start.x, start.y);
    const g1 = shape.chordArc(p1.x - start.x, start.y - p1.y, arc1.sagitta, arc1.left);
    const g2 = shape.chordArc(p2.x - p1.x, p1.y - p2.y, arc2.sagitta, arc2.left);
    const g3 = shape.chordArc(end.x - p2.x, p2.y - end.y, arc3.sagitta, arc3.left);
    const junctions = computeJunctionAngles([g1, g2, g3]);

    return {
      valid: true,
      primitives: [g1, g2, g3],
      auxPoints: [
        { label: 'A', point: start, kind: 'knot' },
        { label: 'K₁', point: p1, kind: 'knot' },
        { label: 'K₂', point: p2, kind: 'knot' },
        { label: 'B', point: end, kind: 'knot' },
        { label: 'O₁', point: arc1.center, kind: 'center' },
        { label: 'O₂', point: arc2.center, kind: 'center' },
        { label: 'O₃', point: arc3.center, kind: 'center' },
      ],
      auxLines: [
        { from: arc1.center, to: start, kind: 'radius' },
        { from: arc1.center, to: p1, kind: 'radius' },
        { from: arc2.center, to: p1, kind: 'radius' },
        { from: arc2.center, to: p2, kind: 'radius' },
        { from: arc3.center, to: p2, kind: 'radius' },
        { from: arc3.center, to: end, kind: 'radius' },
      ],
      auxCircles: [
        { center: arc1.center, radius: arc1.radius, kind: 'construction' },
        { center: arc2.center, radius: arc2.radius, kind: 'construction' },
        { center: arc3.center, radius: arc3.radius, kind: 'construction' },
      ],
      inspector: {
        knots: [start, p1, p2, end],
        centers: [
          { label: 'O₁', point: arc1.center, radius: roundNum(arc1.radius, 3) },
          { label: 'O₂', point: arc2.center, radius: roundNum(arc2.radius, 3) },
          { label: 'O₃', point: arc3.center, radius: roundNum(arc3.radius, 3) },
        ],
        semiAxes: [],
        segmentLengthsMm: [
          roundNum(arc1.arcLengthMm, 3),
          roundNum(arc2.arcLengthMm, 3),
          roundNum(arc3.arcLengthMm, 3),
        ],
        anglesDeg: [
          roundNum(arc1.sweepDeg, 2),
          roundNum(arc2.sweepDeg, 2),
          roundNum(arc3.sweepDeg, 2),
        ],
        junctionAnglesDeg: junctions,
        computedValues: {
          r1Mm: roundNum(arc1.radius, 3),
          r2Mm: roundNum(arc2.radius, 3),
          r3Mm: roundNum(arc3.radius, 3),
        },
      },
      exportToPartCalls: (mode, partMm) => {
        const dx1 = p1.x - start.x;
        const dy1Down = start.y - p1.y;
        const dx2 = p2.x - p1.x;
        const dy2Down = p1.y - p2.y;
        const dx3 = end.x - p2.x;
        const dy3Down = p2.y - end.y;
        const s1 = buildProportionalStepParams(dx1, dy1Down, dx, dyDown, mode, partMm);
        const s2 = buildProportionalStepParams(dx2, dy2Down, dx, dyDown, mode, partMm);
        const s3 = buildProportionalStepParams(dx3, dy3Down, dx, dyDown, mode, partMm);
        return {
          args: s1.argsList,
          parts: [
            {
              name: 'chord_arc',
              args: {
                width: s1.widthExpr,
                height: s1.heightExpr,
                sagitta: s1.lengthScaleExpr(arc1.sagitta),
                left: arc1.left,
              },
            },
            {
              name: 'chord_arc',
              args: {
                width: s2.widthExpr,
                height: s2.heightExpr,
                sagitta: s2.lengthScaleExpr(arc2.sagitta),
                left: arc2.left,
              },
            },
            {
              name: 'chord_arc',
              args: {
                width: s3.widthExpr,
                height: s3.heightExpr,
                sagitta: s3.lengthScaleExpr(arc3.sagitta),
                left: arc3.left,
              },
            },
          ],
          constructionDescription: `Составная трёхцентровая кривая (C¹-сопряжение дуг)`,
        };
      },
    };
  },
};

export function registerMethodEvaluator(id: string, fn: MethodEvaluator): void {
  METHOD_EVALUATOR_REGISTRY[id] = fn;
}

type DeclExprToken =
  | { type: 'num'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' };

function tokenizeDeclExpr(input: string): DeclExprToken[] | null {
  const tokens: DeclExprToken[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (/\d/.test(ch) || (ch === '.' && i + 1 < input.length && /\d/.test(input[i + 1]))) {
      let j = i + 1;
      while (j < input.length && /[\d.]/.test(input[j])) j++;
      const num = Number(input.slice(i, j));
      if (!Number.isFinite(num)) return null;
      tokens.push({ type: 'num', value: num });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i + 1;
      while (j < input.length && /[a-zA-Z0-9_.]/.test(input[j])) j++;
      tokens.push({ type: 'ident', value: input.slice(i, j) });
      i = j;
      continue;
    }
    return null;
  }
  return tokens;
}

function evalDeclExpr(
  expr: number | string | boolean | undefined,
  scope: Record<string, number | boolean>,
  fallback: number,
  points?: Record<string, Point2D>
): number {
  if (typeof expr === 'number') return Number.isFinite(expr) ? expr : fallback;
  if (typeof expr === 'boolean') return expr ? 1 : 0;
  if (typeof expr !== 'string') return fallback;
  const trimmed = expr.trim();
  if (!trimmed) return fallback;

  const lookupIdent = (ident: string): number | null => {
    if (ident in scope) {
      const v = scope[ident];
      return typeof v === 'boolean' ? (v ? 1 : 0) : Number.isFinite(v) ? v : null;
    }
    if (points && (ident.endsWith('.x') || ident.endsWith('.y'))) {
      const dotIdx = ident.lastIndexOf('.');
      const ptId = ident.slice(0, dotIdx);
      const axis = ident.slice(dotIdx + 1);
      const pt = points[ptId];
      if (pt) return axis === 'x' ? pt.x : pt.y;
    }
    return null;
  };

  const direct = lookupIdent(trimmed);
  if (direct !== null) return direct;
  const num = Number(trimmed);
  if (Number.isFinite(num)) return num;

  const tokens = tokenizeDeclExpr(trimmed);
  if (!tokens || tokens.length === 0) return fallback;

  let pos = 0;

  const parseExpr = (): number => {
    let val = parseTerm();
    while (pos < tokens.length) {
      const tok = tokens[pos];
      if (tok.type !== 'op' || (tok.value !== '+' && tok.value !== '-')) break;
      pos++;
      const rhs = parseTerm();
      val = tok.value === '+' ? val + rhs : val - rhs;
    }
    return val;
  };

  const parseTerm = (): number => {
    let val = parseUnary();
    while (pos < tokens.length) {
      const tok = tokens[pos];
      if (tok.type !== 'op' || (tok.value !== '*' && tok.value !== '/')) break;
      pos++;
      const rhs = parseUnary();
      if (tok.value === '*') {
        val = val * rhs;
      } else {
        if (Math.abs(rhs) <= 1e-9) return NaN;
        val = val / rhs;
      }
    }
    return val;
  };

  const parseUnary = (): number => {
    const tok = pos < tokens.length ? tokens[pos] : undefined;
    if (tok && tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
      pos++;
      const v = parseUnary();
      return tok.value === '-' ? -v : v;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    if (pos >= tokens.length) return NaN;
    const tok = tokens[pos++];
    if (tok.type === 'num') return tok.value;
    if (tok.type === 'lparen') {
      const v = parseExpr();
      if (pos >= tokens.length || tokens[pos].type !== 'rparen') return NaN;
      pos++;
      return v;
    }
    if (tok.type === 'ident') {
      if (pos < tokens.length && tokens[pos].type === 'lparen') {
        pos++;
        const args: number[] = [];
        if (pos < tokens.length && tokens[pos].type !== 'rparen') {
          args.push(parseExpr());
          while (pos < tokens.length && tokens[pos].type === 'comma') {
            pos++;
            args.push(parseExpr());
          }
        }
        if (pos >= tokens.length || tokens[pos].type !== 'rparen') return NaN;
        pos++;
        const fn = tok.value;
        switch (fn) {
          case 'abs':
            return args.length >= 1 ? Math.abs(args[0]) : NaN;
          case 'sqrt':
            return args.length >= 1 && args[0] >= 0 ? Math.sqrt(args[0]) : NaN;
          case 'hypot':
            return args.length >= 2 ? Math.hypot(args[0], args[1]) : NaN;
          case 'min':
            return args.length >= 1 ? Math.min(...args) : NaN;
          case 'max':
            return args.length >= 1 ? Math.max(...args) : NaN;
          case 'clamp':
            return args.length >= 3
              ? Math.min(Math.max(args[0], args[1]), args[2])
              : NaN;
          case 'sin':
            return args.length >= 1 ? Math.sin(args[0] * DEG_TO_RAD) : NaN;
          case 'cos':
            return args.length >= 1 ? Math.cos(args[0] * DEG_TO_RAD) : NaN;
          case 'tan':
            return args.length >= 1 ? Math.tan(args[0] * DEG_TO_RAD) : NaN;
          case 'atan2':
            return args.length >= 2 ? Math.atan2(args[0], args[1]) * RAD_TO_DEG : NaN;
          default:
            return NaN;
        }
      }
      const resolved = lookupIdent(tok.value);
      return resolved !== null ? resolved : NaN;
    }
    return NaN;
  };

  const result = parseExpr();
  if (pos !== tokens.length || !Number.isFinite(result)) {
    return fallback;
  }
  return result;
}

function evalDeclBool(
  expr: boolean | string | number | undefined,
  scope: Record<string, number | boolean>,
  fallback: boolean
): boolean {
  if (typeof expr === 'boolean') return expr;
  if (typeof expr === 'number') return expr !== 0;
  if (typeof expr === 'string') {
    const trimmed = expr.trim();
    if (trimmed === 'true') return true;
    if (trimmed === 'false') return false;
    if (trimmed in scope) return Boolean(scope[trimmed]);
  }
  return fallback;
}

export function evaluateDeclarativeMethod(
  method: ConstructionMethodSpec,
  start: Point2D,
  end: Point2D,
  params: Record<string, number | boolean>
): EvaluatedConstruction {
  const steps = method.declarativeSteps;
  if (!steps || steps.length === 0) {
    return invalidEvaluation('В методе отсутствуют шаги построения');
  }

  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dyDown = start.y - end.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-4) {
    return invalidEvaluation('Хорда между граничными точками вырождена');
  }

  const scope: Record<string, number | boolean> = {
    dx,
    dy,
    dyDown,
    chord,
    dirX: dx >= 0 ? 1 : -1,
    dirY: dy >= 0 ? 1 : -1,
    absDx: Math.abs(dx),
    absDy: Math.abs(dy),
    PI: Math.PI,
  };
  for (const spec of method.inputParams) {
    scope[spec.key] = params[spec.key] ?? spec.defaultValue;
  }

  const points: Record<string, Point2D> = {
    start: { ...start },
    end: { ...end },
  };
  const auxPoints: AuxiliaryPoint[] = [
    { label: 'A', point: start, kind: 'knot' },
    { label: 'B', point: end, kind: 'knot' },
  ];
  const auxLines: AuxiliaryLine[] = [];
  const auxCircles: AuxiliaryCircle[] = [];
  const pushAuxPoint = (
    label: string,
    point: Point2D,
    kind: AuxiliaryPoint['kind']
  ) => {
    const existing = auxPoints.find((ap) => ap.label === label);
    if (existing) {
      existing.point = point;
      existing.kind = kind;
    } else {
      auxPoints.push({ label, point, kind });
    }
  };

  const shape = new Shape(start.x, start.y);
  const exportedSpecs: Array<{
    kind: 'line' | 'chord_arc' | 'quart_arc' | 'spec_arc';
    dx: number;
    dyDown: number;
    sagitta?: number;
    quarter?: number;
    left?: boolean;
  }> = [];

  for (const step of steps) {
    if (step.op === 'set_var' && step.var) {
      if (typeof step.value === 'boolean') {
        scope[step.var] = step.value;
      } else {
        const val = evalDeclExpr(step.value, scope, NaN, points);
        if (!Number.isFinite(val)) {
          return invalidEvaluation(`Не удалось вычислить переменную ${step.var}`);
        }
        scope[step.var] = val;
      }
    } else if (step.op === 'measure_dist' && step.a && step.b && step.var) {
      const pa = points[step.a];
      const pb = points[step.b];
      if (!pa || !pb) return invalidEvaluation('Не найдена опорная точка для измерения');
      scope[step.var] = Math.hypot(pb.x - pa.x, pb.y - pa.y);
    } else if (step.op === 'require' && step.cmp) {
      const lv = evalDeclExpr(step.left, scope, NaN, points);
      const rv = evalDeclExpr(step.right, scope, NaN, points);
      if (!Number.isFinite(lv) || !Number.isFinite(rv)) {
        return invalidEvaluation(step.reason || 'Некорректное условие применимости');
      }
      let ok = true;
      if (step.cmp === '>') ok = lv > rv;
      else if (step.cmp === '>=') ok = lv >= rv;
      else if (step.cmp === '<') ok = lv < rv;
      else if (step.cmp === '<=') ok = lv <= rv;
      else if (step.cmp === '==') ok = Math.abs(lv - rv) < 1e-6;
      else if (step.cmp === '!=') ok = Math.abs(lv - rv) >= 1e-6;
      if (!ok) {
        return invalidEvaluation(step.reason || 'Условие применимости метода не выполнено');
      }
    } else if (step.op === 'point_start') {
      points[step.id || 'start'] = { ...start };
    } else if (step.op === 'point_end') {
      points[step.id || 'end'] = { ...end };
    } else if (step.op === 'midpoint' && step.a && step.b && step.id) {
      const pa = points[step.a];
      const pb = points[step.b];
      if (!pa || !pb) return invalidEvaluation('Не найдена опорная точка');
      const pt = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
      points[step.id] = pt;
      pushAuxPoint(
        step.id,
        pt,
        step.kind === 'center' || step.kind === 'knot' ? step.kind : 'aux'
      );
    } else if (step.op === 'point_normal' && step.from && step.to && step.id) {
      const pa = points[step.from];
      const pb = points[step.to];
      if (!pa || !pb) return invalidEvaluation('Не найдена опорная точка');
      const vx = pb.x - pa.x;
      const vy = pb.y - pa.y;
      const len = Math.hypot(vx, vy);
      if (len < 1e-6) return invalidEvaluation('Вырожденный отрезок');
      const t = evalDeclExpr(step.t, scope, 0.5, points);
      const offset = evalDeclExpr(step.offset, scope, 0, points);
      const nx = -vy / len;
      const ny = vx / len;
      const pt = {
        x: pa.x + t * vx + offset * nx,
        y: pa.y + t * vy + offset * ny,
      };
      points[step.id] = pt;
      pushAuxPoint(
        step.id,
        pt,
        step.kind === 'center' || step.kind === 'aux' ? step.kind : 'knot'
      );
    } else if (step.op === 'point_offset' && step.from && step.id) {
      const pa = points[step.from];
      if (!pa) return invalidEvaluation('Не найдена опорная точка');
      const pt = {
        x: pa.x + evalDeclExpr(step.dx, scope, 0, points),
        y: pa.y + evalDeclExpr(step.dy, scope, 0, points),
      };
      points[step.id] = pt;
      pushAuxPoint(
        step.id,
        pt,
        step.kind === 'center' || step.kind === 'aux' ? step.kind : 'knot'
      );
    } else if (step.op === 'point_along' && step.from && step.to && step.id) {
      const pa = points[step.from];
      const pb = points[step.to];
      if (!pa || !pb) return invalidEvaluation('Не найдена опорная точка');
      const vx = pb.x - pa.x;
      const vy = pb.y - pa.y;
      const len = Math.hypot(vx, vy);
      if (len < 1e-6) return invalidEvaluation('Вырожденный направляющий отрезок');
      const ux = vx / len;
      const uy = vy / len;
      let pt: Point2D;
      if (step.dist !== undefined) {
        const dist = evalDeclExpr(step.dist, scope, 0, points);
        const beyond = evalDeclBool(step.beyond, scope, false);
        const origin = beyond ? pb : pa;
        pt = { x: origin.x + dist * ux, y: origin.y + dist * uy };
      } else {
        const t = evalDeclExpr(step.t, scope, 0.5, points);
        pt = { x: pa.x + t * vx, y: pa.y + t * vy };
      }
      points[step.id] = pt;
      pushAuxPoint(
        step.id,
        pt,
        step.kind === 'center' || step.kind === 'knot' ? step.kind : 'aux'
      );
    } else if (step.op === 'point_polar' && step.center && step.id) {
      const pc = points[step.center];
      if (!pc) return invalidEvaluation('Не найден центр для полярного построения');
      const radius = evalDeclExpr(step.radius, scope, 0, points);
      const angleDeg = evalDeclExpr(step.angleDeg, scope, 0, points);
      let baseAngleRad = 0;
      if (step.ref) {
        const pr = points[step.ref];
        if (!pr) return invalidEvaluation('Не найдена базовая точка направления');
        if (Math.hypot(pr.x - pc.x, pr.y - pc.y) < 1e-6) {
          return invalidEvaluation('Вырожденный базовый луч для поворота');
        }
        baseAngleRad = Math.atan2(pr.y - pc.y, pr.x - pc.x);
      }
      const angRad = baseAngleRad + angleDeg * DEG_TO_RAD;
      const pt = {
        x: pc.x + radius * Math.cos(angRad),
        y: pc.y + radius * Math.sin(angRad),
      };
      points[step.id] = pt;
      pushAuxPoint(
        step.id,
        pt,
        step.kind === 'center' || step.kind === 'aux' ? step.kind : 'knot'
      );
    } else if (
      step.op === 'project_point' &&
      step.point &&
      step.lineA &&
      step.lineB &&
      step.id
    ) {
      const p = points[step.point];
      const la = points[step.lineA];
      const lb = points[step.lineB];
      if (!p || !la || !lb) return invalidEvaluation('Не найдена точка для проекции');
      const vx = lb.x - la.x;
      const vy = lb.y - la.y;
      const lenSq = vx * vx + vy * vy;
      if (lenSq < 1e-9) return invalidEvaluation('Вырожденная прямая проекции');
      const t = ((p.x - la.x) * vx + (p.y - la.y) * vy) / lenSq;
      const pt = { x: la.x + t * vx, y: la.y + t * vy };
      points[step.id] = pt;
      pushAuxPoint(
        step.id,
        pt,
        step.kind === 'center' || step.kind === 'knot' ? step.kind : 'aux'
      );
    } else if (
      step.op === 'intersect_lines' &&
      step.a1 &&
      step.a2 &&
      step.b1 &&
      step.b2 &&
      step.id
    ) {
      const a1 = points[step.a1];
      const a2 = points[step.a2];
      const b1 = points[step.b1];
      const b2 = points[step.b2];
      if (!a1 || !a2 || !b1 || !b2) {
        return invalidEvaluation('Не найдена точка для пересечения прямых');
      }
      const dax = a2.x - a1.x;
      const day = a2.y - a1.y;
      const dbx = b2.x - b1.x;
      const dby = b2.y - b1.y;
      const denom = dax * dby - day * dbx;
      if (Math.abs(denom) < 1e-7 * Math.hypot(dax, day) * Math.hypot(dbx, dby) + 1e-9) {
        return invalidEvaluation('Прямые параллельны и не пересекаются');
      }
      const dxBA = b1.x - a1.x;
      const dyBA = b1.y - a1.y;
      const t = (dxBA * dby - dyBA * dbx) / denom;
      const pt = { x: a1.x + t * dax, y: a1.y + t * day };
      points[step.id] = pt;
      pushAuxPoint(
        step.id,
        pt,
        step.kind === 'center' || step.kind === 'knot' ? step.kind : 'aux'
      );
    } else if (
      step.op === 'intersect_line_circle' &&
      step.lineA &&
      step.lineB &&
      step.center &&
      step.id
    ) {
      const la = points[step.lineA];
      const lb = points[step.lineB];
      const pc = points[step.center];
      if (!la || !lb || !pc) {
        return invalidEvaluation('Не найдена точка для пересечения прямой и окружности');
      }
      const r = evalDeclExpr(step.radius, scope, 0, points);
      const vx = lb.x - la.x;
      const vy = lb.y - la.y;
      const len = Math.hypot(vx, vy);
      if (len < 1e-6 || r <= 1e-6) {
        return invalidEvaluation('Вырожденная прямая или радиус окружности');
      }
      const ux = vx / len;
      const uy = vy / len;
      const fx = la.x - pc.x;
      const fy = la.y - pc.y;
      const proj = -(fx * ux + fy * uy);
      const closestX = la.x + proj * ux - pc.x;
      const closestY = la.y + proj * uy - pc.y;
      const dSq = closestX * closestX + closestY * closestY;
      const hSq = r * r - dSq;
      if (hSq < -1e-4) {
        return invalidEvaluation('Прямая не пересекает окружность');
      }
      const h = Math.sqrt(Math.max(0, hSq));
      const pPlus = { x: la.x + (proj + h) * ux, y: la.y + (proj + h) * uy };
      const pMinus = { x: la.x + (proj - h) * ux, y: la.y + (proj - h) * uy };
      let chosen = pPlus;
      const sel = step.select || 'along';
      if (sel === 'against') {
        chosen = pMinus;
      } else if (sel === 'near_A') {
        chosen =
          Math.hypot(pPlus.x - la.x, pPlus.y - la.y) <=
          Math.hypot(pMinus.x - la.x, pMinus.y - la.y)
            ? pPlus
            : pMinus;
      } else if (sel === 'near_B') {
        chosen =
          Math.hypot(pPlus.x - lb.x, pPlus.y - lb.y) <=
          Math.hypot(pMinus.x - lb.x, pMinus.y - lb.y)
            ? pPlus
            : pMinus;
      } else if ((sel === 'near_ref' || sel === 'far_ref') && step.ref && points[step.ref]) {
        const pr = points[step.ref];
        const dPlus = Math.hypot(pPlus.x - pr.x, pPlus.y - pr.y);
        const dMinus = Math.hypot(pMinus.x - pr.x, pMinus.y - pr.y);
        chosen = sel === 'near_ref' ? (dPlus <= dMinus ? pPlus : pMinus) : dPlus >= dMinus ? pPlus : pMinus;
      }
      points[step.id] = chosen;
      pushAuxPoint(
        step.id,
        chosen,
        step.kind === 'center' || step.kind === 'knot' ? step.kind : 'aux'
      );
    } else if (step.op === 'intersect_circles' && step.c1 && step.c2 && step.id) {
      const c1 = points[step.c1];
      const c2 = points[step.c2];
      if (!c1 || !c2) {
        return invalidEvaluation('Не найден центр для пересечения окружностей');
      }
      const r1 = evalDeclExpr(step.r1, scope, 0, points);
      const r2 = evalDeclExpr(step.r2, scope, 0, points);
      const dxC = c2.x - c1.x;
      const dyC = c2.y - c1.y;
      const d = Math.hypot(dxC, dyC);
      if (d < 1e-6 || r1 <= 1e-6 || r2 <= 1e-6) {
        return invalidEvaluation('Вырожденное пересечение окружностей');
      }
      if (d > r1 + r2 + 1e-4 || d < Math.abs(r1 - r2) - 1e-4) {
        return invalidEvaluation('Окружности не пересекаются');
      }
      const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
      const hSq = r1 * r1 - a * a;
      const h = Math.sqrt(Math.max(0, hSq));
      const ux = dxC / d;
      const uy = dyC / d;
      const mx = c1.x + a * ux;
      const my = c1.y + a * uy;
      // Left and right relative to directed ray c1 -> c2
      const pLeft = { x: mx - h * uy, y: my + h * ux };
      const pRight = { x: mx + h * uy, y: my - h * ux };
      let chosen = pLeft;
      const sel = step.select || 'left';
      if (sel === 'right') {
        chosen = pRight;
      } else if ((sel === 'near_ref' || sel === 'far_ref') && step.ref && points[step.ref]) {
        const pr = points[step.ref];
        const dL = Math.hypot(pLeft.x - pr.x, pLeft.y - pr.y);
        const dR = Math.hypot(pRight.x - pr.x, pRight.y - pr.y);
        chosen = sel === 'near_ref' ? (dL <= dR ? pLeft : pRight) : dL >= dR ? pLeft : pRight;
      }
      points[step.id] = chosen;
      pushAuxPoint(
        step.id,
        chosen,
        step.kind === 'center' || step.kind === 'knot' ? step.kind : 'aux'
      );
    } else if (step.op === 'aux_line' && step.from && step.to) {
      const pa = points[step.from];
      const pb = points[step.to];
      if (pa && pb) {
        const lineKind =
          step.kind === 'radius' || step.kind === 'chord' || step.kind === 'tangent'
            ? step.kind
            : 'construction';
        auxLines.push({ from: pa, to: pb, kind: lineKind, label: step.label });
      }
    } else if (step.op === 'aux_circle' && step.center) {
      const pc = points[step.center];
      const r = evalDeclExpr(step.radius, scope, 0, points);
      if (pc && r > 1e-5) {
        auxCircles.push({ center: pc, radius: r, kind: 'construction' });
      }
    } else if (step.op === 'emit_line' && step.from && step.to) {
      const pa = points[step.from];
      const pb = points[step.to];
      if (!pa || !pb) return invalidEvaluation('Не найдена точка для отрезка');
      shape.lastCoords = { ...pa };
      const sdx = pb.x - pa.x;
      const sdyDown = pa.y - pb.y;
      shape.line(sdx, sdyDown);
      exportedSpecs.push({ kind: 'line', dx: sdx, dyDown: sdyDown });
    } else if (step.op === 'emit_chord_arc' && step.from && step.to) {
      const pa = points[step.from];
      const pb = points[step.to];
      if (!pa || !pb) return invalidEvaluation('Не найдена точка для дуги');
      shape.lastCoords = { ...pa };
      const sdx = pb.x - pa.x;
      const sdyDown = pa.y - pb.y;
      const sag = evalDeclExpr(step.sagitta, scope, 0.2 * chord, points);
      const left = evalDeclBool(step.left, scope, true);
      const prim = shape.chordArc(sdx, sdyDown, sag, left);
      if (prim.center && prim.radius) {
        pushAuxPoint(step.center || `O${auxCircles.length + 1}`, prim.center, 'center');
        auxLines.push({ from: prim.center, to: pa, kind: 'radius' });
        auxLines.push({ from: prim.center, to: pb, kind: 'radius' });
        auxCircles.push({ center: prim.center, radius: prim.radius, kind: 'construction' });
      }
      exportedSpecs.push({
        kind: 'chord_arc',
        dx: sdx,
        dyDown: sdyDown,
        sagitta: Math.abs(sag),
        left: sag < 0 ? !left : left,
      });
    } else if (step.op === 'emit_center_arc' && step.center && step.from && step.to) {
      const pc = points[step.center];
      const pa = points[step.from];
      const pb = points[step.to];
      if (!pc || !pa || !pb) {
        return invalidEvaluation('Не найдена точка или центр для построения дуги');
      }
      const sdx = pb.x - pa.x;
      const sdyDown = pa.y - pb.y;
      const segChord = Math.hypot(sdx, pb.y - pa.y);
      const r0 = Math.hypot(pa.x - pc.x, pa.y - pc.y);
      const r1 = Math.hypot(pb.x - pc.x, pb.y - pc.y);
      const rAvg = (r0 + r1) / 2;
      if (segChord < 1e-5 || rAvg < segChord * 0.499) {
        return invalidEvaluation('Вырожденная хорда или несовместимый радиус дуги');
      }
      if (Math.abs(r0 - r1) > Math.max(0.1, 0.025 * rAvg)) {
        return invalidEvaluation(
          `Точки ${step.from} и ${step.to} не равноудалены от центра ${step.center}`
        );
      }

      const a0 = Math.atan2(pa.y - pc.y, pa.x - pc.x);
      const a1 = Math.atan2(pb.y - pc.y, pb.x - pc.x);
      const twoPi = Math.PI * 2;
      const normRad = (rad: number) => ((rad % twoPi) + twoPi) % twoPi;
      const ccwSweep = normRad(a1 - a0);
      const cwSweep = twoPi - ccwSweep;

      let dirMode: 'ccw' | 'cw' | 'minor' | 'major' = 'minor';
      if (typeof step.direction === 'boolean') {
        dirMode = step.direction ? 'ccw' : 'cw';
      } else if (typeof step.direction === 'string') {
        const d = step.direction.trim();
        if (d === 'ccw' || d === 'cw' || d === 'minor' || d === 'major') {
          dirMode = d;
        } else if (d in scope) {
          dirMode = Boolean(scope[d]) ? 'ccw' : 'cw';
        }
      }

      let midAngle: number;
      if (dirMode === 'ccw') {
        midAngle = a0 + ccwSweep / 2;
      } else if (dirMode === 'cw') {
        midAngle = a0 - cwSweep / 2;
      } else if (dirMode === 'major') {
        midAngle = ccwSweep >= Math.PI ? a0 + ccwSweep / 2 : a0 - cwSweep / 2;
      } else {
        midAngle = ccwSweep <= Math.PI ? a0 + ccwSweep / 2 : a0 - cwSweep / 2;
      }

      const arcMid = {
        x: pc.x + rAvg * Math.cos(midAngle),
        y: pc.y + rAvg * Math.sin(midAngle),
      };
      const midChord = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
      const dyCad = pb.y - pa.y;
      const nx = -dyCad / segChord;
      const ny = sdx / segChord;
      const signedSag = (arcMid.x - midChord.x) * nx + (arcMid.y - midChord.y) * ny;
      const sagitta = Math.abs(signedSag);
      const left = signedSag >= 0;

      shape.lastCoords = { ...pa };
      const prim = shape.chordArc(sdx, sdyDown, sagitta, left);
      pushAuxPoint(step.center, pc, 'center');
      auxLines.push({ from: pc, to: pa, kind: 'radius' });
      auxLines.push({ from: pc, to: pb, kind: 'radius' });
      auxCircles.push({ center: pc, radius: prim.radius ?? rAvg, kind: 'construction' });
      exportedSpecs.push({
        kind: 'chord_arc',
        dx: sdx,
        dyDown: sdyDown,
        sagitta,
        left,
      });
    } else if (step.op === 'emit_quart_arc' && step.from && step.to) {
      const pa = points[step.from];
      const pb = points[step.to];
      if (!pa || !pb) return invalidEvaluation('Не найдена точка для четверти дуги');
      shape.lastCoords = { ...pa };
      const sdx = pb.x - pa.x;
      const sdyDown = pa.y - pb.y;
      const left = evalDeclBool(step.left, scope, true);
      const quarter = sdx >= 0 ? (left ? 1 : 3) : left ? 4 : 2;
      const prim = shape.quartArc(sdx, sdyDown, quarter, left);
      if (prim.center) {
        pushAuxPoint(`O${auxPoints.filter((p) => p.kind === 'center').length + 1}`, prim.center, 'center');
      }
      exportedSpecs.push({
        kind: 'quart_arc',
        dx: sdx,
        dyDown: sdyDown,
        quarter,
        left,
      });
    } else if (step.op === 'emit_relo_arc' && step.from && step.to) {
      const pa = points[step.from];
      const pb = points[step.to];
      if (!pa || !pb) return invalidEvaluation('Не найдена точка для дуги Рело');
      shape.lastCoords = { ...pa };
      const sdx = pb.x - pa.x;
      const sdyDown = pa.y - pb.y;
      const left = evalDeclBool(step.left, scope, true);
      const prim = shape.specArc(sdx, sdyDown, left);
      if (prim.center && prim.radius) {
        pushAuxPoint(`O${auxPoints.filter((p) => p.kind === 'center').length + 1}`, prim.center, 'center');
        auxCircles.push({ center: prim.center, radius: prim.radius, kind: 'construction' });
      }
      exportedSpecs.push({ kind: 'spec_arc', dx: sdx, dyDown: sdyDown, left });
    }
  }

  if (shape.primitives.length === 0) {
    return invalidEvaluation('Декларативный метод не сформировал примитивов');
  }

  const segLengths = shape.primitives.map((p) =>
    roundNum(getArcPrimitiveLengthAndAngles(p).lengthMm, 3)
  );
  const angles = shape.primitives.map((p) =>
    roundNum(getArcPrimitiveLengthAndAngles(p).sweepDeg, 2)
  );
  const centers = auxPoints
    .filter((a) => a.kind === 'center')
    .map((a) => ({ label: a.label, point: a.point }));

  return {
    valid: true,
    primitives: shape.primitives,
    auxPoints,
    auxLines,
    auxCircles,
    inspector: {
      knots: [start, end],
      centers,
      semiAxes: [],
      segmentLengthsMm: segLengths,
      anglesDeg: angles,
      junctionAnglesDeg: computeJunctionAngles(shape.primitives),
      computedValues: Object.fromEntries(
        Object.entries(scope).map(([k, v]) => [
          k,
          typeof v === 'boolean' ? (v ? 'Да' : 'Нет') : roundNum(v, 4),
        ])
      ),
    },
    exportToPartCalls: (mode, partMm) => {
      const baseSc = buildProportionalStepParams(0, 0, dx, dyDown, mode, partMm);
      const parts: PartCall[] = exportedSpecs.map((sp): PartCall => {
        const sc = buildProportionalStepParams(sp.dx, sp.dyDown, dx, dyDown, mode, partMm);
        if (sp.kind === 'line') {
          return { name: 'line', args: { width: sc.widthExpr, height: sc.heightExpr } };
        }
        if (sp.kind === 'chord_arc') {
          return {
            name: 'chord_arc',
            args: {
              width: sc.widthExpr,
              height: sc.heightExpr,
              sagitta: sc.lengthScaleExpr(sp.sagitta ?? 0),
              left: Boolean(sp.left ?? true),
            },
          };
        }
        if (sp.kind === 'quart_arc') {
          return {
            name: 'quart_arc',
            args: {
              width: sc.widthExpr,
              height: sc.heightExpr,
              quarter: sp.quarter ?? 1,
              left: Boolean(sp.left ?? true),
            },
          };
        }
        return {
          name: 'spec_arc',
          args: {
            width: sc.widthExpr,
            height: sc.heightExpr,
            left: Boolean(sp.left ?? true),
          },
        };
      });
      return {
        args: baseSc.argsList,
        parts,
        constructionDescription: `${method.name} (${method.differentiatingFeature})`,
      };
    },
  };
}

export function evaluateConstructionMethod(
  method: ConstructionMethodSpec,
  start: Point2D,
  end: Point2D,
  params: Record<string, number | boolean>
): EvaluatedConstruction {
  if (method.status === 'incomplete_source') {
    return invalidEvaluation(
      'Недостаточно исходных геометрических данных в источнике для расчёта'
    );
  }
  if (method.handlerId && method.handlerId in METHOD_EVALUATOR_REGISTRY) {
    return METHOD_EVALUATOR_REGISTRY[method.handlerId](start, end, params);
  }
  return evaluateDeclarativeMethod(method, start, end, params);
}

export function getDefaultMethodParams(
  method: ConstructionMethodSpec
): Record<string, number | boolean> {
  const out: Record<string, number | boolean> = {};
  for (const p of method.inputParams) {
    out[p.key] = p.defaultValue;
  }
  return out;
}

/**
 * Evaluates a construction method between `start` and `end` using default parameters,
 * and if the defaults violate a geometric admissibility guard for that bounding box,
 * tries deterministic admissible parameter fallbacks before failing.
 */
export function evaluateMethodForEndpoints(
  method: ConstructionMethodSpec,
  start: Point2D,
  end: Point2D
): {
  evaluation: EvaluatedConstruction;
  params: Record<string, number | boolean>;
} {
  const defaultParams = getDefaultMethodParams(method);
  const baseEval = evaluateConstructionMethod(method, start, end, defaultParams);
  if (
    (baseEval.valid && baseEval.primitives.length > 0) ||
    method.status === 'incomplete_source'
  ) {
    return { evaluation: baseEval, params: defaultParams };
  }

  // Try flipping boolean flags first
  const boolParams = method.inputParams.filter((p) => p.type === 'boolean');
  const numParams = method.inputParams.filter((p) => p.type === 'number');

  const boolCombos: Array<Record<string, boolean>> = [{}];
  for (const bp of boolParams) {
    const next: Array<Record<string, boolean>> = [];
    const defBool = Boolean(bp.defaultValue);
    for (const c of boolCombos) {
      next.push({ ...c, [bp.key]: defBool });
      next.push({ ...c, [bp.key]: !defBool });
    }
    boolCombos.splice(0, boolCombos.length, ...next);
  }

  for (const bCombo of boolCombos) {
    const candidate = { ...defaultParams, ...bCombo };
    const ev = evaluateConstructionMethod(method, start, end, candidate);
    if (ev.valid && ev.primitives.length > 0) {
      return { evaluation: ev, params: candidate };
    }
  }

  // Try sweeping individual numeric parameters across admissible values
  for (const np of numParams) {
    const span = np.max - np.min;
    const rawValues = [
      1 / 3,
      0.25,
      0.4,
      0.6,
      0.75,
      np.min + span * 0.2,
      np.min + span * 0.35,
      np.min + span * 0.5,
      np.min + span * 0.65,
      np.min + span * 0.8,
      np.min,
      np.max,
    ];
    for (const raw of rawValues) {
      const clamped = Math.min(np.max, Math.max(np.min, raw));
      for (const bCombo of boolCombos) {
        const candidate = { ...defaultParams, ...bCombo, [np.key]: clamped };
        const ev = evaluateConstructionMethod(method, start, end, candidate);
        if (ev.valid && ev.primitives.length > 0) {
          return { evaluation: ev, params: candidate };
        }
      }
    }
  }

  return { evaluation: baseEval, params: defaultParams };
}

export const BUILT_IN_CONSTRUCTION_METHODS: ConstructionMethodSpec[] = [
  {
    id: 'line_segment',
    version: '1.0.0',
    name: 'Полочка / Прямой уступ',
    differentiatingFeature: 'Прямолинейный отрезок между граничными точками',
    geometricPrinciple:
      'Соединяет начальную и конечную граничные точки прямой без кривизны.',
    semanticTermId: 'polochka',
    inputParams: [],
    dependentQuantities: [
      { key: 'chordMm', label: 'Длина отрезка', formula: '√(ΔX² + ΔY²)' },
    ],
    declarativeOps: ['1. Фиксировать старт A и финиш B.', '2. Провести отрезок AB (line).'],
    admissibilityRules: ['|AB| > 0'],
    status: 'ready',
    handlerId: 'line_segment',
  },
  {
    id: 'circle_arc_one_center',
    version: '1.0.0',
    name: 'Круговая дуга (1 центр)',
    differentiatingFeature: 'Построение одним центром по хорде и стреле прогиба',
    geometricPrinciple:
      'Через граничные точки A, B и вершину M на серединном перпендикуляре хорды (на расстоянии стрелы f) строится единственная окружность с центром O на серединном перпендикуляре.',
    semanticTermId: 'val',
    inputParams: [
      {
        key: 'sagittaRatio',
        label: 'Стрела / хорда (f / AB)',
        type: 'number',
        min: 0.02,
        max: 1.0,
        step: 0.01,
        defaultValue: 0.35,
        unitKind: 'ratio',
        description: 'Отношение стрелы прогиба дуги к длине хорды AB (0.5 — полуокружность)',
      },
      {
        key: 'left',
        label: 'Выпуклость вправо (left)',
        type: 'boolean',
        min: 0,
        max: 1,
        step: 1,
        defaultValue: true,
        unitKind: 'flag',
        description: 'Направление прогиба дуги относительно вектора A → B',
      },
    ],
    dependentQuantities: [
      { key: 'radiusMm', label: 'Радиус окружности R', formula: 'AB²/(8f) + f/2' },
      { key: 'centralAngleDeg', label: 'Центральный угол', formula: '2·arcsin(AB/(2R))' },
    ],
    declarativeOps: [
      '1. Построить хорду AB и её середину C.',
      '2. Восстановить серединный перпендикуляр к AB.',
      '3. Отложить стрелу прогиба f, вычислить R = AB²/(8f) + f/2 и центр O.',
      '4. Провести дугу окружности из O через A и B.',
    ],
    admissibilityRules: ['|AB| > 0', '0.015 ≤ |f / AB| ≤ 1.15'],
    status: 'ready',
    handlerId: 'circle_arc_one_center',
  },
  {
    id: 'quart_circle_arc',
    version: '1.0.0',
    name: 'Четвертной вал / Выкружка',
    differentiatingFeature: 'Четверть окружности (1 центр, R = |ΔX| = |ΔY|)',
    geometricPrinciple:
      'Дуга 90° с центром на пересечении горизонтали и вертикали через граничные точки; допустима только при равных проекциях |ΔX| ≈ |ΔY|.',
    semanticTermId: 'chetvertnoj_val',
    inputParams: [
      {
        key: 'left',
        label: 'Выпуклая наружу (left)',
        type: 'boolean',
        min: 0,
        max: 1,
        step: 1,
        defaultValue: true,
        unitKind: 'flag',
        description: 'Переключает выпуклый четвертной вал и вогнутую выкружку',
      },
    ],
    dependentQuantities: [
      { key: 'radiusMm', label: 'Радиус R', formula: '(|ΔX| + |ΔY|) / 2' },
    ],
    declarativeOps: [
      '1. Проверить равенство |ΔX| ≈ |ΔY| (допуск 4%).',
      '2. Вычислить угол пересечения горизонтали и вертикали из A и B как центр O.',
      '3. Провести четверть окружности радиусом R.',
    ],
    admissibilityRules: ['|ΔX| > 0', '|ΔY| > 0', '||ΔX| − |ΔY|| / max ≤ 4%'],
    status: 'ready',
    handlerId: 'quart_circle_arc',
  },
  {
    id: 'quart_ellipse_arc',
    version: '1.0.0',
    name: 'Четвертная дуга эллипса',
    differentiatingFeature: 'Четверть соосного эллипса по полуосям |ΔX| и |ΔY|',
    geometricPrinciple:
      'Соосный эллипс с полуосями a = |ΔX| и b = |ΔY| и центром на пересечении ортогональных лучей через A и B (базовый элемент quart_arc OrdoLab).',
    semanticTermId: 'vykruzhka',
    inputParams: [
      {
        key: 'left',
        label: 'Выпуклая наружу (left)',
        type: 'boolean',
        min: 0,
        max: 1,
        step: 1,
        defaultValue: true,
        unitKind: 'flag',
        description: 'Выбор четверти (выпуклая или вогнутая дуга эллипса)',
      },
    ],
    dependentQuantities: [
      { key: 'rxMm', label: 'Горизонтальная полуось Rx', formula: '|ΔX|' },
      { key: 'ryMm', label: 'Вертикальная полуось Ry', formula: '|ΔY|' },
    ],
    declarativeOps: [
      '1. Определить полуоси Rx = |ΔX|, Ry = |ΔY|.',
      '2. Найти центр пересечения осей из A и B.',
      '3. Построить дугу эллипса в 90°.',
    ],
    admissibilityRules: ['|ΔX| > 0', '|ΔY| > 0'],
    status: 'ready',
    handlerId: 'quart_ellipse_arc',
  },
  {
    id: 'relo_arc_60',
    version: '1.0.0',
    name: 'Дуга треугольника Рело (60°)',
    differentiatingFeature: 'Центр в вершине равностороннего треугольника (R = AB)',
    geometricPrinciple:
      'На хорде AB строится равносторонний треугольник AOB; его третья вершина O служит центром дуги радиуса R = AB и углом 60° (базовый spec_arc / relo_part).',
    semanticTermId: 'gusek',
    inputParams: [
      {
        key: 'left',
        label: 'Прогиб вправо (left)',
        type: 'boolean',
        min: 0,
        max: 1,
        step: 1,
        defaultValue: true,
        unitKind: 'flag',
        description: 'Выбор стороны треугольника Рело для центра дуги',
      },
    ],
    dependentQuantities: [
      { key: 'radiusMm', label: 'Радиус R', formula: 'AB' },
      { key: 'centralAngleDeg', label: 'Угол дуги', formula: '60°' },
    ],
    declarativeOps: [
      '1. Из точек A и B провести дуги радиусом AB до пересечения в центре O.',
      '2. Провести дугу 60° из центра O между A и B.',
    ],
    admissibilityRules: ['|AB| > 0'],
    status: 'ready',
    handlerId: 'relo_arc_60',
  },
  {
    id: 'val_two_quarters',
    version: '1.0.0',
    name: 'Вал / Валик',
    differentiatingFeature: 'Две сопряжённые четвертные дуги (полукруг / полуовал)',
    geometricPrinciple:
      'Профиль вала формируется из верхней и нижней четвертных дуг, сходящихся в вынесенной вершине V с горизонтальной касательной в вершине (обобщение val/valik в OrdoLab).',
    semanticTermId: 'val',
    inputParams: [
      {
        key: 'protrusionRatio',
        label: 'Выступ / высота (w / H)',
        type: 'number',
        min: 0.1,
        max: 1.4,
        step: 0.02,
        defaultValue: 0.5,
        unitKind: 'ratio',
        description: 'Отношение максимального выступа вала к высоте H (0.5 — классический полукруглый вал)',
      },
      {
        key: 'apexSplit',
        label: 'Положение вершины по Y',
        type: 'number',
        min: 0.2,
        max: 0.8,
        step: 0.02,
        defaultValue: 0.5,
        unitKind: 'ratio',
        description: 'Доля высоты от верха до наиболее выступающей точки V',
      },
      {
        key: 'bulgeRight',
        label: 'Выступ вправо',
        type: 'boolean',
        min: 0,
        max: 1,
        step: 1,
        defaultValue: true,
        unitKind: 'flag',
        description: 'Направление выступа профиля (вправо от оси или влево)',
      },
    ],
    dependentQuantities: [
      { key: 'protrusionMm', label: 'Выступ вала', formula: 'H · (w / H)' },
    ],
    declarativeOps: [
      '1. Задать вершину выступа V на расстоянии w от оси на высоте H·split.',
      '2. Построить верхнюю четвертную дугу A → V.',
      '3. Построить нижнюю четвертную дугу V → B с непрерывной вертикальной касательной в V.',
    ],
    admissibilityRules: ['|ΔY| > 0', 'w / H ∈ [0.08, 1.5]'],
    status: 'ready',
    handlerId: 'val_two_quarters',
  },
  {
    id: 'ogee_two_relo_arcs',
    version: '1.0.0',
    name: 'Гусёк / Каблучок (дуги Рело)',
    differentiatingFeature: 'Две встречные дуги треугольника Рело 60°',
    geometricPrinciple:
      'Классическое построение Виньолы / OrdoLab: между A и B выбирается точка перегиба K, на отрезках AK и KB строятся два разнонаправленных равносторонних треугольника Рело с центрами O₁ и O₂.',
    semanticTermId: 'kabluchok',
    inputParams: [
      {
        key: 'splitX',
        label: 'Перегиб по X (доля)',
        type: 'number',
        min: 0.2,
        max: 0.8,
        step: 0.02,
        defaultValue: 0.5,
        unitKind: 'ratio',
        description: 'Горизонтальная доля положения точки перегиба K между A и B',
      },
      {
        key: 'splitY',
        label: 'Перегиб по Y (доля)',
        type: 'number',
        min: 0.2,
        max: 0.8,
        step: 0.02,
        defaultValue: 0.5,
        unitKind: 'ratio',
        description: 'Вертикальная доля положения точки перегиба K между A и B',
      },
      {
        key: 'firstLeft',
        label: 'Верхняя дуга выпукла (каблучок)',
        type: 'boolean',
        min: 0,
        max: 1,
        step: 1,
        defaultValue: true,
        unitKind: 'flag',
        description: 'Да — каблучок (верх выпуклый), Нет — гусёк (верх вогнутый)',
      },
    ],
    dependentQuantities: [
      { key: 'variant', label: 'Тип профиля', formula: 'Каблучок / Гусёк' },
    ],
    declarativeOps: [
      '1. Разделить перепад (ΔX, ΔY) точкой перегиба K(splitX, splitY).',
      '2. На хорде AK построить первую дугу Рело 60° с центром O₁.',
      '3. На хорде KB построить встречную дугу Рело 60° с центром O₂.',
    ],
    admissibilityRules: ['|AB| > 0', 'splitX, splitY ∈ [0.15, 0.85]'],
    status: 'ready',
    handlerId: 'ogee_two_relo_arcs',
  },
  {
    id: 'ogee_two_tangent_arcs',
    version: '1.0.0',
    name: 'Гусёк / Каблучок (C¹-дуги)',
    differentiatingFeature: 'Две встречные круговые дуги с общей касательной (C¹)',
    geometricPrinciple:
      'В точке перегиба K задаётся направление общей касательной; центры O₁ и O₂ определяются однозначно как пересечения перпендикуляра к касательной с серединными перпендикулярами хорд AK и KB.',
    semanticTermId: 'gusek',
    inputParams: [
      {
        key: 'inflectionU',
        label: 'Положение K вдоль хорды',
        type: 'number',
        min: 0.2,
        max: 0.8,
        step: 0.02,
        defaultValue: 0.5,
        unitKind: 'ratio',
        description: 'Параметр положения точки перегиба вдоль хорды AB',
      },
      {
        key: 'inflectionV',
        label: 'Смещение K от хорды',
        type: 'number',
        min: -0.45,
        max: 0.45,
        step: 0.02,
        defaultValue: 0,
        unitKind: 'ratio',
        description: 'Поперечное смещение точки перегиба в долях длины хорды',
      },
      {
        key: 'tangentOffsetDeg',
        label: 'Наклон касательной в K (°)',
        type: 'number',
        min: -75,
        max: 75,
        step: 1,
        defaultValue: 22,
        unitKind: 'deg',
        description: 'Угол общей касательной в точке перегиба K относительно хорды AB',
      },
    ],
    dependentQuantities: [
      { key: 'r1Mm', label: 'Радиус R₁', formula: 'Пересечение нормали и биссектрисы AK' },
      { key: 'r2Mm', label: 'Радиус R₂', formula: 'Пересечение нормали и биссектрисы KB' },
    ],
    declarativeOps: [
      '1. Разместить точку перегиба K и провести луч касательной под углом θ.',
      '2. Восстановить нормаль к касательной в точке K.',
      '3. Найти центр O₁ на пересечении нормали и серединного перпендикуляра AK.',
      '4. Найти центр O₂ на пересечении нормали и серединного перпендикуляра KB.',
    ],
    admissibilityRules: ['|AB| > 0', 'Противоположный знак кривизны дуг', 'Каждая дуга < 180°'],
    status: 'ready',
    handlerId: 'ogee_two_tangent_arcs',
  },
  {
    id: 'scotia_two_arcs',
    version: '1.0.0',
    name: 'Скоция (2 сопряжённые дуги)',
    differentiatingFeature: 'C-образная выемка из двух C¹-сопряжённых дуг окружностей',
    geometricPrinciple:
      'Обобщение скоции (Виньола: R₁ = H/3, R₂ = 2H/3): две однонаправленные дуги с общей касательной в промежуточной точке K.',
    semanticTermId: 'skocia',
    inputParams: [
      {
        key: 'junctionU',
        label: 'Положение стыка K вдоль хорды',
        type: 'number',
        min: 0.18,
        max: 0.82,
        step: 0.02,
        defaultValue: 0.35,
        unitKind: 'ratio',
        description: 'Доля вдоль хорды AB до точки сопряжения дуг',
      },
      {
        key: 'junctionV',
        label: 'Глубина K от хорды',
        type: 'number',
        min: -0.75,
        max: 0.75,
        step: 0.02,
        defaultValue: -0.25,
        unitKind: 'ratio',
        description: 'Смещение точки K по нормали к хорде AB',
      },
      {
        key: 'tangentOffsetDeg',
        label: 'Наклон касательной в K (°)',
        type: 'number',
        min: -75,
        max: 75,
        step: 1,
        defaultValue: 12,
        unitKind: 'deg',
        description: 'Угол общей касательной в точке стыка K относительно хорды',
      },
    ],
    dependentQuantities: [
      { key: 'r1Mm', label: 'Радиус R₁', formula: 'По нормали и AK' },
      { key: 'r2Mm', label: 'Радиус R₂', formula: 'По нормали и KB' },
    ],
    declarativeOps: [
      '1. Наметить стыковую точку K(u, v) на вогнутом или выпуклом контуре.',
      '2. Найти центры O₁ и O₂ на общей нормали в K.',
      '3. Сопрячь дуги A → K и K → B без излома касательной.',
    ],
    admissibilityRules: ['|AB| > 0', 'Одинаковый знак кривизны обеих дуг'],
    status: 'ready',
    handlerId: 'scotia_two_arcs',
  },
  {
    id: 'three_center_compound_arc',
    version: '1.0.0',
    name: 'Трёхцентровая составная кривая',
    differentiatingFeature: 'Построение тремя центрами (C¹-сопряжение 3 дуг)',
    geometricPrinciple:
      'Три последовательные дуги окружностей с центрами O₁, O₂, O₃, гладко сопряжённые в промежуточных узлах K₁ и K₂ (общие касательные на стыках).',
    semanticTermId: 'val',
    inputParams: [
      {
        key: 'u1',
        label: 'Узел K₁ вдоль хорды',
        type: 'number',
        min: 0.12,
        max: 0.65,
        step: 0.02,
        defaultValue: 0.28,
        unitKind: 'ratio',
        description: 'Положение первого узла сопряжения вдоль хорды AB',
      },
      {
        key: 'v1',
        label: 'Смещение K₁ от хорды',
        type: 'number',
        min: -0.65,
        max: 0.65,
        step: 0.02,
        defaultValue: 0.24,
        unitKind: 'ratio',
        description: 'Поперечное смещение узла K₁ относительно хорды AB',
      },
      {
        key: 'u2',
        label: 'Узел K₂ вдоль хорды',
        type: 'number',
        min: 0.35,
        max: 0.88,
        step: 0.02,
        defaultValue: 0.72,
        unitKind: 'ratio',
        description: 'Положение второго узла сопряжения вдоль хорды AB',
      },
      {
        key: 'v2',
        label: 'Смещение K₂ от хорды',
        type: 'number',
        min: -0.65,
        max: 0.65,
        step: 0.02,
        defaultValue: 0.24,
        unitKind: 'ratio',
        description: 'Поперечное смещение узла K₂ относительно хорды AB',
      },
      {
        key: 'tangent1OffsetDeg',
        label: 'Касательная в K₁ (°)',
        type: 'number',
        min: -70,
        max: 70,
        step: 1,
        defaultValue: 16,
        unitKind: 'deg',
        description: 'Угол общей касательной в узле K₁, однозначно задающий дуги 1, 2 и выходную касательную в K₂',
      },
    ],
    dependentQuantities: [
      { key: 'r1Mm', label: 'Радиус R₁ (центр O₁)', formula: 'По узлам A, K₁ и θ₁' },
      { key: 'r2Mm', label: 'Радиус R₂ (центр O₂)', formula: 'По узлам K₁, K₂ и θ₁' },
      { key: 'r3Mm', label: 'Радиус R₃ (центр O₃)', formula: 'По узлам K₂, B и выходной θ₂' },
    ],
    declarativeOps: [
      '1. Задать промежуточные узлы K₁ и K₂ и касательную θ₁ в K₁.',
      '2. Вычислить центр O₁ для дуги A → K₁ и центр O₂ для дуги K₁ → K₂ на общей нормали.',
      '3. Определить выходную касательную θ₂ дуги 2 в точке K₂.',
      '4. Вычислить центр O₃ на нормали к θ₂ и серединном перпендикуляре K₂B для дуги K₂ → B.',
    ],
    admissibilityRules: ['|AB| > 0', 'u₂ − u₁ ≥ 0.14', 'Все три дуги < 180° с невырожденными радиусами'],
    status: 'ready',
    handlerId: 'three_center_compound_arc',
  },
  {
    id: 'skocia_french_treatise',
    version: '1.0.0',
    name: 'Скоция (французский трактат, 4 центра)',
    differentiatingFeature:
      'Четыре C¹-сопряжённые дуги (TK, KH, HL, Lt) через перпендикуляры и серединный перпендикуляр ZQ',
    geometricPrinciple:
      'Классическое построение из французского трактата между горизонталями XT (верх) и mt (низ): центр i первой четверти окружности TK опускается на 1/3 высоты XN, центр O второй дуги KH смещается на iO = 1/3·Ki, дуга KH откладывает долю четверти окружности TK, центр Z откладывается на продолжении HO на OZ = 1/4·OH, отрезок tQ = HZ задаёт хорду ZQ, а пересечение серединного перпендикуляра ZQ с вертикалью tO′ даёт центр O′ и точку сопряжения L на луче O′Z.',
    semanticTermId: 'skocia',
    inputParams: [
      {
        key: 'khArcFrac',
        label: 'Доля дуги KH от четверти TK',
        type: 'number',
        min: 0.15,
        max: 0.65,
        step: 0.05,
        defaultValue: 0.5,
        unitKind: 'ratio',
        description:
          'По тексту трактата arc KH = 1/2 arc TK (45°); на чертеже допускается уточнение от 1/3 до 1/2',
      },
    ],
    dependentQuantities: [
      { key: 'r1', label: 'Радиус iT = iK', formula: 'dyDown / 3' },
      { key: 'r2', label: 'Радиус OK = OH', formula: 'r1 + r1 / 3' },
      { key: 'r3', label: 'Радиус ZH = ZL = tQ', formula: 'r2 + r2 / 4' },
    ],
    declarativeOps: [
      '1. r1 = dyDown / 3; опустить i от T на r1, K сдвинуть на r1 внутрь.',
      '2. Сместить центр O от i наружу на r1 / 3; r2 = |OK|.',
      '3. Повернуть луч OK вокруг O на 90°·khArcFrac → точка H.',
      '4. Продолжить HO за O на OZ = r2 / 4 → центр Z; r3 = |HZ|.',
      '5. Отложить от t вверх вертикаль tQ = r3; провести серединный перпендикуляр к ZQ до пересечения с tQ → центр O′.',
      '6. На продолжении O′Z на расстоянии r3 от Z получить L и провести 4 дуги TK, KH, HL, Lt.',
    ],
    declarativeSteps: [
      { op: 'require', left: 'dyDown', cmp: '>', right: 0.1, reason: 'Точка T должна быть выше точки t' },
      { op: 'point_start', id: 'T' },
      { op: 'point_end', id: 't' },
      { op: 'set_var', var: 'r1', value: 'dyDown / 3' },
      { op: 'point_offset', from: 'T', dx: 0, dy: '-r1', id: 'i', kind: 'center' },
      { op: 'point_offset', from: 'i', dx: '-dirX * r1', dy: 0, id: 'K', kind: 'knot' },
      { op: 'point_offset', from: 'i', dx: 'dirX * r1 / 3', dy: 0, id: 'O', kind: 'center' },
      { op: 'measure_dist', a: 'O', b: 'K', var: 'r2' },
      {
        op: 'point_polar',
        center: 'O',
        ref: 'K',
        angleDeg: 'dirX * 90 * khArcFrac',
        radius: 'r2',
        id: 'H',
        kind: 'knot',
      },
      { op: 'point_along', from: 'H', to: 'O', beyond: true, dist: 'r2 / 4', id: 'Z', kind: 'center' },
      { op: 'measure_dist', a: 'H', b: 'Z', var: 'r3' },
      { op: 'point_offset', from: 't', dx: 0, dy: 'r3', id: 'Q', kind: 'aux' },
      {
        op: 'require',
        left: 'Z.y - Q.y',
        cmp: '>',
        right: 0.05,
        reason: 'Геометрически O′ должно располагаться выше Q (Z.y > Q.y)',
      },
      { op: 'midpoint', a: 'Z', b: 'Q', id: 'M', kind: 'aux' },
      { op: 'point_normal', from: 'Z', to: 'Q', t: 0.5, offset: 'r3', id: 'M_perp', kind: 'aux' },
      { op: 'intersect_lines', a1: 'M', a2: 'M_perp', b1: 't', b2: 'Q', id: 'O_prime', kind: 'center' },
      { op: 'point_along', from: 'O_prime', to: 'Z', beyond: true, dist: 'r3', id: 'L', kind: 'knot' },
      {
        op: 'require',
        left: '(L.x - H.x) * dirX',
        cmp: '>',
        right: 0.05,
        reason: 'Узел L должен смещаться от H в сторону конечной точки t',
      },
      {
        op: 'require',
        left: 'H.y - L.y',
        cmp: '>',
        right: 0.05,
        reason: 'Узел L должен располагаться ниже узла H',
      },
      {
        op: 'require',
        left: '(t.x - L.x) * dirX',
        cmp: '>',
        right: 0.05,
        reason: 'Узел L должен предшествовать конечной точке t',
      },
      { op: 'aux_line', from: 'Z', to: 'Q', kind: 'construction' },
      { op: 'aux_line', from: 'M', to: 'O_prime', kind: 'construction' },
      { op: 'aux_line', from: 't', to: 'O_prime', kind: 'construction' },
      { op: 'emit_center_arc', center: 'i', from: 'T', to: 'K', direction: 'minor' },
      { op: 'emit_center_arc', center: 'O', from: 'K', to: 'H', direction: 'minor' },
      { op: 'emit_center_arc', center: 'Z', from: 'H', to: 'L', direction: 'minor' },
      { op: 'emit_center_arc', center: 'O_prime', from: 'L', to: 't', direction: 'minor' },
    ],
    admissibilityRules: ['dyDown > 0', 'Z.y > Q.y (центр O′ выше Q)', 'Монотонный переход H → L → t без возвратной петли'],
    documentedDimensions: [
      { label: 'Xy', value: '1/3 XN' },
      { label: 'iO', value: '1/3 Ki' },
      { label: 'arc KH', value: '1/2 arc TK (45°)' },
      { label: 'OZ', value: '1/4 OH' },
      { label: 'HZ', value: 'tQ' },
    ],
    status: 'ready',
  },
  {
    id: 'arc_center_perp_bisector_horizontal_end',
    version: '1.0.0',
    name: 'Дуга AB с центром на серединном перпендикуляре и горизонтали через B',
    differentiatingFeature:
      'Центр F находится как пересечение серединного перпендикуляра к хорде AB и горизонтальной прямой d через точку B',
    geometricPrinciple:
      'Даны точки A=start и B=end. Строится середина C отрезка AB. Через C проводится прямая, перпендикулярная AB: берётся точка N = C + chord * n, где n — левая единичная нормаль к AB. Через B проводится горизонтальная прямая d с вспомогательной точкой H = B + (1, 0). Пересечение прямых C-N и B-H даёт центр F. Так как F лежит на серединном перпендикуляре к AB, выполняется FA = FB, поэтому дуга AB строится из центра F радиусом FA как малая дуга.',
    inputParams: [],
    dependentQuantities: [
      {
        key: 'radius',
        label: 'Радиус дуги FA',
        formula: 'distance(F, start)',
      },
    ],
    declarativeOps: [
      'C = midpoint(start, end)',
      'N = C + chord * left_normal(start -> end)',
      'H = end + (1, 0)',
      'F = intersect(line C-N, line end-H)',
      'Arc = center_arc(center=F, from=start, to=end, minor)',
    ],
    declarativeSteps: [
      {
        op: 'require',
        left: 'chord',
        cmp: '>',
        right: 0.001,
        reason: 'Точки A и B не должны совпадать',
      },
      {
        op: 'require',
        left: 'absDx',
        cmp: '>',
        right: 0.001,
        reason:
          'Хорда AB не должна быть вертикальной, иначе горизонталь через B параллельна серединному перпендикуляру',
      },
      { op: 'midpoint', a: 'start', b: 'end', id: 'C' },
      {
        op: 'point_normal',
        from: 'start',
        to: 'end',
        t: 0.5,
        offset: 'chord',
        id: 'N',
      },
      {
        op: 'point_offset',
        from: 'end',
        dx: 1,
        dy: 0,
        id: 'H',
        kind: 'aux',
      },
      {
        op: 'intersect_lines',
        a1: 'C',
        a2: 'N',
        b1: 'end',
        b2: 'H',
        id: 'F',
        kind: 'center',
      },
      { op: 'aux_line', from: 'C', to: 'F', kind: 'construction' },
      { op: 'aux_line', from: 'F', to: 'end', kind: 'construction' },
      { op: 'aux_line', from: 'F', to: 'start', kind: 'radius' },
      {
        op: 'emit_center_arc',
        center: 'F',
        from: 'start',
        to: 'end',
        direction: 'minor',
      },
    ],
    admissibilityRules: [
      'Точки start и end не совпадают',
      'absDx > 0.001: хорда не вертикальна, чтобы существовало конечное пересечение с горизонталью через end',
      'Если AB горизонтальна, F совпадает с серединой C; дуга является полуокружностью и метод остаётся применимым',
    ],
    documentedDimensions: [
      { label: 'A', value: 'start' },
      { label: 'B', value: 'end' },
      { label: 'C', value: 'середина AB' },
      { label: 'd', value: 'горизонтальная прямая через B' },
      { label: 'F', value: 'd ∩ перпендикуляр из C к AB' },
    ],
    status: 'ready',
  },
  // Treatise Fig. 9 test cases (Section 10) — preserved transparently without fabricating missing constraints
  {
    id: 'val_treatise_fig9_v1',
    version: '1.0.0',
    name: 'Вал (трактат, рис. 9 — способ 1)',
    differentiatingFeature: 'Построение с одним центром дуги (источник: «Построение обломов», рис. 9)',
    geometricPrinciple:
      'Конструкция вала из трактата с использованием одного центра дуги и базовыми размерами AB = 7 п., BC = 5 п.',
    semanticTermId: 'val',
    inputParams: [],
    dependentQuantities: [],
    declarativeOps: [
      '1. Зафиксировать исходные размеры из текста трактата: AB = 7 п., BC = 5 п.',
      '2. Требуется чертёж рис. 9 для однозначного определения положения точек A, B, C и центра дуги.',
    ],
    admissibilityRules: ['Ожидает уточнения геометрических условий по рисунку 9'],
    source: {
      printed: {
        title: 'Построение обломов (раздел «Вал»)',
        pages: 'рис. 9, вариант 1',
      },
    },
    documentedDimensions: [
      { label: 'AB', value: '7 парт' },
      { label: 'BC', value: '5 парт' },
    ],
    status: 'incomplete_source',
    missingConditions: [
      'Не указано взаимное расположение и направление отрезков AB и BC на рис. 9 (какой из них вертикаль высоты, а какой — горизонталь выступа).',
      'Не приведено правило построения единственного центра дуги (на пересечении каких лучей или перпендикуляров он находится).',
      'Для анализа 1-центровых дуг уже доступен полный математический метод «Круговая дуга (1 центр)».',
    ],
  },
  {
    id: 'val_treatise_fig9_v2',
    version: '1.0.0',
    name: 'Вал (трактат, рис. 9 — способ 2)',
    differentiatingFeature: 'Альтернативное построение с доп. геометрическими точками (рис. 9)',
    geometricPrinciple:
      'Второй способ построения вала на рисунке 9 с использованием дополнительных вспомогательных точек.',
    semanticTermId: 'val',
    inputParams: [],
    dependentQuantities: [],
    declarativeOps: [
      '1. Зафиксированы размерные зависимости трактата для рис. 9.',
      '2. Недостаточно координатных связей для однозначного восстановления без графики рис. 9.',
    ],
    admissibilityRules: ['Ожидает уточнения геометрических условий по рисунку 9'],
    source: {
      printed: {
        title: 'Построение обломов (раздел «Вал»)',
        pages: 'рис. 9, вариант 2',
      },
    },
    documentedDimensions: [
      { label: 'AB', value: '7 парт' },
      { label: 'BC', value: '5 парт' },
      { label: 'Ab', value: '6½ парт' },
      { label: 'Aa', value: '3 парты' },
    ],
    status: 'incomplete_source',
    missingConditions: [
      'Не задана геометрическая привязка точки b (почему Ab = 6½ п. при AB = 7 п. и под каким углом расположена линия Ab).',
      'Не задано расположение вспомогательной точки a относительно A, B, C (вертикаль, горизонталь или наклонная хорда).',
      'Не указано, какие именно дуги и с какими центрами/касательными образуют контур во 2-м варианте.',
    ],
  },
  {
    id: 'val_treatise_fig9_v3',
    version: '1.0.0',
    name: 'Вал (трактат, рис. 9 — способ 3, 3 центра)',
    differentiatingFeature: 'Составное построение с тремя центрами a, g, e (рис. 9)',
    geometricPrinciple:
      'Вал из трёх сопряжённых дуг: центр a для дуги Aa, центр g для дуги ad и центр e для дуги dc.',
    semanticTermId: 'val',
    inputParams: [],
    dependentQuantities: [],
    declarativeOps: [
      '1. Дуга 1 (Aa): центр в точке a.',
      '2. Дуга 2 (ad): центр в точке g.',
      '3. Дуга 3 (dc): центр в точке e.',
    ],
    admissibilityRules: ['Ожидает уточнения геометрических условий по рисунку 9'],
    source: {
      printed: {
        title: 'Построение обломов (раздел «Вал»)',
        pages: 'рис. 9, вариант 3',
      },
    },
    documentedDimensions: [
      { label: 'AB', value: '7 парт' },
      { label: 'BC', value: '5 парт' },
      { label: 'Ab', value: '6½ парт' },
      { label: 'Aa', value: '3 парты' },
      { label: 'Ca = ce = ed', value: '3 парты' },
      { label: 'cd', value: '5 парт' },
      { label: 'af', value: '3 парты' },
    ],
    status: 'incomplete_source',
    missingConditions: [
      'Указано «центр a для дуги Aa», однако точка a не может лежать одновременно на конце дуги (радиус должен быть ненулевым, либо обозначение на рис. 9 различает строчную/прописную точку A и центр a, либо хорда дуги отличается от центра).',
      'Не приведено правило построения точки g (центра дуги ad) и точки f (при af = 3 п.) на рис. 9.',
      'Не указана ориентация отрезков Ca, ce, ed и cd (углы между ними и относительно осей A-B-C).',
      'Для анализа произвольных трёхцентровых сопряжённых кривых в системе уже доступен полный метод «Трёхцентровая составная кривая».',
    ],
  },
];

export function sanitizeMethodSourceOverrides(
  raw: unknown
): Record<string, ElementSourceInfo | null> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, ElementSourceInfo | null> = {};
  for (const [id, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!id.trim()) continue;
    if (val === null) {
      result[id] = null;
    } else {
      const cleaned = sanitizeSourceInfo(val);
      if (cleaned) {
        result[id] = cleaned;
      }
    }
  }
  return result;
}

export function mergeConstructionMethods(
  builtIn: readonly ConstructionMethodSpec[],
  customMethods: readonly ConstructionMethodSpec[],
  sourceOverrides: Readonly<Record<string, ElementSourceInfo | null>> = {}
): ConstructionMethodSpec[] {
  return [...builtIn, ...customMethods].map((method) => {
    if (Object.prototype.hasOwnProperty.call(sourceOverrides, method.id)) {
      const override = sourceOverrides[method.id];
      if (override === null) {
        const { source: _removed, ...rest } = method;
        return rest;
      }
      const sanitized = sanitizeSourceInfo(override);
      if (sanitized) {
        return { ...method, source: sanitized };
      }
      const { source: _removed, ...rest } = method;
      return rest;
    }
    if (method.source) {
      const sanitized = sanitizeSourceInfo(method.source);
      if (sanitized) {
        return { ...method, source: sanitized };
      }
      const { source: _removed, ...rest } = method;
      return rest;
    }
    return method;
  });
}

export function normalizeImportedMethodsPayload(
  raw: unknown
):
  | { ok: true; methods: ConstructionMethodSpec[] }
  | { ok: false; error: string } {
  let candidates: unknown[];
  if (Array.isArray(raw)) {
    candidates = raw;
  } else if (
    raw &&
    typeof raw === 'object' &&
    Array.isArray((raw as { methods?: unknown }).methods)
  ) {
    candidates = (raw as { methods: unknown[] }).methods;
  } else if (raw && typeof raw === 'object') {
    candidates = [raw];
  } else {
    return { ok: false, error: 'Невалидный JSON метода построения.' };
  }

  if (candidates.length === 0) {
    return { ok: false, error: 'Список методов в JSON пуст.' };
  }

  const normalizedList: ConstructionMethodSpec[] = [];
  for (const item of candidates) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Каждый метод должен быть JSON-объектом.' };
    }
    const parsed = item as ConstructionMethodSpec;
    if (!parsed.id || !parsed.name || !parsed.differentiatingFeature) {
      return {
        ok: false,
        error: 'Требуются поля id, name и differentiatingFeature.',
      };
    }
    const cleanSource = sanitizeSourceInfo(parsed.source);
    const { source: _rawSource, ...restParsed } = parsed;
    normalizedList.push({
      ...restParsed,
      version: parsed.version || '1.0.0',
      inputParams: Array.isArray(parsed.inputParams) ? parsed.inputParams : [],
      dependentQuantities: Array.isArray(parsed.dependentQuantities)
        ? parsed.dependentQuantities
        : [],
      declarativeOps: Array.isArray(parsed.declarativeOps)
        ? parsed.declarativeOps
        : [],
      admissibilityRules: Array.isArray(parsed.admissibilityRules)
        ? parsed.admissibilityRules
        : [],
      ...(cleanSource ? { source: cleanSource } : {}),
      status:
        parsed.status === 'incomplete_source' ? 'incomplete_source' : 'ready',
    });
  }

  return { ok: true, methods: normalizedList };
}

