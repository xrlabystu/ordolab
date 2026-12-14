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

export type SketchPlane = 'XZ' | 'XY' | 'ZY';

interface SweepSketchPadProps {
  points: Vec3[];
  onChange: (points: Vec3[]) => void;
  gridStepMm: number;
  allowNegativeZ?: boolean;
  allowPlaneSwitch?: boolean;
  defaultPlane?: SketchPlane;
  partMm?: number;
  moduleParts?: 12 | 18;
}

type SketchToolMode = 'add' | 'edit' | 'pan';
type AxisKey = 'x' | 'y' | 'z';

interface PlaneMeta {
  id: SketchPlane;
  label: string;
  shortTitle: string;
  fullTitle: string;
  hAxis: AxisKey;
  vAxis: AxisKey;
  thirdAxis: AxisKey;
  vIncreasesDown: boolean;
  hLabel: string;
  vLabel: string;
  thirdLabel: string;
  hAxisColor: string;
  vAxisColor: string;
}

const PLANE_CONFIG: Record<SketchPlane, PlaneMeta> = {
  XZ: {
    id: 'XZ',
    label: 'XZ',
    shortTitle: 'Сверху',
    fullTitle: 'XZ (сверху)',
    hAxis: 'x',
    vAxis: 'z',
    thirdAxis: 'y',
    vIncreasesDown: true,
    hLabel: 'X',
    vLabel: 'Z',
    thirdLabel: 'Y',
    hAxisColor: '#dc2626',
    vAxisColor: '#16a34a',
  },
  XY: {
    id: 'XY',
    label: 'XY',
    shortTitle: 'Спереди',
    fullTitle: 'XY (спереди)',
    hAxis: 'x',
    vAxis: 'y',
    thirdAxis: 'z',
    vIncreasesDown: false,
    hLabel: 'X',
    vLabel: 'Y',
    thirdLabel: 'Z',
    hAxisColor: '#dc2626',
    vAxisColor: '#2563eb',
  },
  ZY: {
    id: 'ZY',
    label: 'ZY',
    shortTitle: 'Сбоку',
    fullTitle: 'ZY (сбоку)',
    hAxis: 'z',
    vAxis: 'y',
    thirdAxis: 'x',
    vIncreasesDown: false,
    hLabel: 'Z',
    vLabel: 'Y',
    thirdLabel: 'X',
    hAxisColor: '#16a34a',
    vAxisColor: '#2563eb',
  },
};

const PLANE_ORDER: SketchPlane[] = ['XZ', 'XY', 'ZY'];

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

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function getPlaneUV(pt: Vec3, meta: PlaneMeta): { u: number; v: number } {
  return { u: pt[meta.hAxis], v: pt[meta.vAxis] };
}

function buildVec3FromPlane(
  meta: PlaneMeta,
  u: number,
  v: number,
  thirdVal: number
): Vec3 {
  const res: Vec3 = { x: 0, y: 0, z: 0 };
  res[meta.hAxis] = u;
  res[meta.vAxis] = v;
  res[meta.thirdAxis] = thirdVal;
  return res;
}

