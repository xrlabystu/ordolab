import test from 'node:test';
import assert from 'node:assert/strict';
import { DXFBuilder, type ConstructorElement } from '../lib/cad-engine';
import { DEFAULT_PARTS_DATASET } from '../lib/parts-library';
import {
  normalizeMarqueeRect,
  selectElementsInMarquee,
} from '../lib/marquee-selection';

test('marquee selection geometry', async (t) => {
  const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);

  await t.test('normalizes diagonal corner points in any quadrant direction', () => {
    const rect = normalizeMarqueeRect({ x: 120, y: 85 }, { x: 40, y: -15 });
    assert.deepEqual(rect, { minX: 40, maxX: 120, minY: -15, maxY: 85 });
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
      }),
      []
    );

    // Encloses full val bulge (x=48..66) without enclosing p-top or p-bot
    const valRect = normalizeMarqueeRect({ x: 66, y: 50.5 }, { x: 48, y: 19.5 });
    assert.deepEqual(
      selectElementsInMarquee({
        compiledItems: compiled.items,
        elements,
        rectSvg: valRect,
      }),
      ['v-mid']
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
      }),
      ['c1', 'c2', 'grp-collapsed']
    );
  });
});
