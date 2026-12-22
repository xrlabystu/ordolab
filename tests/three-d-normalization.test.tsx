import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React from 'react';
import CadSessionProvider, {
  PRESET_TUSCAN_PEDESTAL,
  useCadSession,
} from '../components/CadSessionProvider';
import ThreeDViewer from '../app/3d/ThreeDViewer';
import {
  applyProfileBindingMirror,
  computeProfileAnchorShiftX,
  diagnoseMeshGeometry,
  diagnosePathGeometry,
} from '../lib/three-d/geometry-diagnostics';
import { DEFAULT_PARTS_DATASET } from '../lib/parts-library';
import { compileElementsToProfile2D } from '../lib/three-d/profile';
import type { TessellationResult } from '../lib/three-d/tessellate';

function makeBoxMesh(options?: {
  omitTopFace?: boolean;
  flipFirstTri?: boolean;
  nanNormal?: boolean;
}): TessellationResult {
  // 8 vertices of a 100x100x100 cube
  const p = [
    // bottom y=0
    0, 0, 0, 100, 0, 0, 100, 0, 100, 0, 0, 100,
    // top y=100
    0, 100, 0, 100, 100, 0, 100, 100, 100, 0, 100, 100,
  ];
  const faces: Array<[number, number, number]> = [
    // bottom (outward -Y)
    [0, 1, 2],
    [0, 2, 3],
    // front +Z
    [3, 2, 6],
    [3, 6, 7],
    // back -Z
    [1, 0, 4],
    [1, 4, 5],
    // right +X
    [2, 1, 5],
    [2, 5, 6],
    // left -X
    [0, 3, 7],
    [0, 7, 4],
  ];
  if (!options?.omitTopFace) {
    // top +Y
    faces.push([7, 6, 5], [7, 5, 4]);
  }
  if (options?.flipFirstTri) {
    const [a, b, c] = faces[0];
    faces[0] = [a, c, b];
  }
  const indices: number[] = [];
  for (const [a, b, c] of faces) indices.push(a, b, c);
  const normals = new Float32Array((p.length / 3) * 3);
  for (let i = 0; i < normals.length; i += 3) {
    normals[i] = 0;
    normals[i + 1] = 1;
    normals[i + 2] = 0;
  }
  if (options?.nanNormal) {
    normals[0] = Number.NaN;
  }
  return {
    positions: new Float32Array(p),
    normals,
    indices: new Uint32Array(indices),
    meta: {
      operator: 'extrude',
      triangleCount: faces.length,
      vertexCount: 8,
      lodLevel: 'mid',
      effectiveTargetSegmentPx: 4,
      lodDowngraded: false,
      maxChordErrorMm: 0,
      hasApproxSplines: false,
      elementRanges: [],
      boundingBox: {
        min: { x: 0, y: 0, z: 0 },
        max: { x: 100, y: 100, z: 100 },
      },
      warnings: [],
    },
  };
}

