'use client';

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpDown,
  BookOpen,
  Box,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Crosshair,
  Download,
  Expand,
  Eye,
  EyeOff,
  FilePlus2,
  FileText,
  FolderPlus,
  Grid3x3,
  Hand,
  Image as ImageIcon,
  Layers,
  Lock,
  Magnet,
  Maximize2,
  MousePointer,
  PenTool,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Scissors,
  Settings,
  Shrink,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCadSession } from '@/components/CadSessionProvider';
import UiThemeToggle from '@/components/UiThemeToggle';
import type { Point2D } from '@/lib/cad-engine';
import {
  appendSplineNode,
  closestPointOnSpline,
  evalCubicBezier,
  evalSplineSegmentTangent,
  getSegmentControlPoints,
  getSplineSegmentLength,
  makeSplineId,
  mergeSegmentsAtNode,
  moveSplineNodeAnchor,
  moveSplineNodeHandle,
  primitivesToSplineNodes,
  removeSplineNodeAt,
  reverseSplineNodes,
  sampleSplineByArcLength,
  setSplineNodeContinuity,
  splineSegmentToSvgPath,
  splineToSvgPath,
  splitSplineSegment,
  type SplineContinuity,
  type SplineNode,
} from '@/lib/bezier-spline';
import {
  CANVAS_FONT_SCALE_PRESETS,
  MAX_CANVAS_FONT_SCALE,
  MIN_CANVAS_FONT_SCALE,
  clampCanvasFontScale,
  computeChessboardConfig,
  computeCurveRulerBounds,
  computeGridConfig,
  formatGridAxisLabel,
  formatGridNum,
  formatRulerSpanLabel,
  scaleCanvasFontPx,
  snapPointToGridNode,
  type GridUnit,
} from '@/lib/grid';
import {
  PRINTED_EDITION_FIELDS,
  sanitizeDatasetKey,
  sanitizeSourceInfo,
  type ElementSourceInfo,
  type LibraryNode,
  type PrintedEditionInfo,
  type SourceUrlEntry,
} from '@/lib/parts-library';
import {
  BUILT_IN_CONSTRUCTION_METHODS,
  evaluateConstructionMethod,
  evaluateMethodForEndpoints,
  mergeConstructionMethods,
  normalizeImportedMethodsPayload,
  sanitizeMethodSourceOverrides,
  type ConstructionMethodSpec,
  type EvaluatedConstruction,
} from '@/lib/primitive-methods';
import {
  analyzeSplineAgainstMethods,
  compareCurveAgainstPrimitives,
  DEFAULT_ANALYSIS_WEIGHTS,
  type AnalysisReport,
  type AnalysisWeights,
  type AnalyzedMethodResult,
  type CurveComparisonMetrics,
} from '@/lib/primitive-analyzer';
import {
  buildDefaultExportPrimitiveName,
  instantiatePresetSpline,
  makeUniqueDatasetKey,
  PRIMITIVE_SPLINE_PRESETS,
  rotateUnderlayAroundPivot,
  scaleUnderlayAroundPivot,
  setUnderlayPositionWithPivot,
  upsertDatasetEntryAtEnd,
  type PrimitiveLabProjectFile,
  type UnderlayState,
} from '@/lib/primitive-project';
import { ARCHITECTURAL_TERMS } from '@/lib/terms-glossary';
import {
  CURRENT_METHOD_PROMPT_REVISION,
  METHOD_AUTHORING_PROMPT,
  METHOD_PROMPT_FILENAME,
  METHOD_PROMPT_REVISIONS,
  METHOD_PROMPT_VERSION_COUNT,
} from '@/lib/method-prompt';

type EditorToolMode = 'draw' | 'select' | 'pan' | 'underlay';
type RightPanelTab = 'params' | 'results' | 'methods';

type DragAction =
  | { kind: 'pan'; startClientX: number; startClientY: number; panX: number; panY: number }
  | {
      kind: 'underlay';
      startClientX: number;
      startClientY: number;
      origXMm: number;
      origYMm: number;
      origPivot: Point2D | null;
    }
  | { kind: 'underlay-pivot'; startWorld: Point2D; origPivot: Point2D }
  | { kind: 'anchor'; nodeIndex: number; baseNodes: SplineNode[] }
  | { kind: 'handle'; nodeIndex: number; side: 'in' | 'out'; baseNodes: SplineNode[] }
  | { kind: 'all'; startWorld: Point2D; baseNodes: SplineNode[] };

function roundDisplay(n: number, decimals = 2): string {
  const f = 10 ** decimals;
  const r = Math.round(n * f) / f;
  if (Math.abs(r) < 1e-6) return '0';
  return Number.isInteger(r) ? String(r) : r.toFixed(decimals).replace(/\.?0+$/, '');
}

function lerpHexColor(hexA: string, hexB: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const parse = (hex: string) => {
    const h = hex.replace('#', '');
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
  };
  const [r1, g1, b1] = parse(hexA);
  const [r2, g2, b2] = parse(hexB);
  const r = Math.round(r1 + (r2 - r1) * clamped);
  const g = Math.round(g1 + (g2 - g1) * clamped);
  const b = Math.round(b1 + (b2 - b1) * clamped);
  return `rgb(${r}, ${g}, ${b})`;
}

function getGridPalette(isDark: boolean, brightnessPct: number) {
  const clamped = Math.max(0, Math.min(200, brightnessPct));
  const opacity = clamped <= 100 ? clamped / 100 : 1;
  const boost = clamped > 100 ? (clamped - 100) / 100 : 0;

  if (isDark) {
    return {
      opacity,
      minor: lerpHexColor('#171717', '#333333', boost),
      major: lerpHexColor('#262626', '#525252', boost),
      superMajor: lerpHexColor('#3A3A3A', '#737373', boost),
      baseline: lerpHexColor('#525252', '#A3A3A3', boost),
      label: lerpHexColor('#A3A3A3', '#F5F5F5', boost),
      labelOpacity: clamped === 0 ? 0 : clamped <= 100 ? Math.max(0.2, opacity) : 1,
    };
  }

  return {
    opacity,
    minor: lerpHexColor('#EEF2F6', '#CBD5E1', boost),
    major: lerpHexColor('#CBD5E1', '#94A3B8', boost),
    superMajor: lerpHexColor('#94A3B8', '#475569', boost),
    baseline: lerpHexColor('#94A3B8', '#334155', boost),
    label: lerpHexColor('#64748B', '#1E293B', boost),
    labelOpacity: clamped === 0 ? 0 : clamped <= 100 ? Math.max(0.25, opacity) : 1,
  };
}

function BlurCommitNumberInput({
  value,
  min,
  max,
  step,
  fallback,
  disabled,
  onCommit,
  className,
}: {
  value: number;
  min?: number;
  max?: number;
  step: number;
  fallback?: number;
  disabled?: boolean;
  onCommit: (next: number) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState<string>(() => String(value));
  const [focused, setFocused] = useState<boolean>(false);
  const cancelledRef = useRef<boolean>(false);
  const stepCommitPendingRef = useRef<boolean>(false);
  const spinnerHeldRef = useRef<boolean>(false);
  const typingActiveRef = useRef<boolean>(false);

  const displayedValue = focused ? draft : String(value);

  const clampVal = (n: number) => {
    let out = n;
    if (min !== undefined) out = Math.max(min, out);
    if (max !== undefined) out = Math.min(max, out);
    return out;
  };

  const commitImmediate = (raw: string) => {
    const normalized = raw.replace(',', '.').trim();
    const parsed = Number(normalized);
    if (normalized !== '' && Number.isFinite(parsed)) {
      const clamped = clampVal(parsed);
      onCommit(clamped);
    }
  };

  const commitDraft = (raw: string) => {
    const normalized = raw.replace(',', '.').trim();
    const parsed = Number(normalized);
    if (normalized !== '' && Number.isFinite(parsed)) {
      const clamped = clampVal(parsed);
      onCommit(clamped);
      setDraft(String(clamped));
    } else {
      const safeBase = Number.isFinite(value) ? value : (fallback ?? 0);
      const safe = clampVal(safeBase);
      if (safe !== value) {
        onCommit(safe);
      }
      setDraft(String(safe));
    }
  };

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      value={displayedValue}
      onFocus={() => {
        cancelledRef.current = false;
        setDraft(String(value));
        setFocused(true);
      }}
      onPointerDown={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        if (rect.right - e.clientX <= 28) {
          spinnerHeldRef.current = true;
          typingActiveRef.current = false;
          const release = () => {
            spinnerHeldRef.current = false;
            window.removeEventListener('pointerup', release);
            window.removeEventListener('pointercancel', release);
          };
          window.addEventListener('pointerup', release);
          window.addEventListener('pointercancel', release);
        } else {
          spinnerHeldRef.current = false;
        }
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const inputType = (e.nativeEvent as InputEvent | undefined)?.inputType;
        const isNonTypingInput =
          !typingActiveRef.current &&
          (!inputType || inputType === 'insertReplacementText');
        const shouldCommitImmediately =
          stepCommitPendingRef.current ||
          spinnerHeldRef.current ||
          isNonTypingInput;
        stepCommitPendingRef.current = false;
        if (shouldCommitImmediately) {
          commitImmediate(raw);
        }
      }}
      onBlur={(e) => {
        setFocused(false);
        stepCommitPendingRef.current = false;
        spinnerHeldRef.current = false;
        typingActiveRef.current = false;
        if (cancelledRef.current) {
          cancelledRef.current = false;
          return;
        }
        commitDraft(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          stepCommitPendingRef.current = true;
          typingActiveRef.current = false;
          return;
        }
        stepCommitPendingRef.current = false;
        if (e.key === 'Enter') {
          typingActiveRef.current = false;
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          typingActiveRef.current = false;
          cancelledRef.current = true;
          setDraft(String(value));
          setFocused(false);
          e.currentTarget.blur();
        } else {
          typingActiveRef.current = true;
        }
      }}
      className={className}
    />
  );
}

