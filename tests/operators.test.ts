import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { DEFAULT_PARTS_DATASET } from '../lib/parts-library';
import { compileElementsToProfile2D } from '../lib/three-d/profile';
import {
  countBoundaryEdgesByPosition,
  revolveProfile,
  sweepProfile,
} from '../lib/three-d/tessellate';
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
