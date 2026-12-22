import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import React from 'react';
import CadSessionProvider, { useCadSession } from '../components/CadSessionProvider';
import ThreeDViewer from '../app/3d/ThreeDViewer';
import { createMemoryProjectStorageAdapter } from '../lib/project-storage';

let dom: JSDOM | null = null;
let cleanup!: typeof import('@testing-library/react').cleanup;
let fireEvent!: typeof import('@testing-library/react').fireEvent;
let render!: typeof import('@testing-library/react').render;
let waitFor!: typeof import('@testing-library/react').waitFor;

describe('Lazy loading of WebGPU Path Tracer & GLB/STL exporters', () => {
  it('keeps ThreeDViewer and export-utils free of static heavy imports', () => {
    const viewerSrc = fs.readFileSync(
      path.join(process.cwd(), 'app/3d/ThreeDViewer.tsx'),
      'utf8'
    );
    const utilsSrc = fs.readFileSync(
      path.join(process.cwd(), 'lib/three-d/export-utils.ts'),
      'utf8'
    );
    const ptSrc = fs.readFileSync(
      path.join(process.cwd(), 'lib/three-d/webgpu-pathtracer.ts'),
      'utf8'
    );

    // ThreeDViewer must NOT statically import exporters, three/webgpu, or three-gpu-pathtracer
    assert.doesNotMatch(
      viewerSrc,
      /import\s+(?!type\b)[^;]*from\s+['"]@\/lib\/three-d\/exporters['"]/
    );
    assert.doesNotMatch(viewerSrc, /from\s+['"]three\/webgpu['"]/);
    assert.doesNotMatch(viewerSrc, /from\s+['"]three-gpu-pathtracer\/webgpu['"]/);
    assert.doesNotMatch(viewerSrc, /GLTFExporter|STLExporter/);

    // ThreeDViewer must dynamically import both isolated subsystems on demand
    assert.match(viewerSrc, /import\(\s*['"]@\/lib\/three-d\/exporters['"]\s*\)/);
    assert.match(
      viewerSrc,
      /import\(\s*['"]@\/lib\/three-d\/webgpu-pathtracer['"]\s*\)/
    );

    // export-utils must stay dependency-free
    assert.doesNotMatch(utilsSrc, /GLTFExporter|STLExporter|from\s+['"]three/);

    // webgpu-pathtracer must dynamically import both WebGPU packages
    assert.match(ptSrc, /import\(\s*['"]three\/webgpu['"]\s*\)/);
    assert.match(ptSrc, /import\(\s*['"]three-gpu-pathtracer\/webgpu['"]\s*\)/);
  });

  describe('/3d UI gating', () => {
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
      // Simulate WebGPU support in client navigator
      Object.defineProperty(win.navigator, 'gpu', {
        value: {},
        configurable: true,
      });
      Object.defineProperty(globalThis, 'navigator', {
        value: win.navigator,
        configurable: true,
      });
      if (!render) {
        ({ cleanup, fireEvent, render, waitFor } = await import(
          '@testing-library/react'
        ));
      }
    });

    afterEach(() => {
      cleanup?.();
      dom?.window.close();
      dom = null;
    });

    it('defers export size estimation until the user clicks "Рассчитать размер экспорта"', async () => {
      const adapter = createMemoryProjectStorageAdapter();
      const view = render(
        <CadSessionProvider storageAdapter={adapter}>
          <ThreeDViewer />
        </CadSessionProvider>
      );

      // Estimate card must NOT be computed eagerly on mount
      assert.equal(view.queryByLabelText('Оценка параметров экспорта'), null);
      const calcBtn = view.getByRole('button', {
        name: /Рассчитать размер экспорта/i,
      });
      assert.ok(calcBtn);

      fireEvent.click(calcBtn);
      await waitFor(() => {
        assert.ok(view.getByLabelText('Оценка параметров экспорта'));
      });
    });

    it('keeps WebGPU Path Tracer unarmed on mount even if lightingMode is pathtraced', async () => {
      const adapter = createMemoryProjectStorageAdapter();
      function SetPathTracedOnMount() {
        const { setThreeDState } = useCadSession();
        React.useEffect(() => {
          setThreeDState((prev) => ({
            ...prev,
            lightingMode: 'pathtraced',
            mobileMode: false,
          }));
        }, [setThreeDState]);
        return null;
      }

      const view = render(
        <CadSessionProvider storageAdapter={adapter}>
          <SetPathTracedOnMount />
          <ThreeDViewer />
        </CadSessionProvider>
      );

      await waitFor(() => {
        assert.ok(
          view.getByRole('button', { name: /Запустить WebGPU Path Tracer/i })
        );
      });
      // Unload button must not appear until user explicitly launches the tracer
      assert.equal(
        view.queryByRole('button', { name: /Остановить и выгрузить/i }),
        null
      );
      assert.ok(
        view.getByRole('button', { name: /Запустить трассировку \(WebGPU\)/i })
      );
    });
  });
});
