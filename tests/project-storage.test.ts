import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  MAX_VERSIONS_PER_PROJECT,
  PROJECT_FORMAT_ID,
  PROJECT_SCHEMA_VERSION,
  collectProjectSources,
  computeProjectStats,
  createMemoryProjectStorageAdapter,
  exportProjectZip,
  importProjectZip,
  parseProjectJson,
  sanitizeProjectFileName,
  serializeProjectJson,
  type OrdoLabProjectSnapshot,
} from '../lib/project-storage';
import { DEFAULT_PARTS_DATASET } from '../lib/parts-library';
import { DEFAULT_COMPOSITION_TEMPLATES } from '../lib/composition';
import { PRESET_TUSCAN_PEDESTAL } from '../components/CadSessionProvider';

function buildFixtureSnapshot(overrides?: Partial<OrdoLabProjectSnapshot>): OrdoLabProjectSnapshot {
  const now = '2026-12-22T10:00:00.000Z';
  const baseComp = DEFAULT_COMPOSITION_TEMPLATES[0];
  const compWithSource = {
    ...baseComp,
    id: 'comp-test-1',
    name: 'Тестовая композиция',
    source: {
      printed: {
        title: 'Палладио, Четыре книги об архитектуре',
        pages: 'кн. I, с. 24',
      },
    },
  };

  return {
    format: PROJECT_FORMAT_ID,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    meta: {
      id: 'proj-fixture-1',
      name: 'Тосканский портик',
      description: 'Тестовый проект для проверки сериализации',
      tags: ['тосканский', 'виньола'],
      sources: {
        printed: {
          title: 'Виньола. Правило пяти ордеров',
          pages: 'табл. IV–VII',
        },
        urls: [{ url: 'https://example.org/vignola', description: 'Скан' }],
      },
      createdAt: now,
      updatedAt: now,
    },
    library: {
      dataset: {
        ...DEFAULT_PARTS_DATASET,
        custom_abak: {
          label: 'Пользовательский абак',
          level: 0,
          args: ['part'],
          parts: [],
          source: {
            printed: {
              title: 'Витрувий, кн. IV',
            },
          },
        },
      },
      customConstructionMethods: [],
      methodSourceOverrides: {},
    },
    profile: {
      drawing: {
        profileName: PRESET_TUSCAN_PEDESTAL.name,
        partMm: 25,
        moduleParts: 12,
        startXParts: PRESET_TUSCAN_PEDESTAL.startXParts,
        closeContour: PRESET_TUSCAN_PEDESTAL.close,
        elements: PRESET_TUSCAN_PEDESTAL.elements,
      },
      unitMode: 'parts',
      scaleSizeTarget: 'part',
    },
    compositions: {
      savedCompositions: [compWithSource],
      activeComposition: compWithSource,
    },
    threeDState: {
      operator: 'sweep',
    } as OrdoLabProjectSnapshot['threeDState'],
    primitiveState: {
      splineNodes: [],
      underlay: null,
    },
    ...overrides,
  };
}

