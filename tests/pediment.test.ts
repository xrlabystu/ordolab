import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PARTS_DATASET } from '../lib/parts-library';
import {
  compileElementsToProfile2D,
  computeMitreLine,
  trimProfileSegmentsAgainstMitreLine,
  trimSegmentAgainstMitreLine,
  validateProfile,
  type ProfileSegment2D,
} from '../lib/three-d/profile';
import {
  buildPediment2D,
  buildRakingSectionProfile,
  exportPedimentToDxf,
} from '../lib/pediment-engine';
import {
  buildPedimentMesh,
  computeSlopedDripFromEdge,
  computeTympanumFromEdges,
  countBoundaryEdgesByPosition,
  isHorizontalEdge3D,
  sweepMitreProfile,
  type TessellationResult,
} from '../lib/three-d/tessellate';

function buildClassicalCorniceProfile() {
  return compileElementsToProfile2D(
    DEFAULT_PARTS_DATASET,
    [
      { id: 'c1', name: 'polochka', args: { length: ['part', '*', 1] } },
      { id: 'c2', name: 'gusek', args: { width: ['part', '*', 3], height: ['part', '*', 3] } },
      { id: 'c3', name: 'line', args: { width: ['part', '*', 1.5], height: 0 } },
      { id: 'c4', name: 'polochka', args: { length: ['part', '*', 2] } },
      { id: 'c5', name: 'quarter_val_top', args: { height: ['part', '*', 1.5] } },
      { id: 'c6', name: 'skocia', args: { width: ['part', '*', 1.5], height: ['part', '*', 2.5] } },
      { id: 'c7', name: 'val', args: { height: ['part', '*', 0.75] } },
      { id: 'c8', name: 'polochka', args: { length: ['part', '*', 1.5] } },
    ],
    {
      partMm: 15,
      moduleParts: 12,
      startXParts: 18,
      close: true,
      name: 'Корниз классический',
    }
  );
}

function assertMeshCleanAndWatertight(mesh: TessellationResult, label: string) {
  assert.ok(mesh.meta.triangleCount > 0, `${label}: expected non-empty mesh`);
  assert.equal(
    mesh.positions.length,
    mesh.normals.length,
    `${label}: positions/normals mismatch`
  );

  for (let i = 0; i < mesh.positions.length; i++) {
    assert.ok(Number.isFinite(mesh.positions[i]), `${label}: NaN position at ${i}`);
    assert.ok(Number.isFinite(mesh.normals[i]), `${label}: NaN normal at ${i}`);
  }

  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i];
    const b = mesh.indices[i + 1];
    const c = mesh.indices[i + 2];
    const ax = mesh.positions[a * 3];
    const ay = mesh.positions[a * 3 + 1];
    const az = mesh.positions[a * 3 + 2];
    const bx = mesh.positions[b * 3] - ax;
    const by = mesh.positions[b * 3 + 1] - ay;
    const bz = mesh.positions[b * 3 + 2] - az;
    const cx = mesh.positions[c * 3] - ax;
    const cy = mesh.positions[c * 3 + 1] - ay;
    const cz = mesh.positions[c * 3 + 2] - az;
    const rx = by * cz - bz * cy;
    const ry = bz * cx - bx * cz;
    const rz = bx * cy - by * cx;
    const area = 0.5 * Math.hypot(rx, ry, rz);
    assert.ok(
      area >= 1e-6,
      `${label}: degenerate triangle #${i / 3} with area=${area}`
    );
  }

  const boundaryEdges = countBoundaryEdgesByPosition(mesh);
  assert.equal(
    boundaryEdges,
    0,
    `${label}: expected watertight 0 boundary edges, got ${boundaryEdges}`
  );
}

