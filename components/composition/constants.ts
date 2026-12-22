import type React from 'react';
import {
  Circle,
  Compass,
  Crosshair,
  FlipHorizontal2,
  Hand,
  Layers,
  Minus,
  MousePointer2,
  PenTool,
  Ruler,
  Spline,
} from 'lucide-react';
import type { Vec3 } from '@/lib/three-d/tessellate';
import {
  DEFAULT_COMPOSITION_TEMPLATES,
  clampVec3,
  type CompositionPlane,
  type CompositionPrimitive,
  type CompositionPrimitiveKind,
  type SavedComposition,
} from '@/lib/composition';

export type ViewMode = CompositionPlane | '3D';
export type ToolMode = 'select' | 'pan' | CompositionPrimitiveKind;
export type LeftTab = 'tools' | 'library';
export type RightTab = 'contents' | 'library';
export type SaveDestination = 'session' | 'folder' | 'both';
export type SweepTarget = 'sweep' | 'hybrid' | 'opening';

export const DEFAULT_TEMPLATE_ID_SET = new Set(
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

export function sanitizeJsonFileName(rawName: string): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, ' ')
    .slice(0, 100);
  const base = cleaned || 'composition';
  return base.toLowerCase().endsWith('.json') ? base : `${base}.json`;
}

export function triggerJsonBlobDownload(jsonText: string, fileName: string): void {
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export async function saveJsonToPcFolder(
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

export const PROJECTION_MODES: ReadonlyArray<{ id: ViewMode; label: string }> = [
  { id: 'XY', label: 'XY (спереди)' },
  { id: 'XZ', label: 'XZ (сверху)' },
  { id: 'ZY', label: 'ZY (сбоку)' },
  { id: '3D', label: '3D-вид' },
];

export const TOOL_ITEMS: ReadonlyArray<{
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

export function cloneComposition(comp: SavedComposition): SavedComposition {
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

export function getHandleColor(handleKey: string, baseColor: string): string {
  if (handleKey === 'c1' || handleKey === 'c2') return '#f59e0b';
  return baseColor;
}

export function getPrimitiveHandleEntries(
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

export function applyHandleUpdate(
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
    if (
      Number.isInteger(idx) &&
      prim.points &&
      idx >= 0 &&
      idx < prim.points.length
    ) {
      const nextPts = prim.points.map((p, i) => (i === idx ? clamped : p));
      return { ...prim, points: nextPts };
    }
  }
  return prim;
}

export function distancePointToSegment2D(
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

export function pointInPolygon2D(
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

export function getSymmetryPlaneCorners3D(prim: CompositionPrimitive): Vec3[] {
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

export function project3DToScreen(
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
