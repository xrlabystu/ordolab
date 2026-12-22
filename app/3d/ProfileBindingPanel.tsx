'use client';

import React from 'react';
import { RotateCcw } from 'lucide-react';
import type { OpeningAnchorMode } from '@/lib/three-d/tessellate';

export interface ProfileBindingPanelProps {
  title?: string;
  anchorMode: OpeningAnchorMode;
  alignPathToAnchor?: boolean;
  showAlignToAnchorToggle?: boolean;
  offsetALabel: string;
  offsetAAriaLabel: string;
  offsetASliderAriaLabel?: string;
  offsetAValue: number;
  offsetAMin?: number;
  offsetAMax?: number;
  offsetBLabel: string;
  offsetBAriaLabel: string;
  offsetBSliderAriaLabel?: string;
  offsetBValue: number;
  offsetBMin?: number;
  offsetBMax?: number;
  rotationLabel?: string;
  rotationAriaLabel?: string;
  rotationSliderAriaLabel?: string;
  rotationDeg: number;
  mirrorProfile: boolean;
  mirrorAriaLabel?: string;
  anchorGroupAriaLabel?: string;
  onChangeAnchorMode: (mode: OpeningAnchorMode) => void;
  onToggleAlignPathToAnchor?: () => void;
  onChangeOffsetA: (value: number) => void;
  onChangeOffsetB: (value: number) => void;
  onChangeRotationDeg: (deg: number) => void;
  onToggleMirror: () => void;
  onReset: () => void;
  resetLabel?: string;
  compact?: boolean;
  children?: React.ReactNode;
}

const ANCHOR_OPTIONS: ReadonlyArray<[OpeningAnchorMode, string]> = [
  ['inner', 'Внутр.'],
  ['center', 'Центр'],
  ['outer', 'Внеш.'],
];

/**
 * Shared reusable profile binding panel for Sweep ("Протяжка"),
 * Opening ("Проём"), and Hybrid ("Гибрид") 3D operators.
 */
