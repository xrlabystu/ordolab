import type { GeometryPrimitive, Point2D } from './cad-engine';
import {
  sampleSplineByArcLength,
  type SplineArcSample,
  type SplineNode,
} from './bezier-spline';
import {
  evaluateConstructionMethod,
  getDefaultMethodParams,
  type ConstructionMethodSpec,
  type EvaluatedConstruction,
} from './primitive-methods';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export interface AnalysisWeights {
  rmse: number;
  maxDeviation: number;
  areaDiff: number;
  tangent: number;
}

export interface AnalysisOptions {
  partMm: number;
  sampleCount: number;
  weights: AnalysisWeights;
  exactRmseThresholdParts?: number;
}

export const DEFAULT_ANALYSIS_WEIGHTS: AnalysisWeights = {
  rmse: 0.4,
  maxDeviation: 0.25,
  areaDiff: 0.15,
  tangent: 0.2,
};

export interface DivergenceSegment {
  onSpline: Point2D;
  onCandidate: Point2D;
  distMm: number;
}

export interface CurveComparisonMetrics {
  rmseMm: number;
  rmseParts: number;
  maxDeviationMm: number;
  maxDeviationParts: number;
  maxDeviationPair: DivergenceSegment;
  areaDiffMm2: number;
  areaDiffParts2: number;
  startTangentDiffDeg: number;
  endTangentDiffDeg: number;
  tangentDeviationDeg: number;
  boundaryErrorMm: number;
  score: number;
  divergenceSamples: DivergenceSegment[];
}

export type MatchQualityTier = 'exact' | 'good' | 'approximate' | 'insufficient';

export interface AnalyzedMethodResult {
  method: ConstructionMethodSpec;
  params: Record<string, number | boolean>;
  evaluation: EvaluatedConstruction;
  metrics: CurveComparisonMetrics;
  rank: number;
}

export interface AnalysisReport {
  results: AnalyzedMethodResult[];
  skippedIncomplete: ConstructionMethodSpec[];
  rejectedMethods: Array<{ method: ConstructionMethodSpec; reason: string }>;
  qualityTier: MatchQualityTier;
  isNearTie: boolean;
  nearTieMethodIds: string[];
  splineLengthMm: number;
  chordMm: number;
  analyzedAt: number;
}

interface ArcSample {
  point: Point2D;
  tangent: Point2D;
  s: number;
}

function normVec(x: number, y: number): Point2D {
  const len = Math.hypot(x, y);
  if (len < 1e-9) return { x: 1, y: 0 };
  return { x: x / len, y: y / len };
}

function angleBetweenVecDeg(a: Point2D, b: Point2D): number {
  const na = normVec(a.x, a.y);
  const nb = normVec(b.x, b.y);
  const dot = Math.min(1, Math.max(-1, na.x * nb.x + na.y * nb.y));
  return Math.acos(dot) * RAD_TO_DEG;
}

function pointOnEllipse(
  center: Point2D,
  rx: number,
  ry: number,
  rad: number
): Point2D {
  return {
    x: center.x + rx * Math.cos(rad),
    y: center.y + ry * Math.sin(rad),
  };
}

