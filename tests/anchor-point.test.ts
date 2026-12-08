import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DXFBuilder, type ConstructorElement } from '../lib/cad-engine';
import {
  DEFAULT_PARTS_DATASET,
  validatePartsDatasetInput,
} from '../lib/parts-library';
import { buildDrawingExportPayload } from '../lib/element-tree';
import {
  collectAnchorStops,
  getDefaultAnchorRef,
  resolveAnchorAfterRemoval,
  resolveAnchorRefForElements,
  resolveAnchorStop,
  stepAnchorStop,
} from '../lib/anchor-point';

const makeSampleElements = (): ConstructorElement[] => [
  {
    id: 'el-1',
    name: 'polochka',
    args: { length: ['part', '*', 2] },
  },
  {
    id: 'el-2',
    name: 'quarter_val_top',
    args: { height: ['part', '*', 3] },
  },
  {
    id: 'el-3',
    name: 'polochka',
    args: { length: ['part', '*', 4] },
  },
];

describe('anchor point (точка привязки)', () => {
  it('defaults to the start of the first leaf element and acts as (startX, 0)', () => {
    const elements = makeSampleElements();
    const defaultAnchor = getDefaultAnchorRef(elements);
    assert.deepEqual(defaultAnchor, { elementId: 'el-1', edge: 'start' });

    const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
    const compiled = builder.compileProfile(elements, {
      partMm: 10,
      startXParts: 12,
      close: true,
      anchor: defaultAnchor,
    });

    assert.equal(compiled.anchorPoint.x, 120);
    assert.equal(compiled.anchorPoint.y, 0);
    assert.equal(compiled.startPoint.x, 120);
    assert.equal(compiled.startPoint.y, 0);
    assert.equal(compiled.endPoint.x, 90);
    assert.equal(compiled.endPoint.y, -90);
    assert.equal(compiled.totalHeight, 90);
    assert.equal(compiled.closingLines.length, 3);
    assert.equal(compiled.closingLines[0].start.y, -90);
    assert.equal(compiled.closingLines[2].start.y, 0);
  });

  it('stays pinned when new elements are inserted above it and shifts CAD Y upward', () => {
    const initial = makeSampleElements();
    const pinnedAnchor = resolveAnchorRefForElements(initial, getDefaultAnchorRef(initial));

    const withAbove: ConstructorElement[] = [
      {
        id: 'el-above',
        name: 'polochka',
        args: { length: ['part', '*', 5] },
      },
      ...initial,
    ];

    const resolvedAfterInsert = resolveAnchorRefForElements(withAbove, pinnedAnchor);
    assert.deepEqual(resolvedAfterInsert, { elementId: 'el-1', edge: 'start' });

    const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
    const compiled = builder.compileProfile(withAbove, {
      partMm: 10,
      startXParts: 12,
      close: true,
      anchor: resolvedAfterInsert,
    });

    // Anchored point (start of el-1) remains at (120, 0)
    assert.equal(compiled.anchorPoint.x, 120);
    assert.equal(compiled.anchorPoint.y, 0);

    // Newly inserted element above starts at positive CAD Y = +50
    assert.equal(compiled.startPoint.x, 120);
    assert.equal(compiled.startPoint.y, 50);
    assert.equal(compiled.items[0].start.y, 50);
    assert.equal(compiled.items[0].end.y, 0);
    assert.equal(compiled.items[1].start.y, 0);

    // Bottom end is -90, totalHeight is 50 - (-90) = 140
    assert.equal(compiled.endPoint.y, -90);
    assert.equal(compiled.totalHeight, 140);

    // Top and bottom closing lines and vertical axis span top (+50) to bottom (-90)
    assert.equal(compiled.closingLines[0].start.y, -90);
    assert.equal(compiled.closingLines[2].start.y, 50);
    assert.equal(compiled.axisLine.start.y, 50);
    assert.equal(compiled.axisLine.end.y, -90);
  });

  it('steps cleanly across element starts/ends with ArrowDown/ArrowUp and skips zero-length duplicates', () => {
    const elements: ConstructorElement[] = [
      {
        id: 'el-1',
        name: 'polochka',
        args: { length: ['part', '*', 2] },
      },
      {
        id: 'el-zero',
        name: 'line',
        args: { width: 0, height: 0 },
      },
      {
        id: 'el-2',
        name: 'quarter_val_top',
        args: { height: ['part', '*', 3] },
      },
    ];

    const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
    const compiled = builder.compileProfile(elements, {
      partMm: 10,
      startXParts: 10,
      close: false,
      anchor: { elementId: 'el-1', edge: 'start' },
    });

    const stops = collectAnchorStops(compiled.items);
    assert.equal(stops.length, 4);

    // Step down from el-1 start -> el-1 end (at x=100, y=-20)
    const s1 = stepAnchorStop(compiled.items, { elementId: 'el-1', edge: 'start' }, 1);
    assert.ok(s1);
    assert.equal(s1.elementId, 'el-1');
    assert.equal(s1.edge, 'end');
    assert.deepEqual(s1.point, { x: 100, y: -20 });

    // Step down from el-1 end skips el-zero (identical coords) and lands on el-2 end (x=70, y=-50)
    const s2 = stepAnchorStop(compiled.items, { elementId: s1.elementId, edge: s1.edge }, 1);
    assert.ok(s2);
    assert.equal(s2.elementId, 'el-2');
    assert.equal(s2.edge, 'end');
    assert.deepEqual(s2.point, { x: 70, y: -50 });

    // Cannot step further down past last stop
    assert.equal(
      stepAnchorStop(compiled.items, { elementId: s2.elementId, edge: s2.edge }, 1),
      null
    );

    // Step back up from el-2 end skips duplicate and returns to el-1 end
    const back = stepAnchorStop(compiled.items, { elementId: s2.elementId, edge: s2.edge }, -1);
    assert.ok(back);
    assert.deepEqual(back.point, { x: 100, y: -20 });

    // Recompile with s2 as anchor -> el-2 end becomes (startX=70, y=0), top becomes +50
    const recompiled = builder.compileProfile(elements, {
      partMm: 10,
      startXParts: 7,
      close: false,
      anchor: { elementId: s2.elementId, edge: s2.edge },
    });
    assert.deepEqual(recompiled.anchorPoint, { x: 70, y: 0 });
    assert.deepEqual(recompiled.startPoint, { x: 100, y: 50 });
    assert.deepEqual(recompiled.endPoint, { x: 70, y: 0 });
    const resolved = resolveAnchorStop(recompiled.items, {
      elementId: s2.elementId,
      edge: s2.edge,
    });
    assert.deepEqual(resolved?.point, { x: 70, y: 0 });
  });

  it('rebinds safely when anchored element is removed', () => {
    const elements = makeSampleElements();
    const afterRemoveMiddle = [elements[0], elements[2]];
    const next = resolveAnchorAfterRemoval(elements, afterRemoveMiddle, {
      elementId: 'el-2',
      edge: 'end',
    });
    assert.deepEqual(next, { elementId: 'el-3', edge: 'start' });

    const afterRemoveLast = [elements[0]];
    const nextFromTail = resolveAnchorAfterRemoval(
      [elements[0], elements[2]],
      afterRemoveLast,
      { elementId: 'el-3', edge: 'end' }
    );
    assert.deepEqual(nextFromTail, { elementId: 'el-1', edge: 'end' });

    assert.equal(resolveAnchorAfterRemoval(elements, [], { elementId: 'el-1', edge: 'start' }), null);
  });

  it('exports drawingSettings (moduleParts, partMm/moduleMm, and anchorPoint) into drawing JSON and remains valid for import', () => {
    const elements = makeSampleElements();
    const anchorRef = { elementId: 'el-2', edge: 'end' as const };
    const partMm = 12.5;
    const moduleParts = 18 as const;
    const startXParts = 14;

    const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
    const compiled = builder.compileProfile(elements, {
      partMm,
      startXParts,
      close: false,
      anchor: anchorRef,
    });
    const stop = resolveAnchorStop(compiled.items, anchorRef);
    assert.ok(stop);

    const payload = buildDrawingExportPayload(
      elements,
      'sample_cornice',
      'Образец карниза',
      DEFAULT_PARTS_DATASET,
      {
        moduleParts,
        partMm,
        moduleMm: partMm * moduleParts,
        scaleSizeTarget: 'module',
        anchorPoint: {
          startXParts,
          startXMm: startXParts * partMm,
          elementId: stop.elementId,
          elementName: stop.name,
          edge: stop.edge,
          stopIndex: stop.index,
          leafIndex: stop.leafIndex,
          xMm: compiled.anchorPoint.x,
          yMm: compiled.anchorPoint.y,
          offsetFromTopMm: compiled.startPoint.y - compiled.anchorPoint.y,
          offsetFromTopParts:
            (compiled.startPoint.y - compiled.anchorPoint.y) / partMm,
        },
      }
    );

    assert.equal(payload.drawingSettings?.moduleParts, 18);
    assert.equal(payload.drawingSettings?.partMm, 12.5);
    assert.equal(payload.drawingSettings?.moduleMm, 225);
    assert.equal(payload.drawingSettings?.scaleSizeTarget, 'module');
    assert.deepEqual(payload.drawingSettings?.anchorPoint, {
      startXParts: 14,
      startXMm: 175,
      elementId: 'el-2',
      elementName: 'quarter_val_top',
      edge: 'end',
      stopIndex: 2,
      leafIndex: 1,
      xMm: 175,
      yMm: 0,
      offsetFromTopMm: 62.5,
      offsetFromTopParts: 5,
    });

    const validation = validatePartsDatasetInput(
      JSON.parse(JSON.stringify(payload))
    );
    assert.equal(validation.ok, true);
    if (validation.ok) {
      assert.ok('sample_cornice' in validation.dataset);
      assert.equal('drawingSettings' in validation.dataset, false);
    }
  });
});

