import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DXFBuilder,
  Shape,
  type ConstructorElement,
  type Point2D,
} from '../lib/cad-engine';
import {
  BASE_PRIMITIVES,
  DEFAULT_PARTS_DATASET,
  validatePartsDatasetInput,
  type PartsDataset,
} from '../lib/parts-library';
import {
  appendSplineNode,
  evalCubicBezier,
  makeSplineId,
  mergeSegmentsAtNode,
  moveSplineNodeAnchor,
  moveSplineNodeHandle,
  primitivesToSplineNodes,
  removeSplineNodeAt,
  reverseSplineNodes,
  sampleSplineByArcLength,
  setSplineNodeContinuity,
  splitSplineSegment,
  type SplineNode,
} from '../lib/bezier-spline';
import {
  BUILT_IN_CONSTRUCTION_METHODS,
  evaluateConstructionMethod,
  evaluateDeclarativeMethod,
  evaluateMethodForEndpoints,
  mergeConstructionMethods,
  normalizeImportedMethodsPayload,
  sanitizeMethodSourceOverrides,
  type ConstructionMethodSpec,
} from '../lib/primitive-methods';
import {
  analyzeSplineAgainstMethods,
  compareCurveAgainstPrimitives,
  DEFAULT_ANALYSIS_WEIGHTS,
  samplePrimitivesByArcLength,
} from '../lib/primitive-analyzer';
import {
  buildDefaultExportPrimitiveName,
  createImageCoordinateHelpers,
  instantiatePresetSpline,
  isPrimitiveLibraryItem,
  makeUniqueDatasetKey,
  PRIMITIVE_SPLINE_PRESETS,
  rotateUnderlayAroundPivot,
  scaleUnderlayAroundPivot,
  setUnderlayPositionWithPivot,
  translateUnderlayWithPivot,
  upsertDatasetEntryAtEnd,
  type UnderlayState,
} from '../lib/primitive-project';
import {
  computeCurveRulerBounds,
  formatRulerSpanLabel,
  snapPointToGridNode,
} from '../lib/grid';
import { resolveElementConstructionGeometry } from '../lib/element-construction';
import { buildLibraryElementPreview } from '../lib/library-preview';

function fitSplineFromSampledCurve(points: Point2D[]): SplineNode[] {
  // Convert polyline / arc samples into a multi-segment cubic Bezier spline whose anchors & handles lie cleanly along the curve
  assert.ok(points.length >= 2);
  const start = points[0];
  const end = points[points.length - 1];
  const segCount = Math.min(4, Math.max(2, Math.floor((points.length - 1) / 16)));
  const nodes: SplineNode[] = [];

  for (let s = 0; s <= segCount; s++) {
    const idx = Math.round((s / segCount) * (points.length - 1));
    const anchor = points[idx];
    const prevIdx = Math.max(0, idx - 2);
    const nextIdx = Math.min(points.length - 1, idx + 2);
    const tx = points[nextIdx].x - points[prevIdx].x;
    const ty = points[nextIdx].y - points[prevIdx].y;
    const tLen = Math.hypot(tx, ty) || 1;
    const ux = tx / tLen;
    const uy = ty / tLen;

    const segSpan = Math.hypot(end.x - start.x, end.y - start.y) / (segCount * 3);
    nodes.push({
      id: makeSplineId(`fit-${s}`),
      anchor: { ...anchor },
      handleIn:
        s === 0 ? null : { x: anchor.x - ux * segSpan, y: anchor.y - uy * segSpan },
      handleOut:
        s === segCount
          ? null
          : { x: anchor.x + ux * segSpan, y: anchor.y + uy * segSpan },
      continuity: 'smooth',
    });
  }
  return nodes;
}

function getMethod(id: string): ConstructionMethodSpec {
  const m = BUILT_IN_CONSTRUCTION_METHODS.find((item) => item.id === id);
  assert.ok(m, `Expected method ${id} to exist`);
  return m;
}

test('Geometry: Shape.chordArc builds exact minor and major circular arcs through endpoints', () => {
  const shape = new Shape(100, 0);
  const arcMinor = shape.chordArc(0, 60, 18, true);
  assert.equal(arcMinor.kind, 'arc');
  assert.ok(arcMinor.center && arcMinor.radius !== undefined);
  assert.ok(Math.abs(arcMinor.start.x - 100) < 1e-6);
  assert.ok(Math.abs(arcMinor.end.x - 100) < 1e-6);
  assert.ok(Math.abs(arcMinor.end.y - -60) < 1e-6);

  const rStart = Math.hypot(
    arcMinor.start.x - arcMinor.center.x,
    arcMinor.start.y - arcMinor.center.y
  );
  const rEnd = Math.hypot(
    arcMinor.end.x - arcMinor.center.x,
    arcMinor.end.y - arcMinor.center.y
  );
  assert.ok(Math.abs(rStart - arcMinor.radius) < 1e-5);
  assert.ok(Math.abs(rEnd - arcMinor.radius) < 1e-5);

  const shapeMajor = new Shape(100, 0);
  const arcMajor = shapeMajor.chordArc(0, 40, 28, true);
  assert.equal(arcMajor.kind, 'arc');
  assert.ok(arcMajor.svgPath.includes(' 1 1 '), 'Major arc should set SVG large-arc-flag = 1');
});

test('Geometry: compound C1 arc methods maintain zero tangent kink across junctions and exact endpoints', () => {
  const start: Point2D = { x: 100, y: 0 };
  const end: Point2D = { x: 140, y: -60 };

  for (const [id, params] of [
    ['ogee_two_tangent_arcs', { inflectionU: 0.5, inflectionV: 0.02, tangentOffsetDeg: 22 }],
    ['scotia_two_arcs', { junctionU: 0.38, junctionV: -0.28, tangentOffsetDeg: 14 }],
    [
      'three_center_compound_arc',
      { u1: 0.28, v1: 0.24, u2: 0.72, v2: 0.22, tangent1OffsetDeg: 18 },
    ],
  ] as const) {
    const method = getMethod(id);
    const ev = evaluateConstructionMethod(method, start, end, { ...params });
    assert.equal(ev.valid, true, `${id} should evaluate cleanly: ${ev.reason ?? ''}`);
    assert.ok(ev.primitives.length >= 2);
    assert.ok(
      Math.hypot(ev.primitives[0].start.x - start.x, ev.primitives[0].start.y - start.y) <
        1e-4
    );
    const last = ev.primitives[ev.primitives.length - 1];
    assert.ok(Math.hypot(last.end.x - end.x, last.end.y - end.y) < 1e-4);

    // Continuity of intermediate endpoints
    for (let i = 0; i < ev.primitives.length - 1; i++) {
      const a = ev.primitives[i];
      const b = ev.primitives[i + 1];
      assert.ok(Math.hypot(a.end.x - b.start.x, a.end.y - b.start.y) < 1e-4);
    }

    // C1 tangent continuity at every junction (< 0.1 deg)
    for (const angle of ev.inspector.junctionAnglesDeg) {
      assert.ok(angle < 0.1, `${id} junction kink ${angle}° should be < 0.1°`);
    }
  }
});