function sampleSinglePrimitiveDense(
  prim: GeometryPrimitive,
  subSteps = 40
): Array<{ point: Point2D; tangent: Point2D }> {
  if (prim.kind === 'line') {
    const tan = normVec(prim.end.x - prim.start.x, prim.end.y - prim.start.y);
    const pts: Array<{ point: Point2D; tangent: Point2D }> = [];
    const steps = Math.max(4, Math.min(16, subSteps));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      pts.push({
        point: {
          x: prim.start.x + (prim.end.x - prim.start.x) * t,
          y: prim.start.y + (prim.end.y - prim.start.y) * t,
        },
        tangent: tan,
      });
    }
    return pts;
  }

  if (prim.kind === 'arc' && prim.center && prim.radius !== undefined) {
    const r = prim.radius;
    const a1Deg = prim.startAngleDeg ?? 0;
    const a2Deg = prim.endAngleDeg ?? 90;
    let spanDeg = (a2Deg - a1Deg + 360) % 360;
    if (spanDeg < 1e-5) spanDeg = 360;

    const pAtA1 = {
      x: prim.center.x + r * Math.cos(a1Deg * DEG_TO_RAD),
      y: prim.center.y + r * Math.sin(a1Deg * DEG_TO_RAD),
    };
    const pAtA2 = {
      x: prim.center.x + r * Math.cos(a2Deg * DEG_TO_RAD),
      y: prim.center.y + r * Math.sin(a2Deg * DEG_TO_RAD),
    };
    const isForwardCcw =
      Math.hypot(pAtA1.x - prim.start.x, pAtA1.y - prim.start.y) <=
      Math.hypot(pAtA2.x - prim.start.x, pAtA2.y - prim.start.y);

    const pts: Array<{ point: Point2D; tangent: Point2D }> = [];
    for (let i = 0; i <= subSteps; i++) {
      const frac = i / subSteps;
      const deg = isForwardCcw
        ? a1Deg + spanDeg * frac
        : a2Deg - spanDeg * frac;
      const rad = deg * DEG_TO_RAD;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      pts.push({
        point: {
          x: prim.center.x + r * cos,
          y: prim.center.y + r * sin,
        },
        tangent: isForwardCcw
          ? { x: -sin, y: cos }
          : { x: sin, y: -cos },
      });
    }
    return pts;
  }

  if (
    prim.kind === 'ellipse' &&
    prim.center &&
    prim.rx !== undefined &&
    prim.ry !== undefined
  ) {
    const { center, rx, ry } = prim;
    const a1Deg = prim.startAngleDeg ?? 0;
    const a2Deg = prim.endAngleDeg ?? 90;
    let spanDeg = (a2Deg - a1Deg + 360) % 360;
    if (spanDeg < 1e-5) spanDeg = 360;

    const pAtA1 = pointOnEllipse(center, rx, ry, a1Deg * DEG_TO_RAD);
    const pAtA2 = pointOnEllipse(center, rx, ry, a2Deg * DEG_TO_RAD);
    const isForwardCcw =
      Math.hypot(pAtA1.x - prim.start.x, pAtA1.y - prim.start.y) <=
      Math.hypot(pAtA2.x - prim.start.x, pAtA2.y - prim.start.y);

    const pts: Array<{ point: Point2D; tangent: Point2D }> = [];
    for (let i = 0; i <= subSteps; i++) {
      const frac = i / subSteps;
      const deg = isForwardCcw
        ? a1Deg + spanDeg * frac
        : a2Deg - spanDeg * frac;
      const rad = deg * DEG_TO_RAD;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const tan = isForwardCcw
        ? normVec(-rx * sin, ry * cos)
        : normVec(rx * sin, -ry * cos);
      pts.push({
        point: {
          x: center.x + rx * cos,
          y: center.y + ry * sin,
        },
        tangent: tan,
      });
    }
    return pts;
  }

  // Fallback for polyline/spline
  const tan = normVec(prim.end.x - prim.start.x, prim.end.y - prim.start.y);
  return [
    { point: prim.start, tangent: tan },
    { point: prim.end, tangent: tan },
  ];
}

export function samplePrimitivesByArcLength(
  primitives: GeometryPrimitive[],
  sampleCount = 120
): { samples: ArcSample[]; totalLength: number; densePoints: Point2D[] } {
  if (primitives.length === 0) {
    return { samples: [], totalLength: 0, densePoints: [] };
  }

  const raw: ArcSample[] = [];
  let cumS = 0;
  let lastPt: Point2D | null = null;

  for (let i = 0; i < primitives.length; i++) {
    const segPts = sampleSinglePrimitiveDense(primitives[i], 48);
    for (let j = 0; j < segPts.length; j++) {
      if (i > 0 && j === 0) continue;
      const entry = segPts[j];
      if (lastPt) {
        cumS += Math.hypot(entry.point.x - lastPt.x, entry.point.y - lastPt.y);
      }
      raw.push({
        point: entry.point,
        tangent: entry.tangent,
        s: cumS,
      });
      lastPt = entry.point;
    }
  }

  const totalLength = cumS;
  if (raw.length === 0) {
    return { samples: [], totalLength: 0, densePoints: [] };
  }

  const count = Math.max(2, sampleCount);
  const samples: ArcSample[] = [];
  if (totalLength < 1e-7) {
    for (let i = 0; i < count; i++) {
      samples.push({ ...raw[0], s: 0 });
    }
    return { samples, totalLength: 0, densePoints: raw.map((r) => r.point) };
  }

  let cursor = 0;
  for (let i = 0; i < count; i++) {
    const targetS = (i / (count - 1)) * totalLength;
    while (cursor < raw.length - 2 && raw[cursor + 1].s < targetS) {
      cursor++;
    }
    const a = raw[cursor];
    const b = raw[Math.min(raw.length - 1, cursor + 1)];
    const span = Math.max(1e-9, b.s - a.s);
    const alpha = Math.min(1, Math.max(0, (targetS - a.s) / span));
    samples.push({
      point: {
        x: a.point.x + (b.point.x - a.point.x) * alpha,
        y: a.point.y + (b.point.y - a.point.y) * alpha,
      },
      tangent: normVec(
        a.tangent.x + (b.tangent.x - a.tangent.x) * alpha,
        a.tangent.y + (b.tangent.y - a.tangent.y) * alpha
      ),
      s: targetS,
    });
  }

  return { samples, totalLength, densePoints: raw.map((r) => r.point) };
}