describe('geometry-diagnostics unit tests', () => {
  it('detects degenerate paths, duplicates, and sharp normal-twist reversals', () => {
    const tooFew = diagnosePathGeometry({
      points: [{ x: 0, y: 0, z: 0 }],
      name: 'Одна точка',
    });
    assert.equal(tooFew.ok, false);
    assert.equal(tooFew.issues[0]?.category, 'degenerate_path');
    assert.equal(tooFew.issues[0]?.severity, 'error');

    const zeroLen = diagnosePathGeometry({
      points: [
        { x: 0, y: 0, z: 0 },
        { x: 0.1, y: 0, z: 0 },
      ],
      name: 'Нулевой отрезок',
    });
    assert.equal(zeroLen.ok, false);
    assert.ok(zeroLen.issues.some((i) => i.id === 'path-zero-length'));

    const dupes = diagnosePathGeometry({
      points: [
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 0, z: 0 },
        { x: 200, y: 0, z: 0 },
      ],
      name: 'С дубликатом',
    });
    assert.ok(dupes.issues.some((i) => i.id === 'path-duplicate-verts'));

    const twist = diagnosePathGeometry({
      points: [
        { x: 0, y: 0, z: 0 },
        { x: 200, y: 0, z: 0 },
        { x: 10, y: 5, z: 0 },
      ],
      name: 'Разворот',
    });
    assert.ok(twist.issues.some((i) => i.category === 'normal_twist'));

    const clean = diagnosePathGeometry({
      points: [
        { x: 0, y: 0, z: 0 },
        { x: 300, y: 0, z: 0 },
        { x: 300, y: 0, z: 300 },
      ],
      name: 'Чистый угол',
    });
    assert.equal(clean.ok, true);
    assert.equal(clean.issues.length, 0);
  });

  it('detects closed manifold mesh, open caps, inverted edge winding, and NaN normals', () => {
    const closed = diagnoseMeshGeometry(makeBoxMesh());
    assert.equal(closed.isClosed, true);
    assert.equal(closed.boundaryEdgeCount, 0);
    assert.equal(closed.nonManifoldEdgeCount, 0);
    assert.equal(closed.invertedEdgeCount, 0);
    assert.equal(closed.ok, true);

    const open = diagnoseMeshGeometry(makeBoxMesh({ omitTopFace: true }));
    assert.equal(open.isClosed, false);
    assert.ok(open.boundaryEdgeCount > 0);
    assert.ok(open.issues.some((i) => i.category === 'open_caps'));

    const twisted = diagnoseMeshGeometry(makeBoxMesh({ flipFirstTri: true }));
    assert.ok(twisted.invertedEdgeCount > 0);
    assert.ok(twisted.issues.some((i) => i.category === 'normal_twist'));

    const nanNorm = diagnoseMeshGeometry(makeBoxMesh({ nanNormal: true }));
    assert.ok(nanNorm.invalidNormalCount > 0);
    assert.ok(nanNorm.issues.some((i) => i.id === 'mesh-invalid-normals'));
  });

  it('computes anchor shifts and mirrors profile bounds accurately', () => {
    const profile = compileElementsToProfile2D(
      DEFAULT_PARTS_DATASET,
      PRESET_TUSCAN_PEDESTAL.elements,
      {
        partMm: 10,
        moduleParts: 12,
        startXParts: PRESET_TUSCAN_PEDESTAL.startXParts,
        close: true,
      }
    );
    const minX = profile.bounds.minX;
    const maxX = profile.bounds.maxX;
    assert.equal(computeProfileAnchorShiftX(profile, 'inner'), 0);
    assert.equal(
      computeProfileAnchorShiftX(profile, 'center'),
      -(minX + maxX) * 0.5
    );
    assert.equal(computeProfileAnchorShiftX(profile, 'outer'), -maxX);

    const mirrored = applyProfileBindingMirror(profile, true);
    assert.equal(mirrored.segments.length, profile.segments.length);
  });
});

let dom: JSDOM | null = null;
let cleanup!: typeof import('@testing-library/react').cleanup;
let fireEvent!: typeof import('@testing-library/react').fireEvent;
let render!: typeof import('@testing-library/react').render;
let act!: typeof import('@testing-library/react').act;

function SeedCompositionPaths({ children }: { children: React.ReactNode }) {
  const { setThreeDState } = useCadSession();
  React.useEffect(() => {
    setThreeDState((prev) => ({
      ...prev,
      operator: 'sweep',
      sweep: {
        ...prev.sweep,
        pathKind: 'composition',
        compositionName: 'Тестовая композиция',
        selectedPathId: 'path-bad',
        compositionPaths: [
          {
            id: 'path-ok',
            name: 'Прямой отрезок',
            kind: 'segment',
            color: '#16a34a',
            visible: true,
            closed: false,
            profileKey: null,
            profileAttached: true,
            sweepEnabled: true,
            offsetXMm: 0,
            offsetYMm: 0,
            angleDeg: 0,
            points: [
              { x: 0, y: 0, z: 0 },
              { x: 400, y: 0, z: 0 },
            ],
          },
          {
            id: 'path-bad',
            name: 'Вырожденный отрезок',
            kind: 'segment',
            color: '#dc2626',
            visible: true,
            closed: false,
            profileKey: null,
            profileAttached: true,
            sweepEnabled: false,
            offsetXMm: 0,
            offsetYMm: 0,
            angleDeg: 0,
            points: [
              { x: 0, y: 0, z: 0 },
              { x: 0.1, y: 0, z: 0 },
            ],
          },
        ],
      },
    }));
  }, [setThreeDState]);
  return <>{children}</>;
}

