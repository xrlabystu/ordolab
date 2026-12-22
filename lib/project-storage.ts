import JSZip from 'jszip';
import type { SplineNode } from './bezier-spline';
import type { SavedComposition } from './composition';
import {
  DEFAULT_PARTS_DATASET,
  type ElementSourceInfo,
  type PartsDataset,
} from './parts-library';
import type { ConstructionMethodSpec } from './primitive-methods';
import type { UnderlayState } from './primitive-project';
import type {
  DrawingSnapshot,
  ThreeDSessionState,
  UnitMode,
} from '@/components/CadSessionProvider';

export const PROJECT_FORMAT_ID = 'ordolab_project' as const;
export const PROJECT_SCHEMA_VERSION = 1 as const;
export const PROJECT_DB_NAME = 'ordolab_projects_db';
export const PROJECT_DB_VERSION = 1;
export const MAX_VERSIONS_PER_PROJECT = 30;

export interface OrdoLabProjectMeta {
  id: string;
  name: string;
  description: string;
  tags: string[];
  sources: ElementSourceInfo | null;
  createdAt: string;
  updatedAt: string;
  lastVersionLabel?: string;
}

export interface OrdoLabProjectSnapshot {
  format: typeof PROJECT_FORMAT_ID;
  schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  meta: OrdoLabProjectMeta;
  library: {
    dataset: PartsDataset;
    customConstructionMethods: ConstructionMethodSpec[];
    methodSourceOverrides: Record<string, ElementSourceInfo | null>;
  };
  profile: {
    drawing: DrawingSnapshot;
    unitMode: UnitMode;
    scaleSizeTarget: 'part' | 'module';
  };
  compositions: {
    savedCompositions: SavedComposition[];
    activeComposition: SavedComposition;
  };
  threeDState: ThreeDSessionState;
  primitiveState: {
    splineNodes: SplineNode[];
    underlay: UnderlayState | null;
  };
}

export interface OrdoLabProjectSummary {
  id: string;
  name: string;
  description: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  stats: {
    primitivesCount: number;
    profileElementsCount: number;
    compositionsCount: number;
    compositionPrimitivesCount: number;
    sourcesCount: number;
  };
}

export interface OrdoLabProjectVersion {
  versionId: string;
  projectId: string;
  label: string;
  kind: 'auto' | 'manual';
  createdAt: string;
  sizeBytes: number;
  stats: OrdoLabProjectSummary['stats'];
  snapshot: OrdoLabProjectSnapshot;
}

export function makeProjectId(prefix = 'proj'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function sanitizeProjectFileName(rawName: string, ext: string): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 80);
  const base = cleaned || 'ordolab_project';
  return base.endsWith(ext) ? base : `${base}${ext}`;
}

function hasAnySourceContent(src: ElementSourceInfo | null | undefined): boolean {
  if (!src) return false;
  const p = src.printed;
  return Boolean(
    p?.title ||
      p?.subtitle ||
      p?.responsibility ||
      p?.edition ||
      p?.publication ||
      p?.extent ||
      p?.pages ||
      (src.urls && src.urls.length > 0)
  );
}

export function collectProjectSources(snapshot: OrdoLabProjectSnapshot): {
  projectSources: ElementSourceInfo | null;
  librarySources: Array<{ key: string; label: string; sources: ElementSourceInfo }>;
  compositionSources: Array<{ id: string; name: string; sources: ElementSourceInfo }>;
} {
  const librarySources: Array<{ key: string; label: string; sources: ElementSourceInfo }> = [];
  for (const [key, node] of Object.entries(snapshot.library.dataset ?? {})) {
    if (hasAnySourceContent(node.source)) {
      librarySources.push({
        key,
        label: node.label || key,
        sources: node.source!,
      });
    }
  }
  const compositionSources: Array<{ id: string; name: string; sources: ElementSourceInfo }> = [];
  const allComps = [
    ...(snapshot.compositions.savedCompositions ?? []),
    ...(snapshot.compositions.activeComposition ? [snapshot.compositions.activeComposition] : []),
  ];
  const seenCompIds = new Set<string>();
  for (const comp of allComps) {
    if (!comp || seenCompIds.has(comp.id)) continue;
    seenCompIds.add(comp.id);
    if (hasAnySourceContent(comp.source)) {
      compositionSources.push({
        id: comp.id,
        name: comp.name,
        sources: comp.source!,
      });
    }
  }
  return {
    projectSources: hasAnySourceContent(snapshot.meta.sources) ? snapshot.meta.sources : null,
    librarySources,
    compositionSources,
  };
}