function closestPointOnSegment(
  p: Point2D,
  a: Point2D,
  b: Point2D
): { point: Point2D; distSq: number } {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-12) {
    const dSq = (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
    return { point: a, distSq: dSq };
  }
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq));
  const q = { x: a.x + t * abx, y: a.y + t * aby };
  return { point: q, distSq: (p.x - q.x) ** 2 + (p.y - q.y) ** 2 };
}

function isAngleInsideCcwArc(
  angleDeg: number,
  startDeg: number,
  endDeg: number
): boolean {
  const norm = (d: number) => ((d % 360) + 360) % 360;
  const a = norm(angleDeg);
  const s = norm(startDeg);
  const e = norm(endDeg);
  const span = norm(e - s) || 360;
  const rel = norm(a - s);
  return rel <= span + 1e-5;
}

function closestPointOnPrimitive(
  p: Point2D,
  prim: GeometryPrimitive,
  fallbackSamples?: Point2D[]
): { point: Point2D; distSq: number } {
  if (prim.kind === 'line') {
    return closestPointOnSegment(p, prim.start, prim.end);
  }
  if (prim.kind === 'arc' && prim.center && prim.radius !== undefined) {
    const vx = p.x - prim.center.x;
    const vy = p.y - prim.center.y;
    const distToCenter = Math.hypot(vx, vy);
    if (distToCenter > 1e-7) {
      const angDeg = Math.atan2(vy, vx) * RAD_TO_DEG;
      if (
        isAngleInsideCcwArc(
          angDeg,
          prim.startAngleDeg ?? 0,
          prim.endAngleDeg ?? 90
        )
      ) {
        const q = {
          x: prim.center.x + (prim.radius * vx) / distToCenter,
          y: prim.center.y + (prim.radius * vy) / distToCenter,
        };
        return { point: q, distSq: (p.x - q.x) ** 2 + (p.y - q.y) ** 2 };
      }
    }
    const dStart = (p.x - prim.start.x) ** 2 + (p.y - prim.start.y) ** 2;
    const dEnd = (p.x - prim.end.x) ** 2 + (p.y - prim.end.y) ** 2;
    return dStart <= dEnd
      ? { point: prim.start, distSq: dStart }
      : { point: prim.end, distSq: dEnd };
  }

  // Ellipse / spline via dense polyline segments
  const pts =
    fallbackSamples ?? sampleSinglePrimitiveDense(prim, 48).map((s) => s.point);
  let best = { point: prim.start, distSq: Infinity };
  for (let i = 0; i < pts.length - 1; i++) {
    const hit = closestPointOnSegment(p, pts[i], pts[i + 1]);
    if (hit.distSq < best.distSq) {
      best = hit;
    }
  }
  return best;
}

function closestPointOnPolyline(
  p: Point2D,
  poly: Point2D[]
): { point: Point2D; distSq: number } {
  if (poly.length === 0) return { point: p, distSq: Infinity };
  if (poly.length === 1) {
    return {
      point: poly[0],
      distSq: (p.x - poly[0].x) ** 2 + (p.y - poly[0].y) ** 2,
    };
  }
  let best = { point: poly[0], distSq: Infinity };
  for (let i = 0; i < poly.length - 1; i++) {
    const hit = closestPointOnSegment(p, poly[i], poly[i + 1]);
    if (hit.distSq < best.distSq) {
      best = hit;
    }
  }
  return best;
}

