import {
  DXFBuilder,
  type CompiledItemResult,
  type ConstructorElement,
  type Point2D,
} from './cad-engine';
import {
  findElementById,
  flattenCompiledLeaves,
  flattenElementLeaves,
} from './element-tree';
import type { LibraryAnchorSettings, PartsDataset } from './parts-library';

export interface DrawingAnchorRef {
  elementId: string;
  edge: 'start' | 'end';
}

export interface AnchorStop {
  elementId: string;
  edge: 'start' | 'end';
  name: string;
  point: Point2D;
  index: number;
  leafIndex: number;
}

function findFirstLeafElement(
  elements: readonly ConstructorElement[]
): ConstructorElement | null {
  for (const el of elements) {
    if (el.isGroup && el.children && el.children.length > 0) {
      const inner = findFirstLeafElement(el.children);
      if (inner) return inner;
    } else {
      return el;
    }
  }
  return null;
}

function flattenElementLeafIds(
  elements: readonly ConstructorElement[],
  out: string[] = []
): string[] {
  for (const el of elements) {
    if (el.isGroup && el.children && el.children.length > 0) {
      flattenElementLeafIds(el.children, out);
    } else {
      out.push(el.id);
    }
  }
  return out;
}

export function getDefaultAnchorRef(
  elements: readonly ConstructorElement[]
): DrawingAnchorRef | null {
  const firstLeaf = findFirstLeafElement(elements);
  if (!firstLeaf) return null;
  return { elementId: firstLeaf.id, edge: 'start' };
}

export function resolveAnchorRefForElements(
  elements: readonly ConstructorElement[],
  anchorRef: DrawingAnchorRef | null | undefined
): DrawingAnchorRef | null {
  if (anchorRef && findElementById(elements, anchorRef.elementId)) {
    return anchorRef;
  }
  return getDefaultAnchorRef(elements);
}

export function resolveAnchorAfterRemoval(
  prevElements: readonly ConstructorElement[],
  nextElements: readonly ConstructorElement[],
  prevAnchor: DrawingAnchorRef | null | undefined
): DrawingAnchorRef | null {
  if (nextElements.length === 0) return null;
  if (prevAnchor && findElementById(nextElements, prevAnchor.elementId)) {
    return prevAnchor;
  }
  if (!prevAnchor) {
    return getDefaultAnchorRef(nextElements);
  }

  const prevLeafIds = flattenElementLeafIds(prevElements);
  const nextLeafSet = new Set(flattenElementLeafIds(nextElements));
  const oldIdx = prevLeafIds.indexOf(prevAnchor.elementId);

  if (oldIdx >= 0) {
    if (prevAnchor.edge === 'end') {
      for (let i = oldIdx + 1; i < prevLeafIds.length; i++) {
        if (nextLeafSet.has(prevLeafIds[i])) {
          return { elementId: prevLeafIds[i], edge: 'start' };
        }
      }
      for (let i = oldIdx - 1; i >= 0; i--) {
        if (nextLeafSet.has(prevLeafIds[i])) {
          return { elementId: prevLeafIds[i], edge: 'end' };
        }
      }
    } else {
      for (let i = oldIdx + 1; i < prevLeafIds.length; i++) {
        if (nextLeafSet.has(prevLeafIds[i])) {
          return { elementId: prevLeafIds[i], edge: 'start' };
        }
      }
      for (let i = oldIdx - 1; i >= 0; i--) {
        if (nextLeafSet.has(prevLeafIds[i])) {
          return { elementId: prevLeafIds[i], edge: 'end' };
        }
      }
    }
  }

  return getDefaultAnchorRef(nextElements);
}

export function findCompiledItemById(
  items: readonly CompiledItemResult[],
  targetId: string | null | undefined
): CompiledItemResult | null {
  if (!targetId) return null;
  for (const item of items) {
    if (item.instanceId === targetId) return item;
    if (item.children) {
      const found = findCompiledItemById(item.children, targetId);
      if (found) return found;
    }
  }
  return null;
}

