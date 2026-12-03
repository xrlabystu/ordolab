import type { GeometryPrimitive, Point2D } from './cad-engine';

export type SplineContinuity = 'corner' | 'smooth' | 'symmetric';

export interface SplineNode {
  id: string;
  anchor: Point2D;
  /** Absolute coordinates of incoming control handle (null for first node) */
  handleIn: Point2D | null;
  /** Absolute coordinates of outgoing control handle (null for last node) */
  handleOut: Point2D | null;
  continuity: SplineContinuity;
}

export interface SplineArcSample {
  point: Point2D;
  tangent: Point2D;
  s: number;
  segmentIndex: number;
  t: number;
}

export interface SampledSplineResult {
  samples: SplineArcSample[];
  totalLength: number;
  densePoints: Point2D[];
}

export function makeSplineId(prefix = 'sn'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function dist2D(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function normalizeVec(v: Point2D): Point2D {
  const len = Math.hypot(v.x, v.y);
  if (len < 1e-9) return { x: 0, y: -1 };
  return { x: v.x / len, y: v.y / len };
}

export function getSegmentControlPoints(
  nodes: SplineNode[],
  segIndex: number
): [Point2D, Point2D, Point2D, Point2D] | null {
  if (segIndex < 0 || segIndex >= nodes.length - 1) return null;
  const n0 = nodes[segIndex];
  const n1 = nodes[segIndex + 1];
  const p0 = n0.anchor;
  const p3 = n1.anchor;
  const p1 = n0.handleOut ?? {
    x: p0.x + (p3.x - p0.x) / 3,
    y: p0.y + (p3.y - p0.y) / 3,
  };
  const p2 = n1.handleIn ?? {
    x: p0.x + ((p3.x - p0.x) * 2) / 3,
    y: p0.y + ((p3.y - p0.y) * 2) / 3,
  };
  return [p0, p1, p2, p3];
}

export function evalCubicBezier(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number
): Point2D {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
    y: uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y,
  };
}

export function evalCubicBezierDeriv(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number
): Point2D {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  return {
    x:
      3 * uu * (p1.x - p0.x) +
      6 * u * t * (p2.x - p1.x) +
      3 * tt * (p3.x - p2.x),
    y:
      3 * uu * (p1.y - p0.y) +
      6 * u * t * (p2.y - p1.y) +
      3 * tt * (p3.y - p2.y),
  };
}

export function evalSplineSegmentTangent(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number
): Point2D {
  let d = evalCubicBezierDeriv(p0, p1, p2, p3, t);
  if (Math.hypot(d.x, d.y) < 1e-6) {
    // Handle zero-length handle at endpoint via slight interior offset
    const probeT = t < 0.5 ? Math.min(1, t + 1e-3) : Math.max(0, t - 1e-3);
    d = evalCubicBezierDeriv(p0, p1, p2, p3, probeT);
    if (Math.hypot(d.x, d.y) < 1e-6) {
      d = { x: p3.x - p0.x, y: p3.y - p0.y };
    }
  }
  return normalizeVec(d);
}

/**
 * Exact De Casteljau split of a cubic Bézier curve at parameter t in (0, 1).
 */
export function splitCubicBezierAt(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number
): {
  left: [Point2D, Point2D, Point2D, Point2D];
  right: [Point2D, Point2D, Point2D, Point2D];
} {
  const lerp = (a: Point2D, b: Point2D, k: number): Point2D => ({
    x: a.x + (b.x - a.x) * k,
    y: a.y + (b.y - a.y) * k,
  });
  const q0 = lerp(p0, p1, t);
  const q1 = lerp(p1, p2, t);
  const q2 = lerp(p2, p3, t);
  const r0 = lerp(q0, q1, t);
  const r1 = lerp(q1, q2, t);
  const s = lerp(r0, r1, t);
  return {
    left: [p0, q0, r0, s],
    right: [s, r1, q2, p3],
  };
}

export function getSplineSegmentLength(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  steps = 64
): number {
  let len = 0;
  let prev = p0;
  for (let i = 1; i <= steps; i++) {
    const pt = evalCubicBezier(p0, p1, p2, p3, i / steps);
    len += Math.hypot(pt.x - prev.x, pt.y - prev.y);
    prev = pt;
  }
  return len;
}

export function closestPointOnCubicBezier(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  target: Point2D
): { t: number; point: Point2D; dist: number } {
  const coarseSteps = 48;
  let bestT = 0;
  let bestDistSq = Infinity;

  for (let i = 0; i <= coarseSteps; i++) {
    const t = i / coarseSteps;
    const pt = evalCubicBezier(p0, p1, p2, p3, t);
    const dSq = (pt.x - target.x) ** 2 + (pt.y - target.y) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestT = t;
    }
  }

  let lo = Math.max(0, bestT - 1 / coarseSteps);
  let hi = Math.min(1, bestT + 1 / coarseSteps);
  const phi = (Math.sqrt(5) - 1) / 2;

  for (let iter = 0; iter < 24; iter++) {
    const m1 = hi - phi * (hi - lo);
    const m2 = lo + phi * (hi - lo);
    const pA = evalCubicBezier(p0, p1, p2, p3, m1);
    const pB = evalCubicBezier(p0, p1, p2, p3, m2);
    const dA = (pA.x - target.x) ** 2 + (pA.y - target.y) ** 2;
    const dB = (pB.x - target.x) ** 2 + (pB.y - target.y) ** 2;
    if (dA < dB) {
      hi = m2;
    } else {
      lo = m1;
    }
  }

  const finalT = (lo + hi) / 2;
  const finalPt = evalCubicBezier(p0, p1, p2, p3, finalT);
  return {
    t: finalT,
    point: finalPt,
    dist: Math.hypot(finalPt.x - target.x, finalPt.y - target.y),
  };
}

