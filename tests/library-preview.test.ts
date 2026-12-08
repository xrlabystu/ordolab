import test from 'node:test';
import assert from 'node:assert/strict';
import { LOUPE_PADDING_PX, LOUPE_SIZE_PX } from '../lib/canvas-loupe';
import {
  buildLibraryElementPreview,
  computeLibraryPreviewBoxPosition,
} from '../lib/library-preview';
import {
  DEFAULT_PARTS_DATASET,
  validatePartsDatasetInput,
  type PartsDataset,
} from '../lib/parts-library';
import { BUILT_IN_CONSTRUCTION_METHODS } from '../lib/primitive-methods';

test('computeLibraryPreviewBoxPosition places loupe-sized window top-right of click and clamps to viewport', () => {
  const pos = computeLibraryPreviewBoxPosition(180, 520, { w: 1280, h: 800 });
  assert.equal(pos.left, 190);
  assert.equal(pos.top, 520 - LOUPE_SIZE_PX - 10);

  // Near top edge clamps cleanly to padding
  const topClamped = computeLibraryPreviewBoxPosition(150, 100, { w: 1280, h: 800 });
  assert.equal(topClamped.left, 160);
  assert.equal(topClamped.top, LOUPE_PADDING_PX);

  // Near right edge clamps cleanly within viewport
  const rightClamped = computeLibraryPreviewBoxPosition(1200, 500, { w: 1280, h: 800 });
  assert.equal(rightClamped.left, 1280 - LOUPE_SIZE_PX - LOUPE_PADDING_PX);
});

test('buildLibraryElementPreview fits straight, column, curved, and user-created elements with construction geometry', () => {
  // Straight base primitive
  const linePrev = buildLibraryElementPreview({
    kind: 'base',
    key: 'line',
    dataset: DEFAULT_PARTS_DATASET,
    allMethods: BUILT_IN_CONSTRUCTION_METHODS,
  });
  assert.ok(linePrev);
  assert.equal(linePrev.construction, null);
  assert.ok(linePrev.zoom > 0 && Number.isFinite(linePrev.zoom));
  assert.ok(linePrev.svgPath.startsWith('M '));

  // Column base primitive (spline entasis + cylinder)
  const colPrev = buildLibraryElementPreview({
    kind: 'base',
    key: 'column',
    dataset: DEFAULT_PARTS_DATASET,
    allMethods: BUILT_IN_CONSTRUCTION_METHODS,
  });
  assert.ok(colPrev);
  assert.equal(colPrev.primitives[0]?.kind, 'spline');
  assert.ok(colPrev.construction);
  assert.ok(colPrev.zoom > 0);

  // Curved base primitive -> shows construction method
  const quartPrev = buildLibraryElementPreview({
    kind: 'base',
    key: 'quart_arc',
    dataset: DEFAULT_PARTS_DATASET,
    allMethods: BUILT_IN_CONSTRUCTION_METHODS,
  });
  assert.ok(quartPrev);
  assert.ok(quartPrev.construction, 'quart_arc should include construction geometry');
  assert.ok(quartPrev.construction.auxPoints.length >= 3);
  assert.ok(quartPrev.construction.auxCircles.length >= 1);
  assert.ok(quartPrev.methodName);

  // Dataset curved molding (Каблучок)
  const kabluchokPrev = buildLibraryElementPreview({
    kind: 'dataset',
    key: 'kabluchok',
    dataset: DEFAULT_PARTS_DATASET,
    allMethods: BUILT_IN_CONSTRUCTION_METHODS,
  });
  assert.ok(kabluchokPrev);
  assert.ok(kabluchokPrev.construction);
  assert.ok(kabluchokPrev.construction.auxLines.length >= 2);
  assert.ok(
    kabluchokPrev.construction.auxPoints.filter((p) => p.kind === 'center')
      .length >= 2
  );

  // User-created primitive from PrimitiveBuilder with methodId
  const customDataset: PartsDataset = {
    ...DEFAULT_PARTS_DATASET,
    user_ogee_1: {
      level: 0,
      section: 'Примитивы',
      label: 'Мой каблучок',
      methodId: 'three_center_compound_arc',
      primitiveMeta: {
        startOffset: { dx: 0, dy: 0 },
        endOffset: { dx: 4, dy: 5 },
        solvedParams: {
          u1: 0.28,
          v1: 0.22,
          u2: 0.72,
          v2: 0.22,
          tangent1OffsetDeg: 18,
        },
      },
      args: ['width', 'height'],
      parts: [
        {
          name: 'chord_arc',
          args: {
            width: ['width', '*', 0.28],
            height: ['height', '*', 0.22],
            sagitta: ['height', '*', 0.05],
            left: true,
          },
        },
      ],
    },
  };
  const customPrev = buildLibraryElementPreview({
    kind: 'dataset',
    key: 'user_ogee_1',
    dataset: customDataset,
    allMethods: BUILT_IN_CONSTRUCTION_METHODS,
  });
  assert.ok(customPrev);
  assert.ok(customPrev.construction);
  assert.ok(customPrev.construction.auxCircles.length >= 1);
});

test('DEFAULT_PARTS_DATASET level 2 includes toskanskiy_po_vinole instead of tuskanskiy_pyedestal and previews cleanly', () => {
  assert.equal('tuskanskiy_pyedestal' in DEFAULT_PARTS_DATASET, false);
  const vignola = DEFAULT_PARTS_DATASET.toskanskiy_po_vinole;
  assert.ok(vignola);
  assert.equal(vignola.level, 2);
  assert.equal(vignola.label, 'Тосканский по Виньоле');
  assert.equal(vignola.parts.length, 51);

  const level2Keys = Object.entries(DEFAULT_PARTS_DATASET)
    .filter(([, node]) => !node.section && node.level >= 2)
    .map(([key]) => key);
  assert.deepEqual(level2Keys, ['toskanskiy_po_vinole']);

  const validated = validatePartsDatasetInput(DEFAULT_PARTS_DATASET);
  assert.equal(validated.ok, true);

  const preview = buildLibraryElementPreview({
    kind: 'dataset',
    key: 'toskanskiy_po_vinole',
    dataset: DEFAULT_PARTS_DATASET,
    allMethods: BUILT_IN_CONSTRUCTION_METHODS,
  });
  assert.ok(preview);
  assert.equal(preview.label, 'Тосканский по Виньоле');
  assert.ok(preview.zoom > 0 && Number.isFinite(preview.zoom));
  assert.ok(preview.svgPath.startsWith('M '));
});
