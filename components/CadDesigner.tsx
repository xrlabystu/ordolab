'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  BookmarkPlus,
  Box,
  Braces,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Crosshair,
  Download,
  Expand,
  FileArchive,
  FoldVertical,
  FolderPlus,
  Grid3x3,
  GripVertical,
  Layers,
  Maximize2,
  Moon,
  MousePointer,
  Plus,
  Redo2,
  Search,
  Settings,
  Shrink,
  SquareDashedMousePointer,
  Sun,
  Tag,
  Trash2,
  Undo2,
  UnfoldVertical,
  Ungroup,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
  Check,
} from 'lucide-react';
import JSZip from 'jszip';
import { AnimatePresence, motion } from 'motion/react';
import {
  CANVAS_FONT_SCALE_PRESETS,
  MAX_CANVAS_FONT_SCALE,
  MIN_CANVAS_FONT_SCALE,
  clampCanvasFontScale,
  computeChessboardConfig,
  computeGridConfig,
  formatGridAxisLabel,
  scaleCanvasFontPx,
  type GridUnit,
} from '@/lib/grid';
import {
  LOUPE_PADDING_PX,
  LOUPE_SIZE_PX,
  type CanvasLoupeState,
  computeLoupeTransform,
  createCanvasLoupeState,
  isLoupeToggleHotkey,
  sampleLoupeGridLines,
  stepLoupeScaleMultiplier,
} from '@/lib/canvas-loupe';
import {
  buildTagColorMap,
  buildTagSurfaceRegions,
  computeTagSurfaceLabelLayout,
  findTagSurfacesAtPoint,
  getAdjacentTagSurface,
  getTagSurfaceBoundsSvg,
  type TagSurfaceRegion,
} from '@/lib/tag-surfaces';
import {
  combineModulesAndParts,
  computeDimensionLabelLayout,
  computeEndpointDimensionLines,
  computeSafeFitRect,
  splitPartsToModulesAndParts,
  type HudRect,
} from '@/lib/dimension-lines';
import {
  BASE_PRIMITIVES,
  DEFAULT_ELEMENT_TAGS,
  DEFAULT_PARTS_DATASET,
  normalizeSingleOrDatasetJson,
  PRINTED_EDITION_FIELDS,
  sanitizeSourceInfo,
  sanitizeTag,
  validatePartsDatasetInput,
  type ElementSourceInfo,
  type ParamExpr,
  type PartsDataset,
  type PrintedEditionInfo,
} from '@/lib/parts-library';
import {
  DXFBuilder,
  decodeParam,
  type CompiledItemResult,
  type ConstructorElement,
  type GroupLevel,
} from '@/lib/cad-engine';
import {
  applyTagToSelectedElements,
  areAllGroupsCollapsed,
  buildDefaultArgsForLibraryNode,
  collectSelectedEndpointMarkers,
  collectUsedTags,
  countLeafElements,
  duplicateElementInList,
  elementOrDescendantMatchesTag,
  findElementById,
  findParentId,
  flattenCompiledLeaves,
  flattenElementLeaves,
  getAllElementIdsInOrder,
  getRangeSelectionIds,
  getVisibleElementIdsInOrder,
  GROUP_LEVEL_META,
  groupSiblingsInTree,
  hasAnyGroups,
  insertElementInTree,
  instantiateLibraryNodeElement,
  moveElementInList,
  removeElementFromTree,
  removeElementsFromTree,
  reorderInList,
  buildDrawingExportPayload,
  sanitizeDatasetKey,
  serializeGroupForLibrary,
  setAllGroupsCollapsed,
  ungroupInTree,
  updateElementInTree,
} from '@/lib/element-tree';
import {
  getCompiledItemsBoundsSvg,
  getCompiledTreeBoundsSvg,
  normalizeMarqueeRect,
  resolveMarqueeSelectionMode,
  selectElementsInMarquee,
} from '@/lib/marquee-selection';
import {
  PRESET_TUSCAN_PEDESTAL,
  useCadSession,
  type DrawingSnapshot,
} from '@/components/CadSessionProvider';
import {
  findGlossaryTermForElement,
  type ArchitecturalTerm,
} from '@/lib/terms-glossary';
import {
  BUILT_IN_CONSTRUCTION_METHODS,
  mergeConstructionMethods,
} from '@/lib/primitive-methods';
import { isPrimitiveLibraryItem } from '@/lib/primitive-project';
import {
  buildLibraryElementPreview,
  computeLibraryPreviewBoxPosition,
  type LibraryPreviewTarget,
} from '@/lib/library-preview';
import { resolveElementConstructionGeometry } from '@/lib/element-construction';
import {
  collectAnchorStops,
  computePanForStationaryAnchor,
  getDefaultAnchorRef,
  resolveAnchorAfterRemoval,
  resolveAnchorFromDrawingSettings,
  resolveAnchorRefForElements,
  resolveAnchorStop,
  stepAnchorStop,
} from '@/lib/anchor-point';
import UiThemeToggle from '@/components/UiThemeToggle';

const MAX_HISTORY_STEPS = 100;
const COALESCE_WINDOW_MS = 800;

const DIMENSIONLESS_KEYS = new Set(['quarter', 'd', 'left']);
const IS_STATIC_EXPORT = process.env.NEXT_PUBLIC_STATIC_EXPORT === 'true';

