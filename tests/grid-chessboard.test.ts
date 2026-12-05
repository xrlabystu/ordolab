import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeChessboardConfig } from '../lib/grid';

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
