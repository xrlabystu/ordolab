import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { DEFAULT_PARTS_DATASET } from '../lib/parts-library';
import {
  compileElementsToProfile2D,
  extractProfileElementsInfo,
} from '../lib/three-d/profile';
import {
  buildSweepFrames,
  countBoundaryEdgesByPosition,
  extrudeProfile,
  hybridRevolveSweepProfile,
  revolveProfile,
  squareProfile,
  sweepProfile,
} from '../lib/three-d/tessellate';
import { executeTessellationRequest } from '../lib/three-d/tessellate-runner';
import { exportObjectToGlb, exportObjectToStl } from '../lib/three-d/exporters';

describe('3D CAD operators & binary exporters', () => {
  const sampleProfile = compileElementsToProfile2D(
    DEFAULT_PARTS_DATASET,
    [
      { id: 'p1', name: 'polochka', args: { length: ['part', '*', 2] } },
      { id: 'p2', name: 'valik', args: { height: ['part', '*', 1] } },
      { id: 'p3', name: 'kabluchok', args: { width: ['part', '*', 2], height: ['part', '*', 3] } },
      { id: 'p4', name: 'polochka', args: { length: ['part', '*', 2] } },
    ],
    {
      partMm: 10,
      moduleParts: 12,
      startXParts: 10,
      close: true,
    }
  );

  it('revolve at 360 deg builds a closed manifold with zero boundary edges', () => {
    const revolved = revolveProfile(sampleProfile, {
      angleDeg: 360,
      closed: true,
      lodLevel: 'mid',
    });

    assert.ok(revolved.meta.triangleCount > 100);
    const boundaryEdges = countBoundaryEdgesByPosition(revolved);
    assert.equal(
      boundaryEdges,
      0,
      `Expected closed 360-deg manifold with 0 boundary edges, found ${boundaryEdges}`
    );
  });

  it('sweep along an arc builds valid non-degenerate geometry with finite bounds', () => {
    const swept = sweepProfile(sampleProfile, {
      path: { kind: 'arc', radius_mm: 240, angleDeg: 90 },
      orient: 'tangent',
      lodLevel: 'mid',
    });

    assert.ok(swept.meta.triangleCount > 50);
    assert.ok(swept.meta.boundingBox.max.x > swept.meta.boundingBox.min.x);
    assert.ok(swept.meta.boundingBox.max.z > swept.meta.boundingBox.min.z);
    assert.equal(swept.meta.warnings.length, 0);
  });

  it('sweep along a 3D multi-plane custom path (XZ + XY + ZY) builds closed valid geometry', () => {
    const swept = sweepProfile(sampleProfile, {
      path: {
        kind: 'custom',
        points: [
          { x: 0, y: 0, z: 0 },
          { x: 0, y: 0, z: 140 },
          { x: 140, y: 80, z: 140 },
          { x: 140, y: 180, z: 260 },
        ],
      },
      orient: 'tangent',
      lodLevel: 'mid',
    });

    assert.ok(swept.meta.triangleCount > 50);
    assert.ok(swept.meta.boundingBox.max.x > swept.meta.boundingBox.min.x);
    assert.ok(swept.meta.boundingBox.max.y > swept.meta.boundingBox.min.y);
    assert.ok(swept.meta.boundingBox.max.z > swept.meta.boundingBox.min.z);
    assert.equal(swept.meta.warnings.length, 0);
  });

  it('buildSweepFrames miters corners so AB is parallel to FG and BD is parallel to GH on both outer and inner bends', () => {
    const w = 50;
    const h = 30;
    const cases = [
      // Left diagram (outer bend on +right side)
      [
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 0, z: 200 },
        { x: -150, y: 0, z: 240 },
      ],
      // Right diagram (inner bend on +right side)
      [
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 0, z: 200 },
        { x: 150, y: 0, z: 120 },
      ],
      // Vertical bend in XY plane
      [
        { x: 0, y: 0, z: 0 },
        { x: 200, y: 0, z: 0 },
        { x: 280, y: 160, z: 0 },
      ],
    ];

    const sub = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => ({
      x: a.x - b.x,
      y: a.y - b.y,
      z: a.z - b.z,
    });
    const crossLen = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
      Math.hypot(
        a.y * b.z - a.z * b.y,
        a.z * b.x - a.x * b.z,
        a.x * b.y - a.y * b.x
      );
    const norm = (v: { x: number; y: number; z: number }) => {
      const l = Math.hypot(v.x, v.y, v.z);
      return { x: v.x / l, y: v.y / l, z: v.z / l };
    };

    for (const [F, G, H] of cases) {
      const frames = buildSweepFrames([F, G, H], 'tangent');
      assert.equal(frames.length, 3);
      const mapAt = (idx: number, px: number, py: number) => ({
        x: frames[idx].origin.x + frames[idx].right.x * px + frames[idx].up.x * py,
        y: frames[idx].origin.y + frames[idx].right.y * px + frames[idx].up.y * py,
        z: frames[idx].origin.z + frames[idx].right.z * px + frames[idx].up.z * py,
      });

      const A = mapAt(0, w, h);
      const B = mapAt(1, w, h);
      const D = mapAt(2, w, h);

      const FG = sub(G, F);
      const GH = sub(H, G);
      const AB = sub(B, A);
      const BD = sub(D, B);

      // AB strictly parallel to FG and BD strictly parallel to GH
      assert.ok(crossLen(norm(AB), norm(FG)) < 1e-6);
      assert.ok(crossLen(norm(BD), norm(GH)) < 1e-6);

      // Same sign (not reversed)
      const dot1 = AB.x * FG.x + AB.y * FG.y + AB.z * FG.z;
      const dot2 = BD.x * GH.x + BD.y * GH.y + BD.z * GH.z;
      assert.ok(dot1 > 0);
      assert.ok(dot2 > 0);
    }
  });

  it('extractProfileElementsInfo aggregates top-to-bottom profile elements with geometry metadata', () => {
    const info = extractProfileElementsInfo(sampleProfile);
    assert.equal(info.length, 4);
    assert.equal(info[0].elementId, 'p1');
    assert.equal(info[1].elementId, 'p2');
    assert.equal(info[2].elementId, 'p3');
    assert.equal(info[3].elementId, 'p4');
    assert.ok(info[0].start.y > info[3].end.y);
    assert.ok(info[1].radiiMm.length > 0);
  });

  it('hybridRevolveSweepProfile combines revolved, square, and horizontal-plane swept parts at matching Y elevations', () => {
    const hybrid = hybridRevolveSweepProfile(sampleProfile, {
      defaultMode: 'revolve',
      elementModes: {
        p1: 'sweep',
        p2: 'square',
        p3: 'revolve',
        p4: 'square',
      },
      revolve: {
        angleDeg: 360,
        closed: true,
        axisOrigin: { x: 0, y: 0, z: 0 },
      },
      sweep: {
        path: {
          kind: 'custom',
          centered: true,
          // Supply non-zero y values to verify horizontal XZ projection (y = 0)
          points: [
            { x: 0, y: 999, z: -120 },
            { x: 0, y: -500, z: 120 },
            { x: 140, y: 250, z: 120 },
          ],
        },
        orient: 'tangent',
      },
      square: {
        axisOrigin: { x: 0, y: 0, z: 0 },
        closed: true,
      },
      lodLevel: 'mid',
    });

    assert.equal(hybrid.meta.operator, 'hybrid');
    assert.ok(hybrid.meta.triangleCount > 80);

    // Combined bounding box height must preserve full profile vertical span
    const totalHeight = hybrid.meta.boundingBox.max.y - hybrid.meta.boundingBox.min.y;
    assert.ok(
      Math.abs(totalHeight - sampleProfile.bounds.heightMm) < 0.5,
      `Expected hybrid height ~${sampleProfile.bounds.heightMm}, got ${totalHeight}`
    );

    // Horizontal trajectory must keep Y within [0, height] (ignoring non-zero custom input Y)
    assert.ok(hybrid.meta.boundingBox.min.y >= -0.05);
    assert.ok(hybrid.meta.boundingBox.max.y <= sampleProfile.bounds.heightMm + 0.05);

    // Swept (p1), square (p2, p4), and revolved (p3) element ranges must exist
    const rangeMap = new Map(hybrid.meta.elementRanges.map((r) => [r.elementId, r]));
    assert.ok(rangeMap.has('p1'));
    assert.ok(rangeMap.has('p2'));
    assert.ok(rangeMap.has('p3'));
    assert.ok(rangeMap.has('p4'));

    // Verify square element p4 vertices have diagonal miter corners |x| == |z|
    const p4Range = rangeMap.get('p4')!;
    for (let i = p4Range.startIndex; i < p4Range.startIndex + p4Range.count; i++) {
      const vi = hybrid.indices[i];
      const x = Math.abs(hybrid.positions[vi * 3]);
      const z = Math.abs(hybrid.positions[vi * 3 + 2]);
      if (x > 1e-3 || z > 1e-3) {
        assert.ok(
          Math.abs(x - z) < 1e-3,
          `Expected square corner |x|==|z| in hybrid p4, got x=${x}, z=${z}`
        );
      }
    }

    // Also verify tessellate-runner dispatch for hybrid operator with square
    const dispatched = executeTessellationRequest({
      requestId: 1,
      operator: 'hybrid',
      profile: sampleProfile,
      params: {
        defaultMode: 'square',
        elementModes: { p1: 'sweep', p3: 'revolve' },
        revolve: { angleDeg: 180, closed: true },
        sweep: { path: { kind: 'line', length_mm: 180, centered: true }, orient: 'tangent' },
        square: { axisOrigin: { x: 0, y: 0, z: 0 }, closed: true },
        lodLevel: 'far',
      },
    });
    assert.equal(dispatched.meta.operator, 'hybrid');
    assert.ok(dispatched.meta.triangleCount > 20);
  });

  it('squareProfile builds a watertight solid with square horizontal sections centered on vertical zero axis', () => {
    const sq = squareProfile(sampleProfile, {
      closed: true,
      lodLevel: 'mid',
    });

    assert.equal(sq.meta.operator, 'square');
    assert.ok(sq.meta.triangleCount > 60);

    const boundaryEdges = countBoundaryEdgesByPosition(sq);
    assert.equal(
      boundaryEdges,
      0,
      `Expected closed square manifold with 0 boundary edges, found ${boundaryEdges}`
    );

    const { min, max } = sq.meta.boundingBox;
    // Centered on vertical zero axis (X=0, Z=0)
    assert.ok(Math.abs(min.x + max.x) < 1e-3);
    assert.ok(Math.abs(min.z + max.z) < 1e-3);
    // Horizontal extent X equals horizontal extent Z and matches 2 * maxX
    const spanX = max.x - min.x;
    const spanZ = max.z - min.z;
    assert.ok(Math.abs(spanX - spanZ) < 1e-3);
    assert.ok(Math.abs(spanX - 2 * sampleProfile.bounds.maxX) < 0.1);

    // Every horizontal slice at a vertex elevation Y must lie on a square centered at (0, 0)
    const maxRadiusAtMinY = new Map<number, number>();
    for (let i = 0; i < sq.positions.length; i += 3) {
      const x = Math.abs(sq.positions[i]);
      const y = Math.round(sq.positions[i + 1] * 100) / 100;
      const z = Math.abs(sq.positions[i + 2]);
      if (x > 1e-3 || z > 1e-3) {
        // Every non-axis vertex on a square has |x| == |z| (diagonal miter corners)
        assert.ok(
          Math.abs(x - z) < 1e-3,
          `Expected square corner |x|==|z| at y=${y}, got x=${x}, z=${z}`
        );
        maxRadiusAtMinY.set(y, Math.max(maxRadiusAtMinY.get(y) ?? 0, x));
      }
    }
    assert.ok(maxRadiusAtMinY.size >= 4);

    // Verify tessellate-runner dispatch for square operator
    const dispatched = executeTessellationRequest({
      requestId: 2,
      operator: 'square',
      profile: sampleProfile,
      params: { closed: true, lodLevel: 'far' },
    });
    assert.equal(dispatched.meta.operator, 'square');
    assert.ok(dispatched.meta.triangleCount > 30);
  });

  it('exports valid binary GLB and STL files from generated mesh', async () => {
    if (typeof globalThis.FileReader === 'undefined') {
      class NodeFileReader {
        public result: ArrayBuffer | null = null;
        public onloadend: (() => void) | null = null;
        public onerror: ((err: unknown) => void) | null = null;
        readAsArrayBuffer(blob: Blob) {
          blob
            .arrayBuffer()
            .then((buf) => {
              this.result = buf;
              this.onloadend?.();
            })
            .catch((err) => this.onerror?.(err));
        }
      }
      (globalThis as unknown as { FileReader: unknown }).FileReader = NodeFileReader;
    }

    const swept = sweepProfile(sampleProfile, {
      path: { kind: 'line', length_mm: 120 },
      orient: 'fixed',
      lodLevel: 'far',
    });

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(swept.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(swept.normals, 3));
    geo.setIndex(new THREE.BufferAttribute(swept.indices, 1));
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());

    const glb = await exportObjectToGlb(mesh);
    assert.ok(glb.byteLength > 20);
    const glbMagic = new TextDecoder().decode(new Uint8Array(glb, 0, 4));
    assert.equal(glbMagic, 'glTF');

    const stl = exportObjectToStl(mesh);
    // Binary STL: 80-byte header + 4-byte uint32 triangle count + 50 bytes per triangle
    const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
    const triCount = view.getUint32(80, true);
    assert.equal(triCount, swept.meta.triangleCount);
    assert.equal(stl.byteLength, 84 + triCount * 50);

    geo.dispose();
  });

  it('extracts architectural element outlines without curve-approximation edges', () => {
    const elsInfo = extractProfileElementsInfo(sampleProfile);
    const yOffset = sampleProfile.bounds.minY;
    const p2 = elsInfo.find((e) => e.elementId === 'p2')!; // valik (curved semicircle)
    const p3 = elsInfo.find((e) => e.elementId === 'p3')!; // kabluchok (curved ogee)
    const p2MinY = p2.minY - yOffset;
    const p2MaxY = p2.maxY - yOffset;
    const p3MinY = p3.minY - yOffset;
    const p3MaxY = p3.maxY - yOffset;

    // 1. Revolve 360: only horizontal boundary rings, zero vertical meridians & zero interior curve rings
    const rev = revolveProfile(sampleProfile, {
      angleDeg: 360,
      closed: true,
      lodLevel: 'mid',
    });
    const revEdges = rev.edgePositions!;
    assert.ok(revEdges && revEdges.length >= 24);
    for (let i = 0; i < revEdges.length; i += 6) {
      const y0 = revEdges[i + 1];
      const y1 = revEdges[i + 4];
      assert.ok(
        Math.abs(y0 - y1) < 1e-4,
        `Revolve outline should have no vertical meridian edges, got y0=${y0}, y1=${y1}`
      );
      const insideValik = y0 > p2MinY + 0.05 && y0 < p2MaxY - 0.05;
      const insideKabluchok = y0 > p3MinY + 0.05 && y0 < p3MaxY - 0.05;
      assert.equal(
        insideValik || insideKabluchok,
        false,
        `Revolve outline must not draw interior curve-approximation ring at y=${y0}`
      );
    }

    // 2. Extrude: front/back cap outlines + Z-edges strictly at element boundaries/corners
    const ext = extrudeProfile(sampleProfile, {
      depth_mm: 100,
      direction: 'both',
      lodLevel: 'mid',
    });
    const extEdges = ext.edgePositions!;
    assert.ok(extEdges && extEdges.length >= 24);
    let zEdgeCount = 0;
    for (let i = 0; i < extEdges.length; i += 6) {
      const y0 = extEdges[i + 1];
      const z0 = extEdges[i + 2];
      const y1 = extEdges[i + 4];
      const z1 = extEdges[i + 5];
      if (Math.abs(z1 - z0) > 10) {
        zEdgeCount++;
        assert.ok(Math.abs(y0 - y1) < 1e-4);
        const insideValik = y0 > p2MinY + 0.05 && y0 < p2MaxY - 0.05;
        const insideKabluchok = y0 > p3MinY + 0.05 && y0 < p3MaxY - 0.05;
        assert.equal(
          insideValik || insideKabluchok,
          false,
          `Extrude outline must not draw interior curve Z-edge at y=${y0}`
        );
      }
    }
    assert.ok(zEdgeCount >= 4, 'Extrude should have Z-edges at element boundaries');

    // 3. Square: 4 diagonal corner ridges + horizontal boundary rings only outside curve interiors
    const sq = squareProfile(sampleProfile, { closed: true, lodLevel: 'mid' });
    const sqEdges = sq.edgePositions!;
    assert.ok(sqEdges && sqEdges.length >= 24);
    for (let i = 0; i < sqEdges.length; i += 6) {
      const y0 = sqEdges[i + 1];
      const y1 = sqEdges[i + 4];
      if (Math.abs(y0 - y1) < 1e-4) {
        const insideValik = y0 > p2MinY + 0.05 && y0 < p2MaxY - 0.05;
        const insideKabluchok = y0 > p3MinY + 0.05 && y0 < p3MaxY - 0.05;
        assert.equal(
          insideValik || insideKabluchok,
          false,
          `Square outline must not draw horizontal curve-approximation ring at y=${y0}`
        );
      }
    }
  });
});


