import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_COMPOSITION_TEMPLATES,
  bindPrimitivesToSymmetryPlanes,
  buildCircleArcSvgPath,
  buildCurveSvgPath,
  computeDimensionMeasurement,
  evaluateCompositionCurveSpecPoints,
  extractCompositionPaths,
  extractCompositionTrajectoryPoints,
  mergeCompositions,
  mirrorPrimitiveAcrossSymmetry,
  parseCompositionJson,
  projectVec3ToPlane,
  removePrimitiveWithSymmetryCleanup,
  sampleCompositionCirclePoints,
  sampleCompositionCurvePoints,
  serializeCompositionJson,
  serializeCompositionsBundleJson,
  synchronizeCompositionSymmetry,
  unbindPrimitivesFromSymmetry,
  unprojectPlaneToVec3,
  type CompositionPrimitive,
  type SavedComposition,
} from '../lib/composition';
import { buildSweepPathPoints } from '../lib/three-d/tessellate';
import { getLodConfig } from '../lib/three-d/lod';

describe('composition 3D library', () => {
  it('projects and unprojects coordinates accurately across XY, XZ, ZY planes', () => {
    const pt = { x: 120, y: 45, z: -80 };
    const xy = projectVec3ToPlane(pt, 'XY');
    assert.deepEqual(xy, { u: 120, v: 45, third: -80 });
    assert.deepEqual(unprojectPlaneToVec3('XY', xy.u, xy.v, xy.third), pt);

    const xz = projectVec3ToPlane(pt, 'XZ');
    assert.deepEqual(xz, { u: 120, v: -80, third: 45 });
    assert.deepEqual(unprojectPlaneToVec3('XZ', xz.u, xz.v, xz.third), pt);

    const zy = projectVec3ToPlane(pt, 'ZY');
    assert.deepEqual(zy, { u: -80, v: 45, third: 120 });
    assert.deepEqual(unprojectPlaneToVec3('ZY', zy.u, zy.v, zy.third), pt);
  });

  it('computes length, radius, and 3D angle dimension measurements', () => {
    const lenDim: CompositionPrimitive = {
      id: 'd1',
      kind: 'dimension',
      name: 'Длина',
      color: '#14b8a6',
      tag: 'размер',
      groupId: null,
      plane: 'XY',
      visible: true,
      locked: false,
      dimensionKind: 'length',
      points: [
        { x: 0, y: 0, z: 0 },
        { x: 300, y: 400, z: 0 },
      ],
    };
    const resLen = computeDimensionMeasurement(lenDim);
    assert.ok(resLen);
    assert.equal(Math.round(resLen.value), 500);
    assert.equal(resLen.labelMm, '500 мм');

    const radDim: CompositionPrimitive = {
      id: 'd2',
      kind: 'dimension',
      name: 'Радиус',
      color: '#14b8a6',
      tag: 'размер',
      groupId: null,
      plane: 'XZ',
      visible: true,
      locked: false,
      dimensionKind: 'radius',
      points: [
        { x: 100, y: 0, z: 100 },
        { x: 100, y: 0, z: 225 },
      ],
    };
    const resRad = computeDimensionMeasurement(radDim);
    assert.ok(resRad);
    assert.equal(Math.round(resRad.value), 125);
    assert.equal(resRad.labelMm, 'R 125 мм');

    const angDim: CompositionPrimitive = {
      id: 'd3',
      kind: 'dimension',
      name: 'Угол',
      color: '#14b8a6',
      tag: 'размер',
      groupId: null,
      plane: 'XY',
      visible: true,
      locked: false,
      dimensionKind: 'angle',
      points: [
        { x: 100, y: 0, z: 0 },
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 100, z: 0 },
      ],
    };
    const resAng = computeDimensionMeasurement(angDim);
    assert.ok(resAng);
    assert.equal(Math.round(resAng.value), 90);
    assert.equal(resAng.labelMm, '90°');
  });

  it('mirrors 3D primitives across symmetry_line and symmetry_plane', () => {
    const seg: CompositionPrimitive = {
      id: 's1',
      kind: 'segment',
      name: 'Левый отвод',
      color: '#0ea5e9',
      tag: 'отвод',
      groupId: null,
      plane: 'XZ',
      visible: true,
      locked: false,
      p1: { x: -120, y: 20, z: 0 },
      p2: { x: -120, y: 20, z: 150 },
    };

    const symPlane: CompositionPrimitive = {
      id: 'sp1',
      kind: 'symmetry_plane',
      name: 'Плоскость YZ',
      color: '#a855f7',
      tag: 'симметрия',
      groupId: null,
      plane: 'XZ',
      visible: true,
      locked: false,
      position: { x: 0, y: 0, z: 0 },
      symmetryPlaneAxis: 'ZY',
      planeNormal: { x: 1, y: 0, z: 0 },
    };

    const mirroredPlane = mirrorPrimitiveAcrossSymmetry(seg, symPlane, 's1-m');
    assert.deepEqual(mirroredPlane.p1, { x: 120, y: 20, z: 0 });
    assert.deepEqual(mirroredPlane.p2, { x: 120, y: 20, z: 150 });

    const symLine: CompositionPrimitive = {
      id: 'sl1',
      kind: 'symmetry_line',
      name: 'Ось Z',
      color: '#ec4899',
      tag: 'симметрия',
      groupId: null,
      plane: 'XZ',
      visible: true,
      locked: false,
      p1: { x: 0, y: 0, z: -100 },
      p2: { x: 0, y: 0, z: 200 },
    };

    const mirroredLine = mirrorPrimitiveAcrossSymmetry(seg, symLine, 's1-ml');
    assert.deepEqual(mirroredLine.p1, { x: 120, y: -20, z: 0 });
    assert.deepEqual(mirroredLine.p2, { x: 120, y: -20, z: 150 });
  });

  it('samples Bezier curves and circles and extracts ordered trajectory normalized to anchor', () => {
    const curvePrim: CompositionPrimitive = {
      id: 'c1',
      kind: 'curve',
      name: 'Кривая',
      color: '#f59e0b',
      tag: '',
      groupId: 'g1',
      plane: 'XZ',
      visible: true,
      locked: false,
      p1: { x: 100, y: 0, z: 100 },
      c1: { x: 100, y: 0, z: 200 },
      p2: { x: 200, y: 0, z: 200 },
    };
    const curvePts = sampleCompositionCurvePoints(curvePrim, 10);
    assert.equal(curvePts.length, 11);
    assert.deepEqual(curvePts[0], { x: 100, y: 0, z: 100 });
    assert.deepEqual(curvePts[10], { x: 200, y: 0, z: 200 });

    const circlePrim: CompositionPrimitive = {
      id: 'cir1',
      kind: 'circle',
      name: 'Дуга 90',
      color: '#8b5cf6',
      tag: '',
      groupId: null,
      plane: 'XZ',
      visible: true,
      locked: false,
      position: { x: 0, y: 0, z: 0 },
      radiusMm: 100,
      startAngleDeg: 0,
      endAngleDeg: 90,
    };
    const arcPts = sampleCompositionCirclePoints(circlePrim, 24);
    assert.ok(arcPts.length >= 6);
    assert.deepEqual(arcPts[0], { x: 100, y: 0, z: 0 });
    assert.deepEqual(arcPts[arcPts.length - 1], { x: 0, y: 0, z: 100 });

    const anchorPrim: CompositionPrimitive = {
      id: 'a1',
      kind: 'anchor',
      name: 'Привязка',
      color: '#ef4444',
      tag: 'привязка',
      groupId: null,
      plane: 'XZ',
      visible: true,
      locked: false,
      position: { x: 100, y: 0, z: 100 },
    };
    const segPrim: CompositionPrimitive = {
      id: 's2',
      kind: 'segment',
      name: 'Продолжение',
      color: '#0ea5e9',
      tag: '',
      groupId: 'g1',
      plane: 'XY',
      visible: true,
      locked: false,
      p1: { x: 200, y: 0, z: 200 },
      p2: { x: 200, y: 120, z: 200 },
    };

    const traj = extractCompositionTrajectoryPoints(
      [curvePrim, segPrim, anchorPrim],
      { normalizeToAnchor: true, curveSamples: 12 }
    );
    assert.equal(traj.usedAnchor, true);
    assert.equal(traj.usedPrimitiveCount, 2);
    assert.deepEqual(traj.points[0], { x: 0, y: 0, z: 0 });
    assert.deepEqual(traj.points[traj.points.length - 1], {
      x: 100,
      y: 120,
      z: 100,
    });
    assert.ok(traj.totalLengthMm > 200);
  });

  it('merges compositions with offset and roundtrips JSON export/import', () => {
    const base = DEFAULT_COMPOSITION_TEMPLATES[0];
    const incoming = DEFAULT_COMPOSITION_TEMPLATES[1];
    const merged = mergeCompositions(base, incoming, { x: 500, y: 10, z: 0 });
    assert.equal(
      merged.primitives.length,
      base.primitives.length + incoming.primitives.length
    );
    assert.equal(
      merged.groups.length,
      base.groups.length + incoming.groups.length
    );

    const shiftedIncomingSeg = merged.primitives.find(
      (p) => p.name === incoming.primitives[0].name
    );
    assert.ok(shiftedIncomingSeg?.p1);
    assert.equal(shiftedIncomingSeg.p1.x, incoming.primitives[0].p1!.x + 500);
    assert.equal(shiftedIncomingSeg.p1.y, incoming.primitives[0].p1!.y + 10);

    const singleJson = serializeCompositionJson(merged);
    const parsedSingle = parseCompositionJson(singleJson);
    assert.equal(parsedSingle.error, undefined);
    assert.equal(parsedSingle.compositions.length, 1);
    assert.equal(parsedSingle.compositions[0].primitives.length, merged.primitives.length);

    const bundleJson = serializeCompositionsBundleJson(DEFAULT_COMPOSITION_TEMPLATES);
    const parsedBundle = parseCompositionJson(bundleJson);
    assert.equal(parsedBundle.error, undefined);
    assert.equal(parsedBundle.compositions.length, 2);

    const bad = parseCompositionJson('{not json');
    assert.ok(bad.error);
    const invalidShape = parseCompositionJson(JSON.stringify({ hello: 'world' }));
    assert.ok(invalidShape.error);
  });

  it('binds primitives to 1 or 2 symmetry planes and synchronizes edits bidirectionally', () => {
    const seg: CompositionPrimitive = {
      id: 'seg-1',
      kind: 'segment',
      name: 'Элемент',
      color: '#0ea5e9',
      tag: 'карниз',
      groupId: null,
      plane: 'XZ',
      visible: true,
      locked: false,
      p1: { x: -100, y: 20, z: 50 },
      p2: { x: -60, y: 20, z: 120 },
    };
    const planeZY: CompositionPrimitive = {
      id: 'pl-zy',
      kind: 'symmetry_plane',
      name: 'ZY',
      color: '#a855f7',
      tag: 'симметрия',
      groupId: null,
      plane: 'XZ',
      visible: true,
      locked: false,
      position: { x: 0, y: 0, z: 0 },
      symmetryPlaneAxis: 'ZY',
      planeNormal: { x: 1, y: 0, z: 0 },
      sizeMm: 240,
    };
    const planeXY: CompositionPrimitive = {
      id: 'pl-xy',
      kind: 'symmetry_plane',
      name: 'XY',
      color: '#8b5cf6',
      tag: 'симметрия',
      groupId: null,
      plane: 'XZ',
      visible: true,
      locked: false,
      position: { x: 0, y: 0, z: 0 },
      symmetryPlaneAxis: 'XY',
      planeNormal: { x: 0, y: 0, z: 1 },
      sizeMm: 240,
    };

    // Bind to 1 plane -> 1 clone
    const bound1 = bindPrimitivesToSymmetryPlanes([seg, planeZY, planeXY], ['seg-1'], ['pl-zy']);
    assert.equal(bound1.boundSources, 1);
    assert.equal(bound1.createdClones, 1);
    const clone1 = bound1.primitives.find((p) => p.symmetryBinding?.appliedPlaneIds.length === 1);
    assert.ok(clone1);
    assert.deepEqual(clone1.p1, { x: 100, y: 20, z: 50 });

    // Edit clone -> syncs back to source via inverse reflection
    const editedCloneList = bound1.primitives.map((p) =>
      p.id === clone1.id ? { ...p, p1: { x: 180, y: 40, z: 75 }, color: '#ef4444' } : p
    );
    const syncedFromClone = synchronizeCompositionSymmetry(editedCloneList, clone1.id);
    const updatedSource = syncedFromClone.find((p) => p.id === 'seg-1');
    assert.ok(updatedSource);
    assert.deepEqual(updatedSource.p1, { x: -180, y: 40, z: 75 });
    assert.equal(updatedSource.color, '#ef4444');

    // Bind to 2 planes -> 3 clones (4-way symmetry)
    const bound2 = bindPrimitivesToSymmetryPlanes(syncedFromClone, ['seg-1'], ['pl-zy', 'pl-xy']);
    assert.equal(bound2.boundSources, 1);
    assert.equal(bound2.createdClones, 3);
    const clones2 = bound2.primitives.filter((p) => (p.symmetryBinding?.appliedPlaneIds.length ?? 0) > 0);
    assert.equal(clones2.length, 3);
    const diagClone = clones2.find((p) => p.symmetryBinding?.appliedPlaneIds.length === 2);
    assert.ok(diagClone);
    assert.deepEqual(diagClone.p1, { x: 180, y: 40, z: -75 });

    // Move symmetry plane -> all bound clones follow
    const shiftedPlaneList = bound2.primitives.map((p) =>
      p.id === 'pl-zy' ? { ...p, position: { x: 20, y: 0, z: 0 } } : p
    );
    const syncedFromPlane = synchronizeCompositionSymmetry(shiftedPlaneList, 'pl-zy');
    const diagAfterPlaneShift = syncedFromPlane.find((p) => p.id === diagClone.id);
    assert.deepEqual(diagAfterPlaneShift?.p1, { x: 220, y: 40, z: -75 });

    // JSON roundtrip preserves symmetryBinding
    const comp: SavedComposition = {
      id: 'c-sym',
      name: 'Sym',
      tag: '',
      color: '#0ea5e9',
      partMm: 10,
      moduleParts: 12,
      primitives: syncedFromPlane,
      groups: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const reparsed = parseCompositionJson(serializeCompositionJson(comp));
    assert.equal(reparsed.error, undefined);
    const reparsedDiag = reparsed.compositions[0].primitives.find((p) => p.id === diagClone.id);
    assert.equal(reparsedDiag?.symmetryBinding?.sourceId, 'seg-1');

    // Merge remaps symmetryBinding IDs cleanly
    const merged = mergeCompositions(comp, comp, { x: 0, y: 0, z: 0 });
    const mergedBindings = merged.primitives.filter((p) => Boolean(p.symmetryBinding));
    assert.equal(mergedBindings.length, 8);
    const distinctGroupKeys = new Set(mergedBindings.map((p) => p.symmetryBinding!.groupKey));
    assert.equal(distinctGroupKeys.size, 2);

    // Delete one symmetry plane -> drops clones depending on it, preserves surviving clone
    const cleanedPlane = removePrimitiveWithSymmetryCleanup(syncedFromPlane, 'pl-xy');
    const remainingFamily = cleanedPlane.primitives.filter((p) => Boolean(p.symmetryBinding));
    assert.equal(remainingFamily.length, 2); // source + ZY clone

    // Unbind removing clones
    const unboundRemove = unbindPrimitivesFromSymmetry(cleanedPlane.primitives, ['seg-1'], 'remove_clones');
    assert.equal(unboundRemove.filter((p) => Boolean(p.symmetryBinding)).length, 0);
    assert.ok(unboundRemove.find((p) => p.id === 'seg-1'));
    assert.equal(unboundRemove.length, 2); // seg-1 + pl-zy

    // Unbind keeping clones
    const unboundKeep = unbindPrimitivesFromSymmetry(cleanedPlane.primitives, ['seg-1'], 'keep_clones');
    assert.equal(unboundKeep.filter((p) => Boolean(p.symmetryBinding)).length, 0);
    assert.equal(unboundKeep.length, 3); // seg-1 + cloneZY + pl-zy
  });

  it('preserves rich metadata and source fields (URLs and printed edition) across JSON roundtrip', () => {
    const rich: SavedComposition = {
      ...DEFAULT_COMPOSITION_TEMPLATES[0],
      id: 'c-meta-1',
      name: 'Портал с источниками',
      section: 'Порталы',
      tag: 'барокко',
      author: 'Архитектор Тест',
      description: 'Композиция с двумя независимыми траекториями.',
      differentiatingFeature: 'Асимметричный вынос',
      source: {
        urls: [
          {
            description: 'Wikimedia',
            url: 'https://commons.wikimedia.org/wiki/File:Order.svg',
          },
        ],
        printed: {
          title: 'Правило пяти ордеров архитектуры',
          responsibility: 'Дж. Бароцци да Виньола',
          publication: 'Рим, 1562',
          pages: 'табл. IV',
        },
      },
    };

    const json = serializeCompositionJson(rich);
    const parsed = parseCompositionJson(json);
    assert.equal(parsed.error, undefined);
    const out = parsed.compositions[0];
    assert.equal(out.name, 'Портал с источниками');
    assert.equal(out.section, 'Порталы');
    assert.equal(out.author, 'Архитектор Тест');
    assert.equal(out.description, 'Композиция с двумя независимыми траекториями.');
    assert.equal(out.differentiatingFeature, 'Асимметричный вынос');
    assert.equal(out.source?.urls?.length, 1);
    assert.equal(out.source?.urls?.[0].description, 'Wikimedia');
    assert.equal(out.source?.printed?.title, 'Правило пяти ордеров архитектуры');
    assert.equal(out.source?.printed?.publication, 'Рим, 1562');
    assert.equal(out.source?.printed?.pages, 'табл. IV');
  });

  it('extracts independent composition paths without merging, preserving closed loops and anchor shift', () => {
    const primitives: CompositionPrimitive[] = [
      {
        id: 'anchor-0',
        kind: 'anchor',
        name: 'Начало',
        color: '#ef4444',
        tag: '',
        groupId: null,
        plane: 'XZ',
        visible: true,
        locked: false,
        position: { x: 100, y: 0, z: 50 },
      },
      {
        id: 'seg-a',
        kind: 'segment',
        name: 'Путь А',
        color: '#0ea5e9',
        tag: '',
        groupId: null,
        plane: 'XZ',
        visible: true,
        locked: false,
        p1: { x: 100, y: 0, z: 50 },
        p2: { x: 300, y: 0, z: 50 },
      },
      {
        id: 'seg-b',
        kind: 'segment',
        name: 'Путь Б',
        color: '#10b981',
        tag: '',
        groupId: null,
        plane: 'XZ',
        visible: true,
        locked: false,
        p1: { x: 100, y: 120, z: 250 },
        p2: { x: 300, y: 120, z: 250 },
      },
      {
        id: 'cir-closed',
        kind: 'circle',
        name: 'Кольцо',
        color: '#8b5cf6',
        tag: '',
        groupId: null,
        plane: 'XZ',
        visible: true,
        locked: false,
        position: { x: 200, y: 0, z: 150 },
        radiusMm: 40,
        startAngleDeg: 0,
        endAngleDeg: 360,
      },
      {
        id: 'helper-1',
        kind: 'construction_line',
        name: 'Вспомогательная',
        color: '#94a3b8',
        tag: '',
        groupId: null,
        plane: 'XZ',
        visible: true,
        locked: false,
        p1: { x: 0, y: 0, z: 0 },
        p2: { x: 500, y: 0, z: 0 },
      },
    ];

    const res = extractCompositionPaths(primitives, { normalizeToAnchor: true });
    assert.equal(res.usedAnchor, true);
    assert.equal(res.paths.length, 3);
    assert.equal(res.paths[0].id, 'path-seg-a');
    assert.equal(res.paths[0].closed, false);
    assert.deepEqual(res.paths[0].points[0], { x: 0, y: 0, z: 0 });
    assert.deepEqual(res.paths[0].points[1], { x: 200, y: 0, z: 0 });

    assert.equal(res.paths[1].id, 'path-seg-b');
    assert.deepEqual(res.paths[1].points[0], { x: 0, y: 120, z: 200 });
    assert.deepEqual(res.paths[1].points[1], { x: 200, y: 120, z: 200 });

    assert.equal(res.paths[2].id, 'path-cir-closed');
    assert.equal(res.paths[2].closed, true);
    assert.ok(res.paths[2].points.length >= 16);
  });

  it('builds exact segmentless SVG paths (Q, C, A) for curves and circles in 2D and 3D projections', () => {
    const quadCurve: CompositionPrimitive = {
      id: 'q1',
      kind: 'curve',
      name: 'Квадратичная',
      color: '#f59e0b',
      tag: '',
      groupId: null,
      plane: 'XZ',
      visible: true,
      locked: false,
      p1: { x: 0, y: 0, z: 0 },
      c1: { x: 50, y: 20, z: 100 },
      p2: { x: 100, y: 0, z: 100 },
    };
    const cubicCurve: CompositionPrimitive = {
      ...quadCurve,
      id: 'c1',
      c2: { x: 80, y: -10, z: 120 },
    };
    const proj2D = (pt: { x: number; y: number; z: number }) => ({ sx: pt.x, sy: pt.z });
    const dQuad = buildCurveSvgPath(quadCurve, proj2D);
    assert.ok(dQuad);
    assert.match(dQuad, /^M .* Q /);
    assert.ok(!dQuad.includes(' L '));

    const dCubic = buildCurveSvgPath(cubicCurve, proj2D);
    assert.ok(dCubic);
    assert.match(dCubic, /^M .* C /);
    assert.ok(!dCubic.includes(' L '));

    const fullCircle: CompositionPrimitive = {
      id: 'cir-full',
      kind: 'circle',
      name: 'Полная окружность',
      color: '#8b5cf6',
      tag: '',
      groupId: null,
      plane: 'XZ',
      visible: true,
      locked: false,
      position: { x: 100, y: 0, z: 100 },
      radiusMm: 60,
      startAngleDeg: 0,
      endAngleDeg: 360,
    };
    const dCircle = buildCircleArcSvgPath(fullCircle, proj2D);
    assert.ok(dCircle);
    assert.equal((dCircle.match(/\bA\b/g) ?? []).length, 2);
    assert.ok(!dCircle.includes(' L '));
    assert.ok(dCircle.endsWith(' Z'));

    // Tilted 3D affine projection yields an exact ellipse arc with zero line segments
    const projTilted = (pt: { x: number; y: number; z: number }) => ({
      sx: pt.x * 0.8 - pt.z * 0.6,
      sy: -pt.y * 0.9 + (pt.x * 0.6 + pt.z * 0.8) * 0.4,
    });
    const dEllipse = buildCircleArcSvgPath(fullCircle, projTilted);
    assert.ok(dEllipse);
    assert.equal((dEllipse.match(/\bA\b/g) ?? []).length, 2);
    assert.ok(!dEllipse.includes(' L '));

    const arc270: CompositionPrimitive = {
      ...fullCircle,
      id: 'cir-270',
      startAngleDeg: 0,
      endAngleDeg: 270,
    };
    const dArc = buildCircleArcSvgPath(arc270, proj2D);
    assert.ok(dArc);
    assert.equal((dArc.match(/\bA\b/g) ?? []).length, 1);
    assert.ok(!dArc.includes(' L '));
    // large-arc-flag must be 1 for 270 deg
    assert.match(dArc, /A [\d.]+ [\d.]+ [-\d.]+ 1 [01] /);

    // Edge-on projection degenerates cleanly to a single line
    const projEdgeOn = (pt: { x: number; y: number; z: number }) => ({ sx: pt.x, sy: pt.y });
    const dEdge = buildCircleArcSvgPath(fullCircle, projEdgeOn);
    assert.ok(dEdge);
    assert.match(dEdge, /^M .* L /);
  });

  it('preserves analytical curveSpec in extractCompositionPaths and evaluates smooth curves in buildSweepPathPoints', () => {
    const primitives: CompositionPrimitive[] = [
      {
        id: 'anchor-0',
        kind: 'anchor',
        name: 'Якорь',
        color: '#ef4444',
        tag: '',
        groupId: null,
        plane: 'XZ',
        visible: true,
        locked: false,
        position: { x: 10, y: 20, z: 30 },
      },
      {
        id: 'curve-smooth',
        kind: 'curve',
        name: 'Плавная дуга Безье',
        color: '#f59e0b',
        tag: '',
        groupId: null,
        plane: 'XZ',
        visible: true,
        locked: false,
        p1: { x: 10, y: 20, z: 30 },
        c1: { x: 10, y: 20, z: 230 },
        p2: { x: 210, y: 20, z: 230 },
      },
      {
        id: 'circle-smooth',
        kind: 'circle',
        name: 'Окружность',
        color: '#8b5cf6',
        tag: '',
        groupId: null,
        plane: 'XZ',
        visible: true,
        locked: false,
        position: { x: 110, y: 20, z: 130 },
        radiusMm: 120,
        startAngleDeg: 0,
        endAngleDeg: 360,
      },
    ];

    const res = extractCompositionPaths(primitives, { normalizeToAnchor: true });
    assert.equal(res.paths.length, 2);

    const curvePath = res.paths[0];
    assert.ok(curvePath.curveSpec);
    assert.equal(curvePath.curveSpec.type, 'quadratic');
    assert.deepEqual(curvePath.curveSpec.p0, { x: 0, y: 0, z: 0 });
    assert.deepEqual(curvePath.curveSpec.c1, { x: 0, y: 0, z: 200 });
    assert.deepEqual(curvePath.curveSpec.p1, { x: 200, y: 0, z: 200 });
    // High smooth resolution (not capped at 20 coarse chords)
    assert.ok(curvePath.points.length >= 48);

    const circlePath = res.paths[1];
    assert.ok(circlePath.curveSpec);
    assert.equal(circlePath.curveSpec.type, 'circle_arc');
    assert.deepEqual(circlePath.curveSpec.center, { x: 100, y: 0, z: 100 });
    assert.ok(circlePath.points.length >= 64);

    // buildSweepPathPoints evaluates curveSpec smoothly with tight chord error
    const lod = getLodConfig('mid');
    const sweptPts = buildSweepPathPoints(
      {
        kind: 'custom',
        points: curvePath.points.slice(0, 2), // intentionally coarse fallback
        curveSpec: curvePath.curveSpec,
      },
      lod
    );
    assert.ok(sweptPts.length >= 32);

    const adaptiveCircle = evaluateCompositionCurveSpecPoints(circlePath.curveSpec, {
      maxChordErrorMm: 0.08,
      minSegments: 48,
      maxSegments: 512,
    });
    assert.ok(adaptiveCircle.length >= 80);
    // Verify exact sagitta chord error against analytical circle radius (120 mm)
    const cx = 100;
    const cz = 100;
    let maxObservedErr = 0;
    for (let i = 1; i < adaptiveCircle.length; i++) {
      const mx = (adaptiveCircle[i - 1].x + adaptiveCircle[i].x) * 0.5;
      const mz = (adaptiveCircle[i - 1].z + adaptiveCircle[i].z) * 0.5;
      const err = Math.abs(120 - Math.hypot(mx - cx, mz - cz));
      if (err > maxObservedErr) maxObservedErr = err;
    }
    assert.ok(maxObservedErr <= 0.08 + 1e-6);
  });
});
