import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React from 'react';
import * as THREE from 'three';
import CadSessionProvider, {
  PRESET_TUSCAN_PEDESTAL,
  useCadSession,
} from '../components/CadSessionProvider';
import ThreeDViewer, {
  pickPedimentEdgeFromScreenPos,
} from '../app/3d/ThreeDViewer';
import { DEFAULT_PARTS_DATASET } from '../lib/parts-library';
import { compileElementsToProfile2D } from '../lib/three-d/profile';
import {
  buildPedimentMesh,
  isHorizontalEdge3D,
} from '../lib/three-d/tessellate';
import type { ConstructorElement } from '../lib/cad-engine';

let dom: JSDOM | null = null;
let cleanup!: typeof import('@testing-library/react').cleanup;
let fireEvent!: typeof import('@testing-library/react').fireEvent;
let render!: typeof import('@testing-library/react').render;
let within!: typeof import('@testing-library/react').within;

describe('/3d ThreeDViewer smoke test', () => {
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
    win.HTMLCanvasElement.prototype.getContext = (() => null) as typeof win.HTMLCanvasElement.prototype.getContext;
    if (!('navigator' in globalThis)) {
      Object.defineProperty(globalThis, 'navigator', {
        value: win.navigator,
        configurable: true,
      });
    }
    if (!render) {
      ({ cleanup, fireEvent, render, within } = await import('@testing-library/react'));
    }
  });

  afterEach(() => {
    cleanup?.();
    dom?.window.close();
    dom = null;
  });

  it('renders 3D workspace panels, operators, lighting controls, and disabled STEP/IFC tooltips', async () => {
    const view = render(
      React.createElement(
        CadSessionProvider,
        null,
        React.createElement(ThreeDViewer, {
          initialAssemblyId: 'tuskanskiy_vignola',
        })
      )
    );

    // Operator panel buttons
    assert.ok(view.getByRole('button', { name: 'Выдавливание' }));
    assert.ok(view.getByRole('button', { name: 'Протяжка' }));
    assert.ok(view.getByRole('button', { name: 'Вращение' }));
    assert.ok(view.getByRole('button', { name: 'Лофт' }));
    assert.ok(view.getByRole('button', { name: 'Квадрат' }));
    assert.ok(view.getByRole('button', { name: 'Вращение + путь' }));

    // Outline visualization toggle button ("Обводка") in viewport toolbar
    const outlineToggleBtn = view.getByRole('button', { name: 'Обводка' });
    assert.equal(outlineToggleBtn.getAttribute('aria-pressed'), 'false');
    fireEvent.click(outlineToggleBtn);
    assert.equal(outlineToggleBtn.getAttribute('aria-pressed'), 'true');
    fireEvent.click(outlineToggleBtn);
    assert.equal(outlineToggleBtn.getAttribute('aria-pressed'), 'false');

    // Source 2D profile overlay toggle button in viewport toolbar
    const profileToggleBtn = view.getByRole('button', { name: 'Профиль' });
    assert.ok(profileToggleBtn);
    fireEvent.click(profileToggleBtn);
    fireEvent.click(profileToggleBtn);

    // Select an element from the source profile list and verify info card renders
    const elList = view.getByRole('list', {
      name: 'Список элементов исходного профиля',
    });
    const firstElBtn = elList.querySelector('button');
    assert.ok(firstElBtn);
    fireEvent.click(firstElBtn);
    const infoRegion = view.getByRole('region', {
      name: 'Информация о выбранном элементе профиля',
    });
    assert.ok(infoRegion);
    assert.ok(view.getByText('Выступ ΔX:'));
    assert.ok(view.getByText('Высота ΔY:'));

    // Switch operator to Square (Квадрат) and verify panel content
    fireEvent.click(view.getByRole('button', { name: 'Квадрат' }));
    assert.ok(view.getByText('Макс. сторона квадрата:'));
    assert.ok(view.getByText('Замкнуть торцы (многообразие)'));

    // Switch operator to Hybrid (Revolve + Horizontal Sweep + Square) and verify controls
    fireEvent.click(view.getByRole('button', { name: 'Вращение + путь' }));
    assert.ok(view.getByText('Режим по частям профиля'));
    assert.ok(view.getByRole('button', { name: 'Всё квадрат' }));
    const hybridElList = view.getByRole('list', {
      name: 'Элементы профиля для гибридного построения',
    });
    assert.ok(
      Array.from(hybridElList.querySelectorAll('button')).some(
        (b) => b.textContent?.trim() === 'Квадр.'
      )
    );
    const updatedInfoRegion = view.getByRole('region', {
      name: 'Информация о выбранном элементе профиля',
    });
    const infoCardSquareBtn = Array.from(
      updatedInfoRegion.querySelectorAll('button')
    ).find((b) => b.textContent?.trim() === 'Квадрат');
    assert.ok(infoCardSquareBtn);
    fireEvent.click(infoCardSquareBtn);
    assert.ok(
      view.getByText('Траектория в горизонтальной плоскости (XZ, Y=0)')
    );
    assert.ok(view.getByLabelText('Угол вращения (гибрид)'));

    // Close selected element info card so only the main operator button 'Вращение' remains
    const closeInfoBtn = view.getByRole('button', {
      name: 'Снять выделение элемента',
    });
    fireEvent.click(closeInfoBtn);
    assert.equal(
      view.queryByRole('region', {
        name: 'Информация о выбранном элементе профиля',
      }),
      null
    );

    // Switch operator to Revolve and verify angle slider renders
    fireEvent.click(view.getByRole('button', { name: 'Вращение' }));
    assert.ok(view.getByLabelText('Угол вращения'));

    // Lighting & Performance controls
    assert.ok(view.getByText('Черновой (Draft)'));
    assert.ok(view.getByText('Архитектурный анализ'));
    assert.ok(view.getByText('Реалистичный (PBR)'));

    // Exports + Export Quality controls + disabled STEP/IFC tooltip
    assert.ok(
      view.getByText(/Viewer LOD не влияет на экспорт/i)
    );
    const qualityGroup = view.getByRole('group', {
      name: 'Качество экспорта',
    });
    assert.ok(qualityGroup);
    const chordInput = view.getByLabelText(
      'Ошибка хорды экспорта (мм)'
    ) as HTMLInputElement;
    assert.equal(chordInput.value, '0.5');

    fireEvent.click(view.getByRole('button', { name: 'Arch' }));
    assert.equal(chordInput.value, '0.15');
    fireEvent.click(view.getByRole('button', { name: 'High' }));
    assert.equal(chordInput.value, '0.5');

    const lodCheckbox = view.getByLabelText(
      'Включить LOD (MSFT_lod)'
    ) as HTMLInputElement;
    assert.equal(lodCheckbox.checked, false);
    const aoCheckbox = view.getByLabelText(
      'Добавить UV1 (AO / lightmap)'
    ) as HTMLInputElement;
    assert.equal(aoCheckbox.checked, false);

    assert.equal(view.queryByLabelText('Оценка параметров экспорта'), null);
    fireEvent.click(
      view.getByRole('button', { name: 'Рассчитать размер экспорта' })
    );
    assert.ok(await view.findByLabelText('Оценка параметров экспорта'));
    assert.ok(view.getByRole('button', { name: 'Экспорт .glb' }));
    assert.ok(view.getByRole('button', { name: 'Экспорт .stl' }));
    const stepBtn = view.getByRole('button', { name: 'STEP (скоро)' });
    const ifcBtn = view.getByRole('button', { name: 'IFC (скоро)' });
    assert.equal(stepBtn.hasAttribute('disabled'), true);
    assert.equal(ifcBtn.hasAttribute('disabled'), true);
    assert.equal(
      stepBtn.getAttribute('title'),
      'Будет добавлено вместе с OCCT-WASM'
    );
    assert.equal(
      ifcBtn.getAttribute('title'),
      'Будет добавлено вместе с OCCT-WASM'
    );

    // Return to 2D navigation link
    assert.ok(view.getByRole('link', { name: /Редактировать в 2D|В 2D/i }));
  });

  it('completes tessellation in ThreeDViewer and falls back on hung or broken Web Worker', async () => {
    const { TessellationWorkerClient } = await import('../lib/three-d/worker-client');
    const { compileElementsToProfile2D } = await import('../lib/three-d/profile');
    const { DEFAULT_PARTS_DATASET } = await import('../lib/parts-library');
    const { PRESET_TUSCAN_PEDESTAL } = await import('../components/CadSessionProvider');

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

    const origWorker = globalThis.Worker;
    try {
      // Simulate a silent dead Worker (never replies, never throws)
      let terminated = false;
      class SilentDeadWorker {
        public onmessage: ((ev: MessageEvent) => void) | null = null;
        public onerror: (() => void) | null = null;
        public onmessageerror: (() => void) | null = null;
        postMessage() {}
        terminate() {
          terminated = true;
        }
      }
      globalThis.Worker = SilentDeadWorker as unknown as typeof Worker;

      const client = new TessellationWorkerClient({ timeoutMs: 30 });
      const outcome = await client.run({
        operator: 'extrude',
        profile,
        params: {
          depth_mm: 120,
          direction: 'both',
          lodLevel: 'mid',
          pxPerMm: 2,
          mobileMode: false,
          economyMode: false,
        },
      });
      assert.equal(terminated, true);
      assert.equal(outcome.usedWorker, false);
      assert.ok(outcome.result.meta.triangleCount > 0);
      client.dispose();
    } finally {
      globalThis.Worker = origWorker;
    }
  });

  it('supports 2D-canvas controls and node editing in custom trajectory editor (Мышью)', () => {
    const view = render(
      React.createElement(
        CadSessionProvider,
        null,
        React.createElement(ThreeDViewer, {
          initialAssemblyId: 'tuskanskiy_vignola',
        })
      )
    );

    // Switch to Sweep ("Протяжка"), toggle Путь=точки привязки, and select custom path ("Мышью")
    fireEvent.click(view.getByRole('button', { name: 'Протяжка' }));
    const sweepAnchorBtn = view.getByRole('button', { name: 'Путь=точки привязки' });
    assert.equal(sweepAnchorBtn.getAttribute('aria-pressed'), 'false');
    fireEvent.click(sweepAnchorBtn);
    assert.equal(sweepAnchorBtn.getAttribute('aria-pressed'), 'true');
    fireEvent.click(view.getByRole('button', { name: 'Мышью' }));

    // Verify 2D-like canvas controls (tools, zoom/fit/fullscreen, grid settings)
    assert.ok(view.getByRole('button', { name: 'Добавить' }));
    assert.ok(view.getByRole('button', { name: 'Правка' }));
    assert.ok(view.getByRole('button', { name: 'Смещение' }));
    assert.ok(
      view.getByRole('button', { name: 'Увеличить масштаб траектории' })
    );
    assert.ok(
      view.getByRole('button', { name: 'Уменьшить масштаб траектории' })
    );
    assert.ok(
      view.getByRole('button', { name: 'Вписать траекторию в экран' })
    );

    // Toggle grid settings popover
    const settingsBtn = view.getByRole('button', {
      name: 'Настройки сетки траектории',
    });
    fireEvent.click(settingsBtn);
    assert.ok(
      view.getByRole('region', { name: 'Настройки экрана траектории' })
    );
    fireEvent.click(
      view.getByRole('button', { name: 'Закрыть настройки траектории' })
    );
    assert.equal(
      view.queryByRole('region', { name: 'Настройки экрана траектории' }),
      null
    );

    // Verify nodes list and selected node coordinate editing
    const nodeList = view.getByRole('list', {
      name: 'Список узлов траектории',
    });
    const initialCount = nodeList.querySelectorAll('li').length;
    assert.ok(initialCount >= 2);

    const xInput = view.getByLabelText(
      'Координата X выбранного узла (мм)'
    ) as HTMLInputElement;
    const zInput = view.getByLabelText(
      'Координата Z выбранного узла (мм)'
    ) as HTMLInputElement;
    assert.ok(zInput);
    fireEvent.focus(xInput);
    fireEvent.change(xInput, { target: { value: '75' } });
    fireEvent.blur(xInput);
    assert.equal(xInput.value, '75');

    // Nudge node with step arrow buttons (top-down view: down increases +Z)
    fireEvent.click(view.getByRole('button', { name: 'Сместить узел вправо' }));
    assert.notEqual(xInput.value, '75');
    const zBefore = Number(zInput.value);
    fireEvent.click(view.getByRole('button', { name: 'Сместить узел вниз' }));
    assert.ok(Number(zInput.value) > zBefore);
    const sketchSvg = view.getByRole('img', {
      name: 'Сетка рисования траектории протяжки',
    });
    const polyPts = sketchSvg
      .querySelector('polyline')
      ?.getAttribute('points')
      ?.trim()
      .split(/\s+/)
      .map((pair) => pair.split(',').map(Number));
    assert.ok(polyPts && polyPts.length >= 2);
    // Node #2 (larger Z) renders below Node #1 (larger SVG cy) in top-down view
    assert.ok(polyPts[1][1] > polyPts[0][1]);

    // Insert a node and then delete it
    fireEvent.click(view.getByRole('button', { name: 'Узел' }));
    assert.equal(nodeList.querySelectorAll('li').length, initialCount + 1);

    fireEvent.click(view.getByRole('button', { name: 'Удалить выбранный узел' }));
    assert.equal(nodeList.querySelectorAll('li').length, initialCount);

    // Open fullscreen trajectory drafting window and collapse it back
    fireEvent.click(
      view.getByRole('button', { name: 'Открыть редактор траектории на весь экран' })
    );
    assert.ok(
      view.getByRole('dialog', {
        name: 'Полноэкранный редактор траектории протяжки',
      })
    );
    fireEvent.click(view.getByRole('button', { name: 'Свернуть (Esc)' }));
    assert.equal(
      view.queryByRole('dialog', {
        name: 'Полноэкранный редактор траектории протяжки',
      }),
      null
    );

    // Re-query inline controls after exiting fullscreen (inline DOM remounted)
    const inlineNodeList = view.getByRole('list', {
      name: 'Список узлов траектории',
    });
    const inlineXInput = view.getByLabelText(
      'Координата X выбранного узла (мм)'
    ) as HTMLInputElement;
    const inlineYInput = view.getByLabelText(
      'Координата Y выбранного узла (мм)'
    ) as HTMLInputElement;
    const inlineZInput = view.getByLabelText(
      'Координата Z выбранного узла (мм)'
    ) as HTMLInputElement;
    const inlineSvg = view.getByRole('img', {
      name: 'Сетка рисования траектории протяжки',
    });
    inlineSvg.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 220,
        bottom: 220,
        width: 220,
        height: 220,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    // Multi-plane switching: XZ -> XY -> ZY (add, nudge, edit, preserve 3rd axis, delete)
    const planeGroup = view.getByRole('group', {
      name: 'Плоскость редактирования траектории',
    });
    assert.ok(planeGroup);

    // Switch to XY (front view: +X right, +Y up, Z preserved)
    fireEvent.click(view.getByRole('button', { name: /XY/ }));
    assert.equal(
      view.container.querySelector('[data-testid="sketch-plane-badge"]')?.textContent,
      'XY'
    );
    const zPreservedInXY = Number(inlineZInput.value);
    const yBeforeXY = Number(inlineYInput.value);
    fireEvent.click(view.getByRole('button', { name: 'Сместить узел вверх' }));
    assert.ok(Number(inlineYInput.value) > yBeforeXY);
    assert.equal(Number(inlineZInput.value), zPreservedInXY);

    fireEvent.focus(inlineYInput);
    fireEvent.change(inlineYInput, { target: { value: '120' } });
    fireEvent.blur(inlineYInput);
    assert.equal(inlineYInput.value, '120');
    assert.equal(Number(inlineZInput.value), zPreservedInXY);

    // Insert & delete node in XY plane
    fireEvent.click(view.getByRole('button', { name: 'Узел' }));
    assert.equal(inlineNodeList.querySelectorAll('li').length, initialCount + 1);
    fireEvent.click(view.getByRole('button', { name: 'Удалить выбранный узел' }));
    assert.equal(inlineNodeList.querySelectorAll('li').length, initialCount);

    // Switch to ZY (side view: +Z right, +Y up, X preserved)
    fireEvent.click(view.getByRole('button', { name: /ZY/ }));
    assert.equal(
      view.container.querySelector('[data-testid="sketch-plane-badge"]')?.textContent,
      'ZY'
    );
    const xPreservedInZY = Number(inlineXInput.value);
    const zBeforeZY = Number(inlineZInput.value);
    fireEvent.click(view.getByRole('button', { name: 'Сместить узел вправо' }));
    assert.ok(Number(inlineZInput.value) > zBeforeZY);
    assert.equal(Number(inlineXInput.value), xPreservedInZY);

    // Add node via canvas click in ZY plane (preserves 3rd axis X) then delete it
    fireEvent.click(inlineSvg, { clientX: 180, clientY: 40 });
    assert.equal(inlineNodeList.querySelectorAll('li').length, initialCount + 1);
    fireEvent.click(view.getByRole('button', { name: 'Удалить выбранный узел' }));
    assert.equal(inlineNodeList.querySelectorAll('li').length, initialCount);

    // Switch to Вращение + путь (hybrid) -> Мышью and verify plane switcher is also exposed
    fireEvent.click(view.getByRole('button', { name: 'Вращение + путь' }));
    fireEvent.click(view.getByRole('button', { name: 'Мышью' }));
    assert.ok(
      view.getByRole('group', { name: 'Плоскость редактирования траектории' })
    );
    fireEvent.click(view.getByRole('button', { name: /XY/ }));
    assert.equal(
      view.container.querySelector('[data-testid="sketch-plane-badge"]')?.textContent,
      'XY'
    );

    // Switch to Фронтон (pediment) operator and verify controls & joint toggle
    fireEvent.click(view.getByRole('button', { name: 'Фронтон' }));
    assert.ok(view.getByLabelText('Ширина фронтона'));
    assert.ok(view.getByLabelText('Угол наклона ската'));
    assert.ok(view.getByRole('button', { name: 'Дентикулярный' }));
    assert.ok(view.getByRole('button', { name: 'Мутулярный' }));
    const vignolaBtn = view.getByRole('button', { name: 'Прямой стык (Vignola)' });
    const mitreBtn = view.getByRole('button', { name: 'Митре-соединение' });
    assert.equal(mitreBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(vignolaBtn.getAttribute('aria-pressed'), 'false');
    fireEvent.click(vignolaBtn);
    assert.equal(vignolaBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(mitreBtn.getAttribute('aria-pressed'), 'false');

    // 90-degree horizontal corner return depth controls
    assert.ok(view.getByLabelText('Глубина поворота по углам (90°)'));
    const returnNumInput = view.getByLabelText(
      'Величина поворота по углам (мм)'
    ) as HTMLInputElement;
    assert.ok(Number(returnNumInput.value) > 0);
    fireEvent.change(returnNumInput, { target: { value: '360' } });
    assert.equal(returnNumInput.value, '360');
    fireEvent.click(view.getByRole('button', { name: 'Без' }));
    assert.equal(returnNumInput.value, '0');
    fireEvent.click(view.getByRole('button', { name: '300' }));
    assert.equal(returnNumInput.value, '300');

    // Per-element pediment placement assignment inside "Элементы профиля" block
    assert.ok(
      view.getByText(/Выберите элемент в списке выше, чтобы задать свойство для фронтона/)
    );
    const pedElList = view.getByRole('list', {
      name: 'Список элементов исходного профиля',
    });
    const firstPedElBtn = pedElList.querySelector('button');
    assert.ok(firstPedElBtn);
    fireEvent.click(firstPedElBtn);

    const placementGroup = view.getByRole('group', {
      name: 'Размещение выбранного элемента во фронтоне',
    });
    assert.ok(placementGroup);
    const bothBtn = view.getByRole('button', { name: 'Верх/низ' });
    const topBtn = view.getByRole('button', { name: 'Верх' });
    const bottomBtn = view.getByRole('button', { name: 'Низ' });

    assert.equal(bothBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(topBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(bottomBtn.getAttribute('aria-pressed'), 'false');

    fireEvent.click(topBtn);
    assert.equal(topBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(bothBtn.getAttribute('aria-pressed'), 'false');
    assert.ok(view.getByText('Только под углом наклона ската'));

    fireEvent.click(bottomBtn);
    assert.equal(bottomBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(view.getByText('Только горизонтально'));

    const resetAllBtn = view.getByRole('button', { name: 'Всё Верх/низ' });
    fireEvent.click(resetAllBtn);
    assert.equal(bothBtn.getAttribute('aria-pressed'), 'true');

    // 2-edge coplanar tympanum controls in Pediment mode
    assert.ok(view.getByText('Тимпан по 2 рёбрам'));
    assert.ok(view.getByText('0/2 рёбер'));
    const pickEdgesBtn = view.getByRole('button', { name: 'Выбрать рёбра' });
    assert.equal(pickEdgesBtn.getAttribute('aria-pressed'), 'false');
    const createTympBtn = view.getByRole('button', {
      name: 'Тимпан',
    }) as HTMLButtonElement;
    assert.equal(createTympBtn.disabled, true);
    fireEvent.click(pickEdgesBtn);
    assert.equal(pickEdgesBtn.getAttribute('aria-pressed'), 'true');

    // Single-edge sloped drip controls in Pediment mode (mutually exclusive with 2-edge pick)
    assert.ok(view.getByText('Наклонный слезник'));
    assert.ok(view.getByText('0/1 ребро'));
    const pickDripBtn = view.getByRole('button', { name: 'Выбрать ребро' });
    assert.equal(pickDripBtn.getAttribute('aria-pressed'), 'false');
    const createDripBtn = view.getByRole('button', {
      name: 'Создать',
    }) as HTMLButtonElement;
    assert.equal(createDripBtn.disabled, true);
    fireEvent.click(pickDripBtn);
    assert.equal(pickDripBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(pickEdgesBtn.getAttribute('aria-pressed'), 'false');
  });

  it('displays and removes created custom tympanums in Pediment mode', () => {
    function TympanumSeeder() {
      const { setThreeDState } = useCadSession();
      return React.createElement(
        'button',
        {
          type: 'button',
          onClick: () =>
            setThreeDState((prev) => ({
              ...prev,
              operator: 'pediment',
              pediment: {
                ...prev.pediment,
                tympanums: [
                  {
                    id: 'seed_tymp_1',
                    edgeA: {
                      a: { x: -400, y: 120, z: 0 },
                      b: { x: 0, y: 300, z: 0 },
                    },
                    edgeB: {
                      a: { x: 0, y: 300, z: 0 },
                      b: { x: 400, y: 120, z: 0 },
                    },
                  },
                ],
              },
            })),
        },
        'Seed tympanum'
      );
    }

    const view = render(
      React.createElement(
        CadSessionProvider,
        null,
        React.createElement(TympanumSeeder),
        React.createElement(ThreeDViewer)
      )
    );

    fireEvent.click(view.getByRole('button', { name: 'Seed tympanum' }));

    const tympList = view.getByRole('list', {
      name: 'Список созданных тимпанов',
    });
    assert.ok(tympList);
    assert.ok(view.getByText(/Тимпан #1/));

    const deleteBtn = view.getByRole('button', { name: 'Удалить тимпан 1' });
    fireEvent.click(deleteBtn);
    assert.equal(
      view.queryByRole('list', { name: 'Список созданных тимпанов' }),
      null
    );
  });

  it('displays, edits angle and distance, and removes created sloped drips in Pediment mode', () => {
    function DripSeeder() {
      const { setThreeDState } = useCadSession();
      return React.createElement(
        'button',
        {
          type: 'button',
          onClick: () =>
            setThreeDState((prev) => ({
              ...prev,
              operator: 'pediment',
              pediment: {
                ...prev.pediment,
                returnDepthMm: 220,
                slopedDrips: [
                  {
                    id: 'seed_drip_1',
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
            })),
        },
        'Seed sloped drip'
      );
    }

    const view = render(
      React.createElement(
        CadSessionProvider,
        null,
        React.createElement(DripSeeder),
        React.createElement(ThreeDViewer)
      )
    );

    fireEvent.click(view.getByRole('button', { name: 'Seed sloped drip' }));

    const dripList = view.getByRole('list', {
      name: 'Список созданных слезников',
    });
    assert.ok(dripList);
    assert.ok(view.getByText(/Слезник #1/));

    const angleInput = view.getByLabelText(
      'Угол наклона слезника 1 (°)'
    ) as HTMLInputElement;
    assert.equal(angleInput.value, '15');
    fireEvent.change(angleInput, { target: { value: '25' } });
    assert.equal(angleInput.value, '25');

    const distInput = view.getByLabelText(
      'Расстояние слезника 1 (мм)'
    ) as HTMLInputElement;
    assert.equal(distInput.value, '220');
    fireEvent.change(distInput, { target: { value: '310' } });
    assert.equal(distInput.value, '310');

    const flipBtn = view.getByRole('button', {
      name: 'Сменить сторону слезника 1',
    });
    fireEvent.click(flipBtn);

    const deleteBtn = view.getByRole('button', { name: 'Удалить слезник 1' });
    fireEvent.click(deleteBtn);
    assert.equal(
      view.queryByRole('list', { name: 'Список созданных слезников' }),
      null
    );
  });

  it('displays attached source inside selected element info card only when bound to the line/element', () => {
    function SourceSeeder() {
      const { setHistory, setThreeDState } = useCadSession();
      return React.createElement(
        'button',
        {
          type: 'button',
          onClick: () => {
            setThreeDState((prev) => ({
              ...prev,
              selectedAssemblyId: null,
            }));
            setHistory((prev) => ({
              ...prev,
              present: {
                ...prev.present,
                elements: [
                  {
                    id: 'line_with_source',
                    name: 'polochka',
                    args: { length: ['part', '*', 2] },
                    source: {
                      printed: {
                        title: 'Правило пяти ордеров архитектуры',
                        responsibility: 'Джакомо Бароцци да Виньола',
                        pages: 'Табл. IV',
                      },
                      urls: [
                        {
                          url: 'https://example.org/vignola-pl-4',
                          description: 'Скан таблицы IV',
                        },
                        {
                          url: 'javascript:alert(1)',
                          description: 'Небезопасная ссылка',
                        },
                      ],
                    },
                  },
                  {
                    id: 'line_without_source',
                    name: 'polochka',
                    args: { length: ['part', '*', 1] },
                  },
                ],
              },
            }));
          },
        },
        'Seed sources'
      );
    }

    const view = render(
      React.createElement(
        CadSessionProvider,
        null,
        React.createElement(SourceSeeder),
        React.createElement(ThreeDViewer)
      )
    );

    fireEvent.click(view.getByRole('button', { name: 'Seed sources' }));

    const elList = view.getByRole('list', {
      name: 'Список элементов исходного профиля',
    });
    const elButtons = Array.from(elList.querySelectorAll('button'));
    assert.equal(elButtons.length, 2);

    // 1. Line without bound source: source block must NOT render
    fireEvent.click(elButtons[1]);
    const noSourceCard = view.getByRole('region', {
      name: 'Информация о выбранном элементе профиля',
    });
    assert.ok(noSourceCard);
    assert.equal(
      view.queryByLabelText('Источник выбранного элемента'),
      null
    );

    // 2. Line with bound source: source block renders printed metadata + safe external link only
    fireEvent.click(elButtons[0]);
    const sourceRegion = view.getByLabelText('Источник выбранного элемента');
    assert.ok(sourceRegion);
    assert.ok(view.getByText('Источник'));
    assert.ok(view.getByText('Правило пяти ордеров архитектуры'));
    assert.ok(view.getByText(/Джакомо Бароцци да Виньола/));
    assert.ok(view.getByText(/Табл\. IV/));

    const safeLink = view.getByRole('link', {
      name: 'Скан таблицы IV',
    }) as HTMLAnchorElement;
    assert.equal(safeLink.getAttribute('href'), 'https://example.org/vignola-pl-4');
    assert.equal(safeLink.getAttribute('target'), '_blank');

    // Non-http(s) entry must NOT render as an anchor link
    assert.equal(
      view.queryByRole('link', { name: 'Небезопасная ссылка' }),
      null
    );
    assert.ok(view.getByText('Небезопасная ссылка'));
  });

  it('displays glossary (i) info icon and tooltip inside selected element card only when bound to primitive, base element, molding, or construction', () => {
    function TermSeeder() {
      const { setDataset, setHistory, setThreeDState } = useCadSession();
      return React.createElement(
        'button',
        {
          type: 'button',
          onClick: () => {
            setThreeDState((prev) => ({
              ...prev,
              selectedAssemblyId: null,
            }));
            setDataset((prev) => ({
              ...prev,
              custom_kabluk: {
                level: 0,
                label: 'Профиль заказной',
                semanticTermId: 'kabluchok',
                args: ['part'],
                parts: [{ name: 'polochka', args: { length: ['part', '*', 2] } }],
              },
            }));
            const seededElements: ConstructorElement[] = [
              {
                id: 'bare_line',
                name: 'line',
                args: { width: 0, height: ['part', '*', 2] },
              },
              {
                id: 'custom_with_term',
                name: 'custom_kabluk',
                args: { part: 'part' },
              },
              {
                id: 'group_architrave',
                name: 'tuskanskiy_arhitrav',
                label: 'Архитрав тосканский',
                libraryKey: 'tuskanskiy_arhitrav',
                isGroup: true,
                args: {},
                children: [
                  {
                    id: 'line_in_architrave',
                    name: 'line',
                    args: { width: ['part', '*', -1], height: 0 },
                  },
                ],
              },
            ];
            setHistory((prev) => ({
              ...prev,
              present: {
                ...prev.present,
                elements: seededElements,
              },
            }));
          },
        },
        'Seed terms'
      );
    }

    const view = render(
      React.createElement(
        CadSessionProvider,
        null,
        React.createElement(TermSeeder),
        React.createElement(ThreeDViewer)
      )
    );

    fireEvent.click(view.getByRole('button', { name: 'Seed terms' }));

    const elList = view.getByRole('list', {
      name: 'Список элементов исходного профиля',
    });
    const elButtons = Array.from(elList.querySelectorAll('button'));
    assert.equal(elButtons.length, 3);

    // 1. Bare line with no bound term: no (i) glossary link in card
    fireEvent.click(elButtons[0]);
    const bareCard = view.getByRole('region', {
      name: 'Информация о выбранном элементе профиля',
    });
    assert.equal(bareCard.querySelector('a[href^="/terms?term="]'), null);

    // 2. Custom base element with semanticTermId -> (i) link + hover tooltip
    fireEvent.click(elButtons[1]);
    const customCard = view.getByRole('region', {
      name: 'Информация о выбранном элементе профиля',
    });
    const kablukLink = customCard.querySelector(
      'a[href="/terms?term=kabluchok"]'
    ) as HTMLAnchorElement | null;
    assert.ok(kablukLink);
    assert.equal(kablukLink.textContent?.trim(), 'i');
    fireEvent.mouseEnter(kablukLink);
    assert.ok(view.getByRole('tooltip'));
    assert.ok(view.getByText(/Нажмите, чтобы открыть в словаре/));
    fireEvent.mouseLeave(kablukLink);
    assert.equal(view.queryByRole('tooltip'), null);

    // 3. Line inside grouped construction/molding (tuskanskiy_arhitrav) -> inherits architrave term
    fireEvent.click(elButtons[2]);
    const groupCard = view.getByRole('region', {
      name: 'Информация о выбранном элементе профиля',
    });
    const archLink = groupCard.querySelector(
      'a[href="/terms?term=architrave"]'
    ) as HTMLAnchorElement | null;
    assert.ok(archLink);
  });

  it('picks visible horizontal pediment edges reliably under perspective and rejects sloped edges when horizontalOnly=true', () => {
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
    const pediment = buildPedimentMesh(profile, {
      pedimentWidth: 1600,
      pedimentAngle: 22.5,
      jointMode: 'mitre',
      returnDepthMm: 220,
      lodLevel: 'mid',
    });

    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(pediment.positions, 3)
    );
    geo.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(pediment.normals, 3)
    );
    geo.setIndex(new THREE.BufferAttribute(pediment.indices, 1));
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
    mesh.updateMatrixWorld(true);

    const width = 1200;
    const height = 800;
    const camera = new THREE.PerspectiveCamera(45, width / height, 1, 20000);
    camera.position.set(1100, 750, 1400);
    camera.lookAt(0, 350, 0);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();

    const edges = pediment.edgePositions!;
    assert.ok(edges && edges.length >= 6);

    const projectToScreen = (p: THREE.Vector3) => {
      const proj = p.clone().project(camera);
      return {
        px: (proj.x * 0.5 + 0.5) * width,
        py: (-proj.y * 0.5 + 0.5) * height,
      };
    };

    // Collect frontmost visible horizontal edges (longest horizontal edges on front face)
    const horizEdges: Array<{ a: THREE.Vector3; b: THREE.Vector3; len: number }> = [];
    const slopedEdges: Array<{ a: THREE.Vector3; b: THREE.Vector3; len: number }> = [];
    for (let i = 0; i + 5 < edges.length; i += 6) {
      const a = new THREE.Vector3(edges[i], edges[i + 1], edges[i + 2]);
      const b = new THREE.Vector3(edges[i + 3], edges[i + 4], edges[i + 5]);
      const len = a.distanceTo(b);
      if (isHorizontalEdge3D(a, b)) {
        horizEdges.push({ a, b, len });
      } else if (Math.abs(b.y - a.y) > 40 && Math.abs(b.x - a.x) > 40) {
        slopedEdges.push({ a, b, len });
      }
    }

    horizEdges.sort((e1, e2) => Math.max(e2.a.z, e2.b.z) - Math.max(e1.a.z, e1.b.z) || e2.len - e1.len);
    slopedEdges.sort((e1, e2) => Math.max(e2.a.z, e2.b.z) - Math.max(e1.a.z, e1.b.z) || e2.len - e1.len);

    assert.ok(horizEdges.length > 0);
    assert.ok(slopedEdges.length > 0);

    // Probe midpoints and off-center points along the top front horizontal edges
    const frontHoriz = horizEdges.filter((e) => e.len > 1000).slice(0, 3);
    assert.ok(frontHoriz.length > 0);
    for (const edge of frontHoriz) {
      for (const t of [0.25, 0.5, 0.75]) {
        const pt = new THREE.Vector3().lerpVectors(edge.a, edge.b, t);
        const { px, py } = projectToScreen(pt);
        const picked = pickPedimentEdgeFromScreenPos({
          edges,
          camera,
          viewportWidth: width,
          viewportHeight: height,
          px,
          py,
          mesh,
          horizontalOnly: true,
        });
        assert.ok(picked, `Expected horizontal edge pick at t=${t}`);
        assert.equal(isHorizontalEdge3D(picked.a, picked.b), true);
      }
    }

    // Probing sloped raking edges with horizontalOnly=true must NEVER return a non-horizontal edge
    const frontSloped = slopedEdges.filter((e) => e.len > 400).slice(0, 2);
    assert.ok(frontSloped.length > 0);
    for (const sEdge of frontSloped) {
      const mid = new THREE.Vector3().lerpVectors(sEdge.a, sEdge.b, 0.5);
      const { px, py } = projectToScreen(mid);
      const pickedHorizOnly = pickPedimentEdgeFromScreenPos({
        edges,
        camera,
        viewportWidth: width,
        viewportHeight: height,
        px,
        py,
        mesh,
        horizontalOnly: true,
      });
      if (pickedHorizOnly) {
        assert.equal(isHorizontalEdge3D(pickedHorizOnly.a, pickedHorizOnly.b), true);
      }

      // Meanwhile horizontalOnly=false (2-edge tympanum mode) picks the sloped edge cleanly
      const pickedAny = pickPedimentEdgeFromScreenPos({
        edges,
        camera,
        viewportWidth: width,
        viewportHeight: height,
        px,
        py,
        mesh,
        horizontalOnly: false,
      });
      assert.ok(pickedAny, 'Expected sloped edge pick when horizontalOnly=false');
    }

    geo.dispose();
  });

  it('renders and updates controls for the Opening ("Проем") 3D operator', () => {
    const view = render(
      React.createElement(
        CadSessionProvider,
        null,
        React.createElement(ThreeDViewer)
      )
    );

    const openingBtn = view.getByRole('button', { name: 'Проем' });
    fireEvent.click(openingBtn);

    // Default U-vertical mode and presets
    const uShapeBtn = view.getByRole('button', { name: 'П-образный' });
    assert.equal(uShapeBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(view.getByLabelText('Профиль наличника'));

    const widthInput = view.getByLabelText('Ширина проема (мм)') as HTMLInputElement;
    const heightInput = view.getByLabelText('Высота проема (мм)') as HTMLInputElement;
    assert.equal(widthInput.value, '900');
    assert.equal(heightInput.value, '1500');

    // Preset Door 800x2100
    fireEvent.click(view.getByRole('button', { name: 'Дверь 800×2100' }));
    assert.equal(widthInput.value, '800');
    assert.equal(heightInput.value, '2100');

    // Arched mode reveals arch rise input + R = W/2 quick button
    fireEvent.click(view.getByRole('button', { name: 'Арочный' }));
    const archInput = view.getByLabelText('Подъём арки (мм)') as HTMLInputElement;
    fireEvent.click(view.getByRole('button', { name: 'R = W/2' }));
    assert.equal(archInput.value, '400');

    // Custom path renders interactive SketchPad defaulting to XY vertical plane
    fireEvent.click(view.getByRole('button', { name: 'Свой путь' }));
    assert.equal(
      view.getByRole('button', { name: /XY/ }).getAttribute('aria-pressed'),
      'true'
    );
    assert.ok(view.getByText('Замкнуть контур пути'));

    // Profile-to-path binding controls
    const outerAnchorBtn = view.getByRole('button', { name: 'Внеш.' });
    fireEvent.click(outerAnchorBtn);
    assert.equal(outerAnchorBtn.getAttribute('aria-pressed'), 'true');

    const rotInput = view.getByLabelText('Поворот сечения (°)') as HTMLInputElement;
    fireEvent.click(view.getByRole('button', { name: '90°' }));
    assert.equal(rotInput.value, '90');

    const mirrorBtn = view.getByRole('button', { name: 'Зеркально' });
    fireEvent.click(mirrorBtn);
    assert.equal(mirrorBtn.getAttribute('aria-pressed'), 'true');

    const offsetOutward = view.getByLabelText('Смещение от пути (мм)') as HTMLInputElement;
    fireEvent.change(offsetOutward, { target: { value: '25' } });
    assert.equal(offsetOutward.value, '25');

    const offsetZ = view.getByLabelText('Вынос от стены Z (мм)') as HTMLInputElement;
    fireEvent.change(offsetZ, { target: { value: '15' } });
    assert.equal(offsetZ.value, '15');

    // "Путь=точки привязки" pins the path line to the 2D profile anchor point and resets offsets to 0
    const alignPathBtn = view.getByRole('button', { name: 'Путь=точки привязки' });
    assert.equal(alignPathBtn.getAttribute('aria-pressed'), 'false');
    fireEvent.click(alignPathBtn);
    assert.equal(alignPathBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(outerAnchorBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(offsetOutward.value, '0');
    assert.equal(offsetZ.value, '0');
    assert.ok(view.getByText('Линия пути совмещена с точкой привязки 2D-профиля.'));

    // Switching back to Внеш. unpins Путь=точки привязки
    fireEvent.click(outerAnchorBtn);
    assert.equal(alignPathBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(outerAnchorBtn.getAttribute('aria-pressed'), 'true');

    const depthInput = view.getByLabelText('Вынос профиля (мм)') as HTMLInputElement;
    const widthSectionInput = view.getByLabelText('Ширина планки (мм)') as HTMLInputElement;
    const initialDepth = Number(depthInput.value);
    const initialSectionW = Number(widthSectionInput.value);
    const nextDepth = initialDepth === 80 ? 120 : 80;
    fireEvent.change(depthInput, { target: { value: String(nextDepth) } });
    assert.equal(depthInput.value, String(nextDepth));
    const expectedSectionW = (initialSectionW * nextDepth) / initialDepth;
    assert.ok(
      Math.abs(Number(widthSectionInput.value) - expectedSectionW) <= 1.5,
      `Expected proportional scaling (${widthSectionInput.value} vs ${expectedSectionW})`
    );

    // Sandrik ("Сандрик") batch multi-select creation + single-element inspector toggle
    assert.ok(view.getByRole('group', { name: 'Элементы со свойством Сандрик' }));
    const sandrikCreatorBtn = view
      .getAllByRole('button', { name: 'Сандрик' })
      .find((btn) => btn.hasAttribute('aria-expanded'));
    assert.ok(sandrikCreatorBtn, 'Expected Сандрик creator button');
    fireEvent.click(sandrikCreatorBtn);

    const sandrikPicker = view.getByRole('group', {
      name: 'Выбор элементов для Сандрика',
    });
    const sandrikCheckboxes = Array.from(
      sandrikPicker.querySelectorAll('input[type="checkbox"]')
    ) as HTMLInputElement[];
    assert.ok(sandrikCheckboxes.length >= 3, 'Expected multiple profile checkboxes for Сандрик');

    const clearSandrikDraftBtn = view.queryByRole('button', { name: 'Снять' });
    if (clearSandrikDraftBtn) fireEvent.click(clearSandrikDraftBtn);
    fireEvent.click(sandrikCheckboxes[0]);
    fireEvent.click(sandrikCheckboxes[1]);
    fireEvent.click(
      view.getByRole('button', { name: /Присвоить «Сандрик» \(2\)/ })
    );

    const sandrikGroupAfter = view.getByRole('group', {
      name: 'Элементы со свойством Сандрик',
    });
    assert.equal(
      sandrikGroupAfter.querySelectorAll('button[aria-pressed="true"]').length,
      2
    );

    fireEvent.click(view.getByRole('button', { name: 'Сбросить сандрик' }));
    assert.equal(
      sandrikGroupAfter.querySelectorAll('button[aria-pressed="true"]').length,
      0
    );

    const elementsList = view.getByRole('list', {
      name: 'Список элементов исходного профиля',
    });
    const firstElementBtn = elementsList.querySelector('button');
    assert.ok(firstElementBtn, 'Expected at least one profile element button');
    fireEvent.click(firstElementBtn);

    const openingPropGroup = view.getByRole('group', {
      name: 'Свойство выбранного элемента в проёме',
    });
    const propQueries = within(openingPropGroup);
    const normalPropBtn = propQueries.getByRole('button', { name: 'Обычный' });
    const sandrikPropBtn = propQueries.getByRole('button', { name: 'Сандрик' });
    assert.equal(normalPropBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(sandrikPropBtn.getAttribute('aria-pressed'), 'false');

    fireEvent.click(sandrikPropBtn);
    assert.equal(sandrikPropBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(normalPropBtn.getAttribute('aria-pressed'), 'false');
    assert.ok(view.getByRole('button', { name: 'Убрать сандрик' }));

    fireEvent.click(view.getByRole('button', { name: 'Сбросить сандрик' }));
    assert.equal(sandrikPropBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(normalPropBtn.getAttribute('aria-pressed'), 'true');

    // Подоконник ("Window Sill") creation button + multi-element batch assignment + edge overhang
    const sillCreatorBtn = view
      .getAllByRole('button', { name: 'Подоконник' })
      .find((btn) => btn.hasAttribute('aria-expanded'));
    assert.ok(sillCreatorBtn, 'Expected Подоконник creator button');
    fireEvent.click(sillCreatorBtn);

    const sillPicker = view.getByRole('group', {
      name: 'Выбор элементов для Подоконника',
    });
    const sillCheckboxes = Array.from(
      sillPicker.querySelectorAll('input[type="checkbox"]')
    ) as HTMLInputElement[];
    assert.ok(sillCheckboxes.length >= 3, 'Expected multiple profile checkboxes for Подоконник');

    // Clear preselected and check the last two profile elements at once
    const clearDraftBtn = view.queryByRole('button', { name: 'Снять' });
    if (clearDraftBtn) fireEvent.click(clearDraftBtn);
    fireEvent.click(sillCheckboxes[sillCheckboxes.length - 2]);
    fireEvent.click(sillCheckboxes[sillCheckboxes.length - 1]);

    const applySillBtn = view.getByRole('button', {
      name: /Присвоить «Подоконник» \(2\)/,
    });
    fireEvent.click(applySillBtn);

    const sillGroupAfter = view.getByRole('group', {
      name: 'Элементы со свойством Подоконник',
    });
    const pressedSillButtons = Array.from(
      sillGroupAfter.querySelectorAll('button[aria-pressed="true"]')
    );
    assert.equal(pressedSillButtons.length, 2);

    const overhangInput = view.getByLabelText(
      'Вынос подоконника по краям (мм)'
    ) as HTMLInputElement;
    assert.equal(overhangInput.value, '50');
    fireEvent.change(overhangInput, { target: { value: '110' } });
    assert.equal(overhangInput.value, '110');

    const sillOffsetYInput = view.getByLabelText(
      'Смещение подоконника по вертикали (мм)'
    ) as HTMLInputElement;
    assert.equal(sillOffsetYInput.value, '0');
    fireEvent.change(sillOffsetYInput, { target: { value: '-25' } });
    assert.equal(sillOffsetYInput.value, '-25');
    fireEvent.click(
      view.getByRole('button', { name: 'Сбросить смещение подоконника по вертикали' })
    );
    assert.equal(sillOffsetYInput.value, '0');

    fireEvent.click(view.getByRole('button', { name: 'Сбросить подоконник' }));
    assert.equal(
      sillGroupAfter.querySelectorAll('button[aria-pressed="true"]').length,
      0
    );
  });
});


