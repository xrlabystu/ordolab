import type { CompiledItemResult, ConstructorElement, Point2D } from './cad-engine';
import { pickNearestHorizontalCenter, type HudRect } from './dimension-lines';
import { flattenCompiledLeaves } from './element-tree';
import { samplePrimitivePointsSvg } from './marquee-selection';
import { sanitizeTag } from './parts-library';

export const TAG_SURFACE_PALETTE = [
  '#0284C7', // sky
  '#059669', // emerald
  '#D97706', // amber
  '#7C3AED', // violet
  '#E11D48', // rose
  '#0891B2', // cyan
  '#65A30D', // lime
  '#EA580C', // orange
  '#4F46E5', // indigo
  '#0D9488', // teal
] as const;

export interface TagSurfaceRegion {
  id: string;
  tag: string;
  color: string;
  svgPath: string;
  elementIds: string[];
  leafCount: number;
  heightMm: number;
  depth: number;
  polygonSvg: Point2D[];
}

function hashTag(tag: string): number {
  let hash = 0;
  for (let i = 0; i < tag.length; i++) {
    hash = (hash * 31 + tag.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

export function buildTagColorMap(tags: readonly string[]): Map<string, string> {
  const map = new Map<string, string>();
  const usedIndices = new Set<number>();
  const len = TAG_SURFACE_PALETTE.length;

  for (const raw of tags) {
    const tag = sanitizeTag(raw);
    if (!tag || map.has(tag)) continue;

    const baseIdx = hashTag(tag) % len;
    let chosenIdx = baseIdx;
    if (usedIndices.size < len) {
      for (let offset = 0; offset < len; offset++) {
        const candidate = (baseIdx + offset) % len;
        if (!usedIndices.has(candidate)) {
          chosenIdx = candidate;
          usedIndices.add(candidate);
          break;
        }
      }
    }
    map.set(tag, TAG_SURFACE_PALETTE[chosenIdx]);
  }

  return map;
}

export function collectElementTagLookup(
  elements: readonly ConstructorElement[],
  target: Map<string, string> = new Map()
): Map<string, string> {
  for (const el of elements) {
    const cleaned = sanitizeTag(el.tag);
    if (cleaned) {
      target.set(el.id, cleaned);
    }
    if (el.isGroup && el.children) {
      collectElementTagLookup(el.children, target);
    }
  }
  return target;
}

export function stripLeadingMoveTo(svgPath: string): string {
  return svgPath
    .trim()
    .replace(/^M\s*-?\d+(?:\.\d+)?[\s,]+-?\d+(?:\.\d+)?\s*/i, '');
}

export function buildTagSurfaceSvgPath(
  leaves: readonly CompiledItemResult[]
): string | null {
  const prims = leaves.flatMap((l) => l.primitives);
  if (prims.length === 0) return null;

  const startPt = prims[0].start;
  const endPt = prims[prims.length - 1].end;
  const hasCurvedPrim = prims.some((p) => p.kind !== 'line');
  if (Math.abs(endPt.y - startPt.y) < 1e-5 && !hasCurvedPrim) {
    return null;
  }

  const startSvgY = -startPt.y;
  const endSvgY = -endPt.y;

  const commands: string[] = [
    `M 0 ${startSvgY.toFixed(4)}`,
    `L ${startPt.x.toFixed(4)} ${startSvgY.toFixed(4)}`,
  ];

  let cursorX = startPt.x;
  let cursorSvgY = startSvgY;

  for (const prim of prims) {
    const primStartSvgY = -prim.start.y;
    if (Math.hypot(prim.start.x - cursorX, primStartSvgY - cursorSvgY) > 1e-3) {
      commands.push(
        `L ${prim.start.x.toFixed(4)} ${primStartSvgY.toFixed(4)}`
      );
    }
    const body = stripLeadingMoveTo(prim.svgPath);
    if (body) {
      commands.push(body);
    }
    cursorX = prim.end.x;
    cursorSvgY = -prim.end.y;
  }

  commands.push(`L 0 ${endSvgY.toFixed(4)}`);
  commands.push('Z');
  return commands.join(' ');
}

export function buildTagSurfacePolygonSvg(
  leaves: readonly CompiledItemResult[]
): Point2D[] {
  const prims = leaves.flatMap((l) => l.primitives);
  if (prims.length === 0) return [];

  const startPt = prims[0].start;
  const endPt = prims[prims.length - 1].end;
  const poly: Point2D[] = [{ x: 0, y: -startPt.y }];

  const pushUnique = (pt: Point2D) => {
    const prev = poly[poly.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > 1e-5) {
      poly.push(pt);
    }
  };

  for (const prim of prims) {
    for (const pt of samplePrimitivePointsSvg(prim)) {
      pushUnique(pt);
    }
  }

  pushUnique({ x: endPt.x, y: -endPt.y });
  pushUnique({ x: 0, y: -endPt.y });
  return poly;
}

export function isPointInPolygonEvenOdd(
  pt: Point2D,
  polygon: readonly Point2D[]
): boolean {
  const n = polygon.length;
  if (n < 3) return false;

  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersectsY = yi > pt.y !== yj > pt.y;
    if (intersectsY) {
      const intersectX = ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi;
      if (pt.x < intersectX) {
        inside = !inside;
      }
    }
  }
  return inside;
}

function collectLeafTagChain(
  leafId: string,
  ancestorIds: readonly string[],
  tagById: ReadonlyMap<string, string>
): Array<{ tag: string; depth: number }> {
  const out: Array<{ tag: string; depth: number }> = [];
  const seen = new Set<string>();
  const chain = [...ancestorIds, leafId];

  for (let i = 0; i < chain.length; i++) {
    const tag = tagById.get(chain[i]);
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      out.push({ tag, depth: out.length });
    }
  }
  return out;
}

export function buildTagSurfaceRegions(
  compiledItems: CompiledItemResult[],
  elements: readonly ConstructorElement[],
  usedTags: readonly string[]
): TagSurfaceRegion[] {
  const leaves = flattenCompiledLeaves(compiledItems);
  if (leaves.length === 0) return [];

  const tagById = collectElementTagLookup(elements);
  if (tagById.size === 0) return [];

  const colorMap = buildTagColorMap(usedTags);
  const rawRegions: Array<Omit<TagSurfaceRegion, 'id'> & { startSvgY: number }> = [];
  const activeRuns = new Map<
    string,
    { depth: number; leaves: CompiledItemResult[] }
  >();

  const flushRun = (tag: string, run: { depth: number; leaves: CompiledItemResult[] }) => {
    if (run.leaves.length === 0) return;
    const svgPath = buildTagSurfaceSvgPath(run.leaves);
    if (!svgPath) return;

    const color =
      colorMap.get(tag) ??
      TAG_SURFACE_PALETTE[hashTag(tag) % TAG_SURFACE_PALETTE.length];
    const startY = run.leaves[0].start.y;
    const endY = run.leaves[run.leaves.length - 1].end.y;
    rawRegions.push({
      tag,
      color,
      svgPath,
      elementIds: run.leaves.map((l) => l.instanceId),
      leafCount: run.leaves.length,
      heightMm: startY - endY,
      depth: run.depth,
      polygonSvg: buildTagSurfacePolygonSvg(run.leaves),
      startSvgY: -startY,
    });
  };

  for (const { leaf, ancestorIds } of leaves) {
    const chain = collectLeafTagChain(leaf.instanceId, ancestorIds, tagById);
    const activeTagsHere = new Set(chain.map((c) => c.tag));

    for (const [runningTag, run] of Array.from(activeRuns.entries())) {
      if (!activeTagsHere.has(runningTag)) {
        flushRun(runningTag, run);
        activeRuns.delete(runningTag);
      }
    }

    for (const { tag, depth } of chain) {
      const existing = activeRuns.get(tag);
      if (existing) {
        existing.leaves.push(leaf);
        existing.depth = Math.min(existing.depth, depth);
      } else {
        activeRuns.set(tag, { depth, leaves: [leaf] });
      }
    }
  }

  for (const [runningTag, run] of Array.from(activeRuns.entries())) {
    flushRun(runningTag, run);
  }

  rawRegions.sort((a, b) => a.depth - b.depth || a.startSvgY - b.startSvgY);

  return rawRegions.map((item, idx) => ({
    id: `tag-surface-${idx}-${item.tag}`,
    tag: item.tag,
    color: item.color,
    svgPath: item.svgPath,
    elementIds: item.elementIds,
    leafCount: item.leafCount,
    heightMm: item.heightMm,
    depth: item.depth,
    polygonSvg: item.polygonSvg,
  }));
}

export function findTagSurfacesAtPoint(
  regions: readonly TagSurfaceRegion[],
  pointSvg: Point2D
): TagSurfaceRegion[] {
  const hits: TagSurfaceRegion[] = [];
  const seenTags = new Set<string>();

  // Traverse in reverse render order so innermost / topmost surfaces appear first
  for (let i = regions.length - 1; i >= 0; i--) {
    const region = regions[i];
    if (seenTags.has(region.tag)) continue;
    if (isPointInPolygonEvenOdd(pointSvg, region.polygonSvg)) {
      seenTags.add(region.tag);
      hits.push(region);
    }
  }

  return hits;
}

export function getTagSurfaceBoundsSvg(
  regions: readonly TagSurfaceRegion[],
  tag: string | null | undefined
): { minX: number; maxX: number; minY: number; maxY: number } | null {
  if (!tag) return null;
  const cleaned = sanitizeTag(tag);
  if (!cleaned) return null;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const normZero = (v: number) => (Object.is(v, -0) ? 0 : v);

  for (const region of regions) {
    if (region.tag !== cleaned) continue;
    for (const pt of region.polygonSvg) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
  }

  if (!Number.isFinite(minX)) return null;
  return {
    minX: normZero(minX),
    maxX: normZero(maxX),
    minY: normZero(minY),
    maxY: normZero(maxY),
  };
}

export function getTagNavigationOrder(
  regions: readonly TagSurfaceRegion[]
): string[] {
  if (regions.length === 0) return [];
  const sorted = [...regions].sort((a, b) => {
    const startA = a.polygonSvg[0]?.y ?? 0;
    const startB = b.polygonSvg[0]?.y ?? 0;
    if (Math.abs(startA - startB) > 1e-6) {
      return startA - startB;
    }
    if (a.depth !== b.depth) {
      return a.depth - b.depth;
    }
    if (Math.abs(a.heightMm - b.heightMm) > 1e-6) {
      return b.heightMm - a.heightMm;
    }
    return a.tag.localeCompare(b.tag, 'ru');
  });

  const order: string[] = [];
  const seen = new Set<string>();
  for (const region of sorted) {
    if (!seen.has(region.tag)) {
      seen.add(region.tag);
      order.push(region.tag);
    }
  }
  return order;
}

export function getAdjacentTagSurface(
  regions: readonly TagSurfaceRegion[],
  currentTag: string | null | undefined,
  delta: -1 | 1
): string | null {
  if (!currentTag) return null;
  const cleaned = sanitizeTag(currentTag);
  if (!cleaned) return null;
  const order = getTagNavigationOrder(regions);
  const idx = order.indexOf(cleaned);
  if (idx === -1) return null;
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= order.length) return null;
  return order[nextIdx];
}

