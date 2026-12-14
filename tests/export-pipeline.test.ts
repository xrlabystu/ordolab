import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PARTS_DATASET } from '../lib/parts-library';
import { PRESET_TUSCAN_PEDESTAL } from '../components/CadSessionProvider';
import { compileElementsToProfile2D } from '../lib/three-d/profile';
import {
  AutoLodMonitor,
  createExportTessellationParams,
} from '../lib/three-d/lod';
import {
  DEFAULT_EXPORT_TEXEL_DENSITY,
  UV_REFERENCE_TEXTURE_SIZE_PX,
  getUvScalePerMm,
} from '../lib/three-d/tessellate';
import {
  estimateExportStats,
  exportGLB,
  exportSTL,
  validateGlbBinary,
} from '../lib/three-d/exporters';
import type { TessellateJobPayload } from '../lib/three-d/worker-client';

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function parseGlbChunks(bytes: Uint8Array): {
  gltf: Record<string, unknown>;
  bin: Uint8Array;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLen = view.getUint32(12, true);
  const jsonStr = new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen));
  const gltf = JSON.parse(jsonStr) as Record<string, unknown>;
  const binStart = 20 + jsonLen;
  const binLen = view.getUint32(binStart, true);
  const bin = bytes.subarray(binStart + 8, binStart + 8 + binLen);
  return { gltf, bin };
}

function readAccessorFloat32(
  gltf: Record<string, unknown>,
  bin: Uint8Array,
  accIndex: number,
  components: number
): Float32Array {
  const accessors = gltf.accessors as Array<Record<string, unknown>>;
  const bufferViews = gltf.bufferViews as Array<Record<string, unknown>>;
  const acc = accessors[accIndex];
  const bv = bufferViews[Number(acc.bufferView)];
  const byteOffset = Number(bv.byteOffset ?? 0) + Number(acc.byteOffset ?? 0);
  const count = Number(acc.count);
  const out = new Float32Array(count * components);
  const view = new DataView(bin.buffer, bin.byteOffset + byteOffset, count * components * 4);
  for (let i = 0; i < count * components; i++) {
    out[i] = view.getFloat32(i * 4, true);
  }
  return out;
}

function readAccessorIndices(
  gltf: Record<string, unknown>,
  bin: Uint8Array,
  accIndex: number
): Uint32Array {
  const accessors = gltf.accessors as Array<Record<string, unknown>>;
  const bufferViews = gltf.bufferViews as Array<Record<string, unknown>>;
  const acc = accessors[accIndex];
  const bv = bufferViews[Number(acc.bufferView)];
  const byteOffset = Number(bv.byteOffset ?? 0) + Number(acc.byteOffset ?? 0);
  const count = Number(acc.count);
  const compType = Number(acc.componentType);
  const out = new Uint32Array(count);
  if (compType === 5123) {
    const view = new DataView(bin.buffer, bin.byteOffset + byteOffset, count * 2);
    for (let i = 0; i < count; i++) out[i] = view.getUint16(i * 2, true);
  } else {
    const view = new DataView(bin.buffer, bin.byteOffset + byteOffset, count * 4);
    for (let i = 0; i < count; i++) out[i] = view.getUint32(i * 4, true);
  }
  return out;
}

function countBoundaryEdges(positions: Float32Array, indices: Uint32Array): number {
  const counts = new Map<string, number>();
  const keyOf = (vi: number) => {
    const x = Math.round(positions[vi * 3] * 100);
    const y = Math.round(positions[vi * 3 + 1] * 100);
    const z = Math.round(positions[vi * 3 + 2] * 100);
    return `${x},${y},${z}`;
  };
  const addEdge = (a: number, b: number) => {
    const ka = keyOf(a);
    const kb = keyOf(b);
    if (ka === kb) return;
    const ek = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    counts.set(ek, (counts.get(ek) ?? 0) + 1);
  };
  for (let i = 0; i + 2 < indices.length; i += 3) {
    addEdge(indices[i], indices[i + 1]);
    addEdge(indices[i + 1], indices[i + 2]);
    addEdge(indices[i + 2], indices[i]);
  }
  let boundary = 0;
  for (const c of counts.values()) {
    if (c === 1) boundary++;
  }
  return boundary;
}

