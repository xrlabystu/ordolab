import { LOUPE_PADDING_PX, LOUPE_SIZE_PX } from './canvas-loupe';
import {
  DXFBuilder,
  type CompiledItemResult,
  type ConstructorElement,
  type GeometryPrimitive,
} from './cad-engine';
import {
  resolveElementConstructionGeometry,
  type ElementConstructionGeometry,
} from './element-construction';
import { getCompiledLeafBoundsSvg } from './marquee-selection';
import {
  BASE_PRIMITIVES,
  type ParamExpr,
  type PartsDataset,
} from './parts-library';
import type { ConstructionMethodSpec } from './primitive-methods';

export interface LibraryPreviewTarget {
  kind: 'base' | 'dataset';
  key: string;
  left: number;
  top: number;
}

export interface LibraryPreviewPoint {
  x: number;
  y: number;
  kind: 'endpoint' | 'knot';
}

export interface LibraryElementPreview {
  label: string;
  methodName: string | null;
  svgPath: string;
  primitives: GeometryPrimitive[];
  points: LibraryPreviewPoint[];
  construction: ElementConstructionGeometry | null;
  zoom: number;
  translateX: number;
  translateY: number;
}

const DIMENSIONLESS_KEYS = new Set(['quarter', 'd', 'left']);

function makePartExpr(coeff: number): ParamExpr {
  const rounded = Math.round(coeff * 10000) / 10000;
  if (rounded === 0) return 0;
  if (rounded === 1) return 'part';
  return ['part', '*', rounded];
}

export function computeLibraryPreviewBoxPosition(
  clickX: number,
  clickY: number,
  viewportSize: { w: number; h: number },
  size = LOUPE_SIZE_PX,
  padding = LOUPE_PADDING_PX
): { left: number; top: number } {
  const maxLeft = Math.max(padding, viewportSize.w - size - padding);
  const maxTop = Math.max(padding, viewportSize.h - size - padding);
  const rawLeft = Math.round(clickX + 10);
  const rawTop = Math.round(clickY - size - 10);
  const left = Math.min(maxLeft, Math.max(padding, rawLeft));
  const top = Math.min(maxTop, Math.max(padding, rawTop));
  return { left, top };
}

function createPreviewConstructorElement(
  kind: 'base' | 'dataset',
  key: string,
  dataset: PartsDataset
): { element: ConstructorElement; label: string; startXParts: number } | null {
  if (kind === 'base') {
    const spec = BASE_PRIMITIVES.find((p) => p.name === key);
    if (!spec) return null;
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
    const startXParts =
      key === 'column'
        ? Number(spec.args.find((a) => a.key === 'top_radius')?.defaultValue ?? 9.5)
        : 0;
    return {
      element: {
        id: `preview-${key}`,
        name: spec.name,
        args,
      },
      label: spec.label,
      startXParts,
    };
  }

  const node = dataset[key];
  if (!node) return null;
  const args: Record<string, ParamExpr | boolean> = {};
  for (const argName of node.args) {
    if (argName === 'part') {
      args[argName] = 'part';
    } else if (argName === 'height') {
      const defaultH = node.primitiveMeta?.endOffset?.dy;
      args[argName] = makePartExpr(
        defaultH !== undefined && Math.abs(defaultH) > 1e-3 ? defaultH : 2
      );
    } else if (argName === 'length') {
      args[argName] = makePartExpr(2);
    } else if (argName === 'width') {
      const defaultW = node.primitiveMeta?.endOffset?.dx;
      args[argName] = makePartExpr(
        defaultW !== undefined && Math.abs(defaultW) > 1e-3 ? defaultW : 2
      );
    } else {
      args[argName] = makePartExpr(1);
    }
  }
  return {
    element: {
      id: `preview-${key}`,
      name: key,
      args,
    },
    label: node.label || key,
    startXParts: 0,
  };
}

