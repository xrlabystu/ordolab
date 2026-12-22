'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ThreeDSessionState } from '@/components/CadSessionProvider';

const MAX_3D_HISTORY_STEPS = 50;
const COALESCE_MS = 600;

/**
 * Extracts only the geometry/model-affecting slice of ThreeDSessionState so
 * Undo/Redo ignores pure camera moves, HUD toggles, and lighting sliders.
 */
type ThreeDGeometrySnapshot = Pick<
  ThreeDSessionState,
  | 'operator'
  | 'selectedAssemblyId'
  | 'extrude'
  | 'sweep'
  | 'revolve'
  | 'loft'
  | 'hybrid'
  | 'square'
  | 'pediment'
  | 'opening'
>;

function pickGeometrySnapshot(state: ThreeDSessionState): ThreeDGeometrySnapshot {
  return {
    operator: state.operator,
    selectedAssemblyId: state.selectedAssemblyId,
    extrude: state.extrude,
    sweep: state.sweep,
    revolve: state.revolve,
    loft: state.loft,
    hybrid: state.hybrid,
    square: state.square,
    pediment: state.pediment,
    opening: state.opening,
  };
}

function cloneSnapshot<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function snapshotsEqual(
  a: ThreeDGeometrySnapshot,
  b: ThreeDGeometrySnapshot
): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

interface HistoryEntry {
  snapshot: ThreeDGeometrySnapshot;
  label: string;
}

export interface ThreeDHistoryOptions {
  label?: string;
  immediate?: boolean;
  /** Skip pushing to undo stack (for pure UI/camera/lighting updates) */
  skipHistory?: boolean;
}

export function inferThreeDChangeLabel(
  prev: ThreeDSessionState,
  next: ThreeDSessionState
): string | null {
  if (prev.selectedAssemblyId !== next.selectedAssemblyId) {
    return 'Смена профиля';
  }
  if (prev.operator !== next.operator) {
    return 'Смена 3D-оператора';
  }
  if (prev.sweep.compositionPaths.length > next.sweep.compositionPaths.length) {
    return 'Удаление пути';
  }
  if (prev.sweep.compositionPaths.length < next.sweep.compositionPaths.length) {
    return 'Добавление пути';
  }
  if (prev.sweep.primaryPathHidden !== next.sweep.primaryPathHidden) {
    return next.sweep.primaryPathHidden ? 'Удаление пути' : 'Восстановление пути';
  }
  if (
    prev.sweep.pathKind !== next.sweep.pathKind ||
    prev.sweep.compositionName !== next.sweep.compositionName
  ) {
    return 'Импорт/смена пути';
  }
  const prevPaths = prev.sweep.compositionPaths;
  const nextPaths = next.sweep.compositionPaths;
  for (let i = 0; i < Math.min(prevPaths.length, nextPaths.length); i++) {
    if (prevPaths[i].profileKey !== nextPaths[i].profileKey) {
      return `Смена профиля пути «${nextPaths[i].name}»`;
    }
    if (prevPaths[i].profileAttached !== nextPaths[i].profileAttached) {
      return nextPaths[i].profileAttached === false
        ? 'Отвязка профиля'
        : 'Привязка профиля';
    }
    if (prevPaths[i].sweepEnabled !== nextPaths[i].sweepEnabled) {
      return nextPaths[i].sweepEnabled
        ? 'Протяжка по пути'
        : 'Скрытие поверхности пути';
    }
  }
  if (prev.opening.mirrorProfile !== next.opening.mirrorProfile) {
    return 'Зеркалирование профиля';
  }
  if (prev.opening.anchorMode !== next.opening.anchorMode) {
    return 'Смена точки привязки';
  }
  if (prev.sweep.alignPathToAnchor !== next.sweep.alignPathToAnchor) {
    return 'Привязка пути к якорю';
  }
  if (prev.hybrid.defaultMode !== next.hybrid.defaultMode) {
    return 'Режим гибрида';
  }
  return 'Правка 3D-параметров';
}

function isDiscreteChange(
  prev: ThreeDSessionState,
  next: ThreeDSessionState
): boolean {
  return (
    prev.operator !== next.operator ||
    prev.selectedAssemblyId !== next.selectedAssemblyId ||
    prev.sweep.compositionPaths.length !== next.sweep.compositionPaths.length ||
    prev.sweep.primaryPathHidden !== next.sweep.primaryPathHidden ||
    prev.sweep.pathKind !== next.sweep.pathKind ||
    prev.sweep.compositionName !== next.sweep.compositionName ||
    prev.sweep.alignPathToAnchor !== next.sweep.alignPathToAnchor ||
    prev.opening.mirrorProfile !== next.opening.mirrorProfile ||
    prev.opening.anchorMode !== next.opening.anchorMode ||
    prev.opening.alignPathToAnchor !== next.opening.alignPathToAnchor ||
    prev.sweep.compositionPaths.some((p, idx) => {
      const np = next.sweep.compositionPaths[idx];
      return (
        !np ||
        p.profileKey !== np.profileKey ||
        p.profileAttached !== np.profileAttached ||
        p.sweepEnabled !== np.sweepEnabled ||
        p.mirrorProfile !== np.mirrorProfile ||
        p.anchorMode !== np.anchorMode ||
        p.visible !== np.visible
      );
    })
  );
}

