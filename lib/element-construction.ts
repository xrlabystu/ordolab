import type {
  CompiledItemResult,
  ConstructorElement,
  GeometryPrimitive,
  Point2D,
} from './cad-engine';
import type { PartsDataset } from './parts-library';
import {
  evaluateConstructionMethod,
  evaluateMethodForEndpoints,
  type AuxiliaryCircle,
  type AuxiliaryLine,
  type AuxiliaryPoint,
  type ConstructionMethodSpec,
} from './primitive-methods';

export interface ElementConstructionGeometry {
  methodName: string;
  auxPoints: AuxiliaryPoint[];
  auxLines: AuxiliaryLine[];
  auxCircles: AuxiliaryCircle[];
}

function ptsClose(a: Point2D, b: Point2D, eps = 1e-3): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= eps;
}

function subscriptIndex(idx: number): string {
  const digits = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'];
  return String(idx)
    .split('')
    .map((ch) => digits[Number(ch)] ?? ch)
    .join('');
}

function evaluationMatchesCompiled(
  evalPrimitives: ReadonlyArray<GeometryPrimitive>,
  compiledPrimitives: ReadonlyArray<GeometryPrimitive>
): boolean {
  if (evalPrimitives.length === 0 || compiledPrimitives.length === 0) return false;
  if (evalPrimitives.length !== compiledPrimitives.length) return false;
  for (let i = 0; i < evalPrimitives.length; i++) {
    const a = evalPrimitives[i];
    const b = compiledPrimitives[i];
    if (!ptsClose(a.start, b.start, 0.25) || !ptsClose(a.end, b.end, 0.25)) {
      return false;
    }
  }
  return true;
}

function hasAnyConstructionOverlay(
  auxLines: ReadonlyArray<AuxiliaryLine>,
  auxCircles: ReadonlyArray<AuxiliaryCircle>
): boolean {
  return auxLines.length > 0 || auxCircles.length > 0;
}

function deduplicateCenters(points: AuxiliaryPoint[]): AuxiliaryPoint[] {
  const centers = points.filter((p) => p.kind === 'center');
  if (centers.length <= 1) return points;

  const uniqueCenters: Point2D[] = [];
  for (const c of centers) {
    if (!uniqueCenters.some((u) => ptsClose(u, c.point, 1e-3))) {
      uniqueCenters.push(c.point);
    }
  }
  if (uniqueCenters.length === centers.length) return points;

  const nonCenters = points.filter((p) => p.kind !== 'center');
  const relabeledCenters: AuxiliaryPoint[] = uniqueCenters.map((pt, idx) => ({
    label: uniqueCenters.length === 1 ? 'O' : `O${subscriptIndex(idx + 1)}`,
    point: pt,
    kind: 'center',
  }));
  return [...nonCenters, ...relabeledCenters];
}

function buildConstructionFromPrimitives(
  methodName: string,
  primitives: ReadonlyArray<GeometryPrimitive>
): ElementConstructionGeometry | null {
  const curved = primitives.filter(
    (p) => (p.kind === 'arc' || p.kind === 'ellipse') && p.center
  );
  const splines = primitives.filter(
    (p) => p.kind === 'spline' && p.controlPoints
  );
  if (curved.length === 0 && splines.length === 0) return null;

  const auxPoints: AuxiliaryPoint[] = [];
  const auxLines: AuxiliaryLine[] = [];
  const auxCircles: AuxiliaryCircle[] = [];

  const firstStart = primitives[0].start;
  const lastEnd = primitives[primitives.length - 1].end;
  auxPoints.push({ label: 'A', point: firstStart, kind: 'knot' });

  let knotIdx = 1;
  for (let i = 0; i < primitives.length - 1; i++) {
    const junction = primitives[i].end;
    if (!ptsClose(junction, firstStart) && !ptsClose(junction, lastEnd)) {
      auxPoints.push({
        label: primitives.length === 2 ? 'K' : `K${subscriptIndex(knotIdx)}`,
        point: junction,
        kind: 'knot',
      });
      knotIdx += 1;
    }
  }
  auxPoints.push({ label: 'B', point: lastEnd, kind: 'knot' });

  const uniqueCenters: Point2D[] = [];
  for (const prim of curved) {
    if (!prim.center) continue;
    if (!uniqueCenters.some((c) => ptsClose(c, prim.center!, 1e-3))) {
      uniqueCenters.push(prim.center);
    }
  }
  uniqueCenters.forEach((center, idx) => {
    auxPoints.push({
      label: uniqueCenters.length === 1 ? 'O' : `O${subscriptIndex(idx + 1)}`,
      point: center,
      kind: 'center',
    });
  });

  for (const prim of curved) {
    if (!prim.center) continue;
    auxLines.push({ from: prim.center, to: prim.start, kind: 'radius', label: 'R' });
    auxLines.push({ from: prim.center, to: prim.end, kind: 'radius', label: 'R' });

    if (prim.kind === 'arc' && prim.radius && prim.radius > 1e-4) {
      const alreadyHasCircle = auxCircles.some(
        (c) => ptsClose(c.center, prim.center!, 1e-3) && Math.abs(c.radius - prim.radius!) < 1e-3
      );
      if (!alreadyHasCircle) {
        auxCircles.push({
          center: prim.center,
          radius: prim.radius,
          kind: 'construction',
        });
      }

      const axisAlignedQuarter =
        (Math.abs(prim.start.x - prim.center.x) < 1e-2 &&
          Math.abs(prim.end.y - prim.center.y) < 1e-2) ||
        (Math.abs(prim.start.y - prim.center.y) < 1e-2 &&
          Math.abs(prim.end.x - prim.center.x) < 1e-2);

      if (!axisAlignedQuarter) {
        auxLines.push({ from: prim.start, to: prim.end, kind: 'chord', label: 'Хорда' });
      }
    }
  }

  for (const prim of splines) {
    if (!prim.controlPoints) continue;
    const [p0, p1, p2, p3] = prim.controlPoints;
    auxPoints.push(
      { label: splines.length === 1 ? 'P₁' : `P`, point: p1, kind: 'aux' },
      { label: splines.length === 1 ? 'P₂' : `P`, point: p2, kind: 'aux' }
    );
    if (!ptsClose(p3, prim.end)) {
      auxPoints.push({ label: 'K', point: p3, kind: 'knot' });
    }
    auxLines.push(
      { from: p0, to: p1, kind: 'tangent' },
      { from: p1, to: p2, kind: 'construction' },
      { from: p2, to: p3, kind: 'tangent' }
    );
  }

  return {
    methodName,
    auxPoints,
    auxLines,
    auxCircles,
  };
}

