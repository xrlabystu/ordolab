'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Crosshair,
  Expand,
  Hand,
  Magnet,
  Maximize2,
  MousePointer2,
  Move,
  Plus,
  RotateCcw,
  Ruler,
  Shrink,
  SlidersHorizontal,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { Vec3 } from '@/lib/three-d/tessellate';

interface SweepSketchPadProps {
  points: Vec3[];
  onChange: (points: Vec3[]) => void;
  gridStepMm: number;
  allowNegativeZ?: boolean;
  partMm?: number;
  moduleParts?: 12 | 18;
}

type SketchToolMode = 'add' | 'edit' | 'pan';

const DEFAULT_INLINE_SIZE = 220;
const AUTO_STEP_CANDIDATES = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000];

function pickAutoGridStep(pxPerMm: number): number {
  for (const s of AUTO_STEP_CANDIDATES) {
    if (s * pxPerMm >= 22) return s;
  }
  return 1000;
}

function niceTickStep(pxPerMm: number, minLabelPx = 46): number {
  for (const s of AUTO_STEP_CANDIDATES) {
    if (s * pxPerMm >= minLabelPx) return s;
  }
  return 1000;
}

function formatCoord(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

interface CoordInputProps {
  value: number;
  onCommit: (next: number) => void;
  step?: number;
  ariaLabel: string;
  className?: string;
}

function CoordInput({
  value,
  onCommit,
  step = 10,
  ariaLabel,
  className = '',
}: CoordInputProps) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => formatCoord(value));

  const displayed = focused ? draft : formatCoord(value);

  const commitValue = (raw: string) => {
    const normalized = raw.replace(',', '.').trim();
    const parsed = Number(normalized);
    if (Number.isFinite(parsed)) {
      onCommit(Math.round(parsed * 100) / 100);
    }
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      value={displayed}
      onFocus={(e) => {
        setFocused(true);
        setDraft(formatCoord(value));
        e.currentTarget.select();
      }}
      onChange={(e) => {
        const nextRaw = e.target.value;
        setDraft(nextRaw);
        const normalized = nextRaw.replace(',', '.').trim();
        if (
          normalized !== '' &&
          normalized !== '-' &&
          !normalized.endsWith('.')
        ) {
          const parsed = Number(normalized);
          if (Number.isFinite(parsed)) {
            onCommit(Math.round(parsed * 100) / 100);
          }
        }
      }}
      onBlur={() => {
        commitValue(draft);
        setFocused(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          commitValue(draft);
          setFocused(false);
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(formatCoord(value));
          setFocused(false);
          e.currentTarget.blur();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          const next = Math.round((value + step) * 100) / 100;
          setDraft(formatCoord(next));
          onCommit(next);
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          const next = Math.round((value - step) * 100) / 100;
          setDraft(formatCoord(next));
          onCommit(next);
        }
      }}
      className={`w-full px-1.5 py-0.5 text-[11px] font-mono tabular-nums rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-slate-900 dark:text-neutral-100 focus:outline-none focus:border-amber-500 ${className}`}
    />
  );
}