export function compareCurveAgainstPrimitives(
  splineSamples: SplineArcSample[],
  splineDensePoints: Point2D[],
  splineTotalLength: number,
  primitives: GeometryPrimitive[],
  partMm: number,
  weights: AnalysisWeights = DEFAULT_ANALYSIS_WEIGHTS
): CurveComparisonMetrics {
  const safePart = Math.max(0.01, partMm);
  const candSampled = samplePrimitivesByArcLength(
    primitives,
    splineSamples.length
  );
  const primDenseCache = primitives.map((pr) =>
    pr.kind === 'ellipse'
      ? sampleSinglePrimitiveDense(pr, 48).map((s) => s.point)
      : undefined
  );

  const forwardDists: number[] = [];
  const divergenceSamples: DivergenceSegment[] = [];
  let sumSqForward = 0;
  let maxDist = 0;
  let maxPair: DivergenceSegment = {
    onSpline: splineSamples[0]?.point ?? { x: 0, y: 0 },
    onCandidate: candSampled.samples[0]?.point ?? { x: 0, y: 0 },
    distMm: 0,
  };

  for (let i = 0; i < splineSamples.length; i++) {
    const pt = splineSamples[i].point;
    let bestPt = pt;
    let bestDistSq = Infinity;
    for (let j = 0; j < primitives.length; j++) {
      const hit = closestPointOnPrimitive(pt, primitives[j], primDenseCache[j]);
      if (hit.distSq < bestDistSq) {
        bestDistSq = hit.distSq;
        bestPt = hit.point;
      }
    }
    const d = Math.sqrt(bestDistSq);
    forwardDists.push(d);
    sumSqForward += bestDistSq;
    divergenceSamples.push({
      onSpline: pt,
      onCandidate: bestPt,
      distMm: d,
    });
    if (d > maxDist) {
      maxDist = d;
      maxPair = { onSpline: pt, onCandidate: bestPt, distMm: d };
    }
  }

  const backwardDists: number[] = [];
  let sumSqBackward = 0;
  for (let i = 0; i < candSampled.samples.length; i++) {
    const pt = candSampled.samples[i].point;
    const hit = closestPointOnPolyline(pt, splineDensePoints);
    const d = Math.sqrt(hit.distSq);
    backwardDists.push(d);
    sumSqBackward += hit.distSq;
    if (d > maxDist) {
      maxDist = d;
      maxPair = { onSpline: hit.point, onCandidate: pt, distMm: d };
    }
  }

  const nF = Math.max(1, forwardDists.length);
  const nB = Math.max(1, backwardDists.length);
  const rmseMm = Math.sqrt(0.5 * (sumSqForward / nF + sumSqBackward / nB));

  // Symmetric geometric corridor area integral between curves (works for vertical & overhanging profiles)
  let areaF = 0;
  const dsF = splineTotalLength / Math.max(1, nF - 1);
  for (let i = 0; i < forwardDists.length - 1; i++) {
    areaF += 0.5 * (forwardDists[i] + forwardDists[i + 1]) * dsF;
  }
  let areaB = 0;
  const dsB = candSampled.totalLength / Math.max(1, nB - 1);
  for (let i = 0; i < backwardDists.length - 1; i++) {
    areaB += 0.5 * (backwardDists[i] + backwardDists[i + 1]) * dsB;
  }
  const areaDiffMm2 = 0.5 * (areaF + areaB);

  const sStartTan = splineSamples[0]?.tangent ?? { x: 0, y: -1 };
  const sEndTan =
    splineSamples[splineSamples.length - 1]?.tangent ?? { x: 0, y: -1 };
  const cStartTan = candSampled.samples[0]?.tangent ?? { x: 0, y: -1 };
  const cEndTan =
    candSampled.samples[candSampled.samples.length - 1]?.tangent ?? {
      x: 0,
      y: -1,
    };

  const startTangentDiffDeg = angleBetweenVecDeg(sStartTan, cStartTan);
  const endTangentDiffDeg = angleBetweenVecDeg(sEndTan, cEndTan);
  const tangentDeviationDeg = 0.5 * (startTangentDiffDeg + endTangentDiffDeg);

  const sStartPt = splineSamples[0]?.point ?? { x: 0, y: 0 };
  const sEndPt =
    splineSamples[splineSamples.length - 1]?.point ?? { x: 0, y: 0 };
  const cStartPt = primitives[0]?.start ?? sStartPt;
  const cEndPt = primitives[primitives.length - 1]?.end ?? sEndPt;
  const boundaryErrorMm = Math.max(
    Math.hypot(sStartPt.x - cStartPt.x, sStartPt.y - cStartPt.y),
    Math.hypot(sEndPt.x - cEndPt.x, sEndPt.y - cEndPt.y)
  );

  // Normalized composite score 0..100
  const charLength = Math.max(splineTotalLength, safePart * 2);
  const normRmse = rmseMm / Math.max(0.25 * safePart, 0.04 * charLength);
  const normMax = maxDist / Math.max(0.5 * safePart, 0.08 * charLength);
  const normArea =
    areaDiffMm2 / Math.max(0.25 * safePart * charLength, 0.04 * charLength * charLength);
  const normTan = tangentDeviationDeg / 35;

  const wSum =
    Math.max(
      1e-6,
      weights.rmse + weights.maxDeviation + weights.areaDiff + weights.tangent
    );
  const penalty =
    (weights.rmse * normRmse +
      weights.maxDeviation * normMax +
      weights.areaDiff * normArea +
      weights.tangent * normTan) /
    wSum;

  const score = Math.max(0, Math.min(100, 100 * Math.exp(-0.95 * penalty)));

  return {
    rmseMm,
    rmseParts: rmseMm / safePart,
    maxDeviationMm: maxDist,
    maxDeviationParts: maxDist / safePart,
    maxDeviationPair: maxPair,
    areaDiffMm2,
    areaDiffParts2: areaDiffMm2 / (safePart * safePart),
    startTangentDiffDeg,
    endTangentDiffDeg,
    tangentDeviationDeg,
    boundaryErrorMm,
    score,
    divergenceSamples,
  };
}

