'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  BookOpen,
  Maximize2,
  Moon,
  Search,
  Sun,
  X,
} from 'lucide-react';
import {
  ARCHITECTURAL_TERMS,
  compileTermBlueprint,
  normalizeTermSearch,
  TERM_UI_COPY,
  termMatchesQuery,
  type ArchitecturalTerm,
  type TermCategory,
  type TermLang,
} from '@/lib/terms-glossary';

const LANG_ORDER: TermLang[] = ['ru', 'en', 'fr', 'it'];

function TermBlueprintSvg({
  term,
  theme = 'dark',
  className = 'w-full h-44',
}: {
  term: ArchitecturalTerm;
  theme?: 'dark' | 'light';
  className?: string;
}) {
  const preview = useMemo(() => compileTermBlueprint(term), [term]);
  const isDark = theme === 'dark';

  const bgStroke = isDark ? '#475569' : '#94A3B8';
  const focusStroke = isDark ? '#F59E0B' : '#B45309';
  const fillColor = isDark ? 'rgba(245, 158, 11, 0.08)' : 'rgba(180, 83, 9, 0.08)';
  const axisStroke = isDark ? '#EF4444' : '#DC2626';
  const dotFill = isDark ? '#FBBF24' : '#D97706';

  // Parse viewBox for subtle CAD grid lines
  const [vx, vy, vw, vh] = preview.viewBox.split(' ').map(Number);
  const gridStep = 10; // 1 part = 10 CAD units
  const xStart = Math.floor(vx / gridStep) * gridStep;
  const xEnd = Math.ceil((vx + vw) / gridStep) * gridStep;
  const yStart = Math.floor(vy / gridStep) * gridStep;
  const yEnd = Math.ceil((vy + vh) / gridStep) * gridStep;

  const gridXs: number[] = [];
  for (let x = xStart; x <= xEnd; x += gridStep) gridXs.push(x);
  const gridYs: number[] = [];
  for (let y = yStart; y <= yEnd; y += gridStep) gridYs.push(y);

  return (
    <svg
      viewBox={preview.viewBox}
      preserveAspectRatio="xMidYMid meet"
      className={className}
      role="img"
      aria-label={term.locales.ru.name}
    >
      {/* Blueprint modular grid (1 part) */}
      <g
        stroke={isDark ? '#1E293B' : '#E2E8F0'}
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      >
        {gridXs.map((gx) => (
          <line key={`gx-${gx}`} x1={gx} y1={vy} x2={gx} y2={vy + vh} />
        ))}
        {gridYs.map((gy) => (
          <line key={`gy-${gy}`} x1={vx} y1={gy} x2={vx + vw} y2={gy} />
        ))}
      </g>

      {/* Column axis X=0 */}
      <line
        x1={0}
        y1={vy}
        x2={0}
        y2={vy + vh}
        stroke={axisStroke}
        strokeOpacity={0.55}
        strokeDasharray="4 4"
        strokeWidth={1.1}
        vectorEffect="non-scaling-stroke"
      />

      {/* Profile section subtle fill */}
      {preview.fillPath && <path d={preview.fillPath} fill={fillColor} />}

      {/* Closing lines of profile */}
      {preview.closingPath && (
        <path
          d={preview.closingPath}
          fill="none"
          stroke={bgStroke}
          strokeOpacity={0.55}
          strokeDasharray="3 3"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      )}

      {/* Context profile segments */}
      {preview.contextPaths.map((d, idx) => (
        <path
          key={`ctx-${idx}`}
          d={d}
          fill="none"
          stroke={bgStroke}
          strokeWidth={1.35}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}

      {/* Highlighted target molding / element */}
      {preview.focusPaths.map((d, idx) => (
        <path
          key={`foc-${idx}`}
          d={d}
          fill="none"
          stroke={focusStroke}
          strokeWidth={2.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}

      {/* Focus junction points */}
      {preview.focusPoints.map((pt, idx) => (
        <circle
          key={`pt-${idx}`}
          cx={pt.x}
          cy={pt.y}
          r={Math.max(1.2, Math.min(vw, vh) * 0.016)}
          fill={dotFill}
        />
      ))}

      {/* Optional dimension annotation for Module & Part card */}
      {term.blueprint.dimensionNote && (
        <text
          x={vx + vw - 6}
          y={vy + 14}
          textAnchor="end"
          fill={isDark ? '#94A3B8' : '#475569'}
          fontSize={Math.max(5, vw * 0.06)}
          fontFamily="var(--font-mono), monospace"
        >
          {term.blueprint.dimensionNote}
        </text>
      )}
    </svg>
  );
}

export default function TermsGlossary() {
  const [lang, setLang] = useState<TermLang>('ru');
  const [category, setCategory] = useState<'all' | TermCategory>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [blueprintTheme, setBlueprintTheme] = useState<'dark' | 'light'>('dark');
  const [inspectedTerm, setInspectedTerm] = useState<ArchitecturalTerm | null>(null);

  const ui = TERM_UI_COPY[lang];

  const categoryCounts = useMemo(() => {
    const counts = {
      all: ARCHITECTURAL_TERMS.length,
      molding: 0,
      order_part: 0,
      assembly: 0,
    };
    for (const term of ARCHITECTURAL_TERMS) {
      counts[term.category] += 1;
    }
    return counts;
  }, []);

  const filteredTerms = useMemo(() => {
    return ARCHITECTURAL_TERMS.filter((term) => {
      if (category !== 'all' && term.category !== category) return false;
      return termMatchesQuery(term, searchQuery);
    });
  }, [category, searchQuery]);

  useEffect(() => {
    if (!inspectedTerm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInspectedTerm(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedTerm]);

  const queryLower = normalizeTermSearch(searchQuery);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar (3-zone contract) */}
      <header className="h-14 shrink-0 bg-white border-b border-slate-200 px-5 flex items-center justify-between gap-8">
        <Link
          href="/"
          className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 hover:text-amber-700 transition-colors"
        >
          ArchOrder CAD
        </Link>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <Link
            href="/"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            {ui.backToDesigner}
          </Link>
          <button
            type="button"
            onClick={() => setCategory('all')}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              category === 'all' ? 'text-slate-900 font-semibold' : 'hover:text-slate-900'
            }`}
          >
            {ui.allCategories}
          </button>
          <button
            type="button"
            onClick={() => setCategory('molding')}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              category === 'molding' ? 'text-slate-900 font-semibold' : 'hover:text-slate-900'
            }`}
          >
            {ui.categories.molding}
          </button>
          <button
            type="button"
            onClick={() => setCategory('order_part')}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              category === 'order_part' ? 'text-slate-900 font-semibold' : 'hover:text-slate-900'
            }`}
          >
            {ui.categories.order_part}
          </button>
          <button
            type="button"
            onClick={() => setCategory('assembly')}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              category === 'assembly' ? 'text-slate-900 font-semibold' : 'hover:text-slate-900'
            }`}
          >
            {ui.categories.assembly}
          </button>
        </nav>

        <Link
          href="/"
          className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 flex items-center gap-2"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{ui.openDesignerCta}</span>
        </Link>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1360px] w-full mx-auto px-5 py-8 space-y-6">
        {/* Editorial Intro & Language Switcher */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 pb-6 border-b border-slate-200">
          <div className="space-y-2 max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-800">
              <BookOpen className="w-3.5 h-3.5" />
              <span>RU · EN · FR · IT</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
              {ui.pageTitle}
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              {ui.pageSubtitle}
            </p>
          </div>

          {/* Language Switcher + Canvas Theme */}
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div
              className="flex items-center bg-slate-200/75 p-1 rounded-lg"
              role="group"
              aria-label="Язык отображения терминов"
            >
              {LANG_ORDER.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLang(code)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    lang === code
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {ui.langLabels[code]}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                setBlueprintTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
              }
              title="Переключить фон чертежей"
              className="p-2 bg-white border border-slate-200 text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              {blueprintTheme === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {/* Search & Category Controls */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="relative flex-1 max-w-xl">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={ui.searchPlaceholder}
              className="w-full pl-10 pr-9 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label={ui.clearSearch}
                className="p-1 text-slate-400 hover:text-slate-700 absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 bg-slate-200/75 p-1 rounded-lg overflow-x-auto">
              {(
                [
                  { id: 'all', label: `${ui.allCategories} (${categoryCounts.all})` },
                  {
                    id: 'molding',
                    label: `${ui.categories.molding} (${categoryCounts.molding})`,
                  },
                  {
                    id: 'order_part',
                    label: `${ui.categories.order_part} (${categoryCounts.order_part})`,
                  },
                  {
                    id: 'assembly',
                    label: `${ui.categories.assembly} (${categoryCounts.assembly})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategory(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    category === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <span className="text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap">
              {ui.resultsLabel}: {filteredTerms.length}
            </span>
          </div>
        </div>

        {/* Terms Grid */}
        {filteredTerms.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-3">
            <p className="text-base font-semibold text-slate-900">{ui.emptyTitle}</p>
            <p className="text-sm text-slate-500 max-w-md mx-auto">{ui.emptyHint}</p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setCategory('all');
              }}
              className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {ui.resetFilters}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {filteredTerms.map((term) => {
              const activeLocale = term.locales[lang];
              return (
                <article
                  key={term.id}
                  className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col"
                >
                  {/* Blueprint Fragment Preview */}
                  <div
                    className={`relative border-b border-slate-200 ${
                      blueprintTheme === 'dark' ? 'bg-slate-950' : 'bg-slate-100'
                    }`}
                  >
                    <TermBlueprintSvg
                      term={term}
                      theme={blueprintTheme}
                      className="w-full h-48 block"
                    />
                    <button
                      type="button"
                      onClick={() => setInspectedTerm(term)}
                      title={ui.inspectDiagram}
                      aria-label={ui.inspectDiagram}
                      className={`p-1.5 rounded-md border transition-colors absolute top-2.5 right-2.5 cursor-pointer ${
                        blueprintTheme === 'dark'
                          ? 'bg-slate-900/90 border-slate-700 text-slate-300 hover:text-white hover:border-slate-500'
                          : 'bg-white/90 border-slate-200 text-slate-600 hover:text-slate-900 hover:border-slate-400'
                      }`}
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Card Body */}
                  <div className="p-5 flex-1 flex flex-col gap-3">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span>{ui.categories[term.category]}</span>
                      {term.datasetKey && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-slate-600">
                            {term.datasetKey}
                          </span>
                        </>
                      )}
                    </div>

                    <h2 className="text-lg font-semibold text-slate-900 leading-snug">
                      {activeLocale.name}
                    </h2>

                    <p className="text-sm text-slate-600 leading-relaxed">
                      {activeLocale.description}
                    </p>

                    {/* 4-Language Equivalents */}
                    <div className="mt-auto pt-3.5 border-t border-slate-100 space-y-1.5">
                      {LANG_ORDER.map((code) => {
                        const loc = term.locales[code];
                        const isMatchedByQuery =
                          queryLower.length > 0 &&
                          (normalizeTermSearch(loc.name).includes(queryLower) ||
                            loc.aliases?.some((a) =>
                              normalizeTermSearch(a).includes(queryLower)
                            ));

                        return (
                          <div
                            key={code}
                            className="flex items-baseline gap-2.5 text-xs leading-snug"
                          >
                            <span
                              className={`font-mono uppercase w-6 shrink-0 ${
                                code === lang
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-slate-400'
                              }`}
                            >
                              {code}
                            </span>
                            <span
                              className={
                                isMatchedByQuery
                                  ? 'text-amber-800 font-semibold'
                                  : code === lang
                                    ? 'text-slate-900 font-medium'
                                    : 'text-slate-600'
                              }
                            >
                              {loc.name}
                              {loc.aliases && loc.aliases.length > 0 && (
                                <span className="text-slate-400 font-normal">
                                  {' '}
                                  · {loc.aliases.join(', ')}
                                </span>
                              )}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Enlarged Blueprint Inspection Modal */}
      {inspectedTerm && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          onClick={() => setInspectedTerm(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-lg max-w-3xl w-full overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <span>{ui.categories[inspectedTerm.category]}</span>
                  {inspectedTerm.datasetKey && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">
                        {ui.cadCodeLabel}: {inspectedTerm.datasetKey}
                      </span>
                    </>
                  )}
                </div>
                <h3 className="text-lg font-semibold text-slate-900 mt-0.5">
                  {inspectedTerm.locales[lang].name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectedTerm(null)}
                aria-label={ui.closeModal}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div
              className={`border-b border-slate-200 ${
                blueprintTheme === 'dark' ? 'bg-slate-950' : 'bg-slate-100'
              }`}
            >
              <TermBlueprintSvg
                term={inspectedTerm}
                theme={blueprintTheme}
                className="w-full h-72 block"
              />
            </div>

            <div className="p-5 space-y-4">
              <p className="text-sm text-slate-700 leading-relaxed">
                {inspectedTerm.locales[lang].description}
              </p>

              <div className="pt-3 border-t border-slate-100 space-y-2">
                <h4 className="text-xs font-semibold text-slate-500">
                  {ui.translationsHeading}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {LANG_ORDER.map((code) => {
                    const loc = inspectedTerm.locales[code];
                    return (
                      <div
                        key={code}
                        className="p-3 rounded-md bg-slate-50 border border-slate-200 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-semibold uppercase text-slate-500">
                            {ui.langLabels[code]}
                          </span>
                        </div>
                        <div className="text-sm font-semibold text-slate-900">
                          {loc.name}
                        </div>
                        {loc.aliases && loc.aliases.length > 0 && (
                          <div className="text-xs text-slate-500">
                            {loc.aliases.join(' · ')}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
