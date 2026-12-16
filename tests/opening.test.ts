import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PARTS_DATASET } from '../lib/parts-library';
import {
  compileElementsToProfile2D,
  compileLibraryNodeToProfile2D,
} from '../lib/three-d/profile';
import { getLodConfig } from '../lib/three-d/lod';
import {
  buildOpeningMesh,
  buildOpeningPathPoints,
  countBoundaryEdgesByPosition,
  getOpeningOverlayData,
  sweepProfile,
  type OpeningParams,
  type TessellationResult,
} from '../lib/three-d/tessellate';
import { exportGLB, exportSTL, validateGlbBinary } from '../lib/three-d/exporters';
import type { TessellateJobPayload } from '../lib/three-d/worker-client';

import { PRESET_TUSCAN_PEDESTAL } from '../components/CadSessionProvider';

function buildCasingProfile(startXParts = 8) {
  return compileElementsToProfile2D(
    DEFAULT_PARTS_DATASET,
    [
      { id: 'o1', name: 'polochka', args: { length: ['part', '*', 1] } },
      { id: 'o2', name: 'gusek', args: { width: ['part', '*', 2], height: ['part', '*', 2] } },
      { id: 'o3', name: 'val', args: { height: ['part', '*', 1] } },
      { id: 'o4', name: 'polochka', args: { length: ['part', '*', 2] } },
    ],
    {
      partMm: 10,
      moduleParts: 12,
      startXParts,
      close: true,
      name: 'Наличник классический',
    }
  );
}

