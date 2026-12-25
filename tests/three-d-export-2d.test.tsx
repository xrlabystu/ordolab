import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React from 'react';
import * as THREE from 'three';
import CadSessionProvider from '../components/CadSessionProvider';
import ThreeDViewer from '../app/3d/ThreeDViewer';
import {
  estimateRasterFileSize,
  formatEstimatedMb,
  projectEdgeSegmentsTo2D,
  serializeSegmentsToDxf,
  serializeSegmentsToSvg,
} from '../lib/three-d/export-2d';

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
  });
});
