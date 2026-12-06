import type { CompiledItemResult, ConstructorElement, Point2D } from './cad-engine';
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