export function closestPointOnSpline(
  nodes: SplineNode[],
  target: Point2D
): {
  segIndex: number;
  t: number;
  point: Point2D;
  dist: number;
} | null {
  if (nodes.length < 2) return null;
  let best: {
    segIndex: number;
    t: number;
    point: Point2D;
    dist: number;
  } | null = null;

  for (let i = 0; i < nodes.length - 1; i++) {
    const cp = getSegmentControlPoints(nodes, i);
    if (!cp) continue;
    const hit = closestPointOnCubicBezier(cp[0], cp[1], cp[2], cp[3], target);
    if (!best || hit.dist < best.dist) {
      best = { segIndex: i, ...hit };
    }
  }
  return best;
}

export function enforceContinuityOnNode(
  node: SplineNode,
  primarySide: 'in' | 'out'
): SplineNode {
  if (node.continuity === 'corner') return node;

  const anchor = node.anchor;
  const primary = primarySide === 'in' ? node.handleIn : node.handleOut;
  const secondary = primarySide === 'in' ? node.handleOut : node.handleIn;

  if (!primary || !secondary) return node;

  const vx = primary.x - anchor.x;
  const vy = primary.y - anchor.y;
  const primaryLen = Math.hypot(vx, vy);
  if (primaryLen < 1e-6) return node;

  const ux = -vx / primaryLen;
  const uy = -vy / primaryLen;

  const targetLen =
    node.continuity === 'symmetric'
      ? primaryLen
      : Math.max(1e-3, Math.hypot(secondary.x - anchor.x, secondary.y - anchor.y));

  const adjustedSecondary: Point2D = {
    x: anchor.x + ux * targetLen,
    y: anchor.y + uy * targetLen,
  };

  return primarySide === 'in'
    ? { ...node, handleOut: adjustedSecondary }
    : { ...node, handleIn: adjustedSecondary };
}