test('Geometry: underlay pixelToWorld and worldToPixel round-trip accurately with scale and rotation', () => {
  const underlay: UnderlayState = {
    dataUrl: 'data:image/png;base64,',
    fileName: 'drawing.png',
    naturalWidth: 800,
    naturalHeight: 600,
    xMm: 125.5,
    yMm: -42.25,
    mmPerPixel: 0.18,
    scaleFactor: 1.35,
    rotationDeg: 27.5,
    opacity: 0.6,
    visible: true,
    locked: false,
  };
  const { pixelToWorld, worldToPixel } = createImageCoordinateHelpers(underlay);

  for (const pxPt of [
    { x: 0, y: 0 },
    { x: 400, y: 300 },
    { x: 612.4, y: 184.7 },
  ]) {
    const world = pixelToWorld(pxPt.x, pxPt.y);
    const back = worldToPixel(world.x, world.y);
    assert.ok(Math.abs(back.x - pxPt.x) < 1e-6);
    assert.ok(Math.abs(back.y - pxPt.y) < 1e-6);
  }

  // Pivot point invariance under scale, rotation, and translation
  const pivotWorld: Point2D = { x: 162.3, y: -15.4 };
  const withPivot: UnderlayState = { ...underlay, pivotPoint: pivotWorld };
  const initialPivotPixel = createImageCoordinateHelpers(withPivot).worldToPixel(
    pivotWorld.x,
    pivotWorld.y
  );

  const scaled = scaleUnderlayAroundPivot(withPivot, 2.45);
  assert.deepEqual(scaled.pivotPoint, pivotWorld);
  const scaledPivotPixel = createImageCoordinateHelpers(scaled).worldToPixel(
    pivotWorld.x,
    pivotWorld.y
  );
  assert.ok(Math.abs(scaledPivotPixel.x - initialPivotPixel.x) < 1e-5);
  assert.ok(Math.abs(scaledPivotPixel.y - initialPivotPixel.y) < 1e-5);

  const rotated = rotateUnderlayAroundPivot(scaled, -54.2);
  assert.deepEqual(rotated.pivotPoint, pivotWorld);
  const rotatedPivotPixel = createImageCoordinateHelpers(rotated).worldToPixel(
    pivotWorld.x,
    pivotWorld.y
  );
  assert.ok(Math.abs(rotatedPivotPixel.x - initialPivotPixel.x) < 1e-5);
  assert.ok(Math.abs(rotatedPivotPixel.y - initialPivotPixel.y) < 1e-5);

  const shifted = setUnderlayPositionWithPivot(rotated, 10, -20);
  assert.deepEqual(shifted.pivotPoint, { x: 10, y: -20 });
  const shiftedPivotPixel = createImageCoordinateHelpers(shifted).worldToPixel(10, -20);
  assert.ok(Math.abs(shiftedPivotPixel.x - initialPivotPixel.x) < 1e-5);
  assert.ok(Math.abs(shiftedPivotPixel.y - initialPivotPixel.y) < 1e-5);

  const translated = translateUnderlayWithPivot(shifted, 5, 12);
  assert.deepEqual(translated.pivotPoint, { x: 15, y: -8 });

  // Grid-node snapping (Ctrl magnet)
  const snappedParts = snapPointToGridNode({ x: 13.7, y: -11.2 }, 2.5);
  assert.deepEqual(snappedParts, { x: 12.5, y: -10 });

  const snappedZero = snapPointToGridNode({ x: -0.4, y: 0.3 }, 5);
  assert.equal(Object.is(snappedZero.x, -0), false);
  assert.deepEqual(snappedZero, { x: 0, y: 0 });

  // Ruler span formatting for curve dimensions
  assert.equal(formatRulerSpanLabel(40, 'parts', 10, 12), '4p');
  assert.equal(formatRulerSpanLabel(155, 'parts', 10, 12), '1m 3,5p');
  assert.equal(formatRulerSpanLabel(120, 'parts', 10, 12), '1m 0p');
  assert.equal(formatRulerSpanLabel(35.5, 'mm', 10, 12), '35,5мм');
});

test('UI & Spline operations: continuity modes, De Casteljau split, merge admissibility, and underlay invariance', () => {
  let nodes: SplineNode[] = [
    {
      id: 'n0',
      anchor: { x: 100, y: 0 },
      handleIn: null,
      handleOut: { x: 120, y: 0 },
      continuity: 'smooth',
    },
    {
      id: 'n1',
      anchor: { x: 140, y: -20 },
      handleIn: { x: 130, y: -10 },
      handleOut: { x: 150, y: -30 },
      continuity: 'symmetric',
    },
    {
      id: 'n2',
      anchor: { x: 110, y: -60 },
      handleIn: { x: 125, y: -55 },
      handleOut: null,
      continuity: 'smooth',
    },
  ];

  // Moving outgoing handle of symmetric node n1 mirrors incoming handle in angle and length
  nodes = moveSplineNodeHandle(nodes, 1, 'out', { x: 155, y: -20 });
  const n1 = nodes[1];
  assert.ok(n1.handleIn && n1.handleOut);
  assert.ok(Math.abs(n1.handleIn.x - 125) < 1e-6);
  assert.ok(Math.abs(n1.handleIn.y - -20) < 1e-6);

  // Corner mode decouples handles
  nodes = setSplineNodeContinuity(nodes, 1, 'corner');
  nodes = moveSplineNodeHandle(nodes, 1, 'out', { x: 140, y: -40 });
  assert.ok(Math.abs((nodes[1].handleIn?.x ?? 0) - 125) < 1e-6);

  // De Casteljau split preserves exact point on Bezier curve at t = 0.4
  const expectedMid = evalCubicBezier(
    nodes[0].anchor,
    nodes[0].handleOut!,
    nodes[1].handleIn!,
    nodes[1].anchor,
    0.4
  );
  const splitRes = splitSplineSegment(nodes, 0, 0.4, 'inserted');
  assert.equal(splitRes.insertedIndex, 1);
  assert.ok(Math.hypot(splitRes.nodes[1].anchor.x - expectedMid.x, splitRes.nodes[1].anchor.y - expectedMid.y) < 1e-6);

  // Moving anchor translates attached handles together without affecting anything external
  const moved = moveSplineNodeAnchor(splitRes.nodes, 1, {
    x: expectedMid.x + 12,
    y: expectedMid.y - 8,
  });
  assert.ok(Math.abs((moved[1].handleOut?.x ?? 0) - (splitRes.nodes[1].handleOut!.x + 12)) < 1e-6);

  // Merging at smooth inserted node succeeds; sharp reversal corner rejects
  const merged = mergeSegmentsAtNode(splitRes.nodes, 1);
  assert.equal(merged.ok, true);
  assert.equal(merged.nodes.length, splitRes.nodes.length - 1);

  const sharpCornerNodes: SplineNode[] = [
    { id: 'a', anchor: { x: 100, y: 0 }, handleIn: null, handleOut: { x: 115, y: 0 }, continuity: 'smooth' },
    { id: 'b', anchor: { x: 140, y: 0 }, handleIn: { x: 130, y: 0 }, handleOut: { x: 120, y: -2 }, continuity: 'corner' },
    { id: 'c', anchor: { x: 90, y: -10 }, handleIn: { x: 100, y: -8 }, handleOut: null, continuity: 'smooth' },
  ];
  const badMerge = mergeSegmentsAtNode(sharpCornerNodes, 1);
  assert.equal(badMerge.ok, false);

  // Uniform arc-length resampling produces monotonic s and exact totalLength > chord
  const arcSampled = sampleSplineByArcLength(nodes, 41, 120);
  assert.equal(arcSampled.samples.length, 41);
  assert.ok(arcSampled.totalLength > 0);
  assert.ok(Math.abs(arcSampled.samples[0].s) < 1e-6);
  assert.ok(Math.abs(arcSampled.samples[40].s - arcSampled.totalLength) < 1e-4);

  // Removing nodes down to 1 and 0 (for Esc undo & Draw-mode node deletion)
  const afterRemoveMid = removeSplineNodeAt(nodes, 1);
  assert.equal(afterRemoveMid.length, 2);
  assert.equal(afterRemoveMid[0].handleIn, null);
  assert.equal(afterRemoveMid[1].handleOut, null);

  const afterRemoveLast = removeSplineNodeAt(afterRemoveMid, 1);
  assert.equal(afterRemoveLast.length, 1);
  assert.equal(afterRemoveLast[0].handleIn, null);
  assert.equal(afterRemoveLast[0].handleOut, null);

  const afterCancelStart = removeSplineNodeAt(afterRemoveLast, 0);
  assert.deepEqual(afterCancelStart, []);

  // Reversing spline nodes reverses order, swaps handles, and preserves exact curve geometry
  const rev = reverseSplineNodes(nodes);
  assert.equal(rev.length, nodes.length);
  assert.deepEqual(rev[0].anchor, nodes[2].anchor);
  assert.deepEqual(rev[2].anchor, nodes[0].anchor);
  assert.equal(rev[0].handleIn, null);
  assert.deepEqual(rev[0].handleOut, nodes[2].handleIn);
  assert.equal(rev[2].handleOut, null);
  assert.deepEqual(rev[2].handleIn, nodes[0].handleOut);
  assert.deepEqual(rev[1].handleIn, nodes[1].handleOut);
  assert.deepEqual(rev[1].handleOut, nodes[1].handleIn);

  const origSampled = sampleSplineByArcLength(nodes, 41, 120);
  const revSampled = sampleSplineByArcLength(rev, 41, 120);
  assert.ok(Math.abs(origSampled.totalLength - revSampled.totalLength) < 1e-4);
  for (let i = 0; i < origSampled.samples.length; i++) {
    const a = origSampled.samples[i];
    const b = revSampled.samples[revSampled.samples.length - 1 - i];
    assert.ok(Math.hypot(a.point.x - b.point.x, a.point.y - b.point.y) < 1e-3);
    assert.ok(Math.abs(a.tangent.x + b.tangent.x) < 1e-2);
    assert.ok(Math.abs(a.tangent.y + b.tangent.y) < 1e-2);
  }
});