export function buildLibraryElementPreview({
  kind,
  key,
  dataset,
  allMethods,
  boxSize = LOUPE_SIZE_PX,
}: {
  kind: 'base' | 'dataset';
  key: string;
  dataset: PartsDataset;
  allMethods: ReadonlyArray<ConstructionMethodSpec>;
  boxSize?: number;
}): LibraryElementPreview | null {
  const built = createPreviewConstructorElement(kind, key, dataset);
  if (!built) return null;

  const builder = new DXFBuilder(dataset);
  const compiled = builder.compileProfile([built.element], {
    partMm: 10,
    startXParts: built.startXParts,
    close: false,
  });
  const compiledItem: CompiledItemResult | undefined = compiled.items[0];
  if (!compiledItem) return null;

  const construction = resolveElementConstructionGeometry({
    element: built.element,
    compiledItem,
    dataset,
    allMethods,
  });

  const baseBounds = getCompiledLeafBoundsSvg(compiledItem);
  if (!baseBounds) return null;

  let minX = baseBounds.minX;
  let maxX = baseBounds.maxX;
  let minY = baseBounds.minY;
  let maxY = baseBounds.maxY;

  const curveCenterX = (baseBounds.minX + baseBounds.maxX) / 2;
  const curveCenterY = (baseBounds.minY + baseBounds.maxY) / 2;
  const curveSpan = Math.max(
    baseBounds.maxX - baseBounds.minX,
    baseBounds.maxY - baseBounds.minY,
    10
  );
  const maxAuxReach = curveSpan * 3;

  const includeAuxPoint = (worldX: number, worldY: number) => {
    const sx = worldX;
    const sy = -worldY;
    if (Math.hypot(sx - curveCenterX, sy - curveCenterY) > maxAuxReach) return;
    if (sx < minX) minX = sx;
    if (sx > maxX) maxX = sx;
    if (sy < minY) minY = sy;
    if (sy > maxY) maxY = sy;
  };

  if (construction) {
    for (const pt of construction.auxPoints) {
      includeAuxPoint(pt.point.x, pt.point.y);
    }
    for (const line of construction.auxLines) {
      includeAuxPoint(line.from.x, line.from.y);
      includeAuxPoint(line.to.x, line.to.y);
    }
  }

  const padLeft = 22;
  const padRight = 24;
  const padTop = 34;
  const padBottom = 20;
  const availW = Math.max(20, boxSize - padLeft - padRight);
  const availH = Math.max(20, boxSize - padTop - padBottom);
  const spanW = maxX - minX;
  const spanH = maxY - minY;

  let zoom = 1;
  if (spanW < 1e-4 && spanH < 1e-4) {
    zoom = 1;
  } else if (spanW < 1e-4) {
    zoom = availH / spanH;
  } else if (spanH < 1e-4) {
    zoom = availW / spanW;
  } else {
    zoom = Math.min(availW / spanW, availH / spanH);
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const boxCenterX = padLeft + availW / 2;
  const boxCenterY = padTop + availH / 2;
  const translateX = boxCenterX - cx * zoom;
  const translateY = boxCenterY - cy * zoom;

  const points: LibraryPreviewPoint[] = [];
  if (compiledItem.primitives.length > 0) {
    const first = compiledItem.primitives[0];
    points.push({ x: first.start.x, y: -first.start.y, kind: 'endpoint' });
    compiledItem.primitives.forEach((prim, idx) => {
      const isLast = idx === compiledItem.primitives.length - 1;
      points.push({
        x: prim.end.x,
        y: -prim.end.y,
        kind: isLast ? 'endpoint' : 'knot',
      });
    });
  } else {
    points.push({
      x: compiledItem.start.x,
      y: -compiledItem.start.y,
      kind: 'endpoint',
    });
    points.push({
      x: compiledItem.end.x,
      y: -compiledItem.end.y,
      kind: 'endpoint',
    });
  }

  return {
    label: built.label,
    methodName: construction?.methodName ?? null,
    svgPath: compiledItem.svgPath,
    primitives: compiledItem.primitives,
    points,
    construction,
    zoom,
    translateX,
    translateY,
  };
}
