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
  type OpeningParams,
  type TessellationResult,
} from '../lib/three-d/tessellate';
import { exportGLB, exportSTL, validateGlbBinary } from '../lib/three-d/exporters';
import type { TessellateJobPayload } from '../lib/three-d/worker-client';

function buildCasingProfile() {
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
      startXParts: 8,
      close: true,
      name: 'Наличник классический',
    }
  );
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
});
