'use client';

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  Axis3d,
  BookOpen,
  Box,
  Camera,
  CheckCircle2,
  Download,
  Expand,
  ExternalLink,
  Eye,
  EyeOff,
  Grid3x3,
  Hexagon,
  Info,
  Layers,
  Lightbulb,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  Save,
  Shrink,
  Sliders,
  Sparkles,
  SunMedium,
  Trash2,
  Undo2,
  X,
  Zap,
} from 'lucide-react';
import { animate } from 'motion/react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { SAOPass } from 'three/examples/jsm/postprocessing/SAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import UiThemeToggle, { type UiTheme } from '@/components/UiThemeToggle';
import {
  useCadSession,
  type LightPreset,
  type LightingMode,
  type PedimentElementPlacement,
  type SweepPathItemState,
  type ThreeDCameraPose,
  type ThreeDOperator,
  type ThreeDProjectionMode,
} from '@/components/CadSessionProvider';
import type { ConstructorElement } from '@/lib/cad-engine';
import { sanitizeSourceInfo, type ElementSourceInfo } from '@/lib/parts-library';
import {
  findGlossaryTermForElement,
  type ArchitecturalTerm,
} from '@/lib/terms-glossary';
import {
  compileElementsToProfile2D,
  compileLibraryNodeToProfile2D,
  extractProfileElementsInfo,
  formatMmInUnit,
  type Profile2D,
  type ProfileElementInfo,
  type ProfileSegmentKind,
} from '@/lib/three-d/profile';
import {
  AutoLodMonitor,
  EXPORT_QUALITY_PRESETS,
  downgradeLodLevel,
  estimatePxPerMm,
  getLodConfig,
  selectLodWithHysteresis,
  type ExportQuality,
  type LodLevel,
} from '@/lib/three-d/lod';
import {
  buildSweepFrames,
  buildSweepPathPoints,
  computeSlopedDripFromEdge,
  computeTympanumFromEdges,
  getOpeningOverlayData,
  isHorizontalEdge3D,
  sampleSegmentPoints2D,
  type HybridElementMode,
  type MultiSweepPathItem,
  type OpeningPathKind,
  type TessellationMeta,
  type TessellationResult,
  type Vec3Segment,
} from '@/lib/three-d/tessellate';
import {
  TessellationWorkerClient,
  type TessellateJobPayload,
} from '@/lib/three-d/worker-client';
import {
  downloadBinaryFile,
  type ExportContextMetadata,
  type ExportSizeEstimate,
} from '@/lib/three-d/export-utils';
import type { WebGpuPathTracerSession } from '@/lib/three-d/webgpu-pathtracer';
import {
  DEFAULT_COMPOSITION_TEMPLATES,
  PRIMITIVE_KIND_LABELS,
  evaluateCompositionCurveSpecPoints,
  extractCompositionPaths,
  extractCompositionTrajectoryPoints,
  type SavedComposition,
} from '@/lib/composition';
import ProjectHeaderButton from '@/components/ProjectHeaderButton';
import {
  applyProfileBindingMirror,
  computeProfileAnchorShiftX,
  diagnoseMeshGeometry,
  diagnosePathGeometry,
  type PathDiagnosticsReport,
} from '@/lib/three-d/geometry-diagnostics';
import { useThreeDHistory } from './hooks/useThreeDHistory';
import ProfileBindingPanel from './ProfileBindingPanel';
import GeometryDiagnosticsBadge from './GeometryDiagnosticsBadge';
import { extractSilhouetteEdges } from '@/lib/three-d/export-2d';
import Export2DModal, { type Export2DSnapshot } from './Export2DModal';
import SweepSketchPad from './SweepSketchPad';
import {
  DEFAULT_COMP_TEMPLATE_IDS,
  LIGHT_PRESET_VALUES,
  appendPedimentEdgeHighlight,
  detectIsSoftwareWebGL,
  findElementChainById,
  formatSegmentKindRu,
  getClientUiTheme,
  getClientWebGpuSupport,
  getServerUiTheme,
  getServerWebGpuSupport,
  pickPedimentEdgeFromScreenPos,
  segmentsEqual3D,
  subscribeNoop,
  subscribeUiTheme,
} from './constants';

export { pickPedimentEdgeFromScreenPos };

export interface ThreeDViewerProps {
  initialAssemblyId?: string;
}

