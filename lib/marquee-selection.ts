import type {
  CompiledItemResult,
  ConstructorElement,
  GeometryPrimitive,
  Point2D,
} from './cad-engine';

export interface MarqueeRectSvg {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export type MarqueeSelectionMode = 'enclosed' | 'crossing';

export function resolveMarqueeSelectionMode(
  anchorSvg: Point2D,
  currentSvg: Point2D
): MarqueeSelectionMode {
  // In SVG coordinates Y increases downward:
  // downward diagonal (currentSvg.y >= anchorSvg.y) -> enclosed (whole element inside)
  // upward diagonal   (currentSvg.y < anchorSvg.y)  -> crossing (partial / any point inside)
  return currentSvg.y < anchorSvg.y ? 'crossing' : 'enclosed';
}

export function normalizeMarqueeRect(a: Point2D, b: Point2D): MarqueeRectSvg {
  return {
    minX: Math.min(a.x, b.x),
    maxX: Math.max(a.x, b.x),
    minY: Math.min(a.y, b.y),
    maxY: Math.max(a.y, b.y),
  };
}

function parseSvgArcFlags(
  svgPath: string
): { largeArc: number; sweepFlag: number } | null {
  const match = svgPath.match(
    /A\s+[\d.eE+-]+\s+[\d.eE+-]+\s+[\d.eE+-]+\s+([01])\s+([01])/
  );
  if (!match) return null;
  return {
    largeArc: Number(match[1]),
    sweepFlag: Number(match[2]),
  };
}

export function samplePrimitivePointsSvg(prim: GeometryPrimitive): Point2D[] {
  const startSvg: Point2D = { x: prim.start.x, y: -prim.start.y };
  const endSvg: Point2D = { x: prim.end.x, y: -prim.end.y };

  if (prim.points && prim.points.length > 0) {
    const pts: Point2D[] = [startSvg];
    for (const pt of prim.points) {
      pts.push({ x: pt.x, y: -pt.y });
    }
    pts.push(endSvg);
    return pts;
  }

  if (prim.kind === 'spline' && prim.controlPoints) {
    const [p0, p1, p2, p3] = prim.controlPoints;
    const pts: Point2D[] = [startSvg];
    const steps = 24;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const x =
        mt * mt * mt * p0.x +
        3 * mt * mt * t * p1.x +
        3 * mt * t * t * p2.x +
        t * t * t * p3.x;
      const y =
        mt * mt * mt * p0.y +
        3 * mt * mt * t * p1.y +
        3 * mt * t * t * p2.y +
        t * t * t * p3.y;
      pts.push({ x, y: -y });
    }
    pts.push(endSvg);
    return pts;
  }

  if ((prim.kind === 'arc' || prim.kind === 'ellipse') && prim.center) {
    const rx = prim.rx ?? prim.radius ?? 0;
    const ry = prim.ry ?? prim.radius ?? 0;
    if (rx > 1e-6 && ry > 1e-6) {
      const cx = prim.center.x;
      const cy = -prim.center.y;
      const sy0 = -prim.start.y;
      const sy1 = -prim.end.y;
      const a0 = Math.atan2((sy0 - cy) / ry, (prim.start.x - cx) / rx);
      const a1 = Math.atan2((sy1 - cy) / ry, (prim.end.x - cx) / rx);
      const flags = parseSvgArcFlags(prim.svgPath);
      const sweepFlag = flags?.sweepFlag ?? 1;
      const largeArc = flags?.largeArc ?? 0;

      const TWO_PI = Math.PI * 2;
      let delta: number;
      if (sweepFlag === 1) {
        delta = (((a1 - a0) % TWO_PI) + TWO_PI) % TWO_PI;
        if (delta < 1e-6 && largeArc === 1) {
          delta = TWO_PI;
        }
      } else {
        delta = -((((a0 - a1) % TWO_PI) + TWO_PI) % TWO_PI);
        if (Math.abs(delta) < 1e-6 && largeArc === 1) {
          delta = -TWO_PI;
        }
      }

      const pts: Point2D[] = [startSvg];
      const steps = 24;
      for (let i = 1; i < steps; i++) {
        const ang = a0 + (delta * i) / steps;
        pts.push({
          x: cx + rx * Math.cos(ang),
          y: cy + ry * Math.sin(ang),
        });
      }
      pts.push(endSvg);
      return pts;
    }
  }