export function computeProjectStats(
  snapshot: OrdoLabProjectSnapshot
): OrdoLabProjectSummary['stats'] {
  const sources = collectProjectSources(snapshot);
  const activeCompPrims = snapshot.compositions.activeComposition?.primitives?.length ?? 0;
  const savedCompPrims = (snapshot.compositions.savedCompositions ?? []).reduce(
    (sum, c) => sum + (c.primitives?.length ?? 0),
    0
  );
  return {
    primitivesCount: Object.keys(snapshot.library.dataset ?? {}).length,
    profileElementsCount: snapshot.profile.drawing?.elements?.length ?? 0,
    compositionsCount: snapshot.compositions.savedCompositions?.length ?? 0,
    compositionPrimitivesCount: activeCompPrims + savedCompPrims,
    sourcesCount:
      (sources.projectSources ? 1 : 0) +
      sources.librarySources.length +
      sources.compositionSources.length,
  };
}

export function summarizeProject(snapshot: OrdoLabProjectSnapshot): OrdoLabProjectSummary {
  return {
    id: snapshot.meta.id,
    name: snapshot.meta.name,
    description: snapshot.meta.description,
    tags: snapshot.meta.tags ?? [],
    createdAt: snapshot.meta.createdAt,
    updatedAt: snapshot.meta.updatedAt,
    stats: computeProjectStats(snapshot),
  };
}

export function estimateSnapshotBytes(snapshot: OrdoLabProjectSnapshot): number {
  try {
    const json = JSON.stringify(snapshot);
    return typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(json).byteLength
      : json.length;
  } catch {
    return 0;
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

export function cloneProjectSnapshot(
  snapshot: OrdoLabProjectSnapshot
): OrdoLabProjectSnapshot {
  return JSON.parse(JSON.stringify(snapshot)) as OrdoLabProjectSnapshot;
}

export function serializeProjectJson(snapshot: OrdoLabProjectSnapshot): string {
  return JSON.stringify(
    {
      ...snapshot,
      format: PROJECT_FORMAT_ID,
      schemaVersion: PROJECT_SCHEMA_VERSION,
    },
    null,
    2
  );
}

export function parseProjectJson(
  rawText: string
): { project: OrdoLabProjectSnapshot | null; error?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      project: null,
      error: 'Некорректный JSON-файл проекта. Проверьте синтаксис.',
    };
  }
  return normalizeProjectObject(parsed);
}

