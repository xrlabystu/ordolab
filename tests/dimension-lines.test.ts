import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  combineModulesAndParts,
  computeDimensionLabelLayout,
  computeEndpointDimensionLines,
  computeSafeFitRect,
  splitPartsToModulesAndParts,
  type HudRect,
} from '../lib/dimension-lines';

describe('endpoint dimension lines', () => {
  it('places dimension lines directly at start and end Y when endpoints differ vertically', () => {
    const [startDim, endDim] = computeEndpointDimensionLines({
      item: {
        start: { x: 120, y: -10 },
        end: { x: 80, y: -50 },
      },
      bounds: { minY: 10, maxY: 50 },
      zoom: 2,
      partMm: 10,
    });

    assert.equal(startDim.dimSvgY, 10);
    assert.equal(startDim.placement, 'above');
    assert.equal(startDim.distanceMm, 120);
    assert.equal(startDim.distanceParts, 12);
    assert.equal(startDim.needsExtensionLine, false);

    assert.equal(endDim.dimSvgY, 50);
    assert.equal(endDim.placement, 'below');
    assert.equal(endDim.distanceMm, 80);
    assert.equal(endDim.distanceParts, 8);
    assert.equal(endDim.needsExtensionLine, false);
  });

  it('places start dimension line above element and end dimension line below element when endpoints share a horizontal line', () => {
    const [startDim, endDim] = computeEndpointDimensionLines({
      item: {
        start: { x: 100, y: -20 },
        end: { x: 140, y: -20 },
      },
      bounds: { minY: 20, maxY: 20 },
      zoom: 2,
      partMm: 10,
    });

    assert.equal(startDim.placement, 'above');
    assert.ok(startDim.dimSvgY < 20);
    assert.equal(startDim.dimSvgY, 20 - 14);
    assert.equal(startDim.needsExtensionLine, true);
    assert.equal(startDim.distanceMm, 100);
    assert.equal(startDim.distanceParts, 10);

    assert.equal(endDim.placement, 'below');
    assert.ok(endDim.dimSvgY > 20);
    assert.equal(endDim.dimSvgY, 20 + 14);
    assert.equal(endDim.needsExtensionLine, true);
    assert.equal(endDim.distanceMm, 140);
    assert.equal(endDim.distanceParts, 14);
  });

  it('accounts for vertical arc bounds when start and end share the same Y', () => {
    const [startDim, endDim] = computeEndpointDimensionLines({
      item: {
        start: { x: 60, y: -30 },
        end: { x: 90, y: -30 },
      },
      bounds: { minY: 15, maxY: 35 },
      zoom: 1,
      partMm: 10,
    });

    assert.equal(startDim.dimSvgY, 15 - 28);
    assert.equal(endDim.dimSvgY, 35 + 28);
  });

  it('slides dimension numbers along the visible segment when X=0 is off-screen left while point remains in viewport', () => {
    const [startDim] = computeEndpointDimensionLines({
      item: {
        start: { x: 200, y: -50 },
        end: { x: 180, y: -80 },
      },
      bounds: { minY: 50, maxY: 80 },
      zoom: 5,
      partMm: 10,
    });

    const pan = { x: -600, y: 0 };
    const zoom = 5;
    const viewportSize = { w: 800, h: 600 };
    const labelWidthPx = 180;

    const layout = computeDimensionLabelLayout({
      dim: startDim,
      labelWidthPx,
      labelHeightPx: 32,
      pan,
      zoom,
      viewportSize,
    });

    assert.equal(layout.isPointInViewport, true);
    const pillLeftPx = pan.x + layout.rectX * zoom;
    const pillRightPx = pillLeftPx + labelWidthPx;
    assert.ok(pillLeftPx >= 8, `Expected pill left (${pillLeftPx}) >= 8`);
    assert.ok(
      pillRightPx <= 400 - 20,
      `Expected pill right (${pillRightPx}) <= 380 before 2x arrowhead`
    );
  });

  it('slides dimension label clear of floating bottom-left HUD card obstacles', () => {
    const [startDim] = computeEndpointDimensionLines({
      item: {
        start: { x: 180, y: -84 },
        end: { x: 160, y: -92 },
      },
      bounds: { minY: 84, maxY: 92 },
      zoom: 5,
      partMm: 10,
    });

    const pan = { x: 50, y: 0 };
    const zoom = 5;
    const viewportSize = { w: 1200, h: 700 };
    const labelWidthPx = 180;
    const labelHeightPx = 32;
    const cardObstacle: HudRect = {
      left: 16,
      top: 320,
      right: 436,
      bottom: 684,
    };

    const layout = computeDimensionLabelLayout({
      dim: startDim,
      labelWidthPx,
      labelHeightPx,
      pan,
      zoom,
      viewportSize,
      obstacles: [cardObstacle],
    });

    const pillLeftPx = pan.x + layout.rectX * zoom;
    const pillRightPx = pillLeftPx + labelWidthPx;
    const pillTopPx = pan.y + layout.rectY * zoom;
    const pillBottomPx = pillTopPx + labelHeightPx;

    const overlapsCard =
      pillRightPx > cardObstacle.left &&
      pillLeftPx < cardObstacle.right &&
      pillBottomPx > cardObstacle.top &&
      pillTopPx < cardObstacle.bottom;

    assert.equal(overlapsCard, false, 'Label must not overlap the floating card');
    assert.ok(pillLeftPx >= cardObstacle.right + 5);
  });

  it('computes safe fit viewport rect outside large bottom-left fullscreen card', () => {
    const obstacles: HudRect[] = [
      { left: 12, top: 12, right: 260, bottom: 42 },
      { left: 1080, top: 12, right: 1188, bottom: 44 },
      { left: 16, top: 320, right: 436, bottom: 684 },
      { left: 950, top: 640, right: 1184, bottom: 684 },
    ];

    const safe = computeSafeFitRect({
      viewportSize: { w: 1200, h: 700 },
      obstacles,
      contentW: 40,
      contentH: 60,
    });

    assert.ok(safe.left >= 436 + 20);
    assert.ok(safe.top >= 44 + 14);
    assert.ok(safe.bottom <= 640 - 14);
  });

  it('splits and combines parts into modules and parts for 12- and 18-part modules', () => {
    assert.deepEqual(splitPartsToModulesAndParts(0, 12), { modules: 0, parts: 0 });
    assert.deepEqual(splitPartsToModulesAndParts(18, 12), { modules: 1, parts: 6 });
    assert.deepEqual(splitPartsToModulesAndParts(18, 18), { modules: 1, parts: 0 });
    assert.deepEqual(splitPartsToModulesAndParts(27.5, 18), { modules: 1, parts: 9.5 });
    assert.deepEqual(splitPartsToModulesAndParts(-15, 12), { modules: -1, parts: 3 });
    assert.deepEqual(splitPartsToModulesAndParts(-4, 12), { modules: 0, parts: -4 });

    assert.equal(combineModulesAndParts(1, 6, 12), 18);
    assert.equal(combineModulesAndParts(1, 15, 12), 27);
    assert.equal(combineModulesAndParts(1.5, 0, 18), 27);
    assert.equal(combineModulesAndParts(-1, 3, 12), -15);
    assert.equal(combineModulesAndParts(0, -4, 12), -4);
  });
});
