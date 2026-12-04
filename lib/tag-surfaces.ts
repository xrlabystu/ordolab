import type { CompiledItemResult, ConstructorElement } from './cad-engine';
import { flattenCompiledLeaves } from './element-tree';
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

function resolveEffectiveLeafTag(
  leafId: string,
  ancestorIds: readonly string[],
  tagById: ReadonlyMap<string, string>
): string | null {
  const direct = tagById.get(leafId);
  if (direct) return direct;
  for (let i = ancestorIds.length - 1; i >= 0; i--) {
    const ancestorTag = tagById.get(ancestorIds[i]);
    if (ancestorTag) return ancestorTag;
  }
  return null;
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
  const regions: TagSurfaceRegion[] = [];

  let currentTag: string | null = null;
  let currentLeaves: CompiledItemResult[] = [];

  const flush = () => {
    if (!currentTag || currentLeaves.length === 0) {
      currentTag = null;
      currentLeaves = [];
      return;
    }
    const svgPath = buildTagSurfaceSvgPath(currentLeaves);
    if (svgPath) {
      const color =
        colorMap.get(currentTag) ??
        TAG_SURFACE_PALETTE[hashTag(currentTag) % TAG_SURFACE_PALETTE.length];
      const startY = currentLeaves[0].start.y;
      const endY = currentLeaves[currentLeaves.length - 1].end.y;
      regions.push({
        id: `tag-surface-${regions.length}-${currentTag}`,
        tag: currentTag,
        color,
        svgPath,
        elementIds: currentLeaves.map((l) => l.instanceId),
        leafCount: currentLeaves.length,
        heightMm: startY - endY,
      });
    }
    currentTag = null;
    currentLeaves = [];
  };

  for (const { leaf, ancestorIds } of leaves) {
    const effectiveTag = resolveEffectiveLeafTag(
      leaf.instanceId,
      ancestorIds,
      tagById
    );
    if (!effectiveTag) {
      flush();
      continue;
    }
    if (effectiveTag !== currentTag) {
      flush();
      currentTag = effectiveTag;
    }
    currentLeaves.push(leaf);
  }
  flush();

  return regions;
}