test('Analyzer: recognizes presets (val semicircle, quarter val, ogee) and recovers accurate fit', async () => {
  const partMm = 10;

  // 1. Semicircle val preset -> val_two_quarters & circle_arc_one_center both closely fit semicircle
  const valPreset = PRIMITIVE_SPLINE_PRESETS.find((p) => p.id === 'preset_val_semicircle')!;
  const valNodes = instantiatePresetSpline(valPreset, partMm);
  const valReport = await analyzeSplineAgainstMethods(valNodes, BUILT_IN_CONSTRUCTION_METHODS, {
    partMm,
    sampleCount: 100,
    weights: DEFAULT_ANALYSIS_WEIGHTS,
  });
  assert.ok(valReport.results.length > 0);
  assert.equal(valReport.qualityTier, 'exact');
  assert.ok(valReport.results[0].metrics.rmseParts < 0.03);
  assert.ok(
    ['val_two_quarters', 'circle_arc_one_center'].includes(valReport.results[0].method.id)
  );
  // Expect treatise Fig. 9 incomplete records to be tracked without breaking analysis
  assert.equal(valReport.skippedIncomplete.length, 3);
  for (const inc of valReport.skippedIncomplete) {
    assert.ok((inc.missingConditions?.length ?? 0) > 0);
  }

  // 2. Quarter val preset -> quart_circle_arc / quart_ellipse_arc / circle_arc_one_center exact fit
  const qPreset = PRIMITIVE_SPLINE_PRESETS.find((p) => p.id === 'preset_quarter_val')!;
  const qNodes = instantiatePresetSpline(qPreset, partMm);
  const qReport = await analyzeSplineAgainstMethods(qNodes, BUILT_IN_CONSTRUCTION_METHODS, {
    partMm,
    sampleCount: 100,
    weights: DEFAULT_ANALYSIS_WEIGHTS,
  });
  assert.equal(qReport.qualityTier, 'exact');
  assert.ok(qReport.results[0].metrics.rmseParts < 0.02);
});

test('Analyzer: identifies synthesized ogee C1, scotia, 3-center compound curve, noise tolerance, and rejects mismatched shapes', async () => {
  const partMm = 10;
  const start: Point2D = { x: 100, y: 0 };
  const end: Point2D = { x: 135, y: -55 };

  // Synthesize ground truth C1 ogee
  const ogeeMethod = getMethod('ogee_two_tangent_arcs');
  const ogeeTruth = evaluateConstructionMethod(ogeeMethod, start, end, {
    inflectionU: 0.48,
    inflectionV: 0.05,
    tangentOffsetDeg: 24,
  });
  assert.equal(ogeeTruth.valid, true);
  const ogeeSampled = samplePrimitivesByArcLength(ogeeTruth.primitives, 49);
  const ogeeSpline = fitSplineFromSampledCurve(ogeeSampled.samples.map((s) => s.point));

  const ogeeReport = await analyzeSplineAgainstMethods(ogeeSpline, BUILT_IN_CONSTRUCTION_METHODS, {
    partMm,
    sampleCount: 90,
    weights: DEFAULT_ANALYSIS_WEIGHTS,
  });
  const ogeeMatch = ogeeReport.results.find((r) => r.method.id === 'ogee_two_tangent_arcs');
  assert.ok(ogeeMatch, 'Expected ogee_two_tangent_arcs in results');
  assert.ok(ogeeMatch.metrics.rmseParts < 0.08, `Expected low RMSE, got ${ogeeMatch.metrics.rmseParts}`);

  // Synthesize ground truth 3-center compound curve
  const threeMethod = getMethod('three_center_compound_arc');
  const threeTruth = evaluateConstructionMethod(threeMethod, start, { x: 110, y: -65 }, {
    u1: 0.28,
    v1: 0.25,
    u2: 0.7,
    v2: 0.26,
    tangent1OffsetDeg: 20,
  });
  assert.equal(threeTruth.valid, true);
  const threeSampled = samplePrimitivesByArcLength(threeTruth.primitives, 49);
  const threeSpline = fitSplineFromSampledCurve(threeSampled.samples.map((s) => s.point));

  // Add slight noise (±0.4 mm = 0.04 parts) to interior node
  const noisyThreeSpline = moveSplineNodeAnchor(threeSpline, 1, {
    x: threeSpline[1].anchor.x + 0.35,
    y: threeSpline[1].anchor.y - 0.25,
  });
  const threeReport = await analyzeSplineAgainstMethods(
    noisyThreeSpline,
    BUILT_IN_CONSTRUCTION_METHODS,
    { partMm, sampleCount: 90, weights: DEFAULT_ANALYSIS_WEIGHTS }
  );
  const threeMatch = threeReport.results.find(
    (r) => r.method.id === 'three_center_compound_arc'
  );
  assert.ok(threeMatch && threeMatch.metrics.rmseParts < 0.12);

  // Unsuitable jagged zigzag spline should be rated insufficient
  let zig: SplineNode[] = appendSplineNode([], { x: 100, y: 0 });
  zig = appendSplineNode(zig, { x: 160, y: -15 });
  zig = appendSplineNode(zig, { x: 70, y: -35 });
  zig = appendSplineNode(zig, { x: 175, y: -55 });
  zig = appendSplineNode(zig, { x: 100, y: -80 });
  const zigReport = await analyzeSplineAgainstMethods(zig, BUILT_IN_CONSTRUCTION_METHODS, {
    partMm,
    sampleCount: 90,
    weights: DEFAULT_ANALYSIS_WEIGHTS,
  });
  assert.equal(zigReport.qualityTier, 'insufficient');
});

