'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Braces,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Download,
  Expand,
  FolderPlus,
  Grid3x3,
  GripVertical,
  Layers,
  Maximize2,
  Moon,
  Plus,
  Search,
  Settings,
  Shrink,
  Sun,
  Trash2,
  UnfoldVertical,
  Ungroup,
  X,
  ZoomIn,
  ZoomOut,
  Check,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  computeGridConfig,
  formatGridAxisLabel,
  type GridStepMode,
  type GridUnit,
} from '@/lib/grid';
import {
  BASE_PRIMITIVES,
  DEFAULT_PARTS_DATASET,
  validatePartsDatasetInput,
  type ParamExpr,
  type PartsDataset,
} from '@/lib/parts-library';
import {
  DXFBuilder,
  decodeParam,
  type CompiledItemResult,
  type ConstructorElement,
  type GroupLevel,
} from '@/lib/cad-engine';
import {
  areAllGroupsCollapsed,
  countLeafElements,
  duplicateElementInList,
  findElementById,
  findParentId,
  flattenCompiledLeaves,
  getRangeSelectionIds,
  GROUP_LEVEL_META,
  groupSiblingsInTree,
  hasAnyGroups,
  insertElementInTree,
  moveElementInList,
  removeElementFromTree,
  removeElementsFromTree,
  reorderInList,
  serializeElementsToPartsJson,
  serializeGroupForLibrary,
  setAllGroupsCollapsed,
  ungroupInTree,
  updateElementInTree,
  type InsertPositionMode,
} from '@/lib/element-tree';
import UiThemeToggle from '@/components/UiThemeToggle';

type UnitMode = 'parts' | 'mm';
type ViewportTheme = 'light' | 'dark';

const DIMENSIONLESS_KEYS = new Set(['quarter', 'd', 'left']);
const IS_STATIC_EXPORT = process.env.NEXT_PUBLIC_STATIC_EXPORT === 'true';

const PRESET_TUSCAN_PEDESTAL: {
  name: string;
  startXParts: number;
  close: boolean;
  elements: ConstructorElement[];
} = {
  name: 'tuskanskiy_pyedestal',
  startXParts: 20.5,
  close: true,
  elements: [
    { id: 'el-1', name: 'polochka', args: { length: ['part', '*', 2] } },
    { id: 'el-2', name: 'line', args: { width: ['part', '*', -0.5], height: 0 } },
    {
      id: 'el-3',
      name: 'kabluchok',
      args: { width: ['part', '*', 3], height: ['part', '*', 4] },
    },
    { id: 'el-4', name: 'line', args: { width: ['part', '*', -0.5], height: 0 } },
    { id: 'el-5', name: 'polochka', args: { length: ['part', '*', 42] } },
    { id: 'el-6', name: 'vikruzhka_bottom', args: { height: ['part', '*', 2] } },
    { id: 'el-7', name: 'polochka', args: { length: ['part', '*', 1] } },
    { id: 'el-8', name: 'line', args: { width: ['part', '*', 2], height: 0 } },
    { id: 'el-9', name: 'polochka', args: { length: ['part', '*', 5] } },
  ],
};

const PRESET_TUSCAN_CAPITAL: {
  name: string;
  startXParts: number;
  close: boolean;
  elements: ConstructorElement[];
} = {
  name: 'tuskanskiy_kapitel',
  startXParts: 15,
  close: true,
  elements: [
    { id: 'cap-1', name: 'polochka', args: { length: ['part', '*', 1] } },
    {
      id: 'cap-2',
      name: 'quart_arc',
      args: {
        width: ['part', '*', 0.667],
        height: ['part', '*', 1],
        quarter: 2,
        left: false,
      },
    },
    { id: 'cap-3', name: 'line', args: { width: ['part', '*', -0.333], height: 0 } },
    { id: 'cap-4', name: 'polochka', args: { length: ['part', '*', 2] } },
    { id: 'cap-5', name: 'line', args: { width: ['part', '*', -0.75], height: 0 } },
    {
      id: 'cap-6',
      name: 'quart_arc',
      args: {
        width: ['part', '*', 2.25],
        height: ['part', '*', 3],
        quarter: 4,
        left: true,
      },
    },
    { id: 'cap-7', name: 'polochka', args: { length: ['part', '*', 1] } },
    { id: 'cap-8', name: 'line', args: { width: ['part', '*', -1], height: 0 } },
    { id: 'cap-9', name: 'polochka', args: { length: ['part', '*', 4] } },
  ],
};

const PRESET_TUSCAN_ARCHITRAVE: {
  name: string;
  startXParts: number;
  close: boolean;
  elements: ConstructorElement[];
} = {
  name: 'tuskanskiy_arhitrav',
  startXParts: 12,
  close: true,
  elements: [
    { id: 'arch-1', name: 'polochka', args: { length: ['part', '*', 2] } },
    { id: 'arch-2', name: 'vikruzhka_up', args: { height: ['part', '*', 2] } },
    { id: 'arch-3', name: 'polochka', args: { length: ['part', '*', 8] } },
  ],
};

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
      minor: lerpHexColor('#152033', '#2D3F5E', boost),
      major: lerpHexColor('#24344D', '#526D96', boost),
      superMajor: lerpHexColor('#364B6B', '#84A0C7', boost),
      baseline: lerpHexColor('#475569', '#94A3B8', boost),
      label: lerpHexColor('#94A3B8', '#E2E8F0', boost),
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

