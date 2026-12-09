import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AutoLodMonitor,
  estimatePxPerMm,
  LOD_THRESHOLDS,
  selectLodWithHysteresis,
} from '../lib/three-d/lod';

describe('3D LOD hysteresis and Auto-LOD FPS monitor', () => {
  it('switches between near, mid, and far cleanly with hysteresis deadbands', () => {
    const r = 100;

    // Entering near from mid
    assert.equal(
      selectLodWithHysteresis('mid', r * LOD_THRESHOLDS.nearEnterRatio, r),
      'near'
    );

    // Staying near inside hysteresis band [1.75, 2.1]
    assert.equal(selectLodWithHysteresis('near', r * 1.9, r), 'near');

    // Leaving near only above nearExitRatio (2.1)
    assert.equal(selectLodWithHysteresis('near', r * 2.15, r), 'mid');

    // Staying mid inside hysteresis band [4.1, 4.8)
    assert.equal(selectLodWithHysteresis('mid', r * 4.5, r), 'mid');

    // Entering far at >= 4.8
    assert.equal(selectLodWithHysteresis('mid', r * 4.9, r), 'far');

    // Staying far in [4.1, 4.8]
    assert.equal(selectLodWithHysteresis('far', r * 4.4, r), 'far');

    // Leaving far back to mid <= 4.1
    assert.equal(selectLodWithHysteresis('far', r * 4.0, r), 'mid');
  });

  it('estimates screen pixel density per mm inversely with distance', () => {
    const closePx = estimatePxPerMm(100, 45, 800);
    const farPx = estimatePxPerMm(1000, 45, 800);
    assert.ok(closePx > farPx * 5);
  });

  it('AutoLodMonitor triggers downgrade only when FPS < 45 for at least 2000 ms', () => {
    const monitor = new AutoLodMonitor(45, 2000);

    // Brief dip (1.5s) followed by recovery should NOT downgrade
    assert.equal(monitor.evaluate(35, 1000).shouldDowngrade, false);
    assert.equal(monitor.evaluate(38, 2500).shouldDowngrade, false);
    assert.equal(monitor.evaluate(58, 2800).shouldDowngrade, false);

    // Sustained low FPS for >= 2000ms MUST trigger downgrade
    assert.equal(monitor.evaluate(40, 4000).shouldDowngrade, false);
    assert.equal(monitor.evaluate(39, 5500).shouldDowngrade, false);
    assert.equal(monitor.evaluate(41, 6050).shouldDowngrade, true);
  });
});