test('Declarative JSON method evaluator & incomplete_source guard work as specified', () => {
  const fig9 = getMethod('val_treatise_fig9_v3');
  const fig9Eval = evaluateConstructionMethod(fig9, { x: 100, y: 0 }, { x: 100, y: -70 }, {});
  assert.equal(fig9Eval.valid, false);
  assert.ok((fig9.missingConditions?.length ?? 0) >= 3);

  const customDecl: ConstructionMethodSpec = {
    id: 'custom_two_chord_test',
    version: '1.0.0',
    name: 'Тестовая двудужная кривая',
    differentiatingFeature: 'Декларативный метод из 2 дуг через нормальное смещение',
    geometricPrinciple: 'Узел M на нормали в середине хорды',
    inputParams: [
      {
        key: 'midOffset',
        label: 'Смещение M',
        type: 'number',
        min: -30,
        max: 30,
        step: 1,
        defaultValue: 12,
        unitKind: 'part',
        description: 'Смещение промежуточного узла',
      },
    ],
    dependentQuantities: [],
    declarativeOps: ['1. Найти середину M со смещением midOffset', '2. Провести 2 дуги'],
    declarativeSteps: [
      { op: 'point_start', id: 'A' },
      { op: 'point_end', id: 'B' },
      { op: 'point_normal', id: 'M', from: 'A', to: 'B', t: 0.5, offset: 'midOffset' },
      { op: 'emit_chord_arc', from: 'A', to: 'M', sagitta: 4, left: true },
      { op: 'emit_chord_arc', from: 'M', to: 'B', sagitta: 4, left: true },
    ],
    admissibilityRules: ['|AB| > 0'],
    status: 'ready',
  };

  const ev = evaluateDeclarativeMethod(customDecl, { x: 100, y: 0 }, { x: 100, y: -60 }, {
    midOffset: 15,
  });
  assert.equal(ev.valid, true);
  assert.equal(ev.primitives.length, 2);
  assert.ok(Math.abs(ev.primitives[1].end.y - -60) < 1e-4);
});

test('Integration: saved primitive exports to parts.json schema, compiles and scales in DXFBuilder at 10mm and 15mm', () => {
  const start: Point2D = { x: 100, y: 0 };
  const end: Point2D = { x: 125, y: -50 };
  const method = getMethod('three_center_compound_arc');
  const ev = evaluateConstructionMethod(method, start, end, {
    u1: 0.28,
    v1: 0.22,
    u2: 0.72,
    v2: 0.22,
    tangent1OffsetDeg: 18,
  });
  assert.equal(ev.valid, true);

  const basePartMm = 10;
  const exported = ev.exportToPartCalls('proportional', basePartMm);
  assert.deepEqual(exported.args, ['width', 'height']);
  assert.equal(exported.parts.length, 3);

  const rawDataset: PartsDataset = {
    ...DEFAULT_PARTS_DATASET,
    custom_three_center_val: {
      level: 0,
      label: 'Тестовый трёхцентровой вал',
      section: 'Обломы (базовые)',
      differentiatingFeature: method.differentiatingFeature,
      methodId: method.id,
      methodVersion: method.version,
      semanticTermId: 'val',
      args: exported.args,
      parts: exported.parts,
      primitiveMeta: {
        startOffset: { dx: 0, dy: 0 },
        endOffset: { dx: (end.x - start.x) / basePartMm, dy: (start.y - end.y) / basePartMm },
        solvedParams: { u1: 0.28, v1: 0.22, u2: 0.72, v2: 0.22, tangent1OffsetDeg: 18 },
      },
    },
  };

  const validation = validatePartsDatasetInput(rawDataset);
  assert.equal(validation.ok, true);
  if (!validation.ok) return;

  const builder = new DXFBuilder(validation.dataset);

  // Compile at scale 1 part = 10 mm with width = 2.5 part, height = 5 part
  const c10 = builder.compileProfile(
    [
      {
        id: 'el-1',
        name: 'custom_three_center_val',
        args: { width: ['part', '*', 2.5], height: ['part', '*', 5] },
      },
    ],
    { partMm: 10, startXParts: 10, close: false }
  );
  assert.equal(c10.allPrimitives.length, 3);
  assert.ok(Math.abs(c10.endPoint.x - 125) < 1e-3);
  assert.ok(Math.abs(c10.endPoint.y - -50) < 1e-3);

  // Compile at scale 1 part = 15 mm -> must scale cleanly 1.5x
  const c15 = builder.compileProfile(
    [
      {
        id: 'el-1',
        name: 'custom_three_center_val',
        args: { width: ['part', '*', 2.5], height: ['part', '*', 5] },
      },
    ],
    { partMm: 15, startXParts: 10, close: false }
  );
  assert.ok(Math.abs(c15.endPoint.x - 150 - 37.5) < 1e-3);
  assert.ok(Math.abs(c15.endPoint.y - -75) < 1e-3);

  const dxf = builder.generateDxf(
    [
      {
        id: 'el-1',
        name: 'custom_three_center_val',
        args: { width: ['part', '*', 2.5], height: ['part', '*', 5] },
      },
    ],
    { partMm: 10, startXParts: 10, close: true }
  );
  assert.ok(dxf.includes('AcDbArc'), 'DXF should emit native ARC entities');
  assert.ok(dxf.includes('EOF'));

  // Modular mode export
  const modExported = ev.exportToPartCalls('modular', basePartMm);
  assert.deepEqual(modExported.args, ['part']);
  const modMetrics = compareCurveAgainstPrimitives(
    samplePrimitivesByArcLength(ev.primitives, 60).samples.map((s, i) => ({
      ...s,
      segmentIndex: 0,
      t: i / 59,
    })),
    samplePrimitivesByArcLength(ev.primitives, 60).densePoints,
    samplePrimitivesByArcLength(ev.primitives, 60).totalLength,
    ev.primitives,
    10,
    DEFAULT_ANALYSIS_WEIGHTS
  );
  assert.ok(modMetrics.rmseMm < 1e-3);
});

test('Session export naming: generates sequential method-based labels and unique keys for Примитивы section', () => {
  const method = getMethod('three_center_compound_arc');
  let ds: PartsDataset = { ...DEFAULT_PARTS_DATASET };

  const first = buildDefaultExportPrimitiveName(method, ds);
  assert.equal(first.sequenceNumber, 1);
  assert.equal(first.label, `${method.name} #1`);
  const firstKey = makeUniqueDatasetKey(first.label, ds);

  ds = {
    ...ds,
    [firstKey]: {
      level: 0,
      section: 'Примитивы',
      label: first.label,
      methodId: method.id,
      methodVersion: method.version,
      args: ['width', 'height'],
      parts: [{ name: 'line', args: { width: 'width', height: 'height' } }],
    },
  };

  const second = buildDefaultExportPrimitiveName(method, ds);
  assert.equal(second.sequenceNumber, 2);
  assert.equal(second.label, `${method.name} #2`);

  // Custom rename colliding with existing key should get _2 suffix
  const duplicateKey = makeUniqueDatasetKey(first.label, ds);
  assert.equal(duplicateKey, `${firstKey}_2`);

  const validation = validatePartsDatasetInput(ds);
  assert.equal(validation.ok, true);
  if (validation.ok) {
    assert.equal(validation.dataset[firstKey].section, 'Примитивы');
    assert.equal(firstKey in DEFAULT_PARTS_DATASET, false);
  }
});