interface ParsedDxfLine {
  layer: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function parseDxfLines(dxfText: string): ParsedDxfLine[] {
  const raw = dxfText.split(/\r?\n/);
  const lines: ParsedDxfLine[] = [];
  let inEntities = false;
  let i = 0;
  while (i + 1 < raw.length) {
    const code = raw[i].trim();
    const val = raw[i + 1].trim();
    i += 2;
    if (code === '0' && val === 'SECTION') {
      if (i + 1 < raw.length && raw[i].trim() === '2' && raw[i + 1].trim() === 'ENTITIES') {
        inEntities = true;
        i += 2;
      }
      continue;
    }
    if (inEntities && code === '0' && val === 'ENDSEC') {
      break;
    }
    if (inEntities && code === '0' && val === 'LINE') {
      let layer = '0';
      let x1 = 0;
      let y1 = 0;
      let x2 = 0;
      let y2 = 0;
      while (i + 1 < raw.length) {
        const c = raw[i].trim();
        const v = raw[i + 1].trim();
        if (c === '0') break;
        i += 2;
        if (c === '8') layer = v;
        else if (c === '10') x1 = Number(v);
        else if (c === '20') y1 = Number(v);
        else if (c === '11') x2 = Number(v);
        else if (c === '21') y2 = Number(v);
      }
      lines.push({ layer, x1, y1, x2, y2 });
    }
  }
  return lines;
}

describe('Vignola Pediment Builder & Mitred 3D Sweep', () => {
  it('builds closed, non-self-intersecting 2D pediment contours across 15°, 22.5°, and 30°', () => {
    const base = buildClassicalCorniceProfile();
    assert.equal(base.validation.isValid, true);
    assert.ok(base.segments.some((s) => s.kind === 'relo_arc'));
    assert.ok(base.segments.some((s) => s.kind === 'compound_arc' || s.kind === 'arc'));
    assert.ok(base.segments.some((s) => s.kind === 'ellipse_arc'));

    for (const angle of [15, 22.5, 30]) {
      for (const jointMode of ['mitre', 'vignola'] as const) {
        for (const moldingMode of ['denticular', 'mutular'] as const) {
          const ped = buildPediment2D(base, {
            pedimentWidth: 2000,
            pedimentAngle: angle,
            jointMode,
            moldingMode,
          });

          assert.equal(
            ped.horizontalCornice.validation.isValid,
            true,
            `Horiz invalid at ${angle} ${jointMode} ${moldingMode}`
          );
          assert.equal(
            ped.rakingCornices.left.validation.isValid,
            true,
            `Left raking invalid at ${angle} ${jointMode}`
          );
          assert.equal(
            ped.rakingCornices.right.validation.isValid,
            true,
            `Right raking invalid at ${angle} ${jointMode}`
          );
          assert.equal(
            ped.combinedContour2D.validation.isValid,
            true,
            `Combined contour invalid at ${angle} ${jointMode}`
          );
          assert.equal(
            ped.rakingSectionProfile.validation.isValid,
            true,
            `Raking section invalid at ${angle} ${jointMode}`
          );
          assert.equal(ped.rakingSectionProfile.isRaking, true);
          assert.equal(ped.rakingSectionProfile.rakeAngle, angle);
          assert.ok(ped.rakingSectionProfile.mitrePlane);

          // Exact C0 vertex coincidence along right eave mitre seam
          const horizTopRight = ped.horizontalCornice.segments[1].end;
          const mitreRightEnd = ped.mitreLines.rightEave.end;
          assert.ok(
            Math.hypot(
              horizTopRight.x - mitreRightEnd.x,
              horizTopRight.y - mitreRightEnd.y
            ) < 1e-6
          );
          const rightRakingTop = ped.rakingCornices.right.segments[0].end;
          assert.ok(
            Math.hypot(
              rightRakingTop.x - mitreRightEnd.x,
              rightRakingTop.y - mitreRightEnd.y
            ) < 1e-6
          );

          // Verify Vignola vertical projection scaling rule
          if (jointMode === 'vignola') {
            const expectedScale = Math.cos((angle * Math.PI) / 180);
            assert.ok(
              Math.abs(ped.projectionScaleFactor - expectedScale) < 1e-6
            );
          } else {
            assert.ok(Math.abs(ped.projectionScaleFactor - 1.0) < 1e-6);
          }
        }
      }
    }
  });

  it('accurately clips line, arc, compound_arc, ellipse_arc, relo_arc, and chord_arc along mitre line', () => {
    const horizBounds = { minX: 0, maxX: 100, minY: 0, maxY: 60 };
    const rakingBounds = { minX: 0, maxX: 100, minY: 0, maxY: 60 };
    const mitre = computeMitreLine(horizBounds, rakingBounds, 30, {
      corner: { x: 100, y: 0 },
      side: 'right',
      mode: 'bisector',
    });
    // Expected top intersection: x = 100 + 60 * tan(15°)
    const expectedTopX = 100 + 60 * Math.tan((15 * Math.PI) / 180);
    assert.ok(Math.abs(mitre.end.x - expectedTopX) < 1e-6);

    // Circular arc crossing vertical cut x = 10
    const cutLine = { start: { x: 10, y: -50 }, end: { x: 10, y: 50 } };
    const arcSeg: ProfileSegment2D = {
      kind: 'arc',
      isApprox: false,
      start: { x: 20, y: 0 },
      end: { x: 0, y: 20 },
      center: { x: 0, y: 0 },
      radius: 20,
      startAngleDeg: 0,
      endAngleDeg: 90,
      elementId: 'a1',
      elementName: 'arc',
    };
    const clippedArc = trimSegmentAgainstMitreLine(arcSeg, cutLine, 'left');
    assert.equal(clippedArc.length, 1);
    assert.ok(Math.abs(clippedArc[0].start.x - 10) < 1e-4);
    assert.ok(
      Math.abs(clippedArc[0].start.y - Math.sqrt(300)) < 1e-4,
      `Expected y=sqrt(300), got ${clippedArc[0].start.y}`
    );

    // Elliptical arc crossing cutLine
    const ellSeg: ProfileSegment2D = {
      kind: 'ellipse_arc',
      isApprox: false,
      start: { x: 20, y: 0 },
      end: { x: 0, y: 10 },
      center: { x: 0, y: 0 },
      rx: 20,
      ry: 10,
      startAngleDeg: 0,
      endAngleDeg: 90,
      elementId: 'e1',
      elementName: 'ellipse',
    };
    const clippedEll = trimSegmentAgainstMitreLine(ellSeg, cutLine, 'left');
    assert.equal(clippedEll.length, 1);
    assert.ok(Math.abs(clippedEll[0].start.x - 10) < 1e-4);
    // On ellipse (10/20)^2 + (y/10)^2 = 1 => y = 10 * sqrt(0.75)
    assert.ok(Math.abs(clippedEll[0].start.y - 10 * Math.sqrt(0.75)) < 1e-4);

    // Full raking section with relo_arc & compound_arc mitre clip stays valid
    const cornice = buildClassicalCorniceProfile();
    const rakingClipped = buildRakingSectionProfile(cornice, {
      rakeAngle: 22.5,
      jointMode: 'mitre',
      moldingMode: 'denticular',
      applyMitreClip: true,
    });
    assert.equal(rakingClipped.validation.isValid, true);

    const trimmedList = trimProfileSegmentsAgainstMitreLine(
      rakingClipped.segments,
      { start: { x: cornice.bounds.maxX - 5, y: -10 }, end: { x: cornice.bounds.maxX - 5, y: cornice.bounds.maxY + 50 } },
      'left'
    );
    assert.ok(trimmedList.length >= 2);
  });

  it('validator flags degenerate clipped arc slices and coincident duplicate vertices in mitre zones', () => {
    const degenerateArc: ProfileSegment2D[] = [
      {
        kind: 'chord_arc',
        isApprox: false,
        start: { x: 10, y: 10 },
        end: { x: 10.00001, y: 10.00001 },
        center: { x: 0, y: 10 },
        radius: 10,
        startAngleDeg: 0,
        endAngleDeg: 0.0001,
        elementId: 'd1',
        elementName: 'micro',
      },
    ];
    const resDeg = validateProfile(degenerateArc);
    assert.equal(resDeg.isValid, false);
    assert.ok(resDeg.errors.some((e) => e.code === 'degenerate'));

    const dupMitreLoop: ProfileSegment2D[] = [
      {
        kind: 'line',
        isApprox: false,
        start: { x: 0, y: 0 },
        end: { x: 20, y: 0 },
        elementId: 'm1',
        elementName: 'L1',
        mitrePlane: { start: { x: 20, y: 0 }, end: { x: 25, y: 20 } },
      },
      {
        kind: 'line',
        isApprox: false,
        start: { x: 20, y: 0 },
        end: { x: 20, y: 10 },
        elementId: 'm2',
        elementName: 'L2',
      },
      {
        kind: 'line',
        isApprox: false,
        start: { x: 20, y: 10 },
        end: { x: 20, y: 0 },
        elementId: 'm3',
        elementName: 'L3_dup',
      },
      {
        kind: 'line',
        isApprox: false,
        start: { x: 20, y: 0 },
        end: { x: 0, y: 10 },
        elementId: 'm4',
        elementName: 'L4',
      },
    ];
    const resDup = validateProfile(dupMitreLoop);
    assert.equal(resDup.isValid, false);
  });

  it('generates watertight 3D pediment meshes with zero degenerate triangles (area >= 1e-6)', () => {
    const cornice = buildClassicalCorniceProfile();

    for (const angle of [15, 22.5, 30]) {
      for (const jointMode of ['mitre', 'vignola'] as const) {
        for (const moldingMode of ['denticular', 'mutular'] as const) {
          const mesh = buildPedimentMesh(cornice, {
            pedimentWidth: 1600,
            pedimentAngle: angle,
            jointMode,
            moldingMode,
            lodLevel: 'mid',
          });
          assertMeshCleanAndWatertight(
            mesh,
            `Pediment(${angle}°, ${jointMode}, ${moldingMode})`
          );
          assert.equal(mesh.meta.operator, 'pediment');
          assert.ok(mesh.meta.elementRanges.length >= 2);
        }
      }
    }

    // Also verify direct sweepMitreProfile on open architectural corner path
    const openSweep = sweepMitreProfile(
      cornice,
      [
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 0, z: 400 },
        { x: 350, y: 0, z: 400 },
        { x: 350, y: 0, z: 700 },
      ],
      [
        { x: 0, y: 0, z: 400 },
        { x: 350, y: 0, z: 400 },
      ],
      { lodLevel: 'mid' }
    );
    assertMeshCleanAndWatertight(openSweep, 'OpenMitreSweep');
  });

  it('DXF export snapshot matches analytical mitre junction coordinates within 1e-4', () => {
    const cornice = buildClassicalCorniceProfile();
    const width = 2000;
    const angle = 22.5;
    const ped = buildPediment2D(cornice, {
      pedimentWidth: width,
      pedimentAngle: angle,
      jointMode: 'mitre',
      moldingMode: 'denticular',
    });

    const dxf = exportPedimentToDxf(ped);
    assert.ok(dxf.includes('AC1015'));
    assert.ok(dxf.includes('MITRE_JOINTS'));

    const parsed = parseDxfLines(dxf);
    const mitreLines = parsed.filter((l) => l.layer === 'MITRE_JOINTS');
    assert.equal(mitreLines.length, 3);

    const alphaRad = (angle * Math.PI) / 180;
    const H = cornice.bounds.heightMm;
    const expectedDxTop = H * Math.tan(alphaRad * 0.5);
    const expectedApexY = (width * 0.5) * Math.tan(alphaRad);
    const expectedApexTopY = expectedApexY + H / Math.cos(alphaRad);

    const rightMitre = mitreLines.find((l) => Math.abs(l.x1 - 1000) < 1e-3);
    assert.ok(rightMitre, 'Expected right eave mitre line starting at X=1000');
    assert.ok(Math.abs(rightMitre.y1 - 0) < 1e-4);
    assert.ok(
      Math.abs(rightMitre.x2 - (1000 + expectedDxTop)) < 1e-4,
      `Expected right mitre top X=${1000 + expectedDxTop}, got ${rightMitre.x2}`
    );
    assert.ok(Math.abs(rightMitre.y2 - H) < 1e-4);

    const leftMitre = mitreLines.find((l) => Math.abs(l.x1 + 1000) < 1e-3);
    assert.ok(leftMitre, 'Expected left eave mitre line starting at X=-1000');
    assert.ok(Math.abs(leftMitre.x2 - -(1000 + expectedDxTop)) < 1e-4);
    assert.ok(Math.abs(leftMitre.y2 - H) < 1e-4);

    const apexMitre = mitreLines.find((l) => Math.abs(l.x1) < 1e-4);
    assert.ok(apexMitre, 'Expected vertical apex mitre line at X=0');
    assert.ok(Math.abs(apexMitre.y1 - expectedApexY) < 1e-4);
    assert.ok(Math.abs(apexMitre.y2 - expectedApexTopY) < 1e-4);
  });

  it('respects per-element Верх/низ, Верх, and Низ pediment placements with watertight caps', () => {
    const cornice = buildClassicalCorniceProfile();
    const width = 1600;
    const angle = 22.5;
    const alphaRad = (angle * Math.PI) / 180;
    const apexY = (width * 0.5) * Math.tan(alphaRad);
    const H = cornice.bounds.heightMm;

    const placements = {
      c1: 'top' as const,
      c2: 'top' as const,
      c4: 'both' as const,
      c5: 'both' as const,
      c6: 'bottom' as const,
      c7: 'bottom' as const,
      c8: 'bottom' as const,
    };

    for (const jointMode of ['mitre', 'vignola'] as const) {
      const mesh = buildPedimentMesh(cornice, {
        pedimentWidth: width,
        pedimentAngle: angle,
        jointMode,
        moldingMode: 'denticular',
        lodLevel: 'mid',
        elementPlacements: placements,
      });

      assertMeshCleanAndWatertight(mesh, `PedimentMixed(${jointMode})`);

      const rangeStats = (elId: string) => {
        const range = mesh.meta.elementRanges.find((r) => r.elementId === elId);
        assert.ok(range, `Expected triangle range for ${elId}`);
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let hasWideHorizontalSpan = false;
        let centerApexCount = 0;
        for (let i = range.startIndex; i < range.startIndex + range.count; i += 3) {
          let triMinX = Infinity;
          let triMaxX = -Infinity;
          for (let k = 0; k < 3; k++) {
            const vi = mesh.indices[i + k];
            const x = mesh.positions[vi * 3];
            const y = mesh.positions[vi * 3 + 1];
            minX = Math.min(minX, x);
            maxX = Math.max(maxX, x);
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y);
            triMinX = Math.min(triMinX, x);
            triMaxX = Math.max(triMaxX, x);
            if (Math.abs(x) < 10 && y > apexY) {
              centerApexCount++;
            }
          }
          if (triMinX < -width * 0.4 && triMaxX > width * 0.4) {
            hasWideHorizontalSpan = true;
          }
        }
        return { minX, maxX, minY, maxY, hasWideHorizontalSpan, centerApexCount };
      };

      // 'top' element c2: exists only on raking eaves (reaches apex, never spans directly across horizontal base)
      const c2Stats = rangeStats('c2');
      assert.ok(c2Stats.maxY > apexY, `Expected c2 ('top') above apexY=${apexY}`);
      assert.ok(c2Stats.centerApexCount > 0, 'Expected c2 ("Верх") at pediment apex');
      assert.equal(c2Stats.hasWideHorizontalSpan, false, 'Expected c2 ("Верх") absent from horizontal base');

      // 'bottom' element c8: exists only horizontally (spans full width at y <= H, never reaches apex)
      const c8Stats = rangeStats('c8');
      assert.ok(c8Stats.maxY <= H + 1e-2, `Expected c8 ('bottom') <= H=${H}, got ${c8Stats.maxY}`);
      assert.equal(c8Stats.hasWideHorizontalSpan, true, 'Expected c8 ("Низ") spanning full horizontal base');

      // 'both' element c4: spans both horizontal base and raking eaves up to apex
      const c4Stats = rangeStats('c4');
      assert.ok(c4Stats.maxY > apexY, 'Expected c4 ("Верх/низ") to reach apex');
      assert.equal(c4Stats.hasWideHorizontalSpan, true, 'Expected c4 ("Верх/низ") along horizontal base');
    }

    // 2D & DXF band verification for elementPlacements
    const ped2d = buildPediment2D(cornice, {
      pedimentWidth: width,
      pedimentAngle: angle,
      jointMode: 'mitre',
      elementPlacements: placements,
    });
    const topBand = ped2d.moldingBands.find((b) => b.elementId === 'c1');
    assert.ok(topBand);
    assert.equal(topBand.placement, 'top');
    assert.equal(topBand.horizontal, undefined);
    assert.ok(topBand.leftRaking && topBand.rightRaking);

    const bottomBand = ped2d.moldingBands.find((b) => b.elementId === 'c6');
    assert.ok(bottomBand);
    assert.equal(bottomBand.placement, 'bottom');
    assert.ok(bottomBand.horizontal);
    assert.equal(bottomBand.leftRaking, undefined);
    assert.equal(bottomBand.rightRaking, undefined);

    const dxfMixed = exportPedimentToDxf(ped2d);
    assert.ok(dxfMixed.includes('MOLDING_BANDS'));
  });