function ParamNumberInput({
  value,
  onCommit,
  className,
}: {
  value: number;
  onCommit: (raw: string) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState<string>(String(value));
  const [focused, setFocused] = useState<boolean>(false);

  return (
    <input
      type="text"
      inputMode="decimal"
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
        className="w-full flex items-center justify-between gap-2 px-1.5 py-1.5 mb-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800/80 text-left transition-colors cursor-pointer group"
      >
        <span className="flex items-center gap-1.5 min-w-0">
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 dark:text-slate-500 group-hover:text-slate-700 dark:group-hover:text-slate-300 shrink-0 transition-transform duration-150 ${
              isCollapsed ? '-rotate-90' : 'rotate-0'
            }`}
          />
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 group-hover:text-slate-900 dark:group-hover:text-white truncate">
            {title}
          </span>
        </span>
        <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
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
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900">
              {count === 0 ? (
                <div className="px-3 py-2.5 text-[11px] text-slate-400 dark:text-slate-500">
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
  const [dataset, setDataset] = useState<PartsDataset>(DEFAULT_PARTS_DATASET);
  const [elements, setElements] = useState<ConstructorElement[]>(PRESET_TUSCAN_PEDESTAL.elements);
  const [profileName, setProfileName] = useState<string>(PRESET_TUSCAN_PEDESTAL.name);
  const [partMm, setPartMm] = useState<number>(10);
  const [moduleParts, setModuleParts] = useState<12 | 18>(12);
  const [scaleSizeTarget, setScaleSizeTarget] = useState<'part' | 'module'>('part');
  const [unitMode, setUnitMode] = useState<UnitMode>('parts');
  const [startXParts, setStartXParts] = useState<number>(PRESET_TUSCAN_PEDESTAL.startXParts);
  const [closeContour, setCloseContour] = useState<boolean>(PRESET_TUSCAN_PEDESTAL.close);

  const [librarySearch, setLibrarySearch] = useState<string>('');
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null);
  const [insertPosition, setInsertPosition] = useState<InsertPositionMode>('bottom');
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [groupNameInput, setGroupNameInput] = useState<string>('');
  const [savedGroupId, setSavedGroupId] = useState<string | null>(null);
  const [dragOrigin, setDragOrigin] = useState<{
    parentId: string | null;
    index: number;
  } | null>(null);

  const [viewportTheme, setViewportTheme] = useState<ViewportTheme>('dark');
  const [isCanvasFullscreen, setIsCanvasFullscreen] = useState<boolean>(false);
  const [gridUnit, setGridUnit] = useState<GridUnit>('parts');
  const [gridStepMode, setGridStepMode] = useState<GridStepMode>('auto');
  const [gridCustomStep, setGridCustomStep] = useState<number>(1);
  const [gridBrightness, setGridBrightness] = useState<number>(100);
  const [canvasSettingsOpen, setCanvasSettingsOpen] = useState<boolean>(false);
  const canvasSettingsRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({
    w: 1200,
    h: 800,
  });
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const didPanDragRef = useRef<boolean>(false);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number }>({
    x: 0,
    y: 0,
    panX: 0,
    panY: 0,
  });
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hoveredJunction, setHoveredJunction] = useState<{
    x: number;
    y: number;
    label: string;
  } | null>(null);

  // Modals & notices
  const [importModalOpen, setImportModalOpen] = useState<boolean>(false);
  const [importText, setImportText] = useState<string>('');
  const [importError, setImportError] = useState<string | null>(null);

  const [exportJsonModalOpen, setExportJsonModalOpen] = useState<boolean>(false);
  const [copiedJson, setCopiedJson] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);

  // Compile geometry reactively
  const compiled = useMemo(() => {
    const builder = new DXFBuilder(dataset);
    return builder.compileProfile(elements, {
      partMm,
      startXParts,
      close: closeContour,
    });
  }, [dataset, elements, partMm, startXParts, closeContour]);

  // Fit profile to SVG viewport
  const fitToScreen = useCallback(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const rect = svgEl.getBoundingClientRect();
    const viewW = Math.max(300, rect.width);
    const viewH = Math.max(300, rect.height);

    const minX = Math.min(0, compiled.minX);
    const maxX = Math.max(partMm * 10, compiled.maxX);
    const minY = 0; // SVG y = -cadY
    const maxY = Math.max(partMm * 10, compiled.totalHeight);

    const contentW = Math.max(10, maxX - minX);
    const contentH = Math.max(10, maxY - minY);

    const padding = 0.72;
    const scale = Math.min((viewW * padding) / contentW, (viewH * padding) / contentH);
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    setZoom(scale);
    setPan({
      x: viewW / 2 - centerX * scale,
      y: viewH / 2 - centerY * scale,
    });
  }, [compiled.maxX, compiled.minX, compiled.totalHeight, partMm]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const updateSize = () => {
      const rect = svgEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({ w: rect.width, h: rect.height });
      }
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(svgEl);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      fitToScreen();
    }, 60);
    return () => clearTimeout(timer);
  }, [fitToScreen]);

  useEffect(() => {
    if (!isCanvasFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsCanvasFullscreen(false);
        setTimeout(() => fitToScreen(), 50);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isCanvasFullscreen, fitToScreen]);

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
    setIsCanvasFullscreen((prev) => !prev);
    setTimeout(() => fitToScreen(), 50);
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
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

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    setIsPanning(true);
    didPanDragRef.current = false;
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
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

  const handlePointerUp = () => {
    setIsPanning(false);
  };

  const findCompiledById = (
    items: CompiledItemResult[],
    targetId: string | null
  ): CompiledItemResult | undefined => {
    if (!targetId) return undefined;
    for (const item of items) {
      if (item.instanceId === targetId) return item;
      if (item.children) {
        const found = findCompiledById(item.children, targetId);
        if (found) return found;
      }
    }
    return undefined;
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
    if (name === 'column') {
      const targetCompiled = findCompiledById(compiled.items, selectedId);
      let insertStartXParts: number;
      if (elements.length === 0) {
        insertStartXParts = startXParts !== 0 ? startXParts : 10;
        if (startXParts === 0) {
          setStartXParts(10);
        }
      } else if (insertPosition === 'top') {
        insertStartXParts = startXParts;
      } else if (insertPosition === 'above' && targetCompiled) {
        insertStartXParts = Number((targetCompiled.start.x / partMm).toFixed(4));
      } else if (insertPosition === 'above') {
        insertStartXParts = startXParts;
      } else if (insertPosition === 'below' && targetCompiled) {
        insertStartXParts = Number((targetCompiled.end.x / partMm).toFixed(4));
      } else {
        insertStartXParts = Number((compiled.endPoint.x / partMm).toFixed(4));
      }
      args.top_radius = makePartExpr(insertStartXParts);
      args.base_radius = makePartExpr(Number((insertStartXParts + 2).toFixed(4)));
    }
    const next: ConstructorElement = { id: makeId(), name, args };
    setElements((prev) =>
      insertElementInTree(prev, next, insertPosition, selectedId)
    );
    setSelectedId(next.id);
  };

  const addLibraryNode = (name: string) => {
    const node = dataset[name];
    if (!node) return;
    const args: Record<string, ParamExpr | boolean> = {};
    for (const argName of node.args) {
      if (argName === 'part') {
        args[argName] = 'part';
      } else if (argName === 'length' || argName === 'height') {
        args[argName] = makePartExpr(2);
      } else if (argName === 'width') {
        args[argName] = makePartExpr(2);
      } else {
        args[argName] = makePartExpr(1);
      }
    }
    const next: ConstructorElement = { id: makeId(), name, args };
    setElements((prev) =>
      insertElementInTree(prev, next, insertPosition, selectedId)
    );
    setSelectedId(next.id);
  };

  const updateElementArg = (
    id: string,
    key: string,
    rawValue: string | boolean
  ) => {
    setElements((prev) =>
      updateElementInTree(prev, id, (el) => {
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
          const partsCoeff = unitMode === 'mm' ? numeric / partMm : numeric;
          nextArgs[key] = makePartExpr(partsCoeff);
        }
        return { ...el, args: nextArgs };
      })
    );
  };

  const moveElement = (parentId: string | null, index: number, delta: -1 | 1) => {
    setElements((prev) => moveElementInList(prev, parentId, index, delta));
  };

  const duplicateElement = (parentId: string | null, index: number) => {
    setElements((prev) => duplicateElementInList(prev, parentId, index, makeId));
  };

  const removeElement = (id: string) => {
    setElements((prev) => removeElementFromTree(prev, id));
    setSelectedGroupIds((prev) => prev.filter((item) => item !== id));
    if (selectedId === id) setSelectedId(null);
    if (selectionAnchorId === id) setSelectionAnchorId(null);
  };

  const activeSelectionIds = useMemo(() => {
    if (selectedGroupIds.length > 0) return selectedGroupIds;
    return selectedId ? [selectedId] : [];
  }, [selectedGroupIds, selectedId]);

  const removeSelectedElements = useCallback(() => {
    if (activeSelectionIds.length === 0) return;
    const removeSet = new Set(activeSelectionIds);
    setElements((prev) => removeElementsFromTree(prev, removeSet));
    setSelectedGroupIds([]);
    if (selectedId && removeSet.has(selectedId)) {
      setSelectedId(null);
    }
    if (selectionAnchorId && removeSet.has(selectionAnchorId)) {
      setSelectionAnchorId(null);
    }
  }, [activeSelectionIds, selectedId, selectionAnchorId]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      if (importModalOpen || exportJsonModalOpen) return;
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
      if (activeSelectionIds.length > 0) {
        e.preventDefault();
        removeSelectedElements();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeSelectionIds.length,
    exportJsonModalOpen,
    importModalOpen,
    removeSelectedElements,
  ]);

  const handleElementClick = (
    id: string,
    opts: { ctrlOrMeta: boolean; shiftKey: boolean }
  ) => {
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
        return;
      }
    }

    if (opts.ctrlOrMeta) {
      setSelectedGroupIds((prev) => {
        const base = prev.length > 0 ? prev : selectedId ? [selectedId] : [];
        if (base.includes(id)) {
          const next = base.filter((x) => x !== id);
          if (selectedId === id) {
            setSelectedId(next.length > 0 ? next[next.length - 1] : null);
          }
          return next;
        }
        setSelectedId(id);
        return [...base, id];
      });
      setSelectionAnchorId(id);
      return;
    }

    setSelectedId(id);
    setSelectionAnchorId(id);
    setSelectedGroupIds([]);
  };

  const unpackCompositeElement = (
    parentId: string | null,
    index: number,
    el: ConstructorElement
  ) => {
    const node = dataset[el.name];
    if (!node || node.level < 1) return;

    // Scale sub-parts by the element's part argument if present
    const scale = el.args.part !== undefined ? getArgMultiplier(el.args.part) : 1;

    const expandNode = (
      nodeName: string,
      currentScale: number,
      depth = 0
    ): ConstructorElement[] => {
      if (depth > 8) return [];
      const def = dataset[nodeName];
      if (!def) {
        return [{ id: makeId(), name: nodeName, args: {} }];
      }
      if (def.level === 0) {
        return [{ id: makeId(), name: nodeName, args: {} }];
      }
      const out: ConstructorElement[] = [];
      for (const sub of def.parts) {
        const subDef = dataset[sub.name];
        if (subDef && subDef.level >= 1) {
          const childPartScale =
            sub.args.part !== undefined ? getArgMultiplier(sub.args.part) : 1;
          out.push(...expandNode(sub.name, currentScale * childPartScale, depth + 1));
        } else {
          const scaledArgs: Record<string, ParamExpr | boolean> = {};
          for (const [k, v] of Object.entries(sub.args)) {
            if (typeof v === 'boolean' || DIMENSIONLESS_KEYS.has(k)) {
              scaledArgs[k] = v;
            } else {
              scaledArgs[k] = makePartExpr(getArgMultiplier(v) * currentScale);
            }
          }
          out.push({ id: makeId(), name: sub.name, args: scaledArgs });
        }
      }
      return out;
    };

    const expanded = expandNode(el.name, scale);
    const replaceInList = (
      list: ConstructorElement[],
      targetParentId: string | null
    ): ConstructorElement[] => {
      if (targetParentId === null) {
        const copy = [...list];
        copy.splice(index, 1, ...expanded);
        return copy;
      }
      return list.map((item) =>
        item.id === targetParentId && item.isGroup && item.children
          ? { ...item, children: replaceInList(item.children, null) }
          : item.isGroup && item.children
            ? { ...item, children: replaceInList(item.children, targetParentId) }
            : item
      );
    };

    setElements((prev) => replaceInList(prev, parentId));
  };

  // Grouping & multi-selection controls (Обломы level 0 / Составные узлы level 1 / Конструкции level 2)
  const toggleSelectForGroup = (id: string) => {
    setSelectedGroupIds((prev) => {
      if (prev.includes(id)) {
        const next = prev.filter((x) => x !== id);
        if (selectedId === id) {
          setSelectedId(next.length > 0 ? next[next.length - 1] : null);
        }
        return next;
      }
      setSelectedId(id);
      return [...prev, id];
    });
  };

  const canGroupSelected = useMemo(() => {
    if (selectedGroupIds.length === 0) return false;
    const firstParent = findParentId(elements, selectedGroupIds[0]);
    if (firstParent === undefined) return false;
    return selectedGroupIds.every((id) => findParentId(elements, id) === firstParent);
  }, [elements, selectedGroupIds]);

  const handleCreateGroup = (level: GroupLevel) => {
    if (selectedGroupIds.length === 0) return;
    const parentId = findParentId(elements, selectedGroupIds[0]);
    if (parentId === undefined) return;
    const siblingIds = selectedGroupIds.filter(
      (id) => findParentId(elements, id) === parentId
    );
    if (siblingIds.length === 0) return;

    setElements((prev) =>
      groupSiblingsInTree(
        prev,
        parentId,
        siblingIds,
        level,
        groupNameInput,
        makeId
      )
    );
    setSelectedGroupIds([]);
    setGroupNameInput('');
  };

  const handleToggleGroupCollapse = (groupId: string) => {
    setElements((prev) =>
      updateElementInTree(prev, groupId, (el) => ({
        ...el,
        collapsed: !el.collapsed,
      }))
    );
  };

  const handleRenameGroup = (groupId: string, nextLabel: string) => {
    setElements((prev) =>
      updateElementInTree(prev, groupId, (el) => ({
        ...el,
        label: nextLabel,
      }))
    );
  };

  const handleChangeGroupLevel = (groupId: string, nextLevel: GroupLevel) => {
    setElements((prev) =>
      updateElementInTree(prev, groupId, (el) => ({
        ...el,
        groupLevel: nextLevel,
      }))
    );
  };

  const handleUngroup = (groupId: string) => {
    setElements((prev) => ungroupInTree(prev, groupId));
    setSelectedGroupIds((prev) => prev.filter((id) => id !== groupId));
  };

  const handleSaveGroupToLibrary = (group: ConstructorElement) => {
    const { entries } = serializeGroupForLibrary(group, dataset);
    setDataset((prev) => ({ ...prev, ...entries }));
    setSavedGroupId(group.id);
    setTimeout(() => {
      setSavedGroupId((curr) => (curr === group.id ? null : curr));
    }, 1800);
  };

  const loadPreset = (preset: typeof PRESET_TUSCAN_PEDESTAL) => {
    setProfileName(preset.name);
    setStartXParts(preset.startXParts);
    setCloseContour(preset.close);
    setElements(preset.elements.map((e) => ({ ...e, id: makeId(), args: { ...e.args } })));
    setSelectedGroupIds([]);
  };

  // JSON Export payload matching parts.json schema
  const generatedPartsJson = useMemo(() => {
    const cleanKey =
      profileName.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'custom_profile';
    const payload = serializeElementsToPartsJson(
      elements,
      cleanKey,
      profileName.trim() || undefined,
      dataset
    );
    return JSON.stringify(payload, null, 2);
  }, [dataset, elements, profileName]);

  // Import custom JSON into library
  const handleImportJson = async () => {
    setImportError(null);
    try {
      const parsed = JSON.parse(importText);
      const localCheck = validatePartsDatasetInput(parsed);
      if (!localCheck.ok) {
        setImportError(localCheck.error);
        return;
      }

      if (!IS_STATIC_EXPORT) {
        try {
          const res = await fetch('/api/parts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(parsed),
          });
          if (res.ok) {
            const data = await res.json();
            setDataset((prev) => ({ ...prev, ...data.dataset }));
            setImportModalOpen(false);
            setImportText('');
            return;
          }
          if (res.status === 400) {
            const data = await res.json();
            setImportError(data.error || 'Некорректный формат parts.json');
            return;
          }
        } catch {
          // Fall back to validated client-side dataset if API is unreachable
        }
      }

      setDataset((prev) => ({ ...prev, ...localCheck.dataset }));
      setImportModalOpen(false);
      setImportText('');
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
    const blob = new Blob([generatedPartsJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${profileName || 'profile'}.json`;
    a.click();
    URL.revokeObjectURL(url);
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

  const level0Entries = Object.entries(dataset).filter(
    ([key, node]) => !node.section && node.level === 0 && matchesQuery(key, node.label)
  );
  const level1Entries = Object.entries(dataset).filter(
    ([key, node]) => !node.section && node.level === 1 && matchesQuery(key, node.label)
  );
  const level2Entries = Object.entries(dataset).filter(
    ([key, node]) => !node.section && node.level >= 2 && matchesQuery(key, node.label)
  );

  const customSectionsMap = new Map<string, Array<[string, (typeof dataset)[string]]>>();
  for (const [key, node] of Object.entries(dataset)) {
    if (!node.section) continue;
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
    const next: Record<string, boolean> = {};
    for (const id of allSectionIds) {
      next[id] = targetState;
    }
    setCollapsedSections(next);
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
  const totalHeightParts = compiled.totalHeight / partMm;
  const maxXParts = compiled.maxX / partMm;

  return (
    <div className="min-h-screen lg:h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-x-hidden">
      {/* Top Bar (3-zone contract) */}
      <header className="h-14 shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-5 flex items-center justify-between gap-4 sm:gap-8">
        <Link
          href="/"
          className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 hover:text-amber-700 dark:hover:text-amber-400 transition-colors"
        >
          OrdoLab
        </Link>

        <nav className="flex items-center gap-4 sm:gap-6 text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-400 overflow-x-auto">
          <Link
            href="/about"
            className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            О сервисе
          </Link>
          <Link
            href="/"
            className="text-slate-900 dark:text-slate-100 font-semibold whitespace-nowrap shrink-0"
          >
            Чертеж
          </Link>
          <Link
            href="/terms"
            className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            Словарь терминов
          </Link>
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          <UiThemeToggle />
          <button
            type="button"
            onClick={handleExportDxf}
            disabled={isExporting || elements.length === 0}
            className="px-3.5 sm:px-4 py-2 text-xs font-semibold bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-amber-400 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Скачать .DXF</span>
          </button>
        </div>
      </header>

      {/* Main 3-Column CAD Workspace */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* LEFT COLUMN: Library (parts.json) */}
        <aside className="w-full lg:w-[310px] shrink-0 bg-white dark:bg-slate-900 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 flex flex-col min-h-0">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Layers className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <span>Библиотека parts.json</span>
              </h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleAllSections}
                  title={allSectionsCollapsed ? 'Развернуть все разделы' : 'Свернуть все разделы'}
                  className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded transition-colors cursor-pointer"
                >
                  {allSectionsCollapsed ? (
                    <ChevronsUpDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronsDownUp className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setImportModalOpen(true)}
                  className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Импорт</span>
                </button>
              </div>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={librarySearch}
                onChange={(e) => setLibrarySearch(e.target.value)}
                placeholder="Поиск облома или узла..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:border-slate-400 dark:focus:border-slate-500"
              />
            </div>

            {/* Insertion Position Selector */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                <span className="font-medium">Положение нового:</span>
                {selectedId && (
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    Снять выделение
                  </button>
                )}
              </div>
              <div className="grid grid-cols-4 gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-md">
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
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {(insertPosition === 'above' || insertPosition === 'below') && (
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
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

          <div className="flex-1 overflow-y-auto p-3 space-y-4">
            {/* Base Primitives */}
            <CollapsibleLibrarySection
              title="Базовые операции"
              count={filteredPrimitives.length}
              isCollapsed={Boolean(collapsedSections.base)}
              onToggle={() => toggleSection('base')}
            >
              {filteredPrimitives.map((prim) => (
                <div
                  key={prim.name}
                  className="p-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {prim.label}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {prim.args.map((a) => a.key).join(' · ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => addBasePrimitive(prim.name)}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Добавить</span>
                  </button>
                </div>
              ))}
            </CollapsibleLibrarySection>

            {/* Level 0 Moldings */}
            <CollapsibleLibrarySection
              title="Обломы (level: 0)"
              count={level0Entries.length}
              isCollapsed={Boolean(collapsedSections['level-0'])}
              onToggle={() => toggleSection('level-0')}
            >
              {level0Entries.map(([key, node]) => (
                <div
                  key={key}
                  className="p-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {node.label || key}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate mt-0.5">
                      {key} · {node.args.join(', ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => addLibraryNode(key)}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Добавить</span>
                  </button>
                </div>
              ))}
            </CollapsibleLibrarySection>

            {/* Composite Nodes level: 1 */}
            <CollapsibleLibrarySection
              title="Составные узлы (level: 1)"
              count={level1Entries.length}
              isCollapsed={Boolean(collapsedSections['level-1'])}
              onToggle={() => toggleSection('level-1')}
            >
              {level1Entries.map(([key, node]) => (
                <div
                  key={key}
                  className="p-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {node.label || key}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate mt-0.5">
                      level {node.level} · {key}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => addLibraryNode(key)}
                    className="px-2.5 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Добавить</span>
                  </button>
                </div>
              ))}
            </CollapsibleLibrarySection>

            {/* Constructions level: 2+ */}
            <CollapsibleLibrarySection
              title="Конструкции (level: 2+)"
              count={level2Entries.length}
              isCollapsed={Boolean(collapsedSections['level-2+'])}
              onToggle={() => toggleSection('level-2+')}
            >
              {level2Entries.map(([key, node]) => (
                <div
                  key={key}
                  className="p-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {node.label || key}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate mt-0.5">
                      level {node.level} · {key}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => addLibraryNode(key)}
                    className="px-2.5 py-1.5 text-xs font-medium text-violet-800 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/60 hover:bg-violet-100 dark:hover:bg-violet-900/60 rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Добавить</span>
                  </button>
                </div>
              ))}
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
                  {entries.map(([key, node]) => (
                    <div
                      key={key}
                      className="p-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {node.label || key}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate mt-0.5">
                          level {node.level} · {key}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => addLibraryNode(key)}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer ${
                          node.level >= 1
                            ? 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60'
                            : 'text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        <Plus className="w-3 h-3" />
                        <span>Добавить</span>
                      </button>
                    </div>
                  ))}
                </CollapsibleLibrarySection>
              );
            })}
          </div>
        </aside>

        {/* CENTER COLUMN: Profile Builder (Top to Bottom) */}
        <section className="w-full lg:w-[460px] shrink-0 bg-slate-50 dark:bg-slate-950 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 flex flex-col min-h-0">
          {/* Global Drawing Parameters */}
          <div className="p-4 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Параметры чертежа (сверху вниз)
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {countLeafElements(elements)} эл.
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Имя узла (для экспорта)
                </label>
                <input
                  type="text"
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:border-slate-400 dark:focus:border-slate-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-1.5 mb-1">
                  <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {scaleSizeTarget === 'part' ? 'Парта (part), мм' : 'Модуль (m), мм'}
                  </label>
                  <div className="flex bg-slate-100 dark:bg-slate-800 p-0.5 rounded text-[10px]">
                    <button
                      type="button"
                      onClick={() => setScaleSizeTarget('part')}
                      className={`px-1.5 py-0.5 rounded font-medium transition-colors cursor-pointer ${
                        scaleSizeTarget === 'part'
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      Парта
                    </button>
                    <button
                      type="button"
                      onClick={() => setScaleSizeTarget('module')}
                      className={`px-1.5 py-0.5 rounded font-medium transition-colors cursor-pointer ${
                        scaleSizeTarget === 'module'
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      Модуль
                    </button>
                  </div>
                </div>
                <div className="flex items-center bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-md focus-within:border-slate-400 dark:focus-within:border-slate-500">
                  <ParamNumberInput
                    value={
                      scaleSizeTarget === 'part'
                        ? Number(partMm.toFixed(4))
                        : Number((partMm * moduleParts).toFixed(4))
                    }
                    onCommit={(raw) => {
                      const v = parseNumericInput(raw);
                      if (v === null || v <= 0) return;
                      const nextPartMm =
                        scaleSizeTarget === 'part' ? v : v / moduleParts;
                      setPartMm(Math.max(0.05, nextPartMm));
                    }}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 bg-transparent focus:outline-none"
                  />
                  <span className="pr-2.5 text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                    мм
                  </span>
                </div>
                <div className="mt-1 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {scaleSizeTarget === 'part'
                    ? `1 мод. = ${formatNum(partMm * moduleParts)} мм`
                    : `1 парта = ${formatNum(partMm)} мм`}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Модуль (m)
                </label>
                <div className="flex bg-slate-100 dark:bg-slate-800 p-0.5 rounded-md">
                  <button
                    type="button"
                    onClick={() => {
                      if (moduleParts === 12) return;
                      if (scaleSizeTarget === 'module') {
                        const currentModuleMm = partMm * moduleParts;
                        setPartMm(Math.max(0.05, currentModuleMm / 12));
                      }
                      setModuleParts(12);
                    }}
                    className={`flex-1 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                      moduleParts === 12
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    12 парт
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (moduleParts === 18) return;
                      if (scaleSizeTarget === 'module') {
                        const currentModuleMm = partMm * moduleParts;
                        setPartMm(Math.max(0.05, currentModuleMm / 18));
                      }
                      setModuleParts(18);
                    }}
                    className={`flex-1 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                      moduleParts === 18
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    18 парт
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Ввод размеров в
                </label>
                <div className="flex bg-slate-100 dark:bg-slate-800 p-0.5 rounded-md">
                  <button
                    type="button"
                    onClick={() => setUnitMode('parts')}
                    className={`flex-1 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                      unitMode === 'parts'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    Партах
                  </button>
                  <button
                    type="button"
                    onClick={() => setUnitMode('mm')}
                    className={`flex-1 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                      unitMode === 'mm'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    Миллиметрах
                  </button>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap">
                  Выступ X₀:
                </label>
                <ParamNumberInput
                  value={
                    unitMode === 'mm'
                      ? Number((startXParts * partMm).toFixed(2))
                      : startXParts
                  }
                  onCommit={(raw) => {
                    const v = parseNumericInput(raw) ?? 0;
                    setStartXParts(unitMode === 'mm' ? v / partMm : v);
                  }}
                  className="w-20 px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded focus:outline-none focus:border-slate-400 dark:focus:border-slate-500"
                />
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {unitMode === 'mm' ? 'мм' : 'п.'}
                </span>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={closeContour}
                  onChange={(e) => setCloseContour(e.target.checked)}
                  className="w-3.5 h-3.5 accent-slate-900 dark:accent-amber-500 rounded"
                />
                <span>Замкнуть на X=0</span>
              </label>
            </div>

            {/* Selection, Batch Delete & Grouping Action Toolbar */}
            {elements.length > 0 && (
              <div
                className={`pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2 ${
                  selectedGroupIds.length > 0
                    ? 'bg-amber-50/60 dark:bg-amber-950/25 -mx-4 px-4 pb-2.5 -mb-3 border-t-amber-200 dark:border-t-amber-800/60'
                    : ''
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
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
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-500 border-slate-200 dark:border-slate-700'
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
                          setElements((prev) =>
                            setAllGroupsCollapsed(prev, !areAllGroupsCollapsed(prev))
                          )
                        }
                        className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 font-medium cursor-pointer"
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
                        }}
                        className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                      >
                        Снять
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedGroupIds(elements.map((el) => el.id))
                        }
                        className="text-amber-700 dark:text-amber-400 hover:text-amber-900 dark:hover:text-amber-300 font-medium cursor-pointer"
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
                      className="w-full px-2.5 py-1 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-amber-200 dark:border-amber-700/70 rounded focus:outline-none focus:border-amber-400 dark:focus:border-amber-500"
                    />
                    {!canGroupSelected && (
                      <p className="text-[11px] text-amber-800 dark:text-amber-300">
                        Для объединения выберите элементы одного уровня вложенности.
                      </p>
                    )}
                  </>
                )}

                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      {
                        level: 0 as GroupLevel,
                        label: 'Облом (L0)',
                        activeCls:
                          'bg-sky-600 text-white hover:bg-sky-700 border-sky-600',
                      },
                      {
                        level: 1 as GroupLevel,
                        label: 'Узел (L1)',
                        activeCls:
                          'bg-amber-600 text-white hover:bg-amber-700 border-amber-600',
                      },
                      {
                        level: 2 as GroupLevel,
                        label: 'Конструкция (L2)',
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
                      className={`py-1 px-2 text-[11px] font-semibold rounded border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        canGroupSelected
                          ? btn.activeCls
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      + {btn.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Element Stack */}
          <div
            onClick={() => {
              setSelectedId(null);
              setSelectionAnchorId(null);
              setSelectedGroupIds([]);
            }}
            className="flex-1 overflow-y-auto p-3 space-y-2.5"
          >
            {elements.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md p-6 text-center space-y-3">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
                  Профиль пока пуст
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Добавьте обломы или примитивы из библиотеки слева в порядке сверху вниз, либо загрузите готовый образец из трактата.
                </p>
                <button
                  type="button"
                  onClick={() => loadPreset(PRESET_TUSCAN_PEDESTAL)}
                  className="px-4 py-2 text-xs font-semibold bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-amber-400 transition-colors cursor-pointer"
                >
                  Загрузить Тосканский пьедестал
                </button>
              </div>
            ) : (
              (() => {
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
                    setElements((prev) =>
                      reorderInList(prev, parentId, dragOrigin.index, index)
                    );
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
                            !(e.target as HTMLElement).closest('input, select, button')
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
                        className={`border rounded-md p-2.5 transition-colors ${
                          isActive
                            ? 'ring-2 ring-amber-500/40 border-amber-500 bg-white dark:bg-slate-900'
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
                              className="w-3.5 h-3.5 accent-slate-900 dark:accent-amber-500 rounded shrink-0 cursor-pointer"
                            />
                            <GripVertical className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0 cursor-grab" />
                            <button
                              type="button"
                              title={
                                el.collapsed
                                  ? 'Показать элементы объединения'
                                  : 'Скрыть элементы объединения'
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleGroupCollapse(el.id);
                              }}
                              className="p-0.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded cursor-pointer shrink-0"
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
                              className="min-w-0 flex-1 px-1.5 py-0.5 text-xs font-semibold text-slate-900 dark:text-slate-100 bg-white/75 dark:bg-slate-900/75 border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-slate-400 dark:focus:border-slate-500 rounded focus:outline-none truncate"
                            />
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
                              <option value={0}>Облом L0</option>
                              <option value={1}>Узел L1</option>
                              <option value={2}>Констр. L2</option>
                            </select>
                          </div>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              title="Вверх"
                              disabled={index === 0}
                              onClick={(e) => {
                                e.stopPropagation();
                                moveElement(parentId, index, -1);
                              }}
                              className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-30 rounded cursor-pointer"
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
                              className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-30 rounded cursor-pointer"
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
                              className="p-1 text-slate-500 dark:text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-400 rounded cursor-pointer"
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
                              className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded cursor-pointer"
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
                              className="p-1 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Group Summary */}
                        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400 px-1">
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
                            {children.map((child, childIdx) =>
                              renderElementNode(
                                child,
                                childIdx,
                                el.id,
                                children.length,
                                compiledItem?.children?.[childIdx],
                                depth + 1
                              )
                            )}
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
                          !(e.target as HTMLElement).closest('input, select, button')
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
                      className={`bg-white dark:bg-slate-900 border rounded-md p-3 transition-colors ${
                        isActive
                          ? 'border-amber-500 ring-1 ring-amber-500/30'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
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
                            className="w-3.5 h-3.5 accent-slate-900 dark:accent-amber-500 rounded shrink-0 cursor-pointer"
                          />
                          <GripVertical className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0 cursor-grab" />
                          <span className="text-xs font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                            {String(index + 1).padStart(2, '0')}.
                          </span>
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {displayName}
                          </span>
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
                              title="Развернуть узел на обломы"
                              onClick={(e) => {
                                e.stopPropagation();
                                unpackCompositeElement(parentId, index, el);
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
                            className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-30 rounded cursor-pointer"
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
                            className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-30 rounded cursor-pointer"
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
                            className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded cursor-pointer"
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
                            className="p-1 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Parameter Inputs */}
                      <div className="grid grid-cols-2 gap-2">
                        {Object.entries(el.args).map(([key, val]) => {
                          if (typeof val === 'boolean' || key === 'left') {
                            const checked = Boolean(val);
                            return (
                              <label
                                key={key}
                                className="col-span-1 flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) =>
                                    updateElementArg(el.id, key, e.target.checked)
                                  }
                                  className="w-3.5 h-3.5 accent-slate-900 dark:accent-amber-500"
                                />
                                <span className="font-mono text-[11px]">left</span>
                              </label>
                            );
                          }

                          if (key === 'quarter') {
                            return (
                              <div key={key} className="flex items-center gap-1.5">
                                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 w-14 shrink-0">
                                  quarter
                                </span>
                                <select
                                  value={Number(val) || 1}
                                  onChange={(e) =>
                                    updateElementArg(el.id, key, e.target.value)
                                  }
                                  className="flex-1 px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded focus:outline-none focus:border-slate-400 dark:focus:border-slate-500"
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
                                className="text-[11px] font-mono text-slate-500 dark:text-slate-400 w-[76px] shrink-0 truncate"
                              >
                                {key}
                              </span>
                              <div className="flex-1 flex items-center bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded focus-within:border-slate-400 dark:focus-within:border-slate-500">
                                <ParamNumberInput
                                  value={displayedVal}
                                  onCommit={(raw) => updateElementArg(el.id, key, raw)}
                                  className="w-full px-2 py-1 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 bg-transparent focus:outline-none"
                                />
                                {!isDimensionless && (
                                  <span className="pr-2 text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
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
                                setElements((prev) =>
                                  updateElementInTree(prev, el.id, (curr) => ({
                                    ...curr,
                                    args: {
                                      ...curr.args,
                                      top_radius: makePartExpr(x1),
                                      base_radius: makePartExpr(x2),
                                    },
                                  }))
                                );
                              }}
                              className="font-semibold text-amber-800 dark:text-amber-300 hover:text-amber-950 dark:hover:text-amber-100 underline cursor-pointer shrink-0"
                            >
                              Подогнать
                            </button>
                          </div>
                        )}

                      {/* Computed Coordinates Row */}
                      <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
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

                return elements.map((el, index) =>
                  renderElementNode(
                    el,
                    index,
                    null,
                    elements.length,
                    compiled.items[index],
                    0
                  )
                );
              })()
            )}
          </div>
        </section>

        {/* RIGHT COLUMN: Interactive SVG Viewport */}
        <main
          className={
            isCanvasFullscreen
              ? 'fixed inset-0 z-40 bg-white dark:bg-slate-950 flex flex-col min-w-0'
              : 'flex-1 flex flex-col min-w-0 min-h-[480px]'
          }
        >
          {/* Viewport Action Header */}
          <div className="px-4 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            {/* Control Dimensions */}
            <div className="flex flex-wrap items-center gap-5 text-xs">
              <div>
                <span className="text-slate-500 dark:text-slate-400">Общая высота (∑ΔY): </span>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {formatNum(totalHeightParts)} п.
                </span>
                <span className="text-slate-400 dark:text-slate-600 mx-1">·</span>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {formatModulesAndParts(totalHeightParts, moduleParts)} ({formatNum(compiled.totalHeight)} мм)
                </span>
              </div>

              <div>
                <span className="text-slate-500 dark:text-slate-400">Макс. выступ (Xₘₐₓ): </span>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {formatNum(maxXParts)} п.
                </span>
                <span className="text-slate-400 dark:text-slate-600 mx-1">·</span>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {formatNum(compiled.maxX)} мм
                </span>
              </div>
            </div>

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
                    ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200 hover:bg-amber-200 dark:hover:bg-amber-900/70'
                    : 'text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700'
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
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md transition-colors flex items-center gap-1.5 cursor-pointer"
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
                className="px-3 py-1.5 text-xs font-semibold text-white dark:text-slate-950 bg-slate-900 dark:bg-amber-500 hover:bg-slate-800 dark:hover:bg-amber-400 disabled:opacity-40 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Скачать .DXF</span>
              </button>

              <button
                type="button"
                onClick={() => setExportJsonModalOpen(true)}
                disabled={elements.length === 0}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Braces className="w-3.5 h-3.5" />
                <span>Экспорт JSON</span>
              </button>
            </div>
          </div>

          {/* SVG Drawing Canvas */}
          <div
            className={`relative flex-1 overflow-hidden select-none ${
              isDarkCanvas ? 'bg-[#0B1120]' : 'bg-[#FAFBFD]'
            }`}
          >
            <svg
              ref={svgRef}
              onWheel={handleWheel}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerLeave={handlePointerUp}
              onClick={() => {
                if (!didPanDragRef.current) {
                  setSelectedId(null);
                  setSelectionAnchorId(null);
                  setSelectedGroupIds([]);
                }
              }}
              className={`w-full h-full ${isPanning ? 'cursor-grabbing' : 'cursor-grab'}`}
            >
              <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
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
                      gridConfig.majorStepMm * zoom < 48 ? idx % 2 === 0 : true
                    )
                    .map((gx) => (
                      <text
                        key={`tx-${gx}`}
                        x={gx + 3 / zoom}
                        y={-5 / zoom}
                        fill={gridPalette.label}
                        fillOpacity={gridPalette.labelOpacity}
                        fontSize={10 / zoom}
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
                      gridConfig.majorStepMm * zoom < 32 ? idx % 2 === 0 : true
                    )
                    .map((gy) => (
                      <text
                        key={`ty-${gy}`}
                        x={-6 / zoom}
                        y={gy + 3 / zoom}
                        textAnchor="end"
                        fill={gridPalette.label}
                        fillOpacity={gridPalette.labelOpacity}
                        fontSize={10 / zoom}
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
                    stroke={isDarkCanvas ? '#64748B' : '#94A3B8'}
                    strokeWidth={1.5 / zoom}
                    strokeDasharray={`${5 / zoom} ${3 / zoom}`}
                  />
                )}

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
                        return (
                          <path
                            key={leaf.instanceId}
                            d={leaf.svgPath}
                            fill="none"
                            stroke={
                              isHighlighted
                                ? '#F59E0B'
                                : isDarkCanvas
                                  ? '#38BDF8'
                                  : '#0F172A'
                            }
                            strokeWidth={(isHighlighted ? 3.5 : 2) / zoom}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="cursor-pointer"
                            onMouseEnter={() => setHoveredId(leaf.instanceId)}
                            onMouseLeave={() => setHoveredId(null)}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleElementClick(leaf.instanceId, {
                                ctrlOrMeta: e.ctrlKey || e.metaKey,
                                shiftKey: e.shiftKey,
                              });
                            }}
                          />
                        );
                      })}

                      {/* Junction Node Markers */}
                      {leaves.map(({ leaf }, idx) => {
                        const ptX = leaf.end.x;
                        const ptY = -leaf.end.y;
                        const isStep = leaf.isHorizontalStep;
                        const isLast = idx === leaves.length - 1;
                        return (
                          <g key={`node-${leaf.instanceId}`}>
                            {idx === 0 && (
                              <circle
                                cx={leaf.start.x}
                                cy={-leaf.start.y}
                                r={4.2 / zoom}
                                fill="#EF4444"
                                stroke={isDarkCanvas ? '#0B1120' : '#FFFFFF'}
                                strokeWidth={1.5 / zoom}
                                onMouseEnter={() =>
                                  setHoveredJunction({
                                    x: leaf.start.x,
                                    y: leaf.start.y,
                                    label: `Старт (${formatNum(leaf.start.x / partMm)}, ${formatNum(leaf.start.y / partMm)}) п.`,
                                  })
                                }
                                onMouseLeave={() => setHoveredJunction(null)}
                              />
                            )}
                            <circle
                              cx={ptX}
                              cy={ptY}
                              r={(isLast ? 4.2 : 3.4) / zoom}
                              fill={isLast ? '#EF4444' : isStep ? '#F59E0B' : '#22C55E'}
                              stroke={isDarkCanvas ? '#0B1120' : '#FFFFFF'}
                              strokeWidth={1.2 / zoom}
                              onMouseEnter={() =>
                                setHoveredJunction({
                                  x: leaf.end.x,
                                  y: leaf.end.y,
                                  label: `Узел ${idx + 1}: (${formatNum(leaf.end.x / partMm)}, ${formatNum(leaf.end.y / partMm)}) п. · ${formatNum(leaf.end.x)} мм`,
                                })
                              }
                              onMouseLeave={() => setHoveredJunction(null)}
                            />
                          </g>
                        );
                      })}
                    </>
                  );
                })()}
              </g>
            </svg>

            {/* Axis Legend & Junction Tooltip */}
            <div className="absolute top-3 left-3 flex flex-col gap-1.5 pointer-events-none">
              <div
                className={`px-2.5 py-1 rounded text-[11px] font-mono tabular-nums ${
                  isDarkCanvas
                    ? 'bg-slate-900/90 text-slate-300 border border-slate-800'
                    : 'bg-white/90 text-slate-700 border border-slate-200'
                }`}
              >
                Ось X = 0 · Сетка: {gridConfig.minorStepDisplay} / осн. {gridConfig.majorStepDisplay}
              </div>
              {hoveredJunction && (
                <div className="px-2.5 py-1 rounded text-[11px] font-mono tabular-nums bg-slate-900 text-amber-300 border border-slate-700">
                  {hoveredJunction.label}
                </div>
              )}
            </div>

            {/* Canvas Grid Settings ("Настройки") Button & Popover */}
            <div
              ref={canvasSettingsRef}
              className="absolute top-3 right-3 z-20 flex flex-col items-end"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setCanvasSettingsOpen((prev) => !prev);
                }}
                className={`px-3 py-1.5 rounded-md border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                  canvasSettingsOpen
                    ? 'bg-amber-500 text-slate-950 border-amber-500 font-semibold'
                    : isDarkCanvas
                      ? 'bg-slate-900/95 border-slate-700 text-slate-200 hover:bg-slate-800'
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
                      ? 'bg-slate-900/95 border-slate-700 text-slate-200'
                      : 'bg-white/95 border-slate-200 text-slate-800'
                  }`}
                >
                  <div
                    className={`flex items-center justify-between border-b pb-2 ${
                      isDarkCanvas ? 'border-slate-800' : 'border-slate-200'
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
                      className="p-1 rounded hover:bg-slate-500/20 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Grid Units */}
                  <div className="flex items-center justify-between gap-2">
                    <span className={isDarkCanvas ? 'text-slate-400' : 'text-slate-600'}>
                      Единицы сетки
                    </span>
                    <div
                      className={`flex p-0.5 rounded-md ${
                        isDarkCanvas ? 'bg-slate-800' : 'bg-slate-100'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleGridUnitChange('parts')}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                          gridUnit === 'parts'
                            ? isDarkCanvas
                              ? 'bg-slate-700 text-white'
                              : 'bg-white text-slate-900 shadow-xs'
                            : isDarkCanvas
                              ? 'text-slate-400 hover:text-slate-200'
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
                              ? 'bg-slate-700 text-white'
                              : 'bg-white text-slate-900 shadow-xs'
                            : isDarkCanvas
                              ? 'text-slate-400 hover:text-slate-200'
                              : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        мм
                      </button>
                    </div>
                  </div>

                  {/* Step & Presets */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className={isDarkCanvas ? 'text-slate-400' : 'text-slate-600'}>
                        Шаг сетки
                      </span>
                      <button
                        type="button"
                        onClick={() => setGridStepMode('auto')}
                        className={`px-2 py-0.5 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
                          gridStepMode === 'auto'
                            ? 'bg-amber-500 text-slate-950 border-amber-500 font-semibold'
                            : isDarkCanvas
                              ? 'bg-slate-800 text-slate-300 border-slate-700 hover:border-slate-500'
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
                                  ? 'bg-slate-800 text-slate-300 border-slate-700 hover:border-slate-500'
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
                            ? 'bg-slate-800 border-slate-700'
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
                        <span className="pr-1.5 text-[10px] text-slate-400">
                          {gridUnit === 'mm' ? 'мм' : 'п.'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Coordinate Grid Brightness */}
                  <div
                    className={`space-y-1.5 pt-2 border-t ${
                      isDarkCanvas ? 'border-slate-800' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className={isDarkCanvas ? 'text-slate-400' : 'text-slate-600'}>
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
                              ? 'bg-amber-500 text-slate-950 border-amber-500 font-semibold'
                              : isDarkCanvas
                                ? 'bg-slate-800 text-slate-300 border-slate-700 hover:border-slate-500'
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
                        ? 'border-slate-800 text-slate-400'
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

            {/* Zoom / Fit Controls */}
            <div
              className={`absolute bottom-4 right-4 flex items-center gap-1 p-1 rounded-md border ${
                isDarkCanvas
                  ? 'bg-slate-900/95 border-slate-800 text-slate-200'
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
                onClick={fitToScreen}
                className="px-2.5 py-1.5 text-xs font-medium hover:bg-slate-500/15 rounded flex items-center gap-1.5 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Вписать в экран</span>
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
            </div>
          </div>
        </main>
      </div>

      {/* Modal: Import JSON */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-full max-w-xl p-5 space-y-4 shadow-lg">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Импорт узлов в формате parts.json
              </h3>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="p-1 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400">
              Вставьте JSON-объект с описанием обломов (`level: 0`) или составных узлов (`level: 1+`), чтобы добавить их в левую панель библиотеки.
            </p>

            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={10}
              placeholder='{"moj_karniz": {"level": 1, "args": ["part"], "parts": [...]}}'
              className="w-full p-3 text-xs font-mono bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-800 rounded-md focus:outline-none focus:border-slate-400 dark:focus:border-slate-600"
            />

            {importError && (
              <p className="text-xs text-red-600 dark:text-red-400 font-medium">{importError}</p>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={handleImportJson}
                className="px-4 py-2 text-xs font-semibold text-white dark:text-slate-950 bg-slate-900 dark:bg-amber-500 hover:bg-slate-800 dark:hover:bg-amber-400 rounded-md cursor-pointer"
              >
                Добавить в библиотеку
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Export JSON */}
      {exportJsonModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-full max-w-xl p-5 space-y-4 shadow-lg">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Экспорт в формат parts.json
              </h3>
              <button
                type="button"
                onClick={() => setExportJsonModalOpen(false)}
                className="p-1 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <pre className="max-h-96 overflow-auto p-3 text-xs font-mono bg-slate-950 text-slate-100 border border-slate-800 rounded-md">
              {generatedPartsJson}
            </pre>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(generatedPartsJson);
                  setCopiedJson(true);
                  setTimeout(() => setCopiedJson(false), 1800);
                }}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md flex items-center gap-1.5 cursor-pointer"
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
              <button
                type="button"
                onClick={handleDownloadJsonFile}
                className="px-4 py-2 text-xs font-semibold text-white dark:text-slate-950 bg-slate-900 dark:bg-amber-500 hover:bg-slate-800 dark:hover:bg-amber-400 rounded-md flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Скачать .JSON</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