export interface TagSurfaceLabelLayout {
  labelX: number;
  labelCenterY: number;
  textAnchor: 'middle';
  isVisibleInViewport: boolean;
}

function getPolygonHorizontalSpanAtY(
  polygon: readonly Point2D[],
  targetY: number
): [number, number] | null {
  const n = polygon.length;
  if (n < 3) return null;

  let minX = Infinity;
  let maxX = -Infinity;
  const eps = 1e-6;

  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = polygon[j];
    const b = polygon[i];
    const minEdgeY = Math.min(a.y, b.y);
    const maxEdgeY = Math.max(a.y, b.y);
    if (targetY < minEdgeY - eps || targetY > maxEdgeY + eps) continue;

    if (Math.abs(b.y - a.y) < 1e-9) {
      minX = Math.min(minX, a.x, b.x);
      maxX = Math.max(maxX, a.x, b.x);
    } else {
      const t = Math.min(1, Math.max(0, (targetY - a.y) / (b.y - a.y)));
      const ix = a.x + t * (b.x - a.x);
      minX = Math.min(minX, ix);
      maxX = Math.max(maxX, ix);
    }
  }

  return Number.isFinite(minX) ? [minX, maxX] : null;
}

function getPolygonVisibleBoundsInViewport(
  polygon: readonly Point2D[],
  pan: { x: number; y: number },
  safeZoom: number,
  viewportSize: { w: number; h: number }
): { minX: number; maxX: number; minY: number; maxY: number } | null {
  if (polygon.length < 3 || viewportSize.w <= 0 || viewportSize.h <= 0) {
    return null;
  }

  const vLeft = -pan.x / safeZoom;
  const vRight = (viewportSize.w - pan.x) / safeZoom;
  const vTop = -pan.y / safeZoom;
  const vBottom = (viewportSize.h - pan.y) / safeZoom;
  const eps = 1e-6;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let found = false;

  const include = (x: number, y: number) => {
    found = true;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  for (const pt of polygon) {
    if (
      pt.x >= vLeft - eps &&
      pt.x <= vRight + eps &&
      pt.y >= vTop - eps &&
      pt.y <= vBottom + eps
    ) {
      include(
        Math.min(vRight, Math.max(vLeft, pt.x)),
        Math.min(vBottom, Math.max(vTop, pt.y))
      );
    }
  }

  const corners: Point2D[] = [
    { x: vLeft, y: vTop },
    { x: vRight, y: vTop },
    { x: vRight, y: vBottom },
    { x: vLeft, y: vBottom },
  ];
  for (const corner of corners) {
    if (isPointInPolygonEvenOdd(corner, polygon)) {
      include(corner.x, corner.y);
    }
  }

  const n = polygon.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = polygon[j];
    const b = polygon[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;

    if (Math.abs(dx) > 1e-9) {
      for (const vx of [vLeft, vRight]) {
        const t = (vx - a.x) / dx;
        if (t >= -eps && t <= 1 + eps) {
          const iy = a.y + t * dy;
          if (iy >= vTop - eps && iy <= vBottom + eps) {
            include(vx, Math.min(vBottom, Math.max(vTop, iy)));
          }
        }
      }
    }

    if (Math.abs(dy) > 1e-9) {
      for (const vy of [vTop, vBottom]) {
        const t = (vy - a.y) / dy;
        if (t >= -eps && t <= 1 + eps) {
          const ix = a.x + t * dx;
          if (ix >= vLeft - eps && ix <= vRight + eps) {
            include(Math.min(vRight, Math.max(vLeft, ix)), vy);
          }
        }
      }
    }
  }

  if (!found) return null;
  return { minX, maxX, minY, maxY };
}

export function computeTagSurfaceLabelLayout({
  region,
  labelWidthPx,
  labelHeightPx = 16,
  pan,
  zoom,
  viewportSize,
  obstacles = [],
}: {
  region: Pick<TagSurfaceRegion, 'polygonSvg' | 'tag'>;
  labelWidthPx: number;
  labelHeightPx?: number;
  pan: { x: number; y: number };
  zoom: number;
  viewportSize: { w: number; h: number };
  obstacles?: ReadonlyArray<HudRect>;
}): TagSurfaceLabelLayout | null {
  const safeZoom = Math.max(0.01, zoom);
  const visibleBounds = getPolygonVisibleBoundsInViewport(
    region.polygonSvg,
    pan,
    safeZoom,
    viewportSize
  );
  if (!visibleBounds) return null;

  const visLeftPx = pan.x + visibleBounds.minX * safeZoom;
  const visRightPx = pan.x + visibleBounds.maxX * safeZoom;
  const visTopPx = pan.y + visibleBounds.minY * safeZoom;
  const visBottomPx = pan.y + visibleBounds.maxY * safeZoom;

  const padX = 8;
  const padY = 6;
  const viewMinC = Math.min(viewportSize.w / 2, padX + labelWidthPx / 2);
  const viewMaxC = Math.max(
    viewMinC,
    viewportSize.w - padX - labelWidthPx / 2
  );
  const clampX = (x: number) => Math.min(viewMaxC, Math.max(viewMinC, x));

  const viewMinY = Math.min(viewportSize.h / 2, padY + labelHeightPx / 2);
  const viewMaxY = Math.max(
    viewMinY,
    viewportSize.h - padY - labelHeightPx / 2
  );
  const clampY = (y: number) => Math.min(viewMaxY, Math.max(viewMinY, y));

  const yCandidates: number[] = [];
  const pushY = (y: number) => {
    const cy = clampY(y);
    if (!yCandidates.some((existing) => Math.abs(existing - cy) < 1)) {
      yCandidates.push(cy);
    }
  };

  const visSpanY = visBottomPx - visTopPx;
  pushY((visTopPx + visBottomPx) / 2);
  if (visSpanY > labelHeightPx * 1.5) {
    pushY(visTopPx + visSpanY * 0.25);
    pushY(visTopPx + visSpanY * 0.75);
    pushY(visTopPx + labelHeightPx / 2 + 4);
    pushY(visBottomPx - labelHeightPx / 2 - 4);
  }
  for (const obs of obstacles) {
    pushY(obs.top - 6 - labelHeightPx / 2);
    pushY(obs.bottom + 6 + labelHeightPx / 2);
  }

  const getRowContext = (candY: number) => {
    const candSvgY = (candY - pan.y) / safeZoom;
    const spanSvg = getPolygonHorizontalSpanAtY(region.polygonSvg, candSvgY);
    const rowLeftPx = spanSvg ? pan.x + spanSvg[0] * safeZoom : visLeftPx;
    const rowRightPx = spanSvg ? pan.x + spanSvg[1] * safeZoom : visRightPx;
    const rowVisLeft = Math.max(padX, rowLeftPx);
    const rowVisRight = Math.min(viewportSize.w - padX, rowRightPx);
    const rowVisSpan = rowVisRight - rowVisLeft;

    let idealX: number;
    if (rowVisSpan >= labelWidthPx) {
      idealX = (rowVisLeft + rowVisRight) / 2;
    } else if (rowRightPx + 10 + labelWidthPx / 2 <= viewMaxC) {
      idealX = Math.max(viewMinC, rowRightPx + 10 + labelWidthPx / 2);
    } else if (rowLeftPx - 10 - labelWidthPx / 2 >= viewMinC) {
      idealX = Math.min(viewMaxC, rowLeftPx - 10 - labelWidthPx / 2);
    } else {
      idealX = clampX((rowVisLeft + rowVisRight) / 2);
    }

    const top = candY - labelHeightPx / 2;
    const bottom = candY + labelHeightPx / 2;
    const blockedX = obstacles
      .filter((o) => o.bottom + 6 > top && o.top - 6 < bottom)
      .map((o) => [o.left - 6, o.right + 6] as [number, number]);

    return { rowVisLeft, rowVisRight, rowVisSpan, idealX, blockedX };
  };

  let chosenCenterX: number | null = null;
  let chosenCenterY = yCandidates[0] ?? clampY((visTopPx + visBottomPx) / 2);

  // Pass 1: Prefer placing strictly inside the visible surface slice, avoiding obstacles
  for (const candY of yCandidates) {
    if (candY < visTopPx - 2 || candY > visBottomPx + 2) continue;
    const ctx = getRowContext(candY);
    if (ctx.rowVisSpan < labelWidthPx) continue;
    const insideX = pickNearestHorizontalCenter(
      ctx.rowVisLeft,
      ctx.rowVisRight,
      labelWidthPx,
      ctx.idealX,
      ctx.blockedX
    );
    if (insideX !== null) {
      chosenCenterX = insideX;
      chosenCenterY = candY;
      break;
    }
  }

  // Pass 2: Narrow or obstacle-crowded surface — place anywhere unblocked in viewport near ideal X/Y
  if (chosenCenterX === null) {
    for (const candY of yCandidates) {
      const ctx = getRowContext(candY);
      const inViewX = pickNearestHorizontalCenter(
        padX,
        viewportSize.w - padX,
        labelWidthPx,
        ctx.idealX,
        ctx.blockedX
      );
      if (inViewX !== null) {
        chosenCenterX = inViewX;
        chosenCenterY = candY;
        break;
      }
    }
  }

  if (chosenCenterX === null) {
    chosenCenterX = getRowContext(chosenCenterY).idealX;
  }

  return {
    labelX: (chosenCenterX - pan.x) / safeZoom,
    labelCenterY: (chosenCenterY - pan.y) / safeZoom,
    textAnchor: 'middle',
    isVisibleInViewport: true,
  };
}
