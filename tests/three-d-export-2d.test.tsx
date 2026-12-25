import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React from 'react';
import * as THREE from 'three';
import CadSessionProvider from '../components/CadSessionProvider';
import ThreeDViewer from '../app/3d/ThreeDViewer';
import {
  buildLayeredVectorExport2D,
  estimateRasterFileSize,
  extractSilhouetteEdges,
  formatEstimatedMb,
  projectEdgeSegmentsTo2D,
  serializeSegmentsToDxf,
  serializeSegmentsToSvg,
  splitEdgesByVisibilityHlr,
} from '../lib/three-d/export-2d';
import type { TessellationResult } from '../lib/three-d/tessellate';

/**
 * Helper: builds a closed smooth cylinder (r=100mm, h=300mm) whose static
 * edgePositions only contain top/bottom rim rings (mimicking smooth entasis).
 */
function buildSmoothCylinderTessResult(
  radius = 100,
  height = 300,
  radialSegments = 32
): TessellationResult {
  const geo = new THREE.CylinderGeometry(radius, radius, height, radialSegments, 1, false);
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const idxAttr = geo.getIndex();
  const positions = new Float32Array(posAttr.array);
  const indices = idxAttr
    ? new Uint32Array(idxAttr.array)
    : new Uint32Array(Array.from({ length: posAttr.count }, (_, i) => i));
  geo.dispose();

  // Only top and bottom rim edges — NO vertical side edges in static edgePositions!
  const halfH = height / 2;
  const ringEdges: number[] = [];
  for (let i = 0; i < radialSegments; i++) {
    const a0 = (i / radialSegments) * Math.PI * 2;
    const a1 = ((i + 1) / radialSegments) * Math.PI * 2;
    const x0 = Math.cos(a0) * radius;
    const z0 = Math.sin(a0) * radius;
    const x1 = Math.cos(a1) * radius;
    const z1 = Math.sin(a1) * radius;
    ringEdges.push(x0, halfH, z0, x1, halfH, z1);
    ringEdges.push(x0, -halfH, z0, x1, -halfH, z1);
  }

  return {
    positions,
    normals: new Float32Array(positions.length),
    uvs: new Float32Array((positions.length / 3) * 2),
    indices,
    edgePositions: new Float32Array(ringEdges),
    meta: {
      operator: 'revolve',
      triangleCount: indices.length / 3,
      vertexCount: positions.length / 3,
      lodLevel: 'mid',
      effectiveTargetSegmentPx: 6,
      lodDowngraded: false,
      maxChordErrorMm: 0.5,
      hasApproxSplines: false,
      elementRanges: [],
      boundingBox: {
        min: { x: -radius, y: -halfH, z: -radius },
        max: { x: radius, y: halfH, z: radius },
      },
      warnings: [],
    },
  };
}

