import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React from 'react';
import CadSessionProvider from '../components/CadSessionProvider';
import ThreeDViewer from '../app/3d/ThreeDViewer';

let dom: JSDOM | null = null;
let cleanup!: typeof import('@testing-library/react').cleanup;
let fireEvent!: typeof import('@testing-library/react').fireEvent;
let render!: typeof import('@testing-library/react').render;
let within!: typeof import('@testing-library/react').within;

describe('/3d projection mode, Right view, and Display Settings opacity', () => {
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
      ({ cleanup, fireEvent, render, within } = await import(
        '@testing-library/react'
      ));
    }
  });

  afterEach(() => {
    cleanup?.();
    dom?.window.close();
    dom = null;
  });

  it('toggles orthographic ("Изометрия") / perspective ("Перспектива") and provides Front, Top, and Right views', () => {
    const view = render(
      <CadSessionProvider>
        <ThreeDViewer initialAssemblyId="tuskanskiy_vignola" />
      </CadSessionProvider>
    );

    const projGroup = view.getByRole('group', { name: 'Режим проекции' });
    const isoBtn = within(projGroup).getByRole('button', { name: 'Изометрия' });
    const perspBtn = within(projGroup).getByRole('button', {
      name: 'Перспектива',
    });

    assert.equal(perspBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(isoBtn.getAttribute('aria-pressed'), 'false');

    fireEvent.click(isoBtn);
    assert.equal(isoBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(perspBtn.getAttribute('aria-pressed'), 'false');

    const frontBtn = view.getByRole('button', { name: 'Фронт' });
    const topBtn = view.getByRole('button', { name: 'Сверху' });
    const rightBtn = view.getByRole('button', { name: 'Справа' });

    fireEvent.click(frontBtn);
    fireEvent.click(topBtn);
    fireEvent.click(rightBtn);

    fireEvent.click(perspBtn);
    assert.equal(perspBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(isoBtn.getAttribute('aria-pressed'), 'false');

    fireEvent.click(rightBtn);
  });

  it('renders Display Settings under Lighting & Render with plane opacity slider and outline checkbox', () => {
    const view = render(
      <CadSessionProvider>
        <ThreeDViewer initialAssemblyId="tuskanskiy_vignola" />
      </CadSessionProvider>
    );

    const lightingHeading = view.getByText('Освещение и рендер');
    const displayHeading = view.getByText('Настройки отображения');
    assert.ok(
      lightingHeading.compareDocumentPosition(displayHeading) &
        window.Node.DOCUMENT_POSITION_FOLLOWING
    );

    const opacitySlider = view.getByLabelText(
      'Непрозрачность плоскостей'
    ) as HTMLInputElement;
    assert.equal(opacitySlider.value, '100');

    fireEvent.change(opacitySlider, { target: { value: '45' } });
    assert.equal(opacitySlider.value, '45');
    assert.ok(view.getByText('45%'));

    fireEvent.click(view.getByRole('button', { name: '50%' }));
    assert.equal(opacitySlider.value, '50');
    assert.equal(
      view.getByRole('button', { name: '50%' }).getAttribute('aria-pressed'),
      'true'
    );

    const profileDisplayBtn = view.getByRole('button', {
      name: 'Показать или скрыть профиль',
    });
    assert.equal(profileDisplayBtn.textContent?.trim(), 'Профиль');
    assert.equal(profileDisplayBtn.getAttribute('aria-pressed'), 'true');
    fireEvent.click(profileDisplayBtn);
    assert.equal(profileDisplayBtn.getAttribute('aria-pressed'), 'false');
    fireEvent.click(profileDisplayBtn);
    assert.equal(profileDisplayBtn.getAttribute('aria-pressed'), 'true');

    const outlineCheckbox = view.getByLabelText(
      'Показывать обводку рёбер'
    ) as HTMLInputElement;
    assert.equal(outlineCheckbox.checked, false);
    fireEvent.click(outlineCheckbox);
    assert.equal(outlineCheckbox.checked, true);

    assert.ok(
      view.getByText(
        /Линии обводки остаются непрозрачными при изменении прозрачности/
      )
    );
  });
});
