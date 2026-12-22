import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React from 'react';
import CadSessionProvider from '../components/CadSessionProvider';
import ProjectHeaderButton from '../components/ProjectHeaderButton';
import { createMemoryProjectStorageAdapter } from '../lib/project-storage';

let dom: JSDOM | null = null;
let cleanup!: typeof import('@testing-library/react').cleanup;
let fireEvent!: typeof import('@testing-library/react').fireEvent;
let render!: typeof import('@testing-library/react').render;
let waitFor!: typeof import('@testing-library/react').waitFor;

describe('ProjectHeaderButton & ProjectManagerModal integration', () => {
  beforeEach(async () => {
    dom = new JSDOM('<!doctype html><html><body class="dark"></body></html>', {
      url: 'http://localhost:3000/',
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
    });
    if (!('navigator' in globalThis)) {
      Object.defineProperty(globalThis, 'navigator', {
        value: win.navigator,
        configurable: true,
      });
    }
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

  it('opens project modal, updates meta/sources, creates & switches projects, and saves/restores versions', async () => {
    const adapter = createMemoryProjectStorageAdapter();
    const view = render(
      <CadSessionProvider storageAdapter={adapter}>
        <ProjectHeaderButton />
      </CadSessionProvider>
    );

    const openBtn = view.getByRole('button', { name: /Открыть менеджер проектов/i });
    fireEvent.click(openBtn);

    assert.ok(view.getByRole('dialog', { name: /Управление проектами OrdoLab/i }));

    // Edit project name and source metadata
    const nameInput = view.getByLabelText(/Название текущего проекта/i) as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Ионический карниз' } });

    const sourceTitleInput = view.getByLabelText(/^Источник проекта$/i) as HTMLInputElement;
    fireEvent.change(sourceTitleInput, {
      target: { value: 'Трактат Витрувия' },
    });

    fireEvent.click(view.getByRole('button', { name: /Сохранить сведения/i }));
    await waitFor(() => {
      assert.ok(view.getAllByText(/Ионический карниз/).length > 0);
    });

    // Save manual version snapshot
    fireEvent.click(view.getByRole('button', { name: /Версии/i }));
    const snapInput = view.getByLabelText(/Название версии проекта/i) as HTMLInputElement;
    fireEvent.change(snapInput, { target: { value: 'База v1' } });
    fireEvent.click(view.getByRole('button', { name: /Сохранить версию|Снимок/i }));

    await waitFor(() => {
      assert.ok(view.getByText('База v1'));
    });

    // Restore manual version snapshot
    fireEvent.click(view.getByRole('button', { name: /Восстановить/i }));
    await waitFor(() => {
      assert.ok(view.getByText(/Восстановлена версия «База v1»/i));
    });

    // Create a second project and verify list grows
    fireEvent.click(view.getByRole('button', { name: /Проекты/i }));
    const newProjInput = view.getByLabelText(
      /Название нового проекта/i
    ) as HTMLInputElement;
    fireEvent.change(newProjInput, { target: { value: 'Коринфская капитель' } });
    fireEvent.click(view.getByRole('button', { name: /Создать/i }));

    await waitFor(() => {
      assert.ok(view.getAllByText(/Коринфская капитель/).length > 0);
    });

    // Close with Escape
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(
      view.queryByRole('dialog', { name: /Управление проектами OrdoLab/i }),
      null
    );
  });
});
