import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DXFBuilder, type ConstructorElement } from '../lib/cad-engine';
import { DEFAULT_PARTS_DATASET } from '../lib/parts-library';
import type { HudRect } from '../lib/dimension-lines';
import {
  buildTagColorMap,
  buildTagSurfaceRegions,
  computeTagSurfaceLabelLayout,
  findTagSurfacesAtPoint,
  getAdjacentTagSurface,
  getTagNavigationOrder,
  getTagSurfaceBoundsSvg,
  stripLeadingMoveTo,
} from '../lib/tag-surfaces';

describe('tag surfaces geometry', () => {
  it('strips leading M command without breaking subsequent path segments', () => {
    assert.equal(
      stripLeadingMoveTo('M 12.0000 -4.5000 A 3.0 3.0 0 0 1 15.0000 -1.5000'),
      'A 3.0 3.0 0 0 1 15.0000 -1.5000'
    );
    assert.equal(
      stripLeadingMoveTo('M 10 -20 C 12 -22, 14 -24, 15 -30 L 15 -40'),
      'C 12 -22, 14 -24, 15 -30 L 15 -40'
    );
  });

  it('merges contiguous elements and tagged groups into closed regions bounded by X=0 on the left', () => {
    const elements: ConstructorElement[] = [
      {
        id: 'el-1',
        name: 'polochka',
        args: { length: ['part', '*', 2] },
        tag: 'Карниз',
      },
      {
        id: 'el-2',
        name: 'quarter_val_top',
        args: { height: ['part', '*', 2] },
        tag: 'Карниз',
      },
      {
        id: 'el-3',
        name: 'polochka',
        args: { length: ['part', '*', 4] },
      },
      {
        id: 'grp-1',
        name: 'frieze_group',
        label: 'Фриз',
        args: { part: 'part' },
        isGroup: true,
        groupLevel: 1,
        tag: 'Фриз',
        children: [
          {
            id: 'el-4',
            name: 'polochka',
            args: { length: ['part', '*', 3] },
          },
          {
            id: 'el-5',
            name: 'vikruzhka_bottom',
            args: { height: ['part', '*', 2] },
          },
        ],
      },
    ];

    const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
    const compiled = builder.compileProfile(elements, {
      partMm: 10,
      startXParts: 10,
      close: false,
    });

    const regions = buildTagSurfaceRegions(compiled.items, elements, [
      'Карниз',
      'Фриз',
    ]);

    assert.equal(regions.length, 2);

    assert.equal(regions[0].tag, 'Карниз');
    assert.deepEqual(regions[0].elementIds, ['el-1', 'el-2']);
    assert.equal(regions[0].heightMm, 40);
    assert.ok(regions[0].svgPath.startsWith('M 0 0.0000 L 100.0000 0.0000'));
    assert.ok(regions[0].svgPath.endsWith('L 0 40.0000 Z'));
    assert.equal(regions[0].svgPath.match(/\bM\b/g)?.length, 1);

    assert.equal(regions[1].tag, 'Фриз');
    assert.deepEqual(regions[1].elementIds, ['el-4', 'el-5']);
    assert.equal(regions[1].heightMm, 50);
    assert.ok(regions[1].svgPath.startsWith('M 0 80.0000'));
    assert.ok(regions[1].svgPath.endsWith('L 0 130.0000 Z'));
    assert.notEqual(regions[0].color, regions[1].color);
  });

  it('builds overlapping surfaces for nested parent and child tags and resolves hits under cursor', () => {
    const elements: ConstructorElement[] = [
      {
        id: 'entablature',
        name: 'entablature_group',
        label: 'Антаблемент',
        args: { part: 'part' },
        isGroup: true,
        groupLevel: 2,
        tag: 'Антаблемент',
        children: [
          {
            id: 'cornice',
            name: 'cornice_group',
            label: 'Карниз',
            args: { part: 'part' },
            isGroup: true,
            groupLevel: 1,
            tag: 'Карниз',
            children: [
              {
                id: 'c-1',
                name: 'polochka',
                args: { length: ['part', '*', 3] },
              },
            ],
          },
          {
            id: 'frieze',
            name: 'polochka',
            args: { length: ['part', '*', 4] },
            tag: 'Фриз',
          },
          {
            id: 'gap-leaf',
            name: 'polochka',
            args: { length: ['part', '*', 2] },
          },
          {
            id: 'architrave',
            name: 'polochka',
            args: { length: ['part', '*', 3] },
            tag: 'Архитрав',
          },
        ],
      },
    ];

    const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
    const compiled = builder.compileProfile(elements, {
      partMm: 10,
      startXParts: 10,
      close: false,
    });

    const regions = buildTagSurfaceRegions(compiled.items, elements, [
      'Антаблемент',
      'Карниз',
      'Фриз',
      'Архитрав',
    ]);

    assert.equal(regions.length, 4);
    assert.equal(regions[0].tag, 'Антаблемент');
    assert.equal(regions[0].depth, 0);
    assert.equal(regions[0].heightMm, 120);
    assert.deepEqual(regions[0].elementIds, [
      'c-1',
      'frieze',
      'gap-leaf',
      'architrave',
    ]);

    assert.deepEqual(
      regions.slice(1).map((r) => ({ tag: r.tag, depth: r.depth })),
      [
        { tag: 'Карниз', depth: 1 },
        { tag: 'Фриз', depth: 1 },
        { tag: 'Архитрав', depth: 1 },
      ]
    );

    // Cornice area (y in [0, 30] in SVG coords, x in [0, 100])
    assert.deepEqual(
      findTagSurfacesAtPoint(regions, { x: 50, y: 15 }).map((r) => r.tag),
      ['Карниз', 'Антаблемент']
    );

    // Frieze area (y in [30, 70] in SVG coords)
    assert.deepEqual(
      findTagSurfacesAtPoint(regions, { x: 50, y: 50 }).map((r) => r.tag),
      ['Фриз', 'Антаблемент']
    );

    // Untagged leaf inside Антаблемент (y in [70, 90] in SVG coords)
    assert.deepEqual(
      findTagSurfacesAtPoint(regions, { x: 50, y: 80 }).map((r) => r.tag),
      ['Антаблемент']
    );

    // Architrave area (y in [90, 120] in SVG coords)
    assert.deepEqual(
      findTagSurfacesAtPoint(regions, { x: 50, y: 105 }).map((r) => r.tag),
      ['Архитрав', 'Антаблемент']
    );

    // Outside bounds (to the right of profile x=100 or left of axis x=0)
    assert.deepEqual(findTagSurfacesAtPoint(regions, { x: 120, y: 15 }), []);
    assert.deepEqual(findTagSurfacesAtPoint(regions, { x: -5, y: 15 }), []);
  });

  it('assigns distinct colors to distinct tags without collision up to palette size', () => {
    const tags = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const map = buildTagColorMap(tags);
    const uniqueColors = new Set(Array.from(map.values()));
    assert.equal(uniqueColors.size, tags.length);
  });

  it('computes overall SVG bounds for selected colored tag surfaces including curved overhangs', () => {
    const elements: ConstructorElement[] = [
      {
        id: 'top-pad',
        name: 'polochka',
        args: { length: ['part', '*', 2] },
      },
      {
        id: 'torus',
        name: 'val',
        args: { height: ['part', '*', 2] },
        tag: 'База',
      },
      {
        id: 'plinth',
        name: 'polochka',
        args: { length: ['part', '*', 3] },
        tag: 'База',
      },
    ];

    const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
    const compiled = builder.compileProfile(elements, {
      partMm: 10,
      startXParts: 10,
      close: false,
      anchor: { elementId: 'torus', edge: 'start' },
    });

    const regions = buildTagSurfaceRegions(compiled.items, elements, ['База']);
    const bounds = getTagSurfaceBoundsSvg(regions, 'База');
    assert.ok(bounds);
    // Bounded by column axis X=0 on the left, torus bulges out by radius 10mm -> maxX = 110
    assert.equal(bounds.minX, 0);
    assert.ok(Math.abs(bounds.maxX - 110) < 0.05);
    // Anchor is at start of torus (CAD Y=0 => SVG Y=0), torus height = 20mm, plinth height = 30mm -> maxY = 50
    assert.equal(bounds.minY, 0);
    assert.equal(bounds.maxY, 50);

    assert.equal(getTagSurfaceBoundsSvg(regions, 'Несуществующий'), null);
  });

  it('positions active tag label inside visible surface and keeps it visible until surface leaves viewport', () => {
    const elements: ConstructorElement[] = [
      {
        id: 'cornice',
        name: 'polochka',
        args: { length: ['part', '*', 6] },
        tag: 'Карниз',
      },
    ];
    const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
    const compiled = builder.compileProfile(elements, {
      partMm: 10,
      startXParts: 10,
      close: false,
    });
    const [region] = buildTagSurfaceRegions(compiled.items, elements, ['Карниз']);
    assert.ok(region);

    const viewportSize = { w: 1000, h: 600 };
    const labelWidthPx = 48;
    const labelHeightPx = 16;

    // 1. Fully visible in viewport -> centered inside colored region (x=0..100, y=0..60)
    const centered = computeTagSurfaceLabelLayout({
      region,
      labelWidthPx,
      labelHeightPx,
      pan: { x: 300, y: 200 },
      zoom: 2,
      viewportSize,
    });
    assert.ok(centered);
    assert.ok(Math.abs(centered.labelX - 50) < 1e-6);
    assert.ok(Math.abs(centered.labelCenterY - 30) < 1e-6);

    // 2. Zoomed deep inside the surface (no polygon vertices inside viewport!) -> still visible in center
    const deepZoom = computeTagSurfaceLabelLayout({
      region,
      labelWidthPx,
      labelHeightPx,
      pan: { x: -100, y: -100 },
      zoom: 20,
      viewportSize,
    });
    assert.ok(deepZoom);
    const deepScreenX = -100 + deepZoom.labelX * 20;
    const deepScreenY = -100 + deepZoom.labelCenterY * 20;
    assert.ok(deepScreenX >= 0 && deepScreenX <= viewportSize.w);
    assert.ok(deepScreenY >= 0 && deepScreenY <= viewportSize.h);

    // 3. Partially panned off top-left with top-left HUD obstacle -> slides clear of obstacle inside visible strip
    const topLeftHud: HudRect = { left: 12, top: 12, right: 260, bottom: 44 };
    const partialTop = computeTagSurfaceLabelLayout({
      region,
      labelWidthPx,
      labelHeightPx,
      pan: { x: 100, y: -270 },
      zoom: 5,
      viewportSize,
      obstacles: [topLeftHud],
    });
    assert.ok(partialTop);
    const partialScreenX = 100 + partialTop.labelX * 5;
    assert.ok(partialScreenX - labelWidthPx / 2 >= topLeftHud.right + 5);

    // 4. Completely panned off viewport -> returns null (label hidden)
    const offscreen = computeTagSurfaceLabelLayout({
      region,
      labelWidthPx,
      labelHeightPx,
      pan: { x: 100, y: -400 },
      zoom: 5,
      viewportSize,
    });
    assert.equal(offscreen, null);
  });

  it('orders tag surfaces top-to-bottom for ArrowUp/ArrowDown navigation including nested groups', () => {
    const elements: ConstructorElement[] = [
      {
        id: 'entablature',
        name: 'entablature_group',
        label: 'Антаблемент',
        args: { part: 'part' },
        isGroup: true,
        groupLevel: 2,
        tag: 'Антаблемент',
        children: [
          {
            id: 'cornice',
            name: 'polochka',
            args: { length: ['part', '*', 3] },
            tag: 'Карниз',
          },
          {
            id: 'frieze',
            name: 'polochka',
            args: { length: ['part', '*', 4] },
            tag: 'Фриз',
          },
          {
            id: 'architrave',
            name: 'polochka',
            args: { length: ['part', '*', 3] },
            tag: 'Архитрав',
          },
        ],
      },
      {
        id: 'capital',
        name: 'polochka',
        args: { length: ['part', '*', 2] },
        tag: 'Капитель',
      },
      {
        id: 'cornice-repeat',
        name: 'polochka',
        args: { length: ['part', '*', 1] },
        tag: 'Карниз',
      },
    ];

    const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
    const compiled = builder.compileProfile(elements, {
      partMm: 10,
      startXParts: 10,
      close: false,
    });

    const regions = buildTagSurfaceRegions(compiled.items, elements, [
      'Антаблемент',
      'Карниз',
      'Фриз',
      'Архитрав',
      'Капитель',
    ]);

    assert.deepEqual(getTagNavigationOrder(regions), [
      'Антаблемент',
      'Карниз',
      'Фриз',
      'Архитрав',
      'Капитель',
    ]);

    assert.equal(getAdjacentTagSurface(regions, 'Антаблемент', -1), null);
    assert.equal(getAdjacentTagSurface(regions, 'Антаблемент', 1), 'Карниз');
    assert.equal(getAdjacentTagSurface(regions, 'Карниз', 1), 'Фриз');
    assert.equal(getAdjacentTagSurface(regions, 'Фриз', -1), 'Карниз');
    assert.equal(getAdjacentTagSurface(regions, 'Архитрав', 1), 'Капитель');
    assert.equal(getAdjacentTagSurface(regions, 'Капитель', 1), null);
  });
});
