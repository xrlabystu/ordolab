'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import { ArrowRight, BookOpen, Box, Compass, Layers, Ruler } from 'lucide-react';
import { DXFBuilder } from '@/lib/cad-engine';
import { DEFAULT_PARTS_DATASET } from '@/lib/parts-library';
import UiThemeToggle from '@/components/UiThemeToggle';

export default function AboutPage() {
  const samplePreview = useMemo(() => {
    const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
    const compiled = builder.compileProfile(
      [
        { id: 's1', name: 'tuskanskiy_kapitel', args: { part: 'part' } },
        { id: 's2', name: 'valik', args: { height: ['part', '*', 1] } },
        { id: 's3', name: 'line', args: { width: ['part', '*', -0.5], height: 0 } },
        { id: 's4', name: 'polochka', args: { length: ['part', '*', 1] } },
        { id: 's5', name: 'vikruzhka_bottom', args: { height: ['part', '*', 1.2] } },
        { id: 's6', name: 'polochka', args: { length: ['part', '*', 3] } },
      ],
      { partMm: 10, startXParts: 15, close: true }
    );

    const minX = Math.min(-15, compiled.minX - 20);
    const maxX = Math.max(compiled.maxX + 25, 160);
    const minY = -20;
    const maxY = compiled.totalHeight + 25;
    const w = maxX - minX;
    const h = maxY - minY;

    return {
      viewBox: `${minX} ${minY} ${w} ${h}`,
      minX,
      maxX,
      minY,
      maxY,
      compiled,
    };
  }, []);

  const gridXs: number[] = [];
  for (
    let x = Math.floor(samplePreview.minX / 10) * 10;
    x <= samplePreview.maxX;
    x += 10
  ) {
    gridXs.push(x);
  }
  const gridYs: number[] = [];
  for (
    let y = Math.floor(samplePreview.minY / 10) * 10;
    y <= samplePreview.maxY;
    y += 10
  ) {
    gridYs.push(y);
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-neutral-950 text-slate-900 dark:text-neutral-100">
      {/* Top Bar (3-zone contract) */}
      <header className="h-14 shrink-0 bg-white dark:bg-neutral-900 border-b border-slate-200 dark:border-neutral-800 px-4 sm:px-5 flex items-center justify-between gap-4 sm:gap-8">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-base font-bold tracking-tight text-slate-900 dark:text-neutral-100 whitespace-nowrap shrink-0 hover:text-amber-700 dark:hover:text-neutral-300 transition-colors"
        >
          <span>OrdoLab</span>
          <span
            title="Бета-версия сервиса"
            className="px-1.5 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wider leading-none rounded border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300"
          >
            beta
          </span>
        </Link>

        <nav className="flex items-center gap-4 sm:gap-6 text-xs sm:text-sm font-medium text-slate-600 dark:text-neutral-400 overflow-x-auto">
          <Link
            href="/about"
            className="text-slate-900 dark:text-neutral-50 font-semibold whitespace-nowrap shrink-0"
          >
            О сервисе
          </Link>
          <Link
            href="/"
            className="hover:text-slate-900 dark:hover:text-neutral-100 transition-colors whitespace-nowrap shrink-0"
          >
            Чертеж
          </Link>
          <Link
            href="/primitive"
            className="hover:text-slate-900 dark:hover:text-neutral-100 transition-colors whitespace-nowrap shrink-0"
          >
            Построение примитива
          </Link>
          <Link
            href="/composition"
            className="hover:text-slate-900 dark:hover:text-neutral-100 transition-colors whitespace-nowrap shrink-0"
          >
            Композиция
          </Link>
          <Link
            href="/terms"
            className="hover:text-slate-900 dark:hover:text-neutral-100 transition-colors whitespace-nowrap shrink-0"
          >
            Словарь терминов
          </Link>
          <Link
            href="/3d"
            className="hover:text-slate-900 dark:hover:text-neutral-100 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
          >
            <Box className="w-3.5 h-3.5" />
            <span>3D</span>
          </Link>
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          <UiThemeToggle />
          <Link
            href="/"
            className="px-3.5 sm:px-4 py-2 text-xs font-semibold bg-slate-900 dark:bg-neutral-50 text-white dark:text-neutral-950 rounded-md hover:bg-slate-800 dark:hover:bg-neutral-200 transition-colors whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <span>Открыть чертёж</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </header>

      <main className="flex-1 max-w-[1200px] w-full mx-auto px-5 py-10 space-y-12">
        {/* Hero Split */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-between space-y-6 bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-lg p-7">
            <div className="space-y-4">
              <p className="text-xs font-medium text-amber-800 dark:text-neutral-400">
                Параметрический CAD для классической архитектуры
              </p>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-neutral-50 text-balance">
                OrdoLab — конструктор архитектурных обломов и ордеров
              </h1>
              <p className="text-sm sm:text-base text-slate-600 dark:text-neutral-300 leading-relaxed max-w-2xl">
                Сервис переводит пропорции классических архитектурных трактатов
                (Виньолы, Палладио, Витрувия) в точные векторные профили. Собирайте
                карнизы, капители, базы и пьедесталы сверху вниз в партах или
                миллиметрах и выгружайте готовый чертёж в формат DXF.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                href="/"
                className="px-5 py-2.5 text-xs font-semibold bg-slate-900 dark:bg-neutral-50 text-white dark:text-neutral-950 rounded-md hover:bg-slate-800 dark:hover:bg-neutral-200 transition-colors flex items-center gap-2 whitespace-nowrap"
              >
                <Compass className="w-4 h-4" />
                <span>Перейти к чертежу</span>
              </Link>
              <Link
                href="/terms"
                className="px-5 py-2.5 text-xs font-semibold text-slate-700 dark:text-neutral-200 bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded-md transition-colors flex items-center gap-2 whitespace-nowrap"
              >
                <BookOpen className="w-4 h-4" />
                <span>Словарь терминов</span>
              </Link>
            </div>
          </div>

          {/* Live Compiled Architectural Preview */}
          <div className="lg:col-span-5 bg-neutral-950 border border-slate-200 dark:border-neutral-800 rounded-lg overflow-hidden flex flex-col">
            <div className="px-4 py-2.5 border-b border-neutral-800 flex items-center justify-between text-xs text-neutral-300">
              <span className="font-medium">Тосканская капитель и шейка</span>
              <span className="font-mono tabular-nums text-neutral-400">
                1 м. = 12 п.
              </span>
            </div>
            <div className="flex-1 min-h-[260px] p-3">
              <svg
                viewBox={samplePreview.viewBox}
                preserveAspectRatio="xMidYMid meet"
                className="w-full h-full"
                role="img"
                aria-label="Пример профиля тосканской капители в OrdoLab"
              >
                <g stroke="#262626" strokeWidth={1} vectorEffect="non-scaling-stroke">
                  {gridXs.map((gx) => (
                    <line
                      key={`gx-${gx}`}
                      x1={gx}
                      y1={samplePreview.minY}
                      x2={gx}
                      y2={samplePreview.maxY}
                    />
                  ))}
                  {gridYs.map((gy) => (
                    <line
                      key={`gy-${gy}`}
                      x1={samplePreview.minX}
                      y1={gy}
                      x2={samplePreview.maxX}
                      y2={gy}
                    />
                  ))}
                </g>

                <line
                  x1={0}
                  y1={samplePreview.minY}
                  x2={0}
                  y2={samplePreview.maxY}
                  stroke="#EF4444"
                  strokeOpacity={0.65}
                  strokeDasharray="4 4"
                  strokeWidth={1.2}
                  vectorEffect="non-scaling-stroke"
                />

                {samplePreview.compiled.closedSegmentsSvgPath && (
                  <path
                    d={samplePreview.compiled.closedSegmentsSvgPath}
                    fill="none"
                    stroke="#737373"
                    strokeDasharray="3 3"
                    strokeWidth={1.1}
                    vectorEffect="non-scaling-stroke"
                  />
                )}

                {samplePreview.compiled.items.map((item, idx) => (
                  <path
                    key={item.instanceId}
                    d={item.svgPath}
                    fill="none"
                    stroke={idx === 0 ? '#F59E0B' : '#F5F5F5'}
                    strokeWidth={2.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </svg>
            </div>
          </div>
        </section>

        {/* Capabilities Grid */}
        <section className="space-y-5">
          <div className="flex items-baseline justify-between gap-4 border-b border-slate-200 dark:border-neutral-800 pb-3">
            <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-neutral-50">
              Возможности рабочего пространства
            </h2>
            <span className="text-xs text-slate-500 dark:text-neutral-400">
              Сборка · Параметрика · Экспорт
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <article className="bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-lg p-6 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-amber-800 dark:text-neutral-400">
                <Ruler className="w-4 h-4 shrink-0" />
                <span>01. Модульная система и масштаб</span>
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-neutral-50">
                Расчёт в партах, модулях и миллиметрах
              </h3>
              <p className="text-sm text-slate-600 dark:text-neutral-300 leading-relaxed">
                Поддерживаются оба классических деления модуля: 12 парт (тосканский и
                дорический ордера) и 18 парт (ионический, коринфский и сложный).
                Задавайте размер парты или всего модуля в миллиметрах — чертёж и
                сетка пересчитываются мгновенно.
              </p>
            </article>

            <article className="bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-lg p-6 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-amber-800 dark:text-neutral-400">
                <Layers className="w-4 h-4 shrink-0" />
                <span>02. Иерархия узлов и группировка</span>
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-neutral-50">
                Обломы, составные узлы и конструкции
              </h3>
              <p className="text-sm text-slate-600 dark:text-neutral-300 leading-relaxed">
                Объединяйте отдельные сегменты в обломы (level 0), составные узлы
                (level 1) и крупные конструкции (level 2), сворачивайте группы,
                меняйте их порядок перетаскиванием и сохраняйте в библиотеку{' '}
                <code className="font-mono text-xs bg-slate-100 dark:bg-neutral-800 text-slate-800 dark:text-neutral-200 px-1 py-0.5 rounded">
                  parts.json
                </code>
                .
              </p>
            </article>

            <article className="bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-lg p-6 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-amber-800 dark:text-neutral-400">
                <Compass className="w-4 h-4 shrink-0" />
                <span>03. Живой чертёж и точный DXF</span>
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-neutral-50">
                Геометрия дуг, сплайнов и уступов
              </h3>
              <p className="text-sm text-slate-600 dark:text-neutral-300 leading-relaxed">
                Интерактивный лист отображает узловые точки, многоуровневую сетку,
                ось колонны X = 0 и замкнутый контур. При экспорте в DXF окружности
                и дуги Рело выгружаются аналитическими примитивами ARC и SPLINE, а
                не ломаными отрезками.
              </p>
            </article>

            <article className="bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-lg p-6 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-amber-800 dark:text-neutral-400">
                <BookOpen className="w-4 h-4 shrink-0" />
                <span>04. Четырёхъязычный справочник</span>
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-neutral-50">
                Словарь архитектурных терминов
              </h3>
              <p className="text-sm text-slate-600 dark:text-neutral-300 leading-relaxed">
                Встроенный глоссарий включает 21 ключевой термин с чертежами и
                поиском на русском, английском, французском и итальянском языках —
                удобно для работы с оригинальными архитектурными трактатами.
              </p>
            </article>
          </div>
        </section>

        {/* Reference Table */}
        <section className="bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-neutral-800 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-neutral-50">
              Правила построения профиля в OrdoLab
            </h2>
            <span className="text-xs font-mono text-slate-500 dark:text-neutral-400">
              Сверху вниз · От оси X = 0
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-800/60 text-xs font-semibold text-slate-600 dark:text-neutral-300">
                  <th className="py-3 px-6">Параметр</th>
                  <th className="py-3 px-6">Значение в движке</th>
                  <th className="py-3 px-6">Пояснение</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-neutral-800 text-slate-700 dark:text-neutral-300">
                <tr>
                  <td className="py-3 px-6 font-medium text-slate-900 dark:text-neutral-100">Направление по Y</td>
                  <td className="py-3 px-6 font-mono text-xs tabular-nums">Yₙₑᵥ = Y − height</td>
                  <td className="py-3 px-6">
                    Элементы в списке выстраиваются последовательно сверху вниз от
                    базовой линии Y = 0.
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-6 font-medium text-slate-900 dark:text-neutral-100">Выступ от оси X</td>
                  <td className="py-3 px-6 font-mono text-xs tabular-nums">X₀ ≥ 0</td>
                  <td className="py-3 px-6">
                    Координата X отсчитывается вправо от оси колонны X = 0; уступы
                    оформляются операцией line с height = 0.
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-6 font-medium text-slate-900 dark:text-neutral-100">Модуль (m)</td>
                  <td className="py-3 px-6 font-mono text-xs tabular-nums">12 п. / 18 п.</td>
                  <td className="py-3 px-6">
                    12 парт для тосканского и дорического ордеров; 18 парт для
                    ионического, коринфского и сложного.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 px-5 py-5">
        <div className="max-w-[1200px] mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500 dark:text-neutral-400">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-neutral-200">
            <span>OrdoLab</span>
            <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wider leading-none rounded border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
              beta
            </span>
          </span>
          <div className="flex items-center gap-5">
            <Link href="/about" className="hover:text-slate-900 dark:hover:text-neutral-100 transition-colors">
              О сервисе
            </Link>
            <Link href="/" className="hover:text-slate-900 dark:hover:text-neutral-100 transition-colors">
              Чертеж
            </Link>
            <Link href="/terms" className="hover:text-slate-900 dark:hover:text-neutral-100 transition-colors">
              Словарь терминов
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