function countDegenerateTriangles(
  positions: Float32Array,
  indices: Uint32Array
): number {
  let degen = 0;
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    const ux = positions[b * 3] - positions[a * 3];
    const uy = positions[b * 3 + 1] - positions[a * 3 + 1];
    const uz = positions[b * 3 + 2] - positions[a * 3 + 2];
    const vx = positions[c * 3] - positions[a * 3];
    const vy = positions[c * 3 + 1] - positions[a * 3 + 1];
    const vz = positions[c * 3 + 2] - positions[a * 3 + 2];
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    if (0.5 * Math.hypot(cx, cy, cz) < 1e-8) degen++;
  }
  return degen;
}

function buildCurvedCorniceProfile() {
  const p = compileElementsToProfile2D(
    DEFAULT_PARTS_DATASET,
    PRESET_TUSCAN_PEDESTAL.elements,
    {
      id: 'tuscan-pedestal-test',
      name: PRESET_TUSCAN_PEDESTAL.name,
      partMm: 10,
      moduleParts: 12,
      startXParts: PRESET_TUSCAN_PEDESTAL.startXParts,
      close: true,
    }
  );
  assert.equal(p.validation.isValid, true);
  return p;
}

function buildPedimentProfile() {
  const p = compileElementsToProfile2D(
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
      id: 'classical-cornice-test',
      name: 'Корниз классический',
      partMm: 15,
      moduleParts: 12,
      startXParts: 18,
      close: true,
    }
  );
  assert.equal(p.validation.isValid, true);
  return p;
}

