import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DXFBuilder, type ConstructorElement } from '../lib/cad-engine';
import {
  DEFAULT_PARTS_DATASET,
  validatePartsDatasetInput,
} from '../lib/parts-library';
import {
  buildDefaultArgsForLibraryNode,
  buildDrawingExportPayload,
  flattenElementLeaves,
  instantiateLibraryNodeElement,
} from '../lib/element-tree';
import {
  collectAnchorStops,
  computePanForStationaryAnchor,
  getDefaultAnchorRef,
  resolveAnchorAfterRemoval,
  resolveAnchorFromDrawingSettings,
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

  it('keeps anchor point visually stationary in the viewport while elements shift on ArrowDown/ArrowUp', () => {
    const elements = makeSampleElements();
    const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
    const partMm = 10;
    const zoom = 2;
    let pan = { x: 250, y: 300 };
    let anchorRef = getDefaultAnchorRef(elements)!;
    let startXParts = 12;

    let compiled = builder.compileProfile(elements, {
      partMm,
      startXParts,
      close: false,
      anchor: anchorRef,
    });

    const toScreen = (pt: { x: number; y: number }, p: { x: number; y: number }) => ({
      x: p.x + pt.x * zoom,
      y: p.y - pt.y * zoom,
    });

    const initialAnchorScreen = toScreen(compiled.anchorPoint, pan);
    const initialEl1StartScreen = toScreen(compiled.items[0].start, pan);

    // Step down twice (onto el-2 end, which changes both X and Y)
    for (let step = 0; step < 2; step++) {
      const nextStop = stepAnchorStop(compiled.items, anchorRef, 1);
      assert.ok(nextStop);
      const nextStartXParts = Number((nextStop.point.x / partMm).toFixed(4));
      pan = computePanForStationaryAnchor({
        pan,
        zoom,
        prevAnchorPoint: compiled.anchorPoint,
        nextAnchorX: nextStartXParts * partMm,
      });
      startXParts = nextStartXParts;
      anchorRef = { elementId: nextStop.elementId, edge: nextStop.edge };
      compiled = builder.compileProfile(elements, {
        partMm,
        startXParts,
        close: false,
        anchor: anchorRef,
      });

      const anchorScreen = toScreen(compiled.anchorPoint, pan);
      assert.ok(Math.abs(anchorScreen.x - initialAnchorScreen.x) < 1e-6);
      assert.ok(Math.abs(anchorScreen.y - initialAnchorScreen.y) < 1e-6);
    }

    // Elements shifted up and right on screen so el-2 end sits at the stationary anchor pixel
    const shiftedEl1StartScreen = toScreen(compiled.items[0].start, pan);
    const shiftedEl2EndScreen = toScreen(compiled.items[1].end, pan);
    assert.ok(shiftedEl1StartScreen.y < initialEl1StartScreen.y);
    assert.ok(shiftedEl1StartScreen.x > initialEl1StartScreen.x);
    assert.ok(Math.abs(shiftedEl2EndScreen.x - initialAnchorScreen.x) < 1e-6);
    assert.ok(Math.abs(shiftedEl2EndScreen.y - initialAnchorScreen.y) < 1e-6);

    // Step back up once: anchor still stays at the exact same screen pixel
    const upStop = stepAnchorStop(compiled.items, anchorRef, -1);
    assert.ok(upStop);
    const backStartXParts = Number((upStop.point.x / partMm).toFixed(4));
    pan = computePanForStationaryAnchor({
      pan,
      zoom,
      prevAnchorPoint: compiled.anchorPoint,
      nextAnchorX: backStartXParts * partMm,
    });
    startXParts = backStartXParts;
    anchorRef = { elementId: upStop.elementId, edge: upStop.edge };
    compiled = builder.compileProfile(elements, {
      partMm,
      startXParts,
      close: false,
      anchor: anchorRef,
    });
    const backAnchorScreen = toScreen(compiled.anchorPoint, pan);
    assert.ok(Math.abs(backAnchorScreen.x - initialAnchorScreen.x) < 1e-6);
    assert.ok(Math.abs(backAnchorScreen.y - initialAnchorScreen.y) < 1e-6);
  });

  it('restores anchor point and part/module settings for toskanskiy_po_vinole on first add', () => {
    const node = DEFAULT_PARTS_DATASET.toskanskiy_po_vinole;
    assert.ok(node.drawingSettings?.anchorPoint);

    let seq = 0;
    const makeTestId = () => `vignola-${++seq}`;
    const instantiated = instantiateLibraryNodeElement(
      'toskanskiy_po_vinole',
      buildDefaultArgsForLibraryNode(node),
      DEFAULT_PARTS_DATASET,
      makeTestId,
      { collapsed: true }
    );

    assert.equal(instantiated.isGroup, true);
    assert.equal(instantiated.groupLevel, 2);
    const leaves = flattenElementLeaves([instantiated]);
    assert.equal(leaves.length, node.parts.length);

    const anchorRef = resolveAnchorFromDrawingSettings(
      [instantiated],
      DEFAULT_PARTS_DATASET,
      node.drawingSettings.anchorPoint
    );
    assert.ok(anchorRef);
    assert.equal(anchorRef.elementId, leaves[40].id);
    assert.equal(anchorRef.edge, 'end');

    const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
    const compiled = builder.compileProfile([instantiated], {
      partMm: node.drawingSettings.partMm,
      startXParts: node.drawingSettings.anchorPoint.startXParts,
      close: true,
      anchor: anchorRef,
    });

    assert.equal(node.drawingSettings.moduleParts, 12);
    assert.equal(node.drawingSettings.partMm, 12);
    assert.equal(compiled.anchorPoint.x, 198);
    assert.equal(compiled.anchorPoint.y, 0);
    assert.ok(Math.abs(compiled.startPoint.y - 2520) < 1e-6);
    assert.ok(
      Math.abs(compiled.startPoint.y / node.drawingSettings.partMm - 210) < 1e-6
    );
  });

  it('round-trips drawingSettings and anchor point through exported JSON -> import -> first add instantiation', () => {
    const nestedElements: ConstructorElement[] = [
      {
        id: 'grp-cornice',
        name: 'cornice_part',
        label: 'Карниз',
        isGroup: true,
        groupLevel: 1,
        args: { part: 'part' },
        children: [
          {
            id: 'leaf-1',
            name: 'polochka',
            args: { length: ['part', '*', 3] },
          },
          {
            id: 'leaf-2',
            name: 'quarter_val_top',
            args: { height: ['part', '*', 2] },
          },
        ],
      },
      {
        id: 'leaf-3',
        name: 'polochka',
        args: { length: ['part', '*', 5] },
      },
    ];

    const partMm = 15;
    const moduleParts = 18 as const;
    const startXParts = 8.5;
    const anchorRef = { elementId: 'leaf-2', edge: 'end' as const };

    const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
    const compiled = builder.compileProfile(nestedElements, {
      partMm,
      startXParts,
      close: false,
      anchor: anchorRef,
    });
    const stop = resolveAnchorStop(compiled.items, anchorRef);
    assert.ok(stop);

    const payload = buildDrawingExportPayload(
      nestedElements,
      'ionic_custom',
      'Ионический образец',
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

    const imported = validatePartsDatasetInput(
      JSON.parse(JSON.stringify(payload))
    );
    assert.equal(imported.ok, true);
    if (!imported.ok) return;

    const rootNode = imported.dataset.ionic_custom;
    assert.ok(rootNode?.drawingSettings);
    assert.equal(rootNode.drawingSettings.moduleParts, 18);
    assert.equal(rootNode.drawingSettings.partMm, 15);
    assert.equal(rootNode.drawingSettings.scaleSizeTarget, 'module');
    // Nested helper node should not steal root drawingSettings
    assert.equal(imported.dataset.karniz?.drawingSettings, undefined);

    const mergedDataset = { ...DEFAULT_PARTS_DATASET, ...imported.dataset };
    let seq = 0;
    const instantiated = instantiateLibraryNodeElement(
      'ionic_custom',
      buildDefaultArgsForLibraryNode(rootNode),
      mergedDataset,
      () => `imp-${++seq}`,
      { collapsed: true }
    );

    const restoredAnchor = resolveAnchorFromDrawingSettings(
      [instantiated],
      mergedDataset,
      rootNode.drawingSettings.anchorPoint
    );
    assert.ok(restoredAnchor);

    // Also test fallback by offsetFromTopParts when leafIndex/stopIndex are omitted
    const fallbackAnchor = resolveAnchorFromDrawingSettings(
      [instantiated],
      mergedDataset,
      {
        startXParts: rootNode.drawingSettings.anchorPoint!.startXParts,
        elementName: rootNode.drawingSettings.anchorPoint!.elementName,
        edge: rootNode.drawingSettings.anchorPoint!.edge,
        offsetFromTopParts:
          rootNode.drawingSettings.anchorPoint!.offsetFromTopParts,
      }
    );
    assert.deepEqual(fallbackAnchor, restoredAnchor);

    const recompiled = new DXFBuilder(mergedDataset).compileProfile(
      [instantiated],
      {
        partMm: rootNode.drawingSettings.partMm,
        startXParts: rootNode.drawingSettings.anchorPoint!.startXParts,
        close: false,
        anchor: restoredAnchor,
      }
    );
    assert.deepEqual(recompiled.anchorPoint, { x: 127.5, y: 0 });
    assert.ok(Math.abs(recompiled.startPoint.y - 75) < 1e-6);
  });
});