  return [startSvg, endSvg];
}

export function getCompiledLeafBoundsSvg(
  item: CompiledItemResult
): MarqueeRectSvg | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const pushPt = (pt: Point2D) => {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  };

  if (item.primitives.length === 0) {
    pushPt({ x: item.start.x, y: -item.start.y });
    pushPt({ x: item.end.x, y: -item.end.y });
  } else {
    for (const prim of item.primitives) {
      for (const pt of samplePrimitivePointsSvg(prim)) {
        pushPt(pt);
      }
    }
  }

  if (!Number.isFinite(minX)) return null;
  const normZero = (v: number) => (Object.is(v, -0) ? 0 : v);
  return {
    minX: normZero(minX),
    maxX: normZero(maxX),
    minY: normZero(minY),
    maxY: normZero(maxY),
  };
}

export function getCompiledTreeBoundsSvg(
  item: CompiledItemResult
): MarqueeRectSvg | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const mergeBounds = (b: MarqueeRectSvg | null) => {
    if (!b) return;
    if (b.minX < minX) minX = b.minX;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxY > maxY) maxY = b.maxY;
  };

  const visit = (node: CompiledItemResult) => {
    if (node.isGroup && node.children && node.children.length > 0) {
      for (const child of node.children) {
        visit(child);
      }
      return;
    }
    mergeBounds(getCompiledLeafBoundsSvg(node));
  };

  visit(item);
  if (!Number.isFinite(minX)) return null;
  return { minX, maxX, minY, maxY };
}

export function getCompiledItemsBoundsSvg(
  items: readonly CompiledItemResult[]
): MarqueeRectSvg | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const item of items) {
    const b = getCompiledTreeBoundsSvg(item);
    if (!b) continue;
    if (b.minX < minX) minX = b.minX;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxY > maxY) maxY = b.maxY;
  }

  if (!Number.isFinite(minX)) return null;
  return { minX, maxX, minY, maxY };
}

export function isBoundsInsideMarquee(
  bounds: MarqueeRectSvg,
  marquee: MarqueeRectSvg,
  toleranceMm = 1e-3
): boolean {
  return (
    bounds.minX >= marquee.minX - toleranceMm &&
    bounds.maxX <= marquee.maxX + toleranceMm &&
    bounds.minY >= marquee.minY - toleranceMm &&
    bounds.maxY <= marquee.maxY + toleranceMm
  );
}

export function isPointInRect(
  pt: Point2D,
  rect: MarqueeRectSvg,
  toleranceMm = 1e-4
): boolean {
  return (
    pt.x >= rect.minX - toleranceMm &&
    pt.x <= rect.maxX + toleranceMm &&
    pt.y >= rect.minY - toleranceMm &&
    pt.y <= rect.maxY + toleranceMm
  );
}

export function doesSegmentIntersectRect(
  a: Point2D,
  b: Point2D,
  rect: MarqueeRectSvg,
  toleranceMm = 1e-4
): boolean {
  const minX = rect.minX - toleranceMm;
  const maxX = rect.maxX + toleranceMm;
  const minY = rect.minY - toleranceMm;
  const maxY = rect.maxY + toleranceMm;

  const dx = b.x - a.x;
  const dy = b.y - a.y;

  let t0 = 0;
  let t1 = 1;

  const checks: Array<[number, number]> = [
    [-dx, a.x - minX],
    [dx, maxX - a.x],
    [-dy, a.y - minY],
    [dy, maxY - a.y],
  ];

  for (const [p, q] of checks) {
    if (Math.abs(p) <= 1e-12) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }

  return t0 <= t1;
}