test('Saved primitives classify into Примитивы and upsert at the end of the list', () => {
  const method = getMethod('three_center_compound_arc');
  let ds: PartsDataset = { ...DEFAULT_PARTS_DATASET };

  const firstKey = makeUniqueDatasetKey(`${method.name}_${method.id.slice(0, 6)}`, ds);
  ds = upsertDatasetEntryAtEnd(ds, firstKey, {
    level: 0,
    section: 'Примитивы',
    label: 'Пользовательский примитив 1',
    methodId: method.id,
    args: ['width', 'height'],
    parts: [{ name: 'line', args: { width: 'width', height: 'height' } }],
  });

  const secondKey = makeUniqueDatasetKey(`${method.name}_${method.id.slice(0, 6)}`, ds);
  assert.notEqual(secondKey, firstKey);
  ds = upsertDatasetEntryAtEnd(ds, secondKey, {
    level: 0,
    section: 'Примитивы',
    label: 'Пользовательский примитив 2',
    methodId: method.id,
    args: ['width', 'height'],
    parts: [{ name: 'line', args: { width: 'width', height: 'height' } }],
  });

  // Re-saving firstKey moves it to the end of custom primitives list
  ds = upsertDatasetEntryAtEnd(ds, firstKey, {
    level: 0,
    section: 'Примитивы',
    label: 'Пользовательский примитив 1 (обновлён)',
    methodId: method.id,
    args: ['width', 'height'],
    parts: [{ name: 'line', args: { width: 'width', height: 'height' } }],
  });

  const primitiveKeys = Object.entries(ds)
    .filter(([, node]) => isPrimitiveLibraryItem(node))
    .map(([k]) => k);
  assert.ok(primitiveKeys.includes('arc_center_perp_bisector_horizontal_end'));
  assert.deepEqual(primitiveKeys.slice(-2), [secondKey, firstKey]);

  // Built-in level 0 molding without methodId/primitiveMeta stays out of Примитивы
  assert.equal(isPrimitiveLibraryItem(DEFAULT_PARTS_DATASET.polochka), false);

  // Legacy PrimitiveBuilder level-0 node without explicit section still routes to Примитивы
  assert.equal(
    isPrimitiveLibraryItem({
      level: 0,
      label: 'Legacy saved primitive',
      methodId: method.id,
      args: ['width', 'height'],
      parts: [{ name: 'line', args: { width: 'width', height: 'height' } }],
    }),
    true
  );
});

test('Declarative compass-and-straightedge engine: French treatise 4-arc Scotie achieves C1 continuity, DXF export, and analyzer match', async () => {
  const scotia = getMethod('skocia_french_treatise');
  const start: Point2D = { x: 100, y: 0 };
  const end: Point2D = { x: 170, y: -90 };

  for (const khArcFrac of [0.5, 1 / 3]) {
    const ev = evaluateConstructionMethod(scotia, start, end, { khArcFrac });
    assert.equal(ev.valid, true, `French Scotie failed for khArcFrac=${khArcFrac}: ${ev.reason ?? ''}`);
    assert.equal(ev.primitives.length, 4);
    assert.ok(Math.hypot(ev.primitives[0].start.x - start.x, ev.primitives[0].start.y - start.y) < 1e-4);
    const last = ev.primitives[3];
    assert.ok(Math.hypot(last.end.x - end.x, last.end.y - end.y) < 1e-4);

    // Every junction (K, H, L) must be C1 tangent-continuous
    for (const kink of ev.inspector.junctionAnglesDeg) {
      assert.ok(kink < 0.05, `Expected C1 tangency, got kink ${kink}°`);
    }

    // Export to parts & compile in DXFBuilder
    const exported = ev.exportToPartCalls('proportional', 10);
    assert.equal(exported.parts.length, 4);
    const builder = new DXFBuilder({
      ...DEFAULT_PARTS_DATASET,
      test_french_scotia: {
        level: 0,
        section: 'Примитивы',
        label: 'Французская скоция',
        args: exported.args,
        parts: exported.parts,
      },
    });
    const compiled = builder.compileProfile(
      [
        {
          id: 'sc-1',
          name: 'test_french_scotia',
          args: { width: ['part', '*', 7], height: ['part', '*', 9] },
        },
      ],
      { partMm: 10, startXParts: 10, close: false }
    );
    assert.equal(compiled.allPrimitives.length, 4);
    assert.ok(Math.hypot(compiled.endPoint.x - end.x, compiled.endPoint.y - end.y) < 1e-2);
  }

  // Narrow box with 45 deg arc KH must reject backward cusp cleanly, while 30 deg remains valid
  const narrowEnd: Point2D = { x: 155, y: -90 };
  const narrowReject = evaluateConstructionMethod(scotia, start, narrowEnd, { khArcFrac: 0.5 });
  assert.equal(narrowReject.valid, false);
  const narrowOk = evaluateConstructionMethod(scotia, start, narrowEnd, { khArcFrac: 1 / 3 });
  assert.equal(narrowOk.valid, true);
  for (const kink of narrowOk.inspector.junctionAnglesDeg) {
    assert.ok(kink < 0.05);
  }

  // Mirrored orientation (dx < 0)
  const mirrored = evaluateConstructionMethod(scotia, { x: 170, y: 0 }, { x: 100, y: -90 }, {
    khArcFrac: 0.5,
  });
  assert.equal(mirrored.valid, true);
  assert.equal(mirrored.primitives.length, 4);
  for (const kink of mirrored.inspector.junctionAnglesDeg) {
    assert.ok(kink < 0.05);
  }

  // Invalid upward curve must be rejected cleanly by require guard
  const invalidUp = evaluateConstructionMethod(scotia, { x: 100, y: -90 }, { x: 170, y: 0 }, {
    khArcFrac: 0.5,
  });
  assert.equal(invalidUp.valid, false);

  // Analyzer recognition test
  const evDefault = evaluateConstructionMethod(scotia, start, end, { khArcFrac: 0.5 });
  assert.equal(evDefault.valid, true);
  const sampled = samplePrimitivesByArcLength(evDefault.primitives, 73);
  const segCount = 6;
  const scotiaSpline: SplineNode[] = [];
  for (let s = 0; s <= segCount; s++) {
    const idx = Math.round((s / segCount) * (sampled.samples.length - 1));
    const cur = sampled.samples[idx];
    const prev = sampled.samples[Math.max(0, idx - Math.round(72 / segCount))];
    const next = sampled.samples[Math.min(sampled.samples.length - 1, idx + Math.round(72 / segCount))];
    const hInLen = s === 0 ? 0 : Math.hypot(cur.point.x - prev.point.x, cur.point.y - prev.point.y) / 3;
    const hOutLen = s === segCount ? 0 : Math.hypot(next.point.x - cur.point.x, next.point.y - cur.point.y) / 3;
    scotiaSpline.push({
      id: makeSplineId(`sc-${s}`),
      anchor: { ...cur.point },
      handleIn: s === 0 ? null : { x: cur.point.x - cur.tangent.x * hInLen, y: cur.point.y - cur.tangent.y * hInLen },
      handleOut: s === segCount ? null : { x: cur.point.x + cur.tangent.x * hOutLen, y: cur.point.y + cur.tangent.y * hOutLen },
      continuity: 'smooth',
    });
  }
  const report = await analyzeSplineAgainstMethods(scotiaSpline, BUILT_IN_CONSTRUCTION_METHODS, {
    partMm: 10,
    sampleCount: 90,
    weights: DEFAULT_ANALYSIS_WEIGHTS,
  });
  const match = report.results.find((r) => r.method.id === 'skocia_french_treatise');
  assert.ok(match, 'Expected skocia_french_treatise in analysis ranking');
  assert.ok(match.metrics.rmseParts < 0.05, `Expected low RMSE, got ${match.metrics.rmseParts}`);
});