export function findCompiledAnchorPoint(
  compiledItems: readonly CompiledItemResult[],
  anchorRef: DrawingAnchorRef | null | undefined
): Point2D | null {
  if (!anchorRef) return null;
  const item = findCompiledItemById(compiledItems, anchorRef.elementId);
  if (!item) return null;
  return anchorRef.edge === 'end' ? { ...item.end } : { ...item.start };
}

export function collectAnchorStops(
  compiledItems: readonly CompiledItemResult[]
): AnchorStop[] {
  const leaves = flattenCompiledLeaves(compiledItems);
  if (leaves.length === 0) return [];

  const stops: AnchorStop[] = [
    {
      elementId: leaves[0].leaf.instanceId,
      edge: 'start',
      name: leaves[0].leaf.name,
      point: { ...leaves[0].leaf.start },
      index: 0,
      leafIndex: 0,
    },
  ];

  for (let i = 0; i < leaves.length; i++) {
    const leaf = leaves[i].leaf;
    stops.push({
      elementId: leaf.instanceId,
      edge: 'end',
      name: leaf.name,
      point: { ...leaf.end },
      index: i + 1,
      leafIndex: i,
    });
  }

  return stops;
}

export function resolveAnchorStopIndex(
  compiledItems: readonly CompiledItemResult[],
  anchorRef: DrawingAnchorRef | null | undefined
): number {
  const stops = collectAnchorStops(compiledItems);
  if (stops.length === 0) return -1;
  if (!anchorRef) return 0;

  // Direct match on stop (first leaf start or any leaf end)
  const directIdx = stops.findIndex(
    (s) => s.elementId === anchorRef.elementId && s.edge === anchorRef.edge
  );
  if (directIdx >= 0) return directIdx;

  // Match leaf start for leaf i > 0 (coincides with stop i)
  const leaves = flattenCompiledLeaves(compiledItems);
  if (anchorRef.edge === 'start') {
    const leafIdx = leaves.findIndex(
      (l) => l.leaf.instanceId === anchorRef.elementId
    );
    if (leafIdx >= 0) {
      return leafIdx;
    }
  }

  // Fallback for group IDs: match coordinates of group's start or end
  const compiledNode = findCompiledItemById(compiledItems, anchorRef.elementId);
  if (compiledNode) {
    const targetPt =
      anchorRef.edge === 'end' ? compiledNode.end : compiledNode.start;
    const coordIdx = stops.findIndex(
      (s) => Math.hypot(s.point.x - targetPt.x, s.point.y - targetPt.y) < 1e-4
    );
    if (coordIdx >= 0) return coordIdx;
  }

  return 0;
}

export function resolveAnchorStop(
  compiledItems: readonly CompiledItemResult[],
  anchorRef: DrawingAnchorRef | null | undefined
): AnchorStop | null {
  const stops = collectAnchorStops(compiledItems);
  if (stops.length === 0) return null;
  const idx = resolveAnchorStopIndex(compiledItems, anchorRef);
  return idx >= 0 ? stops[idx] : stops[0];
}

export function stepAnchorStop(
  compiledItems: readonly CompiledItemResult[],
  currentAnchor: DrawingAnchorRef | null | undefined,
  delta: -1 | 1
): AnchorStop | null {
  const stops = collectAnchorStops(compiledItems);
  if (stops.length === 0) return null;

  const currentIdx = resolveAnchorStopIndex(compiledItems, currentAnchor);
  if (currentIdx < 0) return null;

  const currentPt = stops[currentIdx].point;
  let nextIdx = currentIdx + delta;

  while (nextIdx >= 0 && nextIdx < stops.length) {
    const candidate = stops[nextIdx];
    const dist = Math.hypot(
      candidate.point.x - currentPt.x,
      candidate.point.y - currentPt.y
    );
    if (dist > 1e-5) {
      return candidate;
    }
    nextIdx += delta;
  }

  // If remaining stops share exact coordinates (zero-length tail), still step 1 stop if possible
  const fallbackIdx = currentIdx + delta;
  if (fallbackIdx >= 0 && fallbackIdx < stops.length) {
    return stops[fallbackIdx];
  }
  return null;
}

