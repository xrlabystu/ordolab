import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DXFBuilder, type ConstructorElement } from '../lib/cad-engine';
import { DEFAULT_PARTS_DATASET, type PartsDataset } from '../lib/parts-library';
import {
  BUILT_IN_CONSTRUCTION_METHODS,
  evaluateConstructionMethod,
} from '../lib/primitive-methods';
import { resolveElementConstructionGeometry } from '../lib/element-construction';

describe('element construction lines resolver', () => {
  it('resolves exact Relo ogee construction lines for kabluchok and gusek', () => {
    const elements: ConstructorElement[] = [
      { id: 'el-k', name: 'kabluchok', args: { width: 30, height: 40 } },
      { id: 'el-g', name: 'gusek', args: { width: 30, height: 40 } },
    ];
    const compiled = new DXFBuilder(DEFAULT_PARTS_DATASET).compileProfile(
      elements,
      {
        partMm: 10,
        startXParts: 10,
        close: false,
      }
    );

    const kab = resolveElementConstructionGeometry({
      element: elements[0],
      compiledItem: compiled.items[0],
      dataset: DEFAULT_PARTS_DATASET,
      allMethods: BUILT_IN_CONSTRUCTION_METHODS,
    });
    assert.ok(kab);
    assert.equal(kab.auxPoints.filter((p) => p.kind === 'center').length, 2);
    assert.equal(kab.auxLines.filter((l) => l.kind === 'chord').length, 2);
    assert.equal(kab.auxLines.filter((l) => l.kind === 'radius').length, 4);

    const gus = resolveElementConstructionGeometry({
      element: elements[1],
      compiledItem: compiled.items[1],
      dataset: DEFAULT_PARTS_DATASET,
      allMethods: BUILT_IN_CONSTRUCTION_METHODS,
    });
    assert.ok(gus);
    assert.equal(gus.auxPoints.filter((p) => p.kind === 'center').length, 2);
    assert.equal(gus.auxLines.filter((l) => l.kind === 'chord').length, 2);
  });

  it('resolves construction circle and single deduplicated center for val', () => {
    const elements: ConstructorElement[] = [
      { id: 'el-v', name: 'val', args: { height: 40 } },
    ];
    const compiled = new DXFBuilder(DEFAULT_PARTS_DATASET).compileProfile(
      elements,
      {
        partMm: 10,
        startXParts: 5,
        close: false,
      }
    );

    const valGeom = resolveElementConstructionGeometry({
      element: elements[0],
      compiledItem: compiled.items[0],
      dataset: DEFAULT_PARTS_DATASET,
      allMethods: BUILT_IN_CONSTRUCTION_METHODS,
    });
    assert.ok(valGeom);
    assert.equal(valGeom.auxPoints.filter((p) => p.kind === 'center').length, 1);
    assert.equal(valGeom.auxPoints.find((p) => p.kind === 'center')?.label, 'O');
    assert.equal(valGeom.auxCircles.length, 1);
    assert.equal(valGeom.auxCircles[0].radius, 20);
  });

  it('resolves saved methodId + solvedParams construction lines matching PrimitiveBuilder', () => {
    const method = BUILT_IN_CONSTRUCTION_METHODS.find(
      (m) => m.id === 'skocia_french_treatise'
    );
    assert.ok(method);

    const start = { x: 100, y: 0 };
    const end = { x: 170, y: -90 };
    const ev = evaluateConstructionMethod(method, start, end, {
      khArcFrac: 0.5,
    });
    assert.equal(ev.valid, true);

    const exported = ev.exportToPartCalls('proportional', 10);
    const customDataset: PartsDataset = {
      ...DEFAULT_PARTS_DATASET,
      custom_scocia: {
        level: 0,
        label: 'Скоция 4-центровая',
        methodId: method.id,
        methodVersion: method.version,
        primitiveMeta: {
          solvedParams: { khArcFrac: 0.5 },
        },
        args: exported.args,
        parts: exported.parts,
      },
    };

    const el: ConstructorElement = {
      id: 'el-sc',
      name: 'custom_scocia',
      args: { width: 70, height: 90 },
    };
    const compiled = new DXFBuilder(customDataset).compileProfile([el], {
      partMm: 10,
      startXParts: 10,
      close: false,
    });

    const geom = resolveElementConstructionGeometry({
      element: el,
      compiledItem: compiled.items[0],
      dataset: customDataset,
      allMethods: BUILT_IN_CONSTRUCTION_METHODS,
    });
    assert.ok(geom);
    assert.equal(geom.methodName, method.name);
    assert.equal(geom.auxCircles.length, ev.auxCircles.length);
    assert.equal(geom.auxLines.length, ev.auxLines.length);
  });

  it('resolves default skocia centers and radii via compiled primitive fallback', () => {
    const el: ConstructorElement = {
      id: 'el-sk',
      name: 'skocia',
      args: { width: 20, height: 60 },
    };
    const compiled = new DXFBuilder(DEFAULT_PARTS_DATASET).compileProfile([el], {
      partMm: 10,
      startXParts: 8,
      close: false,
    });

    const geom = resolveElementConstructionGeometry({
      element: el,
      compiledItem: compiled.items[0],
      dataset: DEFAULT_PARTS_DATASET,
      allMethods: BUILT_IN_CONSTRUCTION_METHODS,
    });
    assert.ok(geom);
    assert.equal(geom.auxPoints.filter((p) => p.kind === 'center').length, 2);
    assert.equal(geom.auxLines.filter((l) => l.kind === 'radius').length, 4);
    assert.equal(geom.auxCircles.length, 2);
    assert.equal(geom.auxCircles[0].radius, 20);
    assert.equal(geom.auxCircles[1].radius, 40);
  });

  it('returns null for straight line elements and groups', () => {
    const elements: ConstructorElement[] = [
      { id: 'el-p', name: 'polochka', args: { length: 20 } },
    ];
    const compiled = new DXFBuilder(DEFAULT_PARTS_DATASET).compileProfile(
      elements,
      {
        partMm: 10,
        startXParts: 5,
        close: false,
      }
    );

    const lineGeom = resolveElementConstructionGeometry({
      element: elements[0],
      compiledItem: compiled.items[0],
      dataset: DEFAULT_PARTS_DATASET,
      allMethods: BUILT_IN_CONSTRUCTION_METHODS,
    });
    assert.equal(lineGeom, null);
  });
});