function buildChordArcFromPrimitive(
  methodName: string,
  prim: GeometryPrimitive
): ElementConstructionGeometry | null {
  if (prim.kind !== 'arc' || !prim.center || !prim.radius || prim.radius <= 1e-4) {
    return null;
  }
  const mid = {
    x: (prim.start.x + prim.end.x) / 2,
    y: (prim.start.y + prim.end.y) / 2,
  };
  let apex: Point2D | null = null;
  if (
    typeof prim.startAngleDeg === 'number' &&
    typeof prim.endAngleDeg === 'number'
  ) {
    const sweep = ((prim.endAngleDeg - prim.startAngleDeg) % 360 + 360) % 360;
    const midAngleRad = ((prim.startAngleDeg + sweep / 2) * Math.PI) / 180;
    apex = {
      x: prim.center.x + prim.radius * Math.cos(midAngleRad),
      y: prim.center.y + prim.radius * Math.sin(midAngleRad),
    };
  }

  return {
    methodName,
    auxPoints: [
      { label: 'A', point: prim.start, kind: 'knot' },
      { label: 'B', point: prim.end, kind: 'knot' },
      { label: 'O', point: prim.center, kind: 'center' },
      ...(apex ? [{ label: 'M', point: apex, kind: 'aux' as const }] : []),
    ],
    auxLines: [
      { from: prim.start, to: prim.end, kind: 'chord', label: 'Хорда' },
      { from: prim.center, to: prim.start, kind: 'radius', label: 'R' },
      { from: prim.center, to: prim.end, kind: 'radius', label: 'R' },
      ...(apex ? [{ from: mid, to: apex, kind: 'construction' as const, label: 'f' }] : []),
    ],
    auxCircles: [{ center: prim.center, radius: prim.radius, kind: 'construction' }],
  };
}