/**
 * Unified Undo/Redo controller for /3d workspace.
 * Wraps CadSessionProvider's setThreeDState so every path deletion, profile switch,
 * binding change, and operator edit participates in a single consistent history stack.
 */
export function useThreeDHistory(
  threeDState: ThreeDSessionState,
  rawSetThreeDState: React.Dispatch<React.SetStateAction<ThreeDSessionState>>
) {
  const pastRef = useRef<HistoryEntry[]>([]);
  const futureRef = useRef<HistoryEntry[]>([]);
  const lastPushAtRef = useRef<number>(0);
  const lastLabelRef = useRef<string>('');
  const stateRef = useRef<ThreeDSessionState>(threeDState);

  useEffect(() => {
    stateRef.current = threeDState;
  }, [threeDState]);

  const [historyMeta, setHistoryMeta] = useState<{
    pastCount: number;
    futureCount: number;
    lastUndoLabel: string | null;
    lastRedoLabel: string | null;
  }>({
    pastCount: 0,
    futureCount: 0,
    lastUndoLabel: null,
    lastRedoLabel: null,
  });

  const syncMeta = useCallback(() => {
    const past = pastRef.current;
    const future = futureRef.current;
    setHistoryMeta({
      pastCount: past.length,
      futureCount: future.length,
      lastUndoLabel: past.length > 0 ? past[past.length - 1].label : null,
      lastRedoLabel: future.length > 0 ? future[future.length - 1].label : null,
    });
  }, []);

  const setThreeDState = useCallback(
    (
      action: React.SetStateAction<ThreeDSessionState>,
      options?: ThreeDHistoryOptions
    ) => {
      rawSetThreeDState((prev) => {
        const next = typeof action === 'function' ? action(prev) : action;
        if (options?.skipHistory) {
          stateRef.current = next;
          return next;
        }

        const prevSnap = pickGeometrySnapshot(prev);
        const nextSnap = pickGeometrySnapshot(next);
        if (!snapshotsEqual(prevSnap, nextSnap)) {
          const label =
            options?.label ||
            inferThreeDChangeLabel(prev, next) ||
            'Изменение 3D';
          const now = Date.now();
          const forceImmediate =
            options?.immediate || isDiscreteChange(prev, next);
          const canCoalesce =
            !forceImmediate &&
            pastRef.current.length > 0 &&
            lastLabelRef.current === label &&
            now - lastPushAtRef.current < COALESCE_MS;

          if (!canCoalesce) {
            pastRef.current.push({
              snapshot: cloneSnapshot(prevSnap),
              label,
            });
            if (pastRef.current.length > MAX_3D_HISTORY_STEPS) {
              pastRef.current.shift();
            }
          }
          futureRef.current = [];
          lastPushAtRef.current = now;
          lastLabelRef.current = label;
          // Update UI counters asynchronously after state updater finishes
          queueMicrotask(syncMeta);
        }
        stateRef.current = next;
        return next;
      });
    },
    [rawSetThreeDState, syncMeta]
  );

  const undo = useCallback(() => {
    const entry = pastRef.current.pop();
    if (!entry) return;
    rawSetThreeDState((prev) => {
      futureRef.current.push({
        snapshot: cloneSnapshot(pickGeometrySnapshot(prev)),
        label: entry.label,
      });
      const restored: ThreeDSessionState = {
        ...prev,
        ...cloneSnapshot(entry.snapshot),
      };
      stateRef.current = restored;
      return restored;
    });
    lastPushAtRef.current = 0;
    lastLabelRef.current = '';
    syncMeta();
  }, [rawSetThreeDState, syncMeta]);

  const redo = useCallback(() => {
    const entry = futureRef.current.pop();
    if (!entry) return;
    rawSetThreeDState((prev) => {
      pastRef.current.push({
        snapshot: cloneSnapshot(pickGeometrySnapshot(prev)),
        label: entry.label,
      });
      const restored: ThreeDSessionState = {
        ...prev,
        ...cloneSnapshot(entry.snapshot),
      };
      stateRef.current = restored;
      return restored;
    });
    lastPushAtRef.current = 0;
    lastLabelRef.current = '';
    syncMeta();
  }, [rawSetThreeDState, syncMeta]);

  // Global Ctrl+Z / Cmd+Z / Ctrl+Shift+Z / Ctrl+Y shortcuts inside /3d
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const mod = ev.ctrlKey || ev.metaKey;
      if (!mod) return;
      const lower = ev.key.toLowerCase();
      if (lower === 'z' && !ev.shiftKey) {
        if (pastRef.current.length > 0) {
          ev.preventDefault();
          undo();
        }
      } else if ((lower === 'z' && ev.shiftKey) || lower === 'y') {
        if (futureRef.current.length > 0) {
          ev.preventDefault();
          redo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

  return {
    setThreeDState,
    undo,
    redo,
    canUndo: historyMeta.pastCount > 0,
    canRedo: historyMeta.futureCount > 0,
    pastCount: historyMeta.pastCount,
    futureCount: historyMeta.futureCount,
    lastUndoLabel: historyMeta.lastUndoLabel,
    lastRedoLabel: historyMeta.lastRedoLabel,
  };
}
