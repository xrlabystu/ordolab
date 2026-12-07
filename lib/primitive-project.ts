import type { Point2D } from './cad-engine';
import type { SplineNode } from './bezier-spline';
import {
  sanitizeDatasetKey,
  type ElementSourceInfo,
  type LibraryNode,
  type PartsDataset,
} from './parts-library';
import type { ConstructionMethodSpec } from './primitive-methods';

export interface UnderlayState {
  dataUrl: string;
  fileName: string;
  naturalWidth: number;
  naturalHeight: number;
  /** Center position in CAD world coordinates (mm) */
  xMm: number;
  yMm: number;
  /** Scale factor: mm per image pixel */
  mmPerPixel: number;
  scaleFactor: number;
  rotationDeg: number;
  opacity: number;
  visible: boolean;
  locked: boolean;
  /** Optional single reference (pivot) point in CAD world coordinates (mm) */
  pivotPoint?: Point2D | null;
  /** Lock reference (pivot) point against selection and movement */
  pivotLocked?: boolean;
}

export interface PrimitiveLabProjectFile {
  schemaVersion: '1.0.0';
  name: string;
  partMm: number;
  moduleParts: 12 | 18;
  spline: SplineNode[];
  selectedMethod?: {
    methodId: string;
    methodVersion: string;
    params: Record<string, number | boolean>;
  };
  customMethods?: ConstructionMethodSpec[];
  methodSourceOverrides?: Record<string, ElementSourceInfo | null>;
  savedPrimitive?: {
    key: string;
    node: LibraryNode;
  };
  source?: ElementSourceInfo;
  exportedAt: string;
}

export interface SplinePreset {
  id: string;
  label: string;
  description: string;
  nodesInParts: Array<{
    anchor: Point2D;
    handleIn: Point2D | null;
    handleOut: Point2D | null;
    continuity: 'corner' | 'smooth' | 'symmetric';
  }>;
}

/**
 * Coordinates in parts (Y goes downward in OrdoLab CAD coordinates: start Y = 0, bottom Y < 0).
 */
export const PRIMITIVE_SPLINE_PRESETS: SplinePreset[] = [
  {
    id: 'preset_val_semicircle',
    label: 'Вал полукруглый (6 п.)',
    description: 'Классический полукруглый профиль высотой 6 парт и выступом 3 парты',
    nodesInParts: [
      {
        anchor: { x: 10, y: 0 },
        handleIn: null,
        handleOut: { x: 11.6569, y: 0 },
        continuity: 'smooth',
      },
      {
        anchor: { x: 13, y: -3 },
        handleIn: { x: 13, y: -1.3431 },
        handleOut: { x: 13, y: -4.6569 },
        continuity: 'symmetric',
      },
      {
        anchor: { x: 10, y: -6 },
        handleIn: { x: 11.6569, y: -6 },
        handleOut: null,
        continuity: 'smooth',
      },
    ],
  },
  {
    id: 'preset_quarter_val',
    label: 'Четвертной вал (4×4 п.)',
    description: 'Выпуклая четверть окружности радиусом 4 парты (сверху вниз влево)',
    nodesInParts: [
      {
        anchor: { x: 14, y: 0 },
        handleIn: null,
        handleOut: { x: 14, y: -2.2091 },
        continuity: 'smooth',
      },
      {
        anchor: { x: 10, y: -4 },
        handleIn: { x: 12.2091, y: -4 },
        handleOut: null,
        continuity: 'smooth',
      },
    ],
  },
  {
    id: 'preset_kabluchok',
    label: 'Каблучок (3×4 п.)',
    description: 'Волнообразный профиль (верх выпуклый, низ вогнутый)',
    nodesInParts: [
      {
        anchor: { x: 13, y: 0 },
        handleIn: null,
        handleOut: { x: 13, y: -1.3 },
        continuity: 'smooth',
      },
      {
        anchor: { x: 11.5, y: -2 },
        handleIn: { x: 12.15, y: -1.2 },
        handleOut: { x: 10.85, y: -2.8 },
        continuity: 'symmetric',
      },
      {
        anchor: { x: 10, y: -4 },
        handleIn: { x: 10, y: -2.7 },
        handleOut: null,
        continuity: 'smooth',
      },
    ],
  },
  {
    id: 'preset_three_center',
    label: 'Трёхцентровой профиль (6 п.)',
    description: 'Асимметричная плавная кривая с переменным радиусом кривизны',
    nodesInParts: [
      {
        anchor: { x: 10, y: 0 },
        handleIn: null,
        handleOut: { x: 12.8, y: 0 },
        continuity: 'smooth',
      },
      {
        anchor: { x: 14.2, y: -2.2 },
        handleIn: { x: 14.2, y: -0.9 },
        handleOut: { x: 14.2, y: -3.5 },
        continuity: 'smooth',
      },
      {
        anchor: { x: 11, y: -6 },
        handleIn: { x: 13.1, y: -5.4 },
        handleOut: null,
        continuity: 'smooth',
      },
    ],
  },
];

export function instantiatePresetSpline(
  preset: SplinePreset,
  partMm: number
): SplineNode[] {
  return preset.nodesInParts.map((n, idx) => ({
    id: `preset-node-${idx + 1}-${Date.now().toString(36)}`,
    anchor: { x: n.anchor.x * partMm, y: n.anchor.y * partMm },
    handleIn: n.handleIn
      ? { x: n.handleIn.x * partMm, y: n.handleIn.y * partMm }
      : null,
    handleOut: n.handleOut
      ? { x: n.handleOut.x * partMm, y: n.handleOut.y * partMm }
      : null,
    continuity: n.continuity,
  }));
}