export function moveSplineNodeAnchor(
  nodes: SplineNode[],
  index: number,
  nextAnchor: Point2D
): SplineNode[] {
  return nodes.map((node, i) => {
    if (i !== index) return node;
    const dx = nextAnchor.x - node.anchor.x;
    const dy = nextAnchor.y - node.anchor.y;
    return {
      ...node,
      anchor: { ...nextAnchor },
      handleIn: node.handleIn
        ? { x: node.handleIn.x + dx, y: node.handleIn.y + dy }
        : null,
      handleOut: node.handleOut
        ? { x: node.handleOut.x + dx, y: node.handleOut.y + dy }
        : null,
    };
  });
}

export function moveSplineNodeHandle(
  nodes: SplineNode[],
  index: number,
  side: 'in' | 'out',
  nextHandle: Point2D
): SplineNode[] {
  return nodes.map((node, i) => {
    if (i !== index) return node;
    const updated: SplineNode =
      side === 'in'
        ? { ...node, handleIn: { ...nextHandle } }
        : { ...node, handleOut: { ...nextHandle } };
    return enforceContinuityOnNode(updated, side);
  });
}

export function setSplineNodeContinuity(
  nodes: SplineNode[],
  index: number,
  continuity: SplineContinuity
): SplineNode[] {
  return nodes.map((node, i) => {
    if (i !== index) return node;
    const updated: SplineNode = { ...node, continuity };
    if (continuity === 'corner') return updated;
    if (updated.handleIn && updated.handleOut) {
      return enforceContinuityOnNode(updated, 'in');
    }
    return updated;
  });
}

export function splitSplineSegment(
  nodes: SplineNode[],
  segIndex: number,
  t = 0.5,
  newId?: string
): { nodes: SplineNode[]; insertedIndex: number } {
  const cp = getSegmentControlPoints(nodes, segIndex);
  if (!cp) return { nodes, insertedIndex: -1 };
  const clampedT = Math.min(0.95, Math.max(0.05, t));
  const { left, right } = splitCubicBezierAt(
    cp[0],
    cp[1],
    cp[2],
    cp[3],
    clampedT
  );

  const next = nodes.map((n) => ({ ...n }));
  next[segIndex] = {
    ...next[segIndex],
    handleOut: left[1],
  };
  next[segIndex + 1] = {
    ...next[segIndex + 1],
    handleIn: right[2],
  };

  const inserted: SplineNode = {
    id: newId ?? makeSplineId(),
    anchor: left[3],
    handleIn: left[2],
    handleOut: right[1],
    continuity: 'smooth',
  };

  next.splice(segIndex + 1, 0, inserted);
  return { nodes: next, insertedIndex: segIndex + 1 };
}

export function appendSplineNode(
  nodes: SplineNode[],
  anchor: Point2D,
  newId?: string
): SplineNode[] {
  if (nodes.length === 0) {
    return [
      {
        id: newId ?? makeSplineId(),
        anchor: { ...anchor },
        handleIn: null,
        handleOut: null,
        continuity: 'smooth',
      },
    ];
  }

  const prev = nodes[nodes.length - 1];
  const dx = anchor.x - prev.anchor.x;
  const dy = anchor.y - prev.anchor.y;
  const chord = Math.hypot(dx, dy);

  let prevHandleOut: Point2D;
  if (prev.handleIn && prev.continuity !== 'corner') {
    const dir = normalizeVec({
      x: prev.anchor.x - prev.handleIn.x,
      y: prev.anchor.y - prev.handleIn.y,
    });
    const handleLen = Math.max(chord * 0.33, 1);
    prevHandleOut = {
      x: prev.anchor.x + dir.x * handleLen,
      y: prev.anchor.y + dir.y * handleLen,
    };
  } else {
    prevHandleOut = {
      x: prev.anchor.x + dx / 3,
      y: prev.anchor.y + dy / 3,
    };
  }

  const newHandleIn: Point2D = {
    x: prev.anchor.x + (dx * 2) / 3,
    y: prev.anchor.y + (dy * 2) / 3,
  };

  const updated = nodes.map((n, idx) =>
    idx === nodes.length - 1 ? { ...n, handleOut: prevHandleOut } : n
  );

  updated.push({
    id: newId ?? makeSplineId(),
    anchor: { ...anchor },
    handleIn: newHandleIn,
    handleOut: null,
    continuity: 'smooth',
  });
  return updated;
}

