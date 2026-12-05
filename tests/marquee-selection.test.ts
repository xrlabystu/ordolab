import test from 'node:test';
import assert from 'node:assert/strict';
import { DXFBuilder, type ConstructorElement } from '../lib/cad-engine';
import { DEFAULT_PARTS_DATASET } from '../lib/parts-library';
import {
  getCompiledItemsBoundsSvg,
  getCompiledTreeBoundsSvg,
  normalizeMarqueeRect,
  resolveMarqueeSelectionMode,
  selectElementsInMarquee,
} from '../lib/marquee-selection';

test('marquee selection geometry', async (t) => {
  const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);

  await t.test('normalizes diagonal corner points and resolves downward vs upward mode', () => {
    const rect = normalizeMarqueeRect({ x: 120, y: 85 }, { x: 40, y: -15 });
    assert.deepEqual(rect, { minX: 40, maxX: 120, minY: -15, maxY: 85 });

    // Downward diagonal (SVG Y increases): enclosed mode
    assert.equal(
      resolveMarqueeSelectionMode({ x: 10, y: 20 }, { x: 80, y: 90 }),
      'enclosed'
    );
    // Upward diagonal (SVG Y decreases): crossing/partial mode
    assert.equal(
      resolveMarqueeSelectionMode({ x: 10, y: 90 }, { x: 80, y: 20 }),
      'crossing'
    );
  });

  await t.test('respects arc bulge when testing semicircular val containment', () => {
    const elements: ConstructorElement[] = [
      { id: 'p-top', name: 'polochka', args: { length: ['part', '*', 2] } },
      { id: 'v-mid', name: 'val', args: { height: ['part', '*', 3] } },
      { id: 'p-bot', name: 'polochka', args: { length: ['part', '*', 2] } },
    ];
    // partMm = 10 -> top: x=50, svgY 0..20; val: x=50..65, svgY 20..50; bot: x=50, svgY 50..70
    const compiled = builder.compileProfile(elements, {
      partMm: 10,
      startXParts: 5,
      close: false,
    });

    // Only encloses endpoints (x=45..55), missing val bulge at x=65
    const narrowRect = normalizeMarqueeRect({ x: 45, y: 19 }, { x: 55, y: 51 });
    assert.deepEqual(
      selectElementsInMarquee({
        compiledItems: compiled.items,
        elements,
        rectSvg: narrowRect,
        mode: 'enclosed',
      }),
      []
    );

    // Encloses full val bulge (x=48..66) without enclosing p-top or p-bot
    const valRect = normalizeMarqueeRect({ x: 48, y: 19.5 }, { x: 66, y: 50.5 });
    assert.deepEqual(
      selectElementsInMarquee({
        compiledItems: compiled.items,
        elements,
        rectSvg: valRect,
        mode: 'enclosed',
      }),
      ['v-mid']
    );
  });

  await t.test('crossing mode (upward diagonal) selects elements touching or passing through the rectangle', () => {
    const elements: ConstructorElement[] = [
      { id: 'p-top', name: 'polochka', args: { length: ['part', '*', 4] } },
      { id: 'v-mid', name: 'val', args: { height: ['part', '*', 4] } },
      { id: 'p-bot', name: 'polochka', args: { length: ['part', '*', 4] } },
    ];
    // partMm = 10 -> p-top: x=50, svgY 0..40; v-mid: x=50..70, svgY 40..80; p-bot: x=50, svgY 80..120
    const compiled = builder.compileProfile(elements, {
      partMm: 10,
      startXParts: 5,
      close: false,
    });

    // Rectangle passes strictly across middle of p-top (svgY 10..30) without enclosing its endpoints
    const anchorTop = { x: 40, y: 30 };
    const endTop = { x: 60, y: 10 };
    assert.equal(resolveMarqueeSelectionMode(anchorTop, endTop), 'crossing');
    assert.deepEqual(
      selectElementsInMarquee({
        compiledItems: compiled.items,
        elements,
        rectSvg: normalizeMarqueeRect(anchorTop, endTop),
        mode: 'crossing',
      }),
      ['p-top']
    );

    // Rectangle grazes ONLY the outer bulge of v-mid (x=66..75, svgY 55..65) while endpoints are at x=50
    const bulgeRect = normalizeMarqueeRect({ x: 66, y: 65 }, { x: 75, y: 55 });
    assert.deepEqual(
      selectElementsInMarquee({
        compiledItems: compiled.items,
        elements,
        rectSvg: bulgeRect,
        mode: 'crossing',
      }),
      ['v-mid']
    );

    // Rectangle outside arc (x=72..85) selects nothing
    const outsideRect = normalizeMarqueeRect({ x: 72, y: 65 }, { x: 85, y: 55 });
    assert.deepEqual(
      selectElementsInMarquee({
        compiledItems: compiled.items,
        elements,
        rectSvg: outsideRect,
        mode: 'crossing',
      }),
      []
    );
  });

  await t.test('selects leaf elements in expanded groups and whole collapsed groups', () => {
    const elements: ConstructorElement[] = [
      { id: 'top-line', name: 'polochka', args: { length: ['part', '*', 1] } },
      {
        id: 'grp-expanded',
        name: 'grp_1',
        label: 'Группа 1',
        args: { part: 'part' },
        isGroup: true,
        groupLevel: 1,
        collapsed: false,
        children: [
          { id: 'c1', name: 'polochka', args: { length: ['part', '*', 1] } },
          { id: 'c2', name: 'polochka', args: { length: ['part', '*', 1] } },
        ],
      },
      {
        id: 'grp-collapsed',
        name: 'grp_2',
        label: 'Группа 2',
        args: { part: 'part' },
        isGroup: true,
        groupLevel: 1,
        collapsed: true,
        children: [
          { id: 'd1', name: 'polochka', args: { length: ['part', '*', 1] } },
          { id: 'd2', name: 'polochka', args: { length: ['part', '*', 1] } },
        ],
      },
    ];
    // startX=50: top-line svgY 0..10; grp-expanded svgY 10..30; grp-collapsed svgY 30..50
    const compiled = builder.compileProfile(elements, {
      partMm: 10,
      startXParts: 5,
      close: false,
    });

    const rectBothGroups = normalizeMarqueeRect(
      { x: 45, y: 10 },
      { x: 55, y: 50 }
    );
    assert.deepEqual(
      selectElementsInMarquee({
        compiledItems: compiled.items,
        elements,
        rectSvg: rectBothGroups,
        mode: 'enclosed',
      }),
      ['c1', 'c2', 'grp-collapsed']
    );

    // Crossing mode touching only middle of grp-collapsed (svgY 35..45) selects grp-collapsed
    const rectCrossCollapsed = normalizeMarqueeRect(
      { x: 45, y: 45 },
      { x: 55, y: 35 }
    );
    assert.deepEqual(
      selectElementsInMarquee({
        compiledItems: compiled.items,
        elements,
        rectSvg: rectCrossCollapsed,
        mode: 'crossing',
      }),
      ['grp-collapsed']
    );
  });

  await t.test('computes combined SVG bounds for single and multiple compiled items', () => {
    const elements: ConstructorElement[] = [
      { id: 'p-top', name: 'polochka', args: { length: ['part', '*', 2] } },
      { id: 'v-mid', name: 'val', args: { height: ['part', '*', 4] } },
      { id: 'p-bot', name: 'polochka', args: { length: ['part', '*', 3] } },
    ];
    // startX=50: p-top svgY 0..20, v-mid x=50..70 svgY 20..60, p-bot x=50 svgY 60..90
    const compiled = builder.compileProfile(elements, {
      partMm: 10,
      startXParts: 5,
      close: false,
    });

    const singleBounds = getCompiledTreeBoundsSvg(compiled.items[1]);
    assert.ok(singleBounds);
    assert.ok(Math.abs(singleBounds.minX - 50) < 1e-6);
    assert.ok(Math.abs(singleBounds.maxX - 70) < 0.15);
    assert.ok(Math.abs(singleBounds.minY - 20) < 1e-6);
    assert.ok(Math.abs(singleBounds.maxY - 60) < 1e-6);

    const multiBounds = getCompiledItemsBoundsSvg([
      compiled.items[0],
      compiled.items[2],
    ]);
    assert.ok(multiBounds);
    assert.deepEqual(multiBounds, { minX: 50, maxX: 50, minY: 0, maxY: 90 });

    const allBounds = getCompiledItemsBoundsSvg(compiled.items);
    assert.ok(allBounds);
    assert.ok(Math.abs(allBounds.minX - 50) < 1e-6);
    assert.ok(Math.abs(allBounds.maxX - 70) < 0.15);
    assert.ok(Math.abs(allBounds.minY - 0) < 1e-6);
    assert.ok(Math.abs(allBounds.maxY - 90) < 1e-6);
  });
});