test('Declarative compass-and-straightedge engine: circle/line intersections, projections, and complex expressions', () => {
  const customCircleMethod: ConstructionMethodSpec = {
    id: 'test_euclid_relo_via_circles',
    version: '1.0.0',
    name: 'Тестовая дуга через intersect_circles и выражение',
    differentiatingFeature: 'Равносторонний треугольник через пересечение окружностей',
    geometricPrinciple: 'Пересечение двух окружностей радиуса chord и проекция середины',
    inputParams: [],
    dependentQuantities: [],
    declarativeOps: ['intersect_circles + emit_center_arc'],
    declarativeSteps: [
      { op: 'point_start', id: 'A' },
      { op: 'point_end', id: 'B' },
      { op: 'set_var', var: 'rad', value: '(chord * (1 + 1)) / 2' },
      { op: 'intersect_circles', c1: 'A', r1: 'rad', c2: 'B', r2: 'rad', select: 'left', id: 'C', kind: 'center' },
      { op: 'project_point', point: 'C', lineA: 'A', lineB: 'B', id: 'M' },
      { op: 'measure_dist', a: 'C', b: 'M', var: 'triH' },
      { op: 'require', left: 'abs(triH - (chord * sqrt(3) / 2))', cmp: '<', right: 0.05 },
      { op: 'emit_center_arc', center: 'C', from: 'A', to: 'B', direction: 'minor' },
    ],
    admissibilityRules: ['|AB| > 0'],
    status: 'ready',
  };

  const ev = evaluateDeclarativeMethod(customCircleMethod, { x: 100, y: 0 }, { x: 120, y: -40 }, {});
  assert.equal(ev.valid, true, ev.reason ?? '');
  assert.equal(ev.primitives.length, 1);
  assert.ok(Math.abs((ev.primitives[0].radius ?? 0) - Math.hypot(20, 40)) < 1e-3);

  // Test intersect_line_circle
  const lineCircleMethod: ConstructionMethodSpec = {
    id: 'test_line_circle_intersection',
    version: '1.0.0',
    name: 'Тест пересечения прямой и окружности',
    differentiatingFeature: 'Точка на луче и окружности',
    geometricPrinciple: 'Пересечение AB с окружностью радиуса chord/2 вокруг A',
    inputParams: [],
    dependentQuantities: [],
    declarativeOps: ['intersect_line_circle'],
    declarativeSteps: [
      { op: 'point_start', id: 'A' },
      { op: 'point_end', id: 'B' },
      { op: 'intersect_line_circle', lineA: 'A', lineB: 'B', center: 'A', radius: 'chord * 0.5', select: 'near_B', id: 'M' },
      { op: 'emit_line', from: 'A', to: 'M' },
      { op: 'emit_line', from: 'M', to: 'B' },
    ],
    admissibilityRules: ['|AB| > 0'],
    status: 'ready',
  };
  const lcEv = evaluateDeclarativeMethod(lineCircleMethod, { x: 0, y: 0 }, { x: 30, y: -40 }, {});
  assert.equal(lcEv.valid, true);
  assert.equal(lcEv.primitives.length, 2);
  assert.ok(Math.hypot(lcEv.primitives[0].end.x - 15, lcEv.primitives[0].end.y - -20) < 1e-4);
});

test('Method rebuild: primitivesToSplineNodes & evaluateMethodForEndpoints rebuild curve using only start and end points', () => {
  const userStart: Point2D = { x: 100, y: 0 };
  const userEnd: Point2D = { x: 170, y: -90 };

  for (const methodId of [
    'line_segment',
    'circle_arc_one_center',
    'quart_ellipse_arc',
    'val_two_quarters',
    'ogee_two_tangent_arcs',
    'skocia_french_treatise',
  ]) {
    const method = getMethod(methodId);
    const { evaluation } = evaluateMethodForEndpoints(method, userStart, userEnd);
    assert.equal(evaluation.valid, true, `Method ${methodId} failed: ${evaluation.reason ?? ''}`);

    const rebuilt = primitivesToSplineNodes(evaluation.primitives, userStart, userEnd);
    assert.ok(rebuilt.length >= 2);
    assert.ok(Math.hypot(rebuilt[0].anchor.x - userStart.x, rebuilt[0].anchor.y - userStart.y) < 1e-6);
    const last = rebuilt[rebuilt.length - 1];
    assert.ok(Math.hypot(last.anchor.x - userEnd.x, last.anchor.y - userEnd.y) < 1e-6);

    const sampled = sampleSplineByArcLength(rebuilt, 64, 140);
    const metrics = compareCurveAgainstPrimitives(
      sampled.samples,
      sampled.densePoints,
      sampled.totalLength,
      evaluation.primitives,
      10,
      DEFAULT_ANALYSIS_WEIGHTS
    );
    assert.ok(
      metrics.rmseMm < 0.05 && metrics.maxDeviationMm < 0.1,
      `Expected cubic Bezier spline to closely match ${methodId} primitives (rmse=${metrics.rmseMm}, max=${metrics.maxDeviationMm})`
    );
  }

  // Narrow box where French scotia default khArcFrac=0.5 fails, fallback picks admissible 1/3
  const scotia = getMethod('skocia_french_treatise');
  const narrow = evaluateMethodForEndpoints(scotia, { x: 100, y: 0 }, { x: 155, y: -90 });
  assert.equal(narrow.evaluation.valid, true);
  const narrowSpline = primitivesToSplineNodes(narrow.evaluation.primitives, { x: 100, y: 0 }, { x: 155, y: -90 });
  assert.equal(narrowSpline.length, 5);

  // Incomplete method stays invalid
  const fig9 = getMethod('val_treatise_fig9_v1');
  const inc = evaluateMethodForEndpoints(fig9, userStart, userEnd);
  assert.equal(inc.evaluation.valid, false);
});