export default function ThreeDViewer({ initialAssemblyId }: ThreeDViewerProps) {
  const {
    dataset,
    history,
    threeDState,
    setThreeDState: rawSetThreeDState,
    savedCompositions,
    activeComposition,
  } = useCadSession();

  const {
    setThreeDState,
    undo: undoThreeD,
    redo: redoThreeD,
    canUndo: canUndoThreeD,
    canRedo: canRedoThreeD,
    lastUndoLabel: lastThreeDUndoLabel,
    lastRedoLabel: lastThreeDRedoLabel,
  } = useThreeDHistory(threeDState, rawSetThreeDState);

  const [isCompositionOperatorOpen, setIsCompositionOperatorOpen] =
    useState<boolean>(false);
  const [export2DSnapshot, setExport2DSnapshot] =
    useState<Export2DSnapshot | null>(null);
  const [compOperatorSearch, setCompOperatorSearch] = useState<string>('');
  const [selectedCompositionImportId, setSelectedCompositionImportId] =
    useState<string>('__active__');
  const [importCompNormalizeAnchor, setImportCompNormalizeAnchor] =
    useState<boolean>(true);
  const [importCompNotice, setImportCompNotice] = useState<string | null>(null);

  const availableCompositions = useMemo(
    () => [
      {
        comp: activeComposition,
        optionId: '__active__',
        label: `Текущая: ${activeComposition.name}`,
      },
      ...savedCompositions.map((c) => ({
        comp: c,
        optionId: c.id,
        label: c.tag ? `${c.name} (${c.tag})` : c.name,
      })),
    ],
    [activeComposition, savedCompositions]
  );

  const presetCompositionsFor3D = useMemo(() => {
    const q = compOperatorSearch.trim().toLowerCase();
    const list = DEFAULT_COMPOSITION_TEMPLATES.map(
      (tpl) => savedCompositions.find((c) => c.id === tpl.id) ?? tpl
    );
    return q ? list.filter((c) => c.name.toLowerCase().includes(q)) : list;
  }, [compOperatorSearch, savedCompositions]);

  const userCompositionsFor3D = useMemo(() => {
    const q = compOperatorSearch.trim().toLowerCase();
    const list = savedCompositions.filter(
      (c) => !DEFAULT_COMP_TEMPLATE_IDS.has(c.id)
    );
    return q ? list.filter((c) => c.name.toLowerCase().includes(q)) : list;
  }, [compOperatorSearch, savedCompositions]);

  const handleAddCompositionToField = useCallback(
    (comp: SavedComposition, mode: 'append' | 'replace' = 'append') => {
      const extractedPaths = extractCompositionPaths(comp.primitives, {
        normalizeToAnchor: importCompNormalizeAnchor,
      });
      const flatExtracted = extractCompositionTrajectoryPoints(comp.primitives, {
        normalizeToAnchor: importCompNormalizeAnchor,
        curveSamples: 64,
      });
      if (extractedPaths.paths.length === 0) {
        setImportCompNotice(
          extractedPaths.warnings[0] ||
            'В выбранной композиции нет линии или кривой для путей.'
        );
        return;
      }

      setThreeDState((prev) => {
        const existing =
          mode === 'append' ? prev.sweep.compositionPaths ?? [] : [];
        const existingIds = new Set(existing.map((p) => p.id));
        const suffix = Date.now().toString(36).slice(-4);
        const added: SweepPathItemState[] = extractedPaths.paths.map((p, idx) => {
          let nextId = p.id;
          if (existingIds.has(nextId)) {
            nextId = `${p.id}-${suffix}-${idx}`;
          }
          existingIds.add(nextId);
          return {
            id: nextId,
            name: p.name,
            kind: p.kind,
            color: p.color,
            points: p.points,
            curveSpec: p.curveSpec,
            closed: p.closed,
            profileKey: null,
            profileAttached: false,
            sweepEnabled: false,
            offsetXMm: 0,
            offsetYMm: 0,
            angleDeg: 0,
            visible: true,
          };
        });
        const merged = [...existing, ...added];
        return {
          ...prev,
          operator: 'sweep',
          sweep: {
            ...prev.sweep,
            pathKind: 'composition',
            customPoints:
              flatExtracted.points.length >= 2
                ? flatExtracted.points
                : prev.sweep.customPoints,
            compositionName:
              mode === 'append' && existing.length > 0 && prev.sweep.compositionName
                ? `${prev.sweep.compositionName} + ${comp.name}`
                : comp.name,
            compositionPaths: merged,
            selectedPathId: added[0]?.id ?? merged[0]?.id ?? null,
            primaryPathHidden: false,
          },
        };
      });

      setImportCompNotice(
        mode === 'append'
          ? `Добавлено из «${comp.name}»: ${extractedPaths.paths.length} отд. путей (кривые без сегментации).`
          : `Заменено композицией «${comp.name}»: ${extractedPaths.paths.length} отд. путей.`
      );
    },
    [importCompNormalizeAnchor, setThreeDState]
  );

  const handleImportCompositionTrajectory = useCallback(
    (target: 'sweep' | 'hybrid' | 'opening') => {
      const picked =
        availableCompositions.find(
          (item) => item.optionId === selectedCompositionImportId
        )?.comp ?? activeComposition;

      if (target === 'sweep') {
        const extractedPaths = extractCompositionPaths(picked.primitives, {
          normalizeToAnchor: importCompNormalizeAnchor,
        });
        const flatExtracted = extractCompositionTrajectoryPoints(
          picked.primitives,
          {
            normalizeToAnchor: importCompNormalizeAnchor,
            curveSamples: 64,
          }
        );
        if (extractedPaths.paths.length === 0) {
          setImportCompNotice(
            extractedPaths.warnings[0] ||
              'В выбранной композиции нет линии или кривой для путей.'
          );
          return;
        }
        const newPaths: SweepPathItemState[] = extractedPaths.paths.map((p) => ({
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
        }));
        setThreeDState((prev) => ({
          ...prev,
          sweep: {
            ...prev.sweep,
            pathKind: 'composition',
            customPoints:
              flatExtracted.points.length >= 2
                ? flatExtracted.points
                : prev.sweep.customPoints,
            compositionName: picked.name,
            compositionPaths: newPaths,
            selectedPathId: newPaths[0]?.id ?? null,
            primaryPathHidden: false,
          },
        }));
        setImportCompNotice(
          `Импортировано: ${extractedPaths.totalPointsCount} точек (${newPaths.length} отд. путей, ${extractedPaths.totalLengthMm} мм)`
        );
        return;
      }

      const extracted = extractCompositionTrajectoryPoints(picked.primitives, {
        normalizeToAnchor: importCompNormalizeAnchor,
        curveSamples: 20,
      });
      if (extracted.points.length < 2) {
        setImportCompNotice(
          extracted.warnings[0] ||
            'В выбранной композиции нет линии или кривой для траектории.'
        );
        return;
      }
      setThreeDState((prev) => {
        if (target === 'hybrid') {
          return {
            ...prev,
            hybrid: {
              ...prev.hybrid,
              sweepPathKind: 'custom',
              sweepCustomPoints: extracted.points,
            },
          };
        }
        return {
          ...prev,
          opening: {
            ...prev.opening,
            pathKind: 'custom',
            customPoints: extracted.points,
          },
        };
      });
      setImportCompNotice(
        `Импортировано: ${extracted.points.length} точек (${extracted.totalLengthMm} мм)`
      );
    },
    [
      activeComposition,
      availableCompositions,
      importCompNormalizeAnchor,
      selectedCompositionImportId,
      setThreeDState,
    ]
  );

  const uiTheme = useSyncExternalStore(
    subscribeUiTheme,
    getClientUiTheme,
    getServerUiTheme
  );
  const isDarkUi = uiTheme === 'dark';

  const present = history.present;
  const activeAssemblyKey = initialAssemblyId ?? threeDState.selectedAssemblyId;

  // Detect WebGPU availability strictly on client via useSyncExternalStore
  const webGpuSupported = useSyncExternalStore(
    subscribeNoop,
    getClientWebGpuSupport,
    getServerWebGpuSupport
  );

  // Resizable side panels (persisted locally for ergonomic CAD split)
  const [leftPanelW, setLeftPanelW] = useState(310);
  const [rightPanelW, setRightPanelW] = useState(310);
  const [resizingSide, setResizingSide] = useState<'left' | 'right' | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!resizingSide) return;
    const onMove = (ev: MouseEvent) => {
      const container = workspaceRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (resizingSide === 'left') {
        setLeftPanelW(Math.max(250, Math.min(440, ev.clientX - rect.left)));
      } else {
        setRightPanelW(Math.max(250, Math.min(440, rect.right - ev.clientX)));
      }
    };
    const onUp = () => setResizingSide(null);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [resizingSide]);

  // Mobile breakpoint detection -> defaults lighting to Draft when first entering mobile
  const mobileInitRef = useRef(false);
  useEffect(() => {
    if (mobileInitRef.current) return;
    mobileInitRef.current = true;
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setThreeDState((prev) => ({
        ...prev,
        mobileMode: true,
        lightingMode: prev.lightingMode === 'realistic' ? 'draft' : prev.lightingMode,
      }));
    }
  }, [setThreeDState]);

  // Compile active 2D profile (either from CadSessionProvider 2D stack or chosen library node)
  const activeProfile: Profile2D = useMemo(() => {
    if (activeAssemblyKey && dataset[activeAssemblyKey]) {
      const compiledLib = compileLibraryNodeToProfile2D(
        dataset,
        activeAssemblyKey,
        {
          partMm: present.partMm,
          moduleParts: present.moduleParts,
          startXParts: present.startXParts,
          close: present.closeContour,
        }
      );
      if (compiledLib) return compiledLib;
    }

    return compileElementsToProfile2D(dataset, present.elements, {
      id: 'session-profile',
      name: present.profileName || 'Текущий профиль',
      partMm: present.partMm,
      moduleParts: present.moduleParts,
      startXParts: present.startXParts,
      close: present.closeContour,
      anchor: present.anchorPoint ?? null,
    });
  }, [
    activeAssemblyKey,
    dataset,
    present.elements,
    present.profileName,
    present.partMm,
    present.moduleParts,
    present.startXParts,
    present.closeContour,
    present.anchorPoint,
  ]);

  // Additional profiles for Loft operator
  const loftProfilesList: Profile2D[] = useMemo(() => {
    const list: Profile2D[] = [activeProfile];
    for (const key of threeDState.loft.extraProfileKeys) {
      const p = compileLibraryNodeToProfile2D(dataset, key, {
        partMm: activeProfile.partMm,
        moduleParts: activeProfile.moduleParts,
        startXParts: present.startXParts,
        close: true,
      });
      if (p) list.push(p);
    }
    return list;
  }, [
    activeProfile,
    threeDState.loft.extraProfileKeys,
    dataset,
    present.startXParts,
  ]);

  const libraryAssemblies = useMemo(() => {
    return Object.entries(dataset)
      .filter(([, node]) => node.level >= 1)
      .map(([key, node]) => ({
        key,
        label: node.label || key,
        level: node.level,
      }))
      .sort((a, b) => b.level - a.level || a.label.localeCompare(b.label, 'ru'));
  }, [dataset]);

  const allLibraryProfiles = useMemo(() => {
    return Object.entries(dataset)
      .map(([key, node]) => ({
        key,
        label: node.label || key,
        level: node.level,
        section: node.section?.trim() || '',
      }))
      .sort((a, b) => b.level - a.level || a.label.localeCompare(b.label, 'ru'));
  }, [dataset]);

  const groupedLibraryProfiles = useMemo(() => {
    const primitives: typeof allLibraryProfiles = [];
    const moldings: typeof allLibraryProfiles = [];
    const baseElements: typeof allLibraryProfiles = [];
    const constructions: typeof allLibraryProfiles = [];
    const customSectionMap = new Map<string, typeof allLibraryProfiles>();

    for (const item of allLibraryProfiles) {
      if (item.section === 'Примитивы') {
        primitives.push(item);
      } else if (item.section) {
        const list = customSectionMap.get(item.section) ?? [];
        list.push(item);
        customSectionMap.set(item.section, list);
      } else if (item.level === 0) {
        moldings.push(item);
      } else if (item.level === 1) {
        baseElements.push(item);
      } else {
        constructions.push(item);
      }
    }

    return {
      primitives,
      moldings,
      baseElements,
      constructions,
      customSections: Array.from(customSectionMap.entries()),
    };
  }, [allLibraryProfiles]);

  const compositionPaths = useMemo(
    () => threeDState.sweep.compositionPaths ?? [],
    [threeDState.sweep.compositionPaths]
  );

  const selectedSweepPath: SweepPathItemState | null = useMemo(() => {
    if (threeDState.sweep.pathKind !== 'composition') return null;
    if (threeDState.sweep.selectedPathId) {
      const found = compositionPaths.find(
        (p) => p.id === threeDState.sweep.selectedPathId
      );
      if (found) return found;
    }
    return compositionPaths[0] ?? null;
  }, [
    compositionPaths,
    threeDState.sweep.pathKind,
    threeDState.sweep.selectedPathId,
  ]);

  const resolveSweepPathProfile = useCallback(
    (profileKey: string | null): Profile2D => {
      if (!profileKey || profileKey === '__session__' || !dataset[profileKey]) {
        return activeProfile;
      }
      const compiled = compileLibraryNodeToProfile2D(dataset, profileKey, {
        partMm: present.partMm,
        moduleParts: present.moduleParts,
        startXParts: present.startXParts,
        close: present.closeContour,
      });
      if (compiled && compiled.validation.isValid) {
        return compiled;
      }
      // Some classical orders/nodes (or L0 moldings at startX=0) self-intersect when
      // artificially closed with a back wall; fall back to open contour so sweeping
      // always builds a valid double-sided surface along the path.
      if (present.closeContour) {
        const compiledOpen = compileLibraryNodeToProfile2D(dataset, profileKey, {
          partMm: present.partMm,
          moduleParts: present.moduleParts,
          startXParts: present.startXParts,
          close: false,
        });
        if (compiledOpen && compiledOpen.validation.isValid) {
          return compiledOpen;
        }
      }
      return compiled ?? activeProfile;
    },
    [
      activeProfile,
      dataset,
      present.closeContour,
      present.moduleParts,
      present.partMm,
      present.startXParts,
    ]
  );

  const multiSweepItems: MultiSweepPathItem[] = useMemo(() => {
    if (threeDState.sweep.pathKind !== 'composition') return [];
    return compositionPaths
      .filter((p) => {
        if (!p.visible || p.points.length < 2) return false;
        if (p.profileAttached === false) return false;
        // In dedicated "Композиция" mode, binding a profile keeps it as a 2D contour
        // attached to the path until the user explicitly enables sweep for that path.
        if (isCompositionOperatorOpen && !p.sweepEnabled) return false;
        return true;
      })
      .map((p) => {
        const rawProfile = resolveSweepPathProfile(p.profileKey);
        const mirroredProfile = applyProfileBindingMirror(
          rawProfile,
          Boolean(p.mirrorProfile)
        );
        const anchorShiftX = computeProfileAnchorShiftX(
          mirroredProfile,
          p.anchorMode ?? 'inner'
        );
        return {
          id: p.id,
          name: p.name,
          profile: mirroredProfile,
          points: p.points,
          curveSpec: p.curveSpec,
          closed: p.closed,
          orient: threeDState.sweep.orient,
          alignPathToAnchor: Boolean(threeDState.sweep.alignPathToAnchor),
          offsetXMm: (p.offsetXMm ?? 0) + anchorShiftX,
          offsetYMm: p.offsetYMm ?? 0,
          angleDeg: p.angleDeg ?? 0,
        };
      });
  }, [
    compositionPaths,
    isCompositionOperatorOpen,
    resolveSweepPathProfile,
    threeDState.sweep.alignPathToAnchor,
    threeDState.sweep.orient,
    threeDState.sweep.pathKind,
  ]);

  const handleUpdateSweepPath = useCallback(
    (pathId: string, patch: Partial<SweepPathItemState>) => {
      setThreeDState((prev) => ({
        ...prev,
        sweep: {
          ...prev.sweep,
          compositionPaths: (prev.sweep.compositionPaths ?? []).map((p) =>
            p.id === pathId ? { ...p, ...patch } : p
          ),
        },
      }));
    },
    [setThreeDState]
  );

  const handleDeleteSweepPath = useCallback(
    (pathId: string) => {
      setThreeDState((prev) => {
        if (pathId === '__primary__' || prev.sweep.pathKind !== 'composition') {
          return {
            ...prev,
            sweep: {
              ...prev.sweep,
              primaryPathHidden: true,
              selectedPathId: null,
            },
          };
        }
        const nextPaths = (prev.sweep.compositionPaths ?? []).filter(
          (p) => p.id !== pathId
        );
        return {
          ...prev,
          sweep: {
            ...prev.sweep,
            compositionPaths: nextPaths,
            selectedPathId:
              prev.sweep.selectedPathId === pathId
                ? nextPaths[0]?.id ?? null
                : prev.sweep.selectedPathId,
          },
        };
      });
    },
    [setThreeDState]
  );

  const profileElementsInfo = useMemo(
    () => extractProfileElementsInfo(activeProfile),
    [activeProfile]
  );

  // Tessellation state & worker
  const workerClientRef = useRef<TessellationWorkerClient | null>(null);
  const [tessResultState, setTessResult] = useState<TessellationResult | null>(null);
  const [isTessellatingState, setIsTessellating] = useState(false);
  const isCompositionMultiSweepReady =
    threeDState.operator === 'sweep' &&
    threeDState.sweep.pathKind === 'composition' &&
    multiSweepItems.length > 0;
  const tessResult =
    activeProfile.validation.isValid || isCompositionMultiSweepReady
      ? tessResultState
      : null;
  const isTessellating =
    (activeProfile.validation.isValid || isCompositionMultiSweepReady) &&
    isTessellatingState;
  const [tessDurationMs, setTessDurationMs] = useState(0);
  const [currentLod, setCurrentLod] = useState<LodLevel>('mid');
  const [pxPerMm, setPxPerMm] = useState<number>(3.5);
  const [autoLodTriggered, setAutoLodTriggered] = useState(false);

  // Mesh & source profile selection + telemetry
  const [rawSelectedElementId, setSelectedElementId] = useState<string | null>(null);
  const selectedElementId = useMemo(() => {
    if (!rawSelectedElementId) return null;
    if (profileElementsInfo.some((e) => e.elementId === rawSelectedElementId)) {
      return rawSelectedElementId;
    }
    if (
      (rawSelectedElementId.startsWith('__') ||
        rawSelectedElementId.startsWith('path::')) &&
      tessResult?.meta.elementRanges.some((r) => r.elementId === rawSelectedElementId)
    ) {
      return rawSelectedElementId;
    }
    return null;
  }, [rawSelectedElementId, profileElementsInfo, tessResult]);

  const [termTooltipElementId, setTermTooltipElementId] = useState<string | null>(
    null
  );
  const [isSandrikPickerOpen, setIsSandrikPickerOpen] = useState(false);
  const [sandrikDraftIds, setSandrikDraftIds] = useState<string[]>([]);
  const [isSillPickerOpen, setIsSillPickerOpen] = useState(false);
  const [sillDraftIds, setSillDraftIds] = useState<string[]>([]);

  const activeSelectedElementInfo: ProfileElementInfo | null = useMemo(() => {
    if (!selectedElementId) return null;
    return profileElementsInfo.find((e) => e.elementId === selectedElementId) ?? null;
  }, [selectedElementId, profileElementsInfo]);

  const activeSelectedElementSource: ElementSourceInfo | null = useMemo(() => {
    if (!activeSelectedElementInfo) return null;

    const resolveNodeSource = (
      el: ConstructorElement
    ): ElementSourceInfo | undefined => {
      if (el.source) {
        const s = sanitizeSourceInfo(el.source);
        if (s) return s;
      }
      if (el.libraryKey && dataset[el.libraryKey]?.source) {
        const s = sanitizeSourceInfo(dataset[el.libraryKey].source);
        if (s) return s;
      }
      if (dataset[el.name]?.source) {
        const s = sanitizeSourceInfo(dataset[el.name].source);
        if (s) return s;
      }
      return undefined;
    };

    if (!activeAssemblyKey || !dataset[activeAssemblyKey]) {
      const chain = findElementChainById(
        present.elements,
        activeSelectedElementInfo.elementId
      );
      if (chain) {
        for (let i = chain.length - 1; i >= 0; i--) {
          const src = resolveNodeSource(chain[i]);
          if (src) return src;
        }
      }
    }

    const byName = dataset[activeSelectedElementInfo.elementName]?.source;
    if (byName) {
      const sanitized = sanitizeSourceInfo(byName);
      if (sanitized) return sanitized;
    }

    if (activeAssemblyKey && dataset[activeAssemblyKey]?.source) {
      return sanitizeSourceInfo(dataset[activeAssemblyKey].source) ?? null;
    }

    return null;
  }, [
    activeSelectedElementInfo,
    activeAssemblyKey,
    dataset,
    present.elements,
  ]);

  const activeSelectedElementTerm: ArchitecturalTerm | null = useMemo(() => {
    if (!activeSelectedElementInfo) return null;

    const findTermForDatasetNode = (
      key: string,
      explicitLabel?: string
    ): ArchitecturalTerm | undefined => {
      const node = dataset[key];
      return findGlossaryTermForElement(
        key,
        explicitLabel || node?.label,
        node?.semanticTermId
      );
    };

    if (!activeAssemblyKey || !dataset[activeAssemblyKey]) {
      const chain = findElementChainById(
        present.elements,
        activeSelectedElementInfo.elementId
      );
      if (chain) {
        for (let i = chain.length - 1; i >= 0; i--) {
          const el = chain[i];
          if (el.libraryKey) {
            const byLib = findTermForDatasetNode(el.libraryKey, el.label);
            if (byLib) return byLib;
          }
          const byEl = findTermForDatasetNode(el.name, el.label);
          if (byEl) return byEl;
          if (el.tag) {
            const byTag = findGlossaryTermForElement(el.name, el.tag);
            if (byTag) return byTag;
          }
        }
      }
    }

    const byElementName = findTermForDatasetNode(
      activeSelectedElementInfo.elementName
    );
    if (byElementName) return byElementName;

    if (activeAssemblyKey && dataset[activeAssemblyKey]) {
      const byAssembly = findTermForDatasetNode(activeAssemblyKey);
      if (byAssembly) return byAssembly;
    }

    return null;
  }, [
    activeSelectedElementInfo,
    activeAssemblyKey,
    dataset,
    present.elements,
  ]);

  const selectedSpecialName = useMemo(() => {
    if (!selectedElementId || activeSelectedElementInfo || !tessResult) return null;
    return (
      tessResult.meta.elementRanges.find((r) => r.elementId === selectedElementId)
        ?.elementName ?? null
    );
  }, [selectedElementId, activeSelectedElementInfo, tessResult]);

  const [fps, setFps] = useState(60);
  const [gpuMemoryInfo, setGpuMemoryInfo] = useState({ geometries: 0, textures: 0 });
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Pediment 2-edge tympanum creation state
  const [pedimentEdgePickMode, setPedimentEdgePickMode] = useState(false);
  const [selectedPedimentEdges, setSelectedPedimentEdges] = useState<Vec3Segment[]>([]);
  const [hoveredPedimentEdge, setHoveredPedimentEdge] = useState<Vec3Segment | null>(
    null
  );
  const isPedimentEdgePickActive =
    threeDState.operator === 'pediment' && pedimentEdgePickMode;

  const tympanumCandidate = useMemo(() => {
    if (selectedPedimentEdges.length !== 2) return null;
    return computeTympanumFromEdges(
      selectedPedimentEdges[0],
      selectedPedimentEdges[1]
    );
  }, [selectedPedimentEdges]);

  // Pediment single-edge sloped drip ("Наклонный слезник") creation state
  const [dripEdgePickMode, setDripEdgePickMode] = useState(false);
  const [selectedDripEdge, setSelectedDripEdge] = useState<Vec3Segment | null>(
    null
  );
  const [dripDraftAngleDeg, setDripDraftAngleDeg] = useState(15);
  const [dripDraftDistanceOverrideMm, setDripDraftDistanceOverrideMm] =
    useState<number | null>(null);
  const [dripDraftFlipSide, setDripDraftFlipSide] = useState(false);
  const isDripEdgePickActive =
    threeDState.operator === 'pediment' && dripEdgePickMode;
  const isAnyPedimentEdgePickActive =
    isPedimentEdgePickActive || isDripEdgePickActive;

  const effectiveDripDraftDistanceMm =
    dripDraftDistanceOverrideMm ?? threeDState.pediment.returnDepthMm;

  const slopedDripCandidate = useMemo(() => {
    if (!selectedDripEdge) return null;
    return computeSlopedDripFromEdge(
      selectedDripEdge,
      effectiveDripDraftDistanceMm,
      dripDraftAngleDeg,
      dripDraftFlipSide
    );
  }, [
    selectedDripEdge,
    effectiveDripDraftDistanceMm,
    dripDraftAngleDeg,
    dripDraftFlipSide,
  ]);

  // Path tracing state (strictly gated behind explicit user activation)
  const [pathTraceArmed, setPathTraceArmed] = useState(false);
  const [pathTraceLoading, setPathTraceLoading] = useState(false);
  const [pathTracePaused, setPathTracePaused] = useState(false);
  const [pathTraceSamples, setPathTraceSamples] = useState(0);
  const [pathTraceStatus, setPathTraceStatus] = useState<string | null>(null);
  const pathTraceSessionRef = useRef<WebGpuPathTracerSession | null>(null);
  const pathTracePausedRef = useRef(false);
  const exportersModuleRef = useRef<typeof import('@/lib/three-d/exporters') | null>(null);

  const effectiveLod: LodLevel =
    threeDState.manualLod === 'auto' ? currentLod : threeDState.manualLod;

  // Honest inline geometry diagnostics for mesh & sweep paths
  const meshDiagnostics = useMemo(
    () => diagnoseMeshGeometry(tessResult),
    [tessResult]
  );

  const compositionPathDiagnosticsMap = useMemo(() => {
    const map = new Map<string, PathDiagnosticsReport>();
    for (const p of compositionPaths) {
      map.set(
        p.id,
        diagnosePathGeometry({
          points: p.points,
          closed: p.closed,
          name: p.name,
        })
      );
    }
    return map;
  }, [compositionPaths]);

  const primarySweepPathDiagnostics = useMemo(() => {
    if (
      threeDState.operator !== 'sweep' ||
      threeDState.sweep.pathKind === 'composition' ||
      threeDState.sweep.primaryPathHidden
    ) {
      return null;
    }
    const pts = buildSweepPathPoints(
      {
        kind: threeDState.sweep.pathKind,
        length_mm: threeDState.sweep.lengthMm,
        radius_mm: threeDState.sweep.radiusMm,
        angleDeg: threeDState.sweep.angleDeg,
        points: threeDState.sweep.customPoints,
      },
      getLodConfig(effectiveLod)
    );
    return diagnosePathGeometry({
      points: pts,
      closed: false,
      name:
        threeDState.sweep.pathKind === 'line'
          ? 'Линейный путь'
          : threeDState.sweep.pathKind === 'arc'
            ? 'Дуговой путь'
            : 'Пользовательский путь',
    });
  }, [
    effectiveLod,
    threeDState.operator,
    threeDState.sweep.angleDeg,
    threeDState.sweep.customPoints,
    threeDState.sweep.lengthMm,
    threeDState.sweep.pathKind,
    threeDState.sweep.primaryPathHidden,
    threeDState.sweep.radiusMm,
  ]);

  // Worker lifecycle
  useEffect(() => {
    const client = new TessellationWorkerClient();
    workerClientRef.current = client;
    return () => {
      client.dispose();
      workerClientRef.current = null;
    };
  }, []);

  const [workerTessError, setWorkerTessError] = useState<string | null>(null);
  const tessError = !activeProfile.validation.isValid
    ? activeProfile.validation.errors[0]?.message ||
      'Контур профиля некорректен для 3D-построения.'
    : workerTessError;

  // Reactive tessellation off-main-thread (immediate on initial load, 150ms debounced on edits)
  const jobSeqRef = useRef(0);
  const hasTessResultRef = useRef(false);
  useEffect(() => {
    hasTessResultRef.current = Boolean(tessResult);
  }, [tessResult]);

  useEffect(() => {
    if (!activeProfile.validation.isValid && !isCompositionMultiSweepReady) {
      return;
    }

    const seq = ++jobSeqRef.current;
    const delayMs = hasTessResultRef.current ? 150 : 0;
    const timer = window.setTimeout(async () => {
      const client = workerClientRef.current;
      if (!client) return;
      setWorkerTessError(null);
      setIsTessellating(true);

      const commonOpts = {
        lodLevel: effectiveLod,
        pxPerMm,
        mobileMode: threeDState.mobileMode,
        economyMode: threeDState.economyMode,
      };

      let payload: TessellateJobPayload;
      switch (threeDState.operator) {
        case 'extrude':
          payload = {
            operator: 'extrude',
            profile: activeProfile,
            params: {
              ...commonOpts,
              depth_mm: threeDState.extrude.depthMm,
              direction: threeDState.extrude.direction,
            },
          };
          break;
        case 'sweep':
          if (threeDState.sweep.pathKind === 'composition') {
            if (multiSweepItems.length === 0) {
              setTessResult(null);
              setIsTessellating(false);
              return;
            }
            payload = {
              operator: 'multi_sweep',
              items: multiSweepItems,
              params: {
                ...commonOpts,
                orient: threeDState.sweep.orient,
                alignPathToAnchor: Boolean(threeDState.sweep.alignPathToAnchor),
              },
            };
          } else {
            if (threeDState.sweep.primaryPathHidden) {
              setTessResult(null);
              setIsTessellating(false);
              return;
            }
            const sweepProfileTransformed = applyProfileBindingMirror(
              activeProfile,
              Boolean(threeDState.sweep.mirrorProfile)
            );
            const sweepAnchorShiftX = computeProfileAnchorShiftX(
              sweepProfileTransformed,
              threeDState.sweep.profileAnchorMode ?? 'inner'
            );
            payload = {
              operator: 'sweep',
              profile: sweepProfileTransformed,
              params: {
                ...commonOpts,
                path: {
                  kind: threeDState.sweep.pathKind,
                  length_mm: threeDState.sweep.lengthMm,
                  radius_mm: threeDState.sweep.radiusMm,
                  angleDeg: threeDState.sweep.angleDeg,
                  points: threeDState.sweep.customPoints,
                },
                orient: threeDState.sweep.orient,
                alignPathToAnchor: Boolean(threeDState.sweep.alignPathToAnchor),
                profileOffsetXMm:
                  (threeDState.sweep.profileOffsetXMm ?? 0) + sweepAnchorShiftX,
                profileOffsetYMm: threeDState.sweep.profileOffsetYMm ?? 0,
                profileAngleDeg: threeDState.sweep.profileRotationDeg ?? 0,
              },
            };
          }
          break;
        case 'revolve':
          payload = {
            operator: 'revolve',
            profile: activeProfile,
            params: {
              ...commonOpts,
              angleDeg: threeDState.revolve.angleDeg,
              closed: threeDState.revolve.closed,
              axisOrigin: {
                x: threeDState.revolve.axisOffsetMm,
                y: 0,
                z: 0,
              },
              axisDirection: { x: 0, y: 1, z: 0 },
            },
          };
          break;
        case 'loft':
          payload = {
            operator: 'loft',
            profiles: loftProfilesList,
            params: {
              ...commonOpts,
              span_mm: threeDState.loft.spanMm,
              closed: threeDState.loft.closed,
              smooth: threeDState.loft.smooth,
              axis: threeDState.loft.axis,
            },
          };
          break;
        case 'hybrid': {
          const hybridProfileTransformed = applyProfileBindingMirror(
            activeProfile,
            Boolean(threeDState.hybrid.mirrorProfile)
          );
          const hybridAnchorShiftX = computeProfileAnchorShiftX(
            hybridProfileTransformed,
            threeDState.hybrid.profileAnchorMode ?? 'inner'
          );
          payload = {
            operator: 'hybrid',
            profile: hybridProfileTransformed,
            params: {
              ...commonOpts,
              defaultMode: threeDState.hybrid.defaultMode,
              elementModes: threeDState.hybrid.elementModes,
              revolve: {
                angleDeg: threeDState.hybrid.revolveAngleDeg,
                closed: threeDState.hybrid.revolveClosed,
                axisOrigin: {
                  x: threeDState.hybrid.revolveAxisOffsetMm,
                  y: 0,
                  z: 0,
                },
                axisDirection: { x: 0, y: 1, z: 0 },
              },
              sweep: {
                path: {
                  kind: threeDState.hybrid.sweepPathKind,
                  length_mm: threeDState.hybrid.sweepLengthMm,
                  centered: threeDState.hybrid.sweepCentered,
                  radius_mm: threeDState.hybrid.sweepRadiusMm,
                  angleDeg: threeDState.hybrid.sweepAngleDeg,
                  points: threeDState.hybrid.sweepCustomPoints,
                  horizontal: threeDState.hybrid.sweepPathKind !== 'custom',
                },
                orient: threeDState.hybrid.sweepOrient,
                profileOffsetXMm:
                  (threeDState.hybrid.profileOffsetXMm ?? 0) + hybridAnchorShiftX,
                profileOffsetYMm: threeDState.hybrid.profileOffsetYMm ?? 0,
                profileAngleDeg: threeDState.hybrid.profileRotationDeg ?? 0,
              },
              square: {
                axisOrigin: { x: 0, y: 0, z: 0 },
                closed: true,
              },
            },
          };
          break;
        }
        case 'square':
          payload = {
            operator: 'square',
            profile: activeProfile,
            params: {
              ...commonOpts,
              axisOrigin: { x: 0, y: 0, z: 0 },
              closed: threeDState.square.closed,
            },
          };
          break;
        case 'pediment':
          payload = {
            operator: 'pediment',
            profile: activeProfile,
            params: {
              ...commonOpts,
              pedimentWidth: threeDState.pediment.widthMm,
              pedimentAngle: threeDState.pediment.angleDeg,
              moldingMode: threeDState.pediment.moldingMode,
              jointMode: threeDState.pediment.jointMode,
              returnDepthMm: threeDState.pediment.returnDepthMm,
              elementPlacements: threeDState.pediment.elementPlacements,
              tympanums: threeDState.pediment.tympanums,
              slopedDrips: threeDState.pediment.slopedDrips,
            },
          };
          break;
        case 'opening':
          payload = {
            operator: 'opening',
            profile: activeProfile,
            params: {
              ...commonOpts,
              pathKind: threeDState.opening.pathKind,
              widthMm: threeDState.opening.widthMm,
              heightMm: threeDState.opening.heightMm,
              archRiseMm: threeDState.opening.archRiseMm,
              customPoints: threeDState.opening.customPoints,
              closedPath: threeDState.opening.closedPath,
              profileDepthMm: threeDState.opening.profileDepthMm,
              profileWidthMm: threeDState.opening.profileWidthMm,
              rotationDeg: threeDState.opening.rotationDeg,
              mirrorProfile: threeDState.opening.mirrorProfile,
              anchorMode: threeDState.opening.anchorMode,
              alignPathToAnchor: Boolean(threeDState.opening.alignPathToAnchor),
              offsetOutwardMm: threeDState.opening.offsetOutwardMm,
              offsetZMm: threeDState.opening.offsetZMm,
              sandrikElementIds: threeDState.opening.sandrikElementIds,
              sillElementIds: threeDState.opening.sillElementIds ?? [],
              sillOverhangMm: threeDState.opening.sillOverhangMm ?? 50,
              sillOffsetYMm: threeDState.opening.sillOffsetYMm ?? 0,
            },
          };
          break;
      }

      try {
        const outcome = await client.run(payload);
        if (seq !== jobSeqRef.current) return;
        setTessResult(outcome.result);
        setTessDurationMs(outcome.durationMs);
      } catch (err) {
        if (seq !== jobSeqRef.current) return;
        setWorkerTessError(
          err instanceof Error ? err.message : 'Ошибка 3D-тесселяции'
        );
      } finally {
        if (seq === jobSeqRef.current) {
          setIsTessellating(false);
        }
      }
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [
    activeProfile,
    isCompositionMultiSweepReady,
    loftProfilesList,
    multiSweepItems,
    effectiveLod,
    pxPerMm,
    threeDState.operator,
    threeDState.extrude,
    threeDState.sweep,
    threeDState.revolve,
    threeDState.loft,
    threeDState.hybrid,
    threeDState.square,
    threeDState.pediment,
    threeDState.opening,
    threeDState.mobileMode,
    threeDState.economyMode,
  ]);

  // Three.js scene refs
  const viewportContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pathTraceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const perspectiveCameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthoCameraRef = useRef<THREE.OrthographicCamera | null>(null);
  const cameraRef = useRef<
    THREE.PerspectiveCamera | THREE.OrthographicCamera | null
  >(null);
  const projectionMode: ThreeDProjectionMode =
    threeDState.projectionMode ?? 'perspective';
  const projectionModeRef = useRef<ThreeDProjectionMode>(projectionMode);
  const surfaceOpacity = Math.max(
    0,
    Math.min(1, Number.isFinite(threeDState.surfaceOpacity) ? threeDState.surfaceOpacity : 1)
  );
  const surfaceOpacityRef = useRef<number>(surfaceOpacity);
  const showOutlineRef = useRef<boolean>(threeDState.showOutline);
  const [cameraSettledTick, setCameraSettledTick] = useState<number>(0);
  const controlsRef = useRef<OrbitControls | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const composerRef = useRef<EffectComposer | null>(null);
  const modelGroupRef = useRef<THREE.Group | null>(null);
  const mainMeshRef = useRef<THREE.Mesh | null>(null);
  const highlightMeshRef = useRef<THREE.Mesh | null>(null);
  const outlineGroupRef = useRef<THREE.Group | null>(null);
  const silhouetteGroupRef = useRef<THREE.Group | null>(null);
  const pedimentEdgesGroupRef = useRef<THREE.Group | null>(null);
  const profileOverlayGroupRef = useRef<THREE.Group | null>(null);
  const dirLightRef = useRef<THREE.DirectionalLight | null>(null);
  const fillLightRef = useRef<THREE.DirectionalLight | null>(null);
  const ambientLightRef = useRef<THREE.AmbientLight | null>(null);
  const groundPlaneRef = useRef<THREE.Mesh | null>(null);
  const axesHelperRef = useRef<THREE.AxesHelper | null>(null);
  const gridGroupRef = useRef<THREE.Group | null>(null);
  const pmremEnvRef = useRef<THREE.Texture | null>(null);
  const cameraAnimStopRef = useRef<(() => void) | null>(null);
  const tessMetaRef = useRef<TessellationMeta | null>(null);
  const autoLodMonitorRef = useRef(new AutoLodMonitor(45, 2000));
  const hasAutoFramedRef = useRef(false);

  useEffect(() => {
    projectionModeRef.current = projectionMode;
  }, [projectionMode]);

  useEffect(() => {
    surfaceOpacityRef.current = surfaceOpacity;
  }, [surfaceOpacity]);

  useEffect(() => {
    showOutlineRef.current = threeDState.showOutline;
  }, [threeDState.showOutline]);

  const animateCameraTo = useCallback(
    (
      nextPos: THREE.Vector3,
      nextTarget: THREE.Vector3,
      duration = 0.45,
      nextOrthoHalfHeight?: number
    ) => {
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      if (!camera || !controls) return;
      cameraAnimStopRef.current?.();

      const startPos = camera.position.clone();
      const startTarget = controls.target.clone();
      const isOrtho = camera instanceof THREE.OrthographicCamera;
      const startHalfH = isOrtho
        ? ((camera.top - camera.bottom) * 0.5) / Math.max(0.01, camera.zoom)
        : 0;
      const targetHalfH =
        isOrtho && typeof nextOrthoHalfHeight === 'number'
          ? Math.max(5, nextOrthoHalfHeight)
          : startHalfH;
      const container = viewportContainerRef.current;
      const aspect =
        container && container.clientHeight > 0
          ? container.clientWidth / container.clientHeight
          : 1.5;

      const ctrl = animate(0, 1, {
        duration,
        ease: [0.22, 1, 0.36, 1],
        onUpdate: (t) => {
          camera.position.lerpVectors(startPos, nextPos, t);
          controls.target.lerpVectors(startTarget, nextTarget, t);
          if (isOrtho && typeof nextOrthoHalfHeight === 'number') {
            const halfH = startHalfH + (targetHalfH - startHalfH) * t;
            camera.left = -halfH * aspect;
            camera.right = halfH * aspect;
            camera.top = halfH;
            camera.bottom = -halfH;
            camera.zoom = 1;
            camera.updateProjectionMatrix();
          }
          controls.update();
        },
      });
      cameraAnimStopRef.current = () => ctrl.stop();
    },
    []
  );

  const applyViewPreset = useCallback(
    (
      preset: 'iso' | 'front' | 'top' | 'right' | 'reset',
      overrideMode?: ThreeDProjectionMode
    ) => {
      const meta = tessMetaRef.current;
      const min = meta?.boundingBox.min ?? { x: -50, y: 0, z: -50 };
      const max = meta?.boundingBox.max ?? { x: 150, y: 250, z: 150 };
      const center = new THREE.Vector3(
        (min.x + max.x) * 0.5,
        (min.y + max.y) * 0.5,
        (min.z + max.z) * 0.5
      );
      const size = new THREE.Vector3(
        Math.max(20, max.x - min.x),
        Math.max(20, max.y - min.y),
        Math.max(20, max.z - min.z)
      );
      const radius = Math.max(40, size.length() * 0.5);
      const dist = radius * 2.4;

      let dir = new THREE.Vector3(0.75, 0.52, 0.85).normalize();
      if (preset === 'front') dir = new THREE.Vector3(0, 0, 1);
      if (preset === 'top') dir = new THREE.Vector3(0, 1, 0.001).normalize();
      if (preset === 'right') dir = new THREE.Vector3(1, 0, 0);

      const mode = overrideMode ?? projectionModeRef.current;
      const orthoHalfH =
        mode === 'orthographic'
          ? dist * Math.tan(THREE.MathUtils.degToRad(42 * 0.5))
          : undefined;

      const targetPos = center.clone().addScaledVector(dir, dist);
      animateCameraTo(targetPos, center, 0.42, orthoHalfH);
    },
    [animateCameraTo]
  );

  const handleSetProjectionMode = useCallback(
    (nextMode: ThreeDProjectionMode) => {
      setThreeDState((prev) =>
        prev.projectionMode === nextMode
          ? prev
          : { ...prev, projectionMode: nextMode }
      );
    },
    [setThreeDState]
  );

  const handleOpenExport2D = useCallback(() => {
    const container = viewportContainerRef.current;
    const viewportWidth = Math.max(320, container?.clientWidth ?? 1280);
    const viewportHeight = Math.max(240, container?.clientHeight ?? 720);
    const activeMode = projectionModeRef.current;
    const liveCam = cameraRef.current;

    let cameraSnapshot: THREE.Camera;
    if (liveCam) {
      cameraSnapshot = liveCam.clone();
      cameraSnapshot.updateMatrixWorld(true);
    } else if (activeMode === 'orthographic') {
      const aspect = viewportWidth / viewportHeight;
      const ortho = new THREE.OrthographicCamera(
        -250 * aspect,
        250 * aspect,
        250,
        -250,
        -50000,
        50000
      );
      ortho.position.set(280, 220, 380);
      ortho.lookAt(60, 110, 0);
      ortho.updateMatrixWorld(true);
      cameraSnapshot = ortho;
    } else {
      const persp = new THREE.PerspectiveCamera(
        42,
        viewportWidth / viewportHeight,
        0.5,
        50000
      );
      persp.position.set(280, 220, 380);
      persp.lookAt(60, 110, 0);
      persp.updateMatrixWorld(true);
      cameraSnapshot = persp;
    }

    setExport2DSnapshot({
      camera: cameraSnapshot,
      projectionMode: activeMode,
      viewportWidth,
      viewportHeight,
    });
  }, []);

  // Initialize Three.js WebGL2 viewport
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = viewportContainerRef.current;
    if (!canvas || !container) return;

    // Graceful WebGL2 availability guard (e.g. jsdom unit tests)
    let glCtx: WebGL2RenderingContext | WebGLRenderingContext | null = null;
    try {
      glCtx =
        (canvas.getContext('webgl2', {
          antialias: !threeDState.mobileMode && !threeDState.economyMode,
          powerPreference: threeDState.mobileMode ? 'low-power' : 'high-performance',
        }) as WebGL2RenderingContext | null) ||
        (canvas.getContext('webgl') as WebGLRenderingContext | null);
    } catch {
      glCtx = null;
    }

    const notifyWebglAvailability = (available: boolean) => {
      queueMicrotask(() => {
        setWebglUnavailable(!available);
      });
    };

    if (!glCtx) {
      notifyWebglAvailability(false);
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        context: glCtx,
        antialias: !threeDState.mobileMode && !threeDState.economyMode,
        powerPreference: threeDState.mobileMode ? 'low-power' : 'high-performance',
        preserveDrawingBuffer: false,
      });
    } catch {
      notifyWebglAvailability(false);
      return;
    }
    notifyWebglAvailability(true);
    renderer.setPixelRatio(
      threeDState.mobileMode ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = threeDState.lightParams.exposure;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const width = Math.max(320, container.clientWidth);
    const height = Math.max(240, container.clientHeight);
    const initTarget = new THREE.Vector3(60, 110, 0);
    const initPos = new THREE.Vector3(280, 220, 380);
    const aspect = width / height;

    const perspCamera = new THREE.PerspectiveCamera(42, aspect, 0.5, 50000);
    perspCamera.position.copy(initPos);
    perspectiveCameraRef.current = perspCamera;

    const initDist = initPos.distanceTo(initTarget);
    const initHalfH = initDist * Math.tan(THREE.MathUtils.degToRad(42 * 0.5));
    const orthoCamera = new THREE.OrthographicCamera(
      -initHalfH * aspect,
      initHalfH * aspect,
      initHalfH,
      -initHalfH,
      -50000,
      50000
    );
    orthoCamera.position.copy(initPos);
    orthoCamera.lookAt(initTarget);
    orthoCameraRef.current = orthoCamera;

    const activeCamera =
      projectionModeRef.current === 'orthographic' ? orthoCamera : perspCamera;
    cameraRef.current = activeCamera;

    const controls = new OrbitControls(activeCamera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.zoomToCursor = true;
    controls.minDistance = 2; // 2 mm minimum zoom
    controls.maxDistance = 12000;
    controls.target.copy(initTarget);
    controls.update();
    controlsRef.current = controls;

    // Lights
    const ambient = new THREE.AmbientLight('#ffffff', 0.45);
    scene.add(ambient);
    ambientLightRef.current = ambient;

    const dirLight = new THREE.DirectionalLight('#fff9ef', 2.2);
    dirLight.position.set(350, 480, 320);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    dirLight.shadow.camera.near = 10;
    dirLight.shadow.camera.far = 3000;
    const d = 450;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    dirLight.shadow.bias = -0.0005;
    scene.add(dirLight);
    dirLightRef.current = dirLight;

    const fillLight = new THREE.DirectionalLight('#dbeafe', 0.55);
    fillLight.position.set(-280, 180, -240);
    scene.add(fillLight);
    fillLightRef.current = fillLight;

    // Ground contact shadow plane
    const groundGeo = new THREE.PlaneGeometry(4000, 4000);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.ShadowMaterial({ opacity: 0.24 });
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.position.y = -0.15;
    groundMesh.receiveShadow = true;
    scene.add(groundMesh);
    groundPlaneRef.current = groundMesh;

    // Model Group
    const modelGroup = new THREE.Group();
    modelGroup.name = 'OrdoLabModelGroup';
    scene.add(modelGroup);
    modelGroupRef.current = modelGroup;

    // Structural Outline Group (kept outside modelGroup so GLB/STL exports remain pure solid meshes)
    const outlineGroup = new THREE.Group();
    outlineGroup.name = 'StructuralOutlineGroup';
    scene.add(outlineGroup);
    outlineGroupRef.current = outlineGroup;

    // View-dependent Silhouette Contour Group (outer contours of curved bodies; outside modelGroup)
    const silhouetteGroup = new THREE.Group();
    silhouetteGroup.name = 'SilhouetteContourGroup';
    scene.add(silhouetteGroup);
    silhouetteGroupRef.current = silhouetteGroup;

    // Pediment edge selection highlight & preview overlay group
    const pedimentEdgesGroup = new THREE.Group();
    pedimentEdgesGroup.name = 'PedimentEdgesHighlightGroup';
    scene.add(pedimentEdgesGroup);
    pedimentEdgesGroupRef.current = pedimentEdgesGroup;

    // Interactive Source 2D Profile Overlay Group
    const profileOverlayGroup = new THREE.Group();
    profileOverlayGroup.name = 'SourceProfileOverlayGroup';
    scene.add(profileOverlayGroup);
    profileOverlayGroupRef.current = profileOverlayGroup;

    // Axes & Grid
    const axes = new THREE.AxesHelper(220);
    scene.add(axes);
    axesHelperRef.current = axes;

    const gridGroup = new THREE.Group();
    scene.add(gridGroup);
    gridGroupRef.current = gridGroup;

    // RoomEnvironment PMREM
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      pmremEnvRef.current = envTex;
      pmrem.dispose();
    } catch {
      pmremEnvRef.current = null;
    }

    // ResizeObserver
    let resizeRafId = 0;
    const applySize = () => {
      if (!container || !rendererRef.current) return;
      const w = Math.max(100, container.clientWidth);
      const h = Math.max(100, container.clientHeight);
      const nextAspect = w / h;
      if (perspectiveCameraRef.current) {
        perspectiveCameraRef.current.aspect = nextAspect;
        perspectiveCameraRef.current.updateProjectionMatrix();
      }
      if (orthoCameraRef.current) {
        const halfH =
          (orthoCameraRef.current.top - orthoCameraRef.current.bottom) * 0.5;
        orthoCameraRef.current.left = -halfH * nextAspect;
        orthoCameraRef.current.right = halfH * nextAspect;
        orthoCameraRef.current.updateProjectionMatrix();
      }
      rendererRef.current.setSize(w, h, false);
      composerRef.current?.setSize(w, h);
    };
    const scheduleResize = () => {
      if (resizeRafId) window.cancelAnimationFrame(resizeRafId);
      resizeRafId = window.requestAnimationFrame(() => {
        resizeRafId = 0;
        applySize();
      });
    };
    applySize();
    const ro = new ResizeObserver(scheduleResize);
    ro.observe(container);

    // WebGL Context Loss/Restore handlers
    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    // Controls change -> update LOD distance, pxPerMm & view-dependent silhouette
    let lodDebounce: number | null = null;
    let silDebounce: number | null = null;
    const onControlsChange = () => {
      if (lodDebounce) window.clearTimeout(lodDebounce);
      lodDebounce = window.setTimeout(() => {
        const cam = cameraRef.current;
        const ctrl = controlsRef.current;
        const cont = viewportContainerRef.current;
        if (!cam || !ctrl || !cont) return;
        const dist = cam.position.distanceTo(ctrl.target);
        const bb = tessMetaRef.current?.boundingBox;
        const radius = bb
          ? Math.max(
              40,
              Math.hypot(
                bb.max.x - bb.min.x,
                bb.max.y - bb.min.y,
                bb.max.z - bb.min.z
              ) * 0.5
            )
          : 180;
        const nextPxPerMm =
          cam instanceof THREE.PerspectiveCamera
            ? estimatePxPerMm(dist, cam.fov, cont.clientHeight)
            : cont.clientHeight /
              Math.max(1, (cam.top - cam.bottom) / Math.max(0.01, cam.zoom));
        setPxPerMm((prev) =>
          Math.abs(prev - nextPxPerMm) > 0.4 ? Number(nextPxPerMm.toFixed(2)) : prev
        );
        setCurrentLod((prev) => selectLodWithHysteresis(prev, dist, radius));
      }, 90);

      if (showOutlineRef.current) {
        if (silDebounce) window.clearTimeout(silDebounce);
        silDebounce = window.setTimeout(() => {
          setCameraSettledTick((t) => t + 1);
        }, 140);
      }
    };
    controls.addEventListener('change', onControlsChange);

    // Animation loop (paused when document.hidden is true)
    let rafId = 0;
    let frameCount = 0;
    let lastFpsStamp = performance.now();

    const tick = () => {
      if (document.hidden) {
        rafId = 0;
        return;
      }
      rafId = window.requestAnimationFrame(tick);

      controls.update();
      const renderCam = cameraRef.current ?? activeCamera;
      if (composerRef.current) {
        composerRef.current.render();
      } else {
        renderer.render(scene, renderCam);
      }

      frameCount++;
      const now = performance.now();
      if (now - lastFpsStamp >= 500) {
        const measuredFps = Math.round((frameCount * 1000) / (now - lastFpsStamp));
        setFps(measuredFps);
        setGpuMemoryInfo({
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures,
        });
        frameCount = 0;
        lastFpsStamp = now;

        if (threeDState.autoLod && threeDState.manualLod === 'auto') {
          const evalRes = autoLodMonitorRef.current.evaluate(measuredFps, now);
          if (evalRes.shouldDowngrade) {
            setCurrentLod((prev) => {
              const next = downgradeLodLevel(prev);
              if (next !== prev) setAutoLodTriggered(true);
              return next;
            });
          }
        }
      }
    };

    const startLoop = () => {
      if (!rafId && !document.hidden) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        lastFpsStamp = performance.now();
        frameCount = 0;
        startLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    startLoop();

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (resizeRafId) window.cancelAnimationFrame(resizeRafId);
      if (lodDebounce) window.clearTimeout(lodDebounce);
      if (silDebounce) window.clearTimeout(silDebounce);
      document.removeEventListener('visibilitychange', onVisibility);
      controls.removeEventListener('change', onControlsChange);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      ro.disconnect();
      cameraAnimStopRef.current?.();
      composerRef.current?.dispose();
      composerRef.current = null;
      perspectiveCameraRef.current = null;
      orthoCameraRef.current = null;
      cameraRef.current = null;
      pmremEnvRef.current?.dispose();
      pmremEnvRef.current = null;
      groundGeo.dispose();
      groundMat.dispose();
      axes.dispose();
      if (outlineGroupRef.current) {
        while (outlineGroupRef.current.children.length > 0) {
          const obj = outlineGroupRef.current.children[0] as THREE.LineSegments;
          outlineGroupRef.current.remove(obj);
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
        outlineGroupRef.current = null;
      }
      if (silhouetteGroupRef.current) {
        while (silhouetteGroupRef.current.children.length > 0) {
          const obj = silhouetteGroupRef.current.children[0] as THREE.LineSegments;
          silhouetteGroupRef.current.remove(obj);
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
        silhouetteGroupRef.current = null;
      }
      if (pedimentEdgesGroupRef.current) {
        while (pedimentEdgesGroupRef.current.children.length > 0) {
          const obj = pedimentEdgesGroupRef.current.children[0] as
            | THREE.LineSegments
            | THREE.Mesh;
          pedimentEdgesGroupRef.current.remove(obj);
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
        pedimentEdgesGroupRef.current = null;
      }
      if (profileOverlayGroupRef.current) {
        while (profileOverlayGroupRef.current.children.length > 0) {
          const obj = profileOverlayGroupRef.current.children[0] as
            | THREE.Line
            | THREE.Mesh;
          profileOverlayGroupRef.current.remove(obj);
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
        profileOverlayGroupRef.current = null;
      }
      controls.dispose();
      renderer.dispose();
      rendererRef.current = null;
    };
    // Intentionally initialize renderer once on mount; lighting/mobile flags update dynamically in dedicated effects
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync pixelRatio when mobileMode changes
  useEffect(() => {
    const r = rendererRef.current;
    if (!r) return;
    r.setPixelRatio(
      threeDState.mobileMode ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
  }, [threeDState.mobileMode]);

  // Sync Scene Background, Grid, Axes with UI theme & toggles
  useEffect(() => {
    const scene = sceneRef.current;
    const axes = axesHelperRef.current;
    const gridGroup = gridGroupRef.current;
    if (!scene) return;

    scene.background = new THREE.Color(isDarkUi ? '#0f1115' : '#f1f5f9');

    if (axes) {
      axes.visible = threeDState.showAxes;
    }

    if (gridGroup) {
      while (gridGroup.children.length > 0) {
        const child = gridGroup.children[0] as THREE.GridHelper;
        gridGroup.remove(child);
        child.geometry?.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material?.dispose();
        }
      }
      if (threeDState.showGrid) {
        const modMm = Math.max(20, activeProfile.scaleMmPerModule || 120);
        const span = Math.max(modMm * 12, 1200);
        const divisions = Math.max(6, Math.round(span / modMm));
        const fineGrid = new THREE.GridHelper(
          span,
          divisions * 4,
          isDarkUi ? '#262626' : '#cbd5e1',
          isDarkUi ? '#1c1c1c' : '#e2e8f0'
        );
        fineGrid.position.y = -0.2;
        const majorGrid = new THREE.GridHelper(
          span,
          divisions,
          isDarkUi ? '#525252' : '#64748b',
          isDarkUi ? '#333333' : '#cbd5e1'
        );
        majorGrid.position.y = -0.18;
        gridGroup.add(fineGrid, majorGrid);
      }
    }
  }, [
    isDarkUi,
    threeDState.showAxes,
    threeDState.showGrid,
    activeProfile.scaleMmPerModule,
  ]);

  // Switch active camera seamlessly between Perspective and Orthographic ("Изометрия")
  useEffect(() => {
    const persp = perspectiveCameraRef.current;
    const ortho = orthoCameraRef.current;
    const controls = controlsRef.current;
    const container = viewportContainerRef.current;
    if (!persp || !ortho || !controls) return;

    const currentCam = cameraRef.current;
    const targetCam = projectionMode === 'orthographic' ? ortho : persp;
    if (currentCam === targetCam) return;

    cameraAnimStopRef.current?.();
    const target = controls.target.clone();
    const w = Math.max(100, container?.clientWidth ?? 800);
    const h = Math.max(100, container?.clientHeight ?? 600);
    const aspect = w / h;

    if (currentCam) {
      const viewDir = currentCam.position.clone().sub(target);
      const dist = Math.max(controls.minDistance, viewDir.length());
      if (viewDir.lengthSq() > 1e-6) viewDir.normalize();
      else viewDir.set(0.75, 0.52, 0.85).normalize();

      if (targetCam instanceof THREE.OrthographicCamera) {
        const halfH = dist * Math.tan(THREE.MathUtils.degToRad(persp.fov * 0.5));
        targetCam.left = -halfH * aspect;
        targetCam.right = halfH * aspect;
        targetCam.top = halfH;
        targetCam.bottom = -halfH;
        targetCam.zoom = 1;
        targetCam.position.copy(currentCam.position);
        targetCam.up.copy(currentCam.up);
        targetCam.lookAt(target);
        targetCam.updateProjectionMatrix();
      } else {
        const visibleHalfH =
          ((ortho.top - ortho.bottom) * 0.5) / Math.max(0.01, ortho.zoom);
        const nextDist = Math.max(
          controls.minDistance,
          Math.min(
            controls.maxDistance,
            visibleHalfH / Math.tan(THREE.MathUtils.degToRad(targetCam.fov * 0.5))
          )
        );
        targetCam.aspect = aspect;
        targetCam.position.copy(target).addScaledVector(viewDir, nextDist);
        targetCam.up.copy(currentCam.up);
        targetCam.lookAt(target);
        targetCam.updateProjectionMatrix();
      }
    }

    cameraRef.current = targetCam;
    controls.object = targetCam;
    controls.update();
  }, [projectionMode]);

  // Sync Lighting Modes, Presets, Postprocessing (GTAO/SAO) & Materials
  useEffect(() => {
    const scene = sceneRef.current;
    const renderer = rendererRef.current;
    const camera = cameraRef.current;
    const dirLight = dirLightRef.current;
    const fillLight = fillLightRef.current;
    const ambient = ambientLightRef.current;
    const ground = groundPlaneRef.current;
    const mainMesh = mainMeshRef.current;
    const container = viewportContainerRef.current;

    if (!scene || !renderer || !camera) return;

    const preset = LIGHT_PRESET_VALUES[threeDState.lightPreset];
    const lp = threeDState.lightParams;
    const az = (lp.azimuthDeg * Math.PI) / 180;
    const el = (lp.elevationDeg * Math.PI) / 180;
    const lightDist = 650;

    if (dirLight) {
      dirLight.intensity = lp.intensity;
      dirLight.color.set(preset.keyColor);
      dirLight.position.set(
        lightDist * Math.cos(el) * Math.sin(az),
        lightDist * Math.sin(el),
        lightDist * Math.cos(el) * Math.cos(az)
      );
      dirLight.shadow.radius = lp.shadowSoftness;
      const shadowSize = threeDState.economyMode || threeDState.mobileMode ? 512 : 2048;
      if (dirLight.shadow.mapSize.width !== shadowSize) {
        dirLight.shadow.mapSize.set(shadowSize, shadowSize);
        dirLight.shadow.map?.dispose();
        dirLight.shadow.map = null;
      }
    }

    if (fillLight) {
      fillLight.color.set(preset.fillColor);
      fillLight.intensity = threeDState.lightingMode === 'draft' ? 0.3 : 0.65;
    }

    if (ambient) {
      ambient.intensity = lp.ambient;
    }

    // Environment PMREM only in Realistic (or Path-traced) mode
    if (threeDState.lightingMode === 'realistic' && !threeDState.economyMode) {
      scene.environment = pmremEnvRef.current;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = lp.exposure;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    } else if (threeDState.lightingMode === 'analysis') {
      scene.environment = null;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    } else {
      scene.environment = null;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.shadowMap.type = THREE.PCFShadowMap;
    }

    if (ground) {
      ground.visible =
        !threeDState.economyMode && threeDState.lightingMode !== 'draft';
    }

    // Update main mesh material
    if (mainMesh) {
      const oldMat = mainMesh.material as THREE.Material;
      let nextMat: THREE.Material;
      const baseColor =
        threeDState.lightingMode === 'analysis' ? '#e2e8f0' : '#e7e0d2';
      const op = surfaceOpacityRef.current;
      const isTrans = op < 0.999;

      if (threeDState.economyMode || threeDState.lightingMode === 'draft') {
        nextMat = new THREE.MeshLambertMaterial({
          color: baseColor,
          transparent: isTrans,
          opacity: op,
          depthWrite: !isTrans,
          side: isTrans ? THREE.DoubleSide : THREE.FrontSide,
        });
      } else {
        nextMat = new THREE.MeshStandardMaterial({
          color: baseColor,
          roughness: threeDState.lightingMode === 'realistic' ? 0.62 : 0.78,
          metalness: threeDState.lightingMode === 'realistic' ? 0.04 : 0.0,
          envMapIntensity: threeDState.lightingMode === 'realistic' ? 0.85 : 0.25,
          transparent: isTrans,
          opacity: op,
          depthWrite: !isTrans,
          side: isTrans ? THREE.DoubleSide : THREE.FrontSide,
        });
      }
      mainMesh.castShadow = op > 0.25;
      mainMesh.renderOrder = isTrans ? 1 : 0;
      mainMesh.material = nextMat;
      oldMat?.dispose();
    }

    // Post-processing AO for Architectural Analysis mode
    composerRef.current?.dispose();
    composerRef.current = null;

    if (
      threeDState.lightingMode === 'analysis' &&
      !threeDState.economyMode &&
      container
    ) {
      try {
        const w = Math.max(100, container.clientWidth);
        const h = Math.max(100, container.clientHeight);
        const composer = new EffectComposer(renderer);
        composer.addPass(new RenderPass(scene, camera));

        let aoAdded = false;
        try {
          const gtaoPass = new GTAOPass(scene, camera, w, h);
          gtaoPass.output = GTAOPass.OUTPUT.Default;
          gtaoPass.blendIntensity = 0.85;
          composer.addPass(gtaoPass);
          aoAdded = true;
        } catch {
          aoAdded = false;
        }

        if (!aoAdded) {
          const saoPass = new SAOPass(scene, camera, new THREE.Vector2(w, h));
          saoPass.params.saoBias = 0.5;
          saoPass.params.saoIntensity = 0.025;
          saoPass.params.saoScale = 25;
          saoPass.params.saoKernelRadius = 32;
          composer.addPass(saoPass);
        }

        composer.addPass(new OutputPass());
        composerRef.current = composer;
      } catch {
        composerRef.current = null;
      }
    }
  }, [
    threeDState.lightingMode,
    threeDState.lightPreset,
    threeDState.lightParams,
    threeDState.economyMode,
    threeDState.mobileMode,
    projectionMode,
  ]);

  // Upload TessellationResult BufferGeometry into scene
  useEffect(() => {
    const group = modelGroupRef.current;
    if (!group) return;

    // Dispose old meshes
    while (group.children.length > 0) {
      const child = group.children[0] as THREE.Mesh;
      group.remove(child);
      child.geometry?.dispose();
      if (Array.isArray(child.material)) {
        child.material.forEach((m) => m.dispose());
      } else {
        child.material?.dispose();
      }
    }
    mainMeshRef.current = null;
    highlightMeshRef.current = null;

    if (!tessResult || tessResult.indices.length === 0) {
      tessMetaRef.current = null;
      return;
    }

    tessMetaRef.current = tessResult.meta;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.BufferAttribute(tessResult.positions, 3)
    );
    geo.setAttribute('normal', new THREE.BufferAttribute(tessResult.normals, 3));
    geo.setIndex(new THREE.BufferAttribute(tessResult.indices, 1));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();

    const baseColor =
      threeDState.lightingMode === 'analysis' ? '#e2e8f0' : '#e7e0d2';
    const op = surfaceOpacityRef.current;
    const isTrans = op < 0.999;
    const mat =
      threeDState.economyMode || threeDState.lightingMode === 'draft'
        ? new THREE.MeshLambertMaterial({
            color: baseColor,
            polygonOffset: threeDState.showOutline,
            polygonOffsetFactor: threeDState.showOutline ? 1.5 : 0,
            polygonOffsetUnits: threeDState.showOutline ? 1.5 : 0,
            transparent: isTrans,
            opacity: op,
            depthWrite: !isTrans,
            side: isTrans ? THREE.DoubleSide : THREE.FrontSide,
          })
        : new THREE.MeshStandardMaterial({
            color: baseColor,
            roughness: threeDState.lightingMode === 'realistic' ? 0.62 : 0.78,
            metalness: threeDState.lightingMode === 'realistic' ? 0.04 : 0.0,
            envMapIntensity: threeDState.lightingMode === 'realistic' ? 0.85 : 0.25,
            polygonOffset: threeDState.showOutline,
            polygonOffsetFactor: threeDState.showOutline ? 1.5 : 0,
            polygonOffsetUnits: threeDState.showOutline ? 1.5 : 0,
            transparent: isTrans,
            opacity: op,
            depthWrite: !isTrans,
            side: isTrans ? THREE.DoubleSide : THREE.FrontSide,
          });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'ProfileSolidMesh';
    mesh.castShadow = op > 0.25;
    mesh.receiveShadow = true;
    mesh.renderOrder = isTrans ? 1 : 0;
    group.add(mesh);
    mainMeshRef.current = mesh;

    // Adjust directional shadow camera bounds to fit geometry tightly
    const dirLight = dirLightRef.current;
    if (dirLight && geo.boundingSphere) {
      const r = Math.max(80, geo.boundingSphere.radius * 1.4);
      dirLight.shadow.camera.left = -r;
      dirLight.shadow.camera.right = r;
      dirLight.shadow.camera.top = r;
      dirLight.shadow.camera.bottom = -r;
      dirLight.shadow.camera.updateProjectionMatrix();
    }

    if (!hasAutoFramedRef.current) {
      hasAutoFramedRef.current = true;
      applyViewPreset('iso');
    }
  }, [
    tessResult,
    threeDState.lightingMode,
    threeDState.economyMode,
    threeDState.showOutline,
    applyViewPreset,
  ]);

  // Element selection highlight mesh overlay (supports multi-range matching elementId)
  useEffect(() => {
    const group = modelGroupRef.current;
    const mainMesh = mainMeshRef.current;
    if (!group || !mainMesh || !tessResult) return;

    if (highlightMeshRef.current) {
      group.remove(highlightMeshRef.current);
      highlightMeshRef.current.geometry.dispose();
      (highlightMeshRef.current.material as THREE.Material).dispose();
      highlightMeshRef.current = null;
    }

    if (!selectedElementId) return;
    const matchingRanges = tessResult.meta.elementRanges.filter(
      (r) => r.elementId === selectedElementId && r.count > 0
    );
    if (matchingRanges.length === 0) return;

    const totalCount = matchingRanges.reduce((acc, r) => acc + r.count, 0);
    const subIndices = new Uint32Array(totalCount);
    let cursor = 0;
    for (const r of matchingRanges) {
      subIndices.set(
        tessResult.indices.subarray(r.startIndex, r.startIndex + r.count),
        cursor
      );
      cursor += r.count;
    }

    const hlGeo = new THREE.BufferGeometry();
    hlGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(tessResult.positions, 3)
    );
    hlGeo.setAttribute('normal', new THREE.BufferAttribute(tessResult.normals, 3));
    hlGeo.setIndex(new THREE.BufferAttribute(subIndices, 1));

    const hlOp = surfaceOpacityRef.current;
    const hlTrans = hlOp < 0.999;
    const hlMat = new THREE.MeshStandardMaterial({
      color: '#f59e0b',
      emissive: '#b45309',
      emissiveIntensity: 0.45,
      roughness: 0.45,
      polygonOffset: true,
      polygonOffsetFactor: threeDState.showOutline ? 0.75 : -1,
      polygonOffsetUnits: threeDState.showOutline ? 0.75 : -1,
      transparent: hlTrans,
      opacity: hlTrans ? Math.min(0.85, Math.max(0.15, hlOp)) : 1,
      depthWrite: !hlTrans,
      side: hlTrans ? THREE.DoubleSide : THREE.FrontSide,
    });
    const hlMesh = new THREE.Mesh(hlGeo, hlMat);
    hlMesh.name = 'SelectedElementHighlight';
    hlMesh.renderOrder = hlTrans ? 2 : 0;
    group.add(hlMesh);
    highlightMeshRef.current = hlMesh;
  }, [selectedElementId, tessResult, threeDState.showOutline]);

  // Apply surface opacity changes directly to mesh planes (never to outline lines)
  useEffect(() => {
    const isTrans = surfaceOpacity < 0.999;
    const mainMesh = mainMeshRef.current;
    if (mainMesh && mainMesh.material) {
      const mat = mainMesh.material as
        | THREE.MeshStandardMaterial
        | THREE.MeshLambertMaterial;
      mat.transparent = isTrans;
      mat.opacity = surfaceOpacity;
      mat.depthWrite = !isTrans;
      mat.side = isTrans ? THREE.DoubleSide : THREE.FrontSide;
      mat.needsUpdate = true;
      mainMesh.castShadow = surfaceOpacity > 0.25;
      mainMesh.renderOrder = isTrans ? 1 : 0;
    }
    const hlMesh = highlightMeshRef.current;
    if (hlMesh && hlMesh.material) {
      const hlMat = hlMesh.material as THREE.MeshStandardMaterial;
      hlMat.transparent = isTrans;
      hlMat.opacity = isTrans ? Math.min(0.85, Math.max(0.15, surfaceOpacity)) : 1;
      hlMat.depthWrite = !isTrans;
      hlMat.side = isTrans ? THREE.DoubleSide : THREE.FrontSide;
      hlMat.needsUpdate = true;
      hlMesh.renderOrder = isTrans ? 2 : 0;
    }
  }, [surfaceOpacity, tessResult, selectedElementId]);

  // Architectural element edge outline overlay (skips curve-approximation edges)
  useEffect(() => {
    const outlineGroup = outlineGroupRef.current;
    if (!outlineGroup) return;

    while (outlineGroup.children.length > 0) {
      const obj = outlineGroup.children[0] as THREE.LineSegments;
      outlineGroup.remove(obj);
      obj.geometry?.dispose();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose());
      } else {
        obj.material?.dispose();
      }
    }

    const showStructuralEdges =
      threeDState.showOutline || isAnyPedimentEdgePickActive;
    outlineGroup.visible = showStructuralEdges;
    if (
      !showStructuralEdges ||
      !tessResult?.edgePositions ||
      tessResult.edgePositions.length < 6
    ) {
      return;
    }

    if (isDripEdgePickActive) {
      const edges = tessResult.edgePositions;
      const horizPos: number[] = [];
      const otherPos: number[] = [];
      for (let i = 0; i + 5 < edges.length; i += 6) {
        const a = { x: edges[i], y: edges[i + 1], z: edges[i + 2] };
        const b = { x: edges[i + 3], y: edges[i + 4], z: edges[i + 5] };
        const target = isHorizontalEdge3D(a, b) ? horizPos : otherPos;
        target.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }

      if (otherPos.length >= 6) {
        const otherGeo = new THREE.BufferGeometry();
        otherGeo.setAttribute(
          'position',
          new THREE.Float32BufferAttribute(otherPos, 3)
        );
        const otherMat = new THREE.LineBasicMaterial({
          color: isDarkUi ? '#64748b' : '#94a3b8',
          depthTest: true,
          depthWrite: false,
          transparent: true,
          opacity: 0.25,
        });
        const otherLines = new THREE.LineSegments(otherGeo, otherMat);
        otherLines.name = 'StructuralOutlineOtherLines';
        otherLines.renderOrder = 3;
        outlineGroup.add(otherLines);
      }

      if (horizPos.length >= 6) {
        const horizGeo = new THREE.BufferGeometry();
        horizGeo.setAttribute(
          'position',
          new THREE.Float32BufferAttribute(horizPos, 3)
        );
        const horizMat = new THREE.LineBasicMaterial({
          color: isDarkUi ? '#e2e8f0' : '#0f172a',
          depthTest: true,
          depthWrite: false,
          transparent: true,
          opacity: 0.96,
        });
        const horizLines = new THREE.LineSegments(horizGeo, horizMat);
        horizLines.name = 'StructuralOutlineHorizontalLines';
        horizLines.renderOrder = 4;
        outlineGroup.add(horizLines);
      }
      return;
    }

    const edgeGeo = new THREE.BufferGeometry();
    edgeGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(tessResult.edgePositions, 3)
    );
    const isTranslucentPlanes = surfaceOpacity < 0.999;
    const edgeMat = new THREE.LineBasicMaterial({
      color: isAnyPedimentEdgePickActive
        ? isDarkUi
          ? '#94a3b8'
          : '#334155'
        : isTranslucentPlanes && isDarkUi
          ? '#e2e8f0'
          : '#111827',
      depthTest: true,
      depthWrite: false,
      transparent: false,
      opacity: 1,
    });
    const lines = new THREE.LineSegments(edgeGeo, edgeMat);
    lines.name = 'StructuralOutlineLines';
    lines.renderOrder = 4;
    outlineGroup.add(lines);
  }, [
    tessResult,
    threeDState.showOutline,
    isAnyPedimentEdgePickActive,
    isDripEdgePickActive,
    isDarkUi,
    surfaceOpacity,
  ]);

  // View-dependent silhouette contours on smooth curved bodies (e.g., column entasis, torus, cavetto)
  useEffect(() => {
    const silGroup = silhouetteGroupRef.current;
    if (!silGroup) return;

    while (silGroup.children.length > 0) {
      const obj = silGroup.children[0] as THREE.LineSegments;
      silGroup.remove(obj);
      obj.geometry?.dispose();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose());
      } else {
        obj.material?.dispose();
      }
    }

    const activeCam = cameraRef.current;
    const showContours =
      threeDState.showOutline && !isDripEdgePickActive && !!tessResult && !!activeCam;
    silGroup.visible = showContours;
    if (!showContours || !tessResult || !activeCam) {
      return;
    }

    const silPositions = extractSilhouetteEdges(tessResult, activeCam);
    if (silPositions.length < 6) return;

    const silGeo = new THREE.BufferGeometry();
    silGeo.setAttribute('position', new THREE.BufferAttribute(silPositions, 3));
    const isTranslucentPlanes = surfaceOpacity < 0.999;
    const silMat = new THREE.LineBasicMaterial({
      color: isTranslucentPlanes && isDarkUi ? '#e2e8f0' : '#111827',
      depthTest: true,
      depthWrite: false,
      transparent: false,
      opacity: 1,
    });
    const silLines = new THREE.LineSegments(silGeo, silMat);
    silLines.name = 'SilhouetteContourLines';
    silLines.renderOrder = 5;
    silGroup.add(silLines);
  }, [
    tessResult,
    threeDState.showOutline,
    isDripEdgePickActive,
    projectionMode,
    cameraSettledTick,
    isDarkUi,
    surfaceOpacity,
  ]);

  // Pediment selected edges + hovered edge + tympanum polygon preview
  useEffect(() => {
    const group = pedimentEdgesGroupRef.current;
    if (!group) return;

    while (group.children.length > 0) {
      const obj = group.children[0] as THREE.LineSegments | THREE.Mesh;
      group.remove(obj);
      obj.geometry?.dispose();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose());
      } else {
        obj.material?.dispose();
      }
    }

    group.visible = threeDState.operator === 'pediment';
    if (threeDState.operator !== 'pediment') return;

    const bb = tessResult?.meta.boundingBox;
    const span = bb
      ? Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, 100)
      : 400;

    const isHoveredAlreadySelected =
      hoveredPedimentEdge !== null &&
      (selectedPedimentEdges.some((s) => segmentsEqual3D(s, hoveredPedimentEdge)) ||
        (selectedDripEdge !== null &&
          segmentsEqual3D(selectedDripEdge, hoveredPedimentEdge)));

    if (
      hoveredPedimentEdge &&
      isAnyPedimentEdgePickActive &&
      !isHoveredAlreadySelected
    ) {
      appendPedimentEdgeHighlight(group, hoveredPedimentEdge, '#38bdf8', 9, false, span);
    }

    selectedPedimentEdges.forEach((seg, idx) => {
      appendPedimentEdgeHighlight(
        group,
        seg,
        idx === 0 ? '#10b981' : '#f59e0b',
        10,
        true,
        span
      );
    });

    if (tympanumCandidate?.valid && tympanumCandidate.polygon.length >= 3) {
      const poly = tympanumCandidate.polygon;
      const pos: number[] = [];
      for (let i = 1; i + 1 < poly.length; i++) {
        pos.push(
          poly[0].x,
          poly[0].y,
          poly[0].z,
          poly[i].x,
          poly[i].y,
          poly[i].z,
          poly[i + 1].x,
          poly[i + 1].y,
          poly[i + 1].z
        );
      }
      const pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const pMat = new THREE.MeshBasicMaterial({
        color: '#10b981',
        transparent: true,
        opacity: 0.25,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const pMesh = new THREE.Mesh(pGeo, pMat);
      pMesh.renderOrder = 8;
      group.add(pMesh);
    }

    if (selectedDripEdge) {
      appendPedimentEdgeHighlight(group, selectedDripEdge, '#10b981', 10, true, span);
    }

    if (slopedDripCandidate?.valid) {
      appendPedimentEdgeHighlight(
        group,
        slopedDripCandidate.offsetEdge,
        '#f59e0b',
        10,
        true,
        span
      );
      const poly = slopedDripCandidate.polygon;
      const pos = [
        poly[0].x,
        poly[0].y,
        poly[0].z,
        poly[1].x,
        poly[1].y,
        poly[1].z,
        poly[2].x,
        poly[2].y,
        poly[2].z,
        poly[0].x,
        poly[0].y,
        poly[0].z,
        poly[2].x,
        poly[2].y,
        poly[2].z,
        poly[3].x,
        poly[3].y,
        poly[3].z,
      ];
      const pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const pMat = new THREE.MeshBasicMaterial({
        color: '#06b6d4',
        transparent: true,
        opacity: 0.26,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const pMesh = new THREE.Mesh(pGeo, pMat);
      pMesh.renderOrder = 8;
      group.add(pMesh);
    }
  }, [
    threeDState.operator,
    isAnyPedimentEdgePickActive,
    selectedPedimentEdges,
    hoveredPedimentEdge,
    tympanumCandidate,
    selectedDripEdge,
    slopedDripCandidate,
    tessResult,
  ]);

  // Interactive Source 2D Profile Overlay directly on the 3D model
  useEffect(() => {
    const overlayGroup = profileOverlayGroupRef.current;
    if (!overlayGroup) return;

    const disposeChildren = () => {
      while (overlayGroup.children.length > 0) {
        const obj = overlayGroup.children[0] as THREE.Line | THREE.Mesh;
        overlayGroup.remove(obj);
        obj.geometry?.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material?.dispose();
        }
      }
    };
    disposeChildren();

    const isSweepMultiMode =
      threeDState.operator === 'sweep' &&
      threeDState.sweep.pathKind === 'composition';
    overlayGroup.visible = threeDState.showSourceProfile || isSweepMultiMode;
    if (!overlayGroup.visible) {
      return;
    }
    if (!isSweepMultiMode && activeProfile.segments.length === 0) {
      return;
    }

    const lodCfg = getLodConfig(effectiveLod);
    const openingOverlay =
      threeDState.operator === 'opening'
        ? getOpeningOverlayData(
            activeProfile,
            {
              pathKind: threeDState.opening.pathKind,
              widthMm: threeDState.opening.widthMm,
              heightMm: threeDState.opening.heightMm,
              archRiseMm: threeDState.opening.archRiseMm,
              customPoints: threeDState.opening.customPoints,
              closedPath: threeDState.opening.closedPath,
              profileDepthMm: threeDState.opening.profileDepthMm,
              profileWidthMm: threeDState.opening.profileWidthMm,
              rotationDeg: threeDState.opening.rotationDeg,
              mirrorProfile: threeDState.opening.mirrorProfile,
              anchorMode: threeDState.opening.anchorMode,
              alignPathToAnchor: Boolean(threeDState.opening.alignPathToAnchor),
              offsetOutwardMm: threeDState.opening.offsetOutwardMm,
              offsetZMm: threeDState.opening.offsetZMm,
              sandrikElementIds: threeDState.opening.sandrikElementIds,
              sillElementIds: threeDState.opening.sillElementIds ?? [],
              sillOverhangMm: threeDState.opening.sillOverhangMm ?? 50,
              sillOffsetYMm: threeDState.opening.sillOffsetYMm ?? 0,
            },
            effectiveLod
          )
        : null;
    const sweepCompositionProfile =
      threeDState.operator === 'sweep' &&
      threeDState.sweep.pathKind === 'composition' &&
      selectedSweepPath &&
      selectedSweepPath.profileAttached !== false
        ? resolveSweepPathProfile(selectedSweepPath.profileKey)
        : null;
    const overlayProfile =
      openingOverlay?.scaledProfile ?? sweepCompositionProfile ?? activeProfile;
    const overlayElementsInfo = openingOverlay
      ? extractProfileElementsInfo(overlayProfile)
      : sweepCompositionProfile
        ? extractProfileElementsInfo(sweepCompositionProfile)
        : profileElementsInfo;
    const yOffset = overlayProfile.bounds.minY;

    // Determine exact 3D placement matching active operator's profile cross-section
    let mapPt2DTo3D: (px: number, py: number) => THREE.Vector3;

    if (threeDState.operator === 'extrude') {
      const depth = Math.max(0.1, Math.abs(threeDState.extrude.depthMm || 100));
      const dir = threeDState.extrude.direction;
      const zMax = dir === 'positive' ? depth : dir === 'negative' ? 0 : depth * 0.5;
      mapPt2DTo3D = (px, py) => new THREE.Vector3(px, py, zMax + 0.35);
    } else if (threeDState.operator === 'sweep') {
      if (threeDState.sweep.pathKind === 'composition') {
        const activePathItem = selectedSweepPath;
        const activePathProf = activePathItem
          ? resolveSweepPathProfile(activePathItem.profileKey)
          : activeProfile;
        if (activePathItem && activePathItem.points.length >= 2) {
          const pathPts = buildSweepPathPoints(
            {
              kind: 'custom',
              points: activePathItem.points,
              curveSpec: activePathItem.curveSpec,
              closed: activePathItem.closed,
            },
            lodCfg
          );
          const frames = buildSweepFrames(pathPts, threeDState.sweep.orient);
          const f0 = frames[0];
          const pathYOff = activePathProf.bounds.minY;
          const swAnchorX =
            threeDState.sweep.alignPathToAnchor && activePathProf.anchorPointMm
              ? activePathProf.anchorPointMm.x
              : 0;
          const swAnchorY =
            threeDState.sweep.alignPathToAnchor && activePathProf.anchorPointMm
              ? activePathProf.anchorPointMm.y - pathYOff
              : 0;
          const rad = ((activePathItem.angleDeg ?? 0) * Math.PI) / 180;
          const cosA = Math.cos(rad);
          const sinA = Math.sin(rad);
          const offX = activePathItem.offsetXMm ?? 0;
          const offY = activePathItem.offsetYMm ?? 0;
          mapPt2DTo3D = (px, py) => {
            const rawX = px - swAnchorX;
            const rawY = py - swAnchorY;
            const lx = rawX * cosA - rawY * sinA + offX;
            const ly = rawX * sinA + rawY * cosA + offY;
            return new THREE.Vector3(
              f0.origin.x + f0.right.x * lx + f0.up.x * ly - f0.tangent.x * 0.35,
              f0.origin.y + f0.right.y * lx + f0.up.y * ly - f0.tangent.y * 0.35,
              f0.origin.z + f0.right.z * lx + f0.up.z * ly - f0.tangent.z * 0.35
            );
          };
        } else {
          mapPt2DTo3D = (px, py) => new THREE.Vector3(px, py, 0);
        }
      } else {
        const pathPts = buildSweepPathPoints(
          {
            kind: threeDState.sweep.pathKind,
            length_mm: threeDState.sweep.lengthMm,
            radius_mm: threeDState.sweep.radiusMm,
            angleDeg: threeDState.sweep.angleDeg,
            points: threeDState.sweep.customPoints,
          },
          lodCfg
        );
        const frames = buildSweepFrames(pathPts, threeDState.sweep.orient);
        const f0 = frames[0];
        const swAnchorX =
          threeDState.sweep.alignPathToAnchor && activeProfile.anchorPointMm
            ? activeProfile.anchorPointMm.x
            : 0;
        const swAnchorY =
          threeDState.sweep.alignPathToAnchor && activeProfile.anchorPointMm
            ? activeProfile.anchorPointMm.y - yOffset
            : 0;
        mapPt2DTo3D = (px, py) => {
          const lx = px - swAnchorX;
          const ly = py - swAnchorY;
          return new THREE.Vector3(
            f0.origin.x + f0.right.x * lx + f0.up.x * ly - f0.tangent.x * 0.35,
            f0.origin.y + f0.right.y * lx + f0.up.y * ly - f0.tangent.y * 0.35,
            f0.origin.z + f0.right.z * lx + f0.up.z * ly - f0.tangent.z * 0.35
          );
        };
      }
    } else if (threeDState.operator === 'loft') {
      if (threeDState.loft.axis === 'y') {
        mapPt2DTo3D = (px, py) => new THREE.Vector3(px, 0.35, py);
      } else {
        mapPt2DTo3D = (px, py) => new THREE.Vector3(px, py, -0.35);
      }
    } else if (threeDState.operator === 'pediment') {
      const halfW = Math.max(20, threeDState.pediment.widthMm * 0.5);
      const alphaRad = (Math.max(2, Math.min(60, threeDState.pediment.angleDeg)) * Math.PI) / 180;
      const dxMitre =
        threeDState.pediment.jointMode === 'vignola' ? 0 : Math.tan(alphaRad * 0.5);
      const xOff = activeProfile.bounds.minX;
      mapPt2DTo3D = (px, py) =>
        new THREE.Vector3(-halfW - dxMitre * py, py, px - xOff);
    } else if (openingOverlay?.startFrame) {
      const f0 = openingOverlay.startFrame;
      const opXOff = overlayProfile.bounds.minX;
      mapPt2DTo3D = (px, py) => {
        const lx = px - opXOff;
        return new THREE.Vector3(
          f0.origin.x + f0.right.x * lx + f0.up.x * py - f0.tangent.x * 0.35,
          f0.origin.y + f0.right.y * lx + f0.up.y * py - f0.tangent.y * 0.35,
          f0.origin.z + f0.right.z * lx + f0.up.z * py - f0.tangent.z * 0.35
        );
      };
    } else {
      // Revolve & Hybrid: source meridian cross-section lies at Z = 0
      mapPt2DTo3D = (px, py) => new THREE.Vector3(px, py, 0);
    }

    // Draw interactive sweep trajectory guides & attached per-path 2D profile contours
    if (
      threeDState.operator === 'sweep' &&
      threeDState.sweep.pathKind === 'composition'
    ) {
      for (const pathItem of compositionPaths) {
        if (!pathItem.visible || pathItem.points.length < 2) continue;
        const smoothPts = pathItem.curveSpec
          ? evaluateCompositionCurveSpecPoints(pathItem.curveSpec, {
              maxChordErrorMm: 0.08,
              minSegments: 48,
              maxSegments: 512,
              excludeClosingDuplicate: false,
            })
          : pathItem.points;
        const pts = smoothPts.map(
          (p) => new THREE.Vector3(p.x, p.y + 0.4, p.z)
        );
        if (
          pathItem.closed &&
          pts.length >= 3 &&
          pts[0].distanceTo(pts[pts.length - 1]) > 0.05
        ) {
          pts.push(pts[0].clone());
        }
        const isPathSel = selectedSweepPath?.id === pathItem.id;
        const pathGeo = new THREE.BufferGeometry().setFromPoints(pts);
        const pathMat = new THREE.LineBasicMaterial({
          color: isPathSel ? '#f59e0b' : pathItem.color || '#10b981',
          depthTest: false,
          depthWrite: false,
          transparent: true,
          opacity: isPathSel ? 1 : 0.85,
        });
        const pathLine = new THREE.Line(pathGeo, pathMat);
        pathLine.renderOrder = isPathSel ? 18 : 14;
        pathLine.userData = { sweepPathId: pathItem.id };
        overlayGroup.add(pathLine);

        // Render attached 2D profile contour for non-selected paths (selected path uses full interactive overlay below)
        if (!isPathSel && pathItem.profileAttached !== false) {
          const itemProf = resolveSweepPathProfile(pathItem.profileKey);
          if (itemProf.segments.length > 0) {
            const pathPtsForFrame = buildSweepPathPoints(
              {
                kind: 'custom',
                points: pathItem.points,
                curveSpec: pathItem.curveSpec,
                closed: pathItem.closed,
              },
              lodCfg
            );
            const itemFrames = buildSweepFrames(
              pathPtsForFrame,
              threeDState.sweep.orient
            );
            const pf0 = itemFrames[0];
            if (pf0) {
              const itemYOff = itemProf.bounds.minY;
              const pAnchorX =
                threeDState.sweep.alignPathToAnchor && itemProf.anchorPointMm
                  ? itemProf.anchorPointMm.x
                  : 0;
              const pAnchorY =
                threeDState.sweep.alignPathToAnchor && itemProf.anchorPointMm
                  ? itemProf.anchorPointMm.y - itemYOff
                  : 0;
              const prad = ((pathItem.angleDeg ?? 0) * Math.PI) / 180;
              const pCos = Math.cos(prad);
              const pSin = Math.sin(prad);
              const pOffX = pathItem.offsetXMm ?? 0;
              const pOffY = pathItem.offsetYMm ?? 0;
              const mapItemPt = (px: number, py: number) => {
                const rawX = px - pAnchorX;
                const rawY = py - pAnchorY;
                const lx = rawX * pCos - rawY * pSin + pOffX;
                const ly = rawX * pSin + rawY * pCos + pOffY;
                return new THREE.Vector3(
                  pf0.origin.x + pf0.right.x * lx + pf0.up.x * ly - pf0.tangent.x * 0.35,
                  pf0.origin.y + pf0.right.y * lx + pf0.up.y * ly - pf0.tangent.y * 0.35,
                  pf0.origin.z + pf0.right.z * lx + pf0.up.z * ly - pf0.tangent.z * 0.35
                );
              };
              const profMat = new THREE.LineBasicMaterial({
                color: pathItem.color || (isDarkUi ? '#38bdf8' : '#0284c7'),
                depthTest: false,
                depthWrite: false,
                transparent: true,
                opacity: 0.78,
              });
              for (const seg of [...itemProf.segments, ...itemProf.closingSegments]) {
                const sPts = sampleSegmentPoints2D(seg, itemYOff, pxPerMm, effectiveLod);
                if (sPts.length < 2) continue;
                const sGeo = new THREE.BufferGeometry().setFromPoints(
                  sPts.map((pt) => mapItemPt(pt.x, pt.y))
                );
                const sLine = new THREE.Line(sGeo, profMat);
                sLine.renderOrder = 15;
                sLine.userData = { sweepPathId: pathItem.id };
                overlayGroup.add(sLine);
              }
            }
          }
        }
      }
      if (
        !selectedSweepPath ||
        selectedSweepPath.profileAttached === false ||
        (!threeDState.showSourceProfile && !isCompositionOperatorOpen)
      ) {
        return;
      }
    } else if (
      (threeDState.operator === 'sweep' && !threeDState.sweep.primaryPathHidden) ||
      threeDState.operator === 'hybrid'
    ) {
      const pathPts = buildSweepPathPoints(
        threeDState.operator === 'hybrid'
          ? {
              kind: threeDState.hybrid.sweepPathKind,
              length_mm: threeDState.hybrid.sweepLengthMm,
              centered: threeDState.hybrid.sweepCentered,
              radius_mm: threeDState.hybrid.sweepRadiusMm,
              angleDeg: threeDState.hybrid.sweepAngleDeg,
              points: threeDState.hybrid.sweepCustomPoints,
              horizontal: threeDState.hybrid.sweepPathKind !== 'custom',
            }
          : {
              kind: threeDState.sweep.pathKind === 'composition' ? 'custom' : threeDState.sweep.pathKind,
              length_mm: threeDState.sweep.lengthMm,
              radius_mm: threeDState.sweep.radiusMm,
              angleDeg: threeDState.sweep.angleDeg,
              points: threeDState.sweep.customPoints,
            },
        lodCfg
      );
      if (pathPts.length >= 2) {
        const isPrimarySelected =
          threeDState.operator === 'sweep' &&
          threeDState.sweep.selectedPathId === '__primary__';
        const pathGeo = new THREE.BufferGeometry().setFromPoints(
          pathPts.map((p) => new THREE.Vector3(p.x, p.y + 0.4, p.z))
        );
        const pathMat = new THREE.LineBasicMaterial({
          color: isPrimarySelected ? '#f59e0b' : '#10b981',
          depthTest: false,
          depthWrite: false,
          transparent: true,
          opacity: isPrimarySelected ? 1 : 0.72,
        });
        const pathLine = new THREE.Line(pathGeo, pathMat);
        pathLine.renderOrder = isPrimarySelected ? 18 : 14;
        if (threeDState.operator === 'sweep') {
          pathLine.userData = { sweepPathId: '__primary__' };
        }
        overlayGroup.add(pathLine);
      }
      if (threeDState.operator === 'sweep' && !threeDState.showSourceProfile) {
        return;
      }
    }

    // Draw opening trajectory guide in Opening mode
    if (openingOverlay && openingOverlay.path.length >= 2) {
      const guidePts = openingOverlay.path.map(
        (p) => new THREE.Vector3(p.x, p.y, p.z - 0.5)
      );
      if (openingOverlay.closedPath) {
        guidePts.push(guidePts[0].clone());
      }
      const pathGeo = new THREE.BufferGeometry().setFromPoints(guidePts);
      const pathMat = new THREE.LineBasicMaterial({
        color: '#10b981',
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0.78,
      });
      const pathLine = new THREE.Line(pathGeo, pathMat);
      pathLine.renderOrder = 14;
      overlayGroup.add(pathLine);
    }

    // Draw clickable curves per profile segment (dual pass: foreground + X-ray through solid)
    for (const seg of overlayProfile.segments) {
      const pts2d = sampleSegmentPoints2D(seg, yOffset, pxPerMm, effectiveLod);
      if (pts2d.length < 2) continue;

      const isSelected = selectedElementId === seg.elementId;
      const isSandrik =
        threeDState.operator === 'opening' &&
        threeDState.opening.sandrikElementIds.includes(seg.elementId);
      const isSill =
        threeDState.operator === 'opening' &&
        !isSandrik &&
        (threeDState.opening.sillElementIds ?? []).includes(seg.elementId);
      const hybridMode: HybridElementMode | null =
        threeDState.operator === 'hybrid'
          ? threeDState.hybrid.elementModes[seg.elementId] ??
            threeDState.hybrid.defaultMode
          : null;

      let lineColor = isDarkUi ? '#38bdf8' : '#0284c7';
      if (isSelected) {
        lineColor = '#f59e0b';
      } else if (isSandrik) {
        lineColor = '#f97316';
      } else if (isSill) {
        lineColor = '#14b8a6';
      } else if (hybridMode === 'sweep') {
        lineColor = '#10b981';
      } else if (hybridMode === 'square') {
        lineColor = isDarkUi ? '#c084fc' : '#9333ea';
      }

      const pts3d = pts2d.map((p) => mapPt2DTo3D(p.x, p.y));

      const fgGeo = new THREE.BufferGeometry().setFromPoints(pts3d);
      const fgMat = new THREE.LineBasicMaterial({
        color: lineColor,
        depthTest: true,
      });
      const fgLine = new THREE.Line(fgGeo, fgMat);
      fgLine.renderOrder = isSelected ? 18 : 16;
      fgLine.userData = {
        elementId: seg.elementId,
        elementName: seg.elementName,
      };
      overlayGroup.add(fgLine);

      const xrayGeo = new THREE.BufferGeometry().setFromPoints(pts3d);
      const xrayMat = new THREE.LineBasicMaterial({
        color: lineColor,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: isSelected ? 0.95 : 0.48,
      });
      const xrayLine = new THREE.Line(xrayGeo, xrayMat);
      xrayLine.renderOrder = isSelected ? 17 : 15;
      xrayLine.userData = {
        elementId: seg.elementId,
        elementName: seg.elementName,
      };
      overlayGroup.add(xrayLine);
    }

    // Subtle closing contour lines
    if (overlayProfile.closingSegments.length > 0) {
      for (const seg of overlayProfile.closingSegments) {
        const pts3d = [
          mapPt2DTo3D(seg.start.x, seg.start.y - yOffset),
          mapPt2DTo3D(seg.end.x, seg.end.y - yOffset),
        ];
        const closeGeo = new THREE.BufferGeometry().setFromPoints(pts3d);
        const closeMat = new THREE.LineBasicMaterial({
          color: isDarkUi ? '#737373' : '#94a3b8',
          depthTest: false,
          depthWrite: false,
          transparent: true,
          opacity: 0.35,
        });
        const closeLine = new THREE.Line(closeGeo, closeMat);
        closeLine.renderOrder = 14;
        overlayGroup.add(closeLine);
      }
    }

    // Node markers at start/end of each architectural element for crisp visual boundaries & picking
    const profileDiag = Math.max(
      40,
      Math.hypot(overlayProfile.bounds.widthMm, overlayProfile.bounds.heightMm)
    );
    const nodeRadius = Math.max(1.2, Math.min(4.5, profileDiag * 0.011));
    for (const elInfo of overlayElementsInfo) {
      const isSelected = selectedElementId === elInfo.elementId;
      const isSandrik =
        threeDState.operator === 'opening' &&
        threeDState.opening.sandrikElementIds.includes(elInfo.elementId);
      const isSill =
        threeDState.operator === 'opening' &&
        !isSandrik &&
        (threeDState.opening.sillElementIds ?? []).includes(elInfo.elementId);
      const hybridMode: HybridElementMode | null =
        threeDState.operator === 'hybrid'
          ? threeDState.hybrid.elementModes[elInfo.elementId] ??
            threeDState.hybrid.defaultMode
          : null;
      const nodeColor = isSelected
        ? '#fbbf24'
        : isSandrik
          ? '#f97316'
          : isSill
            ? '#14b8a6'
            : hybridMode === 'sweep'
              ? '#10b981'
              : hybridMode === 'square'
                ? isDarkUi
                  ? '#c084fc'
                  : '#9333ea'
                : isDarkUi
                  ? '#38bdf8'
                  : '#0284c7';

      const positionsToMark = isSelected ? [elInfo.start, elInfo.end] : [elInfo.start];
      for (const pt of positionsToMark) {
        const dotGeo = new THREE.SphereGeometry(
          isSelected ? nodeRadius * 1.45 : nodeRadius,
          10,
          10
        );
        const dotMat = new THREE.MeshBasicMaterial({
          color: nodeColor,
          depthTest: false,
          depthWrite: false,
          transparent: true,
          opacity: isSelected ? 0.98 : 0.72,
        });
        const dot = new THREE.Mesh(dotGeo, dotMat);
        dot.position.copy(mapPt2DTo3D(pt.x, pt.y - yOffset));
        dot.renderOrder = isSelected ? 20 : 17;
        dot.userData = {
          elementId: elInfo.elementId,
          elementName: elInfo.elementName,
        };
        overlayGroup.add(dot);
      }
    }

    // Highlight 2D profile anchor point in Opening / Sweep modes
    if (
      (threeDState.operator === 'opening' || threeDState.operator === 'sweep') &&
      overlayProfile.anchorPointMm
    ) {
      const anchorDotGeo = new THREE.SphereGeometry(nodeRadius * 1.55, 12, 12);
      const isPinnedToPath =
        threeDState.operator === 'opening'
          ? Boolean(threeDState.opening.alignPathToAnchor)
          : Boolean(threeDState.sweep.alignPathToAnchor);
      const anchorDotMat = new THREE.MeshBasicMaterial({
        color: isPinnedToPath ? '#10b981' : '#f43f5e',
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0.95,
      });
      const anchorDot = new THREE.Mesh(anchorDotGeo, anchorDotMat);
      anchorDot.position.copy(
        mapPt2DTo3D(
          overlayProfile.anchorPointMm.x,
          overlayProfile.anchorPointMm.y - yOffset
        )
      );
      anchorDot.renderOrder = 22;
      overlayGroup.add(anchorDot);
    }
  }, [
    activeProfile,
    compositionPaths,
    profileElementsInfo,
    resolveSweepPathProfile,
    selectedSweepPath,
    threeDState.showSourceProfile,
    threeDState.operator,
    threeDState.extrude,
    threeDState.sweep,
    threeDState.loft.axis,
    threeDState.hybrid,
    threeDState.pediment,
    threeDState.opening,
    selectedElementId,
    effectiveLod,
    isCompositionOperatorOpen,
    pxPerMm,
    isDarkUi,
    tessResult,
  ]);

  // Sync pause state into active WebGPU Path Tracer without recreating GPU resources
  useEffect(() => {
    pathTracePausedRef.current = pathTracePaused;
    pathTraceSessionRef.current?.setPaused(pathTracePaused);
  }, [pathTracePaused]);

  // Lazily loaded WebGPU Path Tracer (runs ONLY after explicit user activation)
  useEffect(() => {
    if (
      threeDState.lightingMode !== 'pathtraced' ||
      !pathTraceArmed ||
      !webGpuSupported ||
      threeDState.mobileMode
    ) {
      return;
    }

    const ptCanvas = pathTraceCanvasRef.current;
    const mainCamera = cameraRef.current;
    const controls = controlsRef.current;
    const container = viewportContainerRef.current;
    if (!ptCanvas || !mainCamera || !container || !tessResult) {
      return;
    }

    let cancelled = false;
    let session: WebGpuPathTracerSession | null = null;

    const run = async () => {
      try {
        setPathTraceLoading(true);
        setPathTraceStatus('Загрузка WebGPU трассировщика…');
        const { startWebGpuPathTracer } = await import(
          '@/lib/three-d/webgpu-pathtracer'
        );
        if (cancelled) return;

        const isSw = rendererRef.current?.getContext()
          ? detectIsSoftwareWebGL(rendererRef.current.getContext())
          : false;

        session = await startWebGpuPathTracer({
          canvas: ptCanvas,
          container,
          camera: mainCamera,
          tessResult,
          isDarkUi,
          lightPosition: dirLightRef.current?.position,
          maxSamples: isSw ? 32 : 128,
          initialPaused: pathTracePausedRef.current,
          onStatus: (status) => {
            if (!cancelled) setPathTraceStatus(status);
          },
          onSamples: (samples) => {
            if (!cancelled) setPathTraceSamples(samples);
          },
          onCameraChangeSubscribe: (listener) => {
            controls?.addEventListener('change', listener);
            return () => controls?.removeEventListener('change', listener);
          },
          isCancelled: () => cancelled,
        });

        if (cancelled) {
          session?.dispose();
          session = null;
          return;
        }
        pathTraceSessionRef.current = session;
      } catch (err) {
        if (!cancelled) {
          setPathTraceStatus(
            err instanceof Error
              ? `WebGPU недоступен: ${err.message}`
              : 'Не удалось запустить WebGPU трассировку'
          );
        }
      } finally {
        if (!cancelled) setPathTraceLoading(false);
      }
    };

    void run();

    return () => {
      cancelled = true;
      session?.dispose();
      if (pathTraceSessionRef.current === session) {
        pathTraceSessionRef.current = null;
      }
    };
  }, [
    threeDState.lightingMode,
    threeDState.mobileMode,
    pathTraceArmed,
    webGpuSupported,
    tessResult,
    isDarkUi,
  ]);

  // Pointer click (select element) vs double click (smooth zoom)
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);
  const handleCanvasPointerDown = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    pointerDownPosRef.current = { x: ev.clientX, y: ev.clientY };
  };

  const raycastHitAtEvent = (
    clientX: number,
    clientY: number
  ): THREE.Intersection | null => {
    const canvas = canvasRef.current;
    const camera = cameraRef.current;
    const mesh = mainMeshRef.current;
    if (!canvas || !camera || !mesh) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObject(mesh, false);
    return hits.length > 0 ? hits[0] : null;
  };

  const raycastProfileOverlayAtEvent = (
    clientX: number,
    clientY: number
  ): string | null => {
    if (!threeDState.showSourceProfile) return null;
    const canvas = canvasRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    const overlayGroup = profileOverlayGroupRef.current;
    if (!canvas || !camera || !overlayGroup || overlayGroup.children.length === 0) {
      return null;
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    const camDist = controls
      ? camera.position.distanceTo(controls.target)
      : camera.position.length();
    raycaster.params.Line.threshold = Math.max(4, Math.min(28, camDist * 0.025));
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(overlayGroup.children, true);
    for (const h of hits) {
      const elId = h.object.userData?.elementId;
      if (typeof elId === 'string' && elId.length > 0) {
        return elId;
      }
    }
    return null;
  };

  const raycastSweepPathAtEvent = (
    clientX: number,
    clientY: number
  ): string | null => {
    if (threeDState.operator !== 'sweep') return null;
    const canvas = canvasRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    const overlayGroup = profileOverlayGroupRef.current;
    if (!canvas || !camera || !overlayGroup || overlayGroup.children.length === 0) {
      return null;
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    const camDist = controls
      ? camera.position.distanceTo(controls.target)
      : camera.position.length();
    raycaster.params.Line.threshold = Math.max(8, Math.min(36, camDist * 0.035));
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(overlayGroup.children, true);
    for (const h of hits) {
      const pid = h.object.userData?.sweepPathId;
      if (typeof pid === 'string' && pid.length > 0) {
        return pid;
      }
    }
    return null;
  };

  const pickEdgeAtClientPos = (
    clientX: number,
    clientY: number,
    horizontalOnly = false
  ): Vec3Segment | null => {
    const canvas = canvasRef.current;
    const camera = cameraRef.current;
    const edges = tessResult?.edgePositions;
    if (!canvas || !camera || !edges || edges.length < 6) return null;

    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    return pickPedimentEdgeFromScreenPos({
      edges,
      camera,
      viewportWidth: rect.width,
      viewportHeight: rect.height,
      px: clientX - rect.left,
      py: clientY - rect.top,
      mesh: mainMeshRef.current,
      horizontalOnly,
    });
  };

  const handleCanvasPointerMove = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isAnyPedimentEdgePickActive) {
      if (hoveredPedimentEdge !== null) setHoveredPedimentEdge(null);
      return;
    }
    const picked = pickEdgeAtClientPos(
      ev.clientX,
      ev.clientY,
      isDripEdgePickActive
    );
    if (!picked) {
      if (hoveredPedimentEdge !== null) setHoveredPedimentEdge(null);
      return;
    }
    if (!hoveredPedimentEdge || !segmentsEqual3D(hoveredPedimentEdge, picked)) {
      setHoveredPedimentEdge(picked);
    }
  };

  const handleCanvasClick = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const down = pointerDownPosRef.current;
    if (down && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 5) {
      return; // Ignore OrbitControls drag
    }

    // In Pediment edge-picking mode, select up to 2 coplanar edges
    if (isPedimentEdgePickActive) {
      const pickedEdge = pickEdgeAtClientPos(ev.clientX, ev.clientY, false);
      if (pickedEdge) {
        setSelectedPedimentEdges((prev) => {
          const existingIdx = prev.findIndex((s) =>
            segmentsEqual3D(s, pickedEdge)
          );
          if (existingIdx >= 0) {
            return prev.filter((_, idx) => idx !== existingIdx);
          }
          if (prev.length < 2) {
            return [...prev, pickedEdge];
          }
          return [prev[1], pickedEdge];
        });
      }
      return;
    }

    // In Pediment single-edge sloped drip picking mode, select 1 horizontal edge only
    if (isDripEdgePickActive) {
      const pickedEdge = pickEdgeAtClientPos(ev.clientX, ev.clientY, true);
      if (pickedEdge) {
        setSelectedDripEdge((prev) =>
          prev && segmentsEqual3D(prev, pickedEdge) ? null : pickedEdge
        );
      }
      return;
    }

    // Priority 0: interactive Sweep path lines in 3D
    if (threeDState.operator === 'sweep') {
      const pickedPathId = raycastSweepPathAtEvent(ev.clientX, ev.clientY);
      if (pickedPathId) {
        setThreeDState((prev) => ({
          ...prev,
          sweep: { ...prev.sweep, selectedPathId: pickedPathId },
        }));
        return;
      }
    }

    // Priority 1: interactive 2D source profile overlay segments/nodes
    const overlayElementId = raycastProfileOverlayAtEvent(ev.clientX, ev.clientY);
    if (overlayElementId) {
      setSelectedElementId(overlayElementId);
      return;
    }

    // Priority 2: 3D solid mesh face
    const hit = raycastHitAtEvent(ev.clientX, ev.clientY);
    if (!hit || hit.faceIndex == null || !tessResult) {
      setSelectedElementId(null);
      return;
    }
    const triOffset = hit.faceIndex * 3;
    const range = tessResult.meta.elementRanges.find(
      (r) => triOffset >= r.startIndex && triOffset < r.startIndex + r.count
    );
    if (
      threeDState.operator === 'sweep' &&
      threeDState.sweep.pathKind === 'composition' &&
      range?.elementId.startsWith('path::')
    ) {
      const secondSep = range.elementId.indexOf('::', 6);
      if (secondSep > 6) {
        const pathId = range.elementId.slice(6, secondSep);
        setThreeDState((prev) => ({
          ...prev,
          sweep: { ...prev.sweep, selectedPathId: pathId },
        }));
      }
    }
    setSelectedElementId(range?.elementId ?? null);
  };

  const handleCanvasDoubleClick = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const hit = raycastHitAtEvent(ev.clientX, ev.clientY);
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!hit || !camera || !controls) return;
    const target = hit.point.clone();
    const dir = camera.position.clone().sub(controls.target).normalize();
    const currentDist = camera.position.distanceTo(controls.target);
    const zoomDist = Math.max(15, Math.min(currentDist * 0.45, 220));
    const nextPos = target.clone().addScaledVector(dir, zoomDist);
    animateCameraTo(nextPos, target, 0.42);
  };

  // Camera slots 1-4 (save / load in session state outside Undo/Redo)
  const handleCameraSlotAction = useCallback(
    (slotIdx: number, forceSave = false) => {
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      const existing = threeDState.cameraSlots[slotIdx];
      if (!existing || forceSave) {
        if (!camera || !controls) return;
        const pose: ThreeDCameraPose = {
          position: [camera.position.x, camera.position.y, camera.position.z],
          target: [controls.target.x, controls.target.y, controls.target.z],
          projectionMode: projectionModeRef.current,
          orthoHalfHeight:
            camera instanceof THREE.OrthographicCamera
              ? ((camera.top - camera.bottom) * 0.5) / Math.max(0.01, camera.zoom)
              : undefined,
          label: `Ракурс ${slotIdx + 1}`,
        };
        setThreeDState((prev) => {
          const nextSlots = [...prev.cameraSlots] as typeof prev.cameraSlots;
          nextSlots[slotIdx] = pose;
          return { ...prev, cameraSlots: nextSlots, activeCameraSlot: slotIdx };
        });
        return;
      }

      if (existing.projectionMode && existing.projectionMode !== projectionModeRef.current) {
        setThreeDState((prev) => ({
          ...prev,
          projectionMode: existing.projectionMode!,
        }));
      }
      animateCameraTo(
        new THREE.Vector3(...existing.position),
        new THREE.Vector3(...existing.target),
        0.4,
        existing.orthoHalfHeight
      );
      setThreeDState((prev) => ({ ...prev, activeCameraSlot: slotIdx }));
    },
    [threeDState.cameraSlots, animateCameraTo, setThreeDState]
  );

  const toggleFullscreen = useCallback(async () => {
    const el = viewportContainerRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      setIsFullscreen((v) => !v);
    }
  }, []);

  // Keyboard shortcuts (1-4, F, E, L, Space)
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (ev.key >= '1' && ev.key <= '4') {
        ev.preventDefault();
        handleCameraSlotAction(Number(ev.key) - 1, ev.shiftKey);
        return;
      }
      const lower = ev.key.toLowerCase();
      if (lower === 'f') {
        ev.preventDefault();
        void toggleFullscreen();
      } else if (lower === 'e') {
        ev.preventDefault();
        setThreeDState((prev) => ({ ...prev, operator: 'extrude' }));
      } else if (lower === 'l') {
        ev.preventDefault();
        setThreeDState((prev) => ({ ...prev, operator: 'loft' }));
      } else if (lower === 's') {
        ev.preventDefault();
        setThreeDState((prev) => ({ ...prev, operator: 'square' }));
      } else if (
        ev.code === 'Space' &&
        threeDState.lightingMode === 'pathtraced' &&
        pathTraceArmed
      ) {
        ev.preventDefault();
        setPathTracePaused((p) => !p);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleCameraSlotAction,
    toggleFullscreen,
    setThreeDState,
    threeDState.lightingMode,
    pathTraceArmed,
  ]);

  // Deterministic Export Job & Metadata (strictly isolated from Viewer LOD / camera / FPS)
  const exportBaseJob: TessellateJobPayload | null = useMemo(() => {
    if (!activeProfile.validation.isValid) return null;
    switch (threeDState.operator) {
      case 'extrude':
        return {
          operator: 'extrude',
          profile: activeProfile,
          params: {
            depth_mm: threeDState.extrude.depthMm,
            direction: threeDState.extrude.direction,
          },
        };
      case 'sweep':
        if (threeDState.sweep.pathKind === 'composition') {
          if (multiSweepItems.length === 0) return null;
          return {
            operator: 'multi_sweep',
            items: multiSweepItems,
            params: {
              orient: threeDState.sweep.orient,
              alignPathToAnchor: Boolean(threeDState.sweep.alignPathToAnchor),
            },
          };
        }
        if (threeDState.sweep.primaryPathHidden) return null;
        return {
          operator: 'sweep',
          profile: activeProfile,
          params: {
            path: {
              kind: threeDState.sweep.pathKind,
              length_mm: threeDState.sweep.lengthMm,
              radius_mm: threeDState.sweep.radiusMm,
              angleDeg: threeDState.sweep.angleDeg,
              points: threeDState.sweep.customPoints,
            },
            orient: threeDState.sweep.orient,
            alignPathToAnchor: Boolean(threeDState.sweep.alignPathToAnchor),
          },
        };
      case 'revolve':
        return {
          operator: 'revolve',
          profile: activeProfile,
          params: {
            angleDeg: threeDState.revolve.angleDeg,
            closed: threeDState.revolve.closed,
            axisOrigin: {
              x: threeDState.revolve.axisOffsetMm,
              y: 0,
              z: 0,
            },
            axisDirection: { x: 0, y: 1, z: 0 },
          },
        };
      case 'loft':
        return {
          operator: 'loft',
          profiles: loftProfilesList,
          params: {
            span_mm: threeDState.loft.spanMm,
            closed: threeDState.loft.closed,
            smooth: threeDState.loft.smooth,
            axis: threeDState.loft.axis,
          },
        };
      case 'hybrid':
        return {
          operator: 'hybrid',
          profile: activeProfile,
          params: {
            defaultMode: threeDState.hybrid.defaultMode,
            elementModes: threeDState.hybrid.elementModes,
            revolve: {
              angleDeg: threeDState.hybrid.revolveAngleDeg,
              closed: threeDState.hybrid.revolveClosed,
              axisOrigin: {
                x: threeDState.hybrid.revolveAxisOffsetMm,
                y: 0,
                z: 0,
              },
              axisDirection: { x: 0, y: 1, z: 0 },
            },
            sweep: {
              path: {
                kind: threeDState.hybrid.sweepPathKind,
                length_mm: threeDState.hybrid.sweepLengthMm,
                centered: threeDState.hybrid.sweepCentered,
                radius_mm: threeDState.hybrid.sweepRadiusMm,
                angleDeg: threeDState.hybrid.sweepAngleDeg,
                points: threeDState.hybrid.sweepCustomPoints,
                horizontal: threeDState.hybrid.sweepPathKind !== 'custom',
              },
              orient: threeDState.hybrid.sweepOrient,
            },
            square: {
              axisOrigin: { x: 0, y: 0, z: 0 },
              closed: true,
            },
          },
        };
      case 'square':
        return {
          operator: 'square',
          profile: activeProfile,
          params: {
            axisOrigin: { x: 0, y: 0, z: 0 },
            closed: threeDState.square.closed,
          },
        };
      case 'pediment':
        return {
          operator: 'pediment',
          profile: activeProfile,
          params: {
            pedimentWidth: threeDState.pediment.widthMm,
            pedimentAngle: threeDState.pediment.angleDeg,
            moldingMode: threeDState.pediment.moldingMode,
            jointMode: threeDState.pediment.jointMode,
            returnDepthMm: threeDState.pediment.returnDepthMm,
            elementPlacements: threeDState.pediment.elementPlacements,
            tympanums: threeDState.pediment.tympanums,
            slopedDrips: threeDState.pediment.slopedDrips,
          },
        };
      case 'opening':
        return {
          operator: 'opening',
          profile: activeProfile,
          params: {
            pathKind: threeDState.opening.pathKind,
            widthMm: threeDState.opening.widthMm,
            heightMm: threeDState.opening.heightMm,
            archRiseMm: threeDState.opening.archRiseMm,
            customPoints: threeDState.opening.customPoints,
            closedPath: threeDState.opening.closedPath,
            profileDepthMm: threeDState.opening.profileDepthMm,
            profileWidthMm: threeDState.opening.profileWidthMm,
            rotationDeg: threeDState.opening.rotationDeg,
            mirrorProfile: threeDState.opening.mirrorProfile,
            anchorMode: threeDState.opening.anchorMode,
            alignPathToAnchor: Boolean(threeDState.opening.alignPathToAnchor),
            offsetOutwardMm: threeDState.opening.offsetOutwardMm,
            offsetZMm: threeDState.opening.offsetZMm,
            sandrikElementIds: threeDState.opening.sandrikElementIds,
            sillElementIds: threeDState.opening.sillElementIds ?? [],
            sillOverhangMm: threeDState.opening.sillOverhangMm ?? 50,
            sillOffsetYMm: threeDState.opening.sillOffsetYMm ?? 0,
          },
        };
    }
  }, [
    activeProfile,
    loftProfilesList,
    multiSweepItems,
    threeDState.operator,
    threeDState.extrude,
    threeDState.sweep,
    threeDState.revolve,
    threeDState.loft,
    threeDState.hybrid,
    threeDState.square,
    threeDState.pediment,
    threeDState.opening,
  ]);

  const exportMetadata: ExportContextMetadata = useMemo(
    () => ({
      source: {
        presetId: activeAssemblyKey || 'session-profile',
        presetTitle:
          (activeAssemblyKey && dataset[activeAssemblyKey]?.label) ||
          present.profileName ||
          'Текущий профиль',
        unit: threeDState.displayUnit,
        operator: threeDState.operator,
      },
      moduleScale: present.moduleParts,
      partScale: present.partMm,
      ...(threeDState.operator === 'pediment'
        ? { rakeAngle: threeDState.pediment.angleDeg }
        : {}),
      anchorPoint: [present.startXParts * present.partMm, 0, 0],
    }),
    [
      activeAssemblyKey,
      dataset,
      present.profileName,
      present.moduleParts,
      present.partMm,
      present.startXParts,
      threeDState.displayUnit,
      threeDState.operator,
      threeDState.pediment.angleDeg,
    ]
  );

  // Lazy-loaded exporters (.glb / .stl) & on-demand export size estimation
  const [isExporting, setIsExporting] = useState(false);
  const [exportActionLabel, setExportActionLabel] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportEstimateState, setExportEstimateState] = useState<{
    key: string;
    estimate: ExportSizeEstimate;
  } | null>(null);
  const [isEstimatingExport, setIsEstimatingExport] = useState(false);

  const exportEstimateKey = useMemo(
    () =>
      JSON.stringify({
        op: threeDState.operator,
        name: activeProfile.name,
        format: threeDState.exportSettings.format,
        quality: threeDState.exportSettings.quality,
        chordErrorMm: threeDState.exportSettings.chordErrorMm,
        texelDensityPxPerMeter:
          threeDState.exportSettings.texelDensityPxPerMeter,
        includeAO: threeDState.exportSettings.includeAO,
        includeLods: threeDState.exportSettings.includeLods,
        hasJob: Boolean(exportBaseJob),
      }),
    [activeProfile.name, exportBaseJob, threeDState.exportSettings, threeDState.operator]
  );

  const exportEstimate = exportEstimateState?.estimate ?? null;
  const exportEstimateStale =
    exportEstimateState !== null && exportEstimateState.key !== exportEstimateKey;

  const loadExportersModule = async () => {
    if (exportersModuleRef.current) return exportersModuleRef.current;
    const mod = await import('@/lib/three-d/exporters');
    exportersModuleRef.current = mod;
    return mod;
  };

  const handleEstimateExport = async () => {
    if (!exportBaseJob) return;
    setIsEstimatingExport(true);
    setExportError(null);
    try {
      const { estimateExportStats } = await loadExportersModule();
      const estimate = estimateExportStats(exportBaseJob, {
        format: threeDState.exportSettings.format,
        exportQuality: threeDState.exportSettings.quality,
        chordErrorMm: threeDState.exportSettings.chordErrorMm,
        texelDensityPxPerMeter:
          threeDState.exportSettings.texelDensityPxPerMeter,
        includeAO: threeDState.exportSettings.includeAO,
        includeLods: threeDState.exportSettings.includeLods,
      });
      setExportEstimateState({ key: exportEstimateKey, estimate });
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Ошибка оценки размера экспорта'
      );
    } finally {
      setIsEstimatingExport(false);
    }
  };

  const handleExportGlb = async () => {
    if (!exportBaseJob) return;
    setIsExporting(true);
    setExportActionLabel('Загрузка экспортера GLB…');
    setExportError(null);
    try {
      const { exportGLB } = await loadExportersModule();
      setExportActionLabel('Экспорт .glb…');
      const res = await exportGLB(exportBaseJob, {
        exportQuality: threeDState.exportSettings.quality,
        chordErrorMm: threeDState.exportSettings.chordErrorMm,
        texelDensityPxPerMeter:
          threeDState.exportSettings.texelDensityPxPerMeter,
        includeAO: threeDState.exportSettings.includeAO,
        includeLods: threeDState.exportSettings.includeLods,
        metadata: exportMetadata,
        workerClient: workerClientRef.current ?? undefined,
      });
      downloadBinaryFile(
        res.bytes,
        `${activeProfile.name || 'ordolab-profile'}-${threeDState.exportSettings.quality}.glb`,
        'model/gltf-binary'
      );
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Ошибка экспорта GLB'
      );
    } finally {
      setIsExporting(false);
      setExportActionLabel(null);
    }
  };

  const handleExportStl = async () => {
    if (!exportBaseJob) return;
    setIsExporting(true);
    setExportActionLabel('Загрузка экспортера STL…');
    setExportError(null);
    try {
      const { exportSTL } = await loadExportersModule();
      setExportActionLabel('Экспорт .stl…');
      const res = await exportSTL(exportBaseJob, {
        exportQuality: threeDState.exportSettings.quality,
        chordErrorMm: threeDState.exportSettings.chordErrorMm,
        metadata: exportMetadata,
        workerClient: workerClientRef.current ?? undefined,
      });
      downloadBinaryFile(
        res.bytes,
        `${activeProfile.name || 'ordolab-profile'}-${threeDState.exportSettings.quality}.stl`,
        'model/stl'
      );
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Ошибка экспорта STL'
      );
    } finally {
      setIsExporting(false);
      setExportActionLabel(null);
    }
  };

  const handleSelectLightPreset = (preset: LightPreset) => {
    const vals = LIGHT_PRESET_VALUES[preset];
    setThreeDState((prev) => ({
      ...prev,
      lightPreset: preset,
      lightParams: {
        intensity: vals.intensity,
        azimuthDeg: vals.azimuthDeg,
        elevationDeg: vals.elevationDeg,
        shadowSoftness: vals.shadowSoftness,
        exposure: vals.exposure,
        ambient: vals.ambient,
      },
    }));
  };

  const OPERATOR_TABS: Array<{ id: ThreeDOperator; label: string }> = [
    { id: 'extrude', label: 'Выдавливание' },
    { id: 'sweep', label: 'Протяжка' },
    { id: 'revolve', label: 'Вращение' },
    { id: 'loft', label: 'Лофт' },
    { id: 'square', label: 'Квадрат' },
    { id: 'hybrid', label: 'Вращение + путь' },
    { id: 'pediment', label: 'Фронтон' },
    { id: 'opening', label: 'Проем' },
  ];

  const renderCompositionPathsInspector = () => (
    <div className="p-2 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-slate-700 dark:text-neutral-200 truncate">
          Пути: {compositionPaths.length}
          {threeDState.sweep.compositionName
            ? ` (${threeDState.sweep.compositionName})`
            : ''}
        </span>
        {compositionPaths.length > 0 && (
          <button
            type="button"
            onClick={() =>
              setThreeDState((prev) => ({
                ...prev,
                sweep: {
                  ...prev.sweep,
                  compositionPaths: [],
                  selectedPathId: null,
                  compositionName: null,
                },
              }))
            }
            className="text-[11px] text-red-600 dark:text-red-400 hover:underline shrink-0 cursor-pointer"
          >
            Очистить все
          </button>
        )}
      </div>

      {compositionPaths.length === 0 ? (
        <p className="text-[11px] text-slate-500 dark:text-neutral-400">
          Путей нет. Выберите композицию из библиотеки и нажмите «Добавить в поле».
        </p>
      ) : (
        <div className="space-y-1 max-h-48 overflow-y-auto pr-0.5">
          {compositionPaths.map((p) => {
            const isSel = selectedSweepPath?.id === p.id;
            const isBound = p.profileAttached !== false;
            const assignedLabel = !isBound
              ? 'Без профиля'
              : p.profileKey
                ? dataset[p.profileKey]?.label || p.profileKey
                : 'Из чертежа';
            const kindLabel = PRIMITIVE_KIND_LABELS[p.kind] ?? p.kind;
            return (
              <div
                key={p.id}
                className={`flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] ${
                  isSel
                    ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/30'
                    : 'border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    setThreeDState((prev) => ({
                      ...prev,
                      sweep: {
                        ...prev.sweep,
                        selectedPathId: p.id,
                      },
                    }))
                  }
                  className="flex-1 min-w-0 text-left flex items-center gap-1.5 cursor-pointer"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: p.color }}
                  />
                  <span className="truncate font-medium">{p.name}</span>
                  <span className="text-[10px] text-slate-500 dark:text-neutral-400 truncate">
                    · {kindLabel} · {assignedLabel}
                  </span>
                </button>
                <GeometryDiagnosticsBadge
                  compact
                  label={`Диагностика пути ${p.name}`}
                  issues={compositionPathDiagnosticsMap.get(p.id)?.issues ?? []}
                />
                <button
                  type="button"
                  aria-label={`Видимость пути ${p.name}`}
                  onClick={() =>
                    handleUpdateSweepPath(p.id, { visible: !p.visible })
                  }
                  className="p-0.5 text-slate-500 hover:text-slate-900 dark:hover:text-neutral-100 cursor-pointer"
                >
                  {p.visible ? (
                    <Eye className="w-3 h-3" />
                  ) : (
                    <EyeOff className="w-3 h-3 opacity-50" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`Удалить путь ${p.name}`}
                  onClick={() => handleDeleteSweepPath(p.id)}
                  className="p-0.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 rounded cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {selectedSweepPath && (
        <div className="pt-2 border-t border-slate-200 dark:border-neutral-800 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[11px] truncate">
              Настройка пути: {selectedSweepPath.name}
            </span>
            <button
              type="button"
              onClick={() => handleDeleteSweepPath(selectedSweepPath.id)}
              className="px-1.5 py-0.5 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-[10px] inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <Trash2 className="w-2.5 h-2.5" />
              <span>Удалить</span>
            </button>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-slate-600 dark:text-neutral-400">
              Профиль / примитив / элемент для пути
            </span>
            <select
              aria-label="Профиль для выделенного пути"
              value={
                selectedSweepPath.profileAttached === false
                  ? '__none__'
                  : selectedSweepPath.profileKey ?? '__session__'
              }
              onChange={(e) => {
                const val = e.target.value;
                if (val === '__none__') {
                  handleUpdateSweepPath(selectedSweepPath.id, {
                    profileAttached: false,
                    sweepEnabled: false,
                  });
                  return;
                }
                handleUpdateSweepPath(selectedSweepPath.id, {
                  profileKey: val === '__session__' ? null : val,
                  profileAttached: true,
                });
              }}
              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[11px]"
            >
              <option value="__none__">Без профиля (только путь)</option>
              <option value="__session__">
                Профиль из чертежа ({present.profileName || 'Текущий'})
              </option>
              {groupedLibraryProfiles.primitives.length > 0 && (
                <optgroup label="Примитивы">
                  {groupedLibraryProfiles.primitives.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.label}
                    </option>
                  ))}
                </optgroup>
              )}
              {groupedLibraryProfiles.moldings.length > 0 && (
                <optgroup label="Обломы (L0)">
                  {groupedLibraryProfiles.moldings.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.label}
                    </option>
                  ))}
                </optgroup>
              )}
              {groupedLibraryProfiles.baseElements.length > 0 && (
                <optgroup label="Базовые элементы и узлы (L1)">
                  {groupedLibraryProfiles.baseElements.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.label}
                    </option>
                  ))}
                </optgroup>
              )}
              {groupedLibraryProfiles.constructions.length > 0 && (
                <optgroup label="Конструкции и ордера (L2+)">
                  {groupedLibraryProfiles.constructions.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.label}
                    </option>
                  ))}
                </optgroup>
              )}
              {groupedLibraryProfiles.customSections.map(([sectionName, items]) => (
                <optgroup key={sectionName} label={sectionName}>
                  {items.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>

          <GeometryDiagnosticsBadge
            label={`Диагностика пути ${selectedSweepPath.name}`}
            okText="Путь корректный"
            issues={
              compositionPathDiagnosticsMap.get(selectedSweepPath.id)?.issues ?? []
            }
          />

          <ProfileBindingPanel
            compact
            title="Привязка профиля к пути"
            anchorMode={selectedSweepPath.anchorMode ?? 'inner'}
            resetLabel="Сброс (0, 0, 0°)"
            anchorGroupAriaLabel="Точка привязки профиля для пути"
            offsetALabel="Смещ. X (мм)"
            offsetAAriaLabel="Смещение профиля X для пути"
            offsetAValue={selectedSweepPath.offsetXMm ?? 0}
            offsetBLabel="Смещ. Y (мм)"
            offsetBAriaLabel="Смещение профиля Y для пути"
            offsetBValue={selectedSweepPath.offsetYMm ?? 0}
            rotationLabel="Угол (°)"
            rotationAriaLabel="Угол поворота профиля для пути"
            rotationSliderAriaLabel="Ползунок угла поворота профиля"
            rotationDeg={selectedSweepPath.angleDeg ?? 0}
            mirrorProfile={Boolean(selectedSweepPath.mirrorProfile)}
            mirrorAriaLabel="Зеркально отразить профиль пути"
            onChangeAnchorMode={(mode) =>
              handleUpdateSweepPath(selectedSweepPath.id, { anchorMode: mode })
            }
            onChangeOffsetA={(val) =>
              handleUpdateSweepPath(selectedSweepPath.id, { offsetXMm: val })
            }
            onChangeOffsetB={(val) =>
              handleUpdateSweepPath(selectedSweepPath.id, { offsetYMm: val })
            }
            onChangeRotationDeg={(deg) =>
              handleUpdateSweepPath(selectedSweepPath.id, { angleDeg: deg })
            }
            onToggleMirror={() =>
              handleUpdateSweepPath(selectedSweepPath.id, {
                mirrorProfile: !selectedSweepPath.mirrorProfile,
              })
            }
            onReset={() =>
              handleUpdateSweepPath(selectedSweepPath.id, {
                anchorMode: 'inner',
                offsetXMm: 0,
                offsetYMm: 0,
                angleDeg: 0,
                mirrorProfile: false,
              })
            }
          />

          <div className="flex flex-wrap gap-1.5">
            {isCompositionOperatorOpen &&
              selectedSweepPath.profileAttached !== false && (
                <button
                  type="button"
                  aria-pressed={Boolean(selectedSweepPath.sweepEnabled)}
                  onClick={() => {
                    const nextEnabled = !selectedSweepPath.sweepEnabled;
                    setThreeDState((prev) => ({
                      ...prev,
                      operator: 'sweep',
                      sweep: {
                        ...prev.sweep,
                        pathKind: 'composition',
                        compositionPaths: (
                          prev.sweep.compositionPaths ?? []
                        ).map((p) =>
                          p.id === selectedSweepPath.id
                            ? {
                                ...p,
                                profileAttached: true,
                                visible: nextEnabled ? true : p.visible,
                                sweepEnabled: nextEnabled,
                              }
                            : p
                        ),
                      },
                    }));
                  }}
                  className={`px-2 py-1 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                    selectedSweepPath.sweepEnabled
                      ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                      : 'border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-amber-50 dark:hover:bg-amber-950/30 hover:border-amber-500'
                  }`}
                >
                  {selectedSweepPath.sweepEnabled
                    ? 'Снять протяжку'
                    : 'Протянуть вдоль пути'}
                </button>
              )}
            {compositionPaths.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setThreeDState((prev) => ({
                    ...prev,
                    sweep: {
                      ...prev.sweep,
                      compositionPaths: (
                        prev.sweep.compositionPaths ?? []
                      ).map((p) => ({
                        ...p,
                        profileKey: selectedSweepPath.profileKey,
                        profileAttached:
                          selectedSweepPath.profileAttached !== false,
                      })),
                    },
                  }))
                }
                className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[10px] cursor-pointer"
              >
                Профиль всем путям
              </button>
            )}
            {isCompositionOperatorOpen && compositionPaths.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  const anyUnswept = compositionPaths.some(
                    (p) => p.profileAttached !== false && !p.sweepEnabled
                  );
                  setThreeDState((prev) => ({
                    ...prev,
                    sweep: {
                      ...prev.sweep,
                      compositionPaths: (
                        prev.sweep.compositionPaths ?? []
                      ).map((p) => ({
                        ...p,
                        sweepEnabled:
                          p.profileAttached !== false ? anyUnswept : false,
                      })),
                    },
                  }));
                }}
                className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[10px] cursor-pointer"
              >
                {compositionPaths.some(
                  (p) => p.profileAttached !== false && !p.sweepEnabled
                )
                  ? 'Протянуть все'
                  : 'Только контуры'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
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
            className="text-slate-900 dark:text-neutral-50 font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
          >
            <Box className="w-3.5 h-3.5" />
            <span>3D</span>
          </Link>
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden shrink-0">
            <button
              type="button"
              aria-label="Отменить последнее изменение 3D"
              title={
                lastThreeDUndoLabel
                  ? `Отменить: ${lastThreeDUndoLabel} (Ctrl+Z)`
                  : 'Отменить (Ctrl+Z)'
              }
              disabled={!canUndoThreeD}
              onClick={undoThreeD}
              className="px-2 py-1.5 text-slate-700 dark:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Повторить изменение 3D"
              title={
                lastThreeDRedoLabel
                  ? `Повторить: ${lastThreeDRedoLabel} (Ctrl+Y)`
                  : 'Повторить (Ctrl+Y)'
              }
              disabled={!canRedoThreeD}
              onClick={redoThreeD}
              className="px-2 py-1.5 border-l border-slate-200 dark:border-neutral-800 text-slate-700 dark:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>
          <ProjectHeaderButton />
          <UiThemeToggle />
          <Link
            href="/"
            className="px-3 py-1.5 sm:py-2 text-xs font-semibold bg-slate-900 dark:bg-neutral-50 text-white dark:text-neutral-950 rounded-md hover:bg-slate-800 dark:hover:bg-neutral-200 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Редактировать в 2D</span>
            <span className="sm:hidden">В 2D</span>
          </Link>
        </div>
      </header>

      {/* Main 3-Column 3D Workspace */}
      <div
        ref={workspaceRef}
        className="flex-1 flex flex-col lg:flex-row min-h-0"
      >
        {/* LEFT COLUMN: 3D Operators & Profile Source */}
        <aside
          style={{ width: undefined }}
          className="w-full lg:w-[var(--left-3d-w)] shrink-0 bg-white dark:bg-neutral-900 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-neutral-800 flex flex-col min-h-0 overflow-y-auto"
          aria-label="Панель 3D-операторов"
        >
          <style>{`@media (min-width: 1024px) { aside[aria-label="Панель 3D-операторов"] { width: ${leftPanelW}px; } }`}</style>

          {/* Profile Source & Scale */}
          <div className="p-4 border-b border-slate-200 dark:border-neutral-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Layers className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <span>Источник профиля</span>
              </h2>
              <span className="text-[11px] font-mono text-slate-500 dark:text-neutral-400">
                1M = {activeProfile.scaleMmPerModule.toFixed(0)} мм
              </span>
            </div>

            <select
              aria-label="Выбор профиля из сессии или библиотеки"
              value={activeAssemblyKey ?? '__session__'}
              onChange={(e) => {
                const v = e.target.value;
                hasAutoFramedRef.current = false;
                setThreeDState((prev) => ({
                  ...prev,
                  selectedAssemblyId: v === '__session__' ? null : v,
                }));
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 text-slate-900 dark:text-neutral-100"
            >
              <option value="__session__">
                Текущий чертёж 2D ({present.profileName || 'Без имени'})
              </option>
              <optgroup label="Узлы и ордера (L1–L2)">
                {libraryAssemblies.map((item) => (
                  <option key={item.key} value={item.key}>
                    [L{item.level}] {item.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Обломы и профили (L0)">
                {allLibraryProfiles
                  .filter((item) => item.level === 0)
                  .map((item) => (
                    <option key={item.key} value={item.key}>
                      [L0] {item.label}
                    </option>
                  ))}
              </optgroup>
            </select>

            <div className="grid grid-cols-3 gap-1 text-[11px]">
              {(
                [
                  ['parts', 'Парты (P)'],
                  ['modules', 'Модули (M)'],
                  ['mm', 'Мм'],
                ] as const
              ).map(([u, label]) => (
                <button
                  key={u}
                  type="button"
                  onClick={() =>
                    setThreeDState((prev) => ({ ...prev, displayUnit: u }))
                  }
                  className={`py-1 px-2 rounded border text-center cursor-pointer transition-colors ${
                    threeDState.displayUnit === u
                      ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                      : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800 text-slate-600 dark:text-neutral-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="text-[11px] font-mono text-slate-600 dark:text-neutral-400 flex items-center justify-between">
              <span>
                Габарит:{' '}
                {formatMmInUnit(
                  activeProfile.bounds.widthMm,
                  threeDState.displayUnit,
                  activeProfile.partMm,
                  activeProfile.moduleParts
                )}{' '}
                ×{' '}
                {formatMmInUnit(
                  activeProfile.bounds.heightMm,
                  threeDState.displayUnit,
                  activeProfile.partMm,
                  activeProfile.moduleParts
                )}
              </span>
              {activeProfile.hasApproxSplines && (
                <span
                  title="Профиль содержит аппроксимированные сплайны энтазиса"
                  className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px]"
                >
                  approx
                </span>
              )}
            </div>

            {/* Validation Status */}
            {tessError ? (
              <div
                role="alert"
                className="p-2.5 rounded border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300 text-xs flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{tessError}</span>
              </div>
            ) : (
              <div className="text-[11px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Контур замкнут и корректен ({activeProfile.segments.length} сегм.)</span>
              </div>
            )}
          </div>

          {/* 3D Operator Selector */}
          <div className="p-4 border-b border-slate-200 dark:border-neutral-800 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Sliders className="w-4 h-4 text-slate-500 dark:text-neutral-400" />
                <span>Оператор 3D</span>
              </h2>
              {isTessellating && (
                <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Расчёт…</span>
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {OPERATOR_TABS.map((tab) => {
                const active =
                  !isCompositionOperatorOpen && threeDState.operator === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setIsCompositionOperatorOpen(false);
                      setThreeDState((prev) => ({ ...prev, operator: tab.id }));
                    }}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded border cursor-pointer transition-colors ${
                      active
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
              <button
                type="button"
                aria-pressed={isCompositionOperatorOpen}
                onClick={() => {
                  setIsCompositionOperatorOpen(true);
                  setThreeDState((prev) => ({
                    ...prev,
                    operator: 'sweep',
                    sweep: {
                      ...prev.sweep,
                      pathKind: 'composition',
                    },
                  }));
                }}
                className={`col-span-2 px-2.5 py-1.5 text-xs font-medium rounded border cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 ${
                  isCompositionOperatorOpen
                    ? 'bg-amber-600 text-white border-amber-600 font-semibold'
                    : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Композиция</span>
              </button>
            </div>

            {/* Dedicated Composition Library Operator Panel */}
            {isCompositionOperatorOpen && (
              <div
                aria-label="Композиция в рабочем поле"
                className="space-y-3 pt-1 text-xs"
              >
                <div className="p-2 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-700 dark:text-neutral-200">
                      Библиотека композиций
                    </span>
                    <Link
                      href="/composition"
                      className="text-[11px] text-amber-700 dark:text-amber-400 hover:underline"
                    >
                      Редактор
                    </Link>
                  </div>

                  <input
                    type="text"
                    aria-label="Поиск композиции для 3D"
                    placeholder="Поиск по имени..."
                    value={compOperatorSearch}
                    onChange={(e) => setCompOperatorSearch(e.target.value)}
                    className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[11px]"
                  />

                  <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-neutral-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={importCompNormalizeAnchor}
                      onChange={(e) =>
                        setImportCompNormalizeAnchor(e.target.checked)
                      }
                      className="accent-amber-600"
                    />
                    <span>От точки привязки</span>
                  </label>

                  <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                    {presetCompositionsFor3D.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-neutral-400">
                          Предустановленные
                        </div>
                        {presetCompositionsFor3D.map((comp) => (
                          <div
                            key={`op-preset-${comp.id}`}
                            className="p-2 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-1.5"
                          >
                            <div className="flex items-center gap-1.5">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: comp.color }}
                              />
                              <span className="font-medium text-[11px] truncate">
                                {comp.name}
                              </span>
                            </div>
                            <div className="flex gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  handleAddCompositionToField(comp, 'append')
                                }
                                className="flex-1 px-2 py-1 rounded bg-amber-600 text-white hover:bg-amber-700 text-[10px] font-semibold cursor-pointer"
                              >
                                Добавить в поле
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleAddCompositionToField(comp, 'replace')
                                }
                                className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 text-[10px] cursor-pointer"
                              >
                                Заменить
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {userCompositionsFor3D.length > 0 && (
                      <div className="space-y-1 pt-1 border-t border-slate-200 dark:border-neutral-800">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-neutral-400">
                          Сохранённые и импорт
                        </div>
                        {userCompositionsFor3D.map((comp) => (
                          <div
                            key={`op-user-${comp.id}`}
                            className="p-2 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-1.5"
                          >
                            <div className="flex items-center gap-1.5">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: comp.color }}
                              />
                              <span className="font-medium text-[11px] truncate">
                                {comp.name}
                              </span>
                            </div>
                            <div className="flex gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  handleAddCompositionToField(comp, 'append')
                                }
                                className="flex-1 px-2 py-1 rounded bg-amber-600 text-white hover:bg-amber-700 text-[10px] font-semibold cursor-pointer"
                              >
                                Добавить в поле
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleAddCompositionToField(comp, 'replace')
                                }
                                className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 text-[10px] cursor-pointer"
                              >
                                Заменить
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {presetCompositionsFor3D.length === 0 &&
                      userCompositionsFor3D.length === 0 && (
                        <div className="text-[11px] text-slate-400 dark:text-neutral-500 py-1">
                          Композиции не найдены.
                        </div>
                      )}
                  </div>

                  {importCompNotice && (
                    <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                      {importCompNotice}
                    </div>
                  )}
                </div>

                {renderCompositionPathsInspector()}
              </div>
            )}

            {/* Operator Parameters */}
            {!isCompositionOperatorOpen && threeDState.operator === 'extrude' && (
              <div className="space-y-3 pt-1">
                <label className="block space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span>Глубина выдавливания</span>
                    <span className="font-mono text-slate-500 dark:text-neutral-400">
                      {formatMmInUnit(
                        threeDState.extrude.depthMm,
                        threeDState.displayUnit,
                        activeProfile.partMm,
                        activeProfile.moduleParts
                      )}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={1200}
                    step={5}
                    aria-label="Глубина выдавливания"
                    value={threeDState.extrude.depthMm}
                    onChange={(e) =>
                      setThreeDState((prev) => ({
                        ...prev,
                        extrude: {
                          ...prev.extrude,
                          depthMm: Number(e.target.value),
                        },
                      }))
                    }
                    className="w-full accent-amber-600"
                  />
                </label>

                <div className="space-y-1 text-xs">
                  <span>Направление</span>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        ['positive', '+Z'],
                        ['negative', '-Z'],
                        ['both', 'Оба (±Z)'],
                      ] as const
                    ).map(([dir, lbl]) => (
                      <button
                        key={dir}
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            extrude: { ...prev.extrude, direction: dir },
                          }))
                        }
                        className={`py-1 px-2 rounded border text-[11px] cursor-pointer ${
                          threeDState.extrude.direction === dir
                            ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                            : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {!isCompositionOperatorOpen && threeDState.operator === 'sweep' && (
              <div className="space-y-3 pt-1">
                <div className="space-y-1 text-xs">
                  <span>Траектория</span>
                  <div className="grid grid-cols-4 gap-1">
                    {(
                      [
                        ['line', 'Прямая'],
                        ['arc', 'Дуга'],
                        ['custom', 'Мышью'],
                        ['composition', 'Пути'],
                      ] as const
                    ).map(([kind, lbl]) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            sweep: {
                              ...prev.sweep,
                              pathKind: kind,
                              primaryPathHidden: false,
                            },
                          }))
                        }
                        className={`py-1 px-1.5 rounded border text-[11px] cursor-pointer ${
                          threeDState.sweep.pathKind === kind
                            ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                            : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1 text-xs">
                  <span>Ориентация сечения</span>
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        ['tangent', 'По касательной'],
                        ['fixed', 'Фиксированная'],
                      ] as const
                    ).map(([orient, lbl]) => (
                      <button
                        key={orient}
                        type="button"
                        aria-pressed={threeDState.sweep.orient === orient}
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            sweep: { ...prev.sweep, orient },
                          }))
                        }
                        className={`py-1 px-2 rounded border text-[11px] cursor-pointer ${
                          threeDState.sweep.orient === orient
                            ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                            : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  aria-pressed={Boolean(threeDState.sweep.alignPathToAnchor)}
                  onClick={() =>
                    setThreeDState((prev) => ({
                      ...prev,
                      sweep: {
                        ...prev.sweep,
                        alignPathToAnchor: !prev.sweep.alignPathToAnchor,
                      },
                    }))
                  }
                  className={`w-full py-1 px-2 rounded border text-[11px] cursor-pointer ${
                    threeDState.sweep.alignPathToAnchor
                      ? 'bg-emerald-600 text-white border-emerald-600 font-semibold'
                      : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                  }`}
                >
                  Путь=точки привязки
                </button>

                {threeDState.sweep.pathKind === 'line' && (
                  <label className="block space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span>Длина пути</span>
                      <span className="font-mono">{threeDState.sweep.lengthMm} мм</span>
                    </div>
                    <input
                      type="range"
                      min={20}
                      max={1000}
                      step={10}
                      value={threeDState.sweep.lengthMm}
                      onChange={(e) =>
                        setThreeDState((prev) => ({
                          ...prev,
                          sweep: { ...prev.sweep, lengthMm: Number(e.target.value) },
                        }))
                      }
                      className="w-full accent-amber-600"
                    />
                  </label>
                )}

                {threeDState.sweep.pathKind === 'arc' && (
                  <div className="space-y-2">
                    <label className="block space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span>Радиус дуги</span>
                        <span className="font-mono">{threeDState.sweep.radiusMm} мм</span>
                      </div>
                      <input
                        type="range"
                        min={40}
                        max={800}
                        step={10}
                        value={threeDState.sweep.radiusMm}
                        onChange={(e) =>
                          setThreeDState((prev) => ({
                            ...prev,
                            sweep: { ...prev.sweep, radiusMm: Number(e.target.value) },
                          }))
                        }
                        className="w-full accent-amber-600"
                      />
                    </label>
                    <label className="block space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span>Угол дуги</span>
                        <span className="font-mono">{threeDState.sweep.angleDeg}°</span>
                      </div>
                      <input
                        type="range"
                        min={15}
                        max={270}
                        step={5}
                        value={threeDState.sweep.angleDeg}
                        onChange={(e) =>
                          setThreeDState((prev) => ({
                            ...prev,
                            sweep: { ...prev.sweep, angleDeg: Number(e.target.value) },
                          }))
                        }
                        className="w-full accent-amber-600"
                      />
                    </label>
                  </div>
                )}

                {threeDState.sweep.pathKind === 'custom' && (
                  <SweepSketchPad
                    allowNegativeZ
                    allowPlaneSwitch
                    points={threeDState.sweep.customPoints}
                    gridStepMm={activeProfile.partMm * 2}
                    partMm={activeProfile.partMm}
                    moduleParts={activeProfile.moduleParts}
                    onChange={(pts) =>
                      setThreeDState((prev) => ({
                        ...prev,
                        sweep: { ...prev.sweep, customPoints: pts },
                      }))
                    }
                  />
                )}

                {/* Single-path quick delete / restore */}
                {threeDState.sweep.pathKind !== 'composition' && (
                  <div className="p-2 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 flex items-center justify-between gap-2 text-xs">
                    <span className="text-[11px] text-slate-600 dark:text-neutral-400">
                      {threeDState.sweep.primaryPathHidden
                        ? 'Текущий путь удалён с поля'
                        : threeDState.sweep.selectedPathId === '__primary__'
                          ? 'Выделен текущий путь'
                          : 'Текущий путь активен'}
                    </span>
                    {threeDState.sweep.primaryPathHidden ? (
                      <button
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            sweep: {
                              ...prev.sweep,
                              primaryPathHidden: false,
                              selectedPathId: '__primary__',
                            },
                          }))
                        }
                        className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[11px] cursor-pointer"
                      >
                        Восстановить путь
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleDeleteSweepPath('__primary__')}
                        className="px-2 py-1 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Удалить путь</span>
                      </button>
                    )}
                  </div>
                )}

                {threeDState.sweep.pathKind !== 'composition' &&
                  !threeDState.sweep.primaryPathHidden && (
                    <>
                      <GeometryDiagnosticsBadge
                        label="Диагностика пути протяжки"
                        okText="Путь корректный"
                        issues={primarySweepPathDiagnostics?.issues ?? []}
                      />
                      <ProfileBindingPanel
                        compact
                        title="Привязка профиля к пути"
                        anchorMode={threeDState.sweep.profileAnchorMode ?? 'inner'}
                        alignPathToAnchor={Boolean(threeDState.sweep.alignPathToAnchor)}
                        showAlignToAnchorToggle={false}
                        anchorGroupAriaLabel="Точка привязки профиля протяжки"
                        offsetALabel="Смещ. X (мм)"
                        offsetAAriaLabel="Смещение профиля X протяжки (мм)"
                        offsetAValue={threeDState.sweep.profileOffsetXMm ?? 0}
                        offsetBLabel="Смещ. Y (мм)"
                        offsetBAriaLabel="Смещение профиля Y протяжки (мм)"
                        offsetBValue={threeDState.sweep.profileOffsetYMm ?? 0}
                        rotationLabel="Поворот сечения (°)"
                        rotationAriaLabel="Поворот сечения протяжки (°)"
                        rotationSliderAriaLabel="Ползунок поворота сечения протяжки"
                        rotationDeg={threeDState.sweep.profileRotationDeg ?? 0}
                        mirrorProfile={Boolean(threeDState.sweep.mirrorProfile)}
                        mirrorAriaLabel="Зеркально отразить профиль протяжки"
                        onChangeAnchorMode={(mode) =>
                          setThreeDState((prev) => ({
                            ...prev,
                            sweep: {
                              ...prev.sweep,
                              profileAnchorMode: mode,
                              alignPathToAnchor: false,
                            },
                          }))
                        }
                        onToggleAlignPathToAnchor={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            sweep: {
                              ...prev.sweep,
                              alignPathToAnchor: !prev.sweep.alignPathToAnchor,
                            },
                          }))
                        }
                        onChangeOffsetA={(val) =>
                          setThreeDState((prev) => ({
                            ...prev,
                            sweep: { ...prev.sweep, profileOffsetXMm: val },
                          }))
                        }
                        onChangeOffsetB={(val) =>
                          setThreeDState((prev) => ({
                            ...prev,
                            sweep: { ...prev.sweep, profileOffsetYMm: val },
                          }))
                        }
                        onChangeRotationDeg={(deg) =>
                          setThreeDState((prev) => ({
                            ...prev,
                            sweep: { ...prev.sweep, profileRotationDeg: deg },
                          }))
                        }
                        onToggleMirror={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            sweep: {
                              ...prev.sweep,
                              mirrorProfile: !prev.sweep.mirrorProfile,
                            },
                          }))
                        }
                        onReset={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            sweep: {
                              ...prev.sweep,
                              profileAnchorMode: 'inner',
                              alignPathToAnchor: false,
                              profileOffsetXMm: 0,
                              profileOffsetYMm: 0,
                              profileRotationDeg: 0,
                              mirrorProfile: false,
                            },
                          }))
                        }
                      />
                    </>
                  )}

                {/* Independent paths imported from a composition */}
                {threeDState.sweep.pathKind === 'composition' &&
                  renderCompositionPathsInspector()}

                <div className="p-2 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-700 dark:text-neutral-200">
                      Импорт из композиции
                    </span>
                    <Link
                      href="/composition"
                      className="text-[11px] text-amber-700 dark:text-amber-400 hover:underline"
                    >
                      Открыть редактор
                    </Link>
                  </div>
                  <select
                    aria-label="Выбрать композицию для траектории протяжки"
                    value={selectedCompositionImportId}
                    onChange={(e) => setSelectedCompositionImportId(e.target.value)}
                    className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[11px]"
                  >
                    {availableCompositions.map((item) => (
                      <option key={item.optionId} value={item.optionId}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-neutral-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={importCompNormalizeAnchor}
                      onChange={(e) =>
                        setImportCompNormalizeAnchor(e.target.checked)
                      }
                      className="accent-amber-600"
                    />
                    <span>От точки привязки</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => handleImportCompositionTrajectory('sweep')}
                    className="w-full py-1 px-2 rounded bg-amber-600 text-white hover:bg-amber-700 text-[11px] font-semibold cursor-pointer"
                  >
                    Импортировать композицию в траекторию
                  </button>
                  {importCompNotice && (
                    <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                      {importCompNotice}
                    </div>
                  )}
                </div>
              </div>
            )}

            {threeDState.operator === 'revolve' && (
              <div className="space-y-3 pt-1">
                <label className="block space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span>Угол вращения</span>
                    <span className="font-mono">{threeDState.revolve.angleDeg}°</span>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={360}
                    step={5}
                    aria-label="Угол вращения"
                    value={threeDState.revolve.angleDeg}
                    onChange={(e) =>
                      setThreeDState((prev) => ({
                        ...prev,
                        revolve: {
                          ...prev.revolve,
                          angleDeg: Number(e.target.value),
                        },
                      }))
                    }
                    className="w-full accent-amber-600"
                  />
                </label>

                <label className="block space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span>Смещение оси X</span>
                    <span className="font-mono">
                      {threeDState.revolve.axisOffsetMm} мм
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-100}
                    max={100}
                    step={5}
                    value={threeDState.revolve.axisOffsetMm}
                    onChange={(e) =>
                      setThreeDState((prev) => ({
                        ...prev,
                        revolve: {
                          ...prev.revolve,
                          axisOffsetMm: Number(e.target.value),
                        },
                      }))
                    }
                    className="w-full accent-amber-600"
                  />
                </label>

                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={threeDState.revolve.closed}
                    onChange={(e) =>
                      setThreeDState((prev) => ({
                        ...prev,
                        revolve: { ...prev.revolve, closed: e.target.checked },
                      }))
                    }
                    className="accent-amber-600"
                  />
                  <span>Замкнуть торцы (многообразие)</span>
                </label>
              </div>
            )}

            {threeDState.operator === 'loft' && (
              <div className="space-y-3 pt-1">
                <label className="block space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span>Протяжённость лофта</span>
                    <span className="font-mono">{threeDState.loft.spanMm} мм</span>
                  </div>
                  <input
                    type="range"
                    min={40}
                    max={1200}
                    step={10}
                    value={threeDState.loft.spanMm}
                    onChange={(e) =>
                      setThreeDState((prev) => ({
                        ...prev,
                        loft: { ...prev.loft, spanMm: Number(e.target.value) },
                      }))
                    }
                    className="w-full accent-amber-600"
                  />
                </label>

                <div className="grid grid-cols-2 gap-1 text-xs">
                  {(
                    [
                      ['z', 'По оси Z'],
                      ['y', 'По высоте Y'],
                    ] as const
                  ).map(([ax, lbl]) => (
                    <button
                      key={ax}
                      type="button"
                      onClick={() =>
                        setThreeDState((prev) => ({
                          ...prev,
                          loft: { ...prev.loft, axis: ax },
                        }))
                      }
                      className={`py-1 px-2 rounded border text-[11px] cursor-pointer ${
                        threeDState.loft.axis === ax
                          ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                          : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                <div className="flex flex-col gap-1.5 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={threeDState.loft.smooth}
                      onChange={(e) =>
                        setThreeDState((prev) => ({
                          ...prev,
                          loft: { ...prev.loft, smooth: e.target.checked },
                        }))
                      }
                      className="accent-amber-600"
                    />
                    <span>Сплайн-сглаживание (Catmull-Rom)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={threeDState.loft.closed}
                      onChange={(e) =>
                        setThreeDState((prev) => ({
                          ...prev,
                          loft: { ...prev.loft, closed: e.target.checked },
                        }))
                      }
                      className="accent-amber-600"
                    />
                    <span>Замкнуть цикл сечений</span>
                  </label>
                </div>

                <div className="space-y-1.5 pt-1 border-t border-slate-200 dark:border-neutral-800">
                  <div className="flex items-center justify-between text-[11px] font-medium">
                    <span>Дополнительные сечения ({loftProfilesList.length})</span>
                  </div>
                  <div className="flex gap-1">
                    <select
                      aria-label="Добавить профиль из библиотеки для лофта"
                      defaultValue=""
                      onChange={(e) => {
                        const key = e.target.value;
                        if (!key) return;
                        e.target.value = '';
                        setThreeDState((prev) => ({
                          ...prev,
                          loft: {
                            ...prev.loft,
                            extraProfileKeys: [...prev.loft.extraProfileKeys, key],
                          },
                        }));
                      }}
                      className="flex-1 min-w-0 px-2 py-1 text-[11px] rounded border border-slate-300 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950"
                    >
                      <option value="">+ Добавить профиль…</option>
                      {allLibraryProfiles.map((p) => (
                        <option key={p.key} value={p.key}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {threeDState.loft.extraProfileKeys.length > 0 && (
                    <ul className="space-y-1 max-h-28 overflow-y-auto">
                      {threeDState.loft.extraProfileKeys.map((k, idx) => (
                        <li
                          key={`${k}-${idx}`}
                          className="flex items-center justify-between gap-1 px-2 py-1 rounded bg-slate-100 dark:bg-neutral-800 text-[11px]"
                        >
                          <span className="truncate">
                            {idx + 2}. {dataset[k]?.label || k}
                          </span>
                          <button
                            type="button"
                            aria-label={`Удалить сечение ${idx + 2}`}
                            onClick={() =>
                              setThreeDState((prev) => ({
                                ...prev,
                                loft: {
                                  ...prev.loft,
                                  extraProfileKeys:
                                    prev.loft.extraProfileKeys.filter(
                                      (_, i) => i !== idx
                                    ),
                                },
                              }))
                            }
                            className="p-0.5 hover:text-red-500 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {threeDState.operator === 'square' && (
              <div className="space-y-3 pt-1">
                <p className="text-[11px] leading-relaxed text-slate-600 dark:text-neutral-400">
                  Горизонтальное сечение на каждой высоте образует квадрат с
                  центром на вертикальной нулевой оси (X=0, Z=0).
                </p>
                <div className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950">
                  <span className="text-slate-600 dark:text-neutral-400">
                    Макс. сторона квадрата:
                  </span>
                  <span className="font-mono font-medium">
                    {formatMmInUnit(
                      Math.max(
                        Math.abs(activeProfile.bounds.maxX),
                        Math.abs(activeProfile.bounds.minX)
                      ) * 2,
                      threeDState.displayUnit,
                      activeProfile.partMm,
                      activeProfile.moduleParts
                    )}
                  </span>
                </div>
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={threeDState.square.closed}
                    onChange={(e) =>
                      setThreeDState((prev) => ({
                        ...prev,
                        square: { ...prev.square, closed: e.target.checked },
                      }))
                    }
                    className="accent-amber-600"
                  />
                  <span>Замкнуть торцы (многообразие)</span>
                </label>
              </div>
            )}

            {threeDState.operator === 'hybrid' && (
              <div className="space-y-3 pt-1">
                {/* Per-element Revolve vs Horizontal Sweep selection */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span>Режим по частям профиля</span>
                    <span className="text-[10px] font-mono text-slate-500 dark:text-neutral-400">
                      {profileElementsInfo.length} эл.
                    </span>
                  </div>

                  {/* Quick split presets */}
                  <div className="space-y-1 text-[10px]">
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          const midY =
                            (activeProfile.bounds.minY + activeProfile.bounds.maxY) *
                            0.5;
                          const next: Record<string, HybridElementMode> = {};
                          for (const el of profileElementsInfo) {
                            const elCenterY = (el.minY + el.maxY) * 0.5;
                            next[el.elementId] =
                              elCenterY >= midY ? 'sweep' : 'revolve';
                          }
                          setThreeDState((prev) => ({
                            ...prev,
                            hybrid: { ...prev.hybrid, elementModes: next },
                          }));
                        }}
                        className="px-2 py-1 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer text-left truncate"
                        title="Верхнюю половину профиля — по траектории, нижнюю — вращением"
                      >
                        Верх → путь / Низ → вращ.
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const midY =
                            (activeProfile.bounds.minY + activeProfile.bounds.maxY) *
                            0.5;
                          const next: Record<string, HybridElementMode> = {};
                          for (const el of profileElementsInfo) {
                            const elCenterY = (el.minY + el.maxY) * 0.5;
                            next[el.elementId] =
                              elCenterY >= midY ? 'revolve' : 'sweep';
                          }
                          setThreeDState((prev) => ({
                            ...prev,
                            hybrid: { ...prev.hybrid, elementModes: next },
                          }));
                        }}
                        className="px-2 py-1 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer text-left truncate"
                        title="Верхнюю половину профиля — вращением, нижнюю — по траектории"
                      >
                        Верх → вращ. / Низ → путь
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            hybrid: {
                              ...prev.hybrid,
                              defaultMode: 'revolve',
                              elementModes: {},
                            },
                          }))
                        }
                        className="px-1.5 py-1 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer truncate"
                      >
                        Всё вращ.
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            hybrid: {
                              ...prev.hybrid,
                              defaultMode: 'sweep',
                              elementModes: {},
                            },
                          }))
                        }
                        className="px-1.5 py-1 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer truncate"
                      >
                        Всё путь
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            hybrid: {
                              ...prev.hybrid,
                              defaultMode: 'square',
                              elementModes: {},
                            },
                          }))
                        }
                        className="px-1.5 py-1 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer truncate"
                      >
                        Всё квадрат
                      </button>
                    </div>
                  </div>

                  {/* Scrollable element list */}
                  <ul
                    aria-label="Элементы профиля для гибридного построения"
                    className="space-y-1 max-h-44 overflow-y-auto pr-0.5"
                  >
                    {profileElementsInfo.map((el, idx) => {
                      const mode: HybridElementMode =
                        threeDState.hybrid.elementModes[el.elementId] ??
                        threeDState.hybrid.defaultMode;
                      const isSelected = selectedElementId === el.elementId;
                      const label =
                        (dataset[el.elementName]?.label &&
                        dataset[el.elementName].label !== el.elementName
                          ? dataset[el.elementName].label
                          : el.elementName) || el.elementName;

                      return (
                        <li
                          key={el.elementId}
                          className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded border text-[11px] ${
                            isSelected
                              ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/30'
                              : 'border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedElementId(el.elementId)}
                            className="min-w-0 flex-1 text-left cursor-pointer hover:text-amber-700 dark:hover:text-amber-300"
                            title={`${label} (ΔY ${formatMmInUnit(
                              el.heightMm,
                              threeDState.displayUnit,
                              activeProfile.partMm,
                              activeProfile.moduleParts
                            )})`}
                          >
                            <div className="truncate font-medium">
                              {idx + 1}. {label}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 dark:text-neutral-400">
                              H:{' '}
                              {formatMmInUnit(
                                el.heightMm,
                                threeDState.displayUnit,
                                activeProfile.partMm,
                                activeProfile.moduleParts
                              )}
                            </div>
                          </button>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              aria-label={`Вращение для ${label}`}
                              onClick={() =>
                                setThreeDState((prev) => ({
                                  ...prev,
                                  hybrid: {
                                    ...prev.hybrid,
                                    elementModes: {
                                      ...prev.hybrid.elementModes,
                                      [el.elementId]: 'revolve',
                                    },
                                  },
                                }))
                              }
                              className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer ${
                                mode === 'revolve'
                                  ? 'bg-sky-600 text-white font-semibold'
                                  : 'bg-slate-200/70 dark:bg-neutral-800 text-slate-600 dark:text-neutral-400'
                              }`}
                            >
                              Вращ.
                            </button>
                            <button
                              type="button"
                              aria-label={`По траектории для ${label}`}
                              onClick={() =>
                                setThreeDState((prev) => ({
                                  ...prev,
                                  hybrid: {
                                    ...prev.hybrid,
                                    elementModes: {
                                      ...prev.hybrid.elementModes,
                                      [el.elementId]: 'sweep',
                                    },
                                  },
                                }))
                              }
                              className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer ${
                                mode === 'sweep'
                                  ? 'bg-emerald-600 text-white font-semibold'
                                  : 'bg-slate-200/70 dark:bg-neutral-800 text-slate-600 dark:text-neutral-400'
                              }`}
                            >
                              Путь
                            </button>
                            <button
                              type="button"
                              aria-label={`Квадрат для ${label}`}
                              onClick={() =>
                                setThreeDState((prev) => ({
                                  ...prev,
                                  hybrid: {
                                    ...prev.hybrid,
                                    elementModes: {
                                      ...prev.hybrid.elementModes,
                                      [el.elementId]: 'square',
                                    },
                                  },
                                }))
                              }
                              className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer ${
                                mode === 'square'
                                  ? 'bg-violet-600 text-white font-semibold'
                                  : 'bg-slate-200/70 dark:bg-neutral-800 text-slate-600 dark:text-neutral-400'
                              }`}
                            >
                              Квадр.
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>

                {/* Revolve settings */}
                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-neutral-800">
                  <div className="text-[11px] font-semibold text-sky-700 dark:text-sky-400">
                    Параметры вращения
                  </div>
                  <label className="block space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span>Угол вращения</span>
                      <span className="font-mono">
                        {threeDState.hybrid.revolveAngleDeg}°
                      </span>
                    </div>
                    <input
                      type="range"
                      min={15}
                      max={360}
                      step={5}
                      aria-label="Угол вращения (гибрид)"
                      value={threeDState.hybrid.revolveAngleDeg}
                      onChange={(e) =>
                        setThreeDState((prev) => ({
                          ...prev,
                          hybrid: {
                            ...prev.hybrid,
                            revolveAngleDeg: Number(e.target.value),
                          },
                        }))
                      }
                      className="w-full accent-amber-600"
                    />
                  </label>
                  <label className="block space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span>Смещение оси X</span>
                      <span className="font-mono">
                        {threeDState.hybrid.revolveAxisOffsetMm} мм
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-100}
                      max={100}
                      step={5}
                      value={threeDState.hybrid.revolveAxisOffsetMm}
                      onChange={(e) =>
                        setThreeDState((prev) => ({
                          ...prev,
                          hybrid: {
                            ...prev.hybrid,
                            revolveAxisOffsetMm: Number(e.target.value),
                          },
                        }))
                      }
                      className="w-full accent-amber-600"
                    />
                  </label>
                </div>

                {/* Horizontal XZ sweep settings */}
                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-neutral-800">
                  <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                    {threeDState.hybrid.sweepPathKind === 'custom'
                      ? 'Траектория протяжки (плоскости XZ, XY, ZY)'
                      : 'Траектория в горизонтальной плоскости (XZ, Y=0)'}
                  </div>

                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        ['line', 'Прямая'],
                        ['arc', 'Дуга'],
                        ['custom', 'Мышью'],
                      ] as const
                    ).map(([kind, lbl]) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            hybrid: { ...prev.hybrid, sweepPathKind: kind },
                          }))
                        }
                        className={`py-1 px-2 rounded border text-[11px] cursor-pointer ${
                          threeDState.hybrid.sweepPathKind === kind
                            ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                            : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-1 text-xs">
                    <span>Ориентация сечения</span>
                    <div className="grid grid-cols-2 gap-1">
                      {(
                        [
                          ['tangent', 'По касательной'],
                          ['fixed', 'Фиксированная'],
                        ] as const
                      ).map(([orient, lbl]) => (
                        <button
                          key={orient}
                          type="button"
                          aria-pressed={threeDState.hybrid.sweepOrient === orient}
                          onClick={() =>
                            setThreeDState((prev) => ({
                              ...prev,
                              hybrid: { ...prev.hybrid, sweepOrient: orient },
                            }))
                          }
                          className={`py-1 px-2 rounded border text-[11px] cursor-pointer ${
                            threeDState.hybrid.sweepOrient === orient
                              ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                              : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  {threeDState.hybrid.sweepPathKind === 'line' && (
                    <div className="space-y-2">
                      <label className="block space-y-1 text-xs">
                        <div className="flex justify-between">
                          <span>Длина пути</span>
                          <span className="font-mono">
                            {threeDState.hybrid.sweepLengthMm} мм
                          </span>
                        </div>
                        <input
                          type="range"
                          min={20}
                          max={1000}
                          step={10}
                          value={threeDState.hybrid.sweepLengthMm}
                          onChange={(e) =>
                            setThreeDState((prev) => ({
                              ...prev,
                              hybrid: {
                                ...prev.hybrid,
                                sweepLengthMm: Number(e.target.value),
                              },
                            }))
                          }
                          className="w-full accent-amber-600"
                        />
                      </label>
                      <label className="flex items-center gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={threeDState.hybrid.sweepCentered}
                          onChange={(e) =>
                            setThreeDState((prev) => ({
                              ...prev,
                              hybrid: {
                                ...prev.hybrid,
                                sweepCentered: e.target.checked,
                              },
                            }))
                          }
                          className="accent-amber-600"
                        />
                        <span>Центрировать путь относительно оси Z=0</span>
                      </label>
                    </div>
                  )}

                  {threeDState.hybrid.sweepPathKind === 'arc' && (
                    <div className="space-y-2">
                      <label className="block space-y-1 text-xs">
                        <div className="flex justify-between">
                          <span>Радиус дуги (XZ)</span>
                          <span className="font-mono">
                            {threeDState.hybrid.sweepRadiusMm} мм
                          </span>
                        </div>
                        <input
                          type="range"
                          min={40}
                          max={800}
                          step={10}
                          value={threeDState.hybrid.sweepRadiusMm}
                          onChange={(e) =>
                            setThreeDState((prev) => ({
                              ...prev,
                              hybrid: {
                                ...prev.hybrid,
                                sweepRadiusMm: Number(e.target.value),
                              },
                            }))
                          }
                          className="w-full accent-amber-600"
                        />
                      </label>
                      <label className="block space-y-1 text-xs">
                        <div className="flex justify-between">
                          <span>Угол дуги</span>
                          <span className="font-mono">
                            {threeDState.hybrid.sweepAngleDeg}°
                          </span>
                        </div>
                        <input
                          type="range"
                          min={15}
                          max={270}
                          step={5}
                          value={threeDState.hybrid.sweepAngleDeg}
                          onChange={(e) =>
                            setThreeDState((prev) => ({
                              ...prev,
                              hybrid: {
                                ...prev.hybrid,
                                sweepAngleDeg: Number(e.target.value),
                              },
                            }))
                          }
                          className="w-full accent-amber-600"
                        />
                      </label>
                    </div>
                  )}

                  {threeDState.hybrid.sweepPathKind === 'custom' && (
                    <SweepSketchPad
                      allowNegativeZ
                      allowPlaneSwitch
                      points={threeDState.hybrid.sweepCustomPoints}
                      gridStepMm={activeProfile.partMm * 2}
                      partMm={activeProfile.partMm}
                      moduleParts={activeProfile.moduleParts}
                      onChange={(pts) =>
                        setThreeDState((prev) => ({
                          ...prev,
                          hybrid: { ...prev.hybrid, sweepCustomPoints: pts },
                        }))
                      }
                    />
                  )}

                  <div className="p-2 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-1.5 text-xs">
                    <div className="font-medium text-slate-700 dark:text-neutral-200">
                      Импорт из композиции
                    </div>
                    <select
                      aria-label="Выбрать композицию для гибридной траектории"
                      value={selectedCompositionImportId}
                      onChange={(e) => setSelectedCompositionImportId(e.target.value)}
                      className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[11px]"
                    >
                      {availableCompositions.map((item) => (
                        <option key={item.optionId} value={item.optionId}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => handleImportCompositionTrajectory('hybrid')}
                      className="w-full py-1 px-2 rounded bg-amber-600 text-white hover:bg-amber-700 text-[11px] font-semibold cursor-pointer"
                    >
                      Импортировать композицию в траекторию
                    </button>
                  </div>

                  <ProfileBindingPanel
                    compact
                    title="Привязка профиля к траектории"
                    anchorMode={threeDState.hybrid.profileAnchorMode ?? 'inner'}
                    anchorGroupAriaLabel="Точка привязки профиля гибрида"
                    offsetALabel="Смещ. X (мм)"
                    offsetAAriaLabel="Смещение профиля X гибрида (мм)"
                    offsetAValue={threeDState.hybrid.profileOffsetXMm ?? 0}
                    offsetBLabel="Смещ. Y (мм)"
                    offsetBAriaLabel="Смещение профиля Y гибрида (мм)"
                    offsetBValue={threeDState.hybrid.profileOffsetYMm ?? 0}
                    rotationLabel="Поворот сечения (°)"
                    rotationAriaLabel="Поворот сечения гибрида (°)"
                    rotationSliderAriaLabel="Ползунок поворота сечения гибрида"
                    rotationDeg={threeDState.hybrid.profileRotationDeg ?? 0}
                    mirrorProfile={Boolean(threeDState.hybrid.mirrorProfile)}
                    mirrorAriaLabel="Зеркально отразить профиль гибрида"
                    onChangeAnchorMode={(mode) =>
                      setThreeDState((prev) => ({
                        ...prev,
                        hybrid: { ...prev.hybrid, profileAnchorMode: mode },
                      }))
                    }
                    onChangeOffsetA={(val) =>
                      setThreeDState((prev) => ({
                        ...prev,
                        hybrid: { ...prev.hybrid, profileOffsetXMm: val },
                      }))
                    }
                    onChangeOffsetB={(val) =>
                      setThreeDState((prev) => ({
                        ...prev,
                        hybrid: { ...prev.hybrid, profileOffsetYMm: val },
                      }))
                    }
                    onChangeRotationDeg={(deg) =>
                      setThreeDState((prev) => ({
                        ...prev,
                        hybrid: { ...prev.hybrid, profileRotationDeg: deg },
                      }))
                    }
                    onToggleMirror={() =>
                      setThreeDState((prev) => ({
                        ...prev,
                        hybrid: {
                          ...prev.hybrid,
                          mirrorProfile: !prev.hybrid.mirrorProfile,
                        },
                      }))
                    }
                    onReset={() =>
                      setThreeDState((prev) => ({
                        ...prev,
                        hybrid: {
                          ...prev.hybrid,
                          profileAnchorMode: 'inner',
                          profileOffsetXMm: 0,
                          profileOffsetYMm: 0,
                          profileRotationDeg: 0,
                          mirrorProfile: false,
                        },
                      }))
                    }
                  />
                </div>
              </div>
            )}

            {threeDState.operator === 'pediment' && (
              <div className="space-y-3 pt-1">
                <label className="block space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span>Ширина фронтона</span>
                    <span className="font-mono text-slate-500 dark:text-neutral-400">
                      {formatMmInUnit(
                        threeDState.pediment.widthMm,
                        threeDState.displayUnit,
                        activeProfile.partMm,
                        activeProfile.moduleParts
                      )}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={400}
                    max={4000}
                    step={20}
                    aria-label="Ширина фронтона"
                    value={threeDState.pediment.widthMm}
                    onChange={(e) =>
                      setThreeDState((prev) => ({
                        ...prev,
                        pediment: {
                          ...prev.pediment,
                          widthMm: Number(e.target.value),
                        },
                      }))
                    }
                    className="w-full accent-amber-600"
                  />
                </label>

                <div className="space-y-1.5 text-xs">
                  <label className="block space-y-1">
                    <div className="flex justify-between">
                      <span>Угол наклона ската</span>
                      <span className="font-mono text-slate-500 dark:text-neutral-400">
                        {threeDState.pediment.angleDeg.toFixed(1)}°
                      </span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={40}
                      step={0.5}
                      aria-label="Угол наклона ската"
                      value={threeDState.pediment.angleDeg}
                      onChange={(e) =>
                        setThreeDState((prev) => ({
                          ...prev,
                          pediment: {
                            ...prev.pediment,
                            angleDeg: Number(e.target.value),
                          },
                        }))
                      }
                      className="w-full accent-amber-600"
                    />
                  </label>
                  <div className="grid grid-cols-3 gap-1">
                    {[15, 22.5, 30].map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            pediment: { ...prev.pediment, angleDeg: deg },
                          }))
                        }
                        className={`py-1 px-2 rounded border text-[11px] font-mono cursor-pointer ${
                          Math.abs(threeDState.pediment.angleDeg - deg) < 0.05
                            ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                            : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                        }`}
                      >
                        {deg}°
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span>Поворот по углам (90°)</span>
                    <span className="font-mono text-slate-500 dark:text-neutral-400">
                      {formatMmInUnit(
                        threeDState.pediment.returnDepthMm,
                        threeDState.displayUnit,
                        activeProfile.partMm,
                        activeProfile.moduleParts
                      )}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={0}
                      max={2000}
                      step={10}
                      aria-label="Глубина поворота по углам (90°)"
                      value={threeDState.pediment.returnDepthMm}
                      onChange={(e) =>
                        setThreeDState((prev) => ({
                          ...prev,
                          pediment: {
                            ...prev.pediment,
                            returnDepthMm: Math.max(0, Number(e.target.value) || 0),
                          },
                        }))
                      }
                      className="flex-1 accent-amber-600"
                    />
                    <input
                      type="number"
                      min={0}
                      max={5000}
                      step={10}
                      aria-label="Величина поворота по углам (мм)"
                      value={threeDState.pediment.returnDepthMm}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        setThreeDState((prev) => ({
                          ...prev,
                          pediment: {
                            ...prev.pediment,
                            returnDepthMm: Number.isFinite(raw) ? Math.max(0, raw) : 0,
                          },
                        }));
                      }}
                      className="w-16 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 font-mono text-[11px] text-right"
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {[0, 150, 300, 500].map((val) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            pediment: { ...prev.pediment, returnDepthMm: val },
                          }))
                        }
                        className={`py-1 px-1 rounded border text-[11px] font-mono cursor-pointer ${
                          Math.abs(threeDState.pediment.returnDepthMm - val) < 0.5
                            ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                            : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                        }`}
                      >
                        {val === 0 ? 'Без' : `${val}`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1 text-xs">
                  <span>Тип ордерного фронтона (Pl. 26)</span>
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        ['denticular', 'Дентикулярный'],
                        ['mutular', 'Мутулярный'],
                      ] as const
                    ).map(([mode, lbl]) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={threeDState.pediment.moldingMode === mode}
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            pediment: { ...prev.pediment, moldingMode: mode },
                          }))
                        }
                        className={`py-1 px-2 rounded border text-[11px] cursor-pointer ${
                          threeDState.pediment.moldingMode === mode
                            ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                            : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1 text-xs">
                  <span>Сопряжение карнизов</span>
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        ['vignola', 'Прямой стык (Vignola)'],
                        ['mitre', 'Митре-соединение'],
                      ] as const
                    ).map(([jm, lbl]) => (
                      <button
                        key={jm}
                        type="button"
                        aria-pressed={threeDState.pediment.jointMode === jm}
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            pediment: { ...prev.pediment, jointMode: jm },
                          }))
                        }
                        className={`py-1 px-1.5 rounded border text-[11px] cursor-pointer ${
                          threeDState.pediment.jointMode === jm
                            ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                            : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="text-[11px] font-mono text-slate-600 dark:text-neutral-400 px-2.5 py-1.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-0.5">
                  <div className="flex justify-between">
                    <span>Высота тимпана:</span>
                    <span>
                      {formatMmInUnit(
                        threeDState.pediment.widthMm *
                          0.5 *
                          Math.tan((threeDState.pediment.angleDeg * Math.PI) / 180),
                        threeDState.displayUnit,
                        activeProfile.partMm,
                        activeProfile.moduleParts
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Коэфф. проекции:</span>
                    <span>
                      {(threeDState.pediment.jointMode === 'vignola'
                        ? Math.cos((threeDState.pediment.angleDeg * Math.PI) / 180)
                        : 1
                      ).toFixed(4)}
                    </span>
                  </div>
                </div>

                {/* Tympanum plane creation by 2 coplanar edges */}
                <div className="pt-2 border-t border-slate-200 dark:border-neutral-800 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">Тимпан по 2 рёбрам</span>
                    <span className="font-mono text-[10px] text-slate-500 dark:text-neutral-400">
                      {selectedPedimentEdges.length}/2 рёбер
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-pressed={pedimentEdgePickMode}
                      onClick={() => {
                        setPedimentEdgePickMode((v) => {
                          const next = !v;
                          if (next) setDripEdgePickMode(false);
                          return next;
                        });
                        setHoveredPedimentEdge(null);
                      }}
                      className={`flex-1 py-1.5 px-2 rounded border text-[11px] font-medium cursor-pointer transition-colors ${
                        pedimentEdgePickMode
                          ? 'bg-sky-600 text-white border-transparent'
                          : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                      }`}
                    >
                      {pedimentEdgePickMode ? 'Выбор рёбер (вкл.)' : 'Выбрать рёбра'}
                    </button>
                    <button
                      type="button"
                      disabled={!tympanumCandidate?.valid}
                      onClick={() => {
                        if (!tympanumCandidate?.valid || selectedPedimentEdges.length !== 2) {
                          return;
                        }
                        const id = `tymp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                        const edgeA = selectedPedimentEdges[0];
                        const edgeB = selectedPedimentEdges[1];
                        setThreeDState((prev) => ({
                          ...prev,
                          pediment: {
                            ...prev.pediment,
                            tympanums: [
                              ...prev.pediment.tympanums,
                              { id, edgeA, edgeB },
                            ],
                          },
                        }));
                        setSelectedPedimentEdges([]);
                        setHoveredPedimentEdge(null);
                      }}
                      className={`py-1.5 px-3 rounded text-[11px] font-semibold transition-colors ${
                        tympanumCandidate?.valid
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                          : 'bg-slate-200 dark:bg-neutral-800 text-slate-400 dark:text-neutral-500 cursor-not-allowed'
                      }`}
                    >
                      Тимпан
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[10px] leading-snug">
                    <span
                      className={
                        tympanumCandidate && !tympanumCandidate.valid
                          ? 'text-red-600 dark:text-red-400'
                          : tympanumCandidate?.valid
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-neutral-400'
                      }
                    >
                      {selectedPedimentEdges.length === 0
                        ? 'Включите «Выбрать рёбра» и отметьте 2 ребра в одной плоскости.'
                        : selectedPedimentEdges.length === 1
                          ? 'Выбрано 1-е ребро — выберите 2-е ребро в той же плоскости.'
                          : tympanumCandidate?.valid
                            ? 'Рёбра лежат в одной плоскости — нажмите «Тимпан».'
                            : tympanumCandidate?.reason}
                    </span>
                    {selectedPedimentEdges.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPedimentEdges([]);
                          setHoveredPedimentEdge(null);
                        }}
                        className="shrink-0 text-slate-500 hover:text-slate-800 dark:hover:text-neutral-200 underline cursor-pointer"
                      >
                        Сбросить
                      </button>
                    )}
                  </div>

                  {threeDState.pediment.tympanums.length > 0 && (
                    <ul
                      aria-label="Список созданных тимпанов"
                      className="space-y-1 max-h-28 overflow-y-auto"
                    >
                      {threeDState.pediment.tympanums.map((t, idx) => {
                        const info = computeTympanumFromEdges(t.edgeA, t.edgeB);
                        return (
                          <li
                            key={t.id}
                            className="flex items-center justify-between gap-2 px-2 py-1 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 text-[11px]"
                          >
                            <span className="truncate font-mono">
                              Тимпан #{idx + 1}
                              {info.valid
                                ? ` · ${Math.round(info.areaMm2).toLocaleString('ru-RU')} мм²`
                                : ''}
                            </span>
                            <button
                              type="button"
                              aria-label={`Удалить тимпан ${idx + 1}`}
                              onClick={() =>
                                setThreeDState((prev) => ({
                                  ...prev,
                                  pediment: {
                                    ...prev.pediment,
                                    tympanums: prev.pediment.tympanums.filter(
                                      (item) => item.id !== t.id
                                    ),
                                  },
                                }))
                              }
                              className="p-0.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* Sloped drip ("Наклонный слезник") by 1 edge */}
                <div className="pt-2 border-t border-slate-200 dark:border-neutral-800 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">Наклонный слезник</span>
                    <span className="font-mono text-[10px] text-slate-500 dark:text-neutral-400">
                      {selectedDripEdge ? '1/1 ребро' : '0/1 ребро'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-pressed={dripEdgePickMode}
                      onClick={() => {
                        setDripEdgePickMode((v) => {
                          const next = !v;
                          if (next) setPedimentEdgePickMode(false);
                          return next;
                        });
                        setHoveredPedimentEdge(null);
                      }}
                      className={`flex-1 py-1.5 px-2 rounded border text-[11px] font-medium cursor-pointer transition-colors ${
                        dripEdgePickMode
                          ? 'bg-sky-600 text-white border-transparent'
                          : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                      }`}
                    >
                      {dripEdgePickMode ? 'Выбор ребра (вкл.)' : 'Выбрать ребро'}
                    </button>
                    <button
                      type="button"
                      disabled={!slopedDripCandidate?.valid}
                      onClick={() => {
                        if (!selectedDripEdge || !slopedDripCandidate?.valid) return;
                        const id = `drip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                        const edge = selectedDripEdge;
                        const distanceMm = effectiveDripDraftDistanceMm;
                        const angleDeg = dripDraftAngleDeg;
                        const flipSide = dripDraftFlipSide;
                        setThreeDState((prev) => ({
                          ...prev,
                          pediment: {
                            ...prev.pediment,
                            slopedDrips: [
                              ...prev.pediment.slopedDrips,
                              { id, edge, distanceMm, angleDeg, flipSide },
                            ],
                          },
                        }));
                        setSelectedDripEdge(null);
                        setHoveredPedimentEdge(null);
                        setDripDraftAngleDeg(15);
                        setDripDraftDistanceOverrideMm(null);
                        setDripDraftFlipSide(false);
                      }}
                      className={`py-1.5 px-3 rounded text-[11px] font-semibold transition-colors ${
                        slopedDripCandidate?.valid
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                          : 'bg-slate-200 dark:bg-neutral-800 text-slate-400 dark:text-neutral-500 cursor-not-allowed'
                      }`}
                    >
                      Создать
                    </button>
                  </div>

                  {selectedDripEdge && (
                    <div className="p-2 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span>Угол наклона (°)</span>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={-85}
                            max={85}
                            step={0.5}
                            aria-label="Угол наклона нового слезника (°)"
                            value={dripDraftAngleDeg}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              if (Number.isFinite(val)) {
                                setDripDraftAngleDeg(Math.max(-85, Math.min(85, val)));
                              }
                            }}
                            className="w-16 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 font-mono text-[11px] text-right"
                          />
                          <button
                            type="button"
                            onClick={() => setDripDraftFlipSide((v) => !v)}
                            className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-[10px] cursor-pointer hover:bg-slate-100 dark:hover:bg-neutral-800"
                          >
                            Сторона
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>Расстояние (мм)</span>
                        <input
                          type="number"
                          min={1}
                          max={2000}
                          step={1}
                          aria-label="Расстояние нового слезника (мм)"
                          value={effectiveDripDraftDistanceMm}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (Number.isFinite(val)) {
                              setDripDraftDistanceOverrideMm(Math.max(0, val));
                            }
                          }}
                          className="w-20 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 font-mono text-[11px] text-right"
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 text-[10px] leading-snug">
                    <span
                      className={
                        slopedDripCandidate && !slopedDripCandidate.valid
                          ? 'text-red-600 dark:text-red-400'
                          : slopedDripCandidate?.valid
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-neutral-400'
                      }
                    >
                      {!selectedDripEdge
                        ? `Включите «Выбрать ребро» и отметьте 1 горизонтальное ребро (вынос ${threeDState.pediment.returnDepthMm} мм, наклон 15°).`
                        : slopedDripCandidate?.valid
                          ? 'Плоскость готова — нажмите «Создать».'
                          : slopedDripCandidate?.reason}
                    </span>
                    {selectedDripEdge && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDripEdge(null);
                          setHoveredPedimentEdge(null);
                          setDripDraftAngleDeg(15);
                          setDripDraftDistanceOverrideMm(null);
                          setDripDraftFlipSide(false);
                        }}
                        className="shrink-0 text-slate-500 hover:text-slate-800 dark:hover:text-neutral-200 underline cursor-pointer"
                      >
                        Сбросить
                      </button>
                    )}
                  </div>

                  {threeDState.pediment.slopedDrips.length > 0 && (
                    <ul
                      aria-label="Список созданных слезников"
                      className="space-y-1.5 max-h-56 overflow-y-auto"
                    >
                      {threeDState.pediment.slopedDrips.map((drip, idx) => {
                        const info = computeSlopedDripFromEdge(
                          drip.edge,
                          drip.distanceMm,
                          drip.angleDeg,
                          Boolean(drip.flipSide)
                        );
                        const updateDrip = (
                          patch: Partial<{
                            distanceMm: number;
                            angleDeg: number;
                            flipSide: boolean;
                          }>
                        ) => {
                          setThreeDState((prev) => ({
                            ...prev,
                            pediment: {
                              ...prev.pediment,
                              slopedDrips: prev.pediment.slopedDrips.map((item) =>
                                item.id === drip.id ? { ...item, ...patch } : item
                              ),
                            },
                          }));
                        };
                        return (
                          <li
                            key={drip.id}
                            className="p-2 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-1.5 text-[11px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-mono font-medium">
                                Слезник #{idx + 1}
                                {info.valid
                                  ? ` · ${Math.round(info.areaMm2).toLocaleString('ru-RU')} мм²`
                                  : ''}
                              </span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  aria-label={`Сменить сторону слезника ${idx + 1}`}
                                  onClick={() =>
                                    updateDrip({ flipSide: !drip.flipSide })
                                  }
                                  className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-[10px] hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
                                >
                                  Сторона
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Удалить слезник ${idx + 1}`}
                                  onClick={() =>
                                    setThreeDState((prev) => ({
                                      ...prev,
                                      pediment: {
                                        ...prev.pediment,
                                        slopedDrips:
                                          prev.pediment.slopedDrips.filter(
                                            (item) => item.id !== drip.id
                                          ),
                                      },
                                    }))
                                  }
                                  className="p-0.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            <label className="block space-y-0.5">
                              <div className="flex items-center justify-between gap-2 text-[10px]">
                                <span>Угол наклона</span>
                                <input
                                  type="number"
                                  min={-85}
                                  max={85}
                                  step={0.5}
                                  aria-label={`Угол наклона слезника ${idx + 1} (°)`}
                                  value={drip.angleDeg}
                                  onChange={(e) => {
                                    const v = Number(e.target.value);
                                    if (Number.isFinite(v)) {
                                      updateDrip({
                                        angleDeg: Math.max(-85, Math.min(85, v)),
                                      });
                                    }
                                  }}
                                  className="w-16 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 font-mono text-[10px] text-right"
                                />
                              </div>
                              <input
                                type="range"
                                min={-85}
                                max={85}
                                step={0.5}
                                aria-label={`Ползунок угла наклона слезника ${idx + 1}`}
                                value={drip.angleDeg}
                                onChange={(e) =>
                                  updateDrip({ angleDeg: Number(e.target.value) })
                                }
                                className="w-full accent-amber-600"
                              />
                            </label>

                            <label className="block space-y-0.5">
                              <div className="flex items-center justify-between gap-2 text-[10px]">
                                <span>Расстояние (мм)</span>
                                <div className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    min={1}
                                    max={2000}
                                    step={1}
                                    aria-label={`Расстояние слезника ${idx + 1} (мм)`}
                                    value={drip.distanceMm}
                                    onChange={(e) => {
                                      const v = Number(e.target.value);
                                      if (Number.isFinite(v) && v >= 1) {
                                        updateDrip({ distanceMm: v });
                                      }
                                    }}
                                    className="w-16 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 font-mono text-[10px] text-right"
                                  />
                                  {threeDState.pediment.returnDepthMm > 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateDrip({
                                          distanceMm:
                                            threeDState.pediment.returnDepthMm,
                                        })
                                      }
                                      className="px-1 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-[9px] hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
                                      title="Приравнять к длине угловых элементов"
                                    >
                                      = угл.
                                    </button>
                                  )}
                                </div>
                              </div>
                              <input
                                type="range"
                                min={5}
                                max={Math.max(500, Math.round(drip.distanceMm))}
                                step={1}
                                aria-label={`Ползунок расстояния слезника ${idx + 1}`}
                                value={drip.distanceMm}
                                onChange={(e) =>
                                  updateDrip({ distanceMm: Number(e.target.value) })
                                }
                                className="w-full accent-amber-600"
                              />
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {threeDState.operator === 'opening' && (
              <div className="space-y-3 pt-1">
                <p className="text-[11px] leading-relaxed text-slate-600 dark:text-neutral-400">
                  Обрамление оконного или дверного проёма: профиль с чистыми
                  стыками «на ус» вдоль П-образного, прямоугольного, арочного
                  или произвольного пути.
                </p>

                {/* Casing Profile Source */}
                <div className="space-y-1 text-xs">
                  <div className="flex items-center justify-between">
                    <span>Профиль наличника</span>
                    <span className="font-mono text-[10px] text-slate-500 dark:text-neutral-400">
                      {activeProfile.bounds.widthMm.toFixed(0)}×
                      {activeProfile.bounds.heightMm.toFixed(0)} мм
                    </span>
                  </div>
                  {!initialAssemblyId ? (
                    <select
                      aria-label="Профиль наличника"
                      value={activeAssemblyKey ?? '__session__'}
                      onChange={(e) => {
                        const v = e.target.value;
                        hasAutoFramedRef.current = false;
                        setThreeDState((prev) => ({
                          ...prev,
                          selectedAssemblyId: v === '__session__' ? null : v,
                        }));
                      }}
                      className="w-full px-2 py-1 text-xs rounded border border-slate-300 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 text-slate-900 dark:text-neutral-100"
                    >
                      <option value="__session__">
                        Текущий чертёж 2D ({present.profileName || 'Без имени'})
                      </option>
                      <optgroup label="Узлы и ордера (L1–L2)">
                        {libraryAssemblies.map((item) => (
                          <option key={item.key} value={item.key}>
                            [L{item.level}] {item.label}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Обломы и профили (L0)">
                        {allLibraryProfiles
                          .filter((item) => item.level === 0)
                          .map((item) => (
                            <option key={item.key} value={item.key}>
                              [L0] {item.label}
                            </option>
                          ))}
                      </optgroup>
                    </select>
                  ) : (
                    <div className="px-2 py-1 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 text-[11px] font-medium truncate">
                      {activeProfile.name}
                    </div>
                  )}
                </div>

                {/* Opening Path Shape */}
                <div className="space-y-1 text-xs">
                  <span>Форма пути проёма</span>
                  <div
                    role="group"
                    aria-label="Форма пути проёма"
                    className="grid grid-cols-2 gap-1"
                  >
                    {(
                      [
                        ['u_vertical', 'П-образный'],
                        ['closed_rect', 'Рамка'],
                        ['arched', 'Арочный'],
                        ['custom', 'Свой путь'],
                      ] as Array<[OpeningPathKind, string]>
                    ).map(([kind, lbl]) => (
                      <button
                        key={kind}
                        type="button"
                        aria-pressed={threeDState.opening.pathKind === kind}
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            opening: { ...prev.opening, pathKind: kind },
                          }))
                        }
                        className={`py-1 px-2 rounded border text-[11px] cursor-pointer ${
                          threeDState.opening.pathKind === kind
                            ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                            : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Path Dimensions / Presets */}
                {threeDState.opening.pathKind !== 'custom' ? (
                  <div className="space-y-2.5 p-2.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50/70 dark:bg-neutral-950/70">
                    <div className="flex flex-wrap gap-1">
                      {(
                        [
                          { label: 'Дверь 800×2100', w: 800, h: 2100 },
                          { label: 'Окно 900×1500', w: 900, h: 1500 },
                          { label: 'Окно 1200×1500', w: 1200, h: 1500 },
                        ] as const
                      ).map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() =>
                            setThreeDState((prev) => ({
                              ...prev,
                              opening: {
                                ...prev.opening,
                                widthMm: preset.w,
                                heightMm: preset.h,
                                archRiseMm:
                                  prev.opening.pathKind === 'arched'
                                    ? Math.min(preset.h, Math.round(preset.w / 2))
                                    : prev.opening.archRiseMm,
                              },
                            }))
                          }
                          className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-[10px] hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    <div className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span>Ширина (мм)</span>
                        <input
                          type="number"
                          min={200}
                          max={3000}
                          step={10}
                          aria-label="Ширина проема (мм)"
                          value={threeDState.opening.widthMm}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v)) {
                              setThreeDState((prev) => ({
                                ...prev,
                                opening: {
                                  ...prev.opening,
                                  widthMm: Math.max(200, Math.min(3000, v)),
                                },
                              }));
                            }
                          }}
                          className="w-20 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 font-mono text-[11px] text-right"
                        />
                      </div>
                      <input
                        type="range"
                        min={200}
                        max={3000}
                        step={10}
                        aria-label="Ползунок ширины проема"
                        value={threeDState.opening.widthMm}
                        onChange={(e) =>
                          setThreeDState((prev) => ({
                            ...prev,
                            opening: {
                              ...prev.opening,
                              widthMm: Number(e.target.value),
                            },
                          }))
                        }
                        className="w-full accent-amber-600"
                      />
                    </div>

                    <div className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span>Высота (мм)</span>
                        <input
                          type="number"
                          min={200}
                          max={3200}
                          step={10}
                          aria-label="Высота проема (мм)"
                          value={threeDState.opening.heightMm}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v)) {
                              setThreeDState((prev) => ({
                                ...prev,
                                opening: {
                                  ...prev.opening,
                                  heightMm: Math.max(200, Math.min(3200, v)),
                                },
                              }));
                            }
                          }}
                          className="w-20 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 font-mono text-[11px] text-right"
                        />
                      </div>
                      <input
                        type="range"
                        min={200}
                        max={3200}
                        step={10}
                        aria-label="Ползунок высоты проема"
                        value={threeDState.opening.heightMm}
                        onChange={(e) =>
                          setThreeDState((prev) => ({
                            ...prev,
                            opening: {
                              ...prev.opening,
                              heightMm: Number(e.target.value),
                            },
                          }))
                        }
                        className="w-full accent-amber-600"
                      />
                    </div>

                    {threeDState.opening.pathKind === 'arched' && (
                      <div className="space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-1.5">
                          <span>Подъём арки (мм)</span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setThreeDState((prev) => ({
                                  ...prev,
                                  opening: {
                                    ...prev.opening,
                                    archRiseMm: Math.min(
                                      prev.opening.heightMm,
                                      Math.round(prev.opening.widthMm / 2)
                                    ),
                                  },
                                }))
                              }
                              className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-[10px] hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
                              title="Полуциркульная арка (R = W / 2)"
                            >
                              R = W/2
                            </button>
                            <input
                              type="number"
                              min={50}
                              max={threeDState.opening.heightMm}
                              step={10}
                              aria-label="Подъём арки (мм)"
                              value={threeDState.opening.archRiseMm}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                if (Number.isFinite(v)) {
                                  setThreeDState((prev) => ({
                                    ...prev,
                                    opening: {
                                      ...prev.opening,
                                      archRiseMm: Math.max(
                                        50,
                                        Math.min(prev.opening.heightMm, v)
                                      ),
                                    },
                                  }));
                                }
                              }}
                              className="w-16 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 font-mono text-[11px] text-right"
                            />
                          </div>
                        </div>
                        <input
                          type="range"
                          min={50}
                          max={Math.max(100, threeDState.opening.heightMm)}
                          step={10}
                          aria-label="Ползунок подъёма арки"
                          value={Math.min(
                            threeDState.opening.archRiseMm,
                            threeDState.opening.heightMm
                          )}
                          onChange={(e) =>
                            setThreeDState((prev) => ({
                              ...prev,
                              opening: {
                                ...prev.opening,
                                archRiseMm: Number(e.target.value),
                              },
                            }))
                          }
                          className="w-full accent-amber-600"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <SweepSketchPad
                      allowNegativeZ
                      allowPlaneSwitch
                      defaultPlane="XY"
                      points={threeDState.opening.customPoints}
                      gridStepMm={50}
                      partMm={activeProfile.partMm}
                      moduleParts={activeProfile.moduleParts}
                      onChange={(pts) =>
                        setThreeDState((prev) => ({
                          ...prev,
                          opening: { ...prev.opening, customPoints: pts },
                        }))
                      }
                    />
                    <div className="p-2 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-1.5 text-xs">
                      <select
                        aria-label="Выбрать композицию для траектории проема"
                        value={selectedCompositionImportId}
                        onChange={(e) => setSelectedCompositionImportId(e.target.value)}
                        className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[11px]"
                      >
                        {availableCompositions.map((item) => (
                          <option key={item.optionId} value={item.optionId}>
                            {item.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleImportCompositionTrajectory('opening')}
                        className="w-full py-1 px-2 rounded bg-amber-600 text-white hover:bg-amber-700 text-[11px] font-semibold cursor-pointer"
                      >
                        Импортировать композицию в путь проема
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={threeDState.opening.closedPath}
                          onChange={(e) =>
                            setThreeDState((prev) => ({
                              ...prev,
                              opening: {
                                ...prev.opening,
                                closedPath: e.target.checked,
                              },
                            }))
                          }
                          className="accent-amber-600"
                        />
                        <span>Замкнуть контур пути</span>
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => {
                            const hw = Math.round(prev.opening.widthMm * 0.5);
                            const h = prev.opening.heightMm;
                            return {
                              ...prev,
                              opening: {
                                ...prev.opening,
                                closedPath: false,
                                customPoints: [
                                  { x: -hw, y: 0, z: 0 },
                                  { x: -hw, y: h, z: 0 },
                                  { x: hw, y: h, z: 0 },
                                  { x: hw, y: 0, z: 0 },
                                ],
                              },
                            };
                          })
                        }
                        className="px-2 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 text-[10px] hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
                      >
                        Сбросить на П-образный
                      </button>
                    </div>
                  </div>
                )}

                {/* Profile Binding to Path (shared component) */}
                <ProfileBindingPanel
                  title="Привязка профиля к пути"
                  anchorMode={threeDState.opening.anchorMode}
                  alignPathToAnchor={Boolean(threeDState.opening.alignPathToAnchor)}
                  showAlignToAnchorToggle
                  anchorGroupAriaLabel="Точка привязки профиля"
                  offsetALabel="Смещение от пути (мм)"
                  offsetAAriaLabel="Смещение от пути (мм)"
                  offsetASliderAriaLabel="Ползунок смещения от пути"
                  offsetAValue={threeDState.opening.offsetOutwardMm}
                  offsetAMin={-300}
                  offsetAMax={300}
                  offsetBLabel="Вынос от стены Z (мм)"
                  offsetBAriaLabel="Вынос от стены Z (мм)"
                  offsetBSliderAriaLabel="Ползунок выноса от стены Z"
                  offsetBValue={threeDState.opening.offsetZMm}
                  offsetBMin={-200}
                  offsetBMax={200}
                  rotationLabel="Поворот сечения (°)"
                  rotationAriaLabel="Поворот сечения (°)"
                  rotationSliderAriaLabel="Ползунок поворота сечения"
                  rotationDeg={threeDState.opening.rotationDeg}
                  mirrorProfile={threeDState.opening.mirrorProfile}
                  onChangeAnchorMode={(mode) =>
                    setThreeDState((prev) => ({
                      ...prev,
                      opening: {
                        ...prev.opening,
                        anchorMode: mode,
                        alignPathToAnchor: false,
                      },
                    }))
                  }
                  onToggleAlignPathToAnchor={() =>
                    setThreeDState((prev) => {
                      const nextActive = !prev.opening.alignPathToAnchor;
                      return {
                        ...prev,
                        opening: {
                          ...prev.opening,
                          alignPathToAnchor: nextActive,
                          ...(nextActive
                            ? { offsetOutwardMm: 0, offsetZMm: 0 }
                            : {}),
                        },
                      };
                    })
                  }
                  onChangeOffsetA={(val) =>
                    setThreeDState((prev) => ({
                      ...prev,
                      opening: { ...prev.opening, offsetOutwardMm: val },
                    }))
                  }
                  onChangeOffsetB={(val) =>
                    setThreeDState((prev) => ({
                      ...prev,
                      opening: { ...prev.opening, offsetZMm: val },
                    }))
                  }
                  onChangeRotationDeg={(deg) =>
                    setThreeDState((prev) => ({
                      ...prev,
                      opening: { ...prev.opening, rotationDeg: deg },
                    }))
                  }
                  onToggleMirror={() =>
                    setThreeDState((prev) => ({
                      ...prev,
                      opening: {
                        ...prev.opening,
                        mirrorProfile: !prev.opening.mirrorProfile,
                      },
                    }))
                  }
                  onReset={() =>
                    setThreeDState((prev) => ({
                      ...prev,
                      opening: {
                        ...prev.opening,
                        profileDepthMm: null,
                        profileWidthMm: null,
                        lockProportions: true,
                        rotationDeg: 0,
                        mirrorProfile: false,
                        anchorMode: 'inner',
                        alignPathToAnchor: false,
                        offsetOutwardMm: 0,
                        offsetZMm: 0,
                      },
                    }))
                  }
                >

                  {/* Section dimensions (scale) */}
                  {(() => {
                    const srcW = Math.max(1, activeProfile.bounds.widthMm);
                    const srcH = Math.max(1, activeProfile.bounds.heightMm);
                    const effDepth =
                      threeDState.opening.profileDepthMm ??
                      Math.round(srcW * 10) / 10;
                    const effWidth =
                      threeDState.opening.profileWidthMm ??
                      Math.round(srcH * 10) / 10;
                    const updateDepth = (nextDepthRaw: number) => {
                      const nextDepth = Math.max(2, Math.min(600, nextDepthRaw));
                      setThreeDState((prev) => ({
                        ...prev,
                        opening: {
                          ...prev.opening,
                          profileDepthMm: nextDepth,
                          profileWidthMm: prev.opening.lockProportions
                            ? Math.max(
                                2,
                                Math.round(((nextDepth * srcH) / srcW) * 10) / 10
                              )
                            : prev.opening.profileWidthMm,
                        },
                      }));
                    };
                    const updateWidth = (nextWidthRaw: number) => {
                      const nextWidth = Math.max(2, Math.min(600, nextWidthRaw));
                      setThreeDState((prev) => ({
                        ...prev,
                        opening: {
                          ...prev.opening,
                          profileWidthMm: nextWidth,
                          profileDepthMm: prev.opening.lockProportions
                            ? Math.max(
                                2,
                                Math.round(((nextWidth * srcW) / srcH) * 10) / 10
                              )
                            : prev.opening.profileDepthMm,
                        },
                      }));
                    };
                    return (
                      <div className="space-y-2 pt-1 border-t border-slate-200 dark:border-neutral-800">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium">Габариты сечения</span>
                          <label className="flex items-center gap-1 text-[10px] text-slate-600 dark:text-neutral-400 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={threeDState.opening.lockProportions}
                              onChange={(e) =>
                                setThreeDState((prev) => ({
                                  ...prev,
                                  opening: {
                                    ...prev.opening,
                                    lockProportions: e.target.checked,
                                  },
                                }))
                              }
                              className="accent-amber-600"
                            />
                            <span>Пропорции</span>
                          </label>
                        </div>

                        <div className="space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span>Вынос профиля (мм)</span>
                            <input
                              type="number"
                              min={2}
                              max={600}
                              step={1}
                              aria-label="Вынос профиля (мм)"
                              value={effDepth}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                if (Number.isFinite(v)) updateDepth(v);
                              }}
                              className="w-16 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 font-mono text-[11px] text-right"
                            />
                          </div>
                          <input
                            type="range"
                            min={5}
                            max={Math.max(300, Math.round(effDepth))}
                            step={1}
                            aria-label="Ползунок выноса профиля"
                            value={effDepth}
                            onChange={(e) => updateDepth(Number(e.target.value))}
                            className="w-full accent-amber-600"
                          />
                        </div>

                        <div className="space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span>Ширина планки (мм)</span>
                            <input
                              type="number"
                              min={2}
                              max={600}
                              step={1}
                              aria-label="Ширина планки (мм)"
                              value={effWidth}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                if (Number.isFinite(v)) updateWidth(v);
                              }}
                              className="w-16 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 font-mono text-[11px] text-right"
                            />
                          </div>
                          <input
                            type="range"
                            min={5}
                            max={Math.max(400, Math.round(effWidth))}
                            step={1}
                            aria-label="Ползунок ширины планки"
                            value={effWidth}
                            onChange={(e) => updateWidth(Number(e.target.value))}
                            className="w-full accent-amber-600"
                          />
                        </div>
                      </div>
                    );
                  })()}
                </ProfileBindingPanel>

                {/* Sandrik (top horizontal cornice with 90-degree horizontal returns to wall plane) */}
                <div className="space-y-2 p-2.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50/70 dark:bg-neutral-950/70">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      aria-expanded={isSandrikPickerOpen}
                      onClick={() => {
                        setIsSandrikPickerOpen((wasOpen) => {
                          if (!wasOpen) {
                            const currentSandrik = threeDState.opening.sandrikElementIds;
                            setSandrikDraftIds(
                              currentSandrik.length > 0
                                ? [...currentSandrik]
                                : selectedElementId &&
                                    profileElementsInfo.some(
                                      (el) => el.elementId === selectedElementId
                                    )
                                  ? [selectedElementId]
                                  : []
                            );
                          }
                          return !wasOpen;
                        });
                      }}
                      className={`px-2 py-1 rounded font-semibold cursor-pointer ${
                        isSandrikPickerOpen ||
                        threeDState.opening.sandrikElementIds.length > 0
                          ? 'bg-orange-600 hover:bg-orange-700 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-white dark:bg-neutral-100 dark:text-neutral-950 dark:hover:bg-neutral-200'
                      }`}
                    >
                      Сандрик
                    </button>
                    {threeDState.opening.sandrikElementIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            opening: { ...prev.opening, sandrikElementIds: [] },
                          }))
                        }
                        className="text-[10px] text-slate-500 hover:text-slate-900 dark:hover:text-neutral-200 cursor-pointer"
                      >
                        Сбросить сандрик
                      </button>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-500 dark:text-neutral-400 leading-snug">
                    Отмеченные элементы формируют объём только по горизонтальному верху и поворачивают по краям на 90° к плоскости пути.
                  </p>

                  {isSandrikPickerOpen && profileElementsInfo.length > 0 && (
                    <div className="p-2 rounded border border-orange-500/40 bg-orange-50/50 dark:bg-orange-950/25 space-y-2">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-semibold text-orange-800 dark:text-orange-200">
                          Выберите элементы ({sandrikDraftIds.length})
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const topCount = Math.max(
                                1,
                                Math.ceil(profileElementsInfo.length / 2)
                              );
                              setSandrikDraftIds(
                                profileElementsInfo
                                  .slice(0, topCount)
                                  .map((el) => el.elementId)
                              );
                            }}
                            className="text-orange-700 dark:text-orange-300 hover:underline cursor-pointer"
                          >
                            Верхние
                          </button>
                          {sandrikDraftIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setSandrikDraftIds([])}
                              className="text-slate-500 hover:underline cursor-pointer"
                            >
                              Снять
                            </button>
                          )}
                        </div>
                      </div>
                      <div
                        role="group"
                        aria-label="Выбор элементов для Сандрика"
                        className="space-y-1 max-h-36 overflow-y-auto pr-0.5"
                      >
                        {profileElementsInfo.map((el, idx) => {
                          const checked = sandrikDraftIds.includes(el.elementId);
                          const elLabel =
                            (dataset[el.elementName]?.label &&
                            dataset[el.elementName].label !== el.elementName
                              ? dataset[el.elementName].label
                              : el.elementName) || el.elementName;
                          return (
                            <label
                              key={el.elementId}
                              className="flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-white/80 dark:bg-neutral-900/80 border border-slate-200 dark:border-neutral-800 text-[10px] cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                aria-label={`Выбрать для сандрика ${idx + 1}. ${elLabel}`}
                                onChange={(e) => {
                                  const isChecked = e.target.checked;
                                  setSandrikDraftIds((prev) =>
                                    isChecked
                                      ? prev.includes(el.elementId)
                                        ? prev
                                        : [...prev, el.elementId]
                                      : prev.filter((id) => id !== el.elementId)
                                  );
                                }}
                                className="accent-orange-600"
                              />
                              <span className="truncate">
                                {idx + 1}. {elLabel}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                      <div className="flex items-center justify-end gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setIsSandrikPickerOpen(false)}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-neutral-800 text-[10px] text-slate-600 dark:text-neutral-300 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
                        >
                          Отмена
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nextSandrikIds = [...sandrikDraftIds];
                            setThreeDState((prev) => ({
                              ...prev,
                              opening: {
                                ...prev.opening,
                                sandrikElementIds: nextSandrikIds,
                                sillElementIds: (prev.opening.sillElementIds ?? []).filter(
                                  (id) => !nextSandrikIds.includes(id)
                                ),
                              },
                            }));
                            setIsSandrikPickerOpen(false);
                          }}
                          className="px-2 py-1 rounded bg-orange-600 hover:bg-orange-700 text-white text-[10px] font-semibold cursor-pointer"
                        >
                          Присвоить «Сандрик» ({sandrikDraftIds.length})
                        </button>
                      </div>
                    </div>
                  )}

                  {profileElementsInfo.length > 0 && (() => {
                    const baseAnchorMm = activeProfile.anchorOffsetXMm ?? 0;
                    const srcW = activeProfile.bounds.widthMm;
                    const targetDepth =
                      threeDState.opening.profileDepthMm &&
                      threeDState.opening.profileDepthMm > 0.1
                        ? threeDState.opening.profileDepthMm
                        : srcW;
                    const sandrikAnchorShiftMm =
                      srcW > 1e-3 ? baseAnchorMm * (targetDepth / srcW) : baseAnchorMm;
                    return (
                      <>
                        {!isSandrikPickerOpen && (
                          <div
                            role="group"
                            aria-label="Элементы со свойством Сандрик"
                            className="flex flex-wrap gap-1"
                          >
                            {profileElementsInfo.map((el, idx) => {
                              const isSandrik =
                                threeDState.opening.sandrikElementIds.includes(
                                  el.elementId
                                );
                              const elLabel =
                                (dataset[el.elementName]?.label &&
                                dataset[el.elementName].label !== el.elementName
                                  ? dataset[el.elementName].label
                                  : el.elementName) || el.elementName;
                              return (
                                <button
                                  key={el.elementId}
                                  type="button"
                                  aria-pressed={isSandrik}
                                  aria-label={`Сандрик для ${idx + 1}. ${elLabel}`}
                                  onClick={() => {
                                    setSelectedElementId(el.elementId);
                                    setThreeDState((prev) => {
                                      const exists =
                                        prev.opening.sandrikElementIds.includes(
                                          el.elementId
                                        );
                                      return {
                                        ...prev,
                                        opening: {
                                          ...prev.opening,
                                          sandrikElementIds: exists
                                            ? prev.opening.sandrikElementIds.filter(
                                                (id) => id !== el.elementId
                                              )
                                            : [
                                                ...prev.opening.sandrikElementIds,
                                                el.elementId,
                                              ],
                                          sillElementIds: exists
                                            ? prev.opening.sillElementIds ?? []
                                            : (prev.opening.sillElementIds ?? []).filter(
                                                (id) => id !== el.elementId
                                              ),
                                        },
                                      };
                                    });
                                  }}
                                  className={`px-1.5 py-0.5 rounded border text-[10px] cursor-pointer ${
                                    isSandrik
                                      ? 'bg-orange-600 text-white border-orange-600 font-semibold'
                                      : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                                  }`}
                                >
                                  {idx + 1}. {elLabel}
                                </button>
                              );
                            })}
                          </div>
                        )}
                        {threeDState.opening.sandrikElementIds.length > 0 &&
                          sandrikAnchorShiftMm > 1e-2 && (
                            <p className="text-[10px] text-amber-700 dark:text-amber-300 leading-snug">
                              Смещение краёв к оси симметрии: −
                              {formatMmInUnit(
                                sandrikAnchorShiftMm,
                                threeDState.displayUnit,
                                activeProfile.partMm,
                                activeProfile.moduleParts
                              )}
                            </p>
                          )}
                      </>
                    );
                  })()}
                </div>

                {/* Sill / Подоконник (bottom horizontal cornice with 90-degree horizontal returns & side overhang) */}
                <div className="space-y-2 p-2.5 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50/70 dark:bg-neutral-950/70">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      aria-expanded={isSillPickerOpen}
                      onClick={() => {
                        setIsSillPickerOpen((wasOpen) => {
                          if (!wasOpen) {
                            const currentSill = threeDState.opening.sillElementIds ?? [];
                            setSillDraftIds(
                              currentSill.length > 0
                                ? [...currentSill]
                                : selectedElementId &&
                                    profileElementsInfo.some(
                                      (el) => el.elementId === selectedElementId
                                    )
                                  ? [selectedElementId]
                                  : []
                            );
                          }
                          return !wasOpen;
                        });
                      }}
                      className={`px-2 py-1 rounded font-semibold cursor-pointer ${
                        isSillPickerOpen ||
                        (threeDState.opening.sillElementIds ?? []).length > 0
                          ? 'bg-teal-600 hover:bg-teal-700 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-white dark:bg-neutral-100 dark:text-neutral-950 dark:hover:bg-neutral-200'
                      }`}
                    >
                      Подоконник
                    </button>
                    {(threeDState.opening.sillElementIds ?? []).length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            opening: { ...prev.opening, sillElementIds: [] },
                          }))
                        }
                        className="text-[10px] text-slate-500 hover:text-slate-900 dark:hover:text-neutral-200 cursor-pointer"
                      >
                        Сбросить подоконник
                      </button>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-500 dark:text-neutral-400 leading-snug">
                    Нижние элементы формируют подоконник с поворотом по краям на 90° к плоскости пути и выносом по сторонам.
                  </p>

                  {isSillPickerOpen && profileElementsInfo.length > 0 && (
                    <div className="p-2 rounded border border-teal-500/40 bg-teal-50/50 dark:bg-teal-950/25 space-y-2">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-semibold text-teal-800 dark:text-teal-200">
                          Выберите элементы ({sillDraftIds.length})
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const half = Math.floor(profileElementsInfo.length / 2);
                              setSillDraftIds(
                                profileElementsInfo
                                  .slice(half)
                                  .map((el) => el.elementId)
                              );
                            }}
                            className="text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                          >
                            Нижние
                          </button>
                          {sillDraftIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setSillDraftIds([])}
                              className="text-slate-500 hover:underline cursor-pointer"
                            >
                              Снять
                            </button>
                          )}
                        </div>
                      </div>
                      <div
                        role="group"
                        aria-label="Выбор элементов для Подоконника"
                        className="space-y-1 max-h-36 overflow-y-auto pr-0.5"
                      >
                        {profileElementsInfo.map((el, idx) => {
                          const checked = sillDraftIds.includes(el.elementId);
                          const elLabel =
                            (dataset[el.elementName]?.label &&
                            dataset[el.elementName].label !== el.elementName
                              ? dataset[el.elementName].label
                              : el.elementName) || el.elementName;
                          return (
                            <label
                              key={el.elementId}
                              className="flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-white/80 dark:bg-neutral-900/80 border border-slate-200 dark:border-neutral-800 text-[10px] cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                aria-label={`Выбрать для подоконника ${idx + 1}. ${elLabel}`}
                                onChange={(e) => {
                                  const isChecked = e.target.checked;
                                  setSillDraftIds((prev) =>
                                    isChecked
                                      ? prev.includes(el.elementId)
                                        ? prev
                                        : [...prev, el.elementId]
                                      : prev.filter((id) => id !== el.elementId)
                                  );
                                }}
                                className="accent-teal-600"
                              />
                              <span className="truncate">
                                {idx + 1}. {elLabel}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                      <div className="flex items-center justify-end gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setIsSillPickerOpen(false)}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-neutral-800 text-[10px] text-slate-600 dark:text-neutral-300 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
                        >
                          Отмена
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nextSillIds = [...sillDraftIds];
                            setThreeDState((prev) => ({
                              ...prev,
                              opening: {
                                ...prev.opening,
                                sillElementIds: nextSillIds,
                                sandrikElementIds: prev.opening.sandrikElementIds.filter(
                                  (id) => !nextSillIds.includes(id)
                                ),
                              },
                            }));
                            setIsSillPickerOpen(false);
                          }}
                          className="px-2 py-1 rounded bg-teal-600 hover:bg-teal-700 text-white text-[10px] font-semibold cursor-pointer"
                        >
                          Присвоить «Подоконник» ({sillDraftIds.length})
                        </button>
                      </div>
                    </div>
                  )}

                  {(() => {
                    const baseAnchorMm = activeProfile.anchorOffsetXMm ?? 0;
                    const srcW = activeProfile.bounds.widthMm;
                    const targetDepth =
                      threeDState.opening.profileDepthMm &&
                      threeDState.opening.profileDepthMm > 0.1
                        ? threeDState.opening.profileDepthMm
                        : srcW;
                    const sillAnchorShiftMm =
                      srcW > 1e-3 ? baseAnchorMm * (targetDepth / srcW) : baseAnchorMm;
                    const sillIds = threeDState.opening.sillElementIds ?? [];
                    const effOverhang = threeDState.opening.sillOverhangMm ?? 50;
                    const effSillOffsetY = threeDState.opening.sillOffsetYMm ?? 0;
                    return (
                      <>
                        {!isSillPickerOpen && profileElementsInfo.length > 0 && (
                          <div
                            role="group"
                            aria-label="Элементы со свойством Подоконник"
                            className="flex flex-wrap gap-1"
                          >
                            {profileElementsInfo.map((el, idx) => {
                              const isSill = sillIds.includes(el.elementId);
                              const elLabel =
                                (dataset[el.elementName]?.label &&
                                dataset[el.elementName].label !== el.elementName
                                  ? dataset[el.elementName].label
                                  : el.elementName) || el.elementName;
                              return (
                                <button
                                  key={el.elementId}
                                  type="button"
                                  aria-pressed={isSill}
                                  aria-label={`Подоконник для ${idx + 1}. ${elLabel}`}
                                  onClick={() => {
                                    setSelectedElementId(el.elementId);
                                    setThreeDState((prev) => {
                                      const curSill = prev.opening.sillElementIds ?? [];
                                      const exists = curSill.includes(el.elementId);
                                      return {
                                        ...prev,
                                        opening: {
                                          ...prev.opening,
                                          sillElementIds: exists
                                            ? curSill.filter((id) => id !== el.elementId)
                                            : [...curSill, el.elementId],
                                          sandrikElementIds: exists
                                            ? prev.opening.sandrikElementIds
                                            : prev.opening.sandrikElementIds.filter(
                                                (id) => id !== el.elementId
                                              ),
                                        },
                                      };
                                    });
                                  }}
                                  className={`px-1.5 py-0.5 rounded border text-[10px] cursor-pointer ${
                                    isSill
                                      ? 'bg-teal-600 text-white border-teal-600 font-semibold'
                                      : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                                  }`}
                                >
                                  {idx + 1}. {elLabel}
                                </button>
                              );
                            })}
                          </div>
                        )}
                        <div className="space-y-1 text-xs pt-1 border-t border-slate-200 dark:border-neutral-800">
                          <div className="flex items-center justify-between gap-2">
                            <span>Вынос по краям (мм)</span>
                            <input
                              type="number"
                              min={0}
                              max={500}
                              step={1}
                              aria-label="Вынос подоконника по краям (мм)"
                              value={effOverhang}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                if (!Number.isFinite(v)) return;
                                setThreeDState((prev) => ({
                                  ...prev,
                                  opening: {
                                    ...prev.opening,
                                    sillOverhangMm: Math.max(0, Math.min(500, v)),
                                  },
                                }));
                              }}
                              className="w-16 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 font-mono text-[11px] text-right"
                            />
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={Math.max(250, Math.round(effOverhang))}
                            step={1}
                            aria-label="Ползунок выноса подоконника по краям"
                            value={effOverhang}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              setThreeDState((prev) => ({
                                ...prev,
                                opening: {
                                  ...prev.opening,
                                  sillOverhangMm: Math.max(0, Math.min(500, v)),
                                },
                              }));
                            }}
                            className="w-full accent-teal-600"
                          />
                        </div>
                        <div className="space-y-1 text-xs pt-1 border-t border-slate-200 dark:border-neutral-800">
                          <div className="flex items-center justify-between gap-2">
                            <span>Смещение по вертикали (мм)</span>
                            <div className="flex items-center gap-1">
                              {effSillOffsetY !== 0 && (
                                <button
                                  type="button"
                                  aria-label="Сбросить смещение подоконника по вертикали"
                                  onClick={() =>
                                    setThreeDState((prev) => ({
                                      ...prev,
                                      opening: {
                                        ...prev.opening,
                                        sillOffsetYMm: 0,
                                      },
                                    }))
                                  }
                                  className="px-1 py-0.5 rounded border border-slate-200 dark:border-neutral-800 text-[10px] text-slate-500 hover:text-slate-900 dark:hover:text-neutral-200 cursor-pointer"
                                >
                                  0
                                </button>
                              )}
                              <input
                                type="number"
                                min={-500}
                                max={500}
                                step={1}
                                aria-label="Смещение подоконника по вертикали (мм)"
                                value={effSillOffsetY}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (!Number.isFinite(v)) return;
                                  setThreeDState((prev) => ({
                                    ...prev,
                                    opening: {
                                      ...prev.opening,
                                      sillOffsetYMm: Math.max(-500, Math.min(500, v)),
                                    },
                                  }));
                                }}
                                className="w-16 px-1.5 py-0.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 font-mono text-[11px] text-right"
                              />
                            </div>
                          </div>
                          <input
                            type="range"
                            min={Math.min(-250, Math.round(effSillOffsetY))}
                            max={Math.max(250, Math.round(effSillOffsetY))}
                            step={1}
                            aria-label="Ползунок смещения подоконника по вертикали"
                            value={effSillOffsetY}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              setThreeDState((prev) => ({
                                ...prev,
                                opening: {
                                  ...prev.opening,
                                  sillOffsetYMm: Math.max(-500, Math.min(500, v)),
                                },
                              }));
                            }}
                            className="w-full accent-teal-600"
                          />
                        </div>
                        {sillIds.length > 0 && sillAnchorShiftMm > 1e-2 && (
                          <p className="text-[10px] text-amber-700 dark:text-amber-300 leading-snug">
                            Смещение краёв к оси симметрии: −
                            {formatMmInUnit(
                              sillAnchorShiftMm,
                              threeDState.displayUnit,
                              activeProfile.partMm,
                              activeProfile.moduleParts
                            )}
                          </p>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            )}
            {tessResult && (
              <div className="pt-2">
                <GeometryDiagnosticsBadge
                  label="Диагностика 3D-сетки"
                  okText="Норма · герметично"
                  issues={meshDiagnostics.issues}
                />
              </div>
            )}
          </div>

          {/* Interactive Source Profile Elements List (for all non-hybrid modes) */}
          {threeDState.operator !== 'hybrid' && profileElementsInfo.length > 0 && (
            <div className="p-4 border-b border-slate-200 dark:border-neutral-800 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  <span>Элементы профиля ({profileElementsInfo.length})</span>
                </span>
                {selectedElementId && (
                  <button
                    type="button"
                    onClick={() => setSelectedElementId(null)}
                    className="text-[10px] font-normal text-slate-500 hover:text-slate-800 dark:hover:text-neutral-200 cursor-pointer"
                  >
                    Сбросить
                  </button>
                )}
              </div>
              <ul
                aria-label="Список элементов исходного профиля"
                className="space-y-1 max-h-40 overflow-y-auto pr-0.5"
              >
                {profileElementsInfo.map((el, idx) => {
                  const isSelected = selectedElementId === el.elementId;
                  const label =
                    (dataset[el.elementName]?.label &&
                    dataset[el.elementName].label !== el.elementName
                      ? dataset[el.elementName].label
                      : el.elementName) || el.elementName;
                  const placement: PedimentElementPlacement =
                    threeDState.pediment.elementPlacements[el.elementId] ?? 'both';
                  const placementTag =
                    placement === 'top'
                      ? 'Верх'
                      : placement === 'bottom'
                        ? 'Низ'
                        : 'В/Н';
                  const isSandrik =
                    threeDState.operator === 'opening' &&
                    threeDState.opening.sandrikElementIds.includes(el.elementId);
                  const isSill =
                    threeDState.operator === 'opening' &&
                    !isSandrik &&
                    (threeDState.opening.sillElementIds ?? []).includes(el.elementId);
                  return (
                    <li key={el.elementId}>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedElementId((prev) =>
                            prev === el.elementId ? null : el.elementId
                          )
                        }
                        className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded border text-[11px] text-left cursor-pointer ${
                          isSelected
                            ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/30 font-medium'
                            : 'border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800'
                        }`}
                      >
                        <span className="truncate">
                          {idx + 1}. {label}
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          {threeDState.operator === 'pediment' && (
                            <span
                              className={`text-[10px] font-mono ${
                                placement === 'top'
                                  ? 'text-amber-700 dark:text-amber-300 font-semibold'
                                  : placement === 'bottom'
                                    ? 'text-sky-700 dark:text-sky-300 font-semibold'
                                    : 'text-slate-400 dark:text-neutral-500'
                              }`}
                            >
                              {placementTag}
                            </span>
                          )}
                          {isSandrik && (
                            <span className="text-[10px] font-semibold text-orange-600 dark:text-orange-400">
                              Сандрик
                            </span>
                          )}
                          {isSill && (
                            <span className="text-[10px] font-semibold text-teal-600 dark:text-teal-400">
                              Подоконник
                            </span>
                          )}
                          <span className="text-[10px] font-mono text-slate-500 dark:text-neutral-400">
                            {formatMmInUnit(
                              el.heightMm,
                              threeDState.displayUnit,
                              activeProfile.partMm,
                              activeProfile.moduleParts
                            )}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>

              {threeDState.operator === 'pediment' && (
                <div className="pt-2 border-t border-slate-200 dark:border-neutral-800 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-slate-700 dark:text-neutral-200">
                      Во фронтоне:
                    </span>
                    {Object.values(threeDState.pediment.elementPlacements).some(
                      (v) => v !== 'both'
                    ) && (
                      <button
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            pediment: {
                              ...prev.pediment,
                              elementPlacements: {},
                            },
                          }))
                        }
                        className="text-[10px] text-slate-500 hover:text-slate-800 dark:hover:text-neutral-200 cursor-pointer"
                      >
                        Всё Верх/низ
                      </button>
                    )}
                  </div>

                  {activeSelectedElementInfo ? (
                    (() => {
                      const selPlacement: PedimentElementPlacement =
                        threeDState.pediment.elementPlacements[
                          activeSelectedElementInfo.elementId
                        ] ?? 'both';
                      const selLabel =
                        (dataset[activeSelectedElementInfo.elementName]?.label &&
                        dataset[activeSelectedElementInfo.elementName].label !==
                          activeSelectedElementInfo.elementName
                          ? dataset[activeSelectedElementInfo.elementName].label
                          : activeSelectedElementInfo.elementName) ||
                        activeSelectedElementInfo.elementName;
                      return (
                        <div className="space-y-1">
                          <div className="text-[10px] text-slate-600 dark:text-neutral-400 truncate">
                            Элемент: <span className="font-medium text-slate-800 dark:text-neutral-200">{selLabel}</span>
                          </div>
                          <div
                            role="group"
                            aria-label="Размещение выбранного элемента во фронтоне"
                            className="grid grid-cols-3 gap-1"
                          >
                            {(
                              [
                                [
                                  'both',
                                  'Верх/низ',
                                  'Горизонтален и под углом наклона ската',
                                ],
                                [
                                  'top',
                                  'Верх',
                                  'Только под углом наклона ската',
                                ],
                                [
                                  'bottom',
                                  'Низ',
                                  'Только горизонтален',
                                ],
                              ] as const
                            ).map(([val, lbl, hint]) => (
                              <button
                                key={val}
                                type="button"
                                aria-pressed={selPlacement === val}
                                title={hint}
                                onClick={() =>
                                  setThreeDState((prev) => {
                                    const nextMap = {
                                      ...prev.pediment.elementPlacements,
                                    };
                                    if (val === 'both') {
                                      delete nextMap[activeSelectedElementInfo.elementId];
                                    } else {
                                      nextMap[activeSelectedElementInfo.elementId] = val;
                                    }
                                    return {
                                      ...prev,
                                      pediment: {
                                        ...prev.pediment,
                                        elementPlacements: nextMap,
                                      },
                                    };
                                  })
                                }
                                className={`py-1 px-1.5 rounded border text-[11px] cursor-pointer ${
                                  selPlacement === val
                                    ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                                    : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                                }`}
                              >
                                {lbl}
                              </button>
                            ))}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-neutral-400">
                            {selPlacement === 'both'
                              ? 'Горизонтально и под углом наклона ската'
                              : selPlacement === 'top'
                                ? 'Только под углом наклона ската'
                                : 'Только горизонтально'}
                          </div>
                        </div>
                      );
                    })()
                  ) : (
                    <p className="text-[10px] text-slate-500 dark:text-neutral-400 leading-snug">
                      Выберите элемент в списке выше, чтобы задать свойство для фронтона: Верх/низ, Верх или Низ.
                    </p>
                  )}
                </div>
              )}

              {threeDState.operator === 'opening' && (
                <div className="pt-2 border-t border-slate-200 dark:border-neutral-800 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-slate-700 dark:text-neutral-200">
                      В проёме:
                    </span>
                    {(threeDState.opening.sandrikElementIds.length > 0 ||
                      (threeDState.opening.sillElementIds ?? []).length > 0) && (
                      <button
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            opening: {
                              ...prev.opening,
                              sandrikElementIds: [],
                              sillElementIds: [],
                            },
                          }))
                        }
                        className="text-[10px] text-slate-500 hover:text-slate-800 dark:hover:text-neutral-200 cursor-pointer"
                      >
                        Всё Обычный
                      </button>
                    )}
                  </div>

                  {activeSelectedElementInfo ? (
                    (() => {
                      const selIsSandrik =
                        threeDState.opening.sandrikElementIds.includes(
                          activeSelectedElementInfo.elementId
                        );
                      const selIsSill =
                        !selIsSandrik &&
                        (threeDState.opening.sillElementIds ?? []).includes(
                          activeSelectedElementInfo.elementId
                        );
                      const selLabel =
                        (dataset[activeSelectedElementInfo.elementName]?.label &&
                        dataset[activeSelectedElementInfo.elementName].label !==
                          activeSelectedElementInfo.elementName
                          ? dataset[activeSelectedElementInfo.elementName].label
                          : activeSelectedElementInfo.elementName) ||
                        activeSelectedElementInfo.elementName;
                      return (
                        <div className="space-y-1">
                          <div className="text-[10px] text-slate-600 dark:text-neutral-400 truncate">
                            Элемент:{' '}
                            <span className="font-medium text-slate-800 dark:text-neutral-200">
                              {selLabel}
                            </span>
                          </div>
                          <div
                            role="group"
                            aria-label="Свойство выбранного элемента в проёме"
                            className="grid grid-cols-3 gap-1"
                          >
                            <button
                              type="button"
                              aria-pressed={!selIsSandrik && !selIsSill}
                              onClick={() =>
                                setThreeDState((prev) => ({
                                  ...prev,
                                  opening: {
                                    ...prev.opening,
                                    sandrikElementIds:
                                      prev.opening.sandrikElementIds.filter(
                                        (id) =>
                                          id !==
                                          activeSelectedElementInfo.elementId
                                      ),
                                    sillElementIds: (
                                      prev.opening.sillElementIds ?? []
                                    ).filter(
                                      (id) =>
                                        id !==
                                        activeSelectedElementInfo.elementId
                                    ),
                                  },
                                }))
                              }
                              className={`py-1 px-1 rounded border text-[10px] cursor-pointer ${
                                !selIsSandrik && !selIsSill
                                  ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                                  : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                              }`}
                            >
                              Обычный
                            </button>
                            <button
                              type="button"
                              aria-pressed={selIsSandrik}
                              onClick={() =>
                                setThreeDState((prev) => ({
                                  ...prev,
                                  opening: {
                                    ...prev.opening,
                                    sandrikElementIds:
                                      prev.opening.sandrikElementIds.includes(
                                        activeSelectedElementInfo.elementId
                                      )
                                        ? prev.opening.sandrikElementIds
                                        : [
                                            ...prev.opening.sandrikElementIds,
                                            activeSelectedElementInfo.elementId,
                                          ],
                                    sillElementIds: (
                                      prev.opening.sillElementIds ?? []
                                    ).filter(
                                      (id) =>
                                        id !==
                                        activeSelectedElementInfo.elementId
                                    ),
                                  },
                                }))
                              }
                              className={`py-1 px-1 rounded border text-[10px] cursor-pointer ${
                                selIsSandrik
                                  ? 'bg-orange-600 text-white border-orange-600 font-semibold'
                                  : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                              }`}
                            >
                              Сандрик
                            </button>
                            <button
                              type="button"
                              aria-pressed={selIsSill}
                              onClick={() =>
                                setThreeDState((prev) => ({
                                  ...prev,
                                  opening: {
                                    ...prev.opening,
                                    sillElementIds: (
                                      prev.opening.sillElementIds ?? []
                                    ).includes(
                                      activeSelectedElementInfo.elementId
                                    )
                                      ? (prev.opening.sillElementIds ?? [])
                                      : [
                                          ...(prev.opening.sillElementIds ?? []),
                                          activeSelectedElementInfo.elementId,
                                        ],
                                    sandrikElementIds:
                                      prev.opening.sandrikElementIds.filter(
                                        (id) =>
                                          id !==
                                          activeSelectedElementInfo.elementId
                                      ),
                                  },
                                }))
                              }
                              className={`py-1 px-1 rounded border text-[10px] cursor-pointer ${
                                selIsSill
                                  ? 'bg-teal-600 text-white border-teal-600 font-semibold'
                                  : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                              }`}
                            >
                              Подоконник
                            </button>
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-neutral-400">
                            {selIsSandrik
                              ? 'Только по горизонтальному верху с поворотом 90° к плоскости пути'
                              : selIsSill
                                ? 'Только по нижнему краю с поворотом 90° к плоскости пути и выносом'
                                : 'По всему контуру пути проёма'}
                          </div>
                        </div>
                      );
                    })()
                  ) : (
                    <p className="text-[10px] text-slate-500 dark:text-neutral-400 leading-snug">
                      Выберите элемент в списке выше или на 3D-модели, чтобы задать свойство «Сандрик».
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Warnings from tessellation */}
          {tessResult && tessResult.meta.warnings.length > 0 && (
            <div className="p-4 text-[11px] space-y-1 text-amber-800 dark:text-amber-300">
              {tessResult.meta.warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}
        </aside>

        {/* Left Resize Handle */}
        <div
          role="separator"
          aria-orientation="vertical"
          onMouseDown={() => setResizingSide('left')}
          className="hidden lg:block w-1 shrink-0 cursor-col-resize bg-slate-200 dark:bg-neutral-800 hover:bg-amber-500 transition-colors"
        />

        {/* CENTER VIEWPORT */}
        <main
          ref={viewportContainerRef}
          className="relative flex-1 min-h-[420px] lg:min-h-0 overflow-hidden bg-slate-100 dark:bg-[#0f1115]"
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerLeave={() => {
              if (hoveredPedimentEdge !== null) setHoveredPedimentEdge(null);
            }}
            onClick={handleCanvasClick}
            onDoubleClick={handleCanvasDoubleClick}
            className={`w-full h-full block outline-none ${
              isAnyPedimentEdgePickActive ? 'cursor-crosshair' : ''
            } ${
              threeDState.lightingMode === 'pathtraced' &&
              pathTraceArmed &&
              webGpuSupported &&
              !threeDState.mobileMode
                ? 'hidden'
                : 'block'
            }`}
          />

          <canvas
            ref={pathTraceCanvasRef}
            className={`w-full h-full block outline-none ${
              threeDState.lightingMode === 'pathtraced' &&
              pathTraceArmed &&
              webGpuSupported &&
              !threeDState.mobileMode
                ? 'block'
                : 'hidden'
            }`}
          />

          {/* Loading Skeleton before first mesh */}
          {!tessResult && !tessError && !webglUnavailable && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-100 dark:bg-[#0f1115] pointer-events-none">
              <div className="w-40 h-40 rounded-lg border border-slate-300 dark:border-neutral-800 bg-slate-200 dark:bg-neutral-900 flex items-center justify-center">
                <Loader2 className="w-6 h-6 text-amber-600 animate-spin" />
              </div>
              <span className="text-xs text-slate-600 dark:text-neutral-400">
                Построение 3D-геометрии…
              </span>
            </div>
          )}

          {/* Graceful Fallback when WebGL unavailable (e.g. test/headless) */}
          {webglUnavailable && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center bg-slate-100 dark:bg-[#0f1115]">
              <Box className="w-8 h-8 text-amber-600" />
              <p className="text-sm font-medium">
                WebGL2-вьюпорт недоступен в текущей среде
              </p>
              {tessResult && (
                <p className="text-xs font-mono text-slate-600 dark:text-neutral-400">
                  Геометрия рассчитана: {tessResult.meta.triangleCount.toLocaleString('ru-RU')} треуг., LOD {tessResult.meta.lodLevel}
                </p>
              )}
            </div>
          )}

          {/* Context Lost Banner */}
          {contextLost && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded bg-red-600 text-white text-xs font-medium">
              Контекст WebGL временно потерян — восстановление…
            </div>
          )}

          {/* Top-Left HUD Telemetry & Selected Element (Solid bg, zero backdrop-blur) */}
          <div className="absolute top-3 left-3 flex flex-col gap-1.5 pointer-events-none">
            <div className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-[11px] font-mono text-slate-700 dark:text-neutral-200 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{fps} FPS</span>
              <span>
                {(tessResult?.meta.triangleCount ?? 0).toLocaleString('ru-RU')} треуг.
              </span>
              <span>
                LOD: {tessResult?.meta.lodLevel ?? effectiveLod}
                {tessResult?.meta.hasApproxSplines ? ' (approx)' : ''}
              </span>
              <span>
                GPU: {gpuMemoryInfo.geometries}G/{gpuMemoryInfo.textures}T
              </span>
              <span>{tessDurationMs.toFixed(1)} мс</span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(tessResult?.meta.lodDowngraded || autoLodTriggered) && (
                <span className="px-2 py-0.5 rounded border border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[11px] font-medium">
                  LOD понижен
                </span>
              )}
              {tessResult && (
                <GeometryDiagnosticsBadge
                  compact
                  label="Диагностика 3D-сетки"
                  issues={meshDiagnostics.issues}
                />
              )}
              {selectedElementId && (
                <span className="px-2 py-0.5 rounded border border-amber-500 bg-white dark:bg-neutral-900 text-amber-700 dark:text-amber-300 text-[11px] font-medium">
                  Элемент:{' '}
                  {activeSelectedElementInfo
                    ? (dataset[activeSelectedElementInfo.elementName]?.label &&
                      dataset[activeSelectedElementInfo.elementName].label !==
                        activeSelectedElementInfo.elementName
                        ? dataset[activeSelectedElementInfo.elementName].label
                        : activeSelectedElementInfo.elementName)
                    : selectedSpecialName || selectedElementId}
                </span>
              )}
              {threeDState.lightingMode === 'pathtraced' &&
                webGpuSupported &&
                !threeDState.mobileMode &&
                (pathTraceArmed ? (
                  pathTraceStatus && (
                    <span className="px-2 py-0.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[11px] font-mono">
                      PT: {pathTraceStatus} • {pathTraceSamples} семпл.
                      {pathTracePaused ? ' (пауза)' : ''}
                    </span>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setPathTraceSamples(0);
                      setPathTracePaused(false);
                      setPathTraceArmed(true);
                    }}
                    className="pointer-events-auto px-2 py-0.5 rounded border border-amber-500 bg-amber-50 dark:bg-amber-950/90 text-amber-800 dark:text-amber-300 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-amber-100 dark:hover:bg-amber-900"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>Запустить WebGPU Path Tracer</span>
                  </button>
                ))}
            </div>
          </div>

          {/* Bottom-Left Selected Element Architectural Info Card */}
          {activeSelectedElementInfo && (
            <div
              role="region"
              aria-label="Информация о выбранном элементе профиля"
              className="absolute bottom-3 left-3 z-10 w-72 sm:w-80 rounded border border-amber-500/80 dark:border-amber-600/70 bg-white dark:bg-neutral-900 p-3 text-xs space-y-2 shadow-lg pointer-events-auto"
            >
              {activeSelectedElementTerm &&
                termTooltipElementId === activeSelectedElementInfo.elementId && (
                  <div
                    role="tooltip"
                    className="absolute bottom-full left-0 mb-2 w-full pointer-events-none bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 rounded-md shadow-lg p-2.5 space-y-1 text-left z-20"
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-neutral-100">
                      {activeSelectedElementTerm.locales.ru.name}
                    </div>
                    <p className="text-[11px] leading-relaxed text-slate-600 dark:text-neutral-300">
                      {activeSelectedElementTerm.locales.ru.description}
                    </p>
                    <div className="text-[10px] font-medium text-amber-700 dark:text-amber-400 pt-0.5">
                      Нажмите, чтобы открыть в словаре →
                    </div>
                  </div>
                )}

              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-neutral-50">
                    <Info className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span className="truncate">
                      {dataset[activeSelectedElementInfo.elementName]?.label &&
                      dataset[activeSelectedElementInfo.elementName].label !==
                        activeSelectedElementInfo.elementName
                        ? dataset[activeSelectedElementInfo.elementName].label
                        : activeSelectedElementInfo.elementName}
                    </span>
                    {activeSelectedElementTerm && (
                      <Link
                        href={`/terms?term=${encodeURIComponent(activeSelectedElementTerm.id)}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setTermTooltipElementId(null);
                        }}
                        onMouseEnter={() =>
                          setTermTooltipElementId(activeSelectedElementInfo.elementId)
                        }
                        onMouseLeave={() => setTermTooltipElementId(null)}
                        onFocus={() =>
                          setTermTooltipElementId(activeSelectedElementInfo.elementId)
                        }
                        onBlur={() => setTermTooltipElementId(null)}
                        aria-label={`${activeSelectedElementTerm.locales.ru.name}: ${activeSelectedElementTerm.locales.ru.description}`}
                        title={`${activeSelectedElementTerm.locales.ru.name} — открыть в словаре`}
                        className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border border-slate-300 dark:border-neutral-600 text-[9px] font-serif italic font-bold leading-none text-slate-500 dark:text-neutral-400 hover:border-amber-500 dark:hover:border-amber-400 hover:text-amber-700 dark:hover:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/60 transition-colors shrink-0"
                      >
                        i
                      </Link>
                    )}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 dark:text-neutral-400 truncate mt-0.5">
                    {activeSelectedElementInfo.elementName} •{' '}
                    {activeSelectedElementInfo.segmentKinds
                      .map(formatSegmentKindRu)
                      .join(', ')}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Снять выделение элемента"
                  onClick={() => {
                    setTermTooltipElementId(null);
                    setSelectedElementId(null);
                  }}
                  className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-neutral-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono border-t border-slate-200 dark:border-neutral-800 pt-2">
                <div className="text-slate-500 dark:text-neutral-400">Выступ ΔX:</div>
                <div className="text-right text-slate-900 dark:text-neutral-100">
                  {formatMmInUnit(
                    activeSelectedElementInfo.widthMm,
                    threeDState.displayUnit,
                    activeProfile.partMm,
                    activeProfile.moduleParts
                  )}
                </div>
                <div className="text-slate-500 dark:text-neutral-400">Высота ΔY:</div>
                <div className="text-right text-slate-900 dark:text-neutral-100">
                  {formatMmInUnit(
                    activeSelectedElementInfo.heightMm,
                    threeDState.displayUnit,
                    activeProfile.partMm,
                    activeProfile.moduleParts
                  )}
                </div>
                <div className="text-slate-500 dark:text-neutral-400">Начало (X, Y):</div>
                <div className="text-right text-slate-900 dark:text-neutral-100">
                  {formatMmInUnit(
                    activeSelectedElementInfo.start.x,
                    threeDState.displayUnit,
                    activeProfile.partMm,
                    activeProfile.moduleParts
                  )}
                  ,{' '}
                  {formatMmInUnit(
                    activeSelectedElementInfo.start.y,
                    threeDState.displayUnit,
                    activeProfile.partMm,
                    activeProfile.moduleParts
                  )}
                </div>
                <div className="text-slate-500 dark:text-neutral-400">Конец (X, Y):</div>
                <div className="text-right text-slate-900 dark:text-neutral-100">
                  {formatMmInUnit(
                    activeSelectedElementInfo.end.x,
                    threeDState.displayUnit,
                    activeProfile.partMm,
                    activeProfile.moduleParts
                  )}
                  ,{' '}
                  {formatMmInUnit(
                    activeSelectedElementInfo.end.y,
                    threeDState.displayUnit,
                    activeProfile.partMm,
                    activeProfile.moduleParts
                  )}
                </div>
                {activeSelectedElementInfo.radiiMm.length > 0 && (
                  <>
                    <div className="text-slate-500 dark:text-neutral-400">Радиус R:</div>
                    <div className="text-right text-slate-900 dark:text-neutral-100">
                      {activeSelectedElementInfo.radiiMm
                        .map((r) =>
                          formatMmInUnit(
                            r,
                            threeDState.displayUnit,
                            activeProfile.partMm,
                            activeProfile.moduleParts
                          )
                        )
                        .join(' / ')}
                    </div>
                  </>
                )}
              </div>

              {activeSelectedElementSource && (
                <div
                  aria-label="Источник выбранного элемента"
                  className="pt-2 border-t border-slate-200 dark:border-neutral-800 space-y-1.5 text-[11px]"
                >
                  <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400">
                    <BookOpen className="w-3.5 h-3.5 shrink-0" />
                    <span>Источник</span>
                  </div>

                  {activeSelectedElementSource.printed && (
                    <div className="space-y-0.5 text-slate-700 dark:text-neutral-300 leading-snug">
                      {activeSelectedElementSource.printed.title && (
                        <div className="font-medium text-slate-900 dark:text-neutral-100">
                          {activeSelectedElementSource.printed.title}
                        </div>
                      )}
                      {activeSelectedElementSource.printed.subtitle && (
                        <div className="text-slate-600 dark:text-neutral-400">
                          {activeSelectedElementSource.printed.subtitle}
                        </div>
                      )}
                      {(activeSelectedElementSource.printed.responsibility ||
                        activeSelectedElementSource.printed.edition ||
                        activeSelectedElementSource.printed.publication) && (
                        <div className="text-slate-600 dark:text-neutral-400">
                          {[
                            activeSelectedElementSource.printed.responsibility,
                            activeSelectedElementSource.printed.edition,
                            activeSelectedElementSource.printed.publication,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                      {(activeSelectedElementSource.printed.pages ||
                        activeSelectedElementSource.printed.extent) && (
                        <div className="font-mono text-[10px] text-slate-500 dark:text-neutral-400">
                          {[
                            activeSelectedElementSource.printed.pages
                              ? `Стр./табл.: ${activeSelectedElementSource.printed.pages}`
                              : null,
                            activeSelectedElementSource.printed.extent
                              ? `Объём: ${activeSelectedElementSource.printed.extent}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </div>
                  )}

                  {activeSelectedElementSource.urls &&
                    activeSelectedElementSource.urls.length > 0 && (
                      <ul className="space-y-1">
                        {activeSelectedElementSource.urls.map((entry, idx) => {
                          const trimmedUrl = entry.url.trim();
                          const safeUrl = /^https?:\/\//i.test(trimmedUrl)
                            ? trimmedUrl
                            : null;
                          return (
                            <li key={`${trimmedUrl}-${idx}`} className="min-w-0">
                              {safeUrl ? (
                                <a
                                  href={safeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-start gap-1 text-amber-700 dark:text-amber-300 hover:underline break-all"
                                >
                                  <ExternalLink className="w-3 h-3 shrink-0 mt-0.5" />
                                  <span>{entry.description || safeUrl}</span>
                                </a>
                              ) : (
                                <span className="text-slate-600 dark:text-neutral-400 break-words">
                                  {entry.description || trimmedUrl}
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                </div>
              )}

              {threeDState.operator === 'hybrid' && (
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200 dark:border-neutral-800 text-[11px]">
                  <span className="text-slate-600 dark:text-neutral-400">
                    3D-режим части:
                  </span>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        ['revolve', 'Вращение'],
                        ['sweep', 'По пути'],
                        ['square', 'Квадрат'],
                      ] as const
                    ).map(([m, lbl]) => {
                      const currentMode =
                        threeDState.hybrid.elementModes[
                          activeSelectedElementInfo.elementId
                        ] ?? threeDState.hybrid.defaultMode;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() =>
                            setThreeDState((prev) => ({
                              ...prev,
                              hybrid: {
                                ...prev.hybrid,
                                elementModes: {
                                  ...prev.hybrid.elementModes,
                                  [activeSelectedElementInfo.elementId]: m,
                                },
                              },
                            }))
                          }
                          className={`px-2 py-0.5 rounded cursor-pointer ${
                            currentMode === m
                              ? m === 'revolve'
                                ? 'bg-sky-600 text-white font-semibold'
                                : m === 'sweep'
                                  ? 'bg-emerald-600 text-white font-semibold'
                                  : 'bg-violet-600 text-white font-semibold'
                              : 'bg-slate-100 dark:bg-neutral-800 text-slate-600 dark:text-neutral-400'
                          }`}
                        >
                          {lbl}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {threeDState.operator === 'opening' && (() => {
                const isSandrik =
                  threeDState.opening.sandrikElementIds.includes(
                    activeSelectedElementInfo.elementId
                  );
                const isSill =
                  !isSandrik &&
                  (threeDState.opening.sillElementIds ?? []).includes(
                    activeSelectedElementInfo.elementId
                  );
                return (
                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200 dark:border-neutral-800 text-[11px]">
                    <span className="text-slate-600 dark:text-neutral-400">
                      В проёме:{' '}
                      <strong
                        className={
                          isSandrik
                            ? 'text-orange-600 dark:text-orange-400'
                            : isSill
                              ? 'text-teal-600 dark:text-teal-400'
                              : 'text-slate-800 dark:text-neutral-200'
                        }
                      >
                        {isSandrik ? 'Сандрик' : isSill ? 'Подоконник' : 'Обычный'}
                      </strong>
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            opening: {
                              ...prev.opening,
                              sandrikElementIds: isSandrik
                                ? prev.opening.sandrikElementIds.filter(
                                    (id) =>
                                      id !== activeSelectedElementInfo.elementId
                                  )
                                : [
                                    ...prev.opening.sandrikElementIds,
                                    activeSelectedElementInfo.elementId,
                                  ],
                              sillElementIds: isSandrik
                                ? prev.opening.sillElementIds ?? []
                                : (prev.opening.sillElementIds ?? []).filter(
                                    (id) =>
                                      id !== activeSelectedElementInfo.elementId
                                  ),
                            },
                          }))
                        }
                        className={`px-2 py-0.5 rounded cursor-pointer font-semibold ${
                          isSandrik
                            ? 'bg-slate-200 dark:bg-neutral-800 text-slate-800 dark:text-neutral-100'
                            : 'bg-orange-600 text-white'
                        }`}
                      >
                        {isSandrik ? 'Убрать сандрик' : 'Сделать сандриком'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            opening: {
                              ...prev.opening,
                              sillElementIds: isSill
                                ? (prev.opening.sillElementIds ?? []).filter(
                                    (id) =>
                                      id !== activeSelectedElementInfo.elementId
                                  )
                                : [
                                    ...(prev.opening.sillElementIds ?? []),
                                    activeSelectedElementInfo.elementId,
                                  ],
                              sandrikElementIds: isSill
                                ? prev.opening.sandrikElementIds
                                : prev.opening.sandrikElementIds.filter(
                                    (id) =>
                                      id !== activeSelectedElementInfo.elementId
                                  ),
                            },
                          }))
                        }
                        className={`px-2 py-0.5 rounded cursor-pointer font-semibold ${
                          isSill
                            ? 'bg-slate-200 dark:bg-neutral-800 text-slate-800 dark:text-neutral-100'
                            : 'bg-teal-600 text-white'
                        }`}
                      >
                        {isSill ? 'Убрать подоконник' : 'Подоконник'}
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* Top-Right View Presets & Camera Slots 1-4 */}
          <div className="absolute top-3 right-3 flex flex-wrap items-center justify-end gap-1.5">
            <div
              role="group"
              aria-label="Режим проекции"
              className="flex items-center gap-0.5 p-1 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs"
            >
              <button
                type="button"
                aria-pressed={projectionMode === 'orthographic'}
                title="Ортографическая проекция (Изометрия)"
                onClick={() => handleSetProjectionMode('orthographic')}
                className={`px-2 py-1 rounded cursor-pointer transition-colors ${
                  projectionMode === 'orthographic'
                    ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 font-semibold'
                    : 'hover:bg-slate-100 dark:hover:bg-neutral-800'
                }`}
              >
                Изометрия
              </button>
              <span className="text-slate-300 dark:text-neutral-700 select-none">
                /
              </span>
              <button
                type="button"
                aria-pressed={projectionMode === 'perspective'}
                title="Перспективная проекция"
                onClick={() => handleSetProjectionMode('perspective')}
                className={`px-2 py-1 rounded cursor-pointer transition-colors ${
                  projectionMode === 'perspective'
                    ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 font-semibold'
                    : 'hover:bg-slate-100 dark:hover:bg-neutral-800'
                }`}
              >
                Перспектива
              </button>
            </div>

            <div className="flex items-center gap-0.5 p-1 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs">
              {(
                [
                  ['front', 'Фронт'],
                  ['top', 'Сверху'],
                  ['right', 'Справа'],
                ] as const
              ).map(([preset, label]) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applyViewPreset(preset)}
                  className="px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                title="Сброс вида"
                onClick={() => applyViewPreset('reset')}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-0.5 p-1 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs">
              <Camera className="w-3.5 h-3.5 mx-1 text-slate-400" />
              {[0, 1, 2, 3].map((idx) => {
                const filled = Boolean(threeDState.cameraSlots[idx]);
                const active = threeDState.activeCameraSlot === idx;
                return (
                  <div key={idx} className="inline-flex items-center">
                    <button
                      type="button"
                      title={
                        filled
                          ? `Перейти к слоту ${idx + 1} (Shift+клик — перезаписать)`
                          : `Сохранить камеру в слот ${idx + 1}`
                      }
                      onClick={(e) => handleCameraSlotAction(idx, e.shiftKey)}
                      className={`px-1.5 py-0.5 rounded font-mono text-[11px] cursor-pointer ${
                        active
                          ? 'bg-amber-600 text-white'
                          : filled
                            ? 'bg-slate-100 dark:bg-neutral-800 text-slate-900 dark:text-neutral-100'
                            : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-neutral-800'
                      }`}
                    >
                      {idx + 1}
                    </button>
                    {filled && (
                      <button
                        type="button"
                        aria-label={`Перезаписать слот камеры ${idx + 1}`}
                        title={`Обновить слот ${idx + 1}`}
                        onClick={() => handleCameraSlotAction(idx, true)}
                        className="p-0.5 text-slate-400 hover:text-amber-500 cursor-pointer"
                      >
                        <Save className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Bottom-Right Viewport Helpers */}
          <div className="absolute bottom-3 right-3 flex items-center gap-1 p-1 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs">
            <button
              type="button"
              aria-pressed={threeDState.showOutline}
              onClick={() =>
                setThreeDState((prev) => ({
                  ...prev,
                  showOutline: !prev.showOutline,
                }))
              }
              title="Показать/скрыть обводку граней элементов (без линий аппроксимации кривых)"
              className={`px-2 py-1 rounded inline-flex items-center gap-1 cursor-pointer ${
                threeDState.showOutline
                  ? 'bg-amber-600 text-white'
                  : 'hover:bg-slate-100 dark:hover:bg-neutral-800'
              }`}
            >
              <Hexagon className="w-3.5 h-3.5" />
              <span>Обводка</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setThreeDState((prev) => ({
                  ...prev,
                  showSourceProfile: !prev.showSourceProfile,
                }))
              }
              title="Показать/скрыть исходный 2D-профиль на 3D-модели"
              className={`px-2 py-1 rounded inline-flex items-center gap-1 cursor-pointer ${
                threeDState.showSourceProfile
                  ? 'bg-sky-600 text-white'
                  : 'hover:bg-slate-100 dark:hover:bg-neutral-800'
              }`}
            >
              {threeDState.showSourceProfile ? (
                <Eye className="w-3.5 h-3.5" />
              ) : (
                <EyeOff className="w-3.5 h-3.5" />
              )}
              <span>Профиль</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setThreeDState((prev) => ({ ...prev, showAxes: !prev.showAxes }))
              }
              title="Показать/скрыть оси координат"
              className={`px-2 py-1 rounded inline-flex items-center gap-1 cursor-pointer ${
                threeDState.showAxes
                  ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  : 'hover:bg-slate-100 dark:hover:bg-neutral-800'
              }`}
            >
              <Axis3d className="w-3.5 h-3.5" />
              <span>Оси</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setThreeDState((prev) => ({ ...prev, showGrid: !prev.showGrid }))
              }
              title="Показать/скрыть модульную сетку"
              className={`px-2 py-1 rounded inline-flex items-center gap-1 cursor-pointer ${
                threeDState.showGrid
                  ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  : 'hover:bg-slate-100 dark:hover:bg-neutral-800'
              }`}
            >
              <Grid3x3 className="w-3.5 h-3.5" />
              <span>Сетка</span>
            </button>
            <button
              type="button"
              onClick={() => applyViewPreset('iso')}
              title="Вписать модель в экран"
              className="px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 inline-flex items-center gap-1 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Вписать</span>
            </button>
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              title="Полноэкранный режим (F)"
              aria-label="Полноэкранный режим"
              className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
            >
              {isFullscreen ? (
                <Shrink className="w-3.5 h-3.5" />
              ) : (
                <Expand className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </main>

        {/* Right Resize Handle */}
        <div
          role="separator"
          aria-orientation="vertical"
          onMouseDown={() => setResizingSide('right')}
          className="hidden lg:block w-1 shrink-0 cursor-col-resize bg-slate-200 dark:bg-neutral-800 hover:bg-amber-500 transition-colors"
        />

        {/* RIGHT COLUMN: Lighting, Performance & Export */}
        <aside
          className="w-full lg:w-[var(--right-3d-w)] shrink-0 bg-white dark:bg-neutral-900 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-neutral-800 flex flex-col min-h-0 overflow-y-auto"
          aria-label="Панель освещения и экспорта"
        >
          <style>{`@media (min-width: 1024px) { aside[aria-label="Панель освещения и экспорта"] { width: ${rightPanelW}px; } }`}</style>

          {/* Lighting Modes */}
          <div className="p-4 border-b border-slate-200 dark:border-neutral-800 space-y-3">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <SunMedium className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Освещение и рендер</span>
            </h2>

            <div className="grid grid-cols-1 gap-1.5">
              {(
                [
                  ['draft', 'Черновой (Draft)', 'Быстрый предпросмотр без тяжёлых эффектов'],
                  [
                    'analysis',
                    'Архитектурный анализ',
                    'Мягкие тени, контактные тени и AO-рельеф',
                  ],
                  [
                    'realistic',
                    'Реалистичный (PBR)',
                    'RoomEnvironment IBL + ACES Filmic',
                  ],
                ] as Array<[LightingMode, string, string]>
              ).map(([mode, title, desc]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setPathTraceArmed(false);
                    setPathTraceSamples(0);
                    setPathTraceStatus(null);
                    setThreeDState((prev) => ({ ...prev, lightingMode: mode }));
                  }}
                  className={`p-2 text-left rounded border cursor-pointer transition-colors ${
                    threeDState.lightingMode === mode
                      ? 'border-amber-600 bg-amber-50/70 dark:bg-amber-950/30'
                      : 'border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800'
                  }`}
                >
                  <div className="text-xs font-semibold">{title}</div>
                  <div className="text-[11px] text-slate-500 dark:text-neutral-400">
                    {desc}
                  </div>
                </button>
              ))}

              {webGpuSupported && (
                <div className="space-y-1.5">
                  <button
                    type="button"
                    disabled={threeDState.mobileMode}
                    onClick={() =>
                      setThreeDState((prev) => ({
                        ...prev,
                        lightingMode: 'pathtraced',
                      }))
                    }
                    className={`w-full p-2 text-left rounded border cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                      threeDState.lightingMode === 'pathtraced'
                        ? 'border-amber-600 bg-amber-50/70 dark:bg-amber-950/30'
                        : 'border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800'
                    }`}
                  >
                    <div className="text-xs font-semibold flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                      <span>Трассировка лучей (WebGPU)</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-neutral-400">
                      {pathTraceArmed
                        ? 'Модуль загружен; пауза по Space или кнопкой ниже'
                        : 'Загружается по запросу, чтобы ускорить открытие /3d'}
                    </div>
                  </button>
                  {threeDState.lightingMode === 'pathtraced' &&
                    (!pathTraceArmed ? (
                      <button
                        type="button"
                        disabled={threeDState.mobileMode || !tessResult}
                        onClick={() => {
                          setPathTraceSamples(0);
                          setPathTracePaused(false);
                          setPathTraceArmed(true);
                        }}
                        className="w-full py-1.5 px-2 text-xs font-semibold rounded bg-amber-600 hover:bg-amber-700 text-white flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Запустить трассировку (WebGPU)</span>
                      </button>
                    ) : (
                      <div className="space-y-1">
                        <button
                          type="button"
                          disabled={pathTraceLoading}
                          onClick={() => setPathTracePaused((p) => !p)}
                          className="w-full py-1 px-2 text-xs rounded border border-slate-300 dark:border-neutral-700 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {pathTraceLoading ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>Загрузка модуля…</span>
                            </>
                          ) : pathTracePaused ? (
                            <>
                              <Play className="w-3.5 h-3.5" />
                              <span>Продолжить трассировку</span>
                            </>
                          ) : (
                            <>
                              <Pause className="w-3.5 h-3.5" />
                              <span>Пауза трассировки (Space)</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            pathTraceSessionRef.current?.dispose();
                            pathTraceSessionRef.current = null;
                            setPathTraceArmed(false);
                            setPathTraceLoading(false);
                            setPathTraceSamples(0);
                            setPathTraceStatus(null);
                          }}
                          className="w-full py-1 px-2 text-[11px] rounded border border-slate-200 dark:border-neutral-800 text-slate-600 dark:text-neutral-300 hover:bg-slate-100 dark:hover:bg-neutral-800 flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                          <span>Остановить и выгрузить</span>
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </div>

            {/* Light Presets */}
            <div className="space-y-1.5 pt-1">
              <span className="text-xs font-medium flex items-center gap-1.5">
                <Lightbulb className="w-3.5 h-3.5 text-slate-400" />
                <span>Пресет света</span>
              </span>
              <div className="grid grid-cols-2 gap-1">
                {(Object.keys(LIGHT_PRESET_VALUES) as LightPreset[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleSelectLightPreset(key)}
                    className={`px-2 py-1 text-[11px] rounded border cursor-pointer ${
                      threeDState.lightPreset === key
                        ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                        : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                    }`}
                  >
                    {LIGHT_PRESET_VALUES[key].label}
                  </button>
                ))}
              </div>
            </div>

            {/* Light Sliders */}
            <div className="space-y-2 pt-1 text-xs">
              <label className="block space-y-0.5">
                <div className="flex justify-between">
                  <span>Интенсивность</span>
                  <span className="font-mono">
                    {threeDState.lightParams.intensity.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={5}
                  step={0.1}
                  value={threeDState.lightParams.intensity}
                  onChange={(e) =>
                    setThreeDState((prev) => ({
                      ...prev,
                      lightParams: {
                        ...prev.lightParams,
                        intensity: Number(e.target.value),
                      },
                    }))
                  }
                  className="w-full accent-amber-600"
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between">
                  <span>Азимут света</span>
                  <span className="font-mono">
                    {threeDState.lightParams.azimuthDeg}°
                  </span>
                </div>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={5}
                  value={threeDState.lightParams.azimuthDeg}
                  onChange={(e) =>
                    setThreeDState((prev) => ({
                      ...prev,
                      lightParams: {
                        ...prev.lightParams,
                        azimuthDeg: Number(e.target.value),
                      },
                    }))
                  }
                  className="w-full accent-amber-600"
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between">
                  <span>Высота источника</span>
                  <span className="font-mono">
                    {threeDState.lightParams.elevationDeg}°
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={88}
                  step={2}
                  value={threeDState.lightParams.elevationDeg}
                  onChange={(e) =>
                    setThreeDState((prev) => ({
                      ...prev,
                      lightParams: {
                        ...prev.lightParams,
                        elevationDeg: Number(e.target.value),
                      },
                    }))
                  }
                  className="w-full accent-amber-600"
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between">
                  <span>Мягкость теней</span>
                  <span className="font-mono">
                    {threeDState.lightParams.shadowSoftness.toFixed(1)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={6}
                  step={0.5}
                  value={threeDState.lightParams.shadowSoftness}
                  onChange={(e) =>
                    setThreeDState((prev) => ({
                      ...prev,
                      lightParams: {
                        ...prev.lightParams,
                        shadowSoftness: Number(e.target.value),
                      },
                    }))
                  }
                  className="w-full accent-amber-600"
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between">
                  <span>Экспозиция</span>
                  <span className="font-mono">
                    {threeDState.lightParams.exposure.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.4}
                  max={2.2}
                  step={0.05}
                  value={threeDState.lightParams.exposure}
                  onChange={(e) =>
                    setThreeDState((prev) => ({
                      ...prev,
                      lightParams: {
                        ...prev.lightParams,
                        exposure: Number(e.target.value),
                      },
                    }))
                  }
                  className="w-full accent-amber-600"
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between">
                  <span>Рассеянный свет</span>
                  <span className="font-mono">
                    {threeDState.lightParams.ambient.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={threeDState.lightParams.ambient}
                  onChange={(e) =>
                    setThreeDState((prev) => ({
                      ...prev,
                      lightParams: {
                        ...prev.lightParams,
                        ambient: Number(e.target.value),
                      },
                    }))
                  }
                  className="w-full accent-amber-600"
                />
              </label>
            </div>
          </div>

          {/* Display Settings */}
          <div className="p-4 border-b border-slate-200 dark:border-neutral-800 space-y-2.5">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Sliders className="w-4 h-4 text-slate-500 dark:text-neutral-400" />
              <span>Настройки отображения</span>
            </h2>

            <div className="space-y-2 text-xs">
              <label className="block space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span>Непрозрачность плоскостей</span>
                  <span className="font-mono text-slate-600 dark:text-neutral-300">
                    {Math.round(surfaceOpacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Непрозрачность плоскостей"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(surfaceOpacity * 100)}
                  onChange={(e) => {
                    const next = Math.max(0, Math.min(1, Number(e.target.value) / 100));
                    setThreeDState((prev) => ({
                      ...prev,
                      surfaceOpacity: next,
                    }));
                  }}
                  className="w-full accent-amber-600"
                />
              </label>

              <div className="flex items-center justify-between gap-1">
                {[100, 75, 50, 25, 0].map((pct) => {
                  const active = Math.round(surfaceOpacity * 100) === pct;
                  return (
                    <button
                      key={pct}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        setThreeDState((prev) => ({
                          ...prev,
                          surfaceOpacity: pct / 100,
                        }))
                      }
                      className={`flex-1 py-0.5 rounded border text-[10px] font-mono cursor-pointer transition-colors ${
                        active
                          ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                          : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                      }`}
                    >
                      {pct}%
                    </button>
                  );
                })}
              </div>

              <div className="pt-1">
                <button
                  type="button"
                  aria-label="Показать или скрыть профиль"
                  aria-pressed={threeDState.showSourceProfile}
                  onClick={() =>
                    setThreeDState((prev) => ({
                      ...prev,
                      showSourceProfile: !prev.showSourceProfile,
                    }))
                  }
                  className={`w-full px-2.5 py-1.5 rounded border text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    threeDState.showSourceProfile
                      ? 'bg-sky-600 text-white border-sky-600'
                      : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800 text-slate-600 dark:text-neutral-300 hover:bg-slate-100 dark:hover:bg-neutral-800'
                  }`}
                >
                  {threeDState.showSourceProfile ? (
                    <Eye className="w-3.5 h-3.5" />
                  ) : (
                    <EyeOff className="w-3.5 h-3.5" />
                  )}
                  <span>Профиль</span>
                </button>
              </div>

              <label className="flex items-center gap-2 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={threeDState.showOutline}
                  onChange={(e) =>
                    setThreeDState((prev) => ({
                      ...prev,
                      showOutline: e.target.checked,
                    }))
                  }
                  className="accent-amber-600"
                />
                <span>Показывать обводку рёбер</span>
              </label>

              <p className="text-[11px] text-slate-500 dark:text-neutral-400 leading-snug">
                Линии обводки остаются непрозрачными при изменении прозрачности
                плоскостей.
              </p>
            </div>
          </div>

          {/* Performance & LOD */}
          <div className="p-4 border-b border-slate-200 dark:border-neutral-800 space-y-2.5">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Zap className="w-4 h-4 text-slate-500 dark:text-neutral-400" />
              <span>Производительность и LOD</span>
            </h2>

            <div className="space-y-1.5 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={threeDState.economyMode}
                  onChange={(e) =>
                    setThreeDState((prev) => ({
                      ...prev,
                      economyMode: e.target.checked,
                    }))
                  }
                  className="accent-amber-600"
                />
                <span>Режим экономии (Lambert, без AO)</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={threeDState.mobileMode}
                  onChange={(e) => {
                    if (e.target.checked) {
                      pathTraceSessionRef.current?.dispose();
                      pathTraceSessionRef.current = null;
                      setPathTraceArmed(false);
                      setPathTraceLoading(false);
                      setPathTraceSamples(0);
                      setPathTraceStatus(null);
                    }
                    setThreeDState((prev) => ({
                      ...prev,
                      mobileMode: e.target.checked,
                      lightingMode:
                        e.target.checked && prev.lightingMode === 'pathtraced'
                          ? 'draft'
                          : prev.lightingMode,
                    }));
                  }}
                  className="accent-amber-600"
                />
                <span>Мобильный режим (лимит 150k, PR=1)</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={threeDState.autoLod}
                  onChange={(e) => {
                    setAutoLodTriggered(false);
                    autoLodMonitorRef.current.reset();
                    setThreeDState((prev) => ({
                      ...prev,
                      autoLod: e.target.checked,
                    }));
                  }}
                  className="accent-amber-600"
                />
                <span>Авто-LOD (понижать при FPS &lt; 45)</span>
              </label>
            </div>

            <div className="grid grid-cols-4 gap-1 text-[11px] pt-1">
              {(
                [
                  ['auto', 'Авто'],
                  ['near', 'Near'],
                  ['mid', 'Mid'],
                  ['far', 'Far'],
                ] as const
              ).map(([lvl, lbl]) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => {
                    setAutoLodTriggered(false);
                    setThreeDState((prev) => ({ ...prev, manualLod: lvl }));
                  }}
                  className={`py-1 rounded border cursor-pointer ${
                    threeDState.manualLod === lvl
                      ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                      : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {/* 2D Export (current camera snapshot) */}
          <div className="px-4 pt-4 pb-2 border-t-0">
            <button
              type="button"
              disabled={!tessResult}
              onClick={handleOpenExport2D}
              className="w-full px-3 py-2 text-xs font-semibold rounded border border-slate-300 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 hover:bg-amber-50 dark:hover:bg-amber-950/30 hover:border-amber-500 text-slate-900 dark:text-neutral-100 inline-flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Camera className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Экспорт 2D</span>
            </button>
          </div>

          {/* 3D Exports */}
          <div className="p-4 pt-2 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Download className="w-4 h-4 text-slate-500 dark:text-neutral-400" />
                <span>Экспорт 3D</span>
              </h2>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                {threeDState.exportSettings.quality}
              </span>
            </div>

            <div className="text-[11px] px-2 py-1.5 rounded border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200 leading-snug">
              Viewer LOD не влияет на экспорт — используется детерминированная тесселяция по ошибке хорды.
            </div>

            {/* Export Format selector */}
            <div className="space-y-1 text-xs">
              <div className="text-[11px] text-slate-500 dark:text-neutral-400">
                Формат файла
              </div>
              <div
                className="grid grid-cols-2 gap-1 text-[11px]"
                role="group"
                aria-label="Формат экспорта"
              >
                {(['glb', 'stl'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    aria-pressed={threeDState.exportSettings.format === fmt}
                    onClick={() =>
                      setThreeDState((prev) => ({
                        ...prev,
                        exportSettings: {
                          ...prev.exportSettings,
                          format: fmt,
                        },
                      }))
                    }
                    className={`py-1 rounded border uppercase cursor-pointer ${
                      threeDState.exportSettings.format === fmt
                        ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                        : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                    }`}
                  >
                    {fmt.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>

            {/* Export Quality Preset */}
            <div className="space-y-1 text-xs">
              <div className="text-[11px] text-slate-500 dark:text-neutral-400">
                Качество экспорта
              </div>
              <div
                className="grid grid-cols-4 gap-1 text-[11px]"
                role="group"
                aria-label="Качество экспорта"
              >
                {(
                  [
                    ['draft', 'Draft'],
                    ['standard', 'Std'],
                    ['high', 'High'],
                    ['archival', 'Arch'],
                  ] as Array<[ExportQuality, string]>
                ).map(([q, lbl]) => (
                  <button
                    key={q}
                    type="button"
                    aria-pressed={threeDState.exportSettings.quality === q}
                    onClick={() =>
                      setThreeDState((prev) => ({
                        ...prev,
                        exportSettings: {
                          ...prev.exportSettings,
                          quality: q,
                          chordErrorMm: EXPORT_QUALITY_PRESETS[q].chordErrorMm,
                        },
                      }))
                    }
                    className={`py-1 rounded border cursor-pointer ${
                      threeDState.exportSettings.quality === q
                        ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                        : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            {/* Chord Error (mm) */}
            <label className="block space-y-1 text-xs">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-500 dark:text-neutral-400">
                  Ошибка хорды (мм)
                </span>
                <span className="font-mono">
                  {threeDState.exportSettings.chordErrorMm.toFixed(2)} мм
                </span>
              </div>
              <input
                type="number"
                aria-label="Ошибка хорды экспорта (мм)"
                min={0.05}
                max={5}
                step={0.05}
                value={threeDState.exportSettings.chordErrorMm}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (!Number.isFinite(val)) return;
                  const clamped = Math.max(0.05, Math.min(5, val));
                  setThreeDState((prev) => ({
                    ...prev,
                    exportSettings: {
                      ...prev.exportSettings,
                      chordErrorMm: clamped,
                    },
                  }));
                }}
                className="w-full px-2 py-1 text-xs font-mono rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950"
              />
            </label>

            {/* Texel Density & GLB-specific texture options */}
            {threeDState.exportSettings.format === 'glb' && (
              <div className="space-y-2 pt-0.5">
                <div className="space-y-1 text-xs">
                  <div className="text-[11px] text-slate-500 dark:text-neutral-400">
                    Плотность текселей (px/м)
                  </div>
                  <div
                    className="grid grid-cols-3 gap-1 text-[11px]"
                    role="group"
                    aria-label="Плотность текселей экспорта"
                  >
                    {([1024, 2048, 4096] as const).map((density) => (
                      <button
                        key={density}
                        type="button"
                        aria-pressed={
                          threeDState.exportSettings.texelDensityPxPerMeter ===
                          density
                        }
                        onClick={() =>
                          setThreeDState((prev) => ({
                            ...prev,
                            exportSettings: {
                              ...prev.exportSettings,
                              texelDensityPxPerMeter: density,
                            },
                          }))
                        }
                        className={`py-1 rounded border font-mono cursor-pointer ${
                          threeDState.exportSettings.texelDensityPxPerMeter ===
                          density
                            ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                            : 'bg-slate-50 dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                        }`}
                      >
                        {density}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={threeDState.exportSettings.includeLods}
                    onChange={(e) =>
                      setThreeDState((prev) => ({
                        ...prev,
                        exportSettings: {
                          ...prev.exportSettings,
                          includeLods: e.target.checked,
                        },
                      }))
                    }
                    className="accent-amber-600"
                  />
                  <span>Включить LOD (MSFT_lod)</span>
                </label>

                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={threeDState.exportSettings.includeAO}
                    onChange={(e) =>
                      setThreeDState((prev) => ({
                        ...prev,
                        exportSettings: {
                          ...prev.exportSettings,
                          includeAO: e.target.checked,
                        },
                      }))
                    }
                    className="accent-amber-600"
                  />
                  <span>Добавить UV1 (AO / lightmap)</span>
                </label>
              </div>
            )}

            {/* On-demand deterministic export estimate (avoids eager exporter load & extra tessellation) */}
            <div className="space-y-1.5">
              <button
                type="button"
                disabled={!exportBaseJob || isEstimatingExport || isExporting}
                onClick={() => void handleEstimateExport()}
                className="w-full px-2.5 py-1.5 text-[11px] font-medium rounded border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isEstimatingExport ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Расчёт размера экспорта…</span>
                  </>
                ) : (
                  <span>
                    {exportEstimate && !exportEstimateStale
                      ? 'Обновить оценку размера'
                      : 'Рассчитать размер экспорта'}
                  </span>
                )}
              </button>
              {exportEstimate && (
                <div
                  aria-label="Оценка параметров экспорта"
                  className={`rounded border p-2 text-[11px] space-y-1 ${
                    exportEstimateStale
                      ? 'border-amber-400/50 bg-amber-50/40 dark:bg-amber-950/20 opacity-80'
                      : 'border-slate-200 dark:border-neutral-800 bg-slate-50/70 dark:bg-neutral-950/70'
                  }`}
                >
                  {exportEstimateStale && (
                    <div className="text-[10px] text-amber-700 dark:text-amber-400">
                      Параметры изменились — нажмите «Рассчитать размер экспорта»
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-neutral-400">
                      Треугольников:
                    </span>
                    <span className="font-mono font-semibold">
                      {exportEstimate.triangleCount.toLocaleString('ru-RU')}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-neutral-400">
                      Ожидаемый размер:
                    </span>
                    <span className="font-mono font-semibold">
                      {exportEstimate.estimatedBytes >= 1024 * 1024
                        ? `${(exportEstimate.estimatedBytes / (1024 * 1024)).toFixed(2)} МБ`
                        : `${Math.max(1, Math.round(exportEstimate.estimatedBytes / 1024))} КБ`}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-neutral-400">
                      Макс. хорда / плотность:
                    </span>
                    <span className="font-mono">
                      {exportEstimate.maxChordErrorMm.toFixed(2)} мм ·{' '}
                      {threeDState.exportSettings.texelDensityPxPerMeter} px/м
                    </span>
                  </div>
                </div>
              )}
            </div>

            {exportActionLabel && (
              <div className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded px-2 py-1 inline-flex items-center gap-1.5 w-full">
                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                <span>{exportActionLabel}</span>
              </div>
            )}

            {exportError && (
              <div className="text-[11px] text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded px-2 py-1">
                {exportError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={!exportBaseJob || isExporting}
                onClick={() => void handleExportGlb()}
                className={`px-3 py-2 text-xs font-medium rounded border cursor-pointer disabled:opacity-50 ${
                  threeDState.exportSettings.format === 'glb'
                    ? 'border-amber-500/60 bg-amber-500/10 text-amber-900 dark:text-amber-200 hover:bg-amber-500/20'
                    : 'border-slate-300 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800'
                }`}
              >
                Экспорт .glb
              </button>
              <button
                type="button"
                disabled={!exportBaseJob || isExporting}
                onClick={() => void handleExportStl()}
                className={`px-3 py-2 text-xs font-medium rounded border cursor-pointer disabled:opacity-50 ${
                  threeDState.exportSettings.format === 'stl'
                    ? 'border-amber-500/60 bg-amber-500/10 text-amber-900 dark:text-amber-200 hover:bg-amber-500/20'
                    : 'border-slate-300 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800'
                }`}
              >
                Экспорт .stl
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled
                title="Будет добавлено вместе с OCCT-WASM"
                className="px-3 py-1.5 text-xs rounded border border-slate-200 dark:border-neutral-800 text-slate-400 dark:text-neutral-500 cursor-not-allowed"
              >
                STEP (скоро)
              </button>
              <button
                type="button"
                disabled
                title="Будет добавлено вместе с OCCT-WASM"
                className="px-3 py-1.5 text-xs rounded border border-slate-200 dark:border-neutral-800 text-slate-400 dark:text-neutral-500 cursor-not-allowed"
              >
                IFC (скоро)
              </button>
            </div>

            <div className="text-[10px] text-slate-500 dark:text-neutral-400 pt-1 leading-relaxed">
              Горячие клавиши: <kbd className="font-mono">1–4</kbd> камеры,{' '}
              <kbd className="font-mono">E</kbd> выдавливание,{' '}
              <kbd className="font-mono">L</kbd> лофт,{' '}
              <kbd className="font-mono">S</kbd> квадрат,{' '}
              <kbd className="font-mono">F</kbd> экран.
            </div>
          </div>
        </aside>
      </div>

      {export2DSnapshot && (
        <Export2DModal
          snapshot={export2DSnapshot}
          tessResult={tessResult}
          backgroundHex={isDarkUi ? '#0f1115' : '#f1f5f9'}
          getRasterContext={() => ({
            scene: sceneRef.current,
            helperObjects: [
              gridGroupRef.current,
              axesHelperRef.current,
              groundPlaneRef.current,
              profileOverlayGroupRef.current,
              pedimentEdgesGroupRef.current,
            ],
            toneMapping: rendererRef.current?.toneMapping,
            toneMappingExposure: rendererRef.current?.toneMappingExposure,
            fallbackCanvas: canvasRef.current,
          })}
          fileBaseName={present.profileName || activeProfile.name || 'ordolab-view'}
          onClose={() => setExport2DSnapshot(null)}
        />
      )}
    </div>
  );
}