export function computePanForStationaryAnchor({
  pan,
  zoom,
  prevAnchorPoint,
  nextAnchorX,
}: {
  pan: { x: number; y: number };
  zoom: number;
  prevAnchorPoint: Point2D;
  nextAnchorX: number;
}): { x: number; y: number } {
  const safeZoom = Math.max(0.01, zoom);
  return {
    x: pan.x + (prevAnchorPoint.x - nextAnchorX) * safeZoom,
    y: pan.y - prevAnchorPoint.y * safeZoom,
  };
}

export function resolveAnchorFromDrawingSettings(
  elements: readonly ConstructorElement[],
  dataset: PartsDataset,
  anchorSettings: LibraryAnchorSettings | null | undefined
): DrawingAnchorRef | null {
  if (elements.length === 0) return null;
  if (!anchorSettings) return getDefaultAnchorRef(elements);

  const leaves = flattenElementLeaves(elements);
  if (leaves.length === 0) return getDefaultAnchorRef(elements);

  const preferredEdge: 'start' | 'end' =
    anchorSettings.edge === 'end' ? 'end' : 'start';

  // 1. Exact leafIndex match (+ optional elementName verification)
  if (
    typeof anchorSettings.leafIndex === 'number' &&
    Number.isInteger(anchorSettings.leafIndex) &&
    anchorSettings.leafIndex >= 0 &&
    anchorSettings.leafIndex < leaves.length
  ) {
    const leaf = leaves[anchorSettings.leafIndex];
    if (!anchorSettings.elementName || leaf.name === anchorSettings.elementName) {
      return { elementId: leaf.id, edge: preferredEdge };
    }
  }

  // 2. Compile probe at part = 1 to resolve by stopIndex, offsetFromTopParts, or elementName
  const probe = new DXFBuilder(dataset).compileProfile([...elements], {
    partMm: 1,
    startXParts: 0,
    close: false,
  });
  const stops = collectAnchorStops(probe.items);
  if (stops.length === 0) return getDefaultAnchorRef(elements);

  if (
    typeof anchorSettings.stopIndex === 'number' &&
    Number.isInteger(anchorSettings.stopIndex) &&
    anchorSettings.stopIndex >= 0 &&
    anchorSettings.stopIndex < stops.length
  ) {
    const stop = stops[anchorSettings.stopIndex];
    if (!anchorSettings.elementName || stop.name === anchorSettings.elementName) {
      return { elementId: stop.elementId, edge: stop.edge };
    }
  }

  if (
    typeof anchorSettings.offsetFromTopParts === 'number' &&
    Number.isFinite(anchorSettings.offsetFromTopParts)
  ) {
    const targetOffset = anchorSettings.offsetFromTopParts;
    let bestStop: AnchorStop | null = null;
    let bestScore = Infinity;

    for (const stop of stops) {
      const stopOffset = probe.startPoint.y - stop.point.y;
      const dist = Math.abs(stopOffset - targetOffset);
      const namePenalty =
        anchorSettings.elementName && stop.name !== anchorSettings.elementName
          ? 0.01
          : 0;
      const edgePenalty =
        anchorSettings.edge && stop.edge !== anchorSettings.edge ? 0.005 : 0;
      const score = dist + namePenalty + edgePenalty;
      if (score < bestScore) {
        bestScore = score;
        bestStop = stop;
      }
    }

    if (bestStop) {
      return { elementId: bestStop.elementId, edge: bestStop.edge };
    }
  }

  if (anchorSettings.elementName) {
    const byNameAndEdge = stops.find(
      (s) =>
        s.name === anchorSettings.elementName &&
        (!anchorSettings.edge || s.edge === anchorSettings.edge)
    );
    if (byNameAndEdge) {
      return { elementId: byNameAndEdge.elementId, edge: byNameAndEdge.edge };
    }
    const byLeafName = leaves.find((l) => l.name === anchorSettings.elementName);
    if (byLeafName) {
      return { elementId: byLeafName.id, edge: preferredEdge };
    }
  }

  return getDefaultAnchorRef(elements);
}