export function doesCompiledLeafIntersectMarquee(
  item: CompiledItemResult,
  marquee: MarqueeRectSvg,
  toleranceMm = 1e-4
): boolean {
  const bounds = getCompiledLeafBoundsSvg(item);
  if (!bounds) return false;
  if (
    bounds.maxX < marquee.minX - toleranceMm ||
    bounds.minX > marquee.maxX + toleranceMm ||
    bounds.maxY < marquee.minY - toleranceMm ||
    bounds.minY > marquee.maxY + toleranceMm
  ) {
    return false;
  }

  if (item.primitives.length === 0) {
    return doesSegmentIntersectRect(
      { x: item.start.x, y: -item.start.y },
      { x: item.end.x, y: -item.end.y },
      marquee,
      toleranceMm
    );
  }

  for (const prim of item.primitives) {
    const pts = samplePrimitivePointsSvg(prim);
    if (pts.length === 0) continue;
    if (pts.length === 1) {
      if (isPointInRect(pts[0], marquee, toleranceMm)) return true;
      continue;
    }
    for (let i = 0; i < pts.length - 1; i++) {
      if (doesSegmentIntersectRect(pts[i], pts[i + 1], marquee, toleranceMm)) {
        return true;
      }
    }
  }

  return false;
}

function collectCompiledMap(
  items: readonly CompiledItemResult[],
  map = new Map<string, CompiledItemResult>()
): Map<string, CompiledItemResult> {
  for (const item of items) {
    map.set(item.instanceId, item);
    if (item.children) {
      collectCompiledMap(item.children, map);
    }
  }
  return map;
}

function areAllCompiledLeavesInside(
  compiledNode: CompiledItemResult,
  marquee: MarqueeRectSvg,
  toleranceMm: number
): boolean {
  if (compiledNode.isGroup && compiledNode.children) {
    if (compiledNode.children.length === 0) return false;
    return compiledNode.children.every((child) =>
      areAllCompiledLeavesInside(child, marquee, toleranceMm)
    );
  }
  const bounds = getCompiledLeafBoundsSvg(compiledNode);
  if (!bounds) return false;
  return isBoundsInsideMarquee(bounds, marquee, toleranceMm);
}

function doesAnyCompiledLeafIntersect(
  compiledNode: CompiledItemResult,
  marquee: MarqueeRectSvg,
  toleranceMm: number
): boolean {
  if (compiledNode.isGroup && compiledNode.children) {
    return compiledNode.children.some((child) =>
      doesAnyCompiledLeafIntersect(child, marquee, toleranceMm)
    );
  }
  return doesCompiledLeafIntersectMarquee(compiledNode, marquee, toleranceMm);
}

export function selectElementsInMarquee({
  compiledItems,
  elements,
  rectSvg,
  mode = 'enclosed',
  toleranceMm,
}: {
  compiledItems: readonly CompiledItemResult[];
  elements: readonly ConstructorElement[];
  rectSvg: MarqueeRectSvg;
  mode?: MarqueeSelectionMode;
  toleranceMm?: number;
}): string[] {
  const effectiveTol =
    toleranceMm ?? (mode === 'crossing' ? 1e-4 : 1e-3);
  const compiledMap = collectCompiledMap(compiledItems);
  const selected: string[] = [];

  const visit = (list: readonly ConstructorElement[]) => {
    for (const el of list) {
      const compiledNode = compiledMap.get(el.id);
      if (!compiledNode) continue;

      if (el.isGroup && el.children) {
        if (el.collapsed) {
          const matched =
            mode === 'crossing'
              ? doesAnyCompiledLeafIntersect(compiledNode, rectSvg, effectiveTol)
              : areAllCompiledLeavesInside(compiledNode, rectSvg, effectiveTol);
          if (matched) {
            selected.push(el.id);
          }
        } else {
          visit(el.children);
        }
        continue;
      }

      if (mode === 'crossing') {
        if (doesCompiledLeafIntersectMarquee(compiledNode, rectSvg, effectiveTol)) {
          selected.push(el.id);
        }
      } else {
        const bounds = getCompiledLeafBoundsSvg(compiledNode);
        if (bounds && isBoundsInsideMarquee(bounds, rectSvg, effectiveTol)) {
          selected.push(el.id);
        }
      }
    }
  };

  visit(elements);
  return selected;
}