function nelderMeadMinimize(
  fn: (vec: number[]) => number,
  initial: number[],
  lower: number[],
  upper: number[],
  steps: number[],
  maxIter = 75
): { bestVec: number[]; bestVal: number } {
  const dim = initial.length;
  const clampVec = (v: number[]) =>
    v.map((val, idx) => Math.min(upper[idx], Math.max(lower[idx], val)));

  const simplex: Array<{ vec: number[]; val: number }> = [];
  const x0 = clampVec(initial);
  simplex.push({ vec: x0, val: fn(x0) });

  for (let i = 0; i < dim; i++) {
    const v = [...x0];
    const delta = steps[i] || Math.max(1e-3, (upper[i] - lower[i]) * 0.12);
    v[i] = v[i] + delta <= upper[i] ? v[i] + delta : v[i] - delta;
    const vc = clampVec(v);
    simplex.push({ vec: vc, val: fn(vc) });
  }

  for (let iter = 0; iter < maxIter; iter++) {
    simplex.sort((a, b) => a.val - b.val);
    const best = simplex[0];
    const worst = simplex[dim];
    const secondWorst = simplex[dim - 1];

    // Check convergence
    let spread = 0;
    for (let i = 0; i < dim; i++) {
      spread = Math.max(spread, Math.abs(worst.vec[i] - best.vec[i]));
    }
    if (spread < 1e-4) break;

    const centroid = new Array<number>(dim).fill(0);
    for (let j = 0; j < dim; j++) {
      for (let i = 0; i < dim; i++) {
        centroid[i] += simplex[j].vec[i];
      }
    }
    for (let i = 0; i < dim; i++) centroid[i] /= dim;

    // Reflection
    const xr = clampVec(
      centroid.map((c, i) => c + 1.0 * (c - worst.vec[i]))
    );
    const fr = fn(xr);

    if (fr >= best.val && fr < secondWorst.val) {
      simplex[dim] = { vec: xr, val: fr };
      continue;
    }

    if (fr < best.val) {
      const xe = clampVec(
        centroid.map((c, i) => c + 2.0 * (xr[i] - c))
      );
      const fe = fn(xe);
      simplex[dim] = fe < fr ? { vec: xe, val: fe } : { vec: xr, val: fr };
      continue;
    }

    // Contraction
    const xc = clampVec(
      centroid.map((c, i) => c + 0.5 * (worst.vec[i] - c))
    );
    const fc = fn(xc);
    if (fc < worst.val) {
      simplex[dim] = { vec: xc, val: fc };
      continue;
    }

    // Shrink
    for (let j = 1; j <= dim; j++) {
      simplex[j].vec = clampVec(
        simplex[j].vec.map((x, i) => best.vec[i] + 0.5 * (x - best.vec[i]))
      );
      simplex[j].val = fn(simplex[j].vec);
    }
  }

  simplex.sort((a, b) => a.val - b.val);
  return { bestVec: simplex[0].vec, bestVal: simplex[0].val };
}

function buildBooleanCombos(
  boolKeys: string[]
): Array<Record<string, boolean>> {
  if (boolKeys.length === 0) return [{}];
  const combos: Array<Record<string, boolean>> = [];
  const total = 1 << boolKeys.length;
  for (let mask = 0; mask < total; mask++) {
    const rec: Record<string, boolean> = {};
    for (let i = 0; i < boolKeys.length; i++) {
      rec[boolKeys[i]] = Boolean((mask >> i) & 1);
    }
    combos.push(rec);
  }
  return combos;
}