export function removeSplineNodeAt(
  nodes: SplineNode[],
  index: number,
  minRemaining = 0
): SplineNode[] {
  if (nodes.length <= minRemaining || index < 0 || index >= nodes.length) {
    return nodes;
  }
  const filtered = nodes.filter((_, i) => i !== index).map((n) => ({ ...n }));
  if (filtered.length >= 1) {
    filtered[0] = { ...filtered[0], handleIn: null };
    const lastIdx = filtered.length - 1;
    filtered[lastIdx] = { ...filtered[lastIdx], handleOut: null };
  }
  return filtered;
}

export function reverseSplineNodes(nodes: SplineNode[]): SplineNode[] {
  if (nodes.length <= 1) {
    return nodes.map((n) => ({
      ...n,
      anchor: { ...n.anchor },
      handleIn: n.handleIn ? { ...n.handleIn } : null,
      handleOut: n.handleOut ? { ...n.handleOut } : null,
    }));
  }
  return [...nodes].reverse().map((node) => ({
    ...node,
    anchor: { ...node.anchor },
    handleIn: node.handleOut ? { ...node.handleOut } : null,
    handleOut: node.handleIn ? { ...node.handleIn } : null,
  }));
}

/**
 * Merges two adjacent segments meeting at `nodeIndex` if geometrically admissible
 * (single continuous arc/curve approximation preserving end tangents).
 */
export function mergeSegmentsAtNode(
  nodes: SplineNode[],
  nodeIndex: number
): { ok: boolean; nodes: SplineNode[]; reason?: string } {
  if (nodeIndex <= 0 || nodeIndex >= nodes.length - 1) {
    return {
      ok: false,
      nodes,
      reason: 'Объединить можно только внутренний узел между двумя сегментами',
    };
  }
  const prev = nodes[nodeIndex - 1];
  const curr = nodes[nodeIndex];
  const next = nodes[nodeIndex + 1];

  const cp1 = getSegmentControlPoints(nodes, nodeIndex - 1);
  const cp2 = getSegmentControlPoints(nodes, nodeIndex);
  if (!cp1 || !cp2) {
    return { ok: false, nodes, reason: 'Некорректные сегменты для объединения' };
  }

  // Check geometric admissibility: tangents at corner shouldn't have sharp reversal > 135 deg
  const tIn = evalSplineSegmentTangent(cp1[0], cp1[1], cp1[2], cp1[3], 1);
  const tOut = evalSplineSegmentTangent(cp2[0], cp2[1], cp2[2], cp2[3], 0);
  const dot = tIn.x * tOut.x + tIn.y * tOut.y;
  if (curr.continuity === 'corner' && dot < -0.25) {
    return {
      ok: false,
      nodes,
      reason: 'Угол излома слишком велик для геометрического объединения сегментов',
    };
  }

  const len1 = getSplineSegmentLength(cp1[0], cp1[1], cp1[2], cp1[3], 32);
  const len2 = getSplineSegmentLength(cp2[0], cp2[1], cp2[2], cp2[3], 32);
  const totalLen = Math.max(1e-6, len1 + len2);
  const ratio = totalLen / Math.max(1e-6, len1);
  const ratioOut = totalLen / Math.max(1e-6, len2);

  const startDir = normalizeVec({
    x: cp1[1].x - prev.anchor.x,
    y: cp1[1].y - prev.anchor.y,
  });
  const endDir = normalizeVec({
    x: cp2[2].x - next.anchor.x,
    y: cp2[2].y - next.anchor.y,
  });

  const handle1Len = dist2D(prev.anchor, cp1[1]) * Math.min(2.2, ratio * 0.75);
  const handle2Len = dist2D(next.anchor, cp2[2]) * Math.min(2.2, ratioOut * 0.75);

  const mergedPrev: SplineNode = {
    ...prev,
    handleOut: {
      x: prev.anchor.x + startDir.x * handle1Len,
      y: prev.anchor.y + startDir.y * handle1Len,
    },
  };
  const mergedNext: SplineNode = {
    ...next,
    handleIn: {
      x: next.anchor.x + endDir.x * handle2Len,
      y: next.anchor.y + endDir.y * handle2Len,
    },
  };

  const out = [...nodes];
  out[nodeIndex - 1] = mergedPrev;
  out[nodeIndex + 1] = mergedNext;
  out.splice(nodeIndex, 1);
  return { ok: true, nodes: out };
}

