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

  it('uses left Библиотека композиций tab with presets/user search, saves to session or PC folder, and renders segmentless curves', async () => {
    let writtenFileName = '';
    let writtenContent = '';
    (window as unknown as Record<string, unknown>).showDirectoryPicker = async () => ({
      name: 'MyOrders',
      getFileHandle: async (fileName: string) => {
        writtenFileName = fileName;
        return {
          createWritable: async () => ({
            write: async (data: string) => {
              writtenContent = data;
            },
            close: async () => {},
          }),
        };
      },
    });

    const view = render(
      React.createElement(CadSessionProvider, null, React.createElement(CompositionStudio))
    );

    // Open left Библиотека композиций tab
    const leftLibTab = view.getByRole('button', { name: 'Библиотека композиций' });
    fireEvent.click(leftLibTab);
    assert.equal(leftLibTab.getAttribute('aria-pressed'), 'true');
    assert.ok(view.getByText(/Предустановленные · 2/));
    assert.ok(view.getByText(/Сохранённые и импорт · 0/));

    // Open second preset (contains a Bezier curve "Плавный поворот 90°")
    const openBtns = view.getAllByRole('button', { name: 'Открыть' });
    fireEvent.click(openBtns[1]);

    // Verify curve renders as smooth Bezier Q/C with zero L line segments in 2D view
    const svg2D = view.getByRole('img', { name: /XZ \(сверху\)/i });
    const curvePaths2D = Array.from(svg2D.querySelectorAll('path')).map(
      (p) => p.getAttribute('d') ?? ''
    );
    assert.ok(curvePaths2D.some((d) => /^M .* [QC] /.test(d) && !d.includes(' L ')));

    // Verify curve stays smooth Bezier Q/C in 3D view too
    fireEvent.click(view.getByRole('button', { name: '3D-вид' }));
    const svg3D = view.getByRole('img', { name: 'Пространственный 3D-вид композиции' });
    const curvePaths3D = Array.from(svg3D.querySelectorAll('path')).map(
      (p) => p.getAttribute('d') ?? ''
    );
    assert.ok(curvePaths3D.some((d) => /^M .* [QC] /.test(d) && !d.includes(' L ')));

    // Save As into BOTH session library and PC folder
    fireEvent.click(view.getByRole('button', { name: 'Сохранить как...' }));
    const dialog = view.getByRole('dialog');
    const saveNameInput = dialog.querySelector('input[type="text"]') as HTMLInputElement;
    fireEvent.change(saveNameInput, { target: { value: 'Арка для папки' } });
    fireEvent.click(view.getByRole('radio', { name: 'И в библиотеку, и на ПК' }));
    fireEvent.click(dialog.querySelector('button[type="submit"]')!);

    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(writtenFileName, 'Арка для папки.json');
    assert.ok(writtenContent.includes('Арка для папки'));

    // Saved composition now appears under user section in left library & search by name filters it
    assert.ok(view.getByText(/Сохранённые и импорт · 1/));
    const searchInput = view.getByLabelText('Поиск в библиотеке композиций') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'для папки' } });
    assert.ok(view.getByText(/Предустановленные · 0/));
    assert.ok(view.getByText(/Сохранённые и импорт · 1/));
  });

  it('opens Композиция operator in /3d, appends independent composition paths without merging, and exposes grouped profile categories', async () => {
    const view = render(
      React.createElement(CadSessionProvider, null, React.createElement(ThreeDViewer))
    );

    const compOpBtn = view.getByRole('button', { name: 'Композиция' });
    fireEvent.click(compOpBtn);
    assert.equal(compOpBtn.getAttribute('aria-pressed'), 'true');

    // Dedicated panel renders while Sweep parameter panel is hidden (no duplicate path inspectors)
    assert.ok(view.getByLabelText('Композиция в рабочем поле'));
    assert.equal(view.queryByLabelText('Выбрать композицию для траектории протяжки'), null);
    assert.equal(view.getAllByText(/^Пути: /).length, 1);

    // Search filters presets
    const searchInput = view.getByLabelText('Поиск композиции для 3D') as HTMLInputElement;
    assert.ok(view.getAllByRole('button', { name: 'Добавить в поле' }).length >= 2);
    fireEvent.change(searchInput, { target: { value: 'перелом' } });
    assert.equal(view.getAllByRole('button', { name: 'Добавить в поле' }).length, 1);

    // Append second preset (curved path)
    fireEvent.click(view.getByRole('button', { name: 'Добавить в поле' }));
    const countAfterFirst = view.getAllByRole('button', { name: /^Удалить путь / }).length;
    assert.ok(countAfterFirst >= 1);

    // Clear search and append first preset -> paths accumulate independently (never merged)
    fireEvent.change(searchInput, { target: { value: '' } });
    const addBtns = view.getAllByRole('button', { name: 'Добавить в поле' });
    fireEvent.click(addBtns[0]);
    const countAfterSecond = view.getAllByRole('button', { name: /^Удалить путь / }).length;
    assert.ok(countAfterSecond > countAfterFirst);

    // Binding a molding/primitive attaches the profile contour WITHOUT auto-sweeping it into a surface
    const profileSelect = view.getByLabelText('Профиль для выделенного пути') as HTMLSelectElement;
    assert.equal(profileSelect.value, '__none__');
    const optgroupLabels = Array.from(profileSelect.querySelectorAll('optgroup')).map((g) => g.label);
    assert.ok(optgroupLabels.includes('Примитивы'));
    assert.ok(optgroupLabels.includes('Обломы (L0)'));
    assert.ok(optgroupLabels.includes('Базовые элементы и узлы (L1)'));
    assert.ok(optgroupLabels.includes('Конструкции и ордера (L2+)'));

    const moldingOption = Array.from(
      profileSelect.querySelector('optgroup[label="Обломы (L0)"]')!.querySelectorAll('option')
    )[0] as HTMLOptionElement;
    assert.ok(moldingOption);
    fireEvent.change(profileSelect, { target: { value: moldingOption.value } });
    assert.equal(profileSelect.value, moldingOption.value);

    // Explicit sweep toggle starts OFF (contour only) and turns ON only when clicked
    const sweepToggle = view.getByRole('button', { name: 'Протянуть вдоль пути' });
    assert.equal(sweepToggle.getAttribute('aria-pressed'), 'false');
    fireEvent.click(sweepToggle);
    assert.equal(view.getByRole('button', { name: 'Снять протяжку' }).getAttribute('aria-pressed'), 'true');

    // Wait for async tessellation fallback and confirm a 3D surface mesh was actually built
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.ok(view.getByText(/Геометрия рассчитана: [1-9]/));

    // Selecting a classical order that fails closed validation still builds a surface via open fallback
    const orderOpt = Array.from(
      profileSelect.querySelector('optgroup[label="Конструкции и ордера (L2+)"]')!.querySelectorAll('option')
    )[0] as HTMLOptionElement;
    assert.ok(orderOpt);
    fireEvent.change(profileSelect, { target: { value: orderOpt.value } });
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.ok(view.getByText(/Геометрия рассчитана: [1-9]/));
  });
});