function getSemanticBoundsX(
  mesh: TessellationResult,
  semanticType: 'horizontal_cornice' | 'window_frame' | 'window_sill'
) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const r of (mesh.meta.semanticRanges ?? []).filter((s) => s.semanticType === semanticType)) {
    for (let i = r.startIndex; i < r.startIndex + r.count; i++) {
      const vi = mesh.indices[i];
      const x = mesh.positions[vi * 3];
      const y = mesh.positions[vi * 3 + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, maxX, minY, maxY };
}

function getElementBoundsY(mesh: TessellationResult, elementId: string) {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const r of (mesh.meta.elementRanges ?? []).filter((e) => e.elementId === elementId)) {
    for (let i = r.startIndex; i < r.startIndex + r.count; i++) {
      const vi = mesh.indices[i];
      const y = mesh.positions[vi * 3 + 1];
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { minY, maxY };
}

function assertWatertight(mesh: TessellationResult, label: string) {
  assert.ok(mesh.meta.triangleCount > 0, `${label}: empty mesh`);
  assert.equal(mesh.positions.length, mesh.normals.length, `${label}: normals length`);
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
    const area =
      0.5 *
      Math.hypot(
        by * cz - bz * cy,
        bz * cx - bx * cz,
        bx * cy - by * cx
      );
    assert.ok(area >= 1e-6, `${label}: degenerate triangle area=${area}`);
  }
  const boundary = countBoundaryEdgesByPosition(mesh);
  assert.equal(boundary, 0, `${label}: boundary edges=${boundary}`);
}

describe('3D Opening operator ("Проем")', () => {
  it('builds accurate paths for u_vertical, closed_rect, arched, and custom', () => {
    const lod = getLodConfig('mid');

    const u = buildOpeningPathPoints(
      { pathKind: 'u_vertical', widthMm: 800, heightMm: 2100 },
      lod
    );
    assert.equal(u.closedPath, false);
    assert.equal(u.path.length, 4);
    assert.deepEqual(u.path[0], { x: -400, y: 0, z: 0 });
    assert.deepEqual(u.path[1], { x: -400, y: 2100, z: 0 });
    assert.deepEqual(u.path[2], { x: 400, y: 2100, z: 0 });
    assert.deepEqual(u.path[3], { x: 400, y: 0, z: 0 });

    const rect = buildOpeningPathPoints(
      { pathKind: 'closed_rect', widthMm: 900, heightMm: 1500 },
      lod
    );
    assert.equal(rect.closedPath, true);
    assert.equal(rect.path.length, 4);
    assert.equal(rect.sharpCorners.length, 4);

    const arch = buildOpeningPathPoints(
      { pathKind: 'arched', widthMm: 1000, heightMm: 2000, archRiseMm: 500 },
      lod
    );
    assert.equal(arch.closedPath, false);
    assert.equal(arch.path[0].y, 0);
    assert.equal(arch.path[arch.path.length - 1].y, 0);
    const maxY = Math.max(...arch.path.map((p) => p.y));
    assert.ok(Math.abs(maxY - 2000) < 1e-3);

    const custom = buildOpeningPathPoints(
      {
        pathKind: 'custom',
        widthMm: 900,
        heightMm: 1500,
        closedPath: true,
        customPoints: [
          { x: -300, y: 0, z: 0 },
          { x: -300, y: 1200, z: 0 },
          { x: 0, y: 1500, z: 0 },
          { x: 300, y: 1200, z: 0 },
          { x: 300, y: 0, z: 0 },
        ],
      },
      lod
    );
    assert.equal(custom.closedPath, true);
    assert.equal(custom.path.length, 5);
  });

  it('produces watertight mitered meshes across all path modes and L0/L1 profiles', () => {
    const profile = buildCasingProfile();
    assert.equal(profile.validation.isValid, true);

    const uMesh = buildOpeningMesh(profile, {
      pathKind: 'u_vertical',
      widthMm: 800,
      heightMm: 2100,
      lodLevel: 'mid',
    });
    assertWatertight(uMesh, 'u_vertical');
    assert.equal(uMesh.meta.operator, 'opening');
    assert.ok(uMesh.meta.semanticRanges?.some((r) => r.semanticType === 'window_frame'));
    assert.ok(uMesh.meta.semanticRanges?.some((r) => r.semanticType === 'caps'));

    const rectMesh = buildOpeningMesh(profile, {
      pathKind: 'closed_rect',
      widthMm: 900,
      heightMm: 1500,
      anchorMode: 'inner',
      lodLevel: 'mid',
    });
    assertWatertight(rectMesh, 'closed_rect');
    // Outer frame extends outward at top AND bottom in closed_rect (not flipped inward)
    assert.ok(rectMesh.meta.boundingBox.min.y < -profile.bounds.heightMm * 0.8);
    assert.ok(rectMesh.meta.boundingBox.max.y > 1500 + profile.bounds.heightMm * 0.8);

    const archMesh = buildOpeningMesh(profile, {
      pathKind: 'arched',
      widthMm: 1000,
      heightMm: 2000,
      archRiseMm: 500,
      lodLevel: 'mid',
    });
    assertWatertight(archMesh, 'arched');

    const custom3dMesh = buildOpeningMesh(profile, {
      pathKind: 'custom',
      widthMm: 900,
      heightMm: 1500,
      closedPath: false,
      customPoints: [
        { x: -400, y: 0, z: 0 },
        { x: -400, y: 1000, z: 0 },
        { x: 0, y: 1300, z: 80 },
        { x: 400, y: 1000, z: 0 },
        { x: 400, y: 0, z: 0 },
      ],
      lodLevel: 'mid',
    });
    assertWatertight(custom3dMesh, 'custom_3d');

    const l0Profile = compileLibraryNodeToProfile2D(
      DEFAULT_PARTS_DATASET,
      'kabluchok',
      { partMm: 15, moduleParts: 12, startXParts: 6, close: true }
    );
    assert.ok(l0Profile);
    const l0Mesh = buildOpeningMesh(l0Profile, {
      pathKind: 'u_vertical',
      widthMm: 900,
      heightMm: 1500,
      lodLevel: 'mid',
    });
    assertWatertight(l0Mesh, 'L0_kabluchok');
  });

  it('respects anchorMode, outward/Z offsets, rotationDeg, mirrorProfile, and non-uniform scaling', () => {
    const profile = buildCasingProfile();
    const w = 1000;
    const h = 1600;
    const targetDepth = 45;
    const targetWidth = 140;

    const innerMesh = buildOpeningMesh(profile, {
      pathKind: 'u_vertical',
      widthMm: w,
      heightMm: h,
      profileDepthMm: targetDepth,
      profileWidthMm: targetWidth,
      anchorMode: 'inner',
      offsetOutwardMm: 0,
      offsetZMm: 0,
      lodLevel: 'mid',
    });
    assertWatertight(innerMesh, 'inner_scaled');
    // For inner anchor: outer span is w + 2 * targetWidth; wall face sits flush at z = 0
    assert.ok(
      Math.abs(innerMesh.meta.boundingBox.min.x - (-w * 0.5 - targetWidth)) < 1,
      `expected inner minX ~ -640, got ${innerMesh.meta.boundingBox.min.x}`
    );
    assert.ok(
      Math.abs(innerMesh.meta.boundingBox.max.x - (w * 0.5 + targetWidth)) < 1,
      `expected inner maxX ~ 640, got ${innerMesh.meta.boundingBox.max.x}`
    );
    assert.ok(Math.abs(innerMesh.meta.boundingBox.min.z) < 1);
    assert.ok(Math.abs(innerMesh.meta.boundingBox.max.z - targetDepth) < 1);

    const outerMesh = buildOpeningMesh(profile, {
      pathKind: 'u_vertical',
      widthMm: w,
      heightMm: h,
      profileDepthMm: targetDepth,
      profileWidthMm: targetWidth,
      anchorMode: 'outer',
      offsetOutwardMm: 0,
      offsetZMm: 25,
      lodLevel: 'mid',
    });
    assertWatertight(outerMesh, 'outer_scaled');
    assert.ok(
      Math.abs(outerMesh.meta.boundingBox.min.x - -w * 0.5) < 1,
      `expected outer minX ~ -500, got ${outerMesh.meta.boundingBox.min.x}`
    );
    assert.ok(
      Math.abs(outerMesh.meta.boundingBox.max.x - w * 0.5) < 1,
      `expected outer maxX ~ 500, got ${outerMesh.meta.boundingBox.max.x}`
    );
    assert.ok(Math.abs(outerMesh.meta.boundingBox.min.z - 25) < 1);
    assert.ok(Math.abs(outerMesh.meta.boundingBox.max.z - (25 + targetDepth)) < 1);

    const centerOffsetMesh = buildOpeningMesh(profile, {
      pathKind: 'u_vertical',
      widthMm: w,
      heightMm: h,
      profileDepthMm: targetDepth,
      profileWidthMm: targetWidth,
      anchorMode: 'center',
      offsetOutwardMm: 20,
      lodLevel: 'mid',
    });
    assertWatertight(centerOffsetMesh, 'center_offset');
    assert.ok(
      Math.abs(centerOffsetMesh.meta.boundingBox.min.x - (-w * 0.5 - targetWidth * 0.5 - 20)) < 1
    );

    const rot90Mesh = buildOpeningMesh(profile, {
      pathKind: 'u_vertical',
      widthMm: w,
      heightMm: h,
      profileDepthMm: targetDepth,
      profileWidthMm: targetWidth,
      rotationDeg: 90,
      mirrorProfile: true,
      anchorMode: 'inner',
      lodLevel: 'mid',
    });
    assertWatertight(rot90Mesh, 'rot90_mirrored');
    // Rotated by 90 deg swaps depth/width envelope on wall vs outward
    assert.ok(Math.abs(rot90Mesh.meta.boundingBox.max.z - targetWidth) < 1);
    assert.ok(Math.abs(rot90Mesh.meta.boundingBox.max.x - (w * 0.5 + targetDepth)) < 1);

    const rot45Mesh = buildOpeningMesh(profile, {
      pathKind: 'closed_rect',
      widthMm: w,
      heightMm: h,
      rotationDeg: 45,
      lodLevel: 'mid',
    });
    assertWatertight(rot45Mesh, 'rot45_closed_rect');

    // Overlay data matches start cap frame and scaled profile bounds
    const overlay = getOpeningOverlayData(profile, {
      pathKind: 'u_vertical',
      widthMm: w,
      heightMm: h,
      profileDepthMm: targetDepth,
      profileWidthMm: targetWidth,
      anchorMode: 'inner',
    });
    assert.ok(overlay.startFrame !== null);
    assert.ok(Math.abs(overlay.scaledProfile.bounds.widthMm - targetDepth) < 1e-3);
    assert.ok(Math.abs(overlay.scaledProfile.bounds.heightMm - targetWidth) < 1e-3);
  });

  it('exports deterministic GLB and STL for opening operator', async () => {
    const profile = buildCasingProfile();
    const openingParams: OpeningParams = {
      pathKind: 'u_vertical',
      widthMm: 800,
      heightMm: 2100,
      archRiseMm: 400,
      closedPath: false,
      profileDepthMm: 55,
      profileWidthMm: 120,
      rotationDeg: 0,
      mirrorProfile: false,
      anchorMode: 'inner',
      offsetOutwardMm: 0,
      offsetZMm: 0,
    };

    const job: TessellateJobPayload = {
      operator: 'opening',
      profile,
      params: openingParams,
    };

    const glb = await exportGLB(job, {
      exportQuality: 'standard',
      chordErrorMm: 1,
      includeAO: false,
      includeLods: false,
      metadata: {
        source: {
          presetId: 'session-profile',
          presetTitle: profile.name,
          unit: 'mm',
          operator: 'opening',
        },
        moduleScale: profile.moduleParts,
        partScale: profile.partMm,
        anchorPoint: [80, 0, 0],
      },
    });
    const validation = validateGlbBinary(glb.bytes);
    assert.equal(validation.valid, true, validation.errors.join('; '));

    const stl = await exportSTL(job, {
      exportQuality: 'standard',
      chordErrorMm: 1,
    });
    assert.ok(stl.bytes.length > 84);
  });

  it('builds Sandrik elements only on upper horizontal run with 90-degree horizontal returns flush to path plane', async () => {
    const profile = buildCasingProfile();

    // Top two elements marked as Sandrik (o1 + o2), bottom (o3 + o4) sweep the full U-path
    const uSandrik = buildOpeningMesh(profile, {
      pathKind: 'u_vertical',
      widthMm: 800,
      heightMm: 2100,
      sandrikElementIds: ['o1', 'o2'],
      offsetZMm: 0,
      lodLevel: 'mid',
    });
    assertWatertight(uSandrik, 'sandrik_u_vertical');
    assert.ok(
      uSandrik.meta.semanticRanges?.some((r) => r.semanticType === 'horizontal_cornice'),
      'expected horizontal_cornice semantic range for Sandrik'
    );
    assert.ok(
      uSandrik.meta.semanticRanges?.some((r) => r.semanticType === 'window_frame'),
      'expected window_frame semantic range for non-Sandrik jambs'
    );
    // Return wings terminate strictly at the path plane Z = 0
    assert.ok(
      Math.abs(uSandrik.meta.boundingBox.min.z) < 1e-3,
      `expected Sandrik return to end flush at Z=0, got minZ=${uSandrik.meta.boundingBox.min.z}`
    );

    // Check that all horizontal_cornice triangles stay at top horizontal run (none in lower jambs)
    const corniceRanges = (uSandrik.meta.semanticRanges ?? []).filter(
      (r) => r.semanticType === 'horizontal_cornice'
    );
    let corniceMinY = Infinity;
    let corniceMaxZ = -Infinity;
    for (const r of corniceRanges) {
      for (let i = r.startIndex; i < r.startIndex + r.count; i++) {
        const vi = uSandrik.indices[i];
        const y = uSandrik.positions[vi * 3 + 1];
        const z = uSandrik.positions[vi * 3 + 2];
        if (y < corniceMinY) corniceMinY = y;
        if (z > corniceMaxZ) corniceMaxZ = z;
      }
    }
    assert.ok(corniceMinY >= 2100 - 1, `expected Sandrik only on top run y>=2100, got ${corniceMinY}`);
    assert.ok(corniceMaxZ > 10, `expected Sandrik 3D projection in +Z, got ${corniceMaxZ}`);

    // Respects non-zero offsetZMm: jambs shift to Z = 30 while Sandrik returns back to path plane Z = 0
    const uSandrikOffsetZ = buildOpeningMesh(profile, {
      pathKind: 'u_vertical',
      widthMm: 800,
      heightMm: 2100,
      sandrikElementIds: ['o1', 'o2'],
      offsetZMm: 30,
      lodLevel: 'mid',
    });
    assertWatertight(uSandrikOffsetZ, 'sandrik_offsetZ_30');
    assert.ok(
      Math.abs(uSandrikOffsetZ.meta.boundingBox.min.z) < 1e-3,
      `expected Sandrik return to reach path plane Z=0, got minZ=${uSandrikOffsetZ.meta.boundingBox.min.z}`
    );
    let jambMinZ = Infinity;
    for (const r of (uSandrikOffsetZ.meta.semanticRanges ?? []).filter(
      (s) => s.semanticType === 'window_frame'
    )) {
      for (let i = r.startIndex; i < r.startIndex + r.count; i++) {
        const vi = uSandrikOffsetZ.indices[i];
        const z = uSandrikOffsetZ.positions[vi * 3 + 2];
        if (z < jambMinZ) jambMinZ = z;
      }
    }
    assert.ok(
      Math.abs(jambMinZ - 30) < 1e-3,
      `expected jambs to shift to minZ=30, got ${jambMinZ}`
    );

    // closed_rect must NOT emit Sandrik on the bottom sill (y <= 0)
    const rectSandrik = buildOpeningMesh(profile, {
      pathKind: 'closed_rect',
      widthMm: 900,
      heightMm: 1500,
      sandrikElementIds: ['o1', 'o2'],
      lodLevel: 'mid',
    });
    assertWatertight(rectSandrik, 'sandrik_closed_rect');
    for (const r of (rectSandrik.meta.semanticRanges ?? []).filter(
      (s) => s.semanticType === 'horizontal_cornice'
    )) {
      for (let i = r.startIndex; i < r.startIndex + r.count; i++) {
        const vi = rectSandrik.indices[i];
        const y = rectSandrik.positions[vi * 3 + 1];
        assert.ok(y >= 1500 - 1, `closed_rect bottom sill should not contain Sandrik (y=${y})`);
      }
    }

    // All elements marked Sandrik (no jambs)
    const allSandrik = buildOpeningMesh(profile, {
      pathKind: 'u_vertical',
      widthMm: 900,
      heightMm: 1500,
      sandrikElementIds: ['o1', 'o2', 'o3', 'o4'],
      lodLevel: 'mid',
    });
    assertWatertight(allSandrik, 'sandrik_all_elements');
    assert.ok(allSandrik.meta.boundingBox.min.y >= 1500 - 1);

    // Middle element marked Sandrik
    const midSandrik = buildOpeningMesh(profile, {
      pathKind: 'u_vertical',
      widthMm: 900,
      heightMm: 1500,
      sandrikElementIds: ['o2'],
      lodLevel: 'mid',
    });
    assertWatertight(midSandrik, 'sandrik_middle_element');

    // Rotated and mirrored profiles stay watertight with Sandrik
    const rot45Sandrik = buildOpeningMesh(profile, {
      pathKind: 'u_vertical',
      widthMm: 900,
      heightMm: 1500,
      rotationDeg: 45,
      sandrikElementIds: ['o1', 'o2'],
      lodLevel: 'mid',
    });
    assertWatertight(rot45Sandrik, 'sandrik_rot45');

    const rot90Mirrored = buildOpeningMesh(profile, {
      pathKind: 'u_vertical',
      widthMm: 900,
      heightMm: 1500,
      rotationDeg: 90,
      mirrorProfile: true,
      sandrikElementIds: ['o1', 'o2'],
      lodLevel: 'mid',
    });
    assertWatertight(rot90Mirrored, 'sandrik_rot90_mirrored');

    // Arched path has no horizontal segment -> emits warning and remains watertight
    const archSandrik = buildOpeningMesh(profile, {
      pathKind: 'arched',
      widthMm: 1000,
      heightMm: 2000,
      archRiseMm: 500,
      sandrikElementIds: ['o1', 'o2'],
      lodLevel: 'mid',
    });
    assertWatertight(archSandrik, 'sandrik_arched_warning');
    assert.ok(archSandrik.meta.warnings.some((w) => w.includes('Сандрик')));

    // GLB export with Sandrik
    const glbSandrik = await exportGLB(
      {
        operator: 'opening',
        profile,
        params: {
          pathKind: 'u_vertical',
          widthMm: 800,
          heightMm: 2100,
          sandrikElementIds: ['o1', 'o2'],
        },
      },
      {
        exportQuality: 'standard',
        chordErrorMm: 1,
        includeAO: false,
        includeLods: false,
      }
    );
    const val = validateGlbBinary(glbSandrik.bytes);
    assert.equal(val.valid, true, val.errors.join('; '));
  });

  it('shifts both Sandrik edges toward the symmetry axis (red X axis) by the 2D anchor point offset', () => {
    const p4 = buildCasingProfile(4);
    const p8 = buildCasingProfile(8);
    const p15 = buildCasingProfile(15);

    assert.equal(p4.anchorOffsetXMm, 40);
    assert.equal(p8.anchorOffsetXMm, 80);
    assert.equal(p15.anchorOffsetXMm, 150);

    // Mixed mode (o1+o2 Sandrik, o3+o4 jambs): outer Sandrik edges align with jamb outer X despite different startXParts
    for (const [label, prof] of [
      ['startX=4', p4],
      ['startX=8', p8],
      ['startX=15', p15],
    ] as const) {
      const mesh = buildOpeningMesh(prof, {
        pathKind: 'u_vertical',
        widthMm: 800,
        heightMm: 2100,
        sandrikElementIds: ['o1', 'o2'],
        lodLevel: 'mid',
      });
      assertWatertight(mesh, `sandrik_anchor_mixed_${label}`);
      const cornice = getSemanticBoundsX(mesh, 'horizontal_cornice');
      assert.ok(
        Math.abs(cornice.minX + cornice.maxX) < 1e-3,
        `${label}: expected symmetric cornice around X=0, got [${cornice.minX}, ${cornice.maxX}]`
      );
      assert.ok(
        Math.abs(cornice.minX - -430) < 1e-2 && Math.abs(cornice.maxX - 430) < 1e-2,
        `${label}: expected cornice X in [-430, 430], got [${cornice.minX}, ${cornice.maxX}]`
      );
    }

    // All-Sandrik on u_vertical and closed_rect: both edges shift inward by anchorOffsetXMm
    for (const pathKind of ['u_vertical', 'closed_rect'] as const) {
      const allSandrik8 = buildOpeningMesh(p8, {
        pathKind,
        widthMm: 800,
        heightMm: 2100,
        sandrikElementIds: ['o1', 'o2', 'o3', 'o4'],
        lodLevel: 'mid',
      });
      assertWatertight(allSandrik8, `sandrik_all_anchor_${pathKind}`);
      const c8 = getSemanticBoundsX(allSandrik8, 'horizontal_cornice');
      assert.ok(
        Math.abs(c8.minX - -400) < 1e-2 && Math.abs(c8.maxX - 400) < 1e-2,
        `${pathKind} all-Sandrik: expected [-400, 400] after anchor inward shift, got [${c8.minX}, ${c8.maxX}]`
      );
    }

    // Proportional scaling via profileDepthMm scales anchorOffsetXMm cleanly (sx = 40 / 80 = 0.5 -> 40mm shift)
    const scaledDepthMesh = buildOpeningMesh(p8, {
      pathKind: 'u_vertical',
      widthMm: 800,
      heightMm: 2100,
      profileDepthMm: 40,
      sandrikElementIds: ['o1', 'o2'],
      lodLevel: 'mid',
    });
    assertWatertight(scaledDepthMesh, 'sandrik_scaled_depth_40');
    const cScaled = getSemanticBoundsX(scaledDepthMesh, 'horizontal_cornice');
    assert.ok(
      Math.abs(cScaled.minX - -430) < 1e-2 && Math.abs(cScaled.maxX - 430) < 1e-2,
      `scaled depth 40: expected [-430, 430], got [${cScaled.minX}, ${cScaled.maxX}]`
    );

    // Default Tuscan pedestal preset (startXParts = 20.5 -> 205mm anchor offset)
    const tuscanProfile = compileElementsToProfile2D(
      DEFAULT_PARTS_DATASET,
      PRESET_TUSCAN_PEDESTAL.elements,
      {
        name: PRESET_TUSCAN_PEDESTAL.name,
        partMm: 10,
        moduleParts: 12,
        startXParts: PRESET_TUSCAN_PEDESTAL.startXParts,
        close: PRESET_TUSCAN_PEDESTAL.close,
      }
    );
    assert.equal(tuscanProfile.anchorOffsetXMm, 205);
    const tuscanMesh = buildOpeningMesh(tuscanProfile, {
      pathKind: 'u_vertical',
      widthMm: 1000,
      heightMm: 2200,
      sandrikElementIds: ['el-1', 'el-2', 'el-3'],
      lodLevel: 'mid',
    });
    assertWatertight(tuscanMesh, 'sandrik_tuscan_preset');
    const tuscanCornice = getSemanticBoundsX(tuscanMesh, 'horizontal_cornice');
    const tuscanJamb = getSemanticBoundsX(tuscanMesh, 'window_frame');
    assert.ok(
      Math.abs(tuscanCornice.minX - tuscanJamb.minX) < 1 &&
        Math.abs(tuscanCornice.maxX - tuscanJamb.maxX) < 1,
      `Tuscan Sandrik edges [${tuscanCornice.minX}, ${tuscanCornice.maxX}] should align with jambs [${tuscanJamb.minX}, ${tuscanJamb.maxX}]`
    );

    // Narrow opening clamps anchor shift safely without inverting triangles
    const narrowMesh = buildOpeningMesh(tuscanProfile, {
      pathKind: 'u_vertical',
      widthMm: 120,
      heightMm: 500,
      sandrikElementIds: ['el-1', 'el-2', 'el-3'],
      lodLevel: 'mid',
    });
    assertWatertight(narrowMesh, 'sandrik_narrow_clamped');
  });

  it('builds Подоконник (window_sill) on bottom horizontal run with 90-degree returns, edge overhang, and anchor shift', async () => {
    const profile = buildCasingProfile(8);

    // 1. Default U-vertical path builds Подоконник along bottom between jamb bases with overhang=0 vs overhang=75
    const sill0 = buildOpeningMesh(profile, {
      pathKind: 'u_vertical',
      widthMm: 800,
      heightMm: 2100,
      sillElementIds: ['o3', 'o4'],
      sillOverhangMm: 0,
      lodLevel: 'mid',
    });
    assertWatertight(sill0, 'sill_u_vertical_0');
    const sill0Bounds = getSemanticBoundsX(sill0, 'window_sill');
    const jamb0Bounds = getSemanticBoundsX(sill0, 'window_frame');
    assert.ok(sill0Bounds.maxY <= 1e-2, `Sill should stay at bottom y<=0, got maxY=${sill0Bounds.maxY}`);
    assert.ok(sill0Bounds.minY < -10, `Sill should extend outward in -Y, got minY=${sill0Bounds.minY}`);
    // Preserve upright vertical order: o3 (higher in 2D drawing) must sit strictly higher in 3D Y than o4 (lower in 2D)
    const o3SillY = getElementBoundsY(sill0, 'o3');
    const o4SillY = getElementBoundsY(sill0, 'o4');
    assert.ok(
      o3SillY.minY >= o4SillY.maxY - 1e-2 && o3SillY.maxY > o4SillY.maxY,
      `Expected o3 [${o3SillY.minY}, ${o3SillY.maxY}] to be above o4 [${o4SillY.minY}, ${o4SillY.maxY}]`
    );
    assert.ok(
      Math.abs(sill0Bounds.minX + sill0Bounds.maxX) < 1e-3,
      `Expected symmetric sill around X=0, got [${sill0Bounds.minX}, ${sill0Bounds.maxX}]`
    );

    const sill75 = buildOpeningMesh(profile, {
      pathKind: 'u_vertical',
      widthMm: 800,
      heightMm: 2100,
      sillElementIds: ['o3', 'o4'],
      sillOverhangMm: 75,
      lodLevel: 'mid',
    });
    assertWatertight(sill75, 'sill_u_vertical_75');
    const sill75Bounds = getSemanticBoundsX(sill75, 'window_sill');
    assert.ok(
      Math.abs(sill75Bounds.minX - (sill0Bounds.minX - 75)) < 1e-2 &&
        Math.abs(sill75Bounds.maxX - (sill0Bounds.maxX + 75)) < 1e-2,
      `Expected 75mm side overhang on both edges: [${sill75Bounds.minX}, ${sill75Bounds.maxX}] vs [${sill0Bounds.minX - 75}, ${sill0Bounds.maxX + 75}]`
    );

    const sill75OffsetZ = buildOpeningMesh(profile, {
      pathKind: 'u_vertical',
      widthMm: 800,
      heightMm: 2100,
      sillElementIds: ['o3', 'o4'],
      sillOverhangMm: 75,
      offsetZMm: 30,
      lodLevel: 'mid',
    });
    assertWatertight(sill75OffsetZ, 'sill_u_vertical_75_offsetZ');
    // 90° return wings still terminate flush at wall plane Z=0 even when offsetZMm=30
    assert.ok(
      Math.abs(sill75OffsetZ.meta.boundingBox.min.z) < 1e-3,
      `Expected sill return flush at Z=0, got ${sill75OffsetZ.meta.boundingBox.min.z}`
    );
    assert.ok(jamb0Bounds.maxY >= 2100);

    // 2. Simultaneous top Sandrik + middle jambs + bottom Подоконник on closed_rect
    const combinedClosed = buildOpeningMesh(profile, {
      pathKind: 'closed_rect',
      widthMm: 900,
      heightMm: 1500,
      sandrikElementIds: ['o1'],
      sillElementIds: ['o4'],
      sillOverhangMm: 60,
      lodLevel: 'mid',
    });
    assertWatertight(combinedClosed, 'sandrik_and_sill_closed_rect');
    const cTop = getSemanticBoundsX(combinedClosed, 'horizontal_cornice');
    const cBottom = getSemanticBoundsX(combinedClosed, 'window_sill');
    assert.ok(cTop.minY >= 1500 - 1, `Sandrik should stay on top, minY=${cTop.minY}`);
    assert.ok(cBottom.maxY <= 1e-2, `Sill should stay on bottom, maxY=${cBottom.maxY}`);

    // 3. Default Tuscan pedestal preset: top Sandrik + shaft jambs + bottom Подоконник with 80mm overhang
    const tuscanProfile = compileElementsToProfile2D(
      DEFAULT_PARTS_DATASET,
      PRESET_TUSCAN_PEDESTAL.elements,
      {
        name: PRESET_TUSCAN_PEDESTAL.name,
        partMm: 10,
        moduleParts: 12,
        startXParts: PRESET_TUSCAN_PEDESTAL.startXParts,
        close: PRESET_TUSCAN_PEDESTAL.close,
      }
    );
    const tuscanCombined = buildOpeningMesh(tuscanProfile, {
      pathKind: 'u_vertical',
      widthMm: 1000,
      heightMm: 2200,
      sandrikElementIds: ['el-1', 'el-2', 'el-3'],
      sillElementIds: ['el-6', 'el-7', 'el-8', 'el-9'],
      sillOverhangMm: 80,
      lodLevel: 'mid',
    });
    assertWatertight(tuscanCombined, 'tuscan_sandrik_jamb_sill');
    const tSill = getSemanticBoundsX(tuscanCombined, 'window_sill');
    const tJamb = getSemanticBoundsX(tuscanCombined, 'window_frame');
    assert.ok(
      Math.abs(tSill.minX - (tJamb.minX - 80)) < 1 &&
        Math.abs(tSill.maxX - (tJamb.maxX + 80)) < 1,
      `Expected Tuscan sill [${tSill.minX}, ${tSill.maxX}] to overhang jambs [${tJamb.minX}, ${tJamb.maxX}] by 80mm`
    );
    const el6Y = getElementBoundsY(tuscanCombined, 'el-6');
    const el9Y = getElementBoundsY(tuscanCombined, 'el-9');
    assert.ok(
      el6Y.minY >= el9Y.maxY - 1e-2 && el6Y.maxY > el9Y.maxY,
      `Expected el-6 [${el6Y.minY}, ${el6Y.maxY}] to stay above el-9 [${el9Y.minY}, ${el9Y.maxY}]`
    );

    // 4. Arched path with bottom Подоконник stays watertight
    const archedSill = buildOpeningMesh(profile, {
      pathKind: 'arched',
      widthMm: 1000,
      heightMm: 2000,
      archRiseMm: 500,
      sillElementIds: ['o4'],
      sillOverhangMm: 50,
      lodLevel: 'mid',
    });
    assertWatertight(archedSill, 'arched_with_sill');

    // 5. GLB export with Sandrik + Подоконник
    const glb = await exportGLB(
      {
        operator: 'opening',
        profile: tuscanProfile,
        params: {
          pathKind: 'u_vertical',
          widthMm: 1000,
          heightMm: 2200,
          sandrikElementIds: ['el-1', 'el-2', 'el-3'],
          sillElementIds: ['el-6', 'el-7', 'el-8', 'el-9'],
          sillOverhangMm: 80,
        },
      },
      {
        exportQuality: 'standard',
        chordErrorMm: 1,
        includeAO: false,
        includeLods: false,
      }
    );
    const val = validateGlbBinary(glb.bytes);
    assert.equal(val.valid, true, val.errors.join('; '));

    // 6. Vertical offset sillOffsetYMm shifts ALL sill elements uniformly along Y (both up & down)
    const tuscanSillBase = buildOpeningMesh(tuscanProfile, {
      pathKind: 'u_vertical',
      widthMm: 1000,
      heightMm: 2200,
      sillElementIds: ['el-6', 'el-7', 'el-8', 'el-9'],
      sillOverhangMm: 80,
      sillOffsetYMm: 0,
      lodLevel: 'mid',
    });
    const tuscanSillUp = buildOpeningMesh(tuscanProfile, {
      pathKind: 'u_vertical',
      widthMm: 1000,
      heightMm: 2200,
      sillElementIds: ['el-6', 'el-7', 'el-8', 'el-9'],
      sillOverhangMm: 80,
      sillOffsetYMm: 35,
      lodLevel: 'mid',
    });
    const tuscanSillDown = buildOpeningMesh(tuscanProfile, {
      pathKind: 'u_vertical',
      widthMm: 1000,
      heightMm: 2200,
      sillElementIds: ['el-6', 'el-7', 'el-8', 'el-9'],
      sillOverhangMm: 80,
      sillOffsetYMm: -45,
      lodLevel: 'mid',
    });
    assertWatertight(tuscanSillUp, 'tuscan_sill_offset_y_up_35');
    assertWatertight(tuscanSillDown, 'tuscan_sill_offset_y_down_45');

    for (const elId of ['el-6', 'el-7', 'el-9'] as const) {
      const baseB = getElementBoundsY(tuscanSillBase, elId);
      const upB = getElementBoundsY(tuscanSillUp, elId);
      const downB = getElementBoundsY(tuscanSillDown, elId);
      assert.ok(
        Math.abs(upB.minY - (baseB.minY + 35)) < 1e-2 &&
          Math.abs(upB.maxY - (baseB.maxY + 35)) < 1e-2,
        `Expected ${elId} shifted up by +35mm: got [${upB.minY}, ${upB.maxY}] vs [${baseB.minY + 35}, ${baseB.maxY + 35}]`
      );
      assert.ok(
        Math.abs(downB.minY - (baseB.minY - 45)) < 1e-2 &&
          Math.abs(downB.maxY - (baseB.maxY - 45)) < 1e-2,
        `Expected ${elId} shifted down by -45mm: got [${downB.minY}, ${downB.maxY}] vs [${baseB.minY - 45}, ${baseB.maxY - 45}]`
      );
    }
  });

  it('aligns opening and sweep path lines strictly to the 2D profile anchor point when alignPathToAnchor is enabled', () => {
    const anchoredProfile = compileElementsToProfile2D(
      DEFAULT_PARTS_DATASET,
      [
        { id: 'o1', name: 'polochka', args: { length: ['part', '*', 1] } },
        { id: 'o2', name: 'gusek', args: { width: ['part', '*', 2], height: ['part', '*', 2] } },
        { id: 'o3', name: 'val', args: { height: ['part', '*', 1] } },
        { id: 'o4', name: 'polochka', args: { length: ['part', '*', 2] } },
      ],
      {
        partMm: 10,
        moduleParts: 12,
        startXParts: 8,
        close: true,
        anchor: { elementId: 'o2', edge: 'end' },
        name: 'Профиль с произвольной точкой привязки',
      }
    );
    assert.ok(anchoredProfile.anchorPointMm);

    const hasVertexNear = (mesh: TessellationResult, target: { x: number; y: number; z: number }) => {
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const d = Math.hypot(
          mesh.positions[i] - target.x,
          mesh.positions[i + 1] - target.y,
          mesh.positions[i + 2] - target.z
        );
        if (d < 1e-2) return true;
      }
      return false;
    };

    for (const cfg of [
      {
        label: 'u_vertical_default',
        pathKind: 'u_vertical' as const,
        rotationDeg: 0,
        mirrorProfile: false,
        profileDepthMm: null,
        profileWidthMm: null,
      },
      {
        label: 'closed_rect_rot35_mirrored_scaled',
        pathKind: 'closed_rect' as const,
        rotationDeg: 35,
        mirrorProfile: true,
        profileDepthMm: 60,
        profileWidthMm: 140,
      },
    ]) {
      const openingParams: OpeningParams = {
        pathKind: cfg.pathKind,
        widthMm: 800,
        heightMm: 1800,
        rotationDeg: cfg.rotationDeg,
        mirrorProfile: cfg.mirrorProfile,
        profileDepthMm: cfg.profileDepthMm,
        profileWidthMm: cfg.profileWidthMm,
        alignPathToAnchor: true,
        offsetOutwardMm: 0,
        offsetZMm: 0,
        lodLevel: 'mid',
      };

      const overlay = getOpeningOverlayData(anchoredProfile, openingParams, 'mid');
      assert.ok(overlay.startFrame);
      assert.ok(overlay.scaledProfile.anchorPointMm);
      const lx =
        overlay.scaledProfile.anchorPointMm.x -
        overlay.scaledProfile.bounds.minX;
      const ly =
        overlay.scaledProfile.anchorPointMm.y -
        overlay.scaledProfile.bounds.minY;
      const sf = overlay.startFrame;
      const mappedAnchor = {
        x: sf.origin.x + sf.right.x * lx + sf.up.x * ly,
        y: sf.origin.y + sf.right.y * lx + sf.up.y * ly,
        z: sf.origin.z + sf.right.z * lx + sf.up.z * ly,
      };
      assert.ok(
        Math.hypot(
          mappedAnchor.x - overlay.path[0].x,
          mappedAnchor.y - overlay.path[0].y,
          mappedAnchor.z - overlay.path[0].z
        ) < 1e-3,
        `${cfg.label}: mapped anchor ${JSON.stringify(mappedAnchor)} must coincide with path[0] ${JSON.stringify(overlay.path[0])}`
      );

      const mesh = buildOpeningMesh(anchoredProfile, openingParams);
      assertWatertight(mesh, `align_anchor_${cfg.label}`);
      for (const pathCorner of overlay.path) {
        assert.ok(
          hasVertexNear(mesh, pathCorner),
          `${cfg.label}: expected mesh vertex coinciding with path corner ${JSON.stringify(pathCorner)}`
        );
      }
    }

    // Also watertight when Sandrik & Подоконник are active together with alignPathToAnchor
    const combinedAligned = buildOpeningMesh(anchoredProfile, {
      pathKind: 'u_vertical',
      widthMm: 800,
      heightMm: 1800,
      alignPathToAnchor: true,
      sandrikElementIds: ['o1', 'o2'],
      sillElementIds: ['o4'],
      sillOverhangMm: 60,
      lodLevel: 'mid',
    });
    assertWatertight(combinedAligned, 'align_anchor_sandrik_sill');
    const alignedSillBounds = getSemanticBoundsX(combinedAligned, 'window_sill');
    assert.ok(
      alignedSillBounds.maxY <= 1e-2,
      `Expected aligned sill maxY <= 0 (not above bottom path), got ${alignedSillBounds.maxY}`
    );

    // Default Tuscan pedestal with alignPathToAnchor: top anchor must NOT push sill above bottom path (y=0)
    const tuscanAnchoredProfile = compileElementsToProfile2D(
      DEFAULT_PARTS_DATASET,
      PRESET_TUSCAN_PEDESTAL.elements,
      {
        name: PRESET_TUSCAN_PEDESTAL.name,
        partMm: 10,
        moduleParts: 12,
        startXParts: PRESET_TUSCAN_PEDESTAL.startXParts,
        close: PRESET_TUSCAN_PEDESTAL.close,
        anchor: { elementId: 'el-1', edge: 'start' },
      }
    );
    const tuscanAlignedSill = buildOpeningMesh(tuscanAnchoredProfile, {
      pathKind: 'u_vertical',
      widthMm: 1000,
      heightMm: 2200,
      alignPathToAnchor: true,
      sandrikElementIds: ['el-1', 'el-2', 'el-3'],
      sillElementIds: ['el-6', 'el-7', 'el-8', 'el-9'],
      sillOverhangMm: 80,
      lodLevel: 'mid',
    });
    assertWatertight(tuscanAlignedSill, 'tuscan_align_anchor_sill');
    const tuscanAlignedSillBounds = getSemanticBoundsX(
      tuscanAlignedSill,
      'window_sill'
    );
    assert.ok(
      tuscanAlignedSillBounds.maxY <= 1e-2,
      `Expected Tuscan aligned sill maxY <= 0, got ${tuscanAlignedSillBounds.maxY}`
    );
    const tuscanEl6 = getElementBoundsY(tuscanAlignedSill, 'el-6');
    const tuscanEl9 = getElementBoundsY(tuscanAlignedSill, 'el-9');
    assert.ok(
      tuscanEl6.minY >= tuscanEl9.maxY - 1e-2 && tuscanEl6.maxY > tuscanEl9.maxY,
      `Expected upright order el-6 [${tuscanEl6.minY}, ${tuscanEl6.maxY}] above el-9 [${tuscanEl9.minY}, ${tuscanEl9.maxY}]`
    );

    // Sweep operator with alignPathToAnchor places 2D anchor point right on sweep path line (0,0,0) -> (0,0,300)
    const sweepAligned = sweepProfile(anchoredProfile, {
      path: { kind: 'line', length_mm: 300 },
      orient: 'tangent',
      alignPathToAnchor: true,
      lodLevel: 'mid',
    });
    assertWatertight(sweepAligned, 'sweep_align_anchor');
    assert.ok(
      hasVertexNear(sweepAligned, { x: 0, y: 0, z: 0 }),
      'Expected sweep start cap vertex at path origin (0,0,0) matching 2D anchor point'
    );
    assert.ok(
      hasVertexNear(sweepAligned, { x: 0, y: 0, z: 300 }),
      'Expected sweep end cap vertex at path end (0,0,300) matching 2D anchor point'
    );
  });

  it('omits excessive interior curve outline stripes on curved Сандрик and Подоконник', () => {
    // High-LOD curved profile (gusek + val) with straight jamb (polochka)
    const curvedProfile = compileElementsToProfile2D(
      DEFAULT_PARTS_DATASET,
      [
        { id: 'c1', name: 'gusek', args: { width: ['part', '*', 3], height: ['part', '*', 3] } },
        { id: 'c2', name: 'polochka', args: { length: ['part', '*', 2] } },
        { id: 'c3', name: 'val', args: { height: ['part', '*', 1.5] } },
      ],
      {
        partMm: 10,
        moduleParts: 12,
        startXParts: 6,
        close: true,
        name: 'Криволинейный профиль',
      }
    );
    const mesh = buildOpeningMesh(curvedProfile, {
      pathKind: 'u_vertical',
      widthMm: 900,
      heightMm: 2000,
      sandrikElementIds: ['c1'],
      sillElementIds: ['c3'],
      sillOverhangMm: 60,
      lodLevel: 'near',
    });
    assertWatertight(mesh, 'curved_sandrik_sill_clean_outlines');

    // Count distinct Y coordinates that have long horizontal front-beam outline edges (dX > 300mm)
    // A gusek + closing has 3 crease Y levels (top, bottom, back); a val + closing has 2 crease Y levels.
    // Interior tessellation slices (10+ samples per curve) must NOT emit horizontal B->C stripes.
    const edgePos = mesh.edgePositions;
    assert.ok(edgePos && edgePos.length > 0);
    const horizFrontYs = new Set<number>();
    for (let i = 0; i + 5 < edgePos.length; i += 6) {
      const x1 = edgePos[i];
      const y1 = edgePos[i + 1];
      const z1 = edgePos[i + 2];
      const x2 = edgePos[i + 3];
      const y2 = edgePos[i + 4];
      const z2 = edgePos[i + 5];
      if (
        Math.abs(y1 - y2) < 1e-2 &&
        Math.abs(z1 - z2) < 1e-2 &&
        Math.abs(x2 - x1) > 300
      ) {
        horizFrontYs.add(Math.round(y1 * 10) / 10);
      }
    }
    // c1 top/bottom (~2060, ~2030) + c2 top/bottom if any + c3 top/bottom (~0, ~-30) -> at most 6 distinct horizontal front edges total
    assert.ok(
      horizFrontYs.size <= 6,
      `Expected only main crease horizontal edges on curved Sandrik & Sill, got ${horizFrontYs.size}: ${JSON.stringify([...horizFrontYs])}`
    );
  });
});