export default function ProfileBindingPanel({
  title = 'Привязка профиля к пути',
  anchorMode,
  alignPathToAnchor = false,
  showAlignToAnchorToggle = false,
  offsetALabel,
  offsetAAriaLabel,
  offsetASliderAriaLabel,
  offsetAValue,
  offsetAMin = -300,
  offsetAMax = 300,
  offsetBLabel,
  offsetBAriaLabel,
  offsetBSliderAriaLabel,
  offsetBValue,
  offsetBMin = -200,
  offsetBMax = 200,
  rotationLabel = 'Поворот сечения (°)',
  rotationAriaLabel = 'Поворот сечения (°)',
  rotationSliderAriaLabel = 'Ползунок поворота сечения',
  rotationDeg,
  mirrorProfile,
  mirrorAriaLabel,
  anchorGroupAriaLabel = 'Точка привязки профиля',
  onChangeAnchorMode,
  onToggleAlignPathToAnchor,
  onChangeOffsetA,
  onChangeOffsetB,
  onChangeRotationDeg,
  onToggleMirror,
  onReset,
  resetLabel = 'Сбросить',
  compact = false,
  children,
}: ProfileBindingPanelProps) {
  return (
    <div
      className={`space-y-2.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50/70 dark:bg-neutral-950/70 ${
        compact ? 'p-2' : 'p-2.5'
      }`}
    >
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold">{title}</span>
        <button
          type="button"
          onClick={onReset}
          className="text-[10px] text-slate-500 hover:text-slate-900 dark:hover:text-neutral-200 inline-flex items-center gap-1 cursor-pointer"
        >
          <RotateCcw className="w-2.5 h-2.5" />
          <span>{resetLabel}</span>
        </button>
      </div>

      {/* Anchor mode */}
      <div className="space-y-1.5 text-xs">
        <span className="text-[11px] text-slate-600 dark:text-neutral-400">
          Точка привязки
        </span>
        <div
          role="group"
          aria-label={anchorGroupAriaLabel}
          className="grid grid-cols-3 gap-1"
        >
          {ANCHOR_OPTIONS.map(([mode, lbl]) => {
            const active = !alignPathToAnchor && anchorMode === mode;
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={active}
                onClick={() => onChangeAnchorMode(mode)}
                className={`py-1 px-1.5 rounded border text-[11px] cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                    : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                }`}
              >
                {lbl}
              </button>
            );
          })}
        </div>

        {showAlignToAnchorToggle && onToggleAlignPathToAnchor && (
          <>
            <button
              type="button"
              aria-pressed={Boolean(alignPathToAnchor)}
              onClick={onToggleAlignPathToAnchor}
              className={`w-full py-1 px-2 rounded border text-[11px] cursor-pointer ${
                alignPathToAnchor
                  ? 'bg-emerald-600 text-white border-emerald-600 font-semibold'
                  : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
              }`}
            >
              Путь=точки привязки
            </button>
            {alignPathToAnchor && (
              <p className="text-[10px] text-emerald-700 dark:text-emerald-300 leading-snug">
                Линия пути совмещена с точкой привязки 2D-профиля.
              </p>
            )}
          </>
        )}
      </div>

      {/* Offsets */}
      {compact ? (
        <div className="grid grid-cols-2 gap-1.5">
          <label className="space-y-0.5 text-[11px]">
            <span className="text-[10px] text-slate-500 dark:text-neutral-400">
              {offsetALabel}
            </span>
            <input
              type="number"
              min={offsetAMin}
              max={offsetAMax}
              step={5}
              aria-label={offsetAAriaLabel}
              value={offsetAValue}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) {
                  onChangeOffsetA(Math.max(offsetAMin, Math.min(offsetAMax, v)));
                }
              }}
              className="w-full px-1.5 py-0.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-mono text-[11px]"
            />
          </label>
          <label className="space-y-0.5 text-[11px]">
            <span className="text-[10px] text-slate-500 dark:text-neutral-400">
              {offsetBLabel}
            </span>
            <input
              type="number"
              min={offsetBMin}
              max={offsetBMax}
              step={5}
              aria-label={offsetBAriaLabel}
              value={offsetBValue}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) {
                  onChangeOffsetB(Math.max(offsetBMin, Math.min(offsetBMax, v)));
                }
              }}
              className="w-full px-1.5 py-0.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-mono text-[11px]"
            />
          </label>
        </div>
      ) : (
        <>
          <div className="space-y-1 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span>{offsetALabel}</span>
              <input
                type="number"
                min={offsetAMin}
                max={offsetAMax}
                step={5}
                aria-label={offsetAAriaLabel}
                value={offsetAValue}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    onChangeOffsetA(Math.max(offsetAMin, Math.min(offsetAMax, v)));
                  }
                }}
                className="w-16 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 font-mono text-[11px] text-right"
              />
            </div>
            <input
              type="range"
              min={offsetAMin}
              max={offsetAMax}
              step={5}
              aria-label={offsetASliderAriaLabel ?? `Ползунок: ${offsetALabel}`}
              value={offsetAValue}
              onChange={(e) => onChangeOffsetA(Number(e.target.value))}
              className="w-full accent-amber-600"
            />
          </div>

          <div className="space-y-1 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span>{offsetBLabel}</span>
              <input
                type="number"
                min={offsetBMin}
                max={offsetBMax}
                step={5}
                aria-label={offsetBAriaLabel}
                value={offsetBValue}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    onChangeOffsetB(Math.max(offsetBMin, Math.min(offsetBMax, v)));
                  }
                }}
                className="w-16 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 font-mono text-[11px] text-right"
              />
            </div>
            <input
              type="range"
              min={offsetBMin}
              max={offsetBMax}
              step={5}
              aria-label={offsetBSliderAriaLabel ?? `Ползунок: ${offsetBLabel}`}
              value={offsetBValue}
              onChange={(e) => onChangeOffsetB(Number(e.target.value))}
              className="w-full accent-amber-600"
            />
          </div>
        </>
      )}

      {/* Rotation & mirror */}
      <div className="space-y-1.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span>{rotationLabel}</span>
          <input
            type="number"
            min={-180}
            max={180}
            step={5}
            aria-label={rotationAriaLabel}
            value={rotationDeg}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) {
                onChangeRotationDeg(Math.max(-180, Math.min(180, v)));
              }
            }}
            className="w-16 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 font-mono text-[11px] text-right"
          />
        </div>
        <input
          type="range"
          min={-180}
          max={180}
          step={5}
          aria-label={rotationSliderAriaLabel}
          value={rotationDeg}
          onChange={(e) => onChangeRotationDeg(Number(e.target.value))}
          className="w-full accent-amber-600"
        />
        <div className="flex flex-wrap items-center gap-1">
          {[0, 90, 180, -90].map((deg) => (
            <button
              key={deg}
              type="button"
              onClick={() => onChangeRotationDeg(deg)}
              className={`px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${
                rotationDeg === deg
                  ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                  : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
              }`}
            >
              {deg}°
            </button>
          ))}
          <button
            type="button"
            aria-pressed={mirrorProfile}
            aria-label={mirrorAriaLabel}
            onClick={onToggleMirror}
            className={`ml-auto px-1.5 py-0.5 rounded border text-[10px] cursor-pointer ${
              mirrorProfile
                ? 'bg-amber-600 text-white border-amber-600 font-semibold'
                : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
            }`}
          >
            Зеркально
          </button>
        </div>
      </div>

      {children}
    </div>
  );
}