describe('lib/project-storage', () => {
  it('sanitizes project file names with target extensions', () => {
    assert.equal(
      sanitizeProjectFileName('Тосканский: портик / v1', '.ordolab.json'),
      'Тосканский__портик___v1.ordolab.json'
    );
    assert.equal(sanitizeProjectFileName('   ', '.zip'), 'ordolab_project.zip');
  });

  it('collects sources across project meta, library nodes, and compositions', () => {
    const snap = buildFixtureSnapshot();
    const collected = collectProjectSources(snap);
    assert.equal(collected.projectSources?.printed?.title, 'Виньола. Правило пяти ордеров');
    assert.ok(collected.librarySources.some((s) => s.key === 'custom_abak'));
    assert.ok(collected.compositionSources.some((s) => s.id === 'comp-test-1'));

    const stats = computeProjectStats(snap);
    assert.equal(stats.compositionsCount, 1);
    assert.ok(stats.sourcesCount >= 3);
    assert.ok(stats.primitivesCount > 0);
  });

  it('round-trips a full project via .ordolab.json', () => {
    const snap = buildFixtureSnapshot();
    const jsonText = serializeProjectJson(snap);
    const parsed = parseProjectJson(jsonText);

    assert.equal(parsed.error, undefined);
    assert.ok(parsed.project);
    assert.equal(parsed.project.meta.name, 'Тосканский портик');
    assert.deepEqual(parsed.project.meta.tags, ['тосканский', 'виньола']);
    assert.equal(
      parsed.project.meta.sources?.printed?.title,
      'Виньола. Правило пяти ордеров'
    );
    assert.ok(parsed.project.library.dataset.custom_abak);
    assert.equal(parsed.project.compositions.savedCompositions.length, 1);
    assert.equal(parsed.project.threeDState.operator, 'sweep');
  });

  it('round-trips a full project via .zip bundle with all expected entries', async () => {
    const snap = buildFixtureSnapshot();
    const zipBytes = await exportProjectZip(snap);
    assert.ok(zipBytes.byteLength > 0);

    const zip = await JSZip.loadAsync(zipBytes);
    assert.ok(zip.file('manifest.json'));
    assert.ok(zip.file('library/primitives.json'));
    assert.ok(zip.file('profile/active-profile.json'));
    assert.ok(zip.file('compositions/index.json'));
    assert.ok(zip.file('compositions/active.json'));
    assert.ok(zip.file('three-d/state.json'));
    assert.ok(zip.file('sources/sources.json'));
    assert.ok(zip.file('README.txt'));

    const imported = await importProjectZip(zipBytes);
    assert.equal(imported.error, undefined);
    assert.ok(imported.project);
    assert.equal(imported.project.meta.name, snap.meta.name);
    assert.equal(
      imported.project.meta.sources?.printed?.pages,
      'табл. IV–VII'
    );
    assert.ok(imported.project.library.dataset.custom_abak);
    assert.equal(imported.project.compositions.savedCompositions.length, 1);
    assert.equal(imported.project.compositions.savedCompositions[0].id, 'comp-test-1');
  });

  it('rejects invalid JSON and zip archives gracefully', async () => {
    const badJson = parseProjectJson('{not valid json');
    assert.equal(badJson.project, null);
    assert.ok(badJson.error);

    const emptyZip = new JSZip();
    emptyZip.file('foo.txt', 'bar');
    const bytes = await emptyZip.generateAsync({ type: 'uint8array' });
    const badZip = await importProjectZip(bytes);
    assert.equal(badZip.project, null);
    assert.ok(badZip.error);
  });

  it('supports memory adapter CRUD and prunes versions beyond MAX_VERSIONS_PER_PROJECT preferring auto snapshots', async () => {
    const adapter = createMemoryProjectStorageAdapter();
    assert.equal(adapter.backend, 'memory');

    const p1 = buildFixtureSnapshot();
    const p2 = buildFixtureSnapshot({
      meta: {
        ...p1.meta,
        id: 'proj-fixture-2',
        name: 'Дорический фриз',
        updatedAt: '2026-12-22T11:00:00.000Z',
      },
    });

    await adapter.saveProject(p1);
    await adapter.saveProject(p2);
    await adapter.setActiveProjectId(p2.meta.id);

    assert.equal(await adapter.getActiveProjectId(), 'proj-fixture-2');
    const list = await adapter.listProjects();
    assert.equal(list.length, 2);

    const loaded = await adapter.getProject('proj-fixture-1');
    assert.equal(loaded?.meta.name, 'Тосканский портик');

    // Save 1 manual + MAX_VERSIONS_PER_PROJECT + 5 auto snapshots
    await adapter.saveVersion(p1, { label: 'Ключевая точка', kind: 'manual' });
    for (let i = 0; i < MAX_VERSIONS_PER_PROJECT + 5; i++) {
      await adapter.saveVersion(p1, {
        label: `Авто ${i + 1}`,
        kind: 'auto',
      });
      await new Promise((r) => setTimeout(r, 1));
    }

    const versions = await adapter.listVersions(p1.meta.id);
    assert.equal(versions.length, MAX_VERSIONS_PER_PROJECT);
    assert.ok(
      versions.some((v) => v.label === 'Ключевая точка' && v.kind === 'manual'),
      'manual version should be preserved when pruning overflow auto versions'
    );

    await adapter.deleteProject('proj-fixture-1');
    const afterDelete = await adapter.listProjects();
    assert.equal(afterDelete.length, 1);
    assert.equal(afterDelete[0].id, 'proj-fixture-2');
    assert.equal((await adapter.listVersions('proj-fixture-1')).length, 0);
  });
});
