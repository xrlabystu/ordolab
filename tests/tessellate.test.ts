import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PARTS_DATASET } from '../lib/parts-library';
import { compileElementsToProfile2D } from '../lib/three-d/profile';
import {
  computeArcSegments,
  computeMaxChordError,
  MOBILE_TRIANGLE_BUDGET,
} from '../lib/three-d/lod';
import {
  extrudeProfile,
  loftProfiles,
  multiSweepProfiles,
  revolveProfile,
  sweepProfile,
} from '../lib/three-d/tessellate';

describe('3D tessellation & adaptive chord error', () => {
  it('keeps chord error below 0.05 mm at near LOD for circular, compound, and elliptical arcs', () => {
    const profile = compileElementsToProfile2D(
      DEFAULT_PARTS_DATASET,
      [
        { id: 'e1', name: 'val', args: { height: ['part', '*', 2] } },
        { id: 'e2', name: 'skocia', args: { width: ['part', '*', 2], height: ['part', '*', 3] } },
        {
          id: 'e3',
          name: 'quarter_val_top',
          args: { height: ['part', '*', 2] },
        },
      ],
      {
        partMm: 20,
        moduleParts: 12,
        startXParts: 10,
        close: true,
      }
    );

    assert.equal(profile.validation.isValid, true);
    assert.ok(
      profile.segments.some(
        (s) => s.kind === 'compound_arc' || s.kind === 'arc' || s.kind === 'ellipse_arc'
      )
    );

    const mesh = extrudeProfile(profile, {
      depth_mm: 120,
      direction: 'both',
      lodLevel: 'near',
      pxPerMm: 5,
    });

    assert.ok(mesh.positions.length > 0);
    assert.ok(mesh.indices.length > 0);
    assert.equal(mesh.positions.length, mesh.normals.length);
    assert.ok(
      mesh.meta.maxChordErrorMm < 0.05,
      `Expected maxChordErrorMm < 0.05 mm, got ${mesh.meta.maxChordErrorMm}`
    );

    // Direct formula check for large 300mm radius arc at near LOD
    const segs = computeArcSegments(Math.PI * 150, 2, 3, {
      radiusMm: 300,
      totalAngleRad: Math.PI / 2,
      maxChordErrorMm: 0.045,
    });
    const directErr = computeMaxChordError(300, Math.PI / 2 / segs);
    assert.ok(directErr < 0.05, `Expected directErr < 0.05, got ${directErr}`);
  });

  it('marks spline entasis profiles as approx and validates gaps without throwing', () => {
    const splineProfile = compileElementsToProfile2D(
      DEFAULT_PARTS_DATASET,
      [
        {
          id: 'col1',
          name: 'column',
          args: { top_radius: 95, base_radius: 120, height: 1400, d: 24 },
        },
      ],
      {
        partMm: 10,
        moduleParts: 12,
        startXParts: 9.5,
        close: true,
      }
    );

    assert.equal(splineProfile.hasApproxSplines, true);
    const mesh = revolveProfile(splineProfile, {
      angleDeg: 360,
      closed: true,
      lodLevel: 'mid',
    });
    assert.equal(mesh.meta.hasApproxSplines, true);
    assert.ok(mesh.meta.triangleCount > 0);

    // Self-intersection profile guard
    const invalidProfile = compileElementsToProfile2D(
      DEFAULT_PARTS_DATASET,
      [
        { id: 'l1', name: 'line', args: { width: 50, height: 40 } },
        { id: 'l2', name: 'line', args: { width: -50, height: -40 } },
        { id: 'l3', name: 'line', args: { width: 50, height: -40 } },
      ],
      {
        partMm: 10,
        moduleParts: 12,
        startXParts: 5,
        close: true,
      }
    );
    assert.equal(invalidProfile.validation.isValid, false);
    const emptyRes = extrudeProfile(invalidProfile, { depth_mm: 50 });
    assert.equal(emptyRes.meta.triangleCount, 0);
    assert.ok(emptyRes.meta.warnings.length > 0);
  });

  it('enforces mobile triangle budget and sets lodDowngraded flag when exceeded', () => {
    const denseProfile = compileElementsToProfile2D(
      DEFAULT_PARTS_DATASET,
      Array.from({ length: 12 }).map((_, i) => ({
        id: `v-${i}`,
        name: 'val',
        args: { height: ['part', '*', 2] },
      })),
      {
        partMm: 40,
        moduleParts: 12,
        startXParts: 20,
        close: true,
      }
    );

    const highBudgetRes = revolveProfile(denseProfile, {
      angleDeg: 360,
      closed: true,
      lodLevel: 'near',
      pxPerMm: 25,
      mobileMode: true,
    });

    assert.ok(highBudgetRes.meta.triangleCount <= MOBILE_TRIANGLE_BUDGET * 1.15);
    assert.equal(highBudgetRes.meta.lodDowngraded, true);
  });

  it('produces valid geometry across extrude, sweep, revolve, and loft', () => {
    const p1 = compileElementsToProfile2D(
      DEFAULT_PARTS_DATASET,
      [
        { id: 'a1', name: 'polochka', args: { length: ['part', '*', 2] } },
        { id: 'a2', name: 'kabluchok', args: { width: ['part', '*', 2], height: ['part', '*', 3] } },
        { id: 'a3', name: 'polochka', args: { length: ['part', '*', 2] } },
      ],
      { partMm: 10, moduleParts: 12, startXParts: 12, close: true }
    );
    const p2 = compileElementsToProfile2D(
      DEFAULT_PARTS_DATASET,
      [
        { id: 'b1', name: 'polochka', args: { length: ['part', '*', 3] } },
        { id: 'b2', name: 'gusek', args: { width: ['part', '*', 3], height: ['part', '*', 3] } },
      ],
      { partMm: 10, moduleParts: 12, startXParts: 14, close: true }
    );

    const ext = extrudeProfile(p1, { depth_mm: 100 });
    const swp = sweepProfile(p1, { path: { kind: 'line', length_mm: 150 }, orient: 'fixed' });
    const rev = revolveProfile(p1, { angleDeg: 180, closed: true });
    const lft = loftProfiles([p1, p2], { smooth: true, span_mm: 200 });

    for (const res of [ext, swp, rev, lft]) {
      assert.ok(res.meta.triangleCount > 0);
      assert.ok(res.meta.elementRanges.length > 0);
      for (let i = 0; i < res.positions.length; i++) {
        assert.ok(Number.isFinite(res.positions[i]));
        assert.ok(Number.isFinite(res.normals[i]));
      }
    }
  });

  it('applies per-path profile offset/rotation in sweepProfile and merges independent paths in multiSweepProfiles', () => {
    const profA = compileElementsToProfile2D(
      DEFAULT_PARTS_DATASET,
      [{ id: 'e1', name: 'polochka', args: { length: ['part', '*', 3] } }],
      { partMm: 10, moduleParts: 12, startXParts: 2, close: true, name: 'Полочка' }
    );
    const profB = compileElementsToProfile2D(
      DEFAULT_PARTS_DATASET,
      [{ id: 'e2', name: 'val', args: { height: ['part', '*', 2] } }],
      { partMm: 10, moduleParts: 12, startXParts: 2, close: true, name: 'Вал' }
    );

    const baseSweep = sweepProfile(profA, {
      lodLevel: 'mid',
      path: {
        kind: 'custom',
        points: [
          { x: 0, y: 0, z: 0 },
          { x: 0, y: 0, z: 200 },
        ],
      },
    });
    const offsetSweep = sweepProfile(profA, {
      lodLevel: 'mid',
      path: {
        kind: 'custom',
        points: [
          { x: 0, y: 0, z: 0 },
          { x: 0, y: 0, z: 200 },
        ],
      },
      profileOffsetXMm: 50,
      profileOffsetYMm: 30,
      profileAngleDeg: 0,
    });
    const rotatedSweep = sweepProfile(profA, {
      lodLevel: 'mid',
      path: {
        kind: 'custom',
        points: [
          { x: 0, y: 0, z: 0 },
          { x: 0, y: 0, z: 200 },
        ],
      },
      profileAngleDeg: 90,
    });

    assert.ok(
      Math.abs(
        offsetSweep.meta.boundingBox.min.y -
          (baseSweep.meta.boundingBox.min.y + 30)
      ) < 0.5
    );
    assert.ok(
      Math.abs(
        Math.abs(offsetSweep.meta.boundingBox.min.x) -
          Math.abs(baseSweep.meta.boundingBox.min.x)
      ) > 10 ||
        Math.abs(
          offsetSweep.meta.boundingBox.max.x -
            baseSweep.meta.boundingBox.max.x
        ) > 10
    );
    const baseHeight =
      baseSweep.meta.boundingBox.max.y - baseSweep.meta.boundingBox.min.y;
    const rotWidth =
      rotatedSweep.meta.boundingBox.max.x - rotatedSweep.meta.boundingBox.min.x;
    assert.ok(Math.abs(rotWidth - baseHeight) < 1.0);

    const multi = multiSweepProfiles(
      [
        {
          id: 'p1',
          name: 'Путь 1',
          profile: profA,
          points: [
            { x: 0, y: 0, z: 0 },
            { x: 0, y: 0, z: 200 },
          ],
          closed: false,
          offsetXMm: 0,
          offsetYMm: 0,
          angleDeg: 0,
        },
        {
          id: 'p2',
          name: 'Путь 2',
          profile: profB,
          points: [
            { x: 300, y: 0, z: 0 },
            { x: 300, y: 0, z: 200 },
          ],
          closed: false,
          offsetXMm: 0,
          offsetYMm: 40,
          angleDeg: 0,
        },
      ],
      { lodLevel: 'mid' }
    );

    assert.ok(multi.meta.triangleCount > baseSweep.meta.triangleCount);
    assert.ok(
      multi.meta.elementRanges.some((r) => r.elementId.startsWith('path::p1::'))
    );
    assert.ok(
      multi.meta.elementRanges.some((r) => r.elementId.startsWith('path::p2::'))
    );
    assert.ok(multi.meta.boundingBox.max.x >= 280);
  });
});
