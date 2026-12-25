'use client';

import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ConstructorElement } from '@/lib/cad-engine';
import type { InsertPositionMode } from '@/lib/element-tree';
import {
  DEFAULT_CANVAS_FONT_SCALE,
  type GridStepMode,
  type GridUnit,
} from '@/lib/grid';
import {
  DEFAULT_PARTS_DATASET,
  type ElementSourceInfo,
  type PartsDataset,
} from '@/lib/parts-library';
import type { SplineNode } from '@/lib/bezier-spline';
import type { ConstructionMethodSpec } from '@/lib/primitive-methods';
import type { AnalysisReport } from '@/lib/primitive-analyzer';
import type { UnderlayState } from '@/lib/primitive-project';
import type { DrawingAnchorRef } from '@/lib/anchor-point';
import type { ExportQuality } from '@/lib/three-d/lod';
import type {
  OpeningAnchorMode,
  OpeningPathKind,
  PedimentSlopedDripSpec,
  PedimentTympanumSpec,
} from '@/lib/three-d/tessellate';
import {
  DEFAULT_COMPOSITION_TEMPLATES,
  parseCompositionJson,
  serializeCompositionJson,
  serializeCompositionsBundleJson,
  type CompositionPathCurveSpec,
  type SavedComposition,
} from '@/lib/composition';
import {
  PROJECT_FORMAT_ID,
  PROJECT_SCHEMA_VERSION,
  cloneProjectSnapshot,
  exportProjectZip,
  getProjectStorageAdapter,
  importProjectZip,
  makeProjectId,
  parseProjectJson,
  sanitizeProjectFileName,
  serializeProjectJson,
  triggerBinaryDownload,
  type OrdoLabProjectMeta,
  type OrdoLabProjectSnapshot,
  type OrdoLabProjectSummary,
  type OrdoLabProjectVersion,
  type ProjectStorageAdapter,
} from '@/lib/project-storage';

export type ProjectSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export type UnitMode = 'parts' | 'mm';
export type ViewportTheme = 'light' | 'dark';

export type ThreeDOperator =
  | 'extrude'
  | 'sweep'
  | 'revolve'
  | 'loft'
  | 'hybrid'
  | 'square'
  | 'pediment'
  | 'opening';
export type ThreeDProjectionMode = 'orthographic' | 'perspective';
export type LightingMode = 'draft' | 'analysis' | 'realistic' | 'pathtraced';
export type LightPreset = 'daylight' | 'studio' | 'antique' | 'shadow_study';
export type PedimentElementPlacement = 'both' | 'top' | 'bottom';

export interface ThreeDCameraPose {
  position: [number, number, number];
  target: [number, number, number];
  projectionMode?: ThreeDProjectionMode;
  orthoHalfHeight?: number;
  label?: string;
}

export interface ThreeDExportSettings {
  quality: ExportQuality;
  chordErrorMm: number;
  texelDensityPxPerMeter: 1024 | 2048 | 4096;
  includeLods: boolean;
  includeAO: boolean;
  format: 'glb' | 'stl';
}

export interface SweepPathItemState {
  id: string;
  name: string;
  kind: 'segment' | 'polyline' | 'curve' | 'circle';
  color: string;
  points: Array<{ x: number; y: number; z: number }>;
  /** Preserved exact analytical curve geometry so curves remain smooth in 3D */
  curveSpec?: CompositionPathCurveSpec;
  closed: boolean;
  /** null = active drafting profile (from 2D drawing / top-level selector), otherwise a key in session dataset */
  profileKey: string | null;
  /** Whether a profile contour is bound to this path (false = bare path only) */
  profileAttached?: boolean;
  /** Whether the bound profile is actively swept into a 3D surface along this path */
  sweepEnabled?: boolean;
  offsetXMm: number;
  offsetYMm: number;
  angleDeg: number;
  anchorMode?: OpeningAnchorMode;
  mirrorProfile?: boolean;
  visible: boolean;
}