export function sampleSplineByArcLength(
  nodes: SplineNode[],
  sampleCount = 120,
  subStepsPerSeg = 220
): SampledSplineResult {
  if (nodes.length < 2) {
    return { samples: [], totalLength: 0, densePoints: [] };
  }

  interface RawEntry {
    s: number;
    point: Point2D;
    tangent: Point2D;
    segmentIndex: number;
    t: number;
  }

  const raw: RawEntry[] = [];
  let cumS = 0;
  let lastPt: Point2D | null = null;

  for (let segIdx = 0; segIdx < nodes.length - 1; segIdx++) {
    const cp = getSegmentControlPoints(nodes, segIdx);
    if (!cp) continue;
    const [p0, p1, p2, p3] = cp;
    for (let step = 0; step <= subStepsPerSeg; step++) {
      if (segIdx > 0 && step === 0) continue;
      const t = step / subStepsPerSeg;
      const pt = evalCubicBezier(p0, p1, p2, p3, t);
      const tan = evalSplineSegmentTangent(p0, p1, p2, p3, t);
      if (lastPt) {
        cumS += Math.hypot(pt.x - lastPt.x, pt.y - lastPt.y);
      }
      raw.push({
        s: cumS,
        point: pt,
        tangent: tan,
        segmentIndex: segIdx,
        t,
      });
      lastPt = pt;
    }
  }

  const totalLength = cumS;
  if (raw.length === 0) {
    return { samples: [], totalLength: 0, densePoints: [] };
  }

  const count = Math.max(2, sampleCount);
  const samples: SplineArcSample[] = [];

  if (totalLength < 1e-7) {
    for (let i = 0; i < count; i++) {
      samples.push({ ...raw[0], s: 0 });
    }
    return {
      samples,
      totalLength: 0,
      densePoints: raw.map((r) => r.point),
    };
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
      tangent: normalizeVec({
        x: a.tangent.x + (b.tangent.x - a.tangent.x) * alpha,
        y: a.tangent.y + (b.tangent.y - a.tangent.y) * alpha,
      }),
      s: targetS,
      segmentIndex: alpha < 0.5 ? a.segmentIndex : b.segmentIndex,
      t: a.t + (b.t - a.t) * alpha,
    });
  }

  return {
    samples,
    totalLength,
    densePoints: raw.map((r) => r.point),
  };
}

export function splineToSvgPath(nodes: SplineNode[]): string {
  if (nodes.length === 0) return '';
  const parts: string[] = [
    `M ${nodes[0].anchor.x.toFixed(4)} ${(-nodes[0].anchor.y).toFixed(4)}`,
  ];
  for (let i = 0; i < nodes.length - 1; i++) {
    const cp = getSegmentControlPoints(nodes, i);
    if (!cp) continue;
    const [, p1, p2, p3] = cp;
    parts.push(
      `C ${p1.x.toFixed(4)} ${(-p1.y).toFixed(4)}, ${p2.x.toFixed(4)} ${(-p2.y).toFixed(4)}, ${p3.x.toFixed(4)} ${(-p3.y).toFixed(4)}`
    );
  }
  return parts.join(' ');
}