function computeSmartSeedsForMethod(
  method: ConstructionMethodSpec,
  splineSamples: SplineArcSample[],
  start: Point2D,
  end: Point2D
): Array<Record<string, number>> {
  const numParams = method.inputParams.filter((p) => p.type === 'number');
  if (numParams.length === 0) return [{}];

  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const chord = Math.max(1e-4, Math.hypot(dx, dy));
  const ux = dx / chord;
  const uy = dy / chord;
  const nx = -uy;
  const ny = ux;
  const chordAngleDeg = Math.atan2(dy, dx) * RAD_TO_DEG;

  const wrapDeg = (deg: number) => {
    let d = ((deg + 180) % 360 + 360) % 360 - 180;
    if (d > 90) d -= 180;
    if (d < -90) d += 180;
    return d;
  };

  if (method.id === 'three_center_compound_arc') {
    const pickAtFrac = (frac: number) => {
      const idx = Math.min(
        splineSamples.length - 1,
        Math.max(0, Math.round(frac * (splineSamples.length - 1)))
      );
      const s = splineSamples[idx];
      const rx = s.point.x - start.x;
      const ry = s.point.y - start.y;
      const u = (rx * ux + ry * uy) / chord;
      const v = (rx * nx + ry * ny) / chord;
      const tanDeg = Math.atan2(s.tangent.y, s.tangent.x) * RAD_TO_DEG;
      return {
        u: Math.min(0.88, Math.max(0.12, u)),
        v: Math.min(0.62, Math.max(-0.62, v)),
        tanOffset: Math.min(68, Math.max(-68, wrapDeg(tanDeg - chordAngleDeg))),
      };
    };
    const pA = pickAtFrac(0.3);
    const pB = pickAtFrac(0.7);
    const pA2 = pickAtFrac(0.22);
    const pB2 = pickAtFrac(0.78);
    return [
      {
        u1: Math.min(pA.u, pB.u - 0.16),
        v1: pA.v,
        u2: Math.max(pB.u, pA.u + 0.16),
        v2: pB.v,
        tangent1OffsetDeg: pA.tanOffset,
      },
      {
        u1: Math.min(pA2.u, pB2.u - 0.16),
        v1: pA2.v,
        u2: Math.max(pB2.u, pA2.u + 0.16),
        v2: pB2.v,
        tangent1OffsetDeg: pA2.tanOffset,
      },
      { u1: 0.28, v1: 0.24, u2: 0.72, v2: 0.24, tangent1OffsetDeg: 18 },
      { u1: 0.28, v1: -0.24, u2: 0.72, v2: -0.24, tangent1OffsetDeg: -18 },
    ];
  }

  if (method.id === 'ogee_two_tangent_arcs' || method.id === 'scotia_two_arcs') {
    const midIdx = Math.floor(splineSamples.length / 2);
    const mid = splineSamples[midIdx];
    const rx = mid.point.x - start.x;
    const ry = mid.point.y - start.y;
    const uMid = Math.min(0.8, Math.max(0.2, (rx * ux + ry * uy) / chord));
    const vMid = Math.min(0.6, Math.max(-0.6, (rx * nx + ry * ny) / chord));
    const tanDeg = Math.atan2(mid.tangent.y, mid.tangent.x) * RAD_TO_DEG;
    const tanOff = Math.min(72, Math.max(-72, wrapDeg(tanDeg - chordAngleDeg)));

    if (method.id === 'ogee_two_tangent_arcs') {
      return [
        { inflectionU: uMid, inflectionV: vMid, tangentOffsetDeg: tanOff },
        { inflectionU: 0.5, inflectionV: 0, tangentOffsetDeg: 25 },
        { inflectionU: 0.5, inflectionV: 0, tangentOffsetDeg: -25 },
      ];
    }

    const qIdx = Math.floor(splineSamples.length * 0.35);
    const qPt = splineSamples[qIdx];
    const qrx = qPt.point.x - start.x;
    const qry = qPt.point.y - start.y;
    const uQ = Math.min(0.8, Math.max(0.2, (qrx * ux + qry * uy) / chord));
    const vQ = Math.min(0.7, Math.max(-0.7, (qrx * nx + qry * ny) / chord));
    const qTan = wrapDeg(Math.atan2(qPt.tangent.y, qPt.tangent.x) * RAD_TO_DEG - chordAngleDeg);
    return [
      { junctionU: uQ, junctionV: vQ, tangentOffsetDeg: Math.min(72, Math.max(-72, qTan)) },
      { junctionU: uMid, junctionV: vMid, tangentOffsetDeg: tanOff },
      { junctionU: 0.35, junctionV: -0.28, tangentOffsetDeg: 14 },
      { junctionU: 0.35, junctionV: 0.28, tangentOffsetDeg: -14 },
    ];
  }

  if (method.id === 'val_two_quarters') {
    const totalH = Math.max(1e-4, Math.abs(start.y - end.y));
    let maxRight = 0;
    let maxRightYFrac = 0.5;
    let maxLeft = 0;
    let maxLeftYFrac = 0.5;
    for (const s of splineSamples) {
      const off = s.point.x - start.x;
      const yFrac = Math.min(0.8, Math.max(0.2, (start.y - s.point.y) / totalH));
      if (off > maxRight) {
        maxRight = off;
        maxRightYFrac = yFrac;
      }
      if (-off > maxLeft) {
        maxLeft = -off;
        maxLeftYFrac = yFrac;
      }
    }
    const rRatio = Math.min(1.35, Math.max(0.12, Math.max(maxRight, maxLeft) / totalH));
    const rSplit = maxRight >= maxLeft ? maxRightYFrac : maxLeftYFrac;
    return [
      { protrusionRatio: rRatio, apexSplit: rSplit },
      { protrusionRatio: 0.5, apexSplit: 0.5 },
    ];
  }

  // Generic coarse seeds across 1+ numeric params
  if (numParams.length === 1) {
    const p = numParams[0];
    const seeds: Array<Record<string, number>> = [];
    for (let k = 0; k <= 8; k++) {
      seeds.push({ [p.key]: p.min + ((p.max - p.min) * k) / 8 });
    }
    return seeds;
  }

  const def: Record<string, number> = {};
  for (const p of numParams) def[p.key] = Number(p.defaultValue);
  if (numParams.length === 0) return [def];

  const seeds: Array<Record<string, number>> = [def];
  for (const p of numParams) {
    seeds.push({ ...def, [p.key]: p.min + (p.max - p.min) * 0.25 });
    seeds.push({ ...def, [p.key]: p.min + (p.max - p.min) * 0.75 });
  }
  return seeds;
}