function makeId(): string {
  return `el-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function getArgMultiplier(expr: ParamExpr | boolean | undefined): number {
  if (typeof expr === 'number') return expr;
  if (typeof expr === 'boolean') return expr ? 1 : 0;
  if (expr === 'part') return 1;
  return decodeParam(expr ?? 0, { part: 1 });
}

function makePartExpr(coeff: number): ParamExpr {
  const rounded = Math.round(coeff * 10000) / 10000;
  if (rounded === 0) return 0;
  if (rounded === 1) return 'part';
  return ['part', '*', rounded];
}

function formatNum(val: number, decimals = 2): string {
  const rounded = Math.round(val * 1000) / 1000;
  if (Math.abs(rounded) < 1e-6) return '0';
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(decimals).replace(/\.?0+$/, '');
}

function formatModulesAndParts(totalParts: number, moduleParts: 12 | 18): string {
  const absP = Math.abs(totalParts);
  const m = Math.floor(absP / moduleParts);
  const rem = absP - m * moduleParts;
  if (m === 0) return `${formatNum(totalParts)} п.`;
  return `${m} м. ${formatNum(rem)} п.`;
}

function formatRulerModulesAndParts(
  spanMm: number,
  partMm: number,
  moduleParts: 12 | 18
): string {
  const safePart = Math.max(0.01, partMm);
  const totalParts = Math.abs(spanMm) / safePart;
  const rounded = Math.round(totalParts * 1000) / 1000;
  const snapped =
    Math.abs(rounded - Math.round(rounded)) < 1e-4
      ? Math.round(rounded)
      : rounded;
  let m = Math.floor((snapped + 1e-6) / moduleParts);
  let rem = Math.max(0, Math.round((snapped - m * moduleParts) * 1000) / 1000);
  if (rem >= moduleParts - 1e-4) {
    m += 1;
    rem = 0;
  }
  const remStr = formatNum(rem).replace('.', ',');
  if (m === 0) {
    return `${remStr}p`;
  }
  return `${m}m ${remStr}p`;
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

function parseNumericInput(raw: string): number | null {
  const trimmed = raw.trim().replace(',', '.');
  if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
    return null;
  }
  const n = Number(trimmed);
  if (Number.isFinite(n)) return n;
  const frac = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (frac && Number(frac[2]) !== 0) {
    return Number(frac[1]) / Number(frac[2]);
  }
  return null;
}

function findCompiledById(
  items: CompiledItemResult[],
  targetId: string | null
): CompiledItemResult | undefined {
  if (!targetId) return undefined;
  for (const item of items) {
    if (item.instanceId === targetId) return item;
    if (item.children) {
      const found = findCompiledById(item.children, targetId);
      if (found) return found;
    }
  }
  return undefined;
}

interface ElementRenderContext {
  el: ConstructorElement;
  index: number;
  parentId: string | null;
  siblingsLength: number;
  compiledItem: CompiledItemResult | undefined;
}

function findElementRenderContext(
  list: ConstructorElement[],
  compiledList: CompiledItemResult[],
  targetId: string | null,
  parentId: string | null = null
): ElementRenderContext | null {
  if (!targetId) return null;
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const compiledItem = compiledList[i];
    if (item.id === targetId) {
      return {
        el: item,
        index: i,
        parentId,
        siblingsLength: list.length,
        compiledItem,
      };
    }
    if (item.isGroup && item.children && item.children.length > 0) {
      const nested = findElementRenderContext(
        item.children,
        compiledItem?.children ?? [],
        targetId,
        item.id
      );
      if (nested) return nested;
    }
  }
  return null;
}

function getCompiledItemBoundsSvg(item: CompiledItemResult): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} | null {
  return getCompiledTreeBoundsSvg(item);
}

function expandAncestorsInTree(
  items: ConstructorElement[],
  targetId: string
): { items: ConstructorElement[]; changed: boolean } {
  let anyChanged = false;
  const next = items.map((item) => {
    if (item.id === targetId) {
      return item;
    }
    if (item.isGroup && item.children) {
      const childRes = expandAncestorsInTree(item.children, targetId);
      const containsTarget =
        childRes.changed || Boolean(findElementById(item.children, targetId));
      if (containsTarget && (item.collapsed || childRes.changed)) {
        anyChanged = true;
        return {
          ...item,
          collapsed: false,
          children: childRes.items,
        };
      }
    }
    return item;
  });
  return { items: anyChanged ? next : items, changed: anyChanged };
}

function ParamNumberInput({
  value,
  onCommit,
  className,
  title,
  ariaLabel,
}: {
  value: number;
  onCommit: (raw: string) => void;
  className?: string;
  title?: string;
  ariaLabel?: string;
}) {
  const [draft, setDraft] = useState<string>(String(value));
  const [focused, setFocused] = useState<boolean>(false);

  return (
    <input
      type="text"
      inputMode="decimal"
      title={title}
      aria-label={ariaLabel}
      value={focused ? draft : String(value)}
      onFocus={() => {
        setDraft(String(value));
        setFocused(true);
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (parseNumericInput(raw) !== null) {
          onCommit(raw);
        }
      }}
      onBlur={() => {
        setFocused(false);
        if (parseNumericInput(draft) !== null) {
          onCommit(draft);
        }
      }}
      className={className}
    />
  );
}

function CollapsibleLibrarySection({
  title,
  count,
  isCollapsed,
  onToggle,
  children,
}: {
  title: string;
  count: number;
  isCollapsed: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!isCollapsed}
        className="w-full flex items-center justify-between gap-2 px-1.5 py-1.5 mb-1.5 rounded hover:bg-slate-100 dark:hover:bg-neutral-800/80 text-left transition-colors cursor-pointer group"
      >
        <span className="flex items-center gap-1.5 min-w-0">
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 dark:text-neutral-500 group-hover:text-slate-700 dark:group-hover:text-neutral-300 shrink-0 transition-transform duration-150 ${
              isCollapsed ? '-rotate-90' : 'rotate-0'
            }`}
          />
          <span className="text-xs font-semibold text-slate-600 dark:text-neutral-300 group-hover:text-slate-900 dark:group-hover:text-neutral-50 truncate">
            {title}
          </span>
        </span>
        <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-neutral-500 shrink-0">
          {count}
        </span>
      </button>

      <AnimatePresence initial={false}>
        {!isCollapsed && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            className="overflow-hidden"
          >
            <div className="divide-y divide-slate-100 dark:divide-neutral-800 border border-slate-200 dark:border-neutral-800 rounded-md bg-white dark:bg-neutral-900">
              {count === 0 ? (
                <div className="px-3 py-2.5 text-[11px] text-slate-400 dark:text-neutral-500">
                  Нет совпадений
                </div>
              ) : (
                children
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

export default function CadDesigner() {
  const {
    dataset,
    setDataset,
    history,
    setHistory,
    scaleSizeTarget,
    setScaleSizeTarget,
    unitMode,
    setUnitMode,
    librarySearch,
    setLibrarySearch,
    collapsedSections,
    setCollapsedSections,
    drawingSettingsCollapsed,
    setDrawingSettingsCollapsed,
    selectedId,
    setSelectedId,
    selectionAnchorId,
    setSelectionAnchorId,
    insertPosition,
    setInsertPosition,
    selectedGroupIds,
    setSelectedGroupIds,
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
    zoom,
    setZoom,
    pan,
    setPan,
    hasInitialFit,
    setHasInitialFit,
    leftColWidth,
    setLeftColWidth,
    centerColWidth,
    setCenterColWidth,
    customConstructionMethods,
    methodSourceOverrides,
  } = useCadSession();

  const {
    elements,
    profileName,
    partMm,
    moduleParts,
    startXParts,
    closeContour,
    anchorPoint,
  } = history.present;
  const startXSplit = splitPartsToModulesAndParts(startXParts, moduleParts);

  const commitDrawingChange = useCallback(
    (
      updater: (curr: DrawingSnapshot) => DrawingSnapshot,
      coalesceKey?: string
    ) => {
      const now = Date.now();
      setHistory((h) => {
        const nextPresent = updater(h.present);
        if (JSON.stringify(nextPresent) === JSON.stringify(h.present)) {
          return h;
        }
        const canCoalesce = Boolean(
          coalesceKey &&
            h.lastEditMeta &&
            h.lastEditMeta.key === coalesceKey &&
            now - h.lastEditMeta.time < COALESCE_WINDOW_MS
        );
        if (canCoalesce) {
          return {
            past: h.past,
            present: nextPresent,
            future: [],
            lastEditMeta: { key: coalesceKey!, time: now },
          };
        }
        return {
          past: [...h.past.slice(-(MAX_HISTORY_STEPS - 1)), h.present],
          present: nextPresent,
          future: [],
          lastEditMeta: coalesceKey ? { key: coalesceKey, time: now } : null,
        };
      });
    },
    [setHistory]
  );

  const replacePresentElements = useCallback(
    (updater: (prev: ConstructorElement[]) => ConstructorElement[]) => {
      setHistory((h) => ({
        ...h,
        present: {
          ...h.present,
          elements: updater(h.present.elements),
        },
      }));
    },
    [setHistory]
  );

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState<'simple' | 'fit'>('simple');
  const [scrollTargetRequest, setScrollTargetRequest] = useState<{
    id: string;
    nonce: number;
    nearestOnly?: boolean;
  } | null>(null);
  const elementStackRef = useRef<HTMLDivElement | null>(null);
  const [groupNameInput, setGroupNameInput] = useState<string>('');
  const [savedGroupId, setSavedGroupId] = useState<string | null>(null);
  const [dragOrigin, setDragOrigin] = useState<{
    parentId: string | null;
    index: number;
  } | null>(null);

  const [isCanvasFullscreen, setIsCanvasFullscreen] = useState<boolean>(false);
  const [lastSelectedElementId, setLastSelectedElementId] = useState<string | null>(
    null
  );
  const [fullscreenCardCollapsed, setFullscreenCardCollapsed] =
    useState<boolean>(false);
  const rememberSelectedId = useCallback((id: string | null) => {
    if (!id) return;
    setLastSelectedElementId(id);
    setFullscreenCardCollapsed(false);
  }, []);
  const [canvasSettingsOpen, setCanvasSettingsOpen] = useState<boolean>(false);
  const [showConstructionLines, setShowConstructionLines] = useState<boolean>(false);
  const canvasSettingsRef = useRef<HTMLDivElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const [activeResizer, setActiveResizer] = useState<'left' | 'center' | null>(null);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({
    w: 1200,
    h: 800,
  });
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const didPanDragRef = useRef<boolean>(false);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number }>({
    x: 0,
    y: 0,
    panX: 0,
    panY: 0,
  });
  const [canvasTool, setCanvasTool] = useState<'cursor' | 'marquee'>('cursor');
  const [cursorScreen, setCursorScreen] = useState<{ x: number; y: number } | null>(
    null
  );
  const [cursorWorld, setCursorWorld] = useState<{ x: number; y: number } | null>(
    null
  );
  const [marqueeState, setMarqueeState] = useState<{
    anchorSvg: { x: number; y: number };
    currentSvg: { x: number; y: number };
    phase: 'pressing_first' | 'awaiting_second_click';
    additive: boolean;
    startClientX: number;
    startClientY: number;
    dragged: boolean;
  } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const axisLegendRef = useRef<HTMLDivElement | null>(null);
  const canvasToolsRef = useRef<HTMLDivElement | null>(null);
  const fullscreenCardRef = useRef<HTMLDivElement | null>(null);
  const undoRedoHudRef = useRef<HTMLDivElement | null>(null);
  const zoomControlsRef = useRef<HTMLDivElement | null>(null);
  const [hudObstacles, setHudObstacles] = useState<HudRect[]>([]);
  const lastCanvasMouseRef = useRef<{ x: number; y: number } | null>(null);
  const [loupeState, setLoupeState] = useState<CanvasLoupeState | null>(null);
  const [hoveredJunction, setHoveredJunction] = useState<{
    x: number;
    y: number;
    label: string;
  } | null>(null);
  const [termTooltip, setTermTooltip] = useState<{
    term: ArchitecturalTerm;
    left: number;
    top: number;
    placeAbove: boolean;
  } | null>(null);
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState<string>('');
  const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null);
  const [activeCanvasTag, setActiveCanvasTag] = useState<string | null>(null);
  const [hoveredSurfaceTag, setHoveredSurfaceTag] = useState<string | null>(null);
  const [isAnchorSelected, setIsAnchorSelected] = useState<boolean>(false);
  const [tagPickerMenu, setTagPickerMenu] = useState<{
    left: number;
    top: number;
    regions: TagSurfaceRegion[];
  } | null>(null);
  const tagPickerRef = useRef<HTMLDivElement | null>(null);
  const [libraryPreviewTarget, setLibraryPreviewTarget] =
    useState<LibraryPreviewTarget | null>(null);
  const libraryPreviewRef = useRef<HTMLDivElement | null>(null);
  const [batchTagDraft, setBatchTagDraft] = useState<string>('');

  const usedTagsInDrawing = useMemo(() => collectUsedTags(elements), [elements]);
  const resolvedTagFilter =
    activeTagFilter && usedTagsInDrawing.includes(activeTagFilter)
      ? activeTagFilter
      : null;
  const resolvedCanvasTag =
    activeCanvasTag && usedTagsInDrawing.includes(activeCanvasTag)
      ? activeCanvasTag
      : null;
  const activeStatusTag = resolvedCanvasTag ?? resolvedTagFilter;
  const tagColorMap = useMemo(
    () => buildTagColorMap(usedTagsInDrawing),
    [usedTagsInDrawing]
  );

  // Modals & notices
  const [importModalOpen, setImportModalOpen] = useState<boolean>(false);
  const [importText, setImportText] = useState<string>('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importBatch, setImportBatch] = useState<{
    dataset: PartsDataset;
    fileCount: number;
    nodeCount: number;
    skipped: string[];
  } | null>(null);
  const [isParsingImport, setIsParsingImport] = useState<boolean>(false);
  const [isDraggingImport, setIsDraggingImport] = useState<boolean>(false);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);

  const [exportJsonModalOpen, setExportJsonModalOpen] = useState<boolean>(false);
  const [exportModalTab, setExportModalTab] = useState<
    'profile' | 'custom' | 'methods'
  >('profile');
  const [copiedJson, setCopiedJson] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);

  const [sourceModalTarget, setSourceModalTarget] = useState<{
    elementId: string;
    elementLabel: string;
  } | null>(null);
  const [sourceDraftUrls, setSourceDraftUrls] = useState<
    Array<{ url: string; description: string }>
  >([]);
  const [sourceDraftPrinted, setSourceDraftPrinted] = useState<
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

  const resolvedAnchorRef = useMemo(
    () => resolveAnchorRefForElements(elements, anchorPoint),
    [elements, anchorPoint]
  );

  // Compile geometry reactively
  const compiled = useMemo(() => {
    const builder = new DXFBuilder(dataset);
    return builder.compileProfile(elements, {
      partMm,
      startXParts,
      close: closeContour,
      anchor: resolvedAnchorRef,
    });
  }, [dataset, elements, partMm, startXParts, closeContour, resolvedAnchorRef]);

  const resolvedAnchorStop = useMemo(
    () => resolveAnchorStop(compiled.items, resolvedAnchorRef),
    [compiled.items, resolvedAnchorRef]
  );

  const tagSurfaceRegions = useMemo(
    () => buildTagSurfaceRegions(compiled.items, elements, usedTagsInDrawing),
    [compiled.items, elements, usedTagsInDrawing]
  );

  const activeTagSurfaceBounds = useMemo(
    () =>
      activeStatusTag
        ? getTagSurfaceBoundsSvg(tagSurfaceRegions, activeStatusTag)
        : null,
    [activeStatusTag, tagSurfaceRegions]
  );

  const pendingCenterElementIdRef = useRef<string | null>(null);
  const pendingFitToScreenRef = useRef(false);

  const centerViewportOnItem = useCallback(
    (item: CompiledItemResult) => {
      const svgEl = svgRef.current;
      if (!svgEl) return;
      const bounds = getCompiledItemBoundsSvg(item);
      if (!bounds) return;

      const rect = svgEl.getBoundingClientRect();
      const viewW = Math.max(300, rect.width);
      const viewH = Math.max(300, rect.height);
      const centerX = (bounds.minX + bounds.maxX) / 2;
      const centerY = (bounds.minY + bounds.maxY) / 2;

      setPan({
        x: viewW / 2 - centerX * zoom,
        y: viewH / 2 - centerY * zoom,
      });
    },
    [setPan, zoom]
  );

  const measureHudObstacles = useCallback(
    (predictFullscreenCard = false): HudRect[] => {
      const svgEl = svgRef.current;
      if (!svgEl) return [];
      const base = svgEl.getBoundingClientRect();
      if (base.width <= 0 || base.height <= 0) return [];

      const toRect = (el: HTMLElement | null): HudRect | null => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return null;
        return {
          left: Math.round(r.left - base.left),
          top: Math.round(r.top - base.top),
          right: Math.round(r.right - base.left),
          bottom: Math.round(r.bottom - base.top),
        };
      };

      const out: HudRect[] = [];
      for (const el of [
        axisLegendRef.current,
        canvasToolsRef.current,
        canvasSettingsRef.current,
        fullscreenCardRef.current,
        undoRedoHudRef.current,
        zoomControlsRef.current,
      ]) {
        const rect = toRect(el);
        if (rect) out.push(rect);
      }

      if (
        predictFullscreenCard &&
        isCanvasFullscreen &&
        !fullscreenCardRef.current
      ) {
        const undoRect = toRect(undoRedoHudRef.current);
        const undoH = undoRect ? base.height - undoRect.top + 8 : 56;
        const cardW = Math.min(420, Math.max(200, base.width - 32));
        const cardH = fullscreenCardCollapsed
          ? 40
          : Math.min(Math.round(base.height * 0.5) + 44, 420);
        const cardBottom = base.height - 16 - undoH;
        out.push({
          left: 16,
          top: Math.max(56, cardBottom - cardH),
          right: 16 + cardW,
          bottom: cardBottom,
        });
      }

      return out;
    },
    [fullscreenCardCollapsed, isCanvasFullscreen]
  );

  const fitBoundsToScreen = useCallback(
    (
      bounds: { minX: number; maxX: number; minY: number; maxY: number },
      predictFullscreenCard = true
    ) => {
      const svgRect = svgRef.current?.getBoundingClientRect();
      const viewW = Math.max(300, svgRect?.width || viewportSize.w);
      const viewH = Math.max(300, svgRect?.height || viewportSize.h);

      const rawW = bounds.maxX - bounds.minX;
      const rawH = bounds.maxY - bounds.minY;
      const minSpan = Math.max(partMm * 0.1, 0.1);
      const contentW = Math.max(rawW, rawH * 0.2, minSpan);
      const contentH = Math.max(rawH, rawW * 0.2, minSpan);

      const padding = 0.68;
      const obstacles = measureHudObstacles(predictFullscreenCard);
      const safeRect = computeSafeFitRect({
        viewportSize: { w: viewW, h: viewH },
        obstacles,
        contentW,
        contentH,
        padding,
      });
      const safeW = Math.max(120, safeRect.right - safeRect.left);
      const safeH = Math.max(100, safeRect.bottom - safeRect.top);
      const rawScale = Math.min(
        (safeW * padding) / contentW,
        (safeH * padding) / contentH
      );
      const scale = Math.min(60, Math.max(0.01, rawScale));
      const centerX = (bounds.minX + bounds.maxX) / 2;
      const centerY = (bounds.minY + bounds.maxY) / 2;
      const targetCenterX = (safeRect.left + safeRect.right) / 2;
      const targetCenterY = (safeRect.top + safeRect.bottom) / 2;

      setHasInitialFit(true);
      setZoom(scale);
      setPan({
        x: targetCenterX - centerX * scale,
        y: targetCenterY - centerY * scale,
      });
    },
    [
      measureHudObstacles,
      partMm,
      setHasInitialFit,
      setPan,
      setZoom,
      viewportSize.h,
      viewportSize.w,
    ]
  );

  const fitItemToScreen = useCallback(
    (item: CompiledItemResult) => {
      const bounds = getCompiledItemBoundsSvg(item);
      if (!bounds) return;
      fitBoundsToScreen(bounds, true);
    },
    [fitBoundsToScreen]
  );

  const ensureBoundsInViewAtCurrentZoom = useCallback(
    (bounds: { minX: number; maxX: number; minY: number; maxY: number }) => {
      const viewW = Math.max(300, viewportSize.w);
      const viewH = Math.max(300, viewportSize.h);
      const x1 = pan.x + bounds.minX * zoom;
      const x2 = pan.x + bounds.maxX * zoom;
      const y1 = pan.y + bounds.minY * zoom;
      const y2 = pan.y + bounds.maxY * zoom;
      const margin = 36;

      const isVisible =
        x2 >= margin &&
        x1 <= viewW - margin &&
        y2 >= margin &&
        y1 <= viewH - margin;
      if (isVisible) return;

      const centerX = (bounds.minX + bounds.maxX) / 2;
      const centerY = (bounds.minY + bounds.maxY) / 2;
      setPan({
        x: viewW / 2 - centerX * zoom,
        y: viewH / 2 - centerY * zoom,
      });
    },
    [pan.x, pan.y, setPan, viewportSize.h, viewportSize.w, zoom]
  );

  const ensureItemInViewAtCurrentZoom = useCallback(
    (item: CompiledItemResult) => {
      const bounds = getCompiledItemBoundsSvg(item);
      if (!bounds) return;
      ensureBoundsInViewAtCurrentZoom(bounds);
    },
    [ensureBoundsInViewAtCurrentZoom]
  );

  // Fit profile to SVG viewport
  const fitToScreen = useCallback(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const rect = svgEl.getBoundingClientRect();
    const viewW = Math.max(300, rect.width);
    const viewH = Math.max(300, rect.height);

    const allBounds = getCompiledItemsBoundsSvg(compiled.items);
    const minX = Math.min(0, compiled.minX, allBounds ? allBounds.minX : 0);
    const maxX = Math.max(
      partMm * 10,
      compiled.maxX,
      allBounds ? allBounds.maxX : 0
    );
    const minY = allBounds ? Math.min(0, allBounds.minY) : 0; // SVG y = -cadY
    const maxY = allBounds
      ? Math.max(0, allBounds.maxY, allBounds.minY + partMm * 10)
      : partMm * 10;

    const contentW = Math.max(10, maxX - minX);
    const contentH = Math.max(10, maxY - minY);

    const padding = 0.72;
    const obstacles = measureHudObstacles(false);
    const safeRect = computeSafeFitRect({
      viewportSize: { w: viewW, h: viewH },
      obstacles,
      contentW,
      contentH,
      padding,
    });
    const safeW = Math.max(120, safeRect.right - safeRect.left);
    const safeH = Math.max(100, safeRect.bottom - safeRect.top);
    const scale = Math.min(
      (safeW * padding) / contentW,
      (safeH * padding) / contentH
    );
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const targetCenterX = (safeRect.left + safeRect.right) / 2;
    const targetCenterY = (safeRect.top + safeRect.bottom) / 2;

    setZoom(scale);
    setPan({
      x: targetCenterX - centerX * scale,
      y: targetCenterY - centerY * scale,
    });
  }, [
    compiled.items,
    compiled.maxX,
    compiled.minX,
    measureHudObstacles,
    partMm,
    setPan,
    setZoom,
  ]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    let frameId = 0;
    const updateSize = () => {
      const rect = svgEl.getBoundingClientRect();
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
        updateSize();
      });
    };
    updateSize();
    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(svgEl);
    return () => {
      if (frameId) window.cancelAnimationFrame(frameId);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (hasInitialFit) return;
    const timer = setTimeout(() => {
      setHasInitialFit(true);
      fitToScreen();
    }, 60);
    return () => clearTimeout(timer);
  }, [fitToScreen, hasInitialFit, setHasInitialFit]);

  useEffect(() => {
    if (pendingFitToScreenRef.current && compiled.items.length > 0) {
      pendingFitToScreenRef.current = false;
      pendingCenterElementIdRef.current = null;
      fitToScreen();
      return;
    }
    const targetId = pendingCenterElementIdRef.current;
    if (!targetId) return;
    const item = findCompiledById(compiled.items, targetId);
    if (!item) return;
    pendingCenterElementIdRef.current = null;
    centerViewportOnItem(item);
  }, [compiled, centerViewportOnItem, fitToScreen]);

  useEffect(() => {
    if (!isCanvasFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !isAnchorSelected &&
        !tagPickerMenu &&
        !marqueeState &&
        canvasTool !== 'marquee' &&
        !loupeState &&
        !libraryPreviewTarget &&
        !editingTagId &&
        !sourceModalTarget &&
        !canvasSettingsOpen &&
        !importModalOpen &&
        !exportJsonModalOpen
      ) {
        setIsCanvasFullscreen(false);
        setTimeout(() => fitToScreen(), 50);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    canvasSettingsOpen,
    canvasTool,
    editingTagId,
    exportJsonModalOpen,
    fitToScreen,
    importModalOpen,
    isAnchorSelected,
    isCanvasFullscreen,
    libraryPreviewTarget,
    loupeState,
    marqueeState,
    sourceModalTarget,
    tagPickerMenu,
  ]);

  const startColumnResize = (which: 'left' | 'center', e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const initialLeft = leftColWidth;
    const initialCenter = centerColWidth;
    const workspaceWidth =
      workspaceRef.current?.getBoundingClientRect().width ?? window.innerWidth;
    const minCanvasWidth = 280;

    setActiveResizer(which);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX;
      if (which === 'left') {
        const maxLeft = Math.max(220, workspaceWidth - initialCenter - minCanvasWidth);
        const nextLeft = Math.round(
          Math.max(220, Math.min(maxLeft, initialLeft + delta))
        );
        setLeftColWidth(nextLeft);
      } else {
        const maxCenter = Math.max(300, workspaceWidth - initialLeft - minCanvasWidth);
        const nextCenter = Math.round(
          Math.max(300, Math.min(maxCenter, initialCenter + delta))
        );
        setCenterColWidth(nextCenter);
      }
    };

    const stopResize = () => {
      setActiveResizer(null);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', stopResize);
      window.removeEventListener('blur', stopResize);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', stopResize);
    window.addEventListener('blur', stopResize);
  };

  useEffect(() => {
    if (!canvasSettingsOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (
        canvasSettingsRef.current &&
        !canvasSettingsRef.current.contains(e.target as Node)
      ) {
        setCanvasSettingsOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCanvasSettingsOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [canvasSettingsOpen]);

  const toggleCanvasFullscreen = () => {
    if (!isCanvasFullscreen) {
      const activeId =
        selectedId ??
        (selectedGroupIds.length > 0
          ? selectedGroupIds[selectedGroupIds.length - 1]
          : null);
      if (activeId) {
        rememberSelectedId(activeId);
      }
    }
    setLoupeState(null);
    setIsCanvasFullscreen((prev) => !prev);
    setTimeout(() => fitToScreen(), 50);
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    setTagPickerMenu(null);
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const rect = svgEl.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextZoom = Math.min(60, Math.max(0.01, zoom * factor));
    const ratio = nextZoom / zoom;

    setPan({
      x: mouseX - (mouseX - pan.x) * ratio,
      y: mouseY - (mouseY - pan.y) * ratio,
    });
    setZoom(nextZoom);
  };

  // Element builders
  const addBasePrimitive = (name: string) => {
    const spec = BASE_PRIMITIVES.find((p) => p.name === name);
    if (!spec) return;
    const args: Record<string, ParamExpr | boolean> = {};
    for (const a of spec.args) {
      if (a.type === 'boolean') {
        args[a.key] = Boolean(a.defaultValue);
      } else if (DIMENSIONLESS_KEYS.has(a.key)) {
        args[a.key] = Number(a.defaultValue);
      } else {
        args[a.key] = makePartExpr(Number(a.defaultValue));
      }
    }
    let nextStartXParts = startXParts;
    if (name === 'column' && elements.length === 0 && startXParts === 0) {
      const defaultTopRadius = spec.args.find((a) => a.key === 'top_radius')?.defaultValue;
      nextStartXParts = typeof defaultTopRadius === 'number' ? defaultTopRadius : 9.5;
    }
    const next: ConstructorElement = { id: makeId(), name, args };
    setHasInitialFit(true);
    pendingCenterElementIdRef.current = next.id;
    commitDrawingChange((curr) => {
      const pinnedAnchor = resolveAnchorRefForElements(
        curr.elements,
        curr.anchorPoint
      );
      const nextElements = insertElementInTree(
        curr.elements,
        next,
        insertPosition,
        selectedId
      );
      return {
        ...curr,
        startXParts: nextStartXParts,
        elements: nextElements,
        anchorPoint: pinnedAnchor ?? getDefaultAnchorRef(nextElements),
      };
    });
    setIsAnchorSelected(false);
    setSelectedId(next.id);
    rememberSelectedId(next.id);
    setSelectionAnchorId(next.id);
    setSelectedGroupIds([]);
    setSelectionMode('simple');
    setScrollTargetRequest((prev) => ({
      id: next.id,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  };

  const addLibraryNode = (name: string) => {
    const node = dataset[name];
    if (!node) return;
    const isFirstElement = elements.length === 0;
    const savedSettings = isFirstElement ? node.drawingSettings : undefined;
    const shouldExpandComposite = Boolean(
      isFirstElement &&
        savedSettings?.anchorPoint &&
        node.level >= 1 &&
        node.parts.length > 0
    );
    const args = buildDefaultArgsForLibraryNode(node);
    const nextTag = sanitizeTag(node.tag);
    const next: ConstructorElement = shouldExpandComposite
      ? instantiateLibraryNodeElement(name, args, dataset, makeId, {
          collapsed: true,
        })
      : {
          id: makeId(),
          name,
          args,
          ...(nextTag ? { tag: nextTag } : {}),
          ...(node.source ? { source: sanitizeSourceInfo(node.source) } : {}),
        };

    if (savedSettings?.scaleSizeTarget) {
      setScaleSizeTarget(savedSettings.scaleSizeTarget);
    }

    setHasInitialFit(true);
    if (isFirstElement && (savedSettings || node.level >= 1)) {
      pendingCenterElementIdRef.current = null;
      pendingFitToScreenRef.current = true;
    } else {
      pendingFitToScreenRef.current = false;
      pendingCenterElementIdRef.current = next.id;
    }

    commitDrawingChange((curr) => {
      const currIsFirst = curr.elements.length === 0;
      const currSettings = currIsFirst ? node.drawingSettings : undefined;
      const pinnedAnchor = currIsFirst
        ? null
        : resolveAnchorRefForElements(curr.elements, curr.anchorPoint);
      const nextElements = insertElementInTree(
        curr.elements,
        next,
        insertPosition,
        selectedId
      );
      const resolvedSavedAnchor = currSettings?.anchorPoint
        ? resolveAnchorFromDrawingSettings(
            nextElements,
            dataset,
            currSettings.anchorPoint
          )
        : null;
      const savedStartXParts = currSettings?.anchorPoint?.startXParts;
      const nextStartXParts =
        currIsFirst &&
        typeof savedStartXParts === 'number' &&
        Number.isFinite(savedStartXParts)
          ? savedStartXParts
          : curr.startXParts;
      const shouldRenameProfile =
        currIsFirst &&
        currSettings &&
        (!curr.profileName.trim() ||
          curr.profileName === 'custom_profile' ||
          curr.profileName === PRESET_TUSCAN_PEDESTAL.name);

      return {
        ...curr,
        ...(currSettings
          ? {
              moduleParts: currSettings.moduleParts,
              partMm: currSettings.partMm,
              startXParts: nextStartXParts,
              ...(shouldRenameProfile ? { profileName: name } : {}),
            }
          : {}),
        elements: nextElements,
        anchorPoint:
          resolvedSavedAnchor ?? pinnedAnchor ?? getDefaultAnchorRef(nextElements),
      };
    });
    setIsAnchorSelected(false);
    setSelectedId(next.id);
    rememberSelectedId(next.id);
    setSelectionAnchorId(next.id);
    setSelectedGroupIds([]);
    setSelectionMode('simple');
    setScrollTargetRequest((prev) => ({
      id: next.id,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  };

  const updateElementArg = (
    id: string,
    key: string,
    rawValue: string | boolean
  ) => {
    const coalesceKey =
      typeof rawValue === 'boolean' || key === 'quarter'
        ? undefined
        : `arg:${id}:${key}`;
    commitDrawingChange(
      (curr) => ({
        ...curr,
        elements: updateElementInTree(curr.elements, id, (el) => {
          const nextArgs = { ...el.args };
          if (typeof rawValue === 'boolean') {
            nextArgs[key] = rawValue;
          } else if (DIMENSIONLESS_KEYS.has(key)) {
            const parsed = Number(rawValue.replace(',', '.'));
            nextArgs[key] = Number.isFinite(parsed)
              ? key === 'quarter'
                ? Math.min(4, Math.max(1, Math.round(parsed)))
                : Math.max(4, Math.round(parsed))
              : 1;
          } else {
            // Parse decimal or fraction like "3/2"
            const trimmed = rawValue.trim().replace(',', '.');
            let numeric = Number(trimmed);
            if (!Number.isFinite(numeric)) {
              const frac = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
              if (frac && Number(frac[2]) !== 0) {
                numeric = Number(frac[1]) / Number(frac[2]);
              }
            }
            if (!Number.isFinite(numeric)) return el;
            const partsCoeff = unitMode === 'mm' ? numeric / curr.partMm : numeric;
            nextArgs[key] = makePartExpr(partsCoeff);
          }
          return { ...el, args: nextArgs };
        }),
      }),
      coalesceKey
    );
  };

  const moveElement = (parentId: string | null, index: number, delta: -1 | 1) => {
    commitDrawingChange((curr) => ({
      ...curr,
      elements: moveElementInList(curr.elements, parentId, index, delta),
    }));
  };

  const duplicateElement = (parentId: string | null, index: number) => {
    commitDrawingChange((curr) => ({
      ...curr,
      elements: duplicateElementInList(curr.elements, parentId, index, makeId),
    }));
  };

  const removeElement = (id: string) => {
    commitDrawingChange((curr) => {
      const nextElements = removeElementFromTree(curr.elements, id);
      return {
        ...curr,
        elements: nextElements,
        anchorPoint: resolveAnchorAfterRemoval(
          curr.elements,
          nextElements,
          curr.anchorPoint
        ),
        profileName:
          nextElements.length === 0 &&
          curr.profileName === PRESET_TUSCAN_PEDESTAL.name
            ? 'custom_profile'
            : curr.profileName,
      };
    });
    setSelectedGroupIds((prev) => prev.filter((item) => item !== id));
    if (selectedId === id) setSelectedId(null);
    if (selectionAnchorId === id) setSelectionAnchorId(null);
    setIsAnchorSelected(false);
  };

  const activeSelectionIds = useMemo(() => {
    const raw =
      selectedGroupIds.length > 0
        ? selectedGroupIds
        : selectedId
          ? [selectedId]
          : [];
    return raw.filter((id) => Boolean(findElementById(elements, id)));
  }, [elements, selectedGroupIds, selectedId]);

  const selectAnchorPoint = useCallback(() => {
    if (elements.length === 0) return;
    setSelectedId(null);
    setSelectionAnchorId(null);
    setSelectedGroupIds([]);
    setSelectionMode('simple');
    setActiveCanvasTag(null);
    setTagPickerMenu(null);
    setIsAnchorSelected(true);
  }, [elements.length, setSelectedGroupIds, setSelectedId, setSelectionAnchorId]);

  const moveAnchorPoint = useCallback(
    (delta: -1 | 1) => {
      const nextStop = stepAnchorStop(compiled.items, resolvedAnchorRef, delta);
      if (!nextStop) return;
      const nextStartXParts = Number((nextStop.point.x / partMm).toFixed(4));
      const nextAnchorX = nextStartXParts * partMm;
      const prevAnchorPoint = compiled.anchorPoint;
      commitDrawingChange(
        (curr) => ({
          ...curr,
          startXParts: Number((nextStop.point.x / curr.partMm).toFixed(4)),
          anchorPoint: {
            elementId: nextStop.elementId,
            edge: nextStop.edge,
          },
        }),
        'anchorMove'
      );
      setPan((prev) =>
        computePanForStationaryAnchor({
          pan: prev,
          zoom,
          prevAnchorPoint,
          nextAnchorX,
        })
      );
    },
    [
      commitDrawingChange,
      compiled.anchorPoint,
      compiled.items,
      partMm,
      resolvedAnchorRef,
      setPan,
      zoom,
    ]
  );

  const fitSelectedOrAllToScreen = useCallback(() => {
    setTagPickerMenu(null);
    if (activeSelectionIds.length > 0) {
      const selectedItems = activeSelectionIds
        .map((id) => findCompiledById(compiled.items, id))
        .filter((item): item is CompiledItemResult => Boolean(item));
      const bounds = getCompiledItemsBoundsSvg(selectedItems);
      if (bounds) {
        setSelectionMode('fit');
        fitBoundsToScreen(bounds, true);
        return;
      }
    }
    if (activeTagSurfaceBounds) {
      setSelectionMode('fit');
      fitBoundsToScreen(activeTagSurfaceBounds, false);
      return;
    }
    setSelectionMode('simple');
    fitToScreen();
  }, [
    activeSelectionIds,
    activeTagSurfaceBounds,
    compiled.items,
    fitBoundsToScreen,
    fitToScreen,
  ]);

  const sanitizeSelectionForElements = useCallback(
    (nextElements: ConstructorElement[]) => {
      setSelectedId((curr) =>
        curr && findElementById(nextElements, curr) ? curr : null
      );
      setSelectionAnchorId((curr) =>
        curr && findElementById(nextElements, curr) ? curr : null
      );
      setSelectedGroupIds((curr) =>
        curr.filter((id) => Boolean(findElementById(nextElements, id)))
      );
    },
    [setSelectedGroupIds, setSelectedId, setSelectionAnchorId]
  );

  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;

  const handleUndo = useCallback(() => {
    if (history.past.length === 0) return;
    const previous = history.past[history.past.length - 1];
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const prevSnapshot = h.past[h.past.length - 1];
      return {
        past: h.past.slice(0, -1),
        present: prevSnapshot,
        future: [h.present, ...h.future],
        lastEditMeta: null,
      };
    });
    sanitizeSelectionForElements(previous.elements);
    setIsAnchorSelected(false);
  }, [history.past, sanitizeSelectionForElements, setHistory]);

  const handleRedo = useCallback(() => {
    if (history.future.length === 0) return;
    const next = history.future[0];
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const nextSnapshot = h.future[0];
      return {
        past: [...h.past.slice(-(MAX_HISTORY_STEPS - 1)), h.present],
        present: nextSnapshot,
        future: h.future.slice(1),
        lastEditMeta: null,
      };
    });
    sanitizeSelectionForElements(next.elements);
    setIsAnchorSelected(false);
  }, [history.future, sanitizeSelectionForElements, setHistory]);

  const removeSelectedElements = useCallback(() => {
    if (activeSelectionIds.length === 0) return;
    const removeSet = new Set(activeSelectionIds);
    commitDrawingChange((curr) => {
      const nextElements = removeElementsFromTree(curr.elements, removeSet);
      return {
        ...curr,
        elements: nextElements,
        anchorPoint: resolveAnchorAfterRemoval(
          curr.elements,
          nextElements,
          curr.anchorPoint
        ),
        profileName:
          nextElements.length === 0 &&
          curr.profileName === PRESET_TUSCAN_PEDESTAL.name
            ? 'custom_profile'
            : curr.profileName,
      };
    });
    setSelectedGroupIds([]);
    setSelectionMode('simple');
    setIsAnchorSelected(false);
    if (selectedId && removeSet.has(selectedId)) {
      setSelectedId(null);
    }
    if (selectionAnchorId && removeSet.has(selectionAnchorId)) {
      setSelectionAnchorId(null);
    }
  }, [
    activeSelectionIds,
    commitDrawingChange,
    selectedId,
    selectionAnchorId,
    setSelectedGroupIds,
    setSelectedId,
    setSelectionAnchorId,
  ]);

  const revealAndScrollToElement = useCallback(
    (id: string, nearestOnly = false) => {
      replacePresentElements((prev) => {
        const res = expandAncestorsInTree(prev, id);
        return res.changed ? res.items : prev;
      });
      setScrollTargetRequest((prev) => ({
        id,
        nonce: (prev?.nonce ?? 0) + 1,
        nearestOnly,
      }));
    },
    [replacePresentElements]
  );

  const navigateSelectedElement = useCallback(
    (delta: -1 | 1) => {
      const currentId = selectedId ?? activeSelectionIds[0] ?? null;
      if (!currentId) return;

      const visibleIds = getVisibleElementIdsInOrder(elements);
      let orderedIds = visibleIds;
      let currIndex = visibleIds.indexOf(currentId);
      if (currIndex === -1) {
        const allIds = getAllElementIdsInOrder(elements);
        orderedIds = allIds;
        currIndex = allIds.indexOf(currentId);
      }
      if (currIndex === -1) return;

      const nextIndex = currIndex + delta;
      if (nextIndex < 0 || nextIndex >= orderedIds.length) return;
      const nextId = orderedIds[nextIndex];

      setSelectedId(nextId);
      rememberSelectedId(nextId);
      setSelectionAnchorId(nextId);
      setSelectedGroupIds([]);
      setIsAnchorSelected(false);
      revealAndScrollToElement(nextId, true);

      const compiledItem = findCompiledById(compiled.items, nextId);
      if (compiledItem) {
        if (selectionMode === 'fit') {
          fitItemToScreen(compiledItem);
        } else {
          ensureItemInViewAtCurrentZoom(compiledItem);
        }
      }
    },
    [
      activeSelectionIds,
      compiled.items,
      elements,
      ensureItemInViewAtCurrentZoom,
      fitItemToScreen,
      rememberSelectedId,
      revealAndScrollToElement,
      selectedId,
      selectionMode,
      setSelectedGroupIds,
      setSelectedId,
      setSelectionAnchorId,
    ]
  );

  const navigateTagSurface = useCallback(
    (delta: -1 | 1) => {
      if (!activeStatusTag) return;
      const nextTag = getAdjacentTagSurface(
        tagSurfaceRegions,
        activeStatusTag,
        delta
      );
      if (!nextTag) return;

      setTagPickerMenu(null);
      if (resolvedCanvasTag) {
        setActiveCanvasTag(nextTag);
      } else {
        setActiveTagFilter(nextTag);
      }

      const nextBounds = getTagSurfaceBoundsSvg(tagSurfaceRegions, nextTag);
      if (nextBounds) {
        if (selectionMode === 'fit') {
          fitBoundsToScreen(nextBounds, false);
        } else {
          ensureBoundsInViewAtCurrentZoom(nextBounds);
        }
      }
    },
    [
      activeStatusTag,
      ensureBoundsInViewAtCurrentZoom,
      fitBoundsToScreen,
      resolvedCanvasTag,
      selectionMode,
      tagSurfaceRegions,
    ]
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (sourceModalTarget) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setSourceModalTarget(null);
        }
        return;
      }
      if (importModalOpen || exportJsonModalOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        editingTagId ||
        (target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable))
      ) {
        return;
      }

      if (e.key === 'Escape') {
        if (libraryPreviewTarget) {
          e.preventDefault();
          setLibraryPreviewTarget(null);
          return;
        }
        if (tagPickerMenu) {
          e.preventDefault();
          setTagPickerMenu(null);
          return;
        }
        if (isAnchorSelected) {
          e.preventDefault();
          setIsAnchorSelected(false);
          return;
        }
        if (marqueeState) {
          e.preventDefault();
          setMarqueeState(null);
          return;
        }
        if (canvasTool === 'marquee') {
          e.preventDefault();
          setCanvasTool('cursor');
          return;
        }
        if (loupeState) {
          e.preventDefault();
          setLoupeState(null);
          return;
        }
      }

      if (isLoupeToggleHotkey(e)) {
        e.preventDefault();
        setLoupeState((prev) => {
          if (prev) return null;
          return createCanvasLoupeState({
            cursorScreen: lastCanvasMouseRef.current,
            pan,
            zoom,
            viewportSize,
          });
        });
        return;
      }

      const isCtrlOrMeta = e.ctrlKey || e.metaKey;
      if (isCtrlOrMeta && !e.altKey) {
        if (e.code === 'KeyZ' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if ((e.code === 'KeyZ' && e.shiftKey) || (e.code === 'KeyY' && !e.shiftKey)) {
          e.preventDefault();
          handleRedo();
          return;
        }
      }

      if (
        (e.key === 'ArrowDown' || e.key === 'ArrowUp') &&
        !e.altKey &&
        !isCtrlOrMeta
      ) {
        const delta: -1 | 1 = e.key === 'ArrowDown' ? 1 : -1;
        if (isAnchorSelected) {
          e.preventDefault();
          moveAnchorPoint(delta);
          return;
        }
        const currentId = selectedId ?? activeSelectionIds[0] ?? null;
        if (currentId) {
          e.preventDefault();
          navigateSelectedElement(delta);
          return;
        }
        if (activeStatusTag) {
          e.preventDefault();
          navigateTagSurface(delta);
        }
        return;
      }

      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      if (activeSelectionIds.length > 0) {
        e.preventDefault();
        removeSelectedElements();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeSelectionIds,
    activeStatusTag,
    canvasTool,
    editingTagId,
    exportJsonModalOpen,
    handleRedo,
    handleUndo,
    importModalOpen,
    isAnchorSelected,
    libraryPreviewTarget,
    loupeState,
    marqueeState,
    moveAnchorPoint,
    navigateSelectedElement,
    navigateTagSurface,
    pan,
    removeSelectedElements,
    selectedId,
    sourceModalTarget,
    tagPickerMenu,
    viewportSize,
    zoom,
  ]);

  useEffect(() => {
    if (!scrollTargetRequest) return;
    const container = elementStackRef.current;
    if (!container) return;

    const cards = container.querySelectorAll<HTMLElement>('[data-element-id]');
    const cardEl = Array.from(cards).find(
      (node) => node.dataset.elementId === scrollTargetRequest.id
    );
    if (!cardEl) return;

    if (container.scrollHeight > container.clientHeight + 2) {
      const containerRect = container.getBoundingClientRect();
      const cardRect = cardEl.getBoundingClientRect();
      if (scrollTargetRequest.nearestOnly) {
        if (
          cardRect.top >= containerRect.top + 8 &&
          cardRect.bottom <= containerRect.bottom - 8
        ) {
          return;
        }
        const deltaTop =
          cardRect.top < containerRect.top + 8
            ? cardRect.top - containerRect.top - 12
            : cardRect.bottom - containerRect.bottom + 12;
        container.scrollTo({
          top: Math.max(0, container.scrollTop + deltaTop),
          behavior: 'smooth',
        });
        return;
      }
      const offsetTop = cardRect.top - containerRect.top + container.scrollTop;
      const targetTop =
        offsetTop - container.clientHeight / 2 + cardRect.height / 2;
      container.scrollTo({
        top: Math.max(0, targetTop),
        behavior: 'smooth',
      });
    } else {
      cardEl.scrollIntoView({
        behavior: 'smooth',
        block: scrollTargetRequest.nearestOnly ? 'nearest' : 'center',
      });
    }
  }, [scrollTargetRequest]);

  const handleElementClick = (
    id: string,
    opts: { ctrlOrMeta: boolean; shiftKey: boolean; fromCanvas?: boolean }
  ) => {
    setIsAnchorSelected(false);
    setSelectionMode('simple');
    if (opts.shiftKey) {
      const anchor = selectionAnchorId ?? selectedId;
      if (anchor) {
        const rangeIds = getRangeSelectionIds(elements, anchor, id);
        if (opts.ctrlOrMeta) {
          setSelectedGroupIds((prev) => {
            const base = prev.length > 0 ? prev : [anchor];
            return Array.from(new Set([...base, ...rangeIds]));
          });
        } else {
          setSelectedGroupIds(rangeIds.length > 1 ? rangeIds : []);
        }
        setSelectedId(id);
        rememberSelectedId(id);
        if (opts.fromCanvas) {
          revealAndScrollToElement(id);
        }
        return;
      }
    }

    if (opts.ctrlOrMeta) {
      const base =
        selectedGroupIds.length > 0
          ? selectedGroupIds
          : selectedId
            ? [selectedId]
            : [];
      if (base.includes(id)) {
        const next = base.filter((x) => x !== id);
        setSelectedGroupIds(next);
        if (selectedId === id) {
          const fallbackId = next.length > 0 ? next[next.length - 1] : null;
          setSelectedId(fallbackId);
          rememberSelectedId(fallbackId);
        }
      } else {
        setSelectedGroupIds([...base, id]);
        setSelectedId(id);
        rememberSelectedId(id);
        if (opts.fromCanvas) {
          revealAndScrollToElement(id);
        }
      }
      setSelectionAnchorId(id);
      return;
    }

    setSelectedId(id);
    rememberSelectedId(id);
    setSelectionAnchorId(id);
    setSelectedGroupIds([]);
    if (opts.fromCanvas) {
      revealAndScrollToElement(id);
    }
  };

  const handleElementDoubleClick = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (
      (e.target as HTMLElement).closest(
        'input, select, button, a, label, textarea'
      )
    ) {
      return;
    }
    if (typeof window !== 'undefined') {
      window.getSelection()?.removeAllRanges();
    }
    setIsAnchorSelected(false);
    setSelectionMode('fit');
    setSelectedId(id);
    rememberSelectedId(id);
    setSelectionAnchorId(id);
    setSelectedGroupIds([]);
    const compiledItem = findCompiledById(compiled.items, id);
    if (compiledItem) {
      fitItemToScreen(compiledItem);
    }
  };

  const clientToSvgCoords = useCallback(
    (clientX: number, clientY: number) => {
      const svgEl = svgRef.current;
      if (!svgEl) return null;
      const rect = svgEl.getBoundingClientRect();
      const screenX = clientX - rect.left;
      const screenY = clientY - rect.top;
      return {
        screenX,
        screenY,
        svgX: (screenX - pan.x) / zoom,
        svgY: (screenY - pan.y) / zoom,
      };
    },
    [pan.x, pan.y, zoom]
  );

  const clearCanvasSelection = useCallback(() => {
    const prevActiveId =
      selectedId ??
      (selectedGroupIds.length > 0
        ? selectedGroupIds[selectedGroupIds.length - 1]
        : null);
    if (prevActiveId) {
      setLastSelectedElementId(prevActiveId);
    }
    setSelectedId(null);
    setSelectionAnchorId(null);
    setSelectedGroupIds([]);
    setSelectionMode('simple');
    setActiveCanvasTag(null);
    setIsAnchorSelected(false);
  }, [
    selectedGroupIds,
    selectedId,
    setSelectedGroupIds,
    setSelectedId,
    setSelectionAnchorId,
  ]);

  const finalizeMarqueeSelection = useCallback(
    (
      anchorSvg: { x: number; y: number },
      endSvg: { x: number; y: number },
      additive: boolean
    ) => {
      const rectSvg = normalizeMarqueeRect(anchorSvg, endSvg);
      const widthPx = (rectSvg.maxX - rectSvg.minX) * zoom;
      const heightPx = (rectSvg.maxY - rectSvg.minY) * zoom;

      if (widthPx < 4 && heightPx < 4) {
        if (!additive) {
          clearCanvasSelection();
        }
        return;
      }

      const mode = resolveMarqueeSelectionMode(anchorSvg, endSvg);
      const matchedIds = selectElementsInMarquee({
        compiledItems: compiled.items,
        elements,
        rectSvg,
        mode,
        toleranceMm:
          mode === 'crossing'
            ? Math.min(0.02, 0.5 / Math.max(zoom, 0.01))
            : Math.min(Math.max(partMm * 0.15, 0.5), 2 / Math.max(zoom, 0.01)),
      });

      const nextIds = additive
        ? Array.from(new Set([...activeSelectionIds, ...matchedIds]))
        : matchedIds;

      if (nextIds.length === 0) {
        if (!additive) {
          clearCanvasSelection();
        }
        return;
      }

      setSelectionMode('simple');
      setActiveCanvasTag(null);
      setIsAnchorSelected(false);
      if (nextIds.length === 1) {
        const onlyId = nextIds[0];
        setSelectedId(onlyId);
        rememberSelectedId(onlyId);
        setSelectionAnchorId(onlyId);
        setSelectedGroupIds([]);
        revealAndScrollToElement(onlyId, true);
      } else {
        const lastId = nextIds[nextIds.length - 1];
        setSelectedGroupIds(nextIds);
        setSelectedId(lastId);
        rememberSelectedId(lastId);
        setSelectionAnchorId(nextIds[0]);
        revealAndScrollToElement(lastId, true);
      }
    },
    [
      activeSelectionIds,
      clearCanvasSelection,
      compiled.items,
      elements,
      partMm,
      rememberSelectedId,
      revealAndScrollToElement,
      setSelectedGroupIds,
      setSelectedId,
      setSelectionAnchorId,
      zoom,
    ]
  );

  useEffect(() => {
    if (!isPanning) return;
    const handleWindowMove = (e: PointerEvent) => {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      if (Math.hypot(dx, dy) > 4) {
        didPanDragRef.current = true;
      }
      setPan({
        x: panStartRef.current.panX + dx,
        y: panStartRef.current.panY + dy,
      });
    };
    const stopPan = () => {
      setIsPanning(false);
      setTimeout(() => {
        didPanDragRef.current = false;
      }, 0);
    };
    window.addEventListener('pointermove', handleWindowMove);
    window.addEventListener('pointerup', stopPan);
    window.addEventListener('pointercancel', stopPan);
    window.addEventListener('blur', stopPan);
    return () => {
      window.removeEventListener('pointermove', handleWindowMove);
      window.removeEventListener('pointerup', stopPan);
      window.removeEventListener('pointercancel', stopPan);
      window.removeEventListener('blur', stopPan);
    };
  }, [isPanning, setPan]);

  useEffect(() => {
    if (!tagPickerMenu) return;
    const handleOutsidePointerDown = (e: PointerEvent) => {
      if (tagPickerRef.current && !tagPickerRef.current.contains(e.target as Node)) {
        setTagPickerMenu(null);
      }
    };
    window.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => {
      window.removeEventListener('pointerdown', handleOutsidePointerDown);
    };
  }, [tagPickerMenu]);

  useEffect(() => {
    if (!libraryPreviewTarget) return;
    const handleOutsidePointerDown = (e: PointerEvent) => {
      const targetEl = e.target as HTMLElement | null;
      if (
        libraryPreviewRef.current &&
        libraryPreviewRef.current.contains(targetEl)
      ) {
        return;
      }
      if (targetEl?.closest('[data-library-preview-row]')) {
        return;
      }
      setLibraryPreviewTarget(null);
    };
    window.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => {
      window.removeEventListener('pointerdown', handleOutsidePointerDown);
    };
  }, [libraryPreviewTarget]);

  useEffect(() => {
    if (!marqueeState || marqueeState.phase !== 'awaiting_second_click') return;
    const handleOutsidePointerDown = (e: PointerEvent) => {
      if (svgRef.current && !svgRef.current.contains(e.target as Node)) {
        setMarqueeState(null);
      }
    };
    window.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => {
      window.removeEventListener('pointerdown', handleOutsidePointerDown);
    };
  }, [marqueeState]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    // Middle mouse button (wheel held down) or touch starts canvas pan
    if (e.button === 1 || e.pointerType === 'touch') {
      e.preventDefault();
      e.stopPropagation();
      setTagPickerMenu(null);
      setIsPanning(true);
      didPanDragRef.current = false;
      panStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        panX: pan.x,
        panY: pan.y,
      };
      return;
    }

    if (e.button === 2 && marqueeState) {
      e.preventDefault();
      setMarqueeState(null);
      return;
    }

    if (e.button !== 0) return;

    didPanDragRef.current = false;

    if (tagPickerMenu) {
      setTagPickerMenu(null);
      return;
    }

    const pt = clientToSvgCoords(e.clientX, e.clientY);
    if (!pt) return;

    // Second click of Marquee ("Бегущая рамка") finishes selection
    if (marqueeState?.phase === 'awaiting_second_click') {
      e.preventDefault();
      finalizeMarqueeSelection(
        marqueeState.anchorSvg,
        { x: pt.svgX, y: pt.svgY },
        marqueeState.additive
      );
      setMarqueeState(null);
      return;
    }

    // First click in Cursor/Marquee mode starts Marquee ("Бегущая рамка")
    const additive = e.ctrlKey || e.metaKey || e.shiftKey;
    if (!additive) {
      clearCanvasSelection();
    }
    setMarqueeState({
      anchorSvg: { x: pt.svgX, y: pt.svgY },
      currentSvg: { x: pt.svgX, y: pt.svgY },
      phase: 'pressing_first',
      additive,
      startClientX: e.clientX,
      startClientY: e.clientY,
      dragged: false,
    });
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = clientToSvgCoords(e.clientX, e.clientY);
    if (pt) {
      lastCanvasMouseRef.current = { x: pt.screenX, y: pt.screenY };
      setCursorScreen({ x: pt.screenX, y: pt.screenY });
      setCursorWorld({ x: pt.svgX, y: -pt.svgY });
    }

    if (marqueeState && pt) {
      const movedEnough =
        marqueeState.dragged ||
        (marqueeState.phase === 'pressing_first' &&
          Math.hypot(
            e.clientX - marqueeState.startClientX,
            e.clientY - marqueeState.startClientY
          ) > 6);
      setMarqueeState((prev) =>
        prev
          ? {
              ...prev,
              currentSvg: { x: pt.svgX, y: pt.svgY },
              dragged: movedEnough,
            }
          : null
      );
    }

    if (!isPanning) return;
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    if (Math.hypot(dx, dy) > 4) {
      didPanDragRef.current = true;
    }
    setPan({
      x: panStartRef.current.panX + dx,
      y: panStartRef.current.panY + dy,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button === 1 || e.pointerType === 'touch') {
      setIsPanning(false);
    }

    if (e.button === 0 && marqueeState?.phase === 'pressing_first') {
      const pt = clientToSvgCoords(e.clientX, e.clientY);
      const endSvg = pt
        ? { x: pt.svgX, y: pt.svgY }
        : marqueeState.currentSvg;
      if (marqueeState.dragged) {
        finalizeMarqueeSelection(
          marqueeState.anchorSvg,
          endSvg,
          marqueeState.additive
        );
        setMarqueeState(null);
      } else {
        setMarqueeState((prev) =>
          prev
            ? {
                ...prev,
                currentSvg: endSvg,
                phase: 'awaiting_second_click',
              }
            : null
        );
      }
    }
  };

  const expandCompositeElement = (el: ConstructorElement) => {
    const node = dataset[el.name];
    if (!node || node.level < 1) return;

    const evalScope: Record<string, number | boolean> = { part: 1 };
    for (const [k, v] of Object.entries(el.args)) {
      if (typeof v === 'boolean') {
        evalScope[k] = v;
      } else {
        evalScope[k] = decodeParam(v, { part: 1 });
      }
    }

    const expandedChildren: ConstructorElement[] = node.parts
      .filter((sub) => sub.name !== el.name)
      .map((sub) => {
      const scaledArgs: Record<string, ParamExpr | boolean> = {};
      for (const [k, v] of Object.entries(sub.args)) {
        if (typeof v === 'boolean') {
          scaledArgs[k] = v;
        } else if (
          typeof v === 'string' &&
          v in evalScope &&
          typeof evalScope[v] === 'boolean'
        ) {
          scaledArgs[k] = evalScope[v];
        } else if (DIMENSIONLESS_KEYS.has(k)) {
          scaledArgs[k] =
            typeof v === 'string' && v in el.args
              ? el.args[v]
              : decodeParam(v, evalScope);
        } else {
          scaledArgs[k] = makePartExpr(decodeParam(v, evalScope));
        }
      }
      const subDef = dataset[sub.name];
      if (
        subDef &&
        subDef.level >= 1 &&
        scaledArgs.part === undefined &&
        subDef.args.includes('part')
      ) {
        scaledArgs.part = makePartExpr(
          typeof evalScope.part === 'number' ? evalScope.part : 1
        );
      }
      const subTag = sanitizeTag(sub.tag ?? subDef?.tag);
      return {
        id: makeId(),
        name: sub.name,
        args: scaledArgs,
        ...(subTag ? { tag: subTag } : {}),
      };
    });

    const targetGroupLevel: GroupLevel =
      node.level >= 2 ? 2 : node.level === 1 ? 1 : 0;

    commitDrawingChange((curr) => ({
      ...curr,
      elements: updateElementInTree(curr.elements, el.id, (target) => {
        const preservedSource = sanitizeSourceInfo(target.source ?? node.source);
        const preservedTag = sanitizeTag(target.tag ?? node.tag);
        return {
          ...target,
          isGroup: true,
          groupLevel: targetGroupLevel,
          label: target.label || node.label || target.name,
          ...(preservedTag ? { tag: preservedTag } : {}),
          collapsed: false,
          ...(preservedSource ? { source: preservedSource } : {}),
          children: expandedChildren,
        };
      }),
    }));
  };

  const openTagEditor = (el: ConstructorElement) => {
    if (editingTagId === el.id) {
      setEditingTagId(null);
      return;
    }
    setEditingTagId(el.id);
    setTagDraft(el.tag ?? '');
  };

  const syncCustomLibraryGroupTags = (
    targetIds: readonly string[],
    cleanedTag: string | undefined
  ) => {
    const libKeysToSync: string[] = [];
    for (const id of targetIds) {
      const found = findElementById(elements, id);
      if (
        found?.isGroup &&
        found.libraryKey &&
        !(found.libraryKey in DEFAULT_PARTS_DATASET)
      ) {
        libKeysToSync.push(found.libraryKey);
      }
    }
    if (libKeysToSync.length === 0) return;
    setDataset((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const libKey of libKeysToSync) {
        if (!next[libKey]) continue;
        const nextNode = { ...next[libKey] };
        if (cleanedTag) {
          nextNode.tag = cleanedTag;
        } else {
          delete nextNode.tag;
        }
        next[libKey] = nextNode;
        changed = true;
      }
      return changed ? next : prev;
    });
  };

  const commitElementTag = (elementId: string, rawTag: string) => {
    const cleaned = sanitizeTag(rawTag);
    const targetIds =
      activeSelectionIds.length > 1 && activeSelectionIds.includes(elementId)
        ? activeSelectionIds
        : [elementId];
    syncCustomLibraryGroupTags(targetIds, cleaned);

    commitDrawingChange((curr) => ({
      ...curr,
      elements: applyTagToSelectedElements(curr.elements, targetIds, rawTag),
    }));
    if (targetIds.length > 1) {
      setBatchTagDraft(cleaned ?? '');
    }
    setEditingTagId(null);
  };

  const applyBatchTagToSelected = (rawTag: string) => {
    if (activeSelectionIds.length === 0) return;
    const cleaned = sanitizeTag(rawTag);
    syncCustomLibraryGroupTags(activeSelectionIds, cleaned);

    commitDrawingChange((curr) => ({
      ...curr,
      elements: applyTagToSelectedElements(
        curr.elements,
        activeSelectionIds,
        rawTag
      ),
    }));
    if (!cleaned) {
      setBatchTagDraft('');
    }
  };

  const resolveElementSource = (
    el: ConstructorElement
  ): ElementSourceInfo | undefined => {
    if (el.source) return el.source;
    if (el.libraryKey && dataset[el.libraryKey]?.source) {
      return dataset[el.libraryKey].source;
    }
    if (!(el.name in DEFAULT_PARTS_DATASET) && dataset[el.name]?.source) {
      return dataset[el.name].source;
    }
    return undefined;
  };

  const openSourceModal = (el: ConstructorElement, elementLabel: string) => {
    const existing = resolveElementSource(el);
    setSourceDraftUrls(
      existing?.urls && existing.urls.length > 0
        ? existing.urls.map((item) => ({
            url: item.url ?? '',
            description: item.description ?? '',
          }))
        : [{ url: '', description: '' }]
    );
    setSourceDraftPrinted({
      title: existing?.printed?.title ?? '',
      subtitle: existing?.printed?.subtitle ?? '',
      responsibility: existing?.printed?.responsibility ?? '',
      edition: existing?.printed?.edition ?? '',
      publication: existing?.printed?.publication ?? '',
      extent: existing?.printed?.extent ?? '',
      pages: existing?.printed?.pages ?? '',
    });
    setSourceModalTarget({
      elementId: el.id,
      elementLabel,
    });
  };

  const handleSaveSourceModal = () => {
    if (!sourceModalTarget) return;
    const sanitized = sanitizeSourceInfo({
      urls: sourceDraftUrls,
      printed: sourceDraftPrinted,
    });

    const targetEl = findElementById(elements, sourceModalTarget.elementId);
    if (targetEl) {
      const libKeyToSync =
        targetEl.libraryKey &&
        targetEl.libraryKey in dataset &&
        !(targetEl.libraryKey in DEFAULT_PARTS_DATASET)
          ? targetEl.libraryKey
          : !targetEl.isGroup &&
              targetEl.name in dataset &&
              !(targetEl.name in DEFAULT_PARTS_DATASET)
            ? targetEl.name
            : null;

      if (libKeyToSync) {
        setDataset((prev) => {
          const existingNode = prev[libKeyToSync];
          if (!existingNode) return prev;
          const updatedNode = { ...existingNode };
          if (sanitized) {
            updatedNode.source = sanitized;
          } else {
            delete updatedNode.source;
          }
          return { ...prev, [libKeyToSync]: updatedNode };
        });
      }
    }

    commitDrawingChange((curr) => ({
      ...curr,
      elements: updateElementInTree(
        curr.elements,
        sourceModalTarget.elementId,
        (item) => {
          const next = { ...item };
          if (sanitized) {
            next.source = sanitized;
          } else {
            delete next.source;
          }
          return next;
        }
      ),
    }));

    setSourceModalTarget(null);
  };

  // Grouping & multi-selection controls (Обломы level 0 / Составные узлы level 1 / Конструкции level 2)
  const toggleSelectForGroup = (id: string) => {
    if (selectedGroupIds.includes(id)) {
      const next = selectedGroupIds.filter((x) => x !== id);
      setSelectedGroupIds(next);
      if (selectedId === id) {
        const fallbackId = next.length > 0 ? next[next.length - 1] : null;
        setSelectedId(fallbackId);
        rememberSelectedId(fallbackId);
      }
      return;
    }
    setSelectedGroupIds([...selectedGroupIds, id]);
    setSelectedId(id);
    rememberSelectedId(id);
  };

  const canGroupSelected = useMemo(() => {
    if (selectedGroupIds.length === 0) return false;
    const firstParent = findParentId(elements, selectedGroupIds[0]);
    if (firstParent === undefined) return false;
    return selectedGroupIds.every((id) => findParentId(elements, id) === firstParent);
  }, [elements, selectedGroupIds]);

  const getLibrarySectionKeyForLevel = (level: GroupLevel): string =>
    level === 0 ? 'level-0' : level === 1 ? 'level-1' : 'level-2+';

  const handleCreateGroup = (level: GroupLevel) => {
    if (selectedGroupIds.length === 0) return;
    const parentId = findParentId(elements, selectedGroupIds[0]);
    if (parentId === undefined) return;
    const siblingIds = selectedGroupIds.filter(
      (id) => findParentId(elements, id) === parentId
    );
    if (siblingIds.length === 0) return;

    const newGroupId = makeId();
    const previewTree = groupSiblingsInTree(
      elements,
      parentId,
      siblingIds,
      level,
      groupNameInput,
      () => newGroupId
    );
    const createdGroup = findElementById(previewTree, newGroupId);
    let savedRootKey: string | undefined;
    if (createdGroup) {
      const { rootKey, entries } = serializeGroupForLibrary(createdGroup, dataset);
      savedRootKey = rootKey;
      setDataset((prev) => ({ ...prev, ...entries }));
      const sectionKey = getLibrarySectionKeyForLevel(level);
      setCollapsedSections((prev) =>
        prev[sectionKey] ? { ...prev, [sectionKey]: false } : prev
      );
    }

    commitDrawingChange((curr) => {
      const nextTree = groupSiblingsInTree(
        curr.elements,
        parentId,
        siblingIds,
        level,
        groupNameInput,
        () => newGroupId
      );
      return {
        ...curr,
        elements: savedRootKey
          ? updateElementInTree(nextTree, newGroupId, (el) => ({
              ...el,
              libraryKey: savedRootKey,
            }))
          : nextTree,
      };
    });
    setSelectedGroupIds([]);
    setSelectedId(newGroupId);
    rememberSelectedId(newGroupId);
    setGroupNameInput('');
  };

  const handleToggleGroupCollapse = (groupId: string) => {
    replacePresentElements((prev) =>
      updateElementInTree(prev, groupId, (el) => ({
        ...el,
        collapsed: !el.collapsed,
      }))
    );
  };

  const handleRenameGroup = (groupId: string, nextLabel: string) => {
    const targetEl = findElementById(elements, groupId);
    if (
      targetEl?.libraryKey &&
      !(targetEl.libraryKey in DEFAULT_PARTS_DATASET)
    ) {
      const libKey = targetEl.libraryKey;
      const fallbackTitle = GROUP_LEVEL_META[targetEl.groupLevel ?? 1].title;
      setDataset((prev) => {
        if (!prev[libKey]) return prev;
        return {
          ...prev,
          [libKey]: {
            ...prev[libKey],
            label: nextLabel.trim() || fallbackTitle,
          },
        };
      });
    }

    commitDrawingChange(
      (curr) => ({
        ...curr,
        elements: updateElementInTree(curr.elements, groupId, (el) => ({
          ...el,
          label: nextLabel,
        })),
      }),
      `rename:${groupId}`
    );
  };

  const handleChangeGroupLevel = (groupId: string, nextLevel: GroupLevel) => {
    const targetEl = findElementById(elements, groupId);
    if (
      targetEl?.libraryKey &&
      !(targetEl.libraryKey in DEFAULT_PARTS_DATASET)
    ) {
      const libKey = targetEl.libraryKey;
      setDataset((prev) => {
        if (!prev[libKey]) return prev;
        return {
          ...prev,
          [libKey]: {
            ...prev[libKey],
            level: nextLevel,
          },
        };
      });
      const sectionKey = getLibrarySectionKeyForLevel(nextLevel);
      setCollapsedSections((prev) =>
        prev[sectionKey] ? { ...prev, [sectionKey]: false } : prev
      );
    }

    commitDrawingChange((curr) => ({
      ...curr,
      elements: updateElementInTree(curr.elements, groupId, (el) => ({
        ...el,
        groupLevel: nextLevel,
      })),
    }));
  };

  const handleUngroup = (groupId: string) => {
    commitDrawingChange((curr) => {
      const targetGroup = findElementById(curr.elements, groupId);
      const nextElements = ungroupInTree(curr.elements, groupId);
      let nextAnchor = curr.anchorPoint;
      if (nextAnchor?.elementId === groupId && targetGroup?.children?.length) {
        const targetLeaf =
          nextAnchor.edge === 'end'
            ? targetGroup.children[targetGroup.children.length - 1]
            : targetGroup.children[0];
        nextAnchor = { elementId: targetLeaf.id, edge: nextAnchor.edge };
      }
      return {
        ...curr,
        elements: nextElements,
        anchorPoint: resolveAnchorRefForElements(nextElements, nextAnchor),
      };
    });
    setSelectedGroupIds((prev) => prev.filter((id) => id !== groupId));
  };

  const handleSaveGroupToLibrary = (group: ConstructorElement) => {
    const { rootKey, entries } = serializeGroupForLibrary(group, dataset);
    const groupLeaves = flattenElementLeaves([group]);
    const anchorLeafId =
      resolvedAnchorStop?.elementId ?? resolvedAnchorRef?.elementId ?? null;
    const groupLeafIdx = anchorLeafId
      ? groupLeaves.findIndex((leaf) => leaf.id === anchorLeafId)
      : -1;
    if (groupLeafIdx >= 0 && entries[rootKey]) {
      const roundCoord = (val: number) => {
        const r = Number(val.toFixed(6));
        return Object.is(r, -0) ? 0 : r;
      };
      const compiledGroup = findCompiledById(compiled.items, group.id);
      const groupStops = compiledGroup ? collectAnchorStops([compiledGroup]) : [];
      const groupAnchorEdge: 'start' | 'end' =
        resolvedAnchorStop?.edge ?? resolvedAnchorRef?.edge ?? 'start';
      const groupStopIdx = groupStops.findIndex(
        (s) => s.elementId === anchorLeafId && s.edge === groupAnchorEdge
      );
      const matchedStop =
        groupStopIdx >= 0 ? groupStops[groupStopIdx] : resolvedAnchorStop;
      const anchorPt = matchedStop?.point ?? compiled.anchorPoint;
      const topY = compiledGroup ? compiledGroup.start.y : compiled.startPoint.y;
      const offsetFromTopMm = roundCoord(topY - anchorPt.y);
      const anchorStartXParts =
        partMm > 0 ? roundCoord(anchorPt.x / partMm) : roundCoord(startXParts);

      entries[rootKey] = {
        ...entries[rootKey],
        drawingSettings: {
          moduleParts,
          partMm: roundCoord(partMm),
          moduleMm: roundCoord(partMm * moduleParts),
          scaleSizeTarget,
          anchorPoint: {
            startXParts: anchorStartXParts,
            startXMm: roundCoord(anchorStartXParts * partMm),
            elementName:
              matchedStop?.name ?? groupLeaves[groupLeafIdx]?.name ?? null,
            edge: groupAnchorEdge,
            stopIndex: groupStopIdx >= 0 ? groupStopIdx : null,
            leafIndex: groupLeafIdx,
            xMm: roundCoord(anchorPt.x),
            yMm: roundCoord(anchorPt.y),
            offsetFromTopMm,
            offsetFromTopParts:
              partMm > 0 ? roundCoord(offsetFromTopMm / partMm) : 0,
          },
        },
      };
    }
    setDataset((prev) => ({ ...prev, ...entries }));
    if (group.libraryKey !== rootKey) {
      replacePresentElements((prev) =>
        updateElementInTree(prev, group.id, (el) => ({
          ...el,
          libraryKey: rootKey,
        }))
      );
    }
    const sectionKey = getLibrarySectionKeyForLevel(group.groupLevel ?? 1);
    setCollapsedSections((prev) =>
      prev[sectionKey] ? { ...prev, [sectionKey]: false } : prev
    );
    setSavedGroupId(group.id);
    setTimeout(() => {
      setSavedGroupId((curr) => (curr === group.id ? null : curr));
    }, 1800);
  };

  const removeCustomLibraryNode = (key: string) => {
    if (key in DEFAULT_PARTS_DATASET) return;
    setDataset((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const loadPreset = (preset: typeof PRESET_TUSCAN_PEDESTAL) => {
    const nextElements = preset.elements.map((e) => ({
      ...e,
      id: makeId(),
      args: { ...e.args },
    }));
    commitDrawingChange((curr) => ({
      ...curr,
      profileName: preset.name,
      startXParts: preset.startXParts,
      closeContour: preset.close,
      elements: nextElements,
      anchorPoint: getDefaultAnchorRef(nextElements),
    }));
    setIsAnchorSelected(false);
    setSelectedId(null);
    setSelectionAnchorId(null);
    setSelectedGroupIds([]);
  };

  // JSON Export payload matching parts.json schema + drawing settings
  const generatedPartsJson = useMemo(() => {
    const cleanKey = sanitizeDatasetKey(profileName, 'custom_profile');
    const trimmedProfile = profileName.trim();
    const isSingleGroup = elements.length === 1 && Boolean(elements[0]?.isGroup);
    const singleGroupKey = isSingleGroup
      ? sanitizeDatasetKey(elements[0].label || elements[0].name, '')
      : '';
    const skipSingleGroupWrapper =
      isSingleGroup &&
      (!trimmedProfile ||
        cleanKey === 'custom_profile' ||
        cleanKey === 'tuskanskiy_pyedestal' ||
        (singleGroupKey !== '' && singleGroupKey === cleanKey));

    const roundCoord = (val: number) => {
      const r = Number(val.toFixed(6));
      return Object.is(r, -0) ? 0 : r;
    };

    const payload = buildDrawingExportPayload(
      elements,
      cleanKey,
      trimmedProfile || undefined,
      dataset,
      {
        moduleParts,
        partMm: roundCoord(partMm),
        moduleMm: roundCoord(partMm * moduleParts),
        scaleSizeTarget,
        anchorPoint: {
          startXParts: roundCoord(startXParts),
          startXMm: roundCoord(startXParts * partMm),
          elementId:
            resolvedAnchorStop?.elementId ??
            resolvedAnchorRef?.elementId ??
            null,
          elementName: resolvedAnchorStop?.name ?? null,
          edge: resolvedAnchorStop?.edge ?? resolvedAnchorRef?.edge ?? null,
          stopIndex: resolvedAnchorStop?.index ?? null,
          leafIndex: resolvedAnchorStop?.leafIndex ?? null,
          xMm: roundCoord(compiled.anchorPoint.x),
          yMm: roundCoord(compiled.anchorPoint.y),
          offsetFromTopMm: roundCoord(
            compiled.startPoint.y - compiled.anchorPoint.y
          ),
          offsetFromTopParts:
            partMm > 0
              ? roundCoord(
                  (compiled.startPoint.y - compiled.anchorPoint.y) / partMm
                )
              : 0,
        },
      },
      { skipSingleGroupWrapper }
    );
    return JSON.stringify(payload, null, 2);
  }, [
    compiled.anchorPoint.x,
    compiled.anchorPoint.y,
    compiled.startPoint.y,
    dataset,
    elements,
    moduleParts,
    partMm,
    profileName,
    resolvedAnchorRef,
    resolvedAnchorStop,
    scaleSizeTarget,
    startXParts,
  ]);

  // Batch export of all user-created / custom elements & groups
  const userCreatedDataset = useMemo(() => {
    const custom: PartsDataset = {};
    for (const [key, node] of Object.entries(dataset)) {
      if (!(key in DEFAULT_PARTS_DATASET)) {
        custom[key] = node;
      }
    }
    return custom;
  }, [dataset]);

  const userCreatedCount = Object.keys(userCreatedDataset).length;
  const userCreatedPartsJson = useMemo(
    () => JSON.stringify(userCreatedDataset, null, 2),
    [userCreatedDataset]
  );

  const userCreatedMethods = useMemo(
    () =>
      mergeConstructionMethods(
        [],
        customConstructionMethods,
        methodSourceOverrides
      ),
    [customConstructionMethods, methodSourceOverrides]
  );
  const allConstructionMethods = useMemo(
    () =>
      mergeConstructionMethods(
        BUILT_IN_CONSTRUCTION_METHODS,
        customConstructionMethods,
        methodSourceOverrides
      ),
    [customConstructionMethods, methodSourceOverrides]
  );
  const userCreatedMethodsCount = userCreatedMethods.length;
  const userCreatedMethodsJson = useMemo(
    () => JSON.stringify(userCreatedMethods, null, 2),
    [userCreatedMethods]
  );
  const totalCustomExportCount = userCreatedCount + userCreatedMethodsCount;

  const closeImportModal = () => {
    setImportModalOpen(false);
    setImportError(null);
    setImportBatch(null);
    setIsDraggingImport(false);
    setIsParsingImport(false);
  };

  const commitImportedDataset = async (parsedDataset: PartsDataset) => {
    const preCheck = validatePartsDatasetInput(parsedDataset);
    if (!preCheck.ok) {
      setImportError(preCheck.error);
      return false;
    }

    if (!IS_STATIC_EXPORT) {
      try {
        const res = await fetch('/api/parts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(preCheck.dataset),
        });
        if (res.ok) {
          const data = await res.json();
          setDataset((prev) => ({ ...prev, ...data.dataset }));
          return true;
        }
        if (res.status === 400) {
          const data = await res.json();
          setImportError(data.error || 'Некорректный формат parts.json');
          return false;
        }
      } catch {
        // Fall back to validated client-side dataset if API is unreachable
      }
    }

    setDataset((prev) => ({ ...prev, ...preCheck.dataset }));
    return true;
  };

  const processImportFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setImportError(null);
    setIsParsingImport(true);

    try {
      const merged: PartsDataset = {};
      const skipped: string[] = [];
      let jsonFileCount = 0;

      const ingestJsonText = (fileName: string, rawText: string) => {
        try {
          const cleaned = rawText.replace(/^\uFEFF/, '');
          const parsed = normalizeSingleOrDatasetJson(
            JSON.parse(cleaned),
            fileName
          );
          const check = validatePartsDatasetInput(parsed);
          if (!check.ok) {
            skipped.push(`${fileName}: ${check.error}`);
            return;
          }
          const entries = Object.entries(check.dataset);
          if (entries.length === 0) {
            skipped.push(`${fileName}: пустой объект`);
            return;
          }
          for (const [k, node] of entries) {
            merged[k] = node;
          }
          jsonFileCount += 1;
        } catch {
          skipped.push(`${fileName}: ошибка синтаксиса JSON`);
        }
      };

      for (const file of files) {
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.rar')) {
          skipped.push(
            `${file.name}: архивы .rar не поддерживаются в браузере — используйте .zip или выберите .json файлы`
          );
          continue;
        }

        if (lower.endsWith('.zip')) {
          try {
            const buffer = await file.arrayBuffer();
            const zip = await JSZip.loadAsync(buffer);
            const entries = Object.values(zip.files).filter((entry) => {
              if (entry.dir) return false;
              if (entry.name.startsWith('__MACOSX/')) return false;
              const base = entry.name.split('/').pop() || '';
              if (base.startsWith('._')) return false;
              return entry.name.toLowerCase().endsWith('.json');
            });

            if (entries.length === 0) {
              skipped.push(`${file.name}: в архиве не найдено .json файлов`);
              continue;
            }

            for (const entry of entries) {
              const text = await entry.async('string');
              ingestJsonText(entry.name, text);
            }
          } catch {
            skipped.push(`${file.name}: не удалось распаковать ZIP-архив`);
          }
          continue;
        }

        if (lower.endsWith('.json') || file.type === 'application/json') {
          const text = await file.text();
          ingestJsonText(file.name, text);
          continue;
        }

        skipped.push(`${file.name}: неподдерживаемый формат (нужен .json или .zip)`);
      }

      const nodeCount = Object.keys(merged).length;
      if (nodeCount === 0) {
        setImportBatch(null);
        setImportError(
          skipped.length > 0
            ? skipped.slice(0, 3).join(' · ')
            : 'Не найдено подходящих JSON-файлов.'
        );
        return;
      }

      setImportBatch({
        dataset: merged,
        fileCount: jsonFileCount,
        nodeCount,
        skipped,
      });
    } finally {
      setIsParsingImport(false);
    }
  };

  const handleImportDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingImport(false);

    const items = Array.from(e.dataTransfer.items || []);
    const collected: File[] = [];

    const readEntry = async (entry: FileSystemEntry): Promise<void> => {
      if (entry.isFile) {
        await new Promise<void>((resolve) => {
          (entry as FileSystemFileEntry).file(
            (file) => {
              collected.push(file);
              resolve();
            },
            () => resolve()
          );
        });
      } else if (entry.isDirectory) {
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        const readAll = async (): Promise<FileSystemEntry[]> => {
          const batch = await new Promise<FileSystemEntry[]>((resolve) => {
            reader.readEntries(resolve, () => resolve([]));
          });
          if (batch.length === 0) return [];
          const rest = await readAll();
          return [...batch, ...rest];
        };
        const children = await readAll();
        for (const child of children) {
          await readEntry(child);
        }
      }
    };

    const entries = items
      .map((item) => item.webkitGetAsEntry?.())
      .filter((entry): entry is FileSystemEntry => Boolean(entry));

    if (entries.length > 0) {
      for (const entry of entries) {
        await readEntry(entry);
      }
    } else {
      collected.push(...Array.from(e.dataTransfer.files || []));
    }

    await processImportFiles(collected);
  };

  // Import custom JSON or staged batch into library
  const handleImportJson = async () => {
    setImportError(null);

    if (importBatch && !importText.trim()) {
      const ok = await commitImportedDataset(importBatch.dataset);
      if (ok) {
        setImportBatch(null);
        setImportModalOpen(false);
      }
      return;
    }

    try {
      let merged: PartsDataset = importBatch ? { ...importBatch.dataset } : {};
      if (importText.trim()) {
        const parsed = normalizeSingleOrDatasetJson(
          JSON.parse(importText.replace(/^\uFEFF/, '')),
          'custom_node.json'
        );
        const localCheck = validatePartsDatasetInput(parsed);
        if (!localCheck.ok) {
          setImportError(localCheck.error);
          return;
        }
        merged = { ...merged, ...localCheck.dataset };
      }

      if (Object.keys(merged).length === 0) {
        setImportError('Выберите файлы / ZIP-архив или вставьте JSON-текст.');
        return;
      }

      const ok = await commitImportedDataset(merged);
      if (ok) {
        setImportModalOpen(false);
        setImportText('');
        setImportBatch(null);
      }
    } catch {
      setImportError('Ошибка синтаксиса JSON. Проверьте скобки и запятые.');
    }
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportDxf = async () => {
    setIsExporting(true);
    const filename = `${profileName || 'profile'}.dxf`;
    try {
      if (!IS_STATIC_EXPORT) {
        try {
          const res = await fetch('/api/export/dxf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              elements,
              dataset,
              partMm,
              startXParts,
              close: closeContour,
              anchor: resolvedAnchorRef,
              filename: profileName,
            }),
          });
          if (res.ok) {
            const blob = await res.blob();
            downloadBlob(blob, filename);
            return;
          }
        } catch {
          // Fall back to client-side DXFBuilder below
        }
      }

      const builder = new DXFBuilder(dataset);
      const dxfContent = builder.generateDxf(elements, {
        partMm,
        startXParts,
        close: closeContour,
        anchor: resolvedAnchorRef,
      });
      downloadBlob(
        new Blob([dxfContent], { type: 'application/dxf; charset=utf-8' }),
        filename
      );
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadJsonFile = () => {
    const content =
      exportModalTab === 'custom'
        ? userCreatedPartsJson
        : exportModalTab === 'methods'
          ? userCreatedMethodsJson
          : generatedPartsJson;
    const filename =
      exportModalTab === 'custom'
        ? 'ordolab_custom_parts.json'
        : exportModalTab === 'methods'
          ? 'ordolab_custom_methods.json'
          : `${profileName || 'profile'}.json`;
    const blob = new Blob([content], { type: 'application/json' });
    downloadBlob(blob, filename);
  };

  const handleDownloadCustomZipFile = async () => {
    if (exportModalTab === 'methods') {
      if (userCreatedMethodsCount === 0) return;
      const zip = new JSZip();
      for (const method of userCreatedMethods) {
        const fileKey = sanitizeDatasetKey(method.id, 'custom_method');
        zip.file(`${fileKey}.json`, JSON.stringify(method, null, 2));
      }
      const blob = await zip.generateAsync({ type: 'blob' });
      downloadBlob(blob, 'ordolab_custom_methods.zip');
      return;
    }
    if (userCreatedCount === 0) return;
    const zip = new JSZip();
    for (const [key, node] of Object.entries(userCreatedDataset)) {
      zip.file(`${key}.json`, JSON.stringify({ [key]: node }, null, 2));
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(blob, 'ordolab_custom_parts.zip');
  };

  // Filtered library lists & dynamic sections
  const normalizedQuery = librarySearch.trim().toLowerCase();
  const filteredPrimitives = BASE_PRIMITIVES.filter(
    (p) =>
      p.name.toLowerCase().includes(normalizedQuery) ||
      p.label.toLowerCase().includes(normalizedQuery)
  );

  const matchesQuery = (key: string, label?: string) =>
    key.toLowerCase().includes(normalizedQuery) ||
    (label || '').toLowerCase().includes(normalizedQuery);

  const customPrimitiveEntries = Object.entries(dataset).filter(
    ([key, node]) =>
      isPrimitiveLibraryItem(node) && matchesQuery(key, node.label)
  );
  const level0Entries = Object.entries(dataset).filter(
    ([key, node]) =>
      !isPrimitiveLibraryItem(node) &&
      !node.section &&
      node.level === 0 &&
      matchesQuery(key, node.label)
  );
  const level1Entries = Object.entries(dataset).filter(
    ([key, node]) => !node.section && node.level === 1 && matchesQuery(key, node.label)
  );
  const level2Entries = Object.entries(dataset).filter(
    ([key, node]) => !node.section && node.level >= 2 && matchesQuery(key, node.label)
  );

  const customSectionsMap = new Map<string, Array<[string, (typeof dataset)[string]]>>();
  for (const [key, node] of Object.entries(dataset)) {
    if (!node.section || node.section === 'Примитивы') continue;
    if (!customSectionsMap.has(node.section)) {
      customSectionsMap.set(node.section, []);
    }
    if (matchesQuery(key, node.label)) {
      customSectionsMap.get(node.section)!.push([key, node]);
    }
  }

  const allSectionIds = [
    'base',
    'level-0',
    'level-1',
    'level-2+',
    ...Array.from(customSectionsMap.keys()).map((name) => `custom:${name}`),
  ];

  const allSectionsCollapsed =
    allSectionIds.length > 0 && allSectionIds.every((id) => Boolean(collapsedSections[id]));

  const toggleSection = (sectionId: string) => {
    setCollapsedSections((prev) => ({
      ...prev,
      [sectionId]: !prev[sectionId],
    }));
  };

  const toggleAllSections = () => {
    const targetState = !allSectionsCollapsed;
    setCollapsedSections((prev) => {
      const next: Record<string, boolean> = { ...prev };
      for (const id of allSectionIds) {
        next[id] = targetState;
      }
      return next;
    });
  };

  const handleGridUnitChange = (nextUnit: GridUnit) => {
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
  };

  // Multi-level LOD grid calculation (mm: мм/дм/м; parts: парты/12|18 п./модули)
  const gridConfig = useMemo(
    () =>
      computeGridConfig({
        zoom,
        partMm,
        moduleParts,
        gridUnit,
        gridStepMode,
        manualStep: gridCustomStep,
      }),
    [zoom, partMm, moduleParts, gridUnit, gridStepMode, gridCustomStep]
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
      for (let i = 0; i <= count; i++) {
        arr.push(start + i * step);
      }
      return arr;
    };

    const minorXs = sampleRange(gridConfig.minorStepMm, worldLeft, worldRight, 260);
    const minorYs = sampleRange(gridConfig.minorStepMm, worldTop, worldBottom, 260);
    const majorXs = sampleRange(gridConfig.majorStepMm, worldLeft, worldRight, 140);
    const majorYs = sampleRange(gridConfig.majorStepMm, worldTop, worldBottom, 140);
    const superMajorXs = gridConfig.superMajorStepMm
      ? sampleRange(gridConfig.superMajorStepMm, worldLeft, worldRight, 80)
      : [];
    const superMajorYs = gridConfig.superMajorStepMm
      ? sampleRange(gridConfig.superMajorStepMm, worldTop, worldBottom, 80)
      : [];

    return {
      worldLeft,
      worldRight,
      worldTop,
      worldBottom,
      minorXs,
      minorYs,
      majorXs,
      majorYs,
      superMajorXs,
      superMajorYs,
    };
  }, [pan.x, pan.y, zoom, viewportSize.w, viewportSize.h, gridConfig]);

  const isDarkCanvas = viewportTheme === 'dark';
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

  const activeHighlightId = hoveredId ?? selectedId;
  const highlightedRulerBounds = useMemo(() => {
    if (activeHighlightId) {
      const item = findCompiledById(compiled.items, activeHighlightId);
      if (item) return getCompiledItemBoundsSvg(item);
    }
    if (hoveredSurfaceTag) {
      const hoveredBounds = getTagSurfaceBoundsSvg(
        tagSurfaceRegions,
        hoveredSurfaceTag
      );
      if (hoveredBounds) return hoveredBounds;
    }
    if (activeSelectionIds.length === 0 && activeTagSurfaceBounds) {
      return activeTagSurfaceBounds;
    }
    return null;
  }, [
    activeHighlightId,
    activeSelectionIds.length,
    activeTagSurfaceBounds,
    compiled.items,
    hoveredSurfaceTag,
    tagSurfaceRegions,
  ]);

  const selectedRulerBounds = useMemo(() => {
    const ids =
      selectedGroupIds.length > 0
        ? selectedGroupIds
        : selectedId
          ? [selectedId]
          : [];
    if (ids.length === 0) {
      return activeTagSurfaceBounds;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const id of ids) {
      const item = findCompiledById(compiled.items, id);
      if (!item) continue;
      const b = getCompiledItemBoundsSvg(item);
      if (!b) continue;
      if (b.minX < minX) minX = b.minX;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxY > maxY) maxY = b.maxY;
    }

    if (!Number.isFinite(minX)) return activeTagSurfaceBounds;
    return { minX, maxX, minY, maxY };
  }, [
    activeTagSurfaceBounds,
    compiled.items,
    selectedGroupIds,
    selectedId,
  ]);

  const singleSelectedDimensionLines = useMemo(() => {
    if (activeSelectionIds.length !== 1) return null;
    const item = findCompiledById(compiled.items, activeSelectionIds[0]);
    if (!item) return null;
    const bounds = getCompiledItemBoundsSvg(item);
    return computeEndpointDimensionLines({
      item,
      bounds,
      zoom,
      partMm,
    });
  }, [activeSelectionIds, compiled.items, partMm, zoom]);

  const selectedConstructionGeometry = useMemo(() => {
    if (!showConstructionLines || activeSelectionIds.length !== 1) return null;
    const targetId = activeSelectionIds[0];
    const element = findElementById(elements, targetId);
    const compiledItem = findCompiledById(compiled.items, targetId);
    if (!element || !compiledItem) return null;
    return resolveElementConstructionGeometry({
      element,
      compiledItem,
      dataset,
      allMethods: allConstructionMethods,
    });
  }, [
    activeSelectionIds,
    allConstructionMethods,
    compiled.items,
    dataset,
    elements,
    showConstructionLines,
  ]);

  const libraryPreviewData = useMemo(() => {
    if (!libraryPreviewTarget) return null;
    return buildLibraryElementPreview({
      kind: libraryPreviewTarget.kind,
      key: libraryPreviewTarget.key,
      dataset,
      allMethods: allConstructionMethods,
    });
  }, [allConstructionMethods, dataset, libraryPreviewTarget]);

  const handleLibraryItemRowClick = (
    e: React.MouseEvent<HTMLDivElement>,
    kind: 'base' | 'dataset',
    key: string
  ) => {
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('button, a')) return;
    const { left, top } = computeLibraryPreviewBoxPosition(
      e.clientX,
      e.clientY,
      { w: window.innerWidth, h: window.innerHeight }
    );
    setLibraryPreviewTarget((prev) =>
      prev && prev.kind === kind && prev.key === key
        ? null
        : { kind, key, left, top }
    );
  };

  const textScale = clampCanvasFontScale(canvasFontScale) / 100;
  const majorStepPx = gridConfig.majorStepMm * zoom;
  const effectiveLabelStepPx = majorStepPx / Math.max(1, textScale);
  const hrMajorLabelStride =
    effectiveLabelStepPx < 22 ? 5 : effectiveLabelStepPx < 44 ? 2 : 1;
  const vrMajorLabelStride =
    effectiveLabelStepPx < 14 ? 5 : effectiveLabelStepPx < 24 ? 2 : 1;
  const totalHeightParts = compiled.totalHeight / partMm;

  const showTermTooltip = (
    term: ArchitecturalTerm,
    anchorEl: HTMLElement
  ) => {
    const rect = anchorEl.getBoundingClientRect();
    const tooltipWidth = 280;
    const left = Math.max(
      12,
      Math.min(
        window.innerWidth - tooltipWidth - 12,
        rect.left + rect.width / 2 - tooltipWidth / 2
      )
    );
    const placeAbove = rect.bottom + 150 > window.innerHeight;
    setTermTooltip({
      term,
      left,
      top: placeAbove ? rect.top - 8 : rect.bottom + 8,
      placeAbove,
    });
  };

  const renderTermInfoLink = (term: ArchitecturalTerm | undefined) => {
    if (!term) return null;
    return (
      <Link
        href={`/terms?term=${encodeURIComponent(term.id)}`}
        onClick={(e) => {
          e.stopPropagation();
          setTermTooltip(null);
        }}
        onMouseEnter={(e) => showTermTooltip(term, e.currentTarget)}
        onMouseLeave={() => setTermTooltip(null)}
        onFocus={(e) => showTermTooltip(term, e.currentTarget)}
        onBlur={() => setTermTooltip(null)}
        aria-label={`${term.locales.ru.name}: ${term.locales.ru.description}`}
        className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border border-slate-300 dark:border-neutral-600 text-[9px] font-serif italic font-bold leading-none text-slate-500 dark:text-neutral-400 hover:border-amber-500 dark:hover:border-amber-400 hover:text-amber-700 dark:hover:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/60 transition-colors shrink-0"
      >
        i
      </Link>
    );
  };

  const renderInlineTagEditor = (el: ConstructorElement) => {
    const defaultTagSet = new Set<string>(DEFAULT_ELEMENT_TAGS);
    const activeCleanTag = sanitizeTag(el.tag);
    const customDrawingTags = usedTagsInDrawing.filter(
      (t) => !defaultTagSet.has(t) && t !== sanitizeTag(tagDraft)
    );
    const appliesToMultiSelection =
      activeSelectionIds.length > 1 && activeSelectionIds.includes(el.id);
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        className="mb-2 p-2 rounded border border-sky-200 dark:border-sky-800/70 bg-sky-50/70 dark:bg-sky-950/35 space-y-1.5"
      >
        {appliesToMultiSelection && (
          <div className="text-[10px] font-medium text-sky-800 dark:text-sky-300">
            Новый тег будет присвоен всем выделенным элементам ({activeSelectionIds.length})
          </div>
        )}
        <div className="flex items-center gap-1.5">
          <Tag className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
          <input
            type="text"
            autoFocus
            maxLength={48}
            value={tagDraft}
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                commitElementTag(el.id, tagDraft);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setEditingTagId(null);
              }
            }}
            placeholder="Тег элемента (например: Карниз, Фриз, База колонны)..."
            className="flex-1 min-w-0 px-2 py-1 text-xs bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 border border-sky-200 dark:border-neutral-700 rounded focus:outline-none focus:border-sky-400 dark:focus:border-sky-500"
          />
          <button
            type="button"
            onClick={() => commitElementTag(el.id, tagDraft)}
            title="Сохранить тег"
            aria-label="Сохранить тег"
            className="px-2 py-1 text-[11px] font-semibold bg-sky-600 hover:bg-sky-700 text-white rounded transition-colors cursor-pointer shrink-0 flex items-center gap-1"
          >
            <Check className="w-3 h-3" />
            <span>Ок</span>
          </button>
          {(el.tag || tagDraft.trim()) && (
            <button
              type="button"
              onClick={() => commitElementTag(el.id, '')}
              title="Удалить тег"
              aria-label="Удалить тег"
              className="px-2 py-1 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60 rounded transition-colors cursor-pointer shrink-0"
            >
              Снять
            </button>
          )}
          <button
            type="button"
            onClick={() => setEditingTagId(null)}
            title="Закрыть"
            aria-label="Закрыть редактор тега"
            className="p-1 text-slate-400 dark:text-neutral-500 hover:text-slate-700 dark:hover:text-neutral-200 rounded cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] text-slate-500 dark:text-neutral-400 mr-0.5">
              По умолчанию:
            </span>
            {DEFAULT_ELEMENT_TAGS.map((tagName) => {
              const isActive = activeCleanTag === tagName;
              return (
                <button
                  key={tagName}
                  type="button"
                  onClick={() => commitElementTag(el.id, tagName)}
                  className={`px-1.5 py-0.5 text-[10px] font-medium rounded border transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-sky-600 text-white border-sky-600'
                      : 'border-sky-200 dark:border-sky-800 bg-white dark:bg-neutral-900 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/60'
                  }`}
                >
                  {tagName}
                </button>
              );
            })}
          </div>

          {customDrawingTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[10px] text-slate-500 dark:text-neutral-400 mr-0.5">
                Теги чертежа:
              </span>
              {customDrawingTags.map((tagName) => (
                <button
                  key={tagName}
                  type="button"
                  onClick={() => commitElementTag(el.id, tagName)}
                  className="px-1.5 py-0.5 text-[10px] font-medium rounded border border-sky-200 dark:border-sky-800 bg-white dark:bg-neutral-900 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/60 transition-colors cursor-pointer"
                >
                  {tagName}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderElementNode = (
    el: ConstructorElement,
    index: number,
    parentId: string | null,
    siblingsLength: number,
    compiledItem: CompiledItemResult | undefined,
    depth = 0
  ): React.ReactNode => {
    const isCheckedForGroup = selectedGroupIds.includes(el.id);
    const isActive =
      hoveredId === el.id ||
      selectedId === el.id ||
      isCheckedForGroup;

    const x1 = compiledItem ? compiledItem.start.x / partMm : 0;
    const y1 = compiledItem ? compiledItem.start.y / partMm : 0;
    const x2 = compiledItem ? compiledItem.end.x / partMm : 0;
    const y2 = compiledItem ? compiledItem.end.y / partMm : 0;

    const handleDropOnCard = (e: React.DragEvent) => {
      e.stopPropagation();
      if (!dragOrigin) return;
      if (
        dragOrigin.parentId !== parentId ||
        dragOrigin.index === index
      ) {
        setDragOrigin(null);
        return;
      }
      commitDrawingChange((curr) => ({
        ...curr,
        elements: reorderInList(
          curr.elements,
          parentId,
          dragOrigin.index,
          index
        ),
      }));
      setDragOrigin(null);
    };

    if (el.isGroup) {
      const gLevel: GroupLevel = el.groupLevel ?? 1;
      const levelStyles =
        gLevel === 0
          ? {
              card: 'border-sky-300 dark:border-sky-800/80 bg-sky-50/35 dark:bg-sky-950/25',
              badge: 'bg-sky-100 dark:bg-sky-900/60 text-sky-800 dark:text-sky-200 border-sky-200 dark:border-sky-700/70',
              indent: 'border-sky-300 dark:border-sky-700/70',
            }
          : gLevel === 1
            ? {
                card: 'border-amber-300 dark:border-amber-800/80 bg-amber-50/35 dark:bg-amber-950/25',
                badge: 'bg-amber-100 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 border-amber-200 dark:border-amber-700/70',
                indent: 'border-amber-300 dark:border-amber-700/70',
              }
            : {
                card: 'border-violet-300 dark:border-violet-800/80 bg-violet-50/35 dark:bg-violet-950/25',
                badge: 'bg-violet-100 dark:bg-violet-900/60 text-violet-900 dark:text-violet-200 border-violet-200 dark:border-violet-700/70',
                indent: 'border-violet-300 dark:border-violet-700/70',
              };
      const children = el.children ?? [];

      return (
        <div
          key={el.id}
          data-element-id={el.id}
          draggable
          onDragStart={(e) => {
            e.stopPropagation();
            setDragOrigin({ parentId, index });
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onDrop={handleDropOnCard}
          onMouseEnter={(e) => {
            e.stopPropagation();
            setHoveredId(el.id);
          }}
          onMouseLeave={(e) => {
            e.stopPropagation();
            setHoveredId(null);
          }}
          onClick={(e) => {
            e.stopPropagation();
            const ctrlOrMeta = e.ctrlKey || e.metaKey;
            const shiftKey = e.shiftKey;
            if (
              (ctrlOrMeta || shiftKey) &&
              !(e.target as HTMLElement).closest('input, select, button, a')
            ) {
              e.preventDefault();
              handleElementClick(el.id, { ctrlOrMeta, shiftKey });
              return;
            }
            handleElementClick(el.id, {
              ctrlOrMeta: false,
              shiftKey: false,
            });
          }}
          onDoubleClick={(e) => handleElementDoubleClick(el.id, e)}
          className={`border rounded-md p-2.5 transition-colors ${
            isActive
              ? 'ring-2 ring-amber-500/40 border-amber-500 bg-white dark:bg-neutral-900'
              : levelStyles.card
          }`}
        >
          {/* Group Header */}
          <div className="flex items-center justify-between gap-1.5 mb-1.5">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <input
                type="checkbox"
                checked={isCheckedForGroup}
                title="Выбрать объединение"
                onClick={(e) => e.stopPropagation()}
                onChange={() => toggleSelectForGroup(el.id)}
                className="w-3.5 h-3.5 accent-slate-900 dark:accent-neutral-100 rounded shrink-0 cursor-pointer"
              />
              <GripVertical className="w-3.5 h-3.5 text-slate-400 dark:text-neutral-500 shrink-0 cursor-grab" />
              <button
                type="button"
                title="Развернуть/свернуть"
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggleGroupCollapse(el.id);
                }}
                className="p-0.5 text-slate-500 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100 rounded cursor-pointer shrink-0"
              >
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-150 ${
                    el.collapsed ? '-rotate-90' : 'rotate-0'
                  }`}
                />
              </button>
              <input
                type="text"
                value={el.label ?? el.name}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) =>
                  handleRenameGroup(el.id, e.target.value)
                }
                className="min-w-0 flex-1 px-1.5 py-0.5 text-xs font-semibold text-slate-900 dark:text-neutral-100 bg-white/75 dark:bg-neutral-900/75 border border-transparent hover:border-slate-200 dark:hover:border-neutral-700 focus:border-slate-400 dark:focus:border-neutral-500 rounded focus:outline-none truncate"
              />
              {renderTermInfoLink(
                findGlossaryTermForElement(el.name, el.label)
              )}
              <button
                type="button"
                title="Источник"
                aria-label="Источник"
                onClick={(e) => {
                  e.stopPropagation();
                  openSourceModal(el, el.label || el.name);
                }}
                className={`p-1 rounded transition-colors shrink-0 cursor-pointer ${
                  resolveElementSource(el)
                    ? 'text-amber-700 dark:text-amber-400 bg-amber-100/80 dark:bg-amber-950/60 hover:bg-amber-200/80 dark:hover:bg-amber-900/70'
                    : 'text-slate-400 dark:text-neutral-500 hover:text-slate-700 dark:hover:text-neutral-200 hover:bg-white/80 dark:hover:bg-neutral-800'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title={
                  el.tag
                    ? `Тег: ${el.tag} (нажмите, чтобы изменить)`
                    : 'Присвоить тег группе'
                }
                aria-label={el.tag ? `Тег: ${el.tag}` : 'Присвоить тег группе'}
                onClick={(e) => {
                  e.stopPropagation();
                  openTagEditor(el);
                }}
                className={`inline-flex items-center gap-1 rounded transition-colors shrink-0 cursor-pointer ${
                  el.tag
                    ? 'px-1.5 py-0.5 text-[10px] font-medium bg-sky-100/90 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300 border border-sky-300 dark:border-sky-700/80 hover:bg-sky-200/80 dark:hover:bg-sky-900/80 max-w-[110px]'
                    : 'p-1 text-slate-400 dark:text-neutral-500 hover:text-slate-700 dark:hover:text-neutral-200 hover:bg-white/80 dark:hover:bg-neutral-800'
                }`}
              >
                <Tag className="w-3.5 h-3.5 shrink-0" />
                {el.tag && <span className="truncate">{el.tag}</span>}
              </button>
              <select
                value={gLevel}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) =>
                  handleChangeGroupLevel(
                    el.id,
                    Number(e.target.value) as GroupLevel
                  )
                }
                className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border shrink-0 cursor-pointer focus:outline-none ${levelStyles.badge}`}
              >
                <option value={0}>Баз. эл. (L0)</option>
                <option value={1}>Облом (L1)</option>
                <option value={2}>Констр. (L2)</option>
              </select>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                title="Развернуть/свернуть"
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggleGroupCollapse(el.id);
                }}
                className="p-1 text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/50 rounded cursor-pointer"
              >
                {el.collapsed ? (
                  <UnfoldVertical className="w-3.5 h-3.5" />
                ) : (
                  <FoldVertical className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                title="Вверх"
                disabled={index === 0}
                onClick={(e) => {
                  e.stopPropagation();
                  moveElement(parentId, index, -1);
                }}
                className="p-1 text-slate-500 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100 disabled:opacity-30 rounded cursor-pointer"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="Вниз"
                disabled={index === siblingsLength - 1}
                onClick={(e) => {
                  e.stopPropagation();
                  moveElement(parentId, index, 1);
                }}
                className="p-1 text-slate-500 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100 disabled:opacity-30 rounded cursor-pointer"
              >
                <ArrowDown className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="Сохранить в библиотеку parts.json"
                onClick={(e) => {
                  e.stopPropagation();
                  handleSaveGroupToLibrary(el);
                }}
                className="p-1 text-slate-500 dark:text-neutral-400 hover:text-emerald-700 dark:hover:text-emerald-400 rounded cursor-pointer"
              >
                {savedGroupId === el.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <BookmarkPlus className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                title="Дублировать объединение"
                onClick={(e) => {
                  e.stopPropagation();
                  duplicateElement(parentId, index);
                }}
                className="p-1 text-slate-500 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100 rounded cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="Разгруппировать (извлечь элементы)"
                onClick={(e) => {
                  e.stopPropagation();
                  handleUngroup(el.id);
                }}
                className="p-1 text-amber-700 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-950/60 rounded cursor-pointer"
              >
                <Ungroup className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="Удалить объединение"
                onClick={(e) => {
                  e.stopPropagation();
                  removeElement(el.id);
                }}
                className="p-1 text-slate-400 dark:text-neutral-500 hover:text-red-600 dark:hover:text-red-400 rounded cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {editingTagId === el.id && renderInlineTagEditor(el)}

          {/* Group Summary */}
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600 dark:text-neutral-400 px-1">
            <span>
              {countLeafElements(children)} эл. · ({formatNum(x1)},{' '}
              {formatNum(y1)}) → ({formatNum(x2)}, {formatNum(y2)}) п.
            </span>
            <span>
              ΔX {formatNum(x2 - x1)} · ∑ΔY {formatNum(y1 - y2)}
            </span>
          </div>

          {/* Nested Children */}
          {!el.collapsed && (
            <div
              className={`mt-2.5 pl-2.5 ml-1.5 border-l-2 ${levelStyles.indent} space-y-2`}
            >
              {children.map((child, childIdx) => {
                if (
                  resolvedTagFilter &&
                  sanitizeTag(el.tag) !== resolvedTagFilter &&
                  !elementOrDescendantMatchesTag(child, resolvedTagFilter)
                ) {
                  return null;
                }
                return renderElementNode(
                  child,
                  childIdx,
                  el.id,
                  children.length,
                  compiledItem?.children?.[childIdx],
                  depth + 1
                );
              })}
            </div>
          )}
        </div>
      );
    }

    const nodeDef = dataset[el.name];
    const baseSpec = BASE_PRIMITIVES.find((p) => p.name === el.name);
    const displayName = nodeDef?.label || baseSpec?.label || el.name;
    const isComposite = (nodeDef?.level ?? 0) >= 1;

    return (
      <div
        key={el.id}
        data-element-id={el.id}
        draggable
        onDragStart={(e) => {
          e.stopPropagation();
          setDragOrigin({ parentId, index });
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onDrop={handleDropOnCard}
        onMouseEnter={(e) => {
          e.stopPropagation();
          setHoveredId(el.id);
        }}
        onMouseLeave={(e) => {
          e.stopPropagation();
          setHoveredId(null);
        }}
        onClick={(e) => {
          e.stopPropagation();
          const ctrlOrMeta = e.ctrlKey || e.metaKey;
          const shiftKey = e.shiftKey;
          if (
            (ctrlOrMeta || shiftKey) &&
            !(e.target as HTMLElement).closest('input, select, button, a')
          ) {
            e.preventDefault();
            handleElementClick(el.id, { ctrlOrMeta, shiftKey });
            return;
          }
          handleElementClick(el.id, {
            ctrlOrMeta: false,
            shiftKey: false,
          });
        }}
        onDoubleClick={(e) => handleElementDoubleClick(el.id, e)}
        className={`bg-white dark:bg-neutral-900 border rounded-md p-3 transition-colors ${
          isActive
            ? 'border-amber-500 ring-1 ring-amber-500/30'
            : 'border-slate-200 dark:border-neutral-800 hover:border-slate-300 dark:hover:border-neutral-700'
        }`}
      >
        {/* Card Header */}
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 min-w-0">
            <input
              type="checkbox"
              checked={isCheckedForGroup}
              title="Выбрать для объединения"
              onClick={(e) => e.stopPropagation()}
              onChange={() => toggleSelectForGroup(el.id)}
              className="w-3.5 h-3.5 accent-slate-900 dark:accent-neutral-100 rounded shrink-0 cursor-pointer"
            />
            <GripVertical className="w-3.5 h-3.5 text-slate-400 dark:text-neutral-500 shrink-0 cursor-grab" />
            <span className="text-xs font-mono tabular-nums text-slate-400 dark:text-neutral-500 shrink-0">
              {String(index + 1).padStart(2, '0')}.
            </span>
            <span className="text-xs font-semibold text-slate-900 dark:text-neutral-100 truncate">
              {displayName}
            </span>
            {renderTermInfoLink(
              findGlossaryTermForElement(el.name, displayName)
            )}
            <button
              type="button"
              title="Источник"
              aria-label="Источник"
              onClick={(e) => {
                e.stopPropagation();
                openSourceModal(el, displayName);
              }}
              className={`p-1 rounded transition-colors shrink-0 cursor-pointer ${
                resolveElementSource(el)
                  ? 'text-amber-700 dark:text-amber-400 bg-amber-100/80 dark:bg-amber-950/60 hover:bg-amber-200/80 dark:hover:bg-amber-900/70'
                  : 'text-slate-400 dark:text-neutral-500 hover:text-slate-700 dark:hover:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title={
                el.tag
                  ? `Тег: ${el.tag} (нажмите, чтобы изменить)`
                  : 'Присвоить тег элементу'
              }
              aria-label={el.tag ? `Тег: ${el.tag}` : 'Присвоить тег элементу'}
              onClick={(e) => {
                e.stopPropagation();
                openTagEditor(el);
              }}
              className={`inline-flex items-center gap-1 rounded transition-colors shrink-0 cursor-pointer ${
                el.tag
                  ? 'px-1.5 py-0.5 text-[10px] font-medium bg-sky-100/90 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300 border border-sky-300 dark:border-sky-700/80 hover:bg-sky-200/80 dark:hover:bg-sky-900/80 max-w-[110px]'
                  : 'p-1 text-slate-400 dark:text-neutral-500 hover:text-slate-700 dark:hover:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800'
              }`}
            >
              <Tag className="w-3.5 h-3.5 shrink-0" />
              {el.tag && <span className="truncate">{el.tag}</span>}
            </button>
            {compiledItem?.isHorizontalStep && (
              <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400 shrink-0">
                · уступ
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {isComposite && (
              <button
                type="button"
                title="Развернуть/свернуть"
                onClick={(e) => {
                  e.stopPropagation();
                  expandCompositeElement(el);
                }}
                className="p-1 text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/50 rounded cursor-pointer"
              >
                <UnfoldVertical className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              title="Вверх"
              disabled={index === 0}
              onClick={(e) => {
                e.stopPropagation();
                moveElement(parentId, index, -1);
              }}
              className="p-1 text-slate-500 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100 disabled:opacity-30 rounded cursor-pointer"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="Вниз"
              disabled={index === siblingsLength - 1}
              onClick={(e) => {
                e.stopPropagation();
                moveElement(parentId, index, 1);
              }}
              className="p-1 text-slate-500 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100 disabled:opacity-30 rounded cursor-pointer"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="Дублировать"
              onClick={(e) => {
                e.stopPropagation();
                duplicateElement(parentId, index);
              }}
              className="p-1 text-slate-500 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100 rounded cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="Удалить"
              onClick={(e) => {
                e.stopPropagation();
                removeElement(el.id);
              }}
              className="p-1 text-slate-400 dark:text-neutral-500 hover:text-red-600 dark:hover:text-red-400 rounded cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {editingTagId === el.id && renderInlineTagEditor(el)}

        {/* Parameter Inputs */}
        <div className="grid grid-cols-2 gap-2">
          {Object.entries(el.args).map(([key, val]) => {
            if (typeof val === 'boolean' || key === 'left') {
              const checked = Boolean(val);
              return (
                <label
                  key={key}
                  className="col-span-1 flex items-center gap-2 text-xs text-slate-700 dark:text-neutral-300 bg-slate-50 dark:bg-neutral-800/80 border border-slate-200 dark:border-neutral-700 rounded px-2 py-1 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      updateElementArg(el.id, key, e.target.checked)
                    }
                    className="w-3.5 h-3.5 accent-slate-900 dark:accent-neutral-100"
                  />
                  <span className="font-mono text-[11px]">left</span>
                </label>
              );
            }

            if (key === 'quarter') {
              return (
                <div key={key} className="flex items-center gap-1.5">
                  <span className="text-[11px] font-mono text-slate-500 dark:text-neutral-400 w-14 shrink-0">
                    quarter
                  </span>
                  <select
                    value={Number(val) || 1}
                    onChange={(e) =>
                      updateElementArg(el.id, key, e.target.value)
                    }
                    className="flex-1 px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 dark:bg-neutral-800/80 text-slate-900 dark:text-neutral-100 border border-slate-200 dark:border-neutral-700 rounded focus:outline-none focus:border-slate-400 dark:focus:border-neutral-500"
                  >
                    <option value={1}>1 (I)</option>
                    <option value={2}>2 (II)</option>
                    <option value={3}>3 (III)</option>
                    <option value={4}>4 (IV)</option>
                  </select>
                </div>
              );
            }

            const isDimensionless = DIMENSIONLESS_KEYS.has(key);
            const coeff = getArgMultiplier(val);
            const displayedVal = isDimensionless
              ? coeff
              : unitMode === 'mm'
                ? Number((coeff * partMm).toFixed(3))
                : Number(coeff.toFixed(4));

            return (
              <div key={key} className="flex items-center gap-1.5">
                <span
                  title={key}
                  className="text-[11px] font-mono text-slate-500 dark:text-neutral-400 w-[76px] shrink-0 truncate"
                >
                  {key}
                </span>
                <div className="flex-1 flex items-center bg-slate-50 dark:bg-neutral-800/80 border border-slate-200 dark:border-neutral-700 rounded focus-within:border-slate-400 dark:focus-within:border-neutral-500">
                  <ParamNumberInput
                    value={displayedVal}
                    onCommit={(raw) => updateElementArg(el.id, key, raw)}
                    className="w-full px-2 py-1 text-xs font-mono tabular-nums text-slate-900 dark:text-neutral-100 bg-transparent focus:outline-none"
                  />
                  {!isDimensionless && (
                    <span className="pr-2 text-[10px] text-slate-400 dark:text-neutral-500 shrink-0">
                      {unitMode === 'mm' ? 'мм' : 'п.'}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {el.name === 'column' &&
          compiledItem &&
          Math.abs(getArgMultiplier(el.args.top_radius) - x1) > 0.005 && (
            <div className="mt-2 px-2 py-1.5 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/70 rounded flex items-center justify-between gap-2 text-[11px] text-amber-900 dark:text-amber-200">
              <span>
                На чертеже: {formatNum(x1)} → {formatNum(x2)} п.
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  commitDrawingChange((curr) => ({
                    ...curr,
                    elements: updateElementInTree(
                      curr.elements,
                      el.id,
                      (targetEl) => ({
                        ...targetEl,
                        args: {
                          ...targetEl.args,
                          top_radius: makePartExpr(x1),
                          base_radius: makePartExpr(x2),
                        },
                      })
                    ),
                  }));
                }}
                className="font-semibold text-amber-800 dark:text-amber-300 hover:text-amber-950 dark:hover:text-amber-100 underline cursor-pointer shrink-0"
              >
                Подогнать
              </button>
            </div>
          )}

        {/* Computed Coordinates Row */}
        <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-neutral-800 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-neutral-400">
          <span>
            ({formatNum(x1)}, {formatNum(y1)}) → ({formatNum(x2)},{' '}
            {formatNum(y2)}) п.
          </span>
          <span>
            ΔX {formatNum(x2 - x1)} · ΔY {formatNum(y1 - y2)}
          </span>
        </div>
      </div>
    );
  };

  const fullscreenTargetId =
    selectedId ??
    (selectedGroupIds.length > 0
      ? selectedGroupIds[selectedGroupIds.length - 1]
      : lastSelectedElementId);

  const fullscreenElementCtx = isCanvasFullscreen
    ? findElementRenderContext(elements, compiled.items, fullscreenTargetId)
    : null;

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const syncObstacles = () => {
      const next = measureHudObstacles(false);
      setHudObstacles((prev) => {
        if (
          prev.length === next.length &&
          prev.every(
            (p, idx) =>
              p.left === next[idx].left &&
              p.top === next[idx].top &&
              p.right === next[idx].right &&
              p.bottom === next[idx].bottom
          )
        ) {
          return prev;
        }
        return next;
      });
    };

    let rafId = window.requestAnimationFrame(syncObstacles);
    const scheduleSync = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        syncObstacles();
      });
    };
    const observer = new ResizeObserver(scheduleSync);
    observer.observe(svgEl);
    for (const el of [
      axisLegendRef.current,
      canvasSettingsRef.current,
      fullscreenCardRef.current,
      undoRedoHudRef.current,
      zoomControlsRef.current,
    ]) {
      if (el) observer.observe(el);
    }
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [
    measureHudObstacles,
    isCanvasFullscreen,
    fullscreenCardCollapsed,
    fullscreenElementCtx,
    canvasSettingsOpen,
    hoveredJunction,
  ]);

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
            className="text-slate-900 dark:text-neutral-50 font-semibold whitespace-nowrap shrink-0"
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
        </div>
      </header>

      {/* Main 3-Column CAD Workspace */}
      <div
        ref={workspaceRef}
        style={
          {
            '--left-col-w': `${leftColWidth}px`,
            '--center-col-w': `${centerColWidth}px`,
          } as React.CSSProperties
        }
        className="flex-1 flex flex-col lg:flex-row min-h-0"
      >
        {/* LEFT COLUMN: Library (parts.json) */}
        <aside className="w-full lg:w-[var(--left-col-w)] shrink-0 bg-white dark:bg-neutral-900 border-b lg:border-b-0 flex flex-col min-h-0">
          <div className="p-4 border-b border-slate-200 dark:border-neutral-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-neutral-100 flex items-center gap-2">
                <Layers className="w-4 h-4 text-slate-500 dark:text-neutral-400" />
                <span>Библиотека parts.json</span>
              </h2>
              <button
                type="button"
                onClick={toggleAllSections}
                title={allSectionsCollapsed ? 'Развернуть все разделы' : 'Свернуть все разделы'}
                className="p-1 text-slate-500 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded transition-colors cursor-pointer"
              >
                {allSectionsCollapsed ? (
                  <ChevronsUpDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronsDownUp className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="px-2 py-1.5 text-xs font-medium text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100/80 dark:hover:bg-amber-950/60 border border-amber-200/80 dark:border-amber-800/60 rounded-md flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <FolderPlus className="w-3.5 h-3.5 shrink-0" />
                <span>Импорт</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportModalTab(
                    userCreatedCount === 0 && userCreatedMethodsCount > 0
                      ? 'methods'
                      : 'custom'
                  );
                  setExportJsonModalOpen(true);
                }}
                title={
                  totalCustomExportCount > 0
                    ? `Экспортировать созданные пользователем элементы (${userCreatedCount}) и методы построения (${userCreatedMethodsCount})`
                    : 'Экспорт созданных пользователем элементов и методов (пока пусто)'
                }
                className={`px-2 py-1.5 text-xs font-medium rounded-md border flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  totalCustomExportCount > 0
                    ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50/80 dark:bg-emerald-950/35 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800/70'
                    : 'text-slate-500 dark:text-neutral-400 bg-slate-50 dark:bg-neutral-800/60 hover:bg-slate-100 dark:hover:bg-neutral-800 border-slate-200 dark:border-neutral-700'
                }`}
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Экспорт
                  {totalCustomExportCount > 0
                    ? ` (${totalCustomExportCount})`
                    : ''}
                </span>
              </button>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={librarySearch}
                onChange={(e) => setLibrarySearch(e.target.value)}
                placeholder="Поиск облома или узла..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-neutral-800/80 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 border border-slate-200 dark:border-neutral-700 rounded-md focus:outline-none focus:border-slate-400 dark:focus:border-neutral-500"
              />
            </div>

            {/* Insertion Position Selector */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-neutral-400">
                <span className="font-medium">Положение нового:</span>
                {selectedId && (
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="text-slate-400 dark:text-neutral-500 hover:text-slate-700 dark:hover:text-neutral-200 cursor-pointer"
                  >
                    Снять выделение
                  </button>
                )}
              </div>
              <div className="grid grid-cols-4 gap-1 bg-slate-100 dark:bg-neutral-800 p-0.5 rounded-md">
                {(
                  [
                    { id: 'top', label: 'Вверх' },
                    { id: 'bottom', label: 'Вниз' },
                    { id: 'above', label: 'Над выд.' },
                    { id: 'below', label: 'Под выд.' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setInsertPosition(opt.id)}
                    className={`py-1 px-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      insertPosition === opt.id
                        ? 'bg-white dark:bg-neutral-700 text-slate-900 dark:text-neutral-50 shadow-xs'
                        : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {(insertPosition === 'above' || insertPosition === 'below') && (
                <div className="text-[11px] text-slate-500 dark:text-neutral-400 truncate">
                  {(() => {
                    const targetEl = findElementById(elements, selectedId);
                    if (!targetEl) {
                      return insertPosition === 'above'
                        ? 'Элемент не выделен — вставка вверх'
                        : 'Элемент не выделен — вставка вниз';
                    }
                    const targetLabel =
                      targetEl.label ||
                      dataset[targetEl.name]?.label ||
                      BASE_PRIMITIVES.find((p) => p.name === targetEl.name)?.label ||
                      targetEl.name;
                    return `${insertPosition === 'above' ? 'Над' : 'Под'}: «${targetLabel}»`;
                  })()}
                </div>
              )}
            </div>
          </div>

          <div
            onScroll={() => {
              setTermTooltip(null);
              setLibraryPreviewTarget(null);
            }}
            className="flex-1 overflow-y-auto p-3 space-y-4"
          >
            {/* Base Primitives */}
            <CollapsibleLibrarySection
              title="Примитивы"
              count={filteredPrimitives.length + customPrimitiveEntries.length}
              isCollapsed={Boolean(collapsedSections.base)}
              onToggle={() => toggleSection('base')}
            >
              {filteredPrimitives.map((prim) => (
                <div
                  key={prim.name}
                  data-library-preview-row
                  onClick={(e) => handleLibraryItemRowClick(e, 'base', prim.name)}
                  className="p-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-neutral-800/60 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-neutral-100 truncate">
                        {prim.label}
                      </div>
                      {renderTermInfoLink(
                        findGlossaryTermForElement(prim.name, prim.label)
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-neutral-400 truncate mt-0.5">
                      {prim.args.map((a) => a.key).join(' · ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    title="Добавить"
                    aria-label="Добавить"
                    onClick={() => addBasePrimitive(prim.name)}
                    className="p-1.5 text-slate-700 dark:text-neutral-200 bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded transition-colors shrink-0 flex items-center justify-center cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              {customPrimitiveEntries.map(([key, node]) => {
                const isUserNode = !(key in DEFAULT_PARTS_DATASET);
                return (
                  <div
                    key={key}
                    data-library-preview-row
                    onClick={(e) => handleLibraryItemRowClick(e, 'dataset', key)}
                    title={isUserNode ? 'Элемент создан пользователем' : undefined}
                    className={`p-2.5 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isUserNode
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50 border-l-2 border-l-emerald-500 dark:border-l-emerald-400'
                        : 'hover:bg-slate-50 dark:hover:bg-neutral-800/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-neutral-100 truncate">
                          {node.label || key}
                        </div>
                        {renderTermInfoLink(
                          findGlossaryTermForElement(
                            key,
                            node.label,
                            node.semanticTermId
                          )
                        )}
                      </div>
                      {node.differentiatingFeature && (
                        <div className="text-[11px] text-amber-700 dark:text-amber-300 truncate mt-0.5">
                          {node.differentiatingFeature}
                        </div>
                      )}
                      <div className="text-[11px] text-slate-500 dark:text-neutral-400 font-mono truncate mt-0.5">
                        {key} · {node.args.join(', ')}
                        {isUserNode && (
                          <span className="text-emerald-700 dark:text-emerald-400 font-sans font-medium">
                            {' '}· своё
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {isUserNode && (
                        <button
                          type="button"
                          title="Удалить из библиотеки"
                          aria-label="Удалить из библиотеки"
                          onClick={() => removeCustomLibraryNode(key)}
                          className="p-1.5 text-slate-400 dark:text-neutral-500 hover:text-red-600 dark:hover:text-red-400 rounded transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        title="Добавить"
                        aria-label="Добавить"
                        onClick={() => addLibraryNode(key)}
                        className="p-1.5 text-slate-700 dark:text-neutral-200 bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded transition-colors flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </CollapsibleLibrarySection>

            {/* Level 0 Moldings */}
            <CollapsibleLibrarySection
              title="Базовые элементы (level: 0)"
              count={level0Entries.length}
              isCollapsed={Boolean(collapsedSections['level-0'])}
              onToggle={() => toggleSection('level-0')}
            >
              {level0Entries.map(([key, node]) => {
                const isUserNode = !(key in DEFAULT_PARTS_DATASET);
                return (
                  <div
                    key={key}
                    data-library-preview-row
                    onClick={(e) => handleLibraryItemRowClick(e, 'dataset', key)}
                    title={isUserNode ? 'Элемент создан пользователем' : undefined}
                    className={`p-2.5 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isUserNode
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50 border-l-2 border-l-emerald-500 dark:border-l-emerald-400'
                        : 'hover:bg-slate-50 dark:hover:bg-neutral-800/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-neutral-100 truncate">
                          {node.label || key}
                        </div>
                        {renderTermInfoLink(
                          findGlossaryTermForElement(
                            key,
                            node.label,
                            node.semanticTermId
                          )
                        )}
                      </div>
                      {node.differentiatingFeature && (
                        <div className="text-[11px] text-amber-700 dark:text-amber-300 truncate mt-0.5">
                          {node.differentiatingFeature}
                        </div>
                      )}
                      <div className="text-[11px] text-slate-500 dark:text-neutral-400 font-mono truncate mt-0.5">
                        {key} · {node.args.join(', ')}
                        {isUserNode && (
                          <span className="text-emerald-700 dark:text-emerald-400 font-sans font-medium">
                            {' '}· своё
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {isUserNode && (
                        <button
                          type="button"
                          title="Удалить из библиотеки"
                          aria-label="Удалить из библиотеки"
                          onClick={() => removeCustomLibraryNode(key)}
                          className="p-1.5 text-slate-400 dark:text-neutral-500 hover:text-red-600 dark:hover:text-red-400 rounded transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        title="Добавить"
                        aria-label="Добавить"
                        onClick={() => addLibraryNode(key)}
                        className="p-1.5 text-slate-700 dark:text-neutral-200 bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded transition-colors flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </CollapsibleLibrarySection>

            {/* Composite Nodes level: 1 */}
            <CollapsibleLibrarySection
              title="Обломы (level: 1)"
              count={level1Entries.length}
              isCollapsed={Boolean(collapsedSections['level-1'])}
              onToggle={() => toggleSection('level-1')}
            >
              {level1Entries.map(([key, node]) => {
                const isUserNode = !(key in DEFAULT_PARTS_DATASET);
                return (
                  <div
                    key={key}
                    data-library-preview-row
                    onClick={(e) => handleLibraryItemRowClick(e, 'dataset', key)}
                    title={isUserNode ? 'Элемент создан пользователем' : undefined}
                    className={`p-2.5 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isUserNode
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50 border-l-2 border-l-emerald-500 dark:border-l-emerald-400'
                        : 'hover:bg-slate-50 dark:hover:bg-neutral-800/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-neutral-100 truncate">
                          {node.label || key}
                        </div>
                        {renderTermInfoLink(
                          findGlossaryTermForElement(key, node.label)
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-neutral-400 font-mono truncate mt-0.5">
                        level {node.level} · {key}
                        {isUserNode && (
                          <span className="text-emerald-700 dark:text-emerald-400 font-sans font-medium">
                            {' '}· своё
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {isUserNode && (
                        <button
                          type="button"
                          title="Удалить из библиотеки"
                          aria-label="Удалить из библиотеки"
                          onClick={() => removeCustomLibraryNode(key)}
                          className="p-1.5 text-slate-400 dark:text-neutral-500 hover:text-red-600 dark:hover:text-red-400 rounded transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        title="Добавить"
                        aria-label="Добавить"
                        onClick={() => addLibraryNode(key)}
                        className="p-1.5 text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 rounded transition-colors flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </CollapsibleLibrarySection>

            {/* Constructions level: 2+ */}
            <CollapsibleLibrarySection
              title="Конструкции (level: 2)"
              count={level2Entries.length}
              isCollapsed={Boolean(collapsedSections['level-2+'])}
              onToggle={() => toggleSection('level-2+')}
            >
              {level2Entries.map(([key, node]) => {
                const isUserNode = !(key in DEFAULT_PARTS_DATASET);
                return (
                  <div
                    key={key}
                    data-library-preview-row
                    onClick={(e) => handleLibraryItemRowClick(e, 'dataset', key)}
                    title={isUserNode ? 'Элемент создан пользователем' : undefined}
                    className={`p-2.5 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isUserNode
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50 border-l-2 border-l-emerald-500 dark:border-l-emerald-400'
                        : 'hover:bg-slate-50 dark:hover:bg-neutral-800/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-neutral-100 truncate">
                          {node.label || key}
                        </div>
                        {renderTermInfoLink(
                          findGlossaryTermForElement(key, node.label)
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-neutral-400 font-mono truncate mt-0.5">
                        level {node.level} · {key}
                        {isUserNode && (
                          <span className="text-emerald-700 dark:text-emerald-400 font-sans font-medium">
                            {' '}· своё
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {isUserNode && (
                        <button
                          type="button"
                          title="Удалить из библиотеки"
                          aria-label="Удалить из библиотеки"
                          onClick={() => removeCustomLibraryNode(key)}
                          className="p-1.5 text-slate-400 dark:text-neutral-500 hover:text-red-600 dark:hover:text-red-400 rounded transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        title="Добавить"
                        aria-label="Добавить"
                        onClick={() => addLibraryNode(key)}
                        className="p-1.5 text-violet-800 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/60 hover:bg-violet-100 dark:hover:bg-violet-900/60 rounded transition-colors flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </CollapsibleLibrarySection>

            {/* Dynamic Custom Sections */}
            {Array.from(customSectionsMap.entries()).map(([sectionTitle, entries]) => {
              const sectionId = `custom:${sectionTitle}`;
              return (
                <CollapsibleLibrarySection
                  key={sectionId}
                  title={sectionTitle}
                  count={entries.length}
                  isCollapsed={Boolean(collapsedSections[sectionId])}
                  onToggle={() => toggleSection(sectionId)}
                >
                  {entries.map(([key, node]) => {
                    const isUserNode = !(key in DEFAULT_PARTS_DATASET);
                    return (
                      <div
                        key={key}
                        data-library-preview-row
                        onClick={(e) => handleLibraryItemRowClick(e, 'dataset', key)}
                        title={isUserNode ? 'Элемент создан пользователем' : undefined}
                        className={`p-2.5 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isUserNode
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50 border-l-2 border-l-emerald-500 dark:border-l-emerald-400'
                            : 'hover:bg-slate-50 dark:hover:bg-neutral-800/60'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <div className="text-xs font-semibold text-slate-900 dark:text-neutral-100 truncate">
                              {node.label || key}
                            </div>
                            {renderTermInfoLink(
                              findGlossaryTermForElement(key, node.label)
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-neutral-400 font-mono truncate mt-0.5">
                            level {node.level} · {key}
                            {isUserNode && (
                              <span className="text-emerald-700 dark:text-emerald-400 font-sans font-medium">
                                {' '}· своё
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {isUserNode && (
                            <button
                              type="button"
                              title="Удалить из библиотеки"
                              aria-label="Удалить из библиотеки"
                              onClick={() => removeCustomLibraryNode(key)}
                              className="p-1.5 text-slate-400 dark:text-neutral-500 hover:text-red-600 dark:hover:text-red-400 rounded transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            title="Добавить"
                            aria-label="Добавить"
                            onClick={() => addLibraryNode(key)}
                            className={`p-1.5 rounded transition-colors flex items-center justify-center cursor-pointer ${
                              node.level >= 1
                                ? 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60'
                                : 'text-slate-700 dark:text-neutral-200 bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700'
                            }`}
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </CollapsibleLibrarySection>
              );
            })}
          </div>
        </aside>

        {/* Resize Handle: Library <-> Parameters */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Изменить ширину библиотеки"
          title="Перетащите для изменения ширины (двойной клик — сброс)"
          onMouseDown={(e) => startColumnResize('left', e)}
          onDoubleClick={() => setLeftColWidth(310)}
          className={`hidden lg:flex relative w-1 shrink-0 cursor-col-resize select-none group items-center justify-center transition-colors ${
            activeResizer === 'left'
              ? 'bg-amber-500'
              : 'bg-slate-200 dark:bg-neutral-800 hover:bg-amber-500 dark:hover:bg-amber-500'
          }`}
        >
          <div className="absolute inset-y-0 -left-1.5 -right-1.5 z-10" />
          <div
            className={`w-0.5 h-8 rounded-full transition-colors pointer-events-none ${
              activeResizer === 'left'
                ? 'bg-amber-100'
                : 'bg-transparent group-hover:bg-amber-100'
            }`}
          />
          {activeResizer === 'left' && (
            <div className="fixed inset-0 z-50 cursor-col-resize" />
          )}
        </div>

        {/* CENTER COLUMN: Profile Builder (Top to Bottom) */}
        <section className="w-full lg:w-[var(--center-col-w)] shrink-0 bg-slate-50 dark:bg-neutral-950 border-b lg:border-b-0 flex flex-col min-h-0">
          {/* Global Drawing Parameters */}
          <div className="p-4 bg-white dark:bg-neutral-900 border-b border-slate-200 dark:border-neutral-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-neutral-100">
                Параметры чертежа (сверху вниз)
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-neutral-400">
                {countLeafElements(elements)} эл.
              </span>
            </div>

            <div className="border border-slate-200 dark:border-neutral-800 rounded-md overflow-hidden">
              <button
                type="button"
                onClick={() => setDrawingSettingsCollapsed((prev) => !prev)}
                aria-expanded={!drawingSettingsCollapsed}
                className="w-full px-3 py-2 flex items-center justify-between gap-2 bg-slate-50/90 dark:bg-neutral-800/50 hover:bg-slate-100/80 dark:hover:bg-neutral-800/80 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-neutral-200 shrink-0">
                  <Settings className="w-3.5 h-3.5 text-slate-500 dark:text-neutral-400" />
                  <span>Настройки чертежа</span>
                </span>
                <span className="flex items-center gap-2 min-w-0">
                  {drawingSettingsCollapsed && (
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-neutral-400 truncate">
                      {formatNum(partMm)} мм · {moduleParts} п. · X₀ {formatModulesAndParts(startXParts, moduleParts)}
                    </span>
                  )}
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-400 dark:text-neutral-500 shrink-0 transition-transform duration-150 ${
                      drawingSettingsCollapsed ? '-rotate-90' : ''
                    }`}
                  />
                </span>
              </button>

              {!drawingSettingsCollapsed && (
                <div className="p-3 bg-white dark:bg-neutral-900 border-t border-slate-200 dark:border-neutral-800 space-y-3">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-neutral-400 mb-1">
                        Имя узла (для экспорта)
                      </label>
                      <input
                        type="text"
                        value={profileName}
                        onChange={(e) => {
                          const nextName = e.target.value;
                          commitDrawingChange(
                            (curr) => ({ ...curr, profileName: nextName }),
                            'profileName'
                          );
                        }}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-neutral-800/80 text-slate-900 dark:text-neutral-100 border border-slate-200 dark:border-neutral-700 rounded-md focus:outline-none focus:border-slate-400 dark:focus:border-neutral-500"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-1.5 mb-1">
                        <label className="text-[11px] font-medium text-slate-600 dark:text-neutral-400 whitespace-nowrap">
                          {scaleSizeTarget === 'part' ? 'Парта (part), мм' : 'Модуль (m), мм'}
                        </label>
                        <div className="flex bg-slate-100 dark:bg-neutral-800 p-0.5 rounded text-[10px]">
                          <button
                            type="button"
                            onClick={() => setScaleSizeTarget('part')}
                            className={`px-1.5 py-0.5 rounded font-medium transition-colors cursor-pointer ${
                              scaleSizeTarget === 'part'
                                ? 'bg-white dark:bg-neutral-700 text-slate-900 dark:text-neutral-50 shadow-xs'
                                : 'text-slate-500 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100'
                            }`}
                          >
                            Парта
                          </button>
                          <button
                            type="button"
                            onClick={() => setScaleSizeTarget('module')}
                            className={`px-1.5 py-0.5 rounded font-medium transition-colors cursor-pointer ${
                              scaleSizeTarget === 'module'
                                ? 'bg-white dark:bg-neutral-700 text-slate-900 dark:text-neutral-50 shadow-xs'
                                : 'text-slate-500 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100'
                            }`}
                          >
                            Модуль
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center bg-slate-50 dark:bg-neutral-800/80 border border-slate-200 dark:border-neutral-700 rounded-md focus-within:border-slate-400 dark:focus-within:border-neutral-500">
                        <ParamNumberInput
                          value={
                            scaleSizeTarget === 'part'
                              ? Number(partMm.toFixed(4))
                              : Number((partMm * moduleParts).toFixed(4))
                          }
                          onCommit={(raw) => {
                            const v = parseNumericInput(raw);
                            if (v === null || v <= 0) return;
                            commitDrawingChange((curr) => {
                              const nextPartMm =
                                scaleSizeTarget === 'part' ? v : v / curr.moduleParts;
                              return { ...curr, partMm: Math.max(0.05, nextPartMm) };
                            }, 'scaleMm');
                          }}
                          className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-neutral-100 bg-transparent focus:outline-none"
                        />
                        <span className="pr-2.5 text-[11px] text-slate-400 dark:text-neutral-500 shrink-0">
                          мм
                        </span>
                      </div>
                      <div className="mt-1 text-[10px] font-mono tabular-nums text-slate-500 dark:text-neutral-400">
                        {scaleSizeTarget === 'part'
                          ? `1 мод. = ${formatNum(partMm * moduleParts)} мм`
                          : `1 парта = ${formatNum(partMm)} мм`}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-neutral-400 mb-1">
                        Модуль (m)
                      </label>
                      <div className="flex bg-slate-100 dark:bg-neutral-800 p-0.5 rounded-md">
                        <button
                          type="button"
                          onClick={() => {
                            if (moduleParts === 12) return;
                            commitDrawingChange((curr) => {
                              const nextPartMm =
                                scaleSizeTarget === 'module'
                                  ? Math.max(0.05, (curr.partMm * curr.moduleParts) / 12)
                                  : curr.partMm;
                              return { ...curr, partMm: nextPartMm, moduleParts: 12 };
                            });
                          }}
                          className={`flex-1 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                            moduleParts === 12
                              ? 'bg-white dark:bg-neutral-700 text-slate-900 dark:text-neutral-50 shadow-xs'
                              : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100'
                          }`}
                        >
                          12 парт
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (moduleParts === 18) return;
                            commitDrawingChange((curr) => {
                              const nextPartMm =
                                scaleSizeTarget === 'module'
                                  ? Math.max(0.05, (curr.partMm * curr.moduleParts) / 18)
                                  : curr.partMm;
                              return { ...curr, partMm: nextPartMm, moduleParts: 18 };
                            });
                          }}
                          className={`flex-1 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                            moduleParts === 18
                              ? 'bg-white dark:bg-neutral-700 text-slate-900 dark:text-neutral-50 shadow-xs'
                              : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100'
                          }`}
                        >
                          18 парт
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-neutral-400 mb-1">
                        Ввод размеров в
                      </label>
                      <div className="flex bg-slate-100 dark:bg-neutral-800 p-0.5 rounded-md">
                        <button
                          type="button"
                          onClick={() => setUnitMode('parts')}
                          className={`flex-1 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                            unitMode === 'parts'
                              ? 'bg-white dark:bg-neutral-700 text-slate-900 dark:text-neutral-50 shadow-xs'
                              : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100'
                          }`}
                        >
                          Партах
                        </button>
                        <button
                          type="button"
                          onClick={() => setUnitMode('mm')}
                          className={`flex-1 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                            unitMode === 'mm'
                              ? 'bg-white dark:bg-neutral-700 text-slate-900 dark:text-neutral-50 shadow-xs'
                              : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100'
                          }`}
                        >
                          Миллиметрах
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={elements.length === 0}
                        onClick={() => {
                          if (isAnchorSelected) {
                            setIsAnchorSelected(false);
                          } else {
                            selectAnchorPoint();
                          }
                        }}
                        title={
                          isAnchorSelected
                            ? 'Точка привязки выделена: клавиши ↑ / ↓ перемещают по концам элементов (Esc — снять)'
                            : 'Выделить точку привязки (отн. ноль координат; перемещение ↑ / ↓)'
                        }
                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          isAnchorSelected
                            ? 'bg-cyan-500/15 border-cyan-500 text-cyan-800 dark:text-cyan-300 ring-1 ring-cyan-500/40'
                            : 'bg-slate-50 dark:bg-neutral-800/80 border-slate-200 dark:border-neutral-700 text-slate-700 dark:text-neutral-200 hover:border-cyan-500/70'
                        }`}
                      >
                        <Crosshair
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isAnchorSelected
                              ? 'text-cyan-600 dark:text-cyan-400'
                              : 'text-slate-500 dark:text-neutral-400'
                          }`}
                        />
                        <span>Точка привязки</span>
                        {resolvedAnchorStop && (
                          <span className="font-mono text-[10px] text-slate-500 dark:text-neutral-400">
                            {resolvedAnchorStop.edge === 'start' ? 'нач.' : 'кон.'} #
                            {resolvedAnchorStop.leafIndex + 1}
                          </span>
                        )}
                        {isAnchorSelected && (
                          <span className="font-mono text-[10px] text-cyan-700 dark:text-cyan-300">
                            ↑↓
                          </span>
                        )}
                      </button>

                      <label className="text-[11px] font-medium text-slate-600 dark:text-neutral-400 whitespace-nowrap">
                        Отступ X₀:
                      </label>
                      {unitMode === 'mm' ? (
                        <>
                          <ParamNumberInput
                            value={Number((startXParts * partMm).toFixed(2))}
                            ariaLabel="Отступ точки привязки X0 в миллиметрах"
                            onCommit={(raw) => {
                              const v = parseNumericInput(raw) ?? 0;
                              commitDrawingChange(
                                (curr) => ({
                                  ...curr,
                                  startXParts: v / curr.partMm,
                                }),
                                'startX'
                              );
                            }}
                            className="w-20 px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 dark:bg-neutral-800/80 text-slate-900 dark:text-neutral-100 border border-slate-200 dark:border-neutral-700 rounded focus:outline-none focus:border-slate-400 dark:focus:border-neutral-500"
                          />
                          <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                            мм
                          </span>
                        </>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <ParamNumberInput
                            value={startXSplit.modules}
                            title={`Модули (1 м. = ${moduleParts} п.)`}
                            ariaLabel="Отступ точки привязки X0 — модули"
                            onCommit={(raw) => {
                              const nextModules = parseNumericInput(raw) ?? 0;
                              commitDrawingChange((curr) => {
                                const curSplit = splitPartsToModulesAndParts(
                                  curr.startXParts,
                                  curr.moduleParts
                                );
                                return {
                                  ...curr,
                                  startXParts: combineModulesAndParts(
                                    nextModules,
                                    curSplit.parts,
                                    curr.moduleParts
                                  ),
                                };
                              }, 'startX');
                            }}
                            className="w-14 px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 dark:bg-neutral-800/80 text-slate-900 dark:text-neutral-100 border border-slate-200 dark:border-neutral-700 rounded focus:outline-none focus:border-slate-400 dark:focus:border-neutral-500"
                          />
                          <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                            м.
                          </span>
                          <ParamNumberInput
                            value={startXSplit.parts}
                            title="Парты (part)"
                            ariaLabel="Отступ точки привязки X0 — парты"
                            onCommit={(raw) => {
                              const nextParts = parseNumericInput(raw) ?? 0;
                              commitDrawingChange((curr) => {
                                const curSplit = splitPartsToModulesAndParts(
                                  curr.startXParts,
                                  curr.moduleParts
                                );
                                return {
                                  ...curr,
                                  startXParts: combineModulesAndParts(
                                    curSplit.modules,
                                    nextParts,
                                    curr.moduleParts
                                  ),
                                };
                              }, 'startX');
                            }}
                            className="w-16 px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 dark:bg-neutral-800/80 text-slate-900 dark:text-neutral-100 border border-slate-200 dark:border-neutral-700 rounded focus:outline-none focus:border-slate-400 dark:focus:border-neutral-500"
                          />
                          <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                            п.
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="text-[11px]">
                      <span className="text-slate-500 dark:text-neutral-400">Общая высота (∑ΔY): </span>
                      <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-neutral-100">
                        {formatNum(totalHeightParts)} п.
                      </span>
                      <span className="text-slate-400 dark:text-neutral-600 mx-1">·</span>
                      <span className="font-mono tabular-nums text-slate-600 dark:text-neutral-300">
                        {formatModulesAndParts(totalHeightParts, moduleParts)} ({formatNum(compiled.totalHeight)} мм)
                      </span>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-neutral-300 cursor-pointer select-none whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={closeContour}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          commitDrawingChange((curr) => ({
                            ...curr,
                            closeContour: checked,
                          }));
                        }}
                        className="w-3.5 h-3.5 accent-slate-900 dark:accent-neutral-100 rounded"
                      />
                      <span>Замкнуть на X=0</span>
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* Selection, Batch Delete & Grouping Action Toolbar */}
            {elements.length > 0 && (
              <div
                className={`pt-2.5 border-t border-slate-100 dark:border-neutral-800 space-y-2 ${
                  selectedGroupIds.length > 0
                    ? 'bg-amber-50/60 dark:bg-neutral-800/60 -mx-4 px-4 pb-2.5 -mb-3 border-t-amber-200 dark:border-t-neutral-700'
                    : ''
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-slate-700 dark:text-neutral-300">
                    {activeSelectionIds.length > 0
                      ? `Выбрано: ${activeSelectionIds.length}`
                      : 'Ctrl / Shift + клик — выбор'}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={activeSelectionIds.length === 0}
                      onClick={removeSelectedElements}
                      title="Удалить выбранные элементы (Del)"
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        activeSelectionIds.length > 0
                          ? 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800/70 hover:bg-red-100 dark:hover:bg-red-900/60'
                          : 'bg-slate-50 dark:bg-neutral-800 text-slate-500 dark:text-neutral-500 border-slate-200 dark:border-neutral-700'
                      }`}
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>
                        Удалить выбранное
                        {activeSelectionIds.length > 1
                          ? ` (${activeSelectionIds.length})`
                          : ''}
                      </span>
                    </button>
                    {hasAnyGroups(elements) && (
                      <button
                        type="button"
                        onClick={() =>
                          replacePresentElements((prev) =>
                            setAllGroupsCollapsed(prev, !areAllGroupsCollapsed(prev))
                          )
                        }
                        className="text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100 font-medium cursor-pointer"
                      >
                        {areAllGroupsCollapsed(elements)
                          ? 'Развернуть группы'
                          : 'Скрыть группы'}
                      </button>
                    )}
                    {activeSelectionIds.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedGroupIds([]);
                          setSelectedId(null);
                          setSelectionAnchorId(null);
                          setSelectionMode('simple');
                        }}
                        className="text-slate-500 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100 cursor-pointer"
                      >
                        Снять
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedGroupIds(elements.map((el) => el.id));
                          if (elements.length > 0) {
                            rememberSelectedId(elements[elements.length - 1].id);
                          }
                        }}
                        className="text-amber-700 dark:text-neutral-300 hover:text-amber-900 dark:hover:text-neutral-50 font-medium cursor-pointer"
                      >
                        Выбрать все
                      </button>
                    )}
                  </div>
                </div>

                {selectedGroupIds.length > 0 && (
                  <>
                    <input
                      type="text"
                      value={groupNameInput}
                      onChange={(e) => setGroupNameInput(e.target.value)}
                      placeholder="Название объединения (необязательно)"
                      className="w-full px-2.5 py-1 text-xs bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 border border-amber-200 dark:border-neutral-700 rounded focus:outline-none focus:border-amber-400 dark:focus:border-neutral-500"
                    />
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <div className="flex-1 flex items-center gap-1.5 px-2 py-1 bg-white dark:bg-neutral-900 border border-sky-200 dark:border-neutral-700 rounded focus-within:border-sky-400 dark:focus-within:border-sky-500">
                          <Tag className="w-3 h-3 text-sky-600 dark:text-sky-400 shrink-0" />
                          <input
                            type="text"
                            maxLength={48}
                            value={batchTagDraft}
                            onChange={(e) => setBatchTagDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                applyBatchTagToSelected(batchTagDraft);
                              }
                            }}
                            placeholder="Тег для выбранных элементов..."
                            className="w-full text-xs bg-transparent text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => applyBatchTagToSelected(batchTagDraft)}
                          className="px-2.5 py-1 text-[11px] font-semibold bg-sky-600 hover:bg-sky-700 text-white rounded transition-colors cursor-pointer shrink-0"
                        >
                          Присвоить тег
                        </button>
                        <button
                          type="button"
                          onClick={() => applyBatchTagToSelected('')}
                          title="Снять теги с выбранных"
                          className="px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-neutral-300 hover:bg-slate-200/70 dark:hover:bg-neutral-700 rounded transition-colors cursor-pointer shrink-0"
                        >
                          Снять
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[10px] text-slate-500 dark:text-neutral-400 mr-0.5">
                          По умолчанию:
                        </span>
                        {DEFAULT_ELEMENT_TAGS.map((tagName) => {
                          const isActive = sanitizeTag(batchTagDraft) === tagName;
                          return (
                            <button
                              key={tagName}
                              type="button"
                              onClick={() => {
                                setBatchTagDraft(tagName);
                                applyBatchTagToSelected(tagName);
                              }}
                              className={`px-1.5 py-0.5 text-[10px] font-medium rounded border transition-colors cursor-pointer ${
                                isActive
                                  ? 'bg-sky-600 text-white border-sky-600'
                                  : 'border-sky-200 dark:border-sky-800 bg-white dark:bg-neutral-900 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/60'
                              }`}
                            >
                              {tagName}
                            </button>
                          );
                        })}
                      </div>
                      {usedTagsInDrawing.some(
                        (t) => !(DEFAULT_ELEMENT_TAGS as readonly string[]).includes(t)
                      ) && (
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-[10px] text-slate-500 dark:text-neutral-400 mr-0.5">
                            Теги чертежа:
                          </span>
                          {usedTagsInDrawing
                            .filter(
                              (t) =>
                                !(DEFAULT_ELEMENT_TAGS as readonly string[]).includes(t)
                            )
                            .map((tagName) => (
                              <button
                                key={tagName}
                                type="button"
                                onClick={() => {
                                  setBatchTagDraft(tagName);
                                  applyBatchTagToSelected(tagName);
                                }}
                                className="px-1.5 py-0.5 text-[10px] font-medium rounded border border-sky-200 dark:border-sky-800 bg-white dark:bg-neutral-900 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/60 transition-colors cursor-pointer"
                              >
                                {tagName}
                              </button>
                            ))}
                        </div>
                      )}
                    </div>
                    {!canGroupSelected && (
                      <p className="text-[11px] text-amber-800 dark:text-amber-300">
                        Для объединения выберите элементы одного уровня вложенности.
                      </p>
                    )}
                  </>
                )}

                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      {
                        level: 0 as GroupLevel,
                        label: 'Базовый элемент (level: 0)',
                        activeCls:
                          'bg-sky-600 text-white hover:bg-sky-700 border-sky-600',
                      },
                      {
                        level: 1 as GroupLevel,
                        label: 'Облом (level: 1)',
                        activeCls:
                          'bg-amber-600 text-white hover:bg-amber-700 border-amber-600',
                      },
                      {
                        level: 2 as GroupLevel,
                        label: 'Конструкция (level: 2)',
                        activeCls:
                          'bg-violet-600 text-white hover:bg-violet-700 border-violet-600',
                      },
                    ] as const
                  ).map((btn) => (
                    <button
                      key={btn.level}
                      type="button"
                      disabled={!canGroupSelected}
                      onClick={() => handleCreateGroup(btn.level)}
                      className={`py-1 px-2 text-[11px] font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        canGroupSelected
                          ? btn.activeCls
                          : 'bg-slate-50 dark:bg-neutral-800 text-slate-600 dark:text-neutral-400 border-slate-200 dark:border-neutral-700'
                      }`}
                    >
                      +{btn.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {elements.length > 0 && usedTagsInDrawing.length > 0 && (
              <div className="pt-2 border-t border-slate-100 dark:border-neutral-800 flex flex-wrap items-center gap-1">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-neutral-400 mr-1">
                  <Tag className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                  <span>Теги:</span>
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTagFilter(null)}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
                    resolvedTagFilter === null
                      ? 'bg-slate-900 dark:bg-neutral-100 text-white dark:text-neutral-900 border-slate-900 dark:border-neutral-100'
                      : 'bg-slate-50 dark:bg-neutral-800 text-slate-600 dark:text-neutral-300 border-slate-200 dark:border-neutral-700 hover:border-slate-300 dark:hover:border-neutral-600'
                  }`}
                >
                  Все
                </button>
                {usedTagsInDrawing.map((tagName) => {
                  const isSelectedTag = resolvedTagFilter === tagName;
                  const tagColor = tagColorMap.get(tagName);
                  return (
                    <button
                      key={tagName}
                      type="button"
                      onClick={() => {
                        const next = resolvedTagFilter === tagName ? null : tagName;
                        setActiveTagFilter(next);
                        setActiveCanvasTag(null);
                        if (next !== null) {
                          setSelectedId(null);
                          setSelectionAnchorId(null);
                          setSelectedGroupIds([]);
                          setSelectionMode('simple');
                          setIsAnchorSelected(false);
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
                        isSelectedTag
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'bg-sky-50/70 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800/70 hover:bg-sky-100 dark:hover:bg-sky-900/60'
                      }`}
                    >
                      {tagColor && (
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{
                            backgroundColor: isSelectedTag ? '#FFFFFF' : tagColor,
                          }}
                        />
                      )}
                      <span>{tagName}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Element Stack */}
          <div
            ref={elementStackRef}
            onScroll={() => setTermTooltip(null)}
            onClick={() => {
              setSelectedId(null);
              setSelectionAnchorId(null);
              setSelectedGroupIds([]);
              setSelectionMode('simple');
              setActiveCanvasTag(null);
              setIsAnchorSelected(false);
            }}
            className="flex-1 overflow-y-auto p-3 space-y-2.5"
          >
            {elements.length === 0 ? (
              <div className="bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-md p-6 text-center space-y-3">
                <p className="text-sm font-medium text-slate-800 dark:text-neutral-100">
                  Профиль пока пуст
                </p>
                <p className="text-xs text-slate-500 dark:text-neutral-400 leading-relaxed">
                  Добавьте обломы или примитивы из библиотеки слева в порядке сверху вниз, либо загрузите готовый образец из трактата.
                </p>
                <button
                  type="button"
                  onClick={() => loadPreset(PRESET_TUSCAN_PEDESTAL)}
                  className="px-4 py-2 text-xs font-semibold bg-slate-900 dark:bg-neutral-50 text-white dark:text-neutral-950 rounded-md hover:bg-slate-800 dark:hover:bg-neutral-200 transition-colors cursor-pointer"
                >
                  Загрузить Тосканский пьедестал
                </button>
              </div>
            ) : (
              elements.map((el, index) => {
                if (
                  resolvedTagFilter &&
                  !elementOrDescendantMatchesTag(el, resolvedTagFilter)
                ) {
                  return null;
                }
                return renderElementNode(
                  el,
                  index,
                  null,
                  elements.length,
                  compiled.items[index],
                  0
                );
              })
            )}
          </div>
        </section>

        {/* Resize Handle: Parameters <-> Canvas */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Изменить ширину параметров чертежа"
          title="Перетащите для изменения ширины (двойной клик — сброс)"
          onMouseDown={(e) => startColumnResize('center', e)}
          onDoubleClick={() => setCenterColWidth(460)}
          className={`hidden lg:flex relative w-1 shrink-0 cursor-col-resize select-none group items-center justify-center transition-colors ${
            activeResizer === 'center'
              ? 'bg-amber-500'
              : 'bg-slate-200 dark:bg-neutral-800 hover:bg-amber-500 dark:hover:bg-amber-500'
          }`}
        >
          <div className="absolute inset-y-0 -left-1.5 -right-1.5 z-10" />
          <div
            className={`w-0.5 h-8 rounded-full transition-colors pointer-events-none ${
              activeResizer === 'center'
                ? 'bg-amber-100'
                : 'bg-transparent group-hover:bg-amber-100'
            }`}
          />
          {activeResizer === 'center' && (
            <div className="fixed inset-0 z-50 cursor-col-resize" />
          )}
        </div>

        {/* RIGHT COLUMN: Interactive SVG Viewport */}
        <main
          className={
            isCanvasFullscreen
              ? 'fixed inset-0 z-40 bg-white dark:bg-neutral-950 flex flex-col min-w-0'
              : 'flex-1 flex flex-col min-w-0 min-h-[480px]'
          }
        >
          {/* Viewport Action Header */}
          <div className="px-4 py-3 bg-white dark:bg-neutral-900 border-b border-slate-200 dark:border-neutral-800 flex flex-wrap items-center justify-end gap-3">

            {/* Viewport Export Actions */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={toggleCanvasFullscreen}
                title={
                  isCanvasFullscreen
                    ? 'Выйти из полноэкранного режима (Esc)'
                    : 'Открыть чертёж на весь экран'
                }
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 cursor-pointer ${
                  isCanvasFullscreen
                    ? 'bg-amber-100 dark:bg-neutral-700 text-amber-900 dark:text-neutral-50 hover:bg-amber-200 dark:hover:bg-neutral-600'
                    : 'text-slate-700 dark:text-neutral-200 bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700'
                }`}
              >
                {isCanvasFullscreen ? (
                  <>
                    <Shrink className="w-3.5 h-3.5" />
                    <span>Свернуть (Esc)</span>
                  </>
                ) : (
                  <>
                    <Expand className="w-3.5 h-3.5" />
                    <span>На весь экран</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  setViewportTheme((t) => (t === 'dark' ? 'light' : 'dark'))
                }
                title="Переключить фон чертежа (независимо от темы интерфейса)"
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-neutral-200 bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 rounded-md transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                {isDarkCanvas ? (
                  <>
                    <Sun className="w-3.5 h-3.5 text-amber-500" />
                    <span>Светлый лист</span>
                  </>
                ) : (
                  <>
                    <Moon className="w-3.5 h-3.5" />
                    <span>Темный лист</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleExportDxf}
                disabled={isExporting || elements.length === 0}
                className="px-3 py-1.5 text-xs font-semibold text-white dark:text-neutral-950 bg-slate-900 dark:bg-neutral-50 hover:bg-slate-800 dark:hover:bg-neutral-200 disabled:opacity-40 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Скачать .DXF</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setExportModalTab('profile');
                  setExportJsonModalOpen(true);
                }}
                disabled={elements.length === 0 && totalCustomExportCount === 0}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-neutral-200 border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 hover:bg-slate-50 dark:hover:bg-neutral-700 disabled:opacity-40 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Braces className="w-3.5 h-3.5" />
                <span>Экспорт JSON</span>
              </button>
            </div>
          </div>

          {/* Drawing Workspace with Optional Top & Left Rulers */}
          <div
            className={`flex-1 min-h-0 overflow-hidden select-none ${
              showRulers
                ? 'grid grid-cols-[84px_1fr] grid-rows-[32px_1fr]'
                : 'flex flex-col'
            } ${isDarkCanvas ? 'bg-neutral-950' : 'bg-slate-50'}`}
          >
            {showRulers && (
              <>
                {/* Top-Left Corner Unit Badge */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleGridUnitChange(gridUnit === 'parts' ? 'mm' : 'parts');
                  }}
                  title="Единицы линейки и сетки (нажмите, чтобы переключить п. / мм)"
                  style={{
                    fontSize: `${Math.round(11 * Math.min(1.4, Math.max(0.7, textScale)))}px`,
                  }}
                  className={`h-[32px] w-[84px] border-r border-b flex items-center justify-center font-mono font-semibold cursor-pointer transition-colors ${
                    isDarkCanvas
                      ? 'bg-neutral-900 border-neutral-800 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800'
                      : 'bg-slate-100 border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
                  }`}
                >
                  {gridUnit === 'mm' ? 'мм' : `${moduleParts} п./м`}
                </button>

                {/* Top Horizontal Ruler */}
                <div
                  aria-label="Горизонтальная линейка"
                  className={`h-[32px] relative overflow-hidden border-b ${
                    isDarkCanvas
                      ? 'bg-neutral-900 border-neutral-800'
                      : 'bg-white border-slate-200'
                  }`}
                >
                  <svg className="w-full h-full block">
                    {highlightedRulerBounds && (() => {
                      const x1 = pan.x + highlightedRulerBounds.minX * zoom;
                      const x2 = pan.x + highlightedRulerBounds.maxX * zoom;
                      if (x2 < -10 || x1 > viewportSize.w + 10) return null;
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
                        </g>
                      );
                    })()}

                    {gridBounds.minorXs.map((gx) => {
                      const sx = pan.x + gx * zoom;
                      if (sx < -2 || sx > viewportSize.w + 2) return null;
                      return (
                        <line
                          key={`hr-min-${gx}`}
                          x1={sx}
                          y1={26}
                          x2={sx}
                          y2={32}
                          stroke={rulerColors.minor}
                          strokeWidth={1}
                        />
                      );
                    })}

                    {gridBounds.majorXs.map((gx) => {
                      if (Math.abs(gx) < 1e-5) return null;
                      const sx = pan.x + gx * zoom;
                      if (sx < -60 || sx > viewportSize.w + 60) return null;
                      const stepIdx = Math.round(gx / gridConfig.majorStepMm);
                      const showLabel = stepIdx % hrMajorLabelStride === 0;
                      return (
                        <g key={`hr-maj-${gx}`}>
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
                                gx,
                                gridConfig.majorStepMm,
                                gridUnit,
                                partMm,
                                moduleParts
                              )}
                            </text>
                          )}
                        </g>
                      );
                    })}

                    {gridBounds.superMajorXs.map((gx) => {
                      if (Math.abs(gx) < 1e-5) return null;
                      const sx = pan.x + gx * zoom;
                      if (sx < -2 || sx > viewportSize.w + 2) return null;
                      return (
                        <line
                          key={`hr-sup-${gx}`}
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
                    {cursorScreen && (
                      <line
                        x1={cursorScreen.x}
                        y1={0}
                        x2={cursorScreen.x}
                        y2={32}
                        stroke="#0EA5E9"
                        strokeWidth={1.25}
                        strokeOpacity={0.85}
                      />
                    )}
                  </svg>

                  {/* Selected Element Width Readout */}
                  {selectedRulerBounds && (() => {
                    const x1 = pan.x + selectedRulerBounds.minX * zoom;
                    const x2 = pan.x + selectedRulerBounds.maxX * zoom;
                    if (x2 < -10 || x1 > viewportSize.w + 10) return null;
                    const spanMm = Math.max(0, selectedRulerBounds.maxX - selectedRulerBounds.minX);
                    const label = formatRulerModulesAndParts(spanMm, partMm, moduleParts);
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

                {/* Left Vertical Ruler */}
                <div
                  aria-label="Вертикальная линейка"
                  className={`w-[84px] relative overflow-hidden border-r ${
                    isDarkCanvas
                      ? 'bg-neutral-900 border-neutral-800'
                      : 'bg-white border-slate-200'
                  }`}
                >
                  <svg className="w-full h-full block">
                    {highlightedRulerBounds && (() => {
                      const y1 = pan.y + highlightedRulerBounds.minY * zoom;
                      const y2 = pan.y + highlightedRulerBounds.maxY * zoom;
                      if (y2 < -10 || y1 > viewportSize.h + 10) return null;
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
                        </g>
                      );
                    })()}

                    {gridBounds.minorYs.map((gy) => {
                      const sy = pan.y + gy * zoom;
                      if (sy < -2 || sy > viewportSize.h + 2) return null;
                      return (
                        <line
                          key={`vr-min-${gy}`}
                          x1={78}
                          y1={sy}
                          x2={84}
                          y2={sy}
                          stroke={rulerColors.minor}
                          strokeWidth={1}
                        />
                      );
                    })}

                    {gridBounds.majorYs.map((gy) => {
                      if (Math.abs(gy) < 1e-5) return null;
                      const sy = pan.y + gy * zoom;
                      if (sy < -60 || sy > viewportSize.h + 60) return null;
                      const stepIdx = Math.round(gy / gridConfig.majorStepMm);
                      const showLabel = stepIdx % vrMajorLabelStride === 0;
                      return (
                        <g key={`vr-maj-${gy}`}>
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
                              fill={rulerColors.label}
                              fontSize={scaleCanvasFontPx(10, canvasFontScale)}
                              fontFamily="monospace"
                              textAnchor="end"
                              dominantBaseline="central"
                            >
                              {formatGridAxisLabel(
                                -gy,
                                gridConfig.majorStepMm,
                                gridUnit,
                                partMm,
                                moduleParts
                              )}
                            </text>
                          )}
                        </g>
                      );
                    })}

                    {gridBounds.superMajorYs.map((gy) => {
                      if (Math.abs(gy) < 1e-5) return null;
                      const sy = pan.y + gy * zoom;
                      if (sy < -2 || sy > viewportSize.h + 2) return null;
                      return (
                        <line
                          key={`vr-sup-${gy}`}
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
                    {cursorScreen && (
                      <line
                        x1={0}
                        y1={cursorScreen.y}
                        x2={84}
                        y2={cursorScreen.y}
                        stroke="#0EA5E9"
                        strokeWidth={1.25}
                        strokeOpacity={0.85}
                      />
                    )}
                  </svg>

                  {/* Selected Element Height Readout */}
                  {selectedRulerBounds && (() => {
                    const y1 = pan.y + selectedRulerBounds.minY * zoom;
                    const y2 = pan.y + selectedRulerBounds.maxY * zoom;
                    if (y2 < -10 || y1 > viewportSize.h + 10) return null;
                    const spanMm = Math.max(0, selectedRulerBounds.maxY - selectedRulerBounds.minY);
                    const label = formatRulerModulesAndParts(spanMm, partMm, moduleParts);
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
              </>
            )}

            {/* SVG Drawing Canvas */}
            <div
              onPointerMove={(e) => {
                const pt = clientToSvgCoords(e.clientX, e.clientY);
                if (!pt) return;
                lastCanvasMouseRef.current = { x: pt.screenX, y: pt.screenY };
              }}
              onPointerLeave={() => {
                lastCanvasMouseRef.current = null;
                setCursorScreen(null);
                setCursorWorld(null);
              }}
              className={`relative flex-1 min-w-0 min-h-0 overflow-hidden ${
                isDarkCanvas ? 'bg-neutral-950' : 'bg-slate-50'
              }`}
            >
              <svg
                ref={svgRef}
                onWheel={handleWheel}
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
                onContextMenu={(e) => {
                  if (marqueeState) {
                    e.preventDefault();
                    setMarqueeState(null);
                  }
                }}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerLeave={() => {
                  setCursorScreen(null);
                  setCursorWorld(null);
                }}
                className={`w-full h-full select-none ${
                  isPanning
                    ? 'cursor-grabbing'
                    : marqueeState || canvasTool === 'marquee'
                      ? 'cursor-crosshair'
                      : 'cursor-default'
                }`}
              >
              <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                {/* Nuanced Monochrome Chessboard Pattern (1 part or 1 module) */}
                {showChessboard && chessboardConfig.cellPx >= 2 && (
                  <>
                    <defs>
                      <pattern
                        id="cad-chessboard-pattern"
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
                      fill="url(#cad-chessboard-pattern)"
                      style={{ pointerEvents: 'none' }}
                    />
                  </>
                )}

                {/* Minor Coordinate Grid */}
                {gridPalette.opacity > 0 &&
                  gridBounds.minorXs.map((gx) => {
                    if (Math.abs(gx) < 1e-5) return null;
                    return (
                      <line
                        key={`min-gx-${gx}`}
                        x1={gx}
                        y1={gridBounds.worldTop}
                        x2={gx}
                        y2={gridBounds.worldBottom}
                        stroke={gridPalette.minor}
                        strokeOpacity={gridPalette.opacity}
                        strokeWidth={0.85 / zoom}
                      />
                    );
                  })}
                {gridPalette.opacity > 0 &&
                  gridBounds.minorYs.map((gy) => {
                    if (Math.abs(gy) < 1e-5) return null;
                    return (
                      <line
                        key={`min-gy-${gy}`}
                        x1={gridBounds.worldLeft}
                        y1={gy}
                        x2={gridBounds.worldRight}
                        y2={gy}
                        stroke={gridPalette.minor}
                        strokeOpacity={gridPalette.opacity}
                        strokeWidth={0.85 / zoom}
                      />
                    );
                  })}

                {/* Major Coordinate Grid (дм / м / 12-18 парт / модули) */}
                {gridPalette.opacity > 0 &&
                  gridBounds.majorXs.map((gx) => {
                    if (Math.abs(gx) < 1e-5) return null;
                    return (
                      <line
                        key={`maj-gx-${gx}`}
                        x1={gx}
                        y1={gridBounds.worldTop}
                        x2={gx}
                        y2={gridBounds.worldBottom}
                        stroke={gridPalette.major}
                        strokeOpacity={gridPalette.opacity}
                        strokeWidth={1.15 / zoom}
                      />
                    );
                  })}
                {gridPalette.opacity > 0 &&
                  gridBounds.majorYs.map((gy) => {
                    if (Math.abs(gy) < 1e-5) return null;
                    return (
                      <line
                        key={`maj-gy-${gy}`}
                        x1={gridBounds.worldLeft}
                        y1={gy}
                        x2={gridBounds.worldRight}
                        y2={gy}
                        stroke={gridPalette.major}
                        strokeOpacity={gridPalette.opacity}
                        strokeWidth={1.15 / zoom}
                      />
                    );
                  })}

                {/* Super-Major Structural Landmarks (1 дм / 1 м / 1 модуль) */}
                {gridPalette.opacity > 0 &&
                  gridBounds.superMajorXs.map((gx) => {
                    if (Math.abs(gx) < 1e-5) return null;
                    return (
                      <line
                        key={`sup-gx-${gx}`}
                        x1={gx}
                        y1={gridBounds.worldTop}
                        x2={gx}
                        y2={gridBounds.worldBottom}
                        stroke={gridPalette.superMajor}
                        strokeOpacity={gridPalette.opacity}
                        strokeWidth={1.4 / zoom}
                      />
                    );
                  })}
                {gridPalette.opacity > 0 &&
                  gridBounds.superMajorYs.map((gy) => {
                    if (Math.abs(gy) < 1e-5) return null;
                    return (
                      <line
                        key={`sup-gy-${gy}`}
                        x1={gridBounds.worldLeft}
                        y1={gy}
                        x2={gridBounds.worldRight}
                        y2={gy}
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
                      >
                        {formatGridAxisLabel(
                          gx,
                          gridConfig.majorStepMm,
                          gridUnit,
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
                      >
                        {formatGridAxisLabel(
                          -gy,
                          gridConfig.majorStepMm,
                          gridUnit,
                          partMm,
                          moduleParts
                        )}
                      </text>
                    ))}

                {/* Closed contour helper lines */}
                {closeContour && compiled.closedSegmentsSvgPath && (
                  <path
                    d={compiled.closedSegmentsSvgPath}
                    fill="none"
                    stroke={isDarkCanvas ? '#737373' : '#94A3B8'}
                    strokeWidth={1.5 / zoom}
                    strokeDasharray={`${5 / zoom} ${3 / zoom}`}
                  />
                )}

                {/* Colored Tag Surfaces (bounded on left by X = 0, on right by tagged elements) */}
                {[...tagSurfaceRegions]
                  .sort((a, b) => {
                    const aActive =
                      resolvedCanvasTag === a.tag || resolvedTagFilter === a.tag
                        ? 1
                        : 0;
                    const bActive =
                      resolvedCanvasTag === b.tag || resolvedTagFilter === b.tag
                        ? 1
                        : 0;
                    return aActive - bActive;
                  })
                  .map((region) => {
                    const isActive =
                      resolvedCanvasTag === region.tag ||
                      resolvedTagFilter === region.tag;
                    const isHovered = hoveredSurfaceTag === region.tag;
                    const fillOpacity = isActive
                      ? isDarkCanvas
                        ? 0.5
                        : 0.44
                      : isHovered
                        ? isDarkCanvas
                          ? 0.3
                          : 0.28
                        : isDarkCanvas
                          ? 0.16
                          : 0.14;
                    const strokeOpacity = isActive
                      ? 0.95
                      : isHovered
                        ? 0.65
                        : 0.3;
                    return (
                      <path
                        key={region.id}
                        d={region.svgPath}
                        fill={region.color}
                        fillOpacity={fillOpacity}
                        fillRule="evenodd"
                        stroke={region.color}
                        strokeWidth={(isActive ? 1.8 : isHovered ? 1.2 : 0.75) / zoom}
                        strokeOpacity={strokeOpacity}
                        style={{
                          pointerEvents:
                            marqueeState || canvasTool === 'marquee'
                              ? 'none'
                              : undefined,
                        }}
                        className="cursor-pointer transition-[fill-opacity,stroke-opacity] duration-100"
                        onMouseEnter={() => setHoveredSurfaceTag(region.tag)}
                        onMouseLeave={() =>
                          setHoveredSurfaceTag((curr) =>
                            curr === region.tag ? null : curr
                          )
                        }
                        onPointerDown={(e) => {
                          if (
                            e.button === 0 &&
                            !marqueeState &&
                            canvasTool === 'cursor'
                          ) {
                            didPanDragRef.current = false;
                            e.stopPropagation();
                          }
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (
                            didPanDragRef.current ||
                            marqueeState ||
                            canvasTool === 'marquee'
                          ) {
                            return;
                          }
                          const pt = clientToSvgCoords(e.clientX, e.clientY);
                          if (!pt) {
                            setTagPickerMenu(null);
                            const nextTag =
                              resolvedCanvasTag === region.tag ? null : region.tag;
                            setActiveCanvasTag(nextTag);
                            if (nextTag !== null) {
                              setSelectedId(null);
                              setSelectionAnchorId(null);
                              setSelectedGroupIds([]);
                              setSelectionMode('simple');
                              setIsAnchorSelected(false);
                            }
                            return;
                          }
                          const rawHits = findTagSurfacesAtPoint(
                            tagSurfaceRegions,
                            { x: pt.svgX, y: pt.svgY }
                          );
                          const hits = rawHits.some((h) => h.tag === region.tag)
                            ? rawHits
                            : [region, ...rawHits];
                          if (hits.length >= 2) {
                            const menuW = 248;
                            const estimatedH = Math.min(272, 40 + hits.length * 42);
                            const left = Math.max(
                              8,
                              Math.min(
                                pt.screenX + 10,
                                Math.max(8, viewportSize.w - menuW - 8)
                              )
                            );
                            const top = Math.max(
                              8,
                              Math.min(
                                pt.screenY + 10,
                                Math.max(8, viewportSize.h - estimatedH - 8)
                              )
                            );
                            setTagPickerMenu({ left, top, regions: hits });
                            return;
                          }
                          setTagPickerMenu(null);
                          const nextTag =
                            resolvedCanvasTag === region.tag ? null : region.tag;
                          setActiveCanvasTag(nextTag);
                          if (nextTag !== null) {
                            setSelectedId(null);
                            setSelectionAnchorId(null);
                            setSelectedGroupIds([]);
                            setSelectionMode('simple');
                            setIsAnchorSelected(false);
                          }
                        }}
                      />
                    );
                  })}

                {/* Profile Segments per Leaf Element (highlights parent group too) */}
                {(() => {
                  const leaves = flattenCompiledLeaves(compiled.items);
                  return (
                    <>
                      {leaves.map(({ leaf, ancestorIds }) => {
                        const isHighlighted =
                          hoveredId === leaf.instanceId ||
                          selectedId === leaf.instanceId ||
                          selectedGroupIds.includes(leaf.instanceId) ||
                          ancestorIds.some(
                            (gid) =>
                              gid === hoveredId ||
                              gid === selectedId ||
                              selectedGroupIds.includes(gid)
                          );
                        const isTagHighlighted = Boolean(
                          resolvedTagFilter &&
                            [leaf.instanceId, ...ancestorIds].some((id) => {
                              const found = findElementById(elements, id);
                              return (
                                found &&
                                sanitizeTag(found.tag) === resolvedTagFilter
                              );
                            })
                        );
                        return (
                          <path
                            key={leaf.instanceId}
                            d={leaf.svgPath}
                            fill="none"
                            stroke={
                              isHighlighted
                                ? '#F59E0B'
                                : isTagHighlighted
                                  ? '#0EA5E9'
                                  : isDarkCanvas
                                    ? '#F5F5F5'
                                    : '#0F172A'
                            }
                            strokeWidth={
                              (isHighlighted ? 3.5 : isTagHighlighted ? 3 : 2) /
                              zoom
                            }
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            style={{
                              pointerEvents:
                                marqueeState || canvasTool === 'marquee'
                                  ? 'none'
                                  : undefined,
                            }}
                            className="cursor-pointer"
                            onMouseEnter={() => setHoveredId(leaf.instanceId)}
                            onMouseLeave={() => setHoveredId(null)}
                            onPointerDown={(e) => {
                              if (
                                e.button === 0 &&
                                !marqueeState &&
                                canvasTool === 'cursor'
                              ) {
                                e.stopPropagation();
                              }
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (marqueeState || canvasTool === 'marquee') {
                                return;
                              }
                              handleElementClick(leaf.instanceId, {
                                ctrlOrMeta: e.ctrlKey || e.metaKey,
                                shiftKey: e.shiftKey,
                                fromCanvas: true,
                              });
                            }}
                          />
                        );
                      })}

                      {/* Start/End Markers for Selected Element(s) Only */}
                      {collectSelectedEndpointMarkers(
                        leaves,
                        selectedId,
                        selectedGroupIds
                      ).map((marker) => {
                        const fillColor = marker.isBoundary
                          ? '#EF4444'
                          : marker.kind === 'end' && marker.isHorizontalStep
                            ? '#F59E0B'
                            : '#22C55E';
                        const radius = (marker.isBoundary ? 4.2 : 3.4) / zoom;
                        const label =
                          marker.kind === 'start' && marker.isBoundary
                            ? `Старт (${formatNum(marker.x / partMm)}, ${formatNum(marker.y / partMm)}) п.`
                            : marker.kind === 'start'
                              ? `Начало узла ${marker.leafIndex + 1}: (${formatNum(marker.x / partMm)}, ${formatNum(marker.y / partMm)}) п. · ${formatNum(marker.x)} мм`
                              : `Узел ${marker.leafIndex + 1}: (${formatNum(marker.x / partMm)}, ${formatNum(marker.y / partMm)}) п. · ${formatNum(marker.x)} мм`;
                        return (
                          <circle
                            key={`node-${marker.key}`}
                            cx={marker.x}
                            cy={-marker.y}
                            r={radius}
                            fill={fillColor}
                            stroke={isDarkCanvas ? '#0A0A0A' : '#F8FAFC'}
                            strokeWidth={(marker.isBoundary ? 1.5 : 1.2) / zoom}
                            style={{
                              pointerEvents:
                                marqueeState || canvasTool === 'marquee'
                                  ? 'none'
                                  : undefined,
                            }}
                            onMouseEnter={() =>
                              setHoveredJunction({
                                x: marker.x,
                                y: marker.y,
                                label,
                              })
                            }
                            onMouseLeave={() => setHoveredJunction(null)}
                          />
                        );
                      })}

                      {/* Special Anchor Point Marker ("Точка привязки" — relative Y = 0, X = X0) */}
                      {leaves.length > 0 && (() => {
                        const ax = compiled.anchorPoint.x;
                        const aySvg = -compiled.anchorPoint.y;
                        const crossArm = (isAnchorSelected ? 12 : 9) / zoom;
                        const diamondHalf = (isAnchorSelected ? 6.5 : 5.2) / zoom;
                        return (
                          <g
                            style={{
                              pointerEvents:
                                marqueeState || canvasTool === 'marquee'
                                  ? 'none'
                                  : undefined,
                            }}
                            className="cursor-pointer"
                            onPointerDown={(e) => {
                              if (
                                e.button === 0 &&
                                !marqueeState &&
                                canvasTool === 'cursor'
                              ) {
                                e.stopPropagation();
                              }
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (marqueeState || canvasTool === 'marquee') {
                                return;
                              }
                              selectAnchorPoint();
                            }}
                            onMouseEnter={() =>
                              setHoveredJunction({
                                x: compiled.anchorPoint.x,
                                y: compiled.anchorPoint.y,
                                label: `Точка привязки (отн. 0): X = ${formatModulesAndParts(
                                  compiled.anchorPoint.x / partMm,
                                  moduleParts
                                )} (${formatNum(compiled.anchorPoint.x)} мм), Y = 0 · клик — выделить, ↑/↓ — переместить`,
                              })
                            }
                            onMouseLeave={() => setHoveredJunction(null)}
                          >
                            {isAnchorSelected && (
                              <circle
                                cx={ax}
                                cy={aySvg}
                                r={11 / zoom}
                                fill="rgba(6, 182, 212, 0.2)"
                                stroke="#06B6D4"
                                strokeWidth={1.5 / zoom}
                              />
                            )}
                            <line
                              x1={ax - crossArm}
                              y1={aySvg}
                              x2={ax + crossArm}
                              y2={aySvg}
                              stroke={isAnchorSelected ? '#22D3EE' : '#06B6D4'}
                              strokeWidth={(isAnchorSelected ? 1.8 : 1.3) / zoom}
                            />
                            <line
                              x1={ax}
                              y1={aySvg - crossArm}
                              x2={ax}
                              y2={aySvg + crossArm}
                              stroke={isAnchorSelected ? '#22D3EE' : '#06B6D4'}
                              strokeWidth={(isAnchorSelected ? 1.8 : 1.3) / zoom}
                            />
                            <polygon
                              points={`${ax},${aySvg - diamondHalf} ${ax + diamondHalf},${aySvg} ${ax},${aySvg + diamondHalf} ${ax - diamondHalf},${aySvg}`}
                              fill={isAnchorSelected ? '#22D3EE' : '#06B6D4'}
                              stroke={isDarkCanvas ? '#0A0A0A' : '#FFFFFF'}
                              strokeWidth={1.4 / zoom}
                            />
                            <circle
                              cx={ax}
                              cy={aySvg}
                              r={12 / zoom}
                              fill="transparent"
                            />
                          </g>
                        );
                      })()}

                      {/* Auxiliary Construction Geometry for Single Selected Curve */}
                      {selectedConstructionGeometry && (
                        <g style={{ pointerEvents: 'none' }}>
                          {selectedConstructionGeometry.auxCircles.map((c, idx) => (
                            <circle
                              key={`cad-aux-c-${idx}`}
                              cx={c.center.x}
                              cy={-c.center.y}
                              r={c.radius}
                              fill="none"
                              stroke={isDarkCanvas ? '#38BDF8' : '#0284C7'}
                              strokeOpacity={isDarkCanvas ? 0.32 : 0.38}
                              strokeDasharray={`${3 / zoom} ${4 / zoom}`}
                              strokeWidth={1 / zoom}
                            />
                          ))}
                          {selectedConstructionGeometry.auxLines.map((l, idx) => (
                            <line
                              key={`cad-aux-l-${idx}`}
                              x1={l.from.x}
                              y1={-l.from.y}
                              x2={l.to.x}
                              y2={-l.to.y}
                              stroke={
                                l.kind === 'radius'
                                  ? isDarkCanvas
                                    ? '#38BDF8'
                                    : '#0284C7'
                                  : l.kind === 'tangent'
                                    ? isDarkCanvas
                                      ? '#A78BFA'
                                      : '#7C3AED'
                                    : isDarkCanvas
                                      ? '#94A3B8'
                                      : '#64748B'
                              }
                              strokeOpacity={isDarkCanvas ? 0.72 : 0.78}
                              strokeDasharray={`${3 / zoom} ${3 / zoom}`}
                              strokeWidth={1.15 / zoom}
                            />
                          ))}
                          {selectedConstructionGeometry.auxPoints.map((pt, idx) => (
                            <g key={`cad-aux-p-${idx}`}>
                              <circle
                                cx={pt.point.x}
                                cy={-pt.point.y}
                                r={(pt.kind === 'center' ? 4 : 3) / zoom}
                                fill={pt.kind === 'center' ? '#38BDF8' : '#10B981'}
                                stroke={isDarkCanvas ? '#0A0A0A' : '#FFFFFF'}
                                strokeWidth={1 / zoom}
                              />
                              <text
                                x={pt.point.x + (6 * Math.max(1, textScale)) / zoom}
                                y={-pt.point.y - (5 * Math.max(1, textScale)) / zoom}
                                fill={
                                  pt.kind === 'center'
                                    ? isDarkCanvas
                                      ? '#7DD3FC'
                                      : '#0284C7'
                                    : isDarkCanvas
                                      ? '#6EE7B7'
                                      : '#059669'
                                }
                                fontSize={scaleCanvasFontPx(11, canvasFontScale) / zoom}
                                fontFamily="var(--font-mono), monospace"
                              >
                                {pt.label}
                              </text>
                            </g>
                          ))}
                        </g>
                      )}

                      {/* Shared HUD & Loupe Obstacles + Active Tag Surface Label + Dimension Lines */}
                      {(() => {
                        const allObstacles: HudRect[] = loupeState
                          ? [
                              ...hudObstacles,
                              {
                                left: Math.min(
                                  Math.max(
                                    LOUPE_PADDING_PX,
                                    viewportSize.w - LOUPE_SIZE_PX - LOUPE_PADDING_PX
                                  ),
                                  Math.max(LOUPE_PADDING_PX, loupeState.boxLeft)
                                ),
                                top: Math.min(
                                  Math.max(
                                    LOUPE_PADDING_PX,
                                    viewportSize.h - LOUPE_SIZE_PX - LOUPE_PADDING_PX
                                  ),
                                  Math.max(LOUPE_PADDING_PX, loupeState.boxTop)
                                ),
                                right:
                                  Math.min(
                                    Math.max(
                                      LOUPE_PADDING_PX,
                                      viewportSize.w - LOUPE_SIZE_PX - LOUPE_PADDING_PX
                                    ),
                                    Math.max(LOUPE_PADDING_PX, loupeState.boxLeft)
                                  ) + LOUPE_SIZE_PX,
                                bottom:
                                  Math.min(
                                    Math.max(
                                      LOUPE_PADDING_PX,
                                      viewportSize.h - LOUPE_SIZE_PX - LOUPE_PADDING_PX
                                    ),
                                    Math.max(LOUPE_PADDING_PX, loupeState.boxTop)
                                  ) + LOUPE_SIZE_PX,
                              },
                            ]
                          : hudObstacles;

                        const activeRegions = activeStatusTag
                          ? tagSurfaceRegions.filter(
                              (r) =>
                                resolvedCanvasTag === r.tag ||
                                resolvedTagFilter === r.tag
                            )
                          : [];

                        const dimStroke = isDarkCanvas ? '#38BDF8' : '#0369A1';

                        return (
                          <>
                            {activeRegions.length > 0 && (
                              <g className="pointer-events-none">
                                {activeRegions.map((region) => {
                                  const tagLabelWidthPx =
                                    region.tag.length * (6.2 * textScale) +
                                    10 * textScale;
                                  const tagLabelHeightPx = Math.round(
                                    16 * textScale
                                  );
                                  const layout = computeTagSurfaceLabelLayout({
                                    region,
                                    labelWidthPx: tagLabelWidthPx,
                                    labelHeightPx: tagLabelHeightPx,
                                    pan,
                                    zoom,
                                    viewportSize,
                                    obstacles: allObstacles,
                                  });
                                  if (!layout) return null;
                                  return (
                                    <text
                                      key={`active-tag-label-${region.id}`}
                                      x={layout.labelX}
                                      y={layout.labelCenterY}
                                      textAnchor={layout.textAnchor}
                                      dominantBaseline="central"
                                      fill={isDarkCanvas ? '#F8FAFC' : '#0F172A'}
                                      stroke={
                                        isDarkCanvas
                                          ? 'rgba(10, 10, 10, 0.86)'
                                          : 'rgba(248, 250, 252, 0.90)'
                                      }
                                      strokeWidth={2.8 / zoom}
                                      strokeLinejoin="round"
                                      paintOrder="stroke"
                                      fontSize={
                                        scaleCanvasFontPx(10, canvasFontScale) /
                                        zoom
                                      }
                                      fontWeight={600}
                                      fontFamily="monospace"
                                    >
                                      {region.tag}
                                    </text>
                                  );
                                })}
                              </g>
                            )}

                            {/* Distance-to-Axis Dimension Lines for Single Selected Element */}
                            {singleSelectedDimensionLines && (
                              <g className="pointer-events-none">
                                {singleSelectedDimensionLines.map((dim) => {
                              const spanPx = Math.abs(dim.pointX) * zoom;
                              const dir = dim.pointX >= 0 ? 1 : -1;
                              const arrowLen = Math.min(
                                16 / zoom,
                                Math.abs(dim.pointX) * 0.35
                              );
                              const arrowHalf = arrowLen * 0.36;
                              const modPartsLabel = formatModulesAndParts(
                                dim.distanceParts,
                                moduleParts
                              );
                              const mmLabel = `${formatNum(dim.distanceMm)} мм`;
                              const fullLabel = `${modPartsLabel} · ${mmLabel}`;

                              const labelTextWidthPx =
                                fullLabel.length * (6.2 * textScale) +
                                8 * textScale;
                              const labelHeightPx = Math.round(16 * textScale);
                              const labelLayout = computeDimensionLabelLayout({
                                dim,
                                labelWidthPx: labelTextWidthPx,
                                labelHeightPx,
                                pan,
                                zoom,
                                viewportSize,
                                obstacles: allObstacles,
                              });

                              return (
                                <g key={`endpoint-dim-${dim.id}`}>
                                  {dim.needsExtensionLine && (
                                    <line
                                      x1={dim.pointX}
                                      y1={dim.pointSvgY}
                                      x2={dim.pointX}
                                      y2={
                                        dim.dimSvgY +
                                        (dim.placement === 'above'
                                          ? -6 / zoom
                                          : 6 / zoom)
                                      }
                                      stroke={dimStroke}
                                      strokeOpacity={0.65}
                                      strokeWidth={1.1 / zoom}
                                      strokeDasharray={`${3.5 / zoom} ${2.5 / zoom}`}
                                    />
                                  )}

                                  {spanPx >= 1.5 ? (
                                    <>
                                      <line
                                        x1={0}
                                        y1={dim.dimSvgY}
                                        x2={dim.pointX}
                                        y2={dim.dimSvgY}
                                        stroke={dimStroke}
                                        strokeWidth={1.2 / zoom}
                                      />
                                      <polygon
                                        points={`0,${dim.dimSvgY} ${dir * arrowLen},${dim.dimSvgY - arrowHalf} ${dir * arrowLen},${dim.dimSvgY + arrowHalf}`}
                                        fill={dimStroke}
                                      />
                                      <polygon
                                        points={`${dim.pointX},${dim.dimSvgY} ${dim.pointX - dir * arrowLen},${dim.dimSvgY - arrowHalf} ${dim.pointX - dir * arrowLen},${dim.dimSvgY + arrowHalf}`}
                                        fill={dimStroke}
                                      />
                                    </>
                                  ) : (
                                    <circle
                                      cx={dim.pointX}
                                      cy={dim.dimSvgY}
                                      r={4 / zoom}
                                      fill={dimStroke}
                                    />
                                  )}

                                  <text
                                    x={labelLayout.labelX}
                                    y={labelLayout.labelCenterY}
                                    textAnchor={labelLayout.textAnchor}
                                    dominantBaseline="central"
                                    fill={dimStroke}
                                    fontSize={scaleCanvasFontPx(10, canvasFontScale) / zoom}
                                    fontWeight={600}
                                    fontFamily="monospace"
                                  >
                                    {fullLabel}
                                  </text>
                                </g>
                                );
                              })}
                            </g>
                            )}
                          </>
                        );
                      })()}
                    </>
                  );
                })()}
                {/* Marching-ants Marquee Selection Box ("Бегущая рамка") */}
                {marqueeState && (() => {
                  const rect = normalizeMarqueeRect(
                    marqueeState.anchorSvg,
                    marqueeState.currentSvg
                  );
                  const marqueeMode = resolveMarqueeSelectionMode(
                    marqueeState.anchorSvg,
                    marqueeState.currentSvg
                  );
                  const isCrossing = marqueeMode === 'crossing';
                  const w = rect.maxX - rect.minX;
                  const h = rect.maxY - rect.minY;
                  const previewCount =
                    w * zoom >= 4 || h * zoom >= 4
                      ? selectElementsInMarquee({
                          compiledItems: compiled.items,
                          elements,
                          rectSvg: rect,
                          mode: marqueeMode,
                          toleranceMm: isCrossing
                            ? Math.min(0.02, 0.5 / Math.max(zoom, 0.01))
                            : Math.min(0.05, 1 / Math.max(zoom, 0.01)),
                        }).length
                      : 0;
                  const dash = 6 / zoom;
                  const gap = 4 / zoom;
                  const strokeColor = isCrossing
                    ? isDarkCanvas
                      ? '#34D399'
                      : '#059669'
                    : isDarkCanvas
                      ? '#38BDF8'
                      : '#0284C7';
                  const fillColor = isCrossing
                    ? isDarkCanvas
                      ? 'rgba(52, 211, 153, 0.12)'
                      : 'rgba(5, 150, 105, 0.10)'
                    : isDarkCanvas
                      ? 'rgba(56, 189, 248, 0.12)'
                      : 'rgba(2, 132, 199, 0.10)';
                  const labelTextColor = isCrossing
                    ? isDarkCanvas
                      ? '#6EE7B7'
                      : '#047857'
                    : isDarkCanvas
                      ? '#7DD3FC'
                      : '#0369A1';
                  const badgeLabel = `${isCrossing ? 'частично' : 'целиком'} · ${previewCount} эл.`;
                  const badgeWidthPx =
                    badgeLabel.length * (6.8 * textScale) + 16 * textScale;
                  const badgeHeightPx = 20 * textScale;
                  return (
                    <g style={{ pointerEvents: 'none' }}>
                      <rect
                        x={rect.minX}
                        y={rect.minY}
                        width={w}
                        height={h}
                        fill={fillColor}
                        stroke={
                          isDarkCanvas
                            ? 'rgba(15, 23, 42, 0.65)'
                            : 'rgba(255, 255, 255, 0.85)'
                        }
                        strokeWidth={1.6 / zoom}
                      />
                      <rect
                        x={rect.minX}
                        y={rect.minY}
                        width={w}
                        height={h}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth={1.5 / zoom}
                        strokeDasharray={`${dash} ${gap}`}
                      >
                        <animate
                          attributeName="stroke-dashoffset"
                          from="0"
                          to={String(-(dash + gap))}
                          dur="0.45s"
                          repeatCount="indefinite"
                        />
                      </rect>
                      <circle
                        cx={marqueeState.anchorSvg.x}
                        cy={marqueeState.anchorSvg.y}
                        r={3.5 / zoom}
                        fill={strokeColor}
                        stroke={isDarkCanvas ? '#0A0A0A' : '#FFFFFF'}
                        strokeWidth={1 / zoom}
                      />
                      {(w * zoom >= 16 || h * zoom >= 16) && (
                        <g>
                          <rect
                            x={marqueeState.currentSvg.x + 8 / zoom}
                            y={marqueeState.currentSvg.y + 8 / zoom}
                            width={badgeWidthPx / zoom}
                            height={badgeHeightPx / zoom}
                            rx={(4 * textScale) / zoom}
                            fill={
                              isDarkCanvas
                                ? 'rgba(10,10,10,0.92)'
                                : 'rgba(255,255,255,0.96)'
                            }
                            stroke={strokeColor}
                            strokeWidth={1 / zoom}
                          />
                          <text
                            x={
                              marqueeState.currentSvg.x +
                              (8 + badgeWidthPx / 2) / zoom
                            }
                            y={
                              marqueeState.currentSvg.y +
                              (8 + badgeHeightPx * 0.675) / zoom
                            }
                            textAnchor="middle"
                            fill={labelTextColor}
                            fontSize={scaleCanvasFontPx(11, canvasFontScale) / zoom}
                            fontFamily="monospace"
                            fontWeight={600}
                          >
                            {badgeLabel}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })()}
              </g>
            </svg>

            {/* Interactive Magnifier Loupe ("L" / "Д") */}
            {loupeState && (() => {
              const maxLeft = Math.max(
                LOUPE_PADDING_PX,
                viewportSize.w - LOUPE_SIZE_PX - LOUPE_PADDING_PX
              );
              const maxTop = Math.max(
                LOUPE_PADDING_PX,
                viewportSize.h - LOUPE_SIZE_PX - LOUPE_PADDING_PX
              );
              const safeLeft = Math.min(
                maxLeft,
                Math.max(LOUPE_PADDING_PX, loupeState.boxLeft)
              );
              const safeTop = Math.min(
                maxTop,
                Math.max(LOUPE_PADDING_PX, loupeState.boxTop)
              );
              const tf = computeLoupeTransform({ loupe: loupeState, zoom });
              const loupeGridConfig = computeGridConfig({
                zoom: tf.loupeZoom,
                partMm,
                moduleParts,
                gridUnit,
                gridStepMode,
                manualStep: gridCustomStep,
              });
              const loupeChessboardConfig = computeChessboardConfig({
                zoom: tf.loupeZoom,
                partMm,
                moduleParts,
              });
              const minorXs = sampleLoupeGridLines(
                loupeGridConfig.minorStepMm,
                tf.worldLeft,
                tf.worldRight,
                60
              );
              const minorYs = sampleLoupeGridLines(
                loupeGridConfig.minorStepMm,
                tf.worldTop,
                tf.worldBottom,
                60
              );
              const majorXs = sampleLoupeGridLines(
                loupeGridConfig.majorStepMm,
                tf.worldLeft,
                tf.worldRight,
                30
              );
              const majorYs = sampleLoupeGridLines(
                loupeGridConfig.majorStepMm,
                tf.worldTop,
                tf.worldBottom,
                30
              );
              const superMajorXs = loupeGridConfig.superMajorStepMm
                ? sampleLoupeGridLines(
                    loupeGridConfig.superMajorStepMm,
                    tf.worldLeft,
                    tf.worldRight,
                    20
                  )
                : [];
              const superMajorYs = loupeGridConfig.superMajorStepMm
                ? sampleLoupeGridLines(
                    loupeGridConfig.superMajorStepMm,
                    tf.worldTop,
                    tf.worldBottom,
                    20
                  )
                : [];
              const leaves = flattenCompiledLeaves(compiled.items);
              const hoveredEl = hoveredId
                ? findElementById(elements, hoveredId)
                : null;
              const hoveredElLabel = hoveredEl
                ? dataset[hoveredEl.name]?.label ||
                  BASE_PRIMITIVES.find((p) => p.name === hoveredEl.name)
                    ?.label ||
                  hoveredEl.name
                : null;

              return (
                <div
                  style={{
                    left: `${safeLeft}px`,
                    top: `${safeTop}px`,
                    width: `${LOUPE_SIZE_PX}px`,
                    height: `${LOUPE_SIZE_PX}px`,
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  onWheel={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setLoupeState((prev) =>
                      prev
                        ? {
                            ...prev,
                            scaleMultiplier: stepLoupeScaleMultiplier(
                              prev.scaleMultiplier,
                              e.deltaY
                            ),
                          }
                        : prev
                    );
                  }}
                  className={`absolute z-30 rounded-lg overflow-hidden border-2 shadow-2xl ${
                    isDarkCanvas
                      ? 'bg-neutral-950 border-amber-400/90 shadow-black/70'
                      : 'bg-white border-amber-500 shadow-slate-900/20'
                  }`}
                >
                  <svg
                    width={LOUPE_SIZE_PX}
                    height={LOUPE_SIZE_PX}
                    className="block w-full h-full select-none cursor-crosshair"
                  >
                    <g
                      transform={`translate(${tf.translateX}, ${tf.translateY}) scale(${tf.loupeZoom})`}
                    >
                      {showChessboard && loupeChessboardConfig.cellPx >= 2 && (
                        <>
                          <defs>
                            <pattern
                              id="cad-loupe-chessboard-pattern"
                              patternUnits="userSpaceOnUse"
                              x={0}
                              y={0}
                              width={loupeChessboardConfig.cellMm * 2}
                              height={loupeChessboardConfig.cellMm * 2}
                            >
                              <rect
                                x={0}
                                y={0}
                                width={loupeChessboardConfig.cellMm}
                                height={loupeChessboardConfig.cellMm}
                                fill={isDarkCanvas ? '#FFFFFF' : '#000000'}
                                fillOpacity={isDarkCanvas ? 0.045 : 0.04}
                              />
                              <rect
                                x={loupeChessboardConfig.cellMm}
                                y={loupeChessboardConfig.cellMm}
                                width={loupeChessboardConfig.cellMm}
                                height={loupeChessboardConfig.cellMm}
                                fill={isDarkCanvas ? '#FFFFFF' : '#000000'}
                                fillOpacity={isDarkCanvas ? 0.045 : 0.04}
                              />
                            </pattern>
                          </defs>
                          <rect
                            x={tf.worldLeft}
                            y={tf.worldTop}
                            width={Math.max(1, tf.worldRight - tf.worldLeft)}
                            height={Math.max(1, tf.worldBottom - tf.worldTop)}
                            fill="url(#cad-loupe-chessboard-pattern)"
                            style={{ pointerEvents: 'none' }}
                          />
                        </>
                      )}

                      {gridPalette.opacity > 0 &&
                        minorXs.map((gx) =>
                          Math.abs(gx) < 1e-5 ? null : (
                            <line
                              key={`l-min-x-${gx}`}
                              x1={gx}
                              y1={tf.worldTop}
                              x2={gx}
                              y2={tf.worldBottom}
                              stroke={gridPalette.minor}
                              strokeOpacity={gridPalette.opacity}
                              strokeWidth={0.8 / tf.loupeZoom}
                            />
                          )
                        )}
                      {gridPalette.opacity > 0 &&
                        minorYs.map((gy) =>
                          Math.abs(gy) < 1e-5 ? null : (
                            <line
                              key={`l-min-y-${gy}`}
                              x1={tf.worldLeft}
                              y1={gy}
                              x2={tf.worldRight}
                              y2={gy}
                              stroke={gridPalette.minor}
                              strokeOpacity={gridPalette.opacity}
                              strokeWidth={0.8 / tf.loupeZoom}
                            />
                          )
                        )}
                      {gridPalette.opacity > 0 &&
                        majorXs.map((gx) =>
                          Math.abs(gx) < 1e-5 ? null : (
                            <line
                              key={`l-maj-x-${gx}`}
                              x1={gx}
                              y1={tf.worldTop}
                              x2={gx}
                              y2={tf.worldBottom}
                              stroke={gridPalette.major}
                              strokeOpacity={gridPalette.opacity}
                              strokeWidth={1.1 / tf.loupeZoom}
                            />
                          )
                        )}
                      {gridPalette.opacity > 0 &&
                        majorYs.map((gy) =>
                          Math.abs(gy) < 1e-5 ? null : (
                            <line
                              key={`l-maj-y-${gy}`}
                              x1={tf.worldLeft}
                              y1={gy}
                              x2={tf.worldRight}
                              y2={gy}
                              stroke={gridPalette.major}
                              strokeOpacity={gridPalette.opacity}
                              strokeWidth={1.1 / tf.loupeZoom}
                            />
                          )
                        )}
                      {gridPalette.opacity > 0 &&
                        superMajorXs.map((gx) =>
                          Math.abs(gx) < 1e-5 ? null : (
                            <line
                              key={`l-sup-x-${gx}`}
                              x1={gx}
                              y1={tf.worldTop}
                              x2={gx}
                              y2={tf.worldBottom}
                              stroke={gridPalette.superMajor}
                              strokeOpacity={gridPalette.opacity}
                              strokeWidth={1.35 / tf.loupeZoom}
                            />
                          )
                        )}
                      {gridPalette.opacity > 0 &&
                        superMajorYs.map((gy) =>
                          Math.abs(gy) < 1e-5 ? null : (
                            <line
                              key={`l-sup-y-${gy}`}
                              x1={tf.worldLeft}
                              y1={gy}
                              x2={tf.worldRight}
                              y2={gy}
                              stroke={gridPalette.superMajor}
                              strokeOpacity={gridPalette.opacity}
                              strokeWidth={1.35 / tf.loupeZoom}
                            />
                          )
                        )}

                      {/* Baseline Y = 0 */}
                      <line
                        x1={tf.worldLeft}
                        y1={0}
                        x2={tf.worldRight}
                        y2={0}
                        stroke={gridPalette.baseline}
                        strokeOpacity={Math.max(0.35, gridPalette.opacity)}
                        strokeWidth={1.25 / tf.loupeZoom}
                      />
                      {/* Column Axis X = 0 */}
                      <line
                        x1={0}
                        y1={tf.worldTop}
                        x2={0}
                        y2={tf.worldBottom}
                        stroke={isDarkCanvas ? '#EF4444' : '#DC2626'}
                        strokeWidth={1.4 / tf.loupeZoom}
                        strokeDasharray={`${8 / tf.loupeZoom} ${4 / tf.loupeZoom}`}
                      />

                      {closeContour && compiled.closedSegmentsSvgPath && (
                        <path
                          d={compiled.closedSegmentsSvgPath}
                          fill="none"
                          stroke={isDarkCanvas ? '#737373' : '#94A3B8'}
                          strokeWidth={1.4 / tf.loupeZoom}
                          strokeDasharray={`${5 / tf.loupeZoom} ${3 / tf.loupeZoom}`}
                        />
                      )}

                      {[...tagSurfaceRegions]
                        .sort((a, b) => {
                          const aActive =
                            resolvedCanvasTag === a.tag ||
                            resolvedTagFilter === a.tag
                              ? 1
                              : 0;
                          const bActive =
                            resolvedCanvasTag === b.tag ||
                            resolvedTagFilter === b.tag
                              ? 1
                              : 0;
                          return aActive - bActive;
                        })
                        .map((region) => {
                          const isActive =
                            resolvedCanvasTag === region.tag ||
                            resolvedTagFilter === region.tag;
                          return (
                            <path
                              key={`loupe-${region.id}`}
                              d={region.svgPath}
                              fill={region.color}
                              fillOpacity={
                                isActive
                                  ? isDarkCanvas
                                    ? 0.5
                                    : 0.44
                                  : isDarkCanvas
                                    ? 0.16
                                    : 0.14
                              }
                              fillRule="evenodd"
                              stroke={region.color}
                              strokeWidth={(isActive ? 1.6 : 0.75) / tf.loupeZoom}
                              strokeOpacity={isActive ? 0.95 : 0.3}
                              className="pointer-events-none"
                            />
                          );
                        })}

                      {leaves.map(({ leaf, ancestorIds }) => {
                        const isHighlighted =
                          hoveredId === leaf.instanceId ||
                          selectedId === leaf.instanceId ||
                          selectedGroupIds.includes(leaf.instanceId) ||
                          ancestorIds.some(
                            (gid) =>
                              gid === hoveredId ||
                              gid === selectedId ||
                              selectedGroupIds.includes(gid)
                          );
                        const isTagHighlighted = Boolean(
                          resolvedTagFilter &&
                            [leaf.instanceId, ...ancestorIds].some((id) => {
                              const found = findElementById(elements, id);
                              return (
                                found &&
                                sanitizeTag(found.tag) === resolvedTagFilter
                              );
                            })
                        );
                        return (
                          <g key={`loupe-seg-${leaf.instanceId}`}>
                            <path
                              d={leaf.svgPath}
                              fill="none"
                              stroke={
                                isHighlighted
                                  ? '#F59E0B'
                                  : isTagHighlighted
                                    ? '#0EA5E9'
                                    : isDarkCanvas
                                      ? '#F5F5F5'
                                      : '#0F172A'
                              }
                              strokeWidth={
                                (isHighlighted
                                  ? 3.5
                                  : isTagHighlighted
                                    ? 3
                                    : 2.1) / tf.loupeZoom
                              }
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="pointer-events-none"
                            />
                            <path
                              d={leaf.svgPath}
                              fill="none"
                              stroke="transparent"
                              strokeWidth={14 / tf.loupeZoom}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="cursor-pointer"
                              onMouseEnter={() =>
                                setHoveredId(leaf.instanceId)
                              }
                              onMouseLeave={() => setHoveredId(null)}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleElementClick(leaf.instanceId, {
                                  ctrlOrMeta: e.ctrlKey || e.metaKey,
                                  shiftKey: e.shiftKey,
                                  fromCanvas: true,
                                });
                              }}
                            />
                          </g>
                        );
                      })}

                      {collectSelectedEndpointMarkers(
                        leaves,
                        selectedId,
                        selectedGroupIds
                      ).map((marker) => {
                        const fillColor = marker.isBoundary
                          ? '#EF4444'
                          : marker.kind === 'end' && marker.isHorizontalStep
                            ? '#F59E0B'
                            : '#22C55E';
                        return (
                          <circle
                            key={`loupe-node-${marker.key}`}
                            cx={marker.x}
                            cy={-marker.y}
                            r={(marker.isBoundary ? 3.8 : 3) / tf.loupeZoom}
                            fill={fillColor}
                            stroke={isDarkCanvas ? '#0A0A0A' : '#F8FAFC'}
                            strokeWidth={
                              (marker.isBoundary ? 1.3 : 1.1) / tf.loupeZoom
                            }
                            className="pointer-events-none"
                          />
                        );
                      })}

                      {leaves.length > 0 && (() => {
                        const ax = compiled.anchorPoint.x;
                        const aySvg = -compiled.anchorPoint.y;
                        const crossArm = (isAnchorSelected ? 10 : 8) / tf.loupeZoom;
                        const diamondHalf = (isAnchorSelected ? 5.6 : 4.5) / tf.loupeZoom;
                        return (
                          <g className="pointer-events-none">
                            {isAnchorSelected && (
                              <circle
                                cx={ax}
                                cy={aySvg}
                                r={9.5 / tf.loupeZoom}
                                fill="rgba(6, 182, 212, 0.2)"
                                stroke="#06B6D4"
                                strokeWidth={1.3 / tf.loupeZoom}
                              />
                            )}
                            <line
                              x1={ax - crossArm}
                              y1={aySvg}
                              x2={ax + crossArm}
                              y2={aySvg}
                              stroke="#06B6D4"
                              strokeWidth={1.2 / tf.loupeZoom}
                            />
                            <line
                              x1={ax}
                              y1={aySvg - crossArm}
                              x2={ax}
                              y2={aySvg + crossArm}
                              stroke="#06B6D4"
                              strokeWidth={1.2 / tf.loupeZoom}
                            />
                            <polygon
                              points={`${ax},${aySvg - diamondHalf} ${ax + diamondHalf},${aySvg} ${ax},${aySvg + diamondHalf} ${ax - diamondHalf},${aySvg}`}
                              fill={isAnchorSelected ? '#22D3EE' : '#06B6D4'}
                              stroke={isDarkCanvas ? '#0A0A0A' : '#FFFFFF'}
                              strokeWidth={1.2 / tf.loupeZoom}
                            />
                          </g>
                        );
                      })()}

                      {selectedConstructionGeometry && (
                        <g className="pointer-events-none">
                          {selectedConstructionGeometry.auxCircles.map((c, idx) => (
                            <circle
                              key={`loupe-aux-c-${idx}`}
                              cx={c.center.x}
                              cy={-c.center.y}
                              r={c.radius}
                              fill="none"
                              stroke={isDarkCanvas ? '#38BDF8' : '#0284C7'}
                              strokeOpacity={isDarkCanvas ? 0.32 : 0.38}
                              strokeDasharray={`${3 / tf.loupeZoom} ${4 / tf.loupeZoom}`}
                              strokeWidth={1 / tf.loupeZoom}
                            />
                          ))}
                          {selectedConstructionGeometry.auxLines.map((l, idx) => (
                            <line
                              key={`loupe-aux-l-${idx}`}
                              x1={l.from.x}
                              y1={-l.from.y}
                              x2={l.to.x}
                              y2={-l.to.y}
                              stroke={
                                l.kind === 'radius'
                                  ? isDarkCanvas
                                    ? '#38BDF8'
                                    : '#0284C7'
                                  : l.kind === 'tangent'
                                    ? isDarkCanvas
                                      ? '#A78BFA'
                                      : '#7C3AED'
                                    : isDarkCanvas
                                      ? '#94A3B8'
                                      : '#64748B'
                              }
                              strokeOpacity={isDarkCanvas ? 0.72 : 0.78}
                              strokeDasharray={`${3 / tf.loupeZoom} ${3 / tf.loupeZoom}`}
                              strokeWidth={1.15 / tf.loupeZoom}
                            />
                          ))}
                          {selectedConstructionGeometry.auxPoints.map((pt, idx) => (
                            <g key={`loupe-aux-p-${idx}`}>
                              <circle
                                cx={pt.point.x}
                                cy={-pt.point.y}
                                r={(pt.kind === 'center' ? 4 : 3) / tf.loupeZoom}
                                fill={pt.kind === 'center' ? '#38BDF8' : '#10B981'}
                                stroke={isDarkCanvas ? '#0A0A0A' : '#FFFFFF'}
                                strokeWidth={1 / tf.loupeZoom}
                              />
                              <text
                                x={pt.point.x + (6 * Math.max(1, textScale)) / tf.loupeZoom}
                                y={-pt.point.y - (5 * Math.max(1, textScale)) / tf.loupeZoom}
                                fill={
                                  pt.kind === 'center'
                                    ? isDarkCanvas
                                      ? '#7DD3FC'
                                      : '#0284C7'
                                    : isDarkCanvas
                                      ? '#6EE7B7'
                                      : '#059669'
                                }
                                fontSize={scaleCanvasFontPx(11, canvasFontScale) / tf.loupeZoom}
                                fontFamily="var(--font-mono), monospace"
                              >
                                {pt.label}
                              </text>
                            </g>
                          ))}
                        </g>
                      )}
                    </g>

                    {/* Center target crosshair */}
                    <g className="pointer-events-none opacity-45">
                      <line
                        x1={LOUPE_SIZE_PX / 2 - 8}
                        y1={LOUPE_SIZE_PX / 2}
                        x2={LOUPE_SIZE_PX / 2 - 2}
                        y2={LOUPE_SIZE_PX / 2}
                        stroke="#F59E0B"
                        strokeWidth={1}
                      />
                      <line
                        x1={LOUPE_SIZE_PX / 2 + 2}
                        y1={LOUPE_SIZE_PX / 2}
                        x2={LOUPE_SIZE_PX / 2 + 8}
                        y2={LOUPE_SIZE_PX / 2}
                        stroke="#F59E0B"
                        strokeWidth={1}
                      />
                      <line
                        x1={LOUPE_SIZE_PX / 2}
                        y1={LOUPE_SIZE_PX / 2 - 8}
                        x2={LOUPE_SIZE_PX / 2}
                        y2={LOUPE_SIZE_PX / 2 - 2}
                        stroke="#F59E0B"
                        strokeWidth={1}
                      />
                      <line
                        x1={LOUPE_SIZE_PX / 2}
                        y1={LOUPE_SIZE_PX / 2 + 2}
                        x2={LOUPE_SIZE_PX / 2}
                        y2={LOUPE_SIZE_PX / 2 + 8}
                        stroke="#F59E0B"
                        strokeWidth={1}
                      />
                    </g>
                  </svg>

                  {/* Top control bar */}
                  <div
                    className={`absolute top-1.5 left-1.5 right-1.5 flex items-center justify-between gap-1 px-2 py-1 rounded border text-[10px] font-mono backdrop-blur-xs ${
                      isDarkCanvas
                        ? 'bg-neutral-900/90 border-neutral-700 text-neutral-200'
                        : 'bg-white/90 border-slate-200 text-slate-700 shadow-xs'
                    }`}
                  >
                    <div className="flex items-center gap-1 min-w-0">
                      <Search className="w-3 h-3 text-amber-500 shrink-0" />
                      <span className="font-semibold tabular-nums">
                        ×{loupeState.scaleMultiplier}
                      </span>
                      <span className="opacity-60 truncate">· L/Д</span>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        title="Уменьшить увеличение лупы"
                        onClick={(e) => {
                          e.stopPropagation();
                          setLoupeState((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  scaleMultiplier: stepLoupeScaleMultiplier(
                                    prev.scaleMultiplier,
                                    100
                                  ),
                                }
                              : prev
                          );
                        }}
                        className="p-0.5 rounded hover:bg-amber-500/20 cursor-pointer"
                      >
                        <ZoomOut className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="Увеличить масштаб лупы"
                        onClick={(e) => {
                          e.stopPropagation();
                          setLoupeState((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  scaleMultiplier: stepLoupeScaleMultiplier(
                                    prev.scaleMultiplier,
                                    -100
                                  ),
                                }
                              : prev
                          );
                        }}
                        className="p-0.5 rounded hover:bg-amber-500/20 cursor-pointer"
                      >
                        <ZoomIn className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="Закрыть лупу (L / Д)"
                        onClick={(e) => {
                          e.stopPropagation();
                          setLoupeState(null);
                        }}
                        className="p-0.5 rounded hover:bg-red-500/20 text-slate-400 hover:text-red-500 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* Bottom hovered element pill */}
                  {hoveredElLabel && (
                    <div
                      className={`pointer-events-none absolute bottom-1.5 left-1.5 right-1.5 px-2 py-0.5 rounded border text-[10px] font-medium truncate text-center ${
                        isDarkCanvas
                          ? 'bg-neutral-900/95 border-amber-500/50 text-amber-300'
                          : 'bg-white/95 border-amber-400 text-amber-900 shadow-xs'
                      }`}
                    >
                      {hoveredElLabel}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Axis Legend & Junction Tooltip */}
            <div
              ref={axisLegendRef}
              className="absolute top-3 left-3 flex flex-col gap-1.5 pointer-events-none"
            >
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
              {hoveredJunction && (
                <div
                  style={{
                    fontSize: `${Math.round(scaleCanvasFontPx(11, canvasFontScale))}px`,
                  }}
                  className={`px-2.5 py-1 rounded font-mono tabular-nums border ${
                    isDarkCanvas
                      ? 'bg-neutral-900 text-amber-300 border-neutral-700'
                      : 'bg-white/95 text-amber-800 border-slate-200 shadow-xs'
                  }`}
                >
                  {hoveredJunction.label}
                </div>
              )}
              {marqueeState?.phase === 'awaiting_second_click' && (() => {
                const isCrossing =
                  resolveMarqueeSelectionMode(
                    marqueeState.anchorSvg,
                    marqueeState.currentSvg
                  ) === 'crossing';
                return (
                  <div
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border ${
                      isCrossing
                        ? isDarkCanvas
                          ? 'bg-emerald-950/90 text-emerald-200 border-emerald-700/80'
                          : 'bg-emerald-50/95 text-emerald-900 border-emerald-300 shadow-xs'
                        : isDarkCanvas
                          ? 'bg-sky-950/90 text-sky-200 border-sky-700/80'
                          : 'bg-sky-50/95 text-sky-900 border-sky-300 shadow-xs'
                    }`}
                  >
                    Бегущая рамка (
                    {isCrossing
                      ? 'вверх — частичное попадание'
                      : 'вниз — целиком в рамке'}
                    ): щёлкните второй угол (Esc — отмена)
                  </div>
                );
              })()}
            </div>

            {/* Overlapping Tag Surfaces Picker Menu */}
            {tagPickerMenu && (
              <div
                ref={tagPickerRef}
                role="menu"
                aria-label="Выбор окрашенной поверхности тега"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onWheel={(e) => e.stopPropagation()}
                style={{ left: tagPickerMenu.left, top: tagPickerMenu.top }}
                className={`absolute z-30 w-[248px] rounded-md border shadow-lg overflow-hidden ${
                  isDarkCanvas
                    ? 'bg-neutral-900/95 border-neutral-700 text-neutral-100'
                    : 'bg-white/95 border-slate-200 text-slate-800'
                }`}
              >
                <div
                  className={`px-2.5 py-1.5 border-b flex items-center justify-between text-[10px] font-medium ${
                    isDarkCanvas
                      ? 'border-neutral-800 bg-neutral-950/70 text-neutral-400'
                      : 'border-slate-100 bg-slate-50 text-slate-500'
                  }`}
                >
                  <span>Поверхности под курсором ({tagPickerMenu.regions.length})</span>
                  <button
                    type="button"
                    aria-label="Закрыть список тегов"
                    onClick={() => setTagPickerMenu(null)}
                    className={`p-0.5 rounded cursor-pointer ${
                      isDarkCanvas
                        ? 'hover:bg-neutral-800 text-neutral-400 hover:text-neutral-200'
                        : 'hover:bg-slate-200 text-slate-400 hover:text-slate-700'
                    }`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
                <div className="max-h-60 overflow-y-auto p-1 space-y-0.5">
                  {tagPickerMenu.regions.map((r) => {
                    const isAlreadyActive =
                      resolvedCanvasTag === r.tag || resolvedTagFilter === r.tag;
                    const heightParts = partMm > 0 ? r.heightMm / partMm : 0;
                    return (
                      <button
                        key={`picker-${r.id}`}
                        type="button"
                        role="menuitem"
                        onMouseEnter={() => setHoveredSurfaceTag(r.tag)}
                        onMouseLeave={() =>
                          setHoveredSurfaceTag((curr) =>
                            curr === r.tag ? null : curr
                          )
                        }
                        onClick={() => {
                          setSelectedId(null);
                          setSelectionAnchorId(null);
                          setSelectedGroupIds([]);
                          setSelectionMode('simple');
                          setIsAnchorSelected(false);
                          setActiveCanvasTag(r.tag);
                          setTagPickerMenu(null);
                        }}
                        className={`w-full px-2 py-1.5 rounded text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                          isAlreadyActive
                            ? isDarkCanvas
                              ? 'bg-neutral-800 text-neutral-50'
                              : 'bg-slate-100 text-slate-900'
                            : isDarkCanvas
                              ? 'hover:bg-neutral-800/80 text-neutral-200'
                              : 'hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-3 h-3 rounded-xs shrink-0 border border-black/15 dark:border-white/20"
                            style={{ backgroundColor: r.color }}
                          />
                          <span className="font-medium truncate">{r.tag}</span>
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums text-[10px] text-slate-500 dark:text-neutral-400">
                          <span>{formatNum(heightParts)}п</span>
                          {isAlreadyActive && (
                            <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Top-Right Canvas Tools & Grid Settings ("Курсор" / "Бегущая рамка" + "Настройки") */}
            <div className="absolute top-3 right-3 z-20 flex items-start gap-1.5">
              <div
                ref={canvasToolsRef}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className={`flex items-center p-0.5 rounded-md border ${
                  isDarkCanvas
                    ? 'bg-neutral-900/95 border-neutral-700 text-neutral-200'
                    : 'bg-white/95 border-slate-200 text-slate-700'
                }`}
              >
                <button
                  type="button"
                  title="Режим курсора (выделение элементов, панорамирование — зажать колёсико мыши)"
                  onClick={() => {
                    setCanvasTool('cursor');
                    setMarqueeState(null);
                  }}
                  className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                    canvasTool === 'cursor'
                      ? isDarkCanvas
                        ? 'bg-neutral-700 text-neutral-50'
                        : 'bg-slate-900 text-white'
                      : isDarkCanvas
                        ? 'text-neutral-300 hover:bg-neutral-800'
                        : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <MousePointer className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Курсор</span>
                </button>
                <button
                  type="button"
                  title="Бегущая рамка: диагональ вниз — целиком, диагональ вверх — частично"
                  onClick={() => {
                    setCanvasTool((prev) =>
                      prev === 'marquee' ? 'cursor' : 'marquee'
                    );
                    setMarqueeState(null);
                  }}
                  className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                    canvasTool === 'marquee' || marqueeState !== null
                      ? 'bg-sky-600 text-white'
                      : isDarkCanvas
                        ? 'text-neutral-300 hover:bg-neutral-800'
                        : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <SquareDashedMousePointer className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Рамка</span>
                </button>
              </div>

              <div ref={canvasSettingsRef} className="flex flex-col items-end">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setCanvasSettingsOpen((prev) => !prev);
                }}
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
                  onClick={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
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
                          gridUnit === 'parts'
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
                          gridUnit === 'mm'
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

                  {/* Construction Lines Toggle ("Линии построения") */}
                  <div className="flex items-center justify-between gap-2">
                    <span className={isDarkCanvas ? 'text-neutral-400' : 'text-slate-600'}>
                      Построение кривой
                    </span>
                    <button
                      type="button"
                      aria-pressed={showConstructionLines}
                      onClick={() => setShowConstructionLines((prev) => !prev)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
                        showConstructionLines
                          ? 'bg-sky-500 text-neutral-950 border-sky-500 font-semibold'
                          : isDarkCanvas
                            ? 'bg-neutral-800 text-neutral-300 border-neutral-700 hover:border-neutral-500'
                            : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      Линии построения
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
                      {(gridUnit === 'parts'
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
                        <ParamNumberInput
                          value={gridCustomStep}
                          onCommit={(raw) => {
                            const v = parseNumericInput(raw);
                            if (v !== null && v > 0) {
                              setGridStepMode('manual');
                              setGridCustomStep(v);
                            }
                          }}
                          className="w-14 px-1.5 py-0.5 text-[11px] font-mono tabular-nums bg-transparent focus:outline-none"
                        />
                        <span className={`pr-1.5 text-[10px] ${isDarkCanvas ? 'text-neutral-400' : 'text-slate-400'}`}>
                          {gridUnit === 'mm' ? 'мм' : 'п.'}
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
            </div>

            {/* Bottom-Left Canvas Controls: Last Selected Element Editor (Fullscreen) + Undo / Redo */}
            <div className="absolute bottom-4 left-4 z-20 flex flex-col items-start gap-2 pointer-events-none max-w-[calc(100%-2rem)]">
              {isCanvasFullscreen && fullscreenElementCtx && (
                <div
                  ref={fullscreenCardRef}
                  onClick={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                  onWheel={(e) => e.stopPropagation()}
                  className="pointer-events-auto w-[min(420px,calc(100vw-2rem))] rounded-lg border border-slate-200 dark:border-neutral-700 bg-white/95 dark:bg-neutral-900/95 text-slate-900 dark:text-neutral-100 shadow-xl backdrop-blur-xs overflow-hidden"
                >
                  <div className="px-3 py-1.5 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-neutral-800 bg-slate-50/90 dark:bg-neutral-950/70">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400 shrink-0">
                        {activeSelectionIds.length > 1
                          ? `Выделено: ${activeSelectionIds.length}`
                          : 'Выделенный элемент'}
                      </span>
                      <span className="text-[11px] text-slate-600 dark:text-neutral-300 truncate">
                        {fullscreenElementCtx.el.isGroup
                          ? fullscreenElementCtx.el.label ||
                            fullscreenElementCtx.el.name
                          : dataset[fullscreenElementCtx.el.name]?.label ||
                            BASE_PRIMITIVES.find(
                              (p) => p.name === fullscreenElementCtx.el.name
                            )?.label ||
                            fullscreenElementCtx.el.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setUnitMode(unitMode === 'parts' ? 'mm' : 'parts')
                        }
                        title="Переключить единицы параметров (парты / миллиметры)"
                        className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-slate-700 dark:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-700 transition-colors cursor-pointer"
                      >
                        {unitMode === 'parts' ? 'п.' : 'мм'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setFullscreenCardCollapsed((v) => !v)}
                        title={
                          fullscreenCardCollapsed
                            ? 'Развернуть карточку'
                            : 'Свернуть карточку'
                        }
                        aria-label={
                          fullscreenCardCollapsed
                            ? 'Развернуть карточку'
                            : 'Свернуть карточку'
                        }
                        className="p-1 rounded text-slate-500 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100 hover:bg-slate-200/70 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                      >
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform duration-150 ${
                            fullscreenCardCollapsed ? 'rotate-180' : 'rotate-0'
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {!fullscreenCardCollapsed && (
                    <div className="p-2 max-h-[50vh] overflow-y-auto">
                      {renderElementNode(
                        fullscreenElementCtx.el,
                        fullscreenElementCtx.index,
                        fullscreenElementCtx.parentId,
                        fullscreenElementCtx.siblingsLength,
                        fullscreenElementCtx.compiledItem,
                        0
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Undo / Redo Controls on Drawing Canvas */}
              <div
                ref={undoRedoHudRef}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className={`pointer-events-auto flex items-center gap-1 p-1 rounded-md border ${
                  isDarkCanvas
                    ? 'bg-neutral-900/95 border-neutral-800 text-neutral-200'
                    : 'bg-white/95 border-slate-200 text-slate-700'
                }`}
              >
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={!canUndo}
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
                  disabled={!canRedo}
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
            </div>

            {/* Zoom / Fit Controls */}
            <div
              ref={zoomControlsRef}
              className={`absolute bottom-4 right-4 flex items-center gap-1 p-1 rounded-md border ${
                isDarkCanvas
                  ? 'bg-neutral-900/95 border-neutral-800 text-neutral-200'
                  : 'bg-white/95 border-slate-200 text-slate-700'
              }`}
            >
              <button
                type="button"
                title="Увеличить"
                onClick={() => setZoom((z) => Math.min(60, z * 1.25))}
                className="p-2 hover:bg-slate-500/15 rounded cursor-pointer"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                title="Уменьшить"
                onClick={() => setZoom((z) => Math.max(0.01, z / 1.25))}
                className="p-2 hover:bg-slate-500/15 rounded cursor-pointer"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={fitSelectedOrAllToScreen}
                title={
                  activeSelectionIds.length === 0
                    ? activeTagSurfaceBounds
                      ? 'Вписать выделенную поверхность в экран'
                      : 'Вписать все элементы в экран'
                    : activeSelectionIds.length === 1
                      ? 'Вписать выделенный элемент в экран'
                      : 'Вписать выделенные элементы в экран'
                }
                className="px-2.5 py-1.5 text-xs font-medium hover:bg-slate-500/15 rounded flex items-center gap-1.5 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Вписать в экран</span>
              </button>
              <button
                type="button"
                onClick={toggleCanvasFullscreen}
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
              <Link
                href="/3d"
                title="Открыть текущий профиль в 3D-просмотре"
                className="px-2.5 py-1.5 text-xs font-medium hover:bg-slate-500/15 rounded flex items-center gap-1.5 whitespace-nowrap"
              >
                <Box className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Открыть в 3D</span>
              </Link>
            </div>
            </div>
          </div>

          {/* Drawing Status Bar ("Строка состояния") */}
          <div
            role="status"
            aria-label="Строка состояния чертежа"
            className="shrink-0 px-3 py-1.5 bg-white dark:bg-neutral-900 border-t border-slate-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-[11px]"
          >
            <div className="flex items-center gap-2 min-w-0">
              {activeStatusTag ? (() => {
                const matchingRegions = tagSurfaceRegions.filter(
                  (r) => r.tag === activeStatusTag
                );
                const tagColor =
                  matchingRegions[0]?.color ??
                  tagColorMap.get(activeStatusTag) ??
                  '#0284C7';
                const tagLeafCount = matchingRegions.reduce(
                  (sum, r) => sum + r.leafCount,
                  0
                );
                const tagHeightMm = matchingRegions.reduce(
                  (sum, r) => sum + r.heightMm,
                  0
                );
                const tagHeightParts = partMm > 0 ? tagHeightMm / partMm : 0;
                return (
                  <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-100 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 text-slate-800 dark:text-neutral-100 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: tagColor }}
                    />
                    <span className="text-slate-500 dark:text-neutral-400">
                      Тег:
                    </span>
                    <span className="font-semibold truncate max-w-[220px]">
                      {activeStatusTag}
                    </span>
                    {tagLeafCount > 0 && (
                      <span className="font-mono tabular-nums text-[10px] text-slate-500 dark:text-neutral-400">
                        · {tagLeafCount} эл. · ΔY {formatNum(tagHeightParts)} п. (
                        {formatNum(tagHeightMm)} мм)
                      </span>
                    )}
                    <button
                      type="button"
                      title="Сбросить выделение тега"
                      aria-label="Сбросить выделение тега"
                      onClick={() => {
                        setActiveCanvasTag(null);
                        setSelectionMode('simple');
                        if (activeTagFilter === activeStatusTag) {
                          setActiveTagFilter(null);
                        }
                      }}
                      className="ml-0.5 p-0.5 rounded hover:bg-slate-200 dark:hover:bg-neutral-700 text-slate-400 hover:text-slate-700 dark:hover:text-neutral-200 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })() : (
                <div className="inline-flex items-center gap-1.5 text-slate-500 dark:text-neutral-400">
                  <Tag className="w-3 h-3 text-slate-400 dark:text-neutral-500 shrink-0" />
                  <span>
                    {tagSurfaceRegions.length > 0
                      ? 'Тег не выбран — нажмите на окрашенную поверхность на чертеже'
                      : 'Тег не выбран'}
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 font-mono tabular-nums text-[10px] text-slate-500 dark:text-neutral-400 shrink-0">
              {cursorWorld && (
                <span>
                  Курсор: {formatNum(cursorWorld.x / partMm)}п ({formatNum(cursorWorld.x)}мм),{' '}
                  {formatNum(cursorWorld.y / partMm)}п ({formatNum(cursorWorld.y)}мм)
                </span>
              )}
              <span>Элементов: {countLeafElements(elements)}</span>
              <span>
                ∑ΔY: {formatNum(totalHeightParts)} п. ({formatNum(compiled.totalHeight)} мм)
              </span>
              <span>Масштаб: {Math.round(zoom * 100)}%</span>
            </div>
          </div>
        </main>
      </div>

      {/* Modal: Import JSON / Batch / ZIP */}
      {importModalOpen && (
        <div
          onClick={closeImportModal}
          className="fixed inset-0 z-50 bg-neutral-950/80 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-lg w-full max-w-xl p-5 space-y-4 shadow-lg max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-neutral-50">
                Импорт узлов в библиотеку parts.json
              </h3>
              <button
                type="button"
                onClick={closeImportModal}
                className="p-1 text-slate-400 dark:text-neutral-500 hover:text-slate-700 dark:hover:text-neutral-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Batch File & ZIP Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDraggingImport(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDraggingImport(false);
              }}
              onDrop={handleImportDrop}
              onClick={() => importFileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-md p-4 text-center transition-colors cursor-pointer space-y-2 ${
                isDraggingImport
                  ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/30'
                  : 'border-slate-300 dark:border-neutral-700 bg-slate-50/70 dark:bg-neutral-950/60 hover:border-slate-400 dark:hover:border-neutral-500'
              }`}
            >
              <input
                ref={importFileInputRef}
                type="file"
                multiple
                accept=".json,.zip,application/json,application/zip"
                onChange={(e) => {
                  const list = Array.from(e.target.files || []);
                  void processImportFiles(list);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <div className="flex items-center justify-center gap-2 text-slate-700 dark:text-neutral-200">
                <Upload className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <FileArchive className="w-4 h-4 text-slate-500 dark:text-neutral-400" />
                <span className="text-xs font-semibold">
                  {isParsingImport
                    ? 'Обработка файлов...'
                    : 'Выберите файлы или перетащите сюда'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-neutral-400">
                Поддерживается массовый выбор нескольких <span className="font-mono">.json</span> файлов, перетаскивание папки или <span className="font-mono">.zip</span> архив со всей библиотекой
              </p>
            </div>

            {importBatch && (
              <div className="p-3 rounded-md bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                    Готово к добавлению: {importBatch.nodeCount} эл. из {importBatch.fileCount} JSON-файлов
                  </span>
                  <button
                    type="button"
                    onClick={() => setImportBatch(null)}
                    className="text-[11px] text-emerald-800 dark:text-emerald-300 hover:underline cursor-pointer"
                  >
                    Очистить
                  </button>
                </div>
                {importBatch.skipped.length > 0 && (
                  <div className="text-[11px] text-amber-800 dark:text-amber-300 space-y-0.5">
                    <div>Пропущено ({importBatch.skipped.length}):</div>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {importBatch.skipped.slice(0, 4).map((msg, i) => (
                        <li key={i} className="truncate">
                          {msg}
                        </li>
                      ))}
                      {importBatch.skipped.length > 4 && (
                        <li>и ещё {importBatch.skipped.length - 4}…</li>
                      )}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center gap-2 text-[11px] text-slate-400 dark:text-neutral-500">
              <div className="flex-1 h-px bg-slate-200 dark:bg-neutral-800" />
              <span>или вставьте JSON вручную</span>
              <div className="flex-1 h-px bg-slate-200 dark:bg-neutral-800" />
            </div>

            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={7}
              placeholder='{"moj_karniz": {"level": 1, "args": ["part"], "parts": [...]}}'
              className="w-full p-3 text-xs font-mono bg-slate-50 dark:bg-neutral-950 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 border border-slate-200 dark:border-neutral-800 rounded-md focus:outline-none focus:border-slate-400 dark:focus:border-neutral-600"
            />

            {importError && (
              <p className="text-xs text-red-600 dark:text-red-400 font-medium">{importError}</p>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeImportModal}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-md cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={isParsingImport}
                onClick={handleImportJson}
                className="px-4 py-2 text-xs font-semibold text-white dark:text-neutral-950 bg-slate-900 dark:bg-neutral-50 hover:bg-slate-800 dark:hover:bg-neutral-200 rounded-md cursor-pointer disabled:opacity-50"
              >
                {importBatch
                  ? `Добавить в библиотеку (${importBatch.nodeCount})`
                  : 'Добавить в библиотеку'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Export JSON */}
      {exportJsonModalOpen && (
        <div className="fixed inset-0 z-50 bg-neutral-950/80 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-lg w-full max-w-xl p-5 space-y-4 shadow-lg">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-neutral-50">
                Экспорт в формат parts.json
              </h3>
              <button
                type="button"
                onClick={() => setExportJsonModalOpen(false)}
                className="p-1 text-slate-400 dark:text-neutral-500 hover:text-slate-700 dark:hover:text-neutral-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1 bg-slate-100 dark:bg-neutral-800 p-1 rounded-md">
              <button
                type="button"
                onClick={() => setExportModalTab('profile')}
                className={`py-1.5 px-2 text-xs font-medium rounded transition-colors cursor-pointer truncate ${
                  exportModalTab === 'profile'
                    ? 'bg-white dark:bg-neutral-700 text-slate-900 dark:text-neutral-50 shadow-xs'
                    : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100'
                }`}
              >
                Текущий чертёж
              </button>
              <button
                type="button"
                onClick={() => setExportModalTab('custom')}
                className={`py-1.5 px-2 text-xs font-medium rounded transition-colors cursor-pointer truncate ${
                  exportModalTab === 'custom'
                    ? 'bg-white dark:bg-neutral-700 text-slate-900 dark:text-neutral-50 shadow-xs'
                    : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100'
                }`}
              >
                Мои элементы ({userCreatedCount})
              </button>
              <button
                type="button"
                onClick={() => setExportModalTab('methods')}
                className={`py-1.5 px-2 text-xs font-medium rounded transition-colors cursor-pointer truncate ${
                  exportModalTab === 'methods'
                    ? 'bg-white dark:bg-neutral-700 text-slate-900 dark:text-neutral-50 shadow-xs'
                    : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100'
                }`}
              >
                Мои методы ({userCreatedMethodsCount})
              </button>
            </div>

            {exportModalTab === 'custom' && userCreatedCount === 0 ? (
              <div className="p-5 text-center rounded-md border border-dashed border-slate-200 dark:border-neutral-700 bg-slate-50/70 dark:bg-neutral-950/60 space-y-1.5">
                <p className="text-xs font-medium text-slate-800 dark:text-neutral-200">
                  В библиотеке пока нет созданных вами элементов или объединений
                </p>
                <p className="text-[11px] text-slate-500 dark:text-neutral-400">
                  Выберите элементы в центре и нажмите «+Базовый элемент», «+Облом» или «+Конструкция», либо импортируйте свои JSON-файлы — они сразу появятся в библиотеке и станут доступны для пакетного экспорта.
                </p>
              </div>
            ) : exportModalTab === 'methods' && userCreatedMethodsCount === 0 ? (
              <div className="p-5 text-center rounded-md border border-dashed border-slate-200 dark:border-neutral-700 bg-slate-50/70 dark:bg-neutral-950/60 space-y-1.5">
                <p className="text-xs font-medium text-slate-800 dark:text-neutral-200">
                  Пока нет созданных пользователем методов построения
                </p>
                <p className="text-[11px] text-slate-500 dark:text-neutral-400">
                  Перейдите на страницу «Построение примитива» → «Методы» и добавьте свой метод через «+ JSON-метод», чтобы сохранить его в файл.
                </p>
              </div>
            ) : (
              <pre className="max-h-96 overflow-auto p-3 text-xs font-mono bg-slate-950 dark:bg-neutral-950 text-slate-100 dark:text-neutral-100 border border-slate-800 dark:border-neutral-800 rounded-md">
                {exportModalTab === 'custom'
                  ? userCreatedPartsJson
                  : exportModalTab === 'methods'
                    ? userCreatedMethodsJson
                    : generatedPartsJson}
              </pre>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={
                  exportModalTab === 'custom'
                    ? userCreatedCount === 0
                    : exportModalTab === 'methods'
                      ? userCreatedMethodsCount === 0
                      : elements.length === 0
                }
                onClick={() => {
                  const text =
                    exportModalTab === 'custom'
                      ? userCreatedPartsJson
                      : exportModalTab === 'methods'
                        ? userCreatedMethodsJson
                        : generatedPartsJson;
                  navigator.clipboard.writeText(text);
                  setCopiedJson(true);
                  setTimeout(() => setCopiedJson(false), 1800);
                }}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-neutral-200 border border-slate-200 dark:border-neutral-700 hover:bg-slate-50 dark:hover:bg-neutral-800 rounded-md flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {copiedJson ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Скопировано</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Копировать</span>
                  </>
                )}
              </button>

              {(exportModalTab === 'custom' || exportModalTab === 'methods') && (
                <button
                  type="button"
                  disabled={
                    exportModalTab === 'methods'
                      ? userCreatedMethodsCount === 0
                      : userCreatedCount === 0
                  }
                  onClick={handleDownloadCustomZipFile}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-neutral-200 border border-slate-200 dark:border-neutral-700 hover:bg-slate-50 dark:hover:bg-neutral-800 rounded-md flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <FileArchive className="w-3.5 h-3.5" />
                  <span>
                    Скачать .ZIP (
                    {exportModalTab === 'methods'
                      ? userCreatedMethodsCount
                      : userCreatedCount}
                    )
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={
                  exportModalTab === 'custom'
                    ? userCreatedCount === 0
                    : exportModalTab === 'methods'
                      ? userCreatedMethodsCount === 0
                      : elements.length === 0
                }
                onClick={handleDownloadJsonFile}
                className="px-4 py-2 text-xs font-semibold text-white dark:text-neutral-950 bg-slate-900 dark:bg-neutral-50 hover:bg-slate-800 dark:hover:bg-neutral-200 rounded-md flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Скачать .JSON</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Element Source Info */}
      {sourceModalTarget && (
        <div
          onClick={() => setSourceModalTarget(null)}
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
                  Элемент: «{sourceModalTarget.elementLabel}»
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSourceModalTarget(null)}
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
                      setSourceDraftUrls((prev) => [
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

                {sourceDraftUrls.length === 0 ? (
                  <p className="text-[11px] text-slate-500 dark:text-neutral-400">
                    Нет добавленных ссылок. Нажмите «Добавить URL», чтобы указать адрес источника.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {sourceDraftUrls.map((entry, idx) => (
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
                              setSourceDraftUrls((prev) =>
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
                              setSourceDraftUrls((prev) =>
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
                              {entry.description.length}/500
                            </span>
                          </div>
                          <textarea
                            rows={2}
                            maxLength={500}
                            value={entry.description}
                            onChange={(e) => {
                              const val = e.target.value.slice(0, 500);
                              setSourceDraftUrls((prev) =>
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
                    const val = sourceDraftPrinted[field.key];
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
                            setSourceDraftPrinted((prev) => ({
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
                  setSourceDraftUrls([{ url: '', description: '' }]);
                  setSourceDraftPrinted({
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
                  onClick={() => setSourceModalTarget(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-md cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  onClick={handleSaveSourceModal}
                  className="px-4 py-2 text-xs font-semibold text-white dark:text-neutral-950 bg-slate-900 dark:bg-neutral-50 hover:bg-slate-800 dark:hover:bg-neutral-200 rounded-md cursor-pointer"
                >
                  Сохранить источник
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Floating Library Element Preview (Loupe-sized) */}
      {libraryPreviewTarget && libraryPreviewData && (
        <div
          ref={libraryPreviewRef}
          style={{
            left: `${libraryPreviewTarget.left}px`,
            top: `${libraryPreviewTarget.top}px`,
            width: `${LOUPE_SIZE_PX}px`,
            height: `${LOUPE_SIZE_PX}px`,
          }}
          className={`fixed z-50 rounded-lg overflow-hidden border-2 shadow-2xl ${
            isDarkCanvas
              ? 'bg-neutral-950 border-amber-400/90 shadow-black/70'
              : 'bg-white border-amber-500 shadow-slate-900/20'
          }`}
        >
          <svg
            width={LOUPE_SIZE_PX}
            height={LOUPE_SIZE_PX}
            className="block w-full h-full select-none"
          >
            <g
              transform={`translate(${libraryPreviewData.translateX}, ${libraryPreviewData.translateY}) scale(${libraryPreviewData.zoom})`}
            >
              {libraryPreviewData.construction && (
                <g className="pointer-events-none">
                  {libraryPreviewData.construction.auxCircles.map((c, idx) => (
                    <circle
                      key={`lib-prev-aux-c-${idx}`}
                      cx={c.center.x}
                      cy={-c.center.y}
                      r={c.radius}
                      fill="none"
                      stroke={isDarkCanvas ? '#38BDF8' : '#0284C7'}
                      strokeOpacity={isDarkCanvas ? 0.35 : 0.4}
                      strokeDasharray={`${3 / libraryPreviewData.zoom} ${4 / libraryPreviewData.zoom}`}
                      strokeWidth={1 / libraryPreviewData.zoom}
                    />
                  ))}
                  {libraryPreviewData.construction.auxLines.map((l, idx) => (
                    <line
                      key={`lib-prev-aux-l-${idx}`}
                      x1={l.from.x}
                      y1={-l.from.y}
                      x2={l.to.x}
                      y2={-l.to.y}
                      stroke={
                        l.kind === 'radius'
                          ? isDarkCanvas
                            ? '#38BDF8'
                            : '#0284C7'
                          : l.kind === 'tangent'
                            ? isDarkCanvas
                              ? '#A78BFA'
                              : '#7C3AED'
                            : isDarkCanvas
                              ? '#94A3B8'
                              : '#64748B'
                      }
                      strokeOpacity={isDarkCanvas ? 0.78 : 0.82}
                      strokeDasharray={`${3 / libraryPreviewData.zoom} ${3 / libraryPreviewData.zoom}`}
                      strokeWidth={1.15 / libraryPreviewData.zoom}
                    />
                  ))}
                </g>
              )}

              <path
                d={libraryPreviewData.svgPath}
                fill="none"
                stroke={isDarkCanvas ? '#F5F5F5' : '#0F172A'}
                strokeWidth={2.2 / libraryPreviewData.zoom}
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {libraryPreviewData.points.map((pt, idx) => (
                <circle
                  key={`lib-prev-pt-${idx}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={(pt.kind === 'endpoint' ? 3.5 : 2.6) / libraryPreviewData.zoom}
                  fill={pt.kind === 'endpoint' ? '#EF4444' : '#22C55E'}
                  stroke={isDarkCanvas ? '#0A0A0A' : '#F8FAFC'}
                  strokeWidth={1.1 / libraryPreviewData.zoom}
                />
              ))}

              {libraryPreviewData.construction &&
                libraryPreviewData.construction.auxPoints.map((pt, idx) => (
                  <g
                    key={`lib-prev-aux-p-${idx}`}
                    className="pointer-events-none"
                  >
                    <circle
                      cx={pt.point.x}
                      cy={-pt.point.y}
                      r={(pt.kind === 'center' ? 3.8 : 2.8) / libraryPreviewData.zoom}
                      fill={pt.kind === 'center' ? '#38BDF8' : '#10B981'}
                      stroke={isDarkCanvas ? '#0A0A0A' : '#FFFFFF'}
                      strokeWidth={1 / libraryPreviewData.zoom}
                    />
                    <text
                      x={pt.point.x + (5 * Math.max(1, textScale)) / libraryPreviewData.zoom}
                      y={-pt.point.y - (4 * Math.max(1, textScale)) / libraryPreviewData.zoom}
                      fill={
                        pt.kind === 'center'
                          ? isDarkCanvas
                            ? '#7DD3FC'
                            : '#0284C7'
                          : isDarkCanvas
                            ? '#6EE7B7'
                            : '#059669'
                      }
                      fontSize={
                        scaleCanvasFontPx(10, canvasFontScale) /
                        libraryPreviewData.zoom
                      }
                      fontFamily="var(--font-mono), monospace"
                    >
                      {pt.label}
                    </text>
                  </g>
                ))}
            </g>
          </svg>

          <div
            className={`absolute top-1.5 left-1.5 right-1.5 flex items-center justify-between gap-1 px-2 py-1 rounded border text-[10px] backdrop-blur-xs ${
              isDarkCanvas
                ? 'bg-neutral-900/90 border-neutral-700 text-neutral-200'
                : 'bg-white/90 border-slate-200 text-slate-700 shadow-xs'
            }`}
          >
            <div
              className="min-w-0 truncate"
              title={
                libraryPreviewData.methodName
                  ? `${libraryPreviewData.label} · ${libraryPreviewData.methodName}`
                  : libraryPreviewData.label
              }
            >
              <span className="font-semibold">{libraryPreviewData.label}</span>
              {libraryPreviewData.methodName && (
                <span className="opacity-75">
                  {' '}
                  · {libraryPreviewData.methodName}
                </span>
              )}
            </div>
            <button
              type="button"
              title="Закрыть предпросмотр (Esc)"
              aria-label="Закрыть предпросмотр"
              onClick={() => setLibraryPreviewTarget(null)}
              className={`p-0.5 rounded shrink-0 cursor-pointer ${
                isDarkCanvas
                  ? 'hover:bg-neutral-800 text-neutral-400 hover:text-neutral-100'
                  : 'hover:bg-slate-100 text-slate-500 hover:text-slate-900'
              }`}
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* Floating Glossary Definition Tooltip */}
      {termTooltip && (
        <div
          role="tooltip"
          style={{
            left: `${termTooltip.left}px`,
            top: `${termTooltip.top}px`,
            transform: termTooltip.placeAbove ? 'translateY(-100%)' : undefined,
          }}
          className="fixed z-50 w-[280px] pointer-events-none bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 rounded-md shadow-lg p-2.5 space-y-1 text-left"
        >
          <div className="text-xs font-semibold text-slate-900 dark:text-neutral-100">
            {termTooltip.term.locales.ru.name}
          </div>
          <p className="text-[11px] leading-relaxed text-slate-600 dark:text-neutral-300">
            {termTooltip.term.locales.ru.description}
          </p>
          <div className="text-[10px] font-medium text-amber-700 dark:text-amber-400 pt-0.5">
            Нажмите, чтобы открыть в словаре →
          </div>
        </div>
      )}
    </div>
  );
}