export default function PrimitiveBuilder() {
  const {
    dataset,
    setDataset,
    setCollapsedSections,
    viewportTheme,
    setViewportTheme,
    gridUnit,
    setGridUnit,
    gridStepMode,
    setGridStepMode,
    gridCustomStep,
    setGridCustomStep,
    gridBrightness,
    setGridBrightness,
    canvasFontScale,
    setCanvasFontScale,
    showRulers,
    setShowRulers,
    showChessboard,
    setShowChessboard,
    customConstructionMethods,
    setCustomConstructionMethods,
    methodSourceOverrides,
    setMethodSourceOverrides,
    primitiveSplineNodes,
    setPrimitiveSplineNodes,
    primitiveUnderlay,
    setPrimitiveUnderlay,
    primitiveReport,
    setPrimitiveReport,
  } = useCadSession();

  const unitMode = gridUnit;
  const isDarkCanvas = viewportTheme === 'dark';
  const setIsDarkCanvas = useCallback(
    (dark: boolean) => setViewportTheme(dark ? 'dark' : 'light'),
    [setViewportTheme]
  );

  // Initialize default preset on first visit if spline is completely empty
  const [splinePast, setSplinePast] = useState<SplineNode[][]>([]);
  const [splineFuture, setSplineFuture] = useState<SplineNode[][]>([]);

  const nodes = primitiveSplineNodes;
  const setNodesDirect = setPrimitiveSplineNodes;

  const commitSplineChange = useCallback(
    (updater: (prev: SplineNode[]) => SplineNode[], recordHistory = true) => {
      const next = updater(nodes);
      if (recordHistory) {
        setSplinePast((p) => [...p.slice(-60), nodes]);
        setSplineFuture([]);
      }
      setNodesDirect(next);
    },
    [nodes, setNodesDirect]
  );

  // Modular & grid settings
  const [partMm, setPartMm] = useState<number>(10);
  const [moduleParts, setModuleParts] = useState<12 | 18>(12);
  const [snapStepParts, setSnapStepParts] = useState<number>(0.5);
  const [snapBoundaries, setSnapBoundaries] = useState<boolean>(true);
  const [snapIntermediate, setSnapIntermediate] = useState<boolean>(false);
  const [showTangents, setShowTangents] = useState<boolean>(true);
  const [showLengths, setShowLengths] = useState<boolean>(true);
  const [showPointOrder, setShowPointOrder] = useState<boolean>(true);

  // Editor state
  const [toolMode, setToolMode] = useState<EditorToolMode>('draw');
  const [rightTab, setRightTab] = useState<RightPanelTab>('params');
  const [selectedNodeIdx, setSelectedNodeIdx] = useState<number | null>(null);
  const [selectedSegIdx, setSelectedSegIdx] = useState<number | null>(null);
  const [wholeCurveSelected, setWholeCurveSelected] = useState<boolean>(false);
  const [cursorWorld, setCursorWorld] = useState<Point2D | null>(null);
  const [emptyHintDismissed, setEmptyHintDismissed] = useState<boolean>(false);
  const [placingUnderlayPivot, setPlacingUnderlayPivot] = useState<boolean>(false);
  const [pivotSelected, setPivotSelected] = useState<boolean>(false);
  const [ctrlPressed, setCtrlPressed] = useState<boolean>(false);
  const [isDraggingCanvas, setIsDraggingCanvas] = useState<boolean>(false);
  const [isCanvasFullscreen, setIsCanvasFullscreen] = useState<boolean>(false);
  const [canvasSettingsOpen, setCanvasSettingsOpen] = useState<boolean>(false);

  // Viewport transform
  const [zoom, setZoom] = useState<number>(4);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 80, y: 110 });
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({
    w: 760,
    h: 560,
  });

  // Analyzer config & state
  const [sampleCount, setSampleCount] = useState<number>(120);
  const [exactTolParts, setExactTolParts] = useState<number>(0.08);
  const [weights, setWeights] = useState<AnalysisWeights>(DEFAULT_ANALYSIS_WEIGHTS);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  // Selected result & manual refinement
  const [selectedMethodId, setSelectedMethodId] = useState<string | null>(null);
  const [manualParams, setManualParams] = useState<Record<string, number | boolean> | null>(
    null
  );
  const [showOriginalCurve, setShowOriginalCurve] = useState<boolean>(true);
  const [showMatchedCurve, setShowMatchedCurve] = useState<boolean>(true);
  const [showDivergenceZones, setShowDivergenceZones] = useState<boolean>(true);
  const [showMaxDeviation, setShowMaxDeviation] = useState<boolean>(true);
  const [showAuxGeometry, setShowAuxGeometry] = useState<boolean>(true);

  // Save modal
  const [saveModalOpen, setSaveModalOpen] = useState<boolean>(false);
  const [saveLabel, setSaveLabel] = useState<string>('');
  const [saveKey, setSaveKey] = useState<string>('');
  const [saveDiffFeature, setSaveDiffFeature] = useState<string>('');
  const [saveParamMode, setSaveParamMode] = useState<'proportional' | 'modular'>(
    'proportional'
  );
  const [saveTermId, setSaveTermId] = useState<string>('');
  const [saveDescription, setSaveDescription] = useState<string>('');
  const [saveUrls, setSaveUrls] = useState<SourceUrlEntry[]>([]);
  const [savePrinted, setSavePrinted] = useState<PrintedEditionInfo>({});
  const [quickExportModalOpen, setQuickExportModalOpen] = useState<boolean>(false);
  const [quickExportLabel, setQuickExportLabel] = useState<string>('');
  const [quickExportParamMode, setQuickExportParamMode] = useState<
    'proportional' | 'modular'
  >('proportional');
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);

  // Custom declarative method import modal
  const [methodImportOpen, setMethodImportOpen] = useState<boolean>(false);
  const [methodImportText, setMethodImportText] = useState<string>('');
  const [methodImportErr, setMethodImportErr] = useState<string | null>(null);

  // AI prompt modal & version counter state
  const [promptModalOpen, setPromptModalOpen] = useState<boolean>(false);
  const [promptCopied, setPromptCopied] = useState<boolean>(false);
  const [showPromptHistory, setShowPromptHistory] = useState<boolean>(false);

  // Method source editing modal
  const [methodSourceModalTarget, setMethodSourceModalTarget] = useState<{
    methodId: string;
    methodName: string;
  } | null>(null);
  const [methodSourceDraftUrls, setMethodSourceDraftUrls] = useState<SourceUrlEntry[]>(
    []
  );
  const [methodSourceDraftPrinted, setMethodSourceDraftPrinted] = useState<
    Record<keyof PrintedEditionInfo, string>
  >({
    title: '',
    subtitle: '',
    responsibility: '',
    edition: '',
    publication: '',
    extent: '',
    pages: '',
  });

  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasSettingsRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragAction | null>(null);
  const analysisAbortRef = useRef<AbortController | null>(null);
  const underlayInputRef = useRef<HTMLInputElement | null>(null);
  const projectImportRef = useRef<HTMLInputElement | null>(null);
  const methodImportFileRef = useRef<HTMLInputElement | null>(null);
  const promptCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (promptCopyTimerRef.current) {
        clearTimeout(promptCopyTimerRef.current);
      }
    };
  }, []);

  const allMethods = useMemo(
    () =>
      mergeConstructionMethods(
        BUILT_IN_CONSTRUCTION_METHODS,
        customConstructionMethods,
        methodSourceOverrides
      ),
    [customConstructionMethods, methodSourceOverrides]
  );

  const customMethodIdSet = useMemo(
    () => new Set(customConstructionMethods.map((m) => m.id)),
    [customConstructionMethods]
  );

  const resolvedCustomMethods = useMemo(
    () =>
      mergeConstructionMethods(
        [],
        customConstructionMethods,
        methodSourceOverrides
      ),
    [customConstructionMethods, methodSourceOverrides]
  );

  // Measure canvas wrapper cleanly with ResizeObserver
  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el) return;
    let frameId = 0;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize((prev) =>
          prev.w === rect.width && prev.h === rect.height
            ? prev
            : { w: rect.width, h: rect.height }
        );
      }
    };
    const scheduleUpdate = () => {
      if (frameId) window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(() => {
        frameId = 0;
        update();
      });
    };
    update();
    const obs = new ResizeObserver(scheduleUpdate);
    obs.observe(el);
    return () => {
      if (frameId) window.cancelAnimationFrame(frameId);
      obs.disconnect();
    };
  }, []);

  // Coordinate helpers
  const screenToWorld = useCallback(
    (clientX: number, clientY: number): Point2D => {
      const el = canvasWrapRef.current;
      if (!el) return { x: 0, y: 0 };
      const rect = el.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const svgX = (sx - pan.x) / zoom;
      const svgY = (sy - pan.y) / zoom;
      return { x: svgX, y: -svgY };
    },
    [pan.x, pan.y, zoom]
  );

  const snapWorldPoint = useCallback(
    (pt: Point2D, shouldSnap: boolean): Point2D => {
      if (!shouldSnap) return pt;
      const stepMm =
        unitMode === 'parts'
          ? Math.max(0.05, snapStepParts) * partMm
          : Math.max(0.5, snapStepParts);
      return {
        x: Math.round(pt.x / stepMm) * stepMm,
        y: Math.round(pt.y / stepMm) * stepMm,
      };
    },
    [partMm, snapStepParts, unitMode]
  );

  const handleGridUnitChange = useCallback(
    (nextUnit: GridUnit) => {
      if (nextUnit === gridUnit) return;
      setGridUnit(nextUnit);
      if (nextUnit === 'mm') {
        setGridCustomStep((prev) =>
          Math.max(0.5, Number((prev * partMm).toFixed(2))) || 10
        );
      } else {
        setGridCustomStep((prev) =>
          Math.max(0.1, Number((prev / partMm).toFixed(3))) || 1
        );
      }
    },
    [gridUnit, partMm, setGridCustomStep, setGridUnit]
  );

  // Grid & Rulers configuration (matches Чертеж LOD & manual step)
  const gridConfig = useMemo(
    () =>
      computeGridConfig({
        zoom,
        partMm,
        moduleParts,
        gridUnit: unitMode,
        gridStepMode,
        manualStep: gridCustomStep,
      }),
    [gridCustomStep, gridStepMode, moduleParts, partMm, unitMode, zoom]
  );

  const chessboardConfig = useMemo(
    () =>
      computeChessboardConfig({
        zoom,
        partMm,
        moduleParts,
      }),
    [zoom, partMm, moduleParts]
  );

  const fitCurveToCanvas = useCallback(
    (targetNodes: SplineNode[]) => {
      if (targetNodes.length === 0) {
        setZoom(4);
        setPan({ x: Math.round(viewportSize.w * 0.25), y: Math.round(viewportSize.h * 0.25) });
        return;
      }
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const n of targetNodes) {
        const pts = [n.anchor, n.handleIn, n.handleOut].filter(Boolean) as Point2D[];
        for (const p of pts) {
          minX = Math.min(minX, p.x);
          maxX = Math.max(maxX, p.x);
          minY = Math.min(minY, -p.y);
          maxY = Math.max(maxY, -p.y);
        }
      }
      const w = Math.max(20, maxX - minX);
      const h = Math.max(20, maxY - minY);
      const pad = 110;
      const z = Math.min(
        24,
        Math.max(
          0.5,
          Math.min(
            (viewportSize.w - pad) / w,
            (viewportSize.h - pad) / h
          )
        )
      );
      setZoom(z);
      setPan({
        x: viewportSize.w / 2 - ((minX + maxX) / 2) * z,
        y: viewportSize.h / 2 - ((minY + maxY) / 2) * z,
      });
    },
    [viewportSize.h, viewportSize.w]
  );

  const handleUndo = useCallback(() => {
    if (splinePast.length === 0) return;
    const prev = splinePast[splinePast.length - 1];
    setSplinePast((p) => p.slice(0, -1));
    setSplineFuture((f) => [nodes, ...f]);
    setNodesDirect(prev);
    setSelectedNodeIdx((idx) => (idx !== null && idx < prev.length ? idx : null));
    setSelectedSegIdx((idx) =>
      idx !== null && idx < prev.length - 1 ? idx : null
    );
    if (prev.length < 2) {
      setWholeCurveSelected(false);
    }
    setPrimitiveReport(null);
    setSelectedMethodId(null);
    setManualParams(null);
  }, [nodes, setNodesDirect, setPrimitiveReport, splinePast]);

  const handleRedo = useCallback(() => {
    if (splineFuture.length === 0) return;
    const next = splineFuture[0];
    setSplineFuture((f) => f.slice(1));
    setSplinePast((p) => [...p, nodes]);
    setNodesDirect(next);
    setSelectedNodeIdx((idx) => (idx !== null && idx < next.length ? idx : null));
    setSelectedSegIdx((idx) =>
      idx !== null && idx < next.length - 1 ? idx : null
    );
    if (next.length < 2) {
      setWholeCurveSelected(false);
    }
    setPrimitiveReport(null);
    setSelectedMethodId(null);
    setManualParams(null);
  }, [nodes, setNodesDirect, setPrimitiveReport, splineFuture]);

  const handleReverseSpline = useCallback(() => {
    if (nodes.length < 2) return;
    const total = nodes.length;
    commitSplineChange((prev) => reverseSplineNodes(prev));
    setSelectedNodeIdx((prev) =>
      prev !== null && prev >= 0 && prev < total ? total - 1 - prev : null
    );
    setSelectedSegIdx((prev) =>
      prev !== null && prev >= 0 && prev < total - 1 ? total - 2 - prev : null
    );
    setPrimitiveReport(null);
    setSelectedMethodId(null);
    setManualParams(null);
    setStatusMessage({
      kind: 'info',
      text: 'Порядок точек сплайна инвертирован (Старт ↔ Финиш). При необходимости запустите «Анализ» заново.',
    });
  }, [commitSplineChange, nodes.length, setPrimitiveReport]);

  const handleStartNewPrimitive = useCallback(() => {
    if (analysisAbortRef.current) {
      analysisAbortRef.current.abort();
      analysisAbortRef.current = null;
    }
    setIsAnalyzing(false);
    setAnalysisError(null);
    setSplinePast([]);
    setSplineFuture([]);
    setNodesDirect([]);
    setPrimitiveReport(null);
    setSelectedMethodId(null);
    setManualParams(null);
    setSelectedNodeIdx(null);
    setSelectedSegIdx(null);
    setWholeCurveSelected(false);
    setPrimitiveUnderlay(null);
    setPlacingUnderlayPivot(false);
    setPivotSelected(false);
    setToolMode('draw');
    setEmptyHintDismissed(false);
    setRightTab((tab) => (tab === 'results' ? 'params' : tab));
    setSaveModalOpen(false);
    setQuickExportModalOpen(false);
    setSaveLabel('');
    setSaveKey('');
    setSaveDiffFeature('');
    setSaveTermId('');
    setSaveDescription('');
    setSaveUrls([]);
    setSavePrinted({});
    setQuickExportLabel('');
    setStatusMessage(null);
  }, [setNodesDirect, setPrimitiveReport, setPrimitiveUnderlay]);

  const handleBuildCurveByMethod = useCallback(
    (method: ConstructionMethodSpec) => {
      if (nodes.length < 2) return;
      const start = { ...nodes[0].anchor };
      const end = { ...nodes[nodes.length - 1].anchor };

      const { evaluation } = evaluateMethodForEndpoints(method, start, end);
      if (!evaluation.valid || evaluation.primitives.length === 0) {
        setStatusMessage({
          kind: 'error',
          text:
            evaluation.reason ||
            `Не удалось построить кривую по методу «${method.name}» между заданными первой и последней точками.`,
        });
        return;
      }

      const rebuiltNodes = primitivesToSplineNodes(
        evaluation.primitives,
        start,
        end
      );
      if (rebuiltNodes.length < 2) {
        setStatusMessage({
          kind: 'error',
          text: `Метод «${method.name}» не вернул корректной геометрии.`,
        });
        return;
      }

      commitSplineChange(() => rebuiltNodes);
      setSelectedNodeIdx(null);
      setSelectedSegIdx(null);
      setWholeCurveSelected(false);
      setPivotSelected(false);
      setPrimitiveReport(null);
      setSelectedMethodId(null);
      setManualParams(null);
      setStatusMessage({
        kind: 'success',
        text: `Кривая перестроена по методу «${method.name}» (использованы только первая и последняя точки, промежуточные удалены).`,
      });
    },
    [commitSplineChange, nodes, setPrimitiveReport]
  );

  // Keyboard shortcuts & Ctrl modifier tracking for grid-node magnet
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      setCtrlPressed(e.ctrlKey || e.metaKey);
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y' && !e.shiftKey) {
        e.preventDefault();
        handleRedo();
      } else if (e.key === 'Escape') {
        if (methodSourceModalTarget) {
          setMethodSourceModalTarget(null);
          return;
        }
        if (canvasSettingsOpen) {
          setCanvasSettingsOpen(false);
          return;
        }
        if (placingUnderlayPivot) {
          setPlacingUnderlayPivot(false);
          return;
        }
        if (toolMode === 'draw' && nodes.length > 0) {
          e.preventDefault();
          const remaining = removeSplineNodeAt(nodes, nodes.length - 1, 0);
          commitSplineChange(() => remaining);
          setSelectedNodeIdx(remaining.length > 0 ? remaining.length - 1 : null);
          setSelectedSegIdx(null);
          setWholeCurveSelected(false);
          setPivotSelected(false);
          return;
        }
        if (isCanvasFullscreen) {
          setIsCanvasFullscreen(false);
          return;
        }
        setSelectedNodeIdx(null);
        setSelectedSegIdx(null);
        setWholeCurveSelected(false);
        setPivotSelected(false);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (
          pivotSelected &&
          primitiveUnderlay?.pivotPoint &&
          !primitiveUnderlay.pivotLocked
        ) {
          e.preventDefault();
          setPrimitiveUnderlay((u) => (u ? { ...u, pivotPoint: null } : u));
          setPivotSelected(false);
        } else if (selectedNodeIdx !== null && selectedNodeIdx < nodes.length) {
          e.preventDefault();
          commitSplineChange((prev) =>
            removeSplineNodeAt(prev, selectedNodeIdx, 0)
          );
          setSelectedNodeIdx(null);
          setSelectedSegIdx(null);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      setCtrlPressed(e.ctrlKey || e.metaKey);
    };
    const onWindowBlur = () => {
      setCtrlPressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [
    canvasSettingsOpen,
    commitSplineChange,
    handleRedo,
    handleUndo,
    isCanvasFullscreen,
    methodSourceModalTarget,
    nodes,
    pivotSelected,
    placingUnderlayPivot,
    primitiveUnderlay?.pivotLocked,
    primitiveUnderlay?.pivotPoint,
    selectedNodeIdx,
    setPrimitiveUnderlay,
    toolMode,
  ]);

  // Underlay loader (shared by file input and clipboard paste)
  const loadUnderlayFromBlob = useCallback(
    (blob: Blob, explicitName?: string) => {
      const mime = (blob.type || '').toLowerCase();
      if (mime && !mime.startsWith('image/')) {
        setStatusMessage({
          kind: 'error',
          text: 'Поддерживаются только изображения (PNG, JPG/JPEG, WEBP и др.).',
        });
        return;
      }

      const fallbackExt =
        mime.includes('jpeg') || mime.includes('jpg')
          ? 'jpg'
          : mime.includes('webp')
            ? 'webp'
            : 'png';
      const displayName =
        explicitName && explicitName.trim().length > 0
          ? explicitName.trim()
          : `Буфер_обмена.${fallbackExt}`;

      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!dataUrl) return;
        const img = new window.Image();
        img.onload = () => {
          // Fit image nicely in current world coordinates (~12 parts tall)
          const targetHeightMm = 12 * partMm;
          const mmPerPixel = targetHeightMm / Math.max(1, img.naturalHeight);
          const centerWorld = screenToWorld(
            (canvasWrapRef.current?.getBoundingClientRect().left ?? 0) +
              viewportSize.w / 2,
            (canvasWrapRef.current?.getBoundingClientRect().top ?? 0) +
              viewportSize.h / 2
          );
          setPrimitiveUnderlay({
            dataUrl,
            fileName: displayName,
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
            xMm:
              nodes.length >= 2
                ? (nodes[0].anchor.x + nodes[nodes.length - 1].anchor.x) / 2
                : centerWorld.x,
            yMm:
              nodes.length >= 2
                ? (nodes[0].anchor.y + nodes[nodes.length - 1].anchor.y) / 2
                : centerWorld.y,
            mmPerPixel,
            scaleFactor: 1,
            rotationDeg: 0,
            opacity: 0.55,
            visible: true,
            locked: false,
            pivotPoint: null,
            pivotLocked: false,
          });
          setPlacingUnderlayPivot(false);
          setPivotSelected(false);
          setStatusMessage({
            kind: 'success',
            text: `Подложка «${displayName}» загружена (${img.naturalWidth}×${img.naturalHeight} пикс.).`,
          });
        };
        img.onerror = () => {
          setStatusMessage({
            kind: 'error',
            text: 'Не удалось декодировать изображение для подложки.',
          });
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(blob);
    },
    [nodes, partMm, screenToWorld, setPrimitiveUnderlay, viewportSize.h, viewportSize.w]
  );

  const handleUnderlayUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
      setStatusMessage({
        kind: 'error',
        text: 'Поддерживаются только изображения PNG, JPG/JPEG и WEBP.',
      });
      return;
    }
    loadUnderlayFromBlob(file, file.name);
  };

  const handlePasteUnderlayFromClipboard = useCallback(async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.clipboard ||
      typeof navigator.clipboard.read !== 'function'
    ) {
      setStatusMessage({
        kind: 'info',
        text: 'Прямое чтение буфера не поддерживается — просто нажмите Ctrl+V (или Cmd+V) на странице, чтобы вставить изображение.',
      });
      return;
    }

    try {
      const clipboardItems = await navigator.clipboard.read();
      const preferredOrder = ['image/png', 'image/webp', 'image/jpeg', 'image/gif', 'image/bmp'];
      for (const item of clipboardItems) {
        const imgType =
          preferredOrder.find((t) => item.types.includes(t)) ??
          item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          const ext = imgType.split('/')[1]?.replace('+xml', '') || 'png';
          loadUnderlayFromBlob(blob, `Изображение из буфера.${ext}`);
          return;
        }
      }
      setStatusMessage({
        kind: 'error',
        text: 'В буфере обмена не найдено изображение. Скопируйте картинку или скриншот и попробуйте снова.',
      });
    } catch {
      setStatusMessage({
        kind: 'info',
        text: 'Доступ к буферу через кнопку ограничен браузером — нажмите Ctrl+V (или Cmd+V) на странице, чтобы вставить подложку.',
      });
    }
  }, [loadUnderlayFromBlob]);

  // Global Ctrl+V / Cmd+V paste listener for underlay image
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (
        saveModalOpen ||
        quickExportModalOpen ||
        methodImportOpen ||
        promptModalOpen
      ) {
        return;
      }

      const dt = e.clipboardData;
      if (!dt) return;

      let imageBlob: File | null = null;
      if (dt.items && dt.items.length > 0) {
        for (let i = 0; i < dt.items.length; i++) {
          const item = dt.items[i];
          if (item.kind === 'file' && item.type.startsWith('image/')) {
            imageBlob = item.getAsFile();
            if (imageBlob) break;
          }
        }
      }
      if (!imageBlob && dt.files && dt.files.length > 0) {
        for (let i = 0; i < dt.files.length; i++) {
          const f = dt.files[i];
          if (f.type.startsWith('image/')) {
            imageBlob = f;
            break;
          }
        }
      }

      if (imageBlob) {
        e.preventDefault();
        const ext = imageBlob.type.split('/')[1]?.replace('+xml', '') || 'png';
        const name =
          imageBlob.name && imageBlob.name !== 'image.png'
            ? imageBlob.name
            : `Изображение из буфера.${ext}`;
        loadUnderlayFromBlob(imageBlob, name);
      }
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [
    loadUnderlayFromBlob,
    methodImportOpen,
    promptModalOpen,
    quickExportModalOpen,
    saveModalOpen,
  ]);

  // Run / Cancel analysis
  const runAnalysis = async () => {
    if (nodes.length < 2) {
      setAnalysisError('Постройте кривую минимум из 2 узловых точек (начало и конец).');
      return;
    }
    analysisAbortRef.current?.abort();
    const ctrl = new AbortController();
    analysisAbortRef.current = ctrl;

    setIsAnalyzing(true);
    setAnalysisError(null);

    try {
      const report = await analyzeSplineAgainstMethods(
        nodes,
        allMethods,
        {
          partMm,
          sampleCount,
          weights,
          exactRmseThresholdParts: exactTolParts,
        },
        ctrl.signal
      );
      setPrimitiveReport(report);
      if (report.results.length > 0) {
        const top = report.results[0];
        setSelectedMethodId(top.method.id);
        setManualParams({ ...top.params });
      } else {
        setSelectedMethodId(null);
        setManualParams(null);
      }
      setRightTab('results');
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        setStatusMessage({ kind: 'info', text: 'Анализ отменён пользователем.' });
      } else {
        setAnalysisError('Ошибка при выполнении анализа геометрии.');
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  const cancelAnalysis = () => {
    analysisAbortRef.current?.abort();
    setIsAnalyzing(false);
  };

  // Live evaluation & metrics for currently selected result + manual edits
  const activeResultEntry: AnalyzedMethodResult | null = useMemo(() => {
    if (!primitiveReport || primitiveReport.results.length === 0) return null;
    if (selectedMethodId) {
      const match = primitiveReport.results.find(
        (r) => r.method.id === selectedMethodId
      );
      if (match) return match;
    }
    return primitiveReport.results[0];
  }, [primitiveReport, selectedMethodId]);

  const sampledSpline = useMemo(
    () => sampleSplineByArcLength(nodes, sampleCount, 180),
    [nodes, sampleCount]
  );

  const curveRulerBounds = useMemo(
    () =>
      computeCurveRulerBounds({
        anchorPoints: nodes.map((n) => n.anchor),
        densePoints: sampledSpline.densePoints,
        cursorWorld,
        minorStepMm: gridConfig.minorStepMm,
        includeCursor:
          toolMode === 'draw' &&
          nodes.length >= 1 &&
          !placingUnderlayPivot &&
          !isDraggingCanvas,
      }),
    [
      cursorWorld,
      gridConfig.minorStepMm,
      isDraggingCanvas,
      nodes,
      placingUnderlayPivot,
      sampledSpline.densePoints,
      toolMode,
    ]
  );

  const liveOverlay: {
    method: ConstructionMethodSpec;
    params: Record<string, number | boolean>;
    evaluation: EvaluatedConstruction;
    metrics: CurveComparisonMetrics | null;
  } | null = useMemo(() => {
    if (!activeResultEntry || nodes.length < 2) return null;
    const resolvedMethod =
      allMethods.find((m) => m.id === activeResultEntry.method.id) ??
      activeResultEntry.method;
    const params = manualParams ?? activeResultEntry.params;
    const start = nodes[0].anchor;
    const end = nodes[nodes.length - 1].anchor;
    const evaluation = evaluateConstructionMethod(
      resolvedMethod,
      start,
      end,
      params
    );
    const metrics =
      evaluation.valid && evaluation.primitives.length > 0
        ? compareCurveAgainstPrimitives(
            sampledSpline.samples,
            sampledSpline.densePoints,
            sampledSpline.totalLength,
            evaluation.primitives,
            partMm,
            weights
          )
        : null;
    return {
      method: resolvedMethod,
      params,
      evaluation,
      metrics,
    };
  }, [
    activeResultEntry,
    allMethods,
    manualParams,
    nodes,
    partMm,
    sampledSpline,
    weights,
  ]);

  const handleSelectAnalysisResult = (entry: AnalyzedMethodResult) => {
    setSelectedMethodId(entry.method.id);
    setManualParams({ ...entry.params });
  };

  const handleResetManualToAnalyzed = () => {
    if (!activeResultEntry) return;
    setManualParams({ ...activeResultEntry.params });
  };

  // Pointer interactions on canvas
  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button === 1 || toolMode === 'pan') {
      if (e.button === 1) {
        e.preventDefault();
      }
      dragRef.current = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        panX: pan.x,
        panY: pan.y,
      };
      return;
    }

    const rawWorld = screenToWorld(e.clientX, e.clientY);
    const useGridMagnet = e.ctrlKey || e.metaKey;
    if (useGridMagnet !== ctrlPressed) {
      setCtrlPressed(useGridMagnet);
    }

    if (placingUnderlayPivot && primitiveUnderlay) {
      if (primitiveUnderlay.pivotPoint && primitiveUnderlay.pivotLocked) {
        setPlacingUnderlayPivot(false);
        return;
      }
      const targetPivot = useGridMagnet
        ? snapPointToGridNode(rawWorld, gridConfig.minorStepMm)
        : rawWorld;
      setPrimitiveUnderlay((prev) =>
        prev
          ? { ...prev, pivotPoint: targetPivot, pivotLocked: false }
          : prev
      );
      setPlacingUnderlayPivot(false);
      setPivotSelected(true);
      setSelectedNodeIdx(null);
      setSelectedSegIdx(null);
      setWholeCurveSelected(false);
      return;
    }

    if (toolMode === 'underlay' && primitiveUnderlay && !primitiveUnderlay.locked) {
      if (primitiveUnderlay.pivotPoint && primitiveUnderlay.pivotLocked) {
        setStatusMessage({
          kind: 'info',
          text: 'Опорная точка закреплена — разблокируйте её, чтобы смещать подложку.',
        });
        return;
      }
      setPivotSelected(false);
      setIsDraggingCanvas(true);
      dragRef.current = {
        kind: 'underlay',
        startClientX: e.clientX,
        startClientY: e.clientY,
        origXMm: primitiveUnderlay.xMm,
        origYMm: primitiveUnderlay.yMm,
        origPivot: primitiveUnderlay.pivotPoint
          ? { ...primitiveUnderlay.pivotPoint }
          : null,
      };
      return;
    }

    if (toolMode === 'draw') {
      // Snap to grid nodes when Ctrl is held; otherwise respect configured snap checkboxes
      const shouldSnap =
        nodes.length === 0 ? snapBoundaries : snapBoundaries || snapIntermediate;
      const targetPt = useGridMagnet
        ? snapPointToGridNode(rawWorld, gridConfig.minorStepMm)
        : snapWorldPoint(rawWorld, shouldSnap);
      commitSplineChange((prev) => appendSplineNode(prev, targetPt));
      setSelectedNodeIdx(nodes.length);
      setSelectedSegIdx(null);
      setWholeCurveSelected(false);
      setPivotSelected(false);
      return;
    }

    if (toolMode === 'select') {
      if (wholeCurveSelected && nodes.length >= 2) {
        dragRef.current = {
          kind: 'all',
          startWorld: rawWorld,
          baseNodes: nodes,
        };
        return;
      }

      // Check proximity to existing curve segment
      const hit = closestPointOnSpline(nodes, rawWorld);
      const tolWorld = 10 / zoom;
      if (hit && hit.dist <= tolWorld) {
        setSelectedSegIdx(hit.segIndex);
        setSelectedNodeIdx(null);
        setWholeCurveSelected(false);
        setPivotSelected(false);
      } else {
        setSelectedNodeIdx(null);
        setSelectedSegIdx(null);
        setWholeCurveSelected(false);
        setPivotSelected(false);
      }
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const world = screenToWorld(e.clientX, e.clientY);
    const useGridMagnet = e.ctrlKey || e.metaKey;
    if (useGridMagnet !== ctrlPressed) {
      setCtrlPressed(useGridMagnet);
    }
    setCursorWorld(world);

    const drag = dragRef.current;
    if (!drag) return;

    if (drag.kind === 'pan') {
      setPan({
        x: drag.panX + (e.clientX - drag.startClientX),
        y: drag.panY + (e.clientY - drag.startClientY),
      });
    } else if (drag.kind === 'underlay') {
      const dxMm = (e.clientX - drag.startClientX) / zoom;
      const dyMm = -(e.clientY - drag.startClientY) / zoom;
      let nextDx = dxMm;
      let nextDy = dyMm;
      if (drag.origPivot && useGridMagnet) {
        const snappedPivot = snapPointToGridNode(
          { x: drag.origPivot.x + dxMm, y: drag.origPivot.y + dyMm },
          gridConfig.minorStepMm
        );
        nextDx = snappedPivot.x - drag.origPivot.x;
        nextDy = snappedPivot.y - drag.origPivot.y;
      }
      setPrimitiveUnderlay((prev) =>
        prev
          ? {
              ...prev,
              xMm: drag.origXMm + nextDx,
              yMm: drag.origYMm + nextDy,
              pivotPoint: drag.origPivot
                ? { x: drag.origPivot.x + nextDx, y: drag.origPivot.y + nextDy }
                : prev.pivotPoint,
            }
          : prev
      );
    } else if (drag.kind === 'underlay-pivot') {
      const dxMm = world.x - drag.startWorld.x;
      const dyMm = world.y - drag.startWorld.y;
      const candidate = {
        x: drag.origPivot.x + dxMm,
        y: drag.origPivot.y + dyMm,
      };
      const nextPivot = useGridMagnet
        ? snapPointToGridNode(candidate, gridConfig.minorStepMm)
        : candidate;
      setPrimitiveUnderlay((prev) =>
        prev
          ? {
              ...prev,
              pivotPoint: nextPivot,
            }
          : prev
      );
    } else if (drag.kind === 'anchor') {
      const isBoundary =
        drag.nodeIndex === 0 || drag.nodeIndex === drag.baseNodes.length - 1;
      const snapped = useGridMagnet
        ? snapPointToGridNode(world, gridConfig.minorStepMm)
        : snapWorldPoint(
            world,
            isBoundary ? snapBoundaries : snapIntermediate
          );
      setNodesDirect(moveSplineNodeAnchor(drag.baseNodes, drag.nodeIndex, snapped));
    } else if (drag.kind === 'handle') {
      const snapped = useGridMagnet
        ? snapPointToGridNode(world, gridConfig.minorStepMm)
        : snapWorldPoint(world, snapIntermediate);
      setNodesDirect(
        moveSplineNodeHandle(drag.baseNodes, drag.nodeIndex, drag.side, snapped)
      );
    } else if (drag.kind === 'all') {
      const dx = world.x - drag.startWorld.x;
      const dy = world.y - drag.startWorld.y;
      setNodesDirect(
        drag.baseNodes.map((n) => ({
          ...n,
          anchor: { x: n.anchor.x + dx, y: n.anchor.y + dy },
          handleIn: n.handleIn
            ? { x: n.handleIn.x + dx, y: n.handleIn.y + dy }
            : null,
          handleOut: n.handleOut
            ? { x: n.handleOut.x + dx, y: n.handleOut.y + dy }
            : null,
        }))
      );
    }
  };

  const handleCanvasPointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    setIsDraggingCanvas(false);
    if (
      drag &&
      (drag.kind === 'anchor' || drag.kind === 'handle' || drag.kind === 'all') &&
      drag.baseNodes !== nodes
    ) {
      setSplinePast((p) => [...p.slice(-60), drag.baseNodes]);
      setSplineFuture([]);
    }
  };

  useEffect(() => {
    if (!canvasSettingsOpen) return;
    const handlePointerDownOutside = (e: PointerEvent) => {
      if (
        canvasSettingsRef.current &&
        !canvasSettingsRef.current.contains(e.target as Node)
      ) {
        setCanvasSettingsOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDownOutside);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDownOutside);
    };
  }, [canvasSettingsOpen]);

  const handleWheelZoom = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const el = canvasWrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextZoom = Math.min(60, Math.max(0.01, zoom * factor));
    const worldX = (sx - pan.x) / zoom;
    const worldY = (sy - pan.y) / zoom;
    setZoom(nextZoom);
    setPan({
      x: sx - worldX * nextZoom,
      y: sy - worldY * nextZoom,
    });
  };

  const zoomAtViewportCenter = useCallback(
    (factor: number) => {
      const cx = viewportSize.w / 2;
      const cy = viewportSize.h / 2;
      const nextZoom = Math.min(60, Math.max(0.01, zoom * factor));
      const worldX = (cx - pan.x) / zoom;
      const worldY = (cy - pan.y) / zoom;
      setZoom(nextZoom);
      setPan({
        x: cx - worldX * nextZoom,
        y: cy - worldY * nextZoom,
      });
    },
    [pan.x, pan.y, viewportSize.h, viewportSize.w, zoom]
  );

  // Grid & Rulers bounds (identical LOD sampling & padding to Чертеж)
  const gridBounds = useMemo(() => {
    const w = viewportSize.w;
    const h = viewportSize.h;
    const worldLeft = -pan.x / zoom - 120 / zoom;
    const worldRight = (w - pan.x) / zoom + 120 / zoom;
    const worldTop = -pan.y / zoom - 120 / zoom;
    const worldBottom = (h - pan.y) / zoom + 120 / zoom;

    const sampleRange = (step: number, minVal: number, maxVal: number, maxCount: number) => {
      if (!(step > 0) || !Number.isFinite(step)) return [] as number[];
      const start = Math.floor(minVal / step) * step;
      const end = Math.ceil(maxVal / step) * step;
      const count = Math.ceil((end - start) / step);
      if (count > maxCount) return [] as number[];
      const arr: number[] = [];
      for (let i = 0; i <= count; i++) arr.push(start + i * step);
      return arr;
    };

    return {
      worldLeft,
      worldRight,
      worldTop,
      worldBottom,
      minorXs: sampleRange(gridConfig.minorStepMm, worldLeft, worldRight, 260),
      minorYs: sampleRange(gridConfig.minorStepMm, worldTop, worldBottom, 260),
      majorXs: sampleRange(gridConfig.majorStepMm, worldLeft, worldRight, 140),
      majorYs: sampleRange(gridConfig.majorStepMm, worldTop, worldBottom, 140),
      superMajorXs: gridConfig.superMajorStepMm
        ? sampleRange(gridConfig.superMajorStepMm, worldLeft, worldRight, 80)
        : [],
      superMajorYs: gridConfig.superMajorStepMm
        ? sampleRange(gridConfig.superMajorStepMm, worldTop, worldBottom, 80)
        : [],
    };
  }, [gridConfig, pan.x, pan.y, viewportSize.h, viewportSize.w, zoom]);

  const gridPalette = useMemo(
    () => getGridPalette(isDarkCanvas, gridBrightness),
    [isDarkCanvas, gridBrightness]
  );
  const rulerColors = isDarkCanvas
    ? {
        minor: '#404040',
        major: '#737373',
        superMajor: '#A3A3A3',
        label: '#A3A3A3',
        zero: '#EF4444',
      }
    : {
        minor: '#CBD5E1',
        major: '#64748B',
        superMajor: '#334155',
        label: '#475569',
        zero: '#DC2626',
      };
  const textScale = clampCanvasFontScale(canvasFontScale) / 100;
  const majorStepPx = gridConfig.majorStepMm * zoom;
  const effectiveLabelStepPx = majorStepPx / Math.max(1, textScale);
  const hrMajorLabelStride =
    effectiveLabelStepPx < 22 ? 5 : effectiveLabelStepPx < 44 ? 2 : 1;
  const vrMajorLabelStride =
    effectiveLabelStepPx < 14 ? 5 : effectiveLabelStepPx < 24 ? 2 : 1;

  // Save primitive modal handlers
  const openSaveModal = () => {
    if (!liveOverlay || !liveOverlay.evaluation.valid) return;
    const m = liveOverlay.method;
    setSaveLabel(m.name);
    setSaveKey(
      makeUniqueDatasetKey(
        `${m.name}_${m.id.slice(0, 6)}`,
        dataset,
        'custom_primitive'
      )
    );
    setSaveDiffFeature(m.differentiatingFeature);
    setSaveTermId(m.semanticTermId ?? '');
    const exp = liveOverlay.evaluation.exportToPartCalls(saveParamMode, partMm);
    setSaveDescription(exp.constructionDescription);
    setSaveUrls(m.source?.urls ? [...m.source.urls] : []);
    setSavePrinted(m.source?.printed ? { ...m.source.printed } : {});
    setSaveModalOpen(true);
  };

  const handleSavePrimitiveToLibrary = () => {
    if (!liveOverlay || !liveOverlay.evaluation.valid || nodes.length < 2) return;
    const cleanKey = sanitizeDatasetKey(saveKey || saveLabel, 'custom_primitive');
    const exp = liveOverlay.evaluation.exportToPartCalls(saveParamMode, partMm);
    const start = nodes[0].anchor;
    const end = nodes[nodes.length - 1].anchor;
    const sanitizedSource = sanitizeSourceInfo({
      urls: saveUrls,
      printed: savePrinted,
    });

    const newNode: LibraryNode = {
      level: 0,
      section: 'Примитивы',
      label: saveLabel.trim() || liveOverlay.method.name,
      description: saveDescription.trim() || exp.constructionDescription,
      differentiatingFeature:
        saveDiffFeature.trim() || liveOverlay.method.differentiatingFeature,
      methodId: liveOverlay.method.id,
      methodVersion: liveOverlay.method.version,
      ...(saveTermId ? { semanticTermId: saveTermId } : {}),
      ...(sanitizedSource ? { source: sanitizedSource } : {}),
      primitiveMeta: {
        startOffset: { dx: 0, dy: 0 },
        endOffset: {
          dx: Number(((end.x - start.x) / partMm).toFixed(4)),
          dy: Number(((start.y - end.y) / partMm).toFixed(4)),
        },
        solvedParams: { ...liveOverlay.params },
        constructionDescription: exp.constructionDescription,
      },
      args: exp.args,
      parts: exp.parts,
    };

    setDataset((prev) => upsertDatasetEntryAtEnd(prev, cleanKey, newNode));
    setCollapsedSections((prev) => (prev.base ? { ...prev, base: false } : prev));
    setSaveModalOpen(false);
    setStatusMessage({
      kind: 'success',
      text: `Примитив «${newNode.label}» (${cleanKey}) сохранён и добавлен в конец списка «Примитивы» на вкладке «Чертеж».`,
    });
  };

  const openQuickExportModal = () => {
    if (!liveOverlay || !liveOverlay.evaluation.valid || nodes.length < 2) return;
    const suggestion = buildDefaultExportPrimitiveName(
      liveOverlay.method,
      dataset
    );
    setQuickExportLabel(suggestion.label);
    setQuickExportParamMode('proportional');
    setQuickExportModalOpen(true);
  };

  const handleQuickExportToProject = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!liveOverlay || !liveOverlay.evaluation.valid || nodes.length < 2) return;
    const suggestion = buildDefaultExportPrimitiveName(
      liveOverlay.method,
      dataset
    );
    const finalLabel = quickExportLabel.trim() || suggestion.label;
    const cleanKey = makeUniqueDatasetKey(
      finalLabel,
      dataset,
      sanitizeDatasetKey(liveOverlay.method.id, 'custom_primitive')
    );
    const exp = liveOverlay.evaluation.exportToPartCalls(
      quickExportParamMode,
      partMm
    );
    const start = nodes[0].anchor;
    const end = nodes[nodes.length - 1].anchor;
    const sanitizedSource = liveOverlay.method.source
      ? sanitizeSourceInfo(liveOverlay.method.source)
      : undefined;

    const newNode: LibraryNode = {
      level: 0,
      section: 'Примитивы',
      label: finalLabel,
      description: exp.constructionDescription,
      differentiatingFeature: liveOverlay.method.differentiatingFeature,
      methodId: liveOverlay.method.id,
      methodVersion: liveOverlay.method.version,
      ...(liveOverlay.method.semanticTermId
        ? { semanticTermId: liveOverlay.method.semanticTermId }
        : {}),
      ...(sanitizedSource ? { source: sanitizedSource } : {}),
      primitiveMeta: {
        startOffset: { dx: 0, dy: 0 },
        endOffset: {
          dx: Number(((end.x - start.x) / partMm).toFixed(4)),
          dy: Number(((start.y - end.y) / partMm).toFixed(4)),
        },
        solvedParams: { ...liveOverlay.params },
        constructionDescription: exp.constructionDescription,
      },
      args: exp.args,
      parts: exp.parts,
    };

    setDataset((prev) => upsertDatasetEntryAtEnd(prev, cleanKey, newNode));
    setCollapsedSections((prev) => (prev.base ? { ...prev, base: false } : prev));
    setQuickExportModalOpen(false);
    setStatusMessage({
      kind: 'success',
      text: `Примитив «${newNode.label}» экспортирован в текущий проект (вкладка «Чертеж» → раздел «Примитивы»).`,
    });
  };

  const handleExportProject = () => {
    const start = nodes[0]?.anchor;
    const end = nodes[nodes.length - 1]?.anchor;
    const proj: PrimitiveLabProjectFile = {
      schemaVersion: '1.0.0',
      name: saveLabel || 'primitive_project',
      partMm,
      moduleParts,
      spline: nodes,
      selectedMethod: liveOverlay
        ? {
            methodId: liveOverlay.method.id,
            methodVersion: liveOverlay.method.version,
            params: liveOverlay.params,
          }
        : undefined,
      customMethods: customConstructionMethods,
      ...(Object.keys(methodSourceOverrides).length > 0
        ? { methodSourceOverrides }
        : {}),
      source: sanitizeSourceInfo({ urls: saveUrls, printed: savePrinted }),
      exportedAt: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(proj, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `primitive_project_${start && end ? 'curve' : 'draft'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportProject = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as Partial<PrimitiveLabProjectFile>;
      if (!Array.isArray(parsed.spline)) {
        setStatusMessage({ kind: 'error', text: 'Некорректный файл проекта примитива.' });
        return;
      }
      if (typeof parsed.partMm === 'number' && parsed.partMm > 0) setPartMm(parsed.partMm);
      if (parsed.moduleParts === 12 || parsed.moduleParts === 18) setModuleParts(parsed.moduleParts);
      if (Array.isArray(parsed.customMethods)) {
        setCustomConstructionMethods(
          parsed.customMethods.map((cm) => {
            const cleanSrc = sanitizeSourceInfo(cm.source);
            const { source: _ignored, ...rest } = cm;
            return cleanSrc ? { ...rest, source: cleanSrc } : rest;
          })
        );
      }
      if (parsed.methodSourceOverrides !== undefined) {
        setMethodSourceOverrides(
          sanitizeMethodSourceOverrides(parsed.methodSourceOverrides)
        );
      }
      commitSplineChange(() => parsed.spline as SplineNode[]);
      setPrimitiveReport(null);
      fitCurveToCanvas(parsed.spline as SplineNode[]);
      setStatusMessage({ kind: 'success', text: `Проект «${file.name}» загружен.` });
    } catch {
      setStatusMessage({ kind: 'error', text: 'Не удалось разобрать JSON-файл проекта.' });
    }
  };

  const openMethodSourceModal = (method: ConstructionMethodSpec) => {
    const existing = method.source;
    setMethodSourceDraftUrls(
      existing?.urls && existing.urls.length > 0
        ? existing.urls.map((item) => ({
            url: item.url ?? '',
            description: item.description ?? '',
          }))
        : [{ url: '', description: '' }]
    );
    setMethodSourceDraftPrinted({
      title: existing?.printed?.title ?? '',
      subtitle: existing?.printed?.subtitle ?? '',
      responsibility: existing?.printed?.responsibility ?? '',
      edition: existing?.printed?.edition ?? '',
      publication: existing?.printed?.publication ?? '',
      extent: existing?.printed?.extent ?? '',
      pages: existing?.printed?.pages ?? '',
    });
    setMethodSourceModalTarget({
      methodId: method.id,
      methodName: method.name,
    });
  };

  const handleSaveMethodSourceModal = () => {
    if (!methodSourceModalTarget) return;
    const { methodId, methodName } = methodSourceModalTarget;
    const sanitized = sanitizeSourceInfo({
      urls: methodSourceDraftUrls,
      printed: methodSourceDraftPrinted,
    });

    const isCustom = customConstructionMethods.some((cm) => cm.id === methodId);
    if (isCustom) {
      setCustomConstructionMethods((prev) =>
        prev.map((cm) => {
          if (cm.id !== methodId) return cm;
          const { source: _removed, ...rest } = cm;
          return sanitized ? { ...rest, source: sanitized } : rest;
        })
      );
      setMethodSourceOverrides((prev) => {
        if (!(methodId in prev)) return prev;
        const next = { ...prev };
        delete next[methodId];
        return next;
      });
    } else {
      const builtInOrig = BUILT_IN_CONSTRUCTION_METHODS.find(
        (bm) => bm.id === methodId
      );
      setMethodSourceOverrides((prev) => {
        const next = { ...prev };
        if (sanitized) {
          next[methodId] = sanitized;
        } else if (builtInOrig?.source) {
          next[methodId] = null;
        } else {
          delete next[methodId];
        }
        return next;
      });
    }

    setPrimitiveReport((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        results: prev.results.map((entry) => {
          if (entry.method.id !== methodId) return entry;
          const { source: _removed, ...rest } = entry.method;
          return {
            ...entry,
            method: sanitized ? { ...rest, source: sanitized } : rest,
          };
        }),
      };
    });

    setMethodSourceModalTarget(null);
    setStatusMessage({
      kind: 'success',
      text: sanitized
        ? `Источник информации для метода «${methodName}» сохранён.`
        : `Источник информации для метода «${methodName}» очищен.`,
    });
  };

  const handleDownloadMethodFile = (method: ConstructionMethodSpec) => {
    const fileKey = sanitizeDatasetKey(method.id, 'custom_method');
    const blob = new Blob([JSON.stringify(method, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileKey}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setStatusMessage({
      kind: 'success',
      text: `Метод «${method.name}» сохранён в файл ${fileKey}.json.`,
    });
  };

  const handleExportCustomMethodsFile = () => {
    if (resolvedCustomMethods.length === 0) return;
    if (resolvedCustomMethods.length === 1) {
      handleDownloadMethodFile(resolvedCustomMethods[0]);
      return;
    }
    const blob = new Blob([JSON.stringify(resolvedCustomMethods, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ordolab_custom_methods.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setStatusMessage({
      kind: 'success',
      text: `Сохранено ${resolvedCustomMethods.length} польз. методов в файл ordolab_custom_methods.json.`,
    });
  };

  const handleImportCustomMethod = () => {
    try {
      const rawParsed = JSON.parse(methodImportText) as unknown;
      const normalizedRes = normalizeImportedMethodsPayload(rawParsed);
      if (!normalizedRes.ok) {
        setMethodImportErr(normalizedRes.error);
        return;
      }
      const imported = normalizedRes.methods;
      const importedIds = new Set(imported.map((m) => m.id));
      setCustomConstructionMethods((prev) => [
        ...prev.filter((m) => !importedIds.has(m.id)),
        ...imported,
      ]);
      setMethodSourceOverrides((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const id of importedIds) {
          if (id in next) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      setMethodImportErr(null);
      setMethodImportOpen(false);
      setMethodImportText('');
      setStatusMessage({
        kind: 'success',
        text:
          imported.length === 1
            ? `Метод «${imported[0].name}» добавлен в библиотеку методов.`
            : `Добавлено методов в библиотеку: ${imported.length}.`,
      });
    } catch {
      setMethodImportErr('Невалидный JSON метода построения.');
    }
  };

  const handleImportMethodFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      setMethodImportText(text);
      setMethodImportErr(null);
    } catch {
      setMethodImportErr('Не удалось прочитать JSON-файл метода.');
    }
  };

  const handleCopyMethodPrompt = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(METHOD_AUTHORING_PROMPT);
      } else {
        const ta = document.createElement('textarea');
        ta.value = METHOD_AUTHORING_PROMPT;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setPromptCopied(true);
      if (promptCopyTimerRef.current) clearTimeout(promptCopyTimerRef.current);
      promptCopyTimerRef.current = setTimeout(() => setPromptCopied(false), 2000);
    } catch {
      setStatusMessage({
        kind: 'error',
        text: 'Не удалось скопировать промпт в буфер обмена.',
      });
    }
  };

  const handleDownloadMethodPrompt = () => {
    const blob = new Blob([METHOD_AUTHORING_PROMPT], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = METHOD_PROMPT_FILENAME;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const selectedNode =
    selectedNodeIdx !== null && nodes[selectedNodeIdx] ? nodes[selectedNodeIdx] : null;
  const selectedSegCp =
    selectedSegIdx !== null ? getSegmentControlPoints(nodes, selectedSegIdx) : null;

  const splinePath = useMemo(() => splineToSvgPath(nodes), [nodes]);
  const chordMm =
    nodes.length >= 2
      ? Math.hypot(
          nodes[nodes.length - 1].anchor.x - nodes[0].anchor.x,
          nodes[nodes.length - 1].anchor.y - nodes[0].anchor.y
        )
      : 0;

  return (
    <div className="min-h-screen lg:h-screen flex flex-col bg-slate-50 dark:bg-neutral-950 text-slate-900 dark:text-neutral-100 overflow-x-hidden">
      {/* Top Bar (3-zone contract) */}
      <header className="h-14 shrink-0 bg-white dark:bg-neutral-900 border-b border-slate-200 dark:border-neutral-800 px-4 sm:px-5 flex items-center justify-between gap-4 sm:gap-8">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-base font-bold tracking-tight text-slate-900 dark:text-neutral-50 whitespace-nowrap shrink-0 hover:text-amber-700 dark:hover:text-neutral-300 transition-colors"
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
            className="hover:text-slate-900 dark:hover:text-neutral-100 transition-colors whitespace-nowrap shrink-0"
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
            className="text-slate-900 dark:text-neutral-50 font-semibold whitespace-nowrap shrink-0"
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
        </div>
      </header>

      {/* Secondary Action Bar (Main Actions per Section 11) */}
      <div className="shrink-0 bg-white dark:bg-neutral-900 border-b border-slate-200 dark:border-neutral-800 px-4 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleStartNewPrimitive}
            title="Начать построение нового примитива в этом разделе (данные раздела «Чертеж» не сбрасываются)"
            className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            <span>Новый примитив</span>
          </button>

          <button
            type="button"
            onClick={() => underlayInputRef.current?.click()}
            className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Загрузить подложку</span>
          </button>
          <button
            type="button"
            title="Вставить изображение подложки из буфера обмена (Ctrl+V)"
            onClick={handlePasteUnderlayFromClipboard}
            className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            <span>Из буфера</span>
          </button>
          <input
            ref={underlayInputRef}
            type="file"
            accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={handleUnderlayUpload}
          />

          <button
            type="button"
            onClick={() => {
              commitSplineChange(() => []);
              setPrimitiveReport(null);
              setSelectedNodeIdx(null);
              setSelectedSegIdx(null);
              setToolMode('draw');
            }}
            disabled={nodes.length === 0}
            className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 disabled:opacity-40 rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Очистить</span>
          </button>

          <button
            type="button"
            title="Инвертировать порядок точек сплайна (Старт ↔ Финиш)"
            onClick={handleReverseSpline}
            disabled={nodes.length < 2}
            className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 disabled:opacity-40 rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
            <span>Инвертировать</span>
          </button>

          <div className="h-4 w-px bg-slate-200 dark:bg-neutral-700 mx-1" />

          <button
            type="button"
            title="Шаг назад (Ctrl+Z)"
            aria-label="Шаг назад"
            onClick={handleUndo}
            disabled={splinePast.length === 0}
            className="p-1.5 text-slate-700 dark:text-neutral-200 bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 disabled:opacity-40 rounded-md cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Шаг вперед (Ctrl+Y / Ctrl+Shift+Z)"
            aria-label="Шаг вперед"
            onClick={handleRedo}
            disabled={splineFuture.length === 0}
            className="p-1.5 text-slate-700 dark:text-neutral-200 bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 disabled:opacity-40 rounded-md cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <select
            aria-label="Загрузить тестовую кривую"
            value=""
            onChange={(e) => {
              const preset = PRIMITIVE_SPLINE_PRESETS.find((p) => p.id === e.target.value);
              if (!preset) return;
              const nextNodes = instantiatePresetSpline(preset, partMm);
              commitSplineChange(() => nextNodes);
              setPrimitiveReport(null);
              setSelectedMethodId(null);
              setManualParams(null);
              setToolMode('select');
              fitCurveToCanvas(nextNodes);
            }}
            className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded-md text-slate-700 dark:text-neutral-200 cursor-pointer"
          >
            <option value="">Загрузить тестовый профиль...</option>
            {PRIMITIVE_SPLINE_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => projectImportRef.current?.click()}
            title="Импорт проекта примитива (.json)"
            className="px-2 py-1.5 text-xs bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded-md flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Импорт</span>
          </button>
          <input
            ref={projectImportRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={handleImportProject}
          />
          <button
            type="button"
            onClick={handleExportProject}
            title="Экспорт проекта примитива (.json)"
            className="px-2 py-1.5 text-xs bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded-md flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Экспорт</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {isAnalyzing ? (
            <button
              type="button"
              onClick={cancelAnalysis}
              className="px-3.5 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Отменить анализ</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={runAnalysis}
              disabled={nodes.length < 2}
              className="px-3.5 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Анализ</span>
            </button>
          )}

          <button
            type="button"
            onClick={openSaveModal}
            disabled={!liveOverlay || !liveOverlay.evaluation.valid}
            className="px-3.5 py-1.5 text-xs font-semibold bg-slate-900 dark:bg-neutral-50 text-white dark:text-neutral-950 hover:bg-slate-800 dark:hover:bg-neutral-200 disabled:opacity-40 rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Сохранить примитив</span>
          </button>
        </div>
      </div>

      {statusMessage && (
        <div
          className={`shrink-0 px-4 py-1.5 text-xs flex items-center justify-between gap-2 border-b ${
            statusMessage.kind === 'error'
              ? 'bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-200 border-red-200 dark:border-red-900'
              : statusMessage.kind === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-900'
                : 'bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border-amber-200 dark:border-amber-900'
          }`}
        >
          <span>{statusMessage.text}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="p-0.5 hover:opacity-70 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main 3-Column Workspace */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* LEFT PANEL: Tools, Grid & Underlay */}
        <aside className="w-full lg:w-[290px] xl:w-[310px] shrink-0 bg-white dark:bg-neutral-900 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-neutral-800 overflow-y-auto p-3.5 space-y-5">
          {/* Spline Tools */}
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold text-slate-900 dark:text-neutral-100">
              Инструменты сплайна
            </h2>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'draw', label: 'Рисовать', icon: PenTool },
                  { id: 'select', label: 'Узлы', icon: MousePointer },
                  { id: 'pan', label: 'Холст', icon: Hand },
                  { id: 'underlay', label: 'Подложка', icon: Layers },
                ] as const
              ).map((tool) => {
                const Icon = tool.icon;
                const active = toolMode === tool.id;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    disabled={tool.id === 'underlay' && !primitiveUnderlay}
                    onClick={() => setToolMode(tool.id)}
                    className={`px-2.5 py-2 text-xs font-medium rounded-md border flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-40 ${
                      active
                        ? 'bg-slate-900 dark:bg-neutral-100 text-white dark:text-neutral-950 border-slate-900 dark:border-neutral-100'
                        : 'bg-slate-50 dark:bg-neutral-800/70 text-slate-700 dark:text-neutral-200 border-slate-200 dark:border-neutral-700 hover:bg-slate-100 dark:hover:bg-neutral-800'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{tool.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Node continuity & segment tools */}
            <div className="space-y-2 pt-1 border-t border-slate-100 dark:border-neutral-800">
              <div className="text-[11px] font-medium text-slate-600 dark:text-neutral-400">
                Сопряжение узла {selectedNodeIdx !== null ? `#${selectedNodeIdx + 1}` : ''}
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'corner', label: 'Угловое' },
                    { id: 'smooth', label: 'Гладкое' },
                    { id: 'symmetric', label: 'Симметр.' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    disabled={selectedNodeIdx === null}
                    onClick={() => {
                      if (selectedNodeIdx === null) return;
                      commitSplineChange((prev) =>
                        setSplineNodeContinuity(prev, selectedNodeIdx, mode.id)
                      );
                    }}
                    className={`py-1.5 px-1 text-[11px] font-medium rounded border whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                      selectedNode?.continuity === mode.id
                        ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-400 dark:border-amber-600 text-amber-900 dark:text-amber-200'
                        : 'bg-slate-50 dark:bg-neutral-800 border-slate-200 dark:border-neutral-700 text-slate-700 dark:text-neutral-300'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={selectedSegIdx === null}
                  onClick={() => {
                    if (selectedSegIdx === null) return;
                    const res = splitSplineSegment(nodes, selectedSegIdx, 0.5, makeSplineId());
                    if (res.insertedIndex >= 0) {
                      commitSplineChange(() => res.nodes);
                      setSelectedNodeIdx(res.insertedIndex);
                      setSelectedSegIdx(null);
                    }
                  }}
                  className="px-2 py-1.5 text-[11px] font-medium bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 disabled:opacity-40 rounded flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <Scissors className="w-3 h-3" />
                  <span>Разделить</span>
                </button>
                <button
                  type="button"
                  disabled={
                    selectedNodeIdx === null ||
                    selectedNodeIdx <= 0 ||
                    selectedNodeIdx >= nodes.length - 1
                  }
                  onClick={() => {
                    if (selectedNodeIdx === null) return;
                    const res = mergeSegmentsAtNode(nodes, selectedNodeIdx);
                    if (!res.ok) {
                      setStatusMessage({
                        kind: 'error',
                        text: res.reason || 'Невозможно объединить сегменты в этом узле.',
                      });
                      return;
                    }
                    commitSplineChange(() => res.nodes);
                    setSelectedNodeIdx(null);
                  }}
                  className="px-2 py-1.5 text-[11px] font-medium bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 disabled:opacity-40 rounded flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Объединить</span>
                </button>
                <button
                  type="button"
                  disabled={selectedNodeIdx === null || nodes.length === 0}
                  onClick={() => {
                    if (selectedNodeIdx === null) return;
                    commitSplineChange((prev) =>
                      removeSplineNodeAt(prev, selectedNodeIdx, 0)
                    );
                    setSelectedNodeIdx(null);
                  }}
                  className="px-2 py-1.5 text-[11px] font-medium bg-slate-100 dark:bg-neutral-800 hover:bg-red-50 dark:hover:bg-red-950/50 text-red-700 dark:text-red-300 disabled:opacity-40 rounded flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Удалить узел</span>
                </button>
                <button
                  type="button"
                  disabled={nodes.length < 2}
                  onClick={() => {
                    setWholeCurveSelected((v) => !v);
                    setSelectedNodeIdx(null);
                    setSelectedSegIdx(null);
                    setToolMode('select');
                  }}
                  className={`px-2 py-1.5 text-[11px] font-medium rounded flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                    wholeCurveSelected
                      ? 'bg-amber-600 text-white'
                      : 'bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700'
                  }`}
                >
                  <Crosshair className="w-3 h-3" />
                  <span>Вся кривая</span>
                </button>
              </div>
              <button
                type="button"
                disabled={nodes.length < 2}
                onClick={handleReverseSpline}
                title="Поменять местами Старт и Финиш и перенумеровать все точки в обратном порядке"
                className="w-full px-2.5 py-1.5 text-[11px] font-medium bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 disabled:opacity-40 rounded flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                <span>Инвертировать порядок точек</span>
              </button>
            </div>
          </section>

          {/* Grid & Snap Settings */}
          <section className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-neutral-800">
            <h2 className="text-xs font-semibold text-slate-900 dark:text-neutral-100">
              Сетка и привязка
            </h2>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                  Единицы
                </span>
                <select
                  value={unitMode}
                  onChange={(e) => handleGridUnitChange(e.target.value as GridUnit)}
                  className="w-full px-2 py-1.5 text-xs bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                >
                  <option value="parts">Парты (п.)</option>
                  <option value="mm">Миллиметры</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                  Модуль
                </span>
                <select
                  value={moduleParts}
                  onChange={(e) => setModuleParts(Number(e.target.value) as 12 | 18)}
                  className="w-full px-2 py-1.5 text-xs bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                >
                  <option value={12}>12 парт</option>
                  <option value={18}>18 парт</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                  1 парта (мм)
                </span>
                <BlurCommitNumberInput
                  min={0.5}
                  step={0.5}
                  fallback={10}
                  value={partMm}
                  onCommit={setPartMm}
                  className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                  Шаг привязки ({unitMode === 'parts' ? 'п.' : 'мм'})
                </span>
                <BlurCommitNumberInput
                  min={0.05}
                  step={0.25}
                  fallback={0.5}
                  value={snapStepParts}
                  onCommit={setSnapStepParts}
                  className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                />
              </label>
            </div>

            <div className="space-y-1.5 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={snapBoundaries}
                  onChange={(e) => setSnapBoundaries(e.target.checked)}
                />
                <span>Привязка старта и финиша</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={snapIntermediate}
                  onChange={(e) => setSnapIntermediate(e.target.checked)}
                />
                <span>Привязка промежуточных узлов и ручек</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showRulers}
                  onChange={(e) => setShowRulers(e.target.checked)}
                />
                <span>Показать линейки</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showTangents}
                  onChange={(e) => setShowTangents(e.target.checked)}
                />
                <span>Показать касательные и ручки</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showLengths}
                  onChange={(e) => setShowLengths(e.target.checked)}
                />
                <span>Показать длины и расстояния</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showPointOrder}
                  onChange={(e) => setShowPointOrder(e.target.checked)}
                />
                <span>Показать порядок и направление точек</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isDarkCanvas}
                  onChange={(e) => setIsDarkCanvas(e.target.checked)}
                />
                <span>Тёмный лист чертежа</span>
              </label>
              <p className="text-[11px] text-slate-500 dark:text-neutral-400 leading-snug pt-0.5">
                Удерживайте <span className="font-mono font-semibold text-slate-700 dark:text-neutral-200">Ctrl</span> при рисовании или перетаскивании узла, чтобы примагнитить курсор к узлам сетки.
              </p>
            </div>
          </section>

          {/* Underlay Controls */}
          <section className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-neutral-800">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-900 dark:text-neutral-100">
                Изображение-подложка
              </h2>
              {primitiveUnderlay && (
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-neutral-400">
                  {primitiveUnderlay.naturalWidth}×{primitiveUnderlay.naturalHeight}
                </span>
              )}
            </div>

            {!primitiveUnderlay ? (
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => underlayInputRef.current?.click()}
                  className="w-full py-2 px-3 text-xs font-medium border border-dashed border-slate-300 dark:border-neutral-700 rounded-md hover:border-amber-500 text-slate-600 dark:text-neutral-300 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Загрузить PNG / JPG / WEBP</span>
                </button>
                <button
                  type="button"
                  onClick={handlePasteUnderlayFromClipboard}
                  title="Вставить изображение из буфера обмена (или нажмите Ctrl+V)"
                  className="w-full py-2 px-3 text-xs font-medium bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 border border-slate-200 dark:border-neutral-700 rounded-md text-slate-700 dark:text-neutral-200 flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>Вставить из буфера (Ctrl+V)</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="text-[11px] text-slate-500 dark:text-neutral-400 truncate">
                  {primitiveUnderlay.fileName}
                </div>
                <div className="grid grid-cols-5 gap-1">
                  <button
                    type="button"
                    title={primitiveUnderlay.visible ? 'Скрыть подложку' : 'Показать подложку'}
                    onClick={() =>
                      setPrimitiveUnderlay((u) => (u ? { ...u, visible: !u.visible } : u))
                    }
                    className="py-1.5 text-[11px] bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded flex items-center justify-center cursor-pointer"
                  >
                    {primitiveUnderlay.visible ? (
                      <Eye className="w-3.5 h-3.5" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    title={
                      primitiveUnderlay.locked
                        ? 'Разблокировать перемещение'
                        : 'Заблокировать от перемещения'
                    }
                    onClick={() =>
                      setPrimitiveUnderlay((u) => (u ? { ...u, locked: !u.locked } : u))
                    }
                    className={`py-1.5 text-[11px] rounded flex items-center justify-center cursor-pointer ${
                      primitiveUnderlay.locked
                        ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                        : 'bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700'
                    }`}
                  >
                    {primitiveUnderlay.locked ? (
                      <Lock className="w-3.5 h-3.5" />
                    ) : (
                      <Unlock className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    title="Заменить подложку из буфера обмена (Ctrl+V)"
                    onClick={handlePasteUnderlayFromClipboard}
                    className="py-1.5 text-[11px] bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded flex items-center justify-center cursor-pointer"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Сбросить трансформацию подложки"
                    onClick={() => {
                      setPrimitiveUnderlay((u) =>
                        u
                          ? {
                              ...u,
                              xMm: 10 * partMm,
                              yMm: -3 * partMm,
                              scaleFactor: 1,
                              rotationDeg: 0,
                              opacity: 0.55,
                              pivotPoint: null,
                              pivotLocked: false,
                            }
                          : u
                      );
                      setPlacingUnderlayPivot(false);
                      setPivotSelected(false);
                    }}
                    className="py-1.5 text-[11px] bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded flex items-center justify-center cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Удалить подложку"
                    onClick={() => {
                      setPrimitiveUnderlay(null);
                      setPlacingUnderlayPivot(false);
                      setPivotSelected(false);
                    }}
                    className="py-1.5 text-[11px] bg-slate-100 dark:bg-neutral-800 hover:bg-red-100 dark:hover:bg-red-950/60 text-red-600 dark:text-red-400 rounded flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Single Reference (Pivot) Point Controls */}
                <div className="space-y-1.5">
                  <button
                    type="button"
                    disabled={Boolean(
                      primitiveUnderlay.pivotPoint && primitiveUnderlay.pivotLocked
                    )}
                    title={
                      primitiveUnderlay.pivotPoint && primitiveUnderlay.pivotLocked
                        ? 'Опорная точка закреплена — разблокируйте её, чтобы задать новую'
                        : 'Кликните на чертёж, чтобы задать опорную точку'
                    }
                    onClick={() => setPlacingUnderlayPivot((v) => !v)}
                    className={`w-full py-1.5 px-2.5 text-xs font-medium rounded-md border flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                      placingUnderlayPivot
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-slate-50 dark:bg-neutral-800/80 text-slate-700 dark:text-neutral-200 border-slate-200 dark:border-neutral-700 hover:bg-slate-100 dark:hover:bg-neutral-800'
                    }`}
                  >
                    <Crosshair className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {placingUnderlayPivot
                        ? 'Кликните на чертёж… (Отмена)'
                        : primitiveUnderlay.pivotPoint
                          ? 'Опорная точка (создать новую)'
                          : 'Опорная точка'}
                    </span>
                  </button>

                  {primitiveUnderlay.pivotPoint && (
                    <div
                      className={`p-2 rounded-md border text-[11px] space-y-1.5 ${
                        pivotSelected
                          ? 'border-amber-400 dark:border-amber-600 bg-amber-50/70 dark:bg-amber-950/30'
                          : 'border-slate-200 dark:border-neutral-800 bg-slate-50/70 dark:bg-neutral-800/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <button
                          type="button"
                          disabled={Boolean(primitiveUnderlay.pivotLocked)}
                          title={
                            primitiveUnderlay.pivotLocked
                              ? 'Опорная точка закреплена'
                              : 'Выделить или снять выделение опорной точки'
                          }
                          onClick={() => {
                            if (primitiveUnderlay.pivotLocked) return;
                            const next = !pivotSelected;
                            setPivotSelected(next);
                            if (next) {
                              setSelectedNodeIdx(null);
                              setSelectedSegIdx(null);
                              setWholeCurveSelected(false);
                            }
                          }}
                          className={`px-2 py-0.5 rounded font-medium cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                            pivotSelected
                              ? 'bg-amber-600 text-white'
                              : 'bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 text-slate-700 dark:text-neutral-200 hover:border-amber-400'
                          }`}
                        >
                          {pivotSelected ? 'Точка выделена' : 'Выделить точку'}
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            title={
                              primitiveUnderlay.pivotLocked
                                ? 'Разблокировать опорную точку'
                                : 'Закрепить опорную точку (нельзя выделить и сместить)'
                            }
                            onClick={() => {
                              const nextLocked = !primitiveUnderlay.pivotLocked;
                              setPrimitiveUnderlay((u) =>
                                u ? { ...u, pivotLocked: nextLocked } : u
                              );
                              if (nextLocked) {
                                setPivotSelected(false);
                                setPlacingUnderlayPivot(false);
                              }
                            }}
                            className={`p-1 rounded border cursor-pointer transition-colors ${
                              primitiveUnderlay.pivotLocked
                                ? 'bg-amber-100 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
                                : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-700 text-slate-600 dark:text-neutral-300 hover:border-amber-400'
                            }`}
                          >
                            {primitiveUnderlay.pivotLocked ? (
                              <Lock className="w-3 h-3" />
                            ) : (
                              <Unlock className="w-3 h-3" />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(primitiveUnderlay.pivotLocked)}
                            title={
                              primitiveUnderlay.pivotLocked
                                ? 'Сначала разблокируйте опорную точку'
                                : 'Удалить опорную точку'
                            }
                            onClick={() => {
                              if (primitiveUnderlay.pivotLocked) return;
                              setPrimitiveUnderlay((u) =>
                                u ? { ...u, pivotPoint: null, pivotLocked: false } : u
                              );
                              setPivotSelected(false);
                              setPlacingUnderlayPivot(false);
                            }}
                            className="px-2 py-0.5 rounded bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 flex items-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Удалить</span>
                          </button>
                        </div>
                      </div>
                      <div className="font-mono tabular-nums text-slate-600 dark:text-neutral-300">
                        Позиция: X {primitiveUnderlay.pivotPoint.x.toFixed(2)} мм · Y{' '}
                        {primitiveUnderlay.pivotPoint.y.toFixed(2)} мм
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-neutral-400 leading-snug">
                        {primitiveUnderlay.pivotLocked
                          ? 'Опорная точка закреплена замочком: выделение и смещение заблокированы.'
                          : 'Перетащите маркер на чертеже для перемещения; удерживайте Ctrl для магнита к узлам сетки; Delete — удалить.'}
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-0.5">
                    <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                      {primitiveUnderlay.pivotPoint ? 'X опоры (мм)' : 'X центра (мм)'}
                    </span>
                    <BlurCommitNumberInput
                      step={1}
                      disabled={
                        primitiveUnderlay.locked ||
                        Boolean(
                          primitiveUnderlay.pivotPoint && primitiveUnderlay.pivotLocked
                        )
                      }
                      value={Number(
                        (primitiveUnderlay.pivotPoint
                          ? primitiveUnderlay.pivotPoint.x
                          : primitiveUnderlay.xMm
                        ).toFixed(2)
                      )}
                      onCommit={(nextX) => {
                        setPrimitiveUnderlay((u) => {
                          if (!u) return u;
                          if (u.pivotPoint && u.pivotLocked) return u;
                          const targetY = u.pivotPoint ? u.pivotPoint.y : u.yMm;
                          return setUnderlayPositionWithPivot(u, nextX, targetY);
                        });
                      }}
                      className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded disabled:opacity-50"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                      {primitiveUnderlay.pivotPoint ? 'Y опоры (мм)' : 'Y центра (мм)'}
                    </span>
                    <BlurCommitNumberInput
                      step={1}
                      disabled={
                        primitiveUnderlay.locked ||
                        Boolean(
                          primitiveUnderlay.pivotPoint && primitiveUnderlay.pivotLocked
                        )
                      }
                      value={Number(
                        (primitiveUnderlay.pivotPoint
                          ? primitiveUnderlay.pivotPoint.y
                          : primitiveUnderlay.yMm
                        ).toFixed(2)
                      )}
                      onCommit={(nextY) => {
                        setPrimitiveUnderlay((u) => {
                          if (!u) return u;
                          if (u.pivotPoint && u.pivotLocked) return u;
                          const targetX = u.pivotPoint ? u.pivotPoint.x : u.xMm;
                          return setUnderlayPositionWithPivot(u, targetX, nextY);
                        });
                      }}
                      className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded disabled:opacity-50"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                      Масштаб (%)
                    </span>
                    <BlurCommitNumberInput
                      min={10}
                      max={1000}
                      step={0.01}
                      disabled={primitiveUnderlay.locked}
                      value={Number((primitiveUnderlay.scaleFactor * 100).toFixed(2))}
                      onCommit={(pct) => {
                        const roundedPct = Math.round(pct * 100) / 100;
                        if (roundedPct <= 0) return;
                        setPrimitiveUnderlay((u) =>
                          u ? scaleUnderlayAroundPivot(u, roundedPct / 100) : u
                        );
                      }}
                      className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded disabled:opacity-50"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                      Поворот (°)
                    </span>
                    <BlurCommitNumberInput
                      min={-180}
                      max={180}
                      step={0.01}
                      disabled={primitiveUnderlay.locked}
                      value={Number(primitiveUnderlay.rotationDeg.toFixed(2))}
                      onCommit={(deg) => {
                        const roundedDeg = Math.round(deg * 100) / 100;
                        setPrimitiveUnderlay((u) =>
                          u ? rotateUnderlayAroundPivot(u, roundedDeg) : u
                        );
                      }}
                      className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded disabled:opacity-50"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <div className="flex justify-between text-[11px] text-slate-500 dark:text-neutral-400">
                    <span>Прозрачность</span>
                    <span className="font-mono tabular-nums">
                      {Math.round(primitiveUnderlay.opacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={100}
                    value={Math.round(primitiveUnderlay.opacity * 100)}
                    onChange={(e) =>
                      setPrimitiveUnderlay((u) =>
                        u ? { ...u, opacity: Number(e.target.value) / 100 } : u
                      )
                    }
                    className="w-full accent-amber-600"
                  />
                </label>
                <p className="text-[11px] text-slate-500 dark:text-neutral-400 leading-snug">
                  {primitiveUnderlay.pivotPoint
                    ? 'Смещение, масштаб и поворот выполняются относительно опорной точки; координаты кривой не изменяются.'
                    : 'Трансформация относительно центра изображения; координаты кривой не изменяются.'}
                </p>
              </div>
            )}
          </section>
        </aside>

        {/* CENTER WORKSPACE: Interactive Canvas + Rulers */}
        <section
          className={
            isCanvasFullscreen
              ? 'fixed inset-0 z-40 flex flex-col bg-white dark:bg-neutral-950 min-w-0'
              : 'flex-1 min-w-0 min-h-[420px] flex flex-col bg-neutral-950'
          }
        >
          {/* Canvas Toolbar */}
          <div className="shrink-0 px-3 py-1.5 bg-white dark:bg-neutral-900 border-b border-slate-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                title="Уменьшить"
                onClick={() => zoomAtViewportCenter(1 / 1.2)}
                className="p-1.5 rounded bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono tabular-nums w-12 text-center text-[11px]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                title="Увеличить"
                onClick={() => zoomAtViewportCenter(1.2)}
                className="p-1.5 rounded bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => fitCurveToCanvas(nodes)}
                className="px-2 py-1 text-[11px] font-medium rounded bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 cursor-pointer"
              >
                Вписать
              </button>

              {liveOverlay && (
                <div className="hidden xl:flex items-center gap-1.5 pl-2 ml-1 border-l border-slate-200 dark:border-neutral-700">
                  <label className="inline-flex items-center gap-1 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showOriginalCurve}
                      onChange={(e) => setShowOriginalCurve(e.target.checked)}
                    />
                    <span className="text-amber-600 dark:text-amber-400 font-medium">
                      Исходный
                    </span>
                  </label>
                  <label className="inline-flex items-center gap-1 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showMatchedCurve}
                      onChange={(e) => setShowMatchedCurve(e.target.checked)}
                    />
                    <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                      Метод
                    </span>
                  </label>
                  <label className="inline-flex items-center gap-1 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showDivergenceZones}
                      onChange={(e) => setShowDivergenceZones(e.target.checked)}
                    />
                    <span>Расхождения</span>
                  </label>
                  <label className="inline-flex items-center gap-1 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showMaxDeviation}
                      onChange={(e) => setShowMaxDeviation(e.target.checked)}
                    />
                    <span>Макс. откл.</span>
                  </label>
                  <label className="inline-flex items-center gap-1 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showAuxGeometry}
                      onChange={(e) => setShowAuxGeometry(e.target.checked)}
                    />
                    <span>Центры и радиусы</span>
                  </label>
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-slate-600 dark:text-neutral-400">
              {cursorWorld && (() => {
                const isMagnetActive =
                  ctrlPressed && (toolMode === 'draw' || placingUnderlayPivot || isDraggingCanvas);
                const shownWorld = isMagnetActive
                  ? snapPointToGridNode(cursorWorld, gridConfig.minorStepMm)
                  : cursorWorld;
                return (
                  <span className="flex items-center gap-1.5">
                    {isMagnetActive && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300/70 dark:border-amber-700/70 font-sans font-semibold text-[10px]">
                        Магнит
                      </span>
                    )}
                    <span>
                      Курсор: {roundDisplay(shownWorld.x / partMm)}п ({roundDisplay(shownWorld.x, 1)}мм),{' '}
                      {roundDisplay(shownWorld.y / partMm)}п ({roundDisplay(shownWorld.y, 1)}мм)
                    </span>
                  </span>
                );
              })()}
              {nodes.length >= 2 && (
                <span>
                  L = {roundDisplay(sampledSpline.totalLength / partMm)}п · AB ={' '}
                  {roundDisplay(chordMm / partMm)}п
                </span>
              )}
            </div>
          </div>

          {/* Grid + Rulers + SVG Canvas */}
          <div
            className={`flex-1 min-h-0 overflow-hidden ${
              showRulers ? 'grid grid-cols-[84px_1fr] grid-rows-[32px_1fr]' : 'relative flex flex-col'
            } ${isDarkCanvas ? 'bg-neutral-950' : 'bg-slate-50'}`}
          >
            {showRulers && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleGridUnitChange(unitMode === 'parts' ? 'mm' : 'parts');
                }}
                title="Единицы линейки и сетки (нажмите, чтобы переключить п. / мм)"
                style={{
                  fontSize: `${Math.round(11 * Math.min(1.4, Math.max(0.7, textScale)))}px`,
                }}
                className={`h-[32px] w-[84px] border-r border-b flex items-center justify-center font-mono font-semibold cursor-pointer transition-colors select-none ${
                  isDarkCanvas
                    ? 'bg-neutral-900 border-neutral-800 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800'
                    : 'bg-slate-100 border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
                }`}
              >
                {unitMode === 'mm' ? 'мм' : `${moduleParts} п./м`}
              </button>
            )}

            {/* Horizontal Ruler */}
            {showRulers && (
              <div
                aria-label="Горизонтальная линейка"
                className={`h-[32px] relative overflow-hidden border-b select-none ${
                  isDarkCanvas
                    ? 'bg-neutral-900 border-neutral-800'
                    : 'bg-white border-slate-200'
                }`}
              >
                <svg className="w-full h-full block" aria-hidden="true">
                  {curveRulerBounds && (() => {
                    const x1 = pan.x + curveRulerBounds.minX * zoom;
                    const x2 = pan.x + curveRulerBounds.maxX * zoom;
                    if (x2 < -10 || x1 > viewportSize.w + 10) return null;
                    const sxCur = curveRulerBounds.snappedCursor
                      ? pan.x + curveRulerBounds.snappedCursor.x * zoom
                      : null;
                    return (
                      <g>
                        <rect
                          x={x1}
                          y={0}
                          width={Math.max(2, x2 - x1)}
                          height={32}
                          fill="rgba(245, 158, 11, 0.18)"
                        />
                        <line
                          x1={x1}
                          y1={0}
                          x2={x1}
                          y2={32}
                          stroke="#F59E0B"
                          strokeWidth={1.75}
                        />
                        {x2 - x1 > 1 && (
                          <line
                            x1={x2}
                            y1={0}
                            x2={x2}
                            y2={32}
                            stroke="#F59E0B"
                            strokeWidth={1.75}
                          />
                        )}
                        {sxCur !== null && sxCur > x1 + 1 && sxCur < x2 - 1 && (
                          <line
                            x1={sxCur}
                            y1={0}
                            x2={sxCur}
                            y2={32}
                            stroke="#F59E0B"
                            strokeWidth={1.3}
                            strokeDasharray="3 2"
                          />
                        )}
                      </g>
                    );
                  })()}
                  {gridBounds.minorXs.map((wx) => {
                    const sx = wx * zoom + pan.x;
                    if (sx < -2 || sx > viewportSize.w + 2) return null;
                    return (
                      <line
                        key={`hr-m-${wx}`}
                        x1={sx}
                        y1={26}
                        x2={sx}
                        y2={32}
                        stroke={rulerColors.minor}
                        strokeWidth={1}
                      />
                    );
                  })}
                  {gridBounds.majorXs.map((wx) => {
                    if (Math.abs(wx) < 1e-5) return null;
                    const sx = wx * zoom + pan.x;
                    if (sx < -60 || sx > viewportSize.w + 60) return null;
                    const stepIndex = Math.round(wx / gridConfig.majorStepMm);
                    const showLabel = stepIndex % hrMajorLabelStride === 0;
                    return (
                      <g key={`hr-M-${wx}`}>
                        <line
                          x1={sx}
                          y1={20}
                          x2={sx}
                          y2={32}
                          stroke={rulerColors.major}
                          strokeWidth={1}
                        />
                        {showLabel && (
                          <text
                            x={sx + 4}
                            y={11}
                            fill={rulerColors.label}
                            fontSize={scaleCanvasFontPx(10, canvasFontScale)}
                            fontFamily="monospace"
                            dominantBaseline="central"
                          >
                            {formatGridAxisLabel(
                              wx,
                              gridConfig.majorStepMm,
                              unitMode,
                              partMm,
                              moduleParts
                            )}
                          </text>
                        )}
                      </g>
                    );
                  })}
                  {gridBounds.superMajorXs.map((wx) => {
                    if (Math.abs(wx) < 1e-5) return null;
                    const sx = wx * zoom + pan.x;
                    if (sx < -2 || sx > viewportSize.w + 2) return null;
                    return (
                      <line
                        key={`hr-S-${wx}`}
                        x1={sx}
                        y1={15}
                        x2={sx}
                        y2={32}
                        stroke={rulerColors.superMajor}
                        strokeWidth={1.25}
                      />
                    );
                  })}
                  {pan.x >= -30 && pan.x <= viewportSize.w + 30 && (
                    <g>
                      <line
                        x1={pan.x}
                        y1={12}
                        x2={pan.x}
                        y2={32}
                        stroke={rulerColors.zero}
                        strokeWidth={1.5}
                      />
                      <text
                        x={pan.x + 4}
                        y={11}
                        fill={rulerColors.zero}
                        fontSize={scaleCanvasFontPx(10, canvasFontScale)}
                        fontWeight={700}
                        fontFamily="monospace"
                        dominantBaseline="central"
                      >
                        0
                      </text>
                    </g>
                  )}
                </svg>

                {/* Curve Width Readout */}
                {curveRulerBounds && (() => {
                  const x1 = pan.x + curveRulerBounds.minX * zoom;
                  const x2 = pan.x + curveRulerBounds.maxX * zoom;
                  if (x2 < -10 || x1 > viewportSize.w + 10) return null;
                  const spanMm = Math.max(0, curveRulerBounds.maxX - curveRulerBounds.minX);
                  const label = formatRulerSpanLabel(
                    spanMm,
                    unitMode,
                    partMm,
                    moduleParts
                  );
                  const visStart = Math.max(0, x1);
                  const visEnd = Math.min(viewportSize.w, x2);
                  const badgeX = Math.max(
                    46,
                    Math.min(viewportSize.w - 46, (visStart + visEnd) / 2)
                  );
                  return (
                    <div
                      style={{
                        left: `${badgeX}px`,
                        fontSize: `${Math.round(scaleCanvasFontPx(13, canvasFontScale))}px`,
                      }}
                      className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 px-2 py-0.5 rounded bg-amber-500 text-neutral-950 border border-amber-300/80 shadow-sm font-mono font-bold tabular-nums leading-none whitespace-nowrap"
                    >
                      {label}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Vertical Ruler (Horizontal readable digits) */}
            {showRulers && (
              <div
                aria-label="Вертикальная линейка"
                className={`w-[84px] relative overflow-hidden border-r select-none ${
                  isDarkCanvas
                    ? 'bg-neutral-900 border-neutral-800'
                    : 'bg-white border-slate-200'
                }`}
              >
                <svg className="w-full h-full block" aria-hidden="true">
                  {curveRulerBounds && (() => {
                    const y1 = pan.y + curveRulerBounds.minY * zoom;
                    const y2 = pan.y + curveRulerBounds.maxY * zoom;
                    if (y2 < -10 || y1 > viewportSize.h + 10) return null;
                    const syCur = curveRulerBounds.snappedCursor
                      ? pan.y - curveRulerBounds.snappedCursor.y * zoom
                      : null;
                    return (
                      <g>
                        <rect
                          x={0}
                          y={y1}
                          width={84}
                          height={Math.max(2, y2 - y1)}
                          fill="rgba(245, 158, 11, 0.18)"
                        />
                        <line
                          x1={0}
                          y1={y1}
                          x2={84}
                          y2={y1}
                          stroke="#F59E0B"
                          strokeWidth={1.75}
                        />
                        {y2 - y1 > 1 && (
                          <line
                            x1={0}
                            y1={y2}
                            x2={84}
                            y2={y2}
                            stroke="#F59E0B"
                            strokeWidth={1.75}
                          />
                        )}
                        {syCur !== null && syCur > y1 + 1 && syCur < y2 - 1 && (
                          <line
                            x1={0}
                            y1={syCur}
                            x2={84}
                            y2={syCur}
                            stroke="#F59E0B"
                            strokeWidth={1.3}
                            strokeDasharray="3 2"
                          />
                        )}
                      </g>
                    );
                  })()}
                  {gridBounds.minorYs.map((wySvg) => {
                    const sy = wySvg * zoom + pan.y;
                    if (sy < -2 || sy > viewportSize.h + 2) return null;
                    return (
                      <line
                        key={`vr-m-${wySvg}`}
                        x1={78}
                        y1={sy}
                        x2={84}
                        y2={sy}
                        stroke={rulerColors.minor}
                        strokeWidth={1}
                      />
                    );
                  })}
                  {gridBounds.majorYs.map((wySvg) => {
                    if (Math.abs(wySvg) < 1e-5) return null;
                    const sy = wySvg * zoom + pan.y;
                    if (sy < -60 || sy > viewportSize.h + 60) return null;
                    const stepIndex = Math.round(wySvg / gridConfig.majorStepMm);
                    const showLabel = stepIndex % vrMajorLabelStride === 0;
                    const cadY = -wySvg;
                    return (
                      <g key={`vr-M-${wySvg}`}>
                        <line
                          x1={72}
                          y1={sy}
                          x2={84}
                          y2={sy}
                          stroke={rulerColors.major}
                          strokeWidth={1}
                        />
                        {showLabel && (
                          <text
                            x={67}
                            y={sy}
                            textAnchor="end"
                            dominantBaseline="central"
                            fill={rulerColors.label}
                            fontSize={scaleCanvasFontPx(10, canvasFontScale)}
                            fontFamily="monospace"
                          >
                            {formatGridAxisLabel(
                              cadY,
                              gridConfig.majorStepMm,
                              unitMode,
                              partMm,
                              moduleParts
                            )}
                          </text>
                        )}
                      </g>
                    );
                  })}
                  {gridBounds.superMajorYs.map((wySvg) => {
                    if (Math.abs(wySvg) < 1e-5) return null;
                    const sy = wySvg * zoom + pan.y;
                    if (sy < -2 || sy > viewportSize.h + 2) return null;
                    return (
                      <line
                        key={`vr-S-${wySvg}`}
                        x1={68}
                        y1={sy}
                        x2={84}
                        y2={sy}
                        stroke={rulerColors.superMajor}
                        strokeWidth={1.25}
                      />
                    );
                  })}
                  {pan.y >= -30 && pan.y <= viewportSize.h + 30 && (
                    <g>
                      <line
                        x1={70}
                        y1={pan.y}
                        x2={84}
                        y2={pan.y}
                        stroke={rulerColors.zero}
                        strokeWidth={1.5}
                      />
                      <text
                        x={67}
                        y={pan.y}
                        fill={rulerColors.zero}
                        fontSize={scaleCanvasFontPx(10, canvasFontScale)}
                        fontWeight={700}
                        fontFamily="monospace"
                        textAnchor="end"
                        dominantBaseline="central"
                      >
                        0
                      </text>
                    </g>
                  )}
                </svg>

                {/* Curve Height Readout */}
                {curveRulerBounds && (() => {
                  const y1 = pan.y + curveRulerBounds.minY * zoom;
                  const y2 = pan.y + curveRulerBounds.maxY * zoom;
                  if (y2 < -10 || y1 > viewportSize.h + 10) return null;
                  const spanMm = Math.max(0, curveRulerBounds.maxY - curveRulerBounds.minY);
                  const label = formatRulerSpanLabel(
                    spanMm,
                    unitMode,
                    partMm,
                    moduleParts
                  );
                  const visStart = Math.max(0, y1);
                  const visEnd = Math.min(viewportSize.h, y2);
                  const badgeY = Math.max(
                    16,
                    Math.min(viewportSize.h - 16, (visStart + visEnd) / 2)
                  );
                  return (
                    <div
                      style={{
                        top: `${badgeY}px`,
                        fontSize: `${Math.round(13 * Math.min(1.35, textScale))}px`,
                      }}
                      className="pointer-events-none absolute left-1/2 -translate-x-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-amber-500 text-neutral-950 border border-amber-300/80 shadow-sm font-mono font-bold tabular-nums leading-none whitespace-nowrap"
                    >
                      {label}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Interactive Drawing Viewport */}
            <div ref={canvasWrapRef} className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
              <svg
                className={`w-full h-full block select-none ${
                  toolMode === 'pan'
                    ? 'cursor-grab active:cursor-grabbing'
                    : placingUnderlayPivot || toolMode === 'draw'
                      ? 'cursor-crosshair'
                      : 'cursor-default'
                }`}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                  }
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                  }
                }}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                onContextMenu={(e) => {
                  if (e.ctrlKey || toolMode === 'draw' || placingUnderlayPivot) {
                    e.preventDefault();
                  }
                }}
                onPointerLeave={() => {
                  handleCanvasPointerUp();
                  setCursorWorld(null);
                }}
                onWheel={handleWheelZoom}
              >
                <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                  {/* Nuanced Monochrome Chessboard Pattern (1 part or 1 module) */}
                  {showChessboard && chessboardConfig.cellPx >= 2 && (
                    <>
                      <defs>
                        <pattern
                          id="primitive-chessboard-pattern"
                          patternUnits="userSpaceOnUse"
                          x={0}
                          y={0}
                          width={chessboardConfig.cellMm * 2}
                          height={chessboardConfig.cellMm * 2}
                        >
                          <rect
                            x={0}
                            y={0}
                            width={chessboardConfig.cellMm}
                            height={chessboardConfig.cellMm}
                            fill={isDarkCanvas ? '#FFFFFF' : '#000000'}
                            fillOpacity={isDarkCanvas ? 0.045 : 0.04}
                          />
                          <rect
                            x={chessboardConfig.cellMm}
                            y={chessboardConfig.cellMm}
                            width={chessboardConfig.cellMm}
                            height={chessboardConfig.cellMm}
                            fill={isDarkCanvas ? '#FFFFFF' : '#000000'}
                            fillOpacity={isDarkCanvas ? 0.045 : 0.04}
                          />
                        </pattern>
                      </defs>
                      <rect
                        x={gridBounds.worldLeft}
                        y={gridBounds.worldTop}
                        width={Math.max(1, gridBounds.worldRight - gridBounds.worldLeft)}
                        height={Math.max(1, gridBounds.worldBottom - gridBounds.worldTop)}
                        fill="url(#primitive-chessboard-pattern)"
                        style={{ pointerEvents: 'none' }}
                      />
                    </>
                  )}

                  {/* Minor Coordinate Grid */}
                  {gridPalette.opacity > 0 &&
                    gridBounds.minorXs.map((x) => {
                      if (Math.abs(x) < 1e-5) return null;
                      return (
                        <line
                          key={`gx-m-${x}`}
                          x1={x}
                          y1={gridBounds.worldTop}
                          x2={x}
                          y2={gridBounds.worldBottom}
                          stroke={gridPalette.minor}
                          strokeOpacity={gridPalette.opacity}
                          strokeWidth={0.85 / zoom}
                        />
                      );
                    })}
                  {gridPalette.opacity > 0 &&
                    gridBounds.minorYs.map((y) => {
                      if (Math.abs(y) < 1e-5) return null;
                      return (
                        <line
                          key={`gy-m-${y}`}
                          x1={gridBounds.worldLeft}
                          y1={y}
                          x2={gridBounds.worldRight}
                          y2={y}
                          stroke={gridPalette.minor}
                          strokeOpacity={gridPalette.opacity}
                          strokeWidth={0.85 / zoom}
                        />
                      );
                    })}

                  {/* Major Coordinate Grid (дм / м / 12-18 парт / модули) */}
                  {gridPalette.opacity > 0 &&
                    gridBounds.majorXs.map((x) => {
                      if (Math.abs(x) < 1e-5) return null;
                      return (
                        <line
                          key={`gx-M-${x}`}
                          x1={x}
                          y1={gridBounds.worldTop}
                          x2={x}
                          y2={gridBounds.worldBottom}
                          stroke={gridPalette.major}
                          strokeOpacity={gridPalette.opacity}
                          strokeWidth={1.15 / zoom}
                        />
                      );
                    })}
                  {gridPalette.opacity > 0 &&
                    gridBounds.majorYs.map((y) => {
                      if (Math.abs(y) < 1e-5) return null;
                      return (
                        <line
                          key={`gy-M-${y}`}
                          x1={gridBounds.worldLeft}
                          y1={y}
                          x2={gridBounds.worldRight}
                          y2={y}
                          stroke={gridPalette.major}
                          strokeOpacity={gridPalette.opacity}
                          strokeWidth={1.15 / zoom}
                        />
                      );
                    })}

                  {/* Super-Major Structural Landmarks (1 дм / 1 м / 1 модуль) */}
                  {gridPalette.opacity > 0 &&
                    gridBounds.superMajorXs.map((x) => {
                      if (Math.abs(x) < 1e-5) return null;
                      return (
                        <line
                          key={`gx-S-${x}`}
                          x1={x}
                          y1={gridBounds.worldTop}
                          x2={x}
                          y2={gridBounds.worldBottom}
                          stroke={gridPalette.superMajor}
                          strokeOpacity={gridPalette.opacity}
                          strokeWidth={1.4 / zoom}
                        />
                      );
                    })}
                  {gridPalette.opacity > 0 &&
                    gridBounds.superMajorYs.map((y) => {
                      if (Math.abs(y) < 1e-5) return null;
                      return (
                        <line
                          key={`gy-S-${y}`}
                          x1={gridBounds.worldLeft}
                          y1={y}
                          x2={gridBounds.worldRight}
                          y2={y}
                          stroke={gridPalette.superMajor}
                          strokeOpacity={gridPalette.opacity}
                          strokeWidth={1.4 / zoom}
                        />
                      );
                    })}

                  {/* Baseline Y = 0 */}
                  <line
                    x1={gridBounds.worldLeft}
                    y1={0}
                    x2={gridBounds.worldRight}
                    y2={0}
                    stroke={gridPalette.baseline}
                    strokeOpacity={Math.max(0.35, gridPalette.opacity)}
                    strokeWidth={1.25 / zoom}
                  />

                  {/* Column Axis X = 0 */}
                  <line
                    x1={0}
                    y1={gridBounds.worldTop}
                    x2={0}
                    y2={gridBounds.worldBottom}
                    stroke={isDarkCanvas ? '#EF4444' : '#DC2626'}
                    strokeWidth={1.5 / zoom}
                    strokeDasharray={`${8 / zoom} ${4 / zoom}`}
                  />

                  {/* Grid labels along X and Y in selected unit & LOD */}
                  {gridPalette.labelOpacity > 0 &&
                    gridBounds.majorXs
                      .filter((_, idx) =>
                        effectiveLabelStepPx < 48 ? idx % 2 === 0 : true
                      )
                      .map((gx) => (
                        <text
                          key={`tx-${gx}`}
                          x={gx + (3 * Math.max(1, textScale)) / zoom}
                          y={(-5 * Math.max(1, textScale)) / zoom}
                          fill={gridPalette.label}
                          fillOpacity={gridPalette.labelOpacity}
                          fontSize={scaleCanvasFontPx(10, canvasFontScale) / zoom}
                          fontFamily="monospace"
                          style={{ pointerEvents: 'none' }}
                        >
                          {formatGridAxisLabel(
                            gx,
                            gridConfig.majorStepMm,
                            unitMode,
                            partMm,
                            moduleParts
                          )}
                        </text>
                      ))}

                  {gridPalette.labelOpacity > 0 &&
                    gridBounds.majorYs
                      .filter((gy) => Math.abs(gy) > 1e-5)
                      .filter((_, idx) =>
                        effectiveLabelStepPx < 32 ? idx % 2 === 0 : true
                      )
                      .map((gy) => (
                        <text
                          key={`ty-${gy}`}
                          x={(-6 * Math.max(1, textScale)) / zoom}
                          y={gy + (3 * textScale) / zoom}
                          textAnchor="end"
                          fill={gridPalette.label}
                          fillOpacity={gridPalette.labelOpacity}
                          fontSize={scaleCanvasFontPx(10, canvasFontScale) / zoom}
                          fontFamily="monospace"
                          style={{ pointerEvents: 'none' }}
                        >
                          {formatGridAxisLabel(
                            -gy,
                            gridConfig.majorStepMm,
                            unitMode,
                            partMm,
                            moduleParts
                          )}
                        </text>
                      ))}

                  {/* Independent Underlay Image Layer */}
                  {primitiveUnderlay && primitiveUnderlay.visible && (
                    <g
                      transform={`translate(${primitiveUnderlay.xMm}, ${-primitiveUnderlay.yMm}) rotate(${-primitiveUnderlay.rotationDeg})`}
                      style={{ pointerEvents: 'none' }}
                    >
                      {(() => {
                        const eff =
                          primitiveUnderlay.mmPerPixel *
                          primitiveUnderlay.scaleFactor;
                        const wMm = primitiveUnderlay.naturalWidth * eff;
                        const hMm = primitiveUnderlay.naturalHeight * eff;
                        return (
                          <image
                            href={primitiveUnderlay.dataUrl}
                            x={-wMm / 2}
                            y={-hMm / 2}
                            width={wMm}
                            height={hMm}
                            opacity={primitiveUnderlay.opacity}
                            preserveAspectRatio="none"
                          />
                        );
                      })()}
                    </g>
                  )}

                  {/* Auxiliary Geometry for Selected Analysis Result */}
                  {liveOverlay &&
                    liveOverlay.evaluation.valid &&
                    showAuxGeometry && (
                      <g>
                        {liveOverlay.evaluation.auxCircles.map((c, idx) => (
                          <circle
                            key={`aux-c-${idx}`}
                            cx={c.center.x}
                            cy={-c.center.y}
                            r={c.radius}
                            fill="none"
                            stroke="#38BDF8"
                            strokeOpacity={0.25}
                            strokeDasharray={`${3 / zoom} ${4 / zoom}`}
                            strokeWidth={1 / zoom}
                          />
                        ))}
                        {liveOverlay.evaluation.auxLines.map((l, idx) => (
                          <line
                            key={`aux-l-${idx}`}
                            x1={l.from.x}
                            y1={-l.from.y}
                            x2={l.to.x}
                            y2={-l.to.y}
                            stroke={
                              l.kind === 'radius'
                                ? '#38BDF8'
                                : l.kind === 'tangent'
                                  ? '#A78BFA'
                                  : '#94A3B8'
                            }
                            strokeOpacity={0.65}
                            strokeDasharray={`${3 / zoom} ${3 / zoom}`}
                            strokeWidth={1.1 / zoom}
                          />
                        ))}
                        {liveOverlay.evaluation.auxPoints.map((pt, idx) => (
                          <g key={`aux-p-${idx}`}>
                            <circle
                              cx={pt.point.x}
                              cy={-pt.point.y}
                              r={pt.kind === 'center' ? 4 / zoom : 3 / zoom}
                              fill={pt.kind === 'center' ? '#38BDF8' : '#10B981'}
                              stroke="#0A0A0A"
                              strokeWidth={1 / zoom}
                            />
                            <text
                              x={pt.point.x + (6 * Math.max(1, textScale)) / zoom}
                              y={-pt.point.y - (5 * Math.max(1, textScale)) / zoom}
                              fill={pt.kind === 'center' ? '#7DD3FC' : '#6EE7B7'}
                              fontSize={scaleCanvasFontPx(11, canvasFontScale) / zoom}
                              fontFamily="var(--font-mono), monospace"
                            >
                              {pt.label}
                            </text>
                          </g>
                        ))}
                      </g>
                    )}

                  {/* Divergence Zones */}
                  {liveOverlay &&
                    liveOverlay.metrics &&
                    showDivergenceZones && (
                      <g>
                        {liveOverlay.metrics.divergenceSamples
                          .filter((_, i) => i % 2 === 0)
                          .map((seg, idx) => (
                            <line
                              key={`div-${idx}`}
                              x1={seg.onSpline.x}
                              y1={-seg.onSpline.y}
                              x2={seg.onCandidate.x}
                              y2={-seg.onCandidate.y}
                              stroke="#F43F5E"
                              strokeOpacity={0.5}
                              strokeWidth={1.1}
                              vectorEffect="non-scaling-stroke"
                            />
                          ))}
                      </g>
                    )}

                  {/* Original User Cubic Bezier Spline */}
                  {showOriginalCurve && splinePath && (
                    <>
                      <path
                        d={splinePath}
                        fill="none"
                        stroke={wholeCurveSelected ? '#FBBF24' : '#F59E0B'}
                        strokeWidth={wholeCurveSelected ? 3.2 : 2.5}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                      {/* Clickable segments for selection & double-click splitting */}
                      {nodes.slice(0, -1).map((_, idx) => {
                        const segPath = splineSegmentToSvgPath(nodes, idx);
                        const isSelSeg = selectedSegIdx === idx;
                        return (
                          <path
                            key={`seg-hit-${idx}`}
                            d={segPath}
                            fill="none"
                            stroke={isSelSeg ? '#38BDF8' : 'transparent'}
                            strokeOpacity={isSelSeg ? 0.9 : 0}
                            strokeWidth={isSelSeg ? 3.5 : 14}
                            vectorEffect="non-scaling-stroke"
                            style={{
                              pointerEvents:
                                placingUnderlayPivot || toolMode === 'draw'
                                  ? 'none'
                                  : 'stroke',
                            }}
                            className="cursor-pointer"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedSegIdx(idx);
                              setSelectedNodeIdx(null);
                              setWholeCurveSelected(false);
                              setPivotSelected(false);
                            }}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              const w = screenToWorld(e.clientX, e.clientY);
                              const hit = closestPointOnSpline(nodes, w);
                              if (hit && hit.segIndex === idx) {
                                const res = splitSplineSegment(
                                  nodes,
                                  idx,
                                  hit.t,
                                  makeSplineId()
                                );
                                if (res.insertedIndex >= 0) {
                                  commitSplineChange(() => res.nodes);
                                  setSelectedNodeIdx(res.insertedIndex);
                                  setSelectedSegIdx(null);
                                }
                              }
                            }}
                          />
                        );
                      })}
                      {/* Segment direction chevrons (point order i -> i+1) */}
                      {showPointOrder &&
                        nodes.slice(0, -1).map((n, idx) => {
                          const cp = getSegmentControlPoints(nodes, idx);
                          if (!cp) return null;
                          const mid = evalCubicBezier(cp[0], cp[1], cp[2], cp[3], 0.5);
                          const tan = evalSplineSegmentTangent(
                            cp[0],
                            cp[1],
                            cp[2],
                            cp[3],
                            0.5
                          );
                          const angleDeg = (Math.atan2(-tan.y, tan.x) * 180) / Math.PI;
                          return (
                            <g
                              key={`seg-dir-${n.id}`}
                              transform={`translate(${mid.x}, ${-mid.y}) rotate(${angleDeg}) scale(${1 / zoom})`}
                              style={{ pointerEvents: 'none' }}
                            >
                              <circle r={7} fill="#0F172A" fillOpacity={0.72} />
                              <path
                                d="M -3 -4 L 3.5 0 L -3 4"
                                fill="none"
                                stroke="#FBBF24"
                                strokeWidth={2}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </g>
                          );
                        })}
                    </>
                  )}

                  {/* Matched Parametric Construction */}
                  {liveOverlay &&
                    liveOverlay.evaluation.valid &&
                    showMatchedCurve && (
                      <g>
                        {liveOverlay.evaluation.primitives.map((prim, idx) => (
                          <path
                            key={`matched-p-${idx}`}
                            d={prim.svgPath}
                            fill="none"
                            stroke="#10B981"
                            strokeWidth={2.3 / zoom}
                            strokeDasharray={`${6 / zoom} ${3 / zoom}`}
                            strokeLinecap="round"
                          />
                        ))}
                      </g>
                    )}

                  {/* Max Deviation Highlight */}
                  {liveOverlay &&
                    liveOverlay.metrics &&
                    showMaxDeviation &&
                    liveOverlay.metrics.maxDeviationMm > 1e-3 && (
                      <g>
                        <line
                          x1={liveOverlay.metrics.maxDeviationPair.onSpline.x}
                          y1={-liveOverlay.metrics.maxDeviationPair.onSpline.y}
                          x2={liveOverlay.metrics.maxDeviationPair.onCandidate.x}
                          y2={-liveOverlay.metrics.maxDeviationPair.onCandidate.y}
                          stroke="#EF4444"
                          strokeWidth={2.5}
                          vectorEffect="non-scaling-stroke"
                        />
                        <circle
                          cx={liveOverlay.metrics.maxDeviationPair.onSpline.x}
                          cy={-liveOverlay.metrics.maxDeviationPair.onSpline.y}
                          r={4.5 / zoom}
                          fill="#EF4444"
                        />
                      </g>
                    )}

                  {/* Draw Mode Next-Point Preview & Ctrl Grid-Node Magnet Reticle */}
                  {(toolMode === 'draw' ||
                    (toolMode === 'select' && isDraggingCanvas && ctrlPressed)) &&
                    !placingUnderlayPivot &&
                    cursorWorld &&
                    (() => {
                      const previewTarget = ctrlPressed
                        ? snapPointToGridNode(cursorWorld, gridConfig.minorStepMm)
                        : snapWorldPoint(
                            cursorWorld,
                            nodes.length === 0
                              ? snapBoundaries
                              : snapBoundaries || snapIntermediate
                          );
                      return (
                        <g style={{ pointerEvents: 'none' }}>
                          {toolMode === 'draw' && !isDraggingCanvas && nodes.length >= 1 && (
                            <line
                              x1={nodes[nodes.length - 1].anchor.x}
                              y1={-nodes[nodes.length - 1].anchor.y}
                              x2={previewTarget.x}
                              y2={-previewTarget.y}
                              stroke={ctrlPressed ? '#FBBF24' : '#F59E0B'}
                              strokeOpacity={ctrlPressed ? 0.75 : 0.5}
                              strokeDasharray={`${4 / zoom} ${4 / zoom}`}
                              strokeWidth={1.3 / zoom}
                            />
                          )}
                          {ctrlPressed && (
                            <g
                              transform={`translate(${previewTarget.x}, ${-previewTarget.y})`}
                            >
                              {!isDraggingCanvas && (
                                <line
                                  x1={cursorWorld.x - previewTarget.x}
                                  y1={-(cursorWorld.y - previewTarget.y)}
                                  x2={0}
                                  y2={0}
                                  stroke="#FBBF24"
                                  strokeOpacity={0.45}
                                  strokeDasharray={`${2.5 / zoom} ${2.5 / zoom}`}
                                  strokeWidth={1 / zoom}
                                />
                              )}
                              <rect
                                x={-7 / zoom}
                                y={-7 / zoom}
                                width={14 / zoom}
                                height={14 / zoom}
                                fill="#FBBF24"
                                fillOpacity={0.14}
                                stroke="#FBBF24"
                                strokeWidth={1.5 / zoom}
                              />
                              <line
                                x1={-10 / zoom}
                                y1={0}
                                x2={10 / zoom}
                                y2={0}
                                stroke="#FBBF24"
                                strokeWidth={1.1 / zoom}
                              />
                              <line
                                x1={0}
                                y1={-10 / zoom}
                                x2={0}
                                y2={10 / zoom}
                                stroke="#FBBF24"
                                strokeWidth={1.1 / zoom}
                              />
                              <circle r={2.2 / zoom} fill="#FBBF24" />
                            </g>
                          )}
                        </g>
                      );
                    })()}

                  {/* Lengths & Distances Annotations */}
                  {showLengths && nodes.length >= 2 && (
                    <g>
                      {nodes.slice(0, -1).map((n, idx) => {
                        const cp = getSegmentControlPoints(nodes, idx);
                        if (!cp) return null;
                        const segLen = getSplineSegmentLength(
                          cp[0],
                          cp[1],
                          cp[2],
                          cp[3],
                          32
                        );
                        const mx = (n.anchor.x + nodes[idx + 1].anchor.x) / 2;
                        const my = -(n.anchor.y + nodes[idx + 1].anchor.y) / 2;
                        return (
                          <text
                            key={`len-${n.id}`}
                            x={mx + (6 * Math.max(1, textScale)) / zoom}
                            y={my}
                            fill={isDarkCanvas ? '#FDE68A' : '#92400E'}
                            fontSize={scaleCanvasFontPx(10, canvasFontScale) / zoom}
                            fontFamily="var(--font-mono), monospace"
                          >
                            {unitMode === 'parts'
                              ? `${roundDisplay(segLen / partMm)}п`
                              : `${roundDisplay(segLen, 1)}мм`}
                          </text>
                        );
                      })}
                    </g>
                  )}

                  {/* Tangents, Handles & Anchor Points */}
                  {showOriginalCurve &&
                    nodes.map((node, idx) => {
                      const isStart = idx === 0;
                      const isEnd = idx === nodes.length - 1;
                      const isSel = selectedNodeIdx === idx;
                      const rAnchor = (isSel ? 5.5 : 4.5) / zoom;
                      const rHandle = 3.5 / zoom;

                      return (
                        <g key={node.id}>
                          {showTangents && node.handleIn && (
                            <>
                              <line
                                x1={node.anchor.x}
                                y1={-node.anchor.y}
                                x2={node.handleIn.x}
                                y2={-node.handleIn.y}
                                stroke="#94A3B8"
                                strokeWidth={1}
                                vectorEffect="non-scaling-stroke"
                              />
                              <circle
                                cx={node.handleIn.x}
                                cy={-node.handleIn.y}
                                r={rHandle}
                                fill="#38BDF8"
                                stroke="#0A0A0A"
                                strokeWidth={1 / zoom}
                                className="cursor-pointer"
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  if (placingUnderlayPivot) return;
                                  setSelectedNodeIdx(idx);
                                  setSelectedSegIdx(null);
                                  setPivotSelected(false);
                                  setIsDraggingCanvas(true);
                                  dragRef.current = {
                                    kind: 'handle',
                                    nodeIndex: idx,
                                    side: 'in',
                                    baseNodes: nodes,
                                  };
                                }}
                              />
                            </>
                          )}
                          {showTangents && node.handleOut && (
                            <>
                              <line
                                x1={node.anchor.x}
                                y1={-node.anchor.y}
                                x2={node.handleOut.x}
                                y2={-node.handleOut.y}
                                stroke="#94A3B8"
                                strokeWidth={1}
                                vectorEffect="non-scaling-stroke"
                              />
                              <circle
                                cx={node.handleOut.x}
                                cy={-node.handleOut.y}
                                r={rHandle}
                                fill="#A78BFA"
                                stroke="#0A0A0A"
                                strokeWidth={1 / zoom}
                                className="cursor-pointer"
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  if (placingUnderlayPivot) return;
                                  setSelectedNodeIdx(idx);
                                  setSelectedSegIdx(null);
                                  setPivotSelected(false);
                                  setIsDraggingCanvas(true);
                                  dragRef.current = {
                                    kind: 'handle',
                                    nodeIndex: idx,
                                    side: 'out',
                                    baseNodes: nodes,
                                  };
                                }}
                              />
                            </>
                          )}
                          <g
                            className={
                              placingUnderlayPivot || toolMode === 'pan'
                                ? 'pointer-events-none'
                                : 'cursor-pointer'
                            }
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              if (placingUnderlayPivot || toolMode === 'pan') return;
                              setSelectedNodeIdx(idx);
                              setSelectedSegIdx(null);
                              setWholeCurveSelected(false);
                              setPivotSelected(false);
                              setIsDraggingCanvas(true);
                              dragRef.current = {
                                kind: 'anchor',
                                nodeIndex: idx,
                                baseNodes: nodes,
                              };
                            }}
                          >
                            <circle
                              cx={node.anchor.x}
                              cy={-node.anchor.y}
                              r={10.5 / zoom}
                              fill="transparent"
                            />
                            {isSel && (
                              <rect
                                x={node.anchor.x - rAnchor - 2.5 / zoom}
                                y={-node.anchor.y - rAnchor - 2.5 / zoom}
                                width={(rAnchor + 2.5 / zoom) * 2}
                                height={(rAnchor + 2.5 / zoom) * 2}
                                fill="none"
                                stroke="#FBBF24"
                                strokeWidth={1.7 / zoom}
                              />
                            )}
                            <rect
                              x={node.anchor.x - rAnchor}
                              y={-node.anchor.y - rAnchor}
                              width={rAnchor * 2}
                              height={rAnchor * 2}
                              fill={
                                isStart
                                  ? '#10B981'
                                  : isEnd
                                    ? '#F43F5E'
                                    : isSel
                                      ? '#FBBF24'
                                      : '#F8FAFC'
                              }
                              stroke="#0A0A0A"
                              strokeWidth={1.3 / zoom}
                            />
                          </g>
                          {showPointOrder && (() => {
                            const badgeText = isStart
                              ? `${idx + 1} · Старт`
                              : isEnd
                                ? `${idx + 1} · Финиш`
                                : `${idx + 1}`;
                            const badgeH = 16 * textScale;
                            const badgeW =
                              isStart || isEnd
                                ? Math.max(
                                    60 * textScale,
                                    badgeText.length * 6.4 * textScale +
                                      10 * textScale
                                  )
                                : Math.max(
                                    20 * textScale,
                                    badgeText.length * 7 * textScale +
                                      10 * textScale
                                  );
                            const bgFill = isStart
                              ? '#065F46'
                              : isEnd
                                ? '#9F1239'
                                : isSel
                                  ? '#92400E'
                                  : isDarkCanvas
                                    ? '#1E293B'
                                    : '#F8FAFC';
                            const strokeCol = isStart
                              ? '#34D399'
                              : isEnd
                                ? '#FB7185'
                                : isSel
                                  ? '#FBBF24'
                                  : '#64748B';
                            const textCol = isStart
                              ? '#D1FAE5'
                              : isEnd
                                ? '#FFE4E6'
                                : isSel
                                  ? '#FEF3C7'
                                  : isDarkCanvas
                                    ? '#F1F5F9'
                                    : '#0F172A';
                            return (
                              <g
                                transform={`translate(${node.anchor.x}, ${-node.anchor.y}) scale(${1 / zoom})`}
                                style={{ pointerEvents: 'none' }}
                              >
                                <rect
                                  x={8}
                                  y={-6 - badgeH}
                                  width={badgeW}
                                  height={badgeH}
                                  rx={3 * textScale}
                                  fill={bgFill}
                                  fillOpacity={0.92}
                                  stroke={strokeCol}
                                  strokeWidth={1}
                                />
                                <text
                                  x={8 + badgeW / 2}
                                  y={-6 - badgeH * 0.28}
                                  textAnchor="middle"
                                  fill={textCol}
                                  fontSize={scaleCanvasFontPx(10, canvasFontScale)}
                                  fontWeight={600}
                                  fontFamily="var(--font-mono), monospace"
                                >
                                  {badgeText}
                                </text>
                              </g>
                            );
                          })()}
                        </g>
                      );
                    })}

                  {/* Underlay Single Reference (Pivot) Point Marker */}
                  {primitiveUnderlay &&
                    primitiveUnderlay.visible &&
                    primitiveUnderlay.pivotPoint && (
                      <g>
                        {(pivotSelected || toolMode === 'underlay') && (
                          <line
                            x1={primitiveUnderlay.pivotPoint.x}
                            y1={-primitiveUnderlay.pivotPoint.y}
                            x2={primitiveUnderlay.xMm}
                            y2={-primitiveUnderlay.yMm}
                            stroke={primitiveUnderlay.pivotLocked ? '#94A3B8' : '#06B6D4'}
                            strokeOpacity={0.55}
                            strokeDasharray={`${4 / zoom} ${4 / zoom}`}
                            strokeWidth={1 / zoom}
                            style={{ pointerEvents: 'none' }}
                          />
                        )}
                        <g
                          transform={`translate(${primitiveUnderlay.pivotPoint.x}, ${-primitiveUnderlay.pivotPoint.y})`}
                          className={
                            placingUnderlayPivot ||
                            toolMode === 'pan' ||
                            primitiveUnderlay.pivotLocked
                              ? 'pointer-events-none'
                              : 'cursor-move'
                          }
                          onPointerDown={(e) => {
                            if (
                              placingUnderlayPivot ||
                              toolMode === 'pan' ||
                              primitiveUnderlay.pivotLocked
                            ) {
                              return;
                            }
                            e.stopPropagation();
                            setPivotSelected(true);
                            setSelectedNodeIdx(null);
                            setSelectedSegIdx(null);
                            setWholeCurveSelected(false);
                            setIsDraggingCanvas(true);
                            dragRef.current = {
                              kind: 'underlay-pivot',
                              startWorld: screenToWorld(e.clientX, e.clientY),
                              origPivot: { ...primitiveUnderlay.pivotPoint! },
                            };
                          }}
                        >
                          <circle r={12 / zoom} fill="transparent" />
                          {pivotSelected && !primitiveUnderlay.pivotLocked && (
                            <circle
                              r={9.5 / zoom}
                              fill="none"
                              stroke="#FBBF24"
                              strokeWidth={1.8 / zoom}
                            />
                          )}
                          {primitiveUnderlay.pivotLocked && (
                            <rect
                              x={-8.5 / zoom}
                              y={-8.5 / zoom}
                              width={17 / zoom}
                              height={17 / zoom}
                              fill="none"
                              stroke="#94A3B8"
                              strokeWidth={1.3 / zoom}
                              strokeDasharray={`${2.5 / zoom} ${2 / zoom}`}
                            />
                          )}
                          <circle
                            r={6 / zoom}
                            fill={
                              primitiveUnderlay.pivotLocked
                                ? '#64748B'
                                : pivotSelected
                                  ? '#FBBF24'
                                  : '#06B6D4'
                            }
                            fillOpacity={0.22}
                            stroke={
                              primitiveUnderlay.pivotLocked
                                ? '#94A3B8'
                                : pivotSelected
                                  ? '#FBBF24'
                                  : '#06B6D4'
                            }
                            strokeWidth={1.6 / zoom}
                          />
                          <line
                            x1={-10 / zoom}
                            y1={0}
                            x2={10 / zoom}
                            y2={0}
                            stroke={
                              primitiveUnderlay.pivotLocked
                                ? '#94A3B8'
                                : pivotSelected
                                  ? '#FBBF24'
                                  : '#06B6D4'
                            }
                            strokeWidth={1.4 / zoom}
                          />
                          <line
                            x1={0}
                            y1={-10 / zoom}
                            x2={0}
                            y2={10 / zoom}
                            stroke={
                              primitiveUnderlay.pivotLocked
                                ? '#94A3B8'
                                : pivotSelected
                                  ? '#FBBF24'
                                  : '#06B6D4'
                            }
                            strokeWidth={1.4 / zoom}
                          />
                          <circle
                            r={2 / zoom}
                            fill={
                              primitiveUnderlay.pivotLocked
                                ? '#94A3B8'
                                : pivotSelected
                                  ? '#FBBF24'
                                  : '#06B6D4'
                            }
                          />
                          {ctrlPressed && pivotSelected && (
                            <rect
                              x={-7.5 / zoom}
                              y={-7.5 / zoom}
                              width={15 / zoom}
                              height={15 / zoom}
                              fill="none"
                              stroke="#38BDF8"
                              strokeWidth={1.4 / zoom}
                              strokeDasharray={`${3 / zoom} ${2 / zoom}`}
                              style={{ pointerEvents: 'none' }}
                            />
                          )}
                          <text
                            x={(10 * Math.max(1, textScale)) / zoom}
                            y={(-9 * Math.max(1, textScale)) / zoom}
                            fill={
                              primitiveUnderlay.pivotLocked
                                ? '#CBD5E1'
                                : pivotSelected
                                  ? '#FDE68A'
                                  : '#67E8F9'
                            }
                            fontSize={scaleCanvasFontPx(10.5, canvasFontScale) / zoom}
                            fontFamily="var(--font-mono), monospace"
                            style={{ pointerEvents: 'none' }}
                          >
                            {primitiveUnderlay.pivotLocked ? 'Опора (закр.)' : 'Опора'}
                          </text>
                        </g>
                      </g>
                    )}

                  {/* Live Pivot Placement Preview (with Ctrl grid-node magnet) */}
                  {placingUnderlayPivot && cursorWorld && (() => {
                    const previewPt = ctrlPressed
                      ? snapPointToGridNode(cursorWorld, gridConfig.minorStepMm)
                      : cursorWorld;
                    return (
                      <g
                        transform={`translate(${previewPt.x}, ${-previewPt.y})`}
                        style={{ pointerEvents: 'none' }}
                      >
                        {ctrlPressed && (
                          <rect
                            x={-8 / zoom}
                            y={-8 / zoom}
                            width={16 / zoom}
                            height={16 / zoom}
                            fill="#FBBF24"
                            fillOpacity={0.14}
                            stroke="#FBBF24"
                            strokeWidth={1.5 / zoom}
                          />
                        )}
                        <circle
                          r={5.5 / zoom}
                          fill="none"
                          stroke={ctrlPressed ? '#FBBF24' : '#06B6D4'}
                          strokeOpacity={0.85}
                          strokeWidth={1.4 / zoom}
                          strokeDasharray={`${3 / zoom} ${2 / zoom}`}
                        />
                        <line
                          x1={-9 / zoom}
                          y1={0}
                          x2={9 / zoom}
                          y2={0}
                          stroke={ctrlPressed ? '#FBBF24' : '#06B6D4'}
                          strokeWidth={1.2 / zoom}
                        />
                        <line
                          x1={0}
                          y1={-9 / zoom}
                          x2={0}
                          y2={9 / zoom}
                          stroke={ctrlPressed ? '#FBBF24' : '#06B6D4'}
                          strokeWidth={1.2 / zoom}
                        />
                        <circle
                          r={2 / zoom}
                          fill={ctrlPressed ? '#FBBF24' : '#06B6D4'}
                        />
                      </g>
                    );
                  })()}
                </g>
              </svg>

              {/* Axis & Grid Legend */}
              <div className="absolute top-3 left-3 z-10 flex flex-col gap-1.5 pointer-events-none">
                <div
                  style={{
                    fontSize: `${Math.round(scaleCanvasFontPx(11, canvasFontScale))}px`,
                  }}
                  className={`px-2.5 py-1 rounded font-mono tabular-nums ${
                    isDarkCanvas
                      ? 'bg-neutral-900/90 text-neutral-300 border border-neutral-800'
                      : 'bg-white/90 text-slate-700 border border-slate-200'
                  }`}
                >
                  Ось X = 0 · Сетка: {gridConfig.minorStepDisplay} / осн. {gridConfig.majorStepDisplay}
                </div>
              </div>

              {/* Canvas Grid Settings ("Настройки") Button & Popover */}
              <div
                ref={canvasSettingsRef}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute top-3 right-3 z-20 flex flex-col items-end"
              >
                <button
                  type="button"
                  onClick={() => setCanvasSettingsOpen((prev) => !prev)}
                  className={`px-3 py-1.5 rounded-md border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                    canvasSettingsOpen
                      ? 'bg-amber-500 text-neutral-950 border-amber-500 font-semibold'
                      : isDarkCanvas
                        ? 'bg-neutral-900/95 border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                        : 'bg-white/95 border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>Настройки</span>
                </button>

                {canvasSettingsOpen && (
                  <div
                    className={`mt-2 w-[320px] sm:w-[350px] rounded-lg border p-3.5 shadow-xl space-y-3.5 text-xs ${
                      isDarkCanvas
                        ? 'bg-neutral-900/95 border-neutral-700 text-neutral-200'
                        : 'bg-white/95 border-slate-200 text-slate-800'
                    }`}
                  >
                    <div
                      className={`flex items-center justify-between border-b pb-2 ${
                        isDarkCanvas ? 'border-neutral-800' : 'border-slate-200'
                      }`}
                    >
                      <span className="font-semibold flex items-center gap-1.5">
                        <Grid3x3 className="w-3.5 h-3.5 text-amber-500" />
                        <span>Настройки сетки чертежа</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setCanvasSettingsOpen(false)}
                        aria-label="Закрыть настройки"
                        className="p-1 rounded hover:bg-neutral-500/20 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Grid Units */}
                    <div className="flex items-center justify-between gap-2">
                      <span className={isDarkCanvas ? 'text-neutral-400' : 'text-slate-600'}>
                        Единицы сетки
                      </span>
                      <div
                        className={`flex p-0.5 rounded-md ${
                          isDarkCanvas ? 'bg-neutral-800' : 'bg-slate-100'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleGridUnitChange('parts')}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                            unitMode === 'parts'
                              ? isDarkCanvas
                                ? 'bg-neutral-700 text-neutral-50'
                                : 'bg-white text-slate-900 shadow-xs'
                              : isDarkCanvas
                                ? 'text-neutral-400 hover:text-neutral-200'
                                : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Парты
                        </button>
                        <button
                          type="button"
                          onClick={() => handleGridUnitChange('mm')}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                            unitMode === 'mm'
                              ? isDarkCanvas
                                ? 'bg-neutral-700 text-neutral-50'
                                : 'bg-white text-slate-900 shadow-xs'
                              : isDarkCanvas
                                ? 'text-neutral-400 hover:text-neutral-200'
                                : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          мм
                        </button>
                      </div>
                    </div>

                    {/* Rulers Toggle ("Линейки") */}
                    <div className="flex items-center justify-between gap-2">
                      <span className={isDarkCanvas ? 'text-neutral-400' : 'text-slate-600'}>
                        Линейки
                      </span>
                      <div
                        className={`flex p-0.5 rounded-md ${
                          isDarkCanvas ? 'bg-neutral-800' : 'bg-slate-100'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setShowRulers(true)}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                            showRulers
                              ? isDarkCanvas
                                ? 'bg-neutral-700 text-neutral-50'
                                : 'bg-white text-slate-900 shadow-xs'
                              : isDarkCanvas
                                ? 'text-neutral-400 hover:text-neutral-200'
                                : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Показать
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowRulers(false)}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                            !showRulers
                              ? isDarkCanvas
                                ? 'bg-neutral-700 text-neutral-50'
                                : 'bg-white text-slate-900 shadow-xs'
                              : isDarkCanvas
                                ? 'text-neutral-400 hover:text-neutral-200'
                                : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Скрыть
                        </button>
                      </div>
                    </div>

                    {/* Chessboard Background Pattern Toggle */}
                    <div className="flex items-center justify-between gap-2">
                      <span className={isDarkCanvas ? 'text-neutral-400' : 'text-slate-600'}>
                        Шахматный фон
                        {showChessboard && (
                          <span className="ml-1.5 font-mono text-[10px] opacity-75">
                            ({chessboardConfig.unitLabel})
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        aria-pressed={showChessboard}
                        onClick={() => setShowChessboard((prev) => !prev)}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
                          showChessboard
                            ? isDarkCanvas
                              ? 'bg-neutral-100 text-neutral-950 border-neutral-100 font-semibold'
                              : 'bg-slate-900 text-white border-slate-900 font-semibold'
                            : isDarkCanvas
                              ? 'bg-neutral-800 text-neutral-300 border-neutral-700 hover:border-neutral-500'
                              : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        chessboard
                      </button>
                    </div>

                    {/* Step & Presets */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className={isDarkCanvas ? 'text-neutral-400' : 'text-slate-600'}>
                          Шаг сетки
                        </span>
                        <button
                          type="button"
                          onClick={() => setGridStepMode('auto')}
                          className={`px-2 py-0.5 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
                            gridStepMode === 'auto'
                              ? 'bg-amber-500 text-neutral-950 border-amber-500 font-semibold'
                              : isDarkCanvas
                                ? 'bg-neutral-800 text-neutral-300 border-neutral-700 hover:border-neutral-500'
                                : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          Авто (LOD)
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        {(unitMode === 'parts'
                          ? [
                              { label: '0.5 п.', value: 0.5 },
                              { label: '1 п.', value: 1 },
                              { label: '2 п.', value: 2 },
                              { label: '6 п.', value: 6 },
                              { label: `${moduleParts} п. (1 м.)`, value: moduleParts },
                            ]
                          : [
                              { label: '1 мм', value: 1 },
                              { label: '10 мм', value: 10 },
                              { label: '1 дм', value: 100 },
                              { label: '1 м', value: 1000 },
                            ]
                        ).map((preset) => {
                          const isActive =
                            gridStepMode === 'manual' &&
                            Math.abs(gridCustomStep - preset.value) < 1e-5;
                          return (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => {
                                setGridStepMode('manual');
                                setGridCustomStep(preset.value);
                              }}
                              className={`px-2 py-1 text-[11px] font-mono tabular-nums rounded border transition-colors cursor-pointer ${
                                isActive
                                  ? 'bg-amber-100 text-amber-900 border-amber-300 font-semibold'
                                  : isDarkCanvas
                                    ? 'bg-neutral-800 text-neutral-300 border-neutral-700 hover:border-neutral-500'
                                    : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                              }`}
                            >
                              {preset.label}
                            </button>
                          );
                        })}

                        <div
                          className={`flex items-center border rounded focus-within:border-amber-500 ${
                            isDarkCanvas
                              ? 'bg-neutral-800 border-neutral-700'
                              : 'bg-slate-50 border-slate-200'
                          }`}
                        >
                          <BlurCommitNumberInput
                            min={0.05}
                            step={unitMode === 'mm' ? 1 : 0.25}
                            fallback={unitMode === 'mm' ? 10 : 1}
                            value={gridCustomStep}
                            onCommit={(v) => {
                              setGridStepMode('manual');
                              setGridCustomStep(v);
                            }}
                            className="w-14 px-1.5 py-0.5 text-[11px] font-mono tabular-nums bg-transparent focus:outline-none"
                          />
                          <span
                            className={`pr-1.5 text-[10px] ${
                              isDarkCanvas ? 'text-neutral-400' : 'text-slate-400'
                            }`}
                          >
                            {unitMode === 'mm' ? 'мм' : 'п.'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Coordinate Grid Brightness */}
                    <div
                      className={`space-y-1.5 pt-2 border-t ${
                        isDarkCanvas ? 'border-neutral-800' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className={isDarkCanvas ? 'text-neutral-400' : 'text-slate-600'}>
                          Яркость координатной сетки
                        </span>
                        <span className="font-mono tabular-nums text-[11px] font-semibold">
                          {gridBrightness}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={200}
                        step={5}
                        value={gridBrightness}
                        onChange={(e) => setGridBrightness(Number(e.target.value))}
                        aria-label="Яркость координатной сетки"
                        className="w-full accent-amber-500 cursor-pointer"
                      />
                      <div className="grid grid-cols-4 gap-1">
                        {[
                          { label: 'Скрыть', value: 0 },
                          { label: 'Тихая', value: 45 },
                          { label: 'Норма', value: 100 },
                          { label: 'Яркая', value: 165 },
                        ].map((preset) => (
                          <button
                            key={preset.value}
                            type="button"
                            onClick={() => setGridBrightness(preset.value)}
                            className={`py-1 text-[11px] rounded border transition-colors cursor-pointer ${
                              gridBrightness === preset.value
                                ? 'bg-amber-500 text-neutral-950 border-amber-500 font-semibold'
                                : isDarkCanvas
                                  ? 'bg-neutral-800 text-neutral-300 border-neutral-700 hover:border-neutral-500'
                                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Canvas Typography / Label Size */}
                    <div
                      className={`space-y-1.5 pt-2 border-t ${
                        isDarkCanvas ? 'border-neutral-800' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className={isDarkCanvas ? 'text-neutral-400' : 'text-slate-600'}>
                          Размер цифр и букв
                        </span>
                        <span className="font-mono tabular-nums text-[11px] font-semibold">
                          {canvasFontScale}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={MIN_CANVAS_FONT_SCALE}
                        max={MAX_CANVAS_FONT_SCALE}
                        step={5}
                        value={canvasFontScale}
                        onChange={(e) => setCanvasFontScale(Number(e.target.value))}
                        aria-label="Размер цифр и букв"
                        className="w-full accent-amber-500 cursor-pointer"
                      />
                      <div className="grid grid-cols-4 gap-1">
                        {CANVAS_FONT_SCALE_PRESETS.map((preset) => (
                          <button
                            key={preset.value}
                            type="button"
                            onClick={() => setCanvasFontScale(preset.value)}
                            className={`py-1 text-[11px] rounded border transition-colors cursor-pointer ${
                              canvasFontScale === preset.value
                                ? 'bg-amber-500 text-neutral-950 border-amber-500 font-semibold'
                                : isDarkCanvas
                                  ? 'bg-neutral-800 text-neutral-300 border-neutral-700 hover:border-neutral-500'
                                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* LOD Level Summary */}
                    <div
                      className={`pt-2 border-t text-[11px] font-mono tabular-nums ${
                        isDarkCanvas
                          ? 'border-neutral-800 text-neutral-400'
                          : 'border-slate-200 text-slate-600'
                      }`}
                    >
                      <span>
                        Уровень: <strong>{gridConfig.minorTierLabel}</strong> (
                        {gridConfig.minorStepDisplay}) →{' '}
                        <strong>{gridConfig.majorTierLabel}</strong> (
                        {gridConfig.majorStepDisplay})
                      </span>
                      {gridConfig.isAutoCoarsened && (
                        <div className="text-amber-500 font-sans font-medium mt-0.5">
                          · укрупнено при отдалении
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Underlay Pivot Placement Banner */}
              {placingUnderlayPivot && (
                <div className="pointer-events-none absolute top-12 left-1/2 -translate-x-1/2 z-10 px-3 py-1.5 rounded-md bg-amber-600/95 text-white text-xs font-medium shadow-md whitespace-nowrap flex items-center gap-2">
                  <span>
                    Кликните по полю чертежа, чтобы задать опорную точку · Ctrl — магнит к узлам сетки (Esc — отмена)
                  </span>
                  {ctrlPressed && (
                    <span className="px-1.5 py-0.5 rounded bg-neutral-950/75 text-amber-300 font-mono text-[10px]">
                      МАГНИТ ВКЛ
                    </span>
                  )}
                </div>
              )}

              {/* Empty Canvas Hint */}
              {nodes.length === 0 && !emptyHintDismissed && !placingUnderlayPivot && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
                  <div className="pointer-events-auto max-w-sm bg-neutral-900/90 text-neutral-100 border border-neutral-700 rounded-lg p-5 text-center space-y-3 shadow-lg">
                    <div className="space-y-1.5">
                      <p className="text-sm font-semibold">
                        Кликните по холсту, чтобы задать начальную и узловые точки
                      </p>
                      <p className="text-xs text-neutral-300 leading-relaxed">
                        Или загрузите чертёж-подложку (можно вставить картинку через Ctrl+V), либо выберите тестовый профиль на верхней панели.
                      </p>
                    </div>
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => setEmptyHintDismissed(true)}
                      className="px-4 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-md cursor-pointer transition-colors"
                    >
                      Ок
                    </button>
                  </div>
                </div>
              )}

              {/* Undo / Redo Controls on Drawing Canvas */}
              <div
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className={`absolute bottom-4 left-4 z-10 flex items-center gap-1 p-1 rounded-md border ${
                  isDarkCanvas
                    ? 'bg-neutral-900/95 border-neutral-800 text-neutral-200'
                    : 'bg-white/95 border-slate-200 text-slate-700'
                }`}
              >
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={splinePast.length === 0}
                  title="Шаг назад (Ctrl+Z)"
                  aria-label="Шаг назад"
                  className={`px-2.5 py-1.5 text-xs font-medium rounded flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                    isDarkCanvas
                      ? 'hover:bg-neutral-800 disabled:hover:bg-transparent'
                      : 'hover:bg-slate-100 disabled:hover:bg-transparent'
                  }`}
                >
                  <Undo2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Шаг назад</span>
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={splineFuture.length === 0}
                  title="Шаг вперед (Ctrl+Y / Ctrl+Shift+Z)"
                  aria-label="Шаг вперед"
                  className={`px-2.5 py-1.5 text-xs font-medium rounded flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                    isDarkCanvas
                      ? 'hover:bg-neutral-800 disabled:hover:bg-transparent'
                      : 'hover:bg-slate-100 disabled:hover:bg-transparent'
                  }`}
                >
                  <Redo2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Шаг вперед</span>
                </button>
              </div>

              {/* Zoom / Fit / Fullscreen Controls */}
              <div
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className={`absolute bottom-4 right-4 z-10 flex items-center gap-1 p-1 rounded-md border ${
                  isDarkCanvas
                    ? 'bg-neutral-900/95 border-neutral-800 text-neutral-200'
                    : 'bg-white/95 border-slate-200 text-slate-700'
                }`}
              >
                <button
                  type="button"
                  title="Увеличить"
                  onClick={() => zoomAtViewportCenter(1.25)}
                  className="p-2 hover:bg-slate-500/15 rounded cursor-pointer"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Уменьшить"
                  onClick={() => zoomAtViewportCenter(1 / 1.25)}
                  className="p-2 hover:bg-slate-500/15 rounded cursor-pointer"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => fitCurveToCanvas(nodes)}
                  title="Вписать в экран"
                  className="px-2.5 py-1.5 text-xs font-medium hover:bg-slate-500/15 rounded flex items-center gap-1.5 cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Вписать в экран</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsCanvasFullscreen((prev) => !prev)}
                  title={
                    isCanvasFullscreen
                      ? 'Выйти из полноэкранного режима (Esc)'
                      : 'Чертёж на весь экран'
                  }
                  className="p-2 hover:bg-slate-500/15 rounded cursor-pointer"
                >
                  {isCanvasFullscreen ? (
                    <Shrink className="w-4 h-4" />
                  ) : (
                    <Expand className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* RIGHT PANEL: Parameters, Analysis Results & Geometry Inspector, Methods Catalog */}
        <aside className="w-full lg:w-[370px] xl:w-[400px] shrink-0 bg-white dark:bg-neutral-900 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-neutral-800 flex flex-col min-h-0">
          {/* Right Panel Tab Selector */}
          <div className="shrink-0 p-2 border-b border-slate-200 dark:border-neutral-800 grid grid-cols-3 gap-1 bg-slate-50 dark:bg-neutral-950/60">
            {(
              [
                { id: 'params', label: 'Параметры' },
                {
                  id: 'results',
                  label: primitiveReport
                    ? `Результаты (${primitiveReport.results.length})`
                    : 'Результаты',
                },
                { id: 'methods', label: `Методы (${allMethods.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setRightTab(t.id)}
                className={`py-1.5 px-2 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  rightTab === t.id
                    ? 'bg-white dark:bg-neutral-800 text-slate-900 dark:text-neutral-50 shadow-xs'
                    : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
            {/* TAB 1: PARAMS & BOUNDARY CONDITIONS */}
            {rightTab === 'params' && (
              <>
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-neutral-100">
                      Граничные точки (фиксированы при анализе)
                    </h3>
                    <Magnet className="w-3.5 h-3.5 text-slate-400" />
                  </div>
                  {nodes.length < 2 ? (
                    <p className="text-xs text-slate-500 dark:text-neutral-400">
                      Добавьте минимум 2 точки на холст для задания начала и конца кривой.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {[0, nodes.length - 1].map((idx) => {
                        const isStart = idx === 0;
                        const pt = nodes[idx].anchor;
                        const divisor = unitMode === 'parts' ? partMm : 1;
                        return (
                          <div
                            key={`boundary-${idx}`}
                            className="p-2.5 rounded-md border border-slate-200 dark:border-neutral-800 bg-slate-50/70 dark:bg-neutral-800/40 space-y-1.5"
                          >
                            <div className="flex items-center justify-between text-xs font-medium">
                              <span
                                className={
                                  isStart
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-rose-700 dark:text-rose-400'
                                }
                              >
                                {isStart ? 'Начальная точка (Старт)' : 'Конечная точка (Финиш)'}
                              </span>
                              <span className="font-mono text-[11px] text-slate-500">
                                {roundDisplay(pt.x / partMm)}п, {roundDisplay(pt.y / partMm)}п
                              </span>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <label className="space-y-0.5">
                                <span className="text-[11px] text-slate-500">
                                  X ({unitMode === 'parts' ? 'п.' : 'мм'})
                                </span>
                                <input
                                  type="number"
                                  step={unitMode === 'parts' ? 0.25 : 1}
                                  value={Number((pt.x / divisor).toFixed(3))}
                                  onChange={(e) => {
                                    const v = Number(e.target.value);
                                    if (!Number.isFinite(v)) return;
                                    commitSplineChange((prev) =>
                                      moveSplineNodeAnchor(prev, idx, {
                                        x: v * divisor,
                                        y: pt.y,
                                      })
                                    );
                                  }}
                                  className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 rounded"
                                />
                              </label>
                              <label className="space-y-0.5">
                                <span className="text-[11px] text-slate-500">
                                  Y ({unitMode === 'parts' ? 'п.' : 'мм'})
                                </span>
                                <input
                                  type="number"
                                  step={unitMode === 'parts' ? 0.25 : 1}
                                  value={Number((pt.y / divisor).toFixed(3))}
                                  onChange={(e) => {
                                    const v = Number(e.target.value);
                                    if (!Number.isFinite(v)) return;
                                    commitSplineChange((prev) =>
                                      moveSplineNodeAnchor(prev, idx, {
                                        x: pt.x,
                                        y: v * divisor,
                                      })
                                    );
                                  }}
                                  className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 rounded"
                                />
                              </label>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Ordered Spline Geometry Nodes List */}
                {nodes.length > 0 && (
                  <section className="space-y-2 pt-3 border-t border-slate-200 dark:border-neutral-800">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-neutral-100">
                        Порядок точек геометрии ({nodes.length})
                      </h3>
                      <button
                        type="button"
                        disabled={nodes.length < 2}
                        onClick={handleReverseSpline}
                        title="Инвертировать порядок точек сплайна (Старт ↔ Финиш)"
                        className="px-2 py-1 text-[11px] font-medium rounded bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 disabled:opacity-40 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <ArrowUpDown className="w-3 h-3" />
                        <span>Инвертировать</span>
                      </button>
                    </div>
                    <div className="space-y-1 max-h-48 overflow-y-auto pr-0.5">
                      {nodes.map((node, idx) => {
                        const isStart = idx === 0;
                        const isEnd = nodes.length > 1 && idx === nodes.length - 1;
                        const isSel = selectedNodeIdx === idx;
                        const divisor = unitMode === 'parts' ? partMm : 1;
                        const unitSuffix = unitMode === 'parts' ? 'п.' : 'мм';
                        const continuityLabel =
                          node.continuity === 'corner'
                            ? 'угл.'
                            : node.continuity === 'symmetric'
                              ? 'симм.'
                              : 'гладк.';
                        return (
                          <button
                            key={node.id}
                            type="button"
                            onClick={() => {
                              setSelectedNodeIdx(idx);
                              setSelectedSegIdx(null);
                              setWholeCurveSelected(false);
                              setPivotSelected(false);
                            }}
                            className={`w-full px-2 py-1.5 rounded border text-left flex items-center justify-between gap-2 text-[11px] cursor-pointer transition-colors ${
                              isSel
                                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-400 dark:border-amber-600'
                                : 'bg-slate-50/70 dark:bg-neutral-800/40 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1 rounded font-mono text-[10px] font-bold ${
                                  isStart
                                    ? 'bg-emerald-600 text-white'
                                    : isEnd
                                      ? 'bg-rose-600 text-white'
                                      : isSel
                                        ? 'bg-amber-500 text-neutral-950'
                                        : 'bg-slate-200 dark:bg-neutral-700 text-slate-800 dark:text-neutral-100'
                                }`}
                              >
                                {idx + 1}
                              </span>
                              <span className="font-medium truncate text-slate-800 dark:text-neutral-200">
                                {isStart ? 'Старт' : isEnd ? 'Финиш' : 'Узел'}
                              </span>
                              <span className="text-[10px] text-slate-400 dark:text-neutral-500">
                                {continuityLabel}
                              </span>
                            </div>
                            <span className="font-mono tabular-nums text-[10.5px] text-slate-600 dark:text-neutral-300 shrink-0">
                              ({roundDisplay(node.anchor.x / divisor, 2)},{' '}
                              {roundDisplay(node.anchor.y / divisor, 2)}) {unitSuffix}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Selected Node or Segment Details */}
                {selectedNode && selectedNodeIdx !== null && (
                  <section className="space-y-2 pt-3 border-t border-slate-200 dark:border-neutral-800">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-neutral-100">
                        Выделенный узел #{selectedNodeIdx + 1}
                      </h3>
                      <button
                        type="button"
                        onClick={() => {
                          commitSplineChange((prev) =>
                            removeSplineNodeAt(prev, selectedNodeIdx, 0)
                          );
                          setSelectedNodeIdx(null);
                          setSelectedSegIdx(null);
                        }}
                        className="px-2 py-0.5 text-[11px] font-medium rounded bg-slate-100 dark:bg-neutral-800 hover:bg-red-50 dark:hover:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Удалить</span>
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {(['x', 'y'] as const).map((axis) => {
                        const divisor = unitMode === 'parts' ? partMm : 1;
                        return (
                          <label key={axis} className="space-y-0.5">
                            <span className="text-[11px] text-slate-500">
                              {axis.toUpperCase()} ({unitMode === 'parts' ? 'п.' : 'мм'})
                            </span>
                            <input
                              type="number"
                              step={0.1}
                              value={Number((selectedNode.anchor[axis] / divisor).toFixed(3))}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                if (!Number.isFinite(val)) return;
                                commitSplineChange((prev) =>
                                  moveSplineNodeAnchor(prev, selectedNodeIdx, {
                                    ...selectedNode.anchor,
                                    [axis]: val * divisor,
                                  })
                                );
                              }}
                              className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                            />
                          </label>
                        );
                      })}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-neutral-400">
                      Режим сопряжения: {selectedNode.continuity}
                    </div>
                  </section>
                )}

                {selectedSegCp && selectedSegIdx !== null && (
                  <section className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-neutral-800">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-neutral-100">
                      Сегмент #{selectedSegIdx + 1}
                    </h3>
                    {(() => {
                      const lenMm = getSplineSegmentLength(
                        selectedSegCp[0],
                        selectedSegCp[1],
                        selectedSegCp[2],
                        selectedSegCp[3],
                        48
                      );
                      return (
                        <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-neutral-300 space-y-1">
                          <div>
                            Длина дуги: {roundDisplay(lenMm / partMm, 3)} п. ({roundDisplay(lenMm, 2)} мм)
                          </div>
                          <div>
                            Хорда: {roundDisplay(Math.hypot(selectedSegCp[3].x - selectedSegCp[0].x, selectedSegCp[3].y - selectedSegCp[0].y) / partMm, 3)} п.
                          </div>
                        </div>
                      );
                    })()}
                  </section>
                )}

                {/* Analyzer Precision & Criteria Weights */}
                <section className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-neutral-800">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-neutral-100 flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Настройки анализа и веса критериев</span>
                    </h3>
                    <button
                      type="button"
                      onClick={() => setWeights(DEFAULT_ANALYSIS_WEIGHTS)}
                      className="text-[11px] text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      Сброс весов
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-0.5">
                      <span className="text-[11px] text-slate-500">Точек дискретизации</span>
                      <input
                        type="number"
                        min={40}
                        max={300}
                        step={20}
                        value={sampleCount}
                        onChange={(e) =>
                          setSampleCount(Math.min(300, Math.max(40, Number(e.target.value) || 120)))
                        }
                        className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[11px] text-slate-500">Порог точности RMSE (п.)</span>
                      <input
                        type="number"
                        min={0.01}
                        max={0.5}
                        step={0.02}
                        value={exactTolParts}
                        onChange={(e) =>
                          setExactTolParts(Math.min(0.5, Math.max(0.01, Number(e.target.value) || 0.08)))
                        }
                        className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                      />
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    {(
                      [
                        { key: 'rmse', label: 'Вес RMSE (среднее отклонение)' },
                        { key: 'maxDeviation', label: 'Вес максимального отклонения' },
                        { key: 'areaDiff', label: 'Вес разности площадей' },
                        { key: 'tangent', label: 'Вес отклонения касательных' },
                      ] as const
                    ).map((wItem) => (
                      <label key={wItem.key} className="block space-y-0.5">
                        <div className="flex justify-between text-[11px] text-slate-600 dark:text-neutral-400">
                          <span>{wItem.label}</span>
                          <span className="font-mono tabular-nums">
                            {Math.round(weights[wItem.key] * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={Math.round(weights[wItem.key] * 100)}
                          onChange={(e) =>
                            setWeights((prev) => ({
                              ...prev,
                              [wItem.key]: Number(e.target.value) / 100,
                            }))
                          }
                          className="w-full accent-amber-600"
                        />
                      </label>
                    ))}
                  </div>
                </section>
              </>
            )}

            {/* TAB 2: ANALYSIS RESULTS, MANUAL ADJUSTMENT & GEOMETRY INSPECTOR */}
            {rightTab === 'results' && (
              <>
                {analysisError && (
                  <div className="p-2.5 rounded-md bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                    {analysisError}
                  </div>
                )}

                {!primitiveReport ? (
                  <div className="py-10 text-center space-y-3">
                    <Sparkles className="w-7 h-7 mx-auto text-slate-400" />
                    <div className="space-y-1">
                      <p className="text-xs font-semibold text-slate-800 dark:text-neutral-200">
                        Анализ ещё не запускался
                      </p>
                      <p className="text-xs text-slate-500 dark:text-neutral-400">
                        Постройте кривую на холсте и нажмите «Анализ», чтобы подобрать математический способ построения.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Honest Quality & Ambiguity Banner */}
                    <div
                      className={`p-2.5 rounded-md border text-xs space-y-1 ${
                        primitiveReport.qualityTier === 'exact'
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                          : primitiveReport.qualityTier === 'good'
                            ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200'
                            : 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-semibold">
                        {primitiveReport.qualityTier === 'exact' ||
                        primitiveReport.qualityTier === 'good' ? (
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                        )}
                        <span>
                          {primitiveReport.qualityTier === 'exact'
                            ? 'Высокая точность совпадения'
                            : primitiveReport.qualityTier === 'good'
                              ? 'Хорошее геометрическое соответствие'
                              : primitiveReport.qualityTier === 'approximate'
                                ? 'Приблизительное совпадение (не является точным распознаванием)'
                                : 'Ни один из доступных методов не дал достаточной точности'}
                        </span>
                      </div>
                      {primitiveReport.isNearTie && (
                        <p className="text-[11px] leading-snug">
                          Несколько методов дают практически одинаковую геометрию ({primitiveReport.nearTieMethodIds.length} близких варианта) — сравните их параметры и источники вручную.
                        </p>
                      )}
                    </div>

                    {/* Ranked Results List */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-neutral-100">
                          Рейтинг методов построения
                        </h3>
                        <button
                          type="button"
                          onClick={openQuickExportModal}
                          disabled={
                            !liveOverlay ||
                            !liveOverlay.evaluation.valid ||
                            nodes.length < 2
                          }
                          title="Экспортировать выделенный примитив в текущий проект (страница «Чертеж» → «Примитивы»)"
                          className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                          <span>Экспорт в проект</span>
                        </button>
                      </div>
                      {primitiveReport.results.map((entry) => {
                        const isSel = activeResultEntry?.method.id === entry.method.id;
                        return (
                          <button
                            key={entry.method.id}
                            type="button"
                            onClick={() => handleSelectAnalysisResult(entry)}
                            className={`w-full text-left p-2.5 rounded-md border transition-colors cursor-pointer space-y-1.5 ${
                              isSel
                                ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/30'
                                : 'border-slate-200 dark:border-neutral-800 hover:bg-slate-50 dark:hover:bg-neutral-800/60'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-900 dark:text-neutral-50 truncate">
                                  #{entry.rank}. {entry.method.name}
                                </div>
                                <div className="text-[11px] text-slate-600 dark:text-neutral-400 truncate">
                                  {entry.method.differentiatingFeature}
                                </div>
                              </div>
                              <span className="font-mono tabular-nums text-xs font-bold text-amber-700 dark:text-amber-300 shrink-0">
                                {entry.metrics.score.toFixed(1)}%
                              </span>
                            </div>
                            <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-neutral-400">
                              <span>
                                RMSE: {roundDisplay(entry.metrics.rmseParts, 3)}п ({roundDisplay(entry.metrics.rmseMm, 2)}мм)
                              </span>
                              <span>
                                Max: {roundDisplay(entry.metrics.maxDeviationParts, 3)}п
                              </span>
                              <span>
                                ΔS: {roundDisplay(entry.metrics.areaDiffParts2, 2)}п²
                              </span>
                              <span>
                                ΔКасат.: {roundDisplay(entry.metrics.tangentDeviationDeg, 1)}°
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {/* Selected Result: Manual Parameter Editing + Geometry Inspector */}
                    {liveOverlay && (
                      <>
                        <section className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-neutral-800">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-xs font-semibold text-slate-900 dark:text-neutral-100">
                              Ручная корректировка параметров
                            </h3>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={handleResetManualToAnalyzed}
                                className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-neutral-100 cursor-pointer"
                              >
                                К результату анализа
                              </button>
                              <button
                                type="button"
                                onClick={runAnalysis}
                                className="text-[11px] text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                              >
                                Повторить анализ
                              </button>
                            </div>
                          </div>

                          {liveOverlay.method.inputParams.length === 0 ? (
                            <p className="text-xs text-slate-500 dark:text-neutral-400">
                              Метод не имеет свободных параметров — полностью определяется граничными точками.
                            </p>
                          ) : (
                            <div className="space-y-2">
                              {liveOverlay.method.inputParams.map((p) => {
                                const val =
                                  liveOverlay.params[p.key] ?? p.defaultValue;
                                if (p.type === 'boolean') {
                                  return (
                                    <label
                                      key={p.key}
                                      className="flex items-center justify-between gap-2 text-xs cursor-pointer"
                                    >
                                      <span>{p.label}</span>
                                      <input
                                        type="checkbox"
                                        checked={Boolean(val)}
                                        onChange={(e) =>
                                          setManualParams((prev) => ({
                                            ...(prev ?? liveOverlay.params),
                                            [p.key]: e.target.checked,
                                          }))
                                        }
                                      />
                                    </label>
                                  );
                                }
                                const numVal = Number(val);
                                return (
                                  <div key={p.key} className="space-y-1">
                                    <div className="flex items-center justify-between gap-2 text-[11px]">
                                      <span className="text-slate-700 dark:text-neutral-300">
                                        {p.label}
                                      </span>
                                      <input
                                        type="number"
                                        min={p.min}
                                        max={p.max}
                                        step={p.step}
                                        value={roundDisplay(numVal, 4)}
                                        onChange={(e) => {
                                          const n = Number(e.target.value);
                                          if (!Number.isFinite(n)) return;
                                          setManualParams((prev) => ({
                                            ...(prev ?? liveOverlay.params),
                                            [p.key]: Math.min(p.max, Math.max(p.min, n)),
                                          }));
                                        }}
                                        className="w-20 px-1.5 py-0.5 text-right font-mono tabular-nums bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                                      />
                                    </div>
                                    <input
                                      type="range"
                                      min={p.min}
                                      max={p.max}
                                      step={p.step}
                                      value={numVal}
                                      onChange={(e) =>
                                        setManualParams((prev) => ({
                                          ...(prev ?? liveOverlay.params),
                                          [p.key]: Number(e.target.value),
                                        }))
                                      }
                                      className="w-full accent-amber-600"
                                    />
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {!liveOverlay.evaluation.valid && (
                            <div className="p-2 rounded bg-red-50 dark:bg-red-950/50 text-[11px] text-red-700 dark:text-red-300">
                              {liveOverlay.evaluation.reason}
                            </div>
                          )}

                          {liveOverlay.metrics && (
                            <div className="p-2.5 rounded-md bg-slate-50 dark:bg-neutral-800/60 border border-slate-200 dark:border-neutral-700 space-y-1.5">
                              <div className="flex justify-between text-xs font-semibold">
                                <span>Текущее соответствие</span>
                                <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                                  {liveOverlay.metrics.score.toFixed(1)}%
                                </span>
                              </div>
                              <div className="grid grid-cols-2 gap-1 text-[11px] font-mono tabular-nums text-slate-600 dark:text-neutral-300">
                                <span>
                                  RMSE: {roundDisplay(liveOverlay.metrics.rmseParts, 3)}п
                                </span>
                                <span>
                                  Max: {roundDisplay(liveOverlay.metrics.maxDeviationParts, 3)}п
                                </span>
                                <span>
                                  ΔS: {roundDisplay(liveOverlay.metrics.areaDiffMm2, 1)}мм²
                                </span>
                                <span>
                                  Касат.: {roundDisplay(liveOverlay.metrics.startTangentDiffDeg, 1)}° /{' '}
                                  {roundDisplay(liveOverlay.metrics.endTangentDiffDeg, 1)}°
                                </span>
                                <span>
                                  Границы: {roundDisplay(liveOverlay.metrics.boundaryErrorMm, 3)}мм
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={openSaveModal}
                                className="w-full mt-1 py-1.5 px-3 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Принять и сохранить конструкцию</span>
                              </button>
                            </div>
                          )}
                        </section>

                        {/* Geometry Inspector */}
                        {liveOverlay.evaluation.valid && (
                          <section className="space-y-2 pt-3 border-t border-slate-200 dark:border-neutral-800">
                            <h3 className="text-xs font-semibold text-slate-900 dark:text-neutral-100">
                              Геометрический инспектор
                            </h3>
                            <div className="space-y-2 text-[11px] font-mono tabular-nums text-slate-700 dark:text-neutral-300">
                              <div>
                                <div className="text-slate-500 dark:text-neutral-400 font-sans font-medium mb-0.5">
                                  Узловые точки ({liveOverlay.evaluation.inspector.knots.length})
                                </div>
                                {liveOverlay.evaluation.inspector.knots.map((k, i) => (
                                  <div key={`knot-${i}`}>
                                    P{i + 1}: ({roundDisplay(k.x / partMm, 3)}п, {roundDisplay(k.y / partMm, 3)}п) = ({roundDisplay(k.x, 2)}, {roundDisplay(k.y, 2)}) мм
                                  </div>
                                ))}
                              </div>

                              {liveOverlay.evaluation.inspector.centers.length > 0 && (
                                <div>
                                  <div className="text-slate-500 dark:text-neutral-400 font-sans font-medium mb-0.5">
                                    Центры и радиусы
                                  </div>
                                  {liveOverlay.evaluation.inspector.centers.map((c, i) => (
                                    <div key={`ctr-${i}`}>
                                      {c.label}: ({roundDisplay(c.point.x / partMm, 3)}п, {roundDisplay(c.point.y / partMm, 3)}п)
                                      {c.radius !== undefined
                                        ? ` · R = ${roundDisplay(c.radius / partMm, 3)}п (${roundDisplay(c.radius, 2)}мм)`
                                        : ''}
                                    </div>
                                  ))}
                                </div>
                              )}

                              {liveOverlay.evaluation.inspector.semiAxes.length > 0 && (
                                <div>
                                  <div className="text-slate-500 dark:text-neutral-400 font-sans font-medium mb-0.5">
                                    Полуоси эллипса
                                  </div>
                                  {liveOverlay.evaluation.inspector.semiAxes.map((ax, i) => (
                                    <div key={`ax-${i}`}>
                                      {ax.label}: Rx = {roundDisplay(ax.rx / partMm, 3)}п, Ry = {roundDisplay(ax.ry / partMm, 3)}п
                                    </div>
                                  ))}
                                </div>
                              )}

                              <div>
                                <div className="text-slate-500 dark:text-neutral-400 font-sans font-medium mb-0.5">
                                  Сегменты и сопряжения
                                </div>
                                {liveOverlay.evaluation.inspector.segmentLengthsMm.map((len, i) => (
                                  <div key={`sl-${i}`}>
                                    Сегм. {i + 1}: L = {roundDisplay(len / partMm, 3)}п ({roundDisplay(len, 2)}мм) · ∠ ={' '}
                                    {liveOverlay.evaluation.inspector.anglesDeg[i] ?? 0}°
                                  </div>
                                ))}
                                {liveOverlay.evaluation.inspector.junctionAnglesDeg.length > 0 && (
                                  <div>
                                    Излом на стыках: {liveOverlay.evaluation.inspector.junctionAnglesDeg.map((a) => `${a}°`).join(', ')}
                                  </div>
                                )}
                              </div>
                            </div>
                          </section>
                        )}
                      </>
                    )}

                    {/* Skipped Incomplete Treatise Methods */}
                    {primitiveReport.skippedIncomplete.length > 0 && (
                      <section className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-neutral-800">
                        <h3 className="text-xs font-semibold text-slate-600 dark:text-neutral-400">
                          Требуют уточнения по первоисточнику ({primitiveReport.skippedIncomplete.length})
                        </h3>
                        {primitiveReport.skippedIncomplete.map((m) => (
                          <div
                            key={m.id}
                            className="p-2 rounded border border-slate-200 dark:border-neutral-800 text-[11px] space-y-1"
                          >
                            <div className="font-medium text-slate-800 dark:text-neutral-200">
                              {m.name}
                            </div>
                            <div className="text-slate-500 dark:text-neutral-400">
                              Недостаёт условий: {m.missingConditions?.[0]}
                            </div>
                          </div>
                        ))}
                      </section>
                    )}
                  </div>
                )}
              </>
            )}

            {/* TAB 3: METHODS CATALOG & TREATISE FIG 9 */}
            {rightTab === 'methods' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-neutral-100 leading-tight">
                    Библиотека методов построения
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPromptModalOpen(true)}
                      title={`Промпт для ИИ (версия v${CURRENT_METHOD_PROMPT_REVISION.version}, выпуск #${METHOD_PROMPT_VERSION_COUNT})`}
                      className="px-2 py-1 text-[11px] font-medium bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800/70 hover:bg-amber-100 dark:hover:bg-amber-900/60 rounded cursor-pointer flex items-center gap-1 whitespace-nowrap"
                    >
                      <FileText className="w-3 h-3" />
                      <span>Промпт</span>
                      <span className="font-mono text-[10px] opacity-80">
                        v{CURRENT_METHOD_PROMPT_REVISION.version}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMethodImportOpen(true)}
                      className="px-2 py-1 text-[11px] font-medium bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded cursor-pointer flex items-center gap-1 whitespace-nowrap"
                    >
                      <Plus className="w-3 h-3" />
                      <span>JSON-метод</span>
                    </button>
                    <button
                      type="button"
                      disabled={resolvedCustomMethods.length === 0}
                      onClick={handleExportCustomMethodsFile}
                      title={
                        resolvedCustomMethods.length > 0
                          ? `Сохранить созданные пользователем методы в файл (${resolvedCustomMethods.length})`
                          : 'Пока нет созданных пользователем методов для сохранения'
                      }
                      className={`px-2 py-1 text-[11px] font-medium rounded border flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${
                        resolvedCustomMethods.length > 0
                          ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50/80 dark:bg-emerald-950/35 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800/70'
                          : 'bg-slate-100 dark:bg-neutral-800 border-slate-200 dark:border-neutral-700 text-slate-600 dark:text-neutral-400'
                      }`}
                    >
                      <Download className="w-3 h-3" />
                      <span>
                        Экспорт
                        {resolvedCustomMethods.length > 0
                          ? ` (${resolvedCustomMethods.length})`
                          : ''}
                      </span>
                    </button>
                  </div>
                </div>

                {allMethods.map((m) => {
                  const isCustom = customMethodIdSet.has(m.id);
                  const hasSource = Boolean(m.source);
                  const printedParts = m.source?.printed
                    ? [
                        m.source.printed.responsibility,
                        m.source.printed.title,
                        m.source.printed.subtitle,
                        m.source.printed.edition,
                        m.source.printed.publication,
                        m.source.printed.extent,
                        m.source.printed.pages,
                      ].filter((v): v is string => Boolean(v && v.trim()))
                    : [];
                  return (
                    <article
                      key={m.id}
                      className="p-3 rounded-md border border-slate-200 dark:border-neutral-800 space-y-2 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-neutral-100 flex items-center gap-1.5 flex-wrap">
                            <span>{m.name}</span>
                            {isCustom && (
                              <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-emerald-100/80 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70 leading-none">
                                мой
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-amber-700 dark:text-amber-300">
                            {m.differentiatingFeature}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isCustom && (
                            <button
                              type="button"
                              title="Сохранить метод в файл (.json)"
                              aria-label="Сохранить метод в файл"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDownloadMethodFile(m);
                              }}
                              className="p-1 rounded transition-colors cursor-pointer text-emerald-700 dark:text-emerald-400 bg-emerald-50/80 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            title={
                              hasSource
                                ? 'Источник информации (привязан — нажмите для редактирования)'
                                : 'Привязать источник информации'
                            }
                            aria-label="Источник информации"
                            onClick={(e) => {
                              e.stopPropagation();
                              openMethodSourceModal(m);
                            }}
                            className={`p-1 rounded transition-colors cursor-pointer ${
                              hasSource
                                ? 'text-amber-700 dark:text-amber-400 bg-amber-100/80 dark:bg-amber-950/60 hover:bg-amber-200/80 dark:hover:bg-amber-900/70'
                                : 'text-slate-400 dark:text-neutral-500 hover:text-slate-700 dark:hover:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800'
                            }`}
                          >
                            <BookOpen className="w-3.5 h-3.5" />
                          </button>
                          <span className="font-mono text-[10px] text-slate-500 dark:text-neutral-400">
                            v{m.version}
                          </span>
                        </div>
                      </div>

                      <p className="text-[11px] text-slate-600 dark:text-neutral-300 leading-relaxed">
                        {m.geometricPrinciple}
                      </p>

                      {m.documentedDimensions && m.documentedDimensions.length > 0 && (
                        <div className="p-2 rounded bg-slate-50 dark:bg-neutral-800/60 text-[11px] font-mono tabular-nums space-y-0.5">
                          <div className="font-sans font-medium text-slate-600 dark:text-neutral-300">
                            Зафиксированные размеры трактата:
                          </div>
                          <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                            {m.documentedDimensions.map((d) => (
                              <span key={d.label}>
                                {d.label} = {d.value}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {hasSource && m.source && (
                        <div className="p-2 rounded bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/50 text-[11px] space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-amber-900 dark:text-amber-200 flex items-center gap-1">
                              <BookOpen className="w-3 h-3 shrink-0 text-amber-700 dark:text-amber-400" />
                              <span>Источник информации</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => openMethodSourceModal(m)}
                              className="text-[10px] text-amber-700 dark:text-amber-300 hover:underline cursor-pointer shrink-0"
                            >
                              Изменить
                            </button>
                          </div>
                          {printedParts.length > 0 && (
                            <p className="text-slate-700 dark:text-neutral-300 leading-snug">
                              {printedParts.join(' · ')}
                            </p>
                          )}
                          {m.source.urls && m.source.urls.length > 0 && (
                            <ul className="space-y-0.5">
                              {m.source.urls.map((u, idx) => {
                                const isHttpUrl = /^https?:\/\//i.test(u.url);
                                return (
                                  <li key={idx} className="min-w-0 truncate">
                                    {u.url ? (
                                      isHttpUrl ? (
                                        <a
                                          href={u.url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          title={u.url}
                                          className="font-mono text-[10.5px] text-amber-800 dark:text-amber-300 hover:underline"
                                        >
                                          {u.url}
                                        </a>
                                      ) : (
                                        <span className="font-mono text-[10.5px] text-slate-700 dark:text-neutral-300">
                                          {u.url}
                                        </span>
                                      )
                                    ) : null}
                                    {u.description && (
                                      <span className="text-slate-600 dark:text-neutral-400">
                                        {u.url ? ` — ${u.description}` : u.description}
                                      </span>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      )}

                      {m.status === 'incomplete_source' && m.missingConditions && (
                        <div className="p-2 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-[11px] text-amber-900 dark:text-amber-200 space-y-1">
                          <div className="font-semibold flex items-center gap-1">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>Недостающие геометрические условия (не додумываются):</span>
                          </div>
                          <ul className="list-disc pl-4 space-y-0.5">
                            {m.missingConditions.map((mc, i) => (
                              <li key={i}>{mc}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <div className="text-[11px] text-slate-500 dark:text-neutral-400 space-y-0.5">
                        <div>Операции: {m.declarativeOps.join(' ')}</div>
                        <div>Допустимость: {m.admissibilityRules.join('; ')}</div>
                      </div>

                      <div className="pt-2 border-t border-slate-100 dark:border-neutral-800/80 flex items-center justify-between gap-2">
                        <span className="text-[10.5px] text-slate-500 dark:text-neutral-400 leading-tight">
                          {nodes.length < 2
                            ? 'Постройте кривую (мин. 2 точки)'
                            : m.status === 'incomplete_source'
                              ? 'Недостаёт условий в источнике'
                              : 'Перестроить по 1-й и последней точкам'}
                        </span>
                        <button
                          type="button"
                          disabled={nodes.length < 2 || m.status === 'incomplete_source'}
                          onClick={() => handleBuildCurveByMethod(m)}
                          title={
                            nodes.length < 2
                              ? 'Постройте кривую минимум из 2 точек, чтобы активировать кнопку'
                              : m.status === 'incomplete_source'
                                ? 'Недостаточно геометрических условий в источнике'
                                : `Перестроить кривую по методу «${m.name}» по первой и последней точкам (промежуточные точки будут удалены)`
                          }
                          className="px-2.5 py-1 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded flex items-center gap-1 whitespace-nowrap cursor-pointer shrink-0 transition-colors"
                        >
                          <Play className="w-3 h-3" />
                          <span>Построить</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* SAVE PRIMITIVE MODAL */}
      {saveModalOpen && liveOverlay && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setSaveModalOpen(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 rounded-lg shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-neutral-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-amber-600" />
                <h2 className="text-sm font-semibold">
                  Сохранение параметрического примитива в OrdoLab
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSaveModalOpen(false)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700 dark:text-neutral-300">
                    Название примитива
                  </span>
                  <input
                    type="text"
                    value={saveLabel}
                    onChange={(e) => setSaveLabel(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700 dark:text-neutral-300">
                    Ключ в parts.json
                  </span>
                  <input
                    type="text"
                    value={saveKey}
                    onChange={(e) => setSaveKey(e.target.value)}
                    className="w-full px-2.5 py-1.5 font-mono bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="font-medium text-slate-700 dark:text-neutral-300">
                  Дифференцирующий признак (способ построения)
                </span>
                <input
                  type="text"
                  value={saveDiffFeature}
                  onChange={(e) => setSaveDiffFeature(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700 dark:text-neutral-300">
                    Семантическая привязка (Словарь OrdoLab)
                  </span>
                  <select
                    value={saveTermId}
                    onChange={(e) => setSaveTermId(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                  >
                    <option value="">Без привязки</option>
                    {ARCHITECTURAL_TERMS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.locales.ru.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700 dark:text-neutral-300">
                    Режим параметризации
                  </span>
                  <select
                    value={saveParamMode}
                    onChange={(e) =>
                      setSaveParamMode(e.target.value as 'proportional' | 'modular')
                    }
                    className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                  >
                    <option value="proportional">
                      Масштабируемый по width / height
                    </option>
                    <option value="modular">
                      Модульный в партах (part)
                    </option>
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="font-medium text-slate-700 dark:text-neutral-300">
                  Описание конструкции
                </span>
                <textarea
                  rows={2}
                  value={saveDescription}
                  onChange={(e) => setSaveDescription(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                />
              </label>

              {/* Source info */}
              <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-neutral-800">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800 dark:text-neutral-200">
                    Сведения об источнике
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSaveUrls((prev) => [...prev, { url: '', description: '' }])
                    }
                    className="px-2 py-1 text-[11px] bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded cursor-pointer"
                  >
                    + Добавить URL
                  </button>
                </div>

                {saveUrls.map((u, idx) => (
                  <div key={`url-${idx}`} className="flex gap-2 items-start">
                    <div className="flex-1 space-y-1">
                      <input
                        type="url"
                        placeholder="https://..."
                        value={u.url}
                        onChange={(e) =>
                          setSaveUrls((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, url: e.target.value } : item
                            )
                          )
                        }
                        className="w-full px-2 py-1 bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                      />
                      <input
                        type="text"
                        maxLength={500}
                        placeholder="Пояснение (до 500 символов)"
                        value={u.description ?? ''}
                        onChange={(e) =>
                          setSaveUrls((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? { ...item, description: e.target.value.slice(0, 500) }
                                : item
                            )
                          )
                        }
                        className="w-full px-2 py-1 bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setSaveUrls((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {PRINTED_EDITION_FIELDS.map((f) => (
                    <label key={f.key} className="space-y-0.5">
                      <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                        {f.label} (до 150 симв.)
                      </span>
                      <input
                        type="text"
                        maxLength={150}
                        placeholder={f.placeholder}
                        value={savePrinted[f.key] ?? ''}
                        onChange={(e) =>
                          setSavePrinted((prev) => ({
                            ...prev,
                            [f.key]: e.target.value.slice(0, 150),
                          }))
                        }
                        className="w-full px-2 py-1 bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {saveKey in dataset && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  Внимание: ключ «{saveKey}» уже существует в библиотеке и будет обновлён.
                </p>
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-neutral-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSaveModalOpen(false)}
                className="px-3.5 py-1.5 text-xs bg-slate-100 dark:bg-neutral-800 rounded-md cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={handleSavePrimitiveToLibrary}
                className="px-4 py-1.5 text-xs font-semibold bg-slate-900 dark:bg-neutral-50 text-white dark:text-neutral-950 rounded-md cursor-pointer"
              >
                Сохранить в библиотеку
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IMPORT DECLARATIVE METHOD JSON MODAL */}
      {methodImportOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setMethodImportOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 rounded-lg p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">
                Добавить декларативный JSON-метод построения
              </h3>
              <button
                type="button"
                onClick={() => setMethodImportOpen(false)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                Вставьте JSON одного метода или массива методов, либо загрузите файл:
              </span>
              <button
                type="button"
                onClick={() => methodImportFileRef.current?.click()}
                className="px-2.5 py-1 text-[11px] font-medium bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Upload className="w-3 h-3" />
                <span>Из .json</span>
              </button>
              <input
                ref={methodImportFileRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportMethodFile}
                className="hidden"
              />
            </div>
            <textarea
              rows={10}
              placeholder='{"id":"custom_method","version":"1.0.0","name":"...","differentiatingFeature":"...","geometricPrinciple":"...","inputParams":[...],"declarativeSteps":[...],"status":"ready"}'
              value={methodImportText}
              onChange={(e) => setMethodImportText(e.target.value)}
              className="w-full p-2.5 text-xs font-mono bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded"
            />
            {methodImportErr && (
              <p className="text-xs text-red-600 dark:text-red-400">{methodImportErr}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMethodImportOpen(false)}
                className="px-3 py-1.5 text-xs bg-slate-100 dark:bg-neutral-800 rounded cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={handleImportCustomMethod}
                className="px-3.5 py-1.5 text-xs font-semibold bg-amber-600 text-white rounded cursor-pointer"
              >
                Добавить метод
              </button>
            </div>
          </div>
        </div>
      )}
      {/* AI PROMPT FOR DECLARATIVE JSON METHODS MODAL */}
      {promptModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setPromptModalOpen(false)}
        >
          <div
            className="w-full max-w-3xl max-h-[90vh] flex flex-col bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 rounded-lg shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-neutral-800 flex items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <FileText className="w-4 h-4 text-amber-600 shrink-0" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-neutral-100">
                  Промпт для создания JSON-метода
                </h3>
                <span className="px-2 py-0.5 text-[11px] font-mono font-medium bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800/70 rounded">
                  v{CURRENT_METHOD_PROMPT_REVISION.version} · редакция #{METHOD_PROMPT_VERSION_COUNT}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPromptModalOpen(false)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
                aria-label="Закрыть окно промпта"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-2.5 bg-slate-50 dark:bg-neutral-950/60 border-b border-slate-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-neutral-400">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  Счётчик версий: <strong className="text-slate-900 dark:text-neutral-100 tabular-nums">{METHOD_PROMPT_VERSION_COUNT}</strong>
                </span>
                <span>
                  Актуальная версия: <strong className="font-mono text-slate-900 dark:text-neutral-100">v{CURRENT_METHOD_PROMPT_REVISION.version}</strong> ({CURRENT_METHOD_PROMPT_REVISION.date})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowPromptHistory((v) => !v)}
                className="text-amber-700 dark:text-amber-300 hover:underline cursor-pointer font-medium"
              >
                {showPromptHistory ? 'Скрыть историю версий' : `История версий (${METHOD_PROMPT_VERSION_COUNT})`}
              </button>
            </div>

            {showPromptHistory && (
              <div className="px-5 py-2.5 border-b border-slate-200 dark:border-neutral-800 bg-amber-50/40 dark:bg-amber-950/20 space-y-1.5 max-h-36 overflow-y-auto text-[11px]">
                {[...METHOD_PROMPT_REVISIONS].reverse().map((rev) => (
                  <div key={rev.version} className="flex items-start gap-2">
                    <span className="font-mono font-semibold text-amber-800 dark:text-amber-300 shrink-0">
                      #{rev.number} · v{rev.version}
                    </span>
                    <span className="text-slate-500 dark:text-neutral-400 shrink-0">
                      ({rev.date})
                    </span>
                    <span className="text-slate-700 dark:text-neutral-200">
                      {rev.summary}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="p-4 flex-1 min-h-0 flex flex-col gap-2">
              <p className="text-xs text-slate-600 dark:text-neutral-300">
                Скопируйте или скачайте этот промпт и передайте его ИИ вместе с описанием или изображением способа построения облома, затем импортируйте полученный JSON через «+ JSON-метод».
              </p>
              <textarea
                readOnly
                value={METHOD_AUTHORING_PROMPT}
                rows={16}
                className="w-full flex-1 min-h-[280px] p-3 text-xs font-mono leading-relaxed bg-slate-50 dark:bg-neutral-950 text-slate-800 dark:text-neutral-200 border border-slate-200 dark:border-neutral-800 rounded resize-none focus:outline-none"
              />
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-mono text-slate-500 dark:text-neutral-400">
                {METHOD_PROMPT_FILENAME}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPromptModalOpen(false)}
                  className="px-3 py-1.5 text-xs bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded cursor-pointer"
                >
                  Закрыть
                </button>
                <button
                  type="button"
                  onClick={handleDownloadMethodPrompt}
                  className="px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded cursor-pointer flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Скачать .txt</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyMethodPrompt}
                  className="px-3.5 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded cursor-pointer flex items-center gap-1.5 transition-colors"
                >
                  {promptCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Скопировано</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Копировать</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* QUICK EXPORT SELECTED METHOD TO CURRENT PROJECT MODAL */}
      {quickExportModalOpen && liveOverlay && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setQuickExportModalOpen(false)}
        >
          <form
            onSubmit={handleQuickExportToProject}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 rounded-lg shadow-xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-neutral-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <FolderPlus className="w-4 h-4 text-emerald-600 shrink-0" />
                <h2 className="text-sm font-semibold truncate">
                  Экспорт примитива в текущий проект
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setQuickExportModalOpen(false)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              <div className="p-2.5 rounded-md bg-slate-50 dark:bg-neutral-800/70 border border-slate-200 dark:border-neutral-700 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-neutral-100 truncate">
                    {activeResultEntry
                      ? `#${activeResultEntry.rank}. ${liveOverlay.method.name}`
                      : liveOverlay.method.name}
                  </span>
                  {liveOverlay.metrics && (
                    <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                      {liveOverlay.metrics.score.toFixed(1)}%
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-neutral-400 truncate">
                  {liveOverlay.method.differentiatingFeature}
                </div>
              </div>

              <label className="block space-y-1.5">
                <span className="font-medium text-slate-700 dark:text-neutral-300">
                  Название примитива
                </span>
                <input
                  type="text"
                  autoFocus
                  onFocus={(e) => e.currentTarget.select()}
                  value={quickExportLabel}
                  onChange={(e) => setQuickExportLabel(e.target.value)}
                  placeholder="Введите название кривой..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-neutral-800 text-slate-900 dark:text-neutral-100 border border-slate-200 dark:border-neutral-700 rounded-md focus:outline-none focus:border-emerald-500"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-medium text-slate-700 dark:text-neutral-300">
                  Режим параметризации
                </span>
                <select
                  value={quickExportParamMode}
                  onChange={(e) =>
                    setQuickExportParamMode(
                      e.target.value as 'proportional' | 'modular'
                    )
                  }
                  className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded-md"
                >
                  <option value="proportional">
                    Масштабируемый по width / height
                  </option>
                  <option value="modular">
                    Модульный в партах (part)
                  </option>
                </select>
              </label>

              <p className="text-[11px] text-slate-500 dark:text-neutral-400">
                После экспорта кривая появится в текущей сессии на странице «Чертеж» в разделе «Примитивы».
              </p>
            </div>

              <div className="px-5 py-3 border-t border-slate-200 dark:border-neutral-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setQuickExportModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded-md cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-md cursor-pointer flex items-center gap-1.5 transition-colors"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Экспортировать</span>
                </button>
              </div>
          </form>
        </div>
      )}

      {/* METHOD SOURCE INFO MODAL */}
      {methodSourceModalTarget && (
        <div
          onClick={() => setMethodSourceModalTarget(null)}
          className="fixed inset-0 z-50 bg-neutral-950/80 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-lg w-full max-w-2xl max-h-[90vh] flex flex-col shadow-lg"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-neutral-800 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-neutral-50 flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>Источник информации</span>
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-neutral-400 truncate mt-0.5">
                  Метод: «{methodSourceModalTarget.methodName}»
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMethodSourceModalTarget(null)}
                aria-label="Закрыть"
                className="p-1 text-slate-400 dark:text-neutral-500 hover:text-slate-700 dark:hover:text-neutral-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 flex-1 min-h-0">
              {/* URLs Section */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-neutral-100">
                    Веб-источники (URL)
                  </h4>
                  <button
                    type="button"
                    onClick={() =>
                      setMethodSourceDraftUrls((prev) => [
                        ...prev,
                        { url: '', description: '' },
                      ])
                    }
                    className="px-2.5 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/70 border border-amber-200 dark:border-amber-800/60 rounded-md flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Добавить URL</span>
                  </button>
                </div>

                {methodSourceDraftUrls.length === 0 ? (
                  <p className="text-[11px] text-slate-500 dark:text-neutral-400">
                    Нет добавленных ссылок. Нажмите «Добавить URL», чтобы указать адрес источника.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {methodSourceDraftUrls.map((entry, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-md border border-slate-200 dark:border-neutral-800 bg-slate-50/70 dark:bg-neutral-950/50 space-y-2"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-mono text-slate-400 dark:text-neutral-500 shrink-0">
                            #{idx + 1}
                          </span>
                          <input
                            type="url"
                            value={entry.url}
                            onChange={(e) => {
                              const val = e.target.value;
                              setMethodSourceDraftUrls((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, url: val } : item
                                )
                              );
                            }}
                            placeholder="https://..."
                            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 border border-slate-200 dark:border-neutral-700 rounded focus:outline-none focus:border-slate-400 dark:focus:border-neutral-500"
                          />
                          <button
                            type="button"
                            title="Удалить URL"
                            aria-label="Удалить URL"
                            onClick={() =>
                              setMethodSourceDraftUrls((prev) =>
                                prev.filter((_, i) => i !== idx)
                              )
                            }
                            className="p-1.5 text-slate-400 dark:text-neutral-500 hover:text-red-600 dark:hover:text-red-400 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-[11px] text-slate-600 dark:text-neutral-400">
                              Пояснение к ссылке
                            </label>
                            <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-neutral-500">
                              {(entry.description ?? '').length}/500
                            </span>
                          </div>
                          <textarea
                            rows={2}
                            maxLength={500}
                            value={entry.description ?? ''}
                            onChange={(e) => {
                              const val = e.target.value.slice(0, 500);
                              setMethodSourceDraftUrls((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, description: val } : item
                                )
                              );
                            }}
                            placeholder="Пояснение к URL (до 500 символов)..."
                            className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 border border-slate-200 dark:border-neutral-700 rounded focus:outline-none focus:border-slate-400 dark:focus:border-neutral-500 resize-y"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Printed Edition Section */}
              <div className="pt-4 border-t border-slate-200 dark:border-neutral-800 space-y-3">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-neutral-100">
                  Печатное издание (библиографические сведения)
                </h4>
                <div className="space-y-2.5">
                  {PRINTED_EDITION_FIELDS.map((field) => {
                    const val = methodSourceDraftPrinted[field.key];
                    return (
                      <div key={field.key}>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <label className="text-[11px] font-medium text-slate-700 dark:text-neutral-300">
                            {field.label}
                          </label>
                          <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-neutral-500 shrink-0">
                            {val.length}/150
                          </span>
                        </div>
                        <input
                          type="text"
                          maxLength={150}
                          value={val}
                          onChange={(e) => {
                            const nextVal = e.target.value.slice(0, 150);
                            setMethodSourceDraftPrinted((prev) => ({
                              ...prev,
                              [field.key]: nextVal,
                            }));
                          }}
                          placeholder={field.placeholder}
                          className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-neutral-800/80 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 border border-slate-200 dark:border-neutral-700 rounded focus:outline-none focus:border-slate-400 dark:focus:border-neutral-500"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-neutral-800 flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setMethodSourceDraftUrls([{ url: '', description: '' }]);
                  setMethodSourceDraftPrinted({
                    title: '',
                    subtitle: '',
                    responsibility: '',
                    edition: '',
                    publication: '',
                    extent: '',
                    pages: '',
                  });
                }}
                className="px-3 py-1.5 text-xs font-medium text-slate-500 dark:text-neutral-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-md cursor-pointer transition-colors"
              >
                Очистить поля
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMethodSourceModalTarget(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-md cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  onClick={handleSaveMethodSourceModal}
                  className="px-4 py-2 text-xs font-semibold text-white dark:text-neutral-950 bg-slate-900 dark:bg-neutral-50 hover:bg-slate-800 dark:hover:bg-neutral-200 rounded-md cursor-pointer"
                >
                  Сохранить источник
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