export interface ThreeDSessionState {
  operator: ThreeDOperator;
  selectedAssemblyId: string | null;
  displayUnit: 'parts' | 'modules' | 'mm';
  showSourceProfile: boolean;
  showOutline: boolean;
  projectionMode: ThreeDProjectionMode;
  surfaceOpacity: number;
  extrude: {
    depthMm: number;
    direction: 'positive' | 'negative' | 'both';
  };
  sweep: {
    pathKind: 'line' | 'arc' | 'custom' | 'composition';
    lengthMm: number;
    radiusMm: number;
    angleDeg: number;
    orient: 'tangent' | 'fixed';
    alignPathToAnchor: boolean;
    customPoints: Array<{ x: number; y: number; z: number }>;
    compositionName: string | null;
    compositionPaths: SweepPathItemState[];
    selectedPathId: string | null;
    primaryPathHidden: boolean;
    profileAnchorMode?: OpeningAnchorMode;
    profileOffsetXMm?: number;
    profileOffsetYMm?: number;
    profileRotationDeg?: number;
    mirrorProfile?: boolean;
  };
  revolve: {
    angleDeg: number;
    closed: boolean;
    axisOffsetMm: number;
  };
  loft: {
    spanMm: number;
    closed: boolean;
    smooth: boolean;
    axis: 'z' | 'y';
    extraProfileKeys: string[];
  };
  hybrid: {
    defaultMode: 'revolve' | 'sweep' | 'square';
    elementModes: Record<string, 'revolve' | 'sweep' | 'square'>;
    revolveAngleDeg: number;
    revolveClosed: boolean;
    revolveAxisOffsetMm: number;
    sweepPathKind: 'line' | 'arc' | 'custom';
    sweepLengthMm: number;
    sweepCentered: boolean;
    sweepRadiusMm: number;
    sweepAngleDeg: number;
    sweepOrient: 'tangent' | 'fixed';
    sweepCustomPoints: Array<{ x: number; y: number; z: number }>;
    profileAnchorMode?: OpeningAnchorMode;
    profileOffsetXMm?: number;
    profileOffsetYMm?: number;
    profileRotationDeg?: number;
    mirrorProfile?: boolean;
  };
  square: {
    closed: boolean;
  };
  pediment: {
    widthMm: number;
    angleDeg: number;
    moldingMode: 'denticular' | 'mutular';
    jointMode: 'vignola' | 'mitre';
    returnDepthMm: number;
    elementPlacements: Record<string, PedimentElementPlacement>;
    tympanums: PedimentTympanumSpec[];
    slopedDrips: PedimentSlopedDripSpec[];
  };
  opening: {
    pathKind: OpeningPathKind;
    widthMm: number;
    heightMm: number;
    archRiseMm: number;
    customPoints: Array<{ x: number; y: number; z: number }>;
    closedPath: boolean;
    profileDepthMm: number | null;
    profileWidthMm: number | null;
    lockProportions: boolean;
    rotationDeg: number;
    mirrorProfile: boolean;
    anchorMode: OpeningAnchorMode;
    alignPathToAnchor: boolean;
    offsetOutwardMm: number;
    offsetZMm: number;
    sandrikElementIds: string[];
    sillElementIds: string[];
    sillOverhangMm: number;
    sillOffsetYMm: number;
  };
  lightingMode: LightingMode;
  lightPreset: LightPreset;
  lightParams: {
    intensity: number;
    azimuthDeg: number;
    elevationDeg: number;
    shadowSoftness: number;
    exposure: number;
    ambient: number;
  };
  economyMode: boolean;
  mobileMode: boolean;
  autoLod: boolean;
  manualLod: 'auto' | 'near' | 'mid' | 'far';
  showAxes: boolean;
  showGrid: boolean;
  cameraSlots: [
    ThreeDCameraPose | null,
    ThreeDCameraPose | null,
    ThreeDCameraPose | null,
    ThreeDCameraPose | null,
  ];
  activeCameraSlot: number | null;
  exportSettings: ThreeDExportSettings;
}

export const DEFAULT_THREE_D_STATE: ThreeDSessionState = {
  operator: 'extrude',
  selectedAssemblyId: null,
  displayUnit: 'parts',
  showSourceProfile: true,
  showOutline: false,
  projectionMode: 'perspective',
  surfaceOpacity: 1,
  extrude: {
    depthMm: 220,
    direction: 'both',
  },
  sweep: {
    pathKind: 'arc',
    lengthMm: 240,
    radiusMm: 220,
    angleDeg: 90,
    orient: 'tangent',
    alignPathToAnchor: false,
    customPoints: [
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 120 },
      { x: 110, y: 0, z: 220 },
      { x: 240, y: 0, z: 220 },
    ],
    compositionName: null,
    compositionPaths: [],
    selectedPathId: null,
    primaryPathHidden: false,
  },
  revolve: {
    angleDeg: 360,
    closed: true,
    axisOffsetMm: 0,
  },
  loft: {
    spanMm: 260,
    closed: false,
    smooth: true,
    axis: 'z',
    extraProfileKeys: [],
  },
  hybrid: {
    defaultMode: 'revolve',
    elementModes: {},
    revolveAngleDeg: 360,
    revolveClosed: true,
    revolveAxisOffsetMm: 0,
    sweepPathKind: 'line',
    sweepLengthMm: 260,
    sweepCentered: true,
    sweepRadiusMm: 220,
    sweepAngleDeg: 90,
    sweepOrient: 'tangent',
    sweepCustomPoints: [
      { x: 0, y: 0, z: -120 },
      { x: 0, y: 0, z: 120 },
      { x: 160, y: 0, z: 120 },
    ],
  },
  square: {
    closed: true,
  },
  pediment: {
    widthMm: 1600,
    angleDeg: 22.5,
    moldingMode: 'denticular',
    jointMode: 'mitre',
    returnDepthMm: 220,
    elementPlacements: {},
    tympanums: [],
    slopedDrips: [],
  },
  opening: {
    pathKind: 'u_vertical',
    widthMm: 900,
    heightMm: 1500,
    archRiseMm: 450,
    customPoints: [
      { x: -450, y: 0, z: 0 },
      { x: -450, y: 1500, z: 0 },
      { x: 450, y: 1500, z: 0 },
      { x: 450, y: 0, z: 0 },
    ],
    closedPath: false,
    profileDepthMm: null,
    profileWidthMm: null,
    lockProportions: true,
    rotationDeg: 0,
    mirrorProfile: false,
    anchorMode: 'inner',
    alignPathToAnchor: false,
    offsetOutwardMm: 0,
    offsetZMm: 0,
    sandrikElementIds: [],
    sillElementIds: [],
    sillOverhangMm: 50,
    sillOffsetYMm: 0,
  },
  lightingMode: 'realistic',
  lightPreset: 'daylight',
  lightParams: {
    intensity: 2.2,
    azimuthDeg: 42,
    elevationDeg: 52,
    shadowSoftness: 2.0,
    exposure: 1.05,
    ambient: 0.45,
  },
  economyMode: false,
  mobileMode: false,
  autoLod: true,
  manualLod: 'auto',
  showAxes: true,
  showGrid: true,
  cameraSlots: [null, null, null, null],
  activeCameraSlot: null,
  exportSettings: {
    quality: 'high',
    chordErrorMm: 0.5,
    texelDensityPxPerMeter: 2048,
    includeLods: false,
    includeAO: false,
    format: 'glb',
  },
};