test('Ruler bounds in Draw mode: calculates grid-snapped dimensions from first point to cursor', () => {
  // No points -> null
  assert.equal(
    computeCurveRulerBounds({
      anchorPoints: [],
      densePoints: [],
      cursorWorld: { x: 23, y: -37 },
      minorStepMm: 5,
      includeCursor: true,
    }),
    null
  );

  // 1 point in non-draw mode -> null
  assert.equal(
    computeCurveRulerBounds({
      anchorPoints: [{ x: 100, y: 0 }],
      densePoints: [],
      cursorWorld: { x: 123.4, y: -37.2 },
      minorStepMm: 5,
      includeCursor: false,
    }),
    null
  );

  // 1 point in draw mode -> snaps cursor (123.4, -37.2) to nearest 5mm grid node (125, -35)
  const onePt = computeCurveRulerBounds({
    anchorPoints: [{ x: 100, y: 0 }],
    densePoints: [],
    cursorWorld: { x: 123.4, y: -37.2 },
    minorStepMm: 5,
    includeCursor: true,
  });
  assert.ok(onePt);
  assert.deepEqual(onePt.snappedCursor, { x: 125, y: -35 });
  assert.equal(onePt.minX, 100);
  assert.equal(onePt.maxX, 125);
  assert.equal(onePt.minY, 0);
  assert.equal(onePt.maxY, 35);
  assert.equal(formatRulerSpanLabel(onePt.maxX - onePt.minX, 'parts', 10, 12), '2,5p');
  assert.equal(formatRulerSpanLabel(onePt.maxY - onePt.minY, 'parts', 10, 12), '3,5p');

  // 2 points + cursor extending further -> expands curve bounds to grid-snapped cursor
  const twoPts = computeCurveRulerBounds({
    anchorPoints: [
      { x: 100, y: 0 },
      { x: 120, y: -30 },
    ],
    densePoints: [
      { x: 100, y: 0 },
      { x: 112, y: -18 },
      { x: 120, y: -30 },
    ],
    cursorWorld: { x: 148.1, y: -58.9 },
    minorStepMm: 5,
    includeCursor: true,
  });
  assert.ok(twoPts);
  assert.deepEqual(twoPts.snappedCursor, { x: 150, y: -60 });
  assert.equal(twoPts.maxX - twoPts.minX, 50);
  assert.equal(twoPts.maxY - twoPts.minY, 60);
});

test('Method library sources: mergeConstructionMethods & sanitizeMethodSourceOverrides handle attach, edit, and clear', () => {
  const customWithRawSource: ConstructionMethodSpec = {
    ...getMethod('line_segment'),
    id: 'custom_with_source',
    name: 'Пользовательский метод',
    source: {
      urls: [
        { url: 'https://example.org/treatise', description: '   Описание источника   ' },
        { url: '   ', description: '' },
      ],
      printed: {
        title: '  Архитектурные ордера  ',
        pages: 'стр. 42',
      },
    },
  };

  const sanitizedOverrides = sanitizeMethodSourceOverrides({
    circle_arc_one_center: {
      urls: [{ url: 'https://vignola.example/arc', description: 'Чертёж вала' }],
      printed: { title: 'Правило пяти ордеров', responsibility: 'Виньола' },
    },
    val_treatise_fig9_v1: null,
    ignored_empty: { urls: [], printed: {} },
  });

  assert.equal('ignored_empty' in sanitizedOverrides, false);
  assert.equal(sanitizedOverrides.val_treatise_fig9_v1, null);

  const merged = mergeConstructionMethods(
    BUILT_IN_CONSTRUCTION_METHODS,
    [customWithRawSource],
    sanitizedOverrides
  );

  const builtInWithBoundSource = merged.find((m) => m.id === 'circle_arc_one_center');
  assert.ok(builtInWithBoundSource?.source);
  assert.equal(builtInWithBoundSource.source.urls?.[0]?.url, 'https://vignola.example/arc');
  assert.equal(builtInWithBoundSource.source.printed?.responsibility, 'Виньола');

  const clearedDefault = merged.find((m) => m.id === 'val_treatise_fig9_v1');
  assert.equal(clearedDefault?.source, undefined);

  const mergedCustom = merged.find((m) => m.id === 'custom_with_source');
  assert.ok(mergedCustom?.source);
  assert.equal(mergedCustom.source.urls?.length, 1);
  assert.equal(mergedCustom.source.urls?.[0]?.description, 'Описание источника');
  assert.equal(mergedCustom.source.printed?.title, 'Архитектурные ордера');

  // Round-trip import of both single method object and exported array bundle
  const singleRes = normalizeImportedMethodsPayload(mergedCustom);
  assert.equal(singleRes.ok, true);
  if (singleRes.ok) {
    assert.equal(singleRes.methods.length, 1);
    assert.equal(singleRes.methods[0].id, 'custom_with_source');
  }

  const arrayRes = normalizeImportedMethodsPayload([
    mergedCustom,
    {
      id: 'second_custom_method',
      name: 'Второй метод',
      differentiatingFeature: 'Признак 2',
      geometricPrinciple: 'Принцип 2',
      declarativeSteps: [{ op: 'point_start', id: 'A' }],
    },
  ]);
  assert.equal(arrayRes.ok, true);
  if (arrayRes.ok) {
    assert.equal(arrayRes.methods.length, 2);
    assert.equal(arrayRes.methods[1].version, '1.0.0');
  }

  const invalidRes = normalizeImportedMethodsPayload([{ id: 'no_name' }]);
  assert.equal(invalidRes.ok, false);
});

test('Library base primitives: Энтазис колонны (column) defaults to 9.5, 12, 140, 24', () => {
  const columnSpec = BASE_PRIMITIVES.find((p) => p.name === 'column');
  assert.ok(columnSpec, 'Expected column entry in BASE_PRIMITIVES');
  assert.equal(columnSpec.label, 'Энтазис колонны (column)');
  assert.deepEqual(
    columnSpec.args.map((a) => ({ key: a.key, defaultValue: a.defaultValue })),
    [
      { key: 'top_radius', defaultValue: 9.5 },
      { key: 'base_radius', defaultValue: 12 },
      { key: 'height', defaultValue: 140 },
      { key: 'd', defaultValue: 24 },
    ]
  );

  // DXFBuilder with BASE_PRIMITIVES part-scaled defaults (9.5, 12, 140, 24) at partMm = 10
  const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
  const compiled = builder.compileProfile(
    [
      {
        id: 'col-default',
        name: 'column',
        args: {
          top_radius: ['part', '*', 9.5],
          base_radius: ['part', '*', 12],
          height: ['part', '*', 140],
          d: 24,
        },
      },
    ],
    { partMm: 10, startXParts: 9.5, close: false }
  );
  assert.ok(Math.abs(compiled.endPoint.x - 120) < 1e-4);
  assert.ok(Math.abs(compiled.endPoint.y - -1400) < 1e-4);
  assert.equal(compiled.allPrimitives.length, 1);

  // DXFBuilder fallback when args are omitted uses 9.5 -> 12 (ΔX = 2.5mm) and height = 140mm
  const fallbackCompiled = builder.compileProfile(
    [{ id: 'col-fallback', name: 'column', args: {} }],
    { partMm: 10, startXParts: 9.5, close: false }
  );
  assert.ok(Math.abs(fallbackCompiled.endPoint.x - 97.5) < 1e-4);
  assert.ok(Math.abs(fallbackCompiled.endPoint.y - -140) < 1e-4);
});

