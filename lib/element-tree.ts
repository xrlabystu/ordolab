import type {
  CompiledItemResult,
  ConstructorElement,
  GroupLevel,
} from './cad-engine';
import {
  sanitizeDatasetKey,
  sanitizeSourceInfo,
  sanitizeTag,
  type LibraryNode,
  type PartCall,
  type PartsDataset,
} from './parts-library';

export { sanitizeDatasetKey };

export const GROUP_LEVEL_META: Record<
  GroupLevel,
  { title: string; shortLabel: string; badge: string; defaultPrefix: string }
> = {
  0: {
    title: 'Базовый элемент',
    shortLabel: 'Баз. элемент',
    badge: 'level: 0',
    defaultPrefix: 'oblom',
  },
  1: {
    title: 'Облом',
    shortLabel: 'Облом',
    badge: 'level: 1',
    defaultPrefix: 'uzel',
  },
  2: {
    title: 'Конструкция',
    shortLabel: 'Конструкция',
    badge: 'level: 2',
    defaultPrefix: 'konstrukciya',
  },
};

export type InsertPositionMode = 'top' | 'bottom' | 'above' | 'below';

export function findElementById(
  list: readonly ConstructorElement[],
  targetId: string | null
): ConstructorElement | undefined {
  if (!targetId) return undefined;
  for (const el of list) {
    if (el.id === targetId) return el;
    if (el.isGroup && el.children) {
      const found = findElementById(el.children, targetId);
      if (found) return found;
    }
  }
  return undefined;
}

export function insertElementInTree(
  list: ConstructorElement[],
  newElement: ConstructorElement,
  mode: InsertPositionMode,
  selectedId: string | null
): ConstructorElement[] {
  if (mode === 'top') {
    return [newElement, ...list];
  }
  if (mode === 'bottom') {
    return [...list, newElement];
  }

  if (selectedId) {
    const tryInsert = (
      items: ConstructorElement[]
    ): { next: ConstructorElement[]; inserted: boolean } => {
      for (let i = 0; i < items.length; i++) {
        const curr = items[i];
        if (curr.id === selectedId) {
          const copy = [...items];
          copy.splice(mode === 'above' ? i : i + 1, 0, newElement);
          return { next: copy, inserted: true };
        }
        if (curr.isGroup && curr.children) {
          const res = tryInsert(curr.children);
          if (res.inserted) {
            const copy = [...items];
            copy[i] = { ...curr, children: res.next };
            return { next: copy, inserted: true };
          }
        }
      }
      return { next: items, inserted: false };
    };

    const result = tryInsert(list);
    if (result.inserted) return result.next;
  }

  return mode === 'above' ? [newElement, ...list] : [...list, newElement];
}

