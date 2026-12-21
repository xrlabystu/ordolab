'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Box,
  Check,
  Circle,
  Combine,
  Compass,
  Copy,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  FlipHorizontal2,
  FolderOpen,
  FolderPlus,
  Hand,
  Layers,
  Link2,
  Lock,
  Magnet,
  Maximize2,
  Minus,
  MousePointer2,
  PenTool,
  Plus,
  Redo2,
  RotateCcw,
  Ruler,
  Save,
  Send,
  Spline,
  Trash2,
  Undo2,
  Unlink,
  Unlock,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCadSession } from '@/components/CadSessionProvider';
import UiThemeToggle from '@/components/UiThemeToggle';
import {
  computeChessboardConfig,
  computeGridConfig,
  formatGridAxisLabel,
  type GridStepMode,
  type GridUnit,
} from '@/lib/grid';
import type { Vec3 } from '@/lib/three-d/tessellate';
import {
  PRINTED_EDITION_FIELDS,
  sanitizeSourceInfo,
  type PrintedEditionInfo,
  type SourceUrlEntry,
} from '@/lib/parts-library';
import {
  COMPOSITION_COLORS,
  COMPOSITION_PLANE_CONFIG,
  DEFAULT_COMPOSITION_TEMPLATES,
  DEFAULT_PRIMITIVE_COLORS,
  PRIMITIVE_KIND_LABELS,
  bindPrimitivesToSymmetryPlanes,
  buildCircleArcSvgPath,
  buildCurveSvgPath,
  clampVec3,
  computeDimensionMeasurement,
  dist3D,
  extractCompositionPaths,
  extractCompositionTrajectoryPoints,
  getPrimitiveEditablePoints,
  makeCompositionId,
  mergeCompositions,
  mirrorPrimitiveAcrossSymmetry,
  parseCompositionJson,
  projectVec3ToPlane,
  removePrimitiveWithSymmetryCleanup,
  roundCompCoord,
  sampleCompositionCirclePoints,
  sampleCompositionCurvePoints,
  serializeCompositionJson,
  serializeCompositionsBundleJson,
  synchronizeCompositionSymmetry,
  unbindPrimitivesFromSymmetry,
  unprojectPlaneToVec3,
  type CompositionDimensionKind,
  type CompositionGroup,
  type CompositionPlane,
  type CompositionPrimitive,
  type CompositionPrimitiveKind,
  type SavedComposition,
} from '@/lib/composition';

type ViewMode = CompositionPlane | '3D';
type ToolMode = 'select' | 'pan' | CompositionPrimitiveKind;
type LeftTab = 'tools' | 'library';
type RightTab = 'contents' | 'library';
type SaveDestination = 'session' | 'folder' | 'both';
type SweepTarget = 'sweep' | 'hybrid' | 'opening';

const DEFAULT_TEMPLATE_ID_SET = new Set(
  DEFAULT_COMPOSITION_TEMPLATES.map((t) => t.id)
);

interface WritableStreamLike {
  write: (data: string) => Promise<void>;
  close: () => Promise<void>;
}

interface FileHandleLike {
  createWritable: () => Promise<WritableStreamLike>;
}

interface DirectoryHandleLike {
  name: string;
  getFileHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<FileHandleLike>;
}

interface PickerWindow extends Window {
  showDirectoryPicker?: (options?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<DirectoryHandleLike>;
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<FileHandleLike>;
}

function sanitizeJsonFileName(rawName: string): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, ' ')
    .slice(0, 100);
  const base = cleaned || 'composition';
  return base.toLowerCase().endsWith('.json') ? base : `${base}.json`;
}

function triggerJsonBlobDownload(jsonText: string, fileName: string): void {
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

async function saveJsonToPcFolder(
  jsonText: string,
  rawName: string
): Promise<
  | { status: 'saved_folder'; folderName: string; fileName: string }
  | { status: 'saved_picker'; fileName: string }
  | { status: 'downloaded'; fileName: string }
  | { status: 'cancelled' }
> {
  const fileName = sanitizeJsonFileName(rawName);
  const win = (typeof window !== 'undefined' ? window : null) as PickerWindow | null;

  if (win && typeof win.showDirectoryPicker === 'function') {
    try {
      const dirHandle = await win.showDirectoryPicker({ mode: 'readwrite' });
      const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(jsonText);
      await writable.close();
      return { status: 'saved_folder', folderName: dirHandle.name, fileName };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { status: 'cancelled' };
      }
      // Fall through to save picker / blob download when blocked (e.g. iframe)
    }
  }

  if (win && typeof win.showSaveFilePicker === 'function') {
    try {
      const fileHandle = await win.showSaveFilePicker({
        suggestedName: fileName,
        types: [
          {
            description: 'OrdoLab JSON',
            accept: { 'application/json': ['.json'] },
          },
        ],
      });
      const writable = await fileHandle.createWritable();
      await writable.write(jsonText);
      await writable.close();
      return { status: 'saved_picker', fileName };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { status: 'cancelled' };
      }
    }
  }

  triggerJsonBlobDownload(jsonText, fileName);
  return { status: 'downloaded', fileName };
}

const PROJECTION_MODES: ReadonlyArray<{ id: ViewMode; label: string }> = [
  { id: 'XY', label: 'XY (спереди)' },
  { id: 'XZ', label: 'XZ (сверху)' },
  { id: 'ZY', label: 'ZY (сбоку)' },
  { id: '3D', label: '3D-вид' },
];

const TOOL_ITEMS: ReadonlyArray<{
  id: ToolMode;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'select',
    label: 'Выбор',
    hint: 'Выделение примитивов и перетаскивание вершин',
    icon: MousePointer2,
  },
  {
    id: 'pan',
    label: 'Панорама',
    hint: 'Перемещение рабочего поля',
    icon: Hand,
  },
  {
    id: 'segment',
    label: 'Отрезок',
    hint: '2 клика: начало и конец отрезка',
    icon: Minus,
  },
  {
    id: 'curve',
    label: 'Кривая',
    hint: '3 клика: старт, контрольная точка, финиш',
    icon: Spline,
  },
  {
    id: 'polyline',
    label: 'Полилиния',
    hint: 'Последовательные вершины; «Завершить» или Enter',
    icon: PenTool,
  },
  {
    id: 'circle',
    label: 'Окружность',
    hint: '2 клика: центр и точка радиуса',
    icon: Circle,
  },
  {
    id: 'anchor',
    label: 'Привязка',
    hint: '1 клик: точка привязки (начало траектории)',
    icon: Crosshair,
  },
  {
    id: 'symmetry_line',
    label: 'Линия симм.',
    hint: '2 клика: ось симметрии',
    icon: FlipHorizontal2,
  },
  {
    id: 'symmetry_plane',
    label: 'Плоск. симм.',
    hint: '1 клик: плоскость симметрии в 3D',
    icon: Layers,
  },
  {
    id: 'construction_line',
    label: 'Вспомогат.',
    hint: '2 клика: вспомогательная линия построения',
    icon: Compass,
  },
  {
    id: 'dimension',
    label: 'Размер',
    hint: 'Размерная линия (длина, радиус или угол)',
    icon: Ruler,
  },
];

function cloneComposition(comp: SavedComposition): SavedComposition {
  return {
    ...comp,
    primitives: comp.primitives.map((p) => ({
      ...p,
      p1: p.p1 ? { ...p.p1 } : undefined,
      p2: p.p2 ? { ...p.p2 } : undefined,
      c1: p.c1 ? { ...p.c1 } : undefined,
      c2: p.c2 ? { ...p.c2 } : undefined,
      position: p.position ? { ...p.position } : undefined,
      planeNormal: p.planeNormal ? { ...p.planeNormal } : undefined,
      points: p.points ? p.points.map((pt) => ({ ...pt })) : undefined,
    })),
    groups: comp.groups.map((g) => ({ ...g })),
  };
}

function getHandleColor(
  handleKey: string,
  baseColor: string
): string {
  if (handleKey === 'c1' || handleKey === 'c2') return '#f59e0b';
  return baseColor;
}

function getPrimitiveHandleEntries(
  prim: CompositionPrimitive
): Array<{ key: string; label: string; point: Vec3 }> {
  switch (prim.kind) {
    case 'segment':
    case 'symmetry_line':
    case 'construction_line': {
      const out: Array<{ key: string; label: string; point: Vec3 }> = [];
      if (prim.p1) out.push({ key: 'p1', label: 'Точка 1', point: prim.p1 });
      if (prim.p2) out.push({ key: 'p2', label: 'Точка 2', point: prim.p2 });
      return out;
    }
    case 'curve': {
      const out: Array<{ key: string; label: string; point: Vec3 }> = [];
      if (prim.p1) out.push({ key: 'p1', label: 'Старт', point: prim.p1 });
      if (prim.c1) out.push({ key: 'c1', label: 'Контроль 1', point: prim.c1 });
      if (prim.c2) out.push({ key: 'c2', label: 'Контроль 2', point: prim.c2 });
      if (prim.p2) out.push({ key: 'p2', label: 'Финиш', point: prim.p2 });
      return out;
    }
    case 'polyline':
    case 'dimension': {
      return (prim.points ?? []).map((pt, idx) => ({
        key: `pt-${idx}`,
        label:
          prim.kind === 'dimension' && prim.dimensionKind === 'angle'
            ? idx === 0
              ? 'Плечо A'
              : idx === 1
                ? 'Вершина'
                : 'Плечо B'
            : prim.kind === 'dimension' && prim.dimensionKind === 'radius'
              ? idx === 0
                ? 'Центр'
                : 'Точка дуги'
              : `Точка ${idx + 1}`,
        point: pt,
      }));
    }
    case 'circle':
    case 'anchor':
    case 'symmetry_plane':
      return prim.position
        ? [{ key: 'position', label: 'Центр / позиция', point: prim.position }]
        : [];
  }
}

function applyHandleUpdate(
  prim: CompositionPrimitive,
  handleKey: string,
  nextPt: Vec3
): CompositionPrimitive {
  const clamped = clampVec3(nextPt);
  if (handleKey === 'p1') return { ...prim, p1: clamped };
  if (handleKey === 'p2') return { ...prim, p2: clamped };
  if (handleKey === 'c1') return { ...prim, c1: clamped };
  if (handleKey === 'c2') return { ...prim, c2: clamped };
  if (handleKey === 'position') return { ...prim, position: clamped };
  if (handleKey.startsWith('pt-')) {
    const idx = Number(handleKey.slice(3));
    if (Number.isInteger(idx) && prim.points && idx >= 0 && idx < prim.points.length) {
      const nextPts = prim.points.map((p, i) => (i === idx ? clamped : p));
      return { ...prim, points: nextPts };
    }
  }
  return prim;
}

function distancePointToSegment2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pointInPolygon2D(
  px: number,
  py: number,
  poly: ReadonlyArray<{ sx: number; sy: number }>
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].sx;
    const yi = poly[i].sy;
    const xj = poly[j].sx;
    const yj = poly[j].sy;
    const intersect =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function getSymmetryPlaneCorners3D(prim: CompositionPrimitive): Vec3[] {
  const half = (prim.sizeMm ?? 200) * 0.5;
  const ax = prim.symmetryPlaneAxis ?? 'ZY';
  const c = prim.position ?? { x: 0, y: 0, z: 0 };
  if (ax === 'XY') {
    return [
      { x: c.x - half, y: c.y - half, z: c.z },
      { x: c.x + half, y: c.y - half, z: c.z },
      { x: c.x + half, y: c.y + half, z: c.z },
      { x: c.x - half, y: c.y + half, z: c.z },
    ];
  }
  if (ax === 'XZ') {
    return [
      { x: c.x - half, y: c.y, z: c.z - half },
      { x: c.x + half, y: c.y, z: c.z - half },
      { x: c.x + half, y: c.y, z: c.z + half },
      { x: c.x - half, y: c.y, z: c.z + half },
    ];
  }
  return [
    { x: c.x, y: c.y - half, z: c.z - half },
    { x: c.x, y: c.y - half, z: c.z + half },
    { x: c.x, y: c.y + half, z: c.z + half },
    { x: c.x, y: c.y + half, z: c.z - half },
  ];
}

function project3DToScreen(
  pt: Vec3,
  target: Vec3,
  yawDeg: number,
  pitchDeg: number,
  scalePxPerMm: number,
  width: number,
  height: number
): { sx: number; sy: number; depth: number } {
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const dx = pt.x - target.x;
  const dy = pt.y - target.y;
  const dz = pt.z - target.z;

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const x1 = dx * cosY - dz * sinY;
  const z1 = dx * sinY + dz * cosY;

  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const y2 = dy * cosP - z1 * sinP;
  const z2 = dy * sinP + z1 * cosP;

  return {
    sx: width * 0.5 + x1 * scalePxPerMm,
    sy: height * 0.5 - y2 * scalePxPerMm,
    depth: z2,
  };
}

