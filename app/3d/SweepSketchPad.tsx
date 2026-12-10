'use client';

import React, { useRef } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Vec3 } from '@/lib/three-d/tessellate';

interface SweepSketchPadProps {
  points: Vec3[];
  onChange: (points: Vec3[]) => void;
  gridStepMm: number;
  allowNegativeZ?: boolean;
}

const PAD_SIZE = 220;
const WORLD_RANGE_MM = 500; // -250 .. +250 in X, 0 .. +500 (or -250 .. +250) in Z

export default function SweepSketchPad({
  points,
  onChange,
  gridStepMm,
  allowNegativeZ = false,
}: SweepSketchPadProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const step = Math.max(5, gridStepMm || 20);

  const worldToSvg = (p: Vec3) => {
    const sx = PAD_SIZE / 2 + (p.x / WORLD_RANGE_MM) * PAD_SIZE;
    const sy = allowNegativeZ
      ? PAD_SIZE / 2 - (p.z / WORLD_RANGE_MM) * PAD_SIZE
      : PAD_SIZE - 16 - (p.z / WORLD_RANGE_MM) * (PAD_SIZE - 24);
    return { x: sx, y: sy };
  };

  const svgToWorld = (clientX: number, clientY: number): Vec3 | null => {
    const el = svgRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const sx = ((clientX - rect.left) / rect.width) * PAD_SIZE;
    const sy = ((clientY - rect.top) / rect.height) * PAD_SIZE;
    const rawX = ((sx - PAD_SIZE / 2) / PAD_SIZE) * WORLD_RANGE_MM;
    const rawZ = allowNegativeZ
      ? ((PAD_SIZE / 2 - sy) / PAD_SIZE) * WORLD_RANGE_MM
      : ((PAD_SIZE - 16 - sy) / (PAD_SIZE - 24)) * WORLD_RANGE_MM;
    const snappedX = Math.round(rawX / step) * step;
    const snappedZ = allowNegativeZ
      ? Math.round(rawZ / step) * step
      : Math.round(Math.max(0, rawZ) / step) * step;
    return { x: snappedX, y: 0, z: snappedZ };
  };

  const handleClick = (ev: React.MouseEvent<SVGSVGElement>) => {
    const pt = svgToWorld(ev.clientX, ev.clientY);
    if (!pt) return;
    const last = points[points.length - 1];
    if (last && Math.hypot(pt.x - last.x, pt.z - last.z) < 2) return;
    onChange([...points, pt]);
  };

  const handleReset = () => {
    onChange(
      allowNegativeZ
        ? [
            { x: 0, y: 0, z: -120 },
            { x: 0, y: 0, z: 120 },
          ]
        : [
            { x: 0, y: 0, z: 0 },
            { x: 0, y: 0, z: 160 },
          ]
    );
  };

  const handlePresetCorner = () => {
    onChange([
      { x: 0, y: 0, z: -120 },
      { x: 0, y: 0, z: 120 },
      { x: 180, y: 0, z: 120 },
    ]);
  };

  const handlePresetU = () => {
    onChange([
      { x: -120, y: 0, z: -120 },
      { x: -120, y: 0, z: 120 },
      { x: 120, y: 0, z: 120 },
      { x: 120, y: 0, z: -120 },
    ]);
  };

  const polylineStr = points
    .map((p) => {
      const s = worldToSvg(p);
      return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-1 text-[11px] text-slate-600 dark:text-neutral-400">
        <span>Кликните по плоскости XZ (Y=0)</span>
        <div className="flex items-center gap-1">
          {allowNegativeZ && (
            <>
              <button
                type="button"
                onClick={handlePresetCorner}
                className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 text-slate-700 dark:text-neutral-200 cursor-pointer"
                title="Угловая траектория 90° в плоскости XZ"
              >
                Угол 90°
              </button>
              <button
                type="button"
                onClick={handlePresetU}
                className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 text-slate-700 dark:text-neutral-200 cursor-pointer"
                title="П-образная траектория в плоскости XZ"
              >
                П-путь
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 text-slate-700 dark:text-neutral-200 cursor-pointer"
            title="Сбросить путь протяжки"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Сброс</span>
          </button>
        </div>
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${PAD_SIZE} ${PAD_SIZE}`}
        onClick={handleClick}
        role="img"
        aria-label="Сетка рисования траектории протяжки"
        className="w-full aspect-square rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 cursor-crosshair select-none"
      >
        {/* Grid lines */}
        {Array.from({ length: 11 }).map((_, idx) => {
          const pos = (idx / 10) * PAD_SIZE;
          return (
            <g key={idx}>
              <line
                x1={pos}
                y1={0}
                x2={pos}
                y2={PAD_SIZE}
                stroke="currentColor"
                className="text-slate-200 dark:text-neutral-800"
                strokeWidth={0.75}
              />
              <line
                x1={0}
                y1={pos}
                x2={PAD_SIZE}
                y2={pos}
                stroke="currentColor"
                className="text-slate-200 dark:text-neutral-800"
                strokeWidth={0.75}
              />
            </g>
          );
        })}
        {/* Origin axis X=0 */}
        <line
          x1={PAD_SIZE / 2}
          y1={0}
          x2={PAD_SIZE / 2}
          y2={PAD_SIZE}
          stroke="#dc2626"
          strokeOpacity={0.45}
          strokeDasharray="3 3"
          strokeWidth={1}
        />
        {allowNegativeZ && (
          <line
            x1={0}
            y1={PAD_SIZE / 2}
            x2={PAD_SIZE}
            y2={PAD_SIZE / 2}
            stroke="#16a34a"
            strokeOpacity={0.45}
            strokeDasharray="3 3"
            strokeWidth={1}
          />
        )}
        {points.length >= 2 && (
          <polyline
            fill="none"
            stroke="#d97706"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            points={polylineStr}
          />
        )}
        {points.map((p, idx) => {
          const s = worldToSvg(p);
          return (
            <circle
              key={`${idx}-${p.x}-${p.z}`}
              cx={s.x}
              cy={s.y}
              r={idx === 0 ? 4 : 3}
              fill={idx === 0 ? '#16a34a' : '#f59e0b'}
            />
          );
        })}
      </svg>
      <div className="text-[10px] font-mono text-slate-500 dark:text-neutral-400">
        Точек: {points.length} (шаг сетки {step.toFixed(0)} мм, плоскость Y=0)
      </div>
    </div>
  );
}