export function createImageCoordinateHelpers(underlay: UnderlayState) {
  const rad = (underlay.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const effectiveMmPerPx = underlay.mmPerPixel * underlay.scaleFactor;

  const pixelToWorld = (px: number, py: number): Point2D => {
    const localX = (px - underlay.naturalWidth / 2) * effectiveMmPerPx;
    // Image pixel Y goes downward; CAD world Y goes upward
    const localY = -(py - underlay.naturalHeight / 2) * effectiveMmPerPx;
    return {
      x: underlay.xMm + localX * cos - localY * sin,
      y: underlay.yMm + localX * sin + localY * cos,
    };
  };

  const worldToPixel = (wx: number, wy: number): Point2D => {
    const dx = wx - underlay.xMm;
    const dy = wy - underlay.yMm;
    const localX = dx * cos + dy * sin;
    const localY = -dx * sin + dy * cos;
    return {
      x: underlay.naturalWidth / 2 + localX / Math.max(1e-9, effectiveMmPerPx),
      y: underlay.naturalHeight / 2 - localY / Math.max(1e-9, effectiveMmPerPx),
    };
  };

  return { pixelToWorld, worldToPixel, effectiveMmPerPx };
}

export function translateUnderlayWithPivot(
  underlay: UnderlayState,
  dxMm: number,
  dyMm: number
): UnderlayState {
  return {
    ...underlay,
    xMm: underlay.xMm + dxMm,
    yMm: underlay.yMm + dyMm,
    pivotPoint: underlay.pivotPoint
      ? {
          x: underlay.pivotPoint.x + dxMm,
          y: underlay.pivotPoint.y + dyMm,
        }
      : underlay.pivotPoint,
  };
}

export function setUnderlayPositionWithPivot(
  underlay: UnderlayState,
  targetXMm: number,
  targetYMm: number
): UnderlayState {
  if (!underlay.pivotPoint) {
    return {
      ...underlay,
      xMm: targetXMm,
      yMm: targetYMm,
    };
  }
  const dx = targetXMm - underlay.pivotPoint.x;
  const dy = targetYMm - underlay.pivotPoint.y;
  return translateUnderlayWithPivot(underlay, dx, dy);
}

export function scaleUnderlayAroundPivot(
  underlay: UnderlayState,
  nextScaleFactor: number
): UnderlayState {
  const safeScale = Math.max(0.1, nextScaleFactor);
  if (!underlay.pivotPoint) {
    return {
      ...underlay,
      scaleFactor: safeScale,
    };
  }
  const k = safeScale / Math.max(1e-9, underlay.scaleFactor);
  return {
    ...underlay,
    scaleFactor: safeScale,
    xMm: underlay.pivotPoint.x + (underlay.xMm - underlay.pivotPoint.x) * k,
    yMm: underlay.pivotPoint.y + (underlay.yMm - underlay.pivotPoint.y) * k,
  };
}

export function rotateUnderlayAroundPivot(
  underlay: UnderlayState,
  nextRotationDeg: number
): UnderlayState {
  if (!underlay.pivotPoint) {
    return {
      ...underlay,
      rotationDeg: nextRotationDeg,
    };
  }
  const deltaRad = ((nextRotationDeg - underlay.rotationDeg) * Math.PI) / 180;
  const cos = Math.cos(deltaRad);
  const sin = Math.sin(deltaRad);
  const vx = underlay.xMm - underlay.pivotPoint.x;
  const vy = underlay.yMm - underlay.pivotPoint.y;
  return {
    ...underlay,
    rotationDeg: nextRotationDeg,
    xMm: underlay.pivotPoint.x + vx * cos - vy * sin,
    yMm: underlay.pivotPoint.y + vx * sin + vy * cos,
  };
}

export function makeUniqueDatasetKey(
  rawLabel: string,
  dataset: PartsDataset,
  fallback = 'custom_primitive'
): string {
  const base = sanitizeDatasetKey(rawLabel, fallback);
  if (!(base in dataset)) return base;
  let suffix = 2;
  while (`${base}_${suffix}` in dataset) {
    suffix += 1;
  }
  return `${base}_${suffix}`;
}

export function buildDefaultExportPrimitiveName(
  method: Pick<ConstructionMethodSpec, 'id' | 'name'>,
  dataset: PartsDataset
): { label: string; key: string; sequenceNumber: number } {
  const existingLabels = new Set(
    Object.values(dataset)
      .map((n) => n.label?.trim().toLowerCase())
      .filter((v): v is string => Boolean(v))
  );

  const sameMethodCount = Object.values(dataset).filter(
    (node) => node.section === 'Примитивы' && node.methodId === method.id
  ).length;

  let seq = sameMethodCount + 1;
  while (true) {
    const candidateLabel = `${method.name} #${seq}`;
    const candidateKey = sanitizeDatasetKey(
      `${method.name}_${seq}`,
      `primitive_${seq}`
    );
    if (
      !existingLabels.has(candidateLabel.toLowerCase()) &&
      !(candidateKey in dataset)
    ) {
      return {
        label: candidateLabel,
        key: candidateKey,
        sequenceNumber: seq,
      };
    }
    seq += 1;
  }
}

export function isPrimitiveLibraryItem(node: LibraryNode): boolean {
  return (
    node.section === 'Примитивы' ||
    (!node.section &&
      node.level === 0 &&
      Boolean(node.methodId || node.primitiveMeta))
  );
}

export function upsertDatasetEntryAtEnd(
  dataset: PartsDataset,
  key: string,
  node: LibraryNode
): PartsDataset {
  const next: PartsDataset = { ...dataset };
  if (key in next) {
    delete next[key];
  }
  next[key] = node;
  return next;
}