describe('/3d normalization UI: undo/redo, shared binding panel, inline diagnostics', () => {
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
      ({ act, cleanup, fireEvent, render } = await import(
        '@testing-library/react'
      ));
    }
  });

  afterEach(() => {
    cleanup?.();
    dom?.window.close();
    dom = null;
  });

  it('shows inline diagnostics badge for degenerate path and unifies undo/redo across path delete & profile switch', async () => {
    const view = render(
      <CadSessionProvider>
        <SeedCompositionPaths>
          <ThreeDViewer initialAssemblyId="tuskanskiy_vignola" />
        </SeedCompositionPaths>
      </CadSessionProvider>
    );

    // Wait for effect seeding composition paths
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    // Inline diagnostic badge next to degenerate path
    assert.ok(
      view.getByLabelText(/Диагностика пути Вырожденный отрезок: Вырожденный путь/)
    );
    // Clean path has no warning badge in compact mode
    assert.equal(
      view.queryByLabelText(/Диагностика пути Прямой отрезок:/),
      null
    );

    // Shared ProfileBindingPanel renders inside Sweep composition path editor
    assert.ok(
      view.getByRole('group', { name: 'Точка привязки профиля для пути' })
    );
    assert.ok(view.getByLabelText('Смещение профиля X для пути'));
    assert.ok(view.getByLabelText('Смещение профиля Y для пути'));
    assert.ok(view.getByLabelText('Угол поворота профиля для пути'));
    assert.ok(view.getByLabelText('Зеркально отразить профиль пути'));

    // Delete the degenerate path and verify Undo restores it
    const undoBtn = view.getByRole('button', {
      name: 'Отменить последнее изменение 3D',
    }) as HTMLButtonElement;
    const redoBtn = view.getByRole('button', {
      name: 'Повторить изменение 3D',
    }) as HTMLButtonElement;

    const deleteBtn = view.getByRole('button', {
      name: 'Удалить путь Вырожденный отрезок',
    });
    fireEvent.click(deleteBtn);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(
      view.queryByRole('button', { name: 'Удалить путь Вырожденный отрезок' }),
      null
    );
    assert.equal(undoBtn.disabled, false);

    // Undo via header button
    fireEvent.click(undoBtn);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.ok(
      view.getByRole('button', { name: 'Удалить путь Вырожденный отрезок' })
    );
    assert.equal(redoBtn.disabled, false);

    // Redo via Ctrl+Y
    fireEvent.keyDown(window, { key: 'y', ctrlKey: true });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(
      view.queryByRole('button', { name: 'Удалить путь Вырожденный отрезок' }),
      null
    );

    // Undo via Ctrl+Z
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.ok(
      view.getByRole('button', { name: 'Удалить путь Вырожденный отрезок' })
    );

    // Switch profile on selected path and verify Undo reverts it
    const profileSelect = view.getByLabelText(
      'Профиль для выделенного пути'
    ) as HTMLSelectElement;
    const initialProfileVal = profileSelect.value;
    fireEvent.change(profileSelect, { target: { value: '__none__' } });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(profileSelect.value, '__none__');

    fireEvent.click(undoBtn);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(profileSelect.value, initialProfileVal);
  });

  it('renders shared ProfileBindingPanel in Sweep, Opening, and Hybrid operators', async () => {
    const view = render(
      <CadSessionProvider>
        <ThreeDViewer initialAssemblyId="tuskanskiy_vignola" />
      </CadSessionProvider>
    );

    // Sweep (single path)
    fireEvent.click(view.getByRole('button', { name: 'Протяжка' }));
    assert.ok(
      view.getByRole('group', { name: 'Точка привязки профиля протяжки' })
    );
    const sweepMirror = view.getByLabelText('Зеркально отразить профиль протяжки');
    assert.equal(sweepMirror.getAttribute('aria-pressed'), 'false');
    fireEvent.click(sweepMirror);
    assert.equal(sweepMirror.getAttribute('aria-pressed'), 'true');

    // Hybrid
    fireEvent.click(view.getByRole('button', { name: 'Вращение + путь' }));
    assert.ok(
      view.getByRole('group', { name: 'Точка привязки профиля гибрида' })
    );
    assert.ok(view.getByLabelText('Смещение профиля X гибрида (мм)'));
    assert.ok(view.getByLabelText('Смещение профиля Y гибрида (мм)'));
    assert.ok(view.getByLabelText('Поворот сечения гибрида (°)'));
    assert.ok(view.getByLabelText('Зеркально отразить профиль гибрида'));

    // Opening
    fireEvent.click(view.getByRole('button', { name: 'Проем' }));
    assert.ok(view.getByRole('group', { name: 'Точка привязки профиля' }));
    assert.ok(view.getByLabelText('Смещение от пути (мм)'));
    assert.ok(view.getByLabelText('Вынос от стены Z (мм)'));
    assert.ok(view.getByLabelText('Поворот сечения (°)'));
  });
});
