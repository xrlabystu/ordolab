import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { DEFAULT_PARTS_DATASET } from '../lib/parts-library';
import {
  compileElementsToProfile2D,
  extractProfileElementsInfo,
} from '../lib/three-d/profile';
import {
  countBoundaryEdgesByPosition,
  hybridRevolveSweepProfile,
  revolveProfile,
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

  it('hybridRevolveSweepProfile combines revolved and horizontal-plane swept parts at matching Y elevations', () => {
    const hybrid = hybridRevolveSweepProfile(sampleProfile, {
      defaultMode: 'revolve',
      elementModes: {
        p1: 'sweep',
        p2: 'sweep',
        p3: 'revolve',
        p4: 'revolve',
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

    // Both swept (p1, p2) and revolved (p3, p4) element ranges must exist
    const ids = new Set(hybrid.meta.elementRanges.map((r) => r.elementId));
    assert.ok(ids.has('p1'));
    assert.ok(ids.has('p2'));
    assert.ok(ids.has('p3'));
    assert.ok(ids.has('p4'));

    // Also verify tessellate-runner dispatch for hybrid operator
    const dispatched = executeTessellationRequest({
      requestId: 1,
      operator: 'hybrid',
      profile: sampleProfile,
      params: {
        defaultMode: 'revolve',
        elementModes: { p1: 'sweep' },
        revolve: { angleDeg: 180, closed: true },
        sweep: { path: { kind: 'line', length_mm: 180, centered: true }, orient: 'tangent' },
        lodLevel: 'far',
      },
    });
    assert.equal(dispatched.meta.operator, 'hybrid');
    assert.ok(dispatched.meta.triangleCount > 20);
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
});