export function normalizeProjectObject(
  input: unknown
): { project: OrdoLabProjectSnapshot | null; error?: string } {
  if (!input || typeof input !== 'object') {
    return {
      project: null,
      error: 'Файл не содержит объект проекта OrdoLab.',
    };
  }
  const obj = input as Record<string, unknown>;
  const metaRaw = (obj.meta ?? {}) as Record<string, unknown>;
  const libraryRaw = (obj.library ?? {}) as Record<string, unknown>;
  const profileRaw = (obj.profile ?? {}) as Record<string, unknown>;
  const compsRaw = (obj.compositions ?? {}) as Record<string, unknown>;
  const primStateRaw = (obj.primitiveState ?? {}) as Record<string, unknown>;

  if (
    obj.format !== PROJECT_FORMAT_ID &&
    !obj.library &&
    !obj.profile &&
    !obj.threeDState
  ) {
    return {
      project: null,
      error: 'Неподдерживаемый формат: ожидается пакет .ordolab.json.',
    };
  }

  const now = new Date().toISOString();
  const id =
    typeof metaRaw.id === 'string' && metaRaw.id.trim()
      ? metaRaw.id.trim()
      : makeProjectId();
  const name =
    typeof metaRaw.name === 'string' && metaRaw.name.trim()
      ? metaRaw.name.trim()
      : 'Импортированный проект';

  const dataset =
    libraryRaw.dataset && typeof libraryRaw.dataset === 'object'
      ? (libraryRaw.dataset as PartsDataset)
      : DEFAULT_PARTS_DATASET;

  const drawing = profileRaw.drawing as DrawingSnapshot | undefined;
  const savedCompositions = Array.isArray(compsRaw.savedCompositions)
    ? (compsRaw.savedCompositions as SavedComposition[])
    : [];
  const activeComposition = compsRaw.activeComposition as SavedComposition | undefined;

  if (!drawing || !Array.isArray(drawing.elements)) {
    return {
      project: null,
      error: 'В файле проекта отсутствует корректный раздел profile.drawing.',
    };
  }
  if (!activeComposition || !Array.isArray(activeComposition.primitives)) {
    return {
      project: null,
      error: 'В файле проекта отсутствует корректная активная композиция.',
    };
  }
  if (!obj.threeDState || typeof obj.threeDState !== 'object') {
    return {
      project: null,
      error: 'В файле проекта отсутствуют настройки 3D-операторов.',
    };
  }

  const snapshot: OrdoLabProjectSnapshot = {
    format: PROJECT_FORMAT_ID,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    meta: {
      id,
      name,
      description: typeof metaRaw.description === 'string' ? metaRaw.description : '',
      tags: Array.isArray(metaRaw.tags)
        ? metaRaw.tags.filter((t): t is string => typeof t === 'string')
        : [],
      sources:
        metaRaw.sources && typeof metaRaw.sources === 'object'
          ? (metaRaw.sources as ElementSourceInfo)
          : null,
      createdAt: typeof metaRaw.createdAt === 'string' ? metaRaw.createdAt : now,
      updatedAt: typeof metaRaw.updatedAt === 'string' ? metaRaw.updatedAt : now,
      lastVersionLabel:
        typeof metaRaw.lastVersionLabel === 'string' ? metaRaw.lastVersionLabel : undefined,
    },
    library: {
      dataset,
      customConstructionMethods: Array.isArray(libraryRaw.customConstructionMethods)
        ? (libraryRaw.customConstructionMethods as ConstructionMethodSpec[])
        : [],
      methodSourceOverrides:
        libraryRaw.methodSourceOverrides &&
        typeof libraryRaw.methodSourceOverrides === 'object'
          ? (libraryRaw.methodSourceOverrides as Record<string, ElementSourceInfo | null>)
          : {},
    },
    profile: {
      drawing,
      unitMode: profileRaw.unitMode === 'mm' ? 'mm' : 'parts',
      scaleSizeTarget: profileRaw.scaleSizeTarget === 'module' ? 'module' : 'part',
    },
    compositions: {
      savedCompositions,
      activeComposition,
    },
    threeDState: obj.threeDState as ThreeDSessionState,
    primitiveState: {
      splineNodes: Array.isArray(primStateRaw.splineNodes)
        ? (primStateRaw.splineNodes as SplineNode[])
        : [],
      underlay:
        primStateRaw.underlay && typeof primStateRaw.underlay === 'object'
          ? (primStateRaw.underlay as UnderlayState)
          : null,
    },
  };

  return { project: snapshot };
}

/**
 * Exports the entire project as a structured `.zip` bundle using JSZip:
 * manifest.json, library/, profile/, compositions/, three-d/, sources/, README.txt.
 */
