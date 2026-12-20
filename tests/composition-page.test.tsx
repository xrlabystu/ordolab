import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React from 'react';
import CadSessionProvider, { useCadSession } from '../components/CadSessionProvider';
import CompositionStudio from '../components/CompositionStudio';
import ThreeDViewer from '../app/3d/ThreeDViewer';

let dom: JSDOM | null = null;
let cleanup!: typeof import('@testing-library/react').cleanup;
let fireEvent!: typeof import('@testing-library/react').fireEvent;
let render!: typeof import('@testing-library/react').render;

describe('/composition CompositionStudio UI & 3D Sweep integration', () => {
  beforeEach(async () => {
    dom = new JSDOM('<!doctype html><html><body class="dark"></body></html>', {
      url: 'http://localhost:3000/composition',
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
    if (!('navigator' in globalThis)) {
      Object.defineProperty(globalThis, 'navigator', {
        value: win.navigator,
        configurable: true,
      });
    }
    if (!render) {
      ({ cleanup, fireEvent, render } = await import('@testing-library/react'));
    }
  });

  afterEach(() => {
    cleanup?.();
    dom?.window.close();
    dom = null;
  });

  it('renders projection switchers, primitive tools, grouping/metadata controls, JSON modals, and exports trajectory to 3D Sweep', () => {
    let latestThreeDCustomPointsLen = 0;
    let latestOperator = '';

    function SessionProbe() {
      const { threeDState } = useCadSession();
      latestThreeDCustomPointsLen = threeDState.sweep.customPoints.length;
      latestOperator = threeDState.operator;
      return React.createElement('span', {
        'data-testid': 'probe-sweep-len',
        'data-op': threeDState.operator,
        'data-len': String(threeDState.sweep.customPoints.length),
      });
    }

    const view = render(
      React.createElement(
        CadSessionProvider,
        null,
        React.createElement(CompositionStudio),
        React.createElement(SessionProbe)
      )
    );

    // Projection buttons: XY, XZ, ZY, 3D-вид
    const xyBtn = view.getByRole('button', { name: 'XY (спереди)' });
    const zyBtn = view.getByRole('button', { name: 'ZY (сбоку)' });
    const view3DBtn = view.getByRole('button', { name: '3D-вид' });

    fireEvent.click(xyBtn);
    assert.equal(xyBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(view.getByRole('img', { name: /XY \(спереди\)/i }));

    fireEvent.click(zyBtn);
    assert.equal(zyBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(view.getByRole('img', { name: /ZY \(сбоку\)/i }));

    fireEvent.click(view3DBtn);
    assert.equal(view3DBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(view.getByRole('img', { name: 'Пространственный 3D-вид композиции' }));

    // Switch back to XZ for 2D drafting controls
    fireEvent.click(view.getByRole('button', { name: 'XZ (сверху)' }));

    // All requested primitive tools are available
    for (const toolLabel of [
      'Отрезок',
      'Кривая',
      'Полилиния',
      'Окружность',
      'Привязка',
      'Линия симм.',
      'Плоск. симм.',
      'Вспомогат.',
      'Размер',
    ]) {
      assert.ok(view.getByRole('button', { name: toolLabel }));
    }

    // Edit primitive name & tag
    const primNameInput = view.getByLabelText('Имя примитива') as HTMLInputElement;
    fireEvent.change(primNameInput, { target: { value: 'Главный прогон' } });
    assert.equal(primNameInput.value, 'Главный прогон');

    const primTagInput = view.getByLabelText('Тег примитива') as HTMLInputElement;
    fireEvent.change(primTagInput, { target: { value: 'карниз-верх' } });
    assert.equal(primTagInput.value, 'карниз-верх');

    // Check first primitive and group it
    const checkboxes = view.getAllByRole('checkbox', { name: /^Отметить / });
    fireEvent.click(checkboxes[0]);
    fireEvent.click(view.getByRole('button', { name: /Объединить в группу/ }));
    assert.ok(view.getByLabelText('Имя группы'));

    // Open Export JSON modal & verify JSON envelope
    fireEvent.click(view.getByRole('button', { name: 'Экспорт JSON' }));
    const exportTextarea = view.getByLabelText('JSON экспорта композиции') as HTMLTextAreaElement;
    assert.ok(exportTextarea.value.includes('ordolab_composition'));
    assert.ok(exportTextarea.value.includes('Главный прогон'));
    fireEvent.click(view.getByRole('dialog').querySelector('button')!);

    // Export trajectory directly to 3D Sweep
    const sendLink = view.getByRole('link', { name: 'Импортировать в траекторию протяжки' });
    fireEvent.click(sendLink);
    assert.equal(latestOperator, 'sweep');
    assert.ok(latestThreeDCustomPointsLen >= 4);

    // Library tab: merge second template into current composition
    fireEvent.click(view.getByRole('button', { name: /^Композиции · / }));
    const mergeButtons = view.getAllByRole('button', { name: 'Объединить' });
    assert.ok(mergeButtons.length >= 2);
    fireEvent.click(mergeButtons[1]);
    assert.ok(view.getByText(/объединена с текущей/i));
  });

  it('imports a composition directly into Sweep trajectory inside ThreeDViewer (/3d)', () => {
    const view = render(
      React.createElement(CadSessionProvider, null, React.createElement(ThreeDViewer))
    );

    const sweepBtn = view.getByRole('button', { name: 'Протяжка' });
    fireEvent.click(sweepBtn);

    const selectComp = view.getByLabelText('Выбрать композицию для траектории протяжки') as HTMLSelectElement;
    assert.ok(selectComp.options.length >= 2);

    const importBtn = view.getByRole('button', { name: 'Импортировать композицию в траекторию' });
    fireEvent.click(importBtn);

    assert.ok(view.getByText(/Импортировано: \d+ точек/));
  });

  it('selects primitives directly in 3D view and binds/synchronizes symmetry clones', () => {
    const view = render(
      React.createElement(CadSessionProvider, null, React.createElement(CompositionStudio))
    );

    // Switch to 3D view
    fireEvent.click(view.getByRole('button', { name: '3D-вид' }));
    const svg = view.getByRole('img', { name: 'Пространственный 3D-вид композиции' });
    // Mock bounding rect to match rendered viewBox so clientToScreen maps coordinates 1:1
    const [, , vbW, vbH] = (svg.getAttribute('viewBox') ?? '0 0 760 520')
      .split(' ')
      .map(Number);
    svg.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: vbW,
        height: vbH,
        right: vbW,
        bottom: vbH,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    // Pick a rendered anchor circle in 3D view (default template has anchor "Точка начала пути")
    const anchorText = Array.from(svg.querySelectorAll('text')).find(
      (el) => el.textContent === 'Точка начала пути'
    );
    assert.ok(anchorText);
    const anchorCircle = anchorText.previousElementSibling as SVGCircleElement;
    assert.ok(anchorCircle);
    const cx = Number(anchorCircle.getAttribute('cx'));
    const cy = Number(anchorCircle.getAttribute('cy'));
    assert.ok(Number.isFinite(cx) && Number.isFinite(cy));

    fireEvent.click(svg, { clientX: cx, clientY: cy });
    const nameInput = view.getByLabelText('Имя примитива') as HTMLInputElement;
    assert.equal(nameInput.value, 'Точка начала пути');

    // Shift+click selects the anchor into multi-select checkboxes too
    fireEvent.click(svg, { clientX: cx, clientY: cy, shiftKey: true });
    const anchorCheckbox = view.getByRole('checkbox', {
      name: 'Отметить Точка начала пути',
    }) as HTMLInputElement;
    assert.equal(anchorCheckbox.checked, true);

    // Bind selected element to symmetry plane in the default template
    const bindBtn = view.getByRole('button', { name: /Привязать к плоскостям/ });
    fireEvent.click(bindBtn);
    assert.ok(view.getByText(/создано синхронных клонов: 1/i));

    // Verify source shows "Источник" and clone exists in list
    assert.ok(view.getByText('Источник'));
    const cloneBtn = view.getByRole('button', { name: /^Точка начала пути \(сим\./ });
    assert.ok(cloneBtn);

    // Edit source X coordinate from -240 to -150 -> clone updates to +150
    const xInput = view.getByLabelText('Центр / позиция X') as HTMLInputElement;
    fireEvent.change(xInput, { target: { value: '-150' } });

    fireEvent.click(cloneBtn);
    assert.ok(view.getByText('Клон'));
    const cloneXInput = view.getByLabelText('Центр / позиция X') as HTMLInputElement;
    assert.equal(cloneXInput.value, '150');

    // Edit clone X coordinate to 300 -> source updates to -300
    fireEvent.change(cloneXInput, { target: { value: '300' } });
    fireEvent.click(view.getByRole('button', { name: /^(?!.*\(сим\.)Точка начала пути/ }));
    const sourceXAfter = view.getByLabelText('Центр / позиция X') as HTMLInputElement;
    assert.equal(sourceXAfter.value, '-300');

    // Unbind and remove clones
    fireEvent.click(view.getByRole('button', { name: 'Удалить клоны' }));
    assert.ok(view.getByText(/клоны удалены/i));
  });

  it('edits composition metadata and sources inside Export JSON modal and persists them into JSON', () => {
    const view = render(
      React.createElement(CadSessionProvider, null, React.createElement(CompositionStudio))
    );

    fireEvent.click(view.getByRole('button', { name: 'Экспорт JSON' }));
    const nameInput = view.getByLabelText('Название для экспорта JSON') as HTMLInputElement;
    const descInput = view.getByLabelText('Описание для экспорта JSON') as HTMLTextAreaElement;
    const titleInput = view.getByLabelText('Основное заглавие для экспорта JSON') as HTMLInputElement;

    fireEvent.change(nameInput, { target: { value: 'Тест траекторий с источником' } });
    fireEvent.change(descInput, { target: { value: 'Два независимых пути' } });
    fireEvent.change(titleInput, { target: { value: 'Трактат Виньолы' } });

    const jsonArea = view.getByLabelText('JSON экспорта композиции') as HTMLTextAreaElement;
    assert.ok(jsonArea.value.includes('Тест траекторий с источником'));
    assert.ok(jsonArea.value.includes('Два независимых пути'));
    assert.ok(jsonArea.value.includes('Трактат Виньолы'));

    fireEvent.click(view.getByRole('button', { name: 'Сохранить сведения' }));
    assert.ok(view.getByText(/Метаданные композиции .* сохранены/i));
  });

  it('manages independent composition paths in /3d Sweep: assign profile, adjust offset/angle, delete and restore primary path', () => {
    const view = render(
      React.createElement(CadSessionProvider, null, React.createElement(ThreeDViewer))
    );

    // Switch to Sweep
    fireEvent.click(view.getByRole('button', { name: 'Протяжка' }));

    // Delete and restore single primary path
    fireEvent.click(view.getByRole('button', { name: /Удалить путь/ }));
    assert.ok(view.getByRole('button', { name: /Восстановить путь/ }));
    fireEvent.click(view.getByRole('button', { name: /Восстановить путь/ }));
    assert.ok(view.getByRole('button', { name: /Удалить путь/ }));

    // Import default composition into independent paths
    fireEvent.click(view.getByRole('button', { name: 'Импортировать композицию в траекторию' }));
    assert.ok(view.getByText(/отд\. путей/));

    // Per-path profile selector includes session drafting profile and library primitives
    const profileSelect = view.getByLabelText('Профиль для выделенного пути') as HTMLSelectElement;
    assert.ok(profileSelect.options.length > 2);
    const altOption = Array.from(profileSelect.options).find(
      (opt) => opt.value && opt.value !== '__session__'
    );
    assert.ok(altOption);
    fireEvent.change(profileSelect, { target: { value: altOption.value } });
    assert.equal(profileSelect.value, altOption.value);

    // Offset X, Y and Angle controls
    const offX = view.getByLabelText('Смещение профиля X для пути') as HTMLInputElement;
    const offY = view.getByLabelText('Смещение профиля Y для пути') as HTMLInputElement;
    const ang = view.getByLabelText('Угол поворота профиля для пути') as HTMLInputElement;
    fireEvent.change(offX, { target: { value: '25' } });
    fireEvent.change(offY, { target: { value: '-10' } });
    fireEvent.change(ang, { target: { value: '45' } });
    assert.equal(offX.value, '25');
    assert.equal(offY.value, '-10');
    assert.equal(ang.value, '45');

    // Reset transform
    fireEvent.click(view.getByRole('button', { name: /Сброс \(0, 0, 0°\)/ }));
    assert.equal(offX.value, '0');
    assert.equal(offY.value, '0');
    assert.equal(ang.value, '0');

    // Delete one path from list
    const delPathBtns = view.getAllByRole('button', { name: /^Удалить путь / });
    const initialCount = delPathBtns.length;
    assert.ok(initialCount >= 1);
    fireEvent.click(delPathBtns[0]);
    const remainingDelBtns = view.queryAllByRole('button', { name: /^Удалить путь / });
    assert.equal(remainingDelBtns.length, initialCount - 1);
  });
});