describe('export-2d projection & serialization math', () => {
  it('preserves exact 1:1 mm dimensions in orthographic DXF and SVG exports', () => {
    // 100mm x 200mm rectangle in XY plane at z=0
    const edges = new Float32Array([
      0, 0, 0, 100, 0, 0,
      100, 0, 0, 100, 200, 0,
      100, 200, 0, 0, 200, 0,
      0, 200, 0, 0, 0, 0,
    ]);
    const ortho = new THREE.OrthographicCamera(-500, 500, 500, -500, -5000, 5000);
    ortho.position.set(50, 100, 1000);
    ortho.lookAt(50, 100, 0);

    const projected = projectEdgeSegmentsTo2D({
      edges,
      camera: ortho,
      viewportWidth: 1280,
      viewportHeight: 720,
    });

    assert.equal(projected.exactScaleMm, true);
    assert.equal(projected.segments.length, 4);
    assert.ok(Math.abs(projected.width - 100) < 1e-4);
    assert.ok(Math.abs(projected.height - 200) < 1e-4);

    const dxf = serializeSegmentsToDxf(projected);
    assert.equal(dxf.exactScaleMm, true);
    assert.ok(dxf.content.includes('AC1015'));
    assert.ok(dxf.content.includes('$INSUNITS\n70\n4'));
    assert.ok(dxf.content.includes('100.000000'));
    assert.ok(dxf.content.includes('200.000000'));

    const svg = serializeSegmentsToSvg(projected);
    assert.ok(svg.content.includes('width="100.000mm"'));
    assert.ok(svg.content.includes('height="200.000mm"'));
  });

  it('clips perspective edges to viewport frustum and exports unitless DXF/SVG', () => {
    // One edge centered in view, one behind camera, one crossing the right screen edge
    const edges = new Float32Array([
      -50, 0, 0, 50, 0, 0,
      0, 0, 500, 50, 0, 600, // completely behind camera at z=300
      0, 0, 0, 2000, 0, 0, // extends past right edge -> clipped to viewportWidth
    ]);
    const persp = new THREE.PerspectiveCamera(45, 16 / 9, 1, 5000);
    persp.position.set(0, 0, 300);
    persp.lookAt(0, 0, 0);

    const projected = projectEdgeSegmentsTo2D({
      edges,
      camera: persp,
      viewportWidth: 1280,
      viewportHeight: 720,
    });

    assert.equal(projected.exactScaleMm, false);
    assert.equal(projected.width, 1280);
    assert.equal(projected.height, 720);
    assert.equal(projected.segments.length, 2);
    for (const s of projected.segments) {
      assert.ok(s.x1 >= -0.01 && s.x1 <= 1280.01);
      assert.ok(s.x2 >= -0.01 && s.x2 <= 1280.01);
      assert.ok(s.y1 >= -0.01 && s.y1 <= 720.01);
      assert.ok(s.y2 >= -0.01 && s.y2 <= 720.01);
    }

    const dxf = serializeSegmentsToDxf(projected);
    assert.ok(dxf.content.includes('$INSUNITS\n70\n0'));

    const svg = serializeSegmentsToSvg(projected);
    assert.ok(svg.content.includes('width="1280"'));
    assert.ok(!svg.content.includes('mm"'));
  });

  it('estimates raster file sizes monotonically for JPG and PNG', () => {
    const hdJpg = estimateRasterFileSize(1280, 720, 'jpg');
    const fhdJpg = estimateRasterFileSize(1920, 1080, 'jpg');
    const fhdPng = estimateRasterFileSize(1920, 1080, 'png');
    const uhdPng = estimateRasterFileSize(3840, 2160, 'png');

    assert.ok(fhdJpg.estimatedBytes > hdJpg.estimatedBytes);
    assert.ok(fhdPng.estimatedBytes > fhdJpg.estimatedBytes);
    assert.ok(uhdPng.estimatedBytes > fhdPng.estimatedBytes);
    assert.match(formatEstimatedMb(fhdPng.estimatedBytes), /МБ$/);
  });

  it('extracts clean outer silhouettes for a smooth cylinder and writes layered 1:1 mm DXF/SVG', () => {
    const cyl = buildSmoothCylinderTessResult(100, 300, 32);
    const ortho = new THREE.OrthographicCamera(-400, 400, 400, -400, -2000, 2000);
    ortho.position.set(0, 0, 1000);
    ortho.lookAt(0, 0, 0);

    const sil = extractSilhouetteEdges(cyl, ortho);
    assert.ok(sil.length >= 12, 'Expected vertical outer contour edges on cylinder');

    // Collect vertical silhouette edges (span full height ~300mm) and verify zero interior side lines
    const verticalXs: number[] = [];
    for (let i = 0; i + 5 < sil.length; i += 6) {
      const x1 = sil[i];
      const y1 = sil[i + 1];
      const x2 = sil[i + 3];
      const y2 = sil[i + 4];
      if (Math.abs(y2 - y1) > 250) {
        assert.ok(
          Math.abs(Math.abs(x1) - 100) < 1 && Math.abs(Math.abs(x2) - 100) < 1,
          `Interior vertical line found at x=${x1}`
        );
        verticalXs.push(x1);
      }
    }
    assert.ok(verticalXs.some((x) => x < -99), 'Missing left outer silhouette');
    assert.ok(verticalXs.some((x) => x > 99), 'Missing right outer silhouette');

    const dxf = buildLayeredVectorExport2D({
      layers: {
        hardEdges: cyl.edgePositions ?? new Float32Array(0),
        silhouetteEdges: sil,
      },
      camera: ortho,
      viewportWidth: 1280,
      viewportHeight: 720,
      format: 'dxf',
    });
    assert.ok(dxf.content.includes('OUTLINE_HARD'));
    assert.ok(dxf.content.includes('SILHOUETTE'));
    assert.ok(dxf.content.includes('$INSUNITS\n70\n4'));
    assert.ok(Math.abs(dxf.width - 200) < 1e-2);
    assert.ok(Math.abs(dxf.height - 300) < 1e-2);
    assert.ok((dxf.silhouetteSegmentCount ?? 0) > 0);

    const svg = buildLayeredVectorExport2D({
      layers: {
        hardEdges: cyl.edgePositions ?? new Float32Array(0),
        silhouetteEdges: sil,
      },
      camera: ortho,
      viewportWidth: 1280,
      viewportHeight: 720,
      format: 'svg',
    });
    assert.ok(svg.content.includes('<g id="OUTLINE_HARD"'));
    assert.ok(svg.content.includes('<g id="SILHOUETTE"'));
    assert.ok(svg.content.includes('width="200.000mm"'));
    assert.ok(svg.content.includes('height="300.000mm"'));
  });

  it('classifies occluded edges behind a cylinder as hidden via software HLR', () => {
    const cyl = buildSmoothCylinderTessResult(100, 300, 32);
    const ortho = new THREE.OrthographicCamera(-400, 400, 400, -400, -2000, 2000);
    ortho.position.set(0, 0, 1000);
    ortho.lookAt(0, 0, 0);

    // Front bar at z=+130 (visible), rear bar at z=-130 (occluded by cylinder body)
    const testEdges = new Float32Array([
      -50, 0, 130, 50, 0, 130,
      -50, 0, -130, 50, 0, -130,
    ]);

    const res = splitEdgesByVisibilityHlr({
      edges: testEdges,
      tessResult: cyl,
      camera: ortho,
      bufferWidth: 256,
      bufferHeight: 256,
    });
    assert.equal(res.visible.length, 6, 'Front segment should remain visible');
    assert.equal(res.hidden.length, 6, 'Rear segment should be classified as hidden');
  });
});