export function resolveElementConstructionGeometry({
  element,
  compiledItem,
  dataset,
  allMethods,
}: {
  element: ConstructorElement;
  compiledItem: CompiledItemResult;
  dataset: PartsDataset;
  allMethods: ReadonlyArray<ConstructionMethodSpec>;
}): ElementConstructionGeometry | null {
  if (element.isGroup || compiledItem.isHorizontalStep) return null;
  if (compiledItem.primitives.length === 0) return null;

  const hasCurvedPrimitive = compiledItem.primitives.some(
    (p) => p.kind === 'arc' || p.kind === 'ellipse' || p.kind === 'spline'
  );
  if (!hasCurvedPrimitive) return null;

  const start = compiledItem.start;
  const end = compiledItem.end;
  const datasetNode = dataset[element.name];

  const findMethod = (id: string) => allMethods.find((m) => m.id === id);

  // 1. Explicit construction method attached to a saved/exported primitive
  if (datasetNode?.methodId) {
    const method = findMethod(datasetNode.methodId);
    if (method) {
      const solvedParams = datasetNode.primitiveMeta?.solvedParams;
      if (solvedParams) {
        const directEval = evaluateConstructionMethod(method, start, end, solvedParams);
        if (
          directEval.valid &&
          hasAnyConstructionOverlay(directEval.auxLines, directEval.auxCircles) &&
          evaluationMatchesCompiled(directEval.primitives, compiledItem.primitives)
        ) {
          return {
            methodName: method.name,
            auxPoints: deduplicateCenters(directEval.auxPoints),
            auxLines: directEval.auxLines,
            auxCircles: directEval.auxCircles,
          };
        }
      }

      const fitted = evaluateMethodForEndpoints(method, start, end);
      if (
        fitted.evaluation.valid &&
        hasAnyConstructionOverlay(
          fitted.evaluation.auxLines,
          fitted.evaluation.auxCircles
        ) &&
        evaluationMatchesCompiled(
          fitted.evaluation.primitives,
          compiledItem.primitives
        )
      ) {
        return {
          methodName: method.name,
          auxPoints: deduplicateCenters(fitted.evaluation.auxPoints),
          auxLines: fitted.evaluation.auxLines,
          auxCircles: fitted.evaluation.auxCircles,
        };
      }
    }
  }

  // 2. Built-in classical molding profiles and base curve primitives
  const evaluateBuiltInMethod = (
    methodId: string,
    params: Record<string, number | boolean>,
    extraCircles?: AuxiliaryCircle[]
  ): ElementConstructionGeometry | null => {
    const method = findMethod(methodId);
    if (!method) return null;
    const ev = evaluateConstructionMethod(method, start, end, params);
    if (!ev.valid || !hasAnyConstructionOverlay(ev.auxLines, ev.auxCircles)) {
      return null;
    }
    if (!evaluationMatchesCompiled(ev.primitives, compiledItem.primitives)) {
      return null;
    }
    return {
      methodName: method.name,
      auxPoints: deduplicateCenters(ev.auxPoints),
      auxLines: ev.auxLines,
      auxCircles: extraCircles && ev.auxCircles.length === 0 ? extraCircles : ev.auxCircles,
    };
  };

  if (element.name === 'kabluchok' || element.name === 'gusek') {
    const res = evaluateBuiltInMethod('ogee_two_relo_arcs', {
      splitX: 0.5,
      splitY: 0.5,
      firstLeft: element.name === 'kabluchok',
    });
    if (res) return res;
  }

  if (element.name === 'val' || element.name === 'valik') {
    const firstArc = compiledItem.primitives[0];
    const extraCircle: AuxiliaryCircle[] | undefined =
      firstArc?.kind === 'arc' && firstArc.center && firstArc.radius
        ? [{ center: firstArc.center, radius: firstArc.radius, kind: 'construction' }]
        : undefined;
    const res = evaluateBuiltInMethod(
      'val_two_quarters',
      {
        protrusionRatio: 0.5,
        apexSplit: 0.5,
        bulgeRight: true,
      },
      extraCircle
    );
    if (res) return res;
  }

  if (
    element.name === 'vikruzhka_up' ||
    element.name === 'vikruzhka_bottom' ||
    element.name === 'quarter_val_top' ||
    element.name === 'quarter_val_bottom'
  ) {
    const left =
      element.name === 'quarter_val_top' || element.name === 'quarter_val_bottom';
    const res = evaluateBuiltInMethod('quart_circle_arc', { left });
    if (res) return res;
  }

  if (element.name === 'relo_part' || element.name === 'spec_arc') {
    const left = Boolean(element.args.left ?? true);
    const res = evaluateBuiltInMethod('relo_arc_60', { left });
    if (res) return res;
  }

  if (element.name === 'quart_arc') {
    const left = Boolean(element.args.left ?? true);
    const dx = Math.abs(end.x - start.x);
    const dy = Math.abs(end.y - start.y);
    const isCircle = Math.abs(dx - dy) <= 0.04 * Math.max(dx, dy, 1e-4);
    const res = evaluateBuiltInMethod(
      isCircle ? 'quart_circle_arc' : 'quart_ellipse_arc',
      { left }
    );
    if (res) return res;
  }

  if (element.name === 'chord_arc' && compiledItem.primitives.length === 1) {
    const methodName =
      findMethod('circle_arc_one_center')?.name ?? 'Круговая дуга (1 центр)';
    const res = buildChordArcFromPrimitive(methodName, compiledItem.primitives[0]);
    if (res) return res;
  }

  // 3. Generic fallback for compiled curves (e.g., Скоция or custom multi-arc primitives)
  const fallbackLabel = datasetNode?.label || element.label || element.name;
  return buildConstructionFromPrimitives(fallbackLabel, compiledItem.primitives);
}