test('Library base primitives: Энтазис колонны (column) defaults to 9.5, 12, 140, 24', () => {
  const columnSpec = BASE_PRIMITIVES.find((p) => p.name === 'column');
  assert.ok(columnSpec, 'Expected column entry in BASE_PRIMITIVES');
  assert.equal(columnSpec.label, 'Энтазис колонны (column)');
  assert.deepEqual(
    columnSpec.args.map((a) => ({ key: a.key, defaultValue: a.defaultValue })),
    [
      { key: 'top_radius', defaultValue: 9.5 },
      { key: 'base_radius', defaultValue: 12 },
      { key: 'height', defaultValue: 140 },
      { key: 'd', defaultValue: 24 },
    ]
  );

  // DXFBuilder with BASE_PRIMITIVES part-scaled defaults (9.5, 12, 140, 24) at partMm = 10
  const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
  const compiled = builder.compileProfile(
    [
      {
        id: 'col-default',
        name: 'column',
        args: {
          top_radius: ['part', '*', 9.5],
          base_radius: ['part', '*', 12],
          height: ['part', '*', 140],
          d: 24,
        },
      },
    ],
    { partMm: 10, startXParts: 9.5, close: false }
  );
  assert.ok(Math.abs(compiled.endPoint.x - 120) < 1e-4);
  assert.ok(Math.abs(compiled.endPoint.y - -1400) < 1e-4);
  assert.equal(compiled.allPrimitives.length, 1);

  // DXFBuilder fallback when args are omitted uses 9.5 -> 12 (ΔX = 2.5mm) and height = 140mm
  const fallbackCompiled = builder.compileProfile(
    [{ id: 'col-fallback', name: 'column', args: {} }],
    { partMm: 10, startXParts: 9.5, close: false }
  );
  assert.ok(Math.abs(fallbackCompiled.endPoint.x - 97.5) < 1e-4);
  assert.ok(Math.abs(fallbackCompiled.endPoint.y - -140) < 1e-4);
});

test('Library base primitives: Энтазис колонны (column) defaults to 9.5, 12, 140, 24', () => {
  const columnSpec = BASE_PRIMITIVES.find((p) => p.name === 'column');
  assert.ok(columnSpec, 'Expected column entry in BASE_PRIMITIVES');
  assert.equal(columnSpec.label, 'Энтазис колонны (column)');
  assert.deepEqual(
    columnSpec.args.map((a) => ({ key: a.key, defaultValue: a.defaultValue })),
    [
      { key: 'top_radius', defaultValue: 9.5 },
      { key: 'base_radius', defaultValue: 12 },
      { key: 'height', defaultValue: 140 },
      { key: 'd', defaultValue: 24 },
    ]
  );

  // DXFBuilder with BASE_PRIMITIVES part-scaled defaults (9.5, 12, 140, 24) at partMm = 10
  const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
  const compiled = builder.compileProfile(
    [
      {
        id: 'col-default',
        name: 'column',
        args: {
          top_radius: ['part', '*', 9.5],
          base_radius: ['part', '*', 12],
          height: ['part', '*', 140],
          d: 24,
        },
      },
    ],
    { partMm: 10, startXParts: 9.5, close: false }
  );
  assert.ok(Math.abs(compiled.endPoint.x - 120) < 1e-4);
  assert.ok(Math.abs(compiled.endPoint.y - -1400) < 1e-4);
  assert.equal(compiled.allPrimitives.length, 1);

  // DXFBuilder fallback when args are omitted uses 9.5 -> 12 (ΔX = 2.5mm) and height = 140mm
  const fallbackCompiled = builder.compileProfile(
    [{ id: 'col-fallback', name: 'column', args: {} }],
    { partMm: 10, startXParts: 9.5, close: false }
  );
  assert.ok(Math.abs(fallbackCompiled.endPoint.x - 97.5) < 1e-4);
  assert.ok(Math.abs(fallbackCompiled.endPoint.y - -140) < 1e-4);
});

test('Built-in method & primitive: arc_center_perp_bisector_horizontal_end evaluates, compiles, previews, and matches curve', async () => {
  const method = getMethod('arc_center_perp_bisector_horizontal_end');
  assert.equal(method.status, 'ready');

  const node = DEFAULT_PARTS_DATASET.arc_center_perp_bisector_horizontal_end;
  assert.ok(node, 'Expected built-in primitive in DEFAULT_PARTS_DATASET');
  assert.equal(node.section, 'Примитивы');
  assert.equal(isPrimitiveLibraryItem(node), true);
  assert.equal(node.methodId, method.id);

  const validation = validatePartsDatasetInput(DEFAULT_PARTS_DATASET);
  assert.equal(validation.ok, true);

  const start: Point2D = { x: 0, y: 0 };
  const end: Point2D = { x: 27.5, y: 30 };
  const ev = evaluateConstructionMethod(method, start, end, {});
  assert.equal(ev.valid, true, ev.reason);
  assert.equal(ev.primitives.length, 1);
  assert.equal(ev.primitives[0].kind, 'arc');

  const centerF = ev.auxPoints.find((p) => p.label === 'F' && p.kind === 'center');
  assert.ok(centerF, 'Expected center point F');
  assert.ok(Math.abs(centerF.point.y - end.y) < 1e-4);
  const rA = Math.hypot(start.x - centerF.point.x, start.y - centerF.point.y);
  const rB = Math.hypot(end.x - centerF.point.x, end.y - centerF.point.y);
  assert.ok(Math.abs(rA - rB) < 1e-4);

  const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
  const el: ConstructorElement = {
    id: 'builtin-arc-test',
    name: 'arc_center_perp_bisector_horizontal_end',
    args: {
      width: ['part', '*', node.primitiveMeta?.endOffset?.dx ?? 2.75],
      height: ['part', '*', node.primitiveMeta?.endOffset?.dy ?? -3],
    },
  };
  const compiled = builder.compileProfile([el], {
    partMm: 10,
    startXParts: 0,
    close: false,
  });
  assert.equal(compiled.items.length, 1);
  assert.ok(Math.abs(compiled.endPoint.x - 27.5) < 1e-3);
  assert.ok(Math.abs(compiled.endPoint.y - 30) < 1e-3);

  const constr = resolveElementConstructionGeometry({
    element: el,
    compiledItem: compiled.items[0],
    dataset: DEFAULT_PARTS_DATASET,
    allMethods: BUILT_IN_CONSTRUCTION_METHODS,
  });
  assert.ok(constr);
  assert.equal(constr.methodName, method.name);
  assert.ok(constr.auxPoints.some((p) => p.label === 'F' && p.kind === 'center'));
  assert.ok(constr.auxPoints.some((p) => p.label === 'C'));
  assert.ok(constr.auxPoints.some((p) => p.label === 'H'));

  const preview = buildLibraryElementPreview({
    kind: 'dataset',
    key: 'arc_center_perp_bisector_horizontal_end',
    dataset: DEFAULT_PARTS_DATASET,
    allMethods: BUILT_IN_CONSTRUCTION_METHODS,
  });
  assert.ok(preview);
  assert.equal(preview.methodName, method.name);
  assert.ok(preview.construction !== null);

  const spline: SplineNode[] = [
    {
      id: 'n1',
      anchor: { x: 0, y: 0 },
      handleIn: null,
      handleOut: { x: 15.559347622180752, y: 1.355549224659679 },
      continuity: 'smooth',
    },
    {
      id: 'n2',
      anchor: { x: 27.5, y: 30 },
      handleIn: { x: 27.499999999999996, y: 14.381715455007956 },
      handleOut: null,
      continuity: 'smooth',
    },
  ];
  const report = await analyzeSplineAgainstMethods(spline, BUILT_IN_CONSTRUCTION_METHODS, {
    partMm: 10,
    sampleCount: 100,
    weights: DEFAULT_ANALYSIS_WEIGHTS,
  });
  assert.equal(report.results[0]?.method.id, 'arc_center_perp_bisector_horizontal_end');
});