export interface DrawingSnapshot {
  elements: ConstructorElement[];
  profileName: string;
  partMm: number;
  moduleParts: 12 | 18;
  startXParts: number;
  closeContour: boolean;
  anchorPoint?: DrawingAnchorRef | null;
}

export interface DrawingHistoryState {
  past: DrawingSnapshot[];
  present: DrawingSnapshot;
  future: DrawingSnapshot[];
  lastEditMeta: { key: string; time: number } | null;
}

export const PRESET_TUSCAN_PEDESTAL: {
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

interface CadSessionContextValue {
  dataset: PartsDataset;
  setDataset: React.Dispatch<React.SetStateAction<PartsDataset>>;
  history: DrawingHistoryState;
  setHistory: React.Dispatch<React.SetStateAction<DrawingHistoryState>>;
  scaleSizeTarget: 'part' | 'module';
  setScaleSizeTarget: React.Dispatch<React.SetStateAction<'part' | 'module'>>;
  unitMode: UnitMode;
  setUnitMode: React.Dispatch<React.SetStateAction<UnitMode>>;
  librarySearch: string;
  setLibrarySearch: React.Dispatch<React.SetStateAction<string>>;
  collapsedSections: Record<string, boolean>;
  setCollapsedSections: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  drawingSettingsCollapsed: boolean;
  setDrawingSettingsCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  selectedId: string | null;
  setSelectedId: React.Dispatch<React.SetStateAction<string | null>>;
  selectionAnchorId: string | null;
  setSelectionAnchorId: React.Dispatch<React.SetStateAction<string | null>>;
  insertPosition: InsertPositionMode;
  setInsertPosition: React.Dispatch<React.SetStateAction<InsertPositionMode>>;
  selectedGroupIds: string[];
  setSelectedGroupIds: React.Dispatch<React.SetStateAction<string[]>>;
  viewportTheme: ViewportTheme;
  setViewportTheme: React.Dispatch<React.SetStateAction<ViewportTheme>>;
  gridUnit: GridUnit;
  setGridUnit: React.Dispatch<React.SetStateAction<GridUnit>>;
  gridStepMode: GridStepMode;
  setGridStepMode: React.Dispatch<React.SetStateAction<GridStepMode>>;
  gridCustomStep: number;
  setGridCustomStep: React.Dispatch<React.SetStateAction<number>>;
  gridBrightness: number;
  setGridBrightness: React.Dispatch<React.SetStateAction<number>>;
  canvasFontScale: number;
  setCanvasFontScale: React.Dispatch<React.SetStateAction<number>>;
  showRulers: boolean;
  setShowRulers: React.Dispatch<React.SetStateAction<boolean>>;
  showChessboard: boolean;
  setShowChessboard: React.Dispatch<React.SetStateAction<boolean>>;
  zoom: number;
  setZoom: React.Dispatch<React.SetStateAction<number>>;
  pan: { x: number; y: number };
  setPan: React.Dispatch<React.SetStateAction<{ x: number; y: number }>>;
  hasInitialFit: boolean;
  setHasInitialFit: React.Dispatch<React.SetStateAction<boolean>>;
  leftColWidth: number;
  setLeftColWidth: React.Dispatch<React.SetStateAction<number>>;
  centerColWidth: number;
  setCenterColWidth: React.Dispatch<React.SetStateAction<number>>;
  customConstructionMethods: ConstructionMethodSpec[];
  setCustomConstructionMethods: React.Dispatch<
    React.SetStateAction<ConstructionMethodSpec[]>
  >;
  methodSourceOverrides: Record<string, ElementSourceInfo | null>;
  setMethodSourceOverrides: React.Dispatch<
    React.SetStateAction<Record<string, ElementSourceInfo | null>>
  >;
  primitiveSplineNodes: SplineNode[];
  setPrimitiveSplineNodes: React.Dispatch<React.SetStateAction<SplineNode[]>>;
  primitiveUnderlay: UnderlayState | null;
  setPrimitiveUnderlay: React.Dispatch<React.SetStateAction<UnderlayState | null>>;
  primitiveReport: AnalysisReport | null;
  setPrimitiveReport: React.Dispatch<React.SetStateAction<AnalysisReport | null>>;
  threeDState: ThreeDSessionState;
  setThreeDState: React.Dispatch<React.SetStateAction<ThreeDSessionState>>;
  savedCompositions: SavedComposition[];
  setSavedCompositions: React.Dispatch<React.SetStateAction<SavedComposition[]>>;
  activeComposition: SavedComposition;
  setActiveComposition: React.Dispatch<React.SetStateAction<SavedComposition>>;
  projectMeta: OrdoLabProjectMeta;
  projectList: OrdoLabProjectSummary[];
  projectVersions: OrdoLabProjectVersion[];
  projectSaveStatus: ProjectSaveStatus;
  projectLastSavedAt: string | null;
  projectStorageBackend: 'indexeddb' | 'memory';
  buildProjectSnapshot: () => OrdoLabProjectSnapshot;
  updateProjectMeta: (patch: Partial<Omit<OrdoLabProjectMeta, 'id' | 'createdAt'>>) => void;
  createNewProject: (name: string) => Promise<void>;
  switchProject: (projectId: string) => Promise<void>;
  duplicateProject: (projectId: string) => Promise<OrdoLabProjectMeta | null>;
  deleteProject: (projectId: string) => Promise<void>;
  saveProjectVersion: (label: string, kind?: 'auto' | 'manual') => Promise<void>;
  restoreProjectVersion: (versionId: string) => Promise<void>;
  deleteProjectVersion: (versionId: string) => Promise<void>;
  exportProjectAsJson: () => void;
  exportProjectAsZip: () => Promise<void>;
  importProjectFromFile: (
    file: File
  ) => Promise<{ ok: boolean; name?: string; error?: string }>;
}

const CadSessionContext = createContext<CadSessionContextValue | null>(null);

export default function CadSessionProvider({
  children,
  storageAdapter,
}: {
  children: React.ReactNode;
  storageAdapter?: ProjectStorageAdapter;
}) {
  const [dataset, setDataset] = useState<PartsDataset>(DEFAULT_PARTS_DATASET);
  const [history, setHistory] = useState<DrawingHistoryState>(() => ({
    past: [],
    present: {
      elements: PRESET_TUSCAN_PEDESTAL.elements,
      profileName: PRESET_TUSCAN_PEDESTAL.name,
      partMm: 10,
      moduleParts: 12,
      startXParts: PRESET_TUSCAN_PEDESTAL.startXParts,
      closeContour: PRESET_TUSCAN_PEDESTAL.close,
      anchorPoint: {
        elementId: PRESET_TUSCAN_PEDESTAL.elements[0].id,
        edge: 'start',
      },
    },
    future: [],
    lastEditMeta: null,
  }));
  const [scaleSizeTarget, setScaleSizeTarget] = useState<'part' | 'module'>('part');
  const [unitMode, setUnitMode] = useState<UnitMode>('parts');
  const [librarySearch, setLibrarySearch] = useState<string>('');
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [drawingSettingsCollapsed, setDrawingSettingsCollapsed] = useState<boolean>(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null);
  const [insertPosition, setInsertPosition] = useState<InsertPositionMode>('bottom');
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [viewportTheme, setViewportTheme] = useState<ViewportTheme>('dark');
  const [gridUnit, setGridUnit] = useState<GridUnit>('parts');
  const [gridStepMode, setGridStepMode] = useState<GridStepMode>('auto');
  const [gridCustomStep, setGridCustomStep] = useState<number>(1);
  const [gridBrightness, setGridBrightness] = useState<number>(100);
  const [canvasFontScale, setCanvasFontScale] = useState<number>(
    DEFAULT_CANVAS_FONT_SCALE
  );
  const [showRulers, setShowRulers] = useState<boolean>(true);
  const [showChessboard, setShowChessboard] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [hasInitialFit, setHasInitialFit] = useState<boolean>(false);
  const [leftColWidth, setLeftColWidth] = useState<number>(310);
  const [centerColWidth, setCenterColWidth] = useState<number>(460);
  const [customConstructionMethods, setCustomConstructionMethods] = useState<
    ConstructionMethodSpec[]
  >([]);
  const [methodSourceOverrides, setMethodSourceOverrides] = useState<
    Record<string, ElementSourceInfo | null>
  >({});
  const [primitiveSplineNodes, setPrimitiveSplineNodes] = useState<SplineNode[]>([]);
  const [primitiveUnderlay, setPrimitiveUnderlay] =
    useState<UnderlayState | null>(null);
  const [primitiveReport, setPrimitiveReport] = useState<AnalysisReport | null>(
    null
  );
  const [threeDState, setThreeDState] = useState<ThreeDSessionState>(
    DEFAULT_THREE_D_STATE
  );
  const [savedCompositions, setSavedCompositions] = useState<SavedComposition[]>(
    () =>
      DEFAULT_COMPOSITION_TEMPLATES.map((tpl) => ({
        ...tpl,
        primitives: tpl.primitives.map((p) => ({ ...p })),
        groups: tpl.groups.map((g) => ({ ...g })),
      }))
  );
  const [activeComposition, setActiveComposition] = useState<SavedComposition>(
    () => ({
      ...DEFAULT_COMPOSITION_TEMPLATES[0],
      id: 'comp-workspace-active',
      primitives: DEFAULT_COMPOSITION_TEMPLATES[0].primitives.map((p) => ({
        ...p,
      })),
      groups: DEFAULT_COMPOSITION_TEMPLATES[0].groups.map((g) => ({ ...g })),
    })
  );
  const compositionsHydratedRef = useRef(false);
  const projectHydratedRef = useRef(false);
  const lastAutoVersionAtRef = useRef<number>(0);
  const userEditedBeforeHydrationRef = useRef(false);
  const adapter = useMemo(
    () => storageAdapter ?? getProjectStorageAdapter(),
    [storageAdapter]
  );

  const [projectMeta, setProjectMeta] = useState<OrdoLabProjectMeta>(() => {
    const now = new Date().toISOString();
    return {
      id: 'proj-default',
      name: 'Тосканский ордер (основной)',
      description: 'Рабочий проект OrdoLab: библиотека примитивов, профиль, композиции и настройки 3D.',
      tags: ['ордер', 'тосканский'],
      sources: null,
      createdAt: now,
      updatedAt: now,
    };
  });
  const [projectList, setProjectList] = useState<OrdoLabProjectSummary[]>([]);
  const [projectVersions, setProjectVersions] = useState<OrdoLabProjectVersion[]>([]);
  const [projectSaveStatus, setProjectSaveStatus] = useState<ProjectSaveStatus>('idle');
  const [projectLastSavedAt, setProjectLastSavedAt] = useState<string | null>(null);

  const buildProjectSnapshot = useMemo(() => {
    return (): OrdoLabProjectSnapshot => ({
      format: PROJECT_FORMAT_ID,
      schemaVersion: PROJECT_SCHEMA_VERSION,
      meta: { ...projectMeta },
      library: {
        dataset,
        customConstructionMethods,
        methodSourceOverrides,
      },
      profile: {
        drawing: history.present,
        unitMode,
        scaleSizeTarget,
      },
      compositions: {
        savedCompositions,
        activeComposition,
      },
      threeDState,
      primitiveState: {
        splineNodes: primitiveSplineNodes,
        underlay: primitiveUnderlay,
      },
    });
  }, [
    activeComposition,
    customConstructionMethods,
    dataset,
    history.present,
    methodSourceOverrides,
    primitiveSplineNodes,
    primitiveUnderlay,
    projectMeta,
    savedCompositions,
    scaleSizeTarget,
    threeDState,
    unitMode,
  ]);

  const applyProjectSnapshot = React.useCallback((snap: OrdoLabProjectSnapshot) => {
    const cloned = cloneProjectSnapshot(snap);
    setProjectMeta(cloned.meta);
    setDataset(cloned.library.dataset);
    setCustomConstructionMethods(cloned.library.customConstructionMethods);
    setMethodSourceOverrides(cloned.library.methodSourceOverrides);
    setHistory({
      past: [],
      present: cloned.profile.drawing,
      future: [],
      lastEditMeta: null,
    });
    setUnitMode(cloned.profile.unitMode);
    setScaleSizeTarget(cloned.profile.scaleSizeTarget);
    setSavedCompositions(cloned.compositions.savedCompositions);
    setActiveComposition(cloned.compositions.activeComposition);
    setThreeDState(cloned.threeDState);
    setPrimitiveSplineNodes(cloned.primitiveState.splineNodes);
    setPrimitiveUnderlay(cloned.primitiveState.underlay);
    setHasInitialFit(false);
    setSelectedId(null);
    setSelectionAnchorId(null);
    setSelectedGroupIds([]);
  }, []);

  const refreshProjectLists = React.useCallback(
    async (activeId: string) => {
      const [list, vers] = await Promise.all([
        adapter.listProjects(),
        adapter.listVersions(activeId),
      ]);
      setProjectList(list);
      setProjectVersions(vers);
    },
    [adapter]
  );

  // Hydrate compositions from legacy localStorage & hydrate active project from IndexedDB
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const rawSaved = window.localStorage.getItem('ordolab-saved-compositions-v1');
        if (rawSaved) {
          const parsed = parseCompositionJson(rawSaved);
          if (parsed.compositions.length > 0 && !userEditedBeforeHydrationRef.current) {
            setSavedCompositions(parsed.compositions);
          }
        }
        const rawActive = window.localStorage.getItem('ordolab-active-composition-v1');
        if (rawActive) {
          const parsedActive = parseCompositionJson(rawActive);
          if (parsedActive.compositions[0] && !userEditedBeforeHydrationRef.current) {
            setActiveComposition(parsedActive.compositions[0]);
          }
        }
      } catch {
        // Ignore storage access failures in private/test environments
      } finally {
        compositionsHydratedRef.current = true;
      }

      try {
        const activeId = await adapter.getActiveProjectId();
        if (cancelled) return;
        if (activeId) {
          const existing = await adapter.getProject(activeId);
          if (cancelled) return;
          if (existing && !userEditedBeforeHydrationRef.current) {
            applyProjectSnapshot(existing);
            setProjectLastSavedAt(existing.meta.updatedAt);
            await refreshProjectLists(existing.meta.id);
            projectHydratedRef.current = true;
            setProjectSaveStatus('saved');
            return;
          }
        }
        const seedSnap = buildProjectSnapshot();
        await adapter.saveProject(seedSnap);
        await adapter.setActiveProjectId(seedSnap.meta.id);
        if (!cancelled) {
          setProjectLastSavedAt(seedSnap.meta.updatedAt);
          await refreshProjectLists(seedSnap.meta.id);
          setProjectSaveStatus('saved');
        }
      } catch {
        if (!cancelled) setProjectSaveStatus('error');
      } finally {
        projectHydratedRef.current = true;
      }
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // Run hydration once per adapter mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter]);

  // Debounced autosave into IndexedDB whenever any project slice changes
  useEffect(() => {
    if (!projectHydratedRef.current) {
      userEditedBeforeHydrationRef.current = true;
      return;
    }
    const timer = window.setTimeout(async () => {
      setProjectSaveStatus('saving');
      try {
        const nowIso = new Date().toISOString();
        const snap = buildProjectSnapshot();
        snap.meta = { ...snap.meta, updatedAt: nowIso };
        await adapter.saveProject(snap);
        await adapter.setActiveProjectId(snap.meta.id);

        // Save an automatic version snapshot at most once every 5 minutes
        const nowMs = Date.now();
        if (nowMs - lastAutoVersionAtRef.current >= 5 * 60 * 1000) {
          lastAutoVersionAtRef.current = nowMs;
          await adapter.saveVersion(snap, {
            label: `Автосохранение`,
            kind: 'auto',
          });
        }
        setProjectLastSavedAt(nowIso);
        setProjectSaveStatus('saved');
        await refreshProjectLists(snap.meta.id);
      } catch {
        setProjectSaveStatus('error');
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [
    adapter,
    buildProjectSnapshot,
    refreshProjectLists,
  ]);

  const updateProjectMeta = React.useCallback(
    (patch: Partial<Omit<OrdoLabProjectMeta, 'id' | 'createdAt'>>) => {
      setProjectMeta((prev) => ({
        ...prev,
        ...patch,
        updatedAt: new Date().toISOString(),
      }));
    },
    []
  );

  const createNewProject = React.useCallback(
    async (name: string) => {
      // Persist current project before switching
      const curSnap = buildProjectSnapshot();
      await adapter.saveProject(curSnap);

      const now = new Date().toISOString();
      const newMeta: OrdoLabProjectMeta = {
        id: makeProjectId('proj'),
        name: name.trim() || 'Новый проект',
        description: '',
        tags: [],
        sources: null,
        createdAt: now,
        updatedAt: now,
      };
      const newSnap: OrdoLabProjectSnapshot = {
        format: PROJECT_FORMAT_ID,
        schemaVersion: PROJECT_SCHEMA_VERSION,
        meta: newMeta,
        library: {
          dataset: DEFAULT_PARTS_DATASET,
          customConstructionMethods: [],
          methodSourceOverrides: {},
        },
        profile: {
          drawing: {
            elements: PRESET_TUSCAN_PEDESTAL.elements,
            profileName: PRESET_TUSCAN_PEDESTAL.name,
            partMm: 10,
            moduleParts: 12,
            startXParts: PRESET_TUSCAN_PEDESTAL.startXParts,
            closeContour: PRESET_TUSCAN_PEDESTAL.close,
            anchorPoint: {
              elementId: PRESET_TUSCAN_PEDESTAL.elements[0].id,
              edge: 'start',
            },
          },
          unitMode: 'parts',
          scaleSizeTarget: 'part',
        },
        compositions: {
          savedCompositions: DEFAULT_COMPOSITION_TEMPLATES.map((tpl) => ({
            ...tpl,
            primitives: tpl.primitives.map((p) => ({ ...p })),
            groups: tpl.groups.map((g) => ({ ...g })),
          })),
          activeComposition: {
            ...DEFAULT_COMPOSITION_TEMPLATES[0],
            id: makeProjectId('comp'),
            primitives: DEFAULT_COMPOSITION_TEMPLATES[0].primitives.map((p) => ({ ...p })),
            groups: DEFAULT_COMPOSITION_TEMPLATES[0].groups.map((g) => ({ ...g })),
          },
        },
        threeDState: DEFAULT_THREE_D_STATE,
        primitiveState: { splineNodes: [], underlay: null },
      };
      await adapter.saveProject(newSnap);
      await adapter.saveVersion(newSnap, { label: 'Начальное состояние', kind: 'manual' });
      await adapter.setActiveProjectId(newSnap.meta.id);
      applyProjectSnapshot(newSnap);
      setProjectLastSavedAt(now);
      setProjectSaveStatus('saved');
      await refreshProjectLists(newSnap.meta.id);
    },
    [adapter, applyProjectSnapshot, buildProjectSnapshot, refreshProjectLists]
  );

  const switchProject = React.useCallback(
    async (projectId: string) => {
      const target = await adapter.getProject(projectId);
      if (!target) return;
      await adapter.saveProject(buildProjectSnapshot());
      await adapter.setActiveProjectId(projectId);
      applyProjectSnapshot(target);
      setProjectLastSavedAt(target.meta.updatedAt);
      setProjectSaveStatus('saved');
      await refreshProjectLists(projectId);
    },
    [adapter, applyProjectSnapshot, buildProjectSnapshot, refreshProjectLists]
  );

  const duplicateProject = React.useCallback(
    async (projectId: string): Promise<OrdoLabProjectMeta | null> => {
      const src =
        projectId === projectMeta.id
          ? buildProjectSnapshot()
          : await adapter.getProject(projectId);
      if (!src) return null;
      const now = new Date().toISOString();
      const dup = cloneProjectSnapshot(src);
      dup.meta = {
        ...dup.meta,
        id: makeProjectId('proj'),
        name: `${src.meta.name} (копия)`,
        createdAt: now,
        updatedAt: now,
      };
      await adapter.saveProject(dup);
      await refreshProjectLists(projectMeta.id);
      return dup.meta;
    },
    [adapter, buildProjectSnapshot, projectMeta.id, refreshProjectLists]
  );

  const deleteProject = React.useCallback(
    async (projectId: string) => {
      await adapter.deleteProject(projectId);
      const remaining = await adapter.listProjects();
      if (projectId === projectMeta.id) {
        if (remaining.length > 0) {
          const next = await adapter.getProject(remaining[0].id);
          if (next) {
            await adapter.setActiveProjectId(next.meta.id);
            applyProjectSnapshot(next);
            setProjectLastSavedAt(next.meta.updatedAt);
            await refreshProjectLists(next.meta.id);
            return;
          }
        }
        await createNewProject('Основной проект');
        return;
      }
      await refreshProjectLists(projectMeta.id);
    },
    [adapter, applyProjectSnapshot, createNewProject, projectMeta.id, refreshProjectLists]
  );

  const saveProjectVersion = React.useCallback(
    async (label: string, kind: 'auto' | 'manual' = 'manual') => {
      const snap = buildProjectSnapshot();
      snap.meta = { ...snap.meta, updatedAt: new Date().toISOString(), lastVersionLabel: label };
      await adapter.saveProject(snap);
      await adapter.saveVersion(snap, { label, kind });
      setProjectLastSavedAt(snap.meta.updatedAt);
      setProjectSaveStatus('saved');
      await refreshProjectLists(snap.meta.id);
    },
    [adapter, buildProjectSnapshot, refreshProjectLists]
  );

  const restoreProjectVersion = React.useCallback(
    async (versionId: string) => {
      const target = projectVersions.find((v) => v.versionId === versionId);
      if (!target) return;
      const restored = cloneProjectSnapshot(target.snapshot);
      restored.meta = {
        ...restored.meta,
        updatedAt: new Date().toISOString(),
      };
      await adapter.saveProject(restored);
      applyProjectSnapshot(restored);
      setProjectLastSavedAt(restored.meta.updatedAt);
      setProjectSaveStatus('saved');
      await refreshProjectLists(restored.meta.id);
    },
    [adapter, applyProjectSnapshot, projectVersions, refreshProjectLists]
  );

  const deleteProjectVersion = React.useCallback(
    async (versionId: string) => {
      await adapter.deleteVersion(versionId);
      await refreshProjectLists(projectMeta.id);
    },
    [adapter, projectMeta.id, refreshProjectLists]
  );

  const exportProjectAsJson = React.useCallback(() => {
    const snap = buildProjectSnapshot();
    const json = serializeProjectJson(snap);
    const fileName = sanitizeProjectFileName(snap.meta.name, '.ordolab.json');
    triggerBinaryDownload(json, fileName, 'application/json;charset=utf-8');
  }, [buildProjectSnapshot]);

  const exportProjectAsZip = React.useCallback(async () => {
    const snap = buildProjectSnapshot();
    const zipBytes = await exportProjectZip(snap);
    const copy = new Uint8Array(zipBytes.byteLength);
    copy.set(zipBytes);
    const fileName = sanitizeProjectFileName(snap.meta.name, '.zip');
    triggerBinaryDownload(copy.buffer, fileName, 'application/zip');
  }, [buildProjectSnapshot]);

  const importProjectFromFile = React.useCallback(
    async (
      file: File
    ): Promise<{ ok: boolean; name?: string; error?: string }> => {
      try {
        const lower = file.name.toLowerCase();
        const result = lower.endsWith('.zip')
          ? await importProjectZip(await file.arrayBuffer())
          : parseProjectJson(await file.text());
        if (!result.project) {
          return { ok: false, error: result.error || 'Некорректный файл проекта.' };
        }
        const imported = cloneProjectSnapshot(result.project);
        const now = new Date().toISOString();
        imported.meta = {
          ...imported.meta,
          id: makeProjectId('proj'),
          updatedAt: now,
        };
        await adapter.saveProject(imported);
        await adapter.saveVersion(imported, { label: 'Импорт из файла', kind: 'manual' });
        await adapter.setActiveProjectId(imported.meta.id);
        applyProjectSnapshot(imported);
        setProjectLastSavedAt(now);
        setProjectSaveStatus('saved');
        await refreshProjectLists(imported.meta.id);
        return { ok: true, name: imported.meta.name };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error ? err.message : 'Ошибка импорта файла проекта.',
        };
      }
    },
    [adapter, applyProjectSnapshot, refreshProjectLists]
  );

  useEffect(() => {
    if (!compositionsHydratedRef.current) return;
    try {
      window.localStorage.setItem(
        'ordolab-saved-compositions-v1',
        serializeCompositionsBundleJson(savedCompositions)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [savedCompositions]);

  useEffect(() => {
    if (!compositionsHydratedRef.current) return;
    try {
      window.localStorage.setItem(
        'ordolab-active-composition-v1',
        serializeCompositionJson(activeComposition)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [activeComposition]);

  const value = useMemo<CadSessionContextValue>(
    () => ({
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
      setCustomConstructionMethods,
      methodSourceOverrides,
      setMethodSourceOverrides,
      primitiveSplineNodes,
      setPrimitiveSplineNodes,
      primitiveUnderlay,
      setPrimitiveUnderlay,
      primitiveReport,
      setPrimitiveReport,
      threeDState,
      setThreeDState,
      savedCompositions,
      setSavedCompositions,
      activeComposition,
      setActiveComposition,
      projectMeta,
      projectList,
      projectVersions,
      projectSaveStatus,
      projectLastSavedAt,
      projectStorageBackend: adapter.backend,
      buildProjectSnapshot,
      updateProjectMeta,
      createNewProject,
      switchProject,
      duplicateProject,
      deleteProject,
      saveProjectVersion,
      restoreProjectVersion,
      deleteProjectVersion,
      exportProjectAsJson,
      exportProjectAsZip,
      importProjectFromFile,
    }),
    [
      dataset,
      history,
      scaleSizeTarget,
      unitMode,
      librarySearch,
      collapsedSections,
      drawingSettingsCollapsed,
      selectedId,
      selectionAnchorId,
      insertPosition,
      selectedGroupIds,
      viewportTheme,
      gridUnit,
      gridStepMode,
      gridCustomStep,
      gridBrightness,
      canvasFontScale,
      showRulers,
      showChessboard,
      zoom,
      pan,
      hasInitialFit,
      leftColWidth,
      centerColWidth,
      customConstructionMethods,
      methodSourceOverrides,
      primitiveSplineNodes,
      primitiveUnderlay,
      primitiveReport,
      threeDState,
      savedCompositions,
      activeComposition,
      projectMeta,
      projectList,
      projectVersions,
      projectSaveStatus,
      projectLastSavedAt,
      adapter.backend,
      buildProjectSnapshot,
      updateProjectMeta,
      createNewProject,
      switchProject,
      duplicateProject,
      deleteProject,
      saveProjectVersion,
      restoreProjectVersion,
      deleteProjectVersion,
      exportProjectAsJson,
      exportProjectAsZip,
      importProjectFromFile,
    ]
  );

  return (
    <CadSessionContext.Provider value={value}>
      {children}
    </CadSessionContext.Provider>
  );
}

export function useCadSession(): CadSessionContextValue {
  const ctx = useContext(CadSessionContext);
  if (!ctx) {
    throw new Error('useCadSession must be used within CadSessionProvider');
  }
  return ctx;
}