  it('builds watertight 90-degree horizontal corner returns matching a U-path miter at both corners', () => {
    const cornice = buildClassicalCorniceProfile();
    const width = 1600;
    const halfW = width * 0.5;
    const angle = 22.5;
    const alphaRad = (angle * Math.PI) / 180;
    const apexY = halfW * Math.tan(alphaRad);
    const H = cornice.bounds.heightMm;
    const profW = cornice.bounds.widthMm;
    const returnDepth = 260;

    for (const jointMode of ['mitre', 'vignola'] as const) {
      const mesh = buildPedimentMesh(cornice, {
        pedimentWidth: width,
        pedimentAngle: angle,
        jointMode,
        moldingMode: 'denticular',
        returnDepthMm: returnDepth,
        lodLevel: 'mid',
      });

      assertMeshCleanAndWatertight(mesh, `PedimentReturn(${jointMode})`);
      assert.ok(
        Math.abs(mesh.meta.boundingBox.min.z - -returnDepth) < 1e-1,
        `Expected minZ ≈ -${returnDepth}, got ${mesh.meta.boundingBox.min.z}`
      );
      assert.ok(
        Math.abs(mesh.meta.boundingBox.max.z - profW) < 1e-1,
        `Expected maxZ ≈ ${profW}, got ${mesh.meta.boundingBox.max.z}`
      );
      assert.ok(
        Math.abs(mesh.meta.boundingBox.min.x - -(halfW + profW)) < 1e-1,
        `Expected minX ≈ -${halfW + profW}, got ${mesh.meta.boundingBox.min.x}`
      );
      assert.ok(
        Math.abs(mesh.meta.boundingBox.max.x - (halfW + profW)) < 1e-1,
        `Expected maxX ≈ ${halfW + profW}, got ${mesh.meta.boundingBox.max.x}`
      );

      // Verify exact 45-degree corner miter points exist at (halfW + profW, y, profW)
      let foundRightOuterCorner = false;
      let foundLeftOuterCorner = false;
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const x = mesh.positions[i];
        const z = mesh.positions[i + 2];
        if (Math.abs(x - (halfW + profW)) < 1e-1 && Math.abs(z - profW) < 1e-1) {
          foundRightOuterCorner = true;
        }
        if (Math.abs(x + (halfW + profW)) < 1e-1 && Math.abs(z - profW) < 1e-1) {
          foundLeftOuterCorner = true;
        }
      }
      assert.equal(foundRightOuterCorner, true, 'Expected 45° outer right U-miter vertex');
      assert.equal(foundLeftOuterCorner, true, 'Expected 45° outer left U-miter vertex');
    }

    const raycastMaxYAtXZ = (mesh: TessellationResult, qx: number, qz: number): number => {
      let bestY = -Infinity;
      for (let i = 0; i < mesh.indices.length; i += 3) {
        const i0 = mesh.indices[i];
        const i1 = mesh.indices[i + 1];
        const i2 = mesh.indices[i + 2];
        const ax = mesh.positions[i0 * 3];
        const ay = mesh.positions[i0 * 3 + 1];
        const az = mesh.positions[i0 * 3 + 2];
        const bx = mesh.positions[i1 * 3];
        const by = mesh.positions[i1 * 3 + 1];
        const bz = mesh.positions[i1 * 3 + 2];
        const cx = mesh.positions[i2 * 3];
        const cy = mesh.positions[i2 * 3 + 1];
        const cz = mesh.positions[i2 * 3 + 2];

        const v0x = cx - ax;
        const v0z = cz - az;
        const v1x = bx - ax;
        const v1z = bz - az;
        const v2x = qx - ax;
        const v2z = qz - az;

        const dot00 = v0x * v0x + v0z * v0z;
        const dot01 = v0x * v1x + v0z * v1z;
        const dot02 = v0x * v2x + v0z * v2z;
        const dot11 = v1x * v1x + v1z * v1z;
        const dot12 = v1x * v2x + v1z * v2z;

        const denom = dot00 * dot11 - dot01 * dot01;
        if (Math.abs(denom) < 1e-8) continue;
        const inv = 1 / denom;
        const u = (dot11 * dot02 - dot01 * dot12) * inv;
        const v = (dot00 * dot12 - dot01 * dot02) * inv;
        if (u >= -1e-4 && v >= -1e-4 && u + v <= 1 + 1e-4) {
          const yHit = ay + u * (cy - ay) + v * (by - ay);
          if (yHit > bestY) bestY = yHit;
        }
      }
      return bestY;
    };

    // Combined mixed placements ('top', 'both', 'bottom') + 90-degree return across both joint modes
    for (const jointMode of ['mitre', 'vignola'] as const) {
      const mixedReturn = buildPedimentMesh(cornice, {
        pedimentWidth: width,
        pedimentAngle: angle,
        jointMode,
        moldingMode: jointMode === 'mitre' ? 'mutular' : 'denticular',
        returnDepthMm: returnDepth,
        lodLevel: 'mid',
        elementPlacements: {
          c1: 'top',
          c2: 'top',
          c4: 'both',
          c5: 'both',
          c6: 'bottom',
          c7: 'bottom',
          c8: 'bottom',
        },
      });
      assertMeshCleanAndWatertight(mixedReturn, `PedimentMixedWithReturn(${jointMode})`);

      const checkRange = (elId: string) => {
        const r = mixedReturn.meta.elementRanges.find((e) => e.elementId === elId);
        assert.ok(r, `Missing range for ${elId}`);
        let minZ = Infinity;
        let maxY = -Infinity;
        let hasMiddleHoriz = false;
        let hasLeftReturn = false;
        let hasRightReturn = false;
        for (let i = r.startIndex; i < r.startIndex + r.count; i += 3) {
          let triMinX = Infinity;
          let triMaxX = -Infinity;
          let triMaxY = -Infinity;
          let triMinZ = Infinity;
          for (let k = 0; k < 3; k++) {
            const vi = mixedReturn.indices[i + k];
            const x = mixedReturn.positions[vi * 3];
            const y = mixedReturn.positions[vi * 3 + 1];
            const z = mixedReturn.positions[vi * 3 + 2];
            minZ = Math.min(minZ, z);
            maxY = Math.max(maxY, y);
            triMinX = Math.min(triMinX, x);
            triMaxX = Math.max(triMaxX, x);
            triMaxY = Math.max(triMaxY, y);
            triMinZ = Math.min(triMinZ, z);
          }
          if (triMinX < -width * 0.4 && triMaxX > width * 0.4 && triMaxY <= H + 1e-2) {
            hasMiddleHoriz = true;
          }
          if (triMinZ < -returnDepth + 1 && triMaxX <= -halfW + 1e-1) {
            hasLeftReturn = true;
          }
          if (triMinZ < -returnDepth + 1 && triMinX >= halfW - 1e-1) {
            hasRightReturn = true;
          }
        }
        return { minZ, maxY, hasMiddleHoriz, hasLeftReturn, hasRightReturn };
      };

      // 'top' element c2 MUST turn 90° on both side returns, stay absent from middle horizontal, and reach apex
      const c2Stats = checkRange('c2');
      assert.ok(
        Math.abs(c2Stats.minZ - -returnDepth) < 1e-1,
        `Expected "top" element c2 to turn 90° along -Z (${jointMode}), got minZ=${c2Stats.minZ}`
      );
      assert.equal(c2Stats.hasLeftReturn, true, 'Expected c2 on left 90° return');
      assert.equal(c2Stats.hasRightReturn, true, 'Expected c2 on right 90° return');
      assert.equal(
        c2Stats.hasMiddleHoriz,
        false,
        'Expected "top" element c2 absent horizontally across middle span'
      );
      assert.ok(c2Stats.maxY > apexY, 'Expected "top" element c2 to reach apex');

      const bottomOnly = checkRange('c8');
      assert.ok(
        Math.abs(bottomOnly.minZ - -returnDepth) < 1e-1,
        'Expected "bottom" element to return along -Z'
      );
      assert.equal(bottomOnly.hasMiddleHoriz, true, 'Expected c8 along middle horizontal span');
      assert.ok(bottomOnly.maxY <= H + 1e-2, 'Expected "bottom" element not to climb gable');

      const bothEl = checkRange('c4');
      assert.ok(
        Math.abs(bothEl.minZ - -returnDepth) < 1e-1,
        'Expected "both" element to return along -Z'
      );
      assert.equal(bothEl.hasMiddleHoriz, true, 'Expected c4 along middle horizontal span');
      assert.ok(bothEl.maxY > apexY, 'Expected "both" element to reach apex');

      // Top-view verification: upper sloped plane covers the entire XZ footprint including 90° returns
      const halfWOuter = halfW + profW;
      const sampleXs = [-halfWOuter + 5, -halfW - 15, -halfW + 40, -100, 100, halfW - 40, halfW + 15, halfWOuter - 5];
      const sampleZs = [-returnDepth + 5, -returnDepth * 0.5, -5, 5, profW * 0.5, profW - 5];
      for (const sx of sampleXs) {
        const expectedRoofY = H + (halfWOuter - Math.abs(sx)) * Math.tan(alphaRad);
        for (const sz of sampleZs) {
          const hitY = raycastMaxYAtXZ(mixedReturn, sx, sz);
          assert.ok(
            Math.abs(hitY - expectedRoofY) < 0.15,
            `Top-view roof mismatch at (${sx}, ${sz}) [${jointMode}]: expected ${expectedRoofY.toFixed(3)}, got ${hitY.toFixed(3)}`
          );
        }
      }
    }

    // All-'top' edge case with 90° return stays watertight
    const allTopReturn = buildPedimentMesh(cornice, {
      pedimentWidth: width,
      pedimentAngle: angle,
      jointMode: 'mitre',
      returnDepthMm: returnDepth,
      lodLevel: 'mid',
      elementPlacements: {
        c1: 'top',
        c2: 'top',
        c4: 'top',
        c5: 'top',
        c6: 'top',
        c7: 'top',
        c8: 'top',
      },
    });
    assertMeshCleanAndWatertight(allTopReturn, 'PedimentAllTopWithReturn');

    const ped2d = buildPediment2D(cornice, {
      pedimentWidth: width,
      pedimentAngle: angle,
      returnDepthMm: returnDepth,
    });
    assert.equal(ped2d.returnDepthMm, returnDepth);

    // Tuscan window pediment regression: recessed narrow 'both' polochka + overhanging 'top' molding
    const tuscan = compileElementsToProfile2D(
      DEFAULT_PARTS_DATASET,
      [
        { id: 't_top_arc', name: 'quarter_val_top', args: { height: ['part', '*', 4] } },
        { id: 't_top_step', name: 'line', args: { width: ['part', '*', -1], height: 0 } },
        { id: 't_top_fillet', name: 'polochka', args: { length: ['part', '*', 1] } },
        { id: 't_mid_strip', name: 'polochka', args: { length: ['part', '*', 1] } },
        { id: 't_bot_cove', name: 'vikruzhka_up', args: { height: ['part', '*', 3] } },
        { id: 't_bot_corona', name: 'polochka', args: { length: ['part', '*', 4] } },
      ],
      {
        partMm: 10,
        moduleParts: 12,
        startXParts: 16.5,
        close: true,
        name: 'Тосканский карниз окна',
      }
    );
    const tuscanW = 1000;
    const tuscanHalfW = tuscanW * 0.5;
    const tuscanReturn = 240;
    const tuscanAngle = 22.5;
    const tuscanAlpha = (tuscanAngle * Math.PI) / 180;
    const tuscanProfW = tuscan.bounds.widthMm; // 165 mm
    const tuscanH = tuscan.bounds.heightMm; // 130 mm
    const stripX = 115; // t_mid_strip sits recessed at 11.5p < 16.5p (165 mm)
    const maxHorizTuscanY = 80; // t_bot_corona (40) + t_bot_cove (30) + t_mid_strip (10)

    for (const jointMode of ['mitre', 'vignola'] as const) {
      const tuscanMesh = buildPedimentMesh(tuscan, {
        pedimentWidth: tuscanW,
        pedimentAngle: tuscanAngle,
        jointMode,
        moldingMode: 'denticular',
        returnDepthMm: tuscanReturn,
        lodLevel: 'mid',
        elementPlacements: {
          t_top_arc: 'top',
          t_top_step: 'top',
          t_top_fillet: 'top',
          t_mid_strip: 'both',
          t_bot_cove: 'bottom',
          t_bot_corona: 'bottom',
        },
      });
      assertMeshCleanAndWatertight(tuscanMesh, `TuscanReturnJunction(${jointMode})`);

      // 1) Zero overhanging corner box artifact: for all z > 0, |x| <= halfW + z
      for (let i = 0; i < tuscanMesh.positions.length; i += 3) {
        const x = tuscanMesh.positions[i];
        const z = tuscanMesh.positions[i + 2];
        if (z > 1e-2) {
          assert.ok(
            Math.abs(x) <= tuscanHalfW + z + 1e-2,
            `Overhanging vertex past 45° miter (${jointMode}): (${x.toFixed(3)}, ${tuscanMesh.positions[i + 1].toFixed(3)}, ${z.toFixed(3)})`
          );
        }
      }

      // 2) Top molding on 90° return reaches the 45° miter plane (z > 0), no flat z=0 seam
      const topArcRange = tuscanMesh.meta.elementRanges.find(
        (e) => e.elementId === 't_top_arc'
      );
      assert.ok(topArcRange, 'Expected t_top_arc range');
      let maxTopArcReturnZ = -Infinity;
      for (let i = topArcRange.startIndex; i < topArcRange.startIndex + topArcRange.count; i += 3) {
        for (let k = 0; k < 3; k++) {
          const vi = tuscanMesh.indices[i + k];
          const x = tuscanMesh.positions[vi * 3];
          const y = tuscanMesh.positions[vi * 3 + 1];
          const z = tuscanMesh.positions[vi * 3 + 2];
          if (x < -tuscanHalfW - 10 && y <= tuscanH + 1e-2) {
            maxTopArcReturnZ = Math.max(maxTopArcReturnZ, z);
          }
        }
      }
      assert.ok(
        Math.abs(maxTopArcReturnZ - tuscanProfW) < 1e-1,
        `Expected 90° return t_top_arc to miter at z≈${tuscanProfW}, got ${maxTopArcReturnZ}`
      );

      // 3) Sloped narrow 'both' strip converges cleanly onto the exact 45° horizontal strip corner
      const stripRange = tuscanMesh.meta.elementRanges.find(
        (e) => e.elementId === 't_mid_strip'
      );
      assert.ok(stripRange, 'Expected t_mid_strip range');
      let foundLeftSlopedTipAtCorner = false;
      let foundRightSlopedTipAtCorner = false;
      for (let i = stripRange.startIndex; i < stripRange.startIndex + stripRange.count; i += 3) {
        let triMaxY = -Infinity;
        let triHasApexSlope = false;
        const pts: Array<{ x: number; y: number; z: number }> = [];
        for (let k = 0; k < 3; k++) {
          const vi = tuscanMesh.indices[i + k];
          const pt = {
            x: tuscanMesh.positions[vi * 3],
            y: tuscanMesh.positions[vi * 3 + 1],
            z: tuscanMesh.positions[vi * 3 + 2],
          };
          pts.push(pt);
          triMaxY = Math.max(triMaxY, pt.y);
          if (pt.y > maxHorizTuscanY + 1e-2) triHasApexSlope = true;
        }
        if (triHasApexSlope) {
          for (const pt of pts) {
            assert.ok(
              Math.abs(pt.x) <= tuscanHalfW + stripX + 1e-2,
              `Sloped strip overshot horizontal corner (${jointMode}): x=${pt.x}`
            );
            if (
              Math.abs(pt.x + (tuscanHalfW + stripX)) < 1e-1 &&
              Math.abs(pt.y - maxHorizTuscanY) < 1e-1 &&
              Math.abs(pt.z - stripX) < 1e-1
            ) {
              foundLeftSlopedTipAtCorner = true;
            }
            if (
              Math.abs(pt.x - (tuscanHalfW + stripX)) < 1e-1 &&
              Math.abs(pt.y - maxHorizTuscanY) < 1e-1 &&
              Math.abs(pt.z - stripX) < 1e-1
            ) {
              foundRightSlopedTipAtCorner = true;
            }
          }
        }
        assert.ok(triMaxY > 0);
      }
      assert.equal(
        foundLeftSlopedTipAtCorner,
        true,
        `Expected sloped narrow strip to meet exact left 45° corner (${jointMode})`
      );
      assert.equal(
        foundRightSlopedTipAtCorner,
        true,
        `Expected sloped narrow strip to meet exact right 45° corner (${jointMode})`
      );

      // 4) Top-view roof covers both 90° returns and 45° corner wedges seamlessly
      const tuscanOuterW = tuscanHalfW + tuscanProfW;
      const wedgePoints = [
        { x: -(tuscanHalfW + 80), z: 20 },
        { x: -(tuscanHalfW + 140), z: 10 },
        { x: tuscanHalfW + 80, z: 20 },
        { x: tuscanHalfW + 140, z: 10 },
      ];
      for (const wp of wedgePoints) {
        const expectedY = tuscanH + (tuscanOuterW - Math.abs(wp.x)) * Math.tan(tuscanAlpha);
        const hitY = raycastMaxYAtXZ(tuscanMesh, wp.x, wp.z);
        assert.ok(
          Math.abs(hitY - expectedY) < 0.15,
          `45° wedge top-view mismatch at (${wp.x}, ${wp.z}): expected ${expectedY.toFixed(3)}, got ${hitY.toFixed(3)}`
        );
      }

      // 5) Every longitudinal edge on each gable slope is strictly parallel (exact tan(alpha))
      let checkedSlopedEdges = 0;
      const expectedTanA = Math.tan(tuscanAlpha);
      const edgePositions = tuscanMesh.edgePositions ?? new Float32Array(0);
      for (let i = 0; i < edgePositions.length; i += 6) {
        const ax = edgePositions[i];
        const ay = edgePositions[i + 1];
        const az = edgePositions[i + 2];
        const bx = edgePositions[i + 3];
        const by = edgePositions[i + 4];
        const bz = edgePositions[i + 5];
        const dx = Math.abs(bx - ax);
        const dy = Math.abs(by - ay);
        const dz = Math.abs(bz - az);
        if (dx > 50 && dy > 10 && dz < 1e-3) {
          checkedSlopedEdges++;
          const slope = dy / dx;
          assert.ok(
            Math.abs(slope - expectedTanA) < 1e-5,
            `Non-parallel gable slope edge (${jointMode}): expected tanA=${expectedTanA.toFixed(6)}, got ${slope.toFixed(6)} from (${ax.toFixed(2)},${ay.toFixed(2)},${az.toFixed(2)}) to (${bx.toFixed(2)},${by.toFixed(2)},${bz.toFixed(2)})`
          );
        }
      }
      assert.ok(
        checkedSlopedEdges >= 8,
        `Expected >= 8 sloped gable crease edges checked, got ${checkedSlopedEdges}`
      );
    }
  });

  it('validates 2 coplanar pediment edges and builds bounded tympanum planes in 3D meshes', () => {
    // 1. Triangle when two coplanar edges share an endpoint
    const triRes = computeTympanumFromEdges(
      { a: { x: -500, y: 120, z: 0 }, b: { x: 0, y: 320, z: 0 } },
      { a: { x: 0, y: 320, z: 0 }, b: { x: 500, y: 120, z: 0 } }
    );
    assert.equal(triRes.valid, true);
    if (triRes.valid) {
      assert.equal(triRes.polygon.length, 3);
      assert.ok(Math.abs(triRes.areaMm2 - 100000) < 1e-1);
    }

    // 2. Simple non-bowtie quadrilateral for disjoint coplanar/parallel segments
    const quadRes = computeTympanumFromEdges(
      { a: { x: -400, y: 120, z: 10 }, b: { x: 400, y: 120, z: 10 } },
      { a: { x: 200, y: 280, z: 10 }, b: { x: -200, y: 280, z: 10 } }
    );
    assert.equal(quadRes.valid, true);
    if (quadRes.valid) {
      assert.equal(quadRes.polygon.length, 4);
      // Area of trapezoid (800 + 400) / 2 * 160 = 96000
      assert.ok(Math.abs(quadRes.areaMm2 - 96000) < 1e-1);
    }

    // 3. Reject skew non-coplanar segments
    const skewRes = computeTympanumFromEdges(
      { a: { x: 0, y: 0, z: 0 }, b: { x: 300, y: 0, z: 0 } },
      { a: { x: 100, y: 100, z: 0 }, b: { x: 100, y: 100, z: 120 } }
    );
    assert.equal(skewRes.valid, false);

    // 4. Reject collinear segments
    const colRes = computeTympanumFromEdges(
      { a: { x: 0, y: 0, z: 0 }, b: { x: 100, y: 0, z: 0 } },
      { a: { x: 150, y: 0, z: 0 }, b: { x: 250, y: 0, z: 0 } }
    );
    assert.equal(colRes.valid, false);

    // 5. Reject segments crossing inside
    const crossRes = computeTympanumFromEdges(
      { a: { x: -100, y: 0, z: 0 }, b: { x: 100, y: 200, z: 0 } },
      { a: { x: -100, y: 200, z: 0 }, b: { x: 100, y: 0, z: 0 } }
    );
    assert.equal(crossRes.valid, false);

    // 6. Verify buildPedimentMesh includes custom tympanums in both fast-path (returnDepthMm=0) and general path (returnDepthMm=220)
    const cornice = buildClassicalCorniceProfile();
    const tympanumSpec = {
      id: 'custom_1',
      edgeA: { a: { x: -500, y: 100, z: 0 }, b: { x: 0, y: 310, z: 0 } },
      edgeB: { a: { x: 0, y: 310, z: 0 }, b: { x: 500, y: 100, z: 0 } },
    };

    for (const returnDepthMm of [0, 220]) {
      const baseMesh = buildPedimentMesh(cornice, {
        pedimentWidth: 1600,
        pedimentAngle: 22.5,
        jointMode: 'mitre',
        returnDepthMm,
        lodLevel: 'mid',
      });
      const withTymp = buildPedimentMesh(cornice, {
        pedimentWidth: 1600,
        pedimentAngle: 22.5,
        jointMode: 'mitre',
        returnDepthMm,
        lodLevel: 'mid',
        tympanums: [tympanumSpec],
      });

      assertMeshCleanAndWatertight(withTymp, `PedimentCustomTympanum(return=${returnDepthMm})`);
      assert.equal(
        withTymp.meta.triangleCount,
        baseMesh.meta.triangleCount + 2,
        `Expected +2 double-sided triangles for triangular tympanum (return=${returnDepthMm})`
      );
      const customRange = withTymp.meta.elementRanges.find(
        (r) => r.elementId === '__tympanum_custom_1'
      );
      assert.ok(customRange);
      assert.equal(customRange.elementName, 'Тимпан');
      const tympSemantic = withTymp.meta.semanticRanges?.find(
        (r) =>
          r.semanticType === 'tympanum' &&
          r.elementIds.includes('__tympanum_custom_1')
      );
      assert.ok(tympSemantic, 'Expected semanticRanges entry for custom tympanum');
    }
  });

  it('computes single-edge sloped drip ("Наклонный слезник") at 15° and integrates into 3D pediment meshes', () => {
    const frontEdge = {
      a: { x: -800, y: 120, z: 165 },
      b: { x: 800, y: 120, z: 165 },
    };
    const returnDist = 220;
    const angleDeg = 15;

    const drip = computeSlopedDripFromEdge(frontEdge, returnDist, angleDeg, false);
    assert.equal(drip.valid, true);
    if (drip.valid) {
      assert.equal(drip.polygon.length, 4);
      const rad = (angleDeg * Math.PI) / 180;
      const expectedDz = -returnDist * Math.cos(rad);
      const expectedDy = returnDist * Math.sin(rad);

      // Offset segment must be shifted by exact returnDist along (-Z, +Y) at 15° from horizontal
      assert.ok(Math.abs(drip.offsetEdge.a.x - frontEdge.a.x) < 1e-4);
      assert.ok(Math.abs(drip.offsetEdge.a.y - (frontEdge.a.y + expectedDy)) < 1e-4);
      assert.ok(Math.abs(drip.offsetEdge.a.z - (frontEdge.a.z + expectedDz)) < 1e-4);

      const dist3D = Math.hypot(
        drip.offsetEdge.a.x - frontEdge.a.x,
        drip.offsetEdge.a.y - frontEdge.a.y,
        drip.offsetEdge.a.z - frontEdge.a.z
      );
      assert.ok(Math.abs(dist3D - returnDist) < 1e-4);
      assert.ok(Math.abs(drip.normal.y - Math.cos(rad)) < 1e-4);
      assert.ok(Math.abs(drip.areaMm2 - 1600 * returnDist) < 1e-1);
    }

    // Flip side reverses horizontal offset to +Z
    const flipped = computeSlopedDripFromEdge(frontEdge, returnDist, angleDeg, true);
    assert.equal(flipped.valid, true);
    if (flipped.valid) {
      assert.ok(flipped.offsetEdge.a.z > frontEdge.a.z);
    }

    // Invalid inputs rejected cleanly
    assert.equal(computeSlopedDripFromEdge(frontEdge, 0, 15).valid, false);
    assert.equal(computeSlopedDripFromEdge(frontEdge, 220, 90).valid, false);

    // Horizontal-only constraint: isHorizontalEdge3D and sloped/vertical edge rejection
    assert.equal(isHorizontalEdge3D(frontEdge.a, frontEdge.b), true);
    assert.equal(
      isHorizontalEdge3D({ x: 800, y: 120, z: 165 }, { x: 800, y: 120, z: -55 }),
      true
    );
    assert.equal(
      isHorizontalEdge3D({ x: 0, y: 120, z: 0 }, { x: 100, y: 120, z: 100 }),
      true
    );

    const rakingEdge = {
      a: { x: -800, y: 120, z: 165 },
      b: { x: 0, y: 451.37, z: 165 },
    };
    assert.equal(isHorizontalEdge3D(rakingEdge.a, rakingEdge.b), false);
    const rakingDrip = computeSlopedDripFromEdge(rakingEdge, 220, 15, false);
    assert.equal(rakingDrip.valid, false);
    if (!rakingDrip.valid) {
      assert.match(rakingDrip.reason, /горизонтальное ребро/i);
    }

    const verticalEdge = {
      a: { x: 0, y: 0, z: 0 },
      b: { x: 0, y: 100, z: 0 },
    };
    assert.equal(isHorizontalEdge3D(verticalEdge.a, verticalEdge.b), false);
    const verticalDrip = computeSlopedDripFromEdge(verticalEdge, 220, 15, false);
    assert.equal(verticalDrip.valid, false);

    // Integrate into buildPedimentMesh on both fast-path (returnDepthMm=0) and general path (returnDepthMm=220)
    const cornice = buildClassicalCorniceProfile();
    const dripSpec = {
      id: 'drip_1',
      edge: frontEdge,
      distanceMm: 220,
      angleDeg: 15,
      flipSide: false,
    };
    for (const returnDepthMm of [0, 220]) {
      const baseMesh = buildPedimentMesh(cornice, {
        pedimentWidth: 1600,
        pedimentAngle: 22.5,
        jointMode: 'mitre',
        returnDepthMm,
        lodLevel: 'mid',
      });
      const withDrip = buildPedimentMesh(cornice, {
        pedimentWidth: 1600,
        pedimentAngle: 22.5,
        jointMode: 'mitre',
        returnDepthMm,
        lodLevel: 'mid',
        slopedDrips: [dripSpec],
      });

      assertMeshCleanAndWatertight(withDrip, `PedimentSlopedDrip(return=${returnDepthMm})`);
      // Quad sloped drip adds 2 front + 2 back = 4 triangles
      assert.equal(withDrip.meta.triangleCount, baseMesh.meta.triangleCount + 4);
      const dripRange = withDrip.meta.elementRanges.find(
        (r) => r.elementId === '__sloped_drip_drip_1'
      );
      assert.ok(dripRange);
      assert.equal(dripRange.elementName, 'Наклонный слезник');
    }
  });
});