function computeFitParams(
  pts: Vec3[],
  meta: PlaneMeta,
  w: number,
  h: number,
  allowNegativeZ: boolean
): { center: { u: number; v: number }; pxPerMm: number } {
  let minU = -100;
  let maxU = 100;
  let minV = meta.vAxis === 'z' && !allowNegativeZ ? 0 : -100;
  let maxV = 160;

  if (pts.length > 0) {
    minU = 0;
    maxU = 0;
    minV = 0;
    maxV = 0;
    for (const p of pts) {
      const { u, v } = getPlaneUV(p, meta);
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
  }
  const spanU = Math.max(120, (maxU - minU) * 1.35 + 80);
  const spanV = Math.max(120, (maxV - minV) * 1.35 + 80);
  const pxPerMm = Math.max(0.06, Math.min(12, Math.min(w / spanU, h / spanV)));
  return {
    center: {
      u: (minU + maxU) * 0.5,
      v: (minV + maxV) * 0.5,
    },
    pxPerMm,
  };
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
      onCommit(round2(parsed));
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
            onCommit(round2(parsed));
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
          const next = round2(value + step);
          setDraft(formatCoord(next));
          onCommit(next);
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          const next = round2(value - step);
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
  allowPlaneSwitch = false,
  defaultPlane = 'XZ',
  partMm = 10,
  moduleParts = 12,
}: SweepSketchPadProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const initialPlane: SketchPlane = allowPlaneSwitch ? defaultPlane : 'XZ';
  const [activePlane, setActivePlane] = useState<SketchPlane>(initialPlane);
  const effectivePlane: SketchPlane = allowPlaneSwitch ? activePlane : 'XZ';
  const planeMeta = PLANE_CONFIG[effectivePlane];
  const canNegativeZ = allowNegativeZ || allowPlaneSwitch;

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
  const [shiftDelta, setShiftDelta] = useState<Vec3>({ x: 0, y: 0, z: 0 });

  const [selectedIdx, setSelectedIdx] = useState<number | null>(
    points.length > 0 ? 0 : null
  );
  const [cursorWorld, setCursorWorld] = useState<{ u: number; v: number } | null>(
    null
  );

  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({
    w: DEFAULT_INLINE_SIZE,
    h: DEFAULT_INLINE_SIZE,
  });

  // Viewport transform in active plane coordinates (u = horizontal, v = vertical)
  const [viewCenter, setViewCenter] = useState<{ u: number; v: number }>(() =>
    computeFitParams(
      points,
      PLANE_CONFIG[initialPlane],
      DEFAULT_INLINE_SIZE,
      DEFAULT_INLINE_SIZE,
      canNegativeZ
    ).center
  );
  const [pxPerMm, setPxPerMm] = useState<number>(() =>
    computeFitParams(
      points,
      PLANE_CONFIG[initialPlane],
      DEFAULT_INLINE_SIZE,
      DEFAULT_INLINE_SIZE,
      canNegativeZ
    ).pxPerMm
  );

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
        startCenter: { u: number; v: number };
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
    let frameId = 0;
    const update = () => {
      const w = Math.max(160, Math.round(el.clientWidth));
      const h = Math.max(160, Math.round(el.clientHeight));
      setCanvasSize((prev) =>
        prev.w === w && prev.h === h ? prev : { w, h }
      );
    };
    const scheduleUpdate = () => {
      if (frameId) window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(() => {
        frameId = 0;
        update();
      });
    };
    update();
    const ro = new ResizeObserver(scheduleUpdate);
    ro.observe(el);
    return () => {
      if (frameId) window.cancelAnimationFrame(frameId);
      ro.disconnect();
    };
  }, [isFullscreen]);

  const fitToPoints = useCallback(
    (
      targetPlane: PlaneMeta = planeMeta,
      targetW?: number,
      targetH?: number
    ) => {
      const w = targetW ?? canvasSize.w;
      const h = targetH ?? canvasSize.h;
      const fitted = computeFitParams(points, targetPlane, w, h, canNegativeZ);
      setViewCenter(fitted.center);
      setPxPerMm(fitted.pxPerMm);
    },
    [canNegativeZ, canvasSize.h, canvasSize.w, planeMeta, points]
  );

  const handleSelectPlane = useCallback(
    (nextPlane: SketchPlane) => {
      if (!allowPlaneSwitch) return;
      setActivePlane(nextPlane);
      setCursorWorld(null);
      fitToPoints(PLANE_CONFIG[nextPlane]);
    },
    [allowPlaneSwitch, fitToPoints]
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
    (wu: number, wv: number) => ({
      sx: canvasSize.w / 2 + (wu - viewCenter.u) * pxPerMm,
      sy: planeMeta.vIncreasesDown
        ? canvasSize.h / 2 + (wv - viewCenter.v) * pxPerMm
        : canvasSize.h / 2 - (wv - viewCenter.v) * pxPerMm,
    }),
    [
      canvasSize.h,
      canvasSize.w,
      planeMeta.vIncreasesDown,
      pxPerMm,
      viewCenter.u,
      viewCenter.v,
    ]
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
      u: viewCenter.u + (sx - canvasSize.w / 2) / pxPerMm,
      v: planeMeta.vIncreasesDown
        ? viewCenter.v + (sy - canvasSize.h / 2) / pxPerMm
        : viewCenter.v - (sy - canvasSize.h / 2) / pxPerMm,
    }),
    [
      canvasSize.h,
      canvasSize.w,
      planeMeta.vIncreasesDown,
      pxPerMm,
      viewCenter.u,
      viewCenter.v,
    ]
  );

  const snapPlaneCoords = useCallback(
    (wu: number, wv: number): { u: number; v: number } => {
      const rawU =
        planeMeta.hAxis === 'z' && !canNegativeZ ? Math.max(0, wu) : wu;
      const rawV =
        planeMeta.vAxis === 'z' && !canNegativeZ ? Math.max(0, wv) : wv;
      const u = snapToGrid
        ? Math.round(rawU / effectiveStepMm) * effectiveStepMm
        : Math.round(rawU * 10) / 10;
      const v = snapToGrid
        ? Math.round(rawV / effectiveStepMm) * effectiveStepMm
        : Math.round(rawV * 10) / 10;
      return {
        u:
          planeMeta.hAxis === 'z' && !canNegativeZ
            ? Math.max(0, round2(u))
            : round2(u),
        v:
          planeMeta.vAxis === 'z' && !canNegativeZ
            ? Math.max(0, round2(v))
            : round2(v),
      };
    },
    [canNegativeZ, effectiveStepMm, planeMeta.hAxis, planeMeta.vAxis, snapToGrid]
  );

  const updatePointAt = useCallback(
    (idx: number, nextPt: Vec3) => {
      if (idx < 0 || idx >= points.length) return;
      const clamped: Vec3 = {
        x: round2(nextPt.x),
        y: allowPlaneSwitch ? round2(nextPt.y) : 0,
        z: canNegativeZ ? round2(nextPt.z) : Math.max(0, round2(nextPt.z)),
      };
      const next = points.map((p, i) => (i === idx ? clamped : p));
      onChange(next);
    },
    [allowPlaneSwitch, canNegativeZ, onChange, points]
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
          x: round2((a.x + b.x) * 0.5),
          y: allowPlaneSwitch ? round2((a.y + b.y) * 0.5) : 0,
          z: round2((a.z + b.z) * 0.5),
        };
      } else {
        const prev = points[clampedIdx - 1];
        const aUV = getPlaneUV(a, planeMeta);
        const prevUV = prev ? getPlaneUV(prev, planeMeta) : null;
        let du = prevUV ? aUV.u - prevUV.u : 0;
        let dv = prevUV ? aUV.v - prevUV.v : 60;
        let len = Math.hypot(du, dv);
        if (len < 1e-4) {
          du = 0;
          dv = 60;
          len = 60;
        }
        const ext = Math.max(effectiveStepMm * 2, 40);
        const snapped = snapPlaneCoords(
          aUV.u + (du / len) * ext,
          aUV.v + (dv / len) * ext
        );
        inserted = buildVec3FromPlane(
          planeMeta,
          snapped.u,
          snapped.v,
          allowPlaneSwitch ? a[planeMeta.thirdAxis] : 0
        );
      }
      const next = [
        ...points.slice(0, clampedIdx + 1),
        inserted,
        ...points.slice(clampedIdx + 1),
      ];
      onChange(next);
      setSelectedIdx(clampedIdx + 1);
    },
    [
      allowPlaneSwitch,
      effectiveStepMm,
      onChange,
      planeMeta,
      points,
      snapPlaneCoords,
    ]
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
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of points) {
      const { u, v } = getPlaneUV(p, planeMeta);
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const cu = (minU + maxU) * 0.5;
    const cv =
      planeMeta.vAxis === 'z' && !canNegativeZ ? minV : (minV + maxV) * 0.5;
    const next = points.map((p) => {
      const uv = getPlaneUV(p, planeMeta);
      return buildVec3FromPlane(
        planeMeta,
        round2(uv.u - cu),
        round2(uv.v - cv),
        allowPlaneSwitch ? round2(p[planeMeta.thirdAxis]) : 0
      );
    });
    onChange(next);
    setViewCenter({
      u: 0,
      v:
        planeMeta.vAxis === 'z' && !canNegativeZ
          ? (maxV - minV) * 0.5
          : 0,
    });
  }, [allowPlaneSwitch, canNegativeZ, onChange, planeMeta, points]);

  const handleApplyShiftAll = useCallback(() => {
    if (shiftDelta.x === 0 && shiftDelta.y === 0 && shiftDelta.z === 0) return;
    const next = points.map((p) => ({
      x: round2(p.x + shiftDelta.x),
      y: allowPlaneSwitch ? round2(p.y + shiftDelta.y) : 0,
      z: canNegativeZ
        ? round2(p.z + shiftDelta.z)
        : Math.max(0, round2(p.z + shiftDelta.z)),
    }));
    onChange(next);
    setShiftDelta({ x: 0, y: 0, z: 0 });
    setShowShiftPopover(false);
  }, [allowPlaneSwitch, canNegativeZ, onChange, points, shiftDelta]);

  const handleReset = useCallback(() => {
    const initial: Vec3[] = canNegativeZ
      ? [
          buildVec3FromPlane(planeMeta, 0, -120, 0),
          buildVec3FromPlane(planeMeta, 0, 120, 0),
        ]
      : [
          { x: 0, y: 0, z: 0 },
          { x: 0, y: 0, z: 160 },
        ];
    onChange(initial);
    setSelectedIdx(0);
  }, [canNegativeZ, onChange, planeMeta]);

  const handlePresetCorner = useCallback(() => {
    onChange([
      buildVec3FromPlane(planeMeta, 0, -120, 0),
      buildVec3FromPlane(planeMeta, 0, 120, 0),
      buildVec3FromPlane(planeMeta, 180, 120, 0),
    ]);
    setSelectedIdx(1);
  }, [onChange, planeMeta]);

  const handlePresetU = useCallback(() => {
    onChange([
      buildVec3FromPlane(planeMeta, -120, -120, 0),
      buildVec3FromPlane(planeMeta, -120, 120, 0),
      buildVec3FromPlane(planeMeta, 120, 120, 0),
      buildVec3FromPlane(planeMeta, 120, -120, 0),
    ]);
    setSelectedIdx(0);
  }, [onChange, planeMeta]);

  // Keyboard shortcuts when fullscreen modal is open (Escape, Delete/Backspace, Space pan, Arrows)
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
          const du =
            ev.key === 'ArrowRight'
              ? effectiveStepMm
              : ev.key === 'ArrowLeft'
                ? -effectiveStepMm
                : 0;
          const vUpSign = planeMeta.vIncreasesDown ? -1 : 1;
          const dv =
            ev.key === 'ArrowUp'
              ? vUpSign * effectiveStepMm
              : ev.key === 'ArrowDown'
                ? -vUpSign * effectiveStepMm
                : 0;
          const curUV = getPlaneUV(cur, planeMeta);
          updatePointAt(
            effectiveSelectedIdx,
            buildVec3FromPlane(
              planeMeta,
              curUV.u + du,
              curUV.v + dv,
              allowPlaneSwitch ? cur[planeMeta.thirdAxis] : 0
            )
          );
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
    allowPlaneSwitch,
    deletePointAt,
    effectiveSelectedIdx,
    effectiveStepMm,
    isFullscreen,
    planeMeta,
    points,
    updatePointAt,
  ]);

  // SVG Pointer & Wheel handlers
  const handleSvgPointerDown = (ev: React.PointerEvent<SVGSVGElement>) => {
    const activePan =
      toolMode === 'pan' || isSpacePanning || ev.button === 1 || ev.altKey;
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
      setCursorWorld(snapPlaneCoords(raw.u, raw.v));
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
        u: drag.startCenter.u - (dxPx * scaleX) / pxPerMm,
        v: planeMeta.vIncreasesDown
          ? drag.startCenter.v - (dyPx * scaleY) / pxPerMm
          : drag.startCenter.v + (dyPx * scaleY) / pxPerMm,
      });
    } else if (drag.kind === 'node' && scr) {
      const raw = screenToWorldRaw(scr.sx, scr.sy);
      const snapped = snapPlaneCoords(raw.u, raw.v);
      const existing = points[drag.nodeIdx];
      const thirdVal =
        allowPlaneSwitch && existing ? existing[planeMeta.thirdAxis] : 0;
      updatePointAt(
        drag.nodeIdx,
        buildVec3FromPlane(planeMeta, snapped.u, snapped.v, thirdVal)
      );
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
    const snapped = snapPlaneCoords(raw.u, raw.v);
    const refPoint =
      (effectiveSelectedIdx !== null ? points[effectiveSelectedIdx] : null) ??
      points[points.length - 1];
    const thirdVal =
      allowPlaneSwitch && refPoint ? refPoint[planeMeta.thirdAxis] : 0;
    const pt = buildVec3FromPlane(planeMeta, snapped.u, snapped.v, thirdVal);
    const last = points[points.length - 1];
    if (
      last &&
      Math.hypot(pt.x - last.x, pt.y - last.y, pt.z - last.z) < 0.5
    ) {
      return;
    }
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
      u: before.u - (scr.sx - canvasSize.w / 2) / nextPx,
      v: planeMeta.vIncreasesDown
        ? before.v - (scr.sy - canvasSize.h / 2) / nextPx
        : before.v + (scr.sy - canvasSize.h / 2) / nextPx,
    });
  };

  // Visible world bounds & grid lines in active plane
  const visibleBounds = useMemo(() => {
    const halfW = canvasSize.w / 2 / pxPerMm;
    const halfH = canvasSize.h / 2 / pxPerMm;
    return {
      minU: viewCenter.u - halfW,
      maxU: viewCenter.u + halfW,
      minV: viewCenter.v - halfH,
      maxV: viewCenter.v + halfH,
    };
  }, [canvasSize.h, canvasSize.w, pxPerMm, viewCenter.u, viewCenter.v]);

  const gridLines = useMemo(() => {
    const step = effectiveStepMm;
    const uLines: Array<{ pos: number; world: number; major: boolean }> = [];
    const vLines: Array<{ pos: number; world: number; major: boolean }> = [];

    const startU = Math.floor(visibleBounds.minU / step) * step;
    const endU = Math.ceil(visibleBounds.maxU / step) * step;
    const maxCount = 120;
    let count = 0;
    for (let u = startU; u <= endU && count < maxCount; u += step, count++) {
      const sx = canvasSize.w / 2 + (u - viewCenter.u) * pxPerMm;
      const major = Math.abs(Math.round(u / step) % 5) === 0;
      uLines.push({ pos: sx, world: u, major });
    }

    const startV = Math.floor(visibleBounds.minV / step) * step;
    const endV = Math.ceil(visibleBounds.maxV / step) * step;
    count = 0;
    for (let v = startV; v <= endV && count < maxCount; v += step, count++) {
      const sy = planeMeta.vIncreasesDown
        ? canvasSize.h / 2 + (v - viewCenter.v) * pxPerMm
        : canvasSize.h / 2 - (v - viewCenter.v) * pxPerMm;
      const major = Math.abs(Math.round(v / step) % 5) === 0;
      vLines.push({ pos: sy, world: v, major });
    }

    return { uLines, vLines };
  }, [
    canvasSize.h,
    canvasSize.w,
    effectiveStepMm,
    planeMeta.vIncreasesDown,
    pxPerMm,
    viewCenter.u,
    viewCenter.v,
    visibleBounds,
  ]);

  const rulerTicks = useMemo(() => {
    const tickStep = niceTickStep(pxPerMm, isFullscreen ? 52 : 44);
    const uTicks: Array<{ pos: number; label: string }> = [];
    const vTicks: Array<{ pos: number; label: string }> = [];

    const startU = Math.floor(visibleBounds.minU / tickStep) * tickStep;
    const endU = Math.ceil(visibleBounds.maxU / tickStep) * tickStep;
    let c = 0;
    for (let u = startU; u <= endU && c < 60; u += tickStep, c++) {
      const pos = canvasSize.w / 2 + (u - viewCenter.u) * pxPerMm;
      if (pos >= 0 && pos <= canvasSize.w) {
        uTicks.push({ pos, label: formatCoord(u) });
      }
    }

    const startV = Math.floor(visibleBounds.minV / tickStep) * tickStep;
    const endV = Math.ceil(visibleBounds.maxV / tickStep) * tickStep;
    c = 0;
    for (let v = startV; v <= endV && c < 60; v += tickStep, c++) {
      const pos = planeMeta.vIncreasesDown
        ? canvasSize.h / 2 + (v - viewCenter.v) * pxPerMm
        : canvasSize.h / 2 - (v - viewCenter.v) * pxPerMm;
      if (pos >= 0 && pos <= canvasSize.h) {
        vTicks.push({ pos, label: formatCoord(v) });
      }
    }

    return { uTicks, vTicks, tickStep };
  }, [
    canvasSize.h,
    canvasSize.w,
    isFullscreen,
    planeMeta.vIncreasesDown,
    pxPerMm,
    viewCenter.u,
    viewCenter.v,
    visibleBounds,
  ]);

  const totalPathLengthMm = useMemo(() => {
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      total += Math.hypot(
        points[i].x - points[i - 1].x,
        points[i].y - points[i - 1].y,
        points[i].z - points[i - 1].z
      );
    }
    return total;
  }, [points]);

  const originScreen = worldToScreen(0, 0);
  const polylineStr = points
    .map((p) => {
      const uv = getPlaneUV(p, planeMeta);
      const s = worldToScreen(uv.u, uv.v);
      return `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
    })
    .join(' ');

  const selectedPoint =
    effectiveSelectedIdx !== null ? points[effectiveSelectedIdx] : null;
  const gridOpacity = Math.max(0.15, Math.min(1, gridBrightness / 100));

  const renderPlaneSwitcher = (compact = false) => {
    if (!allowPlaneSwitch) return null;
    if (compact) {
      return (
        <div
          role="group"
          aria-label="Плоскость редактирования траектории"
          className="inline-flex items-center gap-1"
        >
          {PLANE_ORDER.map((pid) => {
            const meta = PLANE_CONFIG[pid];
            const isActive = effectivePlane === pid;
            return (
              <button
                key={pid}
                type="button"
                aria-pressed={isActive}
                onClick={() => handleSelectPlane(pid)}
                title={`Редактировать траекторию в плоскости ${meta.fullTitle}`}
                className={`px-2 py-1 rounded border text-[11px] transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-amber-600 text-white border-amber-600 font-semibold'
                    : 'bg-slate-50 dark:bg-neutral-950 text-slate-700 dark:text-neutral-300 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                }`}
              >
                {meta.fullTitle}
              </button>
            );
          })}
        </div>
      );
    }

    return (
      <div
        role="group"
        aria-label="Плоскость редактирования траектории"
        className="space-y-1 text-xs"
      >
        <div className="flex items-center justify-between">
          <span className="font-medium text-slate-700 dark:text-neutral-200">
            Рабочая плоскость
          </span>
          <span className="font-mono text-[10px] text-amber-700 dark:text-amber-400">
            {planeMeta.fullTitle}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {PLANE_ORDER.map((pid) => {
            const meta = PLANE_CONFIG[pid];
            const isActive = effectivePlane === pid;
            return (
              <button
                key={pid}
                type="button"
                aria-pressed={isActive}
                onClick={() => handleSelectPlane(pid)}
                title={`Редактировать траекторию в плоскости ${meta.fullTitle}`}
                className={`py-1 px-1.5 rounded border text-[11px] text-center leading-tight transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-amber-600 text-white border-amber-600 font-semibold'
                    : 'bg-slate-50 dark:bg-neutral-950 text-slate-700 dark:text-neutral-300 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                }`}
              >
                <span className="block font-mono font-semibold">{meta.label}</span>
                <span className="block text-[9px] opacity-90">
                  ({meta.shortTitle.toLowerCase()})
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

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
              Сетка и плоскость ({planeMeta.label}, мм)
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

      {/* Main Drafting Area (Optional Top Horizontal & Left Vertical Rulers + Interactive SVG Plane) */}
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
            {/* Top-left corner plane badge */}
            <div
              data-testid="sketch-plane-badge"
              className="border-r border-b border-slate-200 dark:border-neutral-800 bg-slate-100 dark:bg-neutral-900 flex items-center justify-center text-[9px] font-mono font-semibold text-slate-600 dark:text-neutral-300 select-none"
            >
              {planeMeta.label}
            </div>

            {/* Top Horizontal-axis Ruler */}
            <div className="relative border-b border-slate-200 dark:border-neutral-800 bg-slate-100 dark:bg-neutral-900 overflow-hidden select-none">
              <svg
                viewBox={`0 0 ${canvasSize.w} 22`}
                preserveAspectRatio="none"
                className="w-full h-full block"
              >
                {rulerTicks.uTicks.map((t, i) => (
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

            {/* Left Vertical-axis Ruler */}
            <div className="relative border-r border-slate-200 dark:border-neutral-800 bg-slate-100 dark:bg-neutral-900 overflow-hidden select-none">
              <svg
                viewBox={`0 0 36 ${canvasSize.h}`}
                preserveAspectRatio="none"
                className="w-full h-full block"
              >
                {rulerTicks.vTicks.map((t, i) => (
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
            {gridLines.uLines.map((gl, idx) => (
              <line
                key={`gu-${idx}`}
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
            {gridLines.vLines.map((gl, idx) => (
              <line
                key={`gv-${idx}`}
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

            {/* Origin Axes (hAxis=0 vertical, vAxis=0 horizontal) */}
            <line
              x1={originScreen.sx}
              y1={0}
              x2={originScreen.sx}
              y2={canvasSize.h}
              stroke={planeMeta.hAxisColor}
              strokeOpacity={0.55}
              strokeDasharray="4 3"
              strokeWidth={1.1}
            />
            <line
              x1={0}
              y1={originScreen.sy}
              x2={canvasSize.w}
              y2={originScreen.sy}
              stroke={planeMeta.vAxisColor}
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
              const uv0 = getPlaneUV(p, planeMeta);
              const uv1 = getPlaneUV(next, planeMeta);
              const s0 = worldToScreen(uv0.u, uv0.v);
              const s1 = worldToScreen(uv1.u, uv1.v);
              const mx = (s0.sx + s1.sx) * 0.5;
              const my = (s0.sy + s1.sy) * 0.5;
              const segLen = Math.hypot(
                next.x - p.x,
                next.y - p.y,
                next.z - p.z
              );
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
              const uv = getPlaneUV(p, planeMeta);
              const s = worldToScreen(uv.u, uv.v);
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
                      if (
                        toolMode === 'pan' ||
                        isSpacePanning ||
                        ev.button === 1 ||
                        ev.altKey
                      ) {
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
              ? `${planeMeta.hLabel}:${formatCoord(cursorWorld.u)} ${planeMeta.vLabel}:${formatCoord(cursorWorld.v)}`
              : `${planeMeta.label} · Шаг ${effectiveStepMm} мм`}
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
              onClick={() => fitToPoints(planeMeta)}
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

  const vUpDelta = planeMeta.vIncreasesDown ? -effectiveStepMm : effectiveStepMm;
  const vDownDelta = planeMeta.vIncreasesDown ? effectiveStepMm : -effectiveStepMm;

  const renderNodeEditorPanel = () => (
    <div className="space-y-2 text-xs">
      {/* Quick Presets & Trajectory Operations */}
      <div className="flex flex-wrap items-center gap-1 text-[11px]">
        {canNegativeZ && (
          <>
            <button
              type="button"
              onClick={handlePresetCorner}
              className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              title={`Угловая траектория 90° в плоскости ${planeMeta.label}`}
            >
              Угол 90°
            </button>
            <button
              type="button"
              onClick={handlePresetU}
              className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              title={`П-образная траектория в плоскости ${planeMeta.label}`}
            >
              П-путь
            </button>
          </>
        )}
        <button
          type="button"
          onClick={handleCenterPath}
          title={`Центрировать траекторию в плоскости ${planeMeta.label}`}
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
          <div
            className={`grid gap-1.5 ${
              allowPlaneSwitch ? 'grid-cols-3' : 'grid-cols-2'
            }`}
          >
            <label className="flex items-center gap-1">
              <span className="font-mono text-slate-500">ΔX</span>
              <CoordInput
                ariaLabel="Смещение всей траектории по X (мм)"
                value={shiftDelta.x}
                step={effectiveStepMm}
                onCommit={(dx) => setShiftDelta((s) => ({ ...s, x: dx }))}
              />
            </label>
            {allowPlaneSwitch && (
              <label className="flex items-center gap-1">
                <span className="font-mono text-slate-500">ΔY</span>
                <CoordInput
                  ariaLabel="Смещение всей траектории по Y (мм)"
                  value={shiftDelta.y}
                  step={effectiveStepMm}
                  onCommit={(dy) => setShiftDelta((s) => ({ ...s, y: dy }))}
                />
              </label>
            )}
            <label className="flex items-center gap-1">
              <span className="font-mono text-slate-500">ΔZ</span>
              <CoordInput
                ariaLabel="Смещение всей траектории по Z (мм)"
                value={shiftDelta.z}
                step={effectiveStepMm}
                onCommit={(dz) => setShiftDelta((s) => ({ ...s, z: dz }))}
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

          <div
            className={`grid gap-1.5 ${
              allowPlaneSwitch ? 'grid-cols-3' : 'grid-cols-2'
            }`}
          >
            <label className="space-y-0.5">
              <span
                className={`block text-[10px] font-mono ${
                  allowPlaneSwitch &&
                  (planeMeta.hAxis === 'x' || planeMeta.vAxis === 'x')
                    ? 'text-amber-700 dark:text-amber-400 font-semibold'
                    : 'text-slate-500 dark:text-neutral-400'
                }`}
              >
                X (мм)
              </span>
              <CoordInput
                ariaLabel="Координата X выбранного узла (мм)"
                value={selectedPoint.x}
                step={effectiveStepMm}
                onCommit={(nx) =>
                  updatePointAt(effectiveSelectedIdx, {
                    x: nx,
                    y: allowPlaneSwitch ? selectedPoint.y : 0,
                    z: selectedPoint.z,
                  })
                }
              />
            </label>
            {allowPlaneSwitch && (
              <label className="space-y-0.5">
                <span
                  className={`block text-[10px] font-mono ${
                    planeMeta.hAxis === 'y' || planeMeta.vAxis === 'y'
                      ? 'text-amber-700 dark:text-amber-400 font-semibold'
                      : 'text-slate-500 dark:text-neutral-400'
                  }`}
                >
                  Y (мм)
                </span>
                <CoordInput
                  ariaLabel="Координата Y выбранного узла (мм)"
                  value={selectedPoint.y}
                  step={effectiveStepMm}
                  onCommit={(ny) =>
                    updatePointAt(effectiveSelectedIdx, {
                      x: selectedPoint.x,
                      y: ny,
                      z: selectedPoint.z,
                    })
                  }
                />
              </label>
            )}
            <label className="space-y-0.5">
              <span
                className={`block text-[10px] font-mono ${
                  allowPlaneSwitch &&
                  (planeMeta.hAxis === 'z' || planeMeta.vAxis === 'z')
                    ? 'text-amber-700 dark:text-amber-400 font-semibold'
                    : 'text-slate-500 dark:text-neutral-400'
                }`}
              >
                Z (мм)
              </span>
              <CoordInput
                ariaLabel="Координата Z выбранного узла (мм)"
                value={selectedPoint.z}
                step={effectiveStepMm}
                onCommit={(nz) =>
                  updatePointAt(effectiveSelectedIdx, {
                    x: selectedPoint.x,
                    y: allowPlaneSwitch ? selectedPoint.y : 0,
                    z: nz,
                  })
                }
              />
            </label>
          </div>

          {/* Step Nudge Controls along active plane axes */}
          <div className="flex items-center justify-between gap-1 pt-0.5">
            <span className="text-[10px] text-slate-500 dark:text-neutral-400">
              Смещение в {planeMeta.label} (±{effectiveStepMm} мм):
            </span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                aria-label="Сместить узел влево"
                title={`Влево (-${planeMeta.hLabel})`}
                onClick={() => {
                  const uv = getPlaneUV(selectedPoint, planeMeta);
                  updatePointAt(
                    effectiveSelectedIdx,
                    buildVec3FromPlane(
                      planeMeta,
                      uv.u - effectiveStepMm,
                      uv.v,
                      allowPlaneSwitch ? selectedPoint[planeMeta.thirdAxis] : 0
                    )
                  );
                }}
                className="p-1 rounded border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <ArrowLeft className="w-3 h-3" />
              </button>
              <button
                type="button"
                aria-label="Сместить узел вверх"
                title={`Вверх (${vUpDelta >= 0 ? '+' : '-'}${planeMeta.vLabel})`}
                onClick={() => {
                  const uv = getPlaneUV(selectedPoint, planeMeta);
                  updatePointAt(
                    effectiveSelectedIdx,
                    buildVec3FromPlane(
                      planeMeta,
                      uv.u,
                      uv.v + vUpDelta,
                      allowPlaneSwitch ? selectedPoint[planeMeta.thirdAxis] : 0
                    )
                  );
                }}
                className="p-1 rounded border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                aria-label="Сместить узел вниз"
                title={`Вниз (${vDownDelta >= 0 ? '+' : '-'}${planeMeta.vLabel})`}
                onClick={() => {
                  const uv = getPlaneUV(selectedPoint, planeMeta);
                  updatePointAt(
                    effectiveSelectedIdx,
                    buildVec3FromPlane(
                      planeMeta,
                      uv.u,
                      uv.v + vDownDelta,
                      allowPlaneSwitch ? selectedPoint[planeMeta.thirdAxis] : 0
                    )
                  );
                }}
                className="p-1 rounded border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
              <button
                type="button"
                aria-label="Сместить узел вправо"
                title={`Вправо (+${planeMeta.hLabel})`}
                onClick={() => {
                  const uv = getPlaneUV(selectedPoint, planeMeta);
                  updatePointAt(
                    effectiveSelectedIdx,
                    buildVec3FromPlane(
                      planeMeta,
                      uv.u + effectiveStepMm,
                      uv.v,
                      allowPlaneSwitch ? selectedPoint[planeMeta.thirdAxis] : 0
                    )
                  );
                }}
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
                    {allowPlaneSwitch
                      ? `(${formatCoord(pt.x)}, ${formatCoord(pt.y)}, ${formatCoord(pt.z)})`
                      : `(${formatCoord(pt.x)}, ${formatCoord(pt.z)})`}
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
          <div className="flex items-center gap-3 text-sm font-semibold min-w-0">
            <div className="flex items-center gap-2 shrink-0">
              <Move className="w-4 h-4 text-amber-600" />
              <span>
                Редактор траектории протяжки (плоскость {planeMeta.fullTitle}
                {!allowPlaneSwitch ? ', Y=0' : ''})
              </span>
            </div>
            {renderPlaneSwitcher(true)}
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="hidden xl:inline font-mono text-slate-500 dark:text-neutral-400">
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
      {renderPlaneSwitcher(false)}
      {renderCoordinatePlane()}
      {renderNodeEditorPanel()}
    </div>
  );
}
