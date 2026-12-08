import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CANVAS_FONT_SCALE,
  MAX_CANVAS_FONT_SCALE,
  MIN_CANVAS_FONT_SCALE,
  clampCanvasFontScale,
  computeChessboardConfig,
  scaleCanvasFontPx,
} from '../lib/grid';

describe('chessboard grid config', () => {
  it('uses 1 part cell size when 1 part is at least 8px on screen', () => {
    const cfg = computeChessboardConfig({
      zoom: 1.5,
      partMm: 10,
      moduleParts: 12,
    });
    assert.equal(cfg.cellMm, 10);
    assert.equal(cfg.unitLabel, '1 п.');
    assert.equal(cfg.cellPx, 15);
  });

  it('switches to 1 module cell size when zoomed out below 8px per part', () => {
    const cfg12 = computeChessboardConfig({
      zoom: 0.5,
      partMm: 10,
      moduleParts: 12,
    });
    assert.equal(cfg12.cellMm, 120);
    assert.equal(cfg12.unitLabel, '1 м.');
    assert.equal(cfg12.cellPx, 60);

    const cfg18 = computeChessboardConfig({
      zoom: 0.5,
      partMm: 10,
      moduleParts: 18,
    });
    assert.equal(cfg18.cellMm, 180);
    assert.equal(cfg18.unitLabel, '1 м.');
    assert.equal(cfg18.cellPx, 90);
  });
});

describe('canvas font scale helpers', () => {
  it('clamps canvas font scale within allowed bounds and falls back cleanly', () => {
    assert.equal(clampCanvasFontScale(100), 100);
    assert.equal(clampCanvasFontScale(10), MIN_CANVAS_FONT_SCALE);
    assert.equal(clampCanvasFontScale(400), MAX_CANVAS_FONT_SCALE);
    assert.equal(clampCanvasFontScale(Number.NaN), DEFAULT_CANVAS_FONT_SCALE);
    assert.equal(clampCanvasFontScale(127.6), 128);
  });

  it('scales pixel font size proportionally to clamped font scale percent', () => {
    assert.equal(scaleCanvasFontPx(10, 100), 10);
    assert.equal(scaleCanvasFontPx(10, 150), 15);
    assert.equal(scaleCanvasFontPx(20, 75), 15);
    assert.equal(scaleCanvasFontPx(10, 10), (10 * MIN_CANVAS_FONT_SCALE) / 100);
  });
});