export default function SweepSketchPad({
  points,
  onChange,
  gridStepMm,
  allowNegativeZ = false,
  partMm = 10,
  moduleParts = 12,
}: SweepSketchPadProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [toolMode, setToolMode] = useState<SketchToolMode>('add');
  const [isSpacePanning, setIsSpacePanning] = useState(false);
  const [showRulers, setShowRulers] = useState(true);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [gridStepMode, setGridStepMode] = useState<'auto' | 'manual'>('manual');
  const [manualStepMm, setManualStepMm] = useState<number>(() =>
    Math.max(5, gridStepMm || 20)
  );
  const [gridBrightness, setGridBrightness] = useState<number>(85);
  const [showSettings, setShowSettings] = useState(false);
  const [showShiftPopover, setShowShiftPopover] = useState(false);
  const [shiftDx, setShiftDx] = useState(0);
  const [shiftDz, setShiftDz] = useState(0);

  const [selectedIdx, setSelectedIdx] = useState<number | null>(
    points.length > 0 ? 0 : null
  );
  const [cursorWorld, setCursorWorld] = useState<{ x: number; z: number } | null>(
    null
  );

  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({
    w: DEFAULT_INLINE_SIZE,
    h: DEFAULT_INLINE_SIZE,
  });

  // Viewport transform: center in world (mm) + scale (px/mm)
  const [viewCenter, setViewCenter] = useState<{ x: number; z: number }>(() => ({
    x: 0,
    z: allowNegativeZ ? 0 : 180,
  }));
  const [pxPerMm, setPxPerMm] = useState<number>(0.42);

  // Drag state stored in ref to keep pointermove crisp
  const dragRef = useRef<
    | {
        kind: 'node';
        nodeIdx: number;
        moved: boolean;
        startClientX: number;
        startClientY: number;
      }
    | {
        kind: 'pan';
        moved: boolean;
        startClientX: number;
        startClientY: number;
        startCenter: { x: number; z: number };
      }
    | null
  >(null);
  const suppressNextClickRef = useRef(false);

  const effectiveSelectedIdx = useMemo(() => {
    if (points.length === 0) return null;
    if (selectedIdx === null) return null;
    if (selectedIdx < 0) return 0;
    if (selectedIdx >= points.length) return points.length - 1;
    return selectedIdx;
  }, [points.length, selectedIdx]);

  const effectiveStepMm = useMemo(() => {
    if (gridStepMode === 'auto') {
      return pickAutoGridStep(pxPerMm);
    }
    return Math.max(1, manualStepMm);
  }, [gridStepMode, manualStepMm, pxPerMm]);

  // Measure SVG viewport size cleanly
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const w = Math.max(160, Math.round(el.clientWidth));
      const h = Math.max(160, Math.round(el.clientHeight));
      setCanvasSize((prev) =>
        prev.w === w && prev.h === h ? prev : { w, h }
      );
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isFullscreen]);

  const fitToPoints = useCallback(
    (targetW?: number, targetH?: number) => {
      const w = targetW ?? canvasSize.w;
      const h = targetH ?? canvasSize.h;
      let minX = -100;
      let maxX = 100;
      let minZ = allowNegativeZ ? -100 : 0;
      let maxZ = 160;

      if (points.length > 0) {
        minX = 0;
        maxX = 0;
        minZ = allowNegativeZ ? 0 : 0;
        maxZ = 0;
        for (const p of points) {
          minX = Math.min(minX, p.x);
          maxX = Math.max(maxX, p.x);
          minZ = Math.min(minZ, p.z);
          maxZ = Math.max(maxZ, p.z);
        }
      }
      const spanX = Math.max(120, (maxX - minX) * 1.35 + 80);
      const spanZ = Math.max(120, (maxZ - minZ) * 1.35 + 80);
      const nextPx = Math.max(
        0.06,
        Math.min(12, Math.min(w / spanX, h / spanZ))
      );
      setViewCenter({
        x: (minX + maxX) * 0.5,
        z: (minZ + maxZ) * 0.5,
      });
      setPxPerMm(nextPx);
    },
    [allowNegativeZ, canvasSize.h, canvasSize.w, points]
  );

  // When toggling fullscreen, adapt pxPerMm smoothly after container resizes
  const handleToggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => {
      const next = !prev;
      const ratio = next ? 2.4 : 1 / 2.4;
      setPxPerMm((p) => Math.max(0.06, Math.min(18, p * ratio)));
      return next;
    });
  }, []);

  const worldToScreen = useCallback(
    (wx: number, wz: number) => ({
      sx: canvasSize.w / 2 + (wx - viewCenter.x) * pxPerMm,
      sy: canvasSize.h / 2 - (wz - viewCenter.z) * pxPerMm,
    }),
    [canvasSize.h, canvasSize.w, pxPerMm, viewCenter.x, viewCenter.z]
  );

  const clientToScreen = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return null;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return {
        sx: ((clientX - rect.left) / rect.width) * canvasSize.w,
        sy: ((clientY - rect.top) / rect.height) * canvasSize.h,
      };
    },
    [canvasSize.h, canvasSize.w]
  );

  const screenToWorldRaw = useCallback(
    (sx: number, sy: number) => ({
      x: viewCenter.x + (sx - canvasSize.w / 2) / pxPerMm,
      z: viewCenter.z + (canvasSize.h / 2 - sy) / pxPerMm,
    }),
    [canvasSize.h, canvasSize.w, pxPerMm, viewCenter.x, viewCenter.z]
  );

  const snapWorld = useCallback(
    (wx: number, wz: number): Vec3 => {
      const x = snapToGrid
        ? Math.round(wx / effectiveStepMm) * effectiveStepMm
        : Math.round(wx * 10) / 10;
      const clampedZ = allowNegativeZ ? wz : Math.max(0, wz);
      const z = snapToGrid
        ? Math.round(clampedZ / effectiveStepMm) * effectiveStepMm
        : Math.round(clampedZ * 10) / 10;
      return {
        x: Math.round(x * 100) / 100,
        y: 0,
        z: allowNegativeZ ? Math.round(z * 100) / 100 : Math.max(0, Math.round(z * 100) / 100),
      };
    },
    [allowNegativeZ, effectiveStepMm, snapToGrid]
  );

  const updatePointAt = useCallback(
    (idx: number, nextPt: Vec3) => {
      if (idx < 0 || idx >= points.length) return;
      const clamped: Vec3 = {
        x: Math.round(nextPt.x * 100) / 100,
        y: 0,
        z: allowNegativeZ
          ? Math.round(nextPt.z * 100) / 100
          : Math.max(0, Math.round(nextPt.z * 100) / 100),
      };
      const next = points.map((p, i) => (i === idx ? clamped : p));
      onChange(next);
    },
    [allowNegativeZ, onChange, points]
  );

  const deletePointAt = useCallback(
    (idx: number) => {
      if (points.length <= 2) return;
      if (idx < 0 || idx >= points.length) return;
      const next = points.filter((_, i) => i !== idx);
      onChange(next);
      setSelectedIdx((prev) => {
        if (prev === null) return null;
        if (prev === idx) return Math.min(idx, next.length - 1);
        if (prev > idx) return prev - 1;
        return prev;
      });
    },
    [onChange, points]
  );

  const insertPointAfter = useCallback(
    (idx: number) => {
      if (points.length === 0) {
        onChange([{ x: 0, y: 0, z: 0 }]);
        setSelectedIdx(0);
        return;
      }
      const clampedIdx = Math.max(0, Math.min(points.length - 1, idx));
      const a = points[clampedIdx];
      let inserted: Vec3;
      if (clampedIdx < points.length - 1) {
        const b = points[clampedIdx + 1];
        inserted = {
          x: Math.round(((a.x + b.x) * 0.5) * 100) / 100,
          y: 0,
          z: Math.round(((a.z + b.z) * 0.5) * 100) / 100,
        };
      } else {
        const prev = points[clampedIdx - 1];
        const dx = prev ? a.x - prev.x : 0;
        const dz = prev ? a.z - prev.z : 60;
        const len = Math.hypot(dx, dz) || 1;
        const ext = Math.max(effectiveStepMm * 2, 40);
        inserted = snapWorld(a.x + (dx / len) * ext, a.z + (dz / len) * ext);
      }
      const next = [
        ...points.slice(0, clampedIdx + 1),
        inserted,
        ...points.slice(clampedIdx + 1),
      ];
      onChange(next);
      setSelectedIdx(clampedIdx + 1);
    },
    [effectiveStepMm, onChange, points, snapWorld]
  );

  const handleReversePath = useCallback(() => {
    if (points.length < 2) return;
    onChange([...points].reverse());
    if (effectiveSelectedIdx !== null) {
      setSelectedIdx(points.length - 1 - effectiveSelectedIdx);
    }
  }, [effectiveSelectedIdx, onChange, points]);

  const handleCenterPath = useCallback(() => {
    if (points.length === 0) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of points) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
    const cx = (minX + maxX) * 0.5;
    const cz = allowNegativeZ ? (minZ + maxZ) * 0.5 : minZ;
    const next = points.map((p) => ({
      x: Math.round((p.x - cx) * 100) / 100,
      y: 0,
      z: Math.round((p.z - cz) * 100) / 100,
    }));
    onChange(next);
    setViewCenter({ x: 0, z: allowNegativeZ ? 0 : (maxZ - minZ) * 0.5 });
  }, [allowNegativeZ, onChange, points]);

  const handleApplyShiftAll = useCallback(() => {
    if (shiftDx === 0 && shiftDz === 0) return;
    const next = points.map((p) => ({
      x: Math.round((p.x + shiftDx) * 100) / 100,
      y: 0,
      z: allowNegativeZ
        ? Math.round((p.z + shiftDz) * 100) / 100
        : Math.max(0, Math.round((p.z + shiftDz) * 100) / 100),
    }));
    onChange(next);
    setShiftDx(0);
    setShiftDz(0);
    setShowShiftPopover(false);
  }, [allowNegativeZ, onChange, points, shiftDx, shiftDz]);

  const handleReset = useCallback(() => {
    const initial: Vec3[] = allowNegativeZ
      ? [
          { x: 0, y: 0, z: -120 },
          { x: 0, y: 0, z: 120 },
        ]
      : [
          { x: 0, y: 0, z: 0 },
          { x: 0, y: 0, z: 160 },
        ];
    onChange(initial);
    setSelectedIdx(0);
  }, [allowNegativeZ, onChange]);

  const handlePresetCorner = useCallback(() => {
    onChange([
      { x: 0, y: 0, z: -120 },
      { x: 0, y: 0, z: 120 },
      { x: 180, y: 0, z: 120 },
    ]);
    setSelectedIdx(1);
  }, [onChange]);

  const handlePresetU = useCallback(() => {
    onChange([
      { x: -120, y: 0, z: -120 },
      { x: -120, y: 0, z: 120 },
      { x: 120, y: 0, z: 120 },
      { x: 120, y: 0, z: -120 },
    ]);
    setSelectedIdx(0);
  }, [onChange]);

  // Keyboard shortcuts when fullscreen modal is open (Escape, Delete/Backspace, Space pan)
  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement | null)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setIsFullscreen(false);
        return;
      }
      if (inInput) return;
      if (ev.code === 'Space') {
        ev.preventDefault();
        ev.stopPropagation();
        setIsSpacePanning(true);
        return;
      }
      if (
        (ev.key === 'Delete' || ev.key === 'Backspace') &&
        effectiveSelectedIdx !== null &&
        points.length > 2
      ) {
        ev.preventDefault();
        ev.stopPropagation();
        deletePointAt(effectiveSelectedIdx);
        return;
      }
      if (
        ev.key === 'ArrowLeft' ||
        ev.key === 'ArrowRight' ||
        ev.key === 'ArrowUp' ||
        ev.key === 'ArrowDown'
      ) {
        if (effectiveSelectedIdx !== null) {
          ev.preventDefault();
          ev.stopPropagation();
          const cur = points[effectiveSelectedIdx];
          if (!cur) return;
          const dx =
            ev.key === 'ArrowRight'
              ? effectiveStepMm
              : ev.key === 'ArrowLeft'
                ? -effectiveStepMm
                : 0;
          const dz =
            ev.key === 'ArrowUp'
              ? effectiveStepMm
              : ev.key === 'ArrowDown'
                ? -effectiveStepMm
                : 0;
          updatePointAt(effectiveSelectedIdx, {
            x: cur.x + dx,
            y: 0,
            z: cur.z + dz,
          });
        }
      }
    };
    const onKeyUp = (ev: KeyboardEvent) => {
      if (ev.code === 'Space') {
        setIsSpacePanning(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    window.addEventListener('keyup', onKeyUp, { capture: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      window.removeEventListener('keyup', onKeyUp, { capture: true });
    };
  }, [
    deletePointAt,
    effectiveSelectedIdx,
    effectiveStepMm,
    isFullscreen,
    points,
    updatePointAt,
  ]);

  // SVG Pointer & Wheel handlers
  const handleSvgPointerDown = (ev: React.PointerEvent<SVGSVGElement>) => {
    const activePan = toolMode === 'pan' || isSpacePanning || ev.button === 1 || ev.altKey;
    if (activePan) {
      ev.preventDefault();
      try {
        ev.currentTarget.setPointerCapture(ev.pointerId);
      } catch {
        // Ignore in jsdom
      }
      dragRef.current = {
        kind: 'pan',
        moved: false,
        startClientX: ev.clientX,
        startClientY: ev.clientY,
        startCenter: { ...viewCenter },
      };
    }
  };

  const handleSvgPointerMove = (ev: React.PointerEvent<SVGSVGElement>) => {
    const scr = clientToScreen(ev.clientX, ev.clientY);
    if (scr) {
      const raw = screenToWorldRaw(scr.sx, scr.sy);
      setCursorWorld(snapWorld(raw.x, raw.z));
    }

    const drag = dragRef.current;
    if (!drag) return;

    const dxPx = ev.clientX - drag.startClientX;
    const dyPx = ev.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dxPx, dyPx) > 3) {
      drag.moved = true;
    }

    if (drag.kind === 'pan') {
      const rect = ev.currentTarget.getBoundingClientRect();
      const scaleX = rect.width > 0 ? canvasSize.w / rect.width : 1;
      const scaleY = rect.height > 0 ? canvasSize.h / rect.height : 1;
      setViewCenter({
        x: drag.startCenter.x - (dxPx * scaleX) / pxPerMm,
        z: drag.startCenter.z + (dyPx * scaleY) / pxPerMm,
      });
    } else if (drag.kind === 'node' && scr) {
      const raw = screenToWorldRaw(scr.sx, scr.sy);
      const snapped = snapWorld(raw.x, raw.z);
      updatePointAt(drag.nodeIdx, snapped);
    }
  };

  const handleSvgPointerUp = (ev: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.moved) {
      suppressNextClickRef.current = true;
    }
    dragRef.current = null;
    try {
      ev.currentTarget.releasePointerCapture(ev.pointerId);
    } catch {
      // Ignore in jsdom
    }
  };

  const handleSvgClick = (ev: React.MouseEvent<SVGSVGElement>) => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    if (toolMode !== 'add' || isSpacePanning || ev.button === 1 || ev.altKey) {
      return;
    }
    const scr = clientToScreen(ev.clientX, ev.clientY);
    if (!scr) return;
    const raw = screenToWorldRaw(scr.sx, scr.sy);
    const pt = snapWorld(raw.x, raw.z);
    const last = points[points.length - 1];
    if (last && Math.hypot(pt.x - last.x, pt.z - last.z) < 0.5) return;
    const next = [...points, pt];
    onChange(next);
    setSelectedIdx(next.length - 1);
  };

  const handleSvgWheel = (ev: React.WheelEvent<SVGSVGElement>) => {
    ev.preventDefault();
    const scr = clientToScreen(ev.clientX, ev.clientY);
    if (!scr) return;
    const before = screenToWorldRaw(scr.sx, scr.sy);
    const factor = ev.deltaY < 0 ? 1.18 : 1 / 1.18;
    const nextPx = Math.max(0.05, Math.min(20, pxPerMm * factor));
    setPxPerMm(nextPx);
    setViewCenter({
      x: before.x - (scr.sx - canvasSize.w / 2) / nextPx,
      z: before.z - (canvasSize.h / 2 - scr.sy) / nextPx,
    });
  };

  // Visible world bounds & grid lines
  const visibleBounds = useMemo(() => {
    const halfW = canvasSize.w / 2 / pxPerMm;
    const halfH = canvasSize.h / 2 / pxPerMm;
    return {
      minX: viewCenter.x - halfW,
      maxX: viewCenter.x + halfW,
      minZ: viewCenter.z - halfH,
      maxZ: viewCenter.z + halfH,
    };
  }, [canvasSize.h, canvasSize.w, pxPerMm, viewCenter.x, viewCenter.z]);

  const gridLines = useMemo(() => {
    const step = effectiveStepMm;
    const xLines: Array<{ pos: number; world: number; major: boolean }> = [];
    const zLines: Array<{ pos: number; world: number; major: boolean }> = [];

    const startX = Math.floor(visibleBounds.minX / step) * step;
    const endX = Math.ceil(visibleBounds.maxX / step) * step;
    const maxCount = 120;
    let count = 0;
    for (let x = startX; x <= endX && count < maxCount; x += step, count++) {
      const sx = canvasSize.w / 2 + (x - viewCenter.x) * pxPerMm;
      const major = Math.abs(Math.round(x / step) % 5) === 0;
      xLines.push({ pos: sx, world: x, major });
    }

    const startZ = Math.floor(visibleBounds.minZ / step) * step;
    const endZ = Math.ceil(visibleBounds.maxZ / step) * step;
    count = 0;
    for (let z = startZ; z <= endZ && count < maxCount; z += step, count++) {
      const sy = canvasSize.h / 2 - (z - viewCenter.z) * pxPerMm;
      const major = Math.abs(Math.round(z / step) % 5) === 0;
      zLines.push({ pos: sy, world: z, major });
    }

    return { xLines, zLines };
  }, [canvasSize.h, canvasSize.w, effectiveStepMm, pxPerMm, viewCenter.x, viewCenter.z, visibleBounds]);

  const rulerTicks = useMemo(() => {
    const tickStep = niceTickStep(pxPerMm, isFullscreen ? 52 : 44);
    const xTicks: Array<{ pos: number; label: string }> = [];
    const zTicks: Array<{ pos: number; label: string }> = [];

    const startX = Math.floor(visibleBounds.minX / tickStep) * tickStep;
    const endX = Math.ceil(visibleBounds.maxX / tickStep) * tickStep;
    let c = 0;
    for (let x = startX; x <= endX && c < 60; x += tickStep, c++) {
      const pos = canvasSize.w / 2 + (x - viewCenter.x) * pxPerMm;
      if (pos >= 0 && pos <= canvasSize.w) {
        xTicks.push({ pos, label: formatCoord(x) });
      }
    }

    const startZ = Math.floor(visibleBounds.minZ / tickStep) * tickStep;
    const endZ = Math.ceil(visibleBounds.maxZ / tickStep) * tickStep;
    c = 0;
    for (let z = startZ; z <= endZ && c < 60; z += tickStep, c++) {
      const pos = canvasSize.h / 2 - (z - viewCenter.z) * pxPerMm;
      if (pos >= 0 && pos <= canvasSize.h) {
        zTicks.push({ pos, label: formatCoord(z) });
      }
    }

    return { xTicks, zTicks, tickStep };
  }, [canvasSize.h, canvasSize.w, isFullscreen, pxPerMm, viewCenter.x, viewCenter.z, visibleBounds]);

  const totalPathLengthMm = useMemo(() => {
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      total += Math.hypot(
        points[i].x - points[i - 1].x,
        points[i].z - points[i - 1].z
      );
    }
    return total;
  }, [points]);

  const originScreen = worldToScreen(0, 0);
  const polylineStr = points
    .map((p) => {
      const s = worldToScreen(p.x, p.z);
      return `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
    })
    .join(' ');

  const selectedPoint =
    effectiveSelectedIdx !== null ? points[effectiveSelectedIdx] : null;
  const gridOpacity = Math.max(0.15, Math.min(1, gridBrightness / 100));

  const renderCoordinatePlane = () => (
    <div
      className={`relative flex flex-col border border-slate-200 dark:border-neutral-800 rounded overflow-hidden bg-slate-50 dark:bg-neutral-950 ${
        isFullscreen ? 'flex-1 min-h-0' : 'w-full'
      }`}
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1 px-2 py-1 border-b border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-[11px]">
        <div className="flex items-center gap-0.5">
          {(
            [
              ['add', 'Добавить', Plus, 'Клик — добавить узел, перетаскивание — сдвинуть'],
              ['edit', 'Правка', MousePointer2, 'Выделение, вставка и перетаскивание узлов'],
              ['pan', 'Смещение', Hand, 'Перемещение координатной плоскости'],
            ] as const
          ).map(([mode, lbl, Icon, tip]) => (
            <button
              key={mode}
              type="button"
              title={tip}
              aria-pressed={toolMode === mode}
              onClick={() => setToolMode(mode)}
              className={`px-1.5 py-0.5 rounded inline-flex items-center gap-1 cursor-pointer ${
                toolMode === mode
                  ? 'bg-amber-600 text-white font-semibold'
                  : 'text-slate-700 dark:text-neutral-300 hover:bg-slate-100 dark:hover:bg-neutral-800'
              }`}
            >
              <Icon className="w-3 h-3" />
              <span>{lbl}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-pressed={snapToGrid}
            onClick={() => setSnapToGrid((s) => !s)}
            title="Привязка координат к сетке"
            className={`px-1.5 py-0.5 rounded inline-flex items-center gap-1 cursor-pointer ${
              snapToGrid
                ? 'bg-sky-600 text-white'
                : 'text-slate-600 dark:text-neutral-400 hover:bg-slate-100 dark:hover:bg-neutral-800'
            }`}
          >
            <Magnet className="w-3 h-3" />
            {isFullscreen && <span>Привязка</span>}
          </button>

          <button
            type="button"
            aria-pressed={showRulers}
            onClick={() => setShowRulers((r) => !r)}
            title="Показать/скрыть линейки координат"
            className={`px-1.5 py-0.5 rounded inline-flex items-center gap-1 cursor-pointer ${
              showRulers
                ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                : 'text-slate-600 dark:text-neutral-400 hover:bg-slate-100 dark:hover:bg-neutral-800'
            }`}
          >
            <Ruler className="w-3 h-3" />
            {isFullscreen && <span>Линейки</span>}
          </button>

          <button
            type="button"
            aria-pressed={showSettings}
            onClick={() => setShowSettings((s) => !s)}
            title="Настройки сетки и координатной плоскости"
            aria-label="Настройки сетки траектории"
            className={`p-1 rounded cursor-pointer ${
              showSettings
                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                : 'text-slate-600 dark:text-neutral-400 hover:bg-slate-100 dark:hover:bg-neutral-800'
            }`}
          >
            <SlidersHorizontal className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Grid & Canvas Settings Popover */}
      {showSettings && (
        <div
          role="region"
          aria-label="Настройки экрана траектории"
          className="p-2.5 border-b border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-[11px] space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-800 dark:text-neutral-100">
              Сетка и плоскость (XZ, мм)
            </span>
            <button
              type="button"
              onClick={() => setShowSettings(false)}
              aria-label="Закрыть настройки траектории"
              className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-600 dark:text-neutral-400">Шаг сетки:</span>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setGridStepMode('auto')}
                className={`px-1.5 py-0.5 rounded border cursor-pointer ${
                  gridStepMode === 'auto'
                    ? 'bg-amber-600 text-white border-amber-600 font-semibold'
                    : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                }`}
              >
                Авто
              </button>
              {[5, 10, 20, 50, Math.round(partMm * moduleParts)].map((val, i) => (
                <button
                  key={`${val}-${i}`}
                  type="button"
                  onClick={() => {
                    setGridStepMode('manual');
                    setManualStepMm(Math.max(1, val));
                  }}
                  className={`px-1.5 py-0.5 rounded border font-mono cursor-pointer ${
                    gridStepMode === 'manual' && manualStepMm === val
                      ? 'bg-amber-600 text-white border-amber-600 font-semibold'
                      : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                  }`}
                >
                  {val}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-600 dark:text-neutral-400">
              Свой шаг (мм):
            </span>
            <div className="w-20">
              <CoordInput
                ariaLabel="Шаг сетки траектории (мм)"
                value={effectiveStepMm}
                step={5}
                onCommit={(v) => {
                  if (v >= 1) {
                    setGridStepMode('manual');
                    setManualStepMm(Math.min(1000, v));
                  }
                }}
              />
            </div>
          </div>

          <label className="block space-y-0.5">
            <div className="flex justify-between text-slate-600 dark:text-neutral-400">
              <span>Яркость сетки</span>
              <span className="font-mono">{gridBrightness}%</span>
            </div>
            <input
              type="range"
              min={20}
              max={100}
              step={5}
              value={gridBrightness}
              onChange={(e) => setGridBrightness(Number(e.target.value))}
              className="w-full accent-amber-600"
            />
          </label>
        </div>
      )}

      {/* Main Drafting Area (Optional Top X & Left Z Rulers + Interactive SVG Plane) */}
      <div
        className={`relative min-h-0 ${
          isFullscreen ? 'flex-1' : 'aspect-square'
        } ${
          showRulers
            ? 'grid grid-cols-[36px_1fr] grid-rows-[22px_1fr]'
            : 'flex flex-col'
        }`}
      >
        {showRulers && (
          <>
            {/* Top-left corner unit badge */}
            <div className="border-r border-b border-slate-200 dark:border-neutral-800 bg-slate-100 dark:bg-neutral-900 flex items-center justify-center text-[9px] font-mono text-slate-500 dark:text-neutral-400 select-none">
              XZ
            </div>

            {/* Top X-axis Ruler */}
            <div className="relative border-b border-slate-200 dark:border-neutral-800 bg-slate-100 dark:bg-neutral-900 overflow-hidden select-none">
              <svg
                viewBox={`0 0 ${canvasSize.w} 22`}
                preserveAspectRatio="none"
                className="w-full h-full block"
              >
                {rulerTicks.xTicks.map((t, i) => (
                  <g key={i}>
                    <line
                      x1={t.pos}
                      y1={14}
                      x2={t.pos}
                      y2={22}
                      stroke="currentColor"
                      className="text-slate-400 dark:text-neutral-600"
                      strokeWidth={1}
                    />
                    <text
                      x={t.pos + 2}
                      y={11}
                      fontSize={9}
                      fontFamily="monospace"
                      fill="currentColor"
                      className="text-slate-600 dark:text-neutral-400"
                    >
                      {t.label}
                    </text>
                  </g>
                ))}
              </svg>
            </div>

            {/* Left Z-axis Ruler */}
            <div className="relative border-r border-slate-200 dark:border-neutral-800 bg-slate-100 dark:bg-neutral-900 overflow-hidden select-none">
              <svg
                viewBox={`0 0 36 ${canvasSize.h}`}
                preserveAspectRatio="none"
                className="w-full h-full block"
              >
                {rulerTicks.zTicks.map((t, i) => (
                  <g key={i}>
                    <line
                      x1={28}
                      y1={t.pos}
                      x2={36}
                      y2={t.pos}
                      stroke="currentColor"
                      className="text-slate-400 dark:text-neutral-600"
                      strokeWidth={1}
                    />
                    <text
                      x={26}
                      y={t.pos + 3}
                      textAnchor="end"
                      fontSize={9}
                      fontFamily="monospace"
                      fill="currentColor"
                      className="text-slate-600 dark:text-neutral-400"
                    >
                      {t.label}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
          </>
        )}

        {/* Interactive SVG Canvas */}
        <div
          ref={containerRef}
          className={`relative overflow-hidden ${
            showRulers ? 'w-full h-full' : 'flex-1 w-full h-full'
          }`}
        >
          <svg
            ref={svgRef}
            viewBox={`0 0 ${canvasSize.w} ${canvasSize.h}`}
            onPointerDown={handleSvgPointerDown}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
            onPointerCancel={handleSvgPointerUp}
            onPointerLeave={() => setCursorWorld(null)}
            onClick={handleSvgClick}
            onWheel={handleSvgWheel}
            role="img"
            aria-label="Сетка рисования траектории протяжки"
            className={`w-full h-full block select-none ${
              toolMode === 'pan' || isSpacePanning
                ? 'cursor-grab active:cursor-grabbing'
                : toolMode === 'edit'
                  ? 'cursor-default'
                  : 'cursor-crosshair'
            }`}
          >
            {/* Grid Lines */}
            {gridLines.xLines.map((gl, idx) => (
              <line
                key={`gx-${idx}`}
                x1={gl.pos}
                y1={0}
                x2={gl.pos}
                y2={canvasSize.h}
                stroke="currentColor"
                className={
                  gl.major
                    ? 'text-slate-300 dark:text-neutral-700'
                    : 'text-slate-200 dark:text-neutral-800'
                }
                strokeOpacity={gl.major ? gridOpacity : gridOpacity * 0.55}
                strokeWidth={gl.major ? 1 : 0.6}
              />
            ))}
            {gridLines.zLines.map((gl, idx) => (
              <line
                key={`gz-${idx}`}
                x1={0}
                y1={gl.pos}
                x2={canvasSize.w}
                y2={gl.pos}
                stroke="currentColor"
                className={
                  gl.major
                    ? 'text-slate-300 dark:text-neutral-700'
                    : 'text-slate-200 dark:text-neutral-800'
                }
                strokeOpacity={gl.major ? gridOpacity : gridOpacity * 0.55}
                strokeWidth={gl.major ? 1 : 0.6}
              />
            ))}

            {/* Origin Axes X=0 and Z=0 */}
            <line
              x1={originScreen.sx}
              y1={0}
              x2={originScreen.sx}
              y2={canvasSize.h}
              stroke="#dc2626"
              strokeOpacity={0.55}
              strokeDasharray="4 3"
              strokeWidth={1.1}
            />
            <line
              x1={0}
              y1={originScreen.sy}
              x2={canvasSize.w}
              y2={originScreen.sy}
              stroke="#16a34a"
              strokeOpacity={0.55}
              strokeDasharray="4 3"
              strokeWidth={1.1}
            />

            {/* Trajectory Polyline */}
            {points.length >= 2 && (
              <polyline
                fill="none"
                stroke="#d97706"
                strokeWidth={isFullscreen ? 2.6 : 2}
                strokeLinejoin="round"
                strokeLinecap="round"
                points={polylineStr}
              />
            )}

            {/* Segment Midpoint Insert Handles & Segment Lengths */}
            {points.map((p, idx) => {
              if (idx >= points.length - 1) return null;
              const next = points[idx + 1];
              const s0 = worldToScreen(p.x, p.z);
              const s1 = worldToScreen(next.x, next.z);
              const mx = (s0.sx + s1.sx) * 0.5;
              const my = (s0.sy + s1.sy) * 0.5;
              const segLen = Math.hypot(next.x - p.x, next.z - p.z);
              const pxSegLen = Math.hypot(s1.sx - s0.sx, s1.sy - s0.sy);

              return (
                <g key={`seg-${idx}`}>
                  {isFullscreen && pxSegLen > 42 && (
                    <text
                      x={mx}
                      y={my - 7}
                      textAnchor="middle"
                      fontSize={10}
                      fontFamily="monospace"
                      fill="currentColor"
                      className="text-slate-600 dark:text-neutral-300 pointer-events-none"
                    >
                      {formatCoord(segLen)} мм
                    </text>
                  )}
                  {(toolMode === 'edit' || isFullscreen) && pxSegLen > 24 && (
                    <g
                      role="button"
                      tabIndex={-1}
                      aria-label={`Вставить узел на сегменте ${idx + 1}`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        insertPointAfter(idx);
                      }}
                      className="cursor-pointer opacity-70 hover:opacity-100"
                    >
                      <circle
                        cx={mx}
                        cy={my}
                        r={5}
                        fill="#0284c7"
                        stroke="#ffffff"
                        strokeWidth={1}
                      />
                      <line
                        x1={mx - 2.5}
                        y1={my}
                        x2={mx + 2.5}
                        y2={my}
                        stroke="#ffffff"
                        strokeWidth={1.2}
                      />
                      <line
                        x1={mx}
                        y1={my - 2.5}
                        x2={mx}
                        y2={my + 2.5}
                        stroke="#ffffff"
                        strokeWidth={1.2}
                      />
                    </g>
                  )}
                </g>
              );
            })}

            {/* Interactive Draggable Nodes */}
            {points.map((p, idx) => {
              const s = worldToScreen(p.x, p.z);
              const isSelected = effectiveSelectedIdx === idx;
              const r = isFullscreen ? (idx === 0 ? 6 : 5) : idx === 0 ? 4.5 : 3.8;
              return (
                <g key={`node-${idx}`}>
                  {isSelected && (
                    <circle
                      cx={s.sx}
                      cy={s.sy}
                      r={r + 3.5}
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth={1.8}
                    />
                  )}
                  <circle
                    cx={s.sx}
                    cy={s.sy}
                    r={r}
                    fill={idx === 0 ? '#16a34a' : isSelected ? '#0284c7' : '#f59e0b'}
                    stroke="#ffffff"
                    strokeWidth={1}
                    className={toolMode === 'pan' ? 'cursor-grab' : 'cursor-move'}
                    onPointerDown={(ev) => {
                      if (toolMode === 'pan' || isSpacePanning || ev.button === 1 || ev.altKey) {
                        return;
                      }
                      ev.stopPropagation();
                      setSelectedIdx(idx);
                      try {
                        ev.currentTarget.ownerSVGElement?.setPointerCapture(
                          ev.pointerId
                        );
                      } catch {
                        // Ignore in jsdom
                      }
                      dragRef.current = {
                        kind: 'node',
                        nodeIdx: idx,
                        moved: false,
                        startClientX: ev.clientX,
                        startClientY: ev.clientY,
                      };
                    }}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setSelectedIdx(idx);
                    }}
                  />
                  {isFullscreen && (
                    <text
                      x={s.sx + r + 4}
                      y={s.sy - r - 2}
                      fontSize={10}
                      fontFamily="monospace"
                      fill="currentColor"
                      className="text-slate-700 dark:text-neutral-200 pointer-events-none"
                    >
                      {idx + 1}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {/* Bottom-Left Cursor Coordinates HUD */}
          <div className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-[10px] font-mono text-slate-600 dark:text-neutral-300 pointer-events-none">
            {cursorWorld
              ? `X:${formatCoord(cursorWorld.x)} Z:${formatCoord(cursorWorld.z)}`
              : `Шаг ${effectiveStepMm} мм`}
          </div>

          {/* Bottom-Right Zoom / Fit / Fullscreen Controls (mirrors 2D CadDesigner) */}
          <div className="absolute bottom-1.5 right-1.5 flex items-center gap-0.5 p-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-slate-700 dark:text-neutral-200">
            <button
              type="button"
              aria-label="Увеличить масштаб траектории"
              title="Увеличить"
              onClick={() => setPxPerMm((p) => Math.min(20, p * 1.25))}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Уменьшить масштаб траектории"
              title="Уменьшить"
              onClick={() => setPxPerMm((p) => Math.max(0.05, p / 1.25))}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Вписать траекторию в экран"
              title="Вписать траекторию в экран"
              onClick={() => fitToPoints()}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label={
                isFullscreen
                  ? 'Свернуть редактор траектории'
                  : 'Открыть редактор траектории на весь экран'
              }
              title={
                isFullscreen
                  ? 'Выйти из полноэкранного режима (Esc)'
                  : 'Траектория на весь экран'
              }
              onClick={handleToggleFullscreen}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
            >
              {isFullscreen ? (
                <Shrink className="w-3.5 h-3.5" />
              ) : (
                <Expand className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  const renderNodeEditorPanel = () => (
    <div className="space-y-2 text-xs">
      {/* Quick Presets & Trajectory Operations */}
      <div className="flex flex-wrap items-center gap-1 text-[11px]">
        {allowNegativeZ && (
          <>
            <button
              type="button"
              onClick={handlePresetCorner}
              className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              title="Угловая траектория 90° в плоскости XZ"
            >
              Угол 90°
            </button>
            <button
              type="button"
              onClick={handlePresetU}
              className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              title="П-образная траектория в плоскости XZ"
            >
              П-путь
            </button>
          </>
        )}
        <button
          type="button"
          onClick={handleCenterPath}
          title="Центрировать траекторию относительно начала координат"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
        >
          <Crosshair className="w-3 h-3" />
          <span>Центр</span>
        </button>
        <button
          type="button"
          onClick={handleReversePath}
          title="Развернуть порядок узлов"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
        >
          <ArrowUpDown className="w-3 h-3" />
          <span>Обратно</span>
        </button>
        <button
          type="button"
          aria-pressed={showShiftPopover}
          onClick={() => setShowShiftPopover((s) => !s)}
          title="Сместить всю траекторию на заданное расстояние"
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border cursor-pointer ${
            showShiftPopover
              ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
              : 'border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800'
          }`}
        >
          <Move className="w-3 h-3" />
          <span>Сдвиг</span>
        </button>
        <button
          type="button"
          onClick={handleReset}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
          title="Сбросить путь протяжки"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Сброс</span>
        </button>
      </div>

      {/* Whole-Trajectory Shift Popover */}
      {showShiftPopover && (
        <div className="p-2 rounded border border-amber-400/70 dark:border-amber-700/70 bg-amber-50/40 dark:bg-amber-950/20 space-y-1.5 text-[11px]">
          <div className="font-medium text-slate-800 dark:text-neutral-200">
            Сместить всю траекторию (мм)
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <label className="flex items-center gap-1">
              <span className="font-mono text-slate-500">ΔX</span>
              <CoordInput
                ariaLabel="Смещение всей траектории по X (мм)"
                value={shiftDx}
                step={effectiveStepMm}
                onCommit={setShiftDx}
              />
            </label>
            <label className="flex items-center gap-1">
              <span className="font-mono text-slate-500">ΔZ</span>
              <CoordInput
                ariaLabel="Смещение всей траектории по Z (мм)"
                value={shiftDz}
                step={effectiveStepMm}
                onCommit={setShiftDz}
              />
            </label>
          </div>
          <div className="flex justify-end gap-1">
            <button
              type="button"
              onClick={() => setShowShiftPopover(false)}
              className="px-2 py-0.5 rounded border border-slate-300 dark:border-neutral-700 cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={handleApplyShiftAll}
              className="px-2 py-0.5 rounded bg-amber-600 text-white font-semibold cursor-pointer"
            >
              Применить
            </button>
          </div>
        </div>
      )}

      {/* Selected Node Coordinate & Offset Editor */}
      {selectedPoint && effectiveSelectedIdx !== null && (
        <div
          role="region"
          aria-label="Редактирование выбранного узла траектории"
          className="p-2 rounded border border-sky-400/70 dark:border-sky-700/70 bg-sky-50/40 dark:bg-sky-950/20 space-y-2 text-[11px]"
        >
          <div className="flex items-center justify-between gap-1">
            <span className="font-semibold text-slate-900 dark:text-neutral-100">
              Узел #{effectiveSelectedIdx + 1} из {points.length}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => insertPointAfter(effectiveSelectedIdx)}
                title="Вставить новый узел после выбранного"
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>Узел</span>
              </button>
              <button
                type="button"
                disabled={points.length <= 2}
                onClick={() => deletePointAt(effectiveSelectedIdx)}
                title={
                  points.length <= 2
                    ? 'Для траектории необходимо минимум 2 узла'
                    : 'Удалить выбранный узел'
                }
                aria-label="Удалить выбранный узел"
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-red-300 dark:border-red-800/70 text-red-700 dark:text-red-400 bg-white dark:bg-neutral-900 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Удалить</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <label className="space-y-0.5">
              <span className="block text-[10px] font-mono text-slate-500 dark:text-neutral-400">
                X (мм)
              </span>
              <CoordInput
                ariaLabel="Координата X выбранного узла (мм)"
                value={selectedPoint.x}
                step={effectiveStepMm}
                onCommit={(nx) =>
                  updatePointAt(effectiveSelectedIdx, {
                    x: nx,
                    y: 0,
                    z: selectedPoint.z,
                  })
                }
              />
            </label>
            <label className="space-y-0.5">
              <span className="block text-[10px] font-mono text-slate-500 dark:text-neutral-400">
                Z (мм)
              </span>
              <CoordInput
                ariaLabel="Координата Z выбранного узла (мм)"
                value={selectedPoint.z}
                step={effectiveStepMm}
                onCommit={(nz) =>
                  updatePointAt(effectiveSelectedIdx, {
                    x: selectedPoint.x,
                    y: 0,
                    z: nz,
                  })
                }
              />
            </label>
          </div>

          {/* Step Nudge Controls */}
          <div className="flex items-center justify-between gap-1 pt-0.5">
            <span className="text-[10px] text-slate-500 dark:text-neutral-400">
              Смещение (±{effectiveStepMm} мм):
            </span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                aria-label="Сместить узел влево"
                onClick={() =>
                  updatePointAt(effectiveSelectedIdx, {
                    x: selectedPoint.x - effectiveStepMm,
                    y: 0,
                    z: selectedPoint.z,
                  })
                }
                className="p-1 rounded border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <ArrowLeft className="w-3 h-3" />
              </button>
              <button
                type="button"
                aria-label="Сместить узел вверх"
                onClick={() =>
                  updatePointAt(effectiveSelectedIdx, {
                    x: selectedPoint.x,
                    y: 0,
                    z: selectedPoint.z + effectiveStepMm,
                  })
                }
                className="p-1 rounded border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                aria-label="Сместить узел вниз"
                onClick={() =>
                  updatePointAt(effectiveSelectedIdx, {
                    x: selectedPoint.x,
                    y: 0,
                    z: selectedPoint.z - effectiveStepMm,
                  })
                }
                className="p-1 rounded border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
              <button
                type="button"
                aria-label="Сместить узел вправо"
                onClick={() =>
                  updatePointAt(effectiveSelectedIdx, {
                    x: selectedPoint.x + effectiveStepMm,
                    y: 0,
                    z: selectedPoint.z,
                  })
                }
                className="p-1 rounded border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Nodes List */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 dark:text-neutral-400">
          <span>Узлы траектории ({points.length})</span>
          <span>L = {totalPathLengthMm.toFixed(1)} мм</span>
        </div>
        <ul
          aria-label="Список узлов траектории"
          className={`space-y-1 overflow-y-auto pr-0.5 ${
            isFullscreen ? 'max-h-[42vh]' : 'max-h-32'
          }`}
        >
          {points.map((pt, idx) => {
            const isSel = effectiveSelectedIdx === idx;
            return (
              <li
                key={idx}
                className={`flex items-center justify-between gap-1 px-1.5 py-1 rounded border text-[11px] ${
                  isSel
                    ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30'
                    : 'border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedIdx(idx)}
                  className="flex-1 min-w-0 flex items-center justify-between gap-1.5 text-left font-mono cursor-pointer"
                >
                  <span className="font-semibold text-slate-700 dark:text-neutral-200">
                    #{idx + 1}
                  </span>
                  <span className="truncate text-slate-600 dark:text-neutral-300">
                    ({formatCoord(pt.x)}, {formatCoord(pt.z)})
                  </span>
                </button>
                <button
                  type="button"
                  disabled={points.length <= 2}
                  onClick={() => deletePointAt(idx)}
                  aria-label={`Удалить узел ${idx + 1}`}
                  title={
                    points.length <= 2
                      ? 'Минимум 2 узла'
                      : `Удалить узел #${idx + 1}`
                  }
                  className="p-0.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );

  // Fullscreen Drafting Window
  if (isFullscreen) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Полноэкранный редактор траектории протяжки"
        className="fixed inset-0 z-50 flex flex-col bg-slate-100 dark:bg-[#0f1115] text-slate-900 dark:text-neutral-100"
      >
        <header className="h-12 px-4 shrink-0 border-b border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Move className="w-4 h-4 text-amber-600" />
            <span>Редактор траектории протяжки (плоскость XZ, Y=0)</span>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="hidden sm:inline font-mono text-slate-500 dark:text-neutral-400">
              Стрелки — сдвиг узла • Delete — удалить • Колесо — зум • Esc — выйти
            </span>
            <button
              type="button"
              onClick={handleToggleFullscreen}
              className="px-2.5 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Shrink className="w-3.5 h-3.5" />
              <span>Свернуть (Esc)</span>
            </button>
          </div>
        </header>

        <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
          <div className="flex-1 min-h-0 p-3 flex flex-col">
            {renderCoordinatePlane()}
          </div>
          <aside className="w-full lg:w-80 shrink-0 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 overflow-y-auto">
            {renderNodeEditorPanel()}
          </aside>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {renderCoordinatePlane()}
      {renderNodeEditorPanel()}
    </div>
  );
}