describe('Deterministic 3D Export Quality Pipeline (GLB / STL / UV / TANGENT / MSFT_lod)', () => {
  it('produces byte-for-byte identical GLB & STL outputs across repeated runs and Viewer LOD changes', async () => {
    const profile = buildCurvedCorniceProfile();
    const monitor = new AutoLodMonitor(45, 2000);
    // Prime monitor without low FPS so we can verify export never interacts with it
    monitor.evaluate(60, 1000);

    const jobs: TessellateJobPayload[] = [
      {
        operator: 'extrude',
        profile,
        params: { depth_mm: 240, direction: 'both' },
      },
      {
        operator: 'revolve',
        profile,
        params: {
          angleDeg: 360,
          closed: true,
          axisOrigin: { x: 0, y: 0, z: 0 },
          axisDirection: { x: 0, y: 1, z: 0 },
        },
      },
      {
        operator: 'sweep',
        profile,
        params: {
          path: { kind: 'arc', length_mm: 200, radius_mm: 240, angleDeg: 90 },
          orient: 'tangent',
        },
      },
      {
        operator: 'pediment',
        profile,
        params: {
          pedimentWidth: 1600,
          pedimentAngle: 22.5,
          moldingMode: 'denticular',
          jointMode: 'mitre',
          returnDepthMm: 220,
        },
      },
    ];

    for (const cleanJob of jobs) {
      // Run 1 & Run 2 with identical export parameters
      const glbA = await exportGLB(cleanJob, {
        exportQuality: 'high',
        chordErrorMm: 0.5,
        texelDensityPxPerMeter: 2048,
      });
      const glbB = await exportGLB(cleanJob, {
        exportQuality: 'high',
        chordErrorMm: 0.5,
        texelDensityPxPerMeter: 2048,
      });
      assert.equal(sha256(glbA.bytes), sha256(glbB.bytes));

      // Run 3 with Viewer LOD contaminants injected into job.params
      const contaminatedJob = {
        ...cleanJob,
        params: {
          ...(cleanJob.params as unknown as Record<string, unknown>),
          lodLevel: 'far',
          pxPerMm: 0.05,
          mobileMode: true,
          economyMode: true,
          targetSegmentPxOverride: 80,
        },
      } as unknown as TessellateJobPayload;

      const glbContaminated = await exportGLB(contaminatedJob, {
        exportQuality: 'high',
        chordErrorMm: 0.5,
        texelDensityPxPerMeter: 2048,
      });
      assert.equal(sha256(glbA.bytes), sha256(glbContaminated.bytes));

      const stlA = await exportSTL(cleanJob, {
        exportQuality: 'high',
        chordErrorMm: 0.5,
      });
      const stlContaminated = await exportSTL(contaminatedJob, {
        exportQuality: 'high',
        chordErrorMm: 0.5,
      });
      assert.equal(sha256(stlA.bytes), sha256(stlContaminated.bytes));
      assert.equal(stlA.byteLength, 84 + stlA.triangleCount * 50);
    }

    // Monitor was untouched
    assert.equal(monitor.evaluate(60, 1500).shouldDowngrade, false);
  });

  it('validates UV continuity, texel density scale, orthonormal TANGENT, and optional AO UV1 across operators', async () => {
    const profile = buildCurvedCorniceProfile();
    const secondProfile = buildPedimentProfile();

    const cases: Array<{ label: string; job: TessellateJobPayload }> = [
      {
        label: 'extrude',
        job: {
          operator: 'extrude',
          profile,
          params: { depth_mm: 240, direction: 'both' },
        },
      },
      {
        label: 'sweep',
        job: {
          operator: 'sweep',
          profile,
          params: {
            path: { kind: 'arc', length_mm: 240, radius_mm: 220, angleDeg: 90 },
            orient: 'tangent',
          },
        },
      },
      {
        label: 'revolve',
        job: {
          operator: 'revolve',
          profile,
          params: {
            angleDeg: 360,
            closed: true,
            axisOrigin: { x: 0, y: 0, z: 0 },
            axisDirection: { x: 0, y: 1, z: 0 },
          },
        },
      },
      {
        label: 'loft',
        job: {
          operator: 'loft',
          profiles: [profile, secondProfile],
          params: { span_mm: 300, closed: false, smooth: true, axis: 'z' },
        },
      },
      {
        label: 'pediment',
        job: {
          operator: 'pediment',
          profile,
          params: {
            pedimentWidth: 1600,
            pedimentAngle: 22.5,
            moldingMode: 'denticular',
            jointMode: 'mitre',
            returnDepthMm: 200,
          },
        },
      },
    ];

    for (const tc of cases) {
      const glb2048 = await exportGLB(tc.job, {
        exportQuality: 'high',
        chordErrorMm: 0.5,
        texelDensityPxPerMeter: 2048,
        includeAO: true,
      });

      const report = validateGlbBinary(glb2048.bytes);
      assert.equal(
        report.valid,
        true,
        `${tc.label} GLB validation failed: ${report.errors.join('; ')}`
      );
      assert.ok(report.triangleCount > 0, `${tc.label} has 0 triangles`);

      const { gltf, bin } = parseGlbChunks(glb2048.bytes);
      const meshes = gltf.meshes as Array<{
        primitives: Array<{
          attributes: Record<string, number>;
          indices: number;
          extras: Record<string, unknown>;
        }>;
      }>;
      const prims = meshes[0].primitives;
      assert.ok(prims.length >= 1);

      let prevMaxU = -Infinity;
      const uv1Boxes: Array<{ minU: number; maxU: number; minV: number; maxV: number }> = [];

      for (const prim of prims) {
        assert.equal(typeof prim.attributes.TEXCOORD_0, 'number');
        assert.equal(typeof prim.attributes.TEXCOORD_1, 'number');
        assert.equal(typeof prim.attributes.TANGENT, 'number');

        const pos = readAccessorFloat32(gltf, bin, prim.attributes.POSITION, 3);
        const norm = readAccessorFloat32(gltf, bin, prim.attributes.NORMAL, 3);
        const uv0 = readAccessorFloat32(gltf, bin, prim.attributes.TEXCOORD_0, 2);
        const uv1 = readAccessorFloat32(gltf, bin, prim.attributes.TEXCOORD_1, 2);
        const tan = readAccessorFloat32(gltf, bin, prim.attributes.TANGENT, 4);
        const idx = readAccessorIndices(gltf, bin, prim.indices);

        assert.equal(countDegenerateTriangles(pos, idx), 0, `${tc.label} has degenerate tris`);

        const vCount = pos.length / 3;
        let minU = Infinity;
        let maxU = -Infinity;
        let uv1MinU = Infinity;
        let uv1MaxU = -Infinity;
        let uv1MinV = Infinity;
        let uv1MaxV = -Infinity;

        for (let v = 0; v < vCount; v++) {
          const u = uv0[v * 2];
          const w = uv0[v * 2 + 1];
          assert.ok(Number.isFinite(u) && Number.isFinite(w), `${tc.label} non-finite UV0`);
          if (u < minU) minU = u;
          if (u > maxU) maxU = u;

          const u1 = uv1[v * 2];
          const v1 = uv1[v * 2 + 1];
          assert.ok(
            u1 >= -1e-4 && u1 <= 1.0001 && v1 >= -1e-4 && v1 <= 1.0001,
            `${tc.label} UV1 out of [0,1]: (${u1}, ${v1})`
          );
          uv1MinU = Math.min(uv1MinU, u1);
          uv1MaxU = Math.max(uv1MaxU, u1);
          uv1MinV = Math.min(uv1MinV, v1);
          uv1MaxV = Math.max(uv1MaxV, v1);

          const nx = norm[v * 3];
          const ny = norm[v * 3 + 1];
          const nz = norm[v * 3 + 2];
          const nLen = Math.hypot(nx, ny, nz);
          assert.ok(Math.abs(nLen - 1) < 1e-3, `${tc.label} non-unit normal ${nLen}`);

          const tx = tan[v * 4];
          const ty = tan[v * 4 + 1];
          const tz = tan[v * 4 + 2];
          const tw = tan[v * 4 + 3];
          const tLen = Math.hypot(tx, ty, tz);
          assert.ok(Math.abs(tLen - 1) < 1e-3, `${tc.label} non-unit tangent ${tLen}`);
          assert.ok(tw === 1 || tw === -1, `${tc.label} invalid tangent handedness ${tw}`);
          const dot = Math.abs(nx * tx + ny * ty + nz * tz);
          assert.ok(dot < 1e-4, `${tc.label} tangent not orthogonal to normal: dot=${dot}`);
        }

        // Cross-primitive UV0 island separation (zero overlap between semantic primitives)
        assert.ok(
          minU > prevMaxU + 1e-3,
          `${tc.label} semantic primitives overlap in UV0 U: minU=${minU}, prevMaxU=${prevMaxU}`
        );
        prevMaxU = maxU;

        // Cross-primitive UV1 island separation
        for (const box of uv1Boxes) {
          const separated =
            uv1MaxU <= box.minU + 1e-5 ||
            uv1MinU >= box.maxU - 1e-5 ||
            uv1MaxV <= box.minV + 1e-5 ||
            uv1MinV >= box.maxV - 1e-5;
          assert.ok(separated, `${tc.label} UV1 atlas islands overlap`);
        }
        uv1Boxes.push({ minU: uv1MinU, maxU: uv1MaxU, minV: uv1MinV, maxV: uv1MaxV });
      }
    }

    // Check texel density metric accuracy & scaling (extrude along Z = 240mm)
    const extrudeJob: TessellateJobPayload = {
      operator: 'extrude',
      profile,
      params: { depth_mm: 240, direction: 'both' },
    };
    const res1024 = await exportGLB(extrudeJob, {
      exportQuality: 'high',
      texelDensityPxPerMeter: 1024,
    });
    const res4096 = await exportGLB(extrudeJob, {
      exportQuality: 'high',
      texelDensityPxPerMeter: 4096,
    });

    const p1024 = res1024.tessellation;
    const p4096 = res4096.tessellation;
    assert.ok(p1024.uvs && p4096.uvs);

    // Pick a side-strip quad edge along Z (same profile vertex at z=-120 and z=+120 => dPos=240mm)
    let matchedRatio1024 = 0;
    let matchedRatio4096 = 0;
    for (let i = 0; i + 2 < p1024.indices.length; i += 3) {
      const a = p1024.indices[i];
      const b = p1024.indices[i + 1];
      const dz = Math.abs(p1024.positions[a * 3 + 2] - p1024.positions[b * 3 + 2]);
      const dxy = Math.hypot(
        p1024.positions[a * 3] - p1024.positions[b * 3],
        p1024.positions[a * 3 + 1] - p1024.positions[b * 3 + 1]
      );
      if (dz > 200 && dxy < 1e-3) {
        const dv1024 = Math.abs(p1024.uvs[a * 2 + 1] - p1024.uvs[b * 2 + 1]);
        const dv4096 = Math.abs(p4096.uvs[a * 2 + 1] - p4096.uvs[b * 2 + 1]);
        matchedRatio1024 = dv1024 / dz;
        matchedRatio4096 = dv4096 / dz;
        break;
      }
    }
    const expected1024 = getUvScalePerMm({
      exportParams: createExportTessellationParams('high', {
        texelDensityPxPerMeter: 1024,
      }),
    });
    const expected4096 = getUvScalePerMm({
      exportParams: createExportTessellationParams('high', {
        texelDensityPxPerMeter: 4096,
      }),
    });
    assert.ok(
      Math.abs(matchedRatio1024 - expected1024) / expected1024 < 0.05,
      `1024 texel density mismatch: ${matchedRatio1024} vs ${expected1024}`
    );
    assert.ok(
      Math.abs(matchedRatio4096 - expected4096) / expected4096 < 0.05,
      `4096 texel density mismatch: ${matchedRatio4096} vs ${expected4096}`
    );
    assert.ok(Math.abs(matchedRatio4096 / matchedRatio1024 - 4) < 0.01);
  });

  it('maintains watertight manifold geometry and chord error hierarchy across export qualities', async () => {
    const profile = buildCurvedCorniceProfile();

    const closedJobs: TessellateJobPayload[] = [
      {
        operator: 'extrude',
        profile,
        params: { depth_mm: 200, direction: 'both' },
      },
      {
        operator: 'revolve',
        profile,
        params: {
          angleDeg: 360,
          closed: true,
          axisOrigin: { x: 0, y: 0, z: 0 },
          axisDirection: { x: 0, y: 1, z: 0 },
        },
      },
      {
        operator: 'square',
        profile,
        params: {
          axisOrigin: { x: 0, y: 0, z: 0 },
          closed: true,
        },
      },
      {
        operator: 'pediment',
        profile,
        params: {
          pedimentWidth: 1600,
          pedimentAngle: 22.5,
          moldingMode: 'denticular',
          jointMode: 'mitre',
          returnDepthMm: 220,
        },
      },
    ];

    for (const job of closedJobs) {
      const res = await exportGLB(job, { exportQuality: 'high' });
      const bEdges = countBoundaryEdges(
        res.tessellation.positions,
        res.tessellation.indices
      );
      assert.equal(
        bEdges,
        0,
        `Closed operator ${job.operator} produced ${bEdges} boundary edges`
      );
    }

    const revolveJob: TessellateJobPayload = {
      operator: 'revolve',
      profile,
      params: {
        angleDeg: 360,
        closed: true,
        axisOrigin: { x: 0, y: 0, z: 0 },
        axisDirection: { x: 0, y: 1, z: 0 },
      },
    };
    const draft = await exportGLB(revolveJob, { exportQuality: 'draft' });
    const std = await exportGLB(revolveJob, { exportQuality: 'standard' });
    const high = await exportGLB(revolveJob, { exportQuality: 'high' });
    const archival = await exportGLB(revolveJob, { exportQuality: 'archival' });

    assert.ok(draft.triangleCount <= std.triangleCount);
    assert.ok(std.triangleCount <= high.triangleCount);
    assert.ok(high.triangleCount <= archival.triangleCount);
    assert.ok(
      archival.tessellation.meta.maxChordErrorMm <=
        high.tessellation.meta.maxChordErrorMm + 1e-6
    );
  });

  it('embeds semantic primitives, PBR material slots, rich metadata extras, and optional MSFT_lod', async () => {
    const profile = buildPedimentProfile();
    const pedJob: TessellateJobPayload = {
      operator: 'pediment',
      profile,
      params: {
        pedimentWidth: 1800,
        pedimentAngle: 22.5,
        moldingMode: 'denticular',
        jointMode: 'mitre',
        returnDepthMm: 220,
      },
    };

    const single = await exportGLB(pedJob, {
      exportQuality: 'high',
      chordErrorMm: 0.5,
      texelDensityPxPerMeter: DEFAULT_EXPORT_TEXEL_DENSITY,
      includeLods: false,
      metadata: {
        source: {
          presetId: 'tuskanskiy_vignola',
          presetTitle: 'Тосканский (Виньола)',
          unit: 'parts',
          operator: 'pediment',
        },
        moduleScale: 12,
        partScale: 10,
        rakeAngle: 22.5,
        anchorPoint: [200, 0, 0],
      },
    });

    const singleReport = validateGlbBinary(single.bytes);
    assert.equal(singleReport.valid, true);
    assert.equal(singleReport.hasMsftLod, false);

    const { gltf } = parseGlbChunks(single.bytes);
    const assetExtras = (gltf.asset as { extras: Record<string, unknown> }).extras;
    assert.equal(assetExtras.exportStrategy, 'deterministic-chord-error');
    assert.equal(assetExtras.viewerLodSeparate, true);
    assert.equal(assetExtras.uvStrategy, 'arc-length-parametric');
    assert.equal(assetExtras.texelDensityPxPerMeter, 2048);
    assert.equal(assetExtras.uvReferenceTextureSizePx, UV_REFERENCE_TEXTURE_SIZE_PX);
    assert.equal(assetExtras.units, 'mm');
    assert.equal(assetExtras.scaleToMeters, 0.001);
    assert.equal(assetExtras.moduleScale, 12);
    assert.equal(assetExtras.partScale, 10);
    assert.equal(assetExtras.rakeAngle, 22.5);

    const materials = gltf.materials as Array<{ name: string }>;
    assert.deepEqual(
      materials.map((m) => m.name),
      ['stone', 'plaster', 'metal']
    );

    const prims = (
      gltf.meshes as Array<{
        primitives: Array<{ extras: Record<string, unknown> }>;
      }>
    )[0].primitives;
    const elemTypes = new Set(prims.map((p) => String(p.extras.elementType)));
    assert.ok(elemTypes.has('horizontal_cornice'));
    assert.ok(elemTypes.has('raking_cornice_left'));
    assert.ok(elemTypes.has('raking_cornice_right'));
    assert.ok(elemTypes.has('mitre_joint'));
    assert.ok(elemTypes.has('tympanum'));

    // Optional MSFT_lod multi-LOD bundle
    const lodGlb = await exportGLB(pedJob, {
      exportQuality: 'high',
      texelDensityPxPerMeter: 2048,
      includeLods: true,
    });
    const lodReport = validateGlbBinary(lodGlb.bytes);
    assert.equal(lodReport.valid, true, lodReport.errors.join('; '));
    assert.equal(lodReport.hasMsftLod, true);
    assert.equal(lodReport.lodNodeCount, 3);
    assert.ok(lodGlb.lodTessellations && lodGlb.lodTessellations.length === 3);

    const [m0, m1, m2] = lodGlb.lodTessellations;
    assert.ok(m0.meta.triangleCount >= m1.meta.triangleCount);
    assert.ok(m1.meta.triangleCount >= m2.meta.triangleCount);

    const lodParsed = parseGlbChunks(lodGlb.bytes).gltf;
    const lodNodes = lodParsed.nodes as Array<{
      extensions?: { MSFT_lod?: { ids?: number[] } };
      extras?: Record<string, unknown>;
    }>;
    assert.deepEqual(lodNodes[0].extensions?.MSFT_lod?.ids, [1, 2]);
    assert.equal(lodNodes[0].extras?.lod, 'LOD0');
    assert.equal(lodNodes[1].extras?.lod, 'LOD1');
    assert.equal(lodNodes[2].extras?.lod, 'LOD2');
    assert.equal(lodNodes[1].extras?.texelDensityPxPerMeter, 2048);
    assert.equal(lodNodes[2].extras?.texelDensityPxPerMeter, 2048);

    // Estimate consistency check
    const est = estimateExportStats(pedJob, {
      format: 'glb',
      exportQuality: 'high',
      chordErrorMm: createExportTessellationParams('high').chordErrorMm,
      texelDensityPxPerMeter: 2048,
      includeLods: false,
    });
    assert.equal(est.triangleCount, single.triangleCount);
  });

  it('includes custom 2-edge pediment tympanums in both GLB and STL exports', async () => {
    const profile = buildPedimentProfile();
    const baseJob: TessellateJobPayload = {
      operator: 'pediment',
      profile,
      params: {
        pedimentWidth: 1600,
        pedimentAngle: 22.5,
        moldingMode: 'denticular',
        jointMode: 'mitre',
        returnDepthMm: 0,
      },
    };
    const withTympJob: TessellateJobPayload = {
      operator: 'pediment',
      profile,
      params: {
        ...baseJob.params,
        tympanums: [
          {
            id: 't1',
            edgeA: { a: { x: -420, y: 120, z: 0 }, b: { x: 420, y: 120, z: 0 } },
            edgeB: { a: { x: -200, y: 240, z: 0 }, b: { x: 200, y: 240, z: 0 } },
          },
        ],
      },
    };

    const [baseGlb, tympGlb, baseStl, tympStl] = await Promise.all([
      exportGLB(baseJob, { exportQuality: 'standard' }),
      exportGLB(withTympJob, { exportQuality: 'standard' }),
      exportSTL(baseJob, { exportQuality: 'standard' }),
      exportSTL(withTympJob, { exportQuality: 'standard' }),
    ]);

    const report = validateGlbBinary(tympGlb.bytes);
    assert.equal(report.valid, true, report.errors.join('; '));

    // Quad custom tympanum contributes 2 front + 2 back = 4 triangles
    assert.equal(tympGlb.triangleCount, baseGlb.triangleCount + 4);
    assert.equal(tympStl.triangleCount, baseStl.triangleCount + 4);
    assert.equal(tympStl.bytes.byteLength, 84 + tympStl.triangleCount * 50);

    const { gltf } = parseGlbChunks(tympGlb.bytes);
    const prims = (
      gltf.meshes as Array<{
        primitives: Array<{ extras: Record<string, unknown> }>;
      }>
    )[0].primitives;
    const hasCustomTympanum = prims.some(
      (p) =>
        p.extras.elementType === 'tympanum' &&
        Array.isArray(p.extras.elementIds) &&
        p.extras.elementIds.includes('__tympanum_t1')
    );
    assert.equal(hasCustomTympanum, true);
  });

  it('includes custom sloped drips ("Наклонный слезник") in both GLB and STL exports', async () => {
    const profile = buildPedimentProfile();
    const baseJob: TessellateJobPayload = {
      operator: 'pediment',
      profile,
      params: {
        pedimentWidth: 1600,
        pedimentAngle: 22.5,
        moldingMode: 'denticular',
        jointMode: 'mitre',
        returnDepthMm: 220,
      },
    };
    const withDripJob: TessellateJobPayload = {
      operator: 'pediment',
      profile,
      params: {
        ...baseJob.params,
        slopedDrips: [
          {
            id: 'd1',
            edge: {
              a: { x: -800, y: 120, z: 165 },
              b: { x: 800, y: 120, z: 165 },
            },
            distanceMm: 220,
            angleDeg: 15,
            flipSide: false,
          },
        ],
      },
    };

    const [baseGlb, dripGlb, baseStl, dripStl] = await Promise.all([
      exportGLB(baseJob, { exportQuality: 'standard' }),
      exportGLB(withDripJob, { exportQuality: 'standard' }),
      exportSTL(baseJob, { exportQuality: 'standard' }),
      exportSTL(withDripJob, { exportQuality: 'standard' }),
    ]);

    const report = validateGlbBinary(dripGlb.bytes);
    assert.equal(report.valid, true, report.errors.join('; '));
    assert.equal(dripGlb.triangleCount, baseGlb.triangleCount + 4);
    assert.equal(dripStl.triangleCount, baseStl.triangleCount + 4);
    assert.equal(dripStl.bytes.byteLength, 84 + dripStl.triangleCount * 50);

    const { gltf } = parseGlbChunks(dripGlb.bytes);
    const prims = (
      gltf.meshes as Array<{
        primitives: Array<{ extras: Record<string, unknown> }>;
      }>
    )[0].primitives;
    const hasCustomDrip = prims.some(
      (p) =>
        Array.isArray(p.extras.elementIds) &&
        p.extras.elementIds.includes('__sloped_drip_d1')
    );
    assert.equal(hasCustomDrip, true);
  });
});