export async function exportProjectZip(
  snapshot: OrdoLabProjectSnapshot
): Promise<Uint8Array> {
  const zip = new JSZip();
  const stats = computeProjectStats(snapshot);
  const sources = collectProjectSources(snapshot);

  zip.file(
    'manifest.json',
    JSON.stringify(
      {
        format: PROJECT_FORMAT_ID,
        schemaVersion: PROJECT_SCHEMA_VERSION,
        meta: snapshot.meta,
        stats,
        files: {
          library: 'library/primitives.json',
          profile: 'profile/active-profile.json',
          compositionsIndex: 'compositions/index.json',
          activeComposition: 'compositions/active.json',
          threeDState: 'three-d/state.json',
          sources: 'sources/sources.json',
        },
      },
      null,
      2
    )
  );

  zip.file('library/primitives.json', JSON.stringify(snapshot.library, null, 2));
  zip.file(
    'profile/active-profile.json',
    JSON.stringify(
      {
        ...snapshot.profile,
        primitiveState: snapshot.primitiveState,
      },
      null,
      2
    )
  );

  const compEntries: Array<{ id: string; name: string; file: string }> = [];
  for (const comp of snapshot.compositions.savedCompositions ?? []) {
    const safeId = comp.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const file = `compositions/${safeId}.json`;
    compEntries.push({ id: comp.id, name: comp.name, file });
    zip.file(file, JSON.stringify(comp, null, 2));
  }
  zip.file('compositions/index.json', JSON.stringify(compEntries, null, 2));
  zip.file(
    'compositions/active.json',
    JSON.stringify(snapshot.compositions.activeComposition, null, 2)
  );
  zip.file('three-d/state.json', JSON.stringify(snapshot.threeDState, null, 2));
  zip.file('sources/sources.json', JSON.stringify(sources, null, 2));
  zip.file(
    'README.txt',
    [
      `OrdoLab Project Bundle: ${snapshot.meta.name}`,
      snapshot.meta.description ? `Описание: ${snapshot.meta.description}` : '',
      `Обновлено: ${snapshot.meta.updatedAt}`,
      `Примитивов в библиотеке: ${stats.primitivesCount}`,
      `Элементов в профиле: ${stats.profileElementsCount}`,
      `Композиций: ${stats.compositionsCount}`,
      `Источников: ${stats.sourcesCount}`,
      '',
      'Этот архив можно целиком импортировать обратно через окно «Проект» в OrdoLab.',
    ]
      .filter(Boolean)
      .join('\n')
  );

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function importProjectZip(
  data: ArrayBuffer | Uint8Array
): Promise<{ project: OrdoLabProjectSnapshot | null; error?: string }> {
  try {
    const zip = await JSZip.loadAsync(data);
    const readJson = async (path: string): Promise<unknown> => {
      const f = zip.file(path);
      if (!f) return null;
      return JSON.parse(await f.async('string'));
    };

    const manifest = (await readJson('manifest.json')) as Record<string, unknown> | null;
    if (!manifest || manifest.format !== PROJECT_FORMAT_ID) {
      return {
        project: null,
        error: 'ZIP-архив не является пакетом проекта OrdoLab (отсутствует manifest.json).',
      };
    }

    const library = await readJson('library/primitives.json');
    const profileBundle = (await readJson('profile/active-profile.json')) as Record<string, unknown> | null;
    const activeComposition = await readJson('compositions/active.json');
    const compIndex = (await readJson('compositions/index.json')) as
      | Array<{ file: string }>
      | null;
    const savedCompositions: SavedComposition[] = [];
    if (Array.isArray(compIndex)) {
      for (const entry of compIndex) {
        if (entry?.file) {
          const comp = await readJson(entry.file);
          if (comp && typeof comp === 'object') {
            savedCompositions.push(comp as SavedComposition);
          }
        }
      }
    }
    const threeDState = await readJson('three-d/state.json');

    return normalizeProjectObject({
      format: PROJECT_FORMAT_ID,
      schemaVersion: PROJECT_SCHEMA_VERSION,
      meta: manifest.meta,
      library,
      profile: profileBundle
        ? {
            drawing: profileBundle.drawing,
            unitMode: profileBundle.unitMode,
            scaleSizeTarget: profileBundle.scaleSizeTarget,
          }
        : undefined,
      compositions: {
        savedCompositions,
        activeComposition,
      },
      threeDState,
      primitiveState: profileBundle?.primitiveState,
    });
  } catch (err) {
    return {
      project: null,
      error:
        err instanceof Error
          ? `Ошибка чтения ZIP-архива: ${err.message}`
          : 'Не удалось прочитать ZIP-архив проекта.',
    };
  }
}

// ---------------------------------------------------------------------------
// IndexedDB storage adapter with safe in-memory fallback (SSR / jsdom)
// ---------------------------------------------------------------------------

export interface ProjectStorageAdapter {
  readonly backend: 'indexeddb' | 'memory';
  getActiveProjectId(): Promise<string | null>;
  setActiveProjectId(projectId: string | null): Promise<void>;
  listProjects(): Promise<OrdoLabProjectSummary[]>;
  getProject(projectId: string): Promise<OrdoLabProjectSnapshot | null>;
  saveProject(snapshot: OrdoLabProjectSnapshot): Promise<void>;
  deleteProject(projectId: string): Promise<void>;
  listVersions(projectId: string): Promise<OrdoLabProjectVersion[]>;
  saveVersion(
    snapshot: OrdoLabProjectSnapshot,
    options: { label: string; kind: 'auto' | 'manual' }
  ): Promise<OrdoLabProjectVersion>;
  deleteVersion(versionId: string): Promise<void>;
}

function createMemoryAdapter(): ProjectStorageAdapter {
  const projects = new Map<string, OrdoLabProjectSnapshot>();
  const versions = new Map<string, OrdoLabProjectVersion>();
  let activeProjectId: string | null = null;

  const pruneVersions = (projectId: string) => {
    const projectVersions = Array.from(versions.values())
      .filter((v) => v.projectId === projectId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (projectVersions.length <= MAX_VERSIONS_PER_PROJECT) return;
    // Prefer dropping oldest auto snapshots first
    const overflow = projectVersions.length - MAX_VERSIONS_PER_PROJECT;
    const autoOldest = projectVersions
      .filter((v) => v.kind === 'auto')
      .reverse();
    const toRemove: string[] = [];
    for (const v of autoOldest) {
      if (toRemove.length >= overflow) break;
      toRemove.push(v.versionId);
    }
    if (toRemove.length < overflow) {
      for (const v of [...projectVersions].reverse()) {
        if (toRemove.length >= overflow) break;
        if (!toRemove.includes(v.versionId)) toRemove.push(v.versionId);
      }
    }
    for (const vid of toRemove) versions.delete(vid);
  };

  return {
    backend: 'memory',
    async getActiveProjectId() {
      return activeProjectId;
    },
    async setActiveProjectId(projectId) {
      activeProjectId = projectId;
    },
    async listProjects() {
      return Array.from(projects.values())
        .map(summarizeProject)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    async getProject(projectId) {
      const p = projects.get(projectId);
      return p ? cloneProjectSnapshot(p) : null;
    },
    async saveProject(snapshot) {
      projects.set(snapshot.meta.id, cloneProjectSnapshot(snapshot));
    },
    async deleteProject(projectId) {
      projects.delete(projectId);
      for (const [vid, v] of versions.entries()) {
        if (v.projectId === projectId) versions.delete(vid);
      }
      if (activeProjectId === projectId) {
        activeProjectId = null;
      }
    },
    async listVersions(projectId) {
      return Array.from(versions.values())
        .filter((v) => v.projectId === projectId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((v) => ({ ...v, snapshot: cloneProjectSnapshot(v.snapshot) }));
    },
    async saveVersion(snapshot, options) {
      const cloned = cloneProjectSnapshot(snapshot);
      const version: OrdoLabProjectVersion = {
        versionId: makeProjectId('ver'),
        projectId: snapshot.meta.id,
        label: options.label,
        kind: options.kind,
        createdAt: new Date().toISOString(),
        sizeBytes: estimateSnapshotBytes(cloned),
        stats: computeProjectStats(cloned),
        snapshot: cloned,
      };
      versions.set(version.versionId, version);
      pruneVersions(snapshot.meta.id);
      return { ...version, snapshot: cloneProjectSnapshot(version.snapshot) };
    },
    async deleteVersion(versionId) {
      versions.delete(versionId);
    },
  };
}

function openProjectDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(PROJECT_DB_NAME, PROJECT_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) {
        db.createObjectStore('projects', { keyPath: 'meta.id' });
      }
      if (!db.objectStoreNames.contains('versions')) {
        const verStore = db.createObjectStore('versions', {
          keyPath: 'versionId',
        });
        verStore.createIndex('byProject', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

function idbReqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function createIndexedDbAdapter(): ProjectStorageAdapter {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const fallback = createMemoryAdapter();

  const getDb = async (): Promise<IDBDatabase | null> => {
    if (typeof indexedDB === 'undefined') return null;
    try {
      if (!dbPromise) {
        dbPromise = openProjectDatabase();
      }
      return await dbPromise;
    } catch {
      dbPromise = null;
      return null;
    }
  };

  return {
    backend: 'indexeddb',
    async getActiveProjectId() {
      const db = await getDb();
      if (!db) return fallback.getActiveProjectId();
      const tx = db.transaction('meta', 'readonly');
      const rec = (await idbReqToPromise(
        tx.objectStore('meta').get('activeProjectId')
      )) as { key: string; value: string } | undefined;
      return rec?.value ?? null;
    },
    async setActiveProjectId(projectId) {
      const db = await getDb();
      if (!db) return fallback.setActiveProjectId(projectId);
      const tx = db.transaction('meta', 'readwrite');
      if (projectId === null) {
        await idbReqToPromise(tx.objectStore('meta').delete('activeProjectId'));
      } else {
        await idbReqToPromise(
          tx.objectStore('meta').put({ key: 'activeProjectId', value: projectId })
        );
      }
    },
    async listProjects() {
      const db = await getDb();
      if (!db) return fallback.listProjects();
      const tx = db.transaction('projects', 'readonly');
      const all = (await idbReqToPromise(
        tx.objectStore('projects').getAll()
      )) as OrdoLabProjectSnapshot[];
      return all
        .filter((p) => p && p.meta?.id)
        .map(summarizeProject)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    async getProject(projectId) {
      const db = await getDb();
      if (!db) return fallback.getProject(projectId);
      const tx = db.transaction('projects', 'readonly');
      const rec = (await idbReqToPromise(
        tx.objectStore('projects').get(projectId)
      )) as OrdoLabProjectSnapshot | undefined;
      return rec ? cloneProjectSnapshot(rec) : null;
    },
    async saveProject(snapshot) {
      const db = await getDb();
      if (!db) return fallback.saveProject(snapshot);
      const tx = db.transaction('projects', 'readwrite');
      await idbReqToPromise(
        tx.objectStore('projects').put(cloneProjectSnapshot(snapshot))
      );
    },
    async deleteProject(projectId) {
      const db = await getDb();
      if (!db) return fallback.deleteProject(projectId);
      const tx = db.transaction(['projects', 'versions', 'meta'], 'readwrite');
      tx.objectStore('projects').delete(projectId);
      const idx = tx.objectStore('versions').index('byProject');
      const vers = (await idbReqToPromise(
        idx.getAll(projectId)
      )) as OrdoLabProjectVersion[];
      for (const v of vers) {
        tx.objectStore('versions').delete(v.versionId);
      }
      const activeRec = (await idbReqToPromise(
        tx.objectStore('meta').get('activeProjectId')
      )) as { key: string; value: string } | undefined;
      if (activeRec?.value === projectId) {
        tx.objectStore('meta').delete('activeProjectId');
      }
    },
    async listVersions(projectId) {
      const db = await getDb();
      if (!db) return fallback.listVersions(projectId);
      const tx = db.transaction('versions', 'readonly');
      const idx = tx.objectStore('versions').index('byProject');
      const list = (await idbReqToPromise(
        idx.getAll(projectId)
      )) as OrdoLabProjectVersion[];
      return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async saveVersion(snapshot, options) {
      const db = await getDb();
      if (!db) return fallback.saveVersion(snapshot, options);
      const cloned = cloneProjectSnapshot(snapshot);
      const version: OrdoLabProjectVersion = {
        versionId: makeProjectId('ver'),
        projectId: snapshot.meta.id,
        label: options.label,
        kind: options.kind,
        createdAt: new Date().toISOString(),
        sizeBytes: estimateSnapshotBytes(cloned),
        stats: computeProjectStats(cloned),
        snapshot: cloned,
      };
      const tx = db.transaction('versions', 'readwrite');
      const store = tx.objectStore('versions');
      await idbReqToPromise(store.put(version));

      const idx = store.index('byProject');
      const list = ((await idbReqToPromise(
        idx.getAll(snapshot.meta.id)
      )) as OrdoLabProjectVersion[]).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );
      if (list.length > MAX_VERSIONS_PER_PROJECT) {
        const overflow = list.length - MAX_VERSIONS_PER_PROJECT;
        const autoOldest = list.filter((v) => v.kind === 'auto').reverse();
        const toDelete: string[] = [];
        for (const v of autoOldest) {
          if (toDelete.length >= overflow) break;
          toDelete.push(v.versionId);
        }
        if (toDelete.length < overflow) {
          for (const v of [...list].reverse()) {
            if (toDelete.length >= overflow) break;
            if (!toDelete.includes(v.versionId)) toDelete.push(v.versionId);
          }
        }
        for (const vid of toDelete) {
          store.delete(vid);
        }
      }
      return version;
    },
    async deleteVersion(versionId) {
      const db = await getDb();
      if (!db) return fallback.deleteVersion(versionId);
      const tx = db.transaction('versions', 'readwrite');
      await idbReqToPromise(tx.objectStore('versions').delete(versionId));
    },
  };
}

let singletonAdapter: ProjectStorageAdapter | null = null;

export function getProjectStorageAdapter(): ProjectStorageAdapter {
  if (!singletonAdapter) {
    singletonAdapter =
      typeof indexedDB !== 'undefined'
        ? createIndexedDbAdapter()
        : createMemoryAdapter();
  }
  return singletonAdapter;
}

export function createMemoryProjectStorageAdapter(): ProjectStorageAdapter {
  return createMemoryAdapter();
}

export function triggerBinaryDownload(
  data: BlobPart,
  fileName: string,
  mimeType: string
): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
