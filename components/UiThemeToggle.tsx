'use client';

import React, { useSyncExternalStore } from 'react';
import { Moon, Sun } from 'lucide-react';

export type UiTheme = 'dark' | 'light';

const STORAGE_KEY = 'ordolab-ui-theme';
const THEME_EVENT = 'ordolab-ui-theme-change';

function subscribeUiTheme(callback: () => void): () => void {
  window.addEventListener(THEME_EVENT, callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener(THEME_EVENT, callback);
    window.removeEventListener('storage', callback);
  };
}

function getClientUiTheme(): UiTheme {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

function getServerUiTheme(): UiTheme {
  return 'dark';
}

export default function UiThemeToggle({ className = '' }: { className?: string }) {
  const theme = useSyncExternalStore(
    subscribeUiTheme,
    getClientUiTheme,
    getServerUiTheme
  );

  const toggleTheme = () => {
    const next: UiTheme = theme === 'dark' ? 'light' : 'dark';
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage write errors in restricted environments
    }
    document.documentElement.classList.toggle('dark', next === 'dark');
    window.dispatchEvent(new Event(THEME_EVENT));
  };

  const isDark = theme === 'dark';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      title={
        isDark
          ? 'Переключить интерфейс на светлую тему'
          : 'Переключить интерфейс на тёмную тему'
      }
      aria-label={
        isDark
          ? 'Переключить интерфейс на светлую тему'
          : 'Переключить интерфейс на тёмную тему'
      }
      className={`px-3 py-1.5 sm:py-2 text-xs font-medium text-slate-700 dark:text-neutral-200 bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 border border-slate-200 dark:border-neutral-700 rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${className}`}
    >
      {isDark ? (
        <>
          <Sun className="w-3.5 h-3.5 text-neutral-300" />
          <span className="hidden sm:inline">Светлая тема</span>
        </>
      ) : (
        <>
          <Moon className="w-3.5 h-3.5 text-slate-600" />
          <span className="hidden sm:inline">Тёмная тема</span>
        </>
      )}
    </button>
  );
}