let dom: JSDOM | null = null;
let cleanup!: typeof import('@testing-library/react').cleanup;
let fireEvent!: typeof import('@testing-library/react').fireEvent;
let render!: typeof import('@testing-library/react').render;
let within!: typeof import('@testing-library/react').within;
let act!: typeof import('@testing-library/react').act;

describe('/3d Export 2D button & modal UI', () => {
  beforeEach(async () => {
    dom = new JSDOM('<!doctype html><html><body class="dark"></body></html>', {
      url: 'http://localhost:3000/3d',
    });
    const win = dom.window;
    Object.assign(globalThis, {
      window: win,
      self: win,
      document: win.document,
      HTMLElement: win.HTMLElement,
      SVGElement: win.SVGElement,
      Event: win.Event,
      KeyboardEvent: win.KeyboardEvent,
      MouseEvent: win.MouseEvent,
      ResizeObserver: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
      requestAnimationFrame: (cb: FrameRequestCallback) =>
        setTimeout(() => cb(Date.now()), 16),
      cancelAnimationFrame: (id: number) => clearTimeout(id),
    });
    win.HTMLCanvasElement.prototype.getContext = (() =>
      null) as typeof win.HTMLCanvasElement.prototype.getContext;
    if (!render) {
      ({ act, cleanup, fireEvent, render, within } = await import(
        '@testing-library/react'
      ));
    }
  });

  afterEach(() => {
    cleanup?.();
    dom?.window.close();
    dom = null;
  });

  it('places Export 2D above Export 3D, reflects active projection mode, and estimates raster size in MB', async () => {
    const view = render(
      <CadSessionProvider>
        <ThreeDViewer initialAssemblyId="tuskanskiy_vignola" />
      </CadSessionProvider>
    );

    // Wait for initial tessellation so Export 2D button is enabled
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });

    const export2DBtn = view.getByRole('button', {
      name: 'Экспорт 2D',
    }) as HTMLButtonElement;
    const export3DHeading = view.getByText('Экспорт 3D');
    assert.ok(
      export2DBtn.compareDocumentPosition(export3DHeading) &
        window.Node.DOCUMENT_POSITION_FOLLOWING
    );

    // Open in perspective mode
    fireEvent.click(export2DBtn);
    let dialog = view.getByRole('dialog', { name: 'Экспорт 2D' });
    assert.ok(within(dialog).getByText(/Снята перспективная камера/));
    assert.ok(within(dialog).getAllByText(/без масштаба/).length >= 1);

    // Switch to raster PNG and check estimated size in MB
    fireEvent.click(within(dialog).getByRole('button', { name: /PNG/ }));
    const weightEl = within(dialog).getByLabelText('Ориентировочный вес файла');
    const fhdWeight = weightEl.textContent || '';
    assert.match(fhdWeight, /МБ$/);

    // Switch to 4K preset -> size estimate increases
    fireEvent.click(within(dialog).getByRole('button', { name: /4K/ }));
    const uhdWeight = weightEl.textContent || '';
    assert.notEqual(uhdWeight, fhdWeight);

    // Close, switch to orthographic ("Изометрия"), reopen Export 2D
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Закрыть окно экспорта 2D' })
    );
    const projGroup = view.getByRole('group', { name: 'Режим проекции' });
    fireEvent.click(
      within(projGroup).getByRole('button', { name: 'Изометрия' })
    );
    fireEvent.click(export2DBtn);
    dialog = view.getByRole('dialog', { name: 'Экспорт 2D' });
    assert.ok(within(dialog).getByText(/Снята ортографическая камера/));
    assert.ok(within(dialog).getByText(/точными размерами 1:1 в мм/));

    // Check silhouette & HLR layer controls
    const silCheckbox = within(dialog).getByRole('checkbox', {
      name: /Силуэт кривых тел/,
    }) as HTMLInputElement;
    assert.equal(silCheckbox.checked, true);

    const hlrCheckbox = within(dialog).getByRole('checkbox', {
      name: /Скрывать невидимые линии \(HLR\)/,
    }) as HTMLInputElement;
    assert.equal(hlrCheckbox.checked, false);
    fireEvent.click(hlrCheckbox);
    assert.equal(hlrCheckbox.checked, true);
    assert.ok(
      within(dialog).getByRole('checkbox', {
        name: /Выводить скрытые линии на слой HIDDEN/,
      })
    );
  });
});