export async function analyzeSplineAgainstMethods(
  nodes: SplineNode[],
  methods: ConstructionMethodSpec[],
  options: AnalysisOptions,
  signal?: AbortSignal
): Promise<AnalysisReport> {
  const sampled = sampleSplineByArcLength(nodes, options.sampleCount, 180);
  const start = nodes[0].anchor;
  const end = nodes[nodes.length - 1].anchor;
  const chordMm = Math.hypot(end.x - start.x, end.y - start.y);

  const results: AnalyzedMethodResult[] = [];
  const skippedIncomplete: ConstructionMethodSpec[] = [];
  const rejectedMethods: Array<{ method: ConstructionMethodSpec; reason: string }> = [];

  for (const method of methods) {
    if (signal?.aborted) {
      throw new DOMException('Analysis aborted', 'AbortError');
    }
    await Promise.resolve();

    if (method.status === 'incomplete_source') {
      skippedIncomplete.push(method);
      continue;
    }

    const boolParams = method.inputParams.filter((p) => p.type === 'boolean');
    const numParams = method.inputParams.filter((p) => p.type === 'number');
    const boolCombos = buildBooleanCombos(boolParams.map((p) => p.key));
    const numSeeds = computeSmartSeedsForMethod(
      method,
      sampled.samples,
      start,
      end
    );

    let bestCandidate: {
      params: Record<string, number | boolean>;
      evaluation: EvaluatedConstruction;
      metrics: CurveComparisonMetrics;
    } | null = null;
    let lastRejection = 'Неприменима к текущим граничным точкам';

    const evaluateObjective = (
      vec: number[],
      boolAssignment: Record<string, boolean>
    ): {
      loss: number;
      params: Record<string, number | boolean>;
      evaluation: EvaluatedConstruction;
      metrics: CurveComparisonMetrics | null;
    } => {
      const fullParams: Record<string, number | boolean> = {
        ...getDefaultMethodParams(method),
        ...boolAssignment,
      };
      for (let i = 0; i < numParams.length; i++) {
        fullParams[numParams[i].key] = vec[i];
      }
      const ev = evaluateConstructionMethod(method, start, end, fullParams);
      if (!ev.valid || ev.primitives.length === 0) {
        if (ev.reason) lastRejection = ev.reason;
        return { loss: 1e9, params: fullParams, evaluation: ev, metrics: null };
      }
      const metrics = compareCurveAgainstPrimitives(
        sampled.samples,
        sampled.densePoints,
        sampled.totalLength,
        ev.primitives,
        options.partMm,
        options.weights
      );
      const loss =
        metrics.rmseMm +
        0.35 * metrics.maxDeviationMm +
        0.04 * metrics.tangentDeviationDeg * Math.max(0.2, options.partMm * 0.1);
      return { loss, params: fullParams, evaluation: ev, metrics };
    };

    for (const boolAssign of boolCombos) {
      if (numParams.length === 0) {
        const res = evaluateObjective([], boolAssign);
        if (res.metrics) {
          if (!bestCandidate || res.metrics.score > bestCandidate.metrics.score) {
            bestCandidate = {
              params: res.params,
              evaluation: res.evaluation,
              metrics: res.metrics,
            };
          }
        }
        continue;
      }

      const lower = numParams.map((p) => p.min);
      const upper = numParams.map((p) => p.max);
      const stepVec = numParams.map((p) =>
        Math.max(p.step * 2, (p.max - p.min) * 0.14)
      );

      // Rank initial seeds first
      const rankedSeeds: Array<{ vec: number[]; loss: number }> = [];
      for (const seed of numSeeds) {
        const vec = numParams.map((p) => seed[p.key] ?? Number(p.defaultValue));
        const res = evaluateObjective(vec, boolAssign);
        if (res.metrics) {
          rankedSeeds.push({ vec, loss: res.loss });
        }
      }

      if (rankedSeeds.length === 0) {
        // Fallback default vec
        const defVec = numParams.map((p) => Number(p.defaultValue));
        rankedSeeds.push({ vec: defVec, loss: 1e8 });
      }

      rankedSeeds.sort((a, b) => a.loss - b.loss);
      const seedsToOptimize = rankedSeeds.slice(0, 2);

      for (const seedEntry of seedsToOptimize) {
        const { bestVec } = nelderMeadMinimize(
          (v) => evaluateObjective(v, boolAssign).loss,
          seedEntry.vec,
          lower,
          upper,
          stepVec,
          numParams.length <= 2 ? 55 : 85
        );
        const finalRes = evaluateObjective(bestVec, boolAssign);
        if (finalRes.metrics) {
          if (
            !bestCandidate ||
            finalRes.metrics.score > bestCandidate.metrics.score
          ) {
            bestCandidate = {
              params: finalRes.params,
              evaluation: finalRes.evaluation,
              metrics: finalRes.metrics,
            };
          }
        }
      }
    }

    if (bestCandidate) {
      results.push({
        method,
        params: bestCandidate.params,
        evaluation: bestCandidate.evaluation,
        metrics: bestCandidate.metrics,
        rank: 0,
      });
    } else {
      rejectedMethods.push({ method, reason: lastRejection });
    }
  }

  const adjustedRankScore = (r: AnalyzedMethodResult): number => {
    const numDof = r.method.inputParams.filter((p) => p.type === 'number').length;
    const complexityPenalty =
      0.15 * Math.max(0, r.evaluation.primitives.length - 1) + 0.05 * numDof;
    return r.metrics.score - complexityPenalty;
  };

  results.sort((a, b) => {
    const diff = adjustedRankScore(b) - adjustedRankScore(a);
    if (Math.abs(diff) > 0.01) return diff;
    return a.metrics.rmseMm - b.metrics.rmseMm;
  });
  results.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  const best = results[0];
  let qualityTier: MatchQualityTier = 'insufficient';
  const exactTol = options.exactRmseThresholdParts ?? 0.08;
  if (best) {
    if (
      best.metrics.rmseParts <= exactTol &&
      best.metrics.maxDeviationParts <= exactTol * 2.5 &&
      best.metrics.tangentDeviationDeg <= 10
    ) {
      qualityTier = 'exact';
    } else if (
      best.metrics.rmseParts <= Math.max(0.25, exactTol * 3) &&
      best.metrics.maxDeviationParts <= Math.max(0.6, exactTol * 6)
    ) {
      qualityTier = 'good';
    } else if (best.metrics.rmseParts <= 0.75) {
      qualityTier = 'approximate';
    } else {
      qualityTier = 'insufficient';
    }
  }

  const nearTieMethodIds: string[] = [];
  if (results.length >= 2 && best) {
    for (let i = 1; i < results.length; i++) {
      const r = results[i];
      if (
        Math.abs(best.metrics.score - r.metrics.score) <= 2.2 ||
        Math.abs(best.metrics.rmseParts - r.metrics.rmseParts) <= 0.04
      ) {
        if (nearTieMethodIds.length === 0) nearTieMethodIds.push(best.method.id);
        nearTieMethodIds.push(r.method.id);
      }
    }
  }

  return {
    results,
    skippedIncomplete,
    rejectedMethods,
    qualityTier,
    isNearTie: nearTieMethodIds.length >= 2,
    nearTieMethodIds,
    splineLengthMm: sampled.totalLength,
    chordMm,
    analyzedAt: Date.now(),
  };
}