export default function CompositionStudio() {
  const {
    savedCompositions,
    setSavedCompositions,
    activeComposition,
    setActiveComposition,
    viewportTheme,
    setThreeDState,
  } = useCadSession();

  const [viewMode, setViewMode] = useState<ViewMode>('XZ');
  const activePlane: CompositionPlane = viewMode === '3D' ? 'XZ' : viewMode;
  const planeCfg = COMPOSITION_PLANE_CONFIG[activePlane];

  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [dimensionKind, setDimensionKind] = useState<CompositionDimensionKind>('length');
  const [symPlanePreset, setSymPlanePreset] = useState<CompositionPlane>('ZY');
  const [symPlaneSizeMm, setSymPlaneSizeMm] = useState<number>(240);
  const [activeDepthMm, setActiveDepthMm] = useState<number>(0);

  // Undo/Redo history for activeComposition mutations
  const [undoStack, setUndoStack] = useState<SavedComposition[]>([]);
  const [redoStack, setRedoStack] = useState<SavedComposition[]>([]);
  const activeCompRef = useRef<SavedComposition>(activeComposition);
  const undoStackRef = useRef<SavedComposition[]>(undoStack);
  const redoStackRef = useRef<SavedComposition[]>(redoStack);

  useEffect(() => {
    activeCompRef.current = activeComposition;
  }, [activeComposition]);

  useEffect(() => {
    undoStackRef.current = undoStack;
  }, [undoStack]);

  useEffect(() => {
    redoStackRef.current = redoStack;
  }, [redoStack]);

  const commitComposition = useCallback(
    (
      updater: SavedComposition | ((prev: SavedComposition) => SavedComposition),
      recordHistory = true
    ) => {
      const prev = activeCompRef.current;
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (next === prev) return;
      const stamped: SavedComposition = {
        ...next,
        updatedAt: new Date().toISOString(),
      };
      if (recordHistory) {
        const nextUndo = [...undoStackRef.current.slice(-39), cloneComposition(prev)];
        undoStackRef.current = nextUndo;
        redoStackRef.current = [];
        setUndoStack(nextUndo);
        setRedoStack([]);
      }
      activeCompRef.current = stamped;
      setActiveComposition(stamped);
    },
    [setActiveComposition]
  );

  const handleUndo = useCallback(() => {
    const currentUndo = undoStackRef.current;
    if (currentUndo.length === 0) return;
    const previous = currentUndo[currentUndo.length - 1];
    const nextUndo = currentUndo.slice(0, -1);
    const nextRedo = [...redoStackRef.current, cloneComposition(activeCompRef.current)];
    undoStackRef.current = nextUndo;
    redoStackRef.current = nextRedo;
    activeCompRef.current = previous;
    setUndoStack(nextUndo);
    setRedoStack(nextRedo);
    setActiveComposition(previous);
  }, [setActiveComposition]);

  const handleRedo = useCallback(() => {
    const currentRedo = redoStackRef.current;
    if (currentRedo.length === 0) return;
    const next = currentRedo[currentRedo.length - 1];
    const nextRedo = currentRedo.slice(0, -1);
    const nextUndo = [...undoStackRef.current, cloneComposition(activeCompRef.current)];
    undoStackRef.current = nextUndo;
    redoStackRef.current = nextRedo;
    activeCompRef.current = next;
    setUndoStack(nextUndo);
    setRedoStack(nextRedo);
    setActiveComposition(next);
  }, [setActiveComposition]);

  // Grid & Drafting settings (matching Чертеж capabilities)
  const [gridUnit, setGridUnit] = useState<GridUnit>('mm');
  const [gridStepMode, setGridStepMode] = useState<GridStepMode>('auto');
  const [gridCustomStep, setGridCustomStep] = useState<number>(20);
  const [gridBrightness, setGridBrightness] = useState<number>(85);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);
  const [snapToPoints, setSnapToPoints] = useState<boolean>(true);
  const [showRulers, setShowRulers] = useState<boolean>(true);
  const [showChessboard, setShowChessboard] = useState<boolean>(false);

  // Viewport 2D pan/zoom & 3D orbit
  const canvasBoxRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({
    w: 760,
    h: 520,
  });
  const [viewCenter, setViewCenter] = useState<{ u: number; v: number }>({
    u: 0,
    v: 80,
  });
  const [pxPerMm, setPxPerMm] = useState<number>(0.85);
  const [orbit3D, setOrbit3D] = useState<{
    yawDeg: number;
    pitchDeg: number;
    scale: number;
  }>({
    yawDeg: -38,
    pitchDeg: 28,
    scale: 0.75,
  });

  // Selection, multi-select for grouping, draft drawing points
  const [selectedPrimitiveId, setSelectedPrimitiveId] = useState<string | null>(
    activeComposition.primitives[0]?.id ?? null
  );
  const [checkedPrimitiveIds, setCheckedPrimitiveIds] = useState<string[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [draftPoints, setDraftPoints] = useState<Vec3[]>([]);
  const [cursorWorld2D, setCursorWorld2D] = useState<{
    u: number;
    v: number;
    snappedToVertex: boolean;
  } | null>(null);

  // Sidebar tabs & modals
  const [leftTab, setLeftTab] = useState<LeftTab>('tools');
  const [rightTab, setRightTab] = useState<RightTab>('contents');
  const [librarySearch, setLibrarySearch] = useState<string>('');
  const [mergeOffset, setMergeOffset] = useState<Vec3>({ x: 0, y: 0, z: 0 });
  const [sweepTarget, setSweepTarget] = useState<SweepTarget>('sweep');
  const [normalizeToAnchor, setNormalizeToAnchor] = useState<boolean>(true);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Modals
  const [showSaveAsModal, setShowSaveAsModal] = useState(false);
  const [saveDestination, setSaveDestination] = useState<SaveDestination>('session');
  const [saveAsName, setSaveAsName] = useState('');
  const [saveAsTag, setSaveAsTag] = useState('');
  const [saveAsColor, setSaveAsColor] = useState('#0ea5e9');
  const [saveAsDescription, setSaveAsDescription] = useState('');
  const [saveAsSection, setSaveAsSection] = useState('');
  const [saveAsDiffFeature, setSaveAsDiffFeature] = useState('');
  const [saveAsAuthor, setSaveAsAuthor] = useState('');
  const [saveAsUrls, setSaveAsUrls] = useState<SourceUrlEntry[]>([]);
  const [saveAsPrinted, setSaveAsPrinted] = useState<PrintedEditionInfo>({});

  const [showExportModal, setShowExportModal] = useState(false);
  const [exportScope, setExportScope] = useState<'active' | 'all' | 'target'>('active');
  const [exportTargetComp, setExportTargetComp] = useState<SavedComposition | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);

  const populateMetaDraftFromComp = useCallback((comp: SavedComposition) => {
    setSaveAsName(comp.name);
    setSaveAsTag(comp.tag);
    setSaveAsColor(comp.color);
    setSaveAsDescription(comp.description ?? '');
    setSaveAsSection(comp.section ?? '');
    setSaveAsDiffFeature(comp.differentiatingFeature ?? '');
    setSaveAsAuthor(comp.author ?? '');
    setSaveAsUrls(comp.source?.urls ? comp.source.urls.map((u) => ({ ...u })) : []);
    setSaveAsPrinted(comp.source?.printed ? { ...comp.source.printed } : {});
  }, []);

  const [showImportModal, setShowImportModal] = useState(false);
  const [importText, setImportText] = useState('');
  const [importMode, setImportMode] = useState<'load' | 'merge'>('load');
  const [importError, setImportError] = useState<string | null>(null);

  const showNotice = useCallback((msg: string) => {
    setStatusNotice(msg);
  }, []);

  useEffect(() => {
    if (!statusNotice) return;
    const t = window.setTimeout(() => setStatusNotice(null), 3500);
    return () => window.clearTimeout(t);
  }, [statusNotice]);

  // Measure canvas container cleanly
  useEffect(() => {
    const el = canvasBoxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let raf = 0;
    const update = () => {
      const w = Math.max(240, Math.round(el.clientWidth));
      const h = Math.max(220, Math.round(el.clientHeight));
      setCanvasSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    const ro = new ResizeObserver(() => {
      if (raf) window.cancelAnimationFrame(raf);
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        update();
      });
    });
    update();
    ro.observe(el);
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [viewMode]);

  const effectiveSelectedPrimitiveId = useMemo(() => {
    if (
      selectedPrimitiveId &&
      activeComposition.primitives.some((p) => p.id === selectedPrimitiveId)
    ) {
      return selectedPrimitiveId;
    }
    return activeComposition.primitives[0]?.id ?? null;
  }, [activeComposition.primitives, selectedPrimitiveId]);

  const selectedPrimitive = useMemo(
    () =>
      activeComposition.primitives.find(
        (p) => p.id === effectiveSelectedPrimitiveId
      ) ?? null,
    [activeComposition.primitives, effectiveSelectedPrimitiveId]
  );

  const hiddenGroupIds = useMemo(() => {
    const s = new Set<string>();
    for (const g of activeComposition.groups) {
      if (!g.visible) s.add(g.id);
    }
    return s;
  }, [activeComposition.groups]);

  const visiblePrimitives = useMemo(
    () =>
      activeComposition.primitives.filter(
        (p) => p.visible && (!p.groupId || !hiddenGroupIds.has(p.groupId))
      ),
    [activeComposition.primitives, hiddenGroupIds]
  );

  const symmetryPrimitives = useMemo(
    () =>
      activeComposition.primitives.filter(
        (p) => p.kind === 'symmetry_line' || p.kind === 'symmetry_plane'
      ),
    [activeComposition.primitives]
  );

  const symmetryPlanePrimitives = useMemo(
    () =>
      activeComposition.primitives.filter((p) => p.kind === 'symmetry_plane'),
    [activeComposition.primitives]
  );

  const [mirrorSymmetryId, setMirrorSymmetryId] = useState<string>('');
  const [selectedBindPlaneIds, setSelectedBindPlaneIds] = useState<string[]>([]);
  const [hovered3DPrimId, setHovered3DPrimId] = useState<string | null>(null);

  const effectiveBindPlaneIds = useMemo(() => {
    const validIds = new Set(symmetryPlanePrimitives.map((p) => p.id));
    const filtered = selectedBindPlaneIds.filter((id) => validIds.has(id));
    if (filtered.length > 0) return filtered;
    return symmetryPlanePrimitives[0] ? [symmetryPlanePrimitives[0].id] : [];
  }, [selectedBindPlaneIds, symmetryPlanePrimitives]);

  const effectiveMirrorSymmetryId = useMemo(() => {
    if (
      mirrorSymmetryId &&
      symmetryPrimitives.some((p) => p.id === mirrorSymmetryId)
    ) {
      return mirrorSymmetryId;
    }
    return symmetryPrimitives[0]?.id ?? '';
  }, [mirrorSymmetryId, symmetryPrimitives]);

  const gridConfig = useMemo(
    () =>
      computeGridConfig({
        zoom: pxPerMm,
        partMm: activeComposition.partMm || 10,
        moduleParts: activeComposition.moduleParts || 12,
        gridUnit,
        gridStepMode,
        manualStep: gridCustomStep,
      }),
    [
      activeComposition.moduleParts,
      activeComposition.partMm,
      gridCustomStep,
      gridStepMode,
      gridUnit,
      pxPerMm,
    ]
  );

  const chessboardConfig = useMemo(
    () =>
      computeChessboardConfig({
        zoom: pxPerMm,
        partMm: activeComposition.partMm || 10,
        moduleParts: activeComposition.moduleParts || 12,
      }),
    [activeComposition.moduleParts, activeComposition.partMm, pxPerMm]
  );

  const worldToScreen2D = useCallback(
    (wu: number, wv: number) => ({
      sx: canvasSize.w / 2 + (wu - viewCenter.u) * pxPerMm,
      sy: planeCfg.vIncreasesDown
        ? canvasSize.h / 2 + (wv - viewCenter.v) * pxPerMm
        : canvasSize.h / 2 - (wv - viewCenter.v) * pxPerMm,
    }),
    [canvasSize.h, canvasSize.w, planeCfg.vIncreasesDown, pxPerMm, viewCenter.u, viewCenter.v]
  );

  const screenToWorld2DRaw = useCallback(
    (sx: number, sy: number) => ({
      u: viewCenter.u + (sx - canvasSize.w / 2) / pxPerMm,
      v: planeCfg.vIncreasesDown
        ? viewCenter.v + (sy - canvasSize.h / 2) / pxPerMm
        : viewCenter.v - (sy - canvasSize.h / 2) / pxPerMm,
    }),
    [canvasSize.h, canvasSize.w, planeCfg.vIncreasesDown, pxPerMm, viewCenter.u, viewCenter.v]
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

  const snapPlanePoint = useCallback(
    (
      rawU: number,
      rawV: number,
      excludePrimId?: string | null
    ): { u: number; v: number; snappedToVertex: boolean } => {
      if (snapToPoints) {
        const thresholdMm = 10 / Math.max(0.1, pxPerMm);
        let bestDist = thresholdMm;
        let bestPt: { u: number; v: number } | null = null;
        for (const prim of visiblePrimitives) {
          if (excludePrimId && prim.id === excludePrimId) continue;
          for (const pt of getPrimitiveEditablePoints(prim)) {
            const proj = projectVec3ToPlane(pt, activePlane);
            const d = Math.hypot(proj.u - rawU, proj.v - rawV);
            if (d < bestDist) {
              bestDist = d;
              bestPt = { u: proj.u, v: proj.v };
            }
          }
        }
        // Also allow snapping to origin (0, 0)
        const dOrigin = Math.hypot(rawU, rawV);
        if (dOrigin < bestDist) {
          bestPt = { u: 0, v: 0 };
        }
        if (bestPt) {
          return {
            u: roundCompCoord(bestPt.u),
            v: roundCompCoord(bestPt.v),
            snappedToVertex: true,
          };
        }
      }

      if (snapToGrid) {
        const step = Math.max(0.5, gridConfig.minorStepMm);
        return {
          u: roundCompCoord(Math.round(rawU / step) * step),
          v: roundCompCoord(Math.round(rawV / step) * step),
          snappedToVertex: false,
        };
      }

      return {
        u: roundCompCoord(rawU),
        v: roundCompCoord(rawV),
        snappedToVertex: false,
      };
    },
    [
      activePlane,
      gridConfig.minorStepMm,
      pxPerMm,
      snapToGrid,
      snapToPoints,
      visiblePrimitives,
    ]
  );

  const fitViewportToComposition = useCallback(
    (plane: ViewMode = viewMode) => {
      if (plane === '3D') {
        let maxAbs = 180;
        for (const p of activeComposition.primitives) {
          for (const pt of getPrimitiveEditablePoints(p)) {
            maxAbs = Math.max(maxAbs, Math.abs(pt.x), Math.abs(pt.y), Math.abs(pt.z));
          }
        }
        const scale = Math.max(
          0.1,
          Math.min(4, Math.min(canvasSize.w, canvasSize.h) / (maxAbs * 2.8))
        );
        setOrbit3D({ yawDeg: -38, pitchDeg: 28, scale });
        return;
      }

      let minU = -140;
      let maxU = 140;
      let minV = -120;
      let maxV = 160;
      const pts: Vec3[] = [];
      for (const p of activeComposition.primitives) {
        pts.push(...getPrimitiveEditablePoints(p));
      }
      if (pts.length > 0) {
        minU = 0;
        maxU = 0;
        minV = 0;
        maxV = 0;
        for (const pt of pts) {
          const proj = projectVec3ToPlane(pt, plane);
          minU = Math.min(minU, proj.u);
          maxU = Math.max(maxU, proj.u);
          minV = Math.min(minV, proj.v);
          maxV = Math.max(maxV, proj.v);
        }
      }
      const spanU = Math.max(160, (maxU - minU) * 1.3 + 80);
      const spanV = Math.max(160, (maxV - minV) * 1.3 + 80);
      const nextPx = Math.max(
        0.08,
        Math.min(8, Math.min(canvasSize.w / spanU, canvasSize.h / spanV))
      );
      setViewCenter({
        u: (minU + maxU) * 0.5,
        v: (minV + maxV) * 0.5,
      });
      setPxPerMm(nextPx);
    },
    [activeComposition.primitives, canvasSize.h, canvasSize.w, viewMode]
  );

  // Add primitive helper
  const appendPrimitive = useCallback(
    (prim: CompositionPrimitive) => {
      commitComposition((prev) => ({
        ...prev,
        primitives: [...prev.primitives, prim],
      }));
      setSelectedPrimitiveId(prim.id);
    },
    [commitComposition]
  );

  const finalizePolylineDraft = useCallback(
    (closed = false) => {
      if (toolMode !== 'polyline' || draftPoints.length < 2) {
        setDraftPoints([]);
        return;
      }
      const count =
        activeComposition.primitives.filter((p) => p.kind === 'polyline').length + 1;
      appendPrimitive({
        id: makeCompositionId('prim'),
        kind: 'polyline',
        name: `Полилиния ${count}`,
        color: DEFAULT_PRIMITIVE_COLORS.polyline,
        tag: '',
        groupId: null,
        plane: activePlane,
        visible: true,
        locked: false,
        points: draftPoints.map(clampVec3),
        closed,
      });
      setDraftPoints([]);
    },
    [activeComposition.primitives, activePlane, appendPrimitive, draftPoints, toolMode]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';
      if (inInput) return;

      if (ev.key === 'Escape') {
        if (draftPoints.length > 0) {
          setDraftPoints([]);
          return;
        }
        setToolMode('select');
        return;
      }
      if (ev.key === 'Enter' && toolMode === 'polyline' && draftPoints.length >= 2) {
        ev.preventDefault();
        finalizePolylineDraft(false);
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [draftPoints.length, finalizePolylineDraft, handleRedo, handleUndo, toolMode]);

  // Drag state ref for vertex dragging, panning, and 3D orbiting
  const dragRef = useRef<
    | {
        kind: 'pan2d';
        moved: boolean;
        startX: number;
        startY: number;
        startCenter: { u: number; v: number };
      }
    | {
        kind: 'orbit3d';
        moved: boolean;
        startX: number;
        startY: number;
        startYaw: number;
        startPitch: number;
      }
    | {
        kind: 'handle';
        primId: string;
        handleKey: string;
        moved: boolean;
        startX: number;
        startY: number;
        snapshotBefore: SavedComposition;
      }
    | null
  >(null);
  const suppressClickRef = useRef(false);

  const handleSvgPointerDown = (ev: React.PointerEvent<SVGSVGElement>) => {
    if (viewMode === '3D') {
      dragRef.current = {
        kind: 'orbit3d',
        moved: false,
        startX: ev.clientX,
        startY: ev.clientY,
        startYaw: orbit3D.yawDeg,
        startPitch: orbit3D.pitchDeg,
      };
      return;
    }

    if (toolMode === 'pan' || ev.button === 1 || ev.altKey) {
      ev.preventDefault();
      dragRef.current = {
        kind: 'pan2d',
        moved: false,
        startX: ev.clientX,
        startY: ev.clientY,
        startCenter: { ...viewCenter },
      };
    }
  };

  const handleSvgPointerMove = (ev: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;

    if (viewMode === '3D') {
      if (drag?.kind === 'orbit3d') {
        const dx = ev.clientX - drag.startX;
        const dy = ev.clientY - drag.startY;
        if (!drag.moved && Math.hypot(dx, dy) > 3) drag.moved = true;
        setOrbit3D((prev) => ({
          ...prev,
          yawDeg: drag.startYaw + dx * 0.45,
          pitchDeg: Math.max(-85, Math.min(85, drag.startPitch + dy * 0.45)),
        }));
      } else {
        const scr3d = clientToScreen(ev.clientX, ev.clientY);
        setHovered3DPrimId(scr3d ? pickPrimitiveIn3D(scr3d.sx, scr3d.sy) : null);
      }
      return;
    }

    const scr = clientToScreen(ev.clientX, ev.clientY);
    if (scr) {
      const raw = screenToWorld2DRaw(scr.sx, scr.sy);
      const snapped = snapPlanePoint(
        raw.u,
        raw.v,
        drag?.kind === 'handle' ? drag.primId : null
      );
      setCursorWorld2D(snapped);
    }

    if (!drag) return;

    const dxPx = ev.clientX - drag.startX;
    const dyPx = ev.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dxPx, dyPx) > 3) {
      drag.moved = true;
    }

    if (drag.kind === 'pan2d') {
      const rect = ev.currentTarget.getBoundingClientRect();
      const sxRatio = rect.width > 0 ? canvasSize.w / rect.width : 1;
      const syRatio = rect.height > 0 ? canvasSize.h / rect.height : 1;
      setViewCenter({
        u: drag.startCenter.u - (dxPx * sxRatio) / pxPerMm,
        v: planeCfg.vIncreasesDown
          ? drag.startCenter.v - (dyPx * syRatio) / pxPerMm
          : drag.startCenter.v + (dyPx * syRatio) / pxPerMm,
      });
    } else if (drag.kind === 'handle' && scr) {
      const raw = screenToWorld2DRaw(scr.sx, scr.sy);
      const snapped = snapPlanePoint(raw.u, raw.v, drag.primId);
      setActiveComposition((prev) => {
        const nextPrims = prev.primitives.map((p) => {
          if (p.id !== drag.primId || p.locked) return p;
          const currentHandle = getPrimitiveHandleEntries(p).find(
            (h) => h.key === drag.handleKey
          );
          const thirdVal = currentHandle
            ? projectVec3ToPlane(currentHandle.point, activePlane).third
            : activeDepthMm;
          const nextPt = unprojectPlaneToVec3(
            activePlane,
            snapped.u,
            snapped.v,
            thirdVal
          );
          return applyHandleUpdate(p, drag.handleKey, nextPt);
        });
        return {
          ...prev,
          primitives: synchronizeCompositionSymmetry(nextPrims, drag.primId),
        };
      });
    }
  };

  const handleSvgPointerUp = () => {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.moved) {
      suppressClickRef.current = true;
      if (drag.kind === 'handle') {
        setUndoStack((u) => [...u.slice(-39), drag.snapshotBefore]);
        setRedoStack([]);
      }
    }
    dragRef.current = null;
  };

  const handleSvgWheel = (ev: React.WheelEvent<SVGSVGElement>) => {
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.15 : 1 / 1.15;
    if (viewMode === '3D') {
      setOrbit3D((prev) => ({
        ...prev,
        scale: Math.max(0.08, Math.min(8, prev.scale * factor)),
      }));
      return;
    }
    const scr = clientToScreen(ev.clientX, ev.clientY);
    if (!scr) return;
    const before = screenToWorld2DRaw(scr.sx, scr.sy);
    const nextPx = Math.max(0.05, Math.min(18, pxPerMm * factor));
    setPxPerMm(nextPx);
    setViewCenter({
      u: before.u - (scr.sx - canvasSize.w / 2) / nextPx,
      v: planeCfg.vIncreasesDown
        ? before.v - (scr.sy - canvasSize.h / 2) / nextPx
        : before.v + (scr.sy - canvasSize.h / 2) / nextPx,
    });
  };

  const handleSvgClick = (ev: React.MouseEvent<SVGSVGElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    const scr = clientToScreen(ev.clientX, ev.clientY);
    if (!scr) return;

    if (viewMode === '3D') {
      const hitId = pickPrimitiveIn3D(scr.sx, scr.sy);
      if (hitId) {
        setSelectedPrimitiveId(hitId);
        if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
          setCheckedPrimitiveIds((prev) =>
            prev.includes(hitId)
              ? prev.filter((id) => id !== hitId)
              : [...prev, hitId]
          );
        }
      }
      return;
    }

    if (toolMode === 'pan' || ev.altKey) return;
    const raw = screenToWorld2DRaw(scr.sx, scr.sy);

    if (toolMode === 'select') {
      // Hit-test primitives in active plane
      const hitTolMm = 12 / Math.max(0.1, pxPerMm);
      let bestId: string | null = null;
      let bestDist = hitTolMm;

      for (const prim of visiblePrimitives) {
        if (prim.kind === 'anchor' && prim.position) {
          const p = projectVec3ToPlane(prim.position, activePlane);
          const d = Math.hypot(raw.u - p.u, raw.v - p.v);
          if (d < bestDist) {
            bestDist = d;
            bestId = prim.id;
          }
        } else if (
          (prim.kind === 'segment' ||
            prim.kind === 'symmetry_line' ||
            prim.kind === 'construction_line') &&
          prim.p1 &&
          prim.p2
        ) {
          const a = projectVec3ToPlane(prim.p1, activePlane);
          const b = projectVec3ToPlane(prim.p2, activePlane);
          const d = distancePointToSegment2D(raw.u, raw.v, a.u, a.v, b.u, b.v);
          if (d < bestDist) {
            bestDist = d;
            bestId = prim.id;
          }
        } else if (prim.kind === 'curve') {
          const samples = sampleCompositionCurvePoints(prim, 18);
          for (let i = 1; i < samples.length; i++) {
            const a = projectVec3ToPlane(samples[i - 1], activePlane);
            const b = projectVec3ToPlane(samples[i], activePlane);
            const d = distancePointToSegment2D(raw.u, raw.v, a.u, a.v, b.u, b.v);
            if (d < bestDist) {
              bestDist = d;
              bestId = prim.id;
            }
          }
        } else if (prim.kind === 'polyline' && prim.points && prim.points.length >= 2) {
          const pts = prim.closed ? [...prim.points, prim.points[0]] : prim.points;
          for (let i = 1; i < pts.length; i++) {
            const a = projectVec3ToPlane(pts[i - 1], activePlane);
            const b = projectVec3ToPlane(pts[i], activePlane);
            const d = distancePointToSegment2D(raw.u, raw.v, a.u, a.v, b.u, b.v);
            if (d < bestDist) {
              bestDist = d;
              bestId = prim.id;
            }
          }
        } else if (prim.kind === 'circle' && prim.position) {
          const samples = sampleCompositionCirclePoints(prim, 24);
          for (let i = 1; i < samples.length; i++) {
            const a = projectVec3ToPlane(samples[i - 1], activePlane);
            const b = projectVec3ToPlane(samples[i], activePlane);
            const d = distancePointToSegment2D(raw.u, raw.v, a.u, a.v, b.u, b.v);
            if (d < bestDist) {
              bestDist = d;
              bestId = prim.id;
            }
          }
        } else if (prim.kind === 'dimension' && prim.points && prim.points.length >= 2) {
          for (let i = 1; i < prim.points.length; i++) {
            const a = projectVec3ToPlane(prim.points[i - 1], activePlane);
            const b = projectVec3ToPlane(prim.points[i], activePlane);
            const d = distancePointToSegment2D(raw.u, raw.v, a.u, a.v, b.u, b.v);
            if (d < bestDist) {
              bestDist = d;
              bestId = prim.id;
            }
          }
        } else if (prim.kind === 'symmetry_plane' && prim.position) {
          const p = projectVec3ToPlane(prim.position, activePlane);
          const half = (prim.sizeMm ?? 200) * 0.5;
          if (Math.abs(raw.u - p.u) <= half && Math.abs(raw.v - p.v) <= half) {
            bestId = prim.id;
            bestDist = 0;
          }
        }
      }

      if (bestId) {
        setSelectedPrimitiveId(bestId);
        if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
          setCheckedPrimitiveIds((prev) =>
            prev.includes(bestId)
              ? prev.filter((id) => id !== bestId)
              : [...prev, bestId]
          );
        }
      }
      return;
    }

    // Creation tools
    const snapped = snapPlanePoint(raw.u, raw.v);
    const clickVec = unprojectPlaneToVec3(
      activePlane,
      snapped.u,
      snapped.v,
      activeDepthMm
    );

    const nextIdx =
      activeComposition.primitives.filter((p) => p.kind === toolMode).length + 1;

    if (toolMode === 'anchor') {
      appendPrimitive({
        id: makeCompositionId('prim'),
        kind: 'anchor',
        name: `Точка привязки ${nextIdx}`,
        color: DEFAULT_PRIMITIVE_COLORS.anchor,
        tag: 'привязка',
        groupId: null,
        plane: activePlane,
        visible: true,
        locked: false,
        position: clickVec,
      });
      setDraftPoints([]);
      return;
    }

    if (toolMode === 'symmetry_plane') {
      const normal: Vec3 =
        symPlanePreset === 'XY'
          ? { x: 0, y: 0, z: 1 }
          : symPlanePreset === 'XZ'
            ? { x: 0, y: 1, z: 0 }
            : { x: 1, y: 0, z: 0 };
      appendPrimitive({
        id: makeCompositionId('prim'),
        kind: 'symmetry_plane',
        name: `Плоскость симметрии ${symPlanePreset}`,
        color: DEFAULT_PRIMITIVE_COLORS.symmetry_plane,
        tag: 'симметрия',
        groupId: null,
        plane: activePlane,
        visible: true,
        locked: false,
        position: clickVec,
        symmetryPlaneAxis: symPlanePreset,
        planeNormal: normal,
        sizeMm: symPlaneSizeMm,
      });
      setDraftPoints([]);
      return;
    }

    const nextDraft = [...draftPoints, clickVec];

    if (
      toolMode === 'segment' ||
      toolMode === 'symmetry_line' ||
      toolMode === 'construction_line'
    ) {
      if (nextDraft.length < 2) {
        setDraftPoints(nextDraft);
        return;
      }
      appendPrimitive({
        id: makeCompositionId('prim'),
        kind: toolMode,
        name: `${PRIMITIVE_KIND_LABELS[toolMode]} ${nextIdx}`,
        color: DEFAULT_PRIMITIVE_COLORS[toolMode],
        tag:
          toolMode === 'symmetry_line'
            ? 'симметрия'
            : toolMode === 'construction_line'
              ? 'построение'
              : '',
        groupId: null,
        plane: activePlane,
        visible: true,
        locked: false,
        p1: nextDraft[0],
        p2: nextDraft[1],
      });
      setDraftPoints([]);
      return;
    }

    if (toolMode === 'curve') {
      if (nextDraft.length < 3) {
        setDraftPoints(nextDraft);
        return;
      }
      appendPrimitive({
        id: makeCompositionId('prim'),
        kind: 'curve',
        name: `Кривая ${nextIdx}`,
        color: DEFAULT_PRIMITIVE_COLORS.curve,
        tag: 'кривая',
        groupId: null,
        plane: activePlane,
        visible: true,
        locked: false,
        p1: nextDraft[0],
        c1: nextDraft[1],
        p2: nextDraft[2],
      });
      setDraftPoints([]);
      return;
    }

    if (toolMode === 'circle') {
      if (nextDraft.length < 2) {
        setDraftPoints(nextDraft);
        return;
      }
      const r = Math.max(5, roundCompCoord(dist3D(nextDraft[0], nextDraft[1])));
      appendPrimitive({
        id: makeCompositionId('prim'),
        kind: 'circle',
        name: `Окружность ${nextIdx}`,
        color: DEFAULT_PRIMITIVE_COLORS.circle,
        tag: '',
        groupId: null,
        plane: activePlane,
        visible: true,
        locked: false,
        position: nextDraft[0],
        radiusMm: r,
        startAngleDeg: 0,
        endAngleDeg: 360,
      });
      setDraftPoints([]);
      return;
    }

    if (toolMode === 'polyline') {
      setDraftPoints(nextDraft);
      return;
    }

    if (toolMode === 'dimension') {
      const needed = dimensionKind === 'angle' ? 3 : 2;
      if (nextDraft.length < needed) {
        setDraftPoints(nextDraft);
        return;
      }
      appendPrimitive({
        id: makeCompositionId('prim'),
        kind: 'dimension',
        name:
          dimensionKind === 'length'
            ? `Размер длины ${nextIdx}`
            : dimensionKind === 'radius'
              ? `Размер радиуса ${nextIdx}`
              : `Размер угла ${nextIdx}`,
        color: DEFAULT_PRIMITIVE_COLORS.dimension,
        tag: 'размер',
        groupId: null,
        plane: activePlane,
        visible: true,
        locked: false,
        dimensionKind,
        points: nextDraft,
      });
      setDraftPoints([]);
    }
  };

  // Composition & Group operations
  const handleUpdateSelectedPrimitive = useCallback(
    (patch: Partial<CompositionPrimitive>) => {
      if (!effectiveSelectedPrimitiveId) return;
      commitComposition((prev) => {
        const nextPrims = prev.primitives.map((p) =>
          p.id === effectiveSelectedPrimitiveId ? { ...p, ...patch } : p
        );
        return {
          ...prev,
          primitives: synchronizeCompositionSymmetry(
            nextPrims,
            effectiveSelectedPrimitiveId
          ),
        };
      });
    },
    [commitComposition, effectiveSelectedPrimitiveId]
  );

  const handleBindSelectedToPlanes = useCallback(
    (planeIdsOverride?: string[], targetIdsOverride?: string[]) => {
      const planeIds = planeIdsOverride ?? effectiveBindPlaneIds;
      if (planeIds.length === 0) {
        showNotice('Добавьте хотя бы одну плоскость симметрии для привязки.');
        return;
      }
      const targetIds =
        targetIdsOverride ??
        (checkedPrimitiveIds.length > 0
          ? checkedPrimitiveIds
          : effectiveSelectedPrimitiveId
            ? [effectiveSelectedPrimitiveId]
            : []);
      if (targetIds.length === 0) {
        showNotice('Выделите один или несколько элементов для привязки к симметрии.');
        return;
      }
      let createdCount = 0;
      let boundCount = 0;
      commitComposition((prev) => {
        const res = bindPrimitivesToSymmetryPlanes(
          prev.primitives,
          targetIds,
          planeIds
        );
        createdCount = res.createdClones;
        boundCount = res.boundSources;
        if (boundCount === 0) return prev;
        return {
          ...prev,
          primitives: res.primitives,
        };
      });
      if (boundCount > 0) {
        showNotice(
          `Привязано элементов: ${boundCount} · создано синхронных клонов: ${createdCount}`
        );
      } else {
        showNotice('Выберите обычные примитивы (не оси и не плоскости симметрии).');
      }
    },
    [
      checkedPrimitiveIds,
      commitComposition,
      effectiveBindPlaneIds,
      effectiveSelectedPrimitiveId,
      showNotice,
    ]
  );

  const handleUnbindSymmetry = useCallback(
    (targetIds: string[], mode: 'keep_clones' | 'remove_clones') => {
      commitComposition((prev) => ({
        ...prev,
        primitives: unbindPrimitivesFromSymmetry(
          prev.primitives,
          targetIds,
          mode
        ),
      }));
      showNotice(
        mode === 'remove_clones'
          ? 'Симметрия отключена, клоны удалены.'
          : 'Связь симметрии снята; элементы теперь независимы.'
      );
    },
    [commitComposition, showNotice]
  );

  const handleMirrorSelected = useCallback(() => {
    const sym = activeComposition.primitives.find(
      (p) => p.id === effectiveMirrorSymmetryId
    );
    if (!sym) {
      showNotice('Добавьте линию или плоскость симметрии для отражения.');
      return;
    }
    const targetIds =
      checkedPrimitiveIds.length > 0
        ? checkedPrimitiveIds
        : effectiveSelectedPrimitiveId
          ? [effectiveSelectedPrimitiveId]
          : [];
    const targets = activeComposition.primitives.filter(
      (p) =>
        targetIds.includes(p.id) &&
        p.kind !== 'symmetry_line' &&
        p.kind !== 'symmetry_plane'
    );
    if (targets.length === 0) {
      showNotice('Выберите примитивы для зеркального отражения.');
      return;
    }
    const copies = targets.map((t) =>
      mirrorPrimitiveAcrossSymmetry(t, sym, makeCompositionId('prim'))
    );
    commitComposition((prev) => ({
      ...prev,
      primitives: [...prev.primitives, ...copies],
    }));
    setSelectedPrimitiveId(copies[0].id);
    showNotice(`Создано отражённых примитивов: ${copies.length}`);
  }, [
    activeComposition.primitives,
    checkedPrimitiveIds,
    commitComposition,
    effectiveMirrorSymmetryId,
    effectiveSelectedPrimitiveId,
    showNotice,
  ]);

  const handleCreateGroupFromChecked = useCallback(() => {
    const ids =
      checkedPrimitiveIds.length > 0
        ? checkedPrimitiveIds
        : effectiveSelectedPrimitiveId
          ? [effectiveSelectedPrimitiveId]
          : [];
    if (ids.length === 0) {
      showNotice('Отметьте один или несколько примитивов для объединения в группу.');
      return;
    }
    const gid = makeCompositionId('grp');
    const idx = activeComposition.groups.length + 1;
    const newGroup: CompositionGroup = {
      id: gid,
      name: `Группа ${idx}`,
      color: COMPOSITION_COLORS[(idx - 1) % COMPOSITION_COLORS.length],
      tag: '',
      visible: true,
    };
    const idSet = new Set(ids);
    commitComposition((prev) => ({
      ...prev,
      groups: [...prev.groups, newGroup],
      primitives: prev.primitives.map((p) =>
        idSet.has(p.id) ? { ...p, groupId: gid } : p
      ),
    }));
    setSelectedGroupId(gid);
    setCheckedPrimitiveIds([]);
    showNotice(`Группа «${newGroup.name}» создана (${ids.length} эл.).`);
  }, [
    activeComposition.groups.length,
    checkedPrimitiveIds,
    commitComposition,
    effectiveSelectedPrimitiveId,
    showNotice,
  ]);

  const handleApplyGroupStyleToMembers = useCallback(
    (grp: CompositionGroup) => {
      commitComposition((prev) => ({
        ...prev,
        primitives: prev.primitives.map((p) =>
          p.groupId === grp.id
            ? {
                ...p,
                color: grp.color,
                tag: grp.tag || p.tag,
              }
            : p
        ),
      }));
      showNotice(`Цвет и тег группы «${grp.name}» применены к её примитивам.`);
    },
    [commitComposition, showNotice]
  );

  const handleUngroup = useCallback(
    (gid: string) => {
      commitComposition((prev) => ({
        ...prev,
        groups: prev.groups.filter((g) => g.id !== gid),
        primitives: prev.primitives.map((p) =>
          p.groupId === gid ? { ...p, groupId: null } : p
        ),
      }));
      if (selectedGroupId === gid) setSelectedGroupId(null);
    },
    [commitComposition, selectedGroupId]
  );

  const handleSaveCurrent = useCallback(() => {
    const now = new Date().toISOString();
    const toSave: SavedComposition = {
      ...cloneComposition(activeComposition),
      id:
        activeComposition.id === 'comp-workspace-active'
          ? makeCompositionId('comp')
          : activeComposition.id,
      updatedAt: now,
    };
    setActiveComposition(toSave);
    setSavedCompositions((prev) => {
      const idx = prev.findIndex((c) => c.id === toSave.id);
      if (idx >= 0) {
        return prev.map((c, i) => (i === idx ? toSave : c));
      }
      return [toSave, ...prev];
    });
    showNotice(`Композиция «${toSave.name}» сохранена в библиотеку.`);
  }, [activeComposition, setActiveComposition, setSavedCompositions, showNotice]);

  const buildCompWithMetaDraft = useCallback(
    (base: SavedComposition, newId?: string): SavedComposition => {
      const now = new Date().toISOString();
      const sanitizedSource = sanitizeSourceInfo({
        urls: saveAsUrls,
        printed: saveAsPrinted,
      });
      const desc = saveAsDescription.trim();
      const sec = saveAsSection.trim().slice(0, 80);
      const diff = saveAsDiffFeature.trim().slice(0, 240);
      const auth = saveAsAuthor.trim().slice(0, 120);
      const {
        source: _s,
        description: _d,
        section: _sec,
        differentiatingFeature: _df,
        author: _a,
        ...rest
      } = cloneComposition(base);
      return {
        ...rest,
        id: newId ?? base.id,
        name: saveAsName.trim() || base.name,
        tag: saveAsTag.trim(),
        color: saveAsColor,
        ...(desc ? { description: desc } : {}),
        ...(sec ? { section: sec } : {}),
        ...(diff ? { differentiatingFeature: diff } : {}),
        ...(auth ? { author: auth } : {}),
        ...(sanitizedSource ? { source: sanitizedSource } : {}),
        updatedAt: now,
      };
    },
    [
      saveAsAuthor,
      saveAsColor,
      saveAsDescription,
      saveAsDiffFeature,
      saveAsName,
      saveAsPrinted,
      saveAsSection,
      saveAsTag,
      saveAsUrls,
    ]
  );

  const handleSaveToPcFolder = useCallback(
    async (comp: SavedComposition, jsonOverride?: string) => {
      const jsonText = jsonOverride ?? serializeCompositionJson(comp);
      const result = await saveJsonToPcFolder(jsonText, comp.name);
      if (result.status === 'saved_folder') {
        showNotice(
          `Сохранено в папку «${result.folderName}»: ${result.fileName}`
        );
      } else if (result.status === 'saved_picker') {
        showNotice(`Сохранено на ПК: ${result.fileName}`);
      } else if (result.status === 'downloaded') {
        showNotice(
          `Скачано: ${result.fileName} (браузер не разрешил прямой доступ к папке).`
        );
      }
      return result;
    },
    [showNotice]
  );

  const handleConfirmSaveAs = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const now = new Date().toISOString();
      const created: SavedComposition = {
        ...buildCompWithMetaDraft(activeComposition, makeCompositionId('comp')),
        name: saveAsName.trim() || `${activeComposition.name} (копия)`,
        createdAt: now,
        updatedAt: now,
      };
      if (saveDestination === 'session' || saveDestination === 'both') {
        setSavedCompositions((prev) => [created, ...prev]);
        setActiveComposition(created);
      }
      if (saveDestination === 'folder' || saveDestination === 'both') {
        const res = await handleSaveToPcFolder(created);
        if (res.status === 'cancelled' && saveDestination === 'folder') {
          return;
        }
      }
      setShowSaveAsModal(false);
      if (saveDestination === 'session') {
        showNotice(`Сохранена в библиотеку сессии: «${created.name}».`);
      } else if (saveDestination === 'both') {
        showNotice(
          `Сохранена «${created.name}» в библиотеку сессии и на ПК.`
        );
      }
    },
    [
      activeComposition,
      buildCompWithMetaDraft,
      handleSaveToPcFolder,
      saveAsName,
      saveDestination,
      setActiveComposition,
      setSavedCompositions,
      showNotice,
    ]
  );

  const handleNewComposition = useCallback(() => {
    const now = new Date().toISOString();
    const blank: SavedComposition = {
      id: makeCompositionId('comp'),
      name: `Композиция ${savedCompositions.length + 1}`,
      tag: '',
      color: '#0ea5e9',
      partMm: activeComposition.partMm || 10,
      moduleParts: activeComposition.moduleParts || 12,
      primitives: [],
      groups: [],
      createdAt: now,
      updatedAt: now,
    };
    commitComposition(blank);
    setSelectedPrimitiveId(null);
    setSelectedGroupId(null);
    setCheckedPrimitiveIds([]);
    setDraftPoints([]);
  }, [
    activeComposition.moduleParts,
    activeComposition.partMm,
    commitComposition,
    savedCompositions.length,
  ]);

  const handleMergeCompositionIntoActive = useCallback(
    (incoming: SavedComposition) => {
      commitComposition((prev) =>
        mergeCompositions(prev, incoming, mergeOffset)
      );
      showNotice(
        `Композиция «${incoming.name}» объединена с текущей (+${incoming.primitives.length} прим.).`
      );
      setRightTab('contents');
    },
    [commitComposition, mergeOffset, showNotice]
  );

  const handleSendToSweep = useCallback(
    (target: SweepTarget) => {
      if (target === 'sweep') {
        const pathResult = extractCompositionPaths(activeComposition.primitives, {
          normalizeToAnchor,
        });
        const flatResult = extractCompositionTrajectoryPoints(
          activeComposition.primitives,
          {
            normalizeToAnchor,
            curveSamples: 64,
          }
        );
        if (pathResult.paths.length === 0) {
          showNotice(
            pathResult.warnings[0] ||
              'Добавьте хотя бы один отрезок, кривую, полилинию или дугу для траектории.'
          );
          return false;
        }
        setThreeDState((prev) => ({
          ...prev,
          operator: 'sweep',
          sweep: {
            ...prev.sweep,
            pathKind: 'composition',
            customPoints: flatResult.points.length >= 2 ? flatResult.points : prev.sweep.customPoints,
            compositionName: activeComposition.name,
            compositionPaths: pathResult.paths.map((p) => ({
              id: p.id,
              name: p.name,
              kind: p.kind,
              color: p.color,
              points: p.points,
              curveSpec: p.curveSpec,
              closed: p.closed,
              profileKey: null,
              profileAttached: true,
              sweepEnabled: true,
              offsetXMm: 0,
              offsetYMm: 0,
              angleDeg: 0,
              visible: true,
            })),
            selectedPathId: pathResult.paths[0]?.id ?? null,
            primaryPathHidden: false,
          },
        }));
        showNotice(
          `Передано в 3D: ${pathResult.paths.length} отд. путей (${pathResult.totalPointsCount} точек, ${pathResult.totalLengthMm} мм).`
        );
        return true;
      }

      const extracted = extractCompositionTrajectoryPoints(
        activeComposition.primitives,
        {
          normalizeToAnchor,
          curveSamples: 20,
        }
      );
      if (extracted.points.length < 2) {
        showNotice(
          extracted.warnings[0] ||
            'Добавьте хотя бы один отрезок, кривую, полилинию или дугу для траектории.'
        );
        return false;
      }

      setThreeDState((prev) => {
        if (target === 'hybrid') {
          return {
            ...prev,
            operator: 'hybrid',
            hybrid: {
              ...prev.hybrid,
              sweepPathKind: 'custom',
              sweepCustomPoints: extracted.points,
            },
          };
        }
        return {
          ...prev,
          operator: 'opening',
          opening: {
            ...prev.opening,
            pathKind: 'custom',
            customPoints: extracted.points,
          },
        };
      });
      showNotice(
        `Траектория (${extracted.points.length} точек, ${extracted.totalLengthMm} мм) передана в 3D.`
      );
      return true;
    },
    [
      activeComposition.name,
      activeComposition.primitives,
      normalizeToAnchor,
      setThreeDState,
      showNotice,
    ]
  );

  const exportJsonText = useMemo(() => {
    if (exportScope === 'all') {
      return serializeCompositionsBundleJson(savedCompositions);
    }
    if (exportScope === 'target' && exportTargetComp) {
      return serializeCompositionJson(buildCompWithMetaDraft(exportTargetComp));
    }
    return serializeCompositionJson(buildCompWithMetaDraft(activeComposition));
  }, [
    activeComposition,
    buildCompWithMetaDraft,
    exportScope,
    exportTargetComp,
    savedCompositions,
  ]);

  const handleImportSubmit = useCallback(() => {
    const parsed = parseCompositionJson(importText);
    if (parsed.error || parsed.compositions.length === 0) {
      setImportError(parsed.error || 'Не удалось распознать композицию.');
      return;
    }

    if (importMode === 'merge') {
      commitComposition((prev) => {
        let acc = prev;
        for (const comp of parsed.compositions) {
          acc = mergeCompositions(acc, comp, mergeOffset);
        }
        return acc;
      });
      showNotice(
        `Импортировано и объединено композиций: ${parsed.compositions.length}.`
      );
    } else {
      const fresh = parsed.compositions.map((c) => ({
        ...c,
        id: makeCompositionId('comp'),
        updatedAt: new Date().toISOString(),
      }));
      setSavedCompositions((prev) => [...fresh, ...prev]);
      commitComposition(fresh[0]);
      setSelectedPrimitiveId(fresh[0].primitives[0]?.id ?? null);
      showNotice(`Загружена композиция «${fresh[0].name}».`);
    }

    setImportError(null);
    setImportText('');
    setShowImportModal(false);
  }, [
    commitComposition,
    importMode,
    importText,
    mergeOffset,
    setSavedCompositions,
    showNotice,
  ]);

  const handleImportFileChange = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImportText(reader.result);
        setImportError(null);
      }
    };
    reader.readAsText(file);
  };

  // Grid lines & ticks for 2D orthographic view
  const gridRenderData = useMemo(() => {
    if (viewMode === '3D') return null;
    const halfW = canvasSize.w / 2 / pxPerMm;
    const halfH = canvasSize.h / 2 / pxPerMm;
    const minU = viewCenter.u - halfW;
    const maxU = viewCenter.u + halfW;
    const minV = viewCenter.v - halfH;
    const maxV = viewCenter.v + halfH;

    const minor = gridConfig.minorStepMm;
    const major = gridConfig.majorStepMm;

    const uLines: Array<{ pos: number; world: number; isMajor: boolean }> = [];
    const vLines: Array<{ pos: number; world: number; isMajor: boolean }> = [];
    const maxLines = 140;

    const startU = Math.floor(minU / minor) * minor;
    let c = 0;
    for (let u = startU; u <= maxU && c < maxLines; u += minor, c++) {
      const pos = canvasSize.w / 2 + (u - viewCenter.u) * pxPerMm;
      const ratio = u / major;
      const isMajor = Math.abs(ratio - Math.round(ratio)) < 1e-4;
      uLines.push({ pos, world: u, isMajor });
    }

    const startV = Math.floor(minV / minor) * minor;
    c = 0;
    for (let v = startV; v <= maxV && c < maxLines; v += minor, c++) {
      const pos = planeCfg.vIncreasesDown
        ? canvasSize.h / 2 + (v - viewCenter.v) * pxPerMm
        : canvasSize.h / 2 - (v - viewCenter.v) * pxPerMm;
      const ratio = v / major;
      const isMajor = Math.abs(ratio - Math.round(ratio)) < 1e-4;
      vLines.push({ pos, world: v, isMajor });
    }

    const uTicks: Array<{ pos: number; label: string }> = [];
    const startUTick = Math.floor(minU / major) * major;
    c = 0;
    for (let u = startUTick; u <= maxU && c < 40; u += major, c++) {
      const pos = canvasSize.w / 2 + (u - viewCenter.u) * pxPerMm;
      if (pos >= 0 && pos <= canvasSize.w) {
        uTicks.push({
          pos,
          label: formatGridAxisLabel(
            u,
            major,
            gridUnit,
            activeComposition.partMm || 10,
            activeComposition.moduleParts || 12
          ),
        });
      }
    }

    const vTicks: Array<{ pos: number; label: string }> = [];
    const startVTick = Math.floor(minV / major) * major;
    c = 0;
    for (let v = startVTick; v <= maxV && c < 40; v += major, c++) {
      const pos = planeCfg.vIncreasesDown
        ? canvasSize.h / 2 + (v - viewCenter.v) * pxPerMm
        : canvasSize.h / 2 - (v - viewCenter.v) * pxPerMm;
      if (pos >= 0 && pos <= canvasSize.h) {
        vTicks.push({
          pos,
          label: formatGridAxisLabel(
            v,
            major,
            gridUnit,
            activeComposition.partMm || 10,
            activeComposition.moduleParts || 12
          ),
        });
      }
    }

    const chessCells: Array<{ x: number; y: number; w: number; h: number }> = [];
    if (showChessboard && chessboardConfig.cellPx >= 6) {
      const cell = chessboardConfig.cellMm;
      const cStartU = Math.floor(minU / cell) * cell;
      const cStartV = Math.floor(minV / cell) * cell;
      let count = 0;
      for (let u = cStartU; u <= maxU && count < 1200; u += cell) {
        const iu = Math.round(u / cell);
        for (let v = cStartV; v <= maxV && count < 1200; v += cell) {
          const iv = Math.round(v / cell);
          if (((iu + iv) & 1) === 0) {
            const p0 = worldToScreen2D(u, v);
            const p1 = worldToScreen2D(u + cell, v + cell);
            chessCells.push({
              x: Math.min(p0.sx, p1.sx),
              y: Math.min(p0.sy, p1.sy),
              w: Math.abs(p1.sx - p0.sx),
              h: Math.abs(p1.sy - p0.sy),
            });
          }
          count++;
        }
      }
    }

    return { uLines, vLines, uTicks, vTicks, chessCells };
  }, [
    activeComposition.moduleParts,
    activeComposition.partMm,
    canvasSize.h,
    canvasSize.w,
    chessboardConfig.cellMm,
    chessboardConfig.cellPx,
    gridConfig.majorStepMm,
    gridConfig.minorStepMm,
    gridUnit,
    planeCfg.vIncreasesDown,
    pxPerMm,
    showChessboard,
    viewCenter.u,
    viewCenter.v,
    viewMode,
    worldToScreen2D,
  ]);

  const filteredPresetLibrary = useMemo(() => {
    const q = librarySearch.trim().toLowerCase();
    const list = DEFAULT_COMPOSITION_TEMPLATES.map(
      (tpl) => savedCompositions.find((c) => c.id === tpl.id) ?? tpl
    );
    if (!q) return list;
    return list.filter((c) => c.name.toLowerCase().includes(q));
  }, [librarySearch, savedCompositions]);

  const filteredUserLibrary = useMemo(() => {
    const q = librarySearch.trim().toLowerCase();
    const list = savedCompositions.filter(
      (c) => !DEFAULT_TEMPLATE_ID_SET.has(c.id)
    );
    if (!q) return list;
    return list.filter((c) => c.name.toLowerCase().includes(q));
  }, [librarySearch, savedCompositions]);

  const filteredLibrary = useMemo(() => {
    const q = librarySearch.trim().toLowerCase();
    if (!q) return savedCompositions;
    return savedCompositions.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.tag.toLowerCase().includes(q) ||
        (c.description?.toLowerCase().includes(q) ?? false)
    );
  }, [librarySearch, savedCompositions]);

  const gridOpacity = Math.max(0.15, Math.min(1, gridBrightness / 100));
  const origin2D = worldToScreen2D(0, 0);

  const trajectoryPreview = useMemo(
    () =>
      extractCompositionTrajectoryPoints(activeComposition.primitives, {
        normalizeToAnchor,
        curveSamples: 16,
      }),
    [activeComposition.primitives, normalizeToAnchor]
  );

  // Selected group helper
  const selectedGroup = useMemo(
    () =>
      activeComposition.groups.find((g) => g.id === selectedGroupId) ?? null,
    [activeComposition.groups, selectedGroupId]
  );

  // 3D Target center for orbit view
  const target3D = useMemo<Vec3>(() => {
    const pts: Vec3[] = [];
    for (const p of visiblePrimitives) {
      pts.push(...getPrimitiveEditablePoints(p));
    }
    if (pts.length === 0) return { x: 0, y: 0, z: 0 };
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (const pt of pts) {
      sx += pt.x;
      sy += pt.y;
      sz += pt.z;
    }
    return { x: sx / pts.length, y: sy / pts.length, z: sz / pts.length };
  }, [visiblePrimitives]);

  const pickPrimitiveIn3D = useCallback(
    (sx: number, sy: number): string | null => {
      const p3 = (pt: Vec3) =>
        project3DToScreen(
          pt,
          target3D,
          orbit3D.yawDeg,
          orbit3D.pitchDeg,
          orbit3D.scale,
          canvasSize.w,
          canvasSize.h
        );

      let bestAnchorId: string | null = null;
      let bestAnchorDist = 14;
      let bestWireId: string | null = null;
      let bestWireDist = 12;
      let planeFillHitId: string | null = null;
      let planeFillDepth = -Infinity;

      for (const prim of visiblePrimitives) {
        if (prim.kind === 'anchor' && prim.position) {
          const s = p3(prim.position);
          const d = Math.hypot(sx - s.sx, sy - s.sy);
          if (d <= bestAnchorDist) {
            bestAnchorDist = d;
            bestAnchorId = prim.id;
          }
        } else if (
          (prim.kind === 'segment' ||
            prim.kind === 'symmetry_line' ||
            prim.kind === 'construction_line') &&
          prim.p1 &&
          prim.p2
        ) {
          const a = p3(prim.p1);
          const b = p3(prim.p2);
          const d = distancePointToSegment2D(sx, sy, a.sx, a.sy, b.sx, b.sy);
          if (d < bestWireDist) {
            bestWireDist = d;
            bestWireId = prim.id;
          }
        } else if (prim.kind === 'curve' && prim.p1 && prim.p2) {
          const pts = sampleCompositionCurvePoints(prim, 20).map(p3);
          for (let i = 1; i < pts.length; i++) {
            const d = distancePointToSegment2D(
              sx,
              sy,
              pts[i - 1].sx,
              pts[i - 1].sy,
              pts[i].sx,
              pts[i].sy
            );
            if (d < bestWireDist) {
              bestWireDist = d;
              bestWireId = prim.id;
            }
          }
        } else if (
          prim.kind === 'polyline' &&
          prim.points &&
          prim.points.length >= 2
        ) {
          const seq = (
            prim.closed ? [...prim.points, prim.points[0]] : prim.points
          ).map(p3);
          for (let i = 1; i < seq.length; i++) {
            const d = distancePointToSegment2D(
              sx,
              sy,
              seq[i - 1].sx,
              seq[i - 1].sy,
              seq[i].sx,
              seq[i].sy
            );
            if (d < bestWireDist) {
              bestWireDist = d;
              bestWireId = prim.id;
            }
          }
        } else if (prim.kind === 'circle' && prim.position) {
          const pts = sampleCompositionCirclePoints(prim, 28).map(p3);
          for (let i = 1; i < pts.length; i++) {
            const d = distancePointToSegment2D(
              sx,
              sy,
              pts[i - 1].sx,
              pts[i - 1].sy,
              pts[i].sx,
              pts[i].sy
            );
            if (d < bestWireDist) {
              bestWireDist = d;
              bestWireId = prim.id;
            }
          }
        } else if (
          prim.kind === 'dimension' &&
          prim.points &&
          prim.points.length >= 2
        ) {
          const pts = prim.points.map(p3);
          for (let i = 1; i < pts.length; i++) {
            const d = distancePointToSegment2D(
              sx,
              sy,
              pts[i - 1].sx,
              pts[i - 1].sy,
              pts[i].sx,
              pts[i].sy
            );
            if (d < bestWireDist) {
              bestWireDist = d;
              bestWireId = prim.id;
            }
          }
        } else if (prim.kind === 'symmetry_plane' && prim.position) {
          const corners = getSymmetryPlaneCorners3D(prim).map(p3);
          for (let i = 0; i < corners.length; i++) {
            const a = corners[i];
            const b = corners[(i + 1) % corners.length];
            const d = distancePointToSegment2D(sx, sy, a.sx, a.sy, b.sx, b.sy);
            if (d <= 9 && d < bestWireDist) {
              bestWireDist = d;
              bestWireId = prim.id;
            }
          }
          if (pointInPolygon2D(sx, sy, corners)) {
            const avgDepth =
              corners.reduce((acc, c) => acc + c.depth, 0) / corners.length;
            if (avgDepth > planeFillDepth) {
              planeFillDepth = avgDepth;
              planeFillHitId = prim.id;
            }
          }
        }
      }

      return bestAnchorId ?? bestWireId ?? planeFillHitId;
    },
    [
      canvasSize.h,
      canvasSize.w,
      orbit3D.pitchDeg,
      orbit3D.scale,
      orbit3D.yawDeg,
      target3D,
      visiblePrimitives,
    ]
  );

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
            className="hover:text-slate-900 dark:hover:text-neutral-100 transition-colors whitespace-nowrap shrink-0"
          >
            Построение примитива
          </Link>
          <Link
            href="/composition"
            className="text-slate-900 dark:text-neutral-50 font-semibold whitespace-nowrap shrink-0"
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
            href="/3d"
            onClick={(e) => {
              if (!handleSendToSweep(sweepTarget)) {
                e.preventDefault();
              }
            }}
            className="px-3 py-1.5 sm:py-2 text-xs font-semibold bg-slate-900 dark:bg-neutral-50 text-white dark:text-neutral-950 rounded-md hover:bg-slate-800 dark:hover:bg-neutral-200 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
          >
            <Send className="w-3.5 h-3.5" />
            <span>В траекторию (3D)</span>
          </Link>
        </div>
      </header>

      {/* Secondary Action Bar */}
      <div className="shrink-0 bg-white dark:bg-neutral-900 border-b border-slate-200 dark:border-neutral-800 px-4 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleNewComposition}
            className="px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            <span>Новая</span>
          </button>
          <button
            type="button"
            onClick={handleSaveCurrent}
            className="px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Сохранить</span>
          </button>
          <button
            type="button"
            onClick={() => {
              populateMetaDraftFromComp(activeComposition);
              setSaveAsName(`${activeComposition.name} (копия)`);
              setSaveDestination('session');
              setShowSaveAsModal(true);
            }}
            className="px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>Сохранить как...</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void handleSaveToPcFolder(activeComposition);
            }}
            className="px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>В папку на ПК</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setImportError(null);
              setShowImportModal(true);
            }}
            className="px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Импорт JSON</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setExportScope('active');
              setExportTargetComp(null);
              populateMetaDraftFromComp(activeComposition);
              setCopiedJson(false);
              setShowExportModal(true);
            }}
            className="px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Экспорт JSON</span>
          </button>

          {statusNotice && (
            <span
              role="status"
              className="ml-2 text-xs text-emerald-700 dark:text-emerald-400 font-medium"
            >
              {statusNotice}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-600 dark:text-neutral-300">
            <input
              type="checkbox"
              checked={normalizeToAnchor}
              onChange={(e) => setNormalizeToAnchor(e.target.checked)}
              className="accent-amber-600"
            />
            <span>От точки привязки</span>
          </label>
          <select
            aria-label="Целевой оператор 3D для траектории"
            value={sweepTarget}
            onChange={(e) => setSweepTarget(e.target.value as SweepTarget)}
            className="px-2 py-1 rounded border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
          >
            <option value="sweep">Протяжка (траектория)</option>
            <option value="hybrid">Комбинированный</option>
            <option value="opening">Проем</option>
          </select>
          <Link
            href="/3d"
            onClick={(e) => {
              if (!handleSendToSweep(sweepTarget)) {
                e.preventDefault();
              }
            }}
            className="px-2.5 py-1.5 text-xs font-semibold rounded bg-amber-600 text-white hover:bg-amber-700 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Импортировать в траекторию протяжки</span>
          </Link>
        </div>
      </div>

      {/* Main 3-Column Studio Workspace */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Left Sidebar: Drafting Tools & Composition Library */}
        <aside className="w-full lg:w-[300px] shrink-0 bg-white dark:bg-neutral-900 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-neutral-800 flex flex-col min-h-0">
          <div className="shrink-0 grid grid-cols-2 border-b border-slate-200 dark:border-neutral-800 text-xs font-medium">
            <button
              type="button"
              aria-pressed={leftTab === 'tools'}
              onClick={() => setLeftTab('tools')}
              className={`py-2.5 px-2 text-center border-b-2 transition-colors cursor-pointer truncate ${
                leftTab === 'tools'
                  ? 'border-amber-600 text-slate-900 dark:text-neutral-50 font-semibold'
                  : 'border-transparent text-slate-500 dark:text-neutral-400 hover:text-slate-800 dark:hover:text-neutral-200'
              }`}
            >
              Инструменты
            </button>
            <button
              type="button"
              aria-pressed={leftTab === 'library'}
              onClick={() => setLeftTab('library')}
              className={`py-2.5 px-2 text-center border-b-2 transition-colors cursor-pointer truncate ${
                leftTab === 'library'
                  ? 'border-amber-600 text-slate-900 dark:text-neutral-50 font-semibold'
                  : 'border-transparent text-slate-500 dark:text-neutral-400 hover:text-slate-800 dark:hover:text-neutral-200'
              }`}
            >
              Библиотека композиций
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {leftTab === 'tools' ? (
          <>
          <section className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-neutral-400">
              Примитивы и инструменты
            </h2>
            <div className="grid grid-cols-2 gap-1.5">
              {TOOL_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = toolMode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    title={item.hint}
                    onClick={() => {
                      setToolMode(item.id);
                      setDraftPoints([]);
                    }}
                    className={`px-2 py-1.5 rounded border text-xs flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-amber-600 text-white border-amber-600 font-semibold'
                        : 'bg-slate-50 dark:bg-neutral-950 text-slate-700 dark:text-neutral-300 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {toolMode === 'dimension' && (
              <div className="p-2 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-1.5 text-xs">
                <div className="font-medium text-slate-700 dark:text-neutral-200">
                  Тип размерной линии
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      ['length', 'Длина'],
                      ['radius', 'Радиус'],
                      ['angle', 'Угол'],
                    ] as const
                  ).map(([dk, lbl]) => (
                    <button
                      key={dk}
                      type="button"
                      aria-pressed={dimensionKind === dk}
                      onClick={() => {
                        setDimensionKind(dk);
                        setDraftPoints([]);
                      }}
                      className={`py-1 px-1.5 rounded border text-[11px] cursor-pointer ${
                        dimensionKind === dk
                          ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                          : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-800'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {toolMode === 'symmetry_plane' && (
              <div className="p-2 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-1.5 text-xs">
                <div className="font-medium text-slate-700 dark:text-neutral-200">
                  Ориентация плоскости симметрии
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(['ZY', 'XY', 'XZ'] as const).map((ax) => (
                    <button
                      key={ax}
                      type="button"
                      aria-pressed={symPlanePreset === ax}
                      onClick={() => setSymPlanePreset(ax)}
                      className={`py-1 px-1.5 rounded border text-[11px] font-mono cursor-pointer ${
                        symPlanePreset === ax
                          ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                          : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-800'
                      }`}
                    >
                      {ax}
                    </button>
                  ))}
                </div>
                <label className="flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-neutral-400">Размер (мм)</span>
                  <input
                    type="number"
                    min={40}
                    max={2000}
                    step={20}
                    value={symPlaneSizeMm}
                    onChange={(e) =>
                      setSymPlaneSizeMm(Math.max(40, Number(e.target.value) || 200))
                    }
                    className="w-20 px-1.5 py-0.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-mono text-xs"
                  />
                </label>
              </div>
            )}
          </section>

          {/* Depth of active plane & Mirror action */}
          <section className="pt-3 border-t border-slate-200 dark:border-neutral-800 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-700 dark:text-neutral-200">
                Глубина по {planeCfg.thirdLabel} (мм)
              </span>
              <input
                type="number"
                step={10}
                aria-label={`Глубина по оси ${planeCfg.thirdLabel} (мм)`}
                value={activeDepthMm}
                onChange={(e) => setActiveDepthMm(roundCompCoord(Number(e.target.value) || 0))}
                className="w-24 px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 font-mono tabular-nums"
              />
            </div>

            <div className="space-y-2 pt-1">
              <div className="font-medium text-slate-700 dark:text-neutral-200 flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
                <span>Привязка к плоскости симметрии</span>
              </div>
              {symmetryPlanePrimitives.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="space-y-1">
                    {symmetryPlanePrimitives.map((sp) => {
                      const checked = effectiveBindPlaneIds.includes(sp.id);
                      return (
                        <label
                          key={sp.id}
                          className="flex items-center gap-1.5 text-[11px] cursor-pointer text-slate-700 dark:text-neutral-300"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedBindPlaneIds((prev) => {
                                const base =
                                  prev.length > 0 ? prev : effectiveBindPlaneIds;
                                if (e.target.checked) {
                                  return Array.from(new Set([...base, sp.id]));
                                }
                                return base.filter((id) => id !== sp.id);
                              });
                            }}
                            className="accent-purple-600"
                          />
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: sp.color }}
                          />
                          <span className="truncate">{sp.name}</span>
                        </label>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleBindSelectedToPlanes()}
                    className="w-full px-2.5 py-1.5 rounded bg-purple-600 text-white hover:bg-purple-700 text-xs font-semibold cursor-pointer"
                  >
                    Привязать к плоскостям
                    {checkedPrimitiveIds.length > 0
                      ? ` (${checkedPrimitiveIds.length})`
                      : ''}
                  </button>
                  <p className="text-[10px] text-slate-500 dark:text-neutral-400 leading-snug">
                    Создаётся синхронный клон (для 2 плоскостей — 3 клона). Все изменения элемента или клона синхронизируются.
                  </p>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-neutral-400">
                  Добавьте плоскость симметрии, чтобы создавать синхронные клоны.
                </p>
              )}
            </div>

            <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-neutral-800/80">
              <div className="font-medium text-slate-700 dark:text-neutral-200">
                Разовое отражение (без связи)
              </div>
              {symmetryPrimitives.length > 0 ? (
                <div className="flex gap-1.5">
                  <select
                    aria-label="Ось или плоскость симметрии для отражения"
                    value={effectiveMirrorSymmetryId}
                    onChange={(e) => setMirrorSymmetryId(e.target.value)}
                    className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                  >
                    {symmetryPrimitives.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleMirrorSelected}
                    className="px-2.5 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Отразить
                  </button>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-neutral-400">
                  Добавьте линию или плоскость симметрии, чтобы отражать примитивы в 3D.
                </p>
              )}
            </div>
          </section>

          {/* Grid, Units & Snap Settings (Чертеж parity) */}
          <section className="pt-3 border-t border-slate-200 dark:border-neutral-800 space-y-2.5 text-xs">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-neutral-400">
              Сетка и единицы чертежа
            </h2>

            <div className="grid grid-cols-2 gap-1">
              {(
                [
                  ['mm', 'Миллиметры'],
                  ['parts', 'Парты'],
                ] as const
              ).map(([u, lbl]) => (
                <button
                  key={u}
                  type="button"
                  aria-pressed={gridUnit === u}
                  onClick={() => setGridUnit(u)}
                  className={`py-1 px-2 rounded border text-[11px] cursor-pointer ${
                    gridUnit === u
                      ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                      : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5">
                <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                  1 парта (мм)
                </span>
                <input
                  type="number"
                  min={0.5}
                  step={0.5}
                  value={activeComposition.partMm}
                  onChange={(e) => {
                    const val = Math.max(0.5, Number(e.target.value) || 10);
                    commitComposition((prev) => ({ ...prev, partMm: val }));
                  }}
                  className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 font-mono"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                  Парт в модуле
                </span>
                <select
                  value={activeComposition.moduleParts}
                  onChange={(e) =>
                    commitComposition((prev) => ({
                      ...prev,
                      moduleParts: Number(e.target.value) === 18 ? 18 : 12,
                    }))
                  }
                  className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 font-mono"
                >
                  <option value={12}>12</option>
                  <option value={18}>18</option>
                </select>
              </label>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-slate-600 dark:text-neutral-400">Шаг сетки</span>
                <span className="font-mono text-[11px] text-slate-700 dark:text-neutral-300">
                  {gridConfig.minorStepDisplay}
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setGridStepMode('auto')}
                  className={`px-2 py-0.5 rounded border text-[11px] cursor-pointer ${
                    gridStepMode === 'auto'
                      ? 'bg-amber-600 text-white border-amber-600 font-semibold'
                      : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                  }`}
                >
                  Авто
                </button>
                {(gridUnit === 'mm' ? [5, 10, 20, 50] : [0.5, 1, 2, 6]).map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => {
                      setGridStepMode('manual');
                      setGridCustomStep(val);
                    }}
                    className={`px-2 py-0.5 rounded border font-mono text-[11px] cursor-pointer ${
                      gridStepMode === 'manual' && gridCustomStep === val
                        ? 'bg-amber-600 text-white border-amber-600 font-semibold'
                        : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                    }`}
                  >
                    {val}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                aria-pressed={snapToGrid}
                onClick={() => setSnapToGrid((v) => !v)}
                className={`px-2 py-1 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                  snapToGrid
                    ? 'bg-sky-600 text-white border-sky-600 font-medium'
                    : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                }`}
              >
                <Magnet className="w-3 h-3" />
                <span>К сетке</span>
              </button>
              <button
                type="button"
                aria-pressed={snapToPoints}
                onClick={() => setSnapToPoints((v) => !v)}
                className={`px-2 py-1 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                  snapToPoints
                    ? 'bg-sky-600 text-white border-sky-600 font-medium'
                    : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                }`}
              >
                <Crosshair className="w-3 h-3" />
                <span>К точкам</span>
              </button>
              <button
                type="button"
                aria-pressed={showRulers}
                onClick={() => setShowRulers((v) => !v)}
                className={`px-2 py-1 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                  showRulers
                    ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-medium'
                    : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                }`}
              >
                <Ruler className="w-3 h-3" />
                <span>Линейки</span>
              </button>
              <button
                type="button"
                aria-pressed={showChessboard}
                onClick={() => setShowChessboard((v) => !v)}
                className={`px-2 py-1 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                  showChessboard
                    ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-medium'
                    : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                }`}
              >
                <span>Шахматка</span>
              </button>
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
          </section>
          </>
          ) : (
          <section aria-label="Библиотека композиций" className="space-y-3 text-xs">
            <input
              type="text"
              aria-label="Поиск в библиотеке композиций"
              placeholder="Поиск по имени..."
              value={librarySearch}
              onChange={(e) => setLibrarySearch(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
            />

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={handleSaveCurrent}
                className="px-2 py-1.5 rounded bg-amber-600 text-white hover:bg-amber-700 text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Save className="w-3 h-3 shrink-0" />
                <span>В сессию</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleSaveToPcFolder(activeComposition);
                }}
                className="px-2 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <FolderOpen className="w-3 h-3 shrink-0" />
                <span>В папку ПК</span>
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-neutral-400">
                Предустановленные · {filteredPresetLibrary.length}
              </div>
              {filteredPresetLibrary.length === 0 ? (
                <div className="text-[11px] text-slate-400 dark:text-neutral-500 py-1">
                  Нет совпадений среди предустановленных.
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredPresetLibrary.map((comp) => (
                    <div
                      key={`preset-${comp.id}`}
                      className="p-2.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-1.5"
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: comp.color }}
                        />
                        <span className="font-semibold truncate">{comp.name}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-neutral-400">
                        {comp.section ? `${comp.section} · ` : ''}
                        Примитивов: {comp.primitives.length}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            commitComposition(cloneComposition(comp));
                            setSelectedPrimitiveId(comp.primitives[0]?.id ?? null);
                            showNotice(`Открыта композиция «${comp.name}».`);
                          }}
                          className="px-2 py-1 rounded bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 text-[11px] font-medium cursor-pointer"
                        >
                          Открыть
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMergeCompositionIntoActive(comp)}
                          className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 text-[11px] font-medium cursor-pointer"
                        >
                          Объединить
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void handleSaveToPcFolder(comp);
                          }}
                          title="Сохранить в папку на ПК"
                          aria-label={`Сохранить на ПК ${comp.name}`}
                          className="p-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer ml-auto"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-neutral-800 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-neutral-400">
                  Сохранённые и импорт · {filteredUserLibrary.length}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setImportError(null);
                    setShowImportModal(true);
                  }}
                  className="text-[11px] text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                >
                  + Импорт
                </button>
              </div>
              {filteredUserLibrary.length === 0 ? (
                <div className="text-[11px] text-slate-400 dark:text-neutral-500 py-1">
                  {librarySearch.trim()
                    ? 'Нет совпадений среди сохранённых.'
                    : 'Пока нет сохранённых или импортированных композиций.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredUserLibrary.map((comp) => (
                    <div
                      key={`user-${comp.id}`}
                      className="p-2.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-1.5"
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: comp.color }}
                        />
                        <span className="font-semibold truncate">{comp.name}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-neutral-400">
                        {comp.section ? `${comp.section} · ` : ''}
                        {comp.tag ? `${comp.tag} · ` : ''}
                        Примитивов: {comp.primitives.length}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            commitComposition(cloneComposition(comp));
                            setSelectedPrimitiveId(comp.primitives[0]?.id ?? null);
                            showNotice(`Открыта композиция «${comp.name}».`);
                          }}
                          className="px-2 py-1 rounded bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 text-[11px] font-medium cursor-pointer"
                        >
                          Открыть
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMergeCompositionIntoActive(comp)}
                          className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 text-[11px] font-medium cursor-pointer"
                        >
                          Объединить
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void handleSaveToPcFolder(comp);
                          }}
                          title="Сохранить в папку на ПК"
                          aria-label={`Сохранить на ПК ${comp.name}`}
                          className="p-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setSavedCompositions((prev) =>
                              prev.filter((c) => c.id !== comp.id)
                            )
                          }
                          aria-label={`Удалить из библиотеки ${comp.name}`}
                          className="p-1 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer ml-auto"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
          )}
          </div>
        </aside>

        {/* Center Viewport: Projection Switcher + Drafting Canvas / 3D View */}
        <main className="flex-1 min-w-0 flex flex-col bg-slate-100 dark:bg-neutral-950">
          {/* Top Projection & Zoom Bar */}
          <div className="shrink-0 px-3 py-2 bg-white dark:bg-neutral-900 border-b border-slate-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Выбор проекции чертежа композиции"
              className="flex flex-wrap items-center gap-1"
            >
              {PROJECTION_MODES.map((m) => {
                const active = viewMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setViewMode(m.id);
                      setDraftPoints([]);
                    }}
                    className={`px-2.5 py-1 rounded border text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-amber-600 text-white border-amber-600 font-semibold'
                        : 'bg-slate-50 dark:bg-neutral-950 text-slate-700 dark:text-neutral-300 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={undoStack.length === 0}
                onClick={handleUndo}
                title="Отменить (Ctrl+Z)"
                aria-label="Отменить действие"
                className="p-1.5 rounded border border-slate-200 dark:border-neutral-800 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={redoStack.length === 0}
                onClick={handleRedo}
                title="Повторить (Ctrl+Shift+Z)"
                aria-label="Повторить действие"
                className="p-1.5 rounded border border-slate-200 dark:border-neutral-800 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
              <span className="mx-1 h-4 w-px bg-slate-200 dark:bg-neutral-800" />
              <button
                type="button"
                onClick={() =>
                  viewMode === '3D'
                    ? setOrbit3D((p) => ({
                        ...p,
                        scale: Math.max(0.08, p.scale / 1.25),
                      }))
                    : setPxPerMm((p) => Math.max(0.05, p / 1.25))
                }
                aria-label="Отдалить"
                className="p-1.5 rounded border border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  viewMode === '3D'
                    ? setOrbit3D((p) => ({
                        ...p,
                        scale: Math.min(8, p.scale * 1.25),
                      }))
                    : setPxPerMm((p) => Math.min(18, p * 1.25))
                }
                aria-label="Приблизить"
                className="p-1.5 rounded border border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => fitViewportToComposition(viewMode)}
                className="px-2 py-1 rounded border border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800 text-xs inline-flex items-center gap-1 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Вписать</span>
              </button>
              {viewMode === '3D' && (
                <button
                  type="button"
                  onClick={() =>
                    setOrbit3D((p) => ({ ...p, yawDeg: -38, pitchDeg: 28 }))
                  }
                  className="px-2 py-1 rounded border border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800 text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Изометрия</span>
                </button>
              )}
            </div>
          </div>

          {/* Multi-step creation prompt bar */}
          {draftPoints.length > 0 && viewMode !== '3D' && (
            <div className="shrink-0 px-3 py-1.5 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-900 flex items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
              <span>
                Построение: <strong>{PRIMITIVE_KIND_LABELS[toolMode as CompositionPrimitiveKind] ?? toolMode}</strong> · точек выбрано: {draftPoints.length}
              </span>
              <div className="flex items-center gap-1.5">
                {toolMode === 'polyline' && draftPoints.length >= 2 && (
                  <>
                    <button
                      type="button"
                      onClick={() => finalizePolylineDraft(false)}
                      className="px-2 py-0.5 rounded bg-amber-600 text-white font-medium cursor-pointer"
                    >
                      Завершить
                    </button>
                    {draftPoints.length >= 3 && (
                      <button
                        type="button"
                        onClick={() => finalizePolylineDraft(true)}
                        className="px-2 py-0.5 rounded bg-emerald-600 text-white font-medium cursor-pointer"
                      >
                        Замкнуть
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setDraftPoints([])}
                  className="px-2 py-0.5 rounded border border-amber-300 dark:border-amber-800 cursor-pointer"
                >
                  Отмена
                </button>
              </div>
            </div>
          )}

          {/* Main SVG Drafting Viewport (Orthographic or 3D) */}
          <div
            className={`flex-1 min-h-[340px] relative ${
              viewMode !== '3D' && showRulers
                ? 'grid grid-cols-[44px_1fr] grid-rows-[24px_1fr]'
                : 'flex flex-col'
            }`}
          >
            {viewMode !== '3D' && showRulers && gridRenderData && (
              <>
                <div className="border-r border-b border-slate-200 dark:border-neutral-800 bg-slate-100 dark:bg-neutral-900 flex items-center justify-center text-[10px] font-mono font-semibold text-slate-600 dark:text-neutral-300 select-none">
                  {planeCfg.label}
                </div>
                <div className="border-b border-slate-200 dark:border-neutral-800 bg-slate-100 dark:bg-neutral-900 overflow-hidden select-none">
                  <svg
                    viewBox={`0 0 ${canvasSize.w} 24`}
                    preserveAspectRatio="none"
                    className="w-full h-full block"
                  >
                    {gridRenderData.uTicks.map((t, i) => (
                      <g key={i}>
                        <line
                          x1={t.pos}
                          y1={16}
                          x2={t.pos}
                          y2={24}
                          stroke="currentColor"
                          className="text-slate-400 dark:text-neutral-600"
                        />
                        <text
                          x={t.pos + 3}
                          y={12}
                          fontSize={10}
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
                <div className="border-r border-slate-200 dark:border-neutral-800 bg-slate-100 dark:bg-neutral-900 overflow-hidden select-none">
                  <svg
                    viewBox={`0 0 44 ${canvasSize.h}`}
                    preserveAspectRatio="none"
                    className="w-full h-full block"
                  >
                    {gridRenderData.vTicks.map((t, i) => (
                      <g key={i}>
                        <line
                          x1={36}
                          y1={t.pos}
                          x2={44}
                          y2={t.pos}
                          stroke="currentColor"
                          className="text-slate-400 dark:text-neutral-600"
                        />
                        <text
                          x={33}
                          y={t.pos + 3}
                          textAnchor="end"
                          fontSize={10}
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

            <div
              ref={canvasBoxRef}
              className="relative flex-1 w-full h-full overflow-hidden bg-slate-50 dark:bg-neutral-950"
            >
              <svg
                ref={svgRef}
                viewBox={`0 0 ${canvasSize.w} ${canvasSize.h}`}
                onPointerDown={handleSvgPointerDown}
                onPointerMove={handleSvgPointerMove}
                onPointerUp={handleSvgPointerUp}
                onPointerCancel={handleSvgPointerUp}
                onPointerLeave={() => {
                  setCursorWorld2D(null);
                  setHovered3DPrimId(null);
                }}
                onClick={handleSvgClick}
                onWheel={handleSvgWheel}
                role="img"
                aria-label={
                  viewMode === '3D'
                    ? 'Пространственный 3D-вид композиции'
                    : `Чертеж композиции в проекции ${planeCfg.fullTitle}`
                }
                className={`w-full h-full block select-none ${
                  viewMode === '3D'
                    ? hovered3DPrimId
                      ? 'cursor-pointer'
                      : 'cursor-grab active:cursor-grabbing'
                    : toolMode === 'pan'
                      ? 'cursor-grab active:cursor-grabbing'
                      : toolMode === 'select'
                        ? 'cursor-default'
                        : 'cursor-crosshair'
                }`}
              >
                {viewMode !== '3D' && gridRenderData ? (
                  <>
                    {/* Optional Chessboard */}
                    {showChessboard &&
                      gridRenderData.chessCells.map((cell, idx) => (
                        <rect
                          key={`cb-${idx}`}
                          x={cell.x}
                          y={cell.y}
                          width={cell.w}
                          height={cell.h}
                          fill={
                            viewportTheme === 'dark'
                              ? 'rgba(255,255,255,0.03)'
                              : 'rgba(15,23,42,0.035)'
                          }
                        />
                      ))}

                    {/* Grid Lines */}
                    {gridRenderData.uLines.map((gl, i) => (
                      <line
                        key={`gu-${i}`}
                        x1={gl.pos}
                        y1={0}
                        x2={gl.pos}
                        y2={canvasSize.h}
                        stroke="currentColor"
                        className={
                          gl.isMajor
                            ? 'text-slate-300 dark:text-neutral-700'
                            : 'text-slate-200 dark:text-neutral-800'
                        }
                        strokeOpacity={gl.isMajor ? gridOpacity : gridOpacity * 0.5}
                        strokeWidth={gl.isMajor ? 1 : 0.6}
                      />
                    ))}
                    {gridRenderData.vLines.map((gl, i) => (
                      <line
                        key={`gv-${i}`}
                        x1={0}
                        y1={gl.pos}
                        x2={canvasSize.w}
                        y2={gl.pos}
                        stroke="currentColor"
                        className={
                          gl.isMajor
                            ? 'text-slate-300 dark:text-neutral-700'
                            : 'text-slate-200 dark:text-neutral-800'
                        }
                        strokeOpacity={gl.isMajor ? gridOpacity : gridOpacity * 0.5}
                        strokeWidth={gl.isMajor ? 1 : 0.6}
                      />
                    ))}

                    {/* Origin Colored Axes */}
                    <line
                      x1={origin2D.sx}
                      y1={0}
                      x2={origin2D.sx}
                      y2={canvasSize.h}
                      stroke={planeCfg.vColor}
                      strokeWidth={1.3}
                      strokeOpacity={0.7}
                    />
                    <line
                      x1={0}
                      y1={origin2D.sy}
                      x2={canvasSize.w}
                      y2={origin2D.sy}
                      stroke={planeCfg.hColor}
                      strokeWidth={1.3}
                      strokeOpacity={0.7}
                    />

                    {/* Primitives in 2D orthographic projection */}
                    {visiblePrimitives.map((prim) => {
                      const isSel = prim.id === effectiveSelectedPrimitiveId;
                      const strokeW = isSel ? 3 : 2;
                      const toScreen = (pt: Vec3) => {
                        const pr = projectVec3ToPlane(pt, activePlane);
                        return worldToScreen2D(pr.u, pr.v);
                      };

                      if (
                        (prim.kind === 'segment' ||
                          prim.kind === 'symmetry_line' ||
                          prim.kind === 'construction_line') &&
                        prim.p1 &&
                        prim.p2
                      ) {
                        const s1 = toScreen(prim.p1);
                        const s2 = toScreen(prim.p2);
                        const dash =
                          prim.kind === 'symmetry_line'
                            ? '9 4 2 4'
                            : prim.kind === 'construction_line'
                              ? '5 4'
                              : undefined;
                        return (
                          <g key={prim.id}>
                            <line
                              x1={s1.sx}
                              y1={s1.sy}
                              x2={s2.sx}
                              y2={s2.sy}
                              stroke={prim.color}
                              strokeWidth={
                                prim.kind === 'construction_line' ? 1.5 : strokeW
                              }
                              strokeDasharray={dash}
                              strokeLinecap="round"
                            />
                            {isSel && (
                              <line
                                x1={s1.sx}
                                y1={s1.sy}
                                x2={s2.sx}
                                y2={s2.sy}
                                stroke="#ffffff"
                                strokeOpacity={0.4}
                                strokeWidth={6}
                              />
                            )}
                          </g>
                        );
                      }

                      if (prim.kind === 'curve' && prim.p1 && prim.p2) {
                        const dAttr = buildCurveSvgPath(prim, toScreen) ?? '';
                        const s1 = toScreen(prim.p1);
                        const sc1 = prim.c1 ? toScreen(prim.c1) : null;
                        const sc2 = prim.c2 ? toScreen(prim.c2) : null;
                        const s2 = toScreen(prim.p2);
                        return (
                          <g key={prim.id}>
                            {isSel && sc1 && (
                              <>
                                <line
                                  x1={s1.sx}
                                  y1={s1.sy}
                                  x2={sc1.sx}
                                  y2={sc1.sy}
                                  stroke="#94a3b8"
                                  strokeDasharray="3 3"
                                  strokeWidth={1}
                                />
                                <line
                                  x1={sc2 ? sc2.sx : sc1.sx}
                                  y1={sc2 ? sc2.sy : sc1.sy}
                                  x2={s2.sx}
                                  y2={s2.sy}
                                  stroke="#94a3b8"
                                  strokeDasharray="3 3"
                                  strokeWidth={1}
                                />
                              </>
                            )}
                            <path
                              d={dAttr}
                              fill="none"
                              stroke={prim.color}
                              strokeWidth={strokeW}
                              strokeLinecap="round"
                            />
                          </g>
                        );
                      }

                      if (
                        prim.kind === 'polyline' &&
                        prim.points &&
                        prim.points.length >= 2
                      ) {
                        const pts = prim.closed
                          ? [...prim.points, prim.points[0]]
                          : prim.points;
                        const ptsStr = pts
                          .map((pt) => {
                            const s = toScreen(pt);
                            return `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
                          })
                          .join(' ');
                        return (
                          <polyline
                            key={prim.id}
                            points={ptsStr}
                            fill="none"
                            stroke={prim.color}
                            strokeWidth={strokeW}
                            strokeLinejoin="round"
                            strokeLinecap="round"
                          />
                        );
                      }

                      if (prim.kind === 'circle' && prim.position) {
                        const dAttr = buildCircleArcSvgPath(prim, toScreen) ?? '';
                        const sc = toScreen(prim.position);
                        return (
                          <g key={prim.id}>
                            <path
                              d={dAttr}
                              fill="none"
                              stroke={prim.color}
                              strokeWidth={strokeW}
                            />
                            <circle
                              cx={sc.sx}
                              cy={sc.sy}
                              r={3}
                              fill={prim.color}
                            />
                          </g>
                        );
                      }

                      if (prim.kind === 'anchor' && prim.position) {
                        const s = toScreen(prim.position);
                        return (
                          <g key={prim.id}>
                            <circle
                              cx={s.sx}
                              cy={s.sy}
                              r={isSel ? 8 : 6}
                              fill="none"
                              stroke={prim.color}
                              strokeWidth={2}
                            />
                            <line
                              x1={s.sx - 10}
                              y1={s.sy}
                              x2={s.sx + 10}
                              y2={s.sy}
                              stroke={prim.color}
                              strokeWidth={1.5}
                            />
                            <line
                              x1={s.sx}
                              y1={s.sy - 10}
                              x2={s.sx}
                              y2={s.sy + 10}
                              stroke={prim.color}
                              strokeWidth={1.5}
                            />
                            <text
                              x={s.sx + 11}
                              y={s.sy - 8}
                              fontSize={10}
                              fill={prim.color}
                              fontWeight={600}
                            >
                              {prim.name}
                            </text>
                          </g>
                        );
                      }

                      if (prim.kind === 'symmetry_plane' && prim.position) {
                        const s = toScreen(prim.position);
                        const halfPx = ((prim.sizeMm ?? 200) * 0.5) * pxPerMm;
                        const axis = prim.symmetryPlaneAxis ?? 'ZY';
                        if (axis === activePlane) {
                          return (
                            <g key={prim.id}>
                              <rect
                                x={s.sx - halfPx}
                                y={s.sy - halfPx}
                                width={halfPx * 2}
                                height={halfPx * 2}
                                fill={prim.color}
                                fillOpacity={0.1}
                                stroke={prim.color}
                                strokeDasharray="6 4"
                                strokeWidth={isSel ? 2 : 1.2}
                              />
                              <text
                                x={s.sx + 6}
                                y={s.sy - 6}
                                fontSize={10}
                                fill={prim.color}
                              >
                                {prim.name}
                              </text>
                            </g>
                          );
                        }
                        // Edge view of perpendicular symmetry plane
                        const isVerticalInView =
                          (activePlane === 'XZ' && axis === 'ZY') ||
                          (activePlane === 'XY' && axis === 'ZY') ||
                          (activePlane === 'ZY' && axis === 'XY');
                        return (
                          <g key={prim.id}>
                            <line
                              x1={isVerticalInView ? s.sx : s.sx - halfPx}
                              y1={isVerticalInView ? s.sy - halfPx : s.sy}
                              x2={isVerticalInView ? s.sx : s.sx + halfPx}
                              y2={isVerticalInView ? s.sy + halfPx : s.sy}
                              stroke={prim.color}
                              strokeDasharray="10 4 2 4"
                              strokeWidth={isSel ? 2.6 : 1.8}
                            />
                            <text
                              x={s.sx + 6}
                              y={s.sy - 6}
                              fontSize={10}
                              fill={prim.color}
                            >
                              {prim.name}
                            </text>
                          </g>
                        );
                      }

                      if (
                        prim.kind === 'dimension' &&
                        prim.points &&
                        prim.points.length >= 2
                      ) {
                        const dim = computeDimensionMeasurement(prim);
                        const ptsScreen = prim.points.map(toScreen);
                        const labelScreen = dim
                          ? toScreen(dim.anchorCenter)
                          : ptsScreen[0];
                        return (
                          <g key={prim.id}>
                            {ptsScreen.map((sp, i) => {
                              if (i === 0) return null;
                              const prevSp = ptsScreen[i - 1];
                              return (
                                <line
                                  key={i}
                                  x1={prevSp.sx}
                                  y1={prevSp.sy}
                                  x2={sp.sx}
                                  y2={sp.sy}
                                  stroke={prim.color}
                                  strokeWidth={1.6}
                                />
                              );
                            })}
                            {ptsScreen.map((sp, i) => (
                              <circle
                                key={`dp-${i}`}
                                cx={sp.sx}
                                cy={sp.sy}
                                r={3}
                                fill={prim.color}
                              />
                            ))}
                            {dim && (
                              <g>
                                <rect
                                  x={labelScreen.sx - 28}
                                  y={labelScreen.sy - 17}
                                  width={56}
                                  height={15}
                                  rx={3}
                                  fill={
                                    viewportTheme === 'dark'
                                      ? 'rgba(17,24,39,0.88)'
                                      : 'rgba(255,255,255,0.92)'
                                  }
                                  stroke={prim.color}
                                  strokeWidth={0.8}
                                />
                                <text
                                  x={labelScreen.sx}
                                  y={labelScreen.sy - 6}
                                  textAnchor="middle"
                                  fontSize={10}
                                  fontFamily="monospace"
                                  fill={prim.color}
                                  fontWeight={600}
                                >
                                  {dim.labelMm}
                                </text>
                              </g>
                            )}
                          </g>
                        );
                      }

                      return null;
                    })}

                    {/* Vertex Handles for Selected Primitive (Draggable) */}
                    {selectedPrimitive &&
                      !selectedPrimitive.locked &&
                      getPrimitiveHandleEntries(selectedPrimitive).map((h) => {
                        const proj = projectVec3ToPlane(h.point, activePlane);
                        const s = worldToScreen2D(proj.u, proj.v);
                        const fillCol = getHandleColor(
                          h.key,
                          selectedPrimitive.color
                        );
                        return (
                          <circle
                            key={`${selectedPrimitive.id}-${h.key}`}
                            cx={s.sx}
                            cy={s.sy}
                            r={5.5}
                            fill={fillCol}
                            stroke="#ffffff"
                            strokeWidth={1.8}
                            className="cursor-move"
                            onPointerDown={(ev) => {
                              ev.stopPropagation();
                              dragRef.current = {
                                kind: 'handle',
                                primId: selectedPrimitive.id,
                                handleKey: h.key,
                                moved: false,
                                startX: ev.clientX,
                                startY: ev.clientY,
                                snapshotBefore: cloneComposition(activeComposition),
                              };
                            }}
                          />
                        );
                      })}

                    {/* Rubber-band preview during multi-click tool creation */}
                    {draftPoints.length > 0 && cursorWorld2D && (
                      <g>
                        {draftPoints.map((pt, i) => {
                          const pr = projectVec3ToPlane(pt, activePlane);
                          const s = worldToScreen2D(pr.u, pr.v);
                          return (
                            <circle
                              key={`draft-${i}`}
                              cx={s.sx}
                              cy={s.sy}
                              r={4}
                              fill="#f59e0b"
                              stroke="#ffffff"
                              strokeWidth={1.5}
                            />
                          );
                        })}
                        {(() => {
                          const cursorScreen = worldToScreen2D(
                            cursorWorld2D.u,
                            cursorWorld2D.v
                          );
                          if (toolMode === 'circle' && draftPoints.length === 1) {
                            const pr = projectVec3ToPlane(draftPoints[0], activePlane);
                            const sc = worldToScreen2D(pr.u, pr.v);
                            const rPx = Math.hypot(
                              cursorScreen.sx - sc.sx,
                              cursorScreen.sy - sc.sy
                            );
                            return (
                              <circle
                                cx={sc.sx}
                                cy={sc.sy}
                                r={Math.max(1, rPx)}
                                fill="none"
                                stroke="#f59e0b"
                                strokeDasharray="5 4"
                                strokeWidth={1.8}
                              />
                            );
                          }
                          if (toolMode === 'curve' && draftPoints.length === 2) {
                            const p0r = projectVec3ToPlane(draftPoints[0], activePlane);
                            const p1r = projectVec3ToPlane(draftPoints[1], activePlane);
                            const s0 = worldToScreen2D(p0r.u, p0r.v);
                            const s1 = worldToScreen2D(p1r.u, p1r.v);
                            return (
                              <path
                                d={`M ${s0.sx.toFixed(2)} ${s0.sy.toFixed(2)} Q ${s1.sx.toFixed(2)} ${s1.sy.toFixed(2)} ${cursorScreen.sx.toFixed(2)} ${cursorScreen.sy.toFixed(2)}`}
                                fill="none"
                                stroke="#f59e0b"
                                strokeDasharray="5 4"
                                strokeWidth={1.8}
                              />
                            );
                          }
                          const pts = [
                            ...draftPoints.map((pt) => {
                              const pr = projectVec3ToPlane(pt, activePlane);
                              return worldToScreen2D(pr.u, pr.v);
                            }),
                            cursorScreen,
                          ]
                            .map((s) => `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`)
                            .join(' ');
                          return (
                            <polyline
                              points={pts}
                              fill="none"
                              stroke="#f59e0b"
                              strokeDasharray="5 4"
                              strokeWidth={1.8}
                            />
                          );
                        })()}
                      </g>
                    )}

                    {/* Snap highlight ring */}
                    {cursorWorld2D && toolMode !== 'select' && toolMode !== 'pan' && (
                      <circle
                        cx={worldToScreen2D(cursorWorld2D.u, cursorWorld2D.v).sx}
                        cy={worldToScreen2D(cursorWorld2D.u, cursorWorld2D.v).sy}
                        r={cursorWorld2D.snappedToVertex ? 7 : 3.5}
                        fill="none"
                        stroke={
                          cursorWorld2D.snappedToVertex ? '#10b981' : '#f59e0b'
                        }
                        strokeWidth={1.8}
                        pointerEvents="none"
                      />
                    )}
                  </>
                ) : (
                  /* Interactive 3D Spatial Projection Viewport */
                  <g>
                    {/* 3D Floor Grid on Y = 0 */}
                    {[-200, -100, 0, 100, 200].map((val) => {
                      const a = project3DToScreen(
                        { x: val, y: 0, z: -200 },
                        target3D,
                        orbit3D.yawDeg,
                        orbit3D.pitchDeg,
                        orbit3D.scale,
                        canvasSize.w,
                        canvasSize.h
                      );
                      const b = project3DToScreen(
                        { x: val, y: 0, z: 200 },
                        target3D,
                        orbit3D.yawDeg,
                        orbit3D.pitchDeg,
                        orbit3D.scale,
                        canvasSize.w,
                        canvasSize.h
                      );
                      const c = project3DToScreen(
                        { x: -200, y: 0, z: val },
                        target3D,
                        orbit3D.yawDeg,
                        orbit3D.pitchDeg,
                        orbit3D.scale,
                        canvasSize.w,
                        canvasSize.h
                      );
                      const d = project3DToScreen(
                        { x: 200, y: 0, z: val },
                        target3D,
                        orbit3D.yawDeg,
                        orbit3D.pitchDeg,
                        orbit3D.scale,
                        canvasSize.w,
                        canvasSize.h
                      );
                      return (
                        <g key={`grid3d-${val}`} opacity={0.35}>
                          <line
                            x1={a.sx}
                            y1={a.sy}
                            x2={b.sx}
                            y2={b.sy}
                            stroke="#64748b"
                            strokeWidth={val === 0 ? 1.2 : 0.7}
                          />
                          <line
                            x1={c.sx}
                            y1={c.sy}
                            x2={d.sx}
                            y2={d.sy}
                            stroke="#64748b"
                            strokeWidth={val === 0 ? 1.2 : 0.7}
                          />
                        </g>
                      );
                    })}

                    {/* 3D Origin Axes */}
                    {(
                      [
                        [{ x: 0, y: 0, z: 0 }, { x: 140, y: 0, z: 0 }, '#dc2626', 'X'],
                        [{ x: 0, y: 0, z: 0 }, { x: 0, y: 140, z: 0 }, '#2563eb', 'Y'],
                        [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 140 }, '#16a34a', 'Z'],
                      ] as const
                    ).map(([p0, p1, col, lbl]) => {
                      const s0 = project3DToScreen(
                        p0,
                        target3D,
                        orbit3D.yawDeg,
                        orbit3D.pitchDeg,
                        orbit3D.scale,
                        canvasSize.w,
                        canvasSize.h
                      );
                      const s1 = project3DToScreen(
                        p1,
                        target3D,
                        orbit3D.yawDeg,
                        orbit3D.pitchDeg,
                        orbit3D.scale,
                        canvasSize.w,
                        canvasSize.h
                      );
                      return (
                        <g key={lbl}>
                          <line
                            x1={s0.sx}
                            y1={s0.sy}
                            x2={s1.sx}
                            y2={s1.sy}
                            stroke={col}
                            strokeWidth={1.8}
                          />
                          <text
                            x={s1.sx + 4}
                            y={s1.sy}
                            fontSize={11}
                            fontWeight={700}
                            fill={col}
                          >
                            {lbl}
                          </text>
                        </g>
                      );
                    })}

                    {/* 3D Primitives */}
                    {visiblePrimitives.map((prim) => {
                      const p3 = (pt: Vec3) =>
                        project3DToScreen(
                          pt,
                          target3D,
                          orbit3D.yawDeg,
                          orbit3D.pitchDeg,
                          orbit3D.scale,
                          canvasSize.w,
                          canvasSize.h
                        );
                      const isSel = prim.id === effectiveSelectedPrimitiveId;
                      const isChecked = checkedPrimitiveIds.includes(prim.id);
                      const isHovered = prim.id === hovered3DPrimId;
                      const highlightHalo = isSel
                        ? '#f59e0b'
                        : isChecked
                          ? '#a855f7'
                          : isHovered
                            ? '#ffffff'
                            : null;

                      if (
                        (prim.kind === 'segment' ||
                          prim.kind === 'symmetry_line' ||
                          prim.kind === 'construction_line') &&
                        prim.p1 &&
                        prim.p2
                      ) {
                        const a = p3(prim.p1);
                        const b = p3(prim.p2);
                        return (
                          <g key={prim.id}>
                            {highlightHalo && (
                              <line
                                x1={a.sx}
                                y1={a.sy}
                                x2={b.sx}
                                y2={b.sy}
                                stroke={highlightHalo}
                                strokeOpacity={isSel || isChecked ? 0.45 : 0.3}
                                strokeWidth={isSel ? 7 : 6}
                                strokeLinecap="round"
                              />
                            )}
                            <line
                              x1={a.sx}
                              y1={a.sy}
                              x2={b.sx}
                              y2={b.sy}
                              stroke={prim.color}
                              strokeWidth={isSel || isChecked ? 3.2 : isHovered ? 2.8 : 2}
                              strokeDasharray={
                                prim.kind === 'symmetry_line'
                                  ? '8 4 2 4'
                                  : prim.kind === 'construction_line'
                                    ? '4 4'
                                    : undefined
                              }
                            />
                          </g>
                        );
                      }

                      if (prim.kind === 'curve' && prim.p1 && prim.p2) {
                        const d = buildCurveSvgPath(prim, p3) ?? '';
                        return (
                          <g key={prim.id}>
                            {highlightHalo && (
                              <path
                                d={d}
                                fill="none"
                                stroke={highlightHalo}
                                strokeOpacity={isSel || isChecked ? 0.45 : 0.3}
                                strokeWidth={isSel ? 7 : 6}
                                strokeLinecap="round"
                              />
                            )}
                            <path
                              d={d}
                              fill="none"
                              stroke={prim.color}
                              strokeWidth={isSel || isChecked ? 3.2 : isHovered ? 2.8 : 2.2}
                            />
                          </g>
                        );
                      }

                      if (prim.kind === 'polyline' && prim.points && prim.points.length >= 2) {
                        const seq = (
                          prim.closed ? [...prim.points, prim.points[0]] : prim.points
                        )
                          .map(p3)
                          .map((s) => `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`)
                          .join(' ');
                        return (
                          <g key={prim.id}>
                            {highlightHalo && (
                              <polyline
                                points={seq}
                                fill="none"
                                stroke={highlightHalo}
                                strokeOpacity={isSel || isChecked ? 0.45 : 0.3}
                                strokeWidth={isSel ? 7 : 6}
                                strokeLinejoin="round"
                                strokeLinecap="round"
                              />
                            )}
                            <polyline
                              points={seq}
                              fill="none"
                              stroke={prim.color}
                              strokeWidth={isSel || isChecked ? 3.2 : isHovered ? 2.8 : 2.2}
                            />
                          </g>
                        );
                      }

                      if (prim.kind === 'circle' && prim.position) {
                        const d = buildCircleArcSvgPath(prim, p3) ?? '';
                        return (
                          <g key={prim.id}>
                            {highlightHalo && (
                              <path
                                d={d}
                                fill="none"
                                stroke={highlightHalo}
                                strokeOpacity={isSel || isChecked ? 0.45 : 0.3}
                                strokeWidth={isSel ? 7 : 6}
                              />
                            )}
                            <path
                              d={d}
                              fill="none"
                              stroke={prim.color}
                              strokeWidth={isSel || isChecked ? 3.2 : isHovered ? 2.8 : 2.2}
                            />
                          </g>
                        );
                      }

                      if (prim.kind === 'anchor' && prim.position) {
                        const s = p3(prim.position);
                        return (
                          <g key={prim.id}>
                            {highlightHalo && (
                              <circle
                                cx={s.sx}
                                cy={s.sy}
                                r={10}
                                fill="none"
                                stroke={highlightHalo}
                                strokeWidth={2}
                                strokeOpacity={0.75}
                              />
                            )}
                            <circle
                              cx={s.sx}
                              cy={s.sy}
                              r={isSel ? 7 : 6}
                              fill="none"
                              stroke={prim.color}
                              strokeWidth={2}
                            />
                            <text
                              x={s.sx + 9}
                              y={s.sy - 6}
                              fontSize={10}
                              fill={prim.color}
                              fontWeight={600}
                            >
                              {prim.name}
                            </text>
                          </g>
                        );
                      }

                      if (prim.kind === 'symmetry_plane' && prim.position) {
                        const corners = getSymmetryPlaneCorners3D(prim).map(p3);
                        const poly = corners
                          .map((s) => `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`)
                          .join(' ');
                        return (
                          <g key={prim.id}>
                            <polygon
                              points={poly}
                              fill={prim.color}
                              fillOpacity={isSel ? 0.24 : isHovered ? 0.2 : 0.14}
                              stroke={isSel ? '#f59e0b' : prim.color}
                              strokeDasharray={isSel ? undefined : '6 4'}
                              strokeWidth={isSel ? 2.6 : isHovered ? 2.0 : 1.4}
                            />
                            <text
                              x={corners[0].sx + 6}
                              y={corners[0].sy + 14}
                              fontSize={10}
                              fill={prim.color}
                              fontWeight={isSel ? 700 : 500}
                            >
                              {prim.name}
                            </text>
                          </g>
                        );
                      }

                      if (prim.kind === 'dimension' && prim.points && prim.points.length >= 2) {
                        const dim = computeDimensionMeasurement(prim);
                        const pts = prim.points.map(p3);
                        const poly = pts
                          .map((s) => `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`)
                          .join(' ');
                        const mid = dim ? p3(dim.anchorCenter) : pts[0];
                        return (
                          <g key={prim.id}>
                            {highlightHalo && (
                              <polyline
                                points={poly}
                                fill="none"
                                stroke={highlightHalo}
                                strokeOpacity={0.4}
                                strokeWidth={5}
                              />
                            )}
                            <polyline
                              points={poly}
                              fill="none"
                              stroke={prim.color}
                              strokeWidth={isSel ? 2.4 : 1.6}
                            />
                            {dim && (
                              <text
                                x={mid.sx}
                                y={mid.sy - 6}
                                textAnchor="middle"
                                fontSize={10}
                                fontFamily="monospace"
                                fill={prim.color}
                                fontWeight={600}
                              >
                                {dim.labelMm}
                              </text>
                            )}
                          </g>
                        );
                      }

                      return null;
                    })}

                    {/* Vertex markers for selected primitive in 3D view */}
                    {selectedPrimitive &&
                      selectedPrimitive.visible &&
                      getPrimitiveHandleEntries(selectedPrimitive).map((h) => {
                        const s = project3DToScreen(
                          h.point,
                          target3D,
                          orbit3D.yawDeg,
                          orbit3D.pitchDeg,
                          orbit3D.scale,
                          canvasSize.w,
                          canvasSize.h
                        );
                        return (
                          <circle
                            key={`3dv-${selectedPrimitive.id}-${h.key}`}
                            cx={s.sx}
                            cy={s.sy}
                            r={4.5}
                            fill={getHandleColor(h.key, selectedPrimitive.color)}
                            stroke="#ffffff"
                            strokeWidth={1.6}
                            pointerEvents="none"
                          />
                        );
                      })}
                  </g>
                )}
              </svg>
            </div>
          </div>

          {/* Bottom Coordinate & Status Bar */}
          <div className="shrink-0 px-3 py-1.5 bg-white dark:bg-neutral-900 border-t border-slate-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-neutral-400">
            <div className="font-mono tabular-nums flex items-center gap-3">
              {viewMode === '3D' ? (
                <span>
                  3D-вид · клик — выбор · Shift+клик — несколько · вращение:{' '}
                  {Math.round(orbit3D.yawDeg)}° / {Math.round(orbit3D.pitchDeg)}°
                </span>
              ) : cursorWorld2D ? (
                <span>
                  {planeCfg.hLabel}={cursorWorld2D.u} мм · {planeCfg.vLabel}=
                  {cursorWorld2D.v} мм · {planeCfg.thirdLabel}={activeDepthMm} мм
                </span>
              ) : (
                <span>
                  Плоскость {planeCfg.fullTitle} · глубина {planeCfg.thirdLabel}=
                  {activeDepthMm} мм
                </span>
              )}
            </div>
            <div>
              Примитивов: {activeComposition.primitives.length} · Групп:{' '}
              {activeComposition.groups.length} · Точек траектории:{' '}
              {trajectoryPreview.points.length}
            </div>
          </div>
        </main>

        {/* Right Sidebar: Composition Contents, Groups, Primitive Properties & Library */}
        <aside className="w-full lg:w-[350px] shrink-0 bg-white dark:bg-neutral-900 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-neutral-800 flex flex-col min-h-0">
          <div className="shrink-0 grid grid-cols-2 border-b border-slate-200 dark:border-neutral-800 text-xs font-medium">
            <button
              type="button"
              onClick={() => setRightTab('contents')}
              className={`py-2.5 text-center border-b-2 transition-colors cursor-pointer ${
                rightTab === 'contents'
                  ? 'border-amber-600 text-slate-900 dark:text-neutral-50 font-semibold'
                  : 'border-transparent text-slate-500 dark:text-neutral-400 hover:text-slate-800 dark:hover:text-neutral-200'
              }`}
            >
              Состав · {activeComposition.primitives.length}
            </button>
            <button
              type="button"
              onClick={() => setRightTab('library')}
              className={`py-2.5 text-center border-b-2 transition-colors cursor-pointer ${
                rightTab === 'library'
                  ? 'border-amber-600 text-slate-900 dark:text-neutral-50 font-semibold'
                  : 'border-transparent text-slate-500 dark:text-neutral-400 hover:text-slate-800 dark:hover:text-neutral-200'
              }`}
            >
              Композиции · {savedCompositions.length}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-4">
            {rightTab === 'contents' ? (
              <>
                {/* Active Composition Metadata */}
                <section className="space-y-2 text-xs">
                  <div className="grid grid-cols-[1fr_auto] gap-2 items-center">
                    <input
                      type="text"
                      aria-label="Название композиции"
                      value={activeComposition.name}
                      onChange={(e) =>
                        commitComposition((prev) => ({
                          ...prev,
                          name: e.target.value,
                        }))
                      }
                      className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 font-semibold text-sm"
                    />
                    <input
                      type="color"
                      aria-label="Цвет композиции"
                      value={activeComposition.color}
                      onChange={(e) =>
                        commitComposition((prev) => ({
                          ...prev,
                          color: e.target.value,
                        }))
                      }
                      className="w-8 h-8 rounded border border-slate-300 dark:border-neutral-700 bg-transparent cursor-pointer"
                    />
                  </div>
                  <input
                    type="text"
                    aria-label="Тег композиции"
                    placeholder="Тег композиции (например: наличник, карниз)"
                    value={activeComposition.tag}
                    onChange={(e) =>
                      commitComposition((prev) => ({
                        ...prev,
                        tag: e.target.value,
                      }))
                    }
                    className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                  />
                </section>

                {/* Grouping Toolbar & Groups List */}
                <section className="pt-3 border-t border-slate-200 dark:border-neutral-800 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-semibold text-slate-700 dark:text-neutral-200">
                      Группы примитивов
                    </h3>
                    <button
                      type="button"
                      onClick={handleCreateGroupFromChecked}
                      className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer"
                    >
                      <Combine className="w-3 h-3" />
                      <span>
                        Объединить в группу
                        {checkedPrimitiveIds.length > 0
                          ? ` (${checkedPrimitiveIds.length})`
                          : ''}
                      </span>
                    </button>
                  </div>

                  {activeComposition.groups.length === 0 ? (
                    <p className="text-[11px] text-slate-500 dark:text-neutral-400">
                      Отметьте примитивы ниже и нажмите «Объединить в группу», чтобы задать общие имя, цвет и тег.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {activeComposition.groups.map((grp) => {
                        const isSelGrp = selectedGroupId === grp.id;
                        const count = activeComposition.primitives.filter(
                          (p) => p.groupId === grp.id
                        ).length;
                        return (
                          <div
                            key={grp.id}
                            className={`p-2 rounded border text-xs ${
                              isSelGrp
                                ? 'border-amber-500 bg-amber-50/40 dark:bg-amber-950/20'
                                : 'border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedGroupId(isSelGrp ? null : grp.id)
                                }
                                className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                              >
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: grp.color }}
                                />
                                <span className="font-medium truncate">
                                  {grp.name}
                                </span>
                                <span className="text-[11px] text-slate-500 dark:text-neutral-400 truncate">
                                  {grp.tag ? `${grp.tag} · ` : ''}
                                  {count} эл.
                                </span>
                              </button>
                              <button
                                type="button"
                                aria-label={`Переключить видимость группы ${grp.name}`}
                                onClick={() =>
                                  commitComposition((prev) => ({
                                    ...prev,
                                    groups: prev.groups.map((g) =>
                                      g.id === grp.id
                                        ? { ...g, visible: !g.visible }
                                        : g
                                    ),
                                  }))
                                }
                                className="p-1 rounded hover:bg-slate-200 dark:hover:bg-neutral-800 cursor-pointer"
                              >
                                {grp.visible ? (
                                  <Eye className="w-3.5 h-3.5" />
                                ) : (
                                  <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {selectedGroup && (
                    <div className="p-2.5 rounded border border-amber-300 dark:border-amber-800 bg-white dark:bg-neutral-950 space-y-2">
                      <div className="text-[11px] font-semibold text-slate-700 dark:text-neutral-200">
                        Параметры группы
                      </div>
                      <div className="grid grid-cols-[1fr_auto] gap-1.5 items-center">
                        <input
                          type="text"
                          aria-label="Имя группы"
                          value={selectedGroup.name}
                          onChange={(e) =>
                            commitComposition((prev) => ({
                              ...prev,
                              groups: prev.groups.map((g) =>
                                g.id === selectedGroup.id
                                  ? { ...g, name: e.target.value }
                                  : g
                              ),
                            }))
                          }
                          className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                        />
                        <input
                          type="color"
                          aria-label="Цвет группы"
                          value={selectedGroup.color}
                          onChange={(e) =>
                            commitComposition((prev) => ({
                              ...prev,
                              groups: prev.groups.map((g) =>
                                g.id === selectedGroup.id
                                  ? { ...g, color: e.target.value }
                                  : g
                              ),
                            }))
                          }
                          className="w-7 h-7 rounded border border-slate-300 dark:border-neutral-700 cursor-pointer"
                        />
                      </div>
                      <input
                        type="text"
                        aria-label="Тег группы"
                        placeholder="Тег группы"
                        value={selectedGroup.tag}
                        onChange={(e) =>
                          commitComposition((prev) => ({
                            ...prev,
                            groups: prev.groups.map((g) =>
                              g.id === selectedGroup.id
                                ? { ...g, tag: e.target.value }
                                : g
                            ),
                          }))
                        }
                        className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                      />
                      <div className="flex items-center justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleApplyGroupStyleToMembers(selectedGroup)}
                          className="px-2 py-1 rounded bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 text-[11px] font-medium cursor-pointer"
                        >
                          Применить к элементам
                        </button>
                        <button
                          type="button"
                          onClick={() => handleUngroup(selectedGroup.id)}
                          className="px-2 py-1 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-[11px] cursor-pointer"
                        >
                          Разгруппировать
                        </button>
                      </div>
                    </div>
                  )}
                </section>

                {/* Primitives List */}
                <section className="pt-3 border-t border-slate-200 dark:border-neutral-800 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-slate-700 dark:text-neutral-200">
                      Примитивы
                    </h3>
                    {checkedPrimitiveIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setCheckedPrimitiveIds([])}
                        className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-neutral-200 cursor-pointer"
                      >
                        Снять отметки
                      </button>
                    )}
                  </div>

                  {activeComposition.primitives.length === 0 ? (
                    <p className="text-[11px] text-slate-500 dark:text-neutral-400">
                      Чертеж пока пуст. Выберите инструмент слева и кликните на рабочем поле.
                    </p>
                  ) : (
                    <div className="space-y-1 max-h-56 overflow-y-auto pr-0.5">
                      {activeComposition.primitives.map((prim) => {
                        const isSel = prim.id === effectiveSelectedPrimitiveId;
                        const isChecked = checkedPrimitiveIds.includes(prim.id);
                        const grp = prim.groupId
                          ? activeComposition.groups.find((g) => g.id === prim.groupId)
                          : null;
                        return (
                          <div
                            key={prim.id}
                            className={`flex items-center gap-1.5 px-2 py-1.5 rounded border text-xs ${
                              isSel
                                ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/30'
                                : 'border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950'
                            }`}
                          >
                            <input
                              type="checkbox"
                              aria-label={`Отметить ${prim.name}`}
                              checked={isChecked}
                              onChange={(e) => {
                                setCheckedPrimitiveIds((prev) =>
                                  e.target.checked
                                    ? [...prev, prim.id]
                                    : prev.filter((id) => id !== prim.id)
                                );
                              }}
                              className="accent-amber-600 shrink-0"
                            />
                            <button
                              type="button"
                              onClick={() => setSelectedPrimitiveId(prim.id)}
                              className="flex-1 min-w-0 text-left flex items-center gap-1.5 cursor-pointer"
                            >
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: prim.color }}
                              />
                              <span className="truncate font-medium">
                                {prim.name}
                              </span>
                              {prim.symmetryBinding && (
                                <span
                                  title={
                                    prim.symmetryBinding.appliedPlaneIds.length === 0
                                      ? 'Источник синхронной симметрии'
                                      : 'Синхронный клон симметрии'
                                  }
                                  className="shrink-0 text-purple-600 dark:text-purple-400"
                                >
                                  <Link2 className="w-3 h-3" />
                                </span>
                              )}
                              <span className="text-[10px] text-slate-500 dark:text-neutral-400 truncate">
                                {prim.tag ? `${prim.tag} · ` : ''}
                                {grp ? `${grp.name}` : prim.plane}
                              </span>
                            </button>
                            <button
                              type="button"
                              aria-label={`Видимость ${prim.name}`}
                              onClick={() =>
                                commitComposition((prev) => {
                                  const nextPrims = prev.primitives.map((p) =>
                                    p.id === prim.id
                                      ? { ...p, visible: !p.visible }
                                      : p
                                  );
                                  return {
                                    ...prev,
                                    primitives: synchronizeCompositionSymmetry(
                                      nextPrims,
                                      prim.id
                                    ),
                                  };
                                })
                              }
                              className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-neutral-800 cursor-pointer"
                            >
                              {prim.visible ? (
                                <Eye className="w-3.5 h-3.5" />
                              ) : (
                                <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                              )}
                            </button>
                            <button
                              type="button"
                              aria-label={`Блокировка ${prim.name}`}
                              onClick={() =>
                                commitComposition((prev) => {
                                  const nextPrims = prev.primitives.map((p) =>
                                    p.id === prim.id
                                      ? { ...p, locked: !p.locked }
                                      : p
                                  );
                                  return {
                                    ...prev,
                                    primitives: synchronizeCompositionSymmetry(
                                      nextPrims,
                                      prim.id
                                    ),
                                  };
                                })
                              }
                              className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-neutral-800 cursor-pointer"
                            >
                              {prim.locked ? (
                                <Lock className="w-3.5 h-3.5 text-amber-600" />
                              ) : (
                                <Unlock className="w-3.5 h-3.5 text-slate-400" />
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Selected Primitive Inspector */}
                {selectedPrimitive && (
                  <section className="pt-3 border-t border-slate-200 dark:border-neutral-800 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <h3 className="font-semibold text-slate-700 dark:text-neutral-200">
                        Свойства: {PRIMITIVE_KIND_LABELS[selectedPrimitive.kind]}
                      </h3>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          title="Дублировать примитив"
                          aria-label="Дублировать примитив"
                          onClick={() => {
                            const copy: CompositionPrimitive = {
                              ...selectedPrimitive,
                              id: makeCompositionId('prim'),
                              name: `${selectedPrimitive.name} (копия)`,
                            };
                            appendPrimitive(copy);
                          }}
                          className="p-1 rounded border border-slate-200 dark:border-neutral-700 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Удалить примитив"
                          aria-label="Удалить примитив"
                          onClick={() => {
                            let removedCount = 0;
                            commitComposition((prev) => {
                              const cleaned = removePrimitiveWithSymmetryCleanup(
                                prev.primitives,
                                selectedPrimitive.id
                              );
                              removedCount = cleaned.removedCount;
                              return {
                                ...prev,
                                primitives: cleaned.primitives,
                              };
                            });
                            setSelectedPrimitiveId(null);
                            if (removedCount > 1) {
                              showNotice(
                                `Удалено связанных примитивов (включая симметричные клоны): ${removedCount}`
                              );
                            }
                          }}
                          className="p-1 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-[1fr_auto] gap-1.5 items-center">
                      <input
                        type="text"
                        aria-label="Имя примитива"
                        value={selectedPrimitive.name}
                        onChange={(e) =>
                          handleUpdateSelectedPrimitive({ name: e.target.value })
                        }
                        className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                      />
                      <input
                        type="color"
                        aria-label="Цвет примитива"
                        value={selectedPrimitive.color}
                        onChange={(e) =>
                          handleUpdateSelectedPrimitive({ color: e.target.value })
                        }
                        className="w-7 h-7 rounded border border-slate-300 dark:border-neutral-700 cursor-pointer"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        aria-label="Тег примитива"
                        placeholder="Тег примитива"
                        value={selectedPrimitive.tag}
                        onChange={(e) =>
                          handleUpdateSelectedPrimitive({ tag: e.target.value })
                        }
                        className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                      />
                      <select
                        aria-label="Группа примитива"
                        value={selectedPrimitive.groupId ?? ''}
                        onChange={(e) =>
                          handleUpdateSelectedPrimitive({
                            groupId: e.target.value || null,
                          })
                        }
                        className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                      >
                        <option value="">Без группы</option>
                        {activeComposition.groups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {selectedPrimitive.kind === 'dimension' && (
                      <div className="p-2 rounded bg-slate-50 dark:bg-neutral-950 border border-slate-200 dark:border-neutral-800 flex items-center justify-between">
                        <span className="text-slate-600 dark:text-neutral-400">
                          Измерение:
                        </span>
                        <span className="font-mono font-semibold text-teal-700 dark:text-teal-400">
                          {computeDimensionMeasurement(selectedPrimitive)?.labelMm ?? '—'}
                        </span>
                      </div>
                    )}

                    {selectedPrimitive.kind === 'circle' && (
                      <div className="grid grid-cols-3 gap-1.5">
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-500">Радиус</span>
                          <input
                            type="number"
                            min={1}
                            value={selectedPrimitive.radiusMm ?? 50}
                            onChange={(e) =>
                              handleUpdateSelectedPrimitive({
                                radiusMm: Math.max(1, Number(e.target.value) || 10),
                              })
                            }
                            className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 font-mono"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-500">Угол 1°</span>
                          <input
                            type="number"
                            value={selectedPrimitive.startAngleDeg ?? 0}
                            onChange={(e) =>
                              handleUpdateSelectedPrimitive({
                                startAngleDeg: Number(e.target.value) || 0,
                              })
                            }
                            className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 font-mono"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-500">Угол 2°</span>
                          <input
                            type="number"
                            value={selectedPrimitive.endAngleDeg ?? 360}
                            onChange={(e) =>
                              handleUpdateSelectedPrimitive({
                                endAngleDeg: Number(e.target.value) || 360,
                              })
                            }
                            className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 font-mono"
                          />
                        </label>
                      </div>
                    )}

                    {selectedPrimitive.kind === 'symmetry_plane' && (
                      <div className="grid grid-cols-2 gap-1.5">
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-500">Ориентация</span>
                          <select
                            value={selectedPrimitive.symmetryPlaneAxis ?? 'ZY'}
                            onChange={(e) => {
                              const ax = e.target.value as CompositionPlane;
                              handleUpdateSelectedPrimitive({
                                symmetryPlaneAxis: ax,
                                planeNormal:
                                  ax === 'XY'
                                    ? { x: 0, y: 0, z: 1 }
                                    : ax === 'XZ'
                                      ? { x: 0, y: 1, z: 0 }
                                      : { x: 1, y: 0, z: 0 },
                              });
                            }}
                            className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 font-mono"
                          >
                            <option value="ZY">ZY (нормаль X)</option>
                            <option value="XY">XY (нормаль Z)</option>
                            <option value="XZ">XZ (нормаль Y)</option>
                          </select>
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-500">Размер (мм)</span>
                          <input
                            type="number"
                            min={40}
                            step={20}
                            value={selectedPrimitive.sizeMm ?? 200}
                            onChange={(e) =>
                              handleUpdateSelectedPrimitive({
                                sizeMm: Math.max(40, Number(e.target.value) || 200),
                              })
                            }
                            className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 font-mono"
                          />
                        </label>
                      </div>
                    )}

                    {selectedPrimitive.kind === 'polyline' && (
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedPrimitive.closed)}
                          onChange={(e) =>
                            handleUpdateSelectedPrimitive({ closed: e.target.checked })
                          }
                          className="accent-amber-600"
                        />
                        <span>Замкнуть полилинию</span>
                      </label>
                    )}

                    {/* Live Symmetry Binding panel in Selected Primitive Inspector */}
                    {selectedPrimitive.kind !== 'symmetry_line' &&
                      selectedPrimitive.kind !== 'symmetry_plane' &&
                      symmetryPlanePrimitives.length > 0 && (
                        <div className="p-2 rounded border border-purple-200 dark:border-purple-900/70 bg-purple-50/40 dark:bg-purple-950/20 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-purple-800 dark:text-purple-300 inline-flex items-center gap-1">
                              <Link2 className="w-3 h-3" />
                              <span>Синхронная симметрия</span>
                            </span>
                            {selectedPrimitive.symmetryBinding && (
                              <span className="text-[10px] text-purple-700 dark:text-purple-400">
                                {selectedPrimitive.symmetryBinding.appliedPlaneIds
                                  .length === 0
                                  ? 'Источник'
                                  : 'Клон'}
                              </span>
                            )}
                          </div>
                          <div className="space-y-1">
                            {symmetryPlanePrimitives.map((sp) => {
                              const boundIds =
                                selectedPrimitive.symmetryBinding?.planeIds ?? [];
                              const isBound = boundIds.includes(sp.id);
                              return (
                                <label
                                  key={sp.id}
                                  className="flex items-center gap-1.5 text-[11px] cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    aria-label={`Симметрия относительно ${sp.name}`}
                                    checked={isBound}
                                    onChange={(e) => {
                                      const nextPlanes = e.target.checked
                                        ? Array.from(new Set([...boundIds, sp.id]))
                                        : boundIds.filter((id) => id !== sp.id);
                                      if (nextPlanes.length === 0) {
                                        handleUnbindSymmetry(
                                          [selectedPrimitive.id],
                                          'remove_clones'
                                        );
                                      } else {
                                        handleBindSelectedToPlanes(nextPlanes, [
                                          selectedPrimitive.id,
                                        ]);
                                      }
                                    }}
                                    className="accent-purple-600"
                                  />
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: sp.color }}
                                  />
                                  <span className="truncate">{sp.name}</span>
                                </label>
                              );
                            })}
                          </div>
                          {selectedPrimitive.symmetryBinding && (
                            <div className="flex items-center gap-1.5 pt-1">
                              <button
                                type="button"
                                onClick={() =>
                                  handleUnbindSymmetry(
                                    [selectedPrimitive.id],
                                    'keep_clones'
                                  )
                                }
                                className="flex-1 px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 text-[10px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                              >
                                <Unlink className="w-3 h-3" />
                                <span>Отвязать</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUnbindSymmetry(
                                    [selectedPrimitive.id],
                                    'remove_clones'
                                  )
                                }
                                className="px-2 py-1 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-[10px] font-medium cursor-pointer"
                              >
                                Удалить клоны
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                    {/* Exact 3D XYZ coordinates editor */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-slate-600 dark:text-neutral-400">
                        3D-координаты (мм)
                      </div>
                      {getPrimitiveHandleEntries(selectedPrimitive).map((h) => (
                        <div key={h.key} className="space-y-0.5">
                          <div className="text-[10px] text-slate-500 dark:text-neutral-400">
                            {h.label}
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            {(['x', 'y', 'z'] as const).map((ax) => (
                              <label key={ax} className="flex items-center gap-1">
                                <span className="text-[10px] font-mono uppercase text-slate-400">
                                  {ax}
                                </span>
                                <input
                                  type="number"
                                  step={5}
                                  aria-label={`${h.label} ${ax.toUpperCase()}`}
                                  value={h.point[ax]}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    if (!Number.isFinite(val)) return;
                                    const nextPt: Vec3 = {
                                      ...h.point,
                                      [ax]: val,
                                    };
                                    handleUpdateSelectedPrimitive(
                                      applyHandleUpdate(selectedPrimitive, h.key, nextPt)
                                    );
                                  }}
                                  className="w-full px-1 py-0.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 font-mono text-[11px] tabular-nums"
                                />
                              </label>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </>
            ) : (
              /* Library & Merge Tab */
              <section className="space-y-3 text-xs">
                <input
                  type="text"
                  aria-label="Поиск сохранённых композиций"
                  placeholder="Поиск по названию или тегу..."
                  value={librarySearch}
                  onChange={(e) => setLibrarySearch(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                />

                <div className="p-2 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-700 dark:text-neutral-300">
                    Смещение при объединении в текущую (мм)
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(['x', 'y', 'z'] as const).map((ax) => (
                      <label key={ax} className="flex items-center gap-1">
                        <span className="text-[10px] font-mono uppercase text-slate-400">
                          Δ{ax}
                        </span>
                        <input
                          type="number"
                          step={10}
                          value={mergeOffset[ax]}
                          onChange={(e) =>
                            setMergeOffset((prev) => ({
                              ...prev,
                              [ax]: Number(e.target.value) || 0,
                            }))
                          }
                          className="w-full px-1 py-0.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-mono text-[11px]"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  {filteredLibrary.map((comp) => (
                    <div
                      key={comp.id}
                      className="p-2.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: comp.color }}
                            />
                            <span className="font-semibold truncate">
                              {comp.name}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-neutral-400 mt-0.5">
                            {comp.section ? `${comp.section} · ` : ''}
                            {comp.tag ? `${comp.tag} · ` : ''}
                            Примитивов: {comp.primitives.length} · Групп:{' '}
                            {comp.groups.length}
                          </div>
                          {comp.description && (
                            <div className="text-[11px] text-slate-600 dark:text-neutral-300 mt-0.5 line-clamp-2">
                              {comp.description}
                            </div>
                          )}
                          {(comp.source?.printed?.title || (comp.source?.urls && comp.source.urls.length > 0)) && (
                            <div className="text-[10px] text-amber-700 dark:text-amber-400 mt-0.5 truncate">
                              Источник:{' '}
                              {[
                                comp.source?.printed?.responsibility,
                                comp.source?.printed?.title,
                                comp.source?.printed?.pages,
                              ]
                                .filter(Boolean)
                                .join(', ') || comp.source?.urls?.[0]?.url}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            commitComposition(cloneComposition(comp));
                            setSelectedPrimitiveId(comp.primitives[0]?.id ?? null);
                            setRightTab('contents');
                            showNotice(`Открыта композиция «${comp.name}».`);
                          }}
                          className="px-2 py-1 rounded bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 text-[11px] font-medium cursor-pointer"
                        >
                          Открыть
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMergeCompositionIntoActive(comp)}
                          className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 text-[11px] font-medium cursor-pointer"
                        >
                          Объединить
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setExportScope('target');
                            setExportTargetComp(comp);
                            populateMetaDraftFromComp(comp);
                            setCopiedJson(false);
                            setShowExportModal(true);
                          }}
                          className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 text-[11px] cursor-pointer"
                        >
                          Экспорт
                        </button>
                        {savedCompositions.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setSavedCompositions((prev) =>
                                prev.filter((c) => c.id !== comp.id)
                              )
                            }
                            aria-label={`Удалить композицию ${comp.name}`}
                            className="p-1 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer ml-auto"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </aside>
      </div>

      {/* Save As Modal */}
      {showSaveAsModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Сохранить композицию как"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleConfirmSaveAs}
            className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-lg border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-neutral-800">
              <h2 className="text-sm font-semibold">Сохранить композицию как...</h2>
              <button
                type="button"
                onClick={() => setShowSaveAsModal(false)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="block space-y-1">
                  <span className="font-medium text-slate-700 dark:text-neutral-300">Название</span>
                  <input
                    type="text"
                    required
                    value={saveAsName}
                    onChange={(e) => setSaveAsName(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-slate-700 dark:text-neutral-300">Раздел / категория</span>
                  <input
                    type="text"
                    placeholder="Карниз, проём, портик..."
                    value={saveAsSection}
                    onChange={(e) => setSaveAsSection(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2.5 items-end">
                <label className="block space-y-1">
                  <span className="font-medium text-slate-700 dark:text-neutral-300">Тег</span>
                  <input
                    type="text"
                    value={saveAsTag}
                    onChange={(e) => setSaveAsTag(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-slate-700 dark:text-neutral-300">Автор / составитель</span>
                  <input
                    type="text"
                    value={saveAsAuthor}
                    onChange={(e) => setSaveAsAuthor(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-slate-700 dark:text-neutral-300">Цвет</span>
                  <input
                    type="color"
                    value={saveAsColor}
                    onChange={(e) => setSaveAsColor(e.target.value)}
                    className="w-9 h-9 rounded border border-slate-300 dark:border-neutral-700 cursor-pointer"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="font-medium text-slate-700 dark:text-neutral-300">Описание композиции</span>
                <textarea
                  rows={2}
                  value={saveAsDescription}
                  onChange={(e) => setSaveAsDescription(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-slate-700 dark:text-neutral-300">Отличительный признак / примечание</span>
                <input
                  type="text"
                  maxLength={240}
                  value={saveAsDiffFeature}
                  onChange={(e) => setSaveAsDiffFeature(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                />
              </label>

              {/* Source info matching PrimitiveBuilder */}
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-neutral-800">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800 dark:text-neutral-200">
                    Сведения об источнике
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSaveAsUrls((prev) => [...prev, { url: '', description: '' }])
                    }
                    className="px-2 py-1 text-[11px] bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded cursor-pointer"
                  >
                    + Добавить URL
                  </button>
                </div>
                {saveAsUrls.map((u, idx) => (
                  <div key={`save-url-${idx}`} className="flex gap-2 items-start">
                    <div className="flex-1 space-y-1">
                      <input
                        type="url"
                        placeholder="https://..."
                        value={u.url}
                        onChange={(e) =>
                          setSaveAsUrls((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, url: e.target.value } : item
                            )
                          )
                        }
                        className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                      />
                      <input
                        type="text"
                        maxLength={500}
                        placeholder="Пояснение (до 500 символов)"
                        value={u.description ?? ''}
                        onChange={(e) =>
                          setSaveAsUrls((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? { ...item, description: e.target.value.slice(0, 500) }
                                : item
                            )
                          )
                        }
                        className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setSaveAsUrls((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label={`Удалить источник URL ${idx + 1}`}
                      className="p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 rounded cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {PRINTED_EDITION_FIELDS.map((f) => (
                    <label key={`save-${f.key}`} className="space-y-0.5">
                      <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                        {f.label}
                      </span>
                      <input
                        type="text"
                        maxLength={150}
                        placeholder={f.placeholder}
                        value={saveAsPrinted[f.key] ?? ''}
                        onChange={(e) =>
                          setSaveAsPrinted((prev) => ({
                            ...prev,
                            [f.key]: e.target.value.slice(0, 150),
                          }))
                        }
                        className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                      />
                    </label>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-slate-200 dark:border-neutral-800">
              <div
                role="radiogroup"
                aria-label="Место сохранения композиции"
                className="flex flex-wrap items-center gap-2 text-[11px]"
              >
                {(
                  [
                    ['session', 'В библиотеку сессии'],
                    ['folder', 'В папку на ПК (.json)'],
                    ['both', 'И в библиотеку, и на ПК'],
                  ] as const
                ).map(([dest, lbl]) => (
                  <label
                    key={dest}
                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border cursor-pointer ${
                      saveDestination === dest
                        ? 'border-amber-600 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 font-medium'
                        : 'border-slate-200 dark:border-neutral-700 text-slate-600 dark:text-neutral-300'
                    }`}
                  >
                    <input
                      type="radio"
                      name="saveDestination"
                      value={dest}
                      checked={saveDestination === dest}
                      onChange={() => setSaveDestination(dest)}
                      className="accent-amber-600"
                    />
                    <span>{lbl}</span>
                  </label>
                ))}
              </div>
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => setShowSaveAsModal(false)}
                  className="px-3 py-1.5 rounded border border-slate-200 dark:border-neutral-700 text-xs cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded bg-amber-600 text-white text-xs font-semibold cursor-pointer"
                >
                  Сохранить
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Export JSON Modal */}
      {showExportModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Экспорт композиции в JSON"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-lg border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-neutral-800">
              <h2 className="text-sm font-semibold">Экспорт композиции (JSON)</h2>
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-3">
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setExportScope('active');
                    setExportTargetComp(null);
                    populateMetaDraftFromComp(activeComposition);
                  }}
                  className={`px-2.5 py-1 rounded border cursor-pointer ${
                    exportScope === 'active'
                      ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                      : 'border-slate-200 dark:border-neutral-700'
                  }`}
                >
                  Текущая композиция
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExportScope('all');
                    setExportTargetComp(null);
                  }}
                  className={`px-2.5 py-1 rounded border cursor-pointer ${
                    exportScope === 'all'
                      ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                      : 'border-slate-200 dark:border-neutral-700'
                  }`}
                >
                  Все композиции ({savedCompositions.length})
                </button>
              </div>

              {exportScope !== 'all' && (
                <div className="p-3 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50/60 dark:bg-neutral-950/60 space-y-2.5 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="space-y-0.5">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-neutral-400">
                        Название
                      </span>
                      <input
                        type="text"
                        aria-label="Название для экспорта JSON"
                        value={saveAsName}
                        onChange={(e) => setSaveAsName(e.target.value)}
                        className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-neutral-400">
                        Раздел / категория
                      </span>
                      <input
                        type="text"
                        placeholder="Карниз, проём, портик..."
                        value={saveAsSection}
                        onChange={(e) => setSaveAsSection(e.target.value)}
                        className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-end">
                    <label className="space-y-0.5">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-neutral-400">
                        Тег
                      </span>
                      <input
                        type="text"
                        value={saveAsTag}
                        onChange={(e) => setSaveAsTag(e.target.value)}
                        className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-neutral-400">
                        Автор / составитель
                      </span>
                      <input
                        type="text"
                        value={saveAsAuthor}
                        onChange={(e) => setSaveAsAuthor(e.target.value)}
                        className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-neutral-400">
                        Цвет
                      </span>
                      <input
                        type="color"
                        value={saveAsColor}
                        onChange={(e) => setSaveAsColor(e.target.value)}
                        className="w-8 h-8 rounded border border-slate-300 dark:border-neutral-700 cursor-pointer"
                      />
                    </label>
                  </div>
                  <label className="block space-y-0.5">
                    <span className="text-[11px] font-medium text-slate-600 dark:text-neutral-400">
                      Описание
                    </span>
                    <textarea
                      rows={2}
                      aria-label="Описание для экспорта JSON"
                      value={saveAsDescription}
                      onChange={(e) => setSaveAsDescription(e.target.value)}
                      className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                    />
                  </label>
                  <label className="block space-y-0.5">
                    <span className="text-[11px] font-medium text-slate-600 dark:text-neutral-400">
                      Отличительный признак / примечание
                    </span>
                    <input
                      type="text"
                      maxLength={240}
                      value={saveAsDiffFeature}
                      onChange={(e) => setSaveAsDiffFeature(e.target.value)}
                      className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                    />
                  </label>

                  <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-neutral-800">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800 dark:text-neutral-200">
                        Сведения об источнике
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setSaveAsUrls((prev) => [...prev, { url: '', description: '' }])
                        }
                        className="px-2 py-1 text-[11px] bg-slate-200 dark:bg-neutral-800 hover:bg-slate-300 dark:hover:bg-neutral-700 rounded cursor-pointer"
                      >
                        + Добавить URL
                      </button>
                    </div>
                    {saveAsUrls.map((u, idx) => (
                      <div key={`exp-url-${idx}`} className="flex gap-2 items-start">
                        <div className="flex-1 space-y-1">
                          <input
                            type="url"
                            placeholder="https://..."
                            value={u.url}
                            onChange={(e) =>
                              setSaveAsUrls((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, url: e.target.value } : item
                                )
                              )
                            }
                            className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                          />
                          <input
                            type="text"
                            maxLength={500}
                            placeholder="Пояснение (до 500 символов)"
                            value={u.description ?? ''}
                            onChange={(e) =>
                              setSaveAsUrls((prev) =>
                                prev.map((item, i) =>
                                  i === idx
                                    ? { ...item, description: e.target.value.slice(0, 500) }
                                    : item
                                )
                              )
                            }
                            className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setSaveAsUrls((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label={`Удалить URL ${idx + 1}`}
                          className="p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {PRINTED_EDITION_FIELDS.map((f) => (
                        <label key={`exp-${f.key}`} className="space-y-0.5">
                          <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                            {f.label}
                          </span>
                          <input
                            type="text"
                            maxLength={150}
                            aria-label={`${f.label} для экспорта JSON`}
                            placeholder={f.placeholder}
                            value={saveAsPrinted[f.key] ?? ''}
                            onChange={(e) =>
                              setSaveAsPrinted((prev) => ({
                                ...prev,
                                [f.key]: e.target.value.slice(0, 150),
                              }))
                            }
                            className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <textarea
                readOnly
                rows={9}
                aria-label="JSON экспорта композиции"
                value={exportJsonText}
                className="w-full p-2.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 font-mono text-[11px]"
              />
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-3 border-t border-slate-200 dark:border-neutral-800">
              {exportScope !== 'all' && (
                <button
                  type="button"
                  onClick={() => {
                    if (exportScope === 'target' && exportTargetComp) {
                      const updated = buildCompWithMetaDraft(exportTargetComp);
                      setExportTargetComp(updated);
                      setSavedCompositions((prev) =>
                        prev.map((c) => (c.id === updated.id ? updated : c))
                      );
                      if (activeComposition.id === updated.id) {
                        setActiveComposition(updated);
                      }
                      showNotice(`Метаданные композиции «${updated.name}» обновлены.`);
                    } else {
                      const updated = buildCompWithMetaDraft(activeComposition);
                      setActiveComposition(updated);
                      setSavedCompositions((prev) =>
                        prev.some((c) => c.id === updated.id)
                          ? prev.map((c) => (c.id === updated.id ? updated : c))
                          : prev
                      );
                      showNotice(`Метаданные композиции «${updated.name}» сохранены.`);
                    }
                  }}
                  className="px-3 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-medium mr-auto cursor-pointer"
                >
                  Сохранить сведения
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(exportJsonText);
                  setCopiedJson(true);
                }}
                className="px-3 py-1.5 rounded border border-slate-200 dark:border-neutral-700 text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedJson ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Скопировано</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Копировать</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  const baseComp = exportTargetComp ?? activeComposition;
                  const finalComp =
                    exportScope === 'all' ? null : buildCompWithMetaDraft(baseComp);
                  const fileName =
                    exportScope === 'all'
                      ? 'ordolab-compositions.json'
                      : `${finalComp?.name || 'composition'}.json`;
                  void handleSaveToPcFolder(
                    finalComp ?? { ...baseComp, name: 'ordolab-compositions' },
                    exportJsonText
                  ).then((res) => {
                    if (res.status !== 'cancelled' && exportScope === 'all') {
                      showNotice(`Сохранено: ${fileName}`);
                    }
                  });
                }}
                className="px-3 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>В папку на ПК</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const baseComp = exportTargetComp ?? activeComposition;
                  const finalComp =
                    exportScope === 'all' ? null : buildCompWithMetaDraft(baseComp);
                  triggerJsonBlobDownload(
                    exportJsonText,
                    exportScope === 'all'
                      ? 'ordolab-compositions.json'
                      : `${finalComp?.name || 'composition'}.json`
                  );
                }}
                className="px-3 py-1.5 rounded bg-amber-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Скачать .json</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Import JSON Modal */}
      {showImportModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Импорт композиции из JSON"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xl rounded-lg border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Импорт композиции (JSON)</h2>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setImportMode('load')}
                  className={`px-2.5 py-1 rounded border cursor-pointer ${
                    importMode === 'load'
                      ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                      : 'border-slate-200 dark:border-neutral-700'
                  }`}
                >
                  Загрузить как новую
                </button>
                <button
                  type="button"
                  onClick={() => setImportMode('merge')}
                  className={`px-2.5 py-1 rounded border cursor-pointer ${
                    importMode === 'merge'
                      ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                      : 'border-slate-200 dark:border-neutral-700'
                  }`}
                >
                  Объединить с текущей
                </button>
              </div>
              <label className="px-2.5 py-1 rounded border border-slate-300 dark:border-neutral-700 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer inline-flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5" />
                <span>Выбрать файл .json</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleImportFileChange}
                  className="hidden"
                />
              </label>
            </div>
            <textarea
              rows={10}
              aria-label="Текст JSON для импорта"
              placeholder='Вставьте JSON композиции (ordolab_composition или ordolab_composition_bundle)...'
              value={importText}
              onChange={(e) => {
                setImportText(e.target.value);
                setImportError(null);
              }}
              className="w-full p-2.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 font-mono text-[11px]"
            />
            {importError && (
              <div className="text-xs text-red-600 dark:text-red-400">
                {importError}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="px-3 py-1.5 rounded border border-slate-200 dark:border-neutral-700 text-xs cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={handleImportSubmit}
                className="px-3 py-1.5 rounded bg-amber-600 text-white text-xs font-semibold cursor-pointer"
              >
                Импортировать
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