export function findParentId(
  list: ConstructorElement[],
  targetId: string,
  currentParent: string | null = null
): string | null | undefined {
  for (const el of list) {
    if (el.id === targetId) return currentParent;
    if (el.isGroup && el.children) {
      const found = findParentId(el.children, targetId, el.id);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

export function getLeafIdsInOrder(list: ConstructorElement[]): string[] {
  const out: string[] = [];
  for (const el of list) {
    if (el.isGroup && el.children) {
      out.push(...getLeafIdsInOrder(el.children));
    } else {
      out.push(el.id);
    }
  }
  return out;
}

export function getVisibleElementIdsInOrder(
  list: ConstructorElement[]
): string[] {
  const out: string[] = [];
  for (const el of list) {
    out.push(el.id);
    if (el.isGroup && !el.collapsed && el.children) {
      out.push(...getVisibleElementIdsInOrder(el.children));
    }
  }
  return out;
}

export function getAllElementIdsInOrder(list: ConstructorElement[]): string[] {
  const out: string[] = [];
  for (const el of list) {
    out.push(el.id);
    if (el.isGroup && el.children) {
      out.push(...getAllElementIdsInOrder(el.children));
    }
  }
  return out;
}

function getSiblingListByParentId(
  list: ConstructorElement[],
  parentId: string | null
): ConstructorElement[] | undefined {
  if (parentId === null) return list;
  for (const el of list) {
    if (el.id === parentId && el.isGroup && el.children) {
      return el.children;
    }
    if (el.isGroup && el.children) {
      const found = getSiblingListByParentId(el.children, parentId);
      if (found) return found;
    }
  }
  return undefined;
}

export function getRangeSelectionIds(
  list: ConstructorElement[],
  anchorId: string,
  targetId: string
): string[] {
  if (anchorId === targetId) return [targetId];

  const anchorParent = findParentId(list, anchorId);
  const targetParent = findParentId(list, targetId);

  if (anchorParent !== undefined && anchorParent === targetParent) {
    const siblings = getSiblingListByParentId(list, anchorParent);
    if (siblings) {
      const idxA = siblings.findIndex((el) => el.id === anchorId);
      const idxB = siblings.findIndex((el) => el.id === targetId);
      if (idxA !== -1 && idxB !== -1) {
        const start = Math.min(idxA, idxB);
        const end = Math.max(idxA, idxB);
        return siblings.slice(start, end + 1).map((el) => el.id);
      }
    }
  }

  const leafIds = getLeafIdsInOrder(list);
  const leafIdxA = leafIds.indexOf(anchorId);
  const leafIdxB = leafIds.indexOf(targetId);
  if (leafIdxA !== -1 && leafIdxB !== -1) {
    const start = Math.min(leafIdxA, leafIdxB);
    const end = Math.max(leafIdxA, leafIdxB);
    return leafIds.slice(start, end + 1);
  }

  return [targetId];
}

export function countLeafElements(list: ConstructorElement[]): number {
  let count = 0;
  for (const el of list) {
    if (el.isGroup && el.children) {
      count += countLeafElements(el.children);
    } else {
      count += 1;
    }
  }
  return count;
}

export function hasAnyGroups(list: ConstructorElement[]): boolean {
  for (const el of list) {
    if (el.isGroup) return true;
  }
  return false;
}

export function areAllGroupsCollapsed(list: ConstructorElement[]): boolean {
  let sawGroup = false;
  const walk = (items: ConstructorElement[]): boolean => {
    for (const el of items) {
      if (el.isGroup) {
        sawGroup = true;
        if (!el.collapsed) return false;
        if (el.children && !walk(el.children)) return false;
      }
    }
    return true;
  };
  return walk(list) && sawGroup;
}

export function setAllGroupsCollapsed(
  list: ConstructorElement[],
  collapsed: boolean
): ConstructorElement[] {
  return list.map((el) =>
    el.isGroup
      ? {
          ...el,
          collapsed,
          children: el.children
            ? setAllGroupsCollapsed(el.children, collapsed)
            : [],
        }
      : el
  );
}

export function collectUsedTags(list: ConstructorElement[]): string[] {
  const seen = new Set<string>();
  const walk = (items: ConstructorElement[]) => {
    for (const el of items) {
      const cleaned = sanitizeTag(el.tag);
      if (cleaned) seen.add(cleaned);
      if (el.isGroup && el.children) {
        walk(el.children);
      }
    }
  };
  walk(list);
  return Array.from(seen);
}

export function elementOrDescendantMatchesTag(
  el: ConstructorElement,
  tag: string
): boolean {
  if (sanitizeTag(el.tag) === tag) return true;
  if (el.isGroup && el.children) {
    return el.children.some((child) => elementOrDescendantMatchesTag(child, tag));
  }
  return false;
}

export function updateElementInTree(
  list: ConstructorElement[],
  id: string,
  updater: (el: ConstructorElement) => ConstructorElement
): ConstructorElement[] {
  return list.map((el) => {
    if (el.id === id) return updater(el);
    if (el.isGroup && el.children) {
      return {
        ...el,
        children: updateElementInTree(el.children, id, updater),
      };
    }
    return el;
  });
}

export function removeElementFromTree(
  list: ConstructorElement[],
  id: string
): ConstructorElement[] {
  return list
    .filter((el) => el.id !== id)
    .map((el) =>
      el.isGroup && el.children
        ? { ...el, children: removeElementFromTree(el.children, id) }
        : el
    );
}

export function removeElementsFromTree(
  list: ConstructorElement[],
  ids: Set<string>
): ConstructorElement[] {
  const out: ConstructorElement[] = [];
  for (const el of list) {
    if (ids.has(el.id)) continue;
    if (el.isGroup && el.children) {
      const nextChildren = removeElementsFromTree(el.children, ids);
      if (el.children.length > 0 && nextChildren.length === 0) {
        continue;
      }
      out.push({ ...el, children: nextChildren });
    } else {
      out.push(el);
    }
  }
  return out;
}

export function moveElementInList(
  list: ConstructorElement[],
  parentId: string | null,
  index: number,
  delta: -1 | 1
): ConstructorElement[] {
  if (parentId === null) {
    const target = index + delta;
    if (target < 0 || target >= list.length) return list;
    const copy = [...list];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    return copy;
  }
  return list.map((el) =>
    el.id === parentId && el.isGroup && el.children
      ? {
          ...el,
          children: moveElementInList(el.children, null, index, delta),
        }
      : el.isGroup && el.children
        ? {
            ...el,
            children: moveElementInList(el.children, parentId, index, delta),
          }
        : el
  );
}

export function reorderInList(
  list: ConstructorElement[],
  parentId: string | null,
  fromIndex: number,
  toIndex: number
): ConstructorElement[] {
  if (fromIndex === toIndex) return list;
  if (parentId === null) {
    if (
      fromIndex < 0 ||
      fromIndex >= list.length ||
      toIndex < 0 ||
      toIndex >= list.length
    ) {
      return list;
    }
    const copy = [...list];
    const [moved] = copy.splice(fromIndex, 1);
    copy.splice(toIndex, 0, moved);
    return copy;
  }
  return list.map((el) =>
    el.id === parentId && el.isGroup && el.children
      ? {
          ...el,
          children: reorderInList(el.children, null, fromIndex, toIndex),
        }
      : el.isGroup && el.children
        ? {
            ...el,
            children: reorderInList(el.children, parentId, fromIndex, toIndex),
          }
        : el
  );
}

export function deepCloneElement(
  el: ConstructorElement,
  makeId: () => string
): ConstructorElement {
  const cleanedTag = sanitizeTag(el.tag);
  return {
    ...el,
    id: makeId(),
    libraryKey: undefined,
    args: { ...el.args },
    ...(cleanedTag ? { tag: cleanedTag } : {}),
    ...(el.source ? { source: sanitizeSourceInfo(el.source) } : {}),
    children: el.children
      ? el.children.map((child) => deepCloneElement(child, makeId))
      : undefined,
  };
}

export function duplicateElementInList(
  list: ConstructorElement[],
  parentId: string | null,
  index: number,
  makeId: () => string
): ConstructorElement[] {
  if (parentId === null) {
    const source = list[index];
    if (!source) return list;
    const copy = [...list];
    copy.splice(index + 1, 0, deepCloneElement(source, makeId));
    return copy;
  }
  return list.map((el) =>
    el.id === parentId && el.isGroup && el.children
      ? {
          ...el,
          children: duplicateElementInList(el.children, null, index, makeId),
        }
      : el.isGroup && el.children
        ? {
            ...el,
            children: duplicateElementInList(
              el.children,
              parentId,
              index,
              makeId
            ),
          }
        : el
  );
}

export function ungroupInTree(
  list: ConstructorElement[],
  groupId: string
): ConstructorElement[] {
  const out: ConstructorElement[] = [];
  for (const el of list) {
    if (el.id === groupId && el.isGroup) {
      out.push(...(el.children ?? []));
    } else if (el.isGroup && el.children) {
      out.push({ ...el, children: ungroupInTree(el.children, groupId) });
    } else {
      out.push(el);
    }
  }
  return out;
}

export function groupSiblingsInTree(
  list: ConstructorElement[],
  parentId: string | null,
  selectedIds: string[],
  groupLevel: GroupLevel,
  label: string,
  makeId: () => string
): ConstructorElement[] {
  const selectedSet = new Set(selectedIds);
  if (selectedSet.size === 0) return list;

  if (parentId === null) {
    const firstIdx = list.findIndex((el) => selectedSet.has(el.id));
    if (firstIdx === -1) return list;

    const picked = list.filter((el) => selectedSet.has(el.id));
    const groupId = makeId();
    const cleanKey = sanitizeDatasetKey(
      label,
      `${GROUP_LEVEL_META[groupLevel].defaultPrefix}_${groupId.slice(-4)}`
    );

    const groupNode: ConstructorElement = {
      id: groupId,
      name: cleanKey,
      label: label.trim() || `${GROUP_LEVEL_META[groupLevel].title}`,
      args: { part: 'part' },
      isGroup: true,
      groupLevel,
      collapsed: false,
      children: picked,
    };

    const next: ConstructorElement[] = [];
    let inserted = false;
    for (let i = 0; i < list.length; i++) {
      if (i === firstIdx && !inserted) {
        next.push(groupNode);
        inserted = true;
      }
      if (!selectedSet.has(list[i].id)) {
        next.push(list[i]);
      }
    }
    return next;
  }

  return list.map((el) =>
    el.id === parentId && el.isGroup && el.children
      ? {
          ...el,
          children: groupSiblingsInTree(
            el.children,
            null,
            selectedIds,
            groupLevel,
            label,
            makeId
          ),
        }
      : el.isGroup && el.children
        ? {
            ...el,
            children: groupSiblingsInTree(
              el.children,
              parentId,
              selectedIds,
              groupLevel,
              label,
              makeId
            ),
          }
        : el
  );
}

export interface FlattenedCompiledLeaf {
  leaf: CompiledItemResult;
  ancestorIds: string[];
}

export function flattenCompiledLeaves(
  items: readonly CompiledItemResult[],
  ancestors: string[] = []
): FlattenedCompiledLeaf[] {
  const out: FlattenedCompiledLeaf[] = [];
  for (const item of items) {
    if (item.isGroup && item.children) {
      out.push(
        ...flattenCompiledLeaves(item.children, [...ancestors, item.instanceId])
      );
    } else {
      out.push({ leaf: item, ancestorIds: ancestors });
    }
  }
  return out;
}

const BUILTIN_PRIMITIVE_KEYS = new Set([
  'line',
  'quart_arc',
  'relo_part',
  'spec_arc',
  'column',
]);

function collectLeafNames(
  elements: ConstructorElement[],
  target: Set<string>
): void {
  for (const el of elements) {
    if (el.isGroup && el.children) {
      collectLeafNames(el.children, target);
    } else if (el.name) {
      target.add(el.name);
    }
  }
}

export function serializeElementsToPartsJson(
  elements: ConstructorElement[],
  rootKey: string,
  rootLabel?: string,
  dataset?: PartsDataset,
  options?: {
    skipSingleGroupWrapper?: boolean;
    reservedKeys?: Iterable<string>;
    reuseExistingLibraryKeys?: boolean;
  }
): PartsDataset {
  const nodes: PartsDataset = {};
  const usedKeys = new Set<string>(BUILTIN_PRIMITIVE_KEYS);
  const allocatedInCall = new Set<string>();
  if (options?.reservedKeys) {
    for (const k of options.reservedKeys) {
      usedKeys.add(k);
    }
  }
  collectLeafNames(elements, usedKeys);

  const shouldSkipWrapper =
    Boolean(options?.skipSingleGroupWrapper) &&
    elements.length === 1 &&
    Boolean(elements[0]?.isGroup && elements[0]?.children);

  if (!shouldSkipWrapper) {
    usedKeys.add(rootKey);
    allocatedInCall.add(rootKey);
  }

  const serializeList = (list: ConstructorElement[]): PartCall[] => {
    const calls: PartCall[] = [];
    for (const el of list) {
      if (el.isGroup && el.children) {
        let key: string;
        if (
          options?.reuseExistingLibraryKeys &&
          el.libraryKey &&
          dataset &&
          el.libraryKey in dataset &&
          !allocatedInCall.has(el.libraryKey) &&
          !BUILTIN_PRIMITIVE_KEYS.has(el.libraryKey)
        ) {
          key = el.libraryKey;
        } else {
          const preferredBase = el.label || el.name;
          const baseKey = sanitizeDatasetKey(
            preferredBase,
            `${GROUP_LEVEL_META[el.groupLevel ?? 1].defaultPrefix}_${el.id.slice(-4)}`
          );
          key = baseKey;
          let suffix = 2;
          while (usedKeys.has(key)) {
            key = `${baseKey}_${suffix++}`;
          }
        }
        // Reserve key before recursing so nested/sibling groups never collide or self-reference
        usedKeys.add(key);
        allocatedInCall.add(key);

        const childParts = serializeList(el.children);
        const cleanedSource = sanitizeSourceInfo(el.source);
        const cleanedGroupTag = sanitizeTag(el.tag);
        const nodeDef: LibraryNode = {
          level: el.groupLevel ?? 1,
          label: el.label || el.name,
          ...(cleanedGroupTag ? { tag: cleanedGroupTag } : {}),
          ...(cleanedSource ? { source: cleanedSource } : {}),
          args: ['part'],
          parts: childParts,
        };
        nodes[key] = nodeDef;
        calls.push({ name: key, args: { part: 'part' } });
      } else {
        const cleanedLeafSource = sanitizeSourceInfo(el.source);
        const cleanedLeafTag = sanitizeTag(el.tag);
        calls.push({
          name: el.name,
          args: el.args,
          ...(cleanedLeafTag ? { tag: cleanedLeafTag } : {}),
          ...(cleanedLeafSource ? { source: cleanedLeafSource } : {}),
        });
      }
    }
    return calls;
  };

  const rootParts = serializeList(elements);
  if (shouldSkipWrapper) {
    return nodes;
  }

  const maxChildLevel = elements.reduce((acc, el) => {
    const lvl = el.isGroup
      ? (el.groupLevel ?? 1)
      : (dataset?.[el.name]?.level ?? 0);
    return Math.max(acc, lvl);
  }, 0);
  const hasComposite = elements.some(
    (el) => el.isGroup || (dataset?.[el.name]?.level ?? 0) >= 1
  );

  nodes[rootKey] = {
    level: hasComposite ? maxChildLevel + 1 : 1,
    ...(rootLabel ? { label: rootLabel } : {}),
    args: ['part'],
    parts: rootParts,
  };

  return nodes;
}

export interface DrawingAnchorExportSettings {
  startXParts: number;
  startXMm: number;
  elementId: string | null;
  elementName: string | null;
  edge: 'start' | 'end' | null;
  stopIndex: number | null;
  leafIndex: number | null;
  xMm: number;
  yMm: number;
  offsetFromTopMm: number;
  offsetFromTopParts: number;
}

export interface DrawingExportSettings {
  moduleParts: 12 | 18;
  partMm: number;
  moduleMm: number;
  scaleSizeTarget: 'part' | 'module';
  anchorPoint: DrawingAnchorExportSettings;
}

export type DrawingExportPayload = PartsDataset & {
  drawingSettings?: DrawingExportSettings;
};

export function buildDrawingExportPayload(
  elements: ConstructorElement[],
  rootKey: string,
  rootLabel: string | undefined,
  dataset: PartsDataset | undefined,
  settings: DrawingExportSettings,
  options?: {
    skipSingleGroupWrapper?: boolean;
    reservedKeys?: Iterable<string>;
    reuseExistingLibraryKeys?: boolean;
  }
): DrawingExportPayload {
  const safeRootKey = rootKey === 'drawingSettings' ? 'custom_profile' : rootKey;
  const reservedKeys = ['drawingSettings', ...(options?.reservedKeys ?? [])];
  const nodes = serializeElementsToPartsJson(
    elements,
    safeRootKey,
    rootLabel,
    dataset,
    {
      ...options,
      reservedKeys,
    }
  );
  return {
    drawingSettings: settings,
    ...nodes,
  } as DrawingExportPayload;
}

export function serializeGroupForLibrary(
  group: ConstructorElement,
  existingDataset: PartsDataset
): { rootKey: string; entries: PartsDataset } {
  let rootKey: string;
  if (
    group.libraryKey &&
    group.libraryKey in existingDataset &&
    !BUILTIN_PRIMITIVE_KEYS.has(group.libraryKey)
  ) {
    rootKey = group.libraryKey;
  } else {
    const baseKey = sanitizeDatasetKey(
      group.label || group.name,
      `${GROUP_LEVEL_META[group.groupLevel ?? 1].defaultPrefix}_${group.id.slice(-4)}`
    );
    rootKey = baseKey;
    let suffix = 2;
    while (rootKey in existingDataset || BUILTIN_PRIMITIVE_KEYS.has(rootKey)) {
      rootKey = `${baseKey}_${suffix++}`;
    }
  }
  const entries = serializeElementsToPartsJson(
    group.children ?? [],
    rootKey,
    group.label || group.name,
    existingDataset,
    {
      skipSingleGroupWrapper: false,
      reservedKeys: Object.keys(existingDataset),
      reuseExistingLibraryKeys: true,
    }
  );
  const cleanedGroupSource = sanitizeSourceInfo(group.source);
  const cleanedGroupTag = sanitizeTag(group.tag);
  entries[rootKey] = {
    ...entries[rootKey],
    level: group.groupLevel ?? 1,
    label: group.label || group.name,
    ...(cleanedGroupTag ? { tag: cleanedGroupTag } : {}),
    ...(cleanedGroupSource ? { source: cleanedGroupSource } : {}),
  };
  return { rootKey, entries };
}

function clearTagsRecursively(node: ConstructorElement): ConstructorElement {
  const copy: ConstructorElement = { ...node };
  delete copy.tag;
  if (copy.isGroup && copy.children) {
    copy.children = copy.children.map(clearTagsRecursively);
  }
  return copy;
}

function isSubtreeFullyTargeted(
  node: ConstructorElement,
  targetSet: ReadonlySet<string>
): boolean {
  if (targetSet.has(node.id)) return true;
  if (node.isGroup && node.children && node.children.length > 0) {
    return node.children.every((child) => isSubtreeFullyTargeted(child, targetSet));
  }
  return false;
}

export function applyTagToSelectedElements(
  elements: readonly ConstructorElement[],
  selectedIds: readonly string[],
  rawTag: string
): ConstructorElement[] {
  if (selectedIds.length === 0) return [...elements];
  const targetSet = new Set(selectedIds);
  const cleaned = sanitizeTag(rawTag);

  const patch = (list: readonly ConstructorElement[]): ConstructorElement[] =>
    list.map((item) => {
      if (targetSet.has(item.id)) {
        const copy: ConstructorElement = { ...item };
        if (cleaned) {
          copy.tag = cleaned;
        } else {
          delete copy.tag;
        }
        if (copy.isGroup && copy.children) {
          copy.children = copy.children.map(clearTagsRecursively);
        }
        return copy;
      }

      if (item.isGroup && item.children) {
        const nextChildren = patch(item.children);
        const copy: ConstructorElement = {
          ...item,
          children: nextChildren,
        };
        if (
          copy.tag &&
          item.children.length > 0 &&
          item.children.every((child) => isSubtreeFullyTargeted(child, targetSet)) &&
          sanitizeTag(copy.tag) !== cleaned
        ) {
          delete copy.tag;
        }
        return copy;
      }

      return item;
    });

  return patch(elements);
}