export function splineSegmentToSvgPath(
  nodes: SplineNode[],
  segIndex: number
): string {
  const cp = getSegmentControlPoints(nodes, segIndex);
  if (!cp) return '';
  const [p0, p1, p2, p3] = cp;
  return `M ${p0.x.toFixed(4)} ${(-p0.y).toFixed(4)} C ${p1.x.toFixed(4)} ${(-p1.y).toFixed(4)}, ${p2.x.toFixed(4)} ${(-p2.y).toFixed(4)}, ${p3.x.toFixed(4)} ${(-p3.y).toFixed(4)}`;
}

interface CubicSeg {
  p0: Point2D;
  p1: Point2D;
  p2: Point2D;
  p3: Point2D;
}

function appendArcOrEllipseCubicSegs(
  out: CubicSeg[],
  start: Point2D,
  end: Point2D,
  center: Point2D,
  rx: number,
  ry: number,
  startAngleDeg: number,
  endAngleDeg: number
) {
  const DEG_TO_RAD = Math.PI / 180;
  let spanDeg = (endAngleDeg - startAngleDeg + 360) % 360;
  if (spanDeg < 1e-5) spanDeg = 360;

  const pAtA1: Point2D = {
    x: center.x + rx * Math.cos(startAngleDeg * DEG_TO_RAD),
    y: center.y + ry * Math.sin(startAngleDeg * DEG_TO_RAD),
  };
  const pAtA2: Point2D = {
    x: center.x + rx * Math.cos(endAngleDeg * DEG_TO_RAD),
    y: center.y + ry * Math.sin(endAngleDeg * DEG_TO_RAD),
  };
  const isForwardCcw =
    dist2D(pAtA1, start) <= dist2D(pAtA2, start);

  const startRad = (isForwardCcw ? startAngleDeg : endAngleDeg) * DEG_TO_RAD;
  const signedSpanRad = (isForwardCcw ? 1 : -1) * spanDeg * DEG_TO_RAD;
  const subCount = Math.max(1, Math.ceil(spanDeg / 90));

  for (let k = 0; k < subCount; k++) {
    const th0 = startRad + (signedSpanRad * k) / subCount;
    const th1 = startRad + (signedSpanRad * (k + 1)) / subCount;
    const dTh = th1 - th0;
    const sign = dTh >= 0 ? 1 : -1;
    const kappa = (4 / 3) * Math.tan(Math.abs(dTh) / 4);

    const p0: Point2D =
      k === 0
        ? { ...start }
        : {
            x: center.x + rx * Math.cos(th0),
            y: center.y + ry * Math.sin(th0),
          };
    const p3: Point2D =
      k === subCount - 1
        ? { ...end }
        : {
            x: center.x + rx * Math.cos(th1),
            y: center.y + ry * Math.sin(th1),
          };

    const t0x = -sign * rx * Math.sin(th0);
    const t0y = sign * ry * Math.cos(th0);
    const t1x = -sign * rx * Math.sin(th1);
    const t1y = sign * ry * Math.cos(th1);

    out.push({
      p0,
      p1: { x: p0.x + kappa * t0x, y: p0.y + kappa * t0y },
      p2: { x: p3.x - kappa * t1x, y: p3.y - kappa * t1y },
      p3,
    });
  }
}

/**
 * Converts a sequence of evaluated CAD GeometryPrimitives (lines, circular arcs,
 * elliptical arcs, splines, polylines) into an editable cubic Bezier SplineNode[]
 * matching the exact endpoints and C1 tangent continuity at junctions.
 */
export function primitivesToSplineNodes(
  primitives: GeometryPrimitive[],
  startOverride?: Point2D,
  endOverride?: Point2D
): SplineNode[] {
  if (primitives.length === 0) return [];

  const segs: CubicSeg[] = [];
  for (const prim of primitives) {
    if (
      prim.kind === 'arc' &&
      prim.center &&
      prim.radius !== undefined &&
      prim.radius > 1e-6
    ) {
      appendArcOrEllipseCubicSegs(
        segs,
        prim.start,
        prim.end,
        prim.center,
        prim.radius,
        prim.radius,
        prim.startAngleDeg ?? 0,
        prim.endAngleDeg ?? 90
      );
    } else if (
      prim.kind === 'ellipse' &&
      prim.center &&
      prim.rx !== undefined &&
      prim.ry !== undefined &&
      prim.rx > 1e-6 &&
      prim.ry > 1e-6
    ) {
      appendArcOrEllipseCubicSegs(
        segs,
        prim.start,
        prim.end,
        prim.center,
        prim.rx,
        prim.ry,
        prim.startAngleDeg ?? 0,
        prim.endAngleDeg ?? 90
      );
    } else if (prim.kind === 'spline' && prim.controlPoints) {
      const [p0, p1, p2, p3] = prim.controlPoints;
      segs.push({ p0: { ...p0 }, p1: { ...p1 }, p2: { ...p2 }, p3: { ...p3 } });
    } else if (prim.kind === 'polyline' && prim.points && prim.points.length >= 2) {
      for (let i = 0; i < prim.points.length - 1; i++) {
        const a = prim.points[i];
        const b = prim.points[i + 1];
        segs.push({
          p0: { ...a },
          p1: { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 },
          p2: { x: a.x + ((b.x - a.x) * 2) / 3, y: a.y + ((b.y - a.y) * 2) / 3 },
          p3: { ...b },
        });
      }
    } else {
      const a = prim.start;
      const b = prim.end;
      segs.push({
        p0: { ...a },
        p1: { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 },
        p2: { x: a.x + ((b.x - a.x) * 2) / 3, y: a.y + ((b.y - a.y) * 2) / 3 },
        p3: { ...b },
      });
    }
  }

  if (segs.length === 0) return [];

  if (startOverride) {
    const dx = startOverride.x - segs[0].p0.x;
    const dy = startOverride.y - segs[0].p0.y;
    segs[0].p0 = { ...startOverride };
    segs[0].p1 = { x: segs[0].p1.x + dx, y: segs[0].p1.y + dy };
  }
  const lastIdx = segs.length - 1;
  if (endOverride) {
    const dx = endOverride.x - segs[lastIdx].p3.x;
    const dy = endOverride.y - segs[lastIdx].p3.y;
    segs[lastIdx].p3 = { ...endOverride };
    segs[lastIdx].p2 = { x: segs[lastIdx].p2.x + dx, y: segs[lastIdx].p2.y + dy };
  }

  const out: SplineNode[] = [];
  out.push({
    id: makeSplineId('m'),
    anchor: { ...segs[0].p0 },
    handleIn: null,
    handleOut: { ...segs[0].p1 },
    continuity: 'smooth',
  });

  for (let i = 1; i < segs.length; i++) {
    const prev = segs[i - 1];
    const curr = segs[i];
    const anchor: Point2D = {
      x: (prev.p3.x + curr.p0.x) / 2,
      y: (prev.p3.y + curr.p0.y) / 2,
    };
    const vIn = { x: anchor.x - prev.p2.x, y: anchor.y - prev.p2.y };
    const vOut = { x: curr.p1.x - anchor.x, y: curr.p1.y - anchor.y };
    const lIn = Math.hypot(vIn.x, vIn.y);
    const lOut = Math.hypot(vOut.x, vOut.y);

    let continuity: SplineContinuity = 'corner';
    if (lIn > 1e-6 && lOut > 1e-6) {
      const dot = (vIn.x * vOut.x + vIn.y * vOut.y) / (lIn * lOut);
      if (dot > 0.9985) {
        continuity =
          Math.abs(lIn - lOut) / Math.max(lIn, lOut) < 1e-3
            ? 'symmetric'
            : 'smooth';
      }
    }

    out.push({
      id: makeSplineId('m'),
      anchor,
      handleIn: { ...prev.p2 },
      handleOut: { ...curr.p1 },
      continuity,
    });
  }

  out.push({
    id: makeSplineId('m'),
    anchor: { ...segs[lastIdx].p3 },
    handleIn: { ...segs[lastIdx].p2 },
    handleOut: null,
    continuity: 'smooth',
  });

  return out;
}
